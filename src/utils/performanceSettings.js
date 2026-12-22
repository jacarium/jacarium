/**
 * Settings > Performance: how the Documents editor and its preview spend this machine's time on long
 * documents - one place the numbers come from.
 *
 * They used to be constants next to the code they tune (the preview's virtual threshold in previewVirtual.js,
 * the side preview's pace in sidePreview.js, and so on). Each still is, as its DEFAULT: with nothing stored,
 * every value here is exactly the constant it replaces (tests/performance-settings.test.mjs holds them to it),
 * so nothing changes for anyone who never opens the category. What is stored is validated on every read: a
 * number out of its range is brought to the nearest bound, anything that is not a number is the default - a
 * value typed wrong, or a store edited by hand, cannot stall the editor.
 *
 * Kept on this device (localStorage, like the reading aids and the editor's own settings): the right numbers
 * depend on the machine, so they are neither synchronised nor exported.
 *
 * Safe to import anywhere, the preview's lexer worker included: without a localStorage the defaults answer.
 */

export const PERFORMANCE_KEY = 'documentsPerformance';
export const PERFORMANCE_CHANGED_EVENT = 'documentsPerformanceChanged';

/**
 * The numbers. `applies`: 'live' - open editors and previews go by the new value at once (their next update,
 * scroll or render); 'reopen' - previews opened from then on.
 */
export const PERFORMANCE_FIELDS = Object.freeze([
  // --- large documents
  // (lines of a document, ROWS of a sheet - src/utils/sheets/large.js: the same number for both; the id and what is stored are as they were)
  { id: 'largeDocumentLines', group: 'large', label: 'Large document mode starts at', unit: 'lines/rows', def: 500000, min: 20000, max: 5000000, step: 10000, applies: 'live',
    hint: 'From this many lines a preview opens behind a "Rendering preview" notice instead of holding the window while it is made. A sheet with this many rows opens behind an "Opening sheet" notice and keeps a shorter undo history.' },
  { id: 'largeDocumentChars', group: 'large', label: '... or at this many characters', unit: 'characters', def: 20000000, min: 1000000, max: 200000000, step: 1000000, applies: 'live',
    hint: 'The same, by size: whichever of the two is reached first.' },
  { id: 'backgroundFromChars', group: 'large', label: 'Background thread from', unit: 'characters', def: 2000000, min: 100000, max: 100000000, step: 100000, applies: 'reopen',
    hint: 'A document at least this long is read by the background thread when its preview opens (about 20 characters to a line); a sheet whose text is this long is read there when it opens. Lower: fewer short freezes; higher: fewer "Rendering preview" notices.' },
  // --- the preview of a long document
  { id: 'virtualFromBlocks', group: 'preview', label: 'Show only what is on screen from', unit: 'blocks', def: 3000, min: 200, max: 100000, step: 100, applies: 'live',
    hint: 'A preview with at least this many blocks (paragraphs, headings, lists - about four lines each) holds only the part near the view. Below it the whole document is in the preview, as the browser\'s own Find expects.' },
  { id: 'pageBlocks', group: 'preview', label: 'Blocks loaded at a time', unit: 'blocks', def: 100, min: 20, max: 500, step: 10, applies: 'reopen',
    hint: 'How much of a long preview is filled in one step while scrolling. Smaller: smoother scrolling on a slow machine; larger: fewer steps.' },
  { id: 'maxFilledPages', group: 'preview', label: 'Steps kept loaded', unit: 'steps', def: 24, min: 6, max: 200, step: 1, applies: 'live',
    hint: 'How many such steps stay in the preview before the farthest are let go. More uses more memory and keeps more of the document ready to scroll back to.' },
  { id: 'bufferViews', group: 'preview', label: 'Loaded beyond the view', unit: 'screens', def: 1.5, min: 0.5, max: 5, step: 0.5, applies: 'live',
    hint: 'How far above and below what is visible the preview is filled ahead of scrolling.' },
  // --- the side preview's pace
  { id: 'paceFastMs', group: 'pace', label: 'Fastest update while typing', unit: 'ms', def: 80, min: 16, max: 1000, step: 1, applies: 'live',
    hint: 'When an update is cheap, the side preview follows the typing at most this often.' },
  { id: 'paceLiveMs', group: 'pace', label: 'Ordinary update while typing', unit: 'ms', def: 120, min: 30, max: 2000, step: 1, applies: 'live',
    hint: 'When an update costs a little more, at most this often (or five times what an update costs, if that is longer).' },
  { id: 'pacePauseMs', group: 'pace', label: 'Pause before a costly update', unit: 'ms', def: 300, min: 100, max: 5000, step: 10, applies: 'live',
    hint: 'When an update would be felt between two keystrokes, the preview waits until typing has paused this long.' },
  { id: 'paceCheapCostMs', group: 'pace', label: 'An update counts as cheap up to', unit: 'ms', def: 12, min: 2, max: 100, step: 1, applies: 'live',
    hint: 'Measured on this machine for each document. Up to this, the fastest pace.' },
  { id: 'paceHeavyCostMs', group: 'pace', label: 'An update counts as costly above', unit: 'ms', def: 40, min: 5, max: 500, step: 1, applies: 'live',
    hint: 'Above this the preview no longer updates between keystrokes: it waits for the pause.' },
  { id: 'paceHeavyFactor', group: 'pace', label: 'Wait for a costly update', unit: 'times its cost', def: 12, min: 2, max: 50, step: 1, applies: 'live',
    hint: 'How long the typing must have paused, as a multiple of what the update costs.' },
  { id: 'paceHeavyCapMs', group: 'pace', label: '... at most', unit: 'ms', def: 2000, min: 300, max: 20000, step: 100, applies: 'live',
    hint: 'The longest the side preview waits for a pause - except for an update that costs more than half of this: that one waits twice its own cost, so it can never run more often than it takes.' },
  { id: 'remoteDelayMaxMs', group: 'pace', label: 'Longest wait for someone else\'s edits', unit: 'ms', def: 2000, min: 0, max: 20000, step: 100, applies: 'live',
    hint: 'A long shared document\'s preview follows a collaborator\'s edits after a wait that grows with its size, up to this. 0: at once.' },
  // --- other
  { id: 'diagramDelayMs', group: 'other', label: 'Redraw a diagram after typing stops for', unit: 'ms', def: 400, min: 100, max: 5000, step: 50, applies: 'live',
    hint: 'A Mermaid diagram being edited keeps its last drawing until the typing has paused this long.' },
  { id: 'sectionLineLargeChars', group: 'other', label: 'Slow the "current section" line from', unit: 'characters', def: 300000, min: 20000, max: 20000000, step: 10000, applies: 'live',
    hint: 'In a document longer than this the section line above the editor follows an edit after a short wait instead of at once.' },
  { id: 'sectionLineDelayMs', group: 'other', label: '... by', unit: 'ms', def: 150, min: 30, max: 2000, step: 10, applies: 'live',
    hint: 'That wait.' },
  { id: 'exportSliceMs', group: 'other', label: 'PDF export: work per step', unit: 'ms', def: 24, min: 8, max: 200, step: 1, applies: 'live',
    hint: 'A long document is prepared for the PDF in steps this long, the window answering in between. Shorter: the window stays smoother; longer: the export finishes a little sooner.' },
]);

