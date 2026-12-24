// Connexion PostgreSQL (Neon en production via l'URL « pooled », PostgreSQL local en test).
import pg from 'pg';

// Les colonnes bigint (montants) et numeric (quantités) arrivent en nombres JS.
pg.types.setTypeParser(20, (v) => (v === null ? null : Number(v)));
pg.types.setTypeParser(1700, (v) => (v === null ? null : Number(v)));
pg.types.setTypeParser(1082, (v) => v); // date -> 'AAAA-MM-JJ'

let pool;
// Le serveur local peut brancher la base intégrée (scripts/local-db.mjs) à la place de pg.
export function setDriver(d) { pool = d; }
export function getPool() {
  if (!pool) {
    const url = process.env.DATABASE_URL;
    if (!url) throw Object.assign(new Error('DATABASE_URL manquante'), { code: 'NO_DB' });
    const local = /@(localhost|127\.0\.0\.1)|host=\/|\/\/\/|@\/tmp/.test(url) || process.env.PGSSL === 'off';
    pool = new pg.Pool({
      connectionString: url,
      max: Number(process.env.PG_POOL_MAX || 3),
      idleTimeoutMillis: 10_000,
      connectionTimeoutMillis: 10_000,
      statement_timeout: 12_000,
      ssl: local ? false : { rejectUnauthorized: true },
    });
    // Une connexion au repos coupée par le serveur ne doit pas arrêter l'application.
    pool.on('error', (e) => console.error('[db] connexion perdue :', e.message));
  }
  return pool;
}

export async function q(text, params = []) {
  const r = await getPool().query(text, params);
  return r.rows;
}
export async function one(text, params = []) {
  const rows = await q(text, params);
  return rows[0] || null;
}

// Transaction : fn reçoit un client avec .q / .one
export async function tx(fn) {
  const client = await getPool().connect();
  const c = {
    q: async (t, p = []) => (await client.query(t, p)).rows,
    one: async (t, p = []) => (await client.query(t, p)).rows[0] || null,
  };
  try {
    await client.query('BEGIN');
    const out = await fn(c);
    await client.query('COMMIT');
    return out;
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

export async function closePool() {
  if (pool) { await pool.end(); pool = undefined; }
}
