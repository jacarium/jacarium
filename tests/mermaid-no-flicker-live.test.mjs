#!/usr/bin/env node
/**
 * Mermaid diagrams do not flicker when the preview re-renders
 * (src/utils/previewPatch.js, src/utils/mermaidDiagrams.js, the preview of
 * src/components/features/documents/DocumentEditor.jsx - one renderer for
 * the toolbar's Preview and the side preview).
 *
 * Chromium AND WebKit (Playwright against the Vite dev server, no backend):
 * a document with two diagrams and text between them, its live preview in
 * the other pane, typed in the editor. Every animation frame of the preview
 * is sampled, and a MutationObserver records what is removed from it.
 *
 *   A. typing in the text outside the diagrams (above them, so every line
 *      below shifts, and between them): after several re-renders each
 *      diagram's <svg> is the SAME element, never detached in any frame;
 *      nothing holding a diagram was removed; no frame shows a placeholder
 *      (the source as code), an empty box or a changed height; the
 *      preview's scrollTop does not move;
 *   B. typing inside one diagram: the other diagram is untouched as in A;
 *      the edited one shows its last good SVG in every frame - never its
 *      source, never an empty box, never an error while the source is
 *      invalid for a moment - and after the pause shows the new diagram, in
 *      the same block; an edit left invalid shows the error only after the
 *      pause, and a fix draws the diagram again;
 *   C. a theme switch re-draws both diagrams with the other theme without a
 *      placeholder frame;
 *   D. the toolbar's Preview (the same renderer) draws the diagrams, and
 *      opening it is not delayed.
 *
 * Port MERMAID_FLICKER_TEST_PORT (5368); MERMAID_FLICKER_ENGINES picks the
 * engines. Synthetic documents only.
 * Run: node tests/mermaid-no-flicker-live.test.mjs
 */
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { reapOnExit } from './helpers/reap.mjs';
import { openTabMenu, seed, sleep } from './helpers/tab-side-preview-scenario.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const req = createRequire(path.join(REPO, 'package.json'));
const PORT = Number(process.env.MERMAID_FLICKER_TEST_PORT || 5368);
const ENGINES = (process.env.MERMAID_FLICKER_ENGINES || 'chromium,webkit').split(',').map((s) => s.trim()).filter(Boolean);
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail !== '' ? ' | ' + String(detail).slice(0, 1200) : ''}`); if (!ok) failed++; };
if (process.env.SKIP_BROWSER_TESTS) { console.log('SKIP: SKIP_BROWSER_TESTS is set'); process.exit(0); }
let pw;
try { pw = req('playwright-core'); } catch { console.log('SKIP: playwright-core is not installed'); process.exit(0); }
const portFree = (port) => new Promise((resolve) => { const s = createServer(); s.once('error', () => resolve(false)); s.listen(port, '127.0.0.1', () => s.close(() => resolve(true))); });
if (!(await portFree(PORT))) { console.log(`SKIP: port ${PORT} is busy (MERMAID_FLICKER_TEST_PORT)`); process.exit(0); }
const browsers = {};
for (const engine of ENGINES) {
  try { browsers[engine] = await pw[engine].launch(); } catch (e) { console.log(`SKIP (${engine}): it could not start (${String(e.message).split('\n')[0]})`); }
}
if (!Object.keys(browsers).length) { console.log('SKIP: no browser engine could start'); process.exit(0); }
// (the dev server is this test's own child: stopped through its handle below, and with this process however it ends)
const vite = reapOnExit(spawn(process.execPath, [path.join(REPO, 'node_modules', 'vite', 'bin', 'vite.js'), '--port', String(PORT), '--strictPort'], { cwd: REPO, stdio: 'ignore' }));
const URL_ = `http://localhost:${PORT}/`;
let ready = false;
for (let i = 0; i < 240 && !ready; i++) { try { ready = (await fetch(URL_)).ok; } catch { await sleep(250); } }
const stop = async () => { for (const b of Object.values(browsers)) { try { await b.close(); } catch { /* gone */ } } try { vite.kill('SIGTERM'); } catch { /* gone */ } };
if (!ready) { console.log('SKIP: the Vite dev server did not come up'); await stop(); process.exit(0); }

