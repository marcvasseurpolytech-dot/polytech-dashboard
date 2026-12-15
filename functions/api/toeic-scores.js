// Cloudflare Pages Function: port of api/toeic-scores.js (Vercel). Same behaviour, same route: /api/toeic-scores
// Uses Web APIs only (no Node Buffer), so no compatibility flag is needed.
const REPO = "marcvasseurpolytech-dot/polytech-dashboard";
const FILE_PATH = "toeic-scores-data.json";
// Dedicated branch: writes must not trigger a production deploy.
const BRANCH = "data";
const ADMIN_HASH = "f7ff32b790557d7601029bc0b296115f82e18d799b6e27ba0c6202fdbd1f2a08";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type"
};

function reply(status, obj) {
  return new Response(obj === undefined ? null : JSON.stringify(obj), {
    status,
    headers: Object.assign({ "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }, CORS)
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
  if (!r.ok) throw new Error("Lecture GitHub impossible (" + r.status + ")");
  const j = await r.json();
  return { data: JSON.parse(b64ToUtf8(j.content)), sha: j.sha };
}

async function ghPut(token, data, sha, message) {
  const content = utf8ToB64(JSON.stringify(data, null, 2));
  const r = await fetch(`https://api.github.com/repos/${REPO}/contents/${FILE_PATH}`, {
    method: "PUT",
    headers: ghHeaders(token),
    body: JSON.stringify({ message, content, branch: BRANCH, sha })
  });
  if (!r.ok) {
    const t = await r.text();
    throw new Error("Ecriture GitHub impossible (" + r.status + ") " + t);
  }
  return r.json();
}

export async function onRequest(context) {
  const { request, env } = context;
  const GITHUB_TOKEN = env.GITHUB_TOKEN;

  if (request.method === "OPTIONS") return new Response(null, { status: 200, headers: CORS });

  if (!GITHUB_TOKEN) {
    return reply(500, { error: "Variable d'environnement GITHUB_TOKEN manquante sur Cloudflare." });
  }

  try {
    if (request.method === "GET") {
      const { data } = await ghGet(GITHUB_TOKEN);
      return reply(200, data);
    }

    if (request.method === "POST") {
      let body;
      try {
        body = await request.json();
      } catch (e) {
        return reply(400, { error: "Requete invalide (action/key manquants)" });
      }
      const { action, key } = body || {};
      if (!action || !key) return reply(400, { error: "Requete invalide (action/key manquants)" });

      const { data, sha } = await ghGet(GITHUB_TOKEN);
      if (!data.students) data.students = {};

      if (action === "upsert") {
        const existing = data.students[key];
        if (existing && existing.codeHash !== body.codeHash) {
          return reply(403, { error: "Code incorrect pour ce profil." });
        }
        data.students[key] = body.student;
        await ghPut(GITHUB_TOKEN, data, sha, "Upsert student " + key);
        return reply(200, { ok: true });
      }

      if (action === "adminUpdate") {
        if (body.adminHash !== ADMIN_HASH) return reply(403, { error: "Non autorise." });
        data.students[key] = body.student;
        await ghPut(GITHUB_TOKEN, data, sha, "Admin update " + key);
        return reply(200, { ok: true });
      }

      if (action === "adminDelete") {
        if (body.adminHash !== ADMIN_HASH) return reply(403, { error: "Non autorise." });
        delete data.students[key];
        await ghPut(GITHUB_TOKEN, data, sha, "Admin delete " + key);
        return reply(200, { ok: true });
      }

      return reply(400, { error: "Action inconnue" });
    }

    return reply(405, { error: "Methode non autorisee" });
  } catch (e) {
    return reply(500, { error: String((e && e.message) || e) });
  }
}
