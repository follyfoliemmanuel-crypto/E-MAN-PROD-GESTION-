import React, { useEffect, useRef, useState } from 'react';
import { Plus, Users, Pencil, Printer, Phone, Mail, MapPin } from 'lucide-react';
import { api, fcfa, dfr } from '../lib.js';
import { useApp, useData, PageHead, Button, Card, Kpi, Link, navigate, Loading, ErrorBox, Field, Modal, Empty, Pager, Notes, OrderBadge, PayBadge } from '../ui.jsx';

export function ClientForm({ client, onClose, onSaved }) {
  const app = useApp();
  const [f, setF] = useState(() => ({ kind: 'pro', name: '', contact_name: '', phone: '', email: '', address: '', nif: '', rccm: '', payment_terms_days: '', ...(client || {}) }));
  const [err, setErr] = useState(null); const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const save = async (e) => {
    e.preventDefault(); setBusy(true); setErr(null);
    const body = { ...f, payment_terms_days: f.payment_terms_days === '' || f.payment_terms_days === null ? null : Number(f.payment_terms_days), site_id: client ? undefined : app.defaultSite };
    try { const r = await api('clients', client ? 'update' : 'create', { body: client ? { ...body, id: client.id } : body }); onSaved(client ? client.id : r.id); } catch (x) { setErr(x); setBusy(false); }
  };
  return (
    <Modal title={client ? 'Modifier le client' : 'Nouveau client'} onClose={onClose} wide>
      <form onSubmit={save} className="stack">
        <fieldset className="radios"><legend>Type de client</legend>
          {[['pro', 'Professionnel'], ['particulier', 'Particulier']].map(([v, l]) => <label key={v} className={`radio ${f.kind === v ? 'on' : ''}`}><input type="radio" name="kind" value={v} checked={f.kind === v} onChange={set('kind')} /> {l}</label>)}
        </fieldset>
        <div className="grid-f">
          <Field label={f.kind === 'pro' ? 'Entreprise' : 'Nom complet'} required><input value={f.name} onChange={set('name')} maxLength={160} /></Field>
          <Field label="Contact principal"><input value={f.contact_name} onChange={set('contact_name')} maxLength={120} /></Field>
          <Field label="Téléphone / WhatsApp"><input type="tel" value={f.phone} onChange={set('phone')} placeholder="+228 …" maxLength={40} /></Field>
          <Field label="E-mail"><input type="email" value={f.email} onChange={set('email')} maxLength={160} /></Field>
          <Field label="Adresse" className="span-2"><input value={f.address} onChange={set('address')} maxLength={300} /></Field>
          {f.kind === 'pro' && <Field label="NIF"><input value={f.nif} onChange={set('nif')} maxLength={60} /></Field>}
          {f.kind === 'pro' && <Field label="RCCM"><input value={f.rccm} onChange={set('rccm')} maxLength={60} /></Field>}
          <Field label="Délai de paiement (jours)" hint="Vide = délai par défaut des paramètres."><input type="number" min="0" max="365" value={f.payment_terms_days ?? ''} onChange={set('payment_terms_days')} /></Field>
        </div>
        <ErrorBox error={err} />
        <div className="row-end"><Button onClick={onClose}>Annuler</Button><Button type="submit" variant="primary" busy={busy}>{client ? 'Enregistrer' : 'Créer le client'}</Button></div>
      </form>
    </Modal>
  );
}

// Sélection d'un client avec recherche (et création rapide)
export function ClientPicker({ value, label, onChange, error }) {
  const app = useApp();
  const [term, setTerm] = useState(label || ''); const [opts, setOpts] = useState([]); const [open, setOpen] = useState(false); const [create, setCreate] = useState(false);
  const box = useRef(null);
  useEffect(() => { setTerm(label || ''); }, [label]);
  useEffect(() => {
    if (!open) return;
    const t = setTimeout(() => api('clients', 'options', { query: { q: term === label ? '' : term } }).then(setOpts).catch(() => setOpts([])), 200);
    return () => clearTimeout(t);
  }, [term, open]);
  useEffect(() => { const f = (e) => { if (!box.current?.contains(e.target)) { setOpen(false); setTerm(label || ''); } }; document.addEventListener('mousedown', f); return () => document.removeEventListener('mousedown', f); }, [label]);
  const pick = (c) => { onChange(c.id, c.name + (c.contact_name ? ` — ${c.contact_name}` : '')); setOpen(false); };
  return (
    <div className="picker" ref={box}>
      <Field label="Client" required error={error}>
        <input value={term} onChange={(e) => { setTerm(e.target.value); setOpen(true); }} onFocus={() => setOpen(true)} placeholder="Rechercher un client…" role="combobox" aria-expanded={open} autoComplete="off" />
      </Field>
      {open && (
        <div className="picker-pop">
          {opts.map((c) => <button type="button" key={c.id} className={`search-item ${c.id === value ? 'on' : ''}`} onClick={() => pick(c)}><strong>{c.name}</strong><span>{[c.contact_name, c.phone].filter(Boolean).join(' · ')}</span></button>)}
          {opts.length === 0 && <p className="muted pad">Aucun client trouvé.</p>}
          {app.can('clients.write') && <button type="button" className="search-item add" onClick={() => { setOpen(false); setCreate(true); }}><Plus size={16} aria-hidden="true" /> Nouveau client{term && term !== label ? ` « ${term} »` : ''}</button>}
        </div>
      )}
      {create && <ClientForm client={term && term !== label ? { name: term, kind: 'pro' } : null} onClose={() => setCreate(false)}
        onSaved={async (id) => { setCreate(false); const c = (await api('clients', 'get', { query: { id } })).client; pick(c); }} />}
    </div>
  );
}

