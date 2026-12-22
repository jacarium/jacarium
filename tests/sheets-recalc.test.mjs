/**
 * Sheets: incremental recalculation (src/utils/sheets/recalc.js) and changes made in place (ops.js record).
 *
 *  1. the dependency graph: after ANY change of some cells, what createCalc(...).update(next, changes) shows is
 *     what a full recalculation of `next` shows - on thousands of random edits (numbers, texts, formulas with
 *     cell references, ranges, whole columns, references to another tab, cycles, deletions), and only the
 *     formulas the change reaches are evaluated;
 *  2. cycles appear and go away; a formula that reads a cycle is #CIRC!, and stops being when the cycle is broken;
 *  3. rows inserted and deleted (formulas rewritten), a tab renamed or deleted, merges: recalculated in full,
 *     and right;
 *  4. a change IN PLACE (a large sheet): the same sheet as the copying change gives, for every operation; undo
 *     (applyPatches) puts back exactly what was there, redo what was done; a change that fails leaves nothing;
 *  5. what is known of a tab's cells without walking them (count, extent, tall cells) stays true through it;
 *  6. a range is summed in reading order whatever the order the cells were written in; whole columns over
 *     100,000 rows; one edit among 200,000 cells evaluates the few formulas that read it;
 *  7. a large sheet (large.js): what opens behind the notice, the text written in steps, the undo that is kept,
 *     the text the page asks for before it saves.
 *
 * Run with: node tests/sheets-recalc.test.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail !== '' ? ' | ' + String(detail).slice(0, 600) : ''}`); if (!ok) failed++; };
const load = (name) => import(path.join(REPO, 'src/utils/sheets', name));
const m = await load('model.js');
const ops = await load('ops.js');
const f = await load('formula.js');
const { createCalc, computeSheet, TabValues } = await load('recalc.js');

// a random generator with a seed (the same run every time)
let seed = 20261222;
const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
const pick = (list) => list[Math.floor(rnd() * list.length)];
const int = (n) => Math.floor(rnd() * n);

const show = (v) => (v === undefined ? '' : v && typeof v === 'object' ? `!${v.code || v.message || String(v)}` : typeof v === 'number' ? `n${Math.round(v * 1e6) / 1e6}` : `${typeof v}:${v}`);
/** Where what a calculation shows differs from a full recalculation of the same sheet ('' when nowhere). */
function differs(calc, sheet) {
  const full = computeSheet(sheet).values;
  for (let t = 0; t < sheet.tabs.length; t++) {
    const keys = new Set([...Object.keys(sheet.tabs[t].cells), ...full[t].keys()]);
    for (const key of keys) if (show(calc.values[t].get(key)) !== show(full[t].get(key))) return `${sheet.tabs[t].name}!${key}: ${show(calc.values[t].get(key))} but a full recalculation gives ${show(full[t].get(key))} (the cell: ${JSON.stringify(sheet.tabs[t].cells[key])})`;
    if ([...calc.values[t]].length !== full[t].size) return `${sheet.tabs[t].name}: ${[...calc.values[t]].length} values, a full recalculation has ${full[t].size}`;
  }
  return '';
}
const twoTabs = () => { let s = m.emptySheet(); s = ops.addTab(s); s = ops.renameTab(s, 0, 'Data'); s = ops.renameTab(s, 1, 'Q1 Sales'); return s; };
const ROWS = 14; const COLS = 6;
const cellName = () => `${m.colName(int(COLS))}${1 + int(ROWS)}`;
const other = (t) => (t === 0 ? "'Q1 Sales'!" : 'Data!');
function randomInput(t) {
  const kind = int(20);
  if (kind < 6) return String(int(100) - 20);
  if (kind < 7) return pick(['north', 'south', 'TRUE', '']);
  if (kind < 8) return '';
  if (kind < 11) return `=${cellName()}+${cellName()}*2`;
  if (kind < 13) { const a = cellName(); const b = cellName(); return `=SUM(${a}:${b})`; }
  if (kind < 14) return `=SUM(${m.colName(int(COLS))}:${m.colName(int(COLS))})`;
  if (kind < 15) return `=${other(t)}${cellName()}+1`;
  if (kind < 16) return `=SUM(${other(t)}${cellName()}:${cellName()})`;
  if (kind < 17) return `=IF(${cellName()}>10,${cellName()},${cellName()})`;
  if (kind < 18) return `=AVERAGE(${cellName()}:${cellName()})+COUNT(${m.colName(int(COLS))}:${m.colName(int(COLS))})`;
  if (kind < 19) return `=MAX(${cellName()},${other(t)}${cellName()})`;
  return `=${cellName()}&"x"`;
}

