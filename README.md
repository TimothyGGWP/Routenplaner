# Rundtouren-Planer (Rennrad & Gravel)

Reine Browser-App (kein Build, keine Installation). Routing über BRouter, Karte über OpenFreeMap, POIs über Overpass.

## Starten
```
cd routenplaner
python3 -m http.server 8080      # dann http://localhost:8080 öffnen
```
(`index.html` per Doppelklick geht meist auch.)

## Bedienung
1. Rennrad oder Gravel wählen, Start per Klick auf die Karte / Ortssuche / 📍 setzen.
2. Distanz **oder** Zeit, Gelände (flach/wellig/bergig), optional Richtung.
3. Rennrad: Verkehr, Radwege neben der Straße meiden. Gravel: max. Schwierigkeit, max. Asphaltanteil.
4. „Touren generieren“ → bis zu 3 Varianten, Höhenprofil, Belag-/Straßenanteile, POIs, GPX-Export.

## So funktioniert die Auswahl
Es werden 9 Kandidaten-Rundkurse (Zwischenpunkte auf einem Kreis um den Start) über BRouter geroutet, auf die Wunschlänge
nachskaliert und nach Länge, Höhenmetern/km, Belag, Straßenklasse, Radweg-Anteil und Doppelbefahrung bewertet.

## Sackgassen & Hin-und-zurück
Jede berechnete Route wird auf Stellen geprüft, die in Gegenrichtung ein zweites Mal befahren werden (Stichfahrten, Sackgassen).
Liegt die Spitze an einem Zwischenpunkt, wird dieser verschoben und neu geroutet (bis zu 3×). Verbleibende Hin-und-zurück-Kilometer
werden in der Bewertung stark bestraft; die Anzeige nennt sie als „Hin & zurück“.

## Grenzen des Prototyps
- Die öffentliche BRouter-Instanz (brouter.de) hat nur feste Profile und ist nicht für Dauerlast gedacht. Radweg-/Schwierigkeits-Wünsche
  wirken hier über die **Bewertung der Kandidaten**, nicht direkt im Routing. Mit eigenem Server und eigenen Profilen wird das präziser.
- Verkehrsaufkommen gibt es in OSM nicht; es wird aus Straßenklasse geschätzt.
- Straßenbegleitende Radwege werden nur erkannt, wenn sie in OSM mit `is_sidepath=yes` getaggt sind.

## Tests der Logik
`node test/test.js` (mit simuliertem Router).

## Veröffentlichen
Ordner in ein GitHub-Repo legen → Settings → Pages → Branch `main`, Ordner `/ (root)`.
