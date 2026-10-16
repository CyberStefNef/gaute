#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
project_dir="$PWD"
node_executable="$(readlink -f "$(command -v node)")"
mkdir -p "$HOME/.config/systemd/user"
cat > "$HOME/.config/systemd/user/gautesbeercorner.service" <<UNIT
[Unit]
Description=Gaute's Beer Corner private data and signed Expo update service
After=network-online.target
[Service]
Type=simple
WorkingDirectory=$project_dir
ExecStart=$node_executable --import tsx $project_dir/server/index.ts
Restart=on-failure
RestartSec=5
Environment=NODE_ENV=production
[Install]
WantedBy=default.target
UNIT
systemctl --user daemon-reload
systemctl --user enable --now gautesbeercorner.service
tailscale serve --bg --https=8443 --yes http://127.0.0.1:4783
