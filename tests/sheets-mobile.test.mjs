/**
 * A Sheet on a phone (the browser build's phone layout: src/contexts/MobileContext.jsx, the sidebar drawer, the
 * page header of TabBar, the bottom bar): Chromium with the iPhone 14 Pro descriptor (393x852, touch) and at 375 px,
 * on the Vite dev server - a throwaway profile, no backend, the clipboard and downloads replaced by stand-ins of
 * the page (the machine's clipboard is never touched, nothing is saved). Invented data only.
 *
 *   - with nothing open the phone offers New Document AND New Sheet; New Sheet opens a sheet under the phone's
 *     header (its title, "General · Sheet"); the sidebar drawer lists the sheet beside the documents, its + menu
 *     has New Sheet, and a tap on a sheet in the drawer opens it (the drawer closes; the header's sidebar button
 *     brings the list back - the way back from a document);
 *   - the page never scrolls sideways and stays inside the window; the viewport allows pinch-zoom (no
 *     user-scalable=no / maximum-scale) and the grid takes both pan directions and the pinch (touch-action);
 *   - the toolbar is the editor toolbar's phone form: one row, a few buttons and "More" - the same button size as a
 *     document's toolbar on the phone - and "More" (the editor's ToolbarMenu) holds everything else: Cut / Copy / Paste /
 *     Clear, Chart, Import CSV, Export CSV, the text and number formats with Wrap text, Align, Borders, Create
 *     filter, Sort (Export XLSX is in the sheet's menu in the drawer); the
 *     menu stays inside the window and above the bottom bar;
 *   - the grid scrolls inside itself in both directions (a touch swipe: the compositor's scroll gesture), the
 *     column letters stay at the top and the row numbers at the left, and it stays windowed (a 20,000-row sheet
 *     has a few hundred cells in the page, at the end too);
 *   - a tap selects a cell; a tap on the active cell (the second tap of a double tap) edits it in a 16 px field
 *     (no zoom on focus); the keys commit; a tap on the formula bar edits there, its colours drawn at the field's
 *     size; "Edit cell" on the toolbar edits too;
 *   - "Select a range" on the toolbar: the next cell tapped ends the range (a finger has no Shift, and a drag
 *     scrolls); the cell's menu (the contextmenu a long press makes where the system does) has Edit, Cut, Copy, Paste,
 *     Clear, and Copy puts tab-separated text on the (stand-in) clipboard;
 *   - rows are a finger high (>= 36 px); the sheet's tabs and "New tab" are >= 32 px, above the bottom bar and
 *     hit by a tap; a second tab is added and switched to;
 *   - More > Chart opens the chart inside the window; Download PNG is tapped and gives the PNG named after the
 *     sheet and tab; More > Export CSV gives the file; More > Import CSV opens the import dialog inside the window;
 *   - under a sheet the phone shows what it shows under a document: no status bar, the floating connection
 *     indicator above the bottom bar;
 *   - what was typed is saved by the documents' own save.
 * Not covered here (no way to do it in a headless browser): the on-screen keyboard itself (the grid scrolls the
 * edited cell above it when the visual viewport shrinks - src/components/features/sheets/SheetGrid.jsx) and a real
 * pinch.
 *
 * Port SHEETS_MOBILE_TEST_PORT (5375). Run: node tests/sheets-mobile.test.mjs
 */
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { reapOnExit } from './helpers/reap.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const req = createRequire(path.join(REPO, 'package.json'));
const PORT = Number(process.env.SHEETS_MOBILE_TEST_PORT || 5375);
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail !== '' ? ' | ' + String(detail).slice(0, 900) : ''}`); if (!ok) failed++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
if (process.env.SKIP_BROWSER_TESTS) { console.log('SKIP: SKIP_BROWSER_TESTS is set'); process.exit(0); }
let pw;
try { pw = req('playwright-core'); } catch { console.log('SKIP: playwright-core is not installed'); process.exit(0); }
const portFree = (port) => new Promise((resolve) => { const s = createServer(); s.once('error', () => resolve(false)); s.listen(port, '127.0.0.1', () => s.close(() => resolve(true))); });
if (!(await portFree(PORT))) { console.log(`SKIP: port ${PORT} is busy (SHEETS_MOBILE_TEST_PORT)`); process.exit(0); }
let browser;
try { browser = await pw.chromium.launch(); } catch (e) { console.log(`SKIP: Chromium could not start (${String(e.message).split('\n')[0]})`); process.exit(0); }
const vite = reapOnExit(spawn(process.execPath, [path.join(REPO, 'node_modules', 'vite', 'bin', 'vite.js'), '--port', String(PORT), '--strictPort'], { cwd: REPO, stdio: 'ignore' }));
const URL_ = `http://localhost:${PORT}/`;
let ready = false;
for (let i = 0; i < 240 && !ready; i++) { try { ready = (await fetch(URL_)).ok; } catch { await sleep(250); } }
const stop = async () => { try { await browser.close(); } catch { /* gone */ } try { vite.kill('SIGTERM'); } catch { /* gone */ } };
if (!ready) { console.log('SKIP: the Vite dev server did not come up'); await stop(); process.exit(0); }

const model = await import(path.join(REPO, 'src/utils/sheets/model.js'));