// --- 1. random edits --------------------------------------------------------------------------------------------
// (three times: as a small sheet is walked - cell by cell; as a tab of many cells is - by its columns' kept
// values; and as a sparse range is - by the tab's cells, sorted)
for (const [how, options] of [['cell by cell', undefined], ['by the columns\' kept values', { coordinateWalk: 0, columnFrom: 0 }], ['by the tab\'s cells', { coordinateWalk: 0, columnFrom: Infinity }]]) {
  let sheet = twoTabs();
  const calc = createCalc(sheet, null, options);
  let bad = ''; let steps = 0; let evaluated = 0; let formulasThen = 0;
  for (; steps < 3000 && !bad; steps++) {
    const t = int(2);
    const before = calc.stats.evaluated;
    let done;
    if (int(12) === 0) {
      // several cells at once (a paste, a fill)
      const row = int(ROWS - 3); const col = int(COLS - 2);
      done = ops.record(sheet, (s) => ops.pasteRows(s, t, row, col, [[randomInput(t), randomInput(t)], [randomInput(t), randomInput(t)]]));
    } else if (int(15) === 0) {
      done = ops.record(sheet, (s) => ops.clearRange(s, t, { r1: int(ROWS), c1: int(COLS), r2: ROWS - 1, c2: COLS - 1 }));
    } else {
      const row = int(ROWS); const col = int(COLS); const input = randomInput(t);
      done = ops.record(sheet, (s) => ops.setCellInput(s, t, row, col, input));
    }
    sheet = done.next;
    calc.update(sheet, done.changes);
    evaluated += calc.stats.evaluated - before;
    formulasThen += Object.values(sheet.tabs[0].cells).concat(Object.values(sheet.tabs[1].cells)).filter(m.isFormulaCell).length;
    bad = differs(calc, sheet);
  }
  check(`3,000 random edits of two tabs (values, formulas with references, ranges, whole columns, the other tab, cycles; pastes and deletions), ranges walked ${how}: after each, the cells show what a full recalculation shows`, bad === '' && steps === 3000, `after ${steps} edits - ${bad}`);
  if (options) continue;
  check('...with no rebuild of the graph on the way, and fewer formulas evaluated than a full recalculation each time would', calc.stats.rebuilt === 1 && evaluated < formulasThen, `${calc.stats.rebuilt} builds; ${evaluated} evaluated, ${formulasThen} with full recalculations`);
  check('the changes a recorded edit reports are the cells it put - for every tab, and none for an edit that changes nothing', (() => {
    const one = ops.record(sheet, (s) => ops.setCellInput(s, 1, 2, 2, '77'));
    const none = ops.record(sheet, (s) => s);
    return one.changes.length === 1 && one.changes[0].tab === 1 && [...one.changes[0].keys].join() === 'C3' && one.patches === null && none.changes.length === 0;
  })());
}

// --- a cell reference as the argument of a function: a range of one cell, and a reader of that cell ---------------
{
  let sheet = m.emptySheet();
  const calc = createCalc(sheet);
  const put = (key, input, tab = 0) => { const at = m.parseKey(key); const done = ops.record(sheet, (s) => ops.setCellInput(s, tab, at.row, at.col, input)); sheet = done.next; calc.update(sheet, done.changes); };
  const at = (key) => show(calc.values[0].get(key));
  { const done = ops.record(sheet, (s) => ops.addTab(s)); sheet = done.next; calc.update(sheet, done.changes); }
  put('B2', '1'); put('C2', '2'); put('D2', 'abc'); put('D2', 'xyz', 1);
  put('F2', '=AVERAGE(B2:C2, D2)'); put('G2', '=SUM(B2:C2, D2)'); put('H2', '=COUNTA(D2)'); put('I2', '=SUM(B2:C2, Sheet2!D2)'); put('J2', '=COUNTIF(D2, ">2")');
  check('a text in a cell referenced on its own is skipped: =AVERAGE(B2:C2, D2) is 1.5, =SUM(B2:C2, D2) 3 - on this tab and on another', at('F2') === 'n1.5' && at('G2') === 'n3' && at('H2') === 'n1' && at('I2') === 'n3' && at('J2') === 'n0' && differs(calc, sheet) === '', ['F2', 'G2', 'H2', 'I2', 'J2'].map(at).join(' '));
  put('D2', '6'); put('D2', '4', 1);
  check('...a number typed there reaches the formulas that read the cell: 3, 9, and 7 across the tabs', at('F2') === 'n3' && at('G2') === 'n9' && at('H2') === 'n1' && at('I2') === 'n7' && at('J2') === 'n1' && differs(calc, sheet) === '', ['F2', 'G2', 'H2', 'I2', 'J2'].map(at).join(' '));
  put('D2', ''); put('D2', '=1/0', 1);
  check('...the cell cleared: 1.5, 3, COUNTA 0; an error in the cell of the other tab is the formula\'s', at('F2') === 'n1.5' && at('G2') === 'n3' && at('H2') === 'n0' && at('I2') === '!#DIV/0!' && at('J2') === 'n0' && differs(calc, sheet) === '', ['F2', 'G2', 'H2', 'I2', 'J2'].map(at).join(' '));
  put('D2', '=SUM(F2, 1)');
  check('...and a formula there that reads its reader is a cycle', at('D2') === '!#CIRC!' && at('F2') === '!#CIRC!' && differs(calc, sheet) === '', ['D2', 'F2'].map(at).join(' '));
}

