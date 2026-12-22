/**
 * Sheets in the RUNNING app (the Vite dev server, Chromium): merged cells.
 *
 * Nothing of the page reaches the machine: the clipboard is an object of the page, every /api call is answered
 * here; the data is invented.
 *
 *  A. The toolbar's Merge (a button with a menu: Merge all, Merge rows, Merge columns, Unmerge)
 *     - with one cell selected nothing can be merged: the entries are disabled;
 *     - Merge all over A1:C1 (the other cells are empty: no question): ONE cell as wide as the three, the cells it
 *       covers are not in the page, the name box says A1:C1; saved in the sheet;
 *     - with a merge selected the button is Unmerge's (icon, name), and Unmerge is the menu's first entry.
 *  B. Selection and keys: a click anywhere in the merge selects it; the arrow keys, Tab and Enter step over it as
 *     one cell; a selection extended into it grows to cover it; a double click edits its upper-left cell in a
 *     field as wide as the merge.
 *  C. Values in the other cells: the app asks first ("Merging keeps only the upper-left value") - Cancel changes
 *     nothing, Merge merges; a formula that read a covered cell reads an empty one; one undo step.
 *     Merge rows and Merge columns, from the toolbar and from the cell's menu; Unmerge; undo.
 *  D. With the rest: sort and fill over merged cells are refused with a message; copy and paste inside the app
 *     carry the merge; a paste over a part of a merge is refused; Delete row shrinks a merge; a hidden column
 *     inside a merge takes its room out of it; a column is not fitted to a merged cell.
 *  E. After a reload the merges are there. A locked sheet shows them and its Merge is disabled. A phone: the
 *     held cell's menu and More have the entries.
 *
 * SHEETS_SHOTS_DIR: a folder to save screenshots in, prefix merge-.
 * Port SHEETS_MERGE_TEST_PORT (5389).
 * Run: node tests/sheets-merge-live.test.mjs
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
const PORT = Number(process.env.SHEETS_MERGE_TEST_PORT || 5389);
const SHOTS = process.env.SHEETS_SHOTS_DIR || '';
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail !== '' ? ' | ' + String(detail).slice(0, 900) : ''}`); if (!ok) failed++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
if (process.env.SKIP_BROWSER_TESTS) { console.log('SKIP: SKIP_BROWSER_TESTS is set'); process.exit(0); }
let pw;
try { pw = req('playwright-core'); } catch { console.log('SKIP: playwright-core is not installed'); process.exit(0); }
const portFree = (port) => new Promise((resolve) => { const s = createServer(); s.once('error', () => resolve(false)); s.listen(port, '127.0.0.1', () => s.close(() => resolve(true))); });
if (!(await portFree(PORT))) { console.log(`SKIP: port ${PORT} is busy (SHEETS_MERGE_TEST_PORT)`); process.exit(0); }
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

function installStandIns() {
  window.__clipboard = [];
  const fake = { writeText: async (text) => { window.__clipboard.push(String(text)); }, readText: async () => '', write: async () => {}, read: async () => [] };
  try { Object.defineProperty(Navigator.prototype, 'clipboard', { configurable: true, get: () => fake }); } catch { /* defined below */ }
  try { Object.defineProperty(navigator, 'clipboard', { configurable: true, get: () => fake }); } catch { /* the prototype's is used */ }
}

