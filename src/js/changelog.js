/* ======================================================================
   Änderungen – neuester Eintrag oben. Bei jedem Update ergänzen
   (Version wie in package.json). Wird nach einem Update in der App gezeigt.
   ====================================================================== */
const CHANGELOG = [
  {
    v: "1.6.0",
    date: "2026-12-05",
    items: [
      "Neu: Kauf-Bilder einfügen – Foto oder Screenshot von deinen BTC-Käufen (z. B. Swap-Verlauf USDT → BTC) bei Konten einlesen, die App legt daraus Positionen an",
      "Die App prüft selbst, ob es den Kauf schon gibt: schon übernommen, gleiche Position oder eine passende Buchung – so entstehen keine Doppelbuchungen",
      "Zu jedem erkannten Kauf siehst du den Ausschnitt aus deinem Bild zum Nachprüfen; auffällige Preise werden markiert",
      "„Empfangen“-Einträge aus der Wallet zählen nicht als Kaufpreis – dort steht nur der heutige Wert",
    ],
  },
  {
    v: "1.5.0",
    date: "2026-11-05",
    items: [
      "Neu: Positionen im BTC-Konto – kaufst du später nach, legst du einfach eine weitere Position an, statt ein neues Konto",
      "Jede Position hat ihren eigenen Kaufpreis und Gewinn/Verlust, dazu die Summe fürs ganze Konto",
      "Nachkauf direkt mit Abbuchung vom USDT- oder Euro-Konto; eine Umbuchung USDT → BTC wird auf Wunsch automatisch zur Position",
      "Bei Verkäufen werden die ältesten Positionen zuerst abgebaut. Dein bisheriger Einkaufspreis wurde als erste Position übernommen",
      "BTC-Beträge werden in BTC angezeigt statt zusätzlich in Satoshi",
    ],
  },
  {
    v: "1.4.0",
    date: "2026-10-13",
    items: [
      "Neu: Gewinn & Verlust pro Coin – trag ein, wofür du deine BTC gekauft hast (in USDT oder Euro), und sieh deinen Ø-Kaufpreis und wie viel Prozent du im Plus oder Minus bist",
      "Käufe und Verkäufe per Umbuchung (z. B. USDT → BTC) rechnet die App automatisch in den Durchschnitt ein, inkl. realisiertem Gewinn",
      "Auch auf der Konten-Seite siehst du bei BTC und USDT den Ø-Kaufpreis",
    ],
  },
  {
    v: "1.3.0",
    date: "2026-10-05",
    items: [
      "Ziele gehen jetzt auch ohne Datum: Beim Anlegen wählst du „Ohne Datum“ oder „Bis zu einem Datum“",
      "Ein Zieldatum lässt sich beim Bearbeiten auch wieder entfernen",
    ],
  },
  {
    v: "1.2.0",
    date: "2026-10-05",
    items: [
      "Neu: Doppelbuchungen erkennen – buchst du den gleichen Betrag kurz hintereinander noch mal, fragt die App nach: doppelt oder richtig?",
      "Gilt auch für Kassenzettel und Screenshots; Fixkosten sind ausgenommen",
      "Schon vorhandene Verdachtsfälle zeigt die Übersicht an – mit einem Tipp löschen oder als richtig markieren",
    ],
  },
  {
    v: "1.1.0",
    date: "2026-10-05",
    items: [
      "Neu: Screenshots aus deiner Banking-App einlesen – Umsätze, Kontostand und geplante Zahlungen werden erkannt und nach kurzer Prüfung gebucht",
      "Neu: Kassenzettel fotografieren – Geschäft, Datum und Summe werden erkannt, du wählst nur noch das Konto",
      "Doppelte Umsätze werden erkannt, abgelehnte Zahlungen übersprungen, wiederkehrende Zahlungen als Fixkosten vorgeschlagen",
      "Die Texterkennung läuft auf deinem Gerät – Bilder verlassen dein iPhone nicht",
    ],
  },
  {
    v: "1.0.1",
    date: "2026-10-04",
    items: [
      "Kein Hochspringen mehr: Umrechner, Diagramm-Umschalter, Zeitraum und Aufteilung bleiben beim Tippen an ihrer Stelle",
      "Neue Kurse im Hintergrund verschieben die Seite nicht mehr und unterbrechen keine Eingabe",
    ],
  },
  {
    v: "1.0.0",
    date: "2026-10-04",
    items: [
      "Kassensturz als eigene App fürs iPhone – läuft offline, deine Daten bleiben auf dem Gerät",
      "Neues Logo und neues, aufgeräumtes Design mit Hell- und Dunkelmodus",
      "Übersicht mit Umschalter: Verlauf deines Gesamtvermögens oder Aufteilung als Kreisdiagramm (nach Assets oder Konten)",
      "Live-Kurse direkt von Crypto.com – fällt die Börse aus, springen Binance, CoinGecko oder Coinbase ein",
      "Meldungen in der App bei erreichten Zielen, Zwischenständen, Wochenrückblick und Kursrutsch",
      "Backup über das Teilen-Menü (z. B. in iCloud Drive) und wieder einspielen",
    ],
  },
];
