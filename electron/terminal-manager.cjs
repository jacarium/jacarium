// The terminals of the Run panel: pseudo-terminals in the main process (node-pty), shown by xterm.js in the window.
//
// A terminal is ONE child process on a pty: the user's shell (kind 'shell'), or - when "Run in: Terminal" is
// chosen - a file's interpreter (kind 'run': the same executable and ARGUMENT ARRAY a run in the Output tab
// would spawn, with a real terminal as its input and output; no shell reads a command line, so nothing in a
// file's name is interpreted here either). What it writes goes to the window in batches; what the window sends
// (keys, pasted text, a resize) goes to the pty.
//
//   - The native module is @lydell/node-pty: microsoft/node-pty's prebuilt binaries, one package per platform,
//     no install script and no binding.gyp (tests/terminal-native-module.test.mjs holds that true). It is loaded
//     lazily, on the first terminal: an app without it (a platform without a prebuilt binary) still runs, and
//     the Terminal tab says why it has no terminals.
//   - Memory is bounded: each terminal keeps the last `replayChars` of its output (shown again when a window
//     reattaches after a reload); a batch on its way to the window is capped; and the pty is PAUSED while the
//     window has not acknowledged more than `highWater` characters (a program that prints faster than the
//     screen can draw waits instead of filling memory), resumed once it has.
//   - Closing a terminal ends ITS process: the pty's own child, by the pid node-pty gave for it. On macOS and
//     Linux that child is the leader of its own session and process group (forkpty), so the signal goes to
//     that group (kill(-pid)): the shell or program and what it started in its group - SIGHUP, as when a
//     terminal window closes, then SIGKILL for whatever is still there after `killGraceMs`. Closing the pty
//     itself makes the kernel hang up the session's foreground job as well. Nothing is signalled after the
//     child has exited, and signalTarget() (electron/run-manager.cjs) refuses pid <= 1, the app and its
//     parent. No kill by name, no pid from outside: terminals are addressed by the id this module gave them.
//
// Free of Electron imports: tests/terminal-manager.test.mjs runs real shells in temp directories.

const path = require('path');
const { signalTarget } = require('./run-manager.cjs');

const DEFAULTS = Object.freeze({
  maxTerminals: 16,
  replayChars: 256 * 1024,
  flushMs: 12,
  maxBatchChars: 256 * 1024,
  highWater: 2 * 1024 * 1024,
  lowWater: 256 * 1024,
  killGraceMs: 2000,
  idleNameMs: 400,              // after this long a new shell's foreground process is taken to be the shell itself
  maxWriteChars: 1024 * 1024,   // one write from the window (a paste)
  minCols: 2, maxCols: 1000, minRows: 1, maxRows: 500,
});

/** The native module, or { error } when this platform has none. */
function loadPty() {
  try { return { pty: require('@lydell/node-pty') }; } catch (error) { return { error }; }
}

const clampInt = (value, min, max, fallback) => { const n = Math.round(Number(value)); return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback; };

/**
 * @param {object} options
 *   onEvent(event): { type: 'created'|'data'|'exit'|'closed'|'renamed', id, ... } for the windows
 *   ptyImpl: node-pty's module (tests); killImpl, platform; the limits above
 */
