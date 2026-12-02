# Songtext-Studio

Eine Web-App für Songtexte, die komplett im Browser läuft: Silben zählen, den Flow im Takt-Raster
festlegen, Reime, Vokalklänge und Betonungen farbig sehen und einen Beat (MP3/WAV) synchron mitlaufen
lassen. Optimiert fürs Handy, läuft offline. **Deine Texte und Beats verlassen nie dein Gerät.**

**App öffnen:** https://wokerabbit-dotcom.github.io/songtext-studio/

## Auf dem Handy installieren

- **iPhone (Safari):** Seite öffnen → Teilen → „Zum Home-Bildschirm“.
- **Android (Chrome):** Seite öffnen → Menü ⋮ → „App installieren“ / „Zum Startbildschirm“.

Danach startet sie wie eine App und funktioniert auch ohne Internet.

## Bedienung in 30 Sekunden

- **Nicht sicher, was ein Knopf macht?** Gedrückt halten – dann erscheint eine Erklärung. Oder oben rechts
  auf **?** tippen (Erklär-Modus): Dann erklärt jeder Tipp das Element, statt es auszulösen.
- Beim ersten Start führt eine kurze **Einführung** durch die App; jede Seite zeigt beim ersten Besuch eine
  Karte „So funktioniert diese Seite“. Beides lässt sich unter **Mehr → Hilfe** wieder aufrufen.
- **Zurück-Geste / Zurück-Taste** (Android, Browser): schließt zuerst ein offenes Fenster (Menü, Erklärung,
  Teleprompter, Tap-Aufnahme …), hebt dann eine ausgewählte Silbe auf und springt danach zur vorher besuchten
  Seite. In der Bibliothek kommt der Hinweis „Nochmal zurück zum Schließen“.
- **Flow** hat zwei Modi: **Ansehen** (nur lesen, Farben, Raster) und **Bearbeiten** (Werkzeuge).
- **Silben in den Takt setzen:** im Flow (in jedem Modus) eine Silbe kurz gedrückt halten, bis sie sich
  anhebt, dann auf das Kästchen ziehen. Unten „Hierhin ziehen = aus dem Raster nehmen“. Alternativ: leeres
  Kästchen antippen = nächste freie Silbe kommt dorthin.

## Funktionen

