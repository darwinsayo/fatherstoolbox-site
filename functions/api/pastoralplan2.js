// Cloudflare Pages Function: /api/pastoralplan2  (private; used by /pastoralplan2/)
// Saves the answers to the St. Cecilia pastoral plan worksheet in the RSVP_DB D1 database.
// Protected by the ADMIN_PASSWORD secret, like /api/admin/openhouse and /api/admin/raffle.
//   GET                   -> { data: { fieldId: "text", ... }, updated_at }
//   POST { changes: {} }  -> merges the changed fields into the saved answers, returns the same shape
// The table is created on first use. All answers sit in one row as JSON, so two people
// editing at once only overwrite the fields they actually changed.

const SLUG = "st-cecilia-plan2";
const MAX_KEYS = 300;
const MAX_VALUE = 5000;

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store", "x-robots-tag": "noindex" } });

async function authorized(request, env) {
  const given = request.headers.get("x-admin-password") || "";
  const secret = env.ADMIN_PASSWORD || "";
  if (!secret) return "not-configured";
  const enc = new TextEncoder();
  const [a, b] = await Promise.all([
    crypto.subtle.digest("SHA-256", enc.encode(given)),
    crypto.subtle.digest("SHA-256", enc.encode(secret)),
  ]);
  const x = new Uint8Array(a), y = new Uint8Array(b);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0 ? "ok" : "bad";
}

async function gate(request, env) {
  const result = await authorized(request, env);
  if (result === "ok") return null;
  if (result === "not-configured") return json({ error: "The password has not been set up yet." }, 503);
  await new Promise((r) => setTimeout(r, 600)); // slow down guessing
  return json({ error: "Wrong password." }, 401);
}

async function ensureTable(db) {
  await db.prepare("CREATE TABLE IF NOT EXISTS worksheets (slug TEXT PRIMARY KEY, data TEXT NOT NULL, updated_at TEXT NOT NULL DEFAULT (datetime('now')))").run();
}

async function load(db) {
  await ensureTable(db);
  const row = await db.prepare("SELECT data, updated_at FROM worksheets WHERE slug = ?").bind(SLUG).first();
  if (!row) return { data: {}, updated_at: null };
  let data = {};
  try { data = JSON.parse(row.data) || {}; } catch {}
  return { data, updated_at: row.updated_at };
}

export async function onRequestGet({ request, env }) {
  const denied = await gate(request, env);
  if (denied) return denied;
  if (!env.RSVP_DB) return json({ error: "The database is not set up yet." }, 503);
  try { return json(await load(env.RSVP_DB)); }
  catch (err) { console.error("pastoralplan2 load failed", err); return json({ error: "Could not read the saved answers." }, 500); }
}

export async function onRequestPost({ request, env }) {
  const denied = await gate(request, env);
  if (denied) return denied;
  if (!env.RSVP_DB) return json({ error: "The database is not set up yet." }, 503);
  let body = {};
  try { body = await request.json(); } catch {}
  const changes = body && typeof body.changes === "object" && body.changes ? body.changes : null;
  if (!changes) return json({ error: "Nothing to save." }, 400);
  const clean = {};
  for (const [k, v] of Object.entries(changes)) {
    if (!/^[a-z0-9_]{1,40}$/.test(k) || typeof v !== "string") return json({ error: "Invalid field." }, 400);
    clean[k] = v.slice(0, MAX_VALUE);
  }
  try {
    const { data } = await load(env.RSVP_DB);
    const merged = { ...data, ...clean };
    if (Object.keys(merged).length > MAX_KEYS) return json({ error: "Too many fields." }, 400);
    await env.RSVP_DB.prepare(
      "INSERT INTO worksheets (slug, data, updated_at) VALUES (?, ?, datetime('now')) ON CONFLICT(slug) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at"
    ).bind(SLUG, JSON.stringify(merged)).run();
    return json({ data: merged, updated_at: new Date().toISOString() });
  } catch (err) { console.error("pastoralplan2 save failed", err); return json({ error: "Could not save." }, 500); }
}

export const onRequest = () => new Response("Method not allowed", { status: 405, headers: { Allow: "GET, POST" } });
