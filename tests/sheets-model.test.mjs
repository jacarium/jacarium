#!/usr/bin/env node
/**
 * A Sheet as data (src/utils/sheets/): the ONE model both storages keep - a record of the local database and a
 * .jsheet file hold the same text - its formulas, what its cells show, and the changes the editor makes. In plain
 * Node, with invented data only.
 *
 *  1. the model (model.js): cell names; an empty sheet; serialize -> parse round trip; a sheet read from a file or
 *     a record is UNTRUSTED - not JSON, another format, a newer version, unknown keys (sheet, tab, cell), a cell
 *     outside the sheet, bad values / flags / widths / filter, too many tabs / cells, an over-long text, a bad or
 *     repeated tab name, an oversize text: each refused with a message, and readSheet never throws;
 *  2. formulas (formula.js): references, ranges, whole columns, other tabs (plain and quoted names), absolute
 *     marks; + - * / ^ & % and comparisons with precedence; the functions; recalculation in dependency order
 *     whatever the order of the cells; a cycle is #CIRC! (and only the cells on it or reading it); #DIV/0!,
 *     #VALUE!, #NAME?, #REF!, a syntax error; errors travel through a formula, IFERROR stops them; nothing is
 *     evaluated as code (no eval / Function in the sources); a hostile formula is refused, not run;
 *  3. shiftFormula (a copied or sorted formula) and formulaSpans (the formula bar's colours);
 *  4. what a cell shows (format.js) and what typing means (parseInput), what an import means (detectCell: never
 *     a formula unless asked);
 *  5. the changes (ops.js): typed input, clear, bold / italic / strike toggles, alignment, number formats,
 *     decimals, borders, sort (with a header row, formulas moved with their row), copy / paste (formulas shifted;
 *     TSV out; plain text in - never a formula), tabs (add, rename, delete), column widths, the filter, the caps;
 *  6. the chart's data (chart.js) and the readable text of a sheet (text.js: Find in Files, AI context, PDF);
 *  7. isSheetDocument / sheetFileName: a .jsheet file and a record of kind 'sheet' are the same thing;
 *  8. fit a column to its content (columnFit.js): what each cell asks for, with measures given by the test;
 *  9. rows and columns inserted and deleted: the formulas of every tab rewritten (moved, grown, shrunk, #REF!),
 *     the cells, widths and filter moved - one code for both axes; clear a row's contents;
 * 10. hidden rows and columns: read and written, hidden and shown, moved with their rows / columns, in the
 *     workbook, the CSV and the text;
 * 11. merged cells: read and written, merge (all, rows, columns) and unmerge, what a merge loses,
 *     formulas over them, rows and columns inserted and deleted, sort / fill / copy / paste, the workbook, the CSV;
 * 12. the frozen row and column: read and written, frozen, moved and unfrozen, the merged cells they refuse, moved
 *     with their rows / columns and gone with them, the workbook's frozen pane.
 *
 * Run: node tests/sheets-model.test.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail !== '' ? ' | ' + String(detail).slice(0, 500) : ''}`); if (!ok) failed++; };
const load = (name) => import(path.join(REPO, 'src/utils/sheets', name));
const m = await load('model.js');
const f = await load('formula.js');
const fmt = await load('format.js');
const ops = await load('ops.js');
const chart = await load('chart.js');
const text = await load('text.js');
const J = JSON.stringify;

/** A sheet from rows of typed input (what a person would type), one array of rows per tab. */
function sheetOf(...tabs) {
  let sheet = m.emptySheet();
  tabs.forEach((rows, t) => {
    if (t > 0) sheet = ops.addTab(sheet);
    rows.forEach((row, r) => row.forEach((input, c) => { if (input !== null && input !== '') sheet = ops.setCellInput(sheet, t, r, c, String(input)); }));
  });
  return sheet;
}
const valuesOf = (sheet, tab = 0) => f.computeSheet(sheet).values[tab];
const show = (v) => (f.isError(v) ? v.code : v);
const at = (sheet, key, tab = 0) => show(valuesOf(sheet, tab).get(key));

// ---------------------------------------------------------------------------------------------------------------
// 1. the model
// ---------------------------------------------------------------------------------------------------------------
check('column names: A, Z, AA, AZ, ZZ and back', m.colName(0) === 'A' && m.colName(25) === 'Z' && m.colName(26) === 'AA' && m.colName(51) === 'AZ' && m.colName(701) === 'ZZ' && m.colIndex('A') === 0 && m.colIndex('AA') === 26 && m.colIndex('ZZ') === 701);
check('cell keys: (6, 5) is F7; parseKey reads it back; junk is null', m.cellKey(6, 5) === 'F7' && J(m.parseKey('F7')) === J({ row: 6, col: 5 }) && m.parseKey('7F') === null && m.parseKey('A0') === null && m.parseKey('') === null);
check('rangeName: one cell, and a range in reading order', m.rangeName({ row: 6, col: 5 }) === 'F7' && m.rangeName({ row: 5, col: 5 }, { row: 1, col: 3 }) === 'D2:F6');
const empty = m.emptySheet();
check('an empty sheet: the format, version 1, one tab "Sheet1" of 100 x 26, no cells', empty.format === 'jacarium-sheet' && empty.version === 1 && empty.tabs.length === 1 && empty.tabs[0].name === 'Sheet1' && empty.tabs[0].rows === 100 && empty.tabs[0].cols === 26 && Object.keys(empty.tabs[0].cells).length === 0);
check('...and it is valid as text', m.readSheet(m.emptySheetText()).sheet !== null && m.isSheetText(m.emptySheetText()) && !m.isSheetText('# A note') && !m.isSheetText('{"format":"other"}'));

let capacity = sheetOf(
  [['Cluster', 'Nodes', 'Cores', 'Owner'], ['alpha', '12', '96', 'Team A'], ['beta', '8', '64', 'Team B'], ['gamma', '20', '160', 'Team A'], ['Total', '=SUM(B2:B4)', '=SUM(C2:C4)', '']],
  [['Pool', 'Share'], ['general', '=Sheet1!B5/2'], ['batch', '25%']],
);
capacity = ops.renameTab(capacity, 0, 'Clusters');
capacity = ops.renameTab(capacity, 1, 'Node pools');
capacity = ops.toggleFlag(capacity, 0, { r1: 0, c1: 0, r2: 0, c2: 3 }, 'b');
capacity = ops.setBorders(capacity, 0, { r1: 4, c1: 0, r2: 4, c2: 3 }, 'top');
capacity = ops.setColumnWidth(capacity, 0, 'A', 180);
const capacityText = m.serializeSheet(capacity);
const reread = m.parseSheet(capacityText);
check('serialize -> parse: the same sheet (tabs, cells, formulas, looks, widths), and the text is stable', J(reread) === J(m.validateSheet(capacity)) && m.serializeSheet(reread) === capacityText);
check('...a formula is kept as its text, a number as a number, the bold and the border as flags', reread.tabs[0].cells.B5.v === '=SUM(B2:B4)' && reread.tabs[0].cells.B2.v === 12 && reread.tabs[0].cells.A1.b === 1 && reread.tabs[0].cells.A5.bd === 't' && reread.tabs[0].widths.A === 180);
check('...renaming a tab rewrote the formula that reads it', reread.tabs[1].cells.B2.v === '=Clusters!B5/2', reread.tabs[1].cells.B2.v);

const problem = (raw) => { const r = m.readSheet(typeof raw === 'string' ? raw : J(raw)); return r.sheet ? '' : r.error; };
const base = () => JSON.parse(capacityText);
const withCell = (cell, key = 'A1') => { const s = base(); s.tabs[0].cells[key] = cell; return s; };
check('untrusted: not JSON, an array, a document', /JSON/i.test(problem('# Notes\n')) && problem('[]') !== '' && problem('null') !== '' && problem('') !== '');
check('untrusted: another format, no version, a newer version (named)', /not a Jacarium sheet/.test(problem({ ...base(), format: 'x' })) && /version/.test(problem({ ...base(), version: undefined })) && /newer version/.test(problem({ ...base(), version: 2 })));
check('untrusted: an unknown key at the top, in a tab, in a cell', /Unknown key "evil"/.test(problem({ ...base(), evil: 1 })) && problem((() => { const s = base(); s.tabs[0].script = 'x'; return s; })()) !== '' && problem(withCell({ v: 1, onclick: 'x' })) !== '');
check('untrusted: no tabs, too many tabs, a tab that is not an object', problem({ ...base(), tabs: [] }) !== '' && problem({ ...base(), tabs: Array.from({ length: m.SHEET_LIMITS.maxTabs + 1 }, (_, i) => ({ id: `t${i}`, name: `T${i}`, rows: 1, cols: 1, cells: {} })) }) !== '' && problem({ ...base(), tabs: ['x'] }) !== '');
check('untrusted: a cell key that is no cell, a cell outside the sheet', /not a cell address/.test(problem('{"format":"jacarium-sheet","version":1,"tabs":[{"name":"A","cells":{"__proto__":{"v":1}}}]}')) && /not a cell address/.test(problem('{"format":"jacarium-sheet","version":1,"tabs":[{"name":"A","cells":{"constructor":{"v":1}}}]}')) && problem(withCell({ v: 1 }, 'A0')) !== '' && problem(withCell({ v: 1 }, 'ZZZ1')) !== '' && problem(withCell({ v: 1 }, `A${m.SHEET_LIMITS.maxRows + 1}`)) !== '');
{
  // names every object answers to, as a cell's address, a column's width, a filter's column, a key of a tab, of a
  // cell and of the sheet: each is refused, and nothing is left on Object.prototype (or on a new object) afterwards
  const names = ['__proto__', 'constructor', 'prototype', 'toString', 'hasOwnProperty'];
  const tabWith = (inner) => `{"format":"jacarium-sheet","version":1,"tabs":[{"name":"A",${inner}}]}`;
  const before = Object.getOwnPropertyNames(Object.prototype).sort().join();
  const refused = names.every((name) => [
    tabWith(`"cells":{"${name}":{"v":1,"polluted":true}}`),
    tabWith(`"cells":{"A1":{"v":1}},"widths":{"${name}":80}`),
    tabWith(`"cells":{"A1":{"v":1}},"filter":{"row":0,"c1":0,"c2":2,"by":{"${name}":{"op":"empty","polluted":true}}}`),
    tabWith(`"cells":{"A1":{"v":1,"${name}":{"polluted":true}}}`),
    tabWith(`"cells":{"A1":{"v":1}},"${name}":{"polluted":true}`),
    `{"format":"jacarium-sheet","version":1,"${name}":{"polluted":true},"tabs":[{"name":"A"}]}`,
  ].every((text) => problem(text) !== ''));
  const clean = Object.getOwnPropertyNames(Object.prototype).sort().join() === before && {}.polluted === undefined && [].polluted === undefined && Object.getPrototypeOf({}) === Object.prototype;
  check('untrusted: "__proto__", "constructor", "prototype" as a cell, a width, a filter column or a key are refused and leave Object.prototype as it was', refused && clean, `refused ${refused}, clean ${clean}`);
  // what IS read keeps its shape: plain objects with the file's columns as their own properties
  const read = m.readSheet(tabWith('"cells":{"A1":{"v":1},"B2":{"v":"x"}},"widths":{"A":80,"C":120},"filter":{"row":0,"c1":0,"c2":2,"by":{"B":{"op":"empty"}}}')).sheet;
  const tab = read && read.tabs[0];
  check('untrusted: the widths and the filter\'s columns that are read are a plain object\'s own properties', !!tab && Object.getPrototypeOf(tab.widths) === Object.prototype && Object.getPrototypeOf(tab.filter.by) === Object.prototype && Object.getPrototypeOf(tab.cells) === Object.prototype
    && J(tab.widths) === '{"A":80,"C":120}' && J(tab.filter.by) === '{"B":{"op":"empty"}}' && J(Object.keys(tab.cells)) === '["A1","B2"]' && J(m.readSheet(tabWith('"cells":{"A1":{"v":1}}')).sheet.tabs[0].widths) === '{}');
}
check('untrusted: a value that is an object or an array, an over-long text', problem(withCell({ v: { a: 1 } })) !== '' && problem(withCell({ v: [1] })) !== '' && problem(withCell({ v: 'x'.repeat(m.SHEET_LIMITS.maxText + 1) })) !== '');
check('untrusted: bad flags, alignment, number format, decimals, borders', problem(withCell({ v: 1, b: 'yes' })) !== '' && problem(withCell({ v: 1, a: 'justify' })) !== '' && problem(withCell({ v: 1, f: 'url(x)' })) !== '' && problem(withCell({ v: 1, d: 99 })) !== '' && problem(withCell({ v: 1, bd: 'x' })) !== '');
check('untrusted: bad sizes, widths and filter', problem((() => { const s = base(); s.tabs[0].rows = -1; return s; })()) !== '' && problem((() => { const s = base(); s.tabs[0].cols = m.SHEET_LIMITS.maxCols + 1; return s; })()) !== '' && problem((() => { const s = base(); s.tabs[0].widths = { A: 'wide' }; return s; })()) !== '' && problem((() => { const s = base(); s.tabs[0].widths = { '1': 100 }; return s; })()) !== '' && problem((() => { const s = base(); s.tabs[0].filter = { col: 'A', q: 1 }; return s; })()) !== '');
check('untrusted: a tab name that is empty, too long, or holds a character a reference cannot carry; a repeated name', problem((() => { const s = base(); s.tabs[0].name = ''; return s; })()) !== '' && problem((() => { const s = base(); s.tabs[0].name = 'x'.repeat(m.SHEET_LIMITS.maxTabName + 1); return s; })()) !== '' && problem((() => { const s = base(); s.tabs[0].name = 'a:b'; return s; })()) !== '' && problem((() => { const s = base(); s.tabs[0].name = "'quoted'"; return s; })()) !== '' && problem((() => { const s = base(); s.tabs[1].name = 'clusters'; return s; })()) !== '');
// a sheet has no size cap of its own (like a document): what was "too many cells" and "too large" is read
{
  const many = { format: 'jacarium-sheet', version: 1, tabs: [{ id: 't1', name: 'Big', rows: 100000, cols: 26, cells: {} }] };
  for (let i = 0; i <= 700000; i++) many.tabs[0].cells[m.cellKey(Math.floor(i / 26), i % 26)] = { v: `row ${i}` };
  const text = JSON.stringify(many);
  check('700,001 cells and 17 MB of text - over the caps a sheet had (250,000 cells, 16 MB) - are a sheet', text.length > 16 * 1024 * 1024 && problem(text) === '' && Object.keys(m.parseSheet(text).tabs[0].cells).length === 700001, problem(text));
  check('the limits are of a sheet\'s shape: 2,097,152 rows and 8,300,000 filled cells in a tab, A..ZZ, 64 tabs - no size of the text, no count for the whole sheet', m.SHEET_LIMITS.maxRows === 2097152 && m.SHEET_LIMITS.maxTabCells === 8300000 && m.SHEET_LIMITS.maxCols === 702 && m.SHEET_LIMITS.maxTabs === 64 && m.SHEET_LIMITS.maxBytes === undefined && m.SHEET_LIMITS.maxCells === undefined);
  check('the last row a tab may have is a cell; the one after it is not', m.parseKey(`A${m.SHEET_LIMITS.maxRows}`).row === m.SHEET_LIMITS.maxRows - 1 && m.parseKey(`A${m.SHEET_LIMITS.maxRows + 1}`) === null && problem(`{"format":"jacarium-sheet","version":1,"tabs":[{"name":"A","cells":{"A${m.SHEET_LIMITS.maxRows}":{"v":1}}}]}`) === '');
  // (8,000,001 cells cannot be made in a quick test: the rule is read in the source, and the editor's own check is run on a tab that says it is full)
  check('more than 8,300,000 filled cells in one tab are refused with a message - when read, and when the engine itself gives up', /filled > SHEET_LIMITS\.maxTabCells\) fail\(/.test(fs.readFileSync(path.join(REPO, 'src/utils/sheets/model.js'), 'utf8')) && /error instanceof RangeError \?/.test(fs.readFileSync(path.join(REPO, 'src/utils/sheets/model.js'), 'utf8')));
  const full = m.emptySheet(); full.tabs[0].cells = { A1: { v: 1 } };
  m.registerCells(full.tabs[0], { count: m.SHEET_LIMITS.maxTabCells, rows: 1, cols: 1, tall: [] });
  const refusedPut = (() => { try { ops.record(full, (s) => ops.setCellInput(s, 0, 5, 5, 'one more'), { inPlace: true }); return ''; } catch (e) { return e.message; } })();
  check('a tab that is full takes no new cell (a message), an existing cell of it can still be changed, and nothing is left half done', /at most 8,300,000 filled cells/.test(refusedPut) && full.tabs[0].cells.F6 === undefined && ops.record(full, (s) => ops.setCellInput(s, 0, 0, 0, '2'), { inPlace: true }).next.tabs[0].cells.A1.v === 2, refusedPut);
}
check('an empty text is refused', /empty/.test(m.readSheet('   ').error || '') && /empty/.test(m.readSheet('').error || ''));
check('readSheet never throws: the error is a message, the sheet null', (() => { try { return [undefined, null, 12, {}, '{', '{"format":"jacarium-sheet","version":1,"tabs":[{"cells":{"A1":{"v":{}}}}]}'].every((x) => { const r = m.readSheet(x); return r.sheet === null && typeof r.error === 'string' && r.error.length > 0; }); } catch (e) { return false; } })());
check('a valid sheet comes back as a fresh, normalized copy (the input is not kept)', (() => { const raw = base(); const s = m.validateSheet(raw); return s !== raw && s.tabs !== raw.tabs && s.tabs[0].cells !== raw.tabs[0].cells; })());
check('an "active" past the last tab is brought back to it', m.validateSheet({ ...base(), active: 9 }).active === 1);

