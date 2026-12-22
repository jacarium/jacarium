/**
 * Sheets, without a browser: what a formula that is being typed is told at the caret
 * (src/utils/sheets/formulaAssist.js - the list of functions and the hint of SheetFormulaAssist).
 *
 *  1. functionPrefix: is the caret right after letters that can begin a function's name - after "=", "(", a comma,
 *     an operator, with spaces or not; not in the middle of a word, not after a reference or a number, not in a
 *     text in quotes or a quoted tab name, not in a text that is no formula.
 *  2. suggestFunctions: the names that begin with the letters first, in alphabetical order, then the names that
 *     hold them; by the name only, in any case; every one is a function of the one list (FUNCTION_INFO).
 *  3. acceptFunction: NAME( for the letters, the caret inside the bracket - of the one that is already there.
 *  4. functionAt: the function whose brackets the caret is in and the argument, by the commas of that call -
 *     nested calls, brackets that only group, texts with commas and brackets, tab names in quotes
 *     ('Q1, Sales'!A1), ranges; null outside every call and for a name that is no function.
 *  5. signatureParts: the pieces of a signature and the active one; "…" for the arguments past the named ones.
 *
 * The caret is written as "|" in the texts of this test.
 * Run: node tests/sheets-formula-assist.test.mjs
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail !== '' ? ' | ' + String(detail).slice(0, 600) : ''}`); if (!ok) failed++; };
const a = await import(path.join(REPO, 'src/utils/sheets/formulaAssist.js'));
const f = await import(path.join(REPO, 'src/utils/sheets/formula.js'));
const J = JSON.stringify;
/** "=SU|M" -> ['=SUM', 3] */
const at = (marked) => { const caret = marked.indexOf('|'); return [marked.replace('|', ''), caret]; };
const prefix = (marked) => { const p = a.functionPrefix(...at(marked)); return p ? p.prefix : null; };
const call = (marked) => { const c = a.functionAt(...at(marked)); return c ? `${c.name}:${c.arg}` : null; };
const names = (q) => a.suggestFunctions(q).map((fn) => fn.name);

// ---------------------------------------------------------------------------------------------------------------
// 1. functionPrefix
// ---------------------------------------------------------------------------------------------------------------
{
  const p = a.functionPrefix('=SU', 3);
  check('=SU|: the letters SU, from 1 to 3', J(p) === J({ from: 1, to: 3, prefix: 'SU' }), J(p));
  check('after "(", a comma, a ";", an operator: =SUM(SU| =SUM(A1,SU| =SUM(A1;mi| =A1+ro| =A1&le| =A1>=ab| =-ab|', J(['=SUM(SU|', '=SUM(A1,SU|', '=SUM(A1;mi|', '=A1+ro|', '=A1&le|', '=A1>=ab|', '=-ab|'].map(prefix)) === J(['SU', 'SU', 'mi', 'ro', 'le', 'ab', 'ab']), J(['=SUM(SU|', '=SUM(A1,SU|', '=SUM(A1;mi|', '=A1+ro|', '=A1&le|', '=A1>=ab|', '=-ab|'].map(prefix)));
  check('with spaces before the name: "= su|", "=SUM(A1, su|", "=A1 + su|"', J(['= su|', '=SUM(A1, su|', '=A1 + su|'].map(prefix)) === J(['su', 'su', 'su']));
  const q = a.functionPrefix('=ROUND(SU, 2)', 9);
  check('in the middle of a formula, before a comma: =ROUND(SU|, 2) - from 7 to 9', J(q) === J({ from: 7, to: 9, prefix: 'SU' }), J(q));
  check('before a bracket that is already there: =SU|(A1)', prefix('=SU|(A1)') === 'SU');
  check('not in the middle of a word (=S|UM), not at the "=" (=|, |=SU), not with nothing typed (=SUM(|)', J(['=S|UM', '=|', '|=SU', '=SUM(|'].map(prefix)) === J([null, null, null, null]), J(['=S|UM', '=|', '|=SU', '=SUM(|'].map(prefix)));
  check('not after a reference, a number, a closing bracket or the ":" of a range: =A1 su| =1su| =(A1)su| =A1:B| =SUM(A:b|', J(['=A1 su|', '=1su|', '=(A1)su|', '=A1:B|', '=SUM(A:b|'].map(prefix)) === J([null, null, null, null, null]), J(['=A1 su|', '=1su|', '=(A1)su|', '=A1:B|', '=SUM(A:b|'].map(prefix)));
  check('not in a text in quotes (="su|  =IF(A1,"a, su|") - and again after the text (="a"&su|, ="say ""hi"""&su|)', prefix('="su|') === null && prefix('=IF(A1,"a, su|")') === null && prefix('="a"&su|') === 'su' && prefix('="say ""hi"""&su|') === 'su');
  check('not in a tab name in quotes (=\'Q1, su|) nor before the "!" of a tab\'s name (=Data|!A1) - and after a reference to such a tab again (=\'Q1, Sales\'!A1+su|)', prefix("='Q1, su|") === null && prefix('=Data|!A1') === null && prefix("='Q1, Sales'!A1+su|") === 'su');
  check('not in a text that is no formula (SU|, "total su|"), nor with a caret that is nowhere', prefix('SU|') === null && prefix('total su|') === null && a.functionPrefix('=SU', 9) === null && a.functionPrefix(null, 1) === null);
  check('a word with digits and dots is read whole: =A1| (letters A1), =1.5e| (no name)', prefix('=A1|') === 'A1' && prefix('=1.5e|') === null);
}

