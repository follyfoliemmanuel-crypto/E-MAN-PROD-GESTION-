// Devis & factures
import { z } from 'zod';
import { route, notFound, bad, conflict, isoDate as date, idOf } from './_lib/http.js';
import { q, one, tx } from './_lib/db.js';
import { requireUser, need, can, siteScope, siteFilter, assertSite } from './_lib/auth.js';
import { audit, like, getSettings, nextNumber, totals, lineTotal, todayISO, addDays, yearOf } from './_lib/common.js';
import { renderDocPdf } from './_lib/pdf.js';

const Line = z.object({
  designation: z.string().trim().min(1, 'désignation requise').max(300),
  quantity: z.coerce.number().positive('quantité invalide').max(1e8),
  unit_price: z.coerce.number().int('prix en FCFA entiers').min(0).max(1e11),
});
const DocIn = z.object({
  kind: z.enum(['devis', 'facture']),
  site_id: z.coerce.number().int().positive(),
  client_id: z.coerce.number().int().positive(),
  order_id: z.coerce.number().int().positive().nullable().optional(),
  issue_date: date,
  due_date: z.union([date, z.literal(''), z.null()]).optional(),
  tva_rate: z.coerce.number().min(0).max(100),
  notes: z.string().trim().max(2000).default(''),
  lines: z.array(Line).min(1, 'au moins une ligne').max(60),
});

const permFor = (kind) => (kind === 'facture' ? 'invoices.write' : 'quotes.write');

async function loadDoc(id, user, c = { one }) {
  const d = await c.one(`SELECT d.*, c.name AS client_name, c.contact_name, c.address AS client_address, c.phone AS client_phone, c.email AS client_email,
      c.nif AS client_nif, s.name AS site_name, s.address AS site_address, s.phone AS site_phone, o.number AS order_number
    FROM docs d JOIN clients c ON c.id=d.client_id JOIN sites s ON s.id=d.site_id LEFT JOIN orders o ON o.id=d.order_id WHERE d.id=$1`, [id]);
  if (!d || (user.site_id && d.site_id !== user.site_id)) throw notFound('Document introuvable.');
  return d;
}

// Verrouille le document puis le lit : deux personnes ne peuvent pas agir dessus en même temps.
async function lockDoc(id, user, c) {
  // La commande liée d'abord, puis le document : même ordre partout, donc pas de blocage croisé.
  const link = await c.one('SELECT order_id FROM docs WHERE id=$1', [id]);
  if (link?.order_id) await c.one('SELECT id FROM orders WHERE id=$1 FOR UPDATE', [link.order_id]);
  await c.one('SELECT id FROM docs WHERE id=$1 FOR UPDATE', [id]);
  return loadDoc(id, user, c);
}

async function writeLines(c, docId, lines) {
  await c.q('DELETE FROM doc_lines WHERE doc_id=$1', [docId]);
  for (const [i, l] of lines.entries())
    await c.q('INSERT INTO doc_lines (doc_id, position, designation, quantity, unit_price, total_ht) VALUES ($1,$2,$3,$4,$5,$6)',
      [docId, i + 1, l.designation, l.quantity, l.unit_price, lineTotal(l.quantity, l.unit_price)]);
}

