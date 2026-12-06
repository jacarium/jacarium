// The IPC of the Run panel: the only way a window starts, feeds or stops a program, and the keeper of the
// interpreter settings (Settings > Interpreters).
//
// TRUST MODEL (docs/DESKTOP.md, "Running code"): running a file runs it with the user's rights. So:
//
//   - A program starts only from 'run:start', which the window sends when the user asks (the Run button, its
//     shortcut, "Run file" in a menu). Nothing here starts one on its own - not opening a file, not a scan.
//   - The first run in a Files folder is confirmed in THIS process with a native dialog that names the folder
//     ("Run code from this folder?"); the answer is remembered per folder, per device. A window can therefore
//     never start a program in a folder the user has not agreed to run code from.
//   - What is executed is an interpreter this process knows - one it detected itself (electron/interpreters.cjs)
//     or one the user defined, whose binary was chosen with the native file picker in THIS process
//     ('run:choose-binary' keeps the answer here; no channel takes a path to execute from the window) - with
//     the file as ONE argument: spawn(file, args, { shell: false }) in electron/run-manager.cjs. No command line.
//   - The file is named relative to the Files folder and resolved by the library's own resolveInside()
//     (electron/fs-library.cjs): a path that leaves the folder, a symbolic link or one of the library's own temp files is refused (a name an explorer hides - .git, node_modules - is part of the folder, as in the Files section).
//   - The environment is the user's login environment (electron/launch-env.cjs: never the app's own settings
//     and tokens) plus what the interpreter's definition adds.
//   - Output is kept in a ring buffer; Stop ends that run's own process group; quitting asks when programs are
//     still running and ends them (electron/run-manager.cjs has the rules for signals).
//
// Settings live per device in ui-settings.json (key `runPanel`, through the merge helper): user-defined
// interpreters (their environment variables in plain text - the dialog says so), the default interpreter per
// language, the interpreter remembered per file and per folder (per Files folder), the folders trusted to run
// code, and the cache of detected interpreters and their versions. Never synchronised.
//
// TERMINALS (the panel's Terminal tab, electron/terminal-manager.cjs) go through the 'terminal:*' channels here,
// under the same rules: a terminal is opened only when the window asks (the user opened one), the first one in
// a folder is confirmed natively like the first run (one answer covers both: a shell runs commands with the
// user's rights too), its working directory is a folder of the Files folder named relatively (or the home
// folder when there is no Files folder), its shell is the login environment's SHELL - never a path from the
// window - and its environment is the login environment. With "Run in: Terminal" a run is the SAME executable
// and argument array on a pty instead of pipes: still no shell, still no command line.
//
// CODE BLOCKS of Markdown documents ('run:start-block', electron/run-blocks.cjs) run under the same rules, with
// what a document adds:
//
//   - The window sends the block's TEXT (a document of the database lives in the window; a file's block is run
//     as the editor shows it). It is written to a temporary file of the app's own (0600, in a 0700 directory,
//     removed when the run is over) and that file is the interpreter's one argument: the same spawn as a file's
//     run. The text is never part of a command line and never an argument of `-c`.
//   - The interpreter is this process's choice for the block's language (the fence's info string, through the
//     interpreter table): the window names a language, never a program.
//   - The working directory comes from two settings and nothing else (Settings > Interpreters > Advanced).
//     "Run files from" - the file's folder (the default) or the top of the Files folder - is where a file runs
//     AND where the blocks of a Markdown file of the Files folder run, in the Output tab and in a terminal
//     alike. A document of the database has no folder: its blocks run in the "folder for Document code
//     blocks" - the Files folder when there is one, else the home folder, or a folder chosen with the native
//     picker HERE ('run:choose-block-folder'). The window never names an absolute path.
//   - That folder is confirmed natively like the first run of a file ("Run code from this folder?", once per
//     folder and device): a window can never run a block in a folder the user has not agreed to run code in.
//     The question about the DOCUMENT - whose text it is, whether it changed - is the window's own dialog
//     (src/utils/runBlocks.js): only the window knows the document.
//
// Every handler answers { ok: true, ... } or { ok: false, code, message }. Electron is passed in, so
// tests/run-ipc.test.mjs runs these handlers with stand-ins.

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const interpreters = require('./interpreters.cjs');
const { createRunManager } = require('./run-manager.cjs');
const { createTerminalManager } = require('./terminal-manager.cjs');
const blocks = require('./run-blocks.cjs');
const { FsLibraryError, displayPath } = require('./fs-library.cjs');

const CHANNELS = [
  'run:status', 'run:rescan', 'run:save-settings', 'run:choose-binary', 'run:save-interpreter', 'run:delete-interpreter',
  'run:resolve', 'run:choose', 'run:start', 'run:start-block', 'run:resolve-block', 'run:choose-block-folder', 'run:stop', 'run:input', 'run:end-input', 'run:clear', 'run:runs', 'run:forget-trust',
  'terminal:start', 'terminal:send', 'terminal:resize', 'terminal:ack', 'terminal:end', 'terminal:retitle', 'terminal:all', 'terminal:attach',
];
const EVENTS = ['run:event', 'run:state-changed', 'terminal:event'];
const RUN_IN = ['output', 'terminal'];
const TERMINAL_CWD = ['root', 'file'];
const BLOCK_CWD = ['auto', 'folder'];

