import React, { useEffect, useMemo, useState } from 'react';
import { Plus, Trash2, Download, Send, Wallet, Pencil, FileCheck2, XCircle, ReceiptText, MessageCircle, Mail, ClipboardList, Check, X } from 'lucide-react';
import { api, fcfa, dfr, num, today, METHODS } from '../lib.js';
import { useApp, useData, PageHead, Button, Card, Kpi, Link, navigate, Loading, ErrorBox, Field, Modal, Empty, Pager, Notes, PayBadge, Tabs, Info } from '../ui.jsx';
import { ClientPicker } from './Clients.jsx';
import { PaymentModal } from './Orders.jsx';

const INV_FILTERS = [['', 'Tous les statuts'], ['a_recouvrer', 'À recouvrer'], ['en_retard', 'En retard'], ['partielle', 'Partielles'], ['impayee', 'Impayées'], ['payee', 'Payées'], ['brouillon', 'Brouillons'], ['annulee', 'Annulées']];
const QUOTE_FILTERS = [['', 'Tous les statuts'], ['brouillon', 'Brouillons'], ['emis', 'Émis'], ['accepte', 'Acceptés'], ['refuse', 'Refusés'], ['annule', 'Annulés']];

export function BillingList() {
  const app = useApp();
  const params = new URLSearchParams(location.search);
  const client = params.get('client') || '';
  const [kind, setKind] = useState(params.get('type') === 'devis' ? 'devis' : 'facture'); const [status, setStatus] = useState(''); const [term, setTerm] = useState(''); const [qd, setQd] = useState(''); const [offset, setOffset] = useState(0);
  useEffect(() => { const t = setTimeout(() => { setQd(term); setOffset(0); }, 250); return () => clearTimeout(t); }, [term]);
  const { data, error, loading, reload } = useData(() => api('docs', 'list', { query: { kind, status, q: qd, client, offset, limit: 25, site: app.site } }), [kind, status, qd, client, offset, app.site]);
  const k = data?.kpi;
  return (
    <>
      <PageHead title="Devis & Facturation" sub="Suivi des factures clients, encaissements et devis en cours"
        actions={<>
          {app.can('quotes.write') && <Button icon={Plus} onClick={() => navigate('/facturation/nouveau/devis')}>Nouveau devis</Button>}
          {app.can('invoices.write') && <Button variant="primary" icon={Plus} onClick={() => navigate('/facturation/nouveau/facture')}>Nouvelle facture</Button>}
        </>} />
      {k && <div className="kpis three">
        <Kpi label="Total facturé (mois, TTC)" value={fcfa(k.billed_month)} />
        <Kpi label="Encaissé (mois)" value={fcfa(k.cashed_month)} />
        <Kpi label="Reste à recouvrer (impayés)" value={fcfa(k.to_collect)} tone={k.to_collect > 0 ? 'red' : ''} />
      </div>}
      <Card pad={false}>
        <div className="filters">
          <Tabs label="Type de document" value={kind} onChange={(v) => { setKind(v); setStatus(''); setOffset(0); }} tabs={[['facture', `Factures (${k?.n_factures ?? '…'})`], ['devis', `Devis (${k?.n_devis ?? '…'})`]]} />
          <label className="sr" htmlFor="bq">Rechercher</label>
          <input id="bq" type="search" className="grow" placeholder="Rechercher un n° ou un client…" value={term} onChange={(e) => setTerm(e.target.value)} />
          <label className="sr" htmlFor="bs">Statut</label>
          <select id="bs" value={status} onChange={(e) => { setStatus(e.target.value); setOffset(0); }}>{(kind === 'facture' ? INV_FILTERS : QUOTE_FILTERS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
        </div>
        {client && <p className="card-body filter-note">Filtré sur un client · <Link to="/facturation">Retirer le filtre</Link></p>}
        <ErrorBox error={error} retry={reload} />
        {loading && !data ? <Loading /> : data && data.items.length === 0 ? <Empty icon={ReceiptText} title={kind === 'facture' ? 'Aucune facture' : 'Aucun devis'} /> : data && (
          <div className="table-wrap"><table>
            <thead><tr><th>N° document</th><th>Client</th><th>Date d’émission</th><th>{kind === 'facture' ? 'Échéance' : 'Validité'}</th><th className="num">Montant TTC</th>{kind === 'facture' && <th className="num">Reste dû</th>}<th>Statut</th></tr></thead>
            <tbody>{data.items.map((d) => (
              <tr key={d.id} className="clickable" onClick={() => navigate(`/facturation/${d.id}`)}>
                <td className="nowrap"><Link to={`/facturation/${d.id}`} className="strong-link">{d.number || 'Brouillon'}</Link></td><td>{d.client_name}</td><td>{dfr(d.issue_date)}</td><td>{dfr(d.due_date)}</td>
                <td className="num">{fcfa(d.total_ttc)}</td>{kind === 'facture' && <td className={`num strong ${d.due > 0 ? 'tone-red' : ''}`}>{d.status === 'brouillon' ? '—' : fcfa(d.due)}</td>}
                <td><PayBadge s={d.status === 'brouillon' ? 'brouillon' : d.pay_status} /></td>
              </tr>))}</tbody>
          </table></div>
        )}
        {data && <div className="card-body"><Pager total={data.total} limit={25} offset={offset} onChange={setOffset} label="documents" /></div>}
      </Card>
    </>
  );
}

export function DocForm({ id, kind: kindProp }) {
  const app = useApp();
  const tvaDefault = app.billing.apply_tva === false ? 0 : Number(app.billing.tva_rate ?? 18);
  const [f, setF] = useState({ kind: kindProp, site_id: app.defaultSite, client_id: null, client_label: '', issue_date: today(), due_date: '', tva_rate: String(tvaDefault), notes: '', order_id: null,
    lines: [{ designation: '', quantity: '1', unit_price: '' }] });
  const [loaded, setLoaded] = useState(!id); const [err, setErr] = useState(null); const [busy, setBusy] = useState('');
  useEffect(() => {
    if (!id) return;
    api('docs', 'get', { query: { id } }).then(({ doc: d, lines }) => {
      if (d.status !== 'brouillon') { navigate(`/facturation/${id}`); return; }
      setF({ kind: d.kind, site_id: d.site_id, client_id: d.client_id, client_label: d.client_name, issue_date: d.issue_date, due_date: d.due_date || '', tva_rate: String(d.tva_rate), notes: d.notes, order_id: d.order_id,
        lines: lines.map((l) => ({ designation: l.designation, quantity: String(l.quantity), unit_price: String(l.unit_price) })) });
      setLoaded(true);
    }).catch(setErr);
  }, [id]);
  const t = useMemo(() => {
    const sub = f.lines.reduce((s, l) => s + Math.round((Number(l.quantity) || 0) * (Number(l.unit_price) || 0)), 0);
    const tva = Math.round(sub * (Number(f.tva_rate) || 0) / 100); return { sub, tva, ttc: sub + tva };
  }, [f.lines, f.tva_rate]);
  if (!loaded) return err ? <ErrorBox error={err} /> : <Loading />;
  const isInv = f.kind === 'facture';
  const setLine = (i, k, v) => setF({ ...f, lines: f.lines.map((l, j) => (j === i ? { ...l, [k]: v } : l)) });
  const save = async (issue) => {
    setBusy(issue ? 'issue' : 'save'); setErr(null);
    try {
      if (!f.client_id) throw new Error('Choisissez un client.');
      const body = { id, kind: f.kind, site_id: Number(f.site_id), client_id: f.client_id, order_id: f.order_id, issue_date: f.issue_date, due_date: f.due_date || null, tva_rate: Number(f.tva_rate), notes: f.notes,
        lines: f.lines.filter((l) => l.designation.trim() || Number(l.unit_price)).map((l) => ({ designation: l.designation, quantity: Number(l.quantity), unit_price: Math.round(Number(l.unit_price) || 0) })) };
      const r = await api('docs', 'save', { body });
      if (issue) await api('docs', 'issue', { body: { id: r.id } });
      navigate(`/facturation/${r.id}`);
    } catch (x) { setErr(x); setBusy(''); }
  };
  return (
    <>
      <PageHead crumbs={[['Devis & Facturation', '/facturation'], [id ? 'Brouillon' : isInv ? 'Nouvelle facture' : 'Nouveau devis']]} title={id ? `Modifier ${isInv ? 'la facture' : 'le devis'} (brouillon)` : isInv ? 'Nouvelle facture' : 'Nouveau devis'}
        actions={<>
          <Button onClick={() => history.back()}>Annuler</Button>
          <Button busy={busy === 'save'} onClick={() => save(false)}>Enregistrer le brouillon</Button>
          <Button variant="primary" icon={FileCheck2} busy={busy === 'issue'} onClick={() => save(true)}>{isInv ? 'Émettre la facture' : 'Émettre le devis'}</Button>
        </>} />
      <ErrorBox error={err} />
      <div className="grid-2 side-right">
        <div className="stack">
          <Card title="Informations">
            <div className="grid-f">
              <div className="span-2"><ClientPicker value={f.client_id} label={f.client_label} onChange={(cid, label) => setF({ ...f, client_id: cid, client_label: label })} /></div>
              {app.sites.length > 1 && <Field label="Site émetteur" required><select value={f.site_id} onChange={(e) => setF({ ...f, site_id: e.target.value })}>{app.sites.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>}
              <Field label="Date d’émission" required><input type="date" value={f.issue_date} onChange={(e) => setF({ ...f, issue_date: e.target.value })} /></Field>
              <Field label={isInv ? 'Date d’échéance' : 'Valable jusqu’au'} hint={isInv ? 'Vide = délai du client ou délai par défaut.' : `Vide = ${app.billing.quote_valid_days ?? 30} jours.`}><input type="date" value={f.due_date} min={f.issue_date} onChange={(e) => setF({ ...f, due_date: e.target.value })} /></Field>
              <Field label="TVA (%)"><input type="number" min="0" max="100" step="0.01" value={f.tva_rate} onChange={(e) => setF({ ...f, tva_rate: e.target.value })} /></Field>
            </div>
          </Card>
          <Card title={`Lignes (${f.lines.length})`} pad={false}>
            <div className="table-wrap"><table className="lines">
              <thead><tr><th>Désignation</th><th className="num w-qty">Quantité</th><th className="num w-price">Prix unitaire HT</th><th className="num">Montant HT</th><th><span className="sr">Retirer</span></th></tr></thead>
              <tbody>{f.lines.map((l, i) => (
                <tr key={i}>
                  <td><label className="sr" htmlFor={`d${i}`}>Désignation ligne {i + 1}</label><input id={`d${i}`} value={l.designation} onChange={(e) => setLine(i, 'designation', e.target.value)} maxLength={300} placeholder="ex. Bâche PVC 440g (3 × 2 m)" /></td>
                  <td><label className="sr" htmlFor={`q${i}`}>Quantité</label><input id={`q${i}`} type="number" min="0" step="any" className="num" value={l.quantity} onChange={(e) => setLine(i, 'quantity', e.target.value)} /></td>
                  <td><label className="sr" htmlFor={`p${i}`}>Prix unitaire</label><input id={`p${i}`} type="number" min="0" step="1" className="num" value={l.unit_price} onChange={(e) => setLine(i, 'unit_price', e.target.value)} /></td>
                  <td className="num strong nowrap">{fcfa(Math.round((Number(l.quantity) || 0) * (Number(l.unit_price) || 0)))}</td>
                  <td><button type="button" className="icon-btn" aria-label={`Retirer la ligne ${i + 1}`} disabled={f.lines.length === 1} onClick={() => setF({ ...f, lines: f.lines.filter((_, j) => j !== i) })}><Trash2 size={18} /></button></td>
                </tr>))}</tbody>
            </table></div>
            <div className="card-body"><Button icon={Plus} onClick={() => setF({ ...f, lines: [...f.lines, { designation: '', quantity: '1', unit_price: '' }] })} disabled={f.lines.length >= 60}>Ajouter une ligne</Button></div>
          </Card>
          <Card title="Notes (imprimées sur le document)">
            <label className="sr" htmlFor="dn">Notes</label>
            <textarea id="dn" rows={3} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} maxLength={2000} placeholder="Conditions, délais de réalisation, coordonnées de paiement…" />
          </Card>
        </div>
        <div className="stack sticky">
          <Card title="Récapitulatif">
            <dl className="sum">
              <dt>Sous-total HT</dt><dd>{fcfa(t.sub)}</dd>
              <dt>TVA {num(f.tva_rate || 0)} %</dt><dd>{fcfa(t.tva)}</dd>
              <dt className="strong sep">Total TTC</dt><dd className="big sep">{fcfa(t.ttc)}</dd>
            </dl>
            <p className="muted small">Le numéro définitif est attribué à l’émission. Un document émis ne peut plus être modifié.</p>
          </Card>
        </div>
      </div>
    </>
  );
}

function reminderText(d, bal, company) {
  return `Bonjour ${d.contact_name || d.client_name},\n\nSauf erreur de notre part, la facture ${d.number} du ${dfr(d.issue_date)} présente un reste à payer de ${fcfa(bal.due)} (échéance ${dfr(d.due_date)}).\n\nMerci de procéder au règlement ou de nous contacter pour toute question.\n\n${company.name || 'E-MAN PROD'} — ${d.site_phone || company.phone || ''}`;
}

export function DocDetail({ id }) {
  const app = useApp();
  const { data, error, loading, reload } = useData(() => api('docs', 'get', { query: { id } }), [id]);
  const [pay, setPay] = useState(false); const [remind, setRemind] = useState(false); const [busy, setBusy] = useState(''); const [err, setErr] = useState(null);
  if (loading && !data) return <Loading />;
  if (error) return <ErrorBox error={error} retry={reload} />;
  const { doc: d, lines, notes, balance, payments, derived } = data;
  const isInv = d.kind === 'facture'; const canWrite = app.can(isInv ? 'invoices.write' : 'quotes.write');
  const act = async (key, fn) => { setBusy(key); setErr(null); try { await fn(); } catch (x) { setErr(x); } setBusy(''); };
  const st = d.status === 'brouillon' ? 'brouillon' : isInv ? balance?.pay_status : d.status;
  const pdf = `/api/docs?a=pdf&id=${d.id}`;
  return (
    <>
      <PageHead crumbs={[['Devis & Facturation', `/facturation${isInv ? '' : '?type=devis'}`], [d.number || 'Brouillon']]}
        title={<>{isInv ? 'Facture' : 'Devis'} {d.number || '(brouillon)'} <PayBadge s={st} /></>} sub={d.site_name}
        actions={<>
          <a className="btn btn-secondary" href={`${pdf}&download=1`}><Download size={18} aria-hidden="true" /><span>Télécharger le PDF</span></a>
          {d.status === 'brouillon' && canWrite && <Button icon={Pencil} onClick={() => navigate(`/facturation/${d.id}/modifier`)}>Modifier</Button>}
          {d.status === 'brouillon' && canWrite && <Button variant="primary" icon={FileCheck2} busy={busy === 'issue'} onClick={() => act('issue', async () => { await api('docs', 'issue', { body: { id: d.id } }); reload(); })}>Émettre</Button>}
          {isInv && d.status === 'emis' && balance.due > 0 && <Button icon={Send} onClick={() => setRemind(true)}>Envoyer un rappel</Button>}
          {isInv && d.status === 'emis' && balance.due > 0 && app.can('payments.write') && <Button variant="primary" icon={Wallet} onClick={() => setPay(true)}>Enregistrer un paiement</Button>}
          {!isInv && ['emis', 'accepte'].includes(d.status) && app.can('orders.write') && !derived.some((x) => x.kind === 'commande') && <Button icon={ClipboardList} busy={busy === 'order'} onClick={() => act('order', async () => { const r = await api('docs', 'quote_to_order', { body: { id: d.id } }); navigate(`/commandes/${r.id}`); })}>Créer la commande</Button>}
          {!isInv && ['emis', 'accepte'].includes(d.status) && app.can('invoices.write') && <Button variant="primary" icon={ReceiptText} busy={busy === 'inv'} onClick={() => act('inv', async () => { const r = await api('docs', 'quote_to_invoice', { body: { id: d.id } }); navigate(`/facturation/${r.id}`); })}>Facturer ce devis</Button>}
        </>} />
      <ErrorBox error={err} />
      <div className="grid-2 side-right">
        <div className="stack">
          <Card title={isInv ? 'Informations de facturation' : 'Informations du devis'}>
            <Info items={[['Émetteur', `${app.company.name} — ${d.site_name}`], ['Client', <><Link to={`/clients/${d.client_id}`}>{d.client_name}</Link>{d.contact_name ? ` — ${d.contact_name}` : ''}{d.client_address && <><br />{d.client_address}</>}</>],
              ['Date d’émission', dfr(d.issue_date)], [isInv ? 'Échéance' : 'Valable jusqu’au', dfr(d.due_date)],
              d.order_id && ['Commande associée', <Link to={`/commandes/${d.order_id}`}>{d.order_number || 'Commande'}</Link>],
              d.source_quote_id && ['Devis d’origine', <Link to={`/facturation/${d.source_quote_id}`}>Voir le devis</Link>]]} />
          </Card>
          <Card title="Lignes" actions={<span className="muted small">{lines.length} poste{lines.length > 1 ? 's' : ''}</span>} pad={false}>
            <div className="table-wrap"><table>
              <thead><tr><th>Désignation</th><th className="num">Quantité</th><th className="num">Prix unitaire</th><th className="num">Montant HT</th></tr></thead>
              <tbody>
                {lines.map((l, i) => <tr key={i}><td>{l.designation}</td><td className="num">{num(l.quantity)}</td><td className="num nowrap">{fcfa(l.unit_price)}</td><td className="num nowrap">{fcfa(l.total_ht)}</td></tr>)}
                <tr><td colSpan={3} className="num">Sous-total HT</td><td className="num nowrap">{fcfa(d.subtotal_ht)}</td></tr>
                <tr><td colSpan={3} className="num">TVA {num(d.tva_rate)} %</td><td className="num nowrap">{fcfa(d.tva_amount)}</td></tr>
                <tr className="total"><td colSpan={3} className="num">Total TTC</td><td className="num nowrap">{fcfa(d.total_ttc)}</td></tr>
                {isInv && balance && <><tr><td colSpan={3} className="num">Déjà réglé</td><td className="num nowrap">{fcfa(balance.paid)}</td></tr>
                  <tr className="total"><td colSpan={3} className="num">Reste à payer</td><td className={`num nowrap ${balance.due > 0 ? 'tone-red' : ''}`}>{fcfa(balance.due)}</td></tr></>}
              </tbody>
            </table></div>
          </Card>
          {d.notes && <Card title="Notes du document"><p className="pre">{d.notes}</p></Card>}
        </div>
        <div className="stack">
          {isInv && d.status !== 'brouillon' && <Card title="Historique des paiements">
            {payments.length === 0 ? <p className="muted">Aucun paiement enregistré.</p> :
              <ul className="timeline">{payments.map((p) => <li key={p.id}><strong>{fcfa(p.amount)}</strong><span>{dfr(p.paid_at)} · {METHODS[p.method]}{p.reference ? ` · ${p.reference}` : ''}{p.note ? ` · ${p.note}` : ''}</span>
                {app.can('payments.cancel') && <button type="button" className="linkbtn danger" onClick={() => act('c' + p.id, async () => { const reason = prompt('Motif de l’annulation de ce paiement :'); if (!reason) return; await api('payments', 'cancel', { body: { id: p.id, reason } }); reload(); })}>Annuler</button>}</li>)}</ul>}
          </Card>}
          {!isInv && d.status !== 'brouillon' && <Card title="Suite du devis">
            {derived.length > 0 && <ul className="plain">{derived.map((x) => <li key={x.kind + x.id}><Link to={x.kind === 'commande' ? `/commandes/${x.id}` : `/facturation/${x.id}`}>{x.kind === 'commande' ? 'Commande' : 'Facture'} {x.number || '(brouillon)'}</Link></li>)}</ul>}
            {canWrite && ['emis', 'accepte', 'refuse'].includes(d.status) && <div className="row">
              {d.status !== 'accepte' && <Button icon={Check} busy={busy === 'acc'} onClick={() => act('acc', async () => { await api('docs', 'quote_status', { body: { id: d.id, status: 'accepte' } }); reload(); })}>Accepté par le client</Button>}
              {d.status !== 'refuse' && <Button icon={X} busy={busy === 'ref'} onClick={() => act('ref', async () => { await api('docs', 'quote_status', { body: { id: d.id, status: 'refuse' } }); reload(); })}>Refusé</Button>}
            </div>}
          </Card>}
          <Card title="Notes internes">
            <Notes notes={notes} placeholder="Suivi pour l’équipe (non imprimé)…" onAdd={async (body) => { await api('docs', 'note', { body: { id: d.id, body } }); reload(); }} />
          </Card>
          {canWrite && d.status !== 'annule' && (!isInv || d.status === 'brouillon' || (balance && balance.paid === 0)) &&
            <Button variant="danger" icon={d.status === 'brouillon' ? Trash2 : XCircle} busy={busy === 'cancel'} onClick={() => act('cancel', async () => {
              if (!confirm(d.status === 'brouillon' ? 'Supprimer ce brouillon ?' : `Annuler ${isInv ? 'cette facture' : 'ce devis'} ? Le numéro reste utilisé et le document est marqué « annulé ».`)) return;
              const r = await api('docs', 'cancel', { body: { id: d.id } }); if (r.deleted) navigate('/facturation'); else reload();
            })}>{d.status === 'brouillon' ? 'Supprimer le brouillon' : isInv ? 'Annuler la facture' : 'Annuler le devis'}</Button>}
        </div>
      </div>
      {pay && <PaymentModal title={`Paiement — ${d.number}`} max={balance.due} target={{ invoice_id: d.id }} onClose={() => setPay(false)} onDone={() => { setPay(false); reload(); }} />}
      {remind && (() => {
        const text = reminderText(d, balance, app.company); const phone = (d.client_phone || '').replace(/[^\d]/g, '');
        return (
          <Modal title="Envoyer un rappel de paiement" onClose={() => setRemind(false)}>
            <div className="stack">
              <label htmlFor="rt" className="muted small">Message (modifiable dans l’application d’envoi)</label>
              <textarea id="rt" rows={9} readOnly value={text} />
              <p className="muted small">Joignez le PDF de la facture si besoin : <a href={`${pdf}&download=1`}>télécharger le PDF</a>.</p>
              <div className="row-end">
                {d.client_email && <a className="btn btn-secondary" href={`mailto:${d.client_email}?subject=${encodeURIComponent(`Rappel — facture ${d.number}`)}&body=${encodeURIComponent(text)}`}><Mail size={18} aria-hidden="true" /><span>Par e-mail</span></a>}
                <a className="btn btn-primary" target="_blank" rel="noopener noreferrer" href={`https://wa.me/${phone.length === 8 ? '228' + phone : phone}?text=${encodeURIComponent(text)}`}><MessageCircle size={18} aria-hidden="true" /><span>Par WhatsApp</span></a>
              </div>
              {!phone && <p className="muted small">Ce client n’a pas de numéro : WhatsApp vous laissera choisir le destinataire.</p>}
            </div>
          </Modal>
        );
      })()}
    </>
  );
}
