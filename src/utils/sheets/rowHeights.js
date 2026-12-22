/**
 * The heights of a Sheet tab's rows, for the windowed grid (src/utils/windowedRows.js takes a height per row and
 * gives the offsets): a row is one line high unless a cell of it shows several lines - text with line breaks, or
 * a cell with Wrap text whose text is broken within its column's width. Then the row is as high as its tallest
 * cell, MAX_LINES lines at most (the cell clips the rest).
 *
 *   tallCells(tab, values)      Map(row -> [{ col, text, wrap, bold, italic }]): the cells that may be taller
 *                               than a line (one walk of the tab's cells; every other row is one line and costs
 *                               nothing)
 *   createRowHeights()          the heights, kept between renders: heights(tall, unit, widthOf, measure) answers
 *                               Map(row -> height) for the rows that are taller than one line. A row is measured
 *                               again only when what its tall cells show, their widths or the text size changed;
 *                               the SAME Map comes back when no height changed (so the offsets are not rebuilt).
 *
 * `unit`: { row, line } - the height of a one-line row and of one line of text, in px. `measure(text, width,
 * { bold, italic })`: the height of a one-line row's cell holding the wrapped text (the grid measures it in the
 * page, in the cell's own font) - never called for a cell without Wrap text, whose lines are counted.
 */
import { cellsMetaOf, hiddenLines, parseKey } from './model.js';
import { mergeAt } from './merges.js';
import { formatValue } from './format.js';

export const MAX_LINES = 10;

/** The lines a text shows without wrapping (a final line break opens no line of its own). */
export const lineCount = (text) => { let n = 1; for (let i = 0; i < text.length - 1; i++) if (text.charCodeAt(i) === 10) n += 1; return n; };
/** Does the cell show more than one line, or may it (Wrap text)? */
export const isTallCell = (cell, value) => typeof value === 'string' ? (value.includes('\n') || (!!cell && cell.w === 1 && value !== '')) : (!!cell && cell.w === 1 && value !== undefined && value !== null);

export function tallCells(tab, values) {
  const byRow = new Map();
  // (a cell of a hidden column shows nothing: it makes no row taller)
  const hiddenCols = hiddenLines(tab, 'col').length ? new Set(hiddenLines(tab, 'col')) : null;
  // (a large sheet - model.js registerCells: the cells that are taller than a line are known, and only they are
  // looked at; there a formula's RESULT with a line break in it makes no row taller)
  const meta = cellsMetaOf(tab.cells);
  for (const key of (meta ? meta.tall : Object.keys(tab.cells))) {
    const cell = tab.cells[key];
    if (!cell || cell.v === undefined) continue;
    const value = values.get(key);
    if (!isTallCell(cell, value)) continue;
    const at = parseKey(key);
    if (!at || (hiddenCols && hiddenCols.has(at.col))) continue;
    // (a merged cell has the room of its merge: its lines make no row taller)
    if (tab.merges && mergeAt(tab, at.row, at.col)) continue;
    const entry = { col: at.col, text: formatValue(value, cell), wrap: cell.w === 1, bold: cell.b === 1, italic: cell.i === 1 };
    const list = byRow.get(at.row);
    if (list) list.push(entry); else byRow.set(at.row, [entry]);
  }
  return byRow;
}

export function createRowHeights() {
  let cache = new Map();   // row -> { signature, height }
  let answer = new Map();
  let unitKey = '';
  return function heights(tall, unit, widthOf, measure) {
    const key = `${unit.row}|${unit.line}`;
    if (key !== unitKey) { cache = new Map(); unitKey = key; }
    const next = new Map(); const result = new Map();
    const most = unit.row + (MAX_LINES - 1) * unit.line;
    let same = tall.size === cache.size;
    for (const [row, cells] of tall) {
      let signature = '';
      for (const cell of cells) signature += `${cell.col}\u0001${cell.wrap ? widthOf(cell.col) : ''}\u0001${cell.bold ? 'b' : ''}${cell.italic ? 'i' : ''}\u0001${cell.text}\u0002`;
      const old = cache.get(row);
      let height;
      if (old && old.signature === signature) height = old.height;
      else {
        height = unit.row;
        for (const cell of cells) {
          const lines = lineCount(cell.text);
          let h = unit.row + (Math.min(lines, MAX_LINES) - 1) * unit.line;
          if (cell.wrap && h < most) h = Math.max(h, Math.min(most, Math.ceil(measure(cell.text, widthOf(cell.col), cell)) || 0));
          if (h > height) height = h;
        }
        if (!old || old.height !== height) same = false;
      }
      next.set(row, { signature, height });
      if (height > unit.row) result.set(row, height);
    }
    cache = next;
    if (same && result.size === answer.size) return answer;
    answer = result;
    return answer;
  };
}
