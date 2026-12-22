/**
 * What the Sheets' import dialog (src/components/features/sheets/SheetCsvImportModal.jsx) makes of its text:
 * CSV rows - or, where a whole sheet may be imported, a .jsheet file's sheet - and the lines its Dry Run shows.
 */
import { cellsFromRows, parseCsv } from './csv.js';
import { DEFAULT_COLS, DEFAULT_ROWS, SHEET_FORMAT, SHEET_VERSION, freeTabName, newTabId, parseSheet } from './model.js';

const DELIMITER_NAMES = { ',': 'comma', ';': 'semicolon', '\t': 'tab' };

export function readImportText(text, { allowSheet = false } = {}) {
  if (allowSheet && /^\s*\{/.test(text) && text.includes(SHEET_FORMAT)) return { kind: 'sheet', sheet: parseSheet(text) };
  const parsed = parseCsv(text);
  return { kind: 'csv', rows: parsed.rows, cols: parsed.cols, delimiter: parsed.delimiter };
}
export function describeImport(data, formulas) {
  if (data.kind === 'sheet') return [`A sheet with ${data.sheet.tabs.length} tab${data.sheet.tabs.length === 1 ? '' : 's'} (${data.sheet.tabs.map((t) => t.name).join(', ')}) would be imported as it is.`];
  const guarded = data.rows.reduce((n, row) => n + row.filter((f) => f.length > 1 && f[0] === '=').length, 0);
  const lines = [`${data.rows.length} row${data.rows.length === 1 ? '' : 's'} and ${data.cols} column${data.cols === 1 ? '' : 's'} would be imported (delimiter: ${DELIMITER_NAMES[data.delimiter] || data.delimiter}).`];
  if (guarded) lines.push(formulas ? `${guarded} field${guarded === 1 ? '' : 's'} starting with "=" would become formulas.` : `${guarded} field${guarded === 1 ? '' : 's'} starting with "=" would be kept as text, not run as formulas.`);
  return lines;
}

/** 'capacity-2026.csv' -> 'capacity-2026': what an imported file's sheet or tab is called. */
export const importedName = (fileName, fallback = 'Imported') => (String(fileName || '').replace(/\.[A-Za-z0-9]+$/, '').trim() || fallback);

/** The tab of imported CSV rows (readImportText's { kind: 'csv' }), named `name` among `existing` names. */
export function importedTab(data, name, existing = []) {
  return { id: newTabId(), name: freeTabName(existing, name), rows: Math.max(DEFAULT_ROWS, data.rows.length), cols: Math.max(DEFAULT_COLS, data.cols), cells: cellsFromRows(data.rows, { formulas: data.formulas === true }), widths: {} };
}
/** The sheet of what was imported: the .jsheet's own sheet, or a new sheet whose one tab is the CSV. */
export function csvToSheet(data) {
  if (data.kind === 'sheet') return data.sheet;
  return { format: SHEET_FORMAT, version: SHEET_VERSION, active: 0, tabs: [importedTab(data, importedName(data.fileName, 'Sheet1'))] };
}
