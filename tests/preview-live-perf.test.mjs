#!/usr/bin/env node
/**
 * The live preview keeps up with typing in a long document
 * (src/utils/interactiveMarkdown.js createPreviewRenderer,
 * src/utils/previewPatch.js patchPreviewBlocks, src/utils/sidePreview.js
 * sidePreviewSchedule). Chromium AND WebKit (Playwright against the Vite dev
 * server, no backend), on the ~2,000-line fixture of
 * tests/helpers/preview-perf-fixture.mjs (headings, lists, code in four
 * languages, tables, callouts, two mermaid diagrams, one 220-line listing).
 *
 * The thresholds are generous on purpose - they separate "an update costs a
 * few milliseconds and follows the typing" from "every update renders the
 * whole document after a pause", not one machine from another:
 *
 *   1. the same work, both ways, in the page (relative, so the machine
 *      cancels out): an update rendered block by block and patched by block
 *      gives the same HTML as the whole-document render and costs at most
 *      half of it (measured: a quarter to a third in this loop);
 *   2. in the app, with the side preview open: single keystrokes reach the
 *      preview in well under the old pause alone (300 ms), and during
 *      continuous typing the preview is updated many times - it used to wait
 *      for the typing to stop;
 *   3. typing itself is no slower with the preview open than closed, and (in
 *      Chromium, which reports them) no long task of note happens while
 *      typing;
 *   4. the diagrams stay the nodes they were through all of it.
 *
 * The numbers are printed (INFO lines) for the record.
 * Port PREVIEW_PERF_TEST_PORT (5376); PREVIEW_PERF_ENGINES picks the engines.
 * Run: node tests/preview-live-perf.test.mjs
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
const PORT = Number(process.env.PREVIEW_PERF_TEST_PORT || 5376);
const ENGINES = (process.env.PREVIEW_PERF_ENGINES || 'chromium,webkit').split(',').map((s) => s.trim()).filter(Boolean);
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail !== '' ? ' | ' + String(detail).slice(0, 1200) : ''}`); if (!ok) failed++; };
if (process.env.SKIP_BROWSER_TESTS) { console.log('SKIP: SKIP_BROWSER_TESTS is set'); process.exit(0); }
let pw;
try { pw = req('playwright-core'); } catch { console.log('SKIP: playwright-core is not installed'); process.exit(0); }
const portFree = (port) => new Promise((resolve) => { const s = createServer(); s.once('error', () => resolve(false)); s.listen(port, '127.0.0.1', () => s.close(() => resolve(true))); });
if (!(await portFree(PORT))) { console.log(`SKIP: port ${PORT} is busy (PREVIEW_PERF_TEST_PORT)`); process.exit(0); }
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
const pct = (list, p) => { const s = [...list].sort((a, b) => a - b); return s.length ? Math.round(s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))] * 10) / 10 : null; };
const VIEW = '[data-testid="side-preview"] .markdown-preview';

async function run(engine, browser) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce', colorScheme: 'light' });
  await context.addInitScript(() => { try { localStorage.setItem('whatsNewLastSeen', '99.0.0'); } catch { /* storage */ } });
  await context.route('**/api/**', (r) => r.fulfill({ status: 404, json: { error: 'no backend in this test' } }));
  await context.route('**/socket.io/**', (r) => r.abort());
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => { errors.push(e.message); });
  await page.goto(URL_, { waitUntil: 'load' });
  await sleep(1500);
  const ids = await seed(page, { docs: [{ key: 'big', title: 'Operations runbook', content: fx.text }], storage: { innerSidebarVisible: 'false' } });
  await page.waitForSelector('.sc-editor-cm .cm-content', { timeout: 20000 });
  await sleep(800);
  console.log(`INFO (${engine}): the fixture is ${fx.lines} lines, ${fx.chars} characters`);

  // ---- 1. the same update, the two ways, in the page
  const parts = await page.evaluate(async (text) => {
    const md = await import('/src/utils/interactiveMarkdown.js');
    const patch = await import('/src/utils/previewPatch.js');
    const host = (id) => { const h = document.createElement('div'); h.id = id; h.className = 'markdown-preview'; h.style.cssText = 'position:fixed;left:0;top:0;width:640px;height:600px;overflow:auto;visibility:hidden'; document.body.appendChild(h); return h; };
    const med = (l) => { const s = [...l].sort((x, y) => x - y); return Math.round(s[Math.floor(s.length / 2)] * 100) / 100; };
    const edit = (i) => text.replace('EDITMARK-20-2', `EDITMARK-20-2 ${'x'.repeat(i + 1)}`);
    // the whole document each time: render, sanitise, the HTML into the container, layout
    const wholeHost = host('perf-whole');
    patch.patchPreview(wholeHost, md.processInteractiveMarkdown(text, { sourceLines: true })); void wholeHost.scrollHeight;
    const whole = []; let wholeHtml = '';
    for (let i = 0; i < 12; i++) { const t = edit(i); const a = performance.now(); wholeHtml = md.processInteractiveMarkdown(t, { sourceLines: true }); patch.patchPreview(wholeHost, wholeHtml); void wholeHost.scrollHeight; whole.push(performance.now() - a); }
    // block by block: the renderer's caches, the blocks patched, layout
    const blockHost = host('perf-blocks');
    const renderer = md.createPreviewRenderer();
    const cold = renderer.render(text);
    patch.patchPreviewBlocks(blockHost, cold.blocks); void blockHost.scrollHeight;
    const blocks = []; const renders = []; const patches = []; let out = cold; let sanitized = 0;
    for (let i = 0; i < 12; i++) { const t = edit(i); const a = performance.now(); out = renderer.render(t); const b = performance.now(); patch.patchPreviewBlocks(blockHost, out.blocks); const c = performance.now(); void blockHost.scrollHeight; blocks.push(performance.now() - a); renders.push(b - a); patches.push(c - b); sanitized = Math.max(sanitized, renderer.stats.sanitized); }
    const res = { wholeMs: med(whole), blocksMs: med(blocks), renderMs: med(renders), patchMs: med(patches), blockCount: out.blocks.length, sanitizedPerUpdate: sanitized, sameHtml: out.html === wholeHtml, sameDom: blockHost.innerHTML === wholeHost.innerHTML, coldSame: cold.html === md.processInteractiveMarkdown(text, { sourceLines: true }) };
    wholeHost.remove(); blockHost.remove();
    return res;
  }, fx.text);
  console.log(`INFO (${engine}): one update of the document - whole: ${parts.wholeMs} ms; block by block: ${parts.blocksMs} ms (render ${parts.renderMs}, patch ${parts.patchMs}); ${parts.blockCount} blocks, ${parts.sanitizedPerUpdate} sanitised per update`);
  check(`${engine}: block by block gives the same HTML and the same DOM as the whole-document render, cold and after each edit`, parts.sameHtml && parts.sameDom && parts.coldSame, JSON.stringify(parts));
  check(`${engine}: an update with one paragraph changed sanitises one block of ${parts.blockCount}`, parts.sanitizedPerUpdate === 1 && parts.blockCount > 400, JSON.stringify(parts));
  check(`${engine}: block by block costs at most half of the whole-document update (${parts.blocksMs} ms vs ${parts.wholeMs} ms: ${Math.round((parts.wholeMs / parts.blocksMs) * 10) / 10} times faster)`, parts.blocksMs * 2 <= parts.wholeMs, JSON.stringify(parts));
  check(`${engine}: ... and is small in itself (under 40 ms on any machine this runs on)`, parts.blocksMs < 40, JSON.stringify(parts));

  // ---- typing latency: keydown -> the frame after it, per key; long tasks where the engine reports them
  await page.evaluate(() => {
    window.__lat = []; window.__long = [];
    document.addEventListener('keydown', (e) => { if (e.key.length !== 1) return; const t0 = performance.now(); requestAnimationFrame(() => { setTimeout(() => window.__lat.push(performance.now() - t0), 0); }); }, true);
    try { new PerformanceObserver((list) => { for (const e of list.getEntries()) window.__long.push(Math.round(e.duration)); }).observe({ entryTypes: ['longtask'] }); } catch { window.__long = null; }
  });
  const caret = (marker) => page.evaluate((m) => { const s = document.querySelector('[data-testid="documents-pane-left"] .sc-editor-cm').editorSurface; const at = s.value.indexOf(m); s.focus(); s.setSelectionRange(at + m.length, at + m.length); return at >= 0; }, marker);
  const burst = async () => {
    await caret('EDITMARK-20-2'); await sleep(400);
    await page.evaluate(() => { window.__lat = []; if (window.__long) window.__long = []; });
    await page.keyboard.type(' the quick brown fox jumps over the lazy dog and keeps typing', { delay: 35 });
    await sleep(1000);
    return page.evaluate(() => ({ lat: window.__lat.slice(), long: window.__long ? window.__long.slice() : null }));
  };
  const closed = await burst();

  // ---- the side preview
  await openTabMenu(page, 'left', String(ids.big));
  await page.locator('[data-testid="tab-preview-other-pane"]').click();
  await page.waitForFunction((sel) => { const v = document.querySelector(sel); return v && v.querySelectorAll('[data-source-line]').length > 300; }, VIEW, { timeout: 30000 });
  await page.waitForFunction((sel) => document.querySelectorAll(`${sel} .mermaid-diagram[data-mermaid="rendered"]`).length === 2, VIEW, { timeout: 30000 });
  await sleep(600);
  await page.evaluate((sel) => { window.__svgs = Array.from(document.querySelectorAll(`${sel} .mermaid-diagram-output > svg`)); }, VIEW);
  const open = await burst();
  const closedP50 = pct(closed.lat, 50); const openP50 = pct(open.lat, 50);
  console.log(`INFO (${engine}): typing latency (keydown to the next frame) - preview closed: p50 ${closedP50} ms, p95 ${pct(closed.lat, 95)} ms; open: p50 ${openP50} ms, p95 ${pct(open.lat, 95)} ms; long tasks while typing with it open: ${open.long ? JSON.stringify(open.long) : 'not reported by this engine'}`);
  check(`${engine}: typing is no slower with the preview open than closed (p50 ${openP50} ms vs ${closedP50} ms; within 25 ms)`, open.lat.length > 40 && openP50 <= closedP50 + 25, JSON.stringify({ openP50, closedP50 }));
  if (open.long) check(`${engine}: no long task of note while typing with the preview open (none over 150 ms; ${open.long.length} in all)`, open.long.every((d) => d <= 150), JSON.stringify(open.long));

  // ---- 2. keystroke -> preview updated
  await page.evaluate((sel) => {
    const view = document.querySelector(sel);
    window.__k2p = []; window.__keyAt = null; window.__updates = []; window.__start = null;
    document.addEventListener('keydown', (e) => { if (e.key.length !== 1) return; const now = performance.now(); window.__keyAt = now; if (window.__start === null) window.__start = now; }, true);
    new MutationObserver(() => { const now = performance.now(); if (window.__keyAt !== null) { window.__k2p.push(now - window.__keyAt); window.__keyAt = null; } if (window.__start !== null) window.__updates.push(Math.round(now - window.__start)); }).observe(view, { childList: true, subtree: true, characterData: true });
  }, VIEW);
  await caret('EDITMARK-20-2');
  for (let i = 0; i < 14; i++) { await page.keyboard.type('y'); await sleep(800); }
  const k2p = await page.evaluate(() => window.__k2p.slice());
  console.log(`INFO (${engine}): keystroke to preview updated (single keys) - p50 ${pct(k2p, 50)} ms, p95 ${pct(k2p, 95)} ms (the old pause before any render was 300 ms)`);
  check(`${engine}: a keystroke reaches the preview in under 300 ms (p50 ${pct(k2p, 50)} ms): less than the pause the preview used to wait before rendering at all`, k2p.length >= 10 && pct(k2p, 50) < 300, JSON.stringify(k2p.map(Math.round)));
  await page.evaluate(() => { window.__updates = []; window.__start = null; });
  const typingFor = 40 * 60;
  await page.keyboard.type(' continuous typing without a pause for a while', { delay: 60 });
  const during = await page.evaluate((ms) => { const u = window.__updates.filter((t, i, a) => i === 0 || t - a[i - 1] > 30); return { during: u.filter((t) => t < ms).length, first: u[0] ?? null }; }, typingFor);
  await sleep(1200);
  const shown = await page.evaluate((sel) => /continuous typing without a pause for a while/.test(document.querySelector(sel).textContent), VIEW);
  console.log(`INFO (${engine}): continuous typing (${typingFor} ms of keys): ${during.during} updates of the preview while typing, the first after ${during.first} ms`);
  check(`${engine}: while typing continuously the preview is updated again and again (${during.during} times in ${typingFor} ms, the first after ${during.first} ms) - it does not wait for the typing to stop`, during.during >= 5 && during.first !== null && during.first < 700 && shown, JSON.stringify(during));

  // ---- 4. the diagrams were never touched
  const svgs = await page.evaluate((sel) => { const now = Array.from(document.querySelectorAll(`${sel} .mermaid-diagram-output > svg`)); return { same: now.length === 2 && now.every((s, i) => s === window.__svgs[i]), connected: window.__svgs.every((s) => s.isConnected), stale: document.querySelectorAll(`${sel} [data-mermaid-stale]`).length }; }, VIEW);
  check(`${engine}: through all the typing both diagrams are the same <svg> elements, never redrawn`, svgs.same && svgs.connected && svgs.stale === 0, JSON.stringify(svgs));
  const same = await page.evaluate(async (sel) => { const md = await import('/src/utils/interactiveMarkdown.js'); const s = document.querySelector('[data-testid="documents-pane-left"] .sc-editor-cm').editorSurface; const view = document.querySelector(sel); const t = document.createElement('div'); t.innerHTML = md.processInteractiveMarkdown(s.value, { sourceLines: true }); const strip = (root) => { const c = root.cloneNode(true); c.querySelectorAll('.mermaid-diagram').forEach((d) => d.replaceWith(document.createTextNode('[diagram]'))); c.querySelectorAll('.md-chunk').forEach((k) => k.replaceWith(...k.childNodes)); return c.innerHTML; }; return strip(view) === strip(t); }, VIEW);
  check(`${engine}: after it the preview's DOM is what a whole render of the editor's text gives (diagrams aside)`, same);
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
