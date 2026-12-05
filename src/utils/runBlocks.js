/**
 * Running the fenced code blocks of a Markdown document (the desktop app, and a self-hosted server with Files on): which blocks there are, what a
 * block's exact text is, and the question that is asked before a document's code is run.
 *
 * THE BLOCKS come from the Markdown syntax tree (Lezer: FencedCode with its CodeMark / CodeInfo children) - the
 * editor's own tree for a block in the editor, the same grammar over the document's text for a block in the
 * preview (parsed when a button is pressed, never while typing). A block's TEXT is its content lines exactly as
 * written, each ended by a line feed: what is hashed for the trust below, shown in the question and written to
 * the temporary file the interpreter runs (electron/run-blocks.cjs). A block is the n-th fenced block of its
 * document ("block 3"), counted over every fenced block, runnable or not, so the editor and the preview name
 * the same one.
 *
 * WHICH can be run: a block whose info string (```bash) is in the main process's `blockLanguages` - the
 * languages an interpreter on this computer runs (electron/run-blocks.cjs INFO_LANGUAGES, and the extensions of
 * the user's own interpreters). No language, plain text, a transcript (```console), data (```json): no button.
 *
 * TRUST. A document can be synchronised, shared and edited by other people, and running its code runs it with
 * the user's rights. A run happens only when the user asks for it (the button, the shortcut, the menu) - never
 * on opening, previewing or importing - and before it:
 *
 *   - the first run of a document's block asks (RunBlockConfirm, the shared modal): the interpreter, the
 *     folder, the block's first lines; "Run once", "Always for this document", Cancel;
 *   - "Always" is remembered on this device (localStorage, never synchronised), and covers the document's
 *     code blocks AS THEY ARE NOW, by the hash of each one's language and text: a block that was edited, and a
 *     new one, ask again. Every document can change under the user - a Document through synchronisation with
 *     the account's other devices, the cloud, a collaborator or an import; a file through another program or a
 *     pull - so there is no "whatever this document says" answer: what was allowed is what was seen;
 *   - a document shared with the user (someone else's), and a document last edited by someone else (a
 *     collaborator's edit arrived, the cloud brought another device's version) ALWAYS ask - there is no
 *     "Always" - and the question says who;
 *   - for a file of the Files folder the folder's own question (the native one of electron/run-ipc.cjs) comes
 *     first as for any run; for a document the same native question is asked once for its working folder.
 *
 * RESULTS go to the Run panel: one run per block, keyed 'block:<document>#<n>' (blockRunKey), so several
 * blocks can run after one another and each keeps its own output. An inline view under a block would read the
 * same run from the store (useRunPanel().runs[blockRunKey(...)]): nothing here is tied to the panel.
 */
import { useSyncExternalStore } from 'react';
import { Text } from '@codemirror/state';
import { parser, GFM } from '@lezer/markdown';
import { codeBlocksAvailable, getRunPanelState, setBlockRerun, startBlockRun, showBlockRun, subscribeRunPanel } from './runPanel.js';
import { getTerminalsState, subscribeTerminals } from './runTerminals.js';
import { remoteEditOf, resetRemoteEditsForTests } from './runBlockEdits.js';
import { hostPlace, hostRun } from '../transport/hostBridge.js';

const TRUST_KEY = 'run-block-trust';
const MAX_DOCUMENTS = 300;
const MAX_HASHES = 400;
export const CONFIRM_PREVIEW_LINES = 12;
export const CONFIRM_PREVIEW_CHARS = 160;

// --- the blocks -------------------------------------------------------------------------------------------------------
let stringParser = null;
const markdownParser = () => { if (!stringParser) stringParser = parser.configure([GFM]); return stringParser; };

/** 'bash' from 'bash', 'Bash title="x"', '{.bash}' or 'bash,linenos'; '' when there is none (electron/run-blocks.cjs infoLanguage). */
export function infoLanguage(info) {
  const first = String(info || '').trim().split(/[\s,{}]+/).filter(Boolean)[0] || '';
  return first.replace(/^\./, '').toLowerCase().slice(0, 64);
}

