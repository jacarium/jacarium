import { useState, useEffect, useLayoutEffect, useRef, useContext } from 'react';
import ErrorBoundary from './common/ErrorBoundary';
import { useMobile, DrawerScopeContext } from '../contexts/MobileContext';
import MobileDrawer from './mobile/MobileDrawer';
import { useZenMode, useZenPanel } from './common/ReadingAidsSurface';
import ZenEdgeTab from './common/ZenEdgeTab';
import { useShortcutLabel } from '../shortcuts/useShortcut';
import { createPortal } from 'react-dom';
import ZenSideOverlay from './common/ZenSideOverlay';
import { useZenGoToSlot } from './common/zenGoToSlot';
import { isSettledRow, settleRows, slidePanelIn, slidePanelOut, takePanelGhost } from '../utils/panelMotion';

/** The "Show sidebar / sections" shortcut in zen (the shell raises it): the page's sidebar overlay opens or closes. */
export const ZEN_SHOW_SIDEBAR_EVENT = 'zenShowSidebar';

/**
 * ResizableSidebar - A reusable sidebar component with a resize handle on its inner edge
 *
 * The handle is a separator (role="separator", vertical, its value the width in px): the pointer drags it;
 * with the focus on it the arrow keys resize in 16 px steps and Home / End go to the least / the greatest
 * width, within the same limits as a drag. A double-click, or Enter, makes the column as wide as its widest
 * visible name needs (the names are the elements marked `data-fit-name`: src/components/common/NameText.jsx),
 * within the same limits; doing it again returns to the width before. A column with no such names (the
 * panels: AI Chat, Quick Notes, Team Chat) has nothing to fit: there it does nothing.
 *
 * In the phone layout (src/utils/mobile.js) the sidebar is not a column at
 * all: it is a drawer over the page (MobileDrawer), opened from the page
 * header, with the same content; a panel mounted inside a ForcedDrawerScope
 * (Team Chat, Notifications from "More") fills the screen instead.
 *
 * @param {object} props
 * @param {React.ReactNode | function} props.children - Sidebar content or render function that receives width
 * @param {number} props.defaultWidth - Initial width in pixels (default: 300)
 * @param {number} props.minWidth - Minimum width in pixels (default: 200)
 * @param {number} props.maxWidth - Maximum width in pixels (default: 600)
 * @param {string} props.storageKey - Unique key for localStorage persistence
 *   (a sidebar on the right keeps its own width under `<storageKey>Right`)
 * @param {'left' | 'right'} props.side - Which side of the window the sidebar
 *   sits on (default: 'left'). A right-hand sidebar is drawn after the page
 *   (flex `order-last`, so its place in the DOM - and React's state - do not
 *   change when a panel moves sides), with the handle on its left edge.
 * @param {'left' | 'right'} props.position - Position of resize handle
 *   (default: the inner edge - 'right' on the left side, 'left' on the right)
 * @param {number|null} props.canvasMinWidth - When given, the page beside the
 *   sidebars never gets narrower than this: a drag stops there, and a sidebar
 *   that is too wide for the room it has (on opening, or when the window gets
 *   smaller) is shown narrower - down to minWidth - while the width the user
 *   chose stays stored and comes back with the room. The panels (AI Chat,
 *   Quick Notes, Team Chat) and the Documents sidebar pass 480; the other
 *   pages' list sidebars pass nothing (default null) and keep their plain
 *   min / max widths. A page whose content is several panes side by side
 *   marks each with `data-canvas-pane`: the floor then holds for the
 *   narrowest pane (the editor beside a side preview), not for their sum
 * Opened beside a page that is already there, the column slides in from its edge, and closed it slides out, by
 * the shared panel motion (the Run panel's duration and easing: src/index.css, src/utils/panelMotion.js; not under
 * Reduce motion); a column that arrives with its page shows in place, and a drag of the handle is immediate.
 * @param {string} props.className - Additional CSS classes for the sidebar
 * @param {string} props.testId - data-testid of the sidebar's column
 * The column (and the zen overlays) is a reading area for the reading ruler
 * (data-ra-area): the band follows the pointer over the list and snaps to
 * the row or line under it, clipped to the column; the resize handle is a
 * control (data-ra-control), so it keeps the band where it was.
 * @param {string|null} props.zenLabel - In zen mode (Settings > Accessibility)
 *   a page's sidebar steps aside and leaves the page's main content; this
 *   label names the overlay the pull-out tab at the middle of the left
 *   window edge ("Sidebar" on every page) opens, sliding
 *   in from that edge - a click or the shortcut opens it, never a hover;
 *   Esc, a click outside or a pick closes it - so what the sidebar reaches (a report's sections,
 *   the boards, the lists) stays reachable. Default 'Sidebar'; null for no
 *   tab. The panels (those
 *   with a canvasMinWidth: AI Chat, Quick Notes, Team Chat, Notifications)
 *   hide, and come back through the right-edge pull-out tab (ZenPanelsTab)
 *   as an overlay over the page while zen stays: zenPanelId names this
 *   panel there ('aiChat' | 'draft' | 'chat' | 'notification'), zenPanelLabel
 *   is the overlay's accessible name. Esc or a click outside closes the
 *   overlay; leaving zen closes it too.
 */
