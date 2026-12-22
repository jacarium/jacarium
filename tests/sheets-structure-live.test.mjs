/**
 * Sheets in the RUNNING app (the Vite dev server, Chromium): the menus of a row number and of a column letter -
 * insert, delete, clear.
 *
 * Nothing of the page reaches the machine: the clipboard is an object of the page, every /api call is answered
 * here; the data is invented.
 *
 *  A. A row number (a right click)
 *     - the menu: Insert row above / below, Delete row, Clear row contents, Hide row, then the filter's entry;
 *     - Delete row: the rows below move up, the totals shrink their ranges, the other tab's formulas follow
 *       (#REF! for the deleted cell); the same row is selected; ONE undo puts the sheet back exactly;
 *     - Clear row contents: the values go, the looks stay;
 *     - several rows selected - Shift and a click on a row number, or a drag along the numbers: the entries name
 *       them (Delete rows 2-4) and act on all; a right click outside the selection speaks of that row only;
 *     - Insert row above / below: an empty row, the rows from there move down, the ranges grow.
 *  B. A column letter: the same entries (left / right) under the sort entries; Delete column moves the columns on
 *     its right and their widths, and the formulas that read it show #REF!; several columns.
 *  C. A locked sheet: the entries are there and disabled.
 *  D. A phone: a finger held on a row number or a column letter opens the same menu; Delete row and Insert column
 *     work there.
 *
 *  E. Hide and show (the same menus)
 *     - Hide column: the column takes no room, a marker sits on the border where it was; the keys step over it,
 *       a selection across it includes it and a copy carries it, formulas still read it; "Show column C" in the
 *       menu of the letter beside it, and a click on the marker, bring it back with its width; one undo step each;
 *     - several columns: Hide columns B-D; a double click on a border fits the selected columns but not a hidden
 *       one;
 *     - Hide row / Show row the same; rows the person hid are apart from the rows a filter hides: taking the
 *       filter off leaves them hidden;
 *     - what is hidden is in the saved sheet and is hidden after a reload; a locked sheet shows no marker; on a
 *       phone the entries are in the held menu and the marker takes a finger.
 *
 * Port SHEETS_STRUCTURE_TEST_PORT (5387).
 * Run: node tests/sheets-structure-live.test.mjs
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
const PORT = Number(process.env.SHEETS_STRUCTURE_TEST_PORT || 5387);
const SHOTS = process.env.SHEETS_SHOTS_DIR || '';
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail !== '' ? ' | ' + String(detail).slice(0, 900) : ''}`); if (!ok) failed++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
if (process.env.SKIP_BROWSER_TESTS) { console.log('SKIP: SKIP_BROWSER_TESTS is set'); process.exit(0); }
let pw;
try { pw = req('playwright-core'); } catch { console.log('SKIP: playwright-core is not installed'); process.exit(0); }
const portFree = (port) => new Promise((resolve) => { const s = createServer(); s.once('error', () => resolve(false)); s.listen(port, '127.0.0.1', () => s.close(() => resolve(true))); });
if (!(await portFree(PORT))) { console.log(`SKIP: port ${PORT} is busy (SHEETS_STRUCTURE_TEST_PORT)`); process.exit(0); }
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
  ['Item', 'Qty', 'Price', 'Total'],
  ['bolt', 4, { v: 2.5, f: 'currency' }, '=B2*C2'],
  [{ v: 'nut', b: 1 }, 10, { v: 0.5, f: 'currency' }, '=B3*C3'],
  ['washer', 20, 0.1, '=B4*C4'],
  ['screw', 8, 1.25, '=B5*C5'],
  ['', '=SUM(B2:B5)', '', '=SUM(D2:D5)'],
];
const sheetText = (tabs) => model.serializeSheet(model.validateSheet({ format: 'jacarium-sheet', version: 1, active: 0, tabs }));
const BOOK = sheetText([
  { id: 't1', name: 'Data', rows: 100, cols: 26, cells: cellsOf(DATA), widths: { C: 150 } },
  { id: 't2', name: 'Summary', rows: 100, cols: 26, cells: cellsOf([['=Data!D6', '=SUM(Data!B2:B5)', '=Data!A3']]) },
  // (the filter hides row 3 - Qty 10 - and the person hid row 5)
  { id: 't3', name: 'Both', rows: 100, cols: 26, cells: cellsOf(DATA.slice(0, 5)), filter: { row: 0, c1: 0, c2: 3, by: { B: { op: 'ne', a: 10 } } }, hidden: { rows: [4] } },
]);

async function openApp({ device = null, open = 'Book' } = {}) {
  const context = await browser.newContext({ ...(device || { viewport: { width: 1500, height: 900 } }), reducedMotion: 'reduce', colorScheme: 'light' });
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
    ids.Book = await db.documents.add({ title: 'Book', kind: 'sheet', content: book, category: 'General', stableId: 'sid-structure', createdAt: now(), updatedAt: now() });
    ids['Locked book'] = await db.documents.add({ title: 'Locked book', kind: 'sheet', content: book, category: 'General', stableId: 'sid-structure-locked', locked: true, createdAt: now(), updatedAt: now() });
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
/** The saved sheet once it satisfies `ok` (the save is debounced) - else as it is. */
const saved = async (page, ok, title = 'Book') => (await waitFor(async () => { const s = await sheetOf(page, title); return s && ok(s.tabs[0], s) ? s : null; })) || sheetOf(page, title);
const rowHead = (page, row) => page.locator(`${ED} [data-testid="sheet-row-header"][data-index="${row - 1}"]`).first();
const colHead = (page, letter) => page.locator(`${ED} [data-testid="sheet-col-header"][data-index="${model.colIndex(letter)}"]`).first();
const menuTexts = (page, testId) => page.evaluate((id) => Array.from(document.querySelectorAll(`[data-testid="${id}"] :is([role="menuitem"], [role="menuitemcheckbox"])`)).map((el) => el.textContent.trim()), testId);
const menuDisabled = (page, testId) => page.evaluate((id) => Array.from(document.querySelectorAll(`[data-testid="${id}"] [role="menuitem"]`)).filter((el) => el.disabled).map((el) => el.textContent.trim()), testId);
const nameBox = async (page) => (await page.locator(`${ED} [data-testid="sheet-name-box"]`).first().textContent()).trim();
const press = (page, id) => page.locator(`${ED} [data-testid="${id}"]`).first().click();
const item = (page, id) => page.locator(`[data-testid="${id}"]`);
const tabsText = (sheet) => J(sheet.tabs.map((t) => ({ cells: t.cells, widths: t.widths, rows: t.rows, cols: t.cols, filter: t.filter || null, hidden: t.hidden || null })));
const heads = (page, kind) => page.evaluate((k) => Array.from(document.querySelectorAll(`[data-testid="sheet-${k}-header"]`)).filter((e) => e.getClientRects().length).map((e) => e.firstChild.textContent.trim()), kind);
const markers = (page, kind) => page.evaluate((k) => Array.from(document.querySelectorAll(`[data-testid="sheet-hidden-${k}"]`)).filter((e) => e.getClientRects().length).map((e) => { const b = e.getBoundingClientRect(); return { title: e.title, label: e.getAttribute('aria-label'), tab: e.tabIndex, x: Math.round(b.left + b.width / 2), y: Math.round(b.top + b.height / 2), w: Math.round(b.width), h: Math.round(b.height) }; }), kind);
const boxOf = async (locator) => { const b = await locator.boundingBox(); return b ? { left: Math.round(b.x), right: Math.round(b.x + b.width), top: Math.round(b.y), bottom: Math.round(b.y + b.height), width: Math.round(b.width) } : null; };
const clipboard = (page) => page.evaluate(() => window.__clipboard[window.__clipboard.length - 1] || '');
const ORIGINAL = tabsText(model.readSheet(BOOK).sheet);
const hold = async (page, locator) => {
  const box = await locator.boundingBox();
  await locator.evaluate((el, at) => el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerType: 'touch', clientX: at.x, clientY: at.y, pointerId: 7 })), { x: box.x + box.width / 2, y: box.y + box.height / 2 });
  await sleep(700);
  await locator.evaluate((el) => el.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 7 })));
  await sleep(200);
};
const undo = async (page) => { await press(page, 'sheet-undo'); await sleep(300); return saved(page, (t, s) => tabsText(s) === ORIGINAL); };