// ---------------------------------------------------------------------------------------------------------------
// 2. formulas
// ---------------------------------------------------------------------------------------------------------------
const calc = (input, rows = [['1', '2', '3'], ['4', '5', '6'], ['text', '', 'TRUE']]) => { const s = ops.setCellInput(sheetOf(rows), 0, 9, 9, input); return at(s, 'J10'); };
check('references and arithmetic: =A1+B1*C1 is 7; =(A1+B1)*C1 is 9', calc('=A1+B1*C1') === 7 && calc('=(A1+B1)*C1') === 9);
check('precedence: 2^3^2 is 64 (left to right, as spreadsheets do), -2^2 is 4, 10-4-3 is 3, 2*3%  is 0.06', calc('=2^3^2') === 64 && calc('=-2^2') === 4 && calc('=10-4-3') === 3 && Math.abs(calc('=2*3%') - 0.06) < 1e-12);
check('text: & joins, numbers become text; a quote is doubled', calc('="n="&A1+B1') === 'n=3' && calc('="say ""hi"""') === 'say "hi"');
check('comparisons: = <> < > <= >=, text without case, 0.1+0.2=0.3', calc('=A1<B1') === true && calc('=A1>=B1') === false && calc('=A1<>B1') === true && calc('="Alpha"="alpha"') === true && calc('=0.1+0.2=0.3') === true);
check('ranges: SUM, AVERAGE, MIN, MAX, COUNT, COUNTA over A1:C3 (text and blanks left out of the numbers)', calc('=SUM(A1:C2)') === 21 && calc('=AVERAGE(A1:C2)') === 3.5 && calc('=MIN(A1:C2)') === 1 && calc('=MAX(A1:C2)') === 6 && calc('=COUNT(A1:C3)') === 6 && calc('=COUNTA(A1:C3)') === 8);
check('a range written backwards, a whole column, several arguments', calc('=SUM(C2:A1)') === 21 && calc('=SUM(A:A)') === 5 && calc('=SUM(A1,B2,10)') === 16 && calc('=SUM(A:B)') === 12);
check('absolute marks are read: =$A$1+B$2', calc('=$A$1+B$2') === 6);
check('ROUND (also to tens and negative), ABS, INT, MOD, SQRT, POWER', calc('=ROUND(3.14159,2)') === 3.14 && calc('=ROUND(1234.5,-2)') === 1200 && calc('=ROUND(-2.5,0)') === -3 && calc('=ROUND(2.5)') === 3 && calc('=ABS(-4)') === 4 && calc('=INT(-1.5)') === -2 && calc('=MOD(7,3)') === 1 && calc('=SQRT(16)') === 4 && calc('=POWER(2,10)') === 1024);
check('IF (only the branch taken is evaluated), AND, OR, NOT', calc('=IF(A1>0,"yes",1/0)') === 'yes' && calc('=IF(A1>5,1/0,"no")') === 'no' && calc('=AND(A1=1,B1=2)') === true && calc('=OR(A1=9,B1=9)') === false && calc('=NOT(A1=1)') === false && calc('=IF(A1=1,10)') === 10);
check('CONCAT / CONCATENATE, LEN, UPPER, LOWER, TRIM, LEFT, RIGHT, MID', calc('=CONCAT(A3,"-",A1)') === 'text-1' && calc('=CONCATENATE("a","b")') === 'ab' && calc('=LEN(A3)') === 4 && calc('=UPPER(A3)') === 'TEXT' && calc('=LOWER("ABC")') === 'abc' && calc('=TRIM("  a  b ")') === 'a b' && calc('=LEFT(A3,2)') === 'te' && calc('=RIGHT(A3,2)') === 'xt' && calc('=MID(A3,2,2)') === 'ex');
check('COUNTIF, SUMIF, MEDIAN, PRODUCT, ISBLANK / ISNUMBER / ISTEXT', calc('=COUNTIF(A1:C2,">3")') === 3 && calc('=SUMIF(A1:C2,">3")') === 15 && calc('=MEDIAN(A1:C1)') === 2 && calc('=PRODUCT(A1:C1)') === 6 && calc('=ISBLANK(B3)') === true && calc('=ISNUMBER(A1)') === true && calc('=ISTEXT(A3)') === true);
check('function names in any case, spaces, and ";" between arguments', calc('=sum( A1 ; B1 )') === 3 && calc('= Average(A1:C1)') === 2);
check('errors: #DIV/0!, #VALUE!, #NAME?, #REF! (no such tab), a syntax error', calc('=1/0') === '#DIV/0!' && calc('="x"+1') === '#VALUE!' && calc('=NOPE(1)') === '#NAME?' && calc('=Missing!A1') === '#REF!' && calc('=1+') === '#ERROR!' && calc('=SUM(A1') === '#ERROR!' && calc('=)') === '#ERROR!');
check('an error travels through the formulas that read it; IFERROR stops it', (() => { const s = sheetOf([['=1/0', '=A1+1', '=IFERROR(A1,"none")', '=SUM(A1:B1)']]); return at(s, 'B1') === '#DIV/0!' && at(s, 'C1') === 'none' && at(s, 'D1') === '#DIV/0!'; })());
check('AVERAGE of nothing is #DIV/0!; a blank cell is 0 in arithmetic and "" in text', calc('=AVERAGE(B3:B3)') === '#DIV/0!' && calc('=B3+1') === 1 && calc('=B3&"x"') === 'x');
// (a cell reference as an argument is a range of one cell: =SUM(B2:C2, D2) is =SUM(B2:D2), as a spreadsheet has it)
{
  // row 2: B 1, C 2, D the text abc, E the TEXT 5 ('5), F TRUE, G nothing, H an error, I a formula that gives ""; the tab "Q1 Sales": D2 a text, A1 7
  const refs = sheetOf([[], ['', '1', '2', 'abc', "'5", 'TRUE', '', '=1/0', '=""']], [['7'], ['', '', '', 'xyz']]);
  const renamed = ops.renameTab(refs, 1, 'Q1 Sales');
  const ref = (input, sheet = renamed) => at(ops.setCellInput(sheet, 0, 9, 9, input), 'J10');
  const AGG = ['SUM', 'AVERAGE', 'MIN', 'MAX', 'PRODUCT', 'MEDIAN', 'COUNT'];
  const all = (args) => AGG.map((name) => ref(`=${name}(${args})`));
  const plain = [3, 1.5, 1, 2, 2, 1.5, 2];   // what the seven give for B2:C2 alone
  check('typed 5 is the number 5 in its cell, \'5 the text "5", TRUE the value true', refs.tabs[0].cells.B2.v === 1 && refs.tabs[0].cells.E2.v === '5' && refs.tabs[0].cells.F2.v === true);
  check('a text in a cell referenced on its own is skipped, as it is in a range: =AVERAGE(B2:C2, D2) is 1.5, =SUM(B2:C2, D2) 3, =MAX(B2:C2, D2) 2 - what =AVERAGE(B2:C2, D2:D2) always was', ref('=AVERAGE(B2:C2, D2)') === 1.5 && ref('=AVERAGE(B2:C2, D2:D2)') === 1.5 && ref('=SUM(B2:C2, D2)') === 3 && ref('=MAX(B2:C2, D2)') === 2, J([ref('=AVERAGE(B2:C2, D2)'), ref('=SUM(B2:C2, D2)'), ref('=MAX(B2:C2, D2)')]));
  check('...by SUM, AVERAGE, MIN, MAX, PRODUCT, MEDIAN and COUNT alike, and the same as with D2:D2', J(all('B2:C2, D2')) === J(plain) && J(all('B2:C2, D2:D2')) === J(plain), J(all('B2:C2, D2')));
  check('...a text that reads as a number too (\'5 in E2: =AVERAGE(B2:C2, E2) is 1.5, not 2.67), TRUE / FALSE (F2), an empty cell (G2) and a formula that gives "" (I2)', ['E2', 'F2', 'G2', 'I2'].every((cell) => J(all(`B2:C2, ${cell}`)) === J(plain) && J(all(`B2:C2, ${cell}:${cell}`)) === J(plain)), J(['E2', 'F2', 'G2', 'I2'].map((cell) => all(`B2:C2, ${cell}`))));
  check('a NUMBER in a referenced cell counts, and absolute marks and brackets change nothing: =SUM(B2, C2) 3, =AVERAGE($B$2, (C2)) 1.5, =COUNT(B2, C2, D2) 2', ref('=SUM(B2, C2)') === 3 && ref('=AVERAGE($B$2, (C2))') === 1.5 && ref('=COUNT(B2, C2, D2)') === 2 && ref('=PRODUCT(B2, C2, D2)') === 2 && ref('=MEDIAN(C2, D2)') === 2 && ref('=MIN(C2, D2)') === 2);
  check('a value WRITTEN into the formula is converted, as before: =SUM(1, TRUE) 2, =SUM("3", 1) 4, =AVERAGE("3", 1) 2, =MAX("3", 1) 3, =MIN(1, TRUE, 5) 1, =PRODUCT("3", 2) 6, =MEDIAN("3", 1) 2, =COUNT("3", 1, TRUE, "abc") 3', ref('=SUM(1, TRUE)') === 2 && ref('=SUM("3", 1)') === 4 && ref('=AVERAGE("3", 1)') === 2 && ref('=MAX("3", 1)') === 3 && ref('=MIN(1, TRUE, 5)') === 1 && ref('=PRODUCT("3", 2)') === 6 && ref('=MEDIAN("3", 1)') === 2 && ref('=COUNT("3", 1, TRUE, "abc")') === 3);
  check('...and a text that is no number is #VALUE! there: =SUM("abc"), =SUM(B2:C2, "abc"), =AVERAGE("abc"), =MAX(1, "abc"), =PRODUCT("x"), =MEDIAN("x") - a computed value too: =SUM(D2&""), =SUM(+D2)', ['=SUM("abc")', '=SUM(B2:C2, "abc")', '=AVERAGE("abc")', '=MIN("abc")', '=MAX(1, "abc")', '=PRODUCT("x")', '=MEDIAN("x")', '=SUM(D2&"")', '=SUM(+D2)'].every((t) => ref(t) === '#VALUE!'), J(['=SUM("abc")', '=SUM(B2:C2, "abc")', '=SUM(D2&"")', '=SUM(+D2)'].map((t) => ref(t))));
  check('another tab: =AVERAGE(B2:C2, \'Q1 Sales\'!D2) is 1.5 (a text there), =SUM(B2:C2, \'Q1 Sales\'!A1) 10, with a plain name the same; no such tab is #REF!', ref("=AVERAGE(B2:C2, 'Q1 Sales'!D2)") === 1.5 && ref("=SUM(B2:C2, 'Q1 Sales'!A1)") === 10 && ref('=AVERAGE(B2:C2, Sheet2!D2)', refs) === 1.5 && ref('=SUM(B2:C2, Sheet2!A1)', refs) === 10 && ref('=SUM(B2:C2, Nope!D2)') === '#REF!', J([ref("=AVERAGE(B2:C2, 'Q1 Sales'!D2)"), ref("=SUM(B2:C2, 'Q1 Sales'!A1)"), ref('=AVERAGE(B2:C2, Sheet2!D2)', refs), ref('=SUM(B2:C2, Nope!D2)')]));
  check('an error in a referenced cell is the result (H2 is #DIV/0!): SUM, AVERAGE, MIN, MAX, PRODUCT, MEDIAN - COUNT counts numbers, and an error is none (0, as in a range)', J(all('B2:C2, H2')) === J([...Array(6).fill('#DIV/0!'), 2]) && J(all('H2')) === J([...Array(6).fill('#DIV/0!'), 0]) && J(all('B2:C2, H2:H2')) === J(all('B2:C2, H2')), J([all('B2:C2, H2'), all('H2')]));
  check('nothing to compute with - a text alone (D2), an empty cell alone (G2), both: SUM 0, AVERAGE #DIV/0!, MIN 0, MAX 0, PRODUCT 1, MEDIAN an error, COUNT 0', ['D2', 'G2', 'D2, G2', 'G2:G2', 'D2:G2', 'E2', 'F2'].every((args) => J(all(args)) === J([0, '#DIV/0!', 0, 0, 1, '#VALUE!', 0])), J(['D2', 'G2', 'D2, G2', 'E2', 'F2'].map(all)));
  check('a whole column beside a cell: =SUM(B:C, D2) is 3, =AVERAGE(D:D, B2) 1, =AVERAGE(D:D) #DIV/0!', ref('=SUM(B:C, D2)') === 3 && ref('=AVERAGE(D:D, B2)') === 1 && ref('=AVERAGE(D:D)') === '#DIV/0!' && ref('=COUNT(B:I, D2)') === 2);
  check('COUNTA counts what is not empty - a text, TRUE, an error and a "" a formula gives, in a cell as in a range: =COUNTA(D2) 1, =COUNTA(G2) 0, =COUNTA(H2) 1, =COUNTA(I2) 1, =COUNTA(B2:I2) 7, =COUNTA(B2, G2, "x", "") 3', ref('=COUNTA(D2)') === 1 && ref('=COUNTA(G2)') === 0 && ref('=COUNTA(H2)') === 1 && ref('=COUNTA(I2)') === 1 && ref('=COUNTA(I2:I2)') === 1 && ref('=COUNTA(B2:I2)') === 7 && ref('=COUNTA(B2, G2, "x", "")') === 3, J(['=COUNTA(D2)', '=COUNTA(G2)', '=COUNTA(H2)', '=COUNTA(I2)', '=COUNTA(B2:I2)', '=COUNTA(B2, G2, "x", "")'].map((t) => ref(t))));
  check('CONCAT is as it was, a cell and a range alike: =CONCAT(B2:C2, D2) "12abc", =CONCAT(D2, G2, E2, F2) "abc5TRUE", an error in a cell is the result', ref('=CONCAT(B2:C2, D2)') === '12abc' && ref('=CONCAT(B2:C2, D2:D2)') === '12abc' && ref('=CONCAT(D2, G2, E2, F2)') === 'abc5TRUE' && ref('=CONCATENATE(B2, H2)') === '#DIV/0!');
  check('AND / OR: a text and an empty cell in a reference are skipped (=AND(B2>0, D2) TRUE, =AND(TRUE, G2) TRUE, =OR(FALSE, D2) FALSE), a number and TRUE / FALSE in one count (=AND(F2, B2) TRUE, =OR(G2, F2) TRUE); with nothing to test #VALUE! (=AND(D2), =OR(G2)); a text written there is #VALUE! (=AND(TRUE, "abc")) and "TRUE" is TRUE', ref('=AND(B2>0, D2)') === true && ref('=AND(TRUE, G2)') === true && ref('=OR(FALSE, D2)') === false && ref('=AND(F2, B2)') === true && ref('=OR(G2, F2)') === true && ref('=AND(D2)') === '#VALUE!' && ref('=OR(G2)') === '#VALUE!' && ref('=AND(D2:D2)') === '#VALUE!' && ref('=AND(TRUE, "abc")') === '#VALUE!' && ref('=AND("TRUE", 1)') === true && ref('=AND(TRUE, H2)') === '#DIV/0!', J(['=AND(B2>0, D2)', '=AND(TRUE, G2)', '=OR(FALSE, D2)', '=AND(F2, B2)', '=OR(G2, F2)', '=AND(D2)', '=OR(G2)', '=AND(TRUE, "abc")', '=AND("TRUE", 1)', '=AND(TRUE, H2)'].map((t) => ref(t))));
  check('COUNTIF / SUMIF take a single cell as their range (=COUNTIF(B2, ">0") 1, =SUMIF(C2, ">0") 2, =SUMIF(B2:C2, ">0", B2) 3: the sum range starts there), a value there is #VALUE! (=COUNTIF(5, 5), =SUMIF(B2:C2, 1, 5))', ref('=COUNTIF(B2, ">0")') === 1 && ref('=COUNTIF(D2, "abc")') === 1 && ref('=SUMIF(C2, ">0")') === 2 && ref('=SUMIF(B2:C2, ">0", B2)') === 3 && ref("=COUNTIF('Q1 Sales'!A1, 7)") === 1 && ref('=COUNTIF(5, 5)') === '#VALUE!' && ref('=SUMIF(B2:C2, 1, 5)') === '#VALUE!', J(['=COUNTIF(B2, ">0")', '=SUMIF(C2, ">0")', '=SUMIF(B2:C2, ">0", B2)', '=COUNTIF(5, 5)'].map((t) => ref(t))));
  check('the functions of ONE value read the cell as before: =ROUND(D2) #VALUE!, =ROUND(E2) 5, =ABS(G2) 0, =LEN(D2) 3, =NOT(F2) FALSE, =IF(F2, D2, 1) "abc", =UPPER(D2), an error in the cell is the result (=ROUND(H2), =LEN(H2), =NOT(H2)); ISBLANK / ISNUMBER / ISTEXT of a cell with an error are FALSE, as of a range of one cell', ref('=ROUND(D2)') === '#VALUE!' && ref('=ROUND(E2)') === 5 && ref('=ABS(G2)') === 0 && ref('=LEN(D2)') === 3 && ref('=NOT(F2)') === false && ref('=IF(F2, D2, 1)') === 'abc' && ref('=UPPER(D2)') === 'ABC' && ['=ROUND(H2)', '=LEN(H2)', '=NOT(H2)', '=LEFT(D2, H2)'].every((t) => ref(t) === '#DIV/0!') && ['=ISBLANK(H2)', '=ISNUMBER(H2)', '=ISTEXT(H2)', '=ISBLANK(H2:H2)'].every((t) => ref(t) === false) && ref('=ISBLANK(G2)') === true && ref('=ISNUMBER(B2)') === true && ref('=ISTEXT(D2)') === true, J(['=ROUND(D2)', '=ROUND(E2)', '=ABS(G2)', '=LEN(D2)', '=NOT(F2)', '=IF(F2, D2, 1)', '=ROUND(H2)', '=ISBLANK(H2)', '=ISNUMBER(H2)', '=ISTEXT(H2)'].map((t) => ref(t))));
  check('outside a function nothing changed: =D2+1 is #VALUE!, =E2+1 6, =G2+1 1, =D2 the text, =H2 the error', ref('=D2+1') === '#VALUE!' && ref('=E2+1') === 6 && ref('=G2+1') === 1 && ref('=D2') === 'abc' && ref('=H2') === '#DIV/0!');
  check('a formula that reads its own cell through a function is still #CIRC!', at(sheetOf([['=SUM(A1)', '=AVERAGE(B2:C2, B1)', '=COUNTA(D1)']]), 'A1') === '#CIRC!' && at(sheetOf([['=SUM(A1)', '=AVERAGE(B2:C2, B1)']]), 'B1') === '#CIRC!');
}

