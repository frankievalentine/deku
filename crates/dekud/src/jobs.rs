//! Runs the scheduled jobs that `deku cron` stores.
//!
//! Once a minute, every job whose schedule came due starts in a fresh container from the app's
//! live production image, with the same config, storage and limits as the app. Its output is stored
//! as `cron` log lines, and its result on the job itself.
//!
//! Schedules are in UTC. Runs that come due while the daemon is stopped are skipped, as cron does.
//! A job that is running when the daemon stops keeps running, and is picked up at the next start.

use std::collections::HashMap;
use std::time::Duration;

use anyhow::{Context, Result};
use bollard::query_parameters::ListContainersOptionsBuilder;
use bollard::Docker;
use chrono::{DateTime, TimeDelta, Timelike, Utc};
use croner::parser::{CronParser, Seconds, Year};
use croner::Cron;
use tracing::{debug, info, warn};

use crate::api::SharedState;
use crate::console::{self, OneOff, OutputStream};
use crate::db::queries::{self, CronEntry};

/// Holds the job's id on its container.
const LABEL_JOB: &str = "deku.cron";
/// Holds the id of the app the job belongs to.
const LABEL_APP: &str = "deku.cron.app";
/// The process type whose limits a job gets, before the app-wide ones.
const PROCESS_TYPE: &str = "cron";

/// Read a five-field cron schedule, or a nickname such as `@daily`.
pub fn parse_schedule(schedule: &str) -> Result<Cron, String> {
    CronParser::builder()
        .seconds(Seconds::Disallowed)
        .year(Year::Disallowed)
        .build()
        .parse(schedule)
        .map_err(|error| format!("invalid schedule '{schedule}': {error}"))
}

/// When a schedule next comes due after `after`. `None` when it is invalid or never does.
pub fn next_run(schedule: &str, after: DateTime<Utc>) -> Option<DateTime<Utc>> {
    parse_schedule(schedule)
        .ok()?
        .find_next_occurrence(&after, false)
        .ok()
}

/// Whether a schedule came due after `since`, up to and including `now`.
fn is_due(schedule: &str, since: DateTime<Utc>, now: DateTime<Utc>) -> bool {
    next_run(schedule, since).is_some_and(|due| due <= now)
}

fn until_next_minute(now: DateTime<Utc>) -> Duration {
    let into_minute = TimeDelta::seconds(i64::from(now.second()))
        + TimeDelta::nanoseconds(i64::from(now.nanosecond()));
    (TimeDelta::minutes(1) - into_minute)
        .to_std()
        .unwrap_or(Duration::from_secs(1))
}

/// Spawn the loop that starts jobs.
pub fn spawn(state: SharedState) {
    tokio::spawn(async move {
        let mut checked = Utc::now();
        if let Err(error) = recover(&state).await {
            warn!("could not recover scheduled jobs: {error:#}");
        }
        loop {
            tokio::time::sleep(until_next_minute(Utc::now())).await;
            let now = Utc::now();
            match queries::list_all_cron_entries(&state.pool).await {
                Ok(entries) => {
                    for entry in entries {
                        if is_due(&entry.schedule, checked, now) {
                            tokio::spawn(run(state.clone(), entry));
                        }
                    }
                    checked = now;
                }
                // `checked` stays, so the next pass still starts what came due in this one.
                Err(error) => warn!("could not read the scheduled jobs: {error}"),
            }
        }
    });
}

async fn run(state: SharedState, entry: CronEntry) {
    match queries::start_cron_run(&state.pool, &entry.id).await {
        Ok(true) => {}
        Ok(false) => {
            info!(job = %entry.id, "skipped a scheduled job: its previous run has not finished");
            return;
        }
        Err(error) => {
            warn!(job = %entry.id, "could not start a scheduled job: {error}");
            return;
        }
    }

    match start(&state, &entry).await {
        Ok(Some(container)) => finish(&state, &entry, &container, None).await,
        Ok(None) => {
            debug!(job = %entry.id, "scheduled job has nothing to run: the app is not deployed");
            if let Err(error) = queries::clear_cron_run(&state.pool, &entry.id).await {
                warn!(job = %entry.id, "could not reset a scheduled job: {error}");
            }
        }
        Err(error) => record(&state, &entry, "failed", None, &format!("{error:#}")).await,
    }
}

