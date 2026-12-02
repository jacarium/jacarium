#!/usr/bin/env node
/**
 * The preview's DOM is patched, not replaced (src/utils/previewPatch.js), and a diagram that already shows
 * something is drawn again without leaving its state (src/utils/mermaidDiagrams.js) - the parts that run in
 * jsdom; the frames and the real mermaid are in tests/mermaid-no-flicker-live.test.mjs.
 *
 *   1. a block whose HTML did not change stays the same node (only data-source-line follows); a changed block
 *      is replaced, a new one inserted, a gone one removed - and no kept block is ever moved (a MutationObserver
 *      sees exactly the changed blocks);
 *   2. a rendered diagram whose source did not change keeps its node and its output; one whose source changed
 *      keeps node and output, takes the new source and is marked stale; a diagram that appears while the
 *      preview is live is marked stale too; the first fill marks nothing;
 *   3. a chunked (big) preview is patched like any other, the blocks where they stand inside their chunks; the
 *      renderer's own blocks (patchPreviewBlocks) are known by their keys;
 *   4. the renderer: a stale diagram is a target; while it is drawn it stays "rendered" with its old output
 *      (claimed by data-mermaid-updating); the new SVG replaces the old in one step; an error replaces it only
 *      when the render fails; an aborted render gives the claim back; a theme change is drawn the same way.
 *
 * Run: node tests/preview-patch.test.mjs   (needs jsdom: npm install --no-save jsdom fake-indexeddb)
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const req = createRequire(path.join(REPO, 'package.json'));
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail !== '' ? ' | ' + String(detail).slice(0, 700) : ''}`); if (!ok) failed++; };
let JSDOM;
try { ({ JSDOM } = req('jsdom')); } catch { console.log('SKIP: jsdom is not installed (npm install --no-save jsdom fake-indexeddb)'); process.exit(0); }
const dom = new JSDOM('<!doctype html><html><body></body></html>', { pretendToBeVisual: true });
const { window } = dom;
const { document } = window;
globalThis.window = window; globalThis.document = document; globalThis.MutationObserver = window.MutationObserver;
for (const name of ['Node', 'Element', 'HTMLElement', 'DocumentFragment', 'SVGElement']) globalThis[name] = window[name];

const { patchPreview, patchPreviewBlocks } = await import(path.join(REPO, 'src', 'utils', 'previewPatch.js'));
// mermaidDiagrams.js imports dompurify the Vite way: bundled for node, as the other jsdom tests do
const esbuild = req('esbuild');
const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'preview-patch-')), 'mermaid.cjs');
await esbuild.build({ entryPoints: [path.join(REPO, 'src', 'utils', 'mermaidDiagrams.js')], bundle: true, format: 'cjs', platform: 'node', outfile: out, external: ['mermaid'], logLevel: 'silent' });
const { findMermaidTargets, renderMermaidDiagrams, MERMAID_STALE_ATTR, MERMAID_EDIT_DELAY } = req(out);
process.once('exit', () => { try { fs.rmSync(path.dirname(out), { recursive: true, force: true }); } catch { /* best effort */ } });

const diagram = (source) => `<div class="mermaid-diagram" data-mermaid="pending"><pre><code class="language-mermaid">${source}</code></pre></div>`;
const block = (line, html) => html.replace(/^<(\w+)/, `<$1 data-source-line="${line}"`);
const page = (parts) => parts.map(([line, html]) => block(line, html)).join('\n');
const container = () => { const el = document.createElement('div'); el.className = 'markdown-preview'; document.body.appendChild(el); return el; };
// what a finished render leaves in a diagram block (mermaidDiagrams.js applySvg)
const draw = (el, label = 'drawn') => { const o = document.createElement('div'); o.className = 'mermaid-diagram-output'; o.innerHTML = `<svg><text>${label}</text></svg>`; el.insertBefore(o, el.firstChild); el.setAttribute('data-mermaid', 'rendered'); el.setAttribute('data-mermaid-theme', 'default'); el.removeAttribute('data-mermaid-stale'); return o.firstChild; };
const observe = (el) => { const seen = { removed: [], added: [] }; const mo = new MutationObserver((records) => { for (const r of records) { for (const n of r.removedNodes) if (n.nodeType === 1) seen.removed.push(n); for (const n of r.addedNodes) if (n.nodeType === 1) seen.added.push(n); } }); mo.observe(el, { childList: true, subtree: true }); return { seen, flush: () => { for (const r of mo.takeRecords()) { for (const n of r.removedNodes) if (n.nodeType === 1) seen.removed.push(n); for (const n of r.addedNodes) if (n.nodeType === 1) seen.added.push(n); } mo.disconnect(); return seen; } }; };

