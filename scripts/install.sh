#!/usr/bin/env bash
set -euo pipefail

DEKU_VERSION="${DEKU_VERSION:-latest}"
DEKU_REPO="${DEKU_REPO:-frankievalentine/deku}"
DEKU_RELEASE_BASE_URL="${DEKU_RELEASE_BASE_URL:-}"
INSTALL_DIR="${INSTALL_DIR:-/usr/local/bin}"
SHARE_DIR="${SHARE_DIR:-/usr/local/share/deku}"
# New installs keep config in /etc/deku and state in /var/lib/deku. Installs from
# before that layout keep using ~/.deku, which `deku` and `dekud` also look for.
LEGACY_CONFIG_DIR="${HOME:-/root}/.deku"
if [[ -n "${DEKU_CONFIG_DIR:-}" ]]; then
  CONFIG_DIR="${DEKU_CONFIG_DIR}"
elif [[ ! -f /etc/deku/config.toml && -f "${LEGACY_CONFIG_DIR}/config.toml" ]]; then
  CONFIG_DIR="${LEGACY_CONFIG_DIR}"
else
  CONFIG_DIR="/etc/deku"
fi
ANGIE_CONF_DIR="${ANGIE_CONF_DIR:-/etc/angie/conf.d/deku}"
ANGIE_BASE_CONF="${ANGIE_BASE_CONF:-/etc/angie/conf.d/deku-default.conf}"
ANGIE_APT_LIST="/etc/apt/sources.list.d/angie.list"
SYSTEMD_UNIT_PATH="${SYSTEMD_UNIT_PATH:-/etc/systemd/system/deku.service}"
DEKU_GLOBAL_DOMAIN="${DEKU_GLOBAL_DOMAIN:-}"
DEKU_API_PORT="${DEKU_API_PORT:-2810}"
# Address the dashboard listens on. Empty keeps `deku setup`'s default, loopback.
DEKU_API_BIND="${DEKU_API_BIND:-}"
DEKU_SSH_PORT="${DEKU_SSH_PORT:-2222}"
if [[ "${CONFIG_DIR}" == "/etc/deku" ]]; then
  DEKU_DATA_DIR="${DEKU_DATA_DIR:-/var/lib/deku}"
else
  DEKU_DATA_DIR="${DEKU_DATA_DIR:-${CONFIG_DIR}}"
fi

# The public key that signs each release's SHA256SUMS. The private half lives in
# the release workflow's secrets; scripts/release-signing-keygen.sh writes this.
# BEGIN RELEASE SIGNING KEY
RELEASE_SIGNING_PUBLIC_KEY='-----BEGIN PUBLIC KEY-----
MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEwAFUV6URdZrRPLFBkeCYKwNim+cN
g3Aqvgp79q1RFxqvM5v0uel7bS19+fzwm00UCX8/eAG1JGNt41/Z/tRdSA==
-----END PUBLIC KEY-----'
# END RELEASE SIGNING KEY

# The key that signs Angie's packages, EB8E AF3D 4EF1 B1EC F348 65A2 617A B978 CB84 9A76.
# It is kept here because Angie publishes it only on angie.software, which cannot be reached from
# every network, while its packages come from download.en.angie.software.
ANGIE_SIGNING_KEY='-----BEGIN PGP PUBLIC KEY BLOCK-----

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
6aNUJqElOswYSsIc9pip17CdPiDKptxb2OMc
=Z61u
-----END PGP PUBLIC KEY BLOCK-----'

# Releases before this one were published without a signature. They still install,
# checked against SHA256SUMS only, with a warning; from this version on a missing
# or invalid signature stops the install.
FIRST_SIGNED_VERSION="v0.2.1"

TMP_DIR="$(mktemp -d)"
CHECKSUMS_FILE="${TMP_DIR}/SHA256SUMS"
CHECKSUMS_SIGNATURE_FILE="${TMP_DIR}/SHA256SUMS.sig"
RESOLVED_VERSION=""
SETUP_RAN=0
trap 'rm -rf "$TMP_DIR"' EXIT

