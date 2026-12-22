/**
 * Sheets, without a browser: what is said to be wrong with a formula while it is typed
 * (src/utils/sheets/formulaCheck.js checkFormula; the arguments of the functions: formula.js FUNCTION_INFO
 * `args`, `min`, `max`).
 *
 *  1. The table: every function has its arguments - a name, a kind, optional or not, repeating or not - read from
 *     its signature (the names, the brackets, the "…"), with the kinds beside it; `min` and `max` are the counts
 *     the evaluator takes.
 *  2. CONSISTENCY with the evaluator, for every function and every argument: where the check flags a range, a
 *     formula with a range there is an error or gives another answer than with one cell; where it does not, a
 *     range computes; a "range" argument takes a single cell too (a range of one cell) and a value there is an error; fewer arguments than `min` and more
 *     than `max` are errors, `min` and `max` themselves are not. So the kinds cannot drift from the evaluator.
 *  3. checkFormula: a range where one value is taken (every such kind), the range of ONE cell that is not
 *     flagged, a "range" argument, operators, nested calls, repeating and optional arguments, too many and too
 *     few arguments, unknown names, a closing bracket too many; cross-tab ranges, quoted tab names with commas,
 *     texts with commas and brackets, a formula that is still typed; where each problem is in the text.
 *  4. markProblems: the pieces of the formula bar's colouring with the problems marked.
 *
 * Run: node tests/sheets-formula-check.test.mjs
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail !== '' ? ' | ' + String(detail).slice(0, 900) : ''}`); if (!ok) failed++; };
const load = (name) => import(path.join(REPO, 'src/utils/sheets', name));
const m = await load('model.js');
const f = await load('formula.js');
const ops = await load('ops.js');
const { checkFormula, markProblems } = await load('formulaCheck.js');
const J = JSON.stringify;
const says = (text) => checkFormula(text).map((issue) => issue.message);
/** The problems of a text, each as "what is underlined -> the message". */
const marks = (text) => checkFormula(text).map((issue) => `${text.slice(issue.from, issue.to)} -> ${issue.message}`);
const clean = (text) => checkFormula(text).length === 0;

// ---------------------------------------------------------------------------------------------------------------
// 1. the table
// ---------------------------------------------------------------------------------------------------------------
const KINDS = ['value', 'values', 'range', 'criterion', 'number', 'text', 'boolean'];
{
  const bad = f.FUNCTION_INFO.filter((fn) => !Array.isArray(fn.args) || !fn.args.length || fn.args.some((a) => !a.name || !KINDS.includes(a.kind) || typeof a.optional !== 'boolean' || typeof a.repeating !== 'boolean') || !Number.isInteger(fn.min) || !(fn.max >= fn.min));
  check('every function has its arguments: a name, a kind of the seven, optional or not, repeating or not - and the counts it takes', bad.length === 0, bad.map((fn) => fn.name).join(' '));
  // the arguments are the signature's own: its names in order, [optional] in brackets, "…" after the one that repeats
  const written = (fn) => `${fn.name}(${fn.args.map((a) => `${a.optional ? `[${a.name}]` : a.name}${a.repeating ? ', …' : ''}`).join(', ')})`;
  const off = f.FUNCTION_INFO.filter((fn) => written(fn) !== fn.signature);
  check('the arguments are read from the signature: written out again they ARE the signature (names, [optional], "…" after the repeating one)', off.length === 0, off.map((fn) => `${fn.signature} / ${written(fn)}`).join(' | '));
  const counts = f.FUNCTION_INFO.filter((fn) => (fn.args.some((a) => a.repeating) ? fn.max !== Infinity : fn.max !== fn.args.length) || fn.min > fn.args.filter((a) => !a.optional).length || fn.args.filter((a) => a.repeating).length > 1 || (fn.args.some((a) => a.repeating) && !fn.args[fn.args.length - 1].repeating));
  check('max is the count of the arguments, none for a function with a repeating one (its last); min is never more than the arguments that are not optional', counts.length === 0, counts.map((fn) => fn.name).join(' '));
  const by = Object.fromEntries(f.FUNCTION_INFO.map((fn) => [fn.name, fn]));
  const kinds = (name) => by[name].args.map((a) => a.kind).join(' ');
  check('the kinds, by example: ROUND number number - SUMIF range criterion range - SUM values values - IF boolean value value - LEFT text number - ISBLANK value - COUNTIF range criterion', kinds('ROUND') === 'number number' && kinds('SUMIF') === 'range criterion range' && kinds('SUM') === 'values values' && kinds('IF') === 'boolean value value' && kinds('LEFT') === 'text number' && kinds('ISBLANK') === 'value' && kinds('COUNTIF') === 'range criterion', J(['ROUND', 'SUMIF', 'SUM', 'IF', 'LEFT', 'ISBLANK', 'COUNTIF'].map(kinds)));
  check('the counts, by example: ROUND 1-2, SUMIF 2-3, MID 3-3, IF 2-3; the evaluator takes SUM(), MIN(), COUNT() and CONCAT() (min 0) and not AVERAGE(), MEDIAN(), AND() (min 1)', J(['ROUND', 'SUMIF', 'MID', 'IF'].map((n) => [by[n].min, by[n].max])) === J([[1, 2], [2, 3], [3, 3], [2, 3]]) && ['SUM', 'PRODUCT', 'MIN', 'MAX', 'COUNT', 'COUNTA', 'CONCAT', 'CONCATENATE'].every((n) => by[n].min === 0 && by[n].max === Infinity) && ['AVERAGE', 'MEDIAN', 'AND', 'OR'].every((n) => by[n].min === 1 && by[n].max === Infinity));
}