class RunError extends Error {
  constructor(code, message) { super(message); this.name = 'RunError'; this.code = code; }
}
const fail = (code, message) => { throw new RunError(code, message); };

/** `python3 "my script.py"`: a command as a line to READ (the header of a run). It is never executed. */
function displayCommand(file, args, { home, scriptPath, scriptLabel } = {}) {
  const show = (a) => (a === scriptPath && scriptLabel ? scriptLabel : a);
  const quote = (a) => (a === '' || /[\s"'$`\\;&|<>(){}*?!#~]/.test(a) ? `'${a.replace(/'/g, `'\\''`)}'` : a);
  return [displayPath(file, home), ...args.map(show)].map(quote).join(' ');
}

/**
 * @param {object} electron  { ipcMain, dialog, app, windows: () => BrowserWindow[], windowOf: (event) => BrowserWindow|null }
 * @param {object} options
 *   readSettings / saveSettings: ui-settings.json (the merge helper)
 *   library: () => the Files library (createFsLibrary's object) or null
 *   loginEnv: ({ refresh }) => Promise<{ env, source }>
 *   home, platform, log; manager / managerOptions / detectOptions: for tests (limits, the places searched)
 */
function installRunIpc({ ipcMain, dialog, app = null, windows, windowOf = () => null }, { readSettings, saveSettings, library, loginEnv, home, platform = process.platform, log = () => {}, manager: givenManager = null, managerOptions = {}, detectOptions = {}, terminals: givenTerminals = null, terminalOptions = {}, unattendedQuit = () => false, scanEnabled = true, tempDir = os.tmpdir() }) {
  const broadcast = (channel, payload) => {
    for (const win of windows()) {
      try { if (!win.isDestroyed()) win.webContents.send(channel, payload); } catch { /* the window is closing */ }
    }
  };
  // the temporary files of code-block runs: a run's file is removed when that run is over (its 'exit'), a
  // terminal run's when its program has ended or its terminal was closed
  const blockFiles = blocks.createBlockFiles({ baseDir: tempDir, log });
  const fileOfRun = new Map();        // run id -> its temporary file
  const fileOfTerminal = new Map();   // terminal id -> its temporary file
  const runEvent = (event) => {
    if (event && event.type === 'exit' && fileOfRun.has(event.id)) { blockFiles.remove(fileOfRun.get(event.id)); fileOfRun.delete(event.id); }
    broadcast('run:event', event);
  };
  const terminalEvent = (event) => {
    if (event && (event.type === 'exit' || event.type === 'closed') && fileOfTerminal.has(event.id)) { blockFiles.remove(fileOfTerminal.get(event.id)); fileOfTerminal.delete(event.id); }
    broadcast('terminal:event', event);
  };
  const manager = givenManager || createRunManager({ ...managerOptions, platform, onEvent: runEvent });
  const terminals = givenTerminals || createTerminalManager({ ...terminalOptions, platform, onEvent: terminalEvent });

  // --- settings ---------------------------------------------------------------------------------------------
  function load() {
    const all = readSettings() || {};
    const v = all.runPanel && typeof all.runPanel === 'object' ? all.runPanel : {};
    const user = (Array.isArray(v.user) ? v.user : []).map((u) => interpreters.normalizeUserInterpreter(u)).filter(Boolean).slice(0, interpreters.LIMITS.userInterpreters);
    const plainMap = (value) => (value && typeof value === 'object' && !Array.isArray(value) ? value : {});
    const choices = {};
    for (const [root, c] of Object.entries(plainMap(v.choices))) {
      const files = {};
      for (const [rel, id] of Object.entries(plainMap(c && c.files))) if (typeof id === 'string') files[rel] = id;
      const folders = {};
      for (const [rel, byLanguage] of Object.entries(plainMap(c && c.folders))) {
        const kept = {};
        for (const [language, id] of Object.entries(plainMap(byLanguage))) if (typeof id === 'string') kept[language] = id;
        if (Object.keys(kept).length) folders[rel] = kept;
      }
      choices[root] = { files, folders };
    }
    const defaults = {};
    for (const [language, id] of Object.entries(plainMap(v.defaults))) if (typeof id === 'string') defaults[language] = id;
    return {
      user, choices, defaults,
      cwd: interpreters.CWD_MODES.includes(v.cwd) ? v.cwd : 'file',
      runIn: RUN_IN.includes(v.runIn) ? v.runIn : 'output',
      terminalCwd: TERMINAL_CWD.includes(v.terminalCwd) ? v.terminalCwd : 'root',
      // the working folder of a DOCUMENT's code blocks: 'auto' (the Files folder, else home) or 'folder' (blockFolder)
      blockCwd: BLOCK_CWD.includes(v.blockCwd) && (v.blockCwd !== 'folder' || (typeof v.blockFolder === 'string' && path.isAbsolute(v.blockFolder))) ? v.blockCwd : 'auto',
      blockFolder: typeof v.blockFolder === 'string' && path.isAbsolute(v.blockFolder) ? v.blockFolder : null,
      trusted: (Array.isArray(v.trusted) ? v.trusted : []).filter((t) => typeof t === 'string' && path.isAbsolute(t)).slice(0, 200),
      detected: Array.isArray(v.detected) ? v.detected.filter((d) => d && typeof d.id === 'string' && typeof d.path === 'string' && Array.isArray(d.languages)) : [],
      versionCache: plainMap(v.versionCache),
      scannedAt: Number(v.scannedAt) || 0,
      scannedRoot: typeof v.scannedRoot === 'string' ? v.scannedRoot : null,
    };
  }
  let settings = load();
  if (!scanEnabled) settings = { ...settings, detected: [] };   // (nor what an earlier scan found)
  const persist = () => { try { saveSettings({ runPanel: settings }); } catch (error) { log(`[Run] the settings could not be saved: ${error.message}`); } };
  const changed = () => { const s = publicState(); broadcast('run:state-changed', s); return s; };

  const root = () => { const lib = library(); return lib ? lib.root : null; };
  const homeFolder = () => home || os.homedir();
  /** Where a DOCUMENT's code blocks run (a document of the database has no folder of its own). */
  const documentBlockFolder = () => (settings.blockCwd === 'folder' && settings.blockFolder ? settings.blockFolder : root() || homeFolder());
  /** Where a FILE's program starts ("Run files from"): the file's folder, or the top of the Files folder. One setting for every interpreter. */
  const fileRunFolder = (library_, absolute) => (settings.cwd === 'root' ? library_.root : path.dirname(absolute));
  const choicesOfRoot = () => { const r = root(); return (r && settings.choices[r]) || { files: {}, folders: {} }; };

  // --- detection --------------------------------------------------------------------------------------------
  let scanning = null;        // the scan in progress (a promise), or null
  let envSource = null;
  let scannedThisRun = false;
  function scan({ refreshEnv = false } = {}) {
    if (scanning) return scanning;
    // JACARIUM_RUN_SCAN=off (every test that starts the app sets it, see tests/helpers/bounded-electron.mjs): no
    // interpreter is looked for, no login shell is asked - this computer's own are never found or started.
    if (!scanEnabled) {
      settings = { ...settings, detected: [], scannedRoot: root() };
      scannedThisRun = true;
      return Promise.resolve();
    }
    scanning = (async () => {
      try {
        const { env, source } = await loginEnv({ refresh: refreshEnv });
        envSource = source;
        const scanRoot = root();
        const result = await interpreters.detect({ env, platform, home: home || env.HOME || env.USERPROFILE || '', root: scanRoot, cache: settings.versionCache, ...detectOptions });
        settings = { ...settings, detected: result.interpreters, versionCache: result.cache, scannedAt: Date.now(), scannedRoot: scanRoot };
        scannedThisRun = true;
        persist();
      } catch (error) {
        log(`[Run] the interpreter scan failed: ${error && error.message}`);
      } finally {
        scanning = null;
      }
      changed();
    })();
    return scanning;
  }
  /** A scan when there has been none in this run of the app, or the Files folder is another one (its virtual environments). */
  const scanIfStale = () => { if (!scanning && (!scannedThisRun || settings.scannedRoot !== root())) scan(); };

  const publicInterpreter = (i) => ({ id: i.id, name: i.name, label: i.label || i.name, path: displayPath(i.path, home), version: i.version || '', source: i.user ? 'user' : i.source, languages: i.languages || [], kind: i.kind || 'user' });
  function publicState() {
    const languages = interpreters.LANGUAGES.map((l) => ({ id: l.id, label: l.label, extensions: l.extensions }));
    // (a language that exists only because a user-defined interpreter handles its extension)
    for (const u of settings.user) {
      for (const ext of u.extensions) {
        if (!interpreters.builtinLanguageOf(ext) && !languages.some((l) => l.id === `ext:${ext}`)) languages.push({ id: `ext:${ext}`, label: interpreters.languageLabel(`ext:${ext}`), extensions: [ext], custom: true });
      }
    }
    return {
      languages,
      detected: settings.detected.map(publicInterpreter),
      user: settings.user.map((u) => ({ id: u.id, name: u.name, path: displayPath(u.path, home), args: interpreters.joinArguments(u.args), env: Object.entries(u.env).map(([key, value]) => ({ key, value })), extensions: u.extensions })),
      defaults: settings.defaults,
      cwd: settings.cwd,
      runIn: settings.runIn,
      terminalCwd: settings.terminalCwd,
      // code blocks: the info strings (```bash) a block can be run with here, and where a document's blocks run
      blockLanguages: blocks.runnableInfos({ detected: settings.detected, user: settings.user, defaults: settings.defaults }),
      blockCwd: settings.blockCwd,
      blockFolder: settings.blockFolder ? displayPath(settings.blockFolder, home) : null,
      blockFolderNow: displayPath(documentBlockFolder(), home),
      scanning: !!scanning,
      scannedAt: settings.scannedAt,
      envSource,
      folder: root() ? displayPath(root(), home) : null,
      trusted: !!root() && settings.trusted.includes(root()),
      // every extension something on this computer can run (the Run button shows for these)
      runnable: [...new Set([
        ...interpreters.LANGUAGES.filter((l) => settings.detected.some((d) => d.languages.includes(l.id))).flatMap((l) => l.extensions),
        ...settings.user.flatMap((u) => u.extensions),
      ])],
      limits: { outputChars: manager.config ? manager.config.limitChars : null },
    };
  }

  // --- handlers ---------------------------------------------------------------------------------------------
  const handle = (channel, fn) => {
    ipcMain.handle(channel, async (event, ...args) => {
      try {
        const result = await fn(event, ...args);
        return { ok: true, ...(result || {}) };
      } catch (error) {
        if (error instanceof RunError || error instanceof FsLibraryError) return { ok: false, code: error.code, message: error.message };
        log(`[Run] ${channel} failed: ${error && error.message}`);
        return { ok: false, code: 'error', message: 'That did not work.' };
      }
    });
  };
  const lib = () => { const l = library(); if (!l) fail('no-folder', 'There is no Files folder: running a file needs one.'); return l; };
  const terminalEnv = (env) => ({ ...env, TERM: 'xterm-256color', COLORTERM: 'truecolor', TERM_PROGRAM: 'Jacarium' });
  const relOf = (value) => { if (typeof value !== 'string' || !value) fail('invalid-path', 'No file was named.'); return value; };

  handle('run:status', async () => { scanIfStale(); return { state: publicState() }; });
  handle('run:rescan', async () => { await scan({ refreshEnv: true }); return { state: publicState() }; });

  handle('run:save-settings', async (_event, partial) => {
    const p = partial && typeof partial === 'object' ? partial : {};
    const next = { ...settings };
    if (interpreters.CWD_MODES.includes(p.cwd)) next.cwd = p.cwd;
    if (RUN_IN.includes(p.runIn)) next.runIn = p.runIn;
    if (TERMINAL_CWD.includes(p.terminalCwd)) next.terminalCwd = p.terminalCwd;
    // ('folder' only once a folder was chosen with the native picker: 'run:choose-block-folder')
    if (BLOCK_CWD.includes(p.blockCwd) && (p.blockCwd !== 'folder' || settings.blockFolder)) next.blockCwd = p.blockCwd;
    if (p.defaults && typeof p.defaults === 'object') {
      const known = new Set([...settings.detected.map((d) => d.id), ...settings.user.map((u) => u.id)]);
      const defaults = { ...settings.defaults };
      for (const [language, id] of Object.entries(p.defaults)) {
        if (id === null || id === '') delete defaults[language];
        else if (typeof id === 'string' && known.has(id)) defaults[language] = id;
      }
      next.defaults = defaults;
    }
    settings = next;
    persist();
    return { state: changed() };
  });

  // The binary of a user-defined interpreter: chosen with the native picker HERE and kept here until the
  // interpreter is saved. The window gets only what it shows.
  let pendingBinary = null;
  handle('run:choose-binary', async (event) => {
    const options = { title: 'Choose an interpreter', buttonLabel: 'Choose', properties: ['openFile', 'showHiddenFiles', 'dontAddToRecent'] };
    const parent = windowOf(event);
    const answer = parent ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options);
    if (!answer || answer.canceled || !answer.filePaths || !answer.filePaths[0]) return { cancelled: true };
    const file = answer.filePaths[0];
    if (!path.isAbsolute(file)) fail('invalid-binary', 'That is not a file.');
    if (platform === 'win32' && interpreters.isWindowsScript(file)) fail('invalid-binary', 'A .cmd or .bat file cannot be started without a shell. Choose the program itself (an .exe).');
    pendingBinary = file;
    return { path: displayPath(file, home), name: path.basename(file) };
  });

  handle('run:save-interpreter', async (_event, draft) => {
    const d = draft && typeof draft === 'object' ? draft : {};
    const existing = typeof d.id === 'string' ? settings.user.find((u) => u.id === d.id) : null;
    // (the path is never taken from the window: the picked one, or the one this interpreter already has)
    const file = d.usePickedBinary === true && pendingBinary ? pendingBinary : existing ? existing.path : null;
    if (!file) fail('no-binary', 'Choose the interpreter\'s program first.');
    const normalized = interpreters.normalizeUserInterpreter({ ...d, id: existing ? existing.id : undefined, path: file }, { makeId: () => `user:${crypto.randomUUID()}` });
    if (!normalized) fail('invalid-interpreter', 'The interpreter needs a name and at least one file extension (like .lua).');
    if (!existing && settings.user.length >= interpreters.LIMITS.userInterpreters) fail('too-many', 'There are too many interpreters. Delete one first.');
    settings = { ...settings, user: existing ? settings.user.map((u) => (u.id === existing.id ? normalized : u)) : [...settings.user, normalized] };
    if (d.usePickedBinary === true) pendingBinary = null;
    persist();
    return { id: normalized.id, state: changed() };
  });

  handle('run:delete-interpreter', async (_event, id) => {
    settings = { ...settings, user: settings.user.filter((u) => u.id !== id), defaults: Object.fromEntries(Object.entries(settings.defaults).filter(([, v]) => v !== id)) };
    persist();
    return { state: changed() };
  });

  const picked = (rel) => interpreters.pick(rel, { detected: settings.detected, user: settings.user, choices: choicesOfRoot(), defaults: settings.defaults });
  const resolution = (rel) => {
    const result = picked(rel);
    const label = (i) => (i ? i.label || i.name : '');
    return {
      path: rel,
      language: result.language,
      languageLabel: interpreters.languageLabel(result.language),
      runnable: !!result.interpreter,
      interpreter: result.interpreter ? { id: result.interpreter.id, label: label(result.interpreter), name: result.interpreter.name, user: !!result.interpreter.user } : null,
      reason: result.reason,
      folder: result.folder ?? null,
      candidates: result.candidates.map((c) => ({ id: c.id, label: label(c), user: !!c.user, path: displayPath(c.path, home) })),
    };
  };

  // (no file is touched: the answer is by the name alone)
  handle('run:resolve', async (_event, rel) => { scanIfStale(); return { resolution: resolution(relOf(rel)) }; });

  // Remember an interpreter: for the file (scope 'file'), or for a folder above it and the file's language
  // (scope 'folder': `folder` relative to the Files folder, '' = the Files folder itself). id null forgets.
  handle('run:choose', async (_event, rel, id, scope = 'file', folder = null) => {
    const file = relOf(rel);
    const r = root();
    if (!r) fail('no-folder', 'There is no Files folder.');
    const result = picked(file);
    if (id !== null && !result.candidates.some((c) => c.id === id)) fail('unknown-interpreter', 'That interpreter is not available for this file.');
    const mine = settings.choices[r] || { files: {}, folders: {} };
    const files = { ...mine.files };
    const folders = { ...mine.folders };
    if (scope === 'folder') {
      const target = typeof folder === 'string' ? folder : interpreters.foldersAbove(file)[0];
      if (!interpreters.foldersAbove(file).includes(target)) fail('invalid-path', 'That folder is not above the file.');
      const byLanguage = { ...(folders[target] || {}) };
      if (id === null) delete byLanguage[result.language]; else byLanguage[result.language] = id;
      if (Object.keys(byLanguage).length) folders[target] = byLanguage; else delete folders[target];
      delete files[file];   // (the folder's choice is what the file follows from now on)
    } else if (id === null) delete files[file];
    else files[file] = id;
    // (bounded: the oldest file choices go first)
    const keys = Object.keys(files);
    for (const key of keys.slice(0, Math.max(0, keys.length - interpreters.LIMITS.choices))) delete files[key];
    settings = { ...settings, choices: { ...settings.choices, [r]: { files, folders } } };
    persist();
    changed();
    return { resolution: resolution(file) };
  });

  /** The first run - or the first terminal - in a folder: asked here, natively, once (one answer covers both). */
  async function confirmTrust(event, realRoot, purpose = 'run') {
    if (settings.trusted.includes(realRoot)) return;
    const terminal = purpose === 'terminal';
    const block = purpose === 'block';
    const options = {
      type: 'warning',
      buttons: [terminal ? 'Open Terminal' : 'Run', 'Cancel'],
      defaultId: 1,
      cancelId: 1,
      message: terminal ? 'Open a terminal in this folder?' : block ? 'Run code blocks in this folder?' : 'Run code from this folder?',
      detail: `${displayPath(realRoot, home)}\n\n${terminal ? 'A terminal runs the commands typed into it as programs with your rights: they' : block ? 'Running a code block of a document starts it as a program with your rights, in this folder: it' : 'Running a file starts it as a program with your rights: it'} can read, change and delete what you can. Only run ${block ? 'code' : 'files'} you trust. Jacarium will not ask again for this folder, for running files${block ? ', code blocks' : ''} or for terminals.`,
    };
    const parent = windowOf(event);
    const answer = parent ? await dialog.showMessageBox(parent, options) : await dialog.showMessageBox(options);
    if (!answer || answer.response !== 0) fail('not-trusted', terminal ? 'No terminal was opened.' : 'Nothing was run.');
    settings = { ...settings, trusted: [...settings.trusted.filter((t) => t !== realRoot), realRoot] };
    persist();
    changed();
  }

  handle('run:start', async (event, rel, options) => {
    const file = relOf(rel);
    const library_ = lib();
    // the same confinement as every other file operation: inside the folder, no link, a regular file
    const target = await library_.resolveInside(file, { kind: 'anyfile' });
    if (!target.stat || !target.stat.isFile()) fail('not-found', 'The file does not exist any more.');
    if (scanning) await scanning;
    const result = picked(file);
    if (!result.interpreter) fail('no-interpreter', result.language ? `No ${interpreters.languageLabel(result.language)} interpreter was found on this computer. Settings > Interpreters can add one.` : 'Jacarium does not know how to run this kind of file. Settings > Interpreters can add an interpreter for it.');
    const interpreter = result.interpreter;
    if (platform === 'win32' && interpreters.isWindowsScript(interpreter.path)) fail('invalid-binary', 'This interpreter is a .cmd or .bat file, which cannot be started without a shell. Choose another one.');
    await confirmTrust(event, library_.root);

    const command = interpreters.commandFor(interpreter, target.absolute);
    const cwdMode = settings.cwd;
    const cwd = fileRunFolder(library_, target.absolute);
    const { env: base } = await loginEnv({});
    const { __PATH_PREPEND__: prepend, ...added } = command.env;
    const env = { ...base, ...added };
    if (prepend) env.PATH = [prepend, base.PATH || ''].filter(Boolean).join(platform === 'win32' ? ';' : ':');
    const spec = {
      key: file,
      title: path.basename(target.absolute),
      file: command.file,
      args: command.args,
      cwd,
      env,
      command: displayCommand(command.file, command.args, { home, scriptPath: target.absolute, scriptLabel: cwdMode === 'root' ? file : path.basename(target.absolute) }),
      cwdLabel: displayPath(cwd, home),
      interpreter: interpreter.label || interpreter.name,
    };
    // "Run in: Terminal": the same executable and arguments, on a pty (a terminal of its own, one per file).
    // Where there are no terminals the run goes to the Output tab as always.
    if (settings.runIn === 'terminal' && terminals.availability().ok) {
      const size = options && typeof options === 'object' ? options : {};
      const opened = terminals.create({ ...spec, kind: 'run', env: terminalEnv(env), cols: size.cols, rows: size.rows });
      if (!opened.ok) { if (opened.code === 'already-running') return { terminal: null, existing: opened.id }; fail(opened.code, opened.message); }
      return { terminal: opened.terminal };
    }
    const started = manager.start(spec);
    if (!started.ok) fail(started.code, started.message);
    return { run: started.run };
  });

  // --- code blocks of Markdown documents --------------------------------------------------------------------------
  /** What the window says a block is: where it is from, which one, its language. Nothing here is executed. */
  async function blockRequest(request) {
    const r = request && typeof request === 'object' ? request : {};
    const source = r.source && typeof r.source === 'object' ? r.source : {};
    const ordinal = Number(r.ordinal);
    if (!Number.isInteger(ordinal) || ordinal < 1 || ordinal > 1000000) fail('invalid-block', 'No code block was named.');
    const target = blocks.blockTarget(typeof r.info === 'string' ? r.info : '', settings.user);
    if (!target) fail('not-runnable', 'Jacarium does not know how to run this kind of code block.');
    const clean = (value, max) => String(value || '').replace(/[\x00-\x1f\x7f]/g, ' ').trim().slice(0, max);
    if (source.kind === 'file') {
      const file = relOf(source.path);
      const library_ = lib();
      const found = await library_.resolveInside(file, { kind: 'anyfile' });
      if (!found.stat || !found.stat.isFile()) fail('not-found', 'The file does not exist any more.');
      const folder = file.includes('/') ? file.slice(0, file.lastIndexOf('/')) : '';
      return { target, ordinal, key: `block:fs:${file}#${ordinal}`, name: path.basename(found.absolute), cwd: fileRunFolder(library_, found.absolute), trustKey: library_.root, folder, purpose: 'run' };
    }
    if (source.kind === 'document') {
      const id = typeof source.id === 'string' || typeof source.id === 'number' ? String(source.id) : '';
      if (!id || id.length > 128 || !/^[\w:.@-]+$/.test(id)) fail('invalid-block', 'No document was named.');
      const cwd = documentBlockFolder();
      let stat = null;
      try { stat = await fs.promises.stat(cwd); } catch { /* not there */ }
      if (!stat || !stat.isDirectory()) fail('no-folder', 'The working folder for document code blocks does not exist any more. Settings > Interpreters can choose another one.');
      return { target, ordinal, key: `block:doc:${id}#${ordinal}`, name: clean(source.title, blocks.LIMITS.title) || 'Document', cwd, trustKey: cwd, folder: null, purpose: 'block' };
    }
    return fail('invalid-block', 'No document was named.');
  }
  const pickedForBlock = (block) => blocks.pickForBlock(block.target, { detected: settings.detected, user: settings.user, choices: choicesOfRoot(), defaults: settings.defaults, folder: block.folder });

  // (what the window's question shows: the interpreter and the folder. No file is written, nothing is started)
  handle('run:resolve-block', async (_event, request) => {
    scanIfStale();
    if (scanning) await scanning;
    const block = await blockRequest(request);
    const result = pickedForBlock(block);
    const i = result.interpreter;
    return {
      block: {
        key: block.key,
        language: block.target.info,
        languageLabel: interpreters.languageLabel(block.target.language),
        runnable: !!i,
        interpreter: i ? { id: i.id, label: i.label || i.name, path: displayPath(i.path, home) } : null,
        cwd: displayPath(block.cwd, home),
        folderTrusted: settings.trusted.includes(block.trustKey),
        runIn: settings.runIn === 'terminal' && terminals.availability().ok ? 'terminal' : 'output',
      },
    };
  });

  handle('run:start-block', async (event, request, options) => {
    const text = request && typeof request.text === 'string' ? request.text : null;
    if (text === null || !text.trim()) fail('invalid-block', 'The code block is empty.');
    if (text.length > blocks.LIMITS.textChars) fail('too-large', 'The code block is too large to run.');
    if (text.includes('\0')) fail('invalid-block', 'The code block is not text.');
    const block = await blockRequest(request);
    if (scanning) await scanning;
    const result = pickedForBlock(block);
    if (!result.interpreter) fail('no-interpreter', `No interpreter for ${block.target.info} code blocks was found on this computer. Settings > Interpreters can add one.`);
    const interpreter = result.interpreter;
    if (platform === 'win32' && interpreters.isWindowsScript(interpreter.path)) fail('invalid-binary', 'This interpreter is a .cmd or .bat file, which cannot be started without a shell. Choose another one.');
    const live = typeof manager.get === 'function' ? manager.get(block.key) : null;
    if (live && live.running) fail('already-running', 'This code block is already running. Stop it first.');
    await confirmTrust(event, block.trustKey, block.purpose);

    // the block's text, exactly, in a file of the app's own: that file is the interpreter's argument
    const script = await blockFiles.write(text, block.target.ext);
    try {
      const command = interpreters.commandFor(interpreter, script);
      const { env: base } = await loginEnv({});
      const { __PATH_PREPEND__: prepend, ...added } = command.env;
      const env = { ...base, ...added };
      if (prepend) env.PATH = [prepend, base.PATH || ''].filter(Boolean).join(platform === 'win32' ? ';' : ':');
      const title = `${block.name} \u203a block ${block.ordinal} (${block.target.info})`;
      const spec = {
        key: block.key,
        title,
        file: command.file,
        args: command.args,
        cwd: block.cwd,
        env,
        command: displayCommand(command.file, command.args, { home, scriptPath: script, scriptLabel: `block-${block.ordinal}${block.target.ext}` }),
        cwdLabel: displayPath(block.cwd, home),
        interpreter: interpreter.label || interpreter.name,
      };
      if (settings.runIn === 'terminal' && terminals.availability().ok) {
        const size = options && typeof options === 'object' ? options : {};
        const opened = terminals.create({ ...spec, kind: 'run', env: terminalEnv(env), cols: size.cols, rows: size.rows });
        if (!opened.ok) { blockFiles.remove(script); if (opened.code === 'already-running') return { terminal: null, existing: opened.id, key: block.key }; fail(opened.code, opened.message); }
        fileOfTerminal.set(opened.terminal.id, script);
        return { terminal: opened.terminal, key: block.key };
      }
      const started = manager.start(spec);
      if (!started.ok) fail(started.code, started.message);
      // (a program that could not be started at all has ended already: its 'exit' came before this line)
      const now = typeof manager.get === 'function' ? manager.get(block.key) : null;
      if (now && now.id === started.run.id && now.running) fileOfRun.set(started.run.id, script); else blockFiles.remove(script);
      return { run: started.run, key: block.key };
    } catch (error) {
      blockFiles.remove(script);
      throw error;
    }
  });

  // The working folder of documents' code blocks, chosen with the native picker HERE (the window never names a path).
  handle('run:choose-block-folder', async (event) => {
    const options = { title: 'Working folder for document code blocks', buttonLabel: 'Choose', properties: ['openDirectory', 'createDirectory', 'dontAddToRecent'] };
    const parent = windowOf(event);
    const picked_ = parent ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options);
    if (!picked_ || picked_.canceled || !picked_.filePaths || !picked_.filePaths[0]) return { cancelled: true };
    let folder = picked_.filePaths[0];
    if (!path.isAbsolute(folder)) fail('invalid-path', 'That is not a folder.');
    try { folder = await fs.promises.realpath(folder); } catch { fail('not-found', 'That folder does not exist.'); }
    settings = { ...settings, blockCwd: 'folder', blockFolder: folder };
    persist();
    return { state: changed() };
  });

  const answer = (result) => { if (!result.ok) fail(result.code, result.message); return result; };
  handle('run:stop', async (_event, rel) => ({ run: answer(manager.stop(relOf(rel))).run }));
  handle('run:input', async (_event, rel, text) => { answer(manager.input(relOf(rel), typeof text === 'string' ? text : '')); return {}; });
  handle('run:end-input', async (_event, rel) => { answer(manager.endInput(relOf(rel))); return {}; });
  handle('run:clear', async (_event, rel) => { answer(manager.clear(relOf(rel))); return {}; });
  handle('run:runs', async () => ({ runs: manager.list() }));
  handle('run:forget-trust', async () => {
    const r = root();
    settings = { ...settings, trusted: settings.trusted.filter((t) => t !== r) };
    persist();
    return { state: changed() };
  });

  // --- terminals --------------------------------------------------------------------------------------------
  /** The user's shell: the login environment's SHELL when it is an absolute path to a file, else the platform's. */
  function shellOf(env) {
    if (platform === 'win32') return { file: env.COMSPEC && path.isAbsolute(env.COMSPEC) ? env.COMSPEC : 'powershell.exe', args: [] };
    const candidates = [env.SHELL, platform === 'darwin' ? '/bin/zsh' : '/bin/bash', '/bin/sh'];
    for (const candidate of candidates) {
      try { if (typeof candidate === 'string' && path.isAbsolute(candidate) && fs.statSync(candidate).isFile()) return { file: candidate, args: ['-l'] }; } catch { /* not there */ }
    }
    return { file: '/bin/sh', args: ['-l'] };
  }

  // A new terminal: the user's login shell in a folder of the Files folder (`folder` relative to it, '' = the
  // Files folder itself), or in the home folder when there is no Files folder.
  handle('terminal:start', async (event, request) => {
    const r = request && typeof request === 'object' ? request : {};
    const available = terminals.availability();
    if (!available.ok) fail(available.code, available.message);
    const library_ = library();
    let cwd;
    let trustKey;
    if (library_) {
      const target = await library_.resolveInside(typeof r.folder === 'string' ? r.folder : '', { kind: 'folder', allowRoot: true });
      if (!target.stat || !target.stat.isDirectory()) fail('not-found', 'The folder does not exist any more.');
      cwd = target.absolute;
      trustKey = library_.root;
    } else {
      cwd = home || os.homedir();
      trustKey = cwd;
    }
    await confirmTrust(event, trustKey, 'terminal');
    const { env } = await loginEnv({});
    const shell = shellOf(env);
    const opened = terminals.create({ kind: 'shell', title: path.basename(shell.file).replace(/\.exe$/i, ''), file: shell.file, args: shell.args, cwd, env: terminalEnv(env), cols: r.cols, rows: r.rows, cwdLabel: displayPath(cwd, home), command: shell.file });
    if (!opened.ok) fail(opened.code, opened.message);
    return { terminal: opened.terminal };
  });
  const idOf = (value) => { if (typeof value !== 'string' || !value) fail('not-found', 'No terminal was named.'); return value; };
  handle('terminal:send', async (_event, id, data) => { answer(terminals.write(idOf(id), typeof data === 'string' ? data : '')); return {}; });
  handle('terminal:resize', async (_event, id, cols, rows) => { const result = answer(terminals.resize(idOf(id), cols, rows)); return { cols: result.cols, rows: result.rows }; });
  handle('terminal:ack', async (_event, id, count) => { terminals.ack(idOf(id), count); return {}; });
  handle('terminal:end', async (_event, id) => { answer(terminals.close(idOf(id))); return {}; });
  handle('terminal:retitle', async (_event, id, title) => ({ terminal: answer(terminals.rename(idOf(id), title)).terminal }));
  handle('terminal:all', async () => { const available = terminals.availability(); return { terminals: terminals.list(), available: available.ok, reason: available.ok ? '' : available.message }; });
  handle('terminal:attach', async (_event, id) => { const result = answer(terminals.attach(idOf(id))); return { terminal: result.terminal, replay: result.replay }; });

  // --- quitting ---------------------------------------------------------------------------------------------
  // Programs do not outlive the app: quitting with some still running (a run, or a terminal with something
  // other than its idle shell in it) asks once, then ends them - and every terminal's shell with them.
  let quitConfirmed = false;
  if (app) {
    app.on('before-quit', (event) => {
      const count = manager.liveCount() + terminals.busyCount();
      if (!count || quitConfirmed) return;
      if (unattendedQuit()) return;   // (a quit asked for by a signal - electron/signal-quit.cjs: nobody to ask; will-quit stops them)
      const choice = dialog.showMessageBoxSync({
        type: 'warning',
        buttons: ['Stop and Quit', 'Cancel'],
        defaultId: 1,
        cancelId: 1,
        message: count === 1 ? 'A program is still running' : `${count} programs are still running`,
        detail: 'Quitting stops what you started from the Run panel and closes its terminals.',
      });
      if (choice !== 0) { event.preventDefault(); return; }
      quitConfirmed = true;
    });
    app.on('will-quit', () => { manager.stopAll(); terminals.closeAll(); blockFiles.dispose(); });
  }

  return { manager, terminals, blockFiles, state: publicState, scan, dispose: () => { manager.stopAll(); terminals.closeAll(); blockFiles.dispose(); } };
}

module.exports = { installRunIpc, displayCommand, RunError, CHANNELS, EVENTS };
