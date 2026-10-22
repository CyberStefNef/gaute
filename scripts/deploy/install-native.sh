#!/usr/bin/env bash
# Standard SCP/SSH Actions stage and invoke this server-specific pointer swap.
set -euo pipefail
release_dir=${1:?Pass the staged native release directory}
[[ "$release_dir" =~ ^/opt/gaute/native-releases/github-[0-9]+-[0-9]+-[a-f0-9]{40}$ ]] || exit 1
exec 9>/var/lib/gaute/deploy.lock
flock -w 60 9
cd "$release_dir"
sha256sum --check --quiet SHA256SUMS
[[ -s gaute.apk && -s native-release.json ]]
runtime=$(/usr/local/bin/node -p "require('./native-release.json').runtimeVersion")
version=$(/usr/local/bin/node -p "require('./native-release.json').versionCode")
[[ "$runtime" =~ ^[a-f0-9]{40}$ && "$version" =~ ^[0-9]+$ ]]
previous=$(readlink -f /opt/gaute/native-current)
if [[ ! -s "$previous/native-release.json" ]]; then
  echo 'Missing published native release metadata; refusing activation.' >&2
  exit 1
fi
published=$(/usr/local/bin/node -p "require('$previous/native-release.json').versionCode")
published_runtime=$(/usr/local/bin/node -p "require('$previous/native-release.json').runtimeVersion")
if [[ ! "$published_runtime" =~ ^[a-f0-9]{40}$ || ! "$published" =~ ^[0-9]+$ ]]; then
  echo 'Invalid published native release metadata; refusing activation.' >&2
  exit 1
fi
if (( version <= published )); then
  echo 'This version is already published or superseded; retaining the newer APK.'
  exit 0
fi
if [[ "$runtime" == "$published_runtime" ]]; then
  echo 'Native runtime is unchanged; retaining the published APK. Use OTA for compatible JavaScript and assets.'
  exit 0
fi
# An update must be available before we advertise a binary for its runtime.
[[ -s "/var/lib/gaute/updates/runtimes/$runtime.json" ]]
sudo -n grep -qx 'GAUTE_APK_FILE=/opt/gaute/native-current/gaute.apk' /etc/gaute/gaute.env
rollback() {
  trap - ERR INT TERM
  sudo -n ln -sfn "$previous" /opt/gaute/.native-next
  sudo -n mv -Tf /opt/gaute/.native-next /opt/gaute/native-current
  echo 'Restored the previous APK pointer.' >&2
  exit 1
}
trap rollback ERR INT TERM
sudo -n ln -sfn "$release_dir" /opt/gaute/.native-next
sudo -n mv -Tf /opt/gaute/.native-next /opt/gaute/native-current
curl --fail --silent --show-error --head http://172.19.0.1:4790/apk
trap - ERR INT TERM
touch "$release_dir/.activated"
if [[ "$previous" != "$release_dir" ]]; then
  sudo -n ln -sfn "$previous" /opt/gaute/.native-previous-next
  sudo -n mv -Tf /opt/gaute/.native-previous-next /opt/gaute/native-previous
fi
sudo -n systemctl start --no-block gaute-release-cleanup.service
printf 'Activated native version %s for runtime %s\n' "$version" "$runtime"
