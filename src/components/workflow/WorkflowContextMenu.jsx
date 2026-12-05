import { useEffect, useRef } from 'react';
import { isSharedWorkflow, isSharedByMe } from '../../utils/workflowSharing';
import { MenuItemIcon } from '../common/menus/MenuItemIcon';
import { MENU_ICONS } from '../common/menus/menuIcons';
import CategorySubmenu from '../common/menus/CategorySubmenu';
import { ContextMenuLabel } from '../common/menus/ContextMenu';
import { bulkMoveTargets } from '../../utils/multiSelect';
import { usePopupPosition } from '../../hooks/usePopupPosition.js';

const ITEM_CLASS = 'w-full px-4 py-2 text-left text-sm text-os-text-primary hover:bg-os-card-secondary flex items-center gap-2';
// Destructive items (Delete) are red in every menu of the app
const DANGER_ITEM_CLASS = ITEM_CLASS.replace('text-os-text-primary', 'text-(--chart-bad)');
const Divider = () => <div className="border-t border-os-border my-1"></div>;

/**
 * Cloud entries shared by the selection and category menus: Upload for
 * workflows not in the cloud yet, Sync / Remove / Permissions when the set
 * holds cloud workflows this app owns. Renders nothing when neither
 * applies.
 */
function BatchSharingItems({ workflows, currentMachineId, onShare, onStopSharing, onPermissions, dividerClass }) {
  const hasUnshared = workflows.some(w => !isSharedWorkflow(w));
  const hasOwnShared = workflows.some(w => isSharedByMe(w, currentMachineId));

  if (!hasUnshared && !hasOwnShared) return null;

  return (
    <>
      <div className={dividerClass} />
      {hasUnshared && (
        <button onClick={onShare} className={ITEM_CLASS}>
          <MenuItemIcon action="uploadToCloud" />
          Share with the Team
        </button>
      )}
      {hasOwnShared && (
        <button onClick={onShare} className={ITEM_CLASS}>
          <MenuItemIcon action="syncToCloud" />
          Sync Changes
        </button>
      )}
      {hasOwnShared && (
        <button onClick={onStopSharing} className={ITEM_CLASS}>
          <MenuItemIcon action="removeFromCloud" />
          Stop Sharing
        </button>
      )}
      {hasOwnShared && (
        <button onClick={onPermissions} className={ITEM_CLASS}>
          <MenuItemIcon action="managePermissions" />
          Manage Permissions
        </button>
      )}
    </>
  );
}

/**
 * Right-click menu of the workflow list. `menu.type` picks the flavour:
 *   'single'   - one workflow (AI context, duplicate, export, cloud, delete)
 *   'bulk'     - the current selection
 *   'category' - every workflow of a category
 * Every item runs its action and closes the menu; the menu also closes on
 * an outside mousedown and keeps itself inside the window.
 */
