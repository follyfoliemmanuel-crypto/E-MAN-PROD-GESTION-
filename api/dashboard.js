import { route } from './_lib/http.js';
import { q, one } from './_lib/db.js';
import { requireUser, can, siteScope, siteFilter } from './_lib/auth.js';
import { like } from './_lib/common.js';
import { ensureWeekly } from './_lib/report.js';

const TODAY = `(now() AT TIME ZONE 'Africa/Lome')::date`;

export default route({
  'GET summary': async ({ user, query }) => {
    const sites = siteScope(user, query.site);
    const money = can(user, 'money.read');
    const p = []; const sfO = siteFilter(sites, 'o.site_id', p);
    const orders = await one(`SELECT count(*) FILTER (WHERE status IN ('en_attente','en_cours'))::int AS active,
        count(*) FILTER (WHERE status IN ('en_attente','en_cours') AND priority='urgente')::int AS urgent,
        count(*) FILTER (WHERE status IN ('en_attente','en_cours') AND due_date IS NOT NULL AND due_date < ${TODAY})::int AS late,
        count(*) FILTER (WHERE status IN ('en_attente','en_cours') AND due_date = ${TODAY})::int AS due_today
      FROM orders o WHERE ${sfO}`, p);
    const ps = []; const sfS = siteFilter(sites, 'site_id', ps);
    const low = await q(`SELECT id, ref, name, quantity, alert_threshold, unit FROM stock_items WHERE NOT archived AND quantity <= alert_threshold AND ${sfS} ORDER BY (quantity / NULLIF(alert_threshold,0)) NULLS FIRST LIMIT 8`, ps);
    const lowCount = await one(`SELECT count(*)::int AS n FROM stock_items WHERE NOT archived AND quantity <= alert_threshold AND ${sfS}`, ps);
    const pr = []; const sfR = siteFilter(sites, 'o.site_id', pr);
    const recent = await q(`SELECT o.id, o.number, c.name AS client_name, o.service_type, o.format, o.quantity, o.due_date, o.status, o.priority, ob.total_ttc
      FROM orders o JOIN clients c ON c.id=o.client_id JOIN order_balances ob ON ob.id=o.id WHERE o.status <> 'brouillon' AND ${sfR} ORDER BY o.created_at DESC LIMIT 6`, pr);
    const out = { orders, stock: { low_count: lowCount.n, low }, recent: money ? recent : recent.map(({ total_ttc, ...r }) => r) };
    if (can(user, 'settings')) out.account_requests = await one('SELECT count(*)::int AS n FROM account_requests').then((r) => r.n).catch(() => 0);
    if (can(user, 'reports')) {
      await ensureWeekly().catch((e) => console.error('[rapport]', e.message));
      out.report = await one('SELECT id, period_from, period_to, generated_at FROM reports ORDER BY period_to DESC LIMIT 1');
    }
    if (money) {
      const pm = []; const sfI = siteFilter(sites, 'site_id', pm);
      out.revenue = await one(`SELECT
          COALESCE(sum(d.subtotal_ht) FILTER (WHERE date_trunc('month', issue_date) = date_trunc('month', ${TODAY})), 0)::bigint AS month_ht,
          COALESCE(sum(d.subtotal_ht) FILTER (WHERE date_trunc('month', issue_date) = date_trunc('month', ${TODAY}) - interval '1 month'), 0)::bigint AS prev_month_ht
        FROM docs d WHERE kind='facture' AND status='emis' AND ${sfI}`, pm);
      out.unpaid = await one(`SELECT COALESCE(sum(due),0)::bigint AS amount, count(*) FILTER (WHERE pay_status='en_retard')::int AS late_count,
          count(*) FILTER (WHERE due > 0)::int AS open_count FROM invoice_balances WHERE status='emis' AND ${sfI}`, pm);
      out.monthly = await q(`SELECT extract(month FROM m)::int AS month, COALESCE(sum(d.subtotal_ht),0)::bigint AS ht
        FROM generate_series(date_trunc('year', ${TODAY}), date_trunc('month', ${TODAY}), interval '1 month') m
        LEFT JOIN docs d ON d.kind='facture' AND d.status='emis' AND date_trunc('month', d.issue_date) = m AND ${sfI.replace('site_id', 'd.site_id')}
        GROUP BY m ORDER BY m`, pm);
      out.overdue = await q(`SELECT ib.id, ib.number, c.name AS client_name, ib.due, ib.due_date, ib.pay_status FROM invoice_balances ib JOIN clients c ON c.id=ib.client_id
        WHERE ib.status='emis' AND ib.due > 0 AND ib.pay_status='en_retard' AND ${sfI.replace('site_id', 'ib.site_id')} ORDER BY ib.due_date LIMIT 6`, pm);
    }
    return out;
  },

  'GET search': async ({ user, query }) => {
    const term = String(query.q || '').trim();
    if (term.length < 2) return { orders: [], clients: [], docs: [], stock: [] };
    const sites = siteScope(user, query.site);
    const t = like(term);
    const p1 = [t]; const f1 = siteFilter(sites, 'o.site_id', p1);
    const p3 = [t]; const f3 = siteFilter(sites, 'd.site_id', p3);
    const p4 = [t]; const f4 = siteFilter(sites, 'site_id', p4);
    const [orders, clients, docs, stock] = await Promise.all([
      q(`SELECT o.id, o.number, c.name AS client_name, o.service_type, o.status FROM orders o JOIN clients c ON c.id=o.client_id
         WHERE (o.number ILIKE $1 OR c.name ILIKE $1 OR o.service_type ILIKE $1) AND o.status <> 'brouillon' AND ${f1} ORDER BY o.id DESC LIMIT 5`, p1),
      q(`SELECT id, name, contact_name, phone FROM clients WHERE NOT archived AND (name ILIKE $1 OR contact_name ILIKE $1 OR phone ILIKE $1 OR email ILIKE $1) ORDER BY lower(name) LIMIT 5`, [t]),
      can(user, 'docs.read') ? q(`SELECT d.id, d.kind, d.number, c.name AS client_name, d.status FROM docs d JOIN clients c ON c.id=d.client_id
         WHERE (d.number ILIKE $1 OR c.name ILIKE $1) AND ${f3} ORDER BY d.id DESC LIMIT 5`, p3) : [],
      q(`SELECT id, ref, name FROM stock_items WHERE NOT archived AND (ref ILIKE $1 OR name ILIKE $1) AND ${f4} LIMIT 5`, p4),
    ]);
    return { orders, clients, docs, stock };
  },
}, { auth: requireUser });
