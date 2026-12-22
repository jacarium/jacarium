/**
 * What a chart of a Sheet shows: { labels, series: [{ name, data }] } from the values of a range.
 * A first column that is text names the categories; a first row that is text names the series; every other
 * column is one series (a cell that is not a number is a gap). null when the range holds no number.
 *
 * A chart is kept with its tab (model.js `charts`) and drawn from the tab's recalculated values (recalc.js) - so
 * what it shows is what the cells show now. Everything here is bounded by CHART_LIMITS, never by the size of the
 * range or of the sheet: a chart of a column of 2,000,000 rows reads its first 500 shown rows.
 */
import { cellKey, colIndex, colName, rangeName, usedExtent } from './model.js';
import { toText as valueText } from './formula.js';

// (a label or a series name is one line of the chart: a cell's line breaks become spaces)
const toText = (value) => valueText(value).replace(/\s*\r?\n\s*/g, ' ');

export const CHART_LIMITS = Object.freeze({ maxPoints: 500, maxSeries: 8 });

export function chartData(values, fullRange, hidden = null) {
  // (the rows a filter hides are not charted: the range is read through the rows that show)
  const shown = [];
  for (let r = fullRange.r1; r <= fullRange.r2 && shown.length <= CHART_LIMITS.maxPoints + 1; r++) if (!hidden || !hidden.has(r)) shown.push(r);
  if (!shown.length) return null;
  const range = { r1: 0, r2: shown.length - 1, c1: fullRange.c1, c2: fullRange.c2 };
  const rowsCut = fullRange.r2 - fullRange.r1 + 1 > shown.length && shown.length > CHART_LIMITS.maxPoints;
  const atRow = (r, c) => { const v = values.get(cellKey(r, c)); return v === undefined ? null : v; };
  const at = (index, c) => atRow(shown[index], c);
  const isText = (v) => typeof v === 'string' && v.trim() !== '';
  let { r1, c1 } = range; const { r2, c2 } = range;
  const manyCols = c2 > c1; const manyRows = r2 > r1;
  let headerRow = false; let labelCol = false;
  if (manyRows) { let texts = 0; let numbers = 0; for (let c = c1; c <= c2; c++) { const v = at(r1, c); if (isText(v)) texts += 1; else if (typeof v === 'number') numbers += 1; } headerRow = texts > 0 && numbers === 0; }
  if (manyCols) { let texts = 0; let numbers = 0; for (let r = r1 + (headerRow ? 1 : 0); r <= r2; r++) { const v = at(r, c1); if (isText(v)) texts += 1; else if (typeof v === 'number') numbers += 1; } labelCol = texts > 0 && numbers === 0; }
  const nameRow = headerRow ? r1 : -1; const labelColumn = labelCol ? c1 : -1;
  // (what the names are names OF: the title over the column of names - "Cluster" over alpha, beta)
  const labelName = headerRow && labelCol && isText(at(r1, c1)) ? toText(at(r1, c1)) : '';
  if (headerRow) r1 += 1;
  if (labelCol) c1 += 1;
  const lastRow = Math.min(r2, r1 + CHART_LIMITS.maxPoints - 1);
  const labels = [];
  for (let r = r1; r <= lastRow; r++) labels.push(labelColumn >= 0 ? toText(at(r, labelColumn)) : String(shown[r] + 1));
  const series = []; let seriesCut = false;
  for (let c = c1; c <= c2; c++) {
    // (more columns of numbers than a chart has colours: the first are drawn, and the chart says so)
    if (series.length >= CHART_LIMITS.maxSeries) { for (let r = r1; r <= lastRow && !seriesCut; r++) if (typeof at(r, c) === 'number') seriesCut = true; if (seriesCut) break; continue; }
    const data = []; let any = false;
    for (let r = r1; r <= lastRow; r++) { const v = at(r, c); if (typeof v === 'number') { data.push(v); any = true; } else data.push(null); }
    if (any) series.push({ name: nameRow >= 0 && at(nameRow, c) !== null ? toText(at(nameRow, c)) : `Column ${colName(c)}`, data });
  }
  return series.length ? { labels, series, truncated: lastRow < r2 || rowsCut, ...(labelName ? { labelName } : {}), ...(seriesCut ? { seriesCut: true } : {}) } : null;
}

