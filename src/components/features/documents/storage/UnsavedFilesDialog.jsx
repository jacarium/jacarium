import { AlertTriangle } from 'lucide-react';
import { Button } from '../../../ui/primitives';
import BaseModal, { DIALOG_Z_INDEX } from '../../../common/modals/BaseModal';
import PathText from '../../../common/PathText';

/**
 * The question about files with edits that are not on disk. Two occasions, one dialog - the app's shared
 * confirmation dialog (src/components/common/modals/ConfirmationModal.jsx: the same BaseModal, the same icon
 * badge, title and message styles, the same right-aligned footer of shared Buttons) with a third button:
 *
 *   closing (no `operation`): a tab or the Files section is closed and Auto save would not write the edits on
 *     its own. "Save changes?" - Cancel / Don't Save / Save.
 *   a file operation (`operation`: 'rename' | 'move' | 'duplicate' | 'delete'): the file - or a file of the
 *     folder or of the selection - is about to be renamed, moved, duplicated or deleted. Nothing is saved
 *     silently: Cancel / Discard and continue / Save and continue. Discard: a delete just deletes (to the
 *     Trash); a rename, a move or a duplicate goes on with the file as it is on disk.
 *
 * Cancel (also Escape, and a click outside) leaves everything as it is. Each file is shown by its path in the
 * folder, shortened in the middle on one line (PathText: the full path is its tooltip); several files are
 * listed once, never asked about one by one. Giving the edits up is the destructive choice: the danger button.
 *
 * @param {string[]} names  the files' paths in the folder (or names)
 * @param {string|null} [operation]
 * @param {function} onAnswer  ('save' | 'discard' | 'cancel')
 */
const AFTERWARDS = {
  rename: (many) => `Discarding renames ${many ? 'them' : 'the file'} as ${many ? 'they are' : 'it is'} on disk.`,
  move: (many) => `Discarding moves ${many ? 'them' : 'the file'} as ${many ? 'they are' : 'it is'} on disk.`,
  duplicate: () => 'Discarding copies the file as it is on disk.',
  delete: (many) => `Discarding moves ${many ? 'them' : 'the file'} to the Trash as ${many ? 'they are' : 'it is'} on disk.`,
};
const SHOWN = 6;

export default function UnsavedFilesDialog({ names = [], operation = null, onAnswer }) {
  const one = names.length === 1;
  const title = operation
    ? (one ? 'Unsaved changes' : `${names.length} files have unsaved changes`)
    : (one ? 'Save changes?' : `Save changes to ${names.length} files?`);
  const lead = operation
    ? (one ? 'There are unsaved changes in:' : 'These files have unsaved changes:')
    : (one ? 'This file has changes that are not saved:' : 'These files have changes that are not saved:');
  const after = operation ? (AFTERWARDS[operation] || (() => 'Discarding gives the changes up.'))(!one) : 'Your changes are lost if you do not save them.';
  return (
    <BaseModal
      isOpen
      onClose={() => onAnswer('cancel')}
      testId="unsaved-files-dialog"
      ariaLabel={title}
      className="max-w-lg w-full rounded-lg"
      zIndex={DIALOG_Z_INDEX}
      trapFocus
    >
      <div className="p-6" data-operation={operation || undefined} data-testid="unsaved-files-body">
        <div className="flex items-start gap-4 mb-4">
          <div className="p-3 rounded-full bg-(--status-warning-bg) shrink-0">
            <AlertTriangle size={24} className="text-(--chart-warn)" aria-hidden="true" />
          </div>
          <div className="flex-1 min-w-0">
            <h3 className="text-lg font-semibold text-os-text-primary mb-2" data-testid="unsaved-files-title">{title}</h3>
            <div className="ra-reading ra-reading-sm text-sm text-os-text-secondary" data-testid="unsaved-files-names">
              <p>{lead}</p>
              <ul className="mt-1.5 mb-3 flex flex-col gap-0.5 text-os-text-primary">
                {names.slice(0, SHOWN).map((name) => <li key={name} className="min-w-0"><PathText path={name} max={48} /></li>)}
                {names.length > SHOWN && <li className="text-os-text-secondary">…and {names.length - SHOWN} more</li>}
              </ul>
              <p>{after}</p>
            </div>
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2 mt-6" data-testid="unsaved-files-actions">
          <Button variant="secondary" size="lg" onClick={() => onAnswer('cancel')} data-testid="unsaved-cancel">Cancel</Button>
          <Button variant="danger" size="lg" onClick={() => onAnswer('discard')} data-testid="unsaved-discard">{operation ? 'Discard and continue' : "Don't Save"}</Button>
          <Button variant="primary" size="lg" onClick={() => onAnswer('save')} autoFocus data-testid="unsaved-save">{operation ? 'Save and continue' : (one ? 'Save' : 'Save All')}</Button>
        </div>
      </div>
    </BaseModal>
  );
}
