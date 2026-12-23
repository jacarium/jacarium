/**
 * A Sheet (a spreadsheet) as data: ONE model for both libraries of the Documents page.
 *
 *   Documents (Local Database)  a record of the documents table with `kind: 'sheet'`; its `content` is the text
 *                               serializeSheet() gives (so it is listed, categorised, searched, locked, moved to
 *                               another category, synchronised, exported and imported like any document);
 *   Files (File System)         a `.jsheet` file holding the very same text.
 *
 * The sheet document (JSON, versioned):
 *
 *   { "format": "jacarium-sheet", "version": 1, "active": 0,
 *     "tabs": [ { "id": "t1", "name": "Sheet1", "rows": 100, "cols": 26,
 *                 "cells": { "A1": { "v": "Cluster", "b": 1 }, "B2": { "v": 24 }, "B7": { "v": "=SUM(B2:B6)" } },
 *                 "widths": { "A": 180 },
 *                 "filter": { "row": 0, "c1": 0, "c2": 3, "by": { "B": { "hidden": ["beta"] }, "C": { "op": "gt", "a": 5 } } } } ] }
 *
 * A cell: `v` the raw value - a number, a boolean, or text; text that starts with "=" is a FORMULA unless the
 * cell says `t: 1` (text, whatever it looks like: what an import gives a cell beginning with = + - @, and what
 * typing a leading apostrophe gives). The looks: `b` bold, `i` italic, `s` strikethrough (1 when on), `a`
 * alignment ('l' | 'c' | 'r'), `f` number format ('plain' | 'currency' | 'percent'; none: numbers with thousands
 * separators), `d` decimals (0..10), `bd` borders (the sides, of "t", "r", "b", "l"), `w` wrap text (1 when on: long
 * text is broken into lines within the column's width and the row grows; a cell without it - every cell of a
 * sheet written before there was `w` - shows one line, or the lines its own line breaks make).
 *
 * The filter of a tab (one at most): `row` its header row, `c1`..`c2` its columns, and `by` what each column
 * shows - `hidden`: the displayed values that are filtered out ("" is a blank cell), and / or a condition `op`
 * with `a` (and `b` for "between"): text for contains / notContains / equals, numbers for eq ne gt ge lt le
 * between, nothing for empty / notEmpty. The rows it covers are the filled rows right under the header (to the
 * first empty row): src/utils/sheets/filter.js. The first version's filter, { "col": 0, "q": "alpha" } (rows
 * whose cell in one column contains a text, row 1 the header), is still read: it becomes the same filter in
 * this shape.
 *
 * Hidden rows and columns of a tab: `"hidden": { "rows": [4, 5], "cols": [2] }` (0-based; only what is hidden is
 * written, and a tab that hides nothing has no such key - every sheet written before there was one). They are
 * hidden by the person, apart from the rows the filter hides (those are computed from the filter, never kept):
 * a hidden row or column takes no room in the grid and is data like any other - formulas read it, an export
 * carries it.
 *
 * Merged cells of a tab: `"merges": [{ "r1": 1, "c1": 1, "r2": 3, "c2": 3 }]` (0-based, inclusive: B2:D4; none
 * overlap; a tab without merges has no such key). A merge shows the value and the looks of its upper-left cell;
 * the other cells it covers hold nothing (src/utils/sheets/merges.js).
 *
 * The frozen row and column of a tab: `"frozen": { "row": 0, "col": 1 }` (0-based; each on its own, one row and
 * one column at most; a tab that freezes nothing has no such key). A frozen row scrolls with the rest until it
 * reaches the top of the grid and stays there, under the column letters, while the rows after it scroll on under
 * it; a frozen column the same at the left, beside the row numbers. It is data like any other row or column; a
 * sort from a column's menu leaves it where it is (ops.js sortTarget).
 *
 * The charts of a tab: `"charts": [{ "id": "c1", "type": "bar", "r1": 0, "c1": 0, "r2": 9, "c2": 2, "title": "Nodes",
 * "xLabel": "Cluster", "yLabel": "Nodes", "grow": 1 }]` (a tab without charts has no such key). A chart is a VIEW of a range of its own tab, kept with the
 * sheet: `type` 'bar' | 'line' | 'pie'; `r1`..`c2` the range it reads (0-based, inclusive, as a merge's) - a
 * reference that follows its cells when rows or columns are inserted or deleted (ops.js restructure), as a
 * formula's does; `title` its NAME - the card's heading, its accessible name, its picture's file name (given when the chart is
 * made, changed by the person; two charts may share one; left out: the chart is named after what it draws);
 * `xLabel` / `yLabel` what is written along its axes (left out: nothing is; a pie has no axes and keeps them for
 * when it is bars or lines again); `grow` 1:
 * the range goes on down over the filled rows right under it, so rows added at the end of the table are drawn too
 * (src/utils/sheets/chart.js chartRange). What a chart draws is never kept: it is read from the cells' values
 * whenever they change. Charts are not part of a CSV or a workbook export.
 *
 * Everything that is read - a file of the folder, a database record that came through sync or an import, a
 * pasted document - goes through parseSheet(): untrusted input, so the number of tabs, the cells of a tab and
 * every key and value are checked, and what comes back is a fresh normalized copy (never the input's objects).
 * No part of a sheet is ever evaluated as code (formulas: src/utils/sheets/formula.js).
 */

export const SHEET_FORMAT = 'jacarium-sheet';
export const SHEET_VERSION = 1;
export const SHEET_EXTENSION = '.jsheet';
/** The `kind` of a Local Database record that is a sheet. */
export const SHEET_KIND = 'sheet';