// ---- 1 + 2. block by block
{
  const el = container();
  const v1 = page([[1, '<h1>Title</h1>'], [3, '<p>Intro.</p>'], [5, diagram('graph TD\n A--&gt;B')], [9, '<p>Middle.</p>'], [11, diagram('graph LR\n C--&gt;D')], [15, '<p>End.</p>']]);
  patchPreview(el, v1);
  check('the first fill puts the HTML in as it is and marks no diagram stale', el.children.length === 6 && el.querySelectorAll('.mermaid-diagram[data-mermaid="pending"]').length === 2 && !el.querySelector(`[${MERMAID_STALE_ATTR}]`), el.innerHTML.slice(0, 200));
  const [h1, intro, d1, middle, d2, end] = Array.from(el.children);
  const svg1 = draw(d1, 'one'); const svg2 = draw(d2, 'two');

  // text typed between the diagrams
  let o = observe(el);
  patchPreview(el, page([[1, '<h1>Title</h1>'], [3, '<p>Intro.</p>'], [5, diagram('graph TD\n A--&gt;B')], [9, '<p>Middle, typed.</p>'], [11, diagram('graph LR\n C--&gt;D')], [15, '<p>End.</p>']]));
  let seen = o.flush();
  let now = Array.from(el.children);
  check('a changed paragraph is replaced; every other block is the same node, in place', now.length === 6 && now[0] === h1 && now[1] === intro && now[2] === d1 && now[3] !== middle && now[3].textContent === 'Middle, typed.' && now[4] === d2 && now[5] === end);
  check('... the observer saw one block removed and one added: the paragraph (no diagram, nothing moved)', seen.removed.length === 1 && seen.removed[0] === middle && seen.added.length === 1 && seen.added[0] === now[3], JSON.stringify({ removed: seen.removed.map((n) => n.outerHTML.slice(0, 40)), added: seen.added.map((n) => n.outerHTML.slice(0, 40)) }));
  check('... both diagrams keep their drawn <svg> elements, stay "rendered" and are not marked stale', d1.querySelector('svg') === svg1 && d2.querySelector('svg') === svg2 && d1.getAttribute('data-mermaid') === 'rendered' && !d1.hasAttribute(MERMAID_STALE_ATTR) && !d2.hasAttribute(MERMAID_STALE_ATTR));

  // a paragraph added above: every line below shifts
  o = observe(el);
  patchPreview(el, page([[1, '<h1>Title</h1>'], [3, '<p>New above.</p>'], [5, '<p>Intro.</p>'], [7, diagram('graph TD\n A--&gt;B')], [11, '<p>Middle, typed.</p>'], [13, diagram('graph LR\n C--&gt;D')], [17, '<p>End.</p>']]));
  seen = o.flush();
  now = Array.from(el.children);
  check('a block inserted above: the blocks below are the same nodes with their new source lines', now.length === 7 && now[2] === intro && now[3] === d1 && now[5] === d2 && now[6] === end && intro.getAttribute('data-source-line') === '5' && d1.getAttribute('data-source-line') === '7' && d2.getAttribute('data-source-line') === '13' && end.getAttribute('data-source-line') === '17');
  check('... one node added, none removed; the drawn diagrams untouched', seen.removed.length === 0 && seen.added.length === 1 && seen.added[0].textContent === 'New above.' && d1.querySelector('svg') === svg1 && d2.querySelector('svg') === svg2);

  // the second diagram's source edited
  o = observe(el);
  patchPreview(el, page([[1, '<h1>Title</h1>'], [3, '<p>New above.</p>'], [5, '<p>Intro.</p>'], [7, diagram('graph TD\n A--&gt;B')], [11, '<p>Middle, typed.</p>'], [13, diagram('graph LR\n C--&gt;D--&gt;E')], [17, '<p>End.</p>']]));
  seen = o.flush();
  check('a diagram whose source changed keeps its node and its drawn output, takes the new source (hidden) and is marked stale', el.children[5] === d2 && d2.querySelector('svg') === svg2 && d2.getAttribute('data-mermaid') === 'rendered' && d2.hasAttribute(MERMAID_STALE_ATTR) && d2.querySelector('code').textContent === 'graph LR\n C-->D-->E');
  check('... nothing is removed or added for it, and the other diagram is not touched', seen.removed.length === 0 && seen.added.length === 0 && !d1.hasAttribute(MERMAID_STALE_ATTR) && d1.querySelector('svg') === svg1);
  check('... and it is what the renderer will draw next (the other one is not)', JSON.stringify(findMermaidTargets(el, 'default').map((t) => t === d2)) === '[true]');
  patchPreview(el, page([[1, '<h1>Title</h1>'], [3, '<p>New above.</p>'], [5, '<p>Intro.</p>'], [7, diagram('graph TD\n A--&gt;B')], [11, '<p>Middle, typed.</p>'], [13, diagram('graph LR\n C--&gt;D--&gt;E--&gt;F')], [17, '<p>End.</p>']]));
  check('edited again before it was drawn: still the same node and output, the newest source', el.children[5] === d2 && d2.querySelector('svg') === svg2 && d2.hasAttribute(MERMAID_STALE_ATTR) && /E-->F$/.test(d2.querySelector('code').textContent));

  // a diagram typed in while the preview is live, and one removed
  patchPreview(el, page([[1, '<h1>Title</h1>'], [3, '<p>New above.</p>'], [5, '<p>Intro.</p>'], [7, diagram('graph TD\n A--&gt;B')], [11, '<p>Middle, typed.</p>'], [13, diagram('graph LR\n C--&gt;D--&gt;E--&gt;F')], [17, '<p>End.</p>'], [19, diagram('graph TD\n N')]]));
  const fresh = el.children[7];
  check('a diagram that appears while the preview is live is a new block marked stale (drawn after the pause, not per keystroke)', fresh.classList.contains('mermaid-diagram') && fresh.getAttribute('data-mermaid') === 'pending' && fresh.hasAttribute(MERMAID_STALE_ATTR) && el.children[3] === d1 && el.children[5] === d2);
  patchPreview(el, page([[1, '<h1>Title</h1>'], [3, '<p>Intro.</p>'], [5, '<p>Middle, typed.</p>'], [7, diagram('graph LR\n C--&gt;D--&gt;E--&gt;F')], [11, '<p>End.</p>'], [13, diagram('graph TD\n N')]]));
  check('blocks removed (a paragraph, the first diagram): they go, the rest are the same nodes', el.children.length === 6 && !d1.isConnected && el.children[3] === d2 && el.children[5] === fresh && el.children[1] === intro && d2.querySelector('svg') === svg2);
  patchPreview(el, '');
  check('an empty preview empties the container', el.childNodes.length === 0);
  el.remove();
}

