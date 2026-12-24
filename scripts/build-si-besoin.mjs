// Reconstruit l'interface seulement si un fichier a changé : le démarrage est immédiat le reste du temps.
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';

const newest = (p) => { if (!fs.existsSync(p)) return 0; const s = fs.statSync(p); return s.isDirectory() ? Math.max(0, ...fs.readdirSync(p).map((f) => newest(path.join(p, f)))) : s.mtimeMs; };
const built = fs.existsSync('dist/index.html') ? fs.statSync('dist/index.html').mtimeMs : 0;
if (Math.max(...['src', 'shared', 'public', 'index.html', 'package.json', 'vite.config.js'].map(newest)) > built) {
  console.log("Preparation de l'interface (une minute environ, seulement apres une mise a jour)...");
  execSync('npm run build', { stdio: 'inherit' });
}
