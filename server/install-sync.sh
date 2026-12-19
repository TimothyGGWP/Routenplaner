#!/usr/bin/env bash
# Einmal auf dem Server ausführen: ab dann werden auch Server-Einstellungen (docker-compose.yml, Caddyfile) automatisch aus GitHub übernommen.
set -euo pipefail
cd /opt/planner
cp www/server/sync.sh sync.sh && chmod +x sync.sh
cp www/server/docker-compose.yml www/server/Caddyfile .
mkdir -p conf
echo "window.RP_CONFIG = { brouter: '/brouter', concurrency: 3, candidates: 6, profiles: { road: ['fastbike', 'fastbike-verylowtraffic', 'fastbike-verylowtraffic'], gravel: 'gravel' } };" > conf/config.js
printf '* * * * * root /opt/planner/sync.sh >/dev/null 2>&1\n' > /etc/cron.d/planner-update
chmod 644 /etc/cron.d/planner-update
docker compose up -d
docker compose exec -T caddy caddy reload --config /etc/caddy/Caddyfile || true
echo "Fertig."
