#!/usr/bin/env node
/**
 * Selecting several rows in the Documents sidebar's sections - DOCUMENTS,
 * TEMPLATES and FILES - in a real browser (Chromium), against the dev server,
 * with an in-memory stand-in for the desktop folder bridge.
 *
 *   - no "Select multiple" icon in a section header; "Select multiple" is in
 *     each section's menu;
 *   - Cmd / Ctrl-click toggles a row and Shift-click selects a range (either
 *     starts selecting); while selecting a plain click toggles; a plain click
 *     otherwise opens the document as ever;
 *   - there is NO action bar: a right-click on a selected row opens the
 *     selection's menu - its count first ("3 selected"), then the section's
 *     bulk actions (what does not apply to the mix is disabled); a right-click
 *     on another row makes that row the selection and shows its own menu;
 *   - the status bar says "N selected · Esc to cancel" (a polite live region);
 *   - Esc, a click on the empty area, or an action ends selecting; Cmd / Ctrl+A
 *     selects all of the section; Space toggles the focused row; the
 *     context-menu key / Shift+F10 opens the selection's menu;
 *   - one section selects at a time;
 *   - Documents' and Templates' bulk move / delete still work, with their
 *     confirmations; Files' bulk move never replaces a file (a name collision
 *     is reported per item and stays selected) and offers no folder inside a
 *     moved folder; Files' bulk delete confirms with the counts and goes to
 *     the trash;
 *   - every new selection starts fresh: after Esc, "Cancel selection", a click on the empty area or a bulk
 *     action nothing of the last selection comes back (not its rows, not its Shift-click anchor), whatever
 *     starts the next one, and a reload restores none;
 *   - a phone: a long press starts selecting, a long press on a selected row
 *     opens the selection's menu;
 *   - the three section headers are the same height with their titles on one
 *     baseline (light and dark, 100% and 150%, the phone);
 *   - selected rows and the status-bar hint keep their contrast in the light,
 *     dark and high-contrast themes.
 *
 * Port MULTI_SELECT_TEST_PORT (5372). Run: node tests/documents-multi-select-live.test.mjs
 */
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { reapOnExit } from './helpers/reap.mjs';
import { COLOR_PROBE } from './helpers/color.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const req = createRequire(path.join(REPO, 'package.json'));
const PORT = Number(process.env.MULTI_SELECT_TEST_PORT || 5372);
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail !== '' ? ' | ' + String(detail).slice(0, 900) : ''}`); if (!ok) failed++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
if (process.env.SKIP_BROWSER_TESTS) { console.log('SKIP: SKIP_BROWSER_TESTS is set'); process.exit(0); }
let pw;
try { pw = req('playwright-core'); } catch { console.log('SKIP: playwright-core is not installed'); process.exit(0); }
const portFree = (port) => new Promise((resolve) => { const s = createServer(); s.once('error', () => resolve(false)); s.listen(port, '127.0.0.1', () => s.close(() => resolve(true))); });
if (!(await portFree(PORT))) { console.log(`SKIP: port ${PORT} is busy (MULTI_SELECT_TEST_PORT)`); process.exit(0); }
let browser;
try { browser = await pw.chromium.launch(); } catch (e) { console.log(`SKIP: Chromium could not start (${String(e.message).split('\n')[0]})`); process.exit(0); }
const vite = reapOnExit(spawn(process.execPath, [path.join(REPO, 'node_modules', 'vite', 'bin', 'vite.js'), '--port', String(PORT), '--strictPort'], { cwd: REPO, stdio: 'ignore' }));
const URL_ = `http://localhost:${PORT}/`;
const stop = async () => { try { await browser.close(); } catch { /* closed */ } try { vite.kill(); } catch { /* gone */ } };   // this test's own children
let ready = false;
for (let i = 0; i < 120; i++) { try { const r = await fetch(URL_); if (r.ok) { ready = true; break; } } catch { /* not up yet */ } await sleep(500); }
if (!ready) { console.log('SKIP: the Vite dev server did not come up'); await stop(); process.exit(0); }

/** The in-memory stand-in for the desktop bridge: a folder that moves and trashes for real (in memory). */
function installBridge() {
  const files = new Map([
    ['Alpha/a1.md', '# a1 of Alpha\n'], ['Alpha/a2.md', '# a2\n'], ['Alpha/Inner/i1.md', '# i1\n'],
    ['Beta/a1.md', '# a1 of Beta\n'], ['Beta/b1.md', '# b1\n'], ['top.md', '# top\n'], ['top2.txt', 'text\n'],
  ]);
  const extraFolders = new Set();
  const state = { root: '~/Sample/Library', name: 'Library', visible: true, watch: true, missing: false };
  const version = (text) => `v${text.length}:${text}`.slice(0, 64);
  const folders = () => { const out = new Set(extraFolders); for (const p of files.keys()) { const parts = p.split('/'); for (let i = 1; i < parts.length; i++) out.add(parts.slice(0, i).join('/')); } return Array.from(out).sort(); };
  const isFolder = (p) => folders().includes(p);
  const nameOf = (p) => p.slice(p.lastIndexOf('/') + 1);
  window.__fsTest = { files, trashed: [], moves: [] };
  window.__JACARIUM_TEST_FS_LIBRARY = {
    state: async () => ({ ok: true, state: { ...state } }),
    chooseFolder: async () => ({ ok: true, cancelled: true }),
    open: async () => ({ ok: true, state: { ...state } }),
    close: async () => ({ ok: true, state: { ...state } }),
    setWatch: async () => ({ ok: true, state: { ...state } }),
    reveal: async () => ({ ok: true }),
    // (as the main process: ONE folder's direct children per call - folders first, natural order; all folders; counts)
    list: async (folder = '') => {
      const prefix = folder ? `${folder}/` : '';
      const dirs = new Set(); const direct = [];
      for (const p of [...files.keys(), ...Array.from(extraFolders, (f) => `${f}/`)]) { if (!p.startsWith(prefix)) continue; const rest = p.slice(prefix.length); const cut = rest.indexOf('/'); if (cut >= 0) dirs.add(prefix + rest.slice(0, cut)); else if (files.has(p)) direct.push(p); else dirs.add(p); }
      const natural = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
      return { ok: true, folder, folders: Array.from(dirs).sort(natural.compare).map((path) => ({ path })), files: direct.sort(natural.compare).map((path) => ({ path })), total: dirs.size + direct.length, next: null };
    },
    folders: async () => ({ ok: true, folders: folders(), truncated: false }),
    count: async (paths) => ({ ok: true, count: { files: paths.filter((p) => files.has(p)).length, folders: paths.filter((p) => !files.has(p)).length, inside: Array.from(files.keys()).filter((k) => paths.some((p) => !files.has(p) && k.startsWith(`${p}/`))).length, capped: false } }),
    read: async (p) => (files.has(p) ? { ok: true, file: { path: p, content: files.get(p), version: version(files.get(p)), mtimeMs: 1, size: files.get(p).length, bom: false, eol: 'lf' } } : { ok: false, code: 'not-found', message: 'The file does not exist any more.' }),
    version: async (p) => ({ ok: true, path: p, version: files.has(p) ? version(files.get(p)) : null }),
    write: async (p, text) => { files.set(p, text); return { ok: true, saved: true, path: p, version: version(text), mtimeMs: 2, size: text.length }; },
    createFile: async (folder, name) => { const p = `${folder ? `${folder}/` : ''}${/\.md$/.test(name) ? name : `${name}.md`}`; files.set(p, ''); return { ok: true, file: { path: p, version: version(''), mtimeMs: 2, size: 0 } }; },
    createFolder: async (parent, name) => { const p = `${parent ? `${parent}/` : ''}${name}`; extraFolders.add(p); return { ok: true, path: p }; },
    rename: async (p) => ({ ok: true, moved: { path: p, from: p, folder: false } }),
    // as the main process: never over an existing name, never a folder into itself
    move: async (p, folder) => {
      const to = `${folder ? `${folder}/` : ''}${nameOf(p)}`;
      const dir = isFolder(p);
      if (dir && (to === p || to.startsWith(`${p}/`))) return { ok: false, code: 'invalid-path', message: 'A folder cannot be moved into itself.' };
      if (to !== p && (files.has(to) || isFolder(to))) return { ok: false, code: 'exists', message: `"${nameOf(p)}" already exists there.` };
      if (dir) { for (const [k, v] of Array.from(files)) if (k.startsWith(`${p}/`)) { files.delete(k); files.set(`${to}${k.slice(p.length)}`, v); } }
      else { const v = files.get(p); files.delete(p); files.set(to, v); }
      window.__fsTest.moves.push([p, to]);
      return { ok: true, moved: { path: to, from: p, folder: dir } };
    },
    duplicate: async (p) => ({ ok: true, copy: { path: p, from: p } }),
    trash: async (p) => { window.__fsTest.trashed.push(p); for (const k of Array.from(files.keys())) if (k === p || k.startsWith(`${p}/`)) files.delete(k); extraFolders.delete(p); return { ok: true, path: p }; },
    readAll: async () => ({ ok: true, documents: [], skipped: 0, truncated: false }),
    onChanged: () => () => {}, onStateChanged: () => () => {},
  };
}

