#!/usr/bin/env node
/**
 * Settings > Performance in real engines - Chromium and WebKit, the app served by Vite, documents generated
 * here (tests/helpers/preview-perf-fixture.mjs):
 *
 *   1. the category: "Documents and preview" above the existing Diagnostics setting - a three-way "Preview
 *      update speed" (Balanced), two switches (on), "Large document mode starts at" (500000 lines), a folded
 *      "Advanced" section, "Reset to defaults" (nothing to reset); with the defaults nothing is stored;
 *   2. a speed chosen is stored and shown; the Advanced section holds the numbers, each with its unit, its
 *      default and its range; one of them changed by hand makes the speed "custom"; a number out of its range
 *      is brought to the bound when the field is left, an emptied field goes back to the default;
 *   3. Reset puts everything back and empties the store; a change is still there after the page is reloaded;
 *   4. LIVE: with a 2,000-line document's preview open beside its editor, lowering "Show only what is on screen
 *      from" to 300 blocks makes that preview virtual at once - no reopening - and Reset makes it whole again;
 *   5. "Live side preview while typing" off: nothing in the preview moves while typing, it follows at the
 *      pause; on: it follows while typing;
 *   6. "Use a background thread for large documents" off: a 180,000-line document's preview opens with no
 *      worker (lexed in the window); on: a worker is started;
 *   7. the phone layout: the category fits the screen - nothing wider than it, every control reachable.
 *
 * Port PERFORMANCE_SETTINGS_TEST_PORT (5394); PERFORMANCE_SETTINGS_ENGINES picks the engines.
 * Run: node tests/performance-settings-live.test.mjs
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
const PORT = Number(process.env.PERFORMANCE_SETTINGS_TEST_PORT || 5394);
const ENGINES = (process.env.PERFORMANCE_SETTINGS_ENGINES || 'chromium,webkit').split(',').map((s) => s.trim()).filter(Boolean);
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail !== '' ? ' | ' + String(detail).slice(0, 1200) : ''}`); if (!ok) failed++; };
if (process.env.SKIP_BROWSER_TESTS) { console.log('SKIP: SKIP_BROWSER_TESTS is set'); process.exit(0); }
let pw;
try { pw = req('playwright-core'); } catch { console.log('SKIP: playwright-core is not installed'); process.exit(0); }
const portFree = (port) => new Promise((resolve) => { const s = createServer(); s.once('error', () => resolve(false)); s.listen(port, '127.0.0.1', () => s.close(() => resolve(true))); });
if (!(await portFree(PORT))) { console.log(`SKIP: port ${PORT} is busy (PERFORMANCE_SETTINGS_TEST_PORT)`); process.exit(0); }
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

const KEY = 'documentsPerformance';
const mid = previewPerfFixture({ sections: 40 });
const long = previewPerfFixture({ sections: 4000 });
const VIEW = '[data-testid="documents-pane-right"] [data-testid="side-preview"] .markdown-preview';
const EDITOR = '[data-testid="documents-pane-left"] .sc-editor-cm';
const DOCS = '[data-testid="performance-documents"]';
const stored = (page) => page.evaluate((k) => { const raw = localStorage.getItem(k); return raw === null ? null : JSON.parse(raw); }, KEY);
// (the "What's New" window comes up over a freshly loaded page: sent away, so it covers nothing)
const settle = async (page) => { for (let i = 0; i < 8; i++) { const b = page.getByRole('button', { name: /^Got it!$/ }); if (await b.count()) { await b.first().click().catch(() => {}); await sleep(300); break; } await sleep(200); } };
const openSettings = async (page) => {
  await settle(page);
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('openAppSettings', { detail: { tab: 'performance' } })));
  await page.waitForSelector(DOCS, { timeout: 20000 });
  await sleep(300);
};
const closeSettings = async (page) => {
  await page.keyboard.press('Escape');
  await page.waitForSelector('[data-testid="settings-modal"]', { state: 'detached', timeout: 10000 }).catch(() => {});
  await sleep(200);
};
const advanced = async (page, open = true) => {
  const isOpen = await page.evaluate(() => document.querySelector('[data-testid="performance-advanced"]')?.getAttribute('data-open') === 'true');
  if (isOpen !== open) await page.locator('[data-testid="performance-advanced-toggle"]').click();
  await sleep(150);
};
const setNumber = async (page, id, value, how = 'blur') => {
  const input = page.locator(`[data-testid="performance-${id}"]`);
  await input.fill(String(value));
  if (how === 'enter') await input.press('Enter'); else await input.blur();
  await sleep(250);
  return input.inputValue();
};
const view = (page) => page.evaluate(() => {
  const root = document.querySelector('[data-testid="performance-documents"]');
  const pressed = Array.from(root.querySelectorAll('[data-testid="performance-preview-speed"] button')).filter((b) => b.getAttribute('aria-pressed') === 'true').map((b) => b.textContent.trim());
  const sw = (id) => root.querySelector(`[data-testid="${id}"]`)?.getAttribute('aria-checked');
  return {
    speeds: Array.from(root.querySelectorAll('[data-testid="performance-preview-speed"] button')).map((b) => b.textContent.trim()), pressed,
    live: sw('performance-live-side'), thread: sw('performance-background-thread'),
    lines: root.querySelector('[data-testid="performance-largeDocumentLines"]')?.value,
    advancedOpen: root.querySelector('[data-testid="performance-advanced"]')?.getAttribute('data-open'),
    advancedHidden: document.getElementById('performance-advanced')?.hidden,
    resetDisabled: root.querySelector('[data-testid="performance-reset"]')?.disabled,
    changedNote: !!root.querySelector('[data-testid="performance-changed"]'),
    diagnostics: !!document.querySelector('[data-testid="performance-section"]'),
    order: Array.from(document.querySelectorAll('[data-testid="performance-documents"], [data-testid="performance-section"]')).map((el) => el.getAttribute('data-testid')),
    tab: document.querySelector('[data-testid="settings-modal"] [role="tab"][aria-selected="true"]')?.textContent.trim(),
  };
});

async function open(browser, { docs, openKeys, viewport = { width: 1440, height: 900 }, extra = {} }) {
  const context = await browser.newContext({ viewport, reducedMotion: 'reduce', colorScheme: 'light', ...extra });
  await context.addInitScript(() => { try { localStorage.setItem('whatsNewLastSeen', '99.0.0'); } catch { /* storage */ } });
  await context.route('**/api/**', (r) => r.fulfill({ status: 404, json: { error: 'no backend in this test' } }));
  await context.route('**/socket.io/**', (r) => r.abort());
  const page = await context.newPage();
  page.setDefaultTimeout(90000);
  const errors = [];
  page.on('pageerror', (e) => { errors.push(e.message); });
  const workers = { started: 0, urls: [] };
  page.on('worker', (w) => { workers.started += 1; workers.urls.push(w.url()); });
  await page.goto(URL_, { waitUntil: 'load' });
  await sleep(1500);
  const ids = await seed(page, { docs, open: openKeys, storage: { innerSidebarVisible: 'false' } });
  await sleep(1200);
  return { context, page, errors, ids, workers };
}
const openSide = async (page, id) => {
  await openTabMenu(page, 'left', String(id));
  await page.locator('[data-testid="tab-preview-other-pane"]').click();
  await page.waitForFunction((sel) => { const v = document.querySelector(sel); return v && v.querySelectorAll('p[data-source-line]').length > 20; }, VIEW, { timeout: 90000 });
  await sleep(600);
};
const isVirtual = (page) => page.evaluate((sel) => { const v = document.querySelector(sel); return { virtual: v.classList.contains('md-virtual'), elements: v.getElementsByTagName('*').length, pages: v.querySelectorAll(':scope > .md-page').length }; }, VIEW);

