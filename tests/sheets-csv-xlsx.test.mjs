#!/usr/bin/env node
/**
 * A Sheet's way in and out (src/utils/sheets/csv.js, csvImport.js, xlsx.js), in plain Node, with invented data:
 *
 *  1. reading CSV (RFC 4180): quoted fields, doubled quotes, a delimiter and a line break inside quotes, CRLF /
 *     LF / CR, a byte order mark, a last line without a line break, ragged rows; the delimiter is detected
 *     (comma, semicolon, tab) or given; the caps (rows, columns, cells, size) refuse with a message;
 *  2. CSV -> cells: numbers detected, leading zeros kept; a field beginning with = + - @ is TEXT (never a
 *     formula, never run) unless the importer asked for formulas - and then only "=..."; the apostrophe another
 *     export put in front of such a field is taken off again;
 *  3. cells -> CSV: the values a tab shows (a formula's result, raw numbers), CRLF, quoting; the injection
 *     guard - a text beginning with = + - @ tab or CR gets an apostrophe in front; numbers (also negative) do
 *     not; a CSV made here reads back as the same values;
 *  4. the import dialog's reading (readImportText): CSV always; a .jsheet's own text only where a whole sheet
 *     may be imported, validated like any sheet; what the Dry Run says; the sheet / tab a CSV becomes;
 *  5. XLSX: the workbook is a ZIP read back with jszip - the parts a spreadsheet application needs, every part
 *     well-formed XML, one worksheet per tab with the tab's name, values, formulas with their last result,
 *     text as inline strings (a text that looks like a formula stays text), bold / italic / strike, alignment,
 *     borders, number formats, column widths; XML special characters and control characters are safe.
 *
 * Run: node tests/sheets-csv-xlsx.test.mjs
 */
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const req = createRequire(path.join(REPO, 'package.json'));
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail !== '' ? ' | ' + String(detail).slice(0, 700) : ''}`); if (!ok) failed++; };
const load = (name) => import(path.join(REPO, 'src/utils/sheets', name));
const m = await load('model.js');
const f = await load('formula.js');
const csv = await load('csv.js');
const imp = await load('csvImport.js');
const xlsx = await load('xlsx.js');
const ops = await load('ops.js');
const J = JSON.stringify;
const rowsOf = (text, options) => csv.parseCsv(text, options).rows;
const refused = (fn) => { try { fn(); return ''; } catch (e) { return e.message || 'error'; } };

// ---------------------------------------------------------------------------------------------------------------
// 1. reading CSV
// ---------------------------------------------------------------------------------------------------------------
check('plain fields, CRLF, and a last line without a line break', J(rowsOf('Cluster,Nodes\r\nalpha,12\r\nbeta,8')) === J([['Cluster', 'Nodes'], ['alpha', '12'], ['beta', '8']]));
check('LF and CR line endings; a trailing line break adds no empty row', J(rowsOf('a,b\n1,2\n')) === J([['a', 'b'], ['1', '2']]) && J(rowsOf('a,b\r1,2\r')) === J([['a', 'b'], ['1', '2']]));
check('quoted fields: a delimiter, a doubled quote and a line break inside quotes', J(rowsOf('name,note\r\n"alpha, the first","says ""hi"""\r\n"two\nlines",x\r\n')) === J([['name', 'note'], ['alpha, the first', 'says "hi"'], ['two\nlines', 'x']]));
check('empty fields and ragged rows are kept as they are; cols is the widest row', (() => { const r = csv.parseCsv('a,,c\n1\n,,,4\n'); return J(r.rows) === J([['a', '', 'c'], ['1'], ['', '', '', '4']]) && r.cols === 4; })());
check('a byte order mark is not part of the first field', rowsOf('﻿Cluster,Nodes\n')[0][0] === 'Cluster');
check('spaces around a field are the field\'s own', J(rowsOf(' a , b \n')) === J([[' a ', ' b ']]));
check('nothing in, nothing out', J(csv.parseCsv('')) === J({ rows: [], delimiter: ',', cols: 0 }));
check('the delimiter is detected: semicolon (decimal commas inside), tab, comma', csv.detectDelimiter('Cluster;Share\nalpha;12,5\nbeta;7,25\n') === ';' && csv.detectDelimiter('a\tb\tc\n1\t2\t3\n') === '\t' && csv.detectDelimiter('a,b\n1,2\n') === ',' && csv.detectDelimiter('one column\nonly\n') === ',');
check('...a delimiter inside quotes does not count', csv.detectDelimiter('"a;b;c;d",x\n"e;f;g;h",y\n') === ',');
check('...and a semicolon file is read by it', J(rowsOf('Cluster;Share\nalpha;12,5\n')) === J([['Cluster', 'Share'], ['alpha', '12,5']]) && csv.parseCsv('Cluster;Share\nalpha;12,5\n').delimiter === ';');
check('a given delimiter is used as it is (pasted text is tab-separated: a comma is text)', J(rowsOf('a,b\tc\n', { delimiter: '\t' })) === J([['a,b', 'c']]));
const small = (over) => ({ ...csv.CSV_LIMITS, ...over });
check('caps: too many rows, columns, cells, and a text too large are refused with a message (CsvError)', /rows/.test(refused(() => csv.parseCsv('a\n'.repeat(10), { limits: small({ maxRows: 5 }) }))) && /columns/.test(refused(() => csv.parseCsv('a,b,c,d\n', { limits: small({ maxCols: 3 }) }))) && /cells/.test(refused(() => csv.parseCsv('a,b\n'.repeat(10), { limits: small({ maxCells: 9 }) }))) && refused(() => csv.parseCsv('x'.repeat(200), { limits: small({ maxBytes: 100 }) })) !== '' && (() => { try { csv.parseCsv('a\n'.repeat(10), { limits: small({ maxRows: 5 }) }); return false; } catch (e) { return e instanceof csv.CsvError; } })());
check('the caps are the sheet\'s own (a CSV that is read fits a sheet)', csv.CSV_LIMITS.maxRows === m.SHEET_LIMITS.maxRows && csv.CSV_LIMITS.maxCols === m.SHEET_LIMITS.maxCols && csv.CSV_LIMITS.maxCells === m.SHEET_LIMITS.maxTabCells && csv.CSV_LIMITS.maxBytes === Infinity);
check('a field longer than a cell may hold is refused (the sheet it would make could not be opened again)', /longer than/.test(refused(() => csv.cellsFromRows([['x'.repeat(m.SHEET_LIMITS.maxText + 1)]]))) && /at most/.test(refused(() => ops.pasteRows(m.emptySheet(), 0, 0, 0, [['x'.repeat(m.SHEET_LIMITS.maxText + 1)]]))) && csv.cellsFromRows([['x'.repeat(m.SHEET_LIMITS.maxText)]]).A1.v.length === m.SHEET_LIMITS.maxText);

// ---------------------------------------------------------------------------------------------------------------
// 2. CSV -> cells
// ---------------------------------------------------------------------------------------------------------------
const hostileCsv = 'Cluster,Nodes,Code,Note\r\nalpha,12,007,=1+1\r\nbeta,-8,1e2,+cmd|x\r\ngamma,3.5,TRUE,-2+3\r\ndelta,,x,@SUM(A1)\r\nepsilon,1,2,"=HYPERLINK(""http://example.invalid"",""x"")"\r\n';
const cells = csv.cellsFromRows(rowsOf(hostileCsv));
check('numbers are numbers (negative, decimal, exponent), TRUE is true, a code with leading zeros stays text, an empty field is no cell', cells.B2.v === 12 && cells.B3.v === -8 && cells.B4.v === 3.5 && cells.C3.v === 100 && cells.C4.v === true && cells.C2.v === '007' && cells.B5 === undefined);
check('a field beginning with = + - @ is TEXT; the ones a sheet would compute ("=...") are marked as text', ['D2', 'D3', 'D4', 'D5', 'D6'].every((k) => typeof cells[k].v === 'string') && cells.D2.t === 1 && cells.D6.t === 1 && ['D2', 'D3', 'D4', 'D5', 'D6'].every((k) => !m.isFormulaCell(cells[k])) && cells.D2.v === '=1+1' && cells.D3.v === '+cmd|x' && cells.D4.v === '-2+3' && cells.D5.v === '@SUM(A1)');
const imported = { format: 'jacarium-sheet', version: 1, tabs: [csv.csvToTab(hostileCsv, 'Imported')] };
const importedValues = f.computeSheet(m.validateSheet(imported)).values[0];
check('...the sheet shows those fields as they were written: nothing is computed', importedValues.get('D2') === '=1+1' && importedValues.get('D4') === '-2+3' && /^=HYPERLINK/.test(importedValues.get('D6')));
check('csvToTab makes a valid tab, at least as large as the default grid, named as asked', m.validateSheet(imported).tabs[0].name === 'Imported' && imported.tabs[0].rows >= m.DEFAULT_ROWS && imported.tabs[0].cols >= m.DEFAULT_COLS);
const keep = csv.cellsFromRows(rowsOf(hostileCsv), { formulas: true });
check('with "Keep formulas": "=..." becomes a formula; + - @ still do not', keep.D2.v === '=1+1' && keep.D2.t === undefined && m.isFormulaCell(keep.D2) && ['D3', 'D4', 'D5'].every((k) => typeof keep[k].v === 'string' && !m.isFormulaCell(keep[k])));
const guarded = csv.cellsFromRows([["'=1+1", "'+x", "'-y", "'@z", "'plain", "it's"]]);
check('the apostrophe an export put in front of = + - @ is taken off again (the text is as it was); any other apostrophe stays', guarded.A1.v === '=1+1' && guarded.A1.t === 1 && guarded.B1.v === '+x' && guarded.C1.v === '-y' && guarded.D1.v === '@z' && guarded.E1.v === "'plain" && guarded.F1.v === "it's");
check('cells can be placed at an offset (a paste at the selected cell)', Object.keys(csv.cellsFromRows([['a', 'b']], { row: 2, col: 1 })).join() === 'B3,C3');

// ---------------------------------------------------------------------------------------------------------------
// 3. cells -> CSV
// ---------------------------------------------------------------------------------------------------------------
check('the guard: a text beginning with = + - @ tab or CR gets an apostrophe in front', csv.csvField('=1+1') === "'=1+1" && csv.csvField('+cmd') === "'+cmd" && csv.csvField('-2+3') === "'-2+3" && csv.csvField('@SUM(A1)') === "'@SUM(A1)" && csv.csvField('\tx') === "'\tx" && /^"'\r/.test(csv.csvField('\rx')));
check('...numbers do not (also negative), nor ordinary text, booleans or blanks', csv.csvField(-5) === '-5' && csv.csvField(12.5) === '12.5' && csv.csvField('alpha') === 'alpha' && csv.csvField(true) === 'TRUE' && csv.csvField(undefined) === '' && csv.csvField('') === '' && csv.csvField('a-b') === 'a-b');
check('...a guarded field is still quoted when it needs to be', csv.csvField('=A1,"x"') === '"\'=A1,""x"""' && csv.csvField('a;b', ';') === '"a;b"' && csv.csvField('a;b') === 'a;b' && csv.csvField('two\nlines') === '"two\nlines"');

let sheet = m.emptySheet();
[['Cluster', 'Nodes', 'Share', 'Note'], ['alpha', '12', '25%', 'ok, fine'], ['beta', '1234.5', '$5', 'says "hi"'], ['Total', '=SUM(B2:B3)', '', '']].forEach((row, r) => row.forEach((v, c) => { if (v) sheet = ops.setCellInput(sheet, 0, r, c, v); }));
sheet = ops.putCells(sheet, 0, { D4: { v: '=cmd|x', t: 1 }, E2: { v: '-dash', t: 1 } });
const out = csv.tabToCsv(sheet.tabs[0], f.computeSheet(sheet).values[0]);
check('a tab as CSV: what the cells hold as values (the formula\'s result, the raw number - no thousands separators), CRLF', out === 'Cluster,Nodes,Share,Note,\r\nalpha,12,0.25,"ok, fine",\'-dash\r\nbeta,1234.5,5,"says ""hi""",\r\nTotal,1246.5,,\'=cmd|x,\r\n', J(out));
check('...only the used part of the grid is written (not 100 x 26 empty fields)', out.split('\r\n').length === 5);
check('...with another delimiter', csv.tabToCsv(sheet.tabs[0], f.computeSheet(sheet).values[0], { delimiter: ';' }).startsWith('Cluster;Nodes;Share;Note;\r\nalpha;12;0.25;ok, fine;'));
const back = csv.cellsFromRows(rowsOf(out));
check('a CSV made here reads back as the same values, and the guarded texts as the texts they were', back.B2.v === 12 && back.C2.v === 0.25 && back.D2.v === 'ok, fine' && back.D3.v === 'says "hi"' && back.B4.v === 1246.5 && back.D4.v === '=cmd|x' && back.D4.t === 1 && back.E2.v === '-dash');
check('an empty tab is an empty CSV', csv.tabToCsv(m.emptySheet().tabs[0], new Map()) === '');

// ---------------------------------------------------------------------------------------------------------------
// 4. the import dialog's reading
// ---------------------------------------------------------------------------------------------------------------
const asCsv = imp.readImportText('Cluster;Nodes\nalpha;12\nbeta;=1+1\n');
check('readImportText: CSV with its delimiter and size', asCsv.kind === 'csv' && asCsv.delimiter === ';' && asCsv.rows.length === 3 && asCsv.cols === 2);
check('the Dry Run says what would come in, and that "=" fields stay text - or become formulas when asked', (() => { const a = imp.describeImport(asCsv, false).join(' '); const b = imp.describeImport(asCsv, true).join(' '); return /3 rows and 2 columns/.test(a) && /semicolon/.test(a) && /1 field starting with "=" would be kept as text/.test(a) && /would become formulas/.test(b); })());
const jsheetText = m.serializeSheet(sheet);
check('a .jsheet\'s text is a sheet only where a whole sheet may be imported; elsewhere it is read as CSV, never as a sheet', imp.readImportText(jsheetText, { allowSheet: true }).kind === 'sheet' && imp.readImportText(jsheetText, { allowSheet: true }).sheet.tabs[0].cells.B4.v === '=SUM(B2:B3)' && imp.readImportText(jsheetText).kind === 'csv');
check('...and it is validated like any sheet: a broken one is refused with the reason', /newer version/.test(refused(() => imp.readImportText(jsheetText.replace('"version":1', '"version":7'), { allowSheet: true }))) && /Unknown key/.test(refused(() => imp.readImportText(jsheetText.replace('"version":1', '"version":1,"evil":1'), { allowSheet: true }))));
check('importedName: the file\'s name without its extension', imp.importedName('capacity-2030.csv') === 'capacity-2030' && imp.importedName('') === 'Imported' && imp.importedName(undefined, 'Sheet1') === 'Sheet1' && imp.importedName('archive.tar.gz') === 'archive.tar');
const newSheet = imp.csvToSheet({ ...asCsv, formulas: false, fileName: 'capacity-2030.csv' });
check('a CSV as a NEW sheet: one tab named after the file, valid, "=" kept as text', m.validateSheet(newSheet).tabs.length === 1 && newSheet.tabs[0].name === 'capacity-2030' && newSheet.tabs[0].cells.B3.v === '=1+1' && newSheet.tabs[0].cells.B3.t === 1 && newSheet.tabs[0].cells.B2.v === 12);
check('...with formulas kept when asked', imp.csvToSheet({ ...asCsv, formulas: true }).tabs[0].cells.B3.t === undefined);
check('a CSV as a new TAB: a free name among the tabs there are', imp.importedTab(asCsv, 'Sheet1', ['Sheet1', 'Sheet1 2']).name === 'Sheet1 3' && imp.importedTab(asCsv, 'bad/name', []).name === 'bad name');
check('a .jsheet imported as a new sheet is that sheet', imp.csvToSheet(imp.readImportText(jsheetText, { allowSheet: true })).tabs[0].cells.A2.v === 'alpha');

// ---------------------------------------------------------------------------------------------------------------
// 5. XLSX
// ---------------------------------------------------------------------------------------------------------------
let book = sheet;
book = ops.toggleFlag(book, 0, { r1: 0, c1: 0, r2: 0, c2: 3 }, 'b');
book = ops.toggleFlag(book, 0, { r1: 1, c1: 0, r2: 1, c2: 0 }, 'i');
book = ops.toggleFlag(book, 0, { r1: 2, c1: 0, r2: 2, c2: 0 }, 's');
book = ops.setAlignment(book, 0, { r1: 0, c1: 1, r2: 0, c2: 1 }, 'c');
book = ops.setBorders(book, 0, { r1: 3, c1: 0, r2: 3, c2: 1 }, 'top');
book = ops.setColumnWidth(book, 0, 'A', 180);
book = ops.changeDecimals(book, 0, { r1: 2, c1: 1, r2: 2, c2: 1 }, 2, f.computeSheet(book).values[0]);
book = ops.putCells(book, 0, { F1: { v: 'a <b> & "c" \u0001 ]]>' }, F2: { v: true }, F3: { v: '=1/0' } });
book = ops.addTab(book);
book = ops.renameTab(book, 1, 'Node pools & <more>');
book = ops.setCellInput(book, 1, 0, 0, '=Sheet1!B4*2');
book = ops.setCellInput(book, 1, 1, 0, "='Node pools & <more>'!A1+1");

const parts = xlsx.xlsxParts(book);
const JSZip = req('jszip');
const bytes = await xlsx.sheetToXlsx(book);
check('the workbook is bytes that begin as a ZIP does', bytes instanceof Uint8Array && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes.length > 1000);
const zip = await JSZip.loadAsync(bytes);
const names = Object.keys(zip.files).filter((n) => !zip.files[n].dir).sort();
check('read back with jszip: exactly the parts a spreadsheet application needs', J(names) === J(['[Content_Types].xml', '_rels/.rels', 'xl/_rels/workbook.xml.rels', 'xl/styles.xml', 'xl/workbook.xml', 'xl/worksheets/sheet1.xml', 'xl/worksheets/sheet2.xml']), J(names));
const part = async (name) => zip.file(name).async('string');
const all = {}; for (const name of names) all[name] = await part(name);
check('...each part is what xlsxParts made (nothing else is added on the way)', names.every((n) => all[n] === parts[n]));

/** A small well-formedness check: one root, every tag closed in order, attributes quoted, no raw < or & in text. */
function wellFormed(xml) {
  const body = xml.replace(/^<\?xml[^?]*\?>\s*/, '');
  const stack = []; let i = 0; let roots = 0;
  while (i < body.length) {
    if (body[i] === '<') {
      const end = body.indexOf('>', i); if (end < 0) return 'unclosed tag';
      const tag = body.slice(i + 1, end);
      if (tag[0] === '/') { if (stack.pop() !== tag.slice(1)) return `mismatched </${tag.slice(1)}>`; }
      else {
        const m2 = /^([A-Za-z_][\w:.-]*)((?:\s+[\w:.-]+="[^"<]*")*)\s*(\/?)$/.exec(tag); if (!m2) return `bad tag <${tag.slice(0, 40)}>`;
        if (/&(?!(amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);)/.test(m2[2])) return 'raw & in an attribute';
        if (stack.length === 0) roots += 1;
        if (!m2[3]) stack.push(m2[1]);
      }
      i = end + 1;
    } else {
      const next = body.indexOf('<', i); const textPart = body.slice(i, next < 0 ? body.length : next);
      if (/&(?!(amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);)/.test(textPart)) return 'raw & in text';
      if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(textPart)) return 'a control character XML cannot carry';
      if (stack.length === 0 && textPart.trim()) return 'text outside the root';
      i = next < 0 ? body.length : next;
    }
  }
  return stack.length ? `unclosed <${stack.pop()}>` : roots === 1 ? '' : 'not exactly one root';
}
const malformed = names.map((n) => [n, wellFormed(all[n])]).filter(([, why]) => why);
check('every part is well-formed XML (also with < > & " and a control character in a cell and in a tab\'s name)', malformed.length === 0, J(malformed));
check('the content types name the workbook, the styles and both worksheets', /PartName="\/xl\/workbook\.xml"/.test(all['[Content_Types].xml']) && /PartName="\/xl\/styles\.xml"/.test(all['[Content_Types].xml']) && /PartName="\/xl\/worksheets\/sheet1\.xml"/.test(all['[Content_Types].xml']) && /PartName="\/xl\/worksheets\/sheet2\.xml"/.test(all['[Content_Types].xml']) && /spreadsheetml\.sheet\.main\+xml/.test(all['[Content_Types].xml']));
check('the relationships lead from the package to the workbook and from the workbook to every worksheet and the styles', /Target="xl\/workbook\.xml"/.test(all['_rels/.rels']) && /Id="rId1"[^>]*Target="worksheets\/sheet1\.xml"/.test(all['xl/_rels/workbook.xml.rels']) && /Id="rId2"[^>]*Target="worksheets\/sheet2\.xml"/.test(all['xl/_rels/workbook.xml.rels']) && /Target="styles\.xml"/.test(all['xl/_rels/workbook.xml.rels']));
check('the workbook lists the tabs in order under their names (escaped), the open tab active', /<sheet name="Sheet1" sheetId="1" r:id="rId1"\/><sheet name="Node pools &amp; &lt;more&gt;" sheetId="2" r:id="rId2"\/>/.test(all['xl/workbook.xml']) && /activeTab="1"/.test(all['xl/workbook.xml']));
const ws1 = all['xl/worksheets/sheet1.xml']; const ws2 = all['xl/worksheets/sheet2.xml'];
const cellXml = (ws, ref) => (new RegExp(`<c r="${ref}"[^>]*?(?:/>|>.*?</c>)`).exec(ws) || [''])[0];
check('a number is a number, a text an inline string, a boolean a boolean', /<c r="B2"><v>12<\/v><\/c>/.test(ws1) && /<c r="A2"[^>]*t="inlineStr"><is><t xml:space="preserve">alpha<\/t><\/is><\/c>/.test(ws1) && /<c r="F2"[^>]*t="b"><v>1<\/v><\/c>/.test(ws1), cellXml(ws1, 'F2'));
check('a formula is written as a formula (without "=") with its last result', /<c r="B4"[^>]*><f>SUM\(B2:B3\)<\/f><v>1246\.5<\/v><\/c>/.test(ws1) && /<c r="A1"><f>Sheet1!B4\*2<\/f><v>2493<\/v><\/c>/.test(ws2), cellXml(ws1, 'B4'));
check('...a formula that reads a tab with a quoted name keeps the quotes, escaped for XML', /<f>'Node pools &amp; &lt;more&gt;'!A1\+1<\/f><v>2494<\/v>/.test(ws2), cellXml(ws2, 'A2'));
check('...a formula whose result is an error carries the error', /<c r="F3"[^>]*t="e"><f>1\/0<\/f><v>#DIV\/0!<\/v><\/c>/.test(ws1), cellXml(ws1, 'F3'));
check('a TEXT that looks like a formula stays text: no <f>, an inline string', /<c r="D4"[^>]*t="inlineStr"><is><t xml:space="preserve">=cmd\|x<\/t><\/is><\/c>/.test(ws1) && !/<f>cmd/.test(ws1), cellXml(ws1, 'D4'));
check('special characters are escaped and the control character left out', /a &lt;b&gt; &amp; &quot;c&quot;  \]\]&gt;/.test(cellXml(ws1, 'F1')) || /a &lt;b&gt; &amp; "c"  \]\]&gt;/.test(cellXml(ws1, 'F1')), cellXml(ws1, 'F1'));
check('rows and cells are in order, and only filled cells are written', (() => { const rows = Array.from(ws1.matchAll(/<row r="(\d+)">/g)).map((x) => Number(x[1])); const refs = Array.from(ws1.matchAll(/<c r="([A-Z]+)(\d+)"/g)).map((x) => [Number(x[2]), m.colIndex(x[1])]); return J(rows) === J([1, 2, 3, 4]) && refs.every((r, i) => i === 0 || r[0] > refs[i - 1][0] || (r[0] === refs[i - 1][0] && r[1] > refs[i - 1][1])); })());
check('the column width is written (pixels to character units)', /<cols><col min="1" max="1" width="25\.71" customWidth="1"\/><\/cols>/.test(ws1));
const styles = all['xl/styles.xml'];
const xfs = Array.from((/<cellXfs[^>]*>(.*)<\/cellXfs>/.exec(styles) || ['', ''])[1].matchAll(/<xf [^>]*?(?:\/>|>.*?<\/xf>)/g)).map((x) => x[0]);
const fonts = Array.from((/<fonts[^>]*>(.*)<\/fonts>/.exec(styles) || ['', ''])[1].matchAll(/<font>.*?<\/font>/g)).map((x) => x[0]);
const styleOf = (ws, ref) => { const s = /s="(\d+)"/.exec(cellXml(ws, ref)); return s ? xfs[Number(s[1])] : xfs[0]; };
const fontOf = (ws, ref) => fonts[Number(/fontId="(\d+)"/.exec(styleOf(ws, ref))[1])];
check('bold, italic and strikethrough reach the cell\'s font', /<b\/>/.test(fontOf(ws1, 'A1')) && /<i\/>/.test(fontOf(ws1, 'A2')) && /<strike\/>/.test(fontOf(ws1, 'A3')) && !/<b\/>|<i\/>|<strike\/>/.test(fontOf(ws1, 'B2')), J([fontOf(ws1, 'A1'), fontOf(ws1, 'A2'), fontOf(ws1, 'A3')]));
check('the alignment reaches the cell', /<alignment horizontal="center"\/>/.test(styleOf(ws1, 'B1')) && !/alignment/.test(styleOf(ws1, 'A1')));
check('the top border reaches the cells of the range', (() => { const id = Number(/borderId="(\d+)"/.exec(styleOf(ws1, 'A4'))[1]); const borders = Array.from((/<borders[^>]*>(.*)<\/borders>/.exec(styles))[1].matchAll(/<border>.*?<\/border>/g)).map((x) => x[0]); return id > 0 && /<top style="thin">/.test(borders[id]) && /<bottom\/>/.test(borders[id]) && /borderId="\d+"/.test(styleOf(ws1, 'B4')) && Number(/borderId="(\d+)"/.exec(styleOf(ws1, 'B4'))[1]) === id; })());
const numFmtOf = (ws, ref) => { const id = Number(/numFmtId="(\d+)"/.exec(styleOf(ws, ref))[1]); const custom = new RegExp(`<numFmt numFmtId="${id}" formatCode="([^"]*)"`).exec(styles); return custom ? custom[1] : id; };
check('number formats: percent, currency, fixed decimals; a plain number has none', /0%/.test(String(numFmtOf(ws1, 'C2'))) && /\$/.test(String(numFmtOf(ws1, 'C3'))) && /0\.00/.test(String(numFmtOf(ws1, 'B3'))) && numFmtOf(ws1, 'B2') === 0, J([numFmtOf(ws1, 'C2'), numFmtOf(ws1, 'C3'), numFmtOf(ws1, 'B3')]));
check('the counts the styles declare are the counts they hold', Number(/<cellXfs count="(\d+)"/.exec(styles)[1]) === xfs.length && Number(/<fonts count="(\d+)"/.exec(styles)[1]) === fonts.length);
check('an empty sheet is still a workbook that opens: one worksheet with no rows', (() => { const p = xlsx.xlsxParts(m.emptySheet()); return /<sheetData\/>|<sheetData><\/sheetData>/.test(p['xl/worksheets/sheet1.xml']) && wellFormed(p['xl/worksheets/sheet1.xml']) === ''; })());
check('the MIME type is the workbook\'s', xlsx.XLSX_MIME === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
check('a tab with a cell below row 1,048,576 (a tab may have 2,097,152 rows; a workbook\'s sheet has half as many) is not exported with its rows cut: a message that names the tab and says what to do; a cell IN that row is exported', (() => {
  const tall = (row) => m.validateSheet({ format: 'jacarium-sheet', version: 1, tabs: [{ name: 'Tall', rows: row, cols: 3, cells: { A1: { v: 1 }, [`A${row}`]: { v: 2 } } }] });
  let message = '';
  try { xlsx.xlsxParts(tall(1048577)); } catch (e) { message = e.message; }
  return xlsx.XLSX_MAX_ROWS === 1048576 && /"Tall" has cells below row 1,048,576/.test(message) && /CSV/.test(message) && /<row r="1048576"/.test(xlsx.xlsxParts(tall(1048576))['xl/worksheets/sheet1.xml']);
})());
check('no new dependency: the workbook is written by hand and zipped with the jszip the app already has', (() => { const pkg = req('./package.json'); const deps = { ...pkg.dependencies, ...pkg.devDependencies }; return !!pkg.dependencies.jszip && !Object.keys(deps).some((d) => /xlsx|exceljs|sheetjs|papaparse|csv-parse|hyperformula|formulajs|handsontable/i.test(d)); })());

console.log(`\n${failed === 0 ? 'ALL PASSED' : `${failed} FAILED`}`);
process.exit(failed ? 1 : 0);
