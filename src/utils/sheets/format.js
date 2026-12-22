/**
 * What a Sheet's cell SHOWS and what typing into it MEANS.
 *
 *   formatValue(value, cell)   the text of a value under the cell's number format: thousands separators unless
 *                              the format is 'plain', "$1,234.50" for 'currency', "63.4%" for 'percent', the
 *                              cell's fixed decimals when it has them. One notation everywhere (1,234.5): a sheet
 *                              reads the same on every device.
 *   parseInput(text)           the cell content of what was typed: "=SUM(A1:A3)" a formula, "'=x" the text "=x",
 *                              "1,234.5" / "12%" / "$5" numbers (with the format they were typed in), TRUE / FALSE,
 *                              anything else text.
 *   detectCell(text, options)  the same for a value that was NOT typed (a CSV field, pasted text): a number or
 *                              TRUE / FALSE when it plainly is one, else text - and text it stays, whatever it
 *                              starts with: "=1+1", "+x", "-x", "@x" are never formulas unless `formulas` asks.
 *   editText(cell)             what the formula bar shows for a cell (so that typing it back gives the same cell).
 */
import { FormulaError, numberText } from './formula.js';

const group = (digits) => digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
function fixed(n, decimals, grouped, auto = 10) {
  if (!Number.isFinite(n)) return String(n);
  if (Math.abs(n) >= 1e15) return numberText(n);
  const text = decimals === undefined ? numberText(Number(n.toFixed(auto))) : n.toFixed(decimals);
  if (text.includes('e')) return text;
  const negative = text[0] === '-';
  const [whole, fraction] = (negative ? text.slice(1) : text).split('.');
  const body = `${grouped ? group(whole) : whole}${fraction !== undefined ? `.${fraction}` : ''}`;
  return negative && Number(text) !== 0 ? `-${body}` : body;
}

/** The text a value shows in a cell with the cell's format. */
export function formatValue(value, cell = null) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  if (value instanceof FormulaError) return value.code;
  const format = cell ? cell.f : undefined;
  const decimals = cell && Number.isInteger(cell.d) ? cell.d : undefined;
  if (format === 'percent') return `${fixed(value * 100, decimals, true, 2)}%`;
  if (format === 'currency') { const text = fixed(Math.abs(value), decimals === undefined ? 2 : decimals, true); return `${value < 0 && Number(text.replace(/,/g, '')) !== 0 ? '-' : ''}$${text}`; }
  return fixed(value, decimals, format !== 'plain');
}

/** 'l' | 'c' | 'r': the cell's own alignment, else numbers right, TRUE / FALSE and errors centred, text left. */
export function alignmentOf(value, cell = null) {
  if (cell && cell.a) return cell.a;
  if (typeof value === 'number') return 'r';
  if (typeof value === 'boolean' || value instanceof FormulaError) return 'c';
  return 'l';
}

const PLAIN_NUMBER = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;
const GROUPED_NUMBER = /^[+-]?\d{1,3}(?:,\d{3})+(?:\.\d*)?$/;
const numberOf = (text) => {
  if (PLAIN_NUMBER.test(text)) return Number(text);
  if (GROUPED_NUMBER.test(text)) return Number(text.replace(/,/g, ''));
  return null;
};
const usable = (n) => n !== null && Number.isFinite(n);

/** The cell content of typed text: { v, t?, f? } - or null for nothing. */
export function parseInput(input) {
  const text = typeof input === 'string' ? input : '';
  if (text === '') return null;
  if (text[0] === "'") return text.length > 1 ? markText(text.slice(1)) : null;
  if (text[0] === '=' && text.length > 1) return { v: text };
  const trimmed = text.trim();
  const upper = trimmed.toUpperCase();
  if (upper === 'TRUE') return { v: true };
  if (upper === 'FALSE') return { v: false };
  let n = numberOf(trimmed);
  if (usable(n)) return { v: n };
  if (trimmed.endsWith('%')) { n = numberOf(trimmed.slice(0, -1).trim()); if (usable(n)) return { v: n / 100, f: 'percent' }; }
  const money = /^([+-]?)\$\s*(.+)$/.exec(trimmed);
  if (money) { n = numberOf(money[2]); if (usable(n) && !/^[+-]/.test(money[2])) return { v: money[1] === '-' ? -n : n, f: 'currency' }; }
  return { v: text };
}
/** Text as a cell, marked `t: 1` when typing it back would make something else of it (a formula, a number). */
export function markText(text) {
  const typed = parseInput(text);
  return typed && typed.v === text && typed.f === undefined && !(text[0] === '=' && text.length > 1) ? { v: text } : { v: text, t: 1 };
}

/**
 * The cell content of a value that was not typed (a CSV field, pasted text). A number when it is plainly one
 * (not "007": leading zeros are kept as text), TRUE / FALSE, else text. Never a formula - unless
 * `formulas: true`, the importer's own choice ("keep formulas"), and then only for "=...".
 */
export function detectCell(input, { formulas = false } = {}) {
  const text = typeof input === 'string' ? input : '';
  if (text === '') return null;
  if (formulas && text[0] === '=' && text.length > 1) return { v: text };
  const trimmed = text.trim();
  if (PLAIN_NUMBER.test(trimmed) && !/^[+-]?0\d/.test(trimmed) && trimmed.replace(/[^0-9]/g, '').length <= 15) { const n = Number(trimmed); if (Number.isFinite(n)) return { v: n }; }
  if (trimmed === 'TRUE' || trimmed === 'true') return { v: true };
  if (trimmed === 'FALSE' || trimmed === 'false') return { v: false };
  return markText(text);
}

/** What the formula bar shows for a cell. */
export function editText(cell) {
  if (!cell || cell.v === undefined) return '';
  if (typeof cell.v === 'boolean') return cell.v ? 'TRUE' : 'FALSE';
  if (typeof cell.v === 'number') return cell.f === 'percent' ? `${numberText(cell.v * 100)}%` : numberText(cell.v);
  return cell.t === 1 ? `'${cell.v}` : cell.v;
}