/** Can a block with this info string be run here? (`config`: the main process's state, src/utils/runPanel.js.) */
export function isRunnableInfo(info, config) {
  const language = infoLanguage(info);
  return !!language && !!config && Array.isArray(config.blockLanguages) && config.blockLanguages.includes(language);
}

/** The nodes fenced blocks can be inside of: the count of blocks only ever descends into these. */
const CONTAINERS = new Set(['Document', 'Blockquote', 'BulletList', 'OrderedList', 'ListItem']);

/** How many fenced blocks start before `pos` (so the block at `pos` is number count + 1). */
export function countFencedBefore(tree, pos) {
  let count = 0;
  tree.iterate({
    from: 0,
    to: pos,
    enter: (node) => {
      if (node.name === 'FencedCode') { if (node.from < pos) count += 1; return false; }
      return CONTAINERS.has(node.name) ? undefined : false;
    },
  });
  return count;
}

/**
 * A FencedCode node as a block: { from, to, line, info, language, text, closed } - `text` the content lines as
 * written (what a container put before each - a list's indentation, a quote's "> " - is taken off, as the
 * fence's own column says), each ended by a line feed. `closed`: the block has its closing fence.
 * @param {Text} doc   the document (CodeMirror's Text)
 * @param {SyntaxNode} node  a FencedCode node of its tree
 */
export function blockOfNode(doc, node) {
  const open = doc.lineAt(node.from);
  let info = '';
  for (let child = node.firstChild; child; child = child.nextSibling) {
    if (child.name === 'CodeInfo') { info = doc.sliceString(child.from, child.to); break; }
  }
  const last = node.lastChild;
  const closed = !!last && last.name === 'CodeMark' && last.from > open.to;
  const end = closed ? doc.lineAt(last.from).number - 1 : doc.lineAt(Math.max(node.from, node.to)).number;
  const prefix = node.from - open.from;
  const lines = [];
  for (let n = open.number + 1; n <= end; n++) {
    const text = doc.line(n).text;
    let cut = 0;
    while (cut < prefix && cut < text.length && (text[cut] === ' ' || text[cut] === '\t' || text[cut] === '>')) cut += 1;
    lines.push(cut ? text.slice(cut) : text);
  }
  return { from: node.from, to: node.to, line: open.number - 1, info: info.trim(), language: infoLanguage(info), text: lines.length ? `${lines.join('\n')}\n` : '', closed };
}

/** The FencedCode node `pos` is in (its fences included), or null. */
export function fencedNodeAt(tree, pos) {
  for (const side of [1, -1]) {
    for (let node = tree.resolveInner(pos, side); node; node = node.parent) {
      if (node.name === 'FencedCode') return node;
    }
  }
  return null;
}

/** Every fenced block of a Markdown text, in order, numbered from 1 (blockOfNode's shape plus `ordinal`). */
export function listFencedBlocks(text) {
  const source = String(text ?? '').replace(/\r\n?/g, '\n');
  const doc = Text.of(source.split('\n'));
  const tree = markdownParser().parse(source);
  const out = [];
  tree.iterate({
    enter: (node) => {
      if (node.name === 'FencedCode') { out.push({ ...blockOfNode(doc, node.node), ordinal: out.length + 1 }); return false; }
      return CONTAINERS.has(node.name) ? undefined : false;
    },
  });
  return out;
}

let listed = { text: null, blocks: [] };
/** listFencedBlocks, the last answer kept (the preview asks again and again about the same text). */
export function fencedBlocksOf(text) {
  if (listed.text !== text) listed = { text, blocks: listFencedBlocks(text) };
  return listed.blocks;
}

