#!/usr/bin/env bash
# Erstinstallation / Komplett-Update auf einem frischen Ubuntu/Debian-Server.
# Nutzung (am Mac, im Projektordner):  ./server/deploy.sh root@SERVER_IP [de mallorca ...]
# Optional eigene Domain:  DOMAIN=planer.meinedomain.de ./server/deploy.sh root@IP
set -euo pipefail
HOST="${1:?Aufruf: ./server/deploy.sh root@SERVER_IP [de mallorca ...]}"; shift || true
PRESETS="${*:-de mallorca}"
IP="${HOST#*@}"
DOMAIN="${DOMAIN:-${IP//./-}.sslip.io}"
cd "$(dirname "$0")/.."

echo "== Server vorbereiten (Docker, rsync) =="
ssh "$HOST" 'command -v rsync >/dev/null || (apt-get update -qq && apt-get install -y -qq rsync); command -v docker >/dev/null || (curl -fsSL https://get.docker.com | sh); mkdir -p /opt/planner/www /opt/planner/segments4'

echo "== Dateien übertragen =="
rsync -az server/docker-compose.yml server/Caddyfile server/download-segments.sh "$HOST:/opt/planner/"
./server/update.sh "$HOST" "$DOMAIN"
ssh "$HOST" "echo DOMAIN=$DOMAIN > /opt/planner/.env"

echo "== Kartendaten laden (kann dauern; bei Abbruch einfach erneut starten) =="
ssh "$HOST" "cd /opt/planner && chmod +x download-segments.sh && ./download-segments.sh $PRESETS"

echo "== Dienste starten =="
ssh "$HOST" "cd /opt/planner && docker compose up -d"
echo; echo "Fertig: https://$DOMAIN  (beim ersten Aufruf braucht das Zertifikat ein paar Sekunden)"