if [[ -t 1 && -z "${NO_COLOR:-}" ]]; then
  COLOR_BOLD=$'\033[1m'
  COLOR_BLUE=$'\033[1;34m'
  COLOR_GREEN=$'\033[1;32m'
  COLOR_YELLOW=$'\033[1;33m'
  COLOR_RED=$'\033[1;31m'
  COLOR_RESET=$'\033[0m'
else
  COLOR_BOLD=""
  COLOR_BLUE=""
  COLOR_GREEN=""
  COLOR_YELLOW=""
  COLOR_RED=""
  COLOR_RESET=""
fi

log() {
  printf '%b==>%b %s\n' "$COLOR_BLUE" "$COLOR_RESET" "$*"
}

success() {
  printf '%b%s%b\n' "$COLOR_GREEN" "$*" "$COLOR_RESET"
}

important() {
  printf '%b%s%b\n' "$COLOR_RED" "$*" "$COLOR_RESET"
}

bold() {
  printf '%b%s%b' "$COLOR_BOLD" "$*" "$COLOR_RESET"
}

warn() {
  printf '%bwarning:%b %s\n' "$COLOR_YELLOW" "$COLOR_RESET" "$*" >&2
}

fail() {
  printf '%berror:%b %s\n' "$COLOR_RED" "$COLOR_RESET" "$*" >&2
  exit 1
}

quiet_run() {
  local output_file status
  output_file="$(mktemp "${TMP_DIR}/cmd.XXXXXX")"

  if "$@" >"${output_file}" 2>&1; then
    rm -f "${output_file}"
    return 0
  fi

  status=$?
  cat "${output_file}" >&2
  rm -f "${output_file}"
  fail "command failed (${status}): $*"
}

install_support_artifact() {
  local artifact="$1"
  local dest="$2"
  local mode="$3"
  local downloaded="${TMP_DIR}/${artifact}"

  download_artifact "$artifact" "$downloaded"
  verify_artifact "$artifact" "$downloaded"

  mkdir -p "$(dirname "$dest")"

  case "$artifact" in
    deku.service)
      sed "s|__DEKU_INSTALL_DIR__|${INSTALL_DIR}|g" "$downloaded" > "$dest"
      chmod "$mode" "$dest"
      ;;
    *)
      install -m "$mode" "$downloaded" "$dest"
      ;;
  esac
}

require_root() {
  if [[ "$(id -u)" -ne 0 ]]; then
    fail "run this installer as root"
  fi
}

require_linux() {
  if [[ "$(uname -s)" != "Linux" ]]; then
    fail "this installer currently supports Linux only"
  fi
}

detect_arch() {
  case "$(uname -m)" in
    x86_64) echo "amd64" ;;
    aarch64|arm64) echo "arm64" ;;
    *) fail "unsupported architecture: $(uname -m)" ;;
  esac
}

normalize_version() {
  if [[ "$DEKU_VERSION" == "latest" ]]; then
    echo "latest"
  elif [[ "$DEKU_VERSION" == v* ]]; then
    echo "$DEKU_VERSION"
  else
    echo "v$DEKU_VERSION"
  fi
}

normalize_version_string() {
  local version="$1"

  if [[ -z "$version" ]]; then
    return 1
  fi

  if [[ "$version" == v* ]]; then
    echo "$version"
  else
    echo "v$version"
  fi
}

fetch_latest_release_version() {
  local payload tag

  payload="$(curl --fail --location --silent --show-error --retry 3 \
    -H "Accept: application/vnd.github+json" \
    -H "User-Agent: deku-install/latest" \
    "https://api.github.com/repos/${DEKU_REPO}/releases/latest")" \
    || fail "failed to resolve the latest Deku release version"

  tag="$(printf '%s' "$payload" | tr -d '\n' | sed -n 's/.*"tag_name"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p')"
  [[ -n "$tag" ]] || fail "failed to parse the latest Deku release version"

  normalize_version_string "$tag"
}

resolve_requested_version() {
  if [[ -n "$RESOLVED_VERSION" ]]; then
    echo "$RESOLVED_VERSION"
    return
  fi

  if [[ "$DEKU_VERSION" == "latest" ]]; then
    RESOLVED_VERSION="$(fetch_latest_release_version)"
  else
    RESOLVED_VERSION="$(normalize_version)"
  fi

  echo "$RESOLVED_VERSION"
}

