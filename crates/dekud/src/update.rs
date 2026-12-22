//! Updating Deku itself.
//!
//! dekud cannot replace its own binary: its unit mounts `/usr` read-only, and the installer
//! restarts it halfway through. So an update runs as a separate systemd unit that outlives dekud,
//! using the installer built into this binary, which carries the key releases are signed with.
//! Progress is kept in files under the data directory, so the next dekud can report on it.

use std::path::{Path, PathBuf};

use anyhow::{anyhow, bail, Context, Result};
use deku_core::version::release_version;
use serde::{Deserialize, Serialize};
use sqlx::SqlitePool;
use tokio::process::Command;

use crate::config::DekuConfig;

const INSTALLER: &str = include_str!("../../../scripts/install.sh");
const RUNNER: &str = include_str!("update.sh");
const UNIT: &str = "deku-update.service";
const DEKU_UNIT_PATH: &str = "/etc/systemd/system/deku.service";
const LOG_LINES: usize = 200;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum UpdateState {
    Idle,
    Running,
    Updated,
    /// Stopped before anything was replaced.
    Failed,
    /// The new version did not start, and the previous one was put back.
    Restored,
    /// Neither version starts.
    Broken,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct UpdateRecord {
    from: String,
    target: String,
    started_at: chrono::DateTime<chrono::Utc>,
}

#[derive(Debug, Serialize)]
pub struct UpdateStatus {
    /// Whether this host can update itself. `reason` says why when it cannot.
    pub supported: bool,
    pub reason: Option<String>,
    pub state: UpdateState,
    pub from: Option<String>,
    pub target: Option<String>,
    pub started_at: Option<chrono::DateTime<chrono::Utc>>,
    pub log: Vec<String>,
}

fn update_dir(cfg: &DekuConfig) -> PathBuf {
    cfg.data_dir.join("update")
}

/// Why this host cannot update itself, if it cannot.
fn unsupported_reason() -> Option<&'static str> {
    if !cfg!(target_os = "linux") || !Path::new("/run/systemd/system").exists() {
        return Some("Updates from here need a Linux host that runs systemd.");
    }
    if std::env::var_os("INVOCATION_ID").is_none() || !Path::new(DEKU_UNIT_PATH).exists() {
        return Some("Updates from here need dekud to run as the deku service.");
    }
    None
}

async fn unit_is_active() -> bool {
    Command::new("systemctl")
        .args(["is-active", "--quiet", UNIT])
        .status()
        .await
        .is_ok_and(|status| status.success())
}

/// What the runner reported. A unit that is gone without a result was killed.
fn finished_state(result: Option<&str>) -> UpdateState {
    match result.map(str::trim) {
        Some("updated") => UpdateState::Updated,
        Some("restored") => UpdateState::Restored,
        Some("broken") => UpdateState::Broken,
        _ => UpdateState::Failed,
    }
}

pub async fn status(cfg: &DekuConfig) -> UpdateStatus {
    let dir = update_dir(cfg);
    let reason = unsupported_reason();
    let record = tokio::fs::read(dir.join("record.json"))
        .await
        .ok()
        .and_then(|bytes| serde_json::from_slice::<UpdateRecord>(&bytes).ok());
    let state = if record.is_none() {
        UpdateState::Idle
    } else if reason.is_none() && unit_is_active().await {
        UpdateState::Running
    } else {
        finished_state(
            tokio::fs::read_to_string(dir.join("result"))
                .await
                .ok()
                .as_deref(),
        )
    };
    let log = match record {
        Some(_) => tokio::fs::read(dir.join("update.log"))
            .await
            .map(|bytes| {
                let text = String::from_utf8_lossy(&bytes);
                let lines: Vec<&str> = text.lines().collect();
                lines[lines.len().saturating_sub(LOG_LINES)..]
                    .iter()
                    .map(|line| (*line).to_string())
                    .collect()
            })
            .unwrap_or_default(),
        None => Vec::new(),
    };
    UpdateStatus {
        supported: reason.is_none(),
        reason: reason.map(str::to_string),
        state,
        from: record.as_ref().map(|record| record.from.clone()),
        target: record.as_ref().map(|record| record.target.clone()),
        started_at: record.map(|record| record.started_at),
        log,
    }
}

