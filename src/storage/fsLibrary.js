/**
 * The File System library, as the renderer sees it: the files of the
 * folder the user picked (the desktop app; on a self-hosted server with Files on, the user's folder there), reached through the
 * preload's `fsLibrary` bridge (electron/fs-library-ipc.cjs). No path of the
 * disk is built here: a file is named by its path RELATIVE to the folder,
 * and the main process checks every one.
 *
 * The tree lists every file of the folder (as an IDE's explorer does). What opens (src/utils/fileKinds.js):
 * Markdown and every other TEXT file in the editor (a text file that is not Markdown in its code mode), an
 * image in the image viewer (read-only: its bytes come through readFsImage, never as text), and nothing for
 * the binary kinds. Whether a file with a text-like name really is text is the main process's answer when it
 * reads it ('not-text' otherwise).
 * A file is presented to the Documents page as a document:
 *
 *   { id: 'fs:Runbooks/Incident triage.md', library: 'fs',
 *     title: 'Incident triage.md',   // the file name IS the name (rename = file rename)
 *     category: 'Runbooks',          // the folder ('' = the library folder itself)
 *     path: 'Runbooks/Incident triage.md', updatedAt: <mtime ms>, size }
 *
 * and getFsDocument() adds `content` - the raw text of the file, front
 * matter included, exactly as it is on disk.
 *
 * The id is the path, so a rename or a move changes it: every call that
 * moves something answers with `moved: [{ from, to }]` (ids) and the page
 * re-points its tabs.
 *
 * Saving never overwrites silently. Each file the editor has read carries
 * the version (a hash of its bytes) it last saw; a save names it, and when
 * the file on disk is another the save is refused with FsConflictError - the
 * page then asks: Keep mine / Reload theirs.
 */
import { readFrontMatter } from './frontMatter.js';
import { fileKindOfPath, isTextKind, isViewerKind } from '../utils/fileKinds.js';
import { hostFsLibrary, hostKind } from '../transport/hostBridge.js';
import { filesUnavailable } from '../utils/filesAvailability.js';
import { getFilesHidden, isPathListed } from '../utils/filesHidden.js';

export const FS_PREFIX = 'fs:';
export const isFsId = (id) => typeof id === 'string' && id.startsWith(FS_PREFIX);
export const fsIdOf = (path) => `${FS_PREFIX}${path}`;
export const fsPathOf = (id) => (isFsId(id) ? id.slice(FS_PREFIX.length) : null);
export const folderOf = (path) => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '');
export const nameOf = (path) => path.slice(path.lastIndexOf('/') + 1);
/** 'Runbooks/' - a folder as the tabs and the status bar show it ('' = the library folder: its own name). */
export const folderLabel = (folder, rootName = '') => (folder ? `${folder}/` : `${rootName || '.'}/`);

// The bridge: the desktop app's preload - or, in a browser on a self-hosted server whose administrator enabled it,
// the server's bridge with the same methods (src/transport/hostBridge.js). (window.__JACARIUM_TEST_FS_LIBRARY is the tests' seam, like
// __JACARIUM_BACKEND_URL: a browser test hands in an in-memory stand-in with the bridge's methods, so the Files
// UI can be measured in Chromium and WebKit. Nothing in the app sets it, and it reaches no disk.)
// Only an object with the bridge's methods counts: a preload of an older build (or a partial stand-in) without
// them means "no File System library here", never a half-working one.
const isBridge = (b) => !!b && typeof b === 'object' && ['state', 'list', 'read', 'write', 'onChanged', 'onStateChanged'].every((m) => typeof b[m] === 'function');
const bridge = () => {
  if (typeof window === 'undefined') return undefined;
  const real = hostFsLibrary();
  if (isBridge(real)) return real;
  const standIn = window.__JACARIUM_TEST_FS_LIBRARY;
  return isBridge(standIn) ? standIn : undefined;
};
/** Is there a File System library here? (The desktop app; a browser on a server that provides Files.) */
export const isFsLibraryAvailable = () => !!bridge();

