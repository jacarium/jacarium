/**
 * Sheets in the RUNNING app (the Vite dev server, Chromium): pointing - a click on a cell while a formula is
 * typed puts the cell's address into it, on the formula's own tab and on another.
 *
 * Nothing of the page reaches the machine: the clipboard is an object of the page, every /api call is answered
 * here; the data is invented.
 *
 *  A. On the same tab, typing in the cell: after "=" a click on a cell writes its address (the focus stays in the
 *     field, the edited cell stays selected, the cell is outlined); another click before anything is typed
 *     replaces it; after an operator the next click adds one; Enter puts the formula into the cell.
 *  B. A drag writes a range; after the ":" of a range a click writes its other end; a click on a column letter
 *     writes the whole column.
 *  C. Where no reference can go (after a reference, in a text) a click ends the edit, as before.
 *  D. Typing in the formula bar: the same.
 *  E. Another tab: while pointing, a click on a tab shows it and keeps the edit - in the formula bar, with a line
 *     saying which cell is edited; clicks there write the tab's name with the cell (quoted when it needs it), in
 *     their own colour, outlined while their tab shows; Enter puts the formula into its own cell and shows that
 *     cell's tab again, with the right result; one undo. A click back on the first tab keeps the edit. Escape
 *     leaves everything as it was.
 *  F. What is as it was: a click on a tab when nothing is edited, and when a text is edited; a tab's menu; the
 *     list of functions while pointing; a line break with Alt+Enter.
 *  G. A phone: a tap on a cell while a formula is typed writes its address.
 *
 * Port SHEETS_POINTING_TEST_PORT (5395).
 * Run: node tests/sheets-pointing-live.test.mjs
 */
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { reapOnExit } from './helpers/reap.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const req = createRequire(path.join(REPO, 'package.json'));
const PORT = Number(process.env.SHEETS_POINTING_TEST_PORT || 5395);
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail !== '' ? ' | ' + String(detail).slice(0, 900) : ''}`); if (!ok) failed++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
if (process.env.SKIP_BROWSER_TESTS) { console.log('SKIP: SKIP_BROWSER_TESTS is set'); process.exit(0); }
let pw;
try { pw = req('playwright-core'); } catch { console.log('SKIP: playwright-core is not installed'); process.exit(0); }
const portFree = (port) => new Promise((resolve) => { const s = createServer(); s.once('error', () => resolve(false)); s.listen(port, '127.0.0.1', () => s.close(() => resolve(true))); });
if (!(await portFree(PORT))) { console.log(`SKIP: port ${PORT} is busy (SHEETS_POINTING_TEST_PORT)`); process.exit(0); }
let browser;
try { browser = await pw.chromium.launch(); } catch (e) { console.log(`SKIP: Chromium could not start (${String(e.message).split('\n')[0]})`); process.exit(0); }
const vite = reapOnExit(spawn(process.execPath, [path.join(REPO, 'node_modules', 'vite', 'bin', 'vite.js'), '--port', String(PORT), '--strictPort'], { cwd: REPO, stdio: 'ignore' }));
const URL_ = `http://localhost:${PORT}/`;
let ready = false;
for (let i = 0; i < 240 && !ready; i++) { try { ready = (await fetch(URL_)).ok; } catch { await sleep(250); } }
const stop = async () => { try { await browser.close(); } catch { /* gone */ } try { vite.kill('SIGTERM'); } catch { /* gone */ } };
if (!ready) { console.log('SKIP: the Vite dev server did not come up'); await stop(); process.exit(0); }

const model = await import(path.join(REPO, 'src/utils/sheets/model.js'));
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';

function installStandIns() {
  const fake = { writeText: async () => {}, readText: async () => '', write: async () => {}, read: async () => [] };
  try { Object.defineProperty(Navigator.prototype, 'clipboard', { configurable: true, get: () => fake }); } catch { /* defined below */ }
  try { Object.defineProperty(navigator, 'clipboard', { configurable: true, get: () => fake }); } catch { /* the prototype's is used */ }
}

