// Cloudflare Pages Function: /api/schedules-signup  (public; used by /schedules/ministers/signup/)
// Lets Extraordinary Ministers of Holy Communion and lectors offer to serve at upcoming Masses.
//   GET   -> { parish, times: [{ key: "6-16:00", dow: 6, time: "16:00", title }] }
//            The parish's regular Mass times. No names or contact details ever leave here.
//   POST  { name, email, phone, password, roles: ["Host","Lector"], times: ["6-16:00", "0-09:00"], freq: "often"|"weekly"|"twice"|"monthly", website }
//         The email and password become the person's login for /schedules/ministers/me/; the reply logs them in.
//         (picks: [{ mass, role }] for particular open Masses is also accepted.)
//         -> puts the person straight on the roster (`servers`) with the roles, Mass times and frequency they gave,
//            and leaves a "join" notice for the coordinator. If the coordinator already typed in someone with the same
//            name and no login, that entry is used. They are not placed at any Mass until the coordinator or auto-fill does.

import { MINISTRIES, MAX_TOTAL, load, save } from "./schedules.js";
import { accountExists, findPerson, normEmail, setPassword, startSession, PASSWORD_MIN, maybeRemind } from "./minister.js";

const SLUG = MINISTRIES.ministers;
const ROLES = ["Host", "Lector", "Homebound"];
const DAYS_AHEAD = 70;
const MAX_PENDING = 300;
const PER_MINUTE = 20;
const FREQS = ["often", "weekly", "twice", "monthly"];   // how often they would like to serve
// Used until the coordinator sets the regular Mass times on the schedule page (same as the page's own default).
const DEFAULT_RECURRING = [
  { dow: 6, time: "16:00", title: "Vigil Mass" },
  { dow: 0, time: "09:00", title: "Sunday Mass" },
  { dow: 0, time: "11:00", title: "Sunday Mass" },
];

const json = (body, status = 200, extra = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store", "x-robots-tag": "noindex", ...extra } });

const clean = (v, max) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);