/** The page beside the sidebars: the row's flex-1 column (JQLBuilder's main canvas, a page's content) next to `column`. */
function pageBeside(column) {
  const row = column?.parentElement;
  return row ? Array.from(row.children).find((el) => el !== column && el.classList.contains('flex-1')) || null : null;
}

/**
 * The page a column's floor is for: the page beside it - or, when that page has a sidebar with a floor of its
 * own (Documents inside the app's canvas, beside a panel), the page beside THAT one: the panel and the page's
 * sidebar then keep the same page (the editor) wide enough, each counting the other's width.
 */
function protectedPage(column) {
  let page = pageBeside(column);
  for (let depth = 0; page && depth < 4; depth++) {
    const inner = page.querySelector('[data-canvas-floor]');
    const innerPage = inner ? pageBeside(inner) : null;
    if (!innerPage) break;
    page = innerPage;
  }
  return page;
}

/**
 * The columns with a floor that share `page`: the ones in its row, and the ones in the rows around it - outermost
 * first; in one row, the one that opened first comes first (`data-opened`: a panel that was there keeps its
 * width when another one opens beside it).
 */
function columnsAround(page) {
  const columns = [];
  const opened = (el) => Number(el.getAttribute('data-opened')) || 0;
  for (let el = page; el && el.parentElement; el = el.parentElement) {
    if (!el.classList.contains('flex-1')) continue;
    const beside = Array.from(el.parentElement.children).filter((other) => other !== el && other.hasAttribute('data-canvas-floor'));
    columns.unshift(...beside.sort((a, b) => opened(a) - opened(b)));
  }
  return columns;
}

// the order the columns were opened in (a counter per window)
let openSequence = 0;

/**
 * What the page `column` protects can still give before it is at its floor, in rendered px (negative: what it
 * is short of); null when there is no page or nothing is laid out (0 for the page AND the column, as in a test
 * DOM: unknown, not "no room"). A page squeezed to nothing beside a laid-out column is short of its whole floor
 * at least: the columns narrow, and are measured again.
 * A page of several panes side by side (`data-canvas-pane`: the Documents split, a side preview) is measured on
 * its narrowest pane - the panes share the page's width in proportion, so the page can give that pane's spare
 * width times page / pane.
 */
function pageRoomBeside(column, floor) {
  const canvas = protectedPage(column);
  if (!canvas) return null;
  const page = canvas.clientWidth;
  if (!(page > 0)) return column.clientWidth > 0 ? -floor : null;
  const panes = Array.from(canvas.querySelectorAll('[data-canvas-pane]')).map((el) => el.clientWidth).filter((w) => w > 0);
  if (panes.length === 0) return page - floor;
  const pane = Math.min(...panes);
  return (pane - floor) * (page / pane);
}

/**
 * The widest `column` may be shown (stored px) with the page at its floor; Infinity when the page cannot be
 * measured. Several columns with a floor around one page (a panel on each side, the Documents sidebar inside)
 * share what there is, in the order of columnsAround: each takes the width chosen for it and leaves the later
 * ones their minimum - so the page's own sidebar gives way first, then the panel that opened last, then the
 * one that was there before it - and every one of them computes the
 * same shares from the same numbers, so they settle at once instead of each giving the whole shortfall back.
 */
function widthLimitOf(column, floor, scale) {
  const room = pageRoomBeside(column, floor);
  if (room == null) return Infinity;
  const columns = columnsAround(protectedPage(column));
  const num = (el, name) => Number(el.getAttribute(name)) || 0;
  let budget = room / scale + columns.reduce((sum, el) => sum + num(el, 'data-width'), 0);
  for (let i = 0; i < columns.length; i++) {
    const el = columns[i];
    const later = columns.slice(i + 1).reduce((sum, other) => sum + num(other, 'data-min-width'), 0);
    if (el === column) return budget - later;
    budget -= Math.max(num(el, 'data-min-width'), Math.min(num(el, 'data-chosen-width'), budget - later));
  }
  return Infinity;
}

