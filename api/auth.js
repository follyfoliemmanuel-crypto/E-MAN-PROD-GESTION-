import crypto from 'node:crypto';
import { z } from 'zod';
import { route, HttpError, bad } from './_lib/http.js';
import { q, one } from './_lib/db.js';
import { currentUser, requireUser, login, destroySession, createSession, hashPassword, verifyPassword, passwordProblem, permissionsOf, setupAllowed, setupFailed, ROLES } from './_lib/auth.js';
import { getSettings, audit } from './_lib/common.js';

// Sur votre PC (serveur local, accessible seulement depuis ce PC) le code n'est pas demandé. En ligne, il est obligatoire
// et la valeur d'exemple est refusée.
const isLocal = () => process.env.LOCAL_SERVER === '1' && !process.env.VERCEL;
const setupCode = () => { const c = (process.env.SETUP_CODE || '').trim(); return c.length >= 8 && !c.startsWith('choisissez-un-code') ? c : ''; };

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
    if (!user) {
      const first = await needsSetup(), code = !!setupCode();
      return { user: null, needsSetup: first, setupEnabled: code || (isLocal() && first), setupCodeRequired: code || !isLocal() };
    }
    const { company, billing } = await getSettings();
    return { user: { ...user, role_label: ROLES[user.role] }, permissions: permissionsOf(user), sites: await sitesFor(user), company, billing };
  },
  'POST login': async ({ req, res, body }) => {
    const b = z.object({ email: z.string().trim().email('e-mail invalide').max(200), password: z.string().min(1).max(200) }).parse(body);
    await login(req, res, b.email, b.password);
    return { ok: true };
  },
  'POST logout': async ({ req, res }) => { await destroySession(req, res); return { ok: true }; },

  // Installation : crée un compte gérant, le premier ou un suivant. Toujours protégé par SETUP_CODE.
  // Exception : sur votre PC, sans SETUP_CODE, seul le tout premier compte peut être créé.
  'POST setup': async ({ req, res, body }) => {
    const b = z.object({ code: z.string().trim().max(200).default(''), name: z.string().trim().min(2).max(120), email: z.string().trim().email().max(200), password: z.string() }).parse(body);
    const firstLocal = isLocal() && !setupCode();
    if (!firstLocal) {
      if (!setupCode()) throw new HttpError(403, 'Ajoutez la variable SETUP_CODE dans Vercel puis redéployez le site.');
      if (!(await setupAllowed(req))) throw new HttpError(429, 'Trop de codes incorrects. Réessayez dans une heure.');
      const h = (s) => crypto.createHash('sha256').update(s).digest();
      if (!crypto.timingSafeEqual(h(b.code), h(setupCode()))) {
        await setupFailed(req);
        throw new HttpError(403, 'Code d’installation incorrect. Copiez la valeur exacte de SETUP_CODE dans Vercel ; si vous venez de la changer, redéployez le site.');
      }
    }
    const p = passwordProblem(b.password); if (p) throw bad(p);
    const u = await one(`INSERT INTO users (email, name, role, password_hash) SELECT $1, $2, 'gerant', $3 ${firstLocal ? 'WHERE NOT EXISTS (SELECT 1 FROM users)' : ''} RETURNING id`, [b.email, b.name, await hashPassword(b.password)]);
    if (!u) throw new HttpError(409, 'Un gérant existe déjà. Il peut en ajouter un autre dans Paramètres › Utilisateurs.');
    await audit(null, { id: u.id }, 'setup', 'user', u.id);
    await createSession(res, u.id, req);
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
