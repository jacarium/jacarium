import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Download } from 'lucide-react';
import FloatingWindow from './common/FloatingWindow';
import BrandMark from '../brand/BrandMark';
import { Button, ExternalLink, Note } from './ui';
import { isDesktopApp } from '../utils/platform';
import { UPDATE_AVAILABLE_EVENT, renderNotes } from '../utils/updateNotes';

/**
 * "A new version is available" - the window the desktop app shows when the
 * release check (electron/update-check.cjs, main process) found a release
 * newer than the running one and not skipped. Same chrome as What's New
 * (FloatingWindow), with the release notes of every version between the
 * running one and the newest (the GitHub release bodies, Markdown from
 * CHANGELOG.md), rendered through marked + DOMPurify like every other
 * Markdown from outside the app (src/utils/updateNotes.js); links open in
 * the browser.
 *
 * Opens when the main process announces a release (onUpdateAvailable: the
 * scheduled check, or "Check now" in Settings), and on the
 * UPDATE_AVAILABLE_EVENT window event (Settings > About, "Show"). "Download"
 * opens the file for this installation (or the releases page); "Later"
 * closes it until the next check; "Skip this version" closes it for that
 * version - the next release opens it again.
 *
 * Help > Check for Updates... (the main process sends 'check-for-updates',
 * electron/help-menu.cjs) is answered HERE, in a window, every time: a small
 * "Check for Updates" window says "Checking for updates..." at once, then
 * turns into the release window, "You have the latest version", or "Could
 * not check for updates" with the reason and "Try again". (It used to hand
 * the two last outcomes to addNotification as success / warning toasts -
 * which ToastNotifications never draws, only 'confirm' ones - so the click
 * showed nothing at all unless a newer release existed.) It needs no
 * provider, works with the automatic check off, and sits on the floating
 * tier above Settings and every other dialog. A second click while the
 * check runs is ignored.
 *
 * The automatic check is off unless the user turned it on, so this window
 * only ever follows something the user chose. Desktop only: a browser on a
 * self-hosted server shows the administrator the server's own check in
 * Settings > About instead (UpdateSettings).
 */
