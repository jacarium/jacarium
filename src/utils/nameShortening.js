/**
 * How a name that does not fit its row is shortened in the Documents sidebar (documents, files, folders,
 * templates): Settings > Editor, "Shorten long names in the middle". On unless switched off: the end of the
 * name and the file extension stay, the middle gives way; off, the name is cut at its end. A plain
 * localStorage key per device with a window event, like the other Editor switches (src/utils/editorSurface.js),
 * so the open lists follow a change made in Settings without a reload.
 *
 * The split itself is here too (splitName): where a long name is divided into the part that gives way and the
 * part that stays. The drawing is src/components/common/NameText.jsx.
 */
export const NAME_MIDDLE_SETTING = 'documentsNameMiddle';
export const NAME_MIDDLE_CHANGED_EVENT = 'documentsNameMiddleChanged';

const storage = () => {
  try { return typeof localStorage !== 'undefined' ? localStorage : null; } catch { return null; }
};

/** Long names are shortened in the middle: on unless switched off. */
export function isNameMiddleEnabled() {
  return storage()?.getItem(NAME_MIDDLE_SETTING) !== 'false';
}

export function setNameMiddleEnabled(on) {
  try { storage()?.setItem(NAME_MIDDLE_SETTING, on ? 'true' : 'false'); } catch { /* storage unavailable: the choice lasts the session */ }
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') window.dispatchEvent(new CustomEvent(NAME_MIDDLE_CHANGED_EVENT));
}

/** For useSyncExternalStore: told when the switch changes (here, or in another window of this device). */
export function subscribeNameMiddle(listener) {
  if (typeof window === 'undefined') return () => {};
  const onStorage = (e) => { if (!e || e.key == null || e.key === NAME_MIDDLE_SETTING) listener(); };
  window.addEventListener(NAME_MIDDLE_CHANGED_EVENT, listener);
  window.addEventListener('storage', onStorage);
  return () => { window.removeEventListener(NAME_MIDDLE_CHANGED_EVENT, listener); window.removeEventListener('storage', onStorage); };
}

/** The characters of the name's end that always stay, before the extension is counted. */
export const TAIL_CHARS = 8;
/** With an extension: this much of the name before it stays too ("...l-v3.pdf"). */
const STEM_CHARS = 4;
/** An extension longer than this (the dot not counted) is not treated as one: the plain end of the name stays. */
const MAX_EXTENSION = 6;
/** A name is only split when at least this much is left in front of the part that stays. */
const MIN_HEAD = 8;

/**
 * A long name in two parts: `head` gives way when the row is too narrow, `tail` - the end of the name with
 * its file extension, 8 to 10 characters or so - stays. `tail` is '' for a name too short to split: it is
 * shown as it is.
 *
 *   quarterly-report-final-v3.pdf      ->  quarterly-report-fina | l-v3.pdf
 *   meeting notes from the long week   ->  meeting notes from the l | ong week
 *   .a-long-dotfile-configuration      ->  .a-long-dotfile-confi | guration      (a leading dot is no extension)
 *   notes.md                           ->  notes.md |
 *
 * Counted in code points, so a character outside the basic plane is never cut in two.
 *
 * @param {string} name
 * @returns {{ head: string, tail: string }}
 */
export function splitName(name) {
  const text = String(name ?? '');
  const chars = Array.from(text);
  const dot = chars.lastIndexOf('.');
  const extension = dot > 0 && dot < chars.length - 1 && chars.length - 1 - dot <= MAX_EXTENSION && !chars.slice(dot + 1).some((c) => /\s/.test(c))
    ? chars.length - dot   // the dot and what follows
    : 0;
  const keep = extension ? Math.max(TAIL_CHARS, extension + STEM_CHARS) : TAIL_CHARS;
  if (chars.length < keep + MIN_HEAD) return { head: text, tail: '' };
  return { head: chars.slice(0, chars.length - keep).join(''), tail: chars.slice(chars.length - keep).join('') };
}
