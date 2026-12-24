import React, { useMemo, useState } from 'react';
import { Download, Upload, FileSpreadsheet, Check, RotateCcw } from 'lucide-react';
import { api, download, saveBlob, fcfa, num, today } from '../lib.js';
import { useApp, PageHead, Button, Card, ErrorBox, Field, Tabs, Badge, Link } from '../ui.jsx';
import { TYPES, guessMapping, findHeader, parseNumber, norm } from '../../shared/fields.js';

const EXPORTS = [
  ['complet', 'Classeur complet', 'Résumé par site avec formules, commandes, factures, paiements, stock et clients.', true],
  ['commandes', 'Commandes', 'Quantité × prix, TVA, total, payé et reste à payer calculés par Excel.', true],
  ['factures', 'Factures', 'Factures émises, montants réglés et restes dus.', true],
  ['paiements', 'Paiements', 'Tous les encaissements avec le mode et la personne qui a reçu.', true],
  ['stock', 'Stock & matières', 'Quantités, valeur du stock et état (normal, bas, rupture).', false],
  ['clients', 'Clients', 'Coordonnées, total facturé, réglé et solde dû.', false],
];
const ACTIONS = { nouveau: ['Nouveau', 'green'], 'mise à jour': ['Mise à jour', 'blue'], identique: ['Ignoré', 'grey'], erreur: ['Erreur', 'red'] };
const filled = (c) => c !== null && c !== '';

function FilePick({ onFile, busy }) {
  const [over, setOver] = useState(false);
  return (
    <div className={`drop ${over ? 'over' : ''}`} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={(e) => { e.preventDefault(); setOver(false); if (e.dataTransfer.files[0]) onFile(e.dataTransfer.files[0]); }}>
      <FileSpreadsheet size={32} aria-hidden="true" />
      <label htmlFor="xl-file"><strong>{busy ? 'Lecture du classeur…' : 'Déposez votre classeur Excel ici ou choisissez-le'}</strong></label>
      <input id="xl-file" type="file" accept=".xlsx,.xlsm" disabled={busy} onChange={(e) => { const f = e.target.files[0]; e.target.value = ''; if (f) onFile(f); }} />
    </div>
  );
}
function useWorkbook() {
  const [book, setBook] = useState(null); const [err, setErr] = useState(null); const [busy, setBusy] = useState(false);
  const open = async (file, then) => { setErr(null); setBusy(true); try { const { readWorkbook } = await import('../workbook.js'); const sheets = await readWorkbook(file); if (!sheets.length) throw new Error('Ce classeur est vide.'); setBook({ name: file.name, sheets }); then?.(sheets); } catch (e) { setBook(null); setErr(e); } setBusy(false); };
  return { book, setBook, err, setErr, busy, open };
}

function ExportTab() {
  const app = useApp();
  const [from, setFrom] = useState(''); const [to, setTo] = useState(''); const [busy, setBusy] = useState(''); const [err, setErr] = useState(null);
  const go = async (type, dated) => { setBusy(type); setErr(null); try { await download('excel', 'export', { type, site: app.site, ...(dated ? { from, to } : {}) }); } catch (e) { setErr(e); } setBusy(''); };
  return (
    <Card title="Exporter vers Excel" actions={<span className="chip">{app.site ? app.siteName(+app.site) : 'Tous les sites'}</span>}>
      <div className="grid-f">
        <Field label="Du" hint="Vide = depuis le début."><input type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} /></Field>
        <Field label="Au" hint="Vide = jusqu’à aujourd’hui."><input type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} /></Field>
      </div>
      <ErrorBox error={err} />
      {EXPORTS.map(([type, title, text, dated]) => (
        <div className="export-row" key={type}><div><p className="strong">{title}</p><p className="muted small">{text}{!dated && ' Situation du jour, sans filtre de dates.'}</p></div>
          <Button icon={Download} variant={type === 'complet' ? 'primary' : 'secondary'} busy={busy === type} disabled={!!busy} onClick={() => go(type, dated)} aria-label={`Exporter : ${title}`}>Exporter</Button></div>
      ))}
    </Card>
  );
}