// A sheet has no size of its own to stay under: like a document, it is as large as where it is kept can hold (and
// one over the home server's record size stays on its device - src/sync/syncEngine.js). What is limited here is the
// shape:
//   maxRows      2,097,152 (2^21: twice a workbook's 1,048,576) - the rows of ONE tab. Measured (the numbers are
//                with the commit that set this): a tab of 2,000,000 rows opens, scrolls to its last row, is edited
//                and saved; the address space beyond it buys nothing the memory could hold.
//   maxTabCells  8,300,000 filled cells in ONE tab - not a policy: a tab's cells are the properties of one
//                object, and the JavaScript engine holds 8,388,607 of them (2,000,000 rows of four columns, or
//                1,000,000 of eight). Refused with a message instead of the engine's error.
// What binds first is where the sheet is kept, exactly as for a document: the Local Database holds one record of
// about 127 MB (the browser's limit for one stored value - 1,000,000 rows of five columns are 114 MB; a save past
// it fails and says so: DocumentsPage sayRecordTooLarge), and a file in Files is read and written up to 32 MB
// (electron/fs-library.cjs LIMITS.maxFileBytes - about 300,000 rows of five columns).
export const SHEET_LIMITS = Object.freeze({
  maxTabs: 64,
  maxRows: 2097152,
  maxCols: 702,                 // A .. ZZ
  maxTabCells: 8300000,         // filled cells of one tab (see above)
  maxText: 32767,               // one cell's text (a formula's too)
  maxTabName: 31,               // what a workbook file accepts
  maxWidth: 1200,
  minWidth: 24,
  maxMerges: 10000,             // merged cells, in one tab
  maxMergedCells: 250000,       // the cells the merges of one tab cover together
  maxCharts: 24,                // charts, in one tab
  maxChartTitle: 100,           // a chart's name, and each of its axis labels
});
export const DEFAULT_ROWS = 100;
export const DEFAULT_COLS = 26;
export const DEFAULT_COL_WIDTH = 112;

export class SheetFormatError extends Error {
  constructor(message) { super(message); this.name = 'SheetFormatError'; }
}
const fail = (message) => { throw new SheetFormatError(message); };

// --- A1 addresses -----------------------------------------------------------------------------------------------
/** 0 -> 'A', 25 -> 'Z', 26 -> 'AA'. */
export function colName(index) {
  let n = index; let name = '';
  do { name = String.fromCharCode(65 + (n % 26)) + name; n = Math.floor(n / 26) - 1; } while (n >= 0);
  return name;
}
/** 'A' -> 0, 'AA' -> 26; -1 for what is not a column name. */
export function colIndex(name) {
  if (typeof name !== 'string' || !/^[A-Z]{1,3}$/.test(name)) return -1;
  let n = 0;
  for (let i = 0; i < name.length; i++) n = n * 26 + (name.charCodeAt(i) - 64);
  return n - 1;
}
/** (row 0, col 0) -> 'A1'. */
export const cellKey = (row, col) => `${colName(col)}${row + 1}`;
const KEY = /^([A-Z]{1,3})([1-9][0-9]{0,6})$/;
/** 'B7' -> { row: 6, col: 1 }; null for what is not an address inside the limits. */
export function parseKey(key) {
  const m = typeof key === 'string' ? KEY.exec(key) : null;
  if (!m) return null;
  const col = colIndex(m[1]); const row = Number(m[2]) - 1;
  if (col < 0 || col >= SHEET_LIMITS.maxCols || row >= SHEET_LIMITS.maxRows) return null;
  return { row, col };
}
/** 'A1' for one cell, 'A1:C4' for a range (corners in any order). */
export function rangeName(a, b = a) {
  const r1 = Math.min(a.row, b.row); const r2 = Math.max(a.row, b.row);
  const c1 = Math.min(a.col, b.col); const c2 = Math.max(a.col, b.col);
  return r1 === r2 && c1 === c2 ? cellKey(r1, c1) : `${cellKey(r1, c1)}:${cellKey(r2, c2)}`;
}

// --- cells ------------------------------------------------------------------------------------------------------
const ALIGN = new Set(['l', 'c', 'r']);
const FORMATS = new Set(['plain', 'currency', 'percent']);
const CELL_KEYS = new Set(['v', 't', 'b', 'i', 's', 'a', 'f', 'd', 'bd', 'w']);
const FLAG = (x) => x === 1 || x === true;

/** Is the cell's raw value a formula ("=..." and not marked as text)? */
export const isFormulaCell = (cell) => !!cell && typeof cell.v === 'string' && cell.v.length > 1 && cell.v[0] === '=' && cell.t !== 1;