// --- the sheets of the test (invented) ----------------------------------------------------------------------------
const cellsOf = (rows) => { const cells = {}; rows.forEach((row, r) => row.forEach((v, c) => { if (v !== null && v !== '') cells[model.cellKey(r, c)] = typeof v === 'object' ? v : { v }; })); return cells; };
const BOOK = model.serializeSheet(model.validateSheet({ format: 'jacarium-sheet', version: 1, active: 0, tabs: [
  { id: 't1', name: 'Data', rows: 100, cols: 26, cells: cellsOf([['a', 'b', 'c'], [1, 2, 3], [4, 5, 6], [7, 8, 9]]) },
  { id: 't2', name: 'Q1 Sales', rows: 100, cols: 26, cells: cellsOf([['', 'Sales'], ['', ''], ['', 10], ['', 20], ['', 30]]) },
  { id: 't3', name: 'Summary', rows: 100, cols: 26, cells: {} },
] }));
async function openApp({ device = null } = {}) {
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
  await page.evaluate(async ({ book }) => {
    const { db } = await import('/src/db/database.js');
    await db.documents.clear();
    const now = () => new Date();
    const id = await db.documents.add({ title: 'Book', kind: 'sheet', content: book, category: 'General', stableId: 'sid-pointing', createdAt: now(), updatedAt: now() });
    localStorage.setItem('documentOpenTabs', JSON.stringify([{ id, title: 'Book', category: 'General' }]));
    localStorage.setItem('currentDocumentId', JSON.stringify(id));
  }, { book: BOOK });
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
const shown = async (page, ref) => (await cell(page, ref).count() ? (await cell(page, ref).textContent()) : null);
const record = (page) => page.evaluate(async () => { const { db } = await import('/src/db/database.js'); const d = (await db.documents.toArray()).find((x) => x.title === 'Book'); return d ? d.content : null; });
const sheetOf = async (page) => { const text = await record(page); return text ? model.readSheet(text).sheet : null; };
const waitFor = async (fn, ms = 8000) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) return v; await sleep(120); } };
/** The saved cell of a tab once it is `v` (or whatever it is after the wait). */
const savedCell = async (page, tab, ref, v) => { await waitFor(async () => { const s = await sheetOf(page); const c = s && s.tabs[tab].cells[ref]; return (c ? c.v : undefined) === v; }, 5000); const s = await sheetOf(page); const c = s.tabs[tab].cells[ref]; return c ? c.v : undefined; };
const nameBox = async (page) => (await page.locator(`${ED} [data-testid="sheet-name-box"]`).first().textContent()).trim();
const bar = (page) => page.locator(`${ED} [data-testid="sheet-formula-bar"]`).first();
const barValue = (page) => bar(page).inputValue();
const tabButton = (page, name) => page.locator(`${ED} [data-testid="sheet-tab"][data-tab-name="${name}"]`).first();
const tabShown = (page) => page.locator(`${ED} [data-testid="sheet-tab"][aria-selected="true"]`).first().getAttribute('data-tab-name');
const colHead = (page, letter) => page.locator(`${ED} [data-testid="sheet-col-header"][data-index="${model.colIndex(letter)}"]`).first();
/** What has the focus: 'cell' (the field in the cell), 'bar' (the formula bar), 'grid', or the element's test id. */
const focused = (page) => page.evaluate(() => { const el = document.activeElement; const id = el && el.getAttribute('data-testid'); return id === 'sheet-cell-editor' ? 'cell' : id === 'sheet-formula-bar' ? 'bar' : id === 'sheet-grid' ? 'grid' : id || (el ? el.tagName : null); });
const marks = (page) => page.evaluate(() => Array.from(document.querySelectorAll('[data-testid="sheet-editor"] [data-testid="sheet-ref-mark"]')).filter((el) => el.offsetParent !== null).map((el) => `${el.dataset.range}${el.dataset.cross ? ' cross' : ''}`).join(', '));
const kinds = (page) => page.evaluate(() => Array.from(document.querySelectorAll('[data-testid="sheet-editor"] [data-testid="sheet-formula-colours"] span')).filter((el) => el.dataset.kind !== 'plain').map((el) => `${el.dataset.kind}:${el.textContent}`).join(' '));
const center = async (locator) => { const b = await locator.boundingBox(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; };
const drag = async (page, from, to) => { const a = await center(cell(page, from)); const b = await center(cell(page, to)); await page.mouse.move(a.x, a.y); await page.mouse.down(); await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 4 }); await page.mouse.move(b.x, b.y, { steps: 4 }); await page.mouse.up(); await sleep(200); };
/** A cell selected and an edit begun by typing into it. */
const typeIn = async (page, ref, text) => { await cell(page, ref).click(); await sleep(120); await page.keyboard.type(text); await sleep(150); };
const hint = async (page) => { const el = page.locator(`${ED} [data-testid="sheet-editing-hint"]`); return await el.count() ? (await el.first().textContent()).trim() : null; };

