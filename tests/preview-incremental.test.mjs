#!/usr/bin/env node
/**
 * The preview rendered block by block (src/utils/interactiveMarkdown.js createPreviewRenderer) gives the SAME
 * HTML, character for character, as the whole-document render it replaces in the live preview - and does a
 * fraction of the work when one block changed. The parts that run in jsdom (the timings on a real engine are in
 * tests/preview-live-perf.test.mjs):
 *
 *   1. equality with processInteractiveMarkdown(text, { sourceLines: true }) for every kind of block, for the
 *      long fixture, and after each of a run of edits made to it one after another (the caches carried along);
 *   2. what could make a block depend on others is handled: repeated headings (their ids), link reference
 *      definitions, a changed [[doc:...]] resolver; the wrapping directives ([[toc]], [[header]], [[footer]],
 *      [[centerpage]]) are grouped on the blocks, as shells with children; raw HTML left open, raw-text and
 *      table elements make the renderer answer the whole-document render (blocks: null) - still the same HTML;
 *   3. the work: a warm render of the long fixture with one paragraph changed sanitises one block, not a
 *      thousand; unchanged blocks keep their key (what the patch compares);
 *   4. rawHtmlIsSelfContained;
 *   5. the continuous line <-> offset mapping (src/utils/previewPlace.js) on stubbed geometry: linear inside a
 *      block, the blocks' starts as fixed points, each the inverse of the other.
 *
 * Run: node tests/preview-incremental.test.mjs
 * Preconditions: npm install; npm install --no-save jsdom fake-indexeddb
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setupDocumentsEnv, makeChecker } from './helpers/jsdom-documents-env.mjs';
import { previewPerfFixture } from './helpers/preview-perf-fixture.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const { check, summary } = makeChecker();
const { mod, window } = await setupDocumentsEnv('preview-incremental', { entry: path.join(here, 'helpers', 'preview-incremental-entry.mjs') });
const { processInteractiveMarkdown, createPreviewRenderer, rawHtmlIsSelfContained, previewOffsetForLine, previewLineAtOffset, patchPreviewBlocks } = mod;
const { document } = window;

const whole = (text, resolveDocLink = null) => processInteractiveMarkdown(text, { resolveDocLink, sourceLines: true });
const firstDiff = (a, b) => { let i = 0; while (i < a.length && i < b.length && a[i] === b[i]) i++; return `at ${i}: ${JSON.stringify(a.slice(Math.max(0, i - 30), i + 40))} vs ${JSON.stringify(b.slice(Math.max(0, i - 30), i + 40))}`; };

// ---- 1. every kind of block
const KINDS = {
  'headings, paragraphs, emphasis': '# Title\n\nA paragraph with **bold**, *emphasis*, `code`, ~~gone~~ and a [link](https://docs.example.com/a "t").\n\nSetext\n======\n\nSecond\n------\n\n###### Six\n',
  'repeated headings (their ids count up)': '# Notes\n\n## Steps\n\ntext\n\n## Steps\n\nmore\n\n### Steps\n\n> ## Steps\n\n- item\n\n  ## Steps\n\n## Steps\n',
  'lists: bullets, numbers, tasks, nested, loose': '- one\n- two\n  - nested `x`\n  - nested two\n\n1. first\n2. second\n\n   continued paragraph\n\n- [ ] open\n- [x] done\n\n* loose one\n\n* loose two\n',
  'fenced code in the highlighted languages, plain, tilde, indented': '```bash\n# comment\necho "hi" | grep h\n```\n\n```python\ndef f(x):\n    return x\n```\n\n```yaml\na: 1\n```\n\n```json\n{"a": [1, 2]}\n```\n\n```\nplain <b>not html</b>\n```\n\n~~~go\nfunc main() {}\n~~~\n\n    indented code\n',
  'mermaid and latex placeholders': '```mermaid\ngraph TD\n  A-->B\n```\n\ntext\n\n```latex\nE = mc^2\n```\n',
  'tables': '| a | b |\n|---|--:|\n| 1 | `2` |\n| **x** | [y](https://docs.example.com) |\n\nafter\n',
  'quotes and callouts': '> quoted *text*\n> second line\n\n> [!NOTE]\n> A note.\n\n> [!WARNING]\n> Careful.\n\n> nested\n> > deeper\n',
  'rules, breaks, escapes, entities, a literal "<"': 'one  \ntwo\n\n---\n\n***\n\n1 < 2 and 3 > 2 &amp; &copy; \\*not emphasis\\* and a_b_c\n\n<https://status.example.com> and https://docs.example.com/auto\n',
  'images and attachments': '![alt text](https://docs.example.com/a.png "title")\n\n![local](attachment:abc123)\n',
  'link reference definitions (resolved from elsewhere)': 'See [the guide][guide] and [other][o].\n\ntext between\n\n[guide]: https://docs.example.com/guide "The guide"\n[o]: https://docs.example.com/other\n\nAnd [guide] again.\n',
  'raw HTML closed within its block': 'A <kbd>Ctrl</kbd>+<kbd>C</kbd> and a<br>break and <span class="x">span</span>.\n\n<div class="box">inside <em>one</em> block</div>\n\n<details><summary>More</summary>hidden</details>\n\nafter\n',
  'the form directives': 'Name: [[input:name:Your name]]\n\n[[checkbox:ok:I agree]]\n\n[[button:Open:https://docs.example.com/{{name}}]]\n\n[[submit:Template:Create]]\n',
  'page directives': 'before\n\n[[pagebreak]]\n\nmiddle\n\n[[blankpage]]\n\nafter\n',
  'document links': 'See [[doc:sid-1]] and [[doc:sid-2|custom text]] and [[doc:Missing title]].\n',
  'an HTML comment: between blocks, spanning blank lines, two in a row, inside a paragraph, last': '# T\n\nbefore\n\n<!-- a comment\n\nspanning -->\n\n<!-- one --> <!-- two -->\n\nmiddle <!-- inline --> text\n\nafter\n\n<!-- last -->\n',
  'a wrapping directive written inside a list or a quote (its markers end the list: they stand as blocks)': '- item\n\n  [[toc]]\n  - [A](#a)\n  [[/toc]]\n\n# A\n\n> [[centerpage]]\n> quoted cover\n> [[/centerpage]]\n\nafter\n',
  'a textarea directive': 'Notes: [[textarea:notes:Type here]]\n\nafter\n\n[[textarea:more:Second \"one\"]]\n',
  'a table of contents ([[toc]] around a list)': '# Table of Contents\n\n[[toc]]\n- [A](#a)\n  - [B](#b)\n- [A again](#a-1)\n[[/toc]]\n\n# A\n\ntext\n\n## B\n\n# A\n',
  'a header, a footer and a centred cover page': '[[centerpage]]\n# Cover\n\nA subtitle with `code`.\n[[/centerpage]]\n\n[[header]]\nThe header\n[[/header]]\n\n[[footer]]\nThe *footer*\n[[/footer]]\n\n# Body\n\ntext\n',
  'wrappers with a diagram, a code block and a page break inside': '[[centerpage]]\n```mermaid\ngraph TD\n A-->B\n```\n\n```bash\necho hi\n```\n\n[[pagebreak]]\n\nlast\n[[/centerpage]]\n\nafter\n',
  'a wrapper inside a wrapper, a wrapper never closed, an end with no start, two of a kind': '[[centerpage]]\nouter\n\n[[header]]\ninner header\n[[/header]]\n\nstill outer\n[[/centerpage]]\n\n[[/footer]]\n\nbetween\n\n[[toc]]\n- [x](#x)\n[[/toc]]\n\n[[toc]]\n- [y](#y)\n[[/toc]]\n\n[[footer]]\nnever closed\n\n# X\n\nto the end\n',
  'a footer opened inside a cover page and closed after it (the kinds are grouped in their order)': '[[centerpage]]\ncover\n\n[[footer]]\nfoot\n[[/centerpage]]\n\nbetween\n\n[[/footer]]\n\nafter\n',
  'an empty wrapper and markers back to back': '[[toc]]\n[[/toc]]\n\n[[header]]\n[[/header]]\n[[footer]]\n[[/footer]]\n\ntext\n',
  'windows line ends and tabs': '# T\r\n\r\npara one\r\n\r\n-\titem\r\n-\titem two\r\n',
  'only blank lines': '\n\n\n',
  'one line': 'just a line',
};
// the same documents rendered whole (blocks: null): what makes a block depend on the blocks around it
const WHOLE = {
  'raw HTML left open (carried into the next blocks)': 'A <b>bold that never closes\n\nnext paragraph\n\n- item\n',
  'a stray closing tag': 'text </div> more\n\nnext\n',
  'an HTML element opened in one block and closed in a later one': '<div class="box">\n\ninside, as Markdown\n\n</div>\n\nafter\n',
  'a comment left open': 'before\n\n<!-- never closed\n\nafter\n',
  'a raw-text element': 'x\n\n<script>alert(1)</script>\n\n<style>p { color: red }</style>\n\ny\n',
  'a raw table': '<table><tr><td>a</td></tr></table>\n\nafter\n',
  'a textarea written by hand, with text in it': 'x\n\n<textarea>some <b>text</textarea>\n\ny\n',
  'a wrapping directive sharing its line with text': '[[header]]Inline header[[/header]]\n\n# A\n\ntext\n',
  'a document that starts with a comment': '<!-- first -->\n\n# T\n\ntext\n',
};
const resolver = (ref) => (ref === 'sid-1' ? { id: 1, stableId: 'sid-1', title: 'First document' } : ref === 'sid-2' ? { id: 2, stableId: 'sid-2', title: 'Second' } : null);
for (const [name, text] of Object.entries(KINDS)) {
  const r = createPreviewRenderer();
  const expected = whole(text, resolver);
  const first = r.render(text, { resolveDocLink: resolver });
  const second = r.render(text, { resolveDocLink: resolver });
  const blocksOk = !text.trim() || (Array.isArray(first.blocks) && first.blocks.map((b) => b.html).join('') === first.html);
  check(`block by block = whole document: ${name}`, first.html === expected && second.html === expected && blocksOk, first.html === expected ? JSON.stringify({ blocks: first.blocks && first.blocks.length }) : firstDiff(first.html, expected));
}
for (const [name, text] of Object.entries(WHOLE)) {
  const r = createPreviewRenderer();
  const expected = whole(text, resolver);
  const got = r.render(text, { resolveDocLink: resolver });
  check(`rendered whole, still the same HTML: ${name}`, got.blocks === null && got.html === expected && r.stats.whole === true, got.html === expected ? `blocks: ${got.blocks && got.blocks.length}` : firstDiff(got.html, expected));
}
{
  const r = createPreviewRenderer();
  check('empty text: nothing to render', r.render('').blocks === null && r.render('').html === '' && r.render(null).html === null);
}

// ---- the long fixture, then edits one after another on the same renderer
const fx = previewPerfFixture();
const renderer = createPreviewRenderer();
let text = fx.text;
let got = renderer.render(text);
check(`the long fixture (${fx.lines} lines, ${fx.chars} characters): the same HTML, in ${got.blocks ? got.blocks.length : 0} blocks`, got.html === whole(text) && Array.isArray(got.blocks) && got.blocks.length > 400, got.html === whole(text) ? '' : firstDiff(got.html, whole(text)));
const cold = { ...renderer.stats };
const EDITS = [
  ['a word typed in a paragraph', (t) => t.replace('EDITMARK-20-2', 'EDITMARK-20-2 typed')],
  ['a character more', (t) => t.replace('EDITMARK-20-2 typed', 'EDITMARK-20-2 typed!')],
  ['a paragraph added above everything (every line below shifts)', (t) => t.replace('# Operations runbook\n', '# Operations runbook\n\nA new opening paragraph.\n')],
  ['a heading repeated (the ids of the later ones change)', (t) => t.replace('## Section 3:', '## Section 2: echo foxtrot golf hotel\n\ntext\n\n## Section 3:')],
  ['a heading that exists further down added at the top', (t) => t.replace('# Operations runbook\n', '# Operations runbook\n\n### Checklist 30\n')],
  ['a block deleted', (t) => t.replace(/### Details 5\n\n[^\n]*\n\n/, '')],
  ['a link reference definition added at the end (links resolve everywhere)', (t) => `${t}\n[upstream notes]: https://docs.example.com/ref\n\nSee [upstream notes] here.\n`],
  ['a code block edited', (t) => t.replace('# deploy step 12', '# deploy step 12, edited')],
  ['a list item added', (t) => t.replace('- [ ] ', '- another item\n- [ ] ')],
  ['a table cell edited', (t) => t.replace('| api-3-1 |', '| api-3-1-edited |')],
  ['a diagram edited', (t) => t.replace('Api --> Store[(Store)]', 'Api --> Store[(Store)]\n  Store --> Done[Done]')],
  ['raw HTML left open (the renderer goes whole)', (t) => t.replace('EDITMARK-10-1', 'EDITMARK-10-1 <b>open')],
  ['and closed again (block by block again)', (t) => t.replace('<b>open', '<b>open</b>')],
  ['two paragraphs swapped', (t) => { const a = /(EDITMARK-30-1[^\n]*\n)\n([^\n]*EDITMARK-30-2[^\n]*\n)/.exec(t); return a ? t.replace(a[0], `${a[2]}\n${a[1]}`) : t; }],
  ['everything after the middle deleted', (t) => t.slice(0, t.indexOf('## Section 20:'))],
];
let editsOk = true; const failures = []; const work = [];
for (const [name, edit] of EDITS) {
  const next = edit(text);
  if (next === text) { failures.push(`${name}: the edit changed nothing`); editsOk = false; continue; }
  text = next;
  got = renderer.render(text);
  const expected = whole(text);
  if (got.html !== expected) { editsOk = false; failures.push(`${name}: ${firstDiff(got.html, expected)}`); }
  work.push([name, renderer.stats.blocks, renderer.stats.sanitized, renderer.stats.whole]);
}
check(`after each of ${EDITS.length} edits made one after another on the same renderer (its caches carried along) the HTML is the whole-document render's`, editsOk, failures.join(' || '));

// ---- the variant with the wrapping directives: the same, edit after edit
{
  const fxd = previewPerfFixture({ directives: true });
  const r = createPreviewRenderer();
  let t = fxd.text;
  let out = r.render(t);
  const wrappers = (list) => list.reduce((n, b) => n + (b.children ? 1 + wrappers(b.children) : 0), 0);
  check(`the fixture with a cover page, a header, a footer and a table of contents (${fxd.lines} lines): block by block, the same HTML, the four wrappers as blocks with children`, out.html === whole(t) && Array.isArray(out.blocks) && wrappers(out.blocks) === 4 && r.stats.whole === false, out.html === whole(t) ? JSON.stringify({ wrappers: out.blocks && wrappers(out.blocks) }) : firstDiff(out.html, whole(t)));
  const D_EDITS = [
    ['a paragraph edited outside the wrappers', (x) => x.replace('EDITMARK-20-2', 'EDITMARK-20-2 typed'), 1],
    ['a heading edited (its id changes; the table of contents is text, it does not)', (x) => x.replace('## Section 7:', '## Section 7 renamed:'), 4],
    ['a heading that exists added (the later ones\' ids count up)', (x) => x.replace('## Section 9:', '### Checklist 30\n\n## Section 9:'), 6],
    ['that duplicate removed again', (x) => x.replace('### Checklist 30\n\n## Section 9:', '## Section 9:'), 6],
    ['typing inside the header', (x) => x.replace('HEADERMARK', 'HEADERMARK typed'), 1],
    ['typing inside the footer', (x) => x.replace('FOOTERMARK', 'FOOTERMARK typed'), 1],
    ['typing on the cover page', (x) => x.replace('COVERMARK', 'COVERMARK typed'), 1],
    ['an entry of the table of contents edited', (x) => x.replace('- [Section 3]', '- [Section three]'), 1],
    ['a block added inside the header', (x) => x.replace('[[/header]]', '\nA second header line.\n[[/header]]'), 2],
    ['the footer directive removed (its content stays, unwrapped)', (x) => x.replace('[[footer]]\n', '').replace('[[/footer]]\n', ''), 3],
    ['a footer directive added around another paragraph', (x) => x.replace(/(\n)([^\n]*EDITMARK-2-1[^\n]*)\n/, '$1[[footer]]\n$2\n[[/footer]]\n'), 4],
    ['the end of the table of contents removed (it now wraps to the end of the document)', (x) => x.replace('[[/toc]]\n', ''), 3],
    ['and put back', (x) => x.replace('\n\n# Runbook\n', '\n[[/toc]]\n\n# Runbook\n'), 3],
    ['a header written on one line (the document goes whole)', (x) => x.replace('# Runbook\n', '# Runbook\n\n[[header]]One line[[/header]]\n'), null],
    ['and removed (block by block again)', (x) => x.replace('[[header]]One line[[/header]]\n', ''), null],
  ];
  const bad = []; const cost = [];
  for (const [name, edit, most] of D_EDITS) {
    const next = edit(t);
    if (next === t) { bad.push(`${name}: the edit changed nothing`); continue; }
    t = next;
    out = r.render(t);
    const expected = whole(t);
    if (out.html !== expected) bad.push(`${name}: ${firstDiff(out.html, expected)}`);
    else if (most !== null && (r.stats.whole || r.stats.sanitized > most)) bad.push(`${name}: ${r.stats.sanitized} blocks sanitised (at most ${most} expected), whole: ${r.stats.whole}`);
    cost.push([name, r.stats.sanitized, r.stats.whole]);
  }
  check(`the directive variant after each of ${D_EDITS.length} edits made one after another (a paragraph, headings and duplicate headings, inside the header / footer / cover / table of contents, a directive removed, added, left open, written on one line): the whole-document render's HTML each time, and a handful of blocks sanitised per edit`, bad.length === 0, bad.join(' || '));
  check('the one-line header made that render a whole-document one; taking it out brought the blocks back', cost[13][2] === true && cost[14][2] === false, JSON.stringify([cost[13], cost[14]]));
  // patched into a container: the shell is kept while its content is patched
  const host = document.createElement('div'); document.body.appendChild(host);
  const a = r.render(fxd.text);
  patchPreviewBlocks(host, a.blocks);
  const filled = host.innerHTML === whole(fxd.text);
  const shells = { header: host.querySelector('.pdf-header'), toc: host.querySelector('.pdf-toc'), cover: host.querySelector('.pdf-centerpage'), footer: host.querySelector('.pdf-footer') };
  const tocItems = Array.from(shells.toc.querySelectorAll('li')).slice(0, 5);
  const edited = fxd.text.replace('HEADERMARK', 'HEADERMARK typed').replace('EDITMARK-20-2', 'EDITMARK-20-2 typed');
  const seen = { removed: 0, added: 0 };
  const mo = new window.MutationObserver((records) => { for (const rec of records) { seen.removed += Array.from(rec.removedNodes).filter((n) => n.nodeType === 1).length; seen.added += Array.from(rec.addedNodes).filter((n) => n.nodeType === 1).length; } });
  mo.observe(host, { childList: true, subtree: true });
  patchPreviewBlocks(host, r.render(edited).blocks);
  for (const rec of mo.takeRecords()) { seen.removed += Array.from(rec.removedNodes).filter((n) => n.nodeType === 1).length; seen.added += Array.from(rec.addedNodes).filter((n) => n.nodeType === 1).length; }
  mo.disconnect();
  check('patched into a container: the wrappers are shells that stay (the same header, cover, footer and table-of-contents elements, its entries the same nodes) while one paragraph inside the header and one outside are replaced - two nodes out, two in', filled && host.innerHTML === whole(edited) && host.querySelector('.pdf-header') === shells.header && host.querySelector('.pdf-toc') === shells.toc && host.querySelector('.pdf-centerpage') === shells.cover && host.querySelector('.pdf-footer') === shells.footer && Array.from(shells.toc.querySelectorAll('li')).slice(0, 5).every((li, i) => li === tocItems[i]) && /HEADERMARK typed/.test(shells.header.textContent) && seen.removed === 2 && seen.added === 2, JSON.stringify({ filled, same: host.innerHTML === whole(edited), seen }));
  const unwrapped = fxd.text.replace('[[header]]\n', '').replace('[[/header]]\n', '');
  patchPreviewBlocks(host, r.render(unwrapped).blocks);
  check('... the directive taken away: its shell goes, its content stands in the document', host.innerHTML === whole(unwrapped) && !host.querySelector('.pdf-header') && host.querySelector('.pdf-toc') === shells.toc);
  host.remove();
}

// ---- only the changed part is lexed again: the same HTML as a fresh renderer's (a whole lex) and as the
// whole-document render, through hundreds of edits of every kind made one after another
{
  const small = previewPerfFixture({ sections: 6 });
  const SNIPPETS = ['x', ' word', '\n', '\n\n', '# H\n', '## Steps\n\n', '- item\n', '1. one\n', '> quote\n', '```\n', '```bash\n# c\n```\n', '~~~\n', '| a | b |\n|---|---|\n| 1 | 2 |\n', '---\n', '===\n', '    code\n', '*', '**', '`', '[l](https://docs.example.com)', '<kbd>k</kbd>', '<!-- c -->\n', '[[pagebreak]]\n', '[[toc]]\n', '[[/toc]]\n', '[[header]]\nH\n[[/header]]\n', '\t', '  \n', '\r\n', '```mermaid\ngraph TD\n A-->B\n```\n', 'Setext\n-----\n', '- [ ] task\n'];
  let seed = 12345;
  const rnd = (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
  const r = createPreviewRenderer();
  let t = small.text;
  r.render(t);
  // ... and the blocks patched into one container all along: its DOM is the document's HTML after every edit
  const host = document.createElement('div'); document.body.appendChild(host);
  patchPreviewBlocks(host, r.render(t).blocks);
  let bad = null; let changed = 0; let wholeLex = 0; let wholeRender = 0; let patched = 0; const N = 600;
  for (let i = 0; i < N && !bad; i++) {
    const at = rnd(t.length + 1);
    const kind = rnd(10);
    let next;
    if (kind < 5) next = t.slice(0, at) + SNIPPETS[rnd(SNIPPETS.length)] + t.slice(at);               // insert
    else if (kind < 8) next = t.slice(0, at) + t.slice(Math.min(t.length, at + 1 + rnd(kind === 7 ? 400 : 12)));   // delete a few characters, or a stretch
    else { const lineStart = t.lastIndexOf('\n', at - 1) + 1; next = t.slice(0, lineStart) + SNIPPETS[rnd(SNIPPETS.length)] + t.slice(lineStart); }   // at a line's start
    if (next === t || !next.trim()) continue;
    t = next;
    const out = r.render(t);
    if (r.stats.whole) wholeRender += 1; else if (r.stats.lexed === 'changed') changed += 1; else wholeLex += 1;
    const expected = whole(t);
    if (out.html !== expected) bad = `edit ${i} (lexed ${r.stats.lexed}, whole ${r.stats.whole}): ${firstDiff(out.html, expected)}`;
    else if (i % 40 === 0) { const fresh = createPreviewRenderer().render(t); if (fresh.html !== out.html) bad = `edit ${i}: differs from a fresh renderer`; }
    if (!bad && out.blocks) {
      patchPreviewBlocks(host, out.blocks);
      patched += 1;
      const dom = host.innerHTML.replace(/ data-mermaid-stale="1"/g, '');
      if (dom !== expected) bad = `edit ${i}: the patched container differs: ${firstDiff(dom, expected)}`;
    }
  }
  host.remove();
  check(`${N} random edits one after another on one renderer (insertions of every kind of block start, fences opened and closed, directives, deletions): the whole-document render's HTML after every one (${changed} lexed only where they changed, ${wholeLex} lexed whole, ${wholeRender} rendered whole) - and the same in a container patched with the blocks each time (${patched} patches)`, bad === null && changed > N / 4 && patched > N / 4, bad || JSON.stringify({ changed, wholeLex, wholeRender }));
  // and on the long fixture: an edit in the middle lexes a window, parses and sanitises one block
  const big = createPreviewRenderer();
  big.render(fx.text);
  const one = big.render(fx.text.replace('EDITMARK-20-2', 'EDITMARK-20-2 typed'));
  check(`the long fixture, one paragraph changed: only the changed part is lexed, and one block is parsed and one sanitised - the headings (${cold.parsed >= 100 ? 'over a hundred' : cold.parsed}) are not parsed again`, big.stats.lexed === 'changed' && big.stats.parsed === 1 && big.stats.sanitized === 1 && one.html === whole(fx.text.replace('EDITMARK-20-2', 'EDITMARK-20-2 typed')), JSON.stringify(big.stats));
  big.render(fx.text.replace('EDITMARK-20-2', 'EDITMARK-20-2 typed').replace('## Section 7:', '## Section 7 again:\n\n## Section 7:'));
  check('... a heading added there: a handful of blocks parsed (the headings whose ids move), not all of them', big.stats.lexed === 'changed' && big.stats.parsed <= 6, JSON.stringify(big.stats));
  const fence = fx.text.replace('EDITMARK-5-1', 'EDITMARK-5-1\n\n```\nopened and never closed');
  const fenced = big.render(fence);
  check('... a code fence opened and never closed (it swallows the text up to the next fence): the window is widened until the lexer is back in step - or given up for a whole lex - and the HTML is the same', fenced.html === whole(fence), JSON.stringify(big.stats));
  const linked = `${fx.text}\n[ref]: https://docs.example.com/ref\n`;
  big.render(linked);
  const linked2 = big.render(linked.replace('EDITMARK-20-2', 'EDITMARK-20-2 typed'));
  check('... a document with a link reference definition is lexed whole every time (a paragraph may depend on a line anywhere)', big.stats.lexed === 'whole' && linked2.html === whole(linked.replace('EDITMARK-20-2', 'EDITMARK-20-2 typed')));
  const noJoin = big.render(fx.text, { html: false });
  check('html: false answers the blocks and a token naming the render, not megabytes of joined HTML: the same token (the same answer) for the same text again, another for another text', Array.isArray(noJoin.blocks) && noJoin.html.length < 60 && big.render(fx.text, { html: false }) === noJoin && big.render(`${fx.text}x`, { html: false }).html !== noJoin.html);
}

// ---- at scale: an update of a long document costs a small fraction of its first render. The fixtures are made
// here, never committed; the 1,000,000-line one only with PREVIEW_HUGE=1 (its first render takes a while in jsdom).
for (const sections of process.env.PREVIEW_HUGE ? [2000, 20000] : [2000]) {
  const long = previewPerfFixture({ sections });
  const lines = long.text.split('\n').length;
  const r = createPreviewRenderer();
  let t0 = performance.now();
  const first = r.render(long.text, { html: false });
  const coldMs = performance.now() - t0;
  const mark = `EDITMARK-${Math.floor(sections / 2)}-2`;
  let text = long.text; const times = []; let ok = true;
  for (let i = 0; i < 5; i++) {
    text = text.replace(mark, `${mark}x`);
    t0 = performance.now();
    const out = r.render(text, { html: false });
    times.push(performance.now() - t0);
    ok = ok && r.stats.lexed === 'changed' && r.stats.parsed === 1 && r.stats.sanitized === 1 && out.blocks.length === first.blocks.length;
  }
  times.sort((a, b) => a - b);
  const warmMs = times[2];
  check(`${lines} lines: a typed character lexes only the changed part and parses one block; the update takes under a tenth of the first render and under 1.5 s (first ${Math.round(coldMs)} ms, update ${Math.round(warmMs)} ms)`, ok && warmMs * 10 < coldMs && warmMs < 1500, JSON.stringify({ coldMs, times, stats: r.stats }));
  if (sections === 2000) {
    const fresh = createPreviewRenderer().render(text);
    check(`${lines} lines: after those edits the blocks are a fresh renderer's, HTML for HTML`, fresh.blocks.length === r.render(text).blocks.length && fresh.html === r.render(text).html);
  }
}

// ---- 3. the work
const typed = work[0];
check(`a warm render with one paragraph changed sanitises one block of ${typed[1]} (the cold render: ${cold.sanitized})`, typed[2] === 1 && cold.sanitized > 300 && cold.blocks === typed[1], JSON.stringify({ cold, typed }));
check('a paragraph added above (every source line below shifts) still sanitises one block: the line is not part of what is cached', work[2][2] === 1, JSON.stringify(work[2]));
check('a repeated heading re-sanitises only the headings whose id changed', work[3][2] >= 1 && work[3][2] <= 6, JSON.stringify(work[3]));
check('a new link reference definition is the one change that touches every block\'s parse (their keys carry the definitions) - and only the blocks whose HTML really changed are sanitised again', work[6][2] <= 5, JSON.stringify(work[6]));
check('raw HTML left open makes that render a whole-document one; closing it brings the blocks back', work[11][3] === true && work[12][3] === false && work[12][1] > 300, JSON.stringify([work[11], work[12]]));
{
  const r = createPreviewRenderer();
  const a = r.render(fx.text).blocks;
  const b = r.render(fx.text.replace('EDITMARK-20-2', 'EDITMARK-20-2 typed')).blocks;
  const changed = b.filter((blk, i) => blk.key !== a[i].key).length;
  const sameObject = b.filter((blk, i) => blk.key === a[i].key && blk.html === a[i].html).length;
  check('unchanged blocks keep their key and HTML (what the patch compares): one block differs', a.length === b.length && changed === 1 && sameObject === a.length - 1, JSON.stringify({ changed, sameObject, n: a.length }));
  const withResolver = r.render(fx.text, { resolveDocLink: resolver });
  check('another [[doc:...]] resolver (the documents\' titles changed) starts the caches again: everything is rendered anew, the same HTML', r.stats.sanitized > 300 && withResolver.html === whole(fx.text, resolver));
  // the blocks go into a container as they are
  const host = document.createElement('div'); document.body.appendChild(host);
  patchPreviewBlocks(host, a);
  const filled = host.innerHTML;
  patchPreviewBlocks(host, b);
  check('the blocks patched into a container give the document\'s HTML, before and after the edit', filled === whole(fx.text) && host.innerHTML === whole(fx.text.replace('EDITMARK-20-2', 'EDITMARK-20-2 typed')), firstDiff(host.innerHTML, whole(fx.text.replace('EDITMARK-20-2', 'EDITMARK-20-2 typed'))));
  host.remove();
}

// ---- 4. rawHtmlIsSelfContained
const SELF = ['', '<!-- c -->', 'a <!-- one --> b <!-- two\n\nlines -->', '<textarea data-textarea-id="n" placeholder="a &gt; b" rows="4" style="x"></textarea>', '<span>x</span>', '<kbd>a</kbd>+<kbd>b</kbd>', '<br>', '<img src="a.png" alt="a > b">', '<div class="a"><p>x</p></div>', '<input type="text" value="1 > 0">', '<a href="#" title=\'q "x"\'>t</a>', '<hr/>', '<details><summary>s</summary>t</details>'];
const NOT_SELF = ['<b>open', 'x</div>', '<div><span></div></span>', '<!-- open', '<!--> x -->', 'a <!-- c --> <b>', '<script>x</script>', '<style>p{}</style>', '<textarea>t</textarea>', '<table><tr><td>a</td></tr></table>', 'a < b', '<svg><path/></svg>', '<p>one<p>two', '<?x ?>', '<div', '<select><option>a</option></select>'];
check('rawHtmlIsSelfContained: closed tags, voids and self-closed ones, complete comments and the directive\'s empty textarea are', SELF.every((h) => rawHtmlIsSelfContained(h)), JSON.stringify(SELF.filter((h) => !rawHtmlIsSelfContained(h))));
check('rawHtmlIsSelfContained: an open or crossed tag, a stray closer, a comment left open, raw-text and table elements, a bare "<" are not', NOT_SELF.every((h) => !rawHtmlIsSelfContained(h)), JSON.stringify(NOT_SELF.filter((h) => rawHtmlIsSelfContained(h))));

// ---- 5. the continuous line <-> offset mapping, on stubbed geometry
{
  // blocks starting at lines 1, 5, 10 (a long block: 100 lines, 2000 px) and 110; the container 500 px tall
  const host = document.createElement('div');
  const spec = [[1, 0], [5, 100], [10, 300], [110, 2300]];
  const state = { scrollTop: 0, clientHeight: 500 };
  Object.defineProperty(host, 'scrollTop', { get: () => state.scrollTop, set: (v) => { state.scrollTop = v; } });
  Object.defineProperty(host, 'scrollHeight', { get: () => 2600 });
  Object.defineProperty(host, 'clientHeight', { get: () => state.clientHeight });
  host.getBoundingClientRect = () => ({ top: 50, bottom: 550, left: 0, right: 400 });
  for (const [line, top] of spec) { const el = document.createElement('p'); el.setAttribute('data-source-line', String(line)); el.getBoundingClientRect = () => ({ top: 50 + top - state.scrollTop, bottom: 50 + top - state.scrollTop + 20 }); host.appendChild(el); }
  const at = (line, total = null) => Math.round(previewOffsetForLine(host, line, total) * 100) / 100;
  check('a block\'s first line maps to the block\'s start (the fixed points)', at(5) === 100 && at(10) === 300 && at(110) === 2100 /* the end: scrollHeight - clientHeight */ && at(1) === 0 && at(0) === 0);
  check('inside a block the offset is linear in the line: a quarter, a half, three quarters of the long block', at(35) === 800 && at(60) === 1300 && at(85) === 1800, JSON.stringify([at(35), at(60), at(85)]));
  check('a fraction of a line moves it by that fraction (continuous: no steps)', at(60.5) === 1310 && at(60.25) === 1305 && at(7.5) === 200, JSON.stringify([at(60.5), at(60.25), at(7.5)]));
  const steps = []; for (let l = 10; l <= 100; l += 0.5) steps.push(at(l));
  const deltas = steps.slice(1).map((v, i) => v - steps[i]);
  check('scrolling steadily through the long block moves the preview by the same amount each time, never zero', deltas.every((d) => Math.abs(d - 10) < 0.01), JSON.stringify(deltas.slice(0, 6)));
  check('the result is the same wherever the preview is scrolled to when asked', (() => { state.scrollTop = 900; const a = at(60); state.scrollTop = 0; return a === 1300; })());
  check('the last block: its start without the document\'s length; with it, linear to the end', at(120) === 2100 && Math.round(previewOffsetForLine(host, 111, 120)) <= 2100 && (() => { state.clientHeight = 100; const v = previewOffsetForLine(host, 115, 119); state.clientHeight = 500; return Math.abs(v - 2450) < 0.01; })());
  const lineAt = (offset, total = null) => Math.round(previewLineAtOffset(host, offset, total) * 100) / 100;
  check('the inverse: an offset maps back to its line with the fraction', lineAt(0) === 1 && lineAt(100) === 5 && lineAt(300) === 10 && lineAt(1300) === 60 && lineAt(1310) === 60.5 && lineAt(50) === 3, JSON.stringify([lineAt(0), lineAt(100), lineAt(300), lineAt(1300), lineAt(1310), lineAt(50)]));
  check('... round trips inside the long block', [12, 33.3, 60, 99.9].every((l) => Math.abs(previewLineAtOffset(host, previewOffsetForLine(host, l)) - l) < 0.01));
  check('no blocks: the top, and no line', previewOffsetForLine(document.createElement('div'), 40) === 0 && previewLineAtOffset(document.createElement('div')) === null);
}

process.exit(summary());
