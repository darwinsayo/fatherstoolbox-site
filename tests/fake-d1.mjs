// A small stand-in for Cloudflare D1, backed by Node's built-in SQLite, so tests run real SQL.
// Run tests that use it with: node --no-warnings tests/<name>.test.mjs
import { DatabaseSync } from 'node:sqlite';

export function fakeD1() {
  const db = new DatabaseSync(':memory:');
  const stmt = (sql, args = []) => ({
    first: async () => db.prepare(sql).get(...args) ?? null,
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    run: async () => { const r = db.prepare(sql).run(...args); return { success: true, meta: { changes: Number(r.changes) } }; },
  });
  return { prepare: (sql) => ({ ...stmt(sql), bind: (...a) => stmt(sql, a) }), raw: db };
}
