/**
 * What the app says when Files (and with it the Run panel, the terminals and the Run buttons) is not offered:
 * the truth for where it runs, and what the reader can do about it (src/utils/filesAvailability.js,
 * ViewMenu.jsx, InterpretersSettings.jsx, RunnerStatus.jsx, TerminalView.jsx, src/storage/fsLibrary.js).
 *
 *   static: the old wording ("only available in the desktop app, or on a self-hosted server that provides
 *     them") is gone from src/, nothing builds Files' wording with desktopOnly(), and the 4.6.0 changelog entry
 *     (history) is untouched;
 *   jsdom, the REAL View menu, with the backend's /api/capabilities answer stubbed (nothing leaves the process):
 *     - a self-hosted server with accounts, Files off: the command an administrator turns it on with - the
 *       SAME sentence for an administrator and for anyone else (they can tell the administrator what to do);
 *     - a server without sign-in (--auth-mode none): Files needs accounts;
 *     - a browser with no such server (no backend, or the desktop's own app-token backend): where Files exists;
 *     - the server offers Files but the page has no bridge: reload;
 *     - Files on, the runner unreachable: the row is ENABLED, and the Run panel's indicator says what to do,
 *       with the command, to everyone;
 *     - the desktop app: the row is enabled, with no hint (unchanged);
 *   and the same reason in Settings > Interpreters (with the command in the code font and a link to the guide)
 *   and in the library's own error.
 *
 * Run: node tests/files-availability-wording.test.mjs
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
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${detail ? ' | ' + String(detail).slice(0, 500) : ''}`); if (!ok) failed++; };
const read = (rel) => fs.readFileSync(path.join(REPO, rel), 'utf8');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------------------
// static
// ---------------------------------------------------------------------------
const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : /\.(jsx?|json)$/.test(e.name) ? [path.join(dir, e.name)] : []));
const sources = walk(path.join(REPO, 'src')).filter((f) => !f.includes(`${path.sep}whats-new${path.sep}`));
const stale = sources.filter((f) => /self-hosted server that provides them|Markdown files in a folder'\)|whose administrator enabled (them|it)\.'|Running files is part of the desktop app/.test(fs.readFileSync(f, 'utf8'))).map((f) => path.relative(REPO, f));
check('src/: the old "desktop app only" wording for Files and running files is gone', stale.length === 0, stale.join(', '));
const viewMenu = read('src/components/features/documents/storage/ViewMenu.jsx');
check('ViewMenu: the disabled row\'s tooltip and hint are filesUnavailable().text, not desktopOnly()', /filesUnavailable\(\)\.text/.test(viewMenu) && /disabled: true, title: why, hint: why/.test(viewMenu) && !/desktopOnly/.test(viewMenu));
check('the terminal tab: on a server it says the runner is away and what to do, not "Run still works"', /hostKind\(\) === 'server'\s*\? <Note tone="warning">\{reason \|\| 'The server\\'s runner is not reachable\.'\} <FilesUnavailableText reason=\{runnerUnavailableHint\(\)\} \/><\/Note>/.test(read('src/components/features/run/TerminalView.jsx')));
check('the 4.6.0 changelog entry is history: unchanged', /beside Documents and Templates in the sidebar \(desktop app only, not synced\)/.test(read('src/whats-new/versions/v4.6.0.js')));

// ---------------------------------------------------------------------------
// jsdom
// ---------------------------------------------------------------------------
for (const dep of ['esbuild', 'jsdom']) { try { req.resolve(dep); } catch { console.log(`SKIP: ${dep} is not installed`); process.exit(failed ? 1 : 0); } }
const WORK = fs.mkdtempSync(path.join(os.tmpdir(), 'files-availability-'));
process.on('exit', () => { try { fs.rmSync(WORK, { recursive: true, force: true }); } catch { /* best effort */ } });
const { build } = await import(req.resolve('esbuild'));
const ENTRY = path.join(WORK, 'entry.mjs');
fs.writeFileSync(ENTRY, `
  export { default as ViewMenu } from '@worktree/src/components/features/documents/storage/ViewMenu.jsx';
  export { default as InterpretersSettings } from '@worktree/src/components/common/modals/settings/InterpretersSettings.jsx';
  export { default as RunnerStatus } from '@worktree/src/components/features/run/RunnerStatus.jsx';
  export * as platform from '@worktree/src/utils/platform.js';
  export * as availability from '@worktree/src/utils/filesAvailability.js';
  export * as hostBridge from '@worktree/src/transport/hostBridge.js';
  export * as fsLibrary from '@worktree/src/storage/fsLibrary.js';
  export * as runnerSession from '@worktree/src/utils/runnerSession.js';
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
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
globalThis.__JACARIUM_BACKEND_URL = 'http://backend.invalid';   // (never reached: fetch is the stub below)

// the backend's answer for the page (null: there is no backend)
let capabilities = null;
const requests = [];
const json = (body, status = 200) => ({ ok: status < 300, status, json: async () => body, text: async () => JSON.stringify(body), headers: { get: () => 'application/json' } });
const stubFetch = async (url) => { requests.push(String(url)); if (/\/api\/capabilities/.test(String(url))) { if (!capabilities) throw new TypeError('no backend'); return json(capabilities); } return json({ error: 'not mocked' }, 404); };
Object.defineProperty(globalThis, 'fetch', { value: stubFetch, configurable: true, writable: true }); dom.window.fetch = stubFetch;
const origErr = console.error; console.error = (...a) => { if (/Warning:|act\(|not mocked/.test(String(a[0] ?? ''))) return; origErr(...a); };

const { ViewMenu, InterpretersSettings, RunnerStatus, platform, availability, hostBridge, fsLibrary, runnerSession, React, createRoot, act } = createRequire(import.meta.url)(BUNDLE);
const { document } = dom.window;
const $ = (s) => document.querySelector(s);
const root = createRoot(document.getElementById('root'));
const mount = async (element) => { await act(async () => { root.render(element); }); await act(async () => { await sleep(40); }); };
const unmount = async () => { await act(async () => { root.render(null); }); };
const click = async (el) => { await act(async () => { el.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true })); await sleep(40); }); };

const accounts = (admin, serverFiles) => ({ authMode: 'accounts', capabilities: { settings: true, sync: true, serverFiles }, auth: { mode: 'accounts', setupRequired: false, user: { id: 'u1', username: 'synthetic', role: admin ? 'admin' : 'user' }, admin } });
/** The page as it starts: the desktop bridge or not, the backend's answer, the server's bridge or not. */
async function world({ desktop = false, caps = null, bridge = null } = {}) {
  dom.window.electronAPI = desktop ? { isElectron: true, fsLibrary: FS_BRIDGE } : undefined;
  capabilities = caps;
  platform.__resetPlatformForTests();
  hostBridge.installServerBridge(bridge);
  runnerSession.resetRunnerSessionForTests();
  await platform.initializePlatform();
}
const FS_BRIDGE = Object.fromEntries(['state', 'list', 'read', 'write', 'onChanged', 'onStateChanged'].map((m) => [m, async () => ({ ok: true })]));
/** The View submenu's Files row, with the real answer to "is there a File System library here?". */
async function filesRow() {
  const toggled = [];
  const view = { documents: true, files: false, templates: false, filesAvailable: fsLibrary.isFsLibraryAvailable(), toggle: (s) => toggled.push(s) };
  await mount(React.createElement(ViewMenu, { view }));
  await click($('[data-testid="view-menu"]'));
  const el = $('[data-testid="view-menu-files"]');
  const row = el ? { disabled: el.disabled, ariaDisabled: el.getAttribute('aria-disabled'), title: el.getAttribute('title'), text: el.textContent } : null;
  if (el) await click(el);
  await unmount();
  return { ...row, toggled };
}
const says = (row, sentence) => !!row && row.disabled === true && row.ariaDisabled === 'true' && row.title === sentence && row.text === `Files${sentence}` && row.toggled.length === 0;

const OFF = 'Files is turned off on this server. An administrator can turn it on with "jacarium-server files on" on the server.';
const OPEN = 'Files needs accounts, and this server runs without sign-in (--auth-mode none), so it cannot be turned on here.';
const ELSEWHERE = 'Files is available in the desktop app, or on a self-hosted server with Files turned on.';
const FAILED = 'Files could not start on this page. Reload the page to try again.';

// ---- a self-hosted server, Files off -------------------------------------------------------------------------------
let row;
for (const admin of [true, false]) {
  const who = admin ? 'an administrator' : 'not an administrator';
  await world({ caps: accounts(admin, { enabled: false }) });
  row = await filesRow();
  check(`server, Files off, ${who}: the row is disabled and names the command an administrator turns it on with`, says(row, OFF) && availability.filesUnavailable().kind === 'off' && availability.filesUnavailable().command === 'jacarium-server files on', JSON.stringify(row));
  check(`...with the self-hosting guide's section for it (${who})`, availability.filesUnavailable().doc === 'https://github.com/jacarium/jacarium/blob/main/docs/SELF_HOSTING.md#files-and-running-code' && /^### Files and running code$/m.test(read('docs/SELF_HOSTING.md')));
  await mount(React.createElement(InterpretersSettings, {}));
  const note = $('[data-testid="interpreters-unavailable"]');
  check(`Settings > Interpreters says the same (${who}): the command in the code font, a link to the guide`, !!note && note.textContent.startsWith('Files is turned off on this server. An administrator can turn it on with jacarium-server files on on the server. See Files and running code in the self-hosting guide.') && note.querySelector('code')?.textContent === 'jacarium-server files on' && !/desktop app/.test(note.textContent), note && note.textContent);
  await unmount();
  const thrown = await fsLibrary.chooseFsFolder().then(() => null, (e) => e);
  check(`the library's own error says the same (${who})`, !!thrown && thrown.code === 'unavailable' && thrown.message === OFF, thrown && thrown.message);
}

