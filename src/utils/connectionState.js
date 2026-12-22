/**
 * The connection indicator's state (src/components/common/ConnectionIndicator.jsx)
 * from the sync engine's status, the home-server version check, the browser's
 * network state and whether this is the desktop app. Pure, so it is unit-tested
 * directly:
 *
 *   state   'online' | 'syncing' | 'pending' | 'too-large' | 'offline' | 'update-required'
 *           ('too-large': connected and in sync, except for documents and sheets over the server's record size -
 *           they are kept on this device only, and the tooltip names them)
 *   reason  for 'offline': 'no-network' | 'not-linked' | 'signed-out' | 'auth' | 'unreachable'
 *   title   the tooltip, saying why
 */
const KEPT_LOCALLY = 'changes are kept on this device and sync when you reconnect';

/** Pure: the indicator's state from the live inputs (exported for tests). */
export function connectionState({ sync, versionCheck = null, networkOnline = true, desktop = false }) {
  if (!networkOnline) {
    return { state: 'offline', reason: 'no-network', title: `Offline - no network connection; ${KEPT_LOCALLY}` };
  }
  if (!sync?.enabled) {
    return desktop
      ? { state: 'offline', reason: 'not-linked', title: `Not linked to a home server (Settings > General > Home server) - ${KEPT_LOCALLY}` }
      : { state: 'offline', reason: 'signed-out', title: `Not connected to your home server - ${KEPT_LOCALLY}` };
  }
  if (sync.paused || versionCheck?.paused) {
    return { state: 'update-required', reason: 'version-mismatch', title: `Update required - synchronisation paused: ${sync.paused || versionCheck.title}` };
  }
  if (sync.syncing) {
    return { state: 'syncing', reason: null, title: 'Synchronising with your home server...' };
  }
  if (sync.lastError || versionCheck?.state === 'unreachable') {
    if (sync.lastErrorStatus === 401 || sync.lastErrorStatus === 403) {
      return { state: 'offline', reason: 'auth', title: `${desktop ? 'This profile is no longer signed in to its home server (Settings > General > Home server)' : 'Your session on the home server has expired - sign in again'}; ${KEPT_LOCALLY}` };
    }
    const detail = sync.lastError || versionCheck?.message || '';
    return { state: 'offline', reason: 'unreachable', title: `Home server unreachable - ${KEPT_LOCALLY}${detail ? ` (${detail}; click to retry)` : ' (click to retry)'}` };
  }
  if (sync.tooLarge > 0) {
    // connected, and everything else in sync: these are not sent at all
    const items = Array.isArray(sync.tooLargeItems) ? sync.tooLargeItems : [];
    const mb = (bytes) => `${Math.round(bytes / 1048576 * 10) / 10} MB`;
    const limit = items.length && items[0].limit ? ` (the limit is ${Math.round(items[0].limit / 1048576)} MB)` : '';
    const names = items.map((item) => `"${item.title || item.key}"${item.bytes ? ` ${mb(item.bytes)}` : ''}`).join(', ');
    const more = sync.tooLarge > items.length ? ` and ${sync.tooLarge - items.length} more` : '';
    const waiting = sync.pending > 0 ? `; ${sync.pending} other change(s) waiting to be sent (click to send now)` : '; everything else is in sync';
    // (what they are: documents, sheets - a Sheet is named as a sheet - or both; items not listed count as documents)
    const sheets = items.filter((item) => item.kind === 'sheet').length;
    const what = sheets > 0 && sheets === sync.tooLarge ? ['sheet', 'sheets'] : sheets === 0 ? ['document', 'documents'] : [null, 'documents and sheets'];
    const subject = sync.tooLarge === 1 ? `1 ${what[0]} is` : `${sync.tooLarge} ${what[1]} are`;
    return { state: 'too-large', reason: 'too-large', title: `Connected - ${subject} too large to synchronise${limit}: ${names}${more}. Kept on this device only${waiting}` };
  }
  if (sync.pending > 0) {
    return { state: 'pending', reason: null, title: `${sync.pending} change(s) waiting to be sent to your home server (click to send now)` };
  }
  return { state: 'online', reason: null, title: `Connected to your home server - in sync${sync.lastPullAt ? ` (${new Date(sync.lastPullAt).toLocaleTimeString()})` : ''}` };
}