export const PERFORMANCE_GROUPS = Object.freeze([
  { id: 'large', title: 'Large documents' },
  { id: 'preview', title: 'Preview of a long document' },
  { id: 'pace', title: 'Side preview pace' },
  { id: 'other', title: 'Other' },
]);

const SWITCHES = Object.freeze({
  backgroundThread: true,   // a long document is lexed in a worker when its preview opens
  liveSidePreview: true,    // the side preview updates while typing (false: only after a pause)
});

export const DEFAULT_PERFORMANCE = Object.freeze({
  ...SWITCHES,
  ...Object.fromEntries(PERFORMANCE_FIELDS.map((f) => [f.id, f.def])),
});

/** "Preview update speed": the side preview's pace, as three choices. Balanced is the defaults. */
const PACE_IDS = ['paceFastMs', 'paceLiveMs', 'pacePauseMs', 'paceCheapCostMs', 'paceHeavyCostMs', 'paceHeavyFactor', 'paceHeavyCapMs'];
export const PREVIEW_SPEEDS = Object.freeze({
  responsive: Object.freeze({ paceFastMs: 50, paceLiveMs: 80, pacePauseMs: 200, paceCheapCostMs: 16, paceHeavyCostMs: 60, paceHeavyFactor: 8, paceHeavyCapMs: 1500 }),
  balanced: Object.freeze(Object.fromEntries(PACE_IDS.map((id) => [id, DEFAULT_PERFORMANCE[id]]))),
  saver: Object.freeze({ paceFastMs: 200, paceLiveMs: 300, pacePauseMs: 600, paceCheapCostMs: 8, paceHeavyCostMs: 25, paceHeavyFactor: 16, paceHeavyCapMs: 4000 }),
});
export const PREVIEW_SPEED_LABELS = Object.freeze({ responsive: 'Responsive', balanced: 'Balanced', saver: 'Battery saver' });

