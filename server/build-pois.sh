#!/bin/sh
# Läuft im Docker-Dienst "pois": baut POI-Kacheln aus OpenStreetMap (Geofabrik) und erneuert sie alle 30 Tage.
set -u
OUT=/pois; WORK=/work; LOG=$OUT/build.log
mkdir -p "$OUT" "$WORK"
need_build() {
  [ ! -f "$OUT/index.json" ] && return 0
  [ -n "$(find "$OUT/index.json" -mtime +30 2>/dev/null)" ] && return 0
  [ "$(cat "$OUT/.regions" 2>/dev/null)" != "$POI_REGIONS" ] && return 0
  return 1
}
fetch() { curl -fsSL --retry 3 -o "$2" "$1"; }
build() {
  echo "$(date) Start ($POI_REGIONS)" >> "$LOG"
  free=$(df -Pm "$WORK" | awk 'NR==2{print $4}')
  if [ "$free" -lt 9000 ]; then echo "$(date) Zu wenig Speicher frei (${free} MB)" >> "$LOG"; return 1; fi
  rm -f "$WORK"/*.geojsonseq
  for r in $POI_REGIONS; do
    case "$r" in
      germany)  fetch https://download.geofabrik.de/europe/germany-latest.osm.pbf "$WORK/reg.pbf" || return 1 ;;
      mallorca) fetch https://download.geofabrik.de/europe/spain-latest.osm.pbf "$WORK/src.pbf" || return 1
                nice -n 19 osmium extract -b 2.2,39.2,3.6,40.1 "$WORK/src.pbf" -o "$WORK/reg.pbf" --overwrite || return 1; rm -f "$WORK/src.pbf" ;;
      alpen)    fetch https://download.geofabrik.de/europe/alps-latest.osm.pbf "$WORK/reg.pbf" || return 1 ;;
      *) echo "$(date) Unbekannte Region $r" >> "$LOG"; continue ;;
    esac
    nice -n 19 osmium tags-filter "$WORK/reg.pbf" \
      nwr/amenity=drinking_water,water_point,fuel,cafe,toilets,bicycle_repair_station \
      nwr/shop=bakery,supermarket,convenience,bicycle,kiosk n/drinking_water=yes \
      -o "$WORK/f.pbf" --overwrite || return 1
    rm -f "$WORK/reg.pbf"
    nice -n 19 osmium export "$WORK/f.pbf" -f geojsonseq -o "$WORK/$r.geojsonseq" --overwrite || return 1
    rm -f "$WORK/f.pbf"
  done
  nice -n 19 python3 /srv/www/server/tile-pois.py "$OUT" "$WORK"/*.geojsonseq >> "$LOG" 2>&1 || return 1
  rm -f "$WORK"/*.geojsonseq
  echo "$POI_REGIONS" > "$OUT/.regions"
  echo "$(date) Fertig" >> "$LOG"
}
if ! command -v osmium >/dev/null; then
  apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq osmium-tool python3 curl ca-certificates >/dev/null
fi
while true; do
  if need_build; then build || { echo "$(date) Fehlgeschlagen, neuer Versuch in 6 h" >> "$LOG"; sleep 21600; continue; }; fi
  sleep 86400
done
