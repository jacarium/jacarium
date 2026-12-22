/**
 * The formulas of a Sheet: a small evaluator of its own. A formula is tokenized, parsed into a tree and the tree
 * is walked - nothing is ever handed to eval or Function, and no name in a formula reaches anything but the
 * FUNCTIONS table below.
 *
 *   =SUM(B2:B6)   =AVERAGE(F2:F6)   =IF(B2>10, "big", "small")   =A1&" "&B1   ='Node pools'!C4*2   =SUM(A:A)
 *
 * Operators (lowest first): = <> < > <= >=, &, + -, * /, ^, unary - +, postfix %. References: A1, $A$1, a range
 * A1:C4, whole columns A:C, another tab with Name!A1 or 'A name'!A1.
 * Functions: SUM AVERAGE MIN MAX COUNT COUNTA PRODUCT MEDIAN ROUND ROUNDUP ROUNDDOWN INT ABS MOD POWER SQRT
 * IF IFERROR AND OR NOT ISBLANK ISNUMBER ISTEXT CONCAT CONCATENATE LEN CHAR UPPER LOWER TRIM LEFT RIGHT MID
 * COUNTIF SUMIF.
 *
 * A cell reference as the argument of a function is a range of one cell: =SUM(B2:C2, D2) is =SUM(B2:D2), so a text
 * in D2 is skipped as it is in a range - where a text written into the formula (=SUM(B2:C2, "abc")) is #VALUE!.
 *
 * Errors are values (FormulaError): #DIV/0! (a division by zero), #VALUE! (text where a number is needed), #REF!
 * (a cell or a tab that does not exist), #NAME? (an unknown function), #ERROR! (the formula cannot be read) and
 * #CIRC! (the cell depends on itself). An error in a cell a formula reads is that formula's result.
 *
 * computeSheet(sheet) recalculates a whole sheet: every formula's dependencies on other formulas are found, the
 * formulas are evaluated in dependency order (each one once, after the ones it reads), and what is left when no
 * formula is free of unevaluated dependencies is a cycle - those cells are #CIRC!. The editor keeps that graph and
 * recalculates only what a change reaches: src/utils/sheets/recalc.js (createCalc), which computeSheet is built on.
 */
import { SHEET_LIMITS, colIndex, colName } from './model.js';

export class FormulaError {
  constructor(code) { this.code = code; }
  toString() { return this.code; }
}
export const ERR = Object.freeze({
  DIV0: new FormulaError('#DIV/0!'), VALUE: new FormulaError('#VALUE!'), REF: new FormulaError('#REF!'),
  NAME: new FormulaError('#NAME?'), CIRC: new FormulaError('#CIRC!'), SYNTAX: new FormulaError('#ERROR!'), NA: new FormulaError('#N/A'),
});
const ERROR_BY_CODE = new Map(Object.values(ERR).map((e) => [e.code, e]));
export const isError = (value) => value instanceof FormulaError;

const MAX_FORMULA = 8192;
const MAX_DEPTH = 64;
const MAX_ARGS = 255;

