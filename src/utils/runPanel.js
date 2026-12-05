/**
 * The Run panel's state in a window (desktop only): the panel (open, which tab), the runs with their output, and
 * what the main process knows about interpreters (electron/run-ipc.cjs). One store per window, read with
 * useRunPanel() / useRun(); every action goes through the preload's `run` bridge - a file is named relative to
 * the Files folder, an interpreter by its id. Nothing here starts a program by itself: runFile() is called from
 * the Run button, its shortcut and the "Run file" menu items only.
 *
 *   open / tab       kept per device (localStorage); the panel's height is kept by the shared divider.
 *   runs             one per file (its path is the key): the header (command, folder, interpreter), the state
 *                    (running, exit code, signal, error, times) and the OUTPUT as blocks of styled segments
 *                    (src/utils/runAnsi.js reads the escape sequences as they arrive). The output is a ring:
 *                    at most `limit` characters, the oldest blocks dropped first and counted - the same cap the
 *                    main process keeps, so a program that prints forever exhausts neither.
 *   saving first     the Documents page registers how a file with unsaved edits is saved (setRunSaver); Run
 *                    saves the file, whatever the Files auto save mode (Off included: what runs is what the
 *                    editor shows), and does not start when the save fails (a conflict to answer first).
 */
import { useSyncExternalStore } from 'react';
import { createAnsiParser } from './runAnsi.js';
import { getTerminalsState, showRunTerminal, showTerminal } from './runTerminals.js';
import { hostRun } from '../transport/hostBridge.js';

const OPEN_KEY = 'run-panel-open';
const TAB_KEY = 'run-panel-tab';
export const RUN_PANEL_HEIGHT_KEY = 'run-panel-height';
const DEFAULT_LIMIT = 1024 * 1024;
const BLOCK_CHARS = 8192;
export const RUN_TABS = ['output', 'terminal'];

// The preload's `run` bridge, when it is one: an object with the calls the store starts on. Anything else under that
// name (a partial bridge, a stand-in) means "no Run panel here", never a crash of the page the panel sits under.
const BRIDGE_NEEDS = ['onEvent', 'onStateChanged', 'status', 'runs'];
const bridge = () => {
  const api = typeof window !== 'undefined' ? hostRun() : null;
  return api && BRIDGE_NEEDS.every((name) => typeof api[name] === 'function') ? api : null;
};
/** Is there a Run panel here? (The desktop app, and a browser on a server that provides it; the phone layout has none.) */
export const runPanelAvailable = () => !!bridge();
/** Can the code blocks of a Markdown document be run here? (The same desktop app, with the block channels.) */
export const codeBlocksAvailable = () => { const api = bridge(); return !!api && typeof api.startBlock === 'function' && typeof api.resolveBlock === 'function'; };

const readStored = (key, fallback) => { try { const v = localStorage.getItem(key); return v == null ? fallback : v; } catch { return fallback; } };
const writeStored = (key, value) => { try { localStorage.setItem(key, value); } catch { /* private mode */ } };

let state = {
  open: readStored(OPEN_KEY, 'false') === 'true',
  tab: RUN_TABS.includes(readStored(TAB_KEY, 'output')) ? readStored(TAB_KEY, 'output') : 'output',
  activeKey: null,     // the run the Output tab shows
  runs: {},            // key -> run
  order: [],           // keys, the newest last
  config: null,        // the main process's state (languages, interpreters, settings), null until asked
  resolutions: {},     // path -> the interpreter of that file (null while asked)
  announcement: '',    // the last thing said politely (a run started / ended)
};
const listeners = new Set();
const parsers = new Map();   // key -> { out, err } (the escape-sequence state of each stream)
let blockSeq = 0;
let started = false;
let saver = null;

const emit = () => { for (const fn of listeners) fn(); };
const set = (patch) => { state = { ...state, ...patch }; emit(); };
const subscribe = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
const getState = () => state;
export const getRunPanelState = getState;
export const subscribeRunPanel = subscribe;

// --- output: blocks of styled segments, capped --------------------------------------------------------------------
const emptyOutput = () => ({ blocks: [], chars: 0, dropped: 0 });

