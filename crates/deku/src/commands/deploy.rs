use crate::client::{DekuClient, EventStream};
use anyhow::{anyhow, Context, Result};
use clap::{Args, Subcommand};

#[derive(Debug, Args)]
pub struct DeployArgs {
    #[command(subcommand)]
    command: DeployCommands,
}

#[derive(Debug, Subcommand)]
enum DeployCommands {
    /// Deploy an app from the current directory (or --path)
    Run {
        #[arg(help = "App name")]
        app: String,
        #[arg(long, help = "Source directory", default_value = ".")]
        path: String,
        #[arg(long, help = "Docker image to deploy instead of building")]
        image: Option<String>,
        #[arg(long, help = "Force builder: dockerfile|railpack|pack|compose")]
        builder: Option<String>,
        #[arg(
            long,
            help = "Build host: omit for the configured default, 'local' to build here, or the configured build host name"
        )]
        build_host: Option<String>,
        #[arg(long, help = "Environment slug to deploy into; defaults to production")]
        environment: Option<String>,
    },
    /// List deployments for an app
    List {
        #[arg(help = "App name")]
        app: String,
    },
    /// Roll back to the previous deployment
    Rollback {
        #[arg(help = "App name")]
        app: String,
        #[arg(long, help = "Specific deployment ID to roll back to")]
        to: Option<String>,
        #[arg(
            long,
            help = "Environment slug to roll back within; defaults to production"
        )]
        environment: Option<String>,
    },
    /// Manage per-app deploy tokens for CI and provider webhooks
    Token {
        #[command(subcommand)]
        command: TokenCommands,
    },
}

#[derive(Debug, Subcommand)]
enum TokenCommands {
    /// List an app's deploy tokens
    List {
        #[arg(help = "App name")]
        app: String,
    },
    /// Mint a deploy token; the token is printed once
    Create {
        #[arg(help = "App name")]
        app: String,
        #[arg(long, default_value = "ci", help = "Label for the token")]
        name: String,
    },
    /// Revoke a deploy token by id
    Revoke {
        #[arg(help = "App name")]
        app: String,
        #[arg(help = "Token id from `deploy token list`")]
        id: String,
    },
}

