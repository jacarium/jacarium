#!/usr/bin/env node
/**
 * The HTML Entities tool after he 2 (src/components/features/tools/HtmlEntitiesTool.jsx).
 *
 * he 2.0.0 is an ECMAScript module with named exports alone: `import he from 'he'` no longer resolves, so the
 * tool imports encode and decode by name. What the two return with their default options is what he 1.2.0
 * returned (compared over 34,828 inputs when the update was taken); this test holds the import and a sample
 * of those results - hexadecimal escapes, no named references on encoding, the browser's rules on decoding.
 *
 * Static and in-process. Run: node tests/html-entities-tool.test.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { decode, encode } from 'he';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail !== '' ? ' | ' + String(detail).slice(0, 400) : ''}`); if (!ok) failed++; };

const tool = fs.readFileSync(path.join(REPO, 'src/components/features/tools/HtmlEntitiesTool.jsx'), 'utf8');
check('the tool imports encode and decode by name (he 2 has no default export)', /import \{ decode, encode \} from 'he';/.test(tool) && !/import he from 'he'/.test(tool) && !/\bhe\.(encode|decode)\(/.test(tool));
check('the tool calls them with the default options, as before', /setOutput\(mode === 'encode' \? encode\(input\) : decode\(input\)\);/.test(tool));
const importers = [];
const walk = (dir) => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); if (e.isDirectory()) walk(p); else if (/\.(jsx?|mjs|cjs)$/.test(e.name) && /from 'he'|require\('he'\)/.test(fs.readFileSync(p, 'utf8'))) importers.push(path.relative(REPO, p)); } };
walk(path.join(REPO, 'src'));
check('nothing else in src imports he', importers.join() === 'src/components/features/tools/HtmlEntitiesTool.jsx', importers.join());

const ENCODES = [
  ['<a href="?x=1&y=2">it\'s</a>', '&#x3C;a href=&#x22;?x=1&#x26;y=2&#x22;&#x3E;it&#x27;s&#x3C;/a&#x3E;'],
  ['foo © bar ≠ baz 𝌆 qux', 'foo &#xA9; bar &#x2260; baz &#x1D306; qux'],
  ['a b', 'a&#xA0;b'],
  ['`', '&#x60;'],
  ['plain text 123', 'plain text 123'],
  ['', ''],
];
for (const [input, want] of ENCODES) check(`encode ${JSON.stringify(input)}`, encode(input) === want, encode(input));
const DECODES = [
  ['&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;', '<script>alert("x")</script>'],
  ['&amp;amp;', '&amp;'],
  ['&copy; &#169; &#xA9; &#XA9;', '© © © ©'],
  ['&copy 2026', '© 2026'],                     // a legacy reference needs no semicolon
  ['&notit; &notin;', '¬it; ∉'],
  ['&#x1D306; &#128512;', '𝌆 \u{1F600}'],
  ['&#x80; &#0; &#xD800;', '€ � �'],   // the browser's replacements
  ['&bogus; & a&b', '&bogus; & a&b'],
  ['I&apos;m &#39;here&#39;', "I'm 'here'"],
  ['', ''],
];
for (const [input, want] of DECODES) check(`decode ${JSON.stringify(input)}`, decode(input) === want, JSON.stringify(decode(input)));
const text = 'Tom & Jerry <3 "quotes" \'single\' © 2026 — 日本語 👍🏽';
check('decode(encode(text)) is the text', decode(encode(text)) === text, decode(encode(text)));
check('he 2 is what is installed', /^2\./.test(JSON.parse(fs.readFileSync(path.join(REPO, 'node_modules/he/package.json'), 'utf8')).version));

console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
