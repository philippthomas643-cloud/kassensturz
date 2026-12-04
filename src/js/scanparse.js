/* ======================================================================
   Auswertung erkannter Texte (OCR) – ohne Abhängigkeiten, auch in Node testbar.
   Eingabe: Zeilen von Tesseract { text, bbox:{x0,y0,x1,y1}, words:[{text,bbox}] }
   - parseScreenshot: Banking-App-Screenshots (Umsatzliste, Startseite, Mitteilungen)
   - parseReceipt:    Kassenzettel (Geschäft, Datum, Summe)
   ====================================================================== */
const SCANPARSE = (() => {
  const MONTH = { jan: 1, januar: 1, january: 1, feb: 2, februar: 2, february: 2, mär: 3, mar: 3, märz: 3, maerz: 3, march: 3, apr: 4, april: 4, mai: 5, may: 5, jun: 6, juni: 6, june: 6, jul: 7, juli: 7, july: 7, aug: 8, august: 8, sep: 9, sept: 9, september: 9, okt: 10, oct: 10, oktober: 10, october: 10, nov: 11, november: 11, dez: 12, dec: 12, dezember: 12, december: 12 };
  const WDAY = { so: 0, sun: 0, sonntag: 0, sunday: 0, mo: 1, mon: 1, montag: 1, monday: 1, di: 2, tue: 2, dienstag: 2, tuesday: 2, mi: 3, wed: 3, mittwoch: 3, wednesday: 3, do: 4, thu: 4, donnerstag: 4, thursday: 4, fr: 5, fri: 5, freitag: 5, friday: 5, sa: 6, sat: 6, samstag: 6, saturday: 6 };
  const DECLINED = /unzureichend|abgelehnt|fehlgeschlagen|storniert|rückgängig|zurückgebucht|declined|insufficient|failed|reverted|cancell?ed|reversed/i;
  const SCHEDULED = /anstehend|geplant|fällig|scheduled|upcoming|due (today|tomorrow)/i;
  const pad = (n) => String(n).padStart(2, "0");
  const iso = (d) => d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
  const dayOnly = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const addD = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };

  function resolveDate(today, day, month, year) {
    if (!(day >= 1 && day <= 31 && month >= 1 && month <= 12)) return null;
    let y = year ? (year < 100 ? 2000 + year : year) : today.getFullYear();
    let d = new Date(y, month - 1, day);
    if (d.getMonth() !== month - 1) return null;
    if (!year && d > today) d = new Date(y - 1, month - 1, day);
    return d;
  }
  /** Sucht Datum und Uhrzeit in einem Text. */
  function findDate(s, today) {
    const t = String(s);
    let date = null, m;
    if (/\b(heute|today|jetzt|now)\b/i.test(t)) date = today;
    else if (/\b(vorgestern)\b/i.test(t)) date = addD(today, -2);
    else if (/\b(gestern|yesterday)\b/i.test(t)) date = addD(today, -1);
    if (!date && (m = t.match(/\b(\d{4})-(\d{2})-(\d{2})\b/))) date = resolveDate(today, +m[3], +m[2], +m[1]);
    if (!date && (m = t.match(/\b(\d{1,2})[./](\d{1,2})[./](\d{2,4})\b/))) date = resolveDate(today, +m[1], +m[2], +m[3]);
    if (!date && (m = t.match(/\b(\d{1,2})\.?\s+([A-Za-zÄÖÜäöü]{3,10})\.?(?:,?\s+(\d{4}))?/))) {
      const mo = MONTH[m[2].toLowerCase()];
      if (mo) date = resolveDate(today, +m[1], mo, m[3] ? +m[3] : 0);
    }
    if (!date && (m = t.match(/\b([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:,?\s+(\d{4}))?\b/))) {
      const mo = MONTH[m[1].toLowerCase()];
      if (mo) date = resolveDate(today, +m[2], mo, m[3] ? +m[3] : 0);
    }
    const tm = t.match(/\b([01]?\d|2[0-3]):([0-5]\d)\b/);
    if (!date && tm && (m = t.match(/\b(mo|di|mi|do|fr|sa|so|mon|tue|wed|thu|fri|sat|sun|montag|dienstag|mittwoch|donnerstag|freitag|samstag|sonntag)\b\.?/i))) {
      const wd = WDAY[m[1].toLowerCase()];
      let d = today;
      for (let i = 0; i < 7 && d.getDay() !== wd; i++) d = addD(d, -1);
      date = d;
    }
    return { date: date ? iso(date) : null, time: tm ? pad(+tm[1]) + ":" + tm[2] : null };
  }

  /** Beträge mit Währungszeichen: -106,18 € · +99 € · €19.99 · 1.234,56 EUR */
  const MONEY_RE = /([+\-−–]\s?)?(€\s?)?(\d{1,3}(?:[.,]\d{3})+|\d+)([.,]\d{1,2})?(\s?(?:€|EUR|USDT|BTC))?/g;
  function findMoney(s) {
    // „1.204 56 €“ (Komma nicht erkannt) → 1.204,56 €
    s = String(s).replace(/(\d)\s(\d{2})\s?(€|EUR)/g, (m, a, b, c, i, all) => (/[.,]\d{1,2}$/.test(all.slice(Math.max(0, i - 4), i + 1)) ? m : a + "," + b + " " + c));
    const out = [];
    let m;
    MONEY_RE.lastIndex = 0;
    while ((m = MONEY_RE.exec(s))) {
      if (!m[2] && !m[5]) continue; // ohne Währung ist es keine Geldangabe (Uhrzeit, Anzahl …)
      const before = s[m.index - 1];
      if (before && /[\d:]/.test(before)) continue;
      const intPart = m[3].replace(/[.,]/g, "");
      const value = parseFloat(intPart + (m[4] ? "." + m[4].slice(1) : ""));
      if (!isFinite(value)) continue;
      const sign = m[1] ? (m[1].trim() === "+" ? "+" : "-") : "";
      const cur = /USDT/.test(m[5] || "") ? "USDT" : /BTC/.test(m[5] || "") ? "BTC" : "EUR";
      out.push({ value, sign, cur, index: m.index, end: m.index + m[0].length, text: m[0].trim() });
    }
    return out;
  }
  function parseAmountText(s) {
    const f = findMoney(String(s).includes("€") || /EUR|USDT|BTC/.test(s) ? s : s + " €");
    return f.length ? f[0] : null;
  }

  function median(a) { if (!a.length) return 0; const b = a.slice().sort((x, y) => x - y); return b[Math.floor(b.length / 2)]; }
  function prepLines(raw, W) {
    const lines = [];
    for (const l of raw) {
      let words = (l.words || []).map((w) => ({ t: String(w.text != null ? w.text : w.t || "").trim(), b: w.bbox || w.b })).filter((w) => w.t);
      if (!words.length) continue;
      // Symbole/Logos links (Avatare, App-Icons) wegwerfen
      while (words.length > 1) {
        const w = words[0];
        const inIcon = w.b.x1 < 0.205 * W && w.b.x0 > 0.07 * W;
        const junk = !/[A-Za-zÄÖÜäöü0-9]{2,}/.test(w.t) || /^[^\w€+\-−]+$/.test(w.t);
        if (inIcon || (junk && w.b.x1 < 0.22 * W)) words.shift(); else break;
      }
      const text = words.map((w) => w.t).join(" ").replace(/\s+/g, " ").trim();
      if (!text) continue;
      const b = l.bbox || l.b;
      lines.push({ text, words, x0: words[0].b.x0, x1: words[words.length - 1].b.x1, y0: b.y0, y1: b.y1, h: b.y1 - b.y0 });
    }
    lines.sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0);
    return lines;
  }
  function detectBank(text) {
    const t = text.toLowerCase();
    if (/revolut/.test(t)) return "Revolut";
    if (/bank of cyprus|bankofcyprus|1bank/.test(t)) return "Bank of Cyprus";
    if (/binance/.test(t)) return "Binance";
    if (/\bn26\b/.test(t)) return "N26";
    if (/\bwise\b/.test(t)) return "Wise";
    if (/paypal/.test(t)) return "PayPal";
    if (/trade republic/.test(t)) return "Trade Republic";
    if (/hellenic bank/.test(t)) return "Hellenic Bank";
    if (/unzureichendes guthaben|anstehende zahlung|einzahlen bewegen|kontostand: |zahlungserinnerung/.test(t)) return "Revolut";
    return null;
  }
  function cleanMerchant(s) {
    let m = String(s).replace(/[|\\_“”"»«]/g, " ").replace(/\s+/g, " ").trim();
    m = m.replace(/^[^A-Za-zÄÖÜäöü0-9]+/, "").replace(/[^A-Za-zÄÖÜäöü0-9).&'!]+$/, "");
    m = m.replace(/\s+[A-Za-z|]$/, "").replace(/\s+[^\sA-Za-zÄÖÜäöü0-9]+$/, ""); // einzelne Störzeichen am Ende
    // GROSSBUCHSTABEN → Normal
    if (m.length > 3 && m === m.toUpperCase() && /[A-Z]{3}/.test(m)) m = m.toLowerCase().replace(/(^|[\s\-&./])([a-zäöü])/g, (x, a, b) => a + b.toUpperCase());
    return m.slice(0, 60);
  }

  /* ---------- Screenshots aus Banking-Apps ---------- */
  function parseScreenshot(raw, W, H, opt) {
    const today = dayOnly(opt && opt.today ? new Date(opt.today) : new Date());
    const colorOf = (opt && opt.colorOf) || (() => null);
    const lines = prepLines(raw, W);
    const medH = median(lines.map((l) => l.h)) || 40;
    const wordH = (w) => w.b.y1 - w.b.y0;
    const medWordH = median([].concat(...lines.map((l) => l.words.filter((w) => /[A-Za-zÄÖÜäöü]{3,}/.test(w.t)).map(wordH)))) || medH;
    const statusBar = 0.065 * H;
    const all = lines.map((l) => l.text).join("\n");
    const out = { bank: detectBank(all), balances: [], txs: [], scheduled: [], skipped: 0 };
    const used = new Set();

    // 1) Mitteilungen: Kopfzeile mit Zeitstempel rechts, darunter der Text
    const TS = /((?:(?:gestern|heute|yesterday|today|mo|di|mi|do|fr|sa|so|mon|tue|wed|thu|fri|sat|sun)\.?,?\s*)?\d{1,2}:\d{2}|jetzt|now|vor\s+\d+\s*(?:min|std)\.?)\s*$/i;
    const heads = [];
    lines.forEach((l, i) => { const m = l.text.match(TS); if (m && l.x1 > 0.7 * W && l.text.length - m[0].length >= 2) heads.push({ i, title: l.text.slice(0, m.index).trim(), stamp: m[1] }); });
    for (let h = 0; h < heads.length; h++) {
      const hd = heads[h];
      const end = h + 1 < heads.length ? heads[h + 1].i : lines.length;
      const bodyLines = [];
      for (let j = hd.i + 1; j < end && j <= hd.i + 4; j++) bodyLines.push(lines[j]);
      const body = bodyLines.map((l) => l.text).join(" ");
      const when = findDate(hd.stamp, today);
      const date = when.date || iso(today);
      let m, hit = false;
      if ((m = body.match(/(?:du hast|you spent|you've spent)\s+(€?\s?[\d.,]+\s?€?)\s*(?:bei\s+([^.]+?)\s+)?(?:ausgegeben)?/i))) {
        const a = parseAmountText(m[1]);
        if (a) { out.txs.push({ date, time: when.time, merchant: cleanMerchant(m[2] || hd.title), amount: a.value, cur: a.cur, kind: "expense", src: "Mitteilung" }); hit = true; }
      }
      if ((m = body.match(/(?:du hast|you(?:'ve)? received)\s+(€?\s?[\d.,]+\s?€?)\s+(?:von|from)\s+(.+?)\s*(?:erhalten|bekommen|$)/i))) {
        const a = parseAmountText(m[1]);
        if (a) { out.txs.push({ date, time: when.time, merchant: cleanMerchant(m[2] || hd.title), amount: a.value, cur: a.cur, kind: "income", src: "Mitteilung" }); hit = true; }
      }
      if ((m = body.match(/(?:([A-Z]{3})\s+)?(?:kontostand|balance)\s*:?\s*(€?\s?[\d.,]+\s?(?:€|EUR|USDT)?)/i))) {
        const a = parseAmountText(m[2]);
        if (a) { out.balances.push({ value: a.value, cur: m[1] && /USD/.test(m[1]) ? "USDT" : a.cur, date, time: when.time, src: "Mitteilung" }); hit = true; }
      }
      if ((m = body.match(/zahlung von\s+(€?\s?[\d.,]+\s?€?)\s+an\s+(.+?)\s+ist\s+für\s+(heute|morgen|übermorgen)\s+geplant/i)) || (m = body.match(/payment of\s+(€?\s?[\d.,]+\s?€?)\s+to\s+(.+?)\s+is\s+scheduled\s+for\s+(today|tomorrow)/i))) {
        const a = parseAmountText(m[1]);
        const off = /morgen|tomorrow/i.test(m[3]) ? (/über/i.test(m[3]) ? 2 : 1) : 0;
        if (a) { out.scheduled.push({ merchant: cleanMerchant(m[2]), amount: a.value, cur: a.cur, date: iso(addD(new Date(date + "T00:00:00"), off)) }); hit = true; }
      }
      if (hit) { used.add(hd.i); for (const l of bodyLines) used.add(lines.indexOf(l)); }
    }

    // 2) Listen: Tageskopf, Kontostand oben, Zeilen „Händler … Betrag“ mit Unterzeile (Zeit/Datum/Status)
    let ctxDate = null;
    for (let i = 0; i < lines.length; i++) {
      if (used.has(i)) continue;
      const l = lines[i];
      if ((l.y0 + l.y1) / 2 < statusBar || (l.y0 < 0.08 * H && /^\W*\d{1,2}:\d{2}\b/.test(l.text))) continue; // Statusleiste (Uhrzeit, Netz, Akku)
      const money = findMoney(l.text);
      const rest = money.length ? (l.text.slice(0, money[money.length - 1].index) + l.text.slice(money[money.length - 1].end)).trim() : l.text;
      const dt = findDate(rest, today);
      // Tageskopf („29. September -292,66 €“, „Heute“)
      if (l.x0 < 0.09 * W && dt.date && !dt.time && rest.replace(/[^A-Za-zÄÖÜäöü]/g, "").length <= 14 && /^(\d|heute|gestern|vorgestern|today|yesterday|mo|di|mi|do|fr|sa|so|mon|tue|wed|thu|fri|sat|sun)/i.test(rest)) {
        ctxDate = dt.date;
        continue;
      }
      // Großer Kontostand oben
      const nx0 = lines[i + 1];
      const w2 = nx0 && nx0.y0 - l.y1 < 2 * medH && !findMoney(nx0.text).length ? findDate(nx0.text, today) : { date: null, time: null };
      const big = Math.max(...l.words.map(wordH)) > 1.45 * medWordH;
      if (money.length === 1 && rest.replace(/[^A-Za-zÄÖÜäöü0-9]/g, "").length <= 2 && l.y0 < 0.45 * H && (big || (w2.date && w2.time))) {
        out.balances.push({ value: money[0].value, cur: money[0].cur, date: w2.date || iso(today), time: w2.time, src: "Kontostand", big: true });
        if (w2.date) { i++; ctxDate = w2.date; }
        continue;
      }
      if (!money.length) continue;
      const mny = money[money.length - 1];
      const tail = l.text.slice(mny.end).trim();
      const mWord = l.words.find((w) => l.text.indexOf(w.t) >= 0 && w.t.includes(mny.text.split(/\s/).pop()));
      const rightAligned = l.x1 > 0.72 * W && tail.replace(/[^A-Za-z0-9]/g, "").length <= 1;
      if (!rightAligned) continue;
      let title = l.text.slice(0, mny.index).trim();
      let sub = "", j = i + 1;
      // Betrag sitzt mittig neben Name + Zeit → Tesseract hängt ihn an die Zeit-Zeile („08:02 -11,99 €“): Name steht eine Zeile höher
      const startsMeta = /^\W*(\d{1,2}:\d{2}|heute|gestern|today|yesterday|\d{1,2}\.\s?[A-Za-zÄÖÜäöü]{3})/i.test(title);
      if (startsMeta || !/[A-Za-zÄÖÜäöü]{3,}/.test(title)) {
        const pv = lines[i - 1];
        if (!pv || used.has(i - 1) || l.y0 - pv.y1 > 1.2 * medH || findMoney(pv.text).length || !/[A-Za-zÄÖÜäöü]{3,}/.test(pv.text) || findDate(pv.text, today).date) continue;
        sub = " " + title;
        title = pv.text;
      }
      if (!/[A-Za-zÄÖÜäöü]{3,}/.test(title)) continue;
      // Unterzeile(n)
      while (j < lines.length && j <= i + 2 && lines[j].y0 - (j === i + 1 ? l.y1 : lines[j - 1].y1) < 1.3 * medH && !findMoney(lines[j].text).some((x) => lines[j].x1 > 0.72 * W)) {
        sub += " " + lines[j].text;
        j++;
      }
      const subDate = findDate(sub, today);
      const status = title + " " + sub;
      if (SCHEDULED.test(status)) { i = j - 1; continue; }
      if (DECLINED.test(status)) { out.skipped++; i = j - 1; continue; }
      let sign = mny.sign;
      if (!sign) {
        const c = colorOf(mWord ? mWord.b : { x0: l.x1 - 0.2 * W, x1: l.x1, y0: l.y0, y1: l.y1 });
        sign = c === "green" ? "+" : "-";
      }
      out.txs.push({
        date: subDate.date || ctxDate || iso(today), time: subDate.time, merchant: cleanMerchant(title), amount: mny.value, cur: mny.cur,
        kind: sign === "+" ? "income" : "expense", src: "Liste", dateGuessed: !subDate.date && !ctxDate,
      });
      i = j - 1;
    }
    return out;
  }

  /* ---------- Kassenzettel ---------- */
  const TOTAL_KW = [/zu\s*zahlen|zahlbetrag|endbetrag|amount\s*due|payable|πληρωτ/i, /\bsumme\b|gesamt(?:betrag|summe)?|\btotal\b|σ[υύ]νολο|συνολο/i, /kartenzahlung|ec-?karte|girocard|visa|mastercard|maestro|card\b|betrag/i];
  const NOT_TOTAL = /zwischensumme|sub-?total|netto|mwst|ust\b|vat|tax|steuer|rabatt|discount|gegeben|rückgeld|change|\bbar\b|cash|pfand|tip|trinkgeld/i;
  const AMT2 = /(?:^|[^\d])(\d{1,4}(?:[.,]\d{3})*[.,]\d{2})(?!\d)/g;
  function amountsIn(s) {
    const out = [];
    let m;
    AMT2.lastIndex = 0;
    while ((m = AMT2.exec(s))) {
      const raw = m[1];
      const last = Math.max(raw.lastIndexOf(","), raw.lastIndexOf("."));
      const v = parseFloat(raw.slice(0, last).replace(/[.,]/g, "") + "." + raw.slice(last + 1));
      if (isFinite(v)) out.push(v);
    }
    return out;
  }
  function parseReceipt(raw, W, H, opt) {
    const today = dayOnly(opt && opt.today ? new Date(opt.today) : new Date());
    const lines = (raw || []).map((l) => ({ text: String(l.text || "").replace(/\s+/g, " ").trim(), y0: (l.bbox || l.b).y0, y1: (l.bbox || l.b).y1 })).filter((l) => l.text).sort((a, b) => a.y0 - b.y0);
    const res = { merchant: "", date: null, total: null, totalFrom: "" };
    // Geschäft: erste sinnvolle Zeile oben
    for (const l of lines.slice(0, Math.max(3, Math.ceil(lines.length * 0.3)))) {
      const letters = l.text.replace(/[^A-Za-zÄÖÜäöüß]/g, "");
      if (letters.length < 3 || letters.length / l.text.length < 0.5) continue;
      if (/kassenbon|rechnung|receipt|beleg|quittung|tel\.?|fax|www\.|http|str\.|straße|strasse|ust|vat|uid|steuer|filiale|öffnungszeit|willkommen|welcome|danke/i.test(l.text)) continue;
      res.merchant = cleanMerchant(l.text);
      break;
    }
    for (const l of lines) { const d = findDate(l.text, today); if (d.date && /\d/.test(l.text)) { res.date = d.date; break; } }
    for (let p = 0; p < TOTAL_KW.length && res.total == null; p++) {
      for (let i = 0; i < lines.length; i++) {
        const l = lines[i];
        if (!TOTAL_KW[p].test(l.text) || NOT_TOTAL.test(l.text)) continue;
        let a = amountsIn(l.text);
        if (!a.length && lines[i + 1]) a = amountsIn(lines[i + 1].text);
        if (a.length) { res.total = a[a.length - 1]; res.totalFrom = l.text; break; }
      }
    }
    if (res.total == null) {
      let best = null;
      for (const l of lines) { if (NOT_TOTAL.test(l.text)) continue; for (const v of amountsIn(l.text)) if (v < 100000 && (best == null || v > best)) best = v; }
      if (best != null) { res.total = best; res.totalFrom = "größter Betrag"; }
    }
    return res;
  }

  /* ---------- BTC-Käufe (Kaufbestätigung, Sparplan-Liste) ---------- */
  // Menge: „0,00118 BTC“, „+0.00052 BTC“, „₿ 0,0012“, „118.000 sats“
  const NUM = "(\\d{1,3}(?:[.,' ]\\d{3})+(?:[.,]\\d+)?|\\d+(?:[.,]\\d+)?)";
  const COIN_RE = new RegExp("([+\\-−–]\\s?)?(?:₿\\s?)?" + NUM + "\\s?(btc|xbt|sats?|satoshis?|₿)(?![a-zäöü])(?!\\s?=)", "gi");
  const COIN_PRE_RE = new RegExp("([+\\-−–]\\s?)?₿\\s?" + NUM + "(?!\\s?(?:btc|xbt|sats?))", "gi");
  const RECEIVED = /\b(empfangen|received|eingang|eingegangen|deposit|einzahlung)\b/i;
  const BUY_PRICE = /(preis|kurs|price|rate|zum kurs|ausführungskurs|ausfuehrungskurs|pro\s?(?:btc|₿|bitcoin)|per\s?(?:btc|₿|bitcoin)|1\s?(?:btc|₿)\s?=|@)/i;
  const BUY_FEE = /(gebühr|gebuehr|fee|provision|spread|transaktionskosten|ordergebühr|netzwerk)/i;
  const BUY_TOTAL = /(gesamt|total|summe|bezahlt|gezahlt|ausgegeben|spent|you paid|du zahlst|du hast .*gezahlt|insgesamt|kaufbetrag|investiert|invested|abgebucht|belastet|sparrate|sparbetrag)/i;
  const BUY_TOTAL_WEAK = /(betrag|amount|kosten|wert|value)/i;
  const SELL_WORDS = /\b(verkauf|verkauft|verkaufen|sold|sell|auszahlung|withdrawal|withdraw|gesendet|sent|versendet)\b/i;
  const BUY_WORDS = /\b(kauf|kaufen|gekauft|kauforder|bought|buy|purchase|sparplan|recurring|dauerauftrag|dca)\b/i;
  function coinNum(str, unit) {
    let t = String(str).replace(/[\s']/g, "");
    if (/^sat/i.test(unit)) return parseInt(t.replace(/[.,]/g, ""), 10) / 1e8;
    const dot = t.lastIndexOf("."), com = t.lastIndexOf(",");
    if (dot >= 0 && com >= 0) { const dec = Math.max(dot, com); t = t.slice(0, dec).replace(/[.,]/g, "") + "." + t.slice(dec + 1); }
    else if ((t.match(/[.,]/g) || []).length > 1) t = t.replace(/[.,]/g, "");
    else t = t.replace(",", ".");
    return parseFloat(t);
  }
  /** OCR-Fehler in Zahlen glätten: „0, 0104231“ → „0,0104231“, „0.,01“ → „0,01“, O/l in Ziffern. */
  function normNums(s) {
    return String(s)
      .replace(/(\d)\s*([.,])\s*([.,])\s*(\d)/g, "$1$3$4")
      .replace(/(\d)([.,])\s+(\d)/g, "$1$2$3")
      .replace(/([+\-−–])\s?[A-Za-z]([.,]\d{4,}\s?(?:BTC|btc))/g, "$10$2")
      .replace(/([+\-−–]?)\b([0-9OoIl]+[.,][0-9OoIl]+)(\s?)(BTC|btc|USDT|EUR|€)/g, (m, sg, num, sp, u) => sg + num.replace(/[Oo]/g, "0").replace(/[Il]/g, "1") + sp + u)
      .replace(/([+\-−–]?)\b(\d[0-9Oo]*)(\s?)(USDT|EUR|€)/g, (m, sg, num, sp, u) => sg + num.replace(/[Oo]/g, "0") + sp + u);
  }
  function coinsIn(s) {
    s = normNums(s);
    const out = [];
    const push = (m, unit, i) => {
      const v = coinNum(m[2], unit);
      if (isFinite(v) && v > 0 && v < 1000) out.push({ value: Math.round(v * 1e8) / 1e8, neg: !!(m[1] && m[1].trim() !== "+"), plus: !!(m[1] && m[1].trim() === "+"), index: i });
    };
    let m;
    COIN_RE.lastIndex = 0;
    while ((m = COIN_RE.exec(s))) push(m, m[3], m.index);
    COIN_PRE_RE.lastIndex = 0;
    while ((m = COIN_PRE_RE.exec(s))) if (!out.some((o) => Math.abs(o.index - m.index) < 3)) push(m, "btc", m.index);
    return out;
  }
  /** Euro/USDT/US-Dollar-Beträge (Dollar zählt wie USDT). */
  function fiatIn(s) {
    const t = normNums(s).replace(/\$\s?(\d[\d.,]*)/g, "$1 USDT").replace(/(\d)\s?(?:US\$|USDC?|usd)(?![a-z])/gi, "$1 USDT").replace(/\b(\d+)\s+(\d{2})\s?(€|EUR|USDT)/g, "$1,$2 $3");
    return findMoney(t).filter((x) => x.cur !== "BTC").map((x) => ({ value: x.value, cur: x.cur, neg: x.sign === "-", plus: x.sign === "+" }));
  }
  function detectPlatform(text) {
    const t = text.toLowerCase();
    const L = [["exodus", "Exodus"], ["moonpay", "MoonPay"], ["ledger live", "Ledger Live"], ["relai", "Relai"], ["bitpanda", "Bitpanda"], ["coinbase", "Coinbase"], ["binance", "Binance"], ["kraken", "Kraken"], ["revolut", "Revolut"], ["pocket", "Pocket"], ["strike", "Strike"], ["bison", "Bison"], ["trade republic", "Trade Republic"], ["crypto.com", "Crypto.com"], ["bitvavo", "Bitvavo"], ["21bitcoin", "21bitcoin"], ["bitstack", "Bitstack"], ["swan", "Swan"], ["n26", "N26"], ["scalable", "Scalable"], ["bitget", "Bitget"], ["bybit", "Bybit"], ["okx", "OKX"]];
    for (const [k, v] of L) if (t.includes(k)) return v;
    return null;
  }
  /** Zeilen, die auf gleicher Höhe liegen (Bezeichnung links, Wert rechts), zu einer Reihe zusammenfassen. */
  function toRows(raw) {
    const ls = (raw || []).map((l) => { const b = l.bbox || l.b; return { text: String(l.text || "").replace(/\s+/g, " ").trim(), x0: b.x0, x1: b.x1, y0: b.y0, y1: b.y1, cy: (b.y0 + b.y1) / 2, h: b.y1 - b.y0 }; }).filter((l) => l.text);
    ls.sort((a, b) => a.cy - b.cy || a.x0 - b.x0);
    const rows = [];
    for (const l of ls) {
      const r = rows[rows.length - 1];
      if (r && Math.abs(l.cy - r.cy) < Math.min(l.h, r.h) * 0.55) { r.parts.push(l); r.y1 = Math.max(r.y1, l.y1); }
      else rows.push({ parts: [l], cy: l.cy, y0: l.y0, y1: l.y1, h: l.h });
    }
    for (const r of rows) { r.parts.sort((a, b) => a.x0 - b.x0); r.text = r.parts.map((p) => p.text).join("   "); r.h = r.y1 - r.y0; }
    for (const r of rows) {
      // Bereich der Beträge in der Reihe (für den Bildausschnitt zum Nachprüfen)
      const amt = r.parts.filter((p) => /\d/.test(p.text) && /btc|usdt|eur|€|\$|sats/i.test(p.text));
      const ps = amt.length ? amt : r.parts;
      r.ax0 = Math.min.apply(null, ps.map((p) => p.x0)); r.ax1 = Math.max.apply(null, ps.map((p) => p.x1 || p.x0 + 50));
    }
    return rows;
  }
  const plausible = (paid, qty) => qty > 0 && paid > 0 && paid / qty > 4000 && paid / qty < 1.5e6;
  /** Datum in einer Zeile – ein ausgeschriebenes Datum zählt vor „Heute“ (z. B. „3.12.2026 – Heute“). */
  function buyDate(text, today) {
    const d = findDate(String(text).replace(/\b(heute|gestern|vorgestern|today|yesterday|jetzt|now)\b/gi, " "), today);
    if (d.date) return d;
    const r = findDate(text, today);
    return { date: r.date, time: r.time || d.time };
  }
  function parseBuys(raw, W, H, opt) {
    const today = dayOnly(opt && opt.today ? new Date(opt.today) : new Date());
    const rows = toRows(raw);
    const all = rows.map((r) => r.text).join("\n");
    const res = { platform: detectPlatform(all), buys: [], skipped: 0, note: "", text: all.slice(0, 4000) };
    for (const r of rows) { r.coins = coinsIn(r.text); r.fiats = fiatIn(r.text); r.d = buyDate(r.text, today); }
    // Gibt es Beträge mit „+“? Dann zählen nur die (Kontostand, Tagesänderung usw. haben kein Vorzeichen).
    const anyPlus = rows.some((r) => r.coins.some((c) => c.plus));
    for (const r of rows) r.coins = r.coins.filter((c) => (anyPlus ? c.plus || c.neg : true));
    const coinRows = rows.filter((r) => r.coins.length);
    res.unread = rows.filter((r) => !r.coins.length && /\bBTC\b/i.test(r.text) && /\d/.test(r.text) && !/=/.test(r.text)).length;
    const boxOf = (rs) => ({ x0: Math.min.apply(null, rs.map((r) => r.ax0)), x1: Math.max.apply(null, rs.map((r) => r.ax1)), y0: Math.min.apply(null, rs.map((r) => r.y0)), y1: Math.max.apply(null, rs.map((r) => r.y1)) });
    const distinct = Array.from(new Set(coinRows.flatMap((r) => r.coins.map((c) => c.value.toFixed(8)))));
    const sellOnly = SELL_WORDS.test(all) && !BUY_WORDS.test(all.replace(/verkauf\w*/gi, ""));
    const firstDate = () => { for (const r of rows) if (r.d.date && /\d/.test(r.text)) return r.d; return { date: null, time: null }; };
    const payOf = (f) => !f.plus; // „+€500“ beim Empfang ist der heutige Wert, kein Kaufpreis
    if (!distinct.length) return res;
    if (distinct.length === 1 && coinRows.length === 1) {
      // Einzelne Kaufbestätigung: Menge, Kurs, Gebühr, Gesamtbetrag
      if (sellOnly || coinRows[0].coins.every((c) => c.neg)) { res.skipped = 1; res.note = "Verkauf"; return res; }
      const qty = +distinct[0];
      let price = null, fee = 0, total = null, weak = null;
      for (const r of rows) {
        const fs = r.fiats.filter(payOf);
        if (!fs.length) continue;
        const f = fs[fs.length - 1];
        if (BUY_FEE.test(r.text)) fee += f.value;
        else if (BUY_PRICE.test(r.text) && f.value > 1000) price = price || f;
        else if (BUY_TOTAL.test(r.text)) { if (!total || f.value > total.value) total = f; }
        else if (BUY_TOTAL_WEAK.test(r.text) && !weak) weak = f;
      }
      if (!total && weak && plausible(weak.value, qty)) total = weak;
      if (!total) {
        // größter Betrag, der als Gesamtpreis für diese Menge passt
        const cands = rows.flatMap((r) => (BUY_FEE.test(r.text) ? [] : r.fiats.filter(payOf))).filter((f) => plausible(f.value, qty));
        if (price) total = cands.find((f) => Math.abs(f.value - qty * price.value) / f.value < 0.05) || null;
        if (!total && cands.length) total = cands.reduce((a, b) => (b.value > a.value ? b : a));
      }
      let paid = total ? total.value : price ? qty * price.value + fee : null;
      const quote = total ? total.cur : price ? price.cur : "EUR";
      if (paid != null && !plausible(paid, qty)) paid = null;
      const d = rows.find((r) => /datum|date|zeit|time|ausgeführt|executed|am\s/i.test(r.text) && r.d.date) || null;
      const dd = d ? d.d : firstDate();
      res.buys.push({ qty, paid: paid != null ? Math.round(paid * 100) / 100 : null, quote, price: price ? price.value : paid != null ? paid / qty : null, fee: fee || 0, date: dd.date || iso(today), time: dd.time || coinRows[0].d.time, dateGuessed: !dd.date, received: paid == null && RECEIVED.test(all),
        box: boxOf(rows.filter((r) => r === coinRows[0] || (total && r.fiats.some((f) => f.value === total.value)))), cbox: boxOf([coinRows[0]]) });
      return res;
    }
    // Liste (Swap-Verlauf, Sparplan, „Letzte Aktionen“): jede Reihe mit Menge ist ein Eintrag.
    // Zum Eintrag gehören die Reihen direkt darüber/darunter (Uhrzeit, Betrag), Tages-Überschriften setzen das Datum.
    const isHeader = (r) => !r.coins.length && !r.fiats.length && r.d.date && !r.d.time && r.text.replace(/[^A-Za-zÄÖÜäöü]/g, "").length < 14;
    const coinIdx = rows.map((r, i) => (r.coins.length ? i : -1)).filter((i) => i >= 0);
    const owner = new Map(); // Reihe ohne Menge → nächstgelegener Eintrag
    rows.forEach((x, j) => {
      if (x.coins.length || isHeader(x)) return;
      let best = -1, bd = Infinity;
      for (const i of coinIdx) { const dist = Math.abs(rows[i].cy - x.cy); if (dist < bd) { bd = dist; best = i; } }
      if (best >= 0 && bd < Math.max(rows[best].h, x.h) * 2.6) owner.set(j, best);
    });
    let header = { date: null, time: null };
    rows.forEach((r, i) => {
      if (isHeader(r)) { header = r.d; return; }
      if (!r.coins.length) return;
      const c = r.coins[0];
      const block = [r].concat(rows.filter((x, j) => owner.get(j) === i));
      const text = block.map((x) => x.text).join("  ");
      if (c.neg || (SELL_WORDS.test(text) && !BUY_WORDS.test(text.replace(/verkauf\w*/gi, "")))) { res.skipped++; return; }
      let f = null, time = null, date = null;
      // Beim Empfang steht neben der Menge nur der heutige Wert – als Kaufpreis zählt dann nur ein abgebuchter Betrag (mit Minus)
      const recv = RECEIVED.test(text);
      for (const x of block) {
        if (!f) f = x.fiats.find((y) => payOf(y) && (!recv || y.neg) && plausible(y.value, c.value)) || null;
        if (!time && x.d.time) time = x.d.time;
        if (!date && x.d.date) date = x.d.date;
      }
      date = date || header.date;
      res.buys.push({ qty: c.value, paid: f ? Math.round(f.value * 100) / 100 : null, quote: f ? f.cur : "EUR", price: f ? f.value / c.value : null, fee: 0, date: date || iso(today), time, dateGuessed: !date, received: !f && (RECEIVED.test(text) || block.some((x) => x.fiats.some((y) => y.plus))), box: boxOf(block.filter((x) => x.coins.length || x.fiats.length)), cbox: boxOf([r]) });
    });
    return res;
  }

  /* ---------- Kategorie raten ---------- */
  const CATS = [
    ["Abos & Software", /netflix|spotify|\bmax\b|hbo|disney|apple\.com|icloud|itunes|app store|google (one|play|storage)|youtube|prime video|amazon prime|chatgpt|openai|anthropic|claude|adobe|microsoft|dazn|sky\b|audible|canva|notion|dropbox/i],
    ["Lebensmittel", /lidl|aldi|rewe|edeka|alphamega|sklavenitis|carrefour|supermar|papantoniou|metro|kaufland|netto|penny|spar\b|billa|bäcker|baker|grocery|market/i],
    ["Restaurant & Café", /restaurant|caf[eé]|coffee|starbucks|costa|mcdonald|burger|kfc|pizz|wolt|foody|bolt food|uber ?eats|lieferando|taverna|taverne|bar &|kebab|sushi|bistro/i],
    ["Transport", /uber|bolt|taxi|tank|petrolina|\beko\b|esso|shell|\bbp\b|total ?energies|parking|parken|bus|metro ticket|lime|bird/i],
    ["Handy & Internet", /cyta|epic|primetel|vodafone|telekom|\bo2\b|cabletel|mobile/i],
    ["Reisen", /ryanair|wizz|easyjet|aegean|lufthansa|booking\.com|airbnb|hotel|flug|airline|expedia/i],
    ["Gesundheit & Sport", /apotheke|pharmac|gym|fitness|arzt|doctor|clinic|klinik/i],
    ["Shopping", /amazon|zara|h&m|ikea|jumbo|nike|adidas|zalando|shein|temu|aliexpress|mediamarkt|public\b|stephanis/i],
  ];
  function guessCategory(merchant, kind) {
    if (kind === "income") {
      if (/gehalt|lohn|salary|payroll/i.test(merchant || "")) return "Gehalt";
      if (/zinsen|interest|staking|earn/i.test(merchant || "")) return "Zinsen & Staking";
      if (/erstattung|refund|rückzahlung/i.test(merchant || "")) return "Erstattung";
      return "";
    }
    for (const [c, re] of CATS) if (re.test(merchant || "")) return c;
    return "";
  }

  return { parseScreenshot, parseReceipt, parseBuys, findMoney, findDate, guessCategory, detectBank };
})();
if (typeof module !== "undefined" && module.exports) module.exports = SCANPARSE;
