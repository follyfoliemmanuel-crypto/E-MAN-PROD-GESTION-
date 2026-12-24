import React, { useEffect, useState } from 'react';
import { Plus, PackagePlus, PackageMinus, SlidersHorizontal, Pencil, Archive } from 'lucide-react';
import { api, fcfa, dfr, dtfr, num, CATEGORIES } from '../lib.js';
import { useApp, useData, PageHead, Button, Card, Kpi, Link, navigate, Loading, ErrorBox, Field, Modal, Empty, StockBadge, Tabs } from '../ui.jsx';

function ItemForm({ item, onClose, onSaved }) {
  const app = useApp();
  const [f, setF] = useState(() => ({ site_id: app.defaultSite, ref: '', name: '', category: 'papiers', unit: 'feuilles', alert_threshold: '0', unit_cost: '0', initial_quantity: '0', ...(item || {}) }));
  const [err, setErr] = useState(null); const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  return (
    <Modal title={item ? 'Modifier l’article' : 'Nouvel article'} onClose={onClose} wide>
      <form className="stack" onSubmit={async (e) => { e.preventDefault(); setBusy(true); setErr(null);
        const body = { ...f, site_id: Number(f.site_id), alert_threshold: Number(f.alert_threshold), unit_cost: Math.round(Number(f.unit_cost)), initial_quantity: Number(f.initial_quantity) };
        try { const r = await api('stock', item ? 'update' : 'create', { body: item ? { ...body, id: item.id } : body }); onSaved(item ? item.id : r.id); } catch (x) { setErr(x); setBusy(false); } }}>
        <div className="grid-f">
          {!item && app.sites.length > 1 && <Field label="Site" required><select value={f.site_id} onChange={set('site_id')}>{app.sites.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>}
          <Field label="Référence" required><input value={f.ref} onChange={set('ref')} maxLength={40} placeholder="MAT-001" /></Field>
          <Field label="Désignation" required className="span-2"><input value={f.name} onChange={set('name')} maxLength={160} placeholder="ex. Bâche PVC Frontlit 440g (rouleau 3,2 m)" /></Field>
          <Field label="Catégorie" required><select value={f.category} onChange={set('category')}>{Object.entries(CATEGORIES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
          <Field label="Unité" required><input list="units" value={f.unit} onChange={set('unit')} maxLength={30} /></Field>
          <datalist id="units">{['feuilles', 'rames', 'rouleaux', 'mètres', 'm²', 'bidons', 'cartouches', 'litres', 'unités', 'paquets'].map((u) => <option key={u} value={u} />)}</datalist>
          <Field label="Seuil d’alerte" hint="Alerte quand le stock descend à ce niveau."><input type="number" min="0" step="any" value={f.alert_threshold} onChange={set('alert_threshold')} /></Field>
          <Field label="Coût unitaire (FCFA)"><input type="number" min="0" step="1" value={f.unit_cost} onChange={set('unit_cost')} /></Field>
          {!item && <Field label="Quantité en stock aujourd’hui"><input type="number" min="0" step="any" value={f.initial_quantity} onChange={set('initial_quantity')} /></Field>}
        </div>
        <ErrorBox error={err} />
        <div className="row-end"><Button onClick={onClose}>Annuler</Button><Button type="submit" variant="primary" busy={busy}>{item ? 'Enregistrer' : 'Créer l’article'}</Button></div>
      </form>
    </Modal>
  );
}

export function MoveModal({ kind, item, items, onClose, onDone }) {
  const [f, setF] = useState({ item_id: item ? String(item.id) : '', quantity: kind === 'ajustement' && item ? String(item.quantity) : '', unit_cost: '', reason: '' });
  const [err, setErr] = useState(null); const [busy, setBusy] = useState(false);
  const it = item || items?.find((i) => String(i.id) === f.item_id);
  const title = { entree: 'Entrée de stock', sortie: 'Sortie de stock', ajustement: 'Ajustement (inventaire)' }[kind];
  return (
    <Modal title={title} onClose={onClose}>
      <form className="stack" onSubmit={async (e) => { e.preventDefault(); setBusy(true); setErr(null);
        try { await api('stock', 'move', { body: { item_id: Number(f.item_id), kind, quantity: Number(f.quantity), unit_cost: f.unit_cost === '' ? null : Math.round(Number(f.unit_cost)), reason: f.reason } }); onDone(); } catch (x) { setErr(x); setBusy(false); } }}>
        {!item && <Field label="Article" required><select value={f.item_id} onChange={(e) => setF({ ...f, item_id: e.target.value })}><option value="">Choisir…</option>{items?.map((i) => <option key={i.id} value={i.id}>{i.ref} — {i.name}</option>)}</select></Field>}
        {it && <p className="muted">En stock : <strong>{num(it.quantity)} {it.unit}</strong></p>}
        <Field label={kind === 'ajustement' ? `Quantité comptée${it ? ` (${it.unit})` : ''}` : `Quantité${it ? ` (${it.unit})` : ''}`} required>
          <input type="number" min="0" step="any" value={f.quantity} onChange={(e) => setF({ ...f, quantity: e.target.value })} />
        </Field>
        {kind === 'entree' && <Field label="Coût unitaire d’achat (FCFA)" hint="Facultatif : met à jour le coût moyen."><input type="number" min="0" step="1" value={f.unit_cost} onChange={(e) => setF({ ...f, unit_cost: e.target.value })} /></Field>}
        <Field label="Motif" required={kind === 'ajustement'}><input value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} maxLength={300} placeholder={kind === 'entree' ? 'Fournisseur, n° de bon…' : kind === 'sortie' ? 'Utilisation, casse…' : 'Inventaire du …'} /></Field>
        <ErrorBox error={err} />
        <div className="row-end"><Button onClick={onClose}>Annuler</Button><Button type="submit" variant="primary" busy={busy} disabled={!f.item_id || f.quantity === ''}>Enregistrer</Button></div>
      </form>
    </Modal>
  );
}

export function StockList() {
  const app = useApp();
  const [cat, setCat] = useState(''); const [term, setTerm] = useState(''); const [qd, setQd] = useState(''); const [low, setLow] = useState(false);
  const [create, setCreate] = useState(false); const [entry, setEntry] = useState(false);
  useEffect(() => { const t = setTimeout(() => setQd(term), 250); return () => clearTimeout(t); }, [term]);
  const { data, error, loading, reload } = useData(() => api('stock', 'list', { query: { category: cat, q: qd, low: low ? 1 : '', site: app.site } }), [cat, qd, low, app.site]);
  return (
    <>
      <PageHead title="Stock & Matières" sub="Suivi des papiers, bâches, encres et consommables"
        actions={<>
          {app.can('stock.items') && <Button icon={Plus} onClick={() => setCreate(true)}>Nouvel article</Button>}
          {app.can('stock.move') && <Button variant="primary" icon={PackagePlus} onClick={() => setEntry(true)} disabled={!data?.items.length}>Entrée de stock</Button>}
        </>} />
      {data && <div className={`kpis ${data.kpi.value !== undefined ? 'three' : 'two'}`}>
        <Kpi label="Références suivies" value={`${data.kpi.refs} article${data.kpi.refs > 1 ? 's' : ''}`} />
        <Kpi label="Alertes stock bas" value={`${data.kpi.low} matière${data.kpi.low > 1 ? 's' : ''}`} tone={data.kpi.low ? 'red' : ''} />
        {data.kpi.value !== undefined && <Kpi label="Valeur totale du stock" value={fcfa(data.kpi.value)} />}
      </div>}
      <Card pad={false}>
        <div className="filters">
          <Tabs label="Catégorie" value={cat} onChange={setCat} tabs={[['', 'Tout'], ...Object.entries(CATEGORIES)]} />
        </div>
        <div className="filters">
          <label className="sr" htmlFor="sq">Rechercher</label>
          <input id="sq" type="search" className="grow" placeholder="Rechercher une matière ou une référence…" value={term} onChange={(e) => setTerm(e.target.value)} />
          <label className="check"><input type="checkbox" checked={low} onChange={(e) => setLow(e.target.checked)} /> Stock bas uniquement</label>
        </div>
        <ErrorBox error={error} retry={reload} />
        {loading && !data ? <Loading /> : data && data.items.length === 0 ? <Empty title="Aucun article" action={app.can('stock.items') && <Button icon={Plus} onClick={() => setCreate(true)}>Ajouter un article</Button>} /> : data && (
          <div className="table-wrap"><table>
            <thead><tr><th>Référence</th><th>Désignation</th><th>Catégorie</th><th className="num">En stock</th><th className="num">Seuil d’alerte</th><th>Dernier réappro.</th><th>Statut</th></tr></thead>
            <tbody>{data.items.map((i) => (
              <tr key={i.id} className="clickable" onClick={() => navigate(`/stock/${i.id}`)}>
                <td className="nowrap"><Link to={`/stock/${i.id}`} className="strong-link">{i.ref}</Link></td>
                <td>{i.name}{!app.site && !app.user.site_id && <span className="site-tag">{i.site_name.split('—')[0]}</span>}</td><td>{CATEGORIES[i.category]}</td>
                <td className={`num strong nowrap ${i.status !== 'normal' ? 'tone-red' : ''}`}>{num(i.quantity)} {i.unit}</td><td className="num nowrap">{num(i.alert_threshold)} {i.unit}</td>
                <td>{dfr(i.last_restock_at)}</td><td><StockBadge s={i.status} /></td>
              </tr>))}</tbody>
          </table></div>
        )}
      </Card>
      {create && <ItemForm onClose={() => setCreate(false)} onSaved={(id) => navigate(`/stock/${id}`)} />}
      {entry && <MoveModal kind="entree" items={data.items} onClose={() => setEntry(false)} onDone={() => { setEntry(false); reload(); }} />}
    </>
  );
}

const KIND = { entree: 'Entrée', sortie: 'Sortie', ajustement: 'Ajustement' };
export function StockItem({ id }) {
  const app = useApp();
  const { data, error, loading, reload } = useData(() => api('stock', 'get', { query: { id } }), [id]);
  const [move, setMove] = useState(null); const [edit, setEdit] = useState(false);
  if (loading && !data) return <Loading />;
  if (error) return <ErrorBox error={error} retry={reload} />;
  const { item: i, moves } = data;
  return (
    <>
      <PageHead crumbs={[['Stock & Matières', '/stock'], [i.ref]]} title={<>{i.name} <StockBadge s={i.status} /></>} sub={`${i.ref} · ${CATEGORIES[i.category]} · ${app.siteName(i.site_id)}`}
        actions={<>
          {app.can('stock.items') && <Button icon={Pencil} onClick={() => setEdit(true)}>Modifier</Button>}
          {app.can('stock.move') && <><Button icon={SlidersHorizontal} onClick={() => setMove('ajustement')}>Ajuster</Button>
          <Button icon={PackageMinus} onClick={() => setMove('sortie')}>Sortie</Button>
          <Button variant="primary" icon={PackagePlus} onClick={() => setMove('entree')}>Entrée</Button></>}
        </>} />
      <div className={`kpis ${i.unit_cost !== undefined ? 'three' : 'two'}`}>
        <Kpi label="En stock" value={`${num(i.quantity)} ${i.unit}`} tone={i.status !== 'normal' ? 'red' : ''} note={`Seuil d’alerte : ${num(i.alert_threshold)} ${i.unit}`} />
        <Kpi label="Dernier réapprovisionnement" value={dfr(i.last_restock_at)} />
        {i.unit_cost !== undefined && <Kpi label="Coût moyen / valeur" value={fcfa(i.unit_cost)} note={`Valeur : ${fcfa(Math.max(0, Math.round(i.quantity * i.unit_cost)))}`} />}
      </div>
      <Card title="Mouvements" pad={false}>
        {moves.length === 0 ? <Empty title="Aucun mouvement" /> : <div className="table-wrap"><table>
          <thead><tr><th>Date</th><th>Type</th><th className="num">Quantité</th><th className="num">Stock après</th><th>Motif</th><th>Par</th></tr></thead>
          <tbody>{moves.map((m) => <tr key={m.id}><td className="nowrap">{dtfr(m.created_at)}</td><td>{KIND[m.kind]}</td>
            <td className={`num strong ${m.quantity < 0 ? 'tone-red' : 'tone-green'}`}>{m.quantity > 0 ? '+' : ''}{num(m.quantity)}</td><td className="num">{num(m.balance)}</td>
            <td>{m.order_id ? <Link to={`/commandes/${m.order_id}`}>{m.order_number}</Link> : m.reason || '—'}</td><td>{m.by || '—'}</td></tr>)}</tbody>
        </table></div>}
      </Card>
      {app.can('stock.items') && <div className="row-end"><Button variant="danger" icon={Archive} onClick={async () => { if (confirm('Archiver cet article ? Il ne sera plus listé.')) { await api('stock', 'archive', { body: { id } }); navigate('/stock'); } }}>Archiver l’article</Button></div>}
      {move && <MoveModal kind={move} item={i} onClose={() => setMove(null)} onDone={() => { setMove(null); reload(); }} />}
      {edit && <ItemForm item={{ ...i, alert_threshold: String(i.alert_threshold), unit_cost: String(i.unit_cost ?? 0) }} onClose={() => setEdit(false)} onSaved={() => { setEdit(false); reload(); }} />}
    </>
  );
}
