#!/usr/bin/env node
/**
 * The theme gallery in the docked theme editor, in the REAL Electron app
 * (Playwright _electron through tests/helpers/electron-app.mjs:
 * launchElectron() of tests/helpers/bounded-electron.mjs, so a throwaway
 * userData directory, the mock keychain and bounded steps). The browser
 * engines and the phone sheet are in tests/theme-editor-panel-live.test.mjs;
 * here the same essentials in the desktop app:
 *
 *   - Settings > Theme shows only the opener ("Open theme editor");
 *   - it closes the dialog and docks the editor beside the app, with the
 *     sections Themes, Colours and Text;
 *   - the panel lists the schemes; picking one applies it to the app at
 *     once and stores it, with no save step;
 *   - with an unsaved colour change, picking another scheme asks first
 *     (keep editing / discard and switch / save and switch);
 *   - a theme saved from the panel appears under Your themes and is deleted
 *     from there.
 *
 * Skips cleanly without playwright-core, with SKIP_ELECTRON_TESTS, or when
 * the app cannot start. Synthetic names only.
 * Run: node tests/theme-gallery-panel-electron.test.mjs
 */
import { launchElectronApp } from './helpers/electron-app.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail !== '' ? ' | ' + String(detail).slice(0, 900) : ''}`); if (!ok) failed++; };
const launched = await launchElectronApp({ profilePrefix: 'theme-gallery-panel-electron-' });
if (launched.skip) { console.log(`SKIP: ${launched.skip}`); process.exit(0); }
const { page } = launched;
const errors = [];
page.on('pageerror', (e) => errors.push(e && e.message ? e.message : String(e)));
const PANEL = '[data-testid="theme-editor-panel"]';
const scheme = () => page.evaluate(() => ({ stored: localStorage.getItem('app-theme'), canvas: getComputedStyle(document.documentElement).getPropertyValue('--os-canvas').trim().toLowerCase(), customs: JSON.parse(localStorage.getItem('jacarium-custom-themes') || '[]').map((t) => [t.id, t.name]), leave: document.querySelectorAll('[data-testid="theme-editor-leave"]').length }));
const tile = (id) => page.locator(`${PANEL} [data-testid="scheme-card-${id}"]`);

