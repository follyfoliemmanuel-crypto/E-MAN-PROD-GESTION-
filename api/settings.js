import crypto from 'node:crypto';
import { z } from 'zod';
import { route, notFound, bad, conflict } from './_lib/http.js';
import { q, one, tx } from './_lib/db.js';
import { requireUser, need, hashPassword, ROLES } from './_lib/auth.js';
import { audit, getSettings } from './_lib/common.js';

const s = (max) => z.string().trim().max(max).default('');
const tempPassword = () => {
  const a = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ', d = '23456789';
  const pick = (set, n) => Array.from({ length: n }, () => set[crypto.randomInt(set.length)]).join('');
  return `${pick(a + d, 4)}-${pick(a + d, 4)}-${pick(a, 2)}${pick(d, 3)}`; // toujours des lettres et des chiffres
};
async function activeGerants(c, exceptId) {
  const r = await c.one(`SELECT count(*)::int AS n FROM users WHERE role='gerant' AND active AND id <> $1`, [exceptId]);
  return r.n;
}

export default route({
  'GET all': async ({ user }) => {
    need(user, 'settings');
    const { company, billing } = await getSettings();
    const sites = await q('SELECT id, code, name, address, phone, active FROM sites ORDER BY id');
    const users = await q(`SELECT u.id, u.email, u.name, u.role, u.site_id, s.name AS site_name, u.active, u.last_login_at, u.must_change_password
      FROM users u LEFT JOIN sites s ON s.id=u.site_id ORDER BY u.active DESC, lower(u.name)`);
    const requests = await q('SELECT r.id, r.name, r.email, r.phone, r.site_id, s.name AS site_name, r.created_at FROM account_requests r LEFT JOIN sites s ON s.id=r.site_id ORDER BY r.created_at')
      .catch((e) => { if (e.code === '42P01') return []; throw e; }); // mise à jour 004 pas encore exécutée
    return { company, billing, sites, users, roles: ROLES, requests };
  },
  'POST company': async ({ user, body }) => {
    need(user, 'settings');
    const b = z.object({ name: z.string().trim().min(2).max(120), slogan: s(200), phone: s(60), email: z.union([z.literal(''), z.string().trim().email().max(160)]).default(''),
      address: s(300), nif: s(60), rccm: s(60), website: s(120) }).parse(body);
    await q(`INSERT INTO settings (key, value, updated_at) VALUES ('company', $1, now()) ON CONFLICT (key) DO UPDATE SET value=$1, updated_at=now()`, [JSON.stringify(b)]);
    await audit(null, user, 'update', 'settings', 'company');
    return { ok: true };
  },
  'POST billing': async ({ user, body }) => {
    need(user, 'settings');
    const pre = z.string().trim().regex(/^[A-Z0-9]{2,8}$/, 'préfixe : 2 à 8 lettres majuscules ou chiffres');
    const b = z.object({ tva_rate: z.coerce.number().min(0).max(100), apply_tva: z.boolean(), currency: z.literal('FCFA').default('FCFA'),
      order_prefix: pre, invoice_prefix: pre, quote_prefix: pre, due_days: z.coerce.number().int().min(0).max(365), quote_valid_days: z.coerce.number().int().min(1).max(365),
      invoice_footer: s(300) }).parse(body);
    await q(`INSERT INTO settings (key, value, updated_at) VALUES ('billing', $1, now()) ON CONFLICT (key) DO UPDATE SET value=$1, updated_at=now()`, [JSON.stringify(b)]);
    await audit(null, user, 'update', 'settings', 'billing');
    return { ok: true };
  },
  'POST site': async ({ user, body }) => {
    need(user, 'settings');
    const b = z.object({ id: z.coerce.number().int(), name: z.string().trim().min(2).max(120), address: s(300), phone: s(60) }).parse(body);
    const r = await one('UPDATE sites SET name=$2, address=$3, phone=$4 WHERE id=$1 RETURNING id', [b.id, b.name, b.address, b.phone]);
    if (!r) throw notFound('Site introuvable.');
    await audit(null, user, 'update', 'site', b.id);
    return { ok: true };
  },
  'POST user_create': async ({ user, body }) => {
    need(user, 'settings');
    const b = z.object({ name: z.string().trim().min(2).max(120), email: z.string().trim().email().max(200), role: z.enum(Object.keys(ROLES)),
      site_id: z.coerce.number().int().positive().nullable().optional() }).parse(body);
    if (b.site_id && !(await one('SELECT 1 FROM sites WHERE id=$1', [b.site_id]))) throw bad('Site introuvable.');
    const pw = tempPassword();
    const r = await one(`INSERT INTO users (email, name, role, site_id, password_hash, must_change_password) VALUES ($1,$2,$3,$4,$5,true) RETURNING id`,
      [b.email, b.name, b.role, b.site_id || null, await hashPassword(pw)]);
    await audit(null, user, 'create', 'user', r.id, { role: b.role, site_id: b.site_id || null });
    // Le mot de passe provisoire n'est montré qu'une fois, au gérant qui crée le compte.
    return { id: r.id, temp_password: pw };
  },
  'POST request_approve': async ({ user, body }) => {
    need(user, 'settings');
    const b = z.object({ id: z.coerce.number().int(), role: z.enum(Object.keys(ROLES)), site_id: z.coerce.number().int().positive().nullable().optional() }).parse(body);
    return tx(async (c) => {
      const r = await c.one('SELECT * FROM account_requests WHERE id=$1 FOR UPDATE', [b.id]);
      if (!r) throw notFound('Cette demande a déjà été traitée.');
      if (b.site_id && !(await c.one('SELECT 1 FROM sites WHERE id=$1', [b.site_id]))) throw bad('Site introuvable.');
      const site = b.role === 'gerant' ? null : (b.site_id || null);
      const u = await c.one('INSERT INTO users (email, name, role, site_id, password_hash) VALUES ($1,$2,$3,$4,$5) RETURNING id', [r.email, r.name, b.role, site, r.password_hash]);
      await c.q('DELETE FROM account_requests WHERE id=$1', [r.id]);
      await audit(c, user, 'approve', 'user', u.id, { role: b.role, site_id: site });
      return { id: u.id };
    });
  },
  'POST request_refuse': async ({ user, body }) => {
    need(user, 'settings');
    const r = await one('DELETE FROM account_requests WHERE id=$1 RETURNING email', [z.coerce.number().int().parse(body.id)]);
    if (!r) throw notFound('Cette demande a déjà été traitée.');
    await audit(null, user, 'refuse', 'account_request', body.id, { email: r.email });
    return { ok: true };
  },
  'POST user_update': async ({ user, body }) => {
    need(user, 'settings');
    const b = z.object({ id: z.coerce.number().int(), name: z.string().trim().min(2).max(120), role: z.enum(Object.keys(ROLES)),
      site_id: z.coerce.number().int().positive().nullable().optional(), active: z.boolean() }).parse(body);
    return tx(async (c) => {
      const u = await c.one('SELECT id, role, active FROM users WHERE id=$1 FOR UPDATE', [b.id]);
      if (!u) throw notFound('Utilisateur introuvable.');
      if (u.role === 'gerant' && u.active && (b.role !== 'gerant' || !b.active) && (await activeGerants(c, b.id)) === 0)
        throw conflict('Il doit rester au moins un gérant actif.');
      await c.q('UPDATE users SET name=$2, role=$3, site_id=$4, active=$5 WHERE id=$1', [b.id, b.name, b.role, b.role === 'gerant' ? null : (b.site_id || null), b.active]);
      // Tout changement de droits ferme les sessions ouvertes de la personne.
      if (u.role !== b.role || !b.active) await c.q('DELETE FROM sessions WHERE user_id=$1', [b.id]);
      await audit(c, user, 'update', 'user', b.id, { role: b.role, active: b.active, site_id: b.site_id || null });
      return { ok: true };
    });
  },
  'POST user_reset': async ({ user, body }) => {
    need(user, 'settings');
    const id = z.coerce.number().int().parse(body.id);
    const pw = tempPassword();
    const r = await one('UPDATE users SET password_hash=$2, must_change_password=true WHERE id=$1 RETURNING id', [id, await hashPassword(pw)]);
    if (!r) throw notFound('Utilisateur introuvable.');
    await q('DELETE FROM sessions WHERE user_id=$1', [id]);
    await audit(null, user, 'reset_password', 'user', id);
    return { temp_password: pw };
  },
}, { auth: requireUser });
