/**
 * Sheets in the RUNNING app (the Vite dev server, Chromium): Paste in the cell's menu and in the phone's More.
 *
 * Nothing of the page reaches the machine: the clipboard and the permission to read it are objects of the page
 * (window.__clip: its text, whether a read is refused, how often it was read), every /api call is answered here;
 * the data is invented.
 *
 *  A. The menu: Edit, Cut, Copy, Paste, Paste values only, Clear - Cut / Copy / Paste with the shared icons and
 *     the platform's keys at the right, as in the editor's menu.
 *  B. After a Copy in the app (the menu's, and the keys') Paste brings the cells as Cmd/Ctrl+V does - value,
 *     looks, the merge, a formula moved - without a read of the clipboard where a read would ask; one undo step;
 *     Paste values only brings the value alone.
 *  C. Text of another app (tab-separated) is spread over the cells; where the page may read the clipboard, what
 *     it holds wins over the cells copied here before, and the very text copied here brings the cells.
 *  D. The clipboard kept from the page (the read refused, or no Clipboard API) and nothing copied here that is
 *     still known to be the clipboard's: nothing is pasted, a message says the keys still paste.
 *  E. A paste over a part of a merged cell is refused with the message of the keys' paste.
 *  F. A locked sheet: Cut, Paste and Paste values only are disabled, Copy is not.
 *  G. A phone: the held cell's menu has Paste (no keys shown), More has Cut, Copy, Paste, Paste values only.
 *
 * Port SHEETS_MENU_PASTE_TEST_PORT (5392).
 * Run: node tests/sheets-menu-paste-live.test.mjs
 */
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { reapOnExit } from './helpers/reap.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const req = createRequire(path.join(REPO, 'package.json'));
const PORT = Number(process.env.SHEETS_MENU_PASTE_TEST_PORT || 5392);
const SHOTS = process.env.SHEETS_SHOTS_DIR || '';
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail !== '' ? ' | ' + String(detail).slice(0, 900) : ''}`); if (!ok) failed++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
if (process.env.SKIP_BROWSER_TESTS) { console.log('SKIP: SKIP_BROWSER_TESTS is set'); process.exit(0); }
let pw;
try { pw = req('playwright-core'); } catch { console.log('SKIP: playwright-core is not installed'); process.exit(0); }
const portFree = (port) => new Promise((resolve) => { const s = createServer(); s.once('error', () => resolve(false)); s.listen(port, '127.0.0.1', () => s.close(() => resolve(true))); });
if (!(await portFree(PORT))) { console.log(`SKIP: port ${PORT} is busy (SHEETS_MENU_PASTE_TEST_PORT)`); process.exit(0); }
let browser;
try { browser = await pw.chromium.launch(); } catch (e) { console.log(`SKIP: Chromium could not start (${String(e.message).split('\n')[0]})`); process.exit(0); }
const vite = reapOnExit(spawn(process.execPath, [path.join(REPO, 'node_modules', 'vite', 'bin', 'vite.js'), '--port', String(PORT), '--strictPort'], { cwd: REPO, stdio: 'ignore' }));
const URL_ = `http://localhost:${PORT}/`;
let ready = false;
for (let i = 0; i < 240 && !ready; i++) { try { ready = (await fetch(URL_)).ok; } catch { await sleep(250); } }
const stop = async () => { try { await browser.close(); } catch { /* gone */ } try { vite.kill('SIGTERM'); } catch { /* gone */ } };
if (!ready) { console.log('SKIP: the Vite dev server did not come up'); await stop(); process.exit(0); }
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

const model = await import(path.join(REPO, 'src/utils/sheets/model.js'));
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';

