/**
 * A Sheet as an .xlsx workbook, written here: the OOXML parts as text, zipped with the jszip the app already
 * has (no spreadsheet library). Every tab becomes a worksheet with its values, its formulas (with the result
 * computed here as the cached value, so a viewer that does not calculate shows it too), bold / italic /
 * strikethrough, alignment, borders, the number formats and the column widths. A cell with Wrap text, and a cell
 * whose text (or whose formula's result) has line breaks, is written with wrapText in its style: a workbook
 * application shows the lines only then. A tab's filter is written as the worksheet's autoFilter over its header
 * and data rows (the dropdowns are there when the workbook is opened), and the rows it hides are written hidden.
 * A tab's merged cells are written as the worksheet's mergeCells.
 * The rows and the columns the person hid (model.js `hidden`) are written hidden too (hidden="1" on the row, on
 * the col): the workbook opens with them hidden and has their data.
 * A tab's frozen row and column (model.js `frozen`) are written as a frozen pane.
 *
 * Text is always written as a string cell (t="inlineStr"), never as a formula: a text cell that begins with
 * "=" stays text in the workbook. A formula this app cannot read is written as its text, not as a formula.
 *
 *   xlsxParts(sheet)        { [path]: xml } - the parts, for the tests and for sheetToXlsx
 *   sheetToXlsx(sheet)      a Uint8Array: the .xlsx file
 */
import { DEFAULT_COL_WIDTH, cellKey, colIndex, frozenLine, hiddenLines, isFormulaCell, parseKey, usedExtent } from './model.js';
import { filterDataRows, hiddenRows } from './filter.js';
import { FormulaError, computeSheet, parseFormula, tokenize } from './formula.js';

export const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
// (what XML 1.0 cannot carry is left out: the C0 controls but tab, line feed and carriage return)
// eslint-disable-next-line no-control-regex
const xml = (text) => String(text).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
// the errors a workbook knows; this app's own (#CIRC!, #ERROR!) are written as the nearest one
const XLSX_ERRORS = new Set(['#DIV/0!', '#VALUE!', '#REF!', '#NAME?', '#N/A']);

/** The formula as a workbook writes it: no leading "=", arguments separated by commas. null: not a formula we can read. */
function workbookFormula(text) {
  if (!parseFormula(text)) return null;
  const tokens = tokenize(text);
  let out = ''; let last = 1;
  for (const token of tokens) { if (token.k !== 'comma') continue; out += `${text.slice(last, token.s)},`; last = token.e; }
  return out + text.slice(last);
}

function numberFormat(cell) {
  const d = Number.isInteger(cell.d) ? cell.d : null;
  const fraction = (n) => (n > 0 ? `.${'0'.repeat(n)}` : '');
  if (cell.f === 'percent') return `0${fraction(d === null ? 0 : d)}%`;
  if (cell.f === 'currency') return `"$"#,##0${fraction(d === null ? 2 : d)}`;
  if (cell.f === 'plain') return d === null ? null : `0${fraction(d)}`;
  return d === null ? null : `#,##0${fraction(d)}`;
}

