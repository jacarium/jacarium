import { useStatusBarSelection } from './statusBarSlot';

/**
 * "3 selected · Esc to cancel" at the left of the app's status bar (AppStatusBar.jsx), while a list of the page
 * is selecting several rows - the Documents sidebar's sections, the Workflows list, the Kanban boards, the Tasks
 * page's instances and filters. ONE item, the bar's own: a list reports its selection through the shared hook
 * (src/hooks/useMultiSelect.js > useSelectionStatus) and nothing else.
 *
 * There is no bar of actions for a selection: the rows' actions are in the selection's context menu. The count is
 * a polite live region, there (empty, for screen readers only) before a selection starts so its first count is
 * announced. A phone has no status bar: there the list's menu says "Cancel selection".
 */
export default function SelectionStatusItem() {
  const selection = useStatusBarSelection();
  return (
    <span role="status" aria-live="polite" data-testid="status-bar-selection" data-section={selection?.section} className={selection ? 'whitespace-nowrap shrink-0 text-os-text-primary' : 'sr-only'}>
      {selection ? `${selection.count} selected · Esc to cancel` : ''}
    </span>
  );
}