const FILLER = Array.from({ length: 14 }, (_, i) => `Filler paragraph ${i + 1}: alpha bravo charlie delta echo foxtrot golf hotel.`).join('\n\n');
const CONTENT = [
  '# Diagram notes', '', 'Opening paragraph ANCHORTOP of the notes.', '',
  '```mermaid', 'graph TD', '  One[First one] --> Two[First two]', '  Two --> Three[First three]', '```', '',
  'Middle paragraph ANCHORMID between the diagrams.', '',
  '```mermaid', 'graph LR', '  Left[Second left] --> Right[Second right]', '```', '',
  FILLER, '',
].join('\n');
const DOCS = [{ key: 'diagrams', title: 'Diagram notes', content: CONTENT }, { key: 'other', title: 'Other notes', content: '# Other\n\nOther paragraph.\n' }];
const VIEW = '[data-testid="documents-pane-right"] [data-testid="side-preview"] .markdown-preview';

// the preview's diagrams as they are now
const diagrams = (page, view = VIEW) => page.evaluate((sel) => Array.from(document.querySelectorAll(`${sel} .mermaid-diagram`)).map((el) => {
  const svg = el.querySelector('.mermaid-diagram-output > svg');
  const pre = el.querySelector(':scope > pre');
  return { state: el.getAttribute('data-mermaid'), theme: el.getAttribute('data-mermaid-theme'), stale: el.hasAttribute('data-mermaid-stale'), svg: !!svg, text: svg ? Array.from(svg.querySelectorAll('text')).map((t) => t.textContent.trim()).join(' | ').slice(0, 300) : '', error: !!el.querySelector('.mermaid-diagram-error'), sourceShown: !!pre && getComputedStyle(pre).display !== 'none', height: Math.round(el.getBoundingClientRect().height) };
}), view);
const waitDiagrams = async (page, test, timeoutMs = 15000, view = VIEW) => { const deadline = Date.now() + timeoutMs; let d = await diagrams(page, view); while (!test(d) && Date.now() < deadline) { await sleep(100); d = await diagrams(page, view); } return d; };

/**
 * Start watching the preview: remembers each diagram's block and <svg>, records every removal of (or around) a
 * diagram, and samples every animation frame. `expect[i]`: 'same' (the remembered svg must be the one shown in
 * every frame) or 'any' (some svg must be shown in every frame).
 */
