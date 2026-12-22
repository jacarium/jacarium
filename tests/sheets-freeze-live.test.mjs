/**
 * Sheets in the RUNNING app (the Vite dev server, Chromium): the frozen row and the frozen column.
 *
 * Nothing of the page reaches the machine: the clipboard is an object of the page, every /api call is answered
 * here; the data is invented.
 *
 *  A. A row number's menu has "Freeze row N". The frozen row is where it belongs until the grid is scrolled past
 *     it; then it stays at the top, under the column letters, the rows before it gone and the rows after it
 *     scrolling under it, a thicker line under it; scrolled back it is in its own place again.
 *  B. Held at the top it is still the row: a click selects its cell (the outline is on it), typing edits it in
 *     place; the arrow keys bring a cell into view under it, never behind it.
 *  C. Sort A to Z of a column's menu leaves the frozen row - and the rows before it - where they are; one undo.
 *  D. "Freeze row M" on another row moves the freeze; the frozen row's own menu has "Unfreeze row N".
 *  E. The same for a column: "Freeze column B" - held at the left beside the row numbers, its letter with it;
 *     with both, the cell where they cross stays in the corner. One undo step each.
 *  F. After a reload the freeze is there. Unfreeze takes it off.
 *  G. Merged cells: a merge across the frozen row is refused with a message, and so is freezing a row that holds
 *     a part of a merged cell; a merge that lies in the frozen row is held with it.
 *  H. Rows inserted and deleted move the frozen row; deleting it unfreezes.
 *  I. A locked sheet: the freeze shows and holds, Freeze / Unfreeze are disabled. A phone: the row is held
 *     while a finger's scroll moves the grid.
 *
 * SHEETS_SHOTS_DIR: a folder to save screenshots in, prefix freeze-.
 * Port SHEETS_FREEZE_TEST_PORT (5393).
 * Run: node tests/sheets-freeze-live.test.mjs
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
const PORT = Number(process.env.SHEETS_FREEZE_TEST_PORT || 5393);
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail !== '' ? ' | ' + String(detail).slice(0, 900) : ''}`); if (!ok) failed++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
if (process.env.SKIP_BROWSER_TESTS) { console.log('SKIP: SKIP_BROWSER_TESTS is set'); process.exit(0); }
let pw;
try { pw = req('playwright-core'); } catch { console.log('SKIP: playwright-core is not installed'); process.exit(0); }
const portFree = (port) => new Promise((resolve) => { const s = createServer(); s.once('error', () => resolve(false)); s.listen(port, '127.0.0.1', () => s.close(() => resolve(true))); });
if (!(await portFree(PORT))) { console.log(`SKIP: port ${PORT} is busy (SHEETS_FREEZE_TEST_PORT)`); process.exit(0); }
let browser;
try { browser = await pw.chromium.launch(); } catch (e) { console.log(`SKIP: Chromium could not start (${String(e.message).split('\n')[0]})`); process.exit(0); }
const vite = reapOnExit(spawn(process.execPath, [path.join(REPO, 'node_modules', 'vite', 'bin', 'vite.js'), '--port', String(PORT), '--strictPort'], { cwd: REPO, stdio: 'ignore' }));
const URL_ = `http://localhost:${PORT}/`;
let ready = false;
for (let i = 0; i < 240 && !ready; i++) { try { ready = (await fetch(URL_)).ok; } catch { await sleep(250); } }
const stop = async () => { try { await browser.close(); } catch { /* gone */ } try { vite.kill('SIGTERM'); } catch { /* gone */ } };
if (!ready) { console.log('SKIP: the Vite dev server did not come up'); await stop(); process.exit(0); }
const SHOTS = process.env.SHEETS_SHOTS_DIR || '';
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

const model = await import(path.join(REPO, 'src/utils/sheets/model.js'));
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';

function installStandIns() {
  const fake = { writeText: async () => {}, readText: async () => '', write: async () => {}, read: async () => [] };
  try { Object.defineProperty(Navigator.prototype, 'clipboard', { configurable: true, get: () => fake }); } catch { /* defined below */ }
  try { Object.defineProperty(navigator, 'clipboard', { configurable: true, get: () => fake }); } catch { /* the prototype's is used */ }
}