// --- tokens -----------------------------------------------------------------------------------------------------
const RE_NUMBER = /^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/;
const RE_SHEET = /^(?:'((?:[^']|'')+)'|([A-Za-z_][A-Za-z0-9_.]*))!/;
const RE_REF = /^(\$?)([A-Za-z]{1,3})(\$?)([1-9][0-9]{0,6})(?![A-Za-z0-9_(.])/;
const RE_COLS = /^(\$?)([A-Za-z]{1,3}):(\$?)([A-Za-z]{1,3})(?![A-Za-z0-9_(.!$])/;
const RE_NAME = /^[A-Za-z_][A-Za-z0-9_.]*/;
const RE_ERROR = /^#(?:DIV\/0!|VALUE!|REF!|NAME\?|CIRC!|ERROR!|N\/A)/;
const OPS = ['<>', '<=', '>=', '=', '<', '>', '&', '+', '-', '*', '/', '^', '%'];

/**
 * The tokens of a formula's text (with its leading "="): each { k, s, e } - where it starts and ends in the
 * text - plus its value. null when a character cannot be read.
 */
export function tokenize(text) {
  const tokens = [];
  let i = text[0] === '=' ? 1 : 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') { i += 1; continue; }
    const rest = text.slice(i);
    let m;
    if (ch === '"') {
      let j = i + 1; let value = '';
      for (;;) {
        if (j >= text.length) return null;
        if (text[j] === '"') { if (text[j + 1] === '"') { value += '"'; j += 2; continue; } break; }
        value += text[j]; j += 1;
      }
      tokens.push({ k: 'str', v: value, s: i, e: j + 1 }); i = j + 1; continue;
    }
    if ((m = RE_NUMBER.exec(rest)) && !(tokens.length && tokens[tokens.length - 1].k === 'ref' && tokens[tokens.length - 1].e === i)) {
      tokens.push({ k: 'num', v: Number(m[0]), s: i, e: i + m[0].length }); i += m[0].length; continue;
    }
    if ((m = RE_ERROR.exec(rest))) { tokens.push({ k: 'err', v: m[0], s: i, e: i + m[0].length }); i += m[0].length; continue; }
    // a reference, perhaps on another tab
    let sheet = null; let at = i; let body = rest;
    if ((m = RE_SHEET.exec(rest))) { sheet = m[1] !== undefined ? m[1].replace(/''/g, "'") : m[2]; at = i + m[0].length; body = text.slice(at); }
    if ((m = RE_REF.exec(body))) {
      tokens.push({ k: 'ref', sheet, absCol: m[1] === '$', col: colIndex(m[2].toUpperCase()), absRow: m[3] === '$', row: Number(m[4]) - 1, s: i, e: at + m[0].length, rs: at });
      i = at + m[0].length; continue;
    }
    if ((m = RE_COLS.exec(body))) {
      tokens.push({ k: 'cols', sheet, absA: m[1] === '$', a: colIndex(m[2].toUpperCase()), absB: m[3] === '$', b: colIndex(m[4].toUpperCase()), s: i, e: at + m[0].length, rs: at });
      i = at + m[0].length; continue;
    }
    if (sheet !== null) return null;   // "Name!" followed by something that is no reference
    if ((m = RE_NAME.exec(rest))) { tokens.push({ k: 'name', v: m[0], s: i, e: i + m[0].length }); i += m[0].length; continue; }
    if (ch === '(') { tokens.push({ k: 'lp', s: i, e: i + 1 }); i += 1; continue; }
    if (ch === ')') { tokens.push({ k: 'rp', s: i, e: i + 1 }); i += 1; continue; }
    if (ch === ',' || ch === ';') { tokens.push({ k: 'comma', s: i, e: i + 1 }); i += 1; continue; }
    if (ch === ':') { tokens.push({ k: 'colon', s: i, e: i + 1 }); i += 1; continue; }
    const op = OPS.find((o) => rest.startsWith(o));
    if (op) { tokens.push({ k: 'op', v: op, s: i, e: i + op.length }); i += op.length; continue; }
    return null;
  }
  return tokens;
}

// --- the tree ---------------------------------------------------------------------------------------------------
class SyntaxProblem extends Error {}

function parseTokens(tokens) {
  let pos = 0; let depth = 0;
  const peek = () => tokens[pos];
  const isOp = (...ops) => { const t = tokens[pos]; return !!t && t.k === 'op' && ops.includes(t.v); };
  const enter = () => { depth += 1; if (depth > MAX_DEPTH) throw new SyntaxProblem('too deep'); };
  const binary = (next, ...ops) => () => {
    let left = next();
    while (isOp(...ops)) { const op = tokens[pos++].v; left = { t: 'bin', op, l: left, r: next() }; }
    return left;
  };
  function primary() {
    const token = tokens[pos++];
    if (!token) throw new SyntaxProblem('unexpected end');
    if (token.k === 'num') return { t: 'num', v: token.v };
    if (token.k === 'str') return { t: 'str', v: token.v };
    if (token.k === 'err') return { t: 'err', v: ERROR_BY_CODE.get(token.v) };
    if (token.k === 'cols') return { t: 'range', sheet: token.sheet, r1: 0, c1: Math.min(token.a, token.b), r2: SHEET_LIMITS.maxRows - 1, c2: Math.max(token.a, token.b) };
    if (token.k === 'ref') {
      const next = peek();
      if (next && next.k === 'colon' && tokens[pos + 1] && tokens[pos + 1].k === 'ref' && tokens[pos + 1].sheet === null) {
        const other = tokens[pos + 1]; pos += 2;
        return { t: 'range', sheet: token.sheet, r1: Math.min(token.row, other.row), c1: Math.min(token.col, other.col), r2: Math.max(token.row, other.row), c2: Math.max(token.col, other.col) };
      }
      return { t: 'ref', sheet: token.sheet, row: token.row, col: token.col };
    }
    if (token.k === 'name') {
      const upper = token.v.toUpperCase();
      const next = peek();
      if (next && next.k === 'lp') {
        pos += 1; enter();
        const args = [];
        if (peek() && peek().k === 'rp') { pos += 1; } else {
          for (;;) {
            args.push(comparison());
            if (args.length > MAX_ARGS) throw new SyntaxProblem('too many arguments');
            const sep = tokens[pos++];
            if (!sep) throw new SyntaxProblem('unclosed');
            if (sep.k === 'rp') break;
            if (sep.k !== 'comma') throw new SyntaxProblem('expected , or )');
          }
        }
        depth -= 1;
        return { t: 'call', name: upper, args };
      }
      if (upper === 'TRUE') return { t: 'bool', v: true };
      if (upper === 'FALSE') return { t: 'bool', v: false };
      return { t: 'err', v: ERR.NAME };
    }
    if (token.k === 'lp') {
      enter();
      const inner = comparison();
      const close = tokens[pos++];
      if (!close || close.k !== 'rp') throw new SyntaxProblem('unclosed');
      depth -= 1;
      return inner;
    }
    throw new SyntaxProblem('unexpected token');
  }
  function postfix() {
    let node = primary();
    while (isOp('%')) { pos += 1; node = { t: 'pct', x: node }; }
    return node;
  }
  function unary() {
    if (isOp('-', '+')) { const op = tokens[pos++].v; enter(); const x = unary(); depth -= 1; return op === '-' ? { t: 'neg', x } : { t: 'pos', x }; }
    return postfix();
  }
  const power = binary(unary, '^');
  const product = binary(power, '*', '/');
  const sum = binary(product, '+', '-');
  const concat = binary(sum, '&');
  const comparison = binary(concat, '=', '<>', '<', '>', '<=', '>=');
  const tree = comparison();
  if (pos < tokens.length) throw new SyntaxProblem('unexpected text after the formula');
  return tree;
}

const astCache = new Map();
/** The tree of a formula's text ("=..."), or null when it cannot be read. */
export function parseFormula(text) {
  if (typeof text !== 'string' || text.length > MAX_FORMULA) return null;
  if (astCache.has(text)) return astCache.get(text);
  let tree = null;
  const tokens = tokenize(text);
  if (tokens && tokens.length) { try { tree = parseTokens(tokens); } catch (error) { if (!(error instanceof SyntaxProblem)) throw error; tree = null; } }
  if (astCache.size > 20000) astCache.clear();
  astCache.set(text, tree);
  return tree;
}

// --- values -----------------------------------------------------------------------------------------------------
const NUMERIC_TEXT = /^\s*[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?\s*$/;
/** A value as a number, or a FormulaError. Blank is 0, TRUE is 1, text that reads as a number is that number. */
export function toNumber(value) {
  if (typeof value === 'number') return value;
  if (value === null || value === undefined) return 0;
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (isError(value)) return value;
  if (typeof value === 'string' && NUMERIC_TEXT.test(value)) return Number(value);
  return ERR.VALUE;
}
/** A number as text without the noise of binary fractions (0.1 + 0.2 is "0.3"). */
export function numberText(n) {
  if (!Number.isFinite(n)) return String(n);
  const rounded = Number(n.toPrecision(15));
  return Object.is(rounded, -0) ? '0' : String(rounded);
}
export function toText(value) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number') return numberText(value);
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  return value.code;
}
function toBool(value) {
  if (typeof value === 'boolean') return value;
  if (value === null || value === undefined) return false;
  if (typeof value === 'number') return value !== 0;
  if (isError(value)) return value;
  const upper = value.trim().toUpperCase();
  if (upper === 'TRUE') return true;
  if (upper === 'FALSE') return false;
  return ERR.VALUE;
}
const finite = (n) => (Number.isFinite(n) ? n : (Number.isNaN(n) ? ERR.VALUE : ERR.DIV0));
const rank = (v) => (typeof v === 'number' ? 0 : typeof v === 'string' ? 1 : 2);
/** -1, 0, 1: numbers before text before TRUE / FALSE; text without regard to case; blank as 0 or "". */
function compare(a, b) {
  let x = a; let y = b;
  if (x === null) x = typeof y === 'string' ? '' : typeof y === 'boolean' ? false : 0;
  if (y === null) y = typeof x === 'string' ? '' : typeof x === 'boolean' ? false : 0;
  if (rank(x) !== rank(y)) return rank(x) < rank(y) ? -1 : 1;
  if (typeof x === 'string') { const p = x.toLowerCase(); const q = y.toLowerCase(); return p < q ? -1 : p > q ? 1 : 0; }
  if (typeof x === 'number') { x = Number(x.toPrecision(15)); y = Number(y.toPrecision(15)); }   // 0.1 + 0.2 = 0.3
  return x < y ? -1 : x > y ? 1 : 0;
}

class RangeValue {
  constructor(ctx, tab, r1, c1, r2, c2) { this.ctx = ctx; this.tab = tab; this.r1 = r1; this.c1 = c1; this.r2 = r2; this.c2 = c2; }
  get single() { return this.r1 === this.r2 && this.c1 === this.c2; }
  each(fn) { this.ctx.eachInRange(this.tab, this.r1, this.c1, this.r2, this.c2, fn); }
}
/** A value where ONE is needed: a one-cell range is its cell, a larger one is #VALUE!. */
function scalar(value) {
  if (!(value instanceof RangeValue)) return value;
  return value.single ? value.ctx.valueAt(value.tab, value.r1, value.c1) : ERR.VALUE;
}

// --- functions --------------------------------------------------------------------------------------------------
/**
 * The numbers of the arguments. Of a REFERENCE - a range, and a single cell alike (D2 is the range D2:D2: `evaluate`
 * hands a function its cell references as ranges of one cell) - its numbers only: text, also text that reads as a
 * number, blanks and TRUE / FALSE are skipped. A value written into the formula, or computed there, is converted:
 * SUM("3", TRUE) is 4, SUM("abc") is #VALUE!. The first error wins.
 */
function numbersOf(args) {
  const out = []; let error = null;
  for (const arg of args) {
    if (arg instanceof RangeValue) {
      arg.each((v) => { if (isError(v)) { if (!error) error = v; } else if (typeof v === 'number') out.push(v); });
    } else {
      const n = toNumber(arg);
      if (isError(n)) { if (!error) error = n; } else if (arg !== null) out.push(n);
    }
    if (error) return error;
  }
  return out;
}
const numeric = (fn) => (args) => { const numbers = numbersOf(args); return isError(numbers) ? numbers : fn(numbers); };
const one = (value, convert) => convert(scalar(value));
/** fn(...numbers) of scalar arguments; an error in one is the result. */
const math = (count, fn, optional = 0) => (args) => {
  if (args.length < count - optional || args.length > count) return ERR.VALUE;
  const numbers = [];
  for (const arg of args) { const n = one(arg, toNumber); if (isError(n)) return n; numbers.push(n); }
  return finite(fn(...numbers));
};
const text = (count, fn, optional = 0) => (args) => {
  if (args.length < count - optional || args.length > count) return ERR.VALUE;
  const values = args.map(scalar);
  const error = values.find(isError);
  return error || fn(...values);
};
function roundTo(n, digits, mode) {
  const d = Math.trunc(digits);
  if (d > 15 || d < -15) return n;
  const shifted = Number(`${n}e${d}`);
  const rounded = mode === 'up' ? (n < 0 ? Math.floor(shifted) : Math.ceil(shifted)) : mode === 'down' ? Math.trunc(shifted) : (n < 0 ? -Math.round(-shifted) : Math.round(shifted));
  return Number(`${rounded}e${-d}`);
}
/** ">10", "<=3", "<>x", "alpha" (equal, without regard to case), 5: a test for COUNTIF / SUMIF. */
function criterion(raw) {
  const value = scalar(raw);
  if (isError(value)) return () => false;
  if (typeof value !== 'string') return (v) => v !== null && !isError(v) && compare(v, value) === 0;
  const m = /^(<>|<=|>=|=|<|>)(.*)$/.exec(value);
  const op = m ? m[1] : '=';
  const operandText = m ? m[2] : value;
  const operand = NUMERIC_TEXT.test(operandText) ? Number(operandText) : operandText;
  return (v) => {
    if (isError(v)) return false;
    let left = v;
    if (typeof operand === 'number') { if (typeof v !== 'number') return op === '<>'; }
    else { if (v === null) left = ''; if (typeof left !== 'string') return op === '<>'; }
    const c = compare(left, operand);
    return op === '=' ? c === 0 : op === '<>' ? c !== 0 : op === '<' ? c < 0 : op === '>' ? c > 0 : op === '<=' ? c <= 0 : c >= 0;
  };
}
function logical(args, start, combine) {
  let result = start; let seen = false; let error = null;
  const take = (v, fromRange) => {
    if (error) return;
    if (isError(v)) { error = v; return; }
    if (fromRange && typeof v !== 'boolean' && typeof v !== 'number') return;
    const b = toBool(v);
    if (isError(b)) { error = b; return; }
    seen = true; result = combine(result, b);
  };
  for (const arg of args) { if (arg instanceof RangeValue) arg.each((v) => take(v, true)); else take(arg, false); }
  return error || (seen ? result : ERR.VALUE);
}

const FUNCTIONS = {
  SUM: numeric((n) => finite(n.reduce((a, b) => a + b, 0))),
  PRODUCT: numeric((n) => finite(n.reduce((a, b) => a * b, 1))),
  AVERAGE: numeric((n) => (n.length ? finite(n.reduce((a, b) => a + b, 0) / n.length) : ERR.DIV0)),
  MIN: numeric((n) => (n.length ? n.reduce((a, b) => (b < a ? b : a)) : 0)),
  MAX: numeric((n) => (n.length ? n.reduce((a, b) => (b > a ? b : a)) : 0)),
  MEDIAN: numeric((n) => { if (!n.length) return ERR.VALUE; const s = n.slice().sort((a, b) => a - b); const mid = s.length >> 1; return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2; }),
  COUNT: (args) => { let count = 0; for (const arg of args) { if (arg instanceof RangeValue) arg.each((v) => { if (typeof v === 'number') count += 1; }); else if (typeof arg === 'number' || (typeof arg === 'string' && NUMERIC_TEXT.test(arg)) || typeof arg === 'boolean') count += 1; } return count; },
  COUNTA: (args) => { let count = 0; for (const arg of args) { if (arg instanceof RangeValue) arg.each((v) => { if (v !== null) count += 1; }); else if (arg !== null) count += 1; } return count; },   // (a formula that gives "" is counted, and an error is)
  ROUND: math(2, (n, d = 0) => roundTo(n, d, 'half'), 1),
  ROUNDUP: math(2, (n, d = 0) => roundTo(n, d, 'up'), 1),
  ROUNDDOWN: math(2, (n, d = 0) => roundTo(n, d, 'down'), 1),
  INT: math(1, (n) => Math.floor(n)),
  ABS: math(1, (n) => Math.abs(n)),
  SQRT: math(1, (n) => (n < 0 ? NaN : Math.sqrt(n))),
  POWER: math(2, (a, b) => a ** b),
  MOD: math(2, (a, b) => (b === 0 ? Infinity : a - b * Math.floor(a / b))),
  NOT: (args) => { if (args.length !== 1) return ERR.VALUE; const b = one(args[0], toBool); return isError(b) ? b : !b; },
  AND: (args) => (args.length ? logical(args, true, (a, b) => a && b) : ERR.VALUE),
  OR: (args) => (args.length ? logical(args, false, (a, b) => a || b) : ERR.VALUE),
  ISBLANK: (args) => (args.length === 1 ? scalar(args[0]) === null : ERR.VALUE),
  ISNUMBER: (args) => (args.length === 1 ? typeof scalar(args[0]) === 'number' : ERR.VALUE),
  ISTEXT: (args) => (args.length === 1 ? typeof scalar(args[0]) === 'string' : ERR.VALUE),
  CONCAT: (args) => { let out = ''; let error = null; const take = (v) => { if (error) return; if (isError(v)) error = v; else out += toText(v); }; for (const arg of args) { if (arg instanceof RangeValue) arg.each(take); else take(arg); } return error || (out.length > SHEET_LIMITS.maxText ? ERR.VALUE : out); },
  LEN: text(1, (v) => toText(v).length),
  // CHAR(10) is a line break (=A1&CHAR(10)&B1); the other control characters are not text a cell shows
  CHAR: (args) => { if (args.length !== 1) return ERR.VALUE; const n = one(args[0], toNumber); if (isError(n)) return n; const code = Math.trunc(n); return code === 9 || code === 10 || code === 13 || (code >= 32 && code <= 126) || (code >= 160 && code <= 255) ? String.fromCharCode(code) : ERR.VALUE; },
  UPPER: text(1, (v) => toText(v).toUpperCase()),
  LOWER: text(1, (v) => toText(v).toLowerCase()),
  TRIM: text(1, (v) => toText(v).trim().replace(/ {2,}/g, ' ')),
  LEFT: text(2, (v, n = 1) => { const count = toNumber(n); return isError(count) ? count : count < 0 ? ERR.VALUE : toText(v).slice(0, Math.trunc(count)); }, 1),
  RIGHT: text(2, (v, n = 1) => { const count = toNumber(n); if (isError(count)) return count; if (count < 0) return ERR.VALUE; const s = toText(v); return Math.trunc(count) === 0 ? '' : s.slice(-Math.trunc(count)); }, 1),
  MID: text(3, (v, start, n) => { const from = toNumber(start); const count = toNumber(n); if (isError(from)) return from; if (isError(count)) return count; if (from < 1 || count < 0) return ERR.VALUE; return toText(v).substr(Math.trunc(from) - 1, Math.trunc(count)); }),
  COUNTIF: (args) => { if (args.length !== 2 || !(args[0] instanceof RangeValue)) return ERR.VALUE; const test = criterion(args[1]); let count = 0; args[0].each((v) => { if (test(v)) count += 1; }); return count; },
  SUMIF: (args) => {
    if (args.length < 2 || args.length > 3 || !(args[0] instanceof RangeValue) || (args[2] !== undefined && !(args[2] instanceof RangeValue))) return ERR.VALUE;
    const test = criterion(args[1]); const range = args[0]; const sumRange = args[2] || range;
    let total = 0; let error = null;
    range.each((v, row, col) => {
      if (error || !test(v)) return;
      const target = sumRange === range ? v : range.ctx.valueAt(sumRange.tab, sumRange.r1 + (row - range.r1), sumRange.c1 + (col - range.c1));
      if (isError(target)) error = target; else if (typeof target === 'number') total += target;
    });
    return error || finite(total);
  },
};
FUNCTIONS.CONCATENATE = FUNCTIONS.CONCAT;
/** The functions a formula may call (for the formula bar and the tests). */
export const FUNCTION_NAMES = Object.freeze([...Object.keys(FUNCTIONS), 'IF', 'IFERROR'].sort());

/**
 * What the formula bar's "fx" list says of every function above (and of IF and IFERROR, which the evaluator
 * handles itself): its category, how it is called, one line on what it gives, and an example. The ONE list of it:
 * tests/sheets-fill-fx.test.mjs fails when a function has no entry here, or an entry has no function.
 */
/**
 * The ARGUMENTS of a function, for what is said while a formula is typed (formulaAssist.js: the hint; formulaCheck.js:
 * what is wrong): `args` - each { name, kind, optional, repeating } - and the counts the evaluator takes, `min` and
 * `max` (Infinity with a repeating argument). The names, the [optional] brackets and the "…" (the argument before it
 * repeats) are read from the signature; the kinds are written beside it, one for each named argument:
 *   value      ONE value: a cell or anything that computes to one. A range of several cells there is #VALUE! in the
 *              evaluator (`scalar`; in ISBLANK / ISNUMBER / ISTEXT simply FALSE, in IFERROR the error it catches) -
 *              a range of ONE cell (B2:B2) is that cell, here as there.
 *   number, text, boolean   one value too, of that sort (the evaluator converts: "12" is a number, 1 is TRUE)
 *   criterion  one value: what COUNTIF / SUMIF compare with (">10", "alpha", 5)
 *   range      a REFERENCE and nothing else: the evaluator wants cells there (SUMIF's and COUNTIF's first, SUMIF's
 *              sum_range) - a range, or a single cell (B2 is B2:B2); a value (5, "x", SUM(B1:B3)) is #VALUE!
 *   values     any mix of values, cells and ranges (SUM's)
 * `min` is what the EVALUATOR needs, which for the functions over any number of values is less than the signature
 * says: SUM(), PRODUCT(), MIN(), MAX(), COUNT(), COUNTA() and CONCAT() compute (0, 1, 0, 0, 0, 0, ""), so their min
 * is 0, given here; AVERAGE(), MEDIAN(), AND() and OR() are errors, so theirs is the 1 of the signature.
 * tests/sheets-formula-check.test.mjs holds every kind and every count to the evaluator.
 */
function argsOf(signature, kinds) {
  const inner = signature.slice(signature.indexOf('(') + 1, signature.lastIndexOf(')')).trim();
  const names = inner ? inner.split(',').map((part) => part.trim()) : [];
  const repeats = names.length > 0 && names[names.length - 1] === '…';
  if (repeats) names.pop();
  const list = kinds.split(' ');
  if (list.length !== names.length) throw new Error(`${signature}: ${list.length} kinds for ${names.length} arguments`);
  return Object.freeze(names.map((part, index) => {
    const optional = part[0] === '[';
    return Object.freeze({ name: optional ? part.slice(1, -1) : part, kind: list[index], optional, repeating: repeats && index === names.length - 1 });
  }));
}
const info = (name, category, signature, description, example, kinds, min = null) => {
  const args = argsOf(signature, kinds);
  return Object.freeze({ name, category, signature, description, example, args, min: min === null ? args.filter((arg) => !arg.optional).length : min, max: args.some((arg) => arg.repeating) ? Infinity : args.length });
};
export const FUNCTION_CATEGORIES = Object.freeze(['Math', 'Statistics', 'Logic', 'Text']);
export const FUNCTION_INFO = Object.freeze([
  info('SUM', 'Math', 'SUM(value1, [value2], …)', 'Adds the numbers of cells, ranges and values.', '=SUM(B2:B6)', 'values values', 0),
  info('PRODUCT', 'Math', 'PRODUCT(value1, [value2], …)', 'Multiplies the numbers of cells, ranges and values.', '=PRODUCT(B2:B4)', 'values values', 0),
  info('ROUND', 'Math', 'ROUND(number, [places])', 'Rounds a number to a count of decimal places (halves away from zero).', '=ROUND(B2/3, 2)', 'number number'),
  info('ROUNDUP', 'Math', 'ROUNDUP(number, [places])', 'Rounds a number away from zero to a count of decimal places.', '=ROUNDUP(B2, 0)', 'number number'),
  info('ROUNDDOWN', 'Math', 'ROUNDDOWN(number, [places])', 'Rounds a number towards zero to a count of decimal places.', '=ROUNDDOWN(B2, 1)', 'number number'),
  info('INT', 'Math', 'INT(number)', 'Rounds a number down to the whole number below it.', '=INT(B2)', 'number'),
  info('ABS', 'Math', 'ABS(number)', 'The number without its sign (its absolute value).', '=ABS(B2-B3)', 'number'),
  info('SQRT', 'Math', 'SQRT(number)', 'The square root of a number.', '=SQRT(B2)', 'number'),
  info('POWER', 'Math', 'POWER(base, exponent)', 'A number raised to a power.', '=POWER(2, 10)', 'number number'),
  info('MOD', 'Math', 'MOD(number, divisor)', 'The remainder of a division.', '=MOD(B2, 7)', 'number number'),
  info('SUMIF', 'Math', 'SUMIF(range, criterion, [sum_range])', 'Adds the numbers of the cells whose row meets a condition.', '=SUMIF(C2:C9, "Team A", B2:B9)', 'range criterion range'),
  info('AVERAGE', 'Statistics', 'AVERAGE(value1, [value2], …)', 'The average (the mean) of the numbers.', '=AVERAGE(B2:B6)', 'values values'),
  info('MEDIAN', 'Statistics', 'MEDIAN(value1, [value2], …)', 'The middle number of the numbers in order.', '=MEDIAN(B2:B6)', 'values values'),
  info('MIN', 'Statistics', 'MIN(value1, [value2], …)', 'The smallest of the numbers.', '=MIN(B2:B6)', 'values values', 0),
  info('MAX', 'Statistics', 'MAX(value1, [value2], …)', 'The largest of the numbers.', '=MAX(B2:B6)', 'values values', 0),
  info('COUNT', 'Statistics', 'COUNT(value1, [value2], …)', 'How many of the cells and values are numbers.', '=COUNT(B2:B6)', 'values values', 0),
  info('COUNTA', 'Statistics', 'COUNTA(value1, [value2], …)', 'How many of the cells and values are not empty.', '=COUNTA(A2:A6)', 'values values', 0),
  info('COUNTIF', 'Statistics', 'COUNTIF(range, criterion)', 'How many cells of a range meet a condition.', '=COUNTIF(B2:B9, ">10")', 'range criterion'),
  info('IF', 'Logic', 'IF(condition, value_if_true, [value_if_false])', 'One value when a condition holds, another when it does not.', '=IF(B2>10, "big", "small")', 'boolean value value'),
  info('IFERROR', 'Logic', 'IFERROR(value, value_if_error)', 'The value, or another one when the value is an error.', '=IFERROR(B2/C2, 0)', 'value value'),
  info('AND', 'Logic', 'AND(condition1, [condition2], …)', 'TRUE when every condition holds.', '=AND(B2>0, C2>0)', 'values values'),
  info('OR', 'Logic', 'OR(condition1, [condition2], …)', 'TRUE when at least one condition holds.', '=OR(B2>10, C2>10)', 'values values'),
  info('NOT', 'Logic', 'NOT(condition)', 'TRUE when the condition does not hold, FALSE when it does.', '=NOT(B2>10)', 'boolean'),
  info('ISBLANK', 'Logic', 'ISBLANK(cell)', 'TRUE when the cell is empty.', '=ISBLANK(B2)', 'value'),
  info('ISNUMBER', 'Logic', 'ISNUMBER(value)', 'TRUE when the value is a number.', '=ISNUMBER(B2)', 'value'),
  info('ISTEXT', 'Logic', 'ISTEXT(value)', 'TRUE when the value is text.', '=ISTEXT(A2)', 'value'),
  info('CONCAT', 'Text', 'CONCAT(value1, [value2], …)', 'Joins texts, cells and ranges into one text.', '=CONCAT(A2, " ", B2)', 'values values', 0),
  info('CONCATENATE', 'Text', 'CONCATENATE(value1, [value2], …)', 'Joins texts, cells and ranges into one text (the older name of CONCAT).', '=CONCATENATE(A2, "-", B2)', 'values values', 0),
  info('LEN', 'Text', 'LEN(text)', 'The length of a text: how many characters it has.', '=LEN(A2)', 'text'),
  info('CHAR', 'Text', 'CHAR(code)', 'The character with a code: CHAR(10) is a line break.', '=A2&CHAR(10)&B2', 'number'),
  info('UPPER', 'Text', 'UPPER(text)', 'The text in capital letters.', '=UPPER(A2)', 'text'),
  info('LOWER', 'Text', 'LOWER(text)', 'The text in small letters.', '=LOWER(A2)', 'text'),
  info('TRIM', 'Text', 'TRIM(text)', 'The text without spaces at its ends and without doubled spaces.', '=TRIM(A2)', 'text'),
  info('LEFT', 'Text', 'LEFT(text, [count])', 'The first characters of a text.', '=LEFT(A2, 3)', 'text number'),
  info('RIGHT', 'Text', 'RIGHT(text, [count])', 'The last characters of a text.', '=RIGHT(A2, 3)', 'text number'),
  info('MID', 'Text', 'MID(text, start, count)', 'Characters from the middle of a text, from a position on.', '=MID(A2, 2, 4)', 'text number number'),
]);
/**
 * The functions a search finds, best first; without a query all of them, by category and then as listed. The
 * NAME counts first - the query is the name, begins it, is in it, or is its letters in order ("avg" finds
 * AVERAGE) - then the description: every word of the query is in the name, the category or the description
 * ("text length" finds LEN). Upper and lower case are the same.
 */
export function searchFunctions(query) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return FUNCTION_CATEGORIES.flatMap((category) => FUNCTION_INFO.filter((fn) => fn.category === category));
  const letters = q.replace(/[^a-z0-9]/g, '');
  const inOrder = (name) => { if (letters.length < 2) return false; let i = 0; for (const ch of name) { if (ch === letters[i]) i += 1; if (i === letters.length) return true; } return false; };
  const words = q.split(/\s+/);
  const found = [];
  FUNCTION_INFO.forEach((fn, order) => {
    const name = fn.name.toLowerCase();
    const all = `${name} ${fn.category} ${fn.description}`.toLowerCase();
    const rank = name === q ? 0 : name.startsWith(q) ? 1 : name.includes(q) ? 2 : inOrder(name) ? 3 : words.every((word) => all.includes(word)) ? 4 : -1;
    if (rank >= 0) found.push({ fn, rank, order });
  });
  return found.sort((a, b) => a.rank - b.rank || a.order - b.order).map((entry) => entry.fn);
}

