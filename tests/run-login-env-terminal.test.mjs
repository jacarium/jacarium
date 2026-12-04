#!/usr/bin/env node
/**
 * Asking the login shell for its environment (electron/launch-env.cjs) leaves the terminal alone: after it,
 * Ctrl+C in the terminal the app was started from still reaches the app.
 *
 * The regression this guards: the probe is `$SHELL -ilc ...`, and `-i` makes the shell interactive. An
 * interactive shell that finds a controlling terminal turns job control on - it moves into a process group of
 * its own and makes that group the terminal's foreground one - and zsh (the default shell on macOS) then runs
 * the command without handing the terminal back. Started from a terminal (./run.sh), the app was left in a
 * BACKGROUND process group of its own terminal: Ctrl+C went to a group that no longer existed, and the app
 * could not be stopped from the terminal any more. The probe now gets a session of its own (no controlling
 * terminal to take).
 *
 * How: a pseudo-terminal of this test's own (the app's terminal component, @lydell/node-pty) with a small Node
 * process in it (tests/helpers/login-env-terminal-inner.cjs) that runs the real probe and then waits; the test
 * types Ctrl+C into the pseudo-terminal - a byte written to the terminal, exactly what a keyboard does, never a
 * signal sent to a process - and the process says whether it got SIGINT. With zsh, with bash, and with a shell
 * whose start-up file is slow, so that the probe gives up and stops it.
 *
 * SAFETY: /bin/zsh and /bin/bash are the system's own binaries, started with HOME and ZDOTDIR in a temp
 * directory: no start-up file of the user is read (.zshenv, .zshrc, .bash_profile ... are looked for THERE),
 * and the PATH is /usr/bin:/bin. The only processes are the pseudo-terminal's child, the shell it asks and the
 * Node that shell starts - all this test's own; nothing is signalled by this test.
 * POSIX only; skipped where a shell or the terminal component is missing.
 *
 * Run: node tests/run-login-env-terminal.test.mjs
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail ? ' | ' + String(detail).slice(0, 600) : ''}`); if (!ok) failed++; };
if (process.platform === 'win32') { console.log('SKIP: POSIX shells and terminals only'); process.exit(0); }
const { loadPty } = require(path.join(repo, 'electron', 'terminal-manager.cjs'));
const pty = loadPty().pty;
if (!pty) { console.log(`SKIP: the terminal component is not installed for ${process.platform}-${process.arch}`); process.exit(0); }

const WORK = await fsp.realpath(await fsp.mkdtemp(path.join(os.tmpdir(), 'jacarium-login-env-terminal-')));
const INNER = path.join(repo, 'tests', 'helpers', 'login-env-terminal-inner.cjs');

/** One run in a pseudo-terminal: what the process reported, and what happened to the Ctrl+C typed once it was ready. */
async function inTerminal(name, shell, { rc = '', timeoutMs = 8000 } = {}) {
  const home = path.join(WORK, name);
  await fsp.mkdir(home, { recursive: true });
  for (const file of ['.zshenv', '.zshrc', '.bash_profile', '.bashrc']) await fsp.writeFile(path.join(home, file), file === '.zshenv' ? '' : `${rc}\n`);
  return new Promise((resolve) => {
    const term = pty.spawn(process.execPath, [INNER, repo], { name: 'xterm', cols: 100, rows: 30, cwd: home, env: { HOME: home, PATH: '/usr/bin:/bin', PROBE_SHELL: shell, PROBE_TIMEOUT: String(timeoutMs) } });
    let out = '';
    let typed = false;
    term.onData((data) => {
      out += data;
      if (!typed && /^READY/m.test(out.replace(/\r/g, ''))) { typed = true; setTimeout(() => term.write('\x03'), 300); }   // (Ctrl+C, typed)
    });
    term.onExit(({ exitCode }) => {
      const text = out.replace(/\r/g, '');
      const field = (key) => (new RegExp(`${key}=(\\w+)`).exec(text) || [])[1] || null;
      resolve({ exitCode, probe: field('probe'), before: field('before'), after: field('after'), sigint: field('sigint'), text });
    });
  });
}

try {
  const cases = [
    ['zsh', '/bin/zsh', {}, 'answered'],
    ['bash', '/bin/bash', {}, 'answered'],
    ['zsh-slow', '/bin/zsh', { rc: '/bin/sleep 6', timeoutMs: 1200 }, 'none'],
  ];
  let ran = 0;
  for (const [name, shell, options, probe] of cases) {
    if (!fs.existsSync(shell)) { console.log(`SKIP: ${shell} is not on this machine (${name})`); continue; }
    ran += 1;
    const r = await inTerminal(name, shell, options);
    const what = name === 'zsh-slow' ? 'zsh with a slow start-up file (the probe gives up and stops it)' : name;
    check(`${what}: the process starts in the foreground of its terminal, and the shell ${probe === 'answered' ? 'answers' : 'is given up on'}`, r.before === 'foreground' && r.probe === probe, r.text);
    check(`${what}: after the probe the process is STILL the terminal's foreground one`, r.after === 'foreground', r.text);
    check(`${what}: Ctrl+C typed in the terminal reaches it`, r.sigint === 'received' && r.exitCode === 0, r.text);
  }
  if (!ran) console.log('SKIP: no shell to ask');
} finally {
  await fsp.rm(WORK, { recursive: true, force: true });
}
console.log(failed ? `\n${failed} check(s) FAILED` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
