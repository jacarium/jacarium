#!/usr/bin/env node
/**
 * A long document rendered for an export a slice at a time (src/utils/interactiveMarkdown.js
 * renderDocumentInSlices, outerHtmlInSlices) is, to the character, what the one-call render gives -
 * processInteractiveMarkdown(text, { resolveDocLink }), no source lines - and lets the event loop run between
 * slices. In jsdom:
 *
 *   1. equality of the filled container's HTML with the one-call render: the long fixture, the same with
 *      [[toc]], [[header]], [[footer]] and [[centerpage]], every kind of block, and a hundred texts made by
 *      random edits; a document that cannot be rendered block by block answers false and appends nothing;
 *   2. it yields: the event loop runs between slices, progress is reported and ends at the total;
 *   3. cancelled, it rejects with an AbortError and leaves the container empty;
 *   4. outerHtmlInSlices is element.outerHTML, text and comments between the elements included;
 *   5. at scale (generated here): 91,000 lines always; 909,000 with PREVIEW_HUGE=1.
 *
 * The export itself (Electron's print engine) is tests/pdf-export-electron.test.mjs.
 *
 * Run: node tests/export-slices.test.mjs
 * Preconditions: npm install; npm install --no-save jsdom fake-indexeddb
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setupDocumentsEnv, makeChecker } from './helpers/jsdom-documents-env.mjs';
import { previewPerfFixture } from './helpers/preview-perf-fixture.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const { check, summary } = makeChecker();
const { mod, window } = await setupDocumentsEnv('export-slices', { entry: path.join(here, 'helpers', 'export-slices-entry.mjs') });
const { processInteractiveMarkdown, renderDocumentInSlices, outerHtmlInSlices } = mod;
const { document } = window;

const firstDiff = (a, b) => { let i = 0; while (i < a.length && i < b.length && a[i] === b[i]) i++; return `at ${i}: ${JSON.stringify(a.slice(Math.max(0, i - 30), i + 40))} vs ${JSON.stringify(b.slice(Math.max(0, i - 30), i + 40))}`; };
const box = () => { const el = document.createElement('div'); el.className = 'markdown-preview pdf-export-root'; document.body.appendChild(el); return el; };
// what the export did before: one call, one assignment
const oneCall = (text) => { const el = document.createElement('div'); el.innerHTML = processInteractiveMarkdown(text, { resolveDocLink: null }); return el.innerHTML; };
const sliced = async (text, options = {}) => { const el = box(); const ok = await renderDocumentInSlices(text, { container: el, sliceMs: 0, ...options }); const html = el.innerHTML; el.remove(); return { ok, html }; };

// ---- 1. equality
const fx = previewPerfFixture({ sections: 40 });
const fxd = previewPerfFixture({ sections: 40, directives: true });
{
  const a = await sliced(fx.text);
  check('the long fixture, in slices: the one-call render\'s HTML, character for character - and no source line in it', a.ok === true && a.html === oneCall(fx.text) && !a.html.includes('data-source-line'), firstDiff(a.html, oneCall(fx.text)));
  const b = await sliced(fxd.text);
  check('... with [[toc]], [[header]], [[footer]] and [[centerpage]]: the same', b.ok === true && b.html === oneCall(fxd.text) && b.html.includes('pdf-toc'), firstDiff(b.html, oneCall(fxd.text)));
  const KINDS = {
    'headings (repeated: their ids count up)': '# Notes\n\n## Steps\n\ntext\n\n## Steps\n\nmore\n\n> ## Steps\n\n## Steps\n',
    'lists, tasks, quotes, callouts': '- a\n- b\n  - c\n\n1. one\n2. two\n\n- [ ] todo\n- [x] done\n\n> quote\n> more\n\n> [!NOTE]\n> a callout\n\n> [!WARNING]- folded\n> inside\n',
    'code, mermaid, latex': '```bash\necho "a" && b\n```\n\n    indented\n\n```mermaid\ngraph TD\n A-->B\n```\n\n```latex\nE = mc^2\n```\n',
    'tables, rules, breaks': '| a | b |\n|---|:-:|\n| 1 | 2 |\n\n---\n\nline one  \nline two\n\n[[pagebreak]]\n\nafter\n\n[[blankpage]]\n',
    'inline html, entities, comments': 'A <kbd>Ctrl</kbd> &amp; <span class="x">span</span> &nbsp; text.\n\n<div>block &lt;html&gt;</div>\n\ntext\n\n<!-- a comment -->\n\nmore\n',
    'links and images': '[a link](https://docs.example.com/a "t") and ![alt](https://docs.example.com/i.png) and <https://docs.example.com>\n\n[ref][r]\n\n[r]: https://docs.example.com/ref\n',
    'directives with fields': '[[input:name:Your name]]\n\n[[textarea:notes:Notes]]\n\n[[header]]\nHead\n[[/header]]\n\n[[centerpage]]\n# Cover\n[[/centerpage]]\n\nbody\n',
    'a wrapper left open to the end': 'before\n\n[[centerpage]]\n# Cover\n\ntext to the end\n',
  };
  for (const [name, text] of Object.entries(KINDS)) {
    const got = await sliced(text);
    const expected = oneCall(text);
    check(`${name}: ${got.ok ? 'in slices, the same HTML' : 'declined, nothing appended'}`, got.ok ? got.html === expected : got.html === '', got.ok ? firstDiff(got.html, expected) : JSON.stringify(got.html.slice(0, 80)));
  }
  const raw = previewPerfFixture({ sections: 6, rawTable: true });
  const declined = await sliced(raw.text);
  check('a document that cannot be rendered block by block (a raw HTML table): false, and nothing appended - the caller renders it in one call', declined.ok === false && declined.html === '');
  const open = await sliced(`${fx.text}\n\n<div>left open\n\nmore text\n`);
  check('... raw HTML left open far into the document: false, and the container is empty', open.ok === false && open.html === '');
  check('an empty text: false', (await sliced('')).ok === false);

  const small = previewPerfFixture({ sections: 6 });
  const SNIPPETS = ['x', ' word', '\n', '\n\n', '# H\n', '## Steps\n\n', '- item\n', '> quote\n', '```\n', '```bash\n# c\n```\n', '| a | b |\n|---|---|\n| 1 | 2 |\n', '---\n', '    code\n', '**', '`', '[l](https://docs.example.com)', '<kbd>k</kbd>', '<!-- c -->\n', '[[pagebreak]]\n', '[[toc]]\n', '[[/toc]]\n', '[[header]]\nH\n[[/header]]\n', '\r\n', '```mermaid\ngraph TD\n A-->B\n```\n', '- [ ] task\n', '<div>', '</div>'];
  let seed = 777;
  const rnd = (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
  let t = small.text; let bad = null; let ok = 0; let no = 0;
  for (let i = 0; i < 120 && !bad; i++) {
    const at = rnd(t.length + 1);
    t = rnd(3) === 0 ? t.slice(0, at) + t.slice(Math.min(t.length, at + 1 + rnd(200))) : t.slice(0, at) + SNIPPETS[rnd(SNIPPETS.length)] + t.slice(at);
    if (t.trim().length < 500) t = small.text;
    const got = await sliced(t);
    if (got.ok) { ok += 1; const expected = oneCall(t); if (got.html !== expected) bad = `text ${i}: ${firstDiff(got.html, expected)}`; }
    else { no += 1; if (got.html !== '') bad = `text ${i}: declined but something was appended`; }
  }
  check(`120 texts made by random edits: in slices the one-call render's HTML (${ok}), or declined with nothing appended (${no})`, bad === null && ok > 30, bad || '');
}

// ---- 2. it yields
{
  const el = box();
  let turns = 0;
  let running = true;
  const tick = () => { turns += 1; if (running) setTimeout(tick, 0); };
  setTimeout(tick, 0);
  const progress = [];
  const done = await renderDocumentInSlices(fx.text, { container: el, sliceMs: 0, onProgress: (current, total) => progress.push([current, total]) });
  running = false;
  const ascending = progress.every((p, i) => i === 0 || p[0] >= progress[i - 1][0]);
  check(`slices: the event loop ran ${turns} times while the document was rendered; progress was reported ${progress.length} times, ascending, ending at the total`, done === true && turns > 20 && progress.length > 20 && ascending && progress[progress.length - 1][0] === progress[progress.length - 1][1] && progress[0][0] < progress[0][1], JSON.stringify({ turns, n: progress.length, first: progress[0], last: progress[progress.length - 1] }));
  el.remove();
}

// ---- 3. cancelled
{
  const el = box();
  const controller = new window.AbortController();
  let error = null;
  let calls = 0;
  try { await renderDocumentInSlices(fx.text, { container: el, sliceMs: 0, signal: controller.signal, onProgress: () => { calls += 1; if (calls === 5) controller.abort(); } }); } catch (e) { error = e; }
  check('cancelled part of the way: an AbortError, the container empty, and it stopped there (no progress after)', !!error && error.name === 'AbortError' && el.innerHTML === '' && calls === 5, JSON.stringify({ name: error && error.name, calls, left: el.innerHTML.length }));
  const before = new window.AbortController();
  before.abort();
  let early = null;
  try { await renderDocumentInSlices(fx.text, { container: el, signal: before.signal }); } catch (e) { early = e; }
  check('cancelled before it starts: an AbortError, nothing rendered', !!early && early.name === 'AbortError' && el.innerHTML === '');
  el.remove();
}

// ---- 4. the serialisation
{
  const el = box();
  el.setAttribute('style', 'box-sizing: border-box; width: 600px; background-color: #ffffff;');
  el.innerHTML = processInteractiveMarkdown(fxd.text, {});
  el.insertBefore(document.createTextNode('a & b < c > d   "quoted"'), el.children[3]);
  el.insertBefore(document.createComment(' a comment '), el.children[5]);
  const whole = el.outerHTML;
  const got = await outerHtmlInSlices(el, { sliceMs: 0 });
  check('outerHtmlInSlices is element.outerHTML: the element\'s own tag and attributes, its elements, the text between them escaped as the browser escapes it, a comment', got === whole && got.includes('a &amp; b &lt; c &gt; d &nbsp; "quoted"') && got.includes('<!-- a comment -->'), firstDiff(got, whole));
  const controller = new window.AbortController();
  controller.abort();
  let error = null;
  try { await outerHtmlInSlices(el, { sliceMs: 0, signal: controller.signal }); } catch (e) { error = e; }
  check('... cancelled: an AbortError', !!error && error.name === 'AbortError');
  // the blocks in wrappers while the document is rendered (what the PDF export does), none in what is handed on
  const chunked = box();
  chunked.setAttribute('style', 'width: 600px;');
  const okChunked = await renderDocumentInSlices(fxd.text, { container: chunked, sliceMs: 0, chunkClass: 'md-chunk', chunkBlocks: 50 });
  const plain = box();
  plain.setAttribute('style', 'width: 600px;');
  plain.innerHTML = processInteractiveMarkdown(fxd.text, {});
  const wrappers = Array.from(chunked.children);
  check(`chunkClass: the blocks stand in ${wrappers.length} wrappers of that class, at most 50 top-level blocks each, and nothing else is a child of the container`, okChunked === true && wrappers.length > 5 && wrappers.every((w) => w.className === 'md-chunk' && w.childNodes.length > 0));
  const unwrapped = await outerHtmlInSlices(chunked, { sliceMs: 0, unwrapClass: 'md-chunk' });
  check('... outerHtmlInSlices with unwrapClass: the outerHTML of the document rendered in one call - no wrapper in it', unwrapped === plain.outerHTML && !unwrapped.includes('md-chunk'), firstDiff(unwrapped, plain.outerHTML));
  // what the export does to the document before it is handed on works through the wrappers
  for (const band of chunked.querySelectorAll('.pdf-header, .pdf-footer')) band.remove();
  for (const band of plain.querySelectorAll('.pdf-header, .pdf-footer')) band.remove();
  check('... and after the header and footer bands are taken out of both: still the same', (await outerHtmlInSlices(chunked, { unwrapClass: 'md-chunk' })) === plain.outerHTML);
  chunked.remove();
  plain.remove();
  const empty = document.createElement('div');
  check('... an empty element, and a void one', (await outerHtmlInSlices(empty)) === '<div></div>' && (await outerHtmlInSlices(document.createElement('br'))) === '<br>');
  el.remove();
}

// ---- 5. at scale
for (const sections of process.env.PREVIEW_HUGE ? [2000, 20000] : [2000]) {
  const long = previewPerfFixture({ sections });
  const el = box();
  let longest = 0;
  let last = performance.now();
  let slices = 0;
  const t0 = performance.now();
  const ok = await renderDocumentInSlices(long.text, { container: el, onProgress: () => { const now = performance.now(); if (slices > 0) longest = Math.max(longest, now - last); last = now; slices += 1; } });
  const ms = performance.now() - t0;
  check(`${long.lines} lines in slices: ${Math.round(ms)} ms in ${slices} slices, the longest ${Math.round(longest)} ms (the lexer's pass over the text, before the first slice, aside)`, ok === true && slices > 20 && longest < 1500, JSON.stringify({ ms, slices, longest }));
  if (sections === 2000) {
    const expected = oneCall(long.text);
    check(`${long.lines} lines: the one-call render's HTML, character for character (${Math.round(expected.length / 1048576)} MB)`, el.innerHTML === expected, firstDiff(el.innerHTML, expected));
    check('... and serialised in slices: its outerHTML', (await outerHtmlInSlices(el)) === el.outerHTML);
  } else {
    check(`${long.lines} lines: it ends with the document's end`, el.lastElementChild && el.textContent.includes('ENDMARK'));
  }
  el.remove();
}

process.exit(summary());
