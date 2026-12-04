/* ======================================================================
   Positionen & Gewinn pro Coin (BTC, USDT).
   Ein Coin-Konto kann mehrere Positionen haben – jeder Kauf eine eigene, mit
   eigenem Einkaufspreis und eigenem Gewinn/Verlust; das Konto zeigt zusätzlich
   die Summe. Sammlung `positions`:
     { accountId, qty, paid, quote (USDT|EUR), date, note, txId?, createdAt }
   txId = Buchung, die den Kauf aufs Konto gebracht hat (Umbuchung vom Zahlkonto
   oder Kontostand-Korrektur). Ist sie verknüpft, kommen Menge/Betrag/Datum aus
   der Buchung – Bearbeiten wirkt so an beiden Stellen.
   Kommt weniger auf dem Konto an, als die Positionen enthalten (Verkauf,
   Ausgabe), werden die ältesten zuerst abgebaut (FIFO).
   Altlast 1.4.0: ein Einkaufspreis pro Coin in meta/cost → wird beim Start
   einmalig in Positionen umgewandelt (migrateCost).
   ====================================================================== */
const COINS = ["BTC", "USDT"];
const coinQuotes = (c) => (c === "BTC" ? ["USDT", "EUR"] : ["EUR"]);
const quoteUnit = (q) => (q === "EUR" ? "€" : q);
const coinEps = (c) => (c === "BTC" ? 5e-9 : 5e-7);
const coinDec = (c) => (c === "BTC" ? 8 : 6);
/** Preis mit Einheit, große Preise ohne Nachkommastellen. */
function fmtPx(v, q) {
  if (v == null || !isFinite(v)) return "–";
  return (Math.abs(v) >= 1000 ? nf(0, 0).format(v) : fmtRate(v)) + " " + quoteUnit(q);
}
/** Betrag v von Währung from nach to – mit dem Tageskurs des Buchungstags, falls gespeichert. */
function convertAt(v, from, to, date) {
  if (from === to) return v;
  const s = date ? S.data.snaps.get(date) : null;
  const r = (c) => (c === "EUR" ? 1 : s && s.rates && s.rates[c] > 0 ? s.rates[c] : null);
  if (r(from) != null && r(to) != null) return (v * r(from)) / r(to);
  return convert(v, from, to);
}

/* ---------- Positionen berechnen ---------- */
/** Aktuelle Werte einer Position (aus der verknüpften Buchung, falls vorhanden). null = zählt nicht. */
function posValues(p) {
  if (!p) return null;
  if (p.txId) {
    const t = S.data.tx.get(p.txId);
    if (!t) return null;
    if (t.kind === "transfer") {
      const from = S.data.accounts.get(t.accountId);
      if (!from) return null;
      return { accountId: t.toAccountId, qty: Math.abs(t.toAmount), paid: Math.abs(t.amount), quote: from.currency, date: t.date, payId: from.id };
    }
    if (t.kind === "adjust") return { accountId: t.accountId, qty: t.amount, paid: p.paid, quote: p.quote, date: t.date, payId: "" };
    return null;
  }
  return { accountId: p.accountId, qty: p.qty, paid: p.paid, quote: p.quote, date: p.date, payId: "" };
}
let posMemo = { v: -1, r: -1, byAcc: new Map() };
function accountPositions(accId) {
  if (posMemo.v !== DATA_V || posMemo.r !== RATES_V) posMemo = { v: DATA_V, r: RATES_V, byAcc: new Map() };
  if (!posMemo.byAcc.has(accId)) posMemo.byAcc.set(accId, computeAccountPositions(S.data.accounts.get(accId)));
  return posMemo.byAcc.get(accId);
}
/** Summe mehrerer Teile {qty, cost, quote} in einer gemeinsamen Währung (alle gleich → diese, sonst Euro). */
function sumParts(c, parts) {
  const qs = new Set(parts.map((x) => x.quote));
  const quote = qs.size === 1 ? Array.from(qs)[0] : qs.size ? "EUR" : coinQuotes(c)[0];
  let qty = 0, cost = 0, ok = true;
  for (const x of parts) {
    qty += x.qty;
    const v = convert(x.cost, x.quote, quote);
    if (v == null) ok = false; else cost += v;
  }
  const out = { quote, qty, cost, avg: qty > 0 && ok ? cost / qty : null, price: convert(1, c, quote) };
  if (out.avg > 0 && out.price != null) {
    out.pct = out.price / out.avg - 1;
    out.value = out.price * qty;
    out.pl = out.value - cost;
    out.plEUR = toEUR(out.pl, quote);
  }
  return out;
}
function computeAccountPositions(a) {
  if (!a || !COINS.includes(a.currency)) return null;
  const c = a.currency;
  const list = [];
  for (const p of S.data.positions.values()) {
    const v = posValues(p);
    if (!v || v.accountId !== a.id || !(v.qty > 0) || !(v.paid >= 0) || !coinQuotes(c).includes(v.quote)) continue;
    list.push(Object.assign({ id: p.id, note: p.note || "", txId: p.txId || null, createdAt: p.createdAt || 0, demo: !!p.demo }, v));
  }
  list.sort((x, y) => (x.date || "").localeCompare(y.date || "") || x.createdAt - y.createdAt);
  const bal = balanceOf(a.id);
  const inPos = list.reduce((s, p) => s + p.qty, 0);
  let deficit = inPos - bal > coinEps(c) ? inPos - bal : 0; // Rundungsreste ignorieren
  list.forEach((p, i) => {
    p.n = i + 1;
    const used = Math.min(p.qty, deficit);
    deficit -= used;
    p.open = p.qty - used < coinEps(c) ? 0 : p.qty - used;
    p.sold = p.qty - p.open < coinEps(c) ? 0 : p.qty - p.open;
    p.avg = p.paid / p.qty;
    p.cost = p.avg * p.open;
    p.price = convert(1, c, p.quote);
    if (p.price != null && p.avg > 0) {
      p.pct = p.price / p.avg - 1;
      p.pl = (p.price - p.avg) * p.open;
    }
  });
  const free = bal - inPos;
  const total = sumParts(c, list.filter((p) => p.open > 0).map((p) => ({ qty: p.open, cost: p.cost, quote: p.quote })));
  return { c, bal, list, open: list.filter((p) => p.open > 0), free: free > coinEps(c) ? free : 0, total };
}
/** Alle Konten eines Coins zusammen (die im Gesamtvermögen zählen). */
function coinPL(c) {
  const accs = accountsList(false).filter((a) => a.currency === c && a.includeInTotal !== false);
  let n = 0, free = 0;
  const parts = [];
  for (const a of accs) {
    const ap = accountPositions(a.id);
    if (!ap) continue;
    n += ap.open.length;
    free += ap.free;
    if (ap.total.qty > 0) parts.push(ap.total);
  }
  return Object.assign(sumParts(c, parts), { c, accs, n, free, held: derive().byCur[c].native });
}

