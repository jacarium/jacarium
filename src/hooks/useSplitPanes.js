import { useSyncExternalStore } from 'react';
import { PHONE_WIDTH_QUERY } from '../utils/mobile';
import { useMobile } from '../contexts/MobileContext';

function subscribe(onChange) {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return () => {};
  let list;
  try { list = window.matchMedia(PHONE_WIDTH_QUERY); } catch { return () => {}; }
  if (typeof list.addEventListener === 'function') list.addEventListener('change', onChange);
  else if (typeof list.addListener === 'function') list.addListener(onChange);
  return () => {
    if (typeof list.removeEventListener === 'function') list.removeEventListener('change', onChange);
    else if (typeof list.removeListener === 'function') list.removeListener(onChange);
  };
}
function read() {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  try { return window.matchMedia(PHONE_WIDTH_QUERY).matches === true; } catch { return false; }
}

/** Is the window at most a phone's width (src/utils/mobile.js PHONE_WIDTH_QUERY, Tailwind's md line), whatever the pointer? Live. */
export function useNarrowWindow() {
  return useSyncExternalStore(subscribe, read, () => false);
}

/**
 * Can a second pane be opened beside the first? Not in the phone layout (one page, one header, no tab strip) and
 * not in a window narrower than the md line, where two panes would each be too narrow to read: the actions that
 * open something in the other pane are not offered there.
 */
export function useSplitPanesAvailable() {
  const { isMobile } = useMobile();
  const narrow = useNarrowWindow();
  return !isMobile && !narrow;
}
