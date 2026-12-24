// Import et export de classeurs Excel. La lecture du fichier se fait dans le navigateur ; ici on contrôle et on enregistre.
import { z } from 'zod';
import { route, bad, isoDate, forbidden } from './_lib/http.js';
import { q, tx } from './_lib/db.js';
import { requireUser, need, siteScope } from './_lib/auth.js';
import { audit, getSettings, todayISO, yearOf } from './_lib/common.js';
import { SHEETS, L, summarySheet, templateSheets } from './_lib/export.js';
import { writeXlsx } from '../shared/xlsx.js';
import { TYPES, norm, parseNumber } from '../shared/fields.js';

export const MAX_ROWS = 5000;
const typeIn = z.enum(Object.keys(TYPES));

export function sendXlsx(res, name, sheets) {
  const buf = Buffer.from(writeXlsx(sheets));
  res.statusCode = 200;
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
  res.setHeader('Cache-Control', 'no-store');
  for (let i = 0; i < buf.length; i += 262144) res.write(buf.subarray(i, i + 262144)); // en morceaux : pas de limite de taille en ligne
  res.end();
}

// ---------- lecture des cellules ----------
class CellError extends Error {}
const text = (v, max, label) => { const s = String(v ?? '').replace(/\s+/g, ' ').trim(); if (s.length > max) throw new CellError(`${label} : ${max} caractères maximum`); return s; };
const number = (v, label, { int = false, min = 0, max = 1e11, money = false } = {}) => {
  if (v === null || v === undefined || String(v).trim() === '') return null;
  const n = parseNumber(v, money);
  if (!Number.isFinite(n)) throw new CellError(`${label} : « ${String(v).slice(0, 30)} » n’est pas un nombre`);
  if (int && !Number.isInteger(n)) throw new CellError(`${label} : montant en FCFA entier attendu (${n})`);
  if (n < min || n > max) throw new CellError(`${label} : valeur hors limites (${n})`);
  return n;
};
const date = (v, label) => {
  const s = String(v ?? '').trim(); if (!s) return null;
  let iso = s.slice(0, 10); const m = s.match(/^(\d{1,2})[/.\- ](\d{1,2})[/.\- ](\d{2}|\d{4})$/);
  if (m) iso = `${m[3].length === 2 ? '20' + m[3] : m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  if (!isoDate.safeParse(iso).success) throw new CellError(`${label} : date « ${s.slice(0, 30)} » non reconnue (attendu : jj/mm/aaaa)`);
  return iso;
};
const choice = (v, map, label, alias = {}) => {
  const n = norm(v); if (!n) return null;
  const hit = Object.entries(map).find(([k, l]) => norm(k) === n || norm(l) === n)?.[0] || Object.entries(alias).find(([k]) => n.includes(k))?.[1];
  if (!hit) throw new CellError(`${label} : « ${String(v).slice(0, 30)} » inconnu (${Object.values(map).join(', ')})`);
  return hit;
};
const phoneKey = (s) => String(s || '').replace(/\D/g, '').slice(-8);

function siteFinder(sites, user, fallback) {
  const idx = sites.map((s) => [s.id, norm(s.name), norm(s.code), norm(s.name).split(' ').filter((w) => w.length > 3)]);
  return (v) => {
    const n = norm(v); let id = fallback;
    if (n) { const hit = idx.find(([, a, b]) => a === n || b === n) || idx.find(([, , , words]) => n.split(' ').some((w) => words.includes(w))); if (!hit) throw new CellError(`Site : « ${String(v).slice(0, 30)} » inconnu`); id = hit[0]; }
    if (!id) throw new CellError('Site : à préciser');
    if (user.site_id && id !== user.site_id) throw new CellError('Site : vous n’avez accès qu’à votre site');
    return id;
  };
}

// Chaque importateur classe toutes les lignes en mémoire puis écrit en quelques requêtes groupées.
const importers = {
  async clients(c, { rows, user, out, defaultSite }) {
    const all = await c.q('SELECT * FROM clients WHERE NOT archived ORDER BY id'), byName = new Map();
    for (const x of all) byName.set(norm(x.name), [...(byName.get(norm(x.name)) || []), x]);
    const seen = new Map(), add = [], upd = [];
    for (const r of rows) out(r, () => {
      const name = text(r.name, 160, 'Client'); if (name.length < 2) throw new CellError('Client : nom manquant');
      const email = text(r.email, 160, 'E-mail'); if (email && !z.string().email().safeParse(email).success) throw new CellError(`E-mail : « ${email} » invalide`);
      const v = { kind: choice(r.kind, L.kind, 'Type', { entreprise: 'pro', societe: 'pro', prive: 'particulier' }), name, contact_name: text(r.contact_name, 120, 'Contact'), phone: text(r.phone, 40, 'Téléphone'), email, address: text(r.address, 300, 'Adresse'), nif: text(r.nif, 60, 'NIF'), rccm: text(r.rccm, 60, 'RCCM'),
        payment_terms_days: number(r.payment_terms_days, 'Délai de paiement', { int: true, max: 365 }) };
      const key = norm(name); if (seen.has(key)) throw new CellError(`Doublon : ce client est déjà à la ligne ${seen.get(key)}`);
      let hit = byName.get(key) || []; if (hit.length > 1) { const p = hit.filter((x) => phoneKey(x.phone) && phoneKey(x.phone) === phoneKey(v.phone)); if (p.length !== 1) throw new CellError('Plusieurs clients portent ce nom : corrigez-les dans l’application'); hit = p; }
      seen.set(key, r._line);
      if (!hit.length) { add.push({ ...v, kind: v.kind || 'pro' }); return ['nouveau', name]; }
      const next = Object.fromEntries(Object.entries(v).filter(([k, x]) => k !== 'name' && x !== null && x !== '' && x !== hit[0][k]));
      if (!Object.keys(next).length) return ['identique', name];
      upd.push({ ...hit[0], ...next }); return ['mise à jour', name, Object.keys(next).map((k) => TYPES.clients.fields[k][0]).join(', ')];
    });
    const cols = 'kind text, name text, contact_name text, phone text, email text, address text, nif text, rccm text, payment_terms_days int', names = 'kind,name,contact_name,phone,email,address,nif,rccm,payment_terms_days';
    if (add.length) await c.q(`INSERT INTO clients (${names},site_id,created_by) SELECT ${names},$2::int,$3::int FROM jsonb_to_recordset($1::jsonb) AS x(${cols})`, [JSON.stringify(add), defaultSite || null, user.id]);
    if (upd.length) await c.q(`UPDATE clients t SET ${names.split(',').map((n) => `${n}=x.${n}`).join(',')}, updated_at=now() FROM jsonb_to_recordset($1::jsonb) AS x(id int, ${cols}) WHERE t.id=x.id`, [JSON.stringify(upd)]);
  },

  async stock(c, { rows, user, out, site }) {
    const all = await c.q('SELECT * FROM stock_items ORDER BY id FOR UPDATE'), by = new Map(all.map((x) => [x.site_id + '|' + norm(x.ref), x]));
    const seen = new Map(), add = [], upd = [], moves = [];
    for (const r of rows) out(r, () => {
      const ref = text(r.ref, 40, 'Référence'); if (!ref) throw new CellError('Référence : manquante');
      const s = site(r.site), key = s + '|' + norm(ref), old = by.get(key);
      if (seen.has(key)) throw new CellError(`Doublon : cette référence est déjà à la ligne ${seen.get(key)}`);
      const v = { name: text(r.name, 160, 'Désignation'), category: choice(r.category, L.category, 'Catégorie', { papier: 'papiers', bache: 'baches_vinyles', vinyle: 'baches_vinyles', autocollant: 'baches_vinyles', encre: 'encres_toners', toner: 'encres_toners', dtf: 'dtf_textile', textile: 'dtf_textile', finition: 'finition' }),
        unit: text(r.unit, 30, 'Unité'), alert_threshold: number(r.alert_threshold, 'Seuil d’alerte', { max: 1e9 }), unit_cost: number(r.unit_cost, 'Coût unitaire', { int: true, max: 1e10, money: true }) };
      let qty = number(r.quantity, 'Quantité', { max: 1e9 }); if (qty !== null) qty = Math.round(qty * 100) / 100;
      seen.set(key, r._line);
      if (!old) {
        if (v.name.length < 2) throw new CellError('Désignation : manquante');
        add.push({ site_id: s, ref, name: v.name, category: v.category || 'autre', unit: v.unit || 'unités', alert_threshold: v.alert_threshold ?? 0, unit_cost: v.unit_cost ?? 0, quantity: qty ?? 0, last_restock_at: qty > 0 ? todayISO() : null });
        return ['nouveau', `${ref} — ${v.name}`];
      }
      if (old.archived) throw new CellError('Cette référence existe déjà mais elle est archivée');
      const next = Object.fromEntries(Object.entries(v).filter(([k, x]) => x !== null && x !== '' && x !== old[k])), what = Object.keys(next).map((k) => TYPES.stock.fields[k][0]);
      if (qty !== null && qty !== old.quantity) { moves.push({ item_id: old.id, kind: 'ajustement', quantity: Math.round((qty - old.quantity) * 100) / 100, balance: qty, unit_cost: null }); next.quantity = qty; what.push(`Quantité ${old.quantity} → ${qty}`); }
      if (!what.length) return ['identique', `${ref} — ${old.name}`];
      upd.push({ ...old, ...next }); return ['mise à jour', `${ref} — ${next.name || old.name}`, what.join(', ')];
    });
    const cols = 'site_id int, ref text, name text, category text, unit text, alert_threshold numeric, unit_cost bigint, quantity numeric, last_restock_at date', names = 'site_id,ref,name,category,unit,alert_threshold,unit_cost,quantity,last_restock_at';
    if (add.length) for (const x of await c.q(`INSERT INTO stock_items (${names}) SELECT ${names} FROM jsonb_to_recordset($1::jsonb) AS x(${cols}) RETURNING id, quantity, unit_cost`, [JSON.stringify(add)]))
      if (x.quantity > 0) moves.push({ item_id: x.id, kind: 'entree', quantity: x.quantity, balance: x.quantity, unit_cost: x.unit_cost });
    if (upd.length) await c.q(`UPDATE stock_items t SET name=x.name, category=x.category, unit=x.unit, alert_threshold=x.alert_threshold, unit_cost=x.unit_cost, quantity=x.quantity FROM jsonb_to_recordset($1::jsonb) AS x(id int, ${cols}) WHERE t.id=x.id`, [JSON.stringify(upd)]);
    if (moves.length) await c.q(`INSERT INTO stock_moves (item_id,kind,quantity,balance,unit_cost,reason,created_by) SELECT item_id,kind,quantity,balance,unit_cost,'Import Excel',$2::int FROM jsonb_to_recordset($1::jsonb) AS x(item_id int, kind text, quantity numeric, balance numeric, unit_cost bigint)`, [JSON.stringify(moves), user.id]);
  },

  async commandes(c, { rows, user, out, site, totals }) {
    const { billing } = await getSettings(c), prefix = billing.order_prefix || 'CMD', defTva = billing.apply_tva === false ? 0 : Number(billing.tva_rate ?? 18);
    const clients = new Map();
    for (const x of await c.q('SELECT id, name, phone FROM clients WHERE NOT archived ORDER BY id')) clients.set(norm(x.name), [...(clients.get(norm(x.name)) || []), x]);
    const sign = (o) => [o.site_id, o.client_id, o.order_date, norm(o.service_type), Number(o.quantity), Number(o.unit_price)].join('|');
    const existing = await c.q(`SELECT number, site_id, client_id, order_date, service_type, quantity, unit_price FROM orders WHERE status <> 'annulee'`);
    const numbers = new Set((await c.q('SELECT number FROM orders WHERE number IS NOT NULL')).map((x) => x.number.toUpperCase())), signs = new Set(existing.map(sign));
    const newClients = new Map(), add = [], seen = new Map();
    for (const r of rows) out(r, () => {
      const name = text(r.client, 160, 'Client'); if (name.length < 2) throw new CellError('Client : manquant');
      const phone = text(r.phone, 40, 'Téléphone'), number_ = text(r.number, 40, 'N° commande').toUpperCase() || null;
      const o = { site_id: site(r.site), order_date: date(r.order_date, 'Date'), due_date: date(r.due_date, 'Échéance'), service_type: text(r.service_type, 120, 'Prestation'), material: text(r.material, 120, 'Support'), format: text(r.format, 80, 'Format'),
        quantity: number(r.quantity, 'Quantité', { max: 1e8 }), unit_price: number(r.unit_price, 'Prix unitaire', { int: true, money: true }), tva_rate: number(r.tva_rate, 'TVA %', { max: 100 }) ?? defTva,
        status: choice(r.status, L.status, 'Statut', { attente: 'en_attente', cours: 'en_cours', livr: 'livree', termin: 'terminee', annul: 'annulee' }) || 'en_attente', priority: choice(r.priority, L.priority, 'Priorité', { urgent: 'urgente', oui: 'urgente', non: 'normale' }) || 'normale' };
      if (typeof r.tva_rate === 'number' && r.tva_rate > 0 && r.tva_rate < 1) o.tva_rate = Math.round(r.tva_rate * 10000) / 100; // cellule au format 18 %
      if (!o.order_date) throw new CellError('Date : manquante');
      if (o.service_type.length < 2) throw new CellError('Prestation : manquante');
      if (!o.quantity) throw new CellError('Quantité : manquante');
      if (Math.round(o.quantity * 100) !== Math.round(o.quantity * 1e6) / 1e4) throw new CellError('Quantité : 2 décimales maximum');
      if (o.unit_price === null) throw new CellError('Prix unitaire : manquant');
      if (o.status === 'brouillon') throw new CellError('Statut : un brouillon ne s’importe pas');
      const ht = Math.round(o.quantity * o.unit_price), ttc = ht + Math.round(ht * o.tva_rate / 100), paid = number(r.paid, 'Payé', { int: true, money: true }) || 0;
      if (paid > ttc) throw new CellError(`Payé : ${paid} FCFA dépasse le total TTC (${ttc} FCFA)`);
      if (paid && o.status === 'annulee') throw new CellError('Payé : impossible sur une commande annulée');
      const method = choice(r.method, L.method, 'Mode de paiement', { espece: 'especes', cash: 'especes', liquide: 'especes', money: 'mobile_money', flooz: 'mobile_money', mixx: 'mobile_money', yas: 'mobile_money', tmoney: 'mobile_money', vir: 'virement', cheq: 'cheque' }) || 'autre';
      if (number_ && numbers.has(number_)) return ['identique', number_, 'Commande déjà présente'];
      if (number_ && seen.has(number_)) throw new CellError(`Doublon : ce numéro est déjà à la ligne ${seen.get(number_)}`);
      const key = norm(name); let hit = clients.get(key) || [];
      if (hit.length > 1) { const p = hit.filter((x) => phoneKey(x.phone) && phoneKey(x.phone) === phoneKey(phone)); if (p.length !== 1) throw new CellError('Plusieurs clients portent ce nom : corrigez-les dans l’application'); hit = p; }
      if (hit.length && signs.has(sign({ ...o, client_id: hit[0].id }))) return ['identique', name, 'Commande déjà présente (même client, date, prestation, quantité et prix)'];
      if (!hit.length && !newClients.has(key)) newClients.set(key, { key, name, phone, site_id: o.site_id });
      if (number_) seen.set(number_, r._line);
      add.push({ ...o, number: number_, client_id: hit[0]?.id, client_key: key, paid, method });
      totals.ttc += ttc; totals.paid += paid;
      return ['nouveau', `${name} — ${o.service_type}`, `${ttc} FCFA TTC${hit.length ? '' : ' · nouveau client'}`];
    });
    totals.clients = newClients.size;
    if (!add.length) return;
    if (newClients.size) for (const x of await c.q(`INSERT INTO clients (name,phone,site_id,created_by) SELECT name,phone,site_id,$2::int FROM jsonb_to_recordset($1::jsonb) AS x(name text, phone text, site_id int) RETURNING id, name`, [JSON.stringify([...newClients.values()]), user.id])) newClients.get(norm(x.name)).id = x.id;
    for (const o of add) o.client_id ??= newClients.get(o.client_key).id;
    // Numéros : ceux du fichier sont gardés, et le compteur repart après le plus grand.
    const years = new Map();
    for (const o of add) { const y = yearOf(o.order_date), e = years.get(y) || { need: 0, max: 0 }; if (!o.number) e.need++; years.set(y, e); }
    for (const o of add) { const m = o.number?.match(/^([A-Z0-9]+)-(\d{4})-(\d{1,8})$/); if (m && m[1] === prefix) { const e = years.get(+m[2]) || { need: 0, max: 0 }; e.max = Math.max(e.max, +m[3]); years.set(+m[2], e); } }
    for (const [y, e] of years) {
      const r = await c.one(`INSERT INTO counters (name, year, value) VALUES ('order',$1,$2::int+$3::int) ON CONFLICT (name, year) DO UPDATE SET value = GREATEST(counters.value,$2::int)+$3::int RETURNING value`, [y, e.max, e.need]);
      let n = r.value - e.need; for (const o of add) if (!o.number && yearOf(o.order_date) === y) o.number = `${prefix}-${y}-${String(++n).padStart(4, '0')}`;
    }
    const cols = 'number text, site_id int, client_id int, order_date date, due_date date, priority text, service_type text, material text, format text, quantity numeric, unit_price bigint, tva_rate numeric, status text', names = cols.replace(/ (text|int|date|numeric|bigint)/g, '');
    const ids = new Map((await c.q(`INSERT INTO orders (${names},created_by) SELECT ${names},$2::int FROM jsonb_to_recordset($1::jsonb) AS x(${cols}) RETURNING id, number`, [JSON.stringify(add), user.id])).map((x) => [x.number, x.id]));
    const pay = add.filter((o) => o.paid > 0).map((o) => ({ site_id: o.site_id, client_id: o.client_id, order_id: ids.get(o.number), amount: o.paid, method: o.method, paid_at: o.order_date }));
    if (pay.length) await c.q(`INSERT INTO payments (site_id,client_id,order_id,amount,method,paid_at,note,created_by) SELECT site_id,client_id,order_id,amount,method,paid_at,'Import Excel',$2::int FROM jsonb_to_recordset($1::jsonb) AS x(site_id int, client_id int, order_id int, amount bigint, method text, paid_at date)`, [JSON.stringify(pay), user.id]);
  },
};

class DryRun extends Error {}

export default route({
  'GET export': async ({ user, query, res }) => {
    need(user, 'excel.export');
    const type = z.enum([...Object.keys(SHEETS), 'complet']).parse(query.type), sites = siteScope(user, query.site);
    const day = (v) => (v ? isoDate.parse(v) : null), f = { sites, from: day(query.from), to: day(query.to), cancelled: type === 'commandes' };
    let sheets;
    if (type === 'complet') {
      const by = {}; for (const k of ['commandes', 'factures', 'paiements', 'stock', 'clients']) by[k] = await SHEETS[k](f);
      const names = (await q('SELECT id, name FROM sites ORDER BY id')).filter((s) => !sites || sites.includes(s.id)).map((s) => s.name);
      sheets = [summarySheet(by, names), ...Object.values(by)];
    } else sheets = [await SHEETS[type](f)];
    await audit(null, user, 'export', 'excel', type, { from: f.from, to: f.to, site: query.site || null });
    sendXlsx(res, `emanprod-${type}-${todayISO()}.xlsx`, sheets);
  },
  'GET model': async ({ user, query, res }) => {
    need(user, 'excel.import');
    const type = typeIn.parse(query.type);
    sendXlsx(res, `modele-${type}.xlsx`, templateSheets(type, (await q('SELECT name FROM sites WHERE active ORDER BY id')).map((s) => s.name)));
  },
  // dry = aperçu : exactement le même traitement, annulé à la fin.
  'POST import': async ({ user, body }) => {
    need(user, 'excel.import');
    const b = z.object({ type: typeIn, dry: z.boolean().default(true), skip_errors: z.boolean().default(false), site_id: z.coerce.number().int().positive().nullable().optional(),
      mapping: z.record(z.string(), z.number().int().min(0).max(200)), first_line: z.number().int().min(1).max(1e6).default(2),
      rows: z.array(z.array(z.union([z.string().max(5000), z.number(), z.boolean(), z.null()])).max(200)).min(1, 'aucune ligne à importer').max(MAX_ROWS, `${MAX_ROWS} lignes maximum par import`) }).parse(body);
    const fields = TYPES[b.type].fields;
    for (const k of Object.keys(b.mapping)) if (!(k in fields)) throw bad('Colonne inconnue.');
    for (const [k, [label, required]] of Object.entries(fields)) if (required && !(k in b.mapping)) throw bad(`Colonne obligatoire non trouvée : ${label}. Indiquez-la dans « Colonnes du fichier ».`);
    if (b.site_id && user.site_id && b.site_id !== user.site_id) throw forbidden("Vous n'avez accès qu'à votre site.");
    const rows = b.rows.map((r, i) => ({ _line: b.first_line + i, ...Object.fromEntries(Object.entries(b.mapping).map(([k, j]) => [k, r[j] ?? null])) }))
      .filter((r) => Object.entries(r).some(([k, v]) => k !== '_line' && v !== null && String(v).trim() !== ''));
    const lines = [], totals = { ttc: 0, paid: 0, clients: 0 };
    const isTotal = (r) => { const cells = Object.entries(r).filter(([k, v]) => k !== '_line' && v !== null && String(v).trim() !== '').map(([, v]) => v); const words = cells.filter((v) => typeof v !== 'number'); return words.length === 1 && /^(sous )?total( general)?$|^totaux$/.test(norm(words[0])); };
    const out = (r, fn) => { if (isTotal(r)) return lines.push({ line: r._line, action: 'identique', label: 'TOTAL', detail: 'Ligne de total ignorée' }); try { const [action, label, detail] = fn(); lines.push({ line: r._line, action, label, detail: detail || '' }); } catch (e) { if (!(e instanceof CellError)) throw e; lines.push({ line: r._line, action: 'erreur', label: String(r.name ?? r.client ?? r.ref ?? ''), detail: e.message }); } };
    const result = () => { const n = (a) => lines.filter((l) => l.action === a).length; return { counts: { nouveau: n('nouveau'), maj: n('mise à jour'), identique: n('identique'), erreur: n('erreur') }, totals, lines: [...lines.filter((l) => l.action === 'erreur'), ...lines.filter((l) => l.action !== 'erreur')].slice(0, 300), total: lines.length }; };
    try {
      const saved = await tx(async (c) => {
        await c.q(`SELECT pg_advisory_xact_lock(770001)`); // un seul import à la fois
        const sites = await c.q('SELECT id, code, name FROM sites WHERE active ORDER BY id'), def = user.site_id || b.site_id || null;
        if (def && !sites.some((s) => s.id === def)) throw bad('Site introuvable.');
        await importers[b.type](c, { rows, user, out, totals, defaultSite: def, site: siteFinder(sites, user, def) });
        const r = result();
        if (b.dry) throw new DryRun();
        if (r.counts.erreur && !b.skip_errors) throw bad(`${r.counts.erreur} ligne(s) en erreur : corrigez le fichier ou importez seulement les lignes valides.`);
        await audit(c, user, 'import', 'excel', b.type, r.counts);
        return { done: true, ...r };
      });
      if (saved.total > 200) await q('ANALYZE clients, orders, payments, stock_items, stock_moves').catch(() => {}); // gros import : statistiques à jour tout de suite
      return saved;
    } catch (e) { if (e instanceof DryRun) return { done: false, ...result() }; throw e; }
  },
}, { auth: requireUser, maxBody: 4_200_000 });
