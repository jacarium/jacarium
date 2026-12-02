#!/usr/bin/env node
/**
 * The document that stalled the editor, in real engines - Chromium and WebKit, the app served by Vite: 100,000
 * lines of raw HTML inside <html><body> ... </body> and a plain last line (tests/helpers/huge-html-fixture.mjs,
 * generated here), previewed in the other pane, the side preview's pace at "Responsive" (the setting it stalled
 * with).
 *
 * It used to be rendered whole on every update (its <body> and </body> counted as HTML left open): seconds of
 * a frozen window after every short pause in the typing. Now:
 *
 *   1. its preview is the virtual one - a few thousand elements - and shows the document: the paragraphs, the
 *      rules, the images, and at its end the plain last line;
 *   2. typing where the real document was being typed in - after </body> - shows in the preview in a moment,
 *      update after update, and the window never stands still: the longest stretch its event loop did not run
 *      in while typing is a fraction of a second;
 *   3. typing in one of its paragraphs: the same, and the paragraphs of the units next to it (a unit - its
 *      paragraph, rule and image - is one block) are the same nodes: nothing but the changed block was rendered;
 *   4. the preview follows its editor to the end of the document.
 *
 * Port PREVIEW_HTML_TEST_PORT (5398); PREVIEW_HTML_ENGINES picks the engines.
 * Run: node tests/preview-html-document-live.test.mjs
 */
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { reapOnExit } from './helpers/reap.mjs';
import { openTabMenu, seed, sleep } from './helpers/tab-side-preview-scenario.mjs';
import { hugeHtmlFixture } from './helpers/huge-html-fixture.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const req = createRequire(path.join(REPO, 'package.json'));
const PORT = Number(process.env.PREVIEW_HTML_TEST_PORT || 5398);
const ENGINES = (process.env.PREVIEW_HTML_ENGINES || 'chromium,webkit').split(',').map((s) => s.trim()).filter(Boolean);
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail !== '' ? ' | ' + String(detail).slice(0, 1200) : ''}`); if (!ok) failed++; };
if (process.env.SKIP_BROWSER_TESTS) { console.log('SKIP: SKIP_BROWSER_TESTS is set'); process.exit(0); }
let pw;
try { pw = req('playwright-core'); } catch { console.log('SKIP: playwright-core is not installed'); process.exit(0); }
const portFree = (port) => new Promise((resolve) => { const s = createServer(); s.once('error', () => resolve(false)); s.listen(port, '127.0.0.1', () => s.close(() => resolve(true))); });
if (!(await portFree(PORT))) { console.log(`SKIP: port ${PORT} is busy (PREVIEW_HTML_TEST_PORT)`); process.exit(0); }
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

const UNITS = 20000;
const fx = hugeHtmlFixture({ units: UNITS, wrapper: true, marks: 1000 });
const VIEW = '[data-testid="documents-pane-right"] [data-testid="side-preview"] .markdown-preview';
const EDITOR = '[data-testid="documents-pane-left"] .sc-editor-cm';
const RESPONSIVE = { paceFastMs: 50, paceLiveMs: 80, pacePauseMs: 200, paceCheapCostMs: 16, paceHeavyCostMs: 60, paceHeavyFactor: 8, paceHeavyCapMs: 1500 };

async function run(engine, browser) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce', colorScheme: 'light' });
  await context.addInitScript((pace) => { try { localStorage.setItem('whatsNewLastSeen', '99.0.0'); localStorage.setItem('documentsPerformance', JSON.stringify(pace)); } catch { /* storage */ } }, RESPONSIVE);
  await context.route('**/api/**', (r) => r.fulfill({ status: 404, json: { error: 'no backend in this test' } }));
  await context.route('**/socket.io/**', (r) => r.abort());
  const page = await context.newPage();
  page.setDefaultTimeout(90000);
  const errors = [];
  page.on('pageerror', (e) => { errors.push(e.message); });
  await page.goto(URL_, { waitUntil: 'load' });
  await sleep(1500);
  const ids = await seed(page, { docs: [{ key: 'page', title: 'A web page', content: fx.text }], storage: { innerSidebarVisible: 'false' } });
  await page.waitForSelector(`${EDITOR} .cm-content`, { timeout: 60000 });
  await sleep(1000);
  for (let i = 0; i < 6; i++) { const b = page.getByRole('button', { name: /^Got it!$/ }); if (await b.count()) { await b.first().click().catch(() => {}); break; } await sleep(200); }

  // ---- 1. the preview
  const t0 = Date.now();
  await openTabMenu(page, 'left', String(ids.page));
  await page.locator('[data-testid="tab-preview-other-pane"]').click();
  await page.waitForFunction((sel) => { const v = document.querySelector(sel); return v && v.querySelectorAll('p').length > 5; }, VIEW, { timeout: 90000 });
  const openMs = Date.now() - t0;
  await sleep(800);
  const shape = await page.evaluate((sel) => { const v = document.querySelector(sel); return { virtual: v.classList.contains('md-virtual'), pages: v.children.length, elements: v.getElementsByTagName('*').length, paragraphs: v.querySelectorAll('p').length, rules: v.querySelectorAll('hr').length, images: v.querySelectorAll('img').length, tags: /<\/?(html|body)\b/i.test(v.innerHTML) }; }, VIEW);
  check(`${engine}: ${fx.lines} lines of raw HTML inside <html><body> open as the virtual preview (in ${openMs} ms): ${shape.pages} pages, ${shape.elements} elements - paragraphs, rules and images of the pages near the view, and no <html> or <body> tag`, shape.virtual && shape.pages > 100 && shape.elements < 9000 && shape.paragraphs > 5 && shape.rules > 5 && shape.images > 5 && !shape.tags && openMs < 15000, JSON.stringify({ shape, openMs }));

  // ---- 2. typing after </body>, where the real document was being typed in
  const watch = () => page.evaluate((sel) => {
    window.__loop = { longest: 0, last: performance.now(), on: true };
    const tick = () => { const now = performance.now(); window.__loop.longest = Math.max(window.__loop.longest, now - window.__loop.last); window.__loop.last = now; if (window.__loop.on) setTimeout(tick, 0); };
    setTimeout(tick, 0);
    window.__updates = 0;
    if (window.__updatesWatch) window.__updatesWatch.disconnect();
    window.__updatesWatch = new MutationObserver(() => { window.__updates += 1; });
    window.__updatesWatch.observe(document.querySelector(sel), { childList: true, subtree: true, characterData: true });
  }, VIEW);
  const endWatch = () => page.evaluate(() => { window.__loop.on = false; return { longest: Math.round(window.__loop.longest), updates: window.__updates }; });
  await page.evaluate((sel) => { const s = document.querySelector(sel).editorSurface; const end = s.value.length; s.focus(); s.setSelectionRange(end, end); s.view.scrollDOM.scrollTop = s.view.scrollDOM.scrollHeight; }, EDITOR);
  await sleep(1500);
  const atEnd = await page.evaluate((sel) => { const v = document.querySelector(sel); return { end: v.scrollTop >= v.scrollHeight - v.clientHeight - 4, last: /Test\s*$/.test(v.textContent) }; }, VIEW);
  check(`${engine}: the preview follows its editor to the document's end: the plain last line ("Test") is there`, atEnd.end && atEnd.last, JSON.stringify(atEnd));
  await watch();
  await sleep(300);
  await page.evaluate(() => { window.__loop.longest = 0; window.__loop.last = performance.now(); window.__updates = 0; });
  const times = [];
  for (let i = 0; i < 5; i++) {
    const word = ` end${i}`;
    const t1 = Date.now();
    await page.keyboard.type(word, { delay: 40 });
    await page.waitForFunction(([sel, w]) => document.querySelector(sel).textContent.includes(w), [VIEW, word], { timeout: 20000, polling: 'raf' });
    times.push(Date.now() - t1);
    await sleep(400);
  }
  let typed = await endWatch();
  times.sort((a, b) => a - b);
  check(`${engine}: typing after its </body>: every word shows in the preview (median ${times[2]} ms after its first key, slowest ${times[4]} ms), and the window never stood still - the longest stretch its event loop did not run in was ${typed.longest} ms`, times[4] < 4000 && times[2] < 1500 && typed.longest < 700 && typed.updates >= 5, JSON.stringify({ times, typed }));

  // ---- 3. typing in one of its paragraphs
  const mark = `HTMLMARK-${UNITS / 2} these`;
  await page.evaluate(([sel, m]) => { const s = document.querySelector(sel).editorSurface; const at = s.value.indexOf(m) + m.length; s.view.scrollDOM.scrollTop = s.view.lineBlockAt(at).top - 60; s.focus(); s.setSelectionRange(at, at); }, [EDITOR, mark]);
  await sleep(1500);
  await page.evaluate(([sel, m]) => { const v = document.querySelector(sel); const p = Array.from(v.querySelectorAll('p')).find((x) => x.textContent.includes(m.split(' ')[0])); const all = Array.from(v.querySelectorAll('p')); const at = all.indexOf(p); window.__neighbours = p ? [all[at - 1], all[at + 1]].filter(Boolean) : []; }, [VIEW, mark]);
  await watch();
  await sleep(300);
  await page.evaluate(() => { window.__loop.longest = 0; window.__loop.last = performance.now(); window.__updates = 0; });
  await page.keyboard.type(' typed right in the page', { delay: 60 });
  await page.waitForFunction((sel) => document.querySelector(sel).textContent.includes('typed right in the page'), VIEW, { timeout: 20000 }).catch(() => {});
  typed = await endWatch();
  const inPage = await page.evaluate((sel) => ({ shown: document.querySelector(sel).textContent.includes('typed right in the page'), neighbour: window.__neighbours.length > 0 && window.__neighbours.every((x) => x.isConnected) }), VIEW);
  check(`${engine}: typing in one of its paragraphs: shown, updated ${typed.updates} times while typing, the paragraphs of the units next to it the same nodes, the longest stretch ${typed.longest} ms`, inPage.shown && inPage.neighbour && typed.updates >= 2 && typed.longest < 700, JSON.stringify({ inPage, typed }));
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