/** Drop what follows the last line end of the newest block (a carriage return: the line is drawn again). */
function rewindLine(block) {
  const segs = block.segs.slice();
  let removed = 0;
  while (segs.length) {
    const last = segs[segs.length - 1];
    const at = last.text.lastIndexOf('\n');
    if (at === -1) { removed += last.text.length; segs.pop(); continue; }
    removed += last.text.length - (at + 1);
    if (at + 1 === last.text.length) break;
    segs[segs.length - 1] = { ...last, text: last.text.slice(0, at + 1) };
    break;
  }
  return { ...block, segs, chars: block.chars - removed };
}

/** A run's output with these parsed ops of one stream added (a new object; the blocks before the last are kept as they are). */
function appendOps(output, stream, ops, limit) {
  let { blocks, chars, dropped } = output;
  blocks = blocks.slice();
  const streamClass = stream === 'err' ? 'run-stream-err' : stream === 'in' ? 'run-stream-in' : '';
  for (const op of ops) {
    let last = blocks[blocks.length - 1];
    if (op.cr || op.backspace) {
      if (!last) continue;
      const next = op.cr ? rewindLine(last) : (() => {
        const segs = last.segs.slice();
        const seg = segs[segs.length - 1];
        if (!seg || !seg.text || seg.text.endsWith('\n')) return last;
        segs[segs.length - 1] = { ...seg, text: seg.text.slice(0, -1) };
        return { ...last, segs, chars: last.chars - 1 };
      })();
      chars -= last.chars - next.chars;
      blocks[blocks.length - 1] = next;
      continue;
    }
    if (!op.text) continue;
    const cls = [streamClass, op.style].filter(Boolean).join(' ');
    if (!last || last.chars >= BLOCK_CHARS) { last = { id: ++blockSeq, segs: [], chars: 0 }; blocks.push(last); }
    const segs = last.segs.slice();
    const tail = segs[segs.length - 1];
    if (tail && tail.cls === cls) segs[segs.length - 1] = { ...tail, text: tail.text + op.text };
    else segs.push({ cls, text: op.text });
    blocks[blocks.length - 1] = { ...last, segs, chars: last.chars + op.text.length };
    chars += op.text.length;
  }
  // the ring: the oldest blocks go first (the newest block always stays)
  while (chars > limit && blocks.length > 1) { const first = blocks.shift(); chars -= first.chars; dropped += first.chars; }
  if (chars > limit && blocks.length === 1) {
    // one block longer than the cap (a cap smaller than a block): its start is cut
    const only = blocks[0];
    let over = chars - limit;
    const segs = only.segs.slice();
    while (over > 0 && segs.length) {
      if (segs[0].text.length <= over) { over -= segs[0].text.length; dropped += segs[0].text.length; chars -= segs[0].text.length; segs.shift(); }
      else { segs[0] = { ...segs[0], text: segs[0].text.slice(over) }; dropped += over; chars -= over; over = 0; }
    }
    blocks[0] = { ...only, id: ++blockSeq, segs, chars };
  }
  return { blocks, chars, dropped };
}

const limitOf = () => (state.config && state.config.limits && state.config.limits.outputChars) || DEFAULT_LIMIT;
const parserOf = (key, stream) => {
  if (!parsers.has(key)) parsers.set(key, {});
  const mine = parsers.get(key);
  if (!mine[stream]) mine[stream] = createAnsiParser();
  return mine[stream];
};
function withChunks(run, chunks, dropped = 0) {
  let output = run.output;
  for (const chunk of chunks || []) output = appendOps(output, chunk.stream, parserOf(run.key, chunk.stream).write(chunk.text), limitOf());
  if (dropped) output = { ...output, dropped: output.dropped + dropped };
  return { ...run, output };
}

function putRun(run, { activate = false } = {}) {
  const order = state.order.includes(run.key) ? state.order : [...state.order, run.key];
  set({ runs: { ...state.runs, [run.key]: run }, order, ...(activate ? { activeKey: run.key } : {}) });
}

// --- the bridge ------------------------------------------------------------------------------------------------------
function onEvent(event) {
  if (!event || typeof event.key !== 'string') return;
  const existing = state.runs[event.key];
  if (event.type === 'started') {
    parsers.delete(event.key);
    putRun({ ...event.run, output: emptyOutput(), note: null }, { activate: !state.activeKey || state.activeKey === event.key });
    set({ announcement: `Running ${event.run.title}` });
  } else if (event.type === 'output') {
    if (!existing || existing.id !== event.id) return;
    putRun(withChunks(existing, event.chunks, event.dropped));
  } else if (event.type === 'exit') {
    if (!existing || existing.id !== event.id) return;
    const ended = { ...existing, ...event.run, output: existing.output };
    putRun(ended);
    set({ announcement: `${ended.title}: ${endLabel(ended)}` });
  }
}

