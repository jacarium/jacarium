/**
 * Sheets in the RUNNING app (the Vite dev server, Chromium): line breaks in a cell, Wrap text and the rows that
 * grow with them; the exports in their menus; the filter with its dropdowns; sorting from the menus.
 *
 * Nothing of the page reaches the machine: the clipboard is an object of the page, a download is kept in
 * window.__downloads, every /api call is answered here; the data is invented.
 *
 *  A. Line breaks and Wrap text (a wide window)
 *     - Alt+Enter and Ctrl+Enter put a line break into the cell's field (a labelled textarea that grows) and into
 *       the formula bar (the same); Enter still finishes; the cell shows the lines and its ROW grows - the row
 *       number with it, the next row under it, the active cell's outline on the cell;
 *     - =A2&CHAR(10)&B2 shows two lines, LEN counts the break;
 *     - Wrap text (the toolbar's toggle, aria-pressed) breaks a long text within the column and grows the row;
 *       off again it is one line; more than ten lines are clipped to ten;
 *     - copy quotes a cell with a line break, a pasted quoted field is one cell again.
 *  B. The exports
 *     - the toolbar has no Export, Filter or Sort button (Import stays);
 *     - a tab's menu (right click; Shift+F10 on the focused tab) has Export CSV: the CSV of THAT tab, not of the
 *       one that shows;
 *     - a sheet's menu in the list has Export XLSX directly above Export PDF - a document's has not; the workbook
 *       of a sheet that is not open, read back with jszip: every tab, wrapText, the autoFilter, the hidden rows.
 *  C. The filter
 *     - "Create filter" on a row number: that row's cells get dropdown buttons (labelled, aria-haspopup);
 *     - the dropdown is a dialog that keeps the focus (Tab wraps, Escape closes): a checklist of the column's
 *       values with counts - unticking one hides its rows, the row numbers jump, aria-rowindex stays the real row;
 *     - a condition on another column: both must hold (AND); the status bar, the copy and the CSV count the rows
 *       that show; "Clear filter for this column"; "Remove filter" from a cell's menu; "Create filter" from a cell;
 *     - a sheet saved with the first version's filter opens with the same rows hidden.
 *  D. Sorting
 *     - a column letter's menu: Sort A to Z / Z to A - the frozen row stays (row 1, frozen from its number's menu;
 *       there is no "Data has header row" any more: without a frozen row the first row is sorted with the rest), the
 *       row of totals stays and its SUM is what it was; Cmd/Ctrl+Z undoes it in one step;
 *     - a filter's dropdown sorts the filter's rows; a cell's menu sorts the selected rows only.
 *  E. A phone (393 px)
 *     - while a cell is edited More has "Insert line break": the break goes in at the caret and the edit goes on;
 *     - More has Wrap text, Export CSV (this tab), Create filter, the sorts - and no Export XLSX;
 *     - a finger held on a tab opens the tab's menu (Export CSV), on a row number "Create filter", on a column
 *       letter the sorts; the dropdown buttons are a finger wide and the filter opens as a sheet at the bottom.
 *
 * SHEETS_SHOTS_DIR: a folder to save screenshots in (light and dark), prefix v3-.
 * Port SHEETS_FEATURES_TEST_PORT (5379).
 * Run: node tests/sheets-features-live.test.mjs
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
const PORT = Number(process.env.SHEETS_FEATURES_TEST_PORT || 5379);
const SHOTS = process.env.SHEETS_SHOTS_DIR || '';
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail !== '' ? ' | ' + String(detail).slice(0, 900) : ''}`); if (!ok) failed++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
if (process.env.SKIP_BROWSER_TESTS) { console.log('SKIP: SKIP_BROWSER_TESTS is set'); process.exit(0); }
let pw;
try { pw = req('playwright-core'); } catch { console.log('SKIP: playwright-core is not installed'); process.exit(0); }
const portFree = (port) => new Promise((resolve) => { const s = createServer(); s.once('error', () => resolve(false)); s.listen(port, '127.0.0.1', () => s.close(() => resolve(true))); });
if (!(await portFree(PORT))) { console.log(`SKIP: port ${PORT} is busy (SHEETS_FEATURES_TEST_PORT)`); process.exit(0); }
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
const JSZip = req('jszip');
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';

function installStandIns() {
  window.__clipboard = [];
  const fake = { writeText: async (text) => { window.__clipboard.push(String(text)); }, readText: async () => '', write: async () => {}, read: async () => [] };
  try { Object.defineProperty(Navigator.prototype, 'clipboard', { configurable: true, get: () => fake }); } catch { /* defined below */ }
  try { Object.defineProperty(navigator, 'clipboard', { configurable: true, get: () => fake }); } catch { /* the prototype's is used */ }
  window.__downloads = [];
  const blobs = new Map();
  const realCreate = URL.createObjectURL.bind(URL);
  URL.createObjectURL = (blob) => { const url = realCreate(blob); if (blob instanceof Blob) blobs.set(url, blob); return url; };
  const realClick = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function click() {
    if (this.hasAttribute('download')) { window.__downloads.push({ name: this.download, blob: blobs.get(this.href) || null }); return; }
    realClick.call(this);
  };
}

// --- the sheets of the test (invented) ----------------------------------------------------------------------------
const cellsOf = (rows) => { const cells = {}; rows.forEach((row, r) => row.forEach((v, c) => { if (v !== null && v !== '') cells[model.cellKey(r, c)] = typeof v === 'object' ? v : { v }; })); return cells; };
const PLAN = [
  ['Cluster', 'Nodes', 'Team', 'Note'],
  ['delta', 4, 'Team B', ''],
  ['alpha', 12, 'Team A', ''],
  ['gamma', 3, 'Team B', ''],
  ['beta', 8, 'Team A', ''],
  ['epsilon', 20, 'Team C', ''],
  ['Total', '=SUM(B2:B6)', '', ''],
];
const sheetText = (tabs) => model.serializeSheet(model.validateSheet({ format: 'jacarium-sheet', version: 1, active: 0, tabs }));
const ROTA = sheetText([
  { id: 't1', name: 'Plan', rows: 100, cols: 26, cells: cellsOf(PLAN) },
  { id: 't2', name: 'Second', rows: 100, cols: 26, cells: cellsOf([['x', 'y'], [1, 'two\nlines'], [3, 4]]) },
]);
const CLOSED = sheetText([
  { id: 't1', name: 'Pools', rows: 100, cols: 26, cells: cellsOf([['Pool', 'Size', 'Remark'], ['general', 20, { v: 'first line\nsecond line' }], ['batch', 6, { v: 'a long remark that is wrapped within its column', w: 1 }], ['spot', 2, 'plain']]), filter: { row: 0, c1: 0, c2: 2, by: { B: { op: 'gt', a: 5 } } } },
  { id: 't2', name: 'Other', rows: 100, cols: 26, cells: cellsOf([['k', 'v'], ['a', 1]]) },
]);
// (as the first version of Sheets wrote a filter: rows whose cell in one column contains a text)
const OLD = `${JSON.stringify({ format: 'jacarium-sheet', version: 1, active: 0, tabs: [{ id: 't1', name: 'Old', rows: 100, cols: 26, cells: cellsOf(PLAN.slice(0, 6)), filter: { col: 2, q: 'team b' } }] })}\n`;

