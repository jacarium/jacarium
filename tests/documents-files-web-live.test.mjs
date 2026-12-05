#!/usr/bin/env node
/**
 * The File System library seen from a BROWSER, in Chromium and WebKit
 * (Playwright against the Vite dev server, no backend).
 *
 * 1. On the web Files is not offered. With no desktop bridge:
 *    - the sidebar shows DOCUMENTS alone by default; the Documents menu > View lists
 *      Documents, Files and Templates as checked menu items; Files is DISABLED
 *      and says where Files exists (the desktop app, or a self-hosted server
 *      with Files turned on); the last shown section cannot be
 *      unchecked (its item is disabled, without a text);
 *    - Templates can be shown and hidden, the choice survives a reload, and
 *      the "/" commands offer and insert a template while the section is
 *      hidden;
 *    - zen's Navigation list says "Documents" and choosing it opens the very
 *      sidebar (the same sections; a section folded there is folded
 *      outside zen too);
 *    - the status bar is there with the connection indicator in it (nothing
 *      fixed over the editor's bottom edge) and no storage control;
 *    - the fs-library modules never reach for a disk (there is no bridge).
 *
 * 2. Long paths never widen or overflow anything. The Files UI is driven by
 *    an in-memory stand-in for the desktop bridge (the tests' seam,
 *    window.__JACARIUM_TEST_FS_LIBRARY - no disk is involved) whose folder
 *    is a very long path, with deeply nested folders and long names; at a
 *    desktop width and a narrow one, at the Interface text size 100% and
 *    150%:
 *    - the FILES section's menu (where the folder's actions are) keeps a
 *      menu's width (at most 18rem, never wider than the window), is inside
 *      the window, and nothing in it overflows (scrollWidth <= clientWidth);
 *      its folder line is shortened in the middle - its start and its last
 *      folder stay - and its tooltip and accessible name carry the full path;
 *    - the FILES section's path line and its header do not overflow the
 *      sidebar; the tooltip has the full path;
 *    - a deep file's tab shows its folder shortened in the middle, with the
 *      full folder as the tooltip, and the page has no horizontal scroll.
 *
 * 3. "Folder not found" (the folder is gone) with the same very long path:
 *    the notice, its path and its Locate... / Close buttons stay inside the
 *    FILES section, the path is shortened in the middle with the full path
 *    as tooltip and accessible name, and the files' tabs are kept, marked
 *    unavailable. The status bar's message that names a long file is
 *    shortened likewise (notifications are kept in the history, not shown
 *    as toasts, in this app).
 *
 * 4. The phone layout: the bottom bar says "Documents", there is no status bar
 *    (the sync indicator stays in the status corner), and the drawer shows
 *    the same sections as the desktop sidebar would.
 *
 * Synthetic names only. Port FILES_WEB_TEST_PORT (5367);
 * FILES_WEB_ENGINES=chromium,webkit.
 * Run: node tests/documents-files-web-live.test.mjs
 */
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { reapOnExit } from './helpers/reap.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const req = createRequire(path.join(REPO, 'package.json'));
const PORT = Number(process.env.FILES_WEB_TEST_PORT || 5367);
const ENGINES = (process.env.FILES_WEB_ENGINES || 'chromium,webkit').split(',').map((s) => s.trim()).filter(Boolean);
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail !== '' ? ' | ' + String(detail).slice(0, 900) : ''}`); if (!ok) failed++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
if (process.env.SKIP_BROWSER_TESTS) { console.log('SKIP: SKIP_BROWSER_TESTS is set'); process.exit(0); }
let pw;
try { pw = req('playwright-core'); } catch { console.log('SKIP: playwright-core is not installed'); process.exit(0); }
const portFree = (port) => new Promise((resolve) => { const s = createServer(); s.once('error', () => resolve(false)); s.listen(port, '127.0.0.1', () => s.close(() => resolve(true))); });
if (!(await portFree(PORT))) { console.log(`SKIP: port ${PORT} is busy (FILES_WEB_TEST_PORT)`); process.exit(0); }
const browsers = {};
for (const engine of ENGINES) {
  try { browsers[engine] = await pw[engine].launch(); } catch (e) { console.log(`SKIP (${engine}): it could not start (${String(e.message).split('\n')[0]})`); }
}
if (!Object.keys(browsers).length) { console.log('SKIP: no browser engine could start'); process.exit(0); }
const vite = reapOnExit(spawn(process.execPath, [path.join(REPO, 'node_modules', 'vite', 'bin', 'vite.js'), '--port', String(PORT), '--strictPort'], { cwd: REPO, stdio: 'ignore' }));
const URL_ = `http://localhost:${PORT}/`;
let ready = false;
for (let i = 0; i < 240 && !ready; i++) { try { ready = (await fetch(URL_)).ok; } catch { await sleep(250); } }
const stop = async () => { for (const b of Object.values(browsers)) { try { await b.close(); } catch { /* gone */ } } try { vite.kill('SIGTERM'); } catch { /* gone */ } };
if (!ready) { console.log('SKIP: the Vite dev server did not come up'); await stop(); process.exit(0); }

