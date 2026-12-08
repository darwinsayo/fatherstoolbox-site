// Cloudflare Pages Function: /api/minister  (used by /schedules/ministers/me/ and the schedule page)
// Each Extraordinary Minister or lector logs in with their email and password to see their own page.
//   GET                                   -> the logged-in person's page: { status, name, email, phone, roles, avail, away, times, upcoming, open, today, parish }
//                                            open = places still empty at Masses, in the person's own roles (counts only, no names).
//                                            status is "active" (on the roster), "pending" (sign-up not yet added) or "none".
//   POST { action: "login", email, password }
//   POST { action: "logout" }
//   POST { action: "update", phone, avail: ["6-16:00"], away: [{ from, to }] }   (their own record only)
//   POST { action: "password", current, next }
//   POST { action: "setpw", sid, email, password }  with the x-admin-password header: the coordinator sets or resets
//                                                    a minister's password and links the login to that person.
// Accounts and sessions live in RSVP_DB (tables minister_accounts and minister_sessions, created on first use).
// Passwords are stored only as PBKDF2-SHA256 hashes. The session cookie holds a random token; only its hash is stored.

import { MINISTRIES, MAX_TOTAL, load, save, authorized } from "./schedules.js";

const SLUG = MINISTRIES.ministers;
const COOKIE = "ftb_minister";
const SESSION_DAYS = 30;
const ITER = 100000;               // the most Workers' PBKDF2 allows
const MAX_FAILS = 10;              // wrong passwords in a row before a 15-minute pause
const UPCOMING_DAYS = 120;
const DEFAULT_RECURRING = [
  { dow: 6, time: "16:00", title: "Vigil Mass" },
  { dow: 0, time: "09:00", title: "Sunday Mass" },
  { dow: 0, time: "11:00", title: "Sunday Mass" },
];

const enc = new TextEncoder();
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
const clean = (v, max) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);
export const normEmail = (v) => clean(v, 120).toLowerCase();
export const validEmail = (e) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e);
export const PASSWORD_MIN = 8;
const isDate = (s) => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s);

function json(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store", "x-robots-tag": "noindex", ...headers } });
}

export async function ensureAuthTables(db) {
  await db.prepare("CREATE TABLE IF NOT EXISTS minister_accounts (email TEXT PRIMARY KEY, hash TEXT NOT NULL, salt TEXT NOT NULL, fails INTEGER NOT NULL DEFAULT 0, locked_until INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT (datetime('now')))").run();
  await db.prepare("CREATE TABLE IF NOT EXISTS minister_sessions (token TEXT PRIMARY KEY, email TEXT NOT NULL, expires INTEGER NOT NULL)").run();
}

async function pbkdf2(password, saltHex) {
  const key = await crypto.subtle.importKey("raw", enc.encode(String(password)), "PBKDF2", false, ["deriveBits"]);
  const salt = new Uint8Array(saltHex.match(/../g).map((h) => parseInt(h, 16)));
  return hex(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: ITER }, key, 256));
}
const sha = async (s) => hex(await crypto.subtle.digest("SHA-256", enc.encode(s)));
const same = (a, b) => { if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; };

export async function setPassword(db, email, password) {
  await ensureAuthTables(db);
  const salt = hex(crypto.getRandomValues(new Uint8Array(16)));
  const hash = await pbkdf2(password, salt);
  await db.prepare("INSERT INTO minister_accounts (email, hash, salt, fails, locked_until) VALUES (?, ?, ?, 0, 0) ON CONFLICT(email) DO UPDATE SET hash = excluded.hash, salt = excluded.salt, fails = 0, locked_until = 0")
    .bind(email, hash, salt).run();
}

export async function accountExists(db, email) {
  await ensureAuthTables(db);
  return !!(await db.prepare("SELECT email FROM minister_accounts WHERE email = ?").bind(email).first());
}

// Starts a session and returns the Set-Cookie header value.
export async function startSession(db, email) {
  await ensureAuthTables(db);
  const token = hex(crypto.getRandomValues(new Uint8Array(32)));
  const expires = Date.now() + SESSION_DAYS * 86400000;
  await db.prepare("INSERT INTO minister_sessions (token, email, expires) VALUES (?, ?, ?)").bind(await sha(token), email, expires).run();
  await db.prepare("DELETE FROM minister_sessions WHERE expires < ?").bind(Date.now()).run();
  return `${COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}`;
}

function tokenFrom(request) {
  const m = (request.headers.get("cookie") || "").match(new RegExp(`(?:^|;\\s*)${COOKIE}=([0-9a-f]{64})`));
  return m ? m[1] : null;
}

async function sessionEmail(db, request) {
  const t = tokenFrom(request);
  if (!t) return null;
  await ensureAuthTables(db);
  const row = await db.prepare("SELECT email, expires FROM minister_sessions WHERE token = ?").bind(await sha(t)).first();
  return row && row.expires > Date.now() ? row.email : null;
}