async function open({ scheme = 'light', phone = false, highContrast = false, viewport = { width: 1360, height: 900 } } = {}) {
  const context = await browser.newContext({ viewport: phone ? { width: 390, height: 844 } : viewport, reducedMotion: 'reduce', colorScheme: scheme === 'light' ? 'light' : 'dark', ...(phone ? { hasTouch: true, isMobile: true } : {}) });
  await context.addInitScript((s) => {
    try {
      localStorage.setItem('whatsNewLastSeen', '99.0.0');
      localStorage.setItem('app-theme', s);
      localStorage.setItem('documentSidebarTemplatesVisible', 'true');
      localStorage.setItem('expandedDocumentCategories', JSON.stringify(['General', 'Work']));
      localStorage.setItem('expandedTemplateCategories', JSON.stringify(['General']));
      localStorage.setItem('expandedFileFolders', JSON.stringify(['Alpha', 'Alpha/Inner', 'Beta']));
    } catch { /* storage */ }
  }, scheme);
  await context.addInitScript(installBridge);
  await context.route('**/api/**', (r) => r.fulfill({ status: 404, json: { error: 'no backend in this test' } }));
  await context.route('**/socket.io/**', (r) => r.abort());
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => { const m = String(e.message || e); if (!/Failed to fetch|\/api\/|Load failed|ResizeObserver/.test(m)) errors.push(m); });
  await page.goto(URL_, { waitUntil: 'load' }); await sleep(1500);
  await page.evaluate(async () => {
    const { db } = await import('/src/db/database.js');
    await db.documents.clear();
    const now = new Date();
    const ids = [];
    for (const [title, category] of [['Doc A', 'General'], ['Doc B', 'General'], ['Doc C', 'General'], ['Doc D', 'General'], ['Doc W', 'Work']]) ids.push(await db.documents.add({ title, content: `# ${title}\n`, category, stableId: `sid-${title}`, createdAt: now, updatedAt: now }));
    await db.documentTemplates.clear();
    for (const name of ['Tpl one', 'Tpl two', 'Tpl three']) await db.documentTemplates.add({ name, category: 'General', content: `Body of ${name}`, createdAt: now, updatedAt: now });
    localStorage.setItem('documentOpenTabs', JSON.stringify([{ id: ids[0], title: 'Doc A', category: 'General' }]));
    localStorage.setItem('currentDocumentId', JSON.stringify(ids[0]));
  });
  await page.reload({ waitUntil: 'load' });
  await page.waitForSelector(phone ? '[data-testid="mobile-bottom-nav"]' : '.sc-editor-cm .cm-content', { timeout: 60000 });
  await sleep(1200);
  for (let i = 0; i < 6; i++) { const b = page.getByRole('button', { name: /^Got it!$/ }); if (await b.count()) { await b.first().click().catch(() => {}); break; } await sleep(250); }
  if (highContrast) { await page.evaluate(async () => { (await import('/src/utils/readingAids.js')).saveReadingAids({ highContrast: true }); }); await sleep(600); }
  await page.evaluate(COLOR_PROBE);
  return { context, page, errors };
}

/** Helpers bound to a page. */
function on(page) {
  const docRow = (title) => page.locator('[data-select-scope="documents"] .sc-row', { hasText: title }).first();
  const tplRow = (name) => page.locator('[data-testid="template-row"]', { hasText: name }).first();
  const fileRow = (rel) => page.locator(`[data-testid="files-section"] .sc-row:has([data-file-path="${rel}"])`).first();
  const folder = (rel) => page.locator(`[data-testid="files-folder"][data-key="folder:${rel}"]`).first();
  const selectedIn = (scope) => page.evaluate((s) => Array.from(document.querySelectorAll(`[data-select-scope="${s}"] [data-multi-selected="true"]`)).map((el) => { const key = el.dataset.key || el.querySelector('[data-key]')?.dataset.key; return (key && !key.startsWith('document:') ? key : el.querySelector('span.truncate, .truncate')?.textContent || el.textContent).trim(); }), scope);
  const hint = () => page.evaluate(() => { const el = document.querySelector('[data-testid="status-bar-selection"]'); return el ? { text: el.textContent.trim(), section: el.dataset.section || null, live: el.getAttribute('aria-live'), role: el.getAttribute('role'), visible: !el.classList.contains('sr-only'), inBar: !!el.closest('[data-testid="app-status-bar"]') && el.closest('[data-testid="status-bar-items"]')?.firstElementChild === el } : null; });
  const checkboxes = (scope) => page.locator(`[data-select-scope="${scope}"] [data-testid="row-select"]`).count();
  const bulk = () => page.evaluate(() => {
    const count = document.querySelector('[data-testid="bulk-menu-count"]');
    if (!count) return null;
    const menu = count.closest('[role="menu"]') || count.parentElement;
    return { count: count.textContent.trim(), items: Array.from(menu.querySelectorAll('button')).filter((b) => !b.closest('.sc-submenu') && b.textContent.trim()).map((b) => ({ label: b.textContent.trim().replace(/\s+/g, ' '), disabled: b.disabled || b.getAttribute('aria-disabled') === 'true', title: b.getAttribute('title') })) };
  });
  // (close any menu, and leave the focus on the page itself - not in the editor, whose keys are its own)
  const closeMenus = async () => { await page.keyboard.press('Escape'); await sleep(150); if (await page.locator('.sc-context-menu, [role="menu"]').count()) { await page.mouse.click(1000, 500); await sleep(150); } await page.evaluate(() => { if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur(); }); };
  const sectionMenu = async (header) => { await page.locator(`[data-testid="${header}"] button[aria-label="Menu"]`).click(); await sleep(300); };
  const tabs = () => page.evaluate(() => { const pane = document.querySelector('[data-testid="documents-pane-left"]'); return pane && pane.firstElementChild ? pane.firstElementChild.textContent : ''; });
  const statusMessage = () => page.evaluate(() => (document.querySelector('[data-testid="status-bar-message"]')?.textContent || '').trim());
  return { docRow, tplRow, fileRow, folder, selectedIn, hint, checkboxes, bulk, closeMenus, sectionMenu, tabs, statusMessage };
}
const labels = (b) => (b ? b.items.map((i) => i.label) : []);
const item = (b, re) => (b ? b.items.find((i) => re.test(i.label)) : null);

