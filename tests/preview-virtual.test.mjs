#!/usr/bin/env node
/**
 * The virtual preview (src/utils/previewVirtual.js) and the renderer's lazy blocks
 * (src/utils/interactiveMarkdown.js createPreviewRenderer, `lazyFrom`), in jsdom:
 *
 *   1. a long document's blocks are lazy: rendering it sanitises nothing and parses only the heading blocks
 *      (their ids); a block read gives the HTML the whole-document render has for it, character for character;
 *   2. the preview holds pages: all but the filled ones are empty and carry their first block's source line;
 *      filled - every one of them - they hold the whole-document render's HTML;
 *   3. through hundreds of random edits made one after another, with some pages filled and others not, the
 *      pages filled again hold the whole-document render's HTML of the text as it then is; pages are split when
 *      they grow and go when they are emptied;
 *   4. a heading's line by its id (the table of contents' links in a preview that does not hold the heading);
 *   5. at scale (generated here, never committed): 91,000 lines always; 909,000 with PREVIEW_HUGE=1;
 *   6. copying (src/utils/previewCopy.js): everything selected, or a selection from one filled page to another
 *      through pages that hold nothing, copies the whole stretch - HTML and text; a selection inside filled
 *      pages is left to the browser; the text of a tree as a copy writes it; the Find bar's line arithmetic.
 *
 * The timings and the geometry (what is filled around the view, the scroll offset kept, the scroll sync) need a
 * real engine: tests/preview-virtual-live.test.mjs.
 *
 * Run: node tests/preview-virtual.test.mjs
 * Preconditions: npm install; npm install --no-save jsdom fake-indexeddb
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setupDocumentsEnv, makeChecker } from './helpers/jsdom-documents-env.mjs';
import { previewPerfFixture } from './helpers/preview-perf-fixture.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const { check, summary } = makeChecker();
const { mod, window } = await setupDocumentsEnv('preview-virtual', { entry: path.join(here, 'helpers', 'preview-virtual-entry.mjs') });
const { processInteractiveMarkdown, createPreviewRenderer, updateVirtualPreview, fillVirtualLine, fillAllVirtualPages, virtualPreviewStats, dropVirtualPreview, isVirtualPreview, PAGE_BLOCKS, VIRTUAL_MIN_BLOCKS } = mod;
const { plainTextOf, virtualSelectionParts, buildCopy, buildCopySliced, copyVirtualSelection, selectWholePreview, lineOfOffset, offsetOfLine } = mod;
const { document } = window;

const whole = (text) => processInteractiveMarkdown(text, { sourceLines: true });
const firstDiff = (a, b) => { let i = 0; while (i < a.length && i < b.length && a[i] === b[i]) i++; return `at ${i}: ${JSON.stringify(a.slice(Math.max(0, i - 30), i + 40))} vs ${JSON.stringify(b.slice(Math.max(0, i - 30), i + 40))}`; };
// the HTML of a list of blocks, wrappers included (a lazy render does not join it)
const htmlOf = (blocks) => blocks.map((b) => (b.children ? `<div class="${b.wrap.className}" ${b.wrap.attr}="">${htmlOf(b.children)}</div>` : b.html)).join('');
const domOf = (host) => Array.from(host.children).map((page) => page.innerHTML).join('').replace(/ data-mermaid-stale="1"/g, '');
const host = () => { const el = document.createElement('div'); el.className = 'markdown-preview'; document.body.appendChild(el); return el; };

// ---- 1. lazy blocks
const fx = previewPerfFixture({ sections: 40 });
const fxd = previewPerfFixture({ sections: 40, directives: true });
{
  const r = createPreviewRenderer();
  const eager = r.render(fx.text, { html: false, lazyFrom: 100000 });
  check('below lazyFrom blocks the render is what it was: every block has its HTML, the result is not lazy', eager.lazy === false && typeof Object.getOwnPropertyDescriptor(eager.blocks[0], 'html').value === 'string');
  const r2 = createPreviewRenderer();
  const out = r2.render(fx.text, { html: false, lazyFrom: 100 });
  const headings = (fx.text.match(/^#{1,6} /gm) || []).length;
  check(`a long document's blocks are lazy: rendering ${out.blocks.length} blocks sanitises none and parses only the heading blocks (${r2.stats.parsed} parsed, ${headings} heading lines)`, out.lazy === true && r2.stats.sanitized === 0 && r2.stats.parsed > 0 && r2.stats.parsed <= headings, JSON.stringify(r2.stats));
  const one = out.blocks[200].html;
  check('reading one block makes that block only', r2.stats.sanitized <= 1 && typeof one === 'string' && one.includes('data-source-line="'));
  const joined = htmlOf(out.blocks);
  check('every block read: the whole-document render, character for character', joined === whole(fx.text), firstDiff(joined, whole(fx.text)));
  const r3 = createPreviewRenderer();
  const outd = r3.render(fxd.text, { html: false, lazyFrom: 100 });
  check('... and with [[toc]], [[header]], [[footer]] and [[centerpage]] in it (wrappers hold lazy blocks)', outd.lazy === true && outd.blocks.some((b) => b.children) && htmlOf(outd.blocks) === whole(fxd.text), firstDiff(htmlOf(outd.blocks), whole(fxd.text)));
  const edited = fx.text.replace('EDITMARK-20-2', 'EDITMARK-20-2 typed');
  const next = r2.render(edited, { html: false, lazyFrom: 100 });
  let sameObjects = 0;
  for (let i = 0; i < next.blocks.length; i++) if (next.blocks[i] === out.blocks[i]) sameObjects += 1;
  check('an update keeps the block objects of what did not change (all but the changed block and the one before it, lexed again with it)', next.blocks.length === out.blocks.length && sameObjects >= out.blocks.length - 3 && sameObjects < out.blocks.length && r2.stats.lexed === 'changed', JSON.stringify({ sameObjects, n: out.blocks.length }));
  check('headingLine: the source line of a heading by its id, null for an id that is not there', (() => { const m = /<h2 id="([^"]+)" data-source-line="(\d+)"/.exec(whole(fx.text).split('<h2').slice(5, 6).map((x) => `<h2${x}`)[0] || '') || /<h2 data-source-line="(\d+)" id="([^"]+)"/.exec(whole(fx.text)); if (!m) return false; const id = /id="([^"]+)"/.exec(m[0])[1]; const line = Number(/data-source-line="(\d+)"/.exec(m[0])[1]); return r2.headingLine(id) === line + 0 && r2.headingLine('no-such-heading-anywhere') === null; })());
}

// ---- 2. pages
{
  const r = createPreviewRenderer();
  const out = r.render(fx.text, { html: false, lazyFrom: 100 });
  const el = host();
  updateVirtualPreview(el, out.blocks, { lines: fx.lines });
  const stats = virtualPreviewStats(el);
  const pending = Array.from(el.children).filter((p) => p.classList.contains('md-page-pending'));
  check(`a virtual preview: ${stats.pages} pages of about ${PAGE_BLOCKS} blocks for ${stats.blocks} blocks, each a div.md-chunk.md-page`, isVirtualPreview(el) && stats.pages === Math.ceil(out.blocks.length / PAGE_BLOCKS) && Array.from(el.children).every((p) => p.classList.contains('md-chunk') && p.classList.contains('md-page')) && el.classList.contains('md-virtual'), JSON.stringify(stats));
  check('a pending page is empty, has a height, and carries the source line of its first block; its lines ascend', pending.length >= stats.pages - 1 && pending.every((p) => !p.firstChild && parseFloat(p.style.height) > 0 && Number(p.getAttribute('data-source-line')) >= 1) && pending.every((p, i) => i === 0 || Number(p.getAttribute('data-source-line')) > Number(pending[i - 1].getAttribute('data-source-line'))));
  const target = pending[2];
  const line = Number(target.getAttribute('data-source-line'));
  const filled = fillVirtualLine(el, line + 3);
  check('fillVirtualLine fills the page holding the line: its blocks are in the DOM, the first with the page\'s line; the page no longer says it is pending', filled === target && !target.classList.contains('md-page-pending') && !target.hasAttribute('data-source-line') && target.style.height === '' && target.querySelector('[data-source-line]').getAttribute('data-source-line') === String(line));
  fillAllVirtualPages(el);
  check('every page filled: the whole-document render\'s HTML, character for character', domOf(el) === whole(fx.text), firstDiff(domOf(el), whole(fx.text)));
  const kept = el.children[3].firstElementChild;
  const edited = fx.text.replace('EDITMARK-20-2', 'EDITMARK-20-2 typed').replace('EDITMARK-3-1', 'EDITMARK-3-1\n\nA new paragraph.\n\nAnd another.');
  updateVirtualPreview(el, r.render(edited, { html: false, lazyFrom: 100 }).blocks, { lines: edited.split('\n').length });
  fillAllVirtualPages(el);   // (the stretch between the two edits was split into pages again: the new ones are pending)
  check('an update with two edits far apart: the pages hold the new text\'s HTML, a block that did not change is the same node', domOf(el) === whole(edited) && kept.isConnected && el.contains(kept), firstDiff(domOf(el), whole(edited)));
  dropVirtualPreview(el);
  check('dropVirtualPreview: the container is empty and no longer virtual', !el.firstChild && !isVirtualPreview(el) && !el.classList.contains('md-virtual'));
  el.remove();
}

// ---- 3. random edits, pages filled and not
{
  const small = previewPerfFixture({ sections: 12 });
  const SNIPPETS = ['x', ' word', '\n', '\n\n', '# H\n', '## Steps\n\n', '- item\n', '1. one\n', '> quote\n', '```\n', '```bash\n# c\n```\n', '~~~\n', '| a | b |\n|---|---|\n| 1 | 2 |\n', '---\n', '===\n', '    code\n', '*', '**', '`', '[l](https://docs.example.com)', '<kbd>k</kbd>', '<!-- c -->\n', '[[pagebreak]]\n', '[[toc]]\n', '[[/toc]]\n', '[[header]]\nH\n[[/header]]\n', '\t', '  \n', '```mermaid\ngraph TD\n A-->B\n```\n', 'Setext\n-----\n', '- [ ] task\n', 'A paragraph.\n\nAnother.\n\nA third.\n\n'];
  let seed = 4242;
  const rnd = (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
  const r = createPreviewRenderer();
  const el = host();
  let t = small.text;
  let bad = null; let virtual = 0; let dropped = 0; let compared = 0; let maxPage = 0; let kept = 0; const N = 400;
  for (let i = 0; i < N && !bad; i++) {
    const at = rnd(t.length + 1);
    const kind = rnd(12);
    let next;
    if (kind < 5) next = t.slice(0, at) + SNIPPETS[rnd(SNIPPETS.length)] + t.slice(at);
    else if (kind < 8) next = t.slice(0, at) + t.slice(Math.min(t.length, at + 1 + rnd(kind === 7 ? 600 : 12)));
    else if (kind < 10) { const lineStart = t.lastIndexOf('\n', at - 1) + 1; next = t.slice(0, lineStart) + SNIPPETS[rnd(SNIPPETS.length)] + t.slice(lineStart); }
    else if (kind === 10) next = t.slice(0, at) + 'Para.\n\n'.repeat(150 + rnd(200)) + t.slice(at);   // a page grows past its size
    else next = t.slice(0, at) + t.slice(Math.min(t.length, at + 2000 + rnd(6000)));                  // pages emptied
    if (next === t || next.trim().length < 2000) continue;
    t = next;
    const out = r.render(t, { html: false, lazyFrom: 50 });
    if (!out.blocks || !out.lazy) { if (isVirtualPreview(el)) dropVirtualPreview(el); dropped += 1; continue; }
    updateVirtualPreview(el, out.blocks, { lines: t.split('\n').length });
    virtual += 1;
    if (!r.stats.walked) kept += 1;
    for (const page of el.children) maxPage = Math.max(maxPage, page.children.length);
    // some pages filled, by a line somewhere in the document
    if (i % 3 !== 0) { fillVirtualLine(el, 1 + rnd(t.split('\n').length)); continue; }
    fillAllVirtualPages(el);
    compared += 1;
    const expected = whole(t);
    const dom = domOf(el);
    if (dom !== expected) bad = `edit ${i}: ${firstDiff(dom, expected)}`;
    // ... and most of them emptied again, as the scroll would: a fresh container holds what this one would
    if (!bad && i % 9 === 0) { dropVirtualPreview(el); }
  }
  const stats = virtualPreviewStats(el);
  check(`${N} random edits one after another (blocks of every kind, hundreds of paragraphs at once, stretches deleted) into one virtual preview with some pages filled and others not: every page filled, it holds the whole-document render's HTML (${compared} comparisons over ${virtual} updates, ${kept} of them keeping the blocks outside the change without walking the document; ${dropped} texts rendered whole)`, bad === null && compared > 40 && kept > virtual / 4, bad || JSON.stringify({ kept, virtual }));
  check(`... and its pages stay pages: none grew beyond ${2 * PAGE_BLOCKS} blocks (largest: ${maxPage})`, maxPage <= 2 * PAGE_BLOCKS + 4 && (!stats || stats.pages >= 1), JSON.stringify({ maxPage, stats }));
  el.remove();
}

// ---- an update keeps the blocks outside the changed stretch (no walk of the document), or declines
{
  const r = createPreviewRenderer();
  const opts = { html: false, lazyFrom: 100 };
  let t = fx.text;
  const first = r.render(t, opts);
  const same = (text, label) => { const out = r.render(text, opts); const html = htmlOf(out.blocks); return html === whole(text) ? true : `${label}: ${firstDiff(html, whole(text))}`; };
  check('the first render walks the document', r.stats.walked === true && first.lazy);
  t = t.replace('EDITMARK-20-2', 'EDITMARK-20-2 typed');
  let ok = same(t, 'typed');
  check('a character typed in a paragraph: the blocks outside the change are kept - no walk - and the HTML is the whole-document render', ok === true && r.stats.walked === false && r.stats.lexed === 'changed', String(ok));
  const linesBefore = r.render(t, opts).blocks.map((b) => b.line);
  t = t.replace('EDITMARK-20-2 typed', 'EDITMARK-20-2 typed\n\nA new paragraph.\n\nAnd one more.');
  ok = same(t, 'paragraphs added');
  const linesAfter = r.render(t, opts).blocks.map((b) => b.line);
  check('paragraphs added: no walk; two blocks more, and every block after them four lines further down', ok === true && r.stats.walked === false && linesAfter.length === linesBefore.length + 2 && linesAfter[linesAfter.length - 1] === linesBefore[linesBefore.length - 1] + 4, String(ok));
  t = t.replace('\n\nA new paragraph.\n\nAnd one more.', '');
  ok = same(t, 'paragraphs removed');
  check('... and removed again: no walk, the lines back where they were', ok === true && r.stats.walked === false && r.render(t, opts).blocks[r.render(t, opts).blocks.length - 1].line === linesBefore[linesBefore.length - 1], String(ok));
  // next to a heading: the stretch lexed again holds the heading, unchanged - its id is kept
  const under = /\n## Section 12: [^\n]*\n\n/.exec(t);
  t = t.slice(0, under.index + under[0].length) + 'Typed right under the heading. ' + t.slice(under.index + under[0].length);
  ok = same(t, 'under a heading');
  check('typing right under a heading (the heading is in the stretch lexed again, unchanged): no walk, its id stands', ok === true && r.stats.walked === false, String(ok));
  // in a heading: the ids after it may change - the document is walked
  t = t.replace('## Section 12: ', '## Section 12 renamed: ');
  ok = same(t, 'heading renamed');
  check('typing IN a heading: declined - the document is walked (the ids after it may change), the HTML is right', ok === true && r.stats.walked === true, String(ok));
  t = t.replace('EDITMARK-30-1', 'EDITMARK-30-1\n\n## Checklist 3\n\ntext');
  ok = same(t, 'heading added');
  check('a heading added that others share their name with (their ids move on): walked, the HTML is right', ok === true && r.stats.walked === true, String(ok));
  t = t.replace('EDITMARK-31-1', 'EDITMARK-31-1 again');
  ok = same(t, 'after the walk');
  check('... and the next character typed is kept again', ok === true && r.stats.walked === false, String(ok));
  // the document's first block, and its last
  t = `X${t}`;
  ok = same(t, 'first block');
  check('a change in the document\'s first block: walked (what a document starts with has its own rules)', ok === true && r.stats.walked === true, String(ok));
  t = `${t}\n\nThe very end.`;
  ok = same(t, 'appended');
  check('text appended at the end: no walk', ok === true && r.stats.walked === false, String(ok));
  t = t.replace('EDITMARK-5-1', 'EDITMARK-5-1 <span>');
  const open = r.render(t, opts);
  check('raw HTML left open in the change: the whole-document render, as from a walk', open.blocks === null && r.stats.whole === true && open.html === whole(t));
  t = t.replace('EDITMARK-5-1 <span>', 'EDITMARK-5-1 <span>x</span>');
  ok = same(t, 'closed again');
  check('... closed again: block by block again', ok === true, String(ok));
  t = t.replace('EDITMARK-6-1', 'EDITMARK-6-1\n\n[[toc]]\n- a\n[[/toc]]\n');
  ok = same(t, 'wrapper added');
  t = t.replace('EDITMARK-7-1', 'EDITMARK-7-1 x');
  const ok2 = same(t, 'with a wrapper');
  check('a wrapper in the document: every update walks it (the wrappers are grouped over the whole list), the HTML is right', ok === true && ok2 === true && r.stats.walked === true, `${ok} ${ok2}`);
}

// ---- a preview taller than a browser lays out: the pending pages' heights are scaled
{
  const { MAX_SCROLL_PX } = mod;
  // blocks 400 source lines apart: 20,000 of them are 8,000,000 lines - at a guessed 24 px a line, 192 million pixels
  const far = Array.from({ length: 20000 }, (_, i) => ({ key: `k${i}`, line: 1 + i * 400, html: `<p data-source-line="${1 + i * 400}">block ${i}</p>` }));
  const el = host();
  updateVirtualPreview(el, far, { lines: 8000000 });
  const pagesNow = Array.from(el.children);
  const pending = pagesNow.filter((p) => p.classList.contains('md-page-pending'));
  const total = pending.reduce((n, p) => n + parseFloat(p.style.height), 0);
  const stats = virtualPreviewStats(el);
  check(`8,000,000 lines (192 million pixels at the height a line is guessed to have): the pending pages are shown scaled (by ${Math.round(stats.scale * 1000) / 1000}) and the preview's ${pagesNow.length} pages add up to ${Math.round(total / 1e6 * 10) / 10} million pixels - under the ${MAX_SCROLL_PX / 1e6} million a browser is given at most`, stats.scale < 0.1 && stats.scale > 0 && total <= MAX_SCROLL_PX * 1.01 && total > MAX_SCROLL_PX * 0.9 && pending.length >= pagesNow.length - 1, JSON.stringify({ stats, total }));
  const heights = pending.slice(0, 50).map((p) => parseFloat(p.style.height));
  check('... every pending page by the same factor (pages of the same number of lines are the same height), each still with its source line', heights.every((h) => h === heights[0] && h >= 2) && pending.every((p, i) => i === 0 || Number(p.getAttribute('data-source-line')) > Number(pending[i - 1].getAttribute('data-source-line'))));
  const target = fillVirtualLine(el, 4000000);
  check('... and a place far inside it is still found by its line: the page holding line 4,000,000 is filled with the blocks around it', !!target && !target.classList.contains('md-page-pending') && /block 99\d\d|block 100\d\d/.test(target.textContent), target ? target.textContent.slice(0, 40) : '');
  dropVirtualPreview(el);
  // an ordinary long preview is not scaled at all
  const near = Array.from({ length: 5000 }, (_, i) => ({ key: `n${i}`, line: 1 + i * 4, html: `<p data-source-line="${1 + i * 4}">block ${i}</p>` }));
  updateVirtualPreview(el, near, { lines: 20000 });
  const plain = Array.from(el.children).filter((p) => p.classList.contains('md-page-pending')).map((p) => parseFloat(p.style.height));
  check('a 20,000-line preview is not scaled: its pending pages are as tall as their lines are guessed to be (100 blocks of 4 lines at 24 px: 9600 px)', virtualPreviewStats(el).scale === 1 && plain.slice(0, 20).every((h) => h === 9600), JSON.stringify(plain.slice(0, 3)));
  dropVirtualPreview(el);
  el.remove();
}

// ---- 6. copying
{
  const t = document.createElement('div');
  t.innerHTML = '<h2>Title</h2><p>One <strong>bold</strong>\n   word.</p><p>Two<br>lines</p><ul><li>a</li><li>b <code>c</code></li></ul><pre><code>x  y\n  z\n</code></pre><table><tbody><tr><th>h1</th><th>h2</th></tr><tr><td>1</td><td>2</td></tr></tbody></table><script>no()</script>';
  const text = plainTextOf(t);
  check('plainTextOf: a block on its own line, a blank line around a paragraph, <br> a break, list items on lines, <pre> as written, cells apart by a tab, no script', text === 'Title\n\nOne bold word.\n\nTwo\nlines\n\na\nb c\nx  y\n  z\n\nh1\th2\n1\t2', JSON.stringify(text));
  check('lineOfOffset / offsetOfLine: a character\'s line and a line\'s first character, each the other\'s inverse', lineOfOffset('ab\ncd\n\nef', 0) === 1 && lineOfOffset('ab\ncd\n\nef', 3) === 2 && lineOfOffset('ab\ncd\n\nef', 7) === 4 && offsetOfLine('ab\ncd\n\nef', 1) === 0 && offsetOfLine('ab\ncd\n\nef', 2) === 3 && offsetOfLine('ab\ncd\n\nef', 4) === 7 && offsetOfLine('ab', 9) === 2);

  const r = createPreviewRenderer();
  const out = r.render(fx.text, { html: false, lazyFrom: 100 });
  const el = host();
  updateVirtualPreview(el, out.blocks, { lines: fx.lines });
  const expected = whole(fx.text);
  // everything selected (Cmd/Ctrl+A): the whole document, though one page of six holds its blocks
  selectWholePreview(el);
  const allParts = virtualSelectionParts(el, document.getSelection().getRangeAt(0));
  const all = buildCopy(document, allParts);
  const wholeText = (() => { const d = document.createElement('div'); d.innerHTML = expected; return d.textContent.replace(/\s+/g, ''); })();
  check(`everything selected in a preview with ${virtualPreviewStats(el).filled} of ${virtualPreviewStats(el).pages} pages filled: the copy's HTML is the whole-document render, its text has every word of it`, all.html === expected && all.text.replace(/\s+/g, '') === wholeText, firstDiff(all.html, expected));
  check('... its text keeps the blocks apart: a heading, a blank line, the paragraph under it', /Section 20: [^\n]+\n\n\S/.test(all.text) && all.text.includes('ENDMARK'));
  const sliced = await buildCopySliced(document, virtualSelectionParts(el, document.getSelection().getRangeAt(0)), { sliceMs: 0 });
  check('built in slices (a long copy): the same HTML and text', sliced.html === all.html && sliced.text === all.text);
  // the copy event: the clipboard gets both
  const set = {};
  let prevented = 0;
  const taken = copyVirtualSelection(el, { clipboardData: { setData: (type, value) => { set[type] = value; } }, preventDefault: () => { prevented += 1; } });
  check('the copy event with everything selected is taken: text/html and text/plain are set in the event', !!taken && prevented === 1 && set['text/html'] === expected && set['text/plain'] === all.text && (await taken.done) === true);
  // beyond the limit: built in slices and written through the Clipboard API
  let written = null;
  const big = copyVirtualSelection(el, { clipboardData: { setData: () => { written = 'sync'; } }, preventDefault: () => {} }, { syncBlocks: 10, nav: { clipboard: { writeText: async (value) => { written = value; } } } });
  check('more blocks than the limit: nothing is rendered in the event; the copy is built in slices and written through the Clipboard API', !!big && big.blocks > 10 && written === null && (await big.done) === true && written === all.text);

  // a selection from the first page to the fifth, the pages between holding nothing
  const first = el.children[0];
  const fifth = el.children[4];
  fillVirtualLine(el, 1);
  fillVirtualLine(el, Number(fifth.getAttribute('data-source-line')) + 1);
  const startNode = Array.from(first.querySelectorAll('p')).find((p) => p.textContent.includes('EDITMARK-2-1')).firstChild;
  const endNode = Array.from(fifth.querySelectorAll('p')).find((p) => /EDITMARK-\d+-\d/.test(p.textContent)).firstChild;
  const range = document.createRange();
  range.setStart(startNode, 3);
  range.setEnd(endNode, 10);
  const selection = document.getSelection();
  selection.removeAllRanges();
  selection.addRange(range);
  const parts = virtualSelectionParts(el, range);
  const partial = buildCopy(document, parts);
  const endSection = Number(/EDITMARK-(\d+)-/.exec(endNode.data)[1]);
  const between = []; for (let s2 = 4; s2 < endSection - 1; s2 += 3) between.push(`EDITMARK-${s2}-2`);
  check(`a selection from the first page into the fifth, three pages between not filled: ${parts.length} parts - the nodes selected in its two end pages, the blocks of the pages between; the copy has what lies between (sections 4 to ${endSection - 1})`, parts.length === 5 && !!parts[0].fragment && !!parts[4].fragment && parts.slice(1, 4).every((p) => Array.isArray(p.blocks)) && between.length > 3 && between.every((m) => partial.text.includes(m) && partial.html.includes(m)), JSON.stringify({ n: parts.length, missing: between.filter((m) => !partial.text.includes(m)) }));
  check('... starting and ending where the selection does, with nothing before or after it', partial.text.startsWith(startNode.data.slice(3, 20)) && partial.text.endsWith(endNode.data.slice(0, 10)) && !partial.text.includes('EDITMARK-1-1') && !partial.text.includes('ENDMARK'), JSON.stringify([partial.text.slice(0, 40), partial.text.slice(-40)]));
  // inside filled pages only: the browser's own copy
  const inside = document.createRange();
  inside.setStart(startNode, 0);
  inside.setEnd(startNode, 12);
  selection.removeAllRanges();
  selection.addRange(inside);
  check('a selection inside a filled page is left to the browser (no parts; the copy event is not taken)', virtualSelectionParts(el, inside) === null && copyVirtualSelection(el, { clipboardData: { setData: () => {} }, preventDefault: () => { throw new Error('taken'); } }) === null);
  const plain = document.createElement('div');
  document.body.appendChild(plain);
  plain.innerHTML = '<p>not virtual</p>';
  selection.selectAllChildren(plain);
  check('... and a preview that is not virtual: never taken', copyVirtualSelection(plain, { clipboardData: { setData: () => {} }, preventDefault: () => { throw new Error('taken'); } }) === null);
  selection.removeAllRanges();
  plain.remove();
  el.remove();
}

// ---- 5. at scale
for (const sections of process.env.PREVIEW_HUGE ? [2000, 20000] : [2000]) {
  const long = previewPerfFixture({ sections });
  const r = createPreviewRenderer();
  let t0 = performance.now();
  const out = r.render(long.text, { html: false, lazyFrom: VIRTUAL_MIN_BLOCKS });
  const renderMs = performance.now() - t0;
  const el = host();
  t0 = performance.now();
  updateVirtualPreview(el, out.blocks, { lines: long.lines });
  const buildMs = performance.now() - t0;
  const stats = virtualPreviewStats(el);
  const elements = el.getElementsByTagName('*').length;
  check(`${long.lines} lines, ${out.blocks.length} blocks: lazy, nothing sanitised to open it (render ${Math.round(renderMs)} ms, pages ${Math.round(buildMs)} ms); the preview holds ${stats.pages} pages and ${elements} elements, not the document's`, out.lazy && r.stats.sanitized <= PAGE_BLOCKS * 2 && stats.pages === Math.ceil(out.blocks.length / PAGE_BLOCKS) && elements < stats.pages + 3000, JSON.stringify({ stats, elements, sanitized: r.stats.sanitized }));
  const mark = `EDITMARK-${Math.floor(sections / 2)}-2`;
  let text = long.text; const times = []; let ok = true;
  for (let i = 0; i < 5; i++) {
    text = text.replace(mark, `${mark}x`);
    t0 = performance.now();
    const next = r.render(text, { html: false, lazyFrom: VIRTUAL_MIN_BLOCKS });
    updateVirtualPreview(el, next.blocks, { lines: long.lines });
    times.push(performance.now() - t0);
    ok = ok && next.lazy && r.stats.lexed === 'changed' && r.stats.walked === false;
  }
  times.sort((a, b) => a - b);
  check(`${long.lines} lines: a typed character updates the preview (render and pages) in ${Math.round(times[2])} ms - under a twentieth of opening it and under 1.5 s`, ok && times[2] * 20 < renderMs + buildMs && times[2] < 1500, JSON.stringify({ times, renderMs, buildMs }));
  if (sections === 2000) {
    const line = Math.floor(long.lines / 2);
    const page = fillVirtualLine(el, line);
    const expected = whole(text);
    check(`${long.lines} lines: the page in the middle, filled, is that stretch of the whole-document render, character for character`, !!page && page.innerHTML.length > 100 && expected.includes(page.innerHTML));
  }
  el.remove();
}

process.exit(summary());
