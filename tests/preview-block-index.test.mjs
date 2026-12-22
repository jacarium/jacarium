#!/usr/bin/env node
/**
 * The block index (src/utils/interactiveMarkdown.js buildBlockIndex / verifyBlockIndex /
 * createPreviewRenderer().prepare): a long document lexed in a worker, the preview going by what the worker
 * hands over - lengths, types, flags, heading slugs - and lexing a block alone only when it is shown. In jsdom,
 * the worker's part run in this process (the worker itself, its bundling and its messages are
 * tests/preview-worker-live.test.mjs and the Electron tests):
 *
 *   1. the claim it rests on - a top-level block lexed alone gives the token it gave in the document, tree for
 *      tree - checked by verifyBlockIndex over the fixtures, every kind of block, and hundreds of texts made by
 *      random edits (those with link reference definitions are not indexed at all);
 *   2. a render that goes by an index gives the whole-document render's HTML, character for character: no token
 *      exists until a block is read, and reading one block lexes that block only; heading ids (repeated
 *      headings) come from the index's slugs without parsing a heading;
 *   3. edits after it (the changed stretch lexed here) keep giving the whole-document render's HTML;
 *   4. what is not indexed: a short text, link reference definitions, raw HTML left open - prepare answers
 *      false and the render lexes the text itself, as before; no source of indexes: the same;
 *   5. an index that does not hold - a block that is not the token the index says, or the worker's verdict -
 *      is dropped: whoever shows the preview is told, and the next render (the text lexed here) is right;
 *   6. at scale (generated here): 91,000 lines always, 909,000 with PREVIEW_HUGE=1 - the render that follows
 *      an index is a fraction of the render that lexes.
 *
 * Run: node tests/preview-block-index.test.mjs
 * Preconditions: npm install; npm install --no-save jsdom fake-indexeddb
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setupDocumentsEnv, makeChecker } from './helpers/jsdom-documents-env.mjs';
import { previewPerfFixture } from './helpers/preview-perf-fixture.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const { check, summary } = makeChecker();
const { mod } = await setupDocumentsEnv('preview-block-index', { entry: path.join(here, 'helpers', 'preview-block-index-entry.mjs') });
const { processInteractiveMarkdown, createPreviewRenderer, buildBlockIndex, verifyBlockIndex, setBlockIndexSource, INDEX_FROM_CHARS } = mod;

const whole = (text) => processInteractiveMarkdown(text, { sourceLines: true });
const firstDiff = (a, b) => { let i = 0; while (i < a.length && i < b.length && a[i] === b[i]) i++; return `at ${i}: ${JSON.stringify(a.slice(Math.max(0, i - 30), i + 40))} vs ${JSON.stringify(b.slice(Math.max(0, i - 30), i + 40))}`; };
const htmlOf = (blocks) => blocks.map((b) => (b.children ? `<div class="${b.wrap.className}" ${b.wrap.attr}="">${htmlOf(b.children)}</div>` : b.html)).join('');
const OPTS = { html: false, lazyFrom: 1 };

// the worker's part, in this process: an index for a text (what the client hands the renderer), a verdict later
let nextId = 0;
let requests = 0;
const verdictListeners = [];
const source = {
  request: async (text) => { requests += 1; nextId += 1; const index = buildBlockIndex(text); delete index.tokens; return { id: nextId, index }; },
  onVerdict: (fn) => { verdictListeners.push(fn); },
};
const verdict = (id, ok) => { for (const fn of verdictListeners) fn(id, ok); };
// what expandDirectives + the line-end normalisation make of a text, for an index made by hand
const prepared = (text) => text.replace(/\r\n|\r/g, '\n');

const fx = previewPerfFixture({ sections: 40 });
const fxd = previewPerfFixture({ sections: 40, directives: true });
const KINDS = {
  'headings (repeated: their ids count up)': '# Notes\n\n## Steps\n\ntext\n\n## Steps\n\nmore\n\n### Steps\n\n> ## Steps\n\n- item\n\n  ## Steps\n\n## Steps\n\nSetext\n======\n\nSecond\n------\n',
  'lists, tasks, quotes, callouts': '- a\n- b\n  - c\n\n    code in a list\n\n1. one\n2. two\n\n- [ ] todo\n- [x] done\n\n> quote\n> more\n>\n> > nested\n\n> [!NOTE]\n> a callout\n\n> [!WARNING]- folded\n> inside\n',
  'code, mermaid, latex': '```bash\necho "a" && b\n```\n\n    indented\n    more\n\ntext\n\n~~~\ntildes\n~~~\n\n```mermaid\ngraph TD\n A-->B\n```\n\n```latex\nE = mc^2\n```\n',
  'tables, rules, breaks': '| a | b |\n|---|:-:|\n| 1 | 2 |\n\n---\n\nline one  \nline two\n\n***\n\n[[pagebreak]]\n\nafter\n\n[[blankpage]]\n',
  'inline html, entities, comments': 'A <kbd>Ctrl</kbd> &amp; <span class="x">span</span> &nbsp; text.\n\n<div>block &lt;html&gt;</div>\n\ntext\n\n<!-- a comment -->\n\nmore\n\n<details>\n<summary>s</summary>\ninside\n</details>\n',
  'links, images, autolinks': '[a link](https://docs.example.com/a "t") and ![alt](https://docs.example.com/i.png) and <https://docs.example.com>\n\nhttps://docs.example.com/bare and mail@example.com\n',
  'paragraphs and lazy continuation': 'para one\ncontinues\n    not code: still the paragraph\n\n- item\ncontinued lazily\n\n> quote\ncontinued lazily\n\nlast\n',
  'directives with fields and wrappers': '[[input:name:Your name]]\n\n[[textarea:notes:Notes]]\n\n[[header]]\nHead\n[[/header]]\n\n[[centerpage]]\n# Cover\n[[/centerpage]]\n\n# Contents\n\n[[toc]]\n- [a](#a)\n[[/toc]]\n\nbody\n',
  'blank lines and odd ends': '\n\n\nstarts after blank lines\n\n\n\nmany blanks\n   \n\t\nends without a newline',
};

// ---- 1. a block lexed alone is the token it was
{
  for (const [name, text] of [['the long fixture', fx.text], ['the fixture with directives', fxd.text]]) {
    const index = buildBlockIndex(prepared(text));
    check(`${name}: ${index.count} tokens indexed - their sources end to end are the text, no link definitions - and every block lexed alone is the token it was in the document, tree for tree`, index.exact && !index.linked && (await verifyBlockIndex(index)) === true);
  }
  let bad = null;
  for (const [name, text] of Object.entries(KINDS)) {
    const index = buildBlockIndex(prepared(text));
    if (index.linked) continue;
    if ((await verifyBlockIndex(index)) !== true) bad = name;
  }
  check(`every kind of block (${Object.keys(KINDS).length} documents): the same`, bad === null, bad || '');
  check('the index is typed arrays and small lists - lengths, newlines, types, flags - and says which items are headings, with their slugs', (() => { const index = buildBlockIndex(KINDS['headings (repeated: their ids count up)']); return index.lens instanceof Int32Array && index.newlines instanceof Int32Array && index.types instanceof Uint8Array && index.flags instanceof Uint8Array && index.markers instanceof Int32Array && index.typeNames.includes('heading') && index.slugs.length >= 7 && index.slugs.every(([i, list]) => Number.isInteger(i) && list.every((slug) => typeof slug === 'string')) && index.slugs.flatMap(([, list]) => list).filter((slug) => slug === 'steps').length === 6; })());
  check('a document with link reference definitions says so (it is not indexed); one with raw HTML left open says so', buildBlockIndex('[ref][r]\n\n[r]: https://docs.example.com/ref\n').linked === true && buildBlockIndex('text\n\n<div>left open\n\nmore\n').open === true && buildBlockIndex('text\n').linked === false && buildBlockIndex('text\n').open === false);
  check('verifyBlockIndex can be stopped (a newer request): it answers null', (await verifyBlockIndex(buildBlockIndex(fx.text), { shouldStop: () => true, sliceMs: -1 })) === null);
}

// ---- 4 (first). no source of indexes: prepare answers false, everything as before
{
  const r = createPreviewRenderer();
  check('without a worker (no source of indexes): prepare answers false and the render lexes the text itself', (await r.prepare(fx.text, { fromChars: 0 })) === false && htmlOf(r.render(fx.text, OPTS).blocks) === whole(fx.text) && r.stats.lexed === 'whole');
}
setBlockIndexSource(source);

// ---- 2. a render that goes by an index
{
  const r = createPreviewRenderer();
  r.render('x', OPTS);   // (the renderer's first render fixes its resolver; an index is asked for after it)
  const ok = await r.prepare(fx.text, { fromChars: 0 });
  const out = r.render(fx.text, OPTS);
  check(`prepare answers true; the render that follows walks the index: ${out.blocks.length} blocks, lazy, nothing lexed here ("changed": the text is the one the index is of), nothing parsed, nothing sanitised`, ok === true && out.lazy === true && r.stats.lexed === 'changed' && r.stats.parsed === 0 && r.stats.sanitized === 0 && r.stats.first === true, JSON.stringify(r.stats));
  const one = out.blocks[200].html;
  check('reading one block lexes, parses and sanitises that block only', r.stats.parsed === 1 && r.stats.sanitized === 1 && one.includes('data-source-line="'));
  const html = htmlOf(out.blocks);
  check('every block read: the whole-document render, character for character', html === whole(fx.text), firstDiff(html, whole(fx.text)));
  check('prepare again for the same text asks the worker for nothing', (() => { const before = requests; return r.prepare(fx.text, { fromChars: 0 }).then((again) => again === true && requests === before); })() instanceof Promise && (await r.prepare(fx.text, { fromChars: 0 })) === true);

  const rd = createPreviewRenderer();
  rd.render('x', OPTS);
  const okd = await rd.prepare(fxd.text, { fromChars: 0 });
  const outd = rd.render(fxd.text, OPTS);
  const htmld = htmlOf(outd.blocks);
  check('with [[toc]], [[header]], [[footer]] and [[centerpage]] (expanded before the text is indexed): the same', okd === true && outd.blocks.some((b) => b.children) && htmld === whole(fxd.text), firstDiff(htmld, whole(fxd.text)));

  const heads = KINDS['headings (repeated: their ids count up)'];
  const rh = createPreviewRenderer();
  rh.render('x', OPTS);
  await rh.prepare(heads, { fromChars: 0 });
  const outh = rh.render(heads, OPTS);
  check('repeated headings: their ids are counted from the index\'s slugs - no heading is parsed by the render', rh.stats.parsed === 0 && rh.headingLine('steps-3') > rh.headingLine('steps-2') && rh.headingLine('steps-2') > rh.headingLine('steps') && rh.headingLine('no-such-id') === null, JSON.stringify(rh.stats));
  check('... and read, the headings have those ids: the whole-document render', htmlOf(outh.blocks) === whole(heads), firstDiff(htmlOf(outh.blocks), whole(heads)));

  let bad = null; let indexed = 0;
  for (const [name, text] of Object.entries(KINDS)) {
    const rk = createPreviewRenderer();
    rk.render('x', OPTS);
    const okk = await rk.prepare(text, { fromChars: 0 });
    if (okk) indexed += 1;
    const outk = rk.render(text, OPTS);
    const got = outk.blocks ? htmlOf(outk.blocks) : outk.html;
    if (got !== whole(text)) bad = `${name}: ${firstDiff(got, whole(text))}`;
  }
  check(`every kind of block, rendered after prepare (${indexed} of ${Object.keys(KINDS).length} by an index): the whole-document render's HTML`, bad === null && indexed >= 7, bad || String(indexed));
}

// ---- 3. edits after an index, and 1 again on random texts
{
  const small = previewPerfFixture({ sections: 8 });
  const SNIPPETS = ['x', ' word', '\n', '\n\n', '# H\n', '## Steps\n\n', '- item\n', '1. one\n', '> quote\n', '```\n', '```bash\n# c\n```\n', '~~~\n', '| a | b |\n|---|---|\n| 1 | 2 |\n', '---\n', '===\n', '    code\n', '*', '**', '`', '[l](https://docs.example.com)', '<kbd>k</kbd>', '<!-- c -->\n', '[[pagebreak]]\n', '[[toc]]\n', '[[/toc]]\n', '[[header]]\nH\n[[/header]]\n', '\t', '  \n', '\r\n', '```mermaid\ngraph TD\n A-->B\n```\n', 'Setext\n-----\n', '- [ ] task\n', '<div>', '</div>', '[r]: https://docs.example.com/r\n', '> [!NOTE]\n> c\n'];
  let seed = 9001;
  const rnd = (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed >>> 12) % n; };
  let t = small.text;
  let r = createPreviewRenderer();
  r.render('x', OPTS);
  await r.prepare(t, { fromChars: 0 });
  r.render(t, OPTS);
  let bad = null; let byIndex = 0; let declined = 0; let verified = 0; let edits = 0; let again = false; const N = 400;
  for (let i = 0; i < N && !bad; i++) {
    const at = rnd(t.length + 1);
    const kind = rnd(10);
    if (kind < 6) t = t.slice(0, at) + SNIPPETS[rnd(SNIPPETS.length)] + t.slice(at);
    else if (kind < 9) t = t.slice(0, at) + t.slice(Math.min(t.length, at + 1 + rnd(kind === 8 ? 500 : 12)));
    else { const lineStart = t.lastIndexOf('\n', at - 1) + 1; t = t.slice(0, lineStart) + SNIPPETS[rnd(SNIPPETS.length)] + t.slice(lineStart); }
    if (t.trim().length < 800) t = small.text;
    // every eighth text: a renderer that starts from an index of this text; the others: an edit on the one there is
    if (i % 8 === 0) {
      const index = buildBlockIndex(prepared(t));
      if (!index.linked && index.exact) { if ((await verifyBlockIndex(index)) !== true) { bad = `text ${i}: a block lexed alone is not the token it was`; break; } verified += 1; }
      r = createPreviewRenderer();
      r.render('x', OPTS);
      if (await r.prepare(t, { fromChars: 0 })) byIndex += 1; else { declined += 1; again = true; }
    } else edits += 1;
    const out = r.render(t, OPTS);
    const got = out.blocks ? htmlOf(out.blocks) : out.html;
    const expected = whole(t);
    if (got !== expected) bad = `text ${i} (${i % 8 === 0 ? 'from an index' : 'an edit after one'}): ${firstDiff(got, expected)}`;
    // (a text that was not indexed - a link definition, raw HTML left open - stays that way under more edits: the next ones start from the clean text again)
    if (again) { t = small.text; again = false; }
  }
  check(`${N} texts made by random edits: ${byIndex} rendered by an index of them (${declined} not indexed: link definitions, raw HTML left open), ${edits} as edits on such a render - the whole-document render's HTML every time; and ${verified} of the indexed texts checked block by block: lexed alone, each is the token it was`, bad === null && byIndex > 15 && verified > 10, bad || JSON.stringify({ byIndex, declined, verified }));
}

// ---- 4. what is not indexed
{
  const r = createPreviewRenderer();
  r.render('x', OPTS);
  check(`a text shorter than the limit (${INDEX_FROM_CHARS} characters) is not sent to the worker`, (() => { const before = requests; return r.prepare(fx.text).then((ok) => ok === false && requests === before); })() instanceof Promise && (await r.prepare(fx.text)) === false);
  const linked = `${fx.text}\n[ref]: https://docs.example.com/ref\n`;
  check('link reference definitions: prepare answers false; the render lexes the text itself, the same HTML', (await r.prepare(linked, { fromChars: 0 })) === false && htmlOf(r.render(linked, OPTS).blocks) === whole(linked) && r.stats.lexed === 'whole');
  const open = `${fx.text}\n\n<div>left open\n\nmore\n`;
  const r2 = createPreviewRenderer();
  r2.render('x', OPTS);
  const okOpen = await r2.prepare(open, { fromChars: 0 });
  const outOpen = r2.render(open, OPTS);
  check('raw HTML left open: prepare answers false; the render is the whole-document render', okOpen === false && outOpen.blocks === null && outOpen.html === whole(open));
  check('an empty text: false', (await r.prepare('', { fromChars: 0 })) === false);
  const failing = { request: async () => { throw new Error('the worker died'); }, onVerdict: () => {} };
  setBlockIndexSource(failing);
  const r3 = createPreviewRenderer();
  r3.render('x', OPTS);
  check('the worker fails: prepare answers false (it never rejects) and the render lexes the text itself', (await r3.prepare(fx.text, { fromChars: 0 })) === false && htmlOf(r3.render(fx.text, OPTS).blocks) === whole(fx.text));
  setBlockIndexSource({ request: async () => null, onVerdict: () => {} });
  const r4 = createPreviewRenderer();
  r4.render('x', OPTS);
  check('the worker answers nothing (a newer request took its place): false, and the render is right', (await r4.prepare(fx.text, { fromChars: 0 })) === false && htmlOf(r4.render(fx.text, OPTS).blocks) === whole(fx.text));
  setBlockIndexSource(source);
}

// ---- 5. an index that does not hold
{
  // the worker's verdict, after the preview is showing
  const r = createPreviewRenderer();
  r.render('x', OPTS);
  let told = 0;
  const off = r.onBroken(() => { told += 1; });
  await r.prepare(fx.text, { fromChars: 0 });
  const id = nextId;
  const out = r.render(fx.text, OPTS);
  void out.blocks[3].html;
  verdict(id - 1, false);
  check('a verdict on another index is not this renderer\'s', told === 0);
  verdict(id, true);
  check('the worker\'s verdict "every block holds": nothing happens', told === 0);
  verdict(id, false);
  const again = r.render(fx.text, OPTS);
  check('the worker\'s verdict "a block does not hold": the preview is told once; the next render lexes the text here, whole, and gives the whole-document render\'s HTML', told === 1 && r.stats.lexed === 'whole' && htmlOf(again.blocks) === whole(fx.text));
  check('... and that renderer asks for no index again', (await r.prepare(fx.text, { fromChars: 0 })) === false);
  off();

  // a block that is not what the index says, found when it is read
  const wrong = { request: async (text) => { nextId += 1; const index = buildBlockIndex(text); delete index.tokens; const para = index.typeNames.indexOf('paragraph'); const code = index.typeNames.indexOf('code'); let changed = 0; for (let i = 0; i < index.count && changed < 1; i++) if (index.types[i] === para && i > 40) { index.types[i] = code; changed += 1; } return { id: nextId, index }; }, onVerdict: () => {} };
  setBlockIndexSource(wrong);
  const r2 = createPreviewRenderer();
  r2.render('x', OPTS);
  let told2 = 0;
  r2.onBroken(() => { told2 += 1; });
  await r2.prepare(fx.text, { fromChars: 0 });
  const first = r2.render(fx.text, OPTS);
  for (const b of first.blocks) void b.html;   // (reading reaches the block the index is wrong about)
  const second = r2.render(fx.text, OPTS);
  check('an index that says a paragraph is code: found when that block is read (lexed alone it is not what the index says) - the preview is told, and the render that follows is right', told2 === 1 && r2.stats.lexed === 'whole' && htmlOf(second.blocks) === whole(fx.text), JSON.stringify({ told2, lexed: r2.stats.lexed }));
  setBlockIndexSource(source);
}

// ---- asked twice at once, and an answer that comes too late
{
  // a source that answers when told to
  let release = null;
  let asked = 0;
  const slow = { request: (text) => { asked += 1; nextId += 1; const id = nextId; return new Promise((resolve) => { release = () => { const index = buildBlockIndex(text); delete index.tokens; resolve({ id, index }); }; }); }, onVerdict: () => {} };
  setBlockIndexSource(slow);
  const r = createPreviewRenderer();
  const a = r.prepare(fx.text, { fromChars: 0 });
  const b = r.prepare(fx.text, { fromChars: 0 });
  await Promise.resolve();
  check('prepare asked twice for the same text while the first is under way (an effect run twice, two previews of the document): the worker is asked once, and both get the one answer', asked === 1 && a === b);
  release();
  check('... true, and the render goes by the index', (await a) === true && (await b) === true && htmlOf(r.render(fx.text, OPTS).blocks) === whole(fx.text) && r.stats.lexed === 'changed');
  // (another document: not the text the renderer has with an edit in it - that would need no request, below)
  const unrelated = fx.text.split('\n\n').reverse().join('\n\n');
  const c = r.prepare(unrelated, { fromChars: 0 });
  await Promise.resolve();
  check('another text is another request', asked === 2 && c !== a);
  // the renderer renders another document before the answer comes
  const other = previewPerfFixture({ sections: 5 }).text;
  const shown = r.render(other, OPTS);
  release();
  const late = await c;
  const again = r.render(other.replace('EDITMARK-2-1', 'EDITMARK-2-1 typed'), OPTS);
  check('an answer that arrives after the renderer has rendered something else is not put in its place: prepare answers false, and the document being shown goes on as it was - its next edit lexes only what changed', late === false && r.stats.lexed === 'changed' && htmlOf(shown.blocks) === whole(other) && htmlOf(again.blocks) === whole(other.replace('EDITMARK-2-1', 'EDITMARK-2-1 typed')), JSON.stringify({ late, lexed: r.stats.lexed }));
  // a text the renderer already has, with an edit in it: no request
  const before = asked;
  check('prepare for the text the renderer has with an edit in it (an update of a preview that is open) asks the worker for nothing', (await r.prepare(other.replace('EDITMARK-3-1', 'EDITMARK-3-1 more'), { fromChars: 0 })) === true && asked === before);
  // a renderer that has never rendered takes the resolver with prepare
  setBlockIndexSource(source);
  const fresh = createPreviewRenderer();
  const resolver = () => null;
  check('a renderer that has not rendered yet can be prepared (with its resolver): true, and its first render goes by the index', (await fresh.prepare(fx.text, { resolveDocLink: resolver, fromChars: 0 })) === true && htmlOf(fresh.render(fx.text, { ...OPTS, resolveDocLink: resolver }).blocks) === whole(fx.text) && fresh.stats.lexed === 'changed');
}

// ---- 6. at scale
for (const sections of process.env.PREVIEW_HUGE ? [2000, 20000] : [2000]) {
  const long = previewPerfFixture({ sections });
  const lexing = createPreviewRenderer();
  let t0 = performance.now();
  lexing.render(long.text, { html: false, lazyFrom: 3000 });
  const lexMs = performance.now() - t0;
  const r = createPreviewRenderer();
  r.render('x', OPTS);
  t0 = performance.now();
  const ok = await r.prepare(long.text);
  const indexMs = performance.now() - t0;
  t0 = performance.now();
  const out = r.render(long.text, { html: false, lazyFrom: 3000 });
  const walkMs = performance.now() - t0;
  check(`${long.lines} lines (${Math.round(long.text.length / 1048576 * 10) / 10} MB, over the limit): indexed (${Math.round(indexMs)} ms, the worker's part), and the render that follows takes ${Math.round(walkMs)} ms where the render that lexes takes ${Math.round(lexMs)} ms - under half of it`, ok === true && out.lazy && walkMs * 2 < lexMs, JSON.stringify({ lexMs, indexMs, walkMs }));
  const mid = out.blocks[Math.floor(out.blocks.length / 2)];
  const same = lexing.render(long.text, { html: false, lazyFrom: 3000 }).blocks[Math.floor(out.blocks.length / 2)];
  check(`${long.lines} lines: a block in the middle, read from the index, is the lexing render's block - HTML and line`, mid.html === same.html && mid.line === same.line);
  const mark = `EDITMARK-${Math.floor(sections / 2)}-2`;
  const edited = long.text.replace(mark, `${mark} typed`);
  t0 = performance.now();
  const after = r.render(edited, { html: false, lazyFrom: 3000 });
  const editMs = performance.now() - t0;
  check(`${long.lines} lines: a character typed after it - only the changed stretch is lexed, the blocks outside it kept (${Math.round(editMs)} ms)`, r.stats.lexed === 'changed' && r.stats.walked === false && after.blocks.length === out.blocks.length);
  if (sections === 2000) {
    const html = htmlOf(after.blocks);
    check(`${long.lines} lines: every block read after that edit - the whole-document render, character for character`, html === whole(edited), firstDiff(html, whole(edited)));
  }
}

process.exit(summary());
