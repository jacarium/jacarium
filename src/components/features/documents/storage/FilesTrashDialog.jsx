import { useCallback, useEffect, useState } from 'react';
import { Folder, Trash2 } from 'lucide-react';
import FormModal from '../../../common/modals/FormModal';
import ItemList from '../../../common/sidebar/ItemList';
import { SELECTED_ROW } from '../../../common/sidebar/selectionStyle';
import { Button, ConfirmationModal, EmptyState, Note } from '../../../ui';
import { useMultiSelect, useSelectionState } from '../../../../hooks/useMultiSelect';
import { deleteFsTrash, emptyFsTrash, folderOf, listFsTrash, restoreFsTrash } from '../../../../storage/fsLibrary';
import { normalizeTrashTotals, setFilesTrashTotals, trashSummary } from '../../../../utils/filesTrash';
import { FILE_TYPE_ICONS, fileKind } from '../../../../utils/fileTypeIcons';
import { middleEllipsis } from '../../../../utils/middleEllipsis';
import { formatBytes, plural } from './storageText';

const SCOPE = 'files-trash';
const when = (ms) => { const d = new Date(ms); return Number.isFinite(d.getTime()) ? d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : ''; };
/** "docs/deep/", "the top level", or - not known - where Restore will put it. */
const placeOf = (item) => (item.path == null ? 'Original location unknown (restores to the top level)' : `From ${folderOf(item.path) ? middleEllipsis(`${folderOf(item.path)}/`, 40) : 'the top level'}`);
const sizeOf = (item) => `${item.capped ? 'at least ' : ''}${formatBytes(item.size)}${item.folder ? `, ${plural(item.files, 'file')}` : ''}`;

/**
 * The Trash of the Files folder, where Files has one of its own (a self-hosted server: Delete moves a file or a
 * folder into the folder's `.trash`; the desktop app uses the system trash and never shows this).
 *
 * What is in it, newest first - the name, where it was, when it was deleted, its size - with, in the header,
 * how much that is in all ("12 items · 340 MB") next to Empty Trash. From a row: Restore (back where it was; a
 * folder that is gone is made again; when something is there now, it asks: keep both - the restored one under a
 * new name - or cancel) and Delete permanently. Several rows are selected as in every list (Cmd / Ctrl-click,
 * Shift-click, "Select multiple", Cmd / Ctrl+A; the footer says "N selected") and restored or deleted together.
 * Deleting for good, one item, several or all of them, asks first (the shared confirmation).
 *
 * Built from the shared parts: FormModal, ItemList and the selected-row look, the multi-select hook, Button,
 * Note, EmptyState, ConfirmationModal.
 *
 * @param {boolean} isOpen
 * @param {function} onClose
 * @param {function} [onChanged]  something was restored: the tree is read again
 */