// --- the sheets of the test (invented) ----------------------------------------------------------------------------
const cellsOf = (rows) => { const cells = {}; rows.forEach((row, r) => row.forEach((v, c) => { if (v !== null && v !== '') cells[model.cellKey(r, c)] = typeof v === 'object' ? v : { v }; })); return cells; };
// rows 1-2 before the titles, the titles in row 3, forty rows of data after them - item-40 down to item-01
const DATA = [['zeta', 9, 'before'], ['yak', 8, 'before'], [{ v: 'Name', b: 1 }, { v: 'Qty', b: 1 }, { v: 'Note', b: 1 }]];
for (let k = 40; k >= 1; k--) DATA.push([`item-${String(k).padStart(2, '0')}`, k, `note ${k}`]);
const sheetText = (extra = {}) => model.serializeSheet(model.validateSheet({ format: 'jacarium-sheet', version: 1, active: 0, tabs: [{ id: 't1', name: 'Data', rows: 100, cols: 26, cells: cellsOf(DATA), ...extra }] }));
const BOOK = sheetText();
const LOCKED = sheetText({ frozen: { row: 2, col: 0 } });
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
  await page.evaluate(async ({ book, lockedBook, title }) => {
    const { db } = await import('/src/db/database.js');
    await db.documents.clear();
    const now = () => new Date();
    const ids = {};
    ids.Book = await db.documents.add({ title: 'Book', kind: 'sheet', content: book, category: 'General', stableId: 'sid-freeze', createdAt: now(), updatedAt: now() });
    ids['Locked book'] = await db.documents.add({ title: 'Locked book', kind: 'sheet', content: lockedBook, category: 'General', stableId: 'sid-freeze-locked', locked: true, createdAt: now(), updatedAt: now() });
    localStorage.setItem('documentOpenTabs', JSON.stringify([{ id: ids[title], title, category: 'General' }]));
    localStorage.setItem('currentDocumentId', JSON.stringify(ids[title]));
  }, { book: BOOK, lockedBook: LOCKED, title: open });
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
const frozenOf = async (page, title = 'Book') => ((await sheetOf(page, title)).tabs[0].frozen) || null;
const names = (tab) => (tab.merges || []).map((x) => `${model.cellKey(x.r1, x.c1)}:${model.cellKey(x.r2, x.c2)}`).join(' ');
const nameBox = async (page) => (await page.locator(`${ED} [data-testid="sheet-name-box"]`).first().textContent()).trim();
const item = (page, id) => page.locator(`[data-testid="${id}"]`);
const colHead = (page, letter) => page.locator(`${ED} [data-testid="sheet-col-header"][data-index="${model.colIndex(letter)}"]`).first();
const rowHead = (page, row) => page.locator(`${ED} [data-testid="sheet-row-header"][data-index="${row - 1}"]`).first();
const select = async (page, from, to) => { await cell(page, from).click(); if (to) await cell(page, to).click({ modifiers: ['Shift'] }); await sleep(150); };
const boxOf = async (locator) => { if (!(await locator.count())) return null; const b = await locator.boundingBox(); return b ? { left: Math.round(b.x), right: Math.round(b.x + b.width), top: Math.round(b.y), bottom: Math.round(b.y + b.height) } : null; };
const near = (a, b, by = 1) => Math.abs(a - b) <= by;
/** The grid scrolled to a place (as a wheel or a finger does: the scroll position itself). */
const scrollTo = async (page, top, left = null) => { await page.evaluate(({ t, l }) => { const g = Array.from(document.querySelectorAll('[data-testid="sheet-grid"]')).find((x) => x.offsetParent !== null); g.scrollTop = t; if (l !== null) g.scrollLeft = l; }, { t: top, l: left }); await sleep(350); };
const scrollOf = (page) => page.evaluate(() => { const g = Array.from(document.querySelectorAll('[data-testid="sheet-grid"]')).find((x) => x.offsetParent !== null); return { top: g.scrollTop, left: g.scrollLeft }; });
/** The cell that is on top at a point of the window: what a click there would hit. */
const cellAtPoint = (page, x, y) => page.evaluate(({ px, py }) => { const el = document.elementFromPoint(px, py); const c = el && el.closest ? el.closest('[data-cell]') : null; return c ? c.dataset.cell : null; }, { px: x, py: y });
const lines = (page) => page.evaluate(() => Array.from(document.querySelectorAll('[data-testid="sheet-editor"] [data-testid="sheet-freeze-line"]')).filter((el) => el.offsetParent !== null).map((el) => el.dataset.axis)).then((list) => [...new Set(list)].sort().join(','));
const menuTexts = (page, id) => page.evaluate((testId) => Array.from(document.querySelectorAll(`[data-testid="${testId}"] [role="menuitem"]`)).map((el) => ({ text: el.textContent.trim(), disabled: el.disabled })), id);
/** A row number's menu, opened: its entries, and `freeze` - the Freeze / Unfreeze one (the filter's entry is after it). */
const freezeOf = (id) => (list) => Object.assign(list, { freeze: list.find((x) => /^(Unf|F)reeze /.test(x.text)) || { text: '', disabled: null } });
const rowMenu = async (page, row) => { await rowHead(page, row).click({ button: 'right' }); await sleep(250); return freezeOf()(await menuTexts(page, 'sheet-row-menu')); };
const colMenu = async (page, letter) => { await colHead(page, letter).click({ button: 'right' }); await sleep(250); return menuTexts(page, 'sheet-column-menu'); };
const messages = async (page) => {
  const bell = page.locator('[data-testid="rail-notifications"]').first();
  await bell.click(); await sleep(500);
  const text = await page.evaluate(() => document.body.innerText.replace(/\s+/g, ' '));
  await bell.click(); await sleep(400);
  return text;
};
const press = (page, id) => page.locator(`${ED} [data-testid="${id}"]`).first().click();
const shot = async (page, name) => { if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: path.join(SHOTS, `freeze-${name}.png`) }); } };
const column = async (page, letter, from, to) => { const s = await sheetOf(page); const out = []; for (let r = from; r <= to; r++) { const c = s.tabs[0].cells[`${letter}${r}`]; out.push(c ? c.v : null); } return out; };