export class FsLibraryError extends Error {
  constructor(code, message) { super(message || 'The folder could not be read or written.'); this.name = 'FsLibraryError'; this.code = code || 'error'; }
}
export class FsConflictError extends FsLibraryError {
  constructor(id, { deleted = false } = {}) {
    super('conflict', deleted ? 'The file was deleted outside Jacarium.' : 'The file was changed outside Jacarium.');
    this.name = 'FsConflictError'; this.id = id; this.deleted = deleted;
  }
}

// What this app itself just changed (path -> when): the watcher reports those paths too, and a change of the
// app's own must not be shown as one "made outside Jacarium". (An OPEN file is judged by its content instead -
// the version the editor knows - so this only matters for the tree's markers.)
const OWN_CHANGE_MS = 4000;
const ownChanges = new Map();
const OWN_METHODS = { write: [0], createFile: null, createFolder: null, rename: [0], move: [0], duplicate: null, trash: [0] };
function noteOwnChange(path) {
  if (typeof path !== 'string') return;
  const now = Date.now();
  ownChanges.set(path, now);
  if (ownChanges.size > 500) { for (const [key, at] of ownChanges) { if (now - at > OWN_CHANGE_MS) ownChanges.delete(key); } }
}
/** Did this app itself change the path (or a folder above it) a moment ago? */
export function wasOwnChange(path) {
  const now = Date.now();
  for (const [key, at] of ownChanges) {
    if (now - at > OWN_CHANGE_MS) continue;
    if (key === path || path.startsWith(`${key}/`)) return true;
  }
  return false;
}

/** Call the bridge; a refusal ({ ok: false }) becomes a thrown FsLibraryError. */
async function call(method, ...args) {
  const api = bridge();
  if (!api) throw new FsLibraryError('unavailable', filesUnavailable().text || 'Files is not available here.');
  if (method in OWN_METHODS) { for (const i of OWN_METHODS[method] || []) noteOwnChange(args[i]); }
  const answer = await api[method](...args);
  if (!answer || answer.ok !== true) throw new FsLibraryError(answer?.code, answer?.message);
  // where the entry is now (a new file, the new name of a renamed or moved one)
  if (method in OWN_METHODS) {
    noteOwnChange(answer.file?.path); noteOwnChange(answer.moved?.path); noteOwnChange(answer.copy?.path); noteOwnChange(answer.path);
    for (const fn of ownChangeListeners) { try { fn(); } catch { /* one listener must not stop the others */ } }
  }
  return answer;
}
// Told after every change this app itself made to the folder (a new file, a rename, a move, a trash ...): what
// follows the files without the watcher - the [[file:...]] links' "found / not found" (src/utils/fileLinkStore.js).
const ownChangeListeners = new Set();
export function onFsOwnChange(fn) { ownChangeListeners.add(fn); return () => { ownChangeListeners.delete(fn); }; }

// --- the library's state (folder, shown or not, watched or not) -------------
const EMPTY_STATE = Object.freeze({ root: null, name: null, visible: false, watch: true, missing: false });
let state = EMPTY_STATE;
let stateLoaded = false;
const stateListeners = new Set();
const changeListeners = new Set();
let wired = false;

function setState(next) {
  state = Object.freeze({ ...EMPTY_STATE, ...(next || {}) });
  stateLoaded = true;
  for (const fn of stateListeners) fn();
}
function wire() {
  if (wired || !bridge()) return;
  wired = true;
  bridge().onStateChanged((next) => setState(next));
  bridge().onChanged((change) => { for (const fn of changeListeners) { try { fn(change); } catch { /* one listener must not stop the others */ } } });
  refreshFsState();
}
export function getFsState() { return state; }
export function isFsStateLoaded() { return stateLoaded || !bridge(); }
export function subscribeFsState(fn) { wire(); stateListeners.add(fn); return () => { stateListeners.delete(fn); }; }
export async function refreshFsState() {
  if (!bridge()) return state;
  try { setState((await call('state')).state); } catch { setState(EMPTY_STATE); }
  return state;
}
/** Are the files on a server (the user's folder there) and not on this computer? */
export const isFsLibraryRemote = () => state.remote === true || (hostKind() === 'server' && !window.__JACARIUM_TEST_FS_LIBRARY);
/** Is the FILES section showing a usable folder? */
export const isFsLibraryOpen = () => state.visible && !!state.root && !state.missing;
/** Is this relative path a Markdown file of the library (by its extension)? */
export const isMarkdownPath = (path) => /\.(md|markdown)$/i.test(path || '');