// ---------------------------------------------------------------------------------------------------------------
// 2. suggestFunctions
// ---------------------------------------------------------------------------------------------------------------
{
  check('SU: SUM, SUMIF (the names that begin with it, in alphabetical order)', J(names('SU')) === J(['SUM', 'SUMIF']), J(names('SU')));
  check('in any case: su, Su', J(names('su')) === J(names('SU')) && J(names('Su')) === J(names('SU')));
  check('SUMI: SUMIF alone; SUM: SUM, SUMIF', J(names('SUMI')) === J(['SUMIF']) && J(names('SUM')) === J(['SUM', 'SUMIF']));
  check('IF: IF, IFERROR - then the names that hold it: COUNTIF, SUMIF', J(names('IF')) === J(['IF', 'IFERROR', 'COUNTIF', 'SUMIF']), J(names('IF')));
  check('RO: ROUND, ROUNDDOWN, ROUNDUP - then IFERROR, PRODUCT', J(names('RO')) === J(['ROUND', 'ROUNDDOWN', 'ROUNDUP', 'IFERROR', 'PRODUCT']), J(names('RO')));
  check('one letter: only the names that begin with it (C: CHAR, CONCAT, CONCATENATE, COUNT, COUNTA, COUNTIF)', J(names('C')) === J(['CHAR', 'CONCAT', 'CONCATENATE', 'COUNT', 'COUNTA', 'COUNTIF']), J(names('C')));
  check('by the name only: TRUE, FALSE, A1, B2, "numbers" and nothing at all offer nothing', [names('TRUE'), names('FALSE'), names('A1'), names('B2'), names('numbers'), names(''), names(null)].every((l) => l.length === 0));
  const all = new Set(f.FUNCTION_INFO.map((fn) => fn.name));
  check('every function is offered for its own name, first, and is one of the one list', f.FUNCTION_INFO.every((fn) => { const got = a.suggestFunctions(fn.name); return got[0] === fn && got.every((g) => all.has(g.name)); }));
}

// ---------------------------------------------------------------------------------------------------------------
// 3. acceptFunction
// ---------------------------------------------------------------------------------------------------------------
{
  check('=SU with SUMIF: =SUMIF( and the caret after the bracket', J(a.acceptFunction('=SU', 1, 3, 'SUMIF')) === J({ text: '=SUMIF(', caret: 7 }), J(a.acceptFunction('=SU', 1, 3, 'SUMIF')));
  check('in the middle: =ROUND(su, 2) with SUM: =ROUND(SUM(, 2), the caret inside SUM\'s bracket', J(a.acceptFunction('=ROUND(su, 2)', 7, 9, 'SUM')) === J({ text: '=ROUND(SUM(, 2)', caret: 11 }), J(a.acceptFunction('=ROUND(su, 2)', 7, 9, 'SUM')));
  check('a bracket that is already there is not written twice: =su(A1) with SUM: =SUM(A1), the caret after its bracket', J(a.acceptFunction('=su(A1)', 1, 3, 'SUM')) === J({ text: '=SUM(A1)', caret: 5 }), J(a.acceptFunction('=su(A1)', 1, 3, 'SUM')));
  const p = a.functionPrefix('=A1+ro', 6); const next = a.acceptFunction('=A1+ro', p.from, p.to, a.suggestFunctions(p.prefix)[0].name);
  check('the three together: =A1+ro| and the first suggestion: =A1+ROUND( - where the hint is ROUND\'s first argument', next.text === '=A1+ROUND(' && next.caret === 10 && call(`${next.text}|`) === 'ROUND:0', J(next));
}

