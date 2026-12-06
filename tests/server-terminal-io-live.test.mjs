#!/usr/bin/env node
/**
 * What a program prints and what is typed into a terminal, between the page and a self-hosted server, over the
 * REAL live connection: the server's bridge (src/transport/serverBridge.js) with the real Socket.IO client and
 * its real options, the Flask backend with accounts, and the real runner (backend/runner/supervisor.py).
 *
 * Why: on a deployed server a terminal showed a cursor and nothing else, and a code block's output appeared
 * only after a reload. Every request of the page worked, but its WebSocket did not open - and the client, told
 * to use a WebSocket first, never tried long-polling. Nothing said so. The other live tests run against the
 * development server, where the WebSocket always opens.
 *
 *   THE WEBSOCKET WORKS: a code block's output arrives; a terminal echoes what is typed.
 *   THE WEBSOCKET IS CUT (plain requests pass - tests/helpers/same-origin-proxy.mjs, `live`): the page connects
 *     all the same, over long-polling; a code block's output and its end arrive without asking again; what is
 *     typed into a terminal goes over that connection and its output comes back. (And the same server is not
 *     reachable at all for a client without `tryAllTransports`: the option is what this is about.)
 *   NOTHING GETS THROUGH: after the second failed attempt the session is told `live-blocked` (the Run panel's
 *     notice), keys typed still reach the terminal over HTTP, and when the connection is back the notice's
 *     state ends and what the terminal printed meanwhile is drawn again.
 *   THE PRODUCTION SHAPE (podman and the image; SKIPs without them): the image with its own entrypoint - Caddy's
 *     TLS front, gunicorn's gthread worker - and the runner container beside it, with this tree's backend and
 *     entrypoint over the image's: the page with its own options connects over a WebSocket (the server
 *     accepts the upgrade), and the same code block and the same terminal work over it and over long-polling
 *     alone. BEHIND A SECOND PROXY that sends the container its own address as Host (seen with Caddy 2.11 and
 *     an HTTPS upstream - the second cause of the same symptom): a page at the name the server was deployed
 *     under (TLS_SAN) connects and works on both transports; a page of another site is refused.
 *       JACARIUM_TEST_IMAGE=localhost/jacarium:latest node tests/server-terminal-io-live.test.mjs
 *
 * Hermetic: ports of its own (LIVE_BACKEND_PORT / LIVE_PROXY_PORT / LIVE_CONTAINER_PORT), a temp HOME for the
 * backend, a temp Files volume, a synthetic account, a temp PATH for the runner with fake interpreters and
 * /bin/sh as the terminal's shell; containers and volumes with a random name of this test's own, removed at
 * the end (only those; no image is touched). Only the processes this test started are ended.
 *
 * Needs a backend Python (backend/venv, or JACARIUM_TEST_PYTHON); skips cleanly otherwise.
 */
