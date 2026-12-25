/**
 * A locked document's toolbar, in the running app (headless Chromium on the Vite dev server; a throwaway profile,
 * no backend, invented data only): a locked Markdown document is shown the way a locked sheet is.
 *
 *  - Lock (the row's menu) keeps every button of the editor toolbar where it was - the same buttons at the same
 *    places and sizes, the strip as high as before - and disables the ones that edit; they are drawn as a locked
 *    sheet's disabled buttons are (the same opacity). The Preview toggle stays enabled, and works.
 *  - The "Locked:" notice is the sheet's: the shared strip (src/components/common/LockedNotice.jsx) directly
 *    above the toolbar, with the sheet's colours, type and height, and the sheet's sentence with "document".
 *  - Typing, the Italic chord and a forced press on a disabled button change nothing; the record is not written.
 *  - Unlock: the notice goes, every button is enabled again at the same place, Bold works.
 *  - The same in the right pane of a split, on a phone (393 px), in Light and in Dark.
 *
 * DOC_LOCK_SHOTS=<directory>: screenshots of the locked document and the locked sheet (desktop and phone, light
 * and dark) are written there.
 *
 * Run: node tests/document-lock-toolbar-live.test.mjs
 */
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { createServer } from 'node:net';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { reapOnExit } from './helpers/reap.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const req = createRequire(path.join(REPO, 'package.json'));
const PORT = Number(process.env.DOC_LOCK_LIVE_TEST_PORT || 5391);
const SHOTS = process.env.DOC_LOCK_SHOTS || '';
let failed = 0; let total = 0;
const check = (name, ok, detail = '') => { total++; console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail !== '' ? ' | ' + String(detail).slice(0, 900) : ''}`); if (!ok) failed++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
if (process.env.SKIP_BROWSER_TESTS) { console.log('SKIP: SKIP_BROWSER_TESTS is set'); process.exit(0); }
let pw;
try { pw = req('playwright-core'); } catch { console.log('SKIP: playwright-core is not installed'); process.exit(0); }
const portFree = (port) => new Promise((resolve) => { const s = createServer(); s.once('error', () => resolve(false)); s.listen(port, '127.0.0.1', () => s.close(() => resolve(true))); });
if (!(await portFree(PORT))) { console.log(`SKIP: port ${PORT} is busy (DOC_LOCK_LIVE_TEST_PORT)`); process.exit(0); }
let browser;
try { browser = await pw.chromium.launch(); } catch (e) { console.log(`SKIP: Chromium could not start (${String(e.message).split('\n')[0]})`); process.exit(0); }
const vite = reapOnExit(spawn(process.execPath, [path.join(REPO, 'node_modules', 'vite', 'bin', 'vite.js'), '--port', String(PORT), '--strictPort'], { cwd: REPO, stdio: 'ignore' }));
const URL_ = `http://localhost:${PORT}/`;
let ready = false;
for (let i = 0; i < 240 && !ready; i++) { try { ready = (await fetch(URL_)).ok; } catch { await sleep(250); } }
const stop = async () => { try { await browser.close(); } catch { /* gone */ } try { vite.kill('SIGTERM'); } catch { /* gone */ } };
if (!ready) { console.log('SKIP: the Vite dev server did not come up'); await stop(); process.exit(0); }
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';
const J = JSON.stringify;

/** Before the app's scripts: the clipboard is an object of the page, never the machine's. */
function installStandIns() {
  const fake = { writeText: async () => {}, readText: async () => '', write: async () => {}, read: async () => [] };
  try { Object.defineProperty(Navigator.prototype, 'clipboard', { configurable: true, get: () => fake }); } catch { /* defined below */ }
  try { Object.defineProperty(navigator, 'clipboard', { configurable: true, get: () => fake }); } catch { /* the prototype's is used */ }
}
const SHEET = `${JSON.stringify({ format: 'jacarium-sheet', version: 1, active: 0, tabs: [{ id: 't1', name: 'Rota', rows: 50, cols: 12, cells: { A1: { v: 'Shift' }, B1: { v: 'Hours' }, A2: { v: 'Early' }, B2: { v: 8 }, A3: { v: 'Late' }, B3: { v: 6 } } }] })}\n`;
const TEXT = '# Runbook\n\nRestart the pool, then check the queue.\n';

