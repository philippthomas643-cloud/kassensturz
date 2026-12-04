# Kassensturz – Hinweise für Claude

Persönliche Finanz-App von Philipp (Konten in EUR, USDT, BTC, alles in Euro). Läuft als
installierbare Web-App (PWA) über GitHub Pages: https://philippthomas643-cloud.github.io/kassensturz/
Philipp nutzt sie als App auf dem iPhone-Home-Bildschirm. UI-Sprache: Deutsch, per „du“, kurz und klar.

## Grundsätze
- **Kein Server, kein Konto.** Alle Daten liegen auf dem Gerät (IndexedDB). Nichts davon gehört ins Repo.
- **Kein Framework, keine Laufzeit-Abhängigkeiten.** Reines HTML/CSS/JS, beim Bauen zu einer `docs/index.html` gebündelt.
- **Datenformat nie brechen.** Felder nicht umbenennen/entfernen. Neue Felder müssen optional sein (alte Daten haben sie nicht).
  Neue Sammlung → `IDB_VERSION` in `src/js/store.js` erhöhen und in `onupgradeneeded` ergänzen. Backup-Format (`version: 1`) bleibt lesbar.
- `docs/` ist Build-Ergebnis – **nie von Hand ändern**, immer `node tools/build.mjs`.

## Aufbau
- `src/index.html` – Vorlage (Meta-Tags, Platzhalter für CSS/Body/JS)
- `src/styles.css` – gesamtes Design (Tokens für Hell/Dunkel oben, dann Komponenten)
- `src/body.html` – App-Rahmen (Seitenleiste, Topbar, Tab-Leiste, Plus-Knopf)
- `src/js/*.js` – werden in dieser Reihenfolge in **einen** gemeinsamen Gültigkeitsbereich gebündelt (siehe `JS_ORDER` in `tools/build.mjs`):
  - `core.js` – Konstanten, Icons, Formatierung (de-DE), Datum, Zustand `S`, Kurse (`effRates`, `toEUR`), abgeleitete Werte (`derive`), Fixkosten-Termine, Ziele
  - `store.js` – IndexedDB: `loadCollections`, `dbBatch(ops)`, `dbWrite(col, id, op, data)`; ruft danach `onDataChanged`
  - `rates.js` – Live-Kurse: Crypto.com → Binance → CoinGecko → Coinbase (öffentliche APIs, CORS), alle 60 s solange sichtbar
  - `checks.js` – Meldungen in der App (Ziel erreicht, 50/75/90 %, Wochenrückblick, Kursrutsch), Zustand in `meta/alerts`
  - `demo.js` – Beispieldaten relativ zum heutigen Datum (`demo: true`)
  - `changelog.js` – „Was ist neu“-Einträge (neuester oben)
  - `dupes.js` – mögliche Doppelbuchungen: gleicher Betrag (Ausgabe/Einnahme), ≤ 3 Tage auseinander, gleiches Konto oder ähnliche
    Beschreibung, keine Fixkosten. Nachfrage beim Buchen, in der Scan-Prüfliste, Hinweis + Prüfliste für den Bestand.
    „Beide richtig“ landet als Paar-Schlüssel (`idA|idB`, sortiert) in `meta/app.dupOk`.
  - `coins.js` – Positionen & Gewinn pro Coin (BTC, USDT): jede Position eigener Kaufpreis/Gewinn, Summe pro Konto und pro Coin.
    Verknüpfte Kauf-Buchung (`txId`, Umbuchung vom Zahlkonto oder Kontostand-Korrektur) liefert Menge/Betrag/Datum.
    Weniger auf dem Konto als in Positionen → älteste zuerst abbauen (FIFO). Panel „Gewinn & Verlust“ (Übersicht), Positionen im
    Konto-Detail, Formular `openPositionForm`. 1.4.0-Einkaufspreis (`meta/cost`) wird beim Start per `migrateCost` zu Positionen.
    Kauf-Bilder (`openBuyScanSheet` → `scanBuys` in scan.js → `openBuyReview`): Doppelte prüft `buyDup` (gleicher `importKey`,
    gleiche Position ±0,5 % Menge und ±3 Tage oder gleicher Betrag, sonst passende Buchung ohne Position → nur zuordnen).
  - `scanparse.js` – Auswertung erkannter Texte: `parseScreenshot` (Banking-App: Umsatzliste, Startseite, Mitteilungen; Revolut-erprobt),
    `parseReceipt` (Kassenzettel), `parseBuys` (BTC-Käufe: Kaufbestätigung oder Liste wie Exodus-Swap-Verlauf; „+“-Mengen,
    abgebuchter Betrag mit Minus, „Empfangen“ + heutiger Wert ≠ Kaufpreis), `guessCategory`. Ohne Abhängigkeiten
    (exportiert `module.exports`; wegen `"type": "module"` zum Testen in Node als .cjs kopieren).
  - `scan.js` – Scannen: Bild vorbereiten (Graustufen, Dunkelmodus umkehren, Kontrast), Texterkennung mit tesseract.js
    (`docs/ocr/`, wird erst beim ersten Scannen geladen, danach offline im Cache `ks-ocr-…`), Prüfliste, Kontostand-Abgleich,
    Duplikatschutz (`importKey` an der Buchung), Fixkosten-Vorschläge; Kassenzettel öffnen das normale Buchungsformular vorausgefüllt
  - `views.js` – alle Seiten als HTML-Strings (`VIEWS.uebersicht` …), Banner, Willkommen
  - `charts.js` – SVG-Diagramme: Vermögensverlauf (`drawNetWorthChart`) und Aufteilung/Donut (`allocHtml`)
  - `forms.js` – Dialoge/Formulare, Einstellungen, Installationsanleitung, Backup/Import, Löschen
  - `pwa.js` – Service-Worker-Anmeldung, Update-Ablauf, Installations-Hinweise
  - `app.js` – Rendern, Ereignisse (`ACTIONS` per `data-act`), Start (`boot`)
