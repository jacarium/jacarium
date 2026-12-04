// The "app" of tests/run-login-env-terminal.test.mjs: it runs INSIDE a pseudo-terminal (its controlling
// terminal, as the terminal ./run.sh is started from is the app's), asks the login shell for its environment the
// way the app does (electron/launch-env.cjs), then waits for the terminal's Ctrl+C. It reports which process
// group the terminal's foreground one is before and after (ps, about this process only).
// argv: <repo>   env: PROBE_SHELL, PROBE_TIMEOUT, HOME (a temp directory)
const { execFileSync } = require('child_process');
const path = require('path');

const { probeLoginShell } = require(path.join(process.argv[2], 'electron', 'launch-env.cjs'));
const groups = () => { const [, pgid, tpgid] = execFileSync('/bin/ps', ['-o', 'pid=,pgid=,tpgid=', '-p', String(process.pid)]).toString().trim().split(/\s+/); return { pgid, tpgid }; };

process.on('SIGINT', () => { console.log('RESULT sigint=received'); process.exit(0); });
(async () => {
  const before = groups();
  const answer = await probeLoginShell({
    env: { HOME: process.env.HOME, ZDOTDIR: process.env.HOME, SHELL: process.env.PROBE_SHELL, PATH: '/usr/bin:/bin', TERM: 'xterm' },
    execPath: process.execPath,
    timeoutMs: Number(process.env.PROBE_TIMEOUT || 8000),
  });
  const after = groups();
  console.log(`RESULT probe=${answer ? 'answered' : 'none'} before=${before.pgid === before.tpgid ? 'foreground' : 'background'} after=${after.pgid === after.tpgid ? 'foreground' : 'background'}`);
  console.log('READY');
  setTimeout(() => { console.log('RESULT sigint=never'); process.exit(3); }, 4000);
})();
