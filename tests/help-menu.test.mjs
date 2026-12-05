/**
 * The desktop app's Help menu: Give Feedback and Check for Updates...
 * (electron/help-menu.cjs, electron/main.cjs, electron/preload.cjs,
 * electron/update-check.cjs, src/components/UpdateAvailable.jsx).
 *
 * Hermetic: no GitHub request (a fake fetch), no browser (a fake
 * shell.openExternal), no Electron (fake windows and a fake dialog), a
 * throwaway store file.
 *
 *   Give Feedback: opens https://github.com/jacarium/jacarium/issues with
 *     shell.openExternal and nothing else; any other address is refused; no
 *     dialog unless the browser cannot be opened, and then no e-mail in it;
 *     package.json's author has a name and a url and no e-mail, the Linux
 *     packages get their maintainer from build.linux.maintainer, and
 *     nothing the app shows carries the placeholder address;
 *   the menu: What's New, Check for Updates..., Give Feedback, a separator,
 *     the version; each click calls its action; main.cjs builds Help from
 *     it and hands the manual check the main window, the dialog and the
 *     checker;
 *   Check for Updates... in the main process: the main window in front is
 *     told ('check-for-updates') and confirms that it heard; a second click
 *     before it has confirmed sends nothing more; a window that never
 *     confirms gets the native dialog after the wait; no window, another window in
 *     front or a loading page: the native dialog at once - "available"
 *     (with the download opened on the first button), "latest version" or
 *     "Could not check" with the reason; two native clicks make one check;
 *   the check itself: 4.6.0 against 4.7.0 is an update, drafts and
 *     pre-releases are not, the manual check runs with the automatic one
 *     off, two calls share one request, a 403 with the rate limit used up
 *     and a 429 say so, a timeout says so;
 *   jsdom, the REAL UpdateAvailable (no NotificationProvider around it):
 *     the event shows "Checking for updates..." at once, a second event
 *     makes no second request, then "You have the latest version" / "Could
 *     not check for updates" with the reason and Try again / the release
 *     window (also for a skipped version).
 *
 * Run: node tests/help-menu.test.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire, isBuiltin } from 'node:module';

const here = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(here, '..');
const req = createRequire(path.join(REPO, 'package.json'));
const hm = req('./electron/help-menu.cjs');
const uc = req('./electron/update-check.cjs');
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail !== '' ? ' | ' + String(detail).slice(0, 500) : ''}`); if (!ok) failed++; };
const read = (rel) => fs.readFileSync(path.join(REPO, rel), 'utf8');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const WORK = fs.mkdtempSync(path.join(os.tmpdir(), 'help-menu-'));
const ISSUES = 'https://github.com/jacarium/jacarium/issues';

// ---------------------------------------------------------------------------
// Give Feedback
// ---------------------------------------------------------------------------
{
  const opened = []; const dialogs = [];
  const shell = { openExternal: async (url) => { opened.push(url); } };
  const dialog = { showMessageBox: async (options) => { dialogs.push(options); return { response: 0 }; } };
  const r = await hm.giveFeedback({ shell, dialog });
  check('Give Feedback opens the GitHub issues page in the browser, once, with no dialog', hm.FEEDBACK_URL === ISSUES && opened.length === 1 && opened[0] === ISSUES && dialogs.length === 0 && r.opened === true, JSON.stringify({ opened, dialogs }));
  for (const bad of ['http://github.com/jacarium/jacarium/issues', `${ISSUES}/../../../evil`, `${ISSUES}?x=1`, 'https://github.com.evil.test/jacarium/jacarium/issues', 'file:///etc/passwd', 'mailto:someone@example.test', '', null]) {
    await hm.giveFeedback({ shell, dialog, url: bad });
  }
  check('...and only that exact https address ever reaches shell.openExternal', opened.length === 1 && hm.isFeedbackUrl(ISSUES) && !hm.isFeedbackUrl(`${ISSUES}/`), JSON.stringify(opened));
  const failing = { openExternal: async () => { throw new Error('no browser'); } };
  const r2 = await hm.giveFeedback({ shell: failing, dialog });
  check('the browser cannot be opened: a dialog with the address to copy, and no e-mail in it', r2.opened === false && dialogs.length === 1 && dialogs[0].detail.includes(ISSUES) && !/@|mail/i.test(JSON.stringify(dialogs[0])), JSON.stringify(dialogs));
  const r3 = await hm.giveFeedback({ shell: failing, dialog: { showMessageBox: async () => { throw new Error('no display'); } } });
  check('...and it never throws', r3.opened === false);
}
const pkg = JSON.parse(read('package.json'));
check('package.json: the author is a name and a url, no e-mail', pkg.author.name === 'Robin Cernin' && /^https:\/\/github\.com\//.test(pkg.author.url) && !('email' in pkg.author), JSON.stringify(pkg.author));
check('package.json: the .deb / .rpm maintainer is set explicitly (electron-builder needs author.email otherwise) and is no address', pkg.build.linux.maintainer === 'Robin Cernin');
const mainSrc = read('electron/main.cjs');
check('main.cjs no longer reads the contact from package.json, and shows no e-mail in the Help menu', !/package\.json'\)\.author/.test(mainSrc) && !/author\.email|Email:/.test(mainSrc));
{
  // what the user can be shown: the app's own sources and metadata (a tool's sample text is not a contact)
  const hits = [];
  const walk = (dir) => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); if (e.isDirectory()) walk(p); else if (/\.(jsx?|cjs|mjs|html|json|xml|desktop)$/.test(e.name) && fs.readFileSync(p, 'utf8').includes('support@example.com')) hits.push(path.relative(REPO, p)); } };
  walk(path.join(REPO, 'src')); walk(path.join(REPO, 'electron'));
  for (const f of ['package.json', 'index.html', 'com.jacarium.app.metainfo.xml', 'com.jacarium.app.desktop', 'vite.config.js']) if (fs.existsSync(path.join(REPO, f)) && read(f).includes('support@example.com')) hits.push(f);
  check('the placeholder address is nowhere the app shows it (only the Regex tool\'s sample text has it)', hits.join() === 'src/components/features/tools/RegexValidatorTool.jsx', hits.join());
}

// ---------------------------------------------------------------------------
// the menu
// ---------------------------------------------------------------------------
{
  const calls = [];
  const items = hm.helpMenuItems({ version: '4.6.0', showWhatsNew: () => calls.push('new'), checkForUpdates: () => calls.push('check'), giveFeedback: () => calls.push('feedback') });
  check('the Help items: What\'s New, Check for Updates..., Give Feedback, a separator, the version (disabled)', items.map((i) => i.label || i.type).join('|') === 'What\'s New|Check for Updates...|Give Feedback|separator|Version 4.6.0' && items[4].enabled === false, items.map((i) => i.label || i.type).join('|'));
  for (const i of items) if (i.click) i.click();
  check('...each click calls its action', calls.join() === 'new,check,feedback', calls.join());
}
check('main.cjs builds Help from helpMenuItems: the check goes to the manual check, feedback to giveFeedback with shell and dialog', /label: 'Help',\s*submenu: helpMenuItems\(\{/.test(mainSrc) && /checkForUpdates: \(\) => \{ getManualUpdateCheck\(\)\.click\(\)/.test(mainSrc) && /giveFeedback: \(\) => \{ giveFeedback\(\{ shell, dialog,/.test(mainSrc));
check('main.cjs: the manual check gets the main window, the focused window, the checker\'s manual check, the dialog and the guarded openExternal', /createManualUpdateCheck\(\{\s*getMainWindow: \(\) => mainWindow,\s*getFocusedWindow: \(\) => BrowserWindow\.getFocusedWindow\(\),\s*runCheck: \(\) => getUpdateChecker\(\)\.check\(\{ manual: true \}\),\s*dialog,\s*openExternal: openExternalUrl,/.test(mainSrc));
check('main.cjs: check-for-updates:received confirms the window to the manual check; update-check:run runs the manual check', /ipcMain\.on\('check-for-updates:received', \(\) => \{ getManualUpdateCheck\(\)\.rendererReceived\(\); \}\);/.test(mainSrc) && /ipcMain\.handle\('update-check:run', \(\) => getUpdateChecker\(\)\.check\(\{ manual: true \}\)\);/.test(mainSrc));
const preload = read('electron/preload.cjs');
check('preload: updateCheckRun invokes update-check:run; onCheckForUpdates confirms each check-for-updates it hears, calls back, and returns its removal', /updateCheckRun: \(\) => ipcRenderer\.invoke\('update-check:run'\),/.test(preload) && /onCheckForUpdates: \(callback\) => \{(?:\s*\/\/[^\n]*)*\s*const listener = \(\) => \{ ipcRenderer\.send\('check-for-updates:received'\); callback\(\); \};\s*ipcRenderer\.on\('check-for-updates', listener\);\s*return \(\) => ipcRenderer\.removeListener\('check-for-updates', listener\);/.test(preload));
check('App.jsx mounts UpdateAvailable in the full app', /<UpdateAvailable \/>/.test(read('src/App.jsx')));

// ---------------------------------------------------------------------------
// Check for Updates... in the main process
// ---------------------------------------------------------------------------
const fakeWindow = ({ loading = false, crashed = false, destroyed = false, throws = false } = {}) => {
  const sent = [];
  return { sent, isDestroyed: () => destroyed, webContents: { isDestroyed: () => destroyed, isLoading: () => loading, isCrashed: () => crashed, send: (channel) => { if (throws) throw new Error('gone'); sent.push(channel); } } };
};
const STATUS = {
  latest: { currentVersion: '4.6.0', updateAvailable: false, lastError: null, latestVersion: null },
  update: { currentVersion: '4.6.0', updateAvailable: true, lastError: null, latestVersion: '4.7.0', download: { url: 'https://dl.example.test/Jacarium-4.7.0-arm64.dmg', label: 'Download for macOS' } },
  error: { currentVersion: '4.6.0', updateAvailable: false, lastError: 'net::ERR_INTERNET_DISCONNECTED', latestVersion: null },
};
function harness({ mainWindow = null, focusedWindow = undefined, status = STATUS.latest, response = 1, runCheck = null } = {}) {
  const h = { dialogs: [], opened: [], checks: 0, timers: [] };
  h.manual = hm.createManualUpdateCheck({
    getMainWindow: () => mainWindow,
    getFocusedWindow: () => (focusedWindow === undefined ? mainWindow : focusedWindow),
    runCheck: runCheck || (async () => { h.checks++; return status; }),
    dialog: { showMessageBox: async (options) => { h.dialogs.push(options); return { response }; } },
    openExternal: async (url) => { h.opened.push(url); },
    setTimer: (fn) => { h.timers.push(fn); return null; },
  });
  return h;
}
{
  const win = fakeWindow();
  const h = harness({ mainWindow: win });
  const first = h.manual.click();
  const second = h.manual.click();
  check('main window in front: it is told once; a second click while it has not answered sends nothing more', win.sent.join() === 'check-for-updates' && h.timers.length === 1 && h.checks === 0 && h.dialogs.length === 0, JSON.stringify(win.sent));
  h.manual.rendererReceived();
  check('...the window confirming settles both clicks as "renderer", with no dialog', (await first) === 'renderer' && (await second) === 'renderer' && h.dialogs.length === 0);
  h.timers[0]();
  await sleep(5);
  check('...and the wait running out afterwards adds nothing', h.dialogs.length === 0 && h.checks === 0);
  const third = h.manual.click();
  h.manual.rendererReceived();
  check('a later click tells the window again', win.sent.length === 2 && (await third) === 'renderer');
}
{
  const win = fakeWindow();
  const h = harness({ mainWindow: win, status: STATUS.latest });
  const p = h.manual.click();
  h.timers[0]();
  check('a window that never confirms: after the wait, the native dialog answers ("You have the latest version")', (await p) === 'native:latest' && h.checks === 1 && h.dialogs.length === 1 && h.dialogs[0].message === 'You have the latest version' && /4\.6\.0/.test(h.dialogs[0].detail), JSON.stringify(h.dialogs));
}
{
  const cases = [
    ['no window at all (all closed on macOS)', { mainWindow: null, focusedWindow: null }],
    ['another window in front (Tasks, the profile picker)', { mainWindow: fakeWindow(), focusedWindow: fakeWindow() }],
    ['the page still loading', { mainWindow: fakeWindow({ loading: true }) }],
    ['a crashed page', { mainWindow: fakeWindow({ crashed: true }) }],
    ['a destroyed window', { mainWindow: fakeWindow({ destroyed: true }), focusedWindow: null }],
    ['a window that cannot be told', { mainWindow: fakeWindow({ throws: true }) }],
  ];
  for (const [name, options] of cases) {
    const h = harness({ ...options, status: STATUS.latest });
    const answer = await h.manual.click();
    check(`${name}: the native dialog at once`, answer === 'native:latest' && h.dialogs.length === 1 && h.timers.length === 0 && (options.mainWindow?.sent || []).length === 0, answer);
  }
  const unfocused = fakeWindow();
  const h = harness({ mainWindow: unfocused, focusedWindow: null });
  h.manual.click();
  check('the main window with nothing in front (DevTools, another app): it is told', unfocused.sent.join() === 'check-for-updates');
}
{
  const h = harness({ status: STATUS.update, response: 0 });
  const answer = await h.manual.click();
  check('native, an update: "Jacarium 4.7.0 is available", you have 4.6.0, the download button opens the download', answer === 'native:update' && h.dialogs[0].message === 'Jacarium 4.7.0 is available' && /4\.6\.0/.test(h.dialogs[0].detail) && h.dialogs[0].buttons.join() === 'Download for macOS,Later' && h.opened.join() === STATUS.update.download.url, JSON.stringify([h.dialogs, h.opened]));
  const later = harness({ status: STATUS.update, response: 1 });
  await later.manual.click();
  check('...and "Later" opens nothing', later.opened.length === 0 && later.dialogs.length === 1);
  const e = harness({ status: STATUS.error });
  check('native, GitHub unreachable: "Could not check for updates" with the reason', (await e.manual.click()) === 'native:error' && e.dialogs[0].message === 'Could not check for updates' && e.dialogs[0].detail === 'net::ERR_INTERNET_DISCONNECTED' && e.dialogs[0].type === 'warning', JSON.stringify(e.dialogs));
  const t = harness({ runCheck: async () => { throw new Error('boom'); } });
  check('native, the check throwing: still an answer, with the reason', (await t.manual.click()) === 'native:error' && t.dialogs[0].detail === 'boom');
  const stale = hm.updateDialogFor({ ...STATUS.update, lastError: 'GitHub answered 503' });
  check('native, an update known from an earlier check while GitHub fails now: the update, and that it is from the last check that worked', stale.kind === 'update' && /GitHub answered 503/.test(stale.options.detail));
  let release; let started = 0;
  const slow = harness({ runCheck: () => { started++; return new Promise((resolve) => { release = () => resolve(STATUS.latest); }); } });
  const a = slow.manual.click(); const b = slow.manual.click();
  check('native: a second click while the check runs starts no second check', started === 1 && (await b) === 'busy');
  release();
  check('...and one dialog answers', (await a) === 'native:latest' && slow.dialogs.length === 1);
}

// ---------------------------------------------------------------------------
// the check itself
// ---------------------------------------------------------------------------
const release = (tag, extra = {}) => ({ tag_name: tag, name: `Jacarium ${tag.slice(1)}`, body: `notes for ${tag}`, draft: false, prerelease: false, published_at: '2026-12-01T10:00:00Z', html_url: `https://github.com/jacarium/jacarium/releases/tag/${tag}`, assets: [{ name: `Jacarium-${tag.slice(1)}-arm64.dmg`, browser_download_url: `https://dl.example.test/${tag}/mac-arm64.dmg`, size: 1 }], ...extra });
{
  const requests = [];
  let answer = () => ({ ok: true, status: 200, json: async () => [release('v4.7.0'), release('v4.6.0'), release('v4.8.0', { draft: true }), release('v4.9.0', { prerelease: true }), release('v5.0.0-rc.1')] });
  const make = (currentVersion, name) => uc.createUpdateChecker({ currentVersion, fetch: async (url, init) => { requests.push({ url, init }); return answer(); }, storePath: path.join(WORK, `${name}.json`), platform: 'darwin', arch: 'arm64', env: {} });
  const on46 = make('4.6.0', 'a');
  check('the automatic check is off by default: status() alone makes no request', on46.status().autoCheck === false && requests.length === 0);
  const found = await on46.check({ manual: true });
  check('the manual check runs with the automatic check off: 4.6.0 against 4.7.0 is an update (the draft 4.8.0, the pre-release 4.9.0 and 5.0.0-rc.1 are not)', requests.length === 1 && found.updateAvailable === true && found.latestVersion === '4.7.0' && found.shouldShow === true && found.lastError === null && found.download.url === 'https://dl.example.test/v4.7.0/mac-arm64.dmg', JSON.stringify(found));
  check('compareVersions: 4.7.0 > 4.6.0, 4.10.0 > 4.9.9, 5.0.0 > 4.99.99, v4.6.0 = 4.6.0', uc.compareVersions('4.7.0', '4.6.0') > 0 && uc.compareVersions('4.10.0', '4.9.9') > 0 && uc.compareVersions('5.0.0', '4.99.99') > 0 && uc.compareVersions('v4.6.0', '4.6.0') === 0);
  const req0 = requests[0];
  check('the request: api.github.com releases of jacarium/jacarium, GET, Accept and a User-Agent and nothing else, no credentials', req0.url === 'https://api.github.com/repos/jacarium/jacarium/releases?per_page=30' && req0.init.method === 'GET' && Object.keys(req0.init.headers).sort().join() === 'Accept,User-Agent' && req0.init.headers['User-Agent'] === 'jacarium-update-check' && req0.init.credentials === 'omit', JSON.stringify(req0));
  const on47 = make('4.7.0', 'b');
  const none = await on47.check({ manual: true });
  check('running 4.7.0: nothing newer, no error', none.updateAvailable === false && none.latestVersion === null && none.lastError === null);
  on46.dismiss('4.7.0');
  const skipped = await on46.check({ manual: true });
  check('a skipped version: not announced (shouldShow false) but still reported to the one who asks (updateAvailable)', skipped.shouldShow === false && skipped.updateAvailable === true);
  const before = requests.length;
  let open;
  answer = () => new Promise((resolve) => { open = () => resolve({ ok: true, status: 200, json: async () => [release('v4.7.0')] }); });
  const one = on47.check({ manual: true }); const two = on47.check({ manual: true });
  await sleep(5);
  check('two manual checks at once share one request', requests.length === before + 1);
  open(); await one; await two;
  const headers = (map) => ({ get: (k) => (k.toLowerCase() in map ? map[k.toLowerCase()] : null) });
  check('describeRefusal: a 403 with the rate limit used up and a 429 say "too many requests"; a plain 403, a 500 and no answer do not', /^GitHub answered 403 \(too many requests/.test(uc.describeRefusal({ status: 403, headers: headers({ 'x-ratelimit-remaining': '0' }) })) && /^GitHub answered 429 \(too many requests/.test(uc.describeRefusal({ status: 429 })) && uc.describeRefusal({ status: 403, headers: headers({ 'x-ratelimit-remaining': '12' }) }) === 'GitHub answered 403' && uc.describeRefusal({ status: 500 }) === 'GitHub answered 500' && uc.describeRefusal(null) === 'GitHub answered nothing');
  answer = () => ({ ok: false, status: 403, headers: headers({ 'x-ratelimit-remaining': '0' }), json: async () => ({}) });
  const limited = await on47.check({ manual: true });
  check('the rate limit: the manual check answers with that reason, nothing thrown', /^GitHub answered 403 \(too many requests/.test(limited.lastError) && limited.updateAvailable === false, limited.lastError);
  // the timeout, without waiting for it: the fetch sees the abort signal fire
  const realSetTimeout = globalThis.setTimeout;
  globalThis.setTimeout = (fn, ms, ...rest) => realSetTimeout(fn, ms === uc.REQUEST_TIMEOUT_MS ? 10 : ms, ...rest);
  const hanging = uc.createUpdateChecker({ currentVersion: '4.6.0', fetch: (url, init) => new Promise((resolve, reject) => { init.signal.addEventListener('abort', () => reject(new Error('This operation was aborted'))); }), storePath: path.join(WORK, 'c.json'), platform: 'darwin', arch: 'arm64' });
  const keepAlive = setInterval(() => {}, 50);   // (the checker's timer is unref'd: it alone would let the process end)
  const timedOut = await hanging.check({ manual: true });
  clearInterval(keepAlive);
  globalThis.setTimeout = realSetTimeout;
  check('no answer in time: the request is abandoned and the reason says so', timedOut.lastError === 'no answer from GitHub within 10 seconds', timedOut.lastError);
}

// ---------------------------------------------------------------------------
// jsdom: the real UpdateAvailable
// ---------------------------------------------------------------------------
for (const dep of ['esbuild', 'jsdom']) { try { req.resolve(dep); } catch { console.log(`SKIP: ${dep} is not installed`); fs.rmSync(WORK, { recursive: true, force: true }); process.exit(failed ? 1 : 0); } }
const { build } = await import(req.resolve('esbuild'));
const ENTRY = path.join(WORK, 'entry.mjs');
fs.writeFileSync(ENTRY, `
  export { default as UpdateAvailable } from '@worktree/src/components/UpdateAvailable.jsx';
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
for (const k of ['window', 'document', 'navigator', 'HTMLElement', 'HTMLInputElement', 'Element', 'Node', 'Event', 'MouseEvent', 'KeyboardEvent', 'CustomEvent', 'MutationObserver', 'DOMParser', 'localStorage', 'getComputedStyle']) Object.defineProperty(globalThis, k, { value: dom.window[k], configurable: true, writable: true });
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const noNetwork = async (url) => { throw new Error(`a network request in a hermetic test: ${url}`); };
Object.defineProperty(globalThis, 'fetch', { value: noNetwork, configurable: true, writable: true }); dom.window.fetch = noNetwork;
const origErr = console.error; console.error = (...a) => { if (/Warning:|act\(/.test(String(a[0] ?? ''))) return; origErr(...a); };
const { UpdateAvailable, React, createRoot, act } = createRequire(import.meta.url)(BUNDLE);
const { document } = dom.window;
const $ = (s) => document.querySelector(s);
const text = (s) => $(s)?.textContent || '';
const click = async (el) => { await act(async () => { el.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true })); await sleep(20); }); };

const bridge = { runs: 0, pending: [], listeners: new Set(), opened: [], dismissed: [] };
dom.window.electronAPI = {
  isElectron: true, platform: 'darwin',
  onUpdateAvailable: () => () => {},
  onCheckForUpdates: (callback) => { bridge.listeners.add(callback); return () => bridge.listeners.delete(callback); },
  updateCheckRun: () => { bridge.runs++; return new Promise((resolve, reject) => { bridge.pending.push({ resolve, reject }); }); },
  updateCheckDismiss: async (version) => { bridge.dismissed.push(version); return null; },
  openExternal: async (url) => { bridge.opened.push(url); },
};
const menuClick = async () => { await act(async () => { for (const l of bridge.listeners) l(); await sleep(20); }); };
const answerCheck = async (how) => { await act(async () => { how(bridge.pending.shift()); await sleep(20); }); };
const full = (extra) => ({ currentVersion: '4.6.0', autoCheck: false, lastCheckedAt: 1, lastError: null, latestVersion: null, updateAvailable: false, shouldShow: false, dismissedVersion: null, releases: [], notes: '', download: { url: 'https://github.com/jacarium/jacarium/releases', label: 'Open the releases page', name: null }, releasesPage: 'https://github.com/jacarium/jacarium/releases', ...extra });

const root = createRoot(document.getElementById('root'));
// (no NotificationProvider, no other provider: the answer does not depend on one)
await act(async () => { root.render(React.createElement(UpdateAvailable, {})); await sleep(20); });
check('mounted without any provider: nothing shown, the menu event is listened to', !$('[data-floating-window]') && bridge.listeners.size === 1);

await menuClick();
check('the menu event: a "Check for Updates" window says "Checking for updates..." at once, and one check is asked for', text('[data-update-check="checking"]').includes('Checking for updates...') && $('[data-floating-window="updateCheckWindow"]')?.getAttribute('aria-label') === 'Check for Updates' && bridge.runs === 1, document.body.textContent);
await menuClick(); await menuClick();
check('more clicks while it runs: no second request, still one window', bridge.runs === 1 && document.querySelectorAll('[data-floating-window]').length === 1);
await answerCheck((p) => p.resolve(full({})));
check('nothing newer: "You have the latest version", Jacarium 4.6.0 is the newest release', /You have the latest version/.test(text('[data-update-check="latest"]')) && /Jacarium 4\.6\.0 is the newest release\./.test(text('[data-update-check="latest"]')), document.body.textContent);
await click($('[data-update-check-close]'));
check('Close closes it', !$('[data-floating-window]'));

await menuClick();
await answerCheck((p) => p.resolve(full({ lastError: 'GitHub answered 403 (too many requests from this network; try again in an hour)' })));
check('GitHub refusing: "Could not check for updates" with the reason', /Could not check for updates/.test(text('[data-update-check="error"]')) && text('[data-testid="update-check-reason"]') === 'GitHub answered 403 (too many requests from this network; try again in an hour)', document.body.textContent);
await click($('[data-update-check-retry]'));
check('Try again: checking again, one more request', !!$('[data-update-check="checking"]') && bridge.runs === 3);
await answerCheck((p) => p.reject(new Error('No handler registered for \'update-check:run\'')));
check('the bridge failing (no handler): the error is shown, not swallowed', /No handler registered/.test(text('[data-testid="update-check-reason"]')));

await menuClick();
await answerCheck((p) => p.resolve(full({ updateAvailable: true, shouldShow: false, dismissedVersion: '4.7.0', latestVersion: '4.7.0', releases: [{ version: '4.7.0', name: 'Jacarium 4.7.0', publishedAt: '2026-12-01T10:00:00Z', url: 'https://github.com/jacarium/jacarium/releases/tag/v4.7.0' }], notes: '## Version 4.7.0 (2026-12-01)\n\nA new thing.\n', download: { url: 'https://dl.example.test/v4.7.0/mac-arm64.dmg', label: 'Download for macOS', name: 'Jacarium-4.7.0-arm64.dmg' } })));
check('a newer release (even one skipped before): the release window, "Jacarium 4.7.0 is out - you have 4.6.0", with its notes', !$('[data-update-check]') && /Jacarium 4\.7\.0 is out - you have 4\.6\.0\./.test(text('[data-update-available]')) && /A new thing\./.test(text('[data-update-notes]')) && !$('[data-testid="update-stale-note"]'), document.body.textContent);
await click($('[data-update-download]'));
check('Download hands the download to the bridge (no browser here)', bridge.opened.join() === 'https://dl.example.test/v4.7.0/mac-arm64.dmg');
await click($('[data-update-later]'));
check('Later closes it', !$('[data-floating-window]'));

await menuClick();
await answerCheck((p) => p.resolve(full({ updateAvailable: true, latestVersion: '4.7.0', lastError: 'net::ERR_INTERNET_DISCONNECTED', releases: [{ version: '4.7.0' }], notes: '## Version 4.7.0\n\nA new thing.\n' })));
check('offline with a release known from an earlier check: the release window, and a note that GitHub could not be reached now', /4\.7\.0 is out/.test(text('[data-update-available]')) && /GitHub could not be reached just now \(net::ERR_INTERNET_DISCONNECTED\)/.test(text('[data-testid="update-stale-note"]')));

dom.window.electronAPI.updateCheckRun = undefined;
await click($('[data-update-later]'));
await menuClick();
check('a bridge without updateCheckRun: said, not silent', /cannot reach the update check/.test(text('[data-testid="update-check-reason"]')), document.body.textContent);
await act(async () => { root.render(null); });
check('unmounting removes the listener', bridge.listeners.size === 0);
const component = read('src/components/UpdateAvailable.jsx');
check('UpdateAvailable no longer answers through toasts (ToastNotifications draws confirm-type ones only)', !/useNotifications|addNotification\(/.test(component) && /confirmNotifications = notifications\.filter\(n => n\.type === 'confirm'\)/.test(read('src/components/common/ToastNotifications.jsx')));

fs.rmSync(WORK, { recursive: true, force: true });
console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
