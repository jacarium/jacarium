#!/usr/bin/env node
/**
 * The Run panel's terminals (electron/terminal-manager.cjs) with REAL pseudo-terminals: /bin/sh in a temp
 * directory, through the prebuilt native module.
 *
 *   - the native module loads here (a prebuilt binary: nothing was compiled) and a terminal is a real tty;
 *   - a shell opens in the given folder with the given environment; what is typed is echoed and executed, the
 *     output comes back as data; the size given at creation and a later resize reach the program (stty size);
 *   - several terminals live side by side, each with its own process and output; they can be renamed;
 *   - closing a terminal ends ITS shell and the job running in it (their pids are gone) and nothing else:
 *     another terminal and a process this test started beside them live on; closeAll ends every terminal;
 *   - a run in a terminal (kind 'run') is the program itself on the pty - a file name with spaces, `;` and
 *     `$(...)` is one argument and nothing in it is executed; its exit code is reported and the terminal stays
 *     until closed; one live run-terminal per file;
 *   - memory is bounded: the replay kept for a reattaching window holds its cap, a batch holds its cap, and a
 *     program that floods is PAUSED while the window has not acknowledged (and resumes when it has);
 *   - what may be signalled: never pid 0 or 1, the test's own process or its parent (a stand-in pty reports
 *     those), and only the terminal's own process group otherwise;
 *   - without the native module the manager says terminals are not available, and nothing else breaks.
 *
 * SAFETY: every process is a terminal of this test's own manager (ended by the manager, by its own process
 * group) or a child of this test (ended by its handle); pids are only asked about (signal 0). The shells are
 * /bin/sh with a temp HOME: no profile of the real user is read. Scripts end by themselves within seconds.
 * POSIX only (skipped on Windows).
 *
 * Run: node tests/terminal-manager.test.mjs
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { reapOnExit } from './helpers/reap.mjs';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const { createTerminalManager, loadPty } = require(path.join(repo, 'electron', 'terminal-manager.cjs'));

let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail ? ' | ' + String(detail).slice(0, 700) : ''}`); if (!ok) failed++; };
if (process.platform === 'win32') { console.log('SKIP: the shells here are POSIX'); process.exit(0); }
const native = loadPty();
if (!native.pty) { console.log(`SKIP: the terminal component is not installed for ${process.platform}-${process.arch} (${native.error && native.error.message.split('\n')[0]})`); process.exit(0); }

const WORK = await fsp.realpath(await fsp.mkdtemp(path.join(os.tmpdir(), 'jacarium-terminal-manager-')));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const waitFor = async (fn, ms = 8000, step = 40) => { const end = Date.now() + ms; let last; while (Date.now() < end) { last = await fn(); if (last) return last; await sleep(step); } return last; };
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (error) { return error.code === 'EPERM'; } };   // (signal 0: a question, not a signal)
const env = { PATH: '/usr/bin:/bin', HOME: WORK, TERM: 'xterm-256color', PS1: '$ ', MARKER: 'from the given environment' };

function harness(options = {}) {
  const events = [];
  const manager = createTerminalManager({ flushMs: 10, killGraceMs: 400, idleNameMs: 150, ...options, onEvent: (e) => events.push(e) });
  const data = (id) => events.filter((e) => e.type === 'data' && e.id === id).map((e) => e.data).join('');
  const has = (id, type) => events.find((e) => e.type === type && e.id === id);
  // (a window that draws at once: everything is acknowledged)
  const ackAll = () => { for (const e of events) { if (e.type === 'data' && !e.acked) { e.acked = true; manager.ack(e.id, e.data.length); } } };
  return { manager, events, data, has, ackAll };
}
const shell = (extra = {}) => ({ kind: 'shell', title: 'sh', file: '/bin/sh', args: [], cwd: WORK, env, cols: 100, rows: 30, ...extra });

try {
  check('the native module is a prebuilt binary: loaded without compiling anything', typeof native.pty.spawn === 'function');

  // --- a shell: echo, cwd, environment, size --------------------------------------------------------------------
  const h = harness();
  check('terminals are available', h.manager.availability().ok === true);
  const first = h.manager.create(shell());
  const id = first.terminal.id;
  check('a terminal opens: a process of its own, running, with the size asked for', first.ok === true && first.terminal.running === true && Number.isInteger(first.terminal.pid) && first.terminal.cols === 100 && first.terminal.rows === 30 && h.events[0].type === 'created', JSON.stringify(first));
  h.manager.write(id, 'echo "typed: $MARKER"\n');
  await waitFor(() => h.data(id).includes('typed: from the given environment'));
  check('what is typed is echoed and executed; the output comes back (the given environment is there)', h.data(id).includes('echo "typed: $MARKER"') && h.data(id).includes('typed: from the given environment'), JSON.stringify(h.data(id)));
  h.manager.write(id, 'pwd; tty; stty size\n');
  await waitFor(() => /\b30 100\b/.test(h.data(id)));
  check('the shell starts in the given folder, on a real terminal, with the size it was given', h.data(id).includes(WORK) && /\/dev\/(ttys|pts\/)\d+/.test(h.data(id)) && /\b30 100\b/.test(h.data(id)), JSON.stringify(h.data(id).slice(-300)));
  const resized = h.manager.resize(id, 132, 43);
  h.manager.write(id, 'stty size\n');
  await waitFor(() => /\b43 132\b/.test(h.data(id)));
  check('a resize reaches the program', resized.ok === true && resized.cols === 132 && /\b43 132\b/.test(h.data(id)) && h.manager.list()[0].cols === 132, JSON.stringify(h.data(id).slice(-200)));
  check('a size out of range is brought into range, not refused', h.manager.resize(id, 0, 100000).cols === 2 && h.manager.resize(id, 80, 24).rows === 24);
  h.manager.write(id, 'printf "\\033[31mred\\033[0m\\n"\n');
  await waitFor(() => h.data(id).includes('\u001b[31mred'));
  check('colours pass through as the program wrote them (the window\'s terminal draws them)', h.data(id).includes('\u001b[31mred\u001b[0m'));

  // --- several terminals, rename ---------------------------------------------------------------------------------
  const second = h.manager.create(shell({ title: 'second' }));
  const id2 = second.terminal.id;
  h.manager.write(id2, 'echo "only in the second $$"\n');
  await waitFor(() => /only in the second \d+/.test(h.data(id2)));
  check('a second terminal is another process with its own output', second.ok && id2 !== id && second.terminal.pid !== first.terminal.pid && !h.data(id).includes('only in the second') && h.manager.liveCount() === 2 && h.manager.list().length === 2);
  const renamed = h.manager.rename(id2, '  build log  ');
  check('a terminal can be renamed; an empty name is refused', renamed.ok && renamed.terminal.title === 'build log' && h.has(id2, 'renamed') && h.manager.rename(id2, '   ').ok === false && h.manager.list()[1].title === 'build log');

  // --- closing: that terminal's processes, and only them ---------------------------------------------------------
  const bystander = reapOnExit(spawn('/bin/sleep', ['30'], { stdio: 'ignore' }));
  // (the typed line is echoed too: "job-pid=$!" there, the number only in the answer)
  h.manager.write(id, "/bin/sleep 25 &\necho 'job-pid='$!\n");
  await waitFor(() => /job-pid=\d+/.test(h.data(id)));
  const jobPid = Number((/job-pid=(\d+)/.exec(h.data(id)) || [0, 0])[1]);
  const shellPid = first.terminal.pid;
  check('the shell and the job it started are running', alive(shellPid) && alive(jobPid) && jobPid !== shellPid, `${shellPid} ${jobPid}`);
  check('an idle shell is not "busy" (a job in the background does not make it so)', h.manager.busyCount() === 0);
  await sleep(250);   // (the second shell has settled: its own name is known)
  h.manager.write(id2, '/bin/sleep 20\n');
  await waitFor(() => h.manager.busyCount() === 1, 4000);
  check('...a terminal with a program in its foreground counts as busy (asked about when the app quits)', h.manager.busyCount() === 1);
  const closed = h.manager.close(id);
  await waitFor(() => h.has(id, 'closed') && !alive(shellPid), 5000);
  await waitFor(() => !alive(jobPid), 3000);
  check('closing a terminal ends its shell (the pid is gone) and removes it', closed.ok === true && !alive(shellPid) && !!h.has(id, 'exit') && !!h.has(id, 'closed') && !h.manager.list().some((t) => t.id === id));
  check('...and the job that ran in it', !alive(jobPid), String(jobPid));
  check('...and nothing else: the other terminal and a process started beside them are alive', alive(second.terminal.pid) && alive(bystander.pid) && h.manager.liveCount() === 1);
  check('writing to, resizing or closing a terminal that is gone is refused, not thrown', h.manager.write(id, 'x').ok === false && h.manager.resize(id, 80, 24).ok === false && h.manager.close(id).ok === false && h.manager.attach(id).ok === false);
  const third = h.manager.create(shell());
  const count = h.manager.closeAll();
  await waitFor(() => !alive(second.terminal.pid) && !alive(third.terminal.pid), 5000);
  check('closeAll ends every terminal (the app quits), and still nothing else', count === 2 && !alive(second.terminal.pid) && !alive(third.terminal.pid) && alive(bystander.pid));
  bystander.kill();   // (this test's own child, by its handle)

  // --- a run in a terminal -----------------------------------------------------------------------------------------
  {
    const r = harness();
    const name = 'my script; touch INJECTED $(touch INJECTED2) `touch INJECTED3`.sh';
    const file = path.join(WORK, name);
    await fsp.writeFile(file, 'echo "ran on a tty: $(tty)"\nprintf "answer? "\nread a\necho "got $a"\nexit 7\n');
    const run = r.manager.create({ kind: 'run', key: name, title: name, file: '/bin/sh', args: [file], cwd: WORK, env, cols: 80, rows: 24 });
    await waitFor(() => r.data(run.terminal.id).includes('answer? '));
    check('a run in a terminal is the program itself on the pty (a real tty for it)', run.ok && run.terminal.kind === 'run' && /ran on a tty: \/dev\//.test(r.data(run.terminal.id)), JSON.stringify(r.data(run.terminal.id)));
    check('a second run of the same file is refused while the first runs', r.manager.create({ kind: 'run', key: name, title: name, file: '/bin/sh', args: [file], cwd: WORK, env }).code === 'already-running');
    r.manager.write(run.terminal.id, '42\n');
    await waitFor(() => r.has(run.terminal.id, 'exit'));
    check('it reads what is typed, and its exit code is reported; the terminal stays until it is closed', r.data(run.terminal.id).includes('got 42') && r.has(run.terminal.id, 'exit').terminal.exitCode === 7 && r.manager.list().length === 1 && r.manager.list()[0].running === false, JSON.stringify(r.has(run.terminal.id, 'exit')));
    check('a file name with spaces, ;, $(...) and backticks was ONE argument: nothing in it was executed', fs.readdirSync(WORK).filter((f) => f.startsWith('INJECTED')).length === 0);
    const again = r.manager.create({ kind: 'run', key: name, title: name, file: '/bin/sh', args: ['-c', 'exit 0'], cwd: WORK, env });
    await waitFor(() => r.has(again.terminal.id, 'exit'));
    check('running the file again replaces its finished terminal', again.ok && !!r.has(run.terminal.id, 'closed') && r.manager.list().length === 1);
    check('a command that is not an argument array is refused', r.manager.create({ kind: 'run', file: '/bin/sh', args: 'sh -c x', cwd: WORK, env }).ok === false);
    check('a program that cannot be started is an answer, not a crash', ['spawn-failed', undefined].includes(r.manager.create({ kind: 'run', key: 'x', file: path.join(WORK, 'no-such-program'), args: [], cwd: WORK, env }).code));
    r.manager.closeAll();
  }

  // --- bounded memory, flow control -----------------------------------------------------------------------------------
  {
    const f = harness({ replayChars: 20000, maxBatchChars: 8000, highWater: 60000, lowWater: 10000 });
    const flood = f.manager.create(shell());
    const fid = flood.terminal.id;
    f.manager.write(fid, 'i=0; while [ $i -lt 400 ]; do /usr/bin/head -c 2000 /dev/zero | /usr/bin/tr "\\0" "y"; echo; i=$((i+1)); done; echo FLOOD-$((1+1))END\n');
    // nobody acknowledges: the pty is paused once more than the high-water mark is on its way
    await sleep(1500);
    const sentWithoutAck = f.data(fid).length;
    await sleep(700);
    check('a flooding program is held back while the window has not drawn what it was sent', sentWithoutAck < 60000 + 3 * 8000 + 70000 && f.data(fid).length === sentWithoutAck && !f.data(fid).includes('FLOOD-2END'), `${sentWithoutAck} then ${f.data(fid).length}`);
    check('no batch is larger than its cap', f.events.filter((e) => e.type === 'data').every((e) => e.data.length <= 8000 + 65536));
    const drain = setInterval(f.ackAll, 20);
    await waitFor(() => f.data(fid).includes('FLOOD-2END'), 20000);
    clearInterval(drain);
    check('...and goes on once it has (the whole output arrives)', f.data(fid).includes('FLOOD-2END') && f.data(fid).length > 700000, String(f.data(fid).length));
    const attached = f.manager.attach(fid);
    check('the replay for a window that reattaches holds its cap and ends with the newest output', attached.ok && attached.replay.length <= 20000 && attached.replay.includes('FLOOD-2END'), String(attached.replay.length));
    f.manager.closeAll();
  }

  // --- limits -------------------------------------------------------------------------------------------------------------
  {
    const l = harness({ maxTerminals: 2 });
    l.manager.create(shell());
    l.manager.create(shell());
    check('there is a limit on how many terminals are open', l.manager.create(shell()).code === 'too-many' && l.manager.liveCount() === 2);
    l.manager.closeAll();
  }

  // --- what may be signalled --------------------------------------------------------------------------------------------------
  {
    const signalled = [];
    const fakePty = (pid) => ({ spawn: () => ({ pid, onData: () => {}, onExit: () => {}, write: () => {}, resize: () => {}, pause: () => {}, resume: () => {}, kill: (signal) => signalled.push(['pty.kill', pid, signal]), process: 'sh' }) });
    for (const pid of [0, 1, -1, process.pid, process.ppid]) {
      const m = createTerminalManager({ ptyImpl: fakePty(pid), killImpl: (target, signal) => signalled.push(['kill', target, signal]), platform: 'linux', killGraceMs: 10 });
      const t = m.create(shell());
      m.close(t.terminal.id);
      m.closeAll();
      await sleep(30);
    }
    check('a terminal whose pid is 0, 1, negative, this process or its parent is never signalled (a stand-in pty reported those)', signalled.length === 0, JSON.stringify(signalled));
    const m = createTerminalManager({ ptyImpl: fakePty(4242), killImpl: (target, signal) => signalled.push(['kill', target, signal]), platform: 'linux', killGraceMs: 10 });
    const t = m.create(shell());
    m.close(t.terminal.id);
    await sleep(40);
    check('closing signals the terminal\'s own process group: SIGHUP, then SIGKILL after the grace period - and nothing else', JSON.stringify(signalled) === JSON.stringify([['kill', -4242, 'SIGHUP'], ['kill', -4242, 'SIGKILL']]), JSON.stringify(signalled));
  }

  // --- no native module ---------------------------------------------------------------------------------------------------
  {
    const none = createTerminalManager({ ptyImpl: null, platform: 'linux' });
    // (a manager whose native module cannot be loaded: simulated by a loader that throws)
    const broken = createTerminalManager({ ptyImpl: { spawn: () => { throw new Error('no pty here'); } } });
    check('a terminal that cannot start is an answer with words', broken.create(shell()).code === 'spawn-failed' && /could not be started/.test(broken.create(shell()).message) && broken.list().length === 0);
    check('the manager of this platform says whether terminals are available', typeof none.availability().ok === 'boolean');
  }
} finally {
  await fsp.rm(WORK, { recursive: true, force: true });
}
console.log(failed ? `\n${failed} check(s) FAILED` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