// --- evaluation -------------------------------------------------------------------------------------------------
function tabOf(node, ctx) {
  if (node.sheet === null || node.sheet === undefined) return ctx.tab;
  return ctx.tabByName(node.sheet);
}
function evaluate(node, ctx) {
  switch (node.t) {
    case 'num': case 'str': case 'bool': case 'err': return node.v;
    case 'ref': { const tab = tabOf(node, ctx); return tab < 0 ? ERR.REF : ctx.valueAt(tab, node.row, node.col); }
    case 'range': { const tab = tabOf(node, ctx); return tab < 0 ? ERR.REF : new RangeValue(ctx, tab, node.r1, node.c1, node.r2, node.c2); }
    case 'neg': { const n = one(evaluate(node.x, ctx), toNumber); return isError(n) ? n : -n; }
    case 'pos': { const n = one(evaluate(node.x, ctx), toNumber); return n; }
    case 'pct': { const n = one(evaluate(node.x, ctx), toNumber); return isError(n) ? n : n / 100; }
    case 'bin': {
      const left = scalar(evaluate(node.l, ctx)); if (isError(left)) return left;
      const right = scalar(evaluate(node.r, ctx)); if (isError(right)) return right;
      const op = node.op;
      if (op === '&') { const joined = toText(left) + toText(right); return joined.length > SHEET_LIMITS.maxText ? ERR.VALUE : joined; }
      if (op === '=' || op === '<>' || op === '<' || op === '>' || op === '<=' || op === '>=') {
        const c = compare(left, right);
        return op === '=' ? c === 0 : op === '<>' ? c !== 0 : op === '<' ? c < 0 : op === '>' ? c > 0 : op === '<=' ? c <= 0 : c >= 0;
      }
      const a = toNumber(left); if (isError(a)) return a;
      const b = toNumber(right); if (isError(b)) return b;
      if (op === '+') return finite(a + b);
      if (op === '-') return finite(a - b);
      if (op === '*') return finite(a * b);
      if (op === '/') return b === 0 ? ERR.DIV0 : finite(a / b);
      return finite(a ** b);   // ^
    }
    case 'call': {
      // IF and IFERROR evaluate only the branch that is taken
      if (node.name === 'IF') {
        if (node.args.length < 2 || node.args.length > 3) return ERR.VALUE;
        const test = one(evaluate(node.args[0], ctx), toBool);
        if (isError(test)) return test;
        if (test) return scalarOrRange(evaluate(node.args[1], ctx));
        return node.args.length === 3 ? scalarOrRange(evaluate(node.args[2], ctx)) : false;
      }
      if (node.name === 'IFERROR') {
        if (node.args.length !== 2) return ERR.VALUE;
        const value = scalar(evaluate(node.args[0], ctx));
        return isError(value) ? scalar(evaluate(node.args[1], ctx)) : value;
      }
      const fn = Object.prototype.hasOwnProperty.call(FUNCTIONS, node.name) ? FUNCTIONS[node.name] : null;
      if (!fn) return ERR.NAME;
      // a cell reference written as an argument (D2, Data!D2) is a range of one cell, as a spreadsheet has it: what
      // a function does with the cells of a range it does with that cell - SUM skips its text, COUNTA its blank,
      // SUMIF takes it as its range - and a function of one value reads the cell (`scalar`)
      const args = [];
      for (const arg of node.args) {
        let value;
        if (arg.t === 'ref') { const tab = tabOf(arg, ctx); value = tab < 0 ? ERR.REF : new RangeValue(ctx, tab, arg.row, arg.col, arg.row, arg.col); }
        else value = evaluate(arg, ctx);
        if (isError(value)) return value;
        args.push(value);
      }
      return fn(args);
    }
    default: return ERR.SYNTAX;
  }
}
const scalarOrRange = (value) => scalar(value);

