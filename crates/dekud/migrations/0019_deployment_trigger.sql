-- What started a deployment: cli, git, token, dashboard or api. Null for deployments made before
-- this column existed.

ALTER TABLE deployments ADD COLUMN triggered_by TEXT;
