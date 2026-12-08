// Checks the schedules function (functions/api/schedules.js) with a fake D1. Run: node tests/schedules.test.mjs
import { onRequestGet, onRequestPost, checkOp } from '../functions/api/schedules.js';
let fails = 0;
const ok = (c, m) => { if (!c) { fails++; console.log('FAIL', m); } };

const table = new Map();
const db = { prepare: (sql) => ({
  run: async () => ({}),
  bind: (...a) => ({
    first: async () => table.get(a[0]) || null,
    run: async () => { table.set(a[0], { data: a[1], updated_at: '2026-12-08 04:00:00' }); },
  }),
}) };
const env = { RSVP_DB: db, ADMIN_PASSWORD: 'secret' };
const req = (method, m, body, pw = 'secret') => new Request(`http://x/api/schedules?m=${m}`, {
  method, headers: { 'x-admin-password': pw, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined,
});
const get = async (m, pw) => onRequestGet({ request: req('GET', m, null, pw), env });
const post = async (m, body, pw) => onRequestPost({ request: req('POST', m, body, pw), env });

ok((await get('ministers', 'wrong')).status === 401, 'wrong password refused');
ok((await post('ministers', { ops: [{ kind: 'servers', id: 'a', body: { name: 'A' } }] }, 'wrong')).status === 401, 'wrong password cannot write');
ok((await get('choir')).status === 400, 'unknown schedule refused');
ok((await onRequestGet({ request: req('GET', 'ministers'), env: { RSVP_DB: db } })).status === 503, 'no password set up');

let r = await get('ministers');
let j = await r.json();
ok(r.status === 200 && j.data.config === null && Object.keys(j.data.masses).length === 0, 'empty schedule to start');

r = await post('ministers', { ops: [
  { kind: 'servers', id: 's-1', body: { name: 'Agnes', roles: ['Host'] } },
  { kind: 'masses', id: 'm-2026-12-12-1600', body: { date: '2026-12-12', time: '16:00', slots: [{ role: 'Host', sid: 's-1' }] } },
  { kind: 'config', body: { parish: 'St. Cecilia' } },
] });
j = await r.json();
ok(r.status === 200 && j.data.servers['s-1'].name === 'Agnes' && j.data.config.parish === 'St. Cecilia', 'saves people, Masses and settings');

// a second person changes a different Mass: the first person's work stays
r = await post('ministers', { ops: [{ kind: 'masses', id: 'm-2026-12-13-0900', body: { date: '2026-12-13', time: '09:00', slots: [] } }] });
j = await r.json();
ok(j.data.masses['m-2026-12-12-1600'] && j.data.masses['m-2026-12-13-0900'] && j.data.servers['s-1'], 'edits to different items do not overwrite each other');

r = await post('ministers', { ops: [{ kind: 'servers', id: 's-1', body: null }] });
j = await r.json();
ok(!j.data.servers['s-1'] && j.data.masses['m-2026-12-12-1600'], 'deleting a person keeps the Masses');

ok((await post('ministers', { ops: [] })).status === 400, 'empty save refused');
ok((await post('ministers', { ops: [{ kind: 'secrets', id: 'x', body: {} }] })).status === 400, 'unknown kind refused');
ok(checkOp({ kind: 'masses', id: '../x', body: {} }) !== null, 'bad id refused');
ok(checkOp({ kind: 'config', body: null }) !== null, 'settings cannot be deleted');
ok(checkOp({ kind: 'masses', id: 'm-1', body: [] }) !== null, 'array body refused');
ok(checkOp({ kind: 'servers', id: 's-1', body: { notes: 'x'.repeat(30000) } }) !== null, 'oversized item refused');
ok((await get('ministers')).status === 200, 'still readable after refused saves');

console.log(fails ? `${fails} failed` : 'all schedules tests passed');
process.exit(fails ? 1 : 0);
