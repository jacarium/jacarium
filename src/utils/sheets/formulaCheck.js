/**
 * What is wrong with a formula as it is written - said while it is typed (the red underline in the formula bar,
 * the reason in the hint: SheetFormulaAssist), never enforced: any text can be typed and put into a cell, and
 * the cell then shows what the evaluator makes of it (#VALUE!, #NAME?, #ERROR!).
 *
 * Pure and cheap: the tokens of the text (formula.js tokenize) walked once - no tree, no evaluation, no sheet.
 * It reads a formula that is not finished (brackets still open), so a call is checked while it is typed.
 *
 * What it says, by the arguments each function takes (formula.js FUNCTION_INFO `args`, `min`, `max` - set from
 * what the evaluator does, and held to it by tests/sheets-formula-check.test.mjs):
 *   - a RANGE where one value is taken (ROUND(B2:B9, 2)): a range of more than one cell there is #VALUE! (or a
 *     wrong answer) in the evaluator, a range of one cell (B2:B2) is that cell and is not flagged;
 *   - something that is no reference where a range is taken (SUMIF(5, ...), SUMIF(A1:A3, 1, SUM(B1:B3)): the
 *     evaluator wants cells there, a value is #VALUE!) - once the argument is finished. A single cell is a range
 *     of one cell (SUMIF(B2, ...) is SUMIF(B2:B2, ...)) and is not flagged;
 *   - a range as an operand (A1:A3*2): an operator takes one value;
 *   - more arguments than the function takes; fewer than it needs, once its bracket is closed;
 *   - a call of a name that is no function;
 *   - a closing bracket that closes nothing. (A bracket still open is not flagged: the end of the edit closes it.)
 * Only what is wrong whatever the cells hold: the kinds "number", "text" and "boolean" are checked as "one
 * value" - the evaluator converts values, and whether "12" is a number is the cell's affair.
 *
 * checkFormula(text): [{ from, to, message, call }] in the order of the text - `from`..`to` what to underline,
 * `call` where the name of the call it is about starts (null for a problem of no call).
 */
import { FUNCTION_INFO, tokenize } from './formula.js';

const BY_NAME = new Map(FUNCTION_INFO.map((fn) => [fn.name, fn]));
const SINGLE = new Set(['value', 'number', 'text', 'boolean', 'criterion']);
const article = (word) => (/^[aeiou]/i.test(word) ? 'an' : 'a');
const plural = (n) => (n === 1 ? '1 argument' : `${n} arguments`);

/** The tokens of a text that may end inside a text in quotes: read with the quote closed. */
function tokensOf(text) {
  const tokens = tokenize(text);
  if (tokens) return tokens;
  let quotes = 0;
  for (let i = 1; i < text.length; i++) if (text[i] === '"') quotes += 1;   // (a tab name in quotes holds no double quote that matters: such a text is not read at all)
  return quotes % 2 ? tokenize(`${text}"`) : null;
}

let last = { text: null, issues: [] };
export function checkFormula(text) {
  if (typeof text !== 'string' || text[0] !== '=') return [];
  if (last.text === text) return last.issues;
  const issues = [];
  const tokens = tokensOf(text);
  if (tokens) walk(text, tokens, issues);
  issues.sort((a, b) => a.from - b.from || a.to - b.to);
  last = { text, issues };
  return issues;
}

