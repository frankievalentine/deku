//! One-off command execution: `deku run` (fresh container from the app image)
//! and `deku exec` (inside an already-running app container).

use std::collections::HashMap;

use anyhow::Result;
use bollard::container::LogOutput;
use bollard::exec::{CreateExecOptions, StartExecOptions, StartExecResults};
use bollard::models::{ContainerCreateBody, HostConfig, Mount, MountType};
use bollard::query_parameters::{
    CreateContainerOptionsBuilder, LogsOptionsBuilder, RemoveContainerOptionsBuilder,
    StartContainerOptions, WaitContainerOptions,
};
use bollard::Docker;
use chrono::{DateTime, Utc};
use futures::StreamExt;

/// Which stream a chunk of command output came from.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum OutputStream {
    Stdout,
    Stderr,
}

impl OutputStream {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Stdout => "stdout",
            Self::Stderr => "stderr",
        }
    }
}

/// A command to run in a fresh container.
pub struct OneOff<'a> {
    pub name: &'a str,
    pub image: &'a str,
    pub env: &'a [String],
    pub volumes: &'a [(String, String)],
    pub command: &'a [String],
    /// Added to the label every container of Deku's carries.
    pub labels: HashMap<String, String>,
    pub memory: Option<i64>,
    pub cpu_quota: Option<i64>,
}

/// Run a command in a fresh, non-interactive container, streaming output until
/// it exits. The container is always removed.
pub async fn run_once(
    docker: &Docker,
    spec: OneOff<'_>,
    on_output: impl FnMut(OutputStream, &str),
) -> Result<i32> {
    let id = start(docker, spec).await?;
    let result = follow(docker, &id, None, on_output).await;
    let _ = remove(docker, &id).await;
    result
}

/// Create and start a one-off container. Returns its ID; the caller removes it.
pub async fn start(docker: &Docker, spec: OneOff<'_>) -> Result<String> {
    let mounts: Vec<Mount> = spec
        .volumes
        .iter()
        .map(|(host, target)| Mount {
            source: Some(host.clone()),
            target: Some(target.clone()),
            typ: Some(MountType::BIND),
            read_only: Some(false),
            ..Default::default()
        })
        .collect();

    let mut labels = spec.labels;
    labels.insert("deku.managed".to_string(), "true".to_string());

    let body = ContainerCreateBody {
        image: Some(spec.image.to_string()),
        env: Some(crate::container::process_env(spec.env)),
        entrypoint: crate::container::command_entrypoint(docker, spec.image).await?,
        cmd: Some(spec.command.to_vec()),
        labels: Some(labels),
        host_config: Some(HostConfig {
            mounts: Some(mounts),
            // On the shared network so a one-off task reaches linked services.
            network_mode: Some(crate::container::DEKU_NETWORK.to_string()),
            // Passes a stop on to the command, as for the app's own processes.
            init: Some(true),
            memory: spec.memory,
            cpu_quota: spec.cpu_quota,
            ..Default::default()
        }),
        ..Default::default()
    };

    let options = CreateContainerOptionsBuilder::default()
        .name(spec.name)
        .build();
    let id = docker.create_container(Some(options), body).await?.id;

    if let Err(error) = docker
        .start_container(&id, None::<StartContainerOptions>)
        .await
    {
        let _ = remove(docker, &id).await;
        return Err(error.into());
    }
    Ok(id)
}

/// Stream a container's output, only what came after `since` if given, until it
/// exits. Returns its exit code.
pub async fn follow(
    docker: &Docker,
    id: &str,
    since: Option<DateTime<Utc>>,
    mut on_output: impl FnMut(OutputStream, &str),
) -> Result<i32> {
    let mut log_options = LogsOptionsBuilder::default()
        .stdout(true)
        .stderr(true)
        .follow(true);
    if let Some(since) = since {
        // Docker filters by whole seconds, so each line's own time decides the rest.
        log_options = log_options
            .since(i32::try_from(since.timestamp()).unwrap_or(0))
            .timestamps(true);
    }
    let mut stream = docker.logs(id, Some(log_options.build()));
    while let Some(item) = stream.next().await {
        let (stream, message) = match item? {
            LogOutput::StdOut { message } => (OutputStream::Stdout, message),
            LogOutput::StdErr { message } => (OutputStream::Stderr, message),
            _ => continue,
        };
        let text = String::from_utf8_lossy(&message);
        match since {
            Some(since) => {
                if let Some(line) = line_after(&text, since) {
                    on_output(stream, line);
                }
            }
            None => on_output(stream, &text),
        }
    }

    // The output can end a moment before the container does, so the exit code is waited for.
    let mut exit = docker.wait_container(id, None::<WaitContainerOptions>);
    match exit.next().await {
        Some(Ok(response)) => Ok(response.status_code as i32),
        // How bollard reports a non-zero exit code.
        Some(Err(bollard::errors::Error::DockerContainerWaitError { code, .. })) => Ok(code as i32),
        Some(Err(error)) => Err(error.into()),
        None => anyhow::bail!("Docker did not report an exit code"),
    }
}

/// The text of a line Docker prefixed with its time, if it was written after `since`.
fn line_after(line: &str, since: DateTime<Utc>) -> Option<&str> {
    match line.split_once(' ') {
        Some((time, text)) => match time.parse::<DateTime<Utc>>() {
            Ok(time) => (time > since).then_some(text),
            Err(_) => Some(line),
        },
        None => Some(line),
    }
}

/// Run a command inside an already-running container, streaming output until it
/// exits.
pub async fn exec_in(
    docker: &Docker,
    container_id: &str,
    command: &[String],
    mut on_output: impl FnMut(OutputStream, &str),
) -> Result<i32> {
    let exec = docker
        .create_exec(
            container_id,
            CreateExecOptions {
                attach_stdout: Some(true),
                attach_stderr: Some(true),
                cmd: Some(command.to_vec()),
                ..Default::default()
            },
        )
        .await?;

    match docker
        .start_exec(&exec.id, None::<StartExecOptions>)
        .await?
    {
        StartExecResults::Attached { mut output, .. } => {
            while let Some(item) = output.next().await {
                match item? {
                    LogOutput::StdOut { message } => {
                        on_output(OutputStream::Stdout, &String::from_utf8_lossy(&message))
                    }
                    LogOutput::StdErr { message } => {
                        on_output(OutputStream::Stderr, &String::from_utf8_lossy(&message))
                    }
                    _ => {}
                }
            }
        }
        StartExecResults::Detached => {}
    }

    let inspect = docker.inspect_exec(&exec.id).await?;
    Ok(inspect.exit_code.unwrap_or(0) as i32)
}

async fn remove(docker: &Docker, id: &str) -> Result<()> {
    let options = RemoveContainerOptionsBuilder::default().force(true).build();
    docker.remove_container(id, Some(options)).await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_line_already_stored_is_not_read_again() {
        let stored: DateTime<Utc> = "2026-12-23T01:04:00.250Z".parse().expect("time");
        assert_eq!(
            line_after("2026-12-23T01:04:00.249123456Z C start\n", stored),
            None
        );
        assert_eq!(
            line_after("2026-12-23T01:04:00.900000000Z next line\n", stored),
            Some("next line\n")
        );
    }
}
