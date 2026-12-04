/**
 * The in-memory buffers of the FILE tabs (the Files section) that are open but not shown in a pane.
 *
 * A pane shows one file at a time and holds its text. When the pane moves on to another tab, a file with
 * edits that are not on disk is not asked about and not written (unless its Auto save rule writes it): its
 * text stays HERE, as the tab's buffer, and comes back - with its undo history, caret and scroll position -
 * when the tab is chosen again. So switching tabs never prompts and never loses an edit, as in any editor.
 * Documents (the local database) are not concerned: they are saved as they always were.
 *
 *   buffers        id -> { content, saved }: the text of a tab with unsaved edits, and the text the file had on
 *                  disk when the editor last read or wrote it (the edits are `content` against `saved`).
 *                  Only DIRTY tabs have one; a tab without edits is simply read from disk when it is shown.
 *   editor states  id -> { state, scrollTop, lines }: what the editor looked like when the tab was left (a
 *                  CodeMirror EditorState: the text is shared structure, not a copy; its undo history is what
 *                  takes memory). Kept for every open file tab, dirty or not, up to HISTORY_LINE_LIMIT lines:
 *                  above it only the caret and the scroll position are kept (a very large file's history is
 *                  large, and its tier already saves it rarely).
 *
 * Both are held for OPEN tabs only: the page drops a tab's entries when the tab closes, and re-keys them when
 * a file is renamed or moved (an id is the path). They live in this module, not in the page, so they survive
 * a visit to another page of the app; they do not survive a reload - which is why the window asks before it
 * unloads (hasDirtyBuffers).
 *
 * The page (DocumentsPage) decides when a buffer is saved - Save All, an Auto save rule, the answer to a
 * prompt - through saveBuffer(), which writes with the same version check as every save: a file that changed
 * on disk meanwhile is not overwritten, the buffer is kept and marked `conflict`.
 */
import { FsConflictError, writeFsDocument } from '../storage/fsLibrary.js';

/** Above this many lines a tab's undo history is not kept across a tab switch (its text, caret and scroll are). */
export const HISTORY_LINE_LIMIT = 100000;

const buffers = new Map();        // id -> { content, saved, conflict: null | { deleted } }
const editorStates = new Map();   // id -> { state, scrollTop, lines }
const listeners = new Set();
let version = 0;
const emit = () => { version += 1; for (const fn of listeners) { try { fn(); } catch { /* one listener must not stop the others */ } } };

export function subscribeFileBuffers(fn) { listeners.add(fn); return () => listeners.delete(fn); }
/** A number that changes whenever a buffer is added, changed or dropped (for useSyncExternalStore). */
export const fileBuffersVersion = () => version;

/** Keep the unsaved text of a tab that is being left. Text equal to what is on disk is no buffer at all. */
export function stashBuffer(id, content, saved) {
  if (typeof id !== 'string' || typeof content !== 'string') return;
  if (content === saved) { dropBuffer(id); return; }
  const previous = buffers.get(id);
  buffers.set(id, { content, saved: typeof saved === 'string' ? saved : '', conflict: previous ? previous.conflict : null });
  emit();
}
export const getBuffer = (id) => buffers.get(id) || null;
export const hasBuffer = (id) => buffers.has(id);
/** The ids of the tabs that hold unsaved text in the background. */
export const dirtyBufferIds = () => Array.from(buffers.keys());
export const hasDirtyBuffers = () => buffers.size > 0;
/** The buffer is gone: saved, given up, or its tab now shows it in a pane (the pane holds the text then). */
export function dropBuffer(id) { if (buffers.delete(id)) emit(); }
/** The file changed (or went) on disk while its buffer is dirty: neither side is overwritten until the user chooses. */
export function markBufferConflict(id, conflict) {
  const buffer = buffers.get(id);
  if (!buffer) return;
  buffers.set(id, { ...buffer, conflict: conflict || null });
  emit();
}

/**
 * Write a background buffer to its file. true: it is on disk (the buffer is dropped). false: the file changed
 * or went on disk meanwhile - nothing was written, the buffer is kept and marked as a conflict. Throws for any
 * other failure (the buffer is kept). `force`: write whatever is on disk (the user chose Keep mine).
 */
export async function saveBuffer(id, { force = false } = {}) {
  const buffer = buffers.get(id);
  if (!buffer) return true;
  if (buffer.conflict && !force) return false;
  try {
    await writeFsDocument(id, buffer.content, { force });
  } catch (error) {
    if (error instanceof FsConflictError) { markBufferConflict(id, { deleted: !!error.deleted }); return false; }
    throw error;
  }
  // (typed into again while the write was on its way - it cannot be: a background buffer has no editor)
  if (buffers.get(id) === buffer) dropBuffer(id);
  return true;
}

