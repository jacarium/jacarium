// The IPC of the File System library (electron/fs-library.cjs): the only way
// the renderer reaches the user's folder.
//
//   - The folder is chosen in the MAIN process: 'fs-library:choose-folder'
//     opens the native folder picker and keeps the answer here as the pending
//     choice; 'fs-library:open' then uses that pending choice. No handler
//     takes an absolute path from the renderer - every other argument is a
//     path relative to the root (or a bare name), checked by fs-library.cjs.
//   - The chosen root, whether the FILES section is shown and whether the
//     folder is watched are kept per device in ui-settings.json (key
//     `fsLibrary`, through the merge helper): never synchronised.
//   - Every handler answers { ok: true, ... } or { ok: false, code, message }:
//     a refusal is data, not an exception with a stack in the renderer.
//   - 'fs-library:changed' ({ paths }) tells every window that another app
//     changed files; 'fs-library:state-changed' that the folder or its
//     visibility changed.
//   - 'fs-library:open-trash' opens the system's Trash (where Delete puts
//     things) in the file manager: it takes nothing from the renderer - see
//     electron/system-trash.cjs.
//
// Electron is passed in (ipcMain, dialog, shell, the windows), so
// tests/fs-library-ipc.test.mjs runs these handlers with stand-ins.

const path = require('path');
const fsp = require('fs/promises');
const { openSystemTrash } = require('./system-trash.cjs');
const { createFsLibrary, checkRoot, previewFolder, displayPath, validName, FsLibraryError, LIMITS, MARKDOWN_EXTENSIONS } = require('./fs-library.cjs');

/** The channels the preload may invoke - tests compare this list with electron/preload.cjs. */
const CHANNELS = [
  'fs-library:state', 'fs-library:choose-folder', 'fs-library:open', 'fs-library:close', 'fs-library:set-watch',
  'fs-library:reveal', 'fs-library:list', 'fs-library:folders', 'fs-library:find', 'fs-library:exists', 'fs-library:count', 'fs-library:read', 'fs-library:read-image', 'fs-library:read-media', 'fs-library:media-kind', 'fs-library:version', 'fs-library:write',
  'fs-library:create-file', 'fs-library:create-folder', 'fs-library:rename', 'fs-library:move', 'fs-library:duplicate', 'fs-library:trash', 'fs-library:open-trash',
  'fs-library:read-all',
];
const EVENTS = ['fs-library:changed', 'fs-library:state-changed'];
const NEW_FOLDER_NAME = 'Jacarium';

/**
 * @param {object} electron  { ipcMain, dialog, shell, windows: () => BrowserWindow[], windowOf: (event) => BrowserWindow|null }
 * @param {object} options   { readSettings: () => object, saveSettings: (partial) => void, forbidden: () => string[], home?: string, log?: Function,
 *                             openTrash?: () => Promise<{ ok: boolean }> - opens the system's Trash (tests pass a stand-in) }
 */