/** One cell, checked and normalized; null for a cell with nothing in it (it is left out). */
function readCell(raw, where) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) fail(`${where}: a cell must be an object.`);
  for (const key of Object.keys(raw)) if (!CELL_KEYS.has(key)) fail(`${where}: unknown key "${String(key).slice(0, 24)}".`);
  const cell = {};
  if (raw.v !== undefined && raw.v !== null && raw.v !== '') {
    if (typeof raw.v === 'number') { if (!Number.isFinite(raw.v)) fail(`${where}: the number is not finite.`); cell.v = raw.v; }
    else if (typeof raw.v === 'boolean') cell.v = raw.v;
    else if (typeof raw.v === 'string') { if (raw.v.length > SHEET_LIMITS.maxText) fail(`${where}: the text is longer than ${SHEET_LIMITS.maxText} characters.`); cell.v = raw.v; }
    else fail(`${where}: the value must be text, a number or true / false.`);
  }
  if (raw.t !== undefined) { if (!FLAG(raw.t) && raw.t !== 0 && raw.t !== false) fail(`${where}: "t" must be 1.`); if (FLAG(raw.t) && typeof cell.v === 'string') cell.t = 1; }
  for (const flag of ['b', 'i', 's', 'w']) {
    if (raw[flag] === undefined) continue;
    if (!FLAG(raw[flag]) && raw[flag] !== 0 && raw[flag] !== false) fail(`${where}: "${flag}" must be 1.`);
    if (FLAG(raw[flag])) cell[flag] = 1;
  }
  if (raw.a !== undefined) { if (!ALIGN.has(raw.a)) fail(`${where}: the alignment must be "l", "c" or "r".`); cell.a = raw.a; }
  if (raw.f !== undefined) { if (!FORMATS.has(raw.f)) fail(`${where}: unknown number format.`); cell.f = raw.f; }
  if (raw.d !== undefined) { if (!Number.isInteger(raw.d) || raw.d < 0 || raw.d > 10) fail(`${where}: the decimals must be 0 to 10.`); cell.d = raw.d; }
  if (raw.bd !== undefined) {
    if (typeof raw.bd !== 'string' || !/^[trbl]{0,4}$/.test(raw.bd)) fail(`${where}: the borders must name sides (t, r, b, l).`);
    const sides = ['t', 'r', 'b', 'l'].filter((side) => raw.bd.includes(side)).join('');
    if (sides) cell.bd = sides;
  }
  return Object.keys(cell).length ? cell : null;
}

// eslint-disable-next-line no-control-regex
const cleanName = (name) => String(name).replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
/** Is this a name a tab may have? true, or the reason. (No [ ] : * ? / \ and no leading or trailing ': a workbook's rules.) */
export function tabNameProblem(name, others = []) {
  if (typeof name !== 'string') return 'The name must be text.';
  const trimmed = cleanName(name);
  if (!trimmed) return 'The name is empty.';
  if (trimmed.length > SHEET_LIMITS.maxTabName) return `The name is longer than ${SHEET_LIMITS.maxTabName} characters.`;
  if (/[[\]:*?/\\]/.test(trimmed)) return 'The name must not contain [ ] : * ? / \\';
  if (trimmed.startsWith("'") || trimmed.endsWith("'")) return 'The name must not start or end with an apostrophe.';
  if (others.some((other) => other.toLowerCase() === trimmed.toLowerCase())) return `There is already a tab named "${trimmed}".`;
  return null;
}
/** A free tab name: 'Sheet1', 'Sheet2', ... - or `wanted` made valid and unique ('Data', 'Data 2'). */
export function freeTabName(existing, wanted = '') {
  const taken = new Set(existing.map((n) => n.toLowerCase()));
  let base = cleanName(wanted).replace(/[[\]:*?/\\]/g, ' ').replace(/^'+|'+$/g, '').trim().slice(0, SHEET_LIMITS.maxTabName - 4);
  if (!base) { for (let n = 1; ; n++) if (!taken.has(`sheet${n}`)) return `Sheet${n}`; }
  if (!taken.has(base.toLowerCase())) return base;
  for (let n = 2; ; n++) if (!taken.has(`${base} ${n}`.toLowerCase())) return `${base} ${n}`;
}

const TAB_KEYS = new Set(['id', 'name', 'rows', 'cols', 'cells', 'widths', 'filter', 'hidden', 'merges', 'frozen', 'charts']);

// --- merged cells ---------------------------------------------------------------------------------------------------
/**
 * A tab's merged cells, checked and normalized: [{ r1, c1, r2, c2 }] (0-based, inclusive, more than one cell
 * each, none overlapping, in reading order) - null when there are none. Throws SheetFormatError.
 */
export function readMerges(raw, where = 'The merged cells') {
  if (!Array.isArray(raw) || raw.length > SHEET_LIMITS.maxMerges) fail(`${where} are not a list of at most ${SHEET_LIMITS.maxMerges}.`);
  const merges = []; const taken = new Set(); let covered = 0;
  for (const m of raw) {
    if (m === null || typeof m !== 'object' || Array.isArray(m)) fail(`${where}: one of them is not understood.`);
    for (const key of Object.keys(m)) if (key !== 'r1' && key !== 'c1' && key !== 'r2' && key !== 'c2') fail(`${where}: unknown key "${String(key).slice(0, 24)}".`);
    const index = (value, most) => Number.isInteger(value) && value >= 0 && value < most;
    if (!index(m.r1, SHEET_LIMITS.maxRows) || !index(m.r2, SHEET_LIMITS.maxRows) || !index(m.c1, SHEET_LIMITS.maxCols) || !index(m.c2, SHEET_LIMITS.maxCols) || m.r1 > m.r2 || m.c1 > m.c2) fail(`${where}: one of them is not a range of cells.`);
    if (m.r1 === m.r2 && m.c1 === m.c2) fail(`${where}: one of them is a single cell.`);
    covered += (m.r2 - m.r1 + 1) * (m.c2 - m.c1 + 1);
    if (covered > SHEET_LIMITS.maxMergedCells) fail(`${where} cover more than ${SHEET_LIMITS.maxMergedCells} cells.`);
    for (let r = m.r1; r <= m.r2; r++) for (let c = m.c1; c <= m.c2; c++) { const at = r * SHEET_LIMITS.maxCols + c; if (taken.has(at)) fail(`${where}: two of them overlap.`); taken.add(at); }
    merges.push({ r1: m.r1, c1: m.c1, r2: m.r2, c2: m.c2 });
  }
  if (!merges.length) return null;
  return merges.sort((a, b) => a.r1 - b.r1 || a.c1 - b.c1);
}

