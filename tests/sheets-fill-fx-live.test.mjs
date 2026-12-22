/**
 * Sheets in the RUNNING app (the Vite dev server, Chromium): the fill handle, Fill down / Fill right, the list of
 * functions of "fx", and the toolbar's Chart and Import as icon buttons.
 *
 * Nothing of the page reaches the machine: the clipboard is an object of the page, every /api call is answered
 * here; the data is invented.
 *
 *  A. The fill handle (a wide window, light and dark)
 *     - a small square in the accent at the bottom right corner of the selection: a crosshair, not a tab stop, not
 *       in the accessibility tree;
 *     - dragged with a real mouse from D2 to D5 it shows a dashed outline over D2:D5 and the release fills
 *       =B3*C3, =B4*C4, =B5*C5 - the values are there, the selection is D2:D5, the status bar has its sum; ONE
 *       Cmd/Ctrl+Z takes all of it back;
 *     - a double click beside a data column of four rows fills down to its end;
 *     - Cmd/Ctrl+D fills a selection from its top row, a single cell from the cell above; Cmd/Ctrl+R to the right -
 *       and the page is not reloaded;
 *     - 1, 2 dragged down go on 3, 4, 5; dragged to the right the outline is to the right;
 *     - held at the bottom edge the grid scrolls and rows that were not in view are filled;
 *     - with a filter the hidden rows are left as they are;
 *     - a locked sheet has no handle, and its "fx" is disabled and says why.
 *  B. "fx"
 *     - a button (labelled, aria-haspopup, square) that opens a dialog: the search field has the focus, the list
 *       is in categories, each row has the name, the signature and the description, the example of the
 *       highlighted row is at the bottom;
 *     - "avg" finds AVERAGE; Enter puts =SUM( into an empty cell - the formula bar has the focus and the caret
 *       after the bracket, the colours follow; into a formula at the caret; over a selection;
 *     - the keyboard alone: arrows, Home / End, Tab stays, Escape gives the focus back.
 *  C. The toolbar: Chart and Import are icon buttons with a name (found by role and name), Chart after Wrap text,
 *     Import at the right end.
 *  D. A phone (393 px): the handle has a finger's area and is dragged by a touch pointer without scrolling the
 *     grid; a double tap fills down; More has Fill down / Fill right, and Chart / Import with icon and text; "fx"
 *     opens as a sheet at the bottom, and a function chosen leaves the caret in the formula bar.
 *
 * SHEETS_SHOTS_DIR: a folder to save screenshots in (light and dark), prefix v4-.
 * Port SHEETS_FILL_TEST_PORT (5383).
 * Run: node tests/sheets-fill-fx-live.test.mjs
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
const PORT = Number(process.env.SHEETS_FILL_TEST_PORT || 5383);
const SHOTS = process.env.SHEETS_SHOTS_DIR || '';
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail !== '' ? ' | ' + String(detail).slice(0, 900) : ''}`); if (!ok) failed++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
if (process.env.SKIP_BROWSER_TESTS) { console.log('SKIP: SKIP_BROWSER_TESTS is set'); process.exit(0); }
let pw;
try { pw = req('playwright-core'); } catch { console.log('SKIP: playwright-core is not installed'); process.exit(0); }
const portFree = (port) => new Promise((resolve) => { const s = createServer(); s.once('error', () => resolve(false)); s.listen(port, '127.0.0.1', () => s.close(() => resolve(true))); });
if (!(await portFree(PORT))) { console.log(`SKIP: port ${PORT} is busy (SHEETS_FILL_TEST_PORT)`); process.exit(0); }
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
const STOCK = [
  ['Item', 'Qty', 'Price', 'Total'],
  ['bolt', 4, 2.5, { v: '=B2*C2', b: 1, f: 'currency' }],
  ['nut', 10, 0.5, ''],
  ['washer', 20, 0.1, ''],
  ['screw', 8, 1.25, ''],
];
const sheetText = (tabs) => model.serializeSheet(model.validateSheet({ format: 'jacarium-sheet', version: 1, active: 0, tabs }));
const LEDGER = sheetText([
  { id: 't1', name: 'Stock', rows: 100, cols: 26, cells: cellsOf(STOCK) },
  { id: 't2', name: 'Filtered', rows: 100, cols: 26, cells: cellsOf(STOCK), filter: { row: 0, c1: 0, c2: 3, by: { B: { op: 'ne', a: 10 } } } },
]);
const LOCKED = sheetText([{ id: 't1', name: 'Stock', rows: 100, cols: 26, cells: cellsOf(STOCK) }]);

async function openApp(scheme, { device = null, open = 'Ledger' } = {}) {
  const context = await browser.newContext({ ...(device || { viewport: { width: 1360, height: 900 } }), reducedMotion: 'reduce', colorScheme: scheme === 'dark' ? 'dark' : 'light' });
  await context.addInitScript(installStandIns);
  await context.addInitScript(({ s }) => { try { localStorage.setItem('whatsNewLastSeen', '99.0.0'); localStorage.setItem('app-theme', s); localStorage.setItem('expandedDocumentCategories', JSON.stringify(['General'])); } catch { /* storage */ } }, { s: scheme });
  await context.route('**/api/**', (r) => r.fulfill({ status: 404, json: { error: 'no backend in this test' } }));
  await context.route('**/socket.io/**', (r) => r.abort());
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => { const m = String(e.message || e); if (!/Failed to fetch|\/api\/|Load failed|ResizeObserver/.test(m)) errors.push(m); });
  const appUp = device ? '.sc-mobile-nav' : '[data-testid="documents-header"]';
  await page.goto(URL_, { waitUntil: 'load' });
  await page.waitForSelector(appUp, { timeout: 60000 });
  await sleep(1200);
  await page.evaluate(async ({ ledger, locked, title }) => {
    const { db } = await import('/src/db/database.js');
    await db.documents.clear();
    const now = () => new Date();
    const ids = {};
    ids.Ledger = await db.documents.add({ title: 'Ledger', kind: 'sheet', content: ledger, category: 'General', stableId: 'sid-fill-ledger', createdAt: now(), updatedAt: now() });
    ids['Locked ledger'] = await db.documents.add({ title: 'Locked ledger', kind: 'sheet', content: locked, category: 'General', stableId: 'sid-fill-locked', locked: true, createdAt: now(), updatedAt: now() });
    localStorage.setItem('documentOpenTabs', JSON.stringify([{ id: ids[title], title, category: 'General' }]));
    localStorage.setItem('currentDocumentId', JSON.stringify(ids[title]));
  }, { ledger: LEDGER, locked: LOCKED, title: open });
  await page.reload({ waitUntil: 'load' });
  await page.waitForSelector(appUp, { timeout: 60000 });
  await page.waitForSelector('[data-testid="sheet-grid"]', { timeout: 30000 });
  await sleep(1200);
  for (let i = 0; i < 6; i++) { const b = page.getByRole('button', { name: /^Got it!$/ }); if (await b.count()) { await b.first().click().catch(() => {}); await sleep(300); break; } await sleep(200); }
  await page.evaluate(() => { window.__sameLoad = true; });
  return { context, page, errors };
}