// The person on the roster whose login is this email, or the waiting sign-up with this email.
export function findPerson(data, email) {
  const sid = Object.keys(data.servers || {}).find((k) => normEmail(data.servers[k] && data.servers[k].login) === email);
  if (sid) return { status: "active", id: sid, person: data.servers[sid] };
  const uid = Object.keys(data.signups || {}).find((k) => normEmail(data.signups[k] && data.signups[k].email) === email);
  if (uid) return { status: "pending", id: uid, person: data.signups[uid] };
  return { status: "none" };
}

function regularTimes(data) {
  const rec = data.config && Array.isArray(data.config.recurring) ? data.config.recurring : DEFAULT_RECURRING;
  const out = [], seen = new Set();
  for (const r of rec) {
    if (!r || !Number.isInteger(r.dow) || !/^\d{2}:\d{2}$/.test(String(r.time))) continue;
    const key = `${r.dow}-${r.time}`;
    if (!seen.has(key)) { seen.add(key); out.push({ key, dow: r.dow, time: r.time, title: clean(r.title, 80) }); }
  }
  return out.sort((a, b) => ((a.dow + 1) % 7) - ((b.dow + 1) % 7) || (a.time < b.time ? -1 : 1));
}

function today() {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" })
    .formatToParts(new Date()).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
}
const addDays = (s, n) => { const d = new Date(s + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

function page(data, email) {
  const found = findPerson(data, email);
  const base = { status: found.status, email, parish: clean(data.config && data.config.parish, 120), times: regularTimes(data) };
  if (found.status === "none") return base;
  const p = found.person;
  const out = { ...base, name: p.name || "", phone: p.phone || "", roles: Array.isArray(p.roles) ? p.roles : [] };
  if (found.status === "pending") return { ...out, avail: Array.isArray(p.times) ? p.times : [], away: [], upcoming: [], open: [], today: today() };
  const from = today(), to = addDays(from, UPCOMING_DAYS);
  const upcoming = [], open = [];
  const roles = new Set(out.roles);
  // Regular Masses at times the person did not tick are not offered as open to them.
  const avail = Array.isArray(p.avail) ? p.avail : [], regular = new Set(base.times.map((t) => t.key));
  const canMake = (m) => { if (!avail.length) return true; const k = `${new Date(m.date + "T12:00:00Z").getUTCDay()}-${m.time}`; return !regular.has(k) || avail.includes(k); };
  for (const m of Object.values(data.masses || {})) {
    if (!m || !isDate(m.date) || m.date < from || m.date > to) continue;
    const slots = (Array.isArray(m.slots) ? m.slots : []).filter(Boolean);
    const base = { date: m.date, time: String(m.time || ""), title: clean(m.title, 120), type: String(m.type || "") };
    for (const s of slots) if (s.sid === found.id) upcoming.push({ ...base, role: s.role, notes: clean(m.notes, 300) });
    // Open places this person could take: their own roles, at Masses they are not already serving. Counts only, never names.
    if (!slots.some((s) => s.sid === found.id) && canMake(m)) {
      const n = {};
      for (const s of slots) if (!s.sid && roles.has(s.role)) n[s.role] = (n[s.role] || 0) + 1;
      for (const [role, count] of Object.entries(n)) open.push({ ...base, role, count });
    }
  }
  const order = (a, b) => (a.date + a.time < b.date + b.time ? -1 : 1);
  upcoming.sort(order); open.sort(order);
  return { ...out, phone: p.phone || p.contact || "", avail: Array.isArray(p.avail) ? p.avail : [], away: (Array.isArray(p.away) ? p.away : []).filter((a) => (a.to || a.from) >= from), today: from, upcoming, open };
}

export async function onRequestGet({ request, env }) {
  if (!env.RSVP_DB) return json({ error: "Logins are not set up yet." }, 503);
  try {
    const email = await sessionEmail(env.RSVP_DB, request);
    if (!email) return json({ error: "Please log in." }, 401);
    const { data } = await load(env.RSVP_DB, SLUG);
    return json(page(data, email));
  } catch (err) { console.error("minister page failed", err); return json({ error: "Could not load your page." }, 500); }
}

async function login(db, body) {
  const email = normEmail(body.email), password = String(body.password || "");
  await ensureAuthTables(db);
  const row = email && (await db.prepare("SELECT hash, salt, fails, locked_until FROM minister_accounts WHERE email = ?").bind(email).first());
  const now = Date.now();
  if (row && row.locked_until > now) return json({ error: "Too many wrong passwords. Please wait 15 minutes, or ask the coordinator to reset your password." }, 429);
  const ok = row && password && same(await pbkdf2(password, row.salt), row.hash);
  if (!ok) {
    if (row) {
      const fails = row.fails + 1;
      await db.prepare("UPDATE minister_accounts SET fails = ?, locked_until = ? WHERE email = ?").bind(fails >= MAX_FAILS ? 0 : fails, fails >= MAX_FAILS ? now + 15 * 60000 : 0, email).run();
    }
    await new Promise((r) => setTimeout(r, 600));
    return json({ error: "That email and password don't match." }, 401);
  }
  if (row.fails) await db.prepare("UPDATE minister_accounts SET fails = 0 WHERE email = ?").bind(email).run();
  return json({ ok: true }, 200, { "set-cookie": await startSession(db, email) });
}

export async function onRequestPost({ request, env }) {
  const db = env.RSVP_DB;
  if (!db) return json({ error: "Logins are not set up yet." }, 503);
  let body = {};
  try { body = await request.json(); } catch {}
  try {
    if (body.action === "login") return await login(db, body);
    if (body.action === "setpw") return await adminSetPassword(request, env, body);
    const email = await sessionEmail(db, request);
    if (body.action === "logout") {
      const t = tokenFrom(request);
      if (t) { await ensureAuthTables(db); await db.prepare("DELETE FROM minister_sessions WHERE token = ?").bind(await sha(t)).run(); }
      return json({ ok: true }, 200, { "set-cookie": `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0` });
    }
    if (!email) return json({ error: "Please log in." }, 401);
    if (body.action === "password") {
      const next = String(body.next || "");
      if (next.length < PASSWORD_MIN) return json({ error: `Please choose a password of at least ${PASSWORD_MIN} characters.` }, 400);
      const row = await db.prepare("SELECT hash, salt FROM minister_accounts WHERE email = ?").bind(email).first();
      if (!row || !same(await pbkdf2(String(body.current || ""), row.salt), row.hash)) return json({ error: "Your current password is not right." }, 400);
      await setPassword(db, email, next);
      return json({ ok: true });
    }
    if (body.action === "update") return await update(db, email, body);
    return json({ error: "Unknown action." }, 400);
  } catch (err) { console.error("minister action failed", err); return json({ error: "Something went wrong. Please try again." }, 500); }
}

async function update(db, email, body) {
  const { data } = await load(db, SLUG);
  const found = findPerson(data, email);
  if (found.status === "none") return json({ error: "Your name is not on the schedule yet." }, 404);
  const allowed = new Set(regularTimes(data).map((t) => t.key));
  const avail = [...new Set((Array.isArray(body.avail) ? body.avail : []).map(String))].filter((k) => allowed.has(k));
  const phone = clean(body.phone, 40);
  const next = { ...data };
  if (found.status === "pending") {
    next.signups = { ...data.signups, [found.id]: { ...found.person, phone: phone || found.person.phone, times: avail } };
  } else {
    const away = (Array.isArray(body.away) ? body.away : []).slice(0, 60)
      .filter((a) => a && isDate(a.from) && (!a.to || (isDate(a.to) && a.to >= a.from)))
      .map((a) => ({ from: a.from, to: a.to && a.to !== a.from ? a.to : "" }));
    const p = found.person;
    // Keep any past away dates the coordinator entered; replace the upcoming ones with what the person sent.
    const keep = (Array.isArray(p.away) ? p.away : []).filter((a) => (a.to || a.from) < today());
    const person = { ...p, avail, away: [...keep, ...away], phone };
    if (phone !== (p.phone || "")) person.contact = [p.login, phone].filter(Boolean).join(", ");
    next.servers = { ...data.servers, [found.id]: person };
  }
  const text = JSON.stringify(next);
  if (text.length > MAX_TOTAL) return json({ error: "The schedule is full. Please contact the coordinator." }, 503);
  await save(db, SLUG, text);
  return json(page(next, email));
}

async function adminSetPassword(request, env, body) {
  const ok = await authorized(request, env);
  if (ok !== "ok") { await new Promise((r) => setTimeout(r, 600)); return json({ error: "Wrong password." }, 401); }
  const db = env.RSVP_DB;
  const email = normEmail(body.email), password = String(body.password || ""), sid = String(body.sid || "");
  if (!validEmail(email)) return json({ error: "Please give the minister's email address; it is what they log in with." }, 400);
  if (password.length < PASSWORD_MIN) return json({ error: `Please choose a password of at least ${PASSWORD_MIN} characters.` }, 400);
  const { data } = await load(db, SLUG);
  if (!data.servers[sid]) return json({ error: "That minister is not on the roster." }, 404);
  const other = Object.keys(data.servers).find((k) => k !== sid && normEmail(data.servers[k].login) === email);
  if (other) return json({ error: `That email is already the login for ${data.servers[other].name}.` }, 409);
  await setPassword(db, email, password);
  const servers = { ...data.servers, [sid]: { ...data.servers[sid], login: email } };
  const next = { ...data, servers };
  await save(db, SLUG, JSON.stringify(next));
  return json({ ok: true, data: next });
}

export const onRequest = () => new Response("Method not allowed", { status: 405, headers: { Allow: "GET, POST" } });
