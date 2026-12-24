import React, { useState } from 'react';
import { api } from '../lib.js';
import { Field, Button, ErrorBox } from '../ui.jsx';

export default function Login({ info, onDone }) {
  const setup = info?.needsSetup;
  const [f, setF] = useState({ email: '', password: '', name: '', code: '' });
  const [err, setErr] = useState(null); const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const submit = async (e) => {
    e.preventDefault(); setBusy(true); setErr(null);
    try {
      if (setup) await api('auth', 'setup', { body: { code: f.code, name: f.name, email: f.email, password: f.password } });
      else await api('auth', 'login', { body: { email: f.email, password: f.password } });
      await onDone();
    } catch (x) { setErr(x); setBusy(false); }
  };
  return (
    <div className="login">
      <form className="login-card" onSubmit={submit}>
        <img src="/logo.png" alt="E-MAN PROD" className="login-logo" />
        <h1>{setup ? 'Installation' : 'Connexion'}</h1>
        <p className="muted">{setup ? info.setupCodeRequired ? 'Créez le compte du gérant. Le code d’installation est celui défini dans les réglages Vercel (SETUP_CODE).' : 'Première utilisation : créez votre compte gérant. Cet e-mail et ce mot de passe serviront à vous connecter.' : 'Gestion d’imprimerie — siège et annexe'}</p>
        {info?.offline && <div className="alert alert-error" role="alert">{info.message || 'Serveur injoignable. Vérifiez votre connexion.'}</div>}
        {setup && !info.setupEnabled && <div className="alert alert-error" role="alert">Ajoutez la variable SETUP_CODE dans Vercel puis redéployez pour pouvoir installer l’application.</div>}
        {setup && info.setupCodeRequired && <Field label="Code d’installation" required><input value={f.code} onChange={set('code')} autoComplete="off" /></Field>}
        {setup && <Field label="Nom complet" required><input value={f.name} onChange={set('name')} autoComplete="name" /></Field>}
        <Field label="E-mail" required><input type="email" value={f.email} onChange={set('email')} autoComplete="username" /></Field>
        <Field label="Mot de passe" required hint={setup ? '10 caractères minimum, avec des lettres et des chiffres.' : undefined}>
          <input type="password" value={f.password} onChange={set('password')} autoComplete={setup ? 'new-password' : 'current-password'} />
        </Field>
        <ErrorBox error={err} />
        <Button type="submit" variant="primary" busy={busy}>{setup ? 'Créer le compte gérant' : 'Se connecter'}</Button>
        {!setup && <p className="muted small">Mot de passe oublié ? Demandez au gérant de le réinitialiser dans Paramètres › Utilisateurs.</p>}
      </form>
    </div>
  );
}
