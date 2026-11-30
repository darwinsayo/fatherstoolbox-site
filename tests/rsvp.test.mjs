// Checks the RSVP function (functions/api/rsvp.js), duplicate check included, with a fake D1. Run: node tests/rsvp.test.mjs
import { onRequestPost, isDuplicate } from '../functions/api/rsvp.js';
let fails = 0;
const ok = (c, m) => { if (!c) { fails++; console.log('FAIL', m); } };

const rows = [];
const db = { prepare: (sql) => ({ bind: (...a) => ({
  all: async () => ({ results: rows.filter((r) => r.parish === a[0] && r.event === a[1]) }),
  run: async () => { const [parish, event, name, email, attending, note] = a; rows.push({ parish, event, name, email, attending, note }); },
}) }) };
const post = async (fields) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries({ parish: 'st-cecilia', event: 'parish-open-house', adults: '2', children: '0', ...fields })) if (v !== undefined) fd.append(k, v);
  return (await onRequestPost({ request: new Request('http://x/api/rsvp', { method: 'POST', body: fd }), env: { RSVP_DB: db } })).status;
};

ok(await post({ name: 'The Smith Family', email: 'Smith@Example.com', phone: '(859) 555-1234' }) === 200, 'first Smith saved');
ok(await post({ name: 'Somebody Else', email: 'smith@example.com ' }) === 409, 'same email, other case, blocked');
ok(await post({ name: 'Mary Smith', phone: '859.555.1234' }) === 409, 'same phone, other format, blocked');
ok(await post({ name: '+1 859 555 1234 caller', phone: '+1 859 555 1234' }) === 409, 'same phone with +1 blocked');
ok(await post({ name: 'smith family' }) === 409, 'same name, no contact, blocked');
ok(await post({ name: 'Smith', email: 'other@example.com' }) === 200, 'same name but a different email is another household, saved');
ok(await post({ name: 'Jones' }) === 200, 'new family, no contact, saved');
ok(await post({ name: 'JONES', phone: '859-555-9999' }) === 409, 'same name; one reply has no phone, blocked');
ok(await post({ name: 'Brown', email: 'b@x.org', event: 'other-event', adults: undefined, children: undefined, attending: '1' }) === 200, 'other event saved');
ok(await post({ name: 'Brown', email: 'b@x.org' }) === 200, 'same email at a different event is not a duplicate');
ok(rows.length === 5, `5 rows saved, got ${rows.length}`);
ok(rows.filter((r) => r.event === 'parish-open-house').reduce((t, r) => t + r.attending, 0) === 8, 'headcount not inflated');

ok(isDuplicate({ name: 'The Lee & Family' }, { name: 'lee and family' }), 'name normalizing');
ok(!isDuplicate({ name: 'Lee', phone: '5551234' }, { name: 'Lee', phone: '5559876' }), 'same name, different phones allowed');
ok(!isDuplicate({ name: 'A', phone: '12' }, { name: 'B', phone: '12' }), 'too-short phone ignored');

console.log(fails ? `${fails} failed` : 'All RSVP checks passed');
process.exit(fails ? 1 : 0);