// --- the sheets of the test (invented) ----------------------------------------------------------------------------
const cellsOf = (rows) => { const cells = {}; rows.forEach((row, r) => row.forEach((v, c) => { if (v !== null && v !== '') cells[model.cellKey(r, c)] = typeof v === 'object' ? v : { v }; })); return cells; };
const DATA = [
  [{ v: 'Quarter', b: 1, a: 'c' }, '', '', 'Total'],
  ['north', 1, 2, '=SUM(B2:C2)'],
  ['south', 3, 4, '=SUM(B3:C3)'],
  ['east', 5, 6, '=SUM(B4:C4)'],
  ['', '', '', '=C2+C3'],
];
const sheetText = (tabs) => model.serializeSheet(model.validateSheet({ format: 'jacarium-sheet', version: 1, active: 0, tabs }));
const BOOK = sheetText([
  { id: 't1', name: 'Data', rows: 100, cols: 26, cells: cellsOf(DATA) },
  { id: 't2', name: 'Merged', rows: 100, cols: 26, cells: cellsOf([['Title over three', '', '', 'x'], ['a', 'b', 'c', 'd']]), merges: [{ r1: 0, c1: 0, r2: 0, c2: 2 }, { r1: 3, c1: 1, r2: 5, c2: 2 }] },
]);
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
    ids.Book = await db.documents.add({ title: 'Book', kind: 'sheet', content: book, category: 'General', stableId: 'sid-merge', createdAt: now(), updatedAt: now() });
    ids['Locked book'] = await db.documents.add({ title: 'Locked book', kind: 'sheet', content: book, category: 'General', stableId: 'sid-merge-locked', locked: true, createdAt: now(), updatedAt: now() });
    localStorage.setItem('documentOpenTabs', JSON.stringify([{ id: ids[title], title, category: 'General' }]));
    localStorage.setItem('currentDocumentId', JSON.stringify(ids[title]));
  }, { book: BOOK, title: open });
  const load = async () => {
    await page.reload({ waitUntil: 'load' });
    await page.waitForSelector(appUp, { timeout: 60000 });
    await page.waitForSelector('[data-testid="sheet-grid"]', { timeout: 30000 });
    await sleep(1200);
    for (let i = 0; i < 6; i++) { const b = page.getByRole('button', { name: /^Got it!$/ }); if (await b.count()) { await b.first().click().catch(() => {}); await sleep(300); break; } await sleep(200); }
  };
  await load();
  return { context, page, errors, load };
}

// --- helpers on a page -----------------------------------------------------------------------------------------
const J = JSON.stringify;
const ED = '[data-testid="sheet-editor"]:visible';
const cell = (page, ref) => page.locator(`${ED} [data-testid="sheet-cell"][data-cell="${ref}"]`).first();
const shown = async (page, ref) => (await cell(page, ref).count() ? (await cell(page, ref).textContent()) : null);
const record = (page, title) => page.evaluate(async (t) => { const { db } = await import('/src/db/database.js'); const d = (await db.documents.toArray()).find((x) => x.title === t); return d ? d.content : null; }, title);
const sheetOf = async (page, title = 'Book') => { const text = await record(page, title); return text ? model.readSheet(text).sheet : null; };
const waitFor = async (fn, ms = 8000) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) return v; await sleep(120); } };
const saved = async (page, ok, title = 'Book') => (await waitFor(async () => { const s = await sheetOf(page, title); return s && ok(s.tabs[0], s) ? s : null; })) || sheetOf(page, title);
const names = (tab) => (tab.merges || []).map((x) => `${model.cellKey(x.r1, x.c1)}:${model.cellKey(x.r2, x.c2)}`).join(' ');
const nameBox = async (page) => (await page.locator(`${ED} [data-testid="sheet-name-box"]`).first().textContent()).trim();
const press = (page, id) => page.locator(`${ED} [data-testid="${id}"]`).first().click();
const item = (page, id) => page.locator(`[data-testid="${id}"]`);
const boxOf = async (locator) => { const b = await locator.boundingBox(); return b ? { left: Math.round(b.x), right: Math.round(b.x + b.width), top: Math.round(b.y), bottom: Math.round(b.y + b.height), width: Math.round(b.width), height: Math.round(b.height) } : null; };
const colHead = (page, letter) => page.locator(`${ED} [data-testid="sheet-col-header"][data-index="${model.colIndex(letter)}"]`).first();
const rowHead = (page, row) => page.locator(`${ED} [data-testid="sheet-row-header"][data-index="${row - 1}"]`).first();
const select = async (page, from, to) => { await cell(page, from).click(); if (to) await cell(page, to).click({ modifiers: ['Shift'] }); await sleep(150); };
/** The toolbar's Merge menu, opened: [{ id, text, disabled }]. */
const openMerge = async (page) => { await press(page, 'sheet-merge'); await page.waitForSelector('[data-testid="sheet-merge-menu"]'); return page.evaluate(() => Array.from(document.querySelectorAll('[data-testid="sheet-merge-menu"] [role="menuitem"]')).map((el) => ({ id: el.dataset.menuItem, text: el.textContent.trim(), disabled: el.getAttribute('aria-disabled') === 'true' }))); };
const choose = (page, id) => page.locator(`[data-testid="sheet-merge-menu"] [data-menu-item="${id}"]`).click();
const cellMenu = async (page, ref) => { await cell(page, ref).click({ button: 'right' }); await sleep(250); return page.evaluate(() => Array.from(document.querySelectorAll('[data-testid="sheet-cell-menu"] [role="menuitem"]')).map((el) => ({ text: el.textContent.trim(), disabled: el.disabled }))); };
const dialog = (page) => page.getByRole('dialog').filter({ hasText: 'Merging keeps only the upper-left value' });
const clipboardEvent = (page, kind, text = null) => page.evaluate(({ k, t }) => {
  const grid = Array.from(document.querySelectorAll('[data-testid="sheet-grid"]')).find((g) => g.offsetParent !== null);
  const data = new DataTransfer();
  if (t !== null) data.setData('text/plain', t);
  const event = new ClipboardEvent(k, { bubbles: true, cancelable: true, clipboardData: data });
  grid.dispatchEvent(event);
  return data.getData('text/plain');
}, { k: kind, t: text });
/** The messages the app gave (they go to Notifications - the bell - as every message of a sheet does): the panel's text. */
const messages = async (page) => {
  await page.locator('[data-testid="rail-notifications"]').first().click(); await sleep(500);
  const text = await page.evaluate(() => document.body.innerText);
  await page.keyboard.press('Escape'); await sleep(300);
  return text;
};
const mergeButton = (page) => page.locator(`${ED} [data-testid="sheet-merge"]`).first().evaluate((el) => ({ title: el.title, label: el.getAttribute('aria-label'), disabled: el.disabled, popup: el.getAttribute('aria-haspopup'), svg: el.querySelectorAll('svg').length, icon: (el.querySelector('svg').getAttribute('class') || '') }));
const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `merge-${name}.png`) }); };
const undo = async (page, ok) => { await press(page, 'sheet-undo'); await sleep(300); return saved(page, ok); };

