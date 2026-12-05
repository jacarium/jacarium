import { useSyncExternalStore } from 'react';

/**
 * The hand-offs between the app's one status bar and the pages.
 *
 * 1. Where the bar is. The bar (src/components/common/AppStatusBar.jsx) is
 *    mounted once per window, but it belongs under the content column of
 *    the page that is showing. Each page's content column is a ContentShell
 *    (ContentShell.jsx), which registers its "place" here; the bar moves its
 *    own element into the place that is showing - the one registered last
 *    that is still in the page (a page that goes takes its place with it).
 *    No place (a page without a content column, the phone layout): the bar
 *    is not shown.
 *
 * 2. What the page shows in it. A page renders <StatusBarItems>
 *    (StatusBarItems.jsx), which portals its items into the bar's left end -
 *    the element the bar announces here.
 *
 * 3. `library`: the library of the document the page's items are about
 *    ('db' | 'fs'), so the connection indicator can say that a file's folder
 *    is not synchronised by Jacarium instead of showing the account's sync
 *    state. A page sets it while it is mounted and clears it when it goes.
 *
 * 4. `selection`: a list of the page is selecting several rows. The list says
 *    so through the shared selection hook (src/hooks/useMultiSelect.js:
 *    useSelectionStatus, which useMultiSelect and useSelectionKeys call); the
 *    bar shows "3 selected · Esc to cancel" at its left
 *    (SelectionStatusItem.jsx) - the same on every page with a selection.
 *
 * So the bar knows nothing of the pages and a page nothing of the bar's
 * markup (the same idea as zenGoToSlot.js).
 */
let places = [];          // the registered places, the newest last
let itemsSlot = null;
let library = null;
let selection = null;   // { section, count } while a list is selecting
const listeners = new Set();
const emit = () => { for (const fn of listeners) fn(); };

/** A content shell: this element is where the bar goes while the shell shows. Returns the unregister. */
export function registerStatusBarPlace(el) {
  if (!el) return () => {};
  places = [...places, el];
  emit();
  return () => { places = places.filter((p) => p !== el); emit(); };
}
/** The bar: where page items go (null when the bar is not shown). */
export function setStatusBarItemsSlot(el) {
  if (itemsSlot === el) return;
  itemsSlot = el || null;
  emit();
}
/** A page: the library of the document its items are about ('db' | 'fs' | null). */
export function setStatusBarLibrary(next) {
  const value = next || null;
  if (library === value) return;
  library = value;
  emit();
}

/** A list: `section` is selecting, `count` rows are selected. */
export function setStatusBarSelection(section, count) {
  if (selection && selection.section === section && selection.count === count) return;
  selection = { section, count };
  emit();
}
/** A list: `section` no longer selects (another section that started meanwhile keeps its own). */
export function clearStatusBarSelection(section) {
  if (!selection || selection.section !== section) return;
  selection = null;
  emit();
}

const subscribe = (fn) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
const getPlace = () => places[places.length - 1] || null;
const getItemsSlot = () => itemsSlot;
const getLibrary = () => library;
const getSelection = () => selection;

/** The place the bar belongs in now, live (null: none). */
export function useStatusBarPlace() {
  return useSyncExternalStore(subscribe, getPlace, getPlace);
}
/** The element page items render into, live (null: no bar). */
export function useStatusBarItemsSlot() {
  return useSyncExternalStore(subscribe, getItemsSlot, getItemsSlot);
}
/** The library the status bar's indicator speaks for, live. */
export function useStatusBarLibrary() {
  return useSyncExternalStore(subscribe, getLibrary, getLibrary);
}
/** The selection the bar speaks of, live ({ section, count } | null). */
export function useStatusBarSelection() {
  return useSyncExternalStore(subscribe, getSelection, getSelection);
}
