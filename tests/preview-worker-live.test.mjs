#!/usr/bin/env node
/**
 * The preview's lexer worker (src/utils/previewLexWorker.js, its client src/utils/previewLexClient.js) in real
 * engines - Chromium and WebKit, the app served by Vite, a 180,000-line document generated here
 * (tests/helpers/preview-perf-fixture.mjs), previewed in the other pane:
 *
 *   1. opening the long document's preview starts a worker; the "Rendering preview" state shows while it
 *      works; the main thread does not hold still for the lexer's pass - the longest stretch its event loop
 *      did not run in is well under what lexing the document on the main thread takes (measured in the same
 *      page);
 *   2. what the preview then shows is the whole-document render: every filled page a stretch of it; it follows
 *      its editor, and a character typed shows in a moment (the update is the main thread's, as before);
 *   3. the worker is let go once it has nothing left to do;
 *   4. a short document's preview starts no worker;
 *   5. no Worker in the engine: the same document opens the same, lexed on the main thread;
 *   6. the worker's script cannot be loaded: the same;
 *   7. a document switch while the worker is still lexing: with every document shown in Preview, the tab of a
 *      second long document is clicked while the first one's "Rendering preview" state is up - the second
 *      document's preview shows the second document (the first one's index, arriving late, is not put in its
 *      place), and back on the first tab the first document's.
 *
 * Port PREVIEW_WORKER_TEST_PORT (5388); PREVIEW_WORKER_ENGINES picks the engines.
 * Run: node tests/preview-worker-live.test.mjs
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
const PORT = Number(process.env.PREVIEW_WORKER_TEST_PORT || 5388);
const ENGINES = (process.env.PREVIEW_WORKER_ENGINES || 'chromium,webkit').split(',').map((s) => s.trim()).filter(Boolean);
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail !== '' ? ' | ' + String(detail).slice(0, 1200) : ''}`); if (!ok) failed++; };
if (process.env.SKIP_BROWSER_TESTS) { console.log('SKIP: SKIP_BROWSER_TESTS is set'); process.exit(0); }
let pw;
try { pw = req('playwright-core'); } catch { console.log('SKIP: playwright-core is not installed'); process.exit(0); }
const portFree = (port) => new Promise((resolve) => { const s = createServer(); s.once('error', () => resolve(false)); s.listen(port, '127.0.0.1', () => s.close(() => resolve(true))); });
if (!(await portFree(PORT))) { console.log(`SKIP: port ${PORT} is busy (PREVIEW_WORKER_TEST_PORT)`); process.exit(0); }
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

const SECTIONS = 4000;
const long = previewPerfFixture({ sections: SECTIONS });
const short = previewPerfFixture({ sections: 40 });
const VIEW = '[data-testid="documents-pane-right"] [data-testid="side-preview"] .markdown-preview';
const EDITOR = '[data-testid="documents-pane-left"] .sc-editor-cm';

const places = (page) => page.evaluate(async ([esel, vsel]) => {
  const place = await import('/src/utils/previewPlace.js');
  const s = document.querySelector(esel).editorSurface; const v = document.querySelector(vsel);
  return { editorLine: Math.round(s.topLinePosition() * 100) / 100, previewLine: Math.round(place.previewLineAtOffset(v, v.scrollTop, s.lineCount) * 100) / 100 };
}, [EDITOR, VIEW]);
const filledAreWhole = (page) => page.evaluate(async ([esel, vsel]) => {
  const md = await import('/src/utils/interactiveMarkdown.js');
  const s = document.querySelector(esel).editorSurface; const v = document.querySelector(vsel);
  const t0 = performance.now();
  const html = md.processInteractiveMarkdown(s.value, { sourceLines: true });
  const wholeMs = performance.now() - t0;
  const t = document.createElement('div');
  t.innerHTML = html;
  const strip = (root) => { const c = root.cloneNode(true); c.querySelectorAll('.mermaid-diagram').forEach((d) => d.replaceWith(document.createTextNode('[diagram]'))); return c.innerHTML; };
  const whole = strip(t);
  const filled = Array.from(v.children).filter((p) => !p.classList.contains('md-page-pending'));
  const bad = filled.filter((p) => !whole.includes(strip(p)));
  return { filled: filled.length, bad: bad.length, virtual: v.classList.contains('md-virtual'), wholeMs: Math.round(wholeMs) };
}, [EDITOR, VIEW]);

async function open(browser, { init = null, routes = null } = {}) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce', colorScheme: 'light' });
  await context.addInitScript(() => { try { localStorage.setItem('whatsNewLastSeen', '99.0.0'); } catch { /* storage */ } });
  if (init) await context.addInitScript(init);
  await context.route('**/api/**', (r) => r.fulfill({ status: 404, json: { error: 'no backend in this test' } }));
  await context.route('**/socket.io/**', (r) => r.abort());
  if (routes) await routes(context);
  const page = await context.newPage();
  page.setDefaultTimeout(90000);
  const errors = [];
  page.on('pageerror', (e) => { errors.push(e.message); });
  const workers = { started: 0, closed: 0, urls: [] };
  page.on('worker', (w) => { workers.started += 1; workers.urls.push(w.url()); w.on('close', () => { workers.closed += 1; }); });
  await page.goto(URL_, { waitUntil: 'load' });
  await sleep(1500);
  const ids = await seed(page, { docs: [{ key: 'big', title: 'Long runbook', content: long.text }, { key: 'small', title: 'Short runbook', content: short.text }], open: ['big'], storage: { innerSidebarVisible: 'false' } });
  await page.waitForSelector(`${EDITOR} .cm-content`, { timeout: 60000 });
  await sleep(1200);
  return { context, page, errors, ids, workers };
}
// open the document's preview in the other pane: how long, what showed meanwhile, the longest stretch the event loop did not run in
async function openSide(page, id) {
  await page.evaluate(() => {
    window.__open = { longest: 0, last: performance.now(), on: true, indicator: false };
    const tick = () => { const now = performance.now(); window.__open.longest = Math.max(window.__open.longest, now - window.__open.last); window.__open.last = now; if (window.__open.on) setTimeout(tick, 0); };
    setTimeout(tick, 0);
    window.__openWatch = new MutationObserver(() => { if (document.querySelector('[data-testid="preview-rendering"]')) window.__open.indicator = true; });
    window.__openWatch.observe(document.body, { childList: true, subtree: true });
  });
  await openTabMenu(page, 'left', String(id));
  await sleep(150);
  await page.evaluate(() => { window.__open.longest = 0; window.__open.last = performance.now(); });
  const t0 = Date.now();
  await page.locator('[data-testid="tab-preview-other-pane"]').click();
  await page.waitForFunction((sel) => { const v = document.querySelector(sel); return v && v.querySelectorAll('p[data-source-line]').length > 20; }, VIEW, { timeout: 90000 });
  const ms = Date.now() - t0;
  const seen = await page.evaluate(() => { window.__open.on = false; window.__openWatch.disconnect(); return { longest: Math.round(window.__open.longest), indicator: window.__open.indicator }; });
  return { ms, ...seen };
}

