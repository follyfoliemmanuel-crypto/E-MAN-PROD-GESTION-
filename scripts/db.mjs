// node scripts/db.mjs migrate | sql | admin "Nom" email@x.tg | sauvegarde | restaurer fichier.tar.gz
import fs from 'node:fs';
import readline from 'node:readline';
import { getPool, one, closePool } from '../api/_lib/db.js';
import { hashPassword, passwordProblem } from '../api/_lib/auth.js';
import { files, read, migrate } from './migrations.mjs';
import { loadEnv, hasRemoteUrl, openLocal, backup } from './local-db.mjs';

const [cmd, ...args] = process.argv.slice(2);
const open = async (o) => { loadEnv(); if (o || !hasRemoteUrl()) { await openLocal(o); console.log('Base : intégrée (data/base)'); } else console.log('Base : en ligne'); };
try {
  if (cmd === 'sql') {
    let out = '-- E-MAN PROD Gestion — installation complète (Neon > SQL Editor). Peut être relancé sans danger.\n';
    for (const f of files) {
      if (f === files[0]) out += `\n-- ===== ${f} =====\n${read(f)}\n`; else out += `\n-- ===== ${f} =====\n${read(f)}\n`;
      out += `INSERT INTO schema_migrations (name) VALUES ('${f}') ON CONFLICT DO NOTHING;\n`;
    }
    fs.writeFileSync('db/install.sql', out); console.log('db/install.sql écrit');
  } else if (cmd === 'migrate') {
    await open(); const done = await migrate(); console.log(done.length ? `Appliquées : ${done.join(', ')}` : 'Base déjà à jour.');
  } else if (cmd === 'admin') {
    const [name, email] = args;
    if (!name || !email) throw new Error('Usage : npm run admin -- "Nom Prénom" email@exemple.tg');
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    const pw = process.env.ADMIN_PASSWORD || await new Promise((r) => rl.question('Mot de passe (10 caractères mini, lettres et chiffres) : ', r)); rl.close();
    const p = passwordProblem(pw); if (p) throw new Error(p);
    await open(); await migrate();
    const r = await one(`INSERT INTO users (email, name, role, password_hash) VALUES ($1,$2,'gerant',$3)
      ON CONFLICT (lower(email)) DO UPDATE SET role='gerant', site_id=NULL, active=true, password_hash=EXCLUDED.password_hash RETURNING id`, [email, name, await hashPassword(pw)]);
    console.log('Compte gérant prêt, id', r.id);
  } else if (cmd === 'sauvegarde') {
    await open({}); console.log('Sauvegarde :', await backup(getPool()));
  } else if (cmd === 'restaurer') {
    if (!args[0] || !fs.existsSync(args[0])) throw new Error('Usage : npm run db:restaurer -- data/sauvegardes/gestion-….tar.gz');
    await open({ restoreFrom: args[0] }); const u = await one('SELECT count(*)::int AS n FROM users'); console.log(`Restaurée (${u.n} utilisateur(s)). L'ancienne base est gardée à côté.`);
  } else console.log('Commandes : migrate | sql | admin | sauvegarde | restaurer');
} catch (e) { console.error('Erreur :', e.message); process.exitCode = 1; }
await closePool();