- `src/sw.js` – Service Worker (Cache-first für die App-Dateien, Kurs-APIs gehen direkt ins Netz)
- `src/manifest.webmanifest`, `src/assets/` (Icons, Schriften Geist/Geist Mono, OFL-Lizenz)
- `brand/` – Logo (SVG-Quelle `kassensturz-icon.svg`), PNGs; `tools/brand.mjs` erzeugt daraus alle Icon-Größen (`npm install` nötig)

## Datenmodell (IndexedDB „kassensturz“, je Sammlung ein Store, Schlüssel `id`)
- `accounts`: name, currency (EUR|USDT|BTC), kind, opening, includeInTotal, archived, order, note, createdAt
- `tx`: kind (expense|income|transfer|adjust), date (YYYY-MM-DD), accountId, amount, category, note, eur, toAccountId, toAmount, fixedId, period
  Saldo = opening + Σ Effekte (expense/transfer −, income +, adjust mit Vorzeichen, transfer toAmount aufs Zielkonto). Rechnen in Minor-Units (`SCALE`).
- `fixed`: kind, name, amount, currency, interval (weekly|monthly|quarterly|halfyearly|yearly), anchor, accountId, category, active.
  Gebuchte Fixkosten haben die feste ID `fx_<fixedId>_<YYYYMMDD>`.
- `budgets`: category, limit · `goals`: kind (networth|savings), name, target, currency, accountIds, manual, deadline, notify
- `snaps`: Tageswerte (ID = Datum): total, byCur, rates
- `positions` (seit IDB-Version 2): accountId, qty, paid, quote (USDT|EUR), date, note, txId?, createdAt. Kauf-Buchungen tragen `posId`.
- `meta`: `rates` (mode live|manual, BTC/USDT {eur, ch24, at, src}, manual), `app` (onboarded, lastBackupAt, scanAccounts, lastReceiptAcc, dupOk …), `settings` (notify-Schalter), `alerts`, `cost` (Einkaufspreise aus 1.4.0, nach Umzug mit `migratedAt`)

## Arbeiten an der App
1. Änderungen in `src/` machen.
2. Version in `package.json` erhöhen (1.0.0 → 1.1.0 für Funktionen, 1.0.1 für Korrekturen) und oben in `src/js/changelog.js`
   einen Eintrag ergänzen (Deutsch, aus Nutzersicht, kurz). Das Datum dort ist das „Stand“-Datum in der App.