async function run(engine, browser) {
  // ---- 1-4. with the worker
  let { context, page, errors, ids, workers } = await open(browser);
  const before = workers.started;
  const opened = await openSide(page, ids.big);
  await sleep(400);
  // what lexing this document takes on this page's main thread (what the open no longer holds still for)
  const lexMs = await page.evaluate(async (sel) => { const md = await import('/src/utils/interactiveMarkdown.js'); const text = document.querySelector(sel).editorSurface.value; const { marked } = await import('/node_modules/.vite/deps/marked.js').catch(() => ({ marked: null })); const t0 = performance.now(); if (marked) marked.lexer(text); else md.buildBlockIndex(text); return Math.round(performance.now() - t0); }, EDITOR);
  check(`${engine}: opening the preview of ${long.lines} lines (${Math.round(long.text.length / 1048576 * 10) / 10} MB) starts a worker (${workers.started - before}: ${workers.urls.slice(before).map((u) => u.split('/').pop().split('?')[0]).join(', ')}), and the "Rendering preview" state shows while it works`, workers.started - before === 1 && /previewLexWorker/.test(workers.urls[before] || '') && opened.indicator === true, JSON.stringify({ workers, opened }));
  check(`${engine}: the main thread did not hold still for the lexer's pass: the longest stretch its event loop did not run in while the preview opened (${opened.ms} ms in all) was ${opened.longest} ms - lexing the document here takes ${lexMs} ms`, opened.longest < lexMs * 0.7 && opened.longest < 1500, JSON.stringify({ opened, lexMs }));
  let same = await filledAreWhole(page);
  check(`${engine}: what it shows is the whole-document render: virtual, every filled page (${same.filled}) a stretch of it`, same.virtual && same.filled >= 1 && same.bad === 0, JSON.stringify(same));
  await page.evaluate(([sel, m]) => { const s = document.querySelector(sel).editorSurface; const at = s.value.indexOf(m); s.view.scrollDOM.scrollTop = s.view.lineBlockAt(at).top + s.view.documentPadding.top; }, [EDITOR, `EDITMARK-${SECTIONS / 2}-2`]);
  await sleep(1000);
  const p = await places(page);
  check(`${engine}: it follows its editor to the middle of the document (editor line ${p.editorLine}, preview ${p.previewLine})`, Math.abs(p.previewLine - p.editorLine) <= 1.5, JSON.stringify(p));
  same = await filledAreWhole(page);
  check(`${engine}: ... where its pages (${same.filled} filled), made from blocks lexed alone, are the whole-document render too`, same.filled >= 2 && same.bad === 0, JSON.stringify(same));
  const marker = `EDITMARK-${SECTIONS / 2}-2`;
  await page.evaluate(([sel, m]) => { const s = document.querySelector(sel).editorSurface; const at = s.value.indexOf(m) + m.length; s.focus(); s.setSelectionRange(at, at); }, [EDITOR, marker]);
  const times = [];
  const startedBeforeTyping = workers.started;
  for (let i = 0; i < 5; i++) {
    const word = ` typed${i}`;
    const t0 = Date.now();
    await page.keyboard.type(word);
    await page.waitForFunction(([sel, w]) => document.querySelector(sel).textContent.includes(w), [VIEW, word], { timeout: 15000, polling: 'raf' });
    times.push(Date.now() - t0);
    await sleep(500);
  }
  times.sort((a, b) => a - b);
  check(`${engine}: typing in it: each word shows in the preview (median ${times[2]} ms, slowest ${times[4]} ms after its first key) - an update is lexed on the main thread, where it changed: no further worker`, times[2] < 2500 && workers.started === startedBeforeTyping, JSON.stringify({ times, workers }));
  same = await filledAreWhole(page);
  check(`${engine}: ... and the filled pages are the whole-document render of the text as typed`, same.filled >= 1 && same.bad === 0, JSON.stringify(same));
  // let go: the verdict (every block lexed alone) takes a while for this size, then a few idle seconds
  for (let i = 0; i < 80 && workers.closed < workers.started; i++) await sleep(500);
  check(`${engine}: the worker is let go once it has nothing left to do (${workers.started} started, ${workers.closed} ended) - and the preview is as it was`, workers.started >= 1 && workers.closed === workers.started && (await filledAreWhole(page)).bad === 0, JSON.stringify(workers));
  check(`${engine}: no page error`, errors.length === 0, errors.join(' || '));
  await context.close();

  // ---- 4. a short document
  ({ context, page, errors, ids, workers } = await open(browser));
  await page.evaluate(async (id) => { localStorage.setItem('documentOpenTabs', JSON.stringify([{ id, title: 'Short runbook', category: 'General', inCloud: false }])); localStorage.setItem('currentDocumentId', JSON.stringify(id)); }, ids.small);
  await page.reload({ waitUntil: 'load' });
  await page.waitForSelector(`${EDITOR} .cm-content`, { timeout: 60000 });
  await sleep(1200);
  const base4 = workers.started;
  const small = await openSide(page, ids.small);
  await sleep(600);
  check(`${engine}: a short document (${short.lines} lines) opens its preview with no worker and no "Rendering preview" state (${small.ms} ms)`, workers.started === base4 && small.indicator === false && (await filledAreWhole(page).catch(() => ({ bad: 0 }))).bad === 0 && errors.length === 0, JSON.stringify({ workers, small, errors }));
  await context.close();

  // ---- 5. no Worker in the engine
  ({ context, page, errors, ids, workers } = await open(browser, { init: () => { try { Object.defineProperty(window, 'Worker', { value: undefined, configurable: true, writable: true }); } catch { window.Worker = undefined; } } }));
  const noWorker = await openSide(page, ids.big);
  await sleep(600);
  same = await filledAreWhole(page);
  check(`${engine}: without Worker in the engine the long document's preview opens the same (${noWorker.ms} ms; lexed on the main thread: the longest stretch ${noWorker.longest} ms) and shows the whole-document render`, workers.started === 0 && same.virtual && same.filled >= 1 && same.bad === 0 && errors.length === 0, JSON.stringify({ workers, noWorker, same, errors }));
  await context.close();

  // ---- 6. the worker's script cannot be loaded
  ({ context, page, errors, ids, workers } = await open(browser, { routes: (ctx) => ctx.route('**/previewLexWorker.js*', (r) => r.abort()) }));
  const blocked = await openSide(page, ids.big);
  await sleep(600);
  same = await filledAreWhole(page);
  check(`${engine}: with the worker's script blocked the preview opens all the same (${blocked.ms} ms) and shows the whole-document render`, same.virtual && same.filled >= 1 && same.bad === 0, JSON.stringify({ workers, blocked, same, errors }));
  await context.close();
}

