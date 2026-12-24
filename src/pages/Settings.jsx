import React, { useEffect, useState } from 'react';
import { Plus, Save, KeyRound, Pencil, Copy, Check } from 'lucide-react';
import { api, fcfa, dtfr, initials } from '../lib.js';
import { useApp, useData, PageHead, Button, Card, Loading, ErrorBox, Field, Modal, Tabs } from '../ui.jsx';

function Saver({ onSave, children }) {
  const [busy, setBusy] = useState(false); const [err, setErr] = useState(null); const [ok, setOk] = useState(false);
  return (
    <form className="stack" onSubmit={async (e) => { e.preventDefault(); setBusy(true); setErr(null); setOk(false); try { await onSave(); setOk(true); } catch (x) { setErr(x); } setBusy(false); }}>
      {children}
      <ErrorBox error={err} />
      {ok && <p className="alert alert-ok" role="status">Modifications enregistrées.</p>}
      <div className="row-end"><Button type="submit" variant="primary" icon={Save} busy={busy}>Enregistrer les modifications</Button></div>
    </form>
  );
}

function UserModal({ user, sites, roles, onClose, onDone }) {
  const [f, setF] = useState(() => ({ name: '', email: '', role: 'accueil', active: true, ...(user || {}), site_id: user?.site_id ? String(user.site_id) : '' }));
  const [err, setErr] = useState(null); const [busy, setBusy] = useState(false); const [temp, setTemp] = useState(null);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
  if (temp) return (
    <Modal title="Mot de passe provisoire" onClose={() => onDone()}>
      <div className="stack">
        <p>Communiquez ce mot de passe à <strong>{f.name}</strong> en main propre ou par téléphone. Il ne sera plus affiché ensuite. La personne devra le changer à sa première connexion.</p>
        <p className="temp-pw">{temp}</p>
        <div className="row-end"><Button icon={Copy} onClick={() => navigator.clipboard?.writeText(temp)}>Copier</Button><Button variant="primary" onClick={() => onDone()}>J’ai noté le mot de passe</Button></div>
      </div>
    </Modal>
  );
  return (
    <Modal title={user ? 'Modifier l’utilisateur' : 'Nouvel utilisateur'} onClose={onClose}>
      <form className="stack" onSubmit={async (e) => { e.preventDefault(); setBusy(true); setErr(null);
        try {
          const body = { name: f.name, role: f.role, site_id: f.site_id ? Number(f.site_id) : null };
          if (user) { await api('settings', 'user_update', { body: { ...body, id: user.id, active: f.active } }); onDone(); }
          else { const r = await api('settings', 'user_create', { body: { ...body, email: f.email } }); setTemp(r.temp_password); }
        } catch (x) { setErr(x); } setBusy(false); }}>
        <Field label="Nom complet" required><input value={f.name} onChange={set('name')} maxLength={120} /></Field>
        {!user && <Field label="E-mail (identifiant)" required><input type="email" value={f.email} onChange={set('email')} maxLength={200} /></Field>}
        <Field label="Rôle" required><select value={f.role} onChange={set('role')}>{Object.entries(roles).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
        {f.role !== 'gerant' && <Field label="Site" hint="« Tous les sites » donne accès au siège et à l’annexe."><select value={f.site_id} onChange={set('site_id')}><option value="">Tous les sites</option>{sites.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>}
        {user && <label className="check"><input type="checkbox" checked={f.active} onChange={set('active')} /> Compte actif</label>}
        <ErrorBox error={err} />
        <div className="row-end"><Button onClick={onClose}>Annuler</Button><Button type="submit" variant="primary" busy={busy}>{user ? 'Enregistrer' : 'Créer le compte'}</Button></div>
      </form>
    </Modal>
  );
}

function Requests({ data, reload }) {
  const [open, setOpen] = useState(null); const [role, setRole] = useState('accueil'); const [site, setSite] = useState(''); const [busy, setBusy] = useState(''); const [err, setErr] = useState(null);
  const run = async (k, action, body) => { setBusy(k); setErr(null); try { await api('settings', action, { body }); setOpen(null); reload(); } catch (x) { setErr(x); } setBusy(''); };
  return (
    <Card title="Demandes de compte à valider">
      <p className="muted small">Validez seulement les personnes que vous connaissez. Elles n’ont aucun accès pour l’instant.</p>
      {!open && <ErrorBox error={err} />}
      {data.requests.map((r) => (
        <div className="export-row" key={r.id}><div><p className="strong">{r.name}</p><p className="muted small">{[r.email, r.phone, r.site_name, `demandé le ${dtfr(r.created_at)}`].filter(Boolean).join(' · ')}</p></div>
          <Button disabled={!!busy} busy={busy === 'x' + r.id} onClick={() => confirm(`Refuser la demande de ${r.name} ?`) && run('x' + r.id, 'request_refuse', { id: r.id })}>Refuser</Button>
          <Button variant="primary" icon={Check} disabled={!!busy} onClick={() => { setErr(null); setRole('accueil'); setSite(r.site_id ? String(r.site_id) : ''); setOpen(r); }}>Valider</Button></div>))}
      {open && <Modal title={`Valider le compte de ${open.name}`} onClose={() => setOpen(null)}>
        <form className="stack" onSubmit={(e) => { e.preventDefault(); run('ok', 'request_approve', { id: open.id, role, site_id: site ? Number(site) : null }); }}>
          <Field label="Rôle" required hint={ROLE_HELP[role]}><select value={role} onChange={(e) => setRole(e.target.value)}>{Object.entries(data.roles).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
          {role !== 'gerant' && <Field label="Site" hint="« Tous les sites » donne accès au siège et à l’annexe."><select value={site} onChange={(e) => setSite(e.target.value)}><option value="">Tous les sites</option>{data.sites.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>}
          <ErrorBox error={err} />
          <div className="row-end"><Button onClick={() => setOpen(null)}>Annuler</Button><Button type="submit" variant="primary" busy={busy === 'ok'}>Donner l’accès</Button></div>
        </form></Modal>}
    </Card>
  );
}

const ROLE_HELP = {
  gerant: 'Tout, y compris paramètres, utilisateurs et annulation de paiements.',
  facturation: 'Clients, commandes, devis, factures et paiements.',
  accueil: 'Clients, commandes, devis et encaissements ; pas de factures.',
  atelier: 'Commandes (sans les montants), statuts de production et stock.',
};

export default function Settings() {
  const app = useApp();
  const [tab, setTab] = useState(() => (new URLSearchParams(location.search).get('section') === 'users' ? 'users' : 'company'));
  const { data, error, loading, reload } = useData(() => api('settings', 'all'), []);
  const [co, setCo] = useState(null); const [bi, setBi] = useState(null); const [userM, setUserM] = useState(null); const [temp, setTemp] = useState(null);
  useEffect(() => { if (data) { setCo(data.company); setBi(data.billing); } }, [data]);
  if (loading && !data) return <Loading />;
  if (error) return <ErrorBox error={error} retry={reload} />;
  if (!co || !bi) return <Loading />;
  const sc = (k) => (e) => setCo({ ...co, [k]: e.target.value });
  const sb = (k) => (e) => setBi({ ...bi, [k]: e.target.type === 'checkbox' ? e.target.checked : k.endsWith('_prefix') ? e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '') : e.target.value });
  return (
    <>
      <PageHead title="Paramètres" sub="Configuration de l’entreprise, de la facturation et des utilisateurs" />
      <Tabs label="Section" value={tab} onChange={setTab} tabs={[['company', 'Entreprise'], ['billing', 'Facturation & TVA'], ['users', `Utilisateurs & rôles${data.requests?.length ? ` (${data.requests.length})` : ''}`], ['sites', 'Sites']]} />
      {tab === 'company' && <Card title="Identité de l’entreprise">
        <Saver onSave={async () => { await api('settings', 'company', { body: co }); app.reloadSession(); }}>
          <div className="grid-f">
            <Field label="Nom de l’entreprise" required><input value={co.name || ''} onChange={sc('name')} /></Field>
            <Field label="Slogan"><input value={co.slogan || ''} onChange={sc('slogan')} /></Field>
            <Field label="Téléphone"><input value={co.phone || ''} onChange={sc('phone')} /></Field>
            <Field label="E-mail"><input type="email" value={co.email || ''} onChange={sc('email')} /></Field>
            <Field label="Adresse" className="span-2"><input value={co.address || ''} onChange={sc('address')} /></Field>
            <Field label="NIF"><input value={co.nif || ''} onChange={sc('nif')} /></Field>
            <Field label="RCCM"><input value={co.rccm || ''} onChange={sc('rccm')} /></Field>
            <Field label="Site web"><input value={co.website || ''} onChange={sc('website')} /></Field>
          </div>
        </Saver>
      </Card>}
      {tab === 'billing' && <Card title="Préférences de facturation">
        <Saver onSave={async () => { await api('settings', 'billing', { body: { ...bi, tva_rate: Number(bi.tva_rate), due_days: Number(bi.due_days), quote_valid_days: Number(bi.quote_valid_days) } }); app.reloadSession(); }}>
          <div className="grid-f">
            <label className="check span-2"><input type="checkbox" checked={bi.apply_tva !== false} onChange={sb('apply_tva')} /> Appliquer la TVA par défaut sur les nouvelles commandes</label>
            <Field label="Taux de TVA par défaut (%)"><input type="number" min="0" max="100" step="0.01" value={bi.tva_rate} onChange={sb('tva_rate')} /></Field>
            <Field label="Devise"><input value="FCFA (XOF)" disabled /></Field>
            <Field label="Préfixe des commandes" hint={`Exemple : ${bi.order_prefix}-${new Date().getFullYear()}-0001`}><input value={bi.order_prefix} onChange={sb('order_prefix')} maxLength={8} /></Field>
            <Field label="Préfixe des factures" hint={`Exemple : ${bi.invoice_prefix}-${new Date().getFullYear()}-0001`}><input value={bi.invoice_prefix} onChange={sb('invoice_prefix')} maxLength={8} /></Field>
            <Field label="Préfixe des devis"><input value={bi.quote_prefix} onChange={sb('quote_prefix')} maxLength={8} /></Field>
            <Field label="Délai de paiement par défaut (jours)"><input type="number" min="0" max="365" value={bi.due_days} onChange={sb('due_days')} /></Field>
            <Field label="Validité des devis (jours)"><input type="number" min="1" max="365" value={bi.quote_valid_days} onChange={sb('quote_valid_days')} /></Field>
            <Field label="Pied de page des factures" className="span-2"><input value={bi.invoice_footer || ''} onChange={sb('invoice_footer')} maxLength={300} /></Field>
          </div>
          <p className="muted small">Aperçu montant : {fcfa(153400)}. Changer un préfixe n’affecte que les prochains numéros.</p>
        </Saver>
      </Card>}
      {tab === 'users' && data.requests?.length > 0 && <Requests data={data} reload={reload} />}
      {tab === 'users' && <Card title="Équipe & accès" actions={<Button variant="primary" icon={Plus} onClick={() => setUserM({})}>Nouvel utilisateur</Button>} pad={false}>
        <div className="table-wrap"><table>
          <thead><tr><th>Utilisateur</th><th>Rôle</th><th>Site</th><th>Dernière connexion</th><th>Statut</th><th><span className="sr">Actions</span></th></tr></thead>
          <tbody>{data.users.map((u) => <tr key={u.id}>
            <td><span className="who"><span className="avatar sm" aria-hidden="true">{initials(u.name)}</span><span><strong>{u.name}</strong><br /><span className="muted small">{u.email}</span></span></span></td>
            <td>{data.roles[u.role]}</td><td>{u.site_name || 'Tous les sites'}</td><td>{dtfr(u.last_login_at)}</td>
            <td>{u.active ? <span className="badge badge-green">Actif</span> : <span className="badge badge-grey">Désactivé</span>}{u.must_change_password && u.active && <span className="badge badge-amber">Mot de passe provisoire</span>}</td>
            <td className="nowrap"><button type="button" className="icon-btn" aria-label={`Modifier ${u.name}`} onClick={() => setUserM(u)}><Pencil size={18} /></button>
              {u.id !== app.user.id && <button type="button" className="icon-btn" aria-label={`Réinitialiser le mot de passe de ${u.name}`} onClick={async () => { if (!confirm(`Générer un nouveau mot de passe provisoire pour ${u.name} ? Ses sessions seront fermées.`)) return; const r = await api('settings', 'user_reset', { body: { id: u.id } }); setTemp({ name: u.name, pw: r.temp_password }); reload(); }}><KeyRound size={18} /></button>}</td>
          </tr>)}</tbody>
        </table></div>
        <div className="card-body"><h3 className="h3">Rôles</h3><ul className="plain">{Object.entries(data.roles).map(([k, l]) => <li key={k}><strong>{l}</strong> — {ROLE_HELP[k]}</li>)}</ul></div>
      </Card>}
      {tab === 'sites' && <div className="grid-2">{data.sites.map((s) => <SiteCard key={s.id} site={s} onSaved={() => { reload(); app.reloadSession(); }} />)}</div>}
      {userM && <UserModal user={userM.id ? userM : null} sites={data.sites} roles={data.roles} onClose={() => setUserM(null)} onDone={() => { setUserM(null); reload(); }} />}
      {temp && <Modal title="Nouveau mot de passe provisoire" onClose={() => setTemp(null)}><div className="stack"><p>Pour <strong>{temp.name}</strong> (à communiquer en main propre, il ne sera plus affiché) :</p><p className="temp-pw">{temp.pw}</p><div className="row-end"><Button variant="primary" onClick={() => setTemp(null)}>J’ai noté le mot de passe</Button></div></div></Modal>}
    </>
  );
}

function SiteCard({ site, onSaved }) {
  const [f, setF] = useState(site);
  return (
    <Card title={site.code === 'siege' ? 'Siège' : 'Annexe'}>
      <Saver onSave={async () => { await api('settings', 'site', { body: f }); onSaved(); }}>
        <Field label="Nom affiché" required><input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="Adresse"><input value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} /></Field>
        <Field label="Téléphone (imprimé sur les factures du site)"><input value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
      </Saver>
    </Card>
  );
}
