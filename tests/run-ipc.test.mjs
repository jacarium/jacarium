#!/usr/bin/env node
/**
 * The Run panel's IPC (electron/run-ipc.cjs) with stand-ins for Electron, over a real Files library on a temp
 * folder, a fake python3 on a temp PATH and synthetic scripts:
 *
 *   - the preload invokes exactly the channels the main process handles;
 *   - the state lists the languages, the detected interpreters (the fake python3, the folder's .venv) and the
 *     extensions that can be run; a scan is started by the first question and never blocks the answer, and it
 *     never starts the interpreter of the folder's own virtual environment;
 *   - Run: the FIRST run in a folder is confirmed with a native dialog that names the folder (Cancel: nothing
 *     is started; Run: remembered, not asked again; "forget" asks again); the program's stdout and stderr
 *     arrive as events and the exit code is reported; the working directory is the file's folder, or the
 *     Files folder when the setting says so; the environment is the login environment given - not the app's
 *     own process.env - plus the interpreter's;
 *   - confinement: a path outside the folder (.., absolute, through a symbolic link), a folder, one of the
 *     library's own temp files and a missing file are refused and nothing is started; so is a run with no
 *     Files folder at all. A name an explorer hides (a version-control folder) is part of the folder like any
 *     other - "Show hidden files" lists it - so a file in it runs and a terminal starts in it;
 *   - no shell: a file whose name has spaces, `;` and `$(...)` runs, and nothing in the name is executed;
 *   - Stop ends the run; input reaches it; one live run per file;
 *   - the interpreter of a file: chosen per file and per folder, remembered in the saved settings (per Files
 *     folder) and still there after a restart; an interpreter that is not a candidate is refused;
 *   - a user-defined interpreter's binary comes from the native picker only (a path sent by the window is
 *     ignored); its arguments, environment, working directory and extensions are used; it can be deleted;
 *   - quitting with programs running asks (Cancel keeps the app and the programs; Stop and Quit ends them);
 *   - with the scan switched off (JACARIUM_RUN_SCAN=off: how every other test starts the app) nothing of the
 *     machine is looked for or asked;
 *   - terminals (a stand-in terminal manager records what it is asked): the first terminal in a folder is
 *     confirmed natively like the first run, and one answer covers both; a terminal is the login environment's
 *     shell (never a path from the window) as a login shell, in a folder of the Files folder named relatively
 *     (outside it: refused), with the login environment; "Run in: Terminal" hands the SAME executable and
 *     argument array to a terminal of the run's own; a busy terminal is counted when the app quits and every
 *     terminal is closed with it; without a Files folder a terminal starts in the home folder.
 *
 * SAFETY: temp directories only; the dialogs are stand-ins; the only processes are this test's own scripts,
 * started and ended through the manager under test (by their own process group). POSIX only.
 *
 * Run: node tests/run-ipc.test.mjs
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const { installRunIpc, displayCommand, CHANNELS, EVENTS } = require(path.join(repo, 'electron', 'run-ipc.cjs'));
const { createFsLibrary } = require(path.join(repo, 'electron', 'fs-library.cjs'));

let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail ? ' | ' + String(detail).slice(0, 700) : ''}`); if (!ok) failed++; };
if (process.platform === 'win32') { console.log('SKIP: the synthetic scripts are POSIX shell scripts'); process.exit(0); }

const WORK = await fsp.realpath(await fsp.mkdtemp(path.join(os.tmpdir(), 'jacarium-run-ipc-')));
const HOME = path.join(WORK, 'home');
const BIN = path.join(WORK, 'bin');
const ROOT = path.join(HOME, 'Library folder');
const OUTSIDE = path.join(WORK, 'outside');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const waitFor = async (fn, ms = 8000, step = 40) => { const end = Date.now() + ms; let last; while (Date.now() < end) { last = await fn(); if (last) return last; await sleep(step); } return last; };
const write = async (file, body, mode = 0o644) => { await fsp.mkdir(path.dirname(file), { recursive: true }); await fsp.writeFile(file, body, { mode }); return file; };
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (error) { return error.code === 'EPERM'; } };   // (signal 0 asks, it signals nothing)
// a "python" that answers --version and otherwise runs the file as a shell script (no real Python is needed)
const fakePython = (version) => `#!/bin/sh\nif [ "$1" = "--version" ]; then echo "Python ${version}"; exit 0; fi\nexec /bin/sh "$@"\n`;

/** A terminal manager that records what it is asked (no pseudo-terminal is opened by this test). */
function fakeTerminals() {
  const log = { created: [], closed: [], written: [], resized: [], busy: 0, closedAll: 0, available: true };
  let n = 0;
  const live = new Map();
  return {
    log,
    availability: () => (log.available ? { ok: true } : { ok: false, code: 'no-pty', message: 'Terminals are not available on this computer: the terminal component could not be loaded.' }),
    create: (spec) => {
      if (spec.kind === 'run' && [...live.values()].some((t) => t.key === spec.key)) return { ok: false, code: 'already-running', message: 'already', id: [...live.values()].find((t) => t.key === spec.key).id };
      const terminal = { id: `term-${++n}`, kind: spec.kind, key: spec.key || null, title: spec.title, cwd: spec.cwdLabel, running: true };
      live.set(terminal.id, terminal);
      log.created.push(spec);
      return { ok: true, terminal };
    },
    close: (id) => { log.closed.push(id); return live.delete(id) ? { ok: true } : { ok: false, code: 'not-found', message: 'gone' }; },
    closeAll: () => { log.closedAll++; const count = live.size; live.clear(); return count; },
    write: (id, data) => { log.written.push([id, data]); return live.has(id) ? { ok: true } : { ok: false, code: 'not-running', message: 'ended' }; },
    resize: (id, cols, rows) => { log.resized.push([id, cols, rows]); return { ok: true, cols, rows }; },
    ack: () => ({ ok: true }),
    attach: (id) => (live.has(id) ? { ok: true, terminal: live.get(id), replay: 'earlier output' } : { ok: false, code: 'not-found', message: 'gone' }),
    rename: (id, title) => { const t = live.get(id); if (!t) return { ok: false, code: 'not-found', message: 'gone' }; t.title = title; return { ok: true, terminal: t }; },
    list: () => [...live.values()],
    liveCount: () => live.size,
    busyCount: () => log.busy,
  };
}