// The clipboard of the page: { text, read: 'ok' | 'refused' | 'missing', permission: 'granted' | 'prompt', reads, written }
function installStandIns() {
  window.__clip = { text: '', read: 'refused', permission: 'prompt', reads: 0, written: [] };
  const clip = window.__clip;
  const fake = {
    writeText: async (text) => { clip.written.push(String(text)); clip.text = String(text); },
    readText: async () => { clip.reads++; if (clip.read !== 'ok') throw new DOMException('Read permission denied.', 'NotAllowedError'); return clip.text; },
    write: async () => {}, read: async () => [],
  };
  const bare = { writeText: fake.writeText };   // (a browser without readText)
  const get = () => (clip.read === 'missing' ? bare : fake);
  try { Object.defineProperty(Navigator.prototype, 'clipboard', { configurable: true, get }); } catch { /* defined below */ }
  try { Object.defineProperty(navigator, 'clipboard', { configurable: true, get }); } catch { /* the prototype's is used */ }
  const permissions = { query: async (what) => { if (what && what.name === 'clipboard-read') return { state: clip.permission }; throw new TypeError('unknown permission'); } };
  try { Object.defineProperty(Navigator.prototype, 'permissions', { configurable: true, get: () => permissions }); } catch { /* defined below */ }
  try { Object.defineProperty(navigator, 'permissions', { configurable: true, get: () => permissions }); } catch { /* the prototype's is used */ }
}

// --- the sheets of the test (invented) ----------------------------------------------------------------------------
const cellsOf = (rows) => { const cells = {}; rows.forEach((row, r) => row.forEach((v, c) => { if (v !== null && v !== '') cells[model.cellKey(r, c)] = typeof v === 'object' ? v : { v }; })); return cells; };
const DATA = [
  [{ v: 'Quarter', b: 1, a: 'c' }, '', '', 'Total'],
  ['north', 1, 2, '=SUM(B2:C2)'],
  ['south', 3, 4, '=SUM(B3:C3)'],
];
const BOOK = model.serializeSheet(model.validateSheet({ format: 'jacarium-sheet', version: 1, active: 0, tabs: [
  { id: 't1', name: 'Data', rows: 100, cols: 26, cells: cellsOf(DATA), merges: [{ r1: 0, c1: 0, r2: 0, c2: 2 }] },
] }));
async function openApp({ device = null, open = 'Book' } = {}) {
  const context = await browser.newContext({ ...(device || { viewport: { width: 1600, height: 900 } }), reducedMotion: 'reduce', colorScheme: 'light' });
  await context.addInitScript(installStandIns);
  await context.addInitScript(() => { try { localStorage.setItem('whatsNewLastSeen', '99.0.0'); localStorage.setItem('app-theme', 'light'); localStorage.setItem('expandedDocumentCategories', JSON.stringify(['General'])); } catch { /* storage */ } });
  await context.route('**/api/**', (r) => r.fulfill({ status: 404, json: { error: 'no backend in this test' } }));
  await context.route('**/socket.io/**', (r) => r.abort());
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => { const m = String(e.message || e); if (!/Failed to fetch|\/api\/|Load failed|ResizeObserver/.test(m)) errors.push(m); });
  const appUp = device ? '.sc-mobile-nav' : '[data-testid="documents-header"]';
  await page.goto(URL_, { waitUntil: 'load' });
  await page.waitForSelector(appUp, { timeout: 60000 });
  await sleep(1200);
  await page.evaluate(async ({ book, title }) => {
    const { db } = await import('/src/db/database.js');
    await db.documents.clear();
    const now = () => new Date();
    const ids = {};
    ids.Book = await db.documents.add({ title: 'Book', kind: 'sheet', content: book, category: 'General', stableId: 'sid-paste', createdAt: now(), updatedAt: now() });
    ids['Locked book'] = await db.documents.add({ title: 'Locked book', kind: 'sheet', content: book, category: 'General', stableId: 'sid-paste-locked', locked: true, createdAt: now(), updatedAt: now() });
    localStorage.setItem('documentOpenTabs', JSON.stringify([{ id: ids[title], title, category: 'General' }]));
    localStorage.setItem('currentDocumentId', JSON.stringify(ids[title]));
  }, { book: BOOK, title: open });
  await page.reload({ waitUntil: 'load' });
  await page.waitForSelector(appUp, { timeout: 60000 });
  await page.waitForSelector('[data-testid="sheet-grid"]', { timeout: 30000 });
  await sleep(1200);
  for (let i = 0; i < 6; i++) { const b = page.getByRole('button', { name: /^Got it!$/ }); if (await b.count()) { await b.first().click().catch(() => {}); await sleep(300); break; } await sleep(200); }
  return { context, page, errors };
}