/**
 * What the page can give `column` when it grows (a drag), in rendered px: the page's own spare width, and what
 * the columns that give way before this one (the later ones: the page's own sidebar for a panel) are wider than
 * their minimum - they are narrowed by the next measure. Null: the page cannot be measured (no limit known).
 */
function growRoomOf(column, floor, scale) {
  const room = pageRoomBeside(column, floor);
  if (room == null) return null;
  const columns = columnsAround(protectedPage(column));
  const num = (el, name) => Number(el.getAttribute(name)) || 0;
  const later = columns.slice(columns.indexOf(column) + 1);
  return Math.max(0, room) + later.reduce((sum, el) => sum + Math.max(0, num(el, 'data-width') - num(el, 'data-min-width')), 0) * scale;
}

/** The keyboard step of the resize handle, in stored px. */
const KEY_STEP = 16;

/**
 * How much wider `column` has to be for its widest visible name to show in full, in rendered px (0: they all
 * fit, or it has no names). The names are the elements marked `data-fit-name`; a name in parts marks each part
 * that can be cut with `data-fit-part`. "Visible" is inside the column's box: rows scrolled out of the list do
 * not count.
 */
function nameOverflowIn(column) {
  const box = column.getBoundingClientRect();
  let most = 0;
  for (const name of column.querySelectorAll('[data-fit-name]')) {
    const rect = name.getBoundingClientRect();
    if (rect.height > 0 && (rect.bottom <= box.top || rect.top >= box.bottom)) continue;
    const parts = name.querySelectorAll('[data-fit-part]');
    let over = 0;
    for (const part of (parts.length ? Array.from(parts) : [name])) over += Math.max(0, part.scrollWidth - part.clientWidth);
    if (over > most) most = over;
  }
  return most;
}

/** The widest a page sidebar's zen overlay gets (ZenSideOverlay's own default): a wide column is not a wide overlay. */
const ZEN_OVERLAY_MAX = 640;

/**
 * The interface scale (Settings > Accessibility, "Scale the interface too"): the column's stored width is in
 * unscaled px and renders at stored x scale (--ra-chrome-scale on <html>), so the drag converts pointer px into
 * stored px and the page's floor is measured on rendered px. Read from the inline property first (a test sets it
 * there), then from the computed style (the stylesheet sets it in the app).
 */
function chromeScale() {
  if (typeof document === 'undefined') return 1;
  const root = document.documentElement;
  const raw = root.style.getPropertyValue('--ra-chrome-scale') || getComputedStyle(root).getPropertyValue('--ra-chrome-scale');
  const v = parseFloat(raw);
  return Number.isFinite(v) && v > 0 ? v : 1;
}