// --- charts -----------------------------------------------------------------------------------------------------------
export const CHART_TYPES = Object.freeze(['bar', 'line', 'pie']);
const CHART_KEYS = new Set(['id', 'type', 'r1', 'c1', 'r2', 'c2', 'title', 'xLabel', 'yLabel', 'grow']);
/** The texts a chart carries: its name and its axis labels (each one line, SHEET_LIMITS.maxChartTitle characters at most). */
export const CHART_TEXTS = Object.freeze(['title', 'xLabel', 'yLabel']);
const CHART_ID = /^[A-Za-z0-9_-]{1,40}$/;
/**
 * A tab's charts, checked and normalized: [{ id, type, r1, c1, r2, c2, title?, xLabel?, yLabel?, grow? }] in the order they are
 * listed - null when there are none. Throws SheetFormatError. A chart without a usable id, or with one another
 * chart of the tab has, is given one (as a tab is).
 */
export function readCharts(raw, where = 'The charts') {
  if (!Array.isArray(raw) || raw.length > SHEET_LIMITS.maxCharts) fail(`${where} are not a list of at most ${SHEET_LIMITS.maxCharts}.`);
  const charts = []; const ids = new Set();
  const index = (value, most) => Number.isInteger(value) && value >= 0 && value < most;
  raw.forEach((c, i) => {
    if (c === null || typeof c !== 'object' || Array.isArray(c)) fail(`${where}: one of them is not understood.`);
    for (const key of Object.keys(c)) if (!CHART_KEYS.has(key)) fail(`${where}: unknown key "${String(key).slice(0, 24)}".`);
    if (!CHART_TYPES.includes(c.type)) fail(`${where}: one of them is of an unknown type.`);
    if (c.id !== undefined && typeof c.id !== 'string') fail(`${where}: an id is not text.`);
    if (!index(c.r1, SHEET_LIMITS.maxRows) || !index(c.r2, SHEET_LIMITS.maxRows) || !index(c.c1, SHEET_LIMITS.maxCols) || !index(c.c2, SHEET_LIMITS.maxCols) || c.r1 > c.r2 || c.c1 > c.c2) fail(`${where}: one of them does not read a range of cells.`);
    const chart = { id: typeof c.id === 'string' && CHART_ID.test(c.id) ? c.id : `c${i + 1}`, type: c.type, r1: c.r1, c1: c.c1, r2: c.r2, c2: c.c2 };
    while (ids.has(chart.id)) chart.id = `${chart.id}_${i + 1}`.slice(-40);
    ids.add(chart.id);
    for (const key of CHART_TEXTS) {
      if (c[key] === undefined || c[key] === null) continue;
      if (typeof c[key] !== 'string' || c[key].length > SHEET_LIMITS.maxChartTitle) fail(`${where}: ${key === 'title' ? 'a name' : 'an axis label'} is not text of at most ${SHEET_LIMITS.maxChartTitle} characters.`);
      const text = cleanName(c[key]);
      if (text) chart[key] = text;
    }
    if (c.grow !== undefined) { if (!FLAG(c.grow) && c.grow !== 0 && c.grow !== false) fail(`${where}: "grow" must be 1.`); if (FLAG(c.grow)) chart.grow = 1; }
    charts.push(chart);
  });
  return charts.length ? charts : null;
}
let chartCounter = 0;
export const newChartId = () => `c${Date.now().toString(36)}${(chartCounter++).toString(36)}`;
const NO_CHARTS = Object.freeze([]);
/** The charts of a tab (an empty list when it has none). */
export const chartsOf = (tab) => (tab && tab.charts ? tab.charts : NO_CHARTS);

// --- hidden rows and columns ----------------------------------------------------------------------------------------
/**
 * A tab's hidden rows and columns, checked and normalized: { rows: [...], cols: [...] } (0-based, sorted, each
 * once; a list that is empty is left out) - null when nothing is hidden. Throws SheetFormatError.
 */
export function readHidden(raw, where = 'The hidden rows and columns') {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) fail(`${where} are not understood.`);
  for (const key of Object.keys(raw)) if (key !== 'rows' && key !== 'cols') fail(`${where}: unknown key "${String(key).slice(0, 24)}".`);
  const list = (value, most, what) => {
    if (value === undefined) return [];
    if (!Array.isArray(value) || value.length > most) fail(`${where}: the ${what} are not a list of at most ${most}.`);
    for (const index of value) if (!Number.isInteger(index) || index < 0 || index >= most) fail(`${where}: one of the ${what} is not one of a sheet's.`);
    return [...new Set(value)].sort((a, b) => a - b);
  };
  const rows = list(raw.rows, SHEET_LIMITS.maxRows, 'rows');
  const cols = list(raw.cols, SHEET_LIMITS.maxCols, 'columns');
  if (!rows.length && !cols.length) return null;
  return { ...(rows.length ? { rows } : {}), ...(cols.length ? { cols } : {}) };
}
/**
 * A tab's frozen row and column, checked: { row, col } (0-based, each left out when not frozen) - null when
 * nothing is frozen. Throws SheetFormatError.
 */
export function readFrozen(raw, where = 'The frozen row and column') {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) fail(`${where} are not understood.`);
  for (const key of Object.keys(raw)) if (key !== 'row' && key !== 'col') fail(`${where}: unknown key "${String(key).slice(0, 24)}".`);
  const one = (value, most, what) => {
    if (value === undefined || value === null) return null;
    if (!Number.isInteger(value) || value < 0 || value >= most) fail(`${where}: the ${what} is not one of a sheet's.`);
    return value;
  };
  const row = one(raw.row, SHEET_LIMITS.maxRows, 'row');
  const col = one(raw.col, SHEET_LIMITS.maxCols, 'column');
  if (row === null && col === null) return null;
  return { ...(row !== null ? { row } : {}), ...(col !== null ? { col } : {}) };
}
/** The frozen row (axis 'row') or column ('col') of a tab: its index, or -1 when none is frozen. */
export const frozenLine = (tab, axis) => { const at = tab && tab.frozen ? tab.frozen[axis === 'row' ? 'row' : 'col'] : undefined; return Number.isInteger(at) ? at : -1; };
const NONE = Object.freeze([]);
/** The hidden rows (axis 'row') or columns ('col') of a tab: a sorted list of indices (empty when none). */
export const hiddenLines = (tab, axis) => (tab && tab.hidden ? tab.hidden[axis === 'row' ? 'rows' : 'cols'] || NONE : NONE);

