#!/usr/bin/env bash
# Lädt BRouter-Kacheln (5x5 Grad) von brouter.de. Aufruf: ./download-segments.sh de mallorca
# Presets: de, mallorca, alpen, europe (sehr groß, 20+ GB). Bereits vorhandene Dateien werden übersprungen/fortgesetzt.
set -uo pipefail
cd "$(dirname "$0")"; mkdir -p segments4
declare -A P=(
  [de]="E5_N45 E5_N50 E5_N55 E10_N45 E10_N50 E10_N55"
  [mallorca]="E0_N35"
  [alpen]="E5_N45 E10_N45 E15_N45"
  [europe]="W10_N35 W10_N40 W10_N45 W10_N50 W5_N35 W5_N40 W5_N45 W5_N50 W5_N55 E0_N35 E0_N40 E0_N45 E0_N50 E0_N55 E5_N35 E5_N40 E5_N45 E5_N50 E5_N55 E5_N60 E10_N35 E10_N40 E10_N45 E10_N50 E10_N55 E10_N60 E15_N35 E15_N40 E15_N45 E15_N50 E15_N55 E15_N60 E20_N35 E20_N40 E20_N45 E20_N50 E20_N55 E25_N35 E25_N40 E25_N45 E25_N50 E25_N55"
)
tiles=""
for p in "${@:-de}"; do tiles="$tiles ${P[$p]:-$p}"; done   # auch einzelne Kacheln wie E5_N50 erlaubt
for t in $tiles; do
  f="segments4/$t.rd5"
  echo "→ $t"
  if curl -fL --retry 3 --retry-delay 5 -C - -o "$f" "https://brouter.de/brouter/segments4/$t.rd5"; then :; else echo "   (nicht vorhanden/Fehler – übersprungen)"; [ -s "$f" ] || rm -f "$f"; fi
done
echo "Fertig. Kacheln: $(ls segments4 | wc -l), Größe: $(du -sh segments4 | cut -f1)"
