// Outils HTTP communs aux fonctions /api (Vercel ou serveur local).
import { z, ZodError } from 'zod';

// Messages de validation en français
z.config(z.locales.fr());
const LABELS = {
  name: 'Nom', email: 'E-mail', password: 'Mot de passe', next: 'Nouveau mot de passe', current: 'Mot de passe actuel', code: 'Code d’installation',
  client_id: 'Client', site_id: 'Site', order_id: 'Commande', invoice_id: 'Facture', item_id: 'Article', order_date: 'Date de commande', due_date: 'Échéance',
  issue_date: 'Date d’émission', service_type: 'Type de prestation', quantity: 'Quantité', unit_price: 'Prix unitaire', tva_rate: 'TVA', amount: 'Montant',
  method: 'Mode de paiement', paid_at: 'Date de paiement', lines: 'Lignes', designation: 'Désignation', ref: 'Référence', category: 'Catégorie', unit: 'Unité',
  alert_threshold: 'Seuil d’alerte', unit_cost: 'Coût unitaire', reason: 'Motif', role: 'Rôle', phone: 'Téléphone', kind: 'Type', status: 'Statut',
  order_prefix: 'Préfixe des commandes', invoice_prefix: 'Préfixe des factures', quote_prefix: 'Préfixe des devis', due_days: 'Délai de paiement',
  quote_valid_days: 'Validité des devis', payment_terms_days: 'Délai de paiement', body: 'Note', rows: 'Classeur', from: 'Date de début', to: 'Date de fin', priority: 'Priorité', format: 'Format', material: 'Support',
};
function fieldLabel(path) {
  const parts = path.filter((p) => typeof p === 'string');
  const line = path.find((p) => typeof p === 'number');
  const base = LABELS[parts[parts.length - 1]] || parts[parts.length - 1] || 'Champ';
  return line !== undefined && parts[0] === 'lines' ? `Ligne ${line + 1} — ${base}` : base;
}

export class HttpError extends Error {
  constructor(status, message, extra) { super(message); this.status = status; this.expose = true; this.extra = extra; }
}
export const bad = (m, extra) => new HttpError(400, m, extra);
export const forbidden = (m = 'Action non autorisée pour votre rôle.') => new HttpError(403, m);
export const notFound = (m = 'Introuvable.') => new HttpError(404, m);
export const conflict = (m) => new HttpError(409, m);

// Validations communes
export const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'date invalide').refine((s) => {
  const d = new Date(s + 'T00:00:00Z'); return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s && s >= '2000-01-01' && s <= '2100-12-31';
}, 'date invalide');
export function idOf(v) {
  const n = Number(v); if (!Number.isInteger(n) || n < 1 || n > 2147483647) throw notFound(); return n;
}

