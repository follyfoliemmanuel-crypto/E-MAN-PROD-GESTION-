// Rapport d'activités en PDF et en Excel.
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { LOGO_PNG_BASE64 } from './logo.js';
import { fcfa, clean } from './pdf.js';
import { L } from './export.js';

const NAVY = rgb(15 / 255, 27 / 255, 61 / 255), BLUE = rgb(30 / 255, 63 / 255, 174 / 255), GREY = rgb(86 / 255, 96 / 255, 122 / 255), LINE = rgb(225 / 255, 229 / 255, 238 / 255), SOFT = rgb(244 / 255, 246 / 255, 250 / 255), RED = rgb(211 / 255, 18 / 255, 28 / 255);
const d = (iso) => String(iso).slice(0, 10).split('-').reverse().join('/');
const n = (x) => String(Math.round(x * 100) / 100).replace('.', ',');
const DAYS = ['dim.', 'lun.', 'mar.', 'mer.', 'jeu.', 'ven.', 'sam.'];
const day = (iso) => `${DAYS[new Date(iso + 'T00:00:00Z').getUTCDay()]} ${d(iso).slice(0, 5)}`;
const stamp = (t) => new Date(t).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Africa/Lome' });

export function tables(r) {
  return [
    ['Par site', ['Site', 'Commandes', 'Livrées', 'Facturé HT', 'Encaissé', 'Impayés'], r.sites.map((s) => [s.name, s.orders, s.delivered, fcfa(s.invoiced_ht), fcfa(s.cash), fcfa(s.unpaid)])],
    ['Jour par jour', ['Jour', 'Commandes', 'Encaissé'], r.days.map((x) => [day(x.day), x.orders, fcfa(x.cash)])],
    ['Encaissements par mode', ['Mode', 'Paiements', 'Montant'], r.methods.map((x) => [L.method[x.method], x.n, fcfa(x.amount)])],
    ['Prestations les plus vendues', ['Prestation', 'Commandes', 'Montant TTC'], r.services.map((x) => [x.name, x.n, fcfa(x.amount)])],
    ['Meilleurs clients', ['Client', 'Commandes', 'Montant TTC'], r.clients.map((x) => [x.name, x.n, fcfa(x.amount)])],
    ['Équipe', ['Membre', 'Commandes créées', 'Étapes validées', 'Encaissé'], r.team.map((x) => [x.name, x.orders, x.steps, fcfa(x.cash)])],
    ['Factures en retard', ['Facture', 'Client', 'Échéance', 'Reste dû'], r.overdue.map((x) => [x.number, x.client, d(x.due_date), fcfa(x.due)])],
    ['Commandes en retard', ['Commande', 'Client', 'Prestation', 'Échéance'], r.late_orders.map((x) => [x.number, x.client, x.service_type, d(x.due_date)])],
    ['Matières utilisées', ['Référence', 'Article', 'Site', 'Sorties'], r.stock_used.map((x) => [x.ref, x.name, x.site, `${n(x.used)} ${x.unit}`])],
    ['Stock à réapprovisionner', ['Référence', 'Article', 'Site', 'En stock', 'Seuil'], r.low_stock.map((x) => [x.ref, x.name, x.site, `${n(x.quantity)} ${x.unit}`, n(x.alert_threshold)])],
  ].filter(([, , rows]) => rows.length);
}

