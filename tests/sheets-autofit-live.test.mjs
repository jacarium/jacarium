/**
 * Sheets in the RUNNING app (the Vite dev server, Chromium): a double click on the border between two column
 * letters fits the column to its content (src/utils/sheets/columnFit.js), as a double click on a sidebar's
 * resize handle fits the widest name.
 *
 * Nothing of the page reaches the machine: the clipboard is an object of the page, every /api call is answered
 * here; the data is invented.
 *
 *  - the border says what it does (its tooltip); a column of short values and one long one - in a row that is
 *    NOT in the page (row 400: the grid is windowed) - becomes as wide as the long one, and no wider; ONE undo
 *    takes it back, redo brings it again;
 *  - the maintainer's case: numbers and a cell of two lines (a line break) cut at the column's edge - the column
 *    fits the LONGEST line;
 *  - numbers in their formats (currency, percent, thousands separators) and a date; a formula's RESULT, not its
 *    text - a long formula with a short result makes a narrow column; bold text needs more than the same text;
 *  - a cell with Wrap text alone never widens its column, and a short one lets it narrow; with a line break of
 *    its own it counts by its longest line;
 *  - an empty column stays as it is (nothing to undo); a very long cell stops at the greatest width a drag has;
 *  - whole columns selected: a double click on a border of one of them fits each - one undo step; with cells
 *    selected, only the column of the border;
 *  - a filter's header cell keeps the room of its dropdown button;
 *  - the widths are in the saved sheet and are there after a reload;
 *  - a drag of the border still resizes, a click on a letter still selects, a double click on a cell still edits
 *    it and a double click on the fill handle still fills down;
 *  - a locked sheet has no border to double-click; on a phone a double tap there changes nothing.
 *
 * Port SHEETS_AUTOFIT_TEST_PORT (5386).
 * Run: node tests/sheets-autofit-live.test.mjs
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
const PORT = Number(process.env.SHEETS_AUTOFIT_TEST_PORT || 5386);
const SHOTS = process.env.SHEETS_SHOTS_DIR || '';
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail !== '' ? ' | ' + String(detail).slice(0, 900) : ''}`); if (!ok) failed++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
if (process.env.SKIP_BROWSER_TESTS) { console.log('SKIP: SKIP_BROWSER_TESTS is set'); process.exit(0); }
let pw;
try { pw = req('playwright-core'); } catch { console.log('SKIP: playwright-core is not installed'); process.exit(0); }
const portFree = (port) => new Promise((resolve) => { const s = createServer(); s.once('error', () => resolve(false)); s.listen(port, '127.0.0.1', () => s.close(() => resolve(true))); });
if (!(await portFree(PORT))) { console.log(`SKIP: port ${PORT} is busy (SHEETS_AUTOFIT_TEST_PORT)`); process.exit(0); }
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
const LONG = 'a considerably longer piece of text than the others';
const TWO_LINES = 'Test tetetetetetetetetetetetet\nstest';
const PARAGRAPH = 'a note that is long enough to be broken into several lines within its column when Wrap text is on';
const cells = {
  // A: short values, and a long one far below what is in the page
  A1: { v: 'id' }, A2: { v: 'a' }, A3: { v: 'bb' }, A400: { v: LONG },
  // B: the maintainer's case
  B2: { v: 23 }, B3: { v: 2 }, B4: { v: 2 }, B5: { v: 1 }, B7: { v: TWO_LINES },
  // C: formats
  C1: { v: 1234567.891, f: 'currency' }, C2: { v: 0.12345, f: 'percent', d: 2 }, C3: { v: 1234567890123 }, C4: { v: '2026-12-22' },
  // D: a short formula with a long result; E: a long formula with a short result
  D1: { v: '=1000000*1000000' }, E1: { v: '=IF(1000000*1000000>1,1,1000000*1000000)' },
  // G: Wrap text alone (a paragraph); H: Wrap text, short; I: Wrap text with a line break
  G1: { v: PARAGRAPH, w: 1 }, H1: { v: 'ok', w: 1 }, I1: { v: `${LONG}\nx`, w: 1 },
  // J: bold; K: the same text; L: a very long cell
  J1: { v: LONG, b: 1 }, K1: { v: LONG }, L1: { v: 'x'.repeat(600) },
};
const STOCK = { A1: { v: 'Item' }, B1: { v: 'Qty' }, A2: { v: 'bolt' }, B2: { v: 4 }, C2: { v: '=B2*2' }, A3: { v: 'nut' }, B3: { v: 10 }, A4: { v: 'washer' }, B4: { v: 20 }, A5: { v: 'screw' }, B5: { v: 8 } };
const sheetText = (tabs) => model.serializeSheet(model.validateSheet({ format: 'jacarium-sheet', version: 1, active: 0, tabs }));
const FIT = sheetText([
  { id: 't1', name: 'Fit', rows: 500, cols: 26, cells },
  { id: 't2', name: 'Stock', rows: 100, cols: 26, cells: STOCK },
  { id: 't3', name: 'Filtered', rows: 100, cols: 26, cells: STOCK, filter: { row: 0, c1: 0, c2: 1 } },
]);

async function openApp({ device = null, open = 'Fit' } = {}) {
  const context = await browser.newContext({ ...(device || { viewport: { width: 1800, height: 900 } }), reducedMotion: 'reduce', colorScheme: 'light' });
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
  await page.evaluate(async ({ fit, title }) => {
    const { db } = await import('/src/db/database.js');
    await db.documents.clear();
    const now = () => new Date();
    const ids = {};
    ids.Fit = await db.documents.add({ title: 'Fit', kind: 'sheet', content: fit, category: 'General', stableId: 'sid-fit', createdAt: now(), updatedAt: now() });
    ids['Locked fit'] = await db.documents.add({ title: 'Locked fit', kind: 'sheet', content: fit, category: 'General', stableId: 'sid-fit-locked', locked: true, createdAt: now(), updatedAt: now() });
    localStorage.setItem('documentOpenTabs', JSON.stringify([{ id: ids[title], title, category: 'General' }]));
    localStorage.setItem('currentDocumentId', JSON.stringify(ids[title]));
  }, { fit: FIT, title: open });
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
const GRID = '[data-testid="sheet-grid"]';
const cell = (page, ref) => page.locator(`[data-testid="sheet-editor"]:visible [data-testid="sheet-cell"][data-cell="${ref}"]`).first();
const shown = async (page, ref) => (await cell(page, ref).count() ? (await cell(page, ref).textContent()) : null);
const record = (page, title) => page.evaluate(async (t) => { const { db } = await import('/src/db/database.js'); const d = (await db.documents.toArray()).find((x) => x.title === t); return d ? d.content : null; }, title);
const tabOf = async (page, title, index = 0) => { const text = await record(page, title); return text ? model.readSheet(text).sheet.tabs[index] : null; };
const widthsOf = async (page, index = 0) => (await tabOf(page, 'Fit', index)).widths;
const waitFor = async (fn, ms = 8000) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) return v; await sleep(120); } };
const settled = async (page, ok, index = 0) => (await waitFor(async () => { const w = await widthsOf(page, index); return ok(w) ? w : null; })) || widthsOf(page, index);
const showCol = async (page, letter) => { const w = await widthsOf(page); let left = 0; for (let c = 0; c < model.colIndex(letter); c++) left += w[model.colName(c)] || model.DEFAULT_COL_WIDTH; await page.evaluate(({ sel, x }) => { const el = Array.from(document.querySelectorAll(sel)).find((e) => e.getClientRects().length); el.scrollTop = 0; el.scrollLeft = x; }, { sel: GRID, x: Math.max(0, left - 40) }); await sleep(300); };
const col = (letter) => model.colIndex(letter);
/** The grid scrolled so that a cell's row and column are in the page. */
const reveal = (page, ref) => page.evaluate(({ sel, row }) => { const el = Array.from(document.querySelectorAll(sel)).find((e) => e.getClientRects().length); const line = el.querySelector('[data-sheet-probe]').getBoundingClientRect().height; el.scrollTop = Math.max(0, row * line - 200); }, { sel: GRID, row: Number(ref.replace(/^[A-Z]+/, '')) - 1 });
const toTop = (page) => page.evaluate((sel) => { const el = Array.from(document.querySelectorAll(sel)).find((e) => e.getClientRects().length); el.scrollTop = 0; el.scrollLeft = 0; }, GRID);
/** The middle of a column's border (its resize handle), brought into view; null when the column has none. */
const border = async (page, letter) => {
  const sel = `[data-testid="sheet-editor"]:visible [data-testid="sheet-col-header"][data-index="${col(letter)}"] [data-testid="sheet-col-resize"]`;
  if (!(await page.locator(sel).count())) return null;
  return page.locator(sel).first().evaluate((el) => { const b = el.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2, title: el.title, hidden: el.getAttribute('aria-hidden') }; });
};
const fit = async (page, letter) => { const at = await border(page, letter); await page.mouse.dblclick(at.x, at.y); await sleep(350); };
/** The header's rendered width. */
const headerWidth = (page, letter) => page.locator(`[data-testid="sheet-editor"]:visible [data-testid="sheet-col-header"][data-index="${col(letter)}"]`).first().evaluate((el) => Math.round(el.getBoundingClientRect().width));
/** Where a cell's text ends against the room the cell has for it: { spare } px left of the right padding (negative: cut). */
const room = (page, ref) => cell(page, ref).evaluate((el) => {
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let width = 0; let right = -Infinity; let left = Infinity;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.parentElement.closest('button')) continue;
    const range = document.createRange(); range.selectNodeContents(node);
    for (const r of range.getClientRects()) { right = Math.max(right, r.right); left = Math.min(left, r.left); }
  }
  width = right - left;
  const box = el.getBoundingClientRect(); const style = getComputedStyle(el);
  const inner = box.width - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) - parseFloat(style.borderRightWidth);
  const button = el.querySelector('button');
  return { text: Math.round(width * 10) / 10, inner: Math.round(inner * 10) / 10, spare: Math.round((inner - width) * 10) / 10, lines: el.dataset.lines || '', overButton: button ? right > button.getBoundingClientRect().left + 0.5 : false, cellWidth: Math.round(box.width) };
});
const snug = (r) => !!r && r.spare >= 0 && r.spare <= 4;
const undoState = (page) => page.evaluate(() => { const of = (id) => { const b = Array.from(document.querySelectorAll(`[data-testid="${id}"]`)).find((e) => e.getClientRects().length); return b ? !b.disabled : null; }; return { undo: of('sheet-undo'), redo: of('sheet-redo') }; });
const press = (page, id) => page.locator(`[data-testid="sheet-editor"]:visible [data-testid="${id}"]`).first().click();
const DEFAULT = model.DEFAULT_COL_WIDTH;