export default function FilesTrashDialog({ isOpen, onClose, onChanged }) {
  const [listing, setListing] = useState(null);      // { items, count, size, capped } | null (loading)
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(null);      // { tone, text }: what the last action did
  const [confirming, setConfirming] = useState(null); // { kind: 'delete' | 'empty' | 'conflict', ... }
  const selection = useSelectionState();
  const items = listing?.items || [];
  const selected = selection.selected.filter((id) => items.some((i) => i.id === id));

  const load = useCallback(async () => {
    try {
      const answer = await listFsTrash();
      setListing(answer);
      setFilesTrashTotals(answer);
      setError(null);
      return answer;
    } catch (e) {
      setError(e.message || 'The trash could not be read.');
      setListing((prev) => prev || { items: [], count: 0, size: 0, capped: false });
      return null;
    }
  }, []);
  // (the dialog is mounted when it opens - FilesSidebar - so it starts clean, and reads the trash then)
  useEffect(() => {
    if (!isOpen) return undefined;
    let cancelled = false;
    (async () => {
      let answer = null; let failure = null;
      try { answer = await listFsTrash(); } catch (e) { failure = e.message || 'The trash could not be read.'; }
      if (cancelled) return;
      setListing(answer || { items: [], count: 0, size: 0, capped: false });
      setError(failure);
      if (answer) setFilesTrashTotals(answer);
    })();
    return () => { cancelled = true; };
  }, [isOpen]);

  const multi = useMultiSelect({
    scope: SCOPE, selecting: selection.selecting, selected, onChange: selection.change, onEnd: selection.end,
    allIds: () => items.map((i) => i.id),
    keys: 'own',   // (the app's selection keys stand down under a dialog: Cmd / Ctrl+A is the list's own)
  });

  /** Run one action over the trash: the list and the totals are read again after it, whatever it did. */
  const act = async (fn) => {
    setBusy(true); setMessage(null);
    try { await fn(); } catch (e) { setMessage({ tone: 'danger', text: e.message || 'That did not work.' }); }
    await load();
    setBusy(false);
  };

  /** Restore: each where it was. What is in the way is asked about once, for all of them. */
  const restore = (targets, { keepBoth = false } = {}) => act(async () => {
    const conflicts = []; const failed = []; let done = 0;
    for (const item of targets) {
      try { await restoreFsTrash(item.id, { keepBoth }); done += 1; }
      catch (e) { if (e.code === 'exists') conflicts.push(item); else failed.push(`${item.name}: ${e.message || 'not restored'}`); }
    }
    if (done) { onChanged?.(); selection.end(); }
    if (failed.length) setMessage({ tone: 'danger', text: `${done ? `${plural(done, 'item')} restored. ` : ''}Not restored - ${failed.join('; ')}` });
    else if (done) setMessage({ tone: 'success', text: `${plural(done, 'item')} restored${keepBoth ? ' under a new name' : ''}.` });
    if (conflicts.length) setConfirming({ kind: 'conflict', items: conflicts });
  });
  const deleteForGood = (targets) => act(async () => {
    const result = await deleteFsTrash(targets.map((i) => i.id));
    selection.end();
    setMessage(result.failed.length
      ? { tone: 'danger', text: `${plural(result.deleted, 'item')} deleted, ${result.failed.length} not: ${result.failed[0].message || 'it could not be deleted'}` }
      : { tone: 'success', text: `${plural(result.deleted, 'item')} deleted permanently (${formatBytes(result.size)}).` });
  });
  const empty = () => act(async () => {
    const result = await emptyFsTrash();
    selection.end();
    setMessage({ tone: 'success', text: `Trash emptied: ${plural(result.deleted, 'item')}, ${formatBytes(result.size)}.` });
  });

  const totals = listing ? normalizeTrashTotals(listing) : null;
  const chosen = items.filter((i) => selected.includes(i.id));
  const sizeOfAll = (list) => `${list.some((i) => i.capped) ? 'at least ' : ''}${formatBytes(list.reduce((sum, i) => sum + (i.size || 0), 0))}`;
  const conflictItems = confirming?.kind === 'conflict' ? confirming.items : [];

  return (
    <>
      <FormModal
        isOpen={isOpen}
        onClose={onClose}
        title="Trash"
        size="lg"
        testId="files-trash-dialog"
        // (Esc: a confirmation closes itself; a selection ends first; then the dialog)
        onEscape={() => { if (confirming) return; if (selection.selecting) selection.end(); else onClose(); }}
        footerHint={selection.selecting ? `${selected.length} selected` : 'Deleted files stay here, and use space, until you delete them permanently.'}
        footer={(
          <>
            {selection.selecting && (
              <>
                <Button size="sm" disabled={busy || chosen.length === 0} onClick={() => restore(chosen)} data-testid="files-trash-restore-selected">Restore</Button>
                <Button size="sm" variant="danger" disabled={busy || chosen.length === 0} onClick={() => setConfirming({ kind: 'delete', items: chosen })} data-testid="files-trash-delete-selected">Delete permanently</Button>
              </>
            )}
            <Button size="sm" onClick={onClose} data-testid="files-trash-close">Close</Button>
          </>
        )}
      >
        <div data-testid="files-trash" className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm text-os-text-secondary" role="status" data-testid="files-trash-totals">{totals ? trashSummary(totals) : 'Reading…'}</span>
            <div className="flex items-center gap-2">
              <Button size="sm" disabled={busy || items.length === 0} onClick={selection.toggleMode} data-testid="files-trash-select">{selection.selecting ? 'Cancel selection' : 'Select multiple'}</Button>
              <Button size="sm" variant="danger" disabled={busy || items.length === 0} onClick={() => setConfirming({ kind: 'empty' })} data-testid="files-trash-empty">Empty Trash</Button>
            </div>
          </div>
          {error && <Note tone="warning" testId="files-trash-error">{error}</Note>}
          {message && <Note tone={message.tone} testId="files-trash-message">{message.text}</Note>}
          {listing && items.length === 0 && !error && (
            <EmptyState compact icon={Trash2} testId="files-trash-none" title="The Trash is empty" description="What you delete in Files comes here first, and can be restored." />
          )}
          {items.length > 0 && (
            <div
              {...multi.scopeProps}
              tabIndex={0}
              aria-label="Items in the Trash"
              className="border border-os-border rounded-sm max-h-[50vh] overflow-y-auto focus:outline-hidden focus-visible:ring-1 focus-visible:ring-os-blue"
              data-testid="files-trash-list"
            >
              <ItemList
                items={items}
                selectionMode={selection.selecting}
                isItemSelected={(item) => selection.selecting && selected.includes(item.id)}
                getItemClassName={(item, { isSelected }) => `group relative px-4 py-2 cursor-default transition-colors border-l-4 border-b border-b-os-border last:border-b-0 ${isSelected ? SELECTED_ROW : 'border-l-transparent hover:bg-os-card-secondary'}`}
                onItemClick={(item, e) => { multi.click(e, item.id); }}
                renderItem={(item) => {
                  const TypeIcon = item.folder ? Folder : FILE_TYPE_ICONS[fileKind(item.name)];
                  return (
                    <div className="flex items-center gap-3" data-testid="files-trash-item" data-trash-id={item.id} data-trash-name={item.name}>
                      <TypeIcon size={14} className="text-os-text-muted shrink-0" aria-hidden="true" />
                      <div className="min-w-0 flex-1">
                        <div className="text-sm text-os-text-primary truncate" title={item.path || item.name}>{item.name}</div>
                        <div className="text-xs text-os-text-muted truncate">
                          <span data-testid="files-trash-item-place">{placeOf(item)}</span>{' · '}<span data-testid="files-trash-item-when">Deleted {when(item.deletedAt)}</span>{' · '}<span data-testid="files-trash-item-size">{sizeOf(item)}</span>
                        </div>
                      </div>
                      {!selection.selecting && (
                        <div className="flex items-center gap-2 shrink-0">
                          <Button size="sm" disabled={busy} onClick={(e) => { e.stopPropagation(); restore([item]); }} data-testid="files-trash-item-restore">Restore</Button>
                          <Button size="sm" variant="danger" disabled={busy} onClick={(e) => { e.stopPropagation(); setConfirming({ kind: 'delete', items: [item] }); }} data-testid="files-trash-item-delete" aria-label={`Delete ${item.name} permanently`}>Delete…</Button>
                        </div>
                      )}
                    </div>
                  );
                }}
              />
            </div>
          )}
        </div>
      </FormModal>

      {confirming?.kind === 'delete' && (
        <ConfirmationModal
          isOpen={true}
          onCancel={() => setConfirming(null)}
          onConfirm={() => { const targets = confirming.items; setConfirming(null); deleteForGood(targets); }}
          title="Delete Permanently"
          message={`${confirming.items.length === 1 ? `Delete "${middleEllipsis(confirming.items[0].name, 48)}"` : `Delete ${plural(confirming.items.length, 'item')}`} (${sizeOfAll(confirming.items)}) permanently? This cannot be undone.`}
          confirmLabel="Delete Permanently"
          type="danger"
        />
      )}
      {confirming?.kind === 'empty' && (
        <ConfirmationModal
          isOpen={true}
          onCancel={() => setConfirming(null)}
          onConfirm={() => { setConfirming(null); empty(); }}
          title="Empty Trash"
          message={`Delete everything in the Trash permanently - ${plural(items.length, 'item')}, ${sizeOfAll(items)}? This cannot be undone.`}
          confirmLabel="Empty Trash"
          type="danger"
        />
      )}
      {confirming?.kind === 'conflict' && (
        <ConfirmationModal
          isOpen={true}
          onCancel={() => setConfirming(null)}
          onConfirm={() => { const targets = conflictItems; setConfirming(null); restore(targets, { keepBoth: true }); }}
          title="Already There"
          message={`${conflictItems.length === 1
            ? `"${middleEllipsis(conflictItems[0].name, 48)}" already exists ${conflictItems[0].path != null && folderOf(conflictItems[0].path) ? `in ${middleEllipsis(`${folderOf(conflictItems[0].path)}/`, 40)}` : 'at the top level'}.`
            : `${plural(conflictItems.length, 'item')} already exist where they were: ${conflictItems.slice(0, 5).map((i) => i.name).join(', ')}${conflictItems.length > 5 ? ' …' : ''}.`} Keep both? The restored ${conflictItems.length === 1 ? 'one gets' : 'ones get'} a new name ("name 2"); nothing is replaced.`}
          confirmLabel="Keep Both"
          type="warning"
        />
      )}
    </>
  );
}
