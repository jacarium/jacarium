/**
 * A long press on a touch screen (a finger held on a row for half a second without moving): the phone's way to
 * start selecting, where there is no Cmd / Ctrl-click.
 *
 *   const press = useLongPress(onLongPress);
 *   <div {...press} />
 *
 * Only touch and pen pointers count (a mouse has its buttons). The press is given up when the finger moves
 * (a scroll), lifts or leaves. After a long press the click that the lift produces is swallowed, and so is the
 * context-menu event some phones send for the same press, so the row is not also opened.
 */
import { useCallback, useEffect, useMemo, useRef } from 'react';

export const LONG_PRESS_MS = 500;
const MOVE_TOLERANCE = 10;

export function useLongPress(onLongPress, { delay = LONG_PRESS_MS } = {}) {
  const state = useRef({ timer: null, x: 0, y: 0, firedAt: 0 });
  const callback = useRef(onLongPress);
  useEffect(() => { callback.current = onLongPress; }, [onLongPress]);
  useEffect(() => { const s = state.current; return () => { if (s.timer) clearTimeout(s.timer); }; }, []);

  const cancel = useCallback(() => { const s = state.current; if (s.timer) { clearTimeout(s.timer); s.timer = null; } }, []);
  const onPointerDown = useCallback((e) => {
    if (e.pointerType !== 'touch' && e.pointerType !== 'pen') return;
    const s = state.current;
    cancel();
    s.x = e.clientX; s.y = e.clientY;
    const point = { clientX: e.clientX, clientY: e.clientY, currentTarget: e.currentTarget, target: e.target, longPress: true, preventDefault() {}, stopPropagation() {} };
    s.timer = setTimeout(() => { s.timer = null; s.firedAt = Date.now(); callback.current?.(point); }, delay);
  }, [cancel, delay]);
  const onPointerMove = useCallback((e) => {
    const s = state.current;
    if (s.timer && (Math.abs(e.clientX - s.x) > MOVE_TOLERANCE || Math.abs(e.clientY - s.y) > MOVE_TOLERANCE)) cancel();
  }, [cancel]);
  // (the click and the context-menu event of the same press, within a second of it)
  const swallow = useCallback((e) => {
    if (Date.now() - state.current.firedAt < 1000) { e.preventDefault(); e.stopPropagation(); if (e.type === 'click') state.current.firedAt = 0; }
  }, []);
  return useMemo(() => ({
    onPointerDown, onPointerMove, onPointerUp: cancel, onPointerCancel: cancel, onPointerLeave: cancel,
    onClickCapture: swallow, onContextMenuCapture: swallow,
  }), [onPointerDown, onPointerMove, cancel, swallow]);
}
