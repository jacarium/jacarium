#!/usr/bin/env node
/**
 * The Run panel's processes (electron/run-manager.cjs), with real - synthetic - scripts in a temp directory:
 *
 *   - stdout and stderr stream in as they are written, as separate streams; the exit code and the times are
 *     reported; a missing interpreter is an error of the run, not a crash;
 *   - a line written to the run reaches the program's stdin; end-of-input ends a program that reads to the end;
 *   - Stop ends the program AND what it started (its process group), and ONLY that: a process this test
 *     started beside it is still alive afterwards; a program that ignores SIGTERM is ended after the grace
 *     period; stopAll() ends every live run;
 *   - the output ring buffer holds its cap however much a program prints (the dropped amount is counted), and
 *     so does every batch sent to the window;
 *   - no shell: a file name with spaces, `;`, `$(...)` and quotes is ONE argument - the script runs and nothing
 *     in its name is executed;
 *   - one live run per file; a finished run can be cleared, a live one cannot;
 *   - signalTarget() refuses pid 0, 1, negative numbers, fractions, the process itself and its parent, and a
 *     stand-in kill function shows the only pid ever signalled is the run's own group.
 *
 * SAFETY: every process here is either a run of this test's own manager (ended by the manager, by pid group)
 * or a child of this test (ended by its handle). Existence is read with signal 0, which signals nothing. The
 * scripts end by themselves within seconds even if the test dies. POSIX only (skipped on Windows).
 *
 * Run: node tests/run-manager.test.mjs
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
const { createRunManager, OutputBuffer, signalTarget } = require(path.join(repo, 'electron', 'run-manager.cjs'));

let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail ? ' | ' + String(detail).slice(0, 600) : ''}`); if (!ok) failed++; };
if (process.platform === 'win32') { console.log('SKIP: POSIX shells are needed for the synthetic scripts'); process.exit(0); }

const WORK = await fsp.realpath(await fsp.mkdtemp(path.join(os.tmpdir(), 'jacarium-run-manager-')));
const SH = '/bin/sh';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const waitFor = async (fn, ms = 8000, step = 40) => { const end = Date.now() + ms; let last; while (Date.now() < end) { last = await fn(); if (last) return last; await sleep(step); } return last; };
const script = async (name, body) => { const file = path.join(WORK, name); await fsp.writeFile(file, body); return file; };
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (error) { return error.code === 'EPERM'; } };   // (signal 0: a question, not a signal)
const env = { PATH: '/usr/bin:/bin', HOME: WORK };

function harness(options = {}) {
  const events = [];
  const manager = createRunManager({ flushMs: 20, ...options, onEvent: (e) => events.push(e) });
  const text = (key, stream) => events.filter((e) => e.type === 'output' && e.key === key).flatMap((e) => e.chunks).filter((c) => !stream || c.stream === stream).map((c) => c.text).join('');
  const exited = (key) => events.find((e) => e.type === 'exit' && e.key === key);
  return { manager, events, text, exited };
}
const spec = (key, file, extra = {}) => ({ key, title: path.basename(file), file: SH, args: [file], cwd: WORK, env, command: `sh ${path.basename(file)}`, ...extra });

try {
  // --- streams, exit code -----------------------------------------------------------------------------------
  {
    const h = harness();
    const file = await script('streams.sh', 'echo "to stdout"\necho "to stderr" >&2\nsleep 0.3\necho "later"\nexit 3\n');
    const started = h.manager.start(spec('streams.sh', file));
    check('a run starts and says so (a pid, running)', started.ok === true && started.run.running === true && Number.isInteger(started.run.pid) && h.events[0]?.type === 'started', JSON.stringify(started));
    const early = await waitFor(() => h.text('streams.sh', 'out').includes('to stdout') && !h.exited('streams.sh'));
    check('output arrives while the program is still running (live, not at the end)', early === true, JSON.stringify(h.events.map((e) => e.type)));
    await waitFor(() => h.exited('streams.sh'));
    check('stdout and stderr are separate streams', h.text('streams.sh', 'out') === 'to stdout\nlater\n' && h.text('streams.sh', 'err') === 'to stderr\n', JSON.stringify([h.text('streams.sh', 'out'), h.text('streams.sh', 'err')]));
    const exit = h.exited('streams.sh');
    check('the exit code and the duration are reported', exit.run.exitCode === 3 && exit.run.running === false && exit.run.endedAt - exit.run.startedAt >= 250 && exit.run.pid === null, JSON.stringify(exit.run));
    check('the run and its output can be read again later (a window that opens afterwards)', h.manager.get('streams.sh').output.chunks.map((c) => c.text).join('').includes('later') && h.manager.list().length === 1);
    check('a finished run is cleared', h.manager.clear('streams.sh').ok === true && h.manager.get('streams.sh') === null);

    const missing = h.manager.start({ ...spec('missing', file), file: path.join(WORK, 'no-such-interpreter') });
    await waitFor(() => h.exited('missing'));
    check('an interpreter that is not there is an error of the run (said in words), not a crash', missing.ok === true && /not found/i.test(h.exited('missing')?.run.error || ''), JSON.stringify(h.exited('missing')));
    check('a command that is not an argument array is refused', h.manager.start({ ...spec('bad', file), args: 'sh -c x' }).ok === false);
  }

  // --- stdin -------------------------------------------------------------------------------------------------
  {
    const h = harness();
    const file = await script('input.sh', 'read line\necho "got: $line"\ncat\necho "end of input"\n');
    h.manager.start(spec('input.sh', file));
    check('a line written to the run reaches the program\'s stdin', h.manager.input('input.sh', 'hello there\n').ok === true && (await waitFor(() => h.text('input.sh').includes('got: hello there'))) === true, h.text('input.sh'));
    h.manager.input('input.sh', 'second\n');
    await waitFor(() => h.text('input.sh').includes('second'));
    check('end of input ends a program that reads to the end', h.manager.endInput('input.sh').ok === true && !!(await waitFor(() => h.exited('input.sh'))) && h.text('input.sh').endsWith('second\nend of input\n'), h.text('input.sh'));
    check('input to a program that is over is refused, not thrown', h.manager.input('input.sh', 'x\n').ok === false && h.manager.endInput('input.sh').ok === false);
  }

  // --- Stop: the run's own group, and only it ----------------------------------------------------------------
  {
    const h = harness({ killGraceMs: 400 });
    // an unrelated process of this test (its own child, ended by its handle below)
    const bystander = reapOnExit(spawn('/bin/sleep', ['20'], { stdio: 'ignore' }));
    const file = await script('sleeper.sh', '/bin/sleep 20 &\necho "child $!"\necho "ready"\nwait\n');
    const started = h.manager.start(spec('sleeper.sh', file));
    await waitFor(() => h.text('sleeper.sh').includes('ready'));
    const pid = started.run.pid;
    const childPid = Number(/child (\d+)/.exec(h.text('sleeper.sh'))?.[1]);
    check('the program and the process it started are running', alive(pid) && alive(childPid) && childPid !== pid, `${pid} ${childPid}`);
    check('a second run of the same file is refused while the first runs', h.manager.start(spec('sleeper.sh', file)).code === 'already-running');
    check('a running program cannot be cleared', h.manager.clear('sleeper.sh').ok === false);
    const stopped = h.manager.stop('sleeper.sh');
    await waitFor(() => h.exited('sleeper.sh'));
    await waitFor(() => !alive(pid) && !alive(childPid), 4000);
    check('Stop ends the program (its pid is gone)', stopped.ok === true && !alive(pid), String(pid));
    check('...and the process it started (the whole group)', !alive(childPid), String(childPid));
    check('...and nothing else: a process started beside it is still alive', alive(bystander.pid) && bystander.exitCode === null);
    check('the run says it was ended by a signal', h.exited('sleeper.sh').run.signal === 'SIGTERM' && h.exited('sleeper.sh').run.exitCode === null, JSON.stringify(h.exited('sleeper.sh').run));
    check('stopping what is not running is refused', h.manager.stop('sleeper.sh').ok === false && h.manager.stop('never-started').ok === false);

    const stubborn = await script('stubborn.sh', 'trap "" TERM\necho "ready"\n/bin/sleep 20\n');
    const s2 = h.manager.start(spec('stubborn.sh', stubborn));
    await waitFor(() => h.text('stubborn.sh').includes('ready'));
    h.manager.stop('stubborn.sh');
    await sleep(150);
    const stillThere = alive(s2.run.pid);
    await waitFor(() => h.exited('stubborn.sh'), 5000);
    check('a program that ignores SIGTERM is ended after the grace period', stillThere && !alive(s2.run.pid) && h.exited('stubborn.sh')?.run.signal === 'SIGKILL', JSON.stringify(h.exited('stubborn.sh')?.run));

    const a = h.manager.start(spec('all-1', file));
    const b = h.manager.start(spec('all-2', file));
    await waitFor(() => h.text('all-1').includes('ready') && h.text('all-2').includes('ready'));
    check('the live runs are counted (the question asked when the app quits)', h.manager.liveCount() === 2 && h.manager.livePids().length === 2);
    const count = h.manager.stopAll();
    await waitFor(() => !alive(a.run.pid) && !alive(b.run.pid), 4000);
    check('stopAll ends every live run, and still nothing else', count === 2 && !alive(a.run.pid) && !alive(b.run.pid) && h.manager.liveCount() === 0 && alive(bystander.pid));
    bystander.kill();   // (this test's own child, by its handle)
  }

  // --- what may be signalled at all --------------------------------------------------------------------------
  {
    const refused = [0, 1, -1, -2, 1.5, NaN, null, undefined, '42', process.pid, process.ppid];
    check('signalTarget refuses 0, 1, negative numbers, fractions, non-numbers, this process and its parent', refused.every((pid) => signalTarget(pid) === false) && signalTarget(4242) === true, JSON.stringify(refused.filter((pid) => signalTarget(pid))));
    const signalled = [];
    const fakeChild = (pid) => { const listeners = {}; return { pid, exitCode: null, signalCode: null, stdout: null, stderr: null, stdin: null, on: (name, fn) => { listeners[name] = fn; }, kill: (signal) => { signalled.push(['handle', pid, signal]); }, listeners }; };
    for (const pid of [0, 1, process.pid, process.ppid]) {
      const m = createRunManager({ spawnImpl: () => fakeChild(pid), killImpl: (target, signal) => signalled.push(['kill', target, signal]), platform: 'linux' });
      m.start({ key: 'k', file: 'x', args: [], cwd: WORK, env });
      m.stop('k');
      m.stopAll();
    }
    check('a run whose pid is 0, 1, the app or its parent is never signalled (a stand-in spawn reported those)', signalled.length === 0, JSON.stringify(signalled));
    const m = createRunManager({ spawnImpl: () => fakeChild(4242), killImpl: (target, signal) => signalled.push(['kill', target, signal]), platform: 'linux' });
    m.start({ key: 'k', file: 'x', args: [], cwd: WORK, env });
    m.stop('k');
    check('Stop signals the run\'s own process group and nothing else', JSON.stringify(signalled) === JSON.stringify([['kill', -4242, 'SIGTERM']]), JSON.stringify(signalled));
    const options = [];
    const m2 = createRunManager({ spawnImpl: (file, args, o) => { options.push({ file, args, o }); return fakeChild(4243); }, platform: 'linux' });
    m2.start({ key: 'k', file: '/usr/bin/python3', args: ['a b; c.py'], cwd: WORK, env });
    check('a run is spawned without a shell, in its own process group, with the arguments as an array', options[0].o.shell === false && options[0].o.detached === true && Array.isArray(options[0].args) && options[0].args[0] === 'a b; c.py', JSON.stringify(options[0].o));
  }

  // --- the ring buffer ---------------------------------------------------------------------------------------
  {
    const buffer = new OutputBuffer(2000);
    for (let i = 0; i < 500; i++) buffer.push(i % 2 ? 'out' : 'err', `line ${i} ${'x'.repeat(20)}\n`);
    const snap = buffer.snapshot();
    const kept = snap.chunks.map((c) => c.text).join('');
    check('the buffer keeps the newest output up to its cap and counts what it dropped', kept.length <= 2000 && kept.endsWith(`line 499 ${'x'.repeat(20)}\n`) && snap.dropped > 0 && snap.dropped + kept.length === Array.from({ length: 500 }, (_, i) => `line ${i} ${'x'.repeat(20)}\n`).join('').length, `${kept.length} ${snap.dropped}`);
    buffer.push('out', 'y'.repeat(10000));
    check('one chunk larger than the cap is cut to the cap', buffer.snapshot().chunks.map((c) => c.text).join('').length <= 2000);

    const h = harness({ limitChars: 64 * 1024, maxBatchChars: 32 * 1024, flushMs: 30 });
    const file = await script('flood.sh', 'i=0\nwhile [ $i -lt 40 ]; do head -c 200000 /dev/zero | tr "\\0" "x"; echo; i=$((i+1)); done\necho "the end"\n');
    h.manager.start(spec('flood.sh', file));
    let maxHeld = 0;
    const watch = setInterval(() => { const run = h.manager.get('flood.sh'); if (run) maxHeld = Math.max(maxHeld, run.output.chunks.reduce((n, c) => n + c.text.length, 0)); }, 5);
    await waitFor(() => h.exited('flood.sh'), 20000);
    clearInterval(watch);
    const run = h.manager.get('flood.sh');
    const held = run.output.chunks.reduce((n, c) => n + c.text.length, 0);
    check('a program that prints 8 MB leaves at most the cap in memory, at every moment', held <= 64 * 1024 && maxHeld <= 64 * 1024 && run.output.dropped > 7 * 1024 * 1024, `${held} ${maxHeld} ${run.output.dropped}`);
    check('...the newest output is what is kept', run.output.chunks.map((c) => c.text).join('').endsWith('the end\n'));
    const batches = h.events.filter((e) => e.type === 'output' && e.key === 'flood.sh');
    check('...and no batch sent to the window is larger than its cap (what did not fit is counted)', batches.every((e) => e.chunks.reduce((n, c) => n + c.text.length, 0) <= 32 * 1024) && batches.some((e) => e.dropped > 0), String(Math.max(...batches.map((e) => e.chunks.reduce((n, c) => n + c.text.length, 0)))));
    // what the WINDOW is sent, put together the way the window does it: the newest, the program's last line included
    // (a full batch used to refuse new text, so a flood that ended within one interval lost its end in the window)
    const sent = batches.flatMap((e) => e.chunks.map((c) => c.text)).join('');
    check('...the batches sent to the window end with the program\'s last line, and with what they dropped they add up to everything printed', sent.endsWith('the end\n') && sent.length + batches.reduce((n, e) => n + e.dropped, 0) === 40 * 200001 + 'the end\n'.length, `${sent.length} ${batches.reduce((n, e) => n + e.dropped, 0)} ${JSON.stringify(sent.slice(-12))}`);
    {
      // the same in one interval: everything arrives before the first flush, three times the batch cap
      const one = harness({ limitChars: 64 * 1024, maxBatchChars: 1000, flushMs: 400 });
      const burst = await script('burst.sh', 'head -c 3000 /dev/zero | tr "\\0" "x"; echo; echo "burst end"\n');
      one.manager.start(spec('burst.sh', burst));
      await waitFor(() => one.exited('burst.sh'), 10000);
      const out = one.events.filter((e) => e.type === 'output' && e.key === 'burst.sh');
      const text = out.flatMap((e) => e.chunks.map((c) => c.text)).join('');
      check('a burst larger than one batch inside one interval: the window is sent the newest (the last line), the oldest is counted as dropped', text.endsWith('burst end\n') && out.every((e) => e.chunks.reduce((n, c) => n + c.text.length, 0) <= 1000) && text.length + out.reduce((n, e) => n + e.dropped, 0) === 3001 + 'burst end\n'.length, `${out.length} batch(es), ${text.length} sent, ${out.reduce((n, e) => n + e.dropped, 0)} dropped, ends ${JSON.stringify(text.slice(-12))}`);
    }
  }

  // --- no shell interpolation --------------------------------------------------------------------------------
  {
    const h = harness();
    const name = 'my script; touch INJECTED $(touch INJECTED2) `touch INJECTED3` "q" \'s\' && echo x > INJECTED4.sh';
    const file = await script(name, 'echo "ran: $0"\n');
    h.manager.start(spec(name, file));
    await waitFor(() => h.exited(name));
    const left = fs.readdirSync(WORK).filter((f) => f.startsWith('INJECTED'));
    check('a file name with spaces, ;, $(...), backticks and quotes runs as ONE argument', h.exited(name).run.exitCode === 0 && h.text(name) === `ran: ${file}\n`, h.text(name));
    check('...and nothing in the name was executed', left.length === 0, left.join(','));
  }

  // --- a program that leaves something holding its output ----------------------------------------------------
  {
    const h = harness();
    const file = await script('leaves.sh', '/bin/sleep 3 &\necho "done"\nexit 0\n');
    h.manager.start(spec('leaves.sh', file));
    const exit = await waitFor(() => h.exited('leaves.sh'), 2500);
    check('a program that exits while a process it started still holds its output is over at once', !!exit && exit.run.exitCode === 0 && h.text('leaves.sh').includes('done'), JSON.stringify(exit));
    await sleep(3200);   // (the 3 s sleep it left ends by itself)
  }
} finally {
  await fsp.rm(WORK, { recursive: true, force: true });
}
console.log(failed ? `\n${failed} check(s) FAILED` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
