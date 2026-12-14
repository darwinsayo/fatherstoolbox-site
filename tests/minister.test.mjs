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
ok(j.status === 'active' && j.name === 'Ann Lee' && j.avail.join() === '6-16:00', 'her own page right after sign-up: ' + JSON.stringify(j));

// the coordinator adds her (as the schedule page does), with a Mass she serves and one with an open place
const autoId = Object.keys((await data()).servers)[0];   // the sign-up put her on the roster; re-key her as s-ann for the checks below
const d1 = soon(3), d2 = soon(5);
await admin({ ops: [
  { kind: 'servers', id: 's-ann', body: { name: 'Ann Lee', login: 'ann@example.com', phone: '555-0100', roles: ['Host', 'Lector'], avail: ['6-16:00'], away: [], active: true } },
  { kind: 'servers', id: 's-bob', body: { name: 'Bob Secret', roles: ['Host'] } },
  { kind: 'masses', id: 'm1', body: { date: d1, time: '16:00', title: 'Vigil Mass', slots: [{ role: 'Host', sid: 's-ann' }, { role: 'Host', sid: 's-bob' }, { role: 'Lector', sid: '' }] } },
  { kind: 'masses', id: 'm2', body: { date: d2, time: '19:30', title: 'Evening Mass', slots: [{ role: 'Host', sid: 's-bob' }, { role: 'Host', sid: '' }, { role: 'Cup', sid: '' }] } },
  { kind: 'servers', id: autoId, body: null },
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
// a holy day is open to her even though she did not tick "holy"
await admin({ ops: [{ kind: 'masses', id: 'm4', body: { date: soon(6), time: '19:00', type: 'solemn', title: 'Holy day', slots: [{ role: 'Host', sid: '' }] } }] });
j = await (await me(c)).json();
ok(j.open.some((m) => m.id === 'm4' && m.role === 'Host'), 'holy-day place offered to everyone in the role: ' + JSON.stringify(j.open));
await admin({ ops: [{ kind: 'masses', id: 'm4', body: null }] });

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
const n = Object.values(D.notices).filter((x) => x.kind === 'cancel');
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

// holy days: auto-fill still only places people who ticked holy days (My page offers open holy-day places to all)
{
  const { availableFor } = await import('../functions/api/minister.js');
  const reg = new Set(['6-16:00']);
  ok(availableFor(['6-16:00'], { date: '2026-12-08', time: '19:00', type: 'solemn' }, reg) === false, 'holy day needs holy ticked');
  ok(availableFor(['6-16:00', 'holy'], { date: '2026-12-08', time: '19:00', type: 'solemn' }, reg) === true, 'holy ticked');
  ok(availableFor([], { date: '2026-12-08', time: '19:00', type: 'solemn' }, reg) === true, 'nothing ticked means any time');
  ok(availableFor(['holy'], { date: '2026-12-12', time: '16:00', type: 'sunday' }, reg) === false, 'regular time still needs that time');
}

// availability reminder: once, two weeks before the schedule ends, to active ministers with an email
{
  const { maybeRemind } = await import('../functions/api/minister.js');
  const sent = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => { sent.push(JSON.parse(init.body)); return new Response('{}', { status: 200 }); };
  const e2 = { ...env, RESEND_API_KEY: 'k' };
  await admin({ ops: [{ kind: 'config', body: { period: { from: soon(-100), to: soon(30) } } }] });
  ok((await maybeRemind(e2, 'https://x')).why === 'not due', 'not due a month out');
  await admin({ ops: [{ kind: 'config', body: { period: { from: soon(-100), to: soon(10) } } }] });
  let res = await maybeRemind(e2, 'https://x');
  const to = sent.flat().map((m) => m.to[0]).sort();
  ok(res.sent >= 3 && to.includes('ann@example.com') && to.includes('cy@example.com') && to.includes('di@example.com'), 'reminder to everyone with an email: ' + to.join());
  ok(sent.flat().every((m) => m.text.includes('https://x/schedules/ministers/me/') && m.to.length === 1), 'one email each, with the link');
  ok((await maybeRemind(e2, 'https://x')).why === 'already sent', 'only once');
  await admin({ ops: [{ kind: 'config', body: { period: { from: soon(-100), to: soon(-3) } } }] });
  ok((await maybeRemind(e2, 'https://x')).why === 'not due', 'not after it ended');
  ok((await maybeRemind(env, 'https://x')).why === 'email not set up', 'nothing without Resend');
  globalThis.fetch = realFetch;
}

// Friday email to everyone serving that weekend
{
  const { maybeRemind } = await import('../functions/api/minister.js');
  const sent = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => { sent.push(...JSON.parse(init.body)); return new Response('{}', { status: 200 }); };
  const e2 = { ...env, RESEND_API_KEY: 'k' };
  await admin({ ops: [
    { kind: 'masses', id: 'wk1', body: { date: '2027-03-06', time: '16:00', title: 'Vigil Mass', slots: [{ role: 'Host', sid: 's-ann' }, { role: 'Lector', sid: 's-ed' }, { role: 'Host', sid: '' }] } },
    { kind: 'masses', id: 'wk2', body: { date: '2027-03-07', time: '09:00', title: 'Sunday Mass', notes: 'Bishop visiting', slots: [{ role: 'Host', sid: 's-ann' }] } },
    { kind: 'masses', id: 'wk3', body: { date: '2027-03-08', time: '09:00', title: 'Monday Mass', slots: [{ role: 'Host', sid: 's-cy' }] } },
  ] });
  let res = await maybeRemind(e2, 'https://x', null, '2027-03-04');
  ok(res.weekend === 0 && !sent.some((m) => m.subject.includes('weekend')), 'nothing on a Thursday');
  res = await maybeRemind(e2, 'https://x', null, '2027-03-05');
  const wk = sent.filter((m) => m.subject.includes('weekend'));
  ok(res.weekend === 2 && wk.map((m) => m.to[0]).sort().join() === 'ann@example.com,ed@example.com', 'Friday: Ann and Ed, not Cy (Monday): ' + wk.map((m) => m.to[0]).join());
  const ann = wk.find((m) => m.to[0] === 'ann@example.com');
  ok(wk.find((m) => m.to[0] === 'ed@example.com').text.includes('The readings: https://bible.usccb.org/bible/readings/030727.cfm'), 'lector email links the Sunday readings for the vigil');
  ok(ann && !ann.text.includes('The readings') && ann.text.includes('Saturday, March 6, 4:00 PM Vigil Mass') && ann.text.includes('Sunday, March 7, 9:00 AM Sunday Mass') && ann.text.includes('Bishop visiting'), 'Ann gets both Masses: ' + (ann && ann.text));
  ok((await maybeRemind(e2, 'https://x', null, '2027-03-05')).weekend === 0, 'Friday email only once');
  await admin({ ops: ['wk1', 'wk2', 'wk3'].map((id) => ({ kind: 'masses', id, body: null })) });
  globalThis.fetch = realFetch;
}

// readings links (USCCB): the Saturday vigil and Christmas Eve evening take the next day's readings
{
  const { readingsUrl } = await import('../functions/api/minister.js');
  ok(readingsUrl({ date: '2026-12-13', time: '09:00' }) === 'https://bible.usccb.org/bible/readings/121326.cfm', 'Sunday');
  ok(readingsUrl({ date: '2026-12-12', time: '16:00', title: 'Vigil Mass' }) === 'https://bible.usccb.org/bible/readings/121326.cfm', 'Saturday vigil uses Sunday');
  ok(readingsUrl({ date: '2026-12-12', time: '08:00' }) === 'https://bible.usccb.org/bible/readings/121226.cfm', 'Saturday morning uses Saturday');
  ok(readingsUrl({ date: '2026-12-24', time: '16:00' }) === 'https://bible.usccb.org/bible/readings/122526.cfm', 'Christmas Eve uses Christmas');
  ok(readingsUrl({ date: '2026-12-31', time: '17:00', title: 'Vigil of Mary, Mother of God' }) === 'https://bible.usccb.org/bible/readings/010127.cfm', 'holy day vigil');
}

// announcements: current ones show on every page, newest first; the coordinator can email one once
{
  await admin({ ops: [
    { kind: 'announcements', id: 'a1', body: { title: 'Old news', text: 'Gone', until: soon(-5), created: '2026-11-01T00:00:00Z' } },
    { kind: 'announcements', id: 'a2', body: { title: 'Training', text: 'Saturday at 10', until: soon(20), created: '2026-12-01T00:00:00Z' } },
    { kind: 'announcements', id: 'a3', body: { title: 'Thank you', text: 'For Advent', until: '', created: '2026-12-02T00:00:00Z' } },
  ] });
  j = await (await me(c)).json();
  ok(j.announcements.map((a) => a.title).join() === 'Thank you,Training', 'current announcements, newest first: ' + JSON.stringify(j.announcements));
  const sent = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => { sent.push(...JSON.parse(init.body)); return new Response('{}', { status: 200 }); };
  const e2 = { ...env, RESEND_API_KEY: 'k' };
  const ann = (body, pw) => onRequestPost({ request: new Request('https://x/api/minister', { method: 'POST', headers: H('', { 'x-admin-password': pw }), body: JSON.stringify(body) }), env: e2 });
  ok((await ann({ action: 'announce', id: 'a2' }, 'nope')).status === 401, 'announce needs the coordinator password');
  r = await ann({ action: 'announce', id: 'a2' }, 'secret');
  j = await r.json();
  ok(r.status === 200 && j.emailed >= 3 && sent.every((m) => m.subject === 'Training' && m.text.includes('Saturday at 10') && m.to.length === 1), 'emailed one each');
  ok((await ann({ action: 'announce', id: 'a2' }, 'secret')).status === 409, 'only once');
  ok((await data()).announcements.a2.emailed === j.emailed, 'marked as emailed');
  // "I've read this": kept per person, shown back to them, and the coordinator can see who
  let page = await (await me(c)).json();
  ok(page.announcements.every((x) => x.id && x.read === false), 'not read yet: ' + JSON.stringify(page.announcements));
  r = await act({ action: 'read', id: 'a2' }, c);
  page = await r.json();
  ok(r.status === 200 && page.announcements.find((x) => x.id === 'a2').read === true && page.announcements.find((x) => x.id === 'a3').read === false, 'marked read for her only');
  ok(!!(await data()).announcements.a2.reads['s-ann'], 'the coordinator sees she read it');
  ok((await act({ action: 'read', id: 'nope' }, c)).status === 404, 'unknown announcement');
  ok((await act({ action: 'read', id: 'a2' })).status === 401, 'must be logged in');
  globalThis.fetch = realFetch;
}

// emailing the schedule: each minister their own dates, the secretary the master list and a PDF per month
{
  const calls = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => { calls.push({ url, body: JSON.parse(init.body) }); return new Response('{}', { status: 200 }); };
  const e2 = { ...env, RESEND_API_KEY: 'k' };
  const send = (body, pw) => onRequestPost({ request: new Request('https://x/api/minister', { method: 'POST', headers: H('', { 'x-admin-password': pw }), body: JSON.stringify(body) }), env: e2 });
  const cfgNow = (await data()).config || {};
  await admin({ ops: [{ kind: 'config', id: 'main', body: { ...cfgNow, parish: 'St. Joseph Parish', secretary: 'office@parish.org' } }] });
  ok((await send({ action: 'sendschedule', from: soon(0), to: soon(120) }, 'nope')).status === 401, 'sending the schedule needs the coordinator password');
  r = await send({ action: 'sendschedule', from: soon(0), to: soon(120) }, 'secret');
  j = await r.json();
  const batch = calls.filter((x) => x.url.endsWith('/emails/batch')).flatMap((x) => x.body);
  const sec = calls.find((x) => x.url.endsWith('/emails'));
  const annMail = batch.find((m) => m.to[0] === 'ann@example.com');
  ok(r.status === 200 && j.emailed === batch.length && annMail && annMail.text.includes('Vigil Mass') && batch.every((m) => m.to.length === 1), 'each minister gets their own dates: ' + JSON.stringify(batch.map((m) => m.to)));
  ok(!batch.some((m) => m.text.includes('Bob Secret') && m.to[0] !== 'bob@example.com'), 'nobody sees anyone else in their own email');
  ok(sec && sec.body.to[0] === 'office@parish.org' && j.secretary === 'office@parish.org', 'the secretary gets the full list');
  const files = (sec && sec.body.attachments) || [];
  ok(files[0] && files[0].filename.startsWith('master-list-') && files.length >= 2 && files.slice(1).every((f) => /^sacristy-[a-z]+-\d{4}\.pdf$/.test(f.filename)), 'master list plus a PDF per month: ' + files.map((f) => f.filename));
  ok(files.every((f) => Buffer.from(f.content, 'base64').toString('latin1').startsWith('%PDF-1.4') && Buffer.from(f.content, 'base64').toString('latin1').trimEnd().endsWith('%%EOF')), 'attachments are PDF files');
  ok(sec && sec.body.text.includes('OPEN'), 'open places show in the secretary list');
  ok((await data()).config.sent.ministers === j.emailed && (await data()).config.parish === 'St. Joseph Parish', 'when it was sent is kept with the settings');
  ok((await send({ action: 'sendschedule', from: soon(400), to: soon(420) }, 'secret')).status === 400, 'no Masses, nothing sent');
  globalThis.fetch = realFetch;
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

// a named coordinator's own login opens the coordinator schedule; other ministers' logins do not
{
  const bob = cookieOf(await act({ action: 'login', email: 'bob@example.com', password: 'resetpass1' }));
  const asCookie = (ck, method = 'GET', body) => (method === 'GET' ? adminGet : adminPost)({ request: new Request('https://x/api/schedules?m=ministers', { method, headers: H(ck), body: body ? JSON.stringify(body) : undefined }), env });
  ok((await asCookie(bob)).status === 401, 'a minister who is not the coordinator is refused');
  ok((await act({ action: 'update', coordinator: true }, bob)).status === 200 && !(await data()).servers['s-bob'].coordinator, 'a minister cannot make themselves coordinator');
  const D0 = await data();
  await admin({ ops: [{ kind: 'servers', id: 's-bob', body: { ...D0.servers['s-bob'], coordinator: true } }] });
  r = await asCookie(bob);
  j = await r.json();
  ok(r.status === 200 && j.me && j.me.name === 'Bob Secret' && j.data.servers['s-ann'], 'the coordinator opens the schedule with their own login: ' + JSON.stringify(j.me));
  r = await asCookie(bob, 'POST', { ops: [{ kind: 'config', body: { ...(j.data.config || {}), parish: 'St. Cecilia' } }] });
  ok(r.status === 200, 'and can save changes');
  ok((await (await me(bob)).json()).coordinator === true, 'their own page knows they are the coordinator');
  ok((await (await me(c)).json()).coordinator === false, 'others are not');
  ok((await adminGet({ request: new Request('https://x/api/schedules?m=ministers', { headers: { 'x-admin-password': 'secret' } }), env })).status === 200, 'the shared password still works');
  const D1 = await data();
  await admin({ ops: [{ kind: 'servers', id: 's-bob', body: { ...D1.servers['s-bob'], active: false } }] });
  ok((await asCookie(bob)).status === 401, 'an inactive coordinator is refused');
  await admin({ ops: [{ kind: 'servers', id: 's-bob', body: { ...D1.servers['s-bob'], active: true } }] });
  await act({ action: 'logout' }, bob);
  ok((await asCookie(bob)).status === 401, 'logged out, refused');
  await admin({ ops: [{ kind: 'servers', id: 's-zed', body: { name: 'Zed Name', coordinator: true, roles: ['Host'], active: true } }] });
  await signup({ request: new Request('https://x/api/schedules-signup', { method: 'POST', headers: H(), body: JSON.stringify({ name: 'Zed Name', phone: '555-0101', email: 'zed@example.com', password: 'longenough', roles: ['Host'], times: ['6-16:00'] }) }), env });
  ok((await data()).servers['s-zed'].login === 'zed@example.com' && (await data()).servers['s-zed'].coordinator === false, 'signing up under a coordinator\'s name does not give coordinator access');
  await admin({ ops: [{ kind: 'servers', id: 's-zed', body: null }] });
  const { signOff, replyTo } = await import('../functions/api/minister.js');
  const D2 = await data();
  ok(signOff(D2)[0] === 'Bob Secret, coordinator' && replyTo(D2).reply_to[0] === 'bob@example.com', 'emails are signed by and reply to the coordinator: ' + JSON.stringify(signOff(D2)));
}

console.log(fails ? `${fails} failed` : 'all minister checks passed');
process.exit(fails ? 1 : 0);
