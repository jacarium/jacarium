#!/usr/bin/env node
/**
 * Files in the desktop app: the menu's "Trash" opens the SYSTEM's Trash in the file manager
 * (electron/system-trash.cjs, 'fs-library:open-trash' in electron/fs-library-ipc.cjs, FilesSidebar.jsx).
 * The handler itself, its channel and the refusal: tests/fs-library-ipc.test.mjs. A server's own Trash view:
 * tests/files-trash-view.test.mjs.
 *
 * Nothing real is opened or started here: the platform, the environment, the home, execFile and Electron's
 * shell are stand-ins that record what was asked of them, the home is a made-up path that is never read, and
 * the menu runs in jsdom over a stand-in bridge.
 *
 *   the command per platform, in order:
 *     macOS    shell.openPath(<home>/.Trash), then /usr/bin/open <home>/.Trash
 *     Linux    gio open trash:///, then xdg-open trash:///, then shell.openPath($XDG_DATA_HOME/Trash/files)
 *              (default <home>/.local/share/Trash/files; a relative XDG_DATA_HOME is not used)
 *     Windows  <SystemRoot>\explorer.exe shell:RecycleBinFolder (its exit code says nothing), then
 *              shell.openExternal('shell:RecycleBinFolder')
 *   every program is started with execFile, fixed arguments and shell: false; a missing program, a failing
 *   one and a throwing one lead to the next step; a program that is still running was started; when nothing
 *   works the answer is { ok: false, tried } - never an exception;
 *   static: the module takes no target, the menu row is the shared menu item with no styling of its own;
 *   jsdom, the REAL Files section:
 *     - the desktop's bridge: the menu has "Trash" - that label only, no count - where a server has its row
 *       (after Close folder), with the same icon; choosing it closes the menu and asks the page once;
 *     - a server (a trash of its own): its own row only, never the system one;
 *     - a bridge that cannot open the Trash: no row.
 *
 * Run: node tests/files-system-trash.test.mjs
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
// the command per platform
// ---------------------------------------------------------------------------
const { openSystemTrash, trashOpenSteps } = req(path.join(REPO, 'electron', 'system-trash.cjs'));
const HOME = '/synthetic/home/sam';           // never read: only joined
const WIN_HOME = 'C:\\Users\\sam';

/**
 * Stand-ins. `programs`: file -> 'ok' | 'ENOENT' | <exit code> | 'throw' | 'hang'; `paths` / `external`: what
 * shell.openPath answers ('' = opened) and whether shell.openExternal rejects.
 */
function world({ programs = {}, openPath = () => '', openExternal = () => {} } = {}) {
  const asked = [];
  const execFile = (file, args, options, callback) => {
    asked.push(['exec', file, args, options]);
    const how = file in programs ? programs[file] : 'ENOENT';
    const child = { unrefs: 0, unref() { this.unrefs += 1; } };
    if (how === 'throw') throw Object.assign(new Error('spawn failed'), { code: 'EACCES' });
    if (how === 'hang') { asked.push(['child', child]); return child; }
    setTimeout(() => {
      if (how === 'ok') callback(null, '', '');
      else if (how === 'ENOENT') callback(Object.assign(new Error(`spawn ${file} ENOENT`), { code: 'ENOENT' }));
      else callback(Object.assign(new Error('Command failed'), { code: how }));
    }, 0);
    return child;
  };
  const shell = {
    openPath: async (target) => { asked.push(['openPath', target]); return openPath(target); },
    openExternal: async (target) => { asked.push(['openExternal', target]); return openExternal(target); },
  };
  const logged = [];
  return { asked, execFile, shell, logged, log: (line) => logged.push(line) };
}
const open = (w, options) => openSystemTrash({ execFile: w.execFile, shell: w.shell, log: w.log, startedAfterMs: 40, ...options });
const order = (w) => w.asked.filter((a) => a[0] !== 'child').map((a) => (a[0] === 'exec' ? `${a[1]} ${a[2].join(' ')}` : `${a[0]} ${a[1]}`));
const execs = (w) => w.asked.filter((a) => a[0] === 'exec');

