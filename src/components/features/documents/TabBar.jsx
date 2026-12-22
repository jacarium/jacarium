import { ChevronDown, Folder, Volume2, VolumeX, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import ErrorBoundary from '../../common/ErrorBoundary';
import { useMobile } from '../../../contexts/MobileContext';
import MobilePageHeader from '../../mobile/MobilePageHeader';
import { useCloseDrawerOn } from '../../../hooks/useCloseDrawerOn';
import useWheelScrollsStrip from '../../../hooks/useWheelScrollsStrip';
import { usePopupPosition } from '../../../hooks/usePopupPosition.js';
import { isFsId, fsPathOf, folderOf, folderLabel } from '../../../storage/fsLibrary';
import { useFsLibrary } from '../../../hooks/useFsLibrary';
import { middleEllipsis } from '../../../utils/middleEllipsis';
import { SHEET_ICON as SheetIcon } from '../../../utils/fileTypeIcons';

/**
 * TabBar - Document tabs component
 *
 * Features:
 * - Multiple open tabs
 * - Active tab highlighting
 * - Close button on each tab
 * - Click to switch tabs
 * - Drag and drop to reorder tabs
 * - Drag tabs between panes
 * - The strip scrolls inside itself (never widens the page) and keeps the
 *   active tab in view; an "N open" menu lists every tab once the strip
 *   overflows - beside the strip on a narrow desktop window (its panel in a
 *   portal, placed under the button: the editor column clips its overflow,
 *   so an in-place panel was cut where it reached over the sidebar), in the
 *   header's right slot on phones; square corners, like the tabs
 * - On phones (max-md) tabs truncate to a fixed width and the close button
 *   is always visible with a 32px touch target
 * - In the phone layout (src/utils/mobile.js) there is no strip at all: the
 *   bar becomes the page header (MobilePageHeader) naming the active tab,
 *   with the "N open" menu in its right slot and the sidebar button on the
 *   left; `pageTitle` is what the header says while nothing is open
 * - A tab with `previewOf` (a document id) is that document's side preview
 *   (src/utils/sidePreview.js): told apart by its "Preview" line under the
 *   title and its "Preview of ..." tooltip - no icon (the eye is the
 *   toolbar's Preview button and nothing else) - and not draggable: it
 *   belongs to the pane opposite its document
 */
export default function TabBar({
  tabs = [],
  activeTabId,
  onTabClick,
  onTabClose,
  onTabReorder,
  onTabDrop,
  onTabContextMenu,
  paneId = 'left',
  className = '',
  pageTitle = '',
  // ids of tabs whose document cannot be opened now (a file whose folder is not found, or that was moved to
  // the trash): the tab stays, struck through and named unavailable
  unavailableTabIds = null,
  dirtyTabIds = null,        // files with unsaved edits: the "M" before the name (the Files tree's marker)
  modifiedTabIds = null,     // files changed outside Jacarium and not seen yet: the same "M"
  conflictTabIds = null,     // files with both
  audioTabs = null,          // audio tabs that are playing now: { [id]: 'playing' | 'muted' } (the speaker on the tab)
  sheetTabIds = null,        // tabs that are sheets: the sheet icon before the name, in the tab's own colours
}) {
  const { isMobile } = useMobile();
  // The line under a tab's title. A note: its category, as ever. A file of the File System library (its id is
  // its path): the folder it is in ('Runbooks/'; the library folder's own name for a file at its top), so tabs
  // of both libraries sit side by side and each says where it lives.
  const fileRootName = useFsLibrary().name;
  // (a deep folder is shortened in the middle - the tab never grows with the path; the whole path is the tooltip)
  const tabFolder = (tab) => folderLabel(folderOf(fsPathOf(tab.id)), fileRootName);
  // (a sheet of the database says so after its category: "Kubernetes · Sheet"; a .jsheet file's name says it already)
  const tabSubtitle = (tab) => (isFsId(tab.id) ? middleEllipsis(tabFolder(tab), 28) : sheetTabIds?.has(tab.id) ? `${tab.category ? `${tab.category} · ` : ''}Sheet` : tab.category);
  // choosing another item from the drawer changes the active tab: the drawer closes
  useCloseDrawerOn(activeTabId);
  const [draggedTab, setDraggedTab] = useState(null);
  const [dragOverIndex, setDragOverIndex] = useState(null);
  const [dragOverEnd, setDragOverEnd] = useState(false);
  const [overflowing, setOverflowing] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const stripRef = useRef(null);
  // a plain mouse wheel scrolls the strip sideways (desktop strip only; the phone header has no strip)
  useWheelScrollsStrip(stripRef, [isMobile]);
  const menuRef = useRef(null);
  const panelRef = useRef(null);
  // where the desktop panel goes: under the "N open" button, right-aligned to it
  const [menuPos, setMenuPos] = useState({ top: 0, right: 0 });

  // Keep the active tab visible: only the strip scrolls, never the page.
  useEffect(() => {
    const strip = stripRef.current;
    if (!strip || activeTabId == null) return;
    // CSS.escape is missing in some embedding environments (jsdom); the ids
    // are numbers or UUIDs, so escaping the two attribute delimiters is enough
    const id = String(activeTabId);
    const escaped = typeof CSS !== 'undefined' && typeof CSS.escape === 'function' ? CSS.escape(id) : id.replace(/["\\]/g, '\\$&');
    const tab = strip.querySelector(`[data-tab-id="${escaped}"]`);
    if (!tab) return;
    const left = tab.offsetLeft;
    const right = left + tab.offsetWidth;
    if (left < strip.scrollLeft) {
      strip.scrollLeft = left;
    } else if (right > strip.scrollLeft + strip.clientWidth) {
      strip.scrollLeft = right - strip.clientWidth;
    }
  }, [activeTabId, tabs.length]);

  // The "N open" menu only appears when the tabs do not all fit.
  useEffect(() => {
    const strip = stripRef.current;
    if (!strip) return undefined;
    const measure = () => setOverflowing(strip.scrollWidth > strip.clientWidth + 1);
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(strip);
    return () => observer.disconnect();
  }, [tabs]);

  // the desktop panel is portalled to the body: its first paint hangs under the button, right-aligned (menuPos);
  // the shared popup placement then keeps it there - or above the button in a short window, capped and scrolling
  // when neither fits - through resizes of the window and the sidebar (src/hooks/usePopupPosition.js)
  useEffect(() => {
    if (!menuOpen || isMobile) return undefined;
    const button = menuRef.current?.querySelector('[data-testid="tabs-overflow"]');
    if (!button) return undefined;
    const rect = button.getBoundingClientRect();
    setMenuPos({ top: rect.bottom + 1, right: Math.max(0, window.innerWidth - rect.right) });
    return undefined;
  }, [menuOpen, isMobile]);
  usePopupPosition(panelRef, {
    open: menuOpen && !isMobile,
    anchor: () => { const button = menuRef.current?.querySelector('[data-testid="tabs-overflow"]'); return button ? button.getBoundingClientRect() : null; },
    deps: [tabs.length],
    side: 'below', align: 'end', gap: 1, margin: 0,   // flush with the window's edge, like the strip it hangs from
  });

  useEffect(() => {
    if (!menuOpen) return undefined;
    const onPointerDown = (e) => {
      const inside = (menuRef.current && menuRef.current.contains(e.target)) || (panelRef.current && panelRef.current.contains(e.target));
      if (!inside) setMenuOpen(false);
    };
    const onKeyDown = (e) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('touchstart', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('touchstart', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [menuOpen]);

  if (tabs.length === 0) {
    return isMobile ? <MobilePageHeader title={pageTitle} /> : null;
  }

  const handleDragStart = (tab, index, e) => {
    setDraggedTab({ tab, index, paneId });
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', JSON.stringify({ tabId: tab.id, fromPane: paneId }));
  };

  const handleDragEnd = () => {
    setDraggedTab(null);
    setDragOverIndex(null);
    setDragOverEnd(false);
  };

  const handleDragOver = (index, e) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    setDragOverIndex(index);
    setDragOverEnd(false);
  };

  const handleDragLeave = (e) => {
    // Only clear if we're actually leaving the element, not just moving to a child
    if (!e.currentTarget.contains(e.relatedTarget)) {
      setDragOverIndex(null);
    }
  };

  const handleEndZoneDragOver = (e) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    setDragOverEnd(true);
    setDragOverIndex(null);
  };

  const handleEndZoneDragLeave = (e) => {
    // Only clear if we're actually leaving the element, not just moving to a child
    if (!e.currentTarget.contains(e.relatedTarget)) {
      setDragOverEnd(false);
    }
  };

  const handleEndZoneDrop = (e) => {
    e.preventDefault();
    e.stopPropagation();
    setDragOverEnd(false);

    try {
      const data = JSON.parse(e.dataTransfer.getData('text/plain'));
      const { tabId, fromPane } = data;

      if (fromPane === paneId) {
        // Same pane - reorder to end
        if (onTabReorder) {
          const draggedIndex = tabs.findIndex(t => t.id === tabId);
          if (draggedIndex !== -1 && draggedIndex !== tabs.length - 1) {
            onTabReorder(draggedIndex, tabs.length - 1);
          }
        }
      } else {
        // Different pane - move tab to end
        if (onTabDrop) {
          onTabDrop(tabId, fromPane, tabs.length);
        }
      }
    } catch (error) {
      console.error('Failed to handle tab drop at end:', error);
    }

    setDraggedTab(null);
  };

  const handleDrop = (targetIndex, e) => {
    e.preventDefault();
    e.stopPropagation();
    setDragOverIndex(null);

    try {
      const data = JSON.parse(e.dataTransfer.getData('text/plain'));
      const { tabId, fromPane } = data;

      if (fromPane === paneId) {
        // Same pane - reorder
        if (onTabReorder) {
          const draggedIndex = tabs.findIndex(t => t.id === tabId);
          if (draggedIndex !== -1 && draggedIndex !== targetIndex) {
            onTabReorder(draggedIndex, targetIndex);
          }
        }
      } else {
        // Different pane - move tab
        if (onTabDrop) {
          onTabDrop(tabId, fromPane, targetIndex);
        }
      }
    } catch (error) {
      console.error('Failed to handle tab drop:', error);
    }

    setDraggedTab(null);
  };

  const activeEdge = (tab) => (tab.inCloud === true
    ? 'border-l-purple-600'
    : paneId === 'right' ? 'border-l-green-600' : 'border-l-os-blue');

  // The "N open" menu: every tab, the active one marked, each closable.
  // On the desktop it appears beside the strip once the tabs overflow; on a
  // phone it is the header's right slot.
  // the panel's rows: every tab, the active one marked, each closable (square, like the tabs)
  const menuRows = (
    <>
      {tabs.map((tab) => {
        const isActive = activeTabId === tab.id;
        return (
          <div key={tab.id} role="none" className="flex items-stretch">
            <button
              type="button"
              role="menuitem"
              data-testid="tabs-overflow-item"
              onClick={() => {
                setMenuOpen(false);
                onTabClick(tab);
              }}
              className={`flex-1 min-w-0 text-left px-3 py-2 hover:bg-os-card-secondary transition-colors border-l-2 rounded-none ${isActive ?`${activeEdge(tab)} text-os-text-primary`:'border-l-transparent text-os-text-secondary'}`}
            >
              <span className="block text-sm font-medium truncate">{tab.title || 'Untitled'}</span>
              {tabSubtitle(tab) && (
                <span className="block text-xs text-os-text-muted truncate">{tabSubtitle(tab)}</span>
              )}
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onTabClose(tab.id);
              }}
              className="shrink-0 min-w-8 flex items-center justify-center px-2 text-os-text-muted hover:text-os-text-primary hover:bg-os-card-secondary transition-colors rounded-none"
              title="Close tab"
              aria-label={`Close ${tab.title || 'Untitled'}`}
            >
              <X size={14} />
            </button>
          </div>
        );
      })}
    </>
  );

  const openTabsMenu = (
    <div ref={menuRef} className={`relative shrink-0 flex ${isMobile ? '' : 'bg-os-card border-b border-l border-os-border md:hidden'}`}>
      <button
        type="button"
        data-testid="tabs-overflow"
        onClick={() => setMenuOpen((open) => !open)}
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        className={isMobile
          ? 'flex items-center gap-1 h-10 px-2 text-[0.8125rem] text-os-text-secondary whitespace-nowrap'
          : 'flex items-center gap-1 px-2 min-w-8 min-h-8 text-xs text-os-text-secondary hover:bg-os-card-secondary transition-colors whitespace-nowrap rounded-none'}
        title="All open documents"
      >
        <span>{tabs.length} open</span>
        <ChevronDown size={14} />
      </button>
      {menuOpen && (isMobile ? (
        <div
          role="menu"
          data-testid="tabs-overflow-menu"
          className="absolute right-0 top-full z-50 mt-px min-w-[220px] max-w-[calc(100vw-16px)] max-h-[60vh] overflow-y-auto bg-os-card border border-os-border shadow-lg py-1 rounded-none"
        >
          {menuRows}
        </div>
      ) : createPortal(<ErrorBoundary scope="popup" label="The tabs menu">{<div
          ref={panelRef}
          role="menu"
          data-testid="tabs-overflow-menu"
          className="fixed z-40 min-w-[220px] max-w-[calc(100vw-16px)] overflow-y-auto bg-os-card border border-os-border shadow-lg py-1 rounded-none"
          style={{ top: menuPos.top, right: menuPos.right }}
        >
          {menuRows}
        </div>}</ErrorBoundary>,
        document.body
      ))}
    </div>
  );

  if (isMobile) {
    const active = tabs.find((tab) => tab.id === activeTabId) || tabs[0];
    return <MobilePageHeader title={active.title || 'Untitled'} subtitle={tabSubtitle(active) || pageTitle} right={openTabsMenu} />;
  }

  return (
    <div className={`relative flex shrink-0 min-w-0 ${className}`}>
      <div
        ref={stripRef}
        data-testid="document-tabs"
        className="sc-tab-strip bg-os-card border-b border-os-border flex items-center overflow-x-auto shrink-0 flex-1 min-w-0"
      >
      {tabs.map((tab, index) => {
        const isActive = activeTabId === tab.id;
        const isDragging = draggedTab?.tab.id === tab.id;
        const isDragOver = dragOverIndex === index;
        const isCloudDoc = tab.inCloud === true;
        const isPreview = tab.previewOf != null;

        return (
          <div
            key={tab.id}
            data-testid="document-tab"
            data-tab-id={tab.id}
            data-active={isActive ? 'true' : 'false'}
            data-preview-of={isPreview ? String(tab.previewOf) : undefined}
            title={isPreview ? `Preview of ${tab.title || 'Untitled'}` : undefined}
            draggable={!isPreview}
            onDragStart={(e) => handleDragStart(tab, index, e)}
            onDragEnd={handleDragEnd}
            onDragOver={(e) => handleDragOver(index, e)}
            onDragLeave={(e) => handleDragLeave(e)}
            onDrop={(e) => handleDrop(index, e)}
            onClick={() => onTabClick(tab)}
            onMouseDown={(e) => {
              if (e.button === 1) {
                e.preventDefault();
              }
            }}
            onMouseUp={(e) => {
              // Middle-click paste (X11 primary selection) is a mouseup default
              // action resolved against the focused element; it can only be
              // suppressed by preventDefault during mouseup dispatch itself.
              if (e.button === 1) {
                e.preventDefault();
                e.stopPropagation();
              }
            }}
            onAuxClick={(e) => {
              if (e.button === 1) {
                e.preventDefault();
                e.stopPropagation();
                onTabClose(tab.id);
              }
            }}
            onContextMenu={(e) => onTabContextMenu && onTabContextMenu(e, tab.id, paneId)}
            className={`
 group flex items-center gap-2 px-4 py-2 border-r border-os-border border-b-2 transition-colors cursor-pointer
 max-md:shrink-0 max-md:max-w-[200px] max-md:pl-3 max-md:pr-1 max-md:gap-1
 ${isActive && isCloudDoc
 ?'bg-os-card text-os-text-primary border-b-purple-600'
 : isActive
 ?`bg-os-card text-os-text-primary ${paneId ==='right'?'border-b-green-600':'border-b-os-blue'}`
 :'bg-os-card-secondary text-os-text-secondary hover:bg-os-card border-b-transparent'
 }
 ${isDragging ?'opacity-50':''}
 ${isDragOver ?`border-l-2 ${isCloudDoc ?'border-l-purple-600': paneId ==='right'?'border-l-green-600':'border-l-os-blue'}`:''}
`}
          >
            <div className="flex flex-col gap-0.5 max-md:min-w-0">
              {/* the title line: the name, then - on the same line, never cut off by a long name - the "M" of a file
                  that changed (unsaved edits, an outside change, or both: the tooltip says which) */}
              <span className="flex items-center gap-1.5 min-w-0" data-testid="tab-title-line">
                {/* a sheet's tab: the grid icon - told apart by its shape, coloured as the tab's text is */}
                {sheetTabIds?.has(tab.id) && <SheetIcon size={14} className="shrink-0" aria-hidden="true" data-testid="tab-sheet-icon" />}
                <span className={`text-sm font-medium whitespace-nowrap min-w-0 max-md:block max-md:truncate ${unavailableTabIds?.has(tab.id) ? 'line-through text-os-text-muted' : ''}`} data-tab-unavailable={unavailableTabIds?.has(tab.id) ? 'true' : undefined} title={unavailableTabIds?.has(tab.id) ? 'Not available: the file is not in the folder' : undefined}>
                  {tab.title || 'Untitled'}
                  {unavailableTabIds?.has(tab.id) && <span className="sr-only"> (not available)</span>}
                </span>
                {/* an audio tab that is playing: a speaker (crossed out while it is muted) */}
                {audioTabs && audioTabs[tab.id] && (() => {
                  const muted = audioTabs[tab.id] === 'muted';
                  const Speaker = muted ? VolumeX : Volume2;
                  const label = muted ? 'Playing, muted' : 'Playing';
                  return <span className="shrink-0 inline-flex text-os-text-secondary" title={label} aria-label={label} role="img" data-testid="tab-audio" data-audio={audioTabs[tab.id]}><Speaker size={14} aria-hidden="true" /></span>;
                })()}
                {(dirtyTabIds?.has(tab.id) || modifiedTabIds?.has(tab.id)) && (() => {
                  const unsaved = !!dirtyTabIds?.has(tab.id); const outside = !!modifiedTabIds?.has(tab.id) || (unsaved && !!conflictTabIds?.has(tab.id));
                  const label = unsaved && outside ? 'Unsaved changes · also changed outside Jacarium' : unsaved ? 'Unsaved changes' : 'Changed outside Jacarium';
                  return <span className={`shrink-0 text-xs font-semibold leading-none ${unsaved && outside ? 'text-(--chart-bad)' : 'text-(--chart-warn)'}`} title={label} aria-label={label} data-testid="tab-modified" data-change={unsaved && outside ? 'both' : unsaved ? 'unsaved' : 'outside'}>M</span>;
                })()}
              </span>
              {tabSubtitle(tab) && (
                <span className="text-xs text-os-text-muted whitespace-nowrap max-md:block max-md:truncate" data-tab-library={isFsId(tab.id) ? 'fs' : undefined} title={isFsId(tab.id) ? tabFolder(tab) : undefined} aria-label={isFsId(tab.id) ? `in ${tabFolder(tab)}` : undefined}>
                  {/* a file's tab: its folder, marked as one (a note's tab shows its category, as before) */}
                  {isFsId(tab.id) && <Folder size={10} className="inline-block mr-1 -mt-0.5" aria-hidden="true" />}
                  {tabSubtitle(tab)}
                </span>
              )}
            </div>
            <button
              onClick={(e) => {
                e.stopPropagation();
                onTabClose(tab.id);
              }}
              className="p-0.5 hover:bg-os-card-secondary rounded-sm opacity-0 group-hover:opacity-100 transition-opacity max-md:opacity-100 max-md:shrink-0 max-md:min-w-8 max-md:min-h-8 max-md:flex max-md:items-center max-md:justify-center"
              title="Close tab"
              aria-label={`Close ${tab.title || 'Untitled'}`}
            >
              <X size={14} />
            </button>
          </div>
        );
      })}

      {/* Drop zone at the end - extends to fill remaining space */}
      <div
        onDragOver={handleEndZoneDragOver}
        onDragLeave={(e) => handleEndZoneDragLeave(e)}
        onDrop={handleEndZoneDrop}
        className={`
 flex-1 h-full flex items-center justify-center transition-colors
 ${dragOverEnd ? (draggedTab?.tab.inCloud
 ?'bg-(--status-brand-bg) border-l-2 border-l-purple-600'
 : paneId ==='right'
 ?'bg-(--status-success-bg) border-l-2 border-l-green-600'
 :'bg-os-blue/10 border-l-2 border-l-os-blue') :''}
`}
        style={{ minHeight: '38px' }}
      />
      </div>

      {overflowing && tabs.length > 1 && openTabsMenu}
    </div>
  );
}