const watch = (page, expect) => page.evaluate(({ sel, expect: want }) => {
  const view = document.querySelector(sel);
  const blocks = Array.from(view.querySelectorAll('.mermaid-diagram'));
  const svgs = blocks.map((el) => el.querySelector('.mermaid-diagram-output > svg'));
  const heights = blocks.map((el) => el.getBoundingClientRect().height);
  const w = { view, blocks, svgs, removals: [], batches: 0, frames: 0, bad: [], scrollTops: new Set([Math.round(view.scrollTop)]), running: true, texts: new Set() };
  w.observer = new MutationObserver((records) => {
    w.batches += 1;
    for (const r of records) for (const node of r.removedNodes) {
      if (node.nodeType !== 1) continue;
      const which = blocks.findIndex((el, i) => node === el || node.contains(el) || node === svgs[i] || (svgs[i] && node.contains(svgs[i])) || (node.classList.contains('mermaid-diagram-output') && r.target === el));
      if (which !== -1) w.removals.push({ diagram: which, removed: node.className || node.tagName });
    }
  });
  w.observer.observe(view, { childList: true, subtree: true });
  const frame = () => {
    if (!w.running) return;
    w.frames += 1;
    w.scrollTops.add(Math.round(view.scrollTop));
    const now = Array.from(view.querySelectorAll('.mermaid-diagram'));
    want.forEach((kind, i) => {
      const el = now[i];
      const svg = el ? el.querySelector('.mermaid-diagram-output > svg') : null;
      const pre = el ? el.querySelector(':scope > pre') : null;
      const problems = [];
      if (!el) problems.push('no block');
      else {
        if (el !== blocks[i]) problems.push('another block');
        if (!svg) problems.push('no svg');
        else if (svg.getBoundingClientRect().height < 10) problems.push('empty svg');
        if (kind === 'same' && svg !== svgs[i]) problems.push('another svg');
        if (kind === 'same' && svgs[i] && !svgs[i].isConnected) problems.push('svg detached');
        if (el.getAttribute('data-mermaid') !== 'rendered') problems.push(`state ${el.getAttribute('data-mermaid')}`);
        if (pre && getComputedStyle(pre).display !== 'none') problems.push('source shown');
        if (el.querySelector('.mermaid-diagram-error')) problems.push('error shown');
        if (kind === 'same' && Math.abs(el.getBoundingClientRect().height - heights[i]) > 0.5) problems.push('height changed');
      }
      if (problems.length && w.bad.length < 12) w.bad.push({ frame: w.frames, diagram: i, problems });
    });
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
  window.__watch = w;
  return blocks.length;
}, { sel: VIEW, expect });
const stopWatch = (page) => page.evaluate(() => {
  const w = window.__watch; w.running = false; w.observer.disconnect();
  const now = Array.from(w.view.querySelectorAll('.mermaid-diagram'));
  return { frames: w.frames, batches: w.batches, removals: w.removals, bad: w.bad, scrollTops: Array.from(w.scrollTops), sameBlock: now.map((el, i) => el === w.blocks[i]), sameSvg: now.map((el, i) => el.querySelector('.mermaid-diagram-output > svg') === w.svgs[i]), connected: w.svgs.map((s) => !!s && s.isConnected) };
});
// the caret right after `marker` in the left pane's editor (no scrolling of the editor)
const caretAfter = (page, marker) => page.evaluate((m) => { const s = document.querySelector('[data-testid="documents-pane-left"] .sc-editor-cm').editorSurface; const at = s.value.indexOf(m); if (at < 0) return false; s.focus(); s.setSelectionRange(at + m.length, at + m.length, 'none', { scrollIntoView: false }); return true; }, marker);
const previewText = (page) => page.evaluate((sel) => document.querySelector(sel).innerText, VIEW);

async function run(engine, browser) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce', colorScheme: 'light' });
  await context.addInitScript(() => { try { localStorage.setItem('whatsNewLastSeen', '99.0.0'); localStorage.setItem('app-theme', 'light'); } catch { /* storage */ } });
  await context.route('**/api/**', (r) => r.fulfill({ status: 404, json: { error: 'no backend in this test' } }));
  await context.route('**/socket.io/**', (r) => r.abort());
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => { errors.push(e.message); });
  await page.goto(URL_, { waitUntil: 'load' });
  await sleep(1500);
  const ids = await seed(page, { docs: DOCS, storage: { innerSidebarVisible: 'false' } });
  await openTabMenu(page, 'left', String(ids.diagrams));
  await page.locator('[data-testid="tab-preview-other-pane"]').click();
  let d = await waitDiagrams(page, (x) => x.length === 2 && x.every((g) => g.state === 'rendered' && g.svg));
  check(`${engine}: the live preview shows the two diagrams, drawn`, d.length === 2 && d.every((g) => g.state === 'rendered' && g.svg && !g.sourceShown && g.height > 40) && /First one/.test(d[0].text) && /Second left/.test(d[1].text), JSON.stringify(d));

  // ---- A. typing in the text outside the diagrams
  // the preview scrolled into the first diagram (so anything above that changed height would move what is seen)
  await page.evaluate((sel) => { const v = document.querySelector(sel); v.scrollTop = 150; }, VIEW);
  await sleep(300);
  await watch(page, ['same', 'same']);
  check(`${engine}, A: the caret is in the paragraph between the diagrams`, await caretAfter(page, 'ANCHORMID'));
  await page.keyboard.type(' typed between the two diagrams', { delay: 45 });
  await sleep(400);
  check(`${engine}, A: ... and then in the paragraph above them`, await caretAfter(page, 'ANCHORTOP'));
  await page.keyboard.type(' typed above', { delay: 45 });
  await page.keyboard.press('Enter'); await page.keyboard.press('Enter');
  await page.keyboard.type('A new paragraph above the diagrams shifts every line below.', { delay: 25 });
  await sleep(700);
  let w = await stopWatch(page);
  const text = await previewText(page);
  check(`${engine}, A: the preview re-rendered several times and has the typed text (${w.batches} mutation batches over ${w.frames} frames)`, w.batches >= 4 && /typed between the two diagrams/.test(text) && /typed above/.test(text) && /A new paragraph above the diagrams shifts every line below\./.test(text), JSON.stringify({ batches: w.batches, frames: w.frames }));
  check(`${engine}, A: each diagram is the same block with the SAME <svg> element, still attached`, w.sameBlock.every(Boolean) && w.sameSvg.every(Boolean) && w.connected.every(Boolean), JSON.stringify({ sameBlock: w.sameBlock, sameSvg: w.sameSvg, connected: w.connected }));
  check(`${engine}, A: the MutationObserver saw no removal of a diagram, of its output or of anything holding it`, w.removals.length === 0, JSON.stringify(w.removals.slice(0, 6)));
  check(`${engine}, A: no frame showed a placeholder, an empty box, another svg or another height (${w.frames} frames sampled)`, w.frames > 30 && w.bad.length === 0, JSON.stringify(w.bad));
  d = await diagrams(page);
  check(`${engine}, A: nothing was marked for re-drawing`, d.every((g) => g.state === 'rendered' && !g.stale), JSON.stringify(d));
  // the scroll position: typing BETWEEN the diagrams (nothing above the view changes) must not move it at all
  await page.evaluate((sel) => { const v = document.querySelector(sel); v.scrollTop = 150; }, VIEW);
  await sleep(300);
  await watch(page, ['same', 'same']);
  await caretAfter(page, 'ANCHORMID');
  await page.keyboard.type(' and more words here', { delay: 45 });
  await sleep(600);
  w = await stopWatch(page);
  check(`${engine}, A: the preview's scrollTop stays where it was through the re-renders (${JSON.stringify(w.scrollTops)})`, w.scrollTops.length === 1 && w.scrollTops[0] === 150 && w.batches >= 3 && w.bad.length === 0 && w.removals.length === 0, JSON.stringify({ scrollTops: w.scrollTops, batches: w.batches, bad: w.bad, removals: w.removals }));

  // ---- B. typing inside the second diagram
  await page.evaluate((sel) => { const v = document.querySelector(sel); v.scrollTop = 0; }, VIEW);
  await sleep(200);
  await watch(page, ['same', 'any']);
  check(`${engine}, B: the caret is at the end of the second diagram's last line`, await caretAfter(page, 'Right[Second right]'));
  const typedAt = Date.now();
  await page.keyboard.type(' --> Extra[Second extra]', { delay: 45 });   // invalid at most keystrokes on the way
  const during = await diagrams(page);
  const typingMs = Date.now() - typedAt;
  check(`${engine}, B: while it is typed (${typingMs} ms) the edited diagram keeps its last good drawing: drawn, no error, marked to be drawn again`, during[1].state === 'rendered' && during[1].svg && !during[1].error && !during[1].sourceShown && during[1].stale && /Second left/.test(during[1].text) && !/Second extra/.test(during[1].text), JSON.stringify(during[1]));
  d = await waitDiagrams(page, (x) => x[1] && /Second extra/.test(x[1].text) && !x[1].stale, 8000);
  await sleep(300);
  w = await stopWatch(page);
  check(`${engine}, B: after the pause it shows the new diagram, in the same block`, /Second extra/.test(d[1].text) && d[1].state === 'rendered' && !d[1].stale && w.sameBlock[1] && !w.sameSvg[1], JSON.stringify({ d: d[1], sameBlock: w.sameBlock, sameSvg: w.sameSvg }));
  check(`${engine}, B: in no frame did the edited diagram show its source, an empty box or an error (${w.frames} frames)`, w.frames > 30 && w.bad.filter((b) => b.diagram === 1).length === 0, JSON.stringify(w.bad));
  check(`${engine}, B: the other diagram was untouched: the same <svg> in every frame, nothing removed around it`, w.sameSvg[0] && w.connected[0] && w.bad.filter((b) => b.diagram === 0).length === 0 && w.removals.filter((r) => r.diagram === 0).length === 0, JSON.stringify({ bad: w.bad, removals: w.removals }));
  check(`${engine}, B: the only removal was the edited diagram's old drawing, swapped once`, w.removals.length === 1 && w.removals[0].diagram === 1, JSON.stringify(w.removals));

  // an edit left invalid: the last good drawing until the pause, the error after it; a fix draws it again
  await watch(page, ['same', 'any']);
  await caretAfter(page, 'Extra[Second extra]');
  const invalidAt = Date.now();
  await page.keyboard.type(' -->', { delay: 45 });
  const soon = await diagrams(page);
  const soonMs = Date.now() - invalidAt;
  w = await stopWatch(page);
  check(`${engine}, B: an invalid edit (a dangling arrow) keeps the last good drawing while typed and right after (${soonMs} ms): no error yet`, soon[1].state === 'rendered' && soon[1].svg && !soon[1].error && /Second extra/.test(soon[1].text) && w.bad.length === 0, JSON.stringify({ soon: soon[1], bad: w.bad }));
  d = await waitDiagrams(page, (x) => x[1] && x[1].state === 'error', 8000);
  check(`${engine}, B: once the typing has paused on the invalid source, the error is shown (with the source); the other diagram stays drawn`, d[1].state === 'error' && d[1].error && d[1].sourceShown && d[0].state === 'rendered' && d[0].svg, JSON.stringify(d));
  await page.keyboard.type(' Fixed[Second fixed]', { delay: 45 });
  d = await waitDiagrams(page, (x) => x[1] && x[1].state === 'rendered' && /Second fixed/.test(x[1].text), 8000);
  check(`${engine}, B: completing the line draws the diagram again, the error gone`, d[1].state === 'rendered' && !d[1].error && /Second fixed/.test(d[1].text) && !d[1].sourceShown, JSON.stringify(d[1]));

  // ---- C. a theme switch: both diagrams drawn again with the other theme, never a placeholder
  await watch(page, ['any', 'any']);
  await page.evaluate(() => document.documentElement.classList.add('dark'));
  d = await waitDiagrams(page, (x) => x.length === 2 && x.every((g) => g.theme === 'dark' && g.state === 'rendered'), 10000);
  await sleep(300);
  w = await stopWatch(page);
  check(`${engine}, C: the diagrams follow the app's theme (drawn again with mermaid's dark theme)`, d.every((g) => g.theme === 'dark' && g.state === 'rendered' && g.svg) && w.sameSvg.every((same) => !same), JSON.stringify(d.map((g) => g.theme)));
  check(`${engine}, C: ... with no frame showing the source or an empty box in between`, w.bad.length === 0, JSON.stringify(w.bad));
  await page.evaluate(() => document.documentElement.classList.remove('dark'));
  d = await waitDiagrams(page, (x) => x.every((g) => g.theme === 'default'), 10000);
  check(`${engine}, C: ... and back`, d.every((g) => g.theme === 'default' && g.state === 'rendered'), JSON.stringify(d.map((g) => g.theme)));

  // ---- D. the toolbar's Preview: the same renderer, drawn at once
  const OWN = '[data-testid="documents-pane-left"] .markdown-preview';
  const opened = Date.now();
  await page.locator('[data-testid="documents-pane-left"] [data-testid="editor-mode-toggle"]').first().click();
  d = await waitDiagrams(page, (x) => x.length === 2 && x.every((g) => g.state === 'rendered' && g.svg), 10000, OWN);
  check(`${engine}, D: the toolbar's Preview draws both diagrams (${Date.now() - opened} ms), the edited one as it is now`, d.length === 2 && d.every((g) => g.state === 'rendered' && g.svg && !g.stale) && /Second fixed/.test(d[1].text), JSON.stringify(d));
  check(`${engine}: no page error`, errors.length === 0, errors.join(' || '));
  await context.close();
}

try {
  for (const [engine, browser] of Object.entries(browsers)) await run(engine, browser);
} catch (e) {
  check('the run completed', false, e && e.stack ? e.stack.split('\n').slice(0, 6).join(' ') : String(e));
} finally {
  await stop();
}
console.log(`\n${failed ? failed + ' check(s) failed' : 'All checks passed'}`);
process.exit(failed ? 1 : 0);