/// Start the job's container. `None` when the app has no live production release.
async fn start(state: &SharedState, entry: &CronEntry) -> Result<Option<String>> {
    let environment = queries::ensure_production_environment(&state.pool, &entry.app_id).await?;
    let Some(image) =
        queries::get_latest_deployment_in_environment(&state.pool, &entry.app_id, &environment.id)
            .await?
            .and_then(|deployment| deployment.image_tag)
    else {
        return Ok(None);
    };

    let env: Vec<String> = crate::secrets::resolve_config_vars(
        &state.pool,
        &state.config,
        &entry.app_id,
        Some(&environment.id),
    )
    .await?
    .iter()
    .map(|var| format!("{}={}", var.key, var.value))
    .collect();
    let volumes: Vec<(String, String)> = queries::list_storage_mounts(&state.pool, &entry.app_id)
        .await?
        .into_iter()
        .map(|mount| (mount.host_path, mount.container_path))
        .collect();
    let limits = queries::get_resource_limits(&state.pool, &entry.app_id, PROCESS_TYPE).await?;
    let limits = limits.as_ref();

    let id = console::start(
        &state.docker,
        OneOff {
            name: &format!("deku.cron.{}", entry.id),
            image: &image,
            env: &env,
            volumes: &volumes,
            command: &["sh".to_string(), "-c".to_string(), entry.command.clone()],
            labels: HashMap::from([
                (LABEL_JOB.to_string(), entry.id.clone()),
                (LABEL_APP.to_string(), entry.app_id.clone()),
            ]),
            memory: limits
                .and_then(|limit| limit.memory.as_deref())
                .and_then(crate::deploy::parse_memory_bytes),
            cpu_quota: limits
                .and_then(|limit| limit.cpu.as_deref())
                .and_then(crate::deploy::parse_cpu_quota),
        },
    )
    .await
    .context("the container did not start")?;
    Ok(Some(id))
}

/// Store the container's output until it exits, then its result.
async fn finish(
    state: &SharedState,
    entry: &CronEntry,
    container: &str,
    since: Option<DateTime<Utc>>,
) {
    let (lines, mut queue) = tokio::sync::mpsc::unbounded_channel::<(OutputStream, String)>();
    let store = async {
        while let Some((stream, line)) = queue.recv().await {
            append(state, &entry.app_id, stream, &line).await;
        }
    };
    let follow = async {
        let result = console::follow(&state.docker, container, since, |stream, chunk| {
            for line in chunk.trim_end().lines() {
                let _ = lines.send((stream, line.to_string()));
            }
        })
        .await;
        drop(lines);
        result
    };
    let (result, ()) = tokio::join!(follow, store);

    if let Err(error) = crate::container::remove_container(&state.docker, container).await {
        debug!(job = %entry.id, "could not remove a scheduled job's container: {error}");
    }
    match result {
        Ok(0) => record(state, entry, "ok", Some(0), "").await,
        Ok(code) => {
            let reason = format!("exit code {code}");
            record(state, entry, "failed", Some(code), &reason).await;
        }
        Err(error) => record(state, entry, "failed", None, &format!("{error:#}")).await,
    }
}

/// Store how a run ended, and explain a bad ending in the app's logs.
async fn record(
    state: &SharedState,
    entry: &CronEntry,
    status: &str,
    exit_code: Option<i32>,
    reason: &str,
) {
    match queries::finish_cron_run(&state.pool, &entry.id, status, exit_code).await {
        // Removed while it ran, perhaps along with its app.
        Ok(false) => {}
        Ok(true) if status == "ok" => info!(job = %entry.id, "scheduled job finished"),
        Ok(true) => {
            warn!(job = %entry.id, status, "scheduled job did not succeed: {reason}");
            let line = format!(
                "ERROR: scheduled job '{}' {status}: {reason}",
                entry.command
            );
            append(state, &entry.app_id, OutputStream::Stderr, &line).await;
        }
        Err(error) => warn!(job = %entry.id, "could not store a scheduled job's result: {error}"),
    }
}