function createTerminalManager(options = {}) {
  const config = { ...DEFAULTS, ...options };
  const platform = options.platform || process.platform;
  const killImpl = options.killImpl || ((pid, signal) => process.kill(pid, signal));
  const onEvent = typeof options.onEvent === 'function' ? options.onEvent : () => {};
  const terminals = new Map();   // id -> terminal
  let sequence = 0;
  let native = options.ptyImpl ? { pty: options.ptyImpl } : null;

  /** { ok } or why there are no terminals here. */
  function availability() {
    if (!native) native = loadPty();
    if (native.pty) return { ok: true };
    return { ok: false, code: 'no-pty', message: 'Terminals are not available on this computer: the terminal component could not be loaded.' };
  }

  const isLive = (t) => !!t && !t.exited;
  const view = (t) => ({ id: t.id, kind: t.kind, key: t.key, title: t.title, cwd: t.cwdLabel, command: t.command, running: isLive(t), exitCode: t.exitCode, signal: t.signal, pid: isLive(t) ? t.pty.pid : null, cols: t.cols, rows: t.rows, createdAt: t.createdAt });

  function remember(t, data) {
    t.replay += data;
    if (t.replay.length > config.replayChars) t.replay = t.replay.slice(t.replay.length - config.replayChars);
  }
  function flush(t) {
    if (t.timer) { clearTimeout(t.timer); t.timer = null; }
    if (!t.pending) return;
    const data = t.pending;
    t.pending = '';
    t.unacked += data.length;
    onEvent({ type: 'data', id: t.id, data });
    if (!t.paused && t.unacked > config.highWater && isLive(t)) { t.paused = true; try { t.pty.pause(); } catch { /* gone */ } }
  }
  function receive(t, data) {
    if (!data) return;
    remember(t, data);
    t.pending += data;
    if (t.pending.length >= config.maxBatchChars) { flush(t); return; }
    if (!t.timer) t.timer = setTimeout(() => flush(t), config.flushMs);
  }

  /** Signal a live terminal's own process (its session's group on macOS and Linux). */
  function signalTerminal(t, signal) {
    if (!isLive(t)) return false;
    const pid = t.pty.pid;
    if (!signalTarget(pid)) return false;
    try {
      if (platform === 'win32') t.pty.kill();          // (conpty ends that console's own processes)
      else killImpl(-pid, signal);
      return true;
    } catch {
      try { t.pty.kill(signal); return true; } catch { return false; }
    }
  }

  /**
   * Open a terminal.
   * @param {object} spec { kind: 'shell'|'run', key?, title, file, args, cwd, env, cols, rows, cwdLabel, command }
   *   key: for a run, the file's path - one live run-terminal per file
   */
  function create(spec) {
    const available = availability();
    if (!available.ok) return available;
    if (typeof spec.file !== 'string' || !Array.isArray(spec.args) || spec.args.some((a) => typeof a !== 'string')) return { ok: false, code: 'invalid-command', message: 'The command is not valid.' };
    const kind = spec.kind === 'run' ? 'run' : 'shell';
    const key = kind === 'run' && spec.key ? String(spec.key) : null;
    if (key) {
      const same = Array.from(terminals.values()).find((t) => t.key === key);
      if (same && isLive(same)) return { ok: false, code: 'already-running', message: 'This file is already running in a terminal. Stop it first.', id: same.id };
      if (same) remove(same.id);   // (the finished run's terminal makes way for the new one)
    }
    if (Array.from(terminals.values()).filter(isLive).length >= config.maxTerminals) return { ok: false, code: 'too-many', message: `There are already ${config.maxTerminals} terminals. Close one first.` };
    const cols = clampInt(spec.cols, config.minCols, config.maxCols, 80);
    const rows = clampInt(spec.rows, config.minRows, config.maxRows, 24);
    let pty;
    try {
      pty = native.pty.spawn(spec.file, spec.args, { name: 'xterm-256color', cols, rows, cwd: spec.cwd, env: spec.env, encoding: 'utf8' });
    } catch (error) {
      return { ok: false, code: 'spawn-failed', message: `The terminal could not be started: ${error.message}` };
    }
    const t = {
      id: `term-${++sequence}`, kind, key, title: String(spec.title || 'Terminal').slice(0, 80), cwdLabel: String(spec.cwdLabel || ''), command: String(spec.command || ''),
      pty, cols, rows, createdAt: Date.now(), exited: false, exitCode: null, signal: null, shellName: path.basename(spec.file),
      replay: '', pending: '', timer: null, unacked: 0, paused: false, killTimer: null,
    };
    terminals.set(t.id, t);
    pty.onData((data) => receive(t, data));
    pty.onExit(({ exitCode, signal }) => {
      flush(t);
      t.exited = true;
      t.exitCode = typeof exitCode === 'number' ? exitCode : null;
      t.signal = signal || null;
      if (t.killTimer) { clearTimeout(t.killTimer); t.killTimer = null; }
      onEvent({ type: 'exit', id: t.id, terminal: view(t) });
      if (t.closing) remove(t.id);
    });
    // what the idle shell is called in its own foreground (macOS runs /bin/sh as "bash"): read once it has
    // started, so that "is something running in it?" can be answered later
    if (kind === 'shell') {
      const settle = setTimeout(() => { if (!t.exited) { try { t.idleName = processName(t); } catch { /* gone */ } } }, config.idleNameMs);
      if (typeof settle.unref === 'function') settle.unref();
    }
    onEvent({ type: 'created', id: t.id, terminal: view(t) });
    return { ok: true, terminal: view(t) };
  }

  function remove(id) {
    const t = terminals.get(id);
    if (!t) return;
    if (t.timer) clearTimeout(t.timer);
    if (t.killTimer) clearTimeout(t.killTimer);
    terminals.delete(id);
    onEvent({ type: 'closed', id });
  }

  /** Close a terminal: its process is ended (SIGHUP, then SIGKILL after the grace period), then it is forgotten. */
  function close(id) {
    const t = terminals.get(String(id));
    if (!t) return { ok: false, code: 'not-found', message: 'That terminal is not there any more.' };
    if (!isLive(t)) { remove(t.id); return { ok: true }; }
    t.closing = true;
    signalTerminal(t, 'SIGHUP');
    if (!t.killTimer) {
      t.killTimer = setTimeout(() => { t.killTimer = null; signalTerminal(t, 'SIGKILL'); }, config.killGraceMs);
      if (typeof t.killTimer.unref === 'function') t.killTimer.unref();
    }
    return { ok: true };
  }

  /** The app quits: every terminal's process is ended now. Returns how many were signalled. */
  function closeAll() {
    let count = 0;
    for (const t of terminals.values()) {
      if (!isLive(t)) continue;
      t.closing = true;
      if (signalTerminal(t, 'SIGKILL')) count++;
    }
    return count;
  }

  function write(id, data) {
    const t = terminals.get(String(id));
    if (!isLive(t)) return { ok: false, code: 'not-running', message: 'The terminal has ended.' };
    try { t.pty.write(String(data ?? '').slice(0, config.maxWriteChars)); } catch { return { ok: false, code: 'write-failed', message: 'The terminal did not take the input.' }; }
    return { ok: true };
  }

  function resize(id, cols, rows) {
    const t = terminals.get(String(id));
    if (!isLive(t)) return { ok: false, code: 'not-running', message: 'The terminal has ended.' };
    const c = clampInt(cols, config.minCols, config.maxCols, t.cols);
    const r = clampInt(rows, config.minRows, config.maxRows, t.rows);
    if (c === t.cols && r === t.rows) return { ok: true, cols: c, rows: r };
    try { t.pty.resize(c, r); } catch { return { ok: false, code: 'resize-failed', message: 'The terminal could not be resized.' }; }
    t.cols = c;
    t.rows = r;
    return { ok: true, cols: c, rows: r };
  }

  /** The window drew `count` characters: the pty may go on when it was held back. */
  function ack(id, count) {
    const t = terminals.get(String(id));
    if (!t) return { ok: true };
    t.unacked = Math.max(0, t.unacked - Math.max(0, Number(count) || 0));
    if (t.paused && t.unacked < config.lowWater && isLive(t)) { t.paused = false; try { t.pty.resume(); } catch { /* gone */ } }
    return { ok: true };
  }

  /** A window (re)attaches: what the terminal showed last, and nothing is owed any more. */
  function attach(id) {
    const t = terminals.get(String(id));
    if (!t) return { ok: false, code: 'not-found', message: 'That terminal is not there any more.' };
    flush(t);
    t.unacked = 0;
    if (t.paused && isLive(t)) { t.paused = false; try { t.pty.resume(); } catch { /* gone */ } }
    return { ok: true, terminal: view(t), replay: t.replay };
  }

  function rename(id, title) {
    const t = terminals.get(String(id));
    if (!t) return { ok: false, code: 'not-found', message: 'That terminal is not there any more.' };
    const next = String(title || '').replace(/[\x00-\x1f]/g, ' ').trim().slice(0, 80);
    if (!next) return { ok: false, code: 'invalid-name', message: 'The name is empty.' };
    t.title = next;
    onEvent({ type: 'renamed', id: t.id, terminal: view(t) });
    return { ok: true, terminal: view(t) };
  }

  /** The name of the process in a terminal's foreground, as node-pty reads it (a login shell shows as "-zsh"). */
  const processName = (t) => path.basename(String(t.pty.process || '')).replace(/^-/, '');
  /** Is something other than the shell itself in the terminal's foreground? (Asked when the app quits.) */
  function isBusy(t) {
    if (!isLive(t)) return false;
    if (t.kind === 'run') return true;
    if (t.idleName === undefined) return false;   // (it has only just started: nothing was typed into it yet)
    try { const name = processName(t); return !!name && name !== t.shellName && name !== t.idleName; } catch { return false; }
  }

  const list = () => Array.from(terminals.values(), view);
  const liveCount = () => Array.from(terminals.values()).filter(isLive).length;
  const busyCount = () => Array.from(terminals.values()).filter(isBusy).length;
  const livePids = () => Array.from(terminals.values()).filter(isLive).map((t) => t.pty.pid);

  return { availability, create, close, closeAll, write, resize, ack, attach, rename, list, liveCount, busyCount, livePids, config };
}

module.exports = { createTerminalManager, loadPty, DEFAULTS };
