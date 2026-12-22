/**
 * A shared Sheet on its way through this server.
 *
 * A document a client uploads to share (upload-document, POST /api/documents) may be a Sheet: `kind: 'sheet'`,
 * its `content` the sheet's JSON text (the app's src/utils/sheets/model.js - the same text a .jsheet file holds).
 * This server relays it to the other members like any shared document: a whole sheet per upload, the newest
 * upload winning on the receiving side (the documents' rule). There is no live channel for a sheet (Yjs carries
 * a document's text, not a grid).
 *
 * The payload is UNTRUSTED: before it is queued or relayed it is checked here against the model's own rules and
 * caps - the format and version, known keys only (sheet, tab, cell), cell addresses inside the limits, values
 * that are text / a finite number / true / false, flags, alignment, number format, decimals, borders, column
 * widths, the filter, the hidden rows and columns, the merged cells, the frozen row and column, the charts, the number of tabs and of filled cells, the size of the text. Nothing in it is evaluated:
 * a formula is a string to this server.
 *
 * tests/central-sheet-upload.test.mjs holds this check against the app's validator: the same verdict on the
 * same sheets.
 */

const { isPrototypeKey, hasControlCharacter } = require('./untrusted');

const SHEET_KIND = 'sheet';
const SHEET_FORMAT = 'jacarium-sheet';
const SHEET_VERSION = 1;
// The limits of a sheet's SHAPE are the app's (src/utils/sheets/model.js SHEET_LIMITS): a sheet has no size cap
// of its own there. What is checked here is only what is actually sent - a sheet that is shared - and that one
// is bounded by `maxBytes`, this server's own: the size of one record, the same 16 MB the home server keeps
// (backend/sync_store.py MAX_BODY_BYTES; the app does not send a larger one to either). Nothing larger is parsed.
const LIMITS = Object.freeze({ maxBytes: 16 * 1024 * 1024, maxTabs: 64, maxRows: 2097152, maxCols: 702, maxTabCells: 8300000, maxText: 32767, maxTabName: 31, maxMerges: 10000, maxMergedCells: 250000, maxCharts: 24, maxChartTitle: 100 });

const TOP_KEYS = new Set(['format', 'version', 'active', 'tabs']);
const TAB_KEYS = new Set(['id', 'name', 'rows', 'cols', 'cells', 'widths', 'filter', 'hidden', 'merges', 'frozen', 'charts']);
const CELL_KEYS = new Set(['v', 't', 'b', 'i', 's', 'a', 'f', 'd', 'bd', 'w']);
const ALIGN = new Set(['l', 'c', 'r']);
const FORMATS = new Set(['plain', 'currency', 'percent']);
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const flagOk = (value) => value === undefined || value === 1 || value === true || value === 0 || value === false;

/** 'AB' -> 27; -1 for what is no column. */
function columnIndex(name) {
  if (typeof name !== 'string' || !/^[A-Z]{1,3}$/.test(name)) return -1;
  let n = 0;
  for (let i = 0; i < name.length; i++) n = n * 26 + (name.charCodeAt(i) - 64);
  return n - 1;
}
/** Is 'F7' a cell inside the limits? */
function cellAddressOk(key) {
  const m = /^([A-Z]{1,3})([1-9][0-9]{0,6})$/.exec(key);
  if (!m) return false;
  const col = columnIndex(m[1]); const row = Number(m[2]) - 1;
  return col >= 0 && col < LIMITS.maxCols && row < LIMITS.maxRows;
}

function cellProblem(cell) {
  if (!isObject(cell)) return 'a cell is not an object';
  for (const key of Object.keys(cell)) if (!CELL_KEYS.has(key)) return 'a cell has an unknown key';
  const v = cell.v;
  if (v !== undefined && v !== null) {
    if (typeof v === 'number') { if (!Number.isFinite(v)) return 'a number is not finite'; }
    else if (typeof v === 'string') { if (v.length > LIMITS.maxText) return 'a cell\'s text is too long'; }
    else if (typeof v !== 'boolean') return 'a cell\'s value is not text, a number or true / false';
  }
  if (!flagOk(cell.t) || !flagOk(cell.b) || !flagOk(cell.i) || !flagOk(cell.s) || !flagOk(cell.w)) return 'a cell has a flag that is not 1';
  if (cell.a !== undefined && !ALIGN.has(cell.a)) return 'a cell has an unknown alignment';
  if (cell.f !== undefined && !FORMATS.has(cell.f)) return 'a cell has an unknown number format';
  if (cell.d !== undefined && (!Number.isInteger(cell.d) || cell.d < 0 || cell.d > 10)) return 'a cell\'s decimals are not 0 to 10';
  if (cell.bd !== undefined && (typeof cell.bd !== 'string' || !/^[trbl]{0,4}$/.test(cell.bd))) return 'a cell\'s borders do not name sides';
  return null;
}

