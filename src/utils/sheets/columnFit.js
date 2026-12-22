/**
 * "Fit to content" of a Sheet's columns: a double click on the border between two column letters makes the
 * column as wide as the widest thing it shows - the gesture of the sidebars' resize handle
 * (src/components/ResizableSidebar.jsx: a double click fits the widest name), within the limits a drag has.
 * A sidebar measures the names that are in the page; a sheet's rows are windowed (only those in view are in
 * the page), so here the widths come from the MODEL: every filled cell of the column, in view or not.
 *
 *   fitColumnWidths(tab, values, cols, how)   Map(col -> the width its content needs, in rendered px, the
 *                                             cell's padding included). A column with no filled cell is NOT
 *                                             in the answer: there is nothing to fit, it stays as it is.
 *   createTextMeasure(grid)                   `how` for a grid in the page: its fonts, its padding, a canvas
 *                                             and one measuring element (see below); call `.done()` after.
 *
 * What a cell asks for:
 *   - the text it SHOWS (formatValue: a formula's result, a number in its format), in its own weight and style;
 *   - a cell of several lines (line breaks typed with Option/Alt+Enter): its LONGEST line - with or without
 *     Wrap text;
 *   - a cell with Wrap text and no line break of its own shows all of its text already, broken within the
 *     column: it never makes the column WIDER (a paragraph would take it to the limit and undo the wrapping),
 *     and it asks for its text's width when that is less than the column has now. Spreadsheet programs do
 *     the same;
 *   - a cell of the filter's header row: the room of its dropdown button too.
 * A merged cell is skipped: its text has the room of the whole merge, not of one column.
 * The column letter is counted as well. Rows a filter hides, and rows the person hid, count: they are the
 * column's content. (A hidden COLUMN is never fitted: the grid does not ask for it.)
 *
 * `how`: { rank(text, style), exact(text, style), widthOf(col), header(col), pad, filterPad } - `style` is 0,
 * 1 (bold), 2 (italic) or 3; `rank` is cheap and is asked for every distinct line (a canvas's measureText),
 * `exact` only for the widest line of each style of a column (the page's own layout: at most four per
 * column), so a sheet of a hundred thousand rows is measured without laying anything out per cell.
 */
import { colName, parseKey } from './model.js';
import { formatValue } from './format.js';
import { mergeAt } from './merges.js';

const styleOf = (cell) => (cell.b === 1 ? 1 : 0) + (cell.i === 1 ? 2 : 0);

export function fitColumnWidths(tab, values, cols, how) {
  const wanted = cols instanceof Set ? cols : new Set(cols);
  const found = new Map();   // col -> { free: [per style: { line, width, extra }], wrapped: [the same] }
  const ranked = [new Map(), new Map(), new Map(), new Map()];
  const rank = (line, style) => {
    let w = ranked[style].get(line);
    if (w === undefined) { w = how.rank(line, style); ranked[style].set(line, w); }
    return w;
  };
  const filter = tab.filter || null;
  for (const key of Object.keys(tab.cells)) {
    const cell = tab.cells[key];
    if (cell.v === undefined) continue;
    const at = parseKey(key);
    if (!at || !wanted.has(at.col)) continue;
    if (tab.merges && mergeAt(tab, at.row, at.col)) continue;   // (a merged cell has the room of its merge: skipped, as spreadsheet programs skip it)
    const text = formatValue(values.get(key), cell);
    if (text === '') continue;
    let entry = found.get(at.col);
    if (!entry) { entry = { free: [null, null, null, null], wrapped: [null, null, null, null] }; found.set(at.col, entry); }
    const style = styleOf(cell);
    const extra = filter && at.row === filter.row && at.col >= filter.c1 && at.col <= filter.c2 ? how.filterPad : 0;
    const several = text.includes('\n');
    const list = cell.w === 1 && !several ? entry.wrapped : entry.free;
    for (const line of several ? text.split('\n') : [text]) {
      if (line === '') continue;
      const width = rank(line, style) + extra;
      if (!list[style] || width > list[style].width) list[style] = { line, width, extra };
    }
  }
  const widest = (list) => { let most = 0; list.forEach((best, style) => { if (best) most = Math.max(most, how.exact(best.line, style) + best.extra); }); return most; };
  const answer = new Map();
  for (const [col, entry] of found) {
    const free = widest(entry.free);
    const wrapped = entry.wrapped.some(Boolean) ? Math.min(widest(entry.wrapped), Math.max(0, how.widthOf(col) - how.pad)) : 0;
    answer.set(col, Math.ceil(Math.max(free, wrapped, how.header(col)) + how.pad));
  }
  return answer;
}

/**
 * The measures of a grid in the page (`grid`: the element of SheetGrid). The fonts and the padding are read
 * from the grid's own probe cell ([data-sheet-probe]) and a column letter, so the text size of Settings >
 * Accessibility is the one measured. `rank` is a canvas; `exact` is the grid's measuring element
 * ([data-sheet-fit]): one element, its text replaced. Null when the grid is not laid out.
 */
export function createTextMeasure(grid, { touch = false } = {}) {
  const probe = grid ? grid.querySelector('[data-sheet-probe]') : null;
  const ruler = grid ? grid.querySelector('[data-sheet-fit]') : null;
  if (!probe || !ruler) return null;
  const style = getComputedStyle(probe);
  const size = parseFloat(style.fontSize) || 14;
  const side = parseFloat(style.paddingLeft) || 0;
  const head = grid.querySelector('[data-header="col"]');
  const headStyle = head ? getComputedStyle(head) : null;
  const context = window.document.createElement('canvas').getContext('2d');
  const family = style.fontFamily || 'sans-serif';
  const fontOf = (weight, italic, px, fam = family) => `${italic ? 'italic ' : ''}${weight} ${px}px ${fam}`;
  const FONTS = [fontOf(400, false, size), fontOf(600, false, size), fontOf(400, true, size), fontOf(600, true, size)];
  const spacing = style.letterSpacing && style.letterSpacing !== 'normal' ? style.letterSpacing : '';
  let current = '';
  const setFont = (font) => { if (context && current !== font) { context.font = font; if (spacing && 'letterSpacing' in context) context.letterSpacing = spacing; current = font; } };
  const exact = (text, s) => {
    ruler.style.fontWeight = s & 1 ? '600' : '';
    ruler.style.fontStyle = s & 2 ? 'italic' : '';
    ruler.textContent = text;
    return ruler.getBoundingClientRect().width;
  };
  return {
    scale: size / 14,
    // (the cell's two sides, its right border, and a pixel for the rounding of the widths)
    pad: side * 2 + 2,
    // (the dropdown button of a filter's header cell: its right padding is pr-7, pr-11 on a phone, in place of px-2)
    filterPad: side * (touch ? 4.5 : 2.5),
    rank: context ? (text, s) => { setFont(FONTS[s]); return context.measureText(text).width; } : exact,
    exact,
    // (the letter is semibold when its column is selected: measured so)
    header: (col) => {
      if (!context || !headStyle) return 0;
      setFont(fontOf(600, false, parseFloat(headStyle.fontSize) || 12, headStyle.fontFamily || family));
      return context.measureText(colName(col)).width;
    },
    done: () => { ruler.textContent = ''; ruler.style.fontWeight = ''; ruler.style.fontStyle = ''; },
  };
}
