import { useState } from 'react';
import BaseModal from '../../../common/modals/BaseModal';
import { Button, Checkbox, Field, ModalFooter, ModalHeader, Note, Radio, TextInput } from '../../../ui';
import { chooseFsFolder, openFsLibrary } from '../../../../storage/fsLibrary';
import PathText from '../../../common/PathText';
import { middleEllipsis } from '../../../../utils/middleEllipsis';
import { filesWatchHint } from '../../../../utils/filesWatchNotice';

/**
 * "Show Files from a folder": the first time (and whenever the folder is changed) the user picks the folder the
 * FILES section shows.
 *
 *  - The folder is picked with the native folder picker, in the main process ("Choose..."): this dialog only ever
 *    holds what the main process tells it to show - the folder's display path and a preview of what is in it.
 *  - "Use an existing folder" shows the Markdown files already there; "Create a new empty folder" starts a fresh
 *    library (in the chosen folder when it is empty, else in a new "Jacarium" folder inside it - the hint says
 *    which).
 *  - Nothing of the Documents library is copied into the folder, and nothing in the folder is changed by choosing it.
 *
 * @param {boolean} isOpen
 * @param {function} onClose
 * @param {object} current  the library's state now ({ root, watch }): the folder shown before one is picked
 * @param {function} onOpened  called with the new state once FILES shows the folder
 * @param {Element|function} [returnFocusTo]
 */
export default function FolderDialog(props) {
  // mounted while open: every opening starts from the folder as it is now, nothing left from the last time
  return props.isOpen ? <FolderDialogBody {...props} /> : null;
}

function FolderDialogBody({ isOpen, onClose, current = null, onOpened, returnFocusTo = null }) {
  const [choice, setChoice] = useState(null);       // the picker's answer: { folder, preview, empty, newFolder }
  const [mode, setMode] = useState('existing');
  const [watch, setWatch] = useState(() => (current ? current.watch !== false : true));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const folder = choice ? choice.folder : (current && current.root) || '';
  const canOpen = !busy && (!!choice || (!!current?.root && !current.missing));

  const choose = async () => {
    setError(null);
    setBusy(true);
    try {
      const answer = await chooseFsFolder();
      if (answer) {
        setChoice(answer);
        // an empty folder has nothing to "use": start fresh in it
        setMode(answer.empty ? 'new' : 'existing');
      }
    } catch (e) {
      setError(e.message || 'The folder could not be used.');
    } finally {
      setBusy(false);
    }
  };

  const open = async () => {
    setError(null);
    setBusy(true);
    try {
      const state = await openFsLibrary({ mode: choice ? mode : 'existing', watch });
      onOpened?.(state);
      onClose();
    } catch (e) {
      setError(e.message || 'The folder could not be opened.');
      setBusy(false);
    }
  };

  const preview = choice?.preview || null;

  return (
    <BaseModal isOpen={isOpen} onClose={onClose} className="max-w-lg w-full rounded-lg" trapFocus returnFocusTo={returnFocusTo} testId="storage-folder-dialog" ariaLabel="Show Files from a folder">
      <ModalHeader
        title="Show Files from a folder"
        subtitle="Jacarium will read and write plain Markdown files in a folder. The folder is a separate library: your documents are not copied into it."
        onClose={onClose}
      />
      <div className="p-4 space-y-4">
        <Field label="Folder" htmlFor="storage-folder-path" hint={folder ? null : 'Choose the folder that holds, or will hold, your Markdown files.'}>
          <div className="flex items-center gap-2">
            {/* (a long path is shortened in the middle; the whole path is the field's tooltip and accessible name) */}
            <TextInput id="storage-folder-path" mono readOnly value={middleEllipsis(folder, 44)} title={folder} aria-label={folder ? `Folder: ${folder}` : 'Folder'} data-full-path={folder} placeholder="No folder chosen" data-testid="storage-folder-path" aria-readonly="true" />
            <Button onClick={choose} disabled={busy} data-testid="storage-folder-choose">Choose…</Button>
          </div>
        </Field>

        {choice && (
          <fieldset className="space-y-2">
            <legend className="sc-label block text-xs text-os-text-primary mb-1.5">Which folder should Jacarium use?</legend>
            <Radio
              name="storage-folder-mode" value="existing" checked={mode === 'existing'} onChange={setMode} testId="storage-folder-existing"
              label="Use an existing folder" hint={`Show the Markdown files already in ${middleEllipsis(choice.folder, 40)}.`}
              className="rounded-sm border border-os-border p-3"
            />
            <Radio
              name="storage-folder-mode" value="new" checked={mode === 'new'} onChange={setMode} testId="storage-folder-new"
              label="Create a new empty folder"
              hint={choice.empty ? `Start a fresh file library in ${middleEllipsis(choice.newFolder, 40)} (it is empty).` : `Start a fresh file library in a new folder: ${middleEllipsis(choice.newFolder, 40)}.`}
              className="rounded-sm border border-os-border p-3"
            />
          </fieldset>
        )}

        {preview && mode === 'existing' && (
          <div className="sc-info rounded-sm border border-os-border bg-os-card-secondary p-3 font-mono text-xs text-os-text-secondary" data-testid="storage-folder-preview" aria-label="What is in the folder">
            <PathText path={`${choice.folder}/`} max={48} className="text-os-text-primary" />
            {preview.folders.map((f) => (
              <div key={f.name} className="flex gap-3"><span className="min-w-0 truncate" title={f.name}>├─ {middleEllipsis(f.name, 36)}/</span><span className="shrink-0 text-os-text-muted">{f.files} .md</span></div>
            ))}
            <div className="text-os-text-muted">
              └─ {preview.moreFolders > 0 ? `…${preview.moreFolders} more folder${preview.moreFolders === 1 ? '' : 's'} · ` : ''}
              {preview.totalFiles}{preview.truncated ? '+' : ''} file{preview.totalFiles === 1 ? '' : 's'} found
            </div>
          </div>
        )}

        <Checkbox checked={watch} onChange={setWatch} testId="storage-folder-watch" label="Watch the folder for edits made in other apps" hint={`An open file reloads when it changes on disk; if you have unsaved edits you are asked which version to keep.${!choice && filesWatchHint(current) ? ` ${filesWatchHint(current)}` : ''}`} />

        {error && <Note tone="danger" testId="storage-folder-error">{error}</Note>}
      </div>
      <ModalFooter note="Hide Files again from the ≡ menu › View. Nothing is deleted.">
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="primary" onClick={open} disabled={!canOpen} data-testid="storage-folder-open">Show Files</Button>
      </ModalFooter>
    </BaseModal>
  );
}
