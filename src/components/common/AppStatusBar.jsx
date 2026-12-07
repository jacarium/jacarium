import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import ErrorBoundary from './ErrorBoundary';
import DebugStatusBar from './DebugStatusBar';
import ConnectionIndicator from './ConnectionIndicator';
import HomeServerVersionNotice, { useHomeServerVersionNotice } from './HomeServerVersionNotice';
import ZenBadge from './ZenBadge';
import SelectionStatusItem from './SelectionStatusItem';
import FilesWatchNoticeItem from './FilesWatchNotice';
import { useZenMode } from './ReadingAidsSurface';
import { useIsMobile } from '../../hooks/useIsMobile';
import { setStatusBarItemsSlot, useStatusBarLibrary, useStatusBarPlace } from './statusBarSlot';

/**
 * The app's status bar: ONE bar per window, under the content of the page
 * that is showing - on every page of the main shell and in each standalone
 * window. It is mounted once (App.jsx, AppFrame) and never again.
 *
 *   where  under the page's CONTENT COLUMN only. A page renders that column
 *          as a ContentShell (ContentShell.jsx), which ends with the bar's
 *          place; this component moves its one element into the place that
 *          is showing. So the bar starts where the content starts (right of
 *          the rail and the page's sidebar) and ends where it ends (left of a
 *          panel on the right, of the docked theme editor); sidebars and
 *          panels run the full height beside it; resizing or folding one
 *          moves the bar's edges with the content. Two panes (a split, a side
 *          preview) are one content column: the bar spans under both. It is
 *          in the page's flow - it never lies over anything.
 *   right  the app's indicators, the same on every page: the Files watch
 *          warning (only while the folder cannot be watched because a limit
 *          of the system is used up; a click opens a small panel with the
 *          numbers and the fix - FilesWatchNotice.jsx), the home-server
 *          version item (only while the app and its home server differ; a
 *          click opens the notice above the bar - open by itself while
 *          synchronisation is paused), the debug line (FPS / CPU / memory,
 *          Settings > General), the Zen label and the connection indicator
 *          (src/components/common/ConnectionIndicator.jsx). They live here
 *          and nowhere else, and because the bar's element is moved, not
 *          rebuilt, they are not remounted when the page changes.
 *   left   the page's own items, through <StatusBarItems> (StatusBarItems.jsx).
 *          Documents shows the editor's line (Ln, Col, the language, the
 *          encoding, "N files changed outside Jacarium"); the other pages
 *          nothing yet. Before them, the bar's own: "3 selected · Esc to
 *          cancel" while a list of the page is selecting several rows
 *          (SelectionStatusItem.jsx) - on every page with such a list.
 *
 * Zen mode: the page's chrome steps aside; THIS bar stays, whole - the same
 * element, the same items on the left (the editor's line, the interpreter,
 * the Run panel's toggle: code can be run from zen) and the same indicators
 * on the right - so nothing jumps when zen comes or goes. Zen itself is one
 * more item on the right, beside the connection indicator and only while zen
 * is on: "Zen - Esc to leave" (ZenBadge), the way out of zen and where its
 * shortcuts are said. There is no other zen bar, strip or floating label.
 *
 * The phone layout has no bar: its bottom edge is the navigation bar, and the
 * indicators stay where the phone's chrome has always shown them - a small
 * badge right above that bar (src/mobile.css positions `.sc-status-corner`,
 * and hides it under a drawer, a sheet or a dialog). The same components, in
 * the phone's place.
 *
 * It is a labelled region; its text follows the Interface text size (rem) and
 * the theme's tokens.
 */
/**
 * The home-server version notice as an item of the bar: a short label while there is a notice (the desktop app
 * and its home server differ), opening the notice itself - the same component, with its text, its download link
 * and its dismiss - in a small panel above the bar. While the versions' protocols differ synchronisation is
 * paused: the panel is open by itself then (it is an alert), and the item folds it away.
 */
