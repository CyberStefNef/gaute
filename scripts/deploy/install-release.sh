#!/usr/bin/env bash
set -euo pipefail
release_id=${1:?Pass a release identifier}
archive=${2:?Pass the uploaded release archive}
[[ "$release_id" =~ ^[a-zA-Z0-9._-]+$ ]] || { echo 'Invalid release identifier' >&2; exit 1; }
release_dir=/opt/gaute/releases/$release_id
[[ ! -e "$release_dir" ]] || { echo 'Release already exists' >&2; exit 1; }
sudo -n install -d -o deployer -g deployer -m 700 /var/lib/gaute/data /var/lib/gaute/backups
sudo -n install -d -o deployer -g deployer -m 755 /var/lib/gaute/updates /var/lib/gaute/updates/assets /var/lib/gaute/updates/runtimes
mkdir -p "$release_dir"
tar -xzf "$archive" -C "$release_dir"
/usr/local/bin/node --input-type=module - "$release_dir" <<'JS'
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import path from 'node:path';
const directory=process.argv[2],release=JSON.parse(readFileSync(path.join(directory,'release.json'),'utf8'));
for(const [filename,sha,bytes] of [[release.filename,release.sha256,release.bytes],['src/data/catalogue.json',release.catalogueSHA256],['data/catalogue.sqlite',release.catalogueDatabaseSHA256]]){
 const data=readFileSync(path.join(directory,filename));if((bytes!==undefined&&data.length!==bytes)||createHash('sha256').update(data).digest('hex')!==sha)throw Error('Release checksum mismatch');
}
console.log('Release checksums verified');
JS
sudo -n install -m 644 /tmp/gaute.service /etc/systemd/system/gaute.service
sudo -n install -m 600 /tmp/gaute.env /etc/gaute/gaute.env
sudo -n ufw allow from 172.19.0.0/16 to 172.19.0.1 port 4790 proto tcp comment 'Gaute Caddy bridge'
sudo -n ln -s "$release_dir" /opt/gaute/.current-next
sudo -n mv -Tf /opt/gaute/.current-next /opt/gaute/current
sudo -n systemctl daemon-reload
sudo -n systemctl enable gaute.service
sudo -n systemctl restart gaute.service
for attempt in {1..20}; do
 if curl --silent --fail http://172.19.0.1:4790/health; then
  echo
  sudo -n systemctl is-active gaute.service
  exit 0
 fi
 sleep 1
done
sudo -n journalctl -u gaute.service -n 20 --no-pager
exit 1