// dependency order: the cells are written in the "wrong" order on purpose
const chain = sheetOf([['=B1+1', '=C1+1', '=D1+1', '5']]);
check('recalculation follows the dependencies, whatever the order of the cells: 8, 7, 6, 5', at(chain, 'A1') === 8 && at(chain, 'B1') === 7 && at(chain, 'C1') === 6);
const long = (() => { let s = m.emptySheet(); s = ops.growTab(s, 0, 3000, 1); const changes = { A1: { v: 1 } }; for (let r = 1; r < 3000; r++) changes[`A${r + 1}`] = { v: `=A${r}+1` }; return ops.putCells(s, 0, changes); })();
check('a chain of 3,000 formulas is computed without recursion running out (A3000 is 3000)', at(long, 'A3000') === 3000);
const cyc = sheetOf([['=B1', '=C1', '=A1', '=A1+1', '7', '=E1*2']]);
check('a cycle: every cell on it is #CIRC!, and so is a cell that reads it', at(cyc, 'A1') === '#CIRC!' && at(cyc, 'B1') === '#CIRC!' && at(cyc, 'C1') === '#CIRC!' && at(cyc, 'D1') === '#CIRC!');
check('...the cells that have nothing to do with it are computed', at(cyc, 'E1') === 7 && at(cyc, 'F1') === 14);
check('a cell that reads itself, and one inside its own range, are #CIRC!', at(sheetOf([['=A1']]), 'A1') === '#CIRC!' && at(sheetOf([['1'], ['=SUM(A1:A2)']]), 'A2') === '#CIRC!');
check('other tabs: a plain name, a quoted name, a range; a cycle across tabs', at(capacity, 'B2', 1) === 20 && (() => { const s = sheetOf([['1', '2']], [["='Sheet1'!A1+SUM(Sheet1!A1:B1)"]]); return at(s, 'A1', 1) === 4; })() && (() => { const s = sheetOf([['=Sheet2!A1']], [['=Sheet1!A1']]); return at(s, 'A1', 0) === '#CIRC!' && at(s, 'A1', 1) === '#CIRC!'; })());
check('a deleted tab leaves #REF! in the formulas that read it', (() => { const s = ops.deleteTab(capacity, 0); return at(s, 'B2', 0) === '#REF!'; })());
check('a text that begins with "=" but is marked as text (t: 1) is not computed', (() => { const s = ops.putCells(m.emptySheet(), 0, { A1: { v: '=1+1', t: 1 } }); return at(s, 'A1') === '=1+1'; })());

