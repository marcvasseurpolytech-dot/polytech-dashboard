// Coches "lu" de la page lectures.html : { lus: { "<id>": "AAAA-MM-JJ" } }
const crypto = require("crypto");
const GITHUB_TOKEN = process.env.GITHUB_TOKEN;
const REPO = "marcvasseurpolytech-dot/polytech-dashboard";
const FILE_PATH = "lectures-lus.json";
// Dedicated branch: writes must not trigger a production deploy.
const BRANCH = "data";
// SHA-256 du code d'accès du dashboard
const CODE_HASH = "a1442d473c981924e9c99b8760ffce8231a954d91930de29def72f5c3313d90c";

const headers = () => ({ Authorization: `token ${GITHUB_TOKEN}`, Accept: "application/vnd.github+json" });

async function ghGet() {
  const r = await fetch(`https://api.github.com/repos/${REPO}/contents/${FILE_PATH}?ref=${BRANCH}`, { headers: headers() });
  if (r.status === 404) return { data: { lus: {} }, sha: undefined };
  if (!r.ok) throw new Error("Lecture GitHub impossible (" + r.status + ")");
  const j = await r.json();
  return { data: JSON.parse(Buffer.from(j.content, "base64").toString("utf8")), sha: j.sha };
}

async function ghPut(data, sha, message) {
  return fetch(`https://api.github.com/repos/${REPO}/contents/${FILE_PATH}`, {
    method: "PUT",
    headers: headers(),
    body: JSON.stringify({ message, content: Buffer.from(JSON.stringify(data, null, 1)).toString("base64"), branch: BRANCH, sha })
  });
}

module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  if (!GITHUB_TOKEN) { res.status(500).json({ error: "GITHUB_TOKEN manquant" }); return; }
  try {
    if (req.method === "GET") { res.status(200).json((await ghGet()).data); return; }
    if (req.method !== "POST") { res.status(405).json({ error: "Methode non autorisee" }); return; }
    const body = typeof req.body === "string" ? JSON.parse(req.body) : req.body || {};
    if (crypto.createHash("sha256").update(String(body.code || "")).digest("hex") !== CODE_HASH) {
      res.status(403).json({ error: "Code incorrect" }); return;
    }
    const changes = Object.entries(body.changes || {});
    const valid = ([id, d]) => id.length < 300 && id !== "__proto__" && (d === null || /^\d{4}-\d{2}-\d{2}$/.test(d));
    if (!changes.length || changes.length > 2000 || !changes.every(valid)) { res.status(400).json({ error: "Requete invalide" }); return; }
    // Deux coches rapprochees : on relit et on recommence si le fichier a change entre-temps
    for (let i = 0; i < 4; i++) {
      const { data, sha } = await ghGet();
      for (const [id, d] of changes) { if (d) data.lus[id] = d; else delete data.lus[id]; }
      const r = await ghPut(data, sha, "Lectures : " + changes.length + " coche(s)");
      if (r.ok) { res.status(200).json(data); return; }
      if (r.status !== 409 && r.status !== 422) throw new Error("Ecriture GitHub impossible (" + r.status + ")");
    }
    throw new Error("Ecriture GitHub impossible (conflit)");
  } catch (e) {
    res.status(500).json({ error: String((e && e.message) || e) });
  }
};