// --- macOS ---
{
  let w = world();
  let answer = await open(w, { platform: 'darwin', home: HOME, env: {} });
  check('macOS: Finder\'s Trash through shell.openPath(<home>/.Trash); nothing else is started', answer.ok === true && answer.via === 'shell.openPath' && order(w).join('|') === `openPath ${HOME}/.Trash`, JSON.stringify([answer, order(w)]));
  w = world({ openPath: () => 'Failed to open path', programs: { '/usr/bin/open': 'ok' } });
  answer = await open(w, { platform: 'darwin', home: HOME, env: {} });
  check('macOS: when that fails, /usr/bin/open <home>/.Trash (the full path of open, one fixed argument)', answer.ok === true && answer.via === 'open' && order(w).join('|') === `openPath ${HOME}/.Trash|/usr/bin/open ${HOME}/.Trash` && execs(w)[0][2].length === 1, JSON.stringify([answer, order(w)]));
  w = world({ openPath: () => 'Failed to open path', programs: { '/usr/bin/open': 1 } });
  answer = await open(w, { platform: 'darwin', home: HOME, env: {} });
  check('macOS: both fail: { ok: false, tried } with each step and why, said once in the log - no exception', answer.ok === false && answer.tried.map((t) => `${t.via}=${t.error}`).join('|') === 'shell.openPath=Failed to open path|open=exit 1' && w.logged.length === 1 && /could not be opened/.test(w.logged[0]), JSON.stringify([answer, w.logged]));
}

// --- Linux ---
{
  const FALLBACK = `${HOME}/.local/share/Trash/files`;
  let w = world({ programs: { gio: 'ok', 'xdg-open': 'ok' } });
  let answer = await open(w, { platform: 'linux', home: HOME, env: {} });
  check('Linux: gio open trash:/// first; when it works nothing else is tried', answer.ok === true && answer.via === 'gio' && order(w).join('|') === 'gio open trash:///', JSON.stringify([answer, order(w)]));
  w = world({ programs: { 'xdg-open': 'ok' } });
  answer = await open(w, { platform: 'linux', home: HOME, env: {} });
  check('Linux: no gio: xdg-open trash:///', answer.ok === true && answer.via === 'xdg-open' && order(w).join('|') === 'gio open trash:///|xdg-open trash:///', JSON.stringify([answer, order(w)]));
  w = world({ programs: { gio: 2, 'xdg-open': 'ok' } });
  answer = await open(w, { platform: 'linux', home: HOME, env: {} });
  check('Linux: gio there but failing (no handler for trash:): xdg-open', answer.ok === true && answer.via === 'xdg-open', JSON.stringify(answer));
  w = world({ programs: { gio: 'ENOENT', 'xdg-open': 4 } });
  answer = await open(w, { platform: 'linux', home: HOME, env: {} });
  check('Linux: neither: the folder ~/.local/share/Trash/files through shell.openPath', answer.ok === true && answer.via === 'shell.openPath' && order(w).join('|') === `gio open trash:///|xdg-open trash:///|openPath ${FALLBACK}`, JSON.stringify([answer, order(w)]));
  w = world();
  answer = await open(w, { platform: 'linux', home: HOME, env: { XDG_DATA_HOME: '/synthetic/data' } });
  check('Linux: XDG_DATA_HOME names the folder when it is set', order(w).pop() === 'openPath /synthetic/data/Trash/files', order(w).pop());
  w = world();
  answer = await open(w, { platform: 'linux', home: HOME, env: { XDG_DATA_HOME: 'relative/data' } });
  check('Linux: a relative XDG_DATA_HOME is not valid: the default folder', order(w).pop() === `openPath ${FALLBACK}`, order(w).pop());
  w = world({ programs: { gio: 'throw', 'xdg-open': 'throw' }, openPath: () => 'Failed to open path' });
  answer = await open(w, { platform: 'linux', home: HOME, env: {} });
  check('Linux: programs that cannot even be started, and no folder: { ok: false } with the three steps - no exception', answer.ok === false && answer.tried.map((t) => t.via).join() === 'gio,xdg-open,shell.openPath' && answer.tried[0].error === 'EACCES', JSON.stringify(answer));
  w = world({ programs: { gio: 'ENOENT', 'xdg-open': 'hang' } });
  answer = await open(w, { platform: 'linux', home: HOME, env: {} });
  const child = w.asked.find((a) => a[0] === 'child')[1];
  check('Linux: an xdg-open that stays running was started: that is the answer, the folder is not opened as well, and the child does not hold the app', answer.ok === true && answer.via === 'xdg-open' && !order(w).some((o) => o.startsWith('openPath')) && child.unrefs === 1, JSON.stringify([answer, order(w)]));
  check('any other platform goes the XDG way', trashOpenSteps({ platform: 'freebsd', home: HOME, env: {} }).map((s) => s.via).join() === 'gio,xdg-open,shell.openPath');
}