async function openApp(scheme, device = null) {
  const context = await browser.newContext({ ...(device || { viewport: { width: 1360, height: 900 } }), reducedMotion: 'reduce', colorScheme: scheme });
  await context.addInitScript(installStandIns);
  await context.addInitScript((s) => { try { localStorage.setItem('whatsNewLastSeen', '99.0.0'); localStorage.setItem('app-theme', s); localStorage.setItem('expandedDocumentCategories', JSON.stringify(['General'])); } catch { /* storage */ } }, scheme);
  await context.route('**/api/**', (r) => r.fulfill({ status: 404, json: { error: 'no backend in this test' } }));
  await context.route('**/socket.io/**', (r) => r.abort());
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => { const m = String(e.message || e); if (!/Failed to fetch|\/api\/|Load failed|ResizeObserver/.test(m)) errors.push(m); });
  await page.goto(URL_, { waitUntil: 'load' });
  await page.waitForSelector(device ? '.sc-mobile-nav' : '[data-testid="documents-header"]', { timeout: 60000 });
  await sleep(1200);
  await dismiss(page);
  return { context, page, errors };
}
async function dismiss(page) {
  for (let i = 0; i < 6; i++) { const b = page.getByRole('button', { name: /^Got it!$/ }); if (await b.count()) { await b.first().click().catch(() => {}); await sleep(300); break; } await sleep(250); }
}
/** The records of this run, and what the page opens with: `open` in the left pane, `right` (when given) in the right pane of a split. */
async function seed(page, { locked = [], open = null, right = null } = {}) {
  await page.evaluate(async ({ text, sheet, lockedTitles, openTitle, rightTitle }) => {
    const { db } = await import('/src/db/database.js');
    await db.documents.clear();
    const now = () => new Date();
    const add = (title, extra) => db.documents.add({ title, category: 'General', stableId: `sid-${title.toLowerCase()}`, locked: lockedTitles.includes(title), createdAt: now(), updatedAt: now(), ...extra });
    const ids = { Runbook: await add('Runbook', { content: text }), Handover: await add('Handover', { content: '# Handover\n\nNothing open.\n' }), Rota: await add('Rota', { kind: 'sheet', content: sheet }) };
    for (const key of ['documentOpenTabs', 'currentDocumentId', 'documentRightPane', 'documentSplitViewEnabled']) localStorage.removeItem(key);
    if (openTitle) { localStorage.setItem('documentOpenTabs', JSON.stringify([{ id: ids[openTitle], title: openTitle, category: 'General' }])); localStorage.setItem('currentDocumentId', JSON.stringify(ids[openTitle])); }
    if (rightTitle) {
      const doc = await db.documents.get(ids[rightTitle]);
      localStorage.setItem('documentSplitViewEnabled', 'true');
      localStorage.setItem('documentRightPane', JSON.stringify({ currentDocument: doc, title: doc.title, content: doc.content, category: 'General', openTabs: [{ id: doc.id, title: doc.title, category: 'General' }] }));
    }
  }, { text: TEXT, sheet: SHEET, lockedTitles: locked, openTitle: open, rightTitle: right });
  await page.reload({ waitUntil: 'load' });
  await sleep(1800);
  await dismiss(page);
}
const records = (page) => page.evaluate(async () => { const { db } = await import('/src/db/database.js'); return (await db.documents.toArray()).map((d) => ({ title: d.title, content: d.content, locked: d.locked === true })); });
const recordOf = async (page, title) => (await records(page)).find((d) => d.title === title);
const row = (page, title) => page.locator('[data-document-list="true"] .sc-row', { hasText: new RegExp(`^${title}$`) }).first();
/** Lock / Unlock from the row's menu, as the user does. */
async function rowMenu(page, title, entry) {
  await row(page, title).click({ button: 'right' }); await sleep(300);
  await page.getByRole('button', { name: new RegExp(`^${entry}$`) }).first().click(); await sleep(700);
}
/**
 * A toolbar as it is drawn (the `index`-th visible one with that test id): its box, every button's box RELATIVE
 * to it (what must not move), which are disabled and how they are painted, and the notice above it.
 */