try {
  // =================================================================================================================
  // 1. DOCUMENTS
  // =================================================================================================================
  {
    const { context, page, errors } = await open();
    const h = on(page);
    await page.waitForSelector('[data-testid="files-section"]', { timeout: 20000 });
    check('no section header has a "Select multiple" icon', (await page.locator('[data-testid="document-sidebar"] [title="Select multiple"], [data-testid="document-sidebar"] [title="Exit selection mode"]').count()) === 0);
    const before = await h.hint();
    check('nothing is being selected: the status bar says nothing about a selection, no row has a checkbox', !!before && before.text === '' && !before.visible && (await h.checkboxes('documents')) === 0, JSON.stringify(before));

    // the menu
    await h.sectionMenu('documents-header');
    await page.locator('.sc-menu button', { hasText: 'Select multiple' }).click();
    let hint = await h.hint();
    check('Documents menu > Select multiple starts selecting: the status bar says "0 selected · Esc to cancel" (a polite status, in the bar)', !!hint && hint.text === '0 selected · Esc to cancel' && hint.visible && hint.live === 'polite' && hint.role === 'status' && hint.inBar && hint.section === 'documents', JSON.stringify(hint));
    check('...and every document row has a checkbox', (await h.checkboxes('documents')) === 5);
    const tabsBefore = await h.tabs();
    await h.docRow('Doc B').click();
    check('while selecting, a plain click toggles the row (it is not opened)', JSON.stringify(await h.selectedIn('documents')) === JSON.stringify(['Doc B']) && (await h.hint()).text === '1 selected · Esc to cancel' && (await h.tabs()) === tabsBefore, JSON.stringify(await h.selectedIn('documents')));
    await h.docRow('Doc B').click();
    check('...and again un-toggles it', (await h.selectedIn('documents')).length === 0);
    await h.sectionMenu('documents-header');
    check('the menu item now says "Cancel selection"', (await page.locator('.sc-menu button', { hasText: 'Cancel selection' }).count()) === 1);
    await h.closeMenus();
    await page.keyboard.press('Escape'); await sleep(250);
    check('Esc ends selecting: no hint, no checkboxes', !(await h.hint()).visible && (await h.checkboxes('documents')) === 0);

    // Cmd / Ctrl-click and Shift-click
    await h.docRow('Doc B').click({ modifiers: [MOD] });
    check(`${MOD}-click selects a row and starts selecting, without opening it`, JSON.stringify(await h.selectedIn('documents')) === JSON.stringify(['Doc B']) && (await h.hint()).text === '1 selected · Esc to cancel' && (await h.tabs()) === tabsBefore);
    await h.docRow('Doc D').click({ modifiers: ['Shift'] });
    check('Shift-click selects the range from the last toggled row', JSON.stringify((await h.selectedIn('documents')).sort()) === JSON.stringify(['Doc B', 'Doc C', 'Doc D']) && (await h.hint()).text === '3 selected · Esc to cancel', JSON.stringify(await h.selectedIn('documents')));
    await h.docRow('Doc C').click({ modifiers: [MOD] });
    check(`${MOD}-click on a selected row un-selects it`, JSON.stringify((await h.selectedIn('documents')).sort()) === JSON.stringify(['Doc B', 'Doc D']));
    await h.docRow('Doc C').click({ modifiers: [MOD] });
    const look = await page.evaluate(() => { const C = window.__color; const on = document.querySelector('[data-select-scope="documents"] [data-multi-selected="true"]'); const off = Array.from(document.querySelectorAll('[data-select-scope="documents"] .sc-row')).find((r) => !r.dataset.multiSelected); const s = (el) => ({ bg: getComputedStyle(el).backgroundColor, bar: getComputedStyle(el).borderLeftColor }); return { on: s(on), off: s(off), ratio: C.measure(on.querySelector('span.truncate')).ratio, box: on.querySelector('[data-testid="row-select"]').getAttribute('aria-checked'), offBox: off.querySelector('[data-testid="row-select"]').getAttribute('aria-checked'), label: on.querySelector('[data-testid="row-select"]').getAttribute('aria-label') }; });
    check('selected rows have the shared selected-row look (the tint over the row\'s bar) and a ticked, labelled checkbox', look.on.bg !== look.off.bg && look.on.bar !== 'rgba(0, 0, 0, 0)' && look.ratio >= 4.5 && look.box === 'true' && look.offBox === 'false' && /^Select Doc /.test(look.label), JSON.stringify(look));

    // the selection's menu
    await h.docRow('Doc C').click({ button: 'right' });
    await sleep(300);
    let menu = await h.bulk();
    check('a right-click on a selected row opens the selection\'s menu: "3 selected" first', !!menu && menu.count === '3 selected', JSON.stringify(menu));
    check('...with Documents\' bulk actions: Export (JSON, Base64), Move to Category, Share with the Team, Sync Changes, Stop Sharing, Manage Permissions, Delete Selected', ['Export Selected (JSON)', 'Export as Base64', 'Move to Category', 'Share with the Team', 'Sync Changes', 'Stop Sharing', 'Manage Permissions', 'Delete Selected'].every((l) => labels(menu).includes(l)), labels(menu).join(' | '));
    check('...what does not apply to the mix is disabled, with the reason (none of these documents is shared)', item(menu, /^Share with the Team/).disabled === false && [/^Sync Changes/, /^Stop Sharing/, /^Manage Permissions/].every((re) => item(menu, re).disabled && /shared by you/.test(item(menu, re).title || '')), JSON.stringify(menu.items));
    check('there is no action bar anywhere', (await page.locator('[data-testid="selection-bar"]').count()) === 0);
    await h.closeMenus();
    check('closing the menu keeps the selection', (await h.selectedIn('documents')).length === 3, JSON.stringify(await h.selectedIn('documents')));
    await h.docRow('Doc A').click({ button: 'right' });
    await sleep(300);
    const single = await page.evaluate(() => ({ bulk: !!document.querySelector('[data-testid="bulk-menu-count"]'), text: Array.from(document.querySelectorAll('.fixed button')).map((b) => b.textContent.trim()).join(' | ') }));
    check('a right-click on an UNSELECTED row makes that row the selection and shows its own menu', JSON.stringify(await h.selectedIn('documents')) === JSON.stringify(['Doc A']) && !single.bulk && /Delete Document/.test(single.text) && /Duplicate/.test(single.text), `${JSON.stringify(await h.selectedIn('documents'))} ${single.text.slice(0, 300)}`);
    await h.closeMenus();

    // the keyboard
    if ((await h.checkboxes('documents')) === 0) await h.docRow('Doc A').click({ modifiers: [MOD] });
    await page.keyboard.press(`${MOD}+a`);
    await sleep(200);
    check(`${MOD}+A selects every document of the section`, (await h.selectedIn('documents')).length === 5 && (await h.hint()).text === '5 selected · Esc to cancel', JSON.stringify(await h.hint()));
    await page.locator('[data-select-scope="documents"] [data-testid="row-select"]').first().focus();
    const firstTitle = (await page.locator('[data-select-scope="documents"] .sc-row span.truncate').first().textContent()).trim();
    await page.keyboard.press('Space');
    await sleep(200);
    check('Space toggles the focused row', (await h.selectedIn('documents')).length === 4 && !(await h.selectedIn('documents')).includes(firstTitle), `${firstTitle}: ${JSON.stringify(await h.selectedIn('documents'))}`);
    await page.keyboard.press('Space');
    await sleep(150);
    await page.keyboard.press('ContextMenu');
    await sleep(300);
    menu = await h.bulk();
    check('the context-menu key opens the selection\'s menu', !!menu && menu.count === '5 selected', JSON.stringify(menu));
    await h.closeMenus();
    await page.keyboard.press('Shift+F10');
    await sleep(300);
    menu = await h.bulk();
    check('Shift+F10 opens it too', !!menu && menu.count === '5 selected', JSON.stringify(menu));
    await h.closeMenus();
    await page.keyboard.press('Escape'); await sleep(250);
    check('Esc ends selecting', !(await h.hint()).visible && (await h.selectedIn('documents')).length === 0);
    // the editor keeps its own Cmd/Ctrl+A
    await page.locator('.sc-editor-cm .cm-content').click();
    await page.keyboard.press(`${MOD}+a`);
    check(`outside selecting, ${MOD}+A in the editor is the editor's (no selection starts)`, !(await h.hint()).visible && (await h.checkboxes('documents')) === 0);

    // a click on the empty area
    await h.docRow('Doc B').click({ modifiers: [MOD] });
    const list = await page.locator('[data-select-scope="documents"]').boundingBox();
    const lastRow = await page.evaluate(() => Math.max(...Array.from(document.querySelectorAll('[data-select-scope="documents"] .sc-row'), (r) => r.getBoundingClientRect().bottom)));
    if (list.y + list.height - lastRow > 10) {
      await page.mouse.click(list.x + list.width / 2, list.y + list.height - 4);
      await sleep(250);
      check('a plain click on the empty area of the list ends selecting', !(await h.hint()).visible && (await h.selectedIn('documents')).length === 0);
    } else { console.log('PASS: (no empty area under the documents at this height: the click-outside check is skipped)'); await page.keyboard.press('Escape'); }

    // the existing bulk features: move, then delete (with its confirmation)
    await h.docRow('Doc B').click({ modifiers: [MOD] });
    await h.docRow('Doc C').click({ modifiers: [MOD] });
    await h.docRow('Doc B').click({ button: 'right' });
    await page.locator('.fixed button', { hasText: 'Move to Category' }).first().click();
    await page.locator('.fixed button', { hasText: 'Move to Category' }).first().hover();   // (the same submenu as one document's: no modal)
    await page.locator('.sc-submenu [role="menuitem"]', { hasText: /^Work$/ }).first().click();
    await sleep(800);
    const moved = await page.evaluate(async () => { const { db } = await import('/src/db/database.js'); return (await db.documents.toArray()).map((d) => `${d.title}:${d.category}`).sort(); });
    check('bulk Move to Category still moves the selected documents', moved.includes('Doc B:Work') && moved.includes('Doc C:Work') && moved.includes('Doc A:General') && moved.includes('Doc D:General'), moved.join(', '));
    check('...and the action ends selecting', !(await h.hint()).visible && (await h.checkboxes('documents')) === 0);
    await h.docRow('Doc B').click({ modifiers: [MOD] });
    await h.docRow('Doc C').click({ modifiers: [MOD] });
    await h.docRow('Doc C').click({ button: 'right' });
    await page.locator('.fixed button', { hasText: 'Delete Selected' }).first().click();
    await sleep(300);
    const confirm = await page.evaluate(() => document.querySelector('[role="dialog"]')?.textContent || '');
    check('bulk Delete asks first, with the count', /delete 2 documents/.test(confirm), confirm.slice(0, 200));
    const beforeDelete = await page.evaluate(async () => { const { db } = await import('/src/db/database.js'); return db.documents.count(); });
    check('...nothing is deleted before the confirmation', beforeDelete === 5);
    await page.locator('[role="dialog"] button', { hasText: 'Delete Documents' }).click();
    await sleep(900);
    const left = await page.evaluate(async () => { const { db } = await import('/src/db/database.js'); return (await db.documents.toArray()).map((d) => d.title).sort(); });
    check('...and then deletes exactly the selected documents', JSON.stringify(left) === JSON.stringify(['Doc A', 'Doc D', 'Doc W']), left.join(', '));
    check('...and ends selecting', !(await h.hint()).visible);

    // ===============================================================================================================
    // 2. one section at a time; TEMPLATES
    // ===============================================================================================================
    await h.docRow('Doc A').click({ modifiers: [MOD] });
    check('(a document is selected)', (await h.hint()).section === 'documents' && (await h.selectedIn('documents')).length === 1);
    await h.tplRow('Tpl one').click({ modifiers: [MOD] });
    let tHint = await h.hint();
    check('starting a selection in TEMPLATES ends the one in DOCUMENTS: one section selects at a time', tHint.section === 'templates' && tHint.text === '1 selected · Esc to cancel' && (await h.selectedIn('documents')).length === 0 && (await h.checkboxes('documents')) === 0 && (await h.selectedIn('templates')).length === 1, JSON.stringify(tHint));
    await h.tplRow('Tpl two').click({ modifiers: ['Shift'] });
    const tplOrder = await page.evaluate(() => Array.from(document.querySelectorAll('[data-testid="template-row"]')).map((r) => r.textContent.trim()));
    const a = tplOrder.findIndex((t) => /Tpl one/.test(t)); const b = tplOrder.findIndex((t) => /Tpl two/.test(t));
    check('Shift-click selects the range of templates', (await h.selectedIn('templates')).length === Math.abs(a - b) + 1, `${JSON.stringify(tplOrder)} ${JSON.stringify(await h.selectedIn('templates'))}`);
    await page.keyboard.press('Escape'); await sleep(200);
    check('Esc ends selecting in Templates', !(await h.hint()).visible && (await h.selectedIn('templates')).length === 0);
    await h.sectionMenu('templates-header');
    await page.locator('[data-testid="templates-select-multiple"]').click();
    await sleep(250);
    check('Templates menu > Select multiple starts selecting there', (await h.hint()).section === 'templates' && (await h.hint()).text === '0 selected · Esc to cancel' && (await h.checkboxes('templates')) === (await page.locator('[data-testid="template-row"]').count()) && (await h.checkboxes('templates')) >= 3, `${JSON.stringify(await h.hint())} ${await h.checkboxes('templates')}`);
    await h.tplRow('Tpl one').click();
    await h.tplRow('Tpl two').click();
    await h.tplRow('Tpl two').click({ button: 'right' });
    await sleep(300);
    let tMenu = await h.bulk();
    check('a right-click on a selected template: "2 selected" and Delete Selected (Templates\' only bulk action)', !!tMenu && tMenu.count === '2 selected' && JSON.stringify(labels(tMenu)) === JSON.stringify(['Delete Selected']), JSON.stringify(tMenu));
    await h.closeMenus();
    await h.tplRow('Tpl three').click({ button: 'right' });
    await sleep(300);
    const tSingle = await page.evaluate(() => ({ bulk: !!document.querySelector('[data-testid="bulk-menu-count"]'), text: Array.from(document.querySelectorAll('.fixed button')).map((x) => x.textContent.trim()).join(' | ') }));
    check('a right-click on an unselected template makes it the selection and shows its own menu', !tSingle.bulk && /Delete Template/.test(tSingle.text) && (await h.selectedIn('templates')).length === 1 && /Tpl three/.test((await h.selectedIn('templates'))[0]), tSingle.text.slice(0, 300));
    await h.closeMenus();
    if ((await h.checkboxes('templates')) === 0) { await h.sectionMenu('templates-header'); await page.locator('[data-testid="templates-select-multiple"]').click(); }
    await page.keyboard.press(`${MOD}+a`); await sleep(200);
    const allTemplates = await page.locator('[data-testid="template-row"]').count();
    check(`${MOD}+A selects every template of the section`, (await h.selectedIn('templates')).length === allTemplates && (await h.hint()).text === `${allTemplates} selected · Esc to cancel`, `${(await h.selectedIn('templates')).length} of ${allTemplates}`);
    await page.keyboard.press('Escape'); await sleep(250);
    await h.tplRow('Tpl one').click({ modifiers: [MOD] });
    await h.tplRow('Tpl two').click({ modifiers: [MOD] });
    await page.evaluate(() => { if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur(); });
    await page.keyboard.press('ContextMenu'); await sleep(300);
    tMenu = await h.bulk();
    check('the context-menu key opens the templates\' selection menu', !!tMenu && tMenu.count === '2 selected', JSON.stringify(tMenu));
    await page.locator('.fixed button', { hasText: 'Delete Selected' }).first().click();
    await sleep(300);
    const tConfirm = await page.evaluate(() => document.querySelector('[role="dialog"]')?.textContent || '');
    check('bulk Delete of templates asks first, with the count', /delete 2 templates/.test(tConfirm) && (await page.evaluate(async () => { const { db } = await import('/src/db/database.js'); return (await db.documentTemplates.toArray()).filter((t) => /^Tpl /.test(t.name)).length; })) === 3, tConfirm.slice(0, 200));
    await page.locator('[role="dialog"] button').filter({ hasText: /^Delete/ }).last().click();
    await sleep(900);
    const tLeft = await page.evaluate(async () => { const { db } = await import('/src/db/database.js'); return (await db.documentTemplates.toArray()).map((t) => t.name).filter((n) => /^Tpl /.test(n)); });
    check('...then deletes exactly those, and ends selecting', JSON.stringify(tLeft) === JSON.stringify(['Tpl three']) && !(await h.hint()).visible, tLeft.join(', '));

    // ===============================================================================================================
    // 3. FILES
    // ===============================================================================================================
    const fileMenuText = async () => (await page.locator('[data-testid="files-context-menu"]').textContent()) || '';
    await h.fileRow('top.md').click({ button: 'right' });
    await page.locator('[data-testid="files-context-menu"]').waitFor({ timeout: 4000 });
    check('a file\'s menu has no explanatory note (no "not synced", no "belong to Documents")', !/not synced|belong to Documents|local database/i.test(await fileMenuText()) && (await page.locator('[data-testid="files-not-synced-note"]').count()) === 0, await fileMenuText());
    await h.closeMenus();
    check('there is no path line under the FILES header', (await page.locator('[data-testid="files-root-path"]').count()) === 0);
    const tabsBeforeFiles = await h.tabs();
    await h.fileRow('Alpha/a1.md').click({ modifiers: [MOD] });
    check(`${MOD}-click on a file selects it and starts selecting in FILES (the file is not opened; any other section's selection ends)`, JSON.stringify(await h.selectedIn('files')) === JSON.stringify(['file:Alpha/a1.md']) && (await h.hint()).section === 'files' && (await h.hint()).text === '1 selected · Esc to cancel' && (await h.tabs()) === tabsBeforeFiles, JSON.stringify(await h.selectedIn('files')));
    await h.folder('Alpha/Inner').locator('button').last().click({ modifiers: [MOD] });
    check('a folder can be selected too', JSON.stringify((await h.selectedIn('files')).sort()) === JSON.stringify(['file:Alpha/a1.md', 'folder:Alpha/Inner']) && (await h.hint()).text === '2 selected · Esc to cancel', JSON.stringify(await h.selectedIn('files')));
    const innerOpen = await page.evaluate(() => !!document.querySelector('[data-file-path="Alpha/Inner/i1.md"]'));
    await h.folder('Alpha/Inner').locator('button[title="Collapse"], button[title="Expand"]').click();
    check('while selecting, a folder\'s chevron still opens and closes it (its name ticks it)', innerOpen !== (await page.evaluate(() => !!document.querySelector('[data-file-path="Alpha/Inner/i1.md"]'))) && (await h.selectedIn('files')).length === 2);
    await h.fileRow('Alpha/a1.md').click({ button: 'right' });
    await page.locator('[data-testid="files-context-menu"]').waitFor({ timeout: 4000 });
    let fMenu = await h.bulk();
    check('a right-click on a selected file: "2 selected", Move to Folder and Delete - no Export, no sharing', !!fMenu && fMenu.count === '2 selected' && /Move to Folder/.test(await fileMenuText()) && labels(fMenu).some((l) => /^Delete$/.test(l)) && !/Export|Share|Sync|Rename|Duplicate/.test(await fileMenuText()), await fileMenuText());
    await page.locator('[data-testid="files-bulk-move"]').hover();
    await page.locator('[data-testid="files-bulk-move-submenu"]').waitFor({ timeout: 4000 });
    const targets = await page.evaluate(() => Array.from(document.querySelectorAll('[data-testid="files-bulk-move-submenu"] button')).map((x) => x.textContent.trim()));
    check('Move to Folder offers no folder inside a moved folder (nor the moved folder, nor where they all are)', targets.includes('Beta') && targets.includes('Top level') && !targets.includes('Alpha/Inner') && !targets.includes('Alpha'), targets.join(' | '));
    await page.locator('[data-testid="files-bulk-move-submenu"] button', { hasText: 'Beta' }).first().click();
    await sleep(900);
    const afterMove = await page.evaluate(() => ({ files: Array.from(window.__fsTest.files.keys()).sort(), betaA1: window.__fsTest.files.get('Beta/a1.md'), alphaA1: window.__fsTest.files.get('Alpha/a1.md'), moves: window.__fsTest.moves }));
    check('the bulk move moved the folder (with what is in it) and did NOT replace the file whose name is taken: both files are as they were', afterMove.files.includes('Beta/Inner/i1.md') && !afterMove.files.includes('Alpha/Inner/i1.md') && afterMove.betaA1 === '# a1 of Beta\n' && afterMove.alphaA1 === '# a1 of Alpha\n' && afterMove.moves.length === 1, JSON.stringify(afterMove));
    const report = await h.statusMessage();
    check('the collision is reported per item, by name', /1 moved to "Beta"/.test(report) && /1 not moved: a1\.md/.test(report), report);
    check('...and what was not moved stays selected', JSON.stringify(await h.selectedIn('files')) === JSON.stringify(['file:Alpha/a1.md']) && (await h.hint()).text === '1 selected · Esc to cancel', JSON.stringify(await h.selectedIn('files')));
    await h.fileRow('Beta/b1.md').click({ button: 'right' });
    await page.locator('[data-testid="files-context-menu"]').waitFor({ timeout: 4000 });
    check('a right-click on an unselected file makes it the selection and shows the file\'s own menu', !(await h.bulk()) && /Rename/.test(await fileMenuText()) && JSON.stringify(await h.selectedIn('files')) === JSON.stringify(['file:Beta/b1.md']), await fileMenuText());
    await h.closeMenus();
    await page.keyboard.press('Escape'); await sleep(250);
    check('Esc ends selecting in Files', !(await h.hint()).visible && (await h.selectedIn('files')).length === 0);

    // the menu, the keyboard, select all
    await h.sectionMenu('files-header');
    await page.locator('.sc-menu button', { hasText: 'Select multiple' }).click();
    check('Files menu > Select multiple starts selecting there', (await h.hint()).section === 'files' && (await h.hint()).text === '0 selected · Esc to cancel' && (await h.checkboxes('files')) > 0);
    await page.locator('[data-testid="files-tree"]').focus();
    await page.keyboard.press('Home'); await sleep(120);
    await page.keyboard.press('Space'); await sleep(150);
    const first = await page.evaluate(() => document.querySelector('[data-testid="files-tree"] [data-key]').dataset.key);
    check('in the tree, Space ticks the row the arrow keys are on', JSON.stringify(await h.selectedIn('files')) === JSON.stringify([first]), JSON.stringify(await h.selectedIn('files')));
    await page.keyboard.press('ArrowDown'); await sleep(120);
    await page.keyboard.press('Space'); await sleep(150);
    check('...Arrow Down, Space: the next one too', (await h.selectedIn('files')).length === 2);
    await page.keyboard.press(`${MOD}+a`); await sleep(200);
    const all = await page.evaluate(() => document.querySelectorAll('[data-testid="files-tree"] [data-key]').length);
    check(`${MOD}+A selects every row of the tree`, (await h.selectedIn('files')).length === all && all >= 6, `${(await h.selectedIn('files')).length} of ${all}`);
    await page.keyboard.press('Escape'); await sleep(250);

    // delete: the counts, the trash
    await h.folder('Beta').locator('button').last().click({ modifiers: [MOD] });
    await h.fileRow('top.md').click({ modifiers: [MOD] });
    await h.fileRow('Beta/b1.md').click({ modifiers: [MOD] });   // inside the selected folder: counted with the folder
    await page.keyboard.press('Shift+F10'); await sleep(300);
    fMenu = await h.bulk();
    check('Shift+F10 opens the files\' selection menu', !!fMenu && fMenu.count === '3 selected', JSON.stringify(fMenu));
    await page.locator('[data-testid="files-bulk-delete"]').click();
    await sleep(300);
    const fConfirm = await page.evaluate(() => document.querySelector('[role="dialog"]')?.textContent || '');
    check('bulk Delete in Files asks first, stating the counts (the folder with what is inside it) and the trash', /1 file and 1 folder \(with 3 files inside\)/.test(fConfirm) && /system trash/.test(fConfirm) && (await page.evaluate(() => window.__fsTest.trashed.length)) === 0, fConfirm.slice(0, 260));
    await page.locator('[role="dialog"] button', { hasText: 'Move to Trash' }).click();
    await sleep(900);
    const trashed = await page.evaluate(() => ({ trashed: window.__fsTest.trashed.slice().sort(), files: Array.from(window.__fsTest.files.keys()).sort() }));
    check('...then moves exactly the folder and the file to the trash (the folder once, with its contents)', JSON.stringify(trashed.trashed) === JSON.stringify(['Beta', 'top.md']) && !trashed.files.some((p) => p.startsWith('Beta/')) && trashed.files.includes('Alpha/a1.md') && trashed.files.includes('top2.txt'), JSON.stringify(trashed));
    check('...and ends selecting', !(await h.hint()).visible && (await h.selectedIn('files')).length === 0);
    // the empty strip under the rows
    await h.fileRow('Alpha/a2.md').click({ modifiers: [MOD] });
    await page.locator('[data-testid="files-root"]').click();
    await sleep(200);
    check('a plain click on the empty area under the tree ends selecting', !(await h.hint()).visible && (await h.selectedIn('files')).length === 0);
    await page.locator('[data-testid="files-root"]').click();
    check('...and outside selecting it selects the folder itself (the root), as before', (await page.locator('[data-testid="files-root"]').getAttribute('data-selected')) === 'true');
    check('desktop: no page errors', errors.length === 0, errors.join(' | '));
    await context.close();
  }

  // =================================================================================================================
  // 4. the three section headers are one header: the same height, the titles on one baseline
  // =================================================================================================================
  const headers = (page) => page.evaluate(() => ['documents-header', 'files-header', 'templates-header'].map((id) => {
    const el = document.querySelector(`[data-testid="${id}"]`);
    if (!el) return null;
    const r = el.getBoundingClientRect(); const t = el.querySelector('h2'); const tr = t.getBoundingClientRect(); const cs = getComputedStyle(t);
    const buttons = Array.from(el.querySelectorAll('button[aria-label="Menu"], button[title^="New"], button[aria-label^="Add"]')).map((b) => { const br = b.getBoundingClientRect(); return `${Math.round(br.width * 10) / 10}x${Math.round(br.height * 10) / 10}@${Math.round((br.top - r.top) * 10) / 10}`; });
    const icon = el.querySelector('button[aria-label="Menu"] svg').getBoundingClientRect();
    return { id, height: r.height, titleTop: tr.top - r.top, titleBottom: tr.bottom - r.top, titleLeft: tr.left - r.left, font: `${cs.fontSize}/${cs.lineHeight}/${cs.fontWeight}/${cs.fontFamily}/${cs.letterSpacing}/${cs.textTransform}`, padding: getComputedStyle(el).padding, menu: buttons[buttons.length - 1], icon: Math.round(icon.width * 10) / 10 };
  }).filter(Boolean));
  const sameHeaders = (list) => list.length >= 2 && list.every((x) => Math.abs(x.height - list[0].height) <= 0.5 && Math.abs(x.titleTop - list[0].titleTop) <= 0.5 && Math.abs(x.titleBottom - list[0].titleBottom) <= 0.5 && Math.abs(x.titleLeft - list[0].titleLeft) <= 0.5 && x.font === list[0].font && x.padding === list[0].padding && x.menu === list[0].menu && x.icon === list[0].icon);
  for (const scheme of ['light', 'dark']) {
    const { context, page } = await open({ scheme });
    await page.waitForSelector('[data-testid="files-section"]', { timeout: 20000 });
    for (const scale of [100, 150]) {
      await page.evaluate(async (s) => { (await import('/src/utils/readingAids.js')).saveReadingAids({ interfaceScale: s }); }, scale);
      await sleep(600);
      const list = await headers(page);
      check(`${scheme} ${scale}%: the DOCUMENTS, FILES and TEMPLATES headers have the same height (±0.5 px), padding, title font and baseline, and menu button`, list.length === 3 && sameHeaders(list), JSON.stringify(list));
    }
    await page.evaluate(async () => { (await import('/src/utils/readingAids.js')).saveReadingAids({ interfaceScale: 100 }); });
    await context.close();
  }

  // =================================================================================================================
  // 5. themes: the selected rows and the status-bar hint
  // =================================================================================================================
  for (const [name, scheme, highContrast] of [['Light', 'light', false], ['Dark', 'dark', false], ['Light + high contrast', 'light', true], ['Dark + high contrast', 'dark', true]]) {
    const { context, page } = await open({ scheme, highContrast });
    const h = on(page);
    await page.waitForSelector('[data-testid="files-section"]', { timeout: 20000 });
    const floor = highContrast ? 7 : 4.5;
    const measure = () => page.evaluate(() => {
      const C = window.__color;
      const row = document.querySelector('[data-multi-selected="true"]');
      const label = row.querySelector('span.truncate, .truncate');
      const hint = document.querySelector('[data-testid="status-bar-selection"]');
      const box = row.querySelector('[data-testid="row-select"] svg');
      return { text: C.measure(label).ratio, hint: C.measure(hint).ratio, box: box ? C.measure(box).ratio : null, bg: getComputedStyle(row).backgroundColor, bar: getComputedStyle(row).borderLeftColor };
    });
    await h.docRow('Doc B').click({ modifiers: [MOD] });
    await sleep(350);
    const d = await measure();
    check(`${name}: a selected document row - its title reaches ${floor}:1, its checkbox 3:1, with the tint and the accent bar; the status-bar hint reaches ${floor}:1`, d.text >= floor && d.hint >= floor && d.box >= 3 && d.bg !== 'rgba(0, 0, 0, 0)' && d.bar !== 'rgba(0, 0, 0, 0)', JSON.stringify(d));
    await h.tplRow('Tpl one').click({ modifiers: [MOD] });
    await sleep(350);
    const t = await measure();
    check(`${name}: a selected template row - its name reaches ${floor}:1, with the tint and the accent bar`, t.text >= floor && t.bg !== 'rgba(0, 0, 0, 0)' && t.bar !== 'rgba(0, 0, 0, 0)', JSON.stringify(t));
    await h.folder('Alpha').locator('button').last().click({ modifiers: [MOD] });
    await h.fileRow('Alpha/a2.md').click({ modifiers: [MOD] });
    await sleep(350);
    const f = await page.evaluate(() => { const C = window.__color; return Array.from(document.querySelectorAll('[data-select-scope="files"] [data-multi-selected="true"]')).map((row) => ({ text: C.measure(row.querySelector('span.truncate')).ratio, box: C.measure(row.querySelector('[data-testid="row-select"] svg')).ratio, bg: getComputedStyle(row).backgroundColor, bar: getComputedStyle(row).borderLeftColor })); });
    check(`${name}: a selected folder and a selected file - names ${floor}:1, checkboxes 3:1, the same tint and bar on both`, f.length === 2 && f.every((x) => x.text >= floor && x.box >= 3 && x.bg !== 'rgba(0, 0, 0, 0)') && f[0].bar === f[1].bar && f[0].bg === f[1].bg, JSON.stringify(f));
    await context.close();
  }

  // =================================================================================================================
  // 6. the phone: a long press
  // =================================================================================================================
  {
    const { context, page, errors } = await open({ phone: true });
    const h = on(page);
    await page.locator('[data-testid="mobile-open-sidebar"]').click();
    await page.waitForSelector('[data-testid="mobile-drawer"] [data-testid="documents-header"]', { timeout: 8000 });
    await sleep(400);
    const phoneHeaders = await headers(page);
    check('phone: the section headers shown in the drawer are the same height with their titles aligned', sameHeaders(phoneHeaders), JSON.stringify(phoneHeaders));
    const longPress = async (locator) => {
      const box = await locator.boundingBox();
      const point = { x: Math.round(box.x + 60), y: Math.round(box.y + box.height / 2) };
      await locator.evaluate((el, p) => { el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 7, clientX: p.x, clientY: p.y, isPrimary: true })); }, point);
      await sleep(750);
      await locator.evaluate((el, p) => { el.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 7, clientX: p.x, clientY: p.y, isPrimary: true })); el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, clientX: p.x, clientY: p.y })); }, point);
      await sleep(300);
    };
    const drawerOpen = () => page.locator('[data-testid="mobile-drawer"] [data-testid="documents-header"]').count();
    await longPress(h.docRow('Doc B'));
    check('phone: a long press on a document starts selecting with that row (it is not opened: the drawer stays)', JSON.stringify(await h.selectedIn('documents')) === JSON.stringify(['Doc B']) && (await drawerOpen()) === 1 && (await h.checkboxes('documents')) === 5, JSON.stringify(await h.selectedIn('documents')));
    await h.docRow('Doc C').click();
    check('phone: then a tap toggles another row', (await h.selectedIn('documents')).length === 2 && (await drawerOpen()) === 1, `${JSON.stringify(await h.selectedIn('documents'))} drawer ${await drawerOpen()} boxes ${await h.checkboxes('documents')}`);
    await longPress(h.docRow('Doc C'));
    const pMenu = await h.bulk();
    check('phone: a long press on a selected row opens the selection\'s menu ("2 selected", Delete Selected)', !!pMenu && pMenu.count === '2 selected' && labels(pMenu).includes('Delete Selected') && (await h.selectedIn('documents')).length === 2, JSON.stringify(pMenu));
    // an action from that menu: Delete asks first (with the count); cancelled, the selection is as it was
    await page.locator('.sc-context-menu button', { hasText: 'Delete Selected' }).first().click();
    await sleep(400);
    const pConfirm = await page.evaluate(() => document.querySelector('[role="dialog"]')?.textContent || '');
    check('phone: the menu\'s Delete asks first, with the count', /delete 2 documents/.test(pConfirm), pConfirm.slice(0, 160));
    await page.locator('[role="dialog"] button', { hasText: 'Cancel' }).first().click();
    await sleep(400);
    if ((await drawerOpen()) === 0) { await page.locator('[data-testid="mobile-open-sidebar"]').click(); await page.waitForSelector('[data-testid="mobile-drawer"] [data-testid="documents-header"]', { timeout: 8000 }); await sleep(300); }
    check('phone: cancelled, nothing is deleted and the selection is as it was', (await h.selectedIn('documents')).length === 2 && (await h.checkboxes('documents')) === 5 && (await page.evaluate(async () => { const { db } = await import('/src/db/database.js'); return db.documents.count(); })) === 5, JSON.stringify(await h.selectedIn('documents')));
    await page.locator('[data-testid="documents-header"] button[aria-label="Menu"]').click();
    await page.locator('.sc-menu button', { hasText: 'Cancel selection' }).click();
    await sleep(250);
    check('phone: the menu\'s "Cancel selection" ends selecting (there is no Esc on a phone)', (await h.checkboxes('documents')) === 0 && (await h.selectedIn('documents')).length === 0);
    await h.docRow('Doc D').evaluate((el) => { const r = el.getBoundingClientRect(); const o = { bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 9, isPrimary: true }; el.dispatchEvent(new PointerEvent('pointerdown', { ...o, clientX: r.left + 60, clientY: r.top + 10 })); el.dispatchEvent(new PointerEvent('pointermove', { ...o, clientX: r.left + 60, clientY: r.top + 40 })); });
    await sleep(750);
    check('phone: a press that moves (a scroll) does not start selecting', (await h.checkboxes('documents')) === 0);
    check('phone: no page errors', errors.length === 0, errors.join(' | '));
    await context.close();
  }

  // =================================================================================================================
  // 7. every new selection starts fresh: nothing of the last one comes back - not its rows, not its Shift anchor
  // =================================================================================================================
  {
    const { context, page, errors } = await open();
    const h = on(page);
    await page.waitForSelector('[data-testid="files-section"]', { timeout: 20000 });
    const esc = async () => { await page.evaluate(() => { if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur(); }); await page.keyboard.press('Escape'); await sleep(250); };
    const sections = {
      documents: { rows: ['Doc A', 'Doc B', 'Doc C', 'Doc D'].map((t) => h.docRow(t)), start: async () => { await h.sectionMenu('documents-header'); await page.locator('.sc-menu button', { hasText: 'Select multiple' }).click(); await sleep(250); }, cancel: async () => { await h.sectionMenu('documents-header'); await page.locator('.sc-menu button', { hasText: 'Cancel selection' }).click(); await sleep(250); } },
      templates: { rows: ['Tpl one', 'Tpl two', 'Tpl three'].map((t) => h.tplRow(t)), start: async () => { await h.sectionMenu('templates-header'); await page.locator('[data-testid="templates-select-multiple"]').click(); await sleep(250); }, cancel: async () => { await h.sectionMenu('templates-header'); await page.locator('[data-testid="templates-select-multiple"]').click(); await sleep(250); } },
      files: { rows: ['Alpha/a1.md', 'Alpha/a2.md', 'top.md', 'Beta/b1.md'].map((t) => h.fileRow(t)), start: async () => { await h.sectionMenu('files-header'); await page.locator('.sc-menu button', { hasText: 'Select multiple' }).click(); await sleep(250); }, cancel: async () => { await h.sectionMenu('files-header'); await page.locator('.sc-menu button', { hasText: 'Cancel selection' }).click(); await sleep(250); } },
    };
    for (const [scope, sec] of Object.entries(sections)) {
      const count = async () => (await h.selectedIn(scope)).length;
      const [r1, r2, r3] = sec.rows; const other = sec.rows[sec.rows.length - 1];
      for (const row of [r1, r2, r3]) await row.click({ modifiers: [MOD] });
      check(`${scope}: (three rows are selected)`, (await count()) === 3 && (await h.hint()).text === '3 selected · Esc to cancel', JSON.stringify(await h.selectedIn(scope)));
      await esc();
      check(`${scope}: Esc clears the selection: no hint, nothing selected`, (await count()) === 0 && !(await h.hint()).visible);
      await sec.start();
      check(`${scope}: starting again from the menu begins with NOTHING selected ("0 selected")`, (await count()) === 0 && (await h.hint()).text === '0 selected · Esc to cancel' && (await h.hint()).section === scope, `${JSON.stringify(await h.selectedIn(scope))} ${JSON.stringify(await h.hint())}`);
      await sec.cancel();
      check(`${scope}: "Cancel selection" ends it`, (await count()) === 0 && !(await h.hint()).visible);
      for (const row of [r1, r2]) await row.click({ modifiers: [MOD] });
      await esc();
      await other.click({ modifiers: [MOD] });
      check(`${scope}: starting again with ${MOD}-click on another row selects exactly that one row`, (await count()) === 1 && (await h.hint()).text === '1 selected · Esc to cancel', JSON.stringify(await h.selectedIn(scope)));
      await esc();
      // the Shift anchor is gone too: a Shift-click that starts a selection selects that row, not a range from the old anchor
      await r1.click({ modifiers: [MOD] });
      await esc();
      await r3.click({ modifiers: ['Shift'] });
      check(`${scope}: starting again with Shift-click selects exactly that row (no range from the last selection's anchor)`, (await count()) === 1, JSON.stringify(await h.selectedIn(scope)));
      // a click on the empty area, then again
      const empty = scope === 'files' ? page.locator('[data-testid="files-root"]') : null;
      if (empty) { await empty.click(); await sleep(250); } else { await esc(); }
      await r2.click({ modifiers: [MOD] });
      check(`${scope}: after leaving by the empty area / Esc, a new selection is that one row`, (await count()) === 1, JSON.stringify(await h.selectedIn(scope)));
      // a reload: the multi-selection is never stored or restored
      const stored = await page.evaluate(() => Object.entries(localStorage).filter(([k]) => /multi|selectedDoc|selectedTemplate|selectedFile|selectionMode/i.test(k)).map(([k]) => k));
      check(`${scope}: nothing of the selection is in the device's storage`, stored.length === 0, stored.join(', '));
      await esc();
    }
    // a bulk action completes: the set is empty, and the next selection is fresh
    await h.docRow('Doc B').click({ modifiers: [MOD] });
    await h.docRow('Doc C').click({ modifiers: [MOD] });
    await h.docRow('Doc B').click({ button: 'right' });
    await page.locator('.fixed button', { hasText: 'Move to Category' }).first().click();
    await page.locator('.fixed button', { hasText: 'Move to Category' }).first().hover();   // (the same submenu as one document's: no modal)
    await page.locator('.sc-submenu [role="menuitem"]', { hasText: /^Work$/ }).first().click();
    await sleep(800);
    check('documents: a completed bulk action (Move to Category) leaves nothing selected', (await h.selectedIn('documents')).length === 0 && !(await h.hint()).visible);
    await sections.documents.start();
    check('documents: ...and the next selection starts with 0 selected', (await h.selectedIn('documents')).length === 0 && (await h.hint()).text === '0 selected · Esc to cancel');
    await esc();
    await h.tplRow('Tpl three').click({ modifiers: [MOD] });
    await h.tplRow('Tpl three').click({ button: 'right' });
    await page.locator('.fixed button', { hasText: 'Delete Selected' }).first().click();
    await sleep(300);
    await page.locator('[role="dialog"] button').filter({ hasText: /^Delete/ }).last().click();
    await sleep(900);
    check('templates: a completed bulk action (Delete) leaves nothing selected', (await h.selectedIn('templates')).length === 0 && !(await h.hint()).visible);
    await sections.templates.start();
    check('templates: ...and the next selection starts with 0 selected', (await h.selectedIn('templates')).length === 0 && (await h.hint()).text === '0 selected · Esc to cancel');
    await esc();
    await h.fileRow('top2.txt').click({ modifiers: [MOD] });
    await h.fileRow('top2.txt').click({ button: 'right' });
    await page.locator('[data-testid="files-bulk-delete"]').click();
    await page.locator('[role="dialog"] button', { hasText: 'Move to Trash' }).click();
    await sleep(900);
    check('files: a completed bulk action (Delete) leaves nothing selected', (await h.selectedIn('files')).length === 0 && !(await h.hint()).visible && (await page.evaluate(() => window.__fsTest.trashed.join(','))) === 'top2.txt');
    await sections.files.start();
    check('files: ...and the next selection starts with 0 selected', (await h.selectedIn('files')).length === 0 && (await h.hint()).text === '0 selected · Esc to cancel');
    await esc();
    // switching sections, then back
    await h.docRow('Doc A').click({ modifiers: [MOD] });
    await h.docRow('Doc D').click({ modifiers: [MOD] });
    await h.fileRow('Alpha/a1.md').click({ modifiers: [MOD] });
    await h.docRow('Doc D').click({ modifiers: [MOD] });
    check('switching sections and back: the new selection in DOCUMENTS is exactly the row clicked (the earlier two are not back)', JSON.stringify(await h.selectedIn('documents')) === JSON.stringify(['Doc D']) && (await h.selectedIn('files')).length === 0 && (await h.hint()).text === '1 selected · Esc to cancel', JSON.stringify(await h.selectedIn('documents')));
    // a reload while selecting: nothing is restored
    await page.reload({ waitUntil: 'load' });
    await page.waitForSelector('[data-testid="files-section"]', { timeout: 60000 });
    await sleep(1200);
    const afterReload = { hint: await h.hint(), boxes: (await h.checkboxes('documents')) + (await h.checkboxes('templates')) + (await h.checkboxes('files')), selected: (await h.selectedIn('documents')).length + (await h.selectedIn('templates')).length + (await h.selectedIn('files')).length };
    check('a reload restores no multi-selection in any section (no hint, no checkboxes, no selected rows)', !afterReload.hint.visible && afterReload.boxes === 0 && afterReload.selected === 0, JSON.stringify(afterReload));
    check('fresh selections: no page errors', errors.length === 0, errors.join(' | '));
    await context.close();
  }
} catch (error) {
  failed += 1;
  console.log(`FAIL: the test threw - ${error && error.stack}`);
} finally {
  await stop();
}
console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
