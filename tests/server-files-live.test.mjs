/**
 * Files and the Run panel of a self-hosted server, in the real browser: Chrome over CDP against the Vite dev
 * server, the Flask backend with accounts, and the real runner (backend/runner/supervisor.py) - all on ONE
 * origin through a small proxy, as behind the deployment's Caddy (tests/helpers/same-origin-proxy.mjs).
 *
 *   OFF (the default): signed in, the page has no Run panel and no FILES; View > Files is disabled and says where
 *     Files are available.
 *   ON (JACARIUM_FILES_RUN=on, the runner running): View > Files is offered and shows the user's own folder on
 *     the server - no "Change folder", no "Reveal"; a file opens in the editor; Run asks the folder's question
 *     in the page (the words say where it runs and never "sandbox" or "safe"), Cancel runs nothing, Run runs it
 *     and its output shows in the Run panel; the status bar's interpreter is the runner's; Settings >
 *     Interpreters lists the runner's interpreters only and has no "Your interpreters"; a terminal opens.
 *   THE TRASH: Delete says the file goes to the Trash (not "with a terminal"); the Files menu's row says how much
 *     is in it; Trash lists the file with where it was, when and its size; Restore puts it back; Empty Trash
 *     asks with the count and the size, then it is gone from the server's disk.
 *   THE RUNNER'S INDICATOR in the Run panel: Running with the count of the user's programs and terminals; the
 *     state is the control - a click opens its menu (Terminate and Restart while Running, Start while Stopped):
 *     Terminate asks first, then -> Stopped (the terminal is gone from the panel), Start -> Running, Restart
 *     asks first, then -> Running and fresh; it is a labelled status with a polite live region. (The menu's keyboard and each
 *     state's items, without a server: tests/runner-status-menu.test.mjs.)
 *   LEAVING AND COMING BACK: the page is gone for longer than the grace time - the server tells the runner and
 *     stops nothing; back again, the terminal is still running with what it showed, the program's output is
 *     there, and the Run panel shows the session Running with its terminal.
 *   SIGNING OUT with a terminal running: Settings > General asks first and says that the running programs and
 *     terminals are stopped; Cancel changes nothing; Sign out shows the sign-in page and the server stopped them.
 *   THE RUNNER GONE: the indicator says Unavailable and how to deploy it, without a click; Run says that nothing
 *     is run anywhere else - and nothing is.
 *
 * Hermetic: ports of its own (LIVE_VITE_PORT / LIVE_BACKEND_PORT / LIVE_PROXY_PORT), a temp HOME for the
 * backend, a temp Files volume, a synthetic account and files, a temp PATH for the runner with fake
 * interpreters (shell scripts) and /bin/sh as the terminal's shell; nothing of this machine's HOME, clipboard
 * or interpreters. The runner runs in `shared` isolation here (see tests/server_files.test.py). Only the
 * processes this test started are ended (tests/helpers/reap.mjs).
 *
 * Needs a backend Python (backend/venv, or JACARIUM_TEST_PYTHON) and Chrome; skips cleanly otherwise.
 */
import { spawnReaped } from './helpers/reap.mjs';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { launchDocumentsApp, REPO, sleep } from './helpers/live-documents-app.mjs';
import { dismissWhatsNew } from './helpers/visual-snapshots.mjs';
import { startSameOriginProxy } from './helpers/same-origin-proxy.mjs';