const measure = (page, toolbarId, noticeId, index = 0) => page.evaluate(({ tid, nid, i }) => {
  const seen = (el) => el.getClientRects().length > 0;
  const bar = Array.from(document.querySelectorAll(`[data-testid="${tid}"]`)).filter(seen)[i];
  if (!bar) return null;
  const b = bar.getBoundingClientRect();
  const round = (n) => Math.round(n * 10) / 10;
  const buttons = Array.from(bar.querySelectorAll('button')).map((el) => {
    const r = el.getBoundingClientRect(); const cs = getComputedStyle(el);
    return { id: el.getAttribute('data-testid'), x: round(r.left - b.left), y: round(r.top - b.top), w: round(r.width), h: round(r.height), disabled: el.disabled, opacity: cs.opacity, title: el.title };
  });
  const pane = bar.parentElement;
  const el = Array.from(pane.querySelectorAll(`[data-testid="${nid}"]`)).filter(seen)[0] || null;
  let notice = null;
  if (el) {
    const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); const lead = el.querySelector('span');
    notice = { text: el.textContent, lead: lead ? lead.textContent : null, leadWeight: lead ? getComputedStyle(lead).fontWeight : null, tone: el.getAttribute('data-tone'), role: el.getAttribute('role'), classes: el.className, bg: cs.backgroundColor, fg: cs.color, font: `${cs.fontSize}/${cs.lineHeight} ${cs.fontFamily}`, padding: cs.padding, icon: el.querySelector('svg') ? el.querySelector('svg').outerHTML : null, wraps: r.height > 60, aboveBar: Math.abs(r.bottom - b.top) < 1 && el.nextElementSibling === bar, fullWidth: Math.abs(r.width - b.width) < 1 };
  }
  return { height: round(b.height), width: round(b.width), buttons, notice, scrolls: bar.scrollWidth > bar.clientWidth + 1 };
}, { tid: toolbarId, nid: noticeId, i: index });
const places = (m) => J(m.buttons.map((x) => [x.id, x.x, x.y, x.w, x.h]));
const enabled = (m) => m.buttons.filter((x) => !x.disabled).map((x) => x.id);
const disabled = (m) => m.buttons.filter((x) => x.disabled).map((x) => x.id);
const paint = (n) => J([n.tone, n.role, n.classes, n.bg, n.fg, n.font, n.padding, n.icon, n.lead, n.leadWeight]);
const shot = async (page, name) => { if (!SHOTS) return; await page.evaluate(() => { const sel = window.getSelection(); if (sel) sel.removeAllRanges(); }); await page.screenshot({ path: path.join(SHOTS, name) }); };

const DOC_EDITING = ['tb-bold', 'tb-italic', 'tb-strike', 'tb-code', 'heading-menu-button', 'list-menu-button', 'tb-outdent', 'tb-indent', 'tb-link', 'insert-menu-button'];
const DOC_EDITING_PHONE = ['tb-bold', 'tb-italic', 'heading-menu-button', 'list-menu-button', 'tb-link', 'more-menu-button'];

