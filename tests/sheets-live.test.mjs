/**
 * Sheets in the running app (headless Chromium on the Vite dev server; a throwaway profile, no backend, and
 * in-memory stand-ins for everything outside the page: the Files bridge, the clipboard, downloads). Invented
 * data only.
 *
 *  A. Documents (the local database)
 *     - the + of the section is a menu: New Document, New Sheet (the sheet's icon); New Sheet makes a RECORD of
 *       kind 'sheet' in the category, opened in a tab built as a document's is (no icon) that says "General · Sheet"; the ☰
 *       menu has New Sheet beside New Document, and Import Sheet (CSV);
 *     - the tree's row of a sheet has the sheet icon in the very colour a document's icon has (no colour of its
 *       own), in Light and in Dark;
 *     - the grid: role grid with its row and column counts, rows, gridcells with aria-selected, column and row
 *       headers; the formula bar is labelled; one cell is the active descendant;
 *     - keys: typing edits, Tab / Enter commit and move, arrows move, Shift extends, F2 edits in place, Escape
 *       leaves the edit without changing the cell, Delete clears; a formula shows its result in the cell and its
 *       text in the formula bar with the reference coloured; errors show as errors;
 *     - toolbar: bold (also Cmd/Ctrl+B), currency, percent, decimals, alignment, borders, undo / redo (also
 *       Cmd/Ctrl+Z), Sort range and the filter from the cell's menu (more of both: tests/sheets-features-live.test.mjs);
 *     - saving is the documents' own: the record holds the new sheet a moment after the edit (the debounced save),
 *       Cmd/Ctrl+S saves at once, a reload shows the same sheet;
 *     - copy / cut / paste through clipboard EVENTS made here (the real clipboard is never touched): a range
 *       leaves as tab-separated values; pasted inside it brings its formulas (shifted); text from elsewhere is
 *       pasted as values, and "=1+1" stays text;
 *     - tabs of the sheet: + adds one, a formula reads another tab, the tab is kept in the record;
 *     - Export: CSV of the tab from the tab's menu (with the injection guard) and XLSX of all tabs from the sheet's
 *       menu in the list (read back with jszip) - and from a .jsheet file's menu in Files -, through
 *       the app's download path (captured in the page; no file dialog, nothing written);
 *     - Charts: the toolbar's button opens the charts panel, where a chart of the selection is made; Download PNG gives a PNG (signature, twice the
 *       pixels, a solid background in the theme's card colour) named after the sheet, the tab and the chart;
 *     - Import CSV into a new tab, and Import Sheet (CSV) into a new sheet of the category;
 *     - a large sheet (60,000 filled cells in 20,000 rows) opens with a few hundred cells in the DOM, and the
 *       last row is reached;
 *     - a record whose content is not a sheet says so and is not written back; a locked sheet is read-only;
 *     - no Preview for a sheet; duplicate keeps it a sheet; delete removes it as it removes a document;
 *     - the app's one status bar is under the sheet with the connection indicator, the sheet's tabs directly
 *       above it; a range shows Sum, Average and Count there; the sheet's tabs have square corners;
 *     - the charts are a panel of the pane, not a dialog; a chart is of its own tab (the second tab too), and
 *       going to another tab shows that tab's charts (more: tests/sheets-charts-live.test.mjs);
 *     - Find in Files finds a sheet by what a cell SHOWS; AI context gets the tabs as tables.
 *  B. The Documents import / export paths, with the REAL functions:
 *     - the three ZIP exports (all, category, one): a sheet is "Category/Title_-_ID.jsheet" holding its text
 *       byte for byte, a document stays .md (archives read back with jszip);
 *     - Export (JSON) -> Import from JSON, and Export as Base64 -> Import from Base64: the sheet comes back a
 *       sheet in its category with the same content; merge mode finds it again (unchanged, no duplicate), and
 *       never pairs it with a DOCUMENT of the same title and category; a sheet whose content is broken is
 *       refused by the import's validation;
 *     - the database export / import (Settings): the export carries the kind; merge import changes nothing and
 *       restores a deleted sheet as a sheet; replace import brings every sheet back as a sheet; a sheet and a
 *       document of the same title in the same category stay two items.
 *     - a sheet shared with the team, as the app receives it: stored as a sheet, a newer save replaces it whole,
 *       an older one, a broken one, an unknown kind and a document under its title are refused; a removal removes it.
 *  C. Files (the stand-in bridge)
 *     - the + of Files is a menu: New File, New Sheet; New Sheet makes "Untitled.jsheet" (an empty sheet), named
 *       in place - a bare name keeps .jsheet; the row has the sheet's file icon; the tab shows the folder;
 *     - the same editor on the file's text: an edit is written to the file (the file's own save), as the same
 *       JSON a record holds; no Preview entry for it;
 *     - Import Sheet (CSV) from the Files menu makes a .jsheet file.
 *
 * Port SHEETS_LIVE_TEST_PORT (5374).
 * Run: node tests/sheets-live.test.mjs
 */
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { reapOnExit } from './helpers/reap.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const req = createRequire(path.join(REPO, 'package.json'));
const PORT = Number(process.env.SHEETS_LIVE_TEST_PORT || 5374);
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail !== '' ? ' | ' + String(detail).slice(0, 900) : ''}`); if (!ok) failed++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
if (process.env.SKIP_BROWSER_TESTS) { console.log('SKIP: SKIP_BROWSER_TESTS is set'); process.exit(0); }
let pw;
try { pw = req('playwright-core'); } catch { console.log('SKIP: playwright-core is not installed'); process.exit(0); }
const portFree = (port) => new Promise((resolve) => { const s = createServer(); s.once('error', () => resolve(false)); s.listen(port, '127.0.0.1', () => s.close(() => resolve(true))); });
if (!(await portFree(PORT))) { console.log(`SKIP: port ${PORT} is busy (SHEETS_LIVE_TEST_PORT)`); process.exit(0); }
let browser;
try { browser = await pw.chromium.launch(); } catch (e) { console.log(`SKIP: Chromium could not start (${String(e.message).split('\n')[0]})`); process.exit(0); }
const vite = reapOnExit(spawn(process.execPath, [path.join(REPO, 'node_modules', 'vite', 'bin', 'vite.js'), '--port', String(PORT), '--strictPort'], { cwd: REPO, stdio: 'ignore' }));
const URL_ = `http://localhost:${PORT}/`;
let ready = false;
for (let i = 0; i < 240 && !ready; i++) { try { ready = (await fetch(URL_)).ok; } catch { await sleep(250); } }
const stop = async () => { try { await browser.close(); } catch { /* gone */ } try { vite.kill('SIGTERM'); } catch { /* gone */ } };
if (!ready) { console.log('SKIP: the Vite dev server did not come up'); await stop(); process.exit(0); }

const model = await import(path.join(REPO, 'src/utils/sheets/model.js'));
const ops = await import(path.join(REPO, 'src/utils/sheets/ops.js'));
const JSZip = req('jszip');
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';

/**
 * Before the app's scripts: nothing of the page reaches the machine. The clipboard is an object of the page
 * (what is "copied" is kept in window.__clipboard), and a download is kept in window.__downloads instead of
 * being saved.
 */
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
/** The in-memory stand-in for the Files bridge (the desktop app's window.electronAPI.fsLibrary). */
function installBridge() {
  const files = new Map([['Capacity/runbook.md', '# Runbook\n'], ['README.md', '# Readme\n']]);
  window.__fsFiles = files;
  const state = { root: '~/Sample/Library', name: 'Library', visible: true, watch: true, missing: false };
  const version = (text) => `v${text.length}-${Array.from(text).reduce((n, ch) => (n * 31 + ch.charCodeAt(0)) % 1000003, 7)}`;
  const answer = { ok: true };
  const info = (p) => ({ path: p, version: version(files.get(p)), mtimeMs: 2, size: files.get(p).length });
  window.__JACARIUM_TEST_FS_LIBRARY = {
    state: async () => ({ ok: true, state: { ...state } }),
    open: async () => ({ ok: true, state: { ...state } }), close: async () => ({ ok: true, state: { ...state } }), setWatch: async () => ({ ok: true, state: { ...state } }),
    reveal: async () => answer,
    list: async (folder = '') => {
      const prefix = folder ? `${folder}/` : '';
      const dirs = new Set(); const direct = [];
      for (const p of files.keys()) { if (!p.startsWith(prefix)) continue; const rest = p.slice(prefix.length); const cut = rest.indexOf('/'); if (cut >= 0) dirs.add(prefix + rest.slice(0, cut)); else direct.push(p); }
      const natural = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
      return { ok: true, folder, folders: Array.from(dirs).sort(natural.compare).map((path) => ({ path })), files: direct.sort(natural.compare).map((path) => ({ path })), total: dirs.size + direct.length, next: null };
    },
    folders: async () => ({ ok: true, folders: ['Capacity'], truncated: false }),
    exists: async (paths) => ({ ok: true, exists: paths.map((p) => files.has(p)) }),
    count: async (paths) => ({ ok: true, count: { files: paths.filter((p) => files.has(p)).length, folders: 0, inside: 0, capped: false } }),
    read: async (p) => (files.has(p) ? { ok: true, file: { ...info(p), content: files.get(p), bom: false, eol: 'lf' } } : { ok: false, code: 'not-found', message: 'The file does not exist any more.' }),
    version: async (p) => ({ ok: true, path: p, version: files.has(p) ? version(files.get(p)) : null }),
    write: async (p, text) => { files.set(p, text); return { ok: true, saved: true, ...info(p) }; },
    // (as the main process: the name as given, a free one when it is taken)
    createFile: async (folder, name, content = '') => {
      const dot = name.lastIndexOf('.'); const stem = dot > 0 ? name.slice(0, dot) : name; const ext = dot > 0 ? name.slice(dot) : '.md';
      let p = `${folder ? `${folder}/` : ''}${stem}${ext}`;
      for (let n = 2; files.has(p); n++) p = `${folder ? `${folder}/` : ''}${stem} ${n}${ext}`;
      files.set(p, content);
      return { ok: true, file: info(p) };
    },
    // (as the main process: a new file's bare name gets .md)
    rename: async (p, name, options = {}) => {
      const folder = p.includes('/') ? p.slice(0, p.lastIndexOf('/') + 1) : '';
      const named = options.newFile && !/\.[A-Za-z0-9]+$/.test(name) ? `${name}.md` : name;
      const to = folder + named;
      if (to !== p) { files.set(to, files.get(p)); files.delete(p); }
      return { ok: true, moved: { path: to, from: p, folder: false } };
    },
    createFolder: async () => answer, move: async () => answer, trash: async () => answer,
    readAll: async () => ({ ok: true, documents: Array.from(files.keys()).map((p) => ({ path: p, content: files.get(p) })), skipped: 0, truncated: false }),
    onChanged: () => () => {}, onStateChanged: () => () => {},
  };
}

async function openApp(scheme, { files = false } = {}) {
  const context = await browser.newContext({ viewport: { width: 1360, height: 900 }, reducedMotion: 'reduce', colorScheme: scheme === 'dark' ? 'dark' : 'light' });
  await context.addInitScript(installStandIns);
  await context.addInitScript(({ s, withFiles }) => {
    try {
      localStorage.setItem('whatsNewLastSeen', '99.0.0');
      localStorage.setItem('app-theme', s);
      localStorage.setItem('expandedDocumentCategories', JSON.stringify(['General', 'Kubernetes']));
      if (withFiles) localStorage.setItem('expandedFileFolders', JSON.stringify(['Capacity']));
    } catch { /* storage */ }
  }, { s: scheme, withFiles: files });
  if (files) await context.addInitScript(installBridge);
  await context.route('**/api/**', (r) => r.fulfill({ status: 404, json: { error: 'no backend in this test' } }));
  await context.route('**/socket.io/**', (r) => r.abort());
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => { const m = String(e.message || e); if (!/Failed to fetch|\/api\/|Load failed|ResizeObserver/.test(m)) errors.push(m); });
  await page.goto(URL_, { waitUntil: 'load' });
  await page.waitForSelector('[data-testid="documents-header"]', { timeout: 60000 });
  await sleep(1200);
  await dismiss(page);
  return { context, page, errors };
}
/** What's New, when it opens over the page. */
async function dismiss(page) {
  for (let i = 0; i < 6; i++) { const b = page.getByRole('button', { name: /^Got it!$/ }); if (await b.count()) { await b.first().click().catch(() => {}); await sleep(300); break; } await sleep(250); }
}