3. `node tools/build.mjs` – baut `docs/`, prüft die JS-Syntax, setzt Version + Build-Kennung (Hash über alle Inhalte).
4. `node test/run.mjs` – Ende-zu-Ende-Test mit Playwright (Kurs-APIs werden simuliert; testet auch Offline-Start und Update).
   `node test/shots.mjs [hell|dunkel]` macht Screenshots (iPhone-Größe + Desktop) nach `test/shots/` zum Anschauen.
   Playwright: in Claudes Cloud-Umgebung global unter `/opt/npm-tools/node_modules/playwright`, sonst `npm i -D playwright`.
5. Commit (src **und** docs) und auf `main` pushen. GitHub Pages veröffentlicht `docs/` nach ~1–2 Minuten.
   Die App auf dem iPhone holt sich das Update beim nächsten Öffnen selbst und zeigt „Was ist neu“.

### Hochladen (Push)
- Aus Cowork heraus ist `git push` gesperrt (auch aus der Linux-VM auf Philipps Mac; nur clone/fetch gehen).
- Ablauf: Commit in der Cloud (Autor `Claude <noreply@anthropic.com>`), `git bundle create … origin/main..main`, das Bundle per
  `device_commit_files` als `~/Claude/kassensturz-<version>.bundle` auf Philipps Mac legen. Philipp startet dann
  `~/Claude/kassensturz-hochladen.command` (Doppelklick oder im Terminal): klont nach `~/.kassensturz-repo`, übernimmt das
  neueste Bundle und pusht (GitHub-Login über `gh`, falls installiert, sonst Git-Anmeldung des Macs).
- **Git nicht im verbundenen Ordner betreiben** (dort darf nichts gelöscht werden → Git-Lock-Dateien bleiben hängen).

## Design
- Schrift Geist (Zahlen immer tabellarisch), Karten mit 20px Radius, ruhige Flächen, keine harten Rahmen.
- Farbe nur für Daten: Euro blau `--eur`, USDT grün `--usdt`, BTC orange `--btc`. Positiv/negativ `--pos`/`--neg`.
- Hell/Dunkel über Tokens in `:root` (+ `data-theme` für die manuelle Wahl in den Einstellungen).
- Handy zuerst: Tab-Leiste unten, Plus-Knopf, Dialoge als Bottom-Sheet; Desktop: Seitenleiste.
- Übersicht: Vermögenskarte mit Umschalter **Verlauf** (Linie) ↔ **Aufteilung** (Donut nach Assets oder Konten).

## Scannen – Datenschutz
- **Echte Screenshots oder Kassenzettel von Philipp nie ins Repo** (öffentlich!). Tests nutzen nur erfundene Bilder aus `test/fixtures.mjs`.
- Die Texterkennung läuft auf dem Gerät; Bilder werden nicht gespeichert und nicht hochgeladen.
- Kauf-Bilder sind oft **Handyfotos vom Bildschirm** (Moiré, Spiegelung): `prepareBuyImage` hochskalieren + Sauvola-Schwellwert,
  Tesseract mit PSM 11 (`recognizeSparse`), bei Lücken zweiter Durchgang nur auf der Beträge-Spalte (`amountColumn`),
  Abgleich per `combineBuyReads` (Kaufpreis gegen Tageskurs). `window.KS_DEBUG = true` loggt erkannte Zeilen in die Konsole.

## Stolperfallen
- iOS: Safari und die installierte App haben **getrennte Speicher**. Push-Nachrichten gibt es nicht (kein Server) – Meldungen erscheinen in der App.
- Der Service Worker liefert immer die gecachte Version; Updates kommen nur über eine geänderte `sw.js` (macht der Build automatisch).
- Fremde Hosts (Kurs-APIs) nie im Service Worker cachen.
- `window.kassensturz = { version, build }` wird von den Tests gelesen – nicht entfernen.
- Mehrere `update`-Ops auf dasselbe Dokument in **einem** `dbBatch` überschreiben sich (jede liest den alten Stand) – zu einem Op zusammenfassen.
