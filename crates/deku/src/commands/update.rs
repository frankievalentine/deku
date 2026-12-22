use std::time::Duration;

use anyhow::{bail, Result};
use clap::Args;

use crate::client::DekuClient;

/// An update downloads a release and restarts two services; one that takes longer is stuck.
const TIMEOUT: Duration = Duration::from_secs(15 * 60);

#[derive(Debug, Clone, Args, Default)]
pub struct UpdateArgs {
    #[arg(long, help = "Only say whether a newer release is available")]
    check: bool,
}

pub async fn run(args: UpdateArgs, client: &DekuClient) -> Result<()> {
    let version = client.get("/api/version").await?;
    let installed = version["current_version"].as_str().unwrap_or("-");
    let Some(latest) = version["latest_version"].as_str() else {
        bail!(
            "could not look up the latest release: {}",
            version["error"].as_str().unwrap_or("no answer")
        );
    };
    println!("Installed:  {installed}");
    println!("Latest:     {latest}");
    if version["update_available"].as_bool() != Some(true) {
        println!("Deku is up to date.");
        return Ok(());
    }
    if args.check {
        println!("Run `deku update` to install {latest}.");
        return Ok(());
    }

    client
        .post("/api/update", serde_json::json!({ "version": latest }))
        .await?;
    println!("Updating to {latest}. Apps keep running while Deku restarts.");

    let started = std::time::Instant::now();
    let mut printed = 0;
    while started.elapsed() < TIMEOUT {
        tokio::time::sleep(Duration::from_secs(2)).await;
        // The daemon is away for a moment while it is replaced.
        let Ok(status) = client.get("/api/update").await else {
            continue;
        };
        let log = status["log"].as_array().cloned().unwrap_or_default();
        for line in log.iter().skip(printed) {
            println!("  {}", line.as_str().unwrap_or_default());
        }
        printed = printed.max(log.len());
        match status["state"].as_str() {
            Some("updated") => {
                println!("Updated to {latest}.");
                return Ok(());
            }
            Some("failed") => bail!("the update failed; Deku is still running {installed}"),
            Some("restored") => {
                bail!("{latest} did not start, so {installed} was put back and is running")
            }
            Some("broken") => {
                bail!("the update failed and {installed} did not start again; check `journalctl -u deku -n 100`")
            }
            _ => {}
        }
    }
    bail!("the update has not finished; check `journalctl -u deku-update -u deku -n 100`")
}