/**
 * The block of the document a block in the PREVIEW stands for. The preview shows `language` (the class the
 * renderer gave: an alias may have been resolved, `sh` shown as bash) and `text` (what the reader sees); `line`
 * is the source line of the top-level block it is in, when the renderer said. The block is the one whose text
 * is exactly the text shown - nearest to that line when several are the same - so what runs is what is read;
 * null when there is none (a preview that is behind the text).
 */
export function matchPreviewBlock(blocks, { text, line = null }) {
  const shown = String(text ?? '').replace(/\r\n?/g, '\n').replace(/\n$/, '');
  const same = blocks.filter((b) => b.closed && b.text.replace(/\n$/, '') === shown);
  if (!same.length) return null;
  if (line === null || same.length === 1) return same[0];
  const after = same.filter((b) => b.line >= line);
  return after.length ? after[0] : same[same.length - 1];
}

/** The run of a block, as the main process keys it. `source`: { kind: 'file', path } | { kind: 'document', id }. */
export const blockRunKey = (source, ordinal) => `block:${source.kind === 'file' ? `fs:${source.path}` : `doc:${source.id}`}#${ordinal}`;
const sourceOfKeyPrefix = (source) => `block:${source.kind === 'file' ? `fs:${source.path}` : `doc:${source.id}`}#`;

/** SHA-256 of a block's language and text, in hex: what "the block as it was trusted" is compared by. */
export async function hashBlock(language, text) {
  const subtle = globalThis.crypto && globalThis.crypto.subtle;
  const data = new TextEncoder().encode(`${language}\n${text}`);
  const digest = await subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

// --- trust (this device) ----------------------------------------------------------------------------------------------
const readJson = (key) => { try { const v = JSON.parse(localStorage.getItem(key) || '{}'); return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; } catch { return {}; } };
const writeJson = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* private mode: asked again next time */ } };

/**
 * Must this run be asked about, and may "Always" be offered?
 * @param {object|null} record  what is remembered for the document ({ hashes })
 * @param {string} hash         hashBlock() of the block
 * @param {object} trust        { foreign: null | { reason: 'shared' | 'edited' | 'unknown', by } } ('unknown': a server
 *                              that has not been given the document yet cannot tell whose it is)
 */
export function trustDecision(record, hash, { foreign = null } = {}) {
  if (foreign) return { ask: true, always: false, why: foreign.reason };
  const known = record && Array.isArray(record.hashes) ? record.hashes : [];
  if (known.includes(hash)) return { ask: false };
  return { ask: true, always: true, why: known.length ? 'changed' : 'first' };
}

export const blockTrustRecord = (docKey) => readJson(TRUST_KEY)[docKey] || null;

/** "Always for this document": its blocks as they are now (their hashes), added to what was remembered. */
export function rememberBlockTrust(docKey, hashes = []) {
  const all = readJson(TRUST_KEY);
  const previous = all[docKey] || {};
  delete all[docKey];   // (the newest last: the oldest documents go first when there are too many)
  all[docKey] = { hashes: [...new Set([...(Array.isArray(previous.hashes) ? previous.hashes : []), ...hashes])].slice(-MAX_HASHES) };
  const keys = Object.keys(all);
  for (const key of keys.slice(0, Math.max(0, keys.length - MAX_DOCUMENTS))) delete all[key];
  writeJson(TRUST_KEY, all);
}
export function forgetBlockTrust(docKey = null) {
  if (docKey === null) { writeJson(TRUST_KEY, {}); return; }
  const all = readJson(TRUST_KEY);
  delete all[docKey];
  writeJson(TRUST_KEY, all);
}
export const trustedDocumentCount = () => Object.keys(readJson(TRUST_KEY)).length;

export { noteLocalEdit, noteRemoteEdit } from './runBlockEdits.js';
export { remoteEditOf };

