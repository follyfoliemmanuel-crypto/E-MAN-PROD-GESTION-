import { z } from 'zod';
import { route, notFound, bad, conflict, isoDate } from './_lib/http.js';
import { q, one, tx } from './_lib/db.js';
import { requireUser, need, siteScope, siteFilter } from './_lib/auth.js';
import { audit, todayISO, like } from './_lib/common.js';

const METHODS = ['especes', 'mobile_money', 'virement', 'cheque', 'carte', 'autre'];

export default route({
  // Journal des encaissements
  'GET list': async ({ user, query }) => {
    need(user, 'money.read');
    const sites = siteScope(user, query.site);
    const params = []; const conds = ['NOT p.cancelled', siteFilter(sites, 'p.site_id', params)];
    if (query.from) { params.push(isoDate.parse(query.from)); conds.push(`p.paid_at >= $${params.length}`); }
    if (query.to) { params.push(isoDate.parse(query.to)); conds.push(`p.paid_at <= $${params.length}`); }
    if (query.q) { params.push(like(query.q)); const n = params.length; conds.push(`(c.name ILIKE $${n} OR d.number ILIKE $${n} OR o.number ILIKE $${n} OR p.reference ILIKE $${n})`); }
    const rows = await q(`SELECT p.id, p.amount, p.method, p.paid_at, p.reference, p.note, p.site_id, c.name AS client_name, d.number AS invoice_number, p.invoice_id,
        o.number AS order_number, p.order_id, u.name AS by
      FROM payments p JOIN clients c ON c.id=p.client_id LEFT JOIN docs d ON d.id=p.invoice_id LEFT JOIN orders o ON o.id=p.order_id LEFT JOIN users u ON u.id=p.created_by
      WHERE ${conds.join(' AND ')} ORDER BY p.paid_at DESC, p.id DESC LIMIT 200`, params);
    return { items: rows, total: rows.reduce((s, r) => s + r.amount, 0) };
  },

  'POST add': async ({ user, body }) => {
    need(user, 'payments.write');
    const b = z.object({
      invoice_id: z.coerce.number().int().positive().optional(),
      order_id: z.coerce.number().int().positive().optional(),
      amount: z.coerce.number().int('montant en FCFA entiers').positive('montant invalide').max(1e11),
      method: z.enum(METHODS),
      paid_at: isoDate.default(todayISO()),
      reference: z.string().trim().max(120).default(''),
      note: z.string().trim().max(500).default(''),
    }).parse(body);
    if (!b.invoice_id && !b.order_id) throw bad('Facture ou commande requise.');
    if (b.paid_at > todayISO()) throw bad('La date de paiement ne peut pas être dans le futur.');
    return tx(async (c) => {
      let siteId, clientId, orderId = b.order_id || null, invoiceId = b.invoice_id || null;
      if (invoiceId) {
        // Même ordre de verrouillage que par la commande : deux encaissements simultanés ne peuvent pas dépasser le total.
        const link = await c.one('SELECT order_id FROM docs WHERE id=$1', [invoiceId]);
        if (link?.order_id) await c.one('SELECT id FROM orders WHERE id=$1 FOR UPDATE', [link.order_id]);
        const d = await c.one(`SELECT id, site_id, client_id, order_id, status, kind FROM docs WHERE id=$1 FOR UPDATE`, [invoiceId]);
        if (!d || d.kind !== 'facture' || (user.site_id && d.site_id !== user.site_id)) throw notFound('Facture introuvable.');
        if (d.status !== 'emis') throw conflict('La facture doit être émise (et non annulée) pour recevoir un paiement.');
        const bal = await c.one('SELECT due FROM invoice_balances WHERE id=$1', [invoiceId]);
        if (b.amount > bal.due) throw bad(`Le montant dépasse le reste à payer (${bal.due} FCFA).`);
        siteId = d.site_id; clientId = d.client_id; orderId = d.order_id;
      } else {
        const o = await c.one(`SELECT id, site_id, client_id, status FROM orders WHERE id=$1 FOR UPDATE`, [orderId]);
        if (!o || (user.site_id && o.site_id !== user.site_id)) throw notFound('Commande introuvable.');
        if (o.status === 'annulee') throw conflict('Commande annulée.');
        const ob = await c.one('SELECT total_ttc, paid FROM order_balances WHERE id=$1', [orderId]);
        if (b.amount > ob.total_ttc - ob.paid) throw bad(`Le montant dépasse le reste à payer (${ob.total_ttc - ob.paid} FCFA).`);
        siteId = o.site_id; clientId = o.client_id;
        // Si une facture émise existe pour la commande, le paiement lui est rattaché.
        const inv = await c.one(`SELECT ib.id, ib.due FROM invoice_balances ib WHERE ib.order_id=$1 AND ib.status='emis' ORDER BY ib.id LIMIT 1`, [orderId]);
        if (inv) {
          await c.one('SELECT id FROM docs WHERE id=$1 FOR UPDATE', [inv.id]);
          const { due } = await c.one('SELECT due FROM invoice_balances WHERE id=$1', [inv.id]);
          if (b.amount > due) throw bad(`Le montant dépasse le reste à payer de la facture (${due} FCFA).`);
          invoiceId = inv.id;
        }
      }
      const r = await c.one(`INSERT INTO payments (site_id, client_id, order_id, invoice_id, amount, method, paid_at, reference, note, created_by)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`, [siteId, clientId, orderId, invoiceId, b.amount, b.method, b.paid_at, b.reference, b.note, user.id]);
      await audit(c, user, 'create', 'payment', r.id, { amount: b.amount, invoice_id: invoiceId, order_id: orderId });
      return { id: r.id, invoice_id: invoiceId };
    });
  },

  // Annulation (jamais de suppression) — gérant uniquement
  'POST cancel': async ({ user, body }) => {
    need(user, 'payments.cancel');
    const b = z.object({ id: z.coerce.number().int(), reason: z.string().trim().min(3, 'motif requis').max(300) }).parse(body);
    const p = await one('SELECT id, site_id, cancelled FROM payments WHERE id=$1', [b.id]);
    if (!p || (user.site_id && p.site_id !== user.site_id)) throw notFound('Paiement introuvable.');
    if (p.cancelled) return { ok: true };
    await q(`UPDATE payments SET cancelled=true, cancelled_by=$2, cancelled_at=now(), note = note || $3 WHERE id=$1 AND NOT cancelled`, [b.id, user.id, ` [Annulé : ${b.reason}]`]);
    await audit(null, user, 'cancel', 'payment', b.id, { reason: b.reason });
    return { ok: true };
  },
}, { auth: requireUser });
