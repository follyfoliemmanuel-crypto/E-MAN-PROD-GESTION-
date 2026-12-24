import React, { useEffect, useMemo, useState } from 'react';
import { Plus, Check, Pencil, Printer, FileText, Wallet, PackageMinus, ArrowRight } from 'lucide-react';
import { api, fcfa, dfr, dtfr, num, today, ORDER_STATUS, METHODS, SERVICES } from '../lib.js';
import { useApp, useData, PageHead, Button, Card, Link, navigate, Loading, ErrorBox, Field, Modal, Empty, Pager, Notes, OrderBadge, PayBadge, Tabs, Info } from '../ui.jsx';
import { ClientPicker } from './Clients.jsx';

const TABS = [['', 'Toutes'], ['en_attente', 'En attente'], ['en_cours', 'En cours'], ['terminee', 'Terminées'], ['livree', 'Livrées'], ['annulee', 'Annulées'], ['brouillon', 'Brouillons']];
const NEXT_LABEL = { en_attente: 'Remettre en attente', en_cours: 'Lancer la production', terminee: 'Marquer comme terminée', livree: 'Marquer comme livrée', annulee: 'Annuler la commande' };

export function OrdersList() {
  const app = useApp();
  const params = new URLSearchParams(location.search);
  const [tab, setTab] = useState(params.get('statut') || ''); const [term, setTerm] = useState(''); const [qd, setQd] = useState(''); const [month, setMonth] = useState(false); const [offset, setOffset] = useState(0);
  useEffect(() => { const t = setTimeout(() => { setQd(term); setOffset(0); }, 250); return () => clearTimeout(t); }, [term]);
  const { data, error, loading, reload } = useData(() => api('orders', 'list', { query: { status: tab, q: qd, period: month ? 'month' : '', offset, limit: 25, site: app.site } }), [tab, qd, month, offset, app.site]);
  const money = app.can('money.read');
  const counts = data?.counts || {};
  return (
    <>
      <PageHead title="Commandes d’impression" sub="Suivi de production, délais de livraison et facturation des travaux."
        actions={app.can('orders.write') && <Button variant="primary" icon={Plus} onClick={() => navigate('/commandes/nouvelle')}>Nouvelle commande</Button>} />
      <Tabs label="Statut" value={tab} onChange={(v) => { setTab(v); setOffset(0); }}
        tabs={TABS.map(([v, l]) => [v, `${l} (${v === '' ? counts.all || 0 : counts[v] || 0})`]).filter(([v]) => v !== 'brouillon' || counts.brouillon)} />
      <Card pad={false}>
        <div className="filters">
          <label className="sr" htmlFor="oq">Rechercher</label>
          <input id="oq" type="search" className="grow" placeholder="Rechercher par n° de commande, client ou prestation…" value={term} onChange={(e) => setTerm(e.target.value)} />
          <label className="check"><input type="checkbox" checked={month} onChange={(e) => { setMonth(e.target.checked); setOffset(0); }} /> Ce mois-ci</label>
        </div>
        <ErrorBox error={error} retry={reload} />
        {loading && !data ? <Loading /> : data && data.items.length === 0 ? <Empty title="Aucune commande ici" /> : data && (
          <div className="table-wrap"><table>
            <thead><tr><th>N° commande</th><th>Client</th><th>Description du travail</th><th>Support / format</th><th className="num">Quantité</th><th>Livraison</th>{money && <th className="num">Montant TTC</th>}<th>Statut</th></tr></thead>
            <tbody>{data.items.map((o) => (
              <tr key={o.id} className="clickable" onClick={() => navigate(`/commandes/${o.id}`)}>
                <td className="nowrap"><Link to={`/commandes/${o.id}`} className="strong-link">{o.number || 'Brouillon'}</Link>{o.priority === 'urgente' && <span className="dot-red" title="Urgente" />}</td>
                <td>{o.client_name}{!app.site && !app.user.site_id && <span className="site-tag">{app.siteName(o.site_id).split('—')[0]}</span>}</td>
                <td>{o.service_type}</td><td>{[o.material, o.format].filter(Boolean).join(' · ') || '—'}</td><td className="num">{num(o.quantity)}</td>
                <td className={`nowrap ${o.due_date && o.due_date < today() && ['en_attente', 'en_cours'].includes(o.status) ? 'tone-red strong' : ''}`}>{dfr(o.due_date)}</td>
                {money && <td className="num strong">{fcfa(o.total_ttc)}</td>}<td><OrderBadge s={o.status} /></td>
              </tr>))}</tbody>
          </table></div>
        )}
        {data && <div className="card-body"><Pager total={data.total} limit={25} offset={offset} onChange={setOffset} label="commandes" /></div>}
      </Card>
    </>
  );
}