// --- the filter ---------------------------------------------------------------------------------------------------
export const FILTER_TEXT_OPS = Object.freeze(['contains', 'notContains', 'equals']);
export const FILTER_NUMBER_OPS = Object.freeze(['eq', 'ne', 'gt', 'ge', 'lt', 'le', 'between']);
export const FILTER_BLANK_OPS = Object.freeze(['empty', 'notEmpty']);
export const FILTER_LIMITS = Object.freeze({ maxHidden: 10000, maxText: 200 });
const FILTER_KEYS = new Set(['row', 'c1', 'c2', 'by']);
const CRITERION_KEYS = new Set(['hidden', 'op', 'a', 'b']);

/** One column's criterion, checked and normalized; null for one that filters nothing. */
function readCriterion(raw, where) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) fail(`${where} is not understood.`);
  for (const key of Object.keys(raw)) if (!CRITERION_KEYS.has(key)) fail(`${where}: unknown key "${String(key).slice(0, 24)}".`);
  const out = {};
  if (raw.hidden !== undefined) {
    if (!Array.isArray(raw.hidden) || raw.hidden.length > FILTER_LIMITS.maxHidden) fail(`${where}: the hidden values are not a list of at most ${FILTER_LIMITS.maxHidden}.`);
    const seen = new Set();
    for (const value of raw.hidden) {
      if (typeof value !== 'string' || value.length > SHEET_LIMITS.maxText) fail(`${where}: a hidden value is not text a cell can show.`);
      seen.add(value);
    }
    if (seen.size) out.hidden = [...seen];
  }
  if (raw.op !== undefined) {
    const number = (value, what) => { if (typeof value !== 'number' || !Number.isFinite(value)) fail(`${where}: ${what} must be a number.`); return value; };
    if (FILTER_TEXT_OPS.includes(raw.op)) {
      if (typeof raw.a !== 'string' || raw.a.length > FILTER_LIMITS.maxText) fail(`${where}: the text is missing or longer than ${FILTER_LIMITS.maxText} characters.`);
      if (raw.b !== undefined) fail(`${where}: one text only.`);
      if (raw.a !== '') { out.op = raw.op; out.a = raw.a; }
    } else if (FILTER_NUMBER_OPS.includes(raw.op)) {
      out.op = raw.op; out.a = number(raw.a, 'the value');
      if (raw.op === 'between') out.b = number(raw.b, 'the second value');
      else if (raw.b !== undefined) fail(`${where}: one value only.`);
    } else if (FILTER_BLANK_OPS.includes(raw.op)) {
      if (raw.a !== undefined || raw.b !== undefined) fail(`${where}: this condition takes no value.`);
      out.op = raw.op;
    } else fail(`${where}: unknown condition.`);
  } else if (raw.a !== undefined || raw.b !== undefined) fail(`${where}: a value without a condition.`);
  return Object.keys(out).length ? out : null;
}

/**
 * A tab's filter, checked and normalized (a fresh object). Throws SheetFormatError. `usedCols`: how many columns
 * the tab fills - what the first version's one-column filter covers.
 */
export function readFilter(f, where = 'The filter', usedCols = 0) {
  if (f === null || typeof f !== 'object' || Array.isArray(f)) fail(`${where} is not understood.`);
  const column = (value) => Number.isInteger(value) && value >= 0 && value < SHEET_LIMITS.maxCols;
  // the first version's filter: { col, q } - the rows whose cell in `col` contains `q`, under the header in row 1
  if ('col' in f || 'q' in f) {
    if (Object.keys(f).some((k) => k !== 'col' && k !== 'q')) fail(`${where} is not understood.`);
    if (!column(f.col)) fail(`${where}: its column is not a column.`);
    if (typeof f.q !== 'string' || f.q.length > FILTER_LIMITS.maxText) fail(`${where}: its text is too long.`);
    const q = f.q.trim();
    const filter = { row: 0, c1: 0, c2: Math.max(f.col, usedCols - 1) };
    if (q) filter.by = { [colName(f.col)]: { op: 'contains', a: q } };
    return filter;
  }
  for (const key of Object.keys(f)) if (!FILTER_KEYS.has(key)) fail(`${where}: unknown key "${String(key).slice(0, 24)}".`);
  if (!Number.isInteger(f.row) || f.row < 0 || f.row >= SHEET_LIMITS.maxRows) fail(`${where}: its header row is not a row.`);
  if (!column(f.c1) || !column(f.c2) || f.c1 > f.c2) fail(`${where}: its columns are not a range of columns.`);
  const filter = { row: f.row, c1: f.c1, c2: f.c2 };
  if (f.by !== undefined) {
    if (f.by === null || typeof f.by !== 'object' || Array.isArray(f.by)) fail(`${where}: "by" must be an object.`);
    // (the entries become the object's own properties in one step - Object.fromEntries defines them, it never
    // assigns under a name a file chose; and a name is a column's, 'A' to 'ZZZ', or the filter is refused)
    const by = [];
    for (const key of Object.keys(f.by)) {
      const col = colIndex(key);
      if (col < f.c1 || col > f.c2) fail(`${where}: "${String(key).slice(0, 24)}" is not one of its columns.`);
      const criterion = readCriterion(f.by[key], `${where}, column ${key}`);
      if (criterion) by.push([key, criterion]);
    }
    if (by.length) filter.by = Object.fromEntries(by);
  }
  return filter;
}
const TOP_KEYS = new Set(['format', 'version', 'active', 'tabs']);