const VITE_PORT = Number(process.env.LIVE_VITE_PORT || 5263);
const FLASK_PORT = Number(process.env.LIVE_BACKEND_PORT || 8263);
const PROXY_PORT = Number(process.env.LIVE_PROXY_PORT || 8264);
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail ? ' | ' + String(detail).slice(0, 400) : ''}`); if (!ok) failed++; };
const portFree = (port) => new Promise((resolve) => { const s = createServer(); s.once('error', () => resolve(false)); s.listen(port, '127.0.0.1', () => s.close(() => resolve(true))); });
const PYTHON = process.env.JACARIUM_TEST_PYTHON || path.join(REPO, 'backend', 'venv', 'bin', 'python');
if (!existsSync(PYTHON)) { console.log('SKIP: no backend Python (backend/venv is missing; set JACARIUM_TEST_PYTHON)'); process.exit(0); }
for (const port of [VITE_PORT, FLASK_PORT, PROXY_PORT]) if (!(await portFree(port))) { console.log(`SKIP: port ${port} is busy`); process.exit(0); }

const TMP = realpathSync(mkdtempSync(path.join(tmpdir(), 'jsfl-')));
const DATA = path.join(TMP, 'data');
const FILES = path.join(TMP, 'files');
const SOCK = path.join(TMP, 's');
const BIN = path.join(TMP, 'bin');
for (const dir of [DATA, FILES, SOCK, BIN, path.join(TMP, 'tmp')]) mkdirSync(dir);
// the runner's interpreters: fakes on a temp PATH (shell scripts, as tests/run-ipc.test.mjs fakes them)
writeFileSync(path.join(BIN, 'python3'), '#!/bin/sh\nif [ "$1" = "--version" ]; then echo "Python 3.14.0"; exit 0; fi\nexec /bin/sh "$@"\n');
writeFileSync(path.join(BIN, 'sh'), '#!/bin/sh\nexec /bin/sh "$@"\n');
for (const name of ['python3', 'sh']) chmodSync(path.join(BIN, name), 0o755);
symlinkSync('/bin/sleep', path.join(BIN, 'sleep'));

const cleanEnv = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('JACARIUM_')));
let backend = null;
let backendLog = '';
async function startBackend(extra = {}) {
  backend = spawnReaped(PYTHON, ['app.py'], {
    cwd: path.join(REPO, 'backend'),
    env: { ...cleanEnv, HOME: DATA, PORT: String(FLASK_PORT), JACARIUM_AUTH_MODE: 'accounts', JACARIUM_REPORTS_ROOT: path.join(DATA, 'reports'), JACARIUM_KNOWN_HOSTS: path.join(DATA, '.ssh', 'known_hosts'),
      JACARIUM_RUNNER_SOCKET: path.join(SOCK, 'r.sock'), PYTHONUNBUFFERED: '1', ...extra },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  backend.stdout.on('data', (d) => { backendLog += d; });
  backend.stderr.on('data', (d) => { backendLog += d; });
  for (let i = 0; i < 200; i++) { try { if ((await fetch(`http://127.0.0.1:${FLASK_PORT}/health`)).ok) return true; } catch { await sleep(250); } }
  return false;
}
const stopProcess = async (child) => {
  if (!child || child.exitCode !== null) return;
  const gone = new Promise((resolve) => child.once('exit', resolve));
  try { child.kill('SIGTERM'); } catch { /* gone */ }
  await Promise.race([gone, sleep(8000)]);
};
let runner = null;
async function startRunner() {
  runner = spawnReaped(PYTHON, ['-I', path.join(REPO, 'backend', 'runner', 'supervisor.py')], {
    env: { PATH: BIN, JACARIUM_RUN_PATH: BIN, JACARIUM_RUNNER_FILES: FILES, JACARIUM_RUNNER_SOCKET: path.join(SOCK, 'r.sock'), JACARIUM_RUNNER_ISOLATION: 'shared', JACARIUM_RUNNER_ALLOW_UNMOUNTED: '1',
      JACARIUM_RUNNER_SHELL: '/bin/sh', TMPDIR: path.join(TMP, 'tmp') },
    stdio: 'ignore',
  });
  for (let i = 0; i < 100 && !existsSync(path.join(SOCK, 'r.sock')); i++) await sleep(100);
  await sleep(300);
}

let app = null;
let proxy = null;
const cleanup = async () => {
  if (app && app.close) await app.close().catch(() => {});
  if (proxy) await proxy.close().catch(() => {});
  await stopProcess(backend);
  await stopProcess(runner);
  rmSync(TMP, { recursive: true, force: true });   // (this test's own temp directory)
};

