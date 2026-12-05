import { AlertTriangle } from 'lucide-react';
import { Button } from '../../ui';
import BaseModal, { DIALOG_Z_INDEX } from '../../common/modals/BaseModal';
import PathText from '../../common/PathText';
import { answerBlockConfirm, useBlockConfirm } from '../../../utils/runBlocks';

/**
 * The question before a document's code block is run (src/utils/runBlocks.js has the rules): the app's shared
 * confirmation dialog (the same BaseModal, icon badge, title and footer of shared Buttons as
 * UnsavedFilesDialog) - what will run (the block's first lines, as text), with which interpreter, in which
 * folder, and why it is asked:
 *
 *   the first run of this document's code, or a block that changed since "Always" was chosen:
 *       Cancel / Always for this document / Run once
 *   a document shared with the user, or last edited by someone else: who, and no "Always"
 *       Cancel / Run once
 *
 * Cancel (also Escape, and a click outside) runs nothing. Nothing is focused that runs code: the focus starts
 * on the dialog itself (BaseModal's trapFocus), so Enter and Space do nothing until a button is chosen; Cancel
 * is the first button of the Tab order. One per window: RunPanelLayout mounts it.
 */
export default function RunBlockConfirm() {
  const pending = useBlockConfirm();
  if (!pending) return null;
  const { request, title, resolved, always, foreign, why, lines, more, where } = pending;
  // (a server keeps the answer per account; the desktop app on the device)
  const server = where === 'this server';
  const scope = server ? 'for your account on this server' : 'on this device';
  const rights = server ? 'It runs as a program in the server\'s runner, with your rights there: it can read, change and delete everything in your folder on the server, and use the network the runner has. Only run code you trust.' : 'It runs as a program with your rights: it can read, change and delete what you can. Only run code you trust.';
  const who = foreign && foreign.by ? foreign.by : '';
  const reason = foreign
    ? (foreign.reason === 'unknown'
      ? 'The server has not received this document yet (it is synchronised a moment after a change), so it cannot tell whose it is. It is asked about every time until it has.'
      : foreign.reason === 'shared'
      ? `This document is shared with you${who ? ` by ${who}` : ''}: its code was not written ${server ? 'by you' : 'on this device'}. It is asked about every time.`
      : `This document was last edited by ${who || 'someone else (another person or device)'}. It is asked about every time until you edit it yourself.`)
    : why === 'changed'
      ? 'This code block is new or has changed since you allowed this document\'s code.'
      : `This is the first time code from this document is run ${scope}.`;
  const alwaysNote = `Always: do not ask again, ${scope}, for this document's code blocks as they are now. A block that changes is asked about again.`;
  return (
    <BaseModal isOpen onClose={() => answerBlockConfirm(null)} testId="run-block-confirm" ariaLabel="Run this code block?" className="max-w-xl w-full rounded-lg" zIndex={DIALOG_Z_INDEX} trapFocus>
      <div className="p-6" data-testid="run-block-confirm-body" data-foreign={foreign ? foreign.reason : undefined} data-why={why}>
        <div className="flex items-start gap-4 mb-4">
          <div className="p-3 rounded-full bg-(--status-warning-bg) shrink-0">
            <AlertTriangle size={24} className="text-(--chart-warn)" aria-hidden="true" />
          </div>
          <div className="flex-1 min-w-0">
            <h3 className="text-lg font-semibold text-os-text-primary mb-2" data-testid="run-block-confirm-title">Run this code block?</h3>
            <div className="ra-reading ra-reading-sm text-sm text-os-text-secondary space-y-2">
              <p data-testid="run-block-confirm-what">
                <span className="text-os-text-primary">{title}</span>{` › block ${request.ordinal} (${request.info})`}
              </p>
              <p data-testid="run-block-confirm-reason">{reason}</p>
              <p data-testid="run-block-confirm-rights">{rights}</p>
            </div>
          </div>
        </div>
        <pre
          className="os-terminal font-mono text-xs leading-5 px-3 py-2 max-h-56 overflow-auto whitespace-pre-wrap break-words rounded-sm"
          tabIndex={0}
          aria-label="The code that will run"
          data-testid="run-block-confirm-code"
        >
          {lines.join('\n')}
          {more > 0 && <span className="os-terminal-muted">{`\n…and ${more} more ${more === 1 ? 'line' : 'lines'}`}</span>}
        </pre>
        <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs text-os-text-secondary">
          <dt>Interpreter</dt>
          <dd className="min-w-0 text-os-text-primary" data-testid="run-block-confirm-interpreter">
            {resolved.interpreter ? resolved.interpreter.label : 'None'}
            {resolved.interpreter && <span className="block text-os-text-muted"><PathText path={resolved.interpreter.path} max={56} /></span>}
          </dd>
          <dt>Runs in</dt>
          <dd className="min-w-0 text-os-text-primary" data-testid="run-block-confirm-cwd"><PathText path={resolved.cwd} max={56} /></dd>
        </dl>
        {always && <p className="mt-3 text-xs text-os-text-muted" data-testid="run-block-confirm-always-note">{alwaysNote}</p>}
        <div className="flex flex-wrap items-center justify-end gap-2 mt-6" data-testid="run-block-confirm-actions">
          <Button variant="secondary" size="lg" onClick={() => answerBlockConfirm(null)} data-testid="run-block-cancel">Cancel</Button>
          {always && <Button variant="secondary" size="lg" onClick={() => answerBlockConfirm('always')} data-testid="run-block-always">Always for this document</Button>}
          <Button variant="primary" size="lg" onClick={() => answerBlockConfirm('once')} data-testid="run-block-once">Run once</Button>
        </div>
      </div>
    </BaseModal>
  );
}