/* ---------- Bausteine fürs Anzeigen ---------- */
function plClass(v) { return v == null ? "" : v >= 0 ? "pos" : "neg"; }
function posTitle(p) { return "Position " + p.n + (p.note ? " · " + esc(p.note) : ""); }
function coinStat(l, v, sub, cl) {
  // Zahl groß, Einheit klein darunter – passt auch auf schmale iPhones
  const i = v.lastIndexOf(" ");
  const num = i > 0 ? v.slice(0, i) : v, unit = i > 0 ? v.slice(i + 1) : "";
  return '<div class="coin-stat"><span class="s">' + l + '</span><span class="v' + (cl ? " " + cl : "") + '">' + num + (unit ? ' <span class="u">' + unit + "</span>" : "") + "</span>" + (sub ? '<span class="sub">' + sub + "</span>" : "") + "</div>";
}
function coinStatsHtml(t) {
  return '<div class="coin-stats">' +
    coinStat("Ø Kaufpreis", fmtPx(t.avg, t.quote)) +
    coinStat("Kurs jetzt", fmtPx(t.price, t.quote)) +
    coinStat(t.pl != null && t.pl < 0 ? "Verlust" : "Gewinn", t.pl == null ? "–" : fmtAmt(t.pl, t.quote, { sign: true }), t.quote !== "EUR" && t.plEUR != null ? "≈ " + fmtEUR(t.plEUR, { sign: true }) : "", plClass(t.pl)) +
    "</div>";
}
function pctBadge(pct) {
  if (pct == null) return '<div class="coin-pct faint">Kurs fehlt</div>';
  return '<div class="coin-pct ' + plClass(pct) + '">' + icon(pct >= 0 ? "up" : "down", "sm") + fmtPct(pct * 100, { sign: true }) + "</div>";
}

/* ---------- Übersicht: Gewinn & Verlust ---------- */
function coinsPanelHtml() {
  const d = derive();
  const coins = COINS.filter((c) => d.byCur[c].native > 0);
  if (!coins.length) return "";
  return '<section class="panel o3 coins-panel"><div class="panel-h"><div><h2>Gewinn & Verlust</h2><div class="sub">Deine Coins gegen deinen Ø-Kaufpreis</div></div></div>' +
    '<div class="coins">' + coins.map(coinCardHtml).join("") + "</div></section>";
}
function coinCardHtml(c) {
  const p = coinPL(c);
  const head = (right) => '<div class="coin-h">' + avatarHtml(c) + '<div class="coin-n"><div class="t">' + CUR[c].name + '</div><div class="sub">' + fmtAmt(p.held, c) + "</div></div>" + right + "</div>";
  if (!p.n) {
    if (c !== "BTC") return '<div class="coin coin-mini">' + head('<button class="btn btn-sm" type="button" data-act="pos-new" data-cur="' + c + '" aria-label="Einkaufspreis ' + CUR[c].name + ' eintragen">' + icon("plus", "sm") + "Einkaufspreis</button>") + "</div>";
    return '<div class="coin coin-empty">' + head("") +
      "<p>Für wie viel hast du deine " + fmtAmt(p.held, c) + " gekauft? Trag es als Position ein – dann siehst du deinen Ø-Kaufpreis und wie viel du im Plus oder Minus bist.</p>" +
      '<button class="btn btn-primary btn-sm" type="button" data-act="pos-new" data-cur="' + c + '">' + icon("plus", "sm") + "Einkaufspreis eintragen</button></div>";
  }
  const bits = [p.n + (p.n === 1 ? " Position" : " Positionen")];
  if (p.accs.length > 1) bits.push(p.accs.length + " Konten");
  if (p.free > 0) bits.push(fmtAmt(p.free, c) + " ohne Einkaufspreis");
  return '<div class="coin clickable" role="button" tabindex="0" data-act="pos-coin" data-cur="' + c + '" aria-label="Positionen ' + CUR[c].name + ' ansehen">' + head(pctBadge(p.pct)) +
    coinStatsHtml(p) + '<div class="coin-note">' + icon("layers", "sm") + "<span>" + bits.join(" · ") + "</span>" + icon("right", "sm") + "</div></div>";
}
/** Kurze Zeile für die Konten-Seite (Gruppe BTC/USDT, alle Konten zusammen). */
function coinLineHtml(c) {
  const p = coinPL(c);
  if (!(p.held > 0)) return "";
  if (!p.n) return '<button class="coin-line" type="button" data-act="pos-new" data-cur="' + c + '">' + icon("plus", "sm") + "<span>Einkaufspreis eintragen – für Ø-Kaufpreis und Gewinn</span></button>";
  return '<button class="coin-line" type="button" data-act="pos-coin" data-cur="' + c + '"><span>' + (p.accs.length > 1 ? "Alle Konten: " : "") + "Ø Kaufpreis " + fmtPx(p.avg, p.quote) +
    (p.pct != null ? ' · <b class="' + plClass(p.pct) + '">' + fmtPct(p.pct * 100, { sign: true }) + "</b> (" + fmtAmt(p.pl, p.quote, { sign: true }) + ")" : "") + "</span>" + icon("right", "sm") + "</button>";
}
/** Konten-Seite, Gruppe Bitcoin: Käufe aus Bildern übernehmen. */
function buyScanLineHtml() {
  if (!btcAccounts().length) return "";
  return '<button class="coin-line" type="button" data-act="buy-scan">' + icon("image", "sm") + "<span>Kauf-Bild einfügen – Käufe werden geprüft und als Position angelegt</span>" + icon("right", "sm") + "</button>";
}
/** Kurzinfo in der Kontozeile: „2 Positionen · +3,1 %“. */
function accPosSub(a) {
  const ap = accountPositions(a.id);
  if (!ap || !ap.open.length) return "";
  return " · " + ap.open.length + (ap.open.length === 1 ? " Position" : " Positionen") + (ap.total.pct != null ? ' <b class="' + plClass(ap.total.pct) + '">' + fmtPct(ap.total.pct * 100, { sign: true }) + "</b>" : "");
}

