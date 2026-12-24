// Appels API, formatage et libellés.
export class ApiError extends Error { constructor(status, message) { super(message); this.status = status; } }

let onUnauthorized = () => {};
export const setUnauthorizedHandler = (fn) => { onUnauthorized = fn; };

export async function api(ep, action, { query, body, method } = {}) {
  const qs = new URLSearchParams({ a: action });
  for (const [k, v] of Object.entries(query || {})) if (v !== undefined && v !== null && v !== '') qs.set(k, v);
  const m = method || (body ? 'POST' : 'GET');
  let r;
  try {
    r = await fetch(`/api/${ep}?${qs}`, {
      method: m, credentials: 'same-origin',
      headers: m === 'GET' ? {} : { 'Content-Type': 'application/json', 'X-EP': '1' },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch { throw new ApiError(0, 'Connexion impossible. Vérifiez votre réseau.'); }
  let data = null; try { data = await r.json(); } catch { /* vide */ }
  if (!r.ok) {
    if (r.status === 401 && !(ep === 'auth' && action === 'login')) onUnauthorized();
    throw new ApiError(r.status, data?.error || 'Erreur inattendue.');
  }
  return data;
}

// Télécharge un fichier produit par le serveur, avec un vrai message en cas d'erreur.
export async function download(ep, action, query) {
  const qs = new URLSearchParams({ a: action });
  for (const [k, v] of Object.entries(query || {})) if (v !== undefined && v !== null && v !== '') qs.set(k, v);
  let r; try { r = await fetch(`/api/${ep}?${qs}`, { credentials: 'same-origin' }); } catch { throw new ApiError(0, 'Connexion impossible. Vérifiez votre réseau.'); }
  if (!r.ok) { if (r.status === 401) onUnauthorized(); throw new ApiError(r.status, (await r.json().catch(() => null))?.error || 'Téléchargement impossible.'); }
  saveBlob(await r.blob(), /filename="([^"]+)"/.exec(r.headers.get('content-disposition') || '')?.[1] || 'fichier');
}
export function saveBlob(blob, name) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}

export const fcfa = (n) => (n === undefined || n === null ? '—' : `${new Intl.NumberFormat('fr-FR').format(Math.round(n)).replace(/\u202f/g, ' ')} FCFA`);
export const num = (n) => new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 }).format(Number(n) || 0).replace(/\u202f/g, ' ');
export const dfr = (iso) => (iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '—');
export const dtfr = (iso) => (iso ? new Date(iso).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Africa/Lome' }) : '—');
export const today = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Africa/Lome' });
export const monthLabel = () => new Date().toLocaleDateString('fr-FR', { month: 'long', year: 'numeric', timeZone: 'Africa/Lome' });

export const ORDER_STATUS = {
  brouillon: ['Brouillon', 'grey'], en_attente: ['En attente', 'grey'], en_cours: ['En cours', 'blue'],
  terminee: ['Terminée', 'green'], livree: ['Livrée', 'teal'], annulee: ['Annulée', 'red'],
};
export const PAY_STATUS = {
  payee: ['Payée', 'green'], partielle: ['Partielle', 'amber'], impayee: ['Impayée', 'red'], en_retard: ['En retard', 'red'], annulee: ['Annulée', 'grey'],
  brouillon: ['Brouillon', 'grey'], emis: ['Émis', 'blue'], accepte: ['Accepté', 'green'], refuse: ['Refusé', 'red'], annule: ['Annulé', 'grey'],
};
export const STOCK_STATUS = { normal: ['Normal', 'green'], bas: ['Stock bas', 'amber'], rupture: ['Rupture', 'red'] };
export const METHODS = { especes: 'Espèces', mobile_money: 'Mobile Money (T-Money / Flooz)', virement: 'Virement bancaire', cheque: 'Chèque', carte: 'Carte bancaire', autre: 'Autre' };
export const CATEGORIES = { papiers: 'Papiers', baches_vinyles: 'Bâches & vinyles', encres_toners: 'Encres & toners', finition: 'Finition', dtf_textile: 'DTF & textile', autre: 'Autre' };
export const SERVICES = ['Impression numérique', 'Photocopie', 'Bâches publicitaires', 'Autocollants / vinyle', 'Impression DTF', 'Sérigraphie', 'Cartes de visite', 'Flyers', 'Affiches', 'Brochures', 'Roll-up / kakémono', 'Infographie', 'Gadgets personnalisés', 'Autre'];

export const initials = (name = '') => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('');