// ---------------------------------------------------------------------------------------------------------------
// 4. functionAt
// ---------------------------------------------------------------------------------------------------------------
{
  const c = a.functionAt('=SUMIF(', 7);
  check('=SUMIF(|: SUMIF, argument 0, the name from 1, with its entry of the list', !!c && c.name === 'SUMIF' && c.arg === 0 && c.from === 1 && c.info === f.FUNCTION_INFO.find((fn) => fn.name === 'SUMIF'), J(c));
  check('the argument by the commas: =SUMIF(A1:A9|  =SUMIF(A1:A9,|  =SUMIF(A1:A9,">1",|  (";" is a comma too)', J(['=SUMIF(A1:A9|', '=SUMIF(A1:A9,|', '=SUMIF(A1:A9,">1",|', '=SUMIF(A1:A9;">1";|'].map(call)) === J(['SUMIF:0', 'SUMIF:1', 'SUMIF:2', 'SUMIF:2']), J(['=SUMIF(A1:A9|', '=SUMIF(A1:A9,|', '=SUMIF(A1:A9,">1",|', '=SUMIF(A1:A9;">1";|'].map(call)));
  check('the caret anywhere in a finished formula: =SUMIF(A1|:A9, ">1", B1:B9)  ...">|1"...  ...B1:|B9)', J(['=SUMIF(A1|:A9, ">1", B1:B9)', '=SUMIF(A1:A9, ">|1", B1:B9)', '=SUMIF(A1:A9, ">1", B1:|B9)'].map(call)) === J(['SUMIF:0', 'SUMIF:1', 'SUMIF:2']));
  check('outside every call: =|  =A1+B2|  =SUM(A1)|  =SUM(A1)+|  and before the bracket: =SUM|(A1)', J(['=|', '=A1+B2|', '=SUM(A1)|', '=SUM(A1)+|', '=SUM|(A1)'].map(call)) === J([null, null, null, null, null]), J(['=|', '=A1+B2|', '=SUM(A1)|', '=SUM(A1)+|', '=SUM|(A1)'].map(call)));
  check('nested: =ROUND(SUM(| is SUM, =ROUND(SUM(A1,B1| SUM\'s second, =ROUND(SUM(A1,B1)| ROUND\'s first, =ROUND(SUM(A1,B1),| ROUND\'s second', J(['=ROUND(SUM(|', '=ROUND(SUM(A1,B1|', '=ROUND(SUM(A1,B1)|', '=ROUND(SUM(A1,B1),|'].map(call)) === J(['SUM:0', 'SUM:1', 'ROUND:0', 'ROUND:1']), J(['=ROUND(SUM(|', '=ROUND(SUM(A1,B1|', '=ROUND(SUM(A1,B1)|', '=ROUND(SUM(A1,B1),|'].map(call)));
  check('three deep, and back: =IF(AND(A1>0, OR(B1, |  ...OR(B1, C1)|  ...OR(B1, C1)), |', J(['=IF(AND(A1>0, OR(B1, |', '=IF(AND(A1>0, OR(B1, C1)|', '=IF(AND(A1>0, OR(B1, C1)), |'].map(call)) === J(['OR:1', 'AND:1', 'IF:1']));
  check('a bracket that only groups: its commas are not the call\'s - =SUM((A1+B1)*2, |  =SUM((A1+|  =ROUND((A1,B1|', J(['=SUM((A1+B1)*2, |', '=SUM((A1+|', '=ROUND((A1,B1|'].map(call)) === J(['SUM:1', 'SUM:0', 'ROUND:0']), J(['=SUM((A1+B1)*2, |', '=SUM((A1+|', '=ROUND((A1,B1|'].map(call)));
  check('a text with commas and brackets is no comma and no bracket: =IF(A1="a, b(", |  =CONCAT("x)", "(", |  =LEN("a,b|', J(['=IF(A1="a, b(", |', '=CONCAT("x)", "(", |', '=LEN("a,b|'].map(call)) === J(['IF:1', 'CONCAT:2', 'LEN:0']), J(['=IF(A1="a, b(", |', '=CONCAT("x)", "(", |', '=LEN("a,b|'].map(call)));
  check('...with a doubled quote in it: =IF(A1="say ""a, b""", |', call('=IF(A1="say ""a, b""", |') === 'IF:1');
  check('a tab name in quotes with a comma, a bracket, an apostrophe: =SUM(\'Q1, Sales\'!A1, |  =SUM(\'P (old)\'!A1:B2, 1, |  =SUM(\'Bob\'\'s, tab\'!A1, |', J(["=SUM('Q1, Sales'!A1, |", "=SUM('P (old)'!A1:B2, 1, |", "=SUM('Bob''s, tab'!A1, |"].map(call)) === J(['SUM:1', 'SUM:2', 'SUM:1']), J(["=SUM('Q1, Sales'!A1, |", "=SUM('P (old)'!A1:B2, 1, |", "=SUM('Bob''s, tab'!A1, |"].map(call)));
  check('...and while the name is still typed: =SUM(\'Q1, Sal|', call("=SUM('Q1, Sal|") === 'SUM:0');
  check('ranges and whole columns: =SUMIF(Data!A1:B9, |  =SUM(A:A, B:B, |  =COUNTIF($A$1:$B$9|', J(['=SUMIF(Data!A1:B9, |', '=SUM(A:A, B:B, |', '=COUNTIF($A$1:$B$9|'].map(call)) === J(['SUMIF:1', 'SUM:2', 'COUNTIF:0']));
  check('in any case, with a space before the bracket: =sum(a1, |  =Sum (A1, |', call('=sum(a1, |') === 'SUM:1' && call('=Sum (A1, |') === 'SUM:1');
  check('a name that is no function has no hint - nor has what is typed in its brackets the hint of the call around it: =NOPE(|  =SUM(NOPE(A1, |  - and after its bracket the call around it is back: =SUM(NOPE(A1), |', call('=NOPE(|') === null && call('=SUM(NOPE(A1, |') === null && call('=SUM(NOPE(A1), |') === 'SUM:1');
  const unknownCall = a.callAt('=SUM(NOPE(A1, ', 14);
  check('callAt is the same for any name: in =SUM(NOPE(A1, | the call is NOPE, its second argument, with no entry of the list; in a known call it is functionAt\'s answer; outside every call nothing', J(unknownCall) === J({ name: 'NOPE', arg: 1, from: 5, info: null }) && J(a.callAt('=SUMIF(A1,', 10)) === J(a.functionAt('=SUMIF(A1,', 10)) && a.callAt('=A1+B1', 6) === null && a.callAt('SUM(', 4) === null, J(unknownCall));
  check('a text that is no formula, a caret that is nowhere: nothing', call('SUM(|') === null && a.functionAt('=SUM(', 99) === null && a.functionAt(undefined, 1) === null);
  check('line breaks in a formula: =SUM(A1,\\nB1,\\n|', call('=SUM(A1,\nB1,\n|') === 'SUM:2');
}

