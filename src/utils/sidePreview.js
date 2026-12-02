/**
 * The side preview: a document's rendered preview as a tab of the OTHER pane of the Documents page's split view,
 * live while the document is edited ("Preview in Right Pane" / "Preview in Left Pane" in a tab's context menu).
 *
 * Three parts, all without React:
 *
 *  1. The preview tabs' state (persisted by the page in localStorage under SIDE_PREVIEWS_KEY):
 *       { left: { ids, active, over }, right: { ids, active, over } }
 *     `left` are the previews SHOWN in the left pane - their documents are open as tabs of the right pane - and
 *     `right` the other way round. `ids` are document ids in tab order; `active` is the preview the pane shows
 *     instead of its editor (null: the editor), and `over` the id of the document the pane's editor held when the
 *     preview took the pane: once the pane's editor shows another document (a tab opened, a document picked in
 *     the sidebar) the editor is what the reader asked for, and the preview is a tab behind it again.
 *     A preview lives exactly as long as its document is an open tab of the opposite pane (pruneSidePreviews):
 *     closing that tab, deleting the document or moving the tab into the preview's own pane closes the preview;
 *     a rename or a move to another category changes nothing (the binding is the document's id).
 *
 *  2. The live text: the editor showing a document registers as its source (registerLiveSource) and says when its
 *     text changed (notifyLiveText) or its view scrolled (notifyLiveScroll); a preview subscribes
 *     (subscribeLive) and reads the text when ITS timer fires (readLiveText) - the editor never builds a string,
 *     renders or waits for the preview while typing. With no preview open the notifications find no listener.
 *
 *  3. The pace (sidePreviewSchedule): a short document re-renders while one types, a long one once the typing
 *     pauses, a huge one after the delay the ordinary preview already uses for a collaborator's edits.
 */
import { performanceSettings } from './performanceSettings.js';
import { previewRenderDelay } from './previewChunks.js';

export const SIDE_PREVIEWS_KEY = 'documentSidePreviews';
export const PREVIEW_TAB_PREFIX = 'preview:';
export const PANES = ['left', 'right'];

export const otherPane = (pane) => (pane === 'left' ? 'right' : 'left');
/** The tab id of a document's preview tab (a string: it never collides with a document's id). */
export const previewTabId = (documentId) => `${PREVIEW_TAB_PREFIX}${documentId}`;
export const isPreviewTabId = (tabId) => typeof tabId === 'string' && tabId.startsWith(PREVIEW_TAB_PREFIX);

const sameId = (a, b) => a != null && b != null && String(a) === String(b);
const emptyPane = () => ({ ids: [], active: null, over: null });
export const emptySidePreviews = () => ({ left: emptyPane(), right: emptyPane() });

function normalizePane(raw) {
  if (!raw || !Array.isArray(raw.ids)) return emptyPane();
  const ids = [];
  for (const id of raw.ids) if (id != null && !ids.some((x) => sameId(x, id))) ids.push(id);
  const active = ids.find((id) => sameId(id, raw.active)) ?? null;
  return { ids, active, over: active != null ? (raw.over ?? null) : null };
}

/** The state as stored, made whole (anything else - an old or damaged value - is no previews). */
export function normalizeSidePreviews(raw) {
  if (!raw || typeof raw !== 'object') return emptySidePreviews();
  return { left: normalizePane(raw.left), right: normalizePane(raw.right) };
}

const samePane = (a, b) => a.active === b.active && a.over === b.over && a.ids.length === b.ids.length && a.ids.every((id, i) => id === b.ids[i]);

/**
 * Only the previews whose document is an open tab of the opposite pane (`tabIds`: { left, right }, the document
 * ids open in each pane). Returns the SAME object when nothing changes, so an effect can store the result
 * without looping.
 */
export function pruneSidePreviews(state, tabIds) {
  const next = {};
  let changed = false;
  for (const pane of PANES) {
    const current = state[pane];
    const sources = tabIds[otherPane(pane)] || [];
    const ids = current.ids.filter((id) => sources.some((s) => sameId(s, id)));
    const active = ids.find((id) => sameId(id, current.active)) ?? null;
    const pruned = { ids, active, over: active != null ? current.over : null };
    if (samePane(pruned, current)) next[pane] = current;
    else { next[pane] = pruned; changed = true; }
  }
  return changed ? next : state;
}

/**
 * Open the preview of `documentId` in `pane` - or, when it is already a tab there, only show it (never a second
 * tab). `paneDocumentId`: the document the pane's own editor holds right now (null: none).
 */
export function openSidePreview(state, pane, documentId, paneDocumentId = null) {
  const current = state[pane];
  const known = current.ids.find((id) => sameId(id, documentId));
  const ids = known != null ? current.ids : [...current.ids, documentId];
  return { ...state, [pane]: { ids, active: known ?? documentId, over: paneDocumentId ?? null } };
}