// --- helpers on a page -----------------------------------------------------------------------------------------
const J = JSON.stringify;
const ED = '[data-testid="sheet-editor"]:visible';
const cell = (page, ref) => page.locator(`${ED} [data-testid="sheet-cell"][data-cell="${ref}"]`).first();
const record = (page, title) => page.evaluate(async (t) => { const { db } = await import('/src/db/database.js'); const d = (await db.documents.toArray()).find((x) => x.title === t); return d ? d.content : null; }, title);
const sheetOf = async (page, title = 'Book') => { const text = await record(page, title); return text ? model.readSheet(text).sheet : null; };
const waitFor = async (fn, ms = 8000) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) return v; await sleep(120); } };
const saved = async (page, ok, title = 'Book') => (await waitFor(async () => { const s = await sheetOf(page, title); return s && ok(s.tabs[0], s) ? s : null; })) || sheetOf(page, title);
const names = (tab) => (tab.merges || []).map((x) => `${model.cellKey(x.r1, x.c1)}:${model.cellKey(x.r2, x.c2)}`).join(' ');
const nameBox = async (page) => (await page.locator(`${ED} [data-testid="sheet-name-box"]`).first().textContent()).trim();
const item = (page, id) => page.locator(`[data-testid="${id}"]`);
const select = async (page, from, to) => { await cell(page, from).click(); if (to) await cell(page, to).click({ modifiers: ['Shift'] }); await sleep(150); };
const menuItems = (page) => page.evaluate(() => Array.from(document.querySelectorAll('[data-testid="sheet-cell-menu"] [role="menuitem"]')).map((el) => ({ id: (el.dataset.testid || '').replace('sheet-cell-menu-', ''), text: el.textContent.trim(), disabled: el.disabled, keys: el.getAttribute('aria-keyshortcuts'), svg: el.querySelectorAll('svg').length, icon: el.querySelector('svg') ? el.querySelector('svg').getAttribute('class') || '' : '' })));
const openMenu = async (page, ref) => { await cell(page, ref).click({ button: 'right' }); await sleep(250); return menuItems(page); };
/** Right click on a cell, then the menu's entry. */
const menu = async (page, ref, id) => { await openMenu(page, ref); await item(page, `sheet-cell-menu-${id}`).click(); await sleep(350); };
const clip = (page, change = null) => page.evaluate((c) => { if (c) Object.assign(window.__clip, c); return { ...window.__clip }; }, change);
const clipboardEvent = (page, kind, text = null) => page.evaluate(({ k, t }) => {
  const grid = Array.from(document.querySelectorAll('[data-testid="sheet-grid"]')).find((g) => g.offsetParent !== null);
  const data = new DataTransfer();
  if (t !== null) data.setData('text/plain', t);
  grid.dispatchEvent(new ClipboardEvent(k, { bubbles: true, cancelable: true, clipboardData: data }));
  return data.getData('text/plain');
}, { k: kind, t: text });
/** The messages the app gave (they go to Notifications - the bell): the panel's text; the panel is closed again. */
const messages = async (page) => {
  const bell = page.locator('[data-testid="rail-notifications"]').first();
  await bell.click(); await sleep(500);
  const text = await page.evaluate(() => document.body.innerText.replace(/\s+/g, ' '));
  await bell.click(); await sleep(400);
  return text;
};
const HINT = /does not let this page read the clipboard\. Press (⌘V|Ctrl\+V) to paste\./;
const undo = async (page, ok) => { await page.locator(`${ED} [data-testid="sheet-undo"]`).first().click(); await sleep(300); return saved(page, ok); };