import { spawnReaped } from './helpers/reap.mjs';
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { startSameOriginProxy } from './helpers/same-origin-proxy.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FLASK_PORT = Number(process.env.LIVE_BACKEND_PORT || 8273);
const PROXY_PORT = Number(process.env.LIVE_PROXY_PORT || 8274);
const CONTAINER_PORT = Number(process.env.LIVE_CONTAINER_PORT || 8275);
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail ? ' | ' + String(detail).slice(0, 600) : ''}`); if (!ok) failed++; };
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const until = async (test, ms = 15000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await test()) return true; await sleep(100); } return false; };
const portFree = (port) => new Promise((resolve) => { const s = createServer(); s.once('error', () => resolve(false)); s.listen(port, '127.0.0.1', () => s.close(() => resolve(true))); });
const PYTHON = process.env.JACARIUM_TEST_PYTHON || path.join(REPO, 'backend', 'venv', 'bin', 'python');
if (!existsSync(PYTHON)) { console.log('SKIP: no backend Python (backend/venv is missing; set JACARIUM_TEST_PYTHON)'); process.exit(0); }
for (const port of [FLASK_PORT, PROXY_PORT]) if (!(await portFree(port))) { console.log(`SKIP: port ${port} is busy`); process.exit(0); }

const { io } = createRequire(import.meta.url)('socket.io-client');
globalThis.window = { addEventListener() {} };
const { createServerBridge, liveSocketOptions } = await import(pathToFileURL(path.join(REPO, 'src/transport/serverBridge.js')).href);
const trust = await import(pathToFileURL(path.join(REPO, 'src/utils/runFolderTrust.js')).href);

/**
 * A page of a signed-in synthetic user, without a window: the bridge as main.jsx makes it, its fetch carrying
 * the session cookie and the header a page's apiFetch adds, its socket the real client's with the bridge's own
 * options (plus what a browser does by itself: the cookie; `tls` for a self-signed test certificate).
 */
function page(origin, cookie, { tls = {}, socketOptions = (given) => given, asOrigin = '' } = {}) {
  const sockets = [];
  const apiFetch = (url, init = {}) => fetch(url, { ...init, headers: { ...(init.headers || {}), Cookie: cookie, 'X-Requested-With': 'Jacarium' }, ...(tls.dispatcher ? { dispatcher: tls.dispatcher } : {}) });
  const bridge = createServerBridge({ backendUrl: origin, fetch: apiFetch, connect: (url, options) => { const socket = io(url, { ...socketOptions(options), extraHeaders: { cookie, ...(asOrigin ? { origin: asOrigin } : {}) }, reconnectionDelay: 200, reconnectionDelayMax: 400, forceNew: true, ...(tls.socket || {}) }); sockets.push(socket); return socket; } });
  const seen = { run: [], terminal: [], session: [] };
  bridge.run.onEvent((e) => seen.run.push(e));
  bridge.terminal.onEvent((e) => seen.terminal.push(e));
  bridge.session.onChanged((e) => seen.session.push(e));
  // (the folder's question, asked in the page: this user answers Run / Open Terminal)
  const answering = setInterval(() => { if (trust.getFolderTrustQuestion()) trust.answerFolderTrust(true); }, 50);
  const printed = (id) => seen.terminal.filter((e) => e.id === id && e.type === 'data').map((e) => e.data).join('');
  return {
    bridge, seen, printed,
    socket: () => sockets[0],
    transport: () => (sockets[0] && sockets[0].connected ? sockets[0].io.engine.transport.name : null),
    connected: () => until(() => sockets[0] && sockets[0].connected, 15000),
    close() { clearInterval(answering); for (const s of sockets) s.close(); },
  };
}
let blockNumber = 0;
/** A code block of a document runs and its output and end arrive by themselves - nothing is asked again. */
async function runsABlock(p, how) {
  const marker = `block-${crypto.randomBytes(4).toString('hex')}`;
  blockNumber += 1;
  const before = p.seen.run.length;
  const answer = await p.bridge.run.startBlock({ source: { kind: 'document', id: `doc-${blockNumber}`, title: 'Synthetic' }, ordinal: 1, info: 'sh', text: `echo ${marker}\n` }, { consent: 'once' });
  const arrived = answer.ok === true && await until(() => p.seen.run.slice(before).some((e) => e.type === 'exit'));
  const events = p.seen.run.slice(before);
  check(`${how}: a code block's output and its end arrive without asking again`, arrived && JSON.stringify(events.filter((e) => e.type === 'output')).includes(marker), `${JSON.stringify(answer).slice(0, 200)} | ${JSON.stringify(events).slice(0, 300)}`);
}
/** A terminal opens; what is typed goes over the live connection and what the shell prints comes back. */
async function typesIntoATerminal(p, how) {
  const marker = crypto.randomBytes(4).toString('hex');
  const started = await p.bridge.terminal.start({ cols: 80, rows: 24 });
  const id = started && started.terminal && started.terminal.id;
  check(`${how}: a terminal opens`, started.ok === true && typeof id === 'string', JSON.stringify(started).slice(0, 300));
  if (!id) return null;
  let overSocket = 0;
  p.socket().onAnyOutgoing((name) => { if (name === 'terminal:send') overSocket += 1; });
  // (the shell computes the answer: an echo of the keys alone would not contain it)
  await p.bridge.terminal.send(id, `echo "typed-$((40 + 2))-${marker}"\n`);
  const back = await until(() => p.printed(id).includes(`typed-42-${marker}`));
  check(`${how}: what is typed reaches the shell over the live connection and its output comes back`, back && overSocket === 1, `over the socket ${overSocket} | ${JSON.stringify(p.printed(id)).slice(-300)}`);
  return id;
}

const TMP = realpathSync(mkdtempSync(path.join(tmpdir(), 'jstio-')));
const DATA = path.join(TMP, 'data');
const FILES = path.join(TMP, 'files');
const SOCK = path.join(TMP, 's');
const BIN = path.join(TMP, 'bin');
for (const dir of [DATA, FILES, SOCK, BIN, path.join(TMP, 'tmp')]) mkdirSync(dir);
writeFileSync(path.join(BIN, 'sh'), '#!/bin/sh\nexec /bin/sh "$@"\n');
chmodSync(path.join(BIN, 'sh'), 0o755);
symlinkSync('/bin/sleep', path.join(BIN, 'sleep'));
const cleanEnv = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('JACARIUM_')));

