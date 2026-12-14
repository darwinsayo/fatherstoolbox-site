// Cloudflare Pages Function: /api/minister  (used by /schedules/ministers/me/ and the schedule page)
// Each Extraordinary Minister or lector logs in with their email and password to see their own page.
//   GET                                   -> the logged-in person's page: { status, name, email, phone, roles, avail, away, times, upcoming, open, today, parish }
//                                            open = places still empty at Masses, in the person's own roles (counts only, no names).
//                                            status is "active" (on the roster), "pending" (sign-up not yet added) or "none".
//   POST { action: "login", email, password }
//   POST { action: "logout" }
//   POST { action: "update", phone, avail: ["6-16:00"], freq, away: [{ from, to }] }   (their own record only; each field optional)
//   POST { action: "cancel", mass, role }   gives up one of their places; tells the coordinator and emails
//                                                    everyone available (Resend, RESEND_API_KEY; from SCHEDULE_FROM or CONTACT_FROM)
//   POST { action: "take", mass, role }              takes an open place in their own role, first come first served
//   POST { action: "password", current, next }
//   POST { action: "read", id }   "I've read this" on an announcement; the coordinator sees who has read it
//   POST { action: "announce", id }  with x-admin-password: emails that announcement to every active minister
//   POST { action: "sendschedule", from, to }  with x-admin-password: emails each minister their dates in that stretch,
//        and the parish secretary (config.secretary) the whole list with a PDF of it attached
//   POST { action: "setpw", sid, email, password }  with the x-admin-password header: the coordinator sets or resets
//                                                    a minister's password and links the login to that person.
// Accounts and sessions live in RSVP_DB (tables minister_accounts and minister_sessions, created on first use).
// Passwords are stored only as PBKDF2-SHA256 hashes. The session cookie holds a random token; only its hash is stored.

import { MINISTRIES, MAX_TOTAL, load, save, authorized, coordinators } from "./schedules.js";
import { makePdf, toBase64 } from "./schedule-pdf.js";

const SLUG = MINISTRIES.ministers;
const COOKIE = "ftb_minister";
const SESSION_DAYS = 30;
const ITER = 100000;               // the most Workers' PBKDF2 allows
const MAX_FAILS = 10;              // wrong passwords in a row before a 15-minute pause
const UPCOMING_DAYS = 550;          // their calendar can be paged well past the current four months
const REMIND_DAYS = 14;             // the availability reminder goes out this long before the schedule ends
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

// Emails end with the coordinator's name (when one is named on the roster) and the parish, and replies go to the coordinator.
export function signOff(data) {
  const parish = clean(data.config && data.config.parish, 120);
  const names = coordinators(data).map((c) => clean(c.name, 100)).filter(Boolean);
  return [...(names.length ? [`${names.join(" and ")}, ${names.length > 1 ? "coordinators" : "coordinator"}`] : []), parish ? `${parish} · Extraordinary Ministers and Lectors` : "Extraordinary Ministers and Lectors"];
}
export function replyTo(data) {
  const to = coordinators(data).map((c) => c.email).filter(validEmail);
  return to.length ? { reply_to: to } : {};
}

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
  out.sort((a, b) => ((a.dow + 1) % 7) - ((b.dow + 1) % 7) || (a.time < b.time ? -1 : 1));
  out.push({ key: "holy", dow: null, time: "", title: "Holy days and major feasts" });
  return out;
}

// Whether someone who ticked these times can serve this Mass. Nothing ticked means any time.
// Regular Mass times need that time ticked; holy days and feasts (kind "solemn") need "holy" ticked.
export function availableFor(avail, m, regular) {
  if (!Array.isArray(avail) || !avail.length) return true;
  const key = `${new Date(m.date + "T12:00:00Z").getUTCDay()}-${m.time}`;
  if (regular.has(key)) return avail.includes(key);
  if (m.type === "solemn") return avail.includes("holy");
  return true;
}

// Announcements still showing (no end date, or ending today or later), newest first.
// `read` says whether this person has pressed "I've read this" (kept as announcements[id].reads[their id]).
function currentAnnouncements(data, who) {
  const t = today();
  return Object.entries(data.announcements || {}).filter(([, a]) => a && (!a.until || a.until >= t))
    .sort(([, a], [, b]) => String(b.created).localeCompare(String(a.created)))
    .map(([id, a]) => ({ id, by: clean(a.by, 100), title: clean(a.title, 150), text: String(a.text || "").slice(0, 4000), created: a.created || "", read: !!(who && a.reads && a.reads[who]) }));
}

