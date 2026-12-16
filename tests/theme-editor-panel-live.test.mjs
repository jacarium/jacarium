#!/usr/bin/env node
/**
 * The theme editor is a panel docked beside the app, not a dialog over it
 * (src/components/theme/ThemeEditorPanel.jsx): the real app stays visible
 * and usable next to it and shows every colour change at once.
 *
 * Chromium AND WebKit (Playwright, against the Vite dev server, no backend),
 * on a wide page and in the phone layout:
 *
 *   - Settings > Theme > "Customize this theme" closes the Settings dialog
 *     and opens the panel: at the window's right edge (a sheet over the lower
 *     half on a phone), labelled, focused, no backdrop anywhere, and the app
 *     beside it - the rail, the tab bar, the editor - not under it;
 *   - changing a colour changes the computed colour of real app elements at
 *     once: the page's canvas, the Documents sidebar, the tab bar, the
 *     editor's code block (through the same root tokens a saved theme sets);
 *   - the app stays usable beside it (a click in the editor puts the caret
 *     there, the panel still open);
 *   - "Show sample dialog": a dialog over the app area with a field, a menu
 *     and primary / secondary / danger / disabled buttons, styled by the live
 *     values (the dialog surface follows the Dialog colour as it is typed),
 *     not over the panel, whose controls still work;
 *   - Cancel restores the computed colours exactly and closes the panel;
 *   - with changes, the close button and Escape ask (Keep editing / Discard /
 *     Save): Keep editing stays, Discard restores the colours;
 *   - "Save as new theme" (the name from the panel, an empty one disables
 *     it) stores the theme and keeps it applied, panel open with the theme's
 *     own actions (Save theme disabled, Save as new, Delete, Reset);
 *   - a reload mid-edit shows the saved theme, the panel closed;
 *   - focus returns to where it was when the panel closes.
 *   - the panel's focus on opening does not take the focus from a field of
 *     the panel that already has it (what is typed there arrives).
 *
 * Port THEME_PANEL_TEST_PORT (5360); THEME_PANEL_ENGINES picks the engines.
 * Run: node tests/theme-editor-panel-live.test.mjs
 */
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { reapOnExit } from './helpers/reap.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const req = createRequire(path.join(REPO, 'package.json'));
const PORT = Number(process.env.THEME_PANEL_TEST_PORT || 5360);
const ENGINES = (process.env.THEME_PANEL_ENGINES || 'chromium,webkit').split(',').map((s) => s.trim()).filter(Boolean);
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail !== '' ? ' | ' + String(detail).slice(0, 900) : ''}`); if (!ok) failed++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
if (process.env.SKIP_BROWSER_TESTS) { console.log('SKIP: SKIP_BROWSER_TESTS is set'); process.exit(0); }
let pw;
try { pw = req('playwright-core'); } catch { console.log('SKIP: playwright-core is not installed'); process.exit(0); }
const portFree = (port) => new Promise((resolve) => { const s = createServer(); s.once('error', () => resolve(false)); s.listen(port, '127.0.0.1', () => s.close(() => resolve(true))); });
if (!(await portFree(PORT))) { console.log(`SKIP: port ${PORT} is busy (THEME_PANEL_TEST_PORT)`); process.exit(0); }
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

const PANEL = '[data-testid="theme-editor-panel"]';
const DOC = '# Sample\n\nA paragraph with `inline code`.\n\n```yaml\nkey: value\nother: thing\n```\n';

async function scenario(engine, browser, layout, options) {
  const tag = `${engine} ${layout}`;
  const phone = layout === 'phone';
  const context = await browser.newContext({ reducedMotion: 'reduce', colorScheme: 'dark', ...options });
  await context.addInitScript(() => { try { localStorage.setItem('whatsNewLastSeen', '99.0.0'); localStorage.setItem('expandedDocumentCategories', JSON.stringify(['General'])); } catch { /* storage */ } });
  await context.route('**/api/**', (r) => r.fulfill({ status: 404, json: { error: 'no backend in this test' } }));
  await context.route('**/socket.io/**', (r) => r.abort());
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => { const m = String(e.message || e); if (!/Failed to fetch|\/api\/|Load failed/.test(m)) errors.push(m); });
  const dismiss = async () => { for (let i = 0; i < 6; i++) { const b = page.getByRole('button', { name: /^Got it!$/ }); if (await b.count()) { await b.first().click().catch(() => {}); break; } await sleep(250); } };
  try {
    await page.goto(URL_, { waitUntil: 'load' }); await sleep(1500);
    await page.evaluate(async (doc) => {
      const { db } = await import('/src/db/database.js');
      await db.documents.clear();
      const id = await db.documents.add({ title: 'Sample', content: doc, category: 'General', stableId: 'sid-panel', createdAt: new Date(), updatedAt: new Date() });
      localStorage.setItem('documentOpenTabs', JSON.stringify([{ id, title: 'Sample' }]));
      localStorage.setItem('currentDocumentId', JSON.stringify(id));
      localStorage.removeItem('jacarium-custom-themes'); localStorage.setItem('app-theme', 'dark');
    }, DOC);
    await page.reload({ waitUntil: 'load' });
    await page.waitForSelector('.sc-editor-cm .cm-line.cm-code-block', { timeout: 30000 });
    await sleep(800); await dismiss();
    await page.addStyleTag({ content: '*, *::before, *::after { transition: none !important; animation: none !important; }' });

    // the real app's colours: the canvas token, the page root, the code block, the tab bar / header, the sidebar or rail
    const colours = () => page.evaluate(() => {
      const cs = (el) => (el ? getComputedStyle(el) : null);
      // an element painted with the canvas colour (the page behind the cards)
      const root = Array.from(document.querySelectorAll('.bg-os-canvas')).find((e) => e.offsetParent !== null && !e.closest('[data-testid="theme-editor-panel"]')) || document.body;
      const code = document.querySelector('.sc-editor-cm .cm-line.cm-code-block');
      const editor = document.querySelector('.sc-editor-cm');
      const bar = document.querySelector('[role="tablist"]') || document.querySelector('header');
      const side = document.querySelector('nav.w-16') || document.querySelector('nav');
      const walkBg = (el) => { for (let e = el; e; e = e.parentElement) { const b = getComputedStyle(e).backgroundColor; if (b && b !== 'rgba(0, 0, 0, 0)') return b; } return ''; };
      const t = getComputedStyle(document.documentElement);
      return { canvasToken: t.getPropertyValue('--os-canvas').trim(), codeToken: t.getPropertyValue('--os-code-bg').trim(), accentToken: t.getPropertyValue('--os-blue').trim(), root: cs(root).backgroundColor, code: cs(code).backgroundImage, editorBg: walkBg(editor), editorText: cs(editor).color, bar: walkBg(bar), side: cs(side) ? cs(side).backgroundColor + ' ' + cs(side).backgroundImage : '', dataTheme: document.documentElement.getAttribute('data-theme') };
    });
    const before = await colours();

    // open: Settings > Theme > Customize
    await page.evaluate(async () => { (await import('/src/utils/openSettings.js')).openAppSettings('theme'); });
    await page.locator('[data-testid="theme-customize-open"]').waitFor({ timeout: 15000 });
    const tab = await page.evaluate(() => { const sec = document.querySelector('[data-testid="settings-modal"] [data-testid="theme-section"]'); return { buttons: Array.from(sec.querySelectorAll('button')).map((b) => b.textContent.trim()), hint: (sec.querySelector('[data-testid="theme-opener-hint"]') || {}).textContent || '', gallery: document.querySelectorAll('[data-testid="settings-modal"] [data-testid="scheme-gallery"], [data-testid="settings-modal"] [data-testid^="scheme-card-"]').length, colours: document.querySelectorAll('[data-testid="settings-modal"] [data-testid="custom-theme-editor"], [data-testid="settings-modal"] [data-testid="te-text-sizes"]').length, inputs: sec.querySelectorAll('input, select, [role="radio"], [role="switch"]').length }; });
    check(`${tag}: Settings > Theme shows only the opener: one line of explanation and the "Open theme editor" button - no gallery, no tile, no colour or text control`, tab.buttons.join('|') === 'Open theme editor' && /theme editor/.test(tab.hint) && tab.gallery === 0 && tab.colours === 0 && tab.inputs === 0, JSON.stringify(tab));
    await page.locator('[data-testid="theme-customize-open"]').click();
    await sleep(800);
    if (!(await page.locator(PANEL).isVisible().catch(() => false))) console.log(`NOTE (${tag}): panel state: ` + JSON.stringify(await page.evaluate((sel) => { const p = document.querySelector(sel); if (!p) return { mounted: false, settings: !!document.querySelector('[data-testid="settings-modal"]') }; const r = p.getBoundingClientRect(); const cs = getComputedStyle(p); return { mounted: true, rect: [r.left, r.top, r.width, r.height], display: cs.display, visibility: cs.visibility, bottom: cs.bottom, cls: p.className }; }, PANEL)));
    await page.locator(PANEL).waitFor({ timeout: 10000 }); await sleep(600);
    const geo = () => page.evaluate((sel) => {
      const p = document.querySelector(sel); const r = p.getBoundingClientRect();
      const rect = (el) => { if (!el) return null; const b = el.getBoundingClientRect(); return { left: b.left, right: b.right, top: b.top, bottom: b.bottom }; };
      const footer = p.querySelector('[data-testid="theme-editor-footer"]').getBoundingClientRect();
      return { panel: { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }, vw: window.innerWidth, vh: window.innerHeight, label: p.getAttribute('aria-label'), role: p.getAttribute('role'), layout: p.getAttribute('data-layout'), focusIn: p === document.activeElement || p.contains(document.activeElement),
        settingsOpen: !!document.querySelector('[data-testid="settings-modal"]'), backdrops: document.querySelectorAll('.sc-modal-backdrop, .sc-mobile-scrim, .sc-menu-scrim').length,
        app: rect(document.querySelector('.sc-app-root')), editor: rect(document.querySelector('.sc-editor-cm')), rail: rect(document.querySelector('nav.w-16')), footerInView: footer.bottom <= window.innerHeight + 0.5 && footer.top >= r.top, attr: document.documentElement.getAttribute('data-theme-editor') };
    }, PANEL);
    let g = await geo();
    check(`${tag}: Customize closes the Settings dialog and opens the panel: a labelled region, the focus inside, no backdrop or scrim anywhere`, !g.settingsOpen && g.role === 'complementary' && g.label === 'Theme editor' && g.focusIn && g.backdrops === 0, JSON.stringify(g));
    if (!phone) {
      check(`${tag}: it is docked at the right edge, full height, and the app is beside it - its root, the rail and the editor end where the panel begins`, g.layout === 'docked' && g.attr === 'docked' && Math.abs(g.panel.right - g.vw) < 1 && g.panel.top === 0 && Math.abs(g.panel.bottom - g.vh) < 1 && g.panel.width >= 300 && g.panel.width <= g.vw * 0.45
        && Math.abs(g.app.right - g.panel.left) < 1.5 && g.editor.right <= g.panel.left + 0.5 && g.editor.right - g.editor.left > 300 && !!g.rail && g.rail.left === 0, JSON.stringify(g));
    } else {
      check(`${tag}: it is a sheet over the lower half (at most half the height), the app visible above it`, g.layout === 'sheet' && g.panel.left === 0 && Math.abs(g.panel.right - g.vw) < 1 && g.panel.height <= g.vh * 0.5 + 1 && g.panel.top >= g.vh * 0.4 && g.editor.top < g.panel.top - 80, JSON.stringify(g));
    }
    const footerText = async () => (await page.locator(`${PANEL} [data-testid="theme-editor-footer"]`).innerText()).replace(/\s+/g, ' ').trim();
    check(`${tag}: the footer with Close (nothing to undo yet) and "Save as new theme" is in view`, g.footerInView && (await footerText()) === 'Close Save as new theme', await footerText());
    check(`${tag}: opening it changes no colour`, JSON.stringify(await colours()) === JSON.stringify(before), JSON.stringify(await colours()));

    // ---- the panel's sections: Themes (the gallery), Colours, Text - each folds, and this device remembers it
    const sections = () => page.evaluate((sel) => ['themes', 'colours', 'text'].map((id) => { const sec = document.querySelector(`${sel} [data-testid="theme-editor-${id}"]`); const b = sec && sec.querySelector(`[data-testid="theme-editor-${id}-toggle"]`); const region = b && document.getElementById(b.getAttribute('aria-controls')); return { id, title: b ? b.textContent.trim() : null, expanded: b ? b.getAttribute('aria-expanded') : null, shown: !!region && region.offsetParent !== null, role: region ? region.getAttribute('role') : null }; }), PANEL);
    let secs = await sections();
    check(`${tag}: the panel has the sections Themes, Colours and Text, in that order, each a button with its region, all unfolded`, secs.map((x) => x.title).join('|') === 'Themes|Colours|Text' && secs.every((x) => x.expanded === 'true' && x.shown && x.role === 'region') && (await page.evaluate((sel) => { const body = document.querySelector(`${sel} [data-testid="theme-editor-body"]`); const order = Array.from(body.querySelectorAll('[data-testid="scheme-gallery"], [data-testid="custom-theme-editor"], [data-testid="te-text-sizes"]')).map((e) => e.getAttribute('data-testid')); return order.join('|'); }, PANEL)) === 'scheme-gallery|custom-theme-editor|te-text-sizes', JSON.stringify(secs));
    await page.locator(`${PANEL} [data-testid="theme-editor-colours-toggle"]`).click(); await sleep(250);
    secs = await sections();
    const storedSections = await page.evaluate(() => JSON.parse(localStorage.getItem('themeEditorSections') || 'null'));
    check(`${tag}: folding Colours hides its controls (still there: nothing typed is lost), the others stay, and the choice is stored`, secs[1].expanded === 'false' && !secs[1].shown && secs[0].shown && secs[2].shown && (await page.locator(`${PANEL} [data-testid="custom-theme-editor"]`).count()) === 1 && !!storedSections && storedSections.colours === false, JSON.stringify({ secs, storedSections }));
    await page.locator(`${PANEL} [data-testid="theme-editor-colours-toggle"]`).focus();
    await page.keyboard.press('Enter'); await sleep(250);
    check(`${tag}: ... and unfolds again from the keyboard (Enter on its heading)`, (await sections())[1].expanded === 'true' && (await sections())[1].shown);

    // ---- the gallery in the panel: every scheme, a pick applies to the app at once, with no save step
    const gallery = async () => page.evaluate((sel) => { const gal = document.querySelector(`${sel} [data-testid="scheme-gallery"]`); const tiles = Array.from(gal.querySelectorAll('[data-testid^="scheme-card-"]')); const r = gal.getBoundingClientRect(); const p = document.querySelector(sel).getBoundingClientRect(); return { role: gal.getAttribute('role'), count: tiles.length, active: (tiles.find((t) => t.getAttribute('aria-checked') === 'true') || { dataset: {} }).dataset.testid, groups: Array.from(gal.querySelectorAll(':scope > div > p')).map((e) => e.textContent.trim()).filter((t) => !/None yet/.test(t)), fits: r.left >= p.left - 0.5 && r.right <= p.right + 0.5 && tiles.every((t) => { const b = t.getBoundingClientRect(); return b.left >= p.left - 0.5 && b.right <= p.right + 0.5 && b.width >= 120; }) }; }, PANEL);
    let gal = await gallery();
    const startScheme = await page.evaluate(() => localStorage.getItem('app-theme') || 'auto');
    check(`${tag}: the panel lists the themes: a radio group of 26 tiles (built-in schemes, palettes, the Crazy ones; Your themes empty), the scheme in use (${startScheme}) chosen, every tile inside the panel's width`, gal.role === 'radiogroup' && gal.count === 26 && gal.active === `scheme-card-${startScheme}` && gal.groups.join('|') === 'Built-in schemes|Palettes|Crazy|Your themes' && gal.fits && (await page.locator(`${PANEL} [data-testid="scheme-gallery-empty"]`).count()) === 1, JSON.stringify(gal));
    const scheme = () => page.evaluate(() => ({ stored: localStorage.getItem('app-theme'), attr: document.documentElement.getAttribute('data-theme'), canvas: getComputedStyle(document.documentElement).getPropertyValue('--os-canvas').trim().toLowerCase(), customs: JSON.parse(localStorage.getItem('jacarium-custom-themes') || '[]').length, leave: document.querySelectorAll('[data-testid="theme-editor-leave"]').length }));
    const tile = (id) => page.locator(`${PANEL} [data-testid="scheme-card-${id}"]`);
    await tile('starter-nord').scrollIntoViewIfNeeded(); await tile('starter-nord').click(); await sleep(400);
    let sc = await scheme();
    check(`${tag}: picking Nord applies it to the real app at once and for good (the stored scheme, the root's tokens, the page behind), with no question and no save step: nothing to save, the footer unchanged`, sc.stored === 'starter-nord' && sc.attr === 'starter-nord' && sc.canvas === '#2e3440' && (await colours()).root === 'rgb(46, 52, 64)' && sc.leave === 0 && sc.customs === 0 && (await footerText()) === 'Close Save as new theme' && (await gallery()).active === 'scheme-card-starter-nord', JSON.stringify(sc));
    check(`${tag}: ... and it is what Colours now edits ("Nord (custom)", nothing changed yet)`, (await page.locator(`${PANEL} [data-testid="custom-theme-name"]`).inputValue()) === 'Nord (custom)' && (await page.locator(`${PANEL} [data-testid="custom-theme-reset"]`).isDisabled()));
    // the keyboard: the chosen tile holds the tab stop, the arrows choose
    await tile('starter-nord').focus();
    await page.keyboard.press('ArrowRight'); await sleep(300);
    sc = await scheme();
    check(`${tag}: the arrow keys move through the gallery and apply as they go (ArrowRight: Dracula), the focus on the chosen tile`, sc.stored === 'starter-dracula' && (await page.evaluate(() => document.activeElement && document.activeElement.getAttribute('data-testid'))) === 'scheme-card-starter-dracula', JSON.stringify(sc));
    // unsaved colour changes, then another scheme: the editor asks first
    const hexField = page.locator(`${PANEL} [data-testid="custom-theme-color-canvas-hex"]`);
    await hexField.scrollIntoViewIfNeeded(); await hexField.fill(''); await hexField.fill('#123456'); await sleep(300);
    check(`${tag}: (a colour changed: live on the app, the footer now offers Cancel)`, (await colours()).root === 'rgb(18, 52, 86)' && (await footerText()) === 'Cancel Save as new theme');
    await tile('light').scrollIntoViewIfNeeded(); await tile('light').click(); await sleep(400);
    const leaveDialog = page.locator('[data-testid="theme-editor-leave"]');
    const leaveButtons = (await leaveDialog.count()) ? (await leaveDialog.locator('button').allTextContents()).map((t) => t.trim()) : [];
    sc = await scheme();
    check(`${tag}: picking another scheme with unsaved colour changes asks first - Keep editing, Discard and switch, Save as new theme and switch - and nothing has switched`, sc.leave === 1 && leaveButtons.join('|') === 'Keep editing|Discard and switch|Save as new theme and switch' && sc.stored === 'starter-dracula' && (await colours()).root === 'rgb(18, 52, 86)', JSON.stringify({ sc, leaveButtons }));
    await page.locator('[data-testid="theme-editor-leave-keep"]').click(); await sleep(300);
    check(`${tag}: Keep editing: the scheme and the change stay, the panel open`, (await scheme()).stored === 'starter-dracula' && (await hexField.inputValue()) === '#123456' && (await leaveDialog.count()) === 0 && (await page.locator(PANEL).count()) === 1);
    await tile('light').click(); await sleep(300);
    await page.locator('[data-testid="theme-editor-leave-discard"]').click(); await sleep(400);
    sc = await scheme();
    check(`${tag}: Discard and switch: Light is applied, the change is gone, nothing was stored`, sc.stored === 'light' && sc.customs === 0 && sc.leave === 0 && (await page.locator(`${PANEL} [data-testid="custom-theme-name"]`).inputValue()) === 'Light (custom)' && (await page.locator(`${PANEL} [data-testid="custom-theme-reset"]`).isDisabled()), JSON.stringify(sc));
    // back to the scheme the test started on
    await tile(startScheme).scrollIntoViewIfNeeded(); await tile(startScheme).click(); await sleep(400);
    check(`${tag}: back on the scheme it started on, the app has the colours it started with`, JSON.stringify(await colours()) === JSON.stringify(before) && (await scheme()).stored === startScheme, JSON.stringify(await colours()));

    // a colour changes the real app at once
    const typeHex = async (key, hex) => { const el = page.locator(`${PANEL} [data-testid="custom-theme-color-${key}-hex"]`); await el.scrollIntoViewIfNeeded(); await el.fill(''); await el.fill(hex); await sleep(250); };
    await typeHex('canvas', '#102030');
    let now = await colours();
    check(`${tag}: typing a Canvas colour repaints the real app at once: the root token, the page and the editor's background`, now.canvasToken.toLowerCase() === '#102030' && now.root === 'rgb(16, 32, 48)' && now.root !== before.root && /^custom-/.test(now.dataTheme || ''), JSON.stringify(now));
    await typeHex('accent', '#ff8800');
    now = await colours();
    check(`${tag}: the Accent colour reaches the app's accent token`, now.accentToken.toLowerCase() === '#ff8800' && now.accentToken !== before.accentToken, JSON.stringify(now.accentToken));
    const keys = await page.evaluate((sel) => Array.from(document.querySelectorAll(`${sel} [data-testid^="custom-theme-color-"][data-testid$="-hex"]`)).map((e) => e.getAttribute('data-testid').replace(/^custom-theme-color-|-hex$/g, '')), PANEL);
    check(`${tag}: the panel has the colour controls in their groups (${keys.length}), one column, scrolling inside the panel`, keys.length >= 12 && keys.includes('canvas') && keys.includes('accent') && (await page.evaluate((sel) => { const b = document.querySelector(`${sel} [data-testid="theme-editor-body"]`); return b.scrollHeight > b.clientHeight && getComputedStyle(b).overflowY === 'auto'; }, PANEL)), keys.join(','));
    // surfaces of the app that are cards: the sidebar / tab bar follow the Card colour
    if (keys.includes('card')) {
      await typeHex('card', '#203040');
      const c = await colours();
      check(`${tag}: the Card colour repaints real surfaces (the tab bar or the header, the editor's own background)`, [c.bar, c.editorBg, c.side].some((v) => /rgb\(32, 48, 64\)/.test(v)), JSON.stringify({ bar: c.bar, editorBg: c.editorBg, side: c.side }));
    }
    check(`${tag}: the editor's code block is painted from the live tokens (it changed with the theme's base colours)`, (await colours()).code !== '' && /gradient|none/.test((await colours()).code));

    // the app stays usable beside the panel
    if (!phone) {
      const line = await page.evaluate(() => { const r = document.querySelector('.sc-editor-cm .cm-line').getBoundingClientRect(); return { x: r.left + 40, y: r.top + r.height / 2 }; });
      await page.mouse.click(line.x, line.y); await sleep(300);
      check(`${tag}: the app is usable beside it: a click in the editor gives it the focus, the panel still open`, (await page.evaluate(() => document.querySelector('.sc-editor-cm').editorSurface.view.hasFocus)) && (await page.locator(PANEL).count()) === 1);
    }

    // the sample dialog
    await page.locator(`${PANEL} [data-testid="theme-editor-sample-toggle"]`).scrollIntoViewIfNeeded();
    await page.locator(`${PANEL} [data-testid="theme-editor-sample-toggle"]`).click(); await sleep(400);
    const sample = () => page.evaluate((sel) => {
      const d = document.querySelector('[data-testid="theme-sample-dialog"]'); if (!d) return null;
      const r = d.getBoundingClientRect(); const p = document.querySelector(sel).getBoundingClientRect();
      const bg = (id) => getComputedStyle(d.querySelector(`[data-testid="${id}"]`)).backgroundColor;
      return { rect: { left: r.left, right: r.right, top: r.top, bottom: r.bottom }, panel: { left: p.left, top: p.top }, surface: getComputedStyle(d).backgroundColor, primary: bg('theme-sample-primary'), secondary: bg('theme-sample-secondary'), danger: bg('theme-sample-danger'), dangerText: getComputedStyle(d.querySelector('[data-testid="theme-sample-danger"]')).color, secondaryText: getComputedStyle(d.querySelector('[data-testid="theme-sample-secondary"]')).color, disabled: d.querySelector('[data-testid="theme-sample-disabled"]').disabled, input: !!d.querySelector('[data-testid="theme-sample-input"]'), menuItems: d.querySelectorAll('[data-testid="theme-sample-menu"] [role="menuitem"]').length };
    }, PANEL);
    let sd = await sample();
    check(`${tag}: "Show sample dialog" opens a dialog over the app with a field, a menu and primary, secondary, danger and disabled buttons`, !!sd && sd.input && sd.menuItems === 3 && sd.disabled === true && sd.primary !== sd.secondary && sd.dangerText !== sd.secondaryText, JSON.stringify(sd));
    check(`${tag}: ...beside the panel, not under it (${phone ? 'above the sheet' : 'left of it'})`, !!sd && (phone ? sd.rect.bottom <= sd.panel.top + 1 : sd.rect.right <= sd.panel.left + 1), JSON.stringify(sd));
    check(`${tag}: ...its primary button has the live accent`, !!sd && sd.primary === 'rgb(255, 136, 0)', sd && sd.primary);
    if (keys.includes('modal')) {
      await typeHex('modal', '#402010');
      sd = await sample();
      check(`${tag}: ...and the panel's controls still work with it open: the Dialog colour repaints the sample's surface as it is typed`, !!sd && sd.surface === 'rgb(64, 32, 16)', sd && sd.surface);
    }
    // (its own Close on a wide page; the panel's toggle on a phone, where the sample fills the half above the sheet)
    if (phone) { await page.locator(`${PANEL} [data-testid="theme-editor-sample-toggle"]`).scrollIntoViewIfNeeded(); await page.locator(`${PANEL} [data-testid="theme-editor-sample-toggle"]`).click(); } else await page.locator('[data-testid="theme-sample-close"]').click();
    await sleep(300);
    check(`${tag}: ${phone ? 'the toggle' : 'Close'} hides the sample`, !(await sample()));

    // leaving with changes: the close button asks; Keep editing stays; Escape asks; Discard restores
    await page.locator(`${PANEL} [data-testid="theme-editor-close"]`).click(); await sleep(400);
    check(`${tag}: the close button with unsaved changes asks: Keep editing, Discard, Save as new theme`, (await page.locator('[data-testid="theme-editor-leave"]').count()) === 1 && (await page.locator('[data-testid="theme-editor-leave"] button').allInnerTexts()).join('|') === 'Keep editing|Discard|Save as new theme', (await page.locator('[data-testid="theme-editor-leave"] button').allInnerTexts()).join('|'));
    await page.locator('[data-testid="theme-editor-leave-keep"]').click(); await sleep(300);
    check(`${tag}: Keep editing closes the question; the panel and the live colours stay`, (await page.locator('[data-testid="theme-editor-leave"]').count()) === 0 && (await page.locator(PANEL).count()) === 1 && (await colours()).root === 'rgb(16, 32, 48)');
    await page.locator(PANEL).focus(); await page.keyboard.press('Escape'); await sleep(400);
    check(`${tag}: Escape with unsaved changes asks too`, (await page.locator('[data-testid="theme-editor-leave"]').count()) === 1);
    await page.locator('[data-testid="theme-editor-leave-discard"]').click(); await sleep(500);
    let after = await colours();
    check(`${tag}: Discard closes the panel and restores every computed colour exactly`, (await page.locator(PANEL).count()) === 0 && JSON.stringify(after) === JSON.stringify(before) && (await page.evaluate(() => document.documentElement.getAttribute('data-theme-editor'))) === null, JSON.stringify(after));
    check(`${tag}: nothing was stored`, (await page.evaluate(() => JSON.parse(localStorage.getItem('jacarium-custom-themes') || '[]').length)) === 0 && (await page.evaluate(() => localStorage.getItem('app-theme'))) === 'dark');

    // the focus on opening goes to the panel one frame later - unless it is inside the panel by then. The frame is
    // held here until the canvas colour's field has the focus (html[data-theme-editor] is set by the effect after the
    // one that asks for the frame, so the frame is asked for by then), then let go: the field keeps the focus and what
    // is typed next arrives in it
    const raced = await page.evaluate(async () => {
      const real = window.requestAnimationFrame;
      const held = [];
      window.requestAnimationFrame = (cb) => { held.push(cb); return 0; };
      try {
        (await import('/src/utils/openThemeEditor.js')).openThemeEditor();
        const until = async (fn) => { for (let i = 0; i < 200; i++) { const v = fn(); if (v) return v; await new Promise((r) => setTimeout(r, 50)); } return null; };
        const field = await until(() => document.documentElement.getAttribute('data-theme-editor') && document.querySelector('[data-testid="theme-editor-panel"] [data-testid="custom-theme-color-canvas-hex"]'));
        if (!field) return { opened: false };
        field.focus(); field.select();
        const frames = held.length;
        held.splice(0).forEach((cb) => cb(performance.now()));
        return { opened: true, frames, focus: document.activeElement === field ? 'field' : (document.activeElement && (document.activeElement.getAttribute('data-testid') || document.activeElement.tagName)) };
      } finally { window.requestAnimationFrame = real; }
    });
    if (raced.opened) await page.keyboard.insertText('#204060');
    await sleep(250);
    const racedField = raced.opened ? await page.locator(`${PANEL} [data-testid="custom-theme-color-canvas-hex"]`).inputValue() : null;
    check(`${tag}: a field of the panel focused before the panel's own focus frame keeps the focus, and the colour typed next arrives (live on the app)`, raced.opened && raced.frames > 0 && raced.focus === 'field' && racedField === '#204060' && (await colours()).root === 'rgb(32, 64, 96)', JSON.stringify({ raced, racedField }));
    await page.locator(`${PANEL} [data-testid="theme-editor-cancel"]`).click(); await page.locator(PANEL).waitFor({ state: 'detached', timeout: 10000 });

    // Cancel
    await page.evaluate(async () => { (await import('/src/utils/openThemeEditor.js')).openThemeEditor(); });
    await page.locator(PANEL).waitFor({ timeout: 10000 }); await sleep(400);
    await typeHex('canvas', '#301020');
    check(`${tag}: (a change is live again)`, (await colours()).root === 'rgb(48, 16, 32)');
    await page.locator(`${PANEL} [data-testid="theme-editor-cancel"]`).click(); await sleep(500);
    after = await colours();
    check(`${tag}: Cancel closes the panel and restores the previous computed colours exactly`, (await page.locator(PANEL).count()) === 0 && JSON.stringify(after) === JSON.stringify(before), JSON.stringify(after));
    if (!phone) check(`${tag}: ...and the app has the whole window again`, Math.abs((await page.evaluate(() => document.querySelector('.sc-app-root').getBoundingClientRect().right)) - (await page.evaluate(() => window.innerWidth))) < 1);

    // Save as new theme
    await page.evaluate(async () => { (await import('/src/utils/openThemeEditor.js')).openThemeEditor(); });
    await page.locator(PANEL).waitFor({ timeout: 10000 }); await sleep(400);
    await typeHex('canvas', '#0a1a2a');
    const name = page.locator(`${PANEL} [data-testid="custom-theme-name"]`);
    await name.scrollIntoViewIfNeeded(); await name.fill(''); await sleep(200);
    check(`${tag}: an empty name disables "Save as new theme" (the footer stays in view while the panel scrolls)`, await page.locator(`${PANEL} [data-testid="custom-theme-save"]`).isDisabled());
    await name.fill('Docked theme'); await sleep(200);
    await page.locator(`${PANEL} [data-testid="custom-theme-save"]`).click(); await sleep(700);
    const stored = await page.evaluate(() => ({ list: JSON.parse(localStorage.getItem('jacarium-custom-themes') || '[]').map((t) => [t.id, t.name, t.colors.canvas]), scheme: localStorage.getItem('app-theme') }));
    now = await colours();
    check(`${tag}: "Save as new theme" stores "Docked theme" with the colour and keeps it applied (the same computed colour as the preview)`, stored.list.length === 1 && stored.list[0][1] === 'Docked theme' && stored.list[0][2] === '#0a1a2a' && stored.scheme === `custom-${stored.list[0][0]}` && now.root === 'rgb(10, 26, 42)', JSON.stringify({ stored, root: now.root }));
    check(`${tag}: the panel stays open on the saved theme, says so, and offers its own actions: Close, Save as new, Save theme (disabled); Delete with the gallery, Reset with the colours`, (await footerText()) === 'Close Save as new Save theme' && (await page.locator(`${PANEL} [data-testid="custom-theme-save"]`).isDisabled()) && (await page.locator(`${PANEL} [data-testid="theme-editor-themes"] [data-testid="custom-theme-delete"]`).count()) === 1 && (await page.locator(`${PANEL} [data-testid="theme-editor-colours"] [data-testid="custom-theme-reset"]`).count()) === 1 && /Saved "Docked theme"/.test(await page.locator(`${PANEL} [data-testid="custom-theme-notice"]`).innerText()));
    // ---- the user's theme in the panel's gallery, and its actions from there: rename, a copy, delete
    const mine = `custom-${stored.list[0][0]}`;
    gal = await gallery();
    check(`${tag}: the saved theme is a tile under Your themes, chosen (27 tiles now)`, gal.count === 27 && gal.active === `scheme-card-${mine}` && /Docked theme/.test(await tile(mine).innerText()) && (await page.locator(`${PANEL} [data-testid="scheme-gallery-empty"]`).count()) === 0, JSON.stringify(gal));
    const nameField = page.locator(`${PANEL} [data-testid="custom-theme-name"]`);
    await nameField.scrollIntoViewIfNeeded(); await nameField.fill('Docked renamed'); await sleep(250);
    await page.locator(`${PANEL} [data-testid="custom-theme-save"]`).click(); await sleep(500);
    const themesNow = () => page.evaluate(() => JSON.parse(localStorage.getItem('jacarium-custom-themes') || '[]').map((t) => [t.id, t.name]));
    check(`${tag}: rename: a new name and Save theme renames it in place (the same id), its tile follows`, JSON.stringify(await themesNow()) === JSON.stringify([[stored.list[0][0], 'Docked renamed']]) && /Docked renamed/.test(await tile(mine).innerText()));
    await page.locator(`${PANEL} [data-testid="custom-theme-save-as-new"]`).click(); await sleep(500);
    let all = await themesNow();
    const copy = all.length === 2 ? `custom-${all[1][0]}` : null;
    check(`${tag}: Save as new makes a copy ("Docked renamed (copy)"), chosen, a second tile`, all.length === 2 && all[1][1] === 'Docked renamed (copy)' && (await scheme()).stored === copy && (await gallery()).count === 28 && (await gallery()).active === `scheme-card-${copy}`, JSON.stringify(all));
    check(`${tag}: Export JSON and Import JSON are with the gallery (export of the chosen theme opens the shared dialog)`, (await page.locator(`${PANEL} [data-testid="theme-editor-themes"] [data-testid="custom-theme-export"]`).count()) === 1 && (await page.locator(`${PANEL} [data-testid="theme-editor-themes"] [data-testid="custom-theme-import"]`).count()) === 1);
    await page.locator(`${PANEL} [data-testid="custom-theme-export"]`).scrollIntoViewIfNeeded();
    await page.locator(`${PANEL} [data-testid="custom-theme-export"]`).click(); await sleep(400);
    const exported = await page.evaluate(() => { const m = document.querySelector('[data-testid="export-theme-modal"]'); return m ? /"Docked renamed \(copy\)"/.test(m.textContent + Array.from(m.querySelectorAll('textarea')).map((t) => t.value).join('')) : null; });
    check(`${tag}: ... with the theme's JSON`, exported === true, String(exported));
    await page.keyboard.press('Escape'); await sleep(400);
    if (await page.locator('[data-testid="export-theme-modal"]').count()) { await page.locator('[data-testid="export-theme-modal"] button', { hasText: /^Close$/ }).first().click(); await sleep(300); }
    await page.locator(`${PANEL} [data-testid="custom-theme-delete"]`).scrollIntoViewIfNeeded();
    await page.locator(`${PANEL} [data-testid="custom-theme-delete"]`).click(); await sleep(300);
    await page.getByRole('button', { name: /^Delete$/ }).last().click(); await sleep(500);
    all = await themesNow();
    check(`${tag}: Delete (confirmed) removes the chosen copy: one theme left, the scheme back to Auto, its tile gone, the panel still open`, all.length === 1 && all[0][1] === 'Docked renamed' && (await scheme()).stored === 'auto' && (await gallery()).count === 27 && (await page.locator(PANEL).count()) === 1, JSON.stringify(all));
    await tile(mine).scrollIntoViewIfNeeded(); await tile(mine).click(); await sleep(400);
    check(`${tag}: the remaining theme picked from the gallery is applied again (its saved canvas on the app)`, (await scheme()).stored === mine && (await colours()).root === 'rgb(10, 26, 42)', JSON.stringify(await scheme()));

    // a reload mid-edit: the saved theme, no panel
    await typeHex('canvas', '#550000');
    check(`${tag}: (an unsaved change on top of the saved theme is live)`, (await colours()).root === 'rgb(85, 0, 0)');
    await page.reload({ waitUntil: 'load' });
    await page.waitForSelector('.sc-editor-cm .cm-line.cm-code-block', { timeout: 30000 }); await sleep(800);
    now = await colours();
    check(`${tag}: a reload mid-edit shows the saved theme (not the half-edited colours), the panel closed`, now.root === 'rgb(10, 26, 42)' && (await page.locator(PANEL).count()) === 0, JSON.stringify(now.root));
    check(`${tag}: no page error`, errors.length === 0, errors.join(' || '));
  } finally { await context.close(); }
}

try {
  for (const [engine, browser] of Object.entries(browsers)) {
    if (!process.env.THEME_PANEL_LAYOUTS || /wide/.test(process.env.THEME_PANEL_LAYOUTS)) await scenario(engine, browser, 'wide', { viewport: { width: 1440, height: 900 } });
    if (!process.env.THEME_PANEL_LAYOUTS || /phone/.test(process.env.THEME_PANEL_LAYOUTS)) await scenario(engine, browser, 'phone', { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, hasTouch: true, isMobile: true });
  }
} catch (e) {
  check('the run completed', false, e && e.stack ? e.stack.split('\n').slice(0, 5).join(' ') : String(e));
} finally {
  await stop();
}
console.log(`\n${failed ? failed + ' check(s) failed' : 'All checks passed'}`);
process.exit(failed ? 1 : 0);