let stage = 'start';
async function desktop() {
  const say = check;
  const { context, page, errors } = await openApp();
  try {
    // ===========================================================================================================
    // A. the same tab, typing in the cell
    // ===========================================================================================================
    stage = 'A: a click';
    await typeIn(page, 'E2', '=');
    await cell(page, 'B2').click(); await sleep(200);
    say('"=" typed into E2 and a click on B2: the formula is =B2 - the focus is still in the cell\'s field, E2 is still the selected cell', await barValue(page) === '=B2' && await focused(page) === 'cell' && await nameBox(page) === 'E2' && await page.locator(`${ED} [data-testid="sheet-cell-editor"]`).first().inputValue() === '=B2', J([await barValue(page), await focused(page), await nameBox(page)]));
    say('...the cell it names is outlined in the grid, and the reference has the references\' colour in the formula bar', await marks(page) === 'B2:B2' && await kinds(page) === 'ref:B2', J([await marks(page), await kinds(page)]));
    await cell(page, 'C3').click(); await sleep(200);
    say('another click before anything is typed REPLACES the reference: =C3', await barValue(page) === '=C3' && await marks(page) === 'C3:C3', await barValue(page));
    await page.keyboard.type('+');
    await cell(page, 'A2').click(); await sleep(200);
    say('after "+" the next click adds one: =C3+A2 - the caret after it', await barValue(page) === '=C3+A2' && await page.evaluate(() => document.activeElement.selectionStart) === 6, await barValue(page));
    await page.keyboard.press('Enter');
    say('Enter puts the formula into E2: =C3+A2, shown as 7', await savedCell(page, 0, 'E2', '=C3+A2') === '=C3+A2' && await shown(page, 'E2') === '7' && await focused(page) === 'grid' && await marks(page) === '', J([await shown(page, 'E2'), await focused(page)]));

    // ===========================================================================================================
    // B. a drag, the ":" of a range, a column letter
    // ===========================================================================================================
    stage = 'B: ranges';
    await typeIn(page, 'E3', '=SUM(');
    await drag(page, 'B2', 'C3');
    say('"=SUM(" and a drag from B2 to C3: =SUM(B2:C3, the range outlined', await barValue(page) === '=SUM(B2:C3' && await marks(page) === 'B2:C3' && await focused(page) === 'cell', J([await barValue(page), await marks(page)]));
    await drag(page, 'A2', 'A4');
    say('...another drag replaces it: =SUM(A2:A4', await barValue(page) === '=SUM(A2:A4', await barValue(page));
    await page.keyboard.type(')'); await page.keyboard.press('Enter');
    say('")" and Enter: E3 is =SUM(A2:A4), 12', await savedCell(page, 0, 'E3', '=SUM(A2:A4)') === '=SUM(A2:A4)' && await shown(page, 'E3') === '12', await shown(page, 'E3'));
    await typeIn(page, 'E4', '=SUM(A2:');
    await cell(page, 'C2').click(); await sleep(200);
    say('after the ":" of a range a click writes its other end: =SUM(A2:C2', await barValue(page) === '=SUM(A2:C2' && await marks(page) === 'A2:C2', J([await barValue(page), await marks(page)]));
    await page.keyboard.press('Escape'); await sleep(200);
    say('Escape: E4 stays empty, the edit is over', (await sheetOf(page)).tabs[0].cells.E4 === undefined && await barValue(page) === '' && await focused(page) === 'grid', await barValue(page));
    await typeIn(page, 'E4', '=SUM(');
    await colHead(page, 'B').click(); await sleep(200);
    say('a click on a column letter writes the whole column: =SUM(B:B - and E4 is still the cell that is edited', await barValue(page) === '=SUM(B:B' && await nameBox(page) === 'E4' && await focused(page) === 'cell', J([await barValue(page), await nameBox(page)]));
    await page.keyboard.type(')'); await page.keyboard.press('Enter');
    say('...=SUM(B:B) is 15', await savedCell(page, 0, 'E4', '=SUM(B:B)') === '=SUM(B:B)' && await shown(page, 'E4') === '15', await shown(page, 'E4'));

    // ===========================================================================================================
    // C. where no reference can go
    // ===========================================================================================================
    stage = 'C: elsewhere';
    await typeIn(page, 'E6', '=A2');
    await cell(page, 'B3').click(); await sleep(250);
    say('after a reference (=A2) a click on a cell ends the edit, as before: E6 is =A2 and B3 is selected', await savedCell(page, 0, 'E6', '=A2') === '=A2' && await nameBox(page) === 'B3' && await focused(page) === 'grid', J([await nameBox(page), await focused(page)]));
    await typeIn(page, 'E7', '="a,');
    await cell(page, 'B3').click(); await sleep(250);
    say('inside a text in quotes (="a,) too: nothing is written into it (the end of the edit closes the text: ="a,")', await savedCell(page, 0, 'E7', '="a,"') === '="a,"' && await nameBox(page) === 'B3', J([await nameBox(page), await savedCell(page, 0, 'E7', '="a,"')]));
    await typeIn(page, 'E8', 'plain,');
    await cell(page, 'B3').click(); await sleep(250);
    say('and a text that is no formula: the click ends the edit', await savedCell(page, 0, 'E8', 'plain,') === 'plain,' && await nameBox(page) === 'B3');

    // ===========================================================================================================
    // D. the formula bar
    // ===========================================================================================================
    stage = 'D: the formula bar';
    await cell(page, 'F2').click(); await sleep(120);
    await bar(page).click(); await sleep(150);
    await page.keyboard.type('=');
    await cell(page, 'B3').click(); await sleep(200);
    say('typed in the formula bar: "=" and a click on B3 is =B3, the focus still in the bar, F2 the edited cell', await barValue(page) === '=B3' && await focused(page) === 'bar' && await nameBox(page) === 'F2', J([await barValue(page), await focused(page), await nameBox(page)]));
    await page.keyboard.type('*');
    await drag(page, 'C2', 'C3');
    await page.keyboard.press('Backspace'); await page.keyboard.press('Backspace'); await page.keyboard.press('Backspace');
    await page.keyboard.press('Enter');
    say('...a drag after "*" writes C2:C3; the keys edit it as any text (three back: =B3*C2); Enter: 15', await savedCell(page, 0, 'F2', '=B3*C2') === '=B3*C2' && await shown(page, 'F2') === '15', J(await savedCell(page, 0, 'F2', '=B3*C2')));

    // ===========================================================================================================
    // E. another tab
    // ===========================================================================================================
    stage = 'E: another tab';
    await tabButton(page, 'Summary').click(); await sleep(300);
    await typeIn(page, 'A1', '=SUM(');
    await tabButton(page, 'Q1 Sales').click(); await sleep(350);
    say('"=SUM(" in Summary!A1 and a click on the tab Q1 Sales: that tab shows, the edit is kept - in the formula bar, which has the focus', await tabShown(page) === 'Q1 Sales' && await barValue(page) === '=SUM(' && await focused(page) === 'bar' && await shown(page, 'B3') === '10', J([await tabShown(page), await barValue(page), await focused(page)]));
    say('...a line says which cell is edited ("Editing Summary!A1"), and its tab is marked', await hint(page) === 'Editing Summary!A1' && await tabButton(page, 'Summary').getAttribute('data-editing') === 'true', J(await hint(page)));
    await drag(page, 'B3', 'B5');
    say('a drag over B3:B5 there writes the tab\'s name with the range, in quotes as the name has a space: =SUM(\'Q1 Sales\'!B3:B5', await barValue(page) === "=SUM('Q1 Sales'!B3:B5" && await focused(page) === 'bar', await barValue(page));
    say('...a reference to another tab has its own colour in the formula bar, and its cells are outlined while their tab shows', await kinds(page) === "fn:SUM xref:'Q1 Sales'!B3:B5" && await marks(page) === 'B3:B5 cross', J([await kinds(page), await marks(page)]));
    const colours = await page.evaluate(() => { const spans = Array.from(document.querySelectorAll('[data-testid="sheet-formula-colours"] span')); const of = (kind) => { const el = spans.find((x) => x.dataset.kind === kind); return el ? getComputedStyle(el).color : null; }; const probe = document.createElement('span'); probe.dataset.kind = 'ref'; spans[0].parentElement.appendChild(probe); const ref = getComputedStyle(probe).color; probe.remove(); return { xref: of('xref'), ref }; });
    say('...(not the colour of a reference to the formula\'s own tab)', !!colours.xref && colours.xref !== colours.ref, J(colours));
    await page.keyboard.type(')'); await page.keyboard.press('Enter');
    say('")" and Enter: the formula is in Summary!A1, whose tab shows again - =SUM(\'Q1 Sales\'!B3:B5), 60', await savedCell(page, 2, 'A1', "=SUM('Q1 Sales'!B3:B5)") === "=SUM('Q1 Sales'!B3:B5)" && await tabShown(page) === 'Summary' && await shown(page, 'A1') === '60' && await hint(page) === null && await focused(page) === 'grid', J([await tabShown(page), await shown(page, 'A1'), await focused(page)]));
    say('...nothing was written into the other tab, and A2 is the selected cell as after any Enter', (await sheetOf(page)).tabs[1].cells.A1 === undefined && J(Object.keys((await sheetOf(page)).tabs[1].cells)) === J(['B1', 'B3', 'B4', 'B5']) && await nameBox(page) === 'A2', await nameBox(page));
    await page.keyboard.press(`${MOD}+z`); await sleep(300);
    say('one undo: Summary!A1 is empty again, and Summary is still the tab in view', await savedCell(page, 2, 'A1', undefined) === undefined && await tabShown(page) === 'Summary');

    await typeIn(page, 'A3', '=');
    await tabButton(page, 'Data').click(); await sleep(350);
    await cell(page, 'B2').click(); await sleep(200);
    const first = await barValue(page);
    await cell(page, 'B3').click(); await sleep(200);
    say('a tab whose name needs no quotes: =Data!B2; another click there replaces it: =Data!B3', first === '=Data!B2' && await barValue(page) === '=Data!B3' && await marks(page) === 'B3:B3 cross', J([first, await barValue(page)]));
    await tabButton(page, 'Summary').click(); await sleep(350);
    say('a click back on the edited cell\'s own tab keeps the edit there: the formula as it was, the line gone, the other tab\'s cells not outlined here', await tabShown(page) === 'Summary' && await barValue(page) === '=Data!B3' && await focused(page) === 'bar' && await hint(page) === null && await marks(page) === '' && await nameBox(page) === 'A3', J([await tabShown(page), await barValue(page), await focused(page), await marks(page)]));
    await page.keyboard.type('+1'); await page.keyboard.press('Enter');
    say('...typed on, and Enter: Summary!A3 is =Data!B3+1, 6', await savedCell(page, 2, 'A3', '=Data!B3+1') === '=Data!B3+1' && await shown(page, 'A3') === '6', await shown(page, 'A3'));

    const before = await record(page);
    await typeIn(page, 'A5', '=');
    await tabButton(page, 'Data').click(); await sleep(350);
    await cell(page, 'C4').click(); await sleep(200);
    const pointedAt = await barValue(page);
    await page.keyboard.press('Escape'); await sleep(350);
    say('Escape while the other tab shows: nothing is written, the edited cell\'s tab shows again with its cell selected, the edit is over', pointedAt === '=Data!C4' && await record(page) === before && await tabShown(page) === 'Summary' && await nameBox(page) === 'A5' && await barValue(page) === '' && await focused(page) === 'grid' && await hint(page) === null, J([pointedAt, await tabShown(page), await nameBox(page), await focused(page)]));
    await typeIn(page, 'A5', '=');
    await tabButton(page, 'Data').click(); await sleep(350);
    await cell(page, 'A2').click(); await sleep(200);
    await page.keyboard.type('*2');
    await cell(page, 'C4').click(); await sleep(350);
    say('on the other tab, a click where no reference can go (after =Data!A2*2) ends the edit: the formula is in Summary!A5 and its tab shows', await savedCell(page, 2, 'A5', '=Data!A2*2') === '=Data!A2*2' && await tabShown(page) === 'Summary' && await shown(page, 'A5') === '2' && (await sheetOf(page)).tabs[0].cells.C4.v === 9, J([await tabShown(page), await shown(page, 'A5')]));

    // ===========================================================================================================
    // F. what is as it was
    // ===========================================================================================================
    stage = 'F: as it was';
    await cell(page, 'C8').click(); await sleep(150);
    await tabButton(page, 'Data').click(); await sleep(300);
    say('nothing edited: a click on a tab shows it', await tabShown(page) === 'Data' && await hint(page) === null && await focused(page) !== 'bar');
    await typeIn(page, 'G2', 'note');
    await tabButton(page, 'Summary').click(); await sleep(350);
    say('a text edited (no formula): a click on a tab ends the edit and shows the tab, as before', await savedCell(page, 0, 'G2', 'note') === 'note' && await tabShown(page) === 'Summary' && await hint(page) === null && await barValue(page) === '');
    await tabButton(page, 'Data').click(); await sleep(300);
    await typeIn(page, 'G3', '=A2+B2');
    await tabButton(page, 'Summary').click(); await sleep(350);
    say('a formula with nowhere for a reference to go (=A2+B2): the click on a tab ends the edit too', await savedCell(page, 0, 'G3', '=A2+B2') === '=A2+B2' && await tabShown(page) === 'Summary' && await hint(page) === null);
    await tabButton(page, 'Data').click({ button: 'right' }); await sleep(300);
    const tabMenu = await page.evaluate(() => Array.from(document.querySelectorAll('[data-testid="sheet-tab-menu"] [role="menuitem"]')).map((el) => el.textContent.trim()));
    await page.keyboard.press('Escape'); await sleep(200);
    say('a right click on a tab opens its menu: Rename, Export CSV, Delete Tab', J(tabMenu) === J(['Rename', 'Export CSV', 'Delete Tab']), J(tabMenu));
    await tabButton(page, 'Data').click(); await sleep(300);
    await typeIn(page, 'G4', '=');
    await page.locator(`${ED} [data-testid="sheet-fx"]`).first().click(); await sleep(300);
    const picker = page.locator('[data-testid="sheet-function-picker"]');
    const pickerOpen = await picker.count();
    await picker.getByRole('option', { name: /^SUM\b/ }).first().click().catch(async () => { await page.keyboard.type('SUM'); await page.keyboard.press('Enter'); });
    await sleep(300);
    const afterPick = await barValue(page);
    await drag(page, 'A2', 'B2');
    say('the list of functions while a formula is typed: SUM( goes in at the caret, and the next drag is its range - =SUM(A2:B2', pickerOpen === 1 && afterPick === '=SUM(' && await barValue(page) === '=SUM(A2:B2', J([pickerOpen, afterPick, await barValue(page)]));
    await page.keyboard.type(')'); await page.keyboard.press('Enter');
    await savedCell(page, 0, 'G4', '=SUM(A2:B2)');
    await typeIn(page, 'G5', 'one');
    await page.keyboard.press('Alt+Enter'); await page.keyboard.type('two'); await page.keyboard.press('Enter');
    say('Alt+Enter is a line break in the cell, as before', await savedCell(page, 0, 'G5', 'one\ntwo') === 'one\ntwo' && await shown(page, 'G4') === '3', J(await savedCell(page, 0, 'G5', 'one\ntwo')));
    say('no page errors', errors.length === 0, errors.join(' | '));
  } finally { await context.close(); }
}