// --- changes made by other apps ---------------------------------------------
/** fn({ paths }) when another app changed files of the folder (debounced in the main process). */
export function onFsChanged(fn) { wire(); changeListeners.add(fn); return () => { changeListeners.delete(fn); }; }

// --- documents ---------------------------------------------------------------
/** What the editor last read or wrote of each open file: id -> version. */
const knownVersions = new Map();
/** The save of a file that is on its way: id -> promise (see writeFsDocument). */
const savesInFlight = new Map();
export const knownVersionOf = (id) => knownVersions.get(id) || null;

// --- choosing, showing and hiding the folder --------------------------------
/** The native folder picker (in the main process). null when cancelled; else { folder, preview, empty, newFolder }. */
export async function chooseFsFolder() {
  const answer = await call('chooseFolder');
  return answer.cancelled ? null : answer;
}
/** Show FILES over the folder just chosen (mode 'existing' | 'new'), or the one remembered. */
export async function openFsLibrary({ mode = 'existing', watch = true } = {}) {
  const answer = await call('open', { mode, watch });
  knownVersions.clear();
  setState(answer.state);
  return state;
}
/** Hide FILES (only the view: nothing on disk changes). */
export async function closeFsLibrary() { setState((await call('close')).state); return state; }
export async function setFsWatch(enabled) { setState((await call('setWatch', enabled === true)).state); return state; }
/** The folder, or one file / folder of it (an id or a relative path), in the file manager. */
export async function revealInFileManager(idOrPath = '') { await call('reveal', isFsId(idOrPath) ? fsPathOf(idOrPath) : idOrPath); }

// (`kind`: 'markdown' | 'text' | 'image' | 'binary' by the name - what opens it, see the header; `markdown`: the
// files that have a preview. Every file is listed, renamed, moved, duplicated and trashed whatever its kind.)
const toDocument = (file) => ({
  id: fsIdOf(file.path), library: 'fs', path: file.path, markdown: isMarkdownPath(file.path), kind: fileKindOfPath(file.path),
  title: nameOf(file.path), category: folderOf(file.path),
  updatedAt: 0, size: 0, locked: false,   // (a row is a name: the listing reads no file's size or time)
});

/** A file as the page's document, from its path alone (a tab's file, a row of a folder that is listed). */
export const fsDocumentOf = (idOrPath) => toDocument({ path: isFsId(idOrPath) ? fsPathOf(idOrPath) : idOrPath });

/**
 * The DIRECT children of one folder ('' = the library folder): { folder, documents, folders: [paths] } - folders
 * first, then files, in natural name order (the main process sorts). A very large folder arrives in chunks; they
 * are read one after another here, so no single message carries the whole folder.
 */
export async function listFsFolder(folder = '') {
  const documents = [];
  const folders = [];
  let cursor = null;
  // "Show hidden files" (src/utils/filesHidden.js): the names the library leaves out by default - .git,
  // node_modules, .DS_Store and the like - are asked for too. Off (the default), the call is what it always was.
  const options = getFilesHidden().show ? { includeHidden: true } : undefined;
  do {
    const part = await (options ? call('list', folder || '', cursor, options) : call('list', folder || '', cursor));
    for (const f of part.folders) folders.push(f.path);
    for (const f of part.files) documents.push(toDocument(f));
    cursor = part.next || null;
  } while (cursor);
  return { folder: folder || '', documents, folders };
}

