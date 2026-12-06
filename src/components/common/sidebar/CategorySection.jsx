import { createElement } from 'react';
import { ChevronRight, Cloud, Folder, CheckSquare, Square } from 'lucide-react';
import InlineEdit from '../inputs/InlineEdit';
import ItemList from './ItemList';
import { getCategoryIcon } from '../../../utils/categoryIcons';
import { SELECTED_BAR, SELECTED_TINT } from './selectionStyle';

/**
 * CategorySection - Collapsible category with items
 *
 * Features:
 * - Collapsible header with chevron
 * - Item count badge
 * - Inline category rename
 * - Context menu support
 * - Drag and drop target
 * - Item list rendering
 *
 * @param {string} categoryName - Category name
 * @param {array} items - Items in this category
 * @param {boolean} isExpanded - Whether category is expanded
 * @param {function} onToggle - Toggle expansion
 * @param {function} onRename - Rename callback (newName)
 * @param {function} onContextMenu - Context menu handler
 * @param {boolean} isEditing - Whether category is being renamed
 * @param {function} onEditingChange - Editing state change callback
 * @param {boolean} isDragOver - Drag over state
 * @param {function} onDragOver - Drag over handler
 * @param {function} onDragLeave - Drag leave handler
 * @param {function} onDrop - Drop handler
 * @param {object} itemListProps - Props to pass to ItemList
 * @param {string} className - Additional CSS classes
 * @param {string} label - what the header shows when it is not the key itself (a folder's own name, the key
 *   being its path); the inline rename edits the label
 * @param {number} depth - nesting level of a tree (0 = top): the header is indented by it
 * @param {number} count - the number shown instead of items.length (a folder: every file below it)
 * @param {boolean} folder - draw a folder glyph in front of the name (the Files tree)
 * @param {ReactNode} children - nested sections, shown above the items while expanded
 * @param {string} testId - data-testid of the header
 * @param {boolean} isSelected - a tree whose folders can be selected (the Files tree) passes true / false: the
 *   header then carries the list rows' selected look (the accent bar and tint of ListRow's selected row) when
 *   true, and the bar's space when false, so nothing shifts. Left undefined: a header as ever.
 * @param {string} dataKey - data-key of the header (a tree finds its rows by it)
 * @param {boolean} isChecked - a tree in which several rows are being selected (Files) passes true / false: the
 *   header gets the list rows' checkbox (focusable; Space toggles it - its click is the header's click) and, when
 *   true, the selected-row look. Left undefined: no checkbox.
 * @param {boolean} showCount - false: no number after the name (a folder of the Files tree, as in an IDE's
 *   explorer: the name has the whole row). Default: the count, as the Documents categories show it
 * @param {boolean} muted - the name in the muted text colour (a hidden folder of the Files tree, when those are
 *   shown); on a selected row's tint it takes the secondary colour, as the count does
 * @param {function} onChevronClick - what the chevron does when it is not what the name does (while selecting,
 *   the name ticks the folder and the chevron still opens it)
 */
// The icon-to-chevron swap of a header that has its own icon. "Active" is: the pointer is on the header, or the
// header is the tree's selected row ([data-selected="true"], from useTreeSelection) while the tree
// ([data-tree], SelectableTree) has the focus - the row the arrow keys are on.
// (whole class names, as the stylesheet is generated from the names it finds written out)
const SWAP_FROM_ICON = 'group-hover/cathead:hidden [[data-tree]:focus-within_[data-selected=true]_&]:hidden';
const SWAP_TO_CHEVRON = 'hidden group-hover/cathead:block [[data-tree]:focus-within_[data-selected=true]_&]:block';

