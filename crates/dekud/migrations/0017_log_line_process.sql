-- Which process wrote a runtime log line, such as `web` or `worker`.
--
-- Build and release output belongs to no process, and lines stored before this
-- column existed do not say, so it is null for both.

ALTER TABLE log_lines ADD COLUMN process TEXT;
