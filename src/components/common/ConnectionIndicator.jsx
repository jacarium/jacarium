import { useEffect, useState } from 'react';
import { Cloud, CloudOff, RefreshCw } from 'lucide-react';
import { useSyncStatus } from '../../hooks/useSyncStatus';
import { syncNow } from '../../sync/syncEngine';
import { getLastVersionCheck, subscribeVersionCheck } from '../../utils/homeServer';
import { isDesktopApp } from '../../utils/platform';
import { connectionState } from '../../utils/connectionState';

/**
 * The connection indicator in the bottom-right status corner: whether this
 * client is connected to its home server. Online means the account's data
 * is synchronising with it (src/sync/syncEngine.js); offline means it is
 * not - no link (desktop) or no session (browser), the server unreachable,
 * the browser without a network, the session or device token expired - and
 * the tooltip says which. A version mismatch that pauses synchronisation is
 * its own state ("update required"). A document over the server's record
 * size is another ("too large"): the connection is fine and the rest is in
 * sync - the tooltip names the document and the limit. While a cycle runs the icon spins, and
 * a count shows the changes waiting to be sent; a click synchronises now.
 *
 * Nothing here is a setting: the state is derived from the sync engine, the
 * home-server version check (src/utils/homeServer.js) and the browser's
 * online/offline events.
 */

function useNetworkOnline() {
  const [online, setOnline] = useState(() => typeof navigator === 'undefined' || navigator.onLine !== false);
  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const up = () => setOnline(true);
    const down = () => setOnline(false);
    window.addEventListener('online', up);
    window.addEventListener('offline', down);
    return () => { window.removeEventListener('online', up); window.removeEventListener('offline', down); };
  }, []);
  return online;
}

const TONE = {
  online: 'text-(--chart-good)',
  syncing: 'text-os-text-secondary',
  pending: 'text-os-text-secondary',
  'too-large': 'text-(--chart-warn)',
  offline: 'text-(--chart-warn)',
  'update-required': 'text-(--chart-bad)',
};


/**
 * @param {'db'|'fs'|null} [library]  the library of the document the status bar is about (the Documents page's
 *   bar passes it through the slot). For a file the indicator states that the folder is not synchronised,
 *   in place of the account's state: one indicator, never two.
 */
export default function ConnectionIndicator({ library = null }) {
  const sync = useSyncStatus();
  const networkOnline = useNetworkOnline();
  const [versionCheck, setVersionCheck] = useState(() => getLastVersionCheck());
  useEffect(() => subscribeVersionCheck(setVersionCheck), []);
  const { state, reason, title } = connectionState({ sync, versionCheck, networkOnline, desktop: isDesktopApp() });
  const Icon = state === 'offline' || state === 'update-required' ? CloudOff : state === 'syncing' ? RefreshCw : Cloud;
  const className = `pointer-events-auto select-none flex items-center gap-1 px-1.5 py-1 rounded-sm text-xs bg-os-card border border-os-border shadow-xs ${TONE[state]}`;
  const content = (
    <>
      <Icon size={14} className={state === 'syncing' ? 'animate-spin' : ''} aria-hidden="true" />
      {sync.pending > 0 && state !== 'syncing' && <span>{sync.pending}</span>}
      {/* documents over the server's record size: connected (the cloud), with what is not synchronised said */}
      {state === 'too-large' && <span data-testid="connection-too-large">{`${sync.tooLarge} too large`}</span>}
    </>
  );
  // A file of the File System library: nothing about sync is shown at all (the folder is the user's own business).
  if (library === 'fs') return null;
  const common = { title, 'aria-label': title, 'data-testid': 'connection-indicator', 'data-state': state, 'data-reason': reason || undefined, className };
  // only a running sync engine can synchronise now; otherwise the badge is a plain status
  if (!sync.enabled) return <div role="status" {...common}>{content}</div>;
  return <button type="button" onClick={() => syncNow()} {...common}>{content}</button>;
}
