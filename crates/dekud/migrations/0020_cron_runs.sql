-- The most recent run of each scheduled job.
--
-- last_status is `running`, `ok`, `failed` or `interrupted`, and null until the first run. A job
-- is started only when it is not `running`, so a slow run is never joined by a second one.

ALTER TABLE cron_entries ADD COLUMN last_run_at DATETIME;
ALTER TABLE cron_entries ADD COLUMN last_finished_at DATETIME;
ALTER TABLE cron_entries ADD COLUMN last_status TEXT;
ALTER TABLE cron_entries ADD COLUMN last_exit_code INTEGER;