function standIns(savedSettings, { root = ROOT, shell = null } = {}) {
  const handlers = new Map();
  const sent = [];
  const appListeners = {};
  const dialogs = { messages: [], answers: [], picks: [], sync: [], syncAnswers: [] };
  const electron = {
    ipcMain: { handle: (channel, fn) => handlers.set(channel, fn) },
    dialog: {
      showMessageBox: async (...args) => { dialogs.messages.push(args[args.length - 1]); return { response: dialogs.answers.length ? dialogs.answers.shift() : 1 }; },
      showMessageBoxSync: (...args) => { dialogs.sync.push(args[args.length - 1]); return dialogs.syncAnswers.length ? dialogs.syncAnswers.shift() : 1; },
      showOpenDialog: async () => { const pick = dialogs.picks.shift(); return pick ? { canceled: false, filePaths: [pick] } : { canceled: true, filePaths: [] }; },
    },
    app: { on: (name, fn) => { appListeners[name] = fn; } },
    windows: () => [{ isDestroyed: () => false, webContents: { send: (channel, payload) => sent.push({ channel, payload }) } }],
    windowOf: () => null,
  };
  const state = { library: root ? createFsLibrary({ root, trash: async () => {} }) : null };
  const env = { PATH: `${BIN}`, HOME, FROM_LOGIN_ENV: 'yes', ...(shell ? { SHELL: shell } : {}) };
  const terminals = fakeTerminals();
  const installed = installRunIpc(electron, {
    readSettings: () => savedSettings,
    saveSettings: (partial) => { Object.assign(savedSettings, JSON.parse(JSON.stringify(partial))); },
    library: () => state.library,
    loginEnv: async () => ({ env, source: 'launch' }),
    home: HOME,
    managerOptions: { flushMs: 20, killGraceMs: 500 },
    terminals,
    detectOptions: { commonDirs: [] },   // (only the temp PATH is searched: never this machine's real interpreters)
  });
  const invoke = (channel, ...args) => handlers.get(channel)({ sender: {} }, ...args);
  const events = (key) => sent.filter((s) => s.channel === 'run:event' && s.payload.key === key).map((s) => s.payload);
  const output = (key, stream) => events(key).filter((e) => e.type === 'output').flatMap((e) => e.chunks).filter((c) => !stream || c.stream === stream).map((c) => c.text).join('');
  const exited = (key) => events(key).find((e) => e.type === 'exit');
  return { handlers, sent, dialogs, invoke, events, output, exited, installed, appListeners, state, terminals: terminals.log };
}

