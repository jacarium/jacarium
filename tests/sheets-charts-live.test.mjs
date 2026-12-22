/**
 * The charts of a Sheet in the running app (headless Chromium on the Vite dev server; a throwaway profile, no
 * backend; the clipboard and the downloads are stand-ins in the page). Invented data only.
 *
 * A chart is kept with its tab and shown in a panel beside the grid: always there, drawn from the values as they
 * are now.
 *
 *  A. Desktop
 *     - a tab without charts has no panel; the toolbar has ONE button, Charts, that shows and hides the panel (no
 *       dialog anywhere); "New chart from selection" in the panel - and in a cell's menu - makes a chart, named
 *       after its column's title, with its axis labels; the sheet's record has it;
 *     - LIVE: a cell typed changes the chart's picture without anything being opened; a cell a formula reads does
 *       too; a cell the chart does not read draws nothing again;
 *     - undo takes the chart away and redo brings it back; a reload shows it again;
 *     - its NAME: a double click on the heading renames it in place (Enter saves, Escape leaves it), Rename in
 *       the card's menu does too; one undo step; it names the card, the picture and the PNG;
 *     - the settings: bars / lines / pie; the X and Y axis labels set and cleared (a pie hides them and keeps
 *       them); the range typed as text (a text that is no range is said, not put), "Use selection";
 *     - a row inserted inside the range grows it; a new chart follows a row typed under it ("Include rows added
 *       below" is on - off for cells that end right over filled rows, and where it was unticked);
 *     - a click on the chart, and on its range, selects the cells in the grid;
 *     - Download PNG: a PNG at twice the pixels, with the axis labels, named after the sheet, the tab and the chart;
 *     - folded, and the fold is remembered; the panel is hidden and shown from the toolbar and remembered; its
 *       handle resizes it with the keys and the width is remembered; the theme changing draws the charts again;
 *     - Delete from the menu, and undo.
 *  B. A sheet that is read-only shows its charts and changes none.
 *  D. The panel opens and closes with the app's panel motion (the sidebars': 300 ms, one easing) - beside the grid
 *     and under it: present, at the final size from the first frame, each chart drawn once; absent under Reduce
 *     motion (the app's setting, and the system's).
 *  C. A phone: the panel is under the grid, inside the window; More has Chart and Hide charts; Download PNG.
 *
 * Port SHEETS_CHARTS_TEST_PORT (5396). SHEETS_SHOTS_DIR: where screenshots are written (none without it).
 * Run: node tests/sheets-charts-live.test.mjs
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
const PORT = Number(process.env.SHEETS_CHARTS_TEST_PORT || 5396);
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail !== '' ? ' | ' + String(detail).slice(0, 900) : ''}`); if (!ok) failed++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
if (process.env.SKIP_BROWSER_TESTS) { console.log('SKIP: SKIP_BROWSER_TESTS is set'); process.exit(0); }
let pw;
try { pw = req('playwright-core'); } catch { console.log('SKIP: playwright-core is not installed'); process.exit(0); }
const portFree = (port) => new Promise((resolve) => { const s = createServer(); s.once('error', () => resolve(false)); s.listen(port, '127.0.0.1', () => s.close(() => resolve(true))); });
if (!(await portFree(PORT))) { console.log(`SKIP: port ${PORT} is busy (SHEETS_CHARTS_TEST_PORT)`); process.exit(0); }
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

/** Stand-ins in the page: the clipboard is never the real one, and a download is kept in window.__downloads. */
function installStandIns() {
  const fake = { writeText: async () => {}, readText: async () => '', write: async () => {}, read: async () => [] };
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
const TABLE = [['Cluster', 'Nodes', 'Pods'], ['alpha', 3, 40], ['beta', 5, '=B3*10'], ['gamma', 8, 90]];
const sheetText = (extra = {}) => model.serializeSheet(model.validateSheet({ format: 'jacarium-sheet', version: 1, active: 0, tabs: [{ id: 't1', name: 'Data', rows: 100, cols: 26, cells: cellsOf(TABLE), ...extra }] }));
const KEPT = [{ id: 'k1', type: 'bar', r1: 0, c1: 0, r2: 3, c2: 2, title: 'Capacity', xLabel: 'Cluster' }, { id: 'k2', type: 'pie', r1: 0, c1: 0, r2: 3, c2: 1, title: 'Share of nodes' }];
const BOOK = sheetText();
const WITH_CHARTS = sheetText({ charts: KEPT });

// (the checks of what the charts are run without motion - the system asking for less; D runs with it: `motion`)
async function openApp({ device = null, open = 'Book', scheme = 'light', motion = false } = {}) {
  const context = await browser.newContext({ ...(device || { viewport: { width: 1600, height: 900 } }), reducedMotion: motion ? 'no-preference' : 'reduce', colorScheme: scheme });
  await context.addInitScript(installStandIns);
  await context.addInitScript((s) => { try { localStorage.setItem('whatsNewLastSeen', '99.0.0'); localStorage.setItem('app-theme', s); localStorage.setItem('expandedDocumentCategories', JSON.stringify(['General'])); } catch { /* storage */ } }, scheme);
  await context.route('**/api/**', (r) => r.fulfill({ status: 404, json: { error: 'no backend in this test' } }));
  await context.route('**/socket.io/**', (r) => r.abort());
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => { const m = String(e.message || e); if (!/Failed to fetch|\/api\/|Load failed|ResizeObserver/.test(m)) errors.push(m); });
  const appUp = device ? '.sc-mobile-nav' : '[data-testid="documents-header"]';
  await page.goto(URL_, { waitUntil: 'load' });
  await page.waitForSelector(appUp, { timeout: 60000 });
  await sleep(1200);
  await page.evaluate(async ({ book, charts, title }) => {
    const { db } = await import('/src/db/database.js');
    await db.documents.clear();
    const now = () => new Date();
    const ids = {};
    ids.Book = await db.documents.add({ title: 'Book', kind: 'sheet', content: book, category: 'General', stableId: 'sid-charts', createdAt: now(), updatedAt: now() });
    ids.Charted = await db.documents.add({ title: 'Charted', kind: 'sheet', content: charts, category: 'General', stableId: 'sid-charts-kept', createdAt: now(), updatedAt: now() });
    ids['Locked book'] = await db.documents.add({ title: 'Locked book', kind: 'sheet', content: charts, category: 'General', stableId: 'sid-charts-locked', locked: true, createdAt: now(), updatedAt: now() });
    localStorage.setItem('documentOpenTabs', JSON.stringify([{ id: ids[title], title, category: 'General' }]));
    localStorage.setItem('currentDocumentId', JSON.stringify(ids[title]));
  }, { book: BOOK, charts: WITH_CHARTS, title: open });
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
const record = (page, title) => page.evaluate(async (t) => { const { db } = await import('/src/db/database.js'); const d = (await db.documents.toArray()).find((x) => x.title === t); return d ? d.content : null; }, title);
const sheetOf = async (page, title = 'Book') => { const text = await record(page, title); return text ? model.readSheet(text).sheet : null; };
const waitFor = async (fn, ms = 8000) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) return v; await sleep(120); } };
/** The charts the record holds, once `ok` says they are what is expected (the save is a moment after the change). */
const savedCharts = async (page, ok, title = 'Book') => { const of = async () => ((await sheetOf(page, title)) || { tabs: [{}] }).tabs[0].charts || []; return (await waitFor(async () => { const c = await of(); return ok(c) ? c : null; })) || of(); };
const nameBox = async (page) => (await page.locator(`${ED} [data-testid="sheet-name-box"]`).first().textContent()).trim();
const select = async (page, from, to) => { await cell(page, from).click(); if (to) await cell(page, to).click({ modifiers: ['Shift'] }); await sleep(150); };
const type = async (page, ref, text) => { await cell(page, ref).click(); await page.keyboard.type(text); await page.keyboard.press('Enter'); await sleep(150); };
const press = (page, id) => page.locator(`${ED} [data-testid="${id}"]`).first().click();
const item = (page, id) => page.locator(`[data-testid="${id}"]`);
/** The cards of the panel as they are: name, range, what the picture shows. */
const cards = (page) => page.evaluate(() => Array.from(document.querySelectorAll('[data-testid="sheet-chart"]')).filter((el) => el.offsetParent !== null).map((card) => {
  const canvas = card.querySelector('[data-testid="sheet-chart-canvas"]');
  let painted = 0;
  if (canvas && canvas.width) { const data = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data; for (let i = 3; i < data.length; i += 4 * 97) if (data[i] > 0) painted += 1; }
  return {
    id: card.dataset.chartId, name: card.dataset.chartName, heading: (card.querySelector('[data-testid="sheet-chart-title"]') || { textContent: '' }).textContent.trim(), group: card.getAttribute('aria-label'), range: card.dataset.range, folded: card.dataset.folded === 'true',
    type: canvas ? canvas.dataset.type : null, series: canvas ? Number(canvas.dataset.series) : 0, points: canvas ? Number(canvas.dataset.points) : 0, shown: canvas ? canvas.dataset.shown : '', draws: canvas ? Number(canvas.dataset.draws) : 0,
    x: canvas ? canvas.dataset.xLabel : null, y: canvas ? canvas.dataset.yLabel : null, label: canvas ? canvas.getAttribute('aria-label') : null, role: canvas ? canvas.getAttribute('role') : null, painted,
    w: canvas ? canvas.clientWidth : 0, h: canvas ? canvas.clientHeight : 0, notes: Array.from(card.querySelectorAll('[data-testid="sheet-chart-note"]')).map((n) => n.textContent),
  };
}));
const card = async (page, at = 0) => (await cards(page))[at] || null;
/** The card once its picture shows what `ok` expects (a picture is drawn at the next frame). */
const drawn = async (page, ok, at = 0) => (await waitFor(async () => { const c = await card(page, at); return c && ok(c) ? c : null; })) || card(page, at);
const cardEl = (page, at = 0) => page.locator(`${ED} [data-testid="sheet-chart"]`).nth(at);
const menu = async (page, at, entry) => { await cardEl(page, at).locator('[data-testid="sheet-chart-menu-button"]').click(); await sleep(250); if (entry) { await item(page, `sheet-chart-menu-${entry}`).click(); await sleep(300); } };
const menuTexts = (page) => page.evaluate(() => Array.from(document.querySelectorAll('[data-testid="sheet-chart-menu"] [role="menuitem"]')).map((el) => ({ text: el.textContent.trim(), disabled: el.disabled })));
const layout = (page) => page.evaluate(() => {
  const vis = (sel) => Array.from(document.querySelectorAll(sel)).find((el) => el.offsetParent !== null) || null;
  const box = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { left: Math.round(r.left), right: Math.round(r.right), top: Math.round(r.top), bottom: Math.round(r.bottom), width: Math.round(r.width), height: Math.round(r.height) }; };
  const panel = vis('[data-testid="sheet-charts"]');
  return { grid: box(vis('[data-testid="sheet-grid"]')), panel: box(panel), docked: panel ? panel.dataset.docked : null, tabs: box(vis('[data-testid="sheet-tabs"]')), inner: window.innerWidth, page: document.documentElement.scrollWidth };
});
const messages = async (page) => {
  const bell = page.locator('[data-testid="rail-notifications"]').first();
  await bell.click(); await sleep(500);
  const text = await page.evaluate(() => document.body.innerText.replace(/\s+/g, ' '));
  await bell.click(); await sleep(400);
  return text;
};
const downloads = (page, from = 0) => page.evaluate(async (start) => Promise.all(window.__downloads.slice(start).map(async (d) => ({ name: d.name, type: d.blob ? d.blob.type : null, base64: d.blob ? await new Promise((resolve) => { const r = new FileReader(); r.onload = () => resolve(String(r.result).split(',')[1] || ''); r.readAsDataURL(d.blob); }) : '' }))), from);
const downloadCount = (page) => page.evaluate(() => window.__downloads.length);
const isPng = (buffer) => buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) && buffer.subarray(12, 16).toString('latin1') === 'IHDR';
const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${name}.png`) }); };
const undo = async (page) => { await press(page, 'sheet-undo'); await sleep(300); };
const redo = async (page) => { await press(page, 'sheet-redo'); await sleep(300); };
const settings = async (page, at = 0) => { if (!(await cardEl(page, at).locator('[data-testid="sheet-chart-settings"]').count())) { await cardEl(page, at).locator('[data-testid="sheet-chart-edit"]').click(); await sleep(250); } };
const fill = async (page, at, id, text, key = 'Enter') => { const field = cardEl(page, at).locator(`[data-testid="${id}"]`); await field.fill(text); await field.press(key); await sleep(300); };

let stage = 'start';
try {
  // =================================================================================================================
  // A. Desktop
  // =================================================================================================================
  {
    const { context, page, errors, load } = await openApp();
    stage = 'A: no charts';
    const toggle = page.locator(`${ED} [data-testid="sheet-charts-button"]`);
    const toolbarIds = await page.evaluate(() => Array.from(document.querySelectorAll('[data-testid="sheet-toolbar"] button')).map((b) => b.dataset.testid));
    check('a tab without charts has no panel; the toolbar has ONE button for the charts, "Charts", not pressed', await item(page, 'sheet-charts').count() === 0 && toolbarIds.filter((id) => /chart/.test(id)).join() === 'sheet-charts-button' && await toggle.getAttribute('title') === 'Charts' && await toggle.getAttribute('aria-label') === 'Charts' && await toggle.getAttribute('aria-pressed') === 'false' && await toggle.isEnabled(), J(toolbarIds));
    const wide = (await layout(page)).grid.width;
    await select(page, 'A1', 'B4');
    await toggle.click(); await page.waitForSelector('[data-testid="sheet-charts-empty"]', { timeout: 30000 }); await sleep(300);
    check('Charts opens the panel - no dialog: beside the grid, saying the tab has no chart, with "New chart from selection"; the button is on', await page.locator('.sc-modal-panel').count() === 0 && (await layout(page)).docked === 'true' && /No charts on this tab/.test(await item(page, 'sheet-charts-empty').textContent()) && (await item(page, 'sheet-charts-new').textContent()).trim() === 'New chart from selection' && await toggle.getAttribute('aria-pressed') === 'true' && await item(page, 'sheet-charts-add').getAttribute('aria-label') === 'New chart from selection (A1:B4)');
    await toggle.click(); await sleep(300);
    check('...and closes it again: the grid has its width back', await item(page, 'sheet-charts').count() === 0 && (await layout(page)).grid.width === wide && await toggle.getAttribute('aria-pressed') === 'false');
    await toggle.click(); await page.waitForSelector('[data-testid="sheet-charts-new"]', { timeout: 30000 }); await sleep(200);

    stage = 'A: create';
    await item(page, 'sheet-charts-new').click();
    await page.waitForSelector('[data-testid="sheet-chart-canvas"]', { timeout: 30000 });
    let c = await drawn(page, (x) => x.painted > 20);
    check('"New chart from selection" makes a chart of the selection in the panel: bars of Nodes over three rows, drawn', !!c && c.type === 'bar' && c.series === 1 && c.points === 3 && c.range === 'A1:B4' && c.painted > 20 && c.shown === J([['alpha', 'beta', 'gamma'], [{ name: 'Nodes', data: [3, 5, 8] }]]), J(c));
    check('...named after its column\'s title, the name its heading, the card\'s name and the picture\'s', c.name === 'Nodes' && c.heading === 'Nodes' && c.group === 'Chart: Nodes' && c.role === 'img' && c.label === 'Nodes: Bar chart of Nodes over 3 rows', J([c.name, c.heading, c.group, c.label]));
    check('...with its axis labels: X the title over the names, Y the one series', c.x === 'Cluster' && c.y === 'Nodes', J([c.x, c.y]));
    let at = await layout(page);
    check('the panel is beside the grid, to its right, between the formula bar and the tabs; the grid gave it the room', at.docked === 'true' && at.panel.left >= at.grid.right - 1 && at.panel.top === at.grid.top && at.panel.bottom <= at.tabs.top + 1 && at.grid.width < wide && at.grid.width > 400 && at.panel.width >= 260, J(at));
    check('...the Charts button is on (pressed), and the panel\'s heading says how many', await toggle.getAttribute('aria-pressed') === 'true' && (await item(page, 'sheet-charts-count').textContent()).trim() === '1');
    let kept = await savedCharts(page, (list) => list.length === 1);
    check('the sheet\'s record holds the chart: its id, type, range, name and axis labels - and grow: a new chart follows rows added below', kept.length === 1 && J({ ...kept[0], id: 'x' }) === J({ id: 'x', type: 'bar', r1: 0, c1: 0, r2: 3, c2: 1, title: 'Nodes', xLabel: 'Cluster', yLabel: 'Nodes', grow: 1 }), J(kept));
    await shot(page, 'desktop-light-one-chart');

    stage = 'A: live';
    const draws0 = c.draws;
    await type(page, 'B2', '13');
    c = await drawn(page, (x) => x.shown.includes('[13,5,8]'));
    check('LIVE: a cell typed is in the chart at once - nothing opened, nothing chosen again', c.shown.includes('[13,5,8]') && c.draws === draws0 + 1 && await item(page, 'sheet-chart').count() === 1, J([c.shown, c.draws, draws0]));
    await type(page, 'F9', '999');
    await sleep(500);
    check('...a cell the chart does not read draws nothing again', (await card(page)).draws === c.draws);
    await page.keyboard.press(`${MOD}+z`); await sleep(200); await page.keyboard.press(`${MOD}+z`);
    c = await drawn(page, (x) => x.shown.includes('[3,5,8]'));
    check('...and an undo of the cell is in the chart too', c.shown.includes('[3,5,8]'), c.shown);
    await redo(page); await drawn(page, (x) => x.shown.includes('[13,5,8]'));

    stage = 'A: undo, redo, reload';
    await undo(page); await undo(page);   // the cell, then the chart
    check('undo takes the chart away (one step): the panel, still open, says the tab has none', await item(page, 'sheet-chart').count() === 0 && await item(page, 'sheet-charts-empty').count() === 1 && (await savedCharts(page, (list) => list.length === 0)).length === 0);
    await redo(page); await redo(page);
    c = await drawn(page, (x) => x.shown.includes('[13,5,8]'));
    check('redo brings it back, with its name and what it draws', !!c && c.name === 'Nodes' && c.shown.includes('[13,5,8]') && (await savedCharts(page, (list) => list.length === 1)).length === 1, J(c));
    await load();
    await page.waitForSelector('[data-testid="sheet-chart-canvas"]', { timeout: 30000 });
    c = await drawn(page, (x) => x.painted > 20);
    check('after a reload the chart is there again, drawn from the sheet as it is', !!c && c.name === 'Nodes' && c.range === 'A1:B4' && c.shown.includes('[13,5,8]') && c.x === 'Cluster' && (await layout(page)).docked === 'true', J(c));

    stage = 'A: rename';
    await cardEl(page).locator('[data-testid="sheet-chart-title"]').dblclick(); await sleep(250);
    const renameField = cardEl(page).locator('[data-testid="sheet-chart-rename"]');
    check('a double click on the heading renames it in place: a field with the name, selected, named "Chart name"', await renameField.count() === 1 && await renameField.inputValue() === 'Nodes' && await renameField.getAttribute('aria-label') === 'Chart name' && await renameField.evaluate((el) => document.activeElement === el && el.selectionStart === 0 && el.selectionEnd === el.value.length && el.maxLength === 100));
    await page.keyboard.type('Nodes per cluster'); await page.keyboard.press('Enter'); await sleep(300);
    c = await card(page);
    kept = await savedCharts(page, (list) => list[0] && list[0].title === 'Nodes per cluster');
    check('Enter saves the name: the heading, the card\'s and the picture\'s accessible name, and the record', c.heading === 'Nodes per cluster' && c.group === 'Chart: Nodes per cluster' && /^Nodes per cluster: Bar chart of Nodes/.test(c.label) && kept[0].title === 'Nodes per cluster' && await renameField.count() === 0, J([c.heading, c.group, c.label, kept]));
    await cardEl(page).locator('[data-testid="sheet-chart-title"]').dblclick(); await sleep(200);
    await page.keyboard.type('Thrown away'); await page.keyboard.press('Escape'); await sleep(300);
    check('Escape leaves the name as it was', (await card(page)).heading === 'Nodes per cluster' && await renameField.count() === 0 && (await savedCharts(page, () => true))[0].title === 'Nodes per cluster');
    await menu(page, 0);
    const entries = await menuTexts(page);
    check('the card\'s menu: Rename, Chart settings, Select its cells, Download PNG, Delete chart', J(entries.map((e) => e.text)) === J(['Rename', 'Chart settings', 'Select its cells', 'Download PNG', 'Delete chart']) && entries.every((e) => !e.disabled), J(entries));
    await item(page, 'sheet-chart-menu-rename').click(); await sleep(300);
    await page.keyboard.type('Fleet'); await page.keyboard.press('Enter'); await sleep(300);
    check('Rename from the menu renames it the same way', (await card(page)).heading === 'Fleet' && (await savedCharts(page, (list) => list[0].title === 'Fleet'))[0].title === 'Fleet');
    await cardEl(page).locator('[data-testid="sheet-chart-title"]').focus(); await page.keyboard.press('F2'); await sleep(200);
    check('...and F2 with the focus on the heading (the keyboard\'s way)', await renameField.count() === 1);
    await page.keyboard.press('Escape'); await sleep(200);
    await undo(page);
    check('a rename is one undo step: the name before it is back', (await card(page)).heading === 'Nodes per cluster' && (await savedCharts(page, (list) => list[0].title === 'Nodes per cluster'))[0].title === 'Nodes per cluster');
    await redo(page);

    stage = 'A: settings';
    await settings(page);
    const form = cardEl(page).locator('[data-testid="sheet-chart-settings"]');
    check('the settings open in the card: Name, Type, the X and Y axis labels, Cells with "Use selection", rows added below', await form.count() === 1 && await form.getByLabel('Name').inputValue() === 'Fleet' && await form.getByLabel('X axis label').inputValue() === 'Cluster' && await form.getByLabel('Y axis label').inputValue() === 'Nodes' && await form.getByLabel('Cells', { exact: true }).inputValue() === 'A1:B4' && await form.getByRole('button', { name: 'Use selection' }).count() === 1 && await form.getByText('Include rows added below').count() === 1);
    // ("Include rows added below" is on for a new chart; taken off here - one undo step - this chart keeps to its cells)
    const growBox = form.locator('[data-testid="sheet-chart-grow"]');
    const grewAtFirst = await growBox.isChecked();
    await growBox.uncheck(); await sleep(300);
    const offKept = (await savedCharts(page, (list) => list.length === 1 && !list[0].grow))[0];
    await undo(page); await sleep(300);
    const onAgain = (await savedCharts(page, (list) => list.length === 1 && list[0].grow === 1))[0];
    await redo(page); await sleep(300);
    check('"Include rows added below" is ticked for a new chart; unticked, grow leaves the record - one undo step', grewAtFirst && !('grow' in offKept) && onAgain.grow === 1 && !(await growBox.isChecked()) && !(await savedCharts(page, (list) => !list[0].grow))[0].grow, J([grewAtFirst, offKept, onAgain]));
    await fill(page, 0, 'sheet-chart-x-label', 'Cluster name');
    c = await drawn(page, (x) => x.x === 'Cluster name');
    kept = await savedCharts(page, (list) => list[0].xLabel === 'Cluster name');
    check('the X axis label is set: on the chart and in the record', c.x === 'Cluster name' && kept[0].xLabel === 'Cluster name' && kept[0].yLabel === 'Nodes', J([c.x, kept]));
    await fill(page, 0, 'sheet-chart-y-label', '');
    c = await drawn(page, (x) => x.y === '');
    kept = await savedCharts(page, (list) => list[0].yLabel === undefined);
    check('the Y axis label is cleared: nothing is written along the axis, and the record has no such key', c.y === '' && !('yLabel' in kept[0]) && kept[0].xLabel === 'Cluster name', J([c.y, kept]));
    await undo(page);
    check('...one undo step each: the Y label is back, the X label stays', (await drawn(page, (x) => x.y === 'Nodes')).y === 'Nodes' && (await card(page)).x === 'Cluster name');
    await fill(page, 0, 'sheet-chart-title-input', 'Fleet size');
    check('the Name field of the settings renames it too', (await card(page)).heading === 'Fleet size');
    await form.getByRole('button', { name: 'Lines' }).click();
    c = await drawn(page, (x) => x.type === 'line');
    check('Lines: the chart is a line chart, in the record too', c.type === 'line' && /Line chart of Nodes/.test(c.label) && (await savedCharts(page, (list) => list[0].type === 'line'))[0].type === 'line');
    await form.getByRole('button', { name: 'Pie' }).click();
    c = await drawn(page, (x) => x.type === 'pie');
    kept = await savedCharts(page, (list) => list[0].type === 'pie');
    check('Pie: a pie of the series; it has no axes - their fields are gone, nothing is drawn along them, and the record keeps the labels', c.type === 'pie' && /Pie chart of Nodes in 3 slices/.test(c.label) && c.x === '' && c.y === '' && await form.getByLabel('X axis label').count() === 0 && await form.getByLabel('Y axis label').count() === 0 && kept[0].xLabel === 'Cluster name' && kept[0].yLabel === 'Nodes', J([c, kept]));
    await form.getByRole('button', { name: 'Bars' }).click();
    c = await drawn(page, (x) => x.type === 'bar');
    check('...back to Bars the axis labels are there again', c.x === 'Cluster name' && c.y === 'Nodes' && await form.getByLabel('X axis label').inputValue() === 'Cluster name');
    await fill(page, 0, 'sheet-chart-range-input', 'a1:c4');
    c = await drawn(page, (x) => x.series === 2);
    check('the range typed as text (a1:c4): two series now, the formula\'s result among them', c.range === 'A1:C4' && c.series === 2 && c.shown.includes('"Pods","data":[40,50,90]') && await form.getByLabel('Cells', { exact: true }).inputValue() === 'A1:C4', J(c));
    await fill(page, 0, 'sheet-chart-range-input', 'not a range');
    check('a text that is no range is said under the field and not put into the sheet', /Not a range of cells/.test(await form.textContent()) && (await card(page)).range === 'A1:C4' && await form.getByLabel('Cells', { exact: true }).getAttribute('aria-invalid') === 'true');
    await select(page, 'A1', 'B3');
    await form.getByRole('button', { name: 'Use selection' }).click(); await sleep(300);
    c = await drawn(page, (x) => x.points === 2);
    check('"Use selection" draws the selected cells', c.range === 'A1:B3' && c.points === 2 && c.series === 1 && !/Not a range/.test(await form.textContent()), J(c));
    await undo(page);
    c = await drawn(page, (x) => x.series === 2);
    check('...and its undo is the range before', c.range === 'A1:C4');
    await type(page, 'B3', '7');
    c = await drawn(page, (x) => x.shown.includes('[40,70,90]'));
    check('LIVE through a formula: B3 typed, and Pods of beta (=B3*10) is 70 in the chart', c.shown.includes('"Nodes","data":[13,7,8]') && c.shown.includes('[40,70,90]'), c.shown);
    await shot(page, 'desktop-light-settings');
    await cardEl(page).locator('[data-testid="sheet-chart-edit"]').click(); await sleep(200);
    check('the settings button closes the settings again', await form.count() === 0);

    stage = 'A: rows';
    await page.locator(`${ED} [data-testid="sheet-row-header"][data-index="2"]`).first().click({ button: 'right' }); await sleep(250);
    await item(page, 'sheet-row-menu-insert-before').click(); await sleep(400);
    c = await drawn(page, (x) => x.range === 'A1:C5');
    kept = await savedCharts(page, (list) => list[0].r2 === 4);
    check('a row inserted inside the range grows it: A1:C5, in the record too, the new row a gap', c.range === 'A1:C5' && kept[0].r2 === 4 && c.points === 4 && c.shown.includes('[13,null,7,8]'), J([c.range, c.shown, kept]));
    await undo(page);
    check('...undone, the range is A1:C4 again', (await drawn(page, (x) => x.range === 'A1:C4')).range === 'A1:C4');

    stage = 'A: a chart that grows';
    await cell(page, 'B2').click({ button: 'right' }); await sleep(250);
    check('a cell\'s menu has "New chart from selection"', (await item(page, 'sheet-cell-menu-chart').textContent()).trim() === 'New chart from selection');
    await item(page, 'sheet-cell-menu-chart').click(); await sleep(300);
    let second = await drawn(page, (x) => x.painted > 20, 1);
    kept = await savedCharts(page, (list) => list.length === 2);
    check('...with ONE cell selected it makes a chart of the table around it, named after its columns, that follows rows added below', !!second && second.range === 'A1:C4' && second.name === 'Nodes, Pods' && second.x === 'Cluster' && second.y === '' && kept[1].grow === 1 && second.series === 2, J([second, kept]));
    await type(page, 'A5', 'delta'); await type(page, 'B5', '2');
    second = await drawn(page, (x) => x.points === 4, 1);
    c = await card(page, 0);
    check('a row typed under the table is in that chart (A1:C5) - and not in the one whose "Include rows added below" was taken off', second.range === 'A1:C5' && second.points === 4 && second.shown.includes('delta') && c.range === 'A1:C4' && c.points === 3, J([second.range, second.shown, c.range]));
    // (cells that end right over filled rows are a part chosen as it is: that chart does not grow over what was left out)
    await select(page, 'A1', 'B3');
    await press(page, 'sheet-charts-add'); await sleep(400);
    const part = await savedCharts(page, (list) => list.length === 3);
    const partCard = await drawn(page, (x) => x.painted > 20, 2);
    check('a chart of cells that end right over filled rows (A1:B3, row 4 filled) keeps to them: no grow, two rows drawn', part.length === 3 && part[2].r2 === 2 && !('grow' in part[2]) && !!partCard && partCard.range === 'A1:B3' && partCard.points === 2, J([part[2], partCard && partCard.range]));
    await undo(page); await savedCharts(page, (list) => list.length === 2); await sleep(300);
    check('two charts, counted in the panel\'s heading', (await item(page, 'sheet-charts-count').textContent()).trim() === '2' && (await cards(page)).length === 2);

    stage = 'A: select the cells';
    await cell(page, 'F9').click(); await sleep(100);
    await cardEl(page, 0).locator('[data-testid="sheet-chart-canvas"]').click({ position: { x: 20, y: 20 } }); await sleep(300);
    check('a click on the chart selects its cells in the grid, and the keys are the grid\'s', await nameBox(page) === 'A1:C4' && await page.evaluate(() => document.activeElement && document.activeElement.getAttribute('data-testid')) === 'sheet-grid', await nameBox(page));
    await cell(page, 'F9').click(); await sleep(100);
    const rangeButton = cardEl(page, 1).locator('[data-testid="sheet-chart-range"]');
    await rangeButton.focus(); await page.keyboard.press('Enter'); await sleep(300);
    check('the range under a chart is a button that does the same (Enter on it), named for what it does', await nameBox(page) === 'A1:C5' && /select them in the grid/.test(await rangeButton.getAttribute('aria-label')) && (await rangeButton.textContent()).trim() === 'A1:C5');

    stage = 'A: download';
    c = await card(page, 0);
    const download = cardEl(page, 0).locator('[data-testid="sheet-chart-download"]');
    check('Download PNG is a named button the keyboard reaches', await download.getAttribute('aria-label') === 'Download PNG' && await download.evaluate((el) => el.tagName === 'BUTTON' && el.tabIndex >= 0 && !el.disabled));
    let before = await downloadCount(page);
    await download.focus(); await page.keyboard.press('Enter');
    await waitFor(async () => (await downloadCount(page)) > before);
    let got = (await downloads(page, before))[0];
    let png = got ? Buffer.from(got.base64, 'base64') : Buffer.alloc(0);
    check('...it gives a PNG named after the sheet, the tab and the chart', !!got && got.name === 'book-data-fleet-size.png' && got.type === 'image/png' && isPng(png), got ? `${got.name} ${got.type}` : 'no download');
    const picW = Math.max(c.w, 640); const picH = Math.round(c.h * (picW / c.w));
    check('...640 px wide at least in the card\'s proportions, at twice the pixels', png.length > 24 && png.readUInt32BE(16) === picW * 2 && png.readUInt32BE(20) === picH * 2, `${png.length > 24 ? png.readUInt32BE(16) : 0}x${png.length > 24 ? png.readUInt32BE(20) : 0} for ${c.w}x${c.h}`);
    // (the axis labels are part of the picture: the same chart without them is another picture)
    const labelled = got ? got.base64 : '';
    await settings(page, 0); await fill(page, 0, 'sheet-chart-x-label', ''); await fill(page, 0, 'sheet-chart-y-label', '');
    await drawn(page, (x) => x.x === '' && x.y === '');
    before = await downloadCount(page);
    await download.click(); await waitFor(async () => (await downloadCount(page)) > before);
    got = (await downloads(page, before))[0];
    check('the axis labels are in the picture: without them the PNG is another one', !!got && got.base64 !== labelled && got.base64.length > 100);
    await undo(page); await undo(page);
    check('...(the labels put back by two undos)', (await drawn(page, (x) => x.x === 'Cluster name' && x.y === 'Nodes')).y === 'Nodes');
    await cardEl(page, 0).locator('[data-testid="sheet-chart-edit"]').click(); await sleep(200);
    before = await downloadCount(page);
    await menu(page, 1, 'download'); await waitFor(async () => (await downloadCount(page)) > before);
    got = (await downloads(page, before))[0];
    check('Download PNG from the menu of the second chart: its own name in the file\'s', !!got && got.name === 'book-data-nodes-pods.png' && isPng(Buffer.from(got.base64, 'base64')), got ? got.name : 'no download');

    stage = 'A: the theme';
    const drawsBefore = (await cards(page)).map((x) => x.draws);
    await page.evaluate(() => document.documentElement.setAttribute('data-dark-variant', 'test'));
    await waitFor(async () => (await cards(page)).every((x, i) => x.draws > drawsBefore[i]));
    check('the theme changing draws the charts again (their colours are read from the page)', (await cards(page)).every((x, i) => x.draws > drawsBefore[i] && x.painted > 20), J([(await cards(page)).map((x) => x.draws), drawsBefore]));
    await page.evaluate(() => document.documentElement.removeAttribute('data-dark-variant')); await sleep(300);
    await shot(page, 'desktop-light-two-charts');

    stage = 'A: fold, hide, resize';
    const foldButton = cardEl(page, 1).locator('[data-testid="sheet-chart-fold"]');
    await foldButton.click(); await sleep(250);
    second = await card(page, 1);
    check('the chevron folds a card: its heading stays, the picture goes, the button says so', second.folded && second.heading === 'Nodes, Pods' && second.type === null && await foldButton.getAttribute('aria-expanded') === 'false' && (await card(page, 0)).folded === false, J(second));
    check('...folding is not a change of the sheet (no undo step for it)', (await savedCharts(page, () => true)).length === 2 && (await card(page, 0)).x === 'Cluster name');
    const handle = page.locator(`${ED} [data-testid="sheet-charts-column"] [role="separator"]`);
    const width0 = (await layout(page)).panel.width;
    await handle.focus(); await page.keyboard.press('ArrowLeft'); await page.keyboard.press('ArrowLeft'); await sleep(300);
    const width1 = (await layout(page)).panel.width;
    check('the panel\'s handle is the app\'s separator: the arrow keys resize the panel in steps', await handle.getAttribute('aria-orientation') === 'vertical' && width1 === width0 + 32, `${width0} -> ${width1}`);
    // (dragged with the pointer too)
    { const b = await handle.boundingBox(); const x = b.x + b.width / 2; const y = b.y + b.height / 2; await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x - 20, y + 4, { steps: 3 }); await page.mouse.move(x - 40, y + 8, { steps: 3 }); await page.mouse.up(); await sleep(300); }
    const width2 = (await layout(page)).panel.width;
    check('...and the pointer drags it: 40 px to the left is 40 px wider; the grid gives the room', Math.abs(width2 - (width1 + 40)) <= 2 && (await layout(page)).grid.width < wide - width2 + 2, `${width1} -> ${width2}`);
    // (more charts than fit: the list scrolls inside the panel)
    await page.setViewportSize({ width: 1600, height: 560 }); await sleep(400);
    const scroll = await page.evaluate(() => { const list = Array.from(document.querySelectorAll('[data-testid="sheet-charts-list"]')).find((el) => el.offsetParent !== null); const cardsIn = list.querySelectorAll('[data-testid="sheet-chart"]'); const lastCard = cardsIn[cardsIn.length - 1]; const box = list.getBoundingClientRect(); const before = lastCard.getBoundingClientRect().bottom <= box.bottom; list.scrollTop = list.scrollHeight; const after = lastCard.getBoundingClientRect().bottom <= box.bottom + 1; return { overflow: getComputedStyle(list).overflowY, scrolls: list.scrollHeight > list.clientHeight + 1, before, after, top: list.scrollTop, page: document.documentElement.scrollHeight <= window.innerHeight }; });
    check('more charts than the panel is high: its list scrolls (its own scrollbar - the page does not), and the last chart is reached', scroll.overflow === 'auto' && scroll.scrolls && !scroll.before && scroll.after && scroll.top > 0 && scroll.page, J(scroll));
    await page.setViewportSize({ width: 1600, height: 900 }); await sleep(400);
    await press(page, 'sheet-charts-close'); await sleep(300);
    at = await layout(page);
    check('"Hide charts" closes the panel: the grid has the whole width again, the charts stay in the sheet, and the toolbar\'s button is off', at.panel === null && at.grid.width === wide && (await savedCharts(page, () => true)).length === 2 && await toggle.getAttribute('aria-pressed') === 'false', J(at));
    await load();
    check('hidden is remembered over a reload', await item(page, 'sheet-charts').count() === 0 && await toggle.getAttribute('aria-pressed') === 'false');
    await toggle.click();
    await page.waitForSelector('[data-testid="sheet-chart-canvas"]', { timeout: 30000 }); await sleep(400);
    at = await layout(page);
    second = await card(page, 1);
    check('the toolbar\'s button shows it again - as wide as it was left, the folded chart still folded', at.panel.width === width2 && second.folded === true && (await card(page, 0)).folded === false && await toggle.getAttribute('aria-pressed') === 'true', J([at.panel, second.folded]));
    await cardEl(page, 1).locator('[data-testid="sheet-chart-fold"]').click();
    second = await drawn(page, (x) => x.painted > 20, 1);
    check('...unfolded, it is drawn from the sheet as it is now', !second.folded && second.points === 4 && second.shown.includes('delta'));

    stage = 'A: delete';
    await menu(page, 1, 'delete');
    kept = await savedCharts(page, (list) => list.length === 1);
    check('Delete chart from the menu takes it out of the panel and the record', (await cards(page)).length === 1 && kept.length === 1 && kept[0].title === 'Fleet size');
    await undo(page);
    check('...and undo brings it back, name and all', (await cards(page)).length === 2 && (await card(page, 1)).name === 'Nodes, Pods' && (await savedCharts(page, (list) => list.length === 2)).length === 2);
    await cell(page, 'A1').click(); await sleep(100);
    await cardEl(page, 0).locator('[data-testid="sheet-chart-fold"]').focus();
    await page.keyboard.press(`${MOD}+Shift+z`); await sleep(300);
    const redone = (await cards(page)).length;
    await cardEl(page, 0).locator('[data-testid="sheet-chart-fold"]').focus();
    await page.keyboard.press(`${MOD}+z`); await sleep(300);
    check('Cmd/Ctrl+Shift+Z and Cmd/Ctrl+Z with the focus in the panel are the sheet\'s redo and undo', redone === 1 && (await cards(page)).length === 2, String(redone));
    // a chart whose rows are all deleted goes with them, and the app says so
    await menu(page, 0, 'settings'); await fill(page, 0, 'sheet-chart-range-input', 'B2:B3'); await sleep(200);
    await select(page, 'A2'); await page.locator(`${ED} [data-testid="sheet-row-header"][data-index="1"]`).first().click(); await page.locator(`${ED} [data-testid="sheet-row-header"][data-index="2"]`).first().click({ modifiers: ['Shift'] });
    await page.locator(`${ED} [data-testid="sheet-row-header"][data-index="1"]`).first().click({ button: 'right' }); await sleep(250);
    await item(page, 'sheet-row-menu-delete').click(); await sleep(500);
    kept = await savedCharts(page, (list) => list.length === 1);
    check('rows deleted that hold a chart\'s whole range: that chart goes with them, the other shrinks', kept.length === 1 && kept[0].title === 'Nodes, Pods' && (await cards(page)).length === 1 && (await card(page, 0)).range === 'A1:C3', J([kept, await cards(page)]));
    check('...and a message says so', /A chart was deleted with its cells\. Undo brings it back\./.test(await messages(page)));
    await undo(page);
    check('...undo brings back the rows and the chart', (await cards(page)).length === 2 && (await card(page, 0)).range === 'B2:B3' && (await savedCharts(page, (list) => list.length === 2)).length === 2);
    check('no page error on the desktop', errors.length === 0, errors.join(' | '));
    await context.close();
  }

  // (dark, for the screenshots: the charts of a sheet that came with them)
  {
    stage = 'A: dark';
    const { context, page, errors } = await openApp({ open: 'Charted', scheme: 'dark' });
    await page.waitForSelector('[data-testid="sheet-chart-canvas"]', { timeout: 30000 });
    const list = await waitFor(async () => { const l = await cards(page); return l.length === 2 && l.every((x) => x.painted > 20) ? l : null; });
    check('a sheet that comes with charts shows them when it opens, in Dark too: bars of two series with a legend, and a pie', !!list && list[0].name === 'Capacity' && list[0].series === 2 && list[0].x === 'Cluster' && list[1].type === 'pie' && list[1].name === 'Share of nodes', J(list));
    await shot(page, 'desktop-dark-two-charts');
    check('no page error in Dark', errors.length === 0, errors.join(' | '));
    await context.close();
  }

  // =================================================================================================================
  // B. Read-only
  // =================================================================================================================
  {
    stage = 'B: read-only';
    const { context, page, errors } = await openApp({ open: 'Locked book' });
    await page.waitForSelector('[data-testid="sheet-chart-canvas"]', { timeout: 30000 });
    const list = await waitFor(async () => { const l = await cards(page); return l.length === 2 && l.every((x) => x.painted > 20) ? l : null; });
    check('[read-only] a locked sheet shows its charts, drawn', !!list && list[0].name === 'Capacity' && list[1].name === 'Share of nodes', J(list));
    check('[read-only] ...no settings button on a card, no "new chart" in the panel; the toolbar\'s Charts still shows and hides it', await item(page, 'sheet-chart-edit').count() === 0 && await item(page, 'sheet-charts-add').count() === 0 && await page.locator(`${ED} [data-testid="sheet-charts-button"]`).isEnabled());
    await cell(page, 'B2').click({ button: 'right' }); await sleep(250);
    check('[read-only] ..."New chart from selection" of a cell\'s menu is disabled', await item(page, 'sheet-cell-menu-chart').isDisabled());
    await page.keyboard.press('Escape'); await sleep(200);
    await cardEl(page, 0).locator('[data-testid="sheet-chart-title"]').dblclick(); await sleep(250);
    check('[read-only] ...a double click on the heading renames nothing', await item(page, 'sheet-chart-rename').count() === 0);
    await menu(page, 0);
    const entries = await menuTexts(page);
    check('[read-only] ...the menu\'s Rename, Chart settings and Delete chart are disabled; Select its cells and Download PNG are not', J(entries.map((e) => e.disabled)) === J([true, true, false, false, true]), J(entries));
    await item(page, 'sheet-chart-menu-select').click(); await sleep(300);
    check('[read-only] ...its cells are selected from the menu', await nameBox(page) === 'A1:C4');
    const before = await downloadCount(page);
    await cardEl(page, 0).locator('[data-testid="sheet-chart-download"]').click();
    await waitFor(async () => (await downloadCount(page)) > before);
    const got = (await downloads(page, before))[0];
    check('[read-only] ...Download PNG works', !!got && got.name === 'locked-book-data-capacity.png' && isPng(Buffer.from(got.base64, 'base64')), got ? got.name : 'no download');
    await cardEl(page, 1).locator('[data-testid="sheet-chart-fold"]').click(); await sleep(200);
    check('[read-only] ...a card folds (that is the reader\'s, not the sheet\'s), and the record is as it was', (await card(page, 1)).folded === true && await record(page, 'Locked book') === WITH_CHARTS);
    check('[read-only] no page error', errors.length === 0, errors.join(' | '));
    await context.close();
  }

  // =================================================================================================================
  // C. A phone
  // =================================================================================================================
  // (the same sheet, the same charts, the list at its top, in both themes: the pictures compare one to one)
  const phoneFit = (page) => page.evaluate(() => {
    const panel = Array.from(document.querySelectorAll('[data-testid="sheet-charts"]')).find((el) => el.offsetParent !== null);
    const list = panel.querySelector('[data-testid="sheet-charts-list"]'); const head = list.previousElementSibling.getBoundingClientRect();
    const first = list.querySelector('[data-testid="sheet-chart"]').getBoundingClientRect(); const canvas = list.querySelector('[data-testid="sheet-chart-canvas"]').getBoundingClientRect(); const box = list.getBoundingClientRect();
    return { gap: Math.round((first.top - head.bottom) * 100) / 100, scrollTop: list.scrollTop, canvasBottom: Math.round(canvas.bottom), listBottom: Math.round(box.bottom), canvasHeight: Math.round(canvas.height), share: panel.style.height };
  });
  const gaps = {};
  for (const scheme of ['light', 'dark']) {
    stage = `C: phone ${scheme} at rest`;
    const { context, page } = await openApp({ device: { ...pw.devices['iPhone 14 Pro'], defaultBrowserType: 'chromium' }, open: 'Charted', scheme });
    await page.waitForSelector('[data-testid="sheet-chart-canvas"]', { timeout: 30000 });
    await drawn(page, (x) => x.painted > 20);
    const fit = await phoneFit(page); gaps[scheme] = fit.gap;
    check(`[phone ${scheme}] the first chart is read without scrolling: the whole drawing - legend, bars, the names under them - is over the panel's lower edge, the list at its top`, fit.scrollTop === 0 && fit.canvasBottom <= fit.listBottom && fit.canvasHeight >= 140, J(fit));
    await shot(page, `phone-${scheme}`);
    await context.close();
  }
  check('[phone] the space between the panel\'s heading and the first card is the same in light and dark (the list\'s padding)', gaps.light === gaps.dark && gaps.light >= 8 && gaps.light <= 16, J(gaps));
  for (const scheme of ['light', 'dark']) {
    stage = `C: phone ${scheme}`;
    const { context, page, errors } = await openApp({ device: { ...pw.devices['iPhone 14 Pro'], defaultBrowserType: 'chromium' }, open: scheme === 'light' ? 'Book' : 'Charted', scheme });
    const more = async (id) => { await page.locator(`${ED} [data-testid="sheet-more"]`).tap(); await sleep(350); if (id) { await page.locator(`[data-testid="sheet-more-menu"] [data-menu-item="${id}"], [data-testid="sheet-more-menu"] [data-testid$="-${id}"]`).first().tap(); await sleep(400); } };
    if (scheme === 'light') {
      await more(null);
      const ids = await page.evaluate(() => Array.from(document.querySelectorAll('[data-testid="sheet-more-menu"] [role^="menuitem"]')).map((el) => el.textContent.trim()));
      check('[phone] More has ONE entry for the charts: "Charts"', ids.filter((t) => /chart/i.test(t)).join() === 'Charts', J(ids));
      await page.getByRole('menuitem', { name: 'Charts', exact: true }).tap(); await sleep(400);
      await page.waitForSelector('[data-testid="sheet-charts-new"]', { timeout: 30000 });
      check('[phone] ...it opens the panel under the grid - no dialog - with "New chart from selection"', await page.locator('.sc-modal-panel').count() === 0 && (await layout(page)).docked === 'false');
      await item(page, 'sheet-charts-new').tap(); await sleep(400);
      await page.waitForSelector('[data-testid="sheet-chart-canvas"]', { timeout: 30000 });
    } else await page.waitForSelector('[data-testid="sheet-chart-canvas"]', { timeout: 30000 });
    const c = await drawn(page, (x) => x.painted > 20);
    const at = await layout(page);
    check(`[phone ${scheme}] the charts are UNDER the grid, over the sheet's tabs, inside the window: nothing is wider than the screen`, at.docked === 'false' && at.panel.top >= at.grid.bottom - 1 && at.panel.bottom <= at.tabs.top + 1 && at.panel.left >= 0 && at.panel.right <= at.inner && at.page <= at.inner && at.grid.height > 120 && c.w > 200 && c.w <= at.inner, J([at, c.w]));
    check(`[phone ${scheme}] ...the chart is drawn, with its name`, c.painted > 20 && (scheme === 'light' ? c.name === 'Nodes, Pods' && c.range === 'A1:C4' : c.name === 'Capacity'), J(c));
    const made = await phoneFit(page);
    if (scheme === 'light') check('[phone] a chart just made is brought into view with the same space over its card as the first card of a list never scrolled', made.gap === gaps.light, J([made, gaps]));
    if (scheme === 'light') {
      const kept = await savedCharts(page, (list) => list.length === 1);
      check('[phone] ...and kept in the record (the table around the cell, following rows added below)', kept.length === 1 && kept[0].grow === 1 && kept[0].title === 'Nodes, Pods');
      const before = await downloadCount(page);
      await cardEl(page, 0).locator('[data-testid="sheet-chart-download"]').tap();
      await waitFor(async () => (await downloadCount(page)) > before);
      const got = (await downloads(page, before))[0];
      check('[phone] a tap on Download PNG gives the PNG', !!got && got.name === 'book-data-nodes-pods.png' && isPng(Buffer.from(got.base64, 'base64')), got ? got.name : 'no download');
      await cardEl(page, 0).locator('[data-testid="sheet-chart-menu-button"]').tap(); await sleep(300);
      await item(page, 'sheet-chart-menu-rename').tap(); await sleep(300);
      await page.locator('[data-testid="sheet-chart-rename"]').fill('On the phone'); await page.keyboard.press('Enter'); await sleep(300);
      check('[phone] Rename from the card\'s menu', (await card(page)).heading === 'On the phone' && (await savedCharts(page, (list) => list[0].title === 'On the phone'))[0].title === 'On the phone');
      // (its height is the reader's: the handle at its top edge)
      const grip = page.locator('[data-testid="sheet-charts-resize"]');
      const h0 = (await layout(page)).panel.height;
      await grip.focus(); await page.keyboard.press('ArrowUp'); await page.keyboard.press('ArrowUp'); await sleep(300);
      const h1 = (await layout(page)).panel.height;
      { const b = await grip.boundingBox(); await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await page.mouse.down(); await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2 + 80, { steps: 4 }); await page.mouse.up(); await sleep(300); }
      const h2 = (await layout(page)).panel.height;
      const sized = await layout(page);
      check('[phone] the handle at the panel\'s top edge resizes it: the arrow keys make it higher, a drag down lower; it stays between the grid and the tabs, and is remembered', await grip.getAttribute('role') === 'separator' && await grip.getAttribute('aria-orientation') === 'horizontal' && h1 > h0 + 20 && h2 < h1 - 40 && sized.panel.top >= sized.grid.bottom - 1 && sized.panel.bottom <= sized.tabs.top + 1 && sized.grid.height > 80 && Number(await page.evaluate(() => localStorage.getItem('sheetChartsHeight'))) > 0, `${h0} ${h1} ${h2}`);
      const listBox = await page.evaluate(() => { const list = Array.from(document.querySelectorAll('[data-testid="sheet-charts-list"]')).find((el) => el.offsetParent !== null); return { overflow: getComputedStyle(list).overflowY, scrolls: list.scrollHeight > list.clientHeight }; });
      check('[phone] ...the cards scroll inside the panel', listBox.overflow === 'auto', J(listBox));
      await more(null);
      await page.getByRole('menuitem', { name: 'Hide charts' }).tap(); await sleep(400);
      const hidden = await layout(page);
      check('[phone] More > Hide charts gives the grid the room back; More then has "Charts (1)"', hidden.panel === null && hidden.grid.height > at.grid.height, J(hidden));
      await more(null);
      await page.getByRole('menuitem', { name: 'Charts (1)' }).tap(); await sleep(500);
      check('[phone] ...and shows them again', (await layout(page)).panel !== null);
    }
    check(`[phone ${scheme}] no page error`, errors.length === 0, errors.join(' | '));
    await context.close();
  }

  // =================================================================================================================
  // D. The panel opens and closes with the app's panel motion - and at once under Reduce motion
  // =================================================================================================================
  // (what moves, read two frames after `click` was clicked - in the page, so nothing of the motion is missed)
  const moving = (page, click) => page.evaluate(async (click) => {
    const visible = (list) => Array.from(list).find((el) => el.offsetParent !== null) || null;
    const frame = () => new Promise((r) => requestAnimationFrame(() => r()));
    if (click) { visible(document.querySelectorAll(click)).click(); await frame(); await frame(); }
    const body = visible(document.querySelectorAll('[data-testid="sheet-body"]'));
    const ghost = body.querySelector(':scope > .sc-panel-ghost');
    const section = body.querySelector('[data-testid="sheet-charts"]');
    const mover = body.querySelector(':scope > [data-testid="sheet-charts-column"]') || (section && section.dataset.docked === 'false' ? section : null);
    const gs = ghost ? getComputedStyle(ghost) : null; const ms = mover ? getComputedStyle(mover) : null;
    const grid = body.firstElementChild.getBoundingClientRect(); const root = getComputedStyle(document.documentElement);
    const canvas = section ? section.querySelector('[data-testid="sheet-chart-canvas"]') : null;
    return {
      ghost: ghost ? { side: ghost.dataset.side, property: gs.transitionProperty, duration: gs.transitionDuration, ease: gs.transitionTimingFunction, w: Math.round(ghost.getBoundingClientRect().width), h: Math.round(ghost.getBoundingClientRect().height) } : null,
      mover: mover ? { motion: mover.getAttribute('data-motion'), animation: ms.animationName, duration: ms.animationDuration, ease: ms.animationTimingFunction, w: mover.offsetWidth, h: mover.offsetHeight } : null,
      grid: { w: Math.round(grid.width), h: Math.round(grid.height) }, body: { w: body.clientWidth, h: body.clientHeight },
      token: root.getPropertyValue('--motion-panel-duration').trim(), tokenEase: root.getPropertyValue('--motion-panel-ease').trim(), reduced: document.documentElement.classList.contains('ra-reduce-motion'),
      draws: canvas ? Number(canvas.dataset.draws) : null, page: document.documentElement.scrollHeight <= window.innerHeight && document.documentElement.scrollWidth <= window.innerWidth,
    };
  }, click);
  const settled = async (page) => { await page.waitForFunction(() => !document.querySelector('[data-testid="sheet-body"] > .sc-panel-ghost, [data-testid="sheet-body"] [data-motion]'), null, { timeout: 5000 }).catch(() => {}); await sleep(250); };
  const setAids = (page, patch) => page.evaluate(async (patch) => { const m = await import('/src/utils/readingAids.js'); m.saveReadingAids(patch); }, patch);
  for (const where of ['desktop', 'phone']) {
    stage = `D: motion ${where}`;
    const phone = where === 'phone';
    const { context, page, errors } = await openApp({ device: phone ? { ...pw.devices['iPhone 14 Pro'], defaultBrowserType: 'chromium' } : null, open: 'Charted', motion: true });
    await page.waitForSelector('[data-testid="sheet-chart-canvas"]', { timeout: 30000 });
    await drawn(page, (x) => x.painted > 20); await sleep(400);
    const size = phone ? 'h' : 'w'; const side = phone ? 'bottom' : 'right'; const name = phone ? 'sc-panel-in-bottom' : 'sc-panel-in-right';
    // (the phone has the Charts entry in More: the menu is opened first, then its entry is clicked)
    const open = async () => { if (!phone) return moving(page, '[data-testid="sheet-charts-button"]'); await page.locator(`${ED} [data-testid="sheet-more"]`).tap(); await sleep(350); return moving(page, '[data-testid="sheet-more-menu"] [data-menu-item="charts"]'); };
    const close = () => moving(page, '[data-testid="sheet-charts-close"]');
    const rest = await moving(page, null);
    check(`[motion ${where}] a sheet that opens WITH its charts shows the panel in place: nothing slides; the app's panel tokens are 300 ms and its easing`, !!rest.mover && rest.mover.motion === null && rest.ghost === null && rest.token === '300ms' && rest.tokenEase === 'cubic-bezier(0.4, 0, 0.2, 1)' && !rest.reduced, J(rest));
    let out = await close();
    check(`[motion ${where}] closed, its content goes at once and a stand-in of its room closes over the app's panel duration and easing (${phone ? 'height' : 'width'}), from the panel's size`, out.mover === null && !!out.ghost && out.ghost.side === side && out.ghost.property === (phone ? 'height' : 'width') && out.ghost.duration === '0.3s' && out.ghost.ease === 'cubic-bezier(0.4, 0, 0.2, 1)' && out.ghost[size] > 0 && out.ghost[size] <= rest.mover[size] && out.grid[size] < rest.body[size], J(out));
    await settled(page);
    let done = await moving(page, null);
    check(`[motion ${where}] ...ended, the stand-in is gone and the grid has all the room`, done.ghost === null && done.mover === null && Math.abs(done.grid[size] - done.body[size]) <= 1 && done.page, J(done));
    let into = await open();
    check(`[motion ${where}] opened, it slides in by the app's panel animation (${name}, 300 ms, the same easing) at its FULL size from the first frame - its charts are laid out once`, !!into.mover && into.mover.motion === 'in' && into.mover.animation === name && into.mover.duration === '0.3s' && into.mover.ease === 'cubic-bezier(0.4, 0, 0.2, 1)' && into.mover[size] === rest.mover[size] && into.grid[size] > rest.grid[size], J(into));
    await settled(page);
    await drawn(page, (x) => x.painted > 20);
    done = await moving(page, null);
    check(`[motion ${where}] ...ended, the panel is the size it was, the grid beside it as before, and each chart was drawn as often as one that came with its sheet - made once, not again on the frames of the motion`, done.mover.motion === null && done.mover.w === rest.mover.w && done.mover.h === rest.mover.h && done.grid.w === rest.grid.w && done.grid.h === rest.grid.h && done.draws === rest.draws && done.draws <= 2 && done.page, J([done, rest.mover, rest.grid, rest.draws]));
    // (closed and opened again before the closing has ended: it carries on, and ends at its size)
    await close(); into = await open(); await settled(page);
    done = await moving(page, null);
    check(`[motion ${where}] opened again while it was still closing: it ends at its size, nothing left behind`, done.ghost === null && done.mover.motion === null && done.mover[size] === rest.mover[size] && done.grid[size] === rest.grid[size], J([into, done]));

    for (const [how, set] of [['Settings > Accessibility > Reduce motion: On', async () => { await setAids(page, { reduceMotion: 'on' }); }], ['the system asking for less motion (Follow system)', async () => { await setAids(page, { reduceMotion: 'system' }); await page.emulateMedia({ reducedMotion: 'reduce' }); }]]) {
      await set(); await sleep(400);
      out = await close();
      const closedNow = out.reduced && out.token === '0ms' && out.ghost === null && out.mover === null && Math.abs(out.grid[size] - out.body[size]) <= 1;
      into = await open();
      check(`[motion ${where}] ${how}: closing and opening are at once - no stand-in, no animation (none), the token 0 ms - and the sizes are the same`, closedNow && into.reduced && into.token === '0ms' && !!into.mover && into.mover.motion === null && into.mover.animation === 'none' && into.ghost === null && into.mover[size] === rest.mover[size] && into.grid[size] === rest.grid[size], J([out, into]));
      await setAids(page, { reduceMotion: 'off' }); await sleep(300);
    }
    out = await close();
    check(`[motion ${where}] Reduce motion: Off keeps the motion, the system asking for less or not`, !!out.ghost && out.ghost.duration === '0.3s' && !out.reduced, J(out));
    await settled(page);
    check(`[motion ${where}] no page error`, errors.length === 0, errors.join(' | '));
    await context.close();
  }
} catch (e) {
  check(`the test ran to its end (stage: ${stage})`, false, String(e && e.stack ? e.stack : e).slice(0, 900));
}

await stop();
console.log(`\n${failed === 0 ? 'ALL PASSED' : `${failed} FAILED`}`);
process.exit(failed ? 1 : 0);