// ---- 3. a chunked (big) preview is patched like any other: where the blocks stand, inside their chunks
{
  const { chunkPreviewBlocks } = await import(path.join(REPO, 'src', 'utils', 'previewChunks.js'));
  const el = container();
  const many = (extra, more = false) => page([[1, diagram('graph TD\n A--&gt;B')], [5, diagram('graph LR\n C--&gt;D')], ...Array.from({ length: 6 }, (_, i) => [9 + i * 2, `<p>Paragraph ${i}${i === 3 ? extra : ''}.</p>`]), ...(more ? [[30, '<p>Appended.</p>']] : [])]);
  patchPreview(el, many(''));
  const chunks = chunkPreviewBlocks(el, { chunkSize: 5, minBlocks: 4 });
  const [a, b] = Array.from(el.querySelectorAll('.mermaid-diagram'));
  const svgA = draw(a, 'A'); const svgB = draw(b, 'B');
  const paragraphs = Array.from(el.querySelectorAll('p'));
  const o = observe(el);
  patchPreview(el, many(' typed'));
  const seen = o.flush();
  const now = Array.from(el.querySelectorAll('p'));
  check(`a preview grouped into chunks (${chunks}) is patched in place: the changed paragraph is replaced inside its chunk, every other block - the drawn diagrams with their <svg> - is the same node`, chunks >= 2 && el.firstElementChild.classList.contains('md-chunk') && Array.from(el.querySelectorAll('.mermaid-diagram'))[0] === a && a.querySelector('svg') === svgA && b.querySelector('svg') === svgB && now.length === 6 && now.every((n, i) => (i === 3 ? n !== paragraphs[3] && /typed/.test(n.textContent) && n.parentNode.classList.contains('md-chunk') : n === paragraphs[i])) && seen.removed.length === 1 && seen.added.length === 1, JSON.stringify({ removed: seen.removed.length, added: seen.added.length }));
  patchPreview(el, many(' typed').replace('C--&gt;D', 'C--&gt;D--&gt;E'));
  check('... an edited diagram there keeps its node and last drawing and is marked stale; the other is not', b.isConnected && b.querySelector('svg') === svgB && b.hasAttribute(MERMAID_STALE_ATTR) && b.getAttribute('data-mermaid') === 'rendered' && /D-->E$/.test(b.querySelector('code').textContent) && !a.hasAttribute(MERMAID_STALE_ATTR) && a.querySelector('svg') === svgA);
  patchPreview(el, many(' typed', true).replace('C--&gt;D', 'C--&gt;D--&gt;E'));
  const last = el.querySelectorAll('p')[6];
  check('... a block appended at the end goes into the last chunk', !!last && last.textContent === 'Appended.' && last.parentNode.classList.contains('md-chunk') && last.parentNode === el.lastElementChild);
  patchPreview(el, page([[1, '<p>Only this.</p>']]));
  check('... and when the blocks go, their emptied chunks go with them', el.querySelectorAll('.md-chunk').length <= 1 && el.textContent.trim() === 'Only this.' && !a.isConnected);
  el.remove();
}

