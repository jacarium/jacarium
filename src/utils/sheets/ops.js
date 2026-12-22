/**
 * What can be done to a Sheet, as functions from a sheet to a NEW sheet (the editor's undo history keeps the
 * sheets: nothing here changes its argument; a tab or a cell that is not touched is shared with the old sheet).
 *
 * A range is { r1, c1, r2, c2 } (inclusive, r1 <= r2, c1 <= c2).
 */
import { DEFAULT_COL_WIDTH, DEFAULT_COLS, DEFAULT_ROWS, SHEET_LIMITS, cellKey, cellsMetaOf, chartsOf, colIndex, colName, emptyTab, freeTabName, frozenLine, hiddenLines, CHART_TEXTS, isFormulaCell, newChartId, noteCellPut, parseKey, readCharts, readFilter, readFrozen, readHidden, readMerges, tabNameProblem, usedExtent } from './model.js';
import { parseInput, detectCell } from './format.js';
import { FormulaError, formulaRanges, moveIndex, moveRowFormula, moveSpan, renameSheetInFormula, restructureFormula, shiftFormula } from './formula.js';
import { filterDataRows } from './filter.js';
import { cutsMerge, mergesIn, mergesOf } from './merges.js';

export const normalRange = (a, b = a) => ({ r1: Math.min(a.row, b.row), c1: Math.min(a.col, b.col), r2: Math.max(a.row, b.row), c2: Math.max(a.col, b.col) });
const area = (range) => (range.r2 - range.r1 + 1) * (range.c2 - range.c1 + 1);
/** A range this large is formatted through its filled cells only (an empty cell gets no entry of its own). */
const WALK_LIMIT = 20000;

function withTab(sheet, index, change) {
  const tab = sheet.tabs[index];
  const next = change(tab);
  if (next === tab) return sheet;
  const tabs = sheet.tabs.slice(); tabs[index] = next;
  return { ...sheet, tabs };
}
const TAB_FULL = `A tab holds at most ${SHEET_LIMITS.maxTabCells.toLocaleString('en-US')} filled cells.`;
/** Is this a tab of a LARGE sheet - one whose cells the editor changes in place (model.js registerCells)? There the walks of all its cells are bounded. */
const isLarge = (tab) => cellsMetaOf(tab.cells) !== undefined;

// --- a change, recorded -------------------------------------------------------------------------------------------
// record(change) runs a change of a sheet and answers what it did to the cells, for the two things that must not
// walk a whole sheet after every change:
//   - the recalculation (recalc.js): `changes` - per tab, the addresses that were put. null when cells were
//     replaced some other way (rows inserted, a tab added): then everything is recalculated;
//   - the undo history of a LARGE sheet: with `inPlace` the tabs' cells objects are CHANGED, not copied (a copy of
//     millions of cells for one typed value, and one such copy per undo step, is what cannot be done), and
//     `patches` is what was there before: [{ cells, olds: Map(address -> the cell before, undefined for none) }].
//     applyPatches(patches) puts it back and answers the patches that redo it.
// Outside record() nothing changes: every function here answers a new sheet and leaves its argument alone.
let session = null;
/** Run change(sheet) recorded: { next, changes, patches }. A change that throws leaves cells changed in place as they were. */
export function record(sheet, change, { inPlace = false } = {}) {
  const outer = session;
  const mine = { inPlace, links: new Map(), touched: new Map() };   // links: a copied cells object -> { from, keys }; touched: a cells object changed in place -> Map(key -> old)
  session = mine;
  let next;
  try { next = change(sheet); } catch (error) {
    session = outer;
    applyPatches([...mine.touched].map(([cells, olds]) => ({ cells, olds })));
    throw error;
  }
  session = outer;
  return { next, ...recordedChanges(sheet, next, mine) };
}
/** What a recorded change did to the cells of `before` to make `next`: { changes, patches } (see above). */
function recordedChanges(before, next, recorded) {
  const patches = recorded.touched.size ? [...recorded.touched].map(([cells, olds]) => ({ cells, olds })) : null;
  if (before === next) return { changes: [], patches };
  if (before.tabs.length !== next.tabs.length) return { changes: null, patches };
  const changes = [];
  for (let t = 0; t < next.tabs.length; t++) {
    const from = before.tabs[t].cells; let at = next.tabs[t].cells;
    if (next.tabs[t].id !== before.tabs[t].id || next.tabs[t].name !== before.tabs[t].name) return { changes: null, patches };
    const keys = new Set();
    const inPlace = recorded.touched.get(at);
    if (inPlace) for (const key of inPlace.keys()) keys.add(key);
    let hops = 0;
    while (at !== from) {
      const link = recorded.links.get(at);
      if (!link || hops++ > 10000) return { changes: null, patches };   // cells replaced some other way
      for (const key of link.keys) keys.add(key);
      at = link.from;
      const more = recorded.touched.get(at);
      if (more) for (const key of more.keys()) keys.add(key);
    }
    if (keys.size) changes.push({ tab: t, keys });
  }
  return { changes, patches };
}
/** Put back what patches hold (in place); answers the patches that undo THAT. */
export function applyPatches(patches) {
  const back = [];
  for (const { cells, olds } of patches || []) {
    const redo = new Map();
    for (const [key, old] of olds) {
      const now = cells[key];
      redo.set(key, now);
      if (old === undefined) delete cells[key]; else cells[key] = old;
      noteCellPut(cells, key, old === undefined ? null : old, now !== undefined);
    }
    back.push({ cells, olds: redo });
  }
  return back;
}
/** How many cells patches hold (what an undo history counts). */
export const patchSize = (patches) => (patches || []).reduce((n, patch) => n + patch.olds.size, 0);
const grow = (tab, rows, cols) => (rows > tab.rows || cols > tab.cols ? { rows: Math.min(SHEET_LIMITS.maxRows, Math.max(tab.rows, rows)), cols: Math.min(SHEET_LIMITS.maxCols, Math.max(tab.cols, cols)) } : null);

/** The cell's looks without its value (what stays when a value is replaced or cleared). */
function looksOf(cell) {
  if (!cell) return {};
  const { v: _v, t: _t, ...looks } = cell;
  return looks;
}
const orNull = (cell) => (Object.keys(cell).length ? cell : null);

/** Put cells: `changes` is { [address]: cell | null } (null removes the cell). */
export function putCells(sheet, tabIndex, changes) {
  const keys = Object.keys(changes);
  if (!keys.length) return sheet;
  return withTab(sheet, tabIndex, (tab) => {
    for (const key of keys) { const cell = changes[key]; if (cell && typeof cell.v === 'string' && cell.v.length > SHEET_LIMITS.maxText) throw new Error(`A cell holds at most ${SHEET_LIMITS.maxText} characters.`); }
    const inPlace = !!session && session.inPlace;
    const cells = inPlace ? tab.cells : { ...tab.cells };
    let olds = null;
    if (inPlace) { olds = session.touched.get(cells); if (!olds) { olds = new Map(); session.touched.set(cells, olds); } }
    const meta = inPlace ? cellsMetaOf(cells) : undefined;
    let rows = tab.rows; let cols = tab.cols;
    const put = [];
    try {
      for (const key of keys) {
        const cell = changes[key];
        const gone = cell === null || cell === undefined;
        const at = gone ? null : parseKey(key);
        if (!gone && !at) continue;
        const old = cells[key];
        if (gone && old === undefined) continue;
        if (!gone && old === undefined && meta && meta.count >= SHEET_LIMITS.maxTabCells) throw new Error(TAB_FULL);
        if (olds && !olds.has(key)) olds.set(key, old);
        if (gone) delete cells[key]; else cells[key] = cell;
        put.push(key);
        if (meta) noteCellPut(cells, key, gone ? null : cell, old !== undefined);
        if (at) { if (at.row >= rows) rows = at.row + 1; if (at.col >= cols) cols = at.col + 1; }
      }
    } catch (error) {
      // (more cells than the engine gives one object: its own error, said as what it is)
      if (error instanceof RangeError) throw new Error(TAB_FULL, { cause: error });
      throw error;
    }
    if (session && !inPlace) session.links.set(cells, { from: tab.cells, keys: put });
    return { ...tab, cells, rows, cols };
  });
}

