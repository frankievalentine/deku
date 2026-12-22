# Django Starter

This template is a minimal Django app adapted for Deku with the `railpack` builder.

It deploys as a plain Deku app with environment-driven configuration.

## Deploy

```bash
deku apps create django-demo
deku deploy run django-demo --path /absolute/path/to/repo/templates/django
```

## Runtime Notes

- Health endpoint: `/health`
- Default database: SQLite, inside the container, so a deploy resets it. Use it to try the
  template, not to keep data.
- The `release` entry in the `Procfile` runs migrations on every deploy. A failed migration fails
  the deploy, and the previous version keeps serving. It needs a linked database: with SQLite it
  migrates a file that the running app does not see.
- `SECRET_KEY` is generated and persisted on first boot; set `SECRET_KEY` to pin your own, or
  `DEKU_SECRET_KEY_FILE` to change where the generated key is stored
- `ALLOWED_HOSTS` defaults to `*`; set a comma-separated `ALLOWED_HOSTS` to restrict it

## Add Postgres

```bash
deku postgres create django-db
deku postgres link django-db django-demo
deku deploy run django-demo --path /absolute/path/to/repo/templates/django
```

Linking sets `DATABASE_URL`, which the app uses when it is present.

## Files

- `deku.toml`: Deku builder and deploy settings
- `Procfile`: start command and migrations
- `requirements.txt`: Python dependencies
- `config/`: Django project configuration
