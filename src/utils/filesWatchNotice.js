/**
 * What the app says when the Files folder cannot be WATCHED and is compared every few seconds instead - the few
 * words of the status bar's item and its panel (src/components/common/FilesWatchNotice.jsx) and of the hint under
 * "Watch the folder" (FolderDialog.jsx). Pure: it reads the library's state.
 *
 * The state's `watching` comes from the host of Files (the desktop app: electron/fs-library-ipc.cjs, from
 * electron/fs-tree-watch.cjs): { mode: 'off' | 'events' | 'polling', reason, setting, max, inUse, holder }.
 * A host that does not watch at all (a server's Files: its state says watch: false) sends none: nothing is said.
 *
 *   reason               what happened                                                       said
 *   limit-watches        the user's inotify watches are used up (another program holds them)  the warning
 *   limit-instances      the user's inotify instances are used up                             the warning
 *   limit-files          the system's open files are used up                                  the warning
 *   network              the folder is on a network or FUSE drive: no events for outside       a quiet hint (no warning:
 *                        changes, by design                                                    nothing is wrong)
 *   too-many-folders     more folders than are watched                                         a quiet hint
 */
const count = (n) => (typeof n === 'number' && Number.isFinite(n) ? n.toLocaleString('en-US') : null);

/** The limit to raise to: at least double what it is, and never below what most systems ship today. */
const raised = (max, floor) => Math.max(floor, typeof max === 'number' && max > 0 ? max * 2 : 0);

const LIMITS = {
  'limit-watches': { what: "this computer's limit of file watches is used up", setting: 'fs.inotify.max_user_watches', floor: 1048576 },
  'limit-instances': { what: "this computer's limit of file watchers (inotify instances) is used up", setting: 'fs.inotify.max_user_instances', floor: 1024 },
  'limit-files': { what: "this computer's limit of open files is used up", setting: null, floor: 0 },
};
const LABEL = 'File watch limit reached';

/** Is the folder being compared every few seconds, not watched? */
export const isFilesPolling = (state) => !!state && state.visible === true && state.watch === true && state.watching?.mode === 'polling';

/**
 * The warning, or null when there is nothing to warn about (watched; not shown; compared for a reason that is
 * nobody's fault). Short on purpose - the panel is four lines:
 *   { label     'File watch limit reached' (the bar's item, and the panel's heading)
 *     summary   'Files checks the folder every few seconds instead.'
 *     numbers   'Limit 558,260 · In use 557,901 · Most by cursor (540,112)' - what of it is known; '' when nothing is
 *     fix       'To fix: close cursor, or raise the limit:' (the command follows)
 *     command   the sysctl.d line that raises the limit, or null when there is no setting to raise }
 */
export function filesWatchWarning(state) {
  if (!isFilesPolling(state)) return null;
  const watching = state.watching;
  const limit = LIMITS[watching.reason];
  if (!limit) return null;
  const holder = watching.holder && typeof watching.holder.name === 'string' && watching.holder.name ? watching.holder.name : '';
  const numbers = [
    count(watching.max) ? `Limit ${count(watching.max)}` : '',
    count(watching.inUse) ? `In use ${count(watching.inUse)}` : '',
    holder ? `Most by ${holder}${count(watching.holder.count) ? ` (${count(watching.holder.count)})` : ''}` : '',
  ].filter(Boolean).join(' · ');
  const command = limit.setting ? `echo ${limit.setting}=${raised(watching.max, limit.floor)} | sudo tee /etc/sysctl.d/90-inotify.conf && sudo sysctl --system` : null;
  const close = holder ? `close ${holder}` : 'close the program holding them';
  return {
    label: LABEL,
    summary: 'Files checks the folder every few seconds instead.',
    numbers,
    fix: command ? `To fix: ${close}, or raise the limit:` : 'To fix: close programs you do not need.',
    command,
  };
}

/** The line under "Watch the folder" while the folder is compared, or '' ("checking every few seconds", and why). */
export function filesWatchHint(state) {
  if (!isFilesPolling(state)) return '';
  const reason = state.watching.reason;
  if (LIMITS[reason]) return `Right now the folder is checked every few seconds: ${LIMITS[reason].what} (see the status bar).`;
  if (reason === 'network') return 'This folder is on a network or FUSE drive, which does not report changes made elsewhere: it is checked every few seconds.';
  if (reason === 'too-many-folders') return 'This folder has more folders than can be watched: it is also checked every few seconds.';
  return 'Right now the folder is checked every few seconds.';
}