function readTab(raw, index, names) {
  const where = `Tab ${index + 1}`;
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) fail(`${where} must be an object.`);
  for (const key of Object.keys(raw)) if (!TAB_KEYS.has(key)) fail(`${where}: unknown key "${String(key).slice(0, 24)}".`);
  const problem = tabNameProblem(raw.name, names);
  if (problem) fail(`${where}: ${problem}`);
  const name = cleanName(raw.name);
  const id = typeof raw.id === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(raw.id) ? raw.id : `t${index + 1}`;
  const size = (value, max, fallback, what) => {
    if (value === undefined) return fallback;
    if (!Number.isInteger(value) || value < 1 || value > max) fail(`${where}: ${what} must be 1 to ${max}.`);
    return value;
  };
  let rows = size(raw.rows, SHEET_LIMITS.maxRows, DEFAULT_ROWS, 'the number of rows');
  let cols = size(raw.cols, SHEET_LIMITS.maxCols, DEFAULT_COLS, 'the number of columns');
  const cells = {}; let filled = 0;
  const rawCells = raw.cells === undefined ? {} : raw.cells;
  if (rawCells === null || typeof rawCells !== 'object' || Array.isArray(rawCells)) fail(`${where}: "cells" must be an object.`);
  // (a cell is written under its own address: parseKey accepts 'A1' to 'ZZZ9999999' and nothing else, so
  // "__proto__", "constructor" or "prototype" end the reading on the next line and are never a name here)
  for (const key of Object.keys(rawCells)) {
    const at = parseKey(key);
    if (!at) fail(`${where}: "${String(key).slice(0, 24)}" is not a cell address.`);
    const cell = readCell(rawCells[key], `${where}, ${key}`);
    if (!cell) continue;
    filled += 1;
    if (filled > SHEET_LIMITS.maxTabCells) fail(`${where} has more than ${SHEET_LIMITS.maxTabCells.toLocaleString('en-US')} filled cells: more than one tab can hold.`);
    cells[key] = cell;
    if (at.row >= rows) rows = at.row + 1;
    if (at.col >= cols) cols = at.col + 1;
  }
  // (as the filter's columns: the widths are defined in one step, never assigned under a name a file chose)
  const widthOf = [];
  if (raw.widths !== undefined) {
    if (raw.widths === null || typeof raw.widths !== 'object' || Array.isArray(raw.widths)) fail(`${where}: "widths" must be an object.`);
    for (const key of Object.keys(raw.widths)) {
      const col = colIndex(key);
      if (col < 0 || col >= SHEET_LIMITS.maxCols) fail(`${where}: "${String(key).slice(0, 24)}" is not a column.`);
      const width = raw.widths[key];
      if (typeof width !== 'number' || !Number.isFinite(width)) fail(`${where}: the width of column ${key} must be a number.`);
      widthOf.push([key, Math.round(Math.min(SHEET_LIMITS.maxWidth, Math.max(SHEET_LIMITS.minWidth, width)))]);
    }
  }
  const widths = Object.fromEntries(widthOf);
  const tab = { id, name, rows, cols, cells, widths };
  if (raw.filter !== undefined && raw.filter !== null) {
    tab.filter = readFilter(raw.filter, `${where}: the filter`, usedExtent(tab).cols);
    if (tab.filter.row >= tab.rows) tab.rows = tab.filter.row + 1;
    if (tab.filter.c2 >= tab.cols) tab.cols = tab.filter.c2 + 1;
  }
  if (raw.merges !== undefined && raw.merges !== null) {
    const merges = readMerges(raw.merges, `${where}: the merged cells`);
    if (merges) {
      tab.merges = merges;
      for (const m of merges) {
        if (m.r2 >= tab.rows) tab.rows = m.r2 + 1;
        if (m.c2 >= tab.cols) tab.cols = m.c2 + 1;
        // (a merge shows its upper-left cell alone: what a file has in the cells it covers is left out)
        for (let r = m.r1; r <= m.r2; r++) for (let c = m.c1; c <= m.c2; c++) if (r !== m.r1 || c !== m.c1) delete tab.cells[cellKey(r, c)];
      }
    }
  }
  if (raw.hidden !== undefined && raw.hidden !== null) {
    // (what is hidden past the tab's last row or column hides nothing: it is left out)
    const hidden = readHidden(raw.hidden, `${where}: the hidden rows and columns`);
    const inside = hidden ? readHidden({ rows: (hidden.rows || []).filter((r) => r < tab.rows), cols: (hidden.cols || []).filter((c) => c < tab.cols) }) : null;
    if (inside) tab.hidden = inside;
  }
  if (raw.frozen !== undefined && raw.frozen !== null) {
    // (a frozen row or column past the tab's last one freezes nothing: it is left out)
    const frozen = readFrozen(raw.frozen, `${where}: the frozen row and column`);
    const inside = frozen ? readFrozen({ row: frozen.row < tab.rows ? frozen.row : undefined, col: frozen.col < tab.cols ? frozen.col : undefined }) : null;
    if (inside) tab.frozen = inside;
  }
  if (raw.charts !== undefined && raw.charts !== null) {
    const charts = readCharts(raw.charts, `${where}: the charts`);
    if (charts) tab.charts = charts;
  }
  return tab;
}

