/**
 * Files: hidden files (the Files section's menu > "Show hidden files") - per device, off by default.
 *
 * A file or a folder is HIDDEN when its name starts with a dot ('.bashrc', '.venv', '.gitignore', '.git') or is
 * one of the few plain names an explorer hides (node_modules, Thumbs.db), and so is everything inside a hidden
 * folder, at any depth. While the setting is off, hidden entries are left out of what the app LISTS: the Files
 * tree, its Move to Folder targets, Select all, and Find in Files (its folders and its results). A hidden file
 * that is open in a tab stays open, and a folder that goes to the trash goes with all that is in it.
 *
 * Two layers. Most dot names are always in the library's listing, and are filtered HERE. A short list - the
 * version-control stores (.git, .hg, .svn), node_modules, .DS_Store, Thumbs.db, .obsidian, and the desktop's
 * .trash - is left out by the library itself unless the listing asks for it: src/storage/fsLibrary.js asks
 * (`includeHidden`) exactly while the setting is on. Whole-tree walks never enter those, on or off: Find in
 * Files does not search them and Move to Folder does not offer them. What is the app's own stays out whatever
 * the setting says: the atomic save's temp files, and on a server the folder's trash (.trash) and the keys
 * (.ssh, .git-credentials).
 *
 * Named here, shown here: a file or a folder that is given a dot name in the tree (a new file named
 * '.env', a rename to '.notes') would vanish under the user's hands. Its path is REVEALED instead: it stays in
 * the lists - in the hidden entries' muted colour - until the app is closed or the setting is switched (turning
 * "Show hidden files" off again hides everything). A revealed folder shows what is in it, except what is hidden
 * by a name of its own.
 */
import { useSyncExternalStore } from 'react';

export const FILES_SHOW_HIDDEN_KEY = 'filesShowHidden';

/**
 * The names without a dot that the library itself leaves out unless asked (electron/fs-library.cjs,
 * backend/runner/fslib.py: EXCLUDED_NAMES): hidden as the dot names are.
 */
export const HIDDEN_PLAIN_NAMES = Object.freeze(['node_modules', 'Thumbs.db']);
/** '.bashrc', '.venv', '.git': a name that starts with a dot (not '.', '..' or ''), or one of HIDDEN_PLAIN_NAMES. */
export const isHiddenName = (name) => typeof name === 'string' && ((name.length > 1 && name.startsWith('.') && name !== '..') || HIDDEN_PLAIN_NAMES.includes(name));
/** Is this path (relative to the folder, '/' between its parts) hidden: by its own name, or by a folder above it. */
export const isHiddenPath = (path) => typeof path === 'string' && path.split('/').some(isHiddenName);

/**
 * Is the entry at `path` listed? Everything is while hidden files are shown. Otherwise: a path with no dot name
 * in it, or one whose every dot-named part was revealed ('.notes' revealed: '.notes/a.md' is listed,
 * '.notes/.cache' is not).
 */
export function isPathListed(path, { show = false, revealed = null } = {}) {
  if (show || typeof path !== 'string') return true;
  const parts = path.split('/');
  for (let i = 0; i < parts.length; i++) {
    if (isHiddenName(parts[i]) && !(revealed && revealed.has(parts.slice(0, i + 1).join('/')))) return false;
  }
  return true;
}

/** A listing ({ documents: [{ path }], folders: [path] }) without what is not listed; the same object when nothing goes. */
export function filterListing(listing, state) {
  if (!listing || state?.show) return listing;
  const documents = (listing.documents || []).filter((d) => isPathListed(d.path, state));
  const folders = (listing.folders || []).filter((f) => isPathListed(f, state));
  if (documents.length === (listing.documents || []).length && folders.length === (listing.folders || []).length) return listing;
  return { ...listing, documents, folders };
}

// --- the stored setting (this device) and what was revealed (this session) --------------------------------------
const listeners = new Set();
let cached = null;   // { show: boolean, revealed: Set<path> } - a new object on every change
function read() {
  let show = false;
  try { show = JSON.parse(localStorage.getItem(FILES_SHOW_HIDDEN_KEY) || 'false') === true; } catch { /* rubbish, or no storage: the default */ }
  return { show, revealed: new Set() };
}
const publish = (next) => { cached = next; for (const fn of listeners) fn(); return cached; };
/** { show, revealed }: pass it to isPathListed / filterListing. */
export function getFilesHidden() { if (!cached) cached = read(); return cached; }
export const getShowHiddenFiles = () => getFilesHidden().show;
/** Show or hide the hidden files (stored on this device). Either way, what was revealed is forgotten. */
export function setShowHiddenFiles(show) {
  const value = show === true;
  try { localStorage.setItem(FILES_SHOW_HIDDEN_KEY, JSON.stringify(value)); } catch { /* no storage: this session only */ }
  return publish({ show: value, revealed: new Set() });
}
/** Keep `path` listed although it is hidden (it was just named so in the tree). True when that changed something. */
export function revealHiddenPath(path) {
  const state = getFilesHidden();
  if (state.show || typeof path !== 'string' || isPathListed(path, state)) return false;
  const revealed = new Set(state.revealed);
  const parts = path.split('/');
  // (the dot-named parts of the path itself: a file named inside a listed folder has one, its own name)
  for (let i = 0; i < parts.length; i++) if (isHiddenName(parts[i])) revealed.add(parts.slice(0, i + 1).join('/'));
  publish({ show: false, revealed });
  return true;
}
export function subscribeFilesHidden(fn) { listeners.add(fn); return () => listeners.delete(fn); }
/** (tests) forget what was read and revealed. */
export function resetFilesHiddenForTests() { cached = null; }
/** The setting and what is revealed, live: a component re-renders when either changes. */
export function useFilesHidden() { return useSyncExternalStore(subscribeFilesHidden, getFilesHidden, getFilesHidden); }
