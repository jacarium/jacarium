/**
 * "Last edited by someone else": which documents a change reached that was not typed on this device - a
 * collaborator's edit in a live document (src/hooks/useYjsText.js), a newer version from the cloud
 * (src/utils/cloudCentralSync.js) - and has not been edited here since. The code blocks of such a document
 * are always asked about before they run (src/utils/runBlocks.js). Kept per device (localStorage), never
 * synchronised. No imports: the sync code and the live-document hook call it.
 */
const REMOTE_KEY = 'run-block-remote-edits';
const MAX_DOCUMENTS = 300;
const readJson = (key) => { try { const v = JSON.parse(localStorage.getItem(key) || '{}'); return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; } catch { return {}; } };
const writeJson = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* private mode: not remembered */ } };

let remote = null;
const remoteEdits = () => { if (!remote) remote = readJson(REMOTE_KEY); return remote; };
/** A change that was not typed here reached the document `id` (`by`: who, when known). */
export function noteRemoteEdit(id, by = '') {
  if (id === null || id === undefined) return;
  const all = remoteEdits();
  const key = String(id);
  const who = String(by || '').slice(0, 120);
  if (all[key] && all[key].by === who) return;   // (said already: a stream of remote keystrokes writes once)
  all[key] = { by: who, at: Date.now() };
  const keys = Object.keys(all);
  for (const old of keys.slice(0, Math.max(0, keys.length - MAX_DOCUMENTS))) delete all[old];
  writeJson(REMOTE_KEY, all);
}
/** The user edited the document `id` themselves: it is no longer "last edited by someone else". */
export function noteLocalEdit(id) {
  if (id === null || id === undefined) return;
  const all = remoteEdits();
  const key = String(id);
  if (!all[key]) return;   // (the usual case, every keystroke: one lookup)
  delete all[key];
  writeJson(REMOTE_KEY, all);
}
export const remoteEditOf = (id) => (id === null || id === undefined ? null : remoteEdits()[String(id)] || null);
export function resetRemoteEditsForTests() { remote = null; }