let stage = 'start';
async function desktop() {
  const say = check;
  const { context, page, errors, load } = await openApp();
  try {
    // --- A: short values and a long one that is not in the page ---------------------------------------------
    stage = 'A: longest';
    const handle = await border(page, 'A');
    say('the border between two column letters says what it does: drag to resize, double-click to fit (not a tab stop, not in the accessibility tree: the grid is the one stop)', !!handle && /double-click to fit/i.test(handle.title) && /drag/i.test(handle.title) && handle.hidden === 'true', J(handle));
    say('before: the long text of A400 is not in the page (the rows are windowed), column A has the default width', await cell(page, 'A400').count() === 0 && await headerWidth(page, 'A') === DEFAULT && J(await undoState(page)) === J({ undo: false, redo: false }));
    await fit(page, 'A');
    let widths = await waitFor(async () => { const w = await widthsOf(page); return w.A ? w : null; });
    await reveal(page, 'A400'); await sleep(300);
    const a400 = await room(page, 'A400');
    say('a double click on A\'s border: the column is as wide as its longest text - the one in row 400 - and no wider', !!widths && widths.A > DEFAULT && snug(a400) && await headerWidth(page, 'A') === widths.A, J({ widths, a400 }));
    await toTop(page); await sleep(200);
    say('...it is one undo step', J(await undoState(page)) === J({ undo: true, redo: false }));
    await press(page, 'sheet-undo'); await sleep(300);
    widths = await settled(page, (w) => w.A === undefined);
    say('...Undo takes it back (and nothing else is left to undo), Redo brings it again', widths.A === undefined && await headerWidth(page, 'A') === DEFAULT && J(await undoState(page)) === J({ undo: false, redo: true }), J(widths));
    await press(page, 'sheet-redo'); await sleep(300);
    widths = await settled(page, (w) => w.A > 0);
    const fittedA = widths.A;
    say('...Redo: the fitted width', fittedA > DEFAULT && await headerWidth(page, 'A') === fittedA, J(widths));
    await fit(page, 'A');
    say('...a second double click changes nothing (the column fits already): no new undo step', (await widthsOf(page)).A === fittedA && J(await undoState(page)) === J({ undo: true, redo: false }));

    // --- B: numbers and a cell of two lines -------------------------------------------------------------------
    stage = 'B: two lines';
    const cut = await room(page, 'B7');
    await cell(page, 'B2').click(); await page.keyboard.press('Shift+ArrowRight'); await page.keyboard.press('Shift+ArrowDown'); await sleep(200);   // (B2:C3: cells, not whole columns)
    await fit(page, 'B');
    widths = await waitFor(async () => { const w = await widthsOf(page); return w.B ? w : null; });
    const b7 = await room(page, 'B7');
    say('with cells selected (B2:C3, not whole columns) the double click fits the column of the border only: C keeps its width', !!widths && widths.C === undefined && await headerWidth(page, 'C') === DEFAULT, J(widths));
    say('a cell of two lines (a line break) that was cut at the column\'s edge: the column fits its LONGEST line', cut.spare < 0 && cut.lines === 'breaks' && !!widths && widths.B > DEFAULT && snug(b7) && b7.lines === 'breaks' && await shown(page, 'B7') === TWO_LINES, J({ cut, b7, widths }));

    // --- C, D, E: formats and formulas ------------------------------------------------------------------------
    stage = 'C-E: formats';
    const texts = [await shown(page, 'C1'), await shown(page, 'C2'), await shown(page, 'C3'), await shown(page, 'C4')];
    await fit(page, 'C');
    widths = await waitFor(async () => { const w = await widthsOf(page); return w.C ? w : null; });
    const c = [await room(page, 'C1'), await room(page, 'C2'), await room(page, 'C3'), await room(page, 'C4')];
    say('numbers are measured as they are SHOWN (currency, percent, thousands separators) with a date beside them: the widest fits snugly, every one is whole', J(texts) === J(['$1,234,567.89', '12.35%', '1,234,567,890,123', '2026-12-22']) && !!widths && c.every((r) => r.spare >= 0) && snug(c[2]), J({ texts, c, widths }));
    await fit(page, 'D');
    widths = await waitFor(async () => { const w = await widthsOf(page); return w.D ? w : null; });
    const d1 = await room(page, 'D1');
    say('a formula is measured by its RESULT: =1000000*1000000 shows 1,000,000,000,000 in full', await shown(page, 'D1') === '1,000,000,000,000' && !!widths && snug(d1), J({ d1, widths }));
    await fit(page, 'E');
    widths = await waitFor(async () => { const w = await widthsOf(page); return w.E ? w : null; });
    const e1 = await room(page, 'E1');
    say('...and a long formula with the result 1 makes a NARROW column (never less than the least width of a drag)', await shown(page, 'E1') === '1' && !!widths && widths.E < 60 && widths.E >= model.SHEET_LIMITS.minWidth && e1.spare >= 0, J({ e1, widths }));

    // --- F: empty ---------------------------------------------------------------------------------------------
    stage = 'F: empty';
    const stepsBefore = J(await widthsOf(page));
    await fit(page, 'F');
    await sleep(600);
    say('an empty column stays as it is', J(await widthsOf(page)) === stepsBefore && await headerWidth(page, 'F') === DEFAULT);

    // --- G, H, I: Wrap text -----------------------------------------------------------------------------------
    stage = 'G-I: wrap';
    await fit(page, 'G');
    const g1 = await room(page, 'G1');
    await sleep(600);
    say('a cell with Wrap text alone shows all of its text already: its column is not widened', (await widthsOf(page)).G === undefined && await headerWidth(page, 'G') === DEFAULT && g1.lines === 'wrap', J(g1));
    await fit(page, 'H');
    widths = await waitFor(async () => { const w = await widthsOf(page); return w.H ? w : null; });
    say('...a short one lets its column narrow to its text', !!widths && widths.H < DEFAULT && (await room(page, 'H1')).spare >= 0, J(widths));
    await fit(page, 'I');
    widths = await waitFor(async () => { const w = await widthsOf(page); return w.I ? w : null; });
    const i1 = await room(page, 'I1');
    say('...and with a line break of its own it counts by its longest line', !!widths && widths.I > 250 && i1.lines === 'wrap' && i1.spare >= 0 && i1.spare <= 4, J({ i1, widths }));

    // --- J:L selected: each is fitted; bold; the greatest width -----------------------------------------------
    stage = 'J-L: selected';
    await showCol(page, 'J');
    const before = await widthsOf(page);
    await page.locator(`[data-testid="sheet-editor"]:visible [data-testid="sheet-col-header"][data-index="${col('J')}"]`).first().click({ position: { x: 20, y: 8 } });
    await page.keyboard.press('Shift+ArrowRight'); await page.keyboard.press('Shift+ArrowRight'); await sleep(250);
    await showCol(page, 'J');
    const selectedHeads = await page.evaluate(() => Array.from(document.querySelectorAll('[data-testid="sheet-col-header"][data-selected="true"]')).filter((e) => e.getClientRects().length).map((e) => e.textContent.trim()).join(''));
    await fit(page, 'K');
    widths = await waitFor(async () => { const w = await widthsOf(page); return w.J && w.K && w.L ? w : null; });
    say('whole columns J:L selected: a double click on K\'s border fits each of the three', selectedHeads === 'JKL' && !before.J && !before.K && !before.L && !!widths, J({ selectedHeads, widths }));
    say('...bold text needs more room than the same text', !!widths && widths.J > widths.K && widths.K > DEFAULT, J(widths));
    say('...a very long cell stops at the greatest width a drag allows', !!widths && widths.L === model.SHEET_LIMITS.maxWidth, J(widths));
    await page.evaluate((sel) => { const el = Array.from(document.querySelectorAll(sel)).find((e) => e.getClientRects().length); el.scrollTop = 0; el.scrollLeft = 0; }, GRID); await sleep(300);
    await press(page, 'sheet-undo'); await sleep(300);
    const undone = await settled(page, (w) => !w.J);
    say('...ONE undo takes the three back together, and leaves the columns fitted before', !undone.J && !undone.K && !undone.L && undone.A === fittedA && undone.I === widths.I, J(undone));
    await press(page, 'sheet-redo'); await sleep(300);
    const redone = await settled(page, (w) => w.J > 0);
    await showCol(page, 'J');
    const j1 = await room(page, 'J1');
    say('...redone: the bold text of J1 shows in full', redone.J === widths.J && snug(j1), J(j1));
    await toTop(page); await sleep(300);

    // --- the rest still works ---------------------------------------------------------------------------------
    stage = 'drag';
    const at = await border(page, 'F');
    await page.mouse.move(at.x, at.y); await page.mouse.down(); await page.mouse.move(at.x + 20, at.y, { steps: 3 }); await page.mouse.move(at.x + 40, at.y, { steps: 3 }); await page.mouse.up(); await sleep(300);
    widths = await waitFor(async () => { const w = await widthsOf(page); return w.F ? w : null; });
    say('a drag of the border still resizes the column', !!widths && widths.F === DEFAULT + 40, J(widths));
    await page.mouse.move(at.x + 40, at.y); await page.mouse.down(); await page.mouse.move(at.x + 41, at.y); await page.mouse.up(); await sleep(250);
    say('...a press that barely moves (the first half of a double click) is not a drag', (await widthsOf(page)).F === DEFAULT + 40);
    await page.locator(`[data-testid="sheet-editor"]:visible [data-testid="sheet-col-header"][data-index="${col('C')}"]`).first().click({ position: { x: 20, y: 8 } }); await sleep(200);
    const nameBox = await page.locator('[data-testid="sheet-editor"]:visible [data-testid="sheet-name-box"]').first().textContent();
    say('a click on a column letter still selects the column', /^C1:C500$/.test(nameBox.trim()), nameBox);
    await page.evaluate((sel) => { const el = Array.from(document.querySelectorAll(sel)).find((e) => e.getClientRects().length); el.scrollTop = 0; el.scrollLeft = 0; }, GRID); await sleep(300);
    const selectionBefore = nameBox;
    await fit(page, 'E');
    say('...and a double click on a border does not change the selection or start an edit', (await page.locator('[data-testid="sheet-editor"]:visible [data-testid="sheet-name-box"]').first().textContent()) === selectionBefore && await page.locator('.sc-sheet-cell-editor').count() === 0);
    await cell(page, 'A2').dblclick(); await sleep(250);
    const editing = await page.locator('.sc-sheet-cell-editor').count();
    await page.keyboard.type('z'); await page.keyboard.press('Enter'); await sleep(300);
    say('a double click on a cell still edits it', editing === 1 && await shown(page, 'A2') === 'az');

    // --- the widths are saved, and there after a reload ----------------------------------------------------------
    stage = 'reload';
    await sleep(1500);
    const saved = await widthsOf(page);
    await load();
    const again = await widthsOf(page);
    const rendered = { A: await headerWidth(page, 'A'), B: await headerWidth(page, 'B'), E: await headerWidth(page, 'E') };
    say('the fitted widths are in the saved sheet (as a dragged width is) and are there after a reload', J(again) === J(saved) && rendered.A === saved.A && rendered.B === saved.B && rendered.E === saved.E && snug(await room(page, 'B7')), J({ saved, rendered }));

    // --- the fill handle's double click; a filter's dropdown ------------------------------------------------------
    stage = 'fill';
    await page.locator('[data-testid="sheet-tab"][data-tab-name="Stock"]').click(); await sleep(400);
    await cell(page, 'C2').click(); await sleep(200);
    const dot = await page.locator('[data-testid="sheet-editor"]:visible [data-testid="sheet-fill-handle"]').first().evaluate((el) => { const b = el.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; });
    await page.mouse.dblclick(dot.x, dot.y); await sleep(400);
    const stock = await waitFor(async () => { const t = await tabOf(page, 'Fit', 1); return t && t.cells.C5 ? t : null; });
    say('a double click on the fill handle still fills down (and no column changed its width)', !!stock && stock.cells.C5.v === '=B5*2' && Object.keys(stock.widths).length === 0, stock ? J(stock.widths) : '');
    stage = 'filter';
    await page.locator('[data-testid="sheet-tab"][data-tab-name="Filtered"]').click(); await sleep(400);
    await fit(page, 'A');
    const filtered = await waitFor(async () => { const t = await tabOf(page, 'Fit', 2); return t && t.widths.A ? t : null; });
    const a1 = await room(page, 'A1');
    const a4 = await room(page, 'A4');
    say('a filter\'s header cell keeps the room of its dropdown button: the text is whole and not under the button', !!filtered && filtered.widths.A < DEFAULT && a1.spare >= 0 && !a1.overButton && a4.spare >= 0, J({ a1, a4, widths: filtered && filtered.widths }));
    say(`no page errors (${stage})`, errors.length === 0, errors.join(' | '));
  } finally { await context.close(); }
}

