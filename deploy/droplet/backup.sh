#!/usr/bin/env bash
# Daily database backup. Install with:  crontab -e  →
#   15 3 * * * /root/duedatebuddy/deploy/droplet/backup.sh
# Stops the app for a few seconds so the copy is consistent; keeps 14 days.
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p /root/backups
docker compose stop app
docker run --rm -v duedatebuddy_appdata:/data -v /root/backups:/backup busybox \
  tar czf "/backup/duedatebuddy-$(date +%F).tgz" -C /data .
docker compose start app
find /root/backups -name 'duedatebuddy-*.tgz' -mtime +14 -delete
