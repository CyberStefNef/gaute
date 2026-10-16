#!/usr/bin/env bash
set -euo pipefail
snippet_path="${1:?Pass the Gaute Caddy snippet path}"
active_path=/opt/backmatter/caddy/Caddyfile
backup_path="/opt/backmatter/caddy/Caddyfile.pre-gaute-$(date -u +%Y%m%dT%H%M%SZ)"
candidate_path="$(mktemp /tmp/gaute-caddy.XXXXXX)"
trap 'rm -f "$candidate_path"' EXIT
python3 - "$active_path" "$snippet_path" "$candidate_path" <<'PY'
import pathlib,re,sys
active,snippet,candidate=map(pathlib.Path,sys.argv[1:]);text=active.read_text();block=snippet.read_text()
pattern=r'(?ms)^# BEGIN GAUTE MANAGED\n.*?^# END GAUTE MANAGED\n?'
if '# BEGIN GAUTE MANAGED' in text:
 if len(re.findall(pattern,text))!=1:raise SystemExit('Ambiguous Gaute configuration')
 text=re.sub(pattern,lambda _:block,text)
else:
 if 'gaute.beer' in text:raise SystemExit('An unmanaged Gaute configuration already exists')
 text=text.rstrip()+'\n\n'+block
candidate.write_text(text)
PY
sudo -n docker cp "$candidate_path" backmatter-caddy-1:/tmp/gaute-caddy-validate
sudo -n docker exec backmatter-caddy-1 caddy validate --config /tmp/gaute-caddy-validate --adapter caddyfile
sudo -n cp -p "$active_path" "$backup_path"
# Preserve the inode of the read-only file bind-mounted inside Caddy.
sudo -n tee "$active_path" < "$candidate_path" >/dev/null
if ! sudo -n docker exec backmatter-caddy-1 caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile; then
 sudo -n tee "$active_path" < "$backup_path" >/dev/null
 sudo -n docker exec backmatter-caddy-1 caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile
 exit 1
fi
printf 'Gaute Caddy configuration validated and reloaded. Backup: %s\n' "$backup_path"
