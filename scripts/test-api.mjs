// Tests de bout en bout de l'API sur une vraie base PostgreSQL (base dédiée aux tests, vidée au départ).
// Usage : npm test (base intégrée jetable) ou DATABASE_URL=postgresql://…/gestion_test npm test
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import url from 'node:url';
import assert from 'node:assert/strict';
import { getPool, closePool } from '../api/_lib/db.js';


process.env.COOKIE_INSECURE = '1';
if (!process.env.DATABASE_URL) { process.env.EP_DATA_DIR ||= fs.mkdtempSync(path.join(os.tmpdir(), 'gestion-test-')); }
else if (!/test/.test(process.env.DATABASE_URL)) { console.error('Refus : la base de test doit contenir « test » dans son nom.'); process.exit(1); }
const SETUP = process.env.SETUP_CODE = 'code-installation-1234';

// Base propre
if (!process.env.DATABASE_URL) await (await import('./local-db.mjs')).openLocal();
const pool = getPool();
await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
for (const f of fs.readdirSync('db/migrations').sort()) await pool.query(fs.readFileSync(path.join('db/migrations', f), 'utf8'));

const handlers = {};
for (const f of fs.readdirSync('api').filter((f) => f.endsWith('.js'))) handlers[f.slice(0, -3)] = (await import(url.pathToFileURL(path.resolve('api', f)))).default;
const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x'); const m = u.pathname.match(/^\/api\/([a-z]+)$/);
  req.query = Object.fromEntries(u.searchParams.entries()); handlers[m[1]](req, res);
});
await new Promise((r) => server.listen(0, r));
const BASE = `http://127.0.0.1:${server.address().port}`;