let stage = 'start';
async function desktop() {
  const say = check;
  const { context, page, errors } = await openApp();
  try {
    // ===========================================================================================================
    // A. the menu
    // ===========================================================================================================
    stage = 'A: the menu';
    let items = await openMenu(page, 'A2');
    const by = (id) => items.find((x) => x.id === id) || {};
    say('the cell\'s menu begins Edit, Cut, Copy, Paste, Paste values only, Clear', J(items.slice(0, 6).map((x) => x.id)) === J(['edit', 'cut', 'copy', 'paste', 'paste-values', 'clear']), J(items.map((x) => x.id)));
    say('...Cut, Copy and Paste have their icon and the platform\'s keys at the right (⌘X ⌘C ⌘V, or Ctrl+X Ctrl+C Ctrl+V), announced as the item\'s shortcut; all are enabled', ['cut', 'copy', 'paste'].every((id) => by(id).svg === 1 && !by(id).disabled && !!by(id).keys) && /^Cut(⌘X|Ctrl\+X)$/.test(by('cut').text) && /^Copy(⌘C|Ctrl\+C)$/.test(by('copy').text) && /^Paste(⌘V|Ctrl\+V)$/.test(by('paste').text) && by('paste-values').text === 'Paste values only' && !by('paste-values').disabled, J(items.slice(0, 6)));
    say('...Paste has the paste icon of the editor\'s menu', /clipboard-paste/.test(by('paste').icon), by('paste').icon);
    await page.keyboard.press('Escape'); await sleep(200);

    // ===========================================================================================================
    // B. after a Copy in the app
    // ===========================================================================================================
    stage = 'B: copied here';
    await menu(page, 'A1', 'copy');
    let c = await clip(page);
    say('Copy from the menu puts the merged header on the clipboard as text', J(c.written) === J(['Quarter\t\t']), J(c.written));
    await menu(page, 'F8', 'paste');
    let book = await saved(page, (t) => names(t).includes('F8:H8'));
    c = await clip(page);
    say('Paste from the menu at F8 brings the cells as the keys do: the value, bold and centred, and the merge F8:H8', names(book.tabs[0]) === 'A1:C1 F8:H8' && J(book.tabs[0].cells.F8) === J(book.tabs[0].cells.A1) && book.tabs[0].cells.F8.b === 1 && book.tabs[0].cells.F8.a === 'c' && await cell(page, 'F8').getAttribute('data-merge') === 'F8:H8', J([names(book.tabs[0]), book.tabs[0].cells.F8]));
    say('...the pasted cells are selected and the grid has the focus', await nameBox(page) === 'F8:H8' && await page.evaluate(() => document.activeElement && document.activeElement.getAttribute('data-testid')) === 'sheet-grid', await nameBox(page));
    say('...without a read of the clipboard (the browser would have asked, and here it refuses), and no message', c.reads === 0 && !HINT.test(await messages(page)), J(c));
    book = await undo(page, (t) => names(t) === 'A1:C1');
    say('...one undo step takes it back', names(book.tabs[0]) === 'A1:C1' && !book.tabs[0].cells.F8, names(book.tabs[0]));

    await select(page, 'D2');
    const tsv = await clipboardEvent(page, 'copy');
    await menu(page, 'E3', 'paste');
    book = await saved(page, (t) => !!t.cells.E3);
    say('a formula copied with the keys (D2, =SUM(B2:C2)) and pasted from the menu at E3 moves as with the keys: =SUM(C3:D3)', tsv === '3' && book.tabs[0].cells.E3.v === '=SUM(C3:D3)', J(book.tabs[0].cells.E3));
    await menu(page, 'E5', 'paste-values');
    book = await saved(page, (t) => !!t.cells.E5);
    say('Paste values only at E5 brings the value 3, not the formula', book.tabs[0].cells.E5.v === 3, J(book.tabs[0].cells.E5));
    await menu(page, 'A1', 'copy');
    await menu(page, 'F10', 'paste-values');
    book = await saved(page, (t) => !!t.cells.F10);
    say('Paste values only of the merged, bold header at F10: the text alone - no merge, no looks', J(book.tabs[0].cells.F10) === J({ v: 'Quarter' }) && names(book.tabs[0]) === 'A1:C1', J([book.tabs[0].cells.F10, names(book.tabs[0])]));
    say('...still without a read of the clipboard', (await clip(page)).reads === 0, J(await clip(page)));

    // ===========================================================================================================
    // C. text of another app
    // ===========================================================================================================
    stage = 'C: other text';
    await clip(page, { text: 'x\ty\nz\t7', read: 'ok', permission: 'granted' });
    await menu(page, 'A12', 'paste');
    book = await saved(page, (t) => !!t.cells.B13);
    c = await clip(page);
    say('where the page may read the clipboard, Paste reads it: tab-separated text of another app is spread over A12:B13 (a number as a number) - not the cells copied here before', book.tabs[0].cells.A12.v === 'x' && book.tabs[0].cells.B12.v === 'y' && book.tabs[0].cells.A13.v === 'z' && book.tabs[0].cells.B13.v === 7 && c.reads === 1 && await nameBox(page) === 'A12:B13', J([book.tabs[0].cells.A12, book.tabs[0].cells.B13, c.reads, await nameBox(page)]));
    await menu(page, 'A1', 'copy');
    await menu(page, 'F14', 'paste');
    book = await saved(page, (t) => names(t).includes('F14:H14'));
    say('...and when the clipboard holds the very text copied here, the cells come with their looks and the merge (F14:H14)', names(book.tabs[0]) === 'A1:C1 F14:H14' && book.tabs[0].cells.F14.b === 1 && (await clip(page)).reads === 2, names(book.tabs[0]));

    // ===========================================================================================================
    // D. the clipboard kept from the page
    // ===========================================================================================================
    stage = 'D: no clipboard';
    // (the window lost the focus since the copy: another app may have copied - the cells copied here are not pasted unseen)
    await clip(page, { read: 'refused', permission: 'prompt' });
    await page.evaluate(() => window.dispatchEvent(new Event('blur')));
    let before = await record(page, 'Book');
    await menu(page, 'J2', 'paste');
    await sleep(400);
    let told = await messages(page);
    say('the read refused, and the copy made here no longer known to be the clipboard\'s (the window lost the focus): nothing is pasted, and a message says the keys still paste', await record(page, 'Book') === before && HINT.test(told) && (await clip(page)).reads === 3, J([await record(page, 'Book') === before, HINT.test(told), await clip(page)]));
    await clip(page, { read: 'missing' });
    await menu(page, 'J2', 'paste-values');
    await sleep(400);
    told = await messages(page);
    say('a browser without a clipboard to read (no readText): the same message, nothing pasted', await record(page, 'Book') === before && (told.match(new RegExp(HINT.source, 'g')) || []).length >= 2, String((told.match(new RegExp(HINT.source, 'g')) || []).length));
    // (asked and allowed: a browser that asks first - the permission is not granted yet - and then lets the page read)
    await clip(page, { read: 'ok', permission: 'prompt', text: 'from\tanother app' });
    await menu(page, 'J2', 'paste');
    book = await saved(page, (t) => !!t.cells.K2);
    say('a browser that asks and then allows: the text is pasted (J2:K2)', book.tabs[0].cells.J2.v === 'from' && book.tabs[0].cells.K2.v === 'another app', J(book.tabs[0].cells.J2 || null));
    // (the keys' copy of another part of the page puts the cells copied here in doubt as well)
    await menu(page, 'A2', 'copy');
    await page.evaluate(() => document.body.dispatchEvent(new ClipboardEvent('copy', { bubbles: true, cancelable: true })));
    await clip(page, { read: 'refused' });
    before = await record(page, 'Book');
    await menu(page, 'J4', 'paste');
    await sleep(400);
    say('something else of the page copied since: the cells copied before are not pasted in its place', await record(page, 'Book') === before);

    // ===========================================================================================================
    // E. the refusals of the keys' paste
    // ===========================================================================================================
    stage = 'E: refusals';
    await clip(page, { read: 'ok', permission: 'granted', text: 'p\tq\nr\ts' });
    before = await record(page, 'Book');
    await menu(page, 'E13', 'paste');   // E13:F14 over a part of F14:H14
    await sleep(400);
    told = await messages(page);
    say('a paste from the menu over a part of a merged cell is refused as the keys\' is: nothing pasted, the message says why', await record(page, 'Book') === before && /paste over a part of a merged cell/.test(told), told.slice(0, 600));
    say('no page errors', errors.length === 0, errors.join(' | '));
  } finally { await context.close(); }
}