function ImportTab() {
  const app = useApp(); const wb = useWorkbook();
  const [type, setType] = useState('clients'); const [si, setSi] = useState(0); const [head, setHead] = useState(0); const [map, setMap] = useState({}); const [site, setSite] = useState(String(app.defaultSite || ''));
  const [res, setRes] = useState(null); const [busy, setBusy] = useState(''); const [err, setErr] = useState(null);
  const rows = wb.book?.sheets[si]?.rows || []; const header = rows[head] || [];
  const setup = (t, sheets, i) => { const r = sheets[i].rows, h = findHeader(t, r); setSi(i); setHead(h); setMap(guessMapping(t, r[h])); setRes(null); setErr(null); };
  const best = (t, sheets) => { let bi = 0, bn = -1; sheets.forEach((s, i) => { const n = Object.keys(guessMapping(t, s.rows[findHeader(t, s.rows)])).length; if (n > bn) { bn = n; bi = i; } }); setup(t, sheets, bi); };
  const send = async (dry, skip = false) => {
    setBusy(dry ? 'dry' : 'go'); setErr(null);
    try { setRes(await api('excel', 'import', { body: { type, dry, skip_errors: skip, site_id: site ? Number(site) : null, mapping: map, first_line: head + 2, rows: rows.slice(head + 1) } })); } catch (e) { setErr(e); if (dry) setRes(null); }
    setBusy('');
  };
  const c = res?.counts, todo = c ? c.nouveau + c.maj : 0;
  const change = (fn) => (e) => { fn(e.target.value); setRes(null); };
  if (res?.done) return (
    <Card title="Import terminé"><div className="stack">
      <p className="alert alert-ok" role="status">{c.nouveau} ajout{c.nouveau > 1 ? 's' : ''}, {c.maj} mise{c.maj > 1 ? 's' : ''} à jour, {c.identique} ligne{c.identique > 1 ? 's' : ''} ignorée{c.identique > 1 ? 's' : ''}{c.erreur ? `, ${c.erreur} en erreur non importée${c.erreur > 1 ? 's' : ''}` : ''}.</p>
      <div className="row-end"><Link to={{ clients: '/clients', stock: '/stock', commandes: '/commandes' }[type]} className="btn">Voir : {TYPES[type].label}</Link><Button variant="primary" icon={Upload} onClick={() => { wb.setBook(null); setRes(null); }}>Importer un autre classeur</Button></div>
    </div></Card>
  );
  return (
    <div className="stack">
      <Card title="1. Choisir le classeur" actions={wb.book && <Button icon={RotateCcw} onClick={() => { wb.setBook(null); setRes(null); }}>Changer de fichier</Button>}>
        <div className="stack">
          <div className="grid-f">
            <Field label="Que contient ce classeur ?"><select value={type} onChange={(e) => { setType(e.target.value); if (wb.book) best(e.target.value, wb.book.sheets); }}>{Object.entries(TYPES).map(([k, t]) => <option key={k} value={k}>{t.label}</option>)}</select></Field>
            <Field label="Site par défaut" hint="Utilisé quand la ligne ne précise pas le site."><select value={site} onChange={change(setSite)} disabled={!!app.user.site_id}>{app.sites.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
          </div>
          {!wb.book && <><FilePick busy={wb.busy} onFile={(f) => wb.open(f, (sheets) => best(type, sheets))} />
            <p className="muted">Pas encore de classeur ? <button type="button" className="linkbtn" onClick={() => download('excel', 'model', { type }).catch(wb.setErr)}>Télécharger le modèle « {TYPES[type].label} »</button></p></>}
          <ErrorBox error={wb.err} />
          {wb.book && <p><strong>{wb.book.name}</strong> <span className="muted">— {num(Math.max(rows.length - head - 1, 0))} lignes</span></p>}
        </div>
      </Card>
      {wb.book && <Card title="2. Colonnes du fichier">
        <div className="stack">
          <div className="grid-f">
            {wb.book.sheets.length > 1 && <Field label="Feuille"><select value={si} onChange={(e) => setup(type, wb.book.sheets, Number(e.target.value))}>{wb.book.sheets.map((s, i) => <option key={i} value={i}>{s.name}</option>)}</select></Field>}
            <Field label="Ligne des titres"><select value={head} onChange={(e) => { const h = Number(e.target.value); setHead(h); setMap(guessMapping(type, rows[h])); setRes(null); }}>{rows.slice(0, 20).map((r, i) => <option key={i} value={i}>{i + 1} : {r.filter(filled).slice(0, 4).join(', ').slice(0, 60) || 'vide'}</option>)}</select></Field>
          </div>
          <div className="map-grid">{Object.entries(TYPES[type].fields).map(([k, [label, req]]) => (
            <Field key={k} label={label} required={req} error={req && !(k in map) ? 'À indiquer' : null}><select value={map[k] ?? ''} onChange={(e) => { const m = { ...map }; if (e.target.value === '') delete m[k]; else m[k] = Number(e.target.value); setMap(m); setRes(null); }}>
              <option value="">Absente</option>{header.map((h, i) => (filled(h) ? <option key={i} value={i}>{String(h).slice(0, 50)}</option> : null))}</select></Field>))}</div>
          <ErrorBox error={!res && err} />
          <div className="row-end"><Button variant={res ? 'secondary' : 'primary'} busy={busy === 'dry'} disabled={rows.length <= head + 1} onClick={() => send(true)}>Vérifier avant d’importer</Button></div>
        </div>
      </Card>}
      {res && <Card title="3. Vérification" actions={<span className="muted small">Rien n’est encore enregistré</span>}>
        <div className="stack">
          <p><Badge map={ACTIONS} value="nouveau" /> {num(c.nouveau)} <Badge map={ACTIONS} value="mise à jour" /> {num(c.maj)} <Badge map={ACTIONS} value="identique" /> {num(c.identique)} <Badge map={ACTIONS} value="erreur" /> {num(c.erreur)}</p>
          {type === 'commandes' && c.nouveau > 0 && <p>Total des nouvelles commandes : <strong>{fcfa(res.totals.ttc)} TTC</strong>, déjà payé <strong>{fcfa(res.totals.paid)}</strong>{res.totals.clients > 0 && <>, <strong>{res.totals.clients}</strong> nouveau{res.totals.clients > 1 ? 'x' : ''} client{res.totals.clients > 1 ? 's' : ''}</>}.</p>}
          <div className="sheet-scroll"><table><thead><tr><th className="num">Ligne</th><th>Résultat</th><th>Élément</th><th>Détail</th></tr></thead>
            <tbody>{res.lines.map((l) => <tr key={l.line}><td className="num">{l.line}</td><td><Badge map={ACTIONS} value={l.action} /></td><td>{l.label || '—'}</td><td>{l.detail}</td></tr>)}</tbody></table></div>
          {res.total > res.lines.length && <p className="muted small">{res.lines.length} premières lignes affichées sur {num(res.total)}.</p>}
          <ErrorBox error={err} />
          <div className="row-end">{c.erreur > 0 && <p className="muted small">Corrigez les lignes en erreur dans Excel, ou importez seulement les lignes valides.</p>}
            <Button variant="primary" icon={Check} busy={busy === 'go'} disabled={!todo} onClick={() => send(false, c.erreur > 0)}>{todo ? `Importer ${num(todo)} ligne${todo > 1 ? 's' : ''}${c.erreur ? ` valide${todo > 1 ? 's' : ''}` : ''}` : 'Rien à importer'}</Button></div>
        </div>
      </Card>}
    </div>
  );
}

const OPS = { somme: 'Somme', moyenne: 'Moyenne', nombre: 'Nombre', min: 'Minimum', max: 'Maximum' };
const calc = (v, op) => (op === 'nombre' ? v.length : !v.length ? 0 : op === 'somme' ? v.reduce((a, b) => a + b, 0) : op === 'moyenne' ? v.reduce((a, b) => a + b, 0) / v.length : v.reduce((a, b) => (op === 'min' ? Math.min(a, b) : Math.max(a, b))));
const toNum = (v) => { if (typeof v === 'number') return v; if (typeof v !== 'string' || !/\d/.test(v)) return null; const n = parseNumber(v, true); return Number.isFinite(n) ? n : null; };

function CalcTab() {
  const wb = useWorkbook(); const [si, setSi] = useState(0); const [head, setHead] = useState(0); const [group, setGroup] = useState(''); const [value, setValue] = useState(''); const [op, setOp] = useState('somme');
  const rows = wb.book?.sheets[si]?.rows || [];
  const cols = useMemo(() => (rows[head] || []).map((h, i) => { const vals = rows.slice(head + 1).map((r) => r[i]).filter((v) => v !== null && v !== undefined && v !== ''), nums = vals.map(toNum).filter((v) => v !== null); return { i, label: filled(h) ? String(h) : `Colonne ${i + 1}`, n: vals.length, nums, numeric: nums.length > 0 && nums.length >= vals.length * 0.8 }; }).filter((c) => c.n), [wb.book, si, head]);
  const numeric = cols.filter((c) => c.numeric && !/\b(tel|telephone|whatsapp|phone|mobile|contact|nif|rccm)\b/.test(norm(c.label)));
  const start = (sheets, i = 0) => { const r = sheets[i].rows; let h = 0, m = 0; r.slice(0, 20).forEach((x, j) => { const n = x.filter((v) => typeof v === 'string' && v.trim()).length; if (n > m) { m = n; h = j; } }); setSi(i); setHead(h); setGroup(''); setValue(''); };
  const grouped = useMemo(() => {
    if (group === '' || (value === '' && op !== 'nombre')) return null; const g = new Map();
    for (const r of rows.slice(head + 1)) { if (!r.some(filled)) continue; const k = filled(r[group] ?? null) ? String(r[group]).trim() : '(vide)'; const v = op === 'nombre' ? 1 : toNum(r[value]); if (!g.has(k)) g.set(k, []); if (v !== null) g.get(k).push(v); }
    return [...g].map(([k, v]) => [k, calc(v, op)]).sort((a, b) => b[1] - a[1]);
  }, [wb.book, si, head, group, value, op]);
  const save = async () => { const { writeXlsx } = await import('../../shared/xlsx.js'); const l = (i) => cols.find((c) => String(c.i) === String(i))?.label || '';
    saveBlob(new Blob([writeXlsx([{ name: 'Calcul', total: op === 'somme' || op === 'nombre', columns: [{ label: l(group), width: 36 }, { label: op === 'nombre' ? 'Nombre de lignes' : `${OPS[op]} — ${l(value)}`, type: 'money', width: 28, sum: true }], rows: grouped }])], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), `calcul-${today()}.xlsx`); };
  if (!wb.book) return <Card title="Calculer sur un classeur"><div className="stack"><p>Ouvrez n’importe quel classeur pour obtenir ses totaux et regrouper les montants par client, date ou produit. Rien n’est enregistré dans l’application.</p><FilePick busy={wb.busy} onFile={(f) => wb.open(f, (s) => start(s))} /><ErrorBox error={wb.err} /></div></Card>;
  return (
    <div className="stack">
      <Card title={wb.book.name} actions={<Button icon={RotateCcw} onClick={() => wb.setBook(null)}>Changer de fichier</Button>}><div className="grid-f">
        {wb.book.sheets.length > 1 && <Field label="Feuille"><select value={si} onChange={(e) => start(wb.book.sheets, Number(e.target.value))}>{wb.book.sheets.map((s, i) => <option key={i} value={i}>{s.name}</option>)}</select></Field>}
        <Field label="Ligne des titres"><select value={head} onChange={(e) => { setHead(Number(e.target.value)); setGroup(''); setValue(''); }}>{rows.slice(0, 20).map((r, i) => <option key={i} value={i}>{i + 1} : {r.filter(filled).slice(0, 4).join(', ').slice(0, 60) || 'vide'}</option>)}</select></Field>
      </div></Card>
      <Card title="Totaux par colonne" pad={false}>{numeric.length === 0 ? <p className="muted card-body">Aucune colonne de nombres sur cette feuille.</p> : <div className="table-wrap"><table><thead><tr><th>Colonne</th>{Object.values(OPS).map((o) => <th key={o} className="num">{o}</th>)}</tr></thead>
        <tbody>{numeric.map((c) => <tr key={c.i}><td className="strong">{c.label}</td>{Object.keys(OPS).map((o) => <td key={o} className="num">{num(calc(c.nums, o))}</td>)}</tr>)}</tbody></table></div>}</Card>
      <Card title="Regrouper" actions={grouped && <Button icon={Download} onClick={save}>Exporter le résultat</Button>}><div className="stack">
        <div className="grid-f">
          <Field label="Regrouper par"><select value={group} onChange={(e) => setGroup(e.target.value)}><option value="">Choisir…</option>{cols.map((c) => <option key={c.i} value={c.i}>{c.label}</option>)}</select></Field>
          <Field label="Calcul"><select value={op} onChange={(e) => setOp(e.target.value)}>{Object.entries(OPS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
          {op !== 'nombre' && <Field label="Sur la colonne"><select value={value} onChange={(e) => setValue(e.target.value)}><option value="">Choisir…</option>{numeric.map((c) => <option key={c.i} value={c.i}>{c.label}</option>)}</select></Field>}
        </div>
        {grouped && <div className="sheet-scroll"><table><thead><tr><th>{cols.find((c) => String(c.i) === String(group))?.label}</th><th className="num">{OPS[op]}</th></tr></thead><tbody>{grouped.slice(0, 500).map(([k, v]) => <tr key={k}><td>{k}</td><td className="num strong">{num(v)}</td></tr>)}</tbody></table></div>}
      </div></Card>
    </div>
  );
}

export default function Excel() {
  const app = useApp(); const [tab, setTab] = useState('export');
  return (
    <>
      <PageHead title="Classeurs Excel" sub="Exporter vos données, importer vos fichiers et faire vos calculs" />
      <Tabs label="Excel" value={tab} onChange={setTab} tabs={[['export', 'Exporter'], ...(app.can('excel.import') ? [['import', 'Importer']] : []), ['calc', 'Calculer']]} />
      {tab === 'export' ? <ExportTab /> : tab === 'import' ? <ImportTab /> : <CalcTab />}
    </>
  );
}