/** "Exited with code 0 in 1.2 s" / "Stopped after 3 s" / the error. */
export function endLabel(run) {
  if (!run || run.running) return '';
  const took = run.endedAt && run.startedAt ? durationLabel(run.endedAt - run.startedAt) : '';
  const after = took ? ` after ${took}` : '';
  if (run.error) return run.error;
  if (run.signal) return run.stopRequested ? `Stopped${after}` : `Ended by ${run.signal}${after}`;
  if (run.exitCode == null) return `Ended${after}`;
  return `Exited with code ${run.exitCode}${took ? ` in ${took}` : ''}`;
}
export function durationLabel(ms) {
  if (!Number.isFinite(ms) || ms < 0) return '';
  if (ms < 1000) return `${Math.round(ms)} ms`;
  if (ms < 60000) return `${(ms / 1000).toFixed(ms < 10000 ? 2 : 1)} s`;
  const minutes = Math.floor(ms / 60000);
  return `${minutes} min ${Math.round((ms - minutes * 60000) / 1000)} s`;
}

/** Start listening to the main process and read what is there (the settings, the runs of this session). Once. */
export function startRunPanel() {
  const api = bridge();
  if (!api || started) return;
  started = true;
  api.onEvent(onEvent);
  api.onStateChanged((config) => { set({ config, resolutions: {} }); });
  api.status().then((answer) => { if (answer && answer.ok) set({ config: answer.state }); }).catch(() => {});
  api.runs().then((answer) => {
    if (!answer || !answer.ok) return;
    for (const run of answer.runs) {
      if (state.runs[run.key]) continue;   // (an event got here first)
      const { output, ...view } = run;
      putRun(withChunks({ ...view, output: emptyOutput(), note: null }, output.chunks, output.dropped));
    }
    if (!state.activeKey && state.order.length) set({ activeKey: state.order[state.order.length - 1] });
  }).catch(() => {});
}

// --- the panel -------------------------------------------------------------------------------------------------------
export function setRunPanelOpen(open) {
  const next = !!open;
  if (state.open === next) return;
  writeStored(OPEN_KEY, String(next));
  set({ open: next });
}
export const toggleRunPanel = () => setRunPanelOpen(!state.open);
export function setRunPanelTab(tab) {
  if (!RUN_TABS.includes(tab) || state.tab === tab) return;
  writeStored(TAB_KEY, tab);
  set({ tab });
}
export const showRun = (key) => { if (state.runs[key]) set({ activeKey: key }); };

// --- running ---------------------------------------------------------------------------------------------------------
/** The Documents page says how a file's unsaved edits are saved: (path) => Promise<boolean> (false: not saved). */
export function setRunSaver(fn) { saver = typeof fn === 'function' ? fn : null; return () => { if (saver === fn) saver = null; }; }

/** A run that never started, shown in the Output tab with the reason. */
function failedRun(path, message, title = path.split('/').pop()) {
  parsers.delete(path);
  putRun({ key: path, id: `local-${Date.now()}`, title, command: '', cwd: '', interpreter: '', startedAt: Date.now(), endedAt: Date.now(), running: false, stopping: false, exitCode: null, signal: null, error: message, pid: null, output: emptyOutput(), note: null }, { activate: true });
}

/**
 * Run the file at `path` (relative to the Files folder): save it first when it has unsaved edits, show the
 * panel's Output tab, start it. Returns whether it started.
 */
