#!/usr/bin/env bash
# Called by GitHub Actions after the verified OpenSSH transport stages the release.
set -euo pipefail
release_dir=${1:?Pass the staged release directory}
[[ "$release_dir" =~ ^/opt/gaute/releases/github-[0-9]+-[0-9]+-[a-f0-9]{40}$ ]] || { echo 'Invalid release directory' >&2; exit 1; }
exec 9>/var/lib/gaute/deploy.lock
flock -w 60 9 || { echo 'Another release is being activated' >&2; exit 1; }
cd "$release_dir"
sha256sum --check --quiet SHA256SUMS
[[ -s updates/current.json && -s updates/ios/current.json && -s web/index.html ]]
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
declare -A update_roots
update_roots[android]=/var/lib/gaute/updates
update_roots[ios]=/var/lib/gaute/updates/ios
runtime_plan=$(/usr/local/bin/node scripts/deploy/update-runtime-plan.mjs updates)
for platform in android ios; do
  mkdir -p "$backup/$platform/runtimes" "${update_roots[$platform]}/runtimes"
  if [[ -f "${update_roots[$platform]}/current.json" ]]; then
    cp -a "${update_roots[$platform]}/current.json" "$backup/$platform/current.json"
  fi
done
while read -r platform runtime; do
  if [[ -f "${update_roots[$platform]}/runtimes/$runtime.json" ]]; then
    cp -a "${update_roots[$platform]}/runtimes/$runtime.json" "$backup/$platform/runtimes/$runtime.json"
  fi
done <<< "$runtime_plan"
rollback() {
  trap - ERR INT TERM
  sudo -n cp -p "$backup/service.env" /etc/gaute/gaute.env
  sudo -n ln -sfn "$previous" /opt/gaute/.current-next
  sudo -n mv -Tf /opt/gaute/.current-next /opt/gaute/current
  for platform in android ios; do
    if [[ -f "$backup/$platform/current.json" ]]; then
      cp "$backup/$platform/current.json" "${update_roots[$platform]}/current.json"
    else
      rm -f "${update_roots[$platform]}/current.json"
    fi
  done
  while read -r platform runtime; do
    if [[ -f "$backup/$platform/runtimes/$runtime.json" ]]; then
      cp "$backup/$platform/runtimes/$runtime.json" "${update_roots[$platform]}/runtimes/$runtime.json"
    else
      rm -f "${update_roots[$platform]}/runtimes/$runtime.json"
    fi
  done <<< "$runtime_plan"
  sudo -n systemctl restart gaute.service
  if systemctl cat gaute-catalogue-publisher.service >/dev/null 2>&1; then
    sudo -n systemctl restart gaute-catalogue-publisher.service
  fi
  echo 'Deployment failed; restored the previous application and update manifests.' >&2
  exit 1
}
trap rollback ERR INT TERM
# Preserve service secrets and the independently curated catalogue. Convex data lives outside releases.
sudo -n sed -i -e 's|^GAUTE_WEB_DIR=.*|GAUTE_WEB_DIR=/opt/gaute/current/web|' -e '/^GAUTE_APK_FILE=/d' -e '/^GAUTE_PLAY_RELEASE_FILE=/d' /etc/gaute/gaute.env
printf '%s\n' 'GAUTE_PLAY_RELEASE_FILE=/var/lib/gaute/play-release.json' | sudo -n tee -a /etc/gaute/gaute.env > /dev/null
sudo -n grep -q '^GAUTE_CONVEX_URL=' /etc/gaute/gaute.env || printf '%s\n' 'GAUTE_CONVEX_URL=http://172.19.0.1:3210' | sudo -n tee -a /etc/gaute/gaute.env > /dev/null
sudo -n ln -sfn "$release_dir" /opt/gaute/.current-next
sudo -n mv -Tf /opt/gaute/.current-next /opt/gaute/current
sudo -n systemctl restart gaute.service
if systemctl cat gaute-catalogue-publisher.service >/dev/null 2>&1; then
  sudo -n systemctl restart gaute-catalogue-publisher.service
fi
curl --fail --silent --show-error --retry 20 --retry-delay 1 --retry-connrefused --retry-all-errors --max-time 5 http://172.19.0.1:4790/health
# Content-addressed assets arrive before each platform’s current manifest.
cp -an updates/assets/. /var/lib/gaute/updates/assets/
while read -r platform runtime; do
  source_root=updates
  [[ "$platform" == ios ]] && source_root=updates/ios
  target_root=${update_roots[$platform]}
  install -m 644 "$source_root/runtimes/$runtime.json" "$target_root/runtimes/$runtime.tmp"
  mv "$target_root/runtimes/$runtime.tmp" "$target_root/runtimes/$runtime.json"
done <<< "$runtime_plan"
for platform in android ios; do
  source_root=updates
  [[ "$platform" == ios ]] && source_root=updates/ios
  target_root=${update_roots[$platform]}
  install -m 644 "$source_root/current.json" "$target_root/current.tmp"
  mv "$target_root/current.tmp" "$target_root/current.json"
done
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
