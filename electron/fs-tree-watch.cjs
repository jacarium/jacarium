// Watching a folder tree on Linux, one inotify watch per SHOWN folder.
//
// Why not fs.watch(root, { recursive: true }) there: on Linux Node has no kernel recursive watch, so it walks
// the whole tree (synchronously, in the main process) and puts a watch on every directory AND every file,
// the excluded folders included (.git, node_modules: filtered by the caller only after the fact). One folder
// with a repository or a node_modules in it takes tens of thousands of inotify watches; the per-user limit
// (fs.inotify.max_user_watches, shared with every other app of the user) is reached, the watcher reports
// ENOSPC once on 'error' and from then on whatever did not get its watch - the rest of the tree, every folder
// and file created later - changes without a word. macOS (FSEvents) and Windows watch a tree with one handle
// and are not concerned.
//
// What this does instead:
//   - one fs.watch per directory that the FILES tree shows (the excluded names are never entered), none per
//     file: a directory's watch reports its entries' changes by name;
//   - a folder that appears (created, moved in, renamed) gets its watch, and what is already in it is
//     reported (it may have been filled before the watch was there); a folder that goes loses its watches;
//   - when a watch cannot be had (the limit after all: ENOSPC / EMFILE, or more folders than maxFolders), or
//     the folder is on a file system that delivers no events for changes made elsewhere (a network or FUSE
//     mount), the tree is also compared every few seconds (names, sizes, modification times; bounded by
//     maxPollEntries) - said once in the log. Nothing here throws.
const fs = require('fs');
const path = require('path');

const DEFAULTS = Object.freeze({
  maxFolders: 8192,        // directories watched (one inotify watch each); beyond: the comparison below
  pollMs: 3000,            // the pause between two comparisons (longer when one takes long)
  maxPollEntries: 50000,   // entries one comparison looks at
  retryMs: 60000,          // a limit kept the folder from being watched: the watches are tried again this often
});

// statfs types of file systems whose changes made elsewhere arrive without an inotify event
const NO_EVENT_FILESYSTEMS = new Set([
  0x65735546,   // FUSE (sshfs, the document portal, ...)
  0x6969,       // NFS
  0xff534d42,   // CIFS
  0xfe534d42,   // SMB2
  0x517b,       // SMB
  0x01021997,   // 9p
  0x6a656a63,   // virtiofs
]);
const LIMIT_CODES = new Set(['ENOSPC', 'EMFILE', 'ENFILE']);
// (EMFILE from a watch is nearly always the number of inotify INSTANCES of the user - 128 by default, shared by
// every program of the session - and not this process' open files)
const LIMIT_REASONS = {
  ENOSPC: "the system's file watch limit is reached",
  EMFILE: "the system's limit of inotify instances (or of open files) is reached",
  ENFILE: "the system's limit of open files is reached",
};
const LIMIT_SETTINGS = { ENOSPC: 'max_user_watches', EMFILE: 'max_user_instances' };

/** How many lines of an inotify descriptor's fdinfo are watches (read as a stream: an IDE's has hundreds of thousands). */
function countWatchLines(file) {
  return new Promise((resolve) => {
    const MARK = 'inotify wd:';
    let count = 0;
    let tail = '\n';
    const stream = fs.createReadStream(file, { encoding: 'latin1' });
    stream.on('data', (chunk) => {
      const text = tail + chunk;
      let at = text.indexOf(`\n${MARK}`);
      while (at !== -1) { count += 1; at = text.indexOf(`\n${MARK}`, at + 1); }
      tail = text.slice(-MARK.length);
    });
    stream.on('error', () => resolve(count));
    stream.on('close', () => resolve(count));
  });
}

/**
 * What the user's programs hold of inotify, read from /proc (Linux): { watches, instances, top: { name, watches,
 * instances } | null, complete } - `top` is the program with the most watches. Only this user's processes can
 * be read, which is whose limit it is. Never throws: null when /proc cannot be read; `complete` false when the
 * look was cut short at `deadlineMs`.
 */
