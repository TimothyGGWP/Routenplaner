#!/usr/bin/env bash
# Einmalig ausführen: Der Server holt Web-App-Updates danach selbst aus GitHub (jede Minute).
# Nutzung:  ./server/setup-autoupdate.sh root@SERVER_IP
set -euo pipefail
HOST="${1:?Aufruf: ./server/setup-autoupdate.sh root@SERVER_IP}"
REPO="${REPO:-https://github.com/TimothyGGWP/Routenplaner.git}"
cd "$(dirname "$0")/.."
scp server/docker-compose.yml server/Caddyfile "$HOST:/opt/planner/"
ssh "$HOST" bash -s <<REMOTE
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive
command -v git >/dev/null || (apt-get update -qq && apt-get install -y -qq git)
command -v cron >/dev/null || (apt-get update -qq && apt-get install -y -qq cron)
cd /opt/planner
mkdir -p conf
echo "window.RP_CONFIG = { brouter: '/brouter', concurrency: 3, candidates: 6, profiles: { road: ['fastbike', 'fastbike-verylowtraffic', 'fastbike-verylowtraffic'], gravel: 'gravel' } };" > conf/config.js
if [ ! -d www/.git ]; then
  rm -rf www.old
  if [ -d www ]; then mv www www.old; fi
  git clone --depth 1 "$REPO" www
fi
printf '* * * * * root cd /opt/planner/www && git pull -q --ff-only >/dev/null 2>&1\n' > /etc/cron.d/planner-update
chmod 644 /etc/cron.d/planner-update
systemctl enable --now cron >/dev/null 2>&1 || true
docker compose up -d
REMOTE
echo "Fertig. Änderungen auf GitHub erscheinen ab jetzt innerhalb einer Minute auf dem Server."