/**
 * The tree AS FAR AS IT IS OPEN: the library folder's children and the children of each folder of `expanded`
 * that is reachable (its parent is listed too) - { documents (no content), folders: [paths], loadedFolders }.
 * Nothing below a closed folder is read: it is listed when it is opened. A folder that is missing or unreadable
 * answers an empty tree with `error`; an expanded folder that is gone is simply not there.
 */
export async function listFsLibrary(expanded = []) {
  const empty = { documents: [], folders: [], loadedFolders: [], totalBytes: 0 };
  let root;
  try { root = await listFsFolder(''); } catch (error) { return { ...empty, error }; }
  const documents = root.documents;
  const folders = root.folders.slice();
  const known = new Set(folders);
  const loadedFolders = [''];
  // level by level: a folder is listed only when the listing of its parent shows it
  // (a folder that is not listed - a hidden one that was open when "Show hidden files" went off - is not read:
  // .git may be large, and nothing of it would be shown)
  const hidden = getFilesHidden();
  const wanted = Array.from(new Set((expanded || []).filter((f) => typeof f === 'string' && f && isPathListed(f, hidden)))).sort((x, y) => x.split('/').length - y.split('/').length);
  let depth = 1;
  let rest = wanted;
  while (rest.length) {
    const level = rest.filter((f) => f.split('/').length === depth && known.has(f));
    rest = rest.filter((f) => f.split('/').length > depth);
    const listed = await Promise.all(level.map((f) => listFsFolder(f).catch(() => null)));
    for (const part of listed) {
      if (!part) continue;
      loadedFolders.push(part.folder);
      for (const d of part.documents) documents.push(d);
      for (const f of part.folders) { folders.push(f); known.add(f); }
    }
    depth += 1;
  }
  return { documents, folders, loadedFolders, totalBytes: 0 };
}
/**
 * The files whose name or path matches `query`, best first (the "Link to file" picker, src/utils/fileLinks.js):
 * { files: [{ path }], truncated }. The host walks its own tree (names only, hidden names left out) and answers
 * at most `limit`; a host without the call (an older desktop build or runner) has no file search.
 */
export async function findFsFiles(query = '', { limit = 8 } = {}) {
  const api = bridge();
  if (api && typeof api.find !== 'function') throw new FsLibraryError('unavailable', 'This version of Files has no file search.');
  const answer = await call('find', String(query || ''), { limit });
  return { files: (Array.isArray(answer.files) ? answer.files : []).filter((f) => f && typeof f.path === 'string'), truncated: answer.truncated === true };
}
/**
 * Which of `paths` are files of the folder now: { [path]: true | false } - a path the host refuses (outside the
 * folder, a folder, a symbolic link) is false. null where the host cannot say (no such call): nothing is known.
 */
export async function fsPathsExist(paths) {
  const api = bridge();
  if (!api || typeof api.exists !== 'function') return null;
  const asked = Array.from(new Set((paths || []).filter((p) => typeof p === 'string' && p)));
  if (asked.length === 0) return {};
  const known = (await call('exists', asked)).exists || {};
  return Object.fromEntries(asked.map((path) => [path, known[path] === true]));
}
/** Every folder of the library (paths; no files are read): Move to Folder's targets. */
export async function listFsFolders() { return (await call('folders')).folders; }
/** What the given paths hold, recursively: { files, folders, inside, capped } (a delete confirmation's counts). */
export async function countFsPaths(paths) { return (await call('count', paths.map((p) => (isFsId(p) ? fsPathOf(p) : p)))).count; }

/**
 * On a server: what the user's own folder takes and what the Files storage has left -
 * { used, total, free, measuredAt, capped } in bytes - or null where there is nothing to say (the desktop app:
 * the folder is the user's own disk, or the runner did not answer). Never throws.
 */
export async function fsUsage() {
  const api = bridge();
  if (!api || typeof api.usage !== 'function') return null;
  try { return (await call('usage')).usage || null; } catch { return null; }
}

