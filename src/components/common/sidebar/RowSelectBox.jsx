import { CheckSquare, Square } from 'lucide-react';

/**
 * The checkbox of a row while rows are being selected - a real one for the keyboard and a screen reader (Tab
 * reaches it, Space toggles it; its click is the row's click). One look for every list that selects (ItemList's
 * rows, the workflow rows).
 *
 * @param {boolean} checked
 * @param {string} label - what the row is ("Select <label>")
 * @param {string} [className] - where it sits in the row (ItemList: absolute at the row's left)
 */
export default function RowSelectBox({ checked, label, className = '' }) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={!!checked}
      aria-label={`Select ${label || 'item'}`}
      data-testid="row-select"
      className={`p-0 flex rounded-sm focus:outline-hidden focus-visible:ring-2 focus-visible:ring-os-blue/60 ${className}`}
    >
      {checked
        ? <CheckSquare size={16} className="text-os-blue" aria-hidden="true" />
        : <Square size={16} className="text-os-text-muted" aria-hidden="true" />}
    </button>
  );
}
