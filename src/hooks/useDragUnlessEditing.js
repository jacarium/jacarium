/**
 * A draggable row is not draggable while a text field inside it is being
 * edited (an inline rename): the browser's drag-and-drop starts from any
 * press-and-move inside a `draggable` element, so a drag across the name to
 * select part of it dragged the row instead - and in Safari / WebKit a
 * draggable ancestor makes selecting text in a field inside it fail
 * altogether, whatever the handlers do. So the attribute itself is off while
 * the field has the focus or is being pressed, not just the handlers:
 *
 *   const drag = useDragUnlessEditing(draggable);
 *   <div draggable={drag.draggable} {...drag.handlers} ...>
 *
 * - `draggable` is false from the moment a text field in the row takes the
 *   focus (an inline rename mounts focused) or is pressed (mouse, touch, pen),
 *   and true again when the press lands elsewhere in the row or the field is
 *   gone (Enter, Escape, blur - a field removed while focused fires no blur,
 *   so the row is watched while a field is edited, and the state is read
 *   again on key up and on every press);
 * - a drag that starts from a text field all the same is cancelled
 *   (`dragstart` prevented, never reaching the row's own handler), so no
 *   drag payload is set and no drop indicator shows.
 *
 * The handlers are capture-phase and only observe (nothing but that
 * dragstart is prevented): a caller's own handlers for the bubbling events
 * are untouched. The shared sidebar row (ListRow) uses it, so every list
 * built on it has the behaviour; a draggable element drawn elsewhere (the
 * Kanban column header) uses the hook the same way.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

const TEXT_INPUT_TYPES = new Set(['', 'text', 'search', 'url', 'tel', 'email', 'password', 'number']);

/** A field the user types and selects text in: a text-like input, a textarea, an editable element. */
export function isTextField(el) {
  if (!el || el.nodeType !== 1) return false;
  const tag = el.tagName;
  if (tag === 'TEXTAREA') return true;
  if (tag === 'INPUT') return TEXT_INPUT_TYPES.has((el.getAttribute('type') || '').toLowerCase());
  return el.isContentEditable === true;
}

/** The text field `target` is, or is inside of (an editable element's child), within `root`; null when none. */
export function textFieldAt(target, root) {
  for (let el = target && target.nodeType === 1 ? target : (target ? target.parentElement : null); el && el !== root; el = el.parentElement) {
    if (isTextField(el)) return el;
  }
  return null;
}

export function useDragUnlessEditing(draggable) {
  const [editing, setEditing] = useState(false);
  const rowRef = useRef(null);
  const focusedField = (row) => { const a = row.ownerDocument.activeElement; return !!a && a !== row && row.contains(a) && !!textFieldAt(a, row); };
  // while editing, watch the row: the rename ends by removing its field (Enter, Escape, a save), and a field
  // removed while it has the focus fires neither blur nor a key up that reaches the row
  useEffect(() => {
    const row = rowRef.current;
    if (!editing || !row || typeof MutationObserver !== 'function') return undefined;
    const observer = new MutationObserver(() => { if (!focusedField(row)) setEditing(false); });
    observer.observe(row, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [editing]);
  // from the press: a press on a text field turns dragging off before the gesture can become a drag; a press
  // anywhere else in the row turns it back on (React commits this before the browser's next event)
  const fromPress = useCallback((e) => { rowRef.current = e.currentTarget; setEditing(!!textFieldAt(e.target, e.currentTarget)); }, []);
  // from the focus: is the focused element a text field inside this row? (read when the focus moves and on key up -
  // Enter and Escape end a rename by removing the field, which fires no blur)
  const fromFocus = useCallback((e) => {
    const row = e.currentTarget;
    rowRef.current = row;
    const read = () => setEditing(focusedField(row));
    if (e.type === 'blur' || e.type === 'keyup') { const w = row.ownerDocument.defaultView; (w && w.requestAnimationFrame ? w.requestAnimationFrame.bind(w) : setTimeout)(read); } else read();
  }, []);
  const stopDrag = useCallback((e) => {
    if (!textFieldAt(e.target, e.currentTarget)) return;
    e.preventDefault();
    e.stopPropagation();
  }, []);
  const handlers = useMemo(() => ({
    onPointerDownCapture: fromPress,
    onMouseDownCapture: fromPress,
    onTouchStartCapture: fromPress,
    onFocusCapture: fromFocus,
    onBlurCapture: fromFocus,
    onKeyUpCapture: fromFocus,
    onDragStartCapture: stopDrag,
  }), [fromPress, fromFocus, stopDrag]);
  return { draggable: !!draggable && !editing, editing, handlers };
}