async function phone() {
  const device = { ...pw.devices['iPhone 14 Pro'], defaultBrowserType: 'chromium' };
  const { context, page, errors } = await openApp({ device });
  try {
    stage = 'phone';
    await cell(page, 'C6').tap(); await sleep(200);
    await page.locator('[data-testid="sheet-edit-cell"]').tap(); await sleep(300);
    await page.keyboard.type('=');
    await cell(page, 'B2').tap(); await sleep(300);
    const one = await barValue(page);
    await page.keyboard.type('+');
    await cell(page, 'C3').tap(); await sleep(300);
    const two = await barValue(page);
    await page.keyboard.press('Enter');
    check('[phone] a tap on a cell while a formula is typed writes its address: =B2, then =B2+C3; Enter: 8', one === '=B2' && two === '=B2+C3' && await savedCell(page, 0, 'C6', '=B2+C3') === '=B2+C3' && await shown(page, 'C6') === '8', J([one, two]));
    check('[phone] no page errors', errors.length === 0, errors.join(' | '));
  } finally { await context.close(); }
}

try {
  await desktop();
  await phone();
} catch (e) {
  check(`the test ran to its end (stage: ${stage})`, false, e && e.stack ? e.stack : String(e));
} finally {
  await stop();
}
console.log(`\n${failed === 0 ? 'ALL PASSED' : `${failed} FAILED`}`);
process.exit(failed ? 1 : 0);