/** Before the app's scripts: the clipboard and downloads are objects of the page. */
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
const dismiss = async (page) => { for (let i = 0; i < 6; i++) { const b = page.getByRole('button', { name: /^Got it!$/ }); if (await b.count()) { await b.first().tap().catch(() => {}); await sleep(300); break; } await sleep(250); } };
const waitFor = async (fn, ms = 8000) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) return v; await sleep(120); } };
const cell = (page, ref) => page.locator(`[data-testid="sheet-cell"][data-cell="${ref}"]`).first();
const shown = async (page, ref) => (await cell(page, ref).count() ? (await cell(page, ref).textContent()).trim() : null);
const nameBox = async (page) => (await page.locator('[data-testid="sheet-name-box"]').first().textContent()).trim();
const records = (page) => page.evaluate(async () => { const { db } = await import('/src/db/database.js'); return (await db.documents.toArray()).map((d) => ({ id: d.id, title: d.title, kind: d.kind, category: d.category, content: d.content })); });
const downloads = (page, from = 0) => page.evaluate(async (start) => Promise.all(window.__downloads.slice(start).map(async (d) => ({ name: d.name, type: d.blob ? d.blob.type : null, base64: d.blob ? await new Promise((resolve) => { const r = new FileReader(); r.onload = () => resolve(String(r.result).split(',')[1] || ''); r.readAsDataURL(d.blob); }) : '' }))), from);
const downloadCount = (page) => page.evaluate(() => window.__downloads.length);
/** What the page looks like: nothing wider than the window. */
const frame = (page) => page.evaluate(() => {
  const r = (el) => { if (!el) return null; const b = el.getBoundingClientRect(); return { left: Math.round(b.left), right: Math.round(b.right), top: Math.round(b.top), bottom: Math.round(b.bottom), width: Math.round(b.width), height: Math.round(b.height) }; };
  const nav = document.querySelector('.sc-mobile-nav');
  return { innerWidth: window.innerWidth, innerHeight: window.innerHeight, pageWidth: document.documentElement.scrollWidth, bodyWidth: document.body.scrollWidth, editor: r(document.querySelector('[data-testid="sheet-editor"]')), grid: r(document.querySelector('[data-testid="sheet-grid"]')), toolbar: r(document.querySelector('[data-testid="sheet-toolbar"]')), tabs: r(document.querySelector('[data-testid="sheet-tabs"]')), nav: r(nav) };
});
/** The status bar and the floating indicator, as the phone shows them. */
const statusOf = (page) => page.evaluate(() => {
  const seen = (el) => !!el && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
  const bar = document.querySelector('[data-testid="app-status-bar"]'); const corner = document.querySelector('[data-testid="status-corner"]');
  const indicator = corner ? corner.querySelector('[data-testid="connection-indicator"]') : null;
  const r = indicator ? indicator.getBoundingClientRect() : null; const nav = document.querySelector('.sc-mobile-nav');
  return { bar: seen(bar), corner: seen(corner), indicator: seen(indicator), indicators: document.querySelectorAll('[data-testid="connection-indicator"]').length, aboveNav: !!r && !!nav && r.bottom <= nav.getBoundingClientRect().top + 1, right: r ? Math.round(window.innerWidth - r.right) : null, bottom: r && nav ? Math.round(nav.getBoundingClientRect().top - r.bottom) : null, pageItems: !!document.querySelector('[data-testid="status-bar-sheet-selection"]') };
});
const hit = (page, selector) => page.evaluate((sel) => { const el = document.querySelector(sel); if (!el) return false; const b = el.getBoundingClientRect(); const at = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2); return !!at && (at === el || el.contains(at)); }, selector);
const more = async (page, id) => { await page.locator('[data-testid="sheet-more"]').tap(); await page.waitForSelector('[data-testid="sheet-more-menu"]'); const item = page.locator(`[data-testid="sheet-more-menu"] [data-menu-item="${id}"]`); await item.scrollIntoViewIfNeeded(); await item.tap(); await sleep(250); };