// ---- 3b. the renderer's own blocks: known by their keys, no HTML compared
{
  const el = container();
  const block = (line, html) => ({ key: html.replace(/^<(\w+)/, '<$1 data-source-line="slot"'), html: html.replace(/^<(\w+)/, `<$1 data-source-line="${line}"`) + '\n', line });
  const v = (mid, extra = []) => [block(1, '<h1>Title</h1>'), block(3, '<p>Same.</p>'), block(5, diagram('graph TD\n A--&gt;B')), block(9, `<p>${mid}</p>`), block(11, '<p>Same.</p>'), ...extra];
  patchPreviewBlocks(el, v('Middle.'));
  const nodes = Array.from(el.children);
  check('patchPreviewBlocks fills a container from the blocks, with their source lines', nodes.length === 5 && nodes.map((n) => n.getAttribute('data-source-line')).join() === '1,3,5,9,11' && nodes[2].classList.contains('mermaid-diagram'));
  const svg = draw(nodes[2], 'kept');
  const o = observe(el);
  const shifted = v('Middle, typed.').map((bk, i) => (i >= 3 ? { ...bk, html: bk.html.replace(/data-source-line="\d+"/, `data-source-line="${bk.line + 2}"`), line: bk.line + 2 } : bk));
  patchPreviewBlocks(el, shifted);
  const seen = o.flush();
  const now = Array.from(el.children);
  check('a changed block is replaced; unchanged ones - two identical paragraphs among them - are the same nodes, never moved; the lines below follow', now[0] === nodes[0] && now[1] === nodes[1] && now[2] === nodes[2] && now[3] !== nodes[3] && now[3].textContent === 'Middle, typed.' && now[4] === nodes[4] && now[4].getAttribute('data-source-line') === '13' && nodes[2].querySelector('svg') === svg && seen.removed.length === 1 && seen.added.length === 1, JSON.stringify({ removed: seen.removed.length, added: seen.added.length }));
  patchPreviewBlocks(el, [block(1, '<h1>Title</h1>'), block(3, '<p>Same.</p>'), block(5, diagram('graph TD\n A--&gt;B--&gt;C')), block(9, '<p>Middle, typed.</p>'), block(11, '<p>Same.</p>')]);
  check('a diagram block edited through the blocks keeps its node and drawing and is marked stale', el.children[2] === nodes[2] && nodes[2].querySelector('svg') === svg && nodes[2].hasAttribute(MERMAID_STALE_ATTR) && /B-->C$/.test(nodes[2].querySelector('code').textContent));
  patchPreviewBlocks(el, []);
  check('no blocks: an empty container', el.childNodes.length === 0);
  el.remove();
}