let stage = 'start';
try {
  for (const scheme of ['light', 'dark']) {
    // ===========================================================================================================
    // Desktop: Lock and Unlock from the row's menu, the editor mounted throughout
    // ===========================================================================================================
    stage = `${scheme} desktop`;
    const say = (name, ok, detail) => check(`[${scheme}, desktop] ${name}`, ok, detail);
    let { context, page, errors } = await openApp(scheme);
    await seed(page, { open: 'Runbook' });
    await page.waitForSelector('[data-testid="editor-toolbar"]', { timeout: 30000 });
    await page.waitForSelector('.cm-content', { timeout: 30000 }); await sleep(400);
    const before = await measure(page, 'editor-toolbar', 'document-locked');
    say('unlocked: the ten editing buttons and the Preview toggle, all enabled, no notice', J(enabled(before)) === J([...DOC_EDITING, 'editor-mode-toggle']) && !before.notice, J([enabled(before), before.notice]));

    await rowMenu(page, 'Runbook', 'Lock');
    await page.waitForSelector('[data-testid="document-locked"]', { timeout: 30000 }); await sleep(300);
    const lockedDoc = await measure(page, 'editor-toolbar', 'document-locked');
    await shot(page, `document-locked-desktop-${scheme}.png`);
    say('locked: the buttons are all still there, each at the same place and size in the strip, and the strip is as high as before', places(lockedDoc) === places(before) && lockedDoc.height === before.height && lockedDoc.width === before.width, `${places(lockedDoc)} | ${places(before)} | ${lockedDoc.height} ${before.height}`);
    say('locked: every editing button is disabled and greyed (half opacity); only the Preview toggle is enabled', J(disabled(lockedDoc)) === J(DOC_EDITING) && J(enabled(lockedDoc)) === J(['editor-mode-toggle']) && lockedDoc.buttons.every((x) => x.opacity === (x.disabled ? '0.5' : '1')), J(lockedDoc.buttons.map((x) => [x.id, x.disabled, x.opacity])));
    say('locked: the buttons keep their tooltips', lockedDoc.buttons.every((x, i) => x.title === before.buttons[i].title && x.title.length > 0));
    say('locked: the notice says "Locked:" and that the document is read-only, on one line, directly above the toolbar and as wide', !!lockedDoc.notice && lockedDoc.notice.text === 'Locked:this document is read-only. Unlock it from its menu to edit.' && lockedDoc.notice.aboveBar && lockedDoc.notice.fullWidth && !lockedDoc.notice.wraps, J(lockedDoc.notice));

    // nothing edits: typing, the Italic chord, a forced press on a disabled button, a paste
    await page.locator('.cm-content').first().click(); await page.keyboard.type('zzz'); await page.keyboard.press(`${MOD}+a`); await page.keyboard.press(`${MOD}+i`);
    await page.locator('[data-testid="tb-bold"]').first().click({ force: true }).catch(() => {});
    await page.locator('[data-testid="insert-menu-button"]').first().click({ force: true }).catch(() => {});
    await sleep(1800);   // (past the debounced save)
    const kept = await recordOf(page, 'Runbook');
    say('locked: typing, Cmd/Ctrl+I and presses on the disabled buttons change nothing - the text on screen and the record are as they were, no menu opens', kept.content === TEXT && kept.locked && (await page.locator('.cm-content').first().innerText()).includes('Restart the pool, then check the queue.') && !(await page.locator('.cm-content').first().innerText()).includes('zzz') && await page.locator('[data-testid="insert-menu"]').count() === 0, J(kept));
    await page.locator('[data-testid="editor-mode-toggle"]').first().click(); await sleep(500);
    const inPreview = await page.evaluate(() => ({ pressed: document.querySelector('[data-testid="editor-mode-toggle"]').getAttribute('aria-pressed'), heading: !!Array.from(document.querySelectorAll('h1')).find((h) => /Runbook/.test(h.textContent)), notice: !!document.querySelector('[data-testid="document-locked"]') }));
    // (the toggle goes Edit -> Preview -> Preview of all documents -> Edit)
    for (let i = 0; i < 2 && await page.locator('[data-testid="editor-mode-toggle"]').first().getAttribute('aria-pressed') === 'true'; i++) { await page.locator('[data-testid="editor-mode-toggle"]').first().click(); await sleep(500); }
    say('locked: the Preview toggle still works (the preview shows, the notice stays), and back', inPreview.pressed === 'true' && inPreview.heading && inPreview.notice && await page.locator('[data-testid="editor-mode-toggle"]').first().getAttribute('aria-pressed') === 'false', J(inPreview));

    // the locked sheet, to compare with
    stage = `${scheme} desktop sheet`;
    await row(page, 'Rota').click();
    await page.waitForSelector('[data-testid="sheet-grid"]', { timeout: 30000 }); await sleep(400);
    const sheetBefore = await measure(page, 'sheet-toolbar', 'sheet-locked');
    await rowMenu(page, 'Rota', 'Lock');
    await page.waitForSelector('[data-testid="sheet-locked"]', { timeout: 30000 }); await sleep(300);
    const lockedSheet = await measure(page, 'sheet-toolbar', 'sheet-locked');
    await shot(page, `sheet-locked-desktop-${scheme}.png`);
    say('(the sheet, as before this change: locked, its buttons stay in place, the editing ones disabled at half opacity; Charts stays enabled)', places(lockedSheet) === places(sheetBefore) && disabled(lockedSheet).includes('sheet-bold') && enabled(lockedSheet).includes('sheet-charts-button') && lockedSheet.buttons.every((x) => x.opacity === (x.disabled ? '0.5' : '1')), J(lockedSheet.buttons.map((x) => [x.id, x.disabled, x.opacity])));
    say('the document\'s notice is the sheet\'s: the same strip - tone, colours, type, padding, icon, bold "Locked:" - and the same place, directly above the toolbar', !!lockedSheet.notice && paint(lockedDoc.notice) === paint(lockedSheet.notice) && lockedSheet.notice.aboveBar && lockedDoc.notice.aboveBar, `${paint(lockedDoc.notice)} | ${lockedSheet.notice && paint(lockedSheet.notice)}`);
    say('...and the sheet\'s sentence, with "document" for "sheet"', lockedDoc.notice.text.replace('document', 'sheet') === lockedSheet.notice.text, `${lockedDoc.notice.text} | ${lockedSheet.notice.text}`);
    say('a disabled document button is painted as a disabled sheet button (the same opacity)', new Set([...lockedDoc.buttons, ...lockedSheet.buttons].filter((x) => x.disabled).map((x) => x.opacity)).size === 1);
    await rowMenu(page, 'Rota', 'Unlock');

    // Unlock
    stage = `${scheme} desktop unlock`;
    await row(page, 'Runbook').click();
    await page.waitForSelector('[data-testid="document-locked"]', { timeout: 30000 });
    await rowMenu(page, 'Runbook', 'Unlock');
    await page.waitForFunction(() => !Array.from(document.querySelectorAll('[data-testid="document-locked"]')).some((el) => el.getClientRects().length), null, { timeout: 30000 }); await sleep(300);
    const after = await measure(page, 'editor-toolbar', 'document-locked');
    say('unlocked again: the notice is gone, every button is enabled, each where it was', !after.notice && J(enabled(after)) === J(enabled(before)) && places(after) === places(before) && after.height === before.height, `${J(enabled(after))} | ${places(after)}`);
    await page.locator('.cm-content').first().click(); await page.keyboard.press(`${MOD}+a`);
    await page.locator('[data-testid="tb-bold"]').first().click(); await sleep(1800);
    const edited = await recordOf(page, 'Runbook');
    say('unlocked again: Bold edits the text, and the record takes it', edited.content.startsWith('**') && edited.content !== TEXT && !edited.locked, J(edited));
    check(`[${scheme}, desktop] nothing threw in the page`, errors.length === 0, errors.join(' || '));

    // ===========================================================================================================
    // Split panes: an unlocked document on the left, a locked one on the right
    // ===========================================================================================================
    stage = `${scheme} split`;
    await seed(page, { locked: ['Handover'], open: 'Runbook', right: 'Handover' });
    await page.waitForSelector('[data-testid="document-locked"]', { timeout: 30000 }); await sleep(500);
    const left = await measure(page, 'editor-toolbar', 'document-locked', 0);
    const right = await measure(page, 'editor-toolbar', 'document-locked', 1);
    await shot(page, `document-locked-split-${scheme}.png`);
    check(`[${scheme}, split] the unlocked pane has no notice and its buttons enabled; the locked pane has the notice above its own toolbar, the same buttons at the same places, the editing ones disabled`,
      !!left && !!right && !left.notice && J(enabled(left)) === J([...DOC_EDITING, 'editor-mode-toggle']) && !!right.notice && right.notice.aboveBar && right.notice.fullWidth && J(disabled(right)) === J(DOC_EDITING) && J(enabled(right)) === J(['editor-mode-toggle']) && places(right) === places(left),
      J([left && enabled(left), left && left.notice, right && disabled(right), right && right.notice, right && places(right), left && places(left)]));
    await context.close();

    // ===========================================================================================================
    // Phone (393 px): the record locked or unlocked, the page opened anew each time
    // ===========================================================================================================
    stage = `${scheme} phone`;
    const sayPhone = (name, ok, detail) => check(`[${scheme}, phone] ${name}`, ok, detail);
    ({ context, page, errors } = await openApp(scheme, { ...pw.devices['iPhone 14 Pro'], defaultBrowserType: 'chromium' }));
    await seed(page, { open: 'Runbook' });
    await page.waitForSelector('[data-testid="more-menu-button"]', { timeout: 30000 }); await sleep(400);
    const phoneBefore = await measure(page, 'editor-toolbar', 'document-locked');
    await seed(page, { locked: ['Runbook'], open: 'Runbook' });
    await page.waitForSelector('[data-testid="document-locked"]', { timeout: 30000 }); await sleep(400);
    const phoneLocked = await measure(page, 'editor-toolbar', 'document-locked');
    await shot(page, `document-locked-phone-${scheme}.png`);
    sayPhone('locked: the strip is the unlocked one - Bold, Italic, Heading, List, Link, More and the toggle at the same places and sizes, one row that does not scroll', places(phoneLocked) === places(phoneBefore) && phoneLocked.height === phoneBefore.height && !phoneLocked.scrolls && J(enabled(phoneBefore)) === J([...DOC_EDITING_PHONE, 'editor-mode-toggle']), `${places(phoneLocked)} | ${places(phoneBefore)}`);
    sayPhone('locked: the six editing buttons (More with them: everything in it edits) are disabled at half opacity; the toggle is enabled', J(disabled(phoneLocked)) === J(DOC_EDITING_PHONE) && J(enabled(phoneLocked)) === J(['editor-mode-toggle']) && phoneLocked.buttons.every((x) => x.opacity === (x.disabled ? '0.5' : '1')), J(phoneLocked.buttons.map((x) => [x.id, x.disabled, x.opacity])));
    sayPhone('locked: the notice is above the toolbar, as wide as the screen', !!phoneLocked.notice && phoneLocked.notice.aboveBar && phoneLocked.notice.fullWidth && phoneLocked.notice.text === 'Locked:this document is read-only. Unlock it from its menu to edit.', J(phoneLocked.notice));
    await page.locator('[data-testid="more-menu-button"]').first().tap({ force: true }).catch(() => {}); await sleep(300);
    sayPhone('locked: a tap on More opens nothing', await page.locator('[data-testid="more-menu"]').count() === 0);
    await seed(page, { locked: ['Rota'], open: 'Rota' });
    await page.waitForSelector('[data-testid="sheet-locked"]', { timeout: 30000 }); await sleep(400);
    const phoneSheet = await measure(page, 'sheet-toolbar', 'sheet-locked');
    await shot(page, `sheet-locked-phone-${scheme}.png`);
    sayPhone('the document\'s notice is the sheet\'s here too: painted the same, at the same place, as high', !!phoneSheet.notice && paint(phoneLocked.notice) === paint(phoneSheet.notice) && phoneSheet.notice.aboveBar && phoneSheet.notice.wraps === phoneLocked.notice.wraps, `${paint(phoneLocked.notice)} | ${phoneSheet.notice && paint(phoneSheet.notice)}`);
    check(`[${scheme}, phone] nothing threw in the page`, errors.length === 0, errors.join(' || '));
    await context.close();
  }
} catch (e) {
  check(`the run reached its end (stage: ${stage})`, false, e && e.stack ? e.stack : String(e));
} finally {
  await stop();
}
console.log(`\n${total - failed}/${total} checks passed`);
process.exit(failed ? 1 : 0);
