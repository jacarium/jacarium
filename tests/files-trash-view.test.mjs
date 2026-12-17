#!/usr/bin/env node
/**
 * Files: the Trash view (FilesTrashDialog.jsx), its row in the Files menu and the totals (src/utils/filesTrash.js) -
 * where Files has a trash of its own: a self-hosted server. What the runner does with the trash on disk, and the
 * path-traversal attempts: tests/runner_fslib.test.py and tests/server_files.test.py; in a real browser against
 * the real runner: tests/server-files-live.test.mjs.
 *
 *   the wording, without a browser: "Trash · 12 items, 340 MB", "Trash (empty)", "Trash" while it is not known;
 *   static: the server bridge has the five trash calls and the desktop preload has none (the desktop app uses
 *     the system trash: no second trash, no menu row); the dialog is built from the shared parts;
 *   jsdom, the REAL Files section over a stand-in library with an in-memory trash (no disk, no server, no
 *     network; synthetic names):
 *     - without a trash of its own (the desktop's bridge) the menu has no Trash row, and Delete names the
 *       system trash;
 *     - the menu's row says how much is in the Trash, asked cheaply (the totals call - never the listing) when
 *       the section appears and when the menu opens;
 *     - Delete's confirmation points at Trash in the menu, not at a terminal, and the totals follow the Delete;
 *     - the view: each item with its name, where it was (or "unknown"), when, its size; the totals in the header;
 *     - Restore puts an item back and the tree is read again; when something is there now it asks - Keep Both
 *       restores under a new name, Cancel restores nothing;
 *     - Delete permanently asks first (one item: its name and size); Cancel deletes nothing;
 *     - several rows: "Select multiple", a click ticks, Cmd / Ctrl-click starts selecting, Shift-click takes
 *       the range, Cmd / Ctrl+A all, the footer says "N selected", Esc ends the selection before it closes the
 *       dialog; Restore and Delete permanently act on the selection (the confirmation says how many, how much);
 *     - Empty Trash asks with the count and the size, then the view says the Trash is empty and the menu too.
 *
 * Nothing here waits a fixed time for the page: a click waits for its target to be there and enabled, then for
 * the page to settle (every call to the stand-in library answered, and the page the same twice running), and
 * what a step expects is waited for by name (until). A target that never comes is a FAIL that says which one.
 * The stand-in's callbacks (refresh, onDeleteDocument) render WITHOUT an act() of their own: they are called by
 * the app inside the act() of the click that caused them, and a second act() opened there overlaps the first -
 * React's count of open scopes is then left at 1 or at 0 by whichever of the two ends last, and at 1 no later
 * act() flushes anything (the page stops following its state).
 *
 * Run: node tests/files-trash-view.test.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire, isBuiltin } from 'node:module';

const here = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(here, '..');
const req = createRequire(path.join(REPO, 'package.json'));
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail !== '' ? ' | ' + String(detail).slice(0, 500) : ''}`); if (!ok) failed++; };
const read = (rel) => fs.readFileSync(path.join(REPO, rel), 'utf8');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));


// ---------------------------------------------------------------------------
// static
// ---------------------------------------------------------------------------
const TRASH_CALLS = ['trashTotals', 'trashList', 'trashRestore', 'trashDelete', 'trashEmpty'];
const serverBridge = read('src/transport/serverBridge.js');
check('the server bridge has the five trash calls, each on its own channel', TRASH_CALLS.every((m) => new RegExp(`${m}: \\([^)]*\\) => call\\('fs\\.${m}'`).test(serverBridge)));
check('the backend passes them to the runner (ids, never paths) and the runner has the operations', ['fs.trashTotals', 'fs.trashList', 'fs.trashRestore', 'fs.trashDelete', 'fs.trashEmpty'].every((c) => read('backend/server_files.py').includes(`if channel == '${c}':`))
  && ['op_fs_trash_totals', 'op_fs_trash_list', 'op_fs_trash_restore', 'op_fs_trash_delete', 'op_fs_trash_empty'].every((op) => read('backend/runner/agent.py').includes(`def ${op}(`)));
check('the desktop app has no second trash: its preload and its library have none of these calls (Delete is the system trash)', !/trashList|trashRestore|trashEmpty|trashDelete|trashTotals/.test(read('electron/preload.cjs') + read('electron/fs-library-ipc.cjs') + read('electron/fs-library.cjs')));
const dialogSource = read('src/components/features/documents/storage/FilesTrashDialog.jsx');
check('the view is built from the shared parts: FormModal, ItemList, the multi-select hook, the selected-row look, ConfirmationModal, Button, Note, EmptyState',
  /import FormModal from/.test(dialogSource) && /import ItemList from/.test(dialogSource) && /useMultiSelect, useSelectionState/.test(dialogSource) && /SELECTED_ROW/.test(dialogSource) && /import \{ Button, ConfirmationModal, EmptyState, Note \} from '..\/..\/..\/ui'/.test(dialogSource));
check('the Files section no longer sends anyone to a terminal where there is a Trash', /you can restore \$\{what\} from Trash, in this section's menu/.test(read('src/components/features/documents/storage/FilesSidebar.jsx')));

for (const dep of ['esbuild', 'jsdom']) { try { req.resolve(dep); } catch { console.log(`SKIP: ${dep} is not installed`); process.exit(failed ? 1 : 0); } }
const WORK = fs.mkdtempSync(path.join(os.tmpdir(), 'files-trash-'));
process.on('exit', () => { try { fs.rmSync(WORK, { recursive: true, force: true }); } catch { /* best effort */ } });
const { build } = await import(req.resolve('esbuild'));
const ENTRY = path.join(WORK, 'entry.mjs');
fs.writeFileSync(ENTRY, `
  export { default as FilesSidebar } from '@worktree/src/components/features/documents/storage/FilesSidebar.jsx';
  export * as filesTrash from '@worktree/src/utils/filesTrash.js';
  export * as fsLibrary from '@worktree/src/storage/fsLibrary.js';
  export * as React from 'react';
  export { createRoot } from 'react-dom/client';
  export { act } from 'react';
`);
const BUNDLE = path.join(WORK, 'bundle.cjs');
await build({
  entryPoints: [ENTRY], bundle: true, outfile: BUNDLE, format: 'cjs', platform: 'node', jsx: 'automatic',
  loader: { '.js': 'jsx', '.jsx': 'jsx', '.mjs': 'jsx', '.css': 'empty', '.svg': 'dataurl', '.png': 'dataurl' },
  define: { 'process.env.NODE_ENV': '"development"', 'import.meta.env': '{}' },
  resolveExtensions: ['.jsx', '.js', '.mjs', '.json'], nodePaths: [path.join(REPO, 'node_modules')],
  plugins: [{ name: 'alias', setup(b) {
    b.onResolve({ filter: /^@worktree\// }, (a) => ({ path: path.join(REPO, a.path.replace(/^@worktree\//, '')) }));
    b.onResolve({ filter: /^[a-zA-Z][^:]*$|^@[a-zA-Z]/ }, (a) => { if (isBuiltin(a.path)) return { path: a.path, external: true }; try { return { path: req.resolve(a.path) }; } catch { return null; } });
  } }], logLevel: 'error',
});
const { JSDOM } = await import(req.resolve('jsdom'));
const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'http://localhost/', pretendToBeVisual: true });
for (const k of ['window', 'document', 'navigator', 'HTMLElement', 'HTMLInputElement', 'Element', 'Node', 'Event', 'MouseEvent', 'KeyboardEvent', 'CustomEvent', 'MutationObserver', 'localStorage', 'getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame']) Object.defineProperty(globalThis, k, { value: dom.window[k], configurable: true, writable: true });
for (const k of ['ResizeObserver', 'IntersectionObserver']) { const stub = class { observe() {} unobserve() {} disconnect() {} }; globalThis[k] = stub; dom.window[k] = stub; }
dom.window.matchMedia = dom.window.matchMedia || (() => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
globalThis.matchMedia = dom.window.matchMedia;
dom.window.HTMLElement.prototype.scrollIntoView = dom.window.HTMLElement.prototype.scrollIntoView || (() => {});
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
// (nothing leaves the process: any request is an error the test would show)
const noFetch = async (url) => { throw new TypeError(`no network in this test: ${url}`); };
Object.defineProperty(globalThis, 'fetch', { value: noFetch, configurable: true, writable: true }); dom.window.fetch = noFetch;
const origErr = console.error; console.error = (...a) => { if (/Warning:|act\(|no network in this test/.test(String(a[0] ?? ''))) return; origErr(...a); };

const { FilesSidebar, filesTrash, fsLibrary, React, createRoot, act } = createRequire(import.meta.url)(BUNDLE);

const { document } = dom.window;
const $ = (s) => document.querySelector(s);
const $$ = (s) => Array.from(document.querySelectorAll(s));

// --- waiting: on what the page shows, never on a fixed time ------------------------------------------------------
// (how long something may take to come before it is a FAIL; once a check has failed the rest is not waited for as long)
const patience = () => (failed ? 1000 : 10000);
/** One turn of the page: what the app scheduled meanwhile is rendered when the act() ends. */
const tick = async () => { await act(async () => { await sleep(5); }); };
/** Wait for `cond` to be truthy: its value, or null when it never was. */
async function until(cond) {
  const deadline = Date.now() + patience();
  for (;;) {
    let value = null;
    try { value = cond(); } catch { value = null; }
    if (value) return value;
    if (Date.now() >= deadline) return null;
    await tick();
  }
}
/** The page is settled: every call to the stand-in library is answered, and two turns running changed nothing. */
async function settled() {
  const deadline = Date.now() + patience();
  let last = null; let same = 0;
  while (Date.now() < deadline) {
    await tick();
    const now = `${world.calls.length}|${document.body.innerHTML}`;
    same = world.pending === 0 && now === last ? same + 1 : 0;
    last = now;
    if (same >= 2) return true;
  }
  check('the page settles', false, `calls not answered: ${world.pending}`);
  return false;
}
/** The element to act on - a selector, a function that finds it, or the element - once it is there and enabled; a FAIL that names it when it never is. */
async function reach(target, what) {
  const find = typeof target === 'string' ? () => $(target) : typeof target === 'function' ? target : () => target;
  const el = await until(() => { const e = find(); return e && e.disabled !== true ? e : null; });
  if (!el) { let now = null; try { now = find(); } catch { /* not there */ } check(`there to act on: ${what || (typeof target === 'string' ? target : 'an element of the page')}`, false, now ? 'it is there, but disabled' : 'not in the page'); }
  return el;
}
/** Dispatch an event on a target (see reach), and wait for the page to settle. False when the target never came. */
async function fire(target, type, Ctor = 'MouseEvent', init = {}, what = '') {
  const el = await reach(target, what);
  if (!el) return false;
  // (the macrotask keeps the scope open over everything the handler started that only waits on promises)
  await act(async () => { el.dispatchEvent(new dom.window[Ctor](type, { bubbles: true, cancelable: true, ...init })); await sleep(0); });
  await settled();
  return true;
}
const click = (target, what) => fire(target, 'click', 'MouseEvent', {}, what);

// --- the wording ----------------------------------------------------------------------------------------------
{
  const T = filesTrash;
  const MB = 1024 * 1024;
  check('the menu row: "Trash" while it is not known, "Trash (empty)", "Trash · 12 items, 340.0 MB", one item', T.trashMenuLabel(T.getFilesTrashTotals()) === 'Trash' && T.trashMenuLabel(null) === 'Trash'
    && T.trashMenuLabel({ known: true, count: 0, size: 0 }) === 'Trash (empty)' && T.trashMenuLabel({ known: true, count: 12, size: 340 * MB }) === 'Trash · 12 items, 340.0 MB'
    && T.trashMenuLabel({ known: true, count: 1, size: 2048 }) === 'Trash · 1 item, 2 KB', T.trashMenuLabel({ known: true, count: 12, size: 340 * MB }));
  check('the view\'s header: "12 items · 340.0 MB", "Empty", nothing while it is not known; a size that was capped is "at least"', T.trashSummary({ known: true, count: 12, size: 340 * MB }) === '12 items · 340.0 MB'
    && T.trashSummary({ known: true, count: 0, size: 0 }) === 'Empty' && T.trashSummary({ known: false }) === '' && T.trashSummary({ known: true, count: 2, size: 5 * MB, capped: true }) === '2 items · at least 5.0 MB');
  check('an answer that is not numbers is zero, never NaN', JSON.stringify(T.normalizeTrashTotals({ count: 'many', size: -3 })) === '{"known":true,"count":0,"size":0,"capped":false}' && T.normalizeTrashTotals(null).count === 0);
}

// --- the stand-in library: a folder and its trash, in memory ----------------------------------------------------
const DAY = 24 * 3600 * 1000;
const T0 = Date.UTC(2026, 10, 20, 9, 30);
const world = { files: [], trash: [], calls: [], refreshed: 0, pending: 0 };
const seed = () => {
  world.files = ['notes.md', 'docs/plan.md'];
  world.trash = [
    { id: '20261120-093000-0a0b0c0d', name: 'plan.md', path: 'docs/plan.md', deletedAt: T0, folder: false, size: 2048, files: 1, capped: false },
    { id: '20261119-093000-1a1b1c1d', name: 'archive', path: 'old/archive', deletedAt: T0 - DAY, folder: true, size: 5 * 1024 * 1024, files: 42, capped: false },
    { id: '20261118-093000-2a2b2c2d', name: 'draft.md', path: 'draft.md', deletedAt: T0 - 2 * DAY, folder: false, size: 300, files: 1, capped: false },
    { id: 'stray.txt', name: 'stray.txt', path: null, deletedAt: T0 - 3 * DAY, folder: false, size: 10, files: 1, capped: false },
  ];
  world.calls = []; world.refreshed = 0; world.pending = 0;
};
const totalsOf = () => ({ count: world.trash.length, size: world.trash.reduce((n, i) => n + i.size, 0), capped: false });
const ok = (extra) => ({ ok: true, ...extra });
const note = (name, ...args) => { world.calls.push([name, ...args]); };
const base = {
  state: async () => ok({ state: { root: 'synthetic-folder', name: 'synthetic-folder', visible: true, watch: false, missing: false, remote: true } }),
  list: async () => ok({ folder: '', folders: [], files: [], total: 0, next: null }),
  read: async () => ({ ok: false }), write: async () => ({ ok: false }), onChanged: () => () => {}, onStateChanged: () => () => {},
};
const trashBridge = {
  ...base,
  trashTotals: async () => { note('trashTotals'); return ok(totalsOf()); },
  trashList: async () => { note('trashList'); return ok({ items: world.trash.map((i) => ({ ...i })), ...totalsOf() }); },
  trashRestore: async (id, options = {}) => {
    note('trashRestore', id, options);
    const item = world.trash.find((i) => i.id === id);
    if (!item) return { ok: false, code: 'not-found', message: 'That item is not in the trash any more.' };
    let target = item.path || item.name;
    if (world.files.includes(target)) {
      if (!options.keepBoth) return { ok: false, code: 'exists', message: `"${item.name}" already exists there.` };
      target = target.replace(/(\.[^./]+)?$/, ' 2$1');
    }
    world.files.push(target); world.trash = world.trash.filter((i) => i.id !== id);
    return ok({ restored: { id, path: target, folder: item.folder, renamed: target !== (item.path || item.name) } });
  },
  trashDelete: async (ids) => { note('trashDelete', ids); const gone = world.trash.filter((i) => ids.includes(i.id)); world.trash = world.trash.filter((i) => !ids.includes(i.id)); return ok({ deleted: gone.length, size: gone.reduce((n, i) => n + i.size, 0), failed: [] }); },
  trashEmpty: async () => { note('trashEmpty'); const gone = world.trash; world.trash = []; return ok({ deleted: gone.length, size: gone.reduce((n, i) => n + i.size, 0) }); },
};
/** The bridge, counting the calls that are not answered yet (settled() waits for them). */
const counted = (bridge) => Object.fromEntries(Object.entries(bridge).map(([name, fn]) => [name, /^on[A-Z]/.test(name) ? fn : async (...args) => { world.pending += 1; try { return await fn(...args); } finally { world.pending -= 1; } }]));
const file = (p) => ({ id: `fs:${p}`, library: 'fs', path: p, title: p.slice(p.lastIndexOf('/') + 1), category: p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '', updatedAt: 1, size: 1 });
let root = null;
let remote = true;
const element = () => React.createElement(FilesSidebar, {
  storage: { available: true, fs: { root: 'synthetic-folder', visible: true, missing: false, remote }, listFolders: async () => [], countPaths: async () => null, toggleFiles: () => {}, chooseFolder: () => {}, reveal: async () => {}, refresh: () => { world.refreshed += 1; rerender(); } },
  documents: world.files.map(file),
  folders: Array.from(new Set(world.files.filter((p) => p.includes('/')).map((p) => p.slice(0, p.lastIndexOf('/'))))),
  onSelectDocument: () => {},
  onDeleteDocument: async (id) => { const p = id.slice(3); world.files = world.files.filter((f) => f !== p); world.trash.unshift({ id: `20261121-093000-${String(world.trash.length).padStart(8, 'f')}`, name: p.split('/').pop(), path: p, deletedAt: T0 + DAY, folder: false, size: 1000, files: 1, capped: false }); rerender(); },
});
/** The test renders (never from inside the app: see rerender). */
async function render() { await act(async () => { root.render(element()); }); await settled(); }
/** The app's own callbacks render: no act() here - the caller is inside the act() of the click that led to it. */
function rerender() { root.render(element()); }
async function start(bridge, { isRemote = true } = {}) {
  if (root) await act(async () => { root.unmount(); });
  seed();
  remote = isRemote;
  dom.window.__JACARIUM_TEST_FS_LIBRARY = counted(bridge);
  filesTrash.resetFilesTrashForTests();
  dom.window.localStorage.setItem('expandedFileFolders', '["docs"]');
  root = createRoot(document.getElementById('root'));
  await render();
}
const trashDialog = () => $('[data-testid="files-trash-dialog"]');
const openMenu = async () => { await click('[data-testid="files-header"] button[aria-label="Menu"]', 'the Files menu button'); await until(() => $('[role="menu"]')); return $('[data-testid="files-open-trash"]'); };
const closeMenu = async () => { const backdrop = $$('div.fixed.inset-0').pop(); if (backdrop && $('[role="menu"]')) { await click(backdrop, 'the menu\'s backdrop'); await until(() => !$('[role="menu"]')); } };
/** Open the Trash view, and wait until it has read the trash. */
const openTrash = async () => { await click(await openMenu(), 'Trash in the Files menu'); await until(() => trashDialog() && text('[data-testid="files-trash-totals"]') !== 'Reading…'); };
const trashRows = () => $$('[data-testid="files-trash-item"]');
const rowOf = (name) => trashRows().find((r) => r.getAttribute('data-trash-name') === name);
const names = () => trashRows().map((r) => r.getAttribute('data-trash-name')).join();
const text = (sel, within = document) => (within?.querySelector(sel)?.textContent || '').trim();
const dialogText = () => trashDialog()?.textContent || '';
const rowButton = (name, which) => () => rowOf(name)?.querySelector(`[data-testid="files-trash-item-${which}"]`);
const ticked = () => $$('[data-testid="files-trash-list"] [data-multi-selected="true"]').map((r) => r.querySelector('[data-trash-name]')?.getAttribute('data-trash-name')).join();
const confirmation = () => $('[data-testid="confirmation-modal"]');
const calls = (name) => world.calls.filter((c) => c[0] === name);
const deleteFromTree = async (p) => {
  await fire(`[data-testid="files-file"][data-file-path="${p}"]`, 'contextmenu', 'MouseEvent', {}, `${p} in the tree`);
  await click('[data-testid="files-delete"]', 'Delete in the file\'s menu');
  const asked = await until(() => $$('[role="dialog"]').pop());
  return { asked: asked?.textContent || '', confirm: () => Array.from($$('[role="dialog"]').pop()?.querySelectorAll('button') || []).find((b) => /Move to Trash/.test(b.textContent)) };
};

// --- no trash of its own: the desktop's bridge ------------------------------------------------------------------
await start(base, { isRemote: false });
check('the desktop\'s library has no trash of its own', fsLibrary.hasFsTrash() === false);
check('...so the Files menu has no Trash row', (await openMenu()) === null && !!$('[role="menu"]') && !/Trash/.test($('[role="menu"]').textContent), $('[role="menu"]')?.textContent);
await closeMenu();
let deletion = await deleteFromTree('notes.md');
check('...and Delete names the system trash, as ever', /Move "notes\.md" to the system trash\?/.test(deletion.asked) && /You can restore it from there\./.test(deletion.asked), deletion.asked);
await click(() => Array.from($$('[role="dialog"]').pop()?.querySelectorAll('button') || []).find((b) => /Cancel/.test(b.textContent)), 'Cancel in the Delete confirmation');
await until(() => $$('[role="dialog"]').length === 0);

// --- a server: the menu's row ----------------------------------------------------------------------------------
await start(trashBridge);
await until(() => calls('trashTotals').length >= 1);
check('a server\'s library has a trash of its own', fsLibrary.hasFsTrash() === true);
check('when the section appears the totals are asked - the cheap call, never the listing', calls('trashTotals').length === 1 && calls('trashList').length === 0, JSON.stringify(world.calls));
let row = await openMenu();
await until(() => $('[data-testid="files-open-trash"]')?.textContent === 'Trash · 4 items, 5.0 MB');
check('the menu\'s row says how much is in the Trash: "Trash · 4 items, 5.0 MB"', !!row && row.textContent === 'Trash · 4 items, 5.0 MB' && row.getAttribute('role') === 'menuitem' && !!row.closest('[role="menu"]'), row && row.textContent);
check('...asked again when the menu opens, still without listing', calls('trashTotals').length === 2 && calls('trashList').length === 0, JSON.stringify(world.calls));
await closeMenu();

// --- Delete: the wording, and the totals follow ----------------------------------------------------------------
deletion = await deleteFromTree('notes.md');
check('Delete says the file goes to the Trash and can be restored from the menu - not "with a terminal"', /Move "notes\.md" to the Trash\?/.test(deletion.asked) && /you can restore it from Trash, in this section's menu/.test(deletion.asked) && !/terminal|\.trash/.test(deletion.asked), deletion.asked);
await click(deletion.confirm, 'Move to Trash in the Delete confirmation');
await until(() => !world.files.includes('notes.md') && !$('[data-testid="files-file"][data-file-path="notes.md"]'));
row = await openMenu();
await until(() => $('[data-testid="files-open-trash"]')?.textContent === 'Trash · 5 items, 5.0 MB');
check('after the Delete the row counts it: "Trash · 5 items, 5.0 MB"', row?.textContent === 'Trash · 5 items, 5.0 MB' && !world.files.includes('notes.md'), row?.textContent);

// --- the view --------------------------------------------------------------------------------------------------
await click(row, 'Trash in the Files menu');
await until(() => trashDialog() && trashRows().length === 5);
check('Trash opens as a dialog named Trash, and reads the trash once', !!trashDialog() && trashDialog().getAttribute('aria-label') === 'Trash' && calls('trashList').length === 1 && !$('[role="menu"]'));
check('the items, newest first', names() === 'notes.md,plan.md,archive,draft.md,stray.txt', names());
check('the header has the totals next to Empty Trash: "5 items · 5.0 MB"', text('[data-testid="files-trash-totals"]') === '5 items · 5.0 MB' && !!$('[data-testid="files-trash-totals"]')?.parentElement.querySelector('[data-testid="files-trash-empty"]'), text('[data-testid="files-trash-totals"]'));
const plan = rowOf('plan.md');
check('a file: its name, where it was, when it was deleted, its size', text('[data-testid="files-trash-item-place"]', plan) === 'From docs/' && /^Deleted .*2026/.test(text('[data-testid="files-trash-item-when"]', plan)) && text('[data-testid="files-trash-item-size"]', plan) === '2 KB', plan?.textContent);
check('a folder: its size with the number of files in it; a file of the top level says so', text('[data-testid="files-trash-item-size"]', rowOf('archive')) === '5.0 MB, 42 files' && text('[data-testid="files-trash-item-place"]', rowOf('archive')) === 'From old/' && text('[data-testid="files-trash-item-place"]', rowOf('draft.md')) === 'From the top level');
check('an item without a note: its location is "unknown", and it says where Restore puts it', /Original location unknown/.test(text('[data-testid="files-trash-item-place"]', rowOf('stray.txt'))) && /top level/.test(text('[data-testid="files-trash-item-place"]', rowOf('stray.txt'))));
check('each row has Restore and Delete permanently', trashRows().every((r) => !!r.querySelector('[data-testid="files-trash-item-restore"]') && /permanently/.test(r.querySelector('[data-testid="files-trash-item-delete"]')?.getAttribute('aria-label') || '')));

// --- restore ---------------------------------------------------------------------------------------------------
await click(rowButton('draft.md', 'restore'), 'Restore on draft.md');
await until(() => !rowOf('draft.md') && $('[data-testid="files-trash-message"]') && $('[data-testid="files-file"][data-file-path="draft.md"]'));
check('Restore: the item is asked back by its id, it leaves the list, and the tree is read again', JSON.stringify(calls('trashRestore').pop()) === '["trashRestore","20261118-093000-2a2b2c2d",{}]' && !rowOf('draft.md') && world.files.includes('draft.md') && world.refreshed === 1
  && !!$('[data-testid="files-file"][data-file-path="draft.md"]'), JSON.stringify(world.calls.slice(-3)));
check('...the view says so, and the totals follow: "4 items · 5.0 MB"', /1 item restored/.test(text('[data-testid="files-trash-message"]')) && text('[data-testid="files-trash-totals"]') === '4 items · 5.0 MB', text('[data-testid="files-trash"]'));
await click(rowButton('plan.md', 'restore'), 'Restore on plan.md');
await until(confirmation);
check('Restore where a file of that name is now: nothing is replaced - it asks, naming the file and the place', !!confirmation() && /"plan\.md" already exists in docs\//.test(confirmation().textContent) && /Keep both\?/.test(confirmation().textContent) && /nothing is replaced/.test(confirmation().textContent)
  && !!rowOf('plan.md') && world.files.filter((f) => f === 'docs/plan.md').length === 1, confirmation()?.textContent);
await click('[data-testid="confirm-cancel"]', 'Cancel in the confirmation');
await until(() => !confirmation());
check('Cancel: nothing is restored', !confirmation() && !!rowOf('plan.md') && calls('trashRestore').length === 2 && world.refreshed === 1);
await click(rowButton('plan.md', 'restore'), 'Restore on plan.md');
await until(confirmation);
check('...the button that keeps both is called Keep Both', text('[data-testid="confirm-ok"]') === 'Keep Both');
await click('[data-testid="confirm-ok"]', 'Keep Both in the confirmation');
await until(() => !confirmation() && !rowOf('plan.md') && $('[data-testid="files-trash-message"]'));
check('Keep Both: it comes back under a new name, beside the other', JSON.stringify(calls('trashRestore').pop()) === '["trashRestore","20261120-093000-0a0b0c0d",{"keepBoth":true}]' && world.files.includes('docs/plan 2.md') && world.files.includes('docs/plan.md') && !rowOf('plan.md')
  && /restored under a new name/.test(text('[data-testid="files-trash-message"]')) && world.refreshed === 2, JSON.stringify(world.files));

// --- delete permanently: one -----------------------------------------------------------------------------------
await click(rowButton('stray.txt', 'delete'), 'Delete… on stray.txt');
await until(confirmation);
check('Delete permanently asks first: the name, the size, and that it cannot be undone', !!confirmation() && /Delete "stray\.txt" \(10 B\) permanently\?/.test(confirmation().textContent) && /cannot be undone/.test(confirmation().textContent) && text('[data-testid="confirm-ok"]') === 'Delete Permanently' && calls('trashDelete').length === 0, confirmation()?.textContent);
await click('[data-testid="confirm-cancel"]', 'Cancel in the confirmation');
await until(() => !confirmation());
check('Cancel: nothing is deleted', !confirmation() && !!rowOf('stray.txt') && calls('trashDelete').length === 0);
await click(rowButton('stray.txt', 'delete'), 'Delete… on stray.txt');
await until(confirmation);
await click('[data-testid="confirm-ok"]', 'Delete Permanently in the confirmation');
await until(() => !confirmation() && !rowOf('stray.txt') && $('[data-testid="files-trash-message"]'));
check('confirmed: that one item is deleted for good, by its id', JSON.stringify(calls('trashDelete').pop()) === '["trashDelete",["stray.txt"]]' && !rowOf('stray.txt') && names() === 'notes.md,archive' && /1 item deleted permanently \(10 B\)/.test(text('[data-testid="files-trash-message"]')), names());

// --- several rows ----------------------------------------------------------------------------------------------
world.trash.push({ id: 'a-1', name: 'a.md', path: 'a.md', deletedAt: T0 - 5 * DAY, folder: false, size: 100, files: 1, capped: false }, { id: 'b-1', name: 'b.md', path: 'b.md', deletedAt: T0 - 6 * DAY, folder: false, size: 200, files: 1, capped: false },
  { id: 'c-1', name: 'c.md', path: 'c.md', deletedAt: T0 - 7 * DAY, folder: false, size: 300, files: 1, capped: false });
await click('[data-testid="files-trash-close"]', 'Close in the Trash view');
await until(() => !trashDialog());
check('Close closes the view', !trashDialog());
await openTrash();
check('opened again it reads the trash again', names() === 'notes.md,archive,a.md,b.md,c.md', names());
const rowEl = (name) => () => rowOf(name)?.closest('[data-item-id]');
await fire(rowEl('a.md'), 'click', 'MouseEvent', { metaKey: true, ctrlKey: true }, 'the row of a.md');
check('Cmd / Ctrl-click starts selecting with that row: the footer says "1 selected", the rows get their checkboxes and lose their own buttons', ticked() === 'a.md' && /1 selected/.test(dialogText()) && !$('[data-testid="files-trash-item-restore"]')
  && $$('[data-testid="files-trash-list"] [role="checkbox"], [data-testid="files-trash-list"] input[type="checkbox"]').length === 5 && text('[data-testid="files-trash-select"]') === 'Cancel selection', ticked());
await fire(rowEl('c.md'), 'click', 'MouseEvent', { shiftKey: true }, 'the row of c.md');
check('Shift-click takes the range, in the order shown: "3 selected"', ticked() === 'a.md,b.md,c.md' && /3 selected/.test(dialogText()), ticked());
await click(rowEl('b.md'), 'the row of b.md');
check('a plain click unticks a row while selecting', ticked() === 'a.md,c.md' && /2 selected/.test(dialogText()), ticked());
await fire('[data-testid="files-trash-list"]', 'keydown', 'KeyboardEvent', { key: 'a', metaKey: true, ctrlKey: true }, 'the list of the Trash view');
check('Cmd / Ctrl+A selects every item', ticked() === 'notes.md,archive,a.md,b.md,c.md' && /5 selected/.test(dialogText()), ticked());
await fire(document, 'keydown', 'KeyboardEvent', { key: 'Escape' });
check('Esc ends the selection first - the view stays open', !!trashDialog() && ticked() === '' && text('[data-testid="files-trash-select"]') === 'Select multiple' && !!$('[data-testid="files-trash-item-restore"]'));
await click('[data-testid="files-trash-select"]', 'Select multiple');
check('"Select multiple" starts selecting with nothing ticked: the selection\'s buttons wait for a row', ticked() === '' && /0 selected/.test(dialogText()) && $('[data-testid="files-trash-delete-selected"]')?.disabled === true && $('[data-testid="files-trash-restore-selected"]')?.disabled === true);
await click(rowEl('b.md'), 'the row of b.md');
await click(rowEl('c.md'), 'the row of c.md');
await click('[data-testid="files-trash-delete-selected"]', 'Delete permanently for the selection');
await until(confirmation);
check('Delete permanently for the selection asks with how many and how much', !!confirmation() && /Delete 2 items \(500 B\) permanently\?/.test(confirmation().textContent) && calls('trashDelete').length === 1, confirmation()?.textContent);
await click('[data-testid="confirm-ok"]', 'Delete Permanently in the confirmation');
await until(() => !confirmation() && names() === 'notes.md,archive,a.md' && text('[data-testid="files-trash-select"]') === 'Select multiple');
check('confirmed: exactly the ticked items are deleted, in one call, and selecting ends', JSON.stringify(calls('trashDelete').pop()) === '["trashDelete",["b-1","c-1"]]' && names() === 'notes.md,archive,a.md' && ticked() === '' && text('[data-testid="files-trash-select"]') === 'Select multiple', names());
await click('[data-testid="files-trash-select"]', 'Select multiple');
await click(rowEl('notes.md'), 'the row of notes.md');
await click(rowEl('a.md'), 'the row of a.md');
world.files.push('a.md');   // (something of that name is there now)
const refreshedBefore = world.refreshed;
await click('[data-testid="files-trash-restore-selected"]', 'Restore for the selection');
await until(() => confirmation() && !rowOf('notes.md'));
check('Restore for the selection: what can go back does, and what is in the way is asked about once', world.files.includes('notes.md') && !rowOf('notes.md') && !!rowOf('a.md') && world.refreshed === refreshedBefore + 1 && !!confirmation() && /"a\.md" already exists at the top level/.test(confirmation().textContent), `${names()} | ${confirmation()?.textContent}`);
await click('[data-testid="confirm-cancel"]', 'Cancel in the confirmation');
await until(() => !confirmation());

// --- empty -----------------------------------------------------------------------------------------------------
check('before: two items left, and the header says so', names() === 'archive,a.md' && text('[data-testid="files-trash-totals"]') === '2 items · 5.0 MB', text('[data-testid="files-trash-totals"]'));
await click('[data-testid="files-trash-empty"]', 'Empty Trash');
await until(confirmation);
check('Empty Trash asks first, with the count and the size', !!confirmation() && /Delete everything in the Trash permanently - 2 items, 5\.0 MB\?/.test(confirmation().textContent) && /cannot be undone/.test(confirmation().textContent) && text('[data-testid="confirm-ok"]') === 'Empty Trash' && calls('trashEmpty').length === 0, confirmation()?.textContent);
await click('[data-testid="confirm-cancel"]', 'Cancel in the confirmation');
await until(() => !confirmation());
check('Cancel: nothing is emptied', calls('trashEmpty').length === 0 && names() === 'archive,a.md');
await click('[data-testid="files-trash-empty"]', 'Empty Trash');
await until(confirmation);
await click('[data-testid="confirm-ok"]', 'Empty Trash in the confirmation');
await until(() => !confirmation() && $('[data-testid="files-trash-none"]') && $('[data-testid="files-trash-message"]'));
check('confirmed: the Trash is empty - the view says so, the header too, and Empty Trash and Select multiple have nothing to act on', calls('trashEmpty').length === 1 && !!$('[data-testid="files-trash-none"]') && trashRows().length === 0 && text('[data-testid="files-trash-totals"]') === 'Empty'
  && $('[data-testid="files-trash-empty"]')?.disabled === true && $('[data-testid="files-trash-select"]')?.disabled === true && /Trash emptied: 2 items, 5\.0 MB/.test(text('[data-testid="files-trash-message"]')), text('[data-testid="files-trash"]'));
await fire(document, 'keydown', 'KeyboardEvent', { key: 'Escape' });
await until(() => !trashDialog());
check('Esc closes the view when nothing is being selected', !trashDialog());
row = await openMenu();
await until(() => $('[data-testid="files-open-trash"]')?.textContent === 'Trash (empty)');
check('the menu\'s row says "Trash (empty)"', row?.textContent === 'Trash (empty)', row?.textContent);
await closeMenu();
check('the listing was read only when the view opened or changed - never for the menu', calls('trashList').length <= 2 + calls('trashRestore').length + calls('trashDelete').length + calls('trashEmpty').length && calls('trashTotals').length >= 4, JSON.stringify([calls('trashList').length, calls('trashTotals').length]));

// --- the trash cannot be read --------------------------------------------------------------------------------
await start({ ...trashBridge, trashList: async () => ({ ok: false, code: 'unreachable', message: 'The server\'s runner is not reachable.' }) });
await openTrash();
await until(() => $('[data-testid="files-trash-error"]'));
check('the trash cannot be read: the view says why, lists nothing and offers nothing to delete', /runner is not reachable/.test(text('[data-testid="files-trash-error"]')) && trashRows().length === 0 && $('[data-testid="files-trash-empty"]')?.disabled === true && !$('[data-testid="files-trash-none"]'), text('[data-testid="files-trash"]'));

await act(async () => { root.unmount(); });
delete dom.window.__JACARIUM_TEST_FS_LIBRARY;
console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
