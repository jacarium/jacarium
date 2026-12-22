/**
 * A formula as it is put into its cell when the edit ends (Enter, Tab, a click elsewhere, "Done"): the closing
 * brackets that were not typed are added at its end, as spreadsheet programs do - =SUM(A2:B2 becomes
 * =SUM(A2:B2), =ROUND(SUM(A1:A3 becomes =ROUND(SUM(A1:A3)) - and so is the closing quote of a text that was
 * left open (="abc becomes ="abc", =LEN("abc becomes =LEN("abc")).
 *
 * Only at the END, and only when the formula can be read with them (formula.js parseFormula): a text that still
 * cannot be read is left as it was typed, and so is one that reads as it is. Nothing that was typed is removed
 * or moved - a closing bracket too many stays the error it is. A bracket in a text ("a (b") or in a quoted tab
 * name ('Q1 (old)'!A1) is no bracket of the formula; a tab name left open is not closed (it names nothing yet).
 */
import { SHEET_LIMITS } from './model.js';
import { parseFormula } from './formula.js';

export function completeFormula(text) {
  if (typeof text !== 'string' || text[0] !== '=' || text.length < 2 || parseFormula(text)) return text;
  let open = 0; let quote = null;
  for (let i = 1; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      if (ch !== quote) continue;
      if (text[i + 1] === quote) i += 1; else quote = null;   // (a quote written twice is the quote itself)
    } else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '(') open += 1;
    else if (ch === ')') { if (open === 0) return text; open -= 1; }
  }
  if (quote === "'" || (!open && !quote)) return text;
  const done = `${text}${quote ? '"' : ''}${')'.repeat(open)}`;
  return done.length <= SHEET_LIMITS.maxText && parseFormula(done) ? done : text;
}