async function run(label, device) {
  const context = await browser.newContext({ ...device, reducedMotion: 'reduce' });
  await context.addInitScript(installStandIns);
  await context.addInitScript(() => { try { localStorage.setItem('whatsNewLastSeen', '99.0.0'); localStorage.setItem('app-theme', 'light'); localStorage.setItem('expandedDocumentCategories', JSON.stringify(['General', 'Kubernetes'])); } catch { /* storage */ } });
  await context.route('**/api/**', (r) => r.fulfill({ status: 404, json: { error: 'no backend in this test' } }));
  await context.route('**/socket.io/**', (r) => r.abort());
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => { const m = String(e.message || e); if (!/Failed to fetch|\/api\/|Load failed|ResizeObserver/.test(m)) errors.push(m); });
  const say = (name, ok, detail) => check(`[${label}] ${name}`, ok, detail);
  let stage = 'start';
  try {
    await page.goto(URL_, { waitUntil: 'load' });
    await page.waitForSelector('.sc-mobile-nav', { timeout: 60000 }); await sleep(1500);
    await dismiss(page);

    // a document toolbar's button on this phone, to compare with: one document, opened
    stage = 'a document, for its sizes';
    const big = (() => { const cells = {}; for (let r = 0; r < 20000; r++) { cells[`A${r + 1}`] = { v: `row ${r + 1}` }; cells[`B${r + 1}`] = { v: r }; } return `${JSON.stringify({ format: 'jacarium-sheet', version: 1, active: 0, tabs: [{ id: 't1', name: 'Big', rows: 20000, cols: 40, cells }] })}\n`; })();
    await page.evaluate(async (bigText) => {
      const { db } = await import('/src/db/database.js');
      await db.documents.clear();
      const now = () => new Date();
      const doc = await db.documents.add({ title: 'Runbook', content: '# Runbook\n\nRestart the pool.\n', category: 'Kubernetes', stableId: 'sid-m-doc', createdAt: now(), updatedAt: now() });
      await db.documents.add({ title: 'Big sheet', kind: 'sheet', content: bigText, category: 'Kubernetes', stableId: 'sid-m-big', createdAt: now(), updatedAt: now() });
      localStorage.setItem('documentOpenTabs', JSON.stringify([{ id: doc, title: 'Runbook', category: 'Kubernetes' }]));
      localStorage.setItem('currentDocumentId', JSON.stringify(doc));
    }, big);
    await page.reload({ waitUntil: 'load' });
    await page.waitForSelector('.sc-mobile-nav', { timeout: 60000 }); await sleep(1800);
    await dismiss(page);
    const docButton = await page.evaluate(() => { const b = document.querySelector('[data-testid="tb-bold"]'); const t = document.querySelector('.sc-editor-toolbar'); if (!b) return null; const r = b.getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height), more: !!document.querySelector('[data-testid="more-menu-button"]'), wrap: getComputedStyle(t).flexWrap }; });
    say('(a document on this phone: its toolbar is one row with "More")', !!docButton && docButton.more && docButton.wrap === 'nowrap', JSON.stringify(docButton));

    const docStatus = await statusOf(page);

    // ---- the drawer: the list, the + menu, opening a sheet ----
    stage = 'drawer';
    await page.getByRole('button', { name: 'Open sidebar' }).first().tap();
    await page.waitForSelector('[data-testid="documents-header"]', { timeout: 15000 }); await sleep(500);
    const rows = await page.evaluate(() => Array.from(document.querySelectorAll('[data-document-list="true"] [data-row-icon]')).map((el) => [el.getAttribute('data-row-icon'), el.closest('.sc-row') ? el.closest('.sc-row').textContent.trim().slice(0, 20) : '']));
    say('the drawer lists the sheet beside the document, each with its icon', rows.some((r) => r[0] === 'sheet' && /Big sheet/.test(r[1])) && rows.some((r) => r[0] === 'document' && /Runbook/.test(r[1])), JSON.stringify(rows));
    await page.locator('[data-testid="documents-header"] button[title="Add new"]').tap();
    const addItems = await page.evaluate(() => Array.from(document.querySelectorAll('[data-testid="documents-header-add-menu"] [role="menuitem"]')).map((el) => { const b = el.getBoundingClientRect(); return { text: el.textContent.trim(), inside: b.left >= 0 && b.right <= window.innerWidth && b.bottom <= window.innerHeight }; }));
    say('its + is the menu with New Document and New Sheet, inside the window', JSON.stringify(addItems.map((i) => i.text)) === JSON.stringify(['New Document', 'New Sheet']) && addItems.every((i) => i.inside), JSON.stringify(addItems));
    await page.locator('[data-testid="documents-header"] button[title="Add new"]').tap(); await sleep(250);   // (closes the menu)
    if (!(await page.locator('[data-document-list="true"] .sc-row', { hasText: 'Big sheet' }).first().isVisible().catch(() => false))) { await page.getByRole('button', { name: 'Open sidebar' }).first().tap(); await sleep(500); }
    await page.locator('[data-document-list="true"] .sc-row', { hasText: 'Big sheet' }).first().tap();
    await page.waitForSelector('[data-testid="sheet-grid"]', { timeout: 60000 });
    await waitFor(async () => (await shown(page, 'A1')) === 'row 1', 30000);
    const header = await page.evaluate(() => { const grid = document.querySelector('[data-testid="sheet-grid"]'); const at = document.elementFromPoint(window.innerWidth / 2, grid.getBoundingClientRect().top + 60); const toolbar = document.querySelector('[data-testid="sheet-toolbar"]').getBoundingClientRect(); const over = Array.from(document.querySelectorAll('body *')).filter((el) => el.children.length === 0 && el.getClientRects().length && el.getBoundingClientRect().bottom <= toolbar.top + 1).map((el) => el.textContent.trim()).filter(Boolean); return { title: over.join(' | '), gridOnTop: !!at && grid.contains(at), sidebarButton: !!Array.from(document.querySelectorAll('button')).find((b) => b.getAttribute('aria-label') === 'Open sidebar' && b.offsetParent) }; });
    say('a tap on the sheet opens it: the drawer is gone, the phone\'s header names it "Kubernetes · Sheet" and keeps the sidebar button (the way back to the list)', /Big sheet/.test(header.title || '') && /Kubernetes · Sheet/.test(header.title || '') && header.gridOnTop && header.sidebarButton, JSON.stringify(header));

    // ---- the frame ----
    stage = 'frame';
    const sheetStatus = await statusOf(page);
    say('the phone shows under a sheet exactly what it shows under a document: no status bar, the floating connection indicator in its corner above the bottom bar (once)', JSON.stringify(sheetStatus) === JSON.stringify(docStatus) && !sheetStatus.bar && sheetStatus.corner && sheetStatus.indicator && sheetStatus.indicators === 1 && sheetStatus.aboveNav && !sheetStatus.pageItems, `sheet ${JSON.stringify(sheetStatus)} document ${JSON.stringify(docStatus)}`);
    let f = await frame(page);
    say('the page does not scroll sideways and the sheet is inside the window', f.pageWidth <= f.innerWidth && f.bodyWidth <= f.innerWidth && f.editor.left >= 0 && f.editor.right <= f.innerWidth && f.grid.right <= f.innerWidth && f.grid.width > f.innerWidth - 4, JSON.stringify(f));
    say('the grid, then the sheet\'s tabs, end at the bottom bar - nothing is under it', !!f.nav && f.tabs.bottom <= f.nav.top + 1 && f.grid.bottom <= f.tabs.top + 1 && f.grid.height > 200, JSON.stringify(f));
    const zoom = await page.evaluate(() => { const g = document.querySelector('[data-testid="sheet-grid"]'); const s = getComputedStyle(g); return { meta: document.querySelector('meta[name=viewport]').getAttribute('content'), touchAction: s.touchAction, ox: s.overflowX, oy: s.overflowY }; });
    say('pinch-zoom is not switched off (the viewport, the grid\'s touch-action), and the grid scrolls on both axes', !/user-scalable\s*=\s*(no|0)|maximum-scale\s*=\s*1(\.0)?\b/.test(zoom.meta) && zoom.touchAction === 'auto' && zoom.ox === 'auto' && zoom.oy === 'auto', JSON.stringify(zoom));

    // ---- windowing and touch scrolling ----
    stage = 'scroll';
    const drawn = await page.evaluate(() => { const g = document.querySelector('[data-testid="sheet-grid"]'); return { cells: g.querySelectorAll('[role="gridcell"]').length, rowcount: g.getAttribute('aria-rowcount'), scrollH: g.scrollHeight, scrollW: g.scrollWidth, clientW: g.clientWidth, rowH: Math.round(g.querySelector('[data-testid="sheet-row-header"]').getBoundingClientRect().height) }; });
    say(`a 20,000-row sheet is windowed on the phone (${drawn.cells} cells in the page) and wider and taller than the window`, drawn.cells > 0 && drawn.cells < 600 && Number(drawn.rowcount) === 20001 && drawn.scrollH > 500000 && drawn.scrollW > drawn.clientW * 2, JSON.stringify(drawn));
    say(`rows are a finger high (${drawn.rowH} px)`, drawn.rowH >= 36, JSON.stringify(drawn));
    const cdp = await context.newCDPSession(page);
    const swipe = async (dx, dy) => { const g = await frame(page); await cdp.send('Input.synthesizeScrollGesture', { x: Math.round(g.grid.left + g.grid.width / 2), y: Math.round(g.grid.top + g.grid.height / 2), xDistance: dx, yDistance: dy, gestureSourceType: 'touch', speed: 2400 }); await sleep(350); };
    await swipe(0, -600);
    const afterDown = await page.evaluate(() => { const g = document.querySelector('[data-testid="sheet-grid"]'); const gr = g.getBoundingClientRect(); const head = g.querySelector('[data-testid="sheet-col-header"]').getBoundingClientRect(); return { top: g.scrollTop, left: g.scrollLeft, headTop: Math.round(head.top - gr.top), page: window.scrollY, firstRow: g.querySelector('[data-testid="sheet-row-header"]').textContent }; });
    say('a swipe up scrolls the rows inside the grid (not the page); the column letters stay at the top', afterDown.top > 300 && afterDown.page === 0 && afterDown.headTop === 0 && Number(afterDown.firstRow) > 3, JSON.stringify(afterDown));
    await swipe(-500, 0);
    const afterSide = await page.evaluate(() => { const g = document.querySelector('[data-testid="sheet-grid"]'); const gr = g.getBoundingClientRect(); const rowHead = g.querySelector('[data-testid="sheet-row-header"]').getBoundingClientRect(); const corner = g.querySelector('[data-testid="sheet-corner"]').getBoundingClientRect(); return { left: g.scrollLeft, rowHeadLeft: Math.round(rowHead.left - gr.left), cornerLeft: Math.round(corner.left - gr.left), cornerTop: Math.round(corner.top - gr.top), firstCol: g.querySelector('[data-testid="sheet-col-header"]').textContent.trim(), pageWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth }; });
    say('a swipe left scrolls the columns; the row numbers stay at the left, the corner in its corner, and the page is still no wider than the window', afterSide.left > 200 && afterSide.rowHeadLeft === 0 && afterSide.cornerLeft === 0 && afterSide.cornerTop === 0 && afterSide.pageWidth <= afterSide.innerWidth, JSON.stringify(afterSide));
    await page.evaluate(() => { const g = document.querySelector('[data-testid="sheet-grid"]'); g.scrollLeft = 0; g.scrollTop = g.scrollHeight; });
    await waitFor(async () => (await cell(page, 'A20000').count()) > 0);
    const atEnd = await page.evaluate(() => document.querySelector('[data-testid="sheet-grid"]').querySelectorAll('[role="gridcell"]').length);
    say('at the end of the sheet: the last row, and still a window of cells', await shown(page, 'A20000') === 'row 20000' && atEnd < 600, String(atEnd));

    // ---- a new sheet from the empty phone ----
    stage = 'new sheet';
    await page.evaluate(async () => { const { db } = await import('/src/db/database.js'); await db.documents.clear(); localStorage.removeItem('documentOpenTabs'); localStorage.removeItem('currentDocumentId'); });
    await page.reload({ waitUntil: 'load' });
    await page.waitForSelector('.sc-mobile-nav', { timeout: 60000 }); await sleep(1500);
    await dismiss(page);
    const empty = await page.evaluate(() => Array.from(document.querySelectorAll('button')).filter((b) => b.offsetParent && /^New (Document|Sheet)$/.test(b.textContent.trim())).map((b) => { const r = b.getBoundingClientRect(); return [b.textContent.trim(), Math.round(r.height), r.right <= window.innerWidth]; }));
    say('with nothing open the phone offers New Document and New Sheet (buttons a finger high, inside the window)', empty.length === 2 && empty[0][0] === 'New Document' && empty[1][0] === 'New Sheet' && empty.every((b) => b[1] >= 36 && b[2]), JSON.stringify(empty));
    await page.locator('[data-testid="empty-new-sheet"]').tap();
    await page.waitForSelector('[data-testid="sheet-grid"]', { timeout: 30000 }); await sleep(600);
    let all = await records(page);
    say('New Sheet makes the sheet record and opens it', all.length === 1 && all[0].kind === 'sheet' && all[0].title === 'Untitled Sheet' && !!model.readSheet(all[0].content).sheet, JSON.stringify(all.map((d) => [d.title, d.kind])));

    // ---- the toolbar ----
    stage = 'toolbar';
    const tb = await page.evaluate(() => { const t = document.querySelector('[data-testid="sheet-toolbar"]'); const tr = t.getBoundingClientRect(); return { cls: t.classList.contains('sc-editor-toolbar'), height: Math.round(tr.height), scrollW: t.scrollWidth, clientW: t.clientWidth, buttons: Array.from(t.querySelectorAll('button')).map((b) => { const r = b.getBoundingClientRect(); return { id: b.dataset.testid, label: b.getAttribute('aria-label') || b.title, w: Math.round(r.width), h: Math.round(r.height), top: Math.round(r.top - tr.top) }; }) }; });
    say('the toolbar is the editor toolbar\'s phone form: one row - Undo, Redo, Bold, Select a range, Edit cell, More', tb.cls && JSON.stringify(tb.buttons.map((b) => b.id)) === JSON.stringify(['sheet-undo', 'sheet-redo', 'sheet-bold', 'sheet-select-range', 'sheet-edit-cell', 'sheet-more']) && new Set(tb.buttons.map((b) => b.top)).size === 1 && tb.scrollW <= tb.clientW, JSON.stringify(tb));
    say('...its buttons are labelled and the size a document\'s toolbar buttons have on this phone', tb.buttons.every((b) => b.label && b.w === docButton.w && b.h === docButton.h && b.w >= 32 && b.h >= 32), `${JSON.stringify(tb.buttons)} document: ${JSON.stringify(docButton)}`);
    await page.locator('[data-testid="sheet-more"]').tap();
    await page.waitForSelector('[data-testid="sheet-more-menu"]');
    const menu = await page.evaluate(() => { const m = document.querySelector('[data-testid="sheet-more-menu"]'); const r = m.getBoundingClientRect(); const nav = document.querySelector('.sc-mobile-nav').getBoundingClientRect(); return { role: m.getAttribute('role'), label: m.getAttribute('aria-label'), left: r.left, right: r.right, top: r.top, bottom: r.bottom, navTop: nav.top, innerWidth: window.innerWidth, scrolls: m.scrollHeight > m.clientHeight, overflowY: getComputedStyle(m).overflowY, ids: Array.from(m.querySelectorAll('[data-menu-item]')).map((i) => i.dataset.menuItem), headings: Array.from(m.querySelectorAll('[role="presentation"]')).map((h) => h.textContent.trim()) }; });
    const expected = ['cut', 'copy', 'paste', 'paste-values', 'clear', 'fill-down', 'fill-right', 'charts', 'import', 'export-csv', 'italic', 'strike', 'wrap', 'currency', 'percent', 'decimals-fewer', 'decimals-more', 'align-auto', 'align-l', 'align-c', 'align-r', 'borders-all', 'borders-outer', 'borders-top', 'borders-bottom', 'borders-none', 'merge-all', 'merge-rows', 'merge-cols', 'merge-unmerge', 'filter', 'sort-asc', 'sort-desc'];
    say('"More" is the editor\'s menu, with everything the wide toolbar has: Cut / Copy / Paste / Paste values only / Clear, Fill down / Fill right, Charts, Import CSV, Export CSV, the formats with Wrap text, Align, Borders, Merge cells, Create filter, Sort', menu.role === 'menu' && menu.label === 'More' && JSON.stringify(menu.ids) === JSON.stringify(expected) && ['Cell', 'Sheet', 'Text', 'Number', 'Align', 'Borders', 'Merge cells'].every((h) => menu.headings.includes(h)), JSON.stringify(menu));
    say('...inside the window and above the bottom bar; it scrolls inside itself when it is longer', menu.left >= 0 && menu.right <= menu.innerWidth && menu.top >= 0 && menu.bottom <= menu.navTop + 1 && (!menu.scrolls || /auto|scroll/.test(menu.overflowY)), JSON.stringify(menu));
    await page.keyboard.press('Escape'); await sleep(200);

    // ---- tap, tap again, type ----
    stage = 'editing';
    await cell(page, 'B2').tap(); await sleep(200);
    say('a tap selects the cell (and does not open the field yet)', await nameBox(page) === 'B2' && await page.locator('[data-testid="sheet-cell-editor"]').count() === 0 && await cell(page, 'B2').getAttribute('aria-selected') === 'true');
    await cell(page, 'B2').tap(); await sleep(300);
    const field = await page.evaluate(() => { const i = document.querySelector('[data-testid="sheet-cell-editor"]'); if (!i) return null; const r = i.getBoundingClientRect(); const g = document.querySelector('[data-testid="sheet-grid"]').getBoundingClientRect(); return { focused: document.activeElement === i, font: parseFloat(getComputedStyle(i).fontSize), inside: r.top >= g.top && r.bottom <= g.bottom && r.left >= g.left && r.right <= g.right + 1, label: i.getAttribute('aria-label') }; });
    say('a tap on the active cell (the second tap of a double tap) edits it: a focused field of 16 px (no zoom on focus), inside the grid', !!field && field.focused && field.font >= 16 && field.inside && field.label === 'Cell B2', JSON.stringify(field));
    await page.keyboard.type('1200'); await page.keyboard.press('Enter'); await sleep(250);
    say('the keys commit and move on', await shown(page, 'B2') === '1,200' && await nameBox(page) === 'B3');
    await cell(page, 'A2').tap(); await sleep(150);
    await page.locator('[data-testid="sheet-edit-cell"]').tap(); await sleep(250);
    say('"Edit cell" on the toolbar opens the field too', await page.locator('[data-testid="sheet-cell-editor"]').count() === 1);
    await page.keyboard.type('alpha'); await page.keyboard.press('Enter'); await sleep(200);
    await cell(page, 'B3').tap(); await sleep(150);
    await page.locator('[data-testid="sheet-formula-bar"]').tap(); await sleep(250);
    await page.keyboard.type('=B2*2');
    const barLook = await page.evaluate(() => { const i = document.querySelector('[data-testid="sheet-formula-bar"]'); const o = document.querySelector('[data-testid="sheet-formula-colours"]'); const r = i.getBoundingClientRect(); return { focused: document.activeElement === i, font: getComputedStyle(i).fontSize, under: o ? getComputedStyle(o).fontSize : null, width: Math.round(r.width), right: r.right, innerWidth: window.innerWidth, spans: o ? Array.from(o.querySelectorAll('[data-kind]')).map((s) => s.dataset.kind) : [] }; });
    say('a tap on the formula bar edits there: 16 px, the colours under the text at the same size, a usable width inside the window', barLook.focused && parseFloat(barLook.font) >= 16 && barLook.under === barLook.font && barLook.spans.includes('ref') && barLook.width >= 150 && barLook.right <= barLook.innerWidth, JSON.stringify(barLook));
    await page.keyboard.press('Enter'); await sleep(250);
    say('...and its formula is computed', await shown(page, 'B3') === '2,400', await shown(page, 'B3'));

    // ---- a range without Shift, the cell's menu ----
    stage = 'range';
    await cell(page, 'A2').tap(); await sleep(150);
    const rangeButton = page.locator('[data-testid="sheet-select-range"]');
    await rangeButton.tap(); await sleep(150);
    say('"Select a range" is a toggle that says what to do', await rangeButton.getAttribute('aria-pressed') === 'true' && /tap its last cell/.test(await rangeButton.getAttribute('aria-label') || await rangeButton.getAttribute('title') || ''));
    await cell(page, 'B3').tap(); await sleep(200);
    say('...the next cell tapped ends the range, and the toggle is off again', await nameBox(page) === 'A2:B3' && await rangeButton.getAttribute('aria-pressed') === 'false' && await page.locator('[data-testid="sheet-grid"] [role="gridcell"][aria-selected="true"]').count() === 4 && await page.locator('[data-testid="sheet-cell-editor"]').count() === 0, await nameBox(page));
    await cell(page, 'B2').dispatchEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 200, clientY: 300, button: 2 });
    await page.waitForSelector('[data-testid="sheet-cell-menu"]', { timeout: 5000 });
    const cellMenu = await page.evaluate(() => { const m = document.querySelector('[data-testid="sheet-cell-menu"]'); const r = m.getBoundingClientRect(); return { items: Array.from(m.querySelectorAll('button')).map((b) => b.textContent.trim()), inside: r.left >= 0 && r.right <= window.innerWidth && r.top >= 0 && r.bottom <= window.innerHeight }; });
    say('the cell\'s menu (a finger held on the cell; a right click): Edit, Cut, Copy, Paste, Paste values only, Clear, the sorts of the selected rows, Create filter, New chart from selection and the merges - inside the window, the range kept', JSON.stringify(cellMenu.items.map((t) => t.replace(/Row \d+ as its header$/, ''))) === JSON.stringify(['Edit', 'Cut', 'Copy', 'Paste', 'Paste values only', 'Clear', 'Sort range by column A, A to Z', 'Sort range by column A, Z to A', 'Create filter', 'New chart from selection', 'Merge all', 'Merge rows', 'Merge columns', 'Unmerge']) && cellMenu.inside && await nameBox(page) === 'A2:B3', JSON.stringify(cellMenu));
    await page.locator('[data-testid="sheet-cell-menu-copy"]').tap(); await sleep(300);
    say('...Copy puts the range on the clipboard as tab-separated text (the stand-in: the machine\'s clipboard is not used)', JSON.stringify(await page.evaluate(() => window.__clipboard)) === JSON.stringify(['alpha\t1200\n\t2400']), JSON.stringify(await page.evaluate(() => window.__clipboard)));
    await more(page, 'copy');
    say('...and so does Copy in "More"', (await page.evaluate(() => window.__clipboard)).length === 2);
    await cell(page, 'A2').tap(); await sleep(150);
    await more(page, 'italic');
    say('a format from "More" is applied to the cell', await cell(page, 'A2').evaluate((el) => getComputedStyle(el).fontStyle === 'italic'));
    await page.locator('[data-testid="sheet-undo"]').tap(); await sleep(200);
    say('Undo on the toolbar takes it back', await cell(page, 'A2').evaluate((el) => getComputedStyle(el).fontStyle !== 'italic'));

    // ---- the sheet's tabs ----
    stage = 'tabs';
    const tabs = await page.evaluate(() => Array.from(document.querySelectorAll('[data-testid="sheet-tab"], [data-testid="sheet-add-tab"]')).map((b) => { const r = b.getBoundingClientRect(); return { id: b.dataset.testid, w: Math.round(r.width), h: Math.round(r.height), label: b.getAttribute('aria-label') || b.textContent.trim() }; }));
    say('the sheet\'s tabs and "New tab" are at least 32 px and take a tap (nothing covers them)', tabs.length === 2 && tabs.every((t) => t.w >= 32 && t.h >= 32 && t.label) && await hit(page, '[data-testid="sheet-add-tab"]') && await hit(page, '[data-testid="sheet-tab"]'), JSON.stringify(tabs));
    await page.locator('[data-testid="sheet-add-tab"]').tap(); await sleep(300);
    say('a tap on "New tab" adds a tab and shows it; a tap on the first goes back', await page.locator('[data-testid="sheet-tab"]').count() === 2 && await shown(page, 'B2') === '' && (await page.locator('[data-testid="sheet-tab"]').first().tap(), await sleep(250), await shown(page, 'B2')) === '1,200');
    f = await frame(page);
    say('the tab strip stays inside the window', f.tabs.right <= f.innerWidth && f.pageWidth <= f.innerWidth, JSON.stringify(f.tabs));

    // ---- chart, export, import ----
    stage = 'chart';
    await cell(page, 'A1').tap(); await sleep(100);
    await page.locator('[data-testid="sheet-select-range"]').tap(); await cell(page, 'B3').tap(); await sleep(150);
    await more(page, 'charts');
    await page.waitForSelector('[data-testid="sheet-charts-new"]', { timeout: 30000 });
    await page.locator('[data-testid="sheet-charts-new"]').tap();
    await page.waitForSelector('[data-testid="sheet-chart-canvas"]', { timeout: 30000 }); await sleep(600);
    const chart = await page.evaluate(() => { const c = document.querySelector('[data-testid="sheet-chart-canvas"]'); const r = c.getBoundingClientRect(); const d = document.querySelector('[data-testid="sheet-chart-download"]'); const dr = d.getBoundingClientRect(); return { left: r.left, right: r.right, width: Math.round(r.width), innerWidth: window.innerWidth, pageWidth: document.documentElement.scrollWidth, button: { text: d.getAttribute('aria-label'), dialog: document.querySelectorAll('.sc-modal-panel').length, h: Math.round(dr.height), inside: dr.left >= 0 && dr.right <= window.innerWidth && dr.bottom <= window.innerHeight } }; });
    say('More > Charts opens the charts panel (no dialog), and its "New chart from selection" draws the chart inside the window, with Download PNG (the app\'s own button) in reach', chart.button.dialog === 0 && chart.left >= 0 && chart.right <= chart.innerWidth && chart.width > 200 && chart.pageWidth <= chart.innerWidth && chart.button.text === 'Download PNG' && chart.button.inside && chart.button.h >= 28, JSON.stringify(chart));
    let before = await downloadCount(page);
    await page.locator('[data-testid="sheet-chart-download"]').tap();
    await waitFor(async () => (await downloadCount(page)) > before);
    let got = (await downloads(page, before))[0];
    const png = got ? Buffer.from(got.base64, 'base64') : Buffer.alloc(0);
    say('...a tap on it gives the PNG, named after the sheet, the tab and the chart', !!got && /^untitled-sheet-sheet1-.+\.png$/.test(got.name) && got.type === 'image/png' && png.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), got ? got.name : 'no download');
    await page.locator('[data-testid="sheet-charts-close"]').tap(); await sleep(300);
    say('...the panel\'s "Hide charts" gives the grid the room back', await page.locator('[data-testid="sheet-charts"]').count() === 0);
    stage = 'export';
    before = await downloadCount(page);
    await more(page, 'export-csv');
    await waitFor(async () => (await downloadCount(page)) > before);
    got = (await downloads(page, before))[0];
    say('More > Export CSV gives the tab as CSV', !!got && got.name === 'Untitled Sheet-Sheet1.csv' && /alpha,1200/.test(Buffer.from(got.base64, 'base64').toString('utf8')), got ? got.name : 'no download');
    before = await downloadCount(page);
    // (the workbook of all tabs: the sheet's menu in the list - the row's "Actions" button on a phone)
    await waitFor(async () => { const r = (await records(page)).find((d) => d.title === 'Untitled Sheet'); return r && /alpha/.test(r.content); });
    await page.getByRole('button', { name: 'Open sidebar' }).first().tap();
    await page.waitForSelector('[data-testid="documents-header"]', { timeout: 15000 }); await sleep(500);
    await page.getByRole('button', { name: 'Actions for Untitled Sheet' }).first().tap(); await sleep(400);
    const xlsxItem = page.locator('[data-testid="document-export-xlsx"]');
    const aboveNav = await xlsxItem.evaluate((el) => { el.scrollIntoView({ block: 'center' }); const b = el.getBoundingClientRect(); const next = el.nextElementSibling; return { next: next ? next.textContent.trim() : '', seen: b.height > 0 }; });
    await xlsxItem.tap();
    await waitFor(async () => (await downloadCount(page)) > before);
    got = (await downloads(page, before))[0];
    say('the sheet\'s menu in the drawer (the row\'s Actions button) has Export XLSX above Export PDF: the workbook', aboveNav.seen && aboveNav.next === 'Export PDF' && !!got && got.name === 'Untitled Sheet.xlsx' && Buffer.from(got.base64, 'base64').subarray(0, 2).toString('latin1') === 'PK', got ? got.name : JSON.stringify(aboveNav));
    if (!(await page.locator('[data-testid="sheet-more"]').isVisible().catch(() => false)) || await page.locator('.sc-mobile-drawer').count()) { await page.locator('[data-document-list="true"] .sc-row', { hasText: 'Untitled Sheet' }).first().tap().catch(() => {}); await sleep(600); }
    stage = 'import';
    await more(page, 'import');
    await page.waitForSelector('[data-testid="sheet-csv-import"]', { timeout: 10000 }); await sleep(300);
    const dialog = await page.evaluate(() => { const d = document.querySelector('[data-testid="sheet-csv-import"]'); const r = d.getBoundingClientRect(); const input = d.querySelector('[data-testid="import-json-input"]'); return { left: r.left, right: r.right, innerWidth: window.innerWidth, pageWidth: document.documentElement.scrollWidth, font: input ? parseFloat(getComputedStyle(input).fontSize) : 0 }; });
    say('More > Import CSV opens the import dialog inside the window (its field 16 px)', dialog.left >= 0 && dialog.right <= dialog.innerWidth && dialog.pageWidth <= dialog.innerWidth && dialog.font >= 16, JSON.stringify(dialog));
    await page.fill('[data-testid="import-json-input"]', 'Pool,Share\ngeneral,7\n');
    await page.getByRole('button', { name: /^Import CSV$/ }).tap();
    await waitFor(async () => (await page.locator('[data-testid="sheet-tab"]').count()) === 3);
    say('...and the CSV becomes a new tab', await page.locator('[data-testid="sheet-tab"]').count() === 3 && await shown(page, 'A2') === 'general');

    // ---- saved by the documents' save ----
    stage = 'saved';
    const saved = await waitFor(async () => { const r = (await records(page))[0]; const s = model.readSheet(r.content).sheet; return s && s.tabs.length === 3 && s.tabs[0].cells.B3 ? s : null; }, 10000);
    say('what was done on the phone is in the record (the documents\' own save)', !!saved && saved.tabs[0].cells.B2.v === 1200 && saved.tabs[0].cells.B3.v === '=B2*2' && saved.tabs[0].cells.A2.v === 'alpha');
    f = await frame(page);
    say('at the end the page is still no wider than the window, and nothing threw', f.pageWidth <= f.innerWidth && errors.length === 0, `${JSON.stringify(f)} ${errors.join(' || ')}`);
  } catch (error) {
    say(`unexpected error at "${stage}"`, false, error.stack || String(error));
  } finally {
    await context.close();
  }
}

try {
  const iphone = { ...pw.devices['iPhone 14 Pro'], defaultBrowserType: 'chromium' };
  await run('393 px', iphone);
  await run('375 px', { ...pw.devices['iPhone SE (3rd gen)'], defaultBrowserType: 'chromium' });
} finally {
  await stop();
}

console.log(`\n${failed === 0 ? 'ALL PASSED' : `${failed} FAILED`}`);
process.exit(failed ? 1 : 0);
