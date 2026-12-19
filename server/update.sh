#!/usr/bin/env bash
# Nur die Web-App aktualisieren (dauert ein paar Sekunden).  Nutzung: ./server/update.sh root@SERVER_IP
set -euo pipefail
HOST="${1:?Aufruf: ./server/update.sh root@SERVER_IP}"
cd "$(dirname "$0")/.."
rsync -az --delete --exclude server --exclude test --exclude node_modules --exclude .git --exclude '*.zip' --exclude config.js ./ "$HOST:/opt/planner/www/"
ssh "$HOST" "mkdir -p /opt/planner/conf && echo \"window.RP_CONFIG = { brouter: '/brouter', concurrency: 4, candidates: 9 };\" > /opt/planner/conf/config.js"
echo "Web-App aktualisiert."
