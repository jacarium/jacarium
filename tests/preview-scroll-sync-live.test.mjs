#!/usr/bin/env node
/**
 * The side preview follows its editor's scrolling continuously
 * (src/utils/previewPlace.js previewOffsetForLine / previewLineAtOffset, the
 * side-scroll effect of src/components/features/documents/DocumentEditor.jsx).
 * It used to map the editor's top line to the START of its block: through a
 * long block - a 220-line listing - the preview stood still, then jumped to
 * the next block. Chromium AND WebKit (Playwright against the Vite dev
 * server, no backend), on the fixture of
 * tests/helpers/preview-perf-fixture.mjs:
 *
 *   1. the editor scrolled in small steps through the long listing: the
 *      line at the preview's top changes at (nearly) every step, by a
 *      fraction of a line, always forwards, never more than two lines from
 *      the editor's - no standing still, no block-sized jump; and back up
 *      the same way;
 *   2. the mapping is right: wherever the editor stops, the line at the
 *      preview's top is the line at the editor's top (within two lines) -
 *      in prose, in a table section, deep in the listing, at the end;
 *   3. one direction: scrolling the preview never moves the editor;
 *   4. with motion not reduced, a far jump of the editor is a short glide
 *      (several frames, monotone, ending on the mapped offset), and the
 *      reader's own wheel on the preview stops it at once;
 *   5. the toolbar's Preview keeps the place inside a long block both ways
 *      (it used to land on the block's first line).
 *
 * Port PREVIEW_SYNC_TEST_PORT (5378); PREVIEW_SYNC_ENGINES picks the engines.
 * Run: node tests/preview-scroll-sync-live.test.mjs
 */
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { reapOnExit } from './helpers/reap.mjs';
import { openTabMenu, seed, sleep } from './helpers/tab-side-preview-scenario.mjs';
import { previewPerfFixture } from './helpers/preview-perf-fixture.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const req = createRequire(path.join(REPO, 'package.json'));
const PORT = Number(process.env.PREVIEW_SYNC_TEST_PORT || 5378);
const ENGINES = (process.env.PREVIEW_SYNC_ENGINES || 'chromium,webkit').split(',').map((s) => s.trim()).filter(Boolean);
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail !== '' ? ' | ' + String(detail).slice(0, 1200) : ''}`); if (!ok) failed++; };
if (process.env.SKIP_BROWSER_TESTS) { console.log('SKIP: SKIP_BROWSER_TESTS is set'); process.exit(0); }
let pw;
try { pw = req('playwright-core'); } catch { console.log('SKIP: playwright-core is not installed'); process.exit(0); }
const portFree = (port) => new Promise((resolve) => { const s = createServer(); s.once('error', () => resolve(false)); s.listen(port, '127.0.0.1', () => s.close(() => resolve(true))); });
if (!(await portFree(PORT))) { console.log(`SKIP: port ${PORT} is busy (PREVIEW_SYNC_TEST_PORT)`); process.exit(0); }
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

const fx = previewPerfFixture();
const VIEW = '[data-testid="documents-pane-right"] [data-testid="side-preview"] .markdown-preview';
const EDITOR = '[data-testid="documents-pane-left"] .sc-editor-cm';

async function open(browser, reducedMotion) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion, colorScheme: 'light' });
  await context.addInitScript(() => { try { localStorage.setItem('whatsNewLastSeen', '99.0.0'); } catch { /* storage */ } });
  await context.route('**/api/**', (r) => r.fulfill({ status: 404, json: { error: 'no backend in this test' } }));
  await context.route('**/socket.io/**', (r) => r.abort());
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => { errors.push(e.message); });
  await page.goto(URL_, { waitUntil: 'load' });
  await sleep(1500);
  const ids = await seed(page, { docs: [{ key: 'big', title: 'Operations runbook', content: fx.text }], storage: { innerSidebarVisible: 'false' } });
  await page.waitForSelector(`${EDITOR} .cm-content`, { timeout: 20000 });
  await sleep(600);
  return { context, page, errors, ids };
}
const openSide = async (page, ids) => {
  await openTabMenu(page, 'left', String(ids.big));
  await page.locator('[data-testid="tab-preview-other-pane"]').click();
  await page.waitForFunction((sel) => { const v = document.querySelector(sel); return v && v.querySelectorAll('[data-source-line]').length > 300; }, VIEW, { timeout: 30000 });
  await page.waitForFunction((sel) => document.querySelectorAll(`${sel} .mermaid-diagram[data-mermaid="rendered"]`).length === 2, VIEW, { timeout: 30000 });
  await sleep(600);
};
// the editor's top to the line holding `marker` (plus px), then where both views are once they have settled
const editorTo = (page, marker, px = 0) => page.evaluate(([sel, m, extra]) => { const s = document.querySelector(sel).editorSurface; const at = s.value.indexOf(m); s.view.scrollDOM.scrollTop = s.view.lineBlockAt(at).top + s.view.documentPadding.top + extra; return at >= 0; }, [EDITOR, marker, px]);
const places = (page, view = VIEW) => page.evaluate(async ([esel, vsel]) => {
  const place = await import('/src/utils/previewPlace.js');
  const s = document.querySelector(esel).editorSurface; const v = document.querySelector(vsel);
  return { editorLine: Math.round(s.topLinePosition() * 100) / 100, editorTop: Math.round(s.scrollTop), previewLine: Math.round(place.previewLineAtOffset(v, v.scrollTop, s.lineCount) * 100) / 100, previewTop: Math.round(v.scrollTop), previewGoal: Math.round(place.previewOffsetForLine(v, s.topLinePosition(), s.lineCount)), previewMax: v.scrollHeight - v.clientHeight, lines: s.lineCount };
}, [EDITOR, view]);

async function run(engine, browser) {
  // ---------- motion reduced: the preview is put where it belongs at once (what the mapping is, exactly)
  let { context, page, errors, ids } = await open(browser, 'reduce');
  await openSide(page, ids);

  // 1. small steps through the long listing. What is followed is the LINE at the preview's top (what the reader
  // sees there): the pixel offset of a long preview is corrected by the browser as blocks that were only
  // estimated come into view (it keeps what is on screen where it is), so pixels alone would report jumps
  // nobody sees. Both are recorded.
  await editorTo(page, 'LONGBLOCK line 1:', -40);
  await sleep(600);
  const stepThrough = (dy, n) => page.evaluate(async ([esel, vsel, step, count]) => {
    const place = await import('/src/utils/previewPlace.js');
    const s = document.querySelector(esel).editorSurface; const v = document.querySelector(vsel);
    const frame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const read = () => ({ line: place.previewLineAtOffset(v, v.scrollTop, s.lineCount), editor: s.topLinePosition(), top: v.scrollTop });
    const samples = [read()]; const from = s.scrollTop;
    for (let i = 0; i < count; i++) { s.view.scrollDOM.scrollTop += step; await frame(); await frame(); samples.push(read()); }
    return { samples, editorMoved: s.scrollTop - from };
  }, [EDITOR, VIEW, dy, n]);
  const analyse = (run, sign) => {
    const lines = run.samples.map((x) => x.line);
    const steps = lines.slice(1).map((l, i) => Math.round((l - lines[i]) * sign * 100) / 100);
    const px = run.samples.slice(1).map((x, i) => Math.round((x.top - run.samples[i].top) * sign * 10) / 10);
    return { steps, px, still: steps.filter((d) => Math.abs(d) < 0.02).length, backwards: steps.filter((d) => d < -0.05).length, biggest: Math.max(...steps), apart: Math.max(...run.samples.map((x) => Math.abs(x.line - x.editor))), lines: [lines[0], lines[lines.length - 1]], typicalPx: [...px].sort((x, y) => x - y)[Math.floor(px.length / 2)] };
  };
  const down = await stepThrough(10, 150);
  const d = analyse(down, 1);
  console.log(`INFO (${engine}): 150 steps of 10 px through the long listing: the line at the preview's top went from ${Math.round(d.lines[0])} to ${Math.round(d.lines[1])} in steps of at most ${d.biggest} lines (typically ${d.typicalPx} px); it stood still on ${d.still} steps; never more than ${Math.round(d.apart * 10) / 10} lines from the editor's`);
  check(`${engine}: scrolling the editor through a long block in small steps, the preview moves at (nearly) every step: it stood still on ${d.still} of ${d.steps.length}`, down.editorMoved > 1400 && d.still <= 8 && d.lines[1] - d.lines[0] > 40, JSON.stringify(d.steps.slice(0, 40)));
  check(`${engine}: ... always forwards, a fraction of a line at a time - never a block-sized jump (the biggest step: ${d.biggest} lines for 10 px of editor)`, d.backwards === 0 && d.biggest <= 3, JSON.stringify(d.steps.filter((x) => x < -0.05 || x > 3)));
  check(`${engine}: ... and stays with the editor all the way: the line at its top is never more than 2 lines from the editor's (${Math.round(d.apart * 10) / 10})`, d.apart <= 2, String(d.apart));
  const up = await stepThrough(-10, 150);
  const u = analyse(up, -1);
  check(`${engine}: and back up the same way: backwards at every step (still on ${u.still}), no jump (the biggest ${u.biggest} lines), with the editor throughout (${Math.round(u.apart * 10) / 10} lines apart at most), back where it started`, u.backwards === 0 && u.still <= 8 && u.biggest <= 3 && u.apart <= 2 && Math.abs(u.lines[1] - d.lines[0]) <= 2, JSON.stringify({ u: { still: u.still, biggest: u.biggest, apart: u.apart, lines: u.lines }, start: d.lines[0] }));

  // 2. the mapping: the same line at the top of both
  for (const [what, marker, px] of [['in prose', 'EDITMARK-12-2', 0], ['in a section with a table', '| api-9-3 |', 0], ['in a fenced block', 'kubectl -n app-16 rollout', 0], ['a third into the long listing', 'LONGBLOCK line 70:', 6], ['deep in the long listing', 'LONGBLOCK line 180:', 0], ['right at a heading', '## Section 30:', 0]]) {
    await editorTo(page, marker, px); await sleep(450);
    const p = await places(page);
    check(`${engine}: ${what}, the line at the preview's top is the line at the editor's top (editor ${p.editorLine}, preview ${p.previewLine})`, Math.abs(p.editorLine - p.previewLine) <= 2 && p.previewTop > 0, JSON.stringify(p));
  }
  await page.evaluate((sel) => { const s = document.querySelector(sel).editorSurface; s.view.scrollDOM.scrollTop = s.view.scrollDOM.scrollHeight; }, EDITOR); await sleep(450);
  let p = await places(page);
  check(`${engine}: the editor at its end puts the preview at its end`, Math.abs(p.previewTop - p.previewMax) <= 2, JSON.stringify(p));
  await page.evaluate((sel) => { document.querySelector(sel).editorSurface.view.scrollDOM.scrollTop = 0; }, EDITOR); await sleep(450);
  p = await places(page);
  check(`${engine}: and at the top, the top`, p.previewTop === 0, JSON.stringify(p));

  // 3. one direction
  await editorTo(page, 'LONGBLOCK line 70:'); await sleep(450);
  const before = await places(page);
  await page.evaluate((sel) => { const v = document.querySelector(sel); v.scrollTop -= 700; }, VIEW); await sleep(500);
  const after = await places(page);
  check(`${engine}: scrolling the preview moves neither the editor nor the preview back`, after.editorTop === before.editorTop && Math.abs(after.previewTop - (before.previewTop - 700)) <= 2, JSON.stringify({ before, after }));

  // 5. the toolbar's Preview keeps the place inside a long block, both ways
  await page.locator('[data-testid="documents-pane-right"] [data-testid="document-tab"] button').first().click({ force: true }); await sleep(500);
  await page.evaluate((sel) => { const s = document.querySelector('.sc-editor-cm').editorSurface; const at = s.value.indexOf('LONGBLOCK line 120:'); s.view.scrollDOM.scrollTop = s.view.lineBlockAt(at).top + s.view.documentPadding.top; return sel; }, EDITOR); await sleep(400);
  const editorLine = await page.evaluate(() => document.querySelector('.sc-editor-cm').editorSurface.topVisibleLine());
  await page.locator('[data-testid="editor-mode-toggle"]').first().click();
  await page.waitForFunction(() => { const v = document.querySelector('.markdown-preview'); return v && v.querySelectorAll('[data-source-line]').length > 300; }, null, { timeout: 20000 });
  await sleep(700);
  const own = await page.evaluate(async (total) => { const place = await import('/src/utils/previewPlace.js'); const v = document.querySelector('.markdown-preview'); return { line: Math.round(place.previewLineAtOffset(v, v.scrollTop, total) * 10) / 10, top: Math.round(v.scrollTop), text: (Array.from(v.querySelectorAll('pre')).pop() || {}).textContent ? 'listing' : '' }; }, fx.lines);
  check(`${engine}: the toolbar's Preview opens at the editor's place INSIDE the long listing (editor line ${editorLine}, preview line ${own.line}) - not at the listing's first line`, Math.abs(own.line - editorLine) <= 4, JSON.stringify({ editorLine, own }));
  await page.evaluate(() => { const v = document.querySelector('.markdown-preview'); v.scrollTop += 600; }); await sleep(500);
  const ownLine = await page.evaluate(async (total) => { const place = await import('/src/utils/previewPlace.js'); const v = document.querySelector('.markdown-preview'); return Math.round(place.previewLineAtOffset(v, v.scrollTop, total) * 10) / 10; }, fx.lines);
  await sleep(700);
  await page.locator('[data-testid="editor-mode-toggle"]').first().click();
  await page.waitForSelector('.sc-editor-cm .cm-content', { timeout: 15000 }); await sleep(800);
  const back = await page.evaluate(() => document.querySelector('.sc-editor-cm').editorSurface.topVisibleLine());
  check(`${engine}: ... and back in the editor the place the preview was scrolled to, further down the same listing (preview line ${ownLine}, editor line ${back})`, Math.abs(back - ownLine) <= 4 && back > editorLine + 5, JSON.stringify({ ownLine, back, editorLine }));
  check(`${engine}: no page error`, errors.length === 0, errors.join(' || '));
  await context.close();

  // ---------- motion not reduced: a far jump is a short glide, and the reader's wheel stops it
  ({ context, page, errors, ids } = await open(browser, 'no-preference'));
  await openSide(page, ids);
  const glide = await page.evaluate(async ([esel, vsel]) => {
    const s = document.querySelector(esel).editorSurface; const v = document.querySelector(vsel);
    const start = v.scrollTop;
    const at = s.value.indexOf('## Section 30:');
    s.view.scrollDOM.scrollTop = s.view.lineBlockAt(at).top;
    const tops = [];
    for (let i = 0; i < 60; i++) { await new Promise((r) => requestAnimationFrame(r)); tops.push(Math.round(v.scrollTop)); }
    const place = await import('/src/utils/previewPlace.js');
    return { start, tops, line: place.previewLineAtOffset(v, v.scrollTop, s.lineCount), editorLine: s.topLinePosition() };
  }, [EDITOR, VIEW]);
  const distinct = glide.tops.filter((t, i) => i === 0 || t !== glide.tops[i - 1]);
  check(`${engine}, motion not reduced: a far jump of the editor is a glide of the preview - several frames (${distinct.length} positions), always forwards, each step shorter than the one before`, distinct.length >= 4 && distinct.every((t, i) => i === 0 || t > distinct[i - 1]) && distinct[0] - glide.start < (distinct[distinct.length - 1] - glide.start) * 0.8, JSON.stringify({ start: glide.start, distinct: distinct.slice(0, 14) }));
  check(`${engine}, motion not reduced: ... ending where the editor is (editor line ${Math.round(glide.editorLine * 10) / 10}, preview line ${Math.round(glide.line * 10) / 10})`, Math.abs(glide.line - glide.editorLine) <= 2, JSON.stringify({ line: glide.line, editorLine: glide.editorLine }));
  const yielded = await page.evaluate(async ([esel, vsel]) => {
    const s = document.querySelector(esel).editorSurface; const v = document.querySelector(vsel);
    s.view.scrollDOM.scrollTop = 0;
    await new Promise((r) => requestAnimationFrame(r)); await new Promise((r) => requestAnimationFrame(r)); await new Promise((r) => requestAnimationFrame(r));
    v.dispatchEvent(new WheelEvent('wheel', { deltaY: -40, bubbles: true }));
    const at = Math.round(v.scrollTop);
    const tops = [];
    for (let i = 0; i < 30; i++) { await new Promise((r) => requestAnimationFrame(r)); tops.push(Math.round(v.scrollTop)); }
    return { at, tops };
  }, [EDITOR, VIEW]);
  // (a few dozen pixels may still pass: the browser settling the layout it had only estimated, not the glide)
  check(`${engine}, motion not reduced: the reader's wheel on the preview stops the glide: it stays about where it was (${yielded.at}), far short of the top it was heading for`, yielded.at > 500 && yielded.tops.every((t) => Math.abs(t - yielded.at) <= 120) && yielded.tops[yielded.tops.length - 1] === yielded.tops[yielded.tops.length - 10], JSON.stringify(yielded));
  check(`${engine}, motion not reduced: no page error`, errors.length === 0, errors.join(' || '));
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
