import { useRef, useState } from 'react';
import { ChevronRight, Search } from 'lucide-react';
import { MenuItemIcon } from './MenuItemIcon';
import { isMobileLayout } from '../../../utils/mobile';
import { usePopupPosition } from '../../../hooks/usePopupPosition.js';

/**
 * CategorySubmenu - a context-menu row that opens a side submenu listing
 * categories, with a search box and an optional "Create New" footer.
 *
 * Extracted verbatim from the Documents sidebar's "Move to Category" row so
 * every other context menu that needs to pick a document category (the Tasks
 * page's "Create Document In") renders the identical submenu: same hover
 * open/close, same viewport flipping (opens to the left of the row when it
 * would overflow the right edge, clamps to the bottom edge), same search
 * filtering and empty state, same theme tokens.
 *
 * Meant to be rendered INSIDE a context menu container (the fixed submenu is
 * a child of the row, so the menu's click-outside handling treats it as part
 * of the menu). Local state lives here and is discarded with the menu.
 *
 * @param {string} label - Row label
 * @param {Component} [icon] - lucide icon in front of the label (one of
 *   MENU_ICONS, e.g. moveToCategory); the chevron stays on the right
 * @param {string[]} categories - Category names to list, in display order
 * @param {function} onSelect - Called with the chosen category name
 * @param {function} [onCreateNew] - When given, a "Create New" footer calls it
 *   with the current search text (the Documents sidebar prefills its
 *   New Category modal with it)
 * @param {string} [emptyMessage] - Shown when no category matches the search
 * @param {string} [testId] - data-testid for the row wrapper; the submenu gets
 *   `${testId}-submenu`
 * @param {function} [labelOf] - what a row shows for an entry when that is not the entry itself (a folder path
 *   shortened in the middle); the entry is then the row's tooltip and the search still matches the entry
 * @param {string} [searchPlaceholder] - the search box's placeholder (default: 'Search categories...')
 */
export default function CategorySubmenu({
  label,
  icon,
  categories = [],
  onSelect,
  onCreateNew,
  emptyMessage = 'No categories found',
  testId,
  labelOf = null,
  searchPlaceholder = 'Search categories...',
}) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState({ x: 0, y: 0 });
  const [query, setQuery] = useState('');
  const [anchor, setAnchor] = useState(null);   // the row's rectangle at opening (the desktop: the submenu opens beside it)
  const rowRef = useRef(null);                  // the row itself: read live at each placement (the menu may shift after the submenu opened)
  const menuRef = useRef(null);
  // beside the row, to its left when the window has no room on the right, moved up and capped (scrolling inside)
  // when the window is short - the shared popup placement from the submenu's real size (src/hooks/usePopupPosition.js);
  // under that cap the list scrolls (overflow: false - the submenu is a column whose list gives way), so the search
  // box and "Create New" stay in reach however many categories there are;
  // the phone's full-width sheet below keeps its own place
  // the anchor is the row as it is now (a flipped submenu ends at the row's left edge, never over it)
  usePopupPosition(menuRef, {
    open: open && !!anchor,
    anchor: () => (rowRef.current && rowRef.current.isConnected ? rowRef.current.getBoundingClientRect() : anchor),
    deps: [anchor], side: 'right', gap: 0, overflow: false,
  });

  function openAt(rowElement) {
    rowRef.current = rowElement;
    const rect = rowElement.getBoundingClientRect();
    const submenuHeight = 300; // conservative: search input + scrollable category list (the phone's sheet)

    if (isMobileLayout()) {
      // a phone: full width (src/mobile.css .sc-submenu) under the item,
      // above it when there is no room below
      const half = Math.min(submenuHeight, window.innerHeight * 0.5);
      let y = rect.bottom + 4;
      if (y + half > window.innerHeight - 70) y = Math.max(10, rect.top - 4 - half);
      setAnchor(null);
      setPos({ x: 12, y });
      setOpen(true);
      return;
    }

    // the first paint beside the row; the shared placement takes over from the submenu's real size
    setAnchor({ left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom });
    setPos({ x: rect.right, y: rect.top });
    setOpen(true);
  }

  function close() {
    setOpen(false);
    setQuery('');
  }

  const visible = categories.filter(
    cat => !query || cat.toLowerCase().includes(query.toLowerCase())
  );

  return (
    <div
      data-testid={testId}
      onMouseEnter={(e) => openAt(e.currentTarget)}
      onMouseLeave={close}
    >
      <button
        type="button"
        // Hover opens it (as before); a click on the row also opens it so
        // keyboard/touch users are not left out. Never toggles closed.
        onClick={(e) => openAt(e.currentTarget.parentElement)}
        aria-haspopup="menu"
        aria-expanded={open}
        className="w-full px-4 py-2 text-left text-sm text-os-text-primary hover:bg-os-card-secondary flex items-center gap-2"
      >
        <MenuItemIcon icon={icon} />
        {label}
        <ChevronRight size={14} className="text-os-text-secondary ml-auto" />
      </button>
      {open && (
        <div
          ref={menuRef}
          role="menu"
          data-testid={testId ? `${testId}-submenu` : undefined}
          className="sc-submenu fixed flex flex-col bg-os-card border border-os-border rounded-sm shadow-lg py-1 z-60"
          style={{ left: `${pos.x}px`, top: `${pos.y}px`, minWidth: '180px' }}
          onMouseEnter={() => setOpen(true)}
          onMouseLeave={close}
        >
          <div className="relative shrink-0">
            <Search size={12} className="absolute left-3 top-1/2 -translate-y-1/2 text-os-text-muted" />
            <input
              type="text"
              placeholder={searchPlaceholder}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onClick={(e) => e.stopPropagation()}
              className="field-inline w-full pl-8 pr-3 py-2 text-sm bg-transparent text-os-text-primary placeholder:text-os-text-muted focus:outline-hidden"
              autoFocus
            />
          </div>
          <div className="border-t border-os-border my-1 shrink-0"></div>
          <div className="max-h-56 min-h-0 overflow-y-auto" data-testid={testId ? `${testId}-list` : undefined}>
            {visible.map(cat => (
              <button
                key={cat}
                type="button"
                role="menuitem"
                onClick={() => onSelect && onSelect(cat)}
                title={labelOf ? cat : undefined}
                aria-label={labelOf ? cat : undefined}
                className="w-full px-4 py-1.5 text-left text-sm text-os-text-primary hover:bg-os-card-secondary flex items-center gap-2"
              >
                {labelOf ? labelOf(cat) : cat}
              </button>
            ))}
            {visible.length === 0 && (
              <div className="px-4 py-1.5 text-xs text-os-text-muted italic">{emptyMessage}</div>
            )}
          </div>
          {onCreateNew && (
            <>
              <div className="border-t border-os-border my-1 shrink-0"></div>
              <button
                type="button"
                role="menuitem"
                onClick={() => onCreateNew(query)}
                className="shrink-0 w-full px-4 py-1.5 text-left text-sm text-os-text-primary hover:bg-os-card-secondary flex items-center gap-2"
              >
                <MenuItemIcon action="new" />
                Create New
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
