import { z } from 'zod';
import { route, notFound, bad, conflict, idOf } from './_lib/http.js';
import { q, one, tx } from './_lib/db.js';
import { requireUser, need, can, siteScope, siteFilter, assertSite } from './_lib/auth.js';
import { audit, like, todayISO } from './_lib/common.js';

export const CATEGORIES = ['papiers', 'baches_vinyles', 'encres_toners', 'finition', 'dtf_textile', 'autre'];
const ItemIn = z.object({
  site_id: z.coerce.number().int().positive(),
  ref: z.string().trim().min(1, 'référence requise').max(40),
  name: z.string().trim().min(2, 'désignation requise').max(160),
  category: z.enum(CATEGORIES),
  unit: z.string().trim().min(1).max(30).default('unités'),
  alert_threshold: z.coerce.number().min(0).max(1e9).default(0),
  unit_cost: z.coerce.number().int().min(0).max(1e10).default(0),
});

async function loadItem(c, id, user, lock = false) {
  const it = await c.one(`SELECT * FROM stock_items WHERE id=$1 ${lock ? 'FOR UPDATE' : ''}`, [id]);
  if (!it || (user.site_id && it.site_id !== user.site_id)) throw notFound('Article introuvable.');
  return it;
}
const status = (i) => (Number(i.quantity) <= 0 ? 'rupture' : Number(i.quantity) <= Number(i.alert_threshold) ? 'bas' : 'normal');
function view(user, i) {
  const out = { ...i, status: status(i) };
  if (!can(user, 'money.read') && !can(user, 'stock.items')) delete out.unit_cost;
  return out;
}

