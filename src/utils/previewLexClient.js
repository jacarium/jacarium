/**
 * The main thread's end of the preview's lexer worker (src/utils/previewLexWorker.js): asks it for the block
 * index of a long document and passes on its verdicts. Importing this module is what gives the preview's
 * renderer a source of indexes (setBlockIndexSource) - without it, or where it cannot work, every document is
 * lexed on the main thread as before.
 *
 * It cannot work, and says so by answering null:
 *   - no Worker in this engine, or the worker's script cannot be loaded (its `error` event): never tried again;
 *   - the worker throws on a text, or takes longer than a generous limit for the text's size: that request
 *     answers null (the preview lexes the text itself); a worker that timed out is replaced by a new one for
 *     the next request, since it may be stuck.
 *
 * The worker is let go a few seconds after it has nothing left to do (its verdict is out, nobody waits): a
 * lexer's heap for a 48 MB document is hundreds of megabytes the app has no use for between two openings. The
 * next long document starts a new one.
 *
 * One worker at a time for the app, started with the first long document. Requests are answered in order; each carries
 * an id, so an answer is given to the request it is for and to nothing else - a preview that has moved on (a
 * document switch, the preview closed) simply does not use it.
 */
import { setBlockIndexSource } from './interactiveMarkdown.js';

let worker = null;
let dead = false;       // the worker cannot be had here: no further attempt
let seq = 0;
const waiting = new Map();    // id -> { resolve, timer }
const verdicts = new Set();   // (id, ok) => void
const stats = { started: 0, requests: 0, answered: 0, failed: 0, timedOut: 0, verdicts: 0, released: 0, lastBuildMs: null, lastAnswerMs: null };
const asked = new Map();   // id -> when it was asked
const IDLE_MS = 4000;
let idleTimer = null;
// nothing to do any more: the worker goes, with its heap
const restIfIdle = () => {
  if (idleTimer !== null) { clearTimeout(idleTimer); idleTimer = null; }
  if (!worker || waiting.size) return;
  idleTimer = setTimeout(() => {
    idleTimer = null;
    if (!worker || waiting.size) return;
    try { worker.terminate(); } catch { /* gone */ }
    worker = null;
    stats.released += 1;
  }, IDLE_MS);
};

const settle = (id, answer) => {
  const entry = waiting.get(id);
  if (!entry) return;
  waiting.delete(id);
  clearTimeout(entry.timer);
  entry.resolve(answer);
};
const drop = (forGood) => {
  if (forGood) dead = true;
  if (worker) { try { worker.terminate(); } catch { /* gone */ } }
  worker = null;
  for (const id of Array.from(waiting.keys())) { stats.failed += 1; settle(id, null); }
};

function start() {
  if (worker || dead) return worker;
  if (typeof Worker !== 'function') { dead = true; return null; }
  try {
    worker = new Worker(new URL('./previewLexWorker.js', import.meta.url), { type: 'module' });
  } catch {
    dead = true;
    worker = null;
    return null;
  }
  stats.started += 1;
  worker.onmessage = (event) => {
    const message = event.data || {};
    if (typeof message.id !== 'number') return;
    if (message.verdict !== undefined) {
      stats.verdicts += 1;
      for (const fn of verdicts) { try { fn(message.id, message.verdict === true); } catch { /* a listener's own trouble */ } }
      restIfIdle();
      return;
    }
    if (message.index) {
      stats.answered += 1;
      const { index } = message;
      stats.lastBuildMs = index.buildMs ?? null;
      stats.lastAnswerMs = asked.has(message.id) ? Date.now() - asked.get(message.id) : null;
      asked.delete(message.id);
      settle(message.id, { id: message.id, index });
      // (an index the preview does not go by gets no verdict: nothing more comes for it)
      if (index.linked || !index.exact || index.open) restIfIdle();
    } else { stats.failed += 1; settle(message.id, null); restIfIdle(); }
  };
  // the script did not load, or threw outside a request: there is no worker to be had
  worker.onerror = (event) => { if (event && typeof event.preventDefault === 'function') event.preventDefault(); drop(true); };
  worker.onmessageerror = () => drop(true);
  return worker;
}

/** How long the worker may take for a text before the preview stops waiting (ms): far more than it needs. */
export const indexTimeoutMs = (chars) => 20000 + Math.round(chars / 500);

/**
 * The block index of `text`, from the worker. Resolves { id, index } or null (see above). Never rejects.
 * @param {string} text
 */
export function requestBlockIndex(text) {
  const target = start();
  if (!target) return Promise.resolve(null);
  seq += 1;
  const id = seq;
  stats.requests += 1;
  if (idleTimer !== null) { clearTimeout(idleTimer); idleTimer = null; }
  return new Promise((resolve) => {
    const timer = setTimeout(() => { stats.timedOut += 1; if (waiting.has(id)) drop(false); }, indexTimeoutMs(text.length));
    waiting.set(id, { resolve, timer });
    asked.set(id, Date.now());
    try {
      target.postMessage({ id, text });
    } catch {
      stats.failed += 1;
      settle(id, null);
    }
  });
}

/** What the worker has done so far (the Diagnostics of a test). */
export function blockIndexWorkerStats() {
  return { ...stats, running: !!worker, dead, waiting: waiting.size };
}

setBlockIndexSource({ request: requestBlockIndex, onVerdict: (fn) => { verdicts.add(fn); } });
