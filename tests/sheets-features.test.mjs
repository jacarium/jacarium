/**
 * Sheets, without a browser: line breaks and Wrap text, the row heights of the windowed grid, the filter, sorting.
 *
 *  1. the model: `w` (Wrap text) is a checked flag, written in the cell's fixed key order; a sheet saved before
 *     there was `w` reads as it did; the filter { row, c1, c2, by } is checked strictly (keys, ranges, conditions
 *     and their values, the hidden values), the first version's { col, q } is read as the same filter;
 *  2. line breaks: typed text keeps them, the formula bar shows them; LEN counts them, CONCAT and & keep them,
 *     CHAR(10) makes one (and only text a cell shows comes out of CHAR); a formula may be typed on several lines;
 *  3. row heights (src/utils/sheets/rowHeights.js): one line unless a cell has breaks or Wrap text; the lines are
 *     counted, a wrapped cell is measured - once, and again only when its text or width changed; ten lines at
 *     most; the same Map when nothing changed; the offsets of src/utils/windowedRows.js over those heights
 *     (60,000 cells: only the rows in view are asked for);
 *  4. CSV, the clipboard's text, XLSX, the chart, the readable text with line breaks;
 *  5. the filter: its data rows, values and conditions, AND across columns, the distinct values with counts, the
 *     rows hidden from the count, the copy, the CSV, the chart; XLSX: autoFilter and hidden rows;
 *  6. sorting: numbers by value, text without regard to case in the language's order, blanks last both ways,
 *     whole rows; a moved formula follows its own row and keeps every other reference; rows of totals stay out;
 *     the header is found; what "Sort by column" takes with and without a filter.
 *
 * Run: node tests/sheets-features.test.mjs
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail !== '' ? ' | ' + String(detail).slice(0, 600) : ''}`); if (!ok) failed++; };
const load = (name) => import(path.join(REPO, 'src/utils/sheets', name));
const m = await load('model.js');
const f = await load('formula.js');
const fmt = await load('format.js');
const ops = await load('ops.js');
const csv = await load('csv.js');
const xlsx = await load('xlsx.js');
const chart = await load('chart.js');
const text = await load('text.js');
const filter = await load('filter.js');
const heights = await load('rowHeights.js');
const windowed = await import(path.join(REPO, 'src/utils/windowedRows.js'));
const J = JSON.stringify;
const refused = (fn) => { try { fn(); return ''; } catch (e) { return e.message || 'error'; } };

function sheetOf(rows) {
  let sheet = m.emptySheet();
  rows.forEach((row, r) => row.forEach((input, c) => { if (input !== null && input !== '') sheet = ops.setCellInput(sheet, 0, r, c, String(input)); }));
  return sheet;
}
const valuesOf = (sheet) => f.computeSheet(sheet).values[0];
const show = (v) => (f.isError(v) ? v.code : v);
const at = (sheet, key) => show(valuesOf(sheet).get(key));
const col = (sheet, letter, from, to) => { const out = []; for (let r = from; r <= to; r++) { const c = sheet.tabs[0].cells[`${letter}${r}`]; out.push(c ? c.v : null); } return out; };
const tabText = (tab) => `${J({ format: 'jacarium-sheet', version: 1, tabs: [tab] })}\n`;

// ---------------------------------------------------------------------------------------------------------------
// 1. the model
// ---------------------------------------------------------------------------------------------------------------
{
  let s = sheetOf([['long text', '1']]);
  s = ops.toggleFlag(s, 0, { r1: 0, c1: 0, r2: 0, c2: 1 }, 'w');
  const written = m.serializeSheet(s);
  check('Wrap text is the cell\'s "w": 1, written after the borders, read back the same', s.tabs[0].cells.A1.w === 1 && /"A1":\{"v":"long text","w":1\}/.test(written) && m.parseSheet(written).tabs[0].cells.A1.w === 1 && m.serializeSheet(m.parseSheet(written)) === written, written.slice(0, 200));
  check('...toggled off it is gone from the cell; rangeHasFlag tells the toolbar', ops.rangeHasFlag(s.tabs[0], { r1: 0, c1: 0, r2: 0, c2: 1 }, 'w') && ops.toggleFlag(s, 0, { r1: 0, c1: 0, r2: 0, c2: 1 }, 'w').tabs[0].cells.A1.w === undefined);
  check('"w" is checked like the other flags: 1 / true / 0 / false, nothing else', m.readSheet(tabText({ name: 'A', cells: { A1: { v: 'x', w: true } } })).sheet.tabs[0].cells.A1.w === 1 && m.readSheet(tabText({ name: 'A', cells: { A1: { v: 'x', w: 0 } } })).sheet.tabs[0].cells.A1.w === undefined && m.readSheet(tabText({ name: 'A', cells: { A1: { v: 'x', w: 'yes' } } })).sheet === null && m.readSheet(tabText({ name: 'A', cells: { A1: { v: 'x', w: 2 } } })).sheet === null);
  // (as the first version wrote a sheet: no "w" anywhere, a one-column filter)
  const before = '{"format":"jacarium-sheet","version":1,"active":0,"tabs":[{"id":"t1","name":"Sheet1","rows":100,"cols":26,"cells":{"A1":{"v":"Cluster","b":1},"B1":{"v":"Team"},"A2":{"v":"alpha"},"B2":{"v":"Team A"},"A3":{"v":"beta"},"B3":{"v":"Team B"}},"widths":{"A":180},"filter":{"col":1,"q":" team b "}}]}\n';
  const old = m.readSheet(before);
  check('a sheet saved before there was "w" reads as it did (no cell wraps)', !!old.sheet && Object.values(old.sheet.tabs[0].cells).every((c) => c.w === undefined) && old.sheet.tabs[0].cells.A1.b === 1 && old.sheet.tabs[0].widths.A === 180, old.error || '');
  check('...and its one-column filter is the same filter in today\'s shape: row 1 the header, the filled columns, "Team contains team b"', !!old.sheet && J(old.sheet.tabs[0].filter) === J({ row: 0, c1: 0, c2: 1, by: { B: { op: 'contains', a: 'team b' } } }) && J([...filter.hiddenRows(old.sheet.tabs[0], valuesOf(old.sheet))]) === J([1]), old.sheet ? J(old.sheet.tabs[0].filter) : old.error);
  check('...an old filter without a text is a filter that shows everything; an old one past the filled columns covers its column', J(m.readFilter({ col: 0, q: '  ' }, 'f', 3)) === J({ row: 0, c1: 0, c2: 2 }) && J(m.readFilter({ col: 5, q: 'x' }, 'f', 2)) === J({ row: 0, c1: 0, c2: 5, by: { F: { op: 'contains', a: 'x' } } }));
  const good = { row: 2, c1: 1, c2: 4, by: { B: { hidden: ['a', '', 'a'] }, C: { op: 'between', a: 1, b: 9 }, D: { op: 'empty' }, E: { op: 'equals', a: 'x', hidden: ['y'] } } };
  check('the filter: header row, columns, per column the hidden values and / or a condition - normalized (a value hidden twice is hidden once)', J(m.readFilter(good)) === J({ row: 2, c1: 1, c2: 4, by: { B: { hidden: ['a', ''] }, C: { op: 'between', a: 1, b: 9 }, D: { op: 'empty' }, E: { hidden: ['y'], op: 'equals', a: 'x' } } }), J(m.readFilter(good)));
  check('...a criterion that filters nothing is left out; a filter with none has no "by"', J(m.readFilter({ row: 0, c1: 0, c2: 1, by: { A: { hidden: [] }, B: { op: 'contains', a: '' } } })) === J({ row: 0, c1: 0, c2: 1 }));
  const bad = [
    { row: -1, c1: 0, c2: 1 }, { row: 0, c1: 2, c2: 1 }, { row: 0, c1: 0, c2: m.SHEET_LIMITS.maxCols }, { row: m.SHEET_LIMITS.maxRows, c1: 0, c2: 0 }, { row: 0, c1: 0, c2: 1, run: 1 }, { row: 0, c1: 0 },
    { row: 0, c1: 0, c2: 1, by: [] }, { row: 0, c1: 0, c2: 1, by: { C: { op: 'empty' } } }, { row: 0, c1: 0, c2: 1, by: { a: { op: 'empty' } } }, { row: 0, c1: 0, c2: 1, by: { A: { op: 'regex', a: '.' } } },
    { row: 0, c1: 0, c2: 1, by: { A: { op: 'gt', a: '5' } } }, { row: 0, c1: 0, c2: 1, by: { A: { op: 'gt', a: 5, b: 6 } } }, { row: 0, c1: 0, c2: 1, by: { A: { op: 'between', a: 5 } } }, { row: 0, c1: 0, c2: 1, by: { A: { op: 'gt', a: Infinity } } },
    { row: 0, c1: 0, c2: 1, by: { A: { op: 'contains', a: 'x'.repeat(m.FILTER_LIMITS.maxText + 1) } } }, { row: 0, c1: 0, c2: 1, by: { A: { op: 'contains', a: 5 } } }, { row: 0, c1: 0, c2: 1, by: { A: { op: 'empty', a: '' } } }, { row: 0, c1: 0, c2: 1, by: { A: { a: 5 } } },
    { row: 0, c1: 0, c2: 1, by: { A: { hidden: 'x' } } }, { row: 0, c1: 0, c2: 1, by: { A: { hidden: [1] } } }, { row: 0, c1: 0, c2: 1, by: { A: { hidden: Array.from({ length: m.FILTER_LIMITS.maxHidden + 1 }, (_, i) => String(i)) } } }, { row: 0, c1: 0, c2: 1, by: { A: { hidden: ['x'], eval: 1 } } },
    { col: 0, q: 'a', row: 0 }, { col: 'A', q: 'a' }, { col: 0, q: 'x'.repeat(201) }, 'x', [], null,
  ];
  const accepted = bad.filter((b) => !refused(() => m.readFilter(b)));
  check(`${bad.length} filters that are not understood are refused, each with a reason`, accepted.length === 0, J(accepted));
  check('...and so is a sheet that holds one; a filter grows the tab to its header and columns', m.readSheet(tabText({ name: 'A', filter: { row: 0, c1: 0, c2: 1, by: { A: { op: 'regex' } } } })).sheet === null && (() => { const t = m.readSheet(tabText({ name: 'A', rows: 2, cols: 2, filter: { row: 4, c1: 0, c2: 5 } })).sheet.tabs[0]; return t.rows === 5 && t.cols === 6; })());
}

// ---------------------------------------------------------------------------------------------------------------
// 2. line breaks in a cell and in formulas
// ---------------------------------------------------------------------------------------------------------------
{
  const s = sheetOf([['first\nsecond', 'x', '=LEN(A1)', '=A1&CHAR(10)&B1', '=CONCAT(A1,B1)', '=CONCAT(A1:B1)']]);
  check('typed text keeps its line breaks, and the formula bar shows them again', s.tabs[0].cells.A1.v === 'first\nsecond' && fmt.editText(s.tabs[0].cells.A1) === 'first\nsecond' && fmt.formatValue(at(s, 'A1'), s.tabs[0].cells.A1) === 'first\nsecond');
  check('LEN counts the line break; & and CONCAT keep it; CHAR(10) is one', at(s, 'C1') === 12 && at(s, 'D1') === 'first\nsecond\nx' && at(s, 'E1') === 'first\nsecondx' && at(s, 'F1') === 'first\nsecondx', J([at(s, 'C1'), at(s, 'D1'), at(s, 'E1')]));
  const c = sheetOf([['=CHAR(65)', '=CHAR(10)', '=LEN(CHAR(10))', '=CHAR(7)', '=CHAR(0)', '=CHAR(300)', '=CHAR("x")', '=CHAR()', '=CHAR(9)&CHAR(233)']]);
  check('CHAR gives a character a cell shows - a letter, a tab, a line break, Latin-1 - and #VALUE! for a control character or a number out of range', at(c, 'A1') === 'A' && at(c, 'B1') === '\n' && at(c, 'C1') === 1 && at(c, 'D1') === '#VALUE!' && at(c, 'E1') === '#VALUE!' && at(c, 'F1') === '#VALUE!' && at(c, 'G1') === '#VALUE!' && at(c, 'H1') === '#VALUE!' && at(c, 'I1') === '\té' && f.FUNCTION_NAMES.includes('CHAR'), J(['A1', 'B1', 'C1', 'D1', 'E1', 'F1', 'G1', 'H1'].map((k) => at(c, k))));
  const multi = sheetOf([['2', '3', '=SUM(A1,\n  B1)\n+1', '="a\nb"']]);
  check('a formula typed on several lines is the same formula; a line break inside its text is the text\'s', at(multi, 'C1') === 6 && at(multi, 'D1') === 'a\nb' && f.formulaSpans('=SUM(A1,\n B1)').map((p) => p.text).join('') === '=SUM(A1,\n B1)');
  check('text of several lines is text: never a number or TRUE by accident', J(fmt.parseInput('1\n2')) === J({ v: '1\n2' }) && J(fmt.parseInput('TRUE\nFALSE')) === J({ v: 'TRUE\nFALSE' }) && fmt.detectCell('12\n13').v === '12\n13');
}

// ---------------------------------------------------------------------------------------------------------------
// 3. row heights
// ---------------------------------------------------------------------------------------------------------------
{
  const unit = { row: 29, line: 21 };
  let s = sheetOf([['one line', 'x'], ['two\nlines', 'x'], ['a long text that wraps', 'x'], ['=A2&CHAR(10)&"more"', '5'], ['a\nb\nc\nd\ne\nf\ng\nh\ni\nj\nk\nl\nm\nn', 'x'], ['end\n', 'x']]);
  s = ops.toggleFlag(s, 0, { r1: 2, c1: 0, r2: 2, c2: 0 }, 'w');
  s = ops.toggleFlag(s, 0, { r1: 2, c1: 0, r2: 2, c2: 0 }, 'b');
  const tall = heights.tallCells(s.tabs[0], valuesOf(s));
  check('the cells that may be taller than a line: text with line breaks (a formula\'s result too) and cells with Wrap text - nothing else', J([...tall.keys()].sort()) === J([1, 2, 3, 4, 5]) && tall.get(2)[0].wrap && tall.get(2)[0].bold && !tall.get(1)[0].wrap && tall.get(3)[0].text === 'two\nlines\nmore', J([...tall.entries()]));
  check('lineCount: the lines a text shows (a final line break opens none)', heights.lineCount('a') === 1 && heights.lineCount('a\nb') === 2 && heights.lineCount('a\nb\n') === 2 && heights.lineCount('\n\nx') === 3 && heights.lineCount('') === 1);
  const calls = [];
  const measure = (t, width, cell) => { calls.push([t, width, cell.bold]); return unit.row + 2 * unit.line; };   // (the page says: three lines)
  const widthOf = () => 112;
  const rowHeights = heights.createRowHeights();
  const first = rowHeights(tall, unit, widthOf, measure);
  check('heights: a row is as high as its lines - counted for line breaks, measured (in the cell\'s font and width) for Wrap text', first.get(1) === 29 + 21 && first.get(2) === 29 + 42 && first.get(3) === 29 + 42 && first.get(0) === undefined && J(calls) === J([['a long text that wraps', 112, true]]), J([[...first.entries()], calls]));
  check('...ten lines at most, and a row of one line is not in the answer', first.get(4) === 29 + 9 * 21 && heights.MAX_LINES === 10 && first.get(5) === undefined && first.size === 4, J([...first.entries()]));
  const again = rowHeights(heights.tallCells(s.tabs[0], valuesOf(s)), unit, widthOf, measure);
  check('...asked again with nothing changed: the SAME Map, and nothing is measured', again === first && calls.length === 1);
  const edited = ops.setCellInput(s, 0, 0, 1, 'another cell');
  check('...an edit elsewhere: the same Map still (the offsets are not rebuilt)', rowHeights(heights.tallCells(edited.tabs[0], valuesOf(edited)), unit, widthOf, measure) === first && calls.length === 1);
  const changed = ops.setCellInput(s, 0, 1, 0, 'two\nlines\nthree');
  const third = rowHeights(heights.tallCells(changed.tabs[0], valuesOf(changed)), unit, widthOf, measure);
  check('...a changed row: its height is new, the wrapped cell of another row is NOT measured again', third !== first && third.get(1) === 29 + 42 && third.get(2) === 29 + 42 && calls.length === 1, J([[...third.entries()], calls.length]));
  const narrower = rowHeights(heights.tallCells(changed.tabs[0], valuesOf(changed)), unit, () => 60, (t, width) => { calls.push([t, width]); return unit.row + 4 * unit.line; });
  check('...a narrower column: the wrapped cell is measured again, for the new width', calls.length === 2 && calls[1][1] === 60 && narrower.get(2) === 29 + 84);
  const bigger = rowHeights(heights.tallCells(changed.tabs[0], valuesOf(changed)), { row: 41, line: 24 }, () => 60, () => 41 + 4 * 24);
  check('...another text size: every height is taken again', bigger.get(1) === 41 + 48 && bigger.get(2) === 41 + 96 && bigger.get(4) === 41 + 9 * 24);
  check('...a wrapped cell the page cannot measure (a hidden pane) is one line, never less', heights.createRowHeights()(tall, unit, widthOf, () => 0).get(2) === undefined);

  // the windowing over those heights
  const map = new Map([[1, 50], [3, 71]]);
  const offsets = windowed.rowOffsets(6, (i) => map.get(i) || 29);
  check('windowedRows over rows of their own heights: the offsets add up, and the row at a position is found', J(Array.from(offsets)) === J([0, 29, 79, 108, 179, 208, 237]) && windowed.rowAt(offsets, 30) === 1 && windowed.rowAt(offsets, 78) === 1 && windowed.rowAt(offsets, 79) === 2 && windowed.rowAt(offsets, 178) === 3 && windowed.rowAt(offsets, 9999) === 5);
  check('...the range in view and "bring a row into view" use them', J(windowed.visibleRange(offsets, 80, 60, 0)) === J({ start: 2, end: 4 }) && windowed.scrollTopToReveal(offsets, 3, 0, 100) === 79 && windowed.scrollTopToReveal(offsets, 1, 60, 100) === 29 && windowed.scrollTopToReveal(offsets, 2, 60, 100) === 60);
  // a filtered tab: the heights are of the rows that show
  const shown = [0, 3, 5];
  const filtered = windowed.rowOffsets(shown.length, (i) => map.get(shown[i]) || 29);
  check('...with rows hidden: the heights of the rows that show, in their order', J(Array.from(filtered)) === J([0, 29, 100, 129]));
  // 60,000 cells, a tall row every hundredth: one walk, the offsets of 20,000 rows, a window of a few rows
  const cells = {};
  for (let r = 0; r < 20000; r++) { cells[`A${r + 1}`] = { v: r % 100 === 0 ? `row ${r}\nsecond line` : `row ${r}` }; cells[`B${r + 1}`] = { v: r }; cells[`C${r + 1}`] = { v: 'x' }; }
  const big = { id: 't1', name: 'Big', rows: 20000, cols: 26, cells, widths: {} };
  const values = new Map(Object.keys(cells).map((k) => [k, cells[k].v]));
  let started = Date.now();
  const bigTall = heights.tallCells(big, values);
  const bigHeights = heights.createRowHeights()(bigTall, unit, widthOf, () => { throw new Error('nothing wraps here'); });
  let asked = 0;
  const bigOffsets = windowed.rowOffsets(big.rows, (i) => { asked += 1; return bigHeights.get(i) || unit.row; });
  const took = Date.now() - started;
  const view = windowed.visibleRange(bigOffsets, bigOffsets[12000], 600, 6);
  check('60,000 cells: 200 tall rows found in one walk, the offsets of 20,000 rows, and a window of a few rows around row 12001', bigTall.size === 200 && bigHeights.size === 200 && asked === 20000 && bigOffsets[20000] === 20000 * 29 + 200 * 21 && view.start === 11994 && view.end - view.start < 40 && bigOffsets[12001] - bigOffsets[12000] === 50, J({ tall: bigTall.size, total: bigOffsets[20000], view, took }));
  started = Date.now();
  for (let i = 0; i < 2000; i++) windowed.visibleRange(bigOffsets, i * 290, 600, 6);
  check('...scrolling asks only the offsets (2,000 positions, no height is taken again)', asked === 20000, `${Date.now() - started} ms`);
}

// ---------------------------------------------------------------------------------------------------------------
// 4. CSV, the clipboard's text, XLSX, the chart, the readable text
// ---------------------------------------------------------------------------------------------------------------
{
  const rows = csv.parseCsv('name,note\r\n"alpha","first\r\nsecond\rthird\nfourth"\r\nbeta,x\r\n').rows;
  check('CSV in: a quoted field with line breaks is ONE cell, its line breaks plain "\\n" however the file ends its lines', rows.length === 3 && rows[1][1] === 'first\nsecond\nthird\nfourth' && csv.csvToTab('a,b\n"x\ny",1\n', 'T').cells.A2.v === 'x\ny', J(rows));
  let s = sheetOf([['name', 'note'], ['alpha', 'first\nsecond'], ['beta', '=A2&CHAR(10)&A3']]);
  const out = csv.tabToCsv(s.tabs[0], valuesOf(s));
  check('CSV out: such a cell is one quoted field, and reads back as the same cell', out === 'name,note\r\nalpha,"first\nsecond"\r\nbeta,"alpha\nbeta"\r\n' && csv.parseCsv(out).rows[1][1] === 'first\nsecond', J(out));
  const tsv = ops.rangeToTsv({ r1: 0, c1: 0, r2: 2, c2: 1 }, valuesOf(s));
  const back = csv.parseCsv(tsv, { delimiter: '\t' }).rows;
  check('the clipboard\'s text quotes a cell of several lines, and pasted it is one cell again', tsv === 'name\tnote\nalpha\t"first\nsecond"\nbeta\t"alpha\nbeta"' && J(back) === J([['name', 'note'], ['alpha', 'first\nsecond'], ['beta', 'alpha\nbeta']]) && ops.pasteRows(m.emptySheet(), 0, 0, 0, back).tabs[0].cells.B2.v === 'first\nsecond', J(tsv));
  s = ops.toggleFlag(s, 0, { r1: 0, c1: 0, r2: 0, c2: 0 }, 'w');
  s = ops.setAlignment(s, 0, { r1: 1, c1: 1, r2: 1, c2: 1 }, 'c');
  const parts = xlsx.xlsxParts(s);
  const sheetXml = parts['xl/worksheets/sheet1.xml']; const styles = parts['xl/styles.xml'];
  const xfs = styles.match(/<cellXfs[^>]*>(.*)<\/cellXfs>/)[1].match(/<xf [^>]*?(?:\/>|>.*?<\/xf>)/g);
  const styleOf = (ref) => { const hit = new RegExp(`<c r="${ref}"([^>]*)>`).exec(sheetXml); const s2 = hit && / s="(\d+)"/.exec(hit[1]); return s2 ? xfs[Number(s2[1])] : ''; };
  check('XLSX: the line breaks are in the cell\'s text and in a formula\'s cached value', sheetXml.includes('<t xml:space="preserve">first\nsecond</t>') && sheetXml.includes('<v>alpha\nbeta</v>'), sheetXml.slice(0, 600));
  check('...wrapText is in the style of a cell with Wrap text, of a text with line breaks and of a formula whose result has them - with the cell\'s own alignment kept - and of no other cell', /wrapText="1"/.test(styleOf('A1')) && /horizontal="center"[^>]*wrapText="1"/.test(styleOf('B2')) && /wrapText="1"/.test(styleOf('B3')) && /applyAlignment="1"/.test(styleOf('B3')) && styleOf('A2') === '' && styleOf('B1') === '', J([styleOf('A1'), styleOf('B2'), styleOf('B3'), styleOf('A2')]));
  const cd = chart.chartData(valuesOf(sheetOf([['Cluster\nname', 'Nodes\ncount'], ['alpha\none', '3'], ['beta', '5']])), { r1: 0, c1: 0, r2: 2, c2: 1 });
  check('the chart: a label and a series name with line breaks are one line (a space)', J(cd.labels) === J(['alpha one', 'beta']) && cd.series[0].name === 'Nodes count', J(cd));
  const md = text.sheetToMarkdown(s);
  check('the readable text (Find in Files, the AI context): a line break is a space, the table row stays one line; the PDF asks for <br> and shows the lines', /\| alpha \| first second \|/.test(md) && /\| alpha \| first<br>second \|/.test(text.sheetToMarkdown(s, { lineBreak: '<br>' })) && /first<br>second/.test(text.readableContent({ id: 1, kind: 'sheet', content: m.serializeSheet(s) }, { lineBreak: '<br>' })), md);
}

// ---------------------------------------------------------------------------------------------------------------
// 5. the filter
// ---------------------------------------------------------------------------------------------------------------
{
  const ROWS = [['Title'], ['Cluster', 'Nodes', 'Team'], ['delta', '4', 'Team B'], ['alpha', '12', 'Team A'], ['gamma', '3', 'Team B'], ['beta', '8', ''], ['epsilon', '20', 'team a'], [], ['after', '1', 'Team B']];
  let s = sheetOf(ROWS);
  s = ops.createFilter(s, 0, 1);
  const tab = () => s.tabs[0];
  check('Create filter on a row: the row is the header, over the columns of its block; its data are the filled rows under it, to the first empty row', J(tab().filter) === J({ row: 1, c1: 0, c2: 2 }) && J(filter.filterDataRows(tab())) === J({ r1: 2, r2: 6 }), J([tab().filter, filter.filterDataRows(tab())]));
  check('...from a cell of the row it is the same; on an empty row over data it takes the data\'s columns; where there is nothing it says so', J(ops.createFilter(sheetOf(ROWS), 0, 1, 2).tabs[0].filter) === J({ row: 1, c1: 0, c2: 2 }) && J(ops.createFilter(sheetOf(ROWS), 0, 7).tabs[0].filter) === J({ row: 7, c1: 0, c2: 2 }) && /nothing in it/.test(refused(() => ops.createFilter(sheetOf(ROWS), 0, 40))) && /nothing in it/.test(refused(() => ops.createFilter(m.emptySheet(), 0, 0))));
  check('a filter without criteria hides nothing', filter.shownRows(tab(), valuesOf(s)) === null && filter.hiddenRows(tab(), valuesOf(s)).size === 0 && !filter.filterIsActive(tab().filter));
  const distinct = filter.distinctValues(tab(), valuesOf(s), 2);
  check('the values of a column: what its data cells show, each with its count, sorted, blanks last', J(distinct) === J([{ text: 'Team A', count: 1 }, { text: 'team a', count: 1 }, { text: 'Team B', count: 2 }, { text: '', count: 1 }]) || J(distinct) === J([{ text: 'team a', count: 1 }, { text: 'Team A', count: 1 }, { text: 'Team B', count: 2 }, { text: '', count: 1 }]), J(distinct));
  check('...numbers by value, as the cells show them', J(filter.distinctValues(tab(), valuesOf(s), 1).map((v) => v.text)) === J(['3', '4', '8', '12', '20']));
  s = ops.setFilterColumn(s, 0, 2, { hidden: ['Team B'] });
  const hiddenOf = () => [...filter.hiddenRows(tab(), valuesOf(s))].sort((a, b) => a - b);
  check('values: the rows whose cell shows a hidden value are hidden - only data rows (the title above, the header, the rows after the gap stay)', J(hiddenOf()) === J([2, 4]) && J(filter.shownRows(tab(), valuesOf(s)).slice(0, 8)) === J([0, 1, 3, 5, 6, 7, 8, 9]), J(hiddenOf()));
  s = ops.setFilterColumn(s, 0, 1, { op: 'gt', a: 8 });
  check('a condition on another column: both must hold (AND)', J(hiddenOf()) === J([2, 4, 5]) && J(tab().filter.by) === J({ C: { hidden: ['Team B'] }, B: { op: 'gt', a: 8 } }), J(hiddenOf()));
  s = ops.setFilterColumn(s, 0, 2, null);
  check('a column\'s criterion taken off: the other stays', J(hiddenOf()) === J([2, 4, 5]) && J(tab().filter.by) === J({ B: { op: 'gt', a: 8 } }));
  const pass = (criterion, value, shown = value === null ? '' : String(value)) => filter.passes(criterion, value, shown);
  check('the text conditions: contains, does not contain, is exactly - without regard to case', pass({ op: 'contains', a: 'EAM' }, 'Team A') && !pass({ op: 'contains', a: 'x' }, 'Team A') && pass({ op: 'notContains', a: 'x' }, 'Team A') && !pass({ op: 'notContains', a: 'team' }, 'Team A') && pass({ op: 'equals', a: 'team a' }, 'Team A') && !pass({ op: 'equals', a: 'team' }, 'Team A') && pass({ op: 'contains', a: '2' }, 12, '12'));
  check('is empty / is not empty', pass({ op: 'empty' }, null) && pass({ op: 'empty' }, '') && !pass({ op: 'empty' }, 0, '0') && pass({ op: 'notEmpty' }, 0, '0') && !pass({ op: 'notEmpty' }, null));
  check('the number conditions (=, ≠, >, ≥, <, ≤, between - its ends in either order); text and blanks are no numbers', pass({ op: 'eq', a: 5 }, 5) && !pass({ op: 'eq', a: 5 }, '5') && pass({ op: 'ne', a: 5 }, 6) && pass({ op: 'ne', a: 5 }, 'x') && !pass({ op: 'ne', a: 5 }, 5) && pass({ op: 'gt', a: 5 }, 6) && !pass({ op: 'gt', a: 5 }, 5) && pass({ op: 'ge', a: 5 }, 5) && pass({ op: 'lt', a: 5 }, 4) && !pass({ op: 'lt', a: 5 }, null) && pass({ op: 'le', a: 5 }, 5) && pass({ op: 'between', a: 9, b: 3 }, 3) && pass({ op: 'between', a: 3, b: 9 }, 9) && !pass({ op: 'between', a: 3, b: 9 }, 10));
  check('a hidden value and a condition on one column: both', !pass({ hidden: ['x'], op: 'contains', a: 'x' }, 'x') && !pass({ hidden: ['y'], op: 'contains', a: 'x' }, 'z') && pass({ hidden: ['y'], op: 'contains', a: 'x' }, 'x'));
  // what counts, copies, exports and charts
  const values = valuesOf(s); const hidden = filter.hiddenRows(tab(), values);
  const stats = ops.selectionStats(values, { r1: 2, c1: 1, r2: 6, c2: 1 }, hidden);
  check('the status bar\'s figures, the copy, the CSV and the chart leave the hidden rows out', stats.sum === 32 && stats.count === 2 && ops.selectionStats(values, { r1: 2, c1: 1, r2: 6, c2: 1 }).sum === 47 && ops.rangeToTsv({ r1: 1, c1: 0, r2: 6, c2: 1 }, values, hidden) === 'Cluster\tNodes\nalpha\t12\nepsilon\t20' && csv.tabToCsv(tab(), values, { hidden }).split('\r\n').map((l) => l.split(',')[0]).join() === 'Title,Cluster,alpha,epsilon,,after,' && J(chart.chartData(values, { r1: 1, c1: 0, r2: 6, c2: 1 }, hidden).labels) === J(['alpha', 'epsilon']), J([stats, csv.tabToCsv(tab(), values, { hidden })]));
  const sheetXml = xlsx.xlsxParts(s)['xl/worksheets/sheet1.xml'];
  check('XLSX: the filter is the worksheet\'s autoFilter over its header and data rows, after the sheet\'s data; the rows it hides are hidden rows', /<\/sheetData><autoFilter ref="A2:C7"\/><\/worksheet>$/.test(sheetXml) && /<row r="3" hidden="1">/.test(sheetXml) && /<row r="5" hidden="1">/.test(sheetXml) && /<row r="6" hidden="1">/.test(sheetXml) && !/<row r="4" hidden/.test(sheetXml) && !/<row r="9" hidden/.test(sheetXml), sheetXml.slice(-300));
  check('...a tab without a filter has none', !/autoFilter|hidden/.test(xlsx.xlsxParts(sheetOf(ROWS))['xl/worksheets/sheet1.xml']));
  const written = m.serializeSheet(s);
  check('the filter is saved with the sheet and read back the same; Remove filter takes it off the tab', J(m.parseSheet(written).tabs[0].filter) === J(tab().filter) && m.serializeSheet(m.parseSheet(written)) === written && ops.setFilter(s, 0, null).tabs[0].filter === undefined && !('filter' in JSON.parse(m.serializeSheet(ops.setFilter(s, 0, null))).tabs[0]));
  check('a criterion on a tab without a filter changes nothing; one for a column outside the filter is refused', ops.setFilterColumn(sheetOf(ROWS), 0, 0, { op: 'empty' }).tabs[0].filter === undefined && refused(() => ops.setFilterColumn(s, 0, 9, { op: 'empty' })) !== '');
}

// ---------------------------------------------------------------------------------------------------------------
// 6. sorting
// ---------------------------------------------------------------------------------------------------------------
{
  const sortBy = (sheet, range, column, options) => ops.sortRange(sheet, 0, range, column, options, valuesOf(sheet));
  const mixed = sheetOf([['10'], ['banana'], ['2'], [''], ['Apple'], ['TRUE'], ['cherry'], ['=1/0'], ['äpfel']]);
  const up = sortBy(mixed, { r1: 0, c1: 0, r2: 8, c2: 0 }, 0, {});
  const down = sortBy(mixed, { r1: 0, c1: 0, r2: 8, c2: 0 }, 0, { descending: true });
  check('ascending: numbers by value (2 before 10), then text without regard to case in the language\'s order ("äpfel" beside "Apple", not after "cherry"), TRUE / FALSE, errors - blanks last', J(col(up, 'A', 1, 9)) === J([2, 10, 'äpfel', 'Apple', 'banana', 'cherry', true, '=1/0', null]) || J(col(up, 'A', 1, 9)) === J([2, 10, 'Apple', 'äpfel', 'banana', 'cherry', true, '=1/0', null]), J(col(up, 'A', 1, 9)));
  check('descending: the other way round - and the blanks are last again', J(col(down, 'A', 1, 9).slice(0, 2)) === J(['=1/0', true]) && col(down, 'A', 1, 9)[2] === 'cherry' && J(col(down, 'A', 1, 9).slice(6)) === J([10, 2, null]), J(col(down, 'A', 1, 9)));
  const TABLE = [['Rate', '2'], ['Cluster', 'Nodes', 'Double', 'Share', 'Cost', 'Above'], ['delta', '4', '=B3*2', '=B3/SUM(B3:B6)', '=B3*$B$1', '=B2'], ['alpha', '12', '=B4*2', '=B4/SUM(B3:B6)', '=B4*$B$1', '=B3'], ['gamma', '3', '=B5*2', '=B5/SUM(B3:B6)', '=B5*$B$1', '=B4'], ['beta', '8', '=B6*2', '=B6/SUM(B3:B6)', '=B6*$B$1', '=B5'], ['Total', '=SUM(B3:B6)', '=SUM(C3:C6)']];
  let t = sheetOf(TABLE);
  t = ops.toggleFlag(t, 0, { r1: 3, c1: 0, r2: 3, c2: 0 }, 'b');
  const sorted = sortBy(t, { r1: 2, c1: 0, r2: 5, c2: 5 }, 1, { descending: true });
  check('rows move whole - the cells of every column of the range, with their looks (alpha stays bold)', J(col(sorted, 'A', 3, 6)) === J(['alpha', 'beta', 'delta', 'gamma']) && J(col(sorted, 'B', 3, 6)) === J([12, 8, 4, 3]) && sorted.tabs[0].cells.A3.b === 1 && sorted.tabs[0].cells.A4.b === undefined);
  check('a formula that moved follows its OWN row: =B4*2 in the row that is now row 3 is =B3*2', J(col(sorted, 'C', 3, 6)) === J(['=B3*2', '=B4*2', '=B5*2', '=B6*2']) && at(sorted, 'C3') === 24 && at(sorted, 'C6') === 6);
  check('...and keeps every other reference: the range over the column (=B3/SUM(B3:B6) -> =B5/SUM(B3:B6)), the $ cell, a cell of another row - no #REF!, nothing read from another place', sorted.tabs[0].cells.D5.v === '=B5/SUM(B3:B6)' && Math.abs(at(sorted, 'D5') - 4 / 27) < 1e-9 && sorted.tabs[0].cells.E3.v === '=B3*$B$1' && at(sorted, 'E3') === 24 && sorted.tabs[0].cells.F5.v === '=B2' && !/#REF!/.test(m.serializeSheet(sorted)) && ![...valuesOf(sorted).values()].some((v) => f.isError(v)), J([sorted.tabs[0].cells.D5, sorted.tabs[0].cells.F5]));
  check('...the row of totals under the sorted rows is what it was: =SUM(B3:B6) is 27, =SUM(C3:C6) is 54', sorted.tabs[0].cells.B7.v === '=SUM(B3:B6)' && at(sorted, 'B7') === 27 && at(sorted, 'C7') === 54 && at(t, 'B7') === 27);
  check('moveRowFormula: own-row references follow (a range of the one row too, a $ column kept), the others stay; a $ row stays; another tab stays', f.moveRowFormula('=B4*C4+SUM(B4:D4)+$A4', 3, 1) === '=B2*C2+SUM(B2:D2)+$A2' && f.moveRowFormula('=B$4+B3+SUM(B2:B9)+Other!B4+SUM(B4:B9)', 3, 1) === '=B$4+B3+SUM(B2:B9)+Other!B4+SUM(B4:B9)' && f.moveRowFormula('=B4', 3, 3) === '=B4' && f.moveRowFormula('=B4+', 3, 1) === '=B2+' && f.moveRowFormula('="B4"&B4', 3, 0) === '="B4"&B1');
  // what "Sort by column" takes
  const target = ops.sortTarget(t.tabs[0], valuesOf(t), 1);
  check('Sort by a column, no filter: the block of filled cells around it - without the row of totals at its end', J(target.range) === J({ r1: 0, c1: 0, r2: 5, c2: 5 }) && target.filtered === false, J(target));
  check('...withoutTotalRows: a last row with a formula over two or more rows above it is left out; a row of plain values, or one whose formula reads its own row, is not', J(ops.withoutTotalRows(t.tabs[0], { r1: 1, c1: 0, r2: 6, c2: 5 })) === J({ r1: 1, c1: 0, r2: 5, c2: 5 }) && J(ops.withoutTotalRows(t.tabs[0], { r1: 1, c1: 0, r2: 5, c2: 5 })) === J({ r1: 1, c1: 0, r2: 5, c2: 5 }));
  const plain = sheetOf([['Cluster', 'Nodes'], ['delta', '4'], ['alpha', '12'], ['Total', '=SUM(B2:B3)']]);
  const plainTarget = ops.sortTarget(plain.tabs[0], valuesOf(plain), 0);
  // (there was a guess here - looksLikeHeader: a first row of text over numbers stayed in place, and a "Data has
  // header row" entry to overrule it. Both are gone: what stays is what the person froze, and a filter's header)
  check('...no row is taken for titles by its looks: a first row of text over numbers is sorted with the rest, and there is no guess to ask', plainTarget.header === undefined && ops.looksLikeHeader === undefined && J(plainTarget.range) === J({ r1: 0, c1: 0, r2: 2, c2: 1 }) && J(col(sortBy(plain, plainTarget.range, 0, {}), 'A', 1, 4)) === J(['alpha', 'Cluster', 'delta', 'Total']));
  const frozenPlain = ops.setFrozen(plain, 0, 'row', 0);
  const frozenTarget = ops.sortTarget(frozenPlain.tabs[0], valuesOf(frozenPlain), 0);
  check('...a FROZEN row never moves: with row 1 frozen the sort is of the rows after it (the totals still left out)', J(frozenTarget.range) === J({ r1: 1, c1: 0, r2: 2, c2: 1 }) && J(col(sortBy(frozenPlain, frozenTarget.range, 0, {}), 'A', 1, 4)) === J(['Cluster', 'alpha', 'delta', 'Total']) && at(sortBy(frozenPlain, frozenTarget.range, 0, {}), 'B4') === 16);
  check('...a frozen row inside the data: the rows after it are sorted, the rows before it stay with it', (() => { const x = ops.setFrozen(sheetOf([['zeta'], ['Name'], ['delta'], ['alpha'], ['beta']]), 0, 'row', 1); const target = ops.sortTarget(x.tabs[0], valuesOf(x), 0); return J(target.range) === J({ r1: 2, c1: 0, r2: 4, c2: 0 }) && J(col(sortBy(x, target.range, 0, {}), 'A', 1, 5)) === J(['zeta', 'Name', 'alpha', 'beta', 'delta']); })());
  check('...a frozen row as the last row of the data (under it): the rows before it are sorted; one outside the data changes nothing; with one row left there is nothing to sort', (() => { const rows = [['delta'], ['alpha'], ['beta'], ['Notes']]; const last = ops.setFrozen(sheetOf(rows), 0, 'row', 3); const far = ops.setFrozen(sheetOf(rows), 0, 'row', 8); const tight = ops.setFrozen(sheetOf([['Name'], ['x']]), 0, 'row', 0); return J(ops.sortTarget(last.tabs[0], valuesOf(last), 0).range) === J({ r1: 0, c1: 0, r2: 2, c2: 0 }) && J(ops.sortTarget(far.tabs[0], valuesOf(far), 0).range) === J({ r1: 0, c1: 0, r2: 3, c2: 0 }) && ops.sortTarget(tight.tabs[0], valuesOf(tight), 0) === null; })());
  check('...a column with nothing in it, or one filled cell: nothing to sort', ops.sortTarget(plain.tabs[0], valuesOf(plain), 9) === null && ops.sortTarget(sheetOf([['only']]).tabs[0], new Map(), 0) === null);
  let filtered = ops.createFilter(t, 0, 1);
  filtered = ops.setFilterColumn(filtered, 0, 1, { op: 'gt', a: 3 });
  const viaFilter = ops.sortTarget(filtered.tabs[0], valuesOf(filtered), 0);
  check('Sort by a column of a filter: the filter\'s data rows (all of them, hidden or not), its header out of it, the totals left out', J(viaFilter.range) === J({ r1: 2, c1: 0, r2: 5, c2: 5 }) && viaFilter.filtered === true && J(col(sortBy(filtered, viaFilter.range, 0, {}), 'A', 2, 7)) === J(['Cluster', 'alpha', 'beta', 'delta', 'gamma', 'Total']), J(viaFilter));
  check('...a column outside the filter is sorted as without one', ops.sortTarget(filtered.tabs[0], valuesOf(filtered), 9) === null);
  check('every sheet these make is a valid sheet', [sorted, filtered, up, down].every((x) => { try { m.validateSheet(JSON.parse(J(x))); return true; } catch { return false; } }));
}

console.log(`\n${failed === 0 ? 'ALL PASSED' : `${failed} FAILED`}`);
process.exit(failed ? 1 : 0);