export default route({
  'GET list': async ({ user, query }) => {
    need(user, 'docs.read');
    const kind = query.kind === 'devis' ? 'devis' : 'facture';
    const sites = siteScope(user, query.site);
    const params = [kind]; const conds = ['d.kind = $1', siteFilter(sites, 'd.site_id', params)];
    if (query.q) { params.push(like(query.q)); const n = params.length; conds.push(`(d.number ILIKE $${n} OR c.name ILIKE $${n})`); }
    if (query.client) { params.push(idOf(query.client)); conds.push(`d.client_id = $${params.length}`); }
    const st = query.status || '';
    if (kind === 'facture' && ['payee', 'partielle', 'impayee', 'en_retard', 'annulee'].includes(st)) { params.push(st); conds.push(`ib.pay_status = $${params.length}`); }
    else if (kind === 'facture' && st === 'a_recouvrer') conds.push(`ib.pay_status IN ('partielle','impayee','en_retard')`);
    else if (['brouillon', 'emis', 'accepte', 'refuse', 'annule'].includes(st)) { params.push(st); conds.push(`d.status = $${params.length}`); }
    const limit = Math.min(Number(query.limit) || 25, 200), offset = Math.max(Number(query.offset) || 0, 0);
    const rows = await q(`SELECT d.id, d.kind, d.number, d.site_id, d.client_id, c.name AS client_name, d.issue_date, d.due_date, d.status, d.total_ttc,
        ib.paid, ib.due, COALESCE(ib.pay_status, d.status) AS pay_status, count(*) OVER()::int AS total
      FROM docs d JOIN clients c ON c.id=d.client_id LEFT JOIN invoice_balances ib ON ib.id = d.id
      WHERE ${conds.join(' AND ')} ORDER BY (d.status='brouillon') DESC, d.issue_date DESC, d.id DESC LIMIT ${limit} OFFSET ${offset}`, params);
    // Indicateurs du mois (factures) — même périmètre de sites
    const kp = []; const sf = siteFilter(sites, 'site_id', kp);
    const kpi = await one(`SELECT
        (SELECT COALESCE(sum(total_ttc),0) FROM invoice_balances WHERE status='emis' AND ${sf} AND date_trunc('month', issue_date) = date_trunc('month', (now() AT TIME ZONE 'Africa/Lome')::date)) AS billed_month,
        (SELECT COALESCE(sum(amount),0) FROM payments WHERE NOT cancelled AND ${sf} AND date_trunc('month', paid_at) = date_trunc('month', (now() AT TIME ZONE 'Africa/Lome')::date)) AS cashed_month,
        (SELECT COALESCE(sum(due),0) FROM invoice_balances WHERE status='emis' AND ${sf}) AS to_collect,
        (SELECT count(*)::int FROM docs WHERE kind='facture' AND ${sf}) AS n_factures,
        (SELECT count(*)::int FROM docs WHERE kind='devis' AND ${sf}) AS n_devis`, kp);
    return { kpi, total: rows[0]?.total || 0, items: rows.map(({ total, ...r }) => r) };
  },

  'GET get': async ({ user, query }) => {
    need(user, 'docs.read');
    const d = await loadDoc(idOf(query.id), user);
    const lines = await q('SELECT designation, quantity, unit_price, total_ht FROM doc_lines WHERE doc_id=$1 ORDER BY position', [d.id]);
    const notes = await q(`SELECT n.id, n.body, n.created_at, u.name AS author FROM doc_notes n LEFT JOIN users u ON u.id=n.author_id WHERE doc_id=$1 ORDER BY n.created_at DESC`, [d.id]);
    const out = { doc: d, lines, notes };
    if (d.kind === 'facture') {
      out.balance = await one('SELECT paid, due, pay_status FROM invoice_balances WHERE id=$1', [d.id]);
      out.payments = await q(`SELECT p.id, p.amount, p.method, p.paid_at, p.reference, p.note, u.name AS by FROM payments p LEFT JOIN users u ON u.id=p.created_by
        WHERE p.invoice_id=$1 AND NOT p.cancelled ORDER BY p.paid_at, p.id`, [d.id]);
    } else {
      out.derived = await q(`SELECT id, kind, number, status FROM docs WHERE source_quote_id=$1 UNION ALL SELECT id, 'commande', number, status FROM orders WHERE quote_id=$1`, [d.id]);
    }
    return out;
  },

  // Crée ou modifie un brouillon
  'POST save': async ({ user, body }) => {
    const b = DocIn.parse(body);
    need(user, permFor(b.kind));
    assertSite(user, b.site_id);
    const id = body.id ? z.coerce.number().int().parse(body.id) : null;
    const t = totals(b.lines, b.tva_rate);
    return tx(async (c) => {
      if (!(await c.one('SELECT 1 FROM clients WHERE id=$1', [b.client_id]))) throw bad('Client introuvable.');
      if (b.order_id) {
        const o = await c.one('SELECT client_id, site_id FROM orders WHERE id=$1', [b.order_id]);
        if (!o || o.client_id !== b.client_id) throw bad('La commande liée n’appartient pas à ce client.');
        if (o.site_id !== b.site_id) throw bad('La commande liée est rattachée à un autre site.');
      }
      let docId = id;
      if (id) {
        const d = await lockDoc(id, user, c);
        if (d.status !== 'brouillon') throw conflict('Seul un brouillon peut être modifié. Annulez ce document et créez-en un nouveau.');
        if (d.kind !== b.kind) throw bad('Type de document incohérent.');
        await c.q(`UPDATE docs SET site_id=$2, client_id=$3, order_id=$4, issue_date=$5, due_date=$6, tva_rate=$7, notes=$8,
          subtotal_ht=$9, tva_amount=$10, total_ttc=$11, updated_at=now() WHERE id=$1`,
          [id, b.site_id, b.client_id, b.order_id || null, b.issue_date, b.due_date || null, b.tva_rate, b.notes, t.subtotal_ht, t.tva_amount, t.total_ttc]);
      } else {
        const r = await c.one(`INSERT INTO docs (kind, site_id, client_id, order_id, issue_date, due_date, tva_rate, notes, subtotal_ht, tva_amount, total_ttc, created_by)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`,
          [b.kind, b.site_id, b.client_id, b.order_id || null, b.issue_date, b.due_date || null, b.tva_rate, b.notes, t.subtotal_ht, t.tva_amount, t.total_ttc, user.id]);
        docId = r.id;
      }
      await writeLines(c, docId, b.lines);
      await audit(c, user, id ? 'update' : 'create', b.kind, docId);
      return { id: docId };
    });
  },

  // Émission : numéro définitif, échéance, rattachement des acomptes de la commande
  'POST issue': async ({ user, body }) => {
    const id = z.coerce.number().int().parse(body.id);
    return tx(async (c) => {
      const d = await lockDoc(id, user, c);
      need(user, permFor(d.kind));
      if (d.status !== 'brouillon') throw conflict('Ce document est déjà émis.');
      if (d.kind === 'facture' && d.order_id) {
        const o = await c.one('SELECT status FROM orders WHERE id=$1 FOR UPDATE', [d.order_id]);
        if (o.status === 'annulee') throw conflict('La commande liée est annulée.');
      }
      const { billing } = await getSettings(c);
      const prefix = d.kind === 'facture' ? billing.invoice_prefix || 'FAC' : billing.quote_prefix || 'DEV';
      const number = await nextNumber(c, d.kind, prefix, yearOf(d.issue_date));
      let due = d.due_date;
      if (!due) {
        const cl = await c.one('SELECT payment_terms_days FROM clients WHERE id=$1', [d.client_id]);
        const days = d.kind === 'facture' ? (cl.payment_terms_days ?? billing.due_days ?? 15) : (billing.quote_valid_days ?? 30);
        due = addDays(d.issue_date, days);
      }
      await c.q(`UPDATE docs SET number=$2, status='emis', due_date=$3, updated_at=now() WHERE id=$1`, [id, number, due]);
      if (d.kind === 'facture' && d.order_id) {
        // Les acomptes déjà encaissés sur la commande viennent en déduction de la facture (dans la limite de son total).
        const pays = await c.q(`SELECT id, amount FROM payments WHERE order_id=$1 AND invoice_id IS NULL AND NOT cancelled ORDER BY paid_at, id`, [d.order_id]);
        let room = d.total_ttc;
        for (const p of pays) { if (p.amount > room) break; await c.q('UPDATE payments SET invoice_id=$1 WHERE id=$2', [id, p.id]); room -= p.amount; }
      }
      await audit(c, user, 'issue', d.kind, id, { number });
      return { ok: true, number };
    });
  },

  // Facture (brouillon) à partir d'une commande
  'POST from_order': async ({ user, body }) => {
    need(user, 'invoices.write');
    const oid = z.coerce.number().int().parse(body.order_id);
    return tx(async (c) => {
      const o = await c.one('SELECT * FROM orders WHERE id=$1 FOR UPDATE', [oid]);
      if (!o || (user.site_id && o.site_id !== user.site_id)) throw notFound('Commande introuvable.');
      if (['brouillon', 'annulee'].includes(o.status)) throw conflict('Validez la commande avant de la facturer.');
      const exists = await c.one(`SELECT id FROM docs WHERE order_id=$1 AND kind='facture' AND status IN ('brouillon','emis')`, [oid]);
      if (exists) return { id: exists.id, existing: true };
      const spec = [o.service_type, o.material, o.format].filter(Boolean).join(' — ') + (o.finishing ? ` (${o.finishing})` : '');
      const t = totals([{ quantity: o.quantity, unit_price: o.unit_price }], o.tva_rate);
      const r = await c.one(`INSERT INTO docs (kind, site_id, client_id, order_id, issue_date, tva_rate, subtotal_ht, tva_amount, total_ttc, created_by)
        VALUES ('facture',$1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`, [o.site_id, o.client_id, oid, todayISO(), o.tva_rate, t.subtotal_ht, t.tva_amount, t.total_ttc, user.id]);
      await writeLines(c, r.id, [{ designation: spec, quantity: o.quantity, unit_price: o.unit_price }]);
      await audit(c, user, 'create', 'facture', r.id, { from_order: oid });
      return { id: r.id };
    });
  },

  // Devis -> facture (brouillon)
  'POST quote_to_invoice': async ({ user, body }) => {
    need(user, 'invoices.write');
    const id = z.coerce.number().int().parse(body.id);
    return tx(async (c) => {
      const d = await lockDoc(id, user, c);
      if (d.kind !== 'devis' || !['emis', 'accepte'].includes(d.status)) throw conflict('Seul un devis émis ou accepté peut être facturé.');
      // Déjà facturé, depuis le devis ou depuis la commande issue du devis : on ouvre la facture existante.
      const exists = await c.one(`SELECT id FROM docs WHERE kind='facture' AND status IN ('brouillon','emis') AND (source_quote_id=$1 OR order_id=$2)`, [id, d.order_id]);
      if (exists) return { id: exists.id, existing: true };
      const lines = await c.q('SELECT designation, quantity, unit_price FROM doc_lines WHERE doc_id=$1 ORDER BY position', [id]);
      const r = await c.one(`INSERT INTO docs (kind, site_id, client_id, order_id, issue_date, tva_rate, notes, subtotal_ht, tva_amount, total_ttc, source_quote_id, created_by)
        VALUES ('facture',$1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
        [d.site_id, d.client_id, d.order_id, todayISO(), d.tva_rate, d.notes, d.subtotal_ht, d.tva_amount, d.total_ttc, id, user.id]);
      await writeLines(c, r.id, lines);
      if (d.status === 'emis') await c.q(`UPDATE docs SET status='accepte' WHERE id=$1`, [id]);
      await audit(c, user, 'create', 'facture', r.id, { from_quote: id });
      return { id: r.id };
    });
  },

  // Devis -> commande
  'POST quote_to_order': async ({ user, body }) => {
    need(user, 'orders.write');
    const id = z.coerce.number().int().parse(body.id);
    return tx(async (c) => {
      const d = await lockDoc(id, user, c);
      if (d.kind !== 'devis' || !['emis', 'accepte'].includes(d.status)) throw conflict('Seul un devis émis ou accepté peut devenir une commande.');
      const exists = await c.one(`SELECT id, number FROM orders WHERE quote_id=$1 AND status <> 'annulee'`, [id]);
      if (exists) return { ...exists, existing: true };
      const lines = await c.q('SELECT designation, quantity, unit_price FROM doc_lines WHERE doc_id=$1 ORDER BY position', [id]);
      const single = lines.length === 1;
      const { billing } = await getSettings(c);
      const number = await nextNumber(c, 'order', billing.order_prefix || 'CMD', yearOf(todayISO()));
      const r = await c.one(`INSERT INTO orders (number, site_id, client_id, order_date, service_type, quantity, unit_price, tva_rate, status, workshop_notes, quote_id, created_by)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'en_attente',$9,$10,$11) RETURNING id`,
        [number, d.site_id, d.client_id, todayISO(), single ? lines[0].designation.slice(0, 120) : `Devis ${d.number}`,
         single ? lines[0].quantity : 1, single ? lines[0].unit_price : d.subtotal_ht, d.tva_rate,
         single ? '' : lines.map((l) => `• ${l.designation} × ${l.quantity}`).join('\n').slice(0, 2000), id, user.id]);
      // Si le devis avait déjà été facturé directement, la facture est rattachée à la commande (pas de double facturation).
      await c.q(`UPDATE docs SET order_id=$2 WHERE source_quote_id=$1 AND kind='facture' AND status IN ('brouillon','emis') AND order_id IS NULL`, [id, r.id]);
      await c.q(`UPDATE payments SET order_id=$2 WHERE order_id IS NULL AND NOT cancelled AND invoice_id IN (SELECT id FROM docs WHERE source_quote_id=$1)`, [id, r.id]);
      await c.q(`UPDATE docs SET order_id=$2, status=CASE WHEN status='emis' THEN 'accepte' ELSE status END WHERE id=$1`, [id, r.id]);
      await audit(c, user, 'create', 'order', r.id, { from_quote: id });
      return { id: r.id, number };
    });
  },

  'POST quote_status': async ({ user, body }) => {
    need(user, 'quotes.write');
    const b = z.object({ id: z.coerce.number().int(), status: z.enum(['accepte', 'refuse', 'emis']) }).parse(body);
    const d = await loadDoc(b.id, user);
    if (d.kind !== 'devis' || !['emis', 'accepte', 'refuse'].includes(d.status)) throw conflict('Statut non modifiable.');
    await q('UPDATE docs SET status=$2, updated_at=now() WHERE id=$1', [b.id, b.status]);
    await audit(null, user, 'status', 'devis', b.id, { to: b.status });
    return { ok: true };
  },

  'POST cancel': async ({ user, body }) => {
    const id = z.coerce.number().int().parse(body.id);
    return tx(async (c) => {
      const d = await lockDoc(id, user, c);
      need(user, permFor(d.kind));
      if (d.status === 'brouillon') { await c.q('DELETE FROM docs WHERE id=$1', [id]); await audit(c, user, 'delete_draft', d.kind, id); return { ok: true, deleted: true }; }
      if (d.status === 'annule') return { ok: true };
      if (d.kind === 'facture') {
        const p = await c.one('SELECT count(*)::int AS n FROM payments WHERE invoice_id=$1 AND NOT cancelled', [id]);
        if (p.n > 0) throw conflict('Cette facture a des paiements : le gérant doit d’abord les annuler.');
      }
      await c.q(`UPDATE docs SET status='annule', updated_at=now() WHERE id=$1`, [id]);
      await audit(c, user, 'cancel', d.kind, id);
      return { ok: true };
    });
  },

  'POST note': async ({ user, body }) => {
    need(user, 'docs.read');
    const b = z.object({ id: z.coerce.number().int(), body: z.string().trim().min(1).max(2000) }).parse(body);
    await loadDoc(b.id, user);
    const r = await one('INSERT INTO doc_notes (doc_id, body, author_id) VALUES ($1,$2,$3) RETURNING id', [b.id, b.body, user.id]);
    return { id: r.id };
  },

  'GET pdf': async ({ user, query, res }) => {
    need(user, 'docs.read');
    const d = await loadDoc(idOf(query.id), user);
    const lines = await q('SELECT designation, quantity, unit_price, total_ht FROM doc_lines WHERE doc_id=$1 ORDER BY position', [d.id]);
    const bal = d.kind === 'facture' ? await one('SELECT paid, due FROM invoice_balances WHERE id=$1', [d.id]) : null;
    const settings = await getSettings();
    const bytes = await renderDocPdf({ doc: d, lines, balance: bal, settings });
    const name = `${d.number || (d.kind === 'facture' ? 'facture-brouillon' : 'devis-brouillon')}.pdf`;
    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `${query.download ? 'attachment' : 'inline'}; filename="${name}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.end(Buffer.from(bytes));
  },
}, { auth: requireUser });
