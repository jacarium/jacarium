/**
 * Sheets, without a browser: the fill (the fill handle, Fill down / Fill right) and the list of functions of "fx".
 *
 *  1. fill (src/utils/sheets/ops.js fillRange): a formula filled down follows its rows (=A2+B2 -> =A3+B3 ...), $
 *     parts stay, filled up and left it goes backwards, a reference that leaves the sheet is #REF!; a single value
 *     is repeated; two numbers with one step go on (1, 2 -> 3, 4, 5; 10, 20 -> 30; backwards when filled up), text
 *     that ends in a number counts on; anything else is repeated in its order; the looks go along; an empty source
 *     cell empties its target; the rows a filter hides are not written and not counted; `series: false` copies;
 *     nothing is changed in the sheet that was given (one undo step: the editor keeps the sheet before);
 *     fillDownEnd: the end of the data in the column beside the range.
 *  2. the functions (src/utils/sheets/formula.js FUNCTION_INFO): every function the evaluator has is listed with a
 *     category, a signature, a description and an example that computes - and nothing is listed that it has not;
 *     the search (searchFunctions): the name first, then words of the description, without regard to case.
 *
 * Run: node tests/sheets-fill-fx.test.mjs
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
const J = JSON.stringify;

function sheetOf(rows) {
  let sheet = m.emptySheet();
  rows.forEach((row, r) => row.forEach((input, c) => { if (input !== null && input !== '') sheet = ops.setCellInput(sheet, 0, r, c, String(input)); }));
  return sheet;
}
const valuesOf = (sheet) => f.computeSheet(sheet).values[0];
const show = (v) => (f.isError(v) ? v.code : v);
const col = (sheet, letter, from, to) => { const out = []; for (let r = from; r <= to; r++) { const c = sheet.tabs[0].cells[`${letter}${r}`]; out.push(c ? c.v : null); } return out; };
const row = (sheet, r, letters) => letters.split('').map((l) => { const c = sheet.tabs[0].cells[`${l}${r}`]; return c ? c.v : null; });
const R = (r1, c1, r2, c2) => ({ r1, c1, r2, c2 });

// ---------------------------------------------------------------------------------------------------------------
// 1. fill
// ---------------------------------------------------------------------------------------------------------------
{
  const base = sheetOf([['a', 'b', 'sum'], [1, 10, '=A2+B2'], [2, 20], [3, 30], [4, 40]]);
  const before = J(base);
  const down = ops.fillRange(base, 0, R(1, 2, 1, 2), R(1, 2, 4, 2));
  check('a formula filled down three rows reads its own row: =A3+B3, =A4+B4, =A5+B5', J(col(down, 'C', 2, 5)) === J(['=A2+B2', '=A3+B3', '=A4+B4', '=A5+B5']), J(col(down, 'C', 2, 5)));
  const values = valuesOf(down);
  check('...and is recalculated: 11, 22, 33, 44', J(['C2', 'C3', 'C4', 'C5'].map((k) => values.get(k))) === J([11, 22, 33, 44]));
  check('...the sheet that was filled is not changed (the step before it is kept whole: one undo)', J(base) === before && down !== base && down.tabs[0].cells.C2 === base.tabs[0].cells.C2);

  const fixed = ops.fillRange(sheetOf([[5, 1, '=$A$1*B1+$B1+B$1'], [null, 2], [null, 3]]), 0, R(0, 2, 0, 2), R(0, 2, 2, 2));
  check('$A$1 stays, $B1 moves its row, B$1 keeps it', J(col(fixed, 'C', 1, 3)) === J(['=$A$1*B1+$B1+B$1', '=$A$1*B2+$B2+B$1', '=$A$1*B3+$B3+B$1']), J(col(fixed, 'C', 1, 3)));
  const right = ops.fillRange(sheetOf([[1, 2, 3], ['=A1*2+$A1']]), 0, R(1, 0, 1, 0), R(1, 0, 1, 2));
  check('filled right the columns follow ($A stays)', J(row(right, 2, 'ABC')) === J(['=A1*2+$A1', '=B1*2+$A1', '=C1*2+$A1']), J(row(right, 2, 'ABC')));

  const up = ops.fillRange(sheetOf([[1, 1], [2, 2], [3, 3], [4, 4, '=A4+B4']]), 0, R(3, 2, 3, 2), R(1, 2, 3, 2));
  check('filled up the formula goes backwards: =A3+B3, =A2+B2 above it', J(col(up, 'C', 1, 4)) === J([null, '=A2+B2', '=A3+B3', '=A4+B4']), J(col(up, 'C', 1, 4)));
  const left = ops.fillRange(sheetOf([[1, 2, 3, '=D2'], [7, 8, 9, 10]]), 0, R(0, 3, 0, 3), R(0, 1, 0, 3));
  check('filled left the same: =C2, =B2', J(row(left, 1, 'ABCD')) === J([1, '=B2', '=C2', '=D2']), J(row(left, 1, 'ABCD')));

  const off = ops.fillRange(sheetOf([[1], [null, '=A1+1']]), 0, R(1, 1, 1, 1), R(0, 1, 1, 1));
  check('a reference filled off the sheet is #REF! (the formula says so and shows it)', off.tabs[0].cells.B1.v === '=#REF!+1' && show(valuesOf(off).get('B1')) === '#REF!', J([off.tabs[0].cells.B1, show(valuesOf(off).get('B1'))]));
  const offLeft = ops.fillRange(sheetOf([[1, '=A1']]), 0, R(0, 1, 0, 1), R(0, 0, 0, 1));
  check('...filled left past column A too', offLeft.tabs[0].cells.A1.v === '=#REF!', J(offLeft.tabs[0].cells.A1));

  const one = ops.fillRange(sheetOf([[7, 'word']]), 0, R(0, 0, 0, 1), R(0, 0, 3, 1));
  check('a single number and a single text are repeated', J(col(one, 'A', 1, 4)) === J([7, 7, 7, 7]) && J(col(one, 'B', 1, 4)) === J(['word', 'word', 'word', 'word']), J([col(one, 'A', 1, 4), col(one, 'B', 1, 4)]));
  const series = ops.fillRange(sheetOf([[1, 10, 0.1, 5], [2, 20, 0.2, 3]]), 0, R(0, 0, 1, 3), R(0, 0, 4, 3));
  check('two numbers with one step go on: 1, 2 -> 3, 4, 5; 10, 20 -> 30, 40, 50; 0.1, 0.2 -> 0.3 (not 0.30000000000000004); 5, 3 -> 1, -1, -3',
    J(col(series, 'A', 1, 5)) === J([1, 2, 3, 4, 5]) && J(col(series, 'B', 1, 5)) === J([10, 20, 30, 40, 50]) && J(col(series, 'C', 1, 5)) === J([0.1, 0.2, 0.3, 0.4, 0.5]) && J(col(series, 'D', 1, 5)) === J([5, 3, 1, -1, -3]), J([col(series, 'A', 1, 5), col(series, 'B', 1, 5), col(series, 'C', 1, 5), col(series, 'D', 1, 5)]));
  const back = ops.fillRange(sheetOf([[], [], [], [3, 'Item 5'], [4, 'Item 6']]), 0, R(3, 0, 4, 1), R(0, 0, 4, 1));
  check('filled up a series goes on backwards: 0, 1, 2 over 3, 4; Item 2, 3, 4 over Item 5, 6', J(col(back, 'A', 1, 5)) === J([0, 1, 2, 3, 4]) && J(col(back, 'B', 1, 5)) === J(['Item 2', 'Item 3', 'Item 4', 'Item 5', 'Item 6']), J([col(back, 'A', 1, 5), col(back, 'B', 1, 5)]));
  const acrossSeries = ops.fillRange(sheetOf([[2, 4]]), 0, R(0, 0, 0, 1), R(0, 0, 0, 4));
  check('a series filled right: 2, 4 -> 6, 8, 10', J(row(acrossSeries, 1, 'ABCDE')) === J([2, 4, 6, 8, 10]));
  const texts = ops.fillRange(sheetOf([['Item 1', 'node-08', 'Week 2', 'x'], [null, null, 'Week 4', 'y']]), 0, R(0, 0, 0, 1), R(0, 0, 3, 1));
  check('text that ends in a number counts on: Item 1 -> Item 2, 3, 4; node-08 -> node-09, node-10, node-11', J(col(texts, 'A', 1, 4)) === J(['Item 1', 'Item 2', 'Item 3', 'Item 4']) && J(col(texts, 'B', 1, 4)) === J(['node-08', 'node-09', 'node-10', 'node-11']), J([col(texts, 'A', 1, 4), col(texts, 'B', 1, 4)]));
  const texts2 = ops.fillRange(texts, 0, R(0, 2, 1, 3), R(0, 2, 4, 3));
  check('...by its own step with two (Week 2, Week 4 -> Week 6, 8, 10); text without a number is repeated in its order (x, y, x, y, x)', J(col(texts2, 'C', 1, 5)) === J(['Week 2', 'Week 4', 'Week 6', 'Week 8', 'Week 10']) && J(col(texts2, 'D', 1, 5)) === J(['x', 'y', 'x', 'y', 'x']), J([col(texts2, 'C', 1, 5), col(texts2, 'D', 1, 5)]));
  const uneven = ops.fillRange(sheetOf([[1], [2], [4]]), 0, R(0, 0, 2, 0), R(0, 0, 6, 0));
  check('numbers without one step are repeated in their order (1, 2, 4, 1, 2, 4, 1)', J(col(uneven, 'A', 1, 7)) === J([1, 2, 4, 1, 2, 4, 1]), J(col(uneven, 'A', 1, 7)));
  const mixed = ops.fillRange(sheetOf([[1, 5], ['=A1*2', null]]), 0, R(0, 0, 1, 1), R(0, 0, 5, 1));
  check('a value and a formula are repeated as a pattern, each formula moved from its own source row; an empty source cell empties its target',
    J(col(mixed, 'A', 1, 6)) === J([1, '=A1*2', 1, '=A3*2', 1, '=A5*2']) && J(col(mixed, 'B', 1, 6)) === J([5, null, 5, null, 5, null]), J([col(mixed, 'A', 1, 6), col(mixed, 'B', 1, 6)]));
  const copyOnly = ops.fillRange(sheetOf([['Item 1', 1], [null, 2], ['old', 'old']]), 0, R(0, 0, 1, 1), R(0, 0, 3, 1), { series: false });
  check('`series: false` (Fill down) copies: nothing is counted on', J(col(copyOnly, 'A', 1, 4)) === J(['Item 1', null, 'Item 1', null]) && J(col(copyOnly, 'B', 1, 4)) === J([1, 2, 1, 2]), J([col(copyOnly, 'A', 1, 4), col(copyOnly, 'B', 1, 4)]));

  let looks = sheetOf([['1.5', '=A1*2', 'note']]);
  looks = ops.toggleFlag(looks, 0, R(0, 0, 0, 0), 'b');
  looks = ops.toggleFlag(looks, 0, R(0, 1, 0, 1), 'i');
  looks = ops.toggleFlag(looks, 0, R(0, 2, 0, 2), 's');
  looks = ops.toggleFlag(looks, 0, R(0, 2, 0, 2), 'w');
  looks = ops.setNumberFormat(looks, 0, R(0, 0, 0, 1), 'currency');
  looks = ops.setAlignment(looks, 0, R(0, 1, 0, 1), 'c');
  looks = ops.setBorders(looks, 0, R(0, 0, 0, 2), 'all');
  looks = ops.fillRange(looks, 0, R(0, 0, 0, 2), R(0, 0, 2, 2));
  const c = looks.tabs[0].cells;
  check('the looks are filled with the cells: number format, bold, italic, strikethrough, alignment, borders, wrap',
    J(c.A3) === J(c.A1) && c.A3.b === 1 && c.A3.f === 'currency' && c.A3.bd === 'trbl' && c.B3.v === '=A3*2' && c.B3.i === 1 && c.B3.a === 'c' && c.B3.f === 'currency' && c.C3.s === 1 && c.C3.w === 1 && c.C3.bd === 'trbl' && m.readSheet(m.serializeSheet(looks)).error === null, J([c.A3, c.B3, c.C3]));

  const hiddenFill = ops.fillRange(sheetOf([[1, 1, '=A1+B1', 1], [2, 2, 'kept', 2], [3, 3, 'kept', 'kept'], [4, 4], [5, 5]]), 0, R(0, 2, 0, 3), R(0, 2, 4, 3), { skip: new Set([1, 2]) });
  check('the rows a filter hides are not written; the formula of a shown row reads that row',
    J(col(hiddenFill, 'C', 1, 5)) === J(['=A1+B1', 'kept', 'kept', '=A4+B4', '=A5+B5']) && J(col(hiddenFill, 'D', 1, 5)) === J([1, 2, 'kept', 1, 1]), J([col(hiddenFill, 'C', 1, 5), col(hiddenFill, 'D', 1, 5)]));
  const hiddenSeries = ops.fillRange(sheetOf([[1], [2], ['h'], [null], ['h'], [null]]), 0, R(0, 0, 1, 0), R(0, 0, 5, 0), { skip: new Set([2, 4]) });
  check('...and a series does not count them (1, 2, hidden, 3, hidden, 4)', J(col(hiddenSeries, 'A', 1, 6)) === J([1, 2, 'h', 3, 'h', 4]), J(col(hiddenSeries, 'A', 1, 6)));

  const same = sheetOf([[1, 2]]);
  check('a target that is the source, or longer both ways, is no change (the very same sheet)', ops.fillRange(same, 0, R(0, 0, 0, 1), R(0, 0, 0, 1)) === same && ops.fillRange(same, 0, R(0, 0, 0, 0), R(0, 0, 3, 3)) === same);
  const grown = ops.fillRange(m.emptySheet(), 0, R(0, 0, 0, 0), R(0, 0, 3, 0));
  check('an empty cell filled over empty cells leaves the cells as they are', Object.keys(grown.tabs[0].cells).length === 0);
  const edge = ops.fillRange(sheetOf([[1]]), 0, R(0, 0, 0, 0), R(0, 0, m.SHEET_LIMITS.maxRows + 5, 0));
  check('a fill never goes past the last row a sheet may have', edge.tabs[0].rows === m.SHEET_LIMITS.maxRows && edge.tabs[0].cells[`A${m.SHEET_LIMITS.maxRows}`].v === 1 && !edge.tabs[0].cells[`A${m.SHEET_LIMITS.maxRows + 1}`], String(edge.tabs[0].rows));

  const table = sheetOf([['name', 'n', 'x', null, 'k'], ['a', 1, '=B2*2', null, 1], ['b', 2, null, null, 2], ['c', 3, null, null, 3], ['d', 4, null, null, null], [null, null, null, null, null], ['z', 9]]).tabs[0];
  check('fillDownEnd: beside C2 the data of column B ends in row 5; beside A2 (no column on its left) column B\'s; beside D2 column C does not go on, column E does to row 4; none beside G2',
    ops.fillDownEnd(table, R(1, 2, 1, 2)) === 4 && ops.fillDownEnd(table, R(1, 0, 1, 0)) === 4 && ops.fillDownEnd(table, R(1, 3, 1, 3)) === 3 && ops.fillDownEnd(table, R(1, 6, 1, 6)) === null && ops.fillDownEnd(table, R(4, 2, 4, 2)) === null,
    J([ops.fillDownEnd(table, R(1, 2, 1, 2)), ops.fillDownEnd(table, R(1, 0, 1, 0)), ops.fillDownEnd(table, R(1, 3, 1, 3)), ops.fillDownEnd(table, R(1, 6, 1, 6))]));
}

// ---------------------------------------------------------------------------------------------------------------
// 2. the functions of "fx"
// ---------------------------------------------------------------------------------------------------------------
{
  const listed = f.FUNCTION_INFO.map((fn) => fn.name);
  const have = new Set(f.FUNCTION_NAMES);
  const missing = f.FUNCTION_NAMES.filter((name) => !listed.includes(name));
  const extra = listed.filter((name) => !have.has(name));
  check(`every function the evaluator has is listed for "fx" (${f.FUNCTION_NAMES.length})`, missing.length === 0, missing.join(' '));
  check('...nothing is listed that the evaluator has not, and nothing twice', extra.length === 0 && new Set(listed).size === listed.length, extra.join(' '));
  // (the names are the evaluator's own: a formula that calls one is never #NAME?, one that is not listed is)
  const called = (name) => show(valuesOf(sheetOf([[`=${name}()`]])).get('A1'));
  check('...a listed name is a function to the evaluator (never #NAME?), an unlisted one is not', listed.every((name) => called(name) !== '#NAME?') && called('NOSUCHFN') === '#NAME?', listed.filter((name) => called(name) === '#NAME?').join(' '));
  const bad = f.FUNCTION_INFO.filter((fn) => !f.FUNCTION_CATEGORIES.includes(fn.category) || !fn.signature.startsWith(`${fn.name}(`) || !fn.signature.endsWith(')') || fn.description.length < 10 || fn.description.includes('\n') || !/\.$/.test(fn.description) || !fn.example.startsWith('=') || !fn.example.includes(`${fn.name}(`));
  check('each has a category, a signature NAME(...), a one-line description and an example that calls it', bad.length === 0, bad.map((fn) => fn.name).join(' '));
  const data = [['id', 'n', 'team'], ['alpha', 12, 'Team A'], ['beta', 8, 'Team B'], ['gamma', 3, 'Team A'], ['delta', 20, 'Team B'], ['eps', 5, 'Team A'], ['zeta', 7, 'Team A'], ['eta', 1, 'Team B'], ['theta', 2, 'Team A']];
  const failing = f.FUNCTION_INFO.filter((fn) => { const v = valuesOf(sheetOf([...data, [null, null, null, null, fn.example]])).get('E10'); return v === undefined || f.isError(v); });
  check('every example computes over a table (no error)', failing.length === 0, failing.map((fn) => fn.name).join(' '));
  check('every category has a function', f.FUNCTION_CATEGORIES.every((category) => f.FUNCTION_INFO.some((fn) => fn.category === category)));

  const names = (q) => f.searchFunctions(q).map((fn) => fn.name);
  const all = names('');
  check('without a query: all of them, in their categories (Math, Statistics, Logic, Text)', all.length === listed.length && J([...new Set(f.searchFunctions('').map((fn) => fn.category))]) === J(f.FUNCTION_CATEGORIES) && all[0] === 'SUM');
  check('"avg" and "average" find AVERAGE first; "AVERAGE", "Average" the same (case)', names('avg')[0] === 'AVERAGE' && names('average')[0] === 'AVERAGE' && names('AVERAGE')[0] === 'AVERAGE' && names('  Average ')[0] === 'AVERAGE', J([names('avg'), names('average')]));
  check('"text length" finds LEN (words of the description)', names('text length')[0] === 'LEN', J(names('text length')));
  check('the name comes first: "sum" SUM then SUMIF; "if" IF, IFERROR, then the names it is in; "round" ROUND, ROUNDUP, ROUNDDOWN before INT (rounds, by its description)',
    J(names('sum').slice(0, 2)) === J(['SUM', 'SUMIF']) && J(names('if').slice(0, 4)) === J(['IF', 'IFERROR', 'SUMIF', 'COUNTIF']) && J(names('round')) === J(['ROUND', 'ROUNDUP', 'ROUNDDOWN', 'INT']), J([names('sum'), names('if'), names('round')]));
  check('"line break" finds CHAR, "middle" MEDIAN and MID, "remainder" MOD; nothing for "zzzz"', names('line break')[0] === 'CHAR' && names('middle').includes('MEDIAN') && names('middle').includes('MID') && names('remainder')[0] === 'MOD' && names('zzzz').length === 0, J([names('line break'), names('middle'), names('remainder')]));
}

console.log(`\n${failed === 0 ? 'ALL PASSED' : `${failed} FAILED`}`);
process.exit(failed ? 1 : 0);
