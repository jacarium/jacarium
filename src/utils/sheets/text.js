/**
 * A Sheet as text for what READS documents as Markdown: Find in Files, the AI context and index, the command
 * palette's search, a PDF export. A sheet's stored content is JSON; these give its tabs as Markdown tables of
 * the values the cells show (a formula as its result), so a search finds "alpha" in a cell and never a JSON key.
 */
import { cellKey, hiddenLines, isSheetDocument, readSheet, usedExtent } from './model.js';
import { computeSheet } from './formula.js';
import { formatValue } from './format.js';

const escapeCell = (text, lineBreak = ' ') => String(text).replace(/\\/g, '\\\\').replace(/\|/g, '\\|').replace(/\r\n?|\n/g, lineBreak);

/**
 * The sheet as Markdown: "## Tab" and a table per tab (the first filled row is the header). A line break inside a
 * cell is a space - a table row is one line, and what searches the text finds "alpha beta" - unless `lineBreak`
 * says what it is to be ("<br>" for what is printed: the PDF export shows the lines). `skipHidden`: the rows and
 * columns the person hid are left out (what is printed; what is searched has them).
 */
export function sheetToMarkdown(sheet, { maxRows = Infinity, lineBreak = ' ', skipHidden = false } = {}) {
  const { values } = computeSheet(sheet);
  const parts = [];
  sheet.tabs.forEach((tab, t) => {
    const extent = usedExtent(tab);
    parts.push(`## ${tab.name}`);
    // (what is printed leaves the hidden rows and columns out; what is searched reads them: they are data)
    const offRows = skipHidden ? new Set(hiddenLines(tab, 'row')) : null; const offCols = skipHidden ? new Set(hiddenLines(tab, 'col')) : null;
    const rowList = []; for (let r = 0; r < extent.rows; r++) if (!offRows || !offRows.has(r)) rowList.push(r);
    const colList = []; for (let c = 0; c < extent.cols; c++) if (!offCols || !offCols.has(c)) colList.push(c);
    const rows = rowList.length; const cols = colList.length;
    if (!rows || !cols) { parts.push('', '(empty)', ''); return; }
    const line = (r) => { const out = []; for (const c of colList) { const key = cellKey(r, c); out.push(escapeCell(formatValue(values[t].get(key), tab.cells[key]), lineBreak)); } return `| ${out.join(' | ')} |`; };
    const shown = Math.min(rows, maxRows);
    parts.push('', line(rowList[0]), `|${' --- |'.repeat(cols)}`);
    for (let i = 1; i < shown; i++) parts.push(line(rowList[i]));
    if (shown < rows) parts.push('', `(${rows - shown} more rows)`);
    parts.push('');
  });
  return parts.join('\n');
}

/**
 * A document's content as readable text: a sheet's tables for a sheet (its JSON when it cannot be read), the
 * content itself for everything else.
 */
export function readableContent(doc, options) {
  const content = doc && typeof doc.content === 'string' ? doc.content : '';
  if (!isSheetDocument(doc)) return content;
  const { sheet } = readSheet(content);
  return sheet ? sheetToMarkdown(sheet, options) : content;
}
