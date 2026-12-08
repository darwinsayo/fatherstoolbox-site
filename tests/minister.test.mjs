// Checks the ministers' own login and page (functions/api/minister.js). Run: node --no-warnings tests/minister.test.mjs
import { onRequestGet, onRequestPost } from '../functions/api/minister.js';
import { onRequestPost as signup } from '../functions/api/schedules-signup.js';
import { onRequestGet as adminGet, onRequestPost as adminPost } from '../functions/api/schedules.js';
import { fakeD1 } from './fake-d1.mjs';
let fails = 0;
const ok = (c, m) => { if (!c) { fails++; console.log('FAIL', m); } };
const env = { RSVP_DB: fakeD1(), ADMIN_PASSWORD: 'secret' };
const H = (cookie, extra = {}) => ({ 'content-type': 'application/json', ...(cookie ? { cookie } : {}), ...extra });
const me = (cookie) => onRequestGet({ request: new Request('https://x/api/minister', { headers: H(cookie) }), env });
const act = (body, cookie, extra) => onRequestPost({ request: new Request('https://x/api/minister', { method: 'POST', headers: H(cookie, extra), body: JSON.stringify(body) }), env });
const cookieOf = (r) => (r.headers.get('set-cookie') || '').split(';')[0];
const admin = (body) => adminPost({ request: new Request('https://x/api/schedules?m=ministers', { method: 'POST', headers: H('', { 'x-admin-password': 'secret' }), body: JSON.stringify(body) }), env });
const data = async () => (await (await adminGet({ request: new Request('https://x/api/schedules?m=ministers', { headers: { 'x-admin-password': 'secret' } }), env })).json()).data;
const soon = (n) => { const d = new Date(Date.now() + n * 86400000); return d.toISOString().slice(0, 10); };

ok((await me()).status === 401, 'no cookie, no page');

// sign up: logged in straight away, page says waiting
let r = await signup({ request: new Request('https://x/api/schedules-signup', { method: 'POST', headers: H(), body: JSON.stringify({ name: 'Ann Lee', phone: '555-0100', email: 'ann@example.com', password: 'longenough', roles: ['Host', 'Lector'], times: ['6-16:00'] }) }), env });
let c = cookieOf(r);
let j = await (await me(c)).json();
ok(j.status === 'pending' && j.name === 'Ann Lee' && j.avail.join() === '6-16:00', 'pending page after sign-up: ' + JSON.stringify(j));

// the coordinator adds her (as the schedule page does), with a Mass she serves and one with an open place
const uid = Object.keys((await data()).signups)[0];
const d1 = soon(3), d2 = soon(5);
await admin({ ops: [
  { kind: 'servers', id: 's-ann', body: { name: 'Ann Lee', login: 'ann@example.com', phone: '555-0100', roles: ['Host', 'Lector'], avail: ['6-16:00'], away: [], active: true } },
  { kind: 'servers', id: 's-bob', body: { name: 'Bob Secret', roles: ['Host'] } },
  { kind: 'masses', id: 'm1', body: { date: d1, time: '16:00', title: 'Vigil Mass', slots: [{ role: 'Host', sid: 's-ann' }, { role: 'Host', sid: 's-bob' }, { role: 'Lector', sid: '' }] } },
  { kind: 'masses', id: 'm2', body: { date: d2, time: '19:30', title: 'Evening Mass', slots: [{ role: 'Host', sid: 's-bob' }, { role: 'Host', sid: '' }, { role: 'Cup', sid: '' }] } },
  { kind: 'signups', id: uid, body: null },
] });
j = await (await me(c)).json();
ok(j.status === 'active' && j.upcoming.length === 1 && j.upcoming[0].date === d1 && j.upcoming[0].role === 'Host', 'her Masses: ' + JSON.stringify(j.upcoming));
ok(j.open.length === 1 && j.open[0].date === d2 && j.open[0].role === 'Host' && j.open[0].count === 1, 'open places in her roles only, not where she already serves: ' + JSON.stringify(j.open));
ok(!JSON.stringify(j).includes('Bob'), 'other people never shown');
// an open place at a regular Mass time she did not tick is not offered
const sun = (() => { const d = new Date(Date.now() + 86400000); while (d.getUTCDay() !== 0) d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10); })();
await admin({ ops: [{ kind: 'masses', id: 'm3', body: { date: sun, time: '09:00', slots: [{ role: 'Host', sid: '' }] } }] });
j = await (await me(c)).json();
ok(!j.open.some((m) => m.date === sun && m.time === '09:00'), 'Sunday 9 not offered when she only ticked Saturday 4');
await admin({ ops: [{ kind: 'masses', id: 'm3', body: null }] });