let stage = 'start';
async function desktop() {
  const say = check;
  const { context, page, errors, load } = await openApp();
  try {
    // ===========================================================================================================
    // A. the toolbar's Merge
    // ===========================================================================================================
    stage = 'A: toolbar';
    await cell(page, 'A2').click();
    const toolbar = page.getByRole('toolbar', { name: 'Sheet toolbar' });
    let button = await mergeButton(page);
    const order = await page.evaluate(() => Array.from(document.querySelector('[data-testid="sheet-toolbar"]').querySelectorAll('button')).map((b) => b.dataset.testid));
    say('the toolbar has Merge cells after Borders: an icon button with a name that opens a menu', await toolbar.getByRole('button', { name: 'Merge cells' }).count() === 1 && button.title === 'Merge cells' && button.svg === 1 && order.indexOf('sheet-merge') === order.indexOf('sheet-borders') + 1 && /merge/.test(button.icon), J([button, order]));
    let menu = await openMerge(page);
    say('its menu: Merge all, Merge rows, Merge columns, Unmerge - all disabled with a single cell selected', J(menu.map((x) => x.text)) === J(['Merge all', 'Merge rows', 'Merge columns', 'Unmerge']) && menu.every((x) => x.disabled), J(menu));
    await page.locator('[data-testid="sheet-merge-menu"] [data-menu-item="all"]').click({ force: true }); await sleep(250);
    say('...and choosing a disabled entry does nothing', !(await sheetOf(page)).tabs[0].merges && await page.locator('[data-testid="sheet-merge-menu"]').count() === 1);
    await page.keyboard.press('Escape'); await sleep(200);
    await select(page, 'E2', 'E4');
    menu = await openMerge(page);
    say('E2:E4 selected, a single column: Merge all and Merge columns, not Merge rows (a single column has none to merge)', J(menu.map((x) => [x.text, x.disabled])) === J([['Merge all', false], ['Merge rows', true], ['Merge columns', false], ['Unmerge', true]]), J(menu));
    await page.keyboard.press('Escape'); await sleep(200);
    await select(page, 'A1', 'C1');
    const a1Before = await boxOf(cell(page, 'A1')); const c1Before = await boxOf(cell(page, 'C1'));
    menu = await openMerge(page);
    say('A1:C1 selected: the three merges are offered as they make sense - Merge all and Merge rows, not Merge columns (a single row has none to merge), and no Unmerge', J(menu.map((x) => x.disabled)) === J([false, false, true, true]), J(menu));
    await choose(page, 'all');
    let book = await saved(page, (t) => !!t.merges);
    const merged = await cell(page, 'A1').evaluate((el) => ({ merge: el.dataset.merge, colspan: el.getAttribute('aria-colspan'), rowspan: el.getAttribute('aria-rowspan'), text: el.textContent, weight: getComputedStyle(el).fontWeight, justify: getComputedStyle(el).justifyContent, role: el.getAttribute('role'), inRow: el.parentElement.getAttribute('role') }));
    const a1 = await boxOf(cell(page, 'A1'));
    say('Merge all (the other cells are empty: no question asked): A1:C1 is in the saved sheet', names(book.tabs[0]) === 'A1:C1' && await dialog(page).count() === 0, names(book.tabs[0]));
    say('...ONE cell as wide as the three, with the upper-left cell\'s value and looks (bold, centred); the cells it covers are not in the page', merged.merge === 'A1:C1' && merged.colspan === '3' && merged.rowspan === null && merged.text === 'Quarter' && Number(merged.weight) >= 600 && merged.justify === 'center' && merged.role === 'gridcell' && merged.inRow === 'row' && a1.left === a1Before.left && a1.right === c1Before.right && await cell(page, 'B1').count() === 0 && await cell(page, 'C1').count() === 0, J([merged, a1, a1Before, c1Before]));
    const outline = await boxOf(page.locator(`${ED} [data-testid="sheet-active"]`).first());
    say('...the name box says A1:C1 and the active cell\'s outline is around the whole merge (no range tint: it is one cell)', await nameBox(page) === 'A1:C1' && outline.left === a1.left && outline.right === a1.right && await page.locator(`${ED} [data-testid="sheet-selection"]`).count() === 0, J([await nameBox(page), outline]));
    button = await mergeButton(page);
    menu = await openMerge(page);
    say('with a merge selected the button is Unmerge\'s - its name and its icon - and Unmerge is the menu\'s first entry; Merge all has nothing to do', button.title === 'Unmerge cells' && /split/.test(button.icon) && menu[0].text === 'Unmerge' && !menu[0].disabled && menu[1].text === 'Merge all' && menu[1].disabled, J([button, menu]));
    await page.keyboard.press('Escape'); await sleep(200);
    await shot(page, 'merged-header');

    // ===========================================================================================================
    // B. selection and keys
    // ===========================================================================================================
    stage = 'B: keys';
    await cell(page, 'D3').click();
    await page.mouse.click(a1.right - 12, a1.top + a1.height / 2); await sleep(150);
    say('a click anywhere in the merge (its right end) selects the whole merge', await nameBox(page) === 'A1:C1', await nameBox(page));
    const walk = [];
    await page.keyboard.press('ArrowRight'); walk.push(await nameBox(page));
    await page.keyboard.press('ArrowLeft'); walk.push(await nameBox(page));
    await page.keyboard.press('Tab'); walk.push(await nameBox(page));
    await page.keyboard.press('Shift+Tab'); walk.push(await nameBox(page));
    await page.keyboard.press('ArrowDown'); walk.push(await nameBox(page));
    await page.keyboard.press('ArrowUp'); walk.push(await nameBox(page));
    await page.keyboard.press('Enter'); walk.push(await nameBox(page));
    await cell(page, 'C2').click(); await page.keyboard.press('ArrowUp'); walk.push(await nameBox(page));
    say('the arrow keys, Tab and Enter step over the merge as one cell: right of it is D1, back is the merge, below it A2; up from C2 is the merge', J(walk) === J(['D1', 'A1:C1', 'D1', 'A1:C1', 'A2', 'A1:C1', 'A2', 'A1:C1']), J(walk));
    await cell(page, 'D2').click(); await page.keyboard.press('Shift+ArrowUp'); const up = await nameBox(page);
    await page.keyboard.press('Shift+ArrowLeft'); const into = await nameBox(page);
    say('a selection extended into the merge grows to cover it: D1:D2, then A1:D2', up === 'D1:D2' && into === 'A1:D2' && await page.locator(`${ED} [data-testid="sheet-selection"]`).count() === 1, J([up, into]));
    await cell(page, 'D3').click();
    await page.mouse.dblclick(a1.right - 12, a1.top + a1.height / 2); await sleep(250);
    const field = await boxOf(page.locator('[data-testid="sheet-cell-editor"]').first());
    const draft = await page.locator('[data-testid="sheet-cell-editor"]').first().inputValue();
    await page.keyboard.press(`${MOD}+a`); await page.keyboard.type('Year'); await page.keyboard.press('Enter');
    book = await saved(page, (t) => t.cells.A1 && t.cells.A1.v === 'Year');
    say('a double click in the merge edits its upper-left cell, in a field as wide as the merge; Enter goes on to the cell below it', !!field && field.left === a1.left && Math.abs(field.right - a1.right) <= 1 && draft === 'Quarter' && book.tabs[0].cells.A1.v === 'Year' && book.tabs[0].cells.A1.b === 1 && !book.tabs[0].cells.B1 && await nameBox(page) === 'A2', J([field, draft, await nameBox(page)]));

    // ===========================================================================================================
    // C. values in the other cells; the three merges; unmerge; undo
    // ===========================================================================================================
    stage = 'C: confirm';
    await select(page, 'B2', 'C2');
    const menuTexts = await cellMenu(page, 'B2');
    say('the cell\'s menu has the same entries', J(menuTexts.slice(-4).map((x) => x.text)) === J(['Merge all', 'Merge rows', 'Merge columns', 'Unmerge']) && J(menuTexts.slice(-4).map((x) => x.disabled)) === J([false, false, true, true]), J(menuTexts));
    await item(page, 'sheet-cell-menu-merge-all').click(); await sleep(300);
    const asked = await dialog(page).count();
    const buttons = await dialog(page).getByRole('button').allTextContents();
    await shot(page, 'confirm');
    await dialog(page).getByRole('button', { name: 'Cancel' }).click(); await sleep(300);
    book = await sheetOf(page);
    say('other cells of the merge hold values: the app asks first - "Merging keeps only the upper-left value", Merge / Cancel - and Cancel changes nothing', asked === 1 && buttons.some((x) => x.trim() === 'Merge') && buttons.some((x) => x.trim() === 'Cancel') && names(book.tabs[0]) === 'A1:C1' && book.tabs[0].cells.C2.v === 2 && await dialog(page).count() === 0, J([asked, buttons, names(book.tabs[0])]));
    await select(page, 'B2', 'C2');
    await cellMenu(page, 'B2');
    await item(page, 'sheet-cell-menu-merge-all').click(); await sleep(300);
    await dialog(page).getByRole('button', { name: 'Merge' }).click();
    book = await saved(page, (t) => names(t) === 'A1:C1 B2:C2');
    say('...Merge: B2:C2 is one cell with the upper-left value (1); the other value is gone, and the formulas that read it read an empty cell', names(book.tabs[0]) === 'A1:C1 B2:C2' && book.tabs[0].cells.B2.v === 1 && !book.tabs[0].cells.C2 && await shown(page, 'B2') === '1' && await shown(page, 'D2') === '1' && await shown(page, 'D5') === '4' && await nameBox(page) === 'B2:C2', J([names(book.tabs[0]), await shown(page, 'D2'), await shown(page, 'D5')]));
    book = await undo(page, (t) => names(t) === 'A1:C1');
    say('...ONE undo takes the merge back and brings the value back', names(book.tabs[0]) === 'A1:C1' && book.tabs[0].cells.C2.v === 2 && await shown(page, 'D2') === '3' && await cell(page, 'C2').count() === 1);

    stage = 'C: the three merges';
    await select(page, 'B2', 'C4');
    await openMerge(page); await choose(page, 'rows'); await sleep(300);
    await dialog(page).getByRole('button', { name: 'Merge' }).click();
    book = await saved(page, (t) => (t.merges || []).length === 4);
    say('Merge rows (the toolbar): each row of B2:C4 is a merge of its own, keeping its first value', names(book.tabs[0]) === 'A1:C1 B2:C2 B3:C3 B4:C4' && J([await shown(page, 'B2'), await shown(page, 'B3'), await shown(page, 'B4')]) === J(['1', '3', '5']) && await cell(page, 'C3').count() === 0, names(book.tabs[0]));
    await shot(page, 'horizontal');
    await undo(page, (t) => names(t) === 'A1:C1');
    await select(page, 'B2', 'C4');
    await cellMenu(page, 'B3');
    await item(page, 'sheet-cell-menu-merge-cols').click(); await sleep(300);
    await dialog(page).getByRole('button', { name: 'Merge' }).click();
    book = await saved(page, (t) => (t.merges || []).length === 3);
    const tall = await cell(page, 'B2').evaluate((el) => ({ rowspan: el.getAttribute('aria-rowspan'), colspan: el.getAttribute('aria-colspan') }));
    const b2 = await boxOf(cell(page, 'B2')); const a2 = await boxOf(cell(page, 'A2')); const a4 = await boxOf(cell(page, 'A4'));
    say('Merge columns (the cell\'s menu): each column of B2:C4 is a merge of its own, three rows high', names(book.tabs[0]) === 'A1:C1 B2:B4 C2:C4' && tall.rowspan === '3' && tall.colspan === null && b2.top === a2.top && b2.bottom === a4.bottom && await shown(page, 'C2') === '2' && await cell(page, 'B3').count() === 0, J([names(book.tabs[0]), tall, b2, a2, a4]));
    await cell(page, 'A3').click(); await page.keyboard.press('ArrowRight'); const sideways = await nameBox(page);
    await page.keyboard.press('ArrowDown'); const below = await nameBox(page);
    say('...the keys: right of A3 is the merge B2:B4, and down from it is B5', sideways === 'B2:B4' && below === 'B5', J([sideways, below]));
    await shot(page, 'vertical');
    stage = 'C: unmerge';
    await select(page, 'A2');
    await page.keyboard.press('ArrowRight');
    await openMerge(page); await choose(page, 'unmerge');
    book = await saved(page, (t) => names(t) === 'A1:C1 C2:C4');
    say('Unmerge (the toolbar, the merge selected): separate cells again - the value stays in the upper one, the others are empty', names(book.tabs[0]) === 'A1:C1 C2:C4' && book.tabs[0].cells.B2.v === 1 && !book.tabs[0].cells.B3 && await cell(page, 'B3').count() === 1 && await shown(page, 'B3') === '' && await nameBox(page) === 'B2:B4', J([names(book.tabs[0]), await nameBox(page)]));
    book = await undo(page, (t) => names(t) === 'A1:C1 B2:B4 C2:C4');
    say('...one undo merges it again', names(book.tabs[0]) === 'A1:C1 B2:B4 C2:C4');
    book = await undo(page, (t) => names(t) === 'A1:C1');
    say('...and another takes the vertical merges back with their values (3, 4, 5, 6 are there again)', names(book.tabs[0]) === 'A1:C1' && book.tabs[0].cells.B3.v === 3 && book.tabs[0].cells.C4.v === 6);

    // ===========================================================================================================
    // D. with the rest
    // ===========================================================================================================
    stage = 'D: sort and fill';
    await select(page, 'B3', 'C3');
    await openMerge(page); await choose(page, 'all'); await sleep(300);
    await dialog(page).getByRole('button', { name: 'Merge' }).click();
    book = await saved(page, (t) => names(t) === 'A1:C1 B3:C3');
    await cell(page, 'A2').click();
    await colHead(page, 'A').click({ button: 'right' }); await sleep(250);
    await item(page, 'sheet-column-menu-sort-asc').click();
    await sleep(500);
    book = await sheetOf(page);
    say('sorting rows that hold a merged cell is refused: nothing moves', book.tabs[0].cells.A2.v === 'north' && book.tabs[0].cells.A4.v === 'east' && names(book.tabs[0]) === 'A1:C1 B3:C3', J(book.tabs[0].cells.A2));
    await select(page, 'B2', 'B3');
    await page.keyboard.press(`${MOD}+d`);
    await sleep(500);
    book = await sheetOf(page);
    say('Fill down over a merged cell is refused: nothing is written', book.tabs[0].cells.B3.v === 3 && names(book.tabs[0]) === 'A1:C1 B3:C3', J(book.tabs[0].cells.B3));

    stage = 'D: copy and paste';
    await select(page, 'B3');
    const tsv = await clipboardEvent(page, 'copy');
    await cell(page, 'F8').click();
    await clipboardEvent(page, 'paste', tsv);
    book = await saved(page, (t) => names(t).includes('F8:G8'));
    say('copy and paste inside the app carry the merge: B3:C3 pasted at F8 is the merge F8:G8 with its value', tsv === '3\t' && names(book.tabs[0]) === 'A1:C1 B3:C3 F8:G8' && book.tabs[0].cells.F8.v === 3 && await cell(page, 'F8').getAttribute('data-merge') === 'F8:G8', J([tsv, names(book.tabs[0])]));
    await cell(page, 'G9').click();
    await select(page, 'B2');
    const one = await clipboardEvent(page, 'copy');
    await select(page, 'E7', 'F7');
    await page.keyboard.press('Escape');
    await cell(page, 'E7').click();
    await clipboardEvent(page, 'paste', 'x\ty\nz\tw');
    await sleep(500);
    book = await sheetOf(page);
    say('a paste that would cover a part of a merged cell (E7:F8 over F8:G8) is refused: nothing is pasted', one === '1' && !book.tabs[0].cells.E7 && book.tabs[0].cells.F8.v === 3 && names(book.tabs[0]) === 'A1:C1 B3:C3 F8:G8', J(book.tabs[0].cells.E7 || null));
    const told = await messages(page);
    say('...each refusal says why, in Notifications (the bell), as every message of a sheet does: the sort, the fill and the paste', /cannot be sorted: unmerge them first/.test(told) && /Fill does not work across merged cells/.test(told) && /paste over a part of a merged cell/.test(told), told.split('\n').filter((l) => /merged/.test(l)).join(' | '));
    await select(page, 'F8');
    await clipboardEvent(page, 'cut');
    book = await saved(page, (t) => names(t) === 'A1:C1 B3:C3');
    say('Cut takes the value and leaves separate cells where the merge was', names(book.tabs[0]) === 'A1:C1 B3:C3' && !book.tabs[0].cells.F8, names(book.tabs[0]));

    stage = 'D: rows, hidden columns, fit';
    await select(page, 'F2', 'H5');
    await openMerge(page); await choose(page, 'all');
    book = await saved(page, (t) => names(t).includes('F2:H5'));
    const f2 = await boxOf(cell(page, 'F2'));
    await rowHead(page, 3).click({ button: 'right' }); await sleep(250);
    await item(page, 'sheet-row-menu-delete').click();
    book = await saved(page, (t) => names(t).includes('F2:H4'));
    say('Delete row 3 (inside F2:H5, and the row of B3:C3): the tall merge shrinks to F2:H4, the merge of the deleted row is gone', names(book.tabs[0]) === 'A1:C1 F2:H4' && (await boxOf(cell(page, 'F2'))).height < f2.height, names(book.tabs[0]));
    book = await undo(page, (t) => names(t) === 'A1:C1 F2:H5 B3:C3');
    say('...one undo puts both merges back', names(book.tabs[0]) === 'A1:C1 F2:H5 B3:C3');
    await colHead(page, 'G').click({ button: 'right' }); await sleep(250);
    await item(page, 'sheet-column-menu-hide').click();
    book = await saved(page, (t) => !!t.hidden);
    const narrowed = await boxOf(cell(page, 'F2'));
    await shot(page, 'hidden-column-in-merge');
    const fHead = await boxOf(colHead(page, 'F')); const hHead = await boxOf(colHead(page, 'H'));
    say('a hidden column inside a merge takes its room out of it: F2:H5 is as wide as F and H', narrowed.left === fHead.left && narrowed.right === hHead.right && narrowed.width === f2.width - 112 && names(book.tabs[0]).includes('F2:H5'), J([narrowed, f2]));
    await colHead(page, 'H').click(); await sleep(150);
    await colHead(page, 'H').click({ button: 'right' }); await sleep(250);
    const colMenu = await page.evaluate(() => Array.from(document.querySelectorAll('[data-testid="sheet-column-menu-delete"]')).map((el) => el.textContent.trim()));
    await page.keyboard.press('Escape'); await sleep(200);
    say('a selected column that a merge reaches out of: the selection shows the merge whole (F1:H100), and the column\'s menu still acts on that column alone ("Delete column")', await nameBox(page) === 'F1:H100' && J(colMenu) === J(['Delete column']), J([await nameBox(page), colMenu]));
    await undo(page, (t) => !t.hidden);
    await select(page, 'F2');
    await page.keyboard.type('a text much longer than a column is wide'); await page.keyboard.press('Enter');
    await saved(page, (t) => !!t.cells.F2);
    const edge = await colHead(page, 'F').locator('[data-testid="sheet-col-resize"]').boundingBox();
    await page.mouse.dblclick(edge.x + edge.width / 2, edge.y + edge.height / 2); await sleep(500);
    book = await sheetOf(page);
    say('a double click on F\'s border does not fit the column to the merged cell\'s text (a merge has the room of its merge)', !book.tabs[0].widths.F, J(book.tabs[0].widths));

    // ===========================================================================================================
    // E. reload
    // ===========================================================================================================
    stage = 'E: reload';
    await sleep(1200);
    const before = names((await sheetOf(page)).tabs[0]);
    await load();
    book = await sheetOf(page);
    say('after a reload the merges are there, drawn as before', names(book.tabs[0]) === before && before === 'A1:C1 F2:H5 B3:C3' && await cell(page, 'A1').getAttribute('data-merge') === 'A1:C1' && await cell(page, 'F2').getAttribute('data-merge') === 'F2:H5' && await cell(page, 'G3').count() === 0, before);
    await page.locator('[data-testid="sheet-tab"][data-tab-name="Merged"]').click(); await sleep(400);
    const second = await cell(page, 'B4').evaluate((el) => ({ merge: el.dataset.merge, rowspan: el.getAttribute('aria-rowspan'), colspan: el.getAttribute('aria-colspan') }));
    say('a sheet that came with merges (another tab) shows them', await cell(page, 'A1').getAttribute('data-merge') === 'A1:C1' && second.merge === 'B4:C6' && second.rowspan === '3' && second.colspan === '2', J(second));
    say(`no page errors (${stage})`, errors.length === 0, errors.join(' | '));
  } finally { await context.close(); }
}