// --- Windows ---
{
  let w = world({ programs: { 'C:\\Windows\\explorer.exe': 1 } });
  let answer = await open(w, { platform: 'win32', home: WIN_HOME, env: { SystemRoot: 'C:\\Windows' } });
  check('Windows: <SystemRoot>\\explorer.exe shell:RecycleBinFolder; explorer\'s exit code 1 is not a failure', answer.ok === true && answer.via === 'explorer.exe' && order(w).join('|') === 'C:\\Windows\\explorer.exe shell:RecycleBinFolder', JSON.stringify([answer, order(w)]));
  w = world({ programs: { 'D:\\WinNT\\explorer.exe': 'ok' } });
  answer = await open(w, { platform: 'win32', home: WIN_HOME, env: { SystemRoot: 'D:\\WinNT' } });
  check('Windows: the system root of this installation is used', answer.ok === true && execs(w)[0][1] === 'D:\\WinNT\\explorer.exe');
  w = world({ programs: { 'C:\\Windows\\explorer.exe': 'ok' } });
  answer = await open(w, { platform: 'win32', home: WIN_HOME, env: { SystemRoot: 'relative\\dir' } });
  check('Windows: no usable SystemRoot: C:\\Windows, never a program looked up by name', answer.ok === true && execs(w)[0][1] === 'C:\\Windows\\explorer.exe');
  w = world();
  answer = await open(w, { platform: 'win32', home: WIN_HOME, env: {} });
  check('Windows: explorer.exe cannot be started: shell.openExternal(\'shell:RecycleBinFolder\')', answer.ok === true && answer.via === 'shell.openExternal' && order(w).join('|') === 'C:\\Windows\\explorer.exe shell:RecycleBinFolder|openExternal shell:RecycleBinFolder', JSON.stringify([answer, order(w)]));
  w = world({ openExternal: () => { throw new Error('no handler'); } });
  answer = await open(w, { platform: 'win32', home: WIN_HOME, env: {} });
  check('Windows: both fail: { ok: false } - no exception', answer.ok === false && answer.tried.map((t) => `${t.via}=${t.error}`).join('|') === 'explorer.exe=ENOENT|shell.openExternal=no handler', JSON.stringify(answer));
}

// --- every platform ---
{
  const all = [];
  for (const [platform, home, env] of [['darwin', HOME, {}], ['linux', HOME, {}], ['win32', WIN_HOME, {}]]) {
    const w = world({ openPath: () => 'Failed to open path', openExternal: () => { throw new Error('no'); } });
    await open(w, { platform, home, env });
    all.push(...execs(w));
  }
  check('every program is started with execFile\'s shell: false and an array of fixed arguments', all.length === 4 && all.every(([, file, args, options]) => typeof file === 'string' && Array.isArray(args) && options.shell === false)
    && JSON.stringify(all.map(([, , args]) => args)) === JSON.stringify([[`${HOME}/.Trash`], ['open', 'trash:///'], ['trash:///'], ['shell:RecycleBinFolder']]), JSON.stringify(all.map((a) => [a[1], a[2]])));
  const noShell = await openSystemTrash({ platform: 'darwin', home: HOME, env: {}, execFile: () => { throw new Error('nothing to run'); }, shell: null, startedAfterMs: 40 });
  check('without Electron\'s shell and with nothing to run: still an answer', noShell.ok === false && noShell.tried.length === 2);
  check('a throwing log does not make it throw', (await openSystemTrash({ platform: 'darwin', home: HOME, env: {}, execFile: () => { throw new Error('x'); }, shell: null, log: () => { throw new Error('log'); }, startedAfterMs: 40 })).ok === false);
}