async function openApp(scheme, { device = null, open = 'Rota' } = {}) {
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
  await page.evaluate(async ({ rota, closed, old, title }) => {
    const { db } = await import('/src/db/database.js');
    await db.documents.clear();
    const now = () => new Date();
    const ids = {};
    ids.Rota = await db.documents.add({ title: 'Rota', kind: 'sheet', content: rota, category: 'General', stableId: 'sid-f-rota', createdAt: now(), updatedAt: now() });
    ids['Closed pools'] = await db.documents.add({ title: 'Closed pools', kind: 'sheet', content: closed, category: 'General', stableId: 'sid-f-closed', createdAt: now(), updatedAt: now() });
    ids['Old filter'] = await db.documents.add({ title: 'Old filter', kind: 'sheet', content: old, category: 'General', stableId: 'sid-f-old', createdAt: now(), updatedAt: now() });
    await db.documents.add({ title: 'Runbook', content: '# Runbook\n\nRestart the pool.\n', category: 'General', stableId: 'sid-f-doc', createdAt: now(), updatedAt: now() });
    localStorage.setItem('documentOpenTabs', JSON.stringify([{ id: ids[title], title, category: 'General' }]));
    localStorage.setItem('currentDocumentId', JSON.stringify(ids[title]));
  }, { rota: ROTA, closed: CLOSED, old: OLD, title: open });
  await page.reload({ waitUntil: 'load' });
  await page.waitForSelector(appUp, { timeout: 60000 });
  await page.waitForSelector('[data-testid="sheet-grid"]', { timeout: 30000 });
  await sleep(1200);
  for (let i = 0; i < 6; i++) { const b = page.getByRole('button', { name: /^Got it!$/ }); if (await b.count()) { await b.first().click().catch(() => {}); await sleep(300); break; } await sleep(200); }
  return { context, page, errors };
}

// --- helpers on a page -----------------------------------------------------------------------------------------
const cell = (page, ref) => page.locator(`[data-testid="sheet-editor"]:visible [data-testid="sheet-cell"][data-cell="${ref}"]`).first();
const shown = async (page, ref) => (await cell(page, ref).count() ? (await cell(page, ref).textContent()) : null);
const column = async (page, letter, from, to) => { const out = []; for (let r = from; r <= to; r++) out.push(await shown(page, `${letter}${r}`)); return out; };
const rect = (page, selector) => page.evaluate((sel) => { const el = Array.from(document.querySelectorAll(sel)).find((e) => e.offsetParent !== null || e.getClientRects().length); if (!el) return null; const b = el.getBoundingClientRect(); return { top: Math.round(b.top), bottom: Math.round(b.bottom), left: Math.round(b.left), right: Math.round(b.right), height: Math.round(b.height), width: Math.round(b.width) }; }, selector);
const cellRect = (page, ref) => rect(page, `[data-testid="sheet-cell"][data-cell="${ref}"]`);
const rowHead = (page, row) => page.locator(`[data-testid="sheet-row-header"][data-index="${row - 1}"]`).first();
const colHead = (page, col) => page.locator(`[data-testid="sheet-col-header"][data-index="${col}"]`).first();
const rowNumbers = (page) => page.evaluate(() => Array.from(document.querySelectorAll('[data-testid="sheet-row-header"]')).map((el) => Number(el.textContent)).sort((a, b) => a - b));
const record = (page, title) => page.evaluate(async (t) => { const { db } = await import('/src/db/database.js'); const d = (await db.documents.toArray()).find((x) => x.title === t); return d ? d.content : null; }, title);
const tabOf = async (page, title, index = 0) => { const text = await record(page, title); return text ? model.readSheet(text).sheet.tabs[index] : null; };
const waitFor = async (fn, ms = 8000) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) return v; await sleep(120); } };
const downloads = (page, from = 0) => page.evaluate(async (start) => Promise.all(window.__downloads.slice(start).map(async (d) => ({ name: d.name, type: d.blob ? d.blob.type : null, base64: d.blob ? await new Promise((resolve) => { const r = new FileReader(); r.onload = () => resolve(String(r.result).split(',')[1] || ''); r.readAsDataURL(d.blob); }) : '' }))), from);
const downloadCount = (page) => page.evaluate(() => window.__downloads.length);
const clipboard = (page, kind, text = null) => page.evaluate(({ k, t }) => {
  const grid = Array.from(document.querySelectorAll('[data-testid="sheet-grid"]')).find((g) => g.offsetParent !== null);
  const data = new DataTransfer();
  if (t !== null) data.setData('text/plain', t);
  grid.dispatchEvent(new ClipboardEvent(k, { bubbles: true, cancelable: true, clipboardData: data }));
  return data.getData('text/plain');
}, { k: kind, t: text });
const menuTexts = (page, testId) => page.evaluate((id) => Array.from(document.querySelectorAll(`[data-testid="${id}"] :is([role="menuitem"], [role="menuitemcheckbox"])`)).map((el) => el.textContent.trim()), testId);
const shot = async (page, name, scheme) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `v3-${scheme}-${name}.png`) }); };
/** A finger held on an element (the app's long press: a touch pointer that stays down). */
const hold = async (page, locator) => {
  const box = await locator.boundingBox();
  await locator.evaluate((el, at) => el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerType: 'touch', clientX: at.x, clientY: at.y, pointerId: 7 })), { x: box.x + box.width / 2, y: box.y + box.height / 2 });
  await sleep(700);
  await locator.evaluate((el) => el.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 7 })));
  await sleep(200);
};