release_base_url() {
  if [[ -n "$DEKU_RELEASE_BASE_URL" ]]; then
    echo "$DEKU_RELEASE_BASE_URL"
    return
  fi

  local version
  version="$(resolve_requested_version)"
  echo "https://github.com/${DEKU_REPO}/releases/download/${version}"
}

download_artifact() {
  local artifact="$1"
  local dest="$2"
  local base_url
  base_url="$(release_base_url)"

  log "Downloading ${artifact}"
  curl --fail --location --silent --show-error --retry 3 \
    "${base_url}/${artifact}" \
    -o "${dest}"
}

download_checksums() {
  local base_url
  base_url="$(release_base_url)"

  if ! curl --fail --location --silent --retry 3 \
    "${base_url}/SHA256SUMS" \
    -o "${CHECKSUMS_FILE}"; then
    fail "SHA256SUMS not found for this release; refusing to install unverified binaries"
  fi

  if curl --fail --location --silent --retry 3 \
    "${base_url}/SHA256SUMS.sig" \
    -o "${CHECKSUMS_SIGNATURE_FILE}"; then
    verify_checksums_signature "${CHECKSUMS_FILE}" "${CHECKSUMS_SIGNATURE_FILE}"
    return 0
  fi

  local version
  version="$(resolve_requested_version)"
  if release_requires_signature "$version"; then
    fail "SHA256SUMS.sig not found for ${version}; refusing to install an unsigned release"
  fi
  warn "${version} predates signed releases; verifying checksums only"
}

# Whether a release is new enough that it must carry a signature.
release_requires_signature() {
  local version="$1"
  local oldest
  oldest="$(printf '%s\n%s\n' "$FIRST_SIGNED_VERSION" "$version" | sort -V | head -n 1)"
  [[ "$oldest" == "$FIRST_SIGNED_VERSION" ]]
}

# Check SHA256SUMS against the release signing key, so a release whose assets
# were replaced without the key is refused even when its checksums match.
verify_checksums_signature() {
  local checksums="$1"
  local signature="$2"

  if [[ -z "${RELEASE_SIGNING_PUBLIC_KEY:-}" ]]; then
    fail "this installer has no release signing key; refusing to install"
  fi
  command -v openssl >/dev/null 2>&1 || fail "openssl is required to verify the release signature"

  local key_file="${TMP_DIR}/release-signing.pub"
  printf '%s\n' "$RELEASE_SIGNING_PUBLIC_KEY" > "$key_file"
  if ! openssl dgst -sha256 -verify "$key_file" -signature "$signature" "$checksums" >/dev/null 2>&1; then
    fail "SHA256SUMS signature verification failed; refusing to install"
  fi
}

download_dashboard_bundle() {
  log "Installing dashboard assets"
  download_artifact "deku-dashboard.tar.gz" "${TMP_DIR}/deku-dashboard.tar.gz"
  verify_artifact "deku-dashboard.tar.gz" "${TMP_DIR}/deku-dashboard.tar.gz"
}

verify_artifact() {
  local artifact="$1"
  local dest="$2"

  if [[ ! -f "${CHECKSUMS_FILE}" ]]; then
    fail "SHA256SUMS is missing; refusing to install unverified binaries"
  fi

  local expected actual
  expected="$(awk -v artifact="$artifact" '$2 == artifact { print $1 }' "${CHECKSUMS_FILE}")"
  if [[ -z "$expected" ]]; then
    fail "missing checksum entry for ${artifact}"
  fi

  actual="$(sha256sum "${dest}" | awk '{print $1}')"
  if [[ "$actual" != "$expected" ]]; then
    fail "checksum verification failed for ${artifact}"
  fi
}

install_prerequisites() {
  if ! command -v apt-get >/dev/null 2>&1; then
    fail "apt-get is required; supported targets are Ubuntu 22.04+ and Debian 11+"
  fi

  export DEBIAN_FRONTEND=noninteractive

  # An earlier install may point at a host that no longer answers, which would hold up apt.
  if [[ -f "$ANGIE_APT_LIST" ]]; then
    write_angie_repo
  fi

  log "Installing system packages"
  quiet_run apt-get update -qq
  quiet_run apt-get install -y -qq ca-certificates curl gnupg openssl tar
}