// ---------------------------------------------------------------------------
// static
// ---------------------------------------------------------------------------
const moduleSrc = read('electron/system-trash.cjs');
const sidebar = read('src/components/features/documents/storage/FilesSidebar.jsx');
const page = read('src/components/DocumentsPage.jsx');
check('the module starts programs with execFile only: no exec, no spawn, no shell: true', /childProcess\.execFile/.test(moduleSrc) && !/\bexec\(|execSync|spawn\(|shell: true/.test(moduleSrc) && /shell: false/.test(moduleSrc));
check('main.cjs hands the handlers Electron\'s shell and no opener of its own (the default is electron/system-trash.cjs)', /openTrash = \(\) => openSystemTrash\(\{ shell, log/.test(read('electron/fs-library-ipc.cjs')) && !/openTrash/.test(read('electron/main.cjs')));
check('the menu row is the shared menu item, with the server row\'s icon and no styling of its own',
  /\{!ownTrash && !fs\.remote && hasSystemTrash\(\) && <ContextMenuItem action="delete" label="Trash" onClick=[^\n]*testId="files-open-system-trash" \/>\}/.test(sidebar)
  && /\{ownTrash && <ContextMenuItem action="delete" label=\{trashMenuLabel\(trashTotals\)\}/.test(sidebar) && !/files-open-system-trash[^\n]*className=|className=[^\n]*files-open-system-trash/.test(sidebar));
check('a failure is said with the shared notification, as Reveal\'s', /openTrash: async \(\) => \{\s*try \{ await openSystemTrash\(\); \} catch \(error\) \{\s*addNotification\(\{ type: 'error', title: 'Trash Not Opened'/.test(page));
check('a server\'s bridge cannot open a system Trash (it has its own view)', !/openTrash/.test(read('src/transport/serverBridge.js')));

// ---------------------------------------------------------------------------
// jsdom: the real Files section
// ---------------------------------------------------------------------------
for (const dep of ['esbuild', 'jsdom']) { try { req.resolve(dep); } catch { console.log(`SKIP: ${dep} is not installed`); process.exit(failed ? 1 : 0); } }
const WORK = fs.mkdtempSync(path.join(os.tmpdir(), 'files-system-trash-'));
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
const click = async (el) => { await act(async () => { el.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true })); await sleep(30); }); };
const { document } = dom.window;
const $ = (s) => document.querySelector(s);
const $$ = (s) => Array.from(document.querySelectorAll(s));

const ok = (extra) => ({ ok: true, ...extra });
const seen = { bridge: [], page: 0 };
const base = (remote) => ({
  state: async () => ok({ state: { root: 'synthetic-folder', name: 'synthetic-folder', visible: true, watch: false, missing: false, remote } }),
  list: async () => ok({ folder: '', folders: [], files: [], total: 0, next: null }),
  read: async () => ({ ok: false }), write: async () => ({ ok: false }), onChanged: () => () => {}, onStateChanged: () => () => {},
});
// the desktop's bridge: the preload's openTrash (it takes nothing), and none of a server's trash calls
const desktopBridge = { ...base(false), openTrash: async (...args) => { seen.bridge.push(args); return ok(); } };
const serverBridge = {
  ...base(true),
  trashTotals: async () => ok({ count: 3, size: 4096, capped: false }), trashList: async () => ok({ items: [], count: 0, size: 0 }),
  trashRestore: async () => ({ ok: false }), trashDelete: async () => ({ ok: false }), trashEmpty: async () => ({ ok: false }),
};
const file = (p) => ({ id: `fs:${p}`, library: 'fs', path: p, title: p, category: '', updatedAt: 1, size: 1 });
let root = null;
async function start(bridge, { remote = false, missing = false } = {}) {
  if (root) await act(async () => { root.unmount(); });
  dom.window.__JACARIUM_TEST_FS_LIBRARY = bridge;
  filesTrash.resetFilesTrashForTests();
  seen.bridge = []; seen.page = 0;
  root = createRoot(document.getElementById('root'));
  await act(async () => {
    root.render(React.createElement(FilesSidebar, {
      // (the page's storage: its openTrash is what says a failure - here it only counts)
      storage: { available: true, fs: { root: 'synthetic-folder', visible: true, missing, remote }, listFolders: async () => [], countPaths: async () => null, toggleFiles: () => {}, chooseFolder: () => {}, reveal: async () => {}, refresh: () => {}, openTrash: async () => { seen.page += 1; } },
      documents: ['notes.md'].map(file), folders: [], onSelectDocument: () => {},
    }));
  });
  await act(async () => { await sleep(40); });
}
const openMenu = async () => { await click($('[data-testid="files-header"] button[aria-label="Menu"]')); await act(async () => { await sleep(80); }); return $('[role="menu"]'); };
const closeMenu = async () => { const backdrop = $$('div.fixed.inset-0').pop(); if (backdrop && $('[role="menu"]')) await click(backdrop); };
const SYSTEM = '[data-testid="files-open-system-trash"]';
const OWN = '[data-testid="files-open-trash"]';

// --- the desktop app ---
await start(desktopBridge);
check('the desktop\'s library can open the system Trash and has no trash of its own', fsLibrary.hasSystemTrash() === true && fsLibrary.hasFsTrash() === false);
let menu = await openMenu();
let row = $(SYSTEM);
check('the Files menu has "Trash": that label only - no count, no size', !!row && row.textContent === 'Trash' && row.getAttribute('role') === 'menuitem' && !!row.closest('[role="menu"]') && !$(OWN), row && row.textContent);
{
  const items = Array.from(menu.querySelectorAll('button'));
  const at = items.indexOf(row);
  check('...where a server has its row: right after "Close folder", the last item of the menu', at > 0 && items[at - 1].textContent.trim() === 'Close folder' && at === items.length - 1, items.map((i) => i.textContent).join(' | '));
  check('...enabled, with an icon', !row.disabled && row.getAttribute('aria-disabled') !== 'true' && !!row.querySelector('svg'));
}
const desktopIcon = row.querySelector('svg')?.outerHTML;
const desktopClass = row.className;
await click(row);
await act(async () => { await sleep(60); });
check('choosing it closes the menu and asks the page to open the Trash, once - no dialog of the app opens', !$('[role="menu"]') && seen.page === 1 && !$('[role="dialog"]'), String(seen.page));

await start(desktopBridge, { missing: true });
await openMenu();
check('the folder is gone (an unplugged disk): the Trash can still be opened - what was deleted is there', !!$(SYSTEM) && !$(SYSTEM).disabled);
await closeMenu();

// --- a server: its own Trash only ---
await start(serverBridge, { remote: true });
await openMenu();
check('a server keeps its own row ("Trash · 3 items, 4 KB") and has no system one', !!$(OWN) && $(OWN).textContent === 'Trash · 3 items, 4 KB' && !$(SYSTEM), $('[role="menu"]')?.textContent);
check('the two rows are the same shared item: the same icon, the same classes', $(OWN).querySelector('svg')?.outerHTML === desktopIcon && $(OWN).className === desktopClass);
await closeMenu();

// --- a bridge that cannot open the Trash ---
await start(base(false));
menu = await openMenu();
check('a bridge without openTrash: no Trash row at all', !$(SYSTEM) && !$(OWN) && !/Trash/.test(menu.textContent), menu.textContent);
await closeMenu();
// (a server's folder is never shown the system Trash of the browser's computer, whatever the bridge says)
await start({ ...desktopBridge, ...base(true) }, { remote: true });
await openMenu();
check('a remote folder: no system Trash row', !$(SYSTEM));
await closeMenu();

await act(async () => { root.unmount(); });
console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
