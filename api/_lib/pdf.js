// PDF A4 des devis et factures (pdf-lib, polices standard).
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { LOGO_PNG_BASE64 } from './logo.js';

const BLUE = rgb(30 / 255, 38 / 255, 196 / 255), NAVY = rgb(15 / 255, 27 / 255, 61 / 255), RED = rgb(211 / 255, 18 / 255, 28 / 255);
const GREY = rgb(86 / 255, 96 / 255, 122 / 255), LINE = rgb(225 / 255, 229 / 255, 238 / 255), SOFT = rgb(244 / 255, 246 / 255, 250 / 255);

// Les polices standard ne couvrent que WinAnsi : on remplace le reste.
export const clean = (s) => String(s ?? '').replace(/[\u202f\u00a0]/g, ' ').replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"')
  .replace(/[^\x20-\x7e\u00a0-\u00ff\u0152\u0153\u2013\u2014\u2026\u20ac\u2022\u00d7]/g, '?');
export const fcfa = (n) => `${String(Math.round(Number(n) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ')} FCFA`;
const qty = (n) => (Number.isInteger(Number(n)) ? String(n) : String(Number(n).toFixed(2)).replace('.', ','));
const dfr = (iso) => (iso ? iso.split('-').reverse().join('/') : '—');

export async function renderDocPdf({ doc, lines, balance, settings }) {
  const pdf = await PDFDocument.create();
  const isInv = doc.kind === 'facture';
  pdf.setTitle(`${isInv ? 'Facture' : 'Devis'} ${doc.number || 'brouillon'}`);
  pdf.setAuthor(settings.company.name || 'E-MAN PROD');
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const logo = await pdf.embedPng(Buffer.from(LOGO_PNG_BASE64, 'base64'));
  const W = 595.28, H = 841.89, M = 42;
  let page = pdf.addPage([W, H]);

  const text = (s, x, y, o = {}) => {
    const f = o.bold ? bold : font, size = o.size || 10, t = clean(s);
    let xx = x; if (o.align === 'right') xx = x - f.widthOfTextAtSize(t, size); if (o.align === 'center') xx = x - f.widthOfTextAtSize(t, size) / 2;
    page.drawText(t, { x: xx, y, size, font: f, color: o.color || NAVY });
  };
  const wrap = (s, width, size, f = font) => {
    const words = clean(s).split(/\s+/); const out = []; let cur = '';
    for (const w of words) { const t = cur ? cur + ' ' + w : w; if (f.widthOfTextAtSize(t, size) > width && cur) { out.push(cur); cur = w; } else cur = t; }
    if (cur) out.push(cur); return out.length ? out : [''];
  };

  // En-tête
  const lw = 170, lh = lw * logo.height / logo.width;
  page.drawImage(logo, { x: M, y: H - M - lh, width: lw, height: lh });
  const co = settings.company;
  let y = H - M - lh - 16;
  for (const l of [co.slogan, doc.site_name, doc.site_address, [doc.site_phone, co.email].filter(Boolean).join(' · '), [co.nif && `NIF ${co.nif}`, co.rccm && `RCCM ${co.rccm}`].filter(Boolean).join(' · ')]) {
    if (!l) continue; text(l, M, y, { size: 8.5, color: GREY }); y -= 12;
  }
  text(isInv ? 'FACTURE' : 'DEVIS', W - M, H - M - 22, { size: 24, bold: true, color: BLUE, align: 'right' });
  text(doc.number || 'BROUILLON — non émis', W - M, H - M - 42, { size: 12, bold: true, align: 'right', color: doc.number ? NAVY : RED });
  const meta = [[`Date d'émission`, dfr(doc.issue_date)], [isInv ? `Échéance` : 'Valable jusqu’au', dfr(doc.due_date)]];
  if (doc.order_number) meta.push(['Commande', doc.order_number]);
  meta.forEach(([k, v], i) => { text(k, W - M - 110, H - M - 66 - i * 14, { size: 9, color: GREY, align: 'right' }); text(v, W - M, H - M - 66 - i * 14, { size: 9, bold: true, align: 'right' }); });
  if (doc.status === 'annule') text('ANNULÉ', W - M, H - M - 66 - meta.length * 14 - 6, { size: 14, bold: true, color: RED, align: 'right' });

  // Client
  const by = Math.min(y, H - M - 130) - 14, bh = 78;
  page.drawRectangle({ x: W / 2, y: by - bh, width: W / 2 - M, height: bh, color: SOFT, borderColor: LINE, borderWidth: 1 });
  text(isInv ? 'Facturé à' : 'Destinataire', W / 2 + 12, by - 16, { size: 8.5, color: GREY });
  text(doc.client_name, W / 2 + 12, by - 32, { size: 12, bold: true });
  [doc.contact_name, doc.client_address, [doc.client_phone, doc.client_email].filter(Boolean).join(' · '), doc.client_nif && `NIF ${doc.client_nif}`]
    .filter(Boolean).slice(0, 3).forEach((l, i) => text(l, W / 2 + 12, by - 47 - i * 11.5, { size: 8.5, color: GREY }));

  // Tableau
  y = by - bh - 26;
  const cols = [M, M + 270, M + 320, W - M - 110, W - M];
  const header = () => {
    page.drawRectangle({ x: M, y: y - 6, width: W - 2 * M, height: 22, color: NAVY });
    text('Désignation', cols[0] + 8, y + 1, { size: 9, bold: true, color: rgb(1, 1, 1) });
    text('Qté', cols[2] - 6, y + 1, { size: 9, bold: true, color: rgb(1, 1, 1), align: 'right' });
    text('Prix unitaire HT', cols[3] - 6, y + 1, { size: 9, bold: true, color: rgb(1, 1, 1), align: 'right' });
    text('Montant HT', cols[4] - 8, y + 1, { size: 9, bold: true, color: rgb(1, 1, 1), align: 'right' });
    y -= 26;
  };
  header();
  for (const l of lines) {
    const rows = wrap(l.designation, 255, 9.5);
    const need = rows.length * 12 + 10;
    if (y - need < 170) { page = pdf.addPage([W, H]); y = H - M - 10; header(); }
    rows.forEach((r, i) => text(r, cols[0] + 8, y - i * 12, { size: 9.5 }));
    text(qty(l.quantity), cols[2] - 6, y, { size: 9.5, align: 'right' });
    text(fcfa(l.unit_price), cols[3] - 6, y, { size: 9.5, align: 'right' });
    text(fcfa(l.total_ht), cols[4] - 8, y, { size: 9.5, bold: true, align: 'right' });
    y -= need; page.drawLine({ start: { x: M, y: y + 6 }, end: { x: W - M, y: y + 6 }, thickness: 0.7, color: LINE });
  }

  // Totaux
  if (y < 190) { page = pdf.addPage([W, H]); y = H - M - 10; }
  y -= 8;
  const tl = W - M - 210;
  const row = (k, v, o = {}) => { text(k, tl, y, { size: o.size || 10, bold: o.bold, color: o.kc || GREY }); text(v, W - M - 8, y, { size: o.size || 10, bold: true, align: 'right', color: o.vc || NAVY }); y -= o.gap || 17; };
  row('Sous-total HT', fcfa(doc.subtotal_ht));
  row(`TVA ${qty(doc.tva_rate)} %`, fcfa(doc.tva_amount));
  y -= 8;
  page.drawRectangle({ x: tl - 10, y: y - 8, width: W - M - tl + 10, height: 26, color: BLUE }); text('Total TTC', tl, y, { size: 12, bold: true, color: rgb(1, 1, 1) }); text(fcfa(doc.total_ttc), W - M - 8, y, { size: 12, bold: true, color: rgb(1, 1, 1), align: 'right' }); y -= 30;
  if (balance) {
    row('Déjà réglé', fcfa(balance.paid));
    row('Reste à payer', fcfa(balance.due), { bold: true, kc: NAVY, vc: balance.due > 0 ? RED : NAVY, size: 11 });
  }
  if (doc.notes) {
    y -= 6; text('Notes', M, y, { size: 9, bold: true }); y -= 13;
    for (const l of wrap(doc.notes, 300, 9).slice(0, 8)) { text(l, M, y, { size: 9, color: GREY }); y -= 11.5; }
  }

  // Pied de page
  const foot = [settings.billing.invoice_footer, [co.name, co.website, co.phone].filter(Boolean).join(' · ')].filter(Boolean);
  pdf.getPages().forEach((p, i, all) => {
    page = p;
    page.drawLine({ start: { x: M, y: 58 }, end: { x: W - M, y: 58 }, thickness: 0.7, color: LINE });
    foot.forEach((f, j) => text(f, W / 2, 44 - j * 11, { size: 8, color: GREY, align: 'center' }));
    if (all.length > 1) text(`${i + 1} / ${all.length}`, W - M, 30, { size: 8, color: GREY, align: 'right' });
  });
  return pdf.save();
}
