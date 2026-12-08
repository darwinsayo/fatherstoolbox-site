// Checks the public sign-up function (functions/api/schedules-signup.js) with a fake D1. Run: node tests/schedules-signup.test.mjs
import { onRequestGet, onRequestPost, regularTimes } from '../functions/api/schedules-signup.js';
import { onRequestGet as adminGet, onRequestPost as adminPost } from '../functions/api/schedules.js';
let fails = 0;
const ok = (c, m) => { if (!c) { fails++; console.log('FAIL', m); } };

const table = new Map();
const db = { prepare: () => ({
  run: async () => ({}),
  bind: (...a) => ({
    first: async () => table.get(a[0]) || null,
    run: async () => { table.set(a[0], { data: a[1], updated_at: '2026-12-08 04:00:00' }); },
  }),
}) };
const env = { RSVP_DB: db, ADMIN_PASSWORD: 'secret' };
const pub = (body) => onRequestPost({ request: new Request('http://x/api/schedules-signup', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }), env });
const admin = (method, body) => new Request('http://x/api/schedules?m=ministers', { method, headers: { 'x-admin-password': 'secret', 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });

// before any settings: the default weekend times are offered
let r = await onRequestGet({ env });
let j = await r.json();
ok(r.status === 200 && j.times.map((t) => t.key).join() === '6-16:00,0-09:00,0-11:00', 'default times, Saturday first: ' + JSON.stringify(j.times));
ok(!('masses' in j) && !JSON.stringify(j).includes('@'), 'no people or contact details in the public list');

// a person with a name on the schedule never shows up publicly
await adminPost({ request: admin('POST', { ops: [{ kind: 'servers', id: 's-1', body: { name: 'Agnes Private', contact: 'agnes@example.com' } }] }), env });
j = await (await onRequestGet({ env })).json();
ok(!JSON.stringify(j).includes('Agnes'), 'names stay private');

ok((await pub({ email: 'a@b.co', roles: ['Host'], times: ['6-16:00'] })).status === 400, 'name needed');
ok((await pub({ name: 'Ann', roles: ['Host'], times: ['6-16:00'] })).status === 400, 'phone or email needed');
ok((await pub({ name: 'Ann', email: 'nope', roles: ['Host'], times: ['6-16:00'] })).status === 400, 'bad email refused');
ok((await pub({ name: 'Ann', phone: '555', times: ['6-16:00'] })).status === 400, 'role needed');
ok((await pub({ name: 'Ann', phone: '555', roles: ['Host'], times: ['3-19:00'] })).status === 400, 'a time that is not a regular Mass is refused');
r = await pub({ name: 'Bot', phone: '1', roles: ['Host'], times: ['6-16:00'], website: 'spam' });
ok(r.status === 200, 'honeypot answers ok');

r = await pub({ name: '  Ann   Lee ', phone: '555-0100', email: 'ann@example.com', roles: ['Host', 'Lector', 'Pope'], times: ['0-09:00', '6-16:00', '0-09:00', 'x'], notes: 'Away in January' });
ok(r.status === 200, 'good sign-up saved');
j = await (await adminGet({ request: admin('GET'), env })).json();
const su = Object.values(j.data.signups);
ok(su.length === 1, 'only one sign-up stored (bot dropped)');
ok(su[0].name === 'Ann Lee' && su[0].phone === '555-0100' && su[0].email === 'ann@example.com', 'name and contact kept');
ok(su[0].roles.join() === 'Host,Lector', 'roles kept, unknown dropped');
ok(su[0].times.join() === '0-09:00,6-16:00', 'times kept once each, unknown dropped');
ok(j.data.servers['s-1'].name === 'Agnes Private', 'schedule untouched');

// the coordinator's own Mass times are what is offered
await adminPost({ request: admin('POST', { ops: [{ kind: 'config', body: { recurring: [{ dow: 0, time: '10:30', title: 'Sunday Mass' }] } }] }), env });
ok(regularTimes(JSON.parse(table.get('sched-ministers-lectors').data)).map((t) => t.key).join() === '0-10:30', 'times follow the settings');
ok((await pub({ name: 'Bea', phone: '1', roles: ['Lector'], times: ['0-09:00'] })).status === 400, 'old time no longer accepted');
ok((await pub({ name: 'Bea', phone: '1', roles: ['Lector'], times: ['0-10:30'] })).status === 200, 'new time accepted');

console.log(fails ? `${fails} failed` : 'all sign-up checks passed');
process.exit(fails ? 1 : 0);