const LONG_ROOT = '~/Documents/Sample Organisation Shared Workspace/Engineering Department Knowledge Base/Operations and Reliability Handbook/Markdown Library For Everyone';
const LAST = 'Markdown Library For Everyone';
const DEEP_FOLDER = 'Runbooks and Playbooks For Production/Incident Response Procedures By Severity/Region Example North/Service Example Alpha';
const DEEP_FILE = `${DEEP_FOLDER}/A very long file name that describes an incident triage procedure in detail.md`;

/** The in-memory stand-in for the desktop bridge (installed before the app's scripts; no disk anywhere). */
function installBridge([root, deepFile, missing]) {
  const files = new Map([[deepFile, '# Deep\n\ntext\n'], ['README.md', '# Readme\n']]);
  const state = { root, name: root.split('/').pop(), visible: true, watch: true, missing: !!missing };
  const version = (text) => `v${text.length}:${text}`.slice(0, 64);
  const folders = () => { const out = new Set(); for (const p of files.keys()) { const parts = p.split('/'); for (let i = 1; i < parts.length; i++) out.add(parts.slice(0, i).join('/')); } return Array.from(out).sort(); };
  const stateListeners = new Set();
  const emit = () => { for (const fn of stateListeners) fn({ ...state }); };
  window.__JACARIUM_TEST_FS_LIBRARY = {
    state: async () => ({ ok: true, state: { ...state } }),
    chooseFolder: async () => ({ ok: true, cancelled: true }),
    open: async () => { state.visible = true; emit(); return { ok: true, state: { ...state } }; },
    close: async () => { state.visible = false; emit(); return { ok: true, state: { ...state } }; },
    setWatch: async (on) => { state.watch = !!on; return { ok: true, state: { ...state } }; },
    reveal: async () => ({ ok: true }),
    // (as the main process: ONE folder's direct children per call - folders first, natural order; all folders; counts)
    list: async (folder = '') => {
      if (state.missing) return { ok: false, code: 'folder-missing', message: 'The library folder was not found.' };
      const prefix = folder ? `${folder}/` : '';
      const dirs = new Set(); const direct = [];
      for (const p of [...files.keys(), ...[]]) { if (!p.startsWith(prefix)) continue; const rest = p.slice(prefix.length); const cut = rest.indexOf('/'); if (cut >= 0) dirs.add(prefix + rest.slice(0, cut)); else if (files.has(p)) direct.push(p); else dirs.add(p); }
      const natural = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
      return { ok: true, folder, folders: Array.from(dirs).sort(natural.compare).map((path) => ({ path })), files: direct.sort(natural.compare).map((path) => ({ path })), total: dirs.size + direct.length, next: null };
    },
    folders: async () => ({ ok: true, folders: folders(), truncated: false }),
    count: async (paths) => ({ ok: true, count: { files: paths.filter((p) => files.has(p)).length, folders: paths.filter((p) => !files.has(p)).length, inside: Array.from(files.keys()).filter((k) => paths.some((p) => !files.has(p) && k.startsWith(`${p}/`))).length, capped: false } }),
    read: async (p) => (files.has(p) ? { ok: true, file: { path: p, content: files.get(p), version: version(files.get(p)), mtimeMs: 1, size: files.get(p).length, bom: false, eol: 'lf' } } : { ok: false, code: 'not-found', message: 'The file does not exist any more.' }),
    version: async (p) => ({ ok: true, path: p, version: files.has(p) ? version(files.get(p)) : null }),
    write: async (p, text) => { files.set(p, text); return { ok: true, saved: true, path: p, version: version(text), mtimeMs: 2, size: text.length }; },
    createFile: async (folder, name) => { const p = `${folder ? `${folder}/` : ''}${/\.md$/.test(name) ? name : `${name}.md`}`; files.set(p, ''); return { ok: true, file: { path: p, version: version(''), mtimeMs: 2, size: 0 } }; },
    createFolder: async (parent, name) => ({ ok: true, path: `${parent ? `${parent}/` : ''}${name}` }),
    rename: async (p) => ({ ok: true, moved: { path: p, from: p, folder: false } }),
    move: async (p) => ({ ok: true, moved: { path: p, from: p, folder: false } }),
    duplicate: async (p) => { const dot = p.lastIndexOf('.'); const copy = `${p.slice(0, dot)} (Copy)${p.slice(dot)}`; files.set(copy, files.get(p)); return { ok: true, copy: { path: copy, from: p } }; },
    trash: async (p) => { files.delete(p); return { ok: true, path: p }; },
    readAll: async () => ({ ok: true, documents: Array.from(files, ([p, text]) => ({ path: p, content: text, mtimeMs: 1 })), skipped: 0, truncated: false }),
    onChanged: () => () => {},
    onStateChanged: (fn) => { stateListeners.add(fn); return () => stateListeners.delete(fn); },
  };
}

