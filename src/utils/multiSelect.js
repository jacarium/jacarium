/**
 * Selecting several rows of a sidebar section (Documents, Templates, Files) - the one rule every section uses:
 *
 *   Cmd / Ctrl-click   toggles the row, and starts selecting when nothing was being selected
 *   Shift-click        adds the rows from the last toggled row (the anchor) to this one, in the order shown
 *   a plain click      toggles the row WHILE selecting; otherwise it is not a selection click at all (null):
 *                      the row does what it always did - opens the document, selects the folder
 *
 * Every selection starts fresh: a caller that is not selecting passes no rows and no anchor (`selected: []`,
 * `anchor: null`), so nothing of the last selection - its rows, the row a Shift-click range starts from - comes
 * back. The set lives in memory only; it is never stored.
 *
 * The order is the order on screen: the rows carry an attribute with their id, read from the section's element
 * (`data-select-scope`) when a range is asked for.
 */

/** The ids of the rows of the section `element` is in, top to bottom, as shown. */
export function visibleOrder(element, attribute = 'data-item-id') {
  const scope = element && element.closest ? element.closest('[data-select-scope]') : null;
  if (!scope) return [];
  return Array.from(scope.querySelectorAll(`[${attribute}]`), (el) => el.getAttribute(attribute));
}

/**
 * What a click on row `id` does to the selection.
 * @returns {{ selected: string[], anchor: string } | null} null: not a selection click
 */
export function multiSelectClick({ event, id, selected = [], selecting = false, anchor = null, order = () => [] }) {
  // (a click inside a text field of the row - an inline rename - is the field's: Shift-click there extends the
  // text selection, it never starts selecting rows)
  if (event?.target?.closest?.('input, textarea, [contenteditable="true"]')) return null;
  const modifier = !!event && (event.metaKey || event.ctrlKey);
  const shift = !!event && event.shiftKey;
  if (!modifier && !shift && !selecting) return null;
  if (shift) {
    // (the rows' attribute is text; a database id is a number)
    const cast = (x) => (typeof id === 'number' ? Number(x) : x);
    const ids = order().map(cast);
    const to = ids.indexOf(id);
    const from = anchor != null && ids.includes(anchor) ? ids.indexOf(anchor) : to;
    if (to < 0) return { selected: selected.includes(id) ? selected : [...selected, id], anchor: anchor ?? id };
    const range = ids.slice(Math.min(from, to), Math.max(from, to) + 1);
    // (a Shift-click selects the text between the two clicks: that is not what was asked for)
    try { if (typeof window !== 'undefined') window.getSelection()?.removeAllRanges(); } catch { /* no selection API */ }
    return { selected: [...selected, ...range.filter((x) => !selected.includes(x))], anchor: anchor != null && ids.includes(anchor) ? anchor : id };
  }
  return { selected: selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id], anchor: id };
}

/** Files: of the selected rows ('file:<path>' / 'folder:<path>'), those that are not inside a selected folder. */
export function topLevelSelection(keys = []) {
  const folders = keys.filter((k) => k.startsWith('folder:')).map((k) => k.slice(7));
  const inside = (path) => folders.some((f) => path !== f && path.startsWith(`${f}/`));
  return keys
    .map((k) => (k.startsWith('folder:') ? { kind: 'folder', path: k.slice(7) } : { kind: 'file', path: k.slice(5) }))
    .filter((item) => !inside(item.path));
}

/** "3 files", "1 folder" */
export const countOf = (n, noun) => `${n.toLocaleString()} ${noun}${n === 1 ? '' : 's'}`;

/**
 * "Move to Category" for a selection: the categories it can go to - every one but the category all the selected
 * items are already in (a mixed selection can go anywhere). A new array, in the order given.
 */
export function bulkMoveTargets(categories = [], items = [], fallback = 'General') {
  const own = new Set(items.map((item) => item.category || fallback));
  return own.size === 1 ? categories.filter((name) => !own.has(name)) : [...categories];
}