async function locked() {
  const { context, page, errors } = await openApp({ open: 'Locked book' });
  try {
    stage = 'locked';
    await page.waitForSelector('[data-testid="sheet-locked"]', { timeout: 30000 });
    await page.locator('[data-testid="sheet-tab"][data-tab-name="Merged"]').click(); await sleep(400);
    await cell(page, 'A1').click();
    const button = await mergeButton(page);
    const menu = await cellMenu(page, 'A1');
    check('[locked] a locked sheet shows its merges; the toolbar\'s button is disabled, and so are the entries of the cell\'s menu', await cell(page, 'A1').getAttribute('data-merge') === 'A1:C1' && await nameBox(page) === 'A1:C1' && button.disabled && menu.slice(-4).every((x) => x.disabled), J([button, menu.slice(-4)]));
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
  try {
    stage = 'phone';
    await cell(page, 'B3').tap(); await sleep(150);
    await page.locator('[data-testid="sheet-more"]').tap(); await page.waitForSelector('[data-testid="sheet-more-menu"]');
    const more = await page.evaluate(() => Array.from(document.querySelectorAll('[data-testid="sheet-more-menu"] [data-menu-item^="merge-"]')).map((el) => ({ id: el.dataset.menuItem, text: el.textContent.trim(), disabled: el.getAttribute('aria-disabled') === 'true' })));
    check('[phone] More has "Merge cells": the four entries, disabled with one cell selected', J(more.map((x) => x.text)) === J(['Merge all', 'Merge rows', 'Merge columns', 'Unmerge']) && more.every((x) => x.disabled), J(more));
    await page.keyboard.press('Escape'); await sleep(250);
    await page.locator('[data-testid="sheet-tab"][data-tab-name="Merged"]').tap(); await sleep(400);
    await cell(page, 'A1').tap(); await sleep(200);
    const selected = await nameBox(page);
    await hold(cell(page, 'A1'));
    const entries = await page.evaluate(() => Array.from(document.querySelectorAll('[data-testid="sheet-cell-menu"] [role="menuitem"]')).map((el) => ({ text: el.textContent.trim(), disabled: el.disabled })));
    const unmergeItem = item(page, 'sheet-cell-menu-merge-unmerge');
    if (await unmergeItem.count()) { await unmergeItem.scrollIntoViewIfNeeded(); await unmergeItem.tap(); }
    const book = await waitFor(async () => { const s = await sheetOf(page); return s && (s.tabs[1].merges || []).length === 1 ? s : null; });
    check('[phone] a tap on a merge selects it; a finger held on it opens the cell\'s menu, where Unmerge unmerges it', selected === 'A1:C1' && entries.some((x) => x.text === 'Unmerge' && !x.disabled) && !!book && names(book.tabs[1]) === 'B4:C6', J([selected, entries.slice(-4)]));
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
