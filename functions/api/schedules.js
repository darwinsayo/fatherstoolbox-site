// Cloudflare Pages Function: /api/schedules  (private; used by /schedules/ministers/)
// Keeps the Extraordinary Ministers and Lectors schedule in the RSVP_DB D1 database. Protected by the ADMIN_PASSWORD secret, like /api/pastoralplan2.
//   GET  ?m=ministers                        -> { data: { config, servers: {id: {...}}, masses: {id: {...}}, signups: {id: {...}} }, updated_at }
//   POST ?m=...  { ops: [{ kind, id, body }] } -> applies each op (body null deletes), returns the same shape
// Each schedule is one row of JSON in a `schedules` table (created on first use). Ops change single
// people or single Masses, so two people editing at once only overwrite what they actually changed.
// `signups` come from the public form (/api/schedules-signup); the schedule page adds or dismisses them.
// `announcements` are written by the coordinator and shown on every minister's page (and can be emailed).
// `notices` are cancellations ministers made on their own page (/api/minister); the schedule page dismisses them.

// One row per schedule. Add another ministry here (and a page that uses ?m=<key>) to schedule it too.
export const MINISTRIES = { ministers: "sched-ministers-lectors" };
const KINDS = ["config", "servers", "masses", "signups", "notices", "announcements"];
const MAX_OPS = 400;
const MAX_ITEM = 20000;          // bytes of JSON for one person, one Mass or the settings
export const MAX_TOTAL = 900000;        // bytes of JSON for a whole schedule (D1 rows stay well under their limit)

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store", "x-robots-tag": "noindex" } });

// The parish's named coordinators: people on the roster marked `coordinator: true` by someone with coordinator access.
// Their own minister login (the ftb_minister session cookie from /api/minister) opens the coordinator page too,
// alongside the shared ADMIN_PASSWORD. Their names sign announcements and schedule emails.
export function coordinators(data) {
  return Object.entries((data && data.servers) || {})
    .filter(([, s]) => s && s.coordinator === true && s.active !== false && !s.sample)
    .map(([id, s]) => ({ id, name: String(s.name || "").trim(), email: String(s.login || "").trim().toLowerCase() }));
}

const hexOf = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");

// The coordinator signed in with their own minister login, or null.
export async function coordinatorFrom(request, env) {
  const m = (request.headers.get("cookie") || "").match(/(?:^|;\s*)ftb_minister=([0-9a-f]{64})/);
  if (!m || !env.RSVP_DB) return null;
  try {
    const token = hexOf(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(m[1])));
    const row = await env.RSVP_DB.prepare("SELECT email, expires FROM minister_sessions WHERE token = ?").bind(token).first();
    if (!row || !(row.expires > Date.now())) return null;
    const { data } = await load(env.RSVP_DB, MINISTRIES.ministers);
    return coordinators(data).find((c) => c.email && c.email === String(row.email).toLowerCase()) || null;
  } catch { return null; }   // no sessions table yet, or the database is unreachable
}

// "ok" for the shared password or a signed-in coordinator; "bad" otherwise ("not-configured" when neither could ever work).
export async function authorized(request, env) {
  const byPassword = await passwordOk(request, env);
  if (byPassword === "ok") return "ok";
  if (await coordinatorFrom(request, env)) return "ok";
  return byPassword;
}