| Bereich | Was geht |
|---|---|
| **Bibliothek** | Suche über Titel, Text und Tags, Status (Idee/Entwurf/Fertig), Tag-Filter, Sortierung, Duplizieren, Papierkorb mit Wiederherstellen |
| **Text** | Reinkopieren oder schreiben, Silbenzahl live neben jeder Zeile, Abschnitte mit `[Hook]`, `[Part 1]` …, `-` als Pausentakt, Notizzettel pro Song |
| **Flow** | Jede Zeile = ein Takt (pro Zeile auf 1–4 Takte änderbar). Raster in **8tel, 16tel, 32tel** oder 8tel-/16tel-Triolen. Silben per **Drag-and-Drop** (halten & ziehen) ins Raster, alternativ antippen. Dazu automatisch setzen, über den Takt strecken, Rückgängig, Legende der Farben |
| **Ebenen** (einzeln schaltbar) | Silbenzahl · Raster · Zählzeiten · **Reime** (automatisch, auch mehrsilbig, plus Reimschema A/B/C) · **Vokalklänge** (automatisch) · **Betonungen** (manuell, mit Vorschlag) · **Atempausen** · **6 freie Markerfarben** (jede einzeln ein-/ausblendbar) |
| **Atempausen** | Im Text `/` zwischen zwei Wörter schreiben (`… Nacht / und ich …`) oder im Flow Werkzeug „Atem“ → Silbe antippen. Im Raster steht ’ im freien Feld nach der Silbe; folgt die nächste Silbe direkt, wird das Feld rot markiert (keine Zeit zum Atmen). `24/7` bleibt eine Zahl. Statistik zeigt die längste Phrase ohne Atem |
| **Beat** | MP3/WAV (auch m4a/ogg/flac) laden, Wellenform, BPM-Erkennung, Tap-Tempo, „Takt 1 = jetzt“, Feinjustierung in ms, Intro-Takte, Wiedergabetempo 50–125 % ohne Tonhöhenänderung, Metronom (auch ohne Beat), Zeilen-Loop. Im Flow läuft die aktuelle Zeile und das aktuelle Feld live mit |
| **Üben** | **Flow-Klick**: tickt beim Abspielen auf jeder gesetzten Silbe (Holzblock-Klang, betonte Silben lauter) – das Flowmuster wird „vorgetickt“, auch ohne Beat. **Flow üben** (⋯ an der Zeile): Zeile in Schleife, Tempo 50–100 %, auf Wunsch automatisch steigern, Beat normal/leise/stumm. **A–B-Schleife** über mehrere Zeilen. **Startpunkt**: ▶ startet immer an einer festen Stelle; dazu „15 s zurück“. **Karaoke** im Teleprompter: jede Silbe leuchtet im Takt auf |
| **Beat genau ausrichten** | **Lupe**: Takt 1 mit dem Finger auf den Kick ziehen (vergrößerte Wellenform, Magnet rastet auf Schläge ein), dann einen späteren Takt ausrichten → Tempo auf 0,01 BPM genau. „Takt 1 = jetzt“ rastet automatisch auf den nächsten Kick ein. Bei 100 % Tempo läuft der Beat über dieselbe Audio-Uhr wie Metronom und Flow-Klick – Beat und Klick liegen immer exakt übereinander, auf jedem Gerät und auch mit Bluetooth, ohne Nachstellen; Schleifen laufen nahtlos. Die Anzeige (Raster, Uhr, Karaoke) wartet die Ton-Verzögerung des Geräts ab; mit **„Anzeige abstimmen“** (ein Kreis blinkt auf jedem Schlag; so einstellen, dass Blinken und Klick gleichzeitig kommen) gleichst du den Rest aus, z. B. bei Bluetooth – gespeichert pro Gerät. Für verlangsamte Wiedergabe gibt es zusätzlich einen Klick-Ausgleich |
| **Reihenfolge, Auftakt, Überhang** | Silben stehen immer in Textreihenfolge (eine pro Kästchen): Ziehst du eine Silbe nach hinten, rutschen die folgenden dahinter, nach vorn weichen die vorherigen aus. Eine Zeile darf im Takt davor beginnen (**Auftakt**) und über die 1 des nächsten Takts hinausragen (**Überhang**) – die Bereiche erscheinen beim Ziehen. Gewürfelte Zeilen werden beim Öffnen einmal geordnet (mit Rückgängig) |
| **Tap-Aufnahme** | Beat läuft, du tippst bei jeder Silbe, und die App setzt sie automatisch quantisiert ins Raster |
| **Teleprompter** | Großer Text, aktuelle Zeile synchron zum Beat, Bildschirm bleibt an |
| **Mehr** | Statistik (Silben pro Takt, Silben pro Sekunde, Reimdichte, Wortschatz, Dichte-Verlauf), Reimfinder aus deinen eigenen Texten, Versionen (automatische Schnappschüsse), Backup-Export/-Import, persönliches Silben-Wörterbuch, helles/dunkles Design, Druckansicht/PDF |

## Backup – wichtig

Die Songs liegen im Speicher **dieses Browsers auf diesem Gerät** (IndexedDB). Es gibt keinen Server und
keine Synchronisierung. Deshalb:

- Unter **Mehr → Backup** regelmäßig exportieren (optional mit Beats) und die Datei z. B. in iCloud oder
  Google Drive ablegen. Die App erinnert dich nach 14 Tagen.
- Auf einem anderen Gerät: **Backup importieren** und dann „Zusammenführen“ (neuere Fassung gewinnt) oder
  „Alles ersetzen“ wählen.
- iPhone: Safari löscht Website-Daten nach 7 Tagen ohne Besuch. Als App auf dem Home-Bildschirm passiert
  das nicht.

## Lokal ohne Internet nutzen

`index.html` herunterladen und per Doppelklick im Browser öffnen. Das klappt am Laptop. Die Installation
als App und der Offline-Cache funktionieren nur über die https-Adresse.

## Entwicklung

Der Quellcode liegt in `src/`, die ausgelieferte `index.html` wird daraus gebaut (alles in einer Datei, ohne
Abhängigkeiten):

```bash
python3 build.py      # src/ → index.html + sw.js
node test_core.mjs    # Tests der Kernlogik (Silben, Reime, Raster, BPM)
```

| Datei | Inhalt |
|---|---|
| `src/core.js` | Kernlogik ohne DOM: Silbentrennung, Vokalklassen, Betonung, Reimerkennung, Raster (96 Ticks pro Takt), Zeitachse, Abgleich beim Bearbeiten, BPM-Erkennung |
| `src/app.js` | Oberfläche, Speicher (IndexedDB), Player, Tap-Aufnahme, Export/Import |
| `src/app.css` | Gestaltung (mobile first, dunkel/hell) |
| `src/shell.html` | HTML-Gerüst mit Platzhaltern |
| `src/sw.js` | Service Worker (Offline-Cache) |

Die Silbentrennung ist eine Heuristik für Deutsch, ergänzt um gängige englische Rap-Wörter. Wenn sie
falsch liegt: im Flow die Silbe antippen → „Silben“ → korrigieren. Die Korrektur gilt dann für alle Songs.