let backend = null;
let backendLog = '';
let runner = null;
let proxy = null;
const pages = [];
const stopProcess = async (child) => {
  if (!child || child.exitCode !== null) return;
  const gone = new Promise((resolve) => child.once('exit', resolve));
  try { child.kill('SIGTERM'); } catch { /* gone */ }
  await Promise.race([gone, sleep(8000)]);
};

try {
  runner = spawnReaped(PYTHON, ['-I', path.join(REPO, 'backend', 'runner', 'supervisor.py')], {
    env: { PATH: BIN, JACARIUM_RUN_PATH: BIN, JACARIUM_RUNNER_FILES: FILES, JACARIUM_RUNNER_SOCKET: path.join(SOCK, 'r.sock'), JACARIUM_RUNNER_ISOLATION: 'shared', JACARIUM_RUNNER_ALLOW_UNMOUNTED: '1', JACARIUM_RUNNER_SHELL: '/bin/sh', TMPDIR: path.join(TMP, 'tmp') },
    stdio: 'ignore',
  });
  await until(() => existsSync(path.join(SOCK, 'r.sock')), 10000);
  backend = spawnReaped(PYTHON, ['app.py'], {
    cwd: path.join(REPO, 'backend'),
    env: { ...cleanEnv, HOME: DATA, PORT: String(FLASK_PORT), JACARIUM_AUTH_MODE: 'accounts', JACARIUM_FILES_RUN: 'on', JACARIUM_RUNNER_ALLOW_SHARED: '1', JACARIUM_REPORTS_ROOT: path.join(DATA, 'reports'), JACARIUM_KNOWN_HOSTS: path.join(DATA, '.ssh', 'known_hosts'),
      JACARIUM_RUNNER_SOCKET: path.join(SOCK, 'r.sock'), PYTHONUNBUFFERED: '1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  backend.stdout.on('data', (d) => { backendLog += d; });
  backend.stderr.on('data', (d) => { backendLog += d; });
  const up = await until(async () => { try { return (await fetch(`http://127.0.0.1:${FLASK_PORT}/health`)).ok; } catch { return false; } }, 50000);
  if (!up) { check('the backend starts', false, backendLog.slice(-800)); throw new Error('no backend'); }

  let live = 'pass';
  proxy = await startSameOriginProxy({ port: PROXY_PORT, backendPort: FLASK_PORT, appPort: FLASK_PORT, live: () => live });
  const origin = `http://127.0.0.1:${PROXY_PORT}`;
  const setupCode = readFileSync(path.join(DATA, 'setup-code'), 'utf8').trim();
  const created = await fetch(`${origin}/api/auth/setup`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'Jacarium' }, body: JSON.stringify({ setupCode, username: 'alice', password: 'alices password', displayName: 'Alice Example' }) });
  const cookie = (created.headers.getSetCookie() || []).map((c) => c.split(';')[0]).join('; ');
  check('the synthetic account is created and signed in', created.status === 201 && cookie.length > 0, String(created.status));

  // --- the websocket works ---------------------------------------------------------------------------------------------
  let p = page(origin, cookie); pages.push(p);
  check('the page connects over a WebSocket', await p.connected() && p.transport() === 'websocket', String(p.transport()));
  await runsABlock(p, 'a WebSocket');
  await typesIntoATerminal(p, 'a WebSocket');
  p.close();

  // --- the websocket is cut: long-polling --------------------------------------------------------------------------------
  live = 'no-websocket';
  const old = page(origin, cookie, { socketOptions: (given) => ({ ...given, tryAllTransports: false }) }); pages.push(old);
  await sleep(2500);
  check('a client that tries the WebSocket alone never connects to this server (what the page did)', old.socket().connected === false && old.bridge.session.live() === 'blocked', `${old.socket().connected} ${old.bridge.session.live()}`);
  old.close();
  check('the bridge\'s options try a WebSocket first and long-polling when that fails', JSON.stringify(liveSocketOptions().transports) === '["websocket","polling"]' && liveSocketOptions().tryAllTransports === true && liveSocketOptions().withCredentials === true);
  p = page(origin, cookie); pages.push(p);
  check('with the WebSocket cut the page connects all the same, over long-polling', await p.connected() && p.transport() === 'polling' && p.bridge.session.live() === 'connected' && !p.seen.session.some((e) => e.state === 'live-blocked'), `${p.transport()} ${p.bridge.session.live()}`);
  await runsABlock(p, 'long-polling');
  const kept = await typesIntoATerminal(p, 'long-polling');

  // --- nothing gets through ---------------------------------------------------------------------------------------------
  live = 'none';
  p.socket().io.engine.close();   // (the connection drops, as when the network does)
  const told = await until(() => p.seen.session.some((e) => e.state === 'live-blocked'), 15000);
  check('nothing of the live connection gets through: the session is told so, once, after the second failed attempt', told && p.bridge.session.live() === 'blocked' && p.seen.session.filter((e) => e.state === 'live-blocked').length === 1, JSON.stringify(p.seen.session));
  const typed = await p.bridge.terminal.send(kept, 'echo "while-away-$((6 * 7))"\n');
  check('...keys typed meanwhile still reach the terminal, over HTTP', typed && typed.ok === true, JSON.stringify(typed));
  const printedBefore = p.printed(kept).length;
  live = 'no-websocket';
  const again = await until(() => p.socket().connected && p.bridge.session.live() === 'connected', 15000);
  check('the connection is back: the blocked state ends', again && p.seen.session.some((e, i) => e.state === 'connected' && i > p.seen.session.findIndex((s) => s.state === 'live-blocked')), `${p.bridge.session.live()} ${JSON.stringify(p.seen.session.slice(-3))}`);
  check('...and what the terminal printed meanwhile is drawn again from what the server kept', await until(() => p.printed(kept).slice(printedBefore).includes('while-away-42')), JSON.stringify(p.printed(kept).slice(printedBefore)).slice(-300));
  p.close();
} catch (error) {
  if (error.message !== 'no backend') { check('the test ran to its end', false, error.stack || error.message); }
} finally {
  for (const p of pages) p.close();
  if (proxy) await proxy.close().catch(() => {});
  await stopProcess(backend);
  await stopProcess(runner);
  rmSync(TMP, { recursive: true, force: true });   // (this test's own temp directory)
}

// --- the production shape: the image's entrypoint (Caddy's TLS front, gunicorn gthread) and the runner container ---------
const IMAGE = process.env.JACARIUM_TEST_IMAGE || 'localhost/jacarium:latest';
const podman = (args, options = {}) => spawnSync('podman', args, { encoding: 'utf8', timeout: 120000, ...options });
const containerSkip = podman(['--version']).status !== 0 ? 'podman is not installed'
  : podman(['image', 'exists', IMAGE]).status !== 0 ? `the image ${IMAGE} is not there (set JACARIUM_TEST_IMAGE)`
    : !(await portFree(CONTAINER_PORT)) ? `port ${CONTAINER_PORT} is busy` : '';
if (containerSkip) console.log(`SKIP (the production shape): ${containerSkip}`);
else {
  const ID = `jacarium-tio-test-${crypto.randomBytes(4).toString('hex')}`;
  const own = { containers: [], volumes: [] };
  const containerPages = [];
  try {
    for (const volume of [`${ID}-data`, `${ID}-files`, `${ID}-sock`]) { podman(['volume', 'create', volume]); own.volumes.push(volume); }
    // the runner as deploy/jacarium-runner.container starts it (the tree's runner code over the image's, read-only)
    let r = podman(['run', '--detach', '--name', `${ID}-runner`, '--user', '0:0', '--cap-drop=all', '--cap-add=setuid', '--cap-add=setgid', '--cap-add=chown', '--cap-add=kill', '--security-opt', 'no-new-privileges', '--read-only', '--tmpfs', '/tmp',
      '--image-volume', 'ignore', '--pids-limit', '512', '--memory', '1g', '--network', 'none', '-e', 'JACARIUM_RUN_PATH=/usr/local/bin:/usr/bin:/bin', '-v', `${ID}-files:/files`, '-v', `${ID}-sock:/run/jacarium-runner`,
      '-v', `${path.join(REPO, 'backend', 'runner')}:/app/backend/runner:ro`, '--entrypoint', '/usr/bin/python3.14', IMAGE, '-I', '/app/backend/runner/supervisor.py']);
    own.containers.push(`${ID}-runner`);
    // the app: the entrypoint, Caddy on 8443 with its self-signed certificate and gunicorn behind it - this tree's
    // entrypoint, Caddyfile and backend sources over the image's (read-only), so what is tested is this tree
    const treeBackend = spawnSync('sh', ['-c', 'ls *.py'], { cwd: path.join(REPO, 'backend'), encoding: 'utf8' }).stdout.trim().split('\n').filter(Boolean);
    const tree = [['deploy/entrypoint.sh', '/app/entrypoint.sh'], ['deploy/Caddyfile', '/app/Caddyfile'], ...treeBackend.map((f) => [`backend/${f}`, `/app/backend/${f}`])]
      .flatMap(([from, to]) => ['-v', `${path.join(REPO, from)}:${to}:ro`]);
    r = podman(['run', '--detach', '--name', `${ID}-app`, '-p', `127.0.0.1:${CONTAINER_PORT}:8443`, '-e', 'JACARIUM_AUTH_MODE=accounts', '-e', 'JACARIUM_FILES_RUN=on', '-e', 'JACARIUM_CENTRAL=off', '-e', 'TLS_SAN=DNS:console.test',
      '-v', `${ID}-data:/data`, '-v', `${ID}-sock:/run/jacarium-runner`, ...tree, IMAGE]);
    own.containers.push(`${ID}-app`);
    check('the production shape: the app container starts with the entrypoint', r.status === 0, r.stderr);
    const { Agent } = createRequire(import.meta.url)('undici');
    const dispatcher = new Agent({ connect: { rejectUnauthorized: false } });   // (this container's own self-signed certificate)
    const origin = `https://127.0.0.1:${CONTAINER_PORT}`;
    const healthy = await until(async () => { try { return (await fetch(`${origin}/health`, { dispatcher })).ok; } catch { return false; } }, 90000);
    const processes = podman(['exec', `${ID}-app`, 'sh', '-c', 'cat /proc/[0-9]*/cmdline | tr "\\0" " "']).stdout;
    check('...gunicorn\'s gthread worker behind Caddy\'s TLS front', healthy && /gunicorn.*--worker-class gthread/.test(processes) && /caddy run/.test(processes), `${healthy} ${processes.slice(0, 300)}`);
    const setupCode = podman(['exec', `${ID}-app`, 'cat', '/data/setup-code']).stdout.trim();
    const created = await fetch(`${origin}/api/auth/setup`, { method: 'POST', dispatcher, headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'Jacarium' }, body: JSON.stringify({ setupCode, username: 'alice', password: 'alices password', displayName: 'Alice Example' }) });
    const cookie = (created.headers.getSetCookie() || []).map((c) => c.split(';')[0]).join('; ');
    check('...a synthetic account signs in', created.status === 201 && cookie.length > 0, String(created.status));
    const tls = { dispatcher, socket: { rejectUnauthorized: false } };
    // BEHIND A SECOND PROXY that does not pass the browser's Host on (seen with Caddy 2.11 and an HTTPS upstream): the page is
    // at https://console.test, the backend sees this container's own address as Host. The name is one the server
    // was deployed under (TLS_SAN), so its live connections are the server's own - each of them, both transports.
    for (const [how, socketOptions, transport, asOrigin] of [
      ['a WebSocket', (given) => given, 'websocket', ''],
      ['long-polling alone', (given) => ({ ...given, transports: ['polling'] }), 'polling', ''],
      ['a WebSocket from the deployed name behind a second proxy', (given) => given, 'websocket', 'https://console.test'],
      ['long-polling from the deployed name behind a second proxy', (given) => ({ ...given, transports: ['polling'] }), 'polling', 'https://console.test'],
    ]) {
      const p = page(origin, cookie, { tls, socketOptions, asOrigin }); containerPages.push(p);
      check(`the production shape, ${how}: the page connects over it`, await p.connected() && p.transport() === transport, String(p.transport()));
      await runsABlock(p, `the production shape, ${how}`);
      await typesIntoATerminal(p, `the production shape, ${how}`);
      p.close();
    }
    const stranger = page(origin, cookie, { tls, asOrigin: 'https://elsewhere.test' }); containerPages.push(stranger);
    const refused = await until(() => stranger.bridge.session.live() === 'blocked', 15000);
    check('the production shape: a page of another site is still refused, on both transports, and the session says the live connection is blocked', refused && stranger.socket().connected === false, stranger.bridge.session.live());
    stranger.close();
    const log = podman(['logs', `${ID}-app`]);
    check('...and the server refused no WebSocket upgrade as such (gunicorn\'s gthread worker passes it on)', !/Invalid websocket upgrade/.test(log.stdout + log.stderr));
    if (failed) console.log(`--- the app container's log ---\n${(log.stdout + log.stderr).split('\n').slice(-40).join('\n')}`);
  } catch (error) {
    check('the production shape ran to its end', false, error.stack || error.message);
  } finally {
    for (const p of containerPages) p.close();
    // (this test's own containers and volumes, by their names; no image is removed)
    for (const name of own.containers) podman(['rm', '--force', '--time', '2', name]);
    for (const name of own.volumes) podman(['volume', 'rm', name]);
  }
}

console.log(failed ? `\n${failed} check(s) FAILED` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
