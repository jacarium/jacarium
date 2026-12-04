/**
 * One selected row and the keyboard for a sidebar tree - the FILES tree (folders and files) and the DOCUMENTS
 * tree (categories and documents) use this same hook, so they select, highlight and navigate identically.
 *
 *   const tree = useTreeSelection({ storageKey, isValid, getRows, isContainer, isExpanded, toggle, parentOf,
 *                                   onOpen, onRename, onSpace, labelOf });
 *   <SelectableTree treeProps={tree.treeProps}> rows carrying data-key="<kind>:<id>" </SelectableTree>
 *
 * - ONE row is selected: { kind, id }, remembered per device under `storageKey`; a remembered row that is gone
 *   (`isValid`) is no selection.
 * - The tree is ONE focusable element. A click on any row - a container's header or a leaf - leaves the focus on
 *   the tree itself (`select` does that), so the keys work right after a click and the focus outline is the
 *   tree's, whatever kind of row is selected.
 * - Keys: Up / Down move over the visible rows (`getRows`, top to bottom); Right opens a container, then steps
 *   into it; Left closes it, then steps out to its parent (`parentOf`; null = the root, when the tree has one);
 *   Enter opens a leaf (`onOpen`) or toggles a container; Home / End; F2 renames (`onRename`); Space is the
 *   caller's (`onSpace`: ticking the row while several are being selected); the context-menu key and Shift+F10
 *   open the selected row's own context menu (a `contextmenu` event on it).
 * - The focus outline is SelectableTree's (src/components/common/sidebar/SelectableTree.jsx): a layer over the
 *   whole visible list, so no row's background hides a piece of it.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocalStorage } from './useLocalStorage';

const KEYS = ['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'Enter', 'F2', ' ', 'ContextMenu', 'F10'];

export function useTreeSelection({
  storageKey,
  isValid = () => true,        // (selection) => the row still exists
  getRows,                     // () => [{ kind, id }] the visible rows, top to bottom
  isContainer = () => false,   // (row) => it opens and closes
  isExpanded = () => false,    // (row)
  toggle = () => {},           // (row)
  parentOf = () => undefined,  // (row) => { kind, id } | null (the root) | undefined (none)
  onOpen,                      // (row) Enter on a leaf
  onRename,                    // (row) F2
  onSpace,                     // (row) Space; return false when it was not handled
  hasRoot = false,             // the tree has a root that can be selected ({ kind: 'root', id: '' })
  revealRow,                   // (row, treeElement) a tree that renders only the rows in view scrolls to the row itself
}) {
  const [stored, setStored] = useLocalStorage(storageKey, null);
  const [refocusTick, setRefocusTick] = useState(0);
  const treeRef = useRef(null);

  const selection = (() => {
    const s = stored;
    if (!s || typeof s !== 'object' || typeof s.kind !== 'string') return null;
    // (the Files tree stored `path` before this hook: the same thing)
    const row = { kind: s.kind, id: s.id ?? s.path ?? '' };
    if (row.kind === 'root') return hasRoot ? { kind: 'root', id: '' } : null;
    return isValid(row) ? row : null;
  })();
  const selectionKey = selection ? `${selection.kind}:${selection.id}` : '';

  const refocus = useCallback(() => setRefocusTick((n) => n + 1), []);
  /** Select a row. From a click (the default) the tree takes the focus, so the keys and the outline are the tree's. */
  const select = useCallback((kind, id, { focus = true } = {}) => {
    setStored({ kind, id, path: id });
    if (focus) setRefocusTick((n) => n + 1);
  }, [setStored]);
  const isSelected = (kind, id) => !!selection && selection.kind === kind && String(selection.id) === String(id);

  useEffect(() => {
    const el = treeRef.current;
    // (not while a field inside the tree is being typed in: an inline rename keeps its focus)
    if (refocusTick && el && !el.querySelector('input:focus, textarea:focus')) el.focus({ preventScroll: true });
  }, [refocusTick]);
  // the selected row stays in view when the keys move it
  useEffect(() => {
    const el = treeRef.current;
    if (!selectionKey || !el) return;
    if (revealRow) { if (selection && selection.kind !== 'root') revealRow(selection, el); return; }
    if (document.activeElement !== el) return;
    const row = Array.from(el.querySelectorAll('[data-key]')).find((x) => x.dataset.key === selectionKey);
    if (row && typeof row.scrollIntoView === 'function') row.scrollIntoView({ block: 'nearest' });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- when the SELECTION changes (the rows and revealRow are that render's)
  }, [selectionKey]);

  const onKeyDown = (e) => {
    if (e.target.closest?.('input, textarea, [contenteditable="true"]')) return;   // typing in an inline rename
    // (the tree's keys are plain keys: with a command modifier held they belong to the shortcut registry)
    const modified = e.metaKey || e.ctrlKey || e.altKey;
    if (!KEYS.includes(e.key) || modified) return;
    if (e.key === 'F10' && !e.shiftKey) return;
    const onTree = e.target === e.currentTarget;
    // (Enter and Space on a focused button inside a row are that button's)
    if ((e.key === 'Enter' || e.key === ' ') && !onTree) return;
    const rows = getRows();
    if (!rows.length) return;
    const at = selection ? rows.findIndex((r) => r.kind === selection.kind && String(r.id) === String(selection.id)) : -1;
    const current = at >= 0 ? rows[at] : null;
    const go = (row) => { if (row) select(row.kind, row.id, { focus: false }); };
    if (e.key === ' ') { if (current && onSpace && onSpace(current) !== false) e.preventDefault(); return; }
    if (e.key === 'ContextMenu' || e.key === 'F10') {
      // the selected row's own menu, where the row is
      let el = current ? Array.from(e.currentTarget.querySelectorAll('[data-key]')).find((x) => x.dataset.key === `${current.kind}:${current.id}`) : null;
      // (while several rows are ticked the menu is the selection's: on a ticked row)
      const ticked = Array.from(e.currentTarget.querySelectorAll('[data-multi-selected="true"]'));
      if (ticked.length && !(el && el.closest('[data-multi-selected="true"]'))) el = ticked[0];
      if (!el) return;
      e.preventDefault();
      e.stopPropagation();
      const box = el.getBoundingClientRect();
      el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: Math.round(box.left + Math.min(box.width / 2, 120)), clientY: Math.round(box.top + box.height / 2) }));
      return;
    }
    if (!onTree) e.currentTarget.focus({ preventScroll: true });
    if (e.key === 'ArrowDown') { e.preventDefault(); go(rows[Math.min(rows.length - 1, at + 1)]); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); go(rows[at <= 0 ? 0 : at - 1]); }
    else if (e.key === 'Home') { e.preventDefault(); go(rows[0]); }
    else if (e.key === 'End') { e.preventDefault(); go(rows[rows.length - 1]); }
    else if (e.key === 'ArrowRight' && current) {
      e.preventDefault();
      if (!isContainer(current)) return;
      if (!isExpanded(current)) { toggle(current); return; }
      // into it: the next visible row, when that is a row of this container
      const next = rows[at + 1];
      const parent = next ? parentOf(next) : undefined;
      if (next && parent && parent.kind === current.kind && String(parent.id) === String(current.id)) go(next);
    } else if (e.key === 'ArrowLeft' && current) {
      e.preventDefault();
      if (isContainer(current) && isExpanded(current)) { toggle(current); return; }
      const parent = parentOf(current);
      if (parent) go(parent); else if (parent === null && hasRoot) go({ kind: 'root', id: '' });
    } else if (e.key === 'Enter' && current) {
      e.preventDefault();
      if (isContainer(current)) toggle(current); else onOpen?.(current);
    } else if (e.key === 'F2' && current) {
      e.preventDefault();
      onRename?.(current);
    }
  };

  return {
    selection, selectionKey, select, isSelected, refocus,
    treeProps: { ref: treeRef, tabIndex: 0, role: 'group', onKeyDown },
  };
}