function tabProblem(tab, names) {
  if (!isObject(tab)) return 'a tab is not an object';
  for (const key of Object.keys(tab)) if (!TAB_KEYS.has(key)) return 'a tab has an unknown key';
  if (typeof tab.name !== 'string') return 'a tab has no name';
  const name = hasControlCharacter(tab.name) ? '' : tab.name.trim();
  if (!name || name.length > LIMITS.maxTabName || /[[\]:*?/\\]/.test(name) || name.startsWith("'") || name.endsWith("'")) return 'a tab\'s name is not a usable name';
  if (names.has(name.toLowerCase())) return 'two tabs have the same name';
  names.add(name.toLowerCase());
  if (tab.id !== undefined && typeof tab.id !== 'string') return 'a tab\'s id is not text';
  if (tab.rows !== undefined && (!Number.isInteger(tab.rows) || tab.rows < 1 || tab.rows > LIMITS.maxRows)) return 'a tab\'s number of rows is out of range';
  if (tab.cols !== undefined && (!Number.isInteger(tab.cols) || tab.cols < 1 || tab.cols > LIMITS.maxCols)) return 'a tab\'s number of columns is out of range';
  if (tab.cells !== undefined) {
    if (!isObject(tab.cells)) return 'a tab\'s cells are not an object';
    let filled = 0;
    for (const key of Object.keys(tab.cells)) {
      if (isPrototypeKey(key) || !cellAddressOk(key)) return 'a cell address is not a cell';
      const problem = cellProblem(tab.cells[key]);
      if (problem) return problem;
      filled += 1;
      if (filled > LIMITS.maxTabCells) return 'a tab has more cells than a tab can hold';
    }
  }
  if (tab.widths !== undefined) {
    if (!isObject(tab.widths)) return 'a tab\'s column widths are not an object';
    for (const key of Object.keys(tab.widths)) {
      const col = columnIndex(key);
      if (isPrototypeKey(key) || col < 0 || col >= LIMITS.maxCols) return 'a column width names no column';
      if (typeof tab.widths[key] !== 'number' || !Number.isFinite(tab.widths[key])) return 'a column width is not a number';
    }
  }
  if (tab.filter !== undefined && tab.filter !== null) {
    const problem = filterProblem(tab.filter);
    if (problem) return problem;
  }
  if (tab.hidden !== undefined && tab.hidden !== null) {
    const problem = hiddenProblem(tab.hidden);
    if (problem) return problem;
  }
  if (tab.merges !== undefined && tab.merges !== null) {
    const problem = mergesProblem(tab.merges);
    if (problem) return problem;
  }
  if (tab.frozen !== undefined && tab.frozen !== null) {
    const problem = frozenProblem(tab.frozen);
    if (problem) return problem;
  }
  if (tab.charts !== undefined && tab.charts !== null) {
    const problem = chartsProblem(tab.charts);
    if (problem) return problem;
  }
  return null;
}

const CHART_TYPES = new Set(['bar', 'line', 'pie']);
const CHART_KEYS = new Set(['id', 'type', 'r1', 'c1', 'r2', 'c2', 'title', 'xLabel', 'yLabel', 'grow']);
/** A tab's charts: [{ id, type, r1, c1, r2, c2, title, xLabel, yLabel, grow }] - each a view of a range of its tab (src/utils/sheets/model.js readCharts). */
function chartsProblem(charts) {
  if (!Array.isArray(charts) || charts.length > LIMITS.maxCharts) return 'a tab\'s charts are not a list';
  const index = (value, most) => Number.isInteger(value) && value >= 0 && value < most;
  for (const c of charts) {
    if (!isObject(c) || Object.keys(c).some((k) => !CHART_KEYS.has(k))) return 'a chart is not understood';
    if (!CHART_TYPES.has(c.type)) return 'a chart is of an unknown type';
    if (!index(c.r1, LIMITS.maxRows) || !index(c.r2, LIMITS.maxRows) || !index(c.c1, LIMITS.maxCols) || !index(c.c2, LIMITS.maxCols) || c.r1 > c.r2 || c.c1 > c.c2) return 'a chart does not read a range of cells';
    if (c.id !== undefined && typeof c.id !== 'string') return 'a chart\'s id is not text';
    for (const key of ['title', 'xLabel', 'yLabel']) if (c[key] !== undefined && c[key] !== null && (typeof c[key] !== 'string' || c[key].length > LIMITS.maxChartTitle)) return key === 'title' ? 'a chart\'s name is not usable' : 'a chart\'s axis label is not usable';
    if (!flagOk(c.grow)) return 'a chart has a flag that is not 1';
  }
  return null;
}