// she updates her own record only
r = await act({ action: 'update', freq: 'weekly', phone: '555-0199', avail: ['6-16:00', '0-09:00', 'bogus'], away: [{ from: d2, to: '' }, { from: 'x' }] }, c);
j = await r.json();
ok(r.status === 200 && j.phone === '555-0199' && j.avail.join() === '6-16:00,0-09:00' && j.away.length === 1, 'update saved: ' + JSON.stringify(j));
let D = await data();
ok(D.servers['s-ann'].freq === 'weekly' && D.servers['s-ann'].phone === '555-0199' && D.servers['s-ann'].name === 'Ann Lee' && D.servers['s-ann'].roles.join() === 'Host,Lector', 'name and roles untouched');
ok(D.servers['s-bob'].name === 'Bob Secret', 'others untouched');

// saving only away days leaves the rest alone
r = await act({ action: 'update', away: [] }, c);
D = await data();
ok(r.status === 200 && D.servers['s-ann'].phone === '555-0199' && D.servers['s-ann'].avail.join() === '6-16:00,0-09:00' && D.servers['s-ann'].away.length === 0, 'partial update keeps phone and times');

// cancelling a place: it opens, the day becomes away, the coordinator gets a notice
j = await (await me(c)).json();
const mine = j.upcoming[0];
ok((await act({ action: 'cancel', mass: 'm2', role: 'Host' }, c)).status === 404, 'cannot cancel a Mass she is not at');
r = await act({ action: 'cancel', mass: mine.id, role: mine.role, reason: 'Out of town' }, c);
j = await r.json();
D = await data();
ok(r.status === 200 && j.upcoming.length === 0, 'place gone from her page');
ok(D.masses.m1.slots[0].sid === '' && D.masses.m1.slots[1].sid === 's-bob', 'her place opened, others kept');
ok(D.servers['s-ann'].away.some((a) => a.from === d1), 'day marked away so auto-fill skips her');
const n = Object.values(D.notices);
ok(n.length === 1 && n[0].name === 'Ann Lee' && !('reason' in n[0]) && typeof n[0].short === 'boolean' && n[0].role === 'Host', 'coordinator notice: ' + JSON.stringify(n));
await admin({ ops: [{ kind: 'masses', id: 'm1', body: { ...D.masses.m1, slots: [{ role: 'Host', sid: 's-ann' }, ...D.masses.m1.slots.slice(1)] } }] });

// cancelling emails everyone available for that place (and nobody else); first to take it gets it
{
  const sent = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => { sent.push({ url, body: JSON.parse(init.body) }); return new Response('{}', { status: 200 }); };
  env.RESEND_API_KEY = 'k';
  await admin({ ops: [
    { kind: 'servers', id: 's-cy', body: { name: 'Cy Free', login: 'cy@example.com', roles: ['Host'], active: true } },
    { kind: 'servers', id: 's-di', body: { name: 'Di Away', contact: 'di@example.com, 555', roles: ['Host'], away: [{ from: d1 }], active: true } },
    { kind: 'servers', id: 's-ed', body: { name: 'Ed Lector', login: 'ed@example.com', roles: ['Lector'], active: true } },
    { kind: 'servers', id: 's-fay', body: { name: 'Fay Busy', login: 'fay@example.com', roles: ['Host'], active: true } },
    { kind: 'masses', id: 'm4', body: { date: d1, time: '07:00', title: 'Early Mass', slots: [{ role: 'Host', sid: 's-fay' }] } },
  ] });
  await act({ action: 'setpw', sid: 's-cy', email: 'cy@example.com', password: 'cypassword' }, '', { 'x-admin-password': 'secret' });
  r = await act({ action: 'cancel', mass: 'm1', role: 'Host', reason: '' }, c);
  j = await r.json();
  const to = sent.flatMap((x) => x.body.map((e) => e.to[0]));
  ok(j.told === 1 && to.join() === 'cy@example.com', 'only Cy is emailed (Di away, Ed wrong role, Fay at another Mass, Bob already there): ' + to.join());
  ok(sent[0] && sent[0].url.endsWith('/emails/batch') && sent[0].body[0].text.includes('/schedules/ministers/me/?take=m1&role=Host'), 'email has the take link');
  globalThis.fetch = realFetch; delete env.RESEND_API_KEY;
  const cy = cookieOf(await act({ action: 'login', email: 'cy@example.com', password: 'cypassword' }));
  j = await (await me(cy)).json();
  ok(j.open.some((o) => o.id === 'm1' && o.role === 'Host'), 'Cy sees the open place');
  r = await act({ action: 'take', mass: 'm1', role: 'Host' }, cy);
  j = await r.json();
  ok(r.status === 200 && j.upcoming.some((u) => u.id === 'm1'), 'Cy takes it');
  r = await act({ action: 'take', mass: 'm1', role: 'Host' }, cy);
  ok(r.status === 409, 'cannot take twice');
  await admin({ ops: [{ kind: 'masses', id: 'm1', body: { ...(await data()).masses.m1, slots: [{ role: 'Host', sid: 's-ann' }, { role: 'Host', sid: 's-bob' }, { role: 'Lector', sid: '' }] } }] });
  D = await data();
  ok(Object.values(D.notices).some((x) => x.kind === 'take' && x.name === 'Cy Free'), 'coordinator told who took it');
}