let stage = 'start';
async function desktop() {
  const say = check;
  const { context, page, errors, load } = await openApp();
  try {
    // ===========================================================================================================
    // A. freeze a row; it stays at the top once scrolled past
    // ===========================================================================================================
    stage = 'A: freeze a row';
    await cell(page, 'A1').click();
    let menu = await rowMenu(page, 3);
    say('a row number\'s menu has "Freeze row 3" after Hide row', menu.freeze.text === 'Freeze row 3' && !menu.freeze.disabled && menu.indexOf(menu.freeze) === menu.findIndex((x) => x.text === 'Hide row') + 1, J(menu.map((x) => x.text)));
    await item(page, 'sheet-row-menu-freeze').click();
    await saved(page, (t) => !!t.frozen);
    say('Freeze row 3: saved with the sheet as the tab\'s frozen row', J(await frozenOf(page)) === J({ row: 2 }), J(await frozenOf(page)));
    const letters = await boxOf(colHead(page, 'A'));
    let a2 = await boxOf(cell(page, 'A2')); let a3 = await boxOf(cell(page, 'A3')); let a4 = await boxOf(cell(page, 'A4'));
    say('not scrolled: the frozen row is in its own place, between rows 2 and 4, and no line marks it', near(a3.top, a2.bottom) && near(a4.top, a3.bottom) && await lines(page) === '' && await rowHead(page, 3).getAttribute('data-frozen') === 'true', J([a2, a3, a4, await lines(page)]));
    const rowH = a3.bottom - a3.top;
    await scrollTo(page, 2 * rowH - 6);
    a3 = await boxOf(cell(page, 'A3'));
    say('scrolled, but not past it: it scrolls with the rest (six pixels under the letters)', near(a3.top, letters.bottom + 6) && await lines(page) === '', J([a3, letters]));
    await scrollTo(page, 600);
    a3 = await boxOf(cell(page, 'A3'));
    const n3 = await boxOf(rowHead(page, 3));
    const under = await cellAtPoint(page, a3.left + 20, a3.bottom + 6);
    say('scrolled past it (600 px): row 3 stays at the top, right under the column letters, its number with it', near(a3.top, letters.bottom) && near(n3.top, letters.bottom) && await shown(page, 'A3') === 'Name' && await shown(page, 'C3') === 'Note', J([a3, n3, letters]));
    say('...it lies over the rows that scroll under it: a point in it is its cell, the cell under it a row of the data far down', await cellAtPoint(page, a3.left + 20, a3.top + 6) === 'A3' && /^A(2[0-9]|3[0-9])$/.test(under || ''), J([await cellAtPoint(page, a3.left + 20, a3.top + 6), under]));
    say('...the rows before it have scrolled away, and a thicker line marks it while it is held', await cell(page, 'A1').count() === 0 && await cell(page, 'A2').count() === 0 && await lines(page) === 'row', await lines(page));
    await shot(page, 'row-held');
    await scrollTo(page, 2400);
    a3 = await boxOf(cell(page, 'A3'));
    say('...and far down (2400 px, past the window of rows in the page) it is still there', !!a3 && near(a3.top, letters.bottom), J(a3));
    await scrollTo(page, 0);
    a2 = await boxOf(cell(page, 'A2')); a3 = await boxOf(cell(page, 'A3'));
    say('scrolled back: it is in its own place again, under row 2, and the line is gone', near(a3.top, a2.bottom) && near(a2.top, letters.bottom + rowH) && await lines(page) === '', J([a2, a3]));

    // ===========================================================================================================
    // B. held at the top it is still the row
    // ===========================================================================================================
    stage = 'B: the held row';
    await scrollTo(page, 600);
    a3 = await boxOf(cell(page, 'A3'));
    const b3 = await boxOf(cell(page, 'B3'));
    await page.mouse.click(b3.left + 20, b3.top + 6); await sleep(250);
    const outline = await boxOf(page.locator(`${ED} [data-frozen-row] [data-cell="B3"] [data-testid="sheet-active"]`).first());
    say('a click on the held row selects its cell - B3 - with the outline on it, and the grid stays where it is', await nameBox(page) === 'B3' && !!outline && near(outline.top, b3.top) && near(outline.left, b3.left) && near((await scrollOf(page)).top, 600) && await page.locator(`${ED} [data-testid="sheet-active"]`).count() === 1, J([await nameBox(page), outline, await scrollOf(page)]));
    await page.keyboard.press('F2'); await sleep(250);
    const field = await boxOf(page.locator(`${ED} [data-testid="sheet-cell-editor"]`).first());
    await page.keyboard.type('!'); await page.keyboard.press('Escape'); await sleep(200);
    say('...editing it opens the field where the row is held', !!field && near(field.top, b3.top, 2) && near(field.left, b3.left, 2), J([field, b3]));
    await page.keyboard.type('Amount'); await page.keyboard.press('Tab');
    let book = await saved(page, (t) => t.cells.B3.v === 'Amount');
    say('...and typing over it changes row 3', book.tabs[0].cells.B3.v === 'Amount' && await shown(page, 'B3') === 'Amount', J(book.tabs[0].cells.B3));
    await press(page, 'sheet-undo'); await sleep(300);
    await scrollTo(page, 600);
    const lowName = await cellAtPoint(page, a3.left + 20, a3.bottom + 6 * rowH + 6);
    await page.mouse.click(a3.left + 20, a3.bottom + 6 * rowH + 6); await sleep(200);
    for (let i = 0; i < 9; i++) { await page.keyboard.press('ArrowUp'); await sleep(60); }
    await sleep(300);
    const active = await boxOf(page.locator(`${ED} [data-testid="sheet-active"]`).first());
    a3 = await boxOf(cell(page, 'A3'));
    const lowRow = Number(String(lowName).slice(1));
    say('the arrow keys up, past where the held row is: the active cell is brought into view UNDER it, not behind it', await nameBox(page) === `A${lowRow - 9}` && near(a3.top, letters.bottom) && active.top >= a3.bottom - 1 && active.top <= a3.bottom + rowH, J([lowName, await nameBox(page), active, a3]));
    await page.keyboard.press(`${MOD}+Home`); await sleep(300);

    // ===========================================================================================================
    // C. sorting leaves it in place
    // ===========================================================================================================
    stage = 'C: sort';
    await cell(page, 'A5').click();
    menu = await colMenu(page, 'A');
    say('a column letter\'s menu: Sort A to Z, Sort Z to A - no "Data has header row"; it ends with "Freeze column A"', menu[0].text === 'Sort A to Z' && menu[1].text === 'Sort Z to A' && !menu.some((x) => /header row/.test(x.text)) && menu[menu.length - 1].text === 'Freeze column A', J(menu.map((x) => x.text)));
    await item(page, 'sheet-column-menu-sort-asc').click();
    await saved(page, (t) => t.cells.A4.v === 'item-01');
    say('Sort A to Z with row 3 frozen: the rows after it are sorted (item-01 … item-40), row 3 and the rows before it stay', J(await column(page, 'A', 1, 6)) === J(['zeta', 'yak', 'Name', 'item-01', 'item-02', 'item-03']) && J(await column(page, 'B', 3, 5)) === J(['Qty', 1, 2]) && J(await column(page, 'A', 43, 43)) === J(['item-40']), J(await column(page, 'A', 1, 6)));
    await press(page, 'sheet-undo'); await sleep(300);
    await saved(page, (t) => t.cells.A4.v === 'item-40');
    say('...one undo takes the sort back, and the row is still frozen', J(await column(page, 'A', 3, 4)) === J(['Name', 'item-40']) && J(await frozenOf(page)) === J({ row: 2 }));

    // ===========================================================================================================
    // D. move the freeze, unfreeze
    // ===========================================================================================================
    stage = 'D: move';
    menu = await rowMenu(page, 3);
    say('the frozen row\'s own menu has "Unfreeze row 3"', menu.freeze.text === 'Unfreeze row 3', J(menu.map((x) => x.text)));
    await page.keyboard.press('Escape'); await sleep(200);
    menu = await rowMenu(page, 1);
    say('another row\'s menu has "Freeze row 1", saying whose place it takes', /^Freeze row 1\s*In place of row 3$/.test(menu.freeze.text), J(menu.freeze));
    await item(page, 'sheet-row-menu-freeze').click();
    await saved(page, (t) => t.frozen && t.frozen.row === 0);
    await scrollTo(page, 600);
    let a1 = await boxOf(cell(page, 'A1'));
    say('Freeze row 1 moves the freeze: one row is frozen, row 1 - held at the top when scrolled, row 3 scrolling away with the rest', J(await frozenOf(page)) === J({ row: 0 }) && !!a1 && near(a1.top, letters.bottom) && await cell(page, 'A3').count() === 0 && await page.locator(`${ED} [data-frozen-row]`).count() === 1, J([await frozenOf(page), a1]));
    await scrollTo(page, 0);

    // ===========================================================================================================
    // E. a column
    // ===========================================================================================================
    stage = 'E: a column';
    await colHead(page, 'B').click({ button: 'right' }); await sleep(250);
    await item(page, 'sheet-column-menu-freeze').click();
    await saved(page, (t) => t.frozen && t.frozen.col === 1);
    const numbers = await boxOf(rowHead(page, 5));
    let a5 = await boxOf(cell(page, 'A5')); let b5 = await boxOf(cell(page, 'B5'));
    say('Freeze column B: saved beside the frozen row; not scrolled it is in its own place, right of column A', J(await frozenOf(page)) === J({ row: 0, col: 1 }) && near(b5.left, a5.right) && near(a5.left, numbers.right) && await lines(page) === '', J([await frozenOf(page), a5, b5]));
    await scrollTo(page, 0, 700);
    b5 = await boxOf(cell(page, 'B5'));
    let bLetter = await boxOf(colHead(page, 'B'));
    say('scrolled to the right past it (700 px): column B stays at the left, right beside the row numbers - its cells and its letter', near(b5.left, numbers.right) && near(bLetter.left, numbers.right) && near(bLetter.top, letters.top) && await shown(page, 'B5') === '39', J([b5, bLetter, numbers]));
    say('...it lies over the columns that scroll under it, column A has scrolled away, and a thicker line marks it', await cellAtPoint(page, b5.left + 10, b5.top + 6) === 'B5' && /^[G-L]5$/.test(await cellAtPoint(page, b5.right + 30, b5.top + 6) || '') && await cell(page, 'A5').count() === 0 && await lines(page) === 'col', J([await cellAtPoint(page, b5.right + 30, b5.top + 6), await lines(page)]));
    await scrollTo(page, 600, 700);
    const b1 = await boxOf(cell(page, 'B1'));
    b5 = await boxOf(cell(page, 'B30'));
    say('scrolled both ways: the cell where the frozen row and column cross (B1) stays in the corner, over both; both lines show', !!b1 && near(b1.top, letters.bottom) && near(b1.left, numbers.right) && await cellAtPoint(page, b1.left + 10, b1.top + 6) === 'B1' && !!b5 && near(b5.left, numbers.right) && await lines(page) === 'col,row', J([b1, b5, await lines(page)]));
    await shot(page, 'both-held');
    // (the arrow keys to the left: the active cell shows right of the held column)
    const cPoint = await cellAtPoint(page, b1.right + 400, b1.bottom + 100);
    await page.mouse.click(b1.right + 400, b1.bottom + 100); await sleep(200);
    for (let i = 0; i < 4; i++) { await page.keyboard.press('ArrowLeft'); await sleep(60); }
    await sleep(300);
    const activeC = await boxOf(page.locator(`${ED} [data-testid="sheet-active"]`).first());
    const held = await boxOf(cell(page, 'B30'));
    say('the arrow keys left, past where the held column is: the active cell shows RIGHT of it, not behind it', !!cPoint && activeC.left >= held.right - 1, J([cPoint, await nameBox(page), activeC, held]));
    await scrollTo(page, 0, 0);
    a5 = await boxOf(cell(page, 'A5')); b5 = await boxOf(cell(page, 'B5'));
    say('scrolled back: column B is in its own place again', near(b5.left, a5.right) && await lines(page) === '', J([a5, b5]));
    menu = await colMenu(page, 'B');
    say('the frozen column\'s own menu has "Unfreeze column B"', menu[menu.length - 1].text === 'Unfreeze column B', J(menu.map((x) => x.text)));
    await page.keyboard.press('Escape'); await sleep(200);
    await press(page, 'sheet-undo'); await sleep(300);
    await saved(page, (t) => t.frozen && t.frozen.col === undefined);
    say('one undo: the column is not frozen any more, the row still is; another: row 3 is the frozen one again', J(await frozenOf(page)) === J({ row: 0 }) && await (async () => { await press(page, 'sheet-undo'); await sleep(300); await saved(page, (t) => t.frozen && t.frozen.row === 2); return J(await frozenOf(page)) === J({ row: 2 }); })(), J(await frozenOf(page)));
    await press(page, 'sheet-redo'); await sleep(300); await press(page, 'sheet-redo'); await sleep(300);
    await saved(page, (t) => t.frozen && t.frozen.col === 1);

    // ===========================================================================================================
    // F. a reload; unfreeze
    // ===========================================================================================================
    stage = 'F: reload';
    await sleep(800);
    await load();
    await scrollTo(page, 600, 700);
    a1 = await boxOf(cell(page, 'B1'));
    say('after a reload the freeze is there (row 1 and column B, redone): held when scrolled', J(await frozenOf(page)) === J({ row: 0, col: 1 }) && !!a1 && near(a1.top, letters.bottom) && near(a1.left, numbers.right), J([await frozenOf(page), a1]));
    await scrollTo(page, 0, 0);
    await rowMenu(page, 1);
    await item(page, 'sheet-row-menu-freeze').click(); await sleep(300);
    await colMenu(page, 'B');
    await item(page, 'sheet-column-menu-freeze').click();
    book = await saved(page, (t) => !t.frozen);
    await scrollTo(page, 600, 700);
    say('Unfreeze row 1 and Unfreeze column B: nothing is frozen (the key is gone), and scrolled nothing stays', !book.tabs[0].frozen && !/frozen/.test(await record(page, 'Book')) && await cell(page, 'A1').count() === 0 && await cell(page, 'B30').count() === 0 && await page.locator(`${ED} [data-frozen-row]`).count() === 0 && await lines(page) === '', J(book.tabs[0].frozen || null));
    await scrollTo(page, 0, 0);

    // ===========================================================================================================
    // G. merged cells
    // ===========================================================================================================
    stage = 'G: merges';
    await rowMenu(page, 3);
    await item(page, 'sheet-row-menu-freeze').click();
    await saved(page, (t) => !!t.frozen);
    await select(page, 'E3', 'E4');
    await press(page, 'sheet-merge'); await page.waitForSelector('[data-testid="sheet-merge-menu"]');
    await page.locator('[data-testid="sheet-merge-menu"] [data-menu-item="all"]').click(); await sleep(400);
    let told = await messages(page);
    say('a merge across the frozen row (E3:E4, row 3 frozen) is refused, with a message', !(await sheetOf(page)).tabs[0].merges && /cannot reach across the frozen row 3/.test(told), told.slice(0, 400));
    await select(page, 'E3', 'G3');
    await press(page, 'sheet-merge'); await page.waitForSelector('[data-testid="sheet-merge-menu"]');
    await page.locator('[data-testid="sheet-merge-menu"] [data-menu-item="all"]').click();
    book = await saved(page, (t) => !!t.merges);
    await cell(page, 'E3').dblclick(); await sleep(200); await page.keyboard.type('Wide title'); await page.keyboard.press('Enter');
    await saved(page, (t) => t.cells.E3 && t.cells.E3.v === 'Wide title');
    await scrollTo(page, 600);
    const e3 = await boxOf(cell(page, 'E3')); const d3 = await boxOf(cell(page, 'D3'));
    say('a merge that lies IN the frozen row (E3:G3) is made, and is held with the row: one wide cell at the top', names(book.tabs[0]) === 'E3:G3' && !!e3 && near(e3.top, letters.bottom) && near(e3.left, d3.right) && e3.right - e3.left > 2.5 * (d3.right - d3.left) && await shown(page, 'E3') === 'Wide title', J([names(book.tabs[0]), e3, d3]));
    await scrollTo(page, 0);
    await select(page, 'I6', 'I7');
    await press(page, 'sheet-merge'); await page.waitForSelector('[data-testid="sheet-merge-menu"]');
    await page.locator('[data-testid="sheet-merge-menu"] [data-menu-item="all"]').click();
    await saved(page, (t) => names(t).includes('I6:I7'));
    await rowMenu(page, 6);
    await item(page, 'sheet-row-menu-freeze').click(); await sleep(400);
    told = await messages(page);
    say('a row that holds a part of a merged cell (row 6, I6:I7) is not frozen: a message says why, row 3 stays the frozen one', J(await frozenOf(page)) === J({ row: 2 }) && /Row 6 holds a part of a merged cell and cannot be frozen/.test(told), told.slice(0, 400));

    // ===========================================================================================================
    // H. rows inserted and deleted
    // ===========================================================================================================
    stage = 'H: insert and delete';
    await rowHead(page, 1).click({ button: 'right' }); await sleep(250);
    await item(page, 'sheet-row-menu-insert-before').click();
    await saved(page, (t) => t.frozen && t.frozen.row === 3);
    say('a row inserted above: the frozen row moves down with its cells (now row 4, the titles)', J(await frozenOf(page)) === J({ row: 3 }) && (await column(page, 'A', 4, 4))[0] === 'Name' && await rowHead(page, 4).getAttribute('data-frozen') === 'true', J(await frozenOf(page)));
    await rowHead(page, 4).click({ button: 'right' }); await sleep(250);
    await item(page, 'sheet-row-menu-delete').click();
    book = await saved(page, (t) => !t.frozen);
    say('the frozen row deleted: nothing is frozen any more', !book.tabs[0].frozen && await page.locator(`${ED} [data-frozen-row]`).count() === 0, J(book.tabs[0].frozen || null));
    await press(page, 'sheet-undo'); await sleep(300);
    book = await saved(page, (t) => !!t.frozen);
    say('...and one undo brings the row back, frozen', J(book.tabs[0].frozen) === J({ row: 3 }) && book.tabs[0].cells.A4.v === 'Name', J(book.tabs[0].frozen || null));
    say('no page errors', errors.length === 0, errors.join(' | '));
  } finally { await context.close(); }
}

