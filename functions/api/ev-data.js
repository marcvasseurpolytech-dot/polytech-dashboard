// Cloudflare Pages Function: port of api/ev-data.js (Vercel).
// Donnees de la page ev-conso.html : GET renvoie saisies + prix SP98 (INSEE) ; POST enregistre sur la branche data
const REPO = "marcvasseurpolytech-dot/polytech-dashboard";
const FILE_PATH = "ev-conso-data.json";
// Dedicated branch: writes must not trigger a production deploy.
const BRANCH = "data";
const INSEE = "https://bdm.insee.fr/series/sdmx/data/SERIES_BDM/000442589?startPeriod=2023-01";

const headers = (T) => ({ Authorization: `token ${T}`, Accept: "application/vnd.github+json", "User-Agent": "polytech-dashboard" });
const toB64 = (s) => { const b = new TextEncoder().encode(s); let bin = ""; for (const c of b) bin += String.fromCharCode(c); return btoa(bin); };
const fromB64 = (s) => new TextDecoder().decode(Uint8Array.from(atob(String(s).replace(/\n/g, "")), (c) => c.charCodeAt(0)));

async function ghGet(T) {
  const r = await fetch(`https://api.github.com/repos/${REPO}/contents/${FILE_PATH}?ref=${BRANCH}`, { headers: headers(T), cache: "no-store" });
  if (r.status === 404) return { data: { sessions: {}, abos: [] }, sha: undefined };
  if (!r.ok) throw new Error("Lecture GitHub impossible (" + r.status + ")");
  const j = await r.json();
  return { data: JSON.parse(fromB64(j.content)), sha: j.sha };
}
const ghPut = (T, data, sha, message) => fetch(`https://api.github.com/repos/${REPO}/contents/${FILE_PATH}`, {
  method: "PUT", headers: headers(T),
  body: JSON.stringify({ message, content: toB64(JSON.stringify(data, null, 1)), branch: BRANCH, sha })
});
async function insee() {
  try {
    const r = await fetch(INSEE, { signal: AbortSignal.timeout(5000) });
    if (!r.ok) return {};
    const out = {};
    for (const m of (await r.text()).matchAll(/TIME_PERIOD="(\d{4}-\d{2})" OBS_VALUE="([\d.]+)"/g)) out[m[1]] = Number(m[2]);
    return out;
  } catch (e) { return {}; }
}
const num = (x) => typeof x === "number" && Number.isFinite(x) && x >= 0 && x < 100000;
const month = (s) => typeof s === "string" && /^20\d{2}-(0[1-9]|1[0-2])$/.test(s);
function apply(data, body) {
  if (body.action === "session") {
    const v = body.value;
    if (!/^20\d{2}-(0[1-9]|1[0-2])-(I4|IX1)$/.test(body.key)) return false;
    if (v !== null && !(v && num(v.f) && num(v.p) && num(v.k))) return false;
    data.sessions[body.key] = v === null ? null : { f: v.f, p: v.p, k: v.k };
    return true;
  }
  if (body.action === "abo-add") {
    const a = body.value || {};
    const name = String(a.name || "").trim();
    if (!name || name.length > 40 || !num(a.price) || !month(a.from) || (a.to && !month(a.to)) || data.abos.length >= 50) return false;
    data.abos.push({ id: Date.now().toString(36), name, price: a.price, from: a.from, to: a.to || "" });
    return true;
  }
  if (body.action === "abo-del") { data.abos = data.abos.filter((a) => a.id !== body.id); return true; }
  return false;
}
// renvoie [statut, objet]
async function handle(method, contentType, body, T) {
  if (!T) return [500, { error: "GITHUB_TOKEN manquant" }];
  if (method === "GET") {
    const [{ data }, sp98] = await Promise.all([ghGet(T), insee()]);
    return [200, { ...data, sp98 }];
  }
  if (method !== "POST") return [405, { error: "Methode non autorisee" }];
  if (!String(contentType || "").startsWith("application/json")) return [415, { error: "JSON attendu" }];
  for (let i = 0; i < 4; i++) {
    const { data, sha } = await ghGet(T);
    if (!apply(data, body || {})) return [400, { error: "Requete invalide" }];
    const r = await ghPut(T, data, sha, "EV Conso : " + body.action);
    if (r.ok) return [200, data];
    if (r.status !== 409 && r.status !== 422) throw new Error("Ecriture GitHub impossible (" + r.status + ")");
  }
  throw new Error("Ecriture GitHub impossible (conflit)");
}
export async function onRequest({ request, env }) {
  const reply = (status, obj) => new Response(JSON.stringify(obj), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });
  try {
    const body = request.method === "POST" ? await request.json() : null;
    const [status, obj] = await handle(request.method, request.headers.get("content-type"), body, env.GITHUB_TOKEN);
    return reply(status, obj);
  } catch (e) { return reply(500, { error: String((e && e.message) || e) }); }
}
