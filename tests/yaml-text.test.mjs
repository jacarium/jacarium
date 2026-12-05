#!/usr/bin/env node
/**
 * The app's YAML reading and writing after js-yaml 5 (src/utils/yamlText.js for the two converter tools, the
 * browser build as window.jsyaml in the Diagnostics frame).
 *
 * js-yaml 5 is a new implementation: no default export, load() reads the YAML 1.2 core schema alone, an empty
 * stream and a complex key throw, !!set is a Set, the browser build moved, and the dumper's noCompatMode option
 * is gone. The tools were written against js-yaml 4. This test holds what they showed then:
 *
 *   - loadYaml(): merge keys, timestamps, !!binary / !!omap / !!pairs, !!set as an object of nulls, signed
 *     0x / 0o and 0b integers, "-.5" a string, complex keys as their string form, a text without a document as
 *     null (or undefined for a blank line), more than one document an error;
 *   - dumpYaml(): what it writes reads back to the value it was given, strings that would read as another type
 *     are quoted, and the common shapes are written as before;
 *   - the frame: its dump() call passes no option js-yaml 5 dropped, keeps "yes" / "on" bare as noCompatMode
 *     did and a timestamp-like string quoted, and DiagnosticsPage / vendor-assets take the browser build from
 *     where 5 keeps it;
 *   - no source file imports js-yaml's default export (5 has none).
 *
 * Static and in-process: no browser, no network. Run: node tests/yaml-text.test.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail !== '' ? ' | ' + String(typeof detail === 'string' ? detail : JSON.stringify(detail)).slice(0, 500) : ''}`); if (!ok) failed++; };
const read = (rel) => fs.readFileSync(path.join(REPO, rel), 'utf8');
const { loadYaml, dumpYaml } = await import(pathToFileURL(path.join(REPO, 'src/utils/yamlText.js')).href);
const json = (v) => JSON.stringify(v);
const loads = (text) => { try { return json(loadYaml(text)); } catch (e) { return `ERR ${e.name}`; } };

// ---------- the reader: what the YAML to JSON tool shows ----------
const READS = [
  ['a plain mapping', 'a: 1\nb: two\nc: [1, 2]\nd: {x: y}\n', '{"a":1,"b":"two","c":[1,2],"d":{"x":"y"}}'],
  ['a merge key', 'base: &b {a: 1, b: 2}\nderived:\n  <<: *b\n  b: 3\n', '{"base":{"a":1,"b":2},"derived":{"a":1,"b":3}}'],
  ['a list of merges', 'x: &x {a: 1}\ny: &y {b: 2}\nz:\n  <<: [*x, *y]\n', '{"x":{"a":1},"y":{"b":2},"z":{"a":1,"b":2}}'],
  ['anchors and aliases', 'l:\n  - &i {k: v}\n  - *i\n', '{"l":[{"k":"v"},{"k":"v"}]}'],
  ['YAML 1.2 booleans only (yes / no / on / off are strings)', 'a: yes\nb: no\nc: on\nd: off\ne: true\nf: False\ng: y\n', '{"a":"yes","b":"no","c":"on","d":"off","e":true,"f":false,"g":"y"}'],
  ['null in its forms', 'a: null\nb: ~\nc:\nd: Null\ne: nil\n', '{"a":null,"b":null,"c":null,"d":null,"e":"nil"}'],
  ['integers: octal, hex, binary, a leading zero is decimal, an underscore is not a number', 'a: 0o17\nb: 017\nc: 0x1F\nd: 0b101\ne: 1_000\nf: +12\n', '{"a":15,"b":17,"c":31,"d":5,"e":"1_000","f":12}'],
  ['a sign in front of 0x / 0o / 0b', 'a: -0x1f\nb: +0o7\nc: -0b11\n', '{"a":-31,"b":7,"c":-3}'],
  ['floats; "-.5" stays a string, ".5" is a number', 'a: 1.5e3\nb: .5\nc: -.5\nd: -0.5\ne: 1.\nf: 1:30\n', '{"a":1500,"b":0.5,"c":"-.5","d":-0.5,"e":1,"f":"1:30"}'],
  ['.inf and .nan (JSON has neither: null)', 'a: .inf\nb: -.inf\nc: .nan\n', '{"a":null,"b":null,"c":null}'],
  ['timestamps become dates', 'a: 2001-12-14\nb: 2001-12-14t21:59:43.10-05:00\n', '{"a":"2001-12-14T00:00:00.000Z","b":"2001-12-15T02:59:43.100Z"}'],
  ['a quoted date stays text', 'a: "2001-12-14"\n', '{"a":"2001-12-14"}'],
  ['!!set is an object of nulls, !!omap and !!pairs lists', 'a: !!set {x, y}\nb: !!omap [{p: 1}, {q: 2}]\nc: !!pairs [{p: 1}, {p: 2}]\n', '{"a":{"x":null,"y":null},"b":[{"p":1},{"q":2}],"c":[["p",1],["p",2]]}'],
  ['explicit core tags', 'a: !!str 123\nb: !!int "42"\nc: !!float "1.5"\n', '{"a":"123","b":42,"c":1.5}'],
  ['a sequence as a key is its string form', '? [x, y]\n: v\n', '{"x,y":"v"}'],
  ['a mapping as a key is "[object Object]"', '? {a: 1}\n: v\n', '{"[object Object]":"v"}'],
  ['keys are strings whatever they look like', '1: a\ntrue: b\nnull: c\n1.5: d\n', '{"1":"a","true":"b","null":"c","1.5":"d"}'],
  ['block scalars', 'a: |\n  x\n  y\nb: >\n  x\n  y\nc: |-\n  x\n', '{"a":"x\\ny\\n","b":"x y\\n","c":"x"}'],
  ['one document after a marker', '---\na: 1\n', '{"a":1}'],
  ['a comment alone is null', '# only a comment\n', 'null'],
  ['blank lines are null', '\n\n', 'null'],
  ['a single blank line is no value at all (the tool shows nothing)', '\n', undefined],
  ['spaces alone are no value at all', '  ', undefined],
  ['two documents are an error', 'a: 1\n---\nb: 2\n', 'ERR YAMLException'],
  ['a duplicated key is an error', 'a: 1\na: 2\n', 'ERR YAMLException'],
  ['a tab as indentation is an error', 'a:\n\tb: 1\n', 'ERR YAMLException'],
  ['an unknown tag is an error', 'a: !custom v\n', 'ERR YAMLException'],
  ['an unclosed flow sequence is an error', 'a: [x\n', 'ERR YAMLException'],
];
for (const [name, text, want] of READS) check(`reads: ${name}`, loads(text) === want, `${loads(text)} (wanted ${want})`);
const proto = loadYaml('__proto__: {polluted: true}\nb: 1\n');
check('reads: a __proto__ key is data, not the prototype', Object.getPrototypeOf(proto) === Object.prototype && ({}).polluted === undefined && Object.prototype.hasOwnProperty.call(proto, '__proto__') && proto.b === 1);
let message = '';
try { loadYaml('a: [x\n'); } catch (e) { message = String(e.message); }
check('reads: the error carries a message with a position (the tool shows "Invalid YAML: " and this)', /\(\d+:\d+\)/.test(message) && message.length > 10, message);

// ---------- the writer: what the JSON to YAML tool shows ----------
const WRITES = [
  ['a manifest', { apiVersion: 'v1', kind: 'ConfigMap', metadata: { name: 'demo', labels: { app: 'web' } }, data: { key: 'value', n: '1' } }, 'apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: demo\n  labels:\n    app: web\ndata:\n  key: value\n  \'n\': \'1\'\n'],
  ['lists, nested and empty', { a: [1, 'two', [3], { four: 4 }], e: [], o: {} }, 'a:\n  - 1\n  - two\n  - - 3\n  - four: 4\ne: []\no: {}\n'],
  ['scalars', { n: null, t: true, f: false, i: 0, fl: 1.5, neg: -1 }, '\'n\': null\nt: true\nf: false\ni: 0\nfl: 1.5\nneg: -1\n'],
  ['strings that would read as another type are quoted', { a: 'yes', b: 'null', c: '123', d: '1.5', e: 'true', f: '', g: '2001-12-14', h: 'on', i: '0x1F', j: '~' }, 'a: \'yes\'\nb: \'null\'\nc: \'123\'\nd: \'1.5\'\ne: \'true\'\nf: \'\'\ng: \'2001-12-14\'\nh: \'on\'\ni: \'0x1F\'\nj: \'~\'\n'],
  ['strings with YAML syntax in them are quoted', { a: 'a: b', b: '# hash', c: '- dash', d: '[x]', e: '{x}', f: ' leading', g: 'trailing ', h: '*star', i: '&amp', j: '!bang' }, 'a: \'a: b\'\nb: \'# hash\'\nc: \'- dash\'\nd: \'[x]\'\ne: \'{x}\'\nf: \' leading\'\ng: \'trailing \'\nh: \'*star\'\ni: \'&amp\'\nj: \'!bang\'\n'],
  ['multi-line text is a block', { a: 'line one\nline two\n', b: 'x\ny' }, 'a: |\n  line one\n  line two\nb: |-\n  x\n  y\n'],
  ['a long sentence is folded at 80 columns', { a: 'word '.repeat(20).trim() }, `a: >-\n  ${'word '.repeat(15).trim()}\n  ${'word '.repeat(5).trim()}\n`],
  ['a top-level list', [1, 'a', null], '- 1\n- a\n- null\n'],
  ['a top-level string', 'text', 'text\n'],
];
for (const [name, value, want] of WRITES) check(`writes: ${name}`, dumpYaml(value) === want, json(dumpYaml(value)));
const ROUND = [
  { s: ['', ' ', '\n', 'a\n\n\n', ' a\nb', '-a', '--flag=x', '?a', ':a', '---', '...', '1_000', '0b101', '<<', 'a\tb', 'a\u00a0b', 'é ü 中文', 'x'.repeat(200), 'tab\there\nnext\n', '-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----\n'] },
  { 'key with spaces': 1, 'key:colon': 2, 123: 3, true: 4, '': 5, null: 6, '- x': 7, '#k': 8, 'k\nl': 9, '-a': 10, '<<': 11 },
  { numbers: [0, 1, -1, 1.5, 1e21, 1e-7, 1e100, Number.MAX_SAFE_INTEGER, 0.1] },
  { deep: [[1, [2, [3]]], [{ a: [] }, { b: {} }]], args: ['--port=8080', '-v', '--'] },
];
for (const value of ROUND) { let back; try { back = json(loadYaml(dumpYaml(value))); } catch (e) { back = `ERR ${e.message}`; } check(`writes: ${json(value).slice(0, 70)}... reads back to the same value`, back === json(value), back); }
const shared = { k: 'v' };
check('writes: an object used twice is written once and referred to (as before: no noRefs in the tool)', /&\w+/.test(dumpYaml({ a: shared, b: shared })) && json(loadYaml(dumpYaml({ a: shared, b: shared }))) === '{"a":{"k":"v"},"b":{"k":"v"}}', dumpYaml({ a: shared, b: shared }));
check('writes: a function is refused (the tool only ever gives it parsed JSON)', (() => { try { dumpYaml({ f() {} }); return false; } catch { return true; } })());

// ---------- the Diagnostics frame: the browser build and its one dump() call ----------
const UMD = 'node_modules/js-yaml/dist/browser/js-yaml.umd.min.js';
const umdText = fs.existsSync(path.join(REPO, UMD)) ? read(UMD) : '';
check('js-yaml\'s browser build is where DiagnosticsPage and vendor-assets take it from, and still defines the global "jsyaml"', umdText.length > 1000 && /e\.jsyaml=\{\}/.test(umdText) && read('src/components/DiagnosticsPage.jsx').includes(`'../../${UMD}?raw'`) && read('scripts/vendor-assets.mjs').includes("['js-yaml/dist/browser/js-yaml.umd.min.js', 'js-yaml.min.js']"));
const frame = read('backend/static/diagnostics-ui.js');
const call = /window\.jsyaml\.dump\(obj, ([^;]*?)\); \} catch/.exec(frame);
check('the frame calls jsyaml.dump(obj, {...}) once, with none of the options js-yaml 5 dropped (noCompatMode, condenseFlow, quotingType, noArrayIndent, styles, replacer)', !!call && (frame.match(/jsyaml\.dump\(/g) || []).length === 1 && !/noCompatMode|condenseFlow|quotingType|noArrayIndent|styles|replacer/.test(call ? call[1] : ''), call && call[1]);
check('the frame uses nothing js-yaml 5 removed (safeLoad, safeDump, DEFAULT_SCHEMA, jsyaml.types, jsyaml.Type)', !/jsyaml\.(safeLoad|safeDump|safeLoadAll|DEFAULT_SCHEMA|types\b|Type\b)/.test(frame));
if (call && umdText) {
  const jsyaml = require(path.join(REPO, UMD));
  const frameDump = new Function('window', `return (obj) => window.jsyaml.dump(obj, ${call[1]});`)({ jsyaml });
  const pod = { metadata: { name: 'demo', creationTimestamp: '2026-01-02T03:04:05Z', labels: { enabled: 'yes', mode: 'on', n: '1', t: 'true' } }, spec: { message: 'word '.repeat(40).trim(), script: '#!/bin/sh\necho hi\n' }, status: null };
  const text = frameDump(pod);
  check('the frame writes "yes" / "on" bare (what noCompatMode did), and quotes a timestamp-like string and what YAML 1.2 would read as a number or a boolean', /enabled: yes\n/.test(text) && /mode: on\n/.test(text) && /creationTimestamp: '2026-01-02T03:04:05Z'\n/.test(text) && /n: '1'\n/.test(text) && /t: 'true'\n/.test(text), text);
  check('the frame never folds a long line (lineWidth: -1) and writes multi-line text as a block', text.includes(`message: ${'word '.repeat(40).trim()}\n`) && /script: \|\n    #!\/bin\/sh\n    echo hi\n/.test(text), text);
  check('what the frame writes reads back to the same object', json(jsyaml.load(text)) === json(pod), json(jsyaml.load(text)));
  check('the frame writes an object used twice in full both times (noRefs)', !/[&*]\w/.test(frameDump({ a: shared, b: shared })), frameDump({ a: shared, b: shared }));
}

// ---------- the sources ----------
const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : /\.(jsx?|mjs|cjs)$/.test(e.name) ? [path.join(dir, e.name)] : []));
const importers = [];
const wrong = [];
for (const f of [...walk(path.join(REPO, 'src')), ...walk(path.join(REPO, 'electron'))]) {
  const src = fs.readFileSync(f, 'utf8');
  for (const m of src.matchAll(/import\s+([^;]*?)\s+from\s+'js-yaml'|require\(\s*'js-yaml'\s*\)/g)) {
    importers.push(path.relative(REPO, f));
    if (!m[1] || !/^\{[\s\S]*\}$/.test(m[1].trim())) wrong.push(`${path.relative(REPO, f)}: ${m[0].slice(0, 60)}`);
  }
}
check('js-yaml is imported by its named exports alone (5 has no default export), and only by src/utils/yamlText.js', wrong.length === 0 && importers.join() === 'src/utils/yamlText.js', [...wrong, ...importers]);
check('the two tools convert through yamlText.js', /loadYaml\(value\)/.test(read('src/components/features/tools/YamlToJsonTool.jsx')) && /dumpYaml\(parsed\)/.test(read('src/components/features/tools/JsonToYamlTool.jsx')));
check('js-yaml 5 is what is installed', /^5\./.test(JSON.parse(read('node_modules/js-yaml/package.json')).version), JSON.parse(read('node_modules/js-yaml/package.json')).version);

console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
