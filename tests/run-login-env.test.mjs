#!/usr/bin/env node
/**
 * The environment of the user's programs (electron/launch-env.cjs), with a STAND-IN login shell in a temp
 * directory (a small script named zsh that sets what a shell profile would and runs the command it is given):
 *
 *   - the login shell's environment is read (a variable its profile exports, its PATH) and laid over the
 *     launch environment; the usual tool directories are appended to the PATH;
 *   - the app's own switches are never passed on (ELECTRON_RUN_AS_NODE, the probe's own variables), and the
 *     copy of the launch environment is made when the module loads - what is put into process.env later
 *     (the app's settings and tokens, electron/load-env.cjs) is not in it;
 *   - a shell that does not answer in time is stopped (by its handle) and the launch environment is used; so
 *     is a shell that prints nonsense, a shell this module does not know, and JACARIUM_LOGIN_ENV=off;
 *   - the shell is resolved once; `refresh` asks again.
 *
 * SAFETY: the real login shell and the real profile files are never run or read - SHELL points at the
 * stand-in. The only processes are the stand-in and the Node it starts, both this test's own.
 * POSIX only (skipped on Windows).
 *
 * Run: node tests/run-login-env.test.mjs
 */
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);

let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail ? ' | ' + String(detail).slice(0, 600) : ''}`); if (!ok) failed++; };
if (process.platform === 'win32') { console.log('SKIP: the stand-in shell is a POSIX script'); process.exit(0); }

process.env.JACARIUM_TEST_BEFORE_LOAD = 'before';
const L = require(path.join(repo, 'electron', 'launch-env.cjs'));
process.env.JACARIUM_TEST_SECRET_TOKEN = 'loaded-after-launch';   // what load-env.cjs does with the app's settings

const WORK = await fsp.realpath(await fsp.mkdtemp(path.join(os.tmpdir(), 'jacarium-login-env-')));
const shell = async (dir, body) => { const file = path.join(WORK, dir, 'zsh'); await fsp.mkdir(path.dirname(file), { recursive: true }); await fsp.writeFile(file, `#!/bin/sh\n${body}\n`, { mode: 0o755 }); return file; };
const base = (SHELL, extra = {}) => ({ PATH: '/usr/bin:/bin', HOME: WORK, SHELL, ELECTRON_RUN_AS_NODE: '1', JACARIUM_USER_DATA_DIR: '/x', KEPT: 'yes', ...extra });

