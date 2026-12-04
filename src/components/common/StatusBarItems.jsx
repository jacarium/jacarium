import { createPortal } from 'react-dom';
import ErrorBoundary from './ErrorBoundary';
import { useStatusBarItemsSlot } from './statusBarSlot';

/**
 * A page's items at the left of the app's status bar (AppStatusBar.jsx):
 *
 *   <StatusBarItems>
 *     <span>Ln 7, Col 29</span>
 *     <span>Markdown</span>
 *   </StatusBarItems>
 *
 * They show while the page is mounted and go with it. Each item is a plain
 * inline element (the bar gives the text size, the colour and the gap); an
 * item that must never shrink takes `shrink-0`, one that may be cut takes
 * `min-w-0 truncate`. Where there is no bar (the phone layout) nothing is
 * rendered.
 */
export default function StatusBarItems({ children }) {
  const slot = useStatusBarItemsSlot();
  if (!slot) return null;
  return createPortal(<ErrorBoundary scope="popup" label="The status bar">{children}</ErrorBoundary>, slot);
}
