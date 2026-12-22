FROM composer:2 AS vendor
WORKDIR /app
RUN composer create-project laravel/laravel . "^13.0" --prefer-dist --no-interaction --no-dev
# Linking a Deku database sets DATABASE_URL. Laravel reads DB_URL and DB_CONNECTION, so these
# edits make a linked database the default, and SQLite the fallback.
RUN sed -i "s/env('DB_URL')/env('DB_URL', env('DATABASE_URL'))/" config/database.php \
    && sed -i "s/'default' => env('DB_CONNECTION', 'sqlite')/'default' => env('DB_CONNECTION', match (parse_url(env('DATABASE_URL', ''), PHP_URL_SCHEME)) { 'postgres', 'postgresql' => 'pgsql', 'mysql' => 'mysql', default => 'sqlite' })/" config/database.php \
    && sed -i "/^DB_CONNECTION=/d" .env \
    && php -l config/database.php \
    && grep -q "'default' => .*DATABASE_URL" config/database.php
COPY overrides/routes/web.php /app/routes/web.php
COPY overrides/resources/views/welcome.blade.php /app/resources/views/welcome.blade.php

FROM dunglas/frankenphp:1-php8.5-alpine
WORKDIR /app
RUN install-php-extensions opcache pcntl pdo_mysql pdo_pgsql pdo_sqlite redis
COPY --from=vendor /app /app
COPY Procfile /app/Procfile
ENV APP_ENV=production
ENV APP_DEBUG=false
ENV APP_URL=http://localhost
ENV LOG_CHANNEL=stderr
EXPOSE 8000
CMD ["frankenphp", "php-server", "--root", "public/", "--listen", ":8000"]