try {
  check('the launch environment is a copy made when the module loads: what the app adds later is not in it', L.launchEnv.JACARIUM_TEST_BEFORE_LOAD === 'before' && !('JACARIUM_TEST_SECRET_TOKEN' in L.launchEnv) && Object.isFrozen(L.launchEnv));

  const good = await shell('good', 'export FROM_PROFILE="set by the profile"\nexport PATH="/fake/homebrew/bin:$PATH"\necho "noise a profile prints"\n[ "$1" = "-ilc" ] || exit 9\nexec /bin/sh -c "$2"');
  const probed = await L.probeLoginShell({ env: base(good), execPath: process.execPath });
  check('the login shell is asked with -ilc and its environment is read, whatever else it prints', !!probed && probed.FROM_PROFILE === 'set by the profile' && probed.PATH.startsWith('/fake/homebrew/bin:'), JSON.stringify(probed && { p: probed.PATH, f: probed.FROM_PROFILE }));

  L.resetForTests();
  let resolved = await L.resolveLoginEnv({ env: base(good), execPath: process.execPath, platform: 'darwin' });
  check('the environment for programs is the shell\'s over the launch one', resolved.source === 'login-shell' && resolved.env.FROM_PROFILE === 'set by the profile' && resolved.env.KEPT === 'yes' && resolved.env.HOME === WORK, JSON.stringify(resolved.source));
  check('...with the usual tool directories appended to the PATH, nothing removed', resolved.env.PATH.startsWith('/fake/homebrew/bin:/usr/bin:/bin') && resolved.env.PATH.split(':').includes('/opt/homebrew/bin'), resolved.env.PATH);
  check('...and without the app\'s own switches', ['ELECTRON_RUN_AS_NODE', 'ELECTRON_NO_ATTACH_CONSOLE', 'JACARIUM_ENV_PROBE', 'JACARIUM_USER_DATA_DIR', 'JACARIUM_LOGIN_ENV'].every((key) => !(key in resolved.env)), Object.keys(resolved.env).filter((k) => /ELECTRON|JACARIUM/.test(k)).join(','));
  const again = await L.resolveLoginEnv({ env: base(path.join(WORK, 'nowhere', 'zsh')) });
  check('it is resolved once per run of the app', again === resolved);

  const hanging = await shell('hanging', 'exec /bin/sleep 6');
  const started = Date.now();
  const none = await L.probeLoginShell({ env: base(hanging), execPath: process.execPath, timeoutMs: 500 });
  check('a shell that does not answer is given up on in time', none === null && Date.now() - started < 3000, `${Date.now() - started} ms`);
  resolved = await L.resolveLoginEnv({ refresh: true, env: base(hanging), execPath: process.execPath, timeoutMs: 300, platform: 'darwin' });
  check('...and the launch environment is used instead (refresh asks again)', resolved.source === 'fallback' && resolved.env.KEPT === 'yes' && !('FROM_PROFILE' in resolved.env) && resolved.env.PATH.startsWith('/usr/bin:/bin') && !('ELECTRON_RUN_AS_NODE' in resolved.env));

  const nonsense = await shell('nonsense', 'echo "__JACARIUM_ENV_START__{not json__JACARIUM_ENV_END__"');
  check('a shell that prints nonsense is not believed', (await L.probeLoginShell({ env: base(nonsense), execPath: process.execPath })) === null);
  const silent = await shell('silent', 'exit 0');
  check('...nor one that prints nothing', (await L.probeLoginShell({ env: base(silent), execPath: process.execPath })) === null);

  let spawned = 0;
  const counting = () => { spawned++; throw new Error('must not be started'); };
  check('a shell this module does not know how to ask is not started', (await L.probeLoginShell({ env: base('/usr/local/bin/nushell'), spawnImpl: counting })) === null && spawned === 0);
  check('nothing is started on Windows', (await L.probeLoginShell({ env: base(good), platform: 'win32', spawnImpl: counting })) === null && spawned === 0);
  resolved = await L.resolveLoginEnv({ refresh: true, env: base(good, { JACARIUM_LOGIN_ENV: 'off' }), spawnImpl: counting, platform: 'linux' });
  check('JACARIUM_LOGIN_ENV=off skips the shell', resolved.source === 'launch' && spawned === 0 && resolved.env.KEPT === 'yes');
  const seen = [];
  await L.probeLoginShell({ env: base('relative/zsh'), platform: 'darwin', spawnImpl: (file, args, options) => { seen.push({ file, args, options }); throw new Error('stop here'); } });
  check('a SHELL that is not an absolute path is not used (the platform\'s default is)', seen.length === 1 && seen[0].file === '/bin/zsh');
  check('the probe gets a session of its own (detached): an interactive shell must not find the terminal the app was started from (tests/run-login-env-terminal.test.mjs)', seen[0].options.detached === true && seen[0].options.stdio[0] === 'ignore');
  check('the probe is spawned without a shell of its own, with a constant command (no user data in it)', seen[0].options.shell === false && seen[0].args[0] === '-ilc' && !seen[0].args[1].includes(WORK) && !seen[0].args[1].includes(process.execPath) && seen[0].options.env.JACARIUM_ENV_PROBE === process.execPath, JSON.stringify(seen[0].args));
} finally {
  L.resetForTests();
  await fsp.rm(WORK, { recursive: true, force: true });
}
console.log(failed ? `\n${failed} check(s) FAILED` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