async function locked() {
  const { context, page, errors } = await openApp({ open: 'Locked fit' });
  try {
    stage = 'locked';
    await page.waitForSelector('[data-testid="sheet-locked"]', { timeout: 30000 });
    const none = await border(page, 'A');
    const head = await page.locator('[data-testid="sheet-editor"]:visible [data-testid="sheet-col-header"][data-index="0"]').first().evaluate((el) => { const b = el.getBoundingClientRect(); return { x: b.right - 2, y: b.top + b.height / 2 }; });
    await page.mouse.dblclick(head.x, head.y); await sleep(400);
    const tab = await tabOf(page, 'Locked fit');
    check('[locked] a locked sheet has no border to drag or double-click: a double click there changes no width', none === null && !!tab && Object.keys(tab.widths).length === 0 && await headerWidth(page, 'A') === DEFAULT, J(tab && tab.widths));
    check('[locked] no page errors', errors.length === 0, errors.join(' | '));
  } finally { await context.close(); }
}

async function phone() {
  const device = { ...pw.devices['iPhone 14 Pro'], defaultBrowserType: 'chromium' };
  const { context, page, errors } = await openApp({ device });
  try {
    stage = 'phone';
    const at = await border(page, 'A');
    if (at) { await page.touchscreen.tap(at.x, at.y); await sleep(80); await page.touchscreen.tap(at.x, at.y); await sleep(400); await page.mouse.dblclick(at.x, at.y); await sleep(400); }
    const tab = await tabOf(page, 'Fit');
    check('[phone] a double tap on a column\'s border changes no width (as the sidebars have no handle on a phone), and the border has no tooltip', !!at && at.title === '' && !!tab && Object.keys(tab.widths).length === 0, J({ at, widths: tab && tab.widths }));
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