export default function UpdateAvailable() {
  const [status, setStatus] = useState(null);
  const [isOpen, setIsOpen] = useState(false);
  // The answer to Help > Check for Updates...: null (nothing asked),
  // 'checking', 'latest' or { error }
  const [manual, setManual] = useState(null);
  const checking = useRef(false);

  useEffect(() => {
    if (!isDesktopApp() || !window.electronAPI?.onUpdateAvailable) return undefined;
    const unsubscribe = window.electronAPI.onUpdateAvailable((next) => {
      setStatus(next);
      if (next?.shouldShow) setIsOpen(true);
    });
    return () => { if (unsubscribe) unsubscribe(); };
  }, []);

  // One request now, with the answer always on screen
  const runManualCheck = useCallback(async () => {
    if (checking.current) return;
    checking.current = true;
    setManual('checking');
    try {
      if (typeof window.electronAPI?.updateCheckRun !== 'function') throw new Error('This window cannot reach the update check.');
      const next = await window.electronAPI.updateCheckRun();
      if (next) setStatus(next);
      if (next?.updateAvailable) {
        // (also when that version was skipped: the user asked)
        setManual(null);
        setIsOpen(true);
      } else if (!next || next.lastError) {
        setManual({ error: next?.lastError || 'The check did not finish.' });
      } else {
        setManual('latest');
      }
    } catch (error) {
      setManual({ error: String(error?.message || error) });
    } finally {
      checking.current = false;
    }
  }, []);

  useEffect(() => {
    if (!isDesktopApp() || !window.electronAPI?.onCheckForUpdates) return undefined;
    const unsubscribe = window.electronAPI.onCheckForUpdates(() => { runManualCheck(); });
    return () => { if (unsubscribe) unsubscribe(); };
  }, [runManualCheck]);

  // Settings > About ("Show") hands the status it already has
  useEffect(() => {
    function handleShow(event) {
      const next = event.detail || null;
      if (next) setStatus(next);
      if (next?.updateAvailable) setIsOpen(true);
    }
    window.addEventListener(UPDATE_AVAILABLE_EVENT, handleShow);
    return () => window.removeEventListener(UPDATE_AVAILABLE_EVENT, handleShow);
  }, []);

  const notesHtml = useMemo(() => renderNotes(status?.notes), [status?.notes]);

  if (manual) {
    const closeManual = () => setManual(null);
    const running = manual === 'checking';
    const failed = typeof manual === 'object';
    return (
      <FloatingWindow
        key="update-check"
        open
        onClose={closeManual}
        title="Check for Updates"
        icon={<BrandMark size={18} />}
        storageKey="updateCheckWindow"
        defaultSize={{ width: 440, height: 230 }}
        minWidth={320}
        minHeight={190}
      >
        <div className="flex flex-col h-full min-h-0" data-update-check={running ? 'checking' : failed ? 'error' : 'latest'}>
          <div className="flex-1 min-h-0 overflow-y-auto px-4 sm:px-5 py-4 space-y-2" role="status" aria-live="polite">
            {running && <p className="text-sm text-os-text-primary">Checking for updates...</p>}
            {manual === 'latest' && (
              <>
                <p className="text-sm font-semibold text-os-text-primary">You have the latest version</p>
                <p className="text-xs text-os-text-secondary">Jacarium {status?.currentVersion || ''} is the newest release.</p>
              </>
            )}
            {failed && (
              <>
                <p className="text-sm font-semibold text-os-text-primary">Could not check for updates</p>
                <Note tone="warning" testId="update-check-reason">{manual.error}</Note>
              </>
            )}
          </div>
          <div className="px-4 py-2.5 border-t border-os-border flex flex-wrap items-center justify-between gap-2 shrink-0">
            {status?.releasesPage ? <ExternalLink href={status.releasesPage} className="text-xs">All releases</ExternalLink> : <span />}
            <div className="flex items-center gap-2">
              {failed && <Button onClick={runManualCheck} data-update-check-retry="true">Try again</Button>}
              <Button variant={running ? 'secondary' : 'primary'} onClick={closeManual} data-update-check-close="true">Close</Button>
            </div>
          </div>
        </div>
      </FloatingWindow>
    );
  }

  if (!status || !status.updateAvailable) return null;

  const openExternal = (url) => {
    if (window.electronAPI?.openExternal) window.electronAPI.openExternal(url);
    else window.open(url, '_blank', 'noopener');
  };
  const later = () => setIsOpen(false);
  const skip = async () => {
    try {
      const next = await window.electronAPI?.updateCheckDismiss?.(status.latestVersion);
      if (next) setStatus(next);
    } catch { /* the window closes either way */ }
    setIsOpen(false);
  };
  // Sanitised HTML the app built itself from the release notes (renderNotes)
  const notes = { __html: notesHtml };

  return (
    <FloatingWindow
      key="update-available"
      open={isOpen}
      onClose={later}
      title="A new version is available"
      icon={<BrandMark size={18} />}
      storageKey="updateAvailableWindow"
      defaultSize={{ width: 720, height: 600 }}
      minWidth={420}
      minHeight={320}
    >
      <div className="flex flex-col h-full min-h-0" data-update-available="true">
        <div className="px-4 sm:px-5 pt-4 pb-3 border-b border-os-border shrink-0">
          <p className="text-sm text-os-text-primary">
            Jacarium <strong>{status.latestVersion}</strong> is out - you have {status.currentVersion}.
          </p>
          <p className="text-xs text-os-text-secondary mt-1">
            Updating keeps the app in step with your home server and your team. Here is what changed
            {status.releases.length > 1 ? ` in the ${status.releases.length} releases since your version` : ''}:
          </p>
          {status.lastError && (
            <Note tone="warning" className="mt-2" testId="update-stale-note">
              GitHub could not be reached just now ({status.lastError}); this is from the last check that worked.
            </Note>
          )}
        </div>
        <div
          tabIndex={0}
          role="region"
          aria-label="Release notes"
          className="flex-1 min-h-0 overflow-y-auto px-4 sm:px-5 py-4 outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-os-blue/40 markdown-preview text-sm"
          data-update-notes="true"
          dangerouslySetInnerHTML={notes}
        />
        <div className="px-4 py-2.5 border-t border-os-border flex flex-wrap items-center justify-between gap-2 shrink-0">
          <ExternalLink href={status.releasesPage} className="text-xs">All releases</ExternalLink>
          <div className="flex items-center gap-2">
            <Button onClick={skip} data-update-skip="true" title="Do not show this version again; the next release will">Skip this version</Button>
            <Button onClick={later} data-update-later="true">Later</Button>
            <Button variant="primary" onClick={() => openExternal(status.download.url)} data-update-download="true" title={status.download.name || status.download.url}>
              <Download size={14} />
              {status.download.label}
            </Button>
          </div>
        </div>
      </div>
    </FloatingWindow>
  );
}