// holy days: someone who ticked only weekend times is not offered a holy-day Mass
{
  const { availableFor } = await import('../functions/api/minister.js');
  const reg = new Set(['6-16:00']);
  ok(availableFor(['6-16:00'], { date: '2026-12-08', time: '19:00', type: 'solemn' }, reg) === false, 'holy day needs holy ticked');
  ok(availableFor(['6-16:00', 'holy'], { date: '2026-12-08', time: '19:00', type: 'solemn' }, reg) === true, 'holy ticked');
  ok(availableFor([], { date: '2026-12-08', time: '19:00', type: 'solemn' }, reg) === true, 'nothing ticked means any time');
  ok(availableFor(['holy'], { date: '2026-12-12', time: '16:00', type: 'sunday' }, reg) === false, 'regular time still needs that time');
}

// log out, wrong password, log in again
await act({ action: 'logout' }, c);
ok((await me(c)).status === 401, 'logged out');
ok((await act({ action: 'login', email: 'ann@example.com', password: 'wrong-one' })).status === 401, 'wrong password refused');
ok((await act({ action: 'login', email: 'nobody@example.com', password: 'whatever1' })).status === 401, 'unknown email refused the same way');
r = await act({ action: 'login', email: ' ANN@example.com ', password: 'longenough' });
c = cookieOf(r);
ok(r.status === 200 && (await me(c)).status === 200, 'logs in, email case ignored');

// change password
ok((await act({ action: 'password', current: 'nope', next: 'newpassword' }, c)).status === 400, 'current password checked');
ok((await act({ action: 'password', current: 'longenough', next: 'short' }, c)).status === 400, 'short new password refused');
ok((await act({ action: 'password', current: 'longenough', next: 'newpassword' }, c)).status === 200, 'password changed');
ok((await act({ action: 'login', email: 'ann@example.com', password: 'newpassword' })).status === 200, 'new password works');

// coordinator sets a login for someone added by hand
ok((await act({ action: 'setpw', sid: 's-bob', email: 'bob@example.com', password: 'bobpassword' }, '', { 'x-admin-password': 'nope' })).status === 401, 'setpw needs the coordinator password');
ok((await act({ action: 'setpw', sid: 's-bob', email: 'ann@example.com', password: 'bobpassword' }, '', { 'x-admin-password': 'secret' })).status === 409, 'cannot take another minister\'s email');
r = await act({ action: 'setpw', sid: 's-bob', email: 'Bob@Example.com', password: 'bobpassword' }, '', { 'x-admin-password': 'secret' });
ok(r.status === 200 && (await data()).servers['s-bob'].login === 'bob@example.com', 'login linked');
r = await act({ action: 'login', email: 'bob@example.com', password: 'bobpassword' });
j = await (await me(cookieOf(r))).json();
ok(j.name === 'Bob Secret' && j.upcoming.length === 2, 'Bob sees his own page');

// ten wrong passwords pause the account
for (let i = 0; i < 10; i++) await act({ action: 'login', email: 'bob@example.com', password: 'guess' + i });
ok((await act({ action: 'login', email: 'bob@example.com', password: 'bobpassword' })).status === 429, 'paused after ten wrong passwords');
await act({ action: 'setpw', sid: 's-bob', email: 'bob@example.com', password: 'resetpass1' }, '', { 'x-admin-password': 'secret' });
ok((await act({ action: 'login', email: 'bob@example.com', password: 'resetpass1' })).status === 200, 'coordinator reset clears the pause');

console.log(fails ? `${fails} failed` : 'all minister checks passed');
process.exit(fails ? 1 : 0);
