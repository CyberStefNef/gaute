#!/usr/bin/env bash
# Called by appleboy/ssh-action after appleboy/scp-action stages the release.
set -euo pipefail
release_dir=${1:?Pass the staged release directory}
[[ "$release_dir" =~ ^/opt/gaute/releases/github-[0-9]+-[0-9]+-[a-f0-9]{40}$ ]] || { echo 'Invalid release directory' >&2; exit 1; }
exec 9>/var/lib/gaute/deploy.lock
flock -w 60 9 || { echo 'Another release is being activated' >&2; exit 1; }
cd "$release_dir"
sha256sum --check --quiet SHA256SUMS
[[ -s updates/current.json && -s web/index.html ]]
previous=$(readlink -f /opt/gaute/current)
run=$(/usr/local/bin/node -p "require('./release.json').runNumber")
previous_run=$(/usr/local/bin/node -p "require('$previous/release.json').runNumber || 0")
[[ "$run" =~ ^[0-9]+$ && "$previous_run" =~ ^[0-9]+$ ]]
attempt=$(/usr/local/bin/node -p "require('./release.json').runAttempt")
previous_attempt=$(/usr/local/bin/node -p "require('$previous/release.json').runAttempt || 0")
[[ "$attempt" =~ ^[0-9]+$ && "$previous_attempt" =~ ^[0-9]+$ ]]
if (( run < previous_run || (run == previous_run && attempt < previous_attempt) )); then
  echo 'A newer web release is active; retaining it and its OTA manifests.'
  exit 0
fi
backup=/var/lib/gaute/backups/$(basename "$release_dir")
mkdir -m 700 "$backup"
sudo -n cp -p /etc/gaute/gaute.env "$backup/service.env"
cp -a /var/lib/gaute/updates/current.json "$backup/update.json"
runtime=$(/usr/local/bin/node -p "JSON.parse(JSON.parse(require('fs').readFileSync('updates/current.json','utf8')).manifest).runtimeVersion")
[[ "$runtime" =~ ^[-a-zA-Z0-9_.]+$ ]]
if [[ -f "/var/lib/gaute/updates/runtimes/$runtime.json" ]]; then
  cp -a "/var/lib/gaute/updates/runtimes/$runtime.json" "$backup/runtime.json"
fi
rollback() {
  trap - ERR INT TERM
  sudo -n cp -p "$backup/service.env" /etc/gaute/gaute.env
  sudo -n ln -sfn "$previous" /opt/gaute/.current-next
  sudo -n mv -Tf /opt/gaute/.current-next /opt/gaute/current
  cp "$backup/update.json" /var/lib/gaute/updates/current.json
  if [[ -f "$backup/runtime.json" ]]; then
    cp "$backup/runtime.json" "/var/lib/gaute/updates/runtimes/$runtime.json"
  else
    rm -f "/var/lib/gaute/updates/runtimes/$runtime.json"
  fi
  sudo -n systemctl restart gaute.service
  echo 'Deployment failed; restored the previous application and update manifests.' >&2
  exit 1
}
trap rollback ERR INT TERM
# Preserve service secrets and the independently curated catalogue. Convex data lives outside releases.
sudo -n sed -i -e 's|^GAUTE_WEB_DIR=.*|GAUTE_WEB_DIR=/opt/gaute/current/web|' -e 's|^GAUTE_APK_FILE=.*|GAUTE_APK_FILE=/opt/gaute/native-current/gaute.apk|' /etc/gaute/gaute.env
sudo -n ln -sfn "$release_dir" /opt/gaute/.current-next
sudo -n mv -Tf /opt/gaute/.current-next /opt/gaute/current
sudo -n systemctl restart gaute.service
curl --fail --silent --show-error --retry 20 --retry-delay 1 --retry-connrefused --retry-all-errors --max-time 5 http://172.19.0.1:4790/health
# Content-addressed assets arrive before manifests. Keep all older runtimes.
cp -an updates/assets/. /var/lib/gaute/updates/assets/
install -m 644 "updates/runtimes/$runtime.json" "/var/lib/gaute/updates/runtimes/$runtime.tmp"
mv "/var/lib/gaute/updates/runtimes/$runtime.tmp" "/var/lib/gaute/updates/runtimes/$runtime.json"
install -m 644 updates/current.json /var/lib/gaute/updates/current.tmp
mv /var/lib/gaute/updates/current.tmp /var/lib/gaute/updates/current.json
trap - ERR INT TERM
touch "$release_dir/.activated"
if [[ "$previous" != "$release_dir" ]]; then
  sudo -n ln -sfn "$previous" /opt/gaute/.web-previous-next
  sudo -n mv -Tf /opt/gaute/.web-previous-next /opt/gaute/web-previous
fi
sudo -n install -D -m 644 scripts/deploy/prune-releases.mjs /opt/gaute/maintenance/prune-releases.mjs
sudo -n install -m 644 scripts/deploy/gaute-release-cleanup.service scripts/deploy/gaute-release-cleanup.timer /etc/systemd/system/
sudo -n systemctl daemon-reload
sudo -n systemctl enable --now gaute-release-cleanup.timer
sudo -n systemctl start --no-block gaute-release-cleanup.service
printf '\nActivated %s\n' "$(basename "$release_dir")"
