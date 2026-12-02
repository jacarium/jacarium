#!/usr/bin/env node
/**
 * The editor's sticky "current section" line in the REAL Electron app
 * (Playwright _electron through tests/helpers/electron-app.mjs:
 * launchElectron() of tests/helpers/bounded-electron.mjs, so a throwaway
 * userData directory, the mock keychain and bounded steps). The same steps
 * as tests/editor-section-line-live.test.mjs runs in Chromium and WebKit
 * (tests/helpers/editor-section-line-scenario.mjs): the chain per section,
 * the code block's `#` lines ignored, a click scrolls to the heading, hidden
 * above the first heading, no layout shift, long chains cut with a tooltip,
 * zen mode, and the Settings > Editor switch (default on, off at once, kept
 * across a reload, on again).
 *
 * Skips cleanly without playwright-core, with SKIP_ELECTRON_TESTS, or when
 * the app cannot start. Synthetic documents only.
 * Run: node tests/editor-section-line-electron.test.mjs
 */
import { launchElectronApp } from './helpers/electron-app.mjs';
import { openGuide, runScenario, settingScenario, zenScenario } from './helpers/editor-section-line-scenario.mjs';

let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail !== '' ? ' | ' + String(detail).slice(0, 1200) : ''}`); if (!ok) failed++; };
const launched = await launchElectronApp({ profilePrefix: 'editor-section-line-electron-' });
if (launched.skip) { console.log(`SKIP: ${launched.skip}`); process.exit(0); }
const { page } = launched;
const errors = [];
page.on('pageerror', (e) => errors.push(e && e.message ? e.message : String(e)));

try {
  await openGuide(page);
  check('electron: the desktop app shows the editor, not the phone layout', await page.evaluate(() => !!(window.electronAPI && window.electronAPI.isElectron) && document.documentElement.getAttribute('data-mobile') !== 'true' && !!document.querySelector('.sc-editor-cm')));
  await runScenario('electron', page, check);
  await zenScenario('electron', page, check);
  await settingScenario('electron', page, check);
  check('electron: no renderer error', errors.length === 0, errors.join(' || '));
} catch (e) {
  check('the run completed', false, e && e.stack ? e.stack.split('\n').slice(0, 6).join(' ') : String(e));
} finally {
  await launched.close();
}
console.log(`\n${failed ? failed + ' check(s) failed' : 'All checks passed'}`);
process.exit(failed ? 1 : 0);