try {
  check('electron: the desktop app is running (the bridge is there)', await page.evaluate(() => !!(window.electronAPI && window.electronAPI.isElectron)));
  await page.evaluate(async () => { (await import('/src/utils/openSettings.js')).openAppSettings('theme'); });
  await page.locator('[data-testid="theme-customize-open"]').waitFor({ timeout: 15000 });
  const tab = await page.evaluate(() => { const sec = document.querySelector('[data-testid="settings-modal"] [data-testid="theme-section"]'); return { buttons: Array.from(sec.querySelectorAll('button')).map((b) => b.textContent.trim()), gallery: document.querySelectorAll('[data-testid="settings-modal"] [data-testid="scheme-gallery"], [data-testid="settings-modal"] [data-testid^="scheme-card-"], [data-testid="settings-modal"] [data-testid="custom-theme-editor"]').length }; });
  check('electron: Settings > Theme shows only the opener ("Open theme editor"): no gallery, no colour control', tab.buttons.join('|') === 'Open theme editor' && tab.gallery === 0, JSON.stringify(tab));
  await page.locator('[data-testid="theme-customize-open"]').click();
  await page.locator(PANEL).waitFor({ timeout: 10000 }); await sleep(600);
  const docked = await page.evaluate((sel) => { const p = document.querySelector(sel).getBoundingClientRect(); const app = document.querySelector('.sc-app-root').getBoundingClientRect(); return { settings: !!document.querySelector('[data-testid="settings-modal"]'), layout: document.querySelector(sel).getAttribute('data-layout'), right: Math.abs(p.right - window.innerWidth) < 1, beside: Math.abs(app.right - p.left) < 1.5, sections: ['themes', 'colours', 'text'].map((id) => { const b = document.querySelector(`${sel} [data-testid="theme-editor-${id}-toggle"]`); return b ? `${b.textContent.trim()}:${b.getAttribute('aria-expanded')}` : null; }).join('|'), tiles: document.querySelectorAll(`${sel} [data-testid^="scheme-card-"]`).length, focusIn: document.querySelector(sel).contains(document.activeElement) || document.querySelector(sel) === document.activeElement }; }, PANEL);
  check('electron: the button closes Settings and docks the editor at the right edge, the app beside it, the focus inside; sections Themes, Colours, Text unfolded; the gallery lists the 26 schemes', !docked.settings && docked.layout === 'docked' && docked.right && docked.beside && docked.focusIn && docked.sections === 'Themes:true|Colours:true|Text:true' && docked.tiles === 26, JSON.stringify(docked));
  const start = (await scheme()).stored || 'auto';
  await tile('starter-nord').scrollIntoViewIfNeeded(); await tile('starter-nord').click(); await sleep(400);
  let sc = await scheme();
  check('electron: picking Nord applies it to the app at once and stores it, with no save step and no question', sc.stored === 'starter-nord' && sc.canvas === '#2e3440' && sc.customs.length === 0 && sc.leave === 0 && (await tile('starter-nord').getAttribute('aria-checked')) === 'true', JSON.stringify(sc));
  const hex = page.locator(`${PANEL} [data-testid="custom-theme-color-canvas-hex"]`);
  await hex.scrollIntoViewIfNeeded(); await hex.fill(''); await hex.fill('#123456'); await sleep(300);
  await tile('light').scrollIntoViewIfNeeded(); await tile('light').click(); await sleep(400);
  sc = await scheme();
  const buttons = sc.leave ? (await page.locator('[data-testid="theme-editor-leave"] button').allTextContents()).map((t) => t.trim()) : [];
  check('electron: with an unsaved colour change, picking another scheme asks first (Keep editing, Discard and switch, Save as new theme and switch); nothing switched', sc.leave === 1 && buttons.join('|') === 'Keep editing|Discard and switch|Save as new theme and switch' && sc.stored === 'starter-nord' && sc.canvas === '#123456', JSON.stringify({ sc, buttons }));
  await page.locator('[data-testid="theme-editor-leave-save"]').click(); await sleep(600);
  sc = await scheme();
  check('electron: "Save as new theme and switch" stores the edited scheme as a theme of the user\'s ("Nord (custom)") and applies the chosen one (Light)', sc.customs.length === 1 && sc.customs[0][1] === 'Nord (custom)' && sc.stored === 'light' && sc.leave === 0, JSON.stringify(sc));
  const mine = `custom-${sc.customs[0][0]}`;
  await tile(mine).scrollIntoViewIfNeeded();
  check('electron: the saved theme is a tile under Your themes', (await tile(mine).count()) === 1 && /Nord \(custom\)/.test(await tile(mine).innerText()));
  await tile(mine).click(); await sleep(400);
  check('electron: picking it applies it (its saved canvas on the app)', (await scheme()).stored === mine && (await scheme()).canvas === '#123456');
  await page.locator(`${PANEL} [data-testid="custom-theme-delete"]`).scrollIntoViewIfNeeded();
  await page.locator(`${PANEL} [data-testid="custom-theme-delete"]`).click(); await sleep(300);
  await page.getByRole('button', { name: /^Delete$/ }).last().click(); await sleep(500);
  sc = await scheme();
  check('electron: Delete (confirmed) from the panel removes it: no theme of the user\'s left, the scheme back to Auto, its tile gone', sc.customs.length === 0 && sc.stored === 'auto' && (await tile(mine).count()) === 0, JSON.stringify(sc));
  await tile(start).scrollIntoViewIfNeeded(); await tile(start).click(); await sleep(300);
  await page.locator(`${PANEL} [data-testid="theme-editor-cancel"]`).click(); await sleep(500);
  check('electron: Close closes the panel; the app has its full width again and the scheme it started on', (await page.locator(PANEL).count()) === 0 && (await scheme()).stored === start && (await page.evaluate(() => !document.documentElement.hasAttribute('data-theme-editor'))));
  check('electron: no renderer error', errors.length === 0, errors.join(' || '));
} catch (e) {
  check('the run completed', false, e && e.stack ? e.stack.split('\n').slice(0, 6).join(' ') : String(e));
} finally {
  await launched.close();
}
console.log(`\n${failed ? failed + ' check(s) failed' : 'All checks passed'}`);
process.exit(failed ? 1 : 0);