async function inotifyUsage({ procRoot = '/proc', uid = typeof process.getuid === 'function' ? process.getuid() : undefined, deadlineMs = 2000, fsp = fs.promises } = {}) {
  try {
    const until = Date.now() + deadlineMs;
    const pids = (await fsp.readdir(procRoot)).filter((name) => /^\d+$/.test(name));
    let watches = 0;
    let instances = 0;
    let top = null;
    let complete = true;
    for (const pid of pids) {
      if (Date.now() > until) { complete = false; break; }
      const dir = path.join(procRoot, pid);
      try {
        if (uid !== undefined && (await fsp.stat(dir)).uid !== uid) continue;
        let own = 0;
        let ownInstances = 0;
        for (const fd of await fsp.readdir(path.join(dir, 'fd'))) {
          let target;
          try { target = await fsp.readlink(path.join(dir, 'fd', fd)); } catch { continue; }
          if (target !== 'anon_inode:inotify') continue;
          ownInstances += 1;
          own += await countWatchLines(path.join(dir, 'fdinfo', fd));
        }
        if (!ownInstances) continue;
        watches += own;
        instances += ownInstances;
        if (!top || own > top.watches) {
          const name = (await fsp.readFile(path.join(dir, 'comm'), 'utf8').catch(() => '')).trim();
          top = { name: name || `process ${pid}`, watches: own, instances: ownInstances };
        }
      } catch { /* the process went, or is not ours to read */ }
    }
    return { watches, instances, top, complete };
  } catch {
    return null;
  }
}

/**
 * The words after "limit is reached" for the log: the setting, its value and what is in use, as far as each can
 * be read - " (ENOSPC; fs.inotify.max_user_watches = 558260; 557901 in use by your programs, 540112 of them by
 * cursor)". Never throws; the code alone when nothing else is known.
 */
async function limitDetail(code, options = {}) {
  const facts = await limitFacts(code, options);
  if (!facts.setting) return ` (${code})`;
  let text = `fs.inotify.${facts.setting}${facts.max === null ? '' : ` = ${facts.max}`}`;
  if (facts.inUse !== null) {
    text += `; ${facts.complete ? '' : 'at least '}${facts.inUse} in use by your programs`;
    if (facts.holder) text += `, ${facts.holder.count} of them by ${facts.holder.name}`;
  }
  return ` (${code}; ${text})`;
}

/**
 * The same as data, for the window's notice: { setting: 'max_user_watches' | 'max_user_instances' | null, max,
 * inUse, holder: { name, count } | null, complete } - each null when it cannot be read. Never throws.
 */
async function limitFacts(code, { procRoot = '/proc', usage = inotifyUsage, fsp = fs.promises } = {}) {
  const facts = { setting: LIMIT_SETTINGS[code] || null, max: null, inUse: null, holder: null, complete: true };
  if (!facts.setting) return facts;
  try {
    try { const text = (await fsp.readFile(path.join(procRoot, 'sys', 'fs', 'inotify', facts.setting), 'utf8')).trim(); if (/^\d+$/.test(text)) facts.max = Number(text); } catch { /* not readable here */ }
    const used = await Promise.resolve().then(() => usage({ procRoot })).catch(() => null);
    const what = facts.setting === 'max_user_watches' ? 'watches' : 'instances';
    if (used && used[what] > 0) {
      facts.inUse = used[what];
      facts.complete = used.complete !== false;
      if (used.top && used.top[what] > 0) facts.holder = { name: String(used.top.name), count: used.top[what] };
    }
  } catch { /* what is known so far */ }
  return facts;
}

/** What the watching is doing, for the library's state: see watchTree's onMode. */
const REASON_OF_CODE = { ENOSPC: 'limit-watches', EMFILE: 'limit-instances', ENFILE: 'limit-files' };
const watchingState = (mode, reason = null, facts = null) => ({
  mode, reason,
  setting: facts && facts.setting ? `fs.inotify.${facts.setting}` : null,
  max: facts ? facts.max : null, inUse: facts ? facts.inUse : null, holder: facts ? facts.holder : null,
});