// Traduit une erreur PostgreSQL ou réseau en réponse claire (null = erreur inconnue).
const DOUBLONS = {
  docs_une_facture_par_commande: 'Cette commande a déjà une facture.', docs_une_facture_par_devis: 'Ce devis a déjà une facture.',
  orders_une_par_devis: 'Ce devis a déjà une commande.', users_email_uq: 'Un compte existe déjà avec cet e-mail.',
  stock_items_site_id_ref_key: 'Cette référence existe déjà sur ce site.',
};
const NET = new Set(['ENOTFOUND', 'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'EAI_AGAIN', 'EHOSTUNREACH', 'NO_DB', '08000', '08001', '08003', '08006', '57P01', '57P03', '53300', '28P01', '28000', '3D000']);
export function dbError(e) {
  const c = e?.code || '';
  if (c === 'EP001') return [409, e.message];
  if (c === '23505') return [409, DOUBLONS[e.constraint] || 'Cette valeur existe déjà (doublon).'];
  if (c === '23503') return [409, 'Élément lié introuvable ou encore utilisé.'];
  if (c === '23514') return [409, e.constraint === 'stock_jamais_negatif' ? 'Stock insuffisant.' : 'Valeur refusée par la base.'];
  if (c === '42P01') return [503, 'Base de données non installée : les tables manquent (npm run db:migrate ou db/install.sql).'];
  if (c === '40001' || c === '40P01' || c === '55P03') return [409, 'Une autre personne modifiait la même chose. Réessayez.'];
  if (c.startsWith('22')) return [400, 'Valeur invalide.'];
  if (NET.has(c) || /timeout|terminated unexpectedly/i.test(e?.message || '')) return [503, 'Base de données injoignable. Vérifiez la connexion Internet et DATABASE_URL.'];
  return null;
}

export async function readBody(req, max = 1_000_000) {
  if (req.body !== undefined && req.body !== null && typeof req.body !== 'string' && !Buffer.isBuffer(req.body)) return req.body;
  let raw = typeof req.body === 'string' ? req.body : Buffer.isBuffer(req.body) ? req.body.toString('utf8') : null;
  if (raw === null) {
    raw = await new Promise((resolve, reject) => {
      const parts = []; let n = 0;
      req.on('data', (c) => { n += c.length; if (n > max) { reject(bad('Requête trop volumineuse.')); req.destroy(); } else parts.push(c); });
      req.on('end', () => resolve(Buffer.concat(parts).toString('utf8'))); req.on('error', reject);
    });
  }
  if (!raw) return {};
  try { return JSON.parse(raw); } catch { throw bad('JSON invalide.'); }
}

export function queryOf(req) {
  if (req.query) return req.query;
  const u = new URL(req.url, 'http://x');
  return Object.fromEntries(u.searchParams.entries());
}

export function send(res, status, data, headers = {}) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  for (const [k, v] of Object.entries(headers)) res.setHeader(k, v);
  res.end(JSON.stringify(data));
}

const safeDecode = (s) => { try { return decodeURIComponent(s); } catch { return ''; } };
export function parseCookies(req) {
  const out = {};
  for (const part of (req.headers.cookie || '').split(';')) {
    const i = part.indexOf('='); if (i < 0) continue;
    out[part.slice(0, i).trim()] = safeDecode(part.slice(i + 1).trim());
  }
  return out;
}

export function clientIp(req) {
  const xf = req.headers['x-forwarded-for'];
  return (Array.isArray(xf) ? xf[0] : (xf || '')).split(',')[0].trim() || req.socket?.remoteAddress || 'inconnue';
}

// Anti-CSRF : toute écriture doit venir de notre interface (en-tête personnalisé
// impossible à poser depuis un formulaire d'un autre site) et, si le navigateur
// envoie Origin, de notre propre domaine.
export function checkCsrf(req) {
  if (req.method === 'GET' || req.method === 'HEAD') return;
  if (req.headers['x-ep'] !== '1') throw forbidden('Requête refusée (protection CSRF).');
  const origin = req.headers.origin;
  if (origin) {
    // Le domaine de la page doit être celui qui reçoit la requête (Host, ou X-Forwarded-Host derrière un proxy).
    const hosts = [req.headers.host, ...String(req.headers['x-forwarded-host'] || '').split(',')].map((h) => String(h || '').trim().toLowerCase()).filter(Boolean);
    let oh; try { oh = new URL(origin).host.toLowerCase(); } catch { oh = ''; }
    if (!oh || !hosts.includes(oh)) throw forbidden('Origine non autorisée.');
  }
}

// Petit routeur : handlers[`${METHOD} ${action}`] ; action vient de ?a=...
export function route(handlers, { auth, maxBody } = {}) {
  return async function handler(req, res) {
    try {
      checkCsrf(req);
      const query = queryOf(req);
      const action = query.a || '';
      const key = `${req.method} ${action}`;
      const fn = handlers[key];
      if (!fn) throw notFound('Action inconnue.');
      const body = req.method === 'GET' ? {} : await readBody(req, maxBody);
      if (!body || typeof body !== 'object' || Array.isArray(body)) throw bad('Données invalides.');
      const ctx = { req, res, query, body };
      if (auth) ctx.user = await auth(req, res);
      const out = await fn(ctx);
      if (out === undefined) return; // réponse déjà envoyée (PDF…)
      send(res, 200, out);
    } catch (e) {
      if (e instanceof ZodError) {
        const first = (e.issues || [])[0];
        return send(res, 400, { error: first ? `${fieldLabel(first.path)} : ${first.message}` : 'Données invalides.' });
      }
      if (e && e.expose) return send(res, e.status, { error: e.message, ...(e.extra || {}) });
      const known = dbError(e);
      if (known) { if (known[0] === 503) console.error('[api]', e.code || '', e.message); return send(res, known[0], { error: known[1] }); }
      console.error('[api]', e);
      send(res, 500, { error: 'Erreur interne. Réessayez dans un instant.' });
    }
  };
}