async function applyMove(c, user, item, m) {
  const cur = Number(item.quantity);
  let delta;
  if (m.kind === 'entree') delta = m.quantity;
  else if (m.kind === 'sortie') { delta = -m.quantity; if (cur + delta < 0) throw conflict(`Stock insuffisant : il reste ${cur} ${item.unit}.`); }
  else delta = m.quantity - cur; // ajustement = quantité comptée
  const balance = Math.round((cur + delta) * 100) / 100;
  let cost = item.unit_cost;
  if (m.kind === 'entree' && m.unit_cost != null && m.unit_cost > 0) cost = balance > 0 ? Math.round((Math.max(cur, 0) * item.unit_cost + m.quantity * m.unit_cost) / (Math.max(cur, 0) + m.quantity)) : m.unit_cost;
  await c.q(`UPDATE stock_items SET quantity=$2, unit_cost=$3 ${m.kind === 'entree' ? ', last_restock_at = $4' : ''} WHERE id=$1`,
    m.kind === 'entree' ? [item.id, balance, cost, todayISO()] : [item.id, balance, cost]);
  const r = await c.one(`INSERT INTO stock_moves (item_id, kind, quantity, balance, unit_cost, reason, order_id, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
    [item.id, m.kind, delta, balance, m.kind === 'entree' ? (m.unit_cost ?? null) : null, m.reason || '', m.order_id || null, user.id]);
  return { id: r.id, balance };
}

export default route({
  'GET list': async ({ user, query }) => {
    const sites = siteScope(user, query.site);
    const params = []; const conds = ['NOT i.archived', siteFilter(sites, 'i.site_id', params)];
    if (CATEGORIES.includes(query.category)) { params.push(query.category); conds.push(`i.category = $${params.length}`); }
    if (query.q) { params.push(like(query.q)); const n = params.length; conds.push(`(i.ref ILIKE $${n} OR i.name ILIKE $${n})`); }
    if (query.low === '1') conds.push('i.quantity <= i.alert_threshold');
    const items = await q(`SELECT i.*, s.name AS site_name FROM stock_items i JOIN sites s ON s.id=i.site_id WHERE ${conds.join(' AND ')}
      ORDER BY (i.quantity <= i.alert_threshold) DESC, i.ref LIMIT 500`, params);
    const kp = []; const sf = siteFilter(sites, 'site_id', kp);
    const kpi = await one(`SELECT count(*)::int AS refs, count(*) FILTER (WHERE quantity <= alert_threshold)::int AS low,
      COALESCE(sum(round(quantity * unit_cost)) FILTER (WHERE quantity > 0), 0)::bigint AS value FROM stock_items WHERE NOT archived AND ${sf}`, kp);
    if (!can(user, 'money.read') && !can(user, 'stock.items')) delete kpi.value;
    return { kpi, items: items.map((i) => view(user, i)) };
  },
  'GET get': async ({ user, query }) => {
    const it = await loadItem({ one }, idOf(query.id), user);
    const moves = await q(`SELECT m.id, m.kind, m.quantity, m.balance, m.unit_cost, m.reason, m.created_at, u.name AS by, o.number AS order_number, m.order_id
      FROM stock_moves m LEFT JOIN users u ON u.id=m.created_by LEFT JOIN orders o ON o.id=m.order_id WHERE m.item_id=$1 ORDER BY m.id DESC LIMIT 200`, [it.id]);
    return { item: view(user, it), moves };
  },
  'POST create': async ({ user, body }) => {
    need(user, 'stock.items');
    const b = ItemIn.parse(body); assertSite(user, b.site_id);
    const initial = z.coerce.number().min(0).max(1e9).default(0).parse(body.initial_quantity ?? 0);
    return tx(async (c) => {
      const r = await c.one(`INSERT INTO stock_items (site_id, ref, name, category, unit, alert_threshold, unit_cost) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
        [b.site_id, b.ref, b.name, b.category, b.unit, b.alert_threshold, b.unit_cost]);
      if (initial > 0) await applyMove(c, user, r, { kind: 'entree', quantity: initial, unit_cost: b.unit_cost, reason: 'Stock initial' });
      await audit(c, user, 'create', 'stock_item', r.id);
      return { id: r.id };
    });
  },
  'POST update': async ({ user, body }) => {
    need(user, 'stock.items');
    const id = z.coerce.number().int().parse(body.id);
    const b = ItemIn.parse(body);
    const it = await loadItem({ one }, id, user);
    if (b.site_id !== it.site_id) throw bad('Le site d’un article ne peut pas changer (créez-le sur l’autre site).');
    await q('UPDATE stock_items SET ref=$2, name=$3, category=$4, unit=$5, alert_threshold=$6, unit_cost=$7 WHERE id=$1',
      [id, b.ref, b.name, b.category, b.unit, b.alert_threshold, b.unit_cost]);
    await audit(null, user, 'update', 'stock_item', id);
    return { ok: true };
  },
  'POST archive': async ({ user, body }) => {
    need(user, 'stock.items');
    const id = z.coerce.number().int().parse(body.id);
    await loadItem({ one }, id, user);
    await q('UPDATE stock_items SET archived=true WHERE id=$1', [id]);
    await audit(null, user, 'archive', 'stock_item', id);
    return { ok: true };
  },
  'POST move': async ({ user, body }) => {
    need(user, 'stock.move');
    const m = z.object({
      item_id: z.coerce.number().int(),
      kind: z.enum(['entree', 'sortie', 'ajustement']),
      quantity: z.coerce.number().min(0).max(1e9),
      unit_cost: z.coerce.number().int().min(0).max(1e10).nullable().optional(),
      reason: z.string().trim().max(300).default(''),
      order_id: z.coerce.number().int().positive().nullable().optional(),
    }).parse(body);
    if (m.kind !== 'ajustement' && m.quantity <= 0) throw bad('La quantité doit être positive.');
    if (m.kind === 'ajustement' && !m.reason) throw bad('Indiquez le motif de l’ajustement (inventaire, casse…).');
    if (m.kind === 'ajustement' && user.role !== 'gerant' && user.role !== 'atelier') need(user, 'stock.items');
    return tx(async (c) => {
      const it = await loadItem(c, m.item_id, user, true);
      if (m.order_id) {
        const o = await c.one('SELECT site_id FROM orders WHERE id=$1', [m.order_id]);
        if (!o || o.site_id !== it.site_id) throw bad('La commande doit être du même site que l’article.');
      }
      const r = await applyMove(c, user, it, m);
      await audit(c, user, 'move', 'stock_item', it.id, { kind: m.kind, quantity: m.quantity });
      return r;
    });
  },
}, { auth: requireUser });