/// Start replacing this version with `target`, and return once the work is under way.
pub async fn start(pool: &SqlitePool, cfg: &DekuConfig, target: &str) -> Result<()> {
    if let Some(reason) = unsupported_reason() {
        bail!("{reason}");
    }
    if unit_is_active().await {
        bail!("an update is already running");
    }
    // The restart would cut a deploy off, and it would be marked failed.
    if crate::db::queries::count_deploys_in_progress(pool).await? > 0 {
        bail!("a deploy is running; update when it has finished");
    }

    let binary = std::env::current_exe().context("could not find the dekud binary")?;
    let install_dir = binary
        .parent()
        .ok_or_else(|| anyhow!("could not find where dekud is installed"))?;

    let dir = update_dir(cfg);
    let _ = tokio::fs::remove_dir_all(&dir).await;
    tokio::fs::create_dir_all(&dir).await?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        tokio::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o700)).await?;
    }
    tokio::fs::write(dir.join("install.sh"), INSTALLER).await?;
    tokio::fs::write(dir.join("update.sh"), RUNNER).await?;
    sqlx::query("VACUUM INTO ?1")
        .bind(dir.join("before.db").to_string_lossy().into_owned())
        .execute(pool)
        .await
        .context("could not save a copy of the database")?;
    let record = UpdateRecord {
        from: release_version().to_string(),
        target: target.to_string(),
        started_at: chrono::Utc::now(),
    };

    let mut command = Command::new("systemd-run");
    command
        .arg(format!("--unit={UNIT}"))
        .arg(format!("--description=Update Deku to {target}"))
        .args(["--collect", "--quiet"]);
    let mut settings = vec![
        ("DEKU_VERSION", target.to_string()),
        ("DEKU_PREVIOUS_VERSION", record.from.clone()),
        ("DEKU_UPDATE_DIR", dir.display().to_string()),
        ("DEKU_DATA_DIR", cfg.data_dir.display().to_string()),
        (
            "DEKU_CONFIG_DIR",
            deku_core::paths::config_dir().display().to_string(),
        ),
        ("DEKU_API_PORT", cfg.api_port.to_string()),
        ("ANGIE_CONF_DIR", cfg.angie_conf_dir.display().to_string()),
        ("INSTALL_DIR", install_dir.display().to_string()),
        ("SYSTEMD_UNIT_PATH", DEKU_UNIT_PATH.to_string()),
        // There is nobody to answer a prompt.
        ("DEKU_INSTALL_FORCE_DEFAULTS", "1".to_string()),
        ("NO_COLOR", "1".to_string()),
    ];
    // A host that installs from a mirror keeps updating from it.
    for name in ["HOME", "DEKU_REPO", "DEKU_RELEASE_BASE_URL"] {
        if let Ok(value) = std::env::var(name) {
            settings.push((name, value));
        }
    }
    for (name, value) in settings {
        command.arg(format!("--setenv={name}={value}"));
    }
    let output = command
        .arg("/bin/bash")
        .arg(dir.join("update.sh"))
        .output()
        .await
        .context("could not run systemd-run")?;
    if !output.status.success() {
        bail!(
            "systemd did not start the update: {}",
            String::from_utf8_lossy(&output.stderr).trim()
        );
    }
    // Written once the unit is up, so nobody reads an update that has yet to start as a failed one.
    tokio::fs::write(dir.join("record.json"), serde_json::to_vec(&record)?).await?;
    tracing::info!(from = %record.from, %target, "update started");
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{finished_state, UpdateState, INSTALLER, RUNNER};

    /// The runner sources the installer and calls into it, so renaming one of these would only
    /// show up as a failed update on someone's host.
    #[test]
    fn installer_has_what_the_runner_calls() {
        for function in ["download_checksums", "download_artifact", "verify_artifact"] {
            assert!(RUNNER.contains(&format!("    {function}")));
            assert!(INSTALLER.contains(&format!("\n{function}() {{")));
        }
        assert!(INSTALLER.contains(r#"if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then"#));
    }

    #[test]
    fn an_update_without_a_result_counts_as_failed() {
        assert_eq!(finished_state(Some("updated\n")), UpdateState::Updated);
        assert_eq!(finished_state(Some("restored\n")), UpdateState::Restored);
        assert_eq!(finished_state(None), UpdateState::Failed);
    }
}
