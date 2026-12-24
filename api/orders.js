import { z } from 'zod';
import { route, notFound, bad, forbidden, conflict, isoDate as date, idOf } from './_lib/http.js';
import { q, one, tx } from './_lib/db.js';
import { requireUser, need, can, siteScope, siteFilter, assertSite } from './_lib/auth.js';
import { audit, like, getSettings, nextNumber, todayISO, yearOf } from './_lib/common.js';

export const STATUS = ['brouillon', 'en_attente', 'en_cours', 'terminee', 'livree', 'annulee'];
const NEXT = {
  brouillon: ['en_attente', 'en_cours', 'annulee'],
  en_attente: ['en_cours', 'annulee'],
  en_cours: ['terminee', 'en_attente', 'annulee'],
  terminee: ['livree', 'en_cours'],
  livree: [],
  annulee: [],
};
const ATELIER_OK = new Set(['en_attente>en_cours', 'en_cours>terminee', 'terminee>en_cours', 'en_cours>en_attente']);
const METHODS = ['especes', 'mobile_money', 'virement', 'cheque', 'carte', 'autre'];

const OrderIn = z.object({
  site_id: z.coerce.number().int().positive(),
  client_id: z.coerce.number().int().positive(),
  order_date: date,
  due_date: z.union([date, z.literal(''), z.null()]).optional(),
  priority: z.enum(['normale', 'urgente']).default('normale'),
  service_type: z.string().trim().min(2, 'type de prestation requis').max(120),
  material: z.string().trim().max(120).default(''),
  format: z.string().trim().max(80).default(''),
  quantity: z.coerce.number().positive('quantité invalide').max(1e8),
  finishing: z.string().trim().max(300).default(''),
  unit_price: z.coerce.number().int('prix en FCFA entiers').min(0).max(1e11),
  tva_rate: z.coerce.number().min(0).max(100).optional(),
  workshop_notes: z.string().trim().max(2000).default(''),
});

async function loadOrder(id, user, c = { one }) {
  const o = await c.one(`SELECT o.*, c.name AS client_name, c.contact_name, c.phone AS client_phone, c.email AS client_email,
      s.name AS site_name, ob.subtotal_ht, ob.tva_amount, ob.total_ttc, ob.paid, u.name AS created_by_name
    FROM orders o JOIN clients c ON c.id=o.client_id JOIN sites s ON s.id=o.site_id JOIN order_balances ob ON ob.id=o.id
    LEFT JOIN users u ON u.id = o.created_by WHERE o.id=$1`, [id]);
  if (!o) throw notFound('Commande introuvable.');
  if (user.site_id && o.site_id !== user.site_id) throw notFound('Commande introuvable.');
  return o;
}
function money(user, o) {
  if (can(user, 'money.read')) return { ...o, remaining: Math.max(o.total_ttc - o.paid, 0) };
  const { unit_price, subtotal_ht, tva_amount, total_ttc, paid, tva_rate, ...rest } = o; return rest;
}