// ---------------------------------------------------------------------------------------------------------------
// 2. consistency with the evaluator
// ---------------------------------------------------------------------------------------------------------------
{
  // A: numbers, C: texts, E: empty, G: TRUE / FALSE - three rows each; B1 a number
  let sheet = m.emptySheet();
  const rows = [['1', '5', 'abc', '', '', '', 'TRUE'], ['2', '', 'de', '', '', '', 'FALSE'], ['3', '', 'f', '', '', '', 'TRUE']];
  rows.forEach((row, r) => row.forEach((v, c) => { if (v !== '') sheet = ops.setCellInput(sheet, 0, r, c, v); }));
  const run = (text) => { const s = ops.setCellInput(sheet, 0, 9, 9, text); const v = f.computeSheet(s).values[0].get('J10'); return f.isError(v) ? v.code : v; };
  const isErr = (v) => typeof v === 'string' && /^#/.test(v);
  const SAMPLE = { value: 'B1', values: 'A1:A3', range: 'A1:A3', criterion: '">1"', number: '65', text: '"abcdef"', boolean: 'TRUE' };
  // (the other arguments of a call, where the sample of their kind would hide the one that is tested: IF's and
  // IFERROR's branches are only read when they are taken)
  const OTHERS = { 'IF:2': ['FALSE', '1'], 'IFERROR:1': ['1/0'] };
  const sampleArgs = (fn, count) => Array.from({ length: count }, (_, i) => SAMPLE[fn.args[Math.min(i, fn.args.length - 1)].kind]);
  const call = (fn, args) => `=${fn.name}(${args.join(', ')})`;
  const CELLS = ['A1', 'C1', 'E1', 'G1'];
  const problems = [];
  let singles = 0; let ranges = 0; let anys = 0;
  for (const fn of f.FUNCTION_INFO) {
    // the counts
    const atMin = run(call(fn, sampleArgs(fn, fn.min)));
    if (isErr(atMin) && !(fn.min === 0)) problems.push(`${call(fn, sampleArgs(fn, fn.min))} (min) is ${atMin}`);
    if (fn.min === 0 && !clean(call(fn, []))) problems.push(`${fn.name}() is flagged`);
    if (fn.min > 0) {
      const under = call(fn, sampleArgs(fn, fn.min - 1));
      if (!isErr(run(under))) problems.push(`${under} (below min) is ${run(under)}`);
      if (!says(under).some((t) => /needs/.test(t))) problems.push(`${under} is not flagged`);
    }
    if (fn.max !== Infinity) {
      const atMax = call(fn, sampleArgs(fn, fn.max));
      if (isErr(run(atMax))) problems.push(`${atMax} (max) is ${run(atMax)}`);
      if (!clean(atMax)) problems.push(`${atMax} is flagged: ${says(atMax)}`);
      const over = call(fn, [...sampleArgs(fn, fn.max), '1']);
      if (!isErr(run(over))) problems.push(`${over} (above max) is ${run(over)}`);
      if (!says(over).some((t) => /takes/.test(t))) problems.push(`${over} is not flagged`);
    } else {
      const many = call(fn, sampleArgs(fn, 30));
      if (isErr(run(many)) || !clean(many)) problems.push(`${fn.name} with 30 arguments: ${run(many)} ${says(many)}`);
    }
    // each argument
    const upTo = fn.max === Infinity ? fn.args.length + 1 : fn.max;
    for (let i = 0; i < upTo; i++) {
      const spec = fn.args[Math.min(i, fn.args.length - 1)];
      const count = Math.max(fn.min, i + 1);
      const others = OTHERS[`${fn.name}:${i}`] || [];
      const withArg = (arg) => { const args = sampleArgs(fn, count); others.forEach((o, k) => { args[k] = o; }); args[i] = arg; return call(fn, args); };
      const flagged = (text) => checkFormula(text).some((issue) => /not a range|takes a range/.test(issue.message));
      if (spec.kind === 'values') {
        anys += 1;
        // any mix: a range computes, and is not flagged
        const text = withArg('A1:A3');
        if (isErr(run(text)) || flagged(text)) problems.push(`${text}: ${run(text)} ${says(text)}`);
      } else if (spec.kind === 'range') {
        ranges += 1;
        // a range computes, and a single cell - a range of one cell - as its range of one cell does; a value is an
        // error, and is flagged
        const good = withArg('A1:A3'); const oneCell = withArg('A1:A1'); const cell = withArg('A1'); const number = withArg('5');
        if (isErr(run(good)) || flagged(good)) problems.push(`${good}: ${run(good)} ${says(good)}`);
        if (isErr(run(oneCell)) || flagged(oneCell)) problems.push(`${oneCell}: ${run(oneCell)} ${says(oneCell)}`);
        if (run(cell) !== run(oneCell) || flagged(cell)) problems.push(`${cell}: ${run(cell)} ${says(cell)}`);
        if (!isErr(run(number)) || !flagged(number)) problems.push(`${number}: ${run(number)} ${says(number)}`);
      } else {
        singles += 1;
        // one value: with a range there the formula is an error, or gives another answer than with the range's
        // first cell - for one of the sample columns at least - and the range is flagged; a range of ONE cell is
        // that cell, and is not flagged
        let differs = false;
        for (const ref of CELLS) {
          const single = run(withArg(ref)); const multi = run(withArg(`${ref}:${ref[0]}3`));
          if (isErr(multi) || multi !== single) differs = true;
          const same = run(withArg(`${ref}:${ref}`));
          if (same !== single) problems.push(`${withArg(`${ref}:${ref}`)} is ${same}, not ${single}`);
        }
        if (!differs) problems.push(`${withArg('A1:A3')}: a range is as good as a cell there`);
        if (!flagged(withArg('A1:A3')) || !flagged(withArg('A:A')) || !flagged(withArg('Sheet1!A1:A3'))) problems.push(`${withArg('A1:A3')} is not flagged`);
        if (flagged(withArg('A1:A1')) || flagged(withArg('A1'))) problems.push(`${withArg('A1:A1')} is flagged`);
      }
    }
  }
  check(`for every function and every argument the check and the evaluator agree (${singles} arguments that take one value, ${ranges} that take a range, ${anys} that take any mix; the counts of all ${f.FUNCTION_INFO.length} functions)`, problems.length === 0 && singles > 30 && ranges === 3 && anys > 15, problems.join(' | '));
  check('the samples themselves: =ROUND(A1:A3, 2) and =ISBLANK(E1:E3) against =ROUND(A1, 2) and =ISBLANK(E1); =SUMIF(A1, ">0") is =SUMIF(A1:A1, ">0"), 1, and =SUMIF(5, ">0") is an error', isErr(run('=ROUND(A1:A3, 2)')) && run('=ROUND(A1, 2)') === 1 && run('=ISBLANK(E1)') === true && run('=ISBLANK(E1:E3)') === false && run('=SUMIF(A1, ">0")') === 1 && run('=SUMIF(A1:A1, ">0")') === 1 && isErr(run('=SUMIF(5, ">0")')), J([run('=ROUND(A1:A3, 2)'), run('=ISBLANK(E1:E3)'), run('=SUMIF(A1, ">0")'), run('=SUMIF(A1:A1, ">0")'), run('=SUMIF(5, ">0")')]));
  check('an operator takes one value in the evaluator too: =A1:A3*2, =-A1:A3, =SUM(A1:A3+1), =A1:A3&"x", =A1:A3=1 are errors - and flagged', ['=A1:A3*2', '=-A1:A3', '=SUM(A1:A3+1)', '=A1:A3&"x"', '=A1:A3=1', '=A:A%'].every((t) => isErr(run(t)) && says(t).some((s) => /^An operator takes one value/.test(s))) && run('=A1:A1*2') === 2 && clean('=A1:A1*2'), J(['=A1:A3*2', '=-A1:A3', '=SUM(A1:A3+1)', '=A1:A3&"x"', '=A1:A3=1', '=A:A%'].map((t) => [run(t), says(t)])));
  check('a name that is no function is #NAME? in the evaluator, and flagged', run('=SUMM(A1:A3)') === '#NAME?' && J(says('=SUMM(A1:A3)')) === J(['No function named SUMM']), J([run('=SUMM(A1:A3)'), says('=SUMM(A1:A3)')]));
}