angie_repo_line() {
  local distro="$1"
  local version_id="$2"
  local codename="$3"

  if [[ -z "$distro" || -z "$version_id" || -z "$codename" ]]; then
    fail "could not determine distro/version/codename for Angie repository"
  fi

  printf '%s\n' \
    "deb [signed-by=/usr/share/keyrings/angie-signing.gpg] https://download.en.angie.software/angie/${distro}/${version_id} ${codename} main"
}

write_angie_repo() {
  local distro version_id codename repo_line

  if [[ ! -r /etc/os-release ]]; then
    fail "/etc/os-release is required to install Angie"
  fi

  # shellcheck disable=SC1091
  source /etc/os-release
  distro="${ID:-}"
  version_id="${VERSION_ID:-}"
  codename="${VERSION_CODENAME:-}"
  repo_line="$(angie_repo_line "$distro" "$version_id" "$codename")"

  printf '%s\n' "$ANGIE_SIGNING_KEY" > "${TMP_DIR}/angie-signing.asc"
  quiet_run gpg --dearmor --yes --batch \
    -o /usr/share/keyrings/angie-signing.gpg \
    "${TMP_DIR}/angie-signing.asc"
  chmod 0644 /usr/share/keyrings/angie-signing.gpg
  printf '%s\n' "$repo_line" > "$ANGIE_APT_LIST"
}

install_angie() {
  log "Installing Angie"
  write_angie_repo

  quiet_run apt-get update -qq
  quiet_run apt-get install -y -qq angie

  mkdir -p "$ANGIE_CONF_DIR"
  install_support_artifact "angie-deku.conf" "$ANGIE_BASE_CONF" 0644
}

install_binaries() {
  local arch="$1"

  log "Installing Deku binaries"
  mkdir -p "$INSTALL_DIR"
  download_artifact "dekud-linux-${arch}" "${TMP_DIR}/dekud"
  download_artifact "deku-linux-${arch}" "${TMP_DIR}/deku"
  download_artifact "railpack-linux-${arch}" "${TMP_DIR}/railpack"
  download_artifact "railpack-LICENSE.txt" "${TMP_DIR}/railpack-LICENSE.txt"
  verify_artifact "dekud-linux-${arch}" "${TMP_DIR}/dekud"
  verify_artifact "deku-linux-${arch}" "${TMP_DIR}/deku"
  verify_artifact "railpack-linux-${arch}" "${TMP_DIR}/railpack"
  verify_artifact "railpack-LICENSE.txt" "${TMP_DIR}/railpack-LICENSE.txt"

  install -m 0755 "${TMP_DIR}/dekud" "${INSTALL_DIR}/dekud"
  install -m 0755 "${TMP_DIR}/deku" "${INSTALL_DIR}/deku"
  install -m 0755 "${TMP_DIR}/railpack" "${INSTALL_DIR}/railpack"

  mkdir -p "$SHARE_DIR"
  install -m 0644 "${TMP_DIR}/railpack-LICENSE.txt" "${SHARE_DIR}/railpack-LICENSE.txt"
}

write_systemd_unit() {
  log "Installing systemd unit"
  install_support_artifact "deku.service" "$SYSTEMD_UNIT_PATH" 0644
}

can_prompt_setup() {
  [[ -z "${DEKU_INSTALL_FORCE_DEFAULTS:-}" ]] || return 1

  # A readable /dev/tty path is not enough; the current shell must actually have
  # a controlling terminal so `deku setup` can prompt successfully.
  ( : </dev/tty >/dev/tty ) >/dev/null 2>&1
}

