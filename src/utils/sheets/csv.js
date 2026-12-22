/**
 * CSV for Sheets: reading (RFC 4180 - quoted fields, "" for a quote, line breaks inside quotes; the delimiter is
 * found: comma, semicolon or tab) and writing (the current tab's values).
 *
 * Reading is an import of untrusted text: its size, rows, columns and cells are capped, and a field never
 * becomes a formula (src/utils/sheets/format.js detectCell) unless the person importing asks for it.
 * Writing guards the file's next reader: a TEXT cell that begins with = + - @ (or a tab or a carriage return) is
 * written with a leading apostrophe, so a spreadsheet application opening the CSV does not run it as a formula
 * (CSV injection). Numbers are written plainly (-5 is a number, not text). Reading takes that apostrophe off
 * again.
 */
import { SHEET_LIMITS, cellKey, emptyTab, usedExtent } from './model.js';
import { detectCell } from './format.js';
import { FormulaError, numberText } from './formula.js';

export class CsvError extends Error {
  constructor(message) { super(message); this.name = 'CsvError'; }
}
// (a CSV becomes one tab: its limits are a tab's - no size of the text, as a sheet has none)
export const CSV_LIMITS = Object.freeze({ maxBytes: Infinity, maxRows: SHEET_LIMITS.maxRows, maxCols: SHEET_LIMITS.maxCols, maxCells: SHEET_LIMITS.maxTabCells });
const DELIMITERS = [',', ';', '\t'];

/** The delimiter of the text: the one of , ; tab that splits its first lines most, and most evenly. */
export function detectDelimiter(text) {
  const counts = DELIMITERS.map(() => []);
  let quoted = false; let line = DELIMITERS.map(() => 0); let lines = 0; let any = false;
  const limit = Math.min(text.length, 64 * 1024);
  for (let i = 0; i < limit && lines < 30; i++) {
    const ch = text[i];
    if (ch === '"') { quoted = !quoted; any = true; continue; }
    if (quoted) continue;
    if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i += 1;
      if (any) { line.forEach((n, d) => counts[d].push(n)); lines += 1; }
      line = DELIMITERS.map(() => 0); any = false; continue;
    }
    any = true;
    const d = DELIMITERS.indexOf(ch);
    if (d >= 0) line[d] += 1;
  }
  if (any) line.forEach((n, d) => counts[d].push(n));
  let best = ','; let bestScore = 0;
  DELIMITERS.forEach((delimiter, d) => {
    const rows = counts[d]; if (!rows.length) return;
    const total = rows.reduce((a, b) => a + b, 0); if (total === 0) return;
    const first = rows[0];
    const even = rows.filter((n) => n === first).length / rows.length;   // the same count on every line: a real delimiter
    const score = total * (0.25 + even) * (first > 0 ? 1 : 0.5);
    if (score > bestScore) { bestScore = score; best = delimiter; }
  });
  return best;
}

/**
 * The rows of a CSV text: { rows: string[][], delimiter, cols }. Throws CsvError past a limit. A final line
 * break makes no empty last row; a line with nothing on it is an empty row.
 */