// ---------------------------------------------------------------------------------------------------------------
// 3. checkFormula
// ---------------------------------------------------------------------------------------------------------------
{
  check('=ROUND(B2:B9, 2): the range is underlined, with the reason', J(marks('=ROUND(B2:B9, 2)')) === J(['B2:B9 -> ROUND: number takes one value, not a range (B2:B9)']), J(marks('=ROUND(B2:B9, 2)')));
  const issue = checkFormula('=ROUND(B2:B9, 2)')[0];
  check('...from 7 to 12 in the text, for the call whose name starts at 1', issue.from === 7 && issue.to === 12 && issue.call === 1, J(issue));
  check('whole columns too: =ROUND(A:B, 2); and =SUM(A:B), =SUM(B2:B9), =ROUND(B2, 2), =ROUND(B2:B2, 2) have nothing wrong', J(marks('=ROUND(A:B, 2)')) === J(['A:B -> ROUND: number takes one value, not a range (A:B)']) && ['=SUM(A:B)', '=SUM(B2:B9)', '=ROUND(B2, 2)', '=ROUND(B2:B2, 2)', '=ROUND($B$2:$B$2)'].every(clean), J(marks('=ROUND(A:B, 2)')));
  const kinds = [
    ['=ROUND(1.5, A1:A2)', 'ROUND: places takes one value, not a range (A1:A2)'],
    ['=LEN(A1:A2)', 'LEN: text takes one value, not a range (A1:A2)'],
    ['=NOT(A1:A2)', 'NOT: condition takes one value, not a range (A1:A2)'],
    ['=ISBLANK(A1:A2)', 'ISBLANK: cell takes one value, not a range (A1:A2)'],
    ['=COUNTIF(A1:A9, B1:B2)', 'COUNTIF: criterion takes one value, not a range (B1:B2)'],
    ['=IF(A1:A2, 1, 2)', 'IF: condition takes one value, not a range (A1:A2)'],
    ['=IF(A1, B1:B2, 2)', 'IF: value_if_true takes one value, not a range (B1:B2)'],
    ['=IFERROR(A1/B1, C1:C2)', 'IFERROR: value_if_error takes one value, not a range (C1:C2)'],
    ['=MID("abc", A1:A2, 1)', 'MID: start takes one value, not a range (A1:A2)'],
  ];
  check('every kind that takes one value - number, text, boolean, value, criterion', kinds.every(([text, message]) => J(says(text)) === J([message])), J(kinds.map(([text]) => says(text))));
  check('a "range" argument: =COUNTIF(5, 5) and =SUMIF(A1:A3, 1, SUM(B1:B3)) are flagged, =SUMIF(B2:B9, ">1", C2:C9), =SUMIF(B2:B2, 1), =SUMIF(A:A, 1), a range in brackets and a single cell (=SUMIF(B2, ">1"): a range of one cell) are not', clean('=SUMIF(B2, ">1")') && clean('=COUNTIF($B$2, 5)') && clean('=SUMIF(A1:A3, 1, B1)') && clean('=SUMIF((B2), 1)') && J(marks('=COUNTIF(5, 5)')) === J(['5 -> COUNTIF: range takes a range of cells']) && J(marks('=SUMIF(A1:A3, 1, SUM(B1:B3))')) === J(['SUM(B1:B3) -> SUMIF: sum_range takes a range of cells']) && ['=SUMIF(B2:B9, ">1", C2:C9)', '=SUMIF(B2:B2, 1)', '=SUMIF(A:A, 1)', '=SUMIF((B2:B9), 1)'].every(clean) && J(says('=SUMIF(B2+1, 1)')) === J(['SUMIF: range takes a range of cells']), J([marks('=SUMIF(B2, ">1")'), marks('=COUNTIF(5, 5)'), marks('=SUMIF(A1:A3, 1, SUM(B1:B3))')]));
  check('...and a range in brackets where one value is taken is still a range: =ROUND((B2:B9), 2)', J(says('=ROUND((B2:B9), 2)')) === J(['ROUND: number takes one value, not a range ((B2:B9))']), J(says('=ROUND((B2:B9), 2)')));
  check('any mix: =SUM(A1, B2:B9, 3, "4", A:A), =AND(A1:A3, B1), =CONCAT(A1:B2, "x"), =COUNTA(A:C) have nothing wrong', ['=SUM(A1, B2:B9, 3, "4", A:A)', '=AND(A1:A3, B1)', '=CONCAT(A1:B2, "x")', '=COUNTA(A:C)', '=MAX(A1:A3, MIN(B1:B3))'].every(clean));
}
{
  check('nested calls, each by its own arguments: =ROUND(SUM(A1:A3), 2) is fine; =SUM(ROUND(A1:A3, 1), B1:B3) flags ROUND\'s range only; =IF(ISBLANK(A1:A2), SUM(B1:B2), 0) ISBLANK\'s', clean('=ROUND(SUM(A1:A3), 2)') && J(marks('=SUM(ROUND(A1:A3, 1), B1:B3)')) === J(['A1:A3 -> ROUND: number takes one value, not a range (A1:A3)']) && J(marks('=IF(ISBLANK(A1:A2), SUM(B1:B2), 0)')) === J(['A1:A2 -> ISBLANK: cell takes one value, not a range (A1:A2)']), J([marks('=SUM(ROUND(A1:A3, 1), B1:B3)'), marks('=IF(ISBLANK(A1:A2), SUM(B1:B2), 0)')]));
  const two = checkFormula('=ROUND(LEN(A1:A2), B1:B2)');
  check('two problems of two calls, in the order of the text, each with its call', J(two.map((i) => [i.message, i.call])) === J([['LEN: text takes one value, not a range (A1:A2)', 7], ['ROUND: places takes one value, not a range (B1:B2)', 1]]), J(two));
  const thirty = `=SUM(${Array.from({ length: 30 }, (_, i) => `A${i + 1}:B${i + 1}`).join(', ')})`;
  check('repeating arguments: SUM with 30 ranges is fine, and so is CONCAT with 30', clean(thirty) && clean(thirty.replace('SUM', 'CONCAT')));
  check('optional arguments: =ROUND(1.5), =LEFT("abc"), =SUMIF(A1:A3, 1), =IF(A1, 1) are fine', ['=ROUND(1.5)', '=LEFT("abc")', '=SUMIF(A1:A3, 1)', '=IF(A1, 1)', '=SUM()', '=MAX()'].every(clean));
  check('too many: =ROUND(1.234, 2, 3, 4) - the arguments past the second are underlined; =INT(1, 2); =MID("abc", 1, 2, 3)', J(marks('=ROUND(1.234, 2, 3, 4)')) === J(['3, 4 -> ROUND takes at most 2 arguments']) && J(says('=INT(1, 2)')) === J(['INT takes 1 argument']) && J(says('=MID("abc", 1, 2, 3)')) === J(['MID takes 3 arguments']) && J(says('=SUMIF(A1:A3, 1, B1:B3, 4)')) === J(['SUMIF takes at most 3 arguments']), J([marks('=ROUND(1.234, 2, 3, 4)'), says('=INT(1, 2)'), says('=MID("abc", 1, 2, 3)')]));
  check('...while it is typed too: =ROUND(1.234, 2, (the comma alone) and =ROUND(1.234, 2, 3', J(says('=ROUND(1.234, 2,')) === J(['ROUND takes at most 2 arguments']) && J(marks('=ROUND(1.234, 2, 3')) === J(['3 -> ROUND takes at most 2 arguments']), J([marks('=ROUND(1.234, 2,'), marks('=ROUND(1.234, 2, 3')]));
  check('too few, at the closing bracket: =SUMIF(A1:A3) needs a criterion, =ROUND() a number, =POWER(2) an exponent, =MID("abc", 1) a count, =IF(A1) a value_if_true, =AND() at least 1 argument', J(marks('=SUMIF(A1:A3)')) === J([') -> SUMIF needs a criterion']) && J(says('=ROUND()')) === J(['ROUND needs a number']) && J(says('=POWER(2)')) === J(['POWER needs an exponent']) && J(says('=MID("abc", 1)')) === J(['MID needs a count']) && J(says('=IF(A1)')) === J(['IF needs a value_if_true']) && J(says('=AND()')) === J(['AND needs at least 1 argument']), J([marks('=SUMIF(A1:A3)'), says('=ROUND()'), says('=POWER(2)'), says('=MID("abc", 1)'), says('=IF(A1)'), says('=AND()')]));
  check('...and not before: while =SUMIF(A1:A3 and =SUMIF( and =MID("abc", are typed nothing is missing yet', ['=SUMIF(A1:A3', '=SUMIF(', '=MID("abc",', '=ROUND(', '=IF(A1'].every(clean), J(['=SUMIF(A1:A3', '=SUMIF(', '=MID("abc",'].map(says)));
  check('an unknown name: =SUMM(A1:A3) - the name is underlined; in a call too (=SUM(NOPE(1), 2)); in any case (=summ(1)); a known one in small letters is known (=sum(a1:a3))', J(marks('=SUMM(A1:A3)')) === J(['SUMM -> No function named SUMM']) && J(marks('=SUM(NOPE(1), 2)')) === J(['NOPE -> No function named NOPE']) && J(marks('=summ(1)')) === J(['summ -> No function named SUMM']) && clean('=sum(a1:a3)') && clean('=Round(a1, 2)'), J([marks('=SUMM(A1:A3)'), marks('=SUM(NOPE(1), 2)'), marks('=summ(1)')]));
  check('...a name that is still typed (no bracket yet) is not flagged: =SU, =A1+ro, =TRUE, =SUM(A1, ma', ['=SU', '=A1+ro', '=TRUE', '=SUM(A1, ma'].every(clean));
  check('brackets: a closing bracket too many is flagged (=SUM(A1)), =A1)), one still open is not (=SUM(A1, =(A1+B1, =ROUND(SUM(A1:A3)', J(marks('=SUM(A1))')) === J([') -> A closing bracket without an opening one']) && J(says('=A1)')) === J(['A closing bracket without an opening one']) && ['=SUM(A1', '=(A1+B1', '=ROUND(SUM(A1:A3', '=(A1+B1)*2'].every(clean), J([marks('=SUM(A1))'), says('=A1)')]));
}
{
  check('cross-tab ranges: =ROUND(Data!B2:B9, 2), =ROUND(\'Q1 Sales\'!A:B, 2) are flagged with the tab in the reason; =SUM(Data!B2:B9) and =SUMIF(\'Q1 Sales\'!A1:A9, 1) are fine, and =SUMIF(Data!B2, 1), a single cell, is', J(marks('=ROUND(Data!B2:B9, 2)')) === J(['Data!B2:B9 -> ROUND: number takes one value, not a range (Data!B2:B9)']) && J(says("=ROUND('Q1 Sales'!A:B, 2)")) === J(["ROUND: number takes one value, not a range ('Q1 Sales'!A:B)"]) && clean('=SUM(Data!B2:B9)') && clean("=SUMIF('Q1 Sales'!A1:A9, 1)") && clean('=SUMIF(Data!B2, 1)') && clean("=COUNTIF('Q1 Sales'!B2, 1)"), J([marks('=ROUND(Data!B2:B9, 2)'), says("=ROUND('Q1 Sales'!A:B, 2)"), says('=SUMIF(Data!B2, 1)')]));
  check('a quoted tab name with a comma or a bracket is no comma and no bracket: =ROUND(\'Q1, Sales\'!A1, 2) and =SUM(\'P (old)\'!A1:B2) are fine, =ROUND(\'Q1, Sales\'!A1:A3, 2) is ROUND\'s first argument, =ROUND(\'a,b\'!A1, 2, 3) has one too many', clean("=ROUND('Q1, Sales'!A1, 2)") && clean("=SUM('P (old)'!A1:B2)") && J(says("=ROUND('Q1, Sales'!A1:A3, 2)")) === J(["ROUND: number takes one value, not a range ('Q1, Sales'!A1:A3)"]) && J(says("=ROUND('a,b'!A1, 2, 3)")) === J(['ROUND takes at most 2 arguments']), J([says("=ROUND('Q1, Sales'!A1, 2)"), says("=ROUND('Q1, Sales'!A1:A3, 2)"), says("=ROUND('a,b'!A1, 2, 3)")]));
  check('a text with commas and brackets: =LEN("a, b, c"), =IF(A1="x, (y", 1, 2), =LEFT("a,b", 1), =CONCAT("A1:A3", ")") are fine; =LEN("a, b", "c") has one too many', ['=LEN("a, b, c")', '=IF(A1="x, (y", 1, 2)', '=LEFT("a,b", 1)', '=CONCAT("A1:A3", ")")', '=ROUND("1,5")'].every(clean) && J(says('=LEN("a, b", "c")')) === J(['LEN takes 1 argument']), J(['=LEN("a, b, c")', '=IF(A1="x, (y", 1, 2)', '=LEN("a, b", "c")'].map(says)));
  check('a range written in a text is a text: =ROUND("B2:B9", 2) is not flagged', clean('=ROUND("B2:B9", 2)'));
  check('a formula that is still typed is read as far as it goes: =ROUND(B2:B9 is flagged at once; =ROUND(B2:B and =ROUND(B2: are not yet; a text still open (=ROUND(B2:B9, "x) keeps what was said before it', J(says('=ROUND(B2:B9')) === J(['ROUND: number takes one value, not a range (B2:B9)']) && clean('=ROUND(B2:B') && clean('=ROUND(B2:') && J(says('=ROUND(B2:B9, "x')) === J(['ROUND: number takes one value, not a range (B2:B9)']), J([says('=ROUND(B2:B9'), says('=ROUND(B2:B'), says('=ROUND(B2:B9, "x')]));
  check('a "range" argument is not flagged while it is typed (=SUMIF(5 is not finished) - only once the comma or the bracket follows; a single cell is never (=SUMIF(B2, =SUMIF(B2, 1))', clean('=SUMIF(5') && clean('=SUMIF(A1:A3, 1, 5') && !clean('=SUMIF(5,') && !clean('=SUMIF(A1:A3, 1, 5)') && clean('=SUMIF(B2') && clean('=SUMIF(B2,') && clean('=SUMIF(B2, 1)'));
  check('";" is a comma: =ROUND(A1:A2; 2; 3) has both problems', J(says('=ROUND(A1:A2; 2; 3)')) === J(['ROUND: number takes one value, not a range (A1:A2)', 'ROUND takes at most 2 arguments']), J(says('=ROUND(A1:A2; 2; 3)')));
  check('what is no formula, what cannot be read, and what is nothing has no problems said: "ROUND(A1:A3)", "=ROUND(A1:A3 §", "", null', clean('ROUND(A1:A3)') && clean('=ROUND(A1:A3 §') && clean('') && checkFormula(null).length === 0 && checkFormula(undefined).length === 0);
  const big = `=SUM(${'ROUND(A1:A2,1),'.repeat(400)}1)`;
  const t0 = Date.now(); const found = checkFormula(big); const took = Date.now() - t0;
  check(`a long formula (400 calls, ${big.length} characters) is checked in a moment (${took} ms), every problem found`, found.length === 400 && took < 200, `${found.length} in ${took} ms`);
  check('the same text again is not checked again (the last answer is kept)', checkFormula(big) === found);
}

