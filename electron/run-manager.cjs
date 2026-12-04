// The processes of the Run panel: started, read, written to and stopped here, in the main process.
//
// One run is one child process: spawn(file, args, { shell: false }) - an executable and an ARGUMENT ARRAY, never
// a command line, so nothing in a file's name (spaces, `;`, `$(...)`, quotes) is ever interpreted. The child's
// stdout and stderr are decoded as UTF-8 and kept in a ring buffer (OutputBuffer): at most `limitChars`
// characters per run, the oldest dropped first and counted, so a program that prints forever cannot exhaust
// memory - neither here nor in the window, which receives the same chunks in batches (every `flushMs`, and a
// batch itself is capped) and keeps the same cap.
//
// STOPPING. The only processes this module ever signals are the ones it spawned, through what spawn() gave it:
//
//   - On macOS and Linux a run is spawned `detached`: the child is the leader of a NEW process group whose id
//     is the child's own pid. Stop signals that group (kill(-pid)): the program and whatever it started, and
//     nothing else - the app, its other children and the rest of the session are in other groups.
//   - On Windows there are no process groups: `taskkill /PID <pid> /T /F` ends that pid's own tree.
//   - A signal is sent ONLY while the child this module holds has not exited (its handle says so): a pid is
//     never signalled after its process was reaped, so a recycled pid cannot be hit. signalTarget() refuses any
//     pid that is not a whole number above 1, and the app's own pid and its parent's - whatever a caller passes.
//   - Stop is SIGTERM first; a program that is still there after `killGraceMs` gets SIGKILL (same rules).
//   - stopAll() (the app quits) is the same Stop for every live run, SIGKILL at once: the app cannot wait.
//
// There is no kill by name anywhere, and no way to pass a pid in from outside: runs are addressed by their key.
//
// Free of Electron imports: tests/run-manager.test.mjs runs real (synthetic) scripts in temp directories.

const { spawn } = require('child_process');
const { StringDecoder } = require('string_decoder');

const DEFAULTS = Object.freeze({
  limitChars: 1024 * 1024,   // what one run's output keeps in memory (characters)
  flushMs: 60,               // output reaches the window in batches this far apart
  maxBatchChars: 256 * 1024, // ...and one batch is at most this (more than that in one interval: its oldest text is dropped, counted)
  killGraceMs: 2500,         // SIGTERM, then SIGKILL after this
  maxRuns: 64,               // finished runs kept (their output); the oldest finished one goes first
  maxInputChars: 64 * 1024,  // one line written to a program's stdin
});

/** A ring buffer of output chunks ({ stream, text }): at most `limit` characters, the oldest dropped first. */
class OutputBuffer {
  constructor(limit) {
    this.limit = Math.max(1024, Number(limit) || DEFAULTS.limitChars);
    this.chunks = [];
    this.size = 0;
    this.dropped = 0;
  }
  push(stream, text) {
    if (!text) return;
    let value = text;
    if (value.length > this.limit) { this.dropped += value.length - this.limit; value = value.slice(value.length - this.limit); }
    const last = this.chunks[this.chunks.length - 1];
    if (last && last.stream === stream && last.text.length < 8192) last.text += value;
    else this.chunks.push({ stream, text: value });
    this.size += value.length;
    while (this.size > this.limit && this.chunks.length) {
      const first = this.chunks[0];
      const over = this.size - this.limit;
      if (first.text.length <= over) { this.chunks.shift(); this.size -= first.text.length; this.dropped += first.text.length; }
      else { first.text = first.text.slice(over); this.size -= over; this.dropped += over; }
    }
  }
  snapshot() { return { chunks: this.chunks.map((c) => ({ ...c })), dropped: this.dropped }; }
}

/**
 * May this pid be signalled at all? Only a whole number above 1 that is neither this process nor its parent.
 * (A run's pid always passes; the check is here so that no mistake elsewhere can ever turn a Stop into a signal
 * to pid 0 - the caller's own group -, to pid 1, to -1 - everything - or to the app itself.)
 */
function signalTarget(pid, { self = process.pid, parent = process.ppid } = {}) {
  return Number.isInteger(pid) && pid > 1 && pid !== self && pid !== parent;
}

/**
 * @param {object} options
 *   onEvent(event): { type: 'started'|'output'|'exit', key, ... } for the windows
 *   spawnImpl, killImpl, platform: stand-ins for tests; the limits above
 */