pub async fn run(args: DeployArgs, client: &DekuClient) -> Result<()> {
    match args.command {
        DeployCommands::Run {
            app,
            path,
            image,
            builder,
            build_host,
            environment,
        } => {
            if let Some(img) = image {
                println!("Deploying image '{img}' to app '{app}'...");
                let mut body = serde_json::json!({ "source": "image", "image": img });
                if let Some(b) = builder {
                    body["builder"] = serde_json::Value::String(b);
                }
                if let Some(h) = build_host {
                    body["build_host"] = serde_json::Value::String(h);
                }
                if let Some(e) = environment {
                    body["environment"] = serde_json::Value::String(e);
                }
                let events = open_events(client, &app).await?;
                client
                    .post(&format!("/api/apps/{app}/deploy"), body)
                    .await?;
                println!("Deploy started. Streaming logs:");
                follow_deploy(events, &app, "deploy", DeployFollower::deploy()).await?;
            } else {
                // Build a tar.gz of the source directory and upload it
                let src = std::path::Path::new(&path)
                    .canonicalize()
                    .map_err(|e| anyhow!("cannot resolve path '{path}': {e}"))?;

                println!("Packaging '{}'...", src.display());
                let archive = build_archive(&src)?;
                let size_kb = archive.len() / 1024;
                println!("Uploading {size_kb}KB archive to daemon...");

                let mut params: Vec<String> = Vec::new();
                if let Some(b) = builder {
                    params.push(format!("builder={b}"));
                }
                if let Some(h) = build_host {
                    params.push(format!("build_host={h}"));
                }
                if let Some(e) = environment {
                    params.push(format!("environment={e}"));
                }
                let mut query = format!("/api/apps/{app}/deploy/archive");
                if !params.is_empty() {
                    query.push('?');
                    query.push_str(&params.join("&"));
                }
                let events = open_events(client, &app).await?;
                client.post_archive(&query, archive).await?;
                println!("Deploy started. Streaming logs:");
                follow_deploy(events, &app, "deploy", DeployFollower::deploy()).await?;
            }
        }

        DeployCommands::List { app } => {
            let data = client.get(&format!("/api/apps/{app}/deployments")).await?;
            if let Some(deploys) = data.as_array() {
                if deploys.is_empty() {
                    println!("No deployments found.");
                } else {
                    println!(
                        "{:<10} {:<12} {:<20} {:<34} CREATED",
                        "ID", "STATUS", "IMAGE", "URL"
                    );
                    println!("{}", "-".repeat(110));
                    for d in deploys {
                        let id = &d["id"].as_str().unwrap_or("?")
                            [..8.min(d["id"].as_str().unwrap_or("?").len())];
                        let status = d["status"].as_str().unwrap_or("-");
                        let image = d["image_tag"].as_str().unwrap_or("-");
                        let created = d["created_at"].as_str().unwrap_or("-");
                        // Absent while a deployment is no longer retained, or when
                        // no global domain is configured.
                        let url = d["preview_url"].as_str().unwrap_or("-");
                        println!(
                            "{:<10} {:<12} {:<20} {:<34} {}",
                            id,
                            status,
                            &image[..20.min(image.len())],
                            &url[..34.min(url.len())],
                            &created[..19.min(created.len())]
                        );
                    }
                }
            }
        }

        DeployCommands::Token { command } => match command {
            TokenCommands::List { app } => {
                let data = client
                    .get(&format!("/api/apps/{app}/deploy-tokens"))
                    .await?;
                let empty = Vec::new();
                let tokens = data.as_array().unwrap_or(&empty);
                if tokens.is_empty() {
                    println!("No deploy tokens for '{app}'.");
                } else {
                    println!("{:<38} {:<16} {:<20} LAST USED", "ID", "NAME", "CREATED");
                    println!("{}", "-".repeat(96));
                    for token in tokens {
                        println!(
                            "{:<38} {:<16} {:<20} {}",
                            token["id"].as_str().unwrap_or("-"),
                            token["name"].as_str().unwrap_or("-"),
                            token["created_at"].as_str().unwrap_or("-"),
                            token["last_used_at"].as_str().unwrap_or("never"),
                        );
                    }
                }
            }
            TokenCommands::Create { app, name } => {
                let data = client
                    .post(
                        &format!("/api/apps/{app}/deploy-tokens"),
                        serde_json::json!({ "name": name }),
                    )
                    .await?;
                let token = data["token"].as_str().unwrap_or("");
                println!("Deploy token created for '{app}' (name: {name}).");
                println!();
                println!("  {token}");
                println!();
                println!("This token is shown once and cannot be retrieved later. It can only");
                println!("trigger deploys for '{app}'. Example:");
                println!();
                println!("  curl -X POST -H \"Authorization: Bearer {token}\" \\");
                println!(
                    "    http://127.0.0.1:2810/api/apps/{app}/deploy --data '{{\"source\":\"image\",\"image\":\"nginx:alpine\"}}'"
                );
            }
            TokenCommands::Revoke { app, id } => {
                client
                    .delete(&format!("/api/apps/{app}/deploy-tokens/{id}"))
                    .await?;
                println!("Revoked deploy token '{id}' for '{app}'.");
            }
        },

        DeployCommands::Rollback {
            app,
            to,
            environment,
        } => {
            let events = open_events(client, &app).await?;
            let mut body = serde_json::json!({});
            if let Some(id) = to {
                body["deployment_id"] = serde_json::Value::String(id);
            }
            if let Some(slug) = environment {
                body["environment"] = serde_json::Value::String(slug);
            }
            client
                .post(&format!("/api/apps/{app}/rollback"), body)
                .await?;
            println!("Rollback started. Streaming logs:");
            follow_deploy(events, &app, "rollback", DeployFollower::rollback()).await?;
            println!("Rolled back '{app}'.");
        }
    }
    Ok(())
}

fn build_archive(source_dir: &std::path::Path) -> Result<Vec<u8>> {
    let mut buf = Vec::new();
    {
        let enc = flate2::write::GzEncoder::new(&mut buf, flate2::Compression::default());
        let mut tar = tar::Builder::new(enc);
        tar.append_dir_all(".", source_dir)?;
        let enc = tar.into_inner()?;
        enc.finish()?;
    }
    Ok(buf)
}

/// How far a followed deploy has come.
#[derive(Debug, PartialEq)]
enum Progress {
    Running,
    Succeeded,
    Failed,
}

/// Reads an app's event stream from the start of one deploy to its end.
struct DeployFollower {
    /// The event the followed deploy begins with. A deploy waits for one that is already running,
    /// whose outcome must not be taken for its own.
    begins_with: &'static str,
    started: bool,
}

impl DeployFollower {
    fn deploy() -> Self {
        Self {
            begins_with: "deploy.started",
            started: false,
        }
    }

    fn rollback() -> Self {
        Self {
            begins_with: "deploy.rollback.started",
            started: false,
        }
    }