// ---------------------------------------------------------------------------------------------------------------
// 5. signatureParts
// ---------------------------------------------------------------------------------------------------------------
{
  const show = (signature, arg) => { const p = a.signatureParts(signature, arg); return `${p.name}(${p.params.map((x) => (x.active ? `*${x.text}*` : x.text)).join(', ')})`; };
  const sumif = 'SUMIF(range, criterion, [sum_range])';
  check('SUMIF: the argument of the caret is the active piece - 0, 1, 2; past the last one none is', J([0, 1, 2, 3].map((n) => show(sumif, n))) === J(['SUMIF(*range*, criterion, [sum_range])', 'SUMIF(range, *criterion*, [sum_range])', 'SUMIF(range, criterion, *[sum_range]*)', 'SUMIF(range, criterion, [sum_range])']), J([0, 1, 2, 3].map((n) => show(sumif, n))));
  const sum = 'SUM(value1, [value2], …)';
  check('SUM takes any number: value1, [value2], and "…" for every one after them', J([0, 1, 2, 7].map((n) => show(sum, n))) === J(['SUM(*value1*, [value2], …)', 'SUM(value1, *[value2]*, …)', 'SUM(value1, [value2], *…*)', 'SUM(value1, [value2], *…*)']), J([0, 1, 2, 7].map((n) => show(sum, n))));
  check('without an argument none is active', show(sumif, -1) === sumif && show(sumif) === sumif);
  check('every signature of the list comes apart and together again as it is written, with one active piece for its first argument', f.FUNCTION_INFO.every((fn) => show(fn.signature) === fn.signature && a.signatureParts(fn.signature, 0).name === fn.name && a.signatureParts(fn.signature, 0).params.filter((x) => x.active).length === 1), f.FUNCTION_INFO.filter((fn) => show(fn.signature) !== fn.signature).map((fn) => fn.name).join(' '));
}

console.log(`\n${failed === 0 ? 'ALL PASSED' : `${failed} FAILED`}`);
process.exit(failed ? 1 : 0);