/** What was typed into a cell (see format.js parseInput): the value changes, the looks stay. */
const sameCell = (a, b) => {
  if (!a || !b) return !a && !b;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((k) => a[k] === b[k]);
};
export function setCellInput(sheet, tabIndex, row, col, input) {
  const key = cellKey(row, col);
  const old = sheet.tabs[tabIndex].cells[key];
  const typed = parseInput(input);
  if (typed && typeof typed.v === 'string' && typed.v.length > SHEET_LIMITS.maxText) throw new Error(`A cell holds at most ${SHEET_LIMITS.maxText} characters.`);
  const looks = looksOf(old);
  // a number typed as 12% or $5 takes that format, unless the cell already has one
  const next = typed ? { ...looks, ...(typed.f && !looks.f ? { f: typed.f } : {}), v: typed.v, ...(typed.t ? { t: 1 } : {}) } : looks;
  const cell = orNull(next);
  // (the same content again - Enter on a cell that was only looked at - is no change: the very same sheet)
  if (sameCell(old, cell)) return sheet;
  return putCells(sheet, tabIndex, { [key]: cell });
}

/** The addresses of a range that have a cell - or all its addresses when the range is small. */
function keysIn(tab, range, { filledOnly = false } = {}) {
  const keys = [];
  if (!filledOnly && area(range) <= WALK_LIMIT) {
    for (let r = range.r1; r <= range.r2; r++) for (let c = range.c1; c <= range.c2; c++) keys.push(cellKey(r, c));
    return keys;
  }
  // (the filled cells of a small range: by its addresses, not by a walk of every cell of the tab)
  if (filledOnly && area(range) <= WALK_LIMIT) {
    for (let r = range.r1; r <= range.r2; r++) for (let c = range.c1; c <= range.c2; c++) { const key = cellKey(r, c); if (tab.cells[key] !== undefined) keys.push(key); }
    return keys;
  }
  for (const key in tab.cells) { const at = parseKey(key); if (at && at.row >= range.r1 && at.row <= range.r2 && at.col >= range.c1 && at.col <= range.c2) keys.push(key); }
  return keys;
}

/** Delete: the values of the range go, the looks stay. */
export function clearRange(sheet, tabIndex, range) {
  const tab = sheet.tabs[tabIndex];
  const changes = {};
  for (const key of keysIn(tab, range, { filledOnly: true })) { if (tab.cells[key].v !== undefined) changes[key] = orNull(looksOf(tab.cells[key])); }
  return putCells(sheet, tabIndex, changes);
}

/** Change the looks of every cell of a range: change(cell) answers the cell's new looks (merged over the cell). */
export function formatRange(sheet, tabIndex, range, change) {
  const tab = sheet.tabs[tabIndex];
  const changes = {};
  for (const key of keysIn(tab, range)) {
    const old = tab.cells[key] || {};
    const next = { ...old, ...change(old, parseKey(key)) };
    for (const k of Object.keys(next)) if (next[k] === undefined) delete next[k];
    changes[key] = orNull(next);
  }
  return putCells(sheet, tabIndex, changes);
}
/** Is the flag (b, i, s) on for every FILLED cell of the range (and is there one)? */
export function rangeHasFlag(tab, range, flag) {
  // (a large sheet, a range of more than WALK_LIMIT cells: its first rows answer - this is asked on every render)
  const asked = isLarge(tab) && area(range) > WALK_LIMIT ? { ...range, r2: Math.min(range.r2, range.r1 + Math.max(0, Math.floor(WALK_LIMIT / (range.c2 - range.c1 + 1)) - 1)) } : range;
  const keys = keysIn(tab, asked, { filledOnly: true }).filter((key) => tab.cells[key].v !== undefined);
  return keys.length > 0 && keys.every((key) => tab.cells[key][flag] === 1);
}
/** Bold / italic / strikethrough: on for the whole range, or off when every filled cell already has it. */
export function toggleFlag(sheet, tabIndex, range, flag) {
  const on = !rangeHasFlag(sheet.tabs[tabIndex], range, flag);
  return formatRange(sheet, tabIndex, range, () => ({ [flag]: on ? 1 : undefined }));
}
export const setAlignment = (sheet, tabIndex, range, a) => formatRange(sheet, tabIndex, range, () => ({ a: a || undefined }));
/** 'currency' | 'percent' | 'plain' | null (numbers with separators). Choosing the format a cell has takes it off. */
export function setNumberFormat(sheet, tabIndex, range, format, { toggle = false } = {}) {
  const tab = sheet.tabs[tabIndex];
  const all = toggle && format && keysIn(tab, range, { filledOnly: true }).length > 0 && keysIn(tab, range, { filledOnly: true }).every((key) => tab.cells[key].f === format);
  return formatRange(sheet, tabIndex, range, () => ({ f: all ? undefined : format || undefined, d: undefined }));
}
/** One decimal more (+1) or fewer (-1), from what the cell shows now. */
export function changeDecimals(sheet, tabIndex, range, delta, values) {
  return formatRange(sheet, tabIndex, range, (cell, at) => {
    let current = cell.d;
    if (!Number.isInteger(current)) {
      const value = values ? values.get(cellKey(at.row, at.col)) : cell.v;
      if (cell.f === 'currency') current = 2;
      else if (typeof value === 'number') { const shown = cell.f === 'percent' ? value * 100 : value; const text = String(Number(shown.toFixed(cell.f === 'percent' ? 2 : 10))); current = text.includes('.') && !text.includes('e') ? text.split('.')[1].length : 0; }
      else current = 0;
    }
    return { d: Math.max(0, Math.min(10, current + delta)) };
  });
}
/** Borders: 'all' (every side of every cell), 'outer' (the range's edge), 'top', 'bottom' (the range's edge), 'none'. */
export function setBorders(sheet, tabIndex, range, mode) {
  return formatRange(sheet, tabIndex, range, (cell, at) => {
    if (mode === 'none') return { bd: undefined };
    if (mode === 'all') return { bd: 'trbl' };
    const sides = new Set((cell.bd || '').split(''));
    if ((mode === 'outer' || mode === 'top') && at.row === range.r1) sides.add('t');
    if ((mode === 'outer' || mode === 'bottom') && at.row === range.r2) sides.add('b');
    if (mode === 'outer' && at.col === range.c1) sides.add('l');
    if (mode === 'outer' && at.col === range.c2) sides.add('r');
    return { bd: ['t', 'r', 'b', 'l'].filter((s) => sides.has(s)).join('') || undefined };
  });
}

