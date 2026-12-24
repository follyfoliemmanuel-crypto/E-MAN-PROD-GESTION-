// Composants d'interface communs.
import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import { X, Loader2 } from 'lucide-react';
import { ORDER_STATUS, PAY_STATUS, STOCK_STATUS } from './lib.js';

export const AppCtx = createContext(null);
export const useApp = () => useContext(AppCtx);

export function navigate(to) {
  if (to === location.pathname + location.search) return;
  history.pushState({}, '', to); window.dispatchEvent(new PopStateEvent('popstate')); window.scrollTo(0, 0);
}
export function Link({ to, children, className, ...rest }) {
  return <a href={to} className={className} onClick={(e) => { if (e.metaKey || e.ctrlKey || e.button) return; e.preventDefault(); navigate(to); }} {...rest}>{children}</a>;
}

export function Button({ variant = 'secondary', icon: Icon, busy, children, ...rest }) {
  return (
    <button type="button" className={`btn btn-${variant}`} disabled={busy || rest.disabled} {...rest}>
      {busy ? <Loader2 size={18} className="spin" aria-hidden="true" /> : Icon ? <Icon size={18} aria-hidden="true" /> : null}
      {children && <span>{children}</span>}
    </button>
  );
}

export function Card({ title, actions, children, className = '', pad = true }) {
  return (
    <section className={`card ${className}`}>
      {(title || actions) && <header className="card-head"><h2>{title}</h2>{actions && <div className="card-actions">{actions}</div>}</header>}
      <div className={pad ? 'card-body' : ''}>{children}</div>
    </section>
  );
}

export function PageHead({ title, sub, crumbs, actions }) {
  return (
    <div className="page-head">
      <div>
        {crumbs && <nav className="crumbs" aria-label="Fil d’Ariane">{crumbs.map(([label, to], i) => <span key={i}>{to ? <Link to={to}>{label}</Link> : <span aria-current="page">{label}</span>}{i < crumbs.length - 1 && <span className="sep" aria-hidden="true">›</span>}</span>)}</nav>}
        <h1>{title}</h1>
        {sub && <p className="sub">{sub}</p>}
      </div>
      {actions && <div className="page-actions">{actions}</div>}
    </div>
  );
}

let idSeq = 0;
export function Field({ label, required, hint, error, children, className = '' }) {
  const [id] = useState(() => `f${++idSeq}`);
  const child = React.isValidElement(children) ? React.cloneElement(children, { id, 'aria-invalid': error ? true : undefined, 'aria-describedby': error || hint ? `${id}-h` : undefined }) : children;
  return (
    <div className={`field ${className}`}>
      <label htmlFor={id}>{label}{required && <span className="req" aria-hidden="true"> *</span>}</label>
      {child}
      {(error || hint) && <p id={`${id}-h`} className={error ? 'field-error' : 'field-hint'}>{error || hint}</p>}
    </div>
  );
}

export function Badge({ map, value, children }) {
  const [label, tone] = (map && map[value]) || [children || value, 'grey'];
  return <span className={`badge badge-${tone}`}>{label}</span>;
}
export const OrderBadge = ({ s }) => <Badge map={ORDER_STATUS} value={s} />;
export const PayBadge = ({ s }) => <Badge map={PAY_STATUS} value={s} />;
export const StockBadge = ({ s }) => <Badge map={STOCK_STATUS} value={s} />;

export function Kpi({ label, value, note, tone }) {
  return (
    <div className="kpi">
      <p className="kpi-label">{label}</p>
      <p className={`kpi-value ${tone ? 'tone-' + tone : ''}`}>{value}</p>
      {note && <p className="kpi-note">{note}</p>}
    </div>
  );
}

export function Modal({ title, onClose, children, footer, wide }) {
  const ref = useRef(null);
  useEffect(() => {
    const prev = document.activeElement;
    const el = ref.current; el?.querySelector('input, select, textarea, button:not(.modal-x)')?.focus();
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('keydown', onKey); prev?.focus?.(); };
  }, []);
  return (
    <div className="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={`modal ${wide ? 'modal-wide' : ''}`} role="dialog" aria-modal="true" aria-label={title} ref={ref}>
        <header className="modal-head"><h2>{title}</h2><button type="button" className="modal-x" onClick={onClose} aria-label="Fermer"><X size={20} /></button></header>
        <div className="modal-body">{children}</div>
        {footer && <footer className="modal-foot">{footer}</footer>}
      </div>
    </div>
  );
}