async fn append(state: &SharedState, app_id: &str, stream: OutputStream, line: &str) {
    if let Err(error) = state
        .logs
        .append(
            app_id,
            None,
            None,
            crate::logs::SOURCE_CRON,
            stream.as_str(),
            line,
        )
        .await
    {
        warn!(error = %error, "failed to store a scheduled job's log line");
    }
}

/// Pick up the jobs that were running when the daemon stopped.
async fn recover(state: &SharedState) -> Result<()> {
    let mut containers = containers_labeled(&state.docker, LABEL_JOB).await?;
    for entry in queries::list_all_cron_entries(&state.pool).await? {
        if entry.last_status.as_deref() != Some("running") {
            continue;
        }
        match containers.remove(&entry.id) {
            Some(container) => {
                info!(job = %entry.id, "picked up a running scheduled job");
                // Output up to the last stored line is not stored twice.
                let since =
                    queries::last_log_line_at(&state.pool, &entry.app_id, crate::logs::SOURCE_CRON)
                        .await?
                        .max(entry.last_run_at);
                let state = state.clone();
                tokio::spawn(async move { finish(&state, &entry, &container, since).await });
            }
            None => {
                let reason = "Deku stopped while it was running";
                record(state, &entry, "interrupted", None, reason).await;
            }
        }
    }
    // Whatever is left belongs to a job that was removed, or whose result is already stored.
    for container in containers.values() {
        let _ = crate::container::remove_container(&state.docker, container).await;
    }
    Ok(())
}

/// Stop the running jobs of an app that is being destroyed.
pub async fn stop_for_app(docker: &Docker, app_id: &str) -> Result<()> {
    for container in containers_labeled(docker, &format!("{LABEL_APP}={app_id}"))
        .await?
        .values()
    {
        let _ = crate::container::stop_container(docker, container, 10).await;
        // The task following the job may have removed it already.
        let _ = crate::container::remove_container(docker, container).await;
    }
    Ok(())
}

/// Container ids by job id, for the job containers that carry `label`.
async fn containers_labeled(docker: &Docker, label: &str) -> Result<HashMap<String, String>> {
    let filters = HashMap::from([("label", vec![label])]);
    let options = ListContainersOptionsBuilder::default()
        .all(true)
        .filters(&filters)
        .build();
    Ok(docker
        .list_containers(Some(options))
        .await?
        .into_iter()
        .filter_map(|container| Some((container.labels?.remove(LABEL_JOB)?, container.id?)))
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn at(time: &str) -> DateTime<Utc> {
        time.parse().expect("time")
    }

    #[test]
    fn accepts_five_fields_and_nicknames_only() {
        for good in ["* * * * *", "*/15 9-17 * * MON-FRI", "0 3 1 * *", "@daily"] {
            assert!(parse_schedule(good).is_ok(), "{good}");
        }
        for bad in ["", "* * * *", "0 * * * * *", "61 * * * *", "every day"] {
            assert!(parse_schedule(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn a_run_is_due_once_however_late_the_check_is() {
        let schedule = "0 3 * * *";
        let before = at("2026-12-22T02:59:00.010Z");
        let after = at("2026-12-22T03:00:00.010Z");
        assert!(is_due(schedule, before, after));
        assert!(!is_due(schedule, after, at("2026-12-22T03:01:00.010Z")));
        assert!(is_due(schedule, before, at("2026-12-22T05:30:00Z")));
        assert!(!is_due("not a schedule", before, after));
    }

    #[test]
    fn sunday_is_both_zero_and_seven() {
        let saturday = at("2026-12-26T12:00:00Z");
        let sunday = Some(at("2026-12-27T00:00:00Z"));
        assert_eq!(next_run("0 0 * * 0", saturday), sunday);
        assert_eq!(next_run("0 0 * * 7", saturday), sunday);
    }

    #[test]
    fn waits_for_the_start_of_the_next_minute() {
        assert_eq!(
            until_next_minute(at("2026-12-22T03:00:45Z")),
            Duration::from_secs(15)
        );
    }
}