/** The field's value within its range, on its step's grid of decimals; the default for anything that is not a number. */
export function clampField(field, value) {
  const n = typeof value === 'number' ? value : (typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN);
  if (!Number.isFinite(n)) return field.def;
  const bounded = Math.min(field.max, Math.max(field.min, n));
  return Number.isInteger(field.step) ? Math.round(bounded) : Math.round(bounded * 10) / 10;
}

/** A complete, valid set of settings from anything (a parsed store, a patch, garbage). */
export function normalizePerformance(input) {
  const source = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  const out = {};
  for (const [id, def] of Object.entries(SWITCHES)) out[id] = typeof source[id] === 'boolean' ? source[id] : def;
  for (const field of PERFORMANCE_FIELDS) out[field.id] = clampField(field, source[field.id]);
  // (an update cannot be cheap and costly at once: the costly bound is never under the cheap one)
  if (out.paceHeavyCostMs < out.paceCheapCostMs) out.paceHeavyCostMs = out.paceCheapCostMs;
  return out;
}

/** Which "Preview update speed" these settings are: 'responsive' | 'balanced' | 'saver', or 'custom'. */
export function previewSpeedOf(settings) {
  for (const [id, pace] of Object.entries(PREVIEW_SPEEDS)) if (PACE_IDS.every((key) => settings[key] === pace[key])) return id;
  return 'custom';
}

const storage = () => { try { return typeof localStorage !== 'undefined' ? localStorage : null; } catch { return null; } };

/** What is stored, validated (the defaults when nothing is, or it cannot be read). */
export function loadPerformance(store = storage()) {
  if (!store) return { ...DEFAULT_PERFORMANCE };
  try {
    const raw = store.getItem(PERFORMANCE_KEY);
    return normalizePerformance(raw ? JSON.parse(raw) : null);
  } catch {
    return { ...DEFAULT_PERFORMANCE };
  }
}

let current = null;   // the settings in use (read once, then kept until they change)
const listeners = new Set();
const announce = () => {
  for (const fn of listeners) { try { fn(); } catch { /* a listener's own trouble */ } }
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function' && typeof CustomEvent === 'function') window.dispatchEvent(new CustomEvent(PERFORMANCE_CHANGED_EVENT));
};

/** The settings in use. The same object until they change (a snapshot for useSyncExternalStore). */
export function performanceSettings() {
  if (current === null) current = Object.freeze(loadPerformance());
  return current;
}

/** Change some settings: validated, stored on this device, in use at once. Returns the settings now in use. */
export function savePerformance(patch, store = storage()) {
  const next = Object.freeze(normalizePerformance({ ...performanceSettings(), ...(patch && typeof patch === 'object' ? patch : {}) }));
  current = next;
  if (store) { try { store.setItem(PERFORMANCE_KEY, JSON.stringify(next)); } catch { /* a full or closed store: in use for this session all the same */ } }
  announce();
  return next;
}

/** Back to the defaults (nothing stored). */
export function resetPerformance(store = storage()) {
  current = Object.freeze({ ...DEFAULT_PERFORMANCE });
  if (store) { try { store.removeItem(PERFORMANCE_KEY); } catch { /* as above */ } }
  announce();
  return current;
}

/** Choose a "Preview update speed": its pace values replace the current ones. */
export function setPreviewSpeed(id, store = storage()) {
  return PREVIEW_SPEEDS[id] ? savePerformance({ ...PREVIEW_SPEEDS[id] }, store) : performanceSettings();
}

/** Be told when the settings change (here, or in another window of the app). Returns the way to stop. */
export function subscribePerformance(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

// another window changed them (or cleared them): this one goes by what is stored now
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('storage', (event) => {
    if (event && event.key !== null && event.key !== PERFORMANCE_KEY) return;
    current = null;
    announce();
  });
}

/** Forget what was read (a test that writes the store directly). */
export function reloadPerformance() {
  current = null;
  announce();
}