// --- 2. cycles ----------------------------------------------------------------------------------------------------
{
  let sheet = m.emptySheet();
  const calc = createCalc(sheet);
  const put = (key, input) => { const at = m.parseKey(key); const done = ops.record(sheet, (s) => ops.setCellInput(s, 0, at.row, at.col, input)); sheet = done.next; calc.update(sheet, done.changes); };
  const at = (key) => show(calc.values[0].get(key));
  put('A1', '1'); put('B1', '=A1+1'); put('C1', '=B1+1'); put('D1', '=SUM(A1:C1)'); put('E1', '=D1*2');
  check('a chain: every formula has its value', at('B1') === 'n2' && at('C1') === 'n3' && at('D1') === 'n6' && at('E1') === 'n12');
  put('A1', '=C1');
  check('a cycle made by one edit: the cells on it are #CIRC!, and so are those that read it, through a range too', ['A1', 'B1', 'C1', 'D1', 'E1'].every((k) => at(k) === '!#CIRC!') && differs(calc, sheet) === '', ['A1', 'B1', 'C1', 'D1', 'E1'].map(at).join(' '));
  put('F1', '=5'); put('G1', '=F1+E1');
  check('a formula written while the cycle is there: #CIRC! when it reads it, a value when it does not', at('F1') === 'n5' && at('G1') === '!#CIRC!');
  put('A1', '10');
  check('the cycle broken: everything has a value again', at('B1') === 'n11' && at('C1') === 'n12' && at('D1') === 'n33' && at('E1') === 'n66' && at('G1') === 'n71' && differs(calc, sheet) === '', ['B1', 'C1', 'D1', 'E1', 'G1'].map(at).join(' '));
  put('H1', '=H1');
  check('a formula that reads itself is a cycle of one, and stops being one when it is retyped', at('H1') === '!#CIRC!' && (put('H1', '=A1'), at('H1') === 'n10'));
  put('A2', '=SUM(A:A)');
  check('a whole column that holds its own formula is a cycle', at('A2') === '!#CIRC!' && differs(calc, sheet) === '');
  put('A2', ''); put('B2', '=SUM(A:A)'); put('A500', '5');
  check('a whole column sums a cell typed far below, and the cell\'s deletion takes it out again', at('B2') === 'n15' && (put('A500', ''), at('B2') === 'n10'));
}