// nothing is run as code
const sources = ['formula.js', 'model.js', 'ops.js', 'csv.js', 'xlsx.js', 'format.js', 'text.js', 'chart.js', 'csvImport.js'].map((n) => fs.readFileSync(path.join(REPO, 'src/utils/sheets', n), 'utf8')).join('\n');
check('no eval, no Function constructor, no dynamic code anywhere in the sheet modules', !/\beval\s*\(|new\s+Function\b|\bFunction\s*\(|setTimeout\s*\(\s*['"`]|import\s*\(\s*[^'"]/.test(sources));
globalThis.__sheetPwned = false;
const hostile = ['=globalThis.__sheetPwned=true', '=constructor.constructor("globalThis.__sheetPwned=true")()', '=__proto__', '=toString()', '=A1.constructor', '=process.exit(1)', '=SUM(constructor)', '=hasOwnProperty("a")', '=valueOf()', '=[1,2]', '={1}', '=`x`', '=A1;B1'];
check('hostile formulas are errors, never run: object members, prototype names, other syntax', hostile.every((h) => typeof calc(h) === 'string' && /^#/.test(calc(h))) && globalThis.__sheetPwned === false, J(hostile.map((h) => calc(h))));
check('a function name that is an Object.prototype member is #NAME?, not a call', calc('=CONSTRUCTOR(1)') === '#NAME?' && calc('=TOSTRING()') === '#NAME?' && calc('=__PROTO__(1)') === '#NAME?');
check('an over-long formula and one nested too deep are refused, not parsed for ever', calc(`=${'1+'.repeat(5000)}1`) === '#ERROR!' && calc(`=${'('.repeat(200)}1${')'.repeat(200)}`) === '#ERROR!');
check('the functions the brief names are all there', ['SUM', 'AVERAGE', 'MIN', 'MAX', 'COUNT', 'COUNTA', 'ROUND', 'IF', 'AND', 'OR', 'NOT', 'ABS', 'CONCAT', 'CONCATENATE', 'LEN', 'UPPER', 'LOWER'].every((n) => f.FUNCTION_NAMES.includes(n)));

// ---------------------------------------------------------------------------------------------------------------
// 3. shiftFormula, formulaSpans
// ---------------------------------------------------------------------------------------------------------------
check('shiftFormula: relative parts move, $ parts stay, other tabs and whole columns too', f.shiftFormula("=SUM($A1:B$2)+'My tab'!C3+A:B", 1, 1) === "=SUM($A2:C$2)+'My tab'!D4+B:C", f.shiftFormula("=SUM($A1:B$2)+'My tab'!C3+A:B", 1, 1));
check('...a reference pushed off the sheet becomes #REF!; text inside quotes is not touched', /#REF!/.test(f.shiftFormula('=A1+1', -1, 0)) && f.shiftFormula('="A1"&B1', 1, 0) === '="A1"&B2');
const spans = f.formulaSpans('=AVERAGE(F2:F6)*2&"x"');
check('formulaSpans: the function, the range, the number and the string are told apart; the text is whole', spans.map((s) => s.text).join('') === '=AVERAGE(F2:F6)*2&"x"' && spans.some((s) => s.kind === 'fn' && s.text === 'AVERAGE') && spans.some((s) => s.kind === 'ref' && s.text === 'F2:F6') && spans.some((s) => s.kind === 'num' && s.text === '2') && spans.some((s) => s.kind === 'str' && s.text === '"x"'), J(spans));
check('...a formula that cannot be read is still shown whole', f.formulaSpans('=SUM(A1:').map((s) => s.text).join('') === '=SUM(A1:');
// (pointing: a click on a cell while a formula is typed - where a reference can go, how a tab is named, what is outlined)
check('formulaSpans: a reference to another tab is a kind of its own (its colour in the formula bar), with its range as one piece', J(f.formulaSpans("=SUM('Q1 Sales'!B3:B5)+Data!A1+C2").filter((x) => x.kind !== 'plain')) === J([{ text: 'SUM', kind: 'fn' }, { text: "'Q1 Sales'!B3:B5", kind: 'xref' }, { text: 'Data!A1', kind: 'xref' }, { text: 'C2', kind: 'ref' }]));
check('referencePlace: a reference can go after "=", "(", ",", an operator and the ":" of a range - spaces and line breaks between do not matter', ['=', '=SUM(', '=SUM(A1,', '=A1+', '=A1 * ', '=A1&', '=A1<', '=A1>=', '=SUM(A1:', '=SUM(A1,\n '].every((t) => f.referencePlace(t, t.length)));
check('...not after a reference, a number, a name or a closing bracket; not in a text in quotes; not in a text that is no formula, nor before its "="', ['=A1', '=12', '=SUM', '=SUM(A1)', '="a,', '="a"&"b(', 'plain,', '', "'=A1+"].every((t) => !f.referencePlace(t, t.length)) && !f.referencePlace('=A1+', 0) && f.referencePlace('="a,"&', 6));
check('...in the middle of a formula: before a closing bracket, a comma or an operator, and over what is selected there', f.referencePlace('=SUM()', 5) && f.referencePlace('=SUM(,B1)', 5) && f.referencePlace('=IF(A1>0,)', 9) && !f.referencePlace('=SUM(A1)', 5) && f.referencePlace('=SUM(A1)', 5, 7) && f.referencePlace('=+B1', 1) && !f.referencePlace('=A1+B1', 4, 99));
check('quoteSheetName: a name is written as it is, or in single quotes when it needs them (a space, a digit first, a quote doubled)', f.quoteSheetName('Data') === 'Data' && f.quoteSheetName('Q1 Sales') === "'Q1 Sales'" && f.quoteSheetName('2024') === "'2024'" && f.quoteSheetName("Bob's") === "'Bob''s'" && at(m.validateSheet({ format: 'jacarium-sheet', version: 1, tabs: [{ name: 'Sum', cells: { A1: { v: `=SUM(${f.quoteSheetName('Q1 Sales')}!B3:B4)+${f.quoteSheetName("Bob's")}!A1` } } }, { name: 'Q1 Sales', cells: { B3: { v: 10 }, B4: { v: 20 } } }, { name: "Bob's", cells: { A1: { v: 5 } } }] }), 'A1') === 35);
check('formulaRefs: the cells a formula names - a cell, a range (in any order), a whole column, each with its tab\'s name as written or null for its own tab; none of a text that cannot be read', J(f.formulaRefs("=B3+SUM(D7:B4)+SUM(A:B)+'Q1 Sales'!B3:B5+Data!C1")) === J([{ sheet: null, r1: 2, c1: 1, r2: 2, c2: 1 }, { sheet: null, r1: 3, c1: 1, r2: 6, c2: 3 }, { sheet: null, r1: 0, c1: 0, r2: null, c2: 1 }, { sheet: 'Q1 Sales', r1: 2, c1: 1, r2: 4, c2: 1 }, { sheet: 'Data', r1: 0, c1: 2, r2: 0, c2: 2 }]) && f.formulaRefs("=SUM(A:B)")[0].r2 === Infinity && J(f.formulaRefs('=SUM(B2:')) === J([{ sheet: null, r1: 1, c1: 1, r2: 1, c2: 1 }]) && J(f.formulaRefs('plain B2')) === '[]' && J(f.formulaRefs('="B2')) === '[]');

// ---------------------------------------------------------------------------------------------------------------
// 4. what a cell shows; what typing and importing mean
// ---------------------------------------------------------------------------------------------------------------
check('numbers: thousands separators, no trailing noise; plain has none', fmt.formatValue(1536) === '1,536' && fmt.formatValue(1234.5678) === '1,234.5678' && fmt.formatValue(1234.5678, { d: 2 }) === '1,234.57' && fmt.formatValue(0.1 + 0.2) === '0.3' && fmt.formatValue(2026, { f: 'plain' }) === '2026' && fmt.formatValue(-1234567) === '-1,234,567');
check('currency, percent, fixed decimals', fmt.formatValue(-1234.5, { f: 'currency' }) === '-$1,234.50' && fmt.formatValue(0.634, { f: 'percent' }) === '63.4%' && fmt.formatValue(0.78, { f: 'percent' }) === '78%' && fmt.formatValue(3, { d: 2 }) === '3.00' && fmt.formatValue(0.5, { f: 'percent', d: 1 }) === '50.0%');
check('booleans, text, blanks and errors', fmt.formatValue(true) === 'TRUE' && fmt.formatValue(false) === 'FALSE' && fmt.formatValue('alpha') === 'alpha' && fmt.formatValue(undefined) === '' && fmt.formatValue(f.ERR.DIV0) === '#DIV/0!');
check('alignment: numbers right, text left, booleans and errors centred; the cell\'s own choice wins', fmt.alignmentOf(5) === 'r' && fmt.alignmentOf('x') === 'l' && fmt.alignmentOf(true) === 'c' && fmt.alignmentOf(f.ERR.REF) === 'c' && fmt.alignmentOf(5, { a: 'l' }) === 'l');
const typed = (t) => fmt.parseInput(t);
check('typing: a number, a grouped number, a percent, an amount, TRUE, text, a formula', typed('12').v === 12 && typed('1,234.5').v === 1234.5 && typed('12%').v === 0.12 && typed('12%').f === 'percent' && typed('$5').v === 5 && typed('$5').f === 'currency' && typed('true').v === true && typed('alpha').v === 'alpha' && typed('=A1').v === '=A1' && typed('=A1').t === undefined);
check('typing: a leading apostrophe makes text (also of a formula or a number); nothing typed is no cell', typed("'=A1").v === '=A1' && typed("'=A1").t === 1 && typed("'007").v === '007' && typed("'007").t === 1 && typed('') === null && typed("'") === null);
check('editText gives back what was typed: the formula, the number, the apostrophe of a text that looks like a formula', fmt.editText({ v: '=A1' }) === '=A1' && fmt.editText({ v: 12.5 }) === '12.5' && fmt.editText({ v: '=A1', t: 1 }) === "'=A1" && fmt.editText(null) === '' && fmt.editText({ v: true }) === 'TRUE');
const det = (t, o) => fmt.detectCell(t, o);
check('importing: "=..." "+..." "-..." "@..." are TEXT, never a formula', det('=1+1').t === 1 && det('=1+1').v === '=1+1' && det('+cmd').v === '+cmd' && typeof det('+cmd').v === 'string' && det('-x').v === '-x' && det('@SUM(A1)').v === '@SUM(A1)' && det('=HYPERLINK("http://example.invalid","x")').t === 1);
check('...a number is a number (also negative and signed), a code with leading zeros stays text', det('-5').v === -5 && det('+5').v === 5 && det('3.5').v === 3.5 && det('007').v === '007' && det('1e3').v === 1000 && det('') === null);
check('...a formula only when asked for (Keep formulas)', det('=A1*2', { formulas: true }).v === '=A1*2' && det('=A1*2', { formulas: true }).t === undefined && det('+A1', { formulas: true }).v === '+A1' && det('@A1', { formulas: true }).v === '@A1');

// ---------------------------------------------------------------------------------------------------------------
// 5. the changes
// ---------------------------------------------------------------------------------------------------------------
const one = (rows) => sheetOf(rows);
let s = one([['a', '1'], ['b', '2']]);
const before = J(s);
const s2 = ops.setCellInput(s, 0, 0, 1, '=B2*10');
check('a change returns a new sheet; the old one is untouched (undo keeps it)', s2 !== s && J(s) === before && s2.tabs[0].cells.B1.v === '=B2*10' && at(s2, 'B1') === 20);
check('the same input again changes nothing (the very same sheet comes back)', ops.setCellInput(s2, 0, 0, 1, '=B2*10') === s2);
check('typing over a formatted cell keeps its look; emptying it removes the value only if nothing else is left', (() => { let x = ops.toggleFlag(s, 0, { r1: 0, c1: 0, r2: 0, c2: 0 }, 'b'); x = ops.setCellInput(x, 0, 0, 0, 'z'); const kept = x.tabs[0].cells.A1.b === 1 && x.tabs[0].cells.A1.v === 'z'; x = ops.setCellInput(s, 0, 0, 0, ''); return kept && x.tabs[0].cells.A1 === undefined; })());
check('clearRange empties the values of a range and keeps the looks', (() => { let x = ops.toggleFlag(s, 0, { r1: 0, c1: 0, r2: 1, c2: 1 }, 'i'); x = ops.clearRange(x, 0, { r1: 0, c1: 0, r2: 1, c2: 0 }); return x.tabs[0].cells.A1.v === undefined && x.tabs[0].cells.A1.i === 1 && x.tabs[0].cells.B2.v === 2; })());
check('bold: on for the whole range when any cell lacks it, off when all have it', (() => { const r = { r1: 0, c1: 0, r2: 1, c2: 1 }; let x = ops.toggleFlag(s, 0, { r1: 0, c1: 0, r2: 0, c2: 0 }, 'b'); const mixed = !ops.rangeHasFlag(x.tabs[0], r, 'b'); x = ops.toggleFlag(x, 0, r, 'b'); const all = ops.rangeHasFlag(x.tabs[0], r, 'b'); x = ops.toggleFlag(x, 0, r, 'b'); return mixed && all && !ops.rangeHasFlag(x.tabs[0], r, 'b') && x.tabs[0].cells.A1.b === undefined; })());
check('alignment and number format are set on the range; the same format again takes it off (toggle)', (() => { const r = { r1: 0, c1: 1, r2: 1, c2: 1 }; let x = ops.setAlignment(s, 0, r, 'c'); x = ops.setNumberFormat(x, 0, r, 'currency', { toggle: true }); const on = x.tabs[0].cells.B1.a === 'c' && x.tabs[0].cells.B2.f === 'currency'; x = ops.setNumberFormat(x, 0, r, 'currency', { toggle: true }); x = ops.setAlignment(x, 0, r, null); return on && x.tabs[0].cells.B1.f === undefined && x.tabs[0].cells.B1.a === undefined; })());
check('decimals: one more, one fewer, never below 0', (() => { const r = { r1: 0, c1: 1, r2: 0, c2: 1 }; const v = valuesOf(s); let x = ops.changeDecimals(s, 0, r, 1, v); const up = x.tabs[0].cells.B1.d === 1; x = ops.changeDecimals(x, 0, r, -1, v); x = ops.changeDecimals(x, 0, r, -1, v); return up && x.tabs[0].cells.B1.d === 0 && fmt.formatValue(1, x.tabs[0].cells.B1) === '1'; })());
check('borders: all, outside only, top, none', (() => { const r = { r1: 0, c1: 0, r2: 1, c2: 1 }; const sides = (x, k) => (x.tabs[0].cells[k].bd || '').split('').sort().join(''); const all = ops.setBorders(s, 0, r, 'all'); const outer = ops.setBorders(s, 0, r, 'outer'); const none = ops.setBorders(all, 0, r, 'none'); return sides(all, 'A1') === 'blrt' && sides(outer, 'A1') === 'lt' && sides(outer, 'B2') === 'br' && none.tabs[0].cells.A1.bd === undefined; })());

const table = one([['Cluster', 'Nodes', 'Double'], ['beta', '8', '=B2*2'], ['alpha', '12', '=B3*2'], ['gamma', '3', '=B4*2']]);
const sorted = ops.sortRange(table, 0, { r1: 0, c1: 0, r2: 3, c2: 2 }, 1, { descending: true, header: true }, valuesOf(table));
check('sort by a number column, descending, the header row staying: alpha 12, beta 8, gamma 3', ['A1', 'A2', 'A3', 'A4'].map((k) => sorted.tabs[0].cells[k].v).join() === 'Cluster,alpha,beta,gamma');
check('...a formula moves with its row and still reads its own row', sorted.tabs[0].cells.C2.v === '=B2*2' && at(sorted, 'C2') === 24 && at(sorted, 'C4') === 6);
const byName = ops.sortRange(table, 0, { r1: 0, c1: 0, r2: 3, c2: 2 }, 0, { header: true }, valuesOf(table));
check('sort by a text column, ascending; blanks last', ['A2', 'A3', 'A4'].map((k) => byName.tabs[0].cells[k].v).join() === 'alpha,beta,gamma' && (() => { const x = one([['b'], [''], ['a']]); const y = ops.sortRange(ops.setCellInput(x, 0, 3, 0, 'c'), 0, { r1: 0, c1: 0, r2: 3, c2: 0 }, 0, {}, valuesOf(ops.setCellInput(x, 0, 3, 0, 'c'))); return y.tabs[0].cells.A1.v === 'a' && y.tabs[0].cells.A3.v === 'c' && y.tabs[0].cells.A4 === undefined; })());
check('dataRegion: the block of filled cells around a cell', J(ops.dataRegion(table.tabs[0], 2, 1)) === J({ r1: 0, c1: 0, r2: 3, c2: 2 }));

const copied = ops.copyCells(table.tabs[0], { r1: 1, c1: 1, r2: 1, c2: 2 });
const pasted = ops.pasteCells(table, 0, 5, 1, copied);
check('copy / paste inside the sheet: the value, and the formula shifted to its new row', pasted.tabs[0].cells.B6.v === 8 && pasted.tabs[0].cells.C6.v === '=B6*2' && at(pasted, 'C6') === 16);
check('rangeToTsv: the range as tab-separated VALUES (what the formula shows), rows by line feeds', ops.rangeToTsv({ r1: 0, c1: 0, r2: 1, c2: 2 }, valuesOf(table)) === 'Cluster\tNodes\tDouble\nbeta\t8\t16');
const fromOutside = ops.pasteRows(m.emptySheet(), 0, 1, 1, [['delta', '4', '=B2*2'], ['+cmd', '007', '']]);
check('pasting text from another app: numbers detected, and a cell beginning with = + - @ is text, NEVER a formula', fromOutside.tabs[0].cells.B2.v === 'delta' && fromOutside.tabs[0].cells.C2.v === 4 && fromOutside.tabs[0].cells.D2.v === '=B2*2' && fromOutside.tabs[0].cells.D2.t === 1 && at(fromOutside, 'D2') === '=B2*2' && fromOutside.tabs[0].cells.B3.v === '+cmd' && fromOutside.tabs[0].cells.C3.v === '007');
check('a paste past the edge grows the tab (never past the limits)', (() => { const x = ops.pasteRows(m.emptySheet(), 0, 99, 25, [['a', 'b'], ['c', 'd']]); return x.tabs[0].rows >= 101 && x.tabs[0].cols >= 27 && x.tabs[0].cells.AA101.v === 'd'; })());

let tabs = ops.addTab(m.emptySheet());
check('a new tab gets the next free name; a taken, empty or unusable name is refused with a message', tabs.tabs[1].name === 'Sheet2' && (() => { try { ops.renameTab(tabs, 1, 'sheet1'); return false; } catch (e) { return /already/.test(e.message); } })() && (() => { try { ops.renameTab(tabs, 1, '  '); return false; } catch (e) { return e.message.length > 0; } })() && (() => { try { ops.renameTab(tabs, 1, 'a/b'); return false; } catch (e) { return e.message.length > 0; } })());
check('renaming a tab to a name with a space quotes it in the formulas that read it', (() => { let x = sheetOf([['1']], [['=Sheet1!A1+1']]); x = ops.renameTab(x, 0, 'Node pools'); return x.tabs[1].cells.A1.v === "='Node pools'!A1+1" && at(x, 'A1', 1) === 2; })());
check('the last tab cannot be deleted; deleting another keeps the rest', (() => { try { ops.deleteTab(m.emptySheet(), 0); return false; } catch (e) { return e.message.length > 0; } })() && ops.deleteTab(tabs, 0).tabs.length === 1 && ops.deleteTab(tabs, 0).tabs[0].name === 'Sheet2');
check(`no more than ${m.SHEET_LIMITS.maxTabs} tabs`, (() => { let x = m.emptySheet(); try { for (let i = 0; i < m.SHEET_LIMITS.maxTabs + 2; i++) x = ops.addTab(x); return false; } catch (e) { return /tabs/.test(e.message) && x.tabs.length === m.SHEET_LIMITS.maxTabs; } })());
check('column widths are clamped to the limits; the same width again is no change', ops.setColumnWidth(s, 0, 'A', 5).tabs[0].widths.A === m.SHEET_LIMITS.minWidth && ops.setColumnWidth(s, 0, 'A', 99999).tabs[0].widths.A === m.SHEET_LIMITS.maxWidth && (() => { const x = ops.setColumnWidth(s, 0, 'A', 200); return ops.setColumnWidth(x, 0, 'A', 200) === x; })());
check('setColumnWidths: several columns in ONE change, clamped; widths that are what the columns have (the default too) are no change', (() => { const x = ops.setColumnWidths(s, 0, { A: 5, B: 99999, C: 200 }); const w = x.tabs[0].widths; return w.A === m.SHEET_LIMITS.minWidth && w.B === m.SHEET_LIMITS.maxWidth && w.C === 200 && ops.setColumnWidths(x, 0, { A: 5, C: 200, D: m.DEFAULT_COL_WIDTH }) === x && ops.setColumnWidths(s, 0, {}) === s; })());
check('the filter is part of the tab (kept in the file); null takes it off', (() => { const x = ops.setFilter(s, 0, { row: 0, c1: 0, c2: 1, by: { A: { op: 'contains', a: 'a' } } }); return J(x.tabs[0].filter) === J({ row: 0, c1: 0, c2: 1, by: { A: { op: 'contains', a: 'a' } } }) && m.parseSheet(m.serializeSheet(x)).tabs[0].filter.by.A.a === 'a' && ops.setFilter(x, 0, null).tabs[0].filter === undefined; })());
check('growTab adds rows and columns up to the limits, and never shrinks', (() => { const x = ops.growTab(s, 0, 150, 30); const y = ops.growTab(x, 0, 10, 10); const z = ops.growTab(s, 0, 10 ** 9, 10 ** 9); return x.tabs[0].rows === 150 && x.tabs[0].cols === 30 && y === x && z.tabs[0].rows === m.SHEET_LIMITS.maxRows && z.tabs[0].cols === m.SHEET_LIMITS.maxCols; })());
check('every sheet an operation makes is a valid sheet', [s2, sorted, byName, pasted, fromOutside, tabs, capacity].every((x) => { try { m.validateSheet(JSON.parse(J(x))); return true; } catch (e) { return false; } }));
check('usedExtent: the rows and columns that hold something', J(m.usedExtent(table.tabs[0])) === J({ rows: 4, cols: 3 }) && J(m.usedExtent(m.emptySheet().tabs[0])) === J({ rows: 0, cols: 0 }));

// ---------------------------------------------------------------------------------------------------------------
// 6. the chart's data; the readable text
// ---------------------------------------------------------------------------------------------------------------
const cd = chart.chartData(valuesOf(table), { r1: 0, c1: 0, r2: 3, c2: 2 });
check('chart data: the first column names the points, the first row the series, the numbers are the values', J(cd.labels) === J(['beta', 'alpha', 'gamma']) && cd.series.length === 2 && cd.series[0].name === 'Nodes' && J(cd.series[0].data) === J([8, 12, 3]) && J(cd.series[1].data) === J([16, 24, 6]) && cd.truncated === false, J(cd));
check('...nothing to draw (no numbers) is null; a long range is cut to the limit and says so', chart.chartData(valuesOf(one([['a', 'b'], ['c', 'd']])), { r1: 0, c1: 0, r2: 1, c2: 1 }) === null && (() => { let x = m.emptySheet(); x = ops.growTab(x, 0, 700, 2); const changes = {}; for (let r = 0; r < 700; r++) { changes[`A${r + 1}`] = { v: `p${r}` }; changes[`B${r + 1}`] = { v: r }; } x = ops.putCells(x, 0, changes); const d = chart.chartData(valuesOf(x), { r1: 0, c1: 0, r2: 699, c2: 1 }); return d.truncated === true && d.labels.length <= chart.CHART_LIMITS.maxPoints; })());
const md = text.sheetToMarkdown(capacity);
check('the readable text: a heading per tab and a table of what the cells SHOW (the formula\'s result, not its text)', /^## Clusters$/m.test(md) && /^## Node pools$/m.test(md) && /\| alpha \| 12 \| 96 \| Team A \|/.test(md) && /\| Total \| 40 \| 320 \|/.test(md) && !/=SUM/.test(md) && /\| general \| 20 \|/.test(md) && /\| batch \| 25% \|/.test(md), md);
check('...a pipe or a line break inside a cell cannot break the table', (() => { const x = text.sheetToMarkdown(one([['a|b', 'c\nd']])); return /a\\\|b/.test(x) && !/c\nd/.test(x); })());
check('readableContent: a sheet (record or .jsheet) as tables, a document as it is, an unreadable sheet as the text it has', /\| alpha \|/.test(text.readableContent({ id: 3, kind: 'sheet', content: capacityText })) && /\| alpha \|/.test(text.readableContent({ id: 'fs:Capacity/alpha.jsheet', content: capacityText })) && text.readableContent({ id: 4, content: '# Note' }) === '# Note' && text.readableContent({ id: 5, kind: 'sheet', content: '{"format":"broken"' }) === '{"format":"broken"');

// ---------------------------------------------------------------------------------------------------------------
// 7. one type in both storages
// ---------------------------------------------------------------------------------------------------------------
check('isSheetDocument: a record of kind "sheet", a .jsheet file (by id or as a document), and nothing else', m.isSheetDocument({ id: 7, kind: 'sheet' }) && m.isSheetDocument('fs:Capacity/alpha.jsheet') && m.isSheetDocument({ id: 'fs:Capacity/alpha.JSHEET' }) && !m.isSheetDocument({ id: 7 }) && !m.isSheetDocument('fs:notes.md') && !m.isSheetDocument({ id: 'fs:notes.md', kind: 'sheet' }) && !m.isSheetDocument(null) && !m.isSheetDocument(7));
check('sheetFileName: a bare name gets .jsheet, a name with an extension is kept, nothing is "Untitled.jsheet"', m.sheetFileName('capacity') === 'capacity.jsheet' && m.sheetFileName('capacity.jsheet') === 'capacity.jsheet' && m.sheetFileName('data.csv') === 'data.csv' && m.sheetFileName('  ') === 'Untitled.jsheet');
check('the text a record holds and the text a .jsheet file holds are the same text', m.serializeSheet(m.parseSheet(capacityText)) === capacityText && capacityText.endsWith('\n') === m.emptySheetText().endsWith('\n'));

// ---- the chart's file name, the status bar's figures ----
check('chartFileName: the sheet and the tab, lower case with dashes, the .jsheet ending left out', chart.chartFileName('Cluster capacity.jsheet', 'Clusters') === 'cluster-capacity-clusters-chart.png' && chart.chartFileName('Cluster capacity', 'Node pools') === 'cluster-capacity-node-pools-chart.png', chart.chartFileName('Cluster capacity.jsheet', 'Clusters'));
check('...nothing of a path or a reserved character survives, and an empty name still gives a file name', !/[\\/:*?"<>|\s]/.test(chart.chartFileName('../a b/c:d*e?', 'x|y<z>')) && /^[a-z0-9-]+-chart\.png$/.test(chart.chartFileName('', '')) && /^[a-z0-9-]+-chart\.png$/.test(chart.chartFileName('../../etc', '..')), `${chart.chartFileName('../a b/c:d*e?', 'x|y<z>')} ${chart.chartFileName('', '')}`);
{
  const sheet = sheetOf([['Cluster', 'Nodes'], ['alpha', '1200'], ['beta', '800'], ['gamma', '=B2+B3'], ['bad', '=1/0']]);
  const values = f.computeSheet(sheet).values[0];
  const all = ops.selectionStats(values, { r1: 1, c1: 1, r2: 3, c2: 1 });
  check('selectionStats: the sum, the average and the count of a range of numbers (a formula counts as its result)', all.sum === 4000 && Math.abs(all.average - 4000 / 3) < 1e-9 && all.count === 3 && all.numbers === 3, J(all));
  const mixed = ops.selectionStats(values, { r1: 0, c1: 0, r2: 4, c2: 1 });
  check('...text and errors are counted as filled cells, never as numbers', mixed.count === 10 && mixed.numbers === 3 && mixed.sum === 4000, J(mixed));
  const none = ops.selectionStats(values, { r1: 0, c1: 0, r2: 4, c2: 0 });
  const empty = ops.selectionStats(values, { r1: 50, c1: 5, r2: 60, c2: 9 });
  check('...without a number there is no sum; an empty range counts nothing; the whole sheet costs only its filled cells', none.sum === null && none.average === null && none.count === 5 && empty.count === 0 && ops.selectionStats(values, { r1: 0, c1: 0, r2: 99999, c2: 701 }).count === 10, J([none, empty]));
}

// ---- pairing by name (the database import's merge, the home server's first link) ----
{
  const { documentNaturalKey: key, SYNC_TABLES } = await import(path.join(REPO, 'src/utils/mergeCore.js'));
  check('a sheet and a document of one title and category have different pairing keys; a document\'s key is what it was', key({ title: 'Capacity', category: 'Kubernetes' }) !== key({ title: 'Capacity', category: 'Kubernetes', kind: 'sheet' }) && key({ title: 'Capacity', category: 'Kubernetes' }) === J(['Capacity', 'Kubernetes']) && key({ title: ' Capacity ', kind: 'sheet' }) === key({ title: 'Capacity', category: 'General', kind: 'sheet' }), key({ title: 'Capacity', category: 'Kubernetes', kind: 'sheet' }));
  check('...and that key is the one the home server\'s first link pairs documents by', SYNC_TABLES.documents.naturalKey === key);
}

// --- 8. fit a column to its content (columnFit.js) --------------------------------------------------------------
{
  const fit = await load('columnFit.js');
  const cells = {
    A1: { v: 'id' }, A400: { v: 'the longest text' }, A3: { v: '' },
    B1: { v: 1234567.5, f: 'currency' }, B2: { v: '=1000*1000' },
    C1: { v: '=IF(1=1,1,1000000000)' },
    D1: { v: 'short\nthe longest line\nmid' },
    E1: { v: 'a paragraph that is broken within its column', w: 1 },
    F1: { v: 'ok', w: 1 },
    G1: { v: 'a first line that is long\nx', w: 1 },
    H1: { v: 'same', b: 1 }, H2: { v: 'same' }, H3: { v: 'same', i: 1 },
    J1: { v: 'Item' }, J2: { v: 'Itemx' },
    K1: { v: true }, K2: { v: '=1/0' },
  };
  const sheet = m.validateSheet({ format: 'jacarium-sheet', version: 1, active: 0, tabs: [{ id: 't1', name: 'Fit', rows: 500, cols: 26, cells, filter: { row: 0, c1: 9, c2: 9 } }] });
  const tab = sheet.tabs[0]; const values = valuesOf(sheet);
  // a letter is 10 px, 11 in bold, 10.5 in italic; `exact` is asked only for the winners and adds a quarter
  const asked = { rank: 0, exact: 0 };
  const per = [10, 11, 10.5, 11.5];
  const how = { rank: (t, st) => { asked.rank++; return t.length * per[st]; }, exact: (t, st) => { asked.exact++; return t.length * per[st] + 0.25; }, widthOf: () => 112, header: () => 8, pad: 18, filterPad: 20 };
  const all = new Set(Array.from({ length: 12 }, (_, i) => i));
  const got = fit.fitColumnWidths(tab, values, all, how);
  const w = (letter) => got.get(m.colIndex(letter));
  check('fit: a column is as wide as its longest text, wherever its row is (the cell\'s padding added, rounded up)', w('A') === Math.ceil(16 * 10 + 0.25 + 18), w('A'));
  check('fit: a number counts as it is shown, a formula by its result', w('B') === Math.ceil('$1,234,567.50'.length * 10 + 0.25 + 18) && w('C') === Math.ceil(10 + 0.25 + 18), J([w('B'), w('C')]));
  check('fit: a cell of several lines counts by its longest line', w('D') === Math.ceil(16 * 10 + 0.25 + 18), w('D'));
  check('fit: a cell with Wrap text alone never asks for more than its column has, and asks for less when its text is short', w('E') === 112 && w('F') === Math.ceil(20 + 0.25 + 18), J([w('E'), w('F')]));
  check('fit: Wrap text with a line break of its own counts by its longest line', w('G') === Math.ceil(25 * 10 + 0.25 + 18), w('G'));
  check('fit: bold and italic are measured in their own style: the widest of them wins', w('H') === Math.ceil(4 * 11 + 0.25 + 18), w('H'));
  check('fit: an empty column is not in the answer (nothing to fit)', !got.has(m.colIndex('I')) && !got.has(m.colIndex('L')) && got.size === 10, got.size);
  check('fit: the cell of a filter\'s header row keeps the room of its dropdown button', w('J') === Math.ceil(Math.max(4 * 10 + 0.25 + 20, 5 * 10 + 0.25) + 18), w('J'));
  check('fit: TRUE / FALSE and an error are text like any other', w('K') === Math.ceil('#DIV/0!'.length * 10 + 0.25 + 18), w('K'));
  check('fit: only the columns asked for are answered', J(Array.from(fit.fitColumnWidths(tab, values, [0, 8], how).keys())) === '[0]');
  check('fit: the column letter counts too (a wide letter, a narrow value)', fit.fitColumnWidths(tab, values, [2], { ...how, header: () => 40 }).get(2) === 58);
  // a large sheet: every distinct line is ranked once, the page lays out no more than four texts per column
  const many = {}; for (let r = 1; r <= 60000; r++) many[`A${r}`] = { v: r % 1000 }; many.A60001 = { v: 'the widest of them all' };
  const big = { id: 't', name: 'Big', rows: 60001, cols: 2, cells: many, widths: {} };
  const bigValues = new Map(Object.keys(many).map((k) => [k, many[k].v]));
  asked.rank = 0; asked.exact = 0;
  const started = Date.now();
  const bigFit = fit.fitColumnWidths(big, bigValues, [0], how);
  check('fit: 60,000 rows - a line that repeats is measured once (1,001 measures), one text is laid out, and it takes no time', bigFit.get(0) === Math.ceil(22 * 10 + 0.25 + 18) && asked.rank === 1001 && asked.exact === 1 && Date.now() - started < 2000, J([asked, Date.now() - started]));
}

// --- 9. rows and columns inserted and deleted (formula.js restructureFormula, ops.js deleteLines / insertLines) -----
{
  const del = (axis, at, count = 1) => ({ axis, at, count, insert: false });
  const ins = (axis, at, count = 1) => ({ axis, at, count, insert: true });
  const R = (text, change, own = true, name = 'Data') => f.restructureFormula(text, change, own, name);
  check('delete row 3: a reference below it moves up, one above it stays, a $ reference moves too (it names a cell, and the cell moved)', R('=A5+A2+$A$5+A$5+$A5', del('row', 2)) === '=A4+A2+$A$4+A$4+$A4');
  check('...a range that spans the deleted row shrinks; one that ends or starts in it is cut there', R('=SUM(A1:A10)+SUM(A3:A6)+SUM(A1:A3)', del('row', 2)) === '=SUM(A1:A9)+SUM(A3:A5)+SUM(A1:A2)');
  check('...a reference to a deleted cell is #REF!, and so is a range that is deleted whole', R('=A3+SUM(B3:D3)+SUM(A3:A4)', del('row', 2, 2)) === '=#REF!+SUM(#REF!)+SUM(#REF!)' && f.isError(f.computeSheet(m.validateSheet({ format: 'jacarium-sheet', version: 1, tabs: [{ name: 'Data', cells: { A1: { v: R('=A3+1', del('row', 2)) } } }] })).values[0].get('A1')));
  check('...a range written backwards keeps its order; whole columns are not about rows', R('=SUM(A10:A1)+SUM(A:B)', del('row', 2)) === '=SUM(A9:A1)+SUM(A:B)');
  check('...from another tab only the references that NAME the tab change; on the tab itself the references to other tabs stay', R("=Data!A5+A5+'data'!$A$5+SUM(Data!A1:A10)", del('row', 2), false) === '=Data!A4+A5+data!$A$4+SUM(Data!A1:A9)' && R('=Other!A5+A5+SUM(Other!A1:A10)', del('row', 2), true) === '=Other!A5+A4+SUM(Other!A1:A10)');
  check('...a tab name that needs quotes keeps them', R("='Node pools'!A5", del('row', 2), false, 'Node pools') === "='Node pools'!A4");
  check('delete column B: C becomes B, a range shrinks, B itself is #REF!, whole columns too', R('=C1+$C$1+SUM(A1:C1)+B1+SUM(A:C)+SUM(B:B)+SUM(C:D)', del('col', 1)) === '=B1+$B$1+SUM(A1:B1)+#REF!+SUM(A:B)+SUM(#REF!)+SUM(B:C)');
  check('insert a row above row 3: what is at or below it moves down, a range that spans it grows, one that starts at it moves', R('=A2+A3+SUM(A1:A10)+SUM(A3:A4)+$A$3', ins('row', 2)) === '=A2+A4+SUM(A1:A11)+SUM(A4:A5)+$A$4');
  check('insert two columns before B', R('=A1+B1+SUM(A1:C1)+SUM(B:C)', ins('col', 1, 2)) === '=A1+D1+SUM(A1:E1)+SUM(D:E)');
  check('a reference pushed past the last row is #REF!; text in quotes and what cannot be read are left alone', R(`=A${m.SHEET_LIMITS.maxRows}`, ins('row', 0)) === '=#REF!' && R('="A5"&A5', del('row', 2)) === '="A5"&A4' && R('=A5+(', del('row', 2)) === '=A4+(' && R('=1+', del('row', 2)) === '=1+' && R('=A5 § 1', del('row', 2)) === '=A5 § 1');
  check('a formula that reads nothing that moved is the very same text', (() => { const t = '=A1+SUM(B1:B2)'; return R(t, del('row', 5)) === t; })());
  check('moveSpan: shrunk, cut at either end, gone; grown', J([f.moveSpan(0, 9, del('row', 2, 3)), f.moveSpan(3, 9, del('row', 2, 3)), f.moveSpan(0, 3, del('row', 2, 3)), f.moveSpan(2, 4, del('row', 2, 3)), f.moveSpan(0, 9, ins('row', 2, 3)), f.moveSpan(2, 9, ins('row', 2, 3))]) === J([[0, 6], [2, 6], [0, 1], null, [0, 12], [5, 12]]));

  const cellsOf = (rows) => { const cells = {}; rows.forEach((row, r) => row.forEach((v, c) => { if (v !== null && v !== '') cells[m.cellKey(r, c)] = typeof v === 'object' ? v : { v }; })); return cells; };
  const book = () => m.validateSheet({ format: 'jacarium-sheet', version: 1, active: 0, tabs: [
    { id: 't1', name: 'Data', rows: 100, cols: 26, widths: { A: 200, C: 60, D: 300 }, filter: { row: 0, c1: 0, c2: 3, by: { B: { op: 'gt', a: 1 }, C: { op: 'notEmpty' } } }, cells: cellsOf([
      ['Item', 'Qty', 'Price', 'Total'],
      ['bolt', 4, { v: 2.5, f: 'currency' }, '=B2*C2'],
      [{ v: 'nut', b: 1 }, 10, { v: 0.5, f: 'currency', bd: 'b' }, '=B3*C3'],
      ['washer', 20, 0.1, '=B4*C4'],
      ['screw', 8, 1.25, '=B5*$C$5'],
      ['', '=SUM(B2:B5)', '', '=SUM(D2:D5)'],
    ]) },
    { id: 't2', name: 'Summary', rows: 100, cols: 26, cells: cellsOf([['=Data!D6', '=SUM(Data!B2:B5)', '=Data!A3', '=A1*2']]) },
  ] });
  const b0 = book();
  const v = (sheet, key, tab = 0) => f.computeSheet(sheet).values[tab].get(key);
  // --- delete a row
  const d = ops.deleteLines(b0, 0, 'row', 2);
  const t = d.tabs[0];
  check('deleteLines row 3: the rows below move up with their values, formulas and looks; the formulas read their own new row', t.cells.A3.v === 'washer' && t.cells.D3.v === '=B3*C3' && t.cells.D4.v === '=B4*$C$4' && t.cells.A2.v === 'bolt' && !Object.values(t.cells).some((c) => c.v === 'nut' || c.b === 1 || c.bd), J(t.cells));
  check('...the totals under them shrink their ranges and give the sum without the row', t.cells.B5.v === '=SUM(B2:B4)' && t.cells.D5.v === '=SUM(D2:D4)' && v(d, 'B5') === 32 && v(d, 'D5') === 22 && !t.cells.B6);
  check('...the other tab follows: its references into the tab move, shrink or become #REF!; its own stay', d.tabs[1].cells.A1.v === '=Data!D5' && d.tabs[1].cells.B1.v === '=SUM(Data!B2:B4)' && d.tabs[1].cells.C1.v === '=#REF!' && d.tabs[1].cells.D1.v === '=A1*2' && v(d, 'A1', 1) === 22 && f.isError(v(d, 'C1', 1)));
  check('...the tab keeps its number of rows (an empty one comes in at the end), its widths and its filter', t.rows === 100 && t.cols === 26 && J(t.widths) === J(b0.tabs[0].widths) && J(t.filter) === J(b0.tabs[0].filter));
  check('...nothing of the sheet before was changed (undo puts that very sheet back)', J(b0) === J(book()) && d !== b0 && d.tabs[1] !== b0.tabs[1]);
  check('...and what it made is a valid sheet', (() => { try { m.validateSheet(JSON.parse(m.serializeSheet(d))); return true; } catch { return false; } })());
  const many = ops.deleteLines(b0, 0, 'row', 1, 3);
  check('several rows at once (2 to 4): the row after them is row 2; a range that lost three of its four rows is one row', many.tabs[0].cells.A2.v === 'screw' && many.tabs[0].cells.D2.v === '=B2*$C$2' && many.tabs[0].cells.B3.v === '=SUM(B2:B2)' && v(many, 'B3') === 8 && many.tabs[1].cells.C1.v === '=#REF!');
  const head = ops.deleteLines(b0, 0, 'row', 0);
  check('deleting the filter\'s header row takes the filter off; a row above it moves it up', head.tabs[0].filter === undefined && ops.deleteLines(ops.insertLines(b0, 0, 'row', 0, 2), 0, 'row', 0).tabs[0].filter.row === 1);
  check('a tab without the deleted row\'s cells in another tab is shared with the sheet before (nothing rewritten for nothing)', ops.deleteLines(b0, 1, 'row', 50).tabs[0] === b0.tabs[0]);
  check('a row that is not of the tab, or no rows: no change', ops.deleteLines(b0, 0, 'row', 100) === b0 && ops.deleteLines(b0, 0, 'row', -1) === b0 && ops.deleteLines(b0, 0, 'row', 2, 0) === b0);
  check('more rows than there are from there: the ones there are', ops.deleteLines(b0, 0, 'row', 4, 1000).tabs[0].cells.A4.v === 'washer' && !ops.deleteLines(b0, 0, 'row', 4, 1000).tabs[0].cells.A5);
  // --- delete a column
  const dc = ops.deleteLines(b0, 0, 'col', 1);
  const tc = dc.tabs[0];
  check('deleteLines column B: the columns on its right move left with their cells and their widths', tc.cells.B2.v === 2.5 && tc.cells.B2.f === 'currency' && tc.cells.C1.v === 'Total' && J(tc.widths) === J({ A: 200, B: 60, C: 300 }) && tc.cols === 26);
  check('...the formulas that read it are #REF!, the others follow their cells', tc.cells.C2.v === '=#REF!*B2' && tc.cells.C5.v === '=#REF!*$B$5' && tc.cells.C6.v === '=SUM(C2:C5)' && !tc.cells.D2 && dc.tabs[1].cells.A1.v === '=Data!C6' && dc.tabs[1].cells.B1.v === '=SUM(#REF!)' && dc.tabs[1].cells.C1.v === '=Data!A3');
  check('...the filter loses the column and its criterion; the other criterion moves with its column', J(tc.filter) === J({ row: 0, c1: 0, c2: 2, by: { B: { op: 'notEmpty' } } }));
  check('...deleting every column of the filter takes the filter off; deleting columns before it moves it', ops.deleteLines(b0, 0, 'col', 0, 4).tabs[0].filter === undefined && J(ops.deleteLines(ops.insertLines(b0, 0, 'col', 0, 3), 0, 'col', 1).tabs[0].filter) === J({ row: 0, c1: 2, c2: 5, by: { D: { op: 'gt', a: 1 }, E: { op: 'notEmpty' } } }));
  check('...and it is a valid sheet', (() => { try { m.validateSheet(JSON.parse(m.serializeSheet(dc))); return true; } catch { return false; } })());
  // --- insert
  const ir = ops.insertLines(b0, 0, 'row', 2, 2);
  check('insertLines: two rows above row 3 - the rows from there move down, the ranges over them grow, the tab has two rows more', ir.tabs[0].cells.A5.v === 'nut' && ir.tabs[0].cells.A5.b === 1 && !ir.tabs[0].cells.A3 && !ir.tabs[0].cells.A4 && ir.tabs[0].cells.D5.v === '=B5*C5' && ir.tabs[0].cells.B8.v === '=SUM(B2:B7)' && v(ir, 'B8') === 42 && ir.tabs[0].rows === 102 && ir.tabs[1].cells.A1.v === '=Data!D8' && ir.tabs[1].cells.B1.v === '=SUM(Data!B2:B7)' && ir.tabs[1].cells.C1.v === '=Data!A5');
  // (a delete takes the deleted rows / columns off the tab's size, down to a new tab's size and no further: the
  // insert's own rows go with them - before, the tab kept them, an empty column AA after Z)
  check('...a row inserted and deleted again is the sheet before, cell for cell, formula for formula and row for row (100 again, no row left over)', ops.deleteLines(ir, 0, 'row', 2, 2).tabs[0].rows === 100 && m.serializeSheet(ops.deleteLines(ir, 0, 'row', 2, 2)) === m.serializeSheet(b0));
  check('...a column inserted and deleted again: 26 columns as before, no column AA left over', ops.insertLines(b0, 0, 'col', 1).tabs[0].cols === 27 && ops.deleteLines(ops.insertLines(b0, 0, 'col', 1), 0, 'col', 1).tabs[0].cols === 26 && m.serializeSheet(ops.deleteLines(ops.insertLines(b0, 0, 'col', 1), 0, 'col', 1)) === m.serializeSheet(b0));
  check('a delete in a tab of the usual size keeps it (100 rows, 26 columns): empty ones come in at the end', ops.deleteLines(b0, 0, 'row', 1, 5).tabs[0].rows === 100 && ops.deleteLines(b0, 0, 'col', 0, 3).tabs[0].cols === 26);
  check('a delete in a grown tab shrinks it by what is deleted, never below the usual size', (() => { const big = ops.growTab(b0, 0, 130, 30); const t = (x) => x.tabs[0]; return t(ops.deleteLines(big, 0, 'row', 110, 10)).rows === 120 && t(ops.deleteLines(big, 0, 'row', 0, 50)).rows === 100 && t(ops.deleteLines(big, 0, 'col', 27, 2)).cols === 28 && t(ops.deleteLines(big, 0, 'col', 0, 10)).cols === 26; })());
  check('...and a tab smaller than the usual size (a file\'s) is not made larger by a delete', (() => { const small = m.validateSheet({ format: 'jacarium-sheet', version: 1, tabs: [{ name: 'Small', rows: 20, cols: 8, cells: { A1: { v: 1 } } }] }); return ops.deleteLines(small, 0, 'row', 2).tabs[0].rows === 20 && ops.deleteLines(small, 0, 'col', 2).tabs[0].cols === 8; })());
  const ic = ops.insertLines(b0, 0, 'col', 1);
  check('insertLines: a column left of B - widths, filter (grown: the column is inside it) and its criteria move', ic.tabs[0].cells.C2.v === 4 && ic.tabs[0].cells.E2.v === '=C2*D2' && !ic.tabs[0].cells.B2 && J(ic.tabs[0].widths) === J({ A: 200, D: 60, E: 300 }) && J(ic.tabs[0].filter) === J({ row: 0, c1: 0, c2: 4, by: { C: { op: 'gt', a: 1 }, D: { op: 'notEmpty' } } }) && ic.tabs[0].cols === 27);
  check('insertLines after the last row: the tab is one row longer and nothing moves', ops.insertLines(b0, 0, 'row', 100).tabs[0].rows === 101 && J(ops.insertLines(b0, 0, 'row', 100).tabs[0].cells) === J(b0.tabs[0].cells));
  const full = m.validateSheet({ format: 'jacarium-sheet', version: 1, tabs: [{ name: 'Full', rows: m.SHEET_LIMITS.maxRows, cols: m.SHEET_LIMITS.maxCols, cells: { [`A${m.SHEET_LIMITS.maxRows}`]: { v: 1 }, [`${m.colName(m.SHEET_LIMITS.maxCols - 1)}1`]: { v: 1 } } }] });
  check('no room: a row (a column) is not inserted when the last one holds something - refused with a message, nothing pushed off the sheet', (() => { try { ops.insertLines(full, 0, 'row', 0); return false; } catch (e) { return /no room/i.test(e.message); } })() && (() => { try { ops.insertLines(full, 0, 'col', 0); return false; } catch (e) { return /no room/i.test(e.message); } })());
  check('...in a tab at the limit whose last rows are empty it is: the tab keeps its size', (() => { const x = m.validateSheet({ format: 'jacarium-sheet', version: 1, tabs: [{ name: 'Tall', rows: m.SHEET_LIMITS.maxRows, cells: { A1: { v: 1 } } }] }); const y = ops.insertLines(x, 0, 'row', 0, 3); return y.tabs[0].rows === m.SHEET_LIMITS.maxRows && y.tabs[0].cells.A4.v === 1; })());
  // --- clear a row's contents
  const cleared = ops.clearRange(b0, 0, ops.linesRange(b0.tabs[0], 'row', 2, 2));
  check('clear row contents (clearRange over the whole row): the values go, the looks stay, nothing moves', J(cleared.tabs[0].cells.A3) === J({ b: 1 }) && J(cleared.tabs[0].cells.C3) === J({ f: 'currency', bd: 'b' }) && !cleared.tabs[0].cells.B3 && cleared.tabs[0].cells.A4.v === 'washer' && cleared.tabs[0].cells.B6.v === '=SUM(B2:B5)' && v(cleared, 'B6') === 32);
  check('linesRange: whole rows and whole columns of a tab', J(ops.linesRange(b0.tabs[0], 'row', 2, 4)) === J({ r1: 2, c1: 0, r2: 4, c2: 25 }) && J(ops.linesRange(b0.tabs[0], 'col', 1, 1)) === J({ r1: 0, c1: 1, r2: 99, c2: 1 }));
}

// --- 10. hidden rows and columns (model.js `hidden`, ops.js setLinesHidden) ---------------------------------------------
{
  const xlsx = await load('xlsx.js'); const csv = await load('csv.js'); const heights = await load('rowHeights.js');
  const base = (extra = {}) => ({ format: 'jacarium-sheet', version: 1, tabs: [{ id: 't1', name: 'Data', rows: 20, cols: 8, widths: { C: 200 }, cells: { A1: { v: 'Item' }, B1: { v: 'Qty' }, C1: { v: 'Note' }, A2: { v: 'bolt' }, B2: { v: 4 }, C2: { v: 'a long note that is wrapped within its column', w: 1 }, A3: { v: 'nut' }, B3: { v: 10 }, A4: { v: 'sum' }, B4: { v: '=SUM(B2:B3)' } }, ...extra }] });
  const read = (extra) => m.validateSheet(base(extra));
  const refused = (hidden) => { try { read({ hidden }); return false; } catch (e) { return e instanceof m.SheetFormatError; } };
  const h0 = read();
  check('hidden: a sheet written before there were hidden rows and columns loads as it did, and is written without the key', h0.tabs[0].hidden === undefined && !/hidden/.test(m.serializeSheet(h0)) && J(m.hiddenLines(h0.tabs[0], 'row')) === '[]' && J(m.hiddenLines(h0.tabs[0], 'col')) === '[]');
  const h1 = read({ hidden: { rows: [2, 1, 2], cols: [1] } });
  check('hidden: read sorted, each once; written and read back the same; an empty list is left out', J(h1.tabs[0].hidden) === J({ rows: [1, 2], cols: [1] }) && J(m.parseSheet(m.serializeSheet(h1)).tabs[0].hidden) === J({ rows: [1, 2], cols: [1] }) && J(read({ hidden: { rows: [], cols: [3] } }).tabs[0].hidden) === J({ cols: [3] }) && read({ hidden: { rows: [], cols: [] } }).tabs[0].hidden === undefined && read({ hidden: {} }).tabs[0].hidden === undefined);
  check('hidden: what is hidden past the tab\'s last row or column hides nothing and is left out', J(read({ hidden: { rows: [3, 500], cols: [100] } }).tabs[0].hidden) === J({ rows: [3] }));
  check('hidden: what is not understood is refused - a list in its place, a letter, a negative or fractional index, one past a sheet\'s limits, an unknown key', refused([1]) && refused({ cols: ['B'] }) && refused({ rows: [-1] }) && refused({ rows: [1.5] }) && refused({ rows: [m.SHEET_LIMITS.maxRows] }) && refused({ cols: [m.SHEET_LIMITS.maxCols] }) && refused({ rows: 1 }) && refused({ rows: [1], run: 1 }) && refused('B'));
  const hc = ops.setLinesHidden(h0, 0, 'col', 1, 2, true);
  check('setLinesHidden: columns B:C hidden - the widths stay for when they show again, the cells are untouched', J(hc.tabs[0].hidden) === J({ cols: [1, 2] }) && J(hc.tabs[0].widths) === J({ C: 200 }) && hc.tabs[0].cells === h0.tabs[0].cells && h0.tabs[0].hidden === undefined);
  check('...hiding what is hidden already is no change; showing one of them leaves the other; showing all takes the key off', ops.setLinesHidden(hc, 0, 'col', 1, 2, true) === hc && J(ops.setLinesHidden(hc, 0, 'col', 1, 1, false).tabs[0].hidden) === J({ cols: [2] }) && ops.setLinesHidden(hc, 0, 'col', 0, 7, false).tabs[0].hidden === undefined && ops.setLinesHidden(h0, 0, 'col', 0, 7, false) === h0);
  const hr = ops.setLinesHidden(hc, 0, 'row', 2, 2, true);
  check('...rows and columns are hidden apart from each other', J(hr.tabs[0].hidden) === J({ rows: [2], cols: [1, 2] }) && J(ops.setLinesHidden(hr, 0, 'col', 1, 2, false).tabs[0].hidden) === J({ rows: [2] }));
  check('...the last column (row) that shows cannot be hidden: refused with a message', (() => { try { ops.setLinesHidden(h0, 0, 'col', 0, 7, true); return false; } catch (e) { return /at least one column/i.test(e.message); } })() && (() => { try { ops.setLinesHidden(ops.setLinesHidden(h0, 0, 'row', 1, 19, true), 0, 'row', 0, 0, true); return false; } catch (e) { return /at least one row/i.test(e.message); } })());
  check('a hidden column and a hidden row are data like any other: SUM over them counts them', valuesOf(hr).get('B4') === 14);
  check('hiddenRunsAt: the runs of hidden columns among the ones asked for, or right beside them', J(ops.hiddenRunsAt(read({ hidden: { cols: [1, 2, 5] } }).tabs[0], 'col', 0, 0)) === J([[1, 2]]) && J(ops.hiddenRunsAt(read({ hidden: { cols: [1, 2, 5] } }).tabs[0], 'col', 3, 4)) === J([[1, 2], [5, 5]]) && J(ops.hiddenRunsAt(read({ hidden: { cols: [1, 2, 5] } }).tabs[0], 'col', 7, 7)) === '[]' && J(ops.hiddenRunsAt(read({ hidden: { cols: [1, 2, 5] } }).tabs[0], 'col', 0, 7)) === J([[1, 2], [5, 5]]) && J(ops.hiddenRunsAt(h0.tabs[0], 'row', 0, 5)) === '[]');
  const moved = read({ hidden: { rows: [2, 5], cols: [1, 4] } });
  check('rows and columns deleted or inserted: what is hidden stays hidden where it moves to, a deleted hidden one is gone, what comes in shows', J(ops.deleteLines(moved, 0, 'row', 0).tabs[0].hidden) === J({ rows: [1, 4], cols: [1, 4] }) && J(ops.deleteLines(moved, 0, 'col', 1).tabs[0].hidden) === J({ rows: [2, 5], cols: [3] }) && J(ops.insertLines(moved, 0, 'col', 1, 2).tabs[0].hidden) === J({ rows: [2, 5], cols: [3, 6] }) && J(ops.deleteLines(ops.deleteLines(moved, 0, 'col', 4), 0, 'col', 1).tabs[0].hidden) === J({ rows: [2, 5] }));
  check('a wrapped cell of a hidden column makes no row taller', heights.tallCells(h0.tabs[0], valuesOf(h0)).size === 1 && heights.tallCells(ops.setLinesHidden(h0, 0, 'col', 2, 2, true).tabs[0], valuesOf(h0)).size === 0);
  const sheetXml = xlsx.xlsxParts(hr)['xl/worksheets/sheet1.xml'];
  check('XLSX: a hidden column is written hidden with its width (the default one too), a hidden row hidden - with their data', /<col min="2" max="2" width="16" hidden="1" customWidth="1"\/>/.test(sheetXml) && /<col min="3" max="3" width="28.57" hidden="1" customWidth="1"\/>/.test(sheetXml) && /<row r="3" hidden="1"><c r="A3"/.test(sheetXml) && /<row r="2">/.test(sheetXml), sheetXml.slice(0, 600));
  check('...a tab that hides nothing has no hidden column or row', !/hidden/.test(xlsx.xlsxParts(h0)['xl/worksheets/sheet1.xml']));
  check('CSV: hidden rows and columns are in the file (they are data)', csv.tabToCsv(hr.tabs[0], valuesOf(hr)).split(/\r?\n/).slice(0, 4).join('|') === 'Item,Qty,Note|bolt,4,a long note that is wrapped within its column|nut,10,|sum,14,', csv.tabToCsv(hr.tabs[0], valuesOf(hr)));
  const printed = text.sheetToMarkdown(hr, { skipHidden: true }); const searched = text.sheetToMarkdown(hr);
  check('the text of a sheet: what is printed (the PDF) leaves hidden rows and columns out; what is searched has them', /\| Item \|\n\| --- \|\n\| bolt \|\n\| sum \|/.test(printed) && !/nut|Qty|note/.test(printed) && /nut/.test(searched) && /Qty/.test(searched), printed);
  const fit = await load('columnFit.js');
  check('fit: rows the person hid count like any other row (they are the column\'s content)', fit.fitColumnWidths(hr.tabs[0], valuesOf(hr), [0], { rank: (t) => t.length * 10, exact: (t) => t.length * 10, widthOf: () => 112, header: () => 0, pad: 0, filterPad: 0 }).get(0) === 40);
}

// --- 11. merged cells (model.js `merges`, merges.js, ops.js mergeRange / unmergeRange) -------------------------------------
{
  const mg = await load('merges.js'); const xlsx = await load('xlsx.js'); const csv = await load('csv.js'); const heights = await load('rowHeights.js'); const fit = await load('columnFit.js');
  const R = (a1) => { const [a, b] = a1.split(':'); const p = m.parseKey(a); const q = m.parseKey(b || a); return { r1: p.row, c1: p.col, r2: q.row, c2: q.col }; };
  const names = (tab) => (tab.merges || []).map((x) => `${m.cellKey(x.r1, x.c1)}:${m.cellKey(x.r2, x.c2)}`).join(' ');
  const cellsOf = (rows) => { const cells = {}; rows.forEach((row, r) => row.forEach((v, c) => { if (v !== null && v !== '') cells[m.cellKey(r, c)] = typeof v === 'object' ? v : { v }; })); return cells; };
  const base = (extra = {}, more = []) => m.validateSheet({ format: 'jacarium-sheet', version: 1, tabs: [{ id: 't1', name: 'Data', rows: 30, cols: 10, cells: cellsOf([
    ['Quarter', '', '', 'Total'],
    [{ v: 'north', b: 1, a: 'c' }, 1, 2, '=SUM(B2:C2)'],
    ['south', 3, 4, '=SUM(B3:C3)'],
    ['east', 5, 6, '=SUM(B4:C4)'],
    ['', '', '', '=B2+C3'],
  ]), ...extra }, ...more] });
  const s0 = base();
  const refused = (merges) => { try { base({ merges }); return false; } catch (e) { return e instanceof m.SheetFormatError; } };
  // --- the model
  check('merges: a sheet written before there were merged cells loads as it did, and is written without the key', s0.tabs[0].merges === undefined && !/merges/.test(m.serializeSheet(s0)));
  const read = base({ merges: [{ r1: 5, c1: 0, r2: 6, c2: 1 }, { r1: 0, c1: 0, r2: 0, c2: 2 }] });
  check('merges: read in reading order, written and read back the same; the format\'s version is the one it was', names(read.tabs[0]) === 'A1:C1 A6:B7' && names(m.parseSheet(m.serializeSheet(read)).tabs[0]) === 'A1:C1 A6:B7' && JSON.parse(m.serializeSheet(read)).version === 1 && m.SHEET_VERSION === 1);
  check('merges: what a file has in the cells a merge covers is left out (a merge shows its upper-left cell alone); the tab is as large as its merges', (() => { const x = base({ merges: [{ r1: 1, c1: 0, r2: 2, c2: 1 }, { r1: 40, c1: 0, r2: 41, c2: 12 }] }); return x.tabs[0].cells.A2.v === 'north' && !x.tabs[0].cells.B2 && !x.tabs[0].cells.A3 && !x.tabs[0].cells.B3 && x.tabs[0].cells.C2.v === 2 && x.tabs[0].rows === 42 && x.tabs[0].cols === 13; })());
  check('merges: refused when not understood - no list, a reference as text, a single cell, reversed, outside a sheet, an unknown key, two that overlap, too many cells', refused({}) && refused(['A1:B2']) && refused([{ r1: 1, c1: 1, r2: 1, c2: 1 }]) && refused([{ r1: 3, c1: 0, r2: 1, c2: 1 }]) && refused([{ r1: 0, c1: 0, r2: m.SHEET_LIMITS.maxRows, c2: 0 }]) && refused([{ r1: 0, c1: 0, r2: 1, c2: 1, x: 1 }]) && refused([{ r1: 0, c1: 0, r2: 1, c2: 1 }, { r1: 1, c1: 1, r2: 2, c2: 2 }]) && refused([{ r1: 0, c1: 0, r2: 999, c2: 400 }]) && refused([{ r1: 0.5, c1: 0, r2: 1, c2: 1 }]));
  // --- merge and unmerge
  check('mergePlan: all - one merge; rows - one for each row; columns - one for each column; nothing to merge in a single cell, no rows in a single column, no columns in a single row', J(ops.mergePlan(R('B2:C4'))) === J([R('B2:C4')]) && J(ops.mergePlan(R('B2:C4'), 'rows')) === J([R('B2:C2'), R('B3:C3'), R('B4:C4')]) && J(ops.mergePlan(R('B2:C4'), 'cols')) === J([R('B2:B4'), R('C2:C4')]) && ops.mergePlan(R('B2')).length === 0 && ops.mergePlan(R('B2:B4'), 'rows').length === 0 && ops.mergePlan(R('B2:C2'), 'cols').length === 0);
  check('mergeLoses: values in cells other than the upper-left one would be lost - not when they are empty, not when only the upper-left cell is filled', ops.mergeLoses(s0.tabs[0], R('B2:C2')) && !ops.mergeLoses(s0.tabs[0], R('A1:C1')) && !ops.mergeLoses(s0.tabs[0], R('F2:H5')) && ops.mergeLoses(s0.tabs[0], R('A1:A2'), 'cols') && !ops.mergeLoses(s0.tabs[0], R('A1:C1'), 'rows') && ops.mergeLoses(s0.tabs[0], R('A1:C2'), 'rows'));
  const all = ops.mergeRange(s0, 0, R('A2:C3'));
  check('Merge all: one merge that keeps the upper-left cell - its value and its looks; the other cells are emptied', names(all.tabs[0]) === 'A2:C3' && J(all.tabs[0].cells.A2) === J({ v: 'north', b: 1, a: 'c' }) && !all.tabs[0].cells.B2 && !all.tabs[0].cells.C2 && !all.tabs[0].cells.A3 && !all.tabs[0].cells.C3 && all.tabs[0].cells.A4.v === 'east' && s0.tabs[0].merges === undefined && s0.tabs[0].cells.B2.v === 1);
  const rowsMerged = ops.mergeRange(s0, 0, R('B2:C4'), 'rows');
  check('Merge rows: each row of the selection is a merge of its own, keeping its first cell', names(rowsMerged.tabs[0]) === 'B2:C2 B3:C3 B4:C4' && rowsMerged.tabs[0].cells.B2.v === 1 && rowsMerged.tabs[0].cells.B3.v === 3 && !rowsMerged.tabs[0].cells.C2 && !rowsMerged.tabs[0].cells.C4);
  const colsMerged = ops.mergeRange(s0, 0, R('B2:C4'), 'cols');
  check('Merge columns: each column of the selection is a merge of its own, keeping its top cell', names(colsMerged.tabs[0]) === 'B2:B4 C2:C4' && colsMerged.tabs[0].cells.B2.v === 1 && colsMerged.tabs[0].cells.C2.v === 2 && !colsMerged.tabs[0].cells.B3 && !colsMerged.tabs[0].cells.C4);
  check('merging again over merges replaces them; a range that cuts a merge is refused; a single cell is no change', names(ops.mergeRange(rowsMerged, 0, R('B2:C4')).tabs[0]) === 'B2:C4' && (() => { try { ops.mergeRange(all, 0, R('C3:D5')); return false; } catch (e) { return /part of a merged cell/.test(e.message); } })() && ops.mergeRange(s0, 0, R('B2')) === s0);
  const un = ops.unmergeRange(all, 0, R('B3'));
  check('Unmerge (of any cell of the merge): separate cells again - the value stays in the upper-left one, the others are empty; no merge is left in the sheet', un.tabs[0].merges === undefined && un.tabs[0].cells.A2.v === 'north' && !un.tabs[0].cells.B2 && !un.tabs[0].cells.A3 && !/merges/.test(m.serializeSheet(un)) && ops.unmergeRange(s0, 0, R('A1:D5')) === s0);
  check('...unmerging a range takes every merge that touches it and leaves the others', names(ops.unmergeRange(rowsMerged, 0, R('A3:B3')).tabs[0]) === 'B2:C2 B4:C4');
  // --- reading: merges.js
  const t = all.tabs[0];
  check('mergeAt / anchorOf: every cell of a merge answers the merge and its upper-left cell; a cell outside answers itself', J(mg.mergeAt(t, 2, 2)) === J(R('A2:C3')) && mg.mergeAt(t, 3, 0) === null && J(mg.anchorOf(t, { row: 2, col: 1 })) === J({ row: 1, col: 0 }) && J(mg.anchorOf(t, { row: 4, col: 1 })) === J({ row: 4, col: 1 }) && mg.mergeAt(s0.tabs[0], 1, 1) === null);
  check('expandRange: a range that reaches into a merge grows to cover it (and on, through the merges that one touches); one that cuts none is the same object', J(mg.expandRange(t, R('C3:D5'))) === J(R('A2:D5')) && (() => { const r = R('D1:E9'); return mg.expandRange(t, r) === r; })() && J(mg.expandRange(base({ merges: [R('A1:B2'), R('B3:C4'), R('C5:D6')] }).tabs[0], R('A2:B3'))) === J(R('A1:C4')));
  check('isOneCell: a cell, and a range that is exactly one merge', mg.isOneCell(t, R('A2:C3')) && mg.isOneCell(t, R('D5')) && !mg.isOneCell(t, R('A2:C4')) && !mg.isOneCell(s0.tabs[0], R('A2:C3')));
  // --- formulas
  const withFormulas = ops.setCellInput(ops.setCellInput(ops.setCellInput(all, 0, 9, 0, '=A2'), 0, 9, 1, '=B2'), 0, 9, 2, '=SUM(A2:C3)');
  const vals = valuesOf(withFormulas);
  check('formulas: a reference to the upper-left cell gives the value; one to a covered cell gives an empty cell (0), as in spreadsheet programs', vals.get('A10') === 'north' && vals.get('B10') === 0 && vals.get('D2') === 0 && vals.get('D5') === 0);
  // --- rows and columns inserted and deleted
  const big = ops.mergeRange(ops.mergeRange(s0, 0, R('F2:H5')), 0, R('A8:B8'));
  check('rows deleted above a merge move it up; inside it shrink it; all of them remove it', names(ops.deleteLines(big, 0, 'row', 0).tabs[0]) === 'F1:H4 A7:B7' && names(ops.deleteLines(big, 0, 'row', 2, 2).tabs[0]) === 'F2:H3 A6:B6' && names(ops.deleteLines(big, 0, 'row', 1, 4).tabs[0]) === 'A4:B4' && names(ops.deleteLines(big, 0, 'row', 7).tabs[0]) === 'F2:H5');
  check('columns deleted: a merge shrinks, and one that is left with a single cell is no merge', names(ops.deleteLines(big, 0, 'col', 6).tabs[0]) === 'F2:G5 A8:B8' && names(ops.deleteLines(big, 0, 'col', 1).tabs[0]) === 'E2:G5' && names(ops.deleteLines(big, 0, 'col', 0, 8).tabs[0]) === '');
  check('rows and columns inserted: before a merge move it, inside it grow it', names(ops.insertLines(big, 0, 'row', 0, 2).tabs[0]) === 'F4:H7 A10:B10' && names(ops.insertLines(big, 0, 'row', 2).tabs[0]) === 'F2:H6 A9:B9' && names(ops.insertLines(big, 0, 'col', 6, 2).tabs[0]) === 'F2:J5 A8:B8' && names(ops.insertLines(big, 0, 'col', 5).tabs[0]) === 'G2:I5 A8:B8');
  check('...and what these make are valid sheets', [all, rowsMerged, colsMerged, un, ops.deleteLines(big, 0, 'row', 2, 2), ops.insertLines(big, 0, 'col', 6, 2)].every((x) => { try { m.validateSheet(JSON.parse(m.serializeSheet(x))); return true; } catch { return false; } }));
  // --- sort, fill, copy and paste
  check('sort: a range with merged cells in the rows it would move is refused with a message; a merge in the header row above them is not in the way', (() => { try { ops.sortRange(rowsMerged, 0, R('A2:D4'), 0, {}, valuesOf(rowsMerged)); return false; } catch (e) { return /merged cells/.test(e.message); } })() && (() => { const h = ops.mergeRange(s0, 0, R('A1:C1')); const sorted = ops.sortRange(h, 0, R('A1:D4'), 0, { header: true }, valuesOf(h)); return sorted.tabs[0].cells.A2.v === 'east' && names(sorted.tabs[0]) === 'A1:C1'; })());
  check('fill: refused when what it reads or writes holds merged cells', (() => { try { ops.fillRange(all, 0, R('A2:C3'), R('A2:C6')); return false; } catch (e) { return /merged cells/.test(e.message); } })() && (() => { try { ops.fillRange(all, 0, R('D1'), R('D1:D2')); return false; } catch { return true; } })() === false && (() => { try { ops.fillRange(big, 0, R('E1'), R('E1:G1')); return true; } catch { return false; } })() && (() => { try { ops.fillRange(big, 0, R('E2'), R('E2:G2')); return false; } catch (e) { return /merged cells/.test(e.message); } })());
  const copied = ops.copyCells(all.tabs[0], R('A2:D3'));
  const pasted = ops.pasteCells(all, 0, 10, 4, copied);
  check('copy and paste inside the app: the merge goes with its cells (E11:G12), with the value and the looks', J(copied.merges) === J([{ r1: 0, c1: 0, r2: 1, c2: 2 }]) && names(pasted.tabs[0]) === 'A2:C3 E11:G12' && J(pasted.tabs[0].cells.E11) === J({ v: 'north', b: 1, a: 'c' }) && pasted.tabs[0].cells.H11.v === '=SUM(F11:G11)');
  check('a paste that would cover a part of a merged cell is refused, and nothing changes', (() => { try { ops.pasteCells(all, 0, 2, 2, copied); return false; } catch (e) { return /part of a merged cell/.test(e.message); } })() && (() => { try { ops.pasteRows(all, 0, 2, 1, [['x']]); return false; } catch (e) { return /part of a merged cell/.test(e.message); } })());
  const over = ops.pasteRows(all, 0, 1, 0, [['a', 'b', 'c'], ['d', 'e', 'f']]);
  check('text pasted over a whole merged cell takes it apart: every value has its cell', over.tabs[0].merges === undefined && over.tabs[0].cells.A2.v === 'a' && over.tabs[0].cells.A2.b === 1 && over.tabs[0].cells.C3.v === 'f');
  check('cells pasted over a whole merged cell replace it, the pasted merge included', names(ops.pasteCells(pasted, 0, 1, 0, ops.copyCells(s0.tabs[0], R('A3:C4'))).tabs[0]) === 'E11:G12' && names(ops.pasteCells(all, 0, 1, 0, copied).tabs[0]) === 'A2:C3');
  check('rangeToTsv: a merge is its value in the first cell and empty cells after it', ops.rangeToTsv(R('A2:D3'), valuesOf(all)) === 'north\t\t\t0\n\t\t\t0');
  // --- what follows from it elsewhere
  check('a merged cell with Wrap text or line breaks makes no row taller, and is not what a column is fitted to', (() => { const x = ops.mergeRange(ops.setCellInput(s0, 0, 7, 0, 'a text long enough to be the widest of its column'), 0, R('A8:C9')); const w = ops.formatRange(x, 0, R('A8'), () => ({ w: 1 })); return heights.tallCells(w.tabs[0], valuesOf(w)).size === 0 && fit.fitColumnWidths(w.tabs[0], valuesOf(w), [0], { rank: (tx) => tx.length, exact: (tx) => tx.length, widthOf: () => 112, header: () => 0, pad: 0, filterPad: 0 }).get(0) === 7; })());
  const sheetXml = xlsx.xlsxParts(ops.mergeRange(ops.createFilter(rowsMerged, 0, 0, 0), 0, R('F2:H5')))['xl/worksheets/sheet1.xml'];
  check('XLSX: the merged cells are the worksheet\'s mergeCells, after its data and its filter', /<\/sheetData><autoFilter ref="[A-Z0-9:]+"\/><mergeCells count="4"><mergeCell ref="B2:C2"\/><mergeCell ref="F2:H5"\/><mergeCell ref="B3:C3"\/><mergeCell ref="B4:C4"\/><\/mergeCells><\/worksheet>$/.test(sheetXml), sheetXml.slice(-260));
  check('...a tab without merges has none', !/mergeCell/.test(xlsx.xlsxParts(s0)['xl/worksheets/sheet1.xml']));
  check('CSV: a merge is its upper-left value, the cells it covers are empty', csv.tabToCsv(all.tabs[0], valuesOf(all)).split(/\r?\n/).slice(0, 4).join('|') === 'Quarter,,,Total|north,,,0|,,,0|east,5,6,11', csv.tabToCsv(all.tabs[0], valuesOf(all)));
  check('the chart\'s data over a merge: the upper-left value, the covered cells empty', (() => { const d = chart.chartData(valuesOf(colsMerged), R('A1:C4')); return !!d && J(d).includes('north'); })());
  check('the text of a sheet (search, AI, PDF) has the merge\'s value once', (text.sheetToMarkdown(all).match(/north/g) || []).length === 1);
}

// ===================================================================================================================
// 12. the frozen row and column
// ===================================================================================================================
{
  const base = (extra = {}) => m.validateSheet({ format: 'jacarium-sheet', version: 1, tabs: [{ id: 't1', name: 'Data', rows: 30, cols: 10, cells: { A1: { v: 'Item' }, B1: { v: 'Qty' }, A2: { v: 'bolt' }, B2: { v: 4 }, A3: { v: 'nut' }, B3: { v: 9 } }, ...extra }] });
  const s0 = base();
  const xlsx = await load('xlsx.js'); const csv = await load('csv.js');
  const refused = (frozen) => { try { base({ frozen }); return false; } catch (e) { return e instanceof m.SheetFormatError; } };
  const says = (run) => { try { run(); return ''; } catch (e) { return e.message; } };
  const F = (sheet) => sheet.tabs[0].frozen;
  check('frozen: a sheet written before there was a frozen row loads as it did, and is written without the key', F(s0) === undefined && !/frozen/.test(m.serializeSheet(s0)) && m.frozenLine(s0.tabs[0], 'row') === -1 && m.frozenLine(s0.tabs[0], 'col') === -1);
  check('frozen: a row, a column or both - read, written and read back the same; the format\'s version is the one it was', J(F(base({ frozen: { row: 2 } }))) === J({ row: 2 }) && J(F(base({ frozen: { col: 0 } }))) === J({ col: 0 }) && J(F(m.parseSheet(m.serializeSheet(base({ frozen: { col: 1, row: 0 } }))))) === J({ row: 0, col: 1 }) && JSON.parse(m.serializeSheet(base({ frozen: { row: 0 } }))).version === 1);
  check('frozen: one past the tab\'s last row or column freezes nothing and is left out; an empty one is no key', J(F(base({ frozen: { row: 500, col: 1 } }))) === J({ col: 1 }) && F(base({ frozen: { row: 500 } })) === undefined && F(base({ frozen: {} })) === undefined);
  check('frozen: what is not understood is refused - a list, a list of rows, a letter, a negative or fractional index, one past a sheet\'s limits, an unknown key', refused([0]) && refused({ row: [0, 1] }) && refused({ col: 'B' }) && refused({ row: -1 }) && refused({ row: 1.5 }) && refused({ col: m.SHEET_LIMITS.maxCols }) && refused({ row: 0, rows: 2 }));
  const fr = ops.setFrozen(s0, 0, 'row', 0);
  check('setFrozen: row 1 frozen - the cells are untouched, the sheet before is as it was', J(F(fr)) === J({ row: 0 }) && fr.tabs[0].cells === s0.tabs[0].cells && F(s0) === undefined && m.frozenLine(fr.tabs[0], 'row') === 0);
  check('...freezing another row MOVES the freeze (one row at most); the column is apart from it', J(F(ops.setFrozen(fr, 0, 'row', 2))) === J({ row: 2 }) && J(F(ops.setFrozen(fr, 0, 'col', 1))) === J({ row: 0, col: 1 }));
  check('...freezing the frozen row again is no change; unfreezing takes it off, and the key with the last of them', ops.setFrozen(fr, 0, 'row', 0) === fr && F(ops.setFrozen(fr, 0, 'row', null)) === undefined && J(F(ops.setFrozen(ops.setFrozen(fr, 0, 'col', 1), 0, 'row', null))) === J({ col: 1 }) && ops.setFrozen(s0, 0, 'row', null) === s0 && ops.setFrozen(s0, 0, 'row', 30) === s0);
  check('...a hidden row or column is not frozen: refused with a message', /Row 2 is hidden/.test(says(() => ops.setFrozen(ops.setLinesHidden(s0, 0, 'row', 1, 1, true), 0, 'row', 1))) && /Column B is hidden/.test(says(() => ops.setFrozen(ops.setLinesHidden(s0, 0, 'col', 1, 1, true), 0, 'col', 1))));
  // --- merged cells
  const R = (ref) => { const [a, b] = ref.split(':'); const x = m.parseKey(a); const y = m.parseKey(b || a); return { r1: x.row, c1: x.col, r2: y.row, c2: y.col }; };
  const tall = ops.mergeRange(s0, 0, R('D1:D3'));   // down column D, over rows 1-3
  const wide = ops.mergeRange(s0, 0, R('D5:F5'));   // along row 5, over columns D-F
  check('a row that holds a part of a merged cell reaching into other rows is not frozen (refused with a message); a merge that lies IN the row is no obstacle', /Row 2 holds a part of a merged cell/.test(says(() => ops.setFrozen(tall, 0, 'row', 1))) && J(F(ops.setFrozen(wide, 0, 'row', 4))) === J({ row: 4 }) && J(F(ops.setFrozen(tall, 0, 'row', 5))) === J({ row: 5 }));
  check('...the same for a column: D5:F5 is in the way of column E, D1:D3 is not in the way of column D', /Column E holds a part of a merged cell/.test(says(() => ops.setFrozen(wide, 0, 'col', 4))) && J(F(ops.setFrozen(tall, 0, 'col', 3))) === J({ col: 3 }));
  check('merging across the frozen row is refused with a message - Merge all and Merge columns; Merge rows inside it is not', /cannot reach across the frozen row 1/.test(says(() => ops.mergeRange(fr, 0, R('D1:E2')))) && /cannot reach across the frozen row 1/.test(says(() => ops.mergeRange(fr, 0, R('D1:E2'), 'cols'))) && J(ops.mergeRange(fr, 0, R('D1:E1')).tabs[0].merges) === J([R('D1:E1')]) && J(ops.mergeRange(fr, 0, R('D1:E2'), 'rows').tabs[0].merges) === J([R('D1:E1'), R('D2:E2')]));
  check('...and across the frozen column; a merge elsewhere is as before, and an unmerge elsewhere is not held up', /cannot reach across the frozen column B/.test(says(() => ops.mergeRange(ops.setFrozen(s0, 0, 'col', 1), 0, R('B5:C5')))) && J(ops.mergeRange(fr, 0, R('D4:E6')).tabs[0].merges) === J([R('D4:E6')]) && ops.unmergeRange(ops.mergeRange(fr, 0, R('D4:E6')), 0, R('D4')).tabs[0].merges === undefined);
  check('...a paste that would bring a merge across the frozen row is refused', /cannot reach across the frozen row 1/.test(says(() => ops.pasteCells(fr, 0, 0, 6, ops.copyCells(tall.tabs[0], R('D1:D3'))))));
  // --- rows and columns inserted and deleted
  const both = ops.setFrozen(ops.setFrozen(s0, 0, 'row', 2), 0, 'col', 1);
  check('rows and columns inserted or deleted before the frozen ones move the freeze with its cells; after them they change nothing', J(F(ops.insertLines(both, 0, 'row', 0, 2))) === J({ row: 4, col: 1 }) && J(F(ops.deleteLines(both, 0, 'row', 0))) === J({ row: 1, col: 1 }) && J(F(ops.insertLines(both, 0, 'col', 0))) === J({ row: 2, col: 2 }) && J(F(ops.deleteLines(both, 0, 'col', 0))) === J({ row: 2, col: 0 }) && J(F(ops.insertLines(both, 0, 'row', 5))) === J({ row: 2, col: 1 }) && J(F(ops.deleteLines(both, 0, 'col', 4))) === J({ row: 2, col: 1 }));
  check('...deleting the frozen row unfreezes the rows (the column stays frozen), deleting both leaves no key', J(F(ops.deleteLines(both, 0, 'row', 2))) === J({ col: 1 }) && J(F(ops.deleteLines(both, 0, 'row', 1, 3))) === J({ col: 1 }) && F(ops.deleteLines(ops.deleteLines(both, 0, 'row', 2), 0, 'col', 1)) === undefined);
  check('...and every sheet these make is a valid sheet', [fr, both, ops.insertLines(both, 0, 'row', 0, 2), ops.deleteLines(both, 0, 'row', 2)].every((x) => { try { m.validateSheet(JSON.parse(m.serializeSheet(x))); return true; } catch { return false; } }));
  // --- the workbook
  const part = (sheet) => xlsx.xlsxParts(sheet)['xl/worksheets/sheet1.xml'];
  check('XLSX: no frozen pane without a frozen row or column', !/sheetViews|<pane/.test(part(s0)));
  check('XLSX: a frozen row 3 is a pane frozen under row 3 (a workbook freezes from the first row down: ySplit 3), before the columns and the data', /<worksheet [^>]*><sheetViews><sheetView workbookViewId="0"><pane ySplit="3" topLeftCell="A4" activePane="bottomLeft" state="frozen"\/><\/sheetView><\/sheetViews>(<cols>.*<\/cols>)?<sheetData>/.test(part(ops.setFrozen(s0, 0, 'row', 2))), part(ops.setFrozen(s0, 0, 'row', 2)).slice(0, 400));
  check('XLSX: a frozen column B is xSplit 2; both are one pane, the cell under and right of them its top left', /<pane xSplit="2" topLeftCell="C1" activePane="topRight" state="frozen"\/>/.test(part(ops.setFrozen(s0, 0, 'col', 1))) && /<pane xSplit="2" ySplit="3" topLeftCell="C4" activePane="bottomRight" state="frozen"\/>/.test(part(both)), part(both).slice(0, 400));
  check('CSV: a frozen row is a row like any other', csv.tabToCsv(fr.tabs[0], valuesOf(fr)) === csv.tabToCsv(s0.tabs[0], valuesOf(s0)));
}

console.log(`\n${failed === 0 ? 'ALL PASSED' : `${failed} FAILED`}`);
process.exit(failed ? 1 : 0);
