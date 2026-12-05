import { useState, useEffect } from 'react';
import { Database, Cloud, CheckSquare, Edit, Upload, Crown } from 'lucide-react';
import { useLocalStorage } from '../../hooks/useLocalStorage';
import { useCategories } from '../../hooks/useCategories';
import { useContextMenu, useDropdownMenu } from '../../hooks/useContextMenu';
import { useImportExport } from '../../hooks/useImportExport';
import SidebarHeader from '../common/sidebar/SidebarHeader';
import CategoryList from '../common/sidebar/CategoryList';
import HamburgerMenu, { HamburgerMenuItem, HamburgerMenuDivider } from '../common/menus/HamburgerMenu';
import TaskInstanceModal from './TaskInstanceModal';
import DocumentPermissionsModal from '../common/modals/DocumentPermissionsModal';
import ConfirmationModal from '../common/modals/ConfirmationModal';
import ImportJsonModal from '../common/ImportJsonModal';
import TransferTextModal from '../common/TransferTextModal';
import { dateStamp } from '../../utils/exportHelpers';
import JsonImportStats from '../common/JsonImportStats';
import { validateInstancesImport, runInstancesImport } from '../../utils/taskInstancesImport';
import { jsonMergeLabel, jsonMergeHint, jsonImportMessage } from '../../utils/jsonImportMerge';
import { useConfirmation } from '../../hooks/useConfirmation';
import {
  createInstance,
  updateInstance,
  deleteInstance,
  setActiveInstance,
  validateInstance,
  initializeInstance,
} from '../../utils/taskwarriorInstances';
import { getMachineId, uploadTaskInstanceToCentral, removeDocumentFromCentral } from '../../utils/cloudCentralSync';
import { getUserBorderStyle } from '../../utils/userColors';
import { useNotifications } from '../../contexts/NotificationContext';
import { EmptyState } from '../ui';
import { MenuItemIcon } from '../common/menus/MenuItemIcon';
import { MENU_ICONS } from '../common/menus/menuIcons';
import CategorySubmenu from '../common/menus/CategorySubmenu';
import { ContextMenuLabel } from '../common/menus/ContextMenu';
import NameDialog from '../common/modals/NameDialog';
import { SELECTED_ROW } from '../common/sidebar/selectionStyle';
import { useMultiSelect, useSelectionState } from '../../hooks/useMultiSelect';
import { bulkMoveTargets } from '../../utils/multiSelect';