try {
  if (!(await startBackend())) { console.log('FAIL: the backend did not start\n' + backendLog.slice(-800)); failed++; throw new Error('no backend'); }
  const setupCode = readFileSync(path.join(DATA, 'setup-code'), 'utf8').trim();
  proxy = await startSameOriginProxy({ port: PROXY_PORT, backendPort: FLASK_PORT, appPort: VITE_PORT });
  app = await launchDocumentsApp({ port: VITE_PORT, profilePrefix: 'server-files-', backendUrl: proxy.url });
  if (app.skip) { console.log(`SKIP: ${app.skip}`); await cleanup(); process.exit(0); }

  const q = (sel) => `document.querySelector(${JSON.stringify(sel)})`;
  const has = (sel) => app.evaluate(`!!${q(sel)}`);
  const text = (sel) => app.evaluate(`(${q(sel)} || {}).textContent || ''`);
  const attr = (sel, name) => app.evaluate(`(${q(sel)} ? ${q(sel)}.getAttribute(${JSON.stringify(name)}) : null)`);
  const rectOf = (sel) => app.evaluate(`(() => { const el = ${q(sel)}; if (!el) return null; el.scrollIntoView({ block: 'nearest' }); const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  const mouse = async (type, at, extra = {}) => app.send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: 'none', ...extra });
  const hover = async (sel) => { const at = await rectOf(sel); if (!at) return false; await mouse('mouseMoved', { x: at.x - 3, y: at.y }); await mouse('mouseMoved', at); return true; };
  const click = async (sel) => {
    const at = await rectOf(sel);
    if (!at) return false;
    await mouse('mouseMoved', at);
    await mouse('mousePressed', at, { button: 'left', clickCount: 1 });
    await mouse('mouseReleased', at, { button: 'left', clickCount: 1 });
    return true;
  };
  const escape = async () => { for (const type of ['keyDown', 'keyUp']) await app.send('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }); await sleep(200); };
  const load = async () => {
    await app.send('Page.navigate', { url: `${proxy.url}/` });
    await sleep(4000);
    await dismissWhatsNew(app);
  };
  const openView = async () => {
    await escape();
    await click('[data-testid="documents-header"] button[aria-label="Menu"]');
    await app.waitFor(`!!${q('[data-testid="view-menu"]')}`, 5000);
    await hover('[data-testid="view-menu"]');
    await app.waitFor(`!!${q('[data-testid="view-menu-files"]')}`, 5000);
    await sleep(300);
  };

  await app.send('Emulation.setDeviceMetricsOverride', { width: 1400, height: 900, deviceScaleFactor: 1, mobile: false });
  // the page's backend is its own origin, as in a deployment (the dev build would take localhost:8080)
  await app.send('Page.addScriptToEvaluateOnNewDocument', { source: `globalThis.__JACARIUM_BACKEND_URL = ${JSON.stringify(proxy.url)};` });
  await load();
  await app.waitFor(`!!${q('[data-testid="brand-hero"]')}`, 20000);
  const created = await app.evaluate(`fetch('/api/auth/setup', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'Jacarium' }, body: JSON.stringify({ setupCode: ${JSON.stringify(setupCode)}, username: 'alice', password: 'alices password', displayName: 'Alice Example' }) }).then((r) => r.status)`);
  check('the synthetic account is created and signed in (one origin: the page and the backend)', created === 201, String(created));
  const goDocuments = async () => {
    await load();
    await app.waitFor(`!!${q('[data-testid="sidebar-brand-mark"]')}`, 30000);
    await app.evaluate(`(async () => { const { navigateToPage } = await import('/src/utils/navigation.js').catch(() => ({})); if (navigateToPage) navigateToPage('documents'); })()`).catch(() => {});
    if (!(await has('[data-testid="documents-header"]'))) {
      await app.evaluate(`(() => { const b = Array.from(document.querySelectorAll('button, a')).find((el) => /^Documents$/.test((el.getAttribute('aria-label') || el.title || el.textContent || '').trim())); if (b) b.click(); })()`);
    }
    const there = await app.waitFor(`!!${q('[data-testid="documents-header"]')}`, 30000);
    if (!there) console.log('  (page: ' + String(await app.evaluate(`location.href + ' | ' + document.body.innerText.slice(0, 600)`)).replace(/\n+/g, ' / ') + ')');
    return there;
  };

  // ---- OFF: the default ---------------------------------------------------------------------------------------------
  check('the Documents page opens', await goDocuments());
  const caps = await app.evaluate(`fetch('/api/capabilities', { credentials: 'include' }).then((r) => r.json()).then((j) => j.capabilities.serverFiles)`);
  check('off by default: the server says so', caps && caps.enabled === false, JSON.stringify(caps));
  check('off: the page has no Run panel (no status bar item, no panel layout) and no FILES section', !(await has('[data-testid="status-bar-run-panel"]')) && !(await has('[data-testid="run-panel-layout"]')) && !(await has('[data-testid="files-section"]')));
  await openView();
  const offRow = await app.evaluate(`(() => { const el = ${q('[data-testid="view-menu-files"]')}; return { disabled: el.disabled, title: el.getAttribute('title') }; })()`);
  check('off: View > Files is disabled and says Files is turned off here, with the command that turns it on', offRow.disabled === true && offRow.title === 'Files is turned off on this server. An administrator can turn it on with "jacarium-server files on" on the server.', JSON.stringify(offRow));
  await escape();

  // ---- ON: the administrator's switch, the runner running --------------------------------------------------------------
  await stopProcess(backend);
  await startRunner();
  check('the backend starts again with JACARIUM_FILES_RUN=on', await startBackend({ JACARIUM_FILES_RUN: 'on', JACARIUM_RUNNER_ALLOW_SHARED: '1', JACARIUM_RUN_DISCONNECT_GRACE: '2' }), backendLog.slice(-400));
  const me = await app.evaluate(`fetch('/api/auth/me', { credentials: 'include' }).then((r) => r.json())`);
  const userId = (me.user || me).id;
  const mine = path.join(FILES, userId);
  mkdirSync(mine, { mode: 0o700 });
  writeFileSync(path.join(mine, 'hello.sh'), 'echo "hello $((6*7)) from the runner"\n');
  writeFileSync(path.join(mine, 'notes.md'), '# Notes\n\nSynthetic.\n');
  writeFileSync(path.join(mine, 'old-draft.md'), `# Old draft\n\n${'Synthetic. '.repeat(200)}\n`);
  check('the Documents page opens again', await goDocuments());
  check('on: the status bar offers the Run panel', await app.waitFor(`!!${q('[data-testid="status-bar-run-panel"]')}`, 15000));
  await openView();
  const onRow = await app.evaluate(`(() => { const el = ${q('[data-testid="view-menu-files"]')}; return { disabled: el.disabled, checked: el.getAttribute('aria-checked') }; })()`);
  check('on: View > Files is offered', onRow.disabled === false, JSON.stringify(onRow));
  await click('[data-testid="view-menu-files"]');
  check('on: FILES shows the user\'s own folder on the server - no folder dialog', await app.waitFor(`!!${q('[data-testid="files-file"][data-file-path="hello.sh"]')}`, 15000) && !(await has('[data-testid="storage-folder-dialog"]')),
    await text('[data-testid="files-section"]'));
  await escape();
  await click('[data-testid="files-header"] button[aria-label="Menu"]');
  await app.waitFor(`!!${q('[data-testid="files-menu-folder-line"]')}`, 5000);
  const menu = await app.evaluate(`${q('[data-testid="files-menu-folder-line"]')}.closest('[role="menu"], div').parentElement.textContent`);
  const folderLine = await app.evaluate(`(() => { const el = ${q('[data-testid="files-menu-folder"]')}; return el ? [el.getAttribute('title'), el.getAttribute('aria-label'), el.textContent].join(' | ') : ''; })()`);
  check('on: its menu has no "Change folder" and no "Reveal" (the folder is the server\'s), and names the folder', !/Change folder|Reveal in|Show in (Explorer|Files)/.test(menu) && /Your folder on this server/.test(folderLine), `${menu} || ${folderLine}`);
  await escape();

  // --- THE TRASH: Delete moves a file into the folder's own trash; the menu's Trash lists it, restores it, empties it ---
  {
    const row = '[data-testid="files-file"][data-file-path="old-draft.md"]';
    const inTrash = () => (existsSync(path.join(mine, '.trash')) ? readdirSync(path.join(mine, '.trash')).filter((n) => n !== '.info') : []);
    const deleteIt = async () => {
      const at = await rectOf(row);
      await mouse('mouseMoved', at);
      await mouse('mousePressed', at, { button: 'right', clickCount: 1 });
      await mouse('mouseReleased', at, { button: 'right', clickCount: 1 });
      await app.waitFor(`!!${q('[data-testid="files-delete"]')}`, 5000);
      await click('[data-testid="files-delete"]');
      await app.waitFor(`!!${q('[data-testid="confirmation-modal"]')}`, 5000);
      const asked = await text('[data-testid="confirmation-modal"]');
      await app.evaluate(`${q('[data-testid="confirmation-modal"] .btn-danger-solid')}.click()`);
      await app.waitFor(`!${q(row)}`, 10000);
      return asked;
    };
    // (the menu's usage line is answered after the menu opens, and the menu is placed again then: its rows are
    // clicked once that line has its answer and the menu has settled - a line that never answers fails here)
    const openMenu = async () => {
      await escape();
      await click('[data-testid="files-header"] button[aria-label="Menu"]');
      const there = await app.waitFor(`!!${q('[data-testid="files-open-trash"]')}`, 5000);
      const settled = await app.waitFor(`(${q('[data-testid="files-usage"]')} || { dataset: {} }).dataset.state !== 'loading'`, 15000);
      await sleep(250);
      return there && settled;
    };
    check('the Files menu has Trash, empty to begin with', (await openMenu()) && (await text('[data-testid="files-open-trash"]')) === 'Trash (empty)', await text('[data-testid="files-open-trash"]'));
    await escape();
    const asked = await deleteIt();
    check('Delete says the file goes to the Trash and can be restored from the menu - not "with a terminal"', /to the Trash\?/.test(asked) && /restore it from Trash/.test(asked) && !/terminal/.test(asked), asked);
    check('...and the file is in the folder\'s trash on the server, with its note', !existsSync(path.join(mine, 'old-draft.md')) && inTrash().length === 1 && existsSync(path.join(mine, '.trash', '.info')) && readdirSync(path.join(mine, '.trash', '.info')).length === 1, inTrash().join());
    await openMenu();
    check('the menu\'s row says how much is in the Trash', await app.waitFor(`/^Trash · 1 item, \\d+ KB$/.test(${q('[data-testid="files-open-trash"]')}.textContent)`, 8000), await text('[data-testid="files-open-trash"]'));
    await click('[data-testid="files-open-trash"]');
    check('Trash opens: the file, where it was, when, its size - and the totals in the header', await app.waitFor(`!!${q('[data-testid="files-trash-item"][data-trash-name="old-draft.md"]')}`, 10000)
      && /From the top level/.test(await text('[data-testid="files-trash-item-place"]')) && /^Deleted .*\d/.test(await text('[data-testid="files-trash-item-when"]')) && /KB$/.test(await text('[data-testid="files-trash-item-size"]'))
      && /^1 item · \d+ KB$/.test(await text('[data-testid="files-trash-totals"]')), await text('[data-testid="files-trash"]'));
    await click('[data-testid="files-trash-item-restore"]');
    check('Restore: the file is back in the folder and in the tree, the Trash is empty', await app.waitFor(`!!${q('[data-testid="files-trash-none"]')} && !!${q(row)}`, 10000)
      && existsSync(path.join(mine, 'old-draft.md')) && inTrash().length === 0 && (await text('[data-testid="files-trash-totals"]')) === 'Empty', `${await text('[data-testid="files-trash"]')} | ${inTrash().join()}`);
    await click('[data-testid="files-trash-close"]');
    await app.waitFor(`!${q('[data-testid="files-trash-dialog"]')}`, 5000);
    await deleteIt();
    await openMenu();
    await click('[data-testid="files-open-trash"]');
    await app.waitFor(`!!${q('[data-testid="files-trash-item"]')}`, 10000);
    await click('[data-testid="files-trash-empty"]');
    check('Empty Trash asks first, with the count and the size', await app.waitFor(`!!${q('[data-testid="confirm-ok"]')}`, 5000) && /1 item, \d+ KB/.test(await text('[data-testid="confirmation-modal"]')) && inTrash().length === 1, await text('[data-testid="confirmation-modal"]'));
    await click('[data-testid="confirm-ok"]');
    check('...then the file is gone for good: nothing in the trash on the server, nothing came back', await app.waitFor(`!!${q('[data-testid="files-trash-none"]')}`, 10000) && inTrash().length === 0
      && !existsSync(path.join(mine, '.trash', '.info')) && !existsSync(path.join(mine, 'old-draft.md')) && existsSync(path.join(mine, 'hello.sh')), `${inTrash().join()} | ${await text('[data-testid="files-trash"]')}`);
    await click('[data-testid="files-trash-close"]');
    await app.waitFor(`!${q('[data-testid="files-trash-dialog"]')}`, 5000);
    await openMenu();
    check('the menu\'s row says the Trash is empty again', await app.waitFor(`${q('[data-testid="files-open-trash"]')}.textContent === 'Trash (empty)'`, 8000), await text('[data-testid="files-open-trash"]'));
    await escape();
  }

  await click('[data-testid="files-file"][data-file-path="hello.sh"]');
  check('a file of the folder opens, with Run in its toolbar', await app.waitFor(`!!${q('[data-testid="tb-run"]')}`, 15000));
  check('the status bar names the interpreter the RUNNER has for it', await app.waitFor(`/${'sh'}/.test((${q('[data-testid="status-bar-interpreter"]')} || {}).textContent || '')`, 8000) && (await attr('[data-testid="status-bar-interpreter"]', 'data-interpreter-id')) === `detected:${path.join(BIN, 'sh')}`,
    await attr('[data-testid="status-bar-interpreter"]', 'data-interpreter-id'));
  await click('[data-testid="tb-run"]');
  check('Run asks the folder\'s question in the page', await app.waitFor(`!!${q('[data-testid="run-folder-trust"]')}`, 8000));
  const question = await text('[data-testid="run-folder-trust-body"]');
  check('...which says where it runs and what it can reach, and never calls it sandboxed or safe', /server's runner/.test(question) && /your folder on the server/.test(question) && /Only run files you trust/.test(question) && !/sandbox|\bsafe/i.test(question), question);
  await click('[data-testid="run-folder-trust-cancel"]');
  await sleep(800);
  const afterCancel = await app.evaluate(`fetch('/api/server-files/call', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'Jacarium' }, body: JSON.stringify({ channel: 'run.runs', args: [] }) }).then((r) => r.json())`);
  check('Cancel runs nothing', !(await has('[data-testid="run-folder-trust"]')) && afterCancel.ok && afterCancel.runs.length === 0, JSON.stringify(afterCancel));
  await click('[data-testid="tb-run"]');
  await app.waitFor(`!!${q('[data-testid="run-folder-trust-accept"]')}`, 8000);
  await click('[data-testid="run-folder-trust-accept"]');
  check('Run: the file runs in the runner and its output shows in the Run panel', await app.waitFor(`/hello 42 from the runner/.test((${q('[data-testid="run-panel"]')} || {}).textContent || '')`, 15000), await text('[data-testid="run-panel"]'));
  check('...and the next run does not ask again', (await click('[data-testid="run-rerun"]')) && !(await app.waitFor(`!!${q('[data-testid="run-folder-trust"]')}`, 1500)));

  // ---- the runner's indicator ------------------------------------------------------------------------------------------
  const indicator = () => attr('[data-testid="runner-status"]', 'data-runner-status');
  check('the indicator sits in the Run panel\'s header and says Running', await app.waitFor(`(${q('[data-testid="run-panel-header"] [data-testid="runner-status"]')} || { getAttribute() {} }).getAttribute('data-runner-status') === 'running'`, 10000), await indicator());
  const a11y = await app.evaluate(`(() => { const l = ${q('[data-testid="runner-status-label"]')}; const live = ${q('[data-testid="runner-status-announcement"]')}; return { label: l.getAttribute('aria-label'), title: l.getAttribute('title'), text: l.textContent, live: live.getAttribute('aria-live'), role: live.getAttribute('role') }; })()`);
  check('...as a labelled status with a polite live region, and a tooltip that says what runs', /^Runner: Running/.test(a11y.label) && /Runner: Running/.test(a11y.text) && /of yours/.test(a11y.title) && a11y.live === 'polite' && a11y.role === 'status', JSON.stringify(a11y));
  await click('[data-testid="run-tab-terminal"]');
  await app.waitFor(`!!${q('[data-testid="terminal-new"]')}`, 5000);
  await click('[data-testid="terminal-new"]');
  check('a terminal opens (the folder was already allowed), and the indicator counts it', await app.waitFor(`(${q('[data-testid="runner-status"]')}.getAttribute('data-runner-count') || '0') === '1' && !!${q('[data-testid="terminal-title"]')}`, 30000),
    `${await attr('[data-testid="runner-status"]', 'data-runner-count')} ${await text('[data-testid="run-panel-header"]')}`);
  // (the state itself is the control: a click on it opens the menu of what the session offers)
  const runnerMenu = async () => { await click('[data-testid="runner-status-label"]'); return app.waitFor(`!!${q('[data-testid="runner-menu"]')}`, 5000); };
  await runnerMenu();
  check('Running: a click on the state offers Terminate and Restart, not Start', (await has('[data-testid="runner-menu-terminate"]')) && (await has('[data-testid="runner-menu-restart"]')) && !(await has('[data-testid="runner-menu-start"]')));
  await click('[data-testid="runner-status-label"]');
  check('...and a second click closes the menu', await app.waitFor(`!${q('[data-testid="runner-menu"]')}`, 5000));
  // ---- closing the page ends nothing that is running ----------------------------------------------------------------------
  const serverCall = (channel, ...args) => app.evaluate(`fetch('/api/server-files/call', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'Jacarium' }, body: JSON.stringify({ channel: ${JSON.stringify(channel)}, args: ${JSON.stringify(args)} }) }).then((r) => r.json())`);
  const terminalId = ((await serverCall('terminal.all')).terminals || [{}])[0].id;
  await app.evaluate(`fetch('/api/server-files/call', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'Jacarium' }, body: JSON.stringify({ channel: 'terminal.send', args: [${JSON.stringify(terminalId)}, 'echo KEPT-$((20+22))\\n'] }) }).then((r) => r.json())`);
  await sleep(800);
  await app.send('Page.navigate', { url: 'about:blank' });
  let told = false;
  // (a page that is navigated away may be kept by the browser for a while: the server then notices at the websocket's
  // ping timeout, under a minute - a closed tab is noticed at once)
  for (let i = 0; i < 180 && !told; i++) { await sleep(500); told = /no window of account .* is connected: what it runs goes on/.test(backendLog); }
  await sleep(1500);
  check('the page gone for longer than the grace time: the server says so, and stops nothing', told && !/were stopped/.test(backendLog), backendLog.split('\n').filter((l) => /Server Files|socket\.io|transport=/.test(l)).slice(-8).join(' / '));
  await load();
  const kept = await serverCall('terminal.all');
  const replayed = await serverCall('terminal.attach', terminalId);
  check('back again: the terminal is still running, with what it showed', kept.ok && kept.terminals.length === 1 && kept.terminals[0].id === terminalId && kept.terminals[0].running === true && /KEPT-42/.test(replayed.replay || ''), `${JSON.stringify(kept).slice(0, 200)} ${String(replayed.replay).slice(-120)}`);
  const keptRuns = await serverCall('run.runs');
  check('...and so is the program\'s output', keptRuns.ok && keptRuns.runs.some((run) => /hello 42 from the runner/.test(run.output.chunks.map((c) => c.text).join(''))), JSON.stringify(keptRuns).slice(0, 300));
  await goDocuments();
  await app.waitFor(`!!${q('[data-testid="status-bar-run-panel"]')}`, 15000);
  if (!(await has('[data-testid="run-panel"]'))) await click('[data-testid="status-bar-run-panel"]');
  check('...the Run panel shows the session Running with its terminal again', await app.waitFor(`!!${q('[data-testid="runner-status"]')} && ${q('[data-testid="runner-status"]')}.getAttribute('data-runner-status') === 'running' && (${q('[data-testid="runner-status"]')}.getAttribute('data-runner-count') || '0') !== '0'`, 20000), await indicator());
  await click('[data-testid="run-tab-terminal"]');
  check('...and the terminal is in the panel again', await app.waitFor(`!!${q('[data-testid="terminal-title"]')}`, 15000), (await text('[data-testid="run-panel"]')).slice(-300));
  await runnerMenu();
  await click('[data-testid="runner-menu-terminate"]');
  check('Terminate asks first: a terminal of the user\'s runs', await app.waitFor(`!!${q('[data-testid="confirmation-modal"]')}`, 5000) && (await indicator()) === 'running');
  await click('[data-testid="confirm-ok"]');
  check('Terminate: the indicator says Stopped', await app.waitFor(`${q('[data-testid="runner-status"]')}.getAttribute('data-runner-status') === 'stopped'`, 15000), await indicator());
  check('...the terminal is gone from the panel (it ended with the session)', await app.waitFor(`!${q('[data-testid="terminal-title"]')}`, 8000));
  check('...and the change was announced', /Runner: Stopped/.test(await text('[data-testid="runner-status-announcement"]')), await text('[data-testid="runner-status-announcement"]'));
  await runnerMenu();
  check('Stopped: a click on the state offers Start alone', (await has('[data-testid="runner-menu-start"]')) && !(await has('[data-testid="runner-menu-terminate"]')) && !(await has('[data-testid="runner-menu-restart"]')));
  await click('[data-testid="runner-menu-start"]');
  check('Start: Running again, with nothing in it', await app.waitFor(`${q('[data-testid="runner-status"]')}.getAttribute('data-runner-status') === 'running'`, 15000) && (await attr('[data-testid="runner-status"]', 'data-runner-count')) === '0');
  await click('[data-testid="terminal-new"]');
  await app.waitFor(`${q('[data-testid="runner-status"]')}.getAttribute('data-runner-count') === '1'`, 30000);
  await runnerMenu();
  await click('[data-testid="runner-menu-restart"]');
  check('Restart asks first too: a terminal of the user\'s runs', await app.waitFor(`!!${q('[data-testid="confirmation-modal"]')} && /Restart your session/.test(${q('[data-testid="confirmation-modal"]')}.textContent)`, 5000) && (await attr('[data-testid="runner-status"]', 'data-runner-count')) === '1');
  await click('[data-testid="confirm-ok"]');
  check('Restart: Running, and fresh (the terminal it had is gone)', await app.waitFor(`${q('[data-testid="runner-status"]')}.getAttribute('data-runner-status') === 'running' && ${q('[data-testid="runner-status"]')}.getAttribute('data-runner-count') === '0' && !${q('[data-testid="terminal-title"]')}`, 20000),
    `${await indicator()} ${await attr('[data-testid="runner-status"]', 'data-runner-count')}`);

  // ---- Settings > Interpreters: the runner's -----------------------------------------------------------------------------
  await click('[data-testid="status-bar-interpreter"]');
  await app.waitFor(`!!${q('[data-testid="interpreter-configure"]')}`, 5000);
  await click('[data-testid="interpreter-configure"]');
  check('Settings > Interpreters opens', await app.waitFor(`!!${q('[data-testid="interpreters-detected-list"]')}`, 15000));
  const detected = await text('[data-testid="interpreters-detected"]');
  const paths = await app.evaluate(`Array.from(document.querySelectorAll('[data-testid="interpreter-path"]')).map((el) => el.textContent)`);
  check('it lists the interpreters the runner found, with their paths there - and no others', JSON.stringify(paths) === JSON.stringify([path.join(BIN, 'python3'), path.join(BIN, 'sh')]) && /In the runner/.test(detected) && /Found by this server's runner/.test(detected), JSON.stringify(paths));
  const settings = await text('[data-testid="interpreters-settings"]');
  check('there are no interpreters of one\'s own on a server, and the words are the server\'s', !(await has('[data-testid="interpreters-user"]')) && !(await has('[data-testid="block-folder-change"]')) && /with your rights there/.test(settings) && !/sandbox|\bsafe/i.test(settings), settings.slice(0, 300));
  check('an administrator sees the runner itself, read-only, with how to restart it on the server', await app.waitFor(`/Reachable/.test((${q('[data-testid="interpreters-runner"]')} || {}).textContent || '')`, 8000) && /systemctl --user restart jacarium-runner/.test(await text('[data-testid="interpreters-runner"]')) && (await app.evaluate(`${q('[data-testid="interpreters-runner"]')}.querySelectorAll('button').length`)) === 0,
    await text('[data-testid="interpreters-runner"]'));
  await escape();
  await escape();

  // ---- the runner gone ---------------------------------------------------------------------------------------------------
  await stopProcess(runner);
  check('the runner stopped: the indicator says Unavailable without a click', await app.waitFor(`${q('[data-testid="runner-status"]')}.getAttribute('data-runner-status') === 'unavailable'`, 30000), await indicator());
  const gone = await attr('[data-testid="runner-status-label"]', 'title');
  check('...its tooltip says why, that nothing is run anywhere else, and the command an administrator finds out more with', /not reachable/.test(gone) && /Nothing is run anywhere else/.test(gone) && gone.endsWith('The runner is not running. An administrator can find out why, and how to start it, with "jacarium-server doctor" on the server.'), gone);
  check('...and it offers nothing: the state is not a button there', (await app.evaluate(`${q('[data-testid="runner-status-label"]')}.tagName`)) === 'SPAN' && !(await has('[data-testid="runner-menu"]')));
  await click('[data-testid="run-tab-output"]');
  await click('[data-testid="tb-run"]');
  check('Run without a runner: the panel says it is not reachable and that nothing is run in the app', await app.waitFor(`/not reachable/.test(${q('[data-testid="run-panel"]')}.textContent) && /nothing is run in the app itself/.test(${q('[data-testid="run-panel"]')}.textContent)`, 15000), await text('[data-testid="run-panel"]'));
  check('...and the backend started no process of its own for it', !/hello 42/.test(backendLog));

  // ---- signing out stops what the account runs ----------------------------------------------------------------------------
  await startRunner();
  check('the runner is back', await app.waitFor(`${q('[data-testid="runner-status"]')}.getAttribute('data-runner-status') !== 'unavailable'`, 40000), await indicator());
  const working = await serverCall('terminal.start', { cols: 80, rows: 24 });
  await click('[data-testid="status-bar-interpreter"]');
  await app.waitFor(`!!${q('[data-testid="interpreter-configure"]')}`, 5000);
  await click('[data-testid="interpreter-configure"]');
  await app.waitFor(`!!${q('[data-testid="interpreters-detected-list"]')}`, 15000);
  await app.evaluate(`Array.from(document.querySelectorAll('[role="dialog"] button, [role="dialog"] [role="tab"]')).find((el) => el.textContent.trim() === 'General').click()`);
  check('Settings > General has Sign out', working.ok === true && await app.waitFor(`!!${q('[data-testid="sign-out"]')}`, 10000), JSON.stringify(working).slice(0, 200));
  await click('[data-testid="sign-out"]');
  check('Sign out with a terminal running asks first', await app.waitFor(`!!${q('[data-testid="confirm-ok"]')}`, 10000));
  const asked = await text('[data-testid="confirmation-modal"]');
  check('...and says what is running and that signing out stops it', /1 terminal of yours is running on the server/.test(asked) && /stops your running programs and terminals/.test(asked) && /another browser/.test(asked), asked);
  await click('[data-testid="confirm-cancel"]');
  await sleep(800);
  const stillThere = await serverCall('terminal.all');
  check('Cancel: still signed in, the terminal still runs', stillThere.ok === true && stillThere.terminals.some((t) => t.running), JSON.stringify(stillThere).slice(0, 200));
  await click('[data-testid="sign-out"]');
  await app.waitFor(`!!${q('[data-testid="confirm-ok"]')}`, 10000);
  await click('[data-testid="confirm-ok"]');
  check('Sign out: the sign-in page', await app.waitFor(`!!${q('[data-testid="login-form"]')}`, 30000));
  check('...and the server stopped the account\'s programs and terminals', /signed out: its programs and terminals were stopped/.test(backendLog), backendLog.split('\n').filter((l) => /Server Files/.test(l)).slice(-4).join(' / '));
  check('no page error along the way', app.errors.length === 0, app.errors.join(' | '));
} catch (error) {
  if (error.message !== 'no backend') { console.log(`FAIL: the test could not finish: ${error.stack || error}`); failed++; if (backendLog) console.log(backendLog.slice(-1500)); }
} finally {
  await cleanup();
}
console.log(failed ? `${failed} check(s) FAILED` : 'All checks passed');
process.exit(failed ? 1 : 0);