/** The kind of a file's id or path: 'markdown' | 'text' | 'image' | 'binary' (src/utils/fileKinds.js). */
export const fsKindOf = (idOrPath) => fileKindOfPath(isFsId(idOrPath) ? fsPathOf(idOrPath) : idOrPath);

/**
 * One file with its text, or null when it is not there any more. Other failures (too large, not text) throw.
 * An IMAGE has no text: its document carries `content: ''` and its version, and the viewer asks for the bytes
 * itself (readFsImage). Nothing is ever written to it (writeFsDocument refuses, and so does the main process).
 */
export async function getFsDocument(id) {
  const path = fsPathOf(id);
  if (path == null) return null;
  const kind = fileKindOfPath(path);
  if (isViewerKind(kind)) {   // (an image, a PDF, an audio file: no text - its viewer reads the bytes)
    // (.webm is audio by its name only: the main process looks inside - one with a video track is not opened)
    if (/\.webm$/i.test(path) && typeof bridge()?.mediaKind === 'function') {
      let inside;
      try { inside = (await call('mediaKind', path)).kind; } catch (error) { if (error.code === 'not-found' || error.code === 'ENOENT') return null; throw error; }
      if (inside === 'video') throw new FsLibraryError('not-text', 'This .webm file has a video track. Video files are not played here.');
    }
    const answer = await call('version', path);
    if (answer.version == null) return null;
    knownVersions.set(id, answer.version);
    return { ...toDocument({ path }), content: '', version: answer.version, updatedAt: answer.mtimeMs || 0 };
  }
  if (kind === 'binary') throw new FsLibraryError('not-text', 'Only text files and images can be opened here.');
  let file;
  try { file = (await call('read', path)).file; } catch (error) {
    if (error.code === 'not-found' || error.code === 'ENOENT') return null;
    throw error;
  }
  knownVersions.set(id, file.version);
  return {
    ...toDocument(file), content: file.content, version: file.version, size: file.size || 0,
    eol: file.eol, bom: file.bom, encoding: file.encoding || 'utf8', mixedEol: !!file.mixedEol,
    frontMatter: readFrontMatter(file.content),
  };
}

/**
 * An image's bytes for the viewer: { bytes (Uint8Array), type (the MIME type its extension gives it - decided
 * by the main process), format ('PNG', 'JPEG', 'SVG', ...), size, version }. Read-only; the same path checks
 * as every other call; over the size limit it throws 'too-large' with a message that names the limit.
 */
export async function readFsImage(id) {
  const api = bridge();
  if (!api || typeof api.readImage !== 'function') throw new FsLibraryError('unavailable', 'Images of the Files folder cannot be shown here.');
  const image = (await call('readImage', fsPathOf(id))).image;
  knownVersions.set(id, image.version);
  return image;
}

/** The version of the file on disk now (null: gone). Does not change what the editor is known to have. */
export async function diskVersionOf(id) {
  try { return (await call('version', fsPathOf(id))).version; } catch { return null; }
}

/**
 * An image's, a PDF's or an audio file's bytes for its viewer: { kind, bytes (Uint8Array), type (the MIME type
 * its extension gives it - decided by the main process), format, size, version }. Read-only; the same path
 * checks as every other call; over the kind's size limit it throws 'too-large' with a message that names it.
 */
export async function readFsMedia(id) {
  const api = bridge();
  if (!api || typeof api.readMedia !== 'function') throw new FsLibraryError('unavailable', 'This file of the Files folder cannot be shown here.');
  const media = (await call('readMedia', fsPathOf(id))).media;
  knownVersions.set(id, media.version);
  return media;
}

/**
 * Save text over the file. Refused with FsConflictError when the file on disk is not the version the editor
 * last saw (or is gone) - unless `force` (the user chose Keep mine).
 */