export default function TaskInstanceList({
  instances,
  activeInstance,
  onInstanceClick,
  onInstanceCreate,
  onInstanceUpdate,
  onInstanceDelete,
  onInstanceSetActive,
  onRefresh,
  taskWarriorInstalled = true,
  checkingInstallation = false,
  sortBy = 'date',
  onSortChange,
}) {
  const { addNotification } = useNotifications();
  const { confirm, confirmationProps } = useConfirmation();
  const [showModal, setShowModal] = useState(false);
  const [editingInstance, setEditingInstance] = useState(null);
  const [expandedCategories, setExpandedCategories] = useLocalStorage('expandedTaskInstanceCategories', []);
  const [currentMachineId, setCurrentMachineId] = useState(null);
  const [showPermissionsModal, setShowPermissionsModal] = useState(false);
  const [permissionsInstance, setPermissionsInstance] = useState(null);

  // Category utilities
  const {
    editingCategory,
    startEditingCategory,
    cancelEditingCategory,
    getCategoriesFromItems,
    getItemsByCategory,
  } = useCategories([], null);

  // Context menu
  const {
    contextMenu,
    contextMenuRef,
    openContextMenu,
    closeContextMenu,
  } = useContextMenu();

  // Dropdown menu (hamburger)
  const {
    isOpen: menuOpen,
    position: menuPosition,
    menuRef,
    openMenu,
    closeMenu,
  } = useDropdownMenu();

  // Import/Export
  const { exportToJSON } = useImportExport();
  const [showImportModal, setShowImportModal] = useState(false); // the menu's "Import from JSON"
  // "Export ... (JSON)": { data, base, text, filename } shown in the transfer dialog;
  // Download .json runs today's exportToJSON(data, base) (the same file and name)
  const [jsonExport, setJsonExport] = useState(null);
  const openJsonExport = (data, base) => setJsonExport({ data, base, text: JSON.stringify(data, null, 2), filename: `${base}-${dateStamp()}.json` });

  // Selecting several instances: the same gestures as the Documents sidebar (Cmd / Ctrl-click, Shift-click, the
  // menu's "Select multiple"); a right-click on a selected row opens the selection's menu
  const selection = useSelectionState();
  const multi = useMultiSelect({
    scope: 'task-instances', selecting: selection.selecting, selected: selection.selected, onChange: selection.change, onEnd: selection.end,
    allIds: () => instances.map(instance => instance.id),
  });
  const selectedInstances = instances.filter(instance => selection.selected.includes(instance.id));
  const [bulkNewCategory, setBulkNewCategory] = useState(null);   // "Create New": the name dialog is open, prefilled with this

  // Toggle category expansion
  const toggleCategory = (categoryName) => {
    setExpandedCategories(prev =>
      prev.includes(categoryName)
        ? prev.filter(c => c !== categoryName)
        : [...prev, categoryName]
    );
  };

  // Get machine ID for cloud features
  useEffect(() => {
    getMachineId().then(id => setCurrentMachineId(id));
  }, []);

  // Listen for event to open the modal from the main area
  useEffect(() => {
    const handleOpenForm = () => {
      setShowModal(true);
      setEditingInstance(null);
    };

    window.addEventListener('openTaskInstanceForm', handleOpenForm);
    return () => window.removeEventListener('openTaskInstanceForm', handleOpenForm);
  }, []);

  const handleSubmit = async (formData, editingInst) => {
    if (editingInst) {
      await updateInstance(editingInst.id, formData);
      onInstanceUpdate && onInstanceUpdate();
    } else {
      // Validate before creating
      if (formData.dataPath) {
        const validation = await validateInstance(
          formData.rcPath || null,
          formData.dataPath
        );

        if (!validation.valid && validation.errors.length > 0) {
          // Ask user if they want to initialize
          if (await confirm({
            title: 'Instance Validation Failed',
            message: `Instance validation failed:\n${validation.errors.join('\n')}\n\nDo you want to initialize this instance?`,
            type: 'warning',
            confirmLabel: 'Initialize',
          })) {
            await initializeInstance(
              formData.dataPath,
              formData.rcPath || '',
              {}
            );
          } else {
            throw new Error('Validation failed');
          }
        }
      }

      await createInstance(formData);
      onInstanceCreate && onInstanceCreate();
    }

    onRefresh && onRefresh();
  };

  const handleEdit = (e, instance) => {
    if (e) e.stopPropagation();
    setEditingInstance(instance);
    setShowModal(true);
  };

  const handleDelete = async (e, instance) => {
    if (e) e.stopPropagation();
    if (await confirm({
      title: 'Delete Instance',
      message: `Delete instance "${instance.name}"? This will also delete all associated tasks and reports.`,
      type: 'danger',
      confirmLabel: 'Delete',
    })) {
      try {
        await deleteInstance(instance.id);
        onInstanceDelete && onInstanceDelete();
        onRefresh && onRefresh();
      } catch (error) {
        console.error('Error deleting instance:', error);
        addNotification({
          type: 'error',
          title: 'Delete Failed',
          message: `Error: ${error.message}`
        });
      }
    }
  };

  // the selection's "Move to Category": every selected instance, then selecting ends
  const handleBulkMove = async (category) => {
    if (!category || selectedInstances.length === 0) return;
    try {
      for (const instance of selectedInstances) {
        await updateInstance(instance.id, { category });
      }
      selection.end();
      onRefresh && onRefresh();
    } catch (error) {
      console.error('Error moving instances:', error);
      addNotification({ type: 'error', title: 'Move Failed', message: `Error: ${error.message}` });
    }
  };

  // the selection's "Delete Selected": asked once, with the count
  const handleBulkDelete = async () => {
    const targets = selectedInstances;
    if (targets.length === 0) return;
    if (await confirm({
      title: 'Delete Instances',
      message: `Delete ${targets.length} instance${targets.length !== 1 ? 's' : ''}? This will also delete all associated tasks and reports.`,
      type: 'danger',
      confirmLabel: 'Delete',
    })) {
      try {
        for (const instance of targets) {
          await deleteInstance(instance.id);
        }
        selection.end();
        onInstanceDelete && onInstanceDelete();
        onRefresh && onRefresh();
      } catch (error) {
        console.error('Error deleting instances:', error);
        addNotification({ type: 'error', title: 'Delete Failed', message: `Error: ${error.message}` });
      }
    }
  };

  const handleInstanceClick = async (instance) => {
    try {
      // Set as active instance in database
      await setActiveInstance(instance.id);

      // First open the tab to set currentInstanceId
      if (onInstanceClick) {
        onInstanceClick(instance);
      }

      // Then refresh to reload with the new currentInstanceId and active status
      // This ensures handleInstanceRefresh uses the correct currentInstanceId
      if (onInstanceSetActive) {
        await onInstanceSetActive();
      }
    } catch (error) {
      console.error('Error setting active instance:', error);
      addNotification({
        type: 'error',
        title: 'Activation Failed',
        message: `Error: ${error.message}`
      });
    }
  };

  const handleRenameCategory = async (oldName, newName) => {
    if (!newName || newName.trim() === '') return;
    if (oldName === newName) return;

    try {
      // Find all instances in the old category and update them
      const instancesInCategory = instances.filter(
        inst => (inst.category || 'General') === oldName
      );

      // Update each instance's category
      for (const instance of instancesInCategory) {
        await updateInstance(instance.id, { category: newName });
      }

      // Update expanded categories
      setExpandedCategories(prev => {
        const updated = prev.map(cat => cat === oldName ? newName : cat);
        return updated;
      });

      onRefresh && onRefresh();
    } catch (error) {
      console.error('Error renaming category:', error);
      addNotification({
        type: 'error',
        title: 'Rename Failed',
        message: `Error: ${error.message}`
      });
    }
  };

  const handleUploadToCloud = async (instance) => {
    try {
      closeContextMenu();

      if (!currentMachineId) {
        addNotification({ type: 'error', title: 'Sharing Failed', message: 'Unable to get machine ID' });
        return;
      }

      // Upload to central server using dedicated task instance function
      await uploadTaskInstanceToCentral({
        ...instance,
        ownerId: currentMachineId,
      });

      addNotification({ type: 'success', title: 'Shared with the Team', message: `Instance "${instance.name}" is now shared with your team` });
      onRefresh && onRefresh();
    } catch (error) {
      console.error('Error uploading to cloud:', error);
      addNotification({ type: 'error', title: 'Sharing Failed', message: `Failed to share: ${error.message}` });
    }
  };

  const handleRemoveFromCloud = async (instance) => {
    try {
      closeContextMenu();

      // Validate instance has required cloud metadata
      if (!instance.ownerId) {
        addNotification({ type: 'error', title: 'Cannot Stop Sharing', message: 'This instance has no owner' });
        return;
      }

      if (instance.ownerId !== currentMachineId) {
        addNotification({ type: 'error', title: 'Cannot Stop Sharing', message: 'Only the owner can stop sharing this instance' });
        return;
      }

      if (!(await confirm({
        title: 'Stop Sharing',
        message: `Stop sharing "${instance.name}" with the team? It stays in your local database; only the team's copy is removed.`,
        type: 'warning',
        confirmLabel: 'Remove',
      }))) {
        return;
      }

      // Remove from central server
      // Pass the instance object with required fields: ownerId, title (name), id
      await removeDocumentFromCentral({
        id: instance.id,
        ownerId: instance.ownerId,
        title: instance.name,
        cloudDocumentId: instance.cloudDocumentId
      });

      // Update local instance
      await updateInstance(instance.id, {
        inCloud: 0,
        ownerId: null,
        cloudDocumentId: null,
      });

      addNotification({ type: 'success', title: 'Stopped Sharing', message: `Instance "${instance.name}" is no longer shared` });
      onRefresh && onRefresh();
    } catch (error) {
      console.error('Error removing from cloud:', error);
      addNotification({ type: 'error', title: "Couldn't Stop Sharing", message: `Failed to stop sharing: ${error.message}` });
    }
  };

  const handleSavePermissions = async (permissions) => {
    if (!permissionsInstance) return;

    try {
      await updateInstance(permissionsInstance.id, {
        permissions: permissions
      });

      // Get the updated instance and sync to cloud if it's a cloud instance
      if (permissionsInstance.inCloud && permissionsInstance.ownerId === currentMachineId) {
        const { getInstance } = await import('../../utils/taskwarriorInstances');
        const updatedInstance = await getInstance(permissionsInstance.id);
        if (updatedInstance) {
          await uploadTaskInstanceToCentral(updatedInstance);
        }
      }

      addNotification({ type: 'success', title: 'Permissions Updated', message: `Permissions for "${permissionsInstance.name}" have been updated` });
      onRefresh && onRefresh();
    } catch (error) {
      console.error('Failed to update permissions:', error);
      addNotification({ type: 'error', title: 'Permissions Update Failed', message: `Failed to update permissions: ${error.message}` });
    }
  };

  const handleExportInstance = (instance) => {
    openJsonExport([instance], `task-instance-${instance.name}`);
    closeContextMenu();
  };

  const handleExportCategory = (categoryName) => {
    const categoryInstances = instances.filter(inst => (inst.category || 'General') === categoryName);
    openJsonExport(categoryInstances, `task-instances-${categoryName}`);
    closeContextMenu();
  };

  // "Import from JSON" opens the shared ImportJsonModal (paste or file, Dry
  // Run); the instances it validates are created as the old file picker did
  const handleImportInstances = () => {
    closeMenu();
    setShowImportModal(true);
  };

  const importInstancesFromJson = async (items, { mergeMode = false } = {}) => {
    try {
      const result = await runInstancesImport(items, { mergeMode });
      addNotification({
        type: result.totals.invalid && !(result.totals.created + result.totals.updated + result.totals.filled) ? 'error' : 'success',
        title: result.totals.invalid ? 'Import Finished With Errors' : 'Instances Imported',
        message: jsonImportMessage(result, { noun: 'instance', plural: 'instances' }),
      });
      onRefresh && onRefresh();
    } catch (error) {
      console.error('Error importing instances:', error);
      addNotification({ type: 'error', title: 'Import Failed', message: `Failed to import: ${error.message}` });
    }
  };

  const handleExportInstances = () => {
    openJsonExport(instances, 'task-instances');
    closeMenu();
  };

  const downloadJsonExport = async () => {
    if (!jsonExport) return;
    try {
      await exportToJSON(jsonExport.data, jsonExport.base);
    } catch (error) {
      addNotification({ type: 'error', title: 'Export Failed', message: `Failed to export: ${error.message}` });
    }
  };

  // Get status for header
  const getStatus = () => {
    if (checkingInstallation) return 'checking';
    return taskWarriorInstalled ? 'online' : 'offline';
  };

  const getStatusTitle = () => {
    if (checkingInstallation) return 'Checking TaskWarrior installation...';
    return taskWarriorInstalled ? 'TaskWarrior is installed' : 'TaskWarrior is not installed';
  };

  return (
    <div className="h-full flex flex-col overflow-hidden bg-os-card">
      {/* Header */}
      <SidebarHeader
        title="TASKS"
        icon={CheckSquare}
        status={getStatus()}
        statusTitle={getStatusTitle()}
        onMenuClick={(e) => openMenu(e, { align: 'right' })}
        onAddClick={() => {
          setEditingInstance(null);
          setShowModal(true);
        }}
      />

      {/* Instance List */}
      <div className="flex-1 overflow-y-auto bg-os-card" {...multi.scopeProps}>
        {instances.length === 0 ? (
          <EmptyState compact icon={CheckSquare} title="No instances yet" description="Create your first TaskWarrior instance" />
        ) : (
          <CategoryList
            // the category header's menu: Export Category (JSON) (the branch below)
            onCategoryContextMenu={(name, e) => openContextMenu(e, 'category', name)}
            categories={getCategoriesFromItems(instances)}
            items={instances}
            getItemsByCategory={(cat) => getItemsByCategory(instances, cat)}
            expandedCategories={expandedCategories}
            onToggleCategory={toggleCategory}
            onRenameCategory={handleRenameCategory}
            editingCategory={editingCategory}
            onEditingCategoryChange={(cat) => {
              cat ? startEditingCategory(cat) : cancelEditingCategory();
            }}
            itemListProps={{
              // Cmd / Ctrl-click toggles a row, Shift-click selects a range (either starts selecting); while
              // selecting a plain click toggles; otherwise a click opens the instance, as ever
              onItemClick: (instance, e) => { if (!multi.click(e, instance.id)) handleInstanceClick(instance); },
              // a selected row: the selection's menu; another row: its own menu (and it becomes the selection)
              onItemContextMenu: (instance, e) => {
                if (multi.menuFor(instance.id) === 'bulk') openContextMenu(e, 'bulk', selection.selected);
                else openContextMenu(e, 'instance', instance);
              },
              // a phone: a long press starts selecting with that row; on a selected row it opens the selection's menu
              onItemLongPress: (instance, point) => { if (multi.longPress(instance.id) === 'bulk') openContextMenu(point, 'bulk', selection.selected); },
              selectionMode: selection.selecting,
              isItemSelected: selection.selecting ? (instance) => selection.selected.includes(instance.id) : undefined,
              renderItem: (instance) => {
                const isActive = activeInstance?.id === instance.id;
                const isCloudInstance = instance.inCloud === 1;

                return (
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2 flex-1 min-w-0">
                      <Database
                        size={14}
                        className={`shrink-0 ${
 isCloudInstance && isActive
 ?'text-(--status-brand-fg)'
 : isActive
 ?'text-os-blue'
 :'text-os-text-muted'
 }`}
                      />
                      <span className={`text-sm truncate ${
 isCloudInstance && isActive
 ?'text-(--status-brand-fg)'
 : isActive
 ?'text-os-blue'
 :'text-os-text-primary'
 }`}>
                        {instance.name}
                      </span>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      {isCloudInstance && (
                        <div className="flex items-center gap-0.5" title={instance.ownerId === currentMachineId ? 'Shared with the team by you' : `Shared with the team by ${instance.ownerId || 'Unknown'}`}>
                          {instance.ownerId === currentMachineId && (
                            <Crown size={10} className="text-(--brand-accent)" />
                          )}
                          <Cloud size={12} className="text-(--brand-accent)" />
                        </div>
                      )}
                    </div>
                  </div>
                );
              },
              getItemClassName: (instance, { isSelected }) => {
                const isActive = activeInstance?.id === instance.id;
                const isCloudInstance = instance.inCloud === 1;

                if (selection.selecting && isSelected) {
                  return `group relative px-4 py-3 cursor-pointer transition-colors border-l-4 ${SELECTED_ROW}`;
                }

                // Cloud instances
                if (isCloudInstance) {
                  if (isActive) {
                    // Active cloud instance: darker purple background
                    return 'group relative px-4 py-3 cursor-pointer transition-colors border-l-4 bg-(--status-brand-bg) hover:bg-(--status-brand-border)';
                  } else {
                    // Inactive cloud instance: lighter purple background, colored border from style
                    return 'group relative px-4 py-3 cursor-pointer transition-colors border-l-4 bg-(--status-brand-bg) hover:bg-(--status-brand-border)';
                  }
                }

                // Non-cloud instances
                return `
                  group relative px-4 py-3 cursor-pointer transition-colors border-l-4
                  ${
                    isActive
                      ? 'bg-os-card-secondary'
                      : 'border-transparent hover:bg-os-card-secondary'
                  }
                `;
              },
              getItemStyle: (instance) => {
                const isCloudInstance = instance.inCloud === 1;

                // Add dynamic border color based on owner (for all items, not just active)
                const style = {};
                if (isCloudInstance && instance.ownerId) {
                  // Cloud instances: use their ownerId
                  Object.assign(style, getUserBorderStyle(instance.ownerId));
                } else if (!isCloudInstance && currentMachineId) {
                  // Local instances: use current machine ID
                  Object.assign(style, getUserBorderStyle(currentMachineId));
                }

                return Object.keys(style).length > 0 ? style : undefined;
              },
            }}
          />
        )}
      </div>

      {/* Hamburger Menu */}
      <HamburgerMenu
        isOpen={menuOpen}
        position={menuPosition}
        onClose={closeMenu}
        ref={menuRef}
      >
        <HamburgerMenuItem
          icon={MENU_ICONS.new}
          label="New Instance"
          onClick={() => {
            setEditingInstance(null);
            setShowModal(true);
            closeMenu();
          }}
        />
        <HamburgerMenuDivider />
        <div className="px-4 py-2">
          <div className="text-xs font-semibold text-os-text-secondary uppercase tracking-wide mb-2">Sort by</div>
          <div className="space-y-1">
            <button
              onClick={() => {
                onSortChange && onSortChange('date');
                closeMenu();
              }}
              className={`w-full px-3 py-1.5 text-left text-sm flex items-center gap-2 transition-colors ${
 sortBy ==='date'?'btn-selected':'hover:bg-os-card-secondary'
 }`}
            >
              <MenuItemIcon action="sortByDate" className={sortBy === 'date' ? 'text-white' : 'text-os-text-secondary'} />
              Date Modified
            </button>
            <button
              onClick={() => {
                onSortChange && onSortChange('name');
                closeMenu();
              }}
              className={`w-full px-3 py-1.5 text-left text-sm flex items-center gap-2 transition-colors ${
 sortBy ==='name'?'btn-selected':'hover:bg-os-card-secondary'
 }`}
            >
              <MenuItemIcon action="sortByTitle" className={sortBy === 'name' ? 'text-white' : 'text-os-text-secondary'} />
              Name (A-Z)
            </button>
          </div>
        </div>
        <HamburgerMenuDivider />
        <HamburgerMenuItem
          icon={MENU_ICONS.selectMultiple}
          label={selection.selecting ? 'Cancel selection' : 'Select multiple'}
          onClick={() => { selection.toggleMode(); closeMenu(); }}
        />
        <HamburgerMenuDivider />
        <HamburgerMenuItem
          icon={MENU_ICONS.import}
          label="Import from JSON"
          onClick={handleImportInstances}
        />
        <HamburgerMenuDivider />
        <HamburgerMenuItem
          icon={MENU_ICONS.exportJson}
          label="Export All (JSON)"
          onClick={handleExportInstances}
        />
      </HamburgerMenu>

      {/* Context Menu */}
      {contextMenu.visible && (
        <div
          ref={contextMenuRef}
          className="sc-context-menu fixed bg-os-card border border-os-border rounded-lg shadow-lg z-50 py-1.5 min-w-[180px]"
          style={{ left: `${contextMenu.x}px`, top: `${contextMenu.y}px` }}
        >
          {contextMenu.type === 'instance' && contextMenu.target && (
            <>
              <button
                onClick={() => {
                  handleEdit(null, contextMenu.target);
                  closeContextMenu();
                }}
                className="w-full px-4 py-2 text-left text-sm text-os-text-primary hover:bg-os-card-secondary flex items-center gap-2"
              >
                <MenuItemIcon action="edit" />
                Edit Instance
              </button>
              {contextMenu.target.inCloud !== 1 && (
                <button
                  onClick={() => handleUploadToCloud(contextMenu.target)}
                  className="w-full px-4 py-2 text-left text-sm text-os-text-primary hover:bg-os-card-secondary flex items-center gap-2"
                >
                  <MenuItemIcon action="uploadToCloud" />
                  Share with the Team
                </button>
              )}
              {contextMenu.target.inCloud === 1 && contextMenu.target.ownerId === currentMachineId && (
                <>
                  <button
                    onClick={() => handleUploadToCloud(contextMenu.target)}
                    className="w-full px-4 py-2 text-left text-sm text-os-text-primary hover:bg-os-card-secondary flex items-center gap-2"
                  >
                    <MenuItemIcon action="syncToCloud" />
                    Sync Changes
                  </button>
                  <button
                    onClick={() => handleRemoveFromCloud(contextMenu.target)}
                    className="w-full px-4 py-2 text-left text-sm text-os-text-primary hover:bg-os-card-secondary flex items-center gap-2"
                  >
                    <MenuItemIcon action="removeFromCloud" />
                    Stop Sharing
                  </button>
                  <button
                    onClick={() => {
                      setPermissionsInstance(contextMenu.target);
                      setShowPermissionsModal(true);
                      closeContextMenu();
                    }}
                    className="w-full px-4 py-2 text-left text-sm text-os-text-primary hover:bg-os-card-secondary flex items-center gap-2"
                  >
                    <MenuItemIcon action="managePermissions" />
                    Manage Permissions
                  </button>
                </>
              )}
              <div className="border-t border-os-border my-1"></div>
              <button
                onClick={() => handleExportInstance(contextMenu.target)}
                className="w-full px-4 py-2 text-left text-sm text-os-text-primary hover:bg-os-card-secondary flex items-center gap-2"
              >
                <MenuItemIcon action="exportJson" />
                Export Instance (JSON)
              </button>
              <div className="border-t border-os-border my-1"></div>
              <button
                onClick={() => {
                  handleDelete(null, contextMenu.target);
                  closeContextMenu();
                }}
                className="w-full px-4 py-2 text-left text-sm text-(--chart-bad) hover:bg-os-card-secondary flex items-center gap-2"
              >
                <MenuItemIcon action="delete" danger />
                Delete Instance
              </button>
            </>
          )}

          {contextMenu.type === 'bulk' && (
            <>
              <div className="border-b border-os-border" data-testid="bulk-menu-count">
                <ContextMenuLabel label={`${selection.selected.length} selected`} />
              </div>
              <button
                onClick={() => { openJsonExport(selectedInstances, `task-instances-export-${selectedInstances.length}-items`); closeContextMenu(); }}
                className="w-full px-4 py-2 text-left text-sm text-os-text-primary hover:bg-os-card-secondary flex items-center gap-2"
              >
                <MenuItemIcon action="exportJson" />
                Export Selected (JSON)
              </button>
              {/* the same submenu as the Documents' "Move to Category": search, the categories, Create New */}
              <CategorySubmenu
                label="Move to Category"
                icon={MENU_ICONS.moveToCategory}
                testId="task-instances-bulk-move"
                categories={bulkMoveTargets(getCategoriesFromItems(instances), selectedInstances)}
                onSelect={(category) => { closeContextMenu(); handleBulkMove(category); }}
                onCreateNew={(query) => { closeContextMenu(); setBulkNewCategory(query.trim()); }}
              />
              <div className="border-t border-os-border my-1"></div>
              <button
                onClick={() => { closeContextMenu(); handleBulkDelete(); }}
                className="w-full px-4 py-2 text-left text-sm text-(--chart-bad) hover:bg-os-card-secondary flex items-center gap-2"
              >
                <MenuItemIcon action="delete" danger />
                Delete Selected
              </button>
            </>
          )}

          {contextMenu.type === 'category' && (
            <>
              <button
                onClick={() => handleExportCategory(contextMenu.target)}
                className="w-full px-4 py-2 text-left text-sm text-os-text-primary hover:bg-os-card-secondary flex items-center gap-2"
              >
                <MenuItemIcon action="exportJson" />
                Export Category (JSON)
              </button>
            </>
          )}
        </div>
      )}

      {/* Move to Category > Create New (the selection): the new category's name; the instances move once it is given */}
      <NameDialog
        isOpen={bulkNewCategory !== null}
        title="New Category"
        label="Category name"
        hint={`${selectedInstances.length} instance${selectedInstances.length !== 1 ? 's' : ''} will move to it`}
        confirmText="Create and Move"
        initialValue={bulkNewCategory || ''}
        testId="task-instances-bulk-new-category"
        onClose={() => setBulkNewCategory(null)}
        onConfirm={handleBulkMove}
      />

      {/* Task Instance Modal */}
      <TaskInstanceModal
        isOpen={showModal}
        onClose={() => {
          setShowModal(false);
          setEditingInstance(null);
        }}
        onSubmit={handleSubmit}
        editingInstance={editingInstance}
      />

      {/* Permissions Modal */}
      <DocumentPermissionsModal
        isOpen={showPermissionsModal}
        onClose={() => {
          setShowPermissionsModal(false);
          setPermissionsInstance(null);
        }}
        document={permissionsInstance}
        onSave={handleSavePermissions}
      />

      {/* Export ... (JSON): the text to see and copy, or download */}
      {jsonExport && (
        <TransferTextModal mode="export" format="json" data={jsonExport.text} filename={jsonExport.filename} onDownload={downloadJsonExport} onClose={() => setJsonExport(null)} />
      )}

      {/* Import from JSON (the menu) */}
      <ImportJsonModal
        isOpen={showImportModal}
        onClose={() => setShowImportModal(false)}
        title="Import Task Instances"
        description={'Upload a JSON file or paste JSON data: an array of TaskWarrior instances, as "Export All (JSON)" writes it. Dry Run checks the data and shows what would be imported without writing anything.'}
        importLabel="Import Instances"
        validateFn={validateInstancesImport}
        onDryRun={(items, { mergeMode }) => runInstancesImport(items, { dryRun: true, mergeMode })}
        renderStats={(result) => <JsonImportStats result={result} noun="instance" importLabel="Import Instances" typeLabels={{ taskwarriorInstances: 'Instances' }} />}
        onValidated={(items, { mergeMode }) => { importInstancesFromJson(items, { mergeMode }); }}
        mergeLabel={jsonMergeLabel('instances')}
        mergeHint={(checked) => jsonMergeHint(checked, { noun: 'instance', plural: 'instances', keyLabel: 'name' })}
        exampleData={[
          { name: 'Example instance', category: 'General', dataPath: '~/.task', description: 'A TaskWarrior data directory' },
        ]}
      />

      {/* Confirmation Modal (replaces native window.confirm) */}
      <ConfirmationModal {...confirmationProps} />
    </div>
  );
}