export default function CategorySection({
  categoryName,
  items = [],
  isExpanded,
  onToggle,
  onRename,
  onContextMenu,
  isEditing = false,
  onEditingChange,
  isDragOver = false,
  onDragOver,
  onDragLeave,
  onDrop,
  itemListProps = {},
  className = '',
  isCloudCategory = false,
  categoryIcon = null,  // Icon name (e.g., 'briefcase', 'robot')
  label = null,
  depth = 0,
  count = null,
  folder = false,
  children = null,
  testId,
  isSelected,
  dataKey,
  isChecked,
  onChevronClick,
  showCount = true,
  muted = false,
}) {
  const categoryGlyph = categoryIcon ? getCategoryIcon(categoryIcon) : null;
  const selectable = isSelected !== undefined;
  const shownName = label == null ? categoryName : label;
  const handleCategoryClick = (e) => {
    if (!isEditing && onToggle) {
      onToggle(e);
    }
  };
  const checkable = isChecked !== undefined;

  const handleContextMenu = (e) => {
    if (onContextMenu) {
      e.preventDefault();
      e.stopPropagation();
      onContextMenu(categoryName, e);
    }
  };

  return (
    <div className={className}>
      {/* Category Header */}
      <div
        className={`
 px-2 py-2 transition-colors
 ${isDragOver ?'bg-os-blue/20': (checkable ? isChecked : isSelected) ? SELECTED_TINT :'hover:bg-os-card-secondary'}
 ${selectable ? `border-l-4 ${(checkable ? isChecked : isSelected) ? SELECTED_BAR : 'border-transparent'}` : ''}
`}
        style={depth || selectable ? { paddingLeft: `calc(0.5rem${selectable ? ' - 4px' : ''} + ${depth} * 0.875rem)` } : undefined}
        data-testid={testId}
        data-key={dataKey}
        data-hidden={muted ? 'true' : undefined}
        data-selected={selectable ? String(!!isSelected) : undefined}
        aria-current={isSelected ? 'true' : undefined}
        data-multi-selected={checkable && isChecked ? 'true' : undefined}
        data-depth={depth || undefined}
        onContextMenu={handleContextMenu}
        onDragOver={onDragOver}
        onDragLeave={onDragLeave}
        onDrop={onDrop}
      >
        <div
          className="group/cathead flex items-center gap-2"
        >
          {checkable && (
            <button
              type="button"
              role="checkbox"
              aria-checked={!!isChecked}
              aria-label={`Select the folder ${shownName}`}
              data-testid="row-select"
              onClick={handleCategoryClick}
              className="p-0 flex shrink-0 rounded-sm focus:outline-hidden focus-visible:ring-2 focus-visible:ring-os-blue/60"
            >
              {isChecked
                ? <CheckSquare size={16} className="text-os-blue" aria-hidden="true" />
                : <Square size={16} className="text-os-text-muted" aria-hidden="true" />}
            </button>
          )}
          {/* Icon or Chevron */}
          <button
            onClick={onChevronClick && !isEditing ? onChevronClick : handleCategoryClick}
            className="p-0.5 hover:bg-os-card-secondary rounded-sm transition-colors"
            title={isExpanded ? 'Collapse' : 'Expand'}
          >
            {/* A category with its own icon shows the icon, and the chevron in its place while the pointer is on
                the header OR the header is the selected row of a tree that has the focus (the keyboard is on it):
                one rule, in CSS (SWAP_TO_CHEVRON / SWAP_FROM_ICON), for the mouse and the keys alike. Nothing
                moves or animates in the swap, so it is the same with Reduce motion. */}
            {categoryGlyph && createElement(categoryGlyph, { size: 14, className: `text-os-text-secondary ${SWAP_FROM_ICON}`, 'data-testid': 'category-icon', 'aria-hidden': 'true' })}
            <ChevronRight
              size={14}
              data-testid="category-chevron"
              aria-hidden="true"
              className={`text-os-text-muted transition-transform ${isExpanded ? 'rotate-90' : ''} ${categoryGlyph ? SWAP_TO_CHEVRON : ''}`}
            />
          </button>

          {/* Category Name */}
          {isEditing ? (
            <InlineEdit
              value={shownName}
              onSave={onRename}
              onCancel={() => onEditingChange && onEditingChange(false)}
              isEditing={true}
              onEditingChange={onEditingChange}
              className="flex-1"
              inputClassName="text-sm"
            />
          ) : (
            <button
              onClick={handleCategoryClick}
              onDoubleClick={(e) => {
                e.stopPropagation();
                if (onEditingChange) {
                  onEditingChange(true);
                }
              }}
              className="flex-1 min-w-0 flex items-center justify-between gap-2 text-left"
            >
              <div className="flex items-center gap-1.5 min-w-0">
                {isCloudCategory && (
                  <Cloud size={12} className="text-(--brand-accent) shrink-0" />
                )}
                {folder && <Folder size={14} className="text-os-text-secondary shrink-0" aria-hidden="true" />}
                <span className={`text-sm font-medium truncate ${isCloudCategory ? 'text-(--status-brand-fg)' : muted ? (isSelected || isChecked ? 'text-os-text-secondary' : 'text-os-text-muted') : 'text-os-text-primary'}`}>
                  {shownName}
                </span>
              </div>
{showCount && (<>
                            {/* (on the selected row's tint the count takes the secondary text colour: muted is too faint there) */}
              <span className={`text-xs shrink-0 ${isSelected ? 'text-os-text-secondary' : 'text-os-text-muted'}`}>
                {count == null ? items.length : count}
              </span>
              </>)}
            </button>
          )}
        </div>
      </div>

      {/* Items */}
      {isExpanded && children}
      {isExpanded && (
        <ItemList items={items} {...itemListProps} />
      )}
    </div>
  );
}

/**
 * CategorySectionHeader - Standalone category header (without items)
 * Useful for custom layouts
 */
export function CategorySectionHeader({
  categoryName,
  itemCount = 0,
  isExpanded,
  onToggle,
  onContextMenu,
  isEditing = false,
  onRename,
  onEditingChange,
  isDragOver = false,
  className = '',
}) {
  const handleCategoryClick = () => {
    if (!isEditing && onToggle) {
      onToggle();
    }
  };

  const handleContextMenu = (e) => {
    if (onContextMenu) {
      e.preventDefault();
      e.stopPropagation();
      onContextMenu(categoryName, e);
    }
  };

  return (
    <div
      className={`
 px-2 py-2 transition-colors
 ${isDragOver ?'bg-os-blue/20':'hover:bg-os-card-secondary'}
 ${className}
`}
      onContextMenu={handleContextMenu}
    >
      <div className="flex items-center gap-2">
        {/* Chevron */}
        <button
          onClick={handleCategoryClick}
          className="p-0.5 hover:bg-os-card-secondary rounded-sm transition-colors"
        >
          <ChevronRight
            size={14}
            className={`text-os-text-muted transition-transform ${
 isExpanded ?'rotate-90':''
 }`}
          />
        </button>

        {/* Name */}
        {isEditing ? (
          <InlineEdit
            value={categoryName}
            onSave={onRename}
            onCancel={() => onEditingChange && onEditingChange(false)}
            isEditing={true}
            onEditingChange={onEditingChange}
            className="flex-1"
            inputClassName="text-sm"
          />
        ) : (
          <button
            onClick={handleCategoryClick}
            className="flex-1 min-w-0 flex items-center justify-between gap-2 text-left"
          >
            <span className="text-sm text-os-text-primary font-medium truncate">
              {categoryName}
            </span>
            <span className="text-xs text-os-text-muted shrink-0">{itemCount}</span>
          </button>
        )}
      </div>
    </div>
  );
}
