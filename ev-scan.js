// Lecture des captures (texte OCR) et calcul par mois. Utilise par ev-conso.html (et les tests Node).
(function (root) {
  const EN = ["january","february","march","april","may","june","july","august","september","october","november","december"];
  const FR = ["janvier","février","mars","avril","mai","juin","juillet","août","septembre","octobre","novembre","décembre"];
  const p2 = (n) => String(n).padStart(2, "0");
  const stamp = (y, m, d, h, mi) => `${y}-${p2(m)}-${p2(d)}T${p2(h)}:${p2(mi)}`;
  // nombre a decimales fixes : retrouve la virgule que l'OCR a perdue ("225" -> 22,5)
  const fixed = (s, dec) => { const d = String(s).replace(/[^\d]/g, ""); return d.length > dec ? Number(d) / 10 ** dec : null; };
  const clean = (s) => String(s || "").replace(/H[oô]tel F[il]\b/, "Hôtel F1").replace(/\s*[>›]\s*$/, "").replace(/\s+[S5]$/, "").trim();

  function parse(text) {
    const L = String(text).split("\n").map((s) => s.trim()).filter(Boolean);
    const all = L.join("\n"), rows = [], totals = {};
    if (/Historique des chargements/i.test(all)) {
      const y = (all.match(new RegExp(`(?:${FR.join("|")})\\s+(20\\d\\d)`, "i")) || [])[1];
      L.forEach((l, i) => {
        const a = l.match(new RegExp(`(\\d{1,2})\\s+(${FR.join("|")})\\s+([\\d .,]+)\\s*€`, "i"));
        if (!a || !y) return;
        const k = (L[i + 1] || "").match(/^(.*?)\s+([\d.,]+)\s*k[Ww]h/), t = (L[i + 2] || "").match(/(\d{1,2}):(\d{2})/);
        if (k && t) rows.push({ src: "lidl", d: stamp(y, FR.indexOf(a[2].toLowerCase()) + 1, a[1], t[1], t[2]), kwh: fixed(k[2], 2), eur: fixed(a[3], 2), place: "Lidl " + k[1], pub: true });
      });
    } else if (/Atlante/i.test(all) && /Total Volume|Total Costs incl/i.test(all)) {
      const y = (all.match(new RegExp(`(?:${EN.join("|")})\\s+(20\\d\\d)`, "i")) || [])[1];
      L.forEach((l, i) => {
        const a = l.match(/^(\d{2})\/(\d{2})\s+(\d{1,2}):(\d{2})\s*-\s*\d{1,2}:\d{2}\s+~?\s*[€£]+\s?([\d.,]+)/);
        if (!a || !y) return;
        const k = (L[i + 1] || "").match(/([\d.,]+)\s*k[Ww]h|Invalid/);
        if (k) rows.push({ src: "atlante", d: stamp(y, a[2], a[1], a[3], a[4]), kwh: k[1] ? fixed(k[1], 2) : 0, eur: fixed(a[5], 2), place: "Atlante", pub: true });
      });
    } else if (/\d{2}\/\d{2}\/20\d\d,/.test(all)) {
      L.forEach((l, i) => {
        const a = l.match(/(\d{2})\/(\d{2})\/(20\d\d),\s*(\d{1,2}):(\d{2})\s+[€£]+\s?([\d.,]+)/);
        if (!a) return;
        const k = (L[i + 1] || "").match(/^\D{0,3}([\d.,]+)\s*k[Ww]h/);
        if (k) rows.push({ src: "electra", d: stamp(a[3], a[2], a[1], a[4], a[5]), kwh: fixed(k[1], 1), eur: fixed(a[6], 2), place: "Electra " + clean(L[i + 2]), pub: true });
      });
    } else {
      const head = all.match(/\b(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)\s+(20\d\d)/);
      if (!head) return { rows, totals };
      const y = head[2], hm = EN.findIndex((m) => m.startsWith(head[1].toLowerCase())) + 1, month = y + "-" + p2(hm);
      const e = all.match(/Energy charged\s+([\d.,]+)\s*kWh/i);
      if (e) totals[month] = Number(e[1].replace(",", "."));
      const o = all.match(/others\s+([\d.,]+)\s*kWh/i);
      if (/Charging statistics/i.test(all) && o) totals[month] = Number(o[1].replace(",", ".")) + Number(((all.match(/Home\s+([\d.,]+)\s*kWh/i) || [])[1] || "0").replace(",", "."));
      const re = new RegExp(`^(${EN.join("|")})\\s+(\\d{1,2}),\\s*(\\d{1,2}):(\\d{2})\\s+(<)?\\s*(\\d+)\\s*k[Ww]h`, "i");
      L.forEach((l, i) => {
        const a = l.match(re); if (!a) return;
        const next = L[i + 1] || "";
        if (!/EUR/i.test(next)) return;
        const place = next.replace(/\s*[·•:\-.,]?\s*(~|--|—|–|-)\s*[\d.,]*\s*EUR.*$/i, "").trim();
        const pub = /^(HPC|DC|AC)\b/i.test(place) || /^Public\b/i.test(L[i + 2] || "");
        rows.push({ src: "bmw", d: stamp(y, EN.indexOf(a[1].toLowerCase()) + 1, a[2], a[3], a[4]), kwh: a[5] ? 0.5 : Number(a[6]), eur: null, place, pub });
      });
    }
    return { rows, totals };
  }

  const validTime = (d) => Number(d.slice(11, 13)) < 24 && Number(d.slice(14, 16)) < 60;
  const plausible = (r) => r.kwh !== null && r.kwh >= 0 && r.kwh <= 120 && (r.src === "bmw" || (r.eur !== null && r.eur >= 0 && r.eur < 150 && (r.kwh < 2 || (r.eur / r.kwh > 0.1 && r.eur / r.kwh < 1.2))));
  // deux lectures de la meme image : on garde ce qui est plausible, on signale les desaccords
  function combine(a, b) {
    const rows = a.rows.map((r) => ({ ...r })), used = new Set();
    for (const r of b.rows) {
      let i = rows.findIndex((x, n) => !used.has(n) && x.src === r.src && x.d === r.d);
      if (i < 0) i = rows.findIndex((x, n) => !used.has(n) && x.src === r.src && x.d.slice(0, 13) === r.d.slice(0, 13) && (!validTime(x.d) || !validTime(r.d)));
      if (i < 0) { rows.push({ ...r }); used.add(rows.length - 1); continue; }
      used.add(i); const x = rows[i];
      if (!validTime(x.d) && validTime(r.d)) x.d = r.d;
      if (!plausible(x) && plausible(r)) { x.kwh = r.kwh; x.eur = r.eur; }
      else if (plausible(x) && plausible(r) && (x.kwh !== r.kwh || x.eur !== r.eur)) x.doubt = "les deux lectures diffèrent";
    }
    for (const x of rows) if (!validTime(x.d) || !plausible(x)) x.doubt = "valeur illisible ou incohérente";
    return { rows, totals: { ...b.totals, ...a.totals } };
  }

  const minutes = (d) => Date.parse(d + ":00Z") / 60000;
  // Regroupe les sources (une recharge vue deux fois ne compte qu'une fois) et applique les regles de prix
  function months(charges, from = "2026-06") {
    const list = Object.entries(charges || {}).map(([id, c]) => ({ id, ...c })).filter((c) => c.d.slice(0, 7) >= from).sort((a, b) => a.d.localeCompare(b.d));
    const bmw = list.filter((c) => c.src === "bmw"), used = new Set(), events = [];
    for (const c of list.filter((x) => x.src !== "bmw")) {
      let best = null;
      for (const b of bmw) {
        const gap = Math.abs(minutes(b.d) - minutes(c.d));
        if (!used.has(b.id) && gap <= 20 && Math.abs(b.kwh - c.kwh) <= Math.max(1.5, c.kwh * 0.12) && (!best || gap < best.gap)) best = { b, gap };
      }
      if (best) used.add(best.b.id);
      events.push({ ...c, ids: best ? [c.id, best.b.id] : [c.id], man: c.man ?? (best ? best.b.man : null) });
    }
    for (const b of bmw) if (!used.has(b.id)) events.push({ ...b, ids: [b.id] });
    const out = {};
    for (const e of events.sort((a, b) => a.d.localeCompare(b.d))) {
      const m = (out[e.d.slice(0, 7)] ||= { f: 0, p: 0, u: 0, paid: 0, bmw: 0, events: [] });
      if (e.man !== null && e.man !== undefined) e.cost = e.man;
      else if (/paul\s*langevin/i.test(e.place)) e.cost = 0;
      else if (e.src !== "bmw") e.cost = e.eur;
      else if (/colbert/i.test(e.place)) e.cost = Math.round(e.kwh * 17) / 100;
      else e.cost = e.pub ? null : 0;
      if (e.cost === 0) m.f += e.kwh; else { m.paid += e.kwh; if (e.cost === null) m.u += e.kwh; else m.p += e.cost; }
      m.events.push(e);
    }
    for (const c of bmw) if (out[c.d.slice(0, 7)]) out[c.d.slice(0, 7)].bmw += c.kwh;
    for (const m of Object.values(out)) for (const k of ["f", "p", "u", "paid", "bmw"]) m[k] = Math.round(m[k] * 100) / 100;
    return out;
  }
  // export Excel de MyBMW : tableau (lignes de cellules) -> memes objets que la lecture d'image, plus le compteur
  function fromSheet(table) {
    const rows = [], totals = {}, odo = {};
    const h = table.findIndex((r) => r && r.includes("Plug-in date"));
    if (h < 0) return { rows, totals, odo };
    const col = (name) => table[h].findIndex((c) => String(c || "").startsWith(name));
    const [cD, cKm, cPlace, cTag, cE] = ["Plug-in date", "Total mileage", "Charging location", "Tag", "Energy charged"].map(col);
    for (const r of table.slice(h + 1)) {
      const a = String((r && r[cD]) || "").match(/^(\d{2})\/(\d{2})\/(20\d\d)\s+(\d{1,2}):(\d{2})/);
      if (!a) continue;
      const e = String(r[cE] || "").match(/(<)?\s*(\d+(?:[.,]\d+)?)\s*kWh/);
      const month = a[3] + "-" + a[2], km = Number(String(r[cKm] || "").replace(/\D/g, ""));
      if (km) odo[month] = Math.max(odo[month] || 0, km);
      if (!e) continue;
      const row = { src: "bmw", d: stamp(a[3], a[2], a[1], a[4], a[5]), kwh: e[1] ? Number(e[2]) / 2 : Number(e[2].replace(",", ".")), eur: null, place: String(r[cPlace] || "").trim(), pub: String(r[cTag] || "").trim() === "Public" };
      // deux lignes a la meme minute (branchement rate) : on garde la plus grosse
      const i = rows.findIndex((x) => x.d === row.d);
      if (i < 0) rows.push(row); else if (row.kwh > rows[i].kwh) rows[i] = row;
    }
    for (const r of table.slice(0, h)) {
      const i = r ? r.indexOf("Total charged") : -1;
      const v = i < 0 ? null : r.slice(i + 1).find((c) => /kWh/.test(String(c || "")));
      if (v && rows.length) totals[rows[0].d.slice(0, 7)] = Number(String(v).match(/[\d.]+/)[0]);
    }
    return { rows, totals, odo };
  }
  // km d'un mois = compteur au dernier branchement du mois moins celui du mois precedent
  function km(odo, month) {
    const [y, m] = month.split("-").map(Number), prev = m === 1 ? `${y - 1}-12` : `${y}-${p2(m - 1)}`;
    return odo && odo[month] && odo[prev] && odo[month] > odo[prev] ? odo[month] - odo[prev] : 0;
  }

  const api = { fromSheet, km, parse, combine, months, validTime, plausible };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.EVScan = api;
})(this);
