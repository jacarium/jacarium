/**
 * Recalculation of a Sheet, incrementally: the formulas of a sheet and what each one reads are kept as a
 * DEPENDENCY GRAPH, and a change of some cells recalculates only the formulas that read them, directly or
 * through other formulas - typing into one cell of a sheet with 2,000,000 rows does not evaluate the sheet again.
 *
 *   const calc = createCalc(sheet);          // every formula evaluated once, in dependency order
 *   calc.values[t].get('B7')                 // what a cell shows: a number, text, true / false, a FormulaError;
 *                                            //   undefined for a cell with nothing in it
 *   calc.update(nextSheet, [{ tab: 0, keys: ['B2'] }])   // those cells changed: their dependents are evaluated
 *   calc.update(nextSheet, null)             // anything may have changed: everything is built again
 *
 * computeSheet(sheet) (formula.js) is createCalc(sheet).values as plain Maps: ONE evaluation for both, so what an
 * update gives is what a full recalculation of the same sheet gives (tests/sheets-recalc.test.mjs holds them to
 * it on random edits).
 *
 * The graph: per tab, the formula of each formula cell (its tree, its value), and who reads what -
 *   cellReaders   address -> the formulas that name that one cell (A1, Data!B3)
 *   colRanges     column  -> the ranges that cover it, each { r1, r2, node } (A1:C4 is in A, B and C; A:A is one
 *                            entry of column A, however many rows the tab has)
 * so the readers of a changed cell are a lookup and a walk of its column's ranges. A change marks the readers of
 * the changed cells dirty, then their readers, and so on; the dirty formulas are evaluated in dependency order
 * (each once, after the dirty ones it reads); what never becomes free is a cycle - #CIRC!, like every formula
 * that reads a cycle (`circ`), whatever function it reads it through.
 *
 * `values[t]` is a VIEW, not a copy: a cell that is not a formula is read from the tab's cells when it is asked
 * for (a sheet of millions of cells is not held twice). It answers get / has like the Map computeSheet gives, and
 * can be walked ([key, value] of every cell that has a value). Every update answers NEW views (their identity
 * tells a component that something changed).
 *
 * A range is walked in reading order (row by row), whatever order the cells were written in: the same sheet
 * always gives the same sum. One of more than COORDINATE_WALK cells is walked without its blank cells.
 */
import { cellKey, colName, isFormulaCell, parseKey, usedCells } from './model.js';
import { ERR, evaluateFormula, formulaReferences, parseFormula } from './formula.js';

export const COORDINATE_WALK = 4096;   // a range up to this many cells is walked cell by cell, blanks included
const COLUMN_FROM = 20000;             // a tab of this many cells and more: its large ranges read the columns' kept values

const COLS = [];
const letters = (col) => COLS[col] || (COLS[col] = colName(col));

/** What a tab's cells show - see the header. */
export class TabValues {
  constructor(tab, formulas) { this.tab = tab; this.formulas = formulas; }
  get(key) {
    const node = this.formulas.get(key);
    if (node !== undefined) return node.value;
    const cell = this.tab.cells[key];
    return cell === undefined ? undefined : cell.v;
  }
  has(key) { return this.get(key) !== undefined; }
  * [Symbol.iterator]() {
    const cells = this.tab.cells;
    for (const key in cells) {
      const node = this.formulas.get(key);
      const value = node !== undefined ? node.value : cells[key].v;
      if (value !== undefined) yield [key, value];
    }
  }
  entries() { return this[Symbol.iterator](); }
  * keys() { for (const [key] of this) yield key; }
  forEach(fn) { for (const [key, value] of this) fn(value, key, this); }
  /** How many cells have a value (walks the tab: for a test, not for a render). */
  get size() { let n = 0; for (const _ of this) n += 1; return n; }
  /** A plain Map of it (what computeSheet answers). */
  toMap() { return new Map(this); }
}