// --- the question (one at a time; RunBlockConfirm shows it) -----------------------------------------------------------------
let confirmState = null;   // { request, resolved, always, foreign, why, lines, more, answer(choice) }
const confirmListeners = new Set();
const setConfirm = (next) => { confirmState = next; for (const fn of confirmListeners) fn(); };
const subscribeConfirm = (fn) => { confirmListeners.add(fn); return () => confirmListeners.delete(fn); };
export function useBlockConfirm() { return useSyncExternalStore(subscribeConfirm, () => confirmState, () => confirmState); }
/** The question that is open, or null (the dialog reads it through the hook; the tests through this). */
export const getBlockConfirm = () => confirmState;
/** The dialog's answer: 'once' | 'always' | null (Cancel). */
export function answerBlockConfirm(choice) { if (confirmState) confirmState.answer(choice); }

/** The first lines of a block for the question: { lines, more } (long lines cut, the rest counted). */
export function previewLines(text, max = CONFIRM_PREVIEW_LINES, chars = CONFIRM_PREVIEW_CHARS) {
  const all = String(text || '').replace(/\n$/, '').split('\n');
  return { lines: all.slice(0, max).map((l) => (l.length > chars ? `${l.slice(0, chars)}…` : l)), more: Math.max(0, all.length - max) };
}

function ask(details) {
  // (a question already open is answered "Cancel": the newest request is the one the user is looking at)
  if (confirmState) confirmState.answer(null);
  return new Promise((resolve) => {
    const mine = { ...details, answer: (choice) => { if (confirmState === mine) setConfirm(null); resolve(choice); } };
    setConfirm(mine);
  });
}

// --- running ----------------------------------------------------------------------------------------------------------
const lastRequests = new Map();   // run key -> the request it was started with ("Run again" in the panel)
const MAX_REQUESTS = 64;

const bridge = () => (typeof window !== 'undefined' ? hostRun() : null);

/** Is the block's run going on (in the Output tab or in a terminal)? */
export function isBlockRunning(key) {
  const run = getRunPanelState().runs[key];
  if (run && run.running) return true;
  return getTerminalsState().terminals.some((t) => t.kind === 'run' && t.key === key && t.running);
}
/** The numbers of the blocks of `source` that are running now, as a sorted list ('' for none: a stable value for a hook). */
export function runningBlocksOf(source, runs, terminals) {
  if (!source) return '';
  const prefix = sourceOfKeyPrefix(source);
  const out = new Set();
  for (const run of Object.values(runs)) if (run.running && run.key.startsWith(prefix)) out.add(Number(run.key.slice(prefix.length)));
  for (const t of terminals) if (t.kind === 'run' && t.running && typeof t.key === 'string' && t.key.startsWith(prefix)) out.add(Number(t.key.slice(prefix.length)));
  return [...out].filter(Number.isInteger).sort((a, b) => a - b).join(',');
}

const subscribeBothStores = (fn) => { const a = subscribeRunPanel(fn); const b = subscribeTerminals(fn); return () => { a(); b(); }; };
/**
 * What a view of `source` needs of the Run panel's stores, as ONE string that only changes when it does - the
 * languages that can be run here, the numbers of this document's blocks that are running, the Files folder -
 * so an editor is not rendered again for every batch of a program's output ('' when `enabled` is false).
 * Read it with blockViewState().
 */
export function useBlockViewState(source, enabled = true) {
  const snapshot = () => {
    if (!enabled) return '';
    const { config, runs } = getRunPanelState();
    const languages = config && Array.isArray(config.blockLanguages) ? config.blockLanguages.join(' ') : '';
    return `${languages}\n${languages ? runningBlocksOf(source, runs, getTerminalsState().terminals) : ''}\n${(config && config.folder) || ''}`;
  };
  return useSyncExternalStore(subscribeBothStores, snapshot, snapshot);
}
export function blockViewState(value) {
  const [languages = '', running = '', folder = ''] = String(value || '').split('\n');
  return { languages, running, folder };
}

