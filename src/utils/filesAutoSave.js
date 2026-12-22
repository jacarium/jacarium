/**
 * When a FILE of the Files section is saved (Settings > Editor > "Files: Auto save") - per device.
 * Documents (the local database) are not concerned: their autosave is what it always was.
 *
 *   mode   'afterDelay'      the file is written `delay` ms after the last keystroke (the default: 1 s, what Files
 *                            always did, so nothing changes on upgrade)
 *          'onFocusChange'   when the editor loses the focus, or the tab is left
 *          'onWindowChange'  when the app's window loses the focus
 *          'off'             only when asked: Cmd / Ctrl+S, Save All, or the answer to "unsaved changes?"
 *
 * By SIZE (Advanced): a big file is saved less often, because every save writes the whole file. Three tiers,
 * each "above N lines / rows: <mode / delay>" - lines of a text, ROWS of a sheet (a .jsheet file: the rows of its
 * tabs together, src/utils/sheets/model.js sheetRows; its text is one line of JSON). A tier can only make saving LESS frequent than the chosen mode, never
 * more, and a bigger file never saves more often than a smaller one; an explicit Off stays Off for every size.
 * The defaults come from measurement (tests/documents-files-autosave-electron.test.mjs prints the numbers):
 *
 *     up to 20,000 lines     the chosen mode
 *     above 20,000 lines     after 3 s
 *     above 100,000 lines    on focus change
 *     above 500,000 lines    off (Cmd / Ctrl+S)
 *
 * effectiveRule(settings, lines) answers the rule for a file of that many lines (a sheet: rows); the page re-reads it as the file
 * grows or shrinks across a threshold.
 */
import { useSyncExternalStore } from 'react';

export const FILES_AUTO_SAVE_KEY = 'filesAutoSave';
export const AUTO_SAVE_MODES = Object.freeze([
  { id: 'afterDelay', label: 'After delay' },
  { id: 'onFocusChange', label: 'On focus change' },
  { id: 'onWindowChange', label: 'On window change' },
  { id: 'off', label: 'Off (Cmd/Ctrl+S)' },
]);
// from the most frequent to the least
const RANK = { afterDelay: 0, onFocusChange: 1, onWindowChange: 2, off: 3 };
export const DELAY_RANGE = Object.freeze({ min: 200, max: 60000 });
export const LINES_RANGE = Object.freeze({ min: 1000, max: 5000000 });
export const DEFAULT_FILES_AUTO_SAVE = Object.freeze({
  mode: 'afterDelay',
  delay: 1000,
  tiers: Object.freeze([
    Object.freeze({ lines: 20000, mode: 'afterDelay', delay: 3000 }),
    Object.freeze({ lines: 100000, mode: 'onFocusChange', delay: 3000 }),
    Object.freeze({ lines: 500000, mode: 'off', delay: 3000 }),
  ]),
});

const clamp = (value, { min, max }, fallback) => { const n = Math.round(Number(value)); return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback; };
const modeOf = (value, fallback) => (Object.prototype.hasOwnProperty.call(RANK, value) ? value : fallback);

/** Any stored value as valid settings: unknown modes fall back, numbers are clamped, the tiers are three, ascending. */
export function normalizeFilesAutoSave(value) {
  const v = value && typeof value === 'object' ? value : {};
  const d = DEFAULT_FILES_AUTO_SAVE;
  const given = Array.isArray(v.tiers) ? v.tiers : [];
  const tiers = d.tiers.map((def, i) => {
    const t = given[i] && typeof given[i] === 'object' ? given[i] : {};
    return { lines: clamp(t.lines, LINES_RANGE, def.lines), mode: modeOf(t.mode, def.mode), delay: clamp(t.delay, DELAY_RANGE, def.delay) };
  }).sort((a, b) => a.lines - b.lines);
  return { mode: modeOf(v.mode, d.mode), delay: clamp(v.delay, DELAY_RANGE, d.delay), tiers };
}

/** Of two rules, the one that saves LESS often. */
function lessFrequent(a, b) {
  if (RANK[a.mode] !== RANK[b.mode]) return RANK[a.mode] > RANK[b.mode] ? a : b;
  if (a.mode === 'afterDelay') return a.delay >= b.delay ? a : b;
  return a;
}

