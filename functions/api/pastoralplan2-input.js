// Cloudflare Pages Function: /api/pastoralplan2-input
// Collects input for St. Cecilia's pastoral plan from councils, staff, ministry leaders and parishioners.
//   POST  (public, from /pastoralplan2/input/) -> saves one response in the RSVP_DB D1 database
//   GET   (private, ADMIN_PASSWORD, used by /pastoralplan2/responses/) -> { responses }
//   GET ?format=csv (private) -> CSV download
// Nobody who answers can read anyone else's answers. The table is created on first use.

const ROLES = new Set([
  "pastoral-council", "finance-council", "parish-staff", "ministry-leader",
  "parishioner", "parent-family", "youth", "other",
]);
const ROLE_LABELS = {
  "pastoral-council": "Pastoral council", "finance-council": "Finance council", "parish-staff": "Parish staff",
  "ministry-leader": "Ministry leader or volunteer", "parishioner": "Parishioner", "parent-family": "Parent or family",
  "youth": "Youth or young adult", "other": "Other",
};

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store", "x-robots-tag": "noindex" } });

const clean = (v, max) => String(v ?? "").replace(/\r\n/g, "\n").trim().slice(0, max);

async function ensureTable(db) {
  await db.prepare("CREATE TABLE IF NOT EXISTS plan_input (id INTEGER PRIMARY KEY AUTOINCREMENT, created_at TEXT NOT NULL DEFAULT (datetime('now')), role TEXT NOT NULL, name TEXT NOT NULL DEFAULT '', answers TEXT NOT NULL)").run();
}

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
  await new Promise((r) => setTimeout(r, 600));
  return json({ error: "Wrong password." }, 401);
}

export async function onRequestPost({ request, env }) {
  let body = {};
  try { body = await request.json(); } catch {}
  if (body.website) return json({ ok: true }); // honeypot: silently drop bots
  const role = String(body.role || "");
  if (!ROLES.has(role)) return json({ error: "Please choose who you are speaking for." }, 400);
  const name = clean(body.name, 100);
  const raw = Array.isArray(body.answers) ? body.answers.slice(0, 14) : [];
  const answers = raw
    .map((x) => ({ q: clean(x && x.q, 300), a: clean(x && x.a, 3000) }))
    .filter((x) => x.q && x.a);
  if (!answers.length) return json({ error: "Please answer at least one question." }, 400);
  const packed = JSON.stringify(answers);
  if (packed.length > 30000) return json({ error: "That is too long." }, 400);
  if (!env.RSVP_DB) return json({ error: "Saving is not set up yet." }, 503);
  try {
    await ensureTable(env.RSVP_DB);
    const recent = await env.RSVP_DB.prepare("SELECT COUNT(*) AS n FROM plan_input WHERE created_at > datetime('now', '-1 minute')").first();
    if (recent && recent.n >= 20) return json({ error: "Many people are answering right now. Please try again in a minute." }, 429);
    await env.RSVP_DB.prepare("INSERT INTO plan_input (role, name, answers) VALUES (?, ?, ?)").bind(role, name, packed).run();
  } catch (err) { console.error("plan input save failed", err); return json({ error: "Could not save. Please try again." }, 500); }
  return json({ ok: true });
}

const csvCell = (v) => {
  let s = String(v ?? "");
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return '"' + s.replace(/"/g, '""') + '"';
};

export async function onRequestGet({ request, env }) {
  const denied = await gate(request, env);
  if (denied) return denied;
  if (!env.RSVP_DB) return json({ error: "The database is not set up yet." }, 503);
  let rows;
  try {
    await ensureTable(env.RSVP_DB);
    rows = (await env.RSVP_DB.prepare("SELECT id, created_at, role, name, answers FROM plan_input ORDER BY id").all()).results || [];
  } catch (err) { console.error("plan input read failed", err); return json({ error: "Could not read the responses." }, 500); }
  const responses = rows.map((r) => {
    let answers = [];
    try { answers = JSON.parse(r.answers) || []; } catch {}
    return { id: r.id, created_at: r.created_at, role: r.role, role_label: ROLE_LABELS[r.role] || r.role, name: r.name, answers };
  });
  if (new URL(request.url).searchParams.get("format") === "csv") {
    const lines = [["Received (UTC)", "Role", "Name", "Question", "Answer"].map(csvCell).join(",")];
    for (const r of responses) for (const a of r.answers) lines.push([r.created_at, r.role_label, r.name, a.q, a.a].map(csvCell).join(","));
    return new Response("﻿" + lines.join("\r\n") + "\r\n", { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": 'attachment; filename="pastoral-plan-input.csv"', "cache-control": "no-store", "x-robots-tag": "noindex" } });
  }
  return json({ responses });
}

export const onRequest = () => new Response("Method not allowed", { status: 405, headers: { Allow: "GET, POST" } });