// ---------------------------------------------------------------------------------------------------------------
// 4. markProblems
// ---------------------------------------------------------------------------------------------------------------
{
  const show = (text) => markProblems(f.formulaSpans(text), checkFormula(text)).map((s) => (s.problem ? `[${s.text}]` : s.text)).join('|');
  check('the pieces of the colouring with the problem marked: =ROUND(B2:B9, 2)', show('=ROUND(B2:B9, 2)') === '=|ROUND|(|[B2:B9]|,| |2|)', show('=ROUND(B2:B9, 2)'));
  check('a problem over several pieces marks each: =ROUND(1, 2, 3, 4) - "3, 4"; one that begins and ends inside a piece cuts it', show('=ROUND(1, 2, 3, 4)') === '=|ROUND|(|1|,| |2|,| |[3]|[,]|[ ]|[4]|)' && markProblems([{ text: 'abcdef', kind: 'plain' }], [{ from: 2, to: 4 }]).map((x) => (x.problem ? `[${x.text}]` : x.text)).join('|') === 'ab|[cd]|ef', show('=ROUND(1, 2, 3, 4)'));
  const spans = f.formulaSpans('=SUM(A1:A3)');
  check('without problems the pieces are the very ones given; with them the kinds stay and the text is whole', markProblems(spans, []) === spans && markProblems(f.formulaSpans('=ROUND(B2:B9, 2)'), checkFormula('=ROUND(B2:B9, 2)')).map((s) => s.text).join('') === '=ROUND(B2:B9, 2)' && markProblems(f.formulaSpans('=ROUND(B2:B9, 2)'), checkFormula('=ROUND(B2:B9, 2)')).find((s) => s.problem).kind === 'ref');
  check('an unknown name and a bracket too many: =SUMM(A1)) ', show('=SUMM(A1))') === '=|[SUMM]|(|A1|)|[)]', show('=SUMM(A1))'));
}

console.log(`\n${failed === 0 ? 'ALL PASSED' : `${failed} FAILED`}`);
process.exit(failed ? 1 : 0);
