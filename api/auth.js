import crypto from 'node:crypto';
import { z } from 'zod';
import { route, HttpError, bad } from './_lib/http.js';
import { q, one } from './_lib/db.js';
import { currentUser, requireUser, login, destroySession, createSession, hashPassword, verifyPassword, passwordProblem, permissionsOf, signupAllowed, ROLES } from './_lib/auth.js';
import { getSettings, audit } from './_lib/common.js';

// Sur votre PC (serveur local, accessible seulement depuis ce PC) le code n'est pas demandé. En ligne, il est obligatoire
// et la valeur d'exemple est refusée.
const isLocal = () => process.env.LOCAL_SERVER === '1' && !process.env.VERCEL;
const setupCode = () => { const c = process.env.SETUP_CODE || ''; return c.length >= 8 && !c.startsWith('choisissez-un-code') ? c : ''; };

async function needsSetup() {
  const r = await one('SELECT count(*)::int AS n FROM users');
  return r.n === 0;
}
async function sitesFor(user) {
  return user.site_id
    ? q('SELECT id, code, name, address, phone FROM sites WHERE id=$1', [user.site_id])
    : q('SELECT id, code, name, address, phone FROM sites WHERE active ORDER BY id');
}

export default route({
  'GET me': async ({ req, res }) => {
    const user = await currentUser(req, res);
    if (!user) return { user: null, needsSetup: await needsSetup(), setupEnabled: isLocal() || !!setupCode(), setupCodeRequired: !isLocal(), publicSites: await q('SELECT id, name FROM sites WHERE active ORDER BY id') };
    const { company, billing } = await getSettings();
    return { user: { ...user, role_label: ROLES[user.role] }, permissions: permissionsOf(user), sites: await sitesFor(user), company, billing };
  },
  'POST login': async ({ req, res, body }) => {
    const b = z.object({ email: z.string().trim().email('e-mail invalide').max(200), password: z.string().min(1).max(200) }).parse(body);
    await login(req, res, b.email, b.password);
    return { ok: true };
  },
  'POST logout': async ({ req, res }) => { await destroySession(req, res); return { ok: true }; },

  // Création du premier compte gérant, protégée par le code SETUP_CODE (variable d'environnement).
  'POST setup': async ({ req, res, body }) => {
    const b = z.object({ code: z.string().max(200).default(''), name: z.string().trim().min(2).max(120), email: z.string().trim().email().max(200), password: z.string() }).parse(body);
    const h = (s) => crypto.createHash('sha256').update(s).digest();
    const okCode = isLocal() || (!!setupCode() && crypto.timingSafeEqual(h(b.code), h(setupCode())));
    if (!okCode) throw new HttpError(403, 'Code d’installation incorrect.');
    const p = passwordProblem(b.password); if (p) throw bad(p);
    const hash = await hashPassword(b.password);
    // Insertion conditionnelle : impossible de créer un 2e gérant par cette voie.
    const u = await one(`INSERT INTO users (email, name, role, password_hash)
      SELECT $1, $2, 'gerant', $3 WHERE NOT EXISTS (SELECT 1 FROM users) RETURNING id`, [b.email, b.name, hash]);
    if (!u) throw new HttpError(409, 'L’application est déjà installée.');
    await audit(null, { id: u.id }, 'setup', 'user', u.id);
    await createSession(res, u.id, req);
    return { ok: true };
  },

  // Demande de compte. Aucun rôle n'est accepté du navigateur : le gérant le choisit en validant.
  'POST signup': async ({ req, body }) => {
    const b = z.object({ name: z.string().trim().min(2).max(120), email: z.string().trim().email().max(200), phone: z.string().trim().max(40).default(''),
      site_id: z.coerce.number().int().positive().nullable().optional(), password: z.string() }).parse(body);
    const p = passwordProblem(b.password); if (p) throw bad(p);
    if (await needsSetup()) throw new HttpError(409, 'Le compte du gérant doit être créé en premier.');
    if (!(await signupAllowed(req))) throw new HttpError(429, 'Trop de demandes depuis cette connexion. Réessayez dans une heure.');
    const hash = await hashPassword(b.password);
    if ((await one('SELECT count(*)::int AS n FROM account_requests')).n >= 100) throw new HttpError(429, 'Trop de demandes en attente. Contactez le gérant.');
    // Même réponse si l'e-mail est déjà connu : la page ne révèle pas qui a un compte, et rien n'est écrasé.
    await q(`INSERT INTO account_requests (name, email, phone, site_id, password_hash)
      SELECT $1,$2,$3,(SELECT id FROM sites WHERE id=$4 AND active),$5 WHERE NOT EXISTS (SELECT 1 FROM users WHERE lower(email)=lower($2)) ON CONFLICT DO NOTHING`, [b.name, b.email, b.phone, b.site_id ?? null, hash]);
    return { ok: true };
  },

  'POST password': async ({ req, res, body }) => {
    const user = await requireUser(req, res, { allowTemp: true });
    const b = z.object({ current: z.string().max(200), next: z.string() }).parse(body);
    const row = await one('SELECT password_hash FROM users WHERE id=$1', [user.id]);
    if (!(await verifyPassword(b.current, row.password_hash))) throw bad('Mot de passe actuel incorrect.');
    const p = passwordProblem(b.next); if (p) throw bad(p);
    await q('UPDATE users SET password_hash=$1, must_change_password=false WHERE id=$2', [await hashPassword(b.next), user.id]);
    // Déconnecte les autres appareils, garde une nouvelle session ici.
    await q('DELETE FROM sessions WHERE user_id=$1', [user.id]);
    await createSession(res, user.id, req);
    await audit(null, user, 'password_change', 'user', user.id);
    return { ok: true };
  },
});
