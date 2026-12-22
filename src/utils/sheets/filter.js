/**
 * The filter of a Sheet tab (model.js: { row, c1, c2, by }): which rows it covers, which of them it shows, and
 * what its dropdowns list.
 *
 *   filterDataRows(tab)          { r1, r2 }: the rows under the header that are the filter's data - the filled rows
 *                                right under it, to the first row with nothing in the filter's columns (r2 < r1:
 *                                none). Rows above the header and after that gap are not the filter's: always shown.
 *   passes(criterion, value, text)  does a cell (its computed value, the text it shows) pass a column's criterion?
 *   shownRows(tab, values)       null when nothing is filtered out; else the rows shown, in order (every row of the
 *                                tab but the data rows that fail a column's criterion - columns combine with AND)
 *   hiddenRows(tab, values)      the rows filtered out (a Set; empty without a filter)
 *   distinctValues(tab, values, col)   [{ text, count }] of the column's data rows: the texts the cells show, sorted
 *                                (numbers by value, then text, blanks - text "" - last)
 */
import { FILTER_NUMBER_OPS, cellKey, colName } from './model.js';
import { formatValue } from './format.js';
import { FormulaError } from './formula.js';

const collator = new Intl.Collator(undefined, { sensitivity: 'accent', numeric: true });
const blank = (value) => value === undefined || value === null || value === '';

export function filterDataRows(tab, filter = tab.filter) {
  if (!filter) return { r1: 0, r2: -1 };
  const r1 = filter.row + 1;
  let r = r1;
  for (; r < tab.rows; r++) {
    let any = false;
    for (let c = filter.c1; c <= filter.c2 && !any; c++) { const cell = tab.cells[cellKey(r, c)]; any = !!cell && cell.v !== undefined; }
    if (!any) break;
  }
  return { r1, r2: r - 1 };
}

export const criterionOf = (filter, col) => (filter && filter.by ? filter.by[colName(col)] || null : null);
export const filterIsActive = (filter) => !!filter && !!filter.by && Object.keys(filter.by).length > 0;

export function passes(criterion, value, text) {
  if (!criterion) return true;
  if (criterion.hidden && criterion.hidden.includes(text)) return false;
  const { op, a, b } = criterion;
  if (!op) return true;
  if (op === 'empty') return blank(value);
  if (op === 'notEmpty') return !blank(value);
  if (FILTER_NUMBER_OPS.includes(op)) {
    const n = typeof value === 'number' ? value : null;
    if (op === 'ne') return n !== a;
    if (n === null) return false;
    if (op === 'eq') return n === a;
    if (op === 'gt') return n > a;
    if (op === 'ge') return n >= a;
    if (op === 'lt') return n < a;
    if (op === 'le') return n <= a;
    return n >= Math.min(a, b) && n <= Math.max(a, b);
  }
  const have = text.toLowerCase(); const want = String(a).toLowerCase();
  if (op === 'contains') return have.includes(want);
  if (op === 'notContains') return !have.includes(want);
  return have === want;   // equals
}

/** The data rows that fail: a Set of rows. */
export function hiddenRows(tab, values) {
  const hidden = new Set();
  const filter = tab.filter;
  if (!filterIsActive(filter)) return hidden;
  const { r1, r2 } = filterDataRows(tab, filter);
  const columns = [];
  for (let c = filter.c1; c <= filter.c2; c++) { const criterion = criterionOf(filter, c); if (criterion) columns.push({ c, condition: criterion.op ? { op: criterion.op, a: criterion.a, b: criterion.b } : null, hiddenSet: criterion.hidden ? new Set(criterion.hidden) : null }); }
  for (let r = r1; r <= r2; r++) {
    for (const { c, condition, hiddenSet } of columns) {
      const key = cellKey(r, c);
      const value = values.get(key);
      const text = formatValue(value, tab.cells[key]);
      if ((hiddenSet && hiddenSet.has(text)) || !passes(condition, value, text)) { hidden.add(r); break; }
    }
  }
  return hidden;
}

export function shownRows(tab, values) {
  const hidden = hiddenRows(tab, values);
  if (!hidden.size) return null;
  const shown = [];
  for (let r = 0; r < tab.rows; r++) if (!hidden.has(r)) shown.push(r);
  return shown;
}

const rank = (value) => (blank(value) ? 3 : typeof value === 'number' ? 0 : value instanceof FormulaError ? 2 : 1);
export function distinctValues(tab, values, col) {
  const { r1, r2 } = filterDataRows(tab);
  const found = new Map();
  for (let r = r1; r <= r2; r++) {
    const key = cellKey(r, col);
    const value = values.get(key);
    const text = formatValue(value, tab.cells[key]);
    const entry = found.get(text);
    if (entry) entry.count += 1; else found.set(text, { text, count: 1, value: value === undefined ? null : value });
  }
  return [...found.values()].sort((x, y) => {
    const rx = rank(x.value); const ry = rank(y.value);
    if (rx !== ry) return rx - ry;
    if (rx === 0) return x.value - y.value || collator.compare(x.text, y.text);
    return collator.compare(x.text, y.text);
  }).map(({ text, count }) => ({ text, count }));
}
