#!/usr/bin/env node
/*
 * The Log Viewer's search grammar: diagLogQuery, the pure block of backend/static/diagnostics-ui.js (no DOM), run
 * here by itself.
 *
 * THE REPORT: "foo, xxxxxxxx" - a second keyword that is in no line - still showed the lines of the first one. That
 * is what the comma always meant (any of the terms; the field's tooltip said so), but nothing in the field could ask
 * for "both", and nothing but the tooltip said which one a comma was. The search now has operators, and the comma
 * keeps its meaning:
 *     a b            both (a space is AND; the word AND too)
 *     a OR b, a | b  either; a, b the same (the comma of before)
 *     -a, NOT a      not on the line; -"a b", NOT "a b", -(a OR b)
 *     "a b"          an exact phrase (spaces, commas, operators inside are text)
 *     (a OR b) -c    grouping
 * and the separate "Filter out" field is gone: what it held is a list of negated terms (fromExclude / withExclude).
 *
 * Checked: the tree of each form and the precedence (NOT, AND, OR, the comma); the comma list of before (trimmed,
 * empty terms dropped, quotes, escapes, apostrophes, Windows paths, regex characters as text); matching over rows
 * (AND / OR / NOT / phrases / groups; "term, nonexistent" keeps the first term's lines, "term nonexistent" and a
 * nonexistent term alone give 0 lines); what is an error and what is merely unfinished; the limits; the timestamp
 * (as shown, the day unpadded or padded with a space, ISO; a run of whitespace is one space; a quoted time is one
 * phrase, an unquoted one three terms); the terms to mark (never the negated ones) and the marker's HTML; a link's
 * literal terms and a former Filter out value as queries.
 *
 *   node tests/log-viewer-query.test.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail ? ' | ' + String(detail).slice(0, 900) : ''}`); if (!ok) failed += 1; };

const ui = fs.readFileSync(path.join(REPO, 'backend', 'static', 'diagnostics-ui.js'), 'utf8');
const from = ui.indexOf('(function () {\n  var MAX_TERM');
const to = ui.indexOf('\n})();', from) + 6;
check('diagnostics-ui.js carries the diagLogQuery block, and the block touches no document', from > 0 && to > from && !/\bdocument\b/.test(ui.slice(from, to)));
const win = {};
new Function('window', ui.slice(from, to))(win);
const Q = win.diagLogQuery;

// a tree in short: terms bare, and(...), or(...), not(...)
const show = (n) => !n ? '-' : n.op === 'term' ? n.v : n.op === 'not' ? `not(${show(n.arg)})` : `${n.op}(${n.args.map(show).join(' ')})`;
const tree = (q) => { const p = Q.parse(q); return p.error ? 'ERROR: ' + p.error : show(p.ast); };
const is = (q, want, why) => check(`parse ${JSON.stringify(q)} -> ${want}${why ? '  (' + why + ')' : ''}`, tree(q) === want, tree(q));

// ---- the forms ----
is('error', 'error');
is('Error', 'error', 'lower-cased: matching ignores case');
is('error timeout', 'and(error timeout)', 'a space is AND');
is('error AND timeout', 'and(error timeout)');
is('error OR denied', 'or(error denied)');
is('error | denied', 'or(error denied)');
is('error|denied', 'or(error denied)', 'the bar needs no spaces');
is('error, denied', 'or(error denied)', 'the comma of before: any of them');
is('-timeout', 'not(timeout)');
is('NOT timeout', 'not(timeout)');
is('error -timeout', 'and(error not(timeout))');
is('error NOT timeout', 'and(error not(timeout))');
is('"connection refused"', 'connection refused', 'a phrase is one term');
is("'connection refused'", 'connection refused', 'single quotes too');
is('-"connection refused"', 'not(connection refused)', 'a negated quoted phrase');
is('NOT "connection refused"', 'not(connection refused)');
is('error -"connection refused" -timeout', 'and(error not(connection refused) not(timeout))');
is('"connection refused" OR denied', 'or(connection refused denied)');
is('"a, b" c', 'and(a, b c)', 'a comma inside quotes is text');
is('"error OR denied"', 'error or denied', 'an operator inside quotes is text');
is('"-v"', '-v', 'a dash inside quotes is text');
is('(failed OR denied) -sshd', 'and(or(failed denied) not(sshd))');
is('-(a OR b)', 'not(or(a b))', 'a negated group');
is('NOT (a b)', 'not(and(a b))');
is('a (b, c)', 'and(a or(b c))', 'the comma inside a group stays inside it');
is('((a))', 'a');
is('--a', 'a', 'a double negation');
is('NOT NOT a', 'a');

// ---- the precedence: NOT, then AND, then OR / |, then the comma ----
is('a b OR c', 'or(and(a b) c)');
is('a OR b c', 'or(a and(b c))');
is('a b | c d, e -f', 'or(and(a b) and(c d) and(e not(f)))');
is('-a b', 'and(not(a) b)', 'NOT takes the next term only');
is('a OR b, c', 'or(a b c)');

// ---- operators only where they are operators ----
is('or and not', 'and(or and not)', 'lower-case words are words');
is('foo-bar', 'foo-bar', 'a dash inside a word is text');
is('kube-apiserver -etcd', 'and(kube-apiserver not(etcd))');
is("can't reach", "and(can't reach)", 'an apostrophe inside a word is text');
is('func(arg) x', 'and(func(arg) x)', 'parentheses inside a word are text');
is('retrying)', 'retrying)');
is('\\-v', '-v', 'an escaped dash is text');
is('a\\|b', 'a|b');
is('\\(x', '(x');
is('a\\,b', 'a,b');
is('a\\ b', 'a b', 'an escaped space keeps one term');
is('\\"disk 90', 'and("disk 90)', 'an escaped quote is a literal quote');
is('"say \\"hi\\""', 'say "hi"');
is('C:\\temp\\edge', 'c:\\temp\\edge', 'a backslash before anything else is text');
is('[code=E42] a.b*c \\d+', 'and([code=e42] a.b*c \\d+)', 'regex characters are text: no patterns');
is('"OR"', 'or', 'a quoted operator is a term');

// ---- the comma list of before keeps working ----
is(' Error , FAIL,, ,timeout, ', 'or(error fail timeout)', 'trimmed, empty terms dropped');
is('foo, xxxxxxxx', 'or(foo xxxxxxxx)');
is('"error, fail", warn', 'or(error, fail warn)');
is(',,,', '-', 'only commas: no filter');
is('', '-');
is('   ', '-');
is('""', '-', 'empty quotes: no term');
is('foo, ""', 'foo');
{
  const P = (s) => Q.parseCommaSeparated(s).join('|');
  check('parseCommaSeparated (the comma-only list): terms trimmed, lower-cased, empties dropped, quotes, escapes, apostrophes, paths', P(' Error , FAIL,, ,timeout, ') === 'error|fail|timeout' && P('"error, fail", warn') === 'error, fail|warn' && P("can't reach, fail") === "can't reach|fail" && P('\\"disk 90, a\\,b, c\\\\d') === '"disk 90|a,b|c\\d' && P('C:\\temp\\edge, \\d+') === 'c:\\temp\\edge|\\d+' && P('') === '' && Q.parseCommaSeparated('Edge Case, X', true).join('|') === 'Edge Case|X');
}

// ---- unfinished is not an error: the rows do not jump while an operator is being typed ----
is('error OR', 'error', 'OR at the end: still being typed');
is('error |', 'error');
is('error AND', 'error');
is('error NOT', 'error');
is('error -', 'error', 'a dash by itself');
is('-', '-');
is('a - b', 'and(a b)');
is('"connection ref', 'connection ref', 'a quote left open runs to the end');
is('(failed OR denied', 'or(failed denied)', 'a parenthesis left open runs to the end');
is('(retrying', 'retrying');
is('error (', 'error');

// ---- invalid input: an error, never a throw ----
const bad = [['OR error', /OR needs a term on both sides/], ['| error', /OR needs/], ['a OR OR b', /OR needs/], ['a OR , b', /OR needs/], ['(a OR) b', /OR needs/], ['AND a', /AND needs/], ['a AND OR b', /AND needs/], ['NOT OR a', /NOT needs a term after it/], ['a NOT , b', /NOT needs/], ['()', /parentheses are empty/], ['a () b', /parentheses are empty/], ['a )', /closing parenthesis is out of place/], [') a', /closing parenthesis/]];
for (const [q, re] of bad) { const p = Q.parse(q); check(`invalid ${JSON.stringify(q)}: an error ("${p.error}"), no tree, no terms`, !!p.error && re.test(p.error) && p.ast === null && p.terms.length === 0, JSON.stringify(p)); }
{
  const long = Q.parse('x'.repeat(201)), ok = Q.parse('x'.repeat(200));
  const many = Q.parse(Array.from({ length: 201 }, (_, i) => 't' + i).join(' ')), fits = Q.parse(Array.from({ length: 200 }, (_, i) => 't' + i).join(' '));
  const deep = Q.parse('('.repeat(40) + 'a' + ')'.repeat(40)), deepNot = Q.parse('-('.repeat(40) + 'a');
  check('the limits (the server has the same): a term over 200 characters, more than 200 terms and nesting past 32 are errors; at the limit they parse', /longer than 200/.test(long.error || '') && !ok.error && /more than 200 terms/.test(many.error || '') && !fits.error && /nested too deeply/.test(deep.error || '') && /nested too deeply/.test(deepNot.error || ''), JSON.stringify([long.error, many.error, deep.error, deepNot.error]));
  let threw = null;
  for (const q of [null, undefined, 42, '"', "'", '(', ')', '((((', '))))', '\\', '-(', 'NOT', 'OR', 'AND', '|', ',|,', '-"', '(-)', '"\\', 'a\\', '\u00a0', 'a\tb\nc']) { try { const p = Q.parse(q); Q.matcher(p.ast)('x'); Q.marker(p.terms)('x'); } catch (e) { threw = `${JSON.stringify(q)}: ${e.message}`; break; } }
  check('odd input never throws (null, a lone quote, parentheses, a lone backslash, operators alone, tabs and newlines)', threw === null, threw);
  check('a tab or a newline between words is a space', tree('a\tb\nc') === 'and(a b c)', tree('a\tb\nc'));
}

// ---- matching over rows ----
const rows = [
  { timestamp: 'Oct 20 15:46:03', timestamp_obj: '2026-10-20T15:46:03', severity: 'error', hostname: 'web-01', process: 'sshd', pid: '1201', message: 'error: connection refused from 192.0.2.10' },
  { timestamp: 'Oct 20 15:46:41', timestamp_obj: '2026-10-20T15:46:41', severity: 'error', hostname: 'web-01', process: 'example-app', pid: '1202', message: 'error: request timeout after 30s' },
  { timestamp: 'Oct 20 15:52:10', timestamp_obj: '2026-10-20T15:52:10', severity: 'warning', hostname: 'web-01', process: 'example-app', pid: '1203', message: 'access denied for user example' },
  { timestamp: 'Oct 20 16:01:00', timestamp_obj: '2026-10-20T16:01:00', severity: 'info', hostname: 'web-01', process: 'crond', pid: '1204', message: 'foo job finished, refused nothing; connection kept' },
  { timestamp: 'Oct  5 09:15:00', timestamp_obj: '2026-10-05T09:15:00', severity: 'info', hostname: 'web-01', process: 'kernel', pid: '', message: 'Error   counters   reset' },   // a syslog day padded with a space
  { timestamp: 'Oct 05 09:16:30', timestamp_obj: '2026-10-05T09:16:30', severity: 'info', hostname: 'web-01', process: 'sshd', pid: '1206', message: 'Accepted publickey for example from 198.51.100.7' },   // the day padded with a zero
  { timestamp: 'Oct 15 20:15:46', timestamp_obj: '2026-10-15T20:15:46', severity: 'other', hostname: 'db-01', process: 'example-db', pid: '1207', message: 'checkpoint complete' },
];
const texts = rows.map(Q.rowText);
const hits = (q) => { const p = Q.parse(q); if (p.error) return 'ERROR'; const m = Q.matcher(p.ast); return texts.map((t, i) => (m(t) ? i : -1)).filter((i) => i >= 0).join(','); };
const finds = (q, want, why) => check(`match ${JSON.stringify(q)} -> rows [${want}]${why ? '  (' + why + ')' : ''}`, hits(q) === want, hits(q));
finds('', '0,1,2,3,4,5,6', 'no search: every row');
finds('error', '0,1,4', 'any case, the level and the message');
finds('error timeout', '1', 'AND: both on the line');
finds('error -timeout', '0,4', 'NOT: without it');
finds('error NOT timeout', '0,4');
finds('timeout OR denied', '1,2');
finds('timeout | denied', '1,2');
finds('timeout, denied', '1,2');
finds('"connection refused"', '0', 'the phrase, not the two words (row 3 has both, apart)');
finds('connection refused', '0,3', 'unquoted: two words anywhere on the line');
finds('"connection refused" OR denied', '0,2');
finds('-"connection refused"', '1,2,3,4,5,6', 'a negated quoted phrase');
finds('NOT "connection refused"', '1,2,3,4,5,6');
finds('connection -"connection refused"', '3');
finds('(timeout OR denied) -example-app', '', 'a group, then a negated word: both rows are example-app');
finds('(refused OR denied) -sshd', '2,3');
finds('refused OR denied -sshd', '0,2,3', 'without the group the NOT binds to "denied" only');
finds('-(error OR denied)', '3,5,6');
finds('foo, xxxxxxxx', '3', 'THE REPORT: the comma is any-of, so a second term that is nowhere leaves the first term\'s lines');
finds('foo xxxxxxxx', '', 'a space is all-of: a term that is nowhere leaves 0 lines');
finds('foo AND xxxxxxxx', '');
finds('xxxxxxxx', '', 'a nonexistent term: 0 lines');
finds('xxxxxxxx, yyyyyyyy', '');
finds('-xxxxxxxx', '0,1,2,3,4,5,6', 'a negated nonexistent term: every line');
finds('error  counters', '4', 'two words');
finds('"error counters reset"', '4', 'a run of spaces on the line is one space');
finds('"error    counters"', '4', 'and a run of spaces in the phrase too');
finds('a OR OR b', 'ERROR');

// ---- the timestamp ----
finds('"Oct 20 15:46"', '0,1', 'the Timestamp column as shown, one contiguous phrase: that minute');
finds('Oct 20 15:46', '0,1,6', 'unquoted: three loose terms, all on the line - also "Oct 15 20:15:46"; the quotes make it that minute');
finds('15:46', '0,1,6', 'a time alone (20:15:46 carries it too)');
finds('"Oct 20"', '0,1,2,3');
finds('"Oct 20 15:4"', '0,1', 'ten minutes');
finds('"Oct 20 15:"', '0,1,2', 'an hour');
finds('"Oct 20" -sshd', '1,2,3', 'a day without a process');
finds('Oct 20 -sshd', '1,2,3,6', 'unquoted, "20" is a loose term (20:15:46 has it) - never the year of the ISO timestamp');
finds('20', '0,1,2,3,5,6', 'a loose "20": the day, the hour, pid 1206 - not every row through "2026"');
finds('"Oct 20" (refused OR timeout) -crond', '0,1');
finds('"Oct 15 20:15"', '6', 'the phrase is contiguous: not the Oct 20 15:.. rows');
finds('Oct 15 20', '0,1,2,6', 'the same unquoted is three loose terms: 15 and 20 are on many lines');
finds('"Oct 5"', '4,5', 'a single-digit day: found whether the line pads it with a space ("Oct  5") or a zero ("Oct 05")');
finds('"Oct  5"', '4,5', 'typed the syslog way, with two spaces');
finds('"Oct 05"', '5', 'typed zero-padded: the row shown that way');
finds('"Oct 5 09:15"', '4');
finds('"Oct 5" -sshd', '4');
finds('2026-10-05', '4,5', 'the ISO form of the same timestamp (a term that starts like a date)');
finds('2026', '', 'the year alone is not a date-like term: the ISO form does not answer it');
finds('"2026-10-20T15:46"', '0,1');
finds('"2026-10-20 15:46"', '0,1', 'ISO with a space');
check('rowText: the timestamp as shown, the day unpadded, then the level, host, process, pid and message - lower case, whitespace runs collapsed - and after a NUL the ISO timestamp with T and with a space',
  texts[5] === 'oct 05 09:16:30 oct 5 09:16:30 info web-01 sshd 1206 accepted publickey for example from 198.51.100.7\u00002026-10-05t09:16:30 2026-10-05 09:16:30' && texts[4] === 'oct 5 09:15:00 info web-01 kernel error counters reset\u00002026-10-05t09:15:00 2026-10-05 09:15:00', JSON.stringify([texts[5], texts[4]]));

// ---- what is marked: the terms a matching line shows, never the negated ones ----
const terms = (q) => Q.parse(q).terms.join('|');
check('terms: the positive terms, longest first, each once', terms('error "connection refused" error') === 'connection refused|error', terms('error "connection refused" error'));
check('terms: a negated term is not marked (-term, NOT term, a negated phrase, a negated group)', terms('error -timeout') === 'error' && terms('error NOT "connection refused"') === 'error' && terms('-(a OR b) c') === 'c' && terms('-timeout') === '', [terms('error -timeout'), terms('-(a OR b) c')].join(' / '));
check('terms: every side of an OR and of the comma', terms('foo, xxxxxxxx') === 'xxxxxxxx|foo' && terms('aa OR b') === 'aa|b');
{
  const mark = Q.marker(Q.parse('error -timeout "connection refused"').terms);
  const html = mark('ERROR: Connection   refused <b> & timeout');
  check('marker: the text escaped, each term wrapped in <mark class="ui-mark"> in the line\'s own case, a run of spaces inside a phrase bridged, the negated term left alone', html === '<mark class="ui-mark">ERROR</mark>: <mark class="ui-mark">Connection   refused</mark> &lt;b&gt; &amp; timeout', html);
  check('marker: no terms - the text escaped, nothing marked', Q.marker([])('a <b> "c"') === 'a &lt;b&gt; &quot;c&quot;' && Q.marker(Q.parse('-x').terms)('x') === 'x');
  check('marker: regex characters in a term are text', Q.marker(Q.parse('a.b*c [code=E42]').terms)('axb a.b*c [code=E42]') === 'axb <mark class="ui-mark">a.b*c</mark> <mark class="ui-mark">[code=E42]</mark>', Q.marker(Q.parse('a.b*c [code=E42]').terms)('axb a.b*c [code=E42]'));
  const t = Q.parse('"Oct 5 09:1"').terms;
  check('marker: a timestamp match is marked in the Timestamp cell - the day padded with a space, or (padded: true) with a zero', Q.marker(t, { padded: true })('Oct  5 09:15:00') === '<mark class="ui-mark">Oct  5 09:1</mark>5:00' && Q.marker(t, { padded: true })('Oct 05 09:16:30') === '<mark class="ui-mark">Oct 05 09:1</mark>6:30' && Q.marker(Q.parse('"Oct 20 15:46"').terms, { padded: true })('Oct 20 15:46:03') === '<mark class="ui-mark">Oct 20 15:46</mark>:03', Q.marker(t, { padded: true })('Oct 05 09:16:30'));
}

// ---- what the server is sent ----
check('anyOf: a search that is only "any of these terms" goes as the plain list (the comma list of before), anything else as its tree', JSON.stringify(Q.anyOf(Q.parse('foo, xxxxxxxx').ast)) === '["foo","xxxxxxxx"]' && JSON.stringify(Q.anyOf(Q.parse('"edge case" | critical').ast)) === '["edge case","critical"]' && JSON.stringify(Q.anyOf(Q.parse('foo').ast)) === '["foo"]' && JSON.stringify(Q.anyOf(null)) === '[]' && Q.anyOf(Q.parse('error -timeout').ast) === null && Q.anyOf(Q.parse('a b, c').ast) === null && Q.anyOf(Q.parse('-a').ast) === null);

// ---- a link's literal terms, and what Filter out held, as queries ----
const same = (query, wantTree) => tree(query) === wantTree;
check('quote: a plain word stays as it is; anything the grammar would read more into goes in quotes', Q.quote('ConfigError') === 'ConfigError' && Q.quote('203.0.113.99') === '203.0.113.99' && Q.quote('type=EXECVE') === 'type=EXECVE' && Q.quote('Failed password') === '"Failed password"' && Q.quote('OR') === '"OR"' && Q.quote('-v') === '"-v"' && Q.quote('a,b') === '"a,b"' && Q.quote('say "hi"') === '"say \\"hi\\""' && Q.quote('a|b') === '"a|b"' && Q.quote('(x)') === '"(x)"' && Q.quote('kube-apiserver') === 'kube-apiserver' && Q.quote('') === '');
check('quote: what it returns parses back to the one literal term', ['Failed password', 'OR', '-v', 'a,b', 'say "hi"', 'a|b', '(x)', 'C:\\temp\\', 'a\\"b', "it's", 'NOT here', 'slow fdatasync'].every((t) => same(Q.quote(t), Q.normalize(t))), ['C:\\temp\\', 'a\\"b'].map((t) => Q.quote(t) + ' -> ' + tree(Q.quote(t))).join(' ; '));
check('fromTerms: a cross-link\'s term stays one phrase ("edge case"), its comma list stays any-of, each term quoted when needed', Q.fromTerms('edge case') === '"edge case"' && Q.fromTerms('ConfigError') === 'ConfigError' && Q.fromTerms('Failed password, sshd') === '"Failed password", sshd' && same(Q.fromTerms('Failed password, sshd'), 'or(failed password sshd)') && same(Q.fromTerms('edge case'), 'edge case') && Q.fromTerms('') === '' && same(Q.fromTerms('a OR b'), 'a or b') && same(Q.fromTerms('-x'), '-x'));
{
  // the terms the pages hand over (SOS Security, Command Line, the Histogram, the control plane): a pid, an audit
  // stamp, a unit, a message - whatever characters they hold, the link's term is that literal text and nothing else
  const literals = ['4311', '1760000000.123:456', 'audit(1760000000.123:456)', 'msg=audit(1760000000.123:456):', 'run-r0a1b2c3d.scope', 'Started example-backup.service', 'example-worker.service', 'type=EXECVE', 'a|b', 'cmd -v --force', '-n 5', 'NOT found', 'this OR that', '(deleted)', 'user-1000.slice', 'pam_unix(sudo:session)', 'C:\\temp\\x', 'it\'s', '10:15:46', 'key="value"'];
  const off = literals.filter((t) => { const p = Q.parse(Q.fromTerms(t)); return p.error || !p.ast || p.ast.op !== 'term' || p.ast.v !== Q.normalize(t); });
  check(`a link's term is literal text under the search grammar: ${literals.length} shapes (a colon, parentheses, a leading dash, a bar, the words OR / NOT, quotes, a backslash) each parse to the one term, never to operators`, off.length === 0, off.map((t) => `${t} -> ${Q.fromTerms(t)} -> ${tree(Q.fromTerms(t))}`).join(' ; '));
  const line = Q.rowText({ timestamp: 'Oct 12 10:15:46', timestamp_obj: '2026-10-12T10:15:46', severity: 'info', hostname: 'web-01', process: 'audit', pid: '', message: '[USER_CMD] msg=audit(1760000000.123:456): pid=4311 cmd=example-backup -v --force (deleted) a|b' });
  check('and each finds its line: the audit stamp, the pid, a command with dashes, "(deleted)", a bar', ['1760000000.123:456', 'audit(1760000000.123:456)', '4311', 'example-backup -v --force', '(deleted)', 'a|b', '-v'].every((t) => Q.matcher(Q.parse(Q.fromTerms(t)).ast)(line)) && !Q.matcher(Q.parse(Q.fromTerms('1760000000.123:457')).ast)(line));
}
check('fromExclude: what the Filter out field held (a comma list) as negated quoted terms - a, b -> -"a" -"b" - commas and spaces intact', Q.fromExclude('a, b') === '-"a" -"b"' && Q.fromExclude('connection refused, "x, y", it\'s') === '-"connection refused" -"x, y" -"it\'s"' && Q.fromExclude('') === '' && Q.fromExclude(' , ') === '' && same(Q.fromExclude('a, b c'), 'and(not(a) not(b c))') && same(Q.fromExclude('"x, y"'), 'not(x, y)'));
check('withExclude: the negated terms are appended to the search; an any-of search goes in parentheses so they apply to all of it', Q.withExclude('edge', 'failed') === 'edge -"failed"' && Q.withExclude('edge, critical', 'warning') === '(edge, critical) -"warning"' && same(Q.withExclude('edge, critical', 'warning, x y'), 'and(or(edge critical) not(warning) not(x y))') && Q.withExclude('', 'a, b') === '-"a" -"b"' && Q.withExclude('edge', '') === 'edge' && Q.withExclude('a b', 'c') === 'a b -"c"');
{
  // the old pair of fields against the new single search, over the rows above
  const old = (search, exclude) => { const s = Q.parseCommaSeparated(search), x = Q.parseCommaSeparated(exclude); return texts.map((t, i) => ((!s.length || s.some((v) => t.includes(v))) && !x.some((v) => t.includes(v)) ? i : -1)).filter((i) => i >= 0).join(','); };
  const pairs = [['error', 'timeout'], ['error, denied', 'sshd'], ['', 'error, denied'], ['connection', 'connection refused, crond'], ['foo, xxxxxxxx', ''], ['', '']];
  check('the migration keeps the rows: Search + Filter out as before == the one search withExclude builds, for each pair', pairs.every(([s, x]) => old(s, x) === hits(Q.withExclude(Q.fromTerms(s), x))), pairs.map(([s, x]) => `${s}|${x}: ${old(s, x)} vs ${hits(Q.withExclude(Q.fromTerms(s), x))}`).join(' ; '));
}

console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
