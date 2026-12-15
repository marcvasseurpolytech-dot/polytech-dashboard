// Cloudflare Pages Function: port of api/vocab-progress.js (Vercel). Same behaviour, same route: /api/vocab-progress
// Uses Web APIs only (no Node Buffer / crypto module), so no compatibility flag is needed.
const REPO = "marcvasseurpolytech-dot/polytech-dashboard";
const FILE_PATH = "vocab-progress-data.json";
// Dedicated branch: writes must not trigger a production deploy.
const BRANCH = "data";

const MAX_WORDS = 500;
const MAX_DAYS = 800;
const MAX_KEY_LENGTH = 120;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const HASH_RE = /^[0-9a-f]{64}$/;

function num(x, max) {
  const n = Number(x);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.min(Math.floor(n), max);
}

// Keeps only the expected fields, with bounded numbers, before anything is written to the repository.
function sanitize(p) {
  const out = { v: 1, words: {}, days: {}, updated: 0 };
  if (!p || typeof p !== "object") return out;
  const words = p.words && typeof p.words === "object" ? p.words : {};
  Object.keys(words).slice(0, MAX_WORDS).forEach((k) => {
    if (typeof k !== "string" || k.length === 0 || k.length > MAX_KEY_LENGTH) return;
    const x = words[k];
    if (!x || typeof x !== "object") return;
    out.words[k] = {
      b: num(x.b, 5),
      s: num(x.s, 1000000),
      r: num(x.r, 1000000),
      w: num(x.w, 1000000),
      l: num(x.l, 1e15),
      d: num(x.d, 1e15)
    };
  });
  const days = p.days && typeof p.days === "object" ? p.days : {};
  Object.keys(days).slice(-MAX_DAYS).forEach((k) => {
    if (!DAY_RE.test(k)) return;
    const x = days[k];
    if (!x || typeof x !== "object") return;
    const n = num(x.n, 100000);
    out.days[k] = { n: n, ok: Math.min(num(x.ok, 100000), n) };
  });
  out.updated = num(p.updated, 1e15);
  return out;
}

// For each word, the most recently answered record wins; for each day, the larger count wins.
function merge(a, b) {
  a = sanitize(a);
  b = sanitize(b);
  const out = { v: 1, words: {}, days: {}, updated: Math.max(a.updated, b.updated) };
  new Set(Object.keys(a.words).concat(Object.keys(b.words))).forEach((k) => {
    const x = a.words[k];
    const y = b.words[k];
    if (!x) out.words[k] = y;
    else if (!y) out.words[k] = x;
    else out.words[k] = y.l > x.l || (y.l === x.l && y.s > x.s) ? y : x;
  });
  new Set(Object.keys(a.days).concat(Object.keys(b.days))).forEach((k) => {
    const x = a.days[k];
    const y = b.days[k];
    if (!x) out.days[k] = y;
    else if (!y) out.days[k] = x;
    else out.days[k] = y.n > x.n ? y : x;
  });
  return out;
}

function reply(status, obj) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }
  });
}

function b64ToUtf8(b64) {
  const bin = atob(String(b64).replace(/\n/g, ""));
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

function utf8ToB64(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

async function sha256Hex(text) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

function ghHeaders(token) {
  return {
    Authorization: `token ${token}`,
    Accept: "application/vnd.github+json",
    "User-Agent": "polytech-dashboard-pages"
  };
}

async function ghGet(token) {
  const r = await fetch(`https://api.github.com/repos/${REPO}/contents/${FILE_PATH}?ref=${BRANCH}`, {
    headers: ghHeaders(token)
  });
  if (r.status === 404) return { data: { profiles: {} }, sha: undefined };
  if (!r.ok) throw new Error("Lecture GitHub impossible (" + r.status + ")");
  const j = await r.json();
  const data = JSON.parse(b64ToUtf8(j.content));
  if (!data.profiles || typeof data.profiles !== "object") data.profiles = {};
  return { data, sha: j.sha };
}

async function ghPut(token, data, sha, message) {
  const content = utf8ToB64(JSON.stringify(data, null, 2));
  const body = { message, content, branch: BRANCH };
  if (sha) body.sha = sha;
  const r = await fetch(`https://api.github.com/repos/${REPO}/contents/${FILE_PATH}`, {
    method: "PUT",
    headers: ghHeaders(token),
    body: JSON.stringify(body)
  });
  if (!r.ok) {
    const err = new Error("Ecriture GitHub impossible (" + r.status + ")");
    err.status = r.status;
    throw err;
  }
  return r.json();
}

export async function onRequest(context) {
  const { request, env } = context;
  const GITHUB_TOKEN = env.GITHUB_TOKEN;

  if (request.method !== "POST") return reply(405, { ok: false, error: "Methode non autorisee" });
  if (!GITHUB_TOKEN) {
    return reply(500, { ok: false, error: "Variable d'environnement GITHUB_TOKEN manquante sur Cloudflare." });
  }

  let body;
  try {
    body = await request.json();
  } catch (e) {
    return reply(400, { ok: false, error: "Requete invalide" });
  }
  const action = body && body.action;
  const h = body && body.h;
  if ((action !== "sync" && action !== "reset") || typeof h !== "string" || !HASH_RE.test(h)) {
    return reply(400, { ok: false, error: "Requete invalide (action ou cle manquante)" });
  }
  if (action === "sync" && JSON.stringify(body.progress || {}).length > 200000) {
    return reply(413, { ok: false, error: "Donnees trop volumineuses" });
  }

  // The stored key is derived from the client hash, so the file never contains the credential itself.
  const key = await sha256Hex("vocab:" + h);

  try {
    for (let attempt = 0; attempt < 3; attempt++) {
      const { data, sha } = await ghGet(GITHUB_TOKEN);
      const current = data.profiles[key] && data.profiles[key].progress;

      if (action === "reset") {
        if (!data.profiles[key]) return reply(200, { ok: true });
        delete data.profiles[key];
        try {
          await ghPut(GITHUB_TOKEN, data, sha, "Vocabulaire: reset profil");
          return reply(200, { ok: true });
        } catch (e) {
          if ((e.status === 409 || e.status === 422) && attempt < 2) continue;
          throw e;
        }
      }

      const merged = merge(current, body.progress);
      if (current && JSON.stringify(sanitize(current)) === JSON.stringify(merged)) {
        return reply(200, { ok: true, progress: merged });
      }
      data.profiles[key] = { progress: merged, updatedAt: new Date().toISOString() };
      try {
        await ghPut(GITHUB_TOKEN, data, sha, "Vocabulaire: progression");
        return reply(200, { ok: true, progress: merged });
      } catch (e) {
        if ((e.status === 409 || e.status === 422) && attempt < 2) continue;
        throw e;
      }
    }
    return reply(409, { ok: false, error: "Conflit d'ecriture, reessaie dans un instant." });
  } catch (e) {
    if (e && (e.status === 409 || e.status === 422)) {
      return reply(409, { ok: false, error: "Conflit d'ecriture, reessaie dans un instant." });
    }
    return reply(500, { ok: false, error: String((e && e.message) || e) });
  }
}