export function writeFsDocument(id, content, { force = false } = {}) {
  // (only text is ever written - Markdown, a sheet's JSON, any other text file: an image or a binary file has no text to save)
  const kind = fsKindOf(id);
  if (!isTextKind(kind)) return Promise.reject(new FsLibraryError('not-text', 'Only text files can be saved here.'));
  // One save of a file at a time. A big file takes a moment to write; a second save that started meanwhile
  // would name the version from BEFORE the first one landed and be refused as a conflict with the app's own
  // write. So each save waits for the one before it and names the version that one wrote.
  const previous = savesInFlight.get(id) || Promise.resolve();
  const run = previous.catch(() => {}).then(async () => {
    const answer = await call('write', fsPathOf(id), content, { expectedVersion: knownVersions.get(id) || null, force });
    if (!answer.saved) throw new FsConflictError(id, { deleted: !!answer.deleted });
    knownVersions.set(id, answer.version);
    return { version: answer.version, updatedAt: answer.mtimeMs };
  });
  savesInFlight.set(id, run);
  const done = () => { if (savesInFlight.get(id) === run) savesInFlight.delete(id); };
  run.then(done, done);
  return run;
}
/** Is a save of this file on its way to the disk? */
export const isSavingFs = (id) => savesInFlight.has(id);

const movedIds = (moved, listing = null) => {
  if (!moved || moved.from === moved.path) return [];
  if (!moved.folder) return [{ from: fsIdOf(moved.from), to: fsIdOf(moved.path) }];
  // a folder: every file that was below it (from the listing read before the move)
  const prefix = `${moved.from}/`;
  return (listing || []).filter((d) => d.path.startsWith(prefix)).map((d) => ({ from: d.id, to: fsIdOf(`${moved.path}/${d.path.slice(prefix.length)}`) }));
};
const carryVersions = (pairs) => {
  for (const { from, to } of pairs) {
    if (knownVersions.has(from)) { knownVersions.set(to, knownVersions.get(from)); knownVersions.delete(from); }
  }
  return pairs;
};

/**
 * updateDocument for a file: `content` is saved; a `title` that is not the file's name renames the file; a
 * `category` that is not its folder moves it. Answers { id (the new one when it moved), moved: [{ from, to }] }.
 */
export async function updateFsDocument(id, updates = {}, { force = false, newFile = false } = {}) {
  let currentId = id;
  const moved = [];
  if (typeof updates.content === 'string') await writeFsDocument(currentId, updates.content, { force });
  const path = () => fsPathOf(currentId);
  if (typeof updates.title === 'string' && updates.title.trim() && updates.title.trim() !== nameOf(path())) {
    // (`newFile`: a file just created is being given its name - a bare name gets .md, as a new file does;
    // an ordinary rename is exactly what was typed)
    const pairs = carryVersions(movedIds((await call('rename', path(), updates.title, { newFile: newFile === true })).moved));
    if (pairs.length) { moved.push(...pairs); currentId = pairs[0].to; }
  }
  if (typeof updates.category === 'string' && updates.category !== folderOf(path())) {
    const pairs = carryVersions(movedIds((await call('move', path(), updates.category)).moved));
    if (pairs.length) { moved.push(...pairs); currentId = pairs[0].to; }
  }
  return { id: currentId, moved };
}

/** A new file `title` (named as typed; .md only for a bare name without an extension; made unique) in folder `category`. Answers its id. */
export async function createFsDocument({ title = 'Untitled', content = '', category = '' } = {}) {
  const file = (await call('createFile', category || '', title || 'Untitled', content || '')).file;
  knownVersions.set(fsIdOf(file.path), file.version);
  return fsIdOf(file.path);
}
/** A copy of the file beside it ('Plan (Copy).md', 'photo (Copy).png'), made by the file system: any file type. Answers the copy's id. */
export async function duplicateFsFile(id) { return fsIdOf((await call('duplicate', fsPathOf(id))).copy.path); }
/** The file to the OS trash. */
export async function deleteFsDocument(id) { await call('trash', fsPathOf(id)); knownVersions.delete(id); }