export async function runFile(path) {
  const api = bridge();
  if (!api || typeof path !== 'string' || !path) return false;
  // (a code block's run - "Run again" in the panel: the block again, through its own question)
  if (isBlockRunKey(path)) return blockRerun ? blockRerun(path) : false;
  const existing = state.runs[path];
  setRunPanelOpen(true);
  if (!state.config || state.config.runIn !== 'terminal') setRunPanelTab('output');
  if (existing && existing.running) { setRunPanelTab('output'); set({ activeKey: path }); return false; }
  if (saver) {
    let saved = true;
    try { saved = await saver(path); } catch { saved = false; }
    if (saved === false) { failedRun(path, 'The file could not be saved, so it was not run. Answer the notice in the editor (Keep mine / Reload theirs), then run again.'); return false; }
  }
  const answer = await api.start(path).catch(() => ({ ok: false, code: 'error', message: 'The program could not be started.' }));
  // "Run in: Terminal": the run has a terminal of its own - the Terminal tab shows it
  if (answer.ok && (answer.terminal || answer.existing)) {
    setRunPanelTab('terminal');
    if (answer.terminal) showRunTerminal(answer.terminal); else showTerminal(answer.existing);
    return !!answer.terminal;
  }
  if (answer.ok) { set({ activeKey: path }); return true; }
  if (answer.code === 'not-trusted') return false;          // the user answered Cancel: nothing to say
  if (answer.code === 'already-running') { set({ activeKey: path }); return false; }
  failedRun(path, answer.message || 'The program could not be started.');
  return false;
}

// --- code blocks of Markdown documents (src/utils/runBlocks.js asks the document's question first) ------------------------
export const isBlockRunKey = (key) => typeof key === 'string' && key.startsWith('block:');
let blockRerun = null;
/** How a block's run is started again from the panel: (key) => Promise<boolean>. */
export function setBlockRerun(fn) { blockRerun = typeof fn === 'function' ? fn : null; }

/** Show a block's run that is going on: the panel, and the tab it is in. */
export function showBlockRun(key) {
  setRunPanelOpen(true);
  if (state.runs[key] && state.runs[key].running) { setRunPanelTab('output'); set({ activeKey: key }); return; }
  const terminal = getTerminalsState().terminals.find((t) => t.kind === 'run' && t.key === key && t.running);
  if (terminal) { setRunPanelTab('terminal'); showTerminal(terminal.id); }
}

/**
 * Start a block's run in the panel (the question, if there was one, is answered): `wire` is what the main
 * process takes ({ source, ordinal, info, text }). `failure`: the run is not started - the panel says why.
 * Returns whether it started.
 */
export async function startBlockRun(wire, { failure = null, options = null } = {}) {
  const api = bridge();
  if (!api || typeof api.startBlock !== 'function') return false;
  const source = wire.source;
  const key = `block:${source.kind === 'file' ? `fs:${source.path}` : `doc:${source.id}`}#${wire.ordinal}`;
  const title = `${source.kind === 'file' ? String(source.path).split('/').pop() : source.title || 'Document'} \u203a block ${wire.ordinal} (${wire.info})`;
  setRunPanelOpen(true);
  if (!state.config || state.config.runIn !== 'terminal') setRunPanelTab('output');
  if (failure) { setRunPanelTab('output'); failedRun(key, failure, title); return false; }
  // (`options`: a server's bridge is told the document's answer - it keeps the trust, not this page)
  const answer = await (options ? api.startBlock(wire, options) : api.startBlock(wire)).catch(() => ({ ok: false, code: 'error', message: 'The program could not be started.' }));
  if (answer.ok && (answer.terminal || answer.existing)) {
    setRunPanelTab('terminal');
    if (answer.terminal) showRunTerminal(answer.terminal); else showTerminal(answer.existing);
    return !!answer.terminal;
  }
  if (answer.ok) { set({ activeKey: key }); return true; }
  if (answer.code === 'not-trusted') return false;          // the folder's question was answered Cancel
  if (answer.code === 'already-running') { set({ activeKey: key }); return false; }
  setRunPanelTab('output');
  failedRun(key, answer.message || 'The program could not be started.', title);
  return false;
}

export async function stopRun(key) {
  const api = bridge();
  if (!api) return;
  const run = state.runs[key];
  if (run && run.running) putRun({ ...run, stopping: true, stopRequested: true });
  await api.stop(key).catch(() => {});
}

/** Stop the run when it is running, wait until it is over, start it again. */
export async function rerunFile(key) {
  const run = state.runs[key];
  if (run && run.running) {
    await stopRun(key);
    for (let i = 0; i < 100 && state.runs[key] && state.runs[key].running; i++) await new Promise((r) => setTimeout(r, 50));
    if (state.runs[key] && state.runs[key].running) return false;
  }
  return runFile(key);
}