/** A tab's frozen row and column: { row, col }, 0-based, each optional (src/utils/sheets/model.js readFrozen). */
function frozenProblem(frozen) {
  if (!isObject(frozen) || Object.keys(frozen).some((k) => k !== 'row' && k !== 'col')) return 'a tab\'s frozen row and column are not understood';
  const bad = (value, most) => value !== undefined && value !== null && (!Number.isInteger(value) || value < 0 || value >= most);
  if (bad(frozen.row, LIMITS.maxRows)) return 'a tab\'s frozen row is not a row';
  if (bad(frozen.col, LIMITS.maxCols)) return 'a tab\'s frozen column is not a column';
  return null;
}

/** A tab's merged cells: [{ r1, c1, r2, c2 }], 0-based and inclusive, more than one cell each, none overlapping (src/utils/sheets/model.js readMerges). */
function mergesProblem(merges) {
  if (!Array.isArray(merges) || merges.length > LIMITS.maxMerges) return 'a tab\'s merged cells are not a list';
  const taken = new Set(); let covered = 0;
  const index = (value, most) => Number.isInteger(value) && value >= 0 && value < most;
  for (const m of merges) {
    if (!isObject(m) || Object.keys(m).some((k) => k !== 'r1' && k !== 'c1' && k !== 'r2' && k !== 'c2')) return 'a merged cell is not understood';
    if (!index(m.r1, LIMITS.maxRows) || !index(m.r2, LIMITS.maxRows) || !index(m.c1, LIMITS.maxCols) || !index(m.c2, LIMITS.maxCols) || m.r1 > m.r2 || m.c1 > m.c2) return 'a merged cell is not a range of cells';
    if (m.r1 === m.r2 && m.c1 === m.c2) return 'a merged cell is a single cell';
    covered += (m.r2 - m.r1 + 1) * (m.c2 - m.c1 + 1);
    if (covered > LIMITS.maxMergedCells) return 'a tab\'s merged cells cover too many cells';
    for (let r = m.r1; r <= m.r2; r++) for (let c = m.c1; c <= m.c2; c++) { const at = r * LIMITS.maxCols + c; if (taken.has(at)) return 'two merged cells overlap'; taken.add(at); }
  }
  return null;
}

/** A tab's hidden rows and columns: { rows: [...], cols: [...] }, 0-based (src/utils/sheets/model.js readHidden). */
function hiddenProblem(hidden) {
  if (!isObject(hidden) || Object.keys(hidden).some((k) => k !== 'rows' && k !== 'cols')) return 'a tab\'s hidden rows and columns are not understood';
  const bad = (list, most) => list !== undefined && (!Array.isArray(list) || list.length > most || list.some((i) => !Number.isInteger(i) || i < 0 || i >= most));
  if (bad(hidden.rows, LIMITS.maxRows)) return 'a tab\'s hidden rows are not a list of rows';
  if (bad(hidden.cols, LIMITS.maxCols)) return 'a tab\'s hidden columns are not a list of columns';
  return null;
}