// --- 3. what is recalculated in full -----------------------------------------------------------------------------
{
  let sheet = twoTabs();
  const calc = createCalc(sheet);
  const run = (change) => { const done = ops.record(sheet, change); sheet = done.next; calc.update(sheet, done.changes); return done; };
  const at = (t, key) => show(calc.values[t].get(key));
  [['1', '=A1*2'], ['2', '=A2*2'], ['3', '=A3*2'], ['=SUM(A1:A3)', '=SUM(B1:B3)']].forEach((fields, r) => fields.forEach((input, c) => run((s) => ops.setCellInput(s, 0, r, c, input))));
  run((s) => ops.setCellInput(s, 1, 0, 0, '=Data!A4+Data!B4'));
  check('before: the sums, and the other tab that reads them', at(0, 'A4') === 'n6' && at(0, 'B4') === 'n12' && at(1, 'A1') === 'n18');
  const inserted = run((s) => ops.insertLines(s, 0, 'row', 1, 2));
  check('rows inserted: the formulas are rewritten (the sums move down and cover the new rows; the other tab follows), everything is recalculated', inserted.changes === null && sheet.tabs[0].cells.A6.v === '=SUM(A1:A5)' && sheet.tabs[1].cells.A1.v === '=Data!A6+Data!B6' && at(0, 'A6') === 'n6' && at(1, 'A1') === 'n18' && differs(calc, sheet) === '', `${sheet.tabs[0].cells.A6 && sheet.tabs[0].cells.A6.v} ${sheet.tabs[1].cells.A1.v} ${at(1, 'A1')}`);
  run((s) => ops.setCellInput(s, 0, 1, 0, '10'));
  check('a value typed into an inserted row is in the sum (the graph was built again for the rewritten formulas)', at(0, 'A6') === 'n16' && at(1, 'A1') === 'n28' && differs(calc, sheet) === '');
  run((s) => ops.deleteLines(s, 0, 'row', 0, 1));
  check('a row deleted: the sums shrink and lose what was in it', differs(calc, sheet) === '' && sheet.tabs[0].cells.A5.v === '=SUM(A1:A4)' && at(0, 'A5') === 'n15' && at(1, 'A1') === 'n25', `${at(0, 'A5')} ${at(1, 'A1')}`);
  run((s) => ops.renameTab(s, 0, 'Numbers'));
  check('a tab renamed: the formulas that name it are rewritten and still read it', /Numbers!/.test(sheet.tabs[1].cells.A1.v) && differs(calc, sheet) === '' && typeof calc.values[1].get('A1') === 'number');
  run((s) => ops.mergeRange(s, 0, { r1: 6, c1: 0, r2: 7, c2: 1 }));
  run((s) => ops.setCellInput(s, 0, 6, 0, '=A1+100'));
  check('a merged cell with a formula is a cell like any other', differs(calc, sheet) === '' && typeof calc.values[0].get('A7') === 'number');
  run((s) => ops.deleteTab(s, 0));
  check('a tab deleted: what read it is an error, nothing is left of its graph', sheet.tabs.length === 1 && differs(calc, sheet) === '' && typeof calc.values[0].get('A1') === 'object');
  const built = calc.stats.rebuilt;
  calc.update(sheet, null);
  check('update(sheet, null) builds everything again', calc.stats.rebuilt === built + 1 && differs(calc, sheet) === '');
}