/** The references of a tree: fn({ sheet, r1, c1, r2, c2 }) for each cell and each range it reads. */
function references(node, fn) {
  if (!node) return;
  if (node.t === 'ref') fn({ sheet: node.sheet, r1: node.row, c1: node.col, r2: node.row, c2: node.col });
  else if (node.t === 'range') fn(node);
  else if (node.t === 'bin') { references(node.l, fn); references(node.r, fn); }
  else if (node.t === 'neg' || node.t === 'pos' || node.t === 'pct') references(node.x, fn);
  else if (node.t === 'call') for (const arg of node.args) references(arg, fn);
}

/** The references of a formula's tree, for the dependency graph (recalc.js). */
export const formulaReferences = references;
/**
 * A formula's value, as its cell shows it: evaluated in `ctx` - { tab, tabByName(name), valueAt(tab, row, col),
 * eachInRange(tab, r1, c1, r2, c2, fn) }. A tree that could not be read (null) is #ERROR!; a formula that reads a
 * blank cell shows 0.
 */
export function evaluateFormula(ast, ctx) {
  let value;
  if (!ast) return ERR.SYNTAX;
  try { value = scalar(evaluate(ast, ctx)); } catch { value = ERR.VALUE; }
  if (value === null || value === undefined) value = 0;
  if (typeof value === 'number' && !Number.isFinite(value)) value = ERR.VALUE;
  return value;
}
// computeSheet(sheet) - the whole sheet recalculated - is the dependency graph's first evaluation: recalc.js
export { computeSheet } from './recalc.js';