/** The block of filled cells around a cell (bounded by empty rows and columns): what Sort takes for a single cell. */
const regions = new WeakMap();   // tab -> Map("row,col" -> region): a tab is a new object after every change
export function dataRegion(tab, row, col) {
  let known = regions.get(tab);
  if (!known) { known = new Map(); regions.set(tab, known); }
  const asked = `${row},${col}`;
  if (!known.has(asked)) known.set(asked, regionAround(tab, row, col));
  return { ...known.get(asked) };
}
function regionAround(tab, row, col) {
  const { rows, cols } = usedExtent(tab);
  if (!rows || row >= rows || col >= cols) return { r1: row, c1: col, r2: row, c2: col };
  const cells = tab.cells;
  const names = []; for (let c = 0; c < cols; c++) names.push(colName(c));
  const filled = (r, c) => { const cell = cells[names[c] + (r + 1)]; return cell !== undefined && cell.v !== undefined; };
  let r1 = row; let r2 = row; let c1 = col; let c2 = col;
  const rowHas = (r) => { for (let c = c1; c <= c2; c++) if (filled(r, c)) return true; return false; };
  const colHas = (c) => { for (let r = r1; r <= r2; r++) if (filled(r, c)) return true; return false; };
  // (the same block whatever the order it is grown in: rows as far as they go, then a column, and again)
  for (let changed = true; changed;) {
    changed = false;
    while (r1 > 0 && rowHas(r1 - 1)) { r1 -= 1; changed = true; }
    while (r2 < rows - 1 && rowHas(r2 + 1)) { r2 += 1; changed = true; }
    if (c1 > 0 && colHas(c1 - 1)) { c1 -= 1; changed = true; }
    if (c2 < cols - 1 && colHas(c2 + 1)) { c2 += 1; changed = true; }
  }
  return { r1, c1, r2, c2 };
}

const sortRank = (v) => (v === null || v === undefined || v === '' ? 4 : typeof v === 'number' ? 0 : typeof v === 'string' ? 1 : typeof v === 'boolean' ? 2 : 3);
// (text: without regard to case, in the order of the reader's language - "ä" beside "a", not after "z")
const textOrder = new Intl.Collator(undefined, { sensitivity: 'accent' });
/**
 * Sort the rows of a range by one of its columns (`values`: the tab's computed values, so a formula sorts by
 * its result). Numbers (by value), then text (without regard to case, in the language's order), then TRUE /
 * FALSE, then errors; empty cells last in both directions. Rows that compare equal keep their order. A row moves
 * whole - every cell of the range's columns, with its looks. A formula that moves with its row keeps reading the
 * cells of its own row, and everything else it read before (formula.js moveRowFormula): no reference is shifted
 * off to another row, none becomes #REF!.
 */
export function sortRange(sheet, tabIndex, range, col, { descending = false, header = false } = {}, values = new Map()) {
  const tab = sheet.tabs[tabIndex];
  const first = range.r1 + (header ? 1 : 0);
  if (first >= range.r2) return sheet;
  // (rows move whole and one by one: a merged cell in them cannot - refused, as spreadsheet programs refuse it)
  if (mergesIn(tab, { ...range, r1: first }).length) throw new Error('These rows hold merged cells and cannot be sorted: unmerge them first.');
  // (each row's value and rank are read once, not once per comparison)
  const order = []; const keyOf = []; const rankOf = [];
  const letters = colName(col);
  for (let r = first; r <= range.r2; r++) { order.push(r); const v = values.get(letters + (r + 1)); const value = v === undefined ? null : v; keyOf.push(value); rankOf.push(sortRank(value)); }
  const sorted = order.slice().sort((a, b) => {
    const x = keyOf[a - first]; const y = keyOf[b - first];
    const rx = rankOf[a - first]; const ry = rankOf[b - first];
    if (rx === 4 || ry === 4) return rx === ry ? a - b : rx - ry;
    let c;
    if (rx !== ry) c = rx - ry;
    else if (rx === 1) c = textOrder.compare(x, y);
    else if (rx === 3) c = x.code < y.code ? -1 : x.code > y.code ? 1 : 0;
    else c = x < y ? -1 : x > y ? 1 : 0;
    return c === 0 ? a - b : (descending ? -c : c);
  });
  const changes = {};
  sorted.forEach((from, i) => {
    const to = first + i;
    if (from === to) return;
    for (let c = range.c1; c <= range.c2; c++) {
      const cell = tab.cells[cellKey(from, c)];
      changes[cellKey(to, c)] = cell ? (isFormulaCell(cell) ? { ...cell, v: moveRowFormula(cell.v, from, to) } : cell) : null;
    }
  });
  return putCells(sheet, tabIndex, changes);
}

/** Is the row a row of totals over the rows above it: has it a formula with a range that spans two or more rows of r1..row-1? */
function isTotalRow(tab, row, r1, c1, c2) {
  for (let c = c1; c <= c2; c++) {
    const cell = tab.cells[cellKey(row, c)];
    if (!isFormulaCell(cell)) continue;
    if (formulaRanges(cell.v).some((range) => range.r2 > range.r1 && range.r2 < row && range.r2 >= r1)) return true;
  }
  return false;
}
/** The range without the rows of totals at its end (=SUM(B2:B6) under the table): they are not sorted in. */
export function withoutTotalRows(tab, range) {
  let r2 = range.r2;
  while (r2 > range.r1 && isTotalRow(tab, r2, range.r1, range.c1, range.c2)) r2 -= 1;
  return r2 === range.r2 ? range : { ...range, r2 };
}
/**
 * The rows of a range a sort from a column's menu may move, given the tab's frozen row: the frozen row never
 * moves. Inside the range it is the line the sort stops at - the rows after it are sorted, the rows before it
 * (and itself) stay, as titles do; as the range's LAST row (a frozen row under the data) the rows before it are
 * sorted. A frozen row outside the range changes nothing. null when no two rows are left to sort.
 */
function besideFrozenRow(tab, range) {
  const row = frozenLine(tab, 'row');
  let out = range;
  if (row >= range.r1 && row <= range.r2) out = row === range.r2 ? { ...range, r2: row - 1 } : { ...range, r1: row + 1 };
  return out.r2 > out.r1 ? out : null;
}
/**
 * What "Sort by column C" sorts: with a filter that has the column, the filter's data rows (its header stays);
 * else the block of filled cells around the column's cell (`row`: where to look - the active cell's row when it
 * is in that column, else the column's first filled cell) - ALL of it: no row is taken for titles by its looks.
 * What stays in place is what the person said stays: the frozen row (besideFrozenRow) and a filter's header.
 * Rows of totals at the end stay where they are. null when there is nothing to sort.
 */
export function sortTarget(tab, values, col, row = null) {
  const filter = tab.filter;
  if (filter && col >= filter.c1 && col <= filter.c2) {
    const data = filterDataRows(tab, filter);
    const rows = data.r2 > data.r1 ? besideFrozenRow(tab, { r1: data.r1, c1: filter.c1, r2: data.r2, c2: filter.c2 }) : null;
    return rows ? { range: withoutTotalRows(tab, rows), filtered: true } : null;
  }
  let at = row;
  const filled = (r) => { const cell = tab.cells[cellKey(r, col)]; return !!cell && cell.v !== undefined; };
  if (at === null || !filled(at)) { at = null; const extent = usedExtent(tab); for (let r = 0; r < extent.rows; r++) if (filled(r)) { at = r; break; } }
  if (at === null) return null;
  const region = dataRegion(tab, at, col);
  const rows = region.r2 > region.r1 ? besideFrozenRow(tab, region) : null;
  return rows ? { range: withoutTotalRows(tab, rows), filtered: false } : null;
}

/**
 * What the status bar says of a selection: how many cells of it are filled, how many hold a number, and the sum
 * and the average of those (null without a number). `values` are the computed values of the tab (a formula counts
 * as its result; an error is counted as filled, never as a number). Walks the filled cells, not the range - a
 * whole-sheet selection costs what the sheet holds. `hidden`: the rows a filter hides (a Set) - they are not counted.
 */