let stage = 'start';
async function desktop() {
  const say = check;
  const { context, page, errors } = await openApp();
  try {
    // ===========================================================================================================
    // A. a row number
    // ===========================================================================================================
    stage = 'A: row menu';
    await cell(page, 'A1').click();
    await rowHead(page, 3).click({ button: 'right' }); await sleep(250);
    let texts = await menuTexts(page, 'sheet-row-menu');
    // (the menus of a number and of a letter have "Freeze row N" / "Freeze column C" after Hide and Show now - tests/sheets-freeze-live.test.mjs)
    say('a right click on a row number: Insert row above / below, Delete row, Clear row contents, Hide row, Freeze row 3, and the filter\'s entry after them', J(texts.slice(0, 6)) === J(['Insert row above', 'Insert row below', 'Delete row', 'Clear row contents', 'Hide row', 'Freeze row 3']) && texts.length === 7 && /^Create filter/.test(texts[6]) && (await menuDisabled(page, 'sheet-row-menu')).length === 0, J(texts));
    await item(page, 'sheet-row-menu-delete').click();
    let book = await saved(page, (t) => t.cells.A3 && t.cells.A3.v === 'washer');
    let t = book.tabs[0];
    say('Delete row: the row is gone and the rows below moved up, with their formulas reading their own row', t.cells.A3.v === 'washer' && t.cells.D3.v === '=B3*C3' && t.cells.A4.v === 'screw' && !Object.values(t.cells).some((c) => c.v === 'nut') && await shown(page, 'A3') === 'washer' && await shown(page, 'D3') === '2', J(t.cells));
    say('...the totals shrink their ranges (SUM(B2:B5) is SUM(B2:B4)) and show the sum without the row', t.cells.B5.v === '=SUM(B2:B4)' && await shown(page, 'B5') === '32' && t.cells.D5.v === '=SUM(D2:D4)' && !t.cells.B6);
    say('...the other tab\'s formulas follow: moved, shrunk, and #REF! for the cell that was deleted', book.tabs[1].cells.A1.v === '=Data!D5' && book.tabs[1].cells.B1.v === '=SUM(Data!B2:B4)' && book.tabs[1].cells.C1.v === '=#REF!', J(book.tabs[1].cells));
    say('...the tab keeps its hundred rows, and the same row is selected', t.rows === 100 && await nameBox(page) === 'A3:Z3' && await page.evaluate(() => document.activeElement && document.activeElement.getAttribute('role') === 'grid'), await nameBox(page));
    await page.locator('[data-testid="sheet-tab"][data-tab-name="Summary"]').click(); await sleep(300);
    const refShown = await shown(page, 'C1');
    await page.locator('[data-testid="sheet-tab"][data-tab-name="Data"]').click(); await sleep(300);
    say('...the other tab shows #REF! there', refShown === '#REF!', refShown);
    book = await undo(page);
    say('ONE undo puts the whole sheet back exactly: values, the formulas\' own text on both tabs, looks, widths', tabsText(book) === ORIGINAL && await shown(page, 'A3') === 'nut' && await shown(page, 'B6') === '42', tabsText(book));

    stage = 'A: clear';
    await rowHead(page, 3).click({ button: 'right' }); await sleep(250);
    await item(page, 'sheet-row-menu-clear').click();
    book = await saved(page, (x) => x.cells.A3 && x.cells.A3.v === undefined);
    t = book.tabs[0];
    say('Clear row contents: the values of the row go, the looks stay (bold, the number format), nothing moves', J(t.cells.A3) === J({ b: 1 }) && J(t.cells.C3) === J({ f: 'currency' }) && !t.cells.B3 && !t.cells.D3 && t.cells.A4.v === 'washer' && t.cells.B6.v === '=SUM(B2:B5)' && await shown(page, 'B6') === '32', J(t.cells));
    await undo(page);

    stage = 'A: several rows';
    await rowHead(page, 2).click(); await sleep(150);
    await rowHead(page, 4).click({ modifiers: ['Shift'] }); await sleep(200);
    const shiftSelected = await nameBox(page);
    await rowHead(page, 3).click({ button: 'right' }); await sleep(250);
    texts = await menuTexts(page, 'sheet-row-menu');
    say('Shift and a click on a row number selects the rows from the selected one to it; the menu inside them names them', shiftSelected === 'A2:Z4' && J(texts.slice(0, 4)) === J(['Insert 3 rows above', 'Insert 3 rows below', 'Delete rows 2–4', 'Clear contents of rows 2–4']), J([shiftSelected, texts]));
    await item(page, 'sheet-row-menu-clear').click();
    book = await saved(page, (x) => !x.cells.B2 && !x.cells.B4);
    t = book.tabs[0];
    say('...Clear contents of rows 2-4 clears the three (the bold of A3 stays), and row 5 is as it was', !t.cells.A2 && J(t.cells.A3) === J({ b: 1 }) && !t.cells.D4 && t.cells.A5.v === 'screw' && await shown(page, 'B6') === '8', J(t.cells));
    await undo(page);
    await page.keyboard.press('Escape');
    // a drag along the row numbers
    const from = await rowHead(page, 4).boundingBox(); const to = await rowHead(page, 5).boundingBox();
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2); await page.mouse.down();
    await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 4 }); await page.mouse.up(); await sleep(200);
    const dragSelected = await nameBox(page);
    await rowHead(page, 5).click({ button: 'right' }); await sleep(250);
    texts = await menuTexts(page, 'sheet-row-menu');
    await item(page, 'sheet-row-menu-delete').click();
    book = await saved(page, (x) => x.cells.B4 && x.cells.B4.v === '=SUM(B2:B3)');
    t = book.tabs[0];
    say('a drag along the row numbers selects them; Delete rows 4-5 removes both - one undo step', dragSelected === 'A4:Z5' && texts[2] === 'Delete rows 4–5' && t.cells.B4.v === '=SUM(B2:B3)' && await shown(page, 'B4') === '14' && !t.cells.A5 && await nameBox(page) === 'A4:Z4', J([dragSelected, texts, t.cells]));
    book = await undo(page);
    say('...and one undo brings both back', tabsText(book) === ORIGINAL);
    await rowHead(page, 2).click(); await rowHead(page, 3).click({ modifiers: ['Shift'] }); await sleep(150);
    await rowHead(page, 6).click({ button: 'right' }); await sleep(250);
    texts = await menuTexts(page, 'sheet-row-menu');
    say('a right click on a row number OUTSIDE the selected rows speaks of that row only', texts[2] === 'Delete row' && texts[0] === 'Insert row above', J(texts));
    await page.keyboard.press('Escape'); await sleep(200);

    stage = 'A: insert';
    await cell(page, 'A1').click();
    await rowHead(page, 3).click({ button: 'right' }); await sleep(250);
    await item(page, 'sheet-row-menu-insert-before').click();
    book = await saved(page, (x) => x.rows === 101);
    t = book.tabs[0];
    say('Insert row above: an empty row 3, the rows from there one down, the ranges over them grown, the new row selected', !t.cells.A3 && t.cells.A4.v === 'nut' && t.cells.A4.b === 1 && t.cells.D4.v === '=B4*C4' && t.cells.B7.v === '=SUM(B2:B6)' && await shown(page, 'B7') === '42' && book.tabs[1].cells.C1.v === '=Data!A4' && await nameBox(page) === 'A3:Z3', J(t.cells));
    await undo(page);
    await rowHead(page, 3).click({ button: 'right' }); await sleep(250);
    await item(page, 'sheet-row-menu-insert-after').click();
    book = await saved(page, (x) => x.rows === 101);
    t = book.tabs[0];
    say('Insert row below: the empty row is row 4', t.cells.A3.v === 'nut' && !t.cells.A4 && t.cells.A5.v === 'washer' && await nameBox(page) === 'A4:Z4', J(t.cells));
    // (a delete takes its rows off the tab's size again, down to a new tab's hundred: no row 101 is left over)
    await rowHead(page, 4).click({ button: 'right' }); await sleep(250);
    await item(page, 'sheet-row-menu-delete').click();
    book = await saved(page, (x) => x.rows === 100);
    say('...and Delete row on the inserted row gives the sheet before: a hundred rows again, no row 101', book.tabs[0].rows === 100 && tabsText(book) === ORIGINAL && await page.locator(`${ED} [data-testid="sheet-grid"]`).first().getAttribute('aria-rowcount') === '101', J([book.tabs[0].rows]));
    await press(page, 'sheet-undo'); await sleep(300);
    book = await saved(page, (x) => x.rows === 101);
    say('...one undo of the delete brings the inserted row back, and the tab\'s 101 rows', book.tabs[0].rows === 101 && !book.tabs[0].cells.A4 && book.tabs[0].cells.A5.v === 'washer', J([book.tabs[0].rows]));
    await undo(page);

    // ===========================================================================================================
    // B. a column letter
    // ===========================================================================================================
    stage = 'B: column menu';
    await cell(page, 'A1').click();
    await colHead(page, 'B').click({ button: 'right' }); await sleep(250);
    texts = await menuTexts(page, 'sheet-column-menu');
    say('a right click on a column letter: under the sort entries, Insert column left / right, Delete column, Clear column contents, Hide column, Freeze column B', texts[0] === 'Sort A to Z' && J(texts.slice(-6)) === J(['Insert column left', 'Insert column right', 'Delete column', 'Clear column contents', 'Hide column', 'Freeze column B']), J(texts));
    await item(page, 'sheet-column-menu-delete').click();
    book = await saved(page, (x) => x.cells.B1 && x.cells.B1.v === 'Price');
    t = book.tabs[0];
    say('Delete column: the columns on its right move left with their cells and their widths', t.cells.B1.v === 'Price' && t.cells.B2.f === 'currency' && t.cells.C1.v === 'Total' && J(t.widths) === J({ B: 150 }) && t.cols === 26 && !t.cells.D2 && await nameBox(page) === 'B1:B100', J([t.widths, t.cells]));
    say('...the formulas that read it say so (#REF!), the others follow their cells; the other tab too', t.cells.C2.v === '=#REF!*B2' && await shown(page, 'C2') === '#REF!' && t.cells.C6.v === '=SUM(C2:C5)' && book.tabs[1].cells.A1.v === '=Data!C6' && book.tabs[1].cells.B1.v === '=SUM(#REF!)', J(book.tabs[1].cells));
    book = await undo(page);
    say('...ONE undo puts it back exactly', tabsText(book) === ORIGINAL && await shown(page, 'D2') === '10', await shown(page, 'D2'));
    await colHead(page, 'B').click({ button: 'right' }); await sleep(250);
    await item(page, 'sheet-column-menu-clear').click();
    book = await saved(page, (x) => !x.cells.B2);
    say('Clear column contents: the values of the column go, nothing moves', !book.tabs[0].cells.B1 && !book.tabs[0].cells.B6 && book.tabs[0].cells.C1.v === 'Price' && await shown(page, 'D2') === '0', J(book.tabs[0].cells));
    await undo(page);
    await colHead(page, 'B').click({ button: 'right' }); await sleep(250);
    await item(page, 'sheet-column-menu-insert-before').click();
    book = await saved(page, (x) => x.cols === 27);
    t = book.tabs[0];
    say('Insert column left: an empty column B, the columns from there one to the right with their widths, the formulas following', !t.cells.B1 && t.cells.C1.v === 'Qty' && t.cells.E2.v === '=C2*D2' && J(t.widths) === J({ D: 150 }) && await shown(page, 'E2') === '10' && await nameBox(page) === 'B1:B100', J([t.widths, t.cells]));
    // (the maintainer's case: the insert made a column AA after Z, and the delete of the inserted column left it there)
    const colCount = () => page.locator(`${ED} [data-testid="sheet-grid"]`).first().getAttribute('aria-colcount');
    const grown = await colCount();
    await colHead(page, 'B').click({ button: 'right' }); await sleep(250);
    await item(page, 'sheet-column-menu-delete').click();
    book = await saved(page, (x) => x.cols === 26);
    say('...and Delete column on the inserted column gives the sheet before: columns A to Z again, no column AA left over', grown === '28' && await colCount() === '27' && book.tabs[0].cols === 26 && tabsText(book) === ORIGINAL && await nameBox(page) === 'B1:B100', J([grown, await colCount(), book.tabs[0].cols]));
    await press(page, 'sheet-undo'); await sleep(300);
    book = await saved(page, (x) => x.cols === 27);
    say('...one undo of the delete brings the inserted column and the tab\'s 27 columns back', book.tabs[0].cols === 27 && !book.tabs[0].cells.B1 && book.tabs[0].cells.C1.v === 'Qty' && await colCount() === '28', J([book.tabs[0].cols]));
    await undo(page);
    await colHead(page, 'B').click(); await colHead(page, 'C').click({ modifiers: ['Shift'] }); await sleep(200);
    const colsSelected = await nameBox(page);
    await colHead(page, 'C').click({ button: 'right' }); await sleep(250);
    texts = await menuTexts(page, 'sheet-column-menu');
    say('columns B:C selected (Shift and a click): the entries name them', colsSelected === 'B1:C100' && J(texts.slice(-6, -1)) === J(['Insert 2 columns left', 'Insert 2 columns right', 'Delete columns B–C', 'Clear contents of columns B–C', 'Hide columns B–C']), J([colsSelected, texts]));
    await item(page, 'sheet-column-menu-delete').click();
    book = await saved(page, (x) => x.cells.B1 && x.cells.B1.v === 'Total');
    say('...Delete columns B-C removes both', book.tabs[0].cells.B1.v === 'Total' && book.tabs[0].cells.B2.v === '=#REF!*#REF!' && J(book.tabs[0].widths) === J({}), J(book.tabs[0].cells));
    book = await undo(page);
    say('...and one undo brings them back', tabsText(book) === ORIGINAL);
    say(`no page errors (${stage})`, errors.length === 0, errors.join(' | '));
  } finally { await context.close(); }
}

