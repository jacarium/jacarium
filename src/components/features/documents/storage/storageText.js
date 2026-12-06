/** Small wording helpers shared by the storage menu, the status bar and the Files section. */

/** "1 file", "23 files". */
export const plural = (n, noun) => `${Number(n || 0).toLocaleString()} ${noun}${n === 1 ? '' : 's'}`;

/** "12.4 MB" (1024-based, one decimal from MB up). */
export function formatBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

/** How full a server's Files storage is before its line warns, and before it says "full". */
export const NEARLY_FULL = 0.9;
export const FULL = 0.98;
/** 'neutral' | 'warning' | 'danger' for a storage with `free` of `total` bytes left. */
export function usageTone(total, free) {
  if (!(total > 0) || !(free >= 0)) return 'neutral';
  const filled = 1 - free / total;
  return filled >= FULL ? 'danger' : filled >= NEARLY_FULL ? 'warning' : 'neutral';
}

/** "1 file changed outside Jacarium · reloaded" - the status bar's line after another app edited the folder. */
export function outsideChangeMessage(changed, reloaded) {
  if (!changed) return '';
  return `${plural(changed, 'file')} changed outside Jacarium${reloaded ? ' · reloaded' : ''}`;
}

/** What "show it in the file manager" is called here: Reveal in Finder (macOS), Show in Explorer (Windows), Show in Files. */
export function revealLabel() {
  const platform = typeof window !== 'undefined' ? window.electronAPI?.platform : null;
  return platform === 'darwin' ? 'Reveal in Finder' : platform === 'win32' ? 'Show in Explorer' : 'Show in Files';
}