function installFsLibraryIpc({ ipcMain, dialog, shell, windows, windowOf = () => null }, { readSettings, saveSettings, forbidden = () => [], home, log = () => {}, openTrash = () => openSystemTrash({ shell, log, ...(home ? { home } : {}) }), watchOptions = null }) {
  // (`watchOptions`: tests - a stand-in watcher, a short retry)
  let saved = (() => {
    const s = readSettings() || {};
    const v = s.fsLibrary && typeof s.fsLibrary === 'object' ? s.fsLibrary : {};
    return { root: typeof v.root === 'string' && path.isAbsolute(v.root) ? v.root : null, visible: v.visible === true, watch: v.watch !== false };
  })();
  let library = null;      // over saved.root, once it was checked
  let missing = false;     // a root is remembered but is not there (an unplugged disk, a deleted folder)
  let pending = null;      // the folder picker's answer, until 'open' takes it: { real, empty }
  let stopWatching = null;
  // How the folder is followed, for the window (the status bar's notice when a limit keeps it from being
  // watched): { mode: 'off' | 'events' | 'polling', reason, setting, max, inUse, holder } - electron/fs-tree-watch.cjs.
  const NOT_WATCHING = Object.freeze({ mode: 'off', reason: null, setting: null, max: null, inUse: null, holder: null });
  let watching = NOT_WATCHING;
  let watchRound = 0;

  const persist = () => saveSettings({ fsLibrary: { root: saved.root, visible: saved.visible, watch: saved.watch } });
  const broadcast = (channel, payload) => {
    for (const win of windows()) {
      try { if (!win.isDestroyed()) win.webContents.send(channel, payload); } catch { /* the window is closing */ }
    }
  };
  const rootOptions = () => ({ forbidden: forbidden(), ...(home ? { home } : {}) });

  function startWatching() {
    if (stopWatching) { stopWatching(); stopWatching = null; }
    const round = ++watchRound;
    watching = NOT_WATCHING;
    if (library && saved.visible && saved.watch) {
      stopWatching = library.watch((change) => broadcast('fs-library:changed', change), {
        ...(watchOptions || {}),
        // (told again whenever it changes - a limit reached, its numbers read, the watches back: the windows follow)
        onMode: (next) => {
          if (round !== watchRound || !next || JSON.stringify(next) === JSON.stringify(watching)) return;
          watching = { ...NOT_WATCHING, ...next };
          broadcast('fs-library:state-changed', state());
        },
      });
    }
  }

  /** (Re)build the library over the saved root; `missing` says the root is remembered but not usable now. */
  async function load() {
    library = null;
    missing = false;
    if (!saved.root) { startWatching(); return; }
    try {
      const real = await checkRoot(saved.root, rootOptions());
      library = createFsLibrary({ root: real, trash: (absolute) => shell.trashItem(absolute), log });
    } catch (error) {
      missing = true;
      log(`[FsLibrary] the library folder is not available: ${error.message}`);
    }
    startWatching();
  }
  const ready = load();

  const state = () => ({
    root: saved.root ? displayPath(saved.root, home) : null,
    name: saved.root ? path.basename(saved.root) : null,
    visible: saved.visible && !!saved.root,
    watch: saved.watch,
    watching,
    missing: !!saved.root && missing,
    extensions: MARKDOWN_EXTENSIONS,
    maxFileBytes: LIMITS.maxFileBytes,
    maxImageBytes: LIMITS.maxImageBytes,
    maxPdfBytes: LIMITS.maxPdfBytes,
    maxAudioBytes: LIMITS.maxAudioBytes,
  });
  const changed = () => { const s = state(); broadcast('fs-library:state-changed', s); return s; };

  const handle = (channel, fn) => {
    ipcMain.handle(channel, async (event, ...args) => {
      try {
        await ready;
        const result = await fn(event, ...args);
        return { ok: true, ...(result || {}) };
      } catch (error) {
        if (error instanceof FsLibraryError) return { ok: false, code: error.code, message: error.message };
        log(`[FsLibrary] ${channel} failed: ${error && error.message}`);
        const code = error && typeof error.code === 'string' ? error.code : 'error';
        const message = code === 'EACCES' || code === 'EPERM' ? 'Jacarium is not allowed to do that in this folder.'
          : code === 'ENOENT' ? 'The file or folder does not exist any more.'
            : code === 'ENOSPC' ? 'The disk is full.'
              : 'The folder could not be read or written.';
        return { ok: false, code, message };
      }
    });
  };
  /** The library, or a refusal that says why there is none. */
  const lib = () => {
    if (!saved.root) throw new FsLibraryError('no-folder', 'No folder has been chosen.');
    if (!library) throw new FsLibraryError('folder-missing', 'The library folder was not found.');
    return library;
  };

  // Is the remembered folder there NOW? It may have gone (a disk unplugged, the folder moved) or come back
  // since the library was built: the state and the library follow.
  async function recheck() {
    if (!saved.root) return;
    let there = false;
    try { there = (await fsp.stat(saved.root)).isDirectory(); } catch { there = false; }
    if (there === !!library) return;
    await load();
    changed();
  }

  handle('fs-library:state', async () => { await recheck(); return { state: state() }; });

  // The native folder picker; the answer stays in this process. Returns what the dialog shows of it.
  handle('fs-library:choose-folder', async (event) => {
    const options = { title: 'Choose a folder for Markdown files', buttonLabel: 'Choose', properties: ['openDirectory', 'createDirectory'] };
    const parent = windowOf(event);
    const answer = parent ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options);
    if (!answer || answer.canceled || !answer.filePaths || !answer.filePaths[0]) return { cancelled: true };
    const real = await checkRoot(answer.filePaths[0], rootOptions());
    const preview = await previewFolder(real);
    const entries = (await fsp.readdir(real)).filter((name) => !name.startsWith('.'));
    pending = { real, empty: entries.length === 0 };
    return {
      folder: displayPath(real, home),
      preview,
      empty: pending.empty,
      // what "Create a new empty folder" will use: the folder itself when it is empty, else a new folder inside it
      newFolder: pending.empty ? displayPath(real, home) : `${displayPath(real, home)}/${NEW_FOLDER_NAME}`,
    };
  });

  // Show the FILES section over a folder: the pending choice (mode 'existing': as it is; 'new': an empty
  // folder - the chosen one when empty, else a new "Jacarium" folder inside it), or, with no pending choice,
  // the folder remembered from last time.
  handle('fs-library:open', async (_event, { mode = 'existing', watch = true } = {}) => {
    let real;
    if (pending) {
      real = pending.real;
      if (mode === 'new' && !pending.empty) {
        const parent = createFsLibrary({ root: real, trash: async () => {} });
        let name = NEW_FOLDER_NAME;
        for (let n = 2; n < 100; n++) {
          try { await parent.createFolder('', name); break; } catch (error) {
            if (!(error instanceof FsLibraryError) || error.code !== 'exists') throw error;
            name = `${NEW_FOLDER_NAME} ${n}`;
          }
        }
        real = await checkRoot(path.join(real, validName(name)), rootOptions());
      }
    } else if (saved.root) {
      real = await checkRoot(saved.root, rootOptions());
    } else {
      throw new FsLibraryError('no-folder', 'Choose a folder first.');
    }
    pending = null;
    saved = { root: real, visible: true, watch: watch !== false };
    persist();
    await load();
    return { state: changed() };
  });

  // Hide the FILES section. Only the view: the folder and its files stay as they are, and the folder is
  // remembered as the last one used.
  handle('fs-library:close', async () => {
    saved = { ...saved, visible: false };
    persist();
    startWatching();
    return { state: changed() };
  });

  handle('fs-library:set-watch', async (_event, enabled) => {
    saved = { ...saved, watch: enabled === true };
    persist();
    startWatching();
    return { state: changed() };
  });

  // The folder (no argument) or one of its entries in the file manager.
  handle('fs-library:reveal', async (_event, rel = '') => {
    const target = await lib().resolveInside(typeof rel === 'string' ? rel : '', { allowRoot: true });
    if (target.absolute === lib().root) {
      const error = await shell.openPath(target.absolute);
      if (error) throw new FsLibraryError('reveal-failed', 'The folder could not be opened.');
    } else {
      shell.showItemInFolder(target.absolute);
    }
    return {};
  });

  // (one folder's direct children, in chunks; the root's listing also re-checks that the folder is there)
  // (options.includeHidden: the Files menu's "Show hidden files" - .git, node_modules and the like are listed too; anything but true is the default)
  handle('fs-library:list', async (_event, folder, cursor, options) => { if (!folder && !cursor) await recheck(); return lib().list(typeof folder === 'string' ? folder : '', cursor && typeof cursor === 'object' ? { token: String(cursor.token), offset: Number(cursor.offset) } : null, { includeHidden: !!options && typeof options === 'object' && options.includeHidden === true }); });
  handle('fs-library:folders', async () => lib().folders());
  // (the editor's "Link to file" picker and its links' found / not found: names and one lstat a path, nothing read)
  handle('fs-library:find', async (_event, query, options) => lib().find(typeof query === 'string' ? query : '', { limit: options && typeof options === 'object' && Number.isInteger(options.limit) ? options.limit : 8 }));
  handle('fs-library:exists', async (_event, paths) => lib().exists(Array.isArray(paths) ? paths.filter((p) => typeof p === 'string') : []));
  handle('fs-library:count', async (_event, paths) => ({ count: await lib().count(Array.isArray(paths) ? paths.filter((p) => typeof p === 'string') : []) }));
  handle('fs-library:read', async (_event, rel) => ({ file: await lib().read(rel) }));
  // (an image for the viewer: its bytes and the type its extension gives it - read-only, the same path checks)
  handle('fs-library:read-image', async (_event, rel) => ({ image: await lib().readImage(rel) }));
  // (an image, a PDF or an audio file for its viewer: the same, with the kind's own size limit)
  handle('fs-library:read-media', async (_event, rel) => ({ media: await lib().readMedia(rel) }));
  handle('fs-library:media-kind', async (_event, rel) => lib().mediaKind(rel));
  handle('fs-library:version', async (_event, rel) => lib().version(rel));
  handle('fs-library:write', async (_event, rel, content, options) => {
    const o = options && typeof options === 'object' ? options : {};
    const result = await lib().write(rel, content, { expectedVersion: typeof o.expectedVersion === 'string' ? o.expectedVersion : null, force: o.force === true });
    // a conflict is an answer, not a failure of the call: `saved` says whether the text is on disk
    const { ok: written, ...rest } = result;
    return { saved: written, ...rest };
  });
  handle('fs-library:create-file', async (_event, folder, name, content) => ({ file: await lib().createFile(folder, name, typeof content === 'string' ? content : '') }));
  handle('fs-library:create-folder', async (_event, parent, name) => lib().createFolder(parent, name));
  handle('fs-library:rename', async (_event, rel, newName, options) => ({ moved: await lib().rename(rel, newName, { newFile: !!options && options.newFile === true }) }));
  handle('fs-library:move', async (_event, rel, folder) => ({ moved: await lib().move(rel, folder) }));
  handle('fs-library:duplicate', async (_event, rel) => ({ copy: await lib().duplicate(rel) }));
  handle('fs-library:trash', async (_event, rel) => lib().remove(rel));
  // The system's Trash in the file manager. No argument is read: what is opened is decided in this process.
  handle('fs-library:open-trash', async () => {
    let answer = null;
    try { answer = await openTrash(); } catch (error) { log(`[FsLibrary] opening the Trash failed: ${error && error.message}`); }
    if (!answer || answer.ok !== true) throw new FsLibraryError('open-trash-failed', 'The Trash could not be opened.');
    return {};
  });
  handle('fs-library:read-all', async () => lib().readAll());

  return {
    state, ready,
    /** The library over the chosen folder, or null (no folder, or it is not there): electron/run-ipc.cjs confines a run to it. */
    library: () => library,
    /** Stop the watcher (the app is quitting). */
    dispose: () => { if (stopWatching) { stopWatching(); stopWatching = null; } },
  };
}

module.exports = { installFsLibraryIpc, CHANNELS, EVENTS, NEW_FOLDER_NAME };
