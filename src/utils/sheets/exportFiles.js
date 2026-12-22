/**
 * The files a Sheet is exported to from its menus:
 *
 *   downloadTabCsv(tab, values, title)    one tab as "<sheet>-<tab>.csv" - "Export CSV" of the tab's menu (the
 *                                         values the cells show; with a filter on the tab, the rows it shows)
 *   downloadSheetXlsx(text, title)        the whole sheet - every tab - as "<sheet>.xlsx": "Export XLSX" of the
 *                                         sheet's menu in the Documents list and the Files tree. `text` is the
 *                                         sheet's stored text (a record's content, a .jsheet file): it is read
 *                                         strictly, and one that cannot be read throws with the reason.
 */
import { SHEET_EXTENSION, parseSheet } from './model.js';
import { tabToCsv } from './csv.js';
import { hiddenRows } from './filter.js';
import { XLSX_MIME, sheetToXlsx } from './xlsx.js';
import { downloadBlob } from '../exportHelpers.js';

// eslint-disable-next-line no-control-regex
const safeName = (name) => String(name || 'sheet').replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-').trim() || 'sheet';
/** 'Cluster capacity.jsheet' -> 'Cluster capacity': the sheet's part of a file name. */
export const exportBaseName = (title) => { const t = String(title || 'Sheet'); return safeName(t.toLowerCase().endsWith(SHEET_EXTENSION) ? t.slice(0, -SHEET_EXTENSION.length) : t); };

export function downloadTabCsv(tab, values, title) {
  const hidden = hiddenRows(tab, values);
  const csv = tabToCsv(tab, values, { hidden: hidden.size ? hidden : null });
  // (a byte order mark: spreadsheet applications then read the file as UTF-8)
  downloadBlob(new Blob(['﻿', csv], { type: 'text/csv;charset=utf-8' }), `${exportBaseName(title)}-${safeName(tab.name)}.csv`);
}

export async function downloadSheetXlsx(text, title) {
  const sheet = parseSheet(text);
  downloadBlob(new Blob([await sheetToXlsx(sheet)], { type: XLSX_MIME }), `${exportBaseName(title)}.xlsx`);
}
