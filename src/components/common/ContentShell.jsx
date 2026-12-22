import { useEffect, useLayoutEffect, useRef } from 'react';
import { registerStatusBarPlace } from './statusBarSlot';
import { settleRows } from '../../utils/panelMotion';

/**
 * A page's content column: its content, and under it the place of the app's status bar.
 *
 * Every page lays itself out as a row - its sidebar, its content column, perhaps a panel - and the status bar
 * belongs under the CONTENT only: it starts where the content starts (right of the rail and of the page's
 * sidebar) and ends where the content ends (left of any panel on the right); the sidebars and panels run the
 * full height beside it. So the bar is part of each page's content layout: the page renders its content column
 * as a ContentShell,
 *
 *   <ContentShell className="flex-1 flex flex-col overflow-hidden">
 *     ...the content, exactly as the children of the column it replaces...
 *   </ContentShell>
 *
 * which is that column (one element, a flex column - the children lay out as they did) with one more row at
 * its bottom: the bar's place. The bar itself is ONE per window (AppStatusBar.jsx): its element is moved into
 * the place of whichever shell is showing, so the indicators in it are never remounted when the page changes -
 * and it follows the content's width by itself when a sidebar is resized, folded or a panel opens.
 *
 * Two panes side by side (the Documents split, a side preview, the Workflow split) are one content column: the
 * bar spans under both.
 *
 * @param {string} className  the column's classes (it must be a flex column: `flex flex-col`)
 */
export default function ContentShell({ className = '', children, ...props }) {
  return (
    <div className={`sc-content-shell ${className}`} {...props}>
      {children}
      <StatusBarPlace />
    </div>
  );
}

/** Where the window's status bar goes while this content column is shown (AppStatusBar moves itself in). */
function StatusBarPlace() {
  const ref = useRef(null);
  useLayoutEffect(() => registerStatusBarPlace(ref.current), []);
  // the rows around this content column have been on screen from here on: a sidebar or a panel opened in one of
  // them slides in (src/utils/panelMotion.js); one that arrived in this same commit showed in place
  useEffect(() => { settleRows(ref.current); }, []);
  return <div ref={ref} className="sc-status-bar-place shrink-0 min-w-0" data-testid="status-bar-place" />;
}