/** Close one preview tab; a pane left showing nothing falls back to its editor (or its next preview, see activeSidePreview). */
export function closeSidePreview(state, pane, documentId) {
  const current = state[pane];
  if (!current.ids.some((id) => sameId(id, documentId))) return state;
  const ids = current.ids.filter((id) => !sameId(id, documentId));
  const wasActive = sameId(current.active, documentId);
  return { ...state, [pane]: { ids, active: wasActive ? null : current.active, over: wasActive ? null : current.over } };
}

/** The pane shows its editor again (a document tab was chosen); the preview tabs stay. */
export function showPaneEditor(state, pane) {
  const current = state[pane];
  if (current.active == null) return state;
  return { ...state, [pane]: { ...current, active: null, over: null } };
}

/**
 * The preview a pane shows instead of its editor, or null (the editor).
 *  - the chosen preview, as long as the pane's editor still holds the document it held then (or is still loading
 *    it: `paneDocumentId` null) - another document in the editor means the reader opened one, and it shows;
 *  - a pane with previews and no document tab at all shows a preview whatever was chosen.
 */
export function activeSidePreview(paneState, { documentTabs = 0, paneDocumentId = null } = {}) {
  const { ids, active, over } = paneState;
  if (ids.length === 0) return null;
  if (documentTabs === 0) return active ?? ids[0];
  if (active == null) return null;
  if (paneDocumentId != null && !sameId(paneDocumentId, over)) return null;
  return active;
}

/* ---- the pace ---- */

export const SIDE_PREVIEW_LIVE_CHARS = 30000;   // up to here the preview follows the typing before anything is measured
export const SIDE_PREVIEW_LIVE_MS = 120;
export const SIDE_PREVIEW_FAST_MS = 80;
export const SIDE_PREVIEW_PAUSE_MS = 300;
export const SIDE_PREVIEW_CHEAP_COST = 12;      // ms of main thread per update: under this, the preview follows closely
export const SIDE_PREVIEW_HEAVY_COST = 40;      // over this, an update between keystrokes would be felt: after the pause
export const SIDE_PREVIEW_COST_FLOOR = 2;       // an update never follows a pause shorter than this many times its cost

/**
 * When a change to a document reaches its side preview:
 *   { wait, trailing } - `trailing` false: at most one update per `wait` ms WHILE typing;
 *   true: `wait` ms after the LAST change, so nothing renders between keystrokes.
 * The pace follows what an update of THIS document costs on THIS machine (`costMs`: the render and the patch of
 * the last update, reportSideRenderCost below) - not its length: the preview is rendered block by block, so a
 * 2,000-line document whose one block changed costs a few milliseconds and follows the typing like a short
 * one, while a document that has to be rendered whole each time (raw HTML left open, a huge one) waits for a
 * pause. Until an update has been measured, the length decides: a short document follows at once, a long one
 * gets its first update within SIDE_PREVIEW_PAUSE_MS of typing (and is measured by it), a very long one
 * (previewRenderDelay) waits for the pause as the ordinary preview does for a collaborator's edits - until it
 * too has been measured.
 */
export function sidePreviewSchedule(chars, costMs = null) {
  // (the numbers: Settings > Performance - src/utils/performanceSettings.js; the constants above are their defaults)
  const p = performanceSettings();
  const pace = paceOf(p, chars, costMs);
  // "Live side preview while typing" off: nothing renders between keystrokes, whatever an update costs
  if (!p.liveSidePreview && !pace.trailing) return { wait: p.pacePauseMs, trailing: true };
  return pace;
}
function paceOf(p, chars, costMs) {
  const n = Number(chars) || 0;
  const huge = previewRenderDelay(n);
  const cost = Number.isFinite(costMs) && costMs >= 0 ? costMs : null;
  // (measured: the cost decides whatever the length - a long document rendered block by block, its text lexed
  // only where it changed, is as cheap to update as a short one)
  if (cost !== null) {
    if (cost <= p.paceCheapCostMs) return { wait: p.paceFastMs, trailing: false };
    if (cost <= p.paceHeavyCostMs) return { wait: Math.max(p.paceLiveMs, Math.round(cost * 5)), trailing: false };
    // heavy: after the pause, and the longer the dearer the update (twelve times its cost, at most two seconds:
    // an update that takes a sixth of a second must never land between two keystrokes)
    // ... and never sooner than twice what it costs, whatever the cap: a document that has to be rendered whole
    // (raw HTML left open) can cost seconds an update - capped at two seconds' wait, a ten-second render ran
    // again after every short pause in the typing, and the editor stood still most of the time.
    return { wait: Math.max(Math.min(p.paceHeavyCapMs, Math.max(p.pacePauseMs, Math.round(cost * p.paceHeavyFactor))), Math.round(cost * SIDE_PREVIEW_COST_FLOOR)), trailing: true };
  }
  // not measured yet, and very long: as the ordinary preview waits for a collaborator's edits
  if (huge) return { wait: Math.max(p.pacePauseMs, huge), trailing: true };
  if (n <= SIDE_PREVIEW_LIVE_CHARS) return { wait: p.paceLiveMs, trailing: false };
  return { wait: p.pacePauseMs, trailing: false };
}