/** Up to this many cells a selection is counted cell by cell, at once; a larger one of a large sheet is counted in steps (selectionStatsSteps). */
export const STATS_WALK = 200000;
const statsOf = () => ({ count: 0, numbers: 0, sum: 0 });
const statsAdd = (stats, value) => {
  if (value === undefined || value === null || value === '') return;
  stats.count += 1;
  if (typeof value === 'number' && Number.isFinite(value)) { stats.numbers += 1; stats.sum += value; }
};
const statsDone = ({ count, numbers, sum }) => ({ count, numbers, sum: numbers ? sum : null, average: numbers ? sum / numbers : null });
export function selectionStats(values, range, hidden = null) {
  const stats = statsOf();
  if (area(range) <= STATS_WALK) {
    for (let r = range.r1; r <= range.r2; r++) { if (hidden && hidden.has(r)) continue; for (let c = range.c1; c <= range.c2; c++) statsAdd(stats, values.get(cellKey(r, c))); }
    return statsDone(stats);
  }
  for (const [key, value] of values) {
    if (value === undefined || value === null || value === '') continue;
    const at = parseKey(key);
    if (!at || at.row < range.r1 || at.row > range.r2 || at.col < range.c1 || at.col > range.c2) continue;
    if (hidden && hidden.has(at.row)) continue;
    statsAdd(stats, value);
  }
  return statsDone(stats);
}
/**
 * The same, in steps - for a selection of millions of cells (every cell selected): a generator that counts `rows`
 * rows a step, through the columns that are filled, and answers the stats when it is done. The caller runs a step,
 * lets the window answer, and runs the next (or drops it when the selection has changed).
 */
export function* selectionStatsSteps(tab, values, range, hidden = null, rowsAStep = 20000) {
  const stats = statsOf();
  const extent = usedExtent(tab);
  const r2 = Math.min(range.r2, extent.rows - 1); const c2 = Math.min(range.c2, extent.cols - 1);
  const names = []; for (let c = range.c1; c <= c2; c++) names.push(colName(c));
  for (let r = range.r1; r <= r2; r++) {
    if (!(hidden && hidden.has(r))) { const n = r + 1; for (let i = 0; i < names.length; i++) statsAdd(stats, values.get(names[i] + n)); }
    if ((r - range.r1) % rowsAStep === rowsAStep - 1) yield null;
  }
  return statsDone(stats);
}

export function pasteRows(sheet, tabIndex, row, col, rows) {
  const width = rows.reduce((n, fields) => Math.max(n, fields.length), 0);
  if (!rows.length || !width) return sheet;
  // (text over merged cells: the merges it covers whole are taken apart, so every value has its cell; one it would cut is refused)
  const cleared = openForPaste(sheet, tabIndex, { r1: row, c1: col, r2: Math.min(SHEET_LIMITS.maxRows, row + rows.length) - 1, c2: Math.min(SHEET_LIMITS.maxCols, col + width) - 1 });
  const tab = cleared.tabs[tabIndex];
  const changes = {};
  rows.forEach((fields, r) => fields.forEach((field, c) => {
    if (row + r >= SHEET_LIMITS.maxRows || col + c >= SHEET_LIMITS.maxCols) return;
    const key = cellKey(row + r, col + c);
    const detected = detectCell(field);
    changes[key] = orNull({ ...looksOf(tab.cells[key]), ...(detected || {}) });
  }));
  return putCells(cleared, tabIndex, changes);
}
/** The cells of a range, as copied: { rows, cols, cells: { 'r,c': cell } } (offsets from the range's corner). */
export function copyCells(tab, range) {
  const cells = {};
  for (const key of keysIn(tab, range, { filledOnly: true })) { const at = parseKey(key); cells[`${at.row - range.r1},${at.col - range.c1}`] = tab.cells[key]; }
  // (the merged cells that are whole in the range go with it, as offsets from its corner)
  const merges = mergesIn(tab, range).filter((m) => m.r1 >= range.r1 && m.r2 <= range.r2 && m.c1 >= range.c1 && m.c2 <= range.c2).map((m) => ({ r1: m.r1 - range.r1, c1: m.c1 - range.c1, r2: m.r2 - range.r1, c2: m.c2 - range.c1 }));
  return { rows: range.r2 - range.r1 + 1, cols: range.c2 - range.c1 + 1, r1: range.r1, c1: range.c1, cells, ...(merges.length ? { merges } : {}) };
}
/**
 * A paste over `target`: a merged cell it would cut (some of its cells inside, some outside) refuses the paste
 * with a message - nothing is changed; the merged cells that are whole inside it are taken apart (what is
 * pasted replaces them, its own merges included).
 */
function openForPaste(sheet, tabIndex, target) {
  const tab = sheet.tabs[tabIndex];
  if (cutsMerge(tab, target)) throw new Error('This would paste over a part of a merged cell: unmerge it first, or paste where the whole merged cell is covered.');
  return unmergeRange(sheet, tabIndex, target);
}
// What was copied last in this window ({ tsv, copied }): a paste of that very text brings the formulas and the
// looks; any other clipboard text is pasted as values.
let copiedLast = null;
export const rememberCopy = (copy) => { copiedLast = copy; };
export const lastCopy = () => copiedLast;

/** Paste copied cells (copyCells) at a cell: values, formulas (moved: relative references follow) and looks. */
export function pasteCells(sheet, tabIndex, row, col, copied) {
  const target = { r1: row, c1: col, r2: Math.min(SHEET_LIMITS.maxRows, row + copied.rows) - 1, c2: Math.min(SHEET_LIMITS.maxCols, col + copied.cols) - 1 };
  const opened = openForPaste(sheet, tabIndex, target);
  const changes = {};
  for (let r = 0; r < copied.rows; r++) for (let c = 0; c < copied.cols; c++) {
    if (row + r >= SHEET_LIMITS.maxRows || col + c >= SHEET_LIMITS.maxCols) continue;
    const cell = copied.cells[`${r},${c}`];
    changes[cellKey(row + r, col + c)] = cell ? (isFormulaCell(cell) ? { ...cell, v: shiftFormula(cell.v, row - copied.r1, col - copied.c1) } : cell) : null;
  }
  const pasted = putCells(opened, tabIndex, changes);
  // the copied merges, where they land (one that would leave the sheet is left out)
  const merges = (copied.merges || []).map((m) => ({ r1: m.r1 + row, c1: m.c1 + col, r2: m.r2 + row, c2: m.c2 + col })).filter((m) => m.r2 <= target.r2 && m.c2 <= target.c2);
  return merges.length ? withMerges(pasted, tabIndex, [...mergesOf(pasted.tabs[tabIndex]), ...merges]) : pasted;
}

// --- fill (the fill handle, Fill down / Fill right) ---------------------------------------------------------------
const tidy = (n) => Number(n.toPrecision(12));
const RE_TAIL = /^([\s\S]*?)(\d{1,15})$/;
/**
 * What the cells of one line of a fill's source (in the direction of the fill) continue as: a function of the
 * step (1 for the first filled cell) that answers the value, or null when the line is no series (it is repeated
 * then). Two or more numbers with one step between them go on by that step (1, 2 -> 3, 4; 10, 20 -> 30); text
 * that ends in a number counts on (Item 1 -> Item 2; with one cell by one, backwards when filled up or left;
 * never below zero: it counts up again from there, as spreadsheet programs do). A single number is repeated.
 */
