/**
 * Sheets in the RUNNING app (the Vite dev server, Chromium): what a formula is told while it is typed - the list
 * of the functions whose name is being typed and the hint of the function the caret is in
 * (src/components/features/sheets/SheetFormulaAssist.jsx).
 *
 * Nothing of the page reaches the machine: the clipboard is an object of the page, every /api call is answered
 * here; the data is invented.
 *
 *  A. The list, typing in the cell: =SU shows SUM and SUMIF, the first highlighted with its description; the field
 *     is its combobox; Down and Tab put SUMIF( in with the caret inside, the edit goes on; typing on filters;
 *     Escape closes the list and keeps the edit, the next letter opens it again; Enter with the list open takes
 *     the function and does not finish the cell; Enter without a list finishes it, as before; a click takes a row;
 *     a long text typed without a pause loops nothing.
 *  B. The hint: the signature with the argument of the caret in bold, after each comma the next; nested calls -
 *     the innermost wins, and after its closing bracket the one around it is back; none outside a call and for a
 *     name that is no function; its close button hides it until the next call; Escape leaves the edit at once.
 *  C. With the rest: a click on a cell writes its address while the hint shows - on a cell UNDER the hint too;
 *     Alt+Enter is a line break with the list open; the "fx" list still opens and the list here stands aside; the
 *     colours of the formula bar are as they were.
 *  D. The formula bar: the same list and hint under it; on another tab ("Editing ...") the hint stays.
 *  E. Where it is: under the field, above it at the bottom of the window, inside the window; at a merged cell and
 *     at a cell of the frozen row and column.
 *  F. A sheet that is read-only: nothing.
 *  G. A phone: taps.
 *  I. What is wrong with the formula as it is written (formulaCheck.js): =ROUND(B2:B9, 2) has the range underlined
 *     in the formula bar (a wavy line in the colour of an error) and the reason in the hint; =SUM(A:B) has none;
 *     too many arguments, a name that is no function, a missing argument at the closing bracket; a single cell
 *     where a range is taken is a range of one cell, and fine; nothing is refused - Enter puts the formula in and the cell shows the evaluator's error.
 *  H. The end of the edit closes the brackets a formula left open (formulaComplete.js): =SUM( with A2:B2 pointed
 *     at and Enter is =SUM(A2:B2) and its sum - in the cell, in the formula bar, with Tab, with a click elsewhere,
 *     from another tab; one undo step with the edit; a text left open is closed too; what cannot be read is left.
 *
 * Port SHEETS_ASSIST_TEST_PORT (5464).
 * Run: node tests/sheets-formula-assist-live.test.mjs
 */
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { reapOnExit } from './helpers/reap.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const req = createRequire(path.join(REPO, 'package.json'));
const PORT = Number(process.env.SHEETS_ASSIST_TEST_PORT || 5464);
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail !== '' ? ' | ' + String(detail).slice(0, 900) : ''}`); if (!ok) failed++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
if (process.env.SKIP_BROWSER_TESTS) { console.log('SKIP: SKIP_BROWSER_TESTS is set'); process.exit(0); }
let pw;
try { pw = req('playwright-core'); } catch { console.log('SKIP: playwright-core is not installed'); process.exit(0); }
const portFree = (port) => new Promise((resolve) => { const s = createServer(); s.once('error', () => resolve(false)); s.listen(port, '127.0.0.1', () => s.close(() => resolve(true))); });
if (!(await portFree(PORT))) { console.log(`SKIP: port ${PORT} is busy (SHEETS_ASSIST_TEST_PORT)`); process.exit(0); }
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
  { id: 't3', name: 'Shapes', rows: 100, cols: 26, cells: cellsOf([['head', 'x'], ['side', 5]]), frozen: { row: 0, col: 0 }, merges: [{ r1: 5, c1: 1, r2: 6, c2: 2 }] },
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
    const id = await db.documents.add({ title: 'Book', kind: 'sheet', content: book, category: 'General', stableId: 'sid-assist', createdAt: now(), updatedAt: now() });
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
/** What has the focus: 'cell' (the field in the cell), 'bar' (the formula bar), 'grid', or the element's test id. */
const focused = (page) => page.evaluate(() => { const el = document.activeElement; const id = el && el.getAttribute('data-testid'); return id === 'sheet-cell-editor' ? 'cell' : id === 'sheet-formula-bar' ? 'bar' : id === 'sheet-grid' ? 'grid' : id || (el ? el.tagName : null); });
const marks = (page) => page.evaluate(() => Array.from(document.querySelectorAll('[data-testid="sheet-editor"] [data-testid="sheet-ref-mark"]')).filter((el) => el.offsetParent !== null).map((el) => `${el.dataset.range}${el.dataset.cross ? ' cross' : ''}`).join(', '));
const kinds = (page) => page.evaluate(() => Array.from(document.querySelectorAll('[data-testid="sheet-editor"] [data-testid="sheet-formula-colours"] span')).filter((el) => el.dataset.kind !== 'plain').map((el) => `${el.dataset.kind}:${el.textContent}`).join(' '));
const center = async (locator) => { const b = await locator.boundingBox(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; };
const drag = async (page, from, to) => { const a = await center(cell(page, from)); const b = await center(cell(page, to)); await page.mouse.move(a.x, a.y); await page.mouse.down(); await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 4 }); await page.mouse.move(b.x, b.y, { steps: 4 }); await page.mouse.up(); await sleep(200); };
/** A cell selected and an edit begun by typing into it. */
const typeIn = async (page, ref, text) => { await cell(page, ref).click(); await sleep(120); await page.keyboard.type(text); await sleep(150); };
const hint = async (page) => { const el = page.locator(`${ED} [data-testid="sheet-editing-hint"]`); return await el.count() ? (await el.first().textContent()).trim() : null; };
const EDQ = '[data-testid="sheet-editor"]';   // (for the page's own querySelector: no :visible)
const LIST = '[data-testid="sheet-formula-suggestions"]';
const HINT = '[data-testid="sheet-formula-hint"]';
/** The functions the list offers, the highlighted one in brackets: "[SUM] SUMIF"; null without a list. */
const offered = (page) => page.evaluate((sel) => { const el = document.querySelector(sel); return el ? Array.from(el.querySelectorAll('[role="option"]')).map((o) => (o.getAttribute('aria-selected') === 'true' ? `[${o.dataset.function}]` : o.dataset.function)).join(' ') : null; }, LIST);
/** The hint: "SUMIF(range, *criterion*, [sum_range])" - the bold argument between stars; null without one. */
const hinted = (page) => page.evaluate((sel) => {
  const el = document.querySelector(sel); if (!el) return null;
  const sig = el.querySelector('[data-testid="sheet-formula-hint-signature"]'); if (!sig) return null;
  const bold = sig.querySelector('strong');
  if (!bold) return sig.textContent;
  const range = document.createRange(); range.setStart(sig, 0); range.setEndBefore(bold);
  const before = range.toString(); return `${before}*${bold.textContent}*${sig.textContent.slice(before.length + bold.textContent.length)}`;
}, HINT);
/** The field with the focus: its text with the caret as "|". */
/** The reasons the hint gives, and what the formula bar underlines: "B2:B9"; '' without. */
const reasons = (page) => page.evaluate((sel) => Array.from(document.querySelectorAll(`${sel} [data-testid="sheet-formula-hint-reason"]`)).map((el) => el.textContent).join(' | '), HINT);
const underlined = (page) => page.evaluate(() => Array.from(document.querySelectorAll('[data-testid="sheet-editor"] [data-testid="sheet-formula-colours"]')).filter((el) => el.offsetParent !== null).flatMap((el) => Array.from(el.querySelectorAll('[data-problem]'))).map((el) => el.textContent).join(''));
const typed = (page) => page.evaluate(() => { const el = document.activeElement; return el && el.tagName === 'TEXTAREA' ? `${el.value.slice(0, el.selectionStart)}|${el.value.slice(el.selectionEnd)}` : null; });
const rectOf = (page, sel) => page.evaluate((s) => { const el = Array.from(document.querySelectorAll(s)).find((x) => x.getClientRects().length); if (!el) return null; const r = el.getBoundingClientRect(); return { left: Math.round(r.left), top: Math.round(r.top), right: Math.round(r.right), bottom: Math.round(r.bottom), w: window.innerWidth, h: window.innerHeight, placement: el.dataset.placement || null }; }, sel);
const inside = (r) => !!r && r.left >= 0 && r.top >= 0 && r.right <= r.w && r.bottom <= r.h;
const type = async (page, text) => { await page.keyboard.type(text); await sleep(180); };
const press = async (page, key) => { await page.keyboard.press(key); await sleep(180); };

let stage = 'start';
async function desktop() {
  const say = check;
  const { context, page, errors } = await openApp();
  try {
    // ===========================================================================================================
    // A. the list, typing in the cell
    // ===========================================================================================================
    stage = 'A: the list';
    await typeIn(page, 'E2', '=');
    say('"=" alone: no list and no hint', await offered(page) === null && await hinted(page) === null);
    await type(page, 'SU');
    say('=SU typed into a cell: the list offers SUM and SUMIF, SUM highlighted', await offered(page) === '[SUM] SUMIF', await offered(page));
    const first = await page.evaluate((sel) => { const el = document.querySelector(sel); const on = el.querySelector('[aria-selected="true"]'); return { rows: Array.from(el.querySelectorAll('[role="option"]')).map((o) => o.firstChild.textContent), descriptions: Array.from(el.querySelectorAll('[data-testid="sheet-formula-suggestion-description"]')).map((d) => d.textContent), inOn: !!on.querySelector('[data-testid="sheet-formula-suggestion-description"]'), role: el.getAttribute('role'), animation: getComputedStyle(el).animationName, transition: getComputedStyle(el).transitionDuration }; }, LIST);
    say('...each row with how the function is called, the highlighted one with its line of description; nothing is animated', J(first.rows) === J(['SUM(value1, [value2], …)', 'SUMIF(range, criterion, [sum_range])']) && J(first.descriptions) === J(['Adds the numbers of cells, ranges and values.']) && first.inOn && first.animation === 'none' && /^0s/.test(first.transition), J(first));
    const aria = await page.evaluate((sel) => { const f = document.activeElement; const list = document.querySelector(sel); const on = list.querySelector('[aria-selected="true"]'); return { testid: f.dataset.testid, role: f.getAttribute('role'), expanded: f.getAttribute('aria-expanded'), controls: f.getAttribute('aria-controls') === list.id, active: f.getAttribute('aria-activedescendant') === on.id, auto: f.getAttribute('aria-autocomplete'), listRole: list.getAttribute('role'), label: list.getAttribute('aria-label') }; }, LIST);
    say('the focus stays in the cell\'s field, which is the combobox of the listbox (aria-expanded, aria-controls, aria-activedescendant: the highlighted row)', J(aria) === J({ testid: 'sheet-cell-editor', role: 'combobox', expanded: 'true', controls: true, active: true, auto: 'list', listRole: 'listbox', label: 'Functions' }), J(aria));
    const where = { list: await rectOf(page, LIST), field: await rectOf(page, `${EDQ} [data-testid="sheet-cell-editor"]`) };
    say('the list is under the field, from its left, inside the window', where.list.top >= where.field.bottom && where.list.top - where.field.bottom <= 4 && where.list.left === where.field.left && inside(where.list), J(where));
    await press(page, 'ArrowDown');
    const down = await offered(page);
    await press(page, 'ArrowDown');
    const downAgain = await offered(page);
    await press(page, 'ArrowUp'); await press(page, 'ArrowUp'); const up = await offered(page);
    await press(page, 'ArrowDown');
    say('Down moves the highlight to SUMIF and stops at the last row; Up goes back and stops at the first', down === 'SUM [SUMIF]' && downAgain === 'SUM [SUMIF]' && up === '[SUM] SUMIF' && await offered(page) === 'SUM [SUMIF]', J([down, downAgain, up]));
    await press(page, 'Tab');
    say('Tab takes it: =SUMIF( with the caret inside the bracket - the edit goes on in the cell\'s field, E2 still the selected cell, the list gone', await typed(page) === '=SUMIF(|' && await focused(page) === 'cell' && await nameBox(page) === 'E2' && await offered(page) === null && await barValue(page) === '=SUMIF(', J([await typed(page), await focused(page), await nameBox(page), await offered(page)]));
    const plain = await page.evaluate(() => { const f = document.activeElement; return [f.getAttribute('role'), f.getAttribute('aria-expanded'), f.getAttribute('aria-activedescendant')]; });
    say('...and the field is a plain field again (no combobox without a list)', J(plain) === J([null, null, null]), J(plain));
    await press(page, 'Escape');
    say('Escape now leaves the edit at once (the hint takes no Escape): E2 is empty, the keys are the grid\'s', await focused(page) === 'grid' && await shown(page, 'E2') === '' && await hinted(page) === null, J([await focused(page), await shown(page, 'E2')]));

    stage = 'A: typing on filters';
    await typeIn(page, 'E2', '=s');
    const s1 = await offered(page);
    await type(page, 'u'); const s2 = await offered(page);
    await type(page, 'mi'); const s3 = await offered(page);
    await press(page, 'Backspace'); const s4 = await offered(page);
    say('typing on filters, in any case: =s SQRT, SUM, SUMIF - =su SUM, SUMIF - =sumi SUMIF - and one letter back SUM, SUMIF again', s1 === '[SQRT] SUM SUMIF' && s2 === '[SUM] SUMIF' && s3 === '[SUMIF]' && s4 === '[SUM] SUMIF', J([s1, s2, s3, s4]));
    await press(page, 'Escape');
    say('Escape closes the list and does NOT leave the edit: =sum is still typed in the cell', await offered(page) === null && await typed(page) === '=sum|' && await focused(page) === 'cell', J([await offered(page), await typed(page)]));
    await type(page, 'i');
    say('the next letter opens the list again', await offered(page) === '[SUMIF]', await offered(page));
    await press(page, 'Enter');
    say('Enter with the list open takes the function and does not finish the cell: =SUMIF( in the field, nothing saved', await typed(page) === '=SUMIF(|' && await focused(page) === 'cell' && await nameBox(page) === 'E2' && !(await sheetOf(page)).tabs[0].cells.E2, J([await typed(page), await focused(page)]));
    await press(page, 'Escape');
    await typeIn(page, 'E2', '=su');
    await press(page, 'Escape'); await press(page, 'Escape');
    say('a second Escape leaves the edit, as before', await focused(page) === 'grid' && await shown(page, 'E2') === '');
    await typeIn(page, 'E2', '=SUM(A2:C2)');
    await press(page, 'Enter');
    say('Enter without a list finishes the cell, as before: =SUM(A2:C2) is 6 and E3 is the selected cell', await savedCell(page, 0, 'E2', '=SUM(A2:C2)') === '=SUM(A2:C2)' && await shown(page, 'E2') === '6' && await nameBox(page) === 'E3', J([await shown(page, 'E2'), await nameBox(page)]));
    await typeIn(page, 'E3', '=TRUE');
    const noList = await offered(page);
    await press(page, 'Enter');
    say('a word that is no beginning of a function\'s name offers nothing: =TRUE and Enter is TRUE', noList === null && await savedCell(page, 0, 'E3', '=TRUE') === '=TRUE' && await shown(page, 'E3') === 'TRUE', J([noList, await shown(page, 'E3')]));
    // (a long text and a long formula typed without a pause: nothing loops - "no page errors" at the end)
    await typeIn(page, 'H9', 'a remark that is far too long for the width of one column of the sheet, typed without a pause');
    await press(page, 'Enter');
    await typeIn(page, 'H10', `=SUM(${Array.from({ length: 30 }, (_, i) => `A${i + 2}`).join(',')})`);
    const longHint = await hinted(page);
    await press(page, 'Enter');
    say('a long text and a long formula typed without a pause: after its closing bracket there is no hint, and both are in their cells (the sum is 12)', longHint === null && await savedCell(page, 0, 'H9', 'x') !== undefined && await shown(page, 'H10') === '12', J([longHint, await shown(page, 'H10')]));
    await typeIn(page, 'E4', '=A2+ro');
    const afterOp = await offered(page);
    await page.locator(`${LIST} [data-function="ROUNDUP"]`).hover(); await sleep(150);
    const hovered = await offered(page);
    await page.locator(`${LIST} [data-function="ROUNDUP"]`).click(); await sleep(200);
    say('after an operator too (=A2+ro: ROUND, ROUNDDOWN, ROUNDUP, then the names that hold "ro"); the pointer highlights a row, a click takes it - =A2+ROUNDUP( - and the focus never left the field', afterOp === '[ROUND] ROUNDDOWN ROUNDUP IFERROR PRODUCT' && hovered === 'ROUND ROUNDDOWN [ROUNDUP] IFERROR PRODUCT' && await typed(page) === '=A2+ROUNDUP(|' && await focused(page) === 'cell', J([afterOp, hovered, await typed(page), await focused(page)]));
    await press(page, 'Escape');
    await typeIn(page, 'E4', '=su');
    await page.keyboard.press('ArrowLeft'); await sleep(200);
    const midWord = await offered(page);
    await page.keyboard.press('ArrowRight'); await sleep(200);
    say('the caret moved into the word: no list; back at its end: the list', midWord === null && await offered(page) === '[SUM] SUMIF', J([midWord, await offered(page)]));
    await type(page, '(');
    await page.keyboard.press('ArrowLeft'); await sleep(200);
    await press(page, 'Tab');
    say('a name before a bracket that is already there (=su|( and Tab): =SUM(| - no second bracket', await typed(page) === '=SUM(|', await typed(page));
    await press(page, 'Escape');

    // ===========================================================================================================
    // B. the hint
    // ===========================================================================================================
    stage = 'B: the hint';
    await typeIn(page, 'E4', '=SUMIF(');
    say('=SUMIF( : the hint shows the signature with the first argument in bold', await hinted(page) === 'SUMIF(*range*, criterion, [sum_range])', await hinted(page));
    const box = await page.evaluate((sel) => { const el = document.querySelector(sel); const f = document.activeElement; const live = document.querySelector('[data-testid="sheet-formula-hint-announce"]'); return { role: el.getAttribute('role'), described: f.getAttribute('aria-describedby') === el.id, text: el.textContent, example: el.querySelector('[data-testid="sheet-formula-hint-example"]').textContent, weight: Number(getComputedStyle(el.querySelector('strong')).fontWeight), live: live.getAttribute('aria-live'), spoken: live.textContent, animation: getComputedStyle(el).animationName }; }, HINT);
    say('...with the description and the example; it is a tooltip that describes the field, and a polite live region says the signature and the argument', box.role === 'tooltip' && box.described && /Adds the numbers of the cells whose row meets a condition\./.test(box.text) && box.example === '=SUMIF(C2:C9, "Team A", B2:B9)' && box.weight >= 700 && box.live === 'polite' && box.spoken === 'SUMIF(range, criterion, [sum_range]). Argument 1: range. Adds the numbers of the cells whose row meets a condition.' && box.animation === 'none', J(box));
    const hintAt = { hint: await rectOf(page, HINT), field: await rectOf(page, `${EDQ} [data-testid="sheet-cell-editor"]`) };
    say('the hint is under the field, inside the window', hintAt.hint.top >= hintAt.field.bottom && hintAt.hint.left === hintAt.field.left && inside(hintAt.hint), J(hintAt));
    await type(page, 'A2:A4'); const h0 = await hinted(page);
    await type(page, ','); const h1 = await hinted(page);
    await type(page, '">1, (x"'); const h1b = await hinted(page);
    await type(page, ', '); const h2 = await hinted(page);
    await type(page, 'B2:B4'); const h2b = await hinted(page);
    await type(page, ')'); const h3 = await hinted(page);
    say('after each comma the next argument is the bold one - a comma and a bracket in a text are none; after the closing bracket there is no hint', h0 === 'SUMIF(*range*, criterion, [sum_range])' && h1 === 'SUMIF(range, *criterion*, [sum_range])' && h1b === h1 && h2 === 'SUMIF(range, criterion, *[sum_range]*)' && h2b === h2 && h3 === null, J([h0, h1, h1b, h2, h2b, h3]));
    for (let i = 0; i < 7; i++) await page.keyboard.press('ArrowLeft');
    await sleep(250);
    const back = await hinted(page);
    for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowLeft');
    await sleep(250);
    say('the caret moved back with the arrows: the hint follows it - into the third argument, then into the second (inside the text)', back === 'SUMIF(range, criterion, *[sum_range]*)' && await hinted(page) === 'SUMIF(range, *criterion*, [sum_range])', J([back, await hinted(page), await typed(page)]));
    await press(page, 'Escape');

    stage = 'B: nested';
    await typeIn(page, 'E4', '=ROUND(');
    const n0 = await hinted(page);
    await type(page, 'SUM('); const n1 = await hinted(page);
    await type(page, 'A2,'); const n2 = await hinted(page);
    await type(page, 'B2,C2,'); const n3 = await hinted(page);
    await type(page, '1)'); const n4 = await hinted(page);
    await type(page, ','); const n5 = await hinted(page);
    await type(page, '1)'); const n6 = await hinted(page);
    say('nested, =ROUND(SUM( : SUM\'s hint (the innermost call), its arguments by its own commas ("…" past the named ones); after SUM\'s closing bracket ROUND\'s first argument, after the comma its second; after the last bracket none', n0 === 'ROUND(*number*, [places])' && n1 === 'SUM(*value1*, [value2], …)' && n2 === 'SUM(value1, *[value2]*, …)' && n3 === 'SUM(value1, [value2], *…*)' && n4 === 'ROUND(*number*, [places])' && n5 === 'ROUND(number, *[places]*)' && n6 === null, J([n0, n1, n2, n3, n4, n5, n6]));
    await press(page, 'Enter');
    say('...and Enter finishes it: =ROUND(SUM(A2,B2,C2,1),1) is 7', await savedCell(page, 0, 'E4', '=ROUND(SUM(A2,B2,C2,1),1)') === '=ROUND(SUM(A2,B2,C2,1),1)' && await shown(page, 'E4') === '7', await shown(page, 'E4'));
    await typeIn(page, 'E5', '=NOPE(');
    const unknown = await hinted(page);
    await type(page, 'SUM('); const inUnknown = await hinted(page);
    say('a name that is no function has no hint; a function inside its brackets has its own', unknown === null && inUnknown === 'SUM(*value1*, [value2], …)', J([unknown, inUnknown]));
    await press(page, 'Escape');

    stage = 'B: the close button';
    await typeIn(page, 'E5', '=SUM(');
    await page.locator(`${HINT} [data-testid="sheet-formula-hint-close"]`).click(); await sleep(200);
    const closed = [await hinted(page), await focused(page), await typed(page)];
    await type(page, 'A2,'); const still = await hinted(page);
    await type(page, 'MAX('); const next = await hinted(page);
    await type(page, 'B2)'); const outer = await hinted(page);
    say('the hint\'s close button hides it - the edit goes on, the focus in the field - for the rest of that call; the next call has its hint (MAX), and back in the first it stays hidden', J(closed) === J([null, 'cell', '=SUM(|']) && still === null && next === 'MAX(*value1*, [value2], …)' && outer === null, J([closed, still, next, outer]));
    await press(page, 'Escape');
    await typeIn(page, 'E5', '=SUM(');
    say('a new edit has its hints again', await hinted(page) === 'SUM(*value1*, [value2], …)');
    await press(page, 'Escape');

    // ===========================================================================================================
    // C. with the rest
    // ===========================================================================================================
    stage = 'C: pointing';
    await typeIn(page, 'A6', '=SUMIF(');
    await cell(page, 'B2').click(); await sleep(200);
    const p1 = [await typed(page), await hinted(page), await focused(page), await marks(page)];
    await type(page, ',">1",');
    await drag(page, 'C2', 'C4');
    const p2 = [await typed(page), await hinted(page)];
    say('pointing with the hint open: a click on B2 writes B2 (the hint stays, the focus in the field, the cell outlined), and after two commas a drag writes the third argument - the hint with it', J(p1) === J(['=SUMIF(B2|', 'SUMIF(*range*, criterion, [sum_range])', 'cell', 'B2:B2']) && J(p2) === J(['=SUMIF(B2,">1",C2:C4|', 'SUMIF(range, criterion, *[sum_range]*)']), J([p1, p2]));
    await press(page, 'Escape');
    // (a cell that lies under the hint: the hint lets the press through)
    await typeIn(page, 'A6', '=SUM(');
    const under = await page.evaluate((sel) => { const r = document.querySelector(sel).getBoundingClientRect(); const x = r.left + 30; const y = r.top + r.height / 2; const top = document.elementFromPoint(x, y); const c = top && top.closest('[data-testid="sheet-cell"]'); return { x, y, cell: c ? c.dataset.cell : null, inHint: x > r.left && x < r.right && y > r.top && y < r.bottom }; }, HINT);
    await page.mouse.click(under.x, under.y); await sleep(250);
    say(`a click on a cell UNDER the hint (${under.cell}) goes through it to the cell: its address is written`, !!under.cell && under.inHint && await typed(page) === `=SUM(${under.cell}|` && await hinted(page) === 'SUM(*value1*, [value2], …)', J([under, await typed(page)]));
    await press(page, 'Escape');
    await typeIn(page, 'A6', '=su');
    await cell(page, 'C3').click(); await sleep(300);
    say('a click on a cell with the LIST open (no reference can go after "=su") ends the edit as before, and the list is gone', await offered(page) === null && await nameBox(page) === 'C3' && await savedCell(page, 0, 'A6', '=su') === '=su', J([await offered(page), await nameBox(page)]));
    await cell(page, 'A6').click(); await press(page, 'Delete');

    stage = 'C: line break, fx, colours';
    await typeIn(page, 'A6', '=su');
    await page.keyboard.press('Alt+Enter'); await sleep(200);
    say('Alt+Enter with the list open is a line break, as before - not a function taken', await typed(page) === '=su\n|', J(await typed(page)));
    await press(page, 'Escape');
    await typeIn(page, 'A6', '=su');
    await page.locator(`${ED} [data-testid="sheet-fx"]`).first().click(); await sleep(350);
    const withPicker = [await page.locator('[data-testid="sheet-function-picker"]').count(), await offered(page)];
    await page.keyboard.press('Escape'); await sleep(350);
    const pickerClosed = [await page.locator('[data-testid="sheet-function-picker"]').count(), await offered(page), await typed(page)];
    await press(page, 'Escape'); await press(page, 'Escape');
    await typeIn(page, 'A6', '=');
    await page.locator(`${ED} [data-testid="sheet-fx"]`).first().click(); await sleep(350);
    await page.locator('[data-testid="sheet-function-picker"]').getByRole('option', { name: /^MAX\b/ }).first().click(); await sleep(300);
    say('the "fx" list opens over an edit as before, and the list here stands aside while it is open (and is back when it is closed); MAX chosen there goes in at the caret, and the hint is MAX\'s - in the formula bar', J(withPicker) === J([1, null]) && J(pickerClosed) === J([0, '[SUM] SUMIF', '=su|']) && await typed(page) === '=MAX(|' && await focused(page) === 'bar' && await hinted(page) === 'MAX(*value1*, [value2], …)', J([withPicker, pickerClosed, await typed(page), await focused(page), await hinted(page)]));
    await press(page, 'Escape');
    await typeIn(page, 'A6', '=SUM(A2,"x",3)+su');
    say('the colours of the formula bar are as they were while the list is open', await kinds(page) === 'fn:SUM ref:A2 str:"x" num:3' && await offered(page) === '[SUM] SUMIF', await kinds(page));
    await press(page, 'Escape'); await press(page, 'Escape');

    // ===========================================================================================================
    // D. the formula bar
    // ===========================================================================================================
    stage = 'D: the formula bar';
    await cell(page, 'G2').click(); await sleep(120);
    await bar(page).click(); await sleep(150);
    await type(page, '=su');
    const barList = { offered: await offered(page), list: await rectOf(page, LIST), field: await rectOf(page, `${EDQ} [data-testid="sheet-formula-bar"]`), focus: await focused(page), role: await bar(page).getAttribute('role') };
    say('typing =su in the formula bar: the same list, under the bar, the bar its combobox', barList.offered === '[SUM] SUMIF' && barList.list.top >= barList.field.bottom && barList.list.top - barList.field.bottom <= 4 && barList.list.left === barList.field.left && inside(barList.list) && barList.focus === 'bar' && barList.role === 'combobox', J(barList));
    await press(page, 'ArrowDown'); await press(page, 'Enter');
    say('Down and Enter: =SUMIF( in the bar with the caret inside - not finished, G2 still the cell; the hint under the bar', await typed(page) === '=SUMIF(|' && await focused(page) === 'bar' && await nameBox(page) === 'G2' && await hinted(page) === 'SUMIF(*range*, criterion, [sum_range])' && (await rectOf(page, HINT)).top >= barList.field.bottom, J([await typed(page), await focused(page), await hinted(page)]));
    await drag(page, 'A2', 'A4');
    await type(page, ',">1")');
    await press(page, 'Enter');
    say('a drag is its range, and Enter finishes: =SUMIF(A2:A4,">1") is 11', await savedCell(page, 0, 'G2', '=SUMIF(A2:A4,">1")') === '=SUMIF(A2:A4,">1")' && await shown(page, 'G2') === '11', await shown(page, 'G2'));
    stage = 'D: another tab';
    await typeIn(page, 'G3', '=SUM(');
    await tabButton(page, 'Q1 Sales').click(); await sleep(350);
    const away = [await hint(page), await hinted(page), await focused(page)];
    await drag(page, 'B3', 'B5');
    await type(page, ',');
    const awayNext = [await typed(page), await hinted(page)];
    await type(page, 'ma');
    const awayList = await offered(page);
    await press(page, 'Tab');
    const awayTaken = await typed(page);
    say('on another tab ("Editing Data!G3") the hint stays, under the formula bar; a drag there is written with the tab\'s name and the next comma moves the bold argument; the list and Tab work there too', J(away) === J(['Editing Data!G3', 'SUM(*value1*, [value2], …)', 'bar']) && J(awayNext) === J(["=SUM('Q1 Sales'!B3:B5,|", 'SUM(value1, *[value2]*, …)']) && awayList === '[MAX]' && awayTaken === "=SUM('Q1 Sales'!B3:B5,MAX(|" && await tabShown(page) === 'Q1 Sales', J([away, awayNext, awayList, awayTaken]));
    await type(page, '1,2))');
    await press(page, 'Enter'); await sleep(300);
    say('Enter there puts the formula into its own cell and shows its tab again: 62', await savedCell(page, 0, 'G3', "=SUM('Q1 Sales'!B3:B5,MAX(1,2))") === "=SUM('Q1 Sales'!B3:B5,MAX(1,2))" && await tabShown(page) === 'Data' && await shown(page, 'G3') === '62' && await hinted(page) === null, J([await tabShown(page), await shown(page, 'G3')]));

    // ===========================================================================================================
    // E. where it is
    // ===========================================================================================================
    stage = 'E: placement';
    const low = await page.evaluate(() => { const grid = document.querySelector('[data-testid="sheet-editor"] [data-testid="sheet-grid"]').getBoundingClientRect(); let best = null; for (const el of document.querySelectorAll('[data-testid="sheet-editor"] [data-testid="sheet-cell"][data-col="1"]')) { const r = el.getBoundingClientRect(); if (r.bottom <= grid.bottom - 2 && (!best || r.top > best.top)) best = { ref: el.dataset.cell, top: r.top }; } return best; });
    await typeIn(page, low.ref, '=su');
    const lowList = { list: await rectOf(page, LIST), field: await rectOf(page, `${EDQ} [data-testid="sheet-cell-editor"]`) };
    await press(page, 'Tab');
    const lowHint = await rectOf(page, HINT);
    say(`at the bottom of the window (${low.ref}) there is no room below: the list and the hint are ABOVE the field, inside the window`, lowList.list.placement === 'above' && lowList.list.bottom <= lowList.field.top && inside(lowList.list) && lowHint.placement === 'above' && lowHint.bottom <= lowList.field.top && inside(lowHint), J([lowList, lowHint]));
    await press(page, 'Escape');
    await page.setViewportSize({ width: 700, height: 900 }); await sleep(400);
    const edge = await page.evaluate(() => { const grid = document.querySelector('[data-testid="sheet-editor"] [data-testid="sheet-grid"]').getBoundingClientRect(); let best = null; for (const el of document.querySelectorAll('[data-testid="sheet-editor"] [data-testid="sheet-cell"][data-row="2"]')) { const r = el.getBoundingClientRect(); if (r.right <= Math.min(grid.right, window.innerWidth) - 2 && (!best || r.left > best.left)) best = { ref: el.dataset.cell, left: r.left }; } return best; });
    await typeIn(page, edge.ref, '=su');
    const edgeList = await rectOf(page, LIST);
    await press(page, 'Tab');
    const edgeHint = await rectOf(page, HINT);
    say(`at the right edge of a narrow window (${edge.ref}) the list and the hint are moved in: never off the window`, inside(edgeList) && inside(edgeHint) && edgeList.right <= edgeList.w - 8, J([edgeList, edgeHint]));
    await press(page, 'Escape');
    await page.setViewportSize({ width: 1600, height: 900 }); await sleep(400);
    await tabButton(page, 'Shapes').click(); await sleep(350);
    await typeIn(page, 'B6', '=su');
    const merged = { list: await rectOf(page, LIST), field: await rectOf(page, `${EDQ} [data-testid="sheet-cell-editor"]`), cell: await rectOf(page, `${EDQ} [data-testid="sheet-cell"][data-cell="B6"]`) };
    say('a merged cell (B6:C7): the list is under the whole merge, from its left', merged.list.top >= merged.field.bottom && merged.list.top - merged.field.bottom <= 4 && merged.list.left === merged.field.left && merged.field.bottom - merged.field.top >= 40 && Math.abs(merged.field.left - merged.cell.left) <= 2, J(merged));
    await press(page, 'Escape'); await press(page, 'Escape');
    // (scrolled: the frozen row and column are held at the top and at the left)
    await page.evaluate(() => { const s = Array.from(document.querySelectorAll('[data-testid="sheet-editor"] [data-testid="sheet-grid"], [data-testid="sheet-editor"] [data-testid="sheet-grid"] *')).find((el) => el.scrollHeight > el.clientHeight + 200 && getComputedStyle(el).overflowY !== 'visible'); s.scrollTop = 600; s.scrollLeft = 300; }); await sleep(400);
    await cell(page, 'A1').dblclick(); await sleep(250);
    await page.keyboard.press(`${MOD}+A`); await type(page, '=su');
    const frozen = { list: await rectOf(page, LIST), field: await rectOf(page, `${EDQ} [data-testid="sheet-cell-editor"]`), offered: await offered(page) };
    await press(page, 'Tab');
    const frozenHint = await rectOf(page, HINT);
    say('the cell of the frozen row and column, held in place in a scrolled grid: the list and the hint are under its field, where it is held', frozen.offered === '[SUM] SUMIF' && frozen.list.top >= frozen.field.bottom && frozen.list.top - frozen.field.bottom <= 4 && frozen.list.left === frozen.field.left && inside(frozen.list) && frozenHint.top >= frozen.field.bottom && frozenHint.left === frozen.field.left, J([frozen, frozenHint]));
    await press(page, 'Escape');
    await tabButton(page, 'Data').click(); await sleep(300);

    // ===========================================================================================================
    // H. the end of the edit closes the brackets
    // ===========================================================================================================
    stage = 'H: closing brackets';
    await cell(page, 'I2').click(); await type(page, 'before'); await press(page, 'Enter');
    await savedCell(page, 0, 'I2', 'before');
    await typeIn(page, 'I2', '=SUM(');
    await drag(page, 'A2', 'B2');
    const pointedText = await typed(page);
    await press(page, 'Enter');
    say('=SUM( typed into a cell, A2:B2 pointed at, Enter: the cell holds =SUM(A2:B2) - the bracket closed - and shows 3; the cell below is selected', pointedText === '=SUM(A2:B2|' && await savedCell(page, 0, 'I2', '=SUM(A2:B2)') === '=SUM(A2:B2)' && await shown(page, 'I2') === '3' && await nameBox(page) === 'I3', J([pointedText, await savedCell(page, 0, 'I2', '=SUM(A2:B2)'), await shown(page, 'I2')]));
    await page.keyboard.press(`${MOD}+z`); await sleep(300);
    say('one undo: the cell holds what it held before the edit ("before") - the bracket is no step of its own', await savedCell(page, 0, 'I2', 'before') === 'before' && await shown(page, 'I2') === 'before', J(await savedCell(page, 0, 'I2', 'before')));
    await typeIn(page, 'I3', '=ROUND(SUM(');
    await drag(page, 'A2', 'A4');
    await press(page, 'Tab');
    say('Tab the same, nested: =ROUND(SUM(A2:A4 is put in as =ROUND(SUM(A2:A4)) - 12 - and J3 is selected', await savedCell(page, 0, 'I3', '=ROUND(SUM(A2:A4))') === '=ROUND(SUM(A2:A4))' && await shown(page, 'I3') === '12' && await nameBox(page) === 'J3', J([await savedCell(page, 0, 'I3', '=ROUND(SUM(A2:A4))'), await nameBox(page)]));
    await cell(page, 'I4').click(); await sleep(120);
    await bar(page).click(); await sleep(150);
    await type(page, '=SUM(');
    await drag(page, 'A2', 'B2');
    await press(page, 'Enter');
    say('in the formula bar the same: =SUM(A2:B2) and 3', await savedCell(page, 0, 'I4', '=SUM(A2:B2)') === '=SUM(A2:B2)' && await shown(page, 'I4') === '3', J(await savedCell(page, 0, 'I4', '=SUM(A2:B2)')));
    await typeIn(page, 'I5', '=MAX(A2,C4');
    await cell(page, 'K8').click(); await sleep(300);
    say('a click on another cell ends the edit the same way: =MAX(A2,C4) and 9', await savedCell(page, 0, 'I5', '=MAX(A2,C4)') === '=MAX(A2,C4)' && await shown(page, 'I5') === '9' && await nameBox(page) === 'K8', J(await savedCell(page, 0, 'I5', '=MAX(A2,C4)')));
    await typeIn(page, 'I6', '=SUM(');
    await tabButton(page, 'Q1 Sales').click(); await sleep(350);
    await drag(page, 'B3', 'B5');
    await press(page, 'Enter'); await sleep(300);
    say('from another tab: Enter puts =SUM(\'Q1 Sales\'!B3:B5) into its own cell, the bracket closed (a bracket in a tab\'s name would be none), and shows its tab again: 60', await savedCell(page, 0, 'I6', "=SUM('Q1 Sales'!B3:B5)") === "=SUM('Q1 Sales'!B3:B5)" && await tabShown(page) === 'Data' && await shown(page, 'I6') === '60', J([await savedCell(page, 0, 'I6', "=SUM('Q1 Sales'!B3:B5)"), await tabShown(page)]));
    await page.keyboard.press(`${MOD}+z`); await sleep(300);
    say('...and one undo empties that cell again', await savedCell(page, 0, 'I6', undefined) === undefined && await shown(page, 'I6') === '');
    await typeIn(page, 'I7', '=LEN("abc');
    await press(page, 'Enter');
    await typeIn(page, 'I8', '=SUM(A2))');
    await press(page, 'Enter');
    await typeIn(page, 'I9', '=SUM(A2,');
    await press(page, 'Enter');
    await typeIn(page, 'I10', 'total (so far');
    await press(page, 'Enter');
    const kept = await sheetOf(page);
    say('a text left open is closed with its quote (=LEN("abc") is 3); a closing bracket too many, a formula that cannot be read with the brackets added either, and a text that is no formula are put in as they were typed', await savedCell(page, 0, 'I7', '=LEN("abc")') === '=LEN("abc")' && await shown(page, 'I7') === '3' && await savedCell(page, 0, 'I10', 'total (so far') === 'total (so far' && (await sheetOf(page)).tabs[0].cells.I8.v === '=SUM(A2))' && (await sheetOf(page)).tabs[0].cells.I9.v === '=SUM(A2,' && /^#/.test(await shown(page, 'I8')) && /^#/.test(await shown(page, 'I9')), J([kept.tabs[0].cells.I7, kept.tabs[0].cells.I8, kept.tabs[0].cells.I9, await shown(page, 'I8')]));

    // ===========================================================================================================
    // I. what is wrong with the formula
    // ===========================================================================================================
    stage = 'I: problems';
    await typeIn(page, 'K2', '=ROUND(B2:B9');
    const early = [await underlined(page), await reasons(page), await hinted(page)];
    await type(page, ', 2');
    const inCall = [await underlined(page), await reasons(page), await hinted(page)];
    const look = await page.evaluate((sel) => {
      const mark = Array.from(document.querySelectorAll('[data-testid="sheet-editor"] [data-testid="sheet-formula-colours"] [data-problem]')).find((el) => el.offsetParent !== null); const reason = document.querySelector(`${sel} [data-testid="sheet-formula-hint-reason"]`); const sig = document.querySelector(`${sel} [data-testid="sheet-formula-hint-signature"]`);
      const probe = document.createElement('span'); probe.style.color = 'var(--chart-bad)'; document.body.appendChild(probe); const bad = getComputedStyle(probe).color; probe.remove();
      const cs = getComputedStyle(mark);
      return { line: cs.textDecorationLine, style: cs.textDecorationStyle, lineBad: cs.textDecorationColor === bad, kind: mark.dataset.kind, reasonBad: getComputedStyle(reason).color === bad, under: reason.getBoundingClientRect().top >= sig.getBoundingClientRect().bottom - 1, spoken: document.querySelector('[data-testid="sheet-formula-hint-announce"]').textContent };
    }, HINT);
    say('=ROUND(B2:B9 typed into a cell: the range is underlined in the formula bar at once, and the hint says why under the signature - "ROUND: number takes one value, not a range (B2:B9)"; it stays while the call is typed on', J(early) === J(['B2:B9', 'ROUND: number takes one value, not a range (B2:B9)', 'ROUND(*number*, [places])']) && J(inCall) === J(['B2:B9', 'ROUND: number takes one value, not a range (B2:B9)', 'ROUND(number, *[places]*)']), J([early, inCall]));
    say('...the underline is a wavy line in the colour of an error (the reference keeps its own colour), the reason is in that colour, under the signature, and the live region says it', look.line === 'underline' && look.style === 'wavy' && look.lineBad && look.kind === 'ref' && look.reasonBad && look.under && look.spoken === 'ROUND(number, [places]). Argument 2: [places]. ROUND: number takes one value, not a range (B2:B9). Rounds a number to a count of decimal places (halves away from zero).', J(look));
    await type(page, ')');
    const atEnd = [await underlined(page), await reasons(page), await hinted(page), await page.locator(HINT).count()];
    say('with the formula typed to its end (the caret outside the call) the reason is still said - in a hint of its own, without a signature', J(atEnd) === J(['B2:B9', 'ROUND: number takes one value, not a range (B2:B9)', null, 1]), J(atEnd));
    await press(page, 'Enter');
    say('nothing is refused: Enter puts =ROUND(B2:B9, 2) into the cell, which shows what the evaluator makes of it (#VALUE!)', await savedCell(page, 0, 'K2', '=ROUND(B2:B9, 2)') === '=ROUND(B2:B9, 2)' && await shown(page, 'K2') === '#VALUE!' && await nameBox(page) === 'K3', J([await shown(page, 'K2'), await nameBox(page)]));
    await cell(page, 'K2').click(); await sleep(200);
    say('the cell selected again: the formula bar underlines the range of the formula it shows (no hint: nothing is edited)', await underlined(page) === 'B2:B9' && await page.locator(HINT).count() === 0, await underlined(page));
    await typeIn(page, 'K3', '=SUM(A:B)');
    const fine = [await underlined(page), await reasons(page), await page.locator(HINT).count()];
    await press(page, 'Enter');
    say('=SUM(A:B): nothing underlined, no reason, no hint at its end - and its sum', J(fine) === J(['', '', 0]) && await shown(page, 'K3') === '27', J([fine, await shown(page, 'K3')]));
    await typeIn(page, 'K4', '=ROUND(1.234, 2, 3');
    const many = [await underlined(page), await reasons(page), await hinted(page)];
    await press(page, 'Escape');
    say('too many arguments: =ROUND(1.234, 2, 3 - the third is underlined, "ROUND takes at most 2 arguments", and no argument of the signature is bold', J(many) === J(['3', 'ROUND takes at most 2 arguments', 'ROUND(number, [places])']), J(many));
    await typeIn(page, 'K4', '=SUMM(');
    const unknownName = [await underlined(page), await reasons(page), await hinted(page), await page.locator(HINT).count()];
    await press(page, 'Escape');
    say('a name that is no function: =SUMM( - the name is underlined and the hint says "No function named SUMM" (no signature)', J(unknownName) === J(['SUMM', 'No function named SUMM', null, 1]), J(unknownName));
    await typeIn(page, 'K4', '=SUMIF(A2:A4');
    const open = [await underlined(page), await reasons(page)];
    await type(page, ')');
    const missing = [await underlined(page), await reasons(page)];
    await press(page, 'Escape');
    say('a missing argument is said at the closing bracket, not before: =SUMIF(A2:A4 nothing, =SUMIF(A2:A4) "SUMIF needs a criterion"', J(open) === J(['', '']) && J(missing) === J([')', 'SUMIF needs a criterion']), J([open, missing]));
    await typeIn(page, 'K4', '=SUMIF(');
    await cell(page, 'B2').click(); await sleep(200);
    const single = [await underlined(page), await reasons(page)];
    await type(page, ',');
    const singleDone = [await underlined(page), await reasons(page), await hinted(page)];
    await press(page, 'Escape');
    say('a range argument given one cell, by pointing: a range of one cell, so nothing is wrong - not while it is typed, not after the comma', J(single) === J(['', '']) && J(singleDone) === J(['', '', 'SUMIF(range, *criterion*, [sum_range])']), J([single, singleDone]));
    await typeIn(page, 'K4', '=ROUND(');
    await drag(page, 'A2', 'A4');
    const pointedRange = [await typed(page), await underlined(page), await reasons(page)];
    await page.locator(`${HINT} [data-testid="sheet-formula-hint-close"]`).click(); await sleep(200);
    const closedHint = [await page.locator(HINT).count(), await underlined(page), await focused(page)];
    await press(page, 'Escape');
    say('a range pointed at where one value is taken is flagged the same; the hint\'s close button hides the reason with it - the underline stays', J(pointedRange) === J(['=ROUND(A2:A4|', 'A2:A4', 'ROUND: number takes one value, not a range (A2:A4)']) && J(closedHint) === J([0, 'A2:A4', 'cell']), J([pointedRange, closedHint]));
    await cell(page, 'K5').click(); await sleep(120);
    await bar(page).click(); await sleep(150);
    await type(page, "=LEN('Q1 Sales'!B3:B5)+SUM(1))");
    const inBar = [await underlined(page), await reasons(page)];
    await press(page, 'Escape');
    say('typed in the formula bar, a range of another tab and a bracket too many: both underlined, both reasons said', J(inBar) === J(["'Q1 Sales'!B3:B5)", "LEN: text takes one value, not a range ('Q1 Sales'!B3:B5) | A closing bracket without an opening one"]), J(inBar));

    // ===========================================================================================================
    // F. read-only
    // ===========================================================================================================
    stage = 'F: read-only';
    await sleep(1200);
    await page.evaluate(async () => { const { db } = await import('/src/db/database.js'); const d = (await db.documents.toArray()).find((x) => x.title === 'Book'); await db.documents.update(d.id, { locked: true }); });
    await page.reload({ waitUntil: 'load' });
    await page.waitForSelector('[data-testid="sheet-locked"]', { timeout: 30000 }); await sleep(800);
    for (let i = 0; i < 6; i++) { const b = page.getByRole('button', { name: /^Got it!$/ }); if (await b.count()) { await b.first().click().catch(() => {}); await sleep(300); break; } await sleep(200); }
    await cell(page, 'E6').click(); await page.keyboard.type('=su'); await sleep(250);
    const lockedCell = [await offered(page), await hinted(page)];
    await bar(page).click(); await page.keyboard.type('=SUM('); await sleep(250);
    say('a locked sheet: nothing is typed, and there is no list and no hint - in the cell and in the formula bar', J(lockedCell) === J([null, null]) && await offered(page) === null && await hinted(page) === null && await barValue(page) === '' && await page.locator('[data-testid="sheet-formula-hint-announce"]').count() === 0, J([lockedCell, await barValue(page)]));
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
    await type(page, '=su');
    const list = { offered: await offered(page), list: await rectOf(page, LIST), field: await rectOf(page, `${EDQ} [data-testid="sheet-cell-editor"]`), rows: await page.evaluate((sel) => Array.from(document.querySelectorAll(`${sel} [role="option"]`)).map((o) => Math.round(o.getBoundingClientRect().height)), LIST) };
    check('[phone] =su typed into a cell: the list offers SUM and SUMIF under the field, inside the window, its rows a finger high', list.offered === '[SUM] SUMIF' && list.list.top >= list.field.bottom && inside(list.list) && list.rows.every((h) => h >= 40), J(list));
    await page.locator(`${LIST} [data-function="SUMIF"]`).tap(); await sleep(300);
    const taken = [await typed(page), await focused(page), await hinted(page)];
    const compact = await page.evaluate((sel) => { const el = document.querySelector(sel); return { example: !!el.querySelector('[data-testid="sheet-formula-hint-example"]'), description: /Adds the numbers/.test(el.textContent) }; }, HINT);
    check('[phone] a tap takes SUMIF: =SUMIF( with the caret inside, the field keeps the focus (and the keyboard); the hint is the compact one - signature and description, no example - inside the window', J(taken) === J(['=SUMIF(|', 'cell', 'SUMIF(*range*, criterion, [sum_range])']) && !compact.example && compact.description && inside(await rectOf(page, HINT)), J([taken, compact, await rectOf(page, HINT)]));
    await cell(page, 'B2').tap(); await sleep(300);
    const pointedAt = await barValue(page);
    await type(page, ':B4,');
    const second = await hinted(page);
    await page.locator(`${HINT} [data-testid="sheet-formula-hint-close"]`).tap(); await sleep(250);
    const hidden = [await hinted(page), await focused(page)];
    await type(page, '">1")');
    await page.keyboard.press('Enter');
    check('[phone] a tap on a cell with the hint open writes its address, the comma moves the bold argument, a tap on the hint\'s close button hides it and keeps the edit; Enter: 15', pointedAt === '=SUMIF(B2' && second === 'SUMIF(range, *criterion*, [sum_range])' && J(hidden) === J([null, 'cell']) && await savedCell(page, 0, 'C6', '=SUMIF(B2:B4,">1")') === '=SUMIF(B2:B4,">1")' && await shown(page, 'C6') === '15', J([pointedAt, second, hidden, await shown(page, 'C6')]));
    await cell(page, 'D6').tap(); await sleep(200);
    await page.locator('[data-testid="sheet-edit-cell"]').tap(); await sleep(300);
    await type(page, '=ROUND(A2:A4');
    const flagged = [await reasons(page), await hinted(page), await underlined(page), inside(await rectOf(page, HINT))];
    await page.keyboard.press('Escape'); await sleep(200);
    check('[phone] a range where one value is taken: the reason in the hint, the underline in the formula bar', J(flagged) === J(['ROUND: number takes one value, not a range (A2:A4)', 'ROUND(*number*, [places])', 'A2:A4', true]), J(flagged));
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
