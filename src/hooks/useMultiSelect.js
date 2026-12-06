/**
 * Selecting several rows of a list - the ONE behaviour every list with a selection has (the Documents sidebar's
 * sections, the Workflows list, the Kanban boards, the Tasks page's instances and filters):
 *
 *   Cmd / Ctrl-click   toggles the row, and starts selecting when nothing was being selected
 *   Shift-click        adds the rows from the last toggled row to this one, in the order shown
 *   a plain click      toggles the row WHILE selecting; otherwise it does what the row always did
 *   a right-click      on a selected row: the selection's menu; on another row while selecting: the selection
 *                      becomes that row and its own menu shows (as a file explorer does)
 *   a long press       (a phone) starts selecting with that row / adds it; on a selected row: the selection's menu
 *   Esc                ends selecting; a plain click on the list's empty area too; the list's menu says
 *                      "Select multiple" / "Cancel selection" (there is no header button for it)
 *   Cmd / Ctrl+A       selects every row of the list
 *   the menu key       (or Shift+F10) opens the selection's menu at the first selected row
 *
 * The rule of a click is src/utils/multiSelect.js (multiSelectClick); the look of a selected row is
 * src/components/common/sidebar/selectionStyle.js (SELECTED_ROW); the rows carry `data-item-id` and, when
 * selected, `data-multi-selected="true"` (ItemList writes both), inside the element that takes `scopeProps`.
 *
 * While a list is selecting the app's status bar says "3 selected · Esc to cancel" - from here, so every list
 * with a selection says it the same way (useSelectionStatus; the item is src/components/common/SelectionStatusItem.jsx).
 *
 *   useSelectionKeys   the keys and the status bar's line alone, for a page that keeps several sections'
 *                      selections itself (Documents)
 *   useMultiSelect     the gestures of one list over a selection its owner keeps (`selected`, `onChange`, `onEnd`)
 *   useSelectionState  that selection, for a list nobody else keeps it for
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { multiSelectClick, visibleOrder } from '../utils/multiSelect';
import { clearStatusBarSelection, setStatusBarSelection } from '../components/common/statusBarSlot';

/** One list selects at a time: a list that starts selecting says so, the others end theirs. */
const STARTED_EVENT = 'jacarium:multi-select-started';

/**
 * The status bar's "N selected · Esc to cancel" while rows of `scope` are being selected.
 * @param {string|null} scope  the `data-select-scope` being selected in; null: nothing is, no line
 * @param {number} count  how many rows are selected
 */
export function useSelectionStatus(scope, count) {
  useEffect(() => { if (scope) setStatusBarSelection(scope, count); }, [scope, count]);
  // (selecting ends, the scope changes, the list goes: the line goes - unless another list has taken it since)
  useEffect(() => (scope ? () => clearStatusBarSelection(scope) : undefined), [scope]);
}

/**
 * Esc, Cmd / Ctrl+A and the menu key while rows of `scope` are being selected - and the status bar's line.
 * @param {object} options
 * @param {string|null} options.scope  the `data-select-scope` being selected in; null: nothing is, no keys
 * @param {number} [options.count=0]  how many rows are selected, for the status bar
 * @param {function} options.onEnd  Esc
 * @param {function} options.onSelectAll  Cmd / Ctrl+A
 */
// Cmd / Ctrl+A alone (no other modifier: the Shift chords belong to the shortcut registry, src/shortcuts)
const isSelectAllKey = (e) => {
  const onlyCommand = (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey;
  return onlyCommand && (e.key === 'a' || e.key === 'A');
};

export function useSelectionKeys({ scope, count = 0, onEnd, onSelectAll }) {
  useSelectionStatus(scope, count);
  const handlers = useRef({ onEnd, onSelectAll });
  useEffect(() => { handlers.current = { onEnd, onSelectAll }; });
  useEffect(() => {
    if (!scope) return undefined;
    const onKeyDown = (e) => {
      const target = e.target;
      const field = !!target?.closest?.('input:not([type="checkbox"]), textarea');
      const typing = field || !!target?.closest?.('[contenteditable="true"], .cm-editor');
      const overlay = !!document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"], .sc-context-menu, .sc-menu, .sc-modal-overlay');
      const menuKey = e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey);
      if (field || overlay) return;
      // (Esc ends selecting from the editor too; the other keys are the editor's own there)
      if (e.key === 'Escape') { e.preventDefault(); handlers.current.onEnd?.(); return; }
      if (typing) return;
      if (isSelectAllKey(e)) { e.preventDefault(); handlers.current.onSelectAll?.(); return; }
      if (menuKey) {
        const list = document.querySelector(`[data-select-scope="${scope}"]`);
        const rows = list ? Array.from(list.querySelectorAll('[data-multi-selected="true"]')) : [];
        const row = rows.find((r) => r.contains(document.activeElement)) || rows[0];
        if (!row) return;
        e.preventDefault();
        const box = row.getBoundingClientRect();
        row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: Math.round(box.left + Math.min(box.width / 2, 120)), clientY: Math.round(box.top + box.height / 2) }));
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [scope]);
}