// ---- 4. the renderer
{
  check('the pause before a typed-in diagram is drawn is a fraction of a second', MERMAID_EDIT_DELAY >= 250 && MERMAID_EDIT_DELAY <= 800, String(MERMAID_EDIT_DELAY));
  const el = container();
  patchPreview(el, page([[1, diagram('graph TD\n A--&gt;B')], [5, '<p>Text.</p>']]));
  let release; let fail = false; let renders = 0;
  const mermaid = { initialize() {}, render: (id, source) => new Promise((resolve, reject) => { renders += 1; release = () => (fail ? reject(new Error('Parse error on line 2')) : resolve({ svg: `<svg id="${id}"><text>${source.split('\n')[1].trim()}</text></svg>` })); }) };
  const load = async () => mermaid;
  const d = el.querySelector('.mermaid-diagram');
  let job = renderMermaidDiagrams(el, { theme: 'default', load });
  check('a fresh placeholder goes pending -> rendering (as before)', d.getAttribute('data-mermaid') === 'rendering');
  await new Promise((r) => setTimeout(r, 0)); release(); await job;
  const first = d.querySelector('.mermaid-diagram-output > svg');
  check('... -> rendered, with its SVG', d.getAttribute('data-mermaid') === 'rendered' && !!first && /A-->B/.test(first.textContent));

  // edited: stale, drawn again behind the old drawing
  patchPreview(el, page([[1, diagram('graph TD\n A--&gt;B--&gt;C')], [5, '<p>Text.</p>']]));
  check('edited: the same block, stale, a target', el.querySelector('.mermaid-diagram') === d && d.hasAttribute(MERMAID_STALE_ATTR) && findMermaidTargets(el, 'default').length === 1);
  job = renderMermaidDiagrams(el, { theme: 'default', load });
  check('while the new source is drawn the block stays "rendered" with the old SVG (claimed, no longer a target)', d.getAttribute('data-mermaid') === 'rendered' && d.querySelector('.mermaid-diagram-output > svg') === first && d.hasAttribute('data-mermaid-updating') && findMermaidTargets(el, 'default').length === 0);
  await new Promise((r) => setTimeout(r, 0));
  const o = observe(el);
  release(); await job;
  const seen = o.flush();
  const second = d.querySelector('.mermaid-diagram-output > svg');
  check('the new SVG replaces the old one in one step; the marks are gone', second !== first && /B-->C/.test(second.textContent) && d.querySelectorAll('.mermaid-diagram-output').length === 1 && d.getAttribute('data-mermaid') === 'rendered' && !d.hasAttribute(MERMAID_STALE_ATTR) && !d.hasAttribute('data-mermaid-updating') && seen.removed.length === 1 && seen.added.length === 1);

  // an aborted render gives the claim back and leaves the drawing
  patchPreview(el, page([[1, diagram('graph TD\n A--&gt;B--&gt;C--&gt;D')], [5, '<p>Text.</p>']]));
  const controller = new AbortController();
  job = renderMermaidDiagrams(el, { theme: 'default', load, signal: controller.signal });
  controller.abort();
  await new Promise((r) => setTimeout(r, 0)); if (release) release(); await job;
  check('an aborted render (the next keystroke) leaves the old drawing, still stale, the claim given back', d.querySelector('.mermaid-diagram-output > svg') === second && d.hasAttribute(MERMAID_STALE_ATTR) && !d.hasAttribute('data-mermaid-updating') && d.getAttribute('data-mermaid') === 'rendered' && findMermaidTargets(el, 'default').length === 1);

  // an invalid source: the error replaces the drawing only when the render has failed
  patchPreview(el, page([[1, diagram('graph TD\n A--&gt;')], [5, '<p>Text.</p>']]));
  fail = true;
  job = renderMermaidDiagrams(el, { theme: 'default', load });
  check('an invalid source: until the render answers, the last good drawing is what shows', d.querySelector('.mermaid-diagram-output > svg') === second && !d.querySelector('.mermaid-diagram-error') && d.getAttribute('data-mermaid') === 'rendered');
  await new Promise((r) => setTimeout(r, 0)); release(); await job;
  check('... then the error (text, with the source visible below it)', d.getAttribute('data-mermaid') === 'error' && !!d.querySelector('.mermaid-diagram-error') && !d.querySelector('.mermaid-diagram-output') && !d.hasAttribute(MERMAID_STALE_ATTR) && findMermaidTargets(el, 'default').length === 0);
  // fixed: an error block that is edited is a target again
  fail = false;
  patchPreview(el, page([[1, diagram('graph TD\n A--&gt;Z')], [5, '<p>Text.</p>']]));
  check('an edited error block is a target again (stale), still showing its error until drawn', el.querySelector('.mermaid-diagram') === d && d.getAttribute('data-mermaid') === 'error' && d.hasAttribute(MERMAID_STALE_ATTR) && findMermaidTargets(el, 'default').length === 1);
  job = renderMermaidDiagrams(el, { theme: 'default', load });
  await new Promise((r) => setTimeout(r, 0)); release(); await job;
  const third = d.querySelector('.mermaid-diagram-output > svg');
  check('... and is drawn: the error gone', d.getAttribute('data-mermaid') === 'rendered' && !!third && /A-->Z/.test(third.textContent) && !d.querySelector('.mermaid-diagram-error'));

  // a theme change: drawn again without leaving "rendered"
  const before = renders;
  job = renderMermaidDiagrams(el, { theme: 'dark', load });
  check('a theme change draws it again while it stays "rendered" with the old SVG', d.getAttribute('data-mermaid') === 'rendered' && d.querySelector('.mermaid-diagram-output > svg') === third && d.hasAttribute('data-mermaid-updating'));
  await new Promise((r) => setTimeout(r, 0)); release(); await job;
  check('... then carries the new theme', renders === before + 1 && d.getAttribute('data-mermaid-theme') === 'dark' && d.querySelector('.mermaid-diagram-output > svg') !== third && !d.hasAttribute('data-mermaid-updating'));
  el.remove();
}