// --- rewriting and reading a formula's text -------------------------------------------------------------------
const quoteSheet = (name) => (/^[A-Za-z_][A-Za-z0-9_.]*$/.test(name) ? name : `'${name.replace(/'/g, "''")}'`);
/** A tab's name as a formula writes it before the "!": as it is, or in single quotes when it needs them ('Q1 Sales'). */
export const quoteSheetName = quoteSheet;
/**
 * Can a reference go at the caret (`from`..`to`: what is selected there is replaced) of a formula that is being
 * typed - is it the place where a click on a cell puts that cell's address? After "=", "(", "," an operator or
 * the ":" of a range, with the end of the text, a closing bracket, a comma or an operator after it; never inside
 * a text in quotes, never in a text that is no formula.
 */
export function referencePlace(text, from, to = from) {
  if (typeof text !== 'string' || text[0] !== '=' || !(from >= 1) || to < from || to > text.length) return false;
  let quotes = 0;
  for (let i = 0; i < from; i++) if (text[i] === '"') quotes += 1;
  if (quotes % 2) return false;
  let before = from - 1;
  while (before > 0 && /\s/.test(text[before])) before -= 1;
  if (!'=(,+-*/^&<>:'.includes(text[before])) return false;
  let after = to;
  while (after < text.length && /\s/.test(text[after])) after += 1;
  return after >= text.length || '),+-*/^&<>:'.includes(text[after]);
}
/**
 * The cells a formula's text names, for the outlines in the grid while it is typed: [{ sheet, r1, c1, r2, c2 }]
 * (`sheet`: the tab's name as written, null for the formula's own tab; a whole column has r2 Infinity). A text
 * that cannot be read names none.
 */
