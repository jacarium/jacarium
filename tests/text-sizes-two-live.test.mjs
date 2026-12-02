#!/usr/bin/env node
/**
 * Two text sizes, each its own slider: Interface (menus, tabs, sidebars,
 * toolbars, buttons, dialogs - the root rem, 80 to 150 %) and Documents (the
 * editor, the preview and the other reading text, 90 to 200 %)
 * (src/utils/readingAids.js, src/index.css, the shared
 * src/components/common/TextSizeControls.jsx).
 *
 * Chromium AND WebKit (Playwright, against the Vite dev server, no backend):
 *
 *   - migration, nobody's screen changes: settings stored before the two
 *     sizes - a text size with "Scale the interface too" on or off - give the
 *     same computed sizes as they did (on: the interface and the documents
 *     at that size, 200 % included; off: the interface at 100 %);
 *   - each size moves its own area only: Interface 80 % and 150 % change a
 *     tab's label and a toolbar button, not the editor's line or the
 *     preview's paragraph; Documents 90 % and 200 % change those two, not
 *     the tab or the button; both together multiply nothing;
 *   - at the extremes (Interface 80 / 150, Documents 90 / 200; a 1280 and an
 *     800 px wide window; the phone layout) the page does not scroll
 *     sideways and the tab bar, the toolbar and the rail stay inside the
 *     window;
 *   - the same controls in Settings > Accessibility and in the theme
 *     editor's Text section, one store: moving the theme editor's Interface
 *     slider with the keyboard changes the app beside it at once and the
 *     Accessibility slider shows the same value; the theme editor's Cancel
 *     does not undo a size (sizes are the device's, not the theme's);
 *   - the sizes survive a reload;
 *   - the shortcut actions exist (interface larger / smaller / reset, next
 *     to the documents' three), unbound by default like those, and step the
 *     interface size by 5 % inside 80 - 150.
 *
 * Port TEXT_SIZES_TEST_PORT (5362); TEXT_SIZES_ENGINES picks the engines.
 * Run: node tests/text-sizes-two-live.test.mjs
 */
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { reapOnExit } from './helpers/reap.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const req = createRequire(path.join(REPO, 'package.json'));
const PORT = Number(process.env.TEXT_SIZES_TEST_PORT || 5362);
const ENGINES = (process.env.TEXT_SIZES_ENGINES || 'chromium,webkit').split(',').map((s) => s.trim()).filter(Boolean);
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail !== '' ? ' | ' + String(detail).slice(0, 900) : ''}`); if (!ok) failed++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
if (process.env.SKIP_BROWSER_TESTS) { console.log('SKIP: SKIP_BROWSER_TESTS is set'); process.exit(0); }
let pw;
try { pw = req('playwright-core'); } catch { console.log('SKIP: playwright-core is not installed'); process.exit(0); }
const portFree = (port) => new Promise((resolve) => { const s = createServer(); s.once('error', () => resolve(false)); s.listen(port, '127.0.0.1', () => s.close(() => resolve(true))); });
if (!(await portFree(PORT))) { console.log(`SKIP: port ${PORT} is busy (TEXT_SIZES_TEST_PORT)`); process.exit(0); }
const browsers = {};
for (const engine of ENGINES) {
  try { browsers[engine] = await pw[engine].launch(); } catch (e) { console.log(`SKIP (${engine}): it could not start (${String(e.message).split('\n')[0]})`); }
}
if (!Object.keys(browsers).length) { console.log('SKIP: no browser engine could start'); process.exit(0); }
const vite = reapOnExit(spawn(process.execPath, [path.join(REPO, 'node_modules', 'vite', 'bin', 'vite.js'), '--port', String(PORT), '--strictPort'], { cwd: REPO, stdio: 'ignore' }));
const URL_ = `http://localhost:${PORT}/`;
let ready = false;
for (let i = 0; i < 240 && !ready; i++) { try { ready = (await fetch(URL_)).ok; } catch { await sleep(250); } }
const stop = async () => { for (const b of Object.values(browsers)) { try { await b.close(); } catch { /* gone */ } } try { vite.kill('SIGTERM'); } catch { /* gone */ } };
if (!ready) { console.log('SKIP: the Vite dev server did not come up'); await stop(); process.exit(0); }