function VersionNoticeItem() {
  const notice = useHomeServerVersionNotice();
  const [open, setOpen] = useState(null);   // null: as the notice asks (open while paused)
  if (!notice) return null;
  const shown = open == null ? notice.paused : open;
  const label = notice.paused ? 'Update required' : 'Versions differ';
  return (
    <div className="relative flex items-center" data-testid="status-bar-version">
      <button
        type="button"
        onClick={() => setOpen(!shown)}
        aria-expanded={shown}
        aria-controls="status-bar-version-notice"
        title={notice.check.title}
        className={`flex items-center gap-1 px-1.5 py-0.5 rounded-sm whitespace-nowrap hover:bg-os-card-secondary focus:outline-hidden focus-visible:ring-2 focus-visible:ring-os-blue/40 ${notice.paused ? 'text-(--chart-bad)' : 'text-(--chart-warn)'}`}
      >
        <span>{label}</span>
      </button>
      {shown && (
        <div id="status-bar-version-notice" className="absolute bottom-full right-0 mb-1 z-50 w-max max-w-[min(28rem,calc(100vw-1rem))]">
          <HomeServerVersionNotice />
        </div>
      )}
    </div>
  );
}

// The bar's own element: made once per window, moved into the place of the content shell that is showing.
let barHost = null;
function getBarHost() {
  if (typeof document === 'undefined') return null;
  if (!barHost) { barHost = document.createElement('div'); barHost.className = 'sc-status-bar-host'; }
  return barHost;
}

export default function AppStatusBar() {
  const isMobile = useIsMobile();
  const zen = useZenMode();
  const library = useStatusBarLibrary();
  const place = useStatusBarPlace();
  const itemsRef = useRef(null);
  const host = getBarHost();

  // the bar goes under the content that is showing (the newest content shell's place); no place: not shown
  useLayoutEffect(() => {
    const el = getBarHost();
    if (!el) return undefined;
    if (isMobile || !place) { el.remove(); setStatusBarItemsSlot(null); return undefined; }
    place.appendChild(el);
    setStatusBarItemsSlot(itemsRef.current);
    return undefined;
  }, [place, isMobile]);
  useEffect(() => () => { const el = getBarHost(); if (el) el.remove(); setStatusBarItemsSlot(null); }, []);

  if (isMobile) {
    return (
      <div data-testid="status-corner" className="sc-status-corner fixed bottom-2 right-2 z-40 pointer-events-none flex items-center gap-2">
        <HomeServerVersionNotice />
        <DebugStatusBar />
        <ZenBadge />
        <ConnectionIndicator library={library} />
      </div>
    );
  }
  if (!host) return null;

  return createPortal(
    <ErrorBoundary scope="popup" label="The status bar">
      <div
        role="region"
        aria-label="Status bar"
        data-testid="app-status-bar"
        data-zen={zen ? 'true' : undefined}
        className="sc-status-bar relative flex items-center justify-between gap-3 px-3 min-h-7 border-t border-os-border bg-os-card text-xs text-os-text-secondary select-none"
      >
        {/* (relative: the bar is the containing block of what is positioned inside it - the screen-reader-only
            live regions, the version notice - so a narrow window clips them with the content, never widens the page) */}
        {/* the page's items (when the bar is too narrow for everything they are cut: the indicators always stay whole) */}
        <div className="sc-status-bar-items flex flex-1 items-center gap-3 min-w-0 overflow-hidden" data-testid="status-bar-items">
          {/* a list of the page is selecting: "3 selected · Esc to cancel", first - the same item on every page */}
          <SelectionStatusItem />
          {/* (contents: the page's items are laid out as this row's own) */}
          <div ref={itemsRef} className="contents" data-testid="status-bar-page-items" />
        </div>
        <div className="sc-status-bar-indicators flex items-center gap-1 shrink-0" data-testid="status-bar-indicators">
          {/* only while a limit of the system keeps the Files folder from being watched (FilesWatchNotice.jsx) */}
          <FilesWatchNoticeItem />
          <VersionNoticeItem />
          <DebugStatusBar />
          <ZenBadge />
          <ConnectionIndicator library={library} />
        </div>
      </div>
    </ErrorBoundary>,
    host,
  );
}