async function passwordOk(request, env) {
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

function slugFor(request) {
  const m = new URL(request.url).searchParams.get("m") || "";
  return Object.prototype.hasOwnProperty.call(MINISTRIES, m) ? MINISTRIES[m] : null;
}

export async function ensureTable(db) {
  await db.prepare("CREATE TABLE IF NOT EXISTS schedules (slug TEXT PRIMARY KEY, data TEXT NOT NULL, updated_at TEXT NOT NULL DEFAULT (datetime('now')))").run();
}

const empty = () => ({ config: null, servers: {}, masses: {}, signups: {}, notices: {}, announcements: {} });

export async function load(db, slug) {
  await ensureTable(db);
  const row = await db.prepare("SELECT data, updated_at FROM schedules WHERE slug = ?").bind(slug).first();
  if (!row) return { data: empty(), updated_at: null };
  let data = empty();
  try {
    const d = JSON.parse(row.data) || {};
    data = { config: d.config && typeof d.config === "object" ? d.config : null, servers: d.servers || {}, masses: d.masses || {}, signups: d.signups || {}, notices: d.notices || {}, announcements: d.announcements || {} };
  } catch {}
  return { data, updated_at: row.updated_at };
}

// Returns an error message, or null when the op is acceptable.
export function checkOp(op) {
  if (!op || typeof op !== "object") return "Invalid change.";
  if (!KINDS.includes(op.kind)) return "Invalid kind.";
  if (op.kind !== "config" && !/^[A-Za-z0-9_-]{1,60}$/.test(String(op.id || ""))) return "Invalid id.";
  if (op.body === null) return op.kind === "config" ? "The settings cannot be deleted." : null;
  if (typeof op.body !== "object" || Array.isArray(op.body)) return "Invalid body.";
  if (JSON.stringify(op.body).length > MAX_ITEM) return "That item is too large.";
  return null;
}

export function applyOps(data, ops) {
  const next = { config: data.config, servers: { ...data.servers }, masses: { ...data.masses }, signups: { ...(data.signups || {}) }, notices: { ...(data.notices || {}) }, announcements: { ...(data.announcements || {}) } };
  for (const op of ops) {
    if (op.kind === "config") next.config = op.body;
    else if (op.body === null) delete next[op.kind][op.id];
    else next[op.kind][op.id] = op.body;
  }
  return next;
}

export async function save(db, slug, text) {
  await db.prepare(
    "INSERT INTO schedules (slug, data, updated_at) VALUES (?, ?, datetime('now')) ON CONFLICT(slug) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at"
  ).bind(slug, text).run();
}

export async function onRequestGet({ request, env }) {
  const denied = await gate(request, env);
  if (denied) return denied;
  const slug = slugFor(request);
  if (!slug) return json({ error: "Unknown schedule." }, 400);
  if (!env.RSVP_DB) return json({ error: "The database is not set up yet." }, 503);
  try {
    const out = await load(env.RSVP_DB, slug);
    const me = (await passwordOk(request, env)) === "ok" ? null : await coordinatorFrom(request, env);
    return json(me ? { ...out, me: { id: me.id, name: me.name } } : out);
  }
  catch (err) { console.error("schedules load failed", err); return json({ error: "Could not read the schedule." }, 500); }
}

export async function onRequestPost({ request, env }) {
  const denied = await gate(request, env);
  if (denied) return denied;
  const slug = slugFor(request);
  if (!slug) return json({ error: "Unknown schedule." }, 400);
  if (!env.RSVP_DB) return json({ error: "The database is not set up yet." }, 503);
  let body = {};
  try { body = await request.json(); } catch {}
  const ops = body && Array.isArray(body.ops) ? body.ops : null;
  if (!ops || !ops.length) return json({ error: "Nothing to save." }, 400);
  if (ops.length > MAX_OPS) return json({ error: "Too many changes at once." }, 400);
  for (const op of ops) { const bad = checkOp(op); if (bad) return json({ error: bad }, 400); }
  try {
    const { data } = await load(env.RSVP_DB, slug);
    const next = applyOps(data, ops);
    const text = JSON.stringify(next);
    if (text.length > MAX_TOTAL) return json({ error: "The schedule is full. Delete some old Masses, then try again." }, 413);
    await save(env.RSVP_DB, slug, text);
    return json({ data: next, updated_at: new Date().toISOString() });
  } catch (err) { console.error("schedules save failed", err); return json({ error: "Could not save." }, 500); }
}

export const onRequest = () => new Response("Method not allowed", { status: 405, headers: { Allow: "GET, POST" } });