async function hiding() {
  const say = (name, ok, detail) => check(`[hide] ${name}`, ok, detail);
  const { context, page, errors, load } = await openApp();
  try {
    // ===========================================================================================================
    // E. hide and show
    // ===========================================================================================================
    stage = 'E: hide a column';
    await cell(page, 'A1').click();
    await colHead(page, 'C').click({ button: 'right' }); await sleep(250);
    let texts = await menuTexts(page, 'sheet-column-menu');
    say('a column letter\'s menu has "Hide column" after its own entries, and no "Show" while nothing is hidden', texts[texts.length - 2] === 'Hide column' && !texts.some((x) => /^Show/.test(x)), J(texts));
    await item(page, 'sheet-column-menu-hide').click();
    let book = await saved(page, (x) => !!x.hidden);
    let letters = await heads(page, 'col');
    const b = await boxOf(colHead(page, 'B')); const d = await boxOf(colHead(page, 'D'));
    let marks = await markers(page, 'cols');
    say('Hide column: C takes no room - D stands beside B - and it is in the saved sheet, with its width kept', J(book.tabs[0].hidden) === J({ cols: [2] }) && J(book.tabs[0].widths) === J({ C: 150 }) && letters.slice(0, 4).join('') === 'ABDE' && d.left === b.right && await cell(page, 'C2').count() === 0, J([book.tabs[0].hidden, letters.slice(0, 5), b, d]));
    say('...a marker sits at the border where it is hidden (just right of it: the border itself stays free to be dragged): a button named "Show column C" (not a tab stop: the grid is the one stop)', marks.length === 1 && marks[0].title === 'Show column C' && marks[0].label === 'Show column C' && marks[0].tab === -1 && marks[0].x > b.right && marks[0].x - b.right <= 12, J(marks));
    say('...the column after it is selected: the selection is not left on what does not show', await nameBox(page) === 'D1:D100', await nameBox(page));
    say('...the formulas still read it: Total is Qty times the hidden Price', await shown(page, 'D2') === '10' && await shown(page, 'D6') === '27', J([await shown(page, 'D2'), await shown(page, 'D6')]));
    await cell(page, 'B2').click();
    await page.keyboard.press('ArrowRight'); const right = await nameBox(page);
    await page.keyboard.press('Tab'); const tabbed = await nameBox(page);
    await page.keyboard.press('Shift+Tab'); await page.keyboard.press('ArrowLeft'); const left = await nameBox(page);
    say('the arrow keys and Tab step over the hidden column: B2 -> D2 -> E2, and back to B2', right === 'D2' && tabbed === 'E2' && left === 'B2', J([right, tabbed, left]));
    await page.keyboard.press('Shift+ArrowRight'); await sleep(150);
    const across = await nameBox(page);
    await cell(page, 'D2').click({ button: 'right' }); await sleep(250);
    await item(page, 'sheet-cell-menu-copy').click(); await sleep(300);
    const copied = await clipboard(page);
    say('a selection across it includes it (B2:D2), and a copy carries the hidden cell', across === 'B2:D2' && copied === '4\t2.5\t10', J([across, copied]));
    // "Show" in the menu of the letter beside it
    await cell(page, 'A1').click();
    await colHead(page, 'B').click({ button: 'right' }); await sleep(250);
    texts = await menuTexts(page, 'sheet-column-menu');
    say('the menu of the letter beside the hidden column has "Show column C"', J(texts.slice(-3, -1)) === J(['Hide column', 'Show column C']), J(texts));
    await item(page, 'sheet-column-menu-show').click();
    book = await saved(page, (x) => !x.hidden);
    letters = await heads(page, 'col');
    say('...Show column C brings it back with the width it had, selected; the marker is gone', !book.tabs[0].hidden && letters.slice(0, 4).join('') === 'ABCD' && (await boxOf(colHead(page, 'C'))).width === 150 && (await markers(page, 'cols')).length === 0 && await nameBox(page) === 'C1:C100', J([letters.slice(0, 5), await boxOf(colHead(page, 'C'))]));
    await press(page, 'sheet-undo'); await sleep(300);
    book = await saved(page, (x) => !!x.hidden);
    say('...one undo hides it again (showing was one step)', J(book.tabs[0].hidden) === J({ cols: [2] }) && (await heads(page, 'col')).slice(0, 4).join('') === 'ABDE');
    marks = await markers(page, 'cols');
    await page.mouse.click(marks[0].x, marks[0].y); await sleep(300);
    book = await saved(page, (x) => !x.hidden);
    say('a click on the marker shows the column - and does not select or resize anything else', !book.tabs[0].hidden && J(book.tabs[0].widths) === J({ C: 150 }) && (await heads(page, 'col')).slice(0, 4).join('') === 'ABCD' && await nameBox(page) === 'C1:C100', J([book.tabs[0].hidden, book.tabs[0].widths, await nameBox(page)]));
    await press(page, 'sheet-undo'); await sleep(300);   // (C hidden again)
    await saved(page, (x) => !!x.hidden);

    stage = 'E: several columns';
    await colHead(page, 'B').click(); await colHead(page, 'D').click({ modifiers: ['Shift'] }); await sleep(200);
    await colHead(page, 'B').click({ button: 'right' }); await sleep(250);
    texts = await menuTexts(page, 'sheet-column-menu');
    say('columns B:D selected across the hidden C: "Hide columns B–D", and "Show column C" for the one hidden among them', J(texts.slice(-3, -1)) === J(['Hide columns B–D', 'Show column C']), J(texts));
    await page.keyboard.press('Escape'); await sleep(200);
    await colHead(page, 'B').click(); await colHead(page, 'D').click({ modifiers: ['Shift'] }); await sleep(200);
    // a double click on a border of the selected columns fits them - never the hidden one
    const edge = await colHead(page, 'B').locator('[data-testid="sheet-col-resize"]').boundingBox();
    await page.mouse.dblclick(edge.x + edge.width / 2, edge.y + edge.height / 2); await sleep(400);
    book = await saved(page, (x) => !!x.widths.B && !!x.widths.D);
    say('a double click on a border fits the selected columns that show (B, D) and leaves the hidden one its width', book.tabs[0].widths.B < 112 && book.tabs[0].widths.D < 112 && book.tabs[0].widths.C === 150, J(book.tabs[0].widths));
    await press(page, 'sheet-undo'); await sleep(300);
    await colHead(page, 'B').click(); await colHead(page, 'D').click({ modifiers: ['Shift'] }); await sleep(200);
    await colHead(page, 'D').click({ button: 'right' }); await sleep(250);
    await item(page, 'sheet-column-menu-hide').click();
    book = await saved(page, (x) => x.hidden && x.hidden.cols && x.hidden.cols.length === 3);
    marks = await markers(page, 'cols');
    say('Hide columns B–D: one marker for the three ("Show columns B–D"), E beside A', J(book.tabs[0].hidden) === J({ cols: [1, 2, 3] }) && (await heads(page, 'col')).slice(0, 3).join('') === 'AEF' && marks.length === 1 && marks[0].title === 'Show columns B–D' && await nameBox(page) === 'E1:E100', J([book.tabs[0].hidden, marks]));
    await page.mouse.click(marks[0].x, marks[0].y); await sleep(300);
    book = await saved(page, (x) => !x.hidden);
    say('...and a click on it shows the three', !book.tabs[0].hidden && (await heads(page, 'col')).slice(0, 5).join('') === 'ABCDE');

    stage = 'E: rows';
    await cell(page, 'A1').click();
    await rowHead(page, 3).click({ button: 'right' }); await sleep(250);
    texts = await menuTexts(page, 'sheet-row-menu');
    await item(page, 'sheet-row-menu-hide').click();
    book = await saved(page, (x) => !!x.hidden);
    let numbers = await heads(page, 'row');
    marks = await markers(page, 'rows');
    const r2 = await boxOf(rowHead(page, 2)); const r4 = await boxOf(rowHead(page, 4));
    say('Hide row (in the row number\'s menu, before the filter\'s entry): row 3 takes no room, a marker "Show row 3" sits between 2 and 4', texts.includes('Hide row') && texts.indexOf('Hide row') < texts.findIndex((x) => /^Create filter/.test(x)) && J(book.tabs[0].hidden) === J({ rows: [2] }) && numbers.slice(0, 4).join(',') === '1,2,4,5' && r4.top === r2.bottom && marks.length === 1 && marks[0].title === 'Show row 3' && Math.abs(marks[0].y - r2.bottom) <= 2 && await nameBox(page) === 'A4:Z4', J([texts, numbers.slice(0, 5), marks, r2, r4]));
    await cell(page, 'A2').click(); await page.keyboard.press('ArrowDown'); const down = await nameBox(page);
    await page.keyboard.press('Enter'); await page.keyboard.press('Shift+Enter'); await page.keyboard.press('ArrowUp'); const up = await nameBox(page);
    say('...the keys step over it (A2 -> A4 -> A2), and the total still counts it', down === 'A4' && up === 'A2' && await shown(page, 'B6') === '42', J([down, up, await shown(page, 'B6')]));
    await rowHead(page, 4).click({ button: 'right' }); await sleep(250);
    texts = await menuTexts(page, 'sheet-row-menu');
    await item(page, 'sheet-row-menu-show').click();
    book = await saved(page, (x) => !x.hidden);
    say('...the menu of the row number beside it has "Show row 3", which brings it back', texts.includes('Show row 3') && !book.tabs[0].hidden && (await heads(page, 'row')).slice(0, 4).join(',') === '1,2,3,4' && await nameBox(page) === 'A3:Z3', J(texts));
    // the first rows and the last column hidden: the marker is at the edge
    await rowHead(page, 1).click(); await rowHead(page, 2).click({ modifiers: ['Shift'] });
    await rowHead(page, 2).click({ button: 'right' }); await sleep(250);
    await item(page, 'sheet-row-menu-hide').click();
    book = await saved(page, (x) => !!x.hidden);
    marks = await markers(page, 'rows');
    say('rows 1-2 hidden: the marker "Show rows 1–2" is at the top of row 3, inside the grid', J(book.tabs[0].hidden) === J({ rows: [0, 1] }) && (await heads(page, 'row'))[0] === '3' && marks.length === 1 && marks[0].title === 'Show rows 1–2' && marks[0].y > (await boxOf(rowHead(page, 3))).top, J(marks));
    await page.mouse.click(marks[0].x, marks[0].y); await sleep(300);
    await saved(page, (x) => !x.hidden);

    stage = 'E: reload';
    await colHead(page, 'C').click({ button: 'right' }); await sleep(250);
    await item(page, 'sheet-column-menu-hide').click();
    await rowHead(page, 3).click({ button: 'right' }); await sleep(250);
    await item(page, 'sheet-row-menu-hide').click();
    book = await saved(page, (x) => x.hidden && x.hidden.rows && x.hidden.cols);
    await sleep(1200);
    await load();
    book = await sheetOf(page);
    say('what is hidden is in the saved sheet and is hidden after a reload: column C and row 3, each with its marker', J(book.tabs[0].hidden) === J({ rows: [2], cols: [2] }) && (await heads(page, 'col')).slice(0, 4).join('') === 'ABDE' && (await heads(page, 'row')).slice(0, 3).join(',') === '1,2,4' && (await markers(page, 'cols')).length === 1 && (await markers(page, 'rows')).length === 1, J(book.tabs[0].hidden));

    stage = 'E: filter';
    await page.locator('[data-testid="sheet-tab"][data-tab-name="Both"]').click(); await sleep(400);
    numbers = await heads(page, 'row');
    marks = await markers(page, 'rows');
    say('a tab with a filter and a hidden row: the filter hides row 3, the person hid row 5 - only the hidden row has a marker', numbers.slice(0, 4).join(',') === '1,2,4,6' && marks.length === 1 && marks[0].title === 'Show row 5', J([numbers.slice(0, 5), marks]));
    await rowHead(page, 1).click({ button: 'right' }); await sleep(250);
    await item(page, 'sheet-row-menu-filter').click();
    book = await saved(page, (x, sheet) => !sheet.tabs[2].filter);
    numbers = await heads(page, 'row');
    say('...Remove filter brings the filter\'s row back and leaves the hidden row hidden: the two are apart', !book.tabs[2].filter && J(book.tabs[2].hidden) === J({ rows: [4] }) && numbers.slice(0, 5).join(',') === '1,2,3,4,6', J(numbers.slice(0, 6)));
    say(`no page errors (${stage})`, errors.length === 0, errors.join(' | '));
  } finally { await context.close(); }
}