/** Forget a finished run and its output. */
export async function clearRun(key) {
  const api = bridge();
  const run = state.runs[key];
  if (!run || run.running) return;
  if (api) await api.clear(key).catch(() => {});
  parsers.delete(key);
  const runs = { ...state.runs };
  delete runs[key];
  const order = state.order.filter((k) => k !== key);
  set({ runs, order, activeKey: state.activeKey === key ? (order[order.length - 1] || null) : state.activeKey });
}

/** A line typed into the Output tab's input: written to the program's stdin (and shown, as a terminal would echo it). */
export async function sendRunInput(key, text) {
  const api = bridge();
  const run = state.runs[key];
  if (!api || !run || !run.running) return false;
  const line = `${text}\n`;
  const answer = await api.input(key, line).catch(() => ({ ok: false }));
  if (!answer.ok) return false;
  const current = state.runs[key];
  if (current && current.id === run.id) putRun({ ...current, output: appendOps(current.output, 'in', [{ text: line, style: '' }], limitOf()) });
  return true;
}
export async function endRunInput(key) {
  const api = bridge();
  if (api && state.runs[key] && state.runs[key].running) await api.endInput(key).catch(() => {});
}

// --- interpreters ----------------------------------------------------------------------------------------------------
/** Can a file of this name be run on this computer? (By its extension: the Run button shows for these.) */
export function isRunnablePath(path, config = state.config) {
  if (!config || typeof path !== 'string') return false;
  const dot = path.lastIndexOf('.');
  if (dot <= path.lastIndexOf('/')) return false;
  return config.runnable.includes(path.slice(dot).toLowerCase());
}

/** Ask the main process which interpreter the file gets (cached until the settings change). */
export function resolveInterpreter(path) {
  const api = bridge();
  if (!api || !path || path in state.resolutions) return;
  set({ resolutions: { ...state.resolutions, [path]: null } });
  api.resolve(path).then((answer) => { set({ resolutions: { ...state.resolutions, [path]: answer && answer.ok ? answer.resolution : { path, runnable: false, candidates: [], interpreter: null } } }); }).catch(() => {});
}
/** Remember an interpreter for the file ('file') or for a folder above it ('folder'); id null forgets. */
export async function chooseInterpreter(path, id, scope = 'file', folder = null) {
  const api = bridge();
  if (!api) return null;
  const answer = await api.choose(path, id, scope, folder).catch(() => null);
  if (answer && answer.ok) set({ resolutions: { ...state.resolutions, [path]: answer.resolution } });
  return answer;
}
const call = (name) => async (...args) => {
  const api = bridge();
  if (!api) return { ok: false, message: 'Not available here.' };
  const answer = await api[name](...args).catch(() => ({ ok: false, message: 'That did not work.' }));
  if (answer && answer.ok && answer.state) set({ config: answer.state, resolutions: {} });
  return answer;
};
export const rescanInterpreters = call('rescan');
export const saveRunSettings = call('saveSettings');
export const chooseInterpreterBinary = call('chooseBinary');
/** The folder a Document's code blocks run in, chosen with the system's folder picker (in the main process). */
export const chooseBlockFolder = call('chooseBlockFolder');
export const saveUserInterpreter = call('saveInterpreter');
export const deleteUserInterpreter = call('deleteInterpreter');
export const forgetRunTrust = call('forgetTrust');
/** Settings shows the scan's progress: mark it at once (the main process confirms). */
export function markScanning() { if (state.config) set({ config: { ...state.config, scanning: true } }); }

/** Open Settings on the Interpreters category. */
export function openInterpreterSettings() {
  window.dispatchEvent(new CustomEvent('openAppSettings', { detail: { tab: 'interpreters' } }));
}

// --- hooks -----------------------------------------------------------------------------------------------------------
export function useRunPanel() { return useSyncExternalStore(subscribe, getState, getState); }

/** For tests (jsdom): a fresh store. */
export function resetRunPanelForTests() {
  state = { open: false, tab: 'output', activeKey: null, runs: {}, order: [], config: null, resolutions: {}, announcement: '' };
  parsers.clear();
  started = false;
  saver = null;
  emit();
}
export const __test = { appendOps, emptyOutput, onEvent, getState };