async function open(browser, viewport, { bridge = false, missing = false, phone = false, storage = {} } = {}) {
  const context = await browser.newContext({ viewport, reducedMotion: 'reduce', ...(phone ? { hasTouch: true, isMobile: true } : {}) });
  await context.addInitScript((entries) => { try { for (const [k, v] of Object.entries(entries)) { if (localStorage.getItem(k) == null) localStorage.setItem(k, v); } } catch { /* no storage */ } }, storage);
  await context.addInitScript(() => { try { localStorage.setItem('whatsNewLastSeen', '99.0.0'); localStorage.setItem('expandedDocumentCategories', JSON.stringify(['General'])); } catch { /* no storage */ } });
  if (bridge) await context.addInitScript(installBridge, [LONG_ROOT, DEEP_FILE, missing]);
  await context.route('**/api/**', (r) => r.fulfill({ status: 404, json: { error: 'no backend in this test' } }));
  await context.route('**/socket.io/**', (r) => r.abort());
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => { const m = String(e.message || e); if (!/Failed to fetch|\/api\/|Load failed|ResizeObserver/.test(m)) errors.push(m); });
  await page.goto(URL_, { waitUntil: 'load' }); await sleep(1500);
  await page.evaluate(async ([deepFile, withFile]) => {
    const { db } = await import('/src/db/database.js');
    await db.documents.clear();
    const id = await db.documents.add({ title: 'A sample note', content: '# Note\n\ntext\n', category: 'General', stableId: 'sid-note', createdAt: new Date(), updatedAt: new Date() });
    await db.documentTemplates.clear();
    await db.documentTemplates.add({ name: 'Sample template', category: 'General', content: 'Body of the sample template', createdAt: new Date(), updatedAt: new Date() });
    const tabs = [{ id, title: 'A sample note', category: 'General' }];
    if (withFile) tabs.push({ id: `fs:${deepFile}`, title: deepFile.split('/').pop(), category: 'x' });
    if (withFile) tabs.push({ id: `fs:${deepFile.replace(/\.md$/, ' that was removed from the folder by another application.md')}`, title: 'gone.md', category: 'x' });
    localStorage.setItem('documentOpenTabs', JSON.stringify(tabs));
    localStorage.setItem('currentDocumentId', JSON.stringify(withFile ? `fs:${deepFile}` : id));
  }, [DEEP_FILE, bridge]);
  await page.reload({ waitUntil: 'load' });
  await page.waitForSelector(phone || missing ? '[data-testid="mobile-bottom-nav"], [data-testid="files-missing"], .sc-editor-cm .cm-content' : '.sc-editor-cm .cm-content', { timeout: 60000 });
  await sleep(1200);
  for (let i = 0; i < 6; i++) { const b = page.getByRole('button', { name: /^Got it!$/ }); if (await b.count()) { await b.first().click().catch(() => {}); break; } await sleep(250); }
  return { context, page, errors };
}
const openView = async (page, header = 'documents-header') => {
  await page.keyboard.press('Escape').catch(() => {});
  await page.locator(`[data-testid="${header}"] button[aria-label="Menu"]`).click();
  await page.locator('[data-testid="view-menu"]').hover();
  await page.waitForSelector('[data-testid="view-menu-submenu"]', { timeout: 5000 });
  await sleep(350);
};
const viewState = (page) => page.evaluate(() => Object.fromEntries(['documents', 'files', 'templates'].map((id) => { const el = document.querySelector(`[data-testid="view-menu-${id}"]`); return [id, { role: el.getAttribute('role'), checked: el.getAttribute('aria-checked'), disabled: el.disabled, ariaDisabled: el.getAttribute('aria-disabled'), title: el.getAttribute('title'), text: el.textContent }]; })));
const openFilesMenu = async (page) => {
  await page.keyboard.press('Escape').catch(() => {});
  await page.locator('[data-testid="files-header"] button[aria-label="Menu"]').click();
  await page.waitForSelector('[data-testid="files-menu-folder-line"]', { timeout: 5000 });
  await sleep(350);
};
const setAids = async (page, patch) => { await page.evaluate(async (p) => { (await import('/src/utils/readingAids.js')).saveReadingAids(p); }, patch); await sleep(500); };