export function Empty({ icon: Icon, title, children, action }) {
  return <div className="empty">{Icon && <Icon size={32} aria-hidden="true" />}<p className="empty-title">{title}</p>{children && <p>{children}</p>}{action}</div>;
}

export function Loading() { return <div className="loading" role="status"><Loader2 size={22} className="spin" aria-hidden="true" /> Chargement…</div>; }
export function ErrorBox({ error, retry }) {
  if (!error) return null;
  // Chargement d'une page : « introuvable » ou « non autorisé » ne se règlent pas en réessayant.
  if (retry && (error.status === 404 || error.status === 403)) return <Denied title={error.status === 404 ? 'Élément introuvable' : 'Accès réservé'}>{error.message}</Denied>;
  return (
    <div className="alert alert-error" role="alert">
      <span>{error.message || String(error)}</span>
      {retry && <button type="button" className="linkbtn" onClick={retry}>Réessayer</button>}
    </div>
  );
}
export function Denied({ title = 'Accès réservé', children }) {
  return (
    <div className="empty" role="alert">
      <p className="empty-title">{title}</p>
      <p>{children || 'Cette page n’est pas disponible pour votre rôle. Demandez au gérant si vous en avez besoin.'}</p>
      <Link to="/">Retour au tableau de bord</Link>
    </div>
  );
}

// Chargement de données avec rechargement
export function useData(fn, deps) {
  const [state, set] = useState({ data: null, error: null, loading: true });
  const [tick, setTick] = useState(0);
  const key = JSON.stringify(deps);
  const lastKey = useRef(key);
  useEffect(() => {
    let alive = true;
    // Autre élément (autre id, autre filtre de page) : on n'affiche pas l'ancien le temps du chargement.
    const changed = lastKey.current !== key; lastKey.current = key;
    set((s) => ({ data: changed && s.data && deps.length && typeof deps[0] === 'number' ? null : s.data, loading: true, error: null }));
    fn().then((data) => alive && set({ data, error: null, loading: false })).catch((error) => alive && set({ data: null, error, loading: false }));
    return () => { alive = false; };
  }, [...deps, tick]);
  return { ...state, reload: () => setTick((t) => t + 1) };
}

export function Pager({ total, limit, offset, onChange, label = 'éléments' }) {
  if (total <= limit) return total ? <p className="pager-info">{total} {label}</p> : null;
  return (
    <div className="pager">
      <p className="pager-info">{offset + 1} à {Math.min(offset + limit, total)} sur {total} {label}</p>
      <div className="pager-btns">
        <Button onClick={() => onChange(Math.max(0, offset - limit))} disabled={offset === 0}>Précédent</Button>
        <Button onClick={() => onChange(offset + limit)} disabled={offset + limit >= total}>Suivant</Button>
      </div>
    </div>
  );
}

export function Tabs({ tabs, value, onChange, label }) {
  return (
    <div className="tabs" role="tablist" aria-label={label}>
      {tabs.map(([v, l]) => <button key={v} type="button" role="tab" aria-selected={value === v} className={value === v ? 'on' : ''} onClick={() => onChange(v)}>{l}</button>)}
    </div>
  );
}

export function Notes({ notes, onAdd, placeholder }) {
  const [text, setText] = useState(''); const [busy, setBusy] = useState(false); const [err, setErr] = useState(null);
  return (
    <div className="notes">
      {notes.length === 0 && <p className="muted">Aucune note pour l’instant.</p>}
      <ul>{notes.map((n) => <li key={n.id}><p className="note-meta">{n.author || '—'} · {new Date(n.created_at).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })}</p><p className="note-body">{n.body}</p></li>)}</ul>
      <form onSubmit={async (e) => { e.preventDefault(); if (!text.trim()) return; setBusy(true); setErr(null); try { await onAdd(text.trim()); setText(''); } catch (x) { setErr(x); } setBusy(false); }}>
        <label className="sr" htmlFor="note-in">Nouvelle note</label>
        <textarea id="note-in" rows={3} value={text} onChange={(e) => setText(e.target.value)} placeholder={placeholder} maxLength={2000} />
        <ErrorBox error={err} />
        <Button type="submit" busy={busy} disabled={!text.trim()}>Ajouter la note</Button>
      </form>
    </div>
  );
}

// Liste d'informations en colonnes : items = [[libellé, valeur, pleineLargeur?]]
export function Info({ items }) {
  return <dl className="info">{items.filter(Boolean).map(([k, v, full], i) => <div key={i} className={full ? 'span-all' : ''}><dt>{k}</dt><dd className={full === 'pre' ? 'pre' : ''}>{v}</dd></div>)}</dl>;
}