/** A checked, normalized copy of a sheet OBJECT. Throws SheetFormatError with what is wrong. */
export function validateSheet(raw) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) fail('A sheet must be a JSON object.');
  if (raw.format !== SHEET_FORMAT) fail('This is not a Jacarium sheet (its "format" is not "jacarium-sheet").');
  if (!Number.isInteger(raw.version) || raw.version < 1) fail('The sheet has no version.');
  if (raw.version > SHEET_VERSION) fail(`This sheet was made by a newer version of Jacarium (format ${raw.version}; this version reads ${SHEET_VERSION}).`);
  for (const key of Object.keys(raw)) if (!TOP_KEYS.has(key)) fail(`Unknown key "${String(key).slice(0, 24)}".`);
  if (!Array.isArray(raw.tabs) || raw.tabs.length === 0) fail('A sheet needs at least one tab.');
  if (raw.tabs.length > SHEET_LIMITS.maxTabs) fail(`The sheet has more than ${SHEET_LIMITS.maxTabs} tabs.`);
  const tabs = [];
  const ids = new Set();
  raw.tabs.forEach((rawTab, index) => {
    const tab = readTab(rawTab, index, tabs.map((t) => t.name));
    while (ids.has(tab.id)) tab.id = `${tab.id}_${index + 1}`.slice(-40);
    ids.add(tab.id);
    tabs.push(tab);
  });
  let active = 0;
  if (raw.active !== undefined) {
    if (!Number.isInteger(raw.active) || raw.active < 0) fail('"active" must be a tab\'s position.');
    active = Math.min(raw.active, tabs.length - 1);
  }
  return { format: SHEET_FORMAT, version: SHEET_VERSION, active, tabs };
}

/** The sheet of a text (a .jsheet file, a record's content). Throws SheetFormatError. */
export function parseSheet(text) {
  if (typeof text !== 'string') fail('A sheet must be text.');
  if (text.length < 4096 && !text.trim()) fail('The sheet is empty.');
  let raw;
  // (a RangeError: more cells in one tab than the engine gives an object - said as what it is)
  try { raw = JSON.parse(text); } catch (error) { fail(error instanceof RangeError ? `The sheet has more than ${SHEET_LIMITS.maxTabCells.toLocaleString('en-US')} filled cells in one tab: more than one tab can hold.` : 'The sheet is not valid JSON.'); }
  return validateSheet(raw);
}
/** { sheet } or { error } - for callers that show the reason instead of throwing. */
export function readSheet(text) {
  try { return { sheet: parseSheet(text), error: null }; } catch (error) { return { sheet: null, error: error instanceof SheetFormatError ? error.message : 'The sheet could not be read.' }; }
}
/** Is this text a sheet (cheaply: only what parses fully counts)? */
export function isSheetText(text) {
  if (typeof text !== 'string' || !text.includes(SHEET_FORMAT)) return false;
  return readSheet(text).sheet !== null;
}

/** The text of a sheet: what a .jsheet file and a record's content hold (stable key order, a final newline). */
const CELL_ORDER = ['v', 't', 'b', 'i', 's', 'a', 'f', 'd', 'bd', 'w'];
/** A chart as it is written: its keys in one order, what is not set left out. */
export const chartOut = (c) => ({ id: c.id, type: c.type, r1: c.r1, c1: c.c1, r2: c.r2, c2: c.c2, ...(c.title ? { title: c.title } : {}), ...(c.xLabel ? { xLabel: c.xLabel } : {}), ...(c.yLabel ? { yLabel: c.yLabel } : {}), ...(c.grow ? { grow: 1 } : {}) });
export function serializeSheet(sheet) {
  const tabs = sheet.tabs.map((tab) => {
    // (a cell's keys in one order, so the same sheet is always the same text - a file that is not rewritten for nothing)
    const cells = {};
    for (const key of Object.keys(tab.cells)) {
      const cell = tab.cells[key]; const ordered = {};
      for (const name of CELL_ORDER) if (cell[name] !== undefined) ordered[name] = cell[name];
      cells[key] = ordered;
    }
    const out = { id: tab.id, name: tab.name, rows: tab.rows, cols: tab.cols, cells };
    if (tab.widths && Object.keys(tab.widths).length) out.widths = tab.widths;
    if (tab.filter) out.filter = tab.filter;
    if (tab.hidden) out.hidden = tab.hidden;
    if (tab.merges && tab.merges.length) out.merges = tab.merges;
    if (tab.frozen) out.frozen = tab.frozen;
    if (tab.charts && tab.charts.length) out.charts = tab.charts.map(chartOut);
    return out;
  });
  return `${JSON.stringify({ format: SHEET_FORMAT, version: SHEET_VERSION, active: sheet.active || 0, tabs })}\n`;
}

let tabCounter = 0;
export const newTabId = () => `t${Date.now().toString(36)}${(tabCounter++).toString(36)}`;
export function emptyTab(name = 'Sheet1', { rows = DEFAULT_ROWS, cols = DEFAULT_COLS } = {}) {
  return { id: newTabId(), name, rows, cols, cells: {}, widths: {} };
}
export function emptySheet() {
  return { format: SHEET_FORMAT, version: SHEET_VERSION, active: 0, tabs: [emptyTab('Sheet1')] };
}
/** The text of a new, empty sheet. */
export const emptySheetText = () => serializeSheet(emptySheet());

