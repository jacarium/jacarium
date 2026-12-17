#!/usr/bin/env node
/**
 * A document's preview in the other pane, from its tab's context menu
 * (src/utils/sidePreview.js, src/components/features/documents/SidePreviewPane.jsx,
 * src/components/DocumentsPage.jsx), in Chromium AND WebKit (Playwright
 * against the Vite dev server, no backend):
 *
 *   - a left tab's menu offers "Preview in Right Pane", a right tab's
 *     "Preview in Left Pane", right after "Preview" (the shared
 *     ContextMenuItem); the other items are as they were;
 *   - choosing it opens the split when it is not open and shows the
 *     document's rendered preview as a tab of the other pane - the same HTML
 *     the toolbar's Preview renders - leaving both panes' own tabs alone;
 *   - typing in the editor pane updates it while it is typed - a short
 *     document and a long one alike; scrolling the editor scrolls it (one
 *     direction only);
 *   - choosing it again shows and focuses the existing preview, never a
 *     second tab;
 *   - the lifecycle: closing the document's tab, or deleting the document,
 *     closes its preview (and the split with the last one); a rename keeps
 *     it, under the new name; a reload restores it;
 *   - the toolbar's Preview button and the menu's "Preview" do exactly what
 *     they did: the preview in place of the editor, in the same pane - with
 *     no split, and beside a side preview;
 *   - in a narrow window and in the phone layout the item is not offered,
 *     and the phone layout shows no stored side preview.
 *
 * The steps are in tests/helpers/tab-side-preview-scenario.mjs (shared with
 * tests/tab-side-preview-electron.test.mjs). Synthetic documents only.
 * Port TAB_SIDE_PREVIEW_TEST_PORT (5364); TAB_SIDE_PREVIEW_ENGINES picks the
 * engines.
 * Run: node tests/tab-side-preview-live.test.mjs
 */
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { reapOnExit } from './helpers/reap.mjs';
import { openTabMenu, paceScenario, runScenario, seed, sleep, state, toolbarPreviewUnchanged } from './helpers/tab-side-preview-scenario.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const req = createRequire(path.join(REPO, 'package.json'));
const PORT = Number(process.env.TAB_SIDE_PREVIEW_TEST_PORT || 5364);
const ENGINES = (process.env.TAB_SIDE_PREVIEW_ENGINES || 'chromium,webkit').split(',').map((s) => s.trim()).filter(Boolean);
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail !== '' ? ' | ' + String(detail).slice(0, 1200) : ''}`); if (!ok) failed++; };
if (process.env.SKIP_BROWSER_TESTS) { console.log('SKIP: SKIP_BROWSER_TESTS is set'); process.exit(0); }
let pw;
try { pw = req('playwright-core'); } catch { console.log('SKIP: playwright-core is not installed'); process.exit(0); }
const portFree = (port) => new Promise((resolve) => { const s = createServer(); s.once('error', () => resolve(false)); s.listen(port, '127.0.0.1', () => s.close(() => resolve(true))); });
if (!(await portFree(PORT))) { console.log(`SKIP: port ${PORT} is busy (TAB_SIDE_PREVIEW_TEST_PORT)`); process.exit(0); }
const browsers = {};
for (const engine of ENGINES) {
  try { browsers[engine] = await pw[engine].launch(); } catch (e) { console.log(`SKIP (${engine}): it could not start (${String(e.message).split('\n')[0]})`); }
}
if (!Object.keys(browsers).length) { console.log('SKIP: no browser engine could start'); process.exit(0); }
// (the dev server is this test's own child: stopped through its handle below, and with this process however it ends)
const vite = reapOnExit(spawn(process.execPath, [path.join(REPO, 'node_modules', 'vite', 'bin', 'vite.js'), '--port', String(PORT), '--strictPort'], { cwd: REPO, stdio: 'ignore' }));
const URL_ = `http://localhost:${PORT}/`;
const BLANK_URL = `${URL_}__blank-for-storage`;   // an empty page of the app's origin (answered by the test, never by the dev server)
let ready = false;
for (let i = 0; i < 240 && !ready; i++) { try { ready = (await fetch(URL_)).ok; } catch { await sleep(250); } }
const stop = async () => { for (const b of Object.values(browsers)) { try { await b.close(); } catch { /* gone */ } } try { vite.kill('SIGTERM'); } catch { /* gone */ } };
if (!ready) { console.log('SKIP: the Vite dev server did not come up'); await stop(); process.exit(0); }

