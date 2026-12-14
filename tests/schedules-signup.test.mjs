// Checks the public sign-up function (functions/api/schedules-signup.js) with a fake D1. Run: node --no-warnings tests/schedules-signup.test.mjs
import { onRequestGet, onRequestPost, regularTimes } from '../functions/api/schedules-signup.js';
import { onRequestGet as adminGet, onRequestPost as adminPost } from '../functions/api/schedules.js';
let fails = 0;
const ok = (c, m) => { if (!c) { fails++; console.log('FAIL', m); } };

import { fakeD1 } from './fake-d1.mjs';
const db = fakeD1();
const table = { get: (slug) => db.raw.prepare('SELECT data FROM schedules WHERE slug = ?').get(slug) };
const env = { RSVP_DB: db, ADMIN_PASSWORD: 'secret' };
const pub = (body) => onRequestPost({ request: new Request('http://x/api/schedules-signup', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }), env });
const admin = (method, body) => new Request('http://x/api/schedules?m=ministers', { method, headers: { 'x-admin-password': 'secret', 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });

// before any settings: the default weekend times are offered
let r = await onRequestGet({ env });
let j = await r.json();
ok(r.status === 200 && j.times.map((t) => t.key).join() === '6-16:00,0-09:00,0-11:00,holy', 'default times, Saturday first, then holy days: ' + JSON.stringify(j.times));
ok(!('masses' in j) && !JSON.stringify(j).includes('@'), 'no people or contact details in the public list');

// a person with a name on the schedule never shows up publicly
await adminPost({ request: admin('POST', { ops: [{ kind: 'servers', id: 's-1', body: { name: 'Agnes Private', contact: 'agnes@example.com' } }] }), env });
j = await (await onRequestGet({ env })).json();
ok(!JSON.stringify(j).includes('Agnes'), 'names stay private');

const good = { name: 'Ann', phone: '555', email: 'ann@example.com', password: 'longenough', roles: ['Host'], times: ['6-16:00'] };
ok((await pub({ ...good, name: '' })).status === 400, 'name needed');
ok((await pub({ ...good, phone: '' })).status === 400, 'phone needed');
ok((await pub({ ...good, email: '' })).status === 400, 'email needed');
ok((await pub({ ...good, email: 'nope' })).status === 400, 'bad email refused');
ok((await pub({ ...good, password: 'short' })).status === 400, 'short password refused');
ok((await pub({ ...good, roles: [] })).status === 400, 'role needed');
ok((await pub({ ...good, times: ['3-19:00'] })).status === 400, 'a time that is not a regular Mass is refused');
r = await pub({ name: 'Bot', phone: '1', roles: ['Host'], times: ['6-16:00'], website: 'spam' });
ok(r.status === 200, 'honeypot answers ok');

r = await pub({ name: '  Ann   Lee ', phone: '555-0100', email: 'Ann@Example.com', password: 'longenough', roles: ['Host', 'Lector', 'Pope'], freq: 'twice', times: ['0-09:00', '6-16:00', '0-09:00', 'x'], notes: 'Away in January' });
ok(r.status === 200 && /ftb_minister=[0-9a-f]{64}; .*HttpOnly; Secure/.test(r.headers.get('set-cookie')), 'good sign-up saved and logged in');
ok((await pub({ ...good, email: 'ann@example.com' })).status === 409, 'same email cannot sign up twice');
j = await (await adminGet({ request: admin('GET'), env })).json();
const su = Object.values(j.data.servers).filter((s) => s.login);
ok(su.length === 1 && Object.keys(j.data.signups).length === 0, 'straight onto the roster, nothing left waiting (bot dropped)');
ok(su[0].name === 'Ann Lee' && su[0].phone === '555-0100' && su[0].login === 'ann@example.com' && su[0].active && su[0].joined && !JSON.stringify(su[0]).includes('longenough'), 'name and contact kept');
ok(su[0].roles.join() === 'Host,Lector', 'roles kept, unknown dropped');
ok(su[0].freq === 'twice', 'how often kept');
ok(su[0].avail.join() === '0-09:00,6-16:00', 'times kept once each, unknown dropped');
ok(j.data.servers['s-1'].name === 'Agnes Private' && !j.data.servers['s-1'].login, 'others untouched');
const jn = Object.values(j.data.notices).filter((n) => n.kind === 'join');
ok(jn.length === 1 && jn[0].name === 'Ann Lee' && j.data.servers[jn[0].sid], 'coordinator gets a join notice');

// someone the coordinator already typed in by name is used, not duplicated
r = await pub({ ...good, name: 'agnes  private', email: 'agnes@example.com', roles: ['Lector'] });
j = await (await adminGet({ request: admin('GET'), env })).json();
ok(r.status === 200 && j.data.servers['s-1'].login === 'agnes@example.com' && j.data.servers['s-1'].roles.join() === 'Lector' && Object.values(j.data.servers).filter((s) => /agnes/i.test(s.name)).length === 1, 'matched by name: ' + JSON.stringify(j.data.servers['s-1']));

// the coordinator's own Mass times are what is offered
await adminPost({ request: admin('POST', { ops: [{ kind: 'config', body: { recurring: [{ dow: 0, time: '10:30', title: 'Sunday Mass' }] } }] }), env });
ok(regularTimes(JSON.parse(table.get('sched-ministers-lectors').data)).map((t) => t.key).join() === '0-10:30,holy', 'times follow the settings');
ok((await pub({ ...good, name: 'Bea', email: 'bea@example.com', roles: ['Lector'], times: ['0-09:00'] })).status === 400, 'old time no longer accepted');
ok((await pub({ ...good, name: 'Bea', email: 'bea@example.com', roles: ['Lector'], times: ['0-10:30'] })).status === 200, 'new time accepted');

console.log(fails ? `${fails} failed` : 'all sign-up checks passed');
process.exit(fails ? 1 : 0);
