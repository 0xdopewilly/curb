#!/usr/bin/env bash
# Backup for the heartbeat chain (.github/workflows/heartbeat.yml): if no
# heartbeat run is running or queued, start one. Runs from a cron on our
# machine every 15 minutes, next to scripts/keeper.sh.
set -euo pipefail
repo=0xdopewilly/curb
live=$(gh run list -R "$repo" --workflow heartbeat.yml -L 5 --json status -q '[.[] | select(.status != "completed")] | length')
if [ "$live" = "0" ]; then
  gh workflow run heartbeat.yml -R "$repo" --ref main
  echo "$(date -u +%FT%TZ)  heartbeat was down: restarted"
fi