try {
  await write(path.join(BIN, 'python3'), fakePython('3.12.7'), 0o755);
  // (the folder's own interpreter: a scan must never start it - asked for its version it would leave a mark)
  const VENV_STARTED = path.join(WORK, 'VENV-ASKED-BY-A-SCAN');
  await write(path.join(ROOT, '.venv', 'bin', 'python'), `#!/bin/sh\nif [ "$1" = "--version" ]; then echo asked >> "${VENV_STARTED}"; echo "Python 9.9.9"; exit 0; fi\nexec /bin/sh "$@"\n`, 0o755);
  await write(path.join(ROOT, '.venv', 'pyvenv.cfg'), 'home = /usr/bin\nversion = 3.11.0\n');
  await write(path.join(ROOT, 'hello.py'), 'echo "hello out"\necho "hello err" >&2\necho "cwd=$(pwd)"\necho "login=$FROM_LOGIN_ENV secret=$JACARIUM_TEST_APP_SECRET venv=$VIRTUAL_ENV unbuffered=$PYTHONUNBUFFERED"\nexit 4\n');
  await write(path.join(ROOT, 'tools', 'deep', 'where.py'), 'echo "cwd=$(pwd)"\n');
  await write(path.join(ROOT, 'tools', 'wait.py'), 'echo "ready"\nread line\necho "got: $line"\n/bin/sleep 15\n');
  const ODD = 'tools/odd name; touch INJECTED $(touch INJECTED2).py';
  await write(path.join(ROOT, ODD), 'echo "odd ran"\n');
  await write(path.join(ROOT, 'notes.md'), '# notes\n');
  await write(path.join(ROOT, 'game.lua'), 'echo "lua ran: $LUA_MODE in $(pwd) args=$JAC_ARGS"\n');
  await write(path.join(OUTSIDE, 'evil.py'), 'echo "outside ran" > "$(dirname "$0")/RAN"\n');
  await fsp.symlink(path.join(OUTSIDE, 'evil.py'), path.join(ROOT, 'link.py'));
  await fsp.symlink(OUTSIDE, path.join(ROOT, 'linked-dir'));
  await write(path.join(ROOT, '.git', 'hook.py'), 'echo "git"\n');
  await write(path.join(ROOT, '.save.py.0a1b2c.jacarium-tmp'), 'echo "temp"\n');
  await write(path.join(ROOT, 'work.jacarium-tmp', 'inner.py'), 'echo "temp"\n');
  process.env.JACARIUM_TEST_APP_SECRET = 'the-apps-own-token';   // (what the app's settings put into process.env)

  const saved = {};
  let t = standIns(saved);

  // --- the bridge ---------------------------------------------------------------------------------------------
  const preload = fs.readFileSync(path.join(repo, 'electron', 'preload.cjs'), 'utf8');
  const invoked = Array.from(preload.matchAll(/ipcRenderer\.invoke\('((?:run|terminal):[a-z-]+)'/g), (m) => m[1]).sort();
  check('the preload invokes exactly the channels the main process handles', JSON.stringify(invoked) === JSON.stringify([...CHANNELS].sort()) && JSON.stringify(Array.from(t.handlers.keys()).sort()) === JSON.stringify([...CHANNELS].sort()), `${invoked.join(',')} vs ${Array.from(t.handlers.keys()).sort().join(',')}`);
  check('...and listens to exactly its events', EVENTS.every((e) => preload.includes(`ipcRenderer.on('${e}'`)));
  check('no run channel takes a command line or a program path from the window', !/run:(exec|command|spawn|shell)/.test(preload) && !/usePickedBinary.*path/.test(preload));

  // --- the state, the scan --------------------------------------------------------------------------------------
  let answer = await t.invoke('run:status');
  check('the first question answers at once and starts a scan in the background', answer.ok === true && answer.state.scanning === true && answer.state.languages.some((l) => l.id === 'python' && l.extensions.includes('.py')), JSON.stringify(answer.state && { s: answer.state.scanning }));
  await waitFor(() => t.sent.some((s) => s.channel === 'run:state-changed' && s.payload.scanning === false));
  let state = (await t.invoke('run:status')).state;
  const venvId = `detected:${path.join(ROOT, '.venv', 'bin', 'python')}`;
  const pathId = `detected:${path.join(BIN, 'python3')}`;
  check('the fake python3 on the temp PATH and the folder\'s .venv are detected, with versions', state.detected.some((d) => d.id === pathId && d.version === '3.12.7') && state.detected.some((d) => d.id === venvId && d.label === 'Python 3.11.0 (.venv)' && d.source === 'venv'), JSON.stringify(state.detected.map((d) => d.label)));
  check('the scan did not start the folder\'s own interpreter (nothing of the Files folder runs before the user says so): its version is from pyvenv.cfg', !fs.existsSync(VENV_STARTED));
  check('the extensions that can be run here are told (the Run button shows for them)', state.runnable.includes('.py') && !state.runnable.includes('.rb') && !state.runnable.includes('.md'), state.runnable.join(','));
  check('the scan result is kept in the per-device settings (the next start shows it at once)', saved.runPanel.detected.length === state.detected.length && saved.runPanel.scannedAt > 0 && saved.runPanel.scannedRoot === ROOT);
  check('paths are shown relative to the home folder', state.folder === '~/Library folder' && state.detected.find((d) => d.id === venvId).path === '~/Library folder/.venv/bin/python');

  // --- the first run asks ---------------------------------------------------------------------------------------
  let resolution = (await t.invoke('run:resolve', 'hello.py')).resolution;
  check('a file resolves to its interpreter: the folder\'s virtual environment by default', resolution.runnable === true && resolution.interpreter.id === venvId && resolution.reason === 'auto' && resolution.languageLabel === 'Python' && resolution.candidates.length === 2, JSON.stringify(resolution));
  check('a file nothing runs resolves to "not runnable"', (await t.invoke('run:resolve', 'notes.md')).resolution.runnable === false);
  answer = await t.invoke('run:start', 'hello.py');
  check('the first run in a folder asks with a native dialog that names the folder; Cancel starts nothing', answer.ok === false && answer.code === 'not-trusted' && t.dialogs.messages.length === 1 && t.dialogs.messages[0].detail.includes('~/Library folder') && /your rights/.test(t.dialogs.messages[0].detail) && t.dialogs.messages[0].defaultId === 1 && t.installed.manager.liveCount() === 0 && t.events('hello.py').length === 0, JSON.stringify(t.dialogs.messages[0]));
  t.dialogs.answers.push(0);
  answer = await t.invoke('run:start', 'hello.py');
  await waitFor(() => t.exited('hello.py'));
  check('Run starts it: stdout and stderr arrive as separate streams', answer.ok === true && t.output('hello.py', 'out').startsWith('hello out\n') && t.output('hello.py', 'err') === 'hello err\n', JSON.stringify([t.output('hello.py', 'out'), t.output('hello.py', 'err')]));
  check('the exit code is reported', t.exited('hello.py').run.exitCode === 4 && t.exited('hello.py').run.running === false);
  check('the header says the command as the user would type it, the folder and the interpreter', answer.run.command === '~/Library\\ folder/.venv/bin/python hello.py'.replace('\\ ', ' ').replace('~/Library folder/.venv/bin/python', "'~/Library folder/.venv/bin/python'") && answer.run.cwd === '~/Library folder' && answer.run.interpreter === 'Python 3.11.0 (.venv)', JSON.stringify(answer.run));
  check('the working directory is the file\'s folder', t.output('hello.py').includes(`cwd=${ROOT}\n`));
  check('the environment is the login environment plus the interpreter\'s - never the app\'s own process.env', t.output('hello.py').includes(`login=yes secret= venv=${path.join(ROOT, '.venv')} unbuffered=1`), t.output('hello.py'));
  check('the folder is remembered as trusted: the next run does not ask', saved.runPanel.trusted.includes(ROOT) && (await t.invoke('run:start', 'tools/deep/where.py')).ok === true && t.dialogs.messages.length === 2);
  await waitFor(() => t.exited('tools/deep/where.py'));
  check('a file in a sub-folder runs in that sub-folder', t.output('tools/deep/where.py') === `cwd=${path.join(ROOT, 'tools', 'deep')}\n`, t.output('tools/deep/where.py'));
  await t.invoke('run:clear', 'tools/deep/where.py');
  t.sent.length = 0;
  answer = await t.invoke('run:save-settings', { cwd: 'root', runIn: 'nonsense', defaults: { python: 'detected:/not/known' } });
  check('the working-directory setting is saved; unknown values and unknown interpreters are not', answer.state.cwd === 'root' && answer.state.runIn === 'output' && saved.runPanel.cwd === 'root' && !answer.state.defaults.python);
  await t.invoke('run:start', 'tools/deep/where.py');
  await waitFor(() => t.exited('tools/deep/where.py'));
  check('...and with "Files folder" a file runs in the Files folder', t.output('tools/deep/where.py') === `cwd=${ROOT}\n`, t.output('tools/deep/where.py'));
  await t.invoke('run:save-settings', { cwd: 'file' });

  // --- confinement ----------------------------------------------------------------------------------------------
  const refused = {};
  for (const rel of ['../outside/evil.py', path.join(OUTSIDE, 'evil.py'), 'link.py', 'linked-dir/evil.py', 'tools', '.save.py.0a1b2c.jacarium-tmp', 'work.jacarium-tmp/inner.py', 'missing.py', '', 'tools/../../outside/evil.py', 'a\\b.py']) refused[rel] = await t.invoke('run:start', rel);
  check('a path outside the folder (.., absolute, a symbolic link), a folder, the library\'s own temp files and a missing file are refused', Object.values(refused).every((a) => a.ok === false) && refused['.save.py.0a1b2c.jacarium-tmp'].code === 'invalid-path' && refused['work.jacarium-tmp/inner.py'].code === 'invalid-path' && refused['link.py'].code === 'outside-root' && refused['linked-dir/evil.py'].code === 'outside-root' && refused['missing.py'].code === 'not-found' && refused['../outside/evil.py'].code === 'invalid-path', JSON.stringify(Object.fromEntries(Object.entries(refused).map(([k, v]) => [k, v.code]))));
  check('...and nothing was started for any of them', !fs.existsSync(path.join(OUTSIDE, 'RAN')) && t.sent.filter((s) => s.channel === 'run:event' && s.payload.type === 'started').length === 1);
  answer = await t.invoke('run:start', '.git/hook.py');
  await waitFor(() => t.exited('.git/hook.py'));
  check('a file under a name an explorer hides is part of the folder: it runs, in its own folder', answer.ok === true && t.output('.git/hook.py') === 'git\n' && t.sent.filter((s) => s.channel === 'run:event' && s.payload.type === 'started').length === 2, JSON.stringify({ answer, output: t.output('.git/hook.py') }));
  check('a file no interpreter runs is refused with words that say where to add one', (await t.invoke('run:start', 'notes.md')).code === 'no-interpreter' && /Settings > Interpreters/.test((await t.invoke('run:start', 'notes.md')).message));

  // --- no shell -------------------------------------------------------------------------------------------------
  answer = await t.invoke('run:start', ODD);
  await waitFor(() => t.exited(ODD));
  check('a file whose name has spaces, ; and $(...) runs', answer.ok === true && t.output(ODD) === 'odd ran\n' && t.exited(ODD).run.exitCode === 0, JSON.stringify(answer));
  check('...and nothing in its name was executed', !fs.existsSync(path.join(ROOT, 'tools', 'INJECTED')) && !fs.existsSync(path.join(ROOT, 'tools', 'INJECTED2')) && !fs.existsSync(path.join(ROOT, 'INJECTED')));
  check('the header line quotes such a name (it is text to read, never executed)', answer.run.command.endsWith(`'odd name; touch INJECTED $(touch INJECTED2).py'`) && displayCommand('/bin/x', ["it's"], {}) === `/bin/x 'it'\\''s'`, answer.run.command);

  // --- Stop, input, one run per file ----------------------------------------------------------------------------
  answer = await t.invoke('run:start', 'tools/wait.py');
  await waitFor(() => t.output('tools/wait.py').includes('ready'));
  const pid = answer.run.pid;
  check('a second Run of a file that is running is refused', (await t.invoke('run:start', 'tools/wait.py')).code === 'already-running');
  check('the input line reaches the program', (await t.invoke('run:input', 'tools/wait.py', 'typed line\n')).ok === true && (await waitFor(() => t.output('tools/wait.py').includes('got: typed line'))) === true, t.output('tools/wait.py'));
  check('the list of runs has the output so far (a window that opens later shows it)', (await t.invoke('run:runs')).runs.find((r) => r.key === 'tools/wait.py').output.chunks.map((c) => c.text).join('').includes('got: typed line'));
  answer = await t.invoke('run:stop', 'tools/wait.py');
  await waitFor(() => t.exited('tools/wait.py') && !alive(pid));
  check('Stop ends the run: its process is gone', answer.ok === true && !alive(pid) && t.exited('tools/wait.py').run.signal === 'SIGTERM', String(pid));
  check('stopping or writing to a run that is over is refused', (await t.invoke('run:stop', 'tools/wait.py')).ok === false && (await t.invoke('run:input', 'tools/wait.py', 'x')).ok === false && (await t.invoke('run:end-input', 'tools/wait.py')).ok === false);

  // --- the interpreter of a file ----------------------------------------------------------------------------------
  resolution = (await t.invoke('run:choose', 'hello.py', pathId, 'file')).resolution;
  check('an interpreter chosen for a file is the file\'s', resolution.interpreter.id === pathId && resolution.reason === 'file' && saved.runPanel.choices[ROOT].files['hello.py'] === pathId);
  check('...and only that file\'s', (await t.invoke('run:resolve', 'tools/wait.py')).resolution.interpreter.id === venvId);
  resolution = (await t.invoke('run:choose', 'tools/wait.py', pathId, 'folder')).resolution;
  check('an interpreter chosen for a folder applies to the files inside it', resolution.reason === 'folder' && resolution.folder === 'tools' && (await t.invoke('run:resolve', 'tools/deep/where.py')).resolution.interpreter.id === pathId && saved.runPanel.choices[ROOT].folders.tools.python === pathId);
  check('...and not to files outside it', (await t.invoke('run:resolve', 'other.py')).resolution.interpreter.id === venvId);
  check('an interpreter that cannot run the file is refused', (await t.invoke('run:choose', 'hello.py', 'detected:/bin/ls', 'file')).code === 'unknown-interpreter' && (await t.invoke('run:choose', 'tools/wait.py', pathId, 'folder', 'elsewhere')).code === 'invalid-path');
  await t.invoke('run:start', 'hello.py');
  await waitFor(() => t.events('hello.py').filter((e) => e.type === 'exit').length === 1 || t.exited('hello.py'));
  await sleep(200);
  check('the chosen interpreter is the one that runs (no virtual environment now)', t.output('hello.py').includes('venv= unbuffered=1'), t.output('hello.py'));
  resolution = (await t.invoke('run:choose', 'hello.py', null, 'file')).resolution;
  check('forgetting the file\'s choice goes back to the automatic one', resolution.reason === 'auto' && resolution.interpreter.id === venvId && !('hello.py' in saved.runPanel.choices[ROOT].files));
  answer = await t.invoke('run:save-settings', { defaults: { python: pathId } });
  check('a default interpreter per language is saved and used', answer.state.defaults.python === pathId && (await t.invoke('run:resolve', 'other.py')).resolution.reason === 'default' && (await t.invoke('run:resolve', 'other.py')).resolution.interpreter.id === pathId);

  // --- a user-defined interpreter ---------------------------------------------------------------------------------
  const LUA = await write(path.join(WORK, 'tools', 'lua'), '#!/bin/sh\nJAC_ARGS="$1 $2" exec /bin/sh "$3"\n', 0o755);
  answer = await t.invoke('run:save-interpreter', { name: 'Lua', path: '/bin/sh', extensions: ['.lua'] });
  check('an interpreter cannot be saved with a path sent by the window', answer.ok === false && answer.code === 'no-binary' && !saved.runPanel.user?.length);
  check('the picker cancelled changes nothing', (await t.invoke('run:choose-binary')).cancelled === true);
  t.dialogs.picks.push(LUA);
  answer = await t.invoke('run:choose-binary');
  check('the binary is chosen with the native picker and only shown to the window', answer.ok === true && answer.name === 'lua' && answer.path.endsWith('/tools/lua'));
  answer = await t.invoke('run:save-interpreter', { name: '  Lua 5.4 ', path: '/bin/sh', usePickedBinary: true, args: '--mode "two words"', env: [{ key: 'LUA_MODE', value: 'strict mode' }], cwd: 'root', extensions: 'lua' });
  const luaId = answer.id;
  check('...and the saved interpreter has the PICKED binary, whatever path the window sent', answer.ok === true && saved.runPanel.user.length === 1 && saved.runPanel.user[0].path === LUA && saved.runPanel.user[0].name === 'Lua 5.4' && JSON.stringify(saved.runPanel.user[0].args) === JSON.stringify(['--mode', 'two words']), JSON.stringify(saved.runPanel.user));
  state = answer.state;
  check('its extension is a language now, and can be run', state.runnable.includes('.lua') && state.languages.some((l) => l.id === 'ext:.lua' && l.custom) && state.user[0].args === '--mode "two words"' && state.user[0].env[0].key === 'LUA_MODE');
  await t.invoke('run:start', 'game.lua');
  await waitFor(() => t.exited('game.lua'));
  check('a file of that extension runs with its arguments and environment, in the file\'s folder', t.output('game.lua') === `lua ran: strict mode in ${ROOT} args=--mode two words\n`, t.output('game.lua'));
  // (an interpreter has no working directory of its own any more: what a window sends as `cwd` - and what an
  // earlier version stored - is read past; where a program starts is "Run files from", for every interpreter)
  check('a working directory sent with an interpreter is not kept, and is no error', answer.ok === true && !('cwd' in saved.runPanel.user[0]) && !('cwd' in state.user[0]), JSON.stringify(saved.runPanel.user[0]));
  await write(path.join(ROOT, 'tools', 'deep', 'game.lua'), 'echo "lua ran: $LUA_MODE in $(pwd) args=$JAC_ARGS"\n');
  await t.invoke('run:start', 'tools/deep/game.lua');
  await waitFor(() => t.exited('tools/deep/game.lua'));
  check('...its files run where "Run files from" says: the file\'s folder by default', t.output('tools/deep/game.lua') === `lua ran: strict mode in ${path.join(ROOT, 'tools', 'deep')} args=--mode two words\n`, t.output('tools/deep/game.lua'));
  await t.invoke('run:clear', 'tools/deep/game.lua');
  t.sent.length = 0;
  await t.invoke('run:save-settings', { cwd: 'root' });
  await t.invoke('run:start', 'tools/deep/game.lua');
  await waitFor(() => t.exited('tools/deep/game.lua'));
  check('...and the top of the Files folder when the setting says so', t.output('tools/deep/game.lua') === `lua ran: strict mode in ${ROOT} args=--mode two words\n`, t.output('tools/deep/game.lua'));
  await t.invoke('run:save-settings', { cwd: 'file' });
  answer = await t.invoke('run:save-interpreter', { id: luaId, name: 'Lua renamed', extensions: ['.lua'], path: '/bin/ls' });
  check('editing it keeps its binary (a path from the window is ignored again)', answer.ok === true && saved.runPanel.user[0].path === LUA && saved.runPanel.user[0].name === 'Lua renamed' && saved.runPanel.user.length === 1);
  check('one without a name or an extension is refused', (await t.invoke('run:save-interpreter', { id: luaId, name: '', extensions: ['.lua'] })).code === 'invalid-interpreter' && (await t.invoke('run:save-interpreter', { id: luaId, name: 'x', extensions: [] })).code === 'invalid-interpreter');

  // --- the settings survive a restart -----------------------------------------------------------------------------
  const before = JSON.parse(JSON.stringify(saved));
  t = standIns(saved);
  state = (await t.invoke('run:status')).state;
  check('after a restart: the detected interpreters show at once (from the cache), with the user\'s own and the default', state.detected.some((d) => d.id === venvId) && state.user[0].name === 'Lua renamed' && state.defaults.python === pathId && state.trusted === true);
  check('...and the per-file and per-folder choices are still there', (await t.invoke('run:resolve', 'tools/deep/where.py')).resolution.reason === 'folder' && JSON.stringify(saved.runPanel.choices) === JSON.stringify(before.runPanel.choices));
  await waitFor(() => t.sent.some((s) => s.channel === 'run:state-changed' && s.payload.scanning === false));
  answer = await t.invoke('run:delete-interpreter', luaId);
  check('a user-defined interpreter can be deleted; its files can no longer be run', answer.state.user.length === 0 && !answer.state.runnable.includes('.lua') && (await t.invoke('run:start', 'game.lua')).code === 'no-interpreter');
  answer = await t.invoke('run:forget-trust');
  check('the folder\'s trust can be forgotten: the next run asks again', answer.state.trusted === false && (await t.invoke('run:start', 'hello.py')).code === 'not-trusted' && t.dialogs.messages.length === 1);

  // --- quitting -----------------------------------------------------------------------------------------------------
  t.dialogs.answers.push(0);
  answer = await t.invoke('run:start', 'tools/wait.py');
  await waitFor(() => t.output('tools/wait.py').includes('ready'));
  const quitPid = answer.run.pid;
  let prevented = 0;
  t.appListeners['before-quit']({ preventDefault: () => { prevented++; } });
  check('quitting with a program running asks; Cancel keeps the app and the program', prevented === 1 && t.dialogs.sync.length === 1 && /still running/.test(t.dialogs.sync[0].message) && alive(quitPid));
  t.dialogs.syncAnswers.push(0);
  t.appListeners['before-quit']({ preventDefault: () => { prevented++; } });
  t.appListeners['will-quit']();
  await waitFor(() => !alive(quitPid), 4000);
  check('Stop and Quit lets the app quit and ends the program', prevented === 1 && !alive(quitPid));
  t.dialogs.sync.length = 0;
  t.appListeners['before-quit']({ preventDefault: () => { prevented++; } });
  check('quitting with nothing running asks nothing', t.dialogs.sync.length === 0 && prevented === 1);

  // --- terminals --------------------------------------------------------------------------------------------------------
  const SHELL = await write(path.join(WORK, 'shells', 'zsh'), '#!/bin/sh\n', 0o755);
  t = standIns({}, { shell: SHELL });
  await waitFor(() => t.invoke('run:status').then((a) => a.state.scanning === false));
  answer = await t.invoke('terminal:all');
  check('the terminals are listed (none), and whether this computer has them', answer.ok === true && answer.terminals.length === 0 && answer.available === true);
  answer = await t.invoke('terminal:start', { folder: 'tools', cols: 100, rows: 30 });
  check('the first terminal in a folder asks natively, in words about terminals; Cancel opens none', answer.ok === false && answer.code === 'not-trusted' && t.dialogs.messages.length === 1 && /Open a terminal in this folder/.test(t.dialogs.messages[0].message) && t.dialogs.messages[0].detail.includes('~/Library folder') && /your rights/.test(t.dialogs.messages[0].detail) && t.dialogs.messages[0].defaultId === 1 && t.terminals.created.length === 0, JSON.stringify(t.dialogs.messages[0]));
  t.dialogs.answers.push(0);
  answer = await t.invoke('terminal:start', { folder: 'tools', cols: 100, rows: 30, shell: '/bin/evil', file: '/bin/evil', args: ['-c', 'x'], cwd: '/', env: { EVIL: '1' } });
  let spec = t.terminals.created[0];
  check('Open Terminal opens one: the login environment\'s SHELL as a login shell - whatever the window sent', answer.ok === true && spec.kind === 'shell' && spec.file === SHELL && JSON.stringify(spec.args) === JSON.stringify(['-l']) && answer.terminal.title === 'zsh', JSON.stringify({ file: spec && spec.file, args: spec && spec.args }));
  check('...in the folder that was named relatively, with the size asked for', spec.cwd === path.join(ROOT, 'tools') && spec.cols === 100 && spec.rows === 30 && spec.cwdLabel === '~/Library folder/tools');
  check('...with the login environment and a terminal\'s own variables - not the app\'s process.env, not the window\'s', spec.env.FROM_LOGIN_ENV === 'yes' && spec.env.TERM === 'xterm-256color' && spec.env.COLORTERM === 'truecolor' && spec.env.TERM_PROGRAM === 'Jacarium' && !('JACARIUM_TEST_APP_SECRET' in spec.env) && !('EVIL' in spec.env));
  const outside = {};
  for (const folder of ['..', '../outside', OUTSIDE, 'linked-dir', 'hello.py', 'missing', 'work.jacarium-tmp', 'tools/../..']) outside[folder] = await t.invoke('terminal:start', { folder });
  check('a folder outside the Files folder (.., absolute, a symbolic link), a file, one of the library\'s own temp names or a missing folder is refused', Object.values(outside).every((a) => a.ok === false) && t.terminals.created.length === 1, JSON.stringify(Object.fromEntries(Object.entries(outside).map(([k, v]) => [k, v.code]))));
  answer = await t.invoke('terminal:start', {});
  check('with no folder named a terminal starts in the Files folder; the folder is not asked about again', answer.ok === true && t.terminals.created[1].cwd === ROOT && t.dialogs.messages.length === 2);
  check('the same answer covers running files: the first Run in that folder does not ask', (await t.invoke('run:start', 'hello.py')).ok === true && t.dialogs.messages.length === 2);
  await waitFor(() => t.exited('hello.py'));
  const termId = answer.terminal.id;
  check('keys, a resize, a new name and the replay go to the terminal by its id', (await t.invoke('terminal:send', termId, 'ls\n')).ok === true && (await t.invoke('terminal:resize', termId, 120, 40)).cols === 120 && (await t.invoke('terminal:retitle', termId, 'logs')).terminal.title === 'logs' && (await t.invoke('terminal:attach', termId)).replay === 'earlier output' && (await t.invoke('terminal:ack', termId, 10)).ok === true && JSON.stringify(t.terminals.written) === JSON.stringify([[termId, 'ls\n']]));
  check('a terminal that is not there, or no id at all, is an answer and not an exception', (await t.invoke('terminal:send', 'term-999', 'x')).ok === false && (await t.invoke('terminal:send', null, 'x')).code === 'not-found' && (await t.invoke('terminal:attach', 'term-999')).ok === false);
  check('closing a terminal is by its id', (await t.invoke('terminal:end', termId)).ok === true && t.terminals.closed.includes(termId) && (await t.invoke('terminal:all')).terminals.length === 1);
  answer = await t.invoke('terminal:start', { folder: '.git' });
  const hiddenTerm = t.terminals.created[t.terminals.created.length - 1];
  check('a terminal starts in a folder an explorer hides (it is part of the Files folder); nothing is asked again', answer.ok === true && hiddenTerm.cwd === path.join(ROOT, '.git') && t.dialogs.messages.length === 2, JSON.stringify({ ok: answer.ok, cwd: hiddenTerm && hiddenTerm.cwd, asked: t.dialogs.messages.length }));
  await t.invoke('terminal:end', answer.terminal.id);

  // Run in: Terminal
  answer = await t.invoke('run:save-settings', { runIn: 'terminal', terminalCwd: 'file' });
  check('"Run in: Terminal" and where new terminals start are saved settings', answer.state.runIn === 'terminal' && answer.state.terminalCwd === 'file');
  const eventsBefore = t.sent.filter((s) => s.channel === 'run:event').length;
  answer = await t.invoke('run:start', ODD, { cols: 90, rows: 20 });
  spec = t.terminals.created[t.terminals.created.length - 1];
  check('with "Run in: Terminal", Run hands the run to a terminal of its own instead of the Output', answer.ok === true && !!answer.terminal && answer.terminal.kind === 'run' && !answer.run && t.sent.filter((s) => s.channel === 'run:event').length === eventsBefore && spec.kind === 'run' && spec.key === ODD);
  check('...the SAME executable and argument array (the file one argument): no shell, no command line', spec.file === path.join(ROOT, '.venv', 'bin', 'python') && JSON.stringify(spec.args) === JSON.stringify([path.join(ROOT, ODD)]) && spec.cwd === path.join(ROOT, 'tools') && spec.env.VIRTUAL_ENV === path.join(ROOT, '.venv') && spec.env.TERM === 'xterm-256color' && spec.cols === 90, JSON.stringify({ file: spec.file, args: spec.args }));
  answer = await t.invoke('run:start', ODD);
  check('a file already running in a terminal is not started twice (the window is told which terminal has it)', answer.ok === true && answer.terminal === null && typeof answer.existing === 'string' && t.terminals.created.filter((c) => c.key === ODD).length === 1);
  check('a file outside the folder is refused there too', (await t.invoke('run:start', '../outside/evil.py')).ok === false && (await t.invoke('run:start', 'link.py')).code === 'outside-root');
  t.terminals.available = false;
  answer = await t.invoke('run:start', 'hello.py');
  await waitFor(() => t.events('hello.py').filter((e) => e.type === 'exit').length >= 2);
  check('where there are no terminals a run goes to the Output tab as always, and a new terminal is refused with words', answer.ok === true && !!answer.run && (await t.invoke('terminal:start', {})).code === 'no-pty' && (await t.invoke('terminal:all')).available === false);
  t.terminals.available = true;

  // quitting
  prevented = 0;
  t.appListeners['before-quit']({ preventDefault: () => { prevented++; } });
  check('quitting with only idle terminals asks nothing', prevented === 0 && t.dialogs.sync.length === 0);
  t.terminals.busy = 1;
  t.appListeners['before-quit']({ preventDefault: () => { prevented++; } });
  check('a terminal with a program running in it is asked about when the app quits', prevented === 1 && t.dialogs.sync.length === 1 && /still running/.test(t.dialogs.sync[0].message) && /terminals/.test(t.dialogs.sync[0].detail));
  t.appListeners['will-quit']();
  check('quitting closes every terminal', t.terminals.closedAll === 1);

  // a shell that is not an absolute path to a file is not used
  t = standIns({}, { shell: 'zsh; touch INJECTED' });
  t.dialogs.answers.push(0);
  answer = await t.invoke('terminal:start', {});
  check('a SHELL that is not an absolute path to a file is never started: the platform\'s own shell is', answer.ok === true && path.isAbsolute(t.terminals.created[0].file) && ['/bin/zsh', '/bin/bash', '/bin/sh'].includes(t.terminals.created[0].file) && !fs.existsSync(path.join(ROOT, 'INJECTED')), t.terminals.created[0].file);
  await waitFor(() => t.sent.some((s) => s.channel === 'run:state-changed' && s.payload.scanning === false));

  // --- the scan switched off (what every test that is not about running code starts the app with) ---------------------
  {
    const handlersOff = new Map();
    let asked = 0;
    installRunIpc({ ipcMain: { handle: (channel, fn) => handlersOff.set(channel, fn) }, dialog: {}, windows: () => [], windowOf: () => null }, {
      readSettings: () => ({ runPanel: JSON.parse(JSON.stringify(saved.runPanel)) }), saveSettings: () => {}, library: () => createFsLibrary({ root: ROOT, trash: async () => {} }),
      loginEnv: async () => { asked++; return { env: { PATH: BIN, HOME }, source: 'launch' }; }, home: HOME, terminals: fakeTerminals(), scanEnabled: false,
    });
    const off = await handlersOff.get('run:status')({ sender: {} });
    const rescanned = await handlersOff.get('run:rescan')({ sender: {} });
    check('with the scan switched off nothing is looked for: no interpreter (not even an earlier scan\'s), no login environment asked, nothing runnable but one\'s own', off.state.detected.length === 0 && off.state.scanning === false && rescanned.state.detected.length === 0 && asked === 0 && !off.state.runnable.includes('.py') && (await handlersOff.get('run:start')({ sender: {} }, 'hello.py')).code === 'no-interpreter', JSON.stringify(off.state.detected));
  }

  // --- no Files folder ------------------------------------------------------------------------------------------------
  t = standIns({}, { root: null });
  check('with no Files folder nothing can be run', (await t.invoke('run:start', 'hello.py')).code === 'no-folder' && (await t.invoke('run:status')).state.folder === null);
  t.dialogs.answers.push(0);
  answer = await t.invoke('terminal:start', { folder: 'anything' });
  check('...but a terminal can be opened: in the home folder, asked about once like any folder', answer.ok === true && t.terminals.created[0].cwd === HOME && t.dialogs.messages.length === 1 && t.dialogs.messages[0].detail.startsWith('~'), JSON.stringify(t.terminals.created[0] && t.terminals.created[0].cwd));
  await waitFor(() => t.sent.some((s) => s.channel === 'run:state-changed' && s.payload.scanning === false));
} finally {
  delete process.env.JACARIUM_TEST_APP_SECRET;
  await fsp.rm(WORK, { recursive: true, force: true });
}
console.log(failed ? `\n${failed} check(s) FAILED` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