export function formulaRefs(text) {
  const tokens = typeof text === 'string' && text[0] === '=' ? tokenize(text) : null;
  const refs = [];
  if (!tokens) return refs;
  for (let index = 0; index < tokens.length; index++) {
    const token = tokens[index];
    if (token.k === 'cols') { refs.push({ sheet: token.sheet, r1: 0, c1: Math.min(token.a, token.b), r2: Infinity, c2: Math.max(token.a, token.b) }); continue; }
    if (token.k !== 'ref') continue;
    const colon = tokens[index + 1]; const other = tokens[index + 2];
    if (colon && colon.k === 'colon' && other && other.k === 'ref' && other.sheet === null) {
      refs.push({ sheet: token.sheet, r1: Math.min(token.row, other.row), c1: Math.min(token.col, other.col), r2: Math.max(token.row, other.row), c2: Math.max(token.col, other.col) });
      index += 2;
    } else refs.push({ sheet: token.sheet, r1: token.row, c1: token.col, r2: token.row, c2: token.col });
  }
  return refs;
}
/**
 * A formula after a tab was renamed: every reference to the tab `from` (in any case) now names `to`, quoted when
 * the name needs it. A formula that cannot be read, or that does not read that tab, comes back as it is.
 */
export function renameSheetInFormula(text, from, to) {
  if (typeof text !== 'string') return text;
  const tokens = tokenize(text);
  if (!tokens) return text;
  const wanted = String(from).toLowerCase();
  let out = ''; let last = 0;
  for (const token of tokens) {
    if ((token.k !== 'ref' && token.k !== 'cols') || token.sheet === null || token.sheet.toLowerCase() !== wanted) continue;
    out += `${text.slice(last, token.s)}${quoteSheet(to)}!`;
    last = token.rs;
  }
  return last === 0 ? text : out + text.slice(last);
}

