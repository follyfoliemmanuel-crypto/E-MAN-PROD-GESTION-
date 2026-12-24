// Colonnes reconnues à l'import Excel, avec les titres courants. Partagé entre l'interface et le serveur.
export const norm = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/n°|nº|#/g, 'numero ').replace(/[^a-z0-9%]+/g, ' ').trim();

export const TYPES = {
  clients: {
    label: 'Clients',
    fields: {
      name: ['Client', true, 'nom', 'entreprise', 'nom du client', 'client entreprise', 'raison sociale', 'societe', 'nom complet', 'nom et prenoms'],
      kind: ['Type', false, 'type de client', 'categorie'],
      contact_name: ['Contact', false, 'contact principal', 'nom du contact', 'interlocuteur', 'responsable'],
      phone: ['Téléphone', false, 'tel', 'telephone whatsapp', 'whatsapp', 'numero', 'numero de telephone', 'mobile', 'portable'],
      email: ['E-mail', false, 'mail', 'email', 'courriel', 'adresse mail', 'adresse email'],
      address: ['Adresse', false, 'quartier', 'localisation', 'ville'],
      nif: ['NIF', false], rccm: ['RCCM', false],
      payment_terms_days: ['Délai de paiement (jours)', false, 'delai de paiement', 'delai'],
    },
  },
  stock: {
    label: 'Stock & matières',
    fields: {
      ref: ['Référence', true, 'ref', 'code', 'code article'],
      name: ['Désignation', true, 'article', 'nom', 'produit', 'matiere', 'libelle', 'designation article'],
      site: ['Site', false, 'boutique', 'agence', 'lieu'],
      category: ['Catégorie', false, 'famille', 'type'],
      unit: ['Unité', false, 'unite de mesure', 'u'],
      quantity: ['Quantité', false, 'qte', 'stock', 'stock actuel', 'en stock', 'quantite en stock', 'stock final', 'stock restant'],
      alert_threshold: ['Seuil d’alerte', false, 'seuil', 'stock minimum', 'stock mini', 'stock min'],
      unit_cost: ['Coût unitaire', false, 'cout', 'prix unitaire', 'prix d achat', 'pu', 'cout unitaire fcfa', 'prix'],
    },
  },
  commandes: {
    label: 'Commandes',
    fields: {
      number: ['N° commande', false, 'commande', 'numero', 'numero de commande'],
      client: ['Client', true, 'nom du client', 'nom', 'entreprise'],
      phone: ['Téléphone', false, 'tel', 'whatsapp', 'contact'],
      site: ['Site', false, 'boutique', 'agence', 'lieu'],
      order_date: ['Date', true, 'date de commande', 'date commande', 'jour'],
      due_date: ['Échéance', false, 'date de livraison', 'livraison', 'livraison prevue', 'date limite'],
      service_type: ['Prestation', true, 'type de prestation', 'service', 'travail', 'travaux', 'designation', 'produit', 'article', 'description'],
      material: ['Support', false, 'matiere', 'papier', 'materiau'],
      format: ['Format', false, 'dimension', 'dimensions', 'taille'],
      quantity: ['Quantité', true, 'qte', 'nombre', 'nb'],
      unit_price: ['Prix unitaire', true, 'pu', 'prix', 'prix unitaire ht', 'pu ht', 'prix unitaire fcfa'],
      tva_rate: ['TVA %', false, 'tva', 'taux tva', 'taux de tva'],
      status: ['Statut', false, 'etat'],
      priority: ['Priorité', false, 'urgence'],
      paid: ['Payé', false, 'deja paye', 'avance', 'acompte', 'montant paye', 'regle', 'verse'],
      method: ['Mode de paiement', false, 'mode', 'paiement', 'moyen de paiement'],
    },
  },
};

// Devine quelle colonne du fichier correspond à quel champ : { champ: index }
export function guessMapping(type, header) {
  const heads = header.map(norm), map = {}, used = new Set();
  const fields = Object.entries(TYPES[type].fields);
  for (const exact of [true, false]) for (const [key, [label, , ...alias]] of fields) {
    if (key in map) continue;
    const names = exact ? [norm(label)] : alias.map(norm);
    const i = names.map((n) => heads.findIndex((h, j) => h === n && !used.has(j))).find((x) => x >= 0);
    if (i !== undefined) { map[key] = i; used.add(i); }
  }
  return map;
}
// Beaucoup de classeurs ont un titre au-dessus du tableau : on cherche la vraie ligne de titres.
export function findHeader(type, rows) {
  let best = 0, score = -1;
  rows.slice(0, 20).forEach((r, i) => { const n = Object.keys(guessMapping(type, r)).length; if (n > score) { score = n; best = i; } });
  return best;
}
export function parseNumber(v, thousands = false) {
  if (typeof v === 'number') return Math.abs(v - Math.round(v)) < 1e-6 ? Math.round(v) : v;
  let s = String(v ?? '').replace(/f\s*cfa|cfa|xof/gi, '').replace(/[\s\u00a0\u202f%]/g, '').replace(/f$/i, '');
  if (!s) return null;
  if (thousands && /^-?\d{1,3}([.,]\d{3})+$/.test(s)) s = s.replace(/[.,]/g, '');
  s = s.replace(',', '.');
  return /^-?\d+(\.\d+)?$/.test(s) ? Number(s) : NaN;
}