let stage = 'start';
async function desktop(scheme) {
  const say = (name, ok, detail) => check(`[${scheme}] ${name}`, ok, detail);
  const { context, page, errors } = await openApp(scheme);
  try {
    // ===========================================================================================================
    // A. line breaks and Wrap text
    // ===========================================================================================================
    stage = 'A: line breaks';
    const oneLine = (await cellRect(page, 'A3')).height;
    await cell(page, 'D2').click();
    await page.keyboard.type('first');
    const field = page.locator('[data-testid="sheet-cell-editor"]');
    const fieldInfo = await field.evaluate((el) => ({ tag: el.tagName, label: el.getAttribute('aria-label'), multi: el.getAttribute('aria-multiline'), height: Math.round(el.getBoundingClientRect().height) }));
    await page.keyboard.press('Alt+Enter');
    await page.keyboard.type('second');
    const grown = await field.evaluate((el) => ({ value: el.value, height: Math.round(el.getBoundingClientRect().height), focused: document.activeElement === el }));
    say('the cell\'s field is a labelled multi-line field; Alt+Enter puts a line break in and the edit goes on, the field one line higher', fieldInfo.tag === 'TEXTAREA' && fieldInfo.label === 'Cell D2' && fieldInfo.multi === 'true' && grown.value === 'first\nsecond' && grown.focused && grown.height > fieldInfo.height + 10, JSON.stringify([fieldInfo, grown]));
    await page.keyboard.press('Control+Enter');
    await page.keyboard.type('third');
    await page.keyboard.press('Enter');
    let plan = await waitFor(async () => { const t = await tabOf(page, 'Rota'); return t && t.cells.D2 ? t : null; });
    say('Ctrl+Enter does the same; Enter finishes: the cell holds the three lines and the cell below is the active one', !!plan && plan.cells.D2.v === 'first\nsecond\nthird' && (await page.locator('[data-testid="sheet-name-box"]').first().textContent()).trim() === 'D3', plan ? JSON.stringify(plan.cells.D2) : 'not saved');
    const d2 = await cellRect(page, 'D2'); const a2 = await cellRect(page, 'A2'); const a3 = await cellRect(page, 'A3'); const head2 = await rowHead(page, 2).boundingBox(); const head3 = await rowHead(page, 3).boundingBox();
    say('the row grew to the cell\'s three lines: every cell of it and its row number are as high, and the next row starts under it', d2.height >= oneLine + 30 && d2.height <= oneLine * 3 && a2.height === d2.height && Math.round(head2.height) === d2.height && a3.top === d2.bottom && Math.round(head3.y) === d2.bottom && a3.height === oneLine, JSON.stringify({ oneLine, d2, a2, a3, head2, head3 }));
    say('...and the cell shows its lines (no text runs out of it)', await cell(page, 'D2').getAttribute('data-lines') === 'breaks' && await cell(page, 'D2').evaluate((el) => { const span = el.querySelector('.sc-sheet-lines'); return getComputedStyle(span).whiteSpace === 'pre' && span.scrollHeight <= el.clientHeight + 1; }));
    await cell(page, 'A3').click();
    const outline = await rect(page, '[data-testid="sheet-active"]');
    say('the active cell\'s outline is on its cell, under the grown row', Math.abs(outline.top - a3.top) <= 1 && Math.abs(outline.height - a3.height) <= 1, JSON.stringify([outline, a3]));

    stage = 'A: the formula bar';
    await cell(page, 'D3').click();
    const bar = page.locator('[data-testid="sheet-formula-bar"]:visible').first();
    const barBefore = await bar.evaluate((el) => ({ tag: el.tagName, label: el.getAttribute('aria-label'), height: Math.round(el.getBoundingClientRect().height) }));
    await bar.click();
    await page.keyboard.type('=A3&CHAR(10)&B3');
    const coloured = await page.locator('[data-testid="sheet-formula-colours"] [data-kind="fn"]').first().textContent();
    await page.keyboard.press('Enter');
    say('the formula bar is a labelled multi-line field that still colours a formula; =A3&CHAR(10)&B3 shows two lines', barBefore.tag === 'TEXTAREA' && barBefore.label === 'Formula bar' && coloured === 'CHAR' && await shown(page, 'D3') === 'alpha\n12' && (await cellRect(page, 'D3')).height > oneLine + 10, JSON.stringify([barBefore, coloured, await shown(page, 'D3')]));
    await cell(page, 'D4').click();
    await bar.click();
    await page.keyboard.type('up');
    await page.keyboard.press('Alt+Enter');
    await page.keyboard.type('down');
    const barGrown = await bar.evaluate((el) => ({ value: el.value, height: Math.round(el.getBoundingClientRect().height) }));
    await page.keyboard.press('Enter');
    say('Alt+Enter in the formula bar: a line break, the bar one line higher', barGrown.value === 'up\ndown' && barGrown.height > barBefore.height + 10 && await shown(page, 'D4') === 'up\ndown', JSON.stringify(barGrown));
    await cell(page, 'D2').click();
    const barOver = await bar.evaluate((el) => ({ value: el.value, height: Math.round(el.getBoundingClientRect().height) }));
    say('moving over a cell of several lines leaves the formula bar one line high (it holds the whole text)', barOver.value === 'first\nsecond\nthird' && barOver.height === barBefore.height, JSON.stringify(barOver));
    await cell(page, 'E2').click(); await page.keyboard.type('=LEN(D2)'); await page.keyboard.press('Enter');
    say('LEN counts the line breaks', await shown(page, 'E2') === '18', await shown(page, 'E2'));
    await shot(page, 'multiline-rows', scheme);

    stage = 'A: wrap';
    await cell(page, 'D5').click(); await page.keyboard.type('a remark that is far too long for the width of one column of the sheet'); await page.keyboard.press('Enter');
    const before = await cellRect(page, 'D5');
    await cell(page, 'D5').click();
    const wrapButton = page.locator('[data-testid="sheet-wrap"]');
    const pressedBefore = await wrapButton.getAttribute('aria-pressed');
    await wrapButton.click();
    plan = await waitFor(async () => { const t = await tabOf(page, 'Rota'); return t && t.cells.D5 && t.cells.D5.w === 1 ? t : null; });
    const wrappedRect = await cellRect(page, 'D5');
    const fits = await cell(page, 'D5').evaluate((el) => { const span = el.querySelector('.sc-sheet-lines'); return { ws: getComputedStyle(span).whiteSpace, inside: span.scrollWidth <= el.clientWidth && span.getBoundingClientRect().bottom <= el.getBoundingClientRect().bottom + 1 }; });
    say('Wrap text is a toggle of the toolbar (aria-pressed): the cell keeps "w", its text is broken within the column and the row grows to show all of it', pressedBefore === 'false' && await wrapButton.getAttribute('aria-pressed') === 'true' && !!plan && before.height === oneLine && wrappedRect.height >= oneLine + 30 && wrappedRect.width === before.width && fits.ws === 'pre-wrap' && fits.inside, JSON.stringify({ pressedBefore, before, wrappedRect, fits }));
    await shot(page, 'wrapped-cell', scheme);
    // a narrower column: more lines, a higher row (measured again for the new width)
    await page.evaluate(async () => { const el = document.querySelector('[data-testid="sheet-col-header"][data-index="3"] [data-testid="sheet-col-resize"]'); const b = el.getBoundingClientRect(); const fire = (type, x, target) => target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: b.top + 4, button: 0 })); fire('mousedown', b.left + 2, el); fire('mousemove', b.left - 38, window); fire('mouseup', b.left - 38, window); });
    await sleep(300);
    const narrower = await cellRect(page, 'D5');
    say('...a narrower column: the row is measured again and is higher', narrower.width < wrappedRect.width && narrower.height > wrappedRect.height, JSON.stringify([wrappedRect, narrower]));
    await cell(page, 'D5').click();
    await wrapButton.click();
    await waitFor(async () => { const t = await tabOf(page, 'Rota'); return t && t.cells.D5 && !t.cells.D5.w; });
    say('Wrap text off: one line again', (await cellRect(page, 'D5')).height === oneLine && await wrapButton.getAttribute('aria-pressed') === 'false');
    await cell(page, 'D6').click();
    for (let i = 1; i <= 14; i++) { await page.keyboard.type(`line ${i}`); if (i < 14) await page.keyboard.press('Alt+Enter'); }
    await page.keyboard.press('Enter');
    const tallest = await cellRect(page, 'D6');
    const line = (d2.height - oneLine) / 2;
    say('a cell of fourteen lines: its row shows ten, and the cell says there is more (an ellipsis)', Math.abs(tallest.height - (oneLine + 9 * line)) <= 2 && await cell(page, 'D6').evaluate((el) => getComputedStyle(el.querySelector('.sc-sheet-lines')).webkitLineClamp === '10'), JSON.stringify({ tallest, oneLine, line }));
    const counts = await page.evaluate(() => { const g = document.querySelector('[data-testid="sheet-grid"]'); return { rows: g.getAttribute('aria-rowcount'), cols: g.getAttribute('aria-colcount'), rendered: g.querySelectorAll('[role="row"]').length }; });
    say('the grid still names the whole sheet (aria-rowcount, aria-colcount) and draws only the rows in view', counts.rows === '101' && counts.cols === '27' && counts.rendered < 60, JSON.stringify(counts));

    stage = 'A: copy and paste';
    await cell(page, 'D2').click();
    const copied = await clipboard(page, 'copy');
    await cell(page, 'G2').click();
    await clipboard(page, 'paste', '"one\ntwo"\tthree\nfour\tfive');
    plan = await waitFor(async () => { const t = await tabOf(page, 'Rota'); return t && t.cells.G3 ? t : null; });
    say('copy quotes a cell with line breaks; pasted text with a quoted field of two lines is ONE cell', copied === '"first\nsecond\nthird"' && !!plan && plan.cells.G2.v === 'one\ntwo' && plan.cells.H2.v === 'three' && plan.cells.G3.v === 'four' && plan.cells.H3.v === 'five', JSON.stringify([copied, plan && plan.cells.G2]));
    await page.keyboard.press(`${MOD}+z`);
    await waitFor(async () => { const t = await tabOf(page, 'Rota'); return t && !t.cells.G2; });

    // ===========================================================================================================
    // B. the exports
    // ===========================================================================================================
    stage = 'B: toolbar';
    const toolbar = await page.evaluate(() => Array.from(document.querySelectorAll('[data-testid="sheet-toolbar"] button')).map((b) => b.getAttribute('data-testid')));
    say('the toolbar has no Export, Filter or Sort button; Import, Charts and Wrap text are there', !toolbar.includes('sheet-export') && !toolbar.includes('sheet-filter') && !toolbar.includes('sheet-sort') && toolbar.includes('sheet-import') && toolbar.includes('sheet-charts-button') && toolbar.includes('sheet-wrap') && await page.locator('[data-testid="sheet-filter-bar"]').count() === 0, JSON.stringify(toolbar));
    const toolbarBox = await page.evaluate(() => { const t = document.querySelector('[data-testid="sheet-toolbar"]'); const last = t.querySelector('[data-testid="sheet-import"]').getBoundingClientRect(); const b = t.getBoundingClientRect(); return { scrolls: t.scrollWidth > t.clientWidth + 1, gapRight: Math.round(b.right - last.right) }; });
    say('...one row that fits, Import at its right end', !toolbarBox.scrolls && toolbarBox.gapRight >= 0 && toolbarBox.gapRight <= 16, JSON.stringify(toolbarBox));

    stage = 'B: tab menu';
    const second = page.locator('[data-testid="sheet-tab"][data-tab-name="Second"]');
    await second.click({ button: 'right' }); await sleep(250);
    const tabMenu = await menuTexts(page, 'sheet-tab-menu');
    say('a tab\'s menu: Rename, Export CSV, Delete Tab', JSON.stringify(tabMenu) === JSON.stringify(['Rename', 'Export CSV', 'Delete Tab']), JSON.stringify(tabMenu));
    await shot(page, 'tab-menu-export-csv', scheme);
    let from = await downloadCount(page);
    await page.locator('[data-testid="sheet-tab-export-csv"]').click();
    let got = (await waitFor(async () => { const d = await downloads(page, from); return d.length ? d : null; }) || [])[0];
    const csv = got ? Buffer.from(got.base64, 'base64').toString('utf8') : '';
    say('Export CSV of the tab that was clicked - not the one that shows: its rows, a cell of two lines as one quoted field', !!got && got.name === 'Rota-Second.csv' && csv.replace(/^﻿/, '') === 'x,y\r\n1,"two\nlines"\r\n3,4\r\n' && await page.locator('[data-testid="sheet-tab"][aria-selected="true"]').getAttribute('data-tab-name') === 'Plan', JSON.stringify([got && got.name, csv]));
    await second.focus();
    await page.keyboard.press('Shift+F10'); await sleep(250);
    say('Shift+F10 on the focused tab opens the same menu (a keyboard has no right click)', await page.locator('[data-testid="sheet-tab-menu"] [data-testid="sheet-tab-export-csv"]').count() === 1 && await second.getAttribute('aria-haspopup') === 'menu');
    await page.keyboard.press('Escape'); await sleep(150);
    await second.focus();
    await page.keyboard.press('ContextMenu'); await sleep(250);
    say('...and so does the Context Menu key', await page.locator('[data-testid="sheet-tab-menu"]').count() === 1);
    await page.keyboard.press('Escape'); await sleep(150);

    stage = 'B: sidebar';
    const row = (title) => page.locator('[data-document-list="true"] .sc-row', { hasText: title }).first();
    const itemMenu = () => page.evaluate(() => Array.from(document.querySelectorAll('button')).filter((b) => b.offsetParent !== null).map((b) => b.textContent.trim()).filter((t) => /^(Export Document \(JSON\)|Export Document \(ZIP\)|Export XLSX|Export PDF|Export as Base64)$/.test(t)));
    await row('Runbook').click({ button: 'right' }); await sleep(300);
    const docMenu = await itemMenu();
    await page.keyboard.press('Escape'); await sleep(200);
    await row('Closed pools').click({ button: 'right' }); await sleep(300);
    const sheetMenu = await itemMenu();
    say('a sheet\'s menu in the list has Export XLSX directly above Export PDF; a document\'s has no Export XLSX', JSON.stringify(sheetMenu) === JSON.stringify(['Export Document (JSON)', 'Export Document (ZIP)', 'Export XLSX', 'Export PDF', 'Export as Base64']) && JSON.stringify(docMenu) === JSON.stringify(['Export Document (JSON)', 'Export Document (ZIP)', 'Export PDF', 'Export as Base64']), JSON.stringify([sheetMenu, docMenu]));
    await page.locator('[data-testid="document-export-xlsx"]').scrollIntoViewIfNeeded();
    await shot(page, 'sidebar-export-xlsx', scheme);
    from = await downloadCount(page);
    await page.locator('[data-testid="document-export-xlsx"]').click();
    got = (await waitFor(async () => { const d = await downloads(page, from); return d.length ? d : null; }) || [])[0];
    const zip = got ? await JSZip.loadAsync(Buffer.from(got.base64, 'base64')) : null;
    const part = async (name) => (zip && zip.file(name) ? zip.file(name).async('string') : '');
    const sheet1 = await part('xl/worksheets/sheet1.xml'); const styles = await part('xl/styles.xml'); const workbook = await part('xl/workbook.xml');
    say('Export XLSX of a sheet that is NOT open: a workbook of all its tabs', !!got && got.name === 'Closed pools.xlsx' && /spreadsheetml/.test(got.type) && /<sheet name="Pools"/.test(workbook) && /<sheet name="Other"/.test(workbook) && !!zip.file('xl/worksheets/sheet2.xml') && !(await page.locator('[data-testid="sheet-tab"][data-tab-name="Pools"]').count()), JSON.stringify([got && got.name, workbook.slice(0, 300)]));
    const styleOfCell = (ref) => { const m = new RegExp(`<c r="${ref}"[^>]* s="(\\d+)"`).exec(sheet1); return m ? (styles.match(/<cellXfs[^>]*>(.*)<\/cellXfs>/)[1].match(/<xf [^>]*?(?:\/>|>.*?<\/xf>)/g) || [])[Number(m[1])] : ''; };
    say('...the line breaks are in it, and the cells of several lines and with Wrap text have wrapText in their style (a plain one has not)', sheet1.includes('first line\nsecond line') && /wrapText="1"/.test(styleOfCell('C2')) && /wrapText="1"/.test(styleOfCell('C3')) && !/wrapText/.test(styleOfCell('C4') || ''), JSON.stringify([styleOfCell('C2'), styleOfCell('C3'), styleOfCell('C4')]));
    say('...its filter is the worksheet\'s autoFilter over the header and the data, and the row it hides is hidden', /<autoFilter ref="A1:C4"\/>/.test(sheet1) && /<row r="4" hidden="1">/.test(sheet1) && !/<row r="2" hidden/.test(sheet1), sheet1.slice(-400));

    const printed = await page.evaluate(async () => {
      const { db } = await import('/src/db/database.js');
      const { readableContent } = await import('/src/utils/sheets/text.js');
      const { processInteractiveMarkdown } = await import('/src/utils/interactiveMarkdown.js');
      const doc = (await db.documents.toArray()).find((d) => d.title === 'Closed pools');
      const host = document.createElement('div');
      host.innerHTML = processInteractiveMarkdown(readableContent(doc, { lineBreak: '<br>' }), {});
      const cellOf = Array.from(host.querySelectorAll('td')).find((td) => /first line/.test(td.textContent));
      return cellOf ? { html: cellOf.innerHTML, breaks: cellOf.querySelectorAll('br').length, tables: host.querySelectorAll('table').length } : null;
    });
    say('the PDF export\'s text of a sheet (its tables, rendered as the export renders them) keeps a cell\'s lines: a line break inside the table cell', !!printed && printed.breaks === 1 && printed.tables === 2 && /first line\s*<br>\s*second line/.test(printed.html), JSON.stringify(printed));

    // ===========================================================================================================
    // C. the filter
    // ===========================================================================================================
    stage = 'C: create';
    await rowHead(page, 1).click({ button: 'right' }); await sleep(250);
    const rowMenu = await menuTexts(page, 'sheet-row-menu');
    await page.locator('[data-testid="sheet-row-menu-filter"]').click();
    plan = await waitFor(async () => { const t = await tabOf(page, 'Rota'); return t && t.filter ? t : null; });
    const buttons = await page.evaluate(() => Array.from(document.querySelectorAll('[data-testid="sheet-filter-button"]')).map((b) => ({ label: b.getAttribute('aria-label'), popup: b.getAttribute('aria-haspopup'), cell: b.closest('[data-cell]').dataset.cell, inside: b.getBoundingClientRect().right <= b.closest('[data-cell]').getBoundingClientRect().right })));
    say('a row number\'s menu has "Create filter" (after the row\'s own entries: tests/sheets-structure-live.test.mjs): the row is the filter\'s header over the columns of its data', rowMenu.some((t) => /^Create filter/.test(t)) && !!plan && JSON.stringify(plan.filter) === JSON.stringify({ row: 0, c1: 0, c2: 4 }), JSON.stringify([rowMenu, plan && plan.filter]));
    say('every header cell has a dropdown button inside it, named after its column\'s title', buttons.length === 5 && buttons.slice(0, 4).map((b) => b.label).join('|') === 'Filter Cluster|Filter Nodes|Filter Team|Filter Note' && buttons.every((b) => b.popup === 'dialog' && b.inside) && buttons[0].cell === 'A1', JSON.stringify(buttons));
    await shot(page, 'filter-header-dropdowns', scheme);

    stage = 'C: values';
    const filterButton = (col) => page.locator(`[data-testid="sheet-filter-button"][data-col="${col}"]`);
    await filterButton(2).click();
    const dialog = page.locator('[data-testid="sheet-filter-popover"]');
    await dialog.waitFor();
    const dialogInfo = await dialog.evaluate((el) => ({ role: el.getAttribute('role'), modal: el.getAttribute('aria-modal'), label: el.getAttribute('aria-label'), inside: el.contains(document.activeElement), boxes: el.querySelectorAll('[data-testid="sheet-filter-values"] input[type="checkbox"]').length, values: Array.from(el.querySelectorAll('[data-testid="sheet-filter-value"]')).map((v) => v.textContent.trim()) }));
    say('the dropdown opens a dialog with the focus in it: Sort, a checklist of the column\'s values with their counts (real checkboxes; "(Blanks)" for the empty ones), a condition, OK / Cancel', dialogInfo.role === 'dialog' && dialogInfo.modal === 'true' && /Filter column C: Team/.test(dialogInfo.label) && dialogInfo.inside && dialogInfo.boxes === 4 && JSON.stringify(dialogInfo.values) === JSON.stringify(['Team A2', 'Team B2', 'Team C1', '(Blanks)1']) && await filterButton(2).getAttribute('aria-expanded') === 'true', JSON.stringify(dialogInfo));
    await shot(page, 'filter-popover', scheme);
    for (let i = 0; i < 40; i++) await page.keyboard.press('Tab');
    const trapped = await dialog.evaluate((el) => el.contains(document.activeElement));
    for (let i = 0; i < 7; i++) await page.keyboard.press('Shift+Tab');
    say('Tab and Shift+Tab stay inside the dialog', trapped && await dialog.evaluate((el) => el.contains(document.activeElement)));
    await page.locator('[data-testid="sheet-filter-search"]').fill('team b');
    say('the search narrows the checklist', await page.locator('[data-testid="sheet-filter-value"]').count() === 1);
    await page.locator('[data-testid="sheet-filter-search"]').fill('');
    await page.locator('[data-testid="sheet-filter-clear-all"]').click();
    const noneTicked = await dialog.evaluate((el) => Array.from(el.querySelectorAll('[data-testid="sheet-filter-values"] input')).filter((i) => i.checked).length);
    await page.locator('[data-testid="sheet-filter-select-all"]').click();
    await page.locator('[data-testid="sheet-filter-value"][data-value="Team B"] input').uncheck();
    await page.locator('[data-testid="sheet-filter-value"][data-value=""] input').uncheck();
    await page.locator('[data-testid="sheet-filter-ok"]').click();
    plan = await waitFor(async () => { const t = await tabOf(page, 'Rota'); return t && t.filter && t.filter.by ? t : null; });
    let numbers = (await rowNumbers(page)).slice(0, 6);
    const indexes = await page.evaluate(() => Array.from(document.querySelectorAll('[data-testid="sheet-grid"] [role="row"]')).map((r) => Number(r.getAttribute('aria-rowindex'))).sort((a, b) => a - b).slice(0, 6));
    say('Clear / Select all tick the list; with "Team B" and the blanks unticked their rows are hidden: the row numbers jump (1, 3, 5, 6, 8 ...)', noneTicked === 0 && !!plan && JSON.stringify(plan.filter.by) === JSON.stringify({ C: { hidden: ['Team B', ''] } }) && JSON.stringify(numbers) === JSON.stringify([1, 3, 5, 6, 8, 9]) && await cell(page, 'A2').count() === 0 && await shown(page, 'A3') === 'alpha', JSON.stringify([plan && plan.filter, numbers]));
    say('...aria-rowindex keeps the real rows (the header is row 1 of the grid, row 3 is 4), the dropdown of the filtered column says so, and the focus is back on the grid', JSON.stringify(indexes) === JSON.stringify([1, 2, 4, 6, 7, 9]) && await filterButton(2).getAttribute('data-active') === 'true' && /\(filtered\)/.test(await filterButton(2).getAttribute('aria-label')) && await filterButton(0).getAttribute('data-active') === null && await page.evaluate(() => document.activeElement.getAttribute('data-testid')) === 'sheet-grid', JSON.stringify(indexes));
    const below = await cellRect(page, 'A5'); const above = await cellRect(page, 'A3');
    say('...a row that shows sits right under the row shown before it (the heights of the rows between are not there)', below.top === above.bottom, JSON.stringify([above, below]));

    stage = 'C: condition, AND';
    await cell(page, 'B1').click();
    await page.keyboard.press('Alt+ArrowDown');
    await dialog.waitFor();
    await page.locator('[data-testid="sheet-filter-condition"]').selectOption('gt');
    await page.locator('[data-testid="sheet-filter-ok"]').click();
    const problemShown = await page.locator('[data-testid="sheet-filter-problem"]').count();
    await page.locator('[data-testid="sheet-filter-condition-a"]').fill('10');
    await page.keyboard.press('Enter');
    plan = await waitFor(async () => { const t = await tabOf(page, 'Rota'); return t && t.filter && t.filter.by && t.filter.by.B ? t : null; });
    numbers = (await rowNumbers(page)).slice(0, 4);
    say('Alt+Down on a header cell opens its dropdown; a condition without its number is not taken; "Number > 10" on Nodes AND the values of Team: only alpha and epsilon stay', problemShown === 1 && !!plan && JSON.stringify(plan.filter.by.B) === JSON.stringify({ op: 'gt', a: 10 }) && JSON.stringify(numbers) === JSON.stringify([1, 3, 6, 8]), JSON.stringify([plan && plan.filter, numbers]));
    await shot(page, 'filter-active-rows', scheme);
    await cell(page, 'B1').click();
    await page.keyboard.down('Shift'); await cell(page, 'B6').click(); await page.keyboard.up('Shift');
    const stats = await page.locator('[data-testid="status-bar-sheet-selection"]').first().textContent();
    const copiedRows = await clipboard(page, 'copy');
    say('the status bar and the copy take the rows that show (12 + 20)', /Sum 32/.test(stats) && /Count 3/.test(stats) && copiedRows === 'Nodes\n12\n20', JSON.stringify([stats, copiedRows]));
    await page.locator('[data-testid="sheet-tab"][data-tab-name="Plan"]').click({ button: 'right' }); await sleep(250);
    from = await downloadCount(page);
    await page.locator('[data-testid="sheet-tab-export-csv"]').click();
    got = (await waitFor(async () => { const d = await downloads(page, from); return d.length ? d : null; }) || [])[0];
    const filteredCsv = got ? Buffer.from(got.base64, 'base64').toString('utf8').replace(/^﻿/, '').split('\r\n').map((l) => l.split(',')[0]) : [];
    say('Export CSV of a filtered tab: the rows that show (and the rows that are not the filter\'s)', JSON.stringify(filteredCsv.slice(0, 4)) === JSON.stringify(['Cluster', 'alpha', 'epsilon', '']), JSON.stringify(filteredCsv));
    // editing with the filter on: a line break in a row that shows
    await cell(page, 'E3').click(); await page.keyboard.type('x'); await page.keyboard.press('Alt+Enter'); await page.keyboard.type('y'); await page.keyboard.press('Enter');
    say('editing goes on with the filter on: a line break in a row that shows, the next shown row under the grown one', await shown(page, 'E3') === 'x\ny' && (await cellRect(page, 'A6')).top === (await cellRect(page, 'A3')).bottom);
    await page.keyboard.press(`${MOD}+z`); await sleep(300);

    stage = 'C: clear, remove';
    await filterButton(1).click(); await dialog.waitFor();
    await page.keyboard.press('Escape');
    const afterEscape = await tabOf(page, 'Rota');
    say('Escape closes the dialog and changes nothing', await dialog.count() === 0 && !!afterEscape.filter.by.B);
    await filterButton(1).click(); await dialog.waitFor();
    await page.locator('[data-testid="sheet-filter-clear-column"]').click();
    plan = await waitFor(async () => { const t = await tabOf(page, 'Rota'); return t && t.filter && t.filter.by && !t.filter.by.B ? t : null; });
    say('"Clear filter for this column" takes that column\'s criterion off, the other stays', !!plan && JSON.stringify((await rowNumbers(page)).slice(0, 5)) === JSON.stringify([1, 3, 5, 6, 8]), plan ? JSON.stringify(plan.filter) : '');
    await cell(page, 'B3').click({ button: 'right' }); await sleep(250);
    const cellMenu = await menuTexts(page, 'sheet-cell-menu');
    await page.locator('[data-testid="sheet-cell-menu-filter"]').click();
    plan = await waitFor(async () => { const t = await tabOf(page, 'Rota'); return t && !t.filter ? t : null; });
    say('a cell\'s menu has "Remove filter" while there is one: every row shows again and the dropdowns are gone', cellMenu.includes('Remove filter') && !!plan && JSON.stringify((await rowNumbers(page)).slice(0, 4)) === JSON.stringify([1, 2, 3, 4]) && await page.locator('[data-testid="sheet-filter-button"]').count() === 0, JSON.stringify(cellMenu));
    await cell(page, 'C1').click({ button: 'right' }); await sleep(250);
    const createLabel = (await menuTexts(page, 'sheet-cell-menu')).find((t) => /^Create filter/.test(t));
    await page.locator('[data-testid="sheet-cell-menu-filter"]').click();
    plan = await waitFor(async () => { const t = await tabOf(page, 'Rota'); return t && t.filter ? t : null; });
    say('...and "Create filter" when there is none: the cell\'s row is the header', !!createLabel && !!plan && plan.filter.row === 0 && plan.filter.c1 === 0 && await page.locator('[data-testid="sheet-filter-button"]').count() === 5, JSON.stringify([createLabel, plan && plan.filter]));

    // ===========================================================================================================
    // D. sorting
    // ===========================================================================================================
    stage = 'D: the dropdown';
    await filterButton(0).click(); await dialog.waitFor();
    await page.locator('[data-testid="sheet-filter-sort-desc"]').click();
    await waitFor(async () => (await shown(page, 'A2')) === 'gamma');
    say('Sort Z to A of a filter\'s dropdown sorts the filter\'s rows by that column: the header stays, and so does the row of totals', JSON.stringify(await column(page, 'A', 1, 7)) === JSON.stringify(['Cluster', 'gamma', 'epsilon', 'delta', 'beta', 'alpha', 'Total']) && await shown(page, 'B7') === '47', JSON.stringify(await column(page, 'A', 1, 7)));
    await page.keyboard.press(`${MOD}+z`); await sleep(300);
    say('...and Cmd/Ctrl+Z undoes it in one step', JSON.stringify(await column(page, 'A', 1, 7)) === JSON.stringify(PLAN.map((r) => r[0])), JSON.stringify(await column(page, 'A', 1, 7)));
    await cell(page, 'A1').click({ button: 'right' }); await sleep(200);
    await page.locator('[data-testid="sheet-cell-menu-filter"]').click();
    await waitFor(async () => { const t = await tabOf(page, 'Rota'); return t && !t.filter; });

    stage = 'D: a column letter';
    // (the titles stay because their row is FROZEN - the person's own word; the entry "Data has header row" and the
    // guess behind it - a first row of text over numbers - are gone: ticking it changed nothing one could see)
    await page.locator(`[data-testid="sheet-editor"]:visible [data-testid="sheet-row-header"][data-index="0"]`).first().click({ button: 'right' }); await sleep(250);
    await page.locator('[data-testid="sheet-row-menu-freeze"]').click(); await sleep(300);
    await colHead(page, 1).click({ button: 'right' }); await sleep(250);
    const colMenu = await menuTexts(page, 'sheet-column-menu');
    const headerEntry = await page.locator('[data-testid="sheet-column-menu-header"]').count();
    await shot(page, 'column-menu-sort', scheme);
    await page.locator('[data-testid="sheet-column-menu-sort-desc"]').click();
    await waitFor(async () => (await shown(page, 'A2')) === 'epsilon');
    say('a column letter\'s menu begins Sort A to Z, Sort Z to A - and has no "Data has header row"', JSON.stringify(colMenu.slice(0, 2)) === JSON.stringify(['Sort A to Z', 'Sort Z to A']) && headerEntry === 0 && !colMenu.some((t) => /header row/.test(t)), JSON.stringify(colMenu));
    say('Sort Z to A by Nodes, row 1 frozen: the numbers downwards, whole rows (the note of a row goes with it), the frozen row where it was', JSON.stringify(await column(page, 'A', 1, 6)) === JSON.stringify(['Cluster', 'epsilon', 'alpha', 'beta', 'delta', 'gamma']) && JSON.stringify(await column(page, 'B', 2, 6)) === JSON.stringify(['20', '12', '8', '4', '3']) && await shown(page, 'D5') === 'first\nsecond\nthird', JSON.stringify([await column(page, 'A', 1, 6), await column(page, 'B', 2, 6)]));
    plan = await waitFor(async () => { const t = await tabOf(page, 'Rota'); return t && t.cells.E5 ? t : null; });
    say('...the row of totals is not sorted in: it is still under the data and its =SUM(B2:B6) is 47', await shown(page, 'A7') === 'Total' && await shown(page, 'B7') === '47' && plan.cells.B7.v === '=SUM(B2:B6)', JSON.stringify([await shown(page, 'A7'), await shown(page, 'B7'), plan.cells.B7]));
    say('...a formula that moved with its row reads its own row still (=LEN(D2) went to row 5 with delta: =LEN(D5), still 18)', plan.cells.E5.v === '=LEN(D5)' && await shown(page, 'E5') === '18' && await shown(page, 'D3') === 'alpha\n12', JSON.stringify([plan.cells.E5, plan.cells.D3]));
    await page.keyboard.press(`${MOD}+z`);
    await waitFor(async () => (await shown(page, 'A2')) === 'delta');
    say('Cmd/Ctrl+Z: the sort is one step', JSON.stringify(await column(page, 'A', 1, 7)) === JSON.stringify(PLAN.map((r) => r[0])));
    await page.locator(`[data-testid="sheet-editor"]:visible [data-testid="sheet-row-header"][data-index="0"]`).first().click({ button: 'right' }); await sleep(250);
    const unfreezeText = (await page.locator('[data-testid="sheet-row-menu-freeze"]').textContent()).trim();
    await page.locator('[data-testid="sheet-row-menu-freeze"]').click(); await sleep(300);
    await colHead(page, 0).click({ button: 'right' }); await sleep(250);
    await page.locator('[data-testid="sheet-column-menu-sort-asc"]').click();
    await waitFor(async () => (await shown(page, 'A1')) === 'alpha');
    say('row 1 unfrozen again ("Unfreeze row 1" in its number\'s menu): the first row is sorted with the rest - no row is taken for titles by its looks', unfreezeText === 'Unfreeze row 1' && JSON.stringify(await column(page, 'A', 1, 6)) === JSON.stringify(['alpha', 'beta', 'Cluster', 'delta', 'epsilon', 'gamma']), JSON.stringify(await column(page, 'A', 1, 6)));
    await page.keyboard.press(`${MOD}+z`);
    await waitFor(async () => (await shown(page, 'A1')) === 'Cluster');

    stage = 'D: a selected range';
    await cell(page, 'B2').click();
    await page.keyboard.down('Shift'); await cell(page, 'C4').click(); await page.keyboard.up('Shift');
    await cell(page, 'B3').click({ button: 'right' }); await sleep(250);
    const rangeMenu = await menuTexts(page, 'sheet-cell-menu');
    await page.locator('[data-testid="sheet-cell-menu-sort-asc"]').click();
    await waitFor(async () => (await shown(page, 'B2')) === '3');
    say('a cell\'s menu over a selection of several rows: "Sort range by column B" - only the selected cells are sorted (column A and the rows below stay)', rangeMenu.includes('Sort range by column B, A to Z') && rangeMenu.includes('Sort range by column B, Z to A') && JSON.stringify(await column(page, 'B', 2, 6)) === JSON.stringify(['3', '4', '12', '8', '20']) && JSON.stringify(await column(page, 'C', 2, 4)) === JSON.stringify(['Team B', 'Team B', 'Team A']) && JSON.stringify(await column(page, 'A', 2, 4)) === JSON.stringify(['delta', 'alpha', 'gamma']), JSON.stringify([rangeMenu, await column(page, 'B', 2, 6)]));
    await page.keyboard.press(`${MOD}+z`); await sleep(300);
    await cell(page, 'A2').click();
    await cell(page, 'A2').click({ button: 'right' }); await sleep(250);
    say('...a single cell\'s menu has no "Sort range"', !(await menuTexts(page, 'sheet-cell-menu')).some((t) => /^Sort range/.test(t)));
    await page.keyboard.press('Escape');
    await page.keyboard.press('Shift+F10'); await sleep(250);
    say('Shift+F10 on the grid opens the active cell\'s menu', await page.locator('[data-testid="sheet-cell-menu"]').count() === 1);
    await page.keyboard.press('Escape');
    say(`no page errors (${stage})`, errors.length === 0, errors.join(' | '));
  } finally { await context.close(); }

  // ---- a sheet saved with the first version's filter ----
  stage = 'C: the old filter';
  const old = await openApp(scheme, { open: 'Old filter' });
  try {
    const numbers = (await rowNumbers(old.page)).slice(0, 5);
    const buttons = await old.page.locator('[data-testid="sheet-filter-button"]').count();
    say('a sheet saved with the first version\'s filter ("Team contains team b") opens with the same rows shown, as a filter with dropdowns', JSON.stringify(numbers) === JSON.stringify([1, 2, 4, 7, 8]) && buttons === 4 && await old.page.locator('[data-testid="sheet-filter-button"][data-col="2"]').getAttribute('data-active') === 'true' && await old.page.locator('[data-testid="sheet-unreadable"]').count() === 0, JSON.stringify([numbers, buttons]));
    say('...and no page errors', old.errors.length === 0, old.errors.join(' | '));
  } finally { await old.context.close(); }
}

