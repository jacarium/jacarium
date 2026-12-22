#!/usr/bin/env node
/**
 * A document pasted in as a web page - <!DOCTYPE html>, <html>, <body> at its top, </body></html> at its end -
 * is rendered block by block like any other (src/utils/interactiveMarkdown.js DOCUMENT_TAGS): these tags used to
 * put the whole document on the whole-document render, on every update - a 2,000,000-line one stalled the
 * editor. In jsdom:
 *
 *   1. the document that did it (tests/helpers/huge-html-fixture.mjs: the same raw HTML unit repeated inside
 *      <html><body> ... </body>, then a plain line) is rendered block by block - lazily, a block parsed and
 *      sanitised only when read - and an edit in it lexes only what changed and walks nothing;
 *   2. what it renders is the whole-document render's HTML, character for character, wherever such a tag
 *      stands: at the document's start (where it is the page's own - white space before the body's first
 *      element is dropped), after other text (where the parser ignores it inside the body), on a line of its
 *      own or sharing its block, with attributes, in capitals, a lone end tag, a doctype anywhere, inside a
 *      paragraph, and as text in code; with the worker's block index; rendered for an export (no source lines);
 *      and through hundreds of random edits that put such tags in and take them out;
 *   3. what still is rendered whole stays so, and right: <head> with content, raw HTML really left open;
 *   4. at scale (generated here): 100,000 lines always, 2,000,000 with PREVIEW_HUGE=1 - an update is a few
 *      milliseconds where the whole-document render it replaced took seconds.
 *
 * Run: node tests/preview-html-document.test.mjs
 * Preconditions: npm install; npm install --no-save jsdom fake-indexeddb
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setupDocumentsEnv, makeChecker } from './helpers/jsdom-documents-env.mjs';
import { hugeHtmlFixture } from './helpers/huge-html-fixture.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const { check, summary } = makeChecker();
const { mod, window } = await setupDocumentsEnv('preview-html-document', { entry: path.join(here, 'helpers', 'preview-html-document-entry.mjs') });
const { processInteractiveMarkdown, createPreviewRenderer, rawHtmlIsSelfContained, buildBlockIndex, verifyBlockIndex, setBlockIndexSource, renderDocumentInSlices } = mod;
const { document } = window;

const whole = (text) => processInteractiveMarkdown(text, { sourceLines: true });
const firstDiff = (a, b) => { let i = 0; while (i < a.length && i < b.length && a[i] === b[i]) i++; return `at ${i}: ${JSON.stringify(a.slice(Math.max(0, i - 40), i + 50))} vs ${JSON.stringify(b.slice(Math.max(0, i - 40), i + 50))}`; };
const htmlOf = (blocks) => blocks.map((b) => (b.children ? `<div class="${b.wrap.className}" ${b.wrap.attr}="">${htmlOf(b.children)}</div>` : b.html)).join('');
const LAZY = { html: false, lazyFrom: 1 };
// the three ways a document is rendered block by block: every block at once, lazily, and for an export
const renderedAll = (text) => { const out = createPreviewRenderer().render(text); return out.blocks ? out.html : null; };
const renderedLazy = (text) => { const out = createPreviewRenderer().render(text, LAZY); return out.blocks ? htmlOf(out.blocks) : null; };

// ---- 1. the document that stalled
const fx = hugeHtmlFixture({ units: 400, wrapper: true, marks: 50 });
const bare = hugeHtmlFixture({ units: 400, wrapper: false, marks: 50 });
{
  const r = createPreviewRenderer();
  const out = r.render(fx.text, LAZY);
  check(`the mostly-HTML document (${fx.lines} lines inside <html><body> ... </body>) is rendered block by block: ${out.blocks ? out.blocks.length : 0} blocks, lazy - nothing parsed, nothing sanitised to open it`, !!out.blocks && out.lazy === true && r.stats.whole === false && out.blocks.length > 400 && r.stats.sanitized === 0 && r.stats.parsed === 0, JSON.stringify(r.stats));
  const html = htmlOf(out.blocks);
  check('every block read: the whole-document render, character for character', html === whole(fx.text), firstDiff(html, whole(fx.text)));
  check('... and it holds what the document holds: the paragraphs, the rules, the images, its last plain line - and no <html> or <body> tag', (html.match(/<p[ >]/g) || []).length === 402 && (html.match(/<hr>/g) || []).length === 400 && (html.match(/<img /g) || []).length === 400 && html.includes('>Test</p>') && !/<\/?(html|body)\b/i.test(html));
  const edited = fx.text.replace('HTMLMARK-200 ', 'HTMLMARK-200 typed ');
  const next = r.render(edited, LAZY);
  check('a character typed in one of its paragraphs: only the changed part is lexed and the blocks outside it are kept - no walk, no whole-document render', r.stats.whole === false && r.stats.lexed === 'changed' && r.stats.walked === false && next.blocks.length === out.blocks.length && htmlOf(next.blocks) === whole(edited), JSON.stringify(r.stats));
  const appended = `${edited}\nmore`;
  const last = r.render(appended, LAZY);
  check('a line typed after its </body> (where the real document was being typed in): the same', r.stats.whole === false && r.stats.lexed === 'changed' && htmlOf(last.blocks) === whole(appended), JSON.stringify(r.stats));
  check('rawHtmlIsSelfContained: the document\'s own tags are not HTML left open - <html>, <body>, their end tags, a doctype, with attributes, in capitals', ['<html>', '<body>', '</body>', '</html>', '<!DOCTYPE html>', '<html lang="en">\n<body class="a b" data-x=\'>\'>', '<BODY>', '</BODY>\n</HTML>', '<body>\n<p>text</p>\n<hr>', '<p>a</p>\n</body>'].every((raw) => rawHtmlIsSelfContained(raw) === true));
  check('... what is left open still is: a <div>, a <p> without its end, a stray end tag, <head>, <title>, an unclosed tag', ['<div>', '<body>\n<div>', '</div>\n</body>', '<head>', '<head><title>t</title></head>', '<body', '<html>\n<p>open'].every((raw) => rawHtmlIsSelfContained(raw) === false));
}

// ---- 2. the same HTML wherever such a tag stands
{
  const UNIT = '  <p>para <b>one</b></p>\n  <hr>\n  <img src="../../style/logo.svg">\n';
  const CASES = {
    'the wrapper on lines of their own, the document ending in </body>, a blank line and a plain line': `<html>\n<body>\n${UNIT}\n${UNIT}</body>\n\nTest\n`,
    '<html> and <body> separated from the content by blank lines (blocks of their own)': `<html>\n\n<body>\n\n${UNIT}\n</body>\n\n</html>\n\nafter\n`,
    '<html><body> on one line, </body></html> on one line': `<html><body>\n${UNIT}\n${UNIT}</body></html>\n\nTest\n`,
    'a doctype first': `<!DOCTYPE html>\n<html lang="en">\n<body class="x y" onload="evil()">\n${UNIT}\n</body>\n</html>\n`,
    'markdown before the page: a heading, a paragraph, then <html>': `# Title\n\nA paragraph first.\n\n<html>\n<body>\n${UNIT}\n</body>\n</html>\n\nlast\n`,
    'markdown before, the tags as blocks of their own': `intro\n\n<html>\n\n<body>\n\n${UNIT}\n</body>\n\n</html>\n\nlast\n`,
    'a lone </body> in the middle of a markdown document': `one\n\n</body>\n\ntwo\n\n- item\n\n</html>\n\nthree\n`,
    'a lone <body> in the middle, never closed': `one\n\n<body>\n\ntwo **bold**\n\n${UNIT}\nthree\n`,
    'capitals, and attributes with a ">" in them': `<HTML>\n<BODY data-x="a>b" class='c'>\n${UNIT}\n</BODY>\n</HTML>\n\nend\n`,
    'a doctype in the middle of the document': `first\n\n<!DOCTYPE html>\n\n<p>second</p>\n\n<!doctype html>\n<p>third</p>\n\nlast\n`,
    'two pages pasted one after the other': `<html>\n<body>\n${UNIT}\n</body>\n</html>\n\n<html>\n<body>\n${UNIT}\n</body>\n</html>\n`,
    'the tags inside a paragraph (inline HTML)': `text <body> more <b>bold</b> </body> and </html> end\n\nnext\n`,
    'the tags as text: in a code span, a fenced block, an indented block': 'the `<body>` tag\n\n```html\n<html>\n<body>\n</body>\n</html>\n```\n\n    <body>\n\nend\n',
    'the tags in a list item and a quote': `- <body>\n- item\n\n> </body>\n> quoted\n\nend\n`,
    'white space around them: blank lines before the first tag, indentation': `\n\n   <html>\n   <body>\n\n${UNIT}\n   </body>\n`,
    'the real document, without its wrapper': bare.text.slice(0, 4000),
    'the real document': fx.text.slice(0, 4000) + '\n</body>\n\nTest',
  };
  for (const [name, text] of Object.entries(CASES)) {
    const expected = whole(text);
    const all = renderedAll(text);
    const lazy = renderedLazy(text);
    check(`${name}: ${all === null ? 'rendered whole' : 'block by block'} - the whole-document render's HTML, every block at once and lazily`, (all === null || all === expected) && (lazy === null || lazy === expected) && (all === null) === (lazy === null), all !== null && all !== expected ? firstDiff(all, expected) : lazy !== null && lazy !== expected ? firstDiff(lazy, expected) : '');
  }
  const wholes = Object.entries(CASES).filter(([, text]) => renderedAll(text) === null).map(([name]) => name);
  check(`... ${Object.keys(CASES).length - wholes.length} of those ${Object.keys(CASES).length} documents are rendered block by block (whole: ${wholes.join('; ') || 'none'})`, wholes.length <= 2, wholes.join('; '));

  // an edit that makes another block the document's first: the page's tags are the page's own there
  {
    const r = createPreviewRenderer();
    let t = `intro\n\n<html>\n<body>\n${UNIT}\n</body>\n\nlast\n`;
    let ok = htmlOf(r.render(t, LAZY).blocks) === whole(t);
    t = t.replace('intro\n\n', '');
    ok = ok && htmlOf(r.render(t, LAZY).blocks) === whole(t);
    t = `again\n\n${t}`;
    ok = ok && htmlOf(r.render(t, LAZY).blocks) === whole(t);
    t = t.replace('<html>\n<body>\n', '<html>\n\n<body>\n\n');
    ok = ok && htmlOf(r.render(t, LAZY).blocks) === whole(t);
    check('the text before the page deleted and typed again (the block with <html> becomes the document\'s first, and stops being it): right each time', ok);
  }

  // with the worker's block index
  {
    let id = 0;
    setBlockIndexSource({ request: async (text) => { id += 1; const index = buildBlockIndex(text); delete index.tokens; return { id, index }; }, onVerdict: () => {} });
    const index = buildBlockIndex(fx.text);
    const r = createPreviewRenderer();
    const prepared = await r.prepare(fx.text, { fromChars: 0 });
    const out = r.render(fx.text, LAZY);
    check('the worker\'s block index of the document: no block with HTML left open, every block lexed alone is the token it was, and the render that goes by it gives the whole-document render\'s HTML', index.open === false && index.exact && !index.linked && (await verifyBlockIndex(index)) === true && prepared === true && r.stats.lexed === 'changed' && htmlOf(out.blocks) === whole(fx.text));
    setBlockIndexSource(null);
  }

  // for an export: no source lines
  {
    const el = document.createElement('div');
    document.body.appendChild(el);
    const ok = await renderDocumentInSlices(fx.text, { container: el, sliceMs: 0 });
    const expected = (() => { const d = document.createElement('div'); d.innerHTML = processInteractiveMarkdown(fx.text, {}); return d.innerHTML; })();
    check('rendered for an export (in slices, no source lines): the one-call render\'s HTML', ok === true && el.innerHTML === expected, firstDiff(el.innerHTML, expected));
    el.remove();
  }

  // random edits that put such tags in and take them out
  {
    const SNIPPETS = ['<html>\n', '<body>\n', '</body>\n', '</html>\n', '<!DOCTYPE html>\n', '<html><body>', '</body></html>', '<BODY class="x">\n', '\n\n', '\n', 'word ', '<p>para</p>\n', '<hr>\n', '# Heading\n\n', '- item\n', '`<body>`', '<b>', '</b>', '<div>', '</div>', '   ', 'Test\n'];
    let seed = 31337;
    const rnd = (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed >>> 12) % n; };
    const start = hugeHtmlFixture({ units: 30, wrapper: true, marks: 5 }).text;
    let t = start;
    let r = createPreviewRenderer();
    r.render(t, LAZY);
    let bad = null; let blockwise2 = 0; let wholes = 0; let kept = 0; const N = 500;
    for (let i = 0; i < N && !bad; i++) {
      const at = rnd(t.length + 1);
      const kind = rnd(10);
      if (kind < 5) t = t.slice(0, at) + SNIPPETS[rnd(SNIPPETS.length)] + t.slice(at);
      else if (kind < 8) t = t.slice(0, at) + t.slice(Math.min(t.length, at + 1 + rnd(kind === 7 ? 300 : 10)));
      else { const lineStart = t.lastIndexOf('\n', at - 1) + 1; t = t.slice(0, lineStart) + SNIPPETS[rnd(SNIPPETS.length)] + t.slice(lineStart); }
      if (t.trim().length < 300) t = start;
      const out = r.render(t, LAZY);
      const got = out.blocks ? htmlOf(out.blocks) : out.html;
      const expected = whole(t);
      if (out.blocks) { blockwise2 += 1; if (!r.stats.walked) kept += 1; } else wholes += 1;
      if (got !== expected) bad = `edit ${i}: ${firstDiff(got, expected)}`;
      else if (out.blocks && i % 25 === 0) { const eager = renderedAll(t); if (eager !== expected) bad = `edit ${i}: every block at once differs: ${firstDiff(eager || '', expected)}`; }
      // (a <div> left open makes the document a whole one, and it stays that under more edits: start again)
      if (!out.blocks && i % 6 === 0) { t = start; r = createPreviewRenderer(); r.render(t, LAZY); }
    }
    check(`${N} random edits one after another - the document's tags put in and taken out anywhere, along with other HTML and markdown: the whole-document render's HTML after every one (${blockwise2} rendered block by block, ${kept} of them keeping the blocks outside the change; ${wholes} whole: HTML really left open)`, bad === null && blockwise2 > N / 4, bad || JSON.stringify({ blockwise2, wholes }));
  }
}

// ---- 3. what is still rendered whole
{
  const head = '<html>\n<head>\n<title>T</title>\n<style>p { color: red }</style>\n</head>\n<body>\n<p>x</p>\n</body>\n</html>\n';
  const r = createPreviewRenderer();
  const out = r.render(head, LAZY);
  check('<head> with a title and styles: rendered whole, as before - the same HTML', out.blocks === null && r.stats.whole === true && out.html === whole(head));
  const open = '<html>\n<body>\n\n<div class="page">\n\ntext\n\nmore\n';
  const out2 = createPreviewRenderer().render(open, LAZY);
  check('a <div> really left open inside the page: rendered whole, as before - the same HTML', out2.blocks === null && out2.html === whole(open));
}

// ---- 4. at scale
for (const units of process.env.PREVIEW_HUGE ? [20000, 400000] : [20000]) {
  const big = hugeHtmlFixture({ units, wrapper: true, marks: 1000 });
  const r = createPreviewRenderer();
  let t0 = performance.now();
  const out = r.render(big.text, { html: false, lazyFrom: 3000 });
  const openMs = performance.now() - t0;
  const mark = `HTMLMARK-${Math.floor(units / 2000) * 1000} `;
  let text = big.text; const times = [];
  for (let i = 0; i < 5; i++) { text = text.replace(mark, `${mark}x`); t0 = performance.now(); r.render(text, { html: false, lazyFrom: 3000 }); times.push(performance.now() - t0); }
  times.sort((a, b) => a - b);
  let wholeMs = null;
  if (units === 20000) { t0 = performance.now(); whole(text); wholeMs = performance.now() - t0; }
  check(`${big.lines} lines (${Math.round(big.chars / 1048576)} MB) inside <html><body>: block by block (${out.blocks ? out.blocks.length : 0} blocks, opened in ${Math.round(openMs)} ms); a typed character updates it in ${Math.round(times[2] * 10) / 10} ms${wholeMs ? ` - the whole-document render it used to cost takes ${Math.round(wholeMs)} ms` : ''}`, !!out.blocks && out.lazy && r.stats.whole === false && r.stats.walked === false && times[2] < 500 && (wholeMs === null || times[2] * 20 < wholeMs), JSON.stringify({ openMs, times, wholeMs, stats: r.stats }));
  if (units === 20000) {
    const mid = out.blocks[Math.floor(out.blocks.length / 2)].html;
    check(`${big.lines} lines: a block in the middle, read, is that stretch of the whole-document render`, whole(big.text).includes(mid) && mid.includes('<img'));
  }
}

process.exit(summary());
