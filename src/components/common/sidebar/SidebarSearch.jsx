import { Search, X } from 'lucide-react';

/**
 * SidebarSearch - the search / filter field of a sidebar list
 *
 * A band of its own between the sidebar's header and its list: it keeps its
 * height, has the sidebar's solid background and a divider below (the header
 * above carries the divider on top), and the list scrolls in its own region
 * under it - the field is never laid over the rows. Place it as a sibling of
 * the scroll region (`flex-1 min-h-0 overflow-y-auto`), not inside it.
 *
 * Escape clears the field; the clear button shows only while there is text.
 *
 * @param {string} value - the query
 * @param {function} onChange - called with the new query (a string)
 * @param {string} placeholder - placeholder text
 * @param {string} ariaLabel - accessible name of the field
 * @param {string} clearTitle - tooltip and accessible name of the clear button (default 'Clear search')
 * @param {string} testId - data-testid of the input; the band gets `${testId}-band`
 * @param {string} className - additional CSS classes for the band
 */
export default function SidebarSearch({
  value,
  onChange,
  placeholder = 'Search...',
  ariaLabel,
  clearTitle = 'Clear search',
  testId,
  className = '',
}) {
  return (
    <div
      data-testid={testId ? `${testId}-band` : undefined}
      className={`shrink-0 px-3 py-2 border-b border-os-border bg-os-card ${className}`}
    >
      <div className="relative">
        <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-os-text-muted pointer-events-none" />
        <input
          type="text"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Escape') { onChange(''); e.currentTarget.blur(); } }}
          placeholder={placeholder}
          aria-label={ariaLabel}
          data-testid={testId}
          className="w-full pl-8 pr-7 py-1.5 text-sm border border-os-input-border rounded-sm bg-os-input-bg text-os-text-primary placeholder:text-os-text-muted focus:outline-hidden focus:ring-2 focus:ring-os-blue focus:border-transparent"
        />
        {value.trim().length > 0 && (
          <button
            type="button"
            onClick={() => onChange('')}
            title={clearTitle}
            aria-label={clearTitle}
            className="absolute right-1.5 top-1/2 -translate-y-1/2 p-0.5 rounded-sm text-os-text-muted hover:text-os-text-primary hover:bg-os-card-secondary"
          >
            <X size={12} />
          </button>
        )}
      </div>
    </div>
  );
}
