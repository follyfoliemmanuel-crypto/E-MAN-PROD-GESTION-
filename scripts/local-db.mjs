// Base PostgreSQL intégrée (PGlite) : un vrai PostgreSQL qui tourne dans Node, données dans data/base.
// Utilisée sur un seul PC quand aucune base en ligne n'est configurée. Jamais utilisée sur Vercel.
import fs from 'node:fs';
import path from 'node:path';
import { setDriver } from '../api/_lib/db.js';

export const DATA = path.resolve(process.env.EP_DATA_DIR || 'data');
const BASE = path.join(DATA, 'base'), BACKUPS = path.join(DATA, 'sauvegardes'), LOCK = path.join(DATA, 'en-cours.pid');
const KEEP = 30;

export function loadEnv() { try { process.loadEnvFile('.env'); } catch { /* pas de .env : base intégrée */ } }
// Adresse absente, ou encore celle de l'exemple
export function hasRemoteUrl() { const u = process.env.DATABASE_URL || ''; return /^postgres(ql)?:\/\//.test(u) && !/@hote[/:]/.test(u); }

function takeLock() {
  fs.mkdirSync(DATA, { recursive: true });
  if (fs.existsSync(LOCK)) {
    const pid = Number(fs.readFileSync(LOCK, 'utf8'));
    let alive = false; try { if (pid && pid !== process.pid) { process.kill(pid, 0); alive = true; } } catch (e) { alive = e.code === 'EPERM'; }
    if (alive) throw new Error(`La base locale est déjà ouverte par une autre fenêtre (processus ${pid}). Fermez l'autre serveur d'abord.`);
  }
  fs.writeFileSync(LOCK, String(process.pid));
  process.on('exit', () => { try { fs.unlinkSync(LOCK); } catch { /* */ } });
}

let db;
export async function openLocal({ restoreFrom } = {}) {
  const { PGlite } = await import('@electric-sql/pglite');
  takeLock();
  let loadDataDir;
  if (restoreFrom) {
    loadDataDir = new Blob([fs.readFileSync(restoreFrom)]);
    if (fs.existsSync(BASE)) fs.renameSync(BASE, `${BASE}-avant-restauration-${stamp()}`); // rien n'est effacé
  }
  db = await PGlite.create({ dataDir: BASE, loadDataDir, parsers: { 20: Number, 1700: Number, 1082: (v) => v } });

  // Une seule connexion : on met les requêtes et transactions en file.
  let tail = Promise.resolve();
  const acquire = () => { let free; const prev = tail; tail = new Promise((r) => { free = r; }); return prev.then(() => free); };
  const run = async (text, params) => {
    if (params && params.length) return db.query(text, params);
    const r = await db.exec(text); return r[r.length - 1] || { rows: [] };
  };
  setDriver({
    async query(text, params) { const free = await acquire(); try { return await run(text, params); } finally { free(); } },
    async connect() { const free = await acquire(); return { query: run, release: free }; },
    async end() { const free = await acquire(); try { await db.close(); } finally { free(); } },
    async dump() { const free = await acquire(); try { return await db.dumpDataDir('gzip'); } finally { free(); } },
  });
  return db;
}
const stamp = () => new Date().toISOString().slice(0, 19).replace(/[T:]/g, '-');

export async function backup(driver) {
  fs.mkdirSync(BACKUPS, { recursive: true });
  const blob = await driver.dump();
  const file = path.join(BACKUPS, `gestion-${stamp()}.tar.gz`);
  fs.writeFileSync(file + '.tmp', Buffer.from(await blob.arrayBuffer())); fs.renameSync(file + '.tmp', file);
  const old = fs.readdirSync(BACKUPS).filter((f) => /^gestion-.*\.tar\.gz$/.test(f)).sort().slice(0, -KEEP);
  for (const f of old) fs.unlinkSync(path.join(BACKUPS, f));
  return file;
}