const KEY = 'documentsReadingAids';
const DOC = '# Sizes\n\nA paragraph of ordinary text for the preview and the editor.\n\n```yaml\nkey: value\n```\n';
const near = (a, b, tol = 0.26) => Math.abs(a - b) <= tol;

async function open(browser, options, stored) {
  const context = await browser.newContext({ reducedMotion: 'reduce', ...options });
  await context.addInitScript(() => { try { localStorage.setItem('whatsNewLastSeen', '99.0.0'); localStorage.setItem('expandedDocumentCategories', JSON.stringify(['General'])); } catch { /* storage */ } });
  await context.route('**/api/**', (r) => r.fulfill({ status: 404, json: { error: 'no backend in this test' } }));
  await context.route('**/socket.io/**', (r) => r.abort());
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => { const m = String(e.message || e); if (!/Failed to fetch|\/api\/|Load failed|ResizeObserver/.test(m)) errors.push(m); });
  await page.goto(URL_, { waitUntil: 'load' }); await sleep(1200);
  await page.evaluate(async ([doc, key, value]) => {
    const { db } = await import('/src/db/database.js');
    await db.documents.clear();
    const id = await db.documents.add({ title: 'Sizes', content: doc, category: 'General', stableId: 'sid-sizes', createdAt: new Date(), updatedAt: new Date() });
    localStorage.setItem('documentOpenTabs', JSON.stringify([{ id, title: 'Sizes' }]));
    localStorage.setItem('currentDocumentId', JSON.stringify(id));
    if (value) localStorage.setItem(key, JSON.stringify(value)); else localStorage.removeItem(key);
  }, [DOC, KEY, stored || null]);
  await page.reload({ waitUntil: 'load' });
  await page.waitForSelector('.sc-editor-cm .cm-line', { timeout: 30000 });
  await sleep(900);
  for (let i = 0; i < 6; i++) { const b = page.getByRole('button', { name: /^Got it!$/ }); if (await b.count()) { await b.first().click().catch(() => {}); break; } await sleep(250); }
  return { context, page, errors };
}
// the computed sizes: the root rem, an interface label (a tab, a toolbar button, a rail button) and the reading text
const sizes = (page) => page.evaluate(() => {
  const px = (el) => (el ? parseFloat(getComputedStyle(el).fontSize) : null);
  // the open document's tab: the tab bar's label carrying its title (the innermost element with exactly that text, outside the sidebar's rows)
  const tab = Array.from(document.querySelectorAll('*')).find((e) => e.children.length === 0 && e.textContent.trim() === 'Sizes' && e.offsetParent !== null && !e.closest('.sc-row') && !e.closest('.sc-editor-cm') && !e.closest('.markdown-preview'));
  const toolbar = document.querySelector('.sc-editor-toolbar button') || document.querySelector('[role="toolbar"] button');
  const rail = document.querySelector('nav.w-16 button') || document.querySelector('nav button');
  const line = Array.from(document.querySelectorAll('.sc-editor-cm .cm-line')).find((l) => /ordinary text/.test(l.textContent));
  const para = Array.from(document.querySelectorAll('.markdown-preview p')).find((p) => /ordinary text/.test(p.textContent));
  const box = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, width: r.width, height: r.height }; };
  return { root: px(document.documentElement), tab: px(tab), toolbarBtn: toolbar ? toolbar.getBoundingClientRect().height : null, railBtn: rail ? rail.getBoundingClientRect().height : null, line: px(line), para: px(para),
    scrollX: document.documentElement.scrollWidth - window.innerWidth, vw: window.innerWidth,
    tabBar: box(tab ? tab.closest('[draggable="true"]') || tab.parentElement : null), toolbar: box(document.querySelector('.sc-editor-toolbar')), rail: box(document.querySelector('nav.w-16')),
    cls: document.documentElement.className.split(' ').filter((c) => /^ra-scale/.test(c)).join(' ') };
});
const setAids = async (page, patch) => { await page.evaluate(async (p) => { (await import('/src/utils/readingAids.js')).saveReadingAids(p); }, patch); await sleep(450); };
const inside = (s) => s.scrollX <= 1 && [s.tabBar, s.toolbar, s.rail].every((b) => !b || (b.left >= -0.5 && b.right <= s.vw + 0.5));