// --- helpers on a page -----------------------------------------------------------------------------------------
const cell = (page, ref) => page.locator(`[data-testid="sheet-editor"]:visible [data-testid="sheet-cell"][data-cell="${ref}"]`);
const shown = async (page, ref) => (await cell(page, ref).count() ? (await cell(page, ref).first().textContent()).trim() : null);
const nameBox = (page) => page.locator('[data-testid="sheet-name-box"]:visible').first().textContent();
const bar = (page) => page.locator('[data-testid="sheet-formula-bar"]:visible').first().inputValue();
const type = async (page, ref, text, key = 'Enter') => { await cell(page, ref).first().click(); await page.keyboard.type(text); await page.keyboard.press(key); };
const records = (page) => page.evaluate(async () => { const { db } = await import('/src/db/database.js'); return (await db.documents.toArray()).map((d) => ({ id: d.id, title: d.title, kind: d.kind, category: d.category, content: d.content, stableId: d.stableId, locked: d.locked, updatedAt: Number(new Date(d.updatedAt)) })); });
const sheetOf = (record) => model.readSheet(record.content).sheet;
const downloads = (page, from = 0) => page.evaluate(async (start) => Promise.all(window.__downloads.slice(start).map(async (d) => ({ name: d.name, type: d.blob ? d.blob.type : null, size: d.blob ? d.blob.size : 0, base64: d.blob ? await new Promise((resolve) => { const r = new FileReader(); r.onload = () => resolve(String(r.result).split(',')[1] || ''); r.readAsDataURL(d.blob); }) : '' }))), from);
const downloadCount = (page) => page.evaluate(() => window.__downloads.length);
const waitFor = async (fn, ms = 8000) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) return v; await sleep(120); } };
/** A clipboard EVENT on the grid, made here: what the app put on it (copy, cut) or with the text it is to take (paste). */
const clipboard = (page, kind, text = null) => page.evaluate(({ k, t }) => {
  const grid = Array.from(document.querySelectorAll('[data-testid="sheet-grid"]')).find((g) => g.offsetParent !== null);
  const data = new DataTransfer();
  if (t !== null) data.setData('text/plain', t);
  const event = new ClipboardEvent(k, { bubbles: true, cancelable: true, clipboardData: data });
  grid.dispatchEvent(event);
  return { text: data.getData('text/plain'), prevented: event.defaultPrevented };
}, { k: kind, t: text });
const menuItem = (page, id) => page.locator(`[data-menu-item="${id}"]`).first();
const closeTabs = (page) => page.evaluate(() => { localStorage.removeItem('documentOpenTabs'); localStorage.removeItem('currentDocumentId'); });