const add = (map, key, node) => { const list = map.get(key); if (list === undefined) map.set(key, [node]); else list.push(node); };
const drop = (map, key, match) => {
  const list = map.get(key);
  if (list === undefined) return;
  const at = list.findIndex(match);
  if (at >= 0) { list[at] = list[list.length - 1]; list.pop(); }
  if (!list.length) map.delete(key);
};

/**
 * The calculation of a sheet. `hint` (per tab, from whoever read the sheet and already walked its cells):
 * { formulas: [addresses of the formula cells], count: how many cells the tab has } - without it the cells are
 * walked here. The last argument is for tests: the sizes from which a range is walked another way.
 */
export function createCalc(sheet, hint = null, { coordinateWalk = COORDINATE_WALK, columnFrom = COLUMN_FROM } = {}) {
  let tabs = [];          // the sheet's tabs, as of the last build or update
  let names = new Map();  // lower-case name -> index
  let graph = [];         // per tab: { formulas, cellReaders, colRanges, formulaCols, columns, filled, circ }
  let stamp = 0;
  const calc = { sheet: null, values: [], update, stats: { evaluated: 0, rebuilt: 0 } };

  const tabByName = (name) => { const index = names.get(String(name).toLowerCase()); return index === undefined ? -1 : index; };
  const valueOf = (t, key) => {
    const g = graph[t];
    if (g.formulas.size) { const node = g.formulas.get(key); if (node !== undefined) return node.value === undefined ? null : node.value; }
    const cell = tabs[t].cells[key];
    return cell === undefined || cell.v === undefined ? null : cell.v;
  };
  const eachInRange = (t, r1, c1, r2, c2, fn) => {
    const tab = tabs[t]; const g = graph[t];
    const lastRow = Math.min(r2, tab.rows - 1); const lastCol = Math.min(c2, tab.cols - 1);
    if (lastRow < r1 || lastCol < c1) return;
    const area = (lastRow - r1 + 1) * (lastCol - c1 + 1);
    const cells = tab.cells;
    if (area <= coordinateWalk) {
      for (let row = r1; row <= lastRow; row++) for (let col = c1; col <= lastCol; col++) fn(valueOf(t, letters(col) + (row + 1)), row, col);
      return;
    }
    // a large range of a tab with many cells: by the columns' values, kept row by row (`columnOf`) - reading a
    // cell there is reading an array, where the cell's address would have to be made and looked up
    if (g.filled >= columnFrom) {
      const columns = [];
      for (let col = c1; col <= lastCol; col++) columns.push(columnOf(t, col));
      const width = columns.length;
      if (width === 1) {
        const column = columns[0];
        const end = Math.min(lastRow, column.length - 1);
        for (let row = r1; row <= end; row++) { const v = column[row]; if (v !== undefined) fn(v, row, c1); }
        return;
      }
      for (let row = r1; row <= lastRow; row++) {
        for (let i = 0; i < width; i++) { const v = columns[i][row]; if (v !== undefined) fn(v, row, c1 + i); }
      }
      return;
    }
    // a large range: its filled cells only, in reading order - by the coordinates when most of them are filled,
    // else by the tab's cells (sorted: the order they were written in is not the order they are read in)
    if (area <= g.filled * 4 + coordinateWalk) {
      const width = lastCol - c1 + 1;
      for (let row = r1; row <= lastRow; row++) {
        const n = row + 1;
        for (let i = 0; i < width; i++) { const v = valueOf(t, letters(c1 + i) + n); if (v !== null) fn(v, row, c1 + i); }
      }
      return;
    }
    const hits = [];
    for (const key in cells) {
      const at = parseKey(key);
      if (!at || at.row < r1 || at.row > lastRow || at.col < c1 || at.col > lastCol) continue;
      const v = valueOf(t, key);
      if (v !== null) hits.push({ v, row: at.row, col: at.col });
    }
    hits.sort((a, b) => a.row - b.row || a.col - b.col);
    for (const hit of hits) fn(hit.v, hit.row, hit.col);
  };
  /**
   * The values of one column of a tab, row by row (undefined: blank) - made when a large range first reads the
   * column, and kept true from then on: a cell that changes (update) and a formula that gets its value (setValue)
   * are written into it.
   */
  const columnOf = (t, col) => {
    const g = graph[t];
    let column = g.columns.get(col);
    if (column !== undefined) return column;
    const tab = tabs[t]; const cells = tab.cells;
    const name = letters(col);
    column = new Array(tab.rows);
    const plain = g.formulas.size === 0 || !g.formulaCols.has(col);
    for (let row = 0; row < tab.rows; row++) {
      const key = name + (row + 1);
      const cell = cells[key];
      if (cell === undefined) continue;
      let v = cell.v;
      if (!plain) { const node = g.formulas.get(key); if (node !== undefined) v = node.value; }
      if (v !== undefined && v !== null) column[row] = v;
    }
    g.columns.set(col, column);
    return column;
  };
  /** A formula's value: on its node, and in its column's values when they are kept. */
  const setValue = (node, value) => {
    node.value = value;
    const g = graph[node.t];
    if (g.columns.size) { const column = g.columns.get(node.col); if (column !== undefined) column[node.row] = value === null ? undefined : value; }
  };
  const contexts = [];
  const contextOf = (t) => contexts[t] || (contexts[t] = { tab: t, tabByName, valueAt: (tt, row, col) => valueOf(tt, cellKey(row, col)), eachInRange });

  // --- the graph ----------------------------------------------------------------------------------------------
  /** What a formula reads, with the tabs resolved: [{ t, r1, c1, r2, c2 }] (a reference to a tab that does not exist reads nothing). */
  const refsOf = (node) => {
    const refs = [];
    if (!node.ast) return refs;
    formulaReferences(node.ast, (ref) => {
      const t = ref.sheet === null || ref.sheet === undefined ? node.t : tabByName(ref.sheet);
      if (t >= 0) refs.push({ t, r1: ref.r1, c1: ref.c1, r2: ref.r2, c2: ref.c2 });
    });
    return refs;
  };
  const register = (node) => {
    const g = graph[node.t];
    g.formulas.set(node.key, node);
    g.formulaCols.set(node.col, (g.formulaCols.get(node.col) || 0) + 1);
    node.refs = refsOf(node);
    for (const ref of node.refs) {
      const to = graph[ref.t];
      if (ref.r1 === ref.r2 && ref.c1 === ref.c2) add(to.cellReaders, letters(ref.c1) + (ref.r1 + 1), node);
      else for (let col = ref.c1; col <= ref.c2; col++) add(to.colRanges, col, { r1: ref.r1, r2: ref.r2, node });
    }
  };
  const unregister = (node) => {
    const g = graph[node.t];
    g.formulas.delete(node.key);
    const left = (g.formulaCols.get(node.col) || 1) - 1;
    if (left > 0) g.formulaCols.set(node.col, left); else g.formulaCols.delete(node.col);
    if (node.circ) { node.circ = false; g.circ -= 1; }
    for (const ref of node.refs) {
      const to = graph[ref.t];
      if (ref.r1 === ref.r2 && ref.c1 === ref.c2) drop(to.cellReaders, letters(ref.c1) + (ref.r1 + 1), (n) => n === node);
      else for (let col = ref.c1; col <= ref.c2; col++) drop(to.colRanges, col, (entry) => entry.node === node && entry.r1 === ref.r1 && entry.r2 === ref.r2);
    }
    node.gone = true;
  };
  /** The formulas that read the cell (t, row, col): fn(node) for each - one that reads it twice is given twice. */
  const readersOf = (t, row, col, key, fn) => {
    const g = graph[t];
    const direct = g.cellReaders.get(key);
    if (direct !== undefined) for (let i = 0; i < direct.length; i++) fn(direct[i]);
    const ranges = g.colRanges.get(col);
    if (ranges !== undefined) for (let i = 0; i < ranges.length; i++) { const entry = ranges[i]; if (row >= entry.r1 && row <= entry.r2) fn(entry.node); }
  };
  /** The formulas inside what a formula reads: fn(other) - one may be given more than once. */
  const formulasRead = (node, fn) => {
    for (const ref of node.refs) {
      const g = graph[ref.t];
      if (g.formulas.size === 0) continue;
      if (ref.r1 === ref.r2 && ref.c1 === ref.c2) { const other = g.formulas.get(letters(ref.c1) + (ref.r1 + 1)); if (other !== undefined) fn(other); continue; }
      // (a column without formulas holds none to wait for: SUM(A:A) over a column of numbers costs nothing here)
      let any = false;
      const lastCol = Math.min(ref.c2, tabs[ref.t].cols - 1);
      for (let col = ref.c1; col <= lastCol && !any; col++) any = g.formulaCols.has(col);
      if (!any) continue;
      const lastRow = Math.min(ref.r2, tabs[ref.t].rows - 1);
      const area = (lastRow - ref.r1 + 1) * (lastCol - ref.c1 + 1);
      if (area <= 0) continue;
      if (area <= g.formulas.size) {
        for (let row = ref.r1; row <= lastRow; row++) for (let col = ref.c1; col <= lastCol; col++) { const other = g.formulas.get(letters(col) + (row + 1)); if (other !== undefined) fn(other); }
      } else {
        for (const other of g.formulas.values()) if (other.row >= ref.r1 && other.row <= ref.r2 && other.col >= ref.c1 && other.col <= ref.c2) fn(other);
      }
    }
  };
  const makeNode = (t, key, at, text) => ({ t, key, row: at.row, col: at.col, ast: parseFormula(text), value: undefined, refs: [], stamp: 0, waiting: 0, outs: null, mark: null, circ: false, gone: false });

  // --- evaluation ---------------------------------------------------------------------------------------------
  const setCirc = (node, on) => { if (node.circ !== on) { node.circ = on; graph[node.t].circ += on ? 1 : -1; } };
  /** Does the formula read a formula that is on a cycle, or reads one (among those NOT being evaluated now: they are final)? */
  const readsCirc = (node) => {
    let any = false;
    for (const ref of node.refs) if (graph[ref.t].circ > 0) { any = true; break; }
    if (!any) return false;
    let found = false;
    formulasRead(node, (other) => { if (other.circ) found = true; });
    return found;
  };
  const evaluateNode = (node) => {
    calc.stats.evaluated += 1;
    if (readsCirc(node)) { setValue(node, ERR.CIRC); setCirc(node, true); return; }
    setCirc(node, false);
    setValue(node, evaluateFormula(node.ast, contextOf(node.t)));
  };
  /** Evaluate the dirty formulas (each has `waiting`: how many dirty ones it reads, and `outs`: the dirty ones that read it). */
  const run = (dirty) => {
    const ready = [];
    for (const node of dirty) if (node.waiting === 0) ready.push(node);
    for (let i = 0; i < ready.length; i++) {
      const node = ready[i];
      evaluateNode(node);
      node.done = true;
      const outs = node.outs;
      for (let j = 0; j < outs.length; j++) { const out = outs[j]; out.waiting -= 1; if (out.waiting === 0) ready.push(out); }
    }
    // what never became free: a cycle, and what reads one
    for (const node of dirty) if (!node.done) { setValue(node, ERR.CIRC); setCirc(node, true); }
    for (const node of dirty) { node.outs = null; node.mark = null; }
  };

  function build(next, given) {
    calc.stats.rebuilt += 1;
    tabs = next.tabs;
    names = new Map(tabs.map((tab, index) => [tab.name.toLowerCase(), index]));
    graph = tabs.map(() => ({ formulas: new Map(), cellReaders: new Map(), colRanges: new Map(), formulaCols: new Map(), columns: new Map(), filled: 0, circ: 0 }));
    contexts.length = 0;
    const nodes = [];
    tabs.forEach((tab, t) => {
      const g = graph[t];
      const known = given && given[t] && Array.isArray(given[t].formulas) ? given[t] : null;
      const take = (key) => {
        const cell = tab.cells[key];
        if (!isFormulaCell(cell)) return;
        const at = parseKey(key);
        if (at) nodes.push(makeNode(t, key, at, cell.v));
      };
      if (known) { for (const key of known.formulas) take(key); g.filled = Number.isFinite(known.count) ? known.count : usedCells(tab); }
      else { let n = 0; for (const key in tab.cells) { n += 1; take(key); } g.filled = n; }
    });
    for (const node of nodes) register(node);
    // every formula is dirty: who waits for whom, from what each one reads
    stamp += 1;
    for (const node of nodes) { node.waiting = 0; node.outs = []; node.done = false; node.mark = null; }
    for (const node of nodes) formulasRead(node, (other) => { if (other.mark !== node) { other.mark = node; other.outs.push(node); node.waiting += 1; } });
    run(nodes);
  }

  /** The same tabs, in the same places, under the same names? (else what the formulas name may have changed) */
  const sameTabs = (next) => next.tabs.length === tabs.length && next.tabs.every((tab, i) => tab.id === tabs[i].id && tab.name === tabs[i].name);

  function update(next, changes, given = null) {
    if (changes === null || changes === undefined || !sameTabs(next)) build(next, given);
    else {
      tabs = next.tabs;
      stamp += 1;
      const dirty = [];
      const queue = [];
      const touch = (node) => {
        if (node.stamp === stamp || node.gone) return;
        node.stamp = stamp; node.waiting = 0; node.outs = []; node.done = false; node.mark = null;
        dirty.push(node); queue.push(node);
      };
      const seeds = [];
      for (const change of changes) {
        const t = change.tab; const tab = tabs[t]; const g = graph[t];
        if (!tab || !g) continue;
        if (Number.isFinite(change.count)) g.filled = change.count;
        for (const key of change.keys) {
          const at = parseKey(key);
          if (!at) continue;
          const old = g.formulas.get(key);
          const cell = tab.cells[key];
          if (old !== undefined) unregister(old);
          let node = null;
          if (isFormulaCell(cell)) { node = makeNode(t, key, at, cell.v); register(node); }
          // (the column's kept values: the cell as it is now - a formula's value follows when it is evaluated)
          if (g.columns.size) { const column = g.columns.get(at.col); if (column !== undefined) column[at.row] = node || cell === undefined || cell.v === null ? undefined : cell.v; }
          seeds.push({ t, key, row: at.row, col: at.col, node });
        }
      }
      for (const seed of seeds) {
        if (seed.node) touch(seed.node);
        else readersOf(seed.t, seed.row, seed.col, seed.key, touch);
      }
      for (let i = 0; i < queue.length; i++) {
        const node = queue[i];
        readersOf(node.t, node.row, node.col, node.key, (reader) => {
          touch(reader);
          if (reader.gone) return;
          if (reader.mark !== node) { reader.mark = node; reader.waiting += 1; node.outs.push(reader); }
        });
      }
      run(dirty);
    }
    calc.sheet = next;
    calc.values = tabs.map((tab, t) => new TabValues(tab, graph[t].formulas));
    return calc;
  }

  build(sheet, hint);
  calc.sheet = sheet;
  calc.values = tabs.map((tab, t) => new TabValues(tab, graph[t].formulas));
  return calc;
}

/**
 * Recalculate a whole sheet: { values } - one Map per tab, cell address -> value (a number, text, true / false, or
 * a FormulaError). A cell that is not in its Map is blank.
 */
export function computeSheet(sheet) {
  return { values: createCalc(sheet).values.map((view) => view.toMap()) };
}