async function locked() {
  const { context, page, errors } = await openApp({ open: 'Locked book' });
  try {
    stage = 'locked';
    await page.waitForSelector('[data-testid="sheet-locked"]', { timeout: 30000 });
    const letters = await boxOf(colHead(page, 'A')); const numbers = await boxOf(rowHead(page, 1));
    await scrollTo(page, 600, 700);
    const a3 = await boxOf(cell(page, 'A3'));
    check('[locked] a locked sheet shows its freeze: row 3 and column A are held when it is scrolled', !!a3 && near(a3.top, letters.bottom) && near(a3.left, numbers.right) && await lines(page) === 'col,row', J([a3, await lines(page)]));
    await scrollTo(page, 0, 0);
    const rows = await rowMenu(page, 3);
    await page.keyboard.press('Escape'); await sleep(200);
    const cols = await colMenu(page, 'B');
    await page.keyboard.press('Escape'); await sleep(200);
    check('[locked] ...its Unfreeze row 3 and Freeze column B are disabled: the freeze is part of the sheet', rows.freeze.text === 'Unfreeze row 3' && rows.freeze.disabled === true && /^Freeze column B/.test(cols[cols.length - 1].text) && cols[cols.length - 1].disabled === true, J([rows.freeze, cols[cols.length - 1]]));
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
    await hold(rowHead(page, 3));
    const menu = await menuTexts(page, 'sheet-row-menu');
    const entry = item(page, 'sheet-row-menu-freeze');
    if (await entry.count()) { await entry.scrollIntoViewIfNeeded(); await entry.tap(); }
    await saved(page, (t) => !!t.frozen);
    check('[phone] a finger held on a row number: its menu has "Freeze row 3", which freezes it', menu.some((x) => x.text === 'Freeze row 3') && J(await frozenOf(page)) === J({ row: 2 }), J(menu.map((x) => x.text)));
    const letters = await boxOf(colHead(page, 'A'));
    // (a finger's scroll: the wheel of a touch device - the grid's own scrolling, nothing of the app's in between)
    const grid = await boxOf(page.locator(`${ED} [data-testid="sheet-grid"]`).first());
    const client = await context.newCDPSession(page);
    await client.send('Input.synthesizeScrollGesture', { x: Math.round((grid.left + grid.right) / 2), y: Math.round((grid.top + grid.bottom) / 2), yDistance: -700, gestureSourceType: 'touch', speed: 1600 });
    await sleep(600);
    const a3 = await boxOf(cell(page, 'A3'));
    const at = await scrollOf(page);
    check('[phone] a finger scrolls the grid past it: row 3 is held under the letters, the line under it', at.top > 300 && !!a3 && near(a3.top, letters.bottom) && await lines(page) === 'row' && await cell(page, 'A1').count() === 0, J([at, a3, letters, await lines(page)]));
    await cell(page, 'B3').tap(); await sleep(250);
    check('[phone] ...a tap on the held row selects its cell', await nameBox(page) === 'B3' && near((await scrollOf(page)).top, at.top, 2), J([await nameBox(page), await scrollOf(page)]));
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
