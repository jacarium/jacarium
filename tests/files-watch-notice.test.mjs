/**
 * The status bar's warning for "the Files folder cannot be watched"
 * (src/components/common/FilesWatchNotice.jsx, its words in
 * src/utils/filesWatchNotice.js, mounted by AppStatusBar.jsx).
 *
 * THE REQUIREMENT: when the system's file watch limit is used up (another
 * program holds the watches), Files compares the folder every few seconds -
 * and the app SAYS so in its window (a packaged build prints nothing in a
 * terminal): a plain-text item in the status bar, no icon; a click opens a
 * small, non-modal panel of a few lines - what Files does instead, the
 * limit, what is in use, who holds most, the fix and its command. Nothing
 * opens by itself, and the item goes away when the folder is watched again.
 *
 * The REAL components run under jsdom (React 19) over a stand-in of the
 * desktop bridge (window.electronAPI.fsLibrary) whose state the test sets:
 *   - watched ('events'), not watched ('off'), no `watching` at all (a
 *     server's Files, which does not watch): no item;
 *   - 'polling' because of a limit: the item, in the bar's indicators, with
 *     the warning colour token and no icon, no tooltip; a click opens the
 *     panel - four short lines and the sysctl command - Escape, the close
 *     button and a second click close it;
 *   - the numbers arriving later (a second state) appear in the open panel;
 *   - back to 'events': the item and its panel are gone;
 *   - 'polling' on a network drive: no item (nothing is wrong), but the hint
 *     under "Watch the folder" says it;
 *   - Files hidden, or "Watch the folder" off: no item;
 *   - the words (pure): each limit names its own setting and command.
 *
 * Run:  node tests/files-watch-notice.test.mjs
 * Preconditions: npm install, plus the test-only deps the jsdom tests share
 *   (npm install --no-save jsdom fake-indexeddb - see tests/run-all.sh).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire, isBuiltin } from 'node:module';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(here, '..');
const req = createRequire(path.join(REPO, 'package.json'));
for (const dep of ['jsdom', 'fake-indexeddb', 'esbuild', 'dexie']) { try { req.resolve(dep); } catch { console.log(`Missing test-only dependency "${dep}". Install it without saving: npm install --no-save jsdom fake-indexeddb`); process.exit(1); } }

let failed = 0;
const check = (name, pass, detail = '') => { if (!pass) failed += 1; console.log(`${pass ? 'PASS' : 'FAIL'}: ${name}${!pass && detail ? ` | ${String(detail).slice(0, 500)}` : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const read = (rel) => fs.readFileSync(path.join(REPO, rel), 'utf8');

// ---------- static: where it is mounted, and with what ----------
const barSrc = read('src/components/common/AppStatusBar.jsx');
const itemSrc = read('src/components/common/FilesWatchNotice.jsx');
check('the status bar mounts the item once, first of its indicators', (barSrc.match(/<FilesWatchNoticeItem \/>/g) || []).length === 1 && /data-testid="status-bar-indicators">\s*(\{\/\*[^]*?\*\/\}\s*)?<FilesWatchNoticeItem \/>/.test(barSrc));
const itemCode = itemSrc.replace(/\/\*[^]*?\*\//g, '');
check('the item uses the theme\'s tokens and the shared pieces only (no colour of its own, no inline style)', !/#[0-9a-fA-F]{3,8}\b|\bstyle=|rgb\(/.test(itemCode) && /text-\(--chart-warn\)/.test(itemCode) && /from '\.\.\/ui'/.test(itemCode) && /CloseButton/.test(itemCode) && /<Code>/.test(itemCode));
check('plain text: no icon is imported or drawn, and nothing is a modal, a toast or a tooltip', !/lucide-react|AlertTriangle|<svg|⚠/.test(itemCode) && !/BaseModal|aria-modal|toast|\btitle=/i.test(itemCode));

// ---------- jsdom ----------
const { JSDOM } = req('jsdom');
const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { pretendToBeVisual: true, url: 'https://console.example.test/' });
const { window } = dom;
for (const key of ['window', 'document', 'navigator', 'HTMLElement', 'Element', 'Node', 'Event', 'CustomEvent', 'KeyboardEvent', 'requestAnimationFrame', 'cancelAnimationFrame', 'getComputedStyle', 'MutationObserver', 'FileReader', 'Blob']) {
  if (window[key] !== undefined) Object.defineProperty(globalThis, key, { value: window[key], configurable: true, writable: true });
}
globalThis.localStorage = window.localStorage;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
for (const k of ['db_migration_complete', 'workflows_migration_complete', 'env_vars_migration_complete']) localStorage.setItem(k, 'true');
await import(req.resolve('fake-indexeddb/auto'));
for (const k of ['indexedDB', 'IDBKeyRange']) { const v = globalThis[k] || window[k]; globalThis[k] = v; window[k] = v; }

// the desktop bridge's stand-in: the library's state is whatever the test last set
const OFF = { mode: 'off', reason: null, setting: null, max: null, inUse: null, holder: null };
const EVENTS = { ...OFF, mode: 'events' };
const base = { root: '~/Demo library', name: 'Demo library', visible: true, watch: true, missing: false };
let current = { ...base, watching: EVENTS };
let stateListener = null;
const answer = () => ({ ok: true, state: current });
window.electronAPI = {
  isElectron: true,
  getDebugBarEnabled: async () => false,
  onDebugBarChanged: () => () => {},
  onDebugMetrics: () => () => {},
  fsLibrary: {
    state: async () => answer(), list: async () => ({ ok: true, entries: [] }), read: async () => ({ ok: false, code: 'not-found' }), write: async () => ({ ok: false, code: 'not-found' }),
    onChanged: () => () => {}, onStateChanged: (fn) => { stateListener = fn; return () => { stateListener = null; }; },
  },
};

const { build } = await import(req.resolve('esbuild'));
const WORKDIR = fs.mkdtempSync(path.join(os.tmpdir(), 'files-watch-notice-'));
const ENTRY = path.join(WORKDIR, 'entry.mjs');
const BUNDLE = path.join(WORKDIR, 'bundle.cjs');
fs.writeFileSync(ENTRY, `
  export { default as AppStatusBar } from '@worktree/src/components/common/AppStatusBar.jsx';
  export { default as ContentShell } from '@worktree/src/components/common/ContentShell.jsx';
  export * as words from '@worktree/src/utils/filesWatchNotice.js';
  export * as React from 'react';
  export { createRoot } from 'react-dom/client';
  export { act } from 'react';
`);
await build({
  entryPoints: [ENTRY], bundle: true, outfile: BUNDLE, format: 'cjs', platform: 'node',
  jsx: 'automatic', loader: { '.js': 'jsx', '.jsx': 'jsx', '.mjs': 'jsx', '.css': 'empty' },
  define: { 'process.env.NODE_ENV': '"development"', 'import.meta.env': '{}' },
  resolveExtensions: ['.jsx', '.js', '.mjs', '.json'], nodePaths: [path.join(REPO, 'node_modules')],
  plugins: [{ name: 'alias', setup(b) {
    b.onResolve({ filter: /^@worktree\// }, (a) => ({ path: path.join(REPO, a.path.replace(/^@worktree\//, '')) }));
    b.onResolve({ filter: /^[a-zA-Z][^:]*$|^@[a-zA-Z]/ }, (a) => { if (isBuiltin(a.path)) return { path: a.path, external: true }; try { return { path: req.resolve(a.path) }; } catch { return null; } });
  } }],
  logLevel: 'warning',
});
const realLog = console.log; const realWarn = console.warn; const realError = console.error;
const quiet = () => { console.log = () => {}; console.warn = () => {}; console.error = () => {}; };
const loud = () => { console.log = realLog; console.warn = realWarn; console.error = realError; };
quiet();
const { AppStatusBar, ContentShell, words, React, createRoot, act } = req(BUNDLE);

const flush = (ms = 30) => act(async () => { await sleep(ms); });
const setState = async (next) => { current = next; await act(async () => { stateListener?.(current); await sleep(20); }); };
const indicators = () => document.querySelector('[data-testid="app-status-bar"] [data-testid="status-bar-indicators"]');
const item = () => document.querySelector('[data-testid="status-bar-files-watch"]');
const button = () => item()?.querySelector('button');
const panel = () => document.querySelector('[data-testid="status-bar-files-watch-panel"]');
const click = async (el) => { await act(async () => { el.dispatchEvent(new window.MouseEvent('click', { bubbles: true })); await sleep(10); }); };

let root = null;
try {
  // A window as the app builds it: a page's content column (which ends with the status bar's place) and the one bar.
  root = createRoot(document.getElementById('root'));
  await act(async () => {
    root.render(React.createElement(React.Fragment, null,
      React.createElement(ContentShell, { className: 'flex flex-col', 'data-testid': 'content-column' }, React.createElement('div', null, 'page content')),
      React.createElement(AppStatusBar)));
    await sleep(80);
  });
  await flush(80);
  loud();
  check('the status bar is there, and a watched folder shows no item', !!indicators() && item() === null, document.body.innerHTML.slice(0, 300));

  await setState({ ...base, watching: OFF });
  const offShown = item();
  const { watching: _none, ...withoutWatching } = { ...base, watch: false, remote: true, watching: null };
  await setState(withoutWatching);
  check('not watched, or a host that sends no `watching` (a server\'s Files does not watch): no item', offShown === null && item() === null);

  // the limit: first the mode and the reason, the numbers a moment later
  await setState({ ...base, watching: { ...OFF, mode: 'polling', reason: 'limit-watches' } });
  check('the limit reached: the item appears in the bar\'s indicators, first, with its label', !!item() && indicators().firstElementChild === item() && button().textContent.trim() === 'File watch limit reached', indicators()?.innerHTML.slice(0, 300));
  check('the item is a button in the warning colour token: plain text, no icon, no tooltip, closed at first',
    /text-\(--chart-warn\)/.test(button().className) && button().querySelector('svg') === null && button().children.length === 0 && !button().hasAttribute('title') && button().getAttribute('aria-expanded') === 'false' && panel() === null, button().outerHTML);
  const pageBefore = document.querySelector('[data-testid="content-column"]').textContent;
  await click(button());
  check('a click opens the panel above the bar: a labelled, NON-modal dialog (the page behind it is untouched)',
    !!panel() && panel().getAttribute('role') === 'dialog' && panel().getAttribute('aria-label') === 'File watch limit reached' && !panel().hasAttribute('aria-modal') && button().getAttribute('aria-expanded') === 'true' && /bottom-full/.test(panel().className)
    && panel().querySelector('svg[data-icon]') !== null && panel().querySelectorAll('svg').length === 1 && document.querySelector('[data-testid="content-column"]').textContent.startsWith(pageBefore.slice(0, 12)), panel().outerHTML.slice(0, 400));
  const lines = () => Array.from(panel().querySelectorAll('p'), (p) => p.textContent);
  check('the panel, before the numbers are known: the heading, what Files does instead, the fix and its command - no empty numbers line',
    JSON.stringify(lines()) === JSON.stringify(['File watch limit reached', 'Files checks the folder every few seconds instead.', 'To fix: close the program holding them, or raise the limit:', 'echo fs.inotify.max_user_watches=1048576 | sudo tee /etc/sysctl.d/90-inotify.conf && sudo sysctl --system']), JSON.stringify(lines()));

  await setState({ ...base, watching: { mode: 'polling', reason: 'limit-watches', setting: 'fs.inotify.max_user_watches', max: 558260, inUse: 557901, holder: { name: 'editor', count: 540112 } } });
  check('the numbers arrive in the open panel, on one line; the fix names the program; the command raises the limit in /etc/sysctl.d',
    JSON.stringify(lines()) === JSON.stringify(['File watch limit reached', 'Files checks the folder every few seconds instead.', 'Limit 558,260 · In use 557,901 · Most by editor (540,112)', 'To fix: close editor, or raise the limit:',
      'echo fs.inotify.max_user_watches=1116520 | sudo tee /etc/sysctl.d/90-inotify.conf && sudo sysctl --system'])
    && panel().querySelector('[data-testid="status-bar-files-watch-command"] code') !== null, JSON.stringify(lines()));
  check('the panel is short: nothing about excluding folders, administrators or what happens later', !/exclude|node_modules|administrator|Nothing else|within a minute|instead of at once/.test(panel().textContent) && panel().textContent.length < 330, String(panel().textContent.length));
  check('the command can be selected (the bar itself is not selectable)', /select-text/.test(panel().className));

  await act(async () => { document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await sleep(10); });
  const closedByEscape = panel() === null && !!item();
  await click(button());
  await click(panel().querySelector('button[aria-label="Close"]'));
  const closedByButton = panel() === null;
  await click(button());
  await click(button());
  check('Escape closes the panel, and so do its close button and a second click on the item; the item stays', closedByEscape && closedByButton && panel() === null && !!item());

  // recovery
  await click(button());
  await setState({ ...base, watching: EVENTS });
  check('watched again: the item and its open panel are gone', item() === null && panel() === null);

  // other limits, other words
  await setState({ ...base, watching: { mode: 'polling', reason: 'limit-instances', setting: 'fs.inotify.max_user_instances', max: 128, inUse: 128, holder: null } });
  await click(button());
  check('a later warning starts closed; the limit of inotify instances has its own numbers and command',
    /Limit 128 · In use 128/.test(panel().textContent) && !/Most by/.test(panel().textContent) && panel().querySelector('[data-testid="status-bar-files-watch-command"] code').textContent === 'echo fs.inotify.max_user_instances=1024 | sudo tee /etc/sysctl.d/90-inotify.conf && sudo sysctl --system', panel().textContent);

  // nothing wrong: quiet
  await setState({ ...base, watching: { ...OFF, mode: 'polling', reason: 'network' } });
  check('compared because the folder is on a network drive: no item (nothing is wrong)...', item() === null);
  check('...the hint under "Watch the folder" says it, in one sentence without numbers', words.filesWatchHint(current) === 'This folder is on a network or FUSE drive, which does not report changes made elsewhere: it is checked every few seconds.' && words.filesWatchWarning(current) === null);
  const limitState = { ...base, watching: { ...OFF, mode: 'polling', reason: 'limit-watches' } };
  check('the hint for a limit: "checked every few seconds", pointing at the status bar; none while watched', /checked every few seconds: this computer's limit of file watches is used up \(see the status bar\)/.test(words.filesWatchHint(limitState)) && words.filesWatchHint({ ...base, watching: EVENTS }) === '' && words.filesWatchHint(null) === '');
  check('the folder dialog shows that hint under its checkbox', /filesWatchHint\(current\)/.test(read('src/components/features/documents/storage/FolderDialog.jsx')));

  await setState({ ...limitState, visible: false });
  const hiddenShown = item();
  await setState({ ...limitState, watch: false });
  check('Files hidden, or "Watch the folder" off: no item', hiddenShown === null && item() === null);

  // the words, pure
  const small = words.filesWatchWarning({ ...base, watching: { mode: 'polling', reason: 'limit-watches', setting: 'fs.inotify.max_user_watches', max: 8192, inUse: null, holder: null } });
  check('a small limit is raised to what systems ship today, never just doubled', small.command.startsWith('echo fs.inotify.max_user_watches=1048576 ') && small.numbers === 'Limit 8,192' && small.fix === 'To fix: close the program holding them, or raise the limit:');
  const files = words.filesWatchWarning({ ...base, watching: { ...OFF, mode: 'polling', reason: 'limit-files' } });
  check('the limit of open files: no setting to raise, no command, no numbers', files.command === null && files.numbers === '' && files.fix === 'To fix: close programs you do not need.' && files.label === 'File watch limit reached');
  check('an unknown reason is not a warning', words.filesWatchWarning({ ...base, watching: { ...OFF, mode: 'polling', reason: 'something-new' } }) === null && words.filesWatchHint({ ...base, watching: { ...OFF, mode: 'polling', reason: 'something-new' } }) === 'Right now the folder is checked every few seconds.');
} catch (error) {
  loud();
  check(`the run completed (${error && error.stack})`, false);
} finally {
  loud();
  quiet();
  try { await act(async () => { root?.unmount(); }); } catch { /* unmounted */ }
  loud();
  fs.rmSync(WORKDIR, { recursive: true, force: true });   // the test's own temp directory
}
console.log(failed ? `\n${failed} check(s) FAILED` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
