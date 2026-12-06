/**
 * Files: how much is in the Trash - where Files has a trash of its own (a self-hosted server: Delete moves into
 * the folder's `.trash`, src/storage/fsLibrary.js; the desktop app uses the system trash, and has none here).
 *
 *   { known, count, size, capped }   `known`: the library has answered; `capped`: a very large folder was
 *                                    measured up to the library's limit, so the size is "at least"
 *
 * The Files menu's row says it ("Trash · 12 items, 340 MB") and the Trash view's header too. Asking is cheap: the
 * runner measured each entry once, when it was deleted, and keeps the totals until its trash changes - no tree
 * is walked to answer. They are asked again when the Files section appears, when its menu opens, and after a
 * Delete, a Restore, a Delete permanently or Empty Trash.
 */
import { useSyncExternalStore } from 'react';
import { getFsTrashTotals, hasFsTrash } from '../storage/fsLibrary.js';
import { formatBytes, plural } from '../components/features/documents/storage/storageText.js';

const UNKNOWN = Object.freeze({ known: false, count: 0, size: 0, capped: false });
const listeners = new Set();
let totals = UNKNOWN;
let seq = 0;

const same = (a, b) => a.known === b.known && a.count === b.count && a.size === b.size && a.capped === b.capped;
/** Any answer as totals: numbers that are not counts are zero. */
export function normalizeTrashTotals(answer) {
  const n = (v) => (Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);
  return { known: true, count: n(answer?.count), size: n(answer?.size), capped: answer?.capped === true };
}
export function getFilesTrashTotals() { return totals; }
/** What an answer of the library says is in the trash now (a listing, the totals). */
export function setFilesTrashTotals(answer) {
  seq += 1;
  const next = answer ? normalizeTrashTotals(answer) : UNKNOWN;
  if (same(next, totals)) return totals;
  totals = next;
  for (const fn of listeners) fn();
  return totals;
}
/** Ask the library again (nothing is asked where Files has no trash of its own). The last answer wins. */
export async function refreshFilesTrashTotals() {
  if (!hasFsTrash()) return setFilesTrashTotals(null);
  const mine = seq + 1;
  let answer = null;
  try { answer = await getFsTrashTotals(); } catch { return totals; }   // (not reachable just now: what was known stays)
  if (seq + 1 !== mine) return totals;   // (a newer answer arrived meanwhile)
  return setFilesTrashTotals(answer);
}
export function subscribeFilesTrashTotals(fn) { listeners.add(fn); return () => listeners.delete(fn); }
/** The totals, live. */
export function useFilesTrashTotals() { return useSyncExternalStore(subscribeFilesTrashTotals, getFilesTrashTotals, getFilesTrashTotals); }
/** (tests) forget what was answered. */
export function resetFilesTrashForTests() { totals = UNKNOWN; seq = 0; }

/** "12 items · 340 MB" (the Trash view's header); "Empty" when nothing is in it; '' while it is not known. */
export function trashSummary(t, separator = ' · ') {
  if (!t?.known) return '';
  if (!t.count) return 'Empty';
  return `${plural(t.count, 'item')}${separator}${t.capped ? 'at least ' : ''}${formatBytes(t.size)}`;
}
/** The Files menu's row: "Trash · 12 items, 340 MB", "Trash (empty)", or "Trash" while it is not known. */
export function trashMenuLabel(t) {
  if (!t?.known) return 'Trash';
  return t.count ? `Trash · ${trashSummary(t, ', ')}` : 'Trash (empty)';
}
