import { useState, useLayoutEffect, useRef } from 'react';
import { MenuItemIcon } from '../common/menus/MenuItemIcon';
import { MENU_ICONS } from '../common/menus/menuIcons';
import CategorySubmenu from '../common/menus/CategorySubmenu';
import { bulkMoveTargets } from '../../utils/multiSelect';

const ITEM_CLASS = 'w-full px-4 py-2 text-left text-sm text-os-text-primary hover:bg-os-card-secondary flex items-center gap-2';
const Divider = () => <div className="border-t border-os-border my-1"></div>;

/**
 * The hamburger menu of the workflow list. With workflows selected it only
 * offers the bulk actions and "Cancel selection"; otherwise variables, new
 * workflow, sort order, "Select multiple" and the import/export entries.
 * Every item runs its action and closes the menu.
 *
 * Positioned below the button (`anchorRect`), flipped above it when it
 * would overflow the window, measured from the real rendered menu.
 */
export default function WorkflowListMenu({
  anchorRect,
  onClose,
  selectionMode,
  onToggleSelectionMode,  // "Select multiple" / "Cancel selection" (not on the read-only phone layout)
  hasSelection,
  categories = [],        // the workflow categories "Move to Category" lists
  selectedItems = [],     // the selected workflows (the category they all share is no target)
  onBulkMove,             // (category)
  onBulkMoveToNew,        // (the submenu's search text) "Create New"
  onBulkDelete,
  onOpenVariables,
  onNewWorkflow,
  sortBy,
  onSortChange,
  onImport,
  onImportBase64,
  onExportAll,
  onExportBase64,
  // the phone layout: the sort order and the exports only (no variables,
  // no new workflow, no imports)
  readOnly = false
}) {
  const menuRef = useRef(null);
  const [position, setPosition] = useState({ top: anchorRect.bottom + 4, right: window.innerWidth - anchorRect.right });

  // Correct dropdown menu position using the real rendered menu size
  useLayoutEffect(() => {
    if (!menuRef.current) return;
    const menuRect = menuRef.current.getBoundingClientRect();
    const margin = 10;
    let { top, right } = position;
    if (menuRect.bottom > window.innerHeight - margin) {
      top = anchorRect.top - menuRect.height - 4;
    }
    if (menuRect.left < margin) {
      right = window.innerWidth - menuRect.width - margin;
    }
    if (top !== position.top || right !== position.right) {
      setPosition({ top, right });
    }
  }, [position, anchorRect]);

  const run = (action) => () => {
    action?.();
    onClose();
  };

  // the way into selecting without a keyboard or a long press, and the way out without Esc - the same entry as
  // in the Documents, Kanban and Tasks menus
  const selectEntry = !readOnly && (
    <button onClick={run(onToggleSelectionMode)} className={ITEM_CLASS} data-testid="workflow-menu-select">
      <MenuItemIcon action="selectMultiple" />
      {selectionMode ? 'Cancel selection' : 'Select multiple'}
    </button>
  );

  const sortButtonClass = (value) => `w-full px-3 py-1.5 text-left text-sm flex items-center gap-2 transition-colors ${
 sortBy === value ?'btn-selected':'hover:bg-os-card-secondary'
 }`;

  return (
    <div
      ref={menuRef}
      className="fixed bg-os-card border border-os-border shadow-lg rounded-lg z-50 py-1.5 min-w-[180px]"
      style={{
        top: `${position.top}px`,
        right: `${position.right}px`
      }}
    >
      {selectionMode && hasSelection ? (
        <>
          {/* the same submenu as the Documents' "Move to Category": search, the categories, Create New */}
          <CategorySubmenu
            label="Move to Category"
            icon={MENU_ICONS.moveToCategory}
            testId="workflow-list-bulk-move"
            categories={bulkMoveTargets(categories, selectedItems)}
            onSelect={(category) => run(() => onBulkMove?.(category))()}
            onCreateNew={(query) => run(() => onBulkMoveToNew?.(query.trim()))()}
          />
          <button
            onClick={run(onBulkDelete)}
            className="w-full px-4 py-2 text-left text-sm text-(--chart-bad) hover:bg-os-card-secondary flex items-center gap-2"
          >
            <MenuItemIcon action="delete" danger />
            Delete Selected
          </button>
          <Divider />
          {selectEntry}
        </>
      ) : (
        <>
          {!readOnly && (
            <>
          <button onClick={run(onOpenVariables)} className={ITEM_CLASS}>
            <MenuItemIcon action="variables" />
            Variables
          </button>
          <Divider />
          <button onClick={run(onNewWorkflow)} className={ITEM_CLASS} data-testid="workflow-menu-new">
            <MenuItemIcon action="new" />
            New Workflow
          </button>
          <Divider />
            </>
          )}
          <div className="px-4 py-2">
            <div className="text-xs font-semibold text-os-text-secondary uppercase tracking-wide mb-2">Sort by</div>
            <div className="space-y-1">
              <button onClick={run(() => onSortChange?.('date'))} className={sortButtonClass('date')}>
                <MenuItemIcon action="sortByDate" className={sortBy === 'date' ? 'text-white' : 'text-os-text-secondary'} />
                Date Modified
              </button>
              <button onClick={run(() => onSortChange?.('title'))} className={sortButtonClass('title')}>
                <MenuItemIcon action="sortByTitle" className={sortBy === 'title' ? 'text-white' : 'text-os-text-secondary'} />
                Title (A-Z)
              </button>
            </div>
          </div>
          <Divider />
          {!readOnly && (
            <>
          {selectEntry}
          <Divider />
          <button onClick={run(onImport)} className={ITEM_CLASS}>
            <MenuItemIcon action="import" />
            Import from JSON
          </button>
          <button onClick={run(onImportBase64)} className={ITEM_CLASS}>
            <MenuItemIcon action="import" />
            Import from Base64
          </button>
          <Divider />
            </>
          )}
          <button onClick={run(onExportAll)} className={ITEM_CLASS}>
            <MenuItemIcon action="exportJson" />
            Export All (JSON)
          </button>
          <button onClick={run(onExportBase64)} className={ITEM_CLASS}>
            <MenuItemIcon action="exportBase64" />
            Export All as Base64
          </button>
        </>
      )}
    </div>
  );
}
