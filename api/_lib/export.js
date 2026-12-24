// Contenu des classeurs exportés. Les colonnes calculées sont de vraies formules Excel.
import { q } from './db.js';
import { siteFilter } from './auth.js';
import { TYPES } from '../../shared/fields.js';

export const L = {
  kind: { pro: 'Professionnel', particulier: 'Particulier' },
  category: { papiers: 'Papiers', baches_vinyles: 'Bâches & vinyles', encres_toners: 'Encres & toners', finition: 'Finition', dtf_textile: 'DTF & textile', autre: 'Autre' },
  status: { brouillon: 'Brouillon', en_attente: 'En attente', en_cours: 'En cours', terminee: 'Terminée', livree: 'Livrée', annulee: 'Annulée' },
  priority: { normale: 'Normale', urgente: 'Urgente' },
  method: { especes: 'Espèces', mobile_money: 'Mobile Money', virement: 'Virement', cheque: 'Chèque', carte: 'Carte', autre: 'Autre' },
  pay: { payee: 'Payée', partielle: 'Partielle', impayee: 'Impayée', en_retard: 'En retard', annulee: 'Annulée' },
};
const col = (label, type = 'text', width = 16, sum = false, list) => ({ label, type, width, sum, list });

const between = (c, f, p) => { let s = ''; if (f.from) { p.push(f.from); s += ` AND ${c} >= $${p.length}`; } if (f.to) { p.push(f.to); s += ` AND ${c} <= $${p.length}`; } return s; };