/* ---------- Konto-Detail: Positionen ---------- */
function positionsSectionHtml(accId) {
  const ap = accountPositions(accId);
  if (!ap) return "";
  const c = ap.c;
  const imgBtn = c === "BTC" ? '<button class="btn btn-sm" type="button" data-act="buy-scan" data-acc="' + esc(accId) + '">' + icon("image", "sm") + "Kauf-Bild</button>" : "";
  const addBtn = '<button class="btn btn-sm" type="button" data-act="pos-new" data-acc="' + esc(accId) + '" data-back="1">' + icon("plus", "sm") + "Position</button>";
  let h = '<div class="sec-title pos-sec"><span>Positionen</span><span class="pos-sec-b">' + imgBtn + (ap.list.length ? addBtn : "") + "</span></div>";
  if (!ap.list.length) {
    return h + '<div class="coin coin-empty"><p>Jeder Kauf eine eigene Position: mit eigenem Einkaufspreis und eigenem Gewinn – und das Konto zeigt die Summe. ' +
      (ap.free > 0 ? "Fang mit den " + fmtAmt(ap.free, c) + " an, die schon auf dem Konto sind." : "") + "</p>" +
      '<div class="pos-empty-b"><button class="btn btn-primary btn-sm" type="button" data-act="pos-new" data-acc="' + esc(accId) + '" data-back="1">' + icon("plus", "sm") + (ap.free > 0 ? "Einkaufspreis eintragen" : "Erste Position") + "</button>" +
      (c === "BTC" ? '<button class="btn btn-sm" type="button" data-act="buy-scan" data-acc="' + esc(accId) + '">' + icon("image", "sm") + "Aus Kauf-Bild</button>" : "") + "</div></div>";
  }
  const t = ap.total;
  if (t.qty > 0) {
    h += '<div class="coin pos-total"><div class="coin-h"><span class="glyph">' + icon("layers") + '</span><div class="coin-n"><div class="t">Konto gesamt</div><div class="sub">' + fmtAmt(t.qty, c) + " in " + ap.open.length + (ap.open.length === 1 ? " Position" : " Positionen") + "</div></div>" + pctBadge(t.pct) + "</div>" + coinStatsHtml(t) + "</div>";
  }
  const row = (p) => {
    const closed = !(p.open > 0);
    return '<div class="row with-av pos-row clickable' + (closed ? " closed" : "") + '" data-act="pos-edit" data-id="' + esc(p.id) + '" role="button" tabindex="0"><span class="glyph pos-n">' + p.n + "</span>" +
      '<div><div class="t">' + posTitle(p) + (p.demo ? '<span class="tag">Beispiel</span>' : "") + (closed ? '<span class="tag">verkauft</span>' : "") + "</div>" +
      '<div class="sub">' + fmtDate(p.date, true) + " · " + fmtAmt(p.qty, c) + " zu " + fmtPx(p.avg, p.quote) + (p.sold > 0 && !closed ? " · davon " + fmtAmt(p.sold, c) + " verkauft" : "") + "</div></div>" +
      '<div class="amt">' + (p.pct != null ? '<div class="' + plClass(p.pct) + '">' + fmtPct(p.pct * 100, { sign: true }) + "</div>" : "<div>–</div>") +
      (!closed && p.pl != null ? '<div class="sub ' + plClass(p.pl) + '">' + fmtAmt(p.pl, p.quote, { sign: true }) + "</div>" : "") + "</div></div>";
  };
  h += '<div class="rows pos-rows">' + ap.open.map(row).join("") +
    (ap.free > 0 ? '<div class="row with-av pos-free"><span class="glyph">' + icon("info") + '</span><div><div class="t">' + fmtAmt(ap.free, c) + ' ohne Position</div><div class="sub">Kein Einkaufspreis – zählt nicht im Gewinn</div></div>' +
      '<div class="amt"><button class="btn btn-sm" type="button" data-act="pos-new" data-acc="' + esc(accId) + '" data-mode="have" data-back="1">Eintragen</button></div></div>' : "") +
    ap.list.filter((p) => !(p.open > 0)).map(row).join("") + "</div>";
  return h;
}