// ---- 7. a document switch while the worker is lexing
async function switching(engine, browser) {
  const LEFT = '[data-testid="documents-pane-left"]';
  const VIEW_LEFT = `${LEFT} .markdown-preview`;
  const first = previewPerfFixture({ sections: 6000 });
  const second = first.text.replace(/EDITMARK/g, 'BMARK').replace(/ENDMARK/g, 'BENDMARK').replace(/Section (\d+):/g, 'Part $1:');
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce', colorScheme: 'light' });
  await context.addInitScript(() => { try { localStorage.setItem('whatsNewLastSeen', '99.0.0'); } catch { /* storage */ } });
  await context.route('**/api/**', (r) => r.fulfill({ status: 404, json: { error: 'no backend in this test' } }));
  await context.route('**/socket.io/**', (r) => r.abort());
  const page = await context.newPage();
  page.setDefaultTimeout(120000);
  const errors = [];
  page.on('pageerror', (e) => { errors.push(e.message); });
  const workers = { started: 0 };
  page.on('worker', () => { workers.started += 1; });
  await page.goto(URL_, { waitUntil: 'load' });
  await sleep(1500);
  const ids = await seed(page, { docs: [{ key: 'a', title: 'First long', content: first.text }, { key: 'b', title: 'Second long', content: second }], open: ['a', 'b'], storage: { innerSidebarVisible: 'false' } });
  await page.waitForSelector(`${LEFT} .sc-editor-cm .cm-content`, { timeout: 90000 });
  await sleep(1000);
  // every document in Preview from here on, the first one current: its preview starts with the page
  await page.evaluate((id) => { localStorage.setItem('previewAllDocuments', 'true'); localStorage.setItem('currentDocumentId', JSON.stringify(id)); }, ids.a);
  await page.evaluate(() => { window.__sw = null; });
  await page.reload({ waitUntil: 'commit' });
  // the moment the first document's "Rendering preview" state is up, the second document's tab is clicked
  const tabB = `${LEFT} [data-testid="document-tab"][data-tab-id="${ids.b}"]`;
  const tabA = `${LEFT} [data-testid="document-tab"][data-tab-id="${ids.a}"]`;
  await page.waitForFunction(([tab]) => !!document.querySelector('[data-testid="preview-rendering"]') && !!document.querySelector(tab), [tabB], { timeout: 90000, polling: 20 });
  const during = await page.evaluate(([tab]) => { const up = !!document.querySelector('[data-testid="preview-rendering"]'); const shown = !!document.querySelector('[data-testid="documents-pane-left"] .markdown-preview p[data-source-line]'); document.querySelector(tab).click(); return { up, shown }; }, [tabB]);
  await page.waitForFunction((sel) => { const v = document.querySelector(sel); return v && v.querySelectorAll('p[data-source-line]').length > 20 && !document.querySelector('[data-testid="preview-rendering"]'); }, VIEW_LEFT, { timeout: 120000 });
  await sleep(1500);
  const look = (sel) => page.evaluate(async (s2) => {
    const v = document.querySelector(s2);
    const top = v.textContent;
    v.scrollTop = v.scrollHeight;
    for (let i = 0; i < 12; i++) await new Promise((r) => requestAnimationFrame(r));
    const end = v.textContent;
    v.scrollTop = 0;
    for (let i = 0; i < 6; i++) await new Promise((r) => requestAnimationFrame(r));
    return { b: /BMARK-1-1/.test(top), a: /EDITMARK-1-1/.test(top), part: /Part 1:/.test(top), section: /Section 1:/.test(top), endB: /BENDMARK/.test(end), endA: /[^B]ENDMARK/.test(end), virtual: v.classList.contains('md-virtual'), active: document.querySelector('[data-testid="documents-pane-left"] [data-testid="document-tab"][aria-selected="true"], [data-testid="documents-pane-left"] [data-testid="document-tab"].active')?.getAttribute('data-tab-id') || null };
  }, sel);
  const onB = await look(VIEW_LEFT);
  check(`${engine}: the second document's tab clicked while the first one's "Rendering preview" state was up (the first not shown yet: ${!during.shown}): the preview that opens is the second document's, from its first heading to its last line - nothing of the first`, during.up === true && during.shown === false && onB.virtual && onB.b && onB.part && onB.endB && !onB.a && !onB.section && !onB.endA, JSON.stringify({ during, onB }));
  await page.evaluate(([tab]) => { document.querySelector(tab).click(); }, [tabA]);
  await page.waitForFunction((sel) => { const v = document.querySelector(sel); return v && /EDITMARK-1-1/.test(v.textContent) && !document.querySelector('[data-testid="preview-rendering"]'); }, VIEW_LEFT, { timeout: 120000 });
  await sleep(1000);
  const onA = await look(VIEW_LEFT);
  check(`${engine}: ... and back on the first tab, the first document's - nothing of the second`, onA.virtual && onA.a && onA.section && onA.endA && !onA.b && !onA.part && !onA.endB, JSON.stringify(onA));
  await page.evaluate(([tab]) => { document.querySelector(tab).click(); }, [tabB]);
  await page.waitForFunction((sel) => { const v = document.querySelector(sel); return v && /BMARK-1-1/.test(v.textContent) && !document.querySelector('[data-testid="preview-rendering"]'); }, VIEW_LEFT, { timeout: 120000 });
  await sleep(800);
  const again = await look(VIEW_LEFT);
  check(`${engine}: ... the second again: its own (${workers.started} worker${workers.started === 1 ? '' : 's'} started in all); no page error`, again.b && again.endB && !again.a && !again.endA && errors.length === 0, JSON.stringify({ again, errors, workers }));
  await context.close();
}

try {
  for (const [engine, browser] of Object.entries(browsers)) { await run(engine, browser); await switching(engine, browser); }
} catch (e) {
  check('the run completed', false, e && e.stack ? e.stack.split('\n').slice(0, 6).join(' ') : String(e));
} finally {
  await stop();
}
console.log(`\n${failed ? failed + ' check(s) failed' : 'All checks passed'}`);
process.exit(failed ? 1 : 0);