async function locked() {
  const { context, page, errors } = await openApp({ open: 'Locked book' });
  try {
    stage = 'locked';
    await page.waitForSelector('[data-testid="sheet-locked"]', { timeout: 30000 });
    await clip(page, { read: 'ok', permission: 'granted', text: 'x\ty' });
    const items = await openMenu(page, 'A2');
    const by = (id) => items.find((x) => x.id === id) || {};
    check('[locked] on a locked sheet Paste and Paste values only are disabled, as Cut is; Copy is not', by('paste').disabled === true && by('paste-values').disabled === true && by('cut').disabled === true && by('copy').disabled === false, J(items.slice(0, 6)));
    const before = await record(page, 'Locked book');
    await item(page, 'sheet-cell-menu-paste').click({ force: true }); await sleep(400);
    check('[locked] ...and choosing it pastes nothing and reads nothing', await record(page, 'Locked book') === before && (await clip(page)).reads === 0);
    check('[locked] no page errors', errors.length === 0, errors.join(' | '));
  } finally { await context.close(); }
}

async function phone() {
  const device = { ...pw.devices['iPhone 14 Pro'], defaultBrowserType: 'chromium' };
  const { context, page, errors } = await openApp({ device });
  const hold = async (locator) => {
    const box = await locator.boundingBox();
    await locator.evaluate((el, at) => el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerType: 'touch', clientX: at.x, clientY: at.y, pointerId: 7 })), { x: box.x + box.width / 2, y: box.y + box.height / 2 });
    await sleep(700);
    await locator.evaluate((el) => el.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 7 })));
    await sleep(200);
  };
  const more = async () => { await page.locator('[data-testid="sheet-more"]').tap(); await page.waitForSelector('[data-testid="sheet-more-menu"]'); return page.evaluate(() => Array.from(document.querySelectorAll('[data-testid="sheet-more-menu"] [data-menu-item]')).map((el) => el.dataset.menuItem)); };
  try {
    stage = 'phone';
    await cell(page, 'A1').tap(); await sleep(200);
    const ids = await more();
    check('[phone] More begins Cut, Copy, Paste, Paste values only, Clear', J(ids.slice(0, 5)) === J(['cut', 'copy', 'paste', 'paste-values', 'clear']), J(ids.slice(0, 6)));
    await page.locator('[data-testid="sheet-more-menu"] [data-menu-item="copy"]').tap(); await sleep(300);
    await cell(page, 'A5').tap(); await sleep(200);
    await more();
    await page.locator('[data-testid="sheet-more-menu"] [data-menu-item="paste"]').tap();
    let book = await saved(page, (t) => names(t).includes('A5:C5'));
    check('[phone] Copy and then Paste from More carry the merged, bold header to A5:C5, without a read of the clipboard', names(book.tabs[0]) === 'A1:C1 A5:C5' && book.tabs[0].cells.A5.b === 1 && (await clip(page)).reads === 0, J([names(book.tabs[0]), await clip(page)]));
    await cell(page, 'A7').tap(); await sleep(200);
    await hold(cell(page, 'A7'));
    const items = await menuItems(page);
    check('[phone] the held cell\'s menu has Cut, Copy, Paste, Paste values only - without keys, a phone has none', J(items.slice(0, 6).map((x) => x.text)) === J(['Edit', 'Cut', 'Copy', 'Paste', 'Paste values only', 'Clear']) && items.slice(0, 6).every((x) => !x.keys), J(items.slice(0, 6)));
    await item(page, 'sheet-cell-menu-paste').tap();
    book = await saved(page, (t) => names(t).includes('A7:C7'));
    check('[phone] ...and its Paste pastes (A7:C7)', names(book.tabs[0]) === 'A1:C1 A5:C5 A7:C7', names(book.tabs[0]));
    check('[phone] no page errors', errors.length === 0, errors.join(' | '));
  } finally { await context.close(); }
}

try {
  await desktop();
  await locked();
  await phone();
} catch (e) {
  check(`the test ran to its end (stage: ${stage})`, false, e && e.stack ? e.stack : String(e));
} finally {
  await stop();
}
console.log(`\n${failed === 0 ? 'ALL PASSED' : `${failed} FAILED`}`);
process.exit(failed ? 1 : 0);
