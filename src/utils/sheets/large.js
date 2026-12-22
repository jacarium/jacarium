/**
 * A LARGE sheet - hundreds of thousands of rows, millions of cells: what the editor does differently for one, so
 * that it opens, is edited and is saved without the window standing still.
 *
 *   LARGE_CELLS      from this many filled cells a sheet is "large": its cells are changed in place and undone
 *                    by patches (ops.js record), what is known of them is kept beside them (model.js
 *                    registerCells), and its text is written a moment after the last change, in steps
 *                    (serializeSteps), in place of once per change.
 *   opening          a text of Settings > Performance "Use a background thread from" characters and more, or a
 *                    sheet in Large document mode ("Large document mode starts at" lines/rows, or characters),
 *                    opens behind an "Opening sheet" notice (openingPlan): read on the background thread where
 *                    that is on (readSheetInBackground), after the notice was painted where it is not.
 *   undo             a large sheet keeps the steps as patches - up to UNDO.large.cells changed cells in all - and
 *                    at most UNDO.large.whole steps that replaced a tab's cells altogether (rows inserted or
 *                    deleted: each holds the tab as it was); in Large document mode fewer (UNDO.huge).
 *   the page         (DocumentsPage) asks for the text that is not written yet when it saves or leaves the sheet:
 *                    pendingSheets.
 */
import { SHEET_FORMAT, SHEET_VERSION, cellsMetaOf, chartOut, isFormulaCell, parseKey, readSheet, registerCells, sheetRowsOfText, usedCells } from './model.js';
import { performanceSettings } from '../performanceSettings.js';

export const LARGE_CELLS = 50000;
export const UNDO = Object.freeze({
  small: { steps: 100, cells: Infinity, whole: Infinity },
  large: { steps: 100, cells: 2000000, whole: 2 },
  huge: { steps: 30, cells: 1000000, whole: 1 },
});

/** How a sheet's text opens: { deferred: behind the notice, rows: what the notice says, background: on the thread, huge: Large document mode }. */
export function openingPlan(text, tuned = performanceSettings()) {
  if (typeof text !== 'string') return { deferred: false, rows: 0, background: false, huge: false };
  const long = text.length >= tuned.backgroundFromChars;
  // (the rows are read from the text only when it is long enough to have that many: a cell is ten characters at least)
  const rows = text.length >= Math.min(tuned.largeDocumentLines * 10, tuned.backgroundFromChars) ? sheetRowsOfText(text) : 0;
  const huge = isHuge(rows, text.length, tuned);
  return { deferred: long || huge, rows, background: (long || huge) && tuned.backgroundThread && typeof Worker !== 'undefined', huge };
}
/** Large document mode, for a sheet: by its rows, or by the length of its text. */
export const isHuge = (rows, chars, tuned = performanceSettings()) => rows >= tuned.largeDocumentLines || chars >= tuned.largeDocumentChars;

/** Is the sheet large (its tabs' cells registered)? */
export const isLargeSheet = (sheet) => !!sheet && sheet.tabs.some((tab) => cellsMetaOf(tab.cells) !== undefined);
/**
 * Make a sheet large when it is: registers its tabs' cells (one walk of those not known yet) and answers the
 * hints for the calculation (recalc.js createCalc) - or null when the sheet is small. `known`: per tab, what
 * whoever read the sheet already counted ({ formulas, count, rows, cols, tall }).
 */
export function survey(sheet, { known = null, force = false } = {}) {
  if (!sheet) return null;
  if (!force && !isLargeSheet(sheet)) {
    let cells = 0;
    for (let t = 0; t < sheet.tabs.length; t++) cells += known && known[t] ? known[t].count : usedCells(sheet.tabs[t]);
    if (cells < LARGE_CELLS) return null;
  }
  return sheet.tabs.map((tab, t) => {
    if (known && known[t]) { registerCells(tab, known[t]); return { formulas: known[t].formulas, count: known[t].count }; }
    const formulas = []; const tall = []; let count = 0; let rows = 0; let cols = 0;
    const cells = tab.cells;
    for (const key in cells) {
      const cell = cells[key];
      count += 1;
      if (cell.w === 1 || (typeof cell.v === 'string' && cell.v.includes('\n'))) tall.push(key);
      if (cell.v === undefined) continue;
      if (isFormulaCell(cell)) formulas.push(key);
      const at = parseKey(key);
      if (at.row >= rows) rows = at.row + 1;
      if (at.col >= cols) cols = at.col + 1;
    }
    registerCells(tab, { count, rows, cols, tall });
    return { formulas, count };
  });
}

// --- the text, in steps ---------------------------------------------------------------------------------------------
const CELL_ORDER = ['v', 't', 'b', 'i', 's', 'a', 'f', 'd', 'bd', 'w'];
const STEP_CELLS = 40000;
/**
 * serializeSheet(sheet), in steps: a generator that yields after every STEP_CELLS cells and answers the text
 * (the very text serializeSheet gives). The sheet must not change between the steps: whoever changes it drops
 * the generator and starts another.
 */