async function run(engine, browser) {
  // ---- 1-5. a 2,000-line document
  let { context, page, errors, ids } = await open(browser, { docs: [{ key: 'mid', title: 'Mid runbook', content: mid.text }], openKeys: ['mid'] });
  await page.waitForSelector(`${EDITOR} .cm-content`, { timeout: 60000 });
  await openSettings(page);
  let v = await view(page);
  check(`${engine}: Settings > Performance: "Documents and preview" above the Diagnostics setting; Preview update speed ${v.speeds.join(' / ')} with ${v.pressed.join()} chosen; both switches on; large documents from ${v.lines} lines; Advanced folded; nothing to reset; nothing stored`, v.tab === 'Performance' && v.order.join() === 'performance-documents,performance-section' && v.speeds.join() === 'Responsive,Balanced,Battery saver' && v.pressed.join() === 'Balanced' && v.live === 'true' && v.thread === 'true' && v.lines === '500000' && v.advancedOpen === 'false' && v.advancedHidden === true && v.resetDisabled === true && !v.changedNote && (await stored(page)) === null, JSON.stringify(v));

  // ---- 2. a speed, the numbers
  await page.locator('[data-testid="performance-preview-speed"] button', { hasText: 'Battery saver' }).click();
  await sleep(250);
  v = await view(page);
  let s = await stored(page);
  check(`${engine}: Battery saver chosen: shown as chosen, stored (the fastest update every ${s?.paceFastMs} ms, a ${s?.pacePauseMs} ms pause), Reset available`, v.pressed.join() === 'Battery saver' && s?.paceFastMs === 200 && s?.pacePauseMs === 600 && s?.paceHeavyCostMs === 25 && v.resetDisabled === false && v.changedNote, JSON.stringify({ v, s }));
  await advanced(page, true);
  const rows = await page.evaluate(() => Array.from(document.querySelectorAll('#performance-advanced [data-testid^="performance-row-"]')).map((row) => ({ id: row.getAttribute('data-testid').replace('performance-row-', ''), label: row.querySelector('label')?.textContent.trim(), value: row.querySelector('input')?.value, text: row.textContent, labelled: row.querySelector('label')?.getAttribute('for') === row.querySelector('input')?.id, visible: row.getBoundingClientRect().height > 0 })));
  const groups = await page.evaluate(() => Array.from(document.querySelectorAll('#performance-advanced .sc-group > p')).map((p) => p.textContent.trim()));
  check(`${engine}: Advanced unfolds: ${rows.length} numbers in ${groups.length} groups (${groups.join(', ')}), each a labelled field with its unit, its default, its range and when it applies - showing Battery saver's pace`, rows.length === 18 && groups.join() === 'Large documents,Preview of a long document,Side preview pace,Other' && rows.every((r) => r.label && r.labelled && r.visible && /Default [\d,.]+/.test(r.text) && /[\d,.]+ to [\d,.]+\./.test(r.text) && /Applies (at once|to previews opened from now on)\./.test(r.text)) && rows.find((r) => r.id === 'paceFastMs').value === '200' && rows.find((r) => r.id === 'virtualFromBlocks').value === '3000' && /\(changed\)/.test(rows.find((r) => r.id === 'paceFastMs').text) && !/\(changed\)/.test(rows.find((r) => r.id === 'virtualFromBlocks').text), JSON.stringify({ groups, n: rows.length, sample: rows.slice(0, 2) }));
  await setNumber(page, 'paceFastMs', 123);
  v = await view(page);
  const hint = await page.evaluate(() => document.querySelector('[data-testid="performance-row-speed"]').textContent);
  check(`${engine}: a pace number changed by hand (123 ms): none of the three speeds is chosen and the hint says Custom`, v.pressed.length === 0 && /Custom/.test(hint) && (await stored(page)).paceFastMs === 123, JSON.stringify({ v, hint }));
  const tooBig = await setNumber(page, 'pageBlocks', 99999, 'enter');
  const tooSmall = await setNumber(page, 'maxFilledPages', 1);
  const emptied = await setNumber(page, 'bufferViews', '');
  s = await stored(page);
  check(`${engine}: a number out of its range goes to the bound when the field is left or Enter is pressed (99999 blocks -> ${tooBig}; 1 step -> ${tooSmall}); an emptied field goes back to its default (${emptied})`, tooBig === '500' && s.pageBlocks === 500 && tooSmall === '6' && s.maxFilledPages === 6 && emptied === '1.5' && s.bufferViews === 1.5, JSON.stringify({ tooBig, tooSmall, emptied, s }));

  // ---- 3. reset, and across a reload
  await page.locator('[data-testid="performance-reset"]').click();
  await sleep(300);
  v = await view(page);
  const afterReset = await page.evaluate(() => ({ fast: document.querySelector('[data-testid="performance-paceFastMs"]').value, pages: document.querySelector('[data-testid="performance-pageBlocks"]').value }));
  check(`${engine}: Reset to defaults: Balanced again, every number its default, nothing stored, nothing left to reset`, v.pressed.join() === 'Balanced' && afterReset.fast === '80' && afterReset.pages === '100' && (await stored(page)) === null && v.resetDisabled === true && !v.changedNote, JSON.stringify({ v, afterReset }));
  await setNumber(page, 'largeDocumentLines', 250000);
  await page.locator('[data-testid="performance-live-side"]').click();
  await sleep(250);
  await page.reload({ waitUntil: 'load' });
  await page.waitForSelector(`${EDITOR} .cm-content`, { timeout: 60000 });
  await sleep(1000);
  await openSettings(page);
  v = await view(page);
  check(`${engine}: after the page is reloaded the changes are still there (large documents from ${v.lines} lines, live side preview off)`, v.lines === '250000' && v.live === 'false' && v.resetDisabled === false, JSON.stringify(v));
  await page.locator('[data-testid="performance-reset"]').click();
  await sleep(250);
  await closeSettings(page);

  // ---- 4. live: the preview turns virtual, and back
  await openSide(page, ids.mid);
  const whole = await isVirtual(page);
  await openSettings(page);
  await advanced(page, true);
  await setNumber(page, 'virtualFromBlocks', 300, 'enter');
  await page.waitForFunction((sel) => document.querySelector(sel).classList.contains('md-virtual'), VIEW, { timeout: 8000 }).catch(() => {});
  const lowered = await isVirtual(page);
  check(`${engine}: live - the 2,000-line document's preview holds the whole document (${whole.elements} elements); "Show only what is on screen from" lowered to 300 blocks: the open preview turns virtual at once (${lowered.pages} pages, ${lowered.elements} elements)`, whole.virtual === false && whole.elements > 3000 && lowered.virtual === true && lowered.pages >= 5 && lowered.elements < whole.elements, JSON.stringify({ whole, lowered }));
  await page.locator('[data-testid="performance-reset"]').click();
  await page.waitForFunction((sel) => !document.querySelector(sel).classList.contains('md-virtual'), VIEW, { timeout: 8000 }).catch(() => {});
  const back = await isVirtual(page);
  check(`${engine}: ... Reset: whole again (${back.elements} elements), the same document`, back.virtual === false && back.elements === whole.elements && await page.evaluate((sel) => document.querySelector(sel).textContent.includes('ENDMARK'), VIEW), JSON.stringify(back));
  await closeSettings(page);

  // ---- 5. live side preview while typing
  const typing = async () => {
    await page.evaluate(([esel, vsel]) => {
      const surface = document.querySelector(esel).editorSurface; const at = surface.value.indexOf('EDITMARK-20-2') + 'EDITMARK-20-2'.length; surface.focus(); surface.setSelectionRange(at, at);
      window.__updates = 0;
      if (window.__updatesWatch) window.__updatesWatch.disconnect();
      window.__updatesWatch = new MutationObserver(() => { window.__updates += 1; });
      window.__updatesWatch.observe(document.querySelector(vsel), { childList: true, subtree: true, characterData: true });
    }, [EDITOR, VIEW]);
    await sleep(700);
    await page.evaluate(() => { window.__updates = 0; });
    await page.keyboard.type(' typing on and on and on', { delay: 90 });
    const during = await page.evaluate(() => window.__updates);
    await sleep(1500);
    return { during, after: await page.evaluate(() => window.__updates) };
  };
  const liveOn = await typing();
  await openSettings(page);
  await page.locator('[data-testid="performance-live-side"]').click();
  await sleep(250);
  await closeSettings(page);
  const liveOff = await typing();
  check(`${engine}: "Live side preview while typing" on: the preview is updated while typing (${liveOn.during} times); off: not once while typing (${liveOff.during}), and it follows at the pause (${liveOff.after})`, liveOn.during >= 3 && liveOff.during === 0 && liveOff.after >= 1 && await page.evaluate((sel) => document.querySelector(sel).textContent.includes('typing on and on and on typing on and on and on'), VIEW), JSON.stringify({ liveOn, liveOff }));
  check(`${engine}: no page error`, errors.length === 0, errors.join(' || '));
  await context.close();

  // ---- 6. the background thread
  let workers;
  ({ context, page, errors, ids, workers } = await open(browser, { docs: [{ key: 'long', title: 'Long runbook', content: long.text }], openKeys: ['long'] }));
  await page.waitForSelector(`${EDITOR} .cm-content`, { timeout: 90000 });
  await openSettings(page);
  await page.locator('[data-testid="performance-background-thread"]').click();
  await sleep(250);
  check(`${engine}: "Use a background thread for large documents" switched off: stored`, (await stored(page))?.backgroundThread === false && (await view(page)).thread === 'false');
  await closeSettings(page);
  await openSide(page, ids.long);
  const offState = { started: workers.started, ...(await isVirtual(page)) };
  check(`${engine}: off: the ${long.lines}-line document's preview opens (virtual) with no worker - it is read in the window`, offState.started === 0 && offState.virtual === true, JSON.stringify(offState));
  await openSettings(page);
  await page.locator('[data-testid="performance-background-thread"]').click();
  await sleep(250);
  await closeSettings(page);
  // a preview opened from now on: the page reloaded, the side preview comes back and opens again
  await page.reload({ waitUntil: 'load' });
  await page.waitForSelector(`${EDITOR} .cm-content`, { timeout: 90000 });
  await sleep(1500);
  if (!(await page.locator(VIEW).count())) await openSide(page, ids.long);
  await page.waitForFunction((sel) => { const el = document.querySelector(sel); return el && el.querySelectorAll('p[data-source-line]').length > 20; }, VIEW, { timeout: 90000 });
  for (let i = 0; i < 20 && workers.started === 0; i++) await sleep(250);
  check(`${engine}: on again: the next opening of that preview starts the worker (${workers.urls.map((u) => u.split('/').pop().split('?')[0]).join(', ')})`, workers.started >= 1 && workers.urls.some((u) => /previewLexWorker/.test(u)) && (await isVirtual(page)).virtual === true && errors.length === 0, JSON.stringify({ workers, errors }));
  await context.close();

  // ---- 7. the phone layout
  ({ context, page, errors } = await open(browser, { docs: [{ key: 'mid', title: 'Mid runbook', content: mid.text }], openKeys: ['mid'], viewport: { width: 390, height: 800 }, extra: { hasTouch: true, isMobile: engine !== 'webkit' ? true : undefined, deviceScaleFactor: 2 } }));
  await sleep(800);
  await openSettings(page);
  await advanced(page, true);
  const phone = await page.evaluate(() => {
    const body = document.querySelector('[data-testid="settings-body"]');
    const root = document.querySelector('[data-testid="performance-documents"]');
    const wide = Array.from(root.querySelectorAll('*')).filter((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && (r.right > window.innerWidth + 1 || r.left < -1); }).map((el) => `${el.tagName}.${String(el.className).slice(0, 40)}`);
    const seg = root.querySelector('[data-testid="performance-preview-speed"]').getBoundingClientRect();
    const input = root.querySelector('[data-testid="performance-virtualFromBlocks"]').getBoundingClientRect();
    return { mobile: document.documentElement.getAttribute('data-mobile') === 'true', width: window.innerWidth, bodyOverflow: body ? body.scrollWidth - body.clientWidth : null, pageOverflow: document.documentElement.scrollWidth - window.innerWidth, wide: wide.slice(0, 5), seg: Math.round(seg.right), input: Math.round(input.right), inputWidth: Math.round(input.width) };
  });
  if (!phone.mobile) console.log(`INFO (${engine}): this engine reports no coarse pointer under emulation - checked as a 390 px wide window`);
  check(`${engine}: at 390 px (${phone.mobile ? 'the phone layout' : 'a narrow window'}) the category fits: nothing wider than the screen, the speed choice and the number fields inside it`, phone.bodyOverflow <= 1 && phone.pageOverflow <= 1 && phone.wide.length === 0 && phone.seg <= phone.width && phone.input <= phone.width && phone.inputWidth >= 80, JSON.stringify(phone));
  await page.locator('[data-testid="performance-preview-speed"] button', { hasText: 'Responsive' }).click();
  await sleep(250);
  const tapped = await setNumber(page, 'maxFilledPages', 40);
  check(`${engine}: ... and works there: a speed chosen, a number changed (${tapped}), Reset`, (await stored(page))?.paceFastMs === 50 && tapped === '40' && (await stored(page)).maxFilledPages === 40 && (await page.locator('[data-testid="performance-reset"]').click(), await sleep(250), (await stored(page)) === null) && errors.length === 0, JSON.stringify({ tapped, errors }));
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
