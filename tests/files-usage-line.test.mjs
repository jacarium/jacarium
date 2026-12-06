/**
 * The line under "Folder:" in the Files menu on a server: what the user's own folder takes and how much room the
 * server's Files storage has left (src/components/features/documents/storage/FilesUsage.jsx, storageText.js
 * usageTone, the Meter of src/components/ui, src/storage/fsLibrary.js fsUsage).
 *
 *   jsdom, the REAL component, with a stand-in for what the runner answers (nothing leaves the process):
 *     - while the answer is on its way: "Measuring…";
 *     - room left: the user's own size, a bar of the STORAGE (not of the user), "x free of y", no colour;
 *     - 90% full and more: the warning colour and "Nearly full"; 98% and more: the error colour, "full", an alert;
 *     - a folder too big to walk in full says "more than";
 *     - no answer (the runner is away) and the desktop app (no such method): nothing is rendered;
 *     - it is read-only: no button, no input, no link;
 *   fsUsage(): the bridge's usage() when there is one, null without (the desktop's bridge) and when it fails;
 *   static: the menu shows it on a server only, in the folder's own line, with the shared Meter and status tokens;
 *     the server's bridge and the backend forward fs.usage; nothing sets a limit per user.
 *
 * Run: node tests/files-usage-line.test.mjs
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
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail ? ' | ' + String(detail).slice(0, 600) : ''}`); if (!ok) failed++; };
const read = (rel) => fs.readFileSync(path.join(REPO, rel), 'utf8');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------------------
// static
// ---------------------------------------------------------------------------
const sidebar = read('src/components/features/documents/storage/FilesSidebar.jsx');
check('the Files menu shows the line on a server only, inside the folder\'s own line', /data-testid="files-menu-folder-line">\s*<PathText path=\{fs\.root\}[^\n]*\n\s*\{fs\.remote && <FilesUsage load=\{storage\.usage\} \/>\}\s*<\/div>/.test(sidebar));
const component = read('src/components/features/documents/storage/FilesUsage.jsx');
check('it is built from the shared Meter and the status tokens: no colour of its own', /import \{ Meter \} from '\.\.\/\.\.\/\.\.\/ui'/.test(component) && /text-\(--status-danger-fg\)/.test(component) && /text-\(--status-warning-fg\)/.test(component) && !/#[0-9a-fA-F]{3,8}\b|rgb\(|style=/.test(component));
check('the Meter is a primitive of src/components/ui, coloured by the same tokens', /export function Meter\(/.test(read('src/components/ui/primitives.jsx')) && /role="meter"/.test(read('src/components/ui/primitives.jsx')));
check('the server\'s bridge and the backend forward fs.usage to the runner, which keeps the answer', /usage: \(\) => call\('fs\.usage'\)/.test(read('src/transport/serverBridge.js')) && /if channel == 'fs\.usage':\s*\n[^\n]*\n\s*return run\('fs\.usage'/.test(read('backend/server_files.py'))
  && /def op_fs_usage\(self, _a\):/.test(read('backend/runner/agent.py')) && /class FolderUsage:/.test(read('backend/runner/fslib.py')));
check('the desktop\'s bridge has no such method: nothing new there', !/usage/.test(read('electron/preload.cjs').split('fsLibrary: {')[1].split('},')[0]));
check('nothing sets a limit per user: no quota anywhere in the runner or the app', !/quota/i.test(read('backend/runner/agent.py') + read('backend/runner/supervisor.py') + read('backend/server_files.py') + component));

// ---------------------------------------------------------------------------
// jsdom
// ---------------------------------------------------------------------------
for (const dep of ['esbuild', 'jsdom']) { try { req.resolve(dep); } catch { console.log(`SKIP: ${dep} is not installed`); process.exit(failed ? 1 : 0); } }
const WORK = fs.mkdtempSync(path.join(os.tmpdir(), 'files-usage-line-'));
process.on('exit', () => { try { fs.rmSync(WORK, { recursive: true, force: true }); } catch { /* best effort */ } });
const { build } = await import(req.resolve('esbuild'));
const ENTRY = path.join(WORK, 'entry.mjs');
fs.writeFileSync(ENTRY, `
  export { default as FilesUsage } from '@worktree/src/components/features/documents/storage/FilesUsage.jsx';
  export * as text from '@worktree/src/components/features/documents/storage/storageText.js';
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
for (const k of ['window', 'document', 'navigator', 'HTMLElement', 'Element', 'Node', 'Event', 'MouseEvent', 'CustomEvent', 'MutationObserver', 'localStorage', 'getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame']) {
  try { Object.defineProperty(globalThis, k, { value: dom.window[k], configurable: true, writable: true }); } catch { /* a global Node keeps */ }
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const origErr = console.error; console.error = (...a) => { if (/Warning:|act\(/.test(String(a[0] ?? ''))) return; origErr(...a); };

const { FilesUsage, text, fsLibrary, React, createRoot, act } = createRequire(import.meta.url)(BUNDLE);
const { document } = dom.window;
const $ = (s) => document.querySelector(s);
const root = createRoot(document.getElementById('root'));
const mount = async (element) => { await act(async () => { root.render(null); }); await act(async () => { root.render(element); }); await act(async () => { await sleep(20); }); };
const GB = 1024 * 1024 * 1024;
const show = (answer) => mount(React.createElement(FilesUsage, { load: () => Promise.resolve(answer) }));

let release;
await act(async () => { root.render(React.createElement(FilesUsage, { load: () => new Promise((resolve) => { release = resolve; }) })); });
check('while the runner measures: "Measuring…"', $('[data-testid="files-usage"]')?.dataset.state === 'loading' && /Measuring/.test($('[data-testid="files-usage"]').textContent));
check('...in the room the answer will take, so the menu\'s rows do not move under the pointer when it comes', $('[data-testid="files-usage"]').classList.contains('min-h-11'));
await act(async () => { release({ used: 1.2 * GB, total: 20 * GB, free: 14.3 * GB, capped: false }); await sleep(20); });
check('room left: the user\'s own size', $('[data-testid="files-usage-own"]')?.textContent === 'Yours: 1.2 GB', $('#root').innerHTML);
check('...and the storage: "14.3 GB free of 20.0 GB on this server", in the menu\'s own colour', $('[data-testid="files-usage-free"]')?.textContent === '14.3 GB free of 20.0 GB on this server' && $('[data-testid="files-usage-free"]').className.trim() === '' && $('[data-testid="files-usage"]').dataset.state === 'neutral', $('#root').innerHTML);
const meter = () => $('[data-testid="files-usage-meter"]');
check('...the bar shows how full the STORAGE is (28%), not the user\'s share of it', meter()?.getAttribute('role') === 'meter' && meter().getAttribute('aria-valuenow') === '28' && meter().dataset.tone === 'neutral' && meter().firstChild.style.width === '28%' && !!meter().getAttribute('aria-label'), meter()?.outerHTML);
check('it is read-only: no button, no input, no link', !$('[data-testid="files-usage"]').querySelector('button, input, a, select'));

await show({ used: 3 * GB, total: 20 * GB, free: 1.9 * GB });
check('90% full and more: the warning colour, and "Nearly full"', $('[data-testid="files-usage"]').dataset.state === 'warning' && /^Nearly full: 1\.9 GB free of 20\.0 GB/.test($('[data-testid="files-usage-free"]').textContent)
  && /text-\(--status-warning-fg\)/.test($('[data-testid="files-usage-free"]').className) && meter().dataset.tone === 'warning' && /bg-\(--status-warning-fg\)/.test(meter().firstChild.className), $('#root').innerHTML);
await show({ used: 3 * GB, total: 20 * GB, free: 0.1 * GB });
check('98% and more: the error colour, "full", announced as an alert', $('[data-testid="files-usage"]').dataset.state === 'danger' && /^The Files storage is full: /.test($('[data-testid="files-usage-free"]').textContent)
  && /text-\(--status-danger-fg\)/.test($('[data-testid="files-usage-free"]').className) && $('[data-testid="files-usage-free"]').getAttribute('role') === 'alert' && meter().dataset.tone === 'danger' && meter().getAttribute('aria-valuenow') === '100', $('#root').innerHTML);
await show({ used: 0, total: 20 * GB, free: 0 });
check('...and with nothing left at all', $('[data-testid="files-usage"]').dataset.state === 'danger' && $('[data-testid="files-usage-own"]').textContent === 'Yours: 0 B' && /0 B free of 20\.0 GB/.test($('[data-testid="files-usage-free"]').textContent));
await show({ used: 900 * GB, total: 2000 * GB, free: 1000 * GB, capped: true });
check('a folder too big to walk in full: "more than"', $('[data-testid="files-usage-own"]').textContent === 'Yours: more than 900.0 GB');
await show({ used: 5 * 1024 * 1024, total: null, free: null });
check('the storage\'s size unknown: the user\'s own size alone, no bar', $('[data-testid="files-usage-own"]').textContent === 'Yours: 5.0 MB' && !meter() && !$('[data-testid="files-usage-free"]'));
await show(null);
check('no answer (the runner is away): nothing is rendered', !$('[data-testid="files-usage"]'));
await mount(React.createElement(FilesUsage, { load: () => Promise.reject(new Error('synthetic')) }));
check('...nor when asking fails', !$('[data-testid="files-usage"]'));
await mount(React.createElement(FilesUsage, {}));
check('...nor without anything to ask (the desktop app)', !$('[data-testid="files-usage"]'));

check('usageTone: the thresholds', text.usageTone(100, 11) === 'neutral' && text.usageTone(100, 10) === 'warning' && text.usageTone(100, 3) === 'warning' && text.usageTone(100, 2) === 'danger' && text.usageTone(0, 0) === 'neutral' && text.usageTone(null, null) === 'neutral');

// fsUsage(): through the bridge's usage(), when it has one
const bridge = (extra) => ({ state: async () => ({ ok: true, state: { root: 'Your folder on this server', visible: true, remote: true } }), list: async () => ({ ok: true }), read: async () => ({ ok: true }), write: async () => ({ ok: true }), onChanged: () => () => {}, onStateChanged: () => () => {}, ...extra });
dom.window.__JACARIUM_TEST_FS_LIBRARY = bridge({ usage: async () => ({ ok: true, usage: { used: 7, total: 100, free: 50 } }) });
check('fsUsage(): the bridge\'s answer', JSON.stringify(await fsLibrary.fsUsage()) === JSON.stringify({ used: 7, total: 100, free: 50 }));
dom.window.__JACARIUM_TEST_FS_LIBRARY = bridge({ usage: async () => ({ ok: false, code: 'runner-unavailable', message: 'synthetic' }) });
check('...null when the runner does not answer (never an error in the menu)', await fsLibrary.fsUsage() === null);
dom.window.__JACARIUM_TEST_FS_LIBRARY = bridge({});
check('...null with a bridge that has no usage(): the desktop app', await fsLibrary.fsUsage() === null);

// the menu opened again: the last answer of the same load() is up at once, and the new one replaces it
let again = 0; let hold;
const sameLoad = () => { again++; return again === 1 ? Promise.resolve({ used: 3 * GB, total: 100 * GB, free: 60 * GB }) : new Promise((resolve) => { hold = resolve; }); };
await mount(React.createElement(FilesUsage, { load: sameLoad }));
const firstText = $('[data-testid="files-usage"]').textContent;
await act(async () => { root.render(null); });
await act(async () => { root.render(React.createElement(FilesUsage, { load: sameLoad })); });
check('opened again: the last answer stays up while the new one is on its way (no "Measuring…", nothing changes size)', again === 2 && $('[data-testid="files-usage"]').dataset.state !== 'loading' && $('[data-testid="files-usage"]').textContent === firstText && /Yours: 3/.test(firstText), $('[data-testid="files-usage"]').textContent);
await act(async () => { hold({ used: 4 * GB, total: 100 * GB, free: 59 * GB }); await sleep(20); });
check('...and the new answer replaces it', /Yours: 4/.test($('[data-testid="files-usage-own"]').textContent), $('[data-testid="files-usage"]').textContent);

await act(async () => { root.render(null); });
console.log(failed ? `\n${failed} check(s) FAILED` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