// ---- the wiring
{
  const editor = fs.readFileSync(path.join(REPO, 'src/components/features/documents/DocumentEditor.jsx'), 'utf8');
  check('the preview element is filled in a layout effect keyed on the preview HTML - the renderer\'s blocks when it has them, else the HTML - not by dangerouslySetInnerHTML', /if \(rendered && rendered\.blocks\) patchPreviewBlocks\(previewRef\.current, rendered\.blocks\);\s*else patchPreview\(previewRef\.current, html\);/.test(editor) && /\}, \[isPreviewActive, previewInnerHtml\]\);/.test(editor) && !/dangerouslySetInnerHTML=\{previewInnerHtml\}/.test(editor));
  check('the preview element is keyed: React never reuses it for the indicator or the editor (its children are not React\'s)', /<div\s+key="markdown-preview"\s+ref=\{previewRef\}/.test(editor));
  check('... declared before the layout effect that chunks the preview and applies the reader\'s place', editor.indexOf('patchPreviewBlocks(previewRef.current') < editor.indexOf('chunkPreviewBlocks(previewRef.current)'));
  check('a diagram being typed in is drawn after the pause (Settings > Performance; MERMAID_EDIT_DELAY is its default); anything else at once', /some\(\(el\) => el\.hasAttribute\(MERMAID_STALE_ATTR\)\)\) scheduled = setTimeout\(run, performanceSettings\(\)\.diagramDelayMs\);\s*else run\(\);/.test(editor));
  check('one renderer for both previews: the side preview has no preview code of its own', !/patchPreview|renderMermaidDiagrams|dangerouslySetInnerHTML/.test(fs.readFileSync(path.join(REPO, 'src/components/features/documents/SidePreviewPane.jsx'), 'utf8')));
}

console.log(`\n${failed ? failed + ' check(s) failed' : 'All checks passed'}`);
process.exit(failed ? 1 : 0);
