import { useEffect, useRef, useState } from 'react';
import { AlertCircle, AlertTriangle, Trash2, CheckCircle } from 'lucide-react';
import { Button, FIELD_CLASS } from '../../ui/primitives';
import BaseModal, { DIALOG_Z_INDEX } from './BaseModal';

/**
 * ConfirmationModal - Simple confirmation dialog
 *
 * Features:
 * - Pre-styled for different types (danger, warning, info, success)
 * - Icon support
 * - Customizable button labels
 * - Enter to confirm, Escape to cancel
 * - Optional typed confirmation: require the user to type an exact phrase
 *   before the confirm button is enabled (for highly destructive actions)
 *
 * @param {boolean} isOpen - Whether modal is visible
 * @param {function} onConfirm - Callback when user confirms
 * @param {function} onCancel - Callback when user cancels
 * @param {string} title - Dialog title
 * @param {string|ReactNode} message - Dialog message (can be string or JSX)
 * @param {string} type - Type: 'danger', 'warning', 'error', 'info', 'success' (default: 'info')
 * @param {string} confirmLabel - Confirm button text (default: "Confirm")
 * @param {string} cancelLabel - Cancel button text (default: "Cancel")
 * @param {boolean} showIcon - Show icon based on type (default: true)
 * @param {string} confirmPhrase - If set, user must type this exact phrase to
 *   enable the confirm button (case-sensitive). Enter only confirms once the
 *   phrase matches. (optional)
 * @param {boolean} alert - A message to acknowledge, not a question: one
 *   button (confirmLabel, "OK" by default) that has the focus, no Cancel.
 *   Enter, Escape, the button and a click beside the dialog all close it
 *   through onConfirm (onCancel is not needed). The focus stays inside and
 *   returns to `returnFocusTo`, else to where it was. (default: false)
 * @param {Element|function} returnFocusTo - Passed to BaseModal for an alert
 *   (see there)
 */
export default function ConfirmationModal({
  isOpen,
  onConfirm,
  onCancel,
  title,
  message,
  type = 'info',
  confirmLabel,
  cancelLabel = 'Cancel',
  showIcon = true,
  confirmPhrase = null,
  alert = false,
  returnFocusTo = null,
}) {
  const [typedPhrase, setTypedPhrase] = useState('');
  // An alert's one button takes the focus once the dialog is up: an effect, after BaseModal's focus trap has put
  // the focus on the panel (a layout effect, which would take it back from an autoFocus), so Enter and Space
  // answer at once
  const okRef = useRef(null);
  useEffect(() => {
    if (isOpen && alert && !confirmPhrase) okRef.current?.focus({ preventScroll: true });
  }, [isOpen, alert, confirmPhrase]);

  const phraseMatches = !confirmPhrase || typedPhrase === confirmPhrase;
  // Type-specific styling
  const typeConfig = {
    danger: {
      icon: Trash2,
      iconColor: 'text-(--chart-bad)',
      iconBg: 'bg-(--status-danger-bg)',
      variant: 'dangerSolid',
    },
    warning: {
      icon: AlertTriangle,
      iconColor: 'text-(--chart-warn)',
      iconBg: 'bg-(--status-warning-bg)',
      variant: 'warning',
    },
    error: {
      icon: AlertCircle,
      iconColor: 'text-(--chart-bad)',
      iconBg: 'bg-(--status-danger-bg)',
      variant: 'dangerSolid',
    },
    info: {
      icon: AlertCircle,
      iconColor: 'text-(--chart-info)',
      iconBg: 'bg-(--status-info-bg)',
      variant: 'primary',
    },
    success: {
      icon: CheckCircle,
      iconColor: 'text-(--chart-good)',
      iconBg: 'bg-(--status-success-bg)',
      variant: 'success',
    },
  };

  // an alert's one button is the primary one, whatever the type: there is nothing to warn about in OK
  const config = { ...(typeConfig[type] || typeConfig.info), ...(alert ? { variant: 'primary' } : null) };
  const Icon = config.icon;

  // Reset the typed phrase on confirm/cancel so a re-open starts clean
  const handleConfirm = () => {
    if (!phraseMatches) return;
    setTypedPhrase('');
    onConfirm();
  };

  const handleCancel = () => {
    setTypedPhrase('');
    if (alert && !onCancel) onConfirm();   // an alert has one way out
    else onCancel();
  };

  // Handle Enter key for confirm
  const handleKeyPress = (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      handleConfirm();
    }
  };

  return (
    <BaseModal
      isOpen={isOpen}
      onClose={handleCancel}
      testId="confirmation-modal"
      ariaLabel={title}
      className="max-w-md w-full rounded-lg"
      // Confirmations can be opened from inside always-on-top floating widgets
      // (e.g. the FloatingQuiz game window at z-index 2147483647). BaseModal
      // portals to document.body, escaping the widget's stacking context, so a
      // default z-50 backdrop would paint BEHIND the widget. DIALOG_Z_INDEX
      // ties the widget tier, and the dialog's later portal mount wins the tie
      // (equal z-index paints in DOM order). See tier table in BaseModal.jsx.
      zIndex={DIALOG_Z_INDEX}
      trapFocus={alert}
      returnFocusTo={returnFocusTo}
    >
      <div className="p-6" onKeyDown={handleKeyPress}>
        {/* Icon and Title */}
        <div className="flex items-start gap-4 mb-4">
          {showIcon && (
            <div className={`p-3 rounded-full ${config.iconBg} shrink-0`}>
              <Icon size={24} className={config.iconColor} />
            </div>
          )}
          <div className="flex-1">
            <h3 className="text-lg font-semibold text-os-text-primary mb-2">
              {title}
            </h3>
            <div className="ra-reading ra-reading-sm text-sm text-os-text-secondary">
              {message}
            </div>

            {/* Typed confirmation input */}
            {confirmPhrase && (
              <div className="mt-3">
                <p className="text-sm text-os-text-primary mb-2">
                  To confirm, type{' '}
                  <code className="bg-(--status-danger-bg) px-2 py-1 rounded-xs text-(--status-danger-fg) font-semibold">
                    {confirmPhrase}
                  </code>{' '}
                  below:
                </p>
                <input
                  type="text"
                  value={typedPhrase}
                  onChange={(e) => setTypedPhrase(e.target.value)}
                  placeholder={`Type: ${confirmPhrase}`}
                  className={`${FIELD_CLASS} focus:border-(--chart-bad) focus-visible:ring-(--chart-bad)/40`}
                  autoFocus
                />
              </div>
            )}
          </div>
        </div>

        {/* Actions */}
        <div className="flex items-center justify-end gap-2 mt-6">
          {!alert && <Button variant="secondary" size="lg" onClick={handleCancel} autoFocus={!confirmPhrase} data-testid="confirm-cancel">{cancelLabel}</Button>}
          <Button variant={config.variant} size="lg" onClick={handleConfirm} disabled={!phraseMatches} ref={okRef} data-testid="confirm-ok">{confirmLabel || (alert ? 'OK' : 'Confirm')}</Button>
        </div>
      </div>
    </BaseModal>
  );
}
