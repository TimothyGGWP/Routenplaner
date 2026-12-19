# Eigener Server (BRouter + Web-App)

Ein kleiner Linux-Server (Ubuntu/Debian, mind. 2 CPU, 4 GB RAM, ~40 GB Platte; z. B. Hetzner Cloud) hostet Web-App **und** Routing.
Caddy besorgt automatisch ein HTTPS-Zertifikat, du brauchst keine eigene Domain (es wird `<IP>.sslip.io` genutzt).

## Einmalig
1. Server mieten (Ubuntu 24.04), deinen SSH-Key hinterlegen. IP notieren.
2. Am Mac im Projektordner:
   ```
   ./server/deploy.sh root@DEINE_IP            # Deutschland + Mallorca
   ./server/deploy.sh root@DEINE_IP de europe  # oder weitere Regionen (europe = sehr groß)
   ```
   Das installiert Docker, lädt die Kartendaten, startet BRouter + Caddy und nennt am Ende die Adresse.
3. Eigene Domain statt sslip.io: `DOMAIN=planer.example.de ./server/deploy.sh root@DEINE_IP` (A-Record vorher auf die IP setzen).

## Änderungen einspielen (Sekunden)
```
./server/update.sh root@DEINE_IP
```

## Weitere Regionen später
```
ssh root@DEINE_IP "cd /opt/planner && ./download-segments.sh alpen"
```
Einzelne Kacheln gehen auch (z. B. `E5_N50`). Die Daten werden von brouter.de wöchentlich neu erzeugt; zum Aktualisieren Dateien in
`/opt/planner/segments4` löschen und das Skript erneut starten.

## Hinweise
- Die Adresse ist öffentlich erreichbar. Wer sie kennt, kann Routen berechnen lassen. Passwortschutz (Caddy basicauth) lässt sich bei Bedarf ergänzen.
- Logs: `ssh root@IP "cd /opt/planner && docker compose logs -f brouter"`
- Speicher: `-Xmx1800M` in `docker-compose.yml` passt zu 4 GB RAM; bei weniger RAM verkleinern.
