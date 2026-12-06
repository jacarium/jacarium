#!/usr/bin/env node
/**
 * Files: hidden files (names that start with a dot, and the few plain names an explorer hides) and the Files
 * menu's "Show hidden files" (src/utils/filesHidden.js, FilesSidebar.jsx, DocumentsPage.jsx, src/storage/fsLibrary.js).
 * What the main process and the runner list when asked: tests/fs-library.test.mjs, tests/runner_fslib.test.py.
 *
 *   the logic, without a browser: what is hidden (a dot name, and all that is inside such a folder, at any
 *     depth); hidden by default; the filter of a listing; the stored setting (this device) and its listeners;
 *     what is revealed (an entry named with a dot in the tree stays listed, until the setting is switched);
 *   static: the page lists through the same filter (Select all, the live selection, Find in Files and its
 *     folders), the listing the sidebar is handed is the whole one, and the setting itself stays in the page:
 *     the main process, the bridges and the backend are ASKED (list's includeHidden), they do not read it;
 *   jsdom, the REAL Files section with synthetic files (no disk, no bridge, nothing leaves the process):
 *     - by default no dot name is in the tree, at any depth;
 *     - the menu has a checked row "Show hidden files" (role="menuitemcheckbox", the shared check mark);
 *       choosing it shows them, in the muted colour, and stores the choice; it is read back after a restart;
 *       choosing it again hides them;
 *     - a folder with hidden entries only says so, with a hint at the menu and NO button of its own (the menu's
 *       row is the one place the setting is switched); an empty folder says "No files yet";
 *     - the library is asked for the names it leaves out by default (includeHidden) exactly while the setting
 *       is on, and a hidden folder that was open is not read while it is off;
 *     - a file renamed to a dot name, and a folder renamed to one, stay in the tree while hidden files are off;
 *     - Move to Folder does not offer a hidden folder;
 *     - the folder itself (the strip under the rows) is there and, selected, looks as it does at rest.
 *
 * Run: node tests/files-hidden-toggle.test.mjs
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
// the logic
// ---------------------------------------------------------------------------
{
  const store = new Map();
  globalThis.localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => { store.set(k, String(v)); }, removeItem: (k) => { store.delete(k); } };
  const H = await import(path.join(REPO, 'src', 'utils', 'filesHidden.js'));
  const off = { show: false, revealed: new Set() };

  check('a name that starts with a dot is hidden; "." and ".." and a dot inside a name are not', ['.git', '.DS_Store', '.venv', '.bashrc', '.a'].every(H.isHiddenName) && !['.', '..', '', 'a.b', 'notes.md', 'a.'].some(H.isHiddenName) && !H.isHiddenName(null));
  check('the plain names the library leaves out are hidden too: node_modules, Thumbs.db - and what is inside', H.isHiddenName('node_modules') && H.isHiddenName('Thumbs.db') && H.isHiddenPath('app/node_modules/pkg/index.js') && !H.isHiddenName('node_modules2') && !H.isHiddenName('thumbs.db.txt') && !H.isPathListed('node_modules/a.js', off));
  check('a path is hidden by its own name or by a folder above it, at any depth', ['.bashrc', 'src/.env', '.venv/lib/site.py', 'a/b/.c/d/e.txt'].every(H.isHiddenPath) && !['notes.md', 'src/main.py', 'a.b/c.d', ''].some(H.isHiddenPath));
  check('by default nothing hidden is listed, and everything else is', !H.isPathListed('.bashrc', off) && !H.isPathListed('a/.b/c', off) && H.isPathListed('a/b/c', off) && H.isPathListed('', off) && !H.isPathListed('.bashrc'));
  check('shown: everything is listed', H.isPathListed('.bashrc', { show: true, revealed: new Set() }) && H.isPathListed('a/.b/c', { show: true }));

  const listing = { documents: ['a.md', '.bashrc', 'src/main.py', 'src/.env', '.venv/pyvenv.cfg'].map((p) => ({ path: p })), folders: ['src', '.venv', 'src/.cache', '.venv/lib'], totalBytes: 7 };
  const filtered = H.filterListing(listing, off);
  check('the filter of a listing: the files and the folders that are not hidden, the rest of it untouched', filtered.documents.map((d) => d.path).join() === 'a.md,src/main.py' && filtered.folders.join() === 'src' && filtered.totalBytes === 7 && listing.documents.length === 5);
  check('the filter is the same object when it removes nothing (shown, or nothing hidden)', H.filterListing(listing, { show: true, revealed: new Set() }) === listing && H.filterListing(filtered, off) === filtered);

  check('nothing stored: hidden files are not shown', H.getShowHiddenFiles() === false && H.getFilesHidden().revealed.size === 0);
  let told = 0;
  const unsubscribe = H.subscribeFilesHidden(() => { told += 1; });
  H.setShowHiddenFiles(true);
  check('turned on: stored on this device, listeners are told', store.get(H.FILES_SHOW_HIDDEN_KEY) === 'true' && H.getShowHiddenFiles() === true && told === 1);
  H.resetFilesHiddenForTests();
  check('it is read back as stored (a restart)', H.getShowHiddenFiles() === true);
  H.setShowHiddenFiles(false);
  H.resetFilesHiddenForTests();
  check('turned off: stored, and read back', store.get(H.FILES_SHOW_HIDDEN_KEY) === 'false' && H.getShowHiddenFiles() === false);
  for (const rubbish of ['"yes"', '1', '{', 'null']) { store.set(H.FILES_SHOW_HIDDEN_KEY, rubbish); H.resetFilesHiddenForTests(); if (H.getShowHiddenFiles() !== false) { check(`a stored ${rubbish} is the default`, false); } }
  check('rubbish in the store is the default (not shown)', H.getShowHiddenFiles() === false);
  store.delete(H.FILES_SHOW_HIDDEN_KEY); H.resetFilesHiddenForTests();

  // revealed: named with a dot in the tree
  const before = H.getFilesHidden();
  check('revealing a path that is listed anyway changes nothing', H.revealHiddenPath('src/main.py') === false && H.getFilesHidden() === before);
  check('a file named with a dot is revealed: it is listed, its hidden neighbours are not', H.revealHiddenPath('src/.env') === true && H.isPathListed('src/.env', H.getFilesHidden()) && !H.isPathListed('src/.cache', H.getFilesHidden()) && !H.isPathListed('.bashrc', H.getFilesHidden()));
  H.revealHiddenPath('.notes');
  check('a revealed folder lists what is in it, except what has a dot name of its own', H.isPathListed('.notes/a.md', H.getFilesHidden()) && H.isPathListed('.notes/sub/b.md', H.getFilesHidden()) && !H.isPathListed('.notes/.cache/x', H.getFilesHidden()));
  check('the filter follows what is revealed', H.filterListing({ documents: [{ path: 'src/.env' }, { path: '.bashrc' }, { path: '.notes/a.md' }], folders: ['.notes', '.venv'] }, H.getFilesHidden()).documents.length === 2 && H.filterListing({ documents: [], folders: ['.notes', '.venv'] }, H.getFilesHidden()).folders.join() === '.notes');
  check('what is revealed is of the session: not stored', !store.has(H.FILES_SHOW_HIDDEN_KEY));
  H.setShowHiddenFiles(true);
  check('while hidden files are shown nothing needs revealing', H.revealHiddenPath('.other') === false);
  H.setShowHiddenFiles(false);
  check('switching the setting forgets what was revealed: off hides everything again', !H.isPathListed('src/.env', H.getFilesHidden()) && !H.isPathListed('.notes/a.md', H.getFilesHidden()));
  unsubscribe();
  delete globalThis.localStorage;
}

// ---------------------------------------------------------------------------
// static
// ---------------------------------------------------------------------------
const page = read('src/components/DocumentsPage.jsx');
const sidebar = read('src/components/features/documents/storage/FilesSidebar.jsx');
check('the page: Select all, the live selection and Find in Files\' folders go by the filtered listing', /const listedFiles = useMemo\(\(\) => filterListing\(files, filesHidden\)/.test(page) && /setSelectedFileKeys\(\[\.\.\.listedFiles\.folders/.test(page) && /new Set\(listedFiles\.documents\.map/.test(page) && /for \(const f of listedFiles\.folders\) top\.add/.test(page) && !/setSelectedFileKeys\(\[\.\.\.files\.folders/.test(page));
check('the page: Find in Files searches the listed files only, and reloads when the setting changes', /d\.library !== LIBRARY_FS \|\| isPathListed\(d\.path, hidden\)/.test(page) && /id: 'fs:#hidden'/.test(page));
check('the page hands the sidebar the WHOLE listing (the sidebar knows what it left out)', /documents=\{files\.documents\}\s+folders=\{files\.folders\}/.test(page));
check('the sidebar: the row is the shared checked menu item, with no styling of its own', /<ContextMenuItem checked=\{hidden\.show\} label="Show hidden files"[^\n]*testId="files-show-hidden" \/>/.test(sidebar) && !/<ContextMenuItem checked=\{hidden\.show\}[^\n]*className=/.test(sidebar));
const elsewhere = ['electron', 'backend', 'src/transport'].flatMap((dir) => {
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.name === 'node_modules' || e.name === '__pycache__' ? [] : e.isDirectory() ? walk(path.join(d, e.name)) : /\.(c?js|mjs|jsx|py)$/.test(e.name) ? [path.join(d, e.name)] : []));
  return fs.existsSync(path.join(REPO, dir)) ? walk(path.join(REPO, dir)) : [];
}).filter((f) => /filesShowHidden|getFilesHidden|getShowHiddenFiles|useFilesHidden/.test(fs.readFileSync(f, 'utf8')));
check('the setting stays in the page: the main process, the bridges and the backend do not read it (they are asked: includeHidden)', elsewhere.length === 0, elsewhere.map((f) => path.relative(REPO, f)).join(', '));
check('the option reaches the library on both sides: the preload and its IPC handler, the server bridge, the backend and the runner',
  /list: \(folder, cursor, options\) => ipcRenderer\.invoke\('fs-library:list', folder, cursor, options\)/.test(read('electron/preload.cjs'))
  && /options\.includeHidden === true/.test(read('electron/fs-library-ipc.cjs'))
  && /list: \(folder, cursor, options\) => \(options \? call\('fs\.list', folder, cursor, options\) : call\('fs\.list', folder, cursor\)\)/.test(read('src/transport/serverBridge.js'))
  && /'includeHidden': isinstance\(options, dict\) and options\.get\('includeHidden'\) is True/.test(read('backend/server_files.py'))
  && /include_hidden=a\.get\('includeHidden'\) is True/.test(read('backend/runner/agent.py')));
check('the "Only hidden files" state has no button that switches the setting (the menu\'s row is the one place)', !/files-only-hidden-show/.test(sidebar) && (sidebar.match(/setShowHiddenFiles\(/g) || []).length === 1);

// ---------------------------------------------------------------------------
// jsdom: the real Files section
// ---------------------------------------------------------------------------
for (const dep of ['esbuild', 'jsdom']) { try { req.resolve(dep); } catch { console.log(`SKIP: ${dep} is not installed`); process.exit(failed ? 1 : 0); } }
const WORK = fs.mkdtempSync(path.join(os.tmpdir(), 'files-hidden-'));
process.on('exit', () => { try { fs.rmSync(WORK, { recursive: true, force: true }); } catch { /* best effort */ } });
const { build } = await import(req.resolve('esbuild'));
const ENTRY = path.join(WORK, 'entry.mjs');
fs.writeFileSync(ENTRY, `
  export { default as FilesSidebar } from '@worktree/src/components/features/documents/storage/FilesSidebar.jsx';
  export * as hiddenFiles from '@worktree/src/utils/filesHidden.js';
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

const { FilesSidebar, hiddenFiles, fsLibrary, React, createRoot, act } = createRequire(import.meta.url)(BUNDLE);
const { document } = dom.window;
const store = dom.window.localStorage;
const $ = (s) => document.querySelector(s);
const $$ = (s) => Array.from(document.querySelectorAll(s));
let root = null;
const click = async (el) => { await act(async () => { el.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true })); await sleep(30); }); };
const fire = async (el, type, Ctor = 'MouseEvent', init = {}) => { await act(async () => { el.dispatchEvent(new dom.window[Ctor](type, { bubbles: true, cancelable: true, ...init })); await sleep(30); }); };

// the synthetic folder: paths only (no disk); the "main process" below renames in this list
const file = (p) => ({ id: `fs:${p}`, library: 'fs', path: p, title: p.slice(p.lastIndexOf('/') + 1), category: p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '', updatedAt: 1, size: 1 });
const world = { paths: [], folders: [], calls: [] };
const storage = {
  available: true,
  fs: { root: 'synthetic-folder', visible: true, missing: false, remote: false },
  listFolders: async () => world.folders.slice(),
  countPaths: async () => null,
  toggleFiles: () => {}, chooseFolder: () => {}, reveal: async () => {},
};
const element = () => React.createElement(FilesSidebar, {
  storage,
  documents: world.paths.map(file),
  folders: world.folders.slice(),
  onSelectDocument: (doc) => { world.calls.push(`open:${doc.id}`); },
  onRenameDocument: async (id, name) => {
    const from = id.slice(3); const to = from.includes('/') ? `${from.slice(0, from.lastIndexOf('/'))}/${name}` : name;
    world.paths = world.paths.map((p) => (p === from ? to : p));
    await render();
    return `fs:${to}`;
  },
  onRenameFolder: async (folder, name) => {
    const to = folder.includes('/') ? `${folder.slice(0, folder.lastIndexOf('/'))}/${name}` : name;
    const moved = (p) => (p === folder ? to : p.startsWith(`${folder}/`) ? `${to}${p.slice(folder.length)}` : p);
    world.paths = world.paths.map(moved); world.folders = world.folders.map(moved);
    await render();
    return to;
  },
  onMoveDocument: async () => {},
});
async function render() { await act(async () => { root.render(element()); }); await act(async () => { await sleep(30); }); }
/** The app, started: what the store holds is read afresh (as after a restart). */
async function start({ paths, folders, expanded = [] }) {
  if (root) await act(async () => { root.unmount(); });
  world.paths = paths.slice(); world.folders = folders.slice(); world.calls = [];
  store.setItem('expandedFileFolders', JSON.stringify(expanded));
  store.removeItem('filesTreeSelection');
  hiddenFiles.resetFilesHiddenForTests();
  root = createRoot(document.getElementById('root'));
  await render();
}
const rows = () => $$('[data-testid="files-tree"] [data-key]').map((el) => el.getAttribute('data-key'));
const rowCount = () => Number($('[data-testid="files-tree"]').getAttribute('data-row-count'));
const openMenu = async () => { await click($('[data-testid="files-header"] button[aria-label="Menu"]')); return $('[data-testid="files-show-hidden"]'); };
const closeMenus = async () => { await fire(document.body, 'keydown', 'KeyboardEvent', { key: 'Escape' }); const backdrop = $$('div.fixed.inset-0').pop(); if (backdrop && $('[data-testid="files-show-hidden"]')) await click(backdrop); };
const typeName = async (input, name) => {
  await act(async () => {
    Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value').set.call(input, name);
    input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    await sleep(20);
  });
  await fire(input, 'keydown', 'KeyboardEvent', { key: 'Enter' });
  await act(async () => { await sleep(60); });
};

const PATHS = ['notes.md', '.bashrc', '.DS_Store', 'src/main.py', 'src/.env', 'src/.cache/blob.bin', '.venv/pyvenv.cfg', '.venv/lib/site.py'];
// (13 rows when everything is shown: the tree renders the rows in view and a few around them, and jsdom has no height)
const FOLDERS = ['src', 'src/.cache', '.venv', '.venv/lib', 'docs'];
const EVERYTHING = ['src', 'src/.cache', '.venv', '.venv/lib', 'docs'];   // expanded (what a user had open before the upgrade)

store.clear();
await start({ paths: PATHS, folders: FOLDERS, expanded: EVERYTHING });
check('by default no dot name is in the tree, at any depth - not even inside a folder that was open', rows().join() === 'folder:docs,folder:src,file:src/main.py,file:notes.md' && rowCount() === 4, rows().join());
check('nothing was written to the store by looking', store.getItem(hiddenFiles.FILES_SHOW_HIDDEN_KEY) === null);

let item = await openMenu();
check('the Files menu has "Show hidden files": a checked menu item, not checked', !!item && item.getAttribute('role') === 'menuitemcheckbox' && item.getAttribute('aria-checked') === 'false' && item.textContent === 'Show hidden files' && !!item.closest('[role="menu"]'), item && item.outerHTML);
check('...with the space of the check mark kept free, as the View rows', !!item && !item.querySelector('svg') && !!item.querySelector('span[aria-hidden="true"]'));
await click(item);
check('choosing it closes the menu and stores the choice on this device', !$('[data-testid="files-show-hidden"]') && store.getItem(hiddenFiles.FILES_SHOW_HIDDEN_KEY) === 'true');
check('the hidden files and folders are in the tree, at every depth', rows().join() === 'folder:.venv,folder:.venv/lib,file:.venv/lib/site.py,file:.venv/pyvenv.cfg,folder:docs,folder:src,folder:src/.cache,file:src/.cache/blob.bin,file:src/.env,file:src/main.py,file:.bashrc,file:.DS_Store,file:notes.md', rows().join());
const marked = $$('[data-testid="files-tree"] [data-hidden="true"]').map((el) => el.getAttribute('data-key')).sort().join();
check('each of them is marked hidden - the entries inside a hidden folder too - and no other row is', marked === ['folder:.venv', 'folder:.venv/lib', 'file:.venv/lib/site.py', 'file:.venv/pyvenv.cfg', 'folder:src/.cache', 'file:src/.cache/blob.bin', 'file:src/.env', 'file:.bashrc', 'file:.DS_Store'].sort().join(), marked);
const nameClass = (key) => { const row = $$('[data-testid="files-tree"] [data-key]').find((el) => el.getAttribute('data-key') === key); const label = Array.from(row.querySelectorAll('span')).find((s) => /\btruncate\b/.test(s.className)); return label ? label.className : ''; };
check('their names are in the muted text colour (a theme token); the others keep the primary colour', /\btext-os-text-muted\b/.test(nameClass('file:.bashrc')) && /\btext-os-text-muted\b/.test(nameClass('folder:.venv')) && /\btext-os-text-muted\b/.test(nameClass('file:.venv/pyvenv.cfg')) && /\btext-os-text-primary\b/.test(nameClass('file:notes.md')) && /\btext-os-text-primary\b/.test(nameClass('folder:src')) && !/muted/.test(nameClass('file:src/main.py')), `${nameClass('file:.bashrc')} | ${nameClass('folder:.venv')} | ${nameClass('folder:src')}`);
item = await openMenu();
check('the menu row is now checked, with the shared check mark', !!item && item.getAttribute('aria-checked') === 'true' && !!item.querySelector('svg'));
await closeMenus();

// a restart: the store is all that is left
await start({ paths: PATHS, folders: FOLDERS, expanded: EVERYTHING });
check('after a restart the choice is still on: the hidden files are listed', rowCount() === 13 && rows().includes('file:.bashrc'), rows().join());
item = await openMenu();
await click(item);
check('choosing it again hides them, and stores that', rows().join() === 'folder:docs,folder:src,file:src/main.py,file:notes.md' && store.getItem(hiddenFiles.FILES_SHOW_HIDDEN_KEY) === 'false', rows().join());
await start({ paths: PATHS, folders: FOLDERS, expanded: EVERYTHING });
check('...and after a restart they are still hidden', rowCount() === 4 && !rows().some((k) => /(^|[:/])\./.test(k)), rows().join());

// the folder itself: the strip under the rows (4.7.0: selected, it looks as it does at rest)
const strip = $('[data-testid="files-root"]');
const atRest = strip.className;
await click(strip);
check('the folder itself is under the rows; selected, it has no fill of its own (as at rest)', !!strip && $('[data-testid="files-root"]').getAttribute('data-selected') === 'true' && $('[data-testid="files-root"]').className === atRest && !/\bbg-/.test(atRest), atRest);

// Move to Folder: the targets
await fire($('[data-testid="files-file"][data-file-path="notes.md"]'), 'contextmenu');
await act(async () => { await sleep(60); });
await fire($('[data-testid="files-move-to-folder"]'), 'mouseover');
if (!$('[data-testid="files-move-to-folder-list"]')) await click($('[data-testid="files-move-to-folder"] button') || $('[data-testid="files-move-to-folder"]'));
const targets = () => Array.from($('[data-testid="files-move-to-folder-list"]')?.querySelectorAll('button') || []).map((b) => b.textContent.trim());
check('Move to Folder offers the folders that are listed, and no hidden one', targets().includes('docs') && targets().includes('src') && !targets().some((t) => t.split('/').some((part) => part.startsWith('.'))), targets().join(' | '));
await closeMenus();
await fire(document.body, 'mousedown');

// a file renamed to a dot name while hidden files are off: it stays
await start({ paths: PATHS, folders: FOLDERS, expanded: ['src'] });
await click($('[data-testid="files-file"][data-file-path="notes.md"]'));   // (a double click is two clicks first: the row is selected)
await fire($('[data-testid="files-file"][data-file-path="notes.md"]'), 'dblclick');
let input = $('[data-testid="files-file-editing"] input');
check('(a double click names the file in place)', !!input);
if (input) await typeName(input, '.notes.md');
check('a file renamed to a dot name stays in the tree, marked hidden; the other hidden files stay out', world.paths.includes('.notes.md') && rows().includes('file:.notes.md') && !rows().includes('file:.bashrc') && !rows().includes('file:src/.env') && $('[data-testid="files-file"][data-file-path=".notes.md"]')?.getAttribute('data-hidden') === 'true', rows().join());
check('...and it is the selected row', $('[data-testid="files-file"][data-file-path=".notes.md"]')?.getAttribute('data-selected') === 'true');
check('...without the setting being switched on behind the user\'s back', store.getItem(hiddenFiles.FILES_SHOW_HIDDEN_KEY) !== 'true' && hiddenFiles.getShowHiddenFiles() === false);

// a folder renamed to a dot name: it stays, with what is in it
await fire($('[data-testid="files-folder"][data-key="folder:src"]'), 'contextmenu');
await act(async () => { await sleep(60); });
await click($('[data-testid="files-rename-folder"]'));
input = $('[data-testid="files-folder"] input') || $('[data-testid="files-tree"] input');
check('(the folder\'s menu names it in place)', !!input);
if (input) await typeName(input, '.src');
// (a renamed folder is closed, as ever: open it)
if ($('[data-testid="files-folder"][data-key="folder:.src"]') && !rows().includes('file:.src/main.py')) await click($('[data-testid="files-folder"][data-key="folder:.src"] button') || $('[data-testid="files-folder"][data-key="folder:.src"]'));
check('a folder renamed to a dot name stays in the tree with what is in it - except what has a dot name of its own', world.folders.includes('.src') && rows().includes('folder:.src') && rows().includes('file:.src/main.py') && !rows().includes('file:.src/.env') && !rows().includes('folder:.src/.cache') && !rows().includes('folder:.venv'), rows().join());
item = await openMenu();
await click(item); item = await openMenu(); await click(item);
check('switching the setting on and off again hides everything hidden, the renamed ones too', rows().join() === 'folder:docs', rows().join());

// empty states
await start({ paths: ['.bashrc', '.config/app.toml'], folders: ['.config', '.git'] });
const onlyHidden = $('[data-testid="files-only-hidden"]');
check('a folder with hidden entries only: it says so (not "No files yet"), with a hint at the menu\'s Show hidden files', !!onlyHidden && !$('[data-testid="files-empty"]') && /Only hidden files/.test(onlyHidden.textContent) && /Show hidden files in this section's menu/.test(onlyHidden.textContent), $('[data-testid="files-tree"]').textContent);
check('...and no button that shows them: its one button is New File', !!onlyHidden && !$('[data-testid="files-only-hidden-show"]') && Array.from(onlyHidden.querySelectorAll('button')).map((b) => b.textContent.trim()).join() === 'New File', onlyHidden && Array.from(onlyHidden.querySelectorAll('button')).map((b) => b.textContent.trim()).join());
item = await openMenu();
await click(item);
check('the menu\'s row is what shows them: the entries are listed', rows().join() === 'folder:.config,folder:.git,file:.bashrc' && store.getItem(hiddenFiles.FILES_SHOW_HIDDEN_KEY) === 'true' && !$('[data-testid="files-only-hidden"]'), rows().join());
store.setItem(hiddenFiles.FILES_SHOW_HIDDEN_KEY, 'false');
await start({ paths: [], folders: [] });
check('an empty folder still says "No files yet"', !!$('[data-testid="files-empty"]') && !$('[data-testid="files-only-hidden"]'));
await start({ paths: ['.bashrc', 'docs/.keep'], folders: ['docs'], expanded: ['docs'] });
check('a sub-folder with hidden entries only is a folder row with nothing under it; the tree is not "empty"', rows().join() === 'folder:docs' && !$('[data-testid="files-empty"]') && !$('[data-testid="files-only-hidden"]') && !!$('[data-testid="files-root"]'), rows().join());

// the plain names an explorer hides: hidden as the dot names are (the library lists them only when asked)
store.setItem(hiddenFiles.FILES_SHOW_HIDDEN_KEY, 'true');
await start({ paths: ['notes.md', 'node_modules/pkg/index.js', 'Thumbs.db', '.git/config'], folders: ['node_modules', 'node_modules/pkg', '.git'], expanded: ['node_modules', '.git'] });
const plainMarked = $$('[data-testid="files-tree"] [data-hidden="true"]').map((el) => el.getAttribute('data-key')).sort().join();
check('shown: .git, node_modules and Thumbs.db are in the tree, muted as every hidden entry', plainMarked === ['folder:.git', 'file:.git/config', 'folder:node_modules', 'folder:node_modules/pkg', 'file:Thumbs.db'].sort().join() && rows().includes('file:notes.md'), plainMarked);
item = await openMenu();
await click(item);
check('not shown: they are out of the tree even when a listing still holds them', rows().join() === 'file:notes.md', rows().join());

// what the library is asked: includeHidden exactly while the setting is on (a stand-in bridge: no disk, no server)
{
  const asked = [];
  const tree = { '': { folders: ['.git', 'docs'], files: ['notes.md'] }, '.git': { folders: [], files: ['.git/config'] }, docs: { folders: [], files: ['docs/a.md'] } };
  dom.window.__JACARIUM_TEST_FS_LIBRARY = {
    state: async () => ({ ok: true, state: { root: 'synthetic-folder', name: 'synthetic-folder', visible: true, watch: false, missing: false } }),
    list: async (...args) => { asked.push(args); const part = tree[args[0]] || { folders: [], files: [] }; return { ok: true, folder: args[0], folders: part.folders.map((p) => ({ path: p })), files: part.files.map((p) => ({ path: p })), total: 0, next: null }; },
    read: async () => ({ ok: false }), write: async () => ({ ok: false }), onChanged: () => () => {}, onStateChanged: () => () => {},
  };
  hiddenFiles.setShowHiddenFiles(false);
  await fsLibrary.listFsLibrary(['.git', 'docs']);
  check('off (the default): the library is asked as it always was - no option - and a hidden folder that was open is not read', asked.length === 2 && asked.every((a) => a.length === 2) && asked.map((a) => a[0]).join() === ',docs', JSON.stringify(asked));
  asked.length = 0;
  hiddenFiles.setShowHiddenFiles(true);
  const shown = await fsLibrary.listFsLibrary(['.git', 'docs']);
  check('on: every listing asks for the hidden names (includeHidden), folder by folder - only the folders that are open', asked.length === 3 && asked.every((a) => a.length === 3 && a[2] && a[2].includeHidden === true) && asked.map((a) => a[0]).sort().join() === ',.git,docs' && shown.documents.some((d) => d.path === '.git/config'), JSON.stringify(asked));
  hiddenFiles.setShowHiddenFiles(false);
  delete dom.window.__JACARIUM_TEST_FS_LIBRARY;
}

await act(async () => { root.unmount(); });
console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