function seriesOf(cells, sign) {
  if (!cells.length || cells.some((cell) => !cell || cell.v === undefined || isFormulaCell(cell))) return null;
  const steady = (numbers) => { const step = numbers[1] - numbers[0]; for (let i = 2; i < numbers.length; i++) if (Math.abs(numbers[i] - numbers[i - 1] - step) > 1e-9 * Math.max(1, Math.abs(step))) return null; return step; };
  if (cells.every((cell) => typeof cell.v === 'number')) {
    if (cells.length < 2) return null;
    const numbers = cells.map((cell) => cell.v);
    const step = steady(numbers);
    if (step === null) return null;
    const last = numbers[numbers.length - 1];
    return (k) => tidy(last + step * k);
  }
  if (!cells.every((cell) => typeof cell.v === 'string')) return null;
  const parts = cells.map((cell) => RE_TAIL.exec(cell.v));
  if (parts.some((m) => !m || m[1] !== parts[0][1])) return null;
  const numbers = parts.map((m) => Number(m[2]));
  const step = numbers.length < 2 ? sign : steady(numbers);
  if (step === null) return null;
  const tail = parts[parts.length - 1][2];
  const width = tail.length > 1 && tail[0] === '0' ? tail.length : 0;
  return (k) => `${parts[0][1]}${String(Math.abs(numbers[numbers.length - 1] + step * k)).padStart(width, '0')}`;
}
/**
 * Fill: the cells of `source` continued over `target` - the source range made longer in ONE direction (down, up,
 * right or left; a target that is not that is no change). What a filled cell gets:
 *   - a formula: the source's, moved (relative references follow by rows or columns, $ parts stay, a reference
 *     that leaves the sheet is #REF! - formula.js shiftFormula, as a paste);
 *   - a value: the source's - repeated in the source's order, or continued when the line is a series (seriesOf;
 *     `series` false: always repeated - Fill down / Fill right copy);
 *   - the looks of the source cell (number format, bold / italic / strikethrough, alignment, borders, wrap);
 *   - nothing, where the source cell is empty (the target cell is emptied).
 * Filled up or left the source is continued backwards. `skip`: the rows a filter hides (a Set) - they are not
 * written and not read, and a series does not count them (what is filled is what shows, as spreadsheet programs
 * fill a filtered table); a formula is moved by its real distance, so each row's formula reads its own row.
 */
export function fillRange(sheet, tabIndex, source, target, { skip = null, series = true } = {}) {
  const tab = sheet.tabs[tabIndex];
  const vertical = target.r1 < source.r1 || target.r2 > source.r2;
  const horizontal = target.c1 < source.c1 || target.c2 > source.c2;
  if (vertical === horizontal) return sheet;
  // (a fill writes cell by cell: merged cells in what it reads or writes are refused, not half-filled)
  if (mergesIn(tab, source).length || mergesIn(tab, target).length) throw new Error('Fill does not work across merged cells: unmerge them first.');
  const forward = vertical ? target.r2 > source.r2 : target.c2 > source.c2;
  const hiddenRow = (r) => !!skip && skip.has(r);
  const [s1, s2, t1, t2, most] = vertical ? [source.r1, source.r2, target.r1, target.r2, SHEET_LIMITS.maxRows] : [source.c1, source.c2, target.c1, target.c2, SHEET_LIMITS.maxCols];
  const from = [];
  for (let i = s1; i <= s2; i++) if (!vertical || !hiddenRow(i)) from.push(i);
  if (!forward) from.reverse();
  const to = [];
  if (forward) { for (let i = s2 + 1; i <= Math.min(t2, most - 1); i++) if (!vertical || !hiddenRow(i)) to.push(i); }
  else for (let i = s1 - 1; i >= Math.max(t1, 0); i--) if (!vertical || !hiddenRow(i)) to.push(i);
  if (!from.length || !to.length) return sheet;
  const changes = {};
  const [l1, l2] = vertical ? [source.c1, source.c2] : [source.r1, source.r2];
  for (let line = l1; line <= l2; line++) {
    if (!vertical && hiddenRow(line)) continue;
    const at = (i) => (vertical ? cellKey(i, line) : cellKey(line, i));
    const cells = from.map((i) => tab.cells[at(i)] || null);
    const next = series ? seriesOf(cells, forward ? 1 : -1) : null;
    to.forEach((i, n) => {
      const index = n % from.length;
      const cell = cells[index];
      const key = at(i);
      if (!cell) { if (tab.cells[key]) changes[key] = null; return; }
      if (isFormulaCell(cell)) { const by = i - from[index]; changes[key] = { ...cell, v: shiftFormula(cell.v, vertical ? by : 0, vertical ? 0 : by) }; }
      else changes[key] = next ? { ...cell, v: next(n + 1) } : cell;
    });
  }
  return putCells(sheet, tabIndex, changes);
}
/**
 * Where a double click on the fill handle fills down to: the last row of the unbroken run of filled cells that
 * goes on below the range in the column beside it - the one on its left, else the one on its right (the table the
 * range stands next to). null when neither goes on below it.
 */
export function fillDownEnd(tab, range) {
  const extent = usedExtent(tab);
  const filled = (r, c) => { const cell = tab.cells[cellKey(r, c)]; return !!cell && cell.v !== undefined; };
  for (const c of [range.c1 - 1, range.c2 + 1]) {
    if (c < 0 || c >= extent.cols) continue;
    let r = range.r2;
    while (r + 1 < extent.rows && filled(r + 1, c)) r += 1;
    if (r > range.r2) return r;
  }
  return null;
}

/**
 * The range as tab-separated text (what Copy puts on the clipboard): the values the cells show, unformatted - a
 * value with a line break, a tab or a quote in quotes (pasted back it is one cell again). `hidden`: the rows a
 * filter hides (a Set) are left out.
 */
