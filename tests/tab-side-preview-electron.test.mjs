#!/usr/bin/env node
/**
 * A document's preview in the other pane, from its tab's context menu, in
 * the REAL Electron app (Playwright _electron through
 * tests/helpers/electron-app.mjs: launchElectron() of
 * tests/helpers/bounded-electron.mjs, so a throwaway userData directory, the
 * mock keychain and bounded steps). The same steps as
 * tests/tab-side-preview-live.test.mjs runs in Chromium and WebKit
 * (tests/helpers/tab-side-preview-scenario.mjs): the item's label in each
 * pane, the live preview in the other pane, typing, focusing instead of
 * duplicating, the lifecycle (close, delete, rename, reload), scroll sync,
 * the pace on a long document, and the toolbar's Preview button unchanged.
 *
 * Skips cleanly without playwright-core, with SKIP_ELECTRON_TESTS, or when
 * the app cannot start. Synthetic documents only.
 * Run: node tests/tab-side-preview-electron.test.mjs
 */
import { launchElectronApp } from './helpers/electron-app.mjs';
import { paceScenario, runScenario, seed, state } from './helpers/tab-side-preview-scenario.mjs';

let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail !== '' ? ' | ' + String(detail).slice(0, 1200) : ''}`); if (!ok) failed++; };
const launched = await launchElectronApp({ profilePrefix: 'tab-side-preview-electron-' });
if (launched.skip) { console.log(`SKIP: ${launched.skip}`); process.exit(0); }
const { page } = launched;
const errors = [];
page.on('pageerror', (e) => errors.push(e && e.message ? e.message : String(e)));
page.on('console', (m) => { if (m.type() === 'error') { const t = m.text(); if (/Maximum update depth|Cannot update a component|Rendered (more|fewer) hooks/.test(t)) errors.push(t.slice(0, 600)); } });

try {
  const ids = await seed(page);
  const s = await state(page);
  check('electron: the desktop app shows the Documents page, wide enough for two panes, not the phone layout', !!s.left && !s.mobile && s.width >= 768 && (await page.evaluate(() => !!(window.electronAPI && window.electronAPI.isElectron))), JSON.stringify({ width: s.width, mobile: s.mobile, left: !!s.left }));
  await runScenario('electron', page, check, ids);
  await paceScenario('electron', page, check);
  check('electron: no renderer error', errors.length === 0, errors.join(' || '));
} catch (e) {
  check('the run completed', false, e && e.stack ? e.stack.split('\n').slice(0, 6).join(' ') : String(e));
} finally {
  await launched.close();
}
console.log(`\n${failed ? failed + ' check(s) failed' : 'All checks passed'}`);
process.exit(failed ? 1 : 0);