// --- helpers on a page -----------------------------------------------------------------------------------------
const J = JSON.stringify;
const cell = (page, ref) => page.locator(`[data-testid="sheet-editor"]:visible [data-testid="sheet-cell"][data-cell="${ref}"]`).first();
const shown = async (page, ref) => (await cell(page, ref).count() ? (await cell(page, ref).textContent()) : null);
const column = async (page, letter, from, to) => { const out = []; for (let r = from; r <= to; r++) out.push(await shown(page, `${letter}${r}`)); return out; };
const rect = (page, selector) => page.evaluate((sel) => { const el = Array.from(document.querySelectorAll(sel)).find((e) => e.offsetParent !== null || e.getClientRects().length); if (!el) return null; const b = el.getBoundingClientRect(); return { top: Math.round(b.top), bottom: Math.round(b.bottom), left: Math.round(b.left), right: Math.round(b.right), height: Math.round(b.height), width: Math.round(b.width) }; }, selector);
const cellRect = (page, ref) => rect(page, `[data-testid="sheet-cell"][data-cell="${ref}"]`);
const record = (page, title) => page.evaluate(async (t) => { const { db } = await import('/src/db/database.js'); const d = (await db.documents.toArray()).find((x) => x.title === t); return d ? d.content : null; }, title);
const tabOf = async (page, title, index = 0) => { const text = await record(page, title); return text ? model.readSheet(text).sheet.tabs[index] : null; };
const waitFor = async (fn, ms = 8000) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) return v; await sleep(120); } };
const formulas = (tab, letter, from, to) => { const out = []; for (let r = from; r <= to; r++) { const c = tab.cells[`${letter}${r}`]; out.push(c ? c.v : null); } return out; };
const HANDLE = '[data-testid="sheet-editor"]:visible [data-testid="sheet-fill-handle"]';
const handleCentre = async (page) => { const b = await rect(page, '[data-testid="sheet-fill-handle"]'); return b ? { x: (b.left + b.right) / 2, y: (b.top + b.bottom) / 2, box: b } : null; };
const centre = async (page, ref) => { const b = await cellRect(page, ref); return { x: (b.left + b.right) / 2, y: (b.top + b.bottom) / 2 }; };
const nameBox = (page) => page.locator('[data-testid="sheet-editor"]:visible [data-testid="sheet-name-box"]').first().textContent();
const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `v4-${name}.png`) }); };
/** Drag the fill handle with the mouse to the middle of a cell: answers what was seen in the middle of the drag. */
const dragHandle = async (page, ref, { during = null } = {}) => {
  const from = await handleCentre(page); const to = await centre(page, ref);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 4 });
  await page.mouse.move(to.x, to.y, { steps: 4 });
  await sleep(120);
  const seen = during ? await during() : null;
  await page.mouse.up();
  await sleep(250);
  return seen;
};
const bar = (page) => page.locator('[data-testid="sheet-editor"]:visible [data-testid="sheet-formula-bar"]').first();
const barState = (page) => bar(page).evaluate((el) => ({ value: el.value, focused: document.activeElement === el, from: el.selectionStart, to: el.selectionEnd }));
const picker = (page) => page.locator('[data-testid="sheet-function-picker"]');
const options = (page) => page.evaluate(() => Array.from(document.querySelectorAll('[data-testid="sheet-function-option"]')).map((el) => el.dataset.function));
const highlighted = (page) => page.evaluate(() => { const el = document.querySelector('[data-testid="sheet-function-option"][aria-selected="true"]'); const field = document.querySelector('[data-testid="sheet-function-search"]'); return el ? { name: el.dataset.function, active: field.getAttribute('aria-activedescendant') === el.id, example: document.querySelector('[data-testid="sheet-function-example"]').textContent } : null; });

