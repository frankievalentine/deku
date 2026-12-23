# Deku showcase

An app that uses Deku's features and shows, on its own page, whether each one works. `check.sh`
tests the rest: the features you can only see from outside the app.

It is a demo and a test, not a starting point for your own app. For that, use a
[template](../../templates/).

## Deploy it

```bash
deku apps create showcase
deku postgres create showcase-db && deku postgres link showcase-db showcase
deku redis create showcase-cache && deku redis link showcase-cache showcase
deku storage ensure-directory showcase /srv/showcase
deku storage mount showcase /srv/showcase /data
deku config set showcase SHOWCASE_NOTE='Hello from the server' SHOWCASE_ENVIRONMENT=production
deku ps limits showcase --memory 256m
deku domains add showcase showcase.example.com
deku deploy run showcase --path .
```

Every step except the first and the last is optional. The page shows what is not set up, with the
command that adds it.

The page is safe to publish. It is read-only, shows no connection details, and keeps errors in the
app's logs. Anything you put in `SHOWCASE_NOTE` is public.

## Check a server

Run this as root on a Deku server:

```bash
./check.sh          # apps, deploys, rollback, routing, backups
./check.sh --full   # also MySQL, MariaDB, MongoDB and a Railpack build
```

It creates its own app and services, named `showcase-check`, and removes them when it ends. It prints
`PASS`, `FAIL` or `SKIP` for each feature and exits `1` if any failed. Backups are skipped without an
object store, and the staging check without a `global_domain`.

It does not check HTTPS certificates, `git push`, build hosts, lifecycle hooks or `deku update`.

## Show a failed deploy and a rollback

`release.json` sets the version, and can break a release on purpose:

| `fault` | What happens |
| --- | --- |
| `null` | A healthy release |
| `"health"` | The health check fails, so the deploy stops and the old version keeps serving |
| `"page"` | The health check passes but the page is broken, which is what a rollback is for |

```bash
echo '{ "version": "2", "fault": "health" }' > release.json
deku deploy run showcase --path .     # fails; version 1 keeps serving

echo '{ "version": "3", "fault": "page" }' > release.json
deku deploy run showcase --path .     # goes live, broken
deku deploy rollback showcase         # version 1 is back
```

## Files

- `src/web.ts`: the web process
- `src/worker.ts`: the background worker
- `src/release.ts`: the release command, which runs the migrations
- `src/tick.ts`: the scheduled job
- `src/checks.ts`: what the page checks
- `check.sh`: checks a server from the outside
