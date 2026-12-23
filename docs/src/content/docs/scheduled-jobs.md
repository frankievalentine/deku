---
title: Scheduled jobs
description: Run a command in your app's environment on a cron schedule.
---

A scheduled job runs a command at the times you set. Each run starts a fresh container from the image your app is serving in production, and removes it when the command ends.

## Add a job

```bash
deku cron add my-app '0 3 * * *' 'bun run jobs/cleanup.ts'
```

The command prints the next run time. You can also add jobs in the dashboard, under the app's **Settings → Scheduled jobs**.

The schedule has five fields: minute, hour, day of the month, month, and weekday. **Times are in UTC.**

| Schedule | Runs |
| --- | --- |
| `*/15 * * * *` | Every 15 minutes |
| `0 3 * * *` | Every day at 03:00 UTC |
| `0 9 * * MON-FRI` | Weekdays at 09:00 UTC |
| `0 0 1 * *` | On the first of every month |
| `@hourly`, `@daily`, `@weekly` | At the start of each hour, day, or week |

If you set both a day of the month and a weekday, the job runs when either one matches.

## What a job can use

- The app's production config vars and storage mounts, and its linked services
- The limits set with `deku ps limits my-app --process cron`, or the app's default limits if you set none for `cron`

Files written outside a storage mount are lost when the run ends. Jobs run in production only, not in staging or previews. Maintenance mode does not stop them.

## See how a job went

```bash
deku cron list my-app                  # next run, last run, and how it ended
deku logs my-app --source cron -n 100  # what the jobs printed
```

| Status | Meaning |
| --- | --- |
| `running` | The job has not finished yet |
| `ok` | It exited with `0` |
| `failed` | It exited with another code, or could not start |
| `interrupted` | Its container was gone when Deku started again, for example after a reboot |

A job whose last run was `failed` or `interrupted` also raises the `scheduled_job_failed` [alert](/monitoring/#alerts), which clears when a later run succeeds.

To try a command before you schedule it, use [`deku run`](/runtime-access/).

## When runs are skipped

- **The previous run has not finished.** A job never overlaps itself. There is no time limit, so a command that hangs blocks its own later runs.
- **Deku was not running.** Runs that came due while it was stopped are not made up. A job that was already running carries on, and Deku picks it up when it starts again.
- **The app has no live production release.** Jobs start with the first deploy.

## Remove a job

```bash
deku cron remove my-app <id>
```

A run in progress finishes. Destroying the app stops its running jobs.