// --- what is known of a tab's cells without walking them --------------------------------------------------------
// A tab of millions of cells is changed IN PLACE by the editor (ops.js record), and what would need a walk of
// all its cells on every change is kept beside the cells object instead: how many there are, the extent they
// fill, and which of them are taller than a line. Only for the cells objects it is registered for (the editor
// registers a large sheet's; nothing else does, and every other tab is walked as ever). The extent only grows
// while the cells are changed in place: after a deletion it may say more rows than are filled - never fewer.
const cellsMeta = new WeakMap();
/** Is this text taller than a line in a cell (a line break), or wrapped? (what rowHeights.js asks of a cell) */
const tallValue = (cell) => !!cell && (cell.w === 1 || (typeof cell.v === 'string' && cell.v.includes('\n')));
/** What is known of a cells object: { count, rows, cols, tall: Set of addresses } - or undefined. */
export const cellsMetaOf = (cells) => cellsMeta.get(cells);
/** Register (and answer) what is known of a tab's cells; walks them once unless `known` says it all. */
export function registerCells(tab, known = null) {
  const have = cellsMeta.get(tab.cells);
  if (have) return have;
  let meta;
  if (known && Number.isFinite(known.count) && Number.isFinite(known.rows) && Number.isFinite(known.cols) && Array.isArray(known.tall)) meta = { count: known.count, rows: known.rows, cols: known.cols, tall: new Set(known.tall) };
  else {
    meta = { count: 0, rows: 0, cols: 0, tall: new Set() };
    const cells = tab.cells;
    for (const key in cells) {
      const cell = cells[key];
      meta.count += 1;
      if (tallValue(cell)) meta.tall.add(key);
      if (cell.v === undefined) continue;
      const at = parseKey(key);
      if (at.row >= meta.rows) meta.rows = at.row + 1;
      if (at.col >= meta.cols) meta.cols = at.col + 1;
    }
  }
  cellsMeta.set(tab.cells, meta);
  return meta;
}
/** A cell of a registered cells object was put (cell) or removed (null); `had`: there was one before. */
export function noteCellPut(cells, key, cell, had) {
  const meta = cellsMeta.get(cells);
  if (!meta) return;
  if (cell && !had) meta.count += 1; else if (!cell && had) meta.count -= 1;
  if (tallValue(cell)) meta.tall.add(key); else if (meta.tall.size) meta.tall.delete(key);
  if (cell && cell.v !== undefined) {
    const at = parseKey(key);
    if (at) { if (at.row >= meta.rows) meta.rows = at.row + 1; if (at.col >= meta.cols) meta.cols = at.col + 1; }
  }
}
/** How many cells a tab has (known, or counted). */
export function usedCells(tab) {
  const meta = cellsMeta.get(tab.cells);
  if (meta) return meta.count;
  let n = 0;
  for (const _ in tab.cells) n += 1;
  return n;
}

/** The filled extent of a tab: { rows, cols } - 0, 0 when it is empty. */
export function usedExtent(tab) {
  const meta = cellsMeta.get(tab.cells);
  if (meta) return { rows: meta.rows, cols: meta.cols };
  let rows = 0; let cols = 0;
  for (const key of Object.keys(tab.cells)) {
    if (tab.cells[key].v === undefined) continue;
    const at = parseKey(key);
    if (at.row >= rows) rows = at.row + 1;
    if (at.col >= cols) cols = at.col + 1;
  }
  return { rows, cols };
}

// --- how large a sheet is ---------------------------------------------------------------------------------------
/**
 * The ROWS of a sheet, as its size is counted wherever a document's is counted in lines (Files: Auto save by
 * size, Large document mode): the rows of its tabs together - each tab's grid, what its row numbers go up to.
 * Not the filled rows: those can only be had by walking every cell, and the size is asked on every change; a
 * tab's row count is one number, kept with the tab, never less than its last filled row, and the same number is
 * in the sheet's text. (A tab's grid is at least 100 rows: nothing beside the thresholds, 20,000 and up.)
 */
export const sheetRows = (sheet) => (sheet && Array.isArray(sheet.tabs) ? sheet.tabs.reduce((n, tab) => n + (tab.rows || 0), 0) : 0);
/**
 * The same number read from a sheet's TEXT without parsing it: the "rows" of its tabs (in JSON text a quote inside
 * a cell's text is written \", so "rows": can only be a key; the hidden rows' key is followed by a list, not a
 * number). 0 for a text that is no sheet.
 */
export function sheetRowsOfText(text) {
  if (typeof text !== 'string' || !text.includes(SHEET_FORMAT)) return 0;
  // (by indexOf, not by a pattern: this is asked whenever the text changes, and a sheet's text may be 100 MB)
  let rows = 0;
  for (let at = text.indexOf('"rows":'); at >= 0; at = text.indexOf('"rows":', at + 7)) {
    let n = 0; let i = at + 7; let digits = 0;
    for (; digits < 9; i++, digits++) { const code = text.charCodeAt(i); if (code < 48 || code > 57) break; n = n * 10 + (code - 48); }
    const after = text.charCodeAt(i);
    if (digits >= 1 && digits <= 8 && (after === 44 || after === 125)) rows += n;
  }
  return rows;
}

// --- what a document is -----------------------------------------------------------------------------------------
const hasSheetExtension = (name) => typeof name === 'string' && name.toLowerCase().endsWith(SHEET_EXTENSION);
/** Is this document (a database record, a file, a tab's { id }) a sheet? A file: by its name; a record: by its kind. */
export function isSheetDocument(doc) {
  if (!doc) return false;
  if (typeof doc === 'string') return doc.startsWith('fs:') && hasSheetExtension(doc);
  if (typeof doc.id === 'string' && doc.id.startsWith('fs:')) return hasSheetExtension(doc.id);
  return doc.kind === SHEET_KIND;
}
/** 'capacity' -> 'capacity.jsheet' (a name that already has an extension is kept as typed). */
export function sheetFileName(name) {
  const trimmed = String(name || '').trim();
  if (!trimmed) return `Untitled${SHEET_EXTENSION}`;
  const dot = trimmed.lastIndexOf('.');
  return dot > 0 ? trimmed : `${trimmed}${SHEET_EXTENSION}`;
}