/**
 * The formula moved by (rows, cols): what a copy to another cell, or a sorted row, reads. Relative references
 * move with it, $ ones stay; one that would leave the sheet becomes #REF!. Text that cannot be read is returned
 * unchanged.
 */
export function shiftFormula(text, rows, cols) {
  if ((rows === 0 && cols === 0) || typeof text !== 'string') return text;
  const tokens = tokenize(text);
  if (!tokens) return text;
  let out = ''; let last = 0;
  for (const token of tokens) {
    if (token.k !== 'ref' && token.k !== 'cols') continue;
    out += text.slice(last, token.s);
    const prefix = token.sheet !== null ? `${quoteSheet(token.sheet)}!` : '';
    if (token.k === 'ref') {
      const row = token.absRow ? token.row : token.row + rows;
      const col = token.absCol ? token.col : token.col + cols;
      out += row < 0 || col < 0 || row >= SHEET_LIMITS.maxRows || col >= SHEET_LIMITS.maxCols ? '#REF!' : `${prefix}${token.absCol ? '$' : ''}${colName(col)}${token.absRow ? '$' : ''}${row + 1}`;
    } else {
      const a = token.absA ? token.a : token.a + cols; const b = token.absB ? token.b : token.b + cols;
      out += a < 0 || b < 0 || a >= SHEET_LIMITS.maxCols || b >= SHEET_LIMITS.maxCols ? '#REF!' : `${prefix}${token.absA ? '$' : ''}${colName(a)}:${token.absB ? '$' : ''}${colName(b)}`;
    }
    last = token.e;
  }
  return out + text.slice(last);
}

// --- rows and columns inserted or deleted ---------------------------------------------------------------------------
// A change of a tab's structure: { axis: 'row' | 'col', at, count, insert } - `count` rows (columns) inserted BEFORE
// index `at`, or the `count` of them from `at` deleted. One description for both axes: what follows reads
// positions "along the axis" and never names rows or columns.
/** Where the row / column `i` is after the change: -1 when it was deleted. */
export function moveIndex(i, change) {
  if (change.insert) return i >= change.at ? i + change.count : i;
  if (i < change.at) return i;
  return i >= change.at + change.count ? i - change.count : -1;
}
/** Where the span a..b (inclusive) is after the change: [a, b], grown by what was inserted inside it, shrunk by what was deleted of it - null when all of it was deleted. */
export function moveSpan(a, b, change) {
  if (change.insert) return [moveIndex(a, change), moveIndex(b, change)];
  const end = change.at + change.count;
  if (a >= change.at && b < end) return null;
  return [a < change.at ? a : a >= end ? a - change.count : change.at, b < change.at ? b : b >= end ? b - change.count : change.at - 1];
}
/**
 * A formula after rows or columns were inserted into, or deleted from, the tab `tabName`: as spreadsheet programs
 * rewrite it. A reference past the change moves with its cell (relative or $: both name a cell, and the cell
 * moved); a range grows by what is inserted inside it and shrinks by what is deleted of it; a reference to a
 * deleted cell, and a range that is deleted whole, become #REF!. `own`: the formula is on that tab (its
 * references without a tab name are to it); on another tab only the references that name the tab change.
 * References to other tabs are never touched. Text that cannot be read is returned unchanged.
 */
