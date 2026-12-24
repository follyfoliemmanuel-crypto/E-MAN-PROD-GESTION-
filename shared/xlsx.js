// Écriture de classeurs .xlsx (serveur et navigateur). Les formules sont écrites avec leur résultat :
// le classeur s'affiche juste même en « mode protégé » ou sur téléphone, et Excel recalcule dès qu'on modifie.
import { zipSync, strToU8 } from 'fflate';

const esc = (s) => String(s).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
export function colName(i) { let s = ''; for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s; return s; }
const serial = (iso) => Math.round((Date.parse(iso + 'T00:00:00Z') - Date.UTC(1899, 11, 30)) / 86400000);
const STYLE = { text: 2, money: 3, num: 4, date: 5 }, TOTAL = { text: 6, money: 7, num: 8, date: 6 };

function cell(ref, v, type, styles) {
  const st = styles[type] ?? styles.text;
  if (v === null || v === undefined || v === '') return `<c r="${ref}" s="${st}"/>`;
  if (typeof v === 'object') {
    const f = `<f>${esc(v.f)}</f>`;
    return typeof v.v === 'number' ? `<c r="${ref}" s="${st}">${f}<v>${v.v}</v></c>` : `<c r="${ref}" s="${st}" t="str">${f}<v>${esc(v.v ?? '')}</v></c>`;
  }
  if (type === 'date' && /^\d{4}-\d{2}-\d{2}/.test(v)) return `<c r="${ref}" s="${st}"><v>${serial(String(v).slice(0, 10))}</v></c>`;
  if (typeof v === 'number' && Number.isFinite(v)) return `<c r="${ref}" s="${st}"><v>${v}</v></c>`;
  // Toujours du texte : un nom qui commence par « = » n'est jamais exécuté comme formule.
  return `<c r="${ref}" s="${st}" t="inlineStr"><is><t xml:space="preserve">${esc(v)}</t></is></c>`;
}

// sheet = { name, columns: [{ label, type, width, sum, list }], rows: [[…]], total }
// Une cellule est une valeur ou { f: 'formule', v: résultat }. La ligne 1 porte les titres.
function sheetXml(s) {
  const last = colName(s.columns.length - 1), n = s.rows.length;
  const out = [`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">`,
    `<sheetViews><sheetView workbookViewId="0" showGridLines="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="16"/>`,
    `<cols>${s.columns.map((c, i) => `<col min="${i + 1}" max="${i + 1}" width="${c.width || 16}" customWidth="1"/>`).join('')}</cols><sheetData>`,
    `<row r="1" ht="24" customHeight="1">${s.columns.map((c, i) => cell(colName(i) + 1, c.label, 'text', { text: 1 })).join('')}</row>`];
  s.rows.forEach((r, i) => out.push(`<row r="${i + 2}">${s.columns.map((c, j) => cell(colName(j) + (i + 2), r[j], c.type || 'text', STYLE)).join('')}</row>`));
  if (s.total && n) {
    const cells = s.columns.map((c, j) => {
      if (j === 0) return cell('A' + (n + 2), 'TOTAL', 'text', TOTAL);
      if (!c.sum) return cell(colName(j) + (n + 2), null, 'text', TOTAL);
      const v = s.rows.reduce((t, r) => t + (Number(typeof r[j] === 'object' && r[j] ? r[j].v : r[j]) || 0), 0);
      // SOUS.TOTAL(109) : le total suit les filtres posés dans Excel.
      return cell(colName(j) + (n + 2), { f: `SUBTOTAL(109,${colName(j)}2:${colName(j)}${n + 1})`, v }, c.type, TOTAL);
    });
    out.push(`<row r="${n + 2}">${cells.join('')}</row>`);
  }
  out.push('</sheetData>');
  if (n && !s.noFilter) out.push(`<autoFilter ref="A1:${last}${n + 1}"/>`);
  const lists = s.columns.map((c, i) => [c, i]).filter(([c]) => c.list);
  if (lists.length) out.push(`<dataValidations count="${lists.length}">${lists.map(([c, i]) => `<dataValidation type="list" allowBlank="1" showErrorMessage="1" sqref="${colName(i)}2:${colName(i)}2000"><formula1>${esc(`"${c.list.join(',')}"`)}</formula1></dataValidation>`).join('')}</dataValidations>`);
  out.push('<pageMargins left="0.4" right="0.4" top="0.5" bottom="0.5" header="0.3" footer="0.3"/><pageSetup paperSize="9" orientation="landscape" fitToHeight="0"/></worksheet>');
  return out.join('').replace('<sheetViews>', '<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><sheetViews>');
}

const font = (x) => `<font>${x}<name val="Calibri"/><family val="2"/></font>`;
const border = '<border><left/><right/><top/><bottom style="thin"><color rgb="FFE1E5EE"/></bottom><diagonal/></border>';
const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="2"><numFmt numFmtId="164" formatCode="#,##0"/><numFmt numFmtId="165" formatCode="dd/mm/yyyy"/></numFmts>
<fonts count="3">${font('<sz val="11"/>')}${font('<b/><sz val="11"/><color rgb="FFFFFFFF"/>')}${font('<b/><sz val="11"/>')}</fonts>
<fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF0F1B3D"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE9EEFA"/></patternFill></fill></fills>
<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border>${border}</borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="9">${[[0, 0, 0, 0], [0, 1, 2, 0], [0, 0, 0, 1], [164, 0, 0, 1], [0, 0, 0, 1], [165, 0, 0, 1], [0, 2, 3, 1], [164, 2, 3, 1], [0, 2, 3, 1]]
    .map(([n, f, l, b], i) => `<xf numFmtId="${n}" fontId="${f}" fillId="${l}" borderId="${b}" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"${i === 1 ? ' applyAlignment="1"><alignment vertical="center"/></xf>' : '/>'}`).join('')}</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;

export function writeXlsx(sheets) {
  const used = new Set();
  const names = sheets.map((s) => {
    const base = String(s.name).replace(/[\\/?*[\]:']/g, ' ').trim().slice(0, 28) || 'Feuille'; let n = base;
    for (let i = 2; used.has(n.toLowerCase()); i++) n = `${base} ${i}`; used.add(n.toLowerCase()); return n;
  });
  const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>', rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const filters = sheets.map((s, i) => (s.rows.length && !s.noFilter ? `<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">'${esc(names[i])}'!$A$1:$${colName(s.columns.length - 1)}$${s.rows.length + 1}</definedName>` : '')).join('');
  const f = {
    '[Content_Types].xml': `${head}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`,
    '_rels/.rels': `${head}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${rel}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    'xl/workbook.xml': `${head}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${rel}"><sheets>${names.map((n, i) => `<sheet name="${esc(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets>${filters ? `<definedNames>${filters}</definedNames>` : ''}<calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>`,
    'xl/_rels/workbook.xml.rels': `${head}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${names.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${rel}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${names.length + 1}" Type="${rel}/styles" Target="styles.xml"/></Relationships>`,
    'xl/styles.xml': STYLES,
  };
  sheets.forEach((s, i) => { f[`xl/worksheets/sheet${i + 1}.xml`] = sheetXml(s); });
  return zipSync(Object.fromEntries(Object.entries(f).map(([k, v]) => [k, strToU8(v)])), { level: 6 });
}
