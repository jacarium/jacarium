/**
 * The background thread that reads a large sheet's text (large.js readSheetInBackground): the text is parsed and
 * checked here (model.js parseSheet - the strict reading every sheet goes through), and the sheet goes back as
 *   { type: 'cells', tab, json }   the tab's cells, PIECE_CELLS at a time, as JSON text (a text is handed over
 *                                  at once; an object of millions of cells would be copied cell by cell, on the
 *                                  window's thread)
 *   { type: 'done', sheet, known } the sheet without its cells, and per tab what was counted on the way: the
 *                                  formulas' addresses, the number of cells, the filled extent, the tall cells
 *   { type: 'error', message }     the text is not a sheet
 */
import { isFormulaCell, parseKey, parseSheet } from './model.js';

const PIECE_CELLS = 50000;

self.onmessage = (event) => {
  const { id, text } = event.data || {};
  let sheet;
  try { sheet = parseSheet(text); } catch (error) {
    self.postMessage({ id, type: 'error', message: (error && error.message) || 'The sheet could not be read.' });
    return;
  }
  const known = [];
  sheet.tabs.forEach((tab, t) => {
    const formulas = []; const tall = []; let count = 0; let rows = 0; let cols = 0;
    let piece = {}; let inPiece = 0;
    const cells = tab.cells;
    for (const key in cells) {
      const cell = cells[key];
      count += 1;
      piece[key] = cell;
      if (++inPiece === PIECE_CELLS) { self.postMessage({ id, type: 'cells', tab: t, json: JSON.stringify(piece) }); piece = {}; inPiece = 0; }
      if (cell.w === 1 || (typeof cell.v === 'string' && cell.v.includes('\n'))) tall.push(key);
      if (cell.v === undefined) continue;
      if (isFormulaCell(cell)) formulas.push(key);
      const at = parseKey(key);
      if (at.row >= rows) rows = at.row + 1;
      if (at.col >= cols) cols = at.col + 1;
    }
    if (inPiece) self.postMessage({ id, type: 'cells', tab: t, json: JSON.stringify(piece) });
    known.push({ formulas, count, rows, cols, tall });
  });
  self.postMessage({ id, type: 'done', sheet: { ...sheet, tabs: sheet.tabs.map((tab) => ({ ...tab, cells: null })) }, known });
};