/* ---------- Position anlegen / bearbeiten ---------- */
function openCoinAccountPicker(c) {
  const accs = accountsList(false).filter((a) => a.currency === c);
  if (!accs.length) { toast("Leg zuerst ein " + CUR[c].name + "-Konto an."); return; }
  if (accs.length === 1) { openPositionForm({ acc: accs[0].id }); return; }
  openModal({
    title: "Welches Konto?",
    body: '<p class="muted" style="margin:0">Zu welchem ' + CUR[c].name + "-Konto gehört die Position?</p><div class=\"rows\">" + accs.map((a) =>
      '<div class="row with-av clickable" data-act="pos-new" data-acc="' + esc(a.id) + '" role="button" tabindex="0">' + avatarHtml(c) + '<div><div class="t">' + esc(a.name) + '</div><div class="sub">' + fmtAmt(balanceOf(a.id), c) + "</div></div>" + icon("right", "sm") + "</div>").join("") + "</div>",
    foot: '<button class="btn" type="button" data-act="close-modal">Abbrechen</button>',
  });
}
function openPositionForm(o = {}) {
  const pos = o.id ? S.data.positions.get(o.id) : null;
  const pv = pos ? posValues(pos) : null;
  if (pos && !pv) { toast("Diese Position gehört zu einer gelöschten Buchung.", { err: true }); return; }
  const accId = pv ? pv.accountId : o.acc;
  const a = S.data.accounts.get(accId);
  if (!a || !COINS.includes(a.currency)) return;
  const c = a.currency;
  const ap = accountPositions(accId);
  const free = ap ? ap.free : 0;
  const isNew = !pos;
  const mode0 = pos ? (pos.txId ? "buy" : "have") : o.mode || (free > 0 ? "have" : "buy");
  const quotes = coinQuotes(c);
  const payAccs = accountsList(false).filter((x) => quotes.includes(x.currency) || (pv && x.id === pv.payId));
  const app = S.data.meta.get("app") || {};
  const pay0 = pv ? pv.payId : app.lastPosPay && payAccs.some((x) => x.id === app.lastPosPay) ? app.lastPosPay : "";
  const q0 = pv ? pv.quote : pay0 ? S.data.accounts.get(pay0).currency : quotes[0];
  const qtyFmt = (v) => fmtNum(v, 0, coinDec(c)).replace(/\./g, "");
  const qty0 = pv ? qtyFmt(pv.qty) : mode0 === "have" && free > 0 ? qtyFmt(free) : "";
  const paid0 = pv ? fmtNum(pv.paid, 2, 2) : "";
  const n = pos && ap ? (ap.list.find((x) => x.id === pos.id) || {}).n : ap ? ap.list.length + 1 : 1;
  const body =
    (isNew ? segHtml("pos-mode", [["buy", "Neu gekauft"], ["have", "Schon auf dem Konto"]], mode0) + '<p class="hint" id="pos-mode-hint" style="margin:-4px 0 0"></p>'
      : '<div class="preview">' + (pos.txId ? icon("swap", "sm") + " Mit der Kauf-Buchung verknüpft – Änderungen gelten auch dort." : "Bestand, der schon auf dem Konto war.") + "</div>") +
    '<div class="grid2">' + fieldHtml("Menge", amountInput("pos-qty", qty0, c, 'placeholder="0,00"' + (isNew && !qty0 ? " autofocus" : ""))) +
    fieldHtml("Kaufdatum", '<input class="input" type="date" id="pos-date" value="' + esc(pv ? pv.date : isoDate()) + '">') + "</div>" +
    segHtml("pos-pm", [["total", "Gesamt bezahlt"], ["price", "Preis pro 1 " + c]], "total") +
    fieldHtml('<span id="pos-paid-lbl">Dafür bezahlt (insgesamt)</span>', amountInput("pos-paid", paid0, q0, 'placeholder="0,00"' + (isNew && qty0 ? " autofocus" : ""))) +
    '<div id="pos-pay-wrap">' + fieldHtml("Bezahlt von", '<select class="select" id="pos-pay"><option value="">Nicht aus Kassensturz – nur ' + c + " dazubuchen</option>" +
      payAccs.map((x) => '<option value="' + esc(x.id) + '"' + (x.id === pay0 ? " selected" : "") + ">" + esc(x.name) + " · " + x.currency + "</option>").join("") + "</select>") + "</div>" +
    (quotes.length > 1 ? '<div class="field" id="pos-q-wrap"><span class="lbl">Bezahlt in</span>' + segHtml("pos-q", quotes.map((q) => [q, q === "EUR" ? "Euro" : q]), q0) + "</div>" : '<input type="hidden" id="seg-pos-q" value="' + q0 + '">') +
    fieldHtml("Notiz <span class=\"faint\">(optional)</span>", '<input class="input" id="pos-note" maxlength="40" value="' + esc(pos ? pos.note || "" : "") + '" placeholder="z. B. Nachkauf im Dip">') +
    '<div class="preview cost-prev" id="pos-prev">–</div>';
  openModal({
    title: (isNew ? "Neue Position" : "Position " + n) + " · " + esc(a.name),
    body,
    foot: (pos ? '<button class="btn btn-ghost btn-danger spacer" type="button" data-act="pos-delete" data-id="' + esc(pos.id) + '">' + icon("trash", "sm") + "Löschen</button>" : "") +
      '<button class="btn" type="button" data-act="' + (o.back ? "account-detail" : "close-modal") + '"' + (o.back ? ' data-id="' + esc(accId) + '"' : "") + ">Abbrechen</button>" +
      '<button class="btn btn-primary" type="submit" id="pos-save">Speichern</button>',
    onMount: (f) => {
      let pm = "total";
      const upd = (changed) => {
        const mode = isNew ? val(f, "seg-pos-mode") : mode0;
        const payId = mode === "buy" ? val(f, "pos-pay") : "";
        const pay = payId ? S.data.accounts.get(payId) : null;
        const q = pay ? pay.currency : val(f, "seg-pos-q");
        f.querySelector("#pos-pay-wrap").hidden = mode !== "buy";
        const qw = f.querySelector("#pos-q-wrap");
        if (qw) qw.hidden = !!pay;
        const qty = parseNum(val(f, "pos-qty"), c);
        // „Schon auf dem Konto“: Menge mit dem freien Bestand vorschlagen
        if (changed === "pos-mode" && mode === "have" && free > 0 && !(qty > 0)) f.querySelector("#pos-qty").value = qtyFmt(free);
        const qty2 = parseNum(val(f, "pos-qty"), c);
        const inp = f.querySelector("#pos-paid");
        const v = parseNum(inp.value, q);
        const m = val(f, "seg-pos-pm");
        if (changed === "pos-pm" && m !== pm && isFinite(v) && v > 0 && qty2 > 0) inp.value = fmtNum(m === "price" ? v / qty2 : v * qty2, 2, 2).replace(/\./g, "");
        pm = m;
        f.querySelector("#pos-paid-lbl").textContent = m === "price" ? "Preis pro 1 " + c : "Dafür bezahlt (insgesamt)";
        f.querySelector("[data-suffix-for=pos-paid]").textContent = quoteUnit(q);
        const hint = f.querySelector("#pos-mode-hint");
        if (hint) hint.textContent = mode === "buy"
          ? "Erhöht den Kontostand von „" + a.name + "“ um die Menge" + (pay ? " und bucht den Betrag von „" + pay.name + "“ ab." : ".")
          : free > 0 ? "Für " + c + ", die schon auf dem Konto sind – ohne Position: " + fmtAmt(free, c) + "." : "Auf dem Konto ist gerade kein " + c + " ohne Position.";
        const x = parseNum(inp.value, q);
        const pvEl = f.querySelector("#pos-prev");
        if (!(qty2 > 0) || !(isFinite(x) && x > 0)) { pvEl.innerHTML = "Trag Menge und Betrag ein – dann rechne ich Kaufpreis und Gewinn dieser Position aus."; return; }
        const avg = m === "price" ? x : x / qty2;
        const price = convert(1, c, q);
        const pct = price != null ? price / avg - 1 : null;
        pvEl.innerHTML = "Kaufpreis <b>" + fmtPx(avg, q) + "</b>" + (price != null ? " · jetzt " + fmtPx(price, q) + ' → <b class="' + plClass(pct) + '">' + fmtPct(pct * 100, { sign: true }) + "</b> (" + fmtAmt((price - avg) * qty2, q, { sign: true }) + ")" : " · aktueller Kurs fehlt");
      };
      bindSegs(f, (nm) => upd(nm));
      for (const id of ["pos-qty", "pos-paid"]) f.querySelector("#" + id).addEventListener("input", () => upd(id));
      f.querySelector("#pos-pay").addEventListener("change", () => upd("pos-pay"));
      upd("init");
    },
    onSubmit: (f) => guarded(f.querySelector("#pos-save"), async () => {
      const mode = isNew ? val(f, "seg-pos-mode") : mode0;
      const payId = mode === "buy" ? val(f, "pos-pay") : "";
      const pay = payId ? S.data.accounts.get(payId) : null;
      const q = pay ? pay.currency : val(f, "seg-pos-q");
      const qty = parseNum(val(f, "pos-qty"), c);
      if (!(isFinite(qty) && qty > 0)) { toast("Gib eine Menge größer als 0 ein.", { err: true }); f.querySelector("#pos-qty").focus(); return; }
      const x = parseNum(val(f, "pos-paid"), q);
      if (!(isFinite(x) && x > 0)) { toast("Gib ein, wie viel du bezahlt hast.", { err: true }); f.querySelector("#pos-paid").focus(); return; }
      const paid = val(f, "seg-pos-pm") === "price" ? x * qty : x;
      const date = validISO(val(f, "pos-date")) ? val(f, "pos-date") : isoDate();
      const note = val(f, "pos-note");
      if (mode === "have") {
        const allowed = free + (pos ? pv.qty : 0);
        if (qty > allowed + coinEps(c)) {
          toast(allowed > 0 ? "Auf dem Konto sind nur " + fmtAmt(allowed, c) + " ohne Position. Dazugekauft? Dann wähl „Neu gekauft“." : "Alles auf dem Konto steckt schon in Positionen. Dazugekauft? Dann wähl „Neu gekauft“.", { err: true });
          return;
        }
      }
      const pid = pos ? pos.id : newId("pos");
      const ops = positionOps({ pid, pos, accId, c, mode, payId, qty, paid, quote: q, date, note });
      if (isNew && mode === "buy") ops.push(["meta", "app", "update", { lastPosPay: payId }]);
      await dbBatch(ops);
      toast(isNew ? "Position " + n + " gespeichert" : "Position gespeichert");
      if (o.back) openAccountDetail(accId); else closeModal();
    }),
  });
}
/** Speicher-Schritte für eine Position – bei „Neu gekauft“ (mode buy) samt Kauf-Buchung:
    Umbuchung vom Zahlkonto (payId) oder Kontostand-Korrektur. paid ist in der Währung des Zahlkontos bzw. in quote. */