function agent() {
  let cookie = '';
  async function call(method, ep, a, body, opts = {}) {
    const headers = { 'content-type': 'application/json', ...(opts.headers || {}) };
    if (method !== 'GET' && !opts.noCsrf) headers['x-ep'] = '1';
    if (cookie) headers.cookie = cookie;
    const qs = new URLSearchParams({ a, ...(opts.query || {}) });
    const r = await fetch(`${BASE}/api/${ep}?${qs}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
    const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0].endsWith('=') ? '' : sc.split(';')[0];
    const ct = r.headers.get('content-type') || '';
    const data = ct.includes('json') ? await r.json() : Buffer.from(await r.arrayBuffer());
    return { status: r.status, data, headers: r.headers };
  }
  return { get: (ep, a, query) => call('GET', ep, a, null, { query }), post: (ep, a, body, opts) => call('POST', ep, a, body, opts), get cookie() { return cookie; } };
}
let passed = 0;
async function t(name, fn) { try { await fn(); passed++; console.log('  ✓', name); } catch (e) { console.error('  ✗', name, '\n   ', e.message); process.exitCode = 1; } }
const ok = (r, s = 200) => { assert.equal(r.status, s, JSON.stringify(r.data).slice(0, 300)); return r.data; };

const G = agent();
let siege, annexe, clientA, clientB, order1, inv1, quote1, item1, atelierPw, atelierId;

console.log('Installation & connexion');
await t('base vide → installation demandée', async () => { const d = ok(await G.get('auth', 'me')); assert.equal(d.user, null); assert.equal(d.needsSetup, true); });
await t('mauvais code d’installation refusé', async () => { ok(await G.post('auth', 'setup', { code: 'mauvais-code-xx', name: 'Gérant', email: 'gerant@emanprod.tg', password: 'MotDePasse123' }), 403); });
await t('mot de passe faible refusé', async () => { ok(await G.post('auth', 'setup', { code: SETUP, name: 'Gérant', email: 'gerant@emanprod.tg', password: 'court' }), 400); });
await t('installation → gérant connecté', async () => {
  ok(await G.post('auth', 'setup', { code: SETUP, name: 'Emmanuel Gérant', email: 'gerant@emanprod.tg', password: 'MotDePasse123' }));
  const d = ok(await G.get('auth', 'me')); assert.equal(d.user.role, 'gerant'); assert.equal(d.sites.length, 2);
  siege = d.sites.find((s) => s.code === 'siege').id; annexe = d.sites.find((s) => s.code === 'annexe').id;
  assert.ok(!G.cookie.includes('Secure') ); // cookie lu côté test
});
await t('deuxième installation impossible', async () => { ok(await agent().post('auth', 'setup', { code: SETUP, name: 'Pirate', email: 'x@y.tg', password: 'MotDePasse123' }), 409); });
await t('écriture sans en-tête anti-CSRF refusée', async () => { ok(await G.post('clients', 'create', { name: 'Test' }, { noCsrf: true }), 403); });
await t('écriture depuis une autre origine refusée', async () => { ok(await G.post('clients', 'create', { name: 'Test' }, { headers: { origin: 'https://pirate.example' } }), 403); });
await t('sans session → 401', async () => { ok(await agent().get('clients', 'list'), 401); });

console.log('Clients');
await t('création de clients + validation', async () => {
  ok(await G.post('clients', 'create', { name: 'X', email: 'pas-un-email' }), 400);
  clientA = ok(await G.post('clients', 'create', { name: 'Lomé Events', contact_name: 'Kodjo Mensah', phone: '+228 92 12 60 33', email: 'kodjo@lomeevents.tg', payment_terms_days: 30 })).id;
  clientB = ok(await G.post('clients', 'create', { name: 'Boutique Assivito', kind: 'particulier' })).id;
  const l = ok(await G.get('clients', 'list', { q: 'lomé' })); assert.equal(l.total, 1); assert.equal(l.items[0].name, 'Lomé Events');
});
await t('note client', async () => { ok(await G.post('clients', 'note', { id: clientA, body: 'Préfère le couché 170g.' })); const d = ok(await G.get('clients', 'get', { id: clientA })); assert.equal(d.notes.length, 1); });

console.log('Commandes');
await t('commande + acompte : totaux exacts', async () => {
  const r = ok(await G.post('orders', 'create', { site_id: siege, client_id: clientA, order_date: '2026-10-16', due_date: '2026-10-18', priority: 'urgente', service_type: 'Bâches publicitaires',
    material: 'Bâche PVC 440g', format: '3 × 2 m', quantity: 12, unit_price: 20000, finishing: 'Œillets tous les 50 cm', workshop_notes: 'Vérifier les œillets', status: 'en_attente',
    deposit: { amount: 100000, method: 'virement' } }));
  order1 = r.id; assert.equal(r.number, 'CMD-2026-0001');
  const d = ok(await G.get('orders', 'get', { id: order1 }));
  assert.equal(d.order.subtotal_ht, 240000); assert.equal(d.order.tva_amount, 43200); assert.equal(d.order.total_ttc, 283200);
  assert.equal(d.order.paid, 100000); assert.equal(d.order.remaining, 183200); assert.equal(d.payments.length, 1);
});
await t('acompte supérieur au total refusé', async () => {
  ok(await G.post('orders', 'create', { site_id: siege, client_id: clientB, order_date: '2026-10-16', service_type: 'Flyers', quantity: 1, unit_price: 1000, deposit: { amount: 5000, method: 'especes' } }), 400);
});
await t('brouillon sans numéro, numéroté à la validation', async () => {
  const r = ok(await G.post('orders', 'create', { site_id: annexe, client_id: clientB, order_date: '2026-10-17', service_type: 'Impression DTF', format: 'A3', quantity: 10, unit_price: 600, status: 'brouillon' }));
  assert.equal(r.number, null);
  const s = ok(await G.post('orders', 'status', { id: r.id, status: 'en_attente' })); assert.equal(s.number, 'CMD-2026-0002');
});
await t('transition de statut interdite → 409', async () => { ok(await G.post('orders', 'status', { id: order1, status: 'livree' }), 409); });
await t('numérotation sans doublon (20 créations simultanées)', async () => {
  const rs = await Promise.all(Array.from({ length: 20 }, () => G.post('orders', 'create', { site_id: annexe, client_id: clientB, order_date: '2026-11-02', service_type: 'Flyers A5', quantity: 100, unit_price: 50 })));
  const nums = rs.map((r) => ok(r).number); assert.equal(new Set(nums).size, 20);
});
await t('liste & compteurs par statut', async () => { const l = ok(await G.get('orders', 'list', { status: 'actives' })); assert.ok(l.counts.en_attente >= 22); assert.equal(l.items[0].priority, 'urgente'); });

console.log('Factures & paiements');
await t('facture depuis la commande, acompte déduit à l’émission', async () => {
  inv1 = ok(await G.post('docs', 'from_order', { order_id: order1 })).id;
  const again = ok(await G.post('docs', 'from_order', { order_id: order1 })); assert.equal(again.id, inv1); assert.equal(again.existing, true);
  const i = ok(await G.post('docs', 'issue', { id: inv1 })); assert.equal(i.number, 'FAC-2026-0001');
  const d = ok(await G.get('docs', 'get', { id: inv1 }));
  assert.equal(d.doc.total_ttc, 283200); assert.equal(d.balance.paid, 100000); assert.equal(d.balance.due, 183200);
  const exp = new Date(d.doc.issue_date + 'T00:00:00Z'); exp.setUTCDate(exp.getUTCDate() + 30);
  assert.equal(d.doc.due_date, exp.toISOString().slice(0, 10)); // conditions client : 30 jours
});
await t('facture émise non modifiable', async () => {
  ok(await G.post('docs', 'save', { id: inv1, kind: 'facture', site_id: siege, client_id: clientA, issue_date: '2026-10-16', tva_rate: 18, lines: [{ designation: 'x', quantity: 1, unit_price: 1 }] }), 409);
});
await t('commande facturée : prix verrouillé', async () => {
  const d = ok(await G.get('orders', 'get', { id: order1 })).order;
  ok(await G.post('orders', 'update', { ...d, id: order1, unit_price: 1 }), 409);
});
await t('paiement partiel → « partielle » ; trop-perçu refusé ; solde → « payée »', async () => {
  ok(await G.post('payments', 'add', { invoice_id: inv1, amount: 50000, method: 'mobile_money', paid_at: '2026-10-20' }));
  let d = ok(await G.get('docs', 'get', { id: inv1 })); assert.equal(d.balance.due, 133200); assert.ok(['partielle', 'en_retard'].includes(d.balance.pay_status));
  ok(await G.post('payments', 'add', { invoice_id: inv1, amount: 133201, method: 'especes' }), 400);
  ok(await G.post('payments', 'add', { invoice_id: inv1, amount: 133200, method: 'especes' }));
  d = ok(await G.get('docs', 'get', { id: inv1 })); assert.equal(d.balance.due, 0); assert.equal(d.balance.pay_status, 'payee');
  const o = ok(await G.get('orders', 'get', { id: order1 })); assert.equal(o.order.remaining, 0);
});
await t('facture payée non annulable', async () => { ok(await G.post('docs', 'cancel', { id: inv1 }), 409); });
await t('commande payée non annulable', async () => { ok(await G.post('orders', 'status', { id: order1, status: 'annulee' }), 409); });
await t('PDF de la facture', async () => {
  const r = await G.get('docs', 'pdf', { id: inv1 }); assert.equal(r.status, 200); assert.equal(r.data.subarray(0, 4).toString(), '%PDF');
  fs.writeFileSync('/tmp/facture-test.pdf', r.data);
});

console.log('Devis');
await t('devis multi-lignes → émis → commande → facture', async () => {
  quote1 = ok(await G.post('docs', 'save', { kind: 'devis', site_id: siege, client_id: clientA, issue_date: '2026-10-20', tva_rate: 18,
    lines: [{ designation: 'Roll-up 85×200', quantity: 4, unit_price: 45000 }, { designation: 'Cartes de visite (1 000 ex.)', quantity: 1, unit_price: 45000 }] })).id;
  const g = ok(await G.get('docs', 'get', { id: quote1 })); assert.equal(g.doc.subtotal_ht, 225000); assert.equal(g.doc.total_ttc, 265500);
  assert.equal(ok(await G.post('docs', 'issue', { id: quote1 })).number, 'DEV-2026-0001');
  const o = ok(await G.post('docs', 'quote_to_order', { id: quote1 })); assert.match(o.number, /^CMD-2026-/);
  const od = ok(await G.get('orders', 'get', { id: o.id })); assert.equal(od.order.total_ttc, 265500);
  const f = ok(await G.post('docs', 'quote_to_invoice', { id: quote1 }));
  const fd = ok(await G.get('docs', 'get', { id: f.id })); assert.equal(fd.lines.length, 2); assert.equal(fd.doc.total_ttc, 265500); assert.equal(fd.doc.status, 'brouillon');
  ok(await G.post('docs', 'cancel', { id: f.id })); // brouillon supprimé
  ok(await G.get('docs', 'get', { id: f.id }), 404);
});

console.log('Solidité : accès simultanés et garde-fous de la base');
const neworder = async (x = {}) => ok(await G.post('orders', 'create', { site_id: siege, client_id: clientA, order_date: '2026-12-01', service_type: 'Affiches', quantity: 1, unit_price: 10000, tva_rate: 0, ...x })).id;
const dbFails = (sql) => assert.rejects(getPool().query(sql), (e) => e.code === 'EP001' || e.code === '23514' || e.code === '23505');
await t('10 clics simultanés sur « Créer la facture » → une seule facture', async () => {
  const id = await neworder();
  const ids = (await Promise.all(Array.from({ length: 10 }, () => G.post('docs', 'from_order', { order_id: id })))).map((r) => ok(r).id);
  assert.equal(new Set(ids).size, 1);
});
await t('émissions simultanées → un seul numéro', async () => {
  const id = await neworder(); const f = ok(await G.post('docs', 'from_order', { order_id: id })).id;
  const rs = await Promise.all(Array.from({ length: 6 }, () => G.post('docs', 'issue', { id: f }))); assert.equal(rs.filter((r) => r.status === 200).length, 1);
});
await t('encaissements simultanés (facture et commande) → jamais plus que le total', async () => {
  const id = await neworder(); const f = ok(await G.post('docs', 'from_order', { order_id: id })).id; ok(await G.post('docs', 'issue', { id: f }));
  const rs = await Promise.all(Array.from({ length: 8 }, (_, i) => G.post('payments', 'add', { ...(i % 2 ? { invoice_id: f } : { order_id: id }), amount: 6000, method: 'especes', paid_at: '2026-12-01' })));
  assert.equal(rs.filter((r) => r.status === 200).length, 1); assert.equal(ok(await G.get('docs', 'get', { id: f })).balance.due, 4000);
});
await t('sorties de stock simultanées → jamais en négatif', async () => {
  const it = ok(await G.post('stock', 'create', { site_id: siege, ref: 'CONC-1', name: 'Test simultané', category: 'autre', initial_quantity: 5 })).id;
  const rs = await Promise.all(Array.from({ length: 8 }, () => G.post('stock', 'move', { item_id: it, kind: 'sortie', quantity: 2 })));
  assert.equal(rs.filter((r) => r.status === 200).length, 2); assert.equal(ok(await G.get('stock', 'get', { id: it })).item.quantity, 1);
  ok(await G.post('stock', 'archive', { id: it }));
});
await t('devis facturé puis commandé → pas de double facturation', async () => {
  const d = ok(await G.post('docs', 'save', { kind: 'devis', site_id: siege, client_id: clientA, issue_date: '2026-12-01', tva_rate: 0, lines: [{ designation: 'Bâche', quantity: 1, unit_price: 8000 }] })).id;
  ok(await G.post('docs', 'issue', { id: d }));
  const f1 = ok(await G.post('docs', 'quote_to_invoice', { id: d })).id;
  const o = ok(await G.post('docs', 'quote_to_order', { id: d })).id;
  assert.equal(ok(await G.post('docs', 'quote_to_order', { id: d })).id, o);
  assert.equal(ok(await G.post('docs', 'from_order', { order_id: o })).id, f1);
  assert.equal(ok(await G.post('docs', 'quote_to_invoice', { id: d })).id, f1);
  ok(await G.post('docs', 'cancel', { id: f1 }));
});
await t('modification de commande sous le montant déjà payé refusée', async () => {
  const id = await neworder({ deposit: { amount: 9000, method: 'especes' } }); const o = ok(await G.get('orders', 'get', { id })).order;
  ok(await G.post('orders', 'update', { ...o, unit_price: 5000 }), 409); ok(await G.post('orders', 'update', { ...o, unit_price: 12000 }));
});
await t('la base elle-même refuse de modifier ou supprimer facture, paiement, journal', async () => {
  await dbFails(`UPDATE docs SET total_ttc = 1 WHERE id = ${inv1}`); await dbFails(`DELETE FROM docs WHERE id = ${inv1}`);
  await dbFails(`UPDATE doc_lines SET unit_price = 1 WHERE doc_id = ${inv1}`); await dbFails(`DELETE FROM payments WHERE invoice_id = ${inv1}`);
  await dbFails(`UPDATE payments SET amount = 1 WHERE invoice_id = ${inv1}`); await dbFails('DELETE FROM audit_log');
});
await t('identifiants et dates absurdes → erreur claire, jamais 500', async () => {
  for (const id of ['abc', '-1', '99999999999', '1;DROP']) { ok(await G.get('orders', 'get', { id }), 404); ok(await G.get('docs', 'get', { id }), 404); ok(await G.get('clients', 'get', { id }), 404); }
  ok(await G.post('orders', 'create', { site_id: siege, client_id: clientA, order_date: '2026-02-31', service_type: 'Affiches', quantity: 1, unit_price: 1 }), 400);
  ok(await G.get('payments', 'list', { from: 'hier' }), 400);
});
await t('état du service', async () => { assert.equal(ok(await agent().get('health', '')).ok, true); });

console.log('Stock');
await t('article sous le seuil = alerte', async () => {
  item1 = ok(await G.post('stock', 'create', { site_id: siege, ref: 'MAT-001', name: 'Papier couché brillant 300g (SRA3)', category: 'papiers', unit: 'feuilles', alert_threshold: 1000, unit_cost: 100, initial_quantity: 450 })).id;
  const l = ok(await G.get('stock', 'list')); assert.equal(l.kpi.low, 1); assert.equal(l.items[0].status, 'bas'); assert.equal(l.kpi.value, 45000);
});
await t('sortie supérieure au stock refusée', async () => { ok(await G.post('stock', 'move', { item_id: item1, kind: 'sortie', quantity: 451 }), 409); });
await t('entrée : coût moyen pondéré + date de réappro', async () => {
  const r = ok(await G.post('stock', 'move', { item_id: item1, kind: 'entree', quantity: 1550, unit_cost: 120, reason: 'Achat fournisseur' })); assert.equal(r.balance, 2000);
  const g = ok(await G.get('stock', 'get', { id: item1 })); assert.equal(g.item.unit_cost, 116); assert.equal(g.item.status, 'normal'); assert.equal(g.moves.length, 2);
});
await t('sortie liée à une commande d’un autre site refusée', async () => {
  const other = ok(await G.get('orders', 'list', { site: annexe })).items[0].id;
  ok(await G.post('stock', 'move', { item_id: item1, kind: 'sortie', quantity: 10, order_id: other }), 400);
  ok(await G.post('stock', 'move', { item_id: item1, kind: 'sortie', quantity: 24, order_id: order1, reason: 'CMD-2026-0001' }));
});
await t('ajustement sans motif refusé, avec motif accepté', async () => {
  ok(await G.post('stock', 'move', { item_id: item1, kind: 'ajustement', quantity: 1970 }), 400);
  assert.equal(ok(await G.post('stock', 'move', { item_id: item1, kind: 'ajustement', quantity: 1970, reason: 'Inventaire' })).balance, 1970);
});

console.log('Utilisateurs, rôles et sites');
let A;
await t('création d’un chef d’atelier rattaché à l’annexe', async () => {
  const r = ok(await G.post('settings', 'user_create', { name: 'Komlan Agbeko', email: 'atelier@emanprod.tg', role: 'atelier', site_id: annexe }));
  atelierId = r.id; atelierPw = r.temp_password; assert.ok(atelierPw.length >= 14);
  A = agent(); ok(await A.post('auth', 'login', { email: 'ATELIER@emanprod.tg', password: atelierPw }));
  const me = ok(await A.get('auth', 'me')); assert.equal(me.user.must_change_password, true); assert.equal(me.sites.length, 1);
  ok(await A.get('orders', 'list'), 403); // aucune donnée avant d'avoir remplacé le mot de passe provisoire
  ok(await A.post('auth', 'password', { current: atelierPw, next: 'MotAtelier2026' })); atelierPw = 'MotAtelier2026';
  ok(await A.get('orders', 'list'));
});
await t('atelier : ne voit que son site, sans montants', async () => {
  const l = ok(await A.get('orders', 'list')); assert.ok(l.items.every((o) => o.site_id === annexe)); assert.ok(l.items.every((o) => o.total_ttc === undefined));
  ok(await A.get('orders', 'get', { id: order1 }), 404);
  ok(await A.get('orders', 'list', { site: siege }), 403);
  const d = ok(await A.get('dashboard', 'summary')); assert.equal(d.revenue, undefined);
});
await t('atelier : pas de factures, paiements ni réglages', async () => {
  ok(await A.get('docs', 'list'), 403); ok(await A.post('docs', 'from_order', { order_id: order1 }), 403);
  ok(await A.post('payments', 'add', { order_id: order1, amount: 1, method: 'especes' }), 403);
  ok(await A.get('settings', 'all'), 403);
});
await t('atelier : passe une commande de son site en production', async () => {
  const id = ok(await A.get('orders', 'list')).items.find((o) => o.status === 'en_attente').id;
  ok(await A.post('orders', 'status', { id, status: 'en_cours' })); ok(await A.post('orders', 'status', { id, status: 'annulee' }), 403);
});
await t('changement de rôle → sessions fermées', async () => {
  ok(await G.post('settings', 'user_update', { id: atelierId, name: 'Komlan Agbeko', role: 'accueil', site_id: annexe, active: true }));
  ok(await A.get('auth', 'me')).user === null || assert.fail('session encore ouverte');
});
await t('dernier gérant non rétrogradable', async () => {
  const me = ok(await G.get('auth', 'me')).user;
  ok(await G.post('settings', 'user_update', { id: me.id, name: me.name, role: 'facturation', active: true }), 409);
});
await t('annulation de paiement réservée au gérant', async () => {
  const B = agent(); ok(await B.post('auth', 'login', { email: 'atelier@emanprod.tg', password: atelierPw }));
  const pid = ok(await G.get('docs', 'get', { id: inv1 })).payments[0].id;
  ok(await B.post('payments', 'cancel', { id: pid, reason: 'erreur' }), 403);
  ok(await G.post('payments', 'cancel', { id: pid, reason: 'Saisie en double' }));
  const d = ok(await G.get('docs', 'get', { id: inv1 })); assert.ok(d.balance.due > 0);
});
await t('changement de mot de passe : autres sessions fermées', async () => {
  const B = agent(); ok(await B.post('auth', 'login', { email: 'gerant@emanprod.tg', password: 'MotDePasse123' }));
  ok(await G.post('auth', 'password', { current: 'MotDePasse123', next: 'NouveauMotDePasse456' }));
  assert.equal(ok(await B.get('auth', 'me')).user, null);
  assert.equal(ok(await G.get('auth', 'me')).user.role, 'gerant');
});
await t('limite de tentatives de connexion', async () => {
  const X = agent(); let last;
  for (let i = 0; i < 9; i++) last = await X.post('auth', 'login', { email: 'gerant@emanprod.tg', password: 'faux-mot-de-passe-1' });
  assert.equal(last.status, 429);
});

console.log('Tableau de bord & recherche');
await t('indicateurs cohérents', async () => {
  const d = ok(await G.get('dashboard', 'summary'));
  assert.ok(d.orders.active >= 1); assert.equal(d.stock.low_count, 0); assert.equal(d.recent.length, 6);
  assert.ok(Array.isArray(d.monthly) && d.monthly.length >= 1);
  const s = ok(await G.get('dashboard', 'search', { q: 'lomé' })); assert.equal(s.clients.length, 1); assert.ok(s.docs.length >= 1);
});
await t('liste factures : indicateurs du mois', async () => { const l = ok(await G.get('docs', 'list', { kind: 'facture' })); assert.ok(l.kpi.to_collect > 0); assert.equal(l.kpi.n_devis, 2); });

console.log('Excel');
const { default: readXlsx } = await import('read-excel-file/universal-single-thread');
const { guessMapping, findHeader, parseNumber } = await import('../shared/fields.js');
const open = async (buf) => (await readXlsx(new Blob([buf]))).map((s) => ({ name: s.sheet, rows: s.data.map((r) => r.map((v) => (v instanceof Date ? v.toISOString().slice(0, 10) : v ?? null))) }));
const imp = (type, table, o = {}) => { const h = findHeader(type, table); return G.post('excel', 'import', { type, dry: false, site_id: siege, mapping: guessMapping(type, table[h]), first_line: h + 2, rows: table.slice(h + 1), ...o }); };
await t('nombres français et titres courants reconnus', async () => {
  assert.equal(parseNumber('1 500 FCFA', true), 1500); assert.equal(parseNumber('1.500', true), 1500); assert.equal(parseNumber('2,5'), 2.5); assert.ok(Number.isNaN(parseNumber('douze')));
  assert.deepEqual(guessMapping('stock', ['Réf', 'Article', 'Qté', 'PU']), { ref: 0, name: 1, quantity: 2, unit_cost: 3 });
  assert.equal(findHeader('clients', [['E-MAN PROD'], [null], ['Nom', 'Tél']]), 2);
});
await t('import clients : aperçu sans écriture, puis ajout et mise à jour sans doublon', async () => {
  const before = ok(await G.get('clients', 'list')).total;
  const tab = [['Liste des clients'], ['Nom du client', 'Téléphone', 'E-mail'], ['Garage Espoir', '90 11 22 33', ''], ['Salon Belle Vie', '91 00 00 00', 'pas-un-mail'], ['=1+1 & <b>', '', ''], ['TOTAL', null, 3]];
  const dry = ok(await imp('clients', tab, { dry: true })); assert.deepEqual(dry.counts, { nouveau: 2, maj: 0, identique: 1, erreur: 1 }); assert.equal(dry.lines[0].line, 4);
  assert.equal(ok(await G.get('clients', 'list')).total, before);
  ok(await imp('clients', tab), 400); assert.equal(ok(await G.get('clients', 'list')).total, before); // une erreur bloque tout
  ok(await imp('clients', tab, { skip_errors: true })); assert.equal(ok(await G.get('clients', 'list')).total, before + 2);
  const again = ok(await imp('clients', [['Client', 'Téléphone', 'Adresse'], ['GARAGE ESPOIR', '', 'Adidogomé'], ['Total Energies', '22 20 00 00', '']]));
  assert.deepEqual(again.counts, { nouveau: 1, maj: 1, identique: 0, erreur: 0 });
  const g = ok(await G.get('clients', 'list', { q: 'garage espoir' })).items; assert.equal(g.length, 1); assert.equal(g[0].phone, '90 11 22 33'); // cellule vide : rien n'est effacé
});
await t('import stock : quantité comptée inscrite dans l’historique', async () => {
  ok(await imp('stock', [['Référence', 'Désignation', 'Catégorie', 'Unité', 'Quantité', 'Seuil', 'Coût unitaire', 'Site'], ['XL-1', 'Bâche 440g', 'Bâches', 'm²', '120,5', 20, '1 200', 'Annexe'], ['XL-2', 'Encre cyan', 'Encre', 'litres', 3, 5, 9000, '']]));
  const it = ok(await G.get('stock', 'list', { q: 'XL-1' })).items[0]; assert.equal(it.quantity, 120.5); assert.equal(it.site_id, annexe); assert.equal(it.unit_cost, 1200); assert.equal(it.category, 'baches_vinyles');
  const r = ok(await imp('stock', [['Réf', 'Article', 'Stock', 'Site'], ['XL-1', 'Bâche 440g', 100, 'Agbavi'], ['XL-2', 'Encre cyan', 3, 'Siège']])); assert.equal(r.counts.maj, 1); assert.equal(r.counts.identique, 1);
  const m = ok(await G.get('stock', 'get', { id: it.id })).moves; assert.equal(m.length, 2); assert.equal(m[0].quantity, -20.5); assert.equal(m[0].balance, 100);
});
await t('import commandes : clients créés, paiements, numéros, pas de doublon au 2e import', async () => {
  const tab = [['N°', 'Client', 'Date', 'Prestation', 'Qté', 'PU', 'TVA', 'Avance', 'Mode', 'Statut'], ['CMD-2026-0900', 'Client Importé', '15/11/2026', 'Bâche', 2, '10 000', 18, 5000, 'Flooz', 'Livrée'], ['', 'Client Importé', '2026-11-16', 'Flyers', 1000, 50, 0, 0, '', '']];
  const r = ok(await imp('commandes', tab)); assert.equal(r.counts.nouveau, 2); assert.equal(r.totals.clients, 1); assert.equal(r.totals.ttc, 73600); assert.equal(r.totals.paid, 5000);
  const l = ok(await G.get('orders', 'list', { q: 'Client Importé' })).items; assert.deepEqual(l.map((o) => o.number).sort(), ['CMD-2026-0900', 'CMD-2026-0901']); assert.equal(l.find((o) => o.number === 'CMD-2026-0900').paid, 5000);
  assert.equal(ok(await imp('commandes', tab)).counts.identique, 2);
  assert.equal(ok(await G.post('orders', 'create', { site_id: siege, client_id: clientA, order_date: '2026-11-20', service_type: 'Affiches', quantity: 1, unit_price: 100, tva_rate: 0 })).number, 'CMD-2026-0902');
  const bad = ok(await imp('commandes', [['Client', 'Date', 'Prestation', 'Quantité', 'Prix unitaire', 'Payé', 'TVA %'], ['X Test', '31/02/2026', 'Bâche', 1, 100, 0, 0], ['X Test', '01/02/2026', 'Bâche', 1, 100, 500, 0], ['X Test', '01/02/2026', 'Bâche', 'deux', 100, 0, 0]], { dry: true })); assert.equal(bad.counts.erreur, 3);
});
await t('export complet : relu avec formules et totaux justes, puis réimporté sans rien changer', async () => {
  const r = await G.get('excel', 'export', { type: 'complet' }); assert.equal(r.status, 200); assert.match(r.headers.get('content-disposition'), /emanprod-complet-.*\.xlsx/);
  fs.writeFileSync(path.join(os.tmpdir(), 'export-complet.xlsx'), r.data);
  const s = await open(r.data); assert.deepEqual(s.map((x) => x.name), ['Résumé', 'Commandes', 'Factures', 'Paiements', 'Stock', 'Clients']);
  const cash = s[3].rows; assert.equal(cash.at(-1)[6], cash.slice(1, -1).reduce((a, x) => a + x[6], 0));
  for (const [type, i] of [['clients', 5], ['stock', 4], ['commandes', 1]]) { const c = ok(await imp(type, s[i].rows, { dry: true })).counts; assert.equal(c.erreur + c.nouveau + c.maj, 0, type + JSON.stringify(c)); }
  for (const type of ['clients', 'stock', 'commandes']) { const m = await G.get('excel', 'model', { type }); assert.equal(m.status, 200); fs.writeFileSync(path.join(os.tmpdir(), `modele-${type}.xlsx`), m.data); }
});
await t('droits : atelier sans Excel ni rapports', async () => {
  const u = ok(await G.post('settings', 'user_create', { name: 'Atelier Deux', email: 'atelier2@emanprod.tg', role: 'atelier', site_id: annexe })), A = agent();
  ok(await A.post('auth', 'login', { email: 'atelier2@emanprod.tg', password: u.temp_password })); ok(await A.post('auth', 'password', { current: u.temp_password, next: 'MotAtelier2026b' })); ok(await A.get('excel', 'export', { type: 'stock' }), 403); ok(await A.post('excel', 'import', { type: 'stock' }), 403); ok(await A.get('reports', 'list'), 403); ok(await agent().get('excel', 'export', { type: 'clients' }), 401); });

console.log('Rapport du vendredi 20h');
const R = await import('../api/_lib/report.js');
await t('calcul du dernier vendredi 20h', async () => {
  const d = (s) => R.lastDue(new Date(s));
  assert.equal(d('2026-12-25T19:59:59Z'), '2026-12-18'); assert.equal(d('2026-12-25T20:00:00Z'), '2026-12-25'); assert.equal(d('2026-12-26T08:00:00Z'), '2026-12-25'); assert.equal(d('2026-12-31T23:00:00Z'), '2026-12-25'); assert.equal(d('2027-01-01T20:01:00Z'), '2027-01-01');
});
await t('créé une seule fois, même demandé 5 fois en même temps, et pas avant la mise en service', async () => {
  R.resetEnsured(); assert.equal(await R.ensureWeekly(new Date('2020-01-04T10:00:00Z')), null);
  const next = R.currentFriday(), at = new Date(next + 'T20:00:30Z');
  const ids = await Promise.all(Array.from({ length: 5 }, () => R.ensureWeekly(at))); assert.equal(ids.filter(Boolean).length, 1);
  R.resetEnsured(); assert.equal(await R.ensureWeekly(at), null); R.resetEnsured();
  const l = ok(await G.get('reports', 'list')).items; assert.equal(l.length, 1); assert.equal(l[0].period_to, next);
});
await t('chiffres du rapport = base de données, et fichiers PDF et Excel', async () => {
  const { today } = (await getPool().query(`SELECT (now() AT TIME ZONE 'Africa/Lome')::date::text AS today`)).rows[0];
  const c = ok(await G.post('orders', 'create', { site_id: annexe, client_id: clientA, order_date: today, service_type: 'Rapport test', quantity: 1, unit_price: 7000, tva_rate: 0, deposit: { amount: 7000, method: 'especes' } }));
  for (const st of ['en_cours', 'terminee', 'livree']) ok(await G.post('orders', 'status', { id: c.id, status: st }));
  const r = ok(await G.get('reports', 'get', { id: 'en-cours' })).data;
  const sql = async (s) => (await getPool().query(s, [r.from, r.to])).rows[0].v;
  assert.equal(r.total.cash, Number(await sql('SELECT sum(amount) AS v FROM payments WHERE NOT cancelled AND paid_at BETWEEN $1 AND $2')));
  assert.equal(r.total.orders, Number(await sql(`SELECT count(*) AS v FROM orders WHERE status NOT IN ('brouillon','annulee') AND order_date BETWEEN $1 AND $2`)));
  assert.ok(r.total.delivered >= 1); assert.equal(r.days.length, 7); assert.equal(r.total.cash, r.days.reduce((s, d) => s + d.cash, 0)); assert.equal(r.total.cash, r.methods.reduce((s, d) => s + d.amount, 0)); assert.equal(r.total.cash, r.sites.reduce((s, d) => s + d.cash, 0));
  const id = ok(await G.get('reports', 'list')).items[0].id; ok(await G.post('reports', 'refresh', { id }));
  const pdf = await G.get('reports', 'pdf', { id }); assert.equal(pdf.data.subarray(0, 5).toString(), '%PDF-'); fs.writeFileSync(path.join(os.tmpdir(), 'rapport.pdf'), pdf.data);
  const x = await G.get('reports', 'xlsx', { id }); fs.writeFileSync(path.join(os.tmpdir(), 'rapport.xlsx'), x.data); assert.equal((await open(x.data))[0].name, 'Synthèse');
});
await t('tâche planifiée : refusée sans le secret', async () => {
  const call = (h) => fetch(`${BASE}/api/reports?a=cron`, { headers: h }).then((r) => r.status);
  assert.equal(await call({}), 403); assert.equal(await call({ authorization: 'Bearer ' }), 403); process.env.CRON_SECRET = 'secret-de-test-assez-long'; assert.equal(await call({ authorization: 'Bearer faux' }), 403); assert.equal(await call({ authorization: 'Bearer secret-de-test-assez-long' }), 200);
});

console.log('Création de compte');
await t('demande → aucun accès → validation par le gérant → connexion', async () => {
  const N = agent(), body = { name: 'Kossi Nouveau', email: 'kossi@emanprod.tg', phone: '90 00 00 01', site_id: annexe, password: 'MotKossi2026', role: 'gerant', active: true };
  ok(await N.post('auth', 'signup', { ...body, password: 'court' }), 400); ok(await N.post('auth', 'signup', body)); assert.equal(N.cookie, '');
  assert.equal(ok(await N.post('auth', 'login', { email: body.email, password: 'MauvaisMot1' }), 401).error, 'E-mail ou mot de passe incorrect.');
  assert.match(ok(await N.post('auth', 'login', { email: 'KOSSI@emanprod.tg', password: body.password }), 403).error, /validation du gérant/); ok(await N.get('orders', 'list'), 401);
  ok(await N.post('auth', 'signup', { ...body, email: 'Kossi@EmanProd.tg', password: 'AutreMot2026' })); // 2e demande : la première n'est pas écrasée
  ok(await N.post('settings', 'request_approve', { id: 1, role: 'gerant' }), 401);
  assert.equal(ok(await G.get('dashboard', 'summary')).account_requests, 1);
  const r = ok(await G.get('settings', 'all')).requests; assert.equal(r.length, 1); assert.equal(r[0].password_hash, undefined); assert.equal(r[0].site_id, annexe);
  const both = await Promise.all([1, 2].map(() => G.post('settings', 'request_approve', { id: r[0].id, role: 'accueil', site_id: annexe }))); assert.deepEqual(both.map((x) => x.status).sort(), [200, 404]);
  ok(await N.post('auth', 'login', { email: body.email, password: body.password })); const me = ok(await N.get('auth', 'me')); assert.equal(me.user.role, 'accueil'); assert.equal(me.user.site_id, annexe);
  ok(await N.post('settings', 'request_refuse', { id: 1 }), 403);
});
await t('e-mail déjà utilisé : même réponse, rien ne change ; refus ; limite de demandes', async () => {
  const N = agent(); ok(await N.post('auth', 'signup', { name: 'Faux Gérant', email: 'gerant@emanprod.tg', password: 'MotFaux2026x' })); assert.equal(ok(await G.get('settings', 'all')).requests.length, 0);
  ok(await N.post('auth', 'signup', { name: 'Inconnu', email: 'inconnu@x.tg', password: 'MotInconnu2026' })); const id = ok(await G.get('settings', 'all')).requests[0].id;
  ok(await G.post('settings', 'request_refuse', { id })); ok(await N.post('auth', 'login', { email: 'inconnu@x.tg', password: 'MotInconnu2026' }), 401);
  let last; for (let i = 0; i < 10; i++) last = await N.post('auth', 'signup', { name: 'Robot', email: `r${i}@x.tg`, password: 'MotRobot2026' }); assert.equal(last.status, 429);
});
await t('site en ligne pas encore mis à jour : la connexion marche quand même', async () => {
  await getPool().query('ALTER TABLE account_requests RENAME TO tmp_requests');
  const N = agent(); ok(await N.post('auth', 'login', { email: 'kossi@emanprod.tg', password: 'MotKossi2026' })); ok(await G.get('settings', 'all')); ok(await G.get('dashboard', 'summary'));
  ok(await agent().post('auth', 'login', { email: 'personne@x.tg', password: 'MotPersonne1' }), 401);
  await getPool().query('ALTER TABLE tmp_requests RENAME TO account_requests');
});

server.close(); await closePool();
console.log(`\n${passed} tests réussis${process.exitCode ? ' — DES TESTS ONT ÉCHOUÉ' : ''}`);
