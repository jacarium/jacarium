/**
 * Sheets, without a browser: the closing brackets a formula is given when its edit ends
 * (src/utils/sheets/formulaComplete.js completeFormula) - =SUM(A2:B2 is put into the cell as =SUM(A2:B2).
 *
 *  - the brackets still open are closed at the end, nested ones too; a text left open is closed with its quote;
 *  - a bracket in a text or in a quoted tab name is no bracket of the formula;
 *  - a formula that reads as it is, and a text that is no formula, come back as they are;
 *  - nothing typed is removed or moved: a closing bracket too many stays as it is;
 *  - a text that cannot be read with the brackets added either is left as it was typed;
 *  - what comes back computes.
 *
 * Run: node tests/sheets-formula-complete.test.mjs
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail !== '' ? ' | ' + String(detail).slice(0, 600) : ''}`); if (!ok) failed++; };
const load = (name) => import(path.join(REPO, 'src/utils/sheets', name));
const m = await load('model.js');
const f = await load('formula.js');
const ops = await load('ops.js');
const { completeFormula: done } = await load('formulaComplete.js');
const J = JSON.stringify;
const all = (pairs) => pairs.every(([from, to]) => done(from) === to);
const got = (pairs) => J(pairs.map(([from]) => done(from)));

{
  check('=SUM(A2:B2 becomes =SUM(A2:B2)', done('=SUM(A2:B2') === '=SUM(A2:B2)', done('=SUM(A2:B2'));
  const nested = [['=ROUND(SUM(A1:A3', '=ROUND(SUM(A1:A3))'], ['=ROUND(SUM(A1:A3),2', '=ROUND(SUM(A1:A3),2)'], ['=IF(AND(A1>0, OR(B1, C1', '=IF(AND(A1>0, OR(B1, C1)))'], ['=(A1+(B1*2', '=(A1+(B1*2))'], ['=SUM((A1+B1)*2, MAX(C1:C3', '=SUM((A1+B1)*2, MAX(C1:C3))']];
  check('nested: every bracket still open is closed, at the end', all(nested), got(nested));
  const same = ['=SUM(A2:B2)', '=A1+B1', '=1', '=ROUND(SUM(A1:A3),2)', '="a (b"', "='Q1 (old)'!A1", '=TRUE'];
  check('a formula that reads as it is comes back as it is', same.every((t) => done(t) === t), J(same.map(done)));
  const notFormula = ['SUM(A1', 'total (so far', '', '(', '=', "'=SUM(A1"];
  check('a text that is no formula comes back as it is - and what is no text at all', notFormula.every((t) => done(t) === t) && done(null) === null && done(undefined) === undefined && done(5) === 5, J(notFormula.map(done)));
}
{
  const texts = [['=IF(A1="a (b", 1', '=IF(A1="a (b", 1)'], ['=CONCAT("((", A1', '=CONCAT("((", A1)'], ['=LEN(")"', '=LEN(")")'], ['=IF(A1="say ""(hi""", 1', '=IF(A1="say ""(hi""", 1)']];
  check('a bracket in a text is no bracket of the formula: only the real ones are closed', all(texts), got(texts));
  const tabs = [["=SUM('Q1 (old)'!A1:A3", "=SUM('Q1 (old)'!A1:A3)"], ["=SUM('a)b'!A1, 'Bob''s (x'!B2", "=SUM('a)b'!A1, 'Bob''s (x'!B2)"], ["=ROUND(SUM('Q1, (Sales'!A1:A3", "=ROUND(SUM('Q1, (Sales'!A1:A3))"]];
  check('nor is a bracket in a quoted tab name: \'Q1 (old)\'!A1', all(tabs), got(tabs));
  const quotes = [['="abc', '="abc"'], ['=LEN("abc', '=LEN("abc")'], ['=IF(A1>1, "big", "small', '=IF(A1>1, "big", "small")'], ['="a (b', '="a (b"'], ['="say ""hi', '="say ""hi"']];
  check('a text left open is closed with its quote - and the brackets after it: ="abc, =LEN("abc', all(quotes), got(quotes));
  check('a tab name left open is not closed: it names nothing yet', done("=SUM('Q1 Sal") === "=SUM('Q1 Sal" && done("='Q1") === "='Q1");
}
{
  const extra = ['=SUM(A1))', '=SUM(A1)) + (B1', '=)A1(', '=A1)', '=SUM(A1:A3))('];
  check('nothing typed is removed or moved: a closing bracket too many stays the error it is', extra.every((t) => done(t) === t), J(extra.map(done)));
  const unreadable = ['=SUM(A1,', '=SUM(A1+', '=SUM(A1 B1', '=ROUND(SUM(A1:A3,', '=SUM(A1:', '=(', '=SUM(#', '=IF(A1>,1'];
  check('a text that cannot be read with the brackets added either is left as it was typed', unreadable.every((t) => done(t) === t), J(unreadable.map(done)));
  check('a call with nothing in it yet is closed as it is: =SUM( becomes =SUM() - which the evaluator reads (0)', done('=SUM(') === '=SUM()' && done('=ROUND(SUM(') === '=ROUND(SUM())');
  check('an unknown name is no affair of the brackets: =NOPE(A1 is closed (and is #NAME? in its cell)', done('=NOPE(A1') === '=NOPE(A1)');
  check('spaces and line breaks at the end stay where they are, before the bracket: "=SUM(A1, B1 "', done('=SUM(A1, B1 ') === '=SUM(A1, B1 )' && done('=SUM(A1,\nB1\n') === '=SUM(A1,\nB1\n)', J([done('=SUM(A1, B1 '), done('=SUM(A1,\nB1\n')]));
  const long = `=SUM(${'1,'.repeat(100)}1`;
  check('a long formula too; one at the limit of a cell\'s text is not made longer than a cell holds', done(long) === `${long})` && (() => { const full = `=LEN("${'x'.repeat(m.SHEET_LIMITS.maxText - 6)}`; return full.length === m.SHEET_LIMITS.maxText && done(full) === full; })());
}
{
  // what comes back computes
  let sheet = m.emptySheet();
  [['A1', '1'], ['A2', '2'], ['A3', '3'], ['B2', '10']].forEach(([ref, v]) => { sheet = ops.setCellInput(sheet, 0, Number(ref.slice(1)) - 1, ref.charCodeAt(0) - 65, v); });
  const put = (text) => { const s = ops.setCellInput(sheet, 0, 5, 5, done(text)); const v = f.computeSheet(s).values[0].get('F6'); return f.isError(v) ? v.code : v; };
  check('what comes back computes: =SUM(A2:B2 is 12, =ROUND(SUM(A1:A3)/4, 1 is 1.5, =LEN("abc is 3, ="abc is abc - and =SUM(A1)) is still an error', put('=SUM(A2:B2') === 12 && put('=ROUND(SUM(A1:A3)/4, 1') === 1.5 && put('=LEN("abc') === 3 && put('="abc') === 'abc' && typeof put('=SUM(A1))') === 'string' && /^#/.test(put('=SUM(A1))')), J([put('=SUM(A2:B2'), put('=ROUND(SUM(A1:A3)/4, 1'), put('=LEN("abc'), put('="abc'), put('=SUM(A1))')]));
}

console.log(`\n${failed === 0 ? 'ALL PASSED' : `${failed} FAILED`}`);
process.exit(failed ? 1 : 0);
