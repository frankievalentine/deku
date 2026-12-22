# Laravel Starter

This template adapts Laravel to Deku as a Dockerfile-driven app.

To keep the template lightweight and current, the Docker build creates a fresh Laravel skeleton and then overlays the local route and view files checked into this directory.

## Deploy

```bash
deku apps create laravel-demo
deku deploy run laravel-demo --path /absolute/path/to/repo/templates/laravel
```

## Runtime Notes

- Health endpoint: `/health`
- Builder: `dockerfile`
- Runtime port: `8000`
- Server: FrankenPHP
- PHP extensions for Postgres, MySQL, SQLite and Redis are installed
- Default database: SQLite, inside the container, so a deploy resets it
- The `release` entry in the `Procfile` runs migrations on every deploy
- Optional managed services: `deku postgres`, `deku mysql`, `deku redis`

## Before Production

The image build generates an `APP_KEY`. A later build can generate a different one, which signs
everyone out and makes encrypted data unreadable, so set your own:

```bash
deku config set laravel-demo APP_KEY="base64:$(openssl rand -base64 32)"
```

## Add A Database

```bash
deku postgres create laravel-db
deku postgres link laravel-db laravel-demo
deku deploy run laravel-demo --path /absolute/path/to/repo/templates/laravel
```

`deku mysql` works the same way. Linking sets `DATABASE_URL`, and the template makes that database
Laravel's default. Set `DB_CONNECTION` or `DB_URL` to override it.

## Template Shape

- `Dockerfile`: bootstraps the official Laravel skeleton during the image build and points it at a linked database
- `Procfile`: start command and migrations
- `overrides/routes/web.php`: local routes layered on top of the generated skeleton
- `overrides/resources/views/welcome.blade.php`: local landing page