export function ClientsList() {
  const app = useApp();
  const [term, setTerm] = useState(''); const [debt, setDebt] = useState(false); const [offset, setOffset] = useState(0); const [create, setCreate] = useState(false);
  const [qd, setQd] = useState('');
  useEffect(() => { const t = setTimeout(() => { setQd(term); setOffset(0); }, 250); return () => clearTimeout(t); }, [term]);
  const { data, error, loading, reload } = useData(() => api('clients', 'list', { query: { q: qd, debt: debt ? 1 : '', offset, limit: 25, site: app.site } }), [qd, debt, offset, app.site]);
  const money = app.can('money.read');
  return (
    <>
      <PageHead title="Clients" sub="Répertoire des clients professionnels et particuliers"
        actions={app.can('clients.write') && <Button variant="primary" icon={Plus} onClick={() => setCreate(true)}>Nouveau client</Button>} />
      <Card pad={false}>
        <div className="filters">
          <label className="sr" htmlFor="cq">Rechercher un client</label>
          <input id="cq" type="search" className="grow" placeholder="Rechercher un client, téléphone ou e-mail…" value={term} onChange={(e) => setTerm(e.target.value)} />
          {money && <div className="seg" role="group" aria-label="Filtre">
            <button type="button" className={!debt ? 'on' : ''} aria-pressed={!debt} onClick={() => { setDebt(false); setOffset(0); }}>Tous les clients</button>
            <button type="button" className={debt ? 'on' : ''} aria-pressed={debt} onClick={() => { setDebt(true); setOffset(0); }}>Avec solde impayé</button>
          </div>}
        </div>
        <ErrorBox error={error} retry={reload} />
        {loading && !data ? <Loading /> : data && data.items.length === 0 ? <Empty icon={Users} title={qd || debt ? 'Aucun client ne correspond' : 'Aucun client pour l’instant'} /> : data && (
          <div className="table-wrap"><table>
            <thead><tr><th>Client / entreprise</th><th>Contact principal</th><th>Téléphone</th><th>E-mail</th><th className="num">Commandes</th>{money && <th className="num">Total facturé</th>}{money && <th className="num">Solde dû</th>}</tr></thead>
            <tbody>{data.items.map((c) => (
              <tr key={c.id} className="clickable" onClick={() => navigate(`/clients/${c.id}`)}>
                <td><Link to={`/clients/${c.id}`} className="strong-link">{c.name}</Link></td><td>{c.contact_name || '—'}</td><td className="nowrap">{c.phone || '—'}</td><td>{c.email || '—'}</td>
                <td className="num">{c.orders_count}</td>{money && <td className="num">{fcfa(c.total_billed)}</td>}{money && <td className={`num strong ${c.balance_due > 0 ? 'tone-red' : ''}`}>{fcfa(c.balance_due)}</td>}
              </tr>))}</tbody>
          </table></div>
        )}
        {data && <div className="card-body"><Pager total={data.total} limit={25} offset={offset} onChange={setOffset} label="clients" /></div>}
      </Card>
      {create && <ClientForm onClose={() => setCreate(false)} onSaved={(id) => navigate(`/clients/${id}`)} />}
    </>
  );
}

