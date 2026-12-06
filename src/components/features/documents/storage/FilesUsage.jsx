import { useEffect, useState } from 'react';
import { Meter } from '../../../ui';
import { formatBytes, usageTone } from './storageText';

/**
 * Under the folder's line in the Files menu, on a server: what the user's own folder takes, and how much room
 * the server's Files storage has left - read-only. There is no limit per user: the limit is the storage itself
 * (an administrator gives Files a disk of their own with `jacarium-server files storage`), and it is everybody's,
 * so the bar shows the storage, not the user. Asked when the menu opens (the menu's content is mounted then);
 * the runner keeps the answer, so a big folder is not walked every time. Renders nothing while there is no
 * answer to show - and never in the desktop app, where the folder is on the user's own disk.
 *
 * The answer comes after the menu is open, and a menu that grows then is placed again - near the bottom of the
 * window its rows move up under the pointer (Trash is where "Close folder" was). So the line keeps its room
 * while it waits: the last answer stays up until the new one replaces it (the same `load`, so the same folder
 * in this window), and before there was one the room of the usual three lines.
 *
 * @param {() => Promise<{used: number|null, total: number|null, free: number|null, capped?: boolean}|null>} load
 */
const lastAnswers = new WeakMap();   // load -> the last answer it gave in this window

export default function FilesUsage({ load }) {
  // undefined: asked, and nothing from before; null: nothing to say
  const [usage, setUsage] = useState(() => (typeof load === 'function' ? lastAnswers.get(load) : undefined));
  useEffect(() => {
    let current = true;
    const keep = (answer) => { if (typeof load === 'function') lastAnswers.set(load, answer); if (current) setUsage(answer); };
    Promise.resolve(typeof load === 'function' ? load() : null).then((answer) => keep(answer || null), () => keep(null));
    return () => { current = false; };
  }, [load]);
  if (usage === undefined) return <div className="mt-1 min-h-11 text-os-text-muted" data-testid="files-usage" data-state="loading">Measuring…</div>;
  if (!usage) return null;
  const known = usage.total > 0 && usage.free >= 0;
  const tone = known ? usageTone(usage.total, usage.free) : 'neutral';
  const colour = tone === 'danger' ? 'text-(--status-danger-fg)' : tone === 'warning' ? 'text-(--status-warning-fg)' : '';
  const own = usage.used == null ? null : `${usage.capped ? 'more than ' : ''}${formatBytes(usage.used)}`;
  return (
    <div className="mt-1 space-y-1" data-testid="files-usage" data-state={tone}>
      {own && <div data-testid="files-usage-own">Yours: {own}</div>}
      {known && (
        <>
          <Meter value={1 - usage.free / usage.total} tone={tone} label="How full the Files storage of this server is" testId="files-usage-meter" />
          <div className={colour} data-testid="files-usage-free" role={tone === 'danger' ? 'alert' : undefined}>
            {tone === 'danger' ? 'The Files storage is full: ' : tone === 'warning' ? 'Nearly full: ' : ''}{formatBytes(usage.free)} free of {formatBytes(usage.total)} on this server
          </div>
        </>
      )}
    </div>
  );
}