function today() {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" })
    .formatToParts(new Date()).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
}
const addDays = (s, n) => { const d = new Date(s + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

function page(data, email) {
  const found = findPerson(data, email);
  const base = { status: found.status, email, parish: clean(data.config && data.config.parish, 120), times: regularTimes(data), announcements: currentAnnouncements(data, found.id) };
  if (found.status === "none") return base;
  const p = found.person;
  const out = { ...base, coordinator: found.status === "active" && coordinators(data).some((c) => c.id === found.id), name: p.name || "", phone: p.phone || "", roles: Array.isArray(p.roles) ? p.roles : [], freq: p.freq || "" };
  if (found.status === "pending") return { ...out, avail: Array.isArray(p.times) ? p.times : [], away: [], upcoming: [], open: [], today: today() };
  const from = today(), to = addDays(from, UPCOMING_DAYS);
  const upcoming = [], open = [];
  const roles = new Set(out.roles);
  // Regular Masses at times the person did not tick are not offered as open to them.
  // Holy days and major feasts (kind "solemn") are open to everyone in the role, whatever they ticked.
  const avail = Array.isArray(p.avail) ? p.avail : [], regular = new Set(base.times.map((t) => t.key));
  const canMake = (m) => m.type === "solemn" || availableFor(avail, m, regular);
  for (const [mid, m] of Object.entries(data.masses || {})) {
    if (!m || !isDate(m.date) || m.date < from || m.date > to) continue;
    const slots = (Array.isArray(m.slots) ? m.slots : []).filter(Boolean);
    const base = { date: m.date, time: String(m.time || ""), title: clean(m.title, 120), type: String(m.type || "") };
    for (const s of slots) if (s.sid === found.id) upcoming.push({ ...base, id: mid, role: s.role, notes: clean(m.notes, 300), readings: readingsUrl(m) });
    // Open places this person could take: their own roles, at Masses they are not already serving. Counts only, never names.
    if (!slots.some((s) => s.sid === found.id) && canMake(m) && !awayOn(p, m.date)) {
      const n = {};
      for (const s of slots) if (!s.sid && roles.has(s.role)) n[s.role] = (n[s.role] || 0) + 1;
      for (const [role, count] of Object.entries(n)) open.push({ ...base, id: mid, role, count });
    }
  }
  const order = (a, b) => (a.date + a.time < b.date + b.time ? -1 : 1);
  upcoming.sort(order); open.sort(order);
  return { ...out, phone: p.phone || p.contact || "", avail: Array.isArray(p.avail) ? p.avail : [], away: (Array.isArray(p.away) ? p.away : []).filter((a) => (a.to || a.from) >= from), today: from, upcoming, open };
}

export async function onRequestGet({ request, env, waitUntil }) {
  if (!env.RSVP_DB) return json({ error: "Logins are not set up yet." }, 503);
  try { await maybeRemind(env, new URL(request.url).origin, waitUntil); } catch (err) { console.error("reminder check failed", err); }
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

export async function onRequestPost({ request, env, waitUntil }) {
  const db = env.RSVP_DB;
  if (!db) return json({ error: "Logins are not set up yet." }, 503);
  let body = {};
  try { body = await request.json(); } catch {}
  try {
    if (body.action === "login") return await login(db, body);
    if (body.action === "setpw") return await adminSetPassword(request, env, body);
    if (body.action === "announce") return await adminAnnounce(request, env, body);
    if (body.action === "sendschedule") return await adminSendSchedule(request, env, body);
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
    if (body.action === "cancel") return await cancel(db, email, body, { env, origin: new URL(request.url).origin, waitUntil });
    if (body.action === "take") return await take(db, email, body);
    if (body.action === "read") return await markRead(db, email, body);
    return json({ error: "Unknown action." }, 400);
  } catch (err) { console.error("minister action failed", err); return json({ error: "Something went wrong. Please try again." }, 500); }
}

async function update(db, email, body) {
  const { data } = await load(db, SLUG);
  const found = findPerson(data, email);
  if (found.status === "none") return json({ error: "Your name is not on the schedule yet." }, 404);
  const allowed = new Set(regularTimes(data).map((t) => t.key));
  // Only the fields sent are changed, so the calendar can save away days alone.
  const has = (k) => Object.prototype.hasOwnProperty.call(body, k);
  const avail = [...new Set((Array.isArray(body.avail) ? body.avail : []).map(String))].filter((k) => allowed.has(k));
  const phone = clean(body.phone, 40);
  const freq = ["often", "weekly", "twice", "monthly"].includes(body.freq) ? body.freq : "";
  const next = { ...data };
  if (found.status === "pending") {
    const u = found.person;
    next.signups = { ...data.signups, [found.id]: { ...u, phone: has("phone") && phone ? phone : u.phone, times: has("avail") ? avail : u.times, freq: has("freq") ? freq : u.freq } };
  } else {
    const away = (Array.isArray(body.away) ? body.away : []).slice(0, 60)
      .filter((a) => a && isDate(a.from) && (!a.to || (isDate(a.to) && a.to >= a.from)))
      .map((a) => ({ from: a.from, to: a.to && a.to !== a.from ? a.to : "" }));
    const p = found.person;
    // Keep any past away dates the coordinator entered; replace the upcoming ones with what the person sent.
    const keep = (Array.isArray(p.away) ? p.away : []).filter((a) => (a.to || a.from) < today());
    const person = { ...p };
    if (has("avail")) person.avail = avail;
    if (has("away")) person.away = [...keep, ...away];
    if (has("phone")) person.phone = phone;
    if (has("freq")) person.freq = freq;
    if (has("phone") && phone !== (p.phone || "")) person.contact = [p.login, phone].filter(Boolean).join(", ");
    next.servers = { ...data.servers, [found.id]: person };
  }
  const text = JSON.stringify(next);
  if (text.length > MAX_TOTAL) return json({ error: "The schedule is full. Please contact the coordinator." }, 503);
  await save(db, SLUG, text);
  return json(page(next, email));
}

// A minister cancels one place they were given: the place opens again, the day is marked as away so
// auto-fill does not put them back, and a notice goes to the coordinator on the schedule page.
async function cancel(db, email, body, ctx = {}) {
  const { data } = await load(db, SLUG);
  const found = findPerson(data, email);
  if (found.status !== "active") return json({ error: "Your name is not on the schedule yet." }, 404);
  const id = String(body.mass || ""), m = data.masses[id];
  const i = m && Array.isArray(m.slots) ? m.slots.findIndex((s) => s && s.sid === found.id && (!body.role || s.role === body.role)) : -1;
  if (i < 0) return json({ error: "You are not scheduled at that Mass any more." }, 404);
  if (m.date < today()) return json({ error: "That Mass has already passed." }, 400);
  const role = m.slots[i].role;
  const slots = m.slots.map((s, k) => (k === i ? { ...s, sid: "" } : s));
  const p = found.person, away = Array.isArray(p.away) ? p.away : [];
  const isAway = away.some((a) => m.date >= a.from && m.date <= (a.to || a.from));
  const now = Date.now();
  const hours = (Date.parse(`${m.date}T${/^\d{2}:\d{2}$/.test(m.time || "") ? m.time : "12:00"}:00-05:00`) - now) / 3600000;
  const nid = "n-" + now.toString(36) + Math.random().toString(36).slice(2, 6);
  const next = {
    ...data,
    masses: { ...data.masses, [id]: { ...m, slots } },
    servers: { ...data.servers, [found.id]: isAway ? p : { ...p, away: [...away, { from: m.date, to: "" }] } },
    notices: { ...(data.notices || {}), [nid]: { kind: "cancel", sid: found.id, name: p.name || "", mass: id, date: m.date, time: String(m.time || ""), title: clean(m.title, 120), role, short: hours < 48, created: new Date(now).toISOString() } },
  };
  // Tell everyone who could take the place. First to press "Take" gets it.
  const who = ctx.env && ctx.env.RESEND_API_KEY ? eligibleFor(next, id, role, found.id) : [];
  next.notices[nid].told = who.length;
  const text = JSON.stringify(next);
  if (text.length > MAX_TOTAL) return json({ error: "The schedule is full. Please contact the coordinator." }, 503);
  await save(db, SLUG, text);
  if (who.length) {
    const sending = sendOpenings(ctx.env, ctx.origin, next, id, role, who).catch((e) => console.error("opening emails failed", e));
    if (ctx.waitUntil) ctx.waitUntil(sending); else await sending;
  }
  return json({ ...page(next, email), told: who.length });
}

const emailOf = (s) => normEmail(s.login) || normEmail((String(s.contact || "").match(/[^\s,;<>]+@[^\s,;<>]+\.[^\s,;<>]+/) || [""])[0]);
const awayOn = (s, d) => (Array.isArray(s.away) ? s.away : []).some((a) => a && d >= a.from && d <= (a.to || a.from));

// Active ministers with an email who serve in this role, are not away that day, can make that time,
// and are not already at that Mass or at another Mass that day.
export function eligibleFor(data, mid, role, exceptSid) {
  const m = data.masses[mid];
  if (!m) return [];
  const regular = new Set(regularTimes(data).map((t) => t.key));
  const busy = new Set();
  for (const x of Object.values(data.masses)) if (x && x.date === m.date) for (const s of x.slots || []) if (s && s.sid) busy.add(s.sid);
  const out = [];
  for (const [sid, s] of Object.entries(data.servers || {})) {
    if (!s || sid === exceptSid || s.active === false || busy.has(sid)) continue;
    if (!(Array.isArray(s.roles) && s.roles.includes(role)) || awayOn(s, m.date)) continue;
    if (m.type !== "solemn" && !availableFor(s.avail, m, regular)) continue;   // holy days go to everyone in the role
    const email = emailOf(s);
    if (validEmail(email)) out.push({ sid, name: s.name || "", email });
  }
  return out;
}

// The USCCB daily readings page for a Mass. An evening Mass on Saturday, on Christmas Eve, or named a Vigil
// takes the next day's readings (the USCCB Christmas page then lists the Vigil, Night, Dawn and Day readings).
export function readingsUrl(m) {
  let d = m.date;
  const evening = /^\d{2}:\d{2}$/.test(m.time || "") && m.time >= "14:00";
  const wd = new Date(d + "T12:00:00Z").getUTCDay();
  if (evening && (wd === 6 || d.slice(5) === "12-24" || /vigil/i.test(m.title || ""))) d = addDays(d, 1);
  return `https://bible.usccb.org/bible/readings/${d.slice(5, 7)}${d.slice(8, 10)}${d.slice(2, 4)}.cfm`;
}

const ROLE_NAMES = { Host: "Extraordinary Minister (EMHC)", Lector: "Lector", Cup: "Precious Blood", Homebound: "Homebound visit" };
function niceWhen(m) {
  const d = new Date(m.date + "T12:00:00Z");
  const day = d.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });
  let time = "";
  if (/^\d{2}:\d{2}$/.test(m.time || "")) { let [h, mi] = m.time.split(":").map(Number); const ap = h >= 12 ? "PM" : "AM"; h = h % 12 || 12; time = `${h}:${String(mi).padStart(2, "0")} ${ap}`; }
  return { day, time };
}

// One email per person (nobody sees anyone else's address), sent through Resend's batch API.
async function sendOpenings(env, origin, data, mid, role, who) {
  const m = data.masses[mid], { day, time } = niceWhen(m);
  const parish = clean(data.config && data.config.parish, 120);
  const what = `${ROLE_NAMES[role] || role} at the ${time ? time + " " : ""}${m.title || "Mass"}, ${day}`;
  const link = `${origin}/schedules/ministers/me/?take=${encodeURIComponent(mid)}&role=${encodeURIComponent(role)}`;
  const from = env.SCHEDULE_FROM || env.CONTACT_FROM || "Father's Tool Box <hello@fatherstoolbox.com>";
  for (let i = 0; i < who.length; i += 100) {
    const batch = who.slice(i, i + 100).map((p) => ({
      from, to: [p.email], ...replyTo(data),
      subject: `Can you serve? ${ROLE_NAMES[role] || role}, ${day}`,
      text: [
        `Dear ${p.name.split(" ")[0] || "friend"},`,
        "",
        `A place has opened: ${what}.`,
        "",
        "If you can take it, press this link and log in. The first person to take it gets it:",
        link,
        "",
        "If someone has already taken it, the page will say so. Thank you for your service.",
        "",
        ...signOff(data),
      ].join("\n"),
    }));
    const res = await fetch("https://api.resend.com/emails/batch", {
      method: "POST",
      headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify(batch),
    });
    if (!res.ok) console.error("Resend batch error", res.status, await res.text());
  }
}

// First come, first served: a minister takes an open place in one of their roles.
async function take(db, email, body) {
  const { data } = await load(db, SLUG);
  const found = findPerson(data, email);
  if (found.status !== "active") return json({ error: "Your name is not on the schedule yet." }, 404);
  const id = String(body.mass || ""), m = data.masses[id], role = String(body.role || "");
  if (!m) return json({ error: "That Mass is no longer on the schedule." }, 404);
  if (m.date < today()) return json({ error: "That Mass has already passed." }, 400);
  const p = found.person;
  if (!(Array.isArray(p.roles) && p.roles.includes(role))) return json({ error: "That place is for a role you are not set up for. Please speak to the coordinator." }, 400);
  const slots = Array.isArray(m.slots) ? m.slots : [];
  if (slots.some((s) => s && s.sid === found.id)) return json({ error: "You are already serving at that Mass." }, 409);
  const i = slots.findIndex((s) => s && s.role === role && !s.sid);
  if (i < 0) return json({ error: "Thank you! Someone has already taken that place.", taken: true }, 409);
  const now = Date.now(), nid = "n-" + now.toString(36) + Math.random().toString(36).slice(2, 6);
  // Taking a place on a day they had marked away clears that one day.
  const away = (Array.isArray(p.away) ? p.away : []).flatMap((a) => {
    const to = a.to || a.from;
    if (!a || m.date < a.from || m.date > to) return [a];
    const out = [], dd = (s, n) => { const d = new Date(s + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
    if (a.from < m.date) out.push({ from: a.from, to: dd(m.date, -1) === a.from ? "" : dd(m.date, -1) });
    if (m.date < to) out.push({ from: dd(m.date, 1), to: dd(m.date, 1) === to ? "" : to });
    return out;
  });
  const next = {
    ...data,
    masses: { ...data.masses, [id]: { ...m, slots: slots.map((s, k) => (k === i ? { ...s, sid: found.id } : s)) } },
    servers: { ...data.servers, [found.id]: { ...p, away } },
    notices: { ...(data.notices || {}), [nid]: { kind: "take", sid: found.id, name: p.name || "", mass: id, date: m.date, time: String(m.time || ""), title: clean(m.title, 120), role, created: new Date(now).toISOString() } },
  };
  await save(db, SLUG, JSON.stringify(next));
  return json(page(next, email));
}

async function markRead(db, email, body) {
  const { data } = await load(db, SLUG);
  const found = findPerson(data, email);
  if (!found.id) return json({ error: "We could not find you on the schedule." }, 404);
  const id = String(body.id || ""), a = (data.announcements || {})[id];
  if (!a) return json({ error: "That announcement has been taken down." }, 404);
  if (a.reads && a.reads[found.id]) return json(page(data, email));
  const next = { ...data, announcements: { ...data.announcements, [id]: { ...a, reads: { ...(a.reads || {}), [found.id]: new Date().toISOString() } } } };
  await save(db, SLUG, JSON.stringify(next));
  return json(page(next, email));
}

// The current schedule period (config.period { from, to }, set on the schedule page). Two weeks before it
// ends, every active minister with an email is asked once to update their availability for the next one.
// Called from the public GETs (and so by the daily GitHub Actions wake-up, .github/workflows/schedule-reminder.yml).
export async function maybeRemind(env, origin, waitUntil, t = today()) {
  const db = env.RSVP_DB;
  if (!db || !env.RESEND_API_KEY) return { sent: 0, why: "email not set up" };
  const { data } = await load(db, SLUG);
  const weekend = await remindWeekend(env, origin, waitUntil, data, t);
  const out = await remindAvailability(env, origin, waitUntil, data, t);
  return { ...out, weekend };
}

// Records that a reminder went out; only the first caller for a key gets true, so each is sent once.
async function claim(db, key) {
  await db.prepare("CREATE TABLE IF NOT EXISTS schedule_reminders (slug TEXT NOT NULL, period_to TEXT NOT NULL, sent_at TEXT NOT NULL DEFAULT (datetime('now')), sent INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (slug, period_to))").run();
  const r = await db.prepare("INSERT INTO schedule_reminders (slug, period_to) VALUES (?, ?) ON CONFLICT DO NOTHING").bind(SLUG, key).run();
  return !!(r && r.meta && r.meta.changes === 1);
}

async function remindAvailability(env, origin, waitUntil, data, t) {
  const db = env.RSVP_DB;
  const p = data.config && data.config.period;
  if (!p || !isDate(p.to)) return { sent: 0, why: "no period" };
  if (t < addDays(p.to, -REMIND_DAYS) || t > p.to) return { sent: 0, why: "not due" };
  if (!(await claim(db, p.to))) return { sent: 0, why: "already sent" };
  const who = [];
  for (const s of Object.values(data.servers || {})) {
    if (!s || s.active === false || s.sample) continue;
    const email = emailOf(s);
    if (validEmail(email) && !who.some((w) => w.email === email)) who.push({ name: s.name || "", email });
  }
  const sending = sendReminders(env, origin, data, p, who);
  if (waitUntil) waitUntil(sending.catch((e) => console.error("reminder failed", e))); else await sending;
  return { sent: who.length };
}

// Every Friday: each person serving on Saturday or Sunday gets one email listing their Masses that weekend.
export async function remindWeekend(env, origin, waitUntil, data, t) {
  if (new Date(t + "T12:00:00Z").getUTCDay() !== 5) return 0;
  const days = [addDays(t, 1), addDays(t, 2)];
  const mine = {};
  for (const [mid, m] of Object.entries(data.masses || {})) {
    if (!m || !days.includes(m.date)) continue;
    for (const s of m.slots || []) if (s && s.sid && data.servers[s.sid]) (mine[s.sid] ||= []).push({ mid, ...m, role: s.role });
  }
  const who = Object.entries(mine).map(([sid, list]) => ({ s: data.servers[sid], list: list.sort((a, b) => (a.date + a.time < b.date + b.time ? -1 : 1)) }))
    .filter((x) => !x.s.sample && validEmail(emailOf(x.s)));
  if (!who.length || !(await claim(env.RSVP_DB, "weekend:" + t))) return 0;
  const from = env.SCHEDULE_FROM || env.CONTACT_FROM || "Father's Tool Box <hello@fatherstoolbox.com>";
  const parish = clean(data.config && data.config.parish, 120);
  const emails = who.map(({ s, list }) => ({
    from, to: [emailOf(s)], ...replyTo(data),
    subject: list.length === 1 ? `You are serving this weekend: ${niceWhen(list[0]).day}` : "You are serving this weekend",
    text: [
      `Dear ${String(s.name || "").split(" ")[0] || "friend"},`,
      "",
      "A reminder that you are serving this weekend:",
      ...list.flatMap((m) => { const w = niceWhen(m); return [`  ${w.day}, ${w.time ? w.time + " " : ""}${m.title || "Mass"}: ${ROLE_NAMES[m.role] || m.role}${m.notes ? ` (${clean(m.notes, 200)})` : ""}`, ...(m.role === "Lector" ? [`    The readings: ${readingsUrl(m)}`] : [])]; }),
      "",
      "If you can no longer serve, please cancel on your page as soon as you can, so someone else can take your place:",
      `${origin}/schedules/ministers/me/`,
      "",
      "Thank you for your service.",
      "",
      ...signOff(data),
    ].join("\n"),
  }));
  const sending = (async () => {
    for (let i = 0; i < emails.length; i += 100) {
      const res = await fetch("https://api.resend.com/emails/batch", { method: "POST", headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json" }, body: JSON.stringify(emails.slice(i, i + 100)) });
      if (!res.ok) console.error("Resend batch error", res.status, await res.text());
    }
  })();
  if (waitUntil) waitUntil(sending.catch((e) => console.error("weekend reminder failed", e))); else await sending;
  return emails.length;
}

async function sendReminders(env, origin, data, p, who) {
  const from = env.SCHEDULE_FROM || env.CONTACT_FROM || "Father's Tool Box <hello@fatherstoolbox.com>";
  const parish = clean(data.config && data.config.parish, 120);
  const nice = (d) => new Date(d + "T12:00:00Z").toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
  const nextFrom = addDays(p.to, 1);
  const link = `${origin}/schedules/ministers/me/`;
  for (let i = 0; i < who.length; i += 100) {
    const batch = who.slice(i, i + 100).map((w) => ({
      from, to: [w.email], ...replyTo(data),
      subject: "Please update your availability for the next schedule",
      text: [
        `Dear ${w.name.split(" ")[0] || "friend"},`,
        "",
        `The current schedule ends on ${nice(p.to)}. The next one starts on ${nice(nextFrom)}, and it will be made soon.`,
        "",
        "Please log in to your page, mark any days you can't serve, and check your Mass times and how often you would like to serve:",
        link,
        "",
        "Thank you for your service.",
        "",
        ...signOff(data),
      ].join("\n"),
    }));
    const res = await fetch("https://api.resend.com/emails/batch", {
      method: "POST",
      headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify(batch),
    });
    if (!res.ok) console.error("Resend batch error", res.status, await res.text());
  }
}

// The coordinator emails one announcement to every active minister with an email (once per announcement).
async function adminAnnounce(request, env, body) {
  if ((await authorized(request, env)) !== "ok") { await new Promise((r) => setTimeout(r, 600)); return json({ error: "Wrong password." }, 401); }
  if (!env.RESEND_API_KEY) return json({ error: "Email is not set up on the site yet." }, 503);
  const db = env.RSVP_DB;
  const { data } = await load(db, SLUG);
  const id = String(body.id || ""), a = (data.announcements || {})[id];
  if (!a) return json({ error: "That announcement is not saved yet." }, 404);
  if (a.emailed) return json({ error: "That announcement was already emailed." }, 409);
  const who = [];
  for (const s of Object.values(data.servers || {})) {
    if (!s || s.active === false || s.sample) continue;
    const e = emailOf(s);
    if (validEmail(e) && !who.some((w) => w.email === e)) who.push({ name: s.name || "", email: e });
  }
  const from = env.SCHEDULE_FROM || env.CONTACT_FROM || "Father's Tool Box <hello@fatherstoolbox.com>";
  const parish = clean(data.config && data.config.parish, 120);
  const link = `${new URL(request.url).origin}/schedules/ministers/me/`;
  const emails = who.map((w) => ({
    from, to: [w.email], ...replyTo(data), subject: clean(a.title, 150) || "An announcement for ministers and lectors",
    text: [`Dear ${w.name.split(" ")[0] || "friend"},`, "", String(a.text || ""), "", `Your page: ${link}`, "", ...signOff(data)].join("\n"),
  }));
  for (let i = 0; i < emails.length; i += 100) {
    const res = await fetch("https://api.resend.com/emails/batch", { method: "POST", headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json" }, body: JSON.stringify(emails.slice(i, i + 100)) });
    if (!res.ok) { console.error("Resend batch error", res.status, await res.text()); return json({ error: "The email service did not accept the emails. Please try again later." }, 502); }
  }
  const fresh = (await load(db, SLUG)).data;
  const next = { ...fresh, announcements: { ...fresh.announcements, [id]: { ...fresh.announcements[id], emailed: who.length, emailed_at: new Date().toISOString() } } };
  await save(db, SLUG, JSON.stringify(next));
  return json({ ok: true, emailed: who.length, data: next });
}

// Once the schedule is filled, the coordinator sends it out: each minister gets their own dates,
// and the parish secretary gets the whole list (by date and by minister) with a PDF attached.
const isDay = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ""));
const niceDate = (d) => new Date(d + "T12:00:00Z").toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
const SHORT_ROLE = { Host: "EMHC", Lector: "Lector", Cup: "Precious Blood", Homebound: "Homebound visit" };

export function scheduleIn(data, from, to) {
  const list = Object.entries(data.masses || {}).filter(([, m]) => m && m.date >= from && m.date <= to)
    .map(([id, m]) => ({ id, ...m })).sort((a, b) => (a.date + (a.time || "") < b.date + (b.time || "") ? -1 : 1));
  const name = (sid) => (sid && data.servers[sid] && data.servers[sid].name) || "";
  const byMass = list.map((m) => {
    const roles = [];
    for (const s of m.slots || []) {
      if (!s) continue;
      let r = roles.find((x) => x.role === s.role);
      if (!r) roles.push((r = { role: s.role, names: [], open: 0 }));
      if (name(s.sid)) r.names.push(name(s.sid)); else r.open++;
    }
    return { m, roles };
  });
  const mine = {};
  for (const m of list) for (const s of m.slots || []) if (s && s.sid && data.servers[s.sid]) (mine[s.sid] ||= []).push({ ...m, role: s.role });
  return { list, byMass, mine };
}

export function schedulePdf(data, from, to, opts = {}) {
  const { byMass, mine } = scheduleIn(data, from, to);
  const parish = clean(data.config && data.config.parish, 120);
  const blocks = [];
  const k = opts.big ? 1.25 : 1;   // the sacristy copies are read from a step away
  let day = "";
  for (const { m, roles } of byMass) {
    const w = niceWhen(m);
    if (m.date !== day) { day = m.date; blocks.push({ text: w.day, size: 13 * k, bold: true, gap: 12 * k, rule: true, keep: 30 * k }); }
    blocks.push({ text: `${w.time ? w.time + "  " : ""}${m.title || "Mass"}${m.notes ? "  (" + clean(m.notes, 120) + ")" : ""}`, size: 10.5 * k, bold: true, gap: 4 * k, indent: 8, keep: 14 * k });
    for (const r of roles) {
      const who = [...r.names, ...Array(r.open).fill("OPEN")].join(", ");
      blocks.push({ text: `${SHORT_ROLE[r.role] || r.role}: ${who || "none"}`, size: 10 * k, indent: 20, gap: 1 });
    }
  }
  if (!byMass.length) blocks.push({ text: "No Masses are scheduled in these dates.", size: 11 });
  const people = Object.entries(mine).map(([sid, l]) => ({ s: data.servers[sid], l })).sort((a, b) => String(a.s.name).localeCompare(String(b.s.name)));
  if (people.length && opts.byMinister !== false) {
    blocks.push({ text: "By minister", size: 16, bold: true, gap: 26, rule: true, keep: 40 });
    for (const { s, l } of people) {
      blocks.push({ text: `${s.name}  (${l.length} ${l.length === 1 ? "time" : "times"})`, size: 10.5, bold: true, gap: 8, keep: 14 });
      blocks.push({ text: l.map((m) => { const w = niceWhen(m); return `${w.day.replace(/^\w+, /, "")} ${w.time} ${SHORT_ROLE[m.role] || m.role}`; }).join(";  "), size: 9.5, indent: 12, gap: 1, grey: false });
    }
  }
  return makePdf({
    title: opts.title || (parish ? `${parish}: Ministers and Lectors` : "Extraordinary Ministers and Lectors"),
    subtitle: opts.subtitle || `Schedule from ${niceDate(from)} to ${niceDate(to)}`,
    footer: parish || "Extraordinary Ministers and Lectors",
    blocks,
  });
}

// One master list for the whole stretch, then one PDF for each month to post in the sacristy (Darwin, Dec 2026).
export function scheduleAttachments(data, from, to) {
  const parish = clean(data.config && data.config.parish, 120);
  const out = [{ filename: `master-list-${from}-to-${to}.pdf`, content: toBase64(schedulePdf(data, from, to, { subtitle: `Master list, ${niceDate(from)} to ${niceDate(to)}` })) }];
  for (let ym = from.slice(0, 7); ym <= to.slice(0, 7); ) {
    const first = ym + "-01" < from ? from : ym + "-01";
    const [y, mo] = ym.split("-").map(Number);
    const nextYm = mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, "0")}`;
    const lastDay = addDays(nextYm + "-01", -1), last = lastDay > to ? to : lastDay;
    const month = new Date(ym + "-15T12:00:00Z").toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
    if (Object.values(data.masses || {}).some((m) => m && m.date >= first && m.date <= last))
      out.push({ filename: `sacristy-${month.toLowerCase().replace(" ", "-")}.pdf`, content: toBase64(schedulePdf(data, first, last, { byMinister: false, big: true, title: month, subtitle: parish ? `${parish} · Extraordinary Ministers and Lectors` : "Extraordinary Ministers and Lectors" })) });
    ym = nextYm;
  }
  return out;
}

async function adminSendSchedule(request, env, body) {
  if ((await authorized(request, env)) !== "ok") { await new Promise((r) => setTimeout(r, 600)); return json({ error: "Wrong password." }, 401); }
  if (!env.RESEND_API_KEY) return json({ error: "Email is not set up on the site yet." }, 503);
  const from = String(body.from || ""), to = String(body.to || "");
  if (!isDay(from) || !isDay(to) || to < from) return json({ error: "Please choose the dates to send." }, 400);
  const db = env.RSVP_DB;
  const { data } = await load(db, SLUG);
  const origin = new URL(request.url).origin;
  const parish = clean(data.config && data.config.parish, 120);
  const sign = signOff(data).join("\n");
  const sender = env.SCHEDULE_FROM || env.CONTACT_FROM || "Father's Tool Box <hello@fatherstoolbox.com>";
  const { byMass, mine } = scheduleIn(data, from, to);
  if (!byMass.length) return json({ error: "There are no Masses in those dates." }, 400);
  const span = `${niceDate(from)} to ${niceDate(to)}`;

  const emails = [];
  for (const [sid, list] of Object.entries(mine)) {
    const s = data.servers[sid], e = emailOf(s);
    if (!s || s.sample || s.active === false || !validEmail(e) || emails.some((x) => x.to[0] === e)) continue;
    emails.push({
      from: sender, to: [e], ...replyTo(data),
      subject: `Your serving schedule, ${niceDate(from).replace(/,.*/, "")} to ${niceDate(to).replace(/,.*/, "")}`,
      text: [
        `Dear ${String(s.name || "").split(" ")[0] || "friend"},`,
        "",
        `Here are the Masses you are scheduled to serve from ${span}:`,
        "",
        ...list.flatMap((m) => { const w = niceWhen(m); return [`  ${w.day}, ${w.time ? w.time + " " : ""}${m.title || "Mass"}: ${ROLE_NAMES[m.role] || m.role}${m.notes ? ` (${clean(m.notes, 200)})` : ""}`, ...(m.role === "Lector" ? [`    The readings: ${readingsUrl(m)}`] : [])]; }),
        "",
        "Your page shows these on your calendar. If you can't make one, please cancel there as soon as you can, so someone else can take your place:",
        `${origin}/schedules/ministers/me/`,
        "",
        "Thank you for your service.",
        "",
        sign,
      ].join("\n"),
    });
  }
  for (let i = 0; i < emails.length; i += 100) {
    const res = await fetch("https://api.resend.com/emails/batch", { method: "POST", headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json" }, body: JSON.stringify(emails.slice(i, i + 100)) });
    if (!res.ok) { console.error("Resend batch error", res.status, await res.text()); return json({ error: "The email service did not accept the emails. Please try again later." }, 502); }
  }

  // The secretary's copy: the whole schedule in the email, and the same as a PDF to print or file.
  const secretary = normEmail(data.config && data.config.secretary);
  let toSecretary = false;
  if (validEmail(secretary)) {
    const lines = [];
    let day = "";
    for (const { m, roles } of byMass) {
      const w = niceWhen(m);
      if (m.date !== day) { day = m.date; lines.push("", w.day.toUpperCase()); }
      lines.push(`  ${w.time ? w.time + " " : ""}${m.title || "Mass"}`);
      for (const r of roles) lines.push(`    ${SHORT_ROLE[r.role] || r.role}: ${[...r.names, ...Array(r.open).fill("OPEN")].join(", ")}`);
    }
    const open = byMass.reduce((n, x) => n + x.roles.reduce((k, r) => k + r.open, 0), 0);
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST", headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: sender, to: [secretary], ...replyTo(data),
        subject: `Ministers and Lectors schedule, ${span}`,
        text: [
          "Hello,",
          "",
          `Here is the schedule of Extraordinary Ministers and Lectors from ${span}. Attached are the master list for the whole stretch (with each minister's dates at the end) and a PDF for each month to post in the sacristy.`,
          `${byMass.length} Masses, ${Object.keys(mine).length} ministers serving${open ? `, ${open} ${open === 1 ? "place" : "places"} still open` : ""}.`,
          ...lines,
          "",
          sign,
        ].join("\n"),
        attachments: scheduleAttachments(data, from, to),
      }),
    });
    if (!res.ok) console.error("Resend secretary email error", res.status, await res.text());
    toSecretary = res.ok;
  }

  const fresh = (await load(db, SLUG)).data;
  const next = { ...fresh, config: { ...(fresh.config || {}), sent: { from, to, at: new Date().toISOString(), ministers: emails.length, secretary: toSecretary ? secretary : "" } } };
  await save(db, SLUG, JSON.stringify(next));
  return json({ ok: true, emailed: emails.length, secretary: toSecretary ? secretary : "", secretaryFailed: validEmail(secretary) && !toSecretary, data: next });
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
