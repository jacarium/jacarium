/**
 * The charts kept with a Sheet (src/utils/sheets: model.js `charts`, ops.js addChart / updateChart / deleteChart and
 * restructure, chart.js, large.js) - the data side of the charts panel. Invented data only.
 *
 *  1. the model's `charts` key: read, normalized and written (stable text, the key left out of a tab without
 *     charts), ids made and made unique, and everything that is no chart refused;
 *  2. the operations: add, change, delete - each a new sheet that shares the cells, the same chart again no
 *     change, the limits said; the text in steps (large.js) is the model's text;
 *  3. a chart's range follows its cells: rows and columns inserted before, inside and after it, deleted of it,
 *     deleted whole (the chart goes), on a large sheet changed in place and undone by its patches;
 *  4. what a chart draws, from the recalculated values (recalc.js): after a cell changes, after a formula's
 *     input changes, the same picture when another cell changes; the range that grows over rows added below;
 *     the limits (500 rows, 8 columns) said; rows a filter hides;
 *  5. the pie, the range typed as text, the words and the file name.
 *
 * Run: node tests/sheets-charts.test.mjs
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail !== '' ? ' | ' + String(detail).slice(0, 500) : ''}`); if (!ok) failed++; };
const load = (name) => import(path.join(REPO, 'src/utils/sheets', name));
const m = await load('model.js');
const ops = await load('ops.js');
const chart = await load('chart.js');
const recalc = await load('recalc.js');
const large = await load('large.js');
const filter = await load('filter.js');
const J = JSON.stringify;

function sheetOf(rows) {
  let sheet = m.emptySheet();
  rows.forEach((row, r) => row.forEach((input, c) => { if (input !== null && input !== '') sheet = ops.setCellInput(sheet, 0, r, c, String(input)); }));
  return sheet;
}
const R = (text) => chart.parseRangeText(text);
const throws = (fn) => { try { fn(); return null; } catch (error) { return error.message || 'threw'; } };
const TABLE = [['Cluster', 'Nodes', 'Pods'], ['alpha', '3', '40'], ['beta', '5', '=B3*10'], ['gamma', '8', '90']];
const base = sheetOf(TABLE);
const withTab0 = (change) => { const raw = JSON.parse(m.serializeSheet(base)); change(raw.tabs[0]); return JSON.stringify(raw); };

// ---------------------------------------------------------------------------------------------------------------
// 1. the model's key
// ---------------------------------------------------------------------------------------------------------------
{
  check('a tab without charts has no "charts" key in its text, and reads back without one', !m.serializeSheet(base).includes('charts') && m.parseSheet(m.serializeSheet(base)).tabs[0].charts === undefined);
  const one = ops.addChart(base, 0, R('A1:C4'), { id: 'c1', type: 'line', title: 'Capacity', xLabel: 'Cluster', yLabel: 'Count', grow: true });
  const text = m.serializeSheet(one);
  check('a chart is written with its tab: id, type, the range as r1..c2, its name, its axis labels, grow - in one order', text.includes('"charts":[{"id":"c1","type":"line","r1":0,"c1":0,"r2":3,"c2":2,"title":"Capacity","xLabel":"Cluster","yLabel":"Count","grow":1}]'), text.slice(-260));
  check('...the format version is still 1', JSON.parse(text).version === 1 && m.SHEET_VERSION === 1);
  check('...and reads back the same chart; written again it is the same text', J(m.parseSheet(text).tabs[0].charts) === J(one.tabs[0].charts) && m.serializeSheet(m.parseSheet(text)) === text);
  const read = (charts) => m.parseSheet(withTab0((t) => { t.charts = charts; })).tabs[0].charts;
  check('what is not set is left out: no title, grow 0 / false', J(read([{ id: 'a', type: 'bar', r1: 0, c1: 0, r2: 1, c2: 1, title: '   ', grow: 0 }, { id: 'b', type: 'pie', r1: 2, c1: 2, r2: 2, c2: 2, grow: false, title: null }])) === J([{ id: 'a', type: 'bar', r1: 0, c1: 0, r2: 1, c2: 1 }, { id: 'b', type: 'pie', r1: 2, c1: 2, r2: 2, c2: 2 }]));
  check('a title is one line of clean text (control characters become spaces, the ends trimmed); grow true is 1', J(read([{ id: 'a', type: 'bar', r1: 0, c1: 0, r2: 1, c2: 1, title: ' Nodes\nper cluster ', grow: true }])) === J([{ id: 'a', type: 'bar', r1: 0, c1: 0, r2: 1, c2: 1, title: 'Nodes per cluster', grow: 1 }]));
  const ids = read([{ type: 'bar', r1: 0, c1: 0, r2: 1, c2: 1 }, { id: 'c1', type: 'bar', r1: 0, c1: 0, r2: 1, c2: 1 }, { id: 'bad id!', type: 'bar', r1: 0, c1: 0, r2: 1, c2: 1 }, { id: 'c3', type: 'bar', r1: 0, c1: 0, r2: 1, c2: 1 }]).map((c) => c.id);
  check('a chart without a usable id is given one, and no two of a tab share one', new Set(ids).size === 4 && ids.every((id) => /^[A-Za-z0-9_-]{1,40}$/.test(id)), J(ids));
  check('an empty list is no charts; the order of the list is kept', read([]) === undefined && J(read([{ id: 'z', type: 'bar', r1: 9, c1: 0, r2: 9, c2: 1 }, { id: 'a', type: 'bar', r1: 0, c1: 0, r2: 1, c2: 1 }]).map((c) => c.id)) === J(['z', 'a']));
  check('what is read is a fresh copy, never the input\'s objects', (() => { const raw = JSON.parse(text); const s = m.validateSheet(raw); return s.tabs[0].charts !== raw.tabs[0].charts && s.tabs[0].charts[0] !== raw.tabs[0].charts[0]; })());
  const ok = { id: 'c1', type: 'bar', r1: 0, c1: 0, r2: 1, c2: 1 };
  const BAD = {
    'no list': { ...ok },
    'a list of texts': ['A1:C4'],
    'a null in the list': [null],
    'an unknown type': [{ ...ok, type: 'radar' }],
    'no type': [{ id: 'c1', r1: 0, c1: 0, r2: 1, c2: 1 }],
    'a range as text': [{ id: 'c1', type: 'bar', range: 'A1:B2' }],
    'a range that is reversed': [{ ...ok, r1: 4 }],
    'columns that are reversed': [{ ...ok, c1: 4 }],
    'a negative row': [{ ...ok, r1: -1 }],
    'a row past the last': [{ ...ok, r2: m.SHEET_LIMITS.maxRows }],
    'a column past the last': [{ ...ok, c2: m.SHEET_LIMITS.maxCols }],
    'a row that is text': [{ ...ok, r1: '0' }],
    'a row that is no whole number': [{ ...ok, r2: 1.5 }],
    'an unknown key': [{ ...ok, onclick: 'x' }],
    '__proto__ as a key': JSON.parse('[{"id":"c1","type":"bar","r1":0,"c1":0,"r2":1,"c2":1,"__proto__":{"x":1}}]'),
    'a name too long': [{ ...ok, title: 'x'.repeat(m.SHEET_LIMITS.maxChartTitle + 1) }],
    'an axis label too long': [{ ...ok, yLabel: 'x'.repeat(m.SHEET_LIMITS.maxChartTitle + 1) }],
    'an axis label that is a list': [{ ...ok, xLabel: ['Cluster'] }],
    'a title that is a number': [{ ...ok, title: 5 }],
    'an id that is a number': [{ ...ok, id: 5 }],
    'grow that is text': [{ ...ok, grow: 'yes' }],
    'too many': Array.from({ length: m.SHEET_LIMITS.maxCharts + 1 }, (_, i) => ({ ...ok, id: `c${i}` })),
  };
  const accepted = Object.keys(BAD).filter((k) => m.readSheet(withTab0((t) => { t.charts = BAD[k]; })).sheet !== null);
  check(`${Object.keys(BAD).length} things that are no charts are refused, each one, with a reason that speaks of the charts`, accepted.length === 0 && Object.values(BAD).every((bad) => /chart/.test(m.readSheet(withTab0((t) => { t.charts = bad; })).error)), accepted.join('; '));
  check('as many charts as a tab may have are read', m.parseSheet(withTab0((t) => { t.charts = Array.from({ length: m.SHEET_LIMITS.maxCharts }, (_, i) => ({ ...ok, id: `c${i}` })); })).tabs[0].charts.length === m.SHEET_LIMITS.maxCharts);
  check('a chart is data: nothing of it is a tab\'s size (a range past the tab\'s last row leaves the tab as large as it was)', m.parseSheet(withTab0((t) => { t.charts = [{ ...ok, r2: 5000 }]; })).tabs[0].rows === base.tabs[0].rows);
}

// ---------------------------------------------------------------------------------------------------------------
// 2. the operations
// ---------------------------------------------------------------------------------------------------------------
{
  const a = ops.addChart(base, 0, R('A1:B4'));
  const c = a.tabs[0].charts[0];
  check('addChart: a bar chart of the range at the end of the tab\'s charts, with an id of its own; the sheet before is as it was', a !== base && base.tabs[0].charts === undefined && a.tabs[0].charts.length === 1 && c.type === 'bar' && J([c.r1, c.c1, c.r2, c.c2]) === J([0, 0, 3, 1]) && /^c[a-z0-9]+$/.test(c.id) && c.title === undefined && c.grow === undefined, J(c));
  check('...the cells are shared with the sheet before (nothing of them is copied)', a.tabs[0].cells === base.tabs[0].cells);
  const b = ops.addChart(a, 0, R('B2:C4'), { type: 'pie', title: 'Share', grow: true });
  check('a second chart comes after the first, with another id', b.tabs[0].charts.length === 2 && J(b.tabs[0].charts[0]) === J(c) && b.tabs[0].charts[1].id !== c.id && b.tabs[0].charts[1].type === 'pie' && b.tabs[0].charts[1].grow === 1);
  const u = ops.updateChart(b, 0, c.id, { type: 'line', title: 'Nodes' });
  check('updateChart: what is given changes, the rest and the other charts stay', u.tabs[0].charts[0].type === 'line' && u.tabs[0].charts[0].title === 'Nodes' && u.tabs[0].charts[0].r2 === 3 && J(u.tabs[0].charts[1]) === J(b.tabs[0].charts[1]) && u.tabs[0].charts[0].id === c.id);
  check('...a range, a title taken off, grow on and off', (() => { const x = ops.updateChart(u, 0, c.id, { ...R('B1:C3'), title: '', grow: true }).tabs[0].charts[0]; const y = ops.updateChart(ops.updateChart(u, 0, c.id, { grow: true }), 0, c.id, { grow: false }).tabs[0].charts[0]; return J([x.r1, x.c1, x.r2, x.c2]) === J([0, 1, 2, 2]) && x.title === undefined && x.grow === 1 && y.grow === undefined && !('grow' in y); })());
  check('the same chart again is no change: the very same sheet (no undo step, nothing saved)', ops.updateChart(u, 0, c.id, { type: 'line' }) === u && ops.updateChart(u, 0, c.id, { title: ' Nodes ' }) === u && ops.updateChart(u, 0, c.id, R('A1:B4')) === u && ops.updateChart(u, 0, 'nobody', { type: 'pie' }) === u);
  check('a change that is no chart is refused with the reason, and the id cannot be changed', /type/.test(throws(() => ops.updateChart(u, 0, c.id, { type: 'radar' })) || '') && /name/.test(throws(() => ops.updateChart(u, 0, c.id, { title: 'x'.repeat(500) })) || '') && /axis label/.test(throws(() => ops.updateChart(u, 0, c.id, { xLabel: 'x'.repeat(500) })) || '') && ops.updateChart(u, 0, c.id, { id: 'other', type: 'pie' }).tabs[0].charts[0].id === c.id);
  check('the name is the chart\'s own: 100 characters at most, any text of one line, and two charts may share one', m.SHEET_LIMITS.maxChartTitle === 100 && ops.updateChart(u, 0, c.id, { title: 'x'.repeat(100) }).tabs[0].charts[0].title.length === 100 && (() => { const same = ops.updateChart(u, 0, b.tabs[0].charts[1].id, { title: 'Nodes' }); return same.tabs[0].charts.every((x) => x.title === 'Nodes') && m.parseSheet(m.serializeSheet(same)).tabs[0].charts.every((x) => x.title === 'Nodes'); })());
  const lab = ops.updateChart(u, 0, c.id, { xLabel: ' Cluster ', yLabel: 'Nodes (count)' });
  check('axis labels: set (trimmed), kept through the text, cleared with an empty text - the other stays; a pie keeps them', lab.tabs[0].charts[0].xLabel === 'Cluster' && m.parseSheet(m.serializeSheet(lab)).tabs[0].charts[0].yLabel === 'Nodes (count)' && (() => { const x = ops.updateChart(lab, 0, c.id, { xLabel: '' }).tabs[0].charts[0]; return !('xLabel' in x) && x.yLabel === 'Nodes (count)'; })() && (() => { const p = ops.updateChart(lab, 0, c.id, { type: 'pie' }).tabs[0].charts[0]; return p.xLabel === 'Cluster' && p.yLabel === 'Nodes (count)'; })() && ops.updateChart(lab, 0, c.id, { xLabel: 'Cluster' }) === lab);
  const d = ops.deleteChart(u, 0, c.id);
  check('deleteChart: that chart goes, the other stays; the last one takes the key with it; one that is not there is no change', d.tabs[0].charts.length === 1 && d.tabs[0].charts[0].type === 'pie' && !('charts' in ops.deleteChart(d, 0, d.tabs[0].charts[0].id).tabs[0]) && ops.deleteChart(d, 0, 'nobody') === d);
  let full = base; for (let i = 0; i < m.SHEET_LIMITS.maxCharts; i++) full = ops.addChart(full, 0, R('A1:B4'));
  check(`a tab has at most ${m.SHEET_LIMITS.maxCharts} charts: one more is refused with a message`, /at most/.test(throws(() => ops.addChart(full, 0, R('A1:B4'))) || ''));
  check('a chart is of its own tab: another tab has none, and deleting a tab takes its charts', (() => { const two = ops.addTab(u); return two.tabs[1].charts === undefined && ops.deleteTab(two, 0).tabs.every((t) => t.charts === undefined) && ops.renameTab(two, 0, 'Data').tabs[0].charts === two.tabs[0].charts; })());
  const done = ops.record(u, (s) => ops.updateChart(s, 0, c.id, { type: 'bar' }));
  check('recorded (the editor\'s commit): a chart\'s change touches no cell - nothing is recalculated, the step holds no patches', J(done.changes) === '[]' && done.patches === null && done.next !== u);
  check('the text in steps (a large sheet\'s) is the model\'s text, charts included', large.serializeNow(u) === m.serializeSheet(u) && large.serializeNow(base) === m.serializeSheet(base));
}

// ---------------------------------------------------------------------------------------------------------------
// 3. the range follows its cells
// ---------------------------------------------------------------------------------------------------------------
{
  const s = ops.addChart(ops.addChart(base, 0, R('B2:C4'), { id: 'a' }), 0, R('A1:A2'), { id: 'b', type: 'line', title: 'Kept' });
  const of = (sheet, id = 'a') => { const c = (sheet.tabs[0].charts || []).find((x) => x.id === id); return c ? chart.rangeText(c) : null; };
  check('a row inserted above moves the range down; one inserted inside grows it; one inserted right after it leaves it', of(ops.insertLines(s, 0, 'row', 0, 2)) === 'B4:C6' && of(ops.insertLines(s, 0, 'row', 2, 1)) === 'B2:C5' && of(ops.insertLines(s, 0, 'row', 4, 3)) === 'B2:C4');
  check('...at its first row the range moves (what is inserted is before it), as a formula\'s range does', of(ops.insertLines(s, 0, 'row', 1, 1)) === 'B3:C5');
  check('a column inserted before moves it right, one inside grows it, one after leaves it', of(ops.insertLines(s, 0, 'col', 0, 1)) === 'C2:D4' && of(ops.insertLines(s, 0, 'col', 2, 2)) === 'B2:E4' && of(ops.insertLines(s, 0, 'col', 3, 1)) === 'B2:C4');
  check('rows deleted above move it up; rows deleted of it shrink it - at its start, inside, at its end', of(ops.deleteLines(s, 0, 'row', 0, 1)) === 'B1:C3' && of(ops.deleteLines(s, 0, 'row', 1, 1)) === 'B2:C3' && of(ops.deleteLines(s, 0, 'row', 2, 1)) === 'B2:C3' && of(ops.deleteLines(s, 0, 'row', 3, 5)) === 'B2:C3');
  check('a column deleted of it shrinks it, one deleted before moves it', of(ops.deleteLines(s, 0, 'col', 1, 1)) === 'B2:B4' && of(ops.deleteLines(s, 0, 'col', 0, 1)) === 'A2:B4');
  const gone = ops.deleteLines(s, 0, 'row', 1, 3);
  check('its whole range deleted: the chart goes with it - the other chart stays, with its title and type', of(gone) === null && gone.tabs[0].charts.length === 1 && J(gone.tabs[0].charts[0]) === J({ id: 'b', type: 'line', r1: 0, c1: 0, r2: 0, c2: 0, title: 'Kept' }));
  check('...all its columns deleted too; and the last chart gone leaves no key', of(ops.deleteLines(s, 0, 'col', 1, 2)) === null && !('charts' in ops.deleteLines(ops.deleteChart(s, 0, 'b'), 0, 'row', 0, 10).tabs[0]));
  check('a chart the change does not reach is the very same object', ops.insertLines(s, 0, 'row', 50, 1).tabs[0].charts[0] === s.tabs[0].charts[0] && ops.deleteLines(s, 0, 'col', 10, 1).tabs[0].charts[1] === s.tabs[0].charts[1]);
  check('the formulas move the same way: the chart still reads the cells it read', (() => { const next = ops.insertLines(s, 0, 'row', 2, 1); const v = recalc.createCalc(next).values[0]; const d = chart.chartData(v, chart.chartRange(next.tabs[0], next.tabs[0].charts[0])); return J(d.series[0].data) === J([3, null, 5, 8]) && J(d.series[1].data) === J([40, null, 50, 90]); })());
  check('rows inserted on another tab leave this tab\'s charts alone', (() => { const two = ops.addTab(s); return ops.insertLines(two, 1, 'row', 0, 3).tabs[0].charts === two.tabs[0].charts; })());
  // a large sheet: cells changed in place, a chart's change and a restructure are undone as whole steps
  const big = m.parseSheet(m.serializeSheet(s));
  large.survey(big, { force: true });
  const step = ops.record(big, (x) => ops.updateChart(x, 0, 'a', { type: 'pie' }), { inPlace: true });
  check('a large sheet (cells changed in place): a chart\'s change is a new sheet over the same cells, and the sheet before still has the old chart (the undo step)', step.next.tabs[0].cells === big.tabs[0].cells && step.next.tabs[0].charts[0].type === 'pie' && big.tabs[0].charts[0].type === 'bar' && step.patches === null);
  const typed = ops.record(step.next, (x) => ops.setCellInput(x, 0, 1, 1, '30'), { inPlace: true });
  check('...a cell typed after it keeps the charts', typed.next.tabs[0].charts === step.next.tabs[0].charts && typed.next.tabs[0].cells.B2.v === 30);
}

// ---------------------------------------------------------------------------------------------------------------
// 4. what a chart draws, live
// ---------------------------------------------------------------------------------------------------------------
{
  let sheet = ops.addChart(base, 0, R('A1:C4'), { id: 'a' });
  const calc = recalc.createCalc(sheet);
  const draw = (s = sheet, id = 'a') => { const c = s.tabs[0].charts.find((x) => x.id === id); return chart.chartData(calc.values[0], chart.chartRange(s.tabs[0], c)); };
  const first = draw();
  check('from the calculation\'s values: names from the first column, series from the first row, a formula as its result', J(first.labels) === J(['alpha', 'beta', 'gamma']) && J(first.series) === J([{ name: 'Nodes', data: [3, 5, 8] }, { name: 'Pods', data: [40, 50, 90] }]) && first.truncated === false);
  const type = (key, input) => { const at = m.parseKey(key); const done = ops.record(sheet, (s) => ops.setCellInput(s, 0, at.row, at.col, input)); calc.update(done.next, done.changes); sheet = done.next; };
  const before = calc.values[0];
  type('B2', '13');
  check('a cell typed: the calculation answers new values, and the chart drawn from them has the new number', calc.values[0] !== before && J(draw().series[0].data) === J([13, 5, 8]));
  type('B3', '7');
  check('a cell a formula reads: the chart has the formula\'s new result (Pods of beta = B3 * 10)', J(draw().series[1].data) === J([40, 70, 90]) && J(draw().series[0].data) === J([13, 7, 8]));
  const shown = J(draw());
  type('F9', '999');
  check('a cell outside the range: new values, the same picture (what is drawn is compared, so nothing is drawn again)', J(draw()) === shown);
  type('A3', 'beta two'); type('C1', 'Pods running');
  check('a name and a title typed: the label and the series name follow', draw().labels[1] === 'beta two' && draw().series[1].name === 'Pods running');
  type('B4', 'n/a');
  check('a number replaced by text is a gap; cleared too', J(draw().series[0].data) === J([13, 7, null]) && (() => { type('B4', ''); return J(draw().series[0].data) === J([13, 7, null]); })());
  type('B4', '8');
  // the range that grows
  check('rows typed under the range are not drawn by a chart that does not grow', (() => { type('A5', 'delta'); type('B5', '2'); type('C5', '20'); return draw().labels.length === 3 && chart.rangeText(chart.chartRange(sheet.tabs[0], sheet.tabs[0].charts[0])) === 'A1:C4'; })());
  { const done = ops.record(sheet, (s) => ops.updateChart(s, 0, 'a', { grow: true })); calc.update(done.next, done.changes); sheet = done.next; }
  check('with "grow" the range goes on down to the first empty row: the row typed under it is drawn, the kept range is as it was', J(draw().labels) === J(['alpha', 'beta two', 'gamma', 'delta']) && J(draw().series[0].data) === J([13, 7, 8, 2]) && chart.rangeText(sheet.tabs[0].charts[0]) === 'A1:C4' && chart.rangeText(chart.chartRange(sheet.tabs[0], sheet.tabs[0].charts[0])) === 'A1:C5');
  type('B6', '1'); type('A8', 'far');
  check('...a row with a cell in any of its columns counts; one after an empty row does not', chart.rangeText(chart.chartRange(sheet.tabs[0], sheet.tabs[0].charts[0])) === 'A1:C6');
  type('B6', ''); type('A5', ''); type('B5', ''); type('C5', '');
  check('...cleared again, the range is its own again: never fewer rows than were kept', chart.rangeText(chart.chartRange(sheet.tabs[0], sheet.tabs[0].charts[0])) === 'A1:C4');
  type('E5', 'beside');
  check('...a cell beside its columns does not grow it', chart.rangeText(chart.chartRange(sheet.tabs[0], sheet.tabs[0].charts[0])) === 'A1:C4');
  // the limits
  let long = m.emptySheet(); const cells = {};
  for (let r = 0; r < 3000; r++) { cells[m.cellKey(r, 0)] = { v: r }; }
  for (let c = 1; c < 12; c++) cells[m.cellKey(0, c)] = { v: c };
  long = ops.putCells(long, 0, cells);
  const lv = recalc.createCalc(long).values[0];
  const cut = chart.chartData(lv, R('A1:A3000'));
  check(`a range of 3,000 rows: the first ${chart.CHART_LIMITS.maxPoints} are drawn and the chart says so`, cut.labels.length === chart.CHART_LIMITS.maxPoints && cut.truncated === true && J(chart.chartNotes(cut, 'bar')) === J([`Only the first ${chart.CHART_LIMITS.maxPoints} rows are drawn.`]));
  const wide = chart.chartData(lv, R('A1:L1'));
  check(`a range of 12 columns of numbers: the first ${chart.CHART_LIMITS.maxSeries} are drawn and the chart says so; 8 columns say nothing`, wide.series.length === chart.CHART_LIMITS.maxSeries && wide.seriesCut === true && chart.chartNotes(wide, 'bar').some((n) => /first 8 columns/.test(n)) && chart.chartData(lv, R('A1:H1')).seriesCut === undefined && chart.chartNotes(chart.chartData(lv, R('A1:H1')), 'line').length === 0);
  check('a chart that grows is followed 5,000 rows at most, whatever is under it', (() => { let s = m.emptySheet(); const many = {}; for (let r = 0; r < 9000; r++) many[m.cellKey(r, 0)] = { v: 1 }; s = ops.addChart(ops.putCells(s, 0, many), 0, R('A1:A2'), { id: 'g', grow: true }); return chart.chartRange(s.tabs[0], s.tabs[0].charts[0]).r2 === 4999; })());
  // what a NEW chart does
  check('a new chart follows rows added below: its cells end the table (an empty row, or the tab\'s end, under them)', chart.growsByDefault(sheetOf(TABLE).tabs[0], R('A1:C4')) === true && chart.growsByDefault(sheetOf(TABLE).tabs[0], R('B1:B4')) === true && chart.growsByDefault(m.emptySheet().tabs[0], R('A1:B2')) === true);
  check('...not when its cells end right over a filled row of their columns: a part chosen as it is', chart.growsByDefault(sheetOf(TABLE).tabs[0], R('A1:C3')) === false && chart.growsByDefault(sheetOf(TABLE).tabs[0], R('B2:B2')) === false);
  check('...a filled cell under it BESIDE its columns does not count', (() => { const s = ops.putCells(sheetOf(TABLE), 0, { [m.cellKey(4, 5)]: { v: 1 } }); return chart.growsByDefault(s.tabs[0], R('A1:C4')) === true; })());
  // a filter
  let f = ops.addChart(sheetOf(TABLE), 0, R('A1:C4'), { id: 'a' });
  f = ops.setFilterColumn(ops.createFilter(f, 0, 0, 0), 0, 0, { hidden: ['beta'] });
  const fv = recalc.createCalc(f).values[0];
  check('the rows a filter hides are not drawn', J(chart.chartData(fv, chart.chartRange(f.tabs[0], f.tabs[0].charts[0]), filter.hiddenRows(f.tabs[0], fv)).labels) === J(['alpha', 'gamma']));
  check('a range with no number is nothing to draw (null), and says so in words', chart.chartData(fv, R('A1:A4')) === null && chart.chartSummary(null, 'line') === 'Line chart: nothing to draw');
}

// ---------------------------------------------------------------------------------------------------------------
// 5. the pie, the range as text, the words, the file name
// ---------------------------------------------------------------------------------------------------------------
{
  const data = { labels: ['a', 'b', 'c', 'd'], series: [{ name: 'Nodes', data: [3, 0, null, 5] }, { name: 'Pods', data: [1, 2, 3, 4] }] };
  const pie = chart.pieData(data);
  check('a pie: the first series, a slice for every number above zero; what has none is counted, and so are the series not drawn', J(pie) === J({ name: 'Nodes', labels: ['a', 'd'], values: [3, 5], other: 0, left: 2, more: 1 }));
  const many = { labels: Array.from({ length: 12 }, (_, i) => `n${i}`), series: [{ name: 'Share', data: Array.from({ length: 12 }, (_, i) => i + 1) }] };
  const grouped = chart.pieData(many);
  check(`more than ${chart.PIE_SLICES} points: the first ${chart.PIE_SLICES - 1} keep their slice, the rest are one slice "Other" - the sum is the whole`, grouped.labels.length === chart.PIE_SLICES && grouped.labels[7] === 'Other' && grouped.other === 5 && grouped.values[7] === 8 + 9 + 10 + 11 + 12 && grouped.values.reduce((a, b) => a + b, 0) === 78 && chart.pieData({ labels: many.labels.slice(0, 8), series: [{ name: 'S', data: many.series[0].data.slice(0, 8) }] }).other === 0);
  check('nothing above zero is no pie', chart.pieData({ labels: ['a'], series: [{ name: 'x', data: [-2] }] }) === null && chart.pieData(null) === null);
  check('what a pie leaves out is said under it', J(chart.chartNotes(data, 'pie')) === J(['A pie shows one column: Nodes.', '2 rows have no slice: a pie shows numbers above zero.']) && chart.chartNotes(many, 'pie').some((n) => /last 5 rows are one slice, Other/.test(n)) && chart.chartNotes(data, 'bar').length === 0);
  check('parseRangeText: A1:C10, one cell, lower case, $ and spaces, corners in any order', J(R('A1:C10')) === J({ r1: 0, c1: 0, r2: 9, c2: 2 }) && J(R('b2')) === J({ r1: 1, c1: 1, r2: 1, c2: 1 }) && J(R(' $c$10 : a1 ')) === J({ r1: 0, c1: 0, r2: 9, c2: 2 }) && J(R('ZZ2097152')) === J({ r1: 2097151, c1: 701, r2: 2097151, c2: 701 }));
  check('...what is no range of a sheet is null', [null, '', 'A', '1', 'A0', 'A1:', 'A1:B', 'A1;B2', 'AAA1', 'A2097153', 'Sheet2!A1:B2', '=A1', 'A1:B2:C3', 'A1 B2'].every((t) => R(t) === null));
  check('rangeText is its inverse', chart.rangeText(R('c10:a1')) === 'A1:C10' && chart.rangeText(R('B2')) === 'B2');
  check('the words of a chart: its type, its series, its rows', chart.chartSummary(data, 'bar') === 'Bar chart of Nodes, Pods over 4 rows' && chart.chartSummary({ labels: ['a'], series: [{ name: 'N', data: [1] }] }, 'line') === 'Line chart of N over 1 row' && chart.chartSummary(data, 'pie') === 'Pie chart of Nodes in 2 slices');
  check('a chart without a title is named after what it draws; its own title wins', chart.chartTitle({ id: 'a' }, data) === 'Nodes, Pods' && chart.chartTitle({ id: 'a', title: 'Mine' }, data) === 'Mine' && chart.chartTitle({ id: 'a' }, null) === 'Chart');
  const dv = (rows, range) => { const s = sheetOf(rows); return chart.chartData(recalc.createCalc(s).values[0], R(range)); };
  check('a new chart\'s name and axis labels come from what it draws: the titles of its columns; X the title over the names; Y the one series', J(chart.chartDefaults(dv(TABLE, 'A1:C4'))) === J({ title: 'Nodes, Pods', xLabel: 'Cluster', yLabel: '' }) && J(chart.chartDefaults(dv(TABLE, 'A1:B4'))) === J({ title: 'Nodes', xLabel: 'Cluster', yLabel: 'Nodes' }));
  check('...no row of titles: "Chart 1", then the first number no chart of the tab has; no axis labels', J(chart.chartDefaults(dv(TABLE, 'B2:B4'))) === J({ title: 'Chart 1', xLabel: '', yLabel: '' }) && chart.chartDefaults(dv(TABLE, 'B2:C4'), [{ title: 'Chart 1' }, { title: 'chart 2' }, { title: 'Nodes' }]).title === 'Chart 3' && chart.chartDefaults(null, []).title === 'Chart 1');
  check('...titles but no column of names: no X label; a name longer than 100 characters is cut', J(chart.chartDefaults(dv(TABLE, 'B1:B4'))) === J({ title: 'Nodes', xLabel: '', yLabel: 'Nodes' }) && chart.chartDefaults({ labels: ['a'], series: Array.from({ length: 8 }, (_, i) => ({ name: `Series number ${i} of many`, data: [1] })) }).title.length === 100);
  check('...and each is something the model takes', (() => { const d = chart.chartDefaults(dv(TABLE, 'A1:B4')); const s = ops.addChart(base, 0, R('A1:B4'), { id: 'n', ...d }); return J(s.tabs[0].charts[0]) === J({ id: 'n', type: 'bar', r1: 0, c1: 0, r2: 3, c2: 1, title: 'Nodes', xLabel: 'Cluster', yLabel: 'Nodes' }); })());
  check('the picture\'s file name: the sheet, the tab, and the chart\'s title when it has one', chart.chartFileName('Cluster capacity.jsheet', 'Clusters') === 'cluster-capacity-clusters-chart.png' && chart.chartFileName('Cluster capacity', 'Clusters', 'png', 'Nodes per cluster') === 'cluster-capacity-clusters-nodes-per-cluster.png' && !/[\\/:*?"<>|\s]/.test(chart.chartFileName('a', 'b', 'png', '../x y:z')));
}

console.log(`\n${failed === 0 ? 'ALL PASSED' : `${failed} FAILED`}`);
process.exit(failed ? 1 : 0);