function positionOps(o) {
  const c = o.c;
  const pay = o.payId ? S.data.accounts.get(o.payId) : null;
  const doc = Object.assign(o.pos ? stripId(o.pos) : {}, {
    accountId: o.accId, qty: round(o.qty, coinDec(c)), paid: round(o.paid, 6), quote: pay ? pay.currency : o.quote, date: o.date, note: o.note || "",
    createdAt: o.pos ? o.pos.createdAt || Date.now() : Date.now(), updatedAt: Date.now(),
  }, o.extra || {});
  const ops = [];
  if (o.mode === "buy") {
    const old = o.pos && o.pos.txId ? S.data.tx.get(o.pos.txId) : null;
    const tid = old ? old.id : newId("tx");
    const base = old ? stripId(old) : { createdAt: Date.now() };
    delete base.toAccountId; delete base.toAmount; delete base.category;
    const e = pay ? toEUR(o.paid, pay.currency) : toEUR(o.qty, c);
    const tx = Object.assign(base, pay
      ? { kind: "transfer", accountId: pay.id, amount: round(o.paid, 6), toAccountId: o.accId, toAmount: round(o.qty, coinDec(c)) }
      : { kind: "adjust", accountId: o.accId, amount: round(o.qty, coinDec(c)) },
      { date: o.date, note: o.note || c + "-Kauf", eur: e == null ? null : round(e, 2), posId: o.pid, updatedAt: Date.now() });
    if (o.time) tx.time = o.time;
    ops.push(["tx", tid, "set", tx]);
    doc.txId = tid;
  } else if (!o.linkTx) delete doc.txId;
  if (o.linkTx) { doc.txId = o.linkTx; ops.push(["tx", o.linkTx, "update", { posId: o.pid }]); }
  ops.push(["positions", o.pid, "set", doc]);
  return ops;
}
async function posDelete(id) {
  const p = S.data.positions.get(id);
  if (!p) return;
  const v = posValues(p);
  const t = p.txId ? S.data.tx.get(p.txId) : null;
  const ops = [["positions", id, "delete"]];
  if (t) ops.push(["tx", t.id, "delete"]);
  const undo = [["positions", id, "set", stripId(p)]];
  if (t) undo.push(["tx", t.id, "set", stripId(t)]);
  await dbBatch(ops);
  toast(t ? "Position und Kauf-Buchung gelöscht" : "Position gelöscht", { action: "Rückgängig", onAction: () => guarded(null, () => dbBatch(undo)) });
  if (v && S.data.accounts.get(v.accountId)) openAccountDetail(v.accountId); else closeModal();
}
/** Klick auf Coin-Karte/-Zeile: ein Konto → dessen Positionen, mehrere → Konten-Seite. */
function openCoinPositions(c) {
  const accs = accountsList(false).filter((a) => a.currency === c && a.includeInTotal !== false);
  if (accs.length === 1) openAccountDetail(accs[0].id);
  else location.hash = "#konten";
}
/** Neue Umbuchung Euro/USDT → Coin-Konto gleich als Position führen? (Buchungsformular) */
function txPositionAllowed(fromId, toId) {
  const a = S.data.accounts.get(fromId), b = S.data.accounts.get(toId);
  return !!(a && b && COINS.includes(b.currency) && coinQuotes(b.currency).includes(a.currency));
}
function txPositionOp(txId, doc) {
  const from = S.data.accounts.get(doc.accountId);
  return ["positions", newId("pos"), "set", { accountId: doc.toAccountId, qty: doc.toAmount, paid: doc.amount, quote: from.currency, date: doc.date, note: doc.note || "", txId, createdAt: Date.now() }];
}

/* ---------- Umzug aus 1.4.0: ein Einkaufspreis pro Coin → Positionen ---------- */
function legacyCoinBasis(c) {
  const doc = (S.data.meta.get("cost") || {})[c];
  if (!doc || !(doc.qty > 0) || !(doc.paid >= 0) || !doc.quote) return null;
  let qty = doc.qty, paid = doc.paid;
  const trades = [];
  for (const t of S.data.tx.values()) {
    if (t.kind !== "transfer" || !((t.createdAt || 0) > (doc.at || 0))) continue;
    const a = S.data.accounts.get(t.accountId), b = S.data.accounts.get(t.toAccountId);
    if (!a || !b) continue;
    if (b.currency === c && a.currency !== c) trades.push({ t, buy: true, q: Math.abs(t.toAmount), v: Math.abs(t.amount), vc: a.currency });
    else if (a.currency === c && b.currency !== c) trades.push({ t, buy: false, q: Math.abs(t.amount) });
  }
  trades.sort((x, y) => (x.t.date || "").localeCompare(y.t.date || "") || (x.t.createdAt || 0) - (y.t.createdAt || 0));
  for (const tr of trades) {
    if (!(tr.q > 0)) continue;
    if (tr.buy) {
      const v = convertAt(tr.v, tr.vc, doc.quote, tr.t.date);
      if (v != null) { qty += tr.q; paid += v; }
    } else {
      const avg = qty > 0 ? paid / qty : 0;
      const sold = Math.min(tr.q, qty);
      paid -= avg * sold; qty -= sold;
      if (qty <= 1e-12) { qty = 0; paid = 0; }
    }
  }
  return qty > 0 ? { quote: doc.quote, avg: paid / qty } : null;
}
async function migrateCost() {
  const doc = S.data.meta.get("cost");
  if (!doc || doc.migratedAt) return;
  const ops = [];
  for (const c of COINS) {
    const b = legacyCoinBasis(c);
    if (!b) continue;
    for (const a of accountsList(false)) {
      if (a.currency !== c || a.includeInTotal === false) continue;
      const bal = balanceOf(a.id);
      const has = Array.from(S.data.positions.values()).some((p) => (posValues(p) || {}).accountId === a.id);
      if (!(bal > 0) || has) continue;
      ops.push(["positions", newId("pos"), "set", { accountId: a.id, qty: round(bal, coinDec(c)), paid: round(b.avg * bal, 6), quote: b.quote, date: isoDate(), note: "Übernommen", createdAt: Date.now() }]);
    }
  }
  ops.push(["meta", "cost", "update", { migratedAt: Date.now() }]);
  await dbBatch(ops);
}

