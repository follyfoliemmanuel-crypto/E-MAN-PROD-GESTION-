// Calculs, numérotation, réglages, journal.
import { q, one } from './db.js';

// Arrondi au franc ; TVA calculée sur le total HT du document.
export function totals(lines, tvaRate) {
  const sub = lines.reduce((s, l) => s + Math.round(Number(l.quantity) * Number(l.unit_price)), 0);
  const tva = Math.round(sub * Number(tvaRate || 0) / 100);
  return { subtotal_ht: sub, tva_amount: tva, total_ttc: sub + tva };
}
export function lineTotal(qty, price) { return Math.round(Number(qty) * Number(price)); }

export async function getSettings(c = { one }) {
  const rows = await (c.q ? c.q('SELECT key, value FROM settings') : q('SELECT key, value FROM settings'));
  const s = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  return { company: s.company || {}, billing: s.billing || {} };
}

// Numéro suivant pour un compteur annuel (verrou de ligne : pas de doublon même en parallèle).
export async function nextNumber(c, name, prefix, year) {
  const r = await c.one(`INSERT INTO counters (name, year, value) VALUES ($1,$2,1)
    ON CONFLICT (name, year) DO UPDATE SET value = counters.value + 1 RETURNING value`, [name, year]);
  return `${prefix}-${year}-${String(r.value).padStart(4, '0')}`;
}

export async function audit(c, user, action, entity, entityId, data) {
  const run = c?.q || q;
  await run('INSERT INTO audit_log (user_id, action, entity, entity_id, data) VALUES ($1,$2,$3,$4,$5)',
    [user?.id || null, action, entity, entityId == null ? null : String(entityId), data ? JSON.stringify(data) : null]);
}

export const todayISO = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Africa/Lome' });
export function addDays(iso, n) {
  const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + Number(n || 0));
  return d.toISOString().slice(0, 10);
}
export const yearOf = (iso) => Number(String(iso).slice(0, 4));

// Échappe % et _ pour ILIKE
export const like = (s) => '%' + String(s).replace(/[\\%_]/g, (m) => '\\' + m) + '%';