export function ClientDetail({ id }) {
  const app = useApp();
  const { data, error, loading, reload } = useData(() => api('clients', 'get', { query: { id, site: app.site } }), [id, app.site]);
  const [edit, setEdit] = useState(false);
  if (loading && !data) return <Loading />;
  if (error) return <ErrorBox error={error} retry={reload} />;
  const { client: c, orders, invoices, notes, stats } = data; const money = app.can('money.read');
  return (
    <>
      <PageHead crumbs={[['Clients', '/clients'], [c.name]]} title={c.name} sub={c.kind === 'pro' ? 'Client professionnel' : 'Client particulier'}
        actions={<>
          {app.can('clients.write') && <Button icon={Pencil} onClick={() => setEdit(true)}>Modifier</Button>}
          {app.can('orders.write') && <Button variant="primary" icon={Plus} onClick={() => navigate(`/commandes/nouvelle?client=${c.id}`)}>Nouvelle commande</Button>}
        </>} />
      <div className="kpis three">
        {money && <Kpi label="Total facturé" value={fcfa(stats.total_billed)} />}
        <Kpi label="Commandes passées" value={`${stats.orders_count} commande${stats.orders_count > 1 ? 's' : ''}`} />
        {money && <Kpi label="Solde dû (impayé)" value={fcfa(stats.balance_due)} tone={stats.balance_due > 0 ? 'red' : ''} />}
      </div>
      <div className="grid-2 side-right">
        <div className="stack">
          <Card title="Historique des commandes" actions={<span className="muted small">{orders.length} au total</span>} pad={false}>
            {orders.length === 0 ? <Empty title="Aucune commande" /> : <div className="table-wrap"><table>
              <thead><tr><th>N° commande</th><th>Description</th><th>Date</th>{money && <th className="num">Montant TTC</th>}<th>Statut</th></tr></thead>
              <tbody>{orders.map((o) => <tr key={o.id} className="clickable" onClick={() => navigate(`/commandes/${o.id}`)}>
                <td><Link to={`/commandes/${o.id}`} className="strong-link">{o.number}</Link></td><td>{o.quantity} × {o.service_type}{o.material ? ` — ${o.material}` : ''}</td><td>{dfr(o.order_date)}</td>
                {money && <td className="num">{fcfa(o.total_ttc)}</td>}<td><OrderBadge s={o.status} /></td></tr>)}</tbody>
            </table></div>}
          </Card>
          {app.can('docs.read') && <Card title="Factures & paiements" actions={<Link to={`/facturation?client=${c.id}`}>Voir tout</Link>} pad={false}>
            {invoices.length === 0 ? <Empty title="Aucune facture" /> : <div className="table-wrap"><table>
              <thead><tr><th>N° facture</th><th>Échéance</th><th className="num">Montant TTC</th><th className="num">Reste dû</th><th>Statut</th></tr></thead>
              <tbody>{invoices.map((i) => <tr key={i.id} className="clickable" onClick={() => navigate(`/facturation/${i.id}`)}>
                <td><Link to={`/facturation/${i.id}`} className="strong-link">{i.number}</Link></td><td>{dfr(i.due_date)}</td><td className="num">{fcfa(i.total_ttc)}</td>
                <td className={`num strong ${i.due > 0 ? 'tone-red' : ''}`}>{fcfa(i.due)}</td><td><PayBadge s={i.pay_status} /></td></tr>)}</tbody>
            </table></div>}
          </Card>}
        </div>
        <div className="stack">
          <Card title="Coordonnées & informations">
            <dl className="dl">
              <dt>Contact principal</dt><dd>{c.contact_name || '—'}</dd>
              <dt>Téléphone</dt><dd>{c.phone ? <a href={`tel:${c.phone.replace(/\s/g, '')}`}><Phone size={14} aria-hidden="true" /> {c.phone}</a> : '—'}</dd>
              <dt>E-mail</dt><dd>{c.email ? <a href={`mailto:${c.email}`}><Mail size={14} aria-hidden="true" /> {c.email}</a> : '—'}</dd>
              <dt>Adresse</dt><dd>{c.address || '—'}</dd>
              {c.kind === 'pro' && <><dt>NIF / RCCM</dt><dd>{[c.nif, c.rccm].filter(Boolean).join(' / ') || '—'}</dd></>}
              <dt>Délai de paiement</dt><dd>{c.payment_terms_days != null ? `${c.payment_terms_days} jours` : 'Par défaut'}</dd>
              <dt>Date d’ajout</dt><dd>{dfr(c.created_at)}</dd>
            </dl>
          </Card>
          <Card title="Notes client">
            <Notes notes={notes} placeholder="Préférences d’impression, conditions de paiement…" onAdd={async (body) => { await api('clients', 'note', { body: { id: c.id, body } }); reload(); }} />
          </Card>
        </div>
      </div>
      {edit && <ClientForm client={c} onClose={() => setEdit(false)} onSaved={() => { setEdit(false); reload(); }} />}
    </>
  );
}
