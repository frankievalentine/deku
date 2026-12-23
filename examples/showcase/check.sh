#!/usr/bin/env bash
# Checks Deku's features on this server by deploying the showcase app and testing each one.
# Run it as root on a Deku server. It uses its own app and services, and removes them at the end.
set -uo pipefail

APP=showcase-check
DB=showcase-check-db
CACHE=showcase-check-cache
DOMAIN=showcase-check.test
FULL=false
KEEP=false

usage() {
  cat <<'USAGE'
Usage: ./check.sh [--full] [--keep]

  --full   also check MySQL, MariaDB, MongoDB and a Railpack build (downloads more images)
  --keep   leave the app and its services running afterward
USAGE
}

for arg in "$@"; do
  case "$arg" in
    --full) FULL=true ;;
    --keep) KEEP=true ;;
    -h | --help) usage; exit 0 ;;
    *) usage >&2; exit 2 ;;
  esac
done

for tool in deku curl docker; do
  command -v "$tool" >/dev/null || { echo "$tool is not installed or not on PATH." >&2; exit 2; }
done
deku apps list >/dev/null 2>&1 || { echo "Cannot reach dekud. Start it, or run this as root." >&2; exit 2; }
if deku apps info "$APP" >/dev/null 2>&1; then
  echo "An app named '$APP' already exists. Remove it with: deku apps destroy $APP --force" >&2
  exit 2
fi

HERE="$(cd "$(dirname "$0")" && pwd)"
WORK="$(mktemp -d)"
DATA="$(mktemp -d /srv/showcase-check.XXXXXX)"
CREATED=()
passed=0
failed=0
skipped=0

pass() { passed=$((passed + 1)); printf 'PASS  %s\n' "$1"; }
fail() { failed=$((failed + 1)); printf 'FAIL  %s\n' "$1"; [[ -s "$WORK/out" ]] && tail -n 8 "$WORK/out" | sed 's/^/      /'; }
skip() { skipped=$((skipped + 1)); printf 'SKIP  %s: %s\n' "$1" "$2"; }

# check NAME COMMAND...: passes when the command succeeds.
check() {
  local name="$1"
  shift
  if "$@" >"$WORK/out" 2>&1; then pass "$name"; else fail "$name"; fi
}

quiet() { "$@" >"$WORK/out" 2>&1; }

cleanup() {
  if $KEEP; then
    echo "Kept '$APP'. Remove it with: deku apps destroy $APP --force"
  else
    deku apps destroy "$APP" --force >/dev/null 2>&1
    local service
    for service in ${CREATED[@]+"${CREATED[@]}"}; do
      # Word splitting gives the engine and the name.
      # shellcheck disable=SC2086
      set -- $service
      deku "$1" destroy "$2" >/dev/null 2>&1
    done
    rm -rf "$DATA"
  fi
  rm -rf "$WORK"
}
trap cleanup EXIT

# Requests go through Angie on this server, so the domain needs no DNS.
get() { curl -sS -m 10 -H "Host: ${2:-$DOMAIN}" "http://127.0.0.1$1"; }
status() { curl -s -m 10 -o /dev/null -w '%{http_code}' "${@:2}" -H "Host: $DOMAIN" "http://127.0.0.1$1"; }
returns() { local got; got="$(status "$1" "${@:3}")"; echo "$1 returned $got, expected $2"; [[ "$got" == "$2" ]]; }

# wait_for SECONDS COMMAND...: retries every second, and prints only the last attempt.
wait_for() {
  local end=$((SECONDS + $1)) code
  shift
  while true; do
    "$@" >"$WORK/attempt" 2>&1
    code=$?
    ((code == 0 || SECONDS >= end)) && break
    sleep 1
  done
  cat "$WORK/attempt"
  return "$code"
}

# contains TEXT COMMAND...: whether the output has the text. The output is read whole, because
# stopping early (as grep -q does) would make the command fail on a closed pipe.
contains() {
  local text="$1" out
  shift
  out="$("$@")"
  printf '%s\n' "$out"
  [[ "$out" == *"$text"* ]]
}

