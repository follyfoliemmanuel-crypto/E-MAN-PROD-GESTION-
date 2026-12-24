// Rapport d'activités : semaine du samedi au vendredi, arrêté le vendredi à 20h (heure de Lomé = UTC).
import { q, one } from './db.js';
import { addDays } from './common.js';

export const HOUR = 20;
export function lastDue(now = new Date()) {
  const d = new Date(now); const back = (d.getUTCDay() - 5 + 7) % 7;
  const day = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - back));
  if (back === 0 && d.getUTCHours() < HOUR) day.setUTCDate(day.getUTCDate() - 7);
  return day.toISOString().slice(0, 10);
}
export const currentFriday = (now = new Date()) => { const l = lastDue(now); return addDays(l, 7); };

const blank = () => ({ orders: 0, orders_ttc: 0, delivered: 0, finished: 0, cancelled: 0, invoiced: 0, invoiced_ht: 0, invoiced_ttc: 0, cash: 0, cash_n: 0, unpaid: 0, overdue: 0, overdue_n: 0, active: 0, late: 0, low_stock: 0, stock_value: 0 });

async function figures(from, to) {
  const P = [from, to], out = {};
  const put = (rows) => rows.forEach(({ site_id, ...r }) => { out[site_id] = { ...(out[site_id] || {}), ...r }; });
  put(await q(`SELECT o.site_id, count(*)::int AS orders, COALESCE(sum(ob.total_ttc),0)::bigint AS orders_ttc FROM orders o JOIN order_balances ob ON ob.id=o.id WHERE o.order_date BETWEEN $1 AND $2 AND o.status NOT IN ('brouillon','annulee') GROUP BY 1`, P));
  put(await q(`SELECT o.site_id, count(DISTINCT o.id) FILTER (WHERE a.data->>'to'='livree')::int AS delivered, count(DISTINCT o.id) FILTER (WHERE a.data->>'to'='terminee')::int AS finished, count(DISTINCT o.id) FILTER (WHERE a.data->>'to'='annulee')::int AS cancelled
    FROM audit_log a JOIN orders o ON o.id=a.entity_id::int WHERE a.entity='order' AND a.action='status' AND a.at >= $1::date::timestamp AT TIME ZONE 'Africa/Lome' AND a.at < ($2::date+1)::timestamp AT TIME ZONE 'Africa/Lome' GROUP BY 1`, P));
  put(await q(`SELECT site_id, count(*)::int AS invoiced, sum(subtotal_ht)::bigint AS invoiced_ht, sum(total_ttc)::bigint AS invoiced_ttc FROM docs WHERE kind='facture' AND status='emis' AND issue_date BETWEEN $1 AND $2 GROUP BY 1`, P));
  put(await q(`SELECT site_id, sum(amount)::bigint AS cash, count(*)::int AS cash_n FROM payments WHERE NOT cancelled AND paid_at BETWEEN $1 AND $2 GROUP BY 1`, P));
  return out;
}

