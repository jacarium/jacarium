import { useEffect, useState } from 'react';
import { AlertTriangle, Download, X } from 'lucide-react';
import { getLastVersionCheck, subscribeVersionCheck } from '../../utils/homeServer';

/**
 * The desktop's version against its home server (src/utils/homeServer.js):
 * nothing when they match; a small dismissible notice when the app versions
 * differ but the protocol is the same (with the server's downloads page);
 * a banner that cannot be dismissed while the protocols differ - sync is
 * paused then and the banner says which side to update.
 */
const DISMISSED_KEY = 'homeServerVersionNoticeDismissed';
const DISMISSED_EVENT = 'homeServerVersionNoticeDismissed';
const readDismissed = () => { try { return localStorage.getItem(DISMISSED_KEY) || ''; } catch { return ''; } };

/**
 * Is there a version notice to show, and which? { check, key, paused } or null (the versions match, there is no
 * home server, or this pair of versions was dismissed). The status bar's item reads it to know whether to show
 * itself; the notice below reads it for its text.
 */
// eslint-disable-next-line react-refresh/only-export-components -- the notice's own state, shared with the status bar's item
export function useHomeServerVersionNotice() {
  const [check, setCheck] = useState(() => getLastVersionCheck());
  const [dismissed, setDismissed] = useState(readDismissed);
  useEffect(() => subscribeVersionCheck(setCheck), []);
  useEffect(() => {
    const onDismissed = () => setDismissed(readDismissed());
    window.addEventListener(DISMISSED_EVENT, onDismissed);
    return () => window.removeEventListener(DISMISSED_EVENT, onDismissed);
  }, []);
  if (!check || check.state === 'same' || check.state === 'not-linked' || check.state === 'unreachable') return null;
  const key = `${check.desktop?.app}|${check.server?.app || (check.server?.legacy ? 'legacy' : '')}`;
  if (!check.paused && dismissed === key) return null;
  return {
    check, key, paused: !!check.paused,
    dismiss: () => { try { localStorage.setItem(DISMISSED_KEY, key); } catch { /* no storage */ } window.dispatchEvent(new CustomEvent(DISMISSED_EVENT)); },
  };
}

export default function HomeServerVersionNotice() {
  const notice = useHomeServerVersionNotice();
  if (!notice) return null;
  const { check } = notice;
  const open = (url) => { if (window.electronAPI?.openExternal) window.electronAPI.openExternal(url); else window.open(url, '_blank', 'noopener'); };
  const paused = check.paused;
  return (
    <div
      role={paused ? 'alert' : 'status'}
      data-testid="home-server-version-notice"
      data-state={check.state}
      className={`pointer-events-auto max-w-md rounded-sm border px-3 py-2 text-xs shadow-sm ${paused ?'bg-(--status-warning-bg) border-(--status-warning-border) text-(--status-warning-fg)':'bg-os-modal border-os-border text-os-text-secondary'}`}
    >
      <div className="flex items-start gap-2">
        {paused && <AlertTriangle size={14} className="mt-0.5 shrink-0" />}
        <div className="min-w-0 flex-1">
          <p className="font-medium text-os-text-primary">{check.title}</p>
          <p className="mt-0.5">{check.message}</p>
          {check.downloadsUrl && (check.state === 'server-newer' || (paused && check.server?.protocol > check.desktop?.protocol)) && (
            <button type="button" onClick={() => open(check.downloadsUrl)} className="mt-1 inline-flex items-center gap-1 text-(--chart-info) hover:underline">
               Download the matching desktop app from your home server
            </button>
          )}
        </div>
        {!paused && (
          <button type="button" aria-label="Dismiss" onClick={notice.dismiss} className="p-0.5 rounded-sm hover:bg-os-card-secondary">
            <X size={12} />
          </button>
        )}
      </div>
    </div>
  );
}