async function locked() {
  const { context, page, errors } = await openApp({ open: 'Locked book' });
  try {
    stage = 'locked';
    await page.waitForSelector('[data-testid="sheet-locked"]', { timeout: 30000 });
    await rowHead(page, 3).click({ button: 'right' }); await sleep(250);
    const rows = await menuDisabled(page, 'sheet-row-menu');
    await page.keyboard.press('Escape'); await sleep(200);
    await colHead(page, 'B').click({ button: 'right' }); await sleep(250);
    const cols = await menuDisabled(page, 'sheet-column-menu');
    await item(page, 'sheet-column-menu-delete').click({ force: true }).catch(() => {}); await sleep(400);
    const book = await sheetOf(page, 'Locked book');
    check('[locked] a locked sheet: the row\'s and the column\'s entries are there and disabled, and nothing changes', ['Insert row above', 'Insert row below', 'Delete row', 'Clear row contents'].every((x) => rows.includes(x)) && ['Insert column left', 'Insert column right', 'Delete column', 'Clear column contents'].every((x) => cols.includes(x)) && tabsText(book) === ORIGINAL, J([rows, cols]));
    await page.keyboard.press('Escape'); await sleep(200);
    await page.locator('[data-testid="sheet-tab"][data-tab-name="Both"]').click(); await sleep(400);
    const numbers = await heads(page, 'row');
    await rowHead(page, 4).click({ button: 'right' }); await sleep(250);
    const disabled = await menuDisabled(page, 'sheet-row-menu');
    check('[locked] a hidden row stays hidden, without a marker (showing it would change the sheet); "Hide row" and "Show row 5" are disabled', numbers.slice(0, 4).join(',') === '1,2,4,6' && (await markers(page, 'rows')).length === 0 && disabled.includes('Hide row') && disabled.includes('Show row 5'), J([numbers.slice(0, 5), disabled]));
    check('[locked] no page errors', errors.length === 0, errors.join(' | '));
  } finally { await context.close(); }
}