export async function buildReport(from, to) {
  const P = [from, to], sites = await q('SELECT id, name FROM sites WHERE active ORDER BY id');
  const cur = await figures(from, to), prev = await figures(addDays(from, -7), addDays(to, -7));
  const now = {};
  const put = (rows) => rows.forEach(({ site_id, ...r }) => { now[site_id] = { ...(now[site_id] || {}), ...r }; });
  put(await q(`SELECT site_id, COALESCE(sum(due),0)::bigint AS unpaid, COALESCE(sum(due) FILTER (WHERE pay_status='en_retard'),0)::bigint AS overdue, count(*) FILTER (WHERE pay_status='en_retard')::int AS overdue_n FROM invoice_balances WHERE status='emis' GROUP BY 1`));
  put(await q(`SELECT site_id, count(*)::int AS active, count(*) FILTER (WHERE due_date < (now() AT TIME ZONE 'Africa/Lome')::date)::int AS late FROM orders WHERE status IN ('en_attente','en_cours') GROUP BY 1`));
  put(await q(`SELECT site_id, count(*) FILTER (WHERE quantity <= alert_threshold)::int AS low_stock, COALESCE(sum(round(quantity*unit_cost)),0)::bigint AS stock_value FROM stock_items WHERE NOT archived GROUP BY 1`));
  const sum = (list) => list.reduce((t, x) => { for (const k in t) t[k] += x[k] || 0; return t; }, blank());
  const bySite = sites.map((s) => ({ id: s.id, name: s.name, ...blank(), ...cur[s.id], ...now[s.id] }));
  const p = sum(sites.map((s) => prev[s.id] || {}));
  return {
    from, to, total: sum(bySite), previous: { orders: p.orders, orders_ttc: p.orders_ttc, invoiced_ht: p.invoiced_ht, cash: p.cash, delivered: p.delivered }, sites: bySite,
    new_clients: (await one(`SELECT count(*)::int AS n FROM clients WHERE created_at >= $1::date::timestamp AT TIME ZONE 'Africa/Lome' AND created_at < ($2::date+1)::timestamp AT TIME ZONE 'Africa/Lome'`, P)).n,
    methods: await q(`SELECT method, sum(amount)::bigint AS amount, count(*)::int AS n FROM payments WHERE NOT cancelled AND paid_at BETWEEN $1 AND $2 GROUP BY 1 ORDER BY 2 DESC`, P),
    days: await q(`SELECT d::date AS day, COALESCE((SELECT sum(amount) FROM payments WHERE NOT cancelled AND paid_at=d::date),0)::bigint AS cash, (SELECT count(*) FROM orders WHERE order_date=d::date AND status NOT IN ('brouillon','annulee'))::int AS orders FROM generate_series($1::date,$2::date,interval '1 day') d ORDER BY 1`, P),
    services: await q(`SELECT o.service_type AS name, count(*)::int AS n, sum(ob.total_ttc)::bigint AS amount FROM orders o JOIN order_balances ob ON ob.id=o.id WHERE o.order_date BETWEEN $1 AND $2 AND o.status NOT IN ('brouillon','annulee') GROUP BY 1 ORDER BY 3 DESC, 1 LIMIT 8`, P),
    clients: await q(`SELECT c.id, c.name, count(*)::int AS n, sum(ob.total_ttc)::bigint AS amount FROM orders o JOIN clients c ON c.id=o.client_id JOIN order_balances ob ON ob.id=o.id WHERE o.order_date BETWEEN $1 AND $2 AND o.status NOT IN ('brouillon','annulee') GROUP BY c.id ORDER BY 4 DESC, 2 LIMIT 8`, P),
    team: await q(`SELECT u.name, COALESCE(o.n,0)::int AS orders, COALESCE(s.n,0)::int AS steps, COALESCE(p.amount,0)::bigint AS cash FROM users u
      LEFT JOIN (SELECT created_by, count(*) n FROM orders WHERE order_date BETWEEN $1 AND $2 AND status NOT IN ('brouillon','annulee') GROUP BY 1) o ON o.created_by=u.id
      LEFT JOIN (SELECT user_id, count(*) n FROM audit_log WHERE entity='order' AND action='status' AND at >= $1::date::timestamp AT TIME ZONE 'Africa/Lome' AND at < ($2::date+1)::timestamp AT TIME ZONE 'Africa/Lome' GROUP BY 1) s ON s.user_id=u.id
      LEFT JOIN (SELECT created_by, sum(amount) amount FROM payments WHERE NOT cancelled AND paid_at BETWEEN $1 AND $2 GROUP BY 1) p ON p.created_by=u.id
      WHERE COALESCE(o.n,s.n,p.amount) IS NOT NULL ORDER BY 4 DESC, 2 DESC, 1`, P),
    overdue: await q(`SELECT ib.id, ib.number, c.name AS client, ib.due, ib.due_date FROM invoice_balances ib JOIN clients c ON c.id=ib.client_id WHERE ib.status='emis' AND ib.pay_status='en_retard' ORDER BY ib.due DESC LIMIT 10`),
    late_orders: await q(`SELECT o.id, o.number, c.name AS client, o.service_type, o.due_date FROM orders o JOIN clients c ON c.id=o.client_id WHERE o.status IN ('en_attente','en_cours') AND o.due_date < (now() AT TIME ZONE 'Africa/Lome')::date ORDER BY o.due_date LIMIT 10`),
    stock_used: await q(`SELECT i.id, i.ref, i.name, i.unit, s.name AS site, sum(-m.quantity) AS used FROM stock_moves m JOIN stock_items i ON i.id=m.item_id JOIN sites s ON s.id=i.site_id WHERE m.kind='sortie' AND m.created_at >= $1::date::timestamp AT TIME ZONE 'Africa/Lome' AND m.created_at < ($2::date+1)::timestamp AT TIME ZONE 'Africa/Lome' GROUP BY i.id, s.name ORDER BY 6 DESC LIMIT 10`, P),
    low_stock: await q(`SELECT i.id, i.ref, i.name, i.quantity, i.alert_threshold, i.unit, s.name AS site FROM stock_items i JOIN sites s ON s.id=i.site_id WHERE NOT i.archived AND i.quantity <= i.alert_threshold ORDER BY i.quantity / NULLIF(i.alert_threshold,0) NULLS FIRST, i.ref LIMIT 15`),
  };
}

export async function saveReport(to, userId = null) {
  const from = addDays(to, -6), data = await buildReport(from, to);
  return one(`INSERT INTO reports (period_from, period_to, data, generated_by) VALUES ($1,$2,$3,$4)
    ON CONFLICT (period_to) DO UPDATE SET data=EXCLUDED.data, generated_at=now(), generated_by=EXCLUDED.generated_by RETURNING id`, [from, to, JSON.stringify(data), userId]);
}

// Crée le rapport du dernier vendredi 20h s'il manque. Appelé par la tâche planifiée, par le serveur local
// et à l'ouverture du tableau de bord : un PC éteint à 20h rattrape le rapport dès son démarrage.
let done = '';
export async function ensureWeekly(now = new Date()) {
  const to = lastDue(now); if (done === to) return null;
  const s = await one(`SELECT (SELECT id FROM reports WHERE period_to=$1) AS id, (SELECT min(created_at) FROM users) < $2::timestamptz AS live`, [to, `${to}T${HOUR}:00:00Z`]);
  if (s.id || !s.live) { if (s.id) done = to; return null; } // rien avant la mise en service de l'application
  const from = addDays(to, -6), data = await buildReport(from, to);
  const r = await one(`INSERT INTO reports (period_from, period_to, data) VALUES ($1,$2,$3) ON CONFLICT (period_to) DO NOTHING RETURNING id`, [from, to, JSON.stringify(data)]);
  done = to; return r?.id || null;
}
export const resetEnsured = () => { done = ''; };
