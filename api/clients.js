import { z } from 'zod';
import { route, notFound, idOf } from './_lib/http.js';
import { q, one, tx } from './_lib/db.js';
import { requireUser, need, can, siteScope, siteFilter } from './_lib/auth.js';
import { audit, like } from './_lib/common.js';

const str = (max) => z.string().trim().max(max).optional().default('');
const ClientIn = z.object({
  kind: z.enum(['pro', 'particulier']).default('pro'),
  name: z.string().trim().min(2, 'nom trop court').max(160),
  contact_name: str(120), phone: str(40), email: z.union([z.literal(''), z.string().trim().email('e-mail invalide').max(160)]).optional().default(''),
  address: str(300), nif: str(60), rccm: str(60),
  payment_terms_days: z.coerce.number().int().min(0).max(365).nullable().optional(),
  site_id: z.coerce.number().int().positive().nullable().optional(),
});

function hideMoney(user, row) {
  if (can(user, 'money.read')) return row;
  const { total_billed, balance_due, ...rest } = row; return rest;
}

export default route({
  'GET list': async ({ user, query }) => {
    const sites = siteScope(user, query.site);
    const params = [];
    const sf1 = siteFilter(sites, 'o.site_id', params);
    const sf2 = siteFilter(sites, 'ib.site_id', params);
    let where = 'NOT c.archived';
    if (query.q) { params.push(like(query.q)); const n = params.length; where += ` AND (c.name ILIKE $${n} OR c.contact_name ILIKE $${n} OR c.phone ILIKE $${n} OR c.email ILIKE $${n})`; }
    const limit = Math.min(Number(query.limit) || 50, 200), offset = Math.max(Number(query.offset) || 0, 0);
    const rows = await q(`
      SELECT c.id, c.kind, c.name, c.contact_name, c.phone, c.email,
             COALESCE(o.n, 0)::int AS orders_count, COALESCE(i.billed, 0) AS total_billed, COALESCE(i.due, 0) AS balance_due,
             count(*) OVER()::int AS total
        FROM clients c
        LEFT JOIN (SELECT client_id, count(*) AS n FROM orders o WHERE o.status <> 'brouillon' AND ${sf1} GROUP BY client_id) o ON o.client_id = c.id
        LEFT JOIN (SELECT client_id, sum(total_ttc) FILTER (WHERE status <> 'annule') AS billed, sum(due) FILTER (WHERE status <> 'annule') AS due
                     FROM invoice_balances ib WHERE ${sf2} GROUP BY client_id) i ON i.client_id = c.id
       WHERE ${where} ${query.debt === '1' ? 'AND COALESCE(i.due,0) > 0' : ''}
       ORDER BY lower(c.name) LIMIT ${limit} OFFSET ${offset}`, params);
    return { total: rows[0]?.total || 0, items: rows.map(({ total, ...r }) => hideMoney(user, r)) };
  },

  'GET options': async ({ query }) => {
    const params = []; let where = 'NOT archived';
    if (query.q) { params.push(like(query.q)); where += ` AND (name ILIKE $1 OR contact_name ILIKE $1 OR phone ILIKE $1)`; }
    return q(`SELECT id, name, contact_name, phone FROM clients WHERE ${where} ORDER BY lower(name) LIMIT 30`, params);
  },

  'GET get': async ({ user, query }) => {
    const id = idOf(query.id);
    const c = await one('SELECT * FROM clients WHERE id=$1', [id]);
    if (!c) throw notFound('Client introuvable.');
    const sites = siteScope(user, query.site);
    const p1 = [id], p2 = [id];
    const sfo = siteFilter(sites, 'o.site_id', p1), sfi = siteFilter(sites, 'ib.site_id', p2);
    const orders = await q(`SELECT o.id, o.number, o.service_type, o.material, o.format, o.quantity, o.order_date, o.status, o.site_id, ob.total_ttc
        FROM orders o JOIN order_balances ob ON ob.id = o.id WHERE o.client_id=$1 AND o.status <> 'brouillon' AND ${sfo} ORDER BY o.order_date DESC, o.id DESC LIMIT 100`, p1);
    const invoices = can(user, 'docs.read') ? await q(`SELECT ib.id, ib.number, ib.issue_date, ib.due_date, ib.total_ttc, ib.paid, ib.due, ib.pay_status
        FROM invoice_balances ib WHERE ib.client_id=$1 AND ${sfi} ORDER BY ib.issue_date DESC, ib.id DESC LIMIT 100`, p2) : [];
    const notes = await q(`SELECT n.id, n.body, n.created_at, u.name AS author FROM client_notes n LEFT JOIN users u ON u.id=n.author_id WHERE client_id=$1 ORDER BY n.created_at DESC`, [id]);
    // Totaux calculés sur tout l'historique, pas seulement sur les 100 lignes affichées
    const oc = await one(`SELECT count(*)::int AS n FROM orders o WHERE o.client_id=$1 AND o.status <> 'brouillon' AND ${sfo}`, p1);
    const tot = await one(`SELECT COALESCE(sum(total_ttc),0)::bigint AS billed, COALESCE(sum(due),0)::bigint AS due FROM invoice_balances ib WHERE ib.client_id=$1 AND ib.status <> 'annule' AND ${sfi}`, p2);
    const stats = { orders_count: oc.n, total_billed: tot.billed, balance_due: tot.due };
    if (!can(user, 'money.read')) { delete stats.total_billed; delete stats.balance_due; orders.forEach((o) => delete o.total_ttc); }
    return { client: c, orders, invoices, notes, stats };
  },

  'POST create': async ({ user, body }) => {
    need(user, 'clients.write');
    const b = ClientIn.parse(body);
    const site = b.site_id ?? user.site_id ?? null;
    const r = await one(`INSERT INTO clients (kind,name,contact_name,phone,email,address,nif,rccm,payment_terms_days,site_id,created_by)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
      [b.kind, b.name, b.contact_name, b.phone, b.email, b.address, b.nif, b.rccm, b.payment_terms_days ?? null, site, user.id]);
    await audit(null, user, 'create', 'client', r.id);
    return { id: r.id };
  },
  'POST update': async ({ user, body }) => {
    need(user, 'clients.write');
    const id = z.coerce.number().int().parse(body.id);
    const b = ClientIn.parse(body);
    const r = await one(`UPDATE clients SET kind=$2,name=$3,contact_name=$4,phone=$5,email=$6,address=$7,nif=$8,rccm=$9,payment_terms_days=$10,updated_at=now()
      WHERE id=$1 RETURNING id`, [id, b.kind, b.name, b.contact_name, b.phone, b.email, b.address, b.nif, b.rccm, b.payment_terms_days ?? null]);
    if (!r) throw notFound('Client introuvable.');
    await audit(null, user, 'update', 'client', id);
    return { ok: true };
  },
  'POST archive': async ({ user, body }) => {
    need(user, 'clients.write');
    const id = z.coerce.number().int().parse(body.id);
    await q('UPDATE clients SET archived = $2, updated_at=now() WHERE id=$1', [id, body.archived !== false]);
    await audit(null, user, 'archive', 'client', id);
    return { ok: true };
  },
  'POST note': async ({ user, body }) => {
    const b = z.object({ id: z.coerce.number().int(), body: z.string().trim().min(1).max(2000) }).parse(body);
    const r = await one('INSERT INTO client_notes (client_id, body, author_id) SELECT $1,$2,$3 WHERE EXISTS (SELECT 1 FROM clients WHERE id=$1) RETURNING id', [b.id, b.body, user.id]);
    if (!r) throw notFound('Client introuvable.');
    return { id: r.id };
  },
}, { auth: requireUser });
