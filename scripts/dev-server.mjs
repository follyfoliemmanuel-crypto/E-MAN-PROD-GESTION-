// Serveur local unique : fonctions /api/* + interface.
//   npm run dev     -> interface servie par Vite (rechargement automatique), pas besoin de build
//   npm run start   -> interface servie depuis dist/ (après « npm run build »)
import http from 'node:http';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import url from 'node:url';
import { spawn } from 'node:child_process';
import { getPool, closePool } from '../api/_lib/db.js';
import { loadEnv, hasRemoteUrl, openLocal, backup } from './local-db.mjs';
import { ensureWeekly } from '../api/_lib/report.js';
import { migrate, pending, files } from './migrations.mjs';

// Une version ouverte deux fois, ou une base illisible : on le dit clairement et on s'arrête.
const fatal = (e) => { console.error(`\nDémarrage impossible : ${e.code === 'EADDRINUSE' ? `le port ${PORT} est déjà utilisé (le serveur tourne sans doute déjà dans une autre fenêtre).` : e.message}\n`); process.exit(1); };
loadEnv();
const PORT = Number(process.env.PORT || 3000);
const useVite = process.argv.includes('--vite');
const root = path.resolve('dist');
process.env.LOCAL_SERVER = '1';
if (process.env.COOKIE_INSECURE === undefined) process.env.COOKIE_INSECURE = '1'; // http://localhost n'est pas en HTTPS

const handlers = {};
for (const f of fs.readdirSync('api').filter((f) => f.endsWith('.js'))) {
  handlers[f.slice(0, -3)] = (await import(url.pathToFileURL(path.resolve('api', f)).href)).default;
}
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' };

const decodeSafe = (s) => { try { return decodeURIComponent(s); } catch { return '/'; } };
let vite = null;
if (useVite) {
  const { createServer } = await import('vite');
  vite = await createServer({ server: { middlewareMode: true }, appType: 'spa' });
}

const securityHeaders = JSON.parse(fs.readFileSync('vercel.json', 'utf8')).headers[0].headers.filter((h) => h.key !== 'Strict-Transport-Security');
const local = !hasRemoteUrl();
async function prepareDb() {
  if (local) {
    await openLocal();
    const fresh = (await pending()).length === files.length;
    if (!fresh) console.log('Sauvegarde :', path.relative('.', await backup(getPool())));
    await migrate();
    // La base intégrée ne met pas ses statistiques à jour toute seule : sans elles, les requêtes ralentissent.
    const analyze = () => getPool().query('ANALYZE').catch((e) => console.error('[base]', e.message));
    await analyze(); setInterval(analyze, 30 * 60_000).unref();
    if (process.env.EP_NO_TIMER !== '1') setInterval(() => backup(getPool()).catch((e) => console.error('[sauvegarde]', e.message)), 6 * 3600 * 1000).unref();
    console.log('Base de données : PostgreSQL intégré, sur ce PC (dossier data/base).');
  } else {
    try {
      const todo = await pending();
      console.log(todo.length ? `⚠ Base en ligne : mises à jour manquantes (${todo.join(', ')}). Lancez « npm run db:migrate ».` : 'Base de données : en ligne, à jour.');
    } catch (e) { console.error('⚠ Base en ligne injoignable :', e.message); }
  }
}

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  const m = u.pathname.match(/^\/api\/([a-z]+)$/);
  if (m) {
    const h = handlers[m[1]];
    if (!h) { res.statusCode = 404; res.setHeader('Content-Type', 'application/json'); return res.end('{"error":"Introuvable"}'); }
    req.query = Object.fromEntries(u.searchParams.entries());
    return h(req, res);
  }
  if (/^\/(data|scripts|db|\.git|\.env)/i.test(decodeSafe(u.pathname)) ) { res.statusCode = 404; return res.end('Introuvable'); }
  if (vite) return vite.middlewares(req, res);
  let file = path.join(root, decodeSafe(u.pathname));
  if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(root, 'index.html');
  // Mêmes en-têtes de sécurité qu'en ligne (sauf HTTPS forcé)
  for (const h of securityHeaders) res.setHeader(h.key, h.value);
  res.setHeader('Cache-Control', u.pathname.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache');
  if (!fs.existsSync(file)) { res.statusCode = 404; res.setHeader('Content-Type', 'text/plain; charset=utf-8'); return res.end('Lancez « npm run build » d’abord, ou utilisez « npm run dev ».'); }
  res.setHeader('Content-Type', types[path.extname(file)] || 'application/octet-stream');
  fs.createReadStream(file).pipe(res);
});
server.on('error', fatal);
// Un ancien serveur peut écouter sur une autre interface du même port : on vérifie d'abord.
if (await new Promise((r) => { const s = net.connect(PORT, 'localhost', () => { s.destroy(); r(true); }); s.on('error', () => r(false)); })) fatal({ code: 'EADDRINUSE' });
// Accessible depuis ce PC uniquement. On réserve le port avant d'ouvrir la base.
await new Promise((ok) => server.listen(PORT, '127.0.0.1', ok));
await prepareDb().catch(fatal);
// Rapport d'activités : vendredi 20h, ou dès le démarrage si le PC était éteint à ce moment-là.
const report = () => ensureWeekly().then((id) => id && console.log("Rapport d'activités de la semaine créé.")).catch((e) => console.error('[rapport]', e.message));
if (local) { await report(); setInterval(report, 60_000).unref(); }
console.log(`\nE-MAN PROD Gestion : http://localhost:${PORT}\n`);
if (process.argv.includes('--open') && process.platform === 'win32') spawn('cmd', ['/c', 'start', '', `http://localhost:${PORT}`], { stdio: 'ignore' });

let stopping = false;
for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, async () => { if (stopping) return; stopping = true; server.close(); await closePool().catch(() => {}); process.exit(0); });