export default route({
  'GET list': async ({ user, query }) => {
    const sites = siteScope(user, query.site);
    const params = []; const conds = [siteFilter(sites, 'o.site_id', params)];
    if (query.q) { params.push(like(query.q)); const n = params.length; conds.push(`(o.number ILIKE $${n} OR c.name ILIKE $${n} OR o.service_type ILIKE $${n})`); }
    if (query.period === 'month') conds.push(`date_trunc('month', o.order_date) = date_trunc('month', (now() AT TIME ZONE 'Africa/Lome')::date)`);
    if (query.client) { params.push(idOf(query.client)); conds.push(`o.client_id = $${params.length}`); }
    const base = conds.join(' AND ');
    const counts = await q(`SELECT o.status, count(*)::int AS n FROM orders o JOIN clients c ON c.id=o.client_id WHERE ${base} GROUP BY o.status`, params);
    const p2 = [...params]; let st = '';
    if (query.status === 'actives') st = ` AND o.status IN ('en_attente','en_cours')`;
    else if (STATUS.includes(query.status)) { p2.push(query.status); st = ` AND o.status = $${p2.length}`; }
    else st = ` AND o.status <> 'brouillon'`;
    const limit = Math.min(Number(query.limit) || 25, 200), offset = Math.max(Number(query.offset) || 0, 0);
    const rows = await q(`SELECT o.id, o.number, o.site_id, o.client_id, c.name AS client_name, o.service_type, o.material, o.format, o.quantity,
        o.order_date, o.due_date, o.priority, o.status, ob.total_ttc, ob.paid, count(*) OVER()::int AS total
      FROM orders o JOIN clients c ON c.id=o.client_id JOIN order_balances ob ON ob.id=o.id
      WHERE ${base}${st} ORDER BY (o.priority='urgente' AND o.status IN ('en_attente','en_cours')) DESC, o.order_date DESC, o.id DESC LIMIT ${limit} OFFSET ${offset}`, p2);
    const c = Object.fromEntries(counts.map((r) => [r.status, r.n]));
    return {
      counts: { all: Object.entries(c).filter(([k]) => k !== 'brouillon').reduce((s, [, n]) => s + n, 0), ...c },
      total: rows[0]?.total || 0,
      items: rows.map(({ total, ...r }) => money(user, r)),
    };
  },

  'GET get': async ({ user, query }) => {
    const o = await loadOrder(idOf(query.id), user);
    const notes = await q(`SELECT n.id, n.body, n.created_at, u.name AS author FROM order_notes n LEFT JOIN users u ON u.id=n.author_id WHERE order_id=$1 ORDER BY n.created_at DESC`, [o.id]);
    const out = { order: money(user, o), notes, next_status: NEXT[o.status] };
    if (can(user, 'money.read')) {
      out.payments = await q(`SELECT p.id, p.amount, p.method, p.paid_at, p.reference, p.note, p.invoice_id, u.name AS by FROM payments p LEFT JOIN users u ON u.id=p.created_by
        WHERE p.order_id=$1 AND NOT p.cancelled ORDER BY p.paid_at, p.id`, [o.id]);
      out.invoices = await q(`SELECT id, number, total_ttc, due, pay_status FROM invoice_balances WHERE order_id=$1 ORDER BY id`, [o.id]);
    }
    out.stock_moves = await q(`SELECT m.id, m.quantity, m.created_at, i.name, i.unit FROM stock_moves m JOIN stock_items i ON i.id=m.item_id WHERE m.order_id=$1 ORDER BY m.id`, [o.id]);
    return out;
  },

  'POST create': async ({ user, body }) => {
    need(user, 'orders.write');
    const b = OrderIn.parse(body);
    assertSite(user, b.site_id);
    const status = z.enum(['brouillon', 'en_attente', 'en_cours']).default('en_attente').parse(body.status);
    const dep = body.deposit && Number(body.deposit.amount) > 0
      ? z.object({ amount: z.coerce.number().int().positive().max(1e11), method: z.enum(METHODS), reference: z.string().trim().max(120).default('') }).parse(body.deposit)
      : null;
    const { billing } = await getSettings();
    const tva = b.tva_rate ?? (billing.apply_tva === false ? 0 : Number(billing.tva_rate ?? 18));
    return tx(async (c) => {
      const cl = await c.one('SELECT id FROM clients WHERE id=$1 AND NOT archived', [b.client_id]);
      if (!cl) throw bad('Client introuvable.');
      const number = status === 'brouillon' ? null : await nextNumber(c, 'order', billing.order_prefix || 'CMD', yearOf(b.order_date));
      const r = await c.one(`INSERT INTO orders (number,site_id,client_id,order_date,due_date,priority,service_type,material,format,quantity,finishing,unit_price,tva_rate,status,workshop_notes,created_by)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) RETURNING id`,
        [number, b.site_id, b.client_id, b.order_date, b.due_date || null, b.priority, b.service_type, b.material, b.format, b.quantity, b.finishing, b.unit_price, tva, status, b.workshop_notes, user.id]);
      if (dep) {
        if (!can(user, 'payments.write')) throw forbidden();
        const total = Math.round(b.quantity * b.unit_price); const ttc = total + Math.round(total * tva / 100);
        if (dep.amount > ttc) throw bad('L’acompte dépasse le total de la commande.');
        await c.q(`INSERT INTO payments (site_id, client_id, order_id, amount, method, paid_at, reference, note, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,'Acompte',$8)`,
          [b.site_id, b.client_id, r.id, dep.amount, dep.method, todayISO(), dep.reference, user.id]);
      }
      await audit(c, user, 'create', 'order', r.id, { number, status });
      return { id: r.id, number };
    });
  },

  'POST update': async ({ user, body }) => {
    need(user, 'orders.write');
    const id = z.coerce.number().int().parse(body.id);
    const b = OrderIn.parse(body);
    assertSite(user, b.site_id);
    return tx(async (c) => {
    await c.one('SELECT id FROM orders WHERE id=$1 FOR UPDATE', [id]);
    const o = await loadOrder(id, user, c);
    if (['livree', 'annulee'].includes(o.status)) throw conflict('Une commande livrée ou annulée ne peut plus être modifiée.');
    const inv = await c.one(`SELECT 1 FROM docs WHERE order_id=$1 AND kind='facture' AND status='emis'`, [id]);
    const priceChanged = b.unit_price !== o.unit_price || b.quantity !== o.quantity || (b.tva_rate ?? o.tva_rate) !== o.tva_rate || b.client_id !== o.client_id;
    if (inv && priceChanged) throw conflict('Une facture a déjà été émise pour cette commande : le client, la quantité et le prix ne peuvent plus changer.');
    if (b.client_id !== o.client_id && o.paid > 0) throw conflict('Des paiements sont enregistrés : le client ne peut plus changer.');
    if (b.site_id !== o.site_id && (o.paid > 0 || inv)) throw conflict('Des paiements ou une facture sont enregistrés : le site ne peut plus changer.');
    const sub = Math.round(b.quantity * b.unit_price); const ttc = sub + Math.round(sub * (b.tva_rate ?? o.tva_rate) / 100);
    if (ttc < o.paid) throw conflict(`Le nouveau total (${ttc} FCFA) serait inférieur à ce qui est déjà payé (${o.paid} FCFA).`);
    await c.q(`UPDATE orders SET site_id=$2, client_id=$3, order_date=$4, due_date=$5, priority=$6, service_type=$7, material=$8, format=$9, quantity=$10,
      finishing=$11, unit_price=$12, tva_rate=$13, workshop_notes=$14, updated_at=now() WHERE id=$1`,
      [id, b.site_id, b.client_id, b.order_date, b.due_date || null, b.priority, b.service_type, b.material, b.format, b.quantity, b.finishing, b.unit_price, b.tva_rate ?? o.tva_rate, b.workshop_notes]);
    await audit(c, user, 'update', 'order', id);
    return { ok: true };
    });
  },

  'POST status': async ({ user, body }) => {
    need(user, 'orders.status');
    const b = z.object({ id: z.coerce.number().int(), status: z.enum(STATUS) }).parse(body);
    return tx(async (c) => {
      const o = await c.one('SELECT id, status, site_id, number, order_date FROM orders WHERE id=$1 FOR UPDATE', [b.id]);
      if (!o || (user.site_id && o.site_id !== user.site_id)) throw notFound('Commande introuvable.');
      if (!NEXT[o.status].includes(b.status)) throw conflict(`Passage impossible de « ${o.status} » à « ${b.status} ».`);
      if (user.role === 'atelier' && !ATELIER_OK.has(`${o.status}>${b.status}`)) throw forbidden();
      if (b.status === 'annulee') {
        const p = await c.one('SELECT count(*)::int AS n FROM payments WHERE order_id=$1 AND NOT cancelled', [b.id]);
        const f = await c.one(`SELECT count(*)::int AS n FROM docs WHERE order_id=$1 AND kind='facture' AND status='emis'`, [b.id]);
        if (p.n || f.n) throw conflict('Cette commande a des paiements ou une facture émise : annulez-les d’abord (gérant) avant d’annuler la commande.');
      }
      let number = o.number;
      if (!number && b.status !== 'annulee') {
        const { billing } = await getSettings(c);
        number = await nextNumber(c, 'order', billing.order_prefix || 'CMD', yearOf(o.order_date));
      }
      await c.q('UPDATE orders SET status=$2, number=$3, updated_at=now() WHERE id=$1', [b.id, b.status, number]);
      await audit(c, user, 'status', 'order', b.id, { from: o.status, to: b.status });
      return { ok: true, number };
    });
  },

  'POST note': async ({ user, body }) => {
    const b = z.object({ id: z.coerce.number().int(), body: z.string().trim().min(1).max(2000) }).parse(body);
    await loadOrder(b.id, user);
    const r = await one('INSERT INTO order_notes (order_id, body, author_id) VALUES ($1,$2,$3) RETURNING id', [b.id, b.body, user.id]);
    return { id: r.id };
  },
}, { auth: requireUser });