/** The workbook's styles, collected as the cells are written: styleOf(cell) answers the cell's style index. */
function styleBook() {
  const fonts = ['<font><sz val="11"/><name val="Calibri"/></font>'];
  const borders = ['<border><left/><right/><top/><bottom/><diagonal/></border>'];
  const formats = [];
  const xfs = ['<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'];
  const index = new Map([['', 0]]);
  const idOf = (list, item) => { let i = list.indexOf(item); if (i < 0) { list.push(item); i = list.length - 1; } return i; };
  const styleOf = (cell, wrap = false) => {
    const format = numberFormat(cell);
    const key = `${cell.b ? 'b' : ''}${cell.i ? 'i' : ''}${cell.s ? 's' : ''}|${cell.a || ''}|${cell.bd || ''}|${format || ''}${wrap ? '|w' : ''}`;
    if (index.has(key)) return index.get(key);
    if (key === '|||') { index.set(key, 0); return 0; }
    const fontId = cell.b || cell.i || cell.s ? idOf(fonts, `<font>${cell.b ? '<b/>' : ''}${cell.i ? '<i/>' : ''}${cell.s ? '<strike/>' : ''}<sz val="11"/><name val="Calibri"/></font>`) : 0;
    const side = (name, letter) => (cell.bd && cell.bd.includes(letter) ? `<${name} style="thin"><color auto="1"/></${name}>` : `<${name}/>`);
    const borderId = cell.bd ? idOf(borders, `<border>${side('left', 'l')}${side('right', 'r')}${side('top', 't')}${side('bottom', 'b')}<diagonal/></border>`) : 0;
    const numFmtId = format ? 164 + idOf(formats, format) : 0;
    const align = cell.a || wrap ? `<alignment${cell.a ? ` horizontal="${cell.a === 'l' ? 'left' : cell.a === 'c' ? 'center' : 'right'}"` : ''}${wrap ? ' vertical="top" wrapText="1"' : ''}/>` : '';
    xfs.push(`<xf numFmtId="${numFmtId}" fontId="${fontId}" fillId="0" borderId="${borderId}" xfId="0"${numFmtId ? ' applyNumberFormat="1"' : ''}${fontId ? ' applyFont="1"' : ''}${borderId ? ' applyBorder="1"' : ''}${align ? ' applyAlignment="1"' : ''}${align ? `>${align}</xf>` : '/>'}`);
    index.set(key, xfs.length - 1);
    return xfs.length - 1;
  };
  const toXml = () => `${HEAD}<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">`
    + (formats.length ? `<numFmts count="${formats.length}">${formats.map((f, i) => `<numFmt numFmtId="${164 + i}" formatCode="${xml(f)}"/>`).join('')}</numFmts>` : '')
    + `<fonts count="${fonts.length}">${fonts.join('')}</fonts>`
    + '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>'
    + `<borders count="${borders.length}">${borders.join('')}</borders>`
    + '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
    + `<cellXfs count="${xfs.length}">${xfs.join('')}</cellXfs>`
    + '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';
  return { styleOf, toXml };
}

function valueXml(value) {
  if (typeof value === 'number') return { type: '', body: `<v>${Number.isFinite(value) ? value : 0}</v>` };
  if (typeof value === 'boolean') return { type: ' t="b"', body: `<v>${value ? 1 : 0}</v>` };
  if (value instanceof FormulaError) return { type: ' t="e"', body: `<v>${xml(XLSX_ERRORS.has(value.code) ? value.code : '#VALUE!')}</v>` };
  return { type: ' t="str"', body: `<v>${xml(value === null || value === undefined ? '' : value)}</v>` };
}