/**
 * @param {object} options
 *   root        the absolute folder
 *   isExcluded  (name) => boolean: an entry that is neither entered nor reported
 *   onPath      (rel) => void: something changed at this relative path ('/'-separated); called per event
 *   log         (line) => void
 *   watchDir    fs.watch (a stand-in in tests): (absolute, { persistent }, (eventType, filename)) => watcher
 *   poll        true: compare every pollMs whatever the watches say; false: never; undefined: when needed
 *   onMode      (watching) => void: how the folder is followed, whenever that changes - { mode: 'events' |
 *               'polling', reason: null | 'limit-watches' | 'limit-instances' | 'limit-files' | 'network' |
 *               'too-many-folders' | 'asked', setting, max, inUse, holder: { name, count } | null } (the numbers
 *               of a limit arrive a moment after the mode: a second call)
 *   retryMs     while a limit keeps the folder from being watched: how often the watches are tried again
 * @returns {{ stop: Function, watched: () => string[], polling: () => boolean, ready: Promise<void> }}
 */
function watchTree({ root, isExcluded, onPath, log = () => {}, watchDir = fs.watch, procRoot = '/proc', poll, onMode = null, retryMs = DEFAULTS.retryMs, maxFolders = DEFAULTS.maxFolders, pollMs = DEFAULTS.pollMs, maxPollEntries = DEFAULTS.maxPollEntries, fsp = fs.promises }) {
  const watchers = new Map();   // relative folder ('' = the root) -> its watcher
  const queue = [];             // folders whose entries are still to be read: { rel, announce }
  let stopped = false;
  let draining = null;
  let pollTimer = null;
  let polling = false;
  let snapshot = null;
  let limitCode = null;         // the limit that keeps (part of) the folder from being watched, while it does
  let limitFactsNow = null;
  const otherReasons = new Set();   // why else the folder is compared: 'network', 'too-many-folders', 'asked'
  let retryTimer = null;
  let retrying = false;
  let retryFailed = false;
  let lastMode = '';

  const absOf = (rel) => (rel ? path.join(root, ...rel.split('/')) : root);
  const childOf = (rel, name) => (rel ? `${rel}/${name}` : name);
  const report = (rel) => { if (!stopped) { try { onPath(rel); } catch (error) { log(`[FsLibrary] watch listener failed: ${error.message}`); } } };

  // --- the comparison (when the watches are not enough) -----------------------
  async function takeSnapshot() {
    const seen = new Map();
    const stack = [''];
    let truncated = false;
    while (stack.length && !stopped) {
      const rel = stack.pop();
      let entries;
      try { entries = await fsp.readdir(absOf(rel), { withFileTypes: true }); } catch { continue; }
      for (const entry of entries) {
        if (isExcluded(entry.name)) continue;
        if (seen.size >= maxPollEntries) { truncated = true; break; }
        const child = childOf(rel, entry.name);
        if (entry.isDirectory()) { seen.set(child, 'd'); stack.push(child); continue; }
        try {
          const stat = await fsp.lstat(absOf(child));
          seen.set(child, `${stat.mtimeMs}:${stat.size}`);
        } catch { /* gone meanwhile */ }
      }
      if (truncated) break;
    }
    return { seen, truncated };
  }
  async function comparison() {
    pollTimer = null;
    if (stopped) return;
    const started = Date.now();
    try {
      const next = await takeSnapshot();
      if (stopped || !polling) return;
      if (snapshot) {
        for (const [rel, mark] of next.seen) { if (snapshot.seen.get(rel) !== mark) report(rel); }
        // (a cut-short look cannot tell "gone" from "not reached this time")
        if (!next.truncated && !snapshot.truncated) { for (const rel of snapshot.seen.keys()) { if (!next.seen.has(rel)) report(rel); } }
      }
      snapshot = next;
    } catch (error) {
      log(`[FsLibrary] comparing the folder failed: ${error.message}`);
    }
    if (stopped || !polling) return;
    // (never more than a tenth of the time spent looking)
    pollTimer = setTimeout(comparison, Math.max(pollMs, (Date.now() - started) * 10));
    if (pollTimer.unref) pollTimer.unref();
  }
  // (said ONCE, whatever fails afterwards; `code`: the limit that was hit - its value and what holds it are
  // looked up for the line, which is therefore written a moment later. The comparing does not wait for it.)
  // (each reason once. A limit also starts the retries below, and its numbers reach onMode when they are read.)
  function startPolling(reason, code = null, key = null) {
    if (stopped || poll === false) return;
    if (code) { if (limitCode) return; limitCode = code; limitFactsNow = null; scheduleRetry(); }
    else { if (otherReasons.has(key)) return; otherReasons.add(key); }
    const tell = (detail) => { try { log(`[FsLibrary] ${reason}${detail}; Files checks the folder every few seconds instead`); } catch { /* the log is not ours to fix */ } };
    if (code) {
      limitFacts(code, { procRoot }).then((facts) => { if (!stopped && limitCode === code) { limitFactsNow = facts; tellMode(); } }, () => {});
      limitDetail(code, { procRoot }).then(tell, () => tell(` (${code})`));
    } else tell('');
    tellMode();
    if (!polling) { polling = true; comparison(); }
  }
  function tellMode() {
    if (stopped || typeof onMode !== 'function') return;
    const watching = limitCode ? watchingState('polling', REASON_OF_CODE[limitCode] || 'limit-files', limitFactsNow)
      : otherReasons.size ? watchingState('polling', Array.from(otherReasons)[0])
        : watchingState('events');
    const text = JSON.stringify(watching);
    if (text === lastMode) return;
    lastMode = text;
    try { onMode(watching); } catch (error) { log(`[FsLibrary] watch listener failed: ${error.message}`); }
  }

  // --- a limit goes away (the program that held the watches was closed, the limit was raised): the watches are
  // tried again every retryMs. Quietly - a retry that fails says nothing; one that gets every watch ends the
  // comparing (unless something else asks for it) and says so, once.
  function scheduleRetry() {
    if (stopped || retryTimer || !(retryMs > 0)) return;
    retryTimer = setTimeout(retry, retryMs);
    if (retryTimer.unref) retryTimer.unref();
  }
  async function retry() {
    retryTimer = null;
    if (stopped || !limitCode) return;
    retrying = true;
    retryFailed = false;
    try {
      if (!watchers.has('')) add('', false);
      else {
        // (the folders that have their watch are read again: the ones below them that got none are tried)
        for (const rel of Array.from(watchers.keys())) queue.push({ rel, announce: false });
        if (!draining) draining = drain().finally(() => { draining = null; });
      }
      while (draining) await draining;
    } finally { retrying = false; }
    if (stopped) return;
    if (retryFailed || !watchers.has('')) { scheduleRetry(); return; }
    limitCode = null;
    limitFactsNow = null;
    try { log('[FsLibrary] the folder is watched again: the limit is no longer reached'); } catch { /* the log is not ours to fix */ }
    if (!otherReasons.size) {
      polling = false;
      if (pollTimer) clearTimeout(pollTimer);
      pollTimer = null;
      snapshot = null;
    }
    report('');   // (whatever changed between the last look and the first watch: the listener reads everything again)
    tellMode();
  }

  // --- the watches ------------------------------------------------------------
  function drop(rel) {
    const prefix = `${rel}/`;
    for (const [key, watcher] of watchers) {
      if (key !== rel && !key.startsWith(prefix)) continue;
      watchers.delete(key);
      try { watcher.close(); } catch { /* closed */ }
    }
  }
  function failed(rel, error) {
    const code = error && error.code;
    if (retrying) { if (LIMIT_CODES.has(code)) retryFailed = true; return; }
    if (LIMIT_CODES.has(code)) startPolling(`${watchers.size ? 'no more folders can be watched' : 'the folder cannot be watched'}: ${LIMIT_REASONS[code]}`, code);
    else if (code !== 'ENOENT' && code !== 'ENOTDIR' && code !== 'EPERM' && code !== 'EACCES') log(`[FsLibrary] watching ${rel || 'the folder'} failed: ${error && error.message}`);
  }
  function add(rel, announce) {
    if (stopped || watchers.has(rel)) return;
    if (watchers.size >= maxFolders) { startPolling(`more than ${maxFolders} folders: the rest is not watched`, null, 'too-many-folders'); return; }
    let watcher;
    try {
      watcher = watchDir(absOf(rel), { persistent: false }, (eventType, filename) => onEvent(rel, watcher, eventType, filename));
      if (watcher && typeof watcher.on === 'function') {
        watcher.on('error', (error) => {
          if (watchers.get(rel) === watcher) drop(rel);
          failed(rel, error);
        });
      }
    } catch (error) {
      failed(rel, error);
      return;
    }
    watchers.set(rel, watcher);
    // (the watch first, then what is in the folder: nothing between the two is missed)
    queue.push({ rel, announce });
    if (!draining) draining = drain().finally(() => { draining = null; });
  }
  async function drain() {
    while (queue.length && !stopped) {
      const { rel, announce } = queue.shift();
      if (!watchers.has(rel)) continue;
      let entries;
      try { entries = await fsp.readdir(absOf(rel), { withFileTypes: true }); } catch { continue; }
      for (const entry of entries) {
        if (stopped) return;
        if (isExcluded(entry.name)) continue;
        const child = childOf(rel, entry.name);
        if (announce) report(child);
        if (entry.isDirectory()) add(child, announce);   // (a symbolic link is not a directory here: never followed)
      }
    }
  }
  function onEvent(rel, watcher, eventType, filename) {
    if (stopped || watchers.get(rel) !== watcher) return;
    const name = filename ? String(filename) : '';
    // no name: something in this folder changed, the listener looks again
    if (!name) { report(rel); return; }
    if (name.split(/[\\/]/).some((segment) => isExcluded(segment))) return;
    const child = childOf(rel, name.split(path.sep).join('/'));
    if (eventType !== 'rename') { report(child); return; }
    // an entry came or went. A folder that came gets its watch (and a stale one of that name is replaced: it is
    // tied to the folder that was there before); whatever went loses its watches.
    fsp.lstat(absOf(child)).then((stat) => stat.isDirectory(), () => null).then(async (isDirectory) => {
      if (stopped) return;
      if (isDirectory === null && rel && name === path.basename(absOf(rel))) {
        // (the watched folder itself went: the kernel says so under the folder's own name)
        const here = await fsp.lstat(absOf(rel)).then((stat) => stat.isDirectory(), () => false);
        if (stopped) return;
        if (!here) { drop(rel); report(rel); return; }
      }
      report(child);
      drop(child);
      if (isDirectory) add(child, true);
    }).catch(() => {});
  }

  add('', false);
  tellMode();
  if (poll === true) startPolling('asked to compare the folder', null, 'asked');
  else if (poll !== false && typeof fsp.statfs === 'function') {
    fsp.statfs(root).then((stat) => {
      if (NO_EVENT_FILESYSTEMS.has(Number(stat.type) >>> 0)) startPolling('the folder is on a network or FUSE file system, which does not report changes made elsewhere', null, 'network');
    }, () => {});
  }

  return {
    stop() {
      stopped = true;
      if (pollTimer) clearTimeout(pollTimer);
      pollTimer = null;
      if (retryTimer) clearTimeout(retryTimer);
      retryTimer = null;
      queue.length = 0;
      for (const watcher of watchers.values()) { try { watcher.close(); } catch { /* closed */ } }
      watchers.clear();
    },
    watched: () => Array.from(watchers.keys()),
    polling: () => polling,
    /** Resolves when the folders known so far have their watches (tests). */
    ready: async () => { while (draining) await draining; },
  };
}

module.exports = { watchTree, inotifyUsage, limitDetail, limitFacts, watchingState, DEFAULTS, NO_EVENT_FILESYSTEMS };