export function parseCsv(input, { delimiter = null, limits = CSV_LIMITS } = {}) {
  if (typeof input !== 'string') throw new CsvError('The CSV must be text.');
  if (input.length > limits.maxBytes) throw new CsvError(`The CSV is larger than ${Math.round(limits.maxBytes / (1024 * 1024))} MB.`);
  const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  const sep = delimiter || detectDelimiter(text);
  const rows = []; let row = []; let field = ''; let cols = 0; let cells = 0;
  let i = 0; let quoted = false; let wasQuoted = false;
  const endField = () => { row.push(field); field = ''; wasQuoted = false; };
  const endRow = () => {
    endField();
    if (row.length > limits.maxCols) throw new CsvError(`A row has more than ${limits.maxCols} columns.`);
    cells += row.length;
    if (cells > limits.maxCells * 4) throw new CsvError('The CSV has too many fields.');
    if (row.length > cols) cols = row.length;
    rows.push(row); row = [];
    if (rows.length > limits.maxRows) throw new CsvError(`The CSV has more than ${limits.maxRows} rows.`);
  };
  while (i < text.length) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') { if (text[i + 1] === '"') { field += '"'; i += 2; continue; } quoted = false; i += 1; continue; }
      // (a line break inside a quoted field is the cell's line break: one "\n", however the file ends its lines)
      if (ch === '\r') { field += '\n'; i += text[i + 1] === '\n' ? 2 : 1; continue; }
      field += ch; i += 1; continue;
    }
    if (ch === '"' && field === '' && !wasQuoted) { quoted = true; wasQuoted = true; i += 1; continue; }
    if (ch === sep) { endField(); i += 1; continue; }
    if (ch === '\r' || ch === '\n') { if (ch === '\r' && text[i + 1] === '\n') i += 1; endRow(); i += 1; continue; }
    field += ch; i += 1;
  }
  if (field !== '' || row.length > 0 || wasQuoted) endRow();
  let filled = 0;
  for (const r of rows) for (const f of r) if (f !== '') filled += 1;
  if (filled > limits.maxCells) throw new CsvError(`The CSV has more than ${limits.maxCells} filled cells.`);
  return { rows, delimiter: sep, cols };
}

const GUARDED = /^[=+\-@\t\r]/;
/** The cells of parsed rows: { [address]: cell }. A field's guarding apostrophe ('=x) is taken off. */
export function cellsFromRows(rows, { formulas = false, row = 0, col = 0 } = {}) {
  const cells = {};
  rows.forEach((fields, r) => {
    fields.forEach((raw, c) => {
      const guarded = raw.length > 1 && raw[0] === "'" && GUARDED.test(raw[1]);
      if (raw.length > SHEET_LIMITS.maxText) throw new CsvError(`Row ${r + 1} has a field longer than ${SHEET_LIMITS.maxText} characters: a cell cannot hold it.`);
      const cell = guarded ? { v: raw.slice(1), t: 1 } : detectCell(raw, { formulas });
      if (cell && row + r < SHEET_LIMITS.maxRows && col + c < SHEET_LIMITS.maxCols) cells[cellKey(row + r, col + c)] = cell;
    });
  });
  return cells;
}

/** A tab from a CSV text (name it with freeTabName). Throws CsvError. */
export function csvToTab(text, name, options = {}) {
  const parsed = parseCsv(text, options);
  const tab = emptyTab(name);
  tab.cells = cellsFromRows(parsed.rows, options);
  tab.rows = Math.max(tab.rows, parsed.rows.length);
  tab.cols = Math.max(tab.cols, parsed.cols);
  return tab;
}

/** One field, quoted when it must be; text that would read as a formula gets the guarding apostrophe. */
export function csvField(value, delimiter = ',') {
  let text;
  if (value === null || value === undefined) text = '';
  else if (typeof value === 'number') text = numberText(value);
  else if (typeof value === 'boolean') text = value ? 'TRUE' : 'FALSE';
  else if (value instanceof FormulaError) text = value.code;
  else text = GUARDED.test(value) ? `'${value}` : String(value);
  return text.includes('"') || text.includes(delimiter) || text.includes('\n') || text.includes('\r') || /^\s|\s$/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/**
 * The tab's VALUES (formulas as their results) as CSV: its filled extent, CRLF line ends; a value with a line
 * break is one quoted field. `hidden`: the rows a filter hides (a Set) are left out.
 */
export function tabToCsv(tab, values, { delimiter = ',', hidden = null } = {}) {
  const { rows, cols } = usedExtent(tab);
  const lines = [];
  for (let r = 0; r < rows; r++) {
    if (hidden && hidden.has(r)) continue;
    const fields = [];
    for (let c = 0; c < cols; c++) { const v = values.get(cellKey(r, c)); fields.push(csvField(v === undefined ? null : v, delimiter)); }
    lines.push(fields.join(delimiter));
  }
  return lines.length ? `${lines.join('\r\n')}\r\n` : '';
}
