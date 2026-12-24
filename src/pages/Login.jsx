import React, { useState } from 'react';
import { Eye, EyeOff, CircleCheck } from 'lucide-react';
import { api } from '../lib.js';
import { Field, Button, ErrorBox, Tabs } from '../ui.jsx';

const RULE = '10 caractères minimum, avec des lettres et des chiffres.';

function Password({ id, show, setShow, ...rest }) {
  return (
    <span className="pw">
      <input id={id} type={show ? 'text' : 'password'} {...rest} />
      <button type="button" className="icon-btn" onClick={() => setShow(!show)} aria-label={show ? 'Masquer le mot de passe' : 'Afficher le mot de passe'}>{show ? <EyeOff size={18} /> : <Eye size={18} />}</button>
    </span>
  );
}

export default function Login({ info, onDone }) {
  const setup = !!info?.needsSetup;
  const [tab, setTabState] = useState(() => (location.pathname === '/creer-un-compte' ? 'signup' : 'login'));
  const [f, setF] = useState({ email: '', password: '', confirm: '', name: '', phone: '', site_id: '', code: '' });
  const [err, setErr] = useState(null); const [busy, setBusy] = useState(false); const [show, setShow] = useState(false); const [sent, setSent] = useState(false);
  const mode = setup ? 'setup' : tab, creating = mode !== 'login';
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const setTab = (t) => { setTabState(t); setErr(null); setSent(false); setF((x) => ({ ...x, password: '', confirm: '' })); history.replaceState({}, '', t === 'signup' ? '/creer-un-compte' : '/'); };
  const submit = async (e) => {
    e.preventDefault(); setErr(null);
    if (creating && f.password !== f.confirm) return setErr(new Error('Les deux mots de passe ne correspondent pas.'));
    setBusy(true);
    try {
      if (mode === 'signup') {
        await api('auth', 'signup', { body: { name: f.name, email: f.email, phone: f.phone, site_id: f.site_id ? Number(f.site_id) : null, password: f.password } });
        setSent(true); setBusy(false); return;
      }
      if (setup) await api('auth', 'setup', { body: { code: f.code, name: f.name, email: f.email, password: f.password } });
      else await api('auth', 'login', { body: { email: f.email, password: f.password } });
      if (location.pathname === '/creer-un-compte') history.replaceState({}, '', '/');
      await onDone();
    } catch (x) { setErr(x); setBusy(false); }
  };
  return (
    <div className="login">
      <div className="login-card">
        <img src="/logo.png" alt="E-MAN PROD" className="login-logo" />
        {!setup && <Tabs label="Accès" value={tab} onChange={setTab} tabs={[['login', 'Se connecter'], ['signup', 'Créer un compte']]} />}
        {sent ? (
          <div className="stack" role="status">
            <h1><CircleCheck size={24} aria-hidden="true" className="ok-ico" /> Demande envoyée</h1>
            <p>Le gérant doit maintenant valider votre compte. Ensuite, connectez-vous avec <strong>{f.email}</strong> et le mot de passe que vous venez de choisir.</p>
            <p className="muted small">Si vous aviez déjà un compte avec cet e-mail, rien n’a changé : connectez-vous avec votre mot de passe habituel.</p>
            <Button variant="primary" onClick={() => setTab('login')}>Aller à la connexion</Button>
          </div>
        ) : (
          <form className="stack" onSubmit={submit} key={mode}>
            <div>
              <h1>{setup ? 'Installation' : creating ? 'Créer un compte' : 'Connexion'}</h1>
              <p className="muted">{setup ? (info.setupCodeRequired ? 'Créez le compte du gérant. Le code d’installation est celui défini dans les réglages Vercel (SETUP_CODE).' : 'Première utilisation : créez votre compte gérant. Cet e-mail et ce mot de passe serviront à vous connecter.')
                : creating ? 'Pour les membres de l’équipe. Le gérant valide chaque compte et choisit vos accès.' : 'Gestion d’imprimerie, siège et annexe'}</p>
            </div>
            {info?.offline && <div className="alert alert-error" role="alert">{info.message || 'Serveur injoignable. Vérifiez votre connexion.'}</div>}
            {setup && !info.setupEnabled && <div className="alert alert-error" role="alert">Ajoutez la variable SETUP_CODE dans Vercel puis redéployez pour pouvoir installer l’application.</div>}
            {setup && info.setupCodeRequired && <Field label="Code d’installation" required><input value={f.code} onChange={set('code')} autoComplete="off" required /></Field>}
            {creating && <Field label="Nom complet" required><input value={f.name} onChange={set('name')} autoComplete="name" maxLength={120} required /></Field>}
            <Field label="E-mail" required><input type="email" value={f.email} onChange={set('email')} autoComplete="username" maxLength={200} required /></Field>
            {mode === 'signup' && <Field label="Téléphone"><input type="tel" value={f.phone} onChange={set('phone')} autoComplete="tel" maxLength={40} placeholder="+228 …" /></Field>}
            {mode === 'signup' && info?.publicSites?.length > 1 && <Field label="Vous travaillez à"><select value={f.site_id} onChange={set('site_id')}><option value="">Choisir…</option>{info.publicSites.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>}
            <Field label="Mot de passe" required hint={creating ? RULE : undefined}><Password show={show} setShow={setShow} value={f.password} onChange={set('password')} autoComplete={creating ? 'new-password' : 'current-password'} required /></Field>
            {creating && <Field label="Confirmer le mot de passe" required><Password show={show} setShow={setShow} value={f.confirm} onChange={set('confirm')} autoComplete="new-password" required /></Field>}
            <ErrorBox error={err} />
            <Button type="submit" variant="primary" busy={busy}>{setup ? 'Créer le compte gérant' : creating ? 'Envoyer ma demande' : 'Se connecter'}</Button>
            {mode === 'login' && <p className="muted small">Mot de passe oublié ? Demandez au gérant de le réinitialiser dans Paramètres › Utilisateurs.</p>}
          </form>
        )}
      </div>
    </div>
  );
}