/* ---------- BTC-Käufe aus Bildern (Kaufbestätigung, Sparplan-Liste) ---------- */
let BUY_ACC = null; // Konto, aus dem „Kauf-Bild“ geöffnet wurde
function btcAccounts() { return accountsList(false).filter((a) => a.currency === "BTC"); }
function openBuyScanSheet(accId) {
  const accs = btcAccounts();
  if (!accs.length) { toast("Leg zuerst ein Bitcoin-Konto an.", { action: "Konto anlegen", onAction: () => openAccountForm() }); return; }
  BUY_ACC = accId && S.data.accounts.get(accId) ? accId : null;
  const canPaste = !!(navigator.clipboard && navigator.clipboard.read);
  const onPaste = (e) => {
    const files = Array.from((e.clipboardData && e.clipboardData.files) || []).filter((f) => /^image\//.test(f.type));
    if (files.length) { e.preventDefault(); scanBuys(files); }
  };
  document.addEventListener("paste", onPaste);
  openModal({
    title: "Kauf-Bild einlesen",
    body: '<p style="margin:0">Screenshot oder Foto von einem BTC-Kauf – z. B. die Bestätigung deines Sparplans oder eine Liste mit mehreren Käufen.</p>' +
      '<div class="buy-steps"><div>' + icon("image", "sm") + "<span>Ich lese Menge, Betrag und Datum aus</span></div><div>" + icon("check", "sm") + "<span>prüfe, ob es die Position schon gibt</span></div><div>" + icon("layers", "sm") + "<span>und lege sie als Position an – du bestätigst vorher</span></div></div>" +
      '<div class="buy-pick"><button class="btn btn-primary" type="button" data-act="buy-pick">' + icon("image", "sm") + "Bilder auswählen</button>" +
      (canPaste ? '<button class="btn" type="button" data-act="buy-paste">' + icon("copy", "sm") + "Kopiertes Bild einfügen</button>" : "") + "</div>" +
      '<p class="faint" style="margin:0;font-size:12.5px">' + icon("lock", "sm") + " Die Texterkennung läuft auf deinem Gerät – das Bild verlässt es nicht. Mehrere Bilder auf einmal gehen auch.</p>",
    onClose: () => document.removeEventListener("paste", onPaste),
  });
}
function pickBuyImages() { const i = $("#scan-buy"); if (!i) return; i.value = ""; i.click(); }
async function pasteBuyImage() {
  try {
    const items = await navigator.clipboard.read();
    const files = [];
    for (const it of items) {
      const type = it.types.find((t) => /^image\//.test(t));
      if (type) { const b = await it.getType(type); files.push(new File([b], "eingefuegt." + (type.split("/")[1] || "png"), { type })); }
    }
    if (!files.length) { toast("In der Zwischenablage ist kein Bild. Kopier zuerst das Bild (lange drücken → Kopieren).", { err: true }); return; }
    scanBuys(files);
  } catch (e) {
    toast("Einfügen ging nicht – wähl das Bild lieber über „Bilder auswählen“.", { err: true });
    console.warn(e);
  }
}
const buyKey = (b) => (b.dateGuessed ? "?" : b.date) + "|" + Math.round(b.qty * 1e8) + "|" + Math.round((b.paid || 0) * 100) + "|" + b.quote;
const sameQty = (a, b) => Math.abs(a - b) <= Math.max(2e-8, b * 0.005);
/** Gibt es diesen Kauf schon? exact = schon aus einem Bild übernommen, pos = gleiche Position, tx = Buchung ohne Position (nur zuordnen). */
function buyDup(b, accId, usedTx) {
  for (const p of S.data.positions.values()) {
    if (p.importKey !== b.key) continue;
    const v = posValues(p);
    if (v) return { kind: "exact", accId: v.accountId, p: Object.assign({ id: p.id }, v) };
  }
  for (const a of btcAccounts()) {
    const ap = accountPositions(a.id);
    if (!ap) continue;
    for (const p of ap.list) {
      if (!sameQty(p.qty, b.qty)) continue;
      const paidQ = b.paid != null ? convert(p.paid, p.quote, b.quote) : null;
      const samePaid = paidQ != null && Math.abs(paidQ - b.paid) <= Math.max(0.5, b.paid * 0.02);
      if (Math.abs(daysBetween(p.date, b.date)) <= 3 || samePaid) return { kind: "pos", accId: a.id, p };
    }
  }
  if (accId) {
    for (const t of S.data.tx.values()) {
      if (usedTx && usedTx.has(t.id)) continue;
      if (t.posId && S.data.positions.has(t.posId)) continue;
      let q = null;
      if (t.kind === "transfer" && t.toAccountId === accId) q = Math.abs(t.toAmount);
      else if ((t.kind === "adjust" || t.kind === "income") && t.accountId === accId && t.amount > 0) q = Math.abs(t.amount);
      if (q != null && sameQty(q, b.qty) && Math.abs(daysBetween(t.date, b.date)) <= 3) return { kind: "tx", t };
    }
  }
  return null;
}
function buyDupNote(i, d, checked) {
  if (d.kind === "tx") return '<span class="scan-dupx">' + icon("swap", "sm") + "Buchung vom " + fmtDate(d.t.date, true) + " gefunden – wird nur als Position zugeordnet, Kontostand bleibt</span>";
  const p = d.p;
  const where = d.accId ? " in „" + esc((S.data.accounts.get(d.accId) || {}).name || "") + "“" : "";
  const what = d.kind === "exact" ? "Schon übernommen" : "Gleiche Position schon da";
  return '<span class="scan-dupq">' + icon("alert", "sm") + "<span>" + what + where + ": " + (p.n ? "Position " + p.n + " · " : "") + fmtDate(p.date, true) + " · " + fmtAmt(p.qty, "BTC") + " zu " + fmtPx(p.paid / p.qty, p.quote) + "</span></span>" +
    '<span class="seg scan-dupa" role="group" aria-label="Doppelt oder neu?"><button type="button" data-dupans="dup" data-i="' + i + '" aria-pressed="' + !checked + '">Doppelt</button>' +
    '<button type="button" data-dupans="ok" data-i="' + i + '" aria-pressed="' + checked + '">Neuer Kauf</button></span>';
}
function openBuyReview(r) {
  const accs = btcAccounts();
  const app = S.data.meta.get("app") || {};
  // Konto: woher geöffnet › Name im Bild (z. B. „NanoS“) › zuletzt benutzt › erstes
  const txt = String(r.text || "").toLowerCase();
  const byName = accs.find((a) => String(a.name).toLowerCase().split(/[^a-z0-9äöüß]+/).some((w) => w.length >= 4 && w !== "bitcoin" && txt.includes(w)));
  let accId = BUY_ACC || (byName ? byName.id : app.buyScanAcc && accs.some((a) => a.id === app.buyScanAcc) ? app.buyScanAcc : accs[0].id);
  const buys = r.buys.map((b) => Object.assign({}, b, { key: buyKey(b) }));
  const quotes = coinQuotes("BTC");
  const payAccs = accountsList(false).filter((x) => quotes.includes(x.currency));
  const pay0 = app.lastPosPay && payAccs.some((x) => x.id === app.lastPosPay) ? app.lastPosPay : "";
  let dups = [];
  const calcDups = () => {
    const used = new Set();
    dups = buys.map((b) => {
      const d = buyDup(b, accId, used);
      if (d && d.kind === "tx") {
        used.add(d.t.id);
        // Betrag fehlt im Bild, steht aber in der gefundenen Umbuchung
        const from = d.t.kind === "transfer" ? S.data.accounts.get(d.t.accountId) : null;
        if (b.paid == null && from && quotes.includes(from.currency)) { b.paid = Math.abs(d.t.amount); b.quote = from.currency; b.fromTx = true; }
      }
      return d;
    });
  };
  calcDups();
  const qFmt = (v) => fmtNum(v, 0, 8).replace(/\./g, "");
  const rowHtml = (b, i) => {
    const d = dups[i];
    const on = (!d || d.kind === "tx") && b.paid != null || (!d && !b.received && b.paid == null);
    return '<div class="scan-row buy-row' + (d && d.kind !== "tx" ? " dup ask" : "") + (on ? "" : " off") + '" data-i="' + i + '">' +
      '<input type="checkbox" class="scan-ck" id="by-ck-' + i + '"' + (on ? " checked" : "") + ' aria-label="Übernehmen">' +
      (b.crop ? '<img class="buy-crop" src="' + b.crop + '" alt="Ausschnitt aus deinem Bild">' : "") +
      '<label class="buy-f scan-m"><input class="scan-in" id="by-q-' + i + '" inputmode="decimal" value="' + esc(qFmt(b.qty)) + '" aria-label="Menge BTC"><span>BTC</span></label>' +
      '<label class="buy-f scan-a"><input class="scan-in" id="by-p-' + i + '" inputmode="decimal" value="' + (b.paid != null ? esc(fmtNum(b.paid, 2, 2)) : "") + '" placeholder="Betrag" aria-label="Bezahlt">' +
      (quotes.length > 1 ? '<button type="button" class="buy-q" data-qi="' + i + '" title="Währung wechseln">' + quoteUnit(b.quote) + "</button>" : "<span>" + quoteUnit(b.quote) + "</span>") + "</label>" +
      '<input class="scan-in scan-d" type="date" id="by-d-' + i + '" value="' + esc(b.date) + '" aria-label="Kaufdatum">' +
      '<span class="scan-c buy-px" id="by-x-' + i + '"></span>' +
      '<div class="scan-note" id="by-n-' + i + '"></div></div>';
  };
  const body =
    '<p class="muted" style="margin:0;font-size:13.5px">' + (r.platform ? "<b>" + esc(r.platform) + "</b> erkannt · " : "") + buys.length + (buys.length === 1 ? " Kauf" : " Käufe") +
    (r.skipped ? " · " + r.skipped + (r.skipped === 1 ? " Verkauf/Auszahlung" : " Verkäufe/Auszahlungen") + " übersprungen" : "") + ". Prüf kurz Menge, Betrag und Datum.</p>" +
    (accs.length > 1 ? fieldHtml("Bitcoin-Konto", '<select class="select" id="by-acc">' + accs.map((a) => '<option value="' + esc(a.id) + '"' + (a.id === accId ? " selected" : "") + ">" + esc(a.name) + "</option>").join("") + "</select>") : '<input type="hidden" id="by-acc" value="' + esc(accId) + '">') +
    '<div class="field"><span class="lbl">Neue Käufe</span>' + segHtml("by-mode", [["buy", "BTC dazubuchen"], ["have", "Schon im Kontostand"]], "buy") + '<span class="hint" id="by-mode-hint"></span></div>' +
    '<div id="by-pay-wrap">' + fieldHtml("Bezahlt von", '<select class="select" id="by-pay"><option value="">Nicht aus Kassensturz</option>' + payAccs.map((x) => '<option value="' + esc(x.id) + '"' + (x.id === pay0 ? " selected" : "") + ">" + esc(x.name) + " · " + x.currency + "</option>").join("") + "</select>") + "</div>" +
    '<div class="sec-title">Käufe</div><div class="scan-list">' + buys.map(rowHtml).join("") + "</div>";
  let modeTouched = false;
  openModal({
    title: "BTC-Käufe übernehmen",
    wide: true,
    body,
    foot: '<button class="btn" type="button" data-act="close-modal">Abbrechen</button><button class="btn btn-primary" type="submit" id="by-save">Übernehmen</button>',
    onMount: (f) => {
      let lastAcc = accId;
      const upd = (e) => {
        accId = val(f, "by-acc");
        if (accId !== lastAcc) {
          lastAcc = accId; calcDups();
          buys.forEach((b, i) => {
            const d = dups[i];
            f.querySelector("#by-ck-" + i).checked = (!d || d.kind === "tx") && b.paid != null || (!d && !b.received && b.paid == null);
            if (b.fromTx && !val(f, "by-p-" + i)) f.querySelector("#by-p-" + i).value = fmtNum(b.paid, 2, 2);
          });
        }
        const ap = accountPositions(accId);
        const free = ap ? ap.free : 0;
        // Wie viel kommt neu dazu (ohne Doppelte und ohne Käufe, die schon als Buchung da sind)?
        let need = 0;
        buys.forEach((b, i) => { if (f.querySelector("#by-ck-" + i).checked && !(dups[i] && dups[i].kind === "tx")) need += parseNum(val(f, "by-q-" + i), "BTC") || 0; });
        if (!modeTouched) {
          const m = need > 0 && free >= need - 1e-8 ? "have" : "buy";
          for (const x of $$('[data-seg="by-mode"] [data-seg-val]', f)) x.setAttribute("aria-pressed", String(x.dataset.segVal === m));
          f.querySelector("#seg-by-mode").value = m;
        }
        const mode = val(f, "seg-by-mode");
        f.querySelector("#by-pay-wrap").hidden = mode !== "buy";
        f.querySelector("#by-mode-hint").textContent = mode === "buy"
          ? "Erhöht den Kontostand um die gekauften BTC" + (val(f, "by-pay") ? " und bucht den Betrag vom Zahlkonto ab." : ".")
          : "Die BTC sind schon im Kontostand (z. B. per Kontostand aktualisieren) – es wird nur die Position angelegt. Ohne Position gerade: " + fmtAmt(free, "BTC") + ".";
        let n = 0;
        buys.forEach((b, i) => {
          const row = f.querySelector('.buy-row[data-i="' + i + '"]');
          const ck = f.querySelector("#by-ck-" + i);
          if (ck.checked) n++;
          row.classList.toggle("off", !ck.checked);
          row.classList.toggle("dup", !!dups[i] && dups[i].kind !== "tx");
          row.classList.toggle("ask", !!dups[i] && dups[i].kind !== "tx");
          const note = f.querySelector("#by-n-" + i);
          const html = dups[i] ? buyDupNote(i, dups[i], ck.checked)
            : b.received && b.paid == null ? '<span class="scan-dupx">' + icon("info", "sm") + "Empfangen – im Bild steht kein Kaufpreis. Trag den Betrag ein, wenn es ein Kauf war.</span>"
            : b.dateGuessed ? '<span class="scan-dupx">' + icon("info", "sm") + "Kein Datum erkannt – bitte prüfen</span>" : b.time ? esc(b.time) + " Uhr" : "";
          if (note.innerHTML !== html) note.innerHTML = html;
          const q = parseNum(val(f, "by-q-" + i), "BTC"), p = parseNum(val(f, "by-p-" + i), b.quote);
          const price = q > 0 && p > 0 ? p / q : null;
          const now = convert(1, "BTC", b.quote);
          const dv = price ? buyPriceDev(price, b.quote, val(f, "by-d-" + i) || b.date) : null;
          const odd = dv && Math.abs(dv.dev) > dv.limit;
          row.classList.toggle("odd", !!odd);
          f.querySelector("#by-x-" + i).innerHTML = price
            ? (odd ? '<span class="warn-t">' + icon("alert", "sm") + "Kurs damals ca. " + fmtPx(dv.market, b.quote) + " – Zahlen prüfen</span>" : "zu " + fmtPx(price, b.quote) + (now ? ' · <b class="' + plClass(now / price - 1) + '">' + fmtPct((now / price - 1) * 100, { sign: true }) + "</b>" : ""))
            : '<span class="neg">Betrag fehlt</span>';
        });
        const sb = f.querySelector("#by-save");
        sb.textContent = n ? n + (n === 1 ? " Position übernehmen" : " Positionen übernehmen") : "Übernehmen";
        sb.disabled = !n;
      };
      f.addEventListener("change", upd);
      f.addEventListener("input", (e) => { if (/^by-[qp]-/.test(e.target.id || "")) upd(e); });
      f.addEventListener("click", (e) => {
        const b = e.target.closest("[data-dupans]");
        if (b) { f.querySelector("#by-ck-" + b.dataset.i).checked = b.dataset.dupans === "ok"; upd(); return; }
        const qb = e.target.closest("[data-qi]");
        if (qb) {
          e.preventDefault();
          const x = buys[+qb.dataset.qi];
          x.quote = quotes[(quotes.indexOf(x.quote) + 1) % quotes.length];
          qb.textContent = quoteUnit(x.quote);
          upd();
          return;
        }
      });
      bindSegs(f, (name) => { if (name === "by-mode") modeTouched = true; upd(); });
      upd();
    },
    onSubmit: (f) => guarded(f.querySelector("#by-save"), async () => {
      const mode = val(f, "seg-by-mode");
      const payId = mode === "buy" ? val(f, "by-pay") : "";
      const pay = payId ? S.data.accounts.get(payId) : null;
      const ops = [];
      let n = 0, haveQty = 0;
      for (let i = 0; i < buys.length; i++) {
        if (!f.querySelector("#by-ck-" + i).checked) continue;
        const b = buys[i];
        const qty = parseNum(val(f, "by-q-" + i), "BTC");
        const paidIn = parseNum(val(f, "by-p-" + i), b.quote);
        if (!(qty > 0)) { toast("Bei Kauf " + (i + 1) + " fehlt die Menge.", { err: true }); f.querySelector("#by-q-" + i).focus(); return; }
        if (!(paidIn > 0)) { toast("Bei Kauf " + (i + 1) + " fehlt der Betrag.", { err: true }); f.querySelector("#by-p-" + i).focus(); return; }
        const date = validISO(val(f, "by-d-" + i)) ? val(f, "by-d-" + i) : b.date;
        const d = dups[i];
        const link = d && d.kind === "tx" ? d.t.id : null;
        const m = link ? "have" : mode;
        // Betrag in die Währung des Zahlkontos umrechnen (Tageskurs des Kaufs)
        const paid = m === "buy" && pay && pay.currency !== b.quote ? convertAt(paidIn, b.quote, pay.currency, date) : paidIn;
        if (paid == null) { toast("Für die Umrechnung fehlt ein Kurs.", { err: true }); return; }
        if (m === "have" && !link) haveQty += qty;
        const note = (r.platform ? r.platform + "-Kauf" : "BTC-Kauf") + (b.time ? " " + b.time : "");
        ops.push(...positionOps({ pid: newId("pos"), accId, c: "BTC", mode: m, payId: m === "buy" ? payId : "", qty, paid, quote: b.quote, date, time: b.time, note, linkTx: link, extra: { importKey: b.key, source: "image", time: b.time || undefined } }));
        n++;
      }
      if (haveQty > 0) {
        const ap = accountPositions(accId);
        if (haveQty > (ap ? ap.free : 0) + 1e-8) { toast("Auf dem Konto sind nur " + fmtAmt(ap ? ap.free : 0, "BTC") + " ohne Position. Wähl „BTC dazubuchen“, wenn die Käufe noch nicht im Kontostand sind.", { err: true }); return; }
      }
      const usedQ = buys.filter((b, i) => f.querySelector("#by-ck-" + i).checked).map((b) => b.quote);
      ops.push(["meta", "app", "update", { buyScanAcc: accId, lastPosPay: mode === "buy" ? payId : app.lastPosPay || "", lastBuyQuote: usedQ[0] || app.lastBuyQuote || "USDT" }]);
      await dbBatch(ops);
      toast(n === 1 ? "Position übernommen" : n + " Positionen übernommen");
      openAccountDetail(accId);
    }),
  });
}