// --- what the editor looked like --------------------------------------------------------------------------------
/** Remember a tab's editor (CodeMirrorEditor calls this when the tab is left). A huge document keeps no history. */
export function rememberEditorState(id, snapshot) {
  if (typeof id !== 'string' || !snapshot || !snapshot.state) return;
  const lines = snapshot.state.doc.lines;
  editorStates.set(id, { state: snapshot.state, scrollTop: snapshot.scrollTop || 0, topLine: snapshot.topLine || 1, lines, history: lines <= HISTORY_LINE_LIMIT });
}
export const editorStateOf = (id) => editorStates.get(id) || null;
export function forgetEditorState(id) { editorStates.delete(id); }

// what else belongs to an open file tab and must go with it (an audio tab's sound: src/utils/audioTabs.js)
const forgetHooks = new Set();
/** fn(id) when a tab's file is forgotten; fn(null, keepIds) when only `keepIds` are kept. */
export function onFilesForgotten(fn) { forgetHooks.add(fn); return () => forgetHooks.delete(fn); }
const runForgetHooks = (id, keep = null) => { for (const fn of forgetHooks) { try { fn(id, keep); } catch { /* one hook must not stop the others */ } } };
/** A tab closed (or its file is gone): nothing of it is kept. */
export function forgetFile(id) { forgetEditorState(id); dropBuffer(id); runForgetHooks(id); }
/** Files were renamed or moved (pairs of { from, to } ids): their buffers and editor states follow. */
export function rekeyFileBuffers(pairs) {
  let changed = false;
  for (const { from, to } of pairs || []) {
    if (from === to) continue;
    if (buffers.has(from)) { buffers.set(to, buffers.get(from)); buffers.delete(from); changed = true; }
    if (editorStates.has(from)) { editorStates.set(to, editorStates.get(from)); editorStates.delete(from); }
  }
  if (changed) emit();
}
/** Keep only the entries of these ids (the open file tabs): what a closed tab left behind goes. */
export function keepOnlyFiles(ids) {
  const keep = ids instanceof Set ? ids : new Set(ids);
  let changed = false;
  for (const id of Array.from(buffers.keys())) if (!keep.has(id)) { buffers.delete(id); changed = true; }
  for (const id of Array.from(editorStates.keys())) if (!keep.has(id)) editorStates.delete(id);
  runForgetHooks(null, keep);
  if (changed) emit();
}

/** What is held, for the tests and the memory measurement: counts and the characters of the buffers' texts. */
export function fileBufferStats() {
  let characters = 0;
  for (const buffer of buffers.values()) characters += buffer.content.length + buffer.saved.length;
  let historyStates = 0;
  for (const entry of editorStates.values()) if (entry.history) historyStates += 1;
  return { buffers: buffers.size, characters, editorStates: editorStates.size, withHistory: historyStates };
}

/** (tests) forget everything. */
export function resetFileBuffersForTests() { buffers.clear(); editorStates.clear(); emit(); }

/** Write every background buffer. true when all of them are on disk. */
export async function saveAllBuffers() {
  let all = true;
  for (const id of dirtyBufferIds()) {
    try { if (!(await saveBuffer(id))) all = false; } catch { all = false; }
  }
  return all;
}

// "Save All" from the window's close / quit prompt (electron/main.cjs): the Documents page, while it is shown,
// saves its panes and the buffers (setSaveAllHandler); on any other page the buffers are saved from here.
let saveAllHandler = null;
export function setSaveAllHandler(fn) { saveAllHandler = typeof fn === 'function' ? fn : null; }
if (typeof window !== 'undefined' && window.electronAPI && typeof window.electronAPI.onSaveAllFiles === 'function') {
  window.electronAPI.onSaveAllFiles(async () => {
    let ok = false;
    try { ok = (saveAllHandler ? await saveAllHandler() : await saveAllBuffers()) === true; } catch { ok = false; }
    window.electronAPI.saveAllFilesDone?.(ok);
  });
}

// The window must not unload over unsaved background buffers, whichever page is showing (the desktop app then
// asks Save All / Don't Save / Cancel: electron/main.cjs 'will-prevent-unload').
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('beforeunload', (e) => { if (buffers.size > 0) { e.preventDefault(); e.returnValue = ''; } });
}