/**
 * The gestures of one list, over a selection its owner keeps.
 * @param {object} options
 * @param {string} options.scope  the list's name (its `data-select-scope`)
 * @param {boolean} options.selecting  rows are being selected
 * @param {Array} options.selected  the selected ids
 * @param {(ids: Array) => void} options.onChange  the selection is now `ids` (selecting starts if it had not)
 * @param {() => void} options.onEnd  selecting ends
 * @param {() => Array} [options.allIds]  every id of the list, for Cmd / Ctrl+A
 * @param {boolean|'own'} [options.keys=true]  false: the owner listens to the keys and tells the status bar itself
 *   (useSelectionKeys); 'own': a list inside a dialog, where the app's selection keys stand down - Cmd / Ctrl+A is
 *   the list's own key then (scopeProps.onKeyDown, while the focus is in the list), Esc is the dialog's, and the
 *   status bar says nothing
 * @param {boolean} [options.enabled=true]  false: no selecting here (a read-only list): every gesture is a plain one
 * @returns {{
 *   click: (event, id) => boolean,           true: the click was a selection click (the row does nothing else)
 *   menuFor: (id) => 'bulk' | 'single',      what a right-click on that row opens
 *   longPress: (id) => 'bulk' | null,        a finger held on that row: 'bulk' opens the selection's menu
 *   toggle: (id) => void,                    tick / untick one row (Space)
 *   scopeProps: object,                      for the element around the rows
 * }}
 */
export function useMultiSelect({ scope, selecting, selected, onChange, onEnd, allIds, keys = true, enabled = true }) {
  const [anchor, setAnchor] = useState(null);   // the row a Shift-click range starts from
  const active = enabled && selecting;
  const live = useRef({ onEnd, active });
  useEffect(() => { live.current = { onEnd, active }; });

  useSelectionKeys({ scope: keys === true && active ? scope : null, count: selected.length, onEnd, onSelectAll: () => { if (allIds) onChange?.(allIds()); } });

  // one list selects at a time
  useEffect(() => {
    if (active && typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(STARTED_EVENT, { detail: { scope } }));
  }, [active, scope]);
  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const onStarted = (e) => { if (e.detail?.scope !== scope && live.current.active) live.current.onEnd?.(); };
    window.addEventListener(STARTED_EVENT, onStarted);
    return () => window.removeEventListener(STARTED_EVENT, onStarted);
  }, [scope]);

  const click = useCallback((event, id) => {
    if (!enabled || !onChange) return false;
    // (every selection starts fresh: nothing of the last one - its rows, its anchor - comes back)
    const next = multiSelectClick({ event, id, selected: selecting ? selected : [], selecting, anchor: selecting ? anchor : null, order: () => visibleOrder(event.currentTarget) });
    if (!next) return false;
    setAnchor(next.anchor);
    onChange(next.selected);
    return true;
  }, [enabled, onChange, selecting, selected, anchor]);

  const menuFor = useCallback((id) => {
    if (!active) return 'single';
    if (selected.includes(id)) return 'bulk';
    if (selected.length > 0) { setAnchor(id); onChange?.([id]); }
    return 'single';
  }, [active, selected, onChange]);

  const longPress = useCallback((id) => {
    if (!enabled) return null;
    if (selecting && selected.includes(id)) return 'bulk';
    setAnchor(id);
    onChange?.(selecting ? [...selected, id] : [id]);
    return null;
  }, [enabled, selecting, selected, onChange]);

  /** tick / untick one row (the keyboard's Space on the row the keys are on) */
  const toggle = useCallback((id) => {
    setAnchor(id);
    onChange?.(selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id]);
  }, [selected, onChange]);

  const scopeProps = {
    'data-select-scope': scope,
    // (while selecting, a plain click on the empty area ends it)
    onClick: (e) => { if (active && e.target === e.currentTarget) onEnd?.(); },
    ...(keys === 'own' && enabled ? { onKeyDown: (e) => { if (isSelectAllKey(e) && allIds) { e.preventDefault(); onChange?.(allIds()); } } } : {}),
  };

  return { click, menuFor, longPress, toggle, scopeProps };
}

/** A list's own selection: what useMultiSelect works over when no page keeps it. */
export function useSelectionState() {
  const [state, setState] = useState({ selecting: false, selected: [] });
  const change = useCallback((ids) => setState({ selecting: true, selected: ids }), []);
  const end = useCallback(() => setState({ selecting: false, selected: [] }), []);
  const toggleMode = useCallback(() => setState((s) => (s.selecting ? { selecting: false, selected: [] } : { selecting: true, selected: [] })), []);
  return { selecting: state.selecting, selected: state.selected, change, end, toggleMode };
}