// ---- a server without sign-in ---------------------------------------------------------------------------------------
await world({ caps: { authMode: 'none', capabilities: { settings: true, sync: false }, auth: { mode: 'none' } } });
row = await filesRow();
check('server in open mode (--auth-mode none): Files needs accounts and cannot be turned on there', says(row, OPEN) && availability.filesUnavailable().kind === 'open', JSON.stringify(row));

// ---- no such server -------------------------------------------------------------------------------------------------
await world({ caps: null });
row = await filesRow();
check('a browser with no backend: where Files exists', says(row, ELSEWHERE) && availability.filesUnavailable().kind === 'elsewhere', JSON.stringify(row));
await world({ caps: { authMode: 'app-token', capabilities: { settings: true, sync: false }, auth: { mode: 'app-token' } } });
row = await filesRow();
check('a browser on a backend that cannot have Files (app-token): the same', says(row, ELSEWHERE), JSON.stringify(row));
check('no sentence says "only available in the desktop app"', [OFF, OPEN, ELSEWHERE, FAILED].every((s) => !/only available in the desktop app|self-hosted server that provides/.test(s)));

// ---- the server offers Files, the page has no bridge ----------------------------------------------------------------
await world({ caps: accounts(true, { enabled: true }) });
row = await filesRow();
check('Files on but the page could not start it: reload', says(row, FAILED) && availability.filesUnavailable().kind === 'failed', JSON.stringify(row));