function worksheetXml(tab, values, styles) {
  // (the rows the filter hides, and the rows the person hid: both are hidden rows of the workbook)
  const hidden = hiddenRows(tab, values);
  for (const row of hiddenLines(tab, 'row')) hidden.add(row);
  const byRow = new Map();
  for (const row of hidden) byRow.set(row, []);
  for (const key of Object.keys(tab.cells)) {
    const at = parseKey(key);
    if (!at) continue;
    if (!byRow.has(at.row)) byRow.set(at.row, []);
    byRow.get(at.row).push({ key, col: at.col, cell: tab.cells[key] });
  }
  const rows = [...byRow.keys()].sort((a, b) => a - b).map((row) => {
    const cells = byRow.get(row).sort((a, b) => a.col - b.col).map(({ key, cell }) => {
      const shown = isFormulaCell(cell) ? values.get(key) : cell.v;
      const style = styles.styleOf(cell, cell.w === 1 || (typeof shown === 'string' && /[\r\n]/.test(shown)));
      const s = style ? ` s="${style}"` : '';
      if (cell.v === undefined) return `<c r="${key}"${s}/>`;
      if (isFormulaCell(cell)) {
        const formula = workbookFormula(cell.v);
        if (formula !== null) { const { type, body } = valueXml(values.get(key)); return `<c r="${key}"${s}${type}><f>${xml(formula)}</f>${body}</c>`; }
        return `<c r="${key}"${s} t="inlineStr"><is><t xml:space="preserve">${xml(cell.v)}</t></is></c>`;
      }
      if (typeof cell.v === 'number') return `<c r="${key}"${s}><v>${cell.v}</v></c>`;
      if (typeof cell.v === 'boolean') return `<c r="${key}"${s} t="b"><v>${cell.v ? 1 : 0}</v></c>`;
      return `<c r="${key}"${s} t="inlineStr"><is><t xml:space="preserve">${xml(cell.v)}</t></is></c>`;
    });
    return `<row r="${row + 1}"${hidden.has(row) ? ' hidden="1"' : ''}>${cells.join('')}</row>`;
  });
  // (a hidden column is written hidden, with the width it has when it shows again)
  const hiddenCols = new Set(hiddenLines(tab, 'col'));
  const byCol = new Map();
  for (const name of Object.keys(tab.widths || {})) { const col = colIndex(name); if (col >= 0) byCol.set(col, tab.widths[name]); }
  for (const col of hiddenCols) if (!byCol.has(col)) byCol.set(col, DEFAULT_COL_WIDTH);
  const widths = [...byCol.keys()].sort((a, b) => a - b).map((col) => ({ col: col + 1, width: byCol.get(col), hidden: hiddenCols.has(col) }));
  // (a workbook measures a column in characters of the default font: about 7 px each)
  const cols = widths.length ? `<cols>${widths.map((w) => `<col min="${w.col}" max="${w.col}" width="${Math.max(1, Math.round((w.width / 7) * 100) / 100)}"${w.hidden ? ' hidden="1"' : ''} customWidth="1"/>`).join('')}</cols>` : '';
  let autoFilter = '';
  if (tab.filter) { const data = filterDataRows(tab); autoFilter = `<autoFilter ref="${cellKey(tab.filter.row, tab.filter.c1)}:${cellKey(Math.max(tab.filter.row, data.r2), tab.filter.c2)}"/>`; }
  // (the merged cells, after the filter: the order a worksheet's parts have)
  const merges = tab.merges && tab.merges.length ? `<mergeCells count="${tab.merges.length}">${tab.merges.map((m) => `<mergeCell ref="${cellKey(m.r1, m.c1)}:${cellKey(m.r2, m.c2)}"/>`).join('')}</mergeCells>` : '';
  // The frozen row N and column C. Here a frozen row scrolls until it reaches the top and stays there, the rows
  // before it scrolling away; a workbook has no such row in the middle - its panes freeze everything from the
  // first row down to a row. So the pane is the rows 1..N (ySplit = N) and the columns A..C (xSplit): the
  // closest a workbook has, and the same thing when the frozen row is row 1 and the column is A.
  const frozenRows = frozenLine(tab, 'row') + 1; const frozenCols = frozenLine(tab, 'col') + 1;
  const pane = frozenRows || frozenCols
    ? `<sheetViews><sheetView workbookViewId="0"><pane${frozenCols ? ` xSplit="${frozenCols}"` : ''}${frozenRows ? ` ySplit="${frozenRows}"` : ''} topLeftCell="${cellKey(frozenRows, frozenCols)}" activePane="${frozenRows && frozenCols ? 'bottomRight' : frozenRows ? 'bottomLeft' : 'topRight'}" state="frozen"/></sheetView></sheetViews>`
    : '';
  return `${HEAD}<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${pane}${cols}<sheetData>${rows.join('')}</sheetData>${autoFilter}${merges}</worksheet>`;
}

/** The parts of the workbook: { '[Content_Types].xml': ..., 'xl/workbook.xml': ..., 'xl/worksheets/sheet1.xml': ... }. */
export const XLSX_MAX_ROWS = 1048576;   // the rows a workbook's sheet has: a tab here may have twice as many
export function xlsxParts(sheet) {
  // (a tab with cells below a workbook's last row: said, not cut - the rows would be gone without a word)
  for (const tab of sheet.tabs) {
    if (usedExtent(tab).rows > XLSX_MAX_ROWS) throw new Error(`"${tab.name}" has cells below row ${XLSX_MAX_ROWS.toLocaleString('en-US')}, the last row a workbook has. Export the tab as CSV, or split it.`);
  }
  const { values } = computeSheet(sheet);
  const styles = styleBook();
  const parts = {};
  sheet.tabs.forEach((tab, i) => { parts[`xl/worksheets/sheet${i + 1}.xml`] = worksheetXml(tab, values[i], styles); });
  parts['xl/styles.xml'] = styles.toXml();
  parts['xl/workbook.xml'] = `${HEAD}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><bookViews><workbookView activeTab="${Math.min(sheet.active || 0, sheet.tabs.length - 1)}"/></bookViews><sheets>${sheet.tabs.map((tab, i) => `<sheet name="${xml(tab.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`;
  parts['xl/_rels/workbook.xml.rels'] = `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheet.tabs.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheet.tabs.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`;
  parts['_rels/.rels'] = `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`;
  parts['[Content_Types].xml'] = `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${sheet.tabs.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`;
  return parts;
}

/** The .xlsx file of a sheet: a Uint8Array. */
export async function sheetToXlsx(sheet) {
  const { default: JSZip } = await import('jszip');
  const zip = new JSZip();
  const parts = xlsxParts(sheet);
  // ([Content_Types].xml first: some readers want it at the start of the archive)
  for (const path of ['[Content_Types].xml', ...Object.keys(parts).filter((p) => p !== '[Content_Types].xml').sort()]) zip.file(path, parts[path]);
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE', mimeType: XLSX_MIME });
}

