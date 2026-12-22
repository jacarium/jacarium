import { useContext } from 'react';
import { Menu, Plus, Loader, ChevronLeft, ChevronRight } from 'lucide-react';
import { useMobile, DrawerScopeContext } from '../../../contexts/MobileContext';
import ToolbarMenu from '../../features/documents/ToolbarMenu';
import { useToolbarMenu } from '../../../hooks/toolbarMenu';

/**
 * SidebarHeader - Header for sidebar sections
 *
 * Features:
 * - Title with optional icon
 * - Action buttons (hamburger menu, add button)
 * - Customizable actions
 * - Status indicator (online/offline/checking)
 * - Consistent styling
 *
 * @param {string} title - Section title
 * @param {ReactNode} icon - Optional icon before title
 * @param {function} onMenuClick - Hamburger menu click handler (optional)
 * @param {function} onAddClick - Add button click handler (optional)
 * @param {ReactNode} actions - Custom action buttons (optional)
 * @param {string} status - Optional status indicator ('checking', 'online', 'offline')
 * @param {string} statusTitle - Optional tooltip for status indicator
 * @param {string} className - Additional CSS classes
 * @param {boolean} collapsed - with onToggleCollapsed: the section is folded to this header (the chevron
 *   in front of the title, as on the Templates section)
 * @param {function} onToggleCollapsed - makes the title a collapse / expand button
 * @param {string} addTitle - tooltip and accessible name of the add button (default 'Add new')
 * @param {Array} addMenu - when the add button offers more than one thing to make: the menu's items
 *   ({ id, label, Icon, onSelect } - the editor toolbar's menu, ToolbarMenu) opened under the button; without it
 *   the button calls onAddClick directly
 * @param {string} testId - data-testid of the header
 */
export default function SidebarHeader({
  title,
  icon: Icon,
  onMenuClick,
  onAddClick,
  actions,
  status,
  statusTitle,
  className = '',
  collapsed = false,
  onToggleCollapsed,
  addTitle = 'Add new',
  addMenu = null,
  testId,
}) {
  const { open: addOpen, toggle: toggleAdd, close: closeAdd, anchor: addAnchor } = useToolbarMenu();
  // On a phone a panel that fills the screen (Team Chat, Notifications,
  // opened from "More") gets a back button here: the scope that forced it
  // open says what going back does. Nowhere else.
  const { isMobile } = useMobile();
  const drawerScope = useContext(DrawerScopeContext);
  const onBack = isMobile && drawerScope?.forced ? drawerScope.onBack : null;
  return (
    <div data-testid={testId} className={`flex items-center justify-between p-4 border-b border-os-border bg-os-card ${className}`}>
      {/* Title */}
      <div className="flex items-center gap-2 flex-1 min-w-0">
        {onBack && (
          <button type="button" onClick={onBack} aria-label="Back" data-testid="mobile-panel-back" className="-ml-2 -my-2 min-w-11 min-h-11 flex items-center justify-center text-os-text-secondary shrink-0">
            <ChevronLeft size={22} />
          </button>
        )}
        {onToggleCollapsed ? (
          <button
            type="button"
            onClick={onToggleCollapsed}
            aria-expanded={!collapsed}
            aria-label={title}
            title={collapsed ? `Show ${title}` : `Hide ${title}`}
            data-testid={testId ? `${testId}-collapse` : undefined}
            className="flex items-center gap-2 min-w-0 hover:bg-os-card-secondary transition-colors -ml-2 px-2 py-1 rounded-none"
          >
            {/* (the chevron and the title, as the Templates section's header: a text button carries no other icon) */}
            <ChevronRight size={16} className={`text-os-text-secondary shrink-0 transition-transform ${collapsed ? '' : 'rotate-90'}`} aria-hidden="true" />
            <h2 className="text-xs font-text font-semibold text-os-text-primary uppercase tracking-wide truncate">
              {title}
            </h2>
          </button>
        ) : (
          <>
            {Icon && <Icon size={16} className="text-os-text-secondary shrink-0" />}
            <h2 className="text-xs font-text font-semibold text-os-text-primary uppercase tracking-wide truncate">
              {title}
            </h2>
          </>
        )}
        {status === 'checking' && (
          <Loader size={12} className="animate-spin text-os-text-muted shrink-0" title={statusTitle || 'Checking...'} />
        )}
        {status === 'online' && (
          <div className="w-2 h-2 rounded-full bg-(--chart-good) shrink-0" title={statusTitle || 'Online'} />
        )}
        {status === 'offline' && (
          <div className="w-2 h-2 rounded-full bg-(--chart-bad) shrink-0" title={statusTitle || 'Offline'} />
        )}
      </div>

      {/* Actions */}
      <div className="flex items-center gap-1 shrink-0">
        {actions}

        {addMenu && addMenu.length > 0 && (
          <>
            <button
              type="button"
              ref={addAnchor}
              onClick={toggleAdd}
              className="p-1.5 hover:bg-os-card-secondary rounded-sm transition-colors"
              title={addTitle}
              aria-label={addTitle}
              aria-haspopup="menu"
              aria-expanded={addOpen}
              data-testid={testId ? `${testId}-add` : undefined}
            >
              <Plus size={16} className="text-os-text-secondary" />
            </button>
            <ToolbarMenu open={addOpen} onClose={closeAdd} anchorRef={addAnchor} items={addMenu} label={addTitle} testId={testId ? `${testId}-add-menu` : undefined} />
          </>
        )}

        {!addMenu && onAddClick && (
          <button
            onClick={onAddClick}
            className="p-1.5 hover:bg-os-card-secondary rounded-sm transition-colors"
            title={addTitle}
            aria-label={addTitle}
          >
            <Plus size={16} className="text-os-text-secondary" />
          </button>
        )}

        {onMenuClick && (
          <button
            onClick={onMenuClick}
            aria-label="Menu"
            title="Menu"
            className="p-1.5 hover:bg-os-card-secondary rounded-sm transition-colors"
          >
            <Menu size={16} className="text-os-text-secondary" />
          </button>
        )}
      </div>
    </div>
  );
}