function walk(text, tokens, issues) {
  const end = Math.min(text.length, tokens.length ? Math.max(...tokens.map((t) => t.e)) : text.length);
  const say = (from, to, message, call = null) => issues.push({ from, to: Math.min(to, text.length), message, call });
  const frame = (name, from, open) => ({ name, from, open, args: [[]], commas: 0 });
  const root = frame(null, 0, 0);
  const stack = [root];
  const top = () => stack[stack.length - 1];
  const put = (item) => { const args = top().args; args[args.length - 1].push(item); };

  /** What an argument is: 'range' (of more than one cell), 'cells' (a range of one cell: B2:B2), 'cell' (B2: a range of one cell where a range is taken, that cell where one value is), 'other', 'empty'. */
  const shapeOf = (items) => {
    if (!items.length) return 'empty';
    if (items.length > 1) return 'other';
    const item = items[0];
    return item.k === 'range' ? (item.multi ? 'range' : 'cells') : item.k === 'cell' ? 'cell' : item.k === 'group' ? item.shape : 'other';
  };
  /** A range of more than one cell among several pieces: the operand of an operator. */
  const operands = (items, call) => {
    if (items.length < 2) return;
    for (const item of items) if ((item.k === 'range' && item.multi) || (item.k === 'group' && item.shape === 'range')) say(item.s, item.e, `An operator takes one value, not a range (${text.slice(item.s, item.e)})`, call);
  };
  /** A call's arguments against what its function takes. `closed`: its bracket is; else its last argument may still be typed. */
  const check = (call, closed, close) => {
    for (const items of call.args) operands(items, call.name === null ? null : call.from);
    if (call.name === null) return;
    const info = BY_NAME.get(call.name);
    if (!info) { say(call.from, call.from + call.name.length, `No function named ${call.name}`, call.from); return; }
    const count = call.args.length === 1 && !call.args[0].length ? 0 : call.args.length;
    call.args.forEach((items, index) => {
      if (!items.length) return;
      const from = items[0].s; const to = items[items.length - 1].e;
      if (index >= info.max) return;
      const spec = info.args[Math.min(index, info.args.length - 1)];
      const shape = shapeOf(items);
      const done = closed || index < call.args.length - 1;
      if (SINGLE.has(spec.kind) && shape === 'range') say(from, to, `${info.name}: ${spec.name} takes one value, not a range (${text.slice(from, to)})`, call.from);
      else if (spec.kind === 'range' && done && shape !== 'range' && shape !== 'cells' && shape !== 'cell') say(from, to, `${info.name}: ${spec.name} takes a range of cells`, call.from);
    });
    if (count > info.max) {
      const extra = call.args.slice(info.max).flat();
      const from = extra.length ? extra[0].s : call.open + 1; const to = extra.length ? extra[extra.length - 1].e : (closed ? close : end);
      say(from, Math.max(to, from + 1), info.max === 0 ? `${info.name} takes no arguments` : info.min === info.max ? `${info.name} takes ${plural(info.max)}` : `${info.name} takes at most ${plural(info.max)}`, call.from);
    } else if (closed && count < info.min) {
      const missing = info.args[Math.min(count, info.args.length - 1)];
      say(close, close + 1, info.max === Infinity ? `${info.name} needs at least ${plural(info.min)}` : `${info.name} needs ${article(missing.name)} ${missing.name}`, call.from);
    }
  };

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (token.k === 'lp') {
      const before = tokens[i - 1];
      const args = top().args; const items = args[args.length - 1];
      // (a name right before the bracket is the function called: it is the call's, no piece of the argument)
      if (before && before.k === 'name' && items.length && items[items.length - 1].token === before) { items.pop(); stack.push(frame(before.v.toUpperCase(), before.s, token.s)); }
      else stack.push(frame(null, token.s, token.s));
    } else if (token.k === 'rp') {
      if (stack.length === 1) { say(token.s, token.e, 'A closing bracket without an opening one'); continue; }
      const call = stack.pop();
      check(call, true, token.s);
      put({ k: call.name === null ? 'group' : 'call', shape: call.name === null && call.args.length === 1 ? shapeOf(call.args[0]) : 'other', s: call.from, e: token.e });
    } else if (token.k === 'comma') {
      // (a comma outside every call, or in a bracket that only groups, is no formula: nothing is said of its pieces)
      top().args.push([]);
    } else if (token.k === 'cols') put({ k: 'range', multi: true, s: token.s, e: token.e });
    else if (token.k === 'ref') {
      const colon = tokens[i + 1]; const other = tokens[i + 2];
      if (colon && colon.k === 'colon' && other && other.k === 'ref' && other.sheet === null) {
        put({ k: 'range', multi: other.row !== token.row || other.col !== token.col, s: token.s, e: other.e });
        i += 2;
      } else put({ k: 'cell', s: token.s, e: token.e });
    } else put({ k: token.k, token, s: token.s, e: token.e });
  }
  // (the brackets still open: checked as far as they are written)
  while (stack.length > 1) {
    const call = stack.pop();
    check(call, false, end);
    put({ k: 'call', shape: 'other', s: call.from, e: end });
  }
  for (const items of root.args) operands(items, null);
}

/**
 * The pieces of the formula bar's colouring (formula.js formulaSpans) with what is wrong marked: a piece that
 * lies in a problem has `problem: true` - cut where a problem begins or ends inside it.
 */
export function markProblems(spans, issues) {
  if (!issues.length) return spans;
  const out = []; let at = 0;
  for (const span of spans) {
    const stop = at + span.text.length;
    const cuts = new Set([at, stop]);
    for (const issue of issues) { if (issue.from > at && issue.from < stop) cuts.add(issue.from); if (issue.to > at && issue.to < stop) cuts.add(issue.to); }
    const points = [...cuts].sort((a, b) => a - b);
    for (let i = 0; i < points.length - 1; i++) {
      const from = points[i]; const to = points[i + 1];
      const piece = { ...span, text: span.text.slice(from - at, to - at) };
      if (issues.some((issue) => issue.from < to && issue.to > from)) piece.problem = true;
      out.push(piece);
    }
    at = stop;
  }
  return out;
}