export function rangeToTsv(range, values, hidden = null) {
  const lines = [];
  for (let r = range.r1; r <= range.r2; r++) {
    if (hidden && hidden.has(r)) continue;
    const fields = [];
    for (let c = range.c1; c <= range.c2; c++) {
      const v = values.get(cellKey(r, c));
      const text = v === undefined || v === null ? '' : v instanceof FormulaError ? v.code : typeof v === 'boolean' ? (v ? 'TRUE' : 'FALSE') : String(v);
      fields.push(/[\t\n\r"]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text);
    }
    lines.push(fields.join('\t'));
  }
  return lines.join('\n');
}

// --- tabs, columns, the filter ---------------------------------------------------------------------------------
export function addTab(sheet, tab = null) {
  if (sheet.tabs.length >= SHEET_LIMITS.maxTabs) throw new Error(`A sheet has at most ${SHEET_LIMITS.maxTabs} tabs.`);
  const names = sheet.tabs.map((t) => t.name);
  const added = tab ? { ...tab, name: freeTabName(names, tab.name) } : emptyTab(freeTabName(names));
  return { ...sheet, tabs: [...sheet.tabs, added], active: sheet.tabs.length };
}
export function renameTab(sheet, index, name) {
  const problem = tabNameProblem(name, sheet.tabs.filter((_, i) => i !== index).map((t) => t.name));
  if (problem) throw new Error(problem);
  const from = sheet.tabs[index].name; const to = name.trim();
  if (from === to) return sheet;
  // the formulas that read the tab - on every tab - follow its new name
  const tabs = sheet.tabs.map((tab, i) => {
    let cells = tab.cells;
    for (const key of Object.keys(tab.cells)) {
      const cell = tab.cells[key];
      if (!isFormulaCell(cell)) continue;
      const v = renameSheetInFormula(cell.v, from, to);
      if (v === cell.v) continue;
      if (cells === tab.cells) cells = { ...tab.cells };
      cells[key] = { ...cell, v };
    }
    return i === index ? { ...tab, name: to, cells } : cells === tab.cells ? tab : { ...tab, cells };
  });
  return { ...sheet, tabs };
}
export function deleteTab(sheet, index) {
  if (sheet.tabs.length <= 1) throw new Error('A sheet needs at least one tab.');
  const tabs = sheet.tabs.filter((_, i) => i !== index);
  return { ...sheet, tabs, active: Math.min(sheet.active > index ? sheet.active - 1 : sheet.active, tabs.length - 1) };
}
export const setActiveTab = (sheet, index) => (sheet.active === index ? sheet : { ...sheet, active: Math.max(0, Math.min(index, sheet.tabs.length - 1)) });
export function setColumnWidth(sheet, tabIndex, colLetters, width) {
  const w = Math.round(Math.min(SHEET_LIMITS.maxWidth, Math.max(SHEET_LIMITS.minWidth, width)));
  return withTab(sheet, tabIndex, (tab) => (tab.widths[colLetters] === w ? tab : { ...tab, widths: { ...tab.widths, [colLetters]: w } }));
}
/** Several columns' widths in ONE change (`widths`: { A: 180, ... }; a fit to content of the selected columns). */
export function setColumnWidths(sheet, tabIndex, widths) {
  return withTab(sheet, tabIndex, (tab) => {
    let next = null;
    for (const letters of Object.keys(widths)) {
      const w = Math.round(Math.min(SHEET_LIMITS.maxWidth, Math.max(SHEET_LIMITS.minWidth, widths[letters])));
      if ((tab.widths[letters] || DEFAULT_COL_WIDTH) === w) continue;
      if (!next) next = { ...tab.widths };
      next[letters] = w;
    }
    return next ? { ...tab, widths: next } : tab;
  });
}

// --- rows and columns: insert, delete ------------------------------------------------------------------------------
/**
 * Rows or columns inserted into, or deleted from, a tab - ONE function for both axes (`change`: formula.js -
 * { axis: 'row' | 'col', at, count, insert }). Everything that names a row or a column follows:
 *   - the tab's cells move with their rows / columns (values, formulas, looks), those of deleted ones go;
 *   - the formulas of EVERY tab that read the tab are rewritten (formula.js restructureFormula: moved, grown,
 *     shrunk, #REF!);
 *   - the columns' widths move with their columns;
 *   - the filter: its header row and its columns move; without its header row, or without any of its columns,
 *     there is no filter; a deleted column's criterion goes with it;
 *   - the hidden rows / columns stay hidden where they move to;
 *   - the merged cells move, grow and shrink with their rows / columns;
 *   - the frozen row / column moves with its cells, and is no more when it is deleted.
 *   - the charts' ranges move, grow and shrink with their rows / columns, as a formula's range does; a chart
 *     whose whole range is deleted goes with it (the undo of the deletion brings it back).
 * (A row's height is not kept: it follows what its cells show.) The tab grows by what is inserted, up to the limits - what does not fit is refused when the last
 * rows / columns hold something, never pushed off the sheet - and shrinks by what is deleted, as in spreadsheet
 * programs, but never below the size a new tab has (DEFAULT_ROWS, DEFAULT_COLS): an insert and the delete of what
 * was inserted leave the tab as large as it was, and a tab of the usual size keeps it.
 */
function restructure(sheet, tabIndex, change) {
  const tab = sheet.tabs[tabIndex];
  const rowAxis = change.axis === 'row';
  const what = rowAxis ? 'row' : 'column';
  const size = rowAxis ? tab.rows : tab.cols;
  const most = rowAxis ? SHEET_LIMITS.maxRows : SHEET_LIMITS.maxCols;
  if (!Number.isInteger(change.at) || !Number.isInteger(change.count) || change.count < 1 || change.at < 0 || change.at > size - (change.insert ? 0 : 1)) return sheet;
  const count = change.insert ? change.count : Math.min(change.count, size - change.at);
  const ch = { ...change, count };
  let grownTo;
  if (ch.insert) {
    const extent = usedExtent(tab);
    const used = rowAxis ? extent.rows : extent.cols;
    if (Math.max(used, ch.at) + count > most) throw new Error(`There is no room for ${count === 1 ? `another ${what}` : `${count} more ${what}s`}: a sheet has at most ${most} ${what}s, and the last ones hold something.`);
    grownTo = Math.min(most, size + count);
  } else grownTo = Math.min(size, Math.max(rowAxis ? DEFAULT_ROWS : DEFAULT_COLS, size - count));
  const moved = (i) => moveIndex(i, ch);
  // the tab's own cells, at their new addresses
  const cells = {};
  for (const key of Object.keys(tab.cells)) {
    const at = parseKey(key);
    if (!at) continue;
    const to = moved(rowAxis ? at.row : at.col);
    if (to < 0) continue;
    const cell = tab.cells[key];
    const next = isFormulaCell(cell) ? { ...cell, v: restructureFormula(cell.v, ch, true, tab.name) } : cell;
    cells[rowAxis ? cellKey(to, at.col) : cellKey(at.row, to)] = next.v === cell.v ? cell : next;
  }
  const next = { ...tab, cells, [rowAxis ? 'rows' : 'cols']: grownTo };
  if (!rowAxis) {
    const widths = {};
    for (const letters of Object.keys(tab.widths)) { const to = moved(colIndex(letters)); if (to >= 0 && to < most) widths[colName(to)] = tab.widths[letters]; }
    next.widths = widths;
  }
  if (tab.filter) {
    let filter = null;
    if (rowAxis) { const row = moved(tab.filter.row); if (row >= 0 && row < most) filter = { ...tab.filter, row }; }
    else {
      const span = moveSpan(tab.filter.c1, tab.filter.c2, ch);
      if (span && span[1] < most) {
        filter = { row: tab.filter.row, c1: span[0], c2: span[1] };
        const by = {};
        for (const letters of Object.keys(tab.filter.by || {})) { const to = moved(colIndex(letters)); if (to >= 0) by[colName(to)] = tab.filter.by[letters]; }
        if (Object.keys(by).length) filter.by = by;
      }
    }
    if (filter) next.filter = filter; else delete next.filter;
  }
  if (tab.merges) {
    // (a merge moves with its cells, grows by what is inserted inside it and shrinks by what is deleted of it; one
    // that is deleted whole, or is left with a single cell, is no merge any more)
    const merges = [];
    for (const m of tab.merges) {
      const span = rowAxis ? moveSpan(m.r1, m.r2, ch) : moveSpan(m.c1, m.c2, ch);
      if (!span || span[1] >= most) continue;
      const to = rowAxis ? { ...m, r1: span[0], r2: span[1] } : { ...m, c1: span[0], c2: span[1] };
      if (to.r1 !== to.r2 || to.c1 !== to.c2) merges.push(to);
    }
    if (merges.length) next.merges = merges; else delete next.merges;
  }
  if (tab.charts) {
    // (a chart reads the same cells after the change: its range moves with them, grows by what is inserted inside
    // it and shrinks by what is deleted of it; deleted whole, the chart is gone)
    const charts = [];
    for (const c of tab.charts) {
      const span = rowAxis ? moveSpan(c.r1, c.r2, ch) : moveSpan(c.c1, c.c2, ch);
      if (!span || span[1] >= most) continue;
      charts.push(rowAxis ? (span[0] === c.r1 && span[1] === c.r2 ? c : { ...c, r1: span[0], r2: span[1] }) : (span[0] === c.c1 && span[1] === c.c2 ? c : { ...c, c1: span[0], c2: span[1] }));
    }
    if (charts.length) next.charts = charts; else delete next.charts;
  }
  if (tab.hidden) {
    // (what is hidden moves with its row / column; what comes in is shown)
    const lines = hiddenLines(tab, ch.axis).map(moved).filter((i) => i >= 0 && i < most);
    const hidden = readHidden({ ...tab.hidden, [rowAxis ? 'rows' : 'cols']: lines });
    if (hidden) next.hidden = hidden; else delete next.hidden;
  }
  if (tab.frozen) {
    // (the frozen row / column moves with its cells; deleted, nothing is frozen any more)
    const at = frozenLine(tab, ch.axis);
    const to = at < 0 ? -1 : moved(at);
    const frozen = readFrozen({ ...tab.frozen, [rowAxis ? 'row' : 'col']: to >= 0 && to < most ? to : undefined });
    if (frozen) next.frozen = frozen; else delete next.frozen;
  }
  // the other tabs' formulas that read this one
  const tabs = sheet.tabs.map((other, i) => {
    if (i === tabIndex) return next;
    let changed = null;
    for (const key of Object.keys(other.cells)) {
      const cell = other.cells[key];
      if (!isFormulaCell(cell)) continue;
      const v = restructureFormula(cell.v, ch, false, tab.name);
      if (v === cell.v) continue;
      if (!changed) changed = { ...other.cells };
      changed[key] = { ...cell, v };
    }
    return changed ? { ...other, cells: changed } : other;
  });
  return { ...sheet, tabs };
}
/** Delete `count` rows (axis 'row') or columns ('col') from index `at`: what is after them moves up / left. */
export const deleteLines = (sheet, tabIndex, axis, at, count = 1) => restructure(sheet, tabIndex, { axis, at, count, insert: false });
/** Insert `count` empty rows or columns BEFORE index `at` (after the last one: at = the tab's rows / cols). */
export const insertLines = (sheet, tabIndex, axis, at, count = 1) => restructure(sheet, tabIndex, { axis, at, count, insert: true });

// --- charts -----------------------------------------------------------------------------------------------------------
// A chart is kept with its tab (model.js `charts`): { id, type, r1, c1, r2, c2, title?, xLabel?, yLabel?, grow? }. Adding one,
// changing one and deleting one are each one change of the sheet - one undo step.
function withCharts(sheet, tabIndex, charts) {
  return withTab(sheet, tabIndex, (tab) => {
    const checked = readCharts(charts);   // (throws with the reason: too many, a title too long)
    if (checked) return { ...tab, charts: checked };
    if (!tab.charts) return tab;
    const { charts: _c, ...rest } = tab;
    return rest;
  });
}
/** A new chart of `range` at the end of the tab's charts ({ type, title, xLabel, yLabel, grow } as given; its id is made here unless given). */
export function addChart(sheet, tabIndex, range, { id = newChartId(), type = 'bar', title = '', xLabel = '', yLabel = '', grow = false } = {}) {
  const tab = sheet.tabs[tabIndex];
  if (chartsOf(tab).length >= SHEET_LIMITS.maxCharts) throw new Error(`A tab has at most ${SHEET_LIMITS.maxCharts} charts.`);
  return withCharts(sheet, tabIndex, [...chartsOf(tab), { id, type, r1: range.r1, c1: range.c1, r2: range.r2, c2: range.c2, ...(title ? { title } : {}), ...(xLabel ? { xLabel } : {}), ...(yLabel ? { yLabel } : {}), ...(grow ? { grow: 1 } : {}) }]);
}
/** Change a chart: `change` holds what is new of { type, title, xLabel, yLabel, grow, r1, c1, r2, c2 } (an empty text takes a name or a label off). The same chart again is no change. */
export function updateChart(sheet, tabIndex, id, change) {
  const tab = sheet.tabs[tabIndex];
  const old = chartsOf(tab).find((c) => c.id === id);
  if (!old) return sheet;
  const next = { ...old, ...change, id };
  for (const key of CHART_TEXTS) if (!next[key]) delete next[key];
  if (!next.grow) delete next.grow; else next.grow = 1;
  const checked = readCharts([next]);
  const same = checked && ['type', 'r1', 'c1', 'r2', 'c2', 'title', 'xLabel', 'yLabel', 'grow'].every((k) => checked[0][k] === old[k]);
  return same ? sheet : withCharts(sheet, tabIndex, tab.charts.map((c) => (c.id === id ? next : c)));
}
export function deleteChart(sheet, tabIndex, id) {
  const tab = sheet.tabs[tabIndex];
  if (!chartsOf(tab).some((c) => c.id === id)) return sheet;
  return withCharts(sheet, tabIndex, tab.charts.filter((c) => c.id !== id));
}

// --- merged cells ---------------------------------------------------------------------------------------------------
/**
 * A frozen row holds whole cells only: a merge may lie in it (A1:C1 in a frozen row 1), not reach from it into
 * other rows - that cell could neither stay nor scroll. The same for the frozen column. The first of `merges`
 * that does, named ("row 3", "column B"), or null.
 */
function frozenCut(tab, merges) {
  const row = frozenLine(tab, 'row'); const col = frozenLine(tab, 'col');
  for (const m of merges) {
    if (row >= m.r1 && row <= m.r2 && m.r2 > m.r1) return `row ${row + 1}`;
    if (col >= m.c1 && col <= m.c2 && m.c2 > m.c1) return `column ${colName(col)}`;
  }
  return null;
}
/**
 * Freeze row / column `index` of a tab (axis 'row' | 'col'), or unfreeze (`index` null). One row and one column
 * at most: freezing another moves the freeze. Refused with a message for a row / column that holds a part of a
 * merged cell reaching into others, and for one that is hidden.
 */
export function setFrozen(sheet, tabIndex, axis, index) {
  return withTab(sheet, tabIndex, (tab) => {
    const rowAxis = axis === 'row';
    const now = frozenLine(tab, axis);
    const to = index === null || index === undefined ? -1 : index;
    if (to === now) return tab;
    if (to >= 0) {
      if (!Number.isInteger(to) || to >= (rowAxis ? tab.rows : tab.cols)) return tab;
      const name = rowAxis ? `Row ${to + 1}` : `Column ${colName(to)}`;
      if (hiddenLines(tab, axis).includes(to)) throw new Error(`${name} is hidden: show it to freeze it.`);
      if (frozenCut({ frozen: { [rowAxis ? 'row' : 'col']: to } }, mergesOf(tab))) throw new Error(`${name} holds a part of a merged cell and cannot be frozen: unmerge it first.`);
    }
    const frozen = readFrozen({ ...(tab.frozen || {}), [rowAxis ? 'row' : 'col']: to >= 0 ? to : undefined });
    if (frozen) return { ...tab, frozen };
    const { frozen: _f, ...rest } = tab;
    return rest;
  });
}
/** The tab with these merges (checked: model.js readMerges - their number, their size, no two overlapping). */
function withMerges(sheet, tabIndex, merges) {
  return withTab(sheet, tabIndex, (tab) => {
    const checked = readMerges(merges);   // (throws with the reason: too many, too large)
    // (the merges that come in: one a file brought is not held against an unmerge elsewhere)
    const had = new Set(mergesOf(tab).map((m) => `${m.r1},${m.c1},${m.r2},${m.c2}`));
    const across = checked ? frozenCut(tab, checked.filter((m) => !had.has(`${m.r1},${m.c1},${m.r2},${m.c2}`))) : null;
    if (across) throw new Error(`A merged cell cannot reach across the frozen ${across}: merge inside it, or unfreeze it first.`);
    if (checked) return { ...tab, merges: checked };
    if (!tab.merges) return tab;
    const { merges: _m, ...rest } = tab;
    return rest;
  });
}
/**
 * The cells a merge of `range` makes: one of the whole range ('all'), one of each of its rows ('rows': merge
 * "Merge rows") or one of each of its columns ('cols': "Merge columns") - [{ r1, c1, r2, c2 }], none of a
 * single cell (so a range of one column has no rows to merge, a range of one row no columns).
 */
export function mergePlan(range, mode = 'all') {
  const plan = [];
  if (mode === 'rows') { if (range.c2 > range.c1) for (let r = range.r1; r <= range.r2; r++) plan.push({ r1: r, c1: range.c1, r2: r, c2: range.c2 }); }
  else if (mode === 'cols') { if (range.r2 > range.r1) for (let c = range.c1; c <= range.c2; c++) plan.push({ r1: range.r1, c1: c, r2: range.r2, c2: c }); }
  else if (range.r2 > range.r1 || range.c2 > range.c1) plan.push({ ...range });
  return plan;
}
/** Would the merge lose something: does a cell other than the upper-left one of a merge it makes hold a value? */
export function mergeLoses(tab, range, mode = 'all') {
  for (const m of mergePlan(range, mode)) {
    for (const key of keysIn(tab, m, { filledOnly: true })) { const at = parseKey(key); if ((at.row !== m.r1 || at.col !== m.c1) && tab.cells[key].v !== undefined) return true; }
  }
  return false;
}
/**
 * Merge the cells of a range ('all' | 'rows' | 'cols': mergePlan). Each merge keeps its upper-left cell - its
 * value and its looks - and the other cells it covers are emptied (mergeLoses says whether that loses a value:
 * the editor asks first). Merges already in the range are replaced. A range that cuts a merge is refused.
 */
export function mergeRange(sheet, tabIndex, range, mode = 'all') {
  const tab = sheet.tabs[tabIndex];
  const plan = mergePlan(range, mode);
  if (!plan.length) return sheet;
  if (cutsMerge(tab, range)) throw new Error('The selection holds a part of a merged cell: select all of it, or unmerge it first.');
  const kept = mergesOf(tab).filter((m) => !(m.r1 >= range.r1 && m.r2 <= range.r2 && m.c1 >= range.c1 && m.c2 <= range.c2));
  const changes = {};
  for (const m of plan) for (const key of keysIn(tab, m, { filledOnly: true })) { const at = parseKey(key); if (at.row !== m.r1 || at.col !== m.c1) changes[key] = null; }
  return withMerges(putCells(sheet, tabIndex, changes), tabIndex, [...kept, ...plan]);
}
/** Unmerge: the merged cells that touch the range are separate cells again - the value stays in the upper-left one, the others are empty. */
export function unmergeRange(sheet, tabIndex, range) {
  const tab = sheet.tabs[tabIndex];
  const gone = mergesIn(tab, range);
  if (!gone.length) return sheet;
  return withMerges(sheet, tabIndex, mergesOf(tab).filter((m) => !gone.includes(m)));
}

// --- hidden rows and columns ---------------------------------------------------------------------------------------
/**
 * Hide (`hide` true) or show the rows (axis 'row') or columns ('col') a..b of a tab. A hidden row or column
 * takes no room in the grid; it is data like any other (formulas read it, a copy and an export carry it), and
 * its width is kept for when it shows again. One row and one column always stay: hiding the last ones that
 * show is refused with a message.
 */
export function setLinesHidden(sheet, tabIndex, axis, a, b, hide) {
  return withTab(sheet, tabIndex, (tab) => {
    const rowAxis = axis === 'row';
    const size = rowAxis ? tab.rows : tab.cols;
    const first = Math.max(0, Math.min(a, b)); const last = Math.min(size - 1, Math.max(a, b));
    if (first > last) return tab;
    const now = hiddenLines(tab, axis);
    const set = new Set(now);
    for (let i = first; i <= last; i++) { if (hide) set.add(i); else set.delete(i); }
    if (set.size === now.length) return tab;
    if (hide && set.size >= size) throw new Error(`At least one ${rowAxis ? 'row' : 'column'} stays: they cannot all be hidden.`);
    const hidden = readHidden({ ...(tab.hidden || {}), [rowAxis ? 'rows' : 'cols']: [...set] });
    if (hidden) return { ...tab, hidden };
    const { hidden: _h, ...rest } = tab;
    return rest;
  });
}
/** The runs of hidden rows / columns that touch a..b or are next to it: [[first, last], ...] - what "Show" there shows. */
export function hiddenRunsAt(tab, axis, a, b) {
  const runs = [];
  for (const index of hiddenLines(tab, axis)) {
    const run = runs[runs.length - 1];
    if (run && run[1] === index - 1) run[1] = index; else runs.push([index, index]);
  }
  return runs.filter((run) => run[1] >= a - 1 && run[0] <= b + 1);
}

/** The range of whole rows a..b (axis 'row') or whole columns ('col') of a tab. */
export const linesRange = (tab, axis, a, b) => (axis === 'row' ? { r1: a, c1: 0, r2: b, c2: tab.cols - 1 } : { r1: 0, c1: a, r2: tab.rows - 1, c2: b });

/** The tab's filter (model.js: { row, c1, c2, by }), checked; null takes it off. */
export function setFilter(sheet, tabIndex, filter) {
  return withTab(sheet, tabIndex, (tab) => {
    if (!filter) { if (!tab.filter) return tab; const { filter: _f, ...rest } = tab; return rest; }
    const next = readFilter(filter, 'The filter', usedExtent(tab).cols);
    return { ...tab, filter: next, rows: Math.max(tab.rows, next.row + 1), cols: Math.max(tab.cols, next.c2 + 1) };
  });
}
/**
 * "Create filter" on a row: that row is the header, over the columns of the block of filled cells it belongs to
 * (around `col` when that cell is filled, else around the row's first filled cell; the block of the row below
 * when the row itself is empty). Throws when there is nothing there to filter.
 */
export function createFilter(sheet, tabIndex, row, col = null) {
  const tab = sheet.tabs[tabIndex];
  const filled = (r, c) => { const cell = tab.cells[cellKey(r, c)]; return !!cell && cell.v !== undefined; };
  const extent = usedExtent(tab);
  const firstIn = (r) => { for (let c = 0; c < extent.cols; c++) if (filled(r, c)) return c; return -1; };
  let at = col !== null && filled(row, col) ? { row, col } : null;
  if (!at && firstIn(row) >= 0) at = { row, col: firstIn(row) };
  if (!at && row + 1 < extent.rows && firstIn(row + 1) >= 0) at = { row: row + 1, col: col !== null && filled(row + 1, col) ? col : firstIn(row + 1) };
  if (!at) throw new Error(`Row ${row + 1} has nothing in it: a filter needs a row of titles over the data.`);
  const region = dataRegion(tab, at.row, at.col);
  return setFilter(sheet, tabIndex, { row, c1: region.c1, c2: region.c2 });
}
/** One column's criterion ({ hidden, op, a, b }; null: the column shows everything) of the tab's filter. */
export function setFilterColumn(sheet, tabIndex, col, criterion) {
  const tab = sheet.tabs[tabIndex];
  if (!tab.filter) return sheet;
  const by = { ...(tab.filter.by || {}) };
  if (criterion) by[colName(col)] = criterion; else delete by[colName(col)];
  return setFilter(sheet, tabIndex, { row: tab.filter.row, c1: tab.filter.c1, c2: tab.filter.c2, by });
}
/** More rows / columns (never fewer, never past the limits). */
export function growTab(sheet, tabIndex, rows, cols) {
  return withTab(sheet, tabIndex, (tab) => { const size = grow(tab, rows, cols); return size ? { ...tab, ...size } : tab; });
}
