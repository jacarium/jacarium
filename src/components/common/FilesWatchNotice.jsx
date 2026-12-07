import { useEffect, useRef, useState } from 'react';
import { CloseButton, Code } from '../ui';
import { useFsLibrary } from '../../hooks/useFsLibrary';
import { filesWatchWarning } from '../../utils/filesWatchNotice';

/**
 * The status bar's item for "the Files folder cannot be watched": shown only while the host of Files compares the
 * folder every few seconds because a limit of the system is used up (the words, and when: src/utils/
 * filesWatchNotice.js). A short label in the warning colour - plain text, no icon; a click opens a small panel above the bar - not a modal: the page
 * stays usable, Escape, the close button or a second click close it - with four lines: what Files does instead,
 * the numbers (the limit, what is in use, who holds most), the fix, and the command that raises the limit (text
 * that can be selected and copied). The item goes when the folder is watched again - the host says so by itself.
 *
 * Like the home-server version item beside it (AppStatusBar.jsx): the bar's text size, the theme's status tokens,
 * the shared close button and code style; nothing of its own.
 */
export default function FilesWatchNoticeItem() {
  const warning = filesWatchWarning(useFsLibrary());
  // (its own component: when the warning goes - the folder is watched again - the panel's state goes with it,
  // and a later warning starts closed)
  return warning ? <WarningItem warning={warning} /> : null;
}

function WarningItem({ warning }) {
  const [open, setOpen] = useState(false);
  const buttonRef = useRef(null);
  const showing = open;
  useEffect(() => {
    if (!showing) return undefined;
    const onKey = (event) => { if (event.key === 'Escape') { setOpen(false); buttonRef.current?.focus(); } };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [showing]);
  return (
    <div className="relative flex items-center" data-testid="status-bar-files-watch">
      <button
        ref={buttonRef}
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={showing}
        aria-controls="status-bar-files-watch-panel"
        className="flex items-center gap-1 px-1.5 py-0.5 rounded-sm whitespace-nowrap text-(--chart-warn) hover:bg-os-card-secondary focus:outline-hidden focus-visible:ring-2 focus-visible:ring-os-blue/40"
      >
        {warning.label}
      </button>
      {showing && (
        <div
          id="status-bar-files-watch-panel"
          role="dialog"
          aria-label={warning.label}
          data-testid="status-bar-files-watch-panel"
          className="absolute bottom-full right-0 mb-1 z-50 w-[min(30rem,calc(100vw-1rem))] rounded-sm border border-os-border bg-os-modal px-3 py-2 text-xs text-os-text-secondary shadow-sm select-text"
        >
          <div className="flex items-start gap-2">
            <div className="min-w-0 flex-1">
              <p className="font-medium text-os-text-primary">{warning.label}</p>
              <p className="mt-0.5">{warning.summary}</p>
              {warning.numbers && <p className="mt-0.5 text-os-text-primary" data-testid="status-bar-files-watch-facts">{warning.numbers}</p>}
              <p className="mt-0.5">{warning.fix}</p>
              {warning.command && <p className="mt-1 break-all" data-testid="status-bar-files-watch-command"><Code>{warning.command}</Code></p>}
            </div>
            <CloseButton onClick={() => { setOpen(false); buttonRef.current?.focus(); }} label="Close" />
          </div>
        </div>
      )}
    </div>
  );
}