// --- 4. in place ---------------------------------------------------------------------------------------------------
{
  // (the cells in the order of their addresses: a cell deleted and put back by an undo is the last of its object,
  // where it was the third - the same sheet, its text in another order)
  const snapshot = (sheet) => m.serializeSheet({ ...sheet, tabs: sheet.tabs.map((tab) => ({ ...tab, cells: Object.fromEntries(Object.keys(tab.cells).sort().map((key) => [key, tab.cells[key]])) })) });
  let copied = twoTabs();
  let placed = m.parseSheet(snapshot(copied));
  placed.tabs.forEach((tab) => m.registerCells(tab));
  const calc = createCalc(placed, null, { coordinateWalk: 0, columnFrom: 0 });   // (ranges by the columns' kept values, as in a large sheet)
  const history = [];
  let bad = ''; let steps = 0;
  const OPS = [
    (t) => { const row = int(ROWS); const col = int(COLS); const input = randomInput(t); return (s) => ops.setCellInput(s, t, row, col, input); },
    (t) => { const row = int(ROWS - 2); const col = int(COLS - 2); const rows = [[randomInput(t), randomInput(t)], [randomInput(t)]]; return (s) => ops.pasteRows(s, t, row, col, rows); },
    (t) => { const range = { r1: int(ROWS), c1: int(COLS), r2: ROWS - 1, c2: COLS - 1 }; return (s) => ops.clearRange(s, t, range); },
    (t) => { const range = { r1: int(ROWS), c1: int(COLS), r2: ROWS - 1, c2: COLS - 1 }; return (s) => ops.toggleFlag(s, t, range, 'b'); },
    (t) => { const col = int(COLS); const descending = int(2) === 1; return (s) => ops.sortRange(s, t, { r1: 0, c1: 0, r2: ROWS - 1, c2: COLS - 1 }, col, { descending }, computeSheet(s).values[t]); },
    (t) => { const source = { r1: 0, c1: int(COLS), r2: 1, c2: COLS - 1 }; const target = { ...source, r2: 2 + int(6) }; return (s) => ops.fillRange(s, t, source, target); },
    (t) => { const from = { r1: int(4), c1: int(3), r2: 5, c2: 4 }; const row = int(ROWS - 6); const col = int(COLS - 3); return (s) => ops.pasteCells(s, t, row, col, ops.copyCells(s.tabs[t], from)); },
    (t) => { const range = { r1: int(ROWS - 2), c1: int(COLS - 2), r2: ROWS - 1, c2: COLS - 1 }; return (s) => ops.setBorders(s, t, range, 'all'); },
  ];
  for (; steps < 1500 && !bad; steps++) {
    const t = int(2);
    const change = pick(OPS)(t);
    let next;
    try { next = change(copied); } catch { next = null; }
    const textBefore = snapshot(placed);
    let done = null;
    try { done = ops.record(placed, change, { inPlace: true }); } catch { done = null; }
    if ((next === null) !== (done === null)) { bad = 'one of the two refused the change, the other did not'; break; }
    if (next === null) { if (snapshot(placed) !== textBefore) bad = 'a change that failed left something behind'; continue; }
    history.push({ sheet: placed, patches: done.patches, text: textBefore });
    copied = next; placed = done.next;
    calc.update(placed, done.changes);
    if (snapshot(copied) !== snapshot(placed)) bad = 'the sheet changed in place is not the sheet the copying change gives';
    else bad = differs(calc, placed);
  }
  check('1,500 random operations (typing, paste, delete, bold, sort, fill, copy and paste of cells, borders) on a sheet changed in place: the same sheet as the copying operations give, and the same values as a full recalculation', bad === '' && steps === 1500, `after ${steps} - ${bad}`);
  // undo all of it, step by step, then redo
  let undone = ''; const future = [];
  const after = snapshot(placed);
  while (history.length && !undone) {
    const step = history.pop();
    const redo = ops.applyPatches(step.patches);
    future.push({ sheet: placed, patches: redo, text: snapshot({ ...placed }) });
    placed = step.sheet;
    const keys = (step.patches || []).map((patch) => ({ tab: placed.tabs.findIndex((tab) => tab.cells === patch.cells), keys: [...patch.olds.keys()] }));
    calc.update(placed, keys.some((k) => k.tab < 0) ? null : keys);
    if (snapshot(placed) !== step.text) undone = `undo ${history.length}: not the sheet that was there`;
    else if (history.length % 50 === 0) undone = differs(calc, placed);
  }
  check('every one of them undone by its patches: each step back is exactly the sheet that was there, and the values follow', undone === '' && Object.keys(placed.tabs[0].cells).length + Object.keys(placed.tabs[1].cells).length === 0, undone);
  let redone = '';
  while (future.length && !redone) {
    const step = future.pop();
    ops.applyPatches(step.patches);
    placed = step.sheet;
    if (!future.length && snapshot(placed) !== after) redone = 'redo did not end at the sheet that was there';
  }
  calc.update(placed, null);
  check('and done again: the sheet as it was after the last operation', redone === '' && differs(calc, placed) === '', redone);
  // a change that fails half way
  const text = snapshot(placed);
  let threw = false;
  try { ops.record(placed, (s) => { const one = ops.setCellInput(s, 0, 0, 0, 'half'); ops.setCellInput(one, 0, 1, 0, 'x'.repeat(m.SHEET_LIMITS.maxText + 1)); return one; }, { inPlace: true }); } catch { threw = true; }
  check('a change that fails after it has put a cell in place leaves the sheet as it was', threw && snapshot(placed) === text);
  check('outside record() nothing is changed in place: an operation answers a new sheet and leaves its argument alone', (() => { const before = snapshot(placed); const next = ops.setCellInput(placed, 0, 0, 0, 'copy'); return next !== placed && next.tabs[0].cells !== placed.tabs[0].cells && snapshot(placed) === before; })());
}

