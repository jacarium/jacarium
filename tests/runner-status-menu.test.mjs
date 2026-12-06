/**
 * The runner's indicator in the Run panel (src/components/features/run/RunnerStatus.jsx): the state itself is
 * the control - a click on "Running" or "Stopped" opens the shared context menu of what the session offers.
 *
 * jsdom, the REAL component and the real session store, over a synthetic session bridge (nothing leaves the
 * process: no server, no runner, no container):
 *   - Running: no separate buttons; the label is a menu button (aria-haspopup, aria-expanded, a chevron) with
 *     the same text and colour as before; its menu has an accessible name and offers Terminate (the danger
 *     row) and Restart, not Start;
 *   - Terminate with something running asks first (the shared confirmation dialog): Cancel calls nothing,
 *     Terminate calls the session's stop - and with nothing running it stops without asking;
 *   - Restart asks first the same way (its own words), then calls the session's restart - and with nothing
 *     running it restarts without asking;
 *   - Stopped: the menu offers Start alone, and Start calls the session's start;
 *   - while an action is on its way the label says so ("Stopping…"), is disabled and opens nothing;
 *   - the keyboard: Arrow Down on the label opens the menu with the focus on its first row, the arrows move
 *     and wrap, Escape closes it and the label has the focus again (Enter and Space are the browser's click
 *     on a focused button: the label and the rows are real buttons); a click outside closes it;
 *   - Unavailable: not a button, no chevron, no menu; the tooltip says why;
 *   - the desktop app: no indicator at all;
 *   - the live connection blocked (LiveConnectionNotice, the Run panel's strip): nothing while the page is
 *     connected; when the bridge says `live-blocked` an alert says so in the shared notice strip, with the link
 *     to the self-hosting guide's section; `connected` takes it away; nothing on the desktop.
 *
 * Run: node tests/runner-status-menu.test.mjs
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
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

for (const dep of ['esbuild', 'jsdom']) { try { req.resolve(dep); } catch { console.log(`SKIP: ${dep} is not installed`); process.exit(0); } }
const WORK = fs.mkdtempSync(path.join(os.tmpdir(), 'runner-status-menu-'));
process.on('exit', () => { try { fs.rmSync(WORK, { recursive: true, force: true }); } catch { /* best effort */ } });
const { build } = await import(req.resolve('esbuild'));
const ENTRY = path.join(WORK, 'entry.mjs');
fs.writeFileSync(ENTRY, `
  export { default as RunnerStatus } from '@worktree/src/components/features/run/RunnerStatus.jsx';
  export { default as LiveConnectionNotice } from '@worktree/src/components/features/run/LiveConnectionNotice.jsx';
  export * as platform from '@worktree/src/utils/platform.js';
  export * as hostBridge from '@worktree/src/transport/hostBridge.js';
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

const { RunnerStatus, LiveConnectionNotice, platform, hostBridge, runnerSession, React, createRoot, act } = createRequire(import.meta.url)(BUNDLE);
const { document } = dom.window;
const $ = (s) => document.querySelector(s);
const root = createRoot(document.getElementById('root'));
const settle = async (ms = 60) => { await act(async () => { await sleep(ms); }); };
const mount = async () => { await act(async () => { root.render(React.createElement(React.Fragment, null, React.createElement(RunnerStatus, {}), React.createElement(LiveConnectionNotice, {}))); }); await settle(); };
const unmount = async () => { await act(async () => { root.render(null); }); };
const click = async (el) => { await act(async () => { el.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true })); await sleep(40); }); };
const key = async (el, name) => { await act(async () => { el.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true })); await sleep(40); }); };

/** A synthetic session of a synthetic user: what the server would answer, and what was asked of it. */
function fakeSession(first) {
  const calls = [];
  let session = { reason: '', hint: '', ...first };
  let live = 'connecting';
  const changed = new Set();
  let hold = null;   // what the next action waits for (to look at the indicator while it is on its way)
  const answer = () => ({ ok: true, session: { ...session } });
  const action = (name, after) => async () => { calls.push(name); if (hold) await hold; session = { ...session, ...after }; return answer(); };
  return {
    calls,
    holdNext() { let release; hold = new Promise((r) => { release = r; }); return () => { hold = null; release(); }; },
    bridge: {
      status: async () => answer(),
      start: action('start', { state: 'running', runs: 0, terminals: 0 }),
      stop: action('stop', { state: 'stopped', runs: 0, terminals: 0 }),
      restart: action('restart', { state: 'running', runs: 0, terminals: 0 }),
      overview: async () => ({ ok: false }),
      live: () => live,
      onChanged: (fn) => { changed.add(fn); return () => changed.delete(fn); },
    },
    /** What the server's bridge says about the page's live connection (src/transport/serverBridge.js). */
    tell(state) { live = state === 'live-blocked' ? 'blocked' : state === 'connected' ? 'connected' : live; for (const fn of changed) fn({ state }); },
  };
}
const SERVER = { authMode: 'accounts', capabilities: { settings: true, sync: true, serverFiles: { enabled: true } }, auth: { mode: 'accounts', setupRequired: false, user: { id: 'u1', username: 'synthetic', role: 'user' }, admin: false } };
/** The page as it starts - a self-hosted server with this session, or the desktop app - with the indicator mounted. */
async function world({ desktop = false, session = null } = {}) {
  await unmount();
  dom.window.electronAPI = desktop ? { isElectron: true } : undefined;
  capabilities = desktop ? null : SERVER;
  platform.__resetPlatformForTests();
  hostBridge.installServerBridge(session ? { fsLibrary: null, run: null, terminal: null, session: session.bridge } : null);
  runnerSession.resetRunnerSessionForTests();
  await platform.initializePlatform();
  await mount();
}
const box = () => $('[data-testid="runner-status"]');
const label = () => $('[data-testid="runner-status-label"]');
const menu = () => $('[data-testid="runner-menu"]');
const rows = () => (menu() ? [...menu().querySelectorAll('[role="menuitem"]')] : []);
const items = () => rows().map((el) => el.querySelector('span.block').textContent).join();
const dot = () => label().querySelector('.rounded-full').className;
const words = () => label().querySelector('span').className;

// ---- Running ---------------------------------------------------------------------------------------------------------
let fake = fakeSession({ state: 'running', runs: 1, terminals: 2 });
await world({ session: fake });
check('Running: the indicator shows the state and the count, in the state\'s own colour', box()?.getAttribute('data-runner-status') === 'running' && label().textContent === 'Runner: Running (3)' && /bg-status-success/.test(dot()) && words() === 'text-xs font-medium text-status-success', label()?.outerHTML);
check('...no separate buttons beside it', box().querySelectorAll('button').length === 1 && !$('[data-testid="runner-stop"]') && !$('[data-testid="runner-restart"]') && !$('[data-testid="runner-start"]'));
check('...the label is the control: a menu button, closed, with a chevron, named with the state and what runs',
  label().tagName === 'BUTTON' && label().type === 'button' && !label().disabled && label().getAttribute('aria-haspopup') === 'menu' && label().getAttribute('aria-expanded') === 'false' && !!label().querySelector('svg[aria-hidden="true"]')
  && /^Runner: Running \(3\)\. .*1 program and 2 terminals of yours.*Terminate ends them\.$/.test(label().getAttribute('aria-label')) && label().getAttribute('aria-label') === `Runner: Running (3). ${label().getAttribute('title')}`, label().getAttribute('aria-label'));
await click(label());
check('a click opens the shared context menu, with an accessible name', !!menu() && menu().getAttribute('role') === 'menu' && menu().getAttribute('aria-label') === 'Your session in the runner' && /sc-context-menu/.test(menu().className) && label().getAttribute('aria-expanded') === 'true', menu()?.outerHTML);
check('...which offers Terminate and Restart, not Start', items() === 'Terminate,Restart', items());
check('...Terminate in the menu\'s danger style, Restart not', /text-\(--chart-bad\)/.test($('[data-testid="runner-menu-terminate"]').className) && !/chart-bad/.test($('[data-testid="runner-menu-restart"]').className));
check('...and the first row has the focus', document.activeElement === $('[data-testid="runner-menu-terminate"]'));
await click(label());
check('a second click on the label closes it', !menu() && label().getAttribute('aria-expanded') === 'false');

// ---- Terminate asks first ----------------------------------------------------------------------------------------------
await click(label());
await click($('[data-testid="runner-menu-terminate"]'));
const dialog = $('[data-testid="confirmation-modal"]');
check('Terminate with something running: the menu closes and the shared confirmation dialog asks, naming what ends', !menu() && !!dialog && /Terminate your session\?/.test(dialog.textContent) && /1 program and 2 terminals of yours/.test(dialog.textContent) && $('[data-testid="confirm-ok"]').textContent === 'Terminate' && fake.calls.length === 0, dialog?.textContent);
await click($('[data-testid="confirm-cancel"]'));
check('...Cancel calls nothing and the session stays Running', !$('[data-testid="confirmation-modal"]') && fake.calls.length === 0 && box().getAttribute('data-runner-status') === 'running');
await click(label());
await click($('[data-testid="runner-menu-terminate"]'));
let release = fake.holdNext();
await click($('[data-testid="confirm-ok"]'));
check('...Terminate calls the session\'s stop, once, and nothing else', fake.calls.join() === 'stop', fake.calls.join());
check('while it stops: the label says "Stopping…" in the same colour, is disabled, and the state is still Running', label().textContent === 'Runner: Stopping…' && label().disabled === true && /text-status-success/.test(words()) && box().getAttribute('data-runner-busy') === 'stop' && box().getAttribute('data-runner-status') === 'running', label().outerHTML);
await click(label());
await key(label(), 'ArrowDown');
check('...and it opens nothing, by a click or by the keyboard', !menu());
release();
await settle();
check('then: Stopped, said politely, and no menu opened by itself', !menu() && label().getAttribute('aria-expanded') === 'false' && box().getAttribute('data-runner-status') === 'stopped' && label().textContent === 'Runner: Stopped' && !label().disabled && !box().hasAttribute('data-runner-busy') && $('[data-testid="runner-status-announcement"]').textContent === 'Runner: Stopped' && $('[data-testid="runner-status-announcement"]').getAttribute('aria-live') === 'polite', label().outerHTML);

// ---- Stopped -----------------------------------------------------------------------------------------------------------
check('Stopped: the same pattern - a menu button in the state\'s own colour, no separate button', label().tagName === 'BUTTON' && label().getAttribute('aria-haspopup') === 'menu' && /bg-status-warning/.test(dot()) && /text-status-warning/.test(words()) && box().querySelectorAll('button').length === 1);
await click(label());
check('...its menu offers Start alone', items() === 'Start', items());
release = fake.holdNext();
await click($('[data-testid="runner-menu-start"]'));
check('Start calls the session\'s start, without asking; the label says "Starting…"', fake.calls.join() === 'stop,start' && !$('[data-testid="confirmation-modal"]') && label().textContent === 'Runner: Starting…' && label().disabled === true, `${fake.calls.join()} ${label().textContent}`);
release();
await settle();
check('then: Running, with nothing in it', box().getAttribute('data-runner-status') === 'running' && label().textContent === 'Runner: Running' && box().getAttribute('data-runner-count') === '0');

// ---- nothing running: Terminate has nothing to ask about -----------------------------------------------------------------
await click(label());
await click($('[data-testid="runner-menu-terminate"]'));
await settle();
check('Terminate with nothing running stops without asking', !$('[data-testid="confirmation-modal"]') && fake.calls.join() === 'stop,start,stop' && box().getAttribute('data-runner-status') === 'stopped', fake.calls.join());

// ---- Restart, and the keyboard -------------------------------------------------------------------------------------------
fake = fakeSession({ state: 'running', runs: 0, terminals: 1 });
await world({ session: fake });
label().focus();
await key(label(), 'ArrowDown');
check('keyboard: Arrow Down on the label opens the menu, the focus on its first row', !!menu() && document.activeElement === $('[data-testid="runner-menu-terminate"]'));
await key(document.activeElement, 'ArrowDown');
const second = document.activeElement === $('[data-testid="runner-menu-restart"]');
await key(document.activeElement, 'ArrowDown');
const wrapped = document.activeElement === $('[data-testid="runner-menu-terminate"]');
await key(document.activeElement, 'ArrowUp');
check('...Arrow Down and Arrow Up move between the rows, and wrap', second && wrapped && document.activeElement === $('[data-testid="runner-menu-restart"]'));
await key(document.activeElement, 'Escape');
check('...Escape closes the menu, calls nothing, and the label has the focus again', !menu() && fake.calls.length === 0 && document.activeElement === label() && label().getAttribute('aria-expanded') === 'false');
// (Enter and Space on a focused <button> are the browser's own click: the label and the rows are real buttons)
await click(label());
await key(document.activeElement, 'End');
check('...the rows are real buttons (Enter / Space activate them), and End goes to the last', document.activeElement === $('[data-testid="runner-menu-restart"]') && rows().length === 2 && rows().every((el) => el.tagName === 'BUTTON' && !el.disabled));
await click(document.activeElement);
const ask = $('[data-testid="confirmation-modal"]');
check('Restart with something running: the menu closes and the shared confirmation dialog asks, in its own words', !menu() && !!ask && /Restart your session\?/.test(ask.textContent) && /This ends 0 programs and 1 terminal of yours on the server\. What they have not saved is lost\./.test(ask.textContent) && $('[data-testid="confirm-ok"]').textContent === 'Restart' && fake.calls.length === 0, ask?.textContent);
await click($('[data-testid="confirm-cancel"]'));
check('...Cancel calls nothing and the session stays Running', !$('[data-testid="confirmation-modal"]') && fake.calls.length === 0 && box().getAttribute('data-runner-status') === 'running' && box().getAttribute('data-runner-count') === '1');
await click(label());
await click($('[data-testid="runner-menu-restart"]'));
release = fake.holdNext();
await click($('[data-testid="confirm-ok"]'));
check('...Restart calls the session\'s restart, once, and nothing else; the label says "Restarting…"', fake.calls.join() === 'restart' && !$('[data-testid="confirmation-modal"]') && !menu() && label().textContent === 'Runner: Restarting…' && label().disabled === true, `${fake.calls.join()} ${label().textContent}`);
release();
await settle();
check('then: Running and fresh', box().getAttribute('data-runner-status') === 'running' && box().getAttribute('data-runner-count') === '0' && !label().disabled);
await click(label());
await click($('[data-testid="runner-menu-restart"]'));
await settle();
check('Restart with nothing running restarts without asking', !$('[data-testid="confirmation-modal"]') && fake.calls.join() === 'restart,restart' && box().getAttribute('data-runner-status') === 'running', fake.calls.join());
await click(label());
const wasOpen = !!menu();
await act(async () => { document.body.dispatchEvent(new dom.window.MouseEvent('mousedown', { bubbles: true })); await sleep(40); });
check('a click outside closes the menu and calls nothing', wasOpen && !menu() && fake.calls.join() === 'restart,restart');

// ---- Unavailable -------------------------------------------------------------------------------------------------------
const REASON = 'The runner of this server is not reachable (synthetic).';
fake = fakeSession({ state: 'unavailable', runs: 0, terminals: 0, reason: REASON });
await world({ session: fake });
check('Unavailable: the state in its own colour, with the reason as its tooltip', box().getAttribute('data-runner-status') === 'unavailable' && label().textContent === 'Runner: Unavailable' && /text-status-danger/.test(words()) && label().getAttribute('title').startsWith(`${REASON} Nothing is run anywhere else.`), label().outerHTML);
check('...not a button: no chevron, nothing to open, nothing offered', label().tagName === 'SPAN' && !label().querySelector('svg') && !label().hasAttribute('aria-haspopup') && box().querySelectorAll('button').length === 0);
await click(label());
await key(label(), 'ArrowDown');
check('...and a click or a key on it opens nothing and calls nothing', !menu() && fake.calls.length === 0);

// ---- the live connection ---------------------------------------------------------------------------------------------------
const notice = () => $('[data-testid="live-connection-blocked"]');
fake = fakeSession({ state: 'running', runs: 0, terminals: 1 });
await world({ session: fake });
check('the live connection: nothing is said while the page connects or is connected', !notice());
await act(async () => { fake.tell('live-blocked'); await sleep(40); });
check('...blocked: the Run panel says so, as an alert in the shared notice strip', !!notice() && notice().getAttribute('role') === 'alert' && notice().getAttribute('data-tone') === 'warning' && /^Live connection blocked: what your programs and terminals print cannot reach this page\./.test(notice().textContent), notice()?.outerHTML);
check('...with what may be wrong and where the guide says what to do', /may not trust this server's certificate, or a proxy in front of the server/.test(notice().textContent) && notice().querySelector('button.sc-btn-link')?.textContent === 'When the live connection is blocked' && / in the self-hosting guide\.$/.test(notice().textContent), notice()?.outerHTML);
check('...the runner\'s own indicator stays what it is', label().textContent === 'Runner: Running (1)');
await act(async () => { fake.tell('connected'); await sleep(40); });
check('...connected: the notice is gone', !notice());

// ---- the desktop app -----------------------------------------------------------------------------------------------------
await world({ desktop: true });
check('the desktop app: no indicator, no menu button', !box() && !label() && document.getElementById('root').innerHTML === '');
await world({ desktop: true, session: fakeSession({ state: 'running', runs: 1, terminals: 1 }) });
check('...even with a session bridge installed (it runs locally)', !box() && !notice());
await unmount();
check('no request left the page except the stubbed /api/capabilities', requests.every((u) => u === 'http://backend.invalid/api/capabilities'), [...new Set(requests)].join(', '));

console.log(failed ? `\n${failed} check(s) FAILED` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