export default function ResizableSidebar({
  children,
  defaultWidth = 300,
  minWidth = 200,
  maxWidth = 600,
  storageKey,
  side = 'left',
  position = side === 'right' ? 'left' : 'right',
  canvasMinWidth = null,
  className = '',
  testId,
  zenLabel = 'Sidebar',
  zenPanelId = null,
  overlay = false,
  motion: moves = !overlay,
  zenCloseOn
}) {
  // the width is remembered per side: `<storageKey>` on the left, `<storageKey>Right` on the right
  const widthKey = storageKey ? (side === 'right' ? `${storageKey}Right` : storageKey) : null;
  const savedWidth = (key) => {
    if (key) {
      const saved = localStorage.getItem(key);
      if (saved) {
        const parsed = parseFloat(saved);
        // Ensure saved value is within constraints
        return Math.min(Math.max(parsed, minWidth), maxWidth);
      }
    }
    return defaultWidth;
  };
  // Load saved width from localStorage or use default
  const [width, setWidth] = useState(() => savedWidth(widthKey));
  const columnRef = useRef(null);
  // moving to the other side: that side's remembered width
  const lastKeyRef = useRef(widthKey);
  useEffect(() => {
    if (lastKeyRef.current === widthKey) return;
    lastKeyRef.current = widthKey;
    setWidth(savedWidth(widthKey)); // the other side's stored width replaces this one's
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [widthKey]);

  // The width shown: the chosen (stored) one, or less when the page beside would fall under its floor - `limit` is
  // measured after layout and again when the window or the page changes size; the stored width is never overwritten
  // by it, so the chosen width is back when there is room again
  const [limit, setLimit] = useState(Infinity);
  const shown = canvasMinWidth == null ? width : Math.max(minWidth, Math.min(width, limit));

  const [opened] = useState(() => ++openSequence);   // this column's place in the order of opening
  const fitRef = useRef(null);   // the last "fit the names": { from, to } - doing it again at `to` goes back to `from`

  const [isResizing, setIsResizing] = useState(false);
  const resizeStartRef = useRef({ width: 0, x: 0 });
  const { isMobile, sidebarOpen, closeSidebar } = useMobile();
  const drawerScope = useContext(DrawerScopeContext);
  // zen mode: the sidebar steps aside; a page's sidebar can open as an overlay from its compact button
  const zen = useZenMode();
  const zenPanelShown = useZenPanel();
  // a panel in zen shows inside the "Navigation" overlay when chosen there: its content portals into the overlay's slot
  // (src/components/common/zenGoToSlot.js) at the overlay's width
  const slot = useZenGoToSlot();
  const panelInGoTo = zen && !isMobile && zenPanelId != null && zenPanelShown === zenPanelId;
  const [zenOpen, setZenOpen] = useState(false);
  if (!zen && zenOpen) setZenOpen(false);   // leaving zen closes the overlay for the next time (state adjusted during render)
  const showSidebarHint = useShortcutLabel('reading.showSidebar');
  const isPageSidebar = zen && !isMobile && zenPanelId == null && zenLabel != null;
  const zenTabRef = useRef(null);
  // the overlay closes when the page says so (zenCloseOn changes: Documents hands over the open document's id)
  const [closeKey, setCloseKey] = useState(zenCloseOn);
  if (closeKey !== zenCloseOn) { setCloseKey(zenCloseOn); if (zenOpen) setZenOpen(false); }   // state adjusted during render
  useEffect(() => {
    if (!isPageSidebar) return undefined;
    // the shortcut toggles; zen's Navigation list asks for it open ({ detail: { open: true } }: choosing Documents there)
    const onShortcut = (e) => setZenOpen((o) => (e?.detail?.open === true ? true : !o));
    window.addEventListener(ZEN_SHOW_SIDEBAR_EVENT, onShortcut);
    return () => window.removeEventListener(ZEN_SHOW_SIDEBAR_EVENT, onShortcut);
  }, [isPageSidebar]);

  // Save width to localStorage when it changes - not while zen mounts a column only for its overlay (a panel chosen in
  // "Navigation"): zen never writes the stored layout; the overlays themselves (`overlay`) keep their own keys
  useEffect(() => {
    if (widthKey && (overlay || !zen)) {
      localStorage.setItem(widthKey, width.toString());
    }
  }, [width, widthKey, overlay, zen]);

  // Too little room for the page (on opening, a smaller window, another panel opening): the limit follows the room
  const columnShown = overlay || (!isMobile && !zen);
  useLayoutEffect(() => {
    if (canvasMinWidth == null || !columnShown) return undefined;
    const column = columnRef.current;
    if (!column) return undefined;
    const measure = () => {
      if (column.hasAttribute('data-motion')) return;   // sliding in (measured before it started, at the layout it ends in)
      const next = Math.max(minWidth, widthLimitOf(column, canvasMinWidth, chromeScale()));   // from the DOM as laid out now
      setLimit((l) => (l === next || Math.abs(l - next) < 0.5 ? l : next));
    };
    measure();
    window.addEventListener('resize', measure);
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    if (observer) for (const el of new Set([column.parentElement, pageBeside(column), protectedPage(column)])) if (el) observer.observe(el);
    return () => { window.removeEventListener('resize', measure); if (observer) observer.disconnect(); };
    // (`shown`: measured again after a narrowing - a page that had no width at all is known only then)
  }, [widthKey, canvasMinWidth, minWidth, width, shown, columnShown]);

  // The column's motion (the shared panel motion: src/index.css, src/utils/panelMotion.js): opened beside a page that
  // was already there it slides in, and closed it slides out (an empty stand-in closes in its place); a column that
  // arrives with its page, or comes back from zen or the phone layout, shows in place. A drag is immediate as ever.
  const motionRef = useRef({ node: null, side, key: '', cameBack: false });
  useLayoutEffect(() => {
    const motion = motionRef.current;
    const node = moves ? columnRef.current : null;
    const before = motion.node;
    motion.node = node;
    motion.side = side;
    motion.key = widthKey || testId || side;
    if (!node) { motion.cameBack = true; return; }
    if (node === before) return;
    const row = node.parentElement;
    const shownPx = takePanelGhost(row, motion.key);   // closed a moment ago and still closing: carry on from there
    if (!motion.cameBack && isSettledRow(row)) slidePanelIn(node, shownPx);
  });
  useLayoutEffect(() => () => { const { node, side: at, key } = motionRef.current; slidePanelOut(node, at, key); }, []);
  useEffect(() => { if (columnRef.current) settleRows(columnRef.current.parentElement); });

  // Handle resize drag
  useEffect(() => {
    if (!isResizing) return;

    function handleMouseMove(e) {
      const deltaX = position === 'right'
        ? e.clientX - resizeStartRef.current.x
        : resizeStartRef.current.x - e.clientX;

      // (a pointer that has barely moved is a click or a double-click - which fits the names - not a drag yet)
      if (!resizeStartRef.current.moved && Math.abs(deltaX) < 3) return;
      resizeStartRef.current.moved = true;

      // the pointer moves in rendered px; the width is stored unscaled, so the handle tracks the pointer at any scale
      const scale = resizeStartRef.current.scale || 1;
      const newWidth = resizeStartRef.current.width + deltaX / scale;

      // Constrain width within min/max bounds, and never past the page's floor
      // (the page shrinks by what this sidebar grows, in rendered px)
      const roomForPage = resizeStartRef.current.room == null ? Infinity : resizeStartRef.current.width + resizeStartRef.current.room / scale;
      const constrainedWidth = Math.max(minWidth, Math.min(newWidth, maxWidth, roomForPage));
      fitRef.current = null;
      setWidth(constrainedWidth);
    }

    function handleMouseUp() {
      setIsResizing(false);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    }

    document.addEventListener('mousemove', handleMouseMove);
    document.addEventListener('mouseup', handleMouseUp);

    // Set cursor style while resizing
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';

    return () => {
      document.removeEventListener('mousemove', handleMouseMove);
      document.removeEventListener('mouseup', handleMouseUp);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };
  }, [isResizing, minWidth, maxWidth, position, canvasMinWidth]);

  function handleResizeStart(e) {
    setIsResizing(true);
    resizeStartRef.current = {
      width: shown,
      x: e.clientX,
      scale: chromeScale(),
      room: canvasMinWidth == null ? null : growRoomOf(columnRef.current, canvasMinWidth, chromeScale())
    };
  }

  /** A width within the limits a drag has: min / max, and the page's floor (measured now). */
  function withinLimits(next) {
    const room = canvasMinWidth == null ? null : growRoomOf(columnRef.current, canvasMinWidth, chromeScale());
    const roomForPage = room == null ? Infinity : shown + room / chromeScale();
    return Math.max(minWidth, Math.min(next, maxWidth, roomForPage));
  }

  /** Double-click, or Enter on the handle: as wide as the widest visible name needs; again: the width before. */
  function fitNames() {
    const last = fitRef.current;
    if (last && Math.abs(shown - last.to) < 1) {
      fitRef.current = null;
      setWidth(withinLimits(last.from));
      return;
    }
    const over = columnRef.current ? nameOverflowIn(columnRef.current) : 0;
    if (!(over > 0)) return;
    const to = withinLimits(Math.ceil(shown + over / chromeScale()) + 1);   // (+1: the measured widths are whole px, rounded)
    if (Math.abs(to - shown) < 1) return;
    fitRef.current = { from: shown, to };
    setWidth(to);
  }

  /** The handle with the focus: arrows resize in steps, Home / End go to the ends, Enter fits the names. */
  function handleKeyDown(e) {
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const grow = position === 'right' ? 'ArrowRight' : 'ArrowLeft';
    const shrink = position === 'right' ? 'ArrowLeft' : 'ArrowRight';
    let next = null;
    if (e.key === grow) next = shown + KEY_STEP;
    else if (e.key === shrink) next = shown - KEY_STEP;
    else if (e.key === 'Home') next = minWidth;
    else if (e.key === 'End') next = maxWidth;
    else if (e.key === 'Enter') { e.preventDefault(); fitNames(); return; }
    if (next == null) return;
    e.preventDefault();
    e.stopPropagation();
    fitRef.current = null;
    setWidth(withinLimits(next));
  }

  if (isMobile && !overlay) {
    const forced = !!drawerScope?.forced;
    const drawerWidth = forced ? (typeof window !== 'undefined' ? window.innerWidth : 390) : 324;
    return (
      <MobileDrawer open={forced || sidebarOpen} onClose={forced ? (drawerScope.onBack || (() => {})) : closeSidebar} full={forced}>
        {typeof children === 'function' ? children(drawerWidth) : children}
      </MobileDrawer>
    );
  }

  if (!overlay && zen && !isMobile && zenPanelId != null) {
    // a panel in zen: inside the "Navigation" overlay when chosen there, otherwise nothing - the column waits for zen to end
    if (!panelInGoTo || !slot.el) return null;
    return createPortal(<ErrorBoundary scope="popup" label="This panel">{typeof children === 'function' ? children(slot.width) : children}</ErrorBoundary>, slot.el);
  }
  if (!overlay && zen && !isMobile) {
    if (zenLabel == null) return null;
    // the page's sidebar in zen: a left-edge pull-out tab opening it as the shared zen side overlay - resizable from its
    // inner edge with its own remembered width (never the column's), sliding by the shared panel motion; a click on the tab or the shortcut opens
    // it (never a hover), the focus moves in; Esc, an outside click or a pick closes it. A temporary view: the column's
    // state is untouched.
    return (
      <>
        <ZenEdgeTab side="left" label="Show sidebar" chip="Sidebar" hint={showSidebarHint} expanded={zenOpen} haspopup="dialog" controls="zen-sidebar-overlay" onOpen={() => setZenOpen((o) => !o)} testId="zen-sidebar-button" buttonRef={zenTabRef} />
        <ZenSideOverlay side="left" label={zenLabel} open={zenOpen} onClose={(how) => { setZenOpen(false); if (how === 'escape' && zenTabRef.current) zenTabRef.current.focus(); }} storageKey={storageKey ? `${storageKey}.zen` : undefined} defaultWidth={Math.min(width, ZEN_OVERLAY_MAX)} minWidth={minWidth} maxWidth={Math.min(maxWidth, ZEN_OVERLAY_MAX)} testId="zen-sidebar-overlay" className={className}>
          {children}
        </ZenSideOverlay>
      </>
    );
  }

  return (
    <>
      {/* Backdrop during resize to prevent interference */}
      {isResizing && (
        <div
          className="fixed inset-0"
          style={{
            zIndex: 2147483646,
            cursor: 'col-resize'
          }}
        />
      )}

      <div
        ref={columnRef}
        className={`shrink-0 relative ${side === 'right' ? 'order-last sc-slide-in-right' : 'sc-slide-in-left'} ${className}`}
        style={{ width: `calc(${shown}px * var(--ra-chrome-scale, 1))` }}   /* the width in unscaled px, times the interface scale (Settings > Accessibility) */
        data-width={shown}
        data-chosen-width={canvasMinWidth == null ? undefined : width}
        data-min-width={canvasMinWidth == null ? undefined : minWidth}
        data-canvas-floor={canvasMinWidth == null ? undefined : canvasMinWidth}
        data-opened={canvasMinWidth == null ? undefined : opened}
        data-testid={testId}
        data-side={side}
        data-ra-area
      >
        {/* Sidebar content */}
        {typeof children === 'function' ? children(shown) : children}

        {/* Resize handle: a separator - the pointer drags it, the keyboard moves it (arrows, Home / End), a
            double-click or Enter fits the widest visible name */}
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize sidebar"
          aria-valuenow={Math.round(shown)}
          aria-valuemin={minWidth}
          aria-valuemax={maxWidth}
          tabIndex={0}
          onMouseDown={handleResizeStart}
          onDoubleClick={fitNames}
          onKeyDown={handleKeyDown}
          onContextMenu={(e) => e.preventDefault()}
          data-ra-control
          className={`absolute top-0 bottom-0 cursor-col-resize hover:border-os-blue focus-visible:border-os-blue focus-visible:ring-2 focus-visible:ring-os-blue/40 outline-hidden transition-colors select-none ${
 position ==='right'?'right-0 border-r':'left-0 border-l'
 } border-os-border`}
          style={{
            zIndex: isResizing ? 2147483647 : 10,
            userSelect: 'none',
            WebkitUserSelect: 'none',
            MozUserSelect: 'none',
            msUserSelect: 'none'
          }}
        />
      </div>
    </>
  );
}
