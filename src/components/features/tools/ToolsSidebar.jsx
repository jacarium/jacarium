import { useState, useMemo } from 'react';
import { Wrench } from 'lucide-react';
import SidebarHeader from '../../common/sidebar/SidebarHeader';
import CategoryList from '../../common/sidebar/CategoryList';
import SidebarSearch from '../../common/sidebar/SidebarSearch';

/**
 * ToolsSidebar - Sidebar with categorized tools list
 *
 * Shows tools organized by category with expand/collapse functionality
 */
export default function ToolsSidebar({
  tools = [],
  categories = [],
  activeTool,
  openTabs = [],
  expandedCategories = [],
  onSelectTool,
  onToggleCategory,
  loading = false
}) {
  const [searchQuery, setSearchQuery] = useState('');

  // Filter tools by search query — match name and description (tool descriptions
  // are short keyword-rich strings, e.g. "Calculate MD5, SHA1, SHA256 hashes")
  const filteredTools = useMemo(() => {
    const query = searchQuery.toLowerCase();
    return tools.filter(tool =>
      tool.name.toLowerCase().includes(query) ||
      (tool.description || '').toLowerCase().includes(query)
    );
  }, [tools, searchQuery]);

  // Auto-expand categories with search results (same behavior as DocumentSidebar)
  const effectiveExpandedCategories = searchQuery.trim()
    ? Array.from(new Set(filteredTools.map(tool => tool.category)))
    : expandedCategories;

  // Get tools by category (from the search-filtered list)
  const getToolsByCategory = (categoryName) => {
    return filteredTools.filter(tool => tool.category === categoryName);
  };

  return (
    <div className="h-full flex flex-col bg-os-card border-r border-os-border">
      {/* Header */}
      <SidebarHeader
        title="Tools"
        icon={Wrench}
      />

      {/* Search — a solid band of its own between the header and the list (the shared SidebarSearch,
          as the Workflows node library); the list below is the scroll region, so no row shows behind it */}
      <SidebarSearch
        value={searchQuery}
        onChange={setSearchQuery}
        placeholder="Search tools..."
        ariaLabel="Search tools"
        testId="tools-sidebar-search"
      />

      {/* Tools List */}
      <div data-testid="tools-sidebar-list" className="flex-1 min-h-0 overflow-y-auto bg-os-card">
        {categories.length === 0 && !loading ? (
          <div className="p-4 text-center text-sm text-os-text-muted">
            No tools available
          </div>
        ) : searchQuery.trim() && filteredTools.length === 0 ? (
          <div className="p-8 text-center text-xs text-os-text-muted">
            No tools match your search
          </div>
        ) : (
          <CategoryList
            categories={categories}
            items={filteredTools}
            getItemsByCategory={getToolsByCategory}
            expandedCategories={effectiveExpandedCategories}
            onToggleCategory={onToggleCategory}
            showEmptyCategories={false}
            sortCategories={(a, b) => a.localeCompare(b)}
            itemListProps={{
              renderItem: (tool) => {
                const isActive = activeTool === tool.id;
                const Icon = tool.icon;

                return (
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2 flex-1 min-w-0">
                      <Icon
                        size={14}
                        className={`shrink-0 ${
 isActive ?'text-os-blue':'text-os-text-muted'
 }`}
                      />
                      <span className={`text-sm truncate ${
 isActive ?'text-os-blue':'text-os-text-primary'
 }`}>
                        {tool.name}
                      </span>
                    </div>
                  </div>
                );
              },
              getItemClassName: (tool) => {
                const isActive = activeTool === tool.id;
                const isOpen = openTabs.includes(tool.id);

                return `
                  group relative px-4 py-3 cursor-pointer transition-colors border-l-4
                  ${
                    isActive
                      ? 'bg-os-blue/10 border-os-blue'
                      : isOpen
                      ? 'border-transparent hover:bg-os-card-secondary'
                      : 'border-transparent hover:bg-os-card-secondary'
                  }
                `;
              },
              onItemClick: (tool) => onSelectTool(tool.id),
              isItemActive: (tool) => activeTool === tool.id,
            }}
          />
        )}
      </div>
    </div>
  );
}