# feature ID: whether the app itself reports that feature as working.
feature() {
  local row
  row="$(get /api/status | grep -oE "\"id\":\"$1\"[^}]*")"
  echo "$row"
  [[ "$row" == *'"state":"working"'* ]]
}
serves() { contains "\"version\":\"$1\"" get /api/status; }

# release VERSION FAULT: a copy of the app as that release.
release() {
  rm -rf "$WORK/app"
  mkdir "$WORK/app"
  tar -C "$HERE" --exclude node_modules -cf - . | tar -C "$WORK/app" -xf -
  printf '{ "version": "%s", "fault": %s }\n' "$1" "$2" >"$WORK/app/release.json"
}
deploy() { release "$1" "$2" && deku deploy run "$APP" --path "$WORK/app"; }

service() {
  local engine="$1" name="$2"
  deku "$engine" create "$name" && CREATED+=("$engine $name") && deku "$engine" link "$name" "$APP"
}

echo "Checking $(deku version) with the app '$APP'."
echo

quiet deku apps create "$APP" || { fail "Create an app"; exit 1; }
pass "Create an app"
check "Create and link Postgres" service postgres "$DB"
check "Create and link Redis" service redis "$CACHE"
check "Add a domain" deku domains add "$APP" "$DOMAIN"
check "Set a config value" deku config set "$APP" "SHOWCASE_NOTE=Set by check.sh"
check "Set a memory limit" deku ps limits "$APP" --memory 256m
check "Mount storage" deku storage mount "$APP" "$DATA" /data
check "Scale to two web processes" deku ps scale "$APP" web=2

if ! quiet deploy 1 null; then
  fail "Deploy"
  echo "The other checks need a running app, so this stops here."
  exit 1
fi
pass "Deploy"
check "Serve the app through Angie" wait_for 15 serves 1
check "App reaches Postgres" wait_for 15 feature postgres
check "App reaches Redis" wait_for 15 feature redis
check "Release command ran" feature release
check "Worker is running" wait_for 15 feature worker
check "Config value reached the app" feature config
check "Storage is mounted" feature storage
check "Memory limit is applied" feature limits
two_copies() { contains '2 copies' get /api/status; }
check "Two web processes answer" wait_for 15 two_copies

# Ask for the page throughout a bad deploy. Every answer has to come from the old version.
bad_deploy_is_stopped() {
  (
    while [[ ! -e "$WORK/stop" ]]; do
      serves 1 || echo "a request did not reach version 1" >>"$WORK/missed"
      sleep 0.3
    done
  ) &
  local watcher=$! code=0
  deploy 2 '"health"' || code=$?
  touch "$WORK/stop"
  wait "$watcher"
  cat "$WORK/missed" 2>/dev/null
  [[ $code -eq 1 && ! -e "$WORK/missed" ]]
}
check "Failed health check stops the deploy, and the old version keeps serving" bad_deploy_is_stopped

broken_page() { contains 'broken on purpose' get /; }
roll_back() { deploy 3 '"page"' && wait_for 10 broken_page && deku deploy rollback "$APP" && wait_for 10 serves 1; }
check "Roll back a release that passed its check but is wrong" roll_back

one_off() { contains 'one-off ok' deku run "$APP" bun -e 'console.log("one-off", "ok")'; }
check "Run a one-off command" one_off
exit_code() { deku run "$APP" sh -c 'exit 7'; [[ $? -eq 7 ]]; }
check "One-off command returns its exit code" exit_code
inside() { contains '"version": "1"' deku exec "$APP" cat /app/release.json; }
check "Run a command in the running container" inside
logs() { contains 'listening on' deku logs "$APP" -n 200; }
check "Read the app's logs" logs

