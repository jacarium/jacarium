// The operating system's Trash, opened in the system file manager: where the
// desktop app's Files "Delete" puts things (shell.trashItem), so the Files
// menu's "Trash" can show it (electron/fs-library-ipc.cjs, 'fs-library:open-trash').
//
//   macOS    Finder's Trash: shell.openPath(~/.Trash), then /usr/bin/open on it.
//            Finder does the reading, so the app needs no Full Disk Access.
//   Linux    gio open trash:///, then xdg-open trash:///, then the folder
//            $XDG_DATA_HOME/Trash/files (default ~/.local/share/Trash/files).
//   Windows  the Recycle Bin: explorer.exe shell:RecycleBinFolder, then
//            shell.openExternal('shell:RecycleBinFolder').
//
// Nothing here comes from the renderer: the programs and their arguments are
// fixed, the only paths are the user's home and XDG_DATA_HOME, and every
// program is started with execFile (no shell). Each step is tried in order
// until one works; openSystemTrash never throws - it answers
// { ok: true, via } or { ok: false, tried: [{ via, error }] }.
//
// The platform, the environment, the home, execFile and Electron's shell are
// passed in, so tests/system-trash.test.mjs runs every branch with stand-ins
// and never opens a real Trash.

const path = require('path');
const os = require('os');
const childProcess = require('child_process');

/** A program that has not answered by now was started and is still showing its window (xdg-open may stay). */
const STARTED_AFTER_MS = 4000;
const TRASH_URI = 'trash:///';
const RECYCLE_BIN = 'shell:RecycleBinFolder';

/**
 * What to try, in order, on a platform: { via, kind: 'exec' | 'openPath' | 'openExternal', ... }.
 *   exec          file, args; `anyExit`: the program's exit code says nothing (explorer.exe answers 1 when it worked)
 *   openPath      target (a folder), through Electron's shell
 *   openExternal  target (a fixed URI), through Electron's shell
 */
function trashOpenSteps({ platform = process.platform, env = process.env, home = os.homedir() } = {}) {
  const e = env || {};
  if (platform === 'darwin') {
    const trash = path.posix.join(home, '.Trash');
    return [
      { via: 'shell.openPath', kind: 'openPath', target: trash },
      { via: 'open', kind: 'exec', file: '/usr/bin/open', args: [trash] },
    ];
  }
  if (platform === 'win32') {
    const root = typeof e.SystemRoot === 'string' && path.win32.isAbsolute(e.SystemRoot) ? e.SystemRoot : (typeof e.windir === 'string' && path.win32.isAbsolute(e.windir) ? e.windir : 'C:\\Windows');
    return [
      { via: 'explorer.exe', kind: 'exec', file: path.win32.join(root, 'explorer.exe'), args: [RECYCLE_BIN], anyExit: true },
      { via: 'shell.openExternal', kind: 'openExternal', target: RECYCLE_BIN },
    ];
  }
  // Linux and the other XDG desktops (a relative XDG_DATA_HOME is not valid: the default is used)
  const data = typeof e.XDG_DATA_HOME === 'string' && path.posix.isAbsolute(e.XDG_DATA_HOME) ? e.XDG_DATA_HOME : path.posix.join(home, '.local', 'share');
  return [
    { via: 'gio', kind: 'exec', file: 'gio', args: ['open', TRASH_URI] },
    { via: 'xdg-open', kind: 'exec', file: 'xdg-open', args: [TRASH_URI] },
    { via: 'shell.openPath', kind: 'openPath', target: path.posix.join(data, 'Trash', 'files') },
  ];
}

/** Start one program (no shell): '' when it worked, else why not. */
function run(step, { execFile, env, startedAfterMs }) {
  return new Promise((resolve) => {
    let done = false;
    let timer = null;
    const finish = (error) => { if (done) return; done = true; if (timer) clearTimeout(timer); resolve(error); };
    let child = null;
    try {
      child = execFile(step.file, step.args, { shell: false, env, windowsHide: false, maxBuffer: 64 * 1024, encoding: 'utf8' }, (error) => {
        if (!error) return finish('');
        // (not started at all: the program is not there, or may not be run)
        if (typeof error.code === 'string') return finish(error.code);
        finish(step.anyExit ? '' : `exit ${error.code == null ? error.signal || 'unknown' : error.code}`);
      });
    } catch (error) {
      return finish((error && (error.code || error.message)) || 'not started');
    }
    // still running: it was started, and is showing the window (it is left alone, and does not keep the app alive)
    timer = setTimeout(() => { try { if (child && typeof child.unref === 'function') child.unref(); } catch { /* gone */ } finish(''); }, startedAfterMs);
  });
}

/**
 * Open the system's Trash in the file manager. Takes NO target: everything is decided here.
 * @param {object} options { platform, env, home, execFile, shell: { openPath, openExternal }, log, startedAfterMs }
 * @returns {Promise<{ ok: true, via: string } | { ok: false, tried: { via: string, error: string }[] }>}
 */
async function openSystemTrash({ platform = process.platform, env = process.env, home = os.homedir(), execFile = childProcess.execFile, shell = null, log = () => {}, startedAfterMs = STARTED_AFTER_MS } = {}) {
  const tried = [];
  let steps = [];
  try { steps = trashOpenSteps({ platform, env, home }); } catch (error) { tried.push({ via: 'steps', error: String((error && error.message) || error) }); }
  for (const step of steps) {
    let error = '';
    try {
      if (step.kind === 'exec') error = await run(step, { execFile, env, startedAfterMs });
      else if (step.kind === 'openPath') error = shell && typeof shell.openPath === 'function' ? await shell.openPath(step.target) : 'no shell';
      else if (shell && typeof shell.openExternal === 'function') await shell.openExternal(step.target);
      else error = 'no shell';
    } catch (e) {
      error = String((e && e.message) || e || 'failed');
    }
    if (!error) return { ok: true, via: step.via };
    tried.push({ via: step.via, error: String(error) });
  }
  try { log(`[FsLibrary] the system Trash could not be opened: ${tried.map((t) => `${t.via}: ${t.error}`).join('; ')}`); } catch { /* no log */ }
  return { ok: false, tried };
}

module.exports = { openSystemTrash, trashOpenSteps, STARTED_AFTER_MS, TRASH_URI, RECYCLE_BIN };