run_setup() {
  if [[ -f "${CONFIG_DIR}/config.toml" ]]; then
    SETUP_RAN=0
    log "Config already exists; keeping current settings"
    return
  fi

  local cmd=(
    "${INSTALL_DIR}/deku" setup
    --no-systemd
    --installer
    --token-output "${TMP_DIR}/dashboard-token"
  )

  if [[ "${DEKU_DATA_DIR}" != "${CONFIG_DIR}" ]]; then
    cmd+=(--data-dir "${DEKU_DATA_DIR}")
  fi

  if [[ "${DEKU_API_PORT}" != "2810" ]]; then
    cmd+=(--api-port "${DEKU_API_PORT}")
  fi

  if [[ -n "${DEKU_API_BIND}" ]]; then
    cmd+=(--api-bind "${DEKU_API_BIND}")
  fi

  if [[ "${DEKU_SSH_PORT}" != "2222" ]]; then
    cmd+=(--ssh-port "${DEKU_SSH_PORT}")
  fi

  if [[ "${ANGIE_CONF_DIR}" != "/etc/angie/conf.d/deku" ]]; then
    cmd+=(--angie-conf-dir "${ANGIE_CONF_DIR}")
  fi

  if [[ -n "${DEKU_GLOBAL_DOMAIN}" ]]; then
    cmd+=(--global-domain "${DEKU_GLOBAL_DOMAIN}")
  fi

  if can_prompt_setup; then
    SETUP_RAN=1
    log "Launching deku setup"
    "${cmd[@]}" </dev/tty
  else
    SETUP_RAN=1
    log "Running deku setup with defaults"
    warn "No interactive terminal detected; run \`deku setup\` later to customize settings."
    "${cmd[@]}" --defaults
  fi
}

detect_dashboard_host() {
  if [[ -n "${DEKU_DASHBOARD_HOST:-}" ]]; then
    printf '%s\n' "${DEKU_DASHBOARD_HOST}"
    return
  fi

  local host_ip=""

  if command -v ip >/dev/null 2>&1; then
    host_ip="$(ip -4 route get 192.0.2.1 2>/dev/null | awk '{for (i = 1; i <= NF; i++) if ($i == "src") { print $(i + 1); exit }}')"
  fi

  if [[ -z "$host_ip" ]] && command -v hostname >/dev/null 2>&1; then
    host_ip="$(hostname -I 2>/dev/null | awk '{for (i = 1; i <= NF; i++) if ($i ~ /^[0-9]+(\.[0-9]+){3}$/ && $i !~ /^127\./) { print $i; exit }}')"
  fi

  if [[ -n "$host_ip" ]]; then
    printf '%s\n' "$host_ip"
    return
  fi

  printf '127.0.0.1\n'
}

configured_data_dir() {
  local config_path="${CONFIG_DIR}/config.toml"

  if [[ ! -f "$config_path" ]]; then
    fail "expected config at ${config_path} after setup"
  fi

  local data_dir
  data_dir="$(sed -n 's/^data_dir = "\(.*\)"$/\1/p' "$config_path" | head -n 1)"

  if [[ -z "$data_dir" ]]; then
    fail "could not read data_dir from ${config_path}"
  fi

  printf '%s\n' "$data_dir"
}

# Prints the configured api_bind, or nothing for a config from before the
# setting existed, which listens on every interface.
configured_api_bind() {
  local config_path="${CONFIG_DIR}/config.toml"
  sed -n 's/^api_bind = "\(.*\)"$/\1/p' "$config_path" | head -n 1
}

configured_api_port() {
  local config_path="${CONFIG_DIR}/config.toml"

  if [[ ! -f "$config_path" ]]; then
    fail "expected config at ${config_path} after setup"
  fi

  local api_port
  api_port="$(sed -n 's/^api_port = \([0-9][0-9]*\)$/\1/p' "$config_path" | head -n 1)"

  if [[ -z "$api_port" ]]; then
    fail "could not read api_port from ${config_path}"
  fi

  printf '%s\n' "$api_port"
}

configured_ssh_port() {
  local config_path="${CONFIG_DIR}/config.toml"

  if [[ ! -f "$config_path" ]]; then
    fail "expected config at ${CONFIG_DIR}/config.toml after setup"
  fi

  local ssh_port
  ssh_port="$(sed -n 's/^ssh_port = \([0-9][0-9]*\)$/\1/p' "$config_path" | head -n 1)"

  if [[ -z "$ssh_port" ]]; then
    fail "could not read ssh_port from ${config_path}"
  fi

  printf '%s\n' "$ssh_port"
}