export function OrderForm({ id }) {
  const app = useApp();
  const params = new URLSearchParams(location.search);
  const tvaDefault = app.billing.apply_tva === false ? 0 : Number(app.billing.tva_rate ?? 18);
  const [f, setF] = useState({ site_id: app.defaultSite, client_id: Number(params.get('client')) || null, client_label: '', order_date: today(), due_date: '', priority: 'normale',
    service_type: '', material: '', format: '', quantity: '1', unit_price: '', finishing: '', tva_rate: String(tvaDefault), workshop_notes: '', status: 'en_attente',
    dep_amount: '', dep_method: 'especes', dep_ref: '' });
  const [loaded, setLoaded] = useState(!id); const [err, setErr] = useState(null); const [busy, setBusy] = useState(''); const [missing, setMissing] = useState({});
  useEffect(() => {
    if (id) api('orders', 'get', { query: { id } }).then(({ order: o }) => {
      setF((p) => ({ ...p, ...o, client_label: o.client_name + (o.contact_name ? ` — ${o.contact_name}` : ''), due_date: o.due_date || '', quantity: String(o.quantity), unit_price: String(o.unit_price ?? ''), tva_rate: String(o.tva_rate ?? tvaDefault) }));
      setLoaded(true);
    }).catch(setErr);
    else if (f.client_id) api('clients', 'get', { query: { id: f.client_id } }).then(({ client: c }) => setF((p) => ({ ...p, client_label: c.name + (c.contact_name ? ` — ${c.contact_name}` : '') }))).catch(() => {});
  }, [id]);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const t = useMemo(() => {
    const sub = Math.round((Number(f.quantity) || 0) * (Number(f.unit_price) || 0)); const tva = Math.round(sub * (Number(f.tva_rate) || 0) / 100);
    const dep = Number(f.dep_amount) || 0; return { sub, tva, ttc: sub + tva, dep, rest: Math.max(sub + tva - dep, 0) };
  }, [f.quantity, f.unit_price, f.tva_rate, f.dep_amount]);
  if (!loaded) return err ? <ErrorBox error={err} /> : <Loading />;

  const submit = async (status) => {
    const miss = {}; if (!f.client_id) miss.client = 'Choisissez un client.'; if (!f.service_type.trim()) miss.service_type = 'Requis.';
    if (!(Number(f.quantity) > 0)) miss.quantity = 'Quantité invalide.'; if (f.unit_price === '' || !(Number(f.unit_price) >= 0)) miss.unit_price = 'Prix requis.';
    setMissing(miss); if (Object.keys(miss).length) { setErr(new Error('Complétez les champs signalés.')); return; }
    setBusy(status); setErr(null);
    const body = { site_id: Number(f.site_id), client_id: f.client_id, order_date: f.order_date, due_date: f.due_date || null, priority: f.priority, service_type: f.service_type,
      material: f.material, format: f.format, quantity: Number(f.quantity), unit_price: Math.round(Number(f.unit_price)), finishing: f.finishing, tva_rate: Number(f.tva_rate), workshop_notes: f.workshop_notes };
    try {
      if (id) { await api('orders', 'update', { body: { ...body, id } }); navigate(`/commandes/${id}`); }
      else {
        const r = await api('orders', 'create', { body: { ...body, status, deposit: t.dep > 0 ? { amount: t.dep, method: f.dep_method, reference: f.dep_ref } : undefined } });
        navigate(`/commandes/${r.id}`);
      }
    } catch (x) { setErr(x); setBusy(''); }
  };
  const sites = app.sites;
  return (
    <>
      <PageHead crumbs={[['Commandes d’impression', '/commandes'], [id ? f.number || 'Brouillon' : 'Nouvelle commande']]} title={id ? `Modifier la commande ${f.number || ''}` : 'Nouvelle commande d’impression'}
        actions={<>
          <Button onClick={() => history.back()}>Annuler</Button>
          {!id && <Button busy={busy === 'brouillon'} onClick={() => submit('brouillon')}>Enregistrer le brouillon</Button>}
          <Button variant="primary" icon={Check} busy={busy === f.status || busy === 'en_attente' || busy === 'en_cours'} onClick={() => submit(f.status === 'brouillon' ? 'en_attente' : f.status)}>{id ? 'Enregistrer' : 'Créer la commande'}</Button>
        </>} />
      <ErrorBox error={err} />
      <div className="grid-2 side-right">
        <div className="stack">
          <Card title="Client & commande" actions={<span className="muted small">Champs obligatoires <span className="req">*</span></span>}>
            <div className="grid-f">
              <div className="span-2"><ClientPicker value={f.client_id} label={f.client_label} error={missing.client} onChange={(cid, label) => setF({ ...f, client_id: cid, client_label: label })} /></div>
              {sites.length > 1 && <Field label="Site" required><select value={f.site_id} onChange={set('site_id')}>{sites.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>}
              <Field label="Date de commande" required><input type="date" value={f.order_date} onChange={set('order_date')} /></Field>
              <Field label="Date de livraison prévue"><input type="date" value={f.due_date} min={f.order_date} onChange={set('due_date')} /></Field>
            </div>
            <fieldset className="radios"><legend>Priorité</legend>
              {[['normale', 'Normale'], ['urgente', 'Urgente']].map(([v, l]) => <label key={v} className={`radio ${f.priority === v ? 'on' : ''}`}><input type="radio" name="prio" value={v} checked={f.priority === v} onChange={set('priority')} /> {l}{v === 'urgente' && <span className="dot-red" aria-hidden="true" />}</label>)}
            </fieldset>
          </Card>
          <Card title="Spécifications d’impression">
            <div className="grid-f">
              <Field label="Type de prestation" required error={missing.service_type}>
                <input list="services" value={f.service_type} onChange={set('service_type')} maxLength={120} placeholder="Choisir ou saisir…" />
              </Field>
              <datalist id="services">{SERVICES.map((s) => <option key={s} value={s} />)}</datalist>
              <Field label="Support / matière"><input value={f.material} onChange={set('material')} maxLength={120} placeholder="ex. Bâche PVC 440g" /></Field>
              <Field label="Format"><input value={f.format} onChange={set('format')} maxLength={80} placeholder="ex. 3 × 2 m, A4…" /></Field>
              <Field label="Quantité" required error={missing.quantity}><input type="number" min="0" step="any" value={f.quantity} onChange={set('quantity')} /></Field>
              <Field label="Finition" className="span-2"><input value={f.finishing} onChange={set('finishing')} maxLength={300} placeholder="ex. Œillets tous les 50 cm et ourlet" /></Field>
            </div>
          </Card>
          {app.can('money.read') && <Card title="Prix">
            <div className="grid-f">
              <Field label="Prix unitaire HT (FCFA)" required error={missing.unit_price}><input type="number" min="0" step="1" value={f.unit_price} onChange={set('unit_price')} /></Field>
              <Field label="TVA (%)"><input type="number" min="0" max="100" step="0.01" value={f.tva_rate} onChange={set('tva_rate')} /></Field>
            </div>
          </Card>}
          {!id && app.can('payments.write') && <Card title="Acompte (facultatif)">
            <div className="grid-f">
              <Field label="Acompte versé (FCFA)"><input type="number" min="0" step="1" value={f.dep_amount} onChange={set('dep_amount')} /></Field>
              <Field label="Mode de paiement"><select value={f.dep_method} onChange={set('dep_method')}>{Object.entries(METHODS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
              <Field label="Référence (n° de transaction…)" className="span-2"><input value={f.dep_ref} onChange={set('dep_ref')} maxLength={120} /></Field>
            </div>
          </Card>}
          <Card title="Notes pour l’atelier">
            <label className="sr" htmlFor="wn">Notes pour l’atelier</label>
            <textarea id="wn" rows={4} value={f.workshop_notes} onChange={set('workshop_notes')} maxLength={2000} placeholder="Consignes de fabrication…" />
          </Card>
        </div>
        <div className="stack sticky">
          {app.can('money.read') && <Card title="Récapitulatif financier">
            <dl className="sum">
              <dt>Prix unitaire HT</dt><dd>{fcfa(Number(f.unit_price) || 0)}</dd>
              <dt>Quantité</dt><dd>× {num(f.quantity || 0)}</dd>
              <dt className="sep">Sous-total HT</dt><dd className="sep">{fcfa(t.sub)}</dd>
              <dt>TVA {num(f.tva_rate || 0)} %</dt><dd>{fcfa(t.tva)}</dd>
              <dt className="strong">Total TTC</dt><dd className="strong">{fcfa(t.ttc)}</dd>
              {!id && <><dt className="sep">Acompte versé</dt><dd className="sep">{fcfa(t.dep)}</dd>
              <dt className="strong">Reste à payer</dt><dd className="big">{fcfa(t.rest)}</dd></>}
            </dl>
          </Card>}
          {!id && <Card title="Statut initial">
            <fieldset className="radios col">
              <legend className="sr">Statut initial</legend>
              {[['en_attente', 'En attente', 'Commande enregistrée'], ['en_cours', 'En cours', 'Commande confirmée, en production']].map(([v, l, s]) => (
                <label key={v} className={`radio big ${f.status === v ? 'on' : ''}`}><input type="radio" name="st" value={v} checked={f.status === v} onChange={set('status')} /><span><strong>{l}</strong><span>{s}</span></span></label>
              ))}
            </fieldset>
          </Card>}
        </div>
      </div>
    </>
  );
}

export function PaymentModal({ title, max, target, onClose, onDone }) {
  const [f, setF] = useState({ amount: String(max || ''), method: 'especes', paid_at: today(), reference: '', note: '' }); const [err, setErr] = useState(null); const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  return (
    <Modal title={title} onClose={onClose}>
      <form className="stack" onSubmit={async (e) => { e.preventDefault(); setBusy(true); setErr(null);
        try { await api('payments', 'add', { body: { ...target, ...f, amount: Math.round(Number(f.amount)) } }); onDone(); } catch (x) { setErr(x); setBusy(false); } }}>
        <p className="muted">Reste à payer : <strong>{fcfa(max)}</strong></p>
        <div className="grid-f">
          <Field label="Montant (FCFA)" required><input type="number" min="1" max={max} step="1" value={f.amount} onChange={set('amount')} /></Field>
          <Field label="Date" required><input type="date" max={today()} value={f.paid_at} onChange={set('paid_at')} /></Field>
          <Field label="Mode de paiement" required><select value={f.method} onChange={set('method')}>{Object.entries(METHODS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
          <Field label="Référence"><input value={f.reference} onChange={set('reference')} maxLength={120} placeholder="n° de transaction, de chèque…" /></Field>
          <Field label="Note" className="span-2"><input value={f.note} onChange={set('note')} maxLength={500} /></Field>
        </div>
        <ErrorBox error={err} />
        <div className="row-end"><Button onClick={onClose}>Annuler</Button><Button type="submit" variant="primary" busy={busy}>Enregistrer le paiement</Button></div>
      </form>
    </Modal>
  );
}

function StockOutModal({ order, onClose, onDone }) {
  const { data } = useData(() => api('stock', 'list', { query: { site: order.site_id } }), []);
  const [f, setF] = useState({ item_id: '', quantity: '' }); const [err, setErr] = useState(null); const [busy, setBusy] = useState(false);
  const item = data?.items.find((i) => String(i.id) === f.item_id);
  return (
    <Modal title="Sortie de stock pour cette commande" onClose={onClose}>
      <form className="stack" onSubmit={async (e) => { e.preventDefault(); setBusy(true); setErr(null);
        try { await api('stock', 'move', { body: { item_id: Number(f.item_id), kind: 'sortie', quantity: Number(f.quantity), order_id: order.id, reason: order.number || '' } }); onDone(); } catch (x) { setErr(x); setBusy(false); } }}>
        <Field label="Matière" required><select value={f.item_id} onChange={(e) => setF({ ...f, item_id: e.target.value })}>
          <option value="">Choisir…</option>{data?.items.map((i) => <option key={i.id} value={i.id}>{i.ref} — {i.name} ({num(i.quantity)} {i.unit})</option>)}
        </select></Field>
        <Field label={`Quantité utilisée${item ? ` (${item.unit})` : ''}`} required><input type="number" min="0" step="any" max={item?.quantity} value={f.quantity} onChange={(e) => setF({ ...f, quantity: e.target.value })} /></Field>
        <ErrorBox error={err} />
        <div className="row-end"><Button onClick={onClose}>Annuler</Button><Button type="submit" variant="primary" busy={busy} disabled={!f.item_id || !(Number(f.quantity) > 0)}>Enregistrer la sortie</Button></div>
      </form>
    </Modal>
  );
}

export function OrderDetail({ id }) {
  const app = useApp();
  const { data, error, loading, reload } = useData(() => api('orders', 'get', { query: { id } }), [id]);
  const [pay, setPay] = useState(false); const [stockOut, setStockOut] = useState(false); const [busy, setBusy] = useState(''); const [err, setErr] = useState(null);
  if (loading && !data) return <Loading />;
  if (error) return <ErrorBox error={error} retry={reload} />;
  const { order: o, notes, next_status, payments, invoices, stock_moves } = data; const money = app.can('money.read');
  const act = async (key, fn) => { setBusy(key); setErr(null); try { await fn(); } catch (x) { setErr(x); } setBusy(''); };
  const setStatus = (s) => act(s, async () => {
    if (s === 'annulee' && !confirm('Annuler cette commande ? Cette action est définitive.')) return;
    await api('orders', 'status', { body: { id, status: s } }); reload();
  });
  const invoice = () => act('inv', async () => { const r = await api('docs', 'from_order', { body: { order_id: id } }); navigate(`/facturation/${r.id}`); });
  const live = invoices?.find((i) => i.pay_status !== 'annulee');
  const statusBtns = (next_status || []).filter((s) => app.user.role !== 'atelier' || ['en_cours', 'terminee', 'en_attente'].includes(s));
  return (
    <>
      <PageHead crumbs={[['Commandes d’impression', '/commandes'], [o.number || 'Brouillon']]} title={<>Commande {o.number || '(brouillon)'} <OrderBadge s={o.status} />{o.priority === 'urgente' && <span className="badge badge-red">Urgente</span>}</>}
        sub={`${o.site_name} · créée par ${o.created_by_name || '—'}`}
        actions={<>
          <Button icon={Printer} onClick={() => window.print()}>Imprimer la fiche</Button>
          {app.can('orders.write') && !['livree', 'annulee'].includes(o.status) && <Button icon={Pencil} onClick={() => navigate(`/commandes/${id}/modifier`)}>Modifier</Button>}
          {statusBtns.filter((s) => s !== 'annulee').slice(0, 2).map((s, i) => <Button key={s} variant={i === 0 ? 'primary' : 'secondary'} icon={i === 0 ? Check : ArrowRight} busy={busy === s} onClick={() => setStatus(s)}>{NEXT_LABEL[s]}</Button>)}
        </>} />
      <ErrorBox error={err} />
      <div className="grid-2 side-right">
        <div className="stack">
          <Card title="Informations générales">
            <Info items={[['Client', <Link to={`/clients/${o.client_id}`}>{o.client_name}</Link>], ['Contact', o.contact_name || '—'], ['Téléphone', o.client_phone || '—'],
              ['Date de commande', dfr(o.order_date)], ['Livraison prévue', dfr(o.due_date)], ['Site', o.site_name]]} />
          </Card>
          <Card title="Spécifications techniques">
            <Info items={[['Prestation', o.service_type], ['Support', o.material || '—'], ['Format', o.format || '—'], ['Quantité', num(o.quantity)],
              ['Finition', o.finishing || '—', true], o.workshop_notes && ['Consignes atelier', o.workshop_notes, 'pre']]} />
          </Card>
          {money && <Card title="Détail financier" pad={false}>
            <div className="table-wrap"><table>
              <thead><tr><th>Désignation</th><th>Détail</th><th className="num">Montant</th></tr></thead>
              <tbody>
                <tr><td>{o.service_type}</td><td>{num(o.quantity)} × {fcfa(o.unit_price)}</td><td className="num">{fcfa(o.subtotal_ht)}</td></tr>
                <tr><td>TVA {num(o.tva_rate)} %</td><td /><td className="num">{fcfa(o.tva_amount)}</td></tr>
                <tr className="total"><td>Total TTC</td><td /><td className="num">{fcfa(o.total_ttc)}</td></tr>
                <tr><td>Déjà payé</td><td /><td className="num">{fcfa(o.paid)}</td></tr>
                <tr className="total"><td>Reste à payer</td><td /><td className={`num ${o.remaining > 0 ? 'tone-red' : ''}`}>{fcfa(o.remaining)}</td></tr>
              </tbody>
            </table></div>
          </Card>}
          <Card title="Matières consommées" actions={app.can('stock.move') && !['annulee', 'brouillon'].includes(o.status) && <Button icon={PackageMinus} onClick={() => setStockOut(true)}>Sortie de stock</Button>}>
            {stock_moves.length === 0 ? <p className="muted">Aucune sortie de stock liée à cette commande.</p> :
              <ul className="plain">{stock_moves.map((m) => <li key={m.id}>{num(-m.quantity)} {m.unit} — {m.name} <span className="muted small">({dtfr(m.created_at)})</span></li>)}</ul>}
          </Card>
        </div>
        <div className="stack">
          {money && <Card title="Paiements" actions={app.can('payments.write') && o.remaining > 0 && o.status !== 'annulee' && <Button icon={Wallet} onClick={() => setPay(true)}>Enregistrer</Button>}>
            <dl className="sum">
              <dt>Total TTC</dt><dd>{fcfa(o.total_ttc)}</dd><dt>Payé</dt><dd>{fcfa(o.paid)}</dd>
              <dt className="strong">Reste à payer</dt><dd className={`big ${o.remaining > 0 ? 'tone-red' : ''}`}>{fcfa(o.remaining)}</dd>
            </dl>
            {payments.length > 0 && <ul className="timeline">{payments.map((p) => <li key={p.id}><strong>{fcfa(p.amount)}</strong><span>{dfr(p.paid_at)} · {METHODS[p.method]}{p.reference ? ` · ${p.reference}` : ''}{p.note ? ` · ${p.note}` : ''}</span></li>)}</ul>}
          </Card>}
          {app.can('docs.read') && <Card title="Facturation">
            {live ? <p><Link to={`/facturation/${live.id}`} className="strong-link">{live.number || 'Facture brouillon'}</Link> — {fcfa(live.total_ttc)} <PayBadge s={live.number ? live.pay_status : 'brouillon'} /></p>
              : <p className="muted">Pas encore de facture.</p>}
            {!live && app.can('invoices.write') && !['brouillon', 'annulee'].includes(o.status) && <Button icon={FileText} busy={busy === 'inv'} onClick={invoice}>Créer la facture</Button>}
          </Card>}
          <Card title="Notes internes">
            <Notes notes={notes} placeholder="Remarque pour l’atelier ou la facturation…" onAdd={async (body) => { await api('orders', 'note', { body: { id, body } }); reload(); }} />
          </Card>
          {statusBtns.includes('annulee') && app.can('orders.write') && !(o.paid > 0) && !invoices?.some((i) => i.number && i.pay_status !== 'annulee') && <Button variant="danger" busy={busy === 'annulee'} onClick={() => setStatus('annulee')}>Annuler la commande</Button>}
        </div>
      </div>
      {pay && <PaymentModal title="Enregistrer un paiement" max={o.remaining} target={{ order_id: id }} onClose={() => setPay(false)} onDone={() => { setPay(false); reload(); }} />}
      {stockOut && <StockOutModal order={o} onClose={() => setStockOut(false)} onDone={() => { setStockOut(false); reload(); }} />}
    </>
  );
}