// Today's date in the parish's time zone, as YYYY-MM-DD.
export function parishToday(now = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" })
    .formatToParts(now).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
}
const addDays = (s, n) => { const d = new Date(s + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

// Upcoming Masses with open places, counted by role. Public, so names are never included.
export function openMasses(data, today) {
  const end = addDays(today, DAYS_AHEAD);
  const out = [];
  for (const [id, m] of Object.entries(data.masses || {})) {
    if (!m || typeof m.date !== "string" || m.date < today || m.date > end) continue;
    const open = {};
    for (const s of Array.isArray(m.slots) ? m.slots : []) if (s && !s.sid && ROLES.includes(s.role)) open[s.role] = (open[s.role] || 0) + 1;
    if (Object.keys(open).length) out.push({ id, date: m.date, time: String(m.time || ""), title: clean(m.title, 120), type: String(m.type || ""), open });
  }
  return out.sort((a, b) => (a.date + a.time < b.date + b.time ? -1 : 1));
}

// The regular Mass times people can say they are available for.
export function regularTimes(data) {
  const rec = data.config && Array.isArray(data.config.recurring) ? data.config.recurring : DEFAULT_RECURRING;
  const seen = new Set();
  const out = [];
  for (const r of rec) {
    if (!r || !Number.isInteger(r.dow) || r.dow < 0 || r.dow > 6 || !/^\d{2}:\d{2}$/.test(String(r.time))) continue;
    const key = `${r.dow}-${r.time}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ key, dow: r.dow, time: r.time, title: clean(r.title, 80) });
  }
  out.sort((a, b) => ((a.dow + 1) % 7) - ((b.dow + 1) % 7) || (a.time < b.time ? -1 : 1));
  // Holy days and major feasts (Masses of the "solemn" kind away from the regular times) are one more choice.
  out.push({ key: "holy", dow: null, time: "", title: "Holy days and major feasts" });
  return out;
}

export async function onRequestGet({ request, env, waitUntil }) {
  if (!env.RSVP_DB) return json({ error: "Sign-ups are not set up yet." }, 503);
  // Also the daily wake-up for the availability reminder (see .github/workflows/schedule-reminder.yml).
  try { await maybeRemind(env, request ? new URL(request.url).origin : "https://fatherstoolbox.com", waitUntil); } catch (err) { console.error("reminder check failed", err); }
  try {
    const { data } = await load(env.RSVP_DB, SLUG);
    return json({ parish: clean(data.config && data.config.parish, 120), times: regularTimes(data) });
  } catch (err) { console.error("signup list failed", err); return json({ error: "Could not load the Masses." }, 500); }
}

export async function onRequestPost({ request, env }) {
  if (!env.RSVP_DB) return json({ error: "Sign-ups are not set up yet." }, 503);
  let body = {};
  try { body = await request.json(); } catch {}
  if (body.website) return json({ ok: true }); // honeypot: silently drop bots
  const name = clean(body.name, 100);
  const email = normEmail(body.email);
  const password = String(body.password || "");
  const phone = clean(body.phone, 40);
  const notes = clean(body.notes, 1000);
  const roles = (Array.isArray(body.roles) ? body.roles : []).filter((r) => ROLES.includes(r)).slice(0, 3);
  if (!name) return json({ error: "Please type your name." }, 400);
  if (!phone) return json({ error: "Please give your phone number." }, 400);
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return json({ error: "Please give your email address; you will use it to log in." }, 400);
  if (password.length < PASSWORD_MIN) return json({ error: `Please choose a password of at least ${PASSWORD_MIN} characters.` }, 400);
  try {
    const { data } = await load(env.RSVP_DB, SLUG);
    if (findPerson(data, email).status !== "none" && (await accountExists(env.RSVP_DB, email)))
      return json({ error: "You already have an account with that email. Log in to see your page.", login: true }, 409);
    const allowed = new Set(regularTimes(data).map((t) => t.key));
    const times = [...new Set((Array.isArray(body.times) ? body.times : []).map(String))].filter((k) => allowed.has(k));
    if (!roles.length) return json({ error: "Please choose EMHC, Lector or both." }, 400);
    if (!times.length && allowed.size) return json({ error: "Please choose at least one Mass time you are available for." }, 400);
    const servers = { ...(data.servers || {}) };
    const now = Date.now();
    const recent = Object.values(servers).filter((s) => s && s.joined && now - Date.parse(s.joined) < 60000).length;
    if (recent >= PER_MINUTE) return json({ error: "Many people are signing up right now. Please try again in a minute." }, 429);
    if (Object.keys(servers).length >= MAX_PENDING) return json({ error: "The roster is full. Please contact the coordinator." }, 503);
    const freq = FREQS.includes(body.freq) ? body.freq : "";
    const joined = new Date(now).toISOString();
    const norm = (x) => String(x || "").replace(/\s+/g, " ").trim().toLowerCase();
    // Someone the coordinator already entered (with this login, or by name with no login yet) becomes this person.
    let sid = Object.keys(servers).find((k) => servers[k] && normEmail(servers[k].login) === email)
      || Object.keys(servers).find((k) => servers[k] && !servers[k].login && norm(servers[k].name) === norm(name));
    const contact = [email, phone].join(", ");
    if (sid) {
      // Claiming an entry by name never carries coordinator access with it; only a login the coordinator set up does.
      const o = servers[sid].login ? servers[sid] : { ...servers[sid], coordinator: false };
      servers[sid] = { ...o, login: email, phone, roles: [...new Set([...(Array.isArray(o.roles) ? o.roles : []), ...roles])], avail: times, freq: freq || o.freq || "", contact: o.contact || contact, active: true, joined };
    } else {
      sid = "s-" + now.toString(36) + Math.random().toString(36).slice(2, 7);
      servers[sid] = { name, level: "Commissioned", login: email, phone, roles, avail: times, freq, contact, away: [], notes, active: true, joined };
    }
    const signups = { ...(data.signups || {}) };
    for (const k of Object.keys(signups)) if (normEmail(signups[k] && signups[k].email) === email) delete signups[k];   // an older waiting sign-up
    const nid = "n-" + now.toString(36) + Math.random().toString(36).slice(2, 7);
    const notices = { ...(data.notices || {}), [nid]: { kind: "join", sid, name: servers[sid].name, roles, created: joined } };
    const text = JSON.stringify({ ...data, servers, signups, notices });
    if (text.length > MAX_TOTAL) return json({ error: "The sign-up list is full. Please contact the coordinator." }, 503);
    await save(env.RSVP_DB, SLUG, text);
    await setPassword(env.RSVP_DB, email, password);
    return json({ ok: true, times: times.length }, 200, { "set-cookie": await startSession(env.RSVP_DB, email) });
  } catch (err) { console.error("signup save failed", err); return json({ error: "Could not send your sign-up. Please try again." }, 500); }
}

export const onRequest = () => new Response("Method not allowed", { status: 405, headers: { Allow: "GET, POST" } });
