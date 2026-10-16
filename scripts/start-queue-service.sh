#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
queue_project_dir="$PWD"
queue_node_executable="$(readlink -f "$(command -v node)")"
mkdir -p "$HOME/.config/systemd/user"
cat > "$HOME/.config/systemd/user/gautesbeercorner-queue.service" <<UNIT
[Unit]
Description=Gaute's Beer Corner public shared queues (SQLite on laptop)
After=network-online.target
[Service]
Type=simple
WorkingDirectory=$queue_project_dir
ExecStart=$queue_node_executable --import tsx $queue_project_dir/server/cloud/queue-server.ts
Restart=on-failure
RestartSec=5
Environment=NODE_ENV=production
[Install]
WantedBy=default.target
UNIT
systemctl --user daemon-reload
systemctl --user enable --now gautesbeercorner-queue.service
tailscale funnel --bg --https=10000 --yes http://127.0.0.1:4784