/** How many rows a growing chart's range is followed down at most (it draws CHART_LIMITS.maxPoints of them). */
const GROW_ROWS = 5000;
/**
 * The range a kept chart reads NOW: its own (model.js `charts`: r1..c2) - and, with `grow`, on down over the rows
 * right under it that hold something in its columns, to the first empty row: rows typed or pasted at the end of the
 * table are drawn without the chart being touched. (Never fewer rows than its own, and columns never grow.)
 */
export function chartRange(tab, chart) {
  const range = { r1: chart.r1, c1: chart.c1, r2: chart.r2, c2: chart.c2 };
  if (!chart.grow || !tab) return range;
  const extent = usedExtent(tab);
  const last = Math.min(extent.rows - 1, range.r1 + GROW_ROWS - 1);
  const names = []; for (let c = range.c1; c <= Math.min(range.c2, extent.cols - 1); c++) names.push(colName(c));
  const filled = (r) => { for (let i = 0; i < names.length; i++) { const cell = tab.cells[names[i] + (r + 1)]; if (cell !== undefined && cell.v !== undefined) return true; } return false; };
  while (range.r2 < last && filled(range.r2 + 1)) range.r2 += 1;
  return range;
}
/**
 * Does a NEW chart of `range` follow rows added below (`grow`)? Yes - a table gets rows at its end, and they are
 * drawn - unless the row right under the range already holds something in its columns: then the range is a part
 * of what is there, chosen as it is, and growing would draw at once the rows that were left out. (What a kept chart
 * does is its own `grow`, changed in its settings.)
 */
export function growsByDefault(tab, range) {
  if (!tab || !range) return true;
  return chartRange(tab, { r1: range.r1, c1: range.c1, r2: range.r2, c2: range.c2, grow: 1 }).r2 === range.r2;
}
/** 'A1:C10' of a range (one cell: 'B2'). */
export const rangeText = (range) => rangeName({ row: range.r1, col: range.c1 }, { row: range.r2, col: range.c2 });
/**
 * The range a person typed: 'A1:C10', 'b2' (one cell), with or without $ and spaces, corners in any order -
 * { r1, c1, r2, c2 }, or null for what is no range of a sheet.
 */
export function parseRangeText(text, limits = { maxRows: 2097152, maxCols: 702 }) {
  const m = /^\s*\$?([A-Za-z]{1,3})\$?([1-9][0-9]{0,6})\s*(?::\s*\$?([A-Za-z]{1,3})\$?([1-9][0-9]{0,6}))?\s*$/.exec(typeof text === 'string' ? text : '');
  if (!m) return null;
  const a = { row: Number(m[2]) - 1, col: colIndex(m[1].toUpperCase()) };
  const b = m[3] ? { row: Number(m[4]) - 1, col: colIndex(m[3].toUpperCase()) } : a;
  if (a.col < 0 || b.col < 0 || a.col >= limits.maxCols || b.col >= limits.maxCols || a.row >= limits.maxRows || b.row >= limits.maxRows) return null;
  return { r1: Math.min(a.row, b.row), c1: Math.min(a.col, b.col), r2: Math.max(a.row, b.row), c2: Math.max(a.col, b.col) };
}

export const PIE_SLICES = 8;
/**
 * What a PIE of chart data shows: shares of ONE series - the first - { name, labels, values, other, left, more }.
 * A pie has a slice for a positive number only (`left`: how many points are zero, negative or no number and have
 * none). At most PIE_SLICES slices, each in a colour of its own: with more points the first PIE_SLICES - 1 keep
 * theirs and the rest are one slice, "Other" (`other`: how many it holds). `more`: the series that are not drawn.
 * null when no point is a positive number.
 */