normalize_installed_version() {
  local version="$1"

  version="${version##* }"
  version="${version//$'\r'/}"
  version="${version//$'\n'/}"

  [[ -n "$version" ]] || return 1
  normalize_version_string "$version"
}

installed_version() {
  local deku_bin="${INSTALL_DIR}/deku"
  local version=""

  [[ -x "$deku_bin" ]] || return 1

  if version="$("$deku_bin" version 2>/dev/null | head -n 1)"; then
    :
  elif version="$("$deku_bin" --version 2>/dev/null | head -n 1)"; then
    :
  else
    return 1
  fi

  normalize_installed_version "$version"
}

maybe_skip_reinstall() {
  local target_version="$1"
  local current_version=""

  if [[ "$DEKU_VERSION" != "latest" ]]; then
    return 1
  fi

  if [[ ! -x "${INSTALL_DIR}/deku" ]] \
    || [[ ! -f "${SYSTEMD_UNIT_PATH}" ]] \
    || [[ ! -f "${CONFIG_DIR}/config.toml" ]]; then
    return 1
  fi

  if current_version="$(installed_version 2>/dev/null)" \
    && [[ -n "$current_version" ]] \
    && [[ "$current_version" == "$target_version" ]]; then
    success "Deku is already installed and at the latest version."
    return 0
  fi

  return 1
}

install_dashboard_assets() {
  local data_dir="$1"
  local dashboard_dir="${data_dir}/dashboard"
  local staging_dir="${TMP_DIR}/dashboard"

  mkdir -p "$staging_dir"
  tar -xzf "${TMP_DIR}/deku-dashboard.tar.gz" -C "$staging_dir"
  rm -rf "${dashboard_dir}.previous"
  if [[ -d "$dashboard_dir" ]]; then
    mv "$dashboard_dir" "${dashboard_dir}.previous"
  fi
  if ! mv "$staging_dir" "$dashboard_dir"; then
    rm -rf "$staging_dir"
    if [[ -d "${dashboard_dir}.previous" ]]; then
      mv "${dashboard_dir}.previous" "$dashboard_dir"
    fi
    fail "failed to update dashboard assets"
  fi
  rm -rf "${dashboard_dir}.previous"
}

enable_services() {
  log "Reloading service manager"
  quiet_run systemctl daemon-reload

  log "Starting services"
  quiet_run systemctl enable angie
  if systemctl is-active --quiet angie; then
    quiet_run systemctl reload angie || quiet_run systemctl restart angie
  else
    quiet_run systemctl start angie
  fi

  quiet_run systemctl enable deku
  if systemctl is-active --quiet deku; then
    quiet_run systemctl restart deku
  else
    quiet_run systemctl start deku
  fi
}

socket_exists() {
  local socket_path="$1"
  [[ -S "$socket_path" ]]
}

verify_installation() {
  local data_dir="$1"
  local api_port="$2"
  local ssh_port="$3"
  local socket_path="${data_dir}/deku.sock"
  local health_url="http://127.0.0.1:${api_port}/healthz"

  log "Validating Angie configuration"
  angie -t -q || fail "angie config validation failed after install"

  log "Verifying systemd services"
  local service
  local attempt
  for service in angie deku; do
    for attempt in $(seq 1 15); do
      if systemctl is-active --quiet "$service"; then
        break
      fi
      sleep 1
    done
    systemctl is-active --quiet "$service" || fail "${service} service is not active"
  done

  log "Waiting for Deku API health check"
  local response=""
  for attempt in $(seq 1 30); do
    if response="$(curl --fail --silent --show-error "$health_url" 2>/dev/null)" \
      && [[ "$response" == *'"status":"ok"'* ]]; then
      break
    fi
    sleep 1
  done

  if [[ "$response" != *'"status":"ok"'* ]]; then
    if [[ "$ssh_port" == "22" ]]; then
      warn "Deku is configured to bind its embedded SSH deploy server to port 22."
      warn "If OpenSSH already owns port 22, dekud will stay offline until you move Deku to another port such as 2222."
      warn "Update ${CONFIG_DIR}/config.toml, set ssh_port = 2222, then restart the deku service."
    fi
    fail "Deku API did not become healthy at ${health_url}"
  fi

  if ! socket_exists "$socket_path"; then
    fail "expected Deku unix socket at ${socket_path}"
  fi
}

