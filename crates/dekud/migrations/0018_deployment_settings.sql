-- The `[deploy]` settings of the deku.toml a release was built with, as JSON.
--
-- A redeploy or a rollback starts from the image, which does not carry deku.toml, so the port and
-- health check a release needs have to be remembered with it. Null when it had none, and for
-- deployments made before this column existed.

ALTER TABLE deployments ADD COLUMN deploy_settings TEXT;