async function phone() {
  const device = { ...pw.devices['iPhone 14 Pro'], defaultBrowserType: 'chromium' };
  const { context, page, errors } = await openApp({ device });
  try {
    stage = 'phone';
    await hold(page, rowHead(page, 3));
    const texts = await menuTexts(page, 'sheet-row-menu');
    if (texts.length) await item(page, 'sheet-row-menu-delete').tap();
    let book = await saved(page, (x) => x.cells.A3 && x.cells.A3.v === 'washer');
    check('[phone] a finger held on a row number opens its menu with the same entries; Delete row deletes it', J(texts.slice(0, 4)) === J(['Insert row above', 'Insert row below', 'Delete row', 'Clear row contents']) && book.tabs[0].cells.A3.v === 'washer' && book.tabs[0].cells.B5.v === '=SUM(B2:B4)', J([texts, book.tabs[0].cells]));
    await hold(page, colHead(page, 'B'));
    const cols = await menuTexts(page, 'sheet-column-menu');
    if (cols.length) { const it = item(page, 'sheet-column-menu-insert-before'); await it.scrollIntoViewIfNeeded(); await it.tap(); }
    book = await saved(page, (x) => x.cols === 27);
    check('[phone] ...and on a column letter: Insert column left puts an empty column there', J(cols.slice(-6, -1)) === J(['Insert column left', 'Insert column right', 'Delete column', 'Clear column contents', 'Hide column']) && !book.tabs[0].cells.B1 && book.tabs[0].cells.C1.v === 'Qty', J([cols, book.tabs[0].cells]));
    await hold(page, colHead(page, 'C'));
    const hideMenu = await menuTexts(page, 'sheet-column-menu');
    if (hideMenu.length) { const it = item(page, 'sheet-column-menu-hide'); await it.scrollIntoViewIfNeeded(); await it.tap(); }
    book = await saved(page, (x) => !!x.hidden);
    const marks = await markers(page, 'cols');
    check('[phone] Hide column in the held menu hides the column; the marker is large enough for a finger', hideMenu.includes('Hide column') && J(book.tabs[0].hidden) === J({ cols: [2] }) && marks.length === 1 && marks[0].w >= 24 && marks[0].h >= 24, J([hideMenu, book.tabs[0].hidden, marks]));
    if (marks.length) await page.touchscreen.tap(marks[0].x, marks[0].y);
    book = await saved(page, (x) => !x.hidden);
    check('[phone] ...and a tap on it shows the column', !book.tabs[0].hidden, J(book.tabs[0].hidden || null));
    check('[phone] no page errors', errors.length === 0, errors.join(' | '));
  } finally { await context.close(); }
}

try {
  await desktop();
  await hiding();
  await locked();
  await phone();
} catch (e) {
  check(`the test ran to its end (stage: ${stage})`, false, e && e.stack ? e.stack : String(e));
} finally {
  await stop();
}
console.log(`\n${failed === 0 ? 'ALL PASSED' : `${failed} FAILED`}`);
process.exit(failed ? 1 : 0);