// --- 5. what is known without a walk ---------------------------------------------------------------------------------
{
  let sheet = m.emptySheet();
  sheet = ops.pasteRows(sheet, 0, 0, 0, [['a', 'b'], ['c', 'line\nbreak']]);
  const meta = m.registerCells(sheet.tabs[0]);
  check('registered: the count, the extent and the cells taller than a line are known', meta.count === 4 && meta.rows === 2 && meta.cols === 2 && [...meta.tall].join() === 'B2' && m.usedCells(sheet.tabs[0]) === 4 && m.usedExtent(sheet.tabs[0]).rows === 2);
  let done = ops.record(sheet, (s) => ops.setCellInput(s, 0, 9, 3, 'far'), { inPlace: true }); sheet = done.next;
  done = ops.record(sheet, (s) => ops.clearRange(s, 0, { r1: 1, c1: 1, r2: 1, c2: 1 }), { inPlace: true }); sheet = done.next;
  const now = m.cellsMetaOf(sheet.tabs[0].cells);
  check('changed in place: a cell more, a cell less, the extent grown, the tall cell gone', now === meta && now.count === 4 && now.rows === 10 && now.cols === 4 && now.tall.size === 0, JSON.stringify({ count: now.count, rows: now.rows, cols: now.cols, tall: [...now.tall] }));
  ops.applyPatches(done.patches);
  check('undone: the tall cell is known again', now.count === 5 && now.tall.has('B2'));
  check('a tab that is not registered is walked as ever', m.cellsMetaOf(m.emptySheet().tabs[0].cells) === undefined && m.usedCells(ops.setCellInput(m.emptySheet(), 0, 0, 0, '1').tabs[0]) === 1);
  check('the count a tab is registered with can be given (whoever read the sheet knows it)', (() => { const s = m.emptySheet(); s.tabs[0].cells = { A1: { v: 1 } }; return m.registerCells(s.tabs[0], { count: 1, rows: 1, cols: 1, tall: [] }).count === 1; })());
}

// --- 6. order and size -------------------------------------------------------------------------------------------
{
  // the same cells written in two orders: the same sum, to the last digit
  const N = 6000;
  const numbers = Array.from({ length: N }, () => (rnd() - 0.5) * 10 ** int(12));
  const build = (order) => { const cells = {}; for (const i of order) cells[`A${i + 1}`] = { v: numbers[i] }; cells.B1 = { v: '=SUM(A:A)' }; cells.B2 = { v: `=SUM(A1:A${N})` }; return m.validateSheet({ format: 'jacarium-sheet', version: 1, tabs: [{ name: 'S', rows: N, cols: 2, cells }] }); };
  const forward = computeSheet(build(numbers.map((_, i) => i))).values[0];
  const shuffled = numbers.map((_, i) => i).sort(() => rnd() - 0.5);
  const mixed = computeSheet(build(shuffled)).values[0];
  check('a range is summed in reading order: the same cells written in another order give the same sum, to the last digit (a whole column and a range)', Object.is(forward.get('B1'), mixed.get('B1')) && Object.is(forward.get('B2'), mixed.get('B2')) && Object.is(forward.get('B1'), numbers.reduce((a, b) => a + b, 0)), `${forward.get('B1')} / ${mixed.get('B1')}`);

  // 100,000 rows of two columns, a formula per row and totals
  const ROWS_BIG = 100000;
  const cells = {};
  for (let r = 1; r <= ROWS_BIG; r++) { cells[`A${r}`] = { v: r }; cells[`B${r}`] = { v: r % 7 }; }
  for (let r = 1; r <= 1000; r++) cells[`C${r}`] = { v: `=A${r}+B${r}` };
  cells.D1 = { v: '=SUM(A:A)' }; cells.D2 = { v: '=SUM(C:C)' }; cells.D3 = { v: '=D1+D2' }; cells.D4 = { v: '=COUNT(A:B)' };
  let sheet = { format: 'jacarium-sheet', version: 1, active: 0, tabs: [{ id: 't1', name: 'Big', rows: ROWS_BIG, cols: 4, cells, widths: {} }] };
  m.registerCells(sheet.tabs[0]);
  let started = Date.now();
  const calc = createCalc(sheet);
  const buildMs = Date.now() - started;
  const sumA = ROWS_BIG * (ROWS_BIG + 1) / 2;
  check('200,000 cells and 1,004 formulas: whole columns are summed', calc.values[0].get('D1') === sumA && calc.values[0].get('D4') === 2 * ROWS_BIG && typeof calc.values[0].get('D2') === 'number', `${calc.values[0].get('D1')} in ${buildMs} ms`);
  const before = calc.stats.evaluated;
  started = Date.now();
  let done = ops.record(sheet, (s) => ops.setCellInput(s, 0, 499, 0, '1000500'), { inPlace: true });
  sheet = done.next; calc.update(sheet, done.changes);
  const editMs = Date.now() - started;
  check('one value typed into it: the five formulas that read the cell are evaluated - C500, the two sums, the sum of sums and the count - not the 1,004', calc.stats.evaluated - before === 5 && calc.values[0].get('D1') === sumA + 1000000 && calc.values[0].get('C500') === 1000500 + (500 % 7) && calc.values[0].get('D3') === calc.values[0].get('D1') + calc.values[0].get('D2'), `${calc.stats.evaluated - before} evaluated in ${editMs} ms`);
  const again = calc.stats.evaluated;
  done = ops.record(sheet, (s) => ops.setCellInput(s, 0, 90000, 1, '3'), { inPlace: true });
  sheet = done.next; calc.update(sheet, done.changes);
  check('a value typed where only COUNT reads: one formula evaluated', calc.stats.evaluated - again === 1 && calc.values[0].get('D4') === 2 * ROWS_BIG);
  check('nothing was copied: the tab\'s cells are the object they were, and the patch holds the one cell that was there', sheet.tabs[0].cells === cells && done.patches.length === 1 && done.patches[0].olds.size === 1 && done.patches[0].olds.get('B90001').v === 90001 % 7);
  check('the values are a view of the tab (not a second copy of its cells): asked by address, walked, counted', calc.values[0] instanceof TabValues && calc.values[0].get('A7') === 7 && calc.values[0].has('A7') && !calc.values[0].has('Z9') && calc.values[0].size === 2 * ROWS_BIG + 1004);
  check('every update answers new views (a component sees that something changed)', (() => { const v = calc.values[0]; calc.update(sheet, []); return calc.values[0] !== v; })());
  check('computeSheet (formula.js) is the same calculation, as plain Maps', f.computeSheet === computeSheet && computeSheet(sheet).values[0] instanceof Map && computeSheet(sheet).values[0].get('D1') === sumA + 1000000);
}