async function run(engine, browser) {
  // ---- migration: the same screen as before ----------------------------------------------------------------------------
  const wide = { viewport: { width: 1280, height: 820 } };
  let o = await open(browser, wide, null);
  const base = await sizes(o.page);
  check(`${engine}: the defaults: a 16 px root, the editor line at 14 px`, base.root === 16 && near(base.line, 14) && base.tab > 8, JSON.stringify(base));
  await o.context.close();
  for (const [name, stored, expectRoot, expectLine] of [
    ['a 150 % text size with "Scale the interface too" on', { textScale: 150, scaleChrome: true }, 24, 21],
    ['a 200 % text size with it on (past the interface slider\'s end: kept as it was)', { textScale: 200, scaleChrome: true }, 32, 28],
    ['a 150 % text size with it off', { textScale: 150 }, 16, 21],
    ['a 90 % text size with it off', { textScale: 90, scaleChrome: false }, 16, 12.6],
  ]) {
    o = await open(browser, wide, stored);
    const s = await sizes(o.page);
    const norm = await o.page.evaluate(async (v) => { const m = await import('/src/utils/readingAids.js'); const n = m.normalizeReadingAids(v); return [n.textScale, n.interfaceScale, 'scaleChrome' in n]; }, stored);
    check(`${engine}: migration - ${name}: the root at ${expectRoot} px, the editor line at ${expectLine} px, the tab label ${expectRoot === 16 ? 'as by default' : 'scaled with the root'} (read as text ${norm[0]} %, interface ${norm[1]} %)`,
      near(s.root, expectRoot) && near(s.line, expectLine) && near(s.tab, base.tab * expectRoot / 16, 0.4) && norm[0] === stored.textScale && norm[1] === (stored.scaleChrome ? stored.textScale : 100) && norm[2] === false, JSON.stringify({ s, norm }));
    await o.context.close();
  }

  // ---- each size moves its own area only --------------------------------------------------------------------------------
  o = await open(browser, wide, null);
  let { page } = o;
  // (the preview too, when the page has a way to show it beside the editor)
  await setAids(page, { interfaceScale: 80 });
  let s = await sizes(page);
  check(`${engine}: Interface 80 %: the root rem, the tab label and the toolbar's buttons shrink; the editor's line (and the preview) stay`, near(s.root, 12.8) && near(s.tab, base.tab * 0.8, 0.4) && s.toolbarBtn < base.toolbarBtn - 2 && near(s.line, base.line) && (base.para == null || near(s.para, base.para)) && s.cls === 'ra-scale-chrome', JSON.stringify({ s, base }));
  await setAids(page, { interfaceScale: 150 });
  s = await sizes(page);
  check(`${engine}: Interface 150 %: they grow; the editor's line stays at ${base.line} px`, near(s.root, 24) && near(s.tab, base.tab * 1.5, 0.5) && s.toolbarBtn > base.toolbarBtn + 4 && near(s.line, base.line) && (base.para == null || near(s.para, base.para)), JSON.stringify({ s, base }));
  check(`${engine}: ...and nothing leaves the window at 1280 px (no sideways scroll; the tab bar, the toolbar and the rail inside)`, inside(s), JSON.stringify(s));
  await setAids(page, { interfaceScale: 100, textScale: 200 });
  s = await sizes(page);
  check(`${engine}: Documents 200 %: the editor's line doubles (the preview with it); the tab label and the toolbar stay`, near(s.line, base.line * 2) && (base.para == null || near(s.para, base.para * 2, 0.4)) && near(s.tab, base.tab) && near(s.toolbarBtn, base.toolbarBtn, 0.6) && s.root === 16 && s.cls === '', JSON.stringify({ s, base }));
  await setAids(page, { textScale: 90 });
  s = await sizes(page);
  check(`${engine}: Documents 90 %: the line at ${Math.round(base.line * 0.9 * 10) / 10} px, the interface untouched`, near(s.line, base.line * 0.9) && near(s.tab, base.tab) && s.root === 16, JSON.stringify(s));
  for (const [i, d] of [[80, 200], [150, 90], [150, 200], [80, 90]]) {
    await setAids(page, { interfaceScale: i, textScale: d });
    s = await sizes(page);
    check(`${engine}: Interface ${i} % with Documents ${d} %: each exactly its own (root ${16 * i / 100} px, line ${Math.round(base.line * d) / 100} px), nothing outside the window`, near(s.root, 16 * i / 100) && near(s.line, base.line * d / 100, 0.3) && near(s.tab, base.tab * i / 100, 0.5) && inside(s), JSON.stringify(s));
  }
  // an 800 px wide window at the extremes
  await page.setViewportSize({ width: 800, height: 700 }); await sleep(600);
  for (const [i, d] of [[150, 200], [80, 90]]) {
    await setAids(page, { interfaceScale: i, textScale: d });
    s = await sizes(page);
    check(`${engine}: an 800 px wide window, Interface ${i} % / Documents ${d} %: no sideways scroll, the bars inside the window`, inside(s), JSON.stringify(s));
  }
  await page.setViewportSize({ width: 1280, height: 820 }); await sleep(400);

  // ---- one store, two places; persistence -------------------------------------------------------------------------------
  await setAids(page, { interfaceScale: 100, textScale: 100 });
  await page.evaluate(async () => { (await import('/src/utils/openThemeEditor.js')).openThemeEditor(); });
  await page.locator('[data-testid="theme-editor-panel"] [data-testid="te-text-sizes"]').waitFor({ timeout: 10000 });
  const slider = page.locator('[data-testid="theme-editor-panel"] #te-interface-scale');
  await slider.focus();
  for (let k = 0; k < 2; k++) { await slider.focus(); await page.keyboard.press('ArrowLeft'); await sleep(800); }
  s = await sizes(page);
  const storedNow = await page.evaluate((key) => JSON.parse(localStorage.getItem(key) || '{}'), KEY);
  check(`${engine}: the theme editor's Text section: two presses of Arrow Left on the Interface slider make it 90 % - on the app beside it at once (root 14.4 px), stored with the reading aids`, near(s.root, 14.4) && storedNow.interfaceScale === 90 && near(s.line, base.line), JSON.stringify({ root: s.root, storedNow }));
  const docSlider = page.locator('[data-testid="theme-editor-panel"] #te-text-scale');
  await docSlider.focus(); await page.keyboard.press('ArrowRight'); await sleep(700);
  s = await sizes(page);
  check(`${engine}: ...and Arrow Right on its Documents slider makes the editor's line 105 %`, near(s.line, base.line * 1.05, 0.2) && near(s.root, 14.4), JSON.stringify(s));
  await page.locator('[data-testid="theme-editor-panel"] [data-testid="theme-editor-cancel"]').click(); await sleep(500);
  s = await sizes(page);
  check(`${engine}: the theme editor's Cancel does not undo a size (the device's, not the theme's)`, near(s.root, 14.4) && near(s.line, base.line * 1.05, 0.2), JSON.stringify(s));
  await page.evaluate(async () => { (await import('/src/utils/openSettings.js')).openAppSettings('accessibility'); });
  await page.locator('[data-testid="settings-modal"] [data-testid="ra-text-sizes"]').waitFor({ timeout: 15000 }); await sleep(400);
  const acc = await page.evaluate(() => { const v = (id) => { const e = document.querySelector(`[data-testid="settings-modal"] #${id}`); return e ? (e.value ?? e.getAttribute('aria-valuenow')) : null; }; return { i: v('ra-interface-scale'), d: v('ra-text-scale'), toggle: !!document.querySelector('[data-testid="ra-scale-chrome"]') }; });
  check(`${engine}: Settings > Accessibility shows the same two values (90 and 105) in the same controls; the old "Scale the interface too" toggle is gone`, Number(acc.i) === 90 && Number(acc.d) === 105 && acc.toggle === false, JSON.stringify(acc));
  await page.locator('[data-testid="settings-modal"] #ra-interface-scale').focus(); await page.keyboard.press('ArrowRight'); await sleep(800);
  s = await sizes(page);
  check(`${engine}: moving the Accessibility slider changes the same setting (95 %: root 15.2 px)`, near(s.root, 15.2) && (await page.evaluate((key) => JSON.parse(localStorage.getItem(key) || '{}').interfaceScale, KEY)) === 95, JSON.stringify(s.root));
  await page.keyboard.press('Escape'); await sleep(300);
  await page.reload({ waitUntil: 'load' });
  await page.waitForSelector('.sc-editor-cm .cm-line', { timeout: 30000 }); await sleep(900);
  s = await sizes(page);
  check(`${engine}: both sizes survive a reload (root 15.2 px, the line at 105 %)`, near(s.root, 15.2) && near(s.line, base.line * 1.05, 0.2), JSON.stringify(s));

  // ---- the shortcut actions ------------------------------------------------------------------------------------------
  const sc = await page.evaluate(async () => {
    const R = await import('/src/shortcuts/registry.js'); const m = await import('/src/utils/readingAids.js');
    const acts = (R.ACTIONS || R.default || []).filter((a) => /^reading\.(interface|text)(Larger|Smaller|Reset)$/.test(a.id));
    return { ids: acts.map((a) => a.id).sort(), unbound: acts.every((a) => R.defaultChord(a, 'mac') === null && R.defaultChord(a, 'other') === null),
      steps: [m.stepInterfaceScale({ interfaceScale: 100 }, 1), m.stepInterfaceScale({ interfaceScale: 100 }, -1), m.stepInterfaceScale({ interfaceScale: 150 }, 1), m.stepInterfaceScale({ interfaceScale: 80 }, -1), m.stepInterfaceScale({ interfaceScale: 200 }, -1)] };
  });
  check(`${engine}: the shortcut actions: interface larger / smaller / reset next to the documents' three, all unbound by default; a step is 5 % inside 80 - 150`, sc.ids.join() === 'reading.interfaceLarger,reading.interfaceReset,reading.interfaceSmaller,reading.textLarger,reading.textReset,reading.textSmaller' && sc.unbound && sc.steps.join() === '105,95,150,80,145', JSON.stringify(sc));
  check(`${engine}: no page error`, o.errors.length === 0, o.errors.join(' || '));
  await o.context.close();

  // ---- the phone layout at the extremes ------------------------------------------------------------------------------------
  o = await open(browser, { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, hasTouch: true, isMobile: true }, null);
  page = o.page;
  for (const [i, d] of [[80, 90], [150, 200]]) {
    await setAids(page, { interfaceScale: i, textScale: d });
    const m = await page.evaluate(() => ({ scrollX: document.documentElement.scrollWidth - window.innerWidth, root: parseFloat(getComputedStyle(document.documentElement).fontSize), nav: (() => { const n = document.querySelector('.sc-mobile-nav, nav'); if (!n) return null; const r = n.getBoundingClientRect(); return [r.left, r.right, window.innerWidth]; })(), mobile: document.documentElement.getAttribute('data-mobile') }));
    check(`${engine} phone: Interface ${i} % / Documents ${d} %: the page does not scroll sideways, the navigation bar inside the screen`, m.mobile === 'true' && m.scrollX <= 1 && near(m.root, 16 * i / 100) && (!m.nav || (m.nav[0] >= -0.5 && m.nav[1] <= m.nav[2] + 0.5)), JSON.stringify(m));
  }
  check(`${engine} phone: no page error`, o.errors.length === 0, o.errors.join(' || '));
  await o.context.close();
}

try {
  for (const [engine, browser] of Object.entries(browsers)) await run(engine, browser);
} catch (e) {
  check('the run completed', false, e && e.stack ? e.stack.split('\n').slice(0, 5).join(' ') : String(e));
} finally {
  await stop();
}
console.log(`\n${failed ? failed + ' check(s) failed' : 'All checks passed'}`);
process.exit(failed ? 1 : 0);
