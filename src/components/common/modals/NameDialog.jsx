import { useState } from 'react';
import BaseModal from './BaseModal';
import { Button, Field, ModalFooter, ModalHeader, TextInput } from '../../ui';

/**
 * A one-field dialog that asks for a name (the Files section's "New Folder", the new category of "Move to
 * Category" > "Create New" in the Workflows and Kanban lists): Enter confirms, Escape cancels,
 * a refusal from the caller (the name exists, a character that is not allowed) is shown under the field and the
 * dialog stays open.
 *
 * @param {boolean} isOpen
 * @param {string} title
 * @param {string} label
 * @param {string} [hint]
 * @param {string} confirmText
 * @param {(name: string) => Promise<void>} onConfirm  rejects with an Error whose message is shown
 * @param {function} onClose
 */
export default function NameDialog(props) {
  // mounted while open: every opening starts empty (or from initialValue)
  return props.isOpen ? <NameDialogBody {...props} /> : null;
}

function NameDialogBody({ isOpen, title, label, hint, confirmText = 'Create', initialValue = '', onConfirm, onClose, testId = 'name-dialog' }) {
  const [name, setName] = useState(initialValue);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const confirm = async () => {
    if (!name.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      await onConfirm(name.trim());
      onClose();
    } catch (e) {
      setError(e.message || 'That name cannot be used.');
      setBusy(false);
    }
  };
  return (
    <BaseModal isOpen={isOpen} onClose={onClose} className="max-w-md w-full rounded-lg" trapFocus testId={testId} ariaLabel={title}>
      <ModalHeader title={title} onClose={onClose} />
      <div className="p-4">
        <Field label={label} htmlFor={`${testId}-input`} hint={hint} error={error}>
          <TextInput
            id={`${testId}-input`} value={name} autoFocus data-testid={`${testId}-input`}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); confirm(); } }}
          />
        </Field>
      </div>
      <ModalFooter>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="primary" onClick={confirm} disabled={!name.trim() || busy} data-testid={`${testId}-confirm`}>{confirmText}</Button>
      </ModalFooter>
    </BaseModal>
  );
}
