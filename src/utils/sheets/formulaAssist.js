/**
 * What a formula that is being typed needs said about it at the caret (the list of matching functions and the
 * hint of the function the caret is in - src/components/features/sheets/SheetFormulaAssist.jsx). Pure: the text
 * and the caret in, what to show out. The functions are the evaluator's own list (formula.js FUNCTION_INFO).
 *
 * The text is read as it is typed - unfinished, so not by the tokenizer, which gives up on a text it cannot
 * read: a scan that knows the texts in double quotes ("a, b(") and the tab names in single quotes
 * ('Q1, Sales'!A1), in which a comma or a bracket is no comma and no bracket of the formula.
 */
import { FUNCTION_INFO } from './formula.js';

const BY_NAME = new Map(FUNCTION_INFO.map((fn) => [fn.name, fn]));
const NAME_CHAR = /[A-Za-z0-9_.]/;
const NAME = /^[A-Za-z_][A-Za-z0-9_.]*$/;
const SPACE = /\s/;
/** What a function's name may follow: the "=", an opening bracket, an argument's comma, an operator. */
const BEFORE_NAME = '=(,;+-*/^&<>';

/**
 * The formula's text up to `end`, read for its brackets: the calls and groups that are open there, outermost
 * first - { name (upper case; null for a bracket that is no call), from (where the name starts), arg (the commas
 * passed at this level) } - and whether `end` is inside a text in quotes or a quoted tab name.
 */
function scan(text, end) {
  const open = [];
  let quoted = false;
  let i = 1;
  while (i < end) {
    const ch = text[i];
    if (ch === '"' || ch === "'") {
      // (a quote written twice inside is the quote itself: "say ""hi""", 'Bob''s')
      let j = i + 1;
      for (;;) {
        if (j >= end) { quoted = true; break; }
        if (text[j] === ch) { if (text[j + 1] === ch && j + 1 < end) { j += 2; continue; } break; }
        j += 1;
      }
      if (quoted) break;
      i = j + 1; continue;
    }
    if (ch === '(') {
      let to = i;
      while (to > 1 && SPACE.test(text[to - 1])) to -= 1;
      let from = to;
      while (from > 1 && NAME_CHAR.test(text[from - 1])) from -= 1;
      const word = text.slice(from, to);
      open.push({ name: NAME.test(word) ? word.toUpperCase() : null, from, arg: 0 });
    } else if (ch === ')') open.pop();
    else if ((ch === ',' || ch === ';') && open.length) open[open.length - 1].arg += 1;
    i += 1;
  }
  return { open, quoted };
}

/**
 * The beginning of a function's name right before the caret of a formula: { from, to, prefix } - the letters
 * typed (as typed) and where they are in the text, `to` the caret - or null. A name can begin after "=", "(", an
 * argument's comma or an operator, with spaces between or not; the caret is at the end of the word (not in the
 * middle of one, not before the "!" of a tab's name); never in a text in quotes, never in a text that is no
 * formula.
 */
export function functionPrefix(text, caret) {
  if (typeof text !== 'string' || text[0] !== '=' || !(caret >= 2) || caret > text.length) return null;
  const after = text[caret];
  if (after !== undefined && (NAME_CHAR.test(after) || after === '!' || after === '$')) return null;
  let from = caret;
  while (from > 1 && NAME_CHAR.test(text[from - 1])) from -= 1;
  const prefix = text.slice(from, caret);
  if (!NAME.test(prefix)) return null;
  let before = from - 1;
  while (before > 0 && SPACE.test(text[before])) before -= 1;
  if (!BEFORE_NAME.includes(text[before])) return null;
  if (scan(text, from).quoted) return null;
  return { from, to: caret, prefix };
}

/**
 * The functions offered for the letters typed, best first: the names that BEGIN with them, in alphabetical order,
 * then - for two letters or more - the names that hold them elsewhere ("IF": IF, IFERROR, then COUNTIF, SUMIF).
 * By the name alone, in any case: a word of a description is no match here, where Enter takes the first one
 * (=TRUE must stay =TRUE).
 */
export function suggestFunctions(prefix) {
  const q = String(prefix || '').toUpperCase();
  if (!q) return [];
  const begins = []; const holds = [];
  for (const fn of FUNCTION_INFO) {
    if (fn.name.startsWith(q)) begins.push(fn);
    else if (q.length >= 2 && fn.name.includes(q)) holds.push(fn);
  }
  const byName = (a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
  return [...begins.sort(byName), ...holds.sort(byName)];
}

/**
 * The text after a suggestion is taken: the letters typed (`from`..`to`) become NAME( and the caret is inside
 * the bracket - of the bracket that is already there, when one follows. { text, caret }.
 */
export function acceptFunction(text, from, to, name) {
  const rest = text.slice(to);
  const bracket = rest[0] === '(' ? '' : '(';
  return { text: `${text.slice(0, from)}${name}${bracket}${rest}`, caret: from + name.length + 1 };
}

/**
 * The function whose brackets the caret of a formula is in: { name, arg, from, info } - `arg` the argument the
 * caret is in, counted from 0 by the commas of that very call (a comma in a text, in a quoted tab name, in a call
 * or a bracket inside it is not one of them), `from` where the name starts, `info` its FUNCTION_INFO entry. The
 * innermost call wins: in =ROUND(SUM(A1, it is SUM; after SUM's closing bracket it is ROUND again. null outside
 * every call, in a call of a name that is no function, and in a text that is no formula.
 */
export function functionAt(text, caret) {
  const call = callAt(text, caret);
  return call && call.info ? call : null;
}
/** The same for any name: the call the caret is in, `info` null when its name is no function (what is wrong with it is said there too). */
export function callAt(text, caret) {
  if (typeof text !== 'string' || text[0] !== '=' || !(caret >= 1) || caret > text.length) return null;
  const { open } = scan(text, caret);
  for (let i = open.length - 1; i >= 0; i--) {
    const call = open[i];
    if (call.name === null) continue;   // (a bracket that only groups: the call around it)
    return { name: call.name, arg: call.arg, from: call.from, info: BY_NAME.get(call.name) || null };
  }
  return null;
}

/**
 * A function's signature in pieces for the hint: { name, params: [{ text, active }] } - 'SUMIF(range, criterion,
 * [sum_range])' with argument 1 has "criterion" active. A signature that ends in "…" takes any number: past its
 * named ones the "…" is the active piece. Past the last argument of any other, none is.
 */
export function signatureParts(signature, arg = -1) {
  const open = signature.indexOf('(');
  const name = open < 0 ? signature : signature.slice(0, open);
  const inner = open < 0 ? '' : signature.slice(open + 1, signature.lastIndexOf(')'));
  const names = inner.trim() ? inner.split(',').map((part) => part.trim()) : [];
  const more = names.length > 0 && names[names.length - 1] === '…';
  const active = arg < 0 ? -1 : arg < names.length ? arg : more ? names.length - 1 : -1;
  return { name, params: names.map((part, index) => ({ text: part, active: index === active })) };
}
