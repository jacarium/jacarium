import { AlertTriangle } from 'lucide-react';
import { Button } from '../../ui';
import BaseModal, { DIALOG_Z_INDEX } from '../../common/modals/BaseModal';
import { answerFolderTrust, useFolderTrustQuestion } from '../../../utils/runFolderTrust';

/**
 * The folder's question on a server (src/utils/runFolderTrust.js): asked once per account before the first
 * file or code block runs in the user's folder there, or the first terminal opens. It is the question the
 * desktop app asks with a native dialog (electron/run-ipc.cjs confirmTrust), with the same buttons and the same
 * meaning - in the app's shared confirmation dialog (RunBlockConfirm is its sibling), and with the words that
 * are true on a server: the program runs in the server's runner, with the user's rights THERE.
 *
 * Cancel (also Escape and a click outside) runs nothing. The focus starts on the dialog, not on a button that
 * runs code. One per window: RunPanelLayout mounts it.
 */
export default function RunFolderTrustConfirm() {
  const pending = useFolderTrustQuestion();
  if (!pending) return null;
  const terminal = pending.purpose === 'terminal';
  const block = pending.purpose === 'block';
  const title = terminal ? 'Open a terminal in your folder on this server?' : block ? 'Run code blocks in your folder on this server?' : 'Run code from your folder on this server?';
  const what = terminal
    ? 'A terminal runs the commands typed into it as programs in the server\'s runner, with your rights there.'
    : block
      ? 'Running a code block of a document starts it as a program in the server\'s runner, in your folder, with your rights there.'
      : 'Running a file starts it as a program in the server\'s runner, with your rights there.';
  return (
    <BaseModal isOpen onClose={() => answerFolderTrust(false)} testId="run-folder-trust" ariaLabel={title} className="max-w-xl w-full rounded-lg" zIndex={DIALOG_Z_INDEX} trapFocus>
      <div className="p-6" data-testid="run-folder-trust-body" data-purpose={pending.purpose}>
        <div className="flex items-start gap-4">
          <div className="p-3 rounded-full bg-(--status-warning-bg) shrink-0">
            <AlertTriangle size={24} className="text-(--chart-warn)" aria-hidden="true" />
          </div>
          <div className="flex-1 min-w-0">
            <h3 className="text-lg font-semibold text-os-text-primary mb-2" data-testid="run-folder-trust-title">{title}</h3>
            <div className="ra-reading ra-reading-sm text-sm text-os-text-secondary space-y-2">
              <p data-testid="run-folder-trust-what">{what} It can read, change and delete everything in your folder on the server, and use the network the runner has. It cannot reach other people&apos;s folders or the app&apos;s own data.</p>
              <p>Only run {block ? 'code' : 'files'} you trust. Jacarium will not ask again for your folder, for running files, code blocks or terminals.</p>
            </div>
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2 mt-6" data-testid="run-folder-trust-actions">
          <Button variant="secondary" size="lg" onClick={() => answerFolderTrust(false)} data-testid="run-folder-trust-cancel">Cancel</Button>
          <Button variant="primary" size="lg" onClick={() => answerFolderTrust(true)} data-testid="run-folder-trust-accept">{terminal ? 'Open Terminal' : 'Run'}</Button>
        </div>
      </div>
    </BaseModal>
  );
}