const FILTER_TEXT_OPS = new Set(['contains', 'notContains', 'equals']);
const FILTER_NUMBER_OPS = new Set(['eq', 'ne', 'gt', 'ge', 'lt', 'le', 'between']);
const FILTER_BLANK_OPS = new Set(['empty', 'notEmpty']);
/** A tab's filter: the first version's { col, q }, or { row, c1, c2, by: { column: { hidden, op, a, b } } } (src/utils/sheets/model.js). */
function filterProblem(f) {
  if (!isObject(f)) return 'a tab\'s filter is not understood';
  const column = (value) => Number.isInteger(value) && value >= 0 && value < LIMITS.maxCols;
  if (Object.prototype.hasOwnProperty.call(f, 'col') || Object.prototype.hasOwnProperty.call(f, 'q')) {
    if (Object.keys(f).some((k) => k !== 'col' && k !== 'q')) return 'a tab\'s filter is not understood';
    if (!column(f.col)) return 'a tab\'s filter names no column';
    if (typeof f.q !== 'string' || f.q.length > 200) return 'a tab\'s filter text is too long';
    return null;
  }
  if (Object.keys(f).some((k) => k !== 'row' && k !== 'c1' && k !== 'c2' && k !== 'by')) return 'a tab\'s filter is not understood';
  if (!Number.isInteger(f.row) || f.row < 0 || f.row >= LIMITS.maxRows) return 'a tab\'s filter names no header row';
  if (!column(f.c1) || !column(f.c2) || f.c1 > f.c2) return 'a tab\'s filter names no columns';
  if (f.by === undefined) return null;
  if (!isObject(f.by)) return 'a tab\'s filter is not understood';
  for (const key of Object.keys(f.by)) {
    const col = columnIndex(key);
    if (isPrototypeKey(key) || col < f.c1 || col > f.c2) return 'a tab\'s filter names a column outside it';
    const c = f.by[key];
    if (!isObject(c) || Object.keys(c).some((k) => k !== 'hidden' && k !== 'op' && k !== 'a' && k !== 'b')) return 'a filter criterion is not understood';
    if (c.hidden !== undefined && (!Array.isArray(c.hidden) || c.hidden.length > 10000 || c.hidden.some((v) => typeof v !== 'string' || v.length > LIMITS.maxText))) return 'a filter\'s hidden values are not a list of texts';
    const number = (v) => typeof v === 'number' && Number.isFinite(v);
    if (c.op === undefined) { if (c.a !== undefined || c.b !== undefined) return 'a filter criterion has a value without a condition'; }
    else if (FILTER_TEXT_OPS.has(c.op)) { if (typeof c.a !== 'string' || c.a.length > 200 || c.b !== undefined) return 'a filter condition\'s text is not usable'; }
    else if (FILTER_NUMBER_OPS.has(c.op)) { if (!number(c.a) || (c.op === 'between' ? !number(c.b) : c.b !== undefined)) return 'a filter condition\'s number is not usable'; }
    else if (FILTER_BLANK_OPS.has(c.op)) { if (c.a !== undefined || c.b !== undefined) return 'a filter condition has a value it does not take'; }
    else return 'a filter has an unknown condition';
  }
  return null;
}

/** What is wrong with a sheet's TEXT, or null. The answer names the rule, never a piece of the payload. */
function sheetTextProblem(text) {
  if (typeof text !== 'string') return 'its content is not text';
  if (text.length > LIMITS.maxBytes) return `it is larger than ${Math.round(LIMITS.maxBytes / (1024 * 1024))} MB, the largest sheet that can be shared`;
  let raw;
  try { raw = JSON.parse(text); } catch { return 'its content is not JSON'; }
  if (!isObject(raw)) return 'its content is not a sheet';
  if (raw.format !== SHEET_FORMAT) return 'its format is not a Jacarium sheet';
  if (!Number.isInteger(raw.version) || raw.version < 1) return 'it has no version';
  if (raw.version > SHEET_VERSION) return 'it was made by a newer version';
  for (const key of Object.keys(raw)) if (!TOP_KEYS.has(key)) return 'it has an unknown key';
  if (!Array.isArray(raw.tabs) || raw.tabs.length === 0) return 'it has no tabs';
  if (raw.tabs.length > LIMITS.maxTabs) return `it has more than ${LIMITS.maxTabs} tabs`;
  if (raw.active !== undefined && (!Number.isInteger(raw.active) || raw.active < 0)) return 'its open tab is not a tab';
  const names = new Set();
  for (const tab of raw.tabs) {
    const problem = tabProblem(tab, names);
    if (problem) return problem;
  }
  return null;
}

/**
 * The reason an uploaded document is refused for what it claims to be, or null. A document without a `kind` is
 * a document as before; `kind: 'sheet'` must carry a valid sheet; any other kind is not relayed.
 */
function documentKindProblem(document) {
  const kind = document ? document.kind : undefined;
  if (kind === undefined || kind === null) return null;
  if (kind !== SHEET_KIND) return 'Unknown kind of document';
  const problem = sheetTextProblem(document.content);
  return problem ? `The sheet cannot be shared: ${problem}` : null;
}

const isSheetUpload = (document) => !!document && document.kind === SHEET_KIND;

module.exports = { SHEET_KIND, LIMITS, sheetTextProblem, documentKindProblem, isSheetUpload };