export async function reportPdf(rep, company) {
  const r = rep.data, pdf = await PDFDocument.create(); pdf.setTitle(`Rapport d'activités ${d(r.from)} - ${d(r.to)}`); pdf.setAuthor(company.name || 'E-MAN PROD');
  const font = await pdf.embedFont(StandardFonts.Helvetica), bold = await pdf.embedFont(StandardFonts.HelveticaBold), logo = await pdf.embedPng(Buffer.from(LOGO_PNG_BASE64, 'base64'));
  const W = 595.28, H = 841.89, M = 42; let page = pdf.addPage([W, H]), y = H - M;
  const fit = (s, w, f, z) => { let t = clean(s); if (f.widthOfTextAtSize(t, z) <= w) return t; while (t && f.widthOfTextAtSize(t + '…', z) > w) t = t.slice(0, -1); return t + '…'; };
  const text = (s, x, yy, { size = 9.5, b, color = NAVY, right, w = 500 } = {}) => { const f = b ? bold : font, t = fit(s, w, f, size); page.drawText(t, { x: right ? x - f.widthOfTextAtSize(t, size) : x, y: yy, size, font: f, color }); };
  const lw = 150, lh = lw * logo.height / logo.width; page.drawImage(logo, { x: M, y: y - lh, width: lw, height: lh });
  text("Rapport d'activités", W - M, y - 20, { size: 20, b: true, color: BLUE, right: true });
  text(`Du ${d(r.from)} au ${d(r.to)}`, W - M, y - 38, { size: 11, b: true, right: true });
  text(`${rep.live ? 'Semaine en cours, situation' : 'Arrêté'} le ${stamp(rep.generated_at)}`, W - M, y - 53, { size: 8.5, color: GREY, right: true });
  y -= Math.max(lh, 56) + 22;
  const t = r.total, p = r.previous, delta = (a, b) => (b > 0 ? `${a >= b ? '+' : ''}${n(Math.round((a - b) / b * 1000) / 10)} % / sem. précédente` : 'pas de comparaison');
  const k = [['Encaissé', fcfa(t.cash), delta(t.cash, p.cash)], ['Facturé HT', fcfa(t.invoiced_ht), delta(t.invoiced_ht, p.invoiced_ht)], ['Nouvelles commandes', `${t.orders}`, `${fcfa(t.orders_ttc)} TTC`],
    ['Commandes livrées', `${t.delivered}`, `${t.active} encore en cours`], ['Impayés (total)', fcfa(t.unpaid), `${t.overdue_n} facture(s) en retard`], ['Nouveaux clients', `${r.new_clients}`, `${t.low_stock} alerte(s) stock`]];
  const kw = (W - 2 * M - 20) / 3;
  k.forEach(([a, b, c], i) => { const x = M + (i % 3) * (kw + 10), yy = y - Math.floor(i / 3) * 66; page.drawRectangle({ x, y: yy - 56, width: kw, height: 56, color: SOFT, borderColor: LINE, borderWidth: 1 });
    text(a, x + 10, yy - 15, { size: 8.5, color: GREY }); text(b, x + 10, yy - 33, { size: 14, b: true, color: a.startsWith('Impayés') && t.unpaid ? RED : NAVY, w: kw - 20 }); text(c, x + 10, yy - 48, { size: 8, color: GREY, w: kw - 20 }); });
  y -= 154;
  for (const [title, head, rows] of tables(r)) {
    const wide = head.length === 5 ? [0.13, 0.35, 0.22, 0.17, 0.13] : head.length === 6 ? [0.28, 0.12, 0.1, 0.17, 0.17, 0.16] : head.length === 4 ? (title === 'Équipe' ? [0.4, 0.2, 0.2, 0.2] : [0.2, 0.34, 0.24, 0.22]) : [0.55, 0.18, 0.27];
    const xs = wide.reduce((a, w) => [...a, a[a.length - 1] + w * (W - 2 * M)], [M]);
    const numeric = (j) => j > 0 && (rows[0] && (typeof rows[0][j] === 'number' || /^[\d ,-]+( \S+)?$/.test(String(rows[0][j])) || /FCFA$/.test(rows[0][j])));
    const line = (cells, o = {}) => { cells.forEach((c, j) => { const w = xs[j + 1] - xs[j] - 10; numeric(j) ? text(c, xs[j + 1] - 6, y, { ...o, right: true, w }) : text(c, xs[j] + 6, y, { ...o, w }); }); };
    const top = () => { text(title, M, y, { size: 11.5, b: true, color: BLUE }); y -= 18; page.drawRectangle({ x: M, y: y - 5, width: W - 2 * M, height: 17, color: NAVY }); line(head, { size: 8.5, b: true, color: rgb(1, 1, 1) }); y -= 18; };
    if (y < 60 + 36 + Math.min(rows.length, 4) * 15) { page = pdf.addPage([W, H]); y = H - M - 10; }
    top();
    for (const row of rows) { if (y < 62) { page = pdf.addPage([W, H]); y = H - M - 10; top(); } line(row, { size: 9 }); page.drawLine({ start: { x: M, y: y - 5 }, end: { x: W - M, y: y - 5 }, thickness: 0.6, color: LINE }); y -= 15; }
    y -= 14;
  }
  pdf.getPages().forEach((pg, i, all) => { page = pg; text([company.name, company.phone].filter(Boolean).join(' · '), M, 28, { size: 8, color: GREY }); text(`${i + 1} / ${all.length}`, W - M, 28, { size: 8, color: GREY, right: true }); });
  return pdf.save();
}

