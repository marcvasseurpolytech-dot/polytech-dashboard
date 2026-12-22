// Cloudflare Pages Function: port of api/lectures.js (Vercel). Same route: /api/lectures
const REPO = "marcvasseurpolytech-dot/polytech-dashboard";
const FILE_PATH = "lectures-lus.json";
// Dedicated branch: writes must not trigger a production deploy.
const BRANCH = "data";
// SHA-256 du code d'accès du dashboard
const CODE_HASH = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";

function utf8ToB64(str) {
  let bin = "";
  for (const b of new TextEncoder().encode(str)) bin += String.fromCharCode(b);
  return btoa(bin);
}

async function sha256(s) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, "0")).join("");
}

const reply = (status, obj) => new Response(JSON.stringify(obj), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });

const headers = (t) => ({ Authorization: `token ${t}`, Accept: "application/vnd.github+json", "User-Agent": "polytech-dashboard-pages" });

async function ghGet(t) {
  const r = await fetch(`https://api.github.com/repos/${REPO}/contents/${FILE_PATH}?ref=${BRANCH}`, { headers: headers(t) });
  if (r.status === 404) return { data: { lus: {} }, sha: undefined };
  if (!r.ok) throw new Error("Lecture GitHub impossible (" + r.status + ")");
  const j = await r.json();
  return { data: JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(j.content.replace(/\n/g, "")), (c) => c.charCodeAt(0)))), sha: j.sha };
}

async function ghPut(t, data, sha, message) {
  return fetch(`https://api.github.com/repos/${REPO}/contents/${FILE_PATH}`, {
    method: "PUT",
    headers: headers(t),
    body: JSON.stringify({ message, content: utf8ToB64(JSON.stringify(data, null, 1)), branch: BRANCH, sha })
  });
}

export async function onRequest({ request, env }) {
  const T = env.GITHUB_TOKEN;
  if (!T) return reply(500, { error: "GITHUB_TOKEN manquant" });
  try {
    if (request.method === "GET") { return reply(200, (await ghGet(T)).data); }
    if (request.method !== "POST") return reply(405, { error: "Methode non autorisee" });
    const body = (await request.json().catch(() => null)) || {};
    if ((await sha256(String(body.code || ""))) !== CODE_HASH) return reply(403, { error: "Code incorrect" });
    const changes = Object.entries(body.changes || {});
    const valid = ([id, d]) => id.length < 300 && id !== "__proto__" && (d === null || /^\d{4}-\d{2}-\d{2}$/.test(d));
    if (!changes.length || changes.length > 2000 || !changes.every(valid)) return reply(400, { error: "Requete invalide" });
    // Deux coches rapprochees : on relit et on recommence si le fichier a change entre-temps
    for (let i = 0; i < 4; i++) {
      const { data, sha } = await ghGet(T);
      for (const [id, d] of changes) { if (d) data.lus[id] = d; else delete data.lus[id]; }
      const r = await ghPut(T, data, sha, "Lectures : " + changes.length + " coche(s)");
      if (r.ok) return reply(200, data);
      if (r.status !== 409 && r.status !== 422) throw new Error("Ecriture GitHub impossible (" + r.status + ")");
    }
    throw new Error("Ecriture GitHub impossible (conflit)");
  } catch (e) {
    return reply(500, { error: String((e && e.message) || e) });
  }
}