/**
 * Run a code block: ask when the document's trust says so, then start it in the Run panel. Called from the
 * block's button, the editor's shortcut and its menu item only. Returns whether it started.
 *
 * @param {object} request
 *   source   { kind: 'file', path } (relative to the Files folder) | { kind: 'document', id, title }
 *   ordinal  the block's number in the document (from 1)
 *   info     the fence's info string
 *   text     the block's text (blockOfNode)
 *   trust    { docKey, stableId, foreign: null | { reason, by }, hashes: () => Promise<string[]> }
 *            docKey: the document on this device; hashes: the hashes of the document's blocks as they are now
 */
export async function runCodeBlock(request) {
  const api = bridge();
  if (!codeBlocksAvailable() || !api || !request || !request.source || typeof request.text !== 'string') return false;
  const language = infoLanguage(request.info);
  const key = blockRunKey(request.source, request.ordinal);
  if (isBlockRunning(key)) { showBlockRun(key); return false; }
  const trust = request.trust || {};
  // Where the document's "Always" is remembered: on this device (the desktop app), or - on a server - by the
  // server, per account: its bridge has blockTrust(). The server also decides WHOSE the document is, from its own
  // records (the account's synchronised data, the central server's owners): it is told the document's lasting id
  // (stableId) to look it up by, and what this page thinks can only add to its answer.
  const kept = typeof api.blockTrust === 'function';
  const source = kept && request.source.kind === 'document' && trust.stableId ? { ...request.source, stableId: String(trust.stableId) } : request.source;
  const wire = { source, ordinal: request.ordinal, info: language, text: request.text };
  const hash = await hashBlock(language, request.text);
  let record = !kept && trust.docKey ? blockTrustRecord(trust.docKey) : null;
  let foreign = trust.foreign || null;
  if (kept) {
    const answer = await api.blockTrust(wire.source).catch(() => null);
    record = answer && answer.ok ? answer.record : null;
    // (no answer: nothing is known about the document - asked, and "Always" not offered)
    foreign = (answer && answer.ok ? answer.foreign : { reason: 'unknown', by: '' }) || foreign;
  }
  const decision = trustDecision(record, hash, { foreign });
  let consent = null;
  if (decision.ask) {
    const answer = await api.resolveBlock({ source: wire.source, ordinal: wire.ordinal, info: wire.info }).catch(() => null);
    if (!answer || !answer.ok || !answer.block.runnable) {
      return startBlockRun(wire, { failure: (answer && !answer.ok && answer.message) || (kept ? `No interpreter for ${language} code blocks is in this server's runner.` : `No interpreter for ${language} code blocks was found on this computer. Settings > Interpreters can add one.`) });
    }
    const choice = await ask({ where: hostPlace(), request: wire, title: request.source.title || (request.source.path || '').split('/').pop() || 'Document', resolved: answer.block, always: decision.always, foreign, why: decision.why, ...previewLines(request.text) });
    if (!choice) return false;
    consent = { consent: 'once' };
    if (choice === 'always' && decision.always && (trust.docKey || kept)) {
      let hashes = [hash];
      if (typeof trust.hashes === 'function') { try { hashes = [...(await trust.hashes()), hash]; } catch { /* this block alone */ } }
      if (kept) consent = { consent: 'always', hashes }; else rememberBlockTrust(trust.docKey, hashes);
    }
  }
  lastRequests.delete(key);
  lastRequests.set(key, request);
  for (const old of [...lastRequests.keys()].slice(0, Math.max(0, lastRequests.size - MAX_REQUESTS))) lastRequests.delete(old);
  return kept ? startBlockRun(wire, { options: { ...(consent || {}), foreign: !!foreign } }) : startBlockRun(wire);
}

// "Run again" in the panel: the same block, with the same text - through the same question
setBlockRerun((key) => { const request = lastRequests.get(key); return request ? runCodeBlock(request) : Promise.resolve(false); });

/** For tests (jsdom): nothing remembered in memory. */
export function resetRunBlocksForTests() {
  lastRequests.clear();
  resetRemoteEditsForTests();
  listed = { text: null, blocks: [] };
  if (confirmState) confirmState.answer(null);
}