export const SHEETS = {
  async clients(f) {
    const p = [], s = siteFilter(f.sites, 'o.site_id', p), s2 = siteFilter(f.sites, 'ib.site_id', p);
    const rows = await q(`SELECT c.*, COALESCE(o.n,0)::int AS n, COALESCE(i.billed,0)::bigint AS billed, COALESCE(i.paid,0)::bigint AS paid FROM clients c
      LEFT JOIN (SELECT client_id, count(*) n FROM orders o WHERE status NOT IN ('brouillon','annulee') AND ${s} GROUP BY 1) o ON o.client_id=c.id
      LEFT JOIN (SELECT client_id, sum(total_ttc) billed, sum(LEAST(paid,total_ttc)) paid FROM invoice_balances ib WHERE status='emis' AND ${s2} GROUP BY 1) i ON i.client_id=c.id
      WHERE NOT c.archived ORDER BY lower(c.name), c.id`, p);
    return { name: 'Clients', total: true, columns: [col('Client', 'text', 32), col('Type', 'text', 16, false, Object.values(L.kind)), col('Contact', 'text', 24), col('Téléphone', 'text', 20), col('E-mail', 'text', 28), col('Adresse', 'text', 30),
      col('NIF'), col('RCCM'), col('Délai de paiement (jours)', 'num', 14), col('Nb commandes', 'num', 14, true), col('Total facturé', 'money', 18, true), col('Total réglé', 'money', 18, true), col('Solde dû', 'money', 18, true)],
    rows: rows.map((r, i) => [r.name, L.kind[r.kind], r.contact_name, r.phone, r.email, r.address, r.nif, r.rccm, r.payment_terms_days, r.n, r.billed, r.paid, { f: `K${i + 2}-L${i + 2}`, v: r.billed - r.paid }]) };
  },
  async commandes(f) {
    const p = [];
    const rows = await q(`SELECT o.*, c.name AS client, c.phone, s.name AS site, ob.subtotal_ht, ob.tva_amount, ob.total_ttc, ob.paid FROM orders o JOIN clients c ON c.id=o.client_id JOIN sites s ON s.id=o.site_id
      JOIN order_balances ob ON ob.id=o.id WHERE o.status NOT IN ('brouillon'${f.cancelled ? '' : ",'annulee'"}) AND ${siteFilter(f.sites, 'o.site_id', p)}${between('o.order_date', f, p)} ORDER BY o.order_date, o.id`, p);
    return { name: 'Commandes', total: true, columns: [col('N° commande', 'text', 17), col('Site', 'text', 26), col('Client', 'text', 30), col('Téléphone', 'text', 18), col('Date', 'date', 13), col('Échéance', 'date', 13), col('Prestation', 'text', 26), col('Support', 'text', 22), col('Format', 'text', 14),
      col('Quantité', 'num', 11, true), col('Prix unitaire', 'money', 14), col('Total HT', 'money', 15, true), col('TVA %', 'num', 9), col('TVA', 'money', 13, true), col('Total TTC', 'money', 15, true), col('Payé', 'money', 15, true), col('Reste à payer', 'money', 15, true), col('Statut', 'text', 13), col('Priorité', 'text', 12)],
    rows: rows.map((r, i) => { const n = i + 2; return [r.number, r.site, r.client, r.phone, r.order_date, r.due_date, r.service_type, r.material, r.format, r.quantity, r.unit_price,
      { f: `ROUND(J${n}*K${n},0)`, v: r.subtotal_ht }, r.tva_rate, { f: `ROUND(L${n}*M${n}/100,0)`, v: r.tva_amount }, { f: `L${n}+N${n}`, v: r.total_ttc }, r.paid, { f: `MAX(O${n}-P${n},0)`, v: Math.max(r.total_ttc - r.paid, 0) }, L.status[r.status], L.priority[r.priority]]; }) };
  },
  async factures(f) {
    const p = [];
    const rows = await q(`SELECT d.number, d.issue_date, d.due_date, d.subtotal_ht, d.tva_amount, s.name AS site, c.name AS client, o.number AS order_number, ib.paid, ib.due, ib.pay_status, ib.total_ttc
      FROM docs d JOIN invoice_balances ib ON ib.id=d.id JOIN sites s ON s.id=d.site_id JOIN clients c ON c.id=d.client_id LEFT JOIN orders o ON o.id=d.order_id
      WHERE d.status='emis' AND ${siteFilter(f.sites, 'd.site_id', p)}${between('d.issue_date', f, p)} ORDER BY d.issue_date, d.id`, p);
    return { name: 'Factures', total: true, columns: [col('N° facture', 'text', 17), col('Site', 'text', 26), col('Client', 'text', 30), col('Commande', 'text', 17), col('Date', 'date', 13), col('Échéance', 'date', 13), col('Total HT', 'money', 15, true), col('TVA', 'money', 13, true), col('Total TTC', 'money', 15, true), col('Payé', 'money', 15, true), col('Reste dû', 'money', 15, true), col('État', 'text', 13)],
      rows: rows.map((r, i) => { const n = i + 2; return [r.number, r.site, r.client, r.order_number, r.issue_date, r.due_date, r.subtotal_ht, r.tva_amount, { f: `G${n}+H${n}`, v: r.total_ttc }, r.paid, { f: `MAX(I${n}-J${n},0)`, v: r.due }, L.pay[r.pay_status]]; }) };
  },
  async paiements(f) {
    const p = [];
    const rows = await q(`SELECT p.*, s.name AS site, c.name AS client, o.number AS order_number, d.number AS invoice_number, u.name AS by FROM payments p JOIN sites s ON s.id=p.site_id JOIN clients c ON c.id=p.client_id
      LEFT JOIN orders o ON o.id=p.order_id LEFT JOIN docs d ON d.id=p.invoice_id LEFT JOIN users u ON u.id=p.created_by WHERE NOT p.cancelled AND ${siteFilter(f.sites, 'p.site_id', p)}${between('p.paid_at', f, p)} ORDER BY p.paid_at, p.id`, p);
    return { name: 'Paiements', total: true, columns: [col('Date', 'date', 13), col('Site', 'text', 26), col('Client', 'text', 30), col('Commande', 'text', 17), col('Facture', 'text', 17), col('Mode', 'text', 16), col('Montant', 'money', 16, true), col('Référence', 'text', 20), col('Note', 'text', 24), col('Reçu par', 'text', 20)],
      rows: rows.map((r) => [r.paid_at, r.site, r.client, r.order_number, r.invoice_number, L.method[r.method], r.amount, r.reference, r.note, r.by]) };
  },
  async stock(f) {
    const p = [];
    const rows = await q(`SELECT i.*, s.name AS site FROM stock_items i JOIN sites s ON s.id=i.site_id WHERE NOT i.archived AND ${siteFilter(f.sites, 'i.site_id', p)} ORDER BY s.id, i.ref`, p);
    return { name: 'Stock', total: true, columns: [col('Référence', 'text', 14), col('Désignation', 'text', 40), col('Site', 'text', 26), col('Catégorie', 'text', 18), col('Unité', 'text', 12), col('Quantité', 'num', 12), col('Seuil d’alerte', 'num', 13), col('Coût unitaire', 'money', 14), col('Valeur du stock', 'money', 17, true), col('État', 'text', 12), col('Dernière entrée', 'date', 15)],
      rows: rows.map((r, i) => { const n = i + 2; return [r.ref, r.name, r.site, L.category[r.category], r.unit, r.quantity, r.alert_threshold, r.unit_cost, { f: `ROUND(F${n}*H${n},0)`, v: Math.round(r.quantity * r.unit_cost) },
        { f: `IF(F${n}<=0,"Rupture",IF(F${n}<=G${n},"Stock bas","Normal"))`, v: r.quantity <= 0 ? 'Rupture' : r.quantity <= r.alert_threshold ? 'Stock bas' : 'Normal' }, r.last_restock_at]; }) };
  },
};

