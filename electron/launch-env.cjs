// The environment a program started by the user (the Run panel, electron/run-ipc.cjs) gets.
//
// Two things make `process.env` the wrong answer:
//
//   1. The app puts its OWN settings into process.env at start (electron/load-env.cjs reads ~/.jacarium.env:
//      API tokens, endpoints). A script the user runs must never inherit those. So this module is required
//      FIRST by electron/main.cjs and keeps a copy of the environment as the app was launched with it
//      (`launchEnv`), before anything is added.
//   2. A desktop app started from the Finder, the Dock or a launcher has the login session's minimal
//      environment, not the shell's: no Homebrew, pyenv, nvm or conda on the PATH. resolveLoginEnv() asks the
//      user's login shell for its environment ONCE (the way editors do): `$SHELL -ilc` running this very
//      binary as Node to print the environment between two markers. The command line is a constant - nothing
//      of the user's data is ever put into it - and the shell is the one named by the launch environment's
//      SHELL (an absolute path) or the platform's default. The shell is given a few seconds; when it does not
//      answer, or answers nonsense, the launch environment with the usual tool directories appended
//      (electron/cli-path.cjs) is used instead. The probe is the only process this module starts, and the
//      only one it ever stops (by its own handle, when it runs out of time).
//
// JACARIUM_LOGIN_ENV=off skips the shell (tests, and a user whose shell start-up is slow or interactive).
//
// Free of Electron imports: tests/run-login-env.test.mjs runs it with a stand-in shell.

const path = require('path');
const { spawn } = require('child_process');
const { withCliPath } = require('./cli-path.cjs');

/** The environment the app was launched with (a copy made when this module was first required). */
const launchEnv = Object.freeze({ ...process.env });

// never handed to a program: they change how a child Node / Electron behaves, or are this module's own
const STRIPPED = ['ELECTRON_RUN_AS_NODE', 'ELECTRON_NO_ATTACH_CONSOLE', 'ELECTRON_NO_ASAR', 'JACARIUM_ENV_PROBE', 'JACARIUM_USER_DATA_DIR', 'JACARIUM_LOGIN_ENV', 'JACARIUM_RUN_SCAN', 'JACARIUM_RUN_PATH_ONLY', 'JACARIUM_RUN_OUTPUT_LIMIT', 'JACARIUM_DEV_SERVER_PORT'];
const PROBE_TIMEOUT_MS = 8000;
const MAX_PROBE_BYTES = 4 * 1024 * 1024;
const START = '__JACARIUM_ENV_START__';
const END = '__JACARIUM_ENV_END__';
// (a constant: the Node binary comes from the environment variable, never from string interpolation)
const PROBE_COMMAND = `"$JACARIUM_ENV_PROBE" -e 'process.stdout.write("${START}" + JSON.stringify(process.env) + "${END}")'`;

function cleaned(env) {
  const out = {};
  for (const [key, value] of Object.entries(env || {})) {
    if (typeof value !== 'string' || STRIPPED.includes(key)) continue;
    out[key] = value;
  }
  return out;
}

/** The arguments that make `shell` a login shell running one command (null: a shell this module does not know how to ask). */
function probeArgs(shell) {
  const name = path.basename(shell).toLowerCase();
  if (['zsh', 'bash'].includes(name)) return ['-ilc', PROBE_COMMAND];
  if (['sh', 'dash', 'ksh', 'fish'].includes(name)) return ['-lc', PROBE_COMMAND];
  return null;
}

/**
 * The login shell's environment as an object, or null when it could not be read.
 * @param {object} options  { env, platform, execPath, timeoutMs, spawnImpl }
 */
function probeLoginShell({ env = launchEnv, platform = process.platform, execPath = process.execPath, timeoutMs = PROBE_TIMEOUT_MS, spawnImpl = spawn } = {}) {
  return new Promise((resolve) => {
    if (platform === 'win32') { resolve(null); return; }
    const shell = typeof env.SHELL === 'string' && path.isAbsolute(env.SHELL) ? env.SHELL : (platform === 'darwin' ? '/bin/zsh' : '/bin/bash');
    const args = probeArgs(shell);
    if (!args) { resolve(null); return; }
    let child;
    let settled = false;
    let out = '';
    const finish = (value) => { if (settled) return; settled = true; clearTimeout(timer); resolve(value); };
    try {
      child = spawnImpl(shell, args, {
        shell: false,
        // A session of its OWN (setsid), so the shell has no controlling terminal. `-i` makes zsh and bash
        // interactive, and an interactive shell that finds a terminal turns job control on: it moves into a
        // process group of its own and makes that group the terminal's foreground one. zsh then runs the
        // command without ever handing the terminal back - so when the app was started from a terminal
        // (./run.sh), that terminal's foreground group was a dead one from then on, and Ctrl+C reached
        // nobody: the app could no longer be stopped from the terminal it was started in.
        detached: true,
        stdio: ['ignore', 'pipe', 'ignore'],
        env: { ...cleaned(env), ELECTRON_RUN_AS_NODE: '1', ELECTRON_NO_ATTACH_CONSOLE: '1', JACARIUM_ENV_PROBE: execPath },
        windowsHide: true,
      });
    } catch { resolve(null); return; }
    // (the probe this function started, by its own handle: nothing else is ever signalled here. The shell leads
    // the process group of its session, whose id is its pid, so what it started - still starting, in a slow
    // start-up file - goes with it)
    const stop = () => {
      try { if (child.pid > 1) { process.kill(-child.pid, 'SIGKILL'); return; } } catch { /* no such group (any more) */ }
      try { child.kill('SIGKILL'); } catch { /* gone */ }
    };
    const timer = setTimeout(() => { stop(); finish(null); }, timeoutMs);
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => { if (out.length < MAX_PROBE_BYTES) out += chunk; });
    child.on('error', () => finish(null));
    child.on('close', () => {
      const from = out.indexOf(START);
      const to = out.lastIndexOf(END);
      if (from === -1 || to <= from) { finish(null); return; }
      try {
        const parsed = JSON.parse(out.slice(from + START.length, to));
        finish(parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null);
      } catch { finish(null); }
    });
  });
}

let resolved = null;   // the promise of the one resolution

/**
 * The environment for the user's programs: the login shell's when it could be read, else the launch
 * environment - in both cases without the app's own variables and with the usual tool directories on the PATH.
 * Resolved once per run of the app; `refresh` asks the shell again (Settings > Interpreters > Rescan).
 * @returns {Promise<{ env: object, source: 'login-shell'|'launch'|'fallback' }>}
 */
function resolveLoginEnv({ refresh = false, ...options } = {}) {
  if (resolved && !refresh) return resolved;
  const base = options.env || launchEnv;
  const platform = options.platform || process.platform;
  resolved = (async () => {
    const off = String(base.JACARIUM_LOGIN_ENV || '').toLowerCase() === 'off';
    const fromShell = off ? null : await probeLoginShell({ ...options, env: base, platform });
    const merged = fromShell ? { ...cleaned(base), ...cleaned(fromShell) } : cleaned(base);
    // 'fallback': the shell was asked and did not answer (Settings > Interpreters says so)
    const source = fromShell ? 'login-shell' : off || platform === 'win32' ? 'launch' : 'fallback';
    return { env: withCliPath(merged, { platform }), source };
  })();
  return resolved;
}

function resetForTests() { resolved = null; }

module.exports = { launchEnv, resolveLoginEnv, probeLoginShell, cleaned, STRIPPED, resetForTests };