warn_if_missing_docker() {
  if ! command -v docker >/dev/null 2>&1; then
    warn "docker is not installed; dekud will start but deploys will fail until Docker Engine is installed."
  fi
}

print_setup_summary() {
  local api_port="$1"
  local dashboard_token="$2"
  local dashboard_host="$3"
  printf '\n'
  success "Deku successfully installed."
  printf '\n'

  if [[ -n "$dashboard_token" ]]; then
    important "Save this dashboard token now. It will only be shown once."
    important "The token is stored hashed at rest and cannot be recovered later."
    printf '\n'
    printf 'Dashboard token: %s\n' "$dashboard_token"
  fi

  print_dashboard_access "$api_port" "$dashboard_host" "$4"
}

print_dashboard_access() {
  local api_port="$1"
  local dashboard_host="$2"
  local api_bind="$3"

  if [[ "$api_bind" == 127.* || "$api_bind" == "::1" ]]; then
    printf 'Dashboard URL: %s\n' "$(bold "http://127.0.0.1:${api_port}")"
    printf 'SSH tunnel:    ssh -L %s:127.0.0.1:%s root@%s\n' "$api_port" "$api_port" "$dashboard_host"
    printf 'The dashboard listens on loopback only. Start the tunnel, then open the URL above.\n'
    return
  fi

  printf 'Dashboard URL: %s\n' "$(bold "http://${dashboard_host}:${api_port}")"
  printf 'Local URL:     %s\n' "$(bold "http://127.0.0.1:${api_port}")"
  printf 'SSH tunnel:    ssh -L %s:127.0.0.1:%s root@%s\n' "$api_port" "$api_port" "$dashboard_host"
  warn "The dashboard is served over plain HTTP on every interface. Set api_bind = \"127.0.0.1\" in ${CONFIG_DIR}/config.toml and use the SSH tunnel."
}

print_get_started() {
  printf 'Get started:\n'
  printf '  deku apps create my-app\n'
  printf '  deku deploy run my-app --path /absolute/path/to/app\n'
}

main() {
  require_linux
  require_root
  RESOLVED_VERSION=""
  SETUP_RAN=0
  rm -f "${TMP_DIR}/dashboard-token"

  local arch
  arch="$(detect_arch)"
  local resolved_version
  resolved_version="$(resolve_requested_version)"
  if maybe_skip_reinstall "$resolved_version"; then
    return 0
  fi

  log "Installing Deku ${resolved_version} for linux/${arch}"
  install_prerequisites
  download_checksums
  install_angie
  install_binaries "$arch"
  write_systemd_unit
  download_dashboard_bundle
  run_setup

  local data_dir
  data_dir="$(configured_data_dir)"
  local api_port
  api_port="$(configured_api_port)"
  local api_bind
  api_bind="$(configured_api_bind)"
  local ssh_port
  ssh_port="$(configured_ssh_port)"
  install_dashboard_assets "$data_dir"

  enable_services
  verify_installation "$data_dir" "$api_port" "$ssh_port"
  warn_if_missing_docker

  local dashboard_host
  dashboard_host="$(detect_dashboard_host)"
  local dashboard_token=""
  if [[ -f "${TMP_DIR}/dashboard-token" ]]; then
    dashboard_token="$(tr -d '\r\n' < "${TMP_DIR}/dashboard-token")"
  fi

  if [[ "$SETUP_RAN" == "1" ]]; then
    print_setup_summary "$api_port" "$dashboard_token" "$dashboard_host" "$api_bind"
  else
    printf '\n'
    success "Deku successfully installed."
    printf '\n'
    print_dashboard_access "$api_port" "$dashboard_host" "$api_bind"
  fi
  printf '\n'
  print_get_started
}

if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then
  main "$@"
fi