    /// The lines to print for an event, and where the deploy stands after it.
    fn read(&mut self, event: &serde_json::Value) -> (Vec<String>, Progress) {
        let etype = event["event_type"].as_str().unwrap_or("");
        let payload = crate::client::event_payload(event);

        if etype == self.begins_with {
            self.started = true;
        }
        // The daemon gave up on the rollback before it began, so nothing else follows.
        let rejected = etype == "deploy.rollback.rejected";
        if !(self.started || rejected)
            || !(etype.starts_with("build.") || etype.starts_with("deploy."))
        {
            return (Vec::new(), Progress::Running);
        }

        let mut lines = Vec::new();
        if let Some(line) = payload["line"].as_str() {
            lines.push(format!("  {line}"));
        } else if etype == "deploy.replica_ready" && payload["ready"] == false {
            let replica = payload["replica"].as_u64().unwrap_or(0);
            lines.push(format!(
                "[deploy.replica_not_ready] web replica {replica} failed its health check"
            ));
        } else if let Some(detail) = ["url", "error", "reason"]
            .iter()
            .find_map(|key| payload[*key].as_str())
        {
            lines.push(format!("[{etype}] {detail}"));
        } else {
            lines.push(format!("[{etype}]"));
        }
        // The build's own address stays valid while the deployment is retained, after later
        // deploys too.
        if let Some(build_url) = payload["deployment_url"].as_str() {
            lines.push(format!("  this build: {build_url}"));
        }

        // `deploy.live` only says traffic moved, and an app without a web process never sends it.
        // `deploy.rollback` is mid-deploy: the outcome arrives in the `deploy.failed` after it.
        let progress = match etype {
            "deploy.complete" => Progress::Succeeded,
            "deploy.failed" | "deploy.rollback.rejected" => Progress::Failed,
            _ => Progress::Running,
        };
        (lines, progress)
    }
}

/// Connect to an app's events. Call this before asking for the deploy, so none of its events is
/// missed.
async fn open_events(client: &DekuClient, app: &str) -> Result<EventStream> {
    client
        .open_sse(&format!("/api/apps/{app}/events/stream"))
        .await
}

/// Print a deploy's events until it ends. Anything but a finished deploy is an error, so the
/// command exits non-zero and a script or CI job stops there.
async fn follow_deploy(
    events: EventStream,
    app: &str,
    what: &str,
    mut follower: DeployFollower,
) -> Result<()> {
    let unfinished = format!(
        "could not follow the {what} to its end; check `deku deploy list {app}` for the result"
    );
    let mut progress = Progress::Running;
    events
        .read(|data| {
            if let Ok(event) = serde_json::from_str::<serde_json::Value>(data) {
                let (lines, now) = follower.read(&event);
                for line in lines {
                    println!("{line}");
                }
                progress = now;
            }
            progress == Progress::Running
        })
        .await
        .context(unfinished.clone())?;

    match progress {
        Progress::Succeeded => Ok(()),
        Progress::Failed => Err(anyhow!("the {what} of '{app}' failed")),
        Progress::Running => Err(anyhow!(unfinished)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{json, Value};

    fn event(event_type: &str, payload: Value) -> Value {
        json!({ "event_type": event_type, "payload": payload.to_string() })
    }

    #[test]
    fn a_failed_health_check_is_not_reported_as_ready() {
        let mut follower = DeployFollower::deploy();
        follower.read(&event("deploy.started", json!({ "deploy_id": "a" })));
        let (lines, progress) = follower.read(&event(
            "deploy.replica_ready",
            json!({ "replica": 0, "port": 30000, "ready": false }),
        ));
        assert_eq!(
            lines,
            ["[deploy.replica_not_ready] web replica 0 failed its health check"]
        );
        assert_eq!(progress, Progress::Running);

        let (lines, _) = follower.read(&event(
            "deploy.replica_ready",
            json!({ "replica": 0, "port": 30000, "ready": true }),
        ));
        assert_eq!(lines, ["[deploy.replica_ready]"]);
    }

    #[test]
    fn a_rollback_reports_its_own_outcome_not_the_deploy_it_waited_for() {
        let mut follower = DeployFollower::rollback();
        let done = event("deploy.complete", json!({ "deploy_id": "a" }));
        assert_eq!(follower.read(&done), (Vec::new(), Progress::Running));
        assert_eq!(
            DeployFollower::deploy().read(&done),
            (Vec::new(), Progress::Running)
        );

        let started = event("deploy.rollback.started", json!({ "image": "deku/a:1" }));
        assert_eq!(follower.read(&started).1, Progress::Running);
        let failed = event("deploy.failed", json!({ "error": "health checks failed" }));
        assert_eq!(follower.read(&failed).1, Progress::Failed);
    }

    #[test]
    fn a_rollback_the_daemon_rejects_ends_as_failed() {
        let rejected = event("deploy.rollback.rejected", json!({ "error": "no release" }));
        assert_eq!(
            DeployFollower::rollback().read(&rejected),
            (
                vec!["[deploy.rollback.rejected] no release".to_string()],
                Progress::Failed
            )
        );
    }
}
