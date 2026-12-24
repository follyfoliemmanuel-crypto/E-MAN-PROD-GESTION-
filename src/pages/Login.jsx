import React, { useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { api } from '../lib.js';
import { Field, Button, ErrorBox, Tabs } from '../ui.jsx';

function Password({ id, show, setShow, ...rest }) {
  return (
    <span className="pw">
      <input id={id} type={show ? 'text' : 'password'} {...rest} />
      <button type="button" className="icon-btn" onClick={() => setShow(!show)} aria-label={show ? 'Masquer le mot de passe' : 'Afficher le mot de passe'}>{show ? <EyeOff size={18} /> : <Eye size={18} />}</button>
    </span>
  );
}

// Site privé : « Se connecter » pour l'équipe, « Installation » pour ajouter un gérant avec le code.
export default function Login({ info, onDone }) {
  const first = !!info?.needsSetup, canSetup = first || !!info?.setupEnabled;
  const [tab, setTabState] = useState(() => (canSetup && (first || location.pathname === '/installation') ? 'setup' : 'login'));
  const [f, setF] = useState({ email: '', password: '', confirm: '', name: '', code: '' });
  const [err, setErr] = useState(null); const [busy, setBusy] = useState(false); const [show, setShow] = useState(false);
  const setup = canSetup && tab === 'setup';
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const setTab = (t) => { setTabState(t); setErr(null); setF((x) => ({ ...x, password: '', confirm: '', code: '' })); history.replaceState({}, '', t === 'setup' ? '/installation' : '/'); };
  const submit = async (e) => {
    e.preventDefault(); setErr(null);
    if (setup && f.password !== f.confirm) return setErr(new Error('Les deux mots de passe ne correspondent pas.'));
    setBusy(true);
    try {
      if (setup) await api('auth', 'setup', { body: { code: f.code, name: f.name, email: f.email, password: f.password } });
      else await api('auth', 'login', { body: { email: f.email, password: f.password } });
      if (location.pathname === '/installation') history.replaceState({}, '', '/');
      await onDone();
    } catch (x) { setErr(x); setBusy(false); }
  };
  return (
    <div className="login">
      <div className="login-card">
        <img src="/logo.png" alt="E-MAN PROD" className="login-logo" />
        {canSetup && <Tabs label="Accès" value={tab} onChange={setTab} tabs={[['login', 'Se connecter'], ['setup', 'Installation']]} />}
        <form className="stack" onSubmit={submit} key={tab}>
          <div>
            <h1>{setup ? 'Installation' : 'Connexion'}</h1>
            <p className="muted">{setup ? (first ? 'Créez le premier compte gérant. Il servira à vous connecter.' : 'Ajoutez un autre gérant. Il aura accès à tout le site.') : 'Gestion d’imprimerie, siège et annexe'}</p>
          </div>
          {info?.offline && <div className="alert alert-error" role="alert">{info.message || 'Serveur injoignable. Vérifiez votre connexion.'}</div>}
          {first && !setup && <div className="alert alert-info" role="status">Aucun compte n’existe encore. Créez le premier gérant dans « Installation ».</div>}
          {setup && !info.setupEnabled && <div className="alert alert-error" role="alert">Ajoutez la variable SETUP_CODE dans Vercel puis redéployez le site.</div>}
          {setup && info.setupCodeRequired && <Field label="Code d’installation" required hint="La valeur de SETUP_CODE dans Vercel : Settings › Environment Variables."><Password show={show} setShow={setShow} value={f.code} onChange={set('code')} autoComplete="off" required /></Field>}
          {setup && <Field label="Nom complet" required><input value={f.name} onChange={set('name')} autoComplete="name" maxLength={120} required /></Field>}
          <Field label="E-mail" required><input type="email" value={f.email} onChange={set('email')} autoComplete="username" maxLength={200} required /></Field>
          <Field label="Mot de passe" required hint={setup ? '10 caractères minimum, avec des lettres et des chiffres.' : undefined}><Password show={show} setShow={setShow} value={f.password} onChange={set('password')} autoComplete={setup ? 'new-password' : 'current-password'} required /></Field>
          {setup && <Field label="Confirmer le mot de passe" required><Password show={show} setShow={setShow} value={f.confirm} onChange={set('confirm')} autoComplete="new-password" required /></Field>}
          <ErrorBox error={err} />
          <Button type="submit" variant="primary" busy={busy}>{setup ? 'Créer le compte gérant' : 'Se connecter'}</Button>
          {!setup && <p className="muted small">Mot de passe oublié ? Demandez à un gérant de le réinitialiser dans Paramètres › Utilisateurs.</p>}
        </form>
      </div>
    </div>
  );
}