// Feuille « Résumé » : formules reliées aux autres feuilles, par site.
export function summarySheet(by, siteNames) {
  const col1 = (s, l) => String.fromCharCode(65 + s.columns.findIndex((c) => c.label === l));
  const line = (label, s, field) => {
    const c = col1(s, field), k = col1(s, 'Site'), i = s.columns.findIndex((x) => x.label === field), si = s.columns.findIndex((x) => x.label === 'Site'), end = s.rows.length + 1;
    const val = (r) => Number(typeof r[i] === 'object' && r[i] ? r[i].v : r[i]) || 0;
    const cells = siteNames.map((n, j) => (s.rows.length ? { f: `SUMIF('${s.name}'!${k}2:${k}${end},${String.fromCharCode(66 + j)}1,'${s.name}'!${c}2:${c}${end})`, v: s.rows.filter((r) => r[si] === n).reduce((t, r) => t + val(r), 0) } : 0));
    return [label, ...cells, cells.reduce((t, x) => t + (x.v || 0), 0)];
  };
  const rows = [line('Commandes TTC', by.commandes, 'Total TTC'), line('Reste à payer sur commandes', by.commandes, 'Reste à payer'), line('Facturé HT', by.factures, 'Total HT'), line('Facturé TTC', by.factures, 'Total TTC'),
    line('Reste dû sur factures', by.factures, 'Reste dû'), line('Encaissements', by.paiements, 'Montant'), line('Valeur du stock', by.stock, 'Valeur du stock')];
  const last = String.fromCharCode(65 + siteNames.length);
  return { name: 'Résumé', noFilter: true, columns: [col('Indicateur (FCFA)', 'text', 32), ...siteNames.map((n) => col(n, 'money', 26)), col('Total', 'money', 20)],
    rows: rows.map((r, i) => [...r.slice(0, -1), { f: `SUM(B${i + 2}:${last}${i + 2})`, v: r[r.length - 1] }]) };
}

export function templateSheets(type, siteNames) {
  const t = TYPES[type], lists = { kind: Object.values(L.kind), category: Object.values(L.category), status: ['En attente', 'En cours', 'Terminée', 'Livrée'], priority: Object.values(L.priority), method: Object.values(L.method), site: siteNames };
  const kinds = { quantity: 'num', alert_threshold: 'num', unit_cost: 'money', unit_price: 'money', paid: 'money', tva_rate: 'num', order_date: 'date', due_date: 'date', payment_terms_days: 'num' };
  const HELP = { clients: ['Un client par ligne. Un client déjà présent (même nom) est mis à jour, jamais dupliqué.', 'Une cellule vide ne modifie rien.'],
    stock: ['Un article par ligne. Un article déjà présent (même référence, même site) est mis à jour.', 'La quantité est la quantité comptée aujourd’hui : la différence est inscrite dans l’historique du stock.', 'Une cellule vide ne modifie rien.'],
    commandes: ['Une commande par ligne. Un client inconnu est créé automatiquement.', 'Le prix unitaire est hors taxes, en FCFA entiers. TVA % vide = taux des Paramètres ; mettez 0 si le prix est sans TVA.', 'N° commande vide = numéro attribué automatiquement. Une commande déjà présente est ignorée.', 'Payé : montant déjà reçu, enregistré comme paiement à la date de la commande.'] };
  return [
    { name: t.label, noFilter: true, columns: Object.entries(t.fields).map(([k, [label, req]]) => col(label, kinds[k] || 'text', Math.max(14, req ? 24 : label.length + 4), false, lists[k])), rows: [] },
    { name: 'Mode d’emploi'.replace('’', ' '), noFilter: true, columns: [col('Mode d’emploi', 'text', 110)], rows: [[`Colonnes obligatoires : ${Object.values(t.fields).filter((f) => f[1]).map((f) => f[0]).join(', ')}.`], ...HELP[type].map((x) => [x])] },
  ];
}