async function open(browser, contextOptions) {
  const context = await browser.newContext({ reducedMotion: 'reduce', colorScheme: 'light', ...contextOptions });
  await context.addInitScript(() => { try { localStorage.setItem('whatsNewLastSeen', '99.0.0'); } catch { /* storage */ } });
  await context.route('**/api/**', (r) => r.fulfill({ status: 404, json: { error: 'no backend in this test' } }));
  await context.route('**/socket.io/**', (r) => r.abort());
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => { errors.push(`${e.message}\n${(e.stack || '').split('\n').slice(0, 6).join('\n')}`); });
  page.on('console', (m) => { if (m.type() === 'error') { const t = m.text(); if (/Maximum update depth|Cannot update a component|Rendered (more|fewer) hooks|Each child in a list/.test(t)) errors.push(t.slice(0, 600)); } });
  await page.goto(URL_, { waitUntil: 'load' });
  await sleep(1500);
  return { context, page, errors };
}

try {
  for (const [engine, browser] of Object.entries(browsers)) {
    // 1. the desktop layout: the whole scenario
    let { context, page, errors } = await open(browser, { viewport: { width: 1440, height: 900 } });
    const ids = await seed(page);
    await runScenario(engine, page, check, ids);
    check(`${engine}: no page error, no React error`, errors.length === 0, errors.join(' || '));
    await context.close();

    // 1b. the pace: a short document live while typing, a long one after the pause
    ({ context, page, errors } = await open(browser, { viewport: { width: 1440, height: 900 } }));
    await paceScenario(engine, page, check);
    check(`${engine}, pace: no page error, no React error`, errors.length === 0, errors.join(' || '));
    await context.close();

    // 2. a narrow window (a desktop pointer, narrower than the md line): the tabs and their menu are there, the item is not
    ({ context, page, errors } = await open(browser, { viewport: { width: 700, height: 800 } }));
    const narrowIds = await seed(page, { storage: { innerSidebarVisible: 'false' } });
    let s = await state(page);
    check(`${engine}, narrow window: the desktop layout with its tab strip (not the phone layout)`, !s.mobile && !!s.left && s.left.documentTabs.length === 4, JSON.stringify({ mobile: s.mobile, tabs: s.left && s.left.documentTabs }));
    const labels = await openTabMenu(page, 'left', String(narrowIds.alpha));
    check(`${engine}, narrow window: the tab menu has "Preview" and no "Preview in ... Pane"`, !!labels && labels.includes('Preview') && !labels.some((l) => /^Preview in /.test(l)) && (await page.locator('[data-testid="tab-preview-other-pane"]').count()) === 0, JSON.stringify(labels));
    await page.keyboard.press('Escape'); await page.mouse.click(4, 4); await sleep(150);
    await toolbarPreviewUnchanged(`${engine}, narrow window, toolbar Preview`, page, check, 'left');
    // widened again, the item is back
    await page.setViewportSize({ width: 1280, height: 800 }); await sleep(400);
    const wide = await openTabMenu(page, 'left', String(narrowIds.alpha));
    check(`${engine}: the same window made wide again offers the item`, !!wide && wide.includes('Preview in Right Pane'), JSON.stringify(wide));
    check(`${engine}, narrow window: no page error, no React error`, errors.length === 0, errors.join(' || '));
    await context.close();

    // 3. the phone layout (a browser on a phone: narrow AND a coarse pointer): no tab strip, no item, no stored side preview shown
    ({ context, page, errors } = await open(browser, { viewport: { width: 390, height: 800 }, hasTouch: true, isMobile: engine !== 'webkit' ? true : undefined, deviceScaleFactor: 2 }));
    const coarse = await page.evaluate(() => window.matchMedia('(pointer: coarse)').matches);
    if (!coarse) {
      console.log(`SKIP (${engine}): this engine reports no coarse pointer under emulation - the phone layout cannot be reached here`);
    } else {
      const phoneIds = await seed(page);
      // a side preview stored by the desktop layout of the same browser profile must not be shown on the phone
      // (it is stored while no page of the app is open, from an empty page of the same origin: written under a
      // running page and followed by a reload, it was sometimes lost to that page - Chromium can drop the
      // emulated coarse pointer from a page as its reload begins, the page is in the desktop layout for its last
      // moment and stores the side previews it holds, none, over the value written here)
      await context.route(BLANK_URL, (r) => r.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>blank</title>' }));
      await page.goto(BLANK_URL, { waitUntil: 'load' });
      await page.evaluate((id) => localStorage.setItem('documentSidePreviews', JSON.stringify({ left: { ids: [], active: null, over: null }, right: { ids: [id], active: id, over: null } })), phoneIds.alpha);
      await page.goto(URL_, { waitUntil: 'load' });
      // the phone layout is up once it shows the open document in its editor
      const up = await page.waitForFunction(() => {
        const cm = document.querySelector('.sc-editor-cm');
        return document.documentElement.getAttribute('data-mobile') === 'true' && !!cm && !!cm.editorSurface && cm.editorSurface.value.length > 0;
      }, null, { timeout: 60000 }).then(() => true, () => false);
      if (!up) check(`${engine}, phone layout: it came up with the open document in its editor`, false, 'not within 60 s');
      s = await state(page);
      const phone = await page.evaluate(() => ({
        strip: document.querySelectorAll('[data-testid="document-tabs"]').length,
        tabs: document.querySelectorAll('[data-testid="document-tab"]').length,
        item: document.querySelectorAll('[data-testid="tab-preview-other-pane"]').length,
        side: document.querySelectorAll('[data-testid="side-preview"]').length,
        editor: !!document.querySelector('.sc-editor-cm'),
        stored: JSON.parse(localStorage.getItem('documentSidePreviews') || 'null'),
      }));
      check(`${engine}, phone layout: it is on, with the editor and no tab strip`, s.mobile && phone.editor && phone.strip === 0 && phone.tabs === 0, JSON.stringify({ mobile: s.mobile, ...phone }));
      check(`${engine}, phone layout: no "Preview in ... Pane" item anywhere and no side preview shown, the right pane not opened`, phone.item === 0 && phone.side === 0 && !s.right, JSON.stringify({ item: phone.item, side: phone.side, right: !!s.right }));
      check(`${engine}, phone layout: the stored preview is left alone (the desktop layout has it again)`, !!phone.stored && phone.stored.right.ids.length === 1, JSON.stringify(phone.stored));
      // the "N open" menu is the phone's tab list: it has no context menu with the item either
      const overflow = page.locator('[data-testid="tabs-overflow"]');
      if (await overflow.count()) {
        await overflow.first().click(); await sleep(300);
        const entry = page.locator('[data-testid="tabs-overflow-item"]').first();
        if (await entry.count()) { await entry.dispatchEvent('contextmenu'); await sleep(300); }
        check(`${engine}, phone layout: the open-tabs menu offers no "Preview in ... Pane" either`, (await page.locator('[data-testid="tab-preview-other-pane"]').count()) === 0);
        await page.keyboard.press('Escape').catch(() => {});
      }
      await toolbarPreviewUnchanged(`${engine}, phone layout, toolbar Preview`, page, check, 'left');
      check(`${engine}, phone layout: no page error, no React error`, errors.length === 0, errors.join(' || '));
    }
    await context.close();
  }
} catch (e) {
  check('the run completed', false, e && e.stack ? e.stack.split('\n').slice(0, 6).join(' ') : String(e));
} finally {
  await stop();
}
console.log(`\n${failed ? failed + ' check(s) failed' : 'All checks passed'}`);
process.exit(failed ? 1 : 0);