redirect() {
  deku redirects add "$APP" /old /health --code 301 && wait_for 10 returns /old 301
}
check "Redirect a path" redirect
maintenance() {
  deku maintenance on "$APP" --message "Back soon" && wait_for 10 returns / 503 &&
    contains 'Back soon' get / && deku maintenance off "$APP" && wait_for 10 returns / 200
}
check "Turn maintenance mode on and off" maintenance
password() {
  local ok=0
  deku auth enable "$APP" --user demo --password showcase-check && wait_for 10 returns / 401 &&
    returns / 200 -u demo:showcase-check || ok=1
  # Turned off even when the check fails, so the ones after it can reach the app.
  deku auth disable "$APP" && wait_for 10 returns / 200 && [[ $ok -eq 0 ]]
}
check "Protect the app with a password" password

scheduled() { deku cron add "$APP" '* * * * *' 'bun src/tick.ts' && wait_for 80 feature schedule; }
check "Run a scheduled job" scheduled

staging() {
  deku env create "$APP" staging &&
    deku config set "$APP" SHOWCASE_ENVIRONMENT=staging --environment staging &&
    release 4 null || return 1
  local out url
  out="$(deku deploy run "$APP" --path "$WORK/app" --environment staging)" || { echo "$out"; return 1; }
  # The deploy prints the build's own address: "this build: http://...".
  url="$(sed -n 's|.*this build: http://||p' <<<"$out")"
  echo "staging address: $url"
  [[ -n "$url" ]] && contains 'This is the staging environment' get /api/status "$url" && serves 1
}
if contains "$APP-production-" deku deploy list "$APP" >/dev/null; then
  check "Deploy to a staging environment without touching production" staging
else
  skip "Staging environment" "set global_domain in Deku's config first"
fi

backup() {
  local engine="$1" name="$2" id
  # A new database takes a while to accept connections.
  wait_for 60 deku "$engine" backup "$name" || return 1
  id="$(deku "$engine" backups "$name" | grep -oE '[0-9a-f]{8}-[0-9a-f-]{27}' | head -n 1)"
  [[ -n "$id" ]] && deku "$engine" restore "$name" "$id"
}
rows() { docker exec "deku-postgres-$DB" psql -U deku -d "$DB" -tAc 'SELECT count(*) FROM releases'; }
postgres_restore() {
  local before
  before="$(rows)"
  deku postgres backup "$DB" || return 1
  docker exec "deku-postgres-$DB" psql -U deku -d "$DB" -c 'DELETE FROM releases' || return 1
  local id
  id="$(deku postgres backups "$DB" | grep -oE '[0-9a-f]{8}-[0-9a-f-]{27}' | head -n 1)"
  deku postgres restore "$DB" "$id" && [[ "$(rows)" == "$before" ]]
}
if quiet deku objectstore test; then
  OBJECT_STORE=true
  check "Back up Postgres, lose the data, and restore it" postgres_restore
  check "Back up and restore Redis" backup redis "$CACHE"
  schedule_backup() { deku backup schedule "$DB" --interval-hours 24 --keep 2 && deku backup status "$DB"; }
  check "Schedule backups" schedule_backup
else
  OBJECT_STORE=false
  skip "Backups" "no object store configured (deku objectstore setup)"
fi

if $FULL; then
  for engine in mysql mariadb mongodb; do
    name="showcase-check-$engine"
    started() { deku "$engine" create "$name" && CREATED+=("$engine $name"); }
    if quiet started; then
      pass "Create $engine"
      $OBJECT_STORE && check "Back up and restore $engine" backup "$engine" "$name"
    else
      fail "Create $engine"
    fi
  done
  railpack() {
    release 5 null
    rm "$WORK/app/Dockerfile"
    sed -i -e 's/builder = "dockerfile"/builder = "railpack"/' -e '/^dockerfile = /d' "$WORK/app/deku.toml"
    deku deploy run "$APP" --path "$WORK/app" && wait_for 15 serves 5
  }
  check "Build without a Dockerfile, using Railpack" railpack
fi

echo
echo "$passed passed, $failed failed, $skipped skipped."
[[ $failed -eq 0 ]]