export function* serializeSteps(sheet, stepCells = STEP_CELLS) {
  const parts = [`{"format":${JSON.stringify(SHEET_FORMAT)},"version":${SHEET_VERSION},"active":${JSON.stringify(sheet.active || 0)},"tabs":[`];
  for (let t = 0; t < sheet.tabs.length; t++) {
    const tab = sheet.tabs[t];
    parts.push(`${t ? ',' : ''}{"id":${JSON.stringify(tab.id)},"name":${JSON.stringify(tab.name)},"rows":${tab.rows},"cols":${tab.cols},"cells":{`);
    let n = 0; let piece = ''; let first = true;
    const cells = tab.cells;
    for (const key in cells) {
      const cell = cells[key];
      // (a cell's keys in one order, as serializeSheet writes them)
      let out = '';
      for (let i = 0; i < CELL_ORDER.length; i++) { const name = CELL_ORDER[i]; const value = cell[name]; if (value !== undefined) out += `${out ? ',' : ''}"${name}":${JSON.stringify(value)}`; }
      piece += `${first ? '' : ','}"${key}":{${out}}`;
      first = false;
      if (++n % stepCells === 0) { parts.push(piece); piece = ''; yield null; }
    }
    parts.push(piece, '}');
    if (tab.widths && Object.keys(tab.widths).length) parts.push(`,"widths":${JSON.stringify(tab.widths)}`);
    if (tab.filter) parts.push(`,"filter":${JSON.stringify(tab.filter)}`);
    if (tab.hidden) parts.push(`,"hidden":${JSON.stringify(tab.hidden)}`);
    if (tab.merges && tab.merges.length) parts.push(`,"merges":${JSON.stringify(tab.merges)}`);
    if (tab.frozen) parts.push(`,"frozen":${JSON.stringify(tab.frozen)}`);
    if (tab.charts && tab.charts.length) parts.push(`,"charts":${JSON.stringify(tab.charts.map(chartOut))}`);
    parts.push('}');
  }
  parts.push(']}\n');
  return parts.join('');
}
/** The text of a sheet at once, by the same steps (what a save that cannot wait asks for). */
export function serializeNow(sheet) {
  const steps = serializeSteps(sheet, Infinity);
  for (;;) { const step = steps.next(); if (step.done) return step.value; }
}

// --- the text the page does not have yet ------------------------------------------------------------------------------
// A large sheet's text is written a moment after its last change. Until then the editor holds a change the page
// has not seen: `pendingSheets.take(key)` has the editor write the text now and answers it (null: nothing pends);
// `has(key)`: is there one. The key is the pane and the document ("left:<id>").
const pending = new Map();
export const pendingSheets = {
  set(key, take) { if (key) pending.set(key, take); },
  clear(key, take) { if (key && pending.get(key) === take) pending.delete(key); },
  has(key) { return pending.has(key); },
  take(key) { const take = pending.get(key); return take ? take() : null; },
};

// --- reading on the background thread ---------------------------------------------------------------------------------
let seq = 0;
/**
 * Read a sheet's text on the background thread: resolves { sheet, error, known } like readSheet (known: per tab
 * what was counted on the way - survey). The cells come back in pieces and are put together here piece by
 * piece, the window answering in between. Resolves null when there is no thread to be had (the caller reads the
 * text itself). `signal.cancelled` set: the answer is dropped and the thread let go.
 */
export function readSheetInBackground(text, signal = {}) {
  return new Promise((resolve) => {
    let worker;
    try { worker = new Worker(new URL('./sheetWorker.js', import.meta.url), { type: 'module' }); } catch { resolve(null); return; }
    const id = ++seq;
    const cells = [];
    const done = (answer) => { try { worker.terminate(); } catch { /* gone */ } resolve(answer); };
    worker.onerror = () => done(null);
    worker.onmessageerror = () => done(null);
    worker.onmessage = (event) => {
      const data = event.data;
      if (!data || data.id !== id) return;
      if (signal.cancelled) { done(null); return; }
      if (data.type === 'cells') {
        // (what the thread checked and wrote: read back as it is)
        const target = cells[data.tab] || (cells[data.tab] = {});
        try { Object.assign(target, JSON.parse(data.json)); } catch { done({ sheet: null, error: 'The sheet could not be read.', known: null }); }
      } else if (data.type === 'done') {
        const sheet = { ...data.sheet, tabs: data.sheet.tabs.map((tab, t) => ({ ...tab, cells: cells[t] || {} })) };
        done({ sheet, error: null, known: data.known });
      } else if (data.type === 'error') done({ sheet: null, error: data.message, known: null });
    };
    try { worker.postMessage({ id, text }); } catch { done(null); }
  });
}
/** Read a sheet's text here, as the thread would answer it. */
export function readSheetHere(text) {
  const { sheet, error } = readSheet(text);
  return { sheet, error, known: null };
}