// ---- Files on, the runner unreachable -------------------------------------------------------------------------------
const REASON = 'The runner of this server is not reachable (synthetic).';
const sessionBridge = { status: async () => ({ ok: true, session: { state: 'unavailable', runs: 0, terminals: 0, reason: REASON, hint: 'a hint of the server' } }), start: async () => ({ ok: false }), stop: async () => ({ ok: false }), restart: async () => ({ ok: false }), overview: async () => ({ ok: false }), onChanged: () => () => {} };
const serverBridge = { fsLibrary: FS_BRIDGE, run: null, terminal: null, session: sessionBridge };
for (const admin of [true, false]) {
  await world({ caps: accounts(admin, { enabled: true }), bridge: serverBridge });
  row = await filesRow();
  check(`Files on, the runner away (${admin ? 'an administrator' : 'a user'}): the Files row is ENABLED, with no hint, and toggles`, !!row && row.disabled === false && !row.title && row.text === 'Files' && row.toggled.join() === 'files' && availability.filesUnavailable().kind === null, JSON.stringify(row));
  await mount(React.createElement(RunnerStatus, {}));
  await act(async () => { await sleep(60); });
  const label = $('[data-testid="runner-status-label"]');
  const title = label ? label.getAttribute('title') : '';
  const expected = `${REASON} Nothing is run anywhere else. The runner is not running. An administrator can find out why, and how to start it, with "jacarium-server doctor" on the server.`;
  check(`...and the Run panel's indicator names the command that explains it, for ${admin ? 'an administrator' : 'a user'} alike`, $('[data-testid="runner-status"]')?.getAttribute('data-runner-status') === 'unavailable' && title === expected && (label.getAttribute('aria-label') || '').endsWith(expected), title);
  await unmount();
}

// ---- the desktop app: unchanged ---------------------------------------------------------------------------------------
await world({ desktop: true });
row = await filesRow();
check('the desktop app: the Files row is enabled with no hint, and nothing is asked of a backend', !!row && row.disabled === false && !row.title && row.text === 'Files' && row.toggled.join() === 'files' && availability.filesUnavailable().kind === null && availability.filesUnavailable().text === '', JSON.stringify(row));
check('desktopOnly() itself is unchanged (PDF export, WHOIS, the env settings)', platform.desktopOnly('PDF export') === 'PDF export is only available in the desktop app');
check('no request left the page except the stubbed /api/capabilities', requests.every((u) => u === 'http://backend.invalid/api/capabilities'), [...new Set(requests)].join(', '));

console.log(failed ? `\n${failed} check(s) FAILED` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
