/**
 * What the [[file:...]] links (src/utils/fileLinks.js) know of Files: which linked files are there. One store
 * for the app - every editor, preview and side preview reads the same answers through useFileLinkResolver
 * (src/hooks/useFileLinks.js).
 *
 * Nothing scans a document for its links. The resolver is asked about a path when a link is drawn (a chip in
 * view, a block of the preview); a path asked for the first time is answered "there" at once (`pending`) and
 * put on a list the host is asked about a moment later, in one call for all of them (fsPathsExist: one lstat a
 * path in the main process or the server's runner, each path checked to be inside the folder there). Only when
 * an answer differs from what was drawn - a file turned out to be missing, a missing one is back - does the
 * resolver change identity, which is what makes the chips and the preview draw again. A document whose links
 * all point at files that exist is drawn once.
 *
 * The answers follow the folder: every known path is asked again when the watcher reports a change, when this
 * app itself changes the folder (a rename, a move, a trash, a new file) and when the folder is chosen, shown or
 * hidden. Where Files is not here - a browser without it - or its section is not shown, every link is
 * 'unavailable' and the host is never asked.
 */
import { createFileLinkResolver } from './fileLinks.js';
import { filesUnavailable } from './filesAvailability.js';
import { fsPathsExist, getFsState, isFsLibraryAvailable, isFsLibraryOpen, onFsChanged, onFsOwnChange, subscribeFsState } from '../storage/fsLibrary.js';

const ASK_DELAY_MS = 30;       // the paths asked about within this time go to the host in one call
const RECHECK_DELAY_MS = 200;  // a burst of changes (a folder moved, a checkout) is one re-check
export const FILES_NOT_SHOWN = 'Files is not shown. Turn it on in the Documents menu > View to follow this link.';

let known = new Map();      // path -> true | false
const asking = new Set();   // asked of the resolver, not yet of the host
let askTimer = null;
let recheckTimer = null;
let round = 0;              // answers of an earlier folder are dropped
let resolver = null;
let wired = false;
const listeners = new Set();

/** Why a link cannot be followed here, or '' when Files is open. */
export function fileLinksUnavailableReason() {
  if (!isFsLibraryAvailable()) return filesUnavailable().text || 'Files is not available here.';
  return isFsLibraryOpen() ? '' : FILES_NOT_SHOWN;
}

function build() {
  const reason = fileLinksUnavailableReason();
  resolver = createFileLinkResolver({
    available: !reason,
    reason,
    exists: (path) => {
      const there = known.get(path);
      if (there === undefined) ask(path);
      return there;
    },
  });
}
function changed() {
  build();
  for (const fn of listeners) { try { fn(); } catch { /* one listener must not stop the others */ } }
}

function ask(path) {
  asking.add(path);
  if (askTimer == null) askTimer = setTimeout(flush, ASK_DELAY_MS);
}
async function check(paths) {
  if (paths.length === 0 || !isFsLibraryOpen()) return;
  const mine = round;
  let answers = null;
  try { answers = await fsPathsExist(paths); } catch { answers = null; }
  if (mine !== round || !answers) return;   // (another folder meanwhile, or a host that cannot say: nothing is known)
  let differs = false;
  for (const path of paths) {
    const there = answers[path] === true;
    // (a path not known yet was drawn as "there": only a missing one changes what is shown)
    if ((known.has(path) ? known.get(path) : true) !== there) differs = true;
    known.set(path, there);
  }
  if (differs) changed();
}
function flush() {
  askTimer = null;
  const paths = Array.from(asking);
  asking.clear();
  check(paths);
}
/** Ask the host again about every path a link named (the folder changed). */
export function recheckFileLinks() {
  if (recheckTimer != null) return;
  recheckTimer = setTimeout(() => { recheckTimer = null; check(Array.from(known.keys())); }, RECHECK_DELAY_MS);
}
/** The folder itself is another (chosen, shown, hidden, gone): what was known is not about it. */
function folderChanged() {
  round += 1;
  known = new Map();
  asking.clear();
  changed();
}

let lastFolder = '';
const folderKey = () => { const s = getFsState(); return `${s.root || ''}|${s.visible ? 1 : 0}|${s.missing ? 1 : 0}`; };
function wire() {
  if (wired) return;
  wired = true;
  lastFolder = folderKey();
  subscribeFsState(() => { const now = folderKey(); if (now !== lastFolder) { lastFolder = now; folderChanged(); } });
  onFsChanged(() => recheckFileLinks());
  onFsOwnChange(() => recheckFileLinks());
}

/** The live resolver (createFileLinkResolver's answers): the same function until an answer that was drawn changes. */
export function getFileLinkResolver() {
  wire();
  if (!resolver) build();
  return resolver;
}
export function subscribeFileLinks(fn) {
  wire();
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}
/** A link was followed and its file was not there (the page's open path found out first). */
export function noteFileLinkMissing(path) {
  if (known.get(path) === false) return;
  known.set(path, false);
  changed();
}

/** For tests: forget everything. */
export function resetFileLinkStoreForTests() {
  if (askTimer != null) clearTimeout(askTimer);
  if (recheckTimer != null) clearTimeout(recheckTimer);
  askTimer = null; recheckTimer = null; round += 1;
  known = new Map(); asking.clear(); listeners.clear(); resolver = null; wired = false; lastFolder = '';
}