try {
  for (const [engine, browser] of Object.entries(browsers)) {
    // ---- 1. the web: Files is not offered ---------------------------------------------------------------
    {
      const { context, page, errors } = await open(browser, { width: 1280, height: 800 });
      const sidebar = await page.evaluate(() => ({
        notes: document.querySelector('[data-testid="documents-header"] h2')?.textContent,
        files: document.querySelectorAll('[data-testid="files-section"]').length,
        bridge: typeof window.electronAPI, seam: typeof window.__JACARIUM_TEST_FS_LIBRARY,
        text: document.querySelector('[data-testid="document-sidebar"]')?.textContent || '',
      }));
      check(`${engine} web: by default the sidebar is DOCUMENTS alone (no FILES, no TEMPLATES), and there is no bridge`, sidebar.notes === 'Documents' && sidebar.files === 0 && sidebar.bridge === 'undefined' && sidebar.seam === 'undefined' && !/Templates/.test(sidebar.text), JSON.stringify(sidebar));
      await openView(page);
      let view = await viewState(page);
      check(`${engine} web: View lists Documents (on; the last one: disabled, no explanatory text), Files and Templates (off)`, ['documents', 'files', 'templates'].every((id) => view[id].role === 'menuitemcheckbox') && view.documents.checked === 'true' && view.documents.disabled && !view.documents.title && !/At least one/.test(view.documents.text) && view.files.checked === 'false' && view.templates.checked === 'false' && !view.templates.disabled, JSON.stringify(view));
      check(`${engine} web: Files is disabled and says where Files exists (the desktop app, or a server with Files on)`, view.files.disabled === true && view.files.ariaDisabled === 'true' && /Files is available in the desktop app, or on a self-hosted server with Files turned on\./.test(view.files.text) && view.files.title === 'Files is available in the desktop app, or on a self-hosted server with Files turned on.', JSON.stringify(view.files));
      await page.locator('[data-testid="view-menu-files"]').click({ force: true }).catch(() => {});
      await sleep(400);
      check(`${engine} web: clicking the disabled row opens no dialog and no section`, (await page.locator('[data-testid="storage-folder-dialog"]').count()) === 0 && (await page.locator('[data-testid="files-section"]').count()) === 0);
      // the "/" commands list a template while the TEMPLATES section is hidden
      await page.keyboard.press('Escape'); await page.mouse.click(700, 400); await sleep(300);
      await page.evaluate(() => { const s = document.querySelector('.sc-editor-cm').editorSurface; s.focus(); const end = s.value.length; s.setSelectionRange(end, end); });
      await page.keyboard.type('\n/sample');
      await page.waitForSelector('[data-testid="slash-menu"]', { timeout: 5000 }).catch(() => {});
      const slash = await page.evaluate(() => document.querySelector('[data-testid="slash-menu"]')?.textContent || '');
      check(`${engine} web: with TEMPLATES hidden the "/" menu still offers the template`, /Sample template/.test(slash), slash);
      await page.keyboard.press('Enter'); await sleep(500);
      check(`${engine} web: ...and inserts it`, /Body of the sample template/.test(await page.evaluate(() => document.querySelector('.sc-editor-cm').editorSurface.value)));
      // Templates on: the section shows under Documents, and the choice survives a reload
      await openView(page);
      await page.locator('[data-testid="view-menu-templates"]').click();
      await sleep(400);
      const two = await page.evaluate(() => { const notes = document.querySelector('[data-testid="documents-header"]').getBoundingClientRect().top; const t = document.querySelector('[data-testid="document-sidebar"] [data-testid="templates-header"]'); return { notes, templates: t ? t.getBoundingClientRect().top : null, menuOpen: !!document.querySelector('[data-testid="view-menu-submenu"]'), stored: localStorage.getItem('documentSidebarTemplatesVisible') }; });
      check(`${engine} web: checking Templates shows TEMPLATES under DOCUMENTS, closes the menu and is remembered`, two.templates != null && two.notes < two.templates && !two.menuOpen && two.stored === 'true', JSON.stringify(two));
      await openView(page);
      view = await viewState(page);
      check(`${engine} web: with two sections shown either can be unchecked`, view.documents.checked === 'true' && !view.documents.disabled && view.templates.checked === 'true' && !view.templates.disabled, JSON.stringify(view));
      await page.locator('[data-testid="view-menu-documents"]').click();
      await sleep(400);
      check(`${engine} web: unchecking Documents leaves TEMPLATES alone in the sidebar`, (await page.locator('[data-testid="documents-header"]').count()) === 0 && /Templates/.test(await page.evaluate(() => document.querySelector('[data-testid="document-sidebar"]').textContent)));
      await page.locator('[data-testid="document-sidebar"] [data-testid="templates-header"] button[aria-label="Menu"]').click();
      await page.locator('[data-testid="view-menu"]').hover();
      await page.waitForSelector('[data-testid="view-menu-submenu"]', { timeout: 5000 });
      view = await viewState(page);
      check(`${engine} web: View is in the TEMPLATES menu too; Templates is now the last one (disabled)`, view.templates.disabled && view.documents.checked === 'false' && !view.documents.disabled, JSON.stringify(view));
      await page.locator('[data-testid="view-menu-documents"]').click();
      await sleep(400);
      await page.reload({ waitUntil: 'load' });
      await page.waitForSelector('.sc-editor-cm .cm-content', { timeout: 60000 });
      await sleep(800);
      check(`${engine} web: after a reload the same sections are shown (Documents and Templates)`, (await page.locator('[data-testid="documents-header"]').count()) === 1 && /Templates/.test(await page.evaluate(() => document.querySelector('[data-testid="document-sidebar"]').textContent)));
      // zen: the Navigation list says Documents and opens this very sidebar
      await page.evaluate(async () => { (await import('/src/utils/readingAids.js')).zenMode.set(true); });
      await sleep(600);
      await page.locator('[data-testid="zen-panels-button"]').click();
      await page.waitForSelector('[data-testid="zen-page-documents"]', { timeout: 5000 });
      const zenEntry = (await page.locator('[data-testid="zen-page-documents"]').textContent()).trim();
      check(`${engine} web: zen's Navigation lists the page as Documents`, /^Documents/.test(zenEntry), zenEntry);
      await page.locator('[data-testid="zen-page-documents"]').click();
      await page.waitForSelector('[data-testid="zen-sidebar-overlay"] [data-testid="documents-header"]', { timeout: 5000 }).catch(() => {});
      const zenSide = await page.evaluate(() => { const o = document.querySelector('[data-testid="zen-sidebar-overlay"]'); return o ? { notes: !!o.querySelector('[data-testid="documents-header"]'), templates: /Templates/.test(o.textContent), files: !!o.querySelector('[data-testid="files-section"]'), label: o.getAttribute('aria-label') } : null; });
      check(`${engine} web: choosing it opens the sidebar overlay with the same sections (Documents and Templates)`, !!zenSide && zenSide.notes && zenSide.templates && !zenSide.files, JSON.stringify(zenSide));
      await page.locator('[data-testid="zen-sidebar-overlay"] [data-testid="documents-header-collapse"]').click();
      await sleep(300);
      await page.keyboard.press('Escape'); await sleep(200);
      await page.evaluate(async () => { (await import('/src/utils/readingAids.js')).zenMode.set(false); });
      await sleep(600);
      check(`${engine} web: a section folded in zen is folded outside zen (one shared state)`, (await page.locator('[data-testid="documents-header-collapse"]').getAttribute('aria-expanded')) === 'false' && (await page.locator('[data-document-list="true"]').count()) === 0);
      await page.locator('[data-testid="documents-header-collapse"]').click(); await sleep(200);
      await page.keyboard.press('Escape'); await page.mouse.click(700, 400); await sleep(300);
      const bar = await page.evaluate(() => {
        const el = document.querySelector('[data-testid="app-status-bar"]');
        const corner = document.querySelector('[data-testid="status-corner"]');
        const indicator = document.querySelector('[data-testid="connection-indicator"]');
        return el ? { role: el.getAttribute('role'), label: el.getAttribute('aria-label'), indicatorInBar: !!indicator && el.contains(indicator), fixed: corner ? getComputedStyle(corner).position : null, corners: document.querySelectorAll('[data-testid="status-corner"]').length, state: indicator?.dataset.state, text: el.textContent, buttons: el.querySelectorAll('button').length, overflow: el.scrollWidth - el.clientWidth } : null;
      });
      check(`${engine} web: the status bar holds the connection indicator (nothing fixed) and no storage control`, !!bar && bar.role === 'region' && bar.label === 'Status bar' && bar.indicatorInBar && bar.corners === 0 && bar.state !== 'not-synced' && !/Documents|Files/.test(bar.text) && bar.overflow <= 0, JSON.stringify(bar));
      check(`${engine} web: no page errors`, errors.length === 0, errors.join(' | '));
      await context.close();
    }

    // ---- 2. long paths, with the in-memory bridge ----------------------------------------------------------
    for (const viewport of [{ width: 1280, height: 800 }, { width: 900, height: 700 }]) {
      const { context, page, errors } = await open(browser, viewport, { bridge: true });
      for (const scale of [100, 150]) {
        const tag = `${engine} ${viewport.width}px ${scale}%`;
        await setAids(page, { interfaceScale: scale });
        await page.waitForSelector('[data-testid="files-section"]', { timeout: 15000 });
        const section = await page.evaluate(() => {
          const sec = document.querySelector('[data-testid="files-section"]');
          const sidebar = document.querySelector('[data-testid="document-sidebar"]');
          const header = document.querySelector('[data-testid="files-header"]');
          const tree = document.querySelector('[data-testid="files-tree"]');
          const h = header.getBoundingClientRect(); const s = sidebar.getBoundingClientRect();
          return { secOverflow: sec.scrollWidth - sec.clientWidth, headerOverflow: header.scrollWidth - header.clientWidth, insideSidebar: h.left >= s.left - 0.5 && h.right <= s.right + 0.5, pathLines: document.querySelectorAll('[data-testid="files-root-path"]').length, gap: Math.round((tree.getBoundingClientRect().top - h.bottom) * 10) / 10, sectionText: sec.textContent, pageScroll: document.documentElement.scrollWidth - window.innerWidth };
        });
        check(`${tag}: the FILES header does not overflow the sidebar`, section.secOverflow <= 0 && section.headerOverflow <= 0 && section.insideSidebar, JSON.stringify(section));
        check(`${tag}: there is no path line under the FILES header - the tree starts right under it, and the long path is not in the section`, section.pathLines === 0 && Math.abs(section.gap) <= 0.5 && !section.sectionText.includes('~/') && !section.sectionText.includes(LAST), JSON.stringify(section));
        if (scale === 100) {
          const noCap = await page.evaluate(() => ({ more: document.querySelectorAll('[data-testid="files-more-unlisted"], [data-testid="files-more"]').length, text: document.querySelector('[data-testid="files-section"]').textContent }));
          check(`${tag}: the tree has no "…N more" row and no sentence about a limit: every file of an open folder is listed`, noCap.more === 0 && !/more$|Showing the first|files are not listed/.test(noCap.text), JSON.stringify(noCap));
        }
        await openFilesMenu(page);
        const menu = await page.evaluate(() => {
          const sub = document.querySelector('[data-testid="files-menu-folder-line"]').closest('[role="menu"]');
          const folder = document.querySelector('[data-testid="files-menu-folder"]');
          const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
          const r = sub.getBoundingClientRect();
          const overflowing = Array.from(sub.querySelectorAll('*')).filter((el) => el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflowX === 'visible' && el.clientWidth > 0).map((el) => `${el.tagName}.${el.className}`.slice(0, 60));
          const outsideEls = Array.from(sub.querySelectorAll('*')).filter((el) => { if (el.closest('.sc-submenu')) return false; const b = el.getBoundingClientRect(); return b.width > 0 && (b.right > r.right + 0.5 || b.left < r.left - 0.5); }).map((el) => `${el.tagName}.${String(el.className.baseVal ?? el.className).slice(0, 50)}`);
          const outside = outsideEls.length;
          return { width: r.width, cap: 18 * rem, vw: window.innerWidth, vh: window.innerHeight, left: r.left, right: r.right, top: r.top, bottom: r.bottom, scroll: sub.scrollWidth - sub.clientWidth, overflowing, outside, outsideEls, title: folder.getAttribute('title'), aria: folder.getAttribute('aria-label'), shown: folder.textContent };
        });
        check(`${tag}: the FILES menu keeps a menu's width (<= 18rem and the window) and is inside the window`, menu.width <= menu.cap + 1 && menu.width <= menu.vw - 12 && menu.left >= 0 && menu.right <= menu.vw + 0.5 && menu.top >= 0 && menu.bottom <= menu.vh + 0.5, JSON.stringify(menu));
        check(`${tag}: nothing in the menu overflows it (scrollWidth <= clientWidth, no child outside)`, menu.scroll <= 0 && menu.overflowing.length === 0 && menu.outside === 0, JSON.stringify(menu));
        check(`${tag}: its folder line is shortened in the middle with the full path as tooltip and accessible name`, menu.title === LONG_ROOT && menu.aria.includes(LONG_ROOT) && menu.shown.includes('…') && /~\//.test(menu.shown), JSON.stringify(menu));
        const menuText = await page.evaluate(() => document.querySelector('[data-testid="files-menu-folder-line"]').closest('[role="menu"]').textContent);
        check(`${tag}: the menu holds the folder's actions and the folder line, no separate-libraries sentence`, /Change folder/.test(menuText) && /Show in Files|Reveal in Finder|Show in Explorer/.test(menuText) && /Close folder/.test(menuText) && /Folder: /.test(menuText) && !/separate libraries|Nothing is copied/.test(menuText), menuText);
        await page.keyboard.press('Escape'); await page.mouse.click(viewport.width - 200, 300); await sleep(300);
        const tab = await page.evaluate(() => {
          const sub = document.querySelector('[data-tab-library="fs"]');
          if (!sub) return null;
          const tabEl = sub.closest('[draggable="true"]') || sub.parentElement.parentElement;
          return { shown: sub.textContent, title: sub.getAttribute('title'), aria: sub.getAttribute('aria-label'), tabWidth: tabEl.getBoundingClientRect().width, vw: window.innerWidth, pageScroll: document.documentElement.scrollWidth - window.innerWidth };
        });
        check(`${tag}: a deep file's tab shows its folder shortened in the middle; the full folder is the tooltip`, !!tab && tab.shown.includes('…') && tab.shown.length <= 30 && tab.title === `${DEEP_FOLDER}/` && tab.aria.includes(DEEP_FOLDER), JSON.stringify(tab));
        check(`${tag}: the page has no horizontal scroll`, !!tab && tab.pageScroll <= 1 && section.pageScroll <= 1, JSON.stringify(tab));
      }
      // a message that names a long file: the tab of a file that is not in the folder any more
      {
        await setAids(page, { interfaceScale: 150 });
        await page.locator('[data-testid="documents-pane-left"]').getByText('gone.md').first().click();
        const said = await (async () => { for (let i = 0; i < 40; i++) { const t = await page.evaluate(() => { const m = document.querySelector('[data-testid="status-bar-message"]'); const bar = document.querySelector('[data-testid="app-status-bar"]'); const r = bar.getBoundingClientRect(); return m && /is not in the folder any more/.test(m.textContent) ? { text: m.textContent, overflow: bar.scrollWidth - bar.clientWidth, right: r.right, vw: window.innerWidth, pageScroll: document.documentElement.scrollWidth - window.innerWidth } : null; }); if (t) return t; await sleep(150); } return null; })();
        check(`${engine} ${viewport.width}px 150%: the status bar says the file is not available, its long name shortened in the middle, the bar not overflowing`, !!said && said.text.includes('…') && !said.text.includes('removed from the folder by another application.md') && said.overflow <= 1 && said.right <= said.vw + 0.5 && said.pageScroll <= 1, JSON.stringify(said));
        const kept = await page.evaluate(() => { const t = document.querySelector('[data-testid="documents-pane-left"] [data-tab-unavailable="true"]'); return t ? t.textContent : null; });
        check(`${engine} ${viewport.width}px: ...and that tab is kept, marked unavailable`, !!kept && /gone\.md/.test(kept), String(kept));
        await setAids(page, { interfaceScale: 100 });
      }
      check(`${engine} ${viewport.width}px: no page errors`, errors.length === 0, errors.join(' | '));
      await context.close();
    }
  }
  for (const [engine, browser] of Object.entries(browsers)) {
    // ---- 3. "Folder not found" with a very long path ----------------------------------------------------------
    for (const viewport of [{ width: 1280, height: 800 }, { width: 900, height: 700 }]) {
      const { context, page, errors } = await open(browser, viewport, { bridge: true, missing: true });
      for (const scale of [100, 150]) {
        const tag = `${engine} ${viewport.width}px ${scale}%`;
        await setAids(page, { interfaceScale: scale });
        await page.waitForSelector('[data-testid="files-missing"]', { timeout: 15000 });
        const notice = await page.evaluate(() => {
          const sec = document.querySelector('[data-testid="files-section"]');
          const box = document.querySelector('[data-testid="files-missing"]');
          const p = document.querySelector('[data-testid="files-missing-path"]');
          const s = sec.getBoundingClientRect();
          const inside = (el) => { const r = el.getBoundingClientRect(); return r.left >= s.left - 0.5 && r.right <= s.right + 0.5; };
          const buttons = [document.querySelector('[data-testid="files-locate"]'), document.querySelector('[data-testid="files-close"]')];
          return { secOverflow: sec.scrollWidth - sec.clientWidth, boxOverflow: box.scrollWidth - box.clientWidth, pathOverflow: p.scrollWidth - p.clientWidth, pathInside: inside(p), buttonsInside: buttons.every((b) => b && inside(b)), title: p.getAttribute('title'), aria: p.getAttribute('aria-label'), shown: p.textContent, text: box.textContent, headerLines: document.querySelectorAll('[data-testid="files-root-path"]').length, pageScroll: document.documentElement.scrollWidth - window.innerWidth };
        });
        check(`${tag}: "Folder not found" does not overflow the FILES section; Locate... and Close are inside it`, notice.secOverflow <= 0 && notice.boxOverflow <= 0 && notice.pathInside && notice.buttonsInside && notice.pageScroll <= 1 && /Folder not found/.test(notice.text), JSON.stringify(notice));
        check(`${tag}: the notice's path is shortened in the middle; tooltip and accessible name have the full path`, notice.title === LONG_ROOT && notice.aria.includes(LONG_ROOT) && notice.shown.includes('…') && notice.shown.startsWith('~/') && !notice.text.includes(LONG_ROOT) && notice.headerLines === 0, JSON.stringify(notice));
      }
      const tabs = await page.evaluate(() => Array.from(document.querySelectorAll('[data-tab-unavailable="true"]')).map((t) => t.textContent));
      check(`${engine} ${viewport.width}px: with the folder not found its files' tabs are kept, marked unavailable`, tabs.length >= 1, JSON.stringify(tabs));
      check(`${engine} ${viewport.width}px (folder not found): no page errors`, errors.length === 0, errors.join(' | '));
      await context.close();
    }

    // ---- 4. the phone layout follows the same visibility ---------------------------------------------------------
    {
      const { context, page, errors } = await open(browser, { width: 390, height: 844 }, { phone: true });
      const phone = await page.evaluate(() => ({ mobile: document.documentElement.dataset.mobile, nav: Array.from(document.querySelectorAll('[data-testid="mobile-bottom-nav"] button')).map((b) => b.textContent.trim()), bar: document.querySelectorAll('[data-testid="app-status-bar"]').length, corner: (() => { const c = document.querySelector('[data-testid="status-corner"]'); return c ? getComputedStyle(c).position : null; })(), indicator: document.querySelectorAll('[data-testid="connection-indicator"]').length }));
      check(`${engine} phone: the bottom bar says Documents; no status bar - the sync indicator is in the status corner as before`, phone.mobile === 'true' && phone.nav[0] === 'Documents' && phone.bar === 0 && phone.corner === 'fixed' && phone.indicator === 1, JSON.stringify(phone));
      await page.locator('[data-testid="mobile-open-sidebar"]').click();
      await page.waitForSelector('[data-testid="mobile-drawer"] [data-testid="documents-header"]', { timeout: 8000 });
      const drawer = await page.evaluate(() => { const d = document.querySelector('[data-testid="mobile-drawer"]'); return { notes: !!d.querySelector('[data-testid="documents-header"]'), templates: /Templates/.test(d.textContent), files: !!d.querySelector('[data-testid="files-section"]') }; });
      check(`${engine} phone: the drawer shows DOCUMENTS alone by default`, drawer.notes && !drawer.templates && !drawer.files, JSON.stringify(drawer));
      check(`${engine} phone: no page errors`, errors.length === 0, errors.join(' | '));
      await context.close();
      const second = await open(browser, { width: 390, height: 844 }, { phone: true, storage: { documentSidebarTemplatesVisible: 'true' } });
      await second.page.locator('[data-testid="mobile-open-sidebar"]').click();
      await second.page.waitForSelector('[data-testid="mobile-drawer"] [data-testid="documents-header"]', { timeout: 8000 });
      const both = await second.page.evaluate(() => { const d = document.querySelector('[data-testid="mobile-drawer"]'); const n = d.querySelector('[data-testid="documents-header"]').getBoundingClientRect().top; const t = d.querySelector('[data-testid="templates-header"]'); return { notes: n, templates: t ? t.getBoundingClientRect().top : null }; });
      check(`${engine} phone: with Templates turned on the drawer shows DOCUMENTS over TEMPLATES (the same visibility)`, both.templates != null && both.notes < both.templates, JSON.stringify(both));
      await second.context.close();
    }
  }
} catch (error) {
  failed += 1;
  console.log(`FAIL: the test threw - ${error && error.stack}`);
} finally {
  await stop();
}
console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