function createRunManager(options = {}) {
  const config = { ...DEFAULTS, ...options };
  const platform = options.platform || process.platform;
  const spawnImpl = options.spawnImpl || spawn;
  const killImpl = options.killImpl || ((pid, signal) => process.kill(pid, signal));
  const onEvent = typeof options.onEvent === 'function' ? options.onEvent : () => {};
  const runs = new Map();   // key -> run
  let sequence = 0;

  const isLive = (run) => !!run && !!run.child && run.child.exitCode === null && run.child.signalCode === null && !run.ended;
  const view = (run) => ({
    key: run.key, id: run.id, title: run.title, command: run.command, cwd: run.cwdLabel, interpreter: run.interpreter,
    startedAt: run.startedAt, endedAt: run.endedAt, running: isLive(run), stopping: run.stopping && isLive(run),
    exitCode: run.exitCode, signal: run.signal, error: run.error, pid: isLive(run) ? run.child.pid : null,
  });

  function flush(run) {
    if (run.timer) { clearTimeout(run.timer); run.timer = null; }
    if (!run.pending.length && !run.pendingDropped) return;
    const chunks = run.pending;
    const dropped = run.pendingDropped;
    run.pending = [];
    run.pendingChars = 0;
    run.pendingDropped = 0;
    onEvent({ type: 'output', key: run.key, id: run.id, chunks, dropped });
  }
  function emit(run, stream, text) {
    if (!text) return;
    run.buffer.push(stream, text);
    // The batch on its way to the window is capped too, and like the buffer it keeps the NEWEST: when it is
    // full, its oldest text goes and is counted (the window shows "the first N characters are not kept"). Were
    // the new text refused instead, a program that prints more than one batch within one interval and then
    // ends would never show its last lines in the window, although they are kept here.
    if (text.length > config.maxBatchChars) { run.pendingDropped += text.length - config.maxBatchChars; text = text.slice(text.length - config.maxBatchChars); }
    const last = run.pending[run.pending.length - 1];
    if (last && last.stream === stream) last.text += text; else run.pending.push({ stream, text });
    run.pendingChars += text.length;
    while (run.pendingChars > config.maxBatchChars && run.pending.length) {
      const over = run.pendingChars - config.maxBatchChars;
      const first = run.pending[0];
      if (first.text.length <= over) { run.pending.shift(); run.pendingChars -= first.text.length; run.pendingDropped += first.text.length; }
      else { first.text = first.text.slice(over); run.pendingChars -= over; run.pendingDropped += over; }
    }
    if (!run.timer) run.timer = setTimeout(() => flush(run), config.flushMs);
  }

  /** Signal a live run's own process group (its own tree on Windows). Returns whether a signal was sent. */
  function signalRun(run, signal) {
    if (!isLive(run)) return false;
    const pid = run.child.pid;
    if (!signalTarget(pid)) return false;
    try {
      if (platform === 'win32') {
        // (that pid's tree, by number; an argument array, no shell)
        const killer = spawnImpl('taskkill', ['/PID', String(pid), '/T', '/F'], { shell: false, stdio: 'ignore', windowsHide: true });
        killer.on('error', () => { try { run.child.kill(); } catch { /* gone */ } });
      } else if (run.ownsGroup) {
        killImpl(-pid, signal);
      } else {
        run.child.kill(signal);
      }
      return true;
    } catch {
      // the group is gone or was never made: the child alone, by its handle
      try { run.child.kill(signal); return true; } catch { return false; }
    }
  }

  function forgetOldRuns() {
    if (runs.size <= config.maxRuns) return;
    for (const [key, run] of runs) {
      if (runs.size <= config.maxRuns) break;
      if (!isLive(run)) runs.delete(key);
    }
  }

  /**
   * Start a run. One live run per key: a second start while the first runs is refused.
   * @param {object} spec { key, title, file, args, cwd, env, command (the header line), cwdLabel, interpreter }
   * @returns {{ ok: true, run } | { ok: false, code, message }}
   */
  function start(spec) {
    const key = String(spec.key);
    const existing = runs.get(key);
    if (isLive(existing)) return { ok: false, code: 'already-running', message: 'This file is already running. Stop it first.' };
    if (typeof spec.file !== 'string' || !Array.isArray(spec.args) || spec.args.some((a) => typeof a !== 'string')) return { ok: false, code: 'invalid-command', message: 'The command is not valid.' };
    const run = {
      key, id: `run-${++sequence}`, title: String(spec.title || key), command: String(spec.command || ''), cwdLabel: String(spec.cwdLabel || ''), interpreter: String(spec.interpreter || ''),
      startedAt: Date.now(), endedAt: null, exitCode: null, signal: null, error: null, stopping: false, ended: false,
      buffer: new OutputBuffer(config.limitChars), pending: [], pendingChars: 0, pendingDropped: 0, timer: null, killTimer: null,
      child: null, ownsGroup: platform !== 'win32',
    };
    let child;
    try {
      child = spawnImpl(spec.file, spec.args, {
        cwd: spec.cwd,
        env: spec.env,
        shell: false,
        detached: platform !== 'win32',   // its own process group: Stop signals that group and nothing else
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
      });
    } catch (error) {
      return { ok: false, code: 'spawn-failed', message: `The program could not be started: ${error.message}` };
    }
    run.child = child;
    runs.delete(key);
    runs.set(key, run);
    forgetOldRuns();

    const decoders = { out: new StringDecoder('utf8'), err: new StringDecoder('utf8') };
    const finish = (code, signal) => {
      if (run.ended) return;
      emit(run, 'out', decoders.out.end());
      emit(run, 'err', decoders.err.end());
      run.ended = true;
      run.endedAt = Date.now();
      run.exitCode = typeof code === 'number' ? code : null;
      run.signal = signal || null;
      if (run.killTimer) { clearTimeout(run.killTimer); run.killTimer = null; }
      flush(run);
      onEvent({ type: 'exit', key, id: run.id, run: view(run) });
    };
    if (child.stdout) child.stdout.on('data', (data) => emit(run, 'out', decoders.out.write(data)));
    if (child.stderr) child.stderr.on('data', (data) => emit(run, 'err', decoders.err.write(data)));
    if (child.stdin) child.stdin.on('error', () => { /* the program closed its input: a later write is refused, not thrown */ });
    child.on('error', (error) => {
      run.error = error.code === 'ENOENT' ? 'The interpreter was not found. Rescan in Settings > Interpreters.' : error.code === 'EACCES' ? 'The interpreter is not allowed to run (not executable).' : `The program could not be started: ${error.message}`;
      finish(null, null);
    });
    // 'close': the process ended AND its output was read to the end. A program that exits while something it
    // started still holds its output open (`sleep 100 &`) would never close: a moment after the exit the run is
    // over all the same (what was left behind is not signalled - the process this module held is gone).
    child.on('close', (code, signal) => finish(code, signal));
    child.on('exit', (code, signal) => {
      const late = setTimeout(() => {
        if (run.ended) return;
        try { if (child.stdout) child.stdout.destroy(); if (child.stderr) child.stderr.destroy(); } catch { /* closed */ }
        finish(code, signal);
      }, 400);
      if (typeof late.unref === 'function') late.unref();
    });
    onEvent({ type: 'started', key, id: run.id, run: view(run) });
    return { ok: true, run: view(run) };
  }

  /** Stop a run: SIGTERM to its group, SIGKILL after the grace period if it is still there. */
  function stop(key) {
    const run = runs.get(String(key));
    if (!isLive(run)) return { ok: false, code: 'not-running', message: 'Nothing is running for this file.' };
    run.stopping = true;
    signalRun(run, 'SIGTERM');
    if (!run.killTimer) {
      run.killTimer = setTimeout(() => { run.killTimer = null; signalRun(run, 'SIGKILL'); }, config.killGraceMs);
      if (typeof run.killTimer.unref === 'function') run.killTimer.unref();
    }
    return { ok: true, run: view(run) };
  }

  /** The app quits: every live run is ended now (SIGKILL: nothing can wait). Returns how many were signalled. */
  function stopAll() {
    let count = 0;
    for (const run of runs.values()) {
      if (!isLive(run)) continue;
      run.stopping = true;
      if (signalRun(run, 'SIGKILL')) count++;
    }
    return count;
  }

  /** A line (or any text) to a run's stdin. */
  function input(key, text) {
    const run = runs.get(String(key));
    if (!isLive(run) || !run.child.stdin || run.child.stdin.destroyed || !run.child.stdin.writable) return { ok: false, code: 'not-running', message: 'The program is not reading input.' };
    const value = String(text ?? '').slice(0, config.maxInputChars);
    try { run.child.stdin.write(value); } catch { return { ok: false, code: 'input-failed', message: 'The input could not be written.' }; }
    return { ok: true };
  }
  /** End of input (what Ctrl+D is in a terminal). */
  function endInput(key) {
    const run = runs.get(String(key));
    if (!isLive(run) || !run.child.stdin || run.child.stdin.destroyed) return { ok: false, code: 'not-running', message: 'The program is not reading input.' };
    try { run.child.stdin.end(); } catch { /* closed */ }
    return { ok: true };
  }

  /** Forget a finished run and its output. */
  function clear(key) {
    const run = runs.get(String(key));
    if (!run) return { ok: true };
    if (isLive(run)) return { ok: false, code: 'running', message: 'The program is still running.' };
    if (run.timer) clearTimeout(run.timer);
    runs.delete(String(key));
    return { ok: true };
  }

  const list = () => Array.from(runs.values(), (run) => ({ ...view(run), output: run.buffer.snapshot() }));
  const get = (key) => { const run = runs.get(String(key)); return run ? { ...view(run), output: run.buffer.snapshot() } : null; };
  const liveCount = () => Array.from(runs.values()).filter(isLive).length;
  const livePids = () => Array.from(runs.values()).filter(isLive).map((run) => run.child.pid);

  return { start, stop, stopAll, input, endInput, clear, list, get, liveCount, livePids, config };
}

module.exports = { createRunManager, OutputBuffer, signalTarget, DEFAULTS };