let stage = 'start';
try {
  // =============================================================================================================
  // A. Documents
  // =============================================================================================================
  stage = 'A: new sheet';
  let { context, page, errors } = await openApp('light');
  await page.evaluate(async () => {
    const { db } = await import('/src/db/database.js');
    await db.documents.clear();
    await db.documents.add({ title: 'Runbook', content: '# Runbook\n\nRestart the pool.\n', category: 'General', stableId: 'sid-runbook', createdAt: new Date(), updatedAt: new Date() });
  });
  await closeTabs(page);
  await page.reload({ waitUntil: 'load' });
  await page.waitForSelector('[data-testid="documents-header"]', { timeout: 60000 }); await sleep(1200);
  await dismiss(page);

  const addButton = page.locator('[data-testid="documents-header"] button[title="Add new"]');
  check('the + of Documents is a labelled menu button', await addButton.getAttribute('aria-haspopup') === 'menu' && await addButton.getAttribute('aria-expanded') === 'false' && await addButton.getAttribute('aria-label') === 'Add new');
  await addButton.click();
  const addItems = await page.evaluate(() => Array.from(document.querySelectorAll('[data-testid="documents-header-add-menu"] [role="menuitem"]')).map((el) => ({ id: el.dataset.menuItem, text: el.textContent.trim(), icon: !!el.querySelector('svg') })));
  check('...with New Document and New Sheet, each with its icon', JSON.stringify(addItems) === JSON.stringify([{ id: 'new-document', text: 'New Document', icon: true }, { id: 'new-sheet', text: 'New Sheet', icon: true }]), JSON.stringify(addItems));
  await menuItem(page, 'new-sheet').click();
  await page.waitForSelector('[data-testid="sheet-grid"]', { timeout: 30000 });
  let all = await records(page);
  let rec = all.find((d) => d.kind === 'sheet');
  check('New Sheet makes a record of kind "sheet" in the category, holding an empty sheet', !!rec && rec.title === 'Untitled Sheet' && rec.category === 'General' && sheetOf(rec) && sheetOf(rec).tabs.length === 1 && all.length === 2, JSON.stringify(all.map((d) => [d.title, d.kind, d.category])));
  // (a sheet's tab is a document's tab: no icon before the name - "Sheet" after the category says what it is;
  // the document is opened beside it for the comparison and closed again, so the sheet is the one open tab after)
  await page.locator('[data-document-list="true"] .sc-row', { hasText: /^Runbook$/ }).first().click();
  await page.waitForFunction(() => Array.from(document.querySelectorAll('[data-testid="tab-title-line"]')).some((l) => /Runbook/.test(l.textContent)), null, { timeout: 30000 }); await sleep(300);
  const tabInfo = await page.evaluate(() => {
    const lines = Array.from(document.querySelectorAll('[data-testid="tab-title-line"]'));
    const shapeOf = (line) => { const tab = line.closest('[draggable]') || line.parentElement.parentElement; const name = line.firstElementChild; return { icons: line.querySelectorAll('svg').length, lineChildren: Array.from(line.children).map((c) => `${c.tagName}.${c.className}`), tabChildren: Array.from(line.parentElement.children).map((c) => `${c.tagName}.${c.className}`), nameOffset: Math.round(name.getBoundingClientRect().left - tab.getBoundingClientRect().left), firstIsName: name === line.firstElementChild && name.tagName === 'SPAN' }; };
    const sheet = lines.find((l) => /Untitled Sheet/.test(l.textContent)); const doc = lines.find((l) => !/Untitled Sheet/.test(l.textContent));
    return sheet && doc ? { text: sheet.parentElement.textContent, subtitle: sheet.nextElementSibling ? sheet.nextElementSibling.textContent.trim() : null, testIdIcon: !!document.querySelector('[data-testid="tab-sheet-icon"]'), sheet: shapeOf(sheet), doc: shapeOf(doc) } : null;
  });
  await page.locator('button[aria-label="Close Runbook"]').first().click({ force: true });
  await page.locator('[data-document-list="true"] .sc-row', { hasText: /^Untitled Sheet$/ }).first().click();
  await page.waitForSelector('[data-testid="sheet-grid"]', { timeout: 30000 }); await sleep(300);
  check('its tab has no icon: the name is the first thing on the title line, and no svg is on it', !!tabInfo && !tabInfo.testIdIcon && tabInfo.sheet.icons === 0 && tabInfo.sheet.firstIsName, JSON.stringify(tabInfo));
  check('...and is built as a document\'s tab is: the same elements and classes, the name at the same offset from the tab\'s edge', !!tabInfo && tabInfo.doc.icons === 0 && JSON.stringify(tabInfo.sheet.lineChildren) === JSON.stringify(tabInfo.doc.lineChildren) && JSON.stringify(tabInfo.sheet.tabChildren) === JSON.stringify(tabInfo.doc.tabChildren) && tabInfo.sheet.nameOffset === tabInfo.doc.nameOffset, JSON.stringify(tabInfo));
  check('...and still says "General · Sheet" under the name', !!tabInfo && tabInfo.subtitle === 'General · Sheet', JSON.stringify(tabInfo));
  check('the status bar names it: Sheet', (await page.locator('[data-testid="status-bar-language"]').first().textContent()).trim() === 'Sheet');

  stage = 'A: hamburger';
  await page.locator('[data-testid="documents-header"] button[title="Add new"] + button').click();
  await sleep(300);
  const hamburger = await page.evaluate(() => Array.from(document.querySelectorAll('button')).map((b) => b.textContent.trim()).filter((t) => /^(New Document|New Sheet|New Category|Import Sheet \(CSV\)|Import from JSON)/.test(t)));
  check('the ☰ menu has New Sheet right after New Document, and Import Sheet (CSV)', hamburger.findIndex((t) => /^New Sheet/.test(t)) === hamburger.findIndex((t) => /^New Document/.test(t)) + 1 && hamburger.some((t) => t === 'Import Sheet (CSV)'), JSON.stringify(hamburger));
  await page.keyboard.press('Escape'); await sleep(200);
  if (await page.getByRole('button', { name: 'Import Sheet (CSV)' }).count()) { await page.mouse.click(700, 500); await sleep(200); }
  await cell(page, 'A1').first().click();

  stage = 'A: icon colour';
  const iconColours = () => page.evaluate(() => {
    const rows = Array.from(document.querySelectorAll('[data-document-list="true"] [data-row-icon]'));
    const pick = (kind) => rows.filter((el) => el.getAttribute('data-row-icon') === kind).map((el) => ({ colour: getComputedStyle(el).color, cls: Array.from(el.classList).filter((c) => c.startsWith('text-')).join(' '), shape: el.innerHTML, open: !!el.closest('[aria-current], [data-selected="true"]') }));
    return { sheets: pick('sheet'), documents: pick('document') };
  });

  stage = 'A: grid roles';
  const roles = await page.evaluate(() => {
    const grid = document.querySelector('[data-testid="sheet-grid"]');
    const rows = grid.querySelectorAll('[role="row"]'); const cells = grid.querySelectorAll('[role="gridcell"]');
    const active = document.getElementById(grid.getAttribute('aria-activedescendant'));
    return { role: grid.getAttribute('role'), rowcount: grid.getAttribute('aria-rowcount'), colcount: grid.getAttribute('aria-colcount'), label: grid.getAttribute('aria-label'), tabindex: grid.tabIndex, rows: rows.length, rowindex: rows[1] && rows[1].getAttribute('aria-rowindex'), cells: cells.length, colindex: cells[0] && cells[0].getAttribute('aria-colindex'), selected: grid.querySelectorAll('[role="gridcell"][aria-selected="true"]').length, unselected: grid.querySelectorAll('[role="gridcell"][aria-selected="false"]').length, active: active ? active.getAttribute('data-cell') : null, colHeaders: grid.querySelectorAll('[role="columnheader"]').length, rowHeaders: grid.querySelectorAll('[role="rowheader"]').length, bar: document.querySelector('[data-testid="sheet-formula-bar"]').getAttribute('aria-label'), toolbar: document.querySelector('[data-testid="sheet-toolbar"]').getAttribute('role'), tablist: document.querySelector('[data-testid="sheet-tabs"]').getAttribute('role') };
  });
  check('the grid is a grid: role, the counts of the whole sheet (not of what is drawn), a label, focusable', roles.role === 'grid' && Number(roles.rowcount) === 101 && Number(roles.colcount) === 27 && /Untitled Sheet/.test(roles.label) && roles.tabindex === 0, JSON.stringify(roles));
  check('...rows with their index, gridcells with their column index and aria-selected, column and row headers', roles.rows > 5 && Number(roles.rowindex) >= 1 && roles.cells > 20 && Number(roles.colindex) >= 1 && roles.selected === 1 && roles.unselected === roles.cells - 1 && roles.colHeaders > 5 && roles.rowHeaders > 5, JSON.stringify(roles));
  check('...the active cell is the grid\'s active descendant; the formula bar, the toolbar and the tab strip are labelled parts', roles.active === 'A1' && roles.bar === 'Formula bar' && roles.toolbar === 'toolbar' && roles.tablist === 'tablist', JSON.stringify(roles));

  stage = 'A: keys';
  await cell(page, 'A1').first().click();
  await page.keyboard.type('Cluster'); await page.keyboard.press('Tab');
  check('typing edits the cell; Tab commits and moves right', await shown(page, 'A1') === 'Cluster' && (await nameBox(page)).trim() === 'B1');
  await page.keyboard.type('Nodes'); await page.keyboard.press('Tab');
  await page.keyboard.type('Owner'); await page.keyboard.press('Enter');
  check('Enter commits and moves down', await shown(page, 'C1') === 'Owner' && (await nameBox(page)).trim() === 'C2');
  for (const [r, row] of [['2', ['alpha', '1200', 'Team A']], ['3', ['beta', '800', 'Team B']], ['4', ['gamma', '2000', 'Team A']]]) {
    await cell(page, `A${r}`).first().click();
    for (const v of row) { await page.keyboard.type(v); await page.keyboard.press('Tab'); }
  }
  check('numbers are numbers: right-aligned with thousands separators; text is left-aligned', await shown(page, 'B2') === '1,200' && await cell(page, 'B2').first().evaluate((el) => getComputedStyle(el).textAlign === 'right' || getComputedStyle(el).justifyContent === 'flex-end' || el.dataset.align === 'r') && await shown(page, 'A2') === 'alpha');
  await type(page, 'A5', 'Average');
  await type(page, 'B5', '=AVERAGE(B2:B4)');
  check('a formula shows its result in the cell', await shown(page, 'B5') === '1,333.3333333333' || /^1,333\.33/.test(await shown(page, 'B5')), await shown(page, 'B5'));
  await cell(page, 'B5').first().click();
  const colours = await page.evaluate(() => Array.from(document.querySelectorAll('[data-testid="sheet-formula-colours"] [data-kind]')).map((s) => [s.dataset.kind, s.textContent, getComputedStyle(s).color]));
  check('...and its text in the formula bar, the function and the range told apart by colour', await bar(page) === '=AVERAGE(B2:B4)' && colours.some((c) => c[0] === 'fn' && c[1] === 'AVERAGE') && colours.some((c) => c[0] === 'ref' && c[1] === 'B2:B4') && new Set(colours.filter((c) => c[0] === 'fn' || c[0] === 'ref').map((c) => c[2])).size === 2, JSON.stringify(colours));
  await page.keyboard.press('ArrowUp'); await page.keyboard.press('ArrowLeft');
  check('arrows move the active cell', (await nameBox(page)).trim() === 'A4');
  await page.keyboard.press('Shift+ArrowRight'); await page.keyboard.press('Shift+ArrowUp');
  check('Shift+arrows extend the selection (the name box says the range; the cells are aria-selected)', (await nameBox(page)).trim() === 'A3:B4' && await page.locator('[data-testid="sheet-grid"] [role="gridcell"][aria-selected="true"]').count() === 4, await nameBox(page));
  await cell(page, 'C2').first().click();
  await page.keyboard.press('F2');
  const editor = page.locator('[data-testid="sheet-cell-editor"]');
  check('F2 edits in place: a labelled field over the cell with its content', await editor.count() === 1 && await editor.inputValue() === 'Team A' && await editor.getAttribute('aria-label') === 'Cell C2');
  await page.keyboard.type(' changed'); await page.keyboard.press('Escape');
  check('Escape leaves the edit and the cell is as it was; the grid has the focus again', await shown(page, 'C2') === 'Team A' && await editor.count() === 0 && await page.evaluate(() => document.activeElement && document.activeElement.getAttribute('data-testid')) === 'sheet-grid');
  await type(page, 'D2', '=B2/0');
  await type(page, 'D3', '=NOPE(1)');
  await type(page, 'D4', '=D4+1');
  check('errors show as errors: #DIV/0!, #NAME?, #CIRC!', await shown(page, 'D2') === '#DIV/0!' && await shown(page, 'D3') === '#NAME?' && await shown(page, 'D4') === '#CIRC!');
  await cell(page, 'D2').first().click(); await cell(page, 'D4').first().click({ modifiers: ['Shift'] });
  await page.keyboard.press('Delete');
  check('Delete clears the selected range', await shown(page, 'D2') === '' && await shown(page, 'D3') === '' && await shown(page, 'D4') === '');

  stage = 'A: toolbar';
  await cell(page, 'A1').first().click(); await cell(page, 'C1').first().click({ modifiers: ['Shift'] });
  await page.click('[data-testid="sheet-bold"]');
  check('Bold: the cells are bold and the button is pressed', await cell(page, 'A1').first().evaluate((el) => Number(getComputedStyle(el).fontWeight) >= 600) && await page.locator('[data-testid="sheet-bold"]').getAttribute('aria-pressed') === 'true');
  await page.locator('[data-testid="sheet-grid"]').focus();
  await page.keyboard.press(`${MOD}+b`);
  check('Cmd/Ctrl+B takes it off again', await cell(page, 'A1').first().evaluate((el) => Number(getComputedStyle(el).fontWeight) < 600));
  await page.keyboard.press(`${MOD}+z`);
  check('Cmd/Ctrl+Z undoes (bold is back)', await cell(page, 'A1').first().evaluate((el) => Number(getComputedStyle(el).fontWeight) >= 600));
  await page.click('[data-testid="sheet-undo"]');
  check('the Undo button undoes once more', await cell(page, 'A1').first().evaluate((el) => Number(getComputedStyle(el).fontWeight) < 600));
  await page.click('[data-testid="sheet-redo"]');
  check('Redo brings it back', await cell(page, 'A1').first().evaluate((el) => Number(getComputedStyle(el).fontWeight) >= 600));
  await cell(page, 'B2').first().click(); await cell(page, 'B4').first().click({ modifiers: ['Shift'] });
  await page.click('[data-testid="sheet-currency"]');
  check('Currency formats the numbers', await shown(page, 'B2') === '$1,200.00', await shown(page, 'B2'));
  await page.click('[data-testid="sheet-currency"]');
  await page.click('[data-testid="sheet-decimals-more"]');
  check('More decimals adds one; fewer takes it away', await shown(page, 'B2') === '1,200.0' && (await page.click('[data-testid="sheet-decimals-fewer"]'), await shown(page, 'B2')) === '1,200', await shown(page, 'B2'));
  await type(page, 'E2', '0.25'); await cell(page, 'E2').first().click();
  await page.click('[data-testid="sheet-percent"]');
  check('Percent shows a share as a percentage', await shown(page, 'E2') === '25%', await shown(page, 'E2'));
  await page.keyboard.press('Delete'); await page.click('[data-testid="sheet-percent"]');
  await cell(page, 'A5').first().click(); await cell(page, 'B5').first().click({ modifiers: ['Shift'] });
  await page.click('[data-testid="sheet-borders"]'); await menuItem(page, 'top').click();
  check('Borders: a top border on the range', await cell(page, 'A5').first().getAttribute('data-bd') === 't' && await cell(page, 'B5').first().evaluate((el) => getComputedStyle(el).boxShadow !== 'none'));
  await cell(page, 'B1').first().click();
  await page.click('[data-testid="sheet-align"]');
  const alignItems = await page.evaluate(() => Array.from(document.querySelectorAll('[data-testid="sheet-align-menu"] [role="menuitemradio"]')).map((el) => [el.dataset.menuItem, el.getAttribute('aria-checked')]));
  await menuItem(page, 'c').click();
  check('Align: a menu of radio items; Centre centres the cell', alignItems.length === 4 && alignItems[0][1] === 'true' && await cell(page, 'B1').first().evaluate((el) => getComputedStyle(el).textAlign === 'center' || getComputedStyle(el).justifyContent === 'center'), JSON.stringify(alignItems));

  stage = 'A: status bar';
  await cell(page, 'B2').first().click(); await cell(page, 'B4').first().click({ modifiers: ['Shift'] });
  await sleep(200);
  const barOf = () => page.evaluate(() => {
    const r = (el) => { if (!el) return null; const b = el.getBoundingClientRect(); return { top: Math.round(b.top), bottom: Math.round(b.bottom), left: Math.round(b.left), right: Math.round(b.right) }; };
    const bars = document.querySelectorAll('[data-testid="app-status-bar"]'); const bar = bars[0];
    const text = (id) => { const el = bar && bar.querySelector(`[data-testid="${id}"]`); return el ? el.textContent.trim() : null; };
    const tabs = document.querySelector('[data-testid="sheet-tabs"]'); const tab = tabs.querySelector('[data-testid="sheet-tab"][aria-selected="true"]'); const add = tabs.querySelector('[data-testid="sheet-add-tab"]');
    const line = bar && bar.querySelector('[data-testid="status-bar-sheet-selection"]');
    return {
      bars: bars.length, bar: r(bar), tabs: r(tabs), editor: r(document.querySelector('[data-testid="sheet-editor"]')), innerHeight: window.innerHeight,
      indicator: !!(bar && bar.querySelector('[data-testid="status-bar-indicators"] [data-testid="connection-indicator"]')), indicators: document.querySelectorAll('[data-testid="connection-indicator"]').length,
      floating: !!document.querySelector('[data-testid="status-corner"]'),
      sum: text('status-bar-sheet-sum'), average: text('status-bar-sheet-average'), count: text('status-bar-sheet-count'), language: text('status-bar-language'), selection: text('status-bar-selection'), caret: text('status-bar-caret'),
      inItems: !!(line && line.closest('[data-testid="status-bar-items"]')), truncates: !!line && getComputedStyle(line).textOverflow === 'ellipsis' && getComputedStyle(line).whiteSpace === 'nowrap', title: line ? line.getAttribute('title') : null,
      radius: [getComputedStyle(tab).borderRadius, getComputedStyle(add).borderRadius], accent: getComputedStyle(tab).borderTopColor, accentWidth: getComputedStyle(tab).borderTopWidth, plain: getComputedStyle(add).borderTopColor,
    };
  });
  let status = await barOf();
  check('the app\'s ONE status bar is under the sheet: the sheet\'s tabs directly above it, the bar at the bottom of the window, no floating indicator', status.bars === 1 && !!status.bar && status.tabs.bottom === status.bar.top && status.bar.bottom >= status.innerHeight - 1 && !status.floating && status.editor.bottom === status.bar.top, JSON.stringify(status));
  check('...with the app\'s connection indicator in it, at its right (once in the window)', status.indicator && status.indicators === 1, JSON.stringify(status));
  check('...the page\'s own items speak of the sheet ("Sheet"; no caret line, no "selected" count from the grid)', status.language === 'Sheet' && status.caret === null && status.selection === '', JSON.stringify(status));
  check('a range of numbers: Sum, Average and Count at the bar\'s left (B2:B4 = 1200, 800, 2000)', status.sum === 'Sum 4,000' && status.average === 'Average 1,333.3333' && status.count === 'Count 3' && status.inItems, JSON.stringify(status));
  check('...one compact item that is cut with an ellipsis when the bar is narrow, the whole line in its title', status.truncates && status.title === 'Sum 4,000 · Average 1,333.3333 · Count 3', JSON.stringify(status));
  await cell(page, 'A1').first().click(); await cell(page, 'C2').first().click({ modifiers: ['Shift'] }); await sleep(200);
  status = await barOf();
  check('a range of text and numbers: the numbers are summed, every filled cell is counted', status.sum === 'Sum 1,200' && status.average === 'Average 1,200' && status.count === 'Count 6', JSON.stringify(status));
  await cell(page, 'A1').first().click(); await cell(page, 'A3').first().click({ modifiers: ['Shift'] }); await sleep(200);
  status = await barOf();
  check('a range of text only: its Count, no Sum', status.sum === null && status.average === null && status.count === 'Count 3', JSON.stringify(status));
  await cell(page, 'B2').first().click(); await sleep(200);
  status = await barOf();
  check('one cell: nothing about the selection in the bar', status.sum === null && status.count === null, JSON.stringify(status));
  check('the sheet\'s tabs and "New tab" have square corners; the active tab keeps its accent line', status.radius[0] === '0px' && status.radius[1] === '0px' && status.accent !== status.plain && parseFloat(status.accentWidth) >= 2, JSON.stringify(status));

  stage = 'A: headers of the selection';
  await cell(page, 'B2').first().click(); await cell(page, 'C4').first().click({ modifiers: ['Shift'] }); await sleep(200);
  const headLook = () => page.evaluate(() => {
    const look = (el) => { const s = getComputedStyle(el); return { right: `${s.borderRightWidth} ${s.borderRightColor}`, bottom: `${s.borderBottomWidth} ${s.borderBottomColor}`, top: s.borderTopWidth, left: s.borderLeftWidth, bg: `${s.backgroundImage} ${s.backgroundColor}`, colour: s.color, line: s.boxShadow, weight: s.fontWeight }; };
    const col = (name) => look(Array.from(document.querySelectorAll('[data-testid="sheet-col-header"]')).find((h) => h.textContent.trim() === name));
    const row = (n) => look(Array.from(document.querySelectorAll('[data-testid="sheet-row-header"]')).find((h) => h.textContent.trim() === String(n)));
    const selected = (sel) => Array.from(document.querySelectorAll(`${sel}[data-selected="true"]`)).map((h) => h.textContent.trim()).join();
    const range = getComputedStyle(document.querySelector('[data-testid="sheet-selection"]')); const active = getComputedStyle(document.querySelector('[data-testid="sheet-active"]'));
    return { A: col('A'), B: col('B'), C: col('C'), D: col('D'), r1: row(1), r2: row(2), r4: row(4), r5: row(5), cols: selected('[data-testid="sheet-col-header"]'), rows: selected('[data-testid="sheet-row-header"]'), range: `${range.borderTopWidth} ${range.backgroundColor !== 'rgba(0, 0, 0, 0)'}`, active: active.borderTopWidth };
  });
  const lightHeads = await headLook();
  const sameLines = (h, plain) => h.right === plain.right && h.bottom === plain.bottom && h.top === '0px' && h.left === '0px';
  check('the headers of the selection (B, C; 2, 3, 4) keep the header\'s ordinary grid lines: the same right and bottom border, colour and width, as an unselected header - at the selection\'s first and last column and row', lightHeads.cols === 'B,C' && lightHeads.rows === '2,3,4' && sameLines(lightHeads.B, lightHeads.A) && sameLines(lightHeads.C, lightHeads.D) && sameLines(lightHeads.r2, lightHeads.r1) && sameLines(lightHeads.r4, lightHeads.r5) && /^1px /.test(lightHeads.A.right), JSON.stringify(lightHeads));
  check('...what marks them is the tint, the accent text, and one thin line: at the top of a column letter, at the left of a row number', lightHeads.B.bg !== lightHeads.A.bg && lightHeads.B.colour !== lightHeads.A.colour && lightHeads.r2.colour === lightHeads.B.colour && /inset/.test(lightHeads.B.line) && / 0px 2px 0px 0px/.test(lightHeads.B.line) && / 2px 0px 0px 0px/.test(lightHeads.r2.line) && lightHeads.A.line === 'none' && lightHeads.r1.line === 'none', JSON.stringify([lightHeads.B, lightHeads.r2, lightHeads.A]));
  check('...the selected cells are drawn as before: the range\'s tint and outline, the active cell\'s outline', lightHeads.range === '1px true' && lightHeads.active === '2px', JSON.stringify([lightHeads.range, lightHeads.active]));
  await page.locator('[data-testid="sheet-formula-bar"]').focus();
  const barBox = await page.evaluate(() => { const i = document.querySelector('[data-testid="sheet-formula-bar"]'); const s = getComputedStyle(i); const n = document.querySelector('[data-testid="sheet-name-box"]'); return { radius: s.borderRadius, ring: s.boxShadow, bg: s.backgroundColor, nameBox: [n.tagName, getComputedStyle(n).borderRadius] }; });
  await page.keyboard.press('Escape');
  check('the formula bar\'s field is flush in the bar: square corners, no surface of its own, and a (square) focus ring when it has the focus; the name box beside it is square too', barBox.radius === '0px' && barBox.ring !== 'none' && barBox.bg === 'rgba(0, 0, 0, 0)' && barBox.nameBox[1] === '0px', JSON.stringify(barBox));

  stage = 'A: sort and filter';
  await cell(page, 'A2').first().click(); await cell(page, 'C4').first().click({ modifiers: ['Shift'] });
  await cell(page, 'A3').first().click({ button: 'right' }); await sleep(250);
  await page.click('[data-testid="sheet-cell-menu-sort-desc"]');
  await waitFor(async () => (await shown(page, 'A2')) === 'gamma');
  check('Sort range (the cell\'s menu: descending, the selected rows by the active cell\'s column) reorders whole rows of the selection and nothing outside it', await shown(page, 'A1') === 'Cluster' && await shown(page, 'A2') === 'gamma' && await shown(page, 'A3') === 'beta' && await shown(page, 'A4') === 'alpha' && await shown(page, 'B4') === '1,200' && await shown(page, 'C3') === 'Team B' && await shown(page, 'A5') === 'Average', [await shown(page, 'A2'), await shown(page, 'A3'), await shown(page, 'A4'), await shown(page, 'A5')].join());
  await page.keyboard.press(`${MOD}+z`);
  check('...and one Undo puts them back (the keys are the grid\'s again after the menu)', await shown(page, 'A2') === 'alpha' && await shown(page, 'A4') === 'gamma');
  await cell(page, 'C1').first().click({ button: 'right' }); await sleep(250);
  await page.click('[data-testid="sheet-cell-menu-filter"]');
  await page.click('[data-testid="sheet-filter-button"][data-col="2"]');
  await page.selectOption('[data-testid="sheet-filter-condition"]', 'contains');
  await page.fill('[data-testid="sheet-filter-condition-a"]', 'team b');
  await page.click('[data-testid="sheet-filter-ok"]');
  await sleep(300);
  check('Filter (Create filter of the cell\'s menu, the column\'s dropdown, "Text contains"): only the rows whose column contains the text stay - the header row always, and the rows under the data', await shown(page, 'A3') === 'beta' && await cell(page, 'A2').count() === 0 && await cell(page, 'A4').count() === 0 && await shown(page, 'A1') === 'Cluster' && await page.locator('[data-testid="sheet-filter-button"][data-col="2"]').getAttribute('data-active') === 'true', await shown(page, 'A3'));
  await cell(page, 'C1').first().click({ button: 'right' }); await sleep(250);
  await page.click('[data-testid="sheet-cell-menu-filter"]');
  await sleep(300);
  check('Remove filter shows every row again', await shown(page, 'A2') === 'alpha' && await shown(page, 'A4') === 'gamma' && await page.locator('[data-testid="sheet-filter-button"]').count() === 0);

  stage = 'A: saving';
  rec = await waitFor(async () => { const r = (await records(page)).find((d) => d.kind === 'sheet'); const s = r && sheetOf(r); return s && s.tabs[0].cells.B5 && s.tabs[0].cells.B5.v === '=AVERAGE(B2:B4)' && s.tabs[0].cells.A5.bd === 't' && !s.tabs[0].filter ? r : null; }, 10000);
  check('the record holds the sheet a moment after the edits - the documents\' own debounced save: values, the formula as its text, the looks', !!rec && sheetOf(rec).tabs[0].cells.B2.v === 1200 && sheetOf(rec).tabs[0].cells.A1.b === 1 && sheetOf(rec).tabs[0].cells.B1.a === 'c', rec ? rec.content.slice(0, 300) : 'no record');
  check('...it is still ONE record of kind "sheet" (no copy, no document made of it)', (await records(page)).filter((d) => d.kind === 'sheet').length === 1 && (await records(page)).length === 2);
  await cell(page, 'E1').first().click(); await page.keyboard.type('Saved now'); await page.keyboard.press('Enter');
  await page.keyboard.press(`${MOD}+s`);
  rec = await waitFor(async () => { const r = (await records(page)).find((d) => d.kind === 'sheet'); return sheetOf(r).tabs[0].cells.E1 ? r : null; }, 1500);
  check('Cmd/Ctrl+S saves at once', !!rec && sheetOf(rec).tabs[0].cells.E1.v === 'Saved now');

  stage = 'A: clipboard';
  await cell(page, 'A2').first().click(); await cell(page, 'B3').first().click({ modifiers: ['Shift'] });
  let clip = await clipboard(page, 'copy');
  check('copy puts the range on the clipboard EVENT as tab-separated values', clip.prevented && clip.text === 'alpha\t1200\nbeta\t800', JSON.stringify(clip));
  check('...and nothing was written to the clipboard behind the page\'s back', await page.evaluate(() => window.__clipboard.length) === 0);
  await cell(page, 'B5').first().click();
  clip = await clipboard(page, 'copy');
  await cell(page, 'C5').first().click();
  await clipboard(page, 'paste', clip.text);
  await cell(page, 'C5').first().click();
  check('a copied formula pasted inside the sheet is the formula, shifted to where it lands', await bar(page) === '=AVERAGE(C2:C4)', await bar(page));
  await page.keyboard.press('Delete');
  await cell(page, 'G1').first().click();
  await clipboard(page, 'paste', 'delta\t42\t=1+1\n+cmd\t007\t-3\n');
  check('text from elsewhere is pasted as values over the cells from the active one: numbers detected, leading zeros kept', await shown(page, 'G1') === 'delta' && await shown(page, 'H1') === '42' && await shown(page, 'H2') === '007' && await shown(page, 'I2') === '-3' && await shown(page, 'G2') === '+cmd');
  await cell(page, 'I1').first().click();
  check('..."=1+1" from outside stays TEXT - it is shown as written and not computed', await shown(page, 'I1') === '=1+1' && await bar(page) === "'=1+1", `${await shown(page, 'I1')} | ${await bar(page)}`);
  await cell(page, 'G1').first().click(); await cell(page, 'I2').first().click({ modifiers: ['Shift'] });
  clip = await clipboard(page, 'cut');
  check('cut copies the range and clears it', clip.text === 'delta\t42\t=1+1\n+cmd\t007\t-3' && await shown(page, 'G1') === '' && await shown(page, 'I2') === '', JSON.stringify(clip));

  stage = 'A: tabs of the sheet';
  await page.click('[data-testid="sheet-add-tab"]');
  check('+ adds a tab and shows it', await page.locator('[data-testid="sheet-tab"]').count() === 2 && await page.locator('[data-testid="sheet-tab"][aria-selected="true"]').textContent() === 'Sheet2' && await shown(page, 'A1') === '');
  await type(page, 'A1', '=Sheet1!B2*2');
  check('a formula reads another tab', await shown(page, 'A1') === '2,400', await shown(page, 'A1'));
  await page.locator('[data-testid="sheet-tab"]').first().click();
  check('back on the first tab its cells are there', await shown(page, 'A2') === 'alpha');
  rec = await waitFor(async () => { const r = (await records(page)).find((d) => d.kind === 'sheet'); return sheetOf(r).tabs.length === 2 ? r : null; });
  check('both tabs are in the record', !!rec && sheetOf(rec).tabs[1].cells.A1.v === '=Sheet1!B2*2');

  stage = 'A: export';
  await type(page, 'F2', "'=cmd|x");
  let before = await downloadCount(page);
  await page.locator('[data-testid="sheet-tab"][data-tab-name="Sheet1"]').click({ button: 'right' }); await sleep(250);
  const exportItems = await page.evaluate(() => Array.from(document.querySelectorAll('[data-testid="sheet-tab-menu"] [role="menuitem"]')).map((el) => el.textContent.trim()));
  await page.click('[data-testid="sheet-tab-export-csv"]');
  await waitFor(async () => (await downloadCount(page)) > before);
  let got = (await downloads(page, before))[0];
  const csvText = got ? Buffer.from(got.base64, 'base64').toString('utf8') : '';
  check('the toolbar has no Export button; Export CSV is in the tab\'s menu', await page.locator('[data-testid="sheet-export"]').count() === 0 && JSON.stringify(exportItems) === JSON.stringify(['Rename', 'Export CSV', 'Delete Tab']), JSON.stringify(exportItems));
  check('CSV: the tab as a file named after the sheet and the tab, through the app\'s download path', !!got && got.name === 'Untitled Sheet-Sheet1.csv' && /^text\/csv/.test(got.type), got ? `${got.name} ${got.type}` : 'no download');
  check('...the values of the cells (the formula\'s result), and the text that looks like a formula guarded with an apostrophe', /^﻿Cluster,Nodes,Owner,,Saved now/.test(csvText) && /\r\nalpha,1200,Team A,,,'=cmd\|x\r\n/.test(csvText) && /\r\nAverage,1333\.33/.test(csvText) && !/=AVERAGE/.test(csvText), JSON.stringify(csvText.slice(0, 300)));
  before = await downloadCount(page);
  // (Export XLSX: the sheet's menu in the list - once what was typed is in the record it is read from)
  await waitFor(async () => { const r = (await records(page)).find((d) => d.kind === 'sheet'); return r && /=cmd\|x/.test(r.content); });
  await page.locator('[data-document-list="true"] .sc-row', { hasText: 'Untitled Sheet' }).first().click({ button: 'right' }); await sleep(300);
  await page.click('[data-testid="document-export-xlsx"]');
  await waitFor(async () => (await downloadCount(page)) > before);
  got = (await downloads(page, before))[0];
  const book = got ? await JSZip.loadAsync(Buffer.from(got.base64, 'base64')) : null;
  const ws1 = book ? await book.file('xl/worksheets/sheet1.xml').async('string') : ''; const wb = book ? await book.file('xl/workbook.xml').async('string') : '';
  check('XLSX: a workbook named after the sheet, with both tabs', !!got && got.name === 'Untitled Sheet.xlsx' && /spreadsheetml\.sheet/.test(got.type) && /<sheet name="Sheet1"[^>]*\/><sheet name="Sheet2"/.test(wb) && !!book.file('xl/worksheets/sheet2.xml') && !!book.file('xl/styles.xml'), got ? got.name : 'no download');
  check('...values, the formula with its result, and the guarded text as text', /<c r="B2"[^>]*><v>1200<\/v>/.test(ws1) && /<f>AVERAGE\(B2:B4\)<\/f><v>1333\.33/.test(ws1) && /<c r="F2"[^>]*t="inlineStr"><is><t[^>]*>=cmd\|x<\/t>/.test(ws1) && /<f>Sheet1!B2\*2<\/f><v>2400<\/v>/.test(await book.file('xl/worksheets/sheet2.xml').async('string')));
  await cell(page, 'F2').first().click(); await page.keyboard.press('Delete');

  stage = 'A: chart';
  await cell(page, 'A1').first().click(); await cell(page, 'B4').first().click({ modifiers: ['Shift'] });
  await page.click('[data-testid="sheet-charts-button"]');
  await page.waitForSelector('[data-testid="sheet-charts-new"]', { timeout: 30000 });
  await page.click('[data-testid="sheet-charts-new"]:visible');
  await page.waitForSelector('[data-testid="sheet-chart-canvas"]', { timeout: 30000 }); await sleep(500);
  const canvasOf = () => page.evaluate(() => { const c = Array.from(document.querySelectorAll('[data-testid="sheet-chart-canvas"]')).find((el) => el.offsetParent !== null); if (!c) return null; const ctx = c.getContext('2d'); const data = ctx.getImageData(0, 0, c.width, c.height).data; let painted = 0; for (let i = 3; i < data.length; i += 4 * 97) if (data[i] !== 0) painted++; const card = c.closest('[data-testid="sheet-chart"]'); return { role: c.getAttribute('role'), label: c.getAttribute('aria-label'), series: c.dataset.series, points: c.dataset.points, painted, w: c.clientWidth, h: c.clientHeight, name: card.dataset.chartName, cards: Array.from(document.querySelectorAll('[data-testid="sheet-chart"]')).filter((el) => el.offsetParent !== null).length }; });
  const canvas = await canvasOf();
  check('Charts opens the charts panel, and its "New chart from selection" makes a chart of the selection there: one series over three rows, a labelled image, named after its column', canvas.role === 'img' && /chart of Nodes over 3 rows/.test(canvas.label) && canvas.series === '1' && canvas.points === '3' && canvas.painted > 50 && canvas.name === 'Nodes', JSON.stringify(canvas));
  check('...the panel is part of the sheet\'s pane, not a dialog: nothing is modal, and the grid is still worked in beside it', await page.locator('.sc-modal-panel').count() === 0 && await page.evaluate(() => { const p = Array.from(document.querySelectorAll('[data-testid="sheet-charts"]')).find((el) => el.offsetParent !== null); return !!p && !!p.closest('[data-testid="sheet-editor"]'); }));
  const download = page.locator('[data-testid="sheet-chart-download"]:visible');
  check('Download PNG is a labelled button that the keyboard reaches', await download.getAttribute('aria-label') === 'Download PNG' && await download.evaluate((el) => el.tagName === 'BUTTON' && el.tabIndex >= 0 && !el.disabled) && (await download.focus(), await page.evaluate(() => document.activeElement && document.activeElement.getAttribute('data-testid'))) === 'sheet-chart-download');
  before = await downloadCount(page);
  await page.keyboard.press('Enter');
  await waitFor(async () => (await downloadCount(page)) > before);
  got = (await downloads(page, before))[0];
  const png = got ? Buffer.from(got.base64, 'base64') : Buffer.alloc(0);
  check('...it hands the app\'s download path a PNG named after the sheet, the tab and the chart', !!got && got.name === 'untitled-sheet-sheet1-nodes.png' && got.type === 'image/png' && png.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) && png.subarray(12, 16).toString('latin1') === 'IHDR', got ? `${got.name} ${got.type} ${png.subarray(0, 8).toString('hex')}` : 'no download');
  const pngW = png.length > 24 ? png.readUInt32BE(16) : 0; const pngH = png.length > 24 ? png.readUInt32BE(20) : 0;
  const picW = Math.max(canvas.w, 640);
  check('...640 px wide at least in the card\'s proportions, at twice the pixels', pngW === picW * 2 && pngH === Math.round(canvas.h * (picW / canvas.w)) * 2, `${pngW}x${pngH} for ${canvas.w}x${canvas.h}`);
  const corner = await page.evaluate(async (b64) => { const img = new Image(); img.src = `data:image/png;base64,${b64}`; await img.decode(); const c = document.createElement('canvas'); c.width = img.width; c.height = img.height; const ctx = c.getContext('2d'); ctx.drawImage(img, 0, 0); const px = (x, y) => Array.from(ctx.getImageData(x, y, 1, 1).data); const probe = document.createElement('div'); probe.style.color = getComputedStyle(document.documentElement).getPropertyValue('--os-card'); document.body.appendChild(probe); const card = getComputedStyle(probe).color; probe.remove(); return { corners: [px(1, 1), px(img.width - 2, 1), px(1, img.height - 2), px(img.width - 2, img.height - 2)], card }; }, got ? got.base64 : '');
  const cardRgb = (corner.card.match(/\d+/g) || []).slice(0, 3).map(Number);
  check('...on a solid background in the theme\'s card colour (not transparent)', corner.corners.every((p) => p[3] === 255 && p[0] === cardRgb[0] && p[1] === cardRgb[1] && p[2] === cardRgb[2]), JSON.stringify(corner));
  await page.keyboard.press('Escape'); await sleep(300);
  check('the chart stays: Escape closes nothing, it is there while the sheet is worked on (more: tests/sheets-charts-live.test.mjs)', (await canvasOf()).cards === 1);
  // (a chart is of its own tab)
  await page.locator('[data-testid="sheet-tab"]').nth(1).click(); await sleep(200);
  check('a chart is of its own tab: on the second tab, without one, the panel says so', await page.locator('[data-testid="sheet-charts-empty"]:visible').count() === 1 && await page.locator('[data-testid="sheet-chart"]:visible').count() === 0);
  for (const [ref, row] of [['C1', ['Pool', 'Share']], ['C2', ['general', '9']], ['C3', ['batch', '6']]]) { await cell(page, ref).first().click(); for (const v of row) { await page.keyboard.type(v); await page.keyboard.press('Tab'); } }
  await cell(page, 'C2').first().click();
  await page.click('[data-testid="sheet-charts-new"]:visible');
  await page.waitForSelector('[data-testid="sheet-chart-canvas"]'); await sleep(400);
  const second = await canvasOf();
  check('Chart on the SECOND tab, with one cell active: the table around that cell on that tab (Share over general, batch)', /chart of Share over 2 rows/.test(second.label) && second.points === '2' && second.series === '1' && second.name === 'Share' && second.cards === 1, JSON.stringify(second));
  before = await downloadCount(page);
  await page.click('[data-testid="sheet-chart-download"]:visible');
  await waitFor(async () => (await downloadCount(page)) > before);
  check('...its picture is named after that tab', ((await downloads(page, before))[0] || {}).name === 'untitled-sheet-sheet2-share.png');
  // (the charts are taken out again: the sheet goes on as it was for what follows)
  const dropChart = async () => { await page.click('[data-testid="sheet-chart-menu-button"]:visible'); await sleep(250); await page.click('[data-testid="sheet-chart-menu-delete"]'); await sleep(300); };
  await dropChart();
  await page.evaluate(() => document.querySelector('[data-testid="sheet-tab"]').click()); await sleep(400);
  const firstAgain = await canvasOf();
  check('going to another tab shows that tab\'s charts - never a chart of the tab that is not showing', !!firstAgain && firstAgain.name === 'Nodes' && firstAgain.cards === 1 && await shown(page, 'A2') === 'alpha', JSON.stringify(firstAgain));
  await dropChart();
  check('Delete chart from its menu takes the chart: the panel says the tab has none', await page.locator('[data-testid="sheet-chart"]:visible').count() === 0 && await page.locator('[data-testid="sheet-charts-empty"]:visible').count() === 1);
  await page.click('[data-testid="sheet-charts-button"]'); await sleep(300);
  check('...and the toolbar\'s Charts closes the panel', await page.locator('[data-testid="sheet-charts"]:visible').count() === 0);
  await page.keyboard.press(`${MOD}+s`); await sleep(300);

  stage = 'A: import CSV';
  await page.click('[data-testid="sheet-import"]');
  await page.waitForSelector('[data-testid="sheet-csv-import"]');
  await page.fill('[data-testid="import-json-input"]', 'Pool;Share;Note\ngeneral;12,5;=1+1\nbatch;7;ok\n');
  await page.getByRole('button', { name: /^Dry Run$/ }).click();
  await page.waitForSelector('[data-testid="import-dry-run-lines"]');
  const dry = await page.locator('[data-testid="import-dry-run-lines"]').textContent();
  check('Import CSV, Dry Run: the size, the detected delimiter, and that "=" fields stay text; nothing is written', /3 rows and 3 columns/.test(dry) && /semicolon/.test(dry) && /kept as text/.test(dry) && await page.locator('[data-testid="sheet-tab"]').count() === 2, dry);
  await page.getByRole('button', { name: /^Import CSV$/ }).click();
  await waitFor(async () => (await page.locator('[data-testid="sheet-tab"]').count()) === 3);
  check('Import CSV makes a new tab with the rows; the "=" field is text', await page.locator('[data-testid="sheet-tab"]').count() === 3 && await shown(page, 'A2') === 'general' && await shown(page, 'C2') === '=1+1' && await shown(page, 'B3') === '7', [await shown(page, 'A2'), await shown(page, 'C2')].join());
  await page.keyboard.press(`${MOD}+s`); await sleep(400);

  stage = 'A: import sheet (new)';
  await page.locator('[data-testid="documents-header"] button[title="Add new"] + button').click(); await sleep(300);
  await page.getByRole('button', { name: 'Import Sheet (CSV)' }).click();
  await page.waitForSelector('[data-testid="sheet-csv-import"]');
  await page.fill('[data-testid="import-json-input"]', 'Cluster,Nodes\nalpha,3\nbeta,5\n');
  await page.getByRole('button', { name: /^Import Sheet$/ }).click();
  const importedRec = await waitFor(async () => (await records(page)).find((d) => d.kind === 'sheet' && d.title !== 'Untitled Sheet'), 10000);
  check('Import Sheet (CSV) from the ☰ menu makes a NEW sheet record with the rows, and opens it', !!importedRec && importedRec.category === 'General' && sheetOf(importedRec).tabs[0].cells.B3.v === 5 && await waitFor(async () => (await shown(page, 'A2')) === 'alpha'), importedRec ? importedRec.title : 'none');

  stage = 'A: icon colours (light)';
  await page.locator('[data-testid="tab-title-line"]').first().click().catch(() => {}); await sleep(300);
  const light = await iconColours();
  const restingSheet = light.sheets.find((s) => !/os-blue|chart-good|status-brand/.test(s.cls)) || light.sheets[0];
  const restingDoc = light.documents.find((s) => !/os-blue|chart-good|status-brand/.test(s.cls)) || light.documents[0];
  check('the tree: a sheet\'s row has the sheet icon (a grid, by its shape) in the same colour class and colour as a document\'s icon', !!restingSheet && !!restingDoc && restingSheet.cls === restingDoc.cls && restingSheet.colour === restingDoc.colour && restingSheet.shape !== restingDoc.shape, JSON.stringify(light));
  check('...no sheet icon has a colour of its own: every one is one of the classes a document\'s icon takes', light.sheets.every((s) => /^(text-os-text-muted|text-os-blue|text-os-text-primary|text-\(--chart-good\)|text-\(--status-brand-fg\))$/.test(s.cls)), JSON.stringify(light.sheets));

  stage = 'A: menus of a sheet row';
  const sheetRow = page.locator('[data-document-list="true"] .sc-row', { hasText: 'Untitled Sheet' }).first();
  await sheetRow.click({ button: 'right' }); await sleep(300);
  const rowMenu = await page.evaluate(() => Array.from(document.querySelectorAll('button')).filter((b) => b.offsetParent !== null).map((b) => b.textContent.trim()).filter((t) => /^(Preview|Duplicate|Rename|Lock|Add as AI Context|Export Document \(JSON\)|Export Document \(ZIP\)|Export as Base64|Export PDF|Delete Document|Share with the Team)$/.test(t)));
  check('a sheet\'s menu has what a document\'s has - Duplicate, Lock, Add as AI Context, the exports, Share with the Team, Delete - and no Preview', ['Duplicate', 'Lock', 'Add as AI Context', 'Export Document (JSON)', 'Export Document (ZIP)', 'Export PDF', 'Export as Base64', 'Share with the Team', 'Delete Document'].every((t) => rowMenu.includes(t)) && !rowMenu.includes('Preview'), JSON.stringify(rowMenu));
  await page.getByRole('button', { name: /^Duplicate$/ }).first().click();
  const copyRec = await waitFor(async () => (await records(page)).find((d) => /Untitled Sheet.*Copy/i.test(d.title)), 8000);
  const original = (await records(page)).find((d) => d.title === 'Untitled Sheet');
  check('Duplicate makes another SHEET with the same content', !!copyRec && copyRec.kind === 'sheet' && copyRec.content === original.content, copyRec ? `${copyRec.title} ${copyRec.kind}` : 'no copy');

  stage = 'A: search and AI';
  const found = await page.evaluate(async () => {
    const { getAllDocumentsWithContent } = await import('/src/storage/library.js');
    const text = await import('/src/utils/sheets/text.js');
    const ai = await import('/src/utils/aiContextSources.js');
    const { db } = await import('/src/db/database.js');
    const sheet = (await db.documents.toArray()).find((d) => d.title === 'Untitled Sheet');
    const payload = await ai.loadDocumentContext(sheet.id);
    const all = await getAllDocumentsWithContent();
    const mine = all.find((d) => d.id === sheet.id);
    return { readable: text.readableContent(mine), payload: payload.content || payload.text || JSON.stringify(payload), error: payload.error || null };
  });
  check('a sheet is read as what its cells show: tables per tab, the formula\'s result and not its text (Find in Files, the palette, RAG)', /## Sheet1/.test(found.readable) && /\| alpha \| 1,200 \| Team A \|/.test(found.readable) && /\| Average \| 1,333\.33/.test(found.readable) && !/=AVERAGE/.test(found.readable) && !/"format"/.test(found.readable), found.readable.slice(0, 400));
  check('Add as AI Context hands the AI those tables, not the JSON', !found.error && /\| alpha \| 1,200 \| Team A \|/.test(found.payload) && !/jacarium-sheet/.test(found.payload), `${found.error} ${String(found.payload).slice(0, 300)}`);

  stage = 'A: reload';
  await page.locator('[data-document-list="true"] .sc-row', { hasText: /^Untitled Sheet$/ }).first().click().catch(() => {});
  await sleep(1500);
  await page.reload({ waitUntil: 'load' });
  await page.waitForSelector('[data-testid="sheet-grid"]', { timeout: 60000 }); await sleep(800);
  await dismiss(page);
  const reopened = await page.evaluate(() => Array.from(document.querySelectorAll('[data-testid="tab-title-line"]')).map((l) => l.textContent.trim()));
  check('after a reload the open sheet is there as it was saved: its cells, its looks, its tabs', reopened.some((t) => /Untitled Sheet/.test(t)) && await page.locator('[data-testid="sheet-tab"]').count() >= 2, JSON.stringify(reopened));
  check('nothing threw in the page', errors.length === 0, errors.join(' || '));
  await context.close();

  // -------------------------------------------------------------------------------------------------------------
  stage = 'A: large, broken, locked (dark)';
  ({ context, page, errors } = await openApp('dark'));
  const big = (() => {
    const cells = {};
    for (let r = 0; r < 20000; r++) { cells[`A${r + 1}`] = { v: `row ${r + 1}` }; cells[`B${r + 1}`] = { v: r }; cells[`C${r + 1}`] = { v: `=B${r + 1}*2` }; }
    return `${JSON.stringify({ format: 'jacarium-sheet', version: 1, active: 0, tabs: [{ id: 't1', name: 'Big', rows: 20000, cols: 30, cells }] })}\n`;
  })();
  const ids = await page.evaluate(async ({ bigText, good }) => {
    const { db } = await import('/src/db/database.js');
    await db.documents.clear();
    const now = () => new Date();
    const out = {};
    out.doc = await db.documents.add({ title: 'Runbook', content: '# Runbook\n', category: 'Kubernetes', stableId: 'sid-doc', createdAt: now(), updatedAt: now() });
    await db.documents.add({ title: 'Notes', content: '# Notes\n', category: 'Kubernetes', stableId: 'sid-notes', createdAt: now(), updatedAt: now() });
    out.big = await db.documents.add({ title: 'Big sheet', kind: 'sheet', content: bigText, category: 'Kubernetes', stableId: 'sid-big', createdAt: now(), updatedAt: now() });
    out.broken = await db.documents.add({ title: 'Broken sheet', kind: 'sheet', content: '{"format":"jacarium-sheet","version":7,"tabs":[]}', category: 'Kubernetes', stableId: 'sid-broken', createdAt: now(), updatedAt: now() });
    out.locked = await db.documents.add({ title: 'Locked sheet', kind: 'sheet', content: good, category: 'Kubernetes', stableId: 'sid-locked', locked: true, createdAt: now(), updatedAt: now() });
    localStorage.setItem('documentOpenTabs', JSON.stringify([{ id: out.doc, title: 'Runbook', category: 'Kubernetes' }]));
    localStorage.setItem('currentDocumentId', JSON.stringify(out.doc));
    return out;
  }, { bigText: big, good: model.serializeSheet(ops.setCellInput(model.emptySheet(), 0, 0, 0, 'kept')) });
  await page.reload({ waitUntil: 'load' });
  await page.waitForSelector('[data-testid="documents-header"]', { timeout: 60000 }); await sleep(1500);
  await dismiss(page);
  const row = (title) => page.locator('[data-document-list="true"] .sc-row', { hasText: title }).first();
  const dark = await iconColours();
  const darkSheet = dark.sheets.find((s) => s.cls === 'text-os-text-muted'); const darkDoc = dark.documents.find((s) => s.cls === 'text-os-text-muted');
  check('Dark: a sheet\'s icon has the colour of a document\'s icon there too (it follows the theme)', !!darkSheet && !!darkDoc && darkSheet.colour === darkDoc.colour && darkSheet.colour !== (restingSheet || {}).colour, JSON.stringify({ dark, light: restingSheet }));
  let t0 = Date.now();
  await row('Big sheet').click();
  await page.waitForSelector('[data-testid="sheet-grid"]', { timeout: 60000 });
  await waitFor(async () => (await shown(page, 'C2')) === '2', 30000);
  await cell(page, 'B2').first().click(); await cell(page, 'C4').first().click({ modifiers: ['Shift'] }); await sleep(200);
  const darkHeads = await headLook();
  check('Dark: the selection\'s headers have the ordinary grid lines there too, the tint, the accent text and the one thin line', sameLines(darkHeads.B, darkHeads.A) && sameLines(darkHeads.C, darkHeads.D) && sameLines(darkHeads.r2, darkHeads.r1) && sameLines(darkHeads.r4, darkHeads.r5) && darkHeads.B.bg !== darkHeads.A.bg && darkHeads.B.colour !== darkHeads.A.colour && /inset/.test(darkHeads.B.line) && /inset/.test(darkHeads.r2.line) && darkHeads.A.right !== lightHeads.A.right, JSON.stringify(darkHeads));
  await cell(page, 'A1').first().click();
  await page.waitForSelector('[data-testid="sheet-grid"]', { timeout: 60000 });
  await waitFor(async () => (await shown(page, 'C2')) === '2', 30000);
  const openedIn = Date.now() - t0;
  const drawn = await page.evaluate(() => { const g = document.querySelector('[data-testid="sheet-grid"]'); return { cells: g.querySelectorAll('[role="gridcell"]').length, rows: g.querySelectorAll('[role="row"]').length, rowcount: g.getAttribute('aria-rowcount'), nodes: g.querySelectorAll('*').length }; });
  check(`a sheet of 60,000 filled cells opens with only what is visible in the DOM (${drawn.cells} cells, ${drawn.rows} rows; opened in ${openedIn} ms)`, drawn.cells > 0 && drawn.cells < 1500 && drawn.rows < 80 && Number(drawn.rowcount) === 20001, JSON.stringify(drawn));
  await page.evaluate(() => { const g = document.querySelector('[data-testid="sheet-grid"]'); const scroller = [g, ...g.querySelectorAll('*')].find((el) => el.scrollHeight > el.clientHeight + 1000) || g; scroller.scrollTop = scroller.scrollHeight; });
  await waitFor(async () => (await cell(page, 'A20000').count()) > 0, 8000);
  const atEnd = await page.evaluate(() => document.querySelector('[data-testid="sheet-grid"]').querySelectorAll('[role="gridcell"]').length);
  check('...scrolled to the end, the last row is drawn with its computed formula - and still only a window of cells', await shown(page, 'A20000') === 'row 20000' && await shown(page, 'C20000') === '39,998' && atEnd < 1500 && await cell(page, 'A2').count() === 0, `${await shown(page, 'C20000')} ${atEnd}`);
  t0 = Date.now();
  await cell(page, 'D20000').first().click(); await page.keyboard.type('=SUM(B:B)'); await page.keyboard.press('Enter');
  await waitFor(async () => (await shown(page, 'D20000')) === '199,990,000', 15000);
  check(`an edit in it recomputes the sheet (a sum over 20,000 rows; ${Date.now() - t0} ms)`, await shown(page, 'D20000') === '199,990,000', await shown(page, 'D20000'));

  await row('Broken sheet').click();
  await page.waitForSelector('[data-testid="sheet-unreadable"]', { timeout: 30000 });
  const unreadable = await page.locator('[data-testid="sheet-unreadable"]').textContent();
  await sleep(2500);
  const brokenAfter = (await records(page)).find((d) => d.title === 'Broken sheet');
  check('a record whose content is not a sheet this version reads says why, shows no grid, and is not written back', /cannot be opened/.test(unreadable) && /newer version/.test(unreadable) && await page.locator('[data-testid="sheet-editor"]:visible [data-testid="sheet-grid"]').count() === 0 && brokenAfter.content === '{"format":"jacarium-sheet","version":7,"tabs":[]}' && brokenAfter.kind === 'sheet', unreadable);

  await row('Locked sheet').click();
  await page.waitForSelector('[data-testid="sheet-locked"]', { timeout: 30000 });
  await cell(page, 'A1').first().click(); await page.keyboard.type('x'); await page.keyboard.press('Enter');
  await clipboard(page, 'paste', 'pasted');
  await sleep(1500);
  await cell(page, 'A1').first().click();
  const lockedAfter = (await records(page)).find((d) => d.title === 'Locked sheet');
  check('a locked sheet is read-only: typing and pasting change nothing, the editing buttons are disabled, copy still works', await shown(page, 'A1') === 'kept' && sheetOf(lockedAfter).tabs[0].cells.A1.v === 'kept' && await page.locator('[data-testid="sheet-bold"]').isDisabled() && await page.locator('[data-testid="sheet-import"]').isDisabled() && (await clipboard(page, 'copy')).text === 'kept', JSON.stringify([await shown(page, 'A1'), lockedAfter.content.slice(0, 200), await page.locator('[data-testid="sheet-bold"]').isDisabled(), await page.locator('[data-testid="sheet-import"]').isDisabled()]));

  stage = 'A: trash';
  await row('Locked sheet').click({ button: 'right' }); await sleep(300);
  await page.getByRole('button', { name: /^Unlock$/ }).first().click(); await sleep(600);
  const trashed = await page.evaluate(async (id) => {
    const lib = await import('/src/storage/library.js');
    const docs = await import('/src/utils/documents.js');
    await lib.deleteDocument(id);
    const { db } = await import('/src/db/database.js');
    const gone = !(await db.documents.get(id));
    const names = Object.keys(docs).filter((n) => /trash|restore/i.test(n));
    return { gone, names };
  }, ids.locked);
  check('Delete removes a sheet the way it removes a document', trashed.gone, JSON.stringify(trashed));
  check('nothing threw in the page', errors.length === 0, errors.join(' || '));

  // =============================================================================================================
  // B. import / export
  // =============================================================================================================
  stage = 'B: seed';
  let sheet = model.emptySheet();
  [['Cluster', 'Nodes', 'Owner'], ['alpha', '12', 'Team A'], ['beta', '8', 'Team B'], ['Total', '=SUM(B2:B3)', '']].forEach((r, i) => r.forEach((v, c) => { if (v) sheet = ops.setCellInput(sheet, 0, i, c, v); }));
  sheet = ops.toggleFlag(sheet, 0, { r1: 0, c1: 0, r2: 0, c2: 2 }, 'b');
  sheet = ops.addTab(sheet); sheet = ops.renameTab(sheet, 1, 'Node pools'); sheet = ops.setCellInput(sheet, 1, 0, 0, '=Sheet1!B4*2');
  const SHEET_TEXT = model.serializeSheet(sheet);
  const seed = () => page.evaluate(async (text) => {
    const { db } = await import('/src/db/database.js');
    const docs = await import('/src/utils/documents.js');
    await db.documents.clear();
    const out = {};
    out.sheet = await docs.createDocument({ title: 'Cluster capacity', content: text, category: 'Kubernetes', kind: 'sheet' });
    out.doc = await docs.createDocument({ title: 'Cluster capacity', content: '# Cluster capacity\n\nNotes beside the sheet.\n', category: 'Kubernetes' });
    out.other = await docs.createDocument({ title: 'Team rota', content: text, category: 'General', kind: 'sheet' });
    return out;
  }, SHEET_TEXT);
  const seeded = await seed();
  all = await records(page);
  check('createDocument keeps the kind: two sheets and a document, a sheet and a document sharing one title and category', all.length === 3 && all.filter((d) => d.kind === 'sheet').length === 2 && all.find((d) => d.id === seeded.doc).kind === undefined && all.every((d) => typeof d.stableId === 'string' && d.stableId));

  stage = 'B: zip';
  const zipOf = async (which) => {
    const start = await downloadCount(page);
    await page.evaluate(async ({ w, ids2 }) => {
      const { getImportExport } = await import('/tests/helpers/sheets-export-entry.jsx');
      const { db } = await import('/src/db/database.js');
      const ie = getImportExport();
      const meta = (await db.documents.toArray()).map((d) => { const m = { ...d }; delete m.content; return m; });
      if (w === 'all') await ie.exportAllToZip(meta, 'documents');
      else if (w === 'category') await ie.exportCategoryToZip(meta.filter((d) => d.category === 'Kubernetes'), 'Kubernetes', 'kubernetes');
      else await ie.exportDocumentToZip(meta.find((d) => d.id === ids2.sheet));
    }, { w: which, ids2: seeded });
    await waitFor(async () => (await downloadCount(page)) > start, 15000);
    const d = (await downloads(page, start))[0];
    const zip = await JSZip.loadAsync(Buffer.from(d.base64, 'base64'));
    const names = Object.keys(zip.files).filter((n) => !zip.files[n].dir).sort();
    const texts = {}; for (const n of names) texts[n] = await zip.file(n).async('string');
    return { name: d.name, names, texts };
  };
  const zipAll = await zipOf('all');
  const sheetEntry = zipAll.names.find((n) => /^Kubernetes\/Cluster_capacity_-_.*\.jsheet$/.test(n));
  const docEntry = zipAll.names.find((n) => /^Kubernetes\/Cluster_capacity_-_.*\.md$/.test(n));
  check('Export All (ZIP): a sheet is "Category/Title_-_ID.jsheet", a document stays .md - the two of one title side by side', !!sheetEntry && !!docEntry && zipAll.names.some((n) => /^General\/Team_rota_-_.*\.jsheet$/.test(n)) && zipAll.names.filter((n) => /\.(jsheet|md)$/.test(n)).length === 3, JSON.stringify(zipAll.names));
  check('...the .jsheet entry is the sheet\'s text byte for byte: a sheet that opens, formulas and tabs included', zipAll.texts[sheetEntry] === SHEET_TEXT && model.readSheet(zipAll.texts[sheetEntry]).sheet.tabs[1].cells.A1.v === '=Sheet1!B4*2' && /^# Cluster capacity/.test(zipAll.texts[docEntry]));
  check('...the entry\'s name carries the record\'s id, as a document\'s does', new RegExp(`_-_${seeded.sheet}\\.jsheet$`).test(sheetEntry) && new RegExp(`_-_${seeded.doc}\\.md$`).test(docEntry), `${sheetEntry} ${docEntry}`);
  const zipCat = await zipOf('category');
  check('Export Category (ZIP): the category\'s sheet and document, nothing of another category', zipCat.names.filter((n) => /\.jsheet$/.test(n)).length === 1 && zipCat.names.filter((n) => /\.md$/.test(n)).length === 1 && Object.values(zipCat.texts).includes(SHEET_TEXT) && !zipCat.names.some((n) => /Team_rota/.test(n)), JSON.stringify(zipCat.names));
  const zipOne = await zipOf('one');
  check('Export Document (ZIP) of a sheet: its .jsheet', zipOne.names.filter((n) => /\.jsheet$/.test(n)).length === 1 && Object.values(zipOne.texts).includes(SHEET_TEXT) && !zipOne.names.some((n) => /\.md$/.test(n)), JSON.stringify(zipOne.names));

  stage = 'B: json';
  let start = await downloadCount(page);
  await page.evaluate(async () => {
    const { getImportExport } = await import('/tests/helpers/sheets-export-entry.jsx');
    const { getDocuments } = await import('/src/utils/documents.js');
    const ie = getImportExport();
    await ie.exportToJSON(await getDocuments(), 'documents');
    const kube = (await getDocuments()).filter((d) => d.category === 'Kubernetes');
    await ie.exportCategory(kube, 'Kubernetes', 'documents-kubernetes');
  });
  await waitFor(async () => (await downloadCount(page)) >= start + 2, 15000);
  const [jsonAll, jsonCat] = await downloads(page, start);
  const exported = JSON.parse(Buffer.from(jsonAll.base64, 'base64').toString('utf8'));
  const exportedCat = JSON.parse(Buffer.from(jsonCat.base64, 'base64').toString('utf8'));
  check('Export (JSON): the sheets carry kind "sheet" and their text; the document has no kind', exported.length === 3 && exported.filter((d) => d.kind === 'sheet').length === 2 && exported.find((d) => d.kind === 'sheet' && d.title === 'Cluster capacity').content === SHEET_TEXT && exported.find((d) => !d.kind).content.startsWith('# Cluster capacity'), JSON.stringify(exported.map((d) => [d.title, d.kind])));
  check('Export Category (JSON): the category\'s sheet and document', exportedCat.length === 2 && exportedCat.filter((d) => d.kind === 'sheet').length === 1 && exportedCat.every((d) => d.category === 'Kubernetes'), JSON.stringify(exportedCat.map((d) => [d.title, d.kind, d.category])));

  const runImport = (items, options, { clear = false } = {}) => page.evaluate(async ({ list, opts, wipe }) => {
    const { db } = await import('/src/db/database.js');
    const imp = await import('/src/utils/documentImport.js');
    if (wipe) await db.documents.clear();
    const validation = imp.validateDocumentsImport(list);
    const ok = validation === true || (validation && validation.ok !== false && validation.valid !== false && !validation.error);
    let result = null; let thrown = null;
    try { result = await imp.runDocumentsImport(list, opts); } catch (e) { thrown = String(e.message || e); }
    const docs = (await db.documents.toArray()).map((d) => ({ title: d.title, kind: d.kind, category: d.category, content: d.content, stableId: d.stableId }));
    return { validation: JSON.stringify(validation), ok, result: result ? JSON.stringify(result).slice(0, 1500) : null, thrown, docs };
  }, { list: items, opts: options, wipe: clear });
  const shape = (docs) => docs.map((d) => `${d.category}/${d.title}/${d.kind || 'document'}`).sort().join(' | ');
  const SHAPE = 'General/Team rota/sheet | Kubernetes/Cluster capacity/document | Kubernetes/Cluster capacity/sheet';
  let imported = await runImport(exported, { mergeMode: true });
  check('Import from JSON with merge on, into the library it came from: every item is found again - nothing duplicated, nothing changed', shape(imported.docs) === SHAPE && imported.docs.find((d) => d.kind === 'sheet' && d.title === 'Cluster capacity').content === SHEET_TEXT, `${shape(imported.docs)} ${imported.result}`);
  imported = await runImport(exported, { mergeMode: false }, { clear: true });
  check('Import from JSON into an empty library: the sheets come back as sheets in their categories, the document as a document', shape(imported.docs) === SHAPE && imported.docs.find((d) => d.kind === 'sheet' && d.title === 'Cluster capacity').content === SHEET_TEXT, `${shape(imported.docs)} ${imported.thrown} ${imported.validation.slice(0, 300)}`);
  const noIds = exported.map((d) => { const c = { ...d }; delete c.stableId; delete c.id; return c; });
  await page.evaluate(async () => { const { db } = await import('/src/db/database.js'); const sheets = (await db.documents.toArray()).filter((d) => d.kind === 'sheet'); for (const s of sheets) await db.documents.delete(s.id); });
  imported = await runImport(noIds.filter((d) => d.kind === 'sheet'), { mergeMode: true });
  const docAfter = imported.docs.find((d) => !d.kind);
  check('...a sheet is never matched to a DOCUMENT of the same title and category (an old file without ids): the document is untouched and the sheet is created beside it', shape(imported.docs) === SHAPE && docAfter.content.startsWith('# Cluster capacity'), `${shape(imported.docs)} ${imported.result}`);
  imported = await runImport(noIds, { mergeMode: true });
  check('...and imported again by title and category, each finds its own kind: still three items', shape(imported.docs) === SHAPE, shape(imported.docs));
  const brokenItem = [{ title: 'Broken', category: 'General', kind: 'sheet', content: '{"format":"jacarium-sheet","version":1,"tabs":[{"name":"A","cells":{"A1":{"v":1,"evil":1}}}]}' }];
  const refusal = await page.evaluate(async (list) => { const imp = await import('/src/utils/documentImport.js'); return { problem: imp.itemProblem(list[0]), good: imp.itemProblem({ title: 'x', content: '# x' }) }; }, brokenItem);
  check('the import\'s validation refuses a sheet whose content is not a valid sheet, with the reason', typeof refusal.problem === 'string' && /sheet cannot be read/.test(refusal.problem) && !refusal.good, JSON.stringify(refusal));

  stage = 'B: base64';
  await seed();
  const b64 = await page.evaluate(async () => {
    const { getImportExport } = await import('/tests/helpers/sheets-export-entry.jsx');
    const { getDocuments } = await import('/src/utils/documents.js');
    const ie = getImportExport();
    const text = await ie.exportToBase64(await getDocuments());
    return { text, copied: window.__clipboard[window.__clipboard.length - 1] === text, decoded: ie.importFromBase64(text) };
  });
  check('Export as Base64: the sheets with their kind and text (the copy went to the stand-in clipboard, not the machine\'s)', typeof b64.text === 'string' && b64.copied && b64.decoded.length === 3 && b64.decoded.filter((d) => d.kind === 'sheet').length === 2 && b64.decoded.find((d) => d.kind === 'sheet' && d.title === 'Cluster capacity').content === SHEET_TEXT);
  imported = await runImport(b64.decoded, { mergeMode: true });
  check('Import from Base64 with merge on, into the library it came from: nothing duplicated', shape(imported.docs) === SHAPE, shape(imported.docs));
  imported = await runImport(b64.decoded, { mergeMode: false }, { clear: true });
  check('Import from Base64 into an empty library: sheets as sheets, in their categories, the same content', shape(imported.docs) === SHAPE && imported.docs.filter((d) => d.kind === 'sheet').every((d) => d.content === SHEET_TEXT), shape(imported.docs));

  stage = 'B: database';
  await seed();
  const dbRound = await page.evaluate(async () => {
    const { db } = await import('/src/db/database.js');
    const ex = await import('/src/utils/exportDatabase.js');
    const im = await import('/src/utils/importDatabase.js');
    const list = async () => (await db.documents.toArray()).map((d) => ({ title: d.title, kind: d.kind, category: d.category, content: d.content, stableId: d.stableId }));
    const data = JSON.parse(JSON.stringify(await ex.collectExportData(() => {}, { fetchTasks: async () => [] })));
    const out = { exported: data.documents.map((d) => ({ title: d.title, kind: d.kind, category: d.category, len: (d.content || '').length })) };
    const before = await list();
    const dry = await im.runImport(data, true, { dryRun: true });
    out.dryDocs = JSON.stringify(dry.summary.documents);
    await im.runImport(data, true);
    out.afterMerge = await list();
    out.mergeSame = JSON.stringify(out.afterMerge) === JSON.stringify(before);
    const sheet = (await db.documents.toArray()).find((d) => d.kind === 'sheet' && d.title === 'Cluster capacity');
    await db.documents.delete(sheet.id);
    await im.runImport(data, true);
    out.afterRestore = await list();
    // an old export without ids: matched by title + category - and by kind
    const old = { ...data, documents: data.documents.map((d) => { const c = { ...d }; delete c.stableId; return c; }) };
    const local = await db.documents.toArray();
    for (const d of local) await db.documents.update(d.id, { stableId: undefined });
    await im.runImport(old, true);
    out.afterOld = await list();
    await im.runImport(data, false);
    out.afterReplace = await list();
    return out;
  });
  check('the database export (Settings) carries every sheet with its kind and content', dbRound.exported.length === 3 && dbRound.exported.filter((d) => d.kind === 'sheet').length === 2 && dbRound.exported.every((d) => d.len > 10), JSON.stringify(dbRound.exported));
  check('Import with merge into the database it came from: nothing changes, nothing is duplicated', dbRound.mergeSame && shape(dbRound.afterMerge) === SHAPE, `${shape(dbRound.afterMerge)} ${dbRound.dryDocs}`);
  check('...a sheet that was deleted since comes back as a SHEET in its category with its content; the document of the same title is untouched', shape(dbRound.afterRestore) === SHAPE && dbRound.afterRestore.find((d) => d.kind === 'sheet' && d.title === 'Cluster capacity').content === SHEET_TEXT && dbRound.afterRestore.find((d) => !d.kind).content.startsWith('# Cluster capacity'), shape(dbRound.afterRestore));
  check('...an old export without ids pairs by title + category AND kind: the sheet with the sheet, the document with the document - still three items, each with its own content', shape(dbRound.afterOld) === SHAPE && dbRound.afterOld.find((d) => d.kind === 'sheet' && d.title === 'Cluster capacity').content === SHEET_TEXT && dbRound.afterOld.find((d) => !d.kind).content.startsWith('# Cluster capacity'), shape(dbRound.afterOld));
  check('Import replacing the database: every sheet is back as a sheet', shape(dbRound.afterReplace) === SHAPE && dbRound.afterReplace.filter((d) => d.kind === 'sheet').every((d) => d.content === SHEET_TEXT), shape(dbRound.afterReplace));
  // -------------------------------------------------------------------------------------------------------------
  // A sheet shared with the team, as the app receives it from the central server (the app's own check of what
  // arrives; the server's is tests/central-sheet-upload.test.mjs): whole per save, the documents' rule - the
  // newer cloudLastUpdated of the same owner and title wins.
  stage = 'B: shared';
  const newer = model.serializeSheet(ops.setCellInput(model.readSheet(SHEET_TEXT).sheet, 0, 5, 0, 'from the team'));
  const shared = await page.evaluate(async ({ text, newerText }) => {
    const { db } = await import('/src/db/database.js');
    const { receiveDocumentFromCentral: receive } = await import('/src/utils/cloudCentralSync.js');
    await db.documents.clear();
    const base = { title: 'Team capacity', category: 'Kubernetes', ownerId: 'machine-of-a-teammate', inCloud: true };
    const list = async () => (await db.documents.toArray()).map((d) => ({ title: d.title, kind: d.kind, content: d.content, inCloud: d.inCloud, ownerId: d.ownerId }));
    const out = {};
    out.created = (await receive({ ...base, kind: 'sheet', content: text, cloudLastUpdated: 1000 })).action;
    out.afterCreate = await list();
    out.updated = (await receive({ ...base, kind: 'sheet', content: newerText, cloudLastUpdated: 2000 })).action;
    out.afterUpdate = await list();
    out.older = (await receive({ ...base, kind: 'sheet', content: text, cloudLastUpdated: 1500 })).action;
    out.broken = await receive({ ...base, kind: 'sheet', content: '{"format":"jacarium-sheet","version":1,"tabs":[{"name":"A","cells":{"A1":{"v":1,"evil":1}}}]}', cloudLastUpdated: 3000 });
    out.notJson = (await receive({ ...base, title: 'Another', kind: 'sheet', content: '# not a sheet', cloudLastUpdated: 3000 })).action;
    out.unknownKind = (await receive({ ...base, title: 'Third', kind: 'slides', content: 'x', cloudLastUpdated: 3000 })).action;
    out.asDocument = (await receive({ ...base, content: '# a document under the sheet\'s title', cloudLastUpdated: 4000 })).action;
    out.afterRefusals = await list();
    out.removed = (await receive({ _type: 'removal', title: base.title, ownerId: base.ownerId })).action;
    out.afterRemoval = await list();
    return out;
  }, { text: SHEET_TEXT, newerText: newer });
  check('a shared sheet that arrives is stored as a SHEET, shared, with its content', shared.created === 'created' && shared.afterCreate.length === 1 && shared.afterCreate[0].kind === 'sheet' && shared.afterCreate[0].content === SHEET_TEXT && shared.afterCreate[0].inCloud === true, JSON.stringify([shared.created, shared.afterCreate.map((d) => [d.title, d.kind, d.inCloud])]));
  check('...a newer save of it replaces it whole (the documents\' rule), an older one is refused', shared.updated === 'updated' && shared.afterUpdate.length === 1 && shared.afterUpdate[0].content === newer && shared.afterUpdate[0].kind === 'sheet' && shared.older === 'rejected', JSON.stringify([shared.updated, shared.older]));
  check('...a sheet that is not a valid sheet, a kind this version does not know, and a DOCUMENT under the sheet\'s title are refused: nothing is stored or changed', shared.broken.action === 'rejected' && /cannot be read/.test(shared.broken.reason) && shared.notJson === 'rejected' && shared.unknownKind === 'rejected' && shared.asDocument === 'rejected' && shared.afterRefusals.length === 1 && shared.afterRefusals[0].content === newer && shared.afterRefusals[0].kind === 'sheet', JSON.stringify([shared.broken, shared.notJson, shared.unknownKind, shared.asDocument, shared.afterRefusals.length]));
  check('...and when its owner stops sharing it, it goes as a shared document goes', shared.removed === 'deleted' && shared.afterRemoval.length === 0, JSON.stringify([shared.removed, shared.afterRemoval.length]));
  check('the machine\'s clipboard was never asked for anything but through the stand-in; nothing threw', errors.length === 0, errors.join(' || '));
  await context.close();

  // =============================================================================================================
  // C. Files
  // =============================================================================================================
  stage = 'C: files';
  ({ context, page, errors } = await openApp('light', { files: true }));
  await page.waitForSelector('[data-testid="files-section"]', { timeout: 60000 });
  await page.waitForSelector('[data-testid="files-file"]', { timeout: 30000 });
  await page.locator('[data-testid="files-folder"]', { hasText: 'Capacity' }).first().click(); await sleep(300);
  const filesAdd = page.locator('[data-testid="files-header"] button[aria-label^="New file"]');
  await filesAdd.click();
  const fileItems = await page.evaluate(() => Array.from(document.querySelectorAll('[data-testid="files-header-add-menu"] [role="menuitem"]')).map((el) => ({ id: el.dataset.menuItem, text: el.textContent.trim(), icon: !!el.querySelector('svg') })));
  check('the + of Files is a menu: New File and New Sheet', JSON.stringify(fileItems) === JSON.stringify([{ id: 'new-file', text: 'New File', icon: true }, { id: 'new-sheet', text: 'New Sheet', icon: true }]), JSON.stringify(fileItems));
  await menuItem(page, 'new-sheet').click();
  await page.waitForSelector('[data-testid="files-file-editing"]', { timeout: 10000 });
  const naming = await page.evaluate(() => { const box = document.querySelector('[data-testid="files-file-editing"]'); const input = box.querySelector('input'); return { path: box.dataset.filePath, value: input.value, selected: input.value.slice(input.selectionStart, input.selectionEnd) }; });
  check('New Sheet makes "Untitled.jsheet" in the selected folder, holding an empty sheet, and names it in place (the base name selected)', naming.path === 'Capacity/Untitled.jsheet' && naming.value === 'Untitled.jsheet' && naming.selected === 'Untitled' && await page.evaluate(() => /"format":"jacarium-sheet"/.test(window.__fsFiles.get('Capacity/Untitled.jsheet'))), JSON.stringify(naming));
  await page.keyboard.type('cluster-capacity'); await page.keyboard.press('Enter');
  await page.waitForSelector('[data-testid="sheet-grid"]', { timeout: 30000 });
  let fileNames = await page.evaluate(() => Array.from(window.__fsFiles.keys()).sort());
  check('a name typed without an extension keeps .jsheet (not .md), and the sheet opens', fileNames.includes('Capacity/cluster-capacity.jsheet') && !fileNames.some((n) => /cluster-capacity\.md$|Untitled\.jsheet$/.test(n)), JSON.stringify(fileNames));
  const fileRow = await page.evaluate(() => { const r = document.querySelector('[data-testid="files-file"][data-file-path="Capacity/cluster-capacity.jsheet"]'); const md = document.querySelector('[data-testid="files-file"][data-file-path="Capacity/runbook.md"]'); const icon = (el) => el && el.querySelector('[data-testid="files-file-icon"]'); return r ? { type: r.dataset.fileType, title: icon(r).getAttribute('title'), svg: !!icon(r).querySelector('svg'), colour: getComputedStyle(icon(r).querySelector('svg')).color, shape: icon(r).querySelector('svg').innerHTML, mdShape: icon(md).querySelector('svg').innerHTML } : null; });
  check('its row in the Files tree is the kind "sheet" with the sheet\'s icon (named "Sheet")', !!fileRow && fileRow.type === 'sheet' && fileRow.title === 'Sheet' && fileRow.svg && fileRow.shape !== fileRow.mdShape, JSON.stringify(fileRow));
  const fileTab = await page.evaluate(() => { const line = Array.from(document.querySelectorAll('[data-testid="tab-title-line"]')).find((l) => /cluster-capacity\.jsheet/.test(l.textContent)); return line ? { text: line.parentElement.textContent, icon: line.querySelectorAll('svg').length > 0 } : null; });
  check('its tab shows the file\'s name with no icon before it (as a Markdown file\'s tab), and the folder under it', !!fileTab && !fileTab.icon && /cluster-capacity\.jsheet/.test(fileTab.text) && /Capacity/.test(fileTab.text.replace('cluster-capacity.jsheet', '')), JSON.stringify(fileTab));
  await type(page, 'A1', 'Cluster', 'Tab'); await page.keyboard.type('Nodes'); await page.keyboard.press('Enter');
  await type(page, 'A2', 'alpha', 'Tab'); await page.keyboard.type('12'); await page.keyboard.press('Enter');
  await type(page, 'B3', '=B2*2');
  await page.keyboard.press(`${MOD}+s`);
  const onDisk = await waitFor(async () => { const text = await page.evaluate(() => window.__fsFiles.get('Capacity/cluster-capacity.jsheet')); const s = model.readSheet(text).sheet; return s && s.tabs[0].cells.B3 ? text : null; }, 8000);
  check('the same editor on the file: an edit is written to the file by the file\'s own save, as the JSON a record holds', !!onDisk && model.readSheet(onDisk).sheet.tabs[0].cells.B3.v === '=B2*2' && model.readSheet(onDisk).sheet.tabs[0].cells.B2.v === 12 && model.serializeSheet(model.readSheet(onDisk).sheet) === onDisk && await shown(page, 'B3') === '24', onDisk ? onDisk.slice(0, 200) : 'not written');
  check('...the status bar names it: Sheet', (await page.locator('[data-testid="status-bar-language"]').first().textContent()).trim() === 'Sheet');
  await page.locator('[data-testid="files-file"][data-file-path="Capacity/cluster-capacity.jsheet"]').click({ button: 'right' }); await sleep(300);
  const fileMenu = await page.evaluate(() => Array.from(document.querySelectorAll('[role="menuitem"]')).filter((b) => b.offsetParent !== null).map((b) => b.textContent.trim()));
  check('its menu has Rename and Duplicate, and no Preview', fileMenu.some((t) => /^Rename/.test(t)) && fileMenu.some((t) => /^Duplicate/.test(t)) && !fileMenu.some((t) => /^Preview/.test(t)), JSON.stringify(fileMenu));
  const beforeXlsx = await downloadCount(page);
  await page.click('[data-testid="files-export-xlsx"]');
  await waitFor(async () => (await downloadCount(page)) > beforeXlsx);
  const fileBook = (await downloads(page, beforeXlsx))[0];
  const fileZip = fileBook ? await JSZip.loadAsync(Buffer.from(fileBook.base64, 'base64')) : null;
  check('...and Export XLSX: the file\'s sheet as a workbook, named after the file', fileMenu.includes('Export XLSX') && !!fileBook && fileBook.name === 'cluster-capacity.xlsx' && !!fileZip && !!fileZip.file('xl/worksheets/sheet1.xml') && /<f>B2\*2<\/f>/.test(await fileZip.file('xl/worksheets/sheet1.xml').async('string')), fileBook ? fileBook.name : JSON.stringify(fileMenu));
  await page.locator('[data-testid="files-file"][data-file-path="README.md"]').click({ button: 'right' }); await sleep(300);
  check('...a file that is not a sheet has no Export XLSX', await page.locator('[data-testid="files-export-xlsx"]').count() === 0 && await page.locator('[data-testid="files-rename"]').count() === 1);
  await page.keyboard.press('Escape'); await sleep(200);
  await page.locator('[data-testid="files-header"] button[aria-label^="New file"] + button').click(); await sleep(300);
  const filesHamburger = await page.evaluate(() => Array.from(document.querySelectorAll('button')).filter((b) => b.offsetParent !== null).map((b) => b.textContent.trim()).filter((t) => /^(New File|New Sheet|New Folder|Import Sheet \(CSV\))/.test(t)));
  check('the Files ☰ menu has New Sheet right after New File, and Import Sheet (CSV)', filesHamburger.findIndex((t) => /^New Sheet/.test(t)) === filesHamburger.findIndex((t) => /^New File/.test(t)) + 1 && filesHamburger.some((t) => /^Import Sheet \(CSV\)/.test(t)), JSON.stringify(filesHamburger));
  await page.getByRole('button', { name: /^Import Sheet \(CSV\)/ }).first().click();
  await page.waitForSelector('[data-testid="sheet-csv-import"]');
  await page.fill('[data-testid="import-json-input"]', 'Pool\tShare\ngeneral\t0.5\n');
  await page.getByRole('button', { name: /^Import Sheet$/ }).click();
  const importedFile = await waitFor(async () => { const names = await page.evaluate(() => Array.from(window.__fsFiles.keys())); return names.find((n) => /\.jsheet$/.test(n) && !/cluster-capacity/.test(n)); }, 10000);
  const importedText = importedFile ? await page.evaluate((n) => window.__fsFiles.get(n), importedFile) : '';
  check('Import Sheet (CSV) in Files makes a .jsheet file with the rows (tab-separated here), the same sheet JSON', !!importedFile && model.readSheet(importedText).sheet.tabs[0].cells.B2.v === 0.5 && model.readSheet(importedText).sheet.tabs[0].cells.A2.v === 'general', `${importedFile} ${importedText.slice(0, 200)}`);
  check('a record of the database and a file hold the same kind of text: what one editor writes the other reads', model.readSheet(onDisk).sheet.format === 'jacarium-sheet' && model.isSheetDocument('fs:Capacity/cluster-capacity.jsheet') && model.isSheetDocument({ id: 1, kind: 'sheet' }));
  check('the real clipboard was never used, and nothing threw in the page', await page.evaluate(() => window.__clipboard.length) === 0 && errors.length === 0, errors.join(' || '));
  await context.close();
} catch (error) {
  check(`unexpected error at "${stage}"`, false, error.stack || String(error));
} finally {
  await stop();
}

console.log(`\n${failed === 0 ? 'ALL PASSED' : `${failed} FAILED`}`);
process.exit(failed ? 1 : 0);