async function phone() {
  const say = (name, ok, detail) => check(`[phone] ${name}`, ok, detail);
  const device = { ...pw.devices['iPhone 14 Pro'], defaultBrowserType: 'chromium' };
  const { context, page, errors } = await openApp('light', { device });
  const more = async (id) => { await page.locator('[data-testid="sheet-more"]').tap(); await page.waitForSelector('[data-testid="sheet-more-menu"]'); const item = page.locator(`[data-testid="sheet-more-menu"] [data-menu-item="${id}"]`); await item.scrollIntoViewIfNeeded(); await item.tap(); await sleep(300); };
  try {
    stage = 'E: line break';
    await cell(page, 'D2').tap(); await sleep(150);
    await page.locator('[data-testid="sheet-edit-cell"]').tap();
    const field = page.locator('[data-testid="sheet-cell-editor"]');
    await field.waitFor();
    await page.keyboard.type('ab');
    await field.evaluate((el) => el.setSelectionRange(1, 1));
    await page.locator('[data-testid="sheet-more"]').tap();
    await page.waitForSelector('[data-testid="sheet-more-menu"]');
    const editingItems = await page.evaluate(() => Array.from(document.querySelectorAll('[data-testid="sheet-more-menu"] [role="menuitem"]')).map((el) => el.dataset.menuItem));
    const stillEditing = await field.count();
    await page.locator('[data-testid="sheet-more-menu"] [data-menu-item="line-break"]').tap(); await sleep(300);
    const after = await field.evaluate((el) => ({ value: el.value, focused: document.activeElement === el, caret: el.selectionStart, font: parseFloat(getComputedStyle(el).fontSize) }));
    say('while a cell is edited More is the edit\'s: "Insert line break" and "Done" - the edit stays open under it', JSON.stringify(editingItems) === JSON.stringify(['line-break', 'finish-edit']) && stillEditing === 1, JSON.stringify(editingItems));
    say('"Insert line break" puts the break at the caret and the typing goes on in the field (16 px: no zoom)', after.value === 'a\nb' && after.focused && after.caret === 2 && after.font >= 16, JSON.stringify(after));
    await more('finish-edit');
    let plan = await waitFor(async () => { const t = await tabOf(page, 'Rota'); return t && t.cells.D2 ? t : null; });
    const d2 = await cellRect(page, 'D2'); const d3 = await cellRect(page, 'D3');
    say('"Done" finishes the edit: the cell holds the two lines and its row is higher than the next', !!plan && plan.cells.D2.v === 'a\nb' && d2.height > d3.height + 10 && d3.top === d2.bottom, JSON.stringify([plan && plan.cells.D2, d2, d3]));
    const bar = page.locator('[data-testid="sheet-formula-bar"]').first();
    const barInfo = await bar.evaluate((el) => ({ tag: el.tagName, font: parseFloat(getComputedStyle(el).fontSize) }));
    say('the formula bar is the multi-line field at 16 px too', barInfo.tag === 'TEXTAREA' && barInfo.font >= 16, JSON.stringify(barInfo));

    stage = 'E: More';
    await cell(page, 'A2').tap(); await sleep(150);
    await page.locator('[data-testid="sheet-more"]').tap();
    await page.waitForSelector('[data-testid="sheet-more-menu"]');
    const items = await page.evaluate(() => Array.from(document.querySelectorAll('[data-testid="sheet-more-menu"] [role="menuitem"], [data-testid="sheet-more-menu"] [role="menuitemradio"]')).map((el) => el.dataset.menuItem));
    say('More has Wrap text, Export CSV (this tab), Create filter and the sorts - and no Export XLSX (that is the sheet\'s menu in the list)', ['wrap', 'export-csv', 'filter', 'sort-asc', 'sort-desc'].every((id) => items.includes(id)) && !items.includes('export-xlsx'), JSON.stringify(items));
    await page.keyboard.press('Escape'); await sleep(200);
    await cell(page, 'D2').tap(); await sleep(150);
    await more('wrap');
    plan = await waitFor(async () => { const t = await tabOf(page, 'Rota'); return t && t.cells.D2 && t.cells.D2.w === 1 ? t : null; });
    say('More > Wrap text wraps the cell', !!plan);

    stage = 'E: long presses';
    await hold(page, page.locator('[data-testid="sheet-tab"][data-tab-name="Second"]'));
    const tabMenu = await menuTexts(page, 'sheet-tab-menu');
    const from = await downloadCount(page);
    if (tabMenu.length) await page.locator('[data-testid="sheet-tab-export-csv"]').tap();
    const got = (await waitFor(async () => { const d = await downloads(page, from); return d.length ? d : null; }, 4000) || [])[0];
    say('a finger held on a tab opens its menu; Export CSV gives that tab', tabMenu.includes('Export CSV') && !!got && got.name === 'Rota-Second.csv', JSON.stringify([tabMenu, got && got.name]));
    // (the titles stay because their row is frozen - a finger held on its number; there is no guess of a header row any more)
    await hold(page, page.locator('[data-testid="sheet-editor"]:visible [data-testid="sheet-row-header"][data-index="0"]').first());
    const freezeMenu = await menuTexts(page, 'sheet-row-menu');
    if (freezeMenu.length) await page.locator('[data-testid="sheet-row-menu-freeze"]').tap();
    await waitFor(async () => { const t = await tabOf(page, 'Rota'); return t && t.frozen ? t : null; });
    say('a finger held on a row number: its menu has "Freeze row 1", which freezes it', freezeMenu.includes('Freeze row 1') && JSON.stringify(((await tabOf(page, 'Rota')) || {}).frozen) === JSON.stringify({ row: 0 }), JSON.stringify(freezeMenu));
    await hold(page, colHead(page, 1));
    const colMenu = await menuTexts(page, 'sheet-column-menu');
    if (colMenu.length) await page.locator('[data-testid="sheet-column-menu-sort-asc"]').tap();
    await waitFor(async () => (await shown(page, 'A2')) === 'gamma');
    say('a finger held on a column letter: Sort A to Z / Z to A - the column is sorted under its frozen row', colMenu.includes('Sort A to Z') && await shown(page, 'A2') === 'gamma' && await shown(page, 'A1') === 'Cluster' && await shown(page, 'B7') === '47', JSON.stringify([colMenu, await shown(page, 'A2')]));
    await hold(page, rowHead(page, 1));
    const rowMenu = await menuTexts(page, 'sheet-row-menu');
    if (rowMenu.length) await page.locator('[data-testid="sheet-row-menu-filter"]').tap();
    plan = await waitFor(async () => { const t = await tabOf(page, 'Rota'); return t && t.filter ? t : null; });
    say('a finger held on a row number: "Create filter"', rowMenu.some((t) => /^Create filter/.test(t)) && !!plan, JSON.stringify(rowMenu));

    stage = 'E: the filter sheet';
    const button = page.locator('[data-testid="sheet-filter-button"][data-col="2"]');
    const size = await button.boundingBox();
    await button.tap();
    const dialog = page.locator('[data-testid="sheet-filter-popover"]');
    await dialog.waitFor();
    const sheetBox = await dialog.evaluate((el) => { const b = el.getBoundingClientRect(); const nav = document.querySelector('.sc-mobile-nav').getBoundingClientRect(); return { left: Math.round(b.left), width: Math.round(b.width), window: window.innerWidth, aboveNav: b.bottom <= nav.top + 1, sheet: el.classList.contains('sc-mobile-sheet'), scrim: !!document.querySelector('[data-testid="sheet-filter-backdrop"]'), pageWidth: document.documentElement.scrollWidth }; });
    say('the dropdown buttons are a finger wide, and the filter opens as a sheet at the bottom over the scrim, as wide as the window', size.width >= 32 && size.height >= 32 && sheetBox.sheet && sheetBox.scrim && sheetBox.left === 0 && sheetBox.width === sheetBox.window && sheetBox.aboveNav && sheetBox.pageWidth <= sheetBox.window, JSON.stringify([size, sheetBox]));
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'v3-phone-filter-sheet.png') });
    await page.locator('[data-testid="sheet-filter-value"][data-value="Team A"] input').uncheck();
    await page.locator('[data-testid="sheet-filter-ok"]').tap();
    await waitFor(async () => { const t = await tabOf(page, 'Rota'); return t && t.filter && t.filter.by; });
    const numbers = (await rowNumbers(page)).slice(0, 5);
    say('...unticking a value hides its rows here too (the row numbers jump)', numbers.length === 5 && numbers[0] === 1 && numbers.join() !== '1,2,3,4,5', JSON.stringify(numbers));
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'v3-phone-filtered.png') });
    await cell(page, 'A1').tap(); await sleep(150);
    await more('filter');
    plan = await waitFor(async () => { const t = await tabOf(page, 'Rota'); return t && !t.filter ? t : null; });
    say('More > Remove filter takes it off (More > Create filter makes one: the path without a long press)', !!plan);
    await more('filter');
    plan = await waitFor(async () => { const t = await tabOf(page, 'Rota'); return t && t.filter ? t : null; });
    say('...More > Create filter: the active cell\'s row is the header', !!plan && plan.filter.row === 0, plan ? JSON.stringify(plan.filter) : '');
    say(`no page errors on the phone (${stage})`, errors.length === 0, errors.join(' | '));
  } finally { await context.close(); }
}

try {
  await desktop('light');
  await desktop('dark');
  await phone();
} catch (e) {
  check(`the test ran to its end (stage: ${stage})`, false, e && e.stack ? e.stack : String(e));
} finally {
  await stop();
}
console.log(`\n${failed === 0 ? 'ALL PASSED' : `${failed} FAILED`}`);
process.exit(failed ? 1 : 0);