export async function createFsFolder(parent, name) { return (await call('createFolder', parent || '', name)).path; }
/** Rename a folder in place; `documents` (the listing) tells which open files moved with it. */
export async function renameFsFolder(folder, newName, documents = []) { return carryVersions(movedIds((await call('rename', folder, newName)).moved, documents)); }
/** Move a folder into another folder ('' = the library folder). */
export async function moveFsFolder(folder, into, documents = []) { return carryVersions(movedIds((await call('move', folder, into || '')).moved, documents)); }
/** The folder and what is in it to the OS trash. */
export async function deleteFsFolder(folder) { await call('trash', folder); }
/** Can the system's Trash be opened from here? (The desktop app: its Delete goes there. A server has a trash of its own, below.) */
export const hasSystemTrash = () => { const api = bridge(); return !!api && typeof api.openTrash === 'function'; };
/** The system's Trash (the Recycle Bin) in the file manager. Nothing is passed: the main process knows where it is. */
export async function openSystemTrash() { await call('openTrash'); }

// --- the trash of the folder (a self-hosted server: Delete moves into the folder's own .trash; the desktop app uses
// the system trash, and its bridge has none of these) ---------------------------------------------------------
// An item is named by the ID the library gave it, never by a path:
//   { id, name, path (where it was: relative to the folder; null when that is not known), deletedAt (ms),
//     folder, size (bytes, measured when it was deleted), files, capped }
const TRASH_METHODS = ['trashTotals', 'trashList', 'trashRestore', 'trashDelete', 'trashEmpty'];
/** Does Files have a trash of its own here (to list, restore from and empty)? */
export const hasFsTrash = () => { const api = bridge(); return !!api && TRASH_METHODS.every((m) => typeof api[m] === 'function'); };
/** { count, size, capped }: how much is in the trash (kept by the library until its trash changes: cheap to ask). */
export async function getFsTrashTotals() { const a = await call('trashTotals'); return { count: a.count, size: a.size, capped: a.capped === true }; }
/** { items, count, size, capped }: what is in the trash, newest first. */
export async function listFsTrash() { const a = await call('trashList'); return { items: Array.isArray(a.items) ? a.items : [], count: a.count, size: a.size, capped: a.capped === true }; }
/**
 * Put one item back where it was (or into the folder `to`; '' = the top level): { id, path, folder, renamed }.
 * When something is there now it throws FsLibraryError('exists'), unless `keepBoth`: then it comes back under
 * a free name.
 */
export async function restoreFsTrash(id, { to, keepBoth = false } = {}) {
  const options = {}; if (typeof to === 'string') options.to = to; if (keepBoth) options.keepBoth = true;
  const answer = await call('trashRestore', id, options);
  noteOwnChange(answer.restored?.path);
  return answer.restored;
}
/** Delete the named items for good: { deleted, size, failed: [{ id, code, message }] }. */
export async function deleteFsTrash(ids) { const a = await call('trashDelete', ids); return { deleted: a.deleted || 0, size: a.size || 0, failed: Array.isArray(a.failed) ? a.failed : [] }; }
/** Delete everything in the trash for good: { deleted, size }. */
export async function emptyFsTrash() { const a = await call('trashEmpty'); return { deleted: a.deleted || 0, size: a.size || 0 }; }

/** Every file with its text (Find in Files): documents shaped like the Local DB's, plus { skipped, truncated }. */
export async function getFsDocumentsWithContent() {
  const answer = await call('readAll');
  const documents = answer.documents.map((file) => ({ ...toDocument(file), content: file.content }));
  return { documents, skipped: answer.skipped || 0, truncated: !!answer.truncated };
}

/** For tests: forget what this module remembers. */
export function resetFsLibraryForTests() {
  state = EMPTY_STATE; stateLoaded = false; wired = false;
  knownVersions.clear(); stateListeners.clear(); changeListeners.clear(); ownChanges.clear(); ownChangeListeners.clear();
}
