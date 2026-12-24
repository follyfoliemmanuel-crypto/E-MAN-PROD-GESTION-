import React, { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { LayoutDashboard, Printer, ReceiptText, Users, Archive, Settings as Cog, Search, LogOut, KeyRound, Menu, X, Building2, FileSpreadsheet, ClipboardList } from 'lucide-react';
import { api, setUnauthorizedHandler, initials } from './lib.js';
import { AppCtx, Link, navigate, Loading, Modal, Field, Button, ErrorBox, Denied } from './ui.jsx';
import Login from './pages/Login.jsx';

// Chaque page est chargée à la demande : le premier affichage reste léger.
const page = (load, name = 'default') => lazy(() => load().then((m) => ({ default: m[name] })));
const orders = () => import('./pages/Orders.jsx'), clients = () => import('./pages/Clients.jsx'), billing = () => import('./pages/Billing.jsx'), stock = () => import('./pages/Stock.jsx'), reports = () => import('./pages/Reports.jsx');
const Dashboard = page(() => import('./pages/Dashboard.jsx')), Settings = page(() => import('./pages/Settings.jsx')), Excel = page(() => import('./pages/Excel.jsx'));
const OrdersList = page(orders, 'OrdersList'), OrderForm = page(orders, 'OrderForm'), OrderDetail = page(orders, 'OrderDetail');
const ClientsList = page(clients, 'ClientsList'), ClientDetail = page(clients, 'ClientDetail');
const BillingList = page(billing, 'BillingList'), DocForm = page(billing, 'DocForm'), DocDetail = page(billing, 'DocDetail');
const StockList = page(stock, 'StockList'), StockItem = page(stock, 'StockItem');
const ReportsList = page(reports, 'ReportsList'), ReportDetail = page(reports, 'ReportDetail');

const NAV = [
  ['/', 'Tableau de bord', LayoutDashboard],
  ['/commandes', 'Commandes d’impression', Printer],
  ['/facturation', 'Devis & Facturation', ReceiptText, 'docs.read'],
  ['/clients', 'Clients', Users],
  ['/stock', 'Stock & Matières', Archive],
  ['/excel', 'Classeurs Excel', FileSpreadsheet, 'excel.export'],
  ['/rapports', 'Rapports d’activités', ClipboardList, 'reports'],
  ['/parametres', 'Paramètres', Cog, 'settings'],
];

function usePath() {
  const [p, setP] = useState(location.pathname);
  useEffect(() => { const f = () => setP(location.pathname); addEventListener('popstate', f); return () => removeEventListener('popstate', f); }, []);
  return p;
}

function routeFor(path, can) {
  let m;
  const guard = (perm, el) => (can(perm) ? el : <Denied />);
  if (path === '/' || path === '/creer-un-compte') return <Dashboard />;
  if (path === '/commandes') return <OrdersList />;
  if (path === '/commandes/nouvelle') return guard('orders.write', <OrderForm key="new" />);
  if ((m = path.match(/^\/commandes\/(\d+)\/modifier$/))) return guard('orders.write', <OrderForm key={m[1]} id={+m[1]} />);
  if ((m = path.match(/^\/commandes\/(\d+)$/))) return <OrderDetail id={+m[1]} />;
  if (path === '/clients') return <ClientsList />;
  if ((m = path.match(/^\/clients\/(\d+)$/))) return <ClientDetail id={+m[1]} />;
  if (path === '/facturation') return guard('docs.read', <BillingList />);
  if ((m = path.match(/^\/facturation\/nouveau\/(devis|facture)$/))) return guard(m[1] === 'facture' ? 'invoices.write' : 'quotes.write', <DocForm key={m[1]} kind={m[1]} />);
  if ((m = path.match(/^\/facturation\/(\d+)\/modifier$/))) return guard('docs.read', <DocForm key={'e' + m[1]} id={+m[1]} />);
  if ((m = path.match(/^\/facturation\/(\d+)$/))) return guard('docs.read', <DocDetail id={+m[1]} />);
  if (path === '/stock') return <StockList />;
  if ((m = path.match(/^\/stock\/(\d+)$/))) return <StockItem id={+m[1]} />;
  if (path === '/excel') return guard('excel.export', <Excel />);
  if (path === '/rapports') return guard('reports', <ReportsList />);
  if ((m = path.match(/^\/rapports\/(\d+|en-cours)$/))) return guard('reports', <ReportDetail id={m[1]} />);
  if (path === '/parametres') return guard('settings', <Settings />);
  return <div className="empty"><p className="empty-title">Page introuvable</p><Link to="/">Retour au tableau de bord</Link></div>;
}

function GlobalSearch({ site }) {
  const [term, setTerm] = useState(''); const [res, setRes] = useState(null); const [open, setOpen] = useState(false);
  const box = useRef(null);
  useEffect(() => {
    if (term.trim().length < 2) { setRes(null); return; }
    const t = setTimeout(() => api('dashboard', 'search', { query: { q: term, site } }).then(setRes).catch(() => setRes(null)), 250);
    return () => clearTimeout(t);
  }, [term, site]);
  useEffect(() => { const f = (e) => { if (!box.current?.contains(e.target)) setOpen(false); }; document.addEventListener('mousedown', f); return () => document.removeEventListener('mousedown', f); }, []);
  const go = (to) => { setOpen(false); setTerm(''); navigate(to); };
  const groups = res ? [
    ['Commandes', res.orders.map((o) => [`/commandes/${o.id}`, o.number, `${o.client_name} · ${o.service_type}`])],
    ['Clients', res.clients.map((c) => [`/clients/${c.id}`, c.name, [c.contact_name, c.phone].filter(Boolean).join(' · ')])],
    ['Devis & factures', res.docs.map((d) => [`/facturation/${d.id}`, d.number || `${d.kind} brouillon`, d.client_name])],
    ['Stock', res.stock.map((s) => [`/stock/${s.id}`, s.ref, s.name])],
  ].filter(([, items]) => items.length) : [];
  return (
    <div className="search" ref={box}>
      <Search size={18} aria-hidden="true" />
      <label className="sr" htmlFor="gsearch">Rechercher</label>
      <input id="gsearch" type="search" placeholder="Rechercher une commande, un client, un devis…" value={term} autoComplete="off"
        onChange={(e) => { setTerm(e.target.value); setOpen(true); }} onFocus={() => setOpen(true)} />
      {open && res && (
        <div className="search-pop" role="listbox">
          {groups.length === 0 && <p className="muted pad">Aucun résultat pour « {term} ».</p>}
          {groups.map(([g, items]) => (
            <div key={g}><p className="search-group">{g}</p>
              {items.map(([to, a, b]) => <button key={to} type="button" className="search-item" onClick={() => go(to)}><strong>{a}</strong><span>{b}</span></button>)}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function PasswordModal({ onClose, forced }) {
  const [f, setF] = useState({ current: '', next: '', confirm: '' }); const [err, setErr] = useState(null); const [busy, setBusy] = useState(false); const [done, setDone] = useState(false);
  const submit = async (e) => {
    e.preventDefault(); setErr(null);
    if (f.next !== f.confirm) return setErr(new Error('Les deux nouveaux mots de passe ne correspondent pas.'));
    setBusy(true);
    try { await api('auth', 'password', { body: { current: f.current, next: f.next } }); setDone(true); } catch (x) { setErr(x); }
    setBusy(false);
  };
  return (
    <Modal title={forced ? 'Choisissez votre mot de passe' : 'Changer mon mot de passe'} onClose={() => (done || !forced) && onClose(done)}>
      {done ? <><p>Mot de passe changé. Vos autres appareils ont été déconnectés.</p><div className="row-end"><Button variant="primary" onClick={() => onClose(true)}>Continuer</Button></div></> : (
        <form onSubmit={submit} className="stack">
          {forced && <p className="muted">Votre compte utilise un mot de passe provisoire. Remplacez-le par un mot de passe personnel.</p>}
          <Field label={forced ? 'Mot de passe provisoire' : 'Mot de passe actuel'} required><input type="password" autoComplete="current-password" value={f.current} onChange={(e) => setF({ ...f, current: e.target.value })} /></Field>
          <Field label="Nouveau mot de passe" required hint="10 caractères minimum, avec des lettres et des chiffres."><input type="password" autoComplete="new-password" value={f.next} onChange={(e) => setF({ ...f, next: e.target.value })} /></Field>
          <Field label="Confirmer le nouveau mot de passe" required><input type="password" autoComplete="new-password" value={f.confirm} onChange={(e) => setF({ ...f, confirm: e.target.value })} /></Field>
          <ErrorBox error={err} />
          <div className="row-end"><Button type="submit" variant="primary" busy={busy}>Enregistrer</Button></div>
        </form>
      )}
    </Modal>
  );
}

export default function App() {
  const [session, setSession] = useState(undefined);
  const [site, setSiteState] = useState(() => { try { return localStorage.getItem('ep_site') || ''; } catch { return ''; } });
  const [menu, setMenu] = useState(false); const [navOpen, setNavOpen] = useState(false); const [pw, setPw] = useState(false);
  const path = usePath();
  const load = () => api('auth', 'me').then(setSession).catch((e) => setSession({ user: null, offline: true, message: e.message }));
  useEffect(() => { load(); setUnauthorizedHandler(() => setSession((s) => ({ ...(s || {}), user: null }))); }, []);
  useEffect(() => { setNavOpen(false); setMenu(false); }, [path]);
  const setSite = (v) => { setSiteState(v); try { localStorage.setItem('ep_site', v); } catch { /* */ } };

  const ctx = useMemo(() => {
    if (!session?.user) return null;
    const perms = new Set(session.permissions);
    const sites = session.sites;
    const effSite = session.user.site_id ? String(session.user.site_id) : (sites.some((s) => String(s.id) === site) ? site : '');
    return { ...session, can: (p) => perms.has(p), site: effSite, setSite, reloadSession: load,
      siteName: (id) => sites.find((s) => s.id === id)?.name || '', defaultSite: Number(effSite) || session.user.site_id || sites[0]?.id };
  }, [session, site]);

  if (session === undefined) return <Loading />;
  if (!session.user) return <Login info={session} onDone={load} />;

  if (session.user.must_change_password) return <PasswordModal forced onClose={(changed) => { if (changed) load(); }} />;

  const logout = async () => { await api('auth', 'logout', { body: {} }).catch(() => {}); setSession({ needsSetup: false, user: null }); history.replaceState({}, '', '/'); };
  const u = session.user;
  const active = (to) => (to === '/' ? path === '/' : path.startsWith(to));

  return (
    <AppCtx.Provider value={ctx}>
      <a href="#main" className="skip">Aller au contenu</a>
      <div className={`shell ${navOpen ? 'nav-open' : ''}`}>
        <aside className="side">
          <div className="brand"><img src="/logo.png" alt="E-MAN PROD" /><p>Gestion d’imprimerie</p></div>
          <nav aria-label="Navigation principale">
            {NAV.filter(([, , , p]) => !p || ctx.can(p)).map(([to, label, Icon]) => (
              <Link key={to} to={to} className={`nav ${active(to) ? 'on' : ''}`} aria-current={active(to) ? 'page' : undefined}><Icon size={20} aria-hidden="true" /><span>{label}</span></Link>
            ))}
          </nav>
          <div className="side-foot">
            <Building2 size={18} aria-hidden="true" />
            {u.site_id ? <p>{u.site_name}</p> : (
              <>
                <label className="sr" htmlFor="site-sel">Site affiché</label>
                <select id="site-sel" value={ctx.site} onChange={(e) => setSite(e.target.value)}>
                  <option value="">Tous les sites</option>
                  {session.sites.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
              </>
            )}
          </div>
        </aside>
        <div className="side-scrim" onClick={() => setNavOpen(false)} aria-hidden="true" />
        <div className="main-col">
          <header className="top">
            <button type="button" className="icon-btn burger" onClick={() => setNavOpen(!navOpen)} aria-label="Menu" aria-expanded={navOpen}>{navOpen ? <X size={22} /> : <Menu size={22} />}</button>
            <GlobalSearch site={ctx.site} />
            <div className="user">
              <button type="button" className="user-btn" onClick={() => setMenu(!menu)} aria-expanded={menu} aria-haspopup="menu">
                <span className="avatar" aria-hidden="true">{initials(u.name)}</span>
                <span className="user-txt"><strong>{u.name}</strong><span>{u.role_label}</span></span>
              </button>
              {menu && (
                <div className="menu" role="menu">
                  <button type="button" role="menuitem" onClick={() => { setMenu(false); setPw(true); }}><KeyRound size={16} aria-hidden="true" /> Changer mon mot de passe</button>
                  <button type="button" role="menuitem" onClick={logout}><LogOut size={16} aria-hidden="true" /> Se déconnecter</button>
                </div>
              )}
            </div>
          </header>
          <main id="main" tabIndex={-1}><Suspense fallback={<Loading />}>{routeFor(path, ctx.can)}</Suspense></main>
        </div>
      </div>
      {pw && <PasswordModal onClose={(changed) => { setPw(false); if (changed) load(); }} />}
    </AppCtx.Provider>
  );
}
