// Rapports d'activités : créés automatiquement chaque vendredi à 20h (tâche Vercel ou serveur local).
import crypto from 'node:crypto';
import { route, notFound, idOf, forbidden } from './_lib/http.js';
import { q, one } from './_lib/db.js';
import { requireUser, need } from './_lib/auth.js';
import { audit, getSettings, todayISO, addDays } from './_lib/common.js';
import { buildReport, saveReport, ensureWeekly, currentFriday } from './_lib/report.js';
import { reportPdf, reportSheets } from './_lib/report-files.js';
import { sendXlsx } from './excel.js';

async function load(query) {
  if (query.id === 'en-cours') { const to = currentFriday(), from = addDays(to, -6); return { id: 'en-cours', live: true, period_from: from, period_to: to, generated_at: new Date().toISOString(), data: await buildReport(from, to) }; }
  const r = await one('SELECT r.*, u.name AS by FROM reports r LEFT JOIN users u ON u.id=r.generated_by WHERE r.id=$1', [idOf(query.id)]);
  if (!r) throw notFound('Rapport introuvable.'); return r;
}

export default route({
  'GET cron': async () => ({ ok: true, created: await ensureWeekly() }),
  'GET list': async () => {
    await ensureWeekly();
    const items = await q(`SELECT id, period_from, period_to, generated_at, data->'total' AS total FROM reports ORDER BY period_to DESC LIMIT 104`);
    return { items, next: currentFriday() };
  },
  'GET get': async ({ query }) => load(query),
  'POST refresh': async ({ user, body }) => {
    const r = await one('SELECT id, period_to FROM reports WHERE id=$1', [idOf(body.id)]); if (!r) throw notFound('Rapport introuvable.');
    await saveReport(r.period_to, user.id); await audit(null, user, 'refresh', 'report', r.id); return { ok: true };
  },
  'GET pdf': async ({ query, res }) => {
    const r = await load(query), { company } = await getSettings(), buf = Buffer.from(await reportPdf(r, company));
    res.statusCode = 200; res.setHeader('Content-Type', 'application/pdf'); res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Disposition', `attachment; filename="rapport-activites-${r.live ? todayISO() : r.period_to}.pdf"`); res.end(buf);
  },
  'GET xlsx': async ({ query, res }) => { const r = await load(query); sendXlsx(res, `rapport-activites-${r.live ? todayISO() : r.period_to}.xlsx`, reportSheets(r)); },
}, {
  auth: async (req, res) => {
    if (new URL(req.url, 'http://x').searchParams.get('a') === 'cron') {
      const s = process.env.CRON_SECRET || '', h = (x) => crypto.createHash('sha256').update(x).digest();
      if (s.length < 16 || !crypto.timingSafeEqual(h(String(req.headers.authorization || '')), h(`Bearer ${s}`))) throw forbidden('Accès réservé à la tâche planifiée.');
      return null;
    }
    const u = await requireUser(req, res); need(u, 'reports'); return u;
  },
});
