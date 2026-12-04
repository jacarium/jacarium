/**
 * The settings of the editor's code mode (a text file of the Files section that is not Markdown) - per device,
 * in localStorage like the other editor settings, followed live by the open editors:
 *
 *   completion      "Code completion" (Settings > Editor): suggestions while typing in a code file. On by default.
 *   acceptWith      'tab' | 'enter': the key that takes the highlighted suggestion. The other key keeps its own
 *                   meaning while the list is open (Enter: a new line; Tab: indent).
 *   markdownWords   suggestions from the words of the document in Markdown files and Documents too. Off by
 *                   default: Markdown and Documents are then exactly as they were (no popup; "/" is the only menu).
 *   wordWrap        long lines wrap in a code file (the toolbar's toggle). On by default, as in Markdown.
 *
 * Completion is switched off for a very large file, whatever the setting: above the line count of the Files
 * auto-save tier that stops saving after a delay (src/utils/filesAutoSave.js, the second tier - 100,000 lines
 * unless changed in Settings > Editor > Files: Auto save > Advanced). The same sizes that make saving rarer
 * make the editor do less.
 */
import { useSyncExternalStore } from 'react';
import { getFilesAutoSave } from './filesAutoSave.js';

export const CODE_EDITOR_KEY = 'codeEditor';
export const ACCEPT_KEYS = Object.freeze([
  { id: 'tab', label: 'Tab' },
  { id: 'enter', label: 'Enter' },
]);
export const DEFAULT_CODE_EDITOR = Object.freeze({ completion: true, acceptWith: 'tab', markdownWords: false, wordWrap: true });

export function normalizeCodeEditor(value) {
  const v = value && typeof value === 'object' ? value : {};
  const d = DEFAULT_CODE_EDITOR;
  return {
    completion: typeof v.completion === 'boolean' ? v.completion : d.completion,
    acceptWith: v.acceptWith === 'enter' || v.acceptWith === 'tab' ? v.acceptWith : d.acceptWith,
    markdownWords: typeof v.markdownWords === 'boolean' ? v.markdownWords : d.markdownWords,
    wordWrap: typeof v.wordWrap === 'boolean' ? v.wordWrap : d.wordWrap,
  };
}

const listeners = new Set();
let cached = null;
function read() {
  try { return normalizeCodeEditor(JSON.parse(localStorage.getItem(CODE_EDITOR_KEY) || 'null')); } catch { return normalizeCodeEditor(null); }
}
export function getCodeEditor() { if (!cached) cached = read(); return cached; }
export function setCodeEditor(next) {
  cached = normalizeCodeEditor(typeof next === 'function' ? next(getCodeEditor()) : { ...getCodeEditor(), ...next });
  try { localStorage.setItem(CODE_EDITOR_KEY, JSON.stringify(cached)); } catch { /* no storage: this session only */ }
  for (const fn of listeners) fn();
  return cached;
}
export function subscribeCodeEditor(fn) { listeners.add(fn); return () => listeners.delete(fn); }
/** (tests) forget what was read. */
export function resetCodeEditorForTests() { cached = null; }
/** The settings, live: a component re-renders when they change. */
export function useCodeEditor() { return useSyncExternalStore(subscribeCodeEditor, getCodeEditor, getCodeEditor); }

/** The line count above which completion is off (the second Files auto-save tier). */
export function completionLineLimit(autoSave = getFilesAutoSave()) {
  const tier = autoSave && Array.isArray(autoSave.tiers) ? autoSave.tiers[1] : null;
  return tier && Number.isFinite(tier.lines) ? tier.lines : 100000;
}
/** Is completion on for a file of this many lines, with these settings? */
export function completionActive(settings, lines, autoSave) {
  return !!settings && settings.completion === true && lines <= completionLineLimit(autoSave);
}
