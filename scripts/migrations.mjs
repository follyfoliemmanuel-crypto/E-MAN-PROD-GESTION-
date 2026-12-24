// Applique les fichiers db/migrations/*.sql manquants, chacun dans une transaction.
import fs from 'node:fs';
import path from 'node:path';
import { getPool, q } from '../api/_lib/db.js';

const dir = path.resolve('db/migrations');
export const files = fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
export const read = (f) => fs.readFileSync(path.join(dir, f), 'utf8');

export async function pending() {
  const t = await q(`SELECT to_regclass('public.schema_migrations') IS NOT NULL AS ok`);
  if (!t[0].ok) return files;
  const done = new Set((await q('SELECT name FROM schema_migrations')).map((r) => r.name));
  return files.filter((f) => !done.has(f));
}
export async function migrate() {
  const todo = await pending();
  if (!todo.length) return [];
  await q('CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())');
  for (const f of todo) {
    const c = await getPool().connect();
    try {
      await c.query('BEGIN'); await c.query(read(f));
      await c.query('INSERT INTO schema_migrations (name) VALUES ($1) ON CONFLICT DO NOTHING', [f]); await c.query('COMMIT');
    } catch (e) { await c.query('ROLLBACK').catch(() => {}); e.message = `${f} : ${e.message}`; throw e; } finally { c.release(); }
  }
  return todo;
}