export default function WorkflowContextMenu({
  menu,
  workflows,
  selectedWorkflows,
  currentMachineId,
  onClose,
  onExportBase64,
  onExportJson,
  categories = [],        // the workflow categories "Move to Category" lists for a selection
  onBulkMove,             // (category) the selection moves there
  onBulkMoveToNew,        // (the submenu's search text) "Create New": the page asks for the new category's name
  onBulkDelete,
  onDuplicate,
  onDelete,
  onAddAIContext,
  onShare,
  onStopSharing,
  onManagePermissions,
  onShareMany,
  onStopSharingMany,
  onManageManyPermissions,
  // the phone layout: only what reads the workflow (AI context, exports)
  readOnly = false
}) {
  const menuRef = useRef(null);
  const position = { x: menu.x, y: menu.y };

  // Close on outside click
  useEffect(() => {
    function handleClickOutside(event) {
      if (menuRef.current && !menuRef.current.contains(event.target)) {
        onClose();
      }
    }

    // Delay adding listener to avoid immediate trigger from the click that opened the menu
    const timeoutId = setTimeout(() => {
      document.addEventListener('mousedown', handleClickOutside, true); // Use capture phase
    }, 0);

    return () => {
      clearTimeout(timeoutId);
      document.removeEventListener('mousedown', handleClickOutside, true);
    };
  }, [onClose]);

  // Inside the window from the menu's real size: below / right of the pointer when it fits, flipped above / left when
  // not, clamped and scrolling inside otherwise (the shared popup placement; on a phone MobileMenuChrome places it)
  usePopupPosition(menuRef, { open: true, anchor: () => ({ left: position.x, top: position.y }), deps: [position.x, position.y] });

  const run = (action) => () => {
    action?.();
    onClose();
  };

  const selectedWorkflowsList = workflows.filter(w => selectedWorkflows.includes(w.id));
  const categoryWorkflowsList = menu.type === 'category'
    ? workflows.filter(w => (w.category || 'General') === menu.category)
    : [];
  const workflow = menu.workflow;
  // The owner and users granted 'write' may sync their changes to the cloud
  const canPushChanges = workflow && isSharedWorkflow(workflow) &&
    (workflow.ownerId === currentMachineId || workflow.permissions?.[currentMachineId] === 'write');

  return (
    <div
      ref={menuRef}
      className="sc-context-menu fixed bg-os-card border border-os-border rounded-lg shadow-lg z-50 py-1.5 min-w-[180px]"
      style={{ left: `${position.x}px`, top: `${position.y}px` }}
      data-testid="workflow-context-menu"
    >
      {menu.type === 'bulk' && !readOnly && (
        <>
          <div className="border-b border-os-border" data-testid="bulk-menu-count">
            <ContextMenuLabel label={`${selectedWorkflows.length} selected`} />
          </div>
          <button onClick={run(() => onExportJson?.(selectedWorkflowsList))} className={ITEM_CLASS}>
            <MenuItemIcon action="exportJson" />
            {selectedWorkflowsList.length === 1 ? 'Export Workflow (JSON)' : `Export ${selectedWorkflowsList.length} Workflows (JSON)`}
          </button>
          <button onClick={run(() => onExportBase64?.(selectedWorkflowsList))} className={ITEM_CLASS}>
            <MenuItemIcon action="exportBase64" />
            Export as Base64
          </button>
          {/* the same submenu as the Documents' "Move to Category": search, the categories, Create New */}
          <CategorySubmenu
            label="Move to Category"
            icon={MENU_ICONS.moveToCategory}
            testId="workflow-bulk-move"
            categories={bulkMoveTargets(categories, selectedWorkflowsList)}
            onSelect={(category) => run(() => onBulkMove?.(category))()}
            onCreateNew={(query) => run(() => onBulkMoveToNew?.(query.trim()))()}
          />

          <BatchSharingItems
            workflows={selectedWorkflowsList}
            currentMachineId={currentMachineId}
            dividerClass="border-t border-os-border my-1"
            onShare={run(() => onShareMany(selectedWorkflowsList, 'Nothing to share in the selection.'))}
            onStopSharing={run(() => onStopSharingMany(selectedWorkflowsList, 'None of the selected workflows is shared by you.'))}
            onPermissions={run(() => onManageManyPermissions(selectedWorkflowsList, 'You can only manage permissions for workflows you shared.'))}
          />

          <Divider />
          <button onClick={run(onBulkDelete)} className={DANGER_ITEM_CLASS}>
            <MenuItemIcon action="delete" danger />
            Delete Selected
          </button>
        </>
      )}

      {menu.type === 'category' && menu.category && (
        <>
          <button onClick={run(() => onExportJson?.(categoryWorkflowsList, { category: menu.category }))} className={ITEM_CLASS}>
            <MenuItemIcon action="exportJson" />
            Export Category as JSON
          </button>
          <button onClick={run(() => onExportBase64?.(categoryWorkflowsList))} className={ITEM_CLASS}>
            <MenuItemIcon action="exportBase64" />
            Export Category as Base64
          </button>
          {!readOnly && (
          <BatchSharingItems
            workflows={categoryWorkflowsList}
            currentMachineId={currentMachineId}
            dividerClass="h-px bg-os-border my-1"
            onShare={run(() => onShareMany(categoryWorkflowsList, 'Nothing to share in this category.'))}
            onStopSharing={run(() => onStopSharingMany(categoryWorkflowsList, 'No workflow in this category is shared by you.'))}
            onPermissions={run(() => onManageManyPermissions(categoryWorkflowsList, 'No workflow in this category is shared by you.'))}
          />
          )}
        </>
      )}

      {menu.type === 'single' && workflow && (
        <>
          <button onClick={run(() => onAddAIContext(workflow))} className={ITEM_CLASS}>
            <MenuItemIcon action="aiContext" />
            Add as AI Context
          </button>

          <Divider />

          {!readOnly && (
          <button onClick={run(() => onDuplicate(workflow))} className={ITEM_CLASS} data-testid="workflow-menu-duplicate">
            <MenuItemIcon action="duplicate" />
            Duplicate
          </button>
          )}
          <button onClick={run(() => onExportJson?.([workflow]))} className={ITEM_CLASS}>
            <MenuItemIcon action="exportJson" />
            Export Workflow (JSON)
          </button>
          <button onClick={run(() => onExportBase64?.([workflow]))} className={ITEM_CLASS}>
            <MenuItemIcon action="exportBase64" />
            Export as Base64
          </button>
          {!readOnly && (
          <>
          <Divider />
          {!isSharedWorkflow(workflow) && (
            <button onClick={run(() => onShare(workflow))} className={ITEM_CLASS}>
              <MenuItemIcon action="uploadToCloud" />
              Share with the Team
            </button>
          )}
          {canPushChanges && (
            <button onClick={run(() => onShare(workflow))} className={ITEM_CLASS}>
              <MenuItemIcon action="syncToCloud" />
              Sync Changes
            </button>
          )}
          {/* Stop sharing and permissions - only for the owner */}
          {isSharedByMe(workflow, currentMachineId) && (
            <>
              <button onClick={run(() => onStopSharing(workflow))} className={ITEM_CLASS}>
                <MenuItemIcon action="removeFromCloud" />
                Stop Sharing
              </button>
              <button onClick={run(() => onManagePermissions(workflow))} className={ITEM_CLASS}>
                <MenuItemIcon action="managePermissions" />
                Manage Permissions
              </button>
            </>
          )}
          <Divider />
          <button onClick={run(() => onDelete(workflow))} className={DANGER_ITEM_CLASS} data-testid="workflow-menu-delete">
            <MenuItemIcon action="delete" danger />
            Delete Workflow
          </button>
          </>
          )}
        </>
      )}
    </div>
  );
}