export function restructureFormula(text, change, own, tabName) {
  if (typeof text !== 'string') return text;
  const tokens = tokenize(text);
  if (!tokens) return text;
  const wanted = String(tabName).toLowerCase();
  const rowAxis = change.axis === 'row';
  const most = rowAxis ? SHEET_LIMITS.maxRows : SHEET_LIMITS.maxCols;
  const here = (token) => (token.sheet === null ? own : token.sheet.toLowerCase() === wanted);
  const prefixOf = (token) => (token.sheet !== null ? `${quoteSheet(token.sheet)}!` : '');
  const cellText = (token, row, col) => `${token.absCol ? '$' : ''}${colName(col)}${token.absRow ? '$' : ''}${row + 1}`;
  let out = ''; let last = 0; let changed = false;
  const put = (from, to, piece) => { out += text.slice(last, from) + piece; last = to; if (text.slice(from, to) !== piece) changed = true; };
  for (let index = 0; index < tokens.length; index++) {
    const token = tokens[index];
    if (token.k === 'cols') {
      if (rowAxis || !here(token)) continue;
      const span = moveSpan(Math.min(token.a, token.b), Math.max(token.a, token.b), change);
      if (!span || span[1] >= most) { put(token.s, token.e, '#REF!'); continue; }
      const [a, b] = token.a <= token.b ? span : [span[1], span[0]];
      put(token.s, token.e, `${prefixOf(token)}${token.absA ? '$' : ''}${colName(a)}:${token.absB ? '$' : ''}${colName(b)}`);
      continue;
    }
    if (token.k !== 'ref') continue;
    const colon = tokens[index + 1]; const other = tokens[index + 2];
    const pair = colon && colon.k === 'colon' && other && other.k === 'ref' && other.sheet === null;
    if (!here(token)) { if (pair) index += 2; continue; }
    const of = (t) => (rowAxis ? t.row : t.col);
    const at = (t, v) => (rowAxis ? cellText(t, v, t.col) : cellText(t, t.row, v));
    if (pair) {
      index += 2;
      const span = moveSpan(Math.min(of(token), of(other)), Math.max(of(token), of(other)), change);
      if (!span || span[1] >= most) { put(token.s, other.e, '#REF!'); continue; }
      const [a, b] = of(token) <= of(other) ? span : [span[1], span[0]];
      put(token.s, other.e, `${prefixOf(token)}${at(token, a)}:${at(other, b)}`);
      continue;
    }
    const to = moveIndex(of(token), change);
    put(token.s, token.e, to < 0 || to >= most ? '#REF!' : `${prefixOf(token)}${at(token, to)}`);
  }
  return changed ? out + text.slice(last) : text;
}

/**
 * The formula of a row that a SORT moves from row `from` to row `to` (0-based): the references to its OWN row -
 * =B3*C3 in row 3, a range of that one row (B3:D3) - follow it (relative ones; a $ row stays); every other
 * reference keeps its address: a constant in a cell above the table, another row, a range over the column
 * (=B3/SUM(B2:B9)), another tab. So a sorted row never gains a #REF!, and nothing outside its row is read from
 * another place than before. Text that cannot be read is returned unchanged.
 */
export function moveRowFormula(text, from, to) {
  if (from === to || typeof text !== 'string') return text;
  const tokens = tokenize(text);
  if (!tokens) return text;
  let out = ''; let last = 0;
  tokens.forEach((token, index) => {
    if (token.k !== 'ref' || token.sheet !== null || token.absRow || token.row !== from) return;
    // one end of a range that spans other rows too: the range keeps its address
    const before = tokens[index - 1]; const after = tokens[index + 1];
    const other = after && after.k === 'colon' ? tokens[index + 2] : before && before.k === 'colon' ? tokens[index - 2] : null;
    if (other && !(other.k === 'ref' && !other.absRow && other.row === from)) return;
    out += `${text.slice(last, token.s)}${token.absCol ? '$' : ''}${colName(token.col)}${to + 1}`;
    last = token.e;
  });
  return out + text.slice(last);
}

/** The rows a formula's RANGES span on its own tab: [{ r1, r2, c1, c2 }] (A2:C9; whole columns are left out). */
export function formulaRanges(text) {
  const tokens = typeof text === 'string' ? tokenize(text) : null;
  const ranges = [];
  if (!tokens) return ranges;
  tokens.forEach((token, index) => {
    const colon = tokens[index + 1]; const other = tokens[index + 2];
    if (token.k === 'ref' && token.sheet === null && colon && colon.k === 'colon' && other && other.k === 'ref' && other.sheet === null) ranges.push({ r1: Math.min(token.row, other.row), r2: Math.max(token.row, other.row), c1: Math.min(token.col, other.col), c2: Math.max(token.col, other.col) });
  });
  return ranges;
}

/** The formula's text in pieces for the formula bar: [{ text, kind }] - kind 'ref' | 'xref' (a reference to another tab) | 'fn' | 'num' | 'str' | 'plain'. */
export function formulaSpans(text) {
  const tokens = typeof text === 'string' && text[0] === '=' ? tokenize(text) : null;
  if (!tokens) return [{ text: String(text ?? ''), kind: 'plain' }];
  const spans = []; let last = 0;
  const push = (to, kind) => { if (to > last) { spans.push({ text: text.slice(last, to), kind }); last = to; } };
  tokens.forEach((token, index) => {
    push(token.s, 'plain');
    let end = token.e; let kind = 'plain';
    if (token.k === 'ref' || token.k === 'cols') {
      kind = token.sheet === null ? 'ref' : 'xref';
      // a range reads as one piece: A1:C4
      const colon = tokens[index + 1]; const other = tokens[index + 2];
      if (token.k === 'ref' && colon && colon.k === 'colon' && other && other.k === 'ref' && other.sheet === null) end = other.e;
    } else if (token.k === 'name') kind = tokens[index + 1] && tokens[index + 1].k === 'lp' ? 'fn' : 'plain';
    else if (token.k === 'num') kind = 'num';
    else if (token.k === 'str') kind = 'str';
    if (end > last) push(end, kind);
  });
  push(text.length, 'plain');
  return spans;
}
