// Lecture d'un classeur dans le navigateur : le fichier n'est pas envoyé au serveur.
import readXlsx from 'read-excel-file/universal-single-thread';

export async function readWorkbook(file) {
  if (/\.xls$/i.test(file.name)) throw new Error('Ancien format .xls : ouvrez-le dans Excel puis « Enregistrer sous » → Classeur Excel (.xlsx).');
  if (!/\.xls[xm]$/i.test(file.name)) throw new Error('Choisissez un classeur Excel (.xlsx).');
  if (file.size > 10 * 1024 * 1024) throw new Error('Classeur trop lourd (10 Mo maximum).');
  let sheets; try { sheets = await readXlsx(file); } catch { throw new Error('Classeur illisible. Vérifiez qu’il s’ouvre dans Excel et qu’il n’est pas protégé par un mot de passe.'); }
  const cell = (v) => (v instanceof Date ? (Number.isNaN(v.getTime()) ? null : v.toISOString().slice(0, 10)) : v === undefined ? null : typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean' ? v : v === null ? null : String(v));
  return sheets.map((s) => { const rows = s.data.map((r) => r.map(cell)); while (rows.length && rows[rows.length - 1].every((c) => c === null || c === '')) rows.pop(); return { name: s.sheet, rows }; }).filter((s) => s.rows.length);
}
