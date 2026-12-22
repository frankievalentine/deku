#!/usr/bin/env bash
# Replaces Deku with a newer release. dekud starts this as its own systemd unit, because the
# installer restarts dekud and dekud cannot write to /usr itself.
#
# The installer verifies the release before it replaces anything. When the new version does not
# come up healthy, the files and database saved here are put back.
set -uo pipefail

cd "$DEKU_UPDATE_DIR" || exit 1
exec >update.log 2>&1

finish() {
  echo "$1" >result.tmp
  mv result.tmp result
  exit "$2"
}

healthy() {
  local attempt
  for attempt in $(seq 1 30); do
    if curl --fail --silent --max-time 5 "http://127.0.0.1:${DEKU_API_PORT}/healthz" >/dev/null; then
      return 0
    fi
    sleep 1
  done
  return 1
}

rm -rf previous
mkdir -p previous/bin
for name in dekud deku railpack; do
  if [[ -f "${INSTALL_DIR}/${name}" ]]; then
    cp -p "${INSTALL_DIR}/${name}" "previous/bin/${name}" || finish failed 1
  fi
done
cp -p "$SYSTEMD_UNIT_PATH" previous/deku.service || finish failed 1
if [[ -d "${DEKU_DATA_DIR}/dashboard" ]]; then
  cp -a "${DEKU_DATA_DIR}/dashboard" previous/dashboard || finish failed 1
fi

# The installer built into dekud verifies the release, then hands over to the one the release ships,
# which knows about files this version has never heard of.
fetch_installer() {
  bash -c '
    source ./install.sh
    download_checksums
    download_artifact install.sh release-install.sh
    verify_artifact install.sh release-install.sh
  '
}

if fetch_installer && bash release-install.sh; then
  rm -rf previous before.db
  finish updated 0
fi

if cmp -s previous/bin/dekud "${INSTALL_DIR}/dekud"; then
  echo "Nothing was replaced. Deku is still running ${DEKU_PREVIOUS_VERSION}."
  finish failed 1
fi

echo "The new version did not start. Putting ${DEKU_PREVIOUS_VERSION} back."
systemctl stop deku
for file in previous/bin/*; do
  install -m 0755 "$file" "${INSTALL_DIR}/$(basename "$file")"
done
install -m 0644 previous/deku.service "$SYSTEMD_UNIT_PATH"
if [[ -d previous/dashboard ]]; then
  rm -rf "${DEKU_DATA_DIR}/dashboard"
  cp -a previous/dashboard "${DEKU_DATA_DIR}/dashboard"
fi
# The new version may have migrated the database, which the previous one would refuse to open.
rm -f "${DEKU_DATA_DIR}/deku.db-wal" "${DEKU_DATA_DIR}/deku.db-shm"
cp before.db "${DEKU_DATA_DIR}/deku.db"
systemctl daemon-reload
systemctl reset-failed deku
systemctl start deku

if healthy; then
  echo "${DEKU_PREVIOUS_VERSION} is running again."
  finish restored 1
fi
echo "${DEKU_PREVIOUS_VERSION} did not start either. Check: journalctl -u deku -n 100"
finish broken 1