export function pieData(data) {
  if (!data || !data.series.length) return null;
  const series = data.series[0];
  const labels = []; const values = []; let left = 0;
  series.data.forEach((v, i) => { if (typeof v === 'number' && v > 0) { labels.push(data.labels[i]); values.push(v); } else left += 1; });
  if (!values.length) return null;
  let other = 0;
  if (values.length > PIE_SLICES) {
    other = values.length - (PIE_SLICES - 1);
    const rest = values.splice(PIE_SLICES - 1).reduce((sum, v) => sum + v, 0);
    labels.length = PIE_SLICES - 1;
    labels.push('Other'); values.push(rest);
  }
  return { name: series.name, labels, values, other, left, more: data.series.length - 1 };
}
const TYPE_NAMES = { bar: 'Bar chart', line: 'Line chart', pie: 'Pie chart' };
/** What a chart is, in words (its accessible name, and its title when it has none): "Bar chart of Nodes, Pods over 3 rows". */
export function chartSummary(data, type = 'bar') {
  if (!data) return `${TYPE_NAMES[type] || TYPE_NAMES.bar}: nothing to draw`;
  if (type === 'pie') { const pie = pieData(data); return pie ? `Pie chart of ${pie.name} in ${pie.labels.length} ${pie.labels.length === 1 ? 'slice' : 'slices'}` : 'Pie chart: nothing to draw'; }
  return `${TYPE_NAMES[type] || TYPE_NAMES.bar} of ${data.series.map((s) => s.name).join(', ')} over ${data.labels.length} ${data.labels.length === 1 ? 'row' : 'rows'}`;
}
/** The name of a chart: its own - or, for one that was given none, what it draws ("Nodes, Pods"). */
export const chartTitle = (chart, data) => (chart && chart.title) || (data ? data.series.map((s) => s.name).join(', ') : 'Chart');
const NAME_MAX = 100;   // (model.js SHEET_LIMITS.maxChartTitle)
/**
 * What a NEW chart is called and what is written along its axes, from what it draws: { title, xLabel, yLabel }.
 *   title   the titles of its columns of numbers ("Nodes, Pods") when the range has a row of titles - else
 *           "Chart 1", "Chart 2", ...: the first such name none of `others` (the tab's charts) has;
 *   xLabel  the title over the column of names ("Cluster"), when there is one - else none;
 *   yLabel  the name of the series when there is exactly one - else none (several series share no one name).
 */
export function chartDefaults(data, others = []) {
  const named = !!data && data.series.some((s) => !/^Column [A-Z]+$/.test(s.name));
  let title = named ? data.series.map((s) => s.name).join(', ') : '';
  if (title.length > NAME_MAX) title = `${title.slice(0, NAME_MAX - 1).trimEnd()}…`;
  if (!title) { const taken = new Set(others.map((c) => (c.title || '').toLowerCase())); let n = 1; while (taken.has(`chart ${n}`)) n += 1; title = `Chart ${n}`; }
  const cut = (text) => (text.length > NAME_MAX ? `${text.slice(0, NAME_MAX - 1).trimEnd()}…` : text);
  return { title, xLabel: data && data.labelName ? cut(data.labelName) : '', yLabel: named && data.series.length === 1 ? cut(data.series[0].name) : '' };
}
/** What is left out of a chart, said under it: [sentences] (empty when it draws all it was given). */
export function chartNotes(data, type = 'bar') {
  if (!data) return [];
  const notes = [];
  if (data.truncated) notes.push(`Only the first ${data.labels.length} rows are drawn.`);
  if (data.seriesCut) notes.push(`Only the first ${data.series.length} columns of numbers are drawn.`);
  if (type === 'pie') {
    const pie = pieData(data);
    if (pie) {
      if (pie.more) notes.push(`A pie shows one column: ${pie.name}.`);
      if (pie.other) notes.push(`The last ${pie.other} rows are one slice, Other.`);
      if (pie.left) notes.push(`${pie.left} ${pie.left === 1 ? 'row has' : 'rows have'} no slice: a pie shows numbers above zero.`);
    }
  }
  return notes;
}

/** 'Cluster capacity.jsheet' -> 'cluster-capacity': a part of a file name (lower case, letters and digits, dashes). */
export function fileSlug(text, fallback = 'sheet') {
  const base = String(text || '').replace(/\.jsheet$/i, '');
  const slug = base.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60).replace(/-+$/, '');
  return slug || fallback;
}
/** The name of a chart's picture: '<sheet>-<tab>-chart.png' - with the chart's own title, '<sheet>-<tab>-<title>.png'. */
export const chartFileName = (sheetTitle, tabName, extension = 'png', title = '') => `${fileSlug(sheetTitle, 'sheet')}-${fileSlug(tabName, 'tab')}-${fileSlug(title, 'chart')}.${extension}`;