export function reportSheets(rep) {
  const r = rep.data, C = (label, type = 'text', width = 18, sum = false) => ({ label, type, width, sum }), names = r.sites.map((s) => s.name), last = String.fromCharCode(65 + names.length);
  const K = [['Commandes créées', 'orders'], ['Montant commandé TTC', 'orders_ttc'], ['Commandes terminées', 'finished'], ['Commandes livrées', 'delivered'], ['Commandes annulées', 'cancelled'], ['Factures émises', 'invoiced'], ['Facturé HT', 'invoiced_ht'], ['Facturé TTC', 'invoiced_ttc'], ['Encaissé', 'cash'], ['Impayés', 'unpaid'], ['dont en retard', 'overdue'], ['Commandes en cours', 'active'], ['Alertes stock', 'low_stock'], ['Valeur du stock', 'stock_value']];
  return [
    { name: 'Synthèse', noFilter: true, columns: [C(`Semaine du ${d(r.from)} au ${d(r.to)}`, 'text', 38), ...names.map((x) => C(x, 'money', 26)), C('Total', 'money', 18), C('Semaine précédente', 'money', 20)],
      rows: K.map(([label, key], i) => [label, ...r.sites.map((s) => s[key]), { f: `SUM(B${i + 2}:${last}${i + 2})`, v: r.total[key] }, r.previous[key] ?? null]) },
    { name: 'Jours', total: true, columns: [C('Date', 'date'), C('Commandes', 'num', 14, true), C('Encaissé', 'money', 18, true)], rows: r.days.map((x) => [x.day, x.orders, x.cash]) },
    { name: 'Encaissements', total: true, columns: [C('Mode', 'text', 22), C('Paiements', 'num', 14, true), C('Montant', 'money', 18, true)], rows: r.methods.map((x) => [L.method[x.method], x.n, x.amount]) },
    { name: 'Prestations', total: true, columns: [C('Prestation', 'text', 34), C('Commandes', 'num', 14, true), C('Montant TTC', 'money', 18, true)], rows: r.services.map((x) => [x.name, x.n, x.amount]) },
    { name: 'Clients', total: true, columns: [C('Client', 'text', 34), C('Commandes', 'num', 14, true), C('Montant TTC', 'money', 18, true)], rows: r.clients.map((x) => [x.name, x.n, x.amount]) },
    { name: 'Équipe', total: true, columns: [C('Membre', 'text', 28), C('Commandes créées', 'num', 18, true), C('Étapes validées', 'num', 18, true), C('Encaissé', 'money', 18, true)], rows: r.team.map((x) => [x.name, x.orders, x.steps, x.cash]) },
    { name: 'Factures en retard', total: true, columns: [C('Facture'), C('Client', 'text', 34), C('Échéance', 'date'), C('Reste dû', 'money', 18, true)], rows: r.overdue.map((x) => [x.number, x.client, x.due_date, x.due]) },
    { name: 'Stock bas', columns: [C('Référence'), C('Article', 'text', 40), C('Site', 'text', 26), C('En stock', 'num'), C('Seuil', 'num'), C('Unité')], rows: r.low_stock.map((x) => [x.ref, x.name, x.site, x.quantity, x.alert_threshold, x.unit]) },
  ];
}