const renderCosts = new Map();   // document -> ms of the last warm update of its side preview

/** A side preview says what its last update cost (render + patch, ms of main thread). */
export function reportSideRenderCost(documentId, ms) {
  if (documentId == null || !Number.isFinite(ms)) return;
  renderCosts.set(String(documentId), ms);
}
/** ... and the pace asks (null: nothing measured yet). */
export function sideRenderCost(documentId) {
  const ms = documentId == null ? undefined : renderCosts.get(String(documentId));
  return ms === undefined ? null : ms;
}
export function forgetSideRenderCost(documentId) {
  if (documentId != null) renderCosts.delete(String(documentId));
}

/* ---- the live text ---- */

const sources = new Map();     // key -> [{ readText, readTopLine }] (the last registered answers)
const listeners = new Map();   // key -> Set<(event) => void>
const keyOf = (documentId) => String(documentId);

function emit(documentId, event) {
  const set = listeners.get(keyOf(documentId));
  if (!set || set.size === 0) return;
  for (const listener of Array.from(set)) {
    try { listener(event); } catch (error) { console.error('[sidePreview] listener failed:', error); }
  }
}

/** Is a side preview of this document listening? (The editor asks before doing any work for one.) */
export function hasLiveListeners(documentId) {
  const set = documentId == null ? null : listeners.get(keyOf(documentId));
  return !!set && set.size > 0;
}

/** Is an editor showing this document right now? */
export function hasLiveSource(documentId) {
  const list = documentId == null ? null : sources.get(keyOf(documentId));
  return !!list && list.length > 0;
}

/**
 * An editor announces itself as the live source of a document: `readText()` answers its text as it is now,
 * `readTopLine()` the source line at the top of its view (or null), `readCaretLine()` the caret's line while it
 * has the focus (or null). Returns the unregister function.
 */
export function registerLiveSource(documentId, source) {
  if (documentId == null || !source || typeof source.readText !== 'function') return () => {};
  const key = keyOf(documentId);
  const list = sources.get(key) || [];
  list.push(source);
  sources.set(key, list);
  emit(documentId, { type: 'source', live: true });
  return () => {
    const now = sources.get(key) || [];
    const index = now.indexOf(source);
    if (index !== -1) now.splice(index, 1);
    if (now.length === 0) sources.delete(key);
    emit(documentId, { type: 'source', live: now.length > 0 });
  };
}

function liveSource(documentId) {
  const list = documentId == null ? null : sources.get(keyOf(documentId));
  return list && list.length ? list[list.length - 1] : null;
}

/** The document's text in the editor showing it, or null when no editor does. */
export function readLiveText(documentId) {
  const source = liveSource(documentId);
  if (!source) return null;
  try { const text = source.readText(); return typeof text === 'string' ? text : null; } catch { return null; }
}

/** The source line at the top of the editor showing the document, or null. */
export function readLiveTopLine(documentId) {
  const source = liveSource(documentId);
  if (!source || typeof source.readTopLine !== 'function') return null;
  try { const line = source.readTopLine(); return Number.isFinite(line) ? line : null; } catch { return null; }
}

/** The line of the caret in the editor showing the document while that editor has the focus, or null. */
export function readLiveCaretLine(documentId) {
  const source = liveSource(documentId);
  if (!source || typeof source.readCaretLine !== 'function') return null;
  try { const line = source.readCaretLine(); return Number.isFinite(line) ? line : null; } catch { return null; }
}

/** The editor's text changed (a keystroke, a collaborator's edit, a load). */
export function notifyLiveText(documentId) {
  if (documentId != null) emit(documentId, { type: 'text' });
}

/**
 * The editor's view scrolled: `line` is now at its top - with its fraction (12.5: half of line 12 is scrolled
 * out), so a follower can move continuously; `atEnd` when it is scrolled to its very end; `lines`: the
 * document's line count.
 */
export function notifyLiveScroll(documentId, line, atEnd = false, lines = null) {
  if (documentId != null) emit(documentId, { type: 'scroll', line, atEnd: !!atEnd, lines });
}

/** Listen to a document's live source ({ type: 'text' | 'scroll' | 'source', ... }). Returns the unsubscribe function. */
export function subscribeLive(documentId, listener) {
  if (documentId == null || typeof listener !== 'function') return () => {};
  const key = keyOf(documentId);
  const set = listeners.get(key) || new Set();
  set.add(listener);
  listeners.set(key, set);
  return () => {
    const now = listeners.get(key);
    if (!now) return;
    now.delete(listener);
    if (now.size === 0) listeners.delete(key);
  };
}
