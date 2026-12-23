use anyhow::Result;
use clap::{Args, Subcommand};

use crate::client::DekuClient;

#[derive(Debug, Args)]
pub struct CronArgs {
    #[command(subcommand)]
    command: CronCommands,
}

#[derive(Debug, Subcommand)]
enum CronCommands {
    /// List cron entries for an app
    List { app: String },
    /// Add a cron entry for an app
    Add {
        app: String,
        /// Five fields in UTC: minute, hour, day, month, weekday. For example '0 3 * * *'
        schedule: String,
        /// Runs in a fresh container from the app's live production image
        command: String,
    },
    /// Remove a cron entry
    Remove { app: String, id: String },
}

pub async fn run(args: CronArgs, client: &DekuClient) -> Result<()> {
    match args.command {
        CronCommands::List { app } => {
            let data = client.get(&format!("/api/apps/{app}/cron")).await?;
            if let Some(entries) = data.as_array() {
                if entries.is_empty() {
                    println!("No cron entries for '{app}'.");
                } else {
                    println!(
                        "{:<36} {:<16} {:<17} {:<34} COMMAND",
                        "ID", "SCHEDULE", "NEXT RUN (UTC)", "LAST RUN (UTC)"
                    );
                    println!("{}", "-".repeat(116));
                    for e in entries {
                        println!(
                            "{:<36} {:<16} {:<17} {:<34} {}",
                            e["id"].as_str().unwrap_or("-"),
                            e["schedule"].as_str().unwrap_or("-"),
                            minute(&e["next_run_at"]).unwrap_or_else(|| "bad schedule".to_string()),
                            last_run(e),
                            e["command"].as_str().unwrap_or("-"),
                        );
                    }
                }
            }
        }
        CronCommands::Add {
            app,
            schedule,
            command,
        } => {
            let entry = client
                .post(
                    &format!("/api/apps/{app}/cron"),
                    serde_json::json!({ "schedule": schedule, "command": command }),
                )
                .await?;
            println!("Cron entry added to '{app}'.");
            if let Some(next) = minute(&entry["next_run_at"]) {
                println!("Next run: {next} UTC");
            }
        }
        CronCommands::Remove { app, id } => {
            client.delete(&format!("/api/apps/{app}/cron/{id}")).await?;
            println!("Cron entry '{id}' removed from '{app}'.");
        }
    }
    Ok(())
}

/// "2026-12-22T03:00:00Z" as "2026-12-22 03:00".
fn minute(time: &serde_json::Value) -> Option<String> {
    Some(time.as_str()?.get(..16)?.replace('T', " "))
}

/// The last run and how it ended, such as "2026-12-22 03:00 failed (exit 1)".
fn last_run(entry: &serde_json::Value) -> String {
    let Some(started) = minute(&entry["last_run_at"]) else {
        return "never".to_string();
    };
    let status = entry["last_status"].as_str().unwrap_or("-");
    match entry["last_exit_code"].as_i64() {
        Some(code) if code != 0 => format!("{started} {status} (exit {code})"),
        _ => format!("{started} {status}"),
    }
}
