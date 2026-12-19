#!/usr/bin/env bash
# Läuft jede Minute per Cron: holt neue Version aus GitHub und wendet Server-Konfiguration an, wenn sie sich geändert hat.
exec 9>/tmp/planner-sync.lock; flock -n 9 || exit 0
cd /opt/planner/www
OLD=$(git rev-parse HEAD)
git pull -q --ff-only || exit 0
NEW=$(git rev-parse HEAD)
if [ "$OLD" != "$NEW" ]; then
  cd /opt/planner
  CH=0
  for f in docker-compose.yml Caddyfile; do cmp -s "www/server/$f" "$f" || { cp "www/server/$f" "$f"; CH=1; }; done
  if [ "$CH" = 1 ]; then
    docker compose up -d
    docker compose exec -T caddy caddy reload --config /etc/caddy/Caddyfile || true
  fi
fi