let stage = 'start';
async function desktop(scheme) {
  const say = (name, ok, detail) => check(`[${scheme}] ${name}`, ok, detail);
  const { context, page, errors } = await openApp(scheme);
  try {
    // ===========================================================================================================
    // C. the toolbar (first: nothing is selected or changed yet)
    // ===========================================================================================================
    stage = 'C: toolbar';
    const toolbar = page.getByRole('toolbar', { name: 'Sheet toolbar' });
    const chartButton = toolbar.getByRole('button', { name: 'Charts', exact: true });
    const importButton = toolbar.getByRole('button', { name: 'Import CSV into a new tab' });
    const icons = await page.evaluate(() => {
      const t = document.querySelector('[data-testid="sheet-toolbar"]');
      const of = (id) => { const b = t.querySelector(`[data-testid="${id}"]`); const r = b.getBoundingClientRect(); return { text: b.textContent.trim(), svg: b.querySelectorAll('svg').length, label: b.getAttribute('aria-label'), title: b.title, w: Math.round(r.width), h: Math.round(r.height), left: Math.round(r.left), right: Math.round(r.right) }; };
      const order = Array.from(t.querySelectorAll('button')).map((b) => b.dataset.testid);
      return { chart: of('sheet-charts-button'), imp: of('sheet-import'), wrap: of('sheet-wrap'), bold: of('sheet-bold'), order, right: Math.round(t.getBoundingClientRect().right) };
    });
    say('Charts and Import are icon buttons found by role and name: an icon, no text, the size of the other buttons, a tooltip',
      await chartButton.count() === 1 && await importButton.count() === 1 && icons.chart.text === '' && icons.imp.text === '' && icons.chart.svg === 1 && icons.imp.svg === 1 && icons.chart.w === icons.bold.w && icons.chart.h === icons.bold.h && icons.imp.w === icons.bold.w && icons.chart.title === 'Charts' && icons.imp.title === 'Import CSV into a new tab', J(icons));
    say('Charts is the button after Wrap text\'s group, Import is at the right end', icons.order.indexOf('sheet-charts-button') === icons.order.indexOf('sheet-wrap') + 1 && icons.order[icons.order.length - 1] === 'sheet-import' && icons.right - icons.imp.right <= 16, J(icons.order));
    if (SHOTS) await page.locator('[data-testid="sheet-toolbar"]').first().screenshot({ path: path.join(SHOTS, `v4-toolbar-${scheme}.png`) });
    await chartButton.click();
    await page.waitForSelector('[data-testid="sheet-charts"]', { timeout: 15000 });
    say('the Charts button opens the charts panel (no dialog) and is on while it shows', await page.locator('.sc-modal-panel').count() === 0 && await chartButton.getAttribute('aria-pressed') === 'true');
    await chartButton.click(); await sleep(300);
    say('...and closes it again', await page.locator('[data-testid="sheet-charts"]').count() === 0 && await chartButton.getAttribute('aria-pressed') === 'false');
    await importButton.click();
    await page.waitForSelector('[data-testid="sheet-csv-import"]', { timeout: 15000 });
    say('the Import button opens Import CSV', true);
    await page.keyboard.press('Escape'); await sleep(300);

    // ===========================================================================================================
    // A. the fill handle
    // ===========================================================================================================
    stage = 'A: handle';
    await cell(page, 'D2').click();
    const d2 = await cellRect(page, 'D2');
    const handle = await page.locator(HANDLE).first().evaluate((el) => {
      const b = el.getBoundingClientRect(); const dot = el.firstElementChild; const d = dot.getBoundingClientRect();
      const probe = document.createElement('div'); probe.className = 'bg-os-blue'; document.body.appendChild(probe); const accent = getComputedStyle(probe).backgroundColor; probe.remove();
      return { hidden: el.getAttribute('aria-hidden'), tab: el.getAttribute('tabindex'), tag: el.tagName, cursor: getComputedStyle(el).cursor, touchAction: getComputedStyle(el).touchAction, cx: Math.round(b.left + b.width / 2), cy: Math.round(b.top + b.height / 2), dot: Math.round(d.width), colour: getComputedStyle(dot).backgroundColor, accent, inGrid: !!el.closest('[role="grid"]') };
    });
    say('the fill handle: a small square in the accent at the bottom right corner of the active cell, a crosshair over it',
      Math.abs(handle.cx - d2.right) <= 2 && Math.abs(handle.cy - d2.bottom) <= 2 && handle.dot === 8 && handle.colour === handle.accent && handle.cursor === 'crosshair', J([handle, d2]));
    say('...not a tab stop and not in the accessibility tree (the grid is the one stop)', handle.hidden === 'true' && handle.tab === null && handle.tag === 'DIV' && handle.inGrid && await page.locator('[data-testid="sheet-editor"]:visible [role="grid"] [tabindex="0"]').count() === 0, J(handle));
    await shot(page, `${scheme}-fill-handle`);

    stage = 'A: drag';
    const seen = await dragHandle(page, 'D5', { during: async () => {
      const preview = await rect(page, '[data-testid="sheet-fill-preview"]');
      const style = await page.locator('[data-testid="sheet-fill-preview"]').first().evaluate((el) => getComputedStyle(el).borderTopStyle).catch(() => null);
      await shot(page, `${scheme}-fill-preview`);
      return { preview, style, d5: await cellRect(page, 'D5'), d3: await shown(page, 'D3') };
    } });
    say('in the middle of the drag: a dashed outline from D2 to D5, and nothing is written yet', !!seen.preview && seen.style === 'dashed' && Math.abs(seen.preview.top - d2.top) <= 2 && Math.abs(seen.preview.bottom - seen.d5.bottom) <= 2 && Math.abs(seen.preview.left - d2.left) <= 2 && Math.abs(seen.preview.right - d2.right) <= 2 && seen.d3 === '', J(seen));
    let stock = await waitFor(async () => { const t = await tabOf(page, 'Ledger'); return t && t.cells.D5 ? t : null; });
    say('the release fills the formula down with its rows: =B3*C3, =B4*C4, =B5*C5', !!stock && J(formulas(stock, 'D', 2, 5)) === J(['=B2*C2', '=B3*C3', '=B4*C4', '=B5*C5']), stock ? J(formulas(stock, 'D', 2, 5)) : '');
    say('...recalculated and formatted as the source (currency, bold)', J(await column(page, 'D', 2, 5)) === J(['$10.00', '$5.00', '$2.00', '$10.00']) && !!stock && stock.cells.D4.b === 1 && stock.cells.D4.f === 'currency' && await cell(page, 'D4').evaluate((el) => el.classList.contains('font-semibold')), J(await column(page, 'D', 2, 5)));
    const stats = await page.locator('[data-testid="status-bar-sheet-selection"]').first().textContent().catch(() => '');
    say('...the filled range is selected (D2:D5), the status bar has its figures, the outline is gone, the keys are the grid\'s', await nameBox(page) === 'D2:D5' && /Sum 27/.test(stats) && /Count 4/.test(stats) && await page.locator('[data-testid="sheet-fill-preview"]').count() === 0 && await page.evaluate(() => document.activeElement && document.activeElement.getAttribute('role') === 'grid'), J([await nameBox(page), stats]));
    await page.keyboard.press(`${MOD}+z`);
    stock = await waitFor(async () => { const t = await tabOf(page, 'Ledger'); return t && !t.cells.D3 && !t.cells.D4 && !t.cells.D5 ? t : null; });
    say('ONE undo takes the whole fill back', !!stock && stock.cells.D2.v === '=B2*C2' && J(await column(page, 'D', 3, 5)) === J(['', '', '']), J(await column(page, 'D', 2, 5)));

    stage = 'A: double click';
    await cell(page, 'D2').click();
    const at = await handleCentre(page);
    await page.mouse.dblclick(at.x, at.y);
    stock = await waitFor(async () => { const t = await tabOf(page, 'Ledger'); return t && t.cells.D5 ? t : null; });
    say('a double click on the handle fills down to the end of the data beside it (four rows), and no further', !!stock && J(formulas(stock, 'D', 2, 6)) === J(['=B2*C2', '=B3*C3', '=B4*C4', '=B5*C5', null]) && await nameBox(page) === 'D2:D5' && !(await page.locator('[data-testid="sheet-cell-editor"]').count()), stock ? J(formulas(stock, 'D', 2, 6)) : '');
    await page.keyboard.press(`${MOD}+z`);
    await waitFor(async () => { const t = await tabOf(page, 'Ledger'); return t && !t.cells.D5; });

    stage = 'A: keys';
    await cell(page, 'D2').click();
    await cell(page, 'D5').click({ modifiers: ['Shift'] });
    await page.keyboard.press(`${MOD}+d`);
    stock = await waitFor(async () => { const t = await tabOf(page, 'Ledger'); return t && t.cells.D5 ? t : null; });
    say('Cmd/Ctrl+D fills the selection down from its top row; the selection stays', !!stock && J(formulas(stock, 'D', 2, 5)) === J(['=B2*C2', '=B3*C3', '=B4*C4', '=B5*C5']) && await nameBox(page) === 'D2:D5', stock ? J(formulas(stock, 'D', 2, 5)) : '');
    await page.keyboard.press(`${MOD}+z`);
    await waitFor(async () => { const t = await tabOf(page, 'Ledger'); return t && !t.cells.D5; });
    await cell(page, 'D3').click();
    await page.keyboard.press(`${MOD}+d`);
    stock = await waitFor(async () => { const t = await tabOf(page, 'Ledger'); return t && t.cells.D3 ? t : null; });
    say('...a single cell is filled from the cell above it', !!stock && stock.cells.D3.v === '=B3*C3' && !stock.cells.D4 && await nameBox(page) === 'D3', stock ? J(formulas(stock, 'D', 2, 5)) : '');
    await cell(page, 'E2').click();
    await page.keyboard.press(`${MOD}+r`);
    stock = await waitFor(async () => { const t = await tabOf(page, 'Ledger'); return t && t.cells.E2 ? t : null; });
    await sleep(400);
    say('Cmd/Ctrl+R fills right from the cell on the left (=C2*D2) - and the page is not reloaded', !!stock && stock.cells.E2.v === '=C2*D2' && await page.evaluate(() => window.__sameLoad === true), stock ? J(stock.cells.E2) : '');
    await cell(page, 'D2').click();
    await cell(page, 'F3').click({ modifiers: ['Shift'] });
    await page.keyboard.press(`${MOD}+r`);
    stock = await waitFor(async () => { const t = await tabOf(page, 'Ledger'); return t && t.cells.F3 ? t : null; });
    say('...a selection is filled from its left column: every row its own', !!stock && J([stock.cells.E2.v, stock.cells.F2.v, stock.cells.E3.v, stock.cells.F3.v]) === J(['=C2*D2', '=D2*E2', '=C3*D3', '=D3*E3']), stock ? J([stock.cells.E2, stock.cells.F2, stock.cells.E3, stock.cells.F3]) : '');
    for (let i = 0; i < 3; i++) { await page.keyboard.press(`${MOD}+z`); await sleep(150); }
    await waitFor(async () => { const t = await tabOf(page, 'Ledger'); return t && !t.cells.D3 && !t.cells.E2; });

    stage = 'A: series';
    await cell(page, 'G2').click();
    await page.keyboard.type('1'); await page.keyboard.press('Enter');
    await page.keyboard.type('2'); await page.keyboard.press('Enter');
    await cell(page, 'G2').click();
    await cell(page, 'G3').click({ modifiers: ['Shift'] });
    await dragHandle(page, 'G6');
    say('1, 2 dragged down go on: 3, 4, 5', J(await column(page, 'G', 2, 6)) === J(['1', '2', '3', '4', '5']), J(await column(page, 'G', 2, 6)));
    await cell(page, 'G2').click();
    const across = await dragHandle(page, 'I2', { during: async () => ({ preview: await rect(page, '[data-testid="sheet-fill-preview"]'), g2: await cellRect(page, 'G2'), j2: await cellRect(page, 'I2') }) });
    say('dragged to the right the outline goes to the right (one direction: the one the pointer is further out in), and the single value is repeated', !!across.preview && Math.abs(across.preview.left - across.g2.left) <= 2 && Math.abs(across.preview.right - across.j2.right) <= 2 && Math.abs(across.preview.height - across.g2.height) <= 2 && J([await shown(page, 'H2'), await shown(page, 'I2'), await shown(page, 'J2')]) === J(['1', '1', '']), J(across));

    stage = 'A: scroll';
    await cell(page, 'G2').click();
    await cell(page, 'G3').click({ modifiers: ['Shift'] });
    const grid = page.locator('[data-testid="sheet-editor"]:visible [data-testid="sheet-grid"]').first();
    const gridBox = await grid.boundingBox();
    const start = await handleCentre(page);
    const rowsBefore = await page.evaluate(() => Math.max(...Array.from(document.querySelectorAll('[data-testid="sheet-row-header"]')).filter((el) => { const b = el.getBoundingClientRect(); const g = el.closest('[role="grid"]').getBoundingClientRect(); return b.bottom <= g.bottom; }).map((el) => Number(el.textContent))));
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(start.x, gridBox.y + gridBox.height - 6, { steps: 6 });
    await waitFor(async () => (await grid.evaluate((el) => el.scrollTop)) > 300, 6000);
    const scrolled = await grid.evaluate((el) => el.scrollTop);
    await page.mouse.up(); await sleep(300);
    stock = await waitFor(async () => { const t = await tabOf(page, 'Ledger'); return t && t.cells[`G${rowsBefore + 3}`] ? t : null; });
    const lastFilled = stock ? Math.max(...Object.keys(stock.cells).filter((k) => /^G\d+$/.test(k)).map((k) => Number(k.slice(1)))) : 0;
    say('held at the bottom edge the grid scrolls, and the fill reaches rows that were not in view - the series goes on to them', scrolled > 300 && lastFilled > rowsBefore + 3 && !!stock && stock.cells[`G${lastFilled}`].v === lastFilled - 1, J([scrolled, rowsBefore, lastFilled]));
    await page.keyboard.press(`${MOD}+z`); await sleep(300);

    stage = 'A: filter';
    await page.locator('[data-testid="sheet-tab"][data-tab-name="Filtered"]').click(); await sleep(400);
    const numbers = await page.evaluate(() => Array.from(document.querySelectorAll('[data-testid="sheet-editor"] [data-testid="sheet-row-header"]')).filter((el) => el.offsetParent !== null).map((el) => Number(el.textContent)).sort((a, b) => a - b).slice(0, 4));
    await cell(page, 'D2').click();
    const over = await dragHandle(page, 'D5', { during: async () => ({ preview: await rect(page, '[data-testid="sheet-fill-preview"]'), d2: await cellRect(page, 'D2'), d5: await cellRect(page, 'D5') }) });
    const filtered = await waitFor(async () => { const t = await tabOf(page, 'Ledger', 1); return t && t.cells.D5 ? t : null; });
    say('with a filter (row 3 hidden): the outline runs over the rows that show, the hidden row is left as it is, the shown rows get their own rows\' formulas',
      J(numbers) === J([1, 2, 4, 5]) && !!over.preview && Math.abs(over.preview.top - over.d2.top) <= 2 && Math.abs(over.preview.bottom - over.d5.bottom) <= 2 && !!filtered && J(formulas(filtered, 'D', 2, 5)) === J(['=B2*C2', null, '=B4*C4', '=B5*C5']), J([numbers, over, filtered ? formulas(filtered, 'D', 2, 5) : null]));
    await page.locator('[data-testid="sheet-tab"][data-tab-name="Stock"]').click(); await sleep(400);

    // ===========================================================================================================
    // B. "fx"
    // ===========================================================================================================
    stage = 'B: the button';
    const fx = page.getByRole('button', { name: 'Insert function' });
    const fxInfo = await fx.evaluate((el) => { const s = getComputedStyle(el); return { tag: el.tagName, text: el.textContent.trim(), popup: el.getAttribute('aria-haspopup'), expanded: el.getAttribute('aria-expanded'), radius: s.borderTopLeftRadius, title: el.title, chevron: el.querySelectorAll('svg').length, disabled: el.disabled }; });
    say('"fx" is a button named "Insert function" with a chevron: aria-haspopup, closed, square corners', fxInfo.tag === 'BUTTON' && fxInfo.text === 'fx' && fxInfo.popup === 'dialog' && fxInfo.expanded === 'false' && fxInfo.radius === '0px' && fxInfo.chevron === 1 && !fxInfo.disabled && fxInfo.title === 'Insert function', J(fxInfo));
    await cell(page, 'F2').click();
    await fx.click();
    await picker(page).waitFor();
    const open = await page.evaluate(() => {
      const p = document.querySelector('[data-testid="sheet-function-picker"]'); const field = p.querySelector('[data-testid="sheet-function-search"]'); const b = p.getBoundingClientRect(); const fxb = document.querySelector('[data-testid="sheet-fx"]').getBoundingClientRect();
      const first = p.querySelector('[data-testid="sheet-function-option"]');
      return { role: p.getAttribute('role'), label: p.getAttribute('aria-label'), focused: document.activeElement === field, combobox: field.getAttribute('role'), list: !!document.getElementById(field.getAttribute('aria-controls')), listRole: document.getElementById(field.getAttribute('aria-controls')).getAttribute('role'),
        categories: Array.from(p.querySelectorAll('[data-testid="sheet-function-category"]')).map((el) => el.textContent), count: p.querySelectorAll('[data-testid="sheet-function-option"]').length, firstText: first.textContent, under: Math.round(b.top - fxb.bottom), left: Math.round(b.left - fxb.left), expanded: document.querySelector('[data-testid="sheet-fx"]').getAttribute('aria-expanded'), inWindow: b.right <= window.innerWidth && b.bottom <= window.innerHeight };
    });
    const info = await import(path.join(REPO, 'src/utils/sheets/formula.js'));
    say('it opens a dialog under the button: the search field has the focus (a combobox over a listbox), the button says it is open', open.role === 'dialog' && open.label === 'Insert function' && open.focused && open.combobox === 'combobox' && open.list && open.listRole === 'listbox' && open.expanded === 'true' && open.under >= 0 && open.under <= 6 && Math.abs(open.left) <= 2 && open.inWindow, J(open));
    say('every function is listed, in its categories; a row has the name, the signature and the description', open.count === info.FUNCTION_INFO.length && J(open.categories) === J(['Math', 'Statistics', 'Logic', 'Text']) && open.firstText === 'SUM(value1, [value2], …)Adds the numbers of cells, ranges and values.', J([open.count, open.categories, open.firstText]));
    const first = await highlighted(page);
    say('the first row is highlighted (aria-activedescendant) and its example is at the bottom', !!first && first.name === 'SUM' && first.active && /=SUM\(B2:B6\)/.test(first.example), J(first));
    await shot(page, `${scheme}-fx-dropdown`);

    stage = 'B: search';
    await page.keyboard.type('avg');
    const avg = await options(page);
    await page.locator('[data-testid="sheet-function-search"]').fill('Text Length');
    const len = await options(page);
    say('"avg" finds AVERAGE, "Text Length" finds LEN - and the categories are not shown over results', avg[0] === 'AVERAGE' && len[0] === 'LEN' && await page.locator('[data-testid="sheet-function-category"]').count() === 0, J([avg, len]));
    await page.locator('[data-testid="sheet-function-search"]').fill('zzzz');
    say('a search without a result says so', await page.locator('[data-testid="sheet-function-none"]').count() === 1 && (await options(page)).length === 0);
    await page.locator('[data-testid="sheet-function-search"]').fill('sum');
    await page.keyboard.press('Enter');
    await sleep(250);
    const inserted = await barState(page);
    const colours = await page.locator('[data-testid="sheet-formula-colours"]').first().evaluate((el) => Array.from(el.querySelectorAll('span')).map((s) => `${s.dataset.kind}:${s.textContent}`)).catch(() => []);
    say('Enter on the highlighted row puts =SUM( into the empty cell: the list is closed, the formula bar has the focus and the caret after the bracket, the colours follow',
      inserted.value === '=SUM(' && inserted.focused && inserted.from === 5 && inserted.to === 5 && await picker(page).count() === 0 && colours.some((c) => c === 'fn:SUM') && await shown(page, 'F2') !== null, J([inserted, colours]));
    await page.keyboard.type('B2:B5)');
    await page.keyboard.press('Enter');
    stock = await waitFor(async () => { const t = await tabOf(page, 'Ledger'); return t && t.cells.F2 ? t : null; });
    say('...typed on and finished with Enter it is the cell\'s formula: 42', !!stock && stock.cells.F2.v === '=SUM(B2:B5)' && await shown(page, 'F2') === '42', stock ? J(stock.cells.F2) : '');

    stage = 'B: at the caret';
    await cell(page, 'F2').click();
    await bar(page).click();
    await bar(page).evaluate((el) => el.setSelectionRange(1, 1));
    await fx.click();
    await picker(page).waitFor();
    await page.locator('[data-testid="sheet-function-option"][data-function="ROUND"]').click();
    await sleep(250);
    const atCaret = await barState(page);
    say('into a formula a function goes at the caret (a click on its row): =ROUND(SUM(B2:B5), the caret after the new bracket', atCaret.value === '=ROUND(SUM(B2:B5)' && atCaret.focused && atCaret.from === 7 && atCaret.to === 7, J(atCaret));
    await page.keyboard.press('Escape'); await sleep(200);
    await cell(page, 'F2').dblclick();
    const inCell = page.locator('[data-testid="sheet-cell-editor"]');
    await inCell.waitFor();
    await inCell.evaluate((el) => el.setSelectionRange(1, 5));
    await fx.click();
    await picker(page).waitFor();
    const kept = await inCell.count();
    await page.keyboard.type('max');
    await page.keyboard.press('Enter');
    await sleep(250);
    const replaced = await barState(page);
    say('from an edit in the cell: the edit stays open under the list, the function replaces what was selected (SUM( -> MAX(), and the edit goes on in the formula bar', kept === 1 && replaced.value === '=MAX(B2:B5)' && replaced.focused && replaced.from === 5, J([kept, replaced]));
    await page.keyboard.press('Enter');
    stock = await waitFor(async () => { const t = await tabOf(page, 'Ledger'); return t && t.cells.F2 && t.cells.F2.v === '=MAX(B2:B5)' ? t : null; });
    say('...and Enter finishes it: 20', !!stock && await shown(page, 'F2') === '20');
    await cell(page, 'F3').click();
    await fx.click();
    await picker(page).waitFor();
    await page.keyboard.type('len');
    await page.keyboard.press('Enter'); await sleep(200);
    await page.keyboard.press('Escape'); await sleep(200);
    await cell(page, 'F2').click();
    await fx.click();
    await picker(page).waitFor();
    await page.keyboard.type('abs');
    await page.keyboard.press('Enter'); await sleep(250);
    const appended = await barState(page);
    say('a cell with a formula that is not being edited: the function goes to the end of it (=MAX(B2:B5)ABS(); Escape leaves the cell as it was', appended.value === '=MAX(B2:B5)ABS(' && appended.focused, J(appended));
    await page.keyboard.press('Escape'); await sleep(200);
    say('...Escape leaves the cells as they were', await shown(page, 'F2') === '20' && await shown(page, 'F3') === '');

    stage = 'B: keyboard';
    await cell(page, 'F4').click();
    await fx.focus();
    await page.keyboard.press('Enter');
    await picker(page).waitFor();
    await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowDown');
    const third = await highlighted(page);
    await page.keyboard.press('ArrowUp');
    const second = await highlighted(page);
    await page.keyboard.press('End');
    const last = await highlighted(page);
    const lastSeen = await page.evaluate(() => { const el = document.querySelector('[data-testid="sheet-function-option"][aria-selected="true"]').getBoundingClientRect(); const list = document.querySelector('[data-testid="sheet-function-list"]').getBoundingClientRect(); return el.top >= list.top - 1 && el.bottom <= list.bottom + 1; });
    await page.keyboard.press('Home');
    const home = await highlighted(page);
    await page.keyboard.press('Tab');
    const afterTab = await page.evaluate(() => { const p = document.querySelector('[data-testid="sheet-function-picker"]'); return !!p && p.contains(document.activeElement); });
    await page.keyboard.press('Shift+Tab');
    const afterShiftTab = await page.evaluate(() => { const p = document.querySelector('[data-testid="sheet-function-picker"]'); return !!p && p.contains(document.activeElement); });
    say('the keyboard alone: Enter on the button opens it; Down, Up, End, Home move the highlight (aria-activedescendant follows, the row is scrolled into view, the example changes)',
      third.name === 'ROUND' && third.active && second.name === 'PRODUCT' && last.name === 'MID' && last.active && lastSeen && /=MID\(/.test(last.example) && home.name === 'SUM', J([third, second, last, lastSeen, home]));
    say('...Tab and Shift+Tab stay in the dialog', afterTab && afterShiftTab);
    await page.keyboard.press('Escape'); await sleep(200);
    say('...Escape closes it without a change and gives the focus back to where it was (the button)', await picker(page).count() === 0 && await page.evaluate(() => document.activeElement && document.activeElement.getAttribute('data-testid') === 'sheet-fx') && await shown(page, 'F4') === '' && await page.locator('[data-testid="sheet-cell-editor"]').count() === 0);
    await page.keyboard.press('Enter');
    await picker(page).waitFor();
    await page.keyboard.type('count');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter'); await sleep(250);
    const byKeys = await barState(page);
    await page.keyboard.type('A2:A5)');
    await page.keyboard.press('Enter');
    stock = await waitFor(async () => { const t = await tabOf(page, 'Ledger'); return t && t.cells.F4 ? t : null; });
    say('...and a function is chosen and finished without the mouse (the second result of "count": =COUNTA(A2:A5) is 4)', byKeys.value === '=COUNTA(' && byKeys.focused && !!stock && stock.cells.F4.v === '=COUNTA(A2:A5)' && await shown(page, 'F4') === '4', J([byKeys, stock ? stock.cells.F4 : null]));
    await cell(page, 'F5').click();
    await fx.click();
    await picker(page).waitFor();
    await page.mouse.click(1200, 700); await sleep(250);
    say('a press outside closes the list', await picker(page).count() === 0);

    say(`no page errors (${stage})`, errors.length === 0, errors.join(' | '));
  } finally { await context.close(); }
}

async function locked() {
  const say = (name, ok, detail) => check(`[locked] ${name}`, ok, detail);
  const { context, page, errors } = await openApp('light', { open: 'Locked ledger' });
  try {
    stage = 'locked';
    await page.waitForSelector('[data-testid="sheet-locked"]', { timeout: 30000 });
    await cell(page, 'D2').click(); await sleep(200);
    const fx = await page.locator('[data-testid="sheet-fx"]').first().evaluate((el) => ({ disabled: el.disabled, title: el.title, label: el.getAttribute('aria-label') }));
    say('a locked sheet has no fill handle', await page.locator('[data-testid="sheet-fill-handle"]').count() === 0 && await page.locator('[data-testid="sheet-active"]').count() === 1);
    say('...its "fx" is disabled and says why', fx.disabled && /read-only/.test(fx.title) && fx.label === 'Insert function', J(fx));
    await page.keyboard.press(`${MOD}+d`); await sleep(300);
    const tab = await tabOf(page, 'Locked ledger');
    say('...and Cmd/Ctrl+D changes nothing', !!tab && tab.cells.D2.v === '=B2*C2' && !tab.cells.D3);
    say('no page errors (locked)', errors.length === 0, errors.join(' | '));
  } finally { await context.close(); }
}

async function phone() {
  const say = (name, ok, detail) => check(`[phone] ${name}`, ok, detail);
  const device = { ...pw.devices['iPhone 14 Pro'], defaultBrowserType: 'chromium' };
  const { context, page, errors } = await openApp('light', { device });
  const openMore = async () => { await page.locator('[data-testid="sheet-more"]').tap(); await page.waitForSelector('[data-testid="sheet-more-menu"]'); };
  const more = async (id) => { await openMore(); const item = page.locator(`[data-testid="sheet-more-menu"] [data-menu-item="${id}"]`); await item.scrollIntoViewIfNeeded(); await item.tap(); await sleep(300); };
  /** A finger on the fill handle, dragged to a point (touch pointer events, as a phone sends them). */
  const touch = (type, x, y) => page.evaluate(({ t, px, py }) => {
    const handle = document.querySelector('[data-testid="sheet-fill-handle"]');
    const target = t === 'pointerdown' ? handle : window;
    target.dispatchEvent(new PointerEvent(t, { bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 11, isPrimary: true, button: 0, clientX: px, clientY: py }));
  }, { t: type, px: x, py: y });
  try {
    stage = 'D: handle';
    await cell(page, 'D2').tap(); await sleep(200);
    const handle = await page.locator(HANDLE).first().evaluate((el) => { const b = el.getBoundingClientRect(); const d = el.firstElementChild.getBoundingClientRect(); return { w: Math.round(b.width), h: Math.round(b.height), dot: Math.round(d.width), touchAction: getComputedStyle(el).touchAction, cx: b.left + b.width / 2, cy: b.top + b.height / 2 }; });
    const d2 = await cellRect(page, 'D2');
    say('on a phone the handle has a finger\'s area around the same small square, at the cell\'s corner, and a touch on it does not scroll (touch-action none)', handle.w >= 32 && handle.h >= 32 && handle.dot === 8 && handle.touchAction === 'none' && Math.abs(handle.cx - d2.right) <= 2 && Math.abs(handle.cy - d2.bottom) <= 2, J([handle, d2]));
    const grid = page.locator('[data-testid="sheet-editor"]:visible [data-testid="sheet-grid"]').first();
    const before = await grid.evaluate((el) => ({ top: el.scrollTop, left: el.scrollLeft }));
    const to = await centre(page, 'D5');
    await touch('pointerdown', handle.cx, handle.cy);
    await touch('pointermove', handle.cx, (handle.cy + to.y) / 2);
    await touch('pointermove', to.x, to.y);
    await sleep(150);
    const preview = await rect(page, '[data-testid="sheet-fill-preview"]');
    const d5 = await cellRect(page, 'D5');
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'v4-phone-fill-preview.png') });
    await touch('pointerup', to.x, to.y);
    let stock = await waitFor(async () => { const t = await tabOf(page, 'Ledger'); return t && t.cells.D5 ? t : null; });
    const after = await grid.evaluate((el) => ({ top: el.scrollTop, left: el.scrollLeft }));
    say('a finger drags the handle: the dashed outline follows, the release fills D3:D5 - and the grid was not scrolled, no cell was opened', !!preview && Math.abs(preview.bottom - d5.bottom) <= 2 && !!stock && J(formulas(stock, 'D', 2, 5)) === J(['=B2*C2', '=B3*C3', '=B4*C4', '=B5*C5']) && J(before) === J(after) && await page.locator('[data-testid="sheet-cell-editor"]').count() === 0 && await page.locator('[data-testid="sheet-cell-menu"]').count() === 0, J([preview, d5, stock ? formulas(stock, 'D', 2, 5) : null, before, after]));

    stage = 'D: double tap';
    await page.locator('[data-testid="sheet-undo"]').tap(); await sleep(300);
    stock = await waitFor(async () => { const t = await tabOf(page, 'Ledger'); return t && !t.cells.D5 ? t : null; });
    await cell(page, 'A2').tap(); await sleep(150);
    await cell(page, 'D2').tap(); await sleep(200);
    const corner = await handleCentre(page);
    for (let i = 0; i < 2; i++) { await touch('pointerdown', corner.x, corner.y); await touch('pointerup', corner.x, corner.y); await sleep(80); }
    stock = await waitFor(async () => { const t = await tabOf(page, 'Ledger'); return t && t.cells.D5 ? t : null; });
    say('a double tap on the handle fills down to the end of the data beside it', !!stock && J(formulas(stock, 'D', 2, 6)) === J(['=B2*C2', '=B3*C3', '=B4*C4', '=B5*C5', null]), stock ? J(formulas(stock, 'D', 2, 6)) : '');

    stage = 'D: More';
    await openMore();
    const items = await page.evaluate(() => Array.from(document.querySelectorAll('[data-testid="sheet-more-menu"] [role="menuitem"]')).map((el) => ({ id: el.dataset.menuItem, text: el.textContent.trim(), svg: el.querySelectorAll('svg').length })));
    const item = (id) => items.find((i) => i.id === id) || {};
    say('More has Fill down and Fill right for the selection, and Charts and Import with an icon and their text', item('fill-down').text === 'Fill down' && item('fill-right').text === 'Fill right' && item('charts').text === 'Charts' && item('charts').svg === 1 && item('import').text === 'Import CSV into a new tab' && item('import').svg === 1, J(items.filter((i) => ['fill-down', 'fill-right', 'charts', 'import'].includes(i.id))));
    await page.keyboard.press('Escape'); await sleep(250);
    await cell(page, 'E2').tap(); await sleep(150);
    await more('fill-right');
    stock = await waitFor(async () => { const t = await tabOf(page, 'Ledger'); return t && t.cells.E2 ? t : null; });
    say('More > Fill right fills the cell from the one on its left', !!stock && stock.cells.E2.v === '=C2*D2', stock ? J(stock.cells.E2) : '');
    await cell(page, 'E3').tap(); await sleep(150);
    await more('fill-down');
    stock = await waitFor(async () => { const t = await tabOf(page, 'Ledger'); return t && t.cells.E3 ? t : null; });
    say('More > Fill down fills it from the one above', !!stock && stock.cells.E3.v === '=C3*D3', stock ? J(stock.cells.E3) : '');

    stage = 'D: fx';
    await cell(page, 'F2').tap(); await sleep(150);
    await page.locator('[data-testid="sheet-fx"]').tap();
    await picker(page).waitFor();
    const sheetBox = await picker(page).evaluate((el) => { const b = el.getBoundingClientRect(); const nav = document.querySelector('.sc-mobile-nav').getBoundingClientRect(); const field = el.querySelector('[data-testid="sheet-function-search"]'); const row = el.querySelector('[data-testid="sheet-function-option"]').getBoundingClientRect(); return { left: Math.round(b.left), width: Math.round(b.width), window: window.innerWidth, aboveNav: b.bottom <= nav.top + 1, sheet: el.classList.contains('sc-mobile-sheet'), scrim: !!document.querySelector('[data-testid="sheet-function-backdrop"]'), font: parseFloat(getComputedStyle(field).fontSize), row: Math.round(row.height), pageWidth: document.documentElement.scrollWidth, example: !!el.querySelector('[data-testid="sheet-function-example"]').getBoundingClientRect().height }; });
    say('"fx" opens as a sheet at the bottom over the scrim, as wide as the window; its search field is 16 px, its rows a finger high', sheetBox.sheet && sheetBox.scrim && sheetBox.left === 0 && sheetBox.width === sheetBox.window && sheetBox.aboveNav && sheetBox.font >= 16 && sheetBox.row >= 44 && sheetBox.pageWidth <= sheetBox.window && sheetBox.example, J(sheetBox));
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'v4-phone-fx-sheet.png') });
    await page.locator('[data-testid="sheet-function-search"]').tap();
    await page.keyboard.type('aver');
    await page.locator('[data-testid="sheet-function-option"][data-function="AVERAGE"]').tap();
    await sleep(300);
    const chosen = await barState(page);
    say('a function chosen with a finger: =AVERAGE( is in the formula bar, which has the focus (the keyboard stays) and the caret after the bracket', chosen.value === '=AVERAGE(' && chosen.focused && chosen.from === 9 && await picker(page).count() === 0, J(chosen));
    await page.keyboard.type('B2:B5)');
    await page.keyboard.press('Enter');
    stock = await waitFor(async () => { const t = await tabOf(page, 'Ledger'); return t && t.cells.F2 ? t : null; });
    say('...and finished: 10.5', !!stock && stock.cells.F2.v === '=AVERAGE(B2:B5)' && await shown(page, 'F2') === '10.5', stock ? J(stock.cells.F2) : '');
    await cell(page, 'F3').tap(); await sleep(150);
    await page.locator('[data-testid="sheet-fx"]').tap();
    await picker(page).waitFor();
    await page.locator('[data-testid="sheet-function-backdrop"]').tap({ position: { x: 20, y: 20 } }); await sleep(250);
    say('a tap on the scrim closes the sheet without a change', await picker(page).count() === 0 && await shown(page, 'F3') === '');
    say(`no page errors on the phone (${stage})`, errors.length === 0, errors.join(' | '));
  } finally { await context.close(); }
}

try {
  await desktop('light');
  await desktop('dark');
  await locked();
  await phone();
} catch (e) {
  check(`the test ran to its end (stage: ${stage})`, false, e && e.stack ? e.stack : String(e));
} finally {
  await stop();
}
console.log(`\n${failed === 0 ? 'ALL PASSED' : `${failed} FAILED`}`);
process.exit(failed ? 1 : 0);