// --- 7. a large sheet: how it opens, its text in steps, its undo, the text the page asks for ------------------------
{
  const large = await load('large.js');
  const tuned = { backgroundThread: true, backgroundFromChars: 2000000, largeDocumentLines: 500000, largeDocumentChars: 20000000 };
  const textOf = (rows, pad = 0) => `{"format":"jacarium-sheet","version":1,"active":0,"tabs":[{"id":"t1","name":"A","rows":${rows},"cols":26,"cells":{"A1":{"v":"${'x'.repeat(pad)}"}}}]}\n`;
  const small = large.openingPlan(textOf(100), tuned);
  const long = large.openingPlan(textOf(100, 2000000), tuned);
  const tall = large.openingPlan(textOf(600000, 5000000), tuned);
  const heavy = large.openingPlan(textOf(100, 20000000), tuned);
  check('opening: a short sheet opens at once; a text of "Use a background thread from" characters opens behind the notice; so does one of "Large document mode starts at" rows, or characters - Large document mode', !small.deferred && !small.huge && long.deferred && !long.huge && tall.deferred && tall.huge && tall.rows === 600000 && heavy.deferred && heavy.huge, JSON.stringify({ small, long: { ...long }, tall, heavy: { ...heavy } }));
  check('opening: the thresholds are the settings\' (lines/rows, characters), and the background thread is used only where it is on', large.openingPlan(textOf(300000, 3000000), { ...tuned, largeDocumentLines: 200000 }).huge === true && large.openingPlan(textOf(100, 2000000), { ...tuned, backgroundThread: false }).background === false && large.openingPlan(textOf(100, 2000000), { ...tuned, backgroundFromChars: 5000000 }).deferred === false);
  check('Large document mode for a sheet is by its rows, or by the length of its text', large.isHuge(500000, 0, tuned) && large.isHuge(10, 20000000, tuned) && !large.isHuge(499999, 19999999, tuned));

  // the text in steps is the text serializeSheet gives
  let sheet = twoTabs();
  for (let i = 0; i < 400; i++) { const t = int(2); sheet = ops.setCellInput(sheet, t, int(60), int(8), randomInput(t)); }
  sheet = ops.toggleFlag(sheet, 0, { r1: 0, c1: 0, r2: 5, c2: 3 }, 'b');
  sheet = ops.setColumnWidth(sheet, 0, 'B', 180);
  sheet = ops.setCellInput(sheet, 1, 3, 3, 'two\nlines "quoted" \\ back');
  sheet = ops.mergeRange(sheet, 1, { r1: 70, c1: 0, r2: 71, c2: 1 });
  sheet = ops.setFrozen(sheet, 0, 'row', 0);
  sheet = ops.setLinesHidden(sheet, 0, 'row', 4, 5, true);
  sheet = ops.createFilter(sheet, 1, 0);
  const whole = m.serializeSheet({ ...sheet, active: 1 });
  let yields = 0; let stepped;
  const steps = large.serializeSteps({ ...sheet, active: 1 }, 50);
  for (;;) { const part = steps.next(); if (part.done) { stepped = part.value; break; } yields += 1; }
  check('the text written in steps is, character for character, the text serializeSheet writes (looks, widths, a filter, hidden rows, merges, a frozen row, quotes and line breaks)', stepped === whole && yields > 3 && large.serializeNow({ ...sheet, active: 1 }) === whole && m.readSheet(stepped).sheet !== null, `${yields} steps; ${stepped.length} / ${whole.length}`);

  // survey: small sheets are left alone
  check('a small sheet is not made large: nothing is registered, no hints', large.survey(sheet) === null && !large.isLargeSheet(sheet) && large.LARGE_CELLS === 50000);
  const big = m.parseSheet(m.serializeSheet(sheet));
  const hints = large.survey(big, { force: true });
  check('a large sheet: its tabs are registered, and the hints name its formulas and count its cells', large.isLargeSheet(big) && hints.length === 2 && hints[0].count === Object.keys(big.tabs[0].cells).length && hints[0].formulas.every((key) => m.isFormulaCell(big.tabs[0].cells[key])) && hints[0].formulas.length === Object.values(big.tabs[0].cells).filter(m.isFormulaCell).length && m.cellsMetaOf(big.tabs[1].cells).tall.has('D4'));
  check('the calculation built from the hints is the calculation built by walking the cells', differs(createCalc(big, hints), big) === '');
  const known = big.tabs.map((tab) => ({ formulas: Object.keys(tab.cells).filter((key) => m.isFormulaCell(tab.cells[key])), count: Object.keys(tab.cells).length, rows: m.usedExtent(tab).rows, cols: m.usedExtent(tab).cols, tall: [] }));
  const other = m.parseSheet(m.serializeSheet(sheet));
  check('what the background thread counted is taken as it is (no second walk)', large.survey(other, { known, force: true }) !== null && m.cellsMetaOf(other.tabs[0].cells).count === known[0].count);
  check('undo: a small sheet keeps 100 steps; a large one 100 steps, 2,000,000 changed cells and two whole-tab steps; in Large document mode 30 steps, 1,000,000 cells and one', large.UNDO.small.steps === 100 && large.UNDO.large.steps === 100 && large.UNDO.large.cells === 2000000 && large.UNDO.large.whole === 2 && large.UNDO.huge.steps === 30 && large.UNDO.huge.cells === 1000000 && large.UNDO.huge.whole === 1);

  // the text the page asks for
  let taken = 0;
  const take = () => { taken += 1; return 'the text'; };
  large.pendingSheets.set('left:7', take);
  check('a text that is still to be written: the page sees there is one, and has it written when it asks', large.pendingSheets.has('left:7') && !large.pendingSheets.has('right:7') && large.pendingSheets.take('left:7') === 'the text' && taken === 1 && large.pendingSheets.take('right:7') === null);
  large.pendingSheets.clear('left:7', () => 'another editor');
  const kept = large.pendingSheets.has('left:7');
  large.pendingSheets.clear('left:7', take);
  check('...and only the editor that announced it takes it back', kept === true && !large.pendingSheets.has('left:7'));
  const page = fs.readFileSync(path.join(REPO, 'src/components/DocumentsPage.jsx'), 'utf8');
  check('the Documents page asks for it before a pane\'s text is saved (a file, a record of either pane), stashed or given up, and counts it as unsaved', ['async function saveFilePane(pane) {', 'async function saveCurrentDocument() {', 'async function saveRightPaneDocument() {', 'function tabBufferOf(id) {', 'function discardFileEdits(id) {'].every((head) => { const at = page.indexOf(head); return at > 0 && page.slice(at, at + 900).includes('settleSheet('); }) && /if \(pendingSheets\.has\(`\$\{pane\}:\$\{doc\.id\}`\)\) return true;/.test(page) && /pendingKey=\{`\$\{pane\}:\$\{doc\.id\}`\}/.test(page));
}

console.log(`\n${failed === 0 ? 'ALL PASSED' : `${failed} FAILED`}`);
process.exit(failed ? 1 : 0);
