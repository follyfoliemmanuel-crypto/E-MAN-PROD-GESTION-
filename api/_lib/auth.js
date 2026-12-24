// Authentification : mots de passe scrypt, sessions en base, cookie HttpOnly.
// Le rôle et le site d'un utilisateur ne viennent jamais du navigateur : ils sont lus en base.
import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { q, one } from './db.js';
import { HttpError, forbidden, parseCookies, clientIp } from './http.js';

const scrypt = promisify(crypto.scrypt);
export const COOKIE = 'ep_session';
const SESSION_DAYS = 30;

export async function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(pw.normalize('NFKC'), salt, 64, { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  return `scrypt$16384$8$1$${salt.toString('base64')}$${key.toString('base64')}`;
}
export async function verifyPassword(pw, stored) {
  try {
    const [algo, N, r, p, s, k] = String(stored).split('$');
    if (algo !== 'scrypt') return false;
    const key = Buffer.from(k, 'base64');
    const got = await scrypt(pw.normalize('NFKC'), Buffer.from(s, 'base64'), key.length, { N: +N, r: +r, p: +p, maxmem: 64 * 1024 * 1024 });
    return crypto.timingSafeEqual(key, got);
  } catch { return false; }
}
// Pour comparer en temps constant même quand l'e-mail n'existe pas
const DUMMY = 'scrypt$16384$8$1$AAAAAAAAAAAAAAAAAAAAAA==$' + Buffer.alloc(64).toString('base64');

export function passwordProblem(pw) {
  if (typeof pw !== 'string' || pw.length < 10) return 'Le mot de passe doit faire au moins 10 caractères.';
  if (pw.length > 200) return 'Mot de passe trop long.';
  if (!/[a-zA-Z]/.test(pw) || !/[0-9]/.test(pw)) return 'Le mot de passe doit contenir des lettres et des chiffres.';
  return null;
}

const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const secure = () => process.env.COOKIE_INSECURE !== '1';

function cookieHeader(token, maxAgeSec) {
  return `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}${secure() ? '; Secure' : ''}`;
}

export async function createSession(res, userId, req) {
  const token = crypto.randomBytes(32).toString('base64url');
  await q(`INSERT INTO sessions (token_hash, user_id, expires_at, user_agent) VALUES ($1,$2, now() + interval '${SESSION_DAYS} days', $3)`,
    [sha(token), userId, String(req.headers['user-agent'] || '').slice(0, 300)]);
  res.setHeader('Set-Cookie', cookieHeader(token, SESSION_DAYS * 86400));
}
export async function destroySession(req, res) {
  const t = parseCookies(req)[COOKIE];
  if (t) await q('DELETE FROM sessions WHERE token_hash=$1', [sha(t)]);
  res.setHeader('Set-Cookie', cookieHeader('', 0));
}

// Lit la session ; renvoie l'utilisateur ou null. Prolonge la session (glissante).
export async function currentUser(req, res) {
  const t = parseCookies(req)[COOKIE];
  if (!t || t.length > 100) return null;
  const row = await one(`
    SELECT s.id AS sid, s.last_seen_at, u.id, u.email, u.name, u.role, u.site_id, u.must_change_password, st.name AS site_name
      FROM sessions s JOIN users u ON u.id = s.user_id LEFT JOIN sites st ON st.id = u.site_id
     WHERE s.token_hash = $1 AND s.expires_at > now() AND u.active`, [sha(t)]);
  if (!row) return null;
  if (Date.now() - new Date(row.last_seen_at).getTime() > 6 * 3600 * 1000) {
    await q(`UPDATE sessions SET last_seen_at = now(), expires_at = now() + interval '${SESSION_DAYS} days' WHERE id=$1`, [row.sid]);
    res.setHeader('Set-Cookie', cookieHeader(t, SESSION_DAYS * 86400));
  }
  const { sid, last_seen_at, ...user } = row;
  return user;
}

export async function requireUser(req, res, { allowTemp = false } = {}) {
  const u = await currentUser(req, res);
  if (!u) throw new HttpError(401, 'Session expirée. Reconnectez-vous.');
  // Mot de passe provisoire : aucun accès aux données tant qu'il n'est pas remplacé.
  if (u.must_change_password && !allowTemp) throw forbidden('Changez d’abord votre mot de passe provisoire.');
  return u;
}

// Limite de tentatives de connexion : 8 échecs / 15 min par e-mail, 30 par adresse IP.
export async function loginAllowed(req, email) {
  const ip = clientIp(req);
  const r = await one(`SELECT
      count(*) FILTER (WHERE key = $1 AND NOT ok) AS by_email,
      count(*) FILTER (WHERE key = $2 AND NOT ok) AS by_ip
    FROM login_attempts WHERE at > now() - interval '15 minutes' AND key IN ($1,$2)`, ['e:' + email.toLowerCase(), 'i:' + ip]);
  return Number(r.by_email) < 8 && Number(r.by_ip) < 30;
}
// Demandes de compte : 10 par heure et par adresse IP.
export async function signupAllowed(req) {
  const key = 's:' + clientIp(req);
  const r = await one(`SELECT count(*)::int AS n FROM login_attempts WHERE key=$1 AND at > now() - interval '1 hour'`, [key]);
  if (r.n >= 10) return false;
  await q('INSERT INTO login_attempts (key, ok) VALUES ($1, true)', [key]); return true;
}
export async function recordLogin(req, email, ok) {
  const ip = clientIp(req);
  await q(`INSERT INTO login_attempts (key, ok) VALUES ($1,$3),($2,$3)`, ['e:' + email.toLowerCase(), 'i:' + ip, ok]);
  if (Math.random() < 0.05) {
    await q(`DELETE FROM login_attempts WHERE at < now() - interval '2 days'`);
    await q('DELETE FROM sessions WHERE expires_at < now()');
  }
}

export async function login(req, res, email, password) {
  if (!(await loginAllowed(req, email))) throw new HttpError(429, 'Trop de tentatives. Réessayez dans 15 minutes.');
  const u = await one('SELECT id, password_hash, active FROM users WHERE lower(email) = lower($1)', [email]);
  // Compte demandé mais pas encore validé : on ne le dit qu'à la personne qui connaît le mot de passe.
  const wait = u ? null : await one('SELECT password_hash FROM account_requests WHERE lower(email) = lower($1)', [email]).catch(() => null);
  const ok = await verifyPassword(password, u ? u.password_hash : wait ? wait.password_hash : DUMMY);
  if (wait && ok) { await recordLogin(req, email, true); throw forbidden('Votre compte attend la validation du gérant. Réessayez après son accord.'); }
  if (!u || !ok || !u.active) {
    await recordLogin(req, email, false);
    throw new HttpError(401, 'E-mail ou mot de passe incorrect.');
  }
  await recordLogin(req, email, true);
  await q('UPDATE users SET last_login_at = now() WHERE id=$1', [u.id]);
  await createSession(res, u.id, req);
}

// ---------- droits ----------
export const ROLES = {
  gerant: 'Gérant',
  facturation: 'Responsable devis & facturation',
  atelier: "Chef d'atelier",
  accueil: 'Accueil / secrétariat',
};
const P = {
  'clients.write': ['gerant', 'facturation', 'accueil'],
  'orders.write': ['gerant', 'facturation', 'accueil'],
  'orders.status': ['gerant', 'facturation', 'atelier', 'accueil'],
  'money.read': ['gerant', 'facturation', 'accueil'],
  'docs.read': ['gerant', 'facturation', 'accueil'],
  'quotes.write': ['gerant', 'facturation', 'accueil'],
  'invoices.write': ['gerant', 'facturation'],
  'payments.write': ['gerant', 'facturation', 'accueil'],
  'payments.cancel': ['gerant'],
  'stock.move': ['gerant', 'atelier', 'accueil'],
  'stock.items': ['gerant', 'atelier'],
  'excel.export': ['gerant', 'facturation'],
  'excel.import': ['gerant'],
  'reports': ['gerant'],
  'settings': ['gerant'],
};
export const can = (user, perm) => !!P[perm]?.includes(user.role);
export function need(user, perm) { if (!can(user, perm)) throw forbidden(); }
export function permissionsOf(user) { return Object.keys(P).filter((p) => can(user, p)); }

// ---------- sites ----------
// Renvoie la liste des sites visibles, filtrée par ?site= si fourni.
export function siteScope(user, requested) {
  const r = requested === undefined || requested === '' || requested === 'all' ? null : Number(requested);
  if (user.site_id) {
    if (r && r !== user.site_id) throw forbidden("Vous n'avez accès qu'à votre site.");
    return [user.site_id];
  }
  return r ? [r] : null; // null = tous les sites
}
export function assertSite(user, siteId) {
  if (!siteId) throw new HttpError(400, 'Site manquant.');
  if (user.site_id && Number(siteId) !== user.site_id) throw forbidden("Vous n'avez accès qu'à votre site.");
}
// Fragment SQL « col = ANY($n) » ou « true »
export function siteFilter(sites, col, params) {
  if (!sites) return 'true';
  params.push(sites);
  return `${col} = ANY($${params.length})`;
}