/**
 * The rule for a file of `lines` lines: { mode, delay, tiered, tier }. `tiered`: the size made it differ from
 * the chosen mode (the status bar then says so); `tier`: the index of the tier that applies (-1: none).
 */
export function effectiveRule(settings, lines = 0) {
  const s = normalizeFilesAutoSave(settings);
  const base = { mode: s.mode, delay: s.delay };
  let rule = base;
  let tier = -1;
  s.tiers.forEach((t, i) => {
    if (lines > t.lines) { const next = lessFrequent(rule, { mode: t.mode, delay: t.delay }); if (next !== rule) { rule = next; tier = i; } }
  });
  const tiered = rule.mode !== base.mode || (rule.mode === 'afterDelay' && rule.delay !== base.delay);
  return { mode: rule.mode, delay: rule.delay, tiered, tier: tiered ? tier : -1 };
}

const seconds = (ms) => `${(ms / 1000).toLocaleString(undefined, { maximumFractionDigits: 1 })} s`;
/** "after 1 s", "on focus change", "on window change", "off". */
export function ruleLabel(rule) {
  if (rule.mode === 'afterDelay') return `after ${seconds(rule.delay)}`;
  if (rule.mode === 'onFocusChange') return 'on focus change';
  if (rule.mode === 'onWindowChange') return 'on window change';
  return 'off';
}

/**
 * The status bar's note for a rule the file's SIZE chose (effectiveRule's `tiered`): what saves the file now, and
 * the key that always does. `saveKey`: the Save shortcut as this platform shows it ("⌘S", "Ctrl+S").
 *
 *   after a delay       "Auto save (3 s)"
 *   on focus change     "Auto save on tab change or ⌘S"   (the tab is left - or the editor, or the window, loses the focus)
 *   on window change    "Auto save on window change or ⌘S"
 *   off                 "Auto save off (large file) – press ⌘S to save"
 */
export function statusNote(rule, saveKey = 'Ctrl+S') {
  if (rule.mode === 'afterDelay') return `Auto save (${seconds(rule.delay)})`;
  if (rule.mode === 'onFocusChange') return `Auto save on tab change or ${saveKey}`;
  if (rule.mode === 'onWindowChange') return `Auto save on window change or ${saveKey}`;
  return `Auto save off (large file) – press ${saveKey} to save`;
}

/** The number of lines of a text (its line breaks + 1), counted without splitting it. */
export function countLines(text) {
  if (typeof text !== 'string' || !text) return text === '' ? 1 : 0;
  let n = 1;
  for (let i = text.indexOf('\n'); i !== -1; i = text.indexOf('\n', i + 1)) n += 1;
  return n;
}

// --- the stored setting (this device) -------------------------------------------------------------------------
const listeners = new Set();
let cached = null;
function read() {
  try { return normalizeFilesAutoSave(JSON.parse(localStorage.getItem(FILES_AUTO_SAVE_KEY) || 'null')); } catch { return normalizeFilesAutoSave(null); }
}
export function getFilesAutoSave() { if (!cached) cached = read(); return cached; }
export function setFilesAutoSave(next) {
  cached = normalizeFilesAutoSave(typeof next === 'function' ? next(getFilesAutoSave()) : next);
  try { localStorage.setItem(FILES_AUTO_SAVE_KEY, JSON.stringify(cached)); } catch { /* no storage: this session only */ }
  for (const fn of listeners) fn();
  return cached;
}
export function resetFilesAutoSaveTiers() { return setFilesAutoSave((s) => ({ ...s, tiers: DEFAULT_FILES_AUTO_SAVE.tiers })); }
export function subscribeFilesAutoSave(fn) { listeners.add(fn); return () => listeners.delete(fn); }
/** (tests) forget what was read. */
export function resetFilesAutoSaveForTests() { cached = null; }
/** The setting, live: a component re-renders when it changes. */
export function useFilesAutoSave() { return useSyncExternalStore(subscribeFilesAutoSave, getFilesAutoSave, getFilesAutoSave); }
