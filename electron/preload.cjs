const { contextBridge, ipcRenderer } = require('electron');

// Expose protected methods that allow the renderer process to use
// ipcRenderer without exposing the entire object
contextBridge.exposeInMainWorld('electronAPI', {
  getAppPath: () => ipcRenderer.invoke('get-app-path'),
  isPackaged: () => ipcRenderer.invoke('is-packaged'),
  openExternal: (url) => ipcRenderer.invoke('open-external', url),
  onNavigateToPage: (callback) => ipcRenderer.on('navigate-to-page', (event, page) => callback(page)),
  // closing with unsaved files, answered "Save All": the page saves them and says whether it could
  onSaveAllFiles: (callback) => { const listener = () => callback(); ipcRenderer.on('files:save-all', listener); return () => ipcRenderer.removeListener('files:save-all', listener); },
  saveAllFilesDone: (ok) => ipcRenderer.send('files:save-all-done', ok === true),
  onShowWhatsNew: (callback) => {
    const listener = () => callback();
    ipcRenderer.on('show-whats-new', listener);
    // Return cleanup function
    return () => ipcRenderer.removeListener('show-whats-new', listener);
  },
  onExportDatabase: (callback) => {
    const listener = () => callback();
    ipcRenderer.on('export-database', listener);
    return () => ipcRenderer.removeListener('export-database', listener);
  },
  onImportDatabase: (callback) => {
    const listener = () => callback();
    ipcRenderer.on('import-database', listener);
    return () => ipcRenderer.removeListener('import-database', listener);
  },
  onWipeDatabase: (callback) => {
    const listener = () => callback();
    ipcRenderer.on('wipe-database', listener);
    return () => ipcRenderer.removeListener('wipe-database', listener);
  },
  onOpenSettings: (callback) => {
    const listener = () => callback();
    ipcRenderer.on('open-settings', listener);
    return () => ipcRenderer.removeListener('open-settings', listener);
  },
  onToggleSidebar: (callback) => {
    const listener = () => callback();
    ipcRenderer.on('toggle-sidebar', listener);
    return () => ipcRenderer.removeListener('toggle-sidebar', listener);
  },
  platform: process.platform,
  isElectron: true,
  // The versions actually running (Settings > About): three strings from
  // process.versions, read once, frozen - nothing else of the process.
  runtimeVersions: Object.freeze({ electron: String(process.versions.electron || ''), chrome: String(process.versions.chrome || ''), node: String(process.versions.node || '') }),
  // Settings > About's "Show data folder": the main process opens its own
  // userData directory in the file manager; no path crosses the bridge
  openDataFolder: () => ipcRenderer.invoke('app:open-data-folder'),
  getBackendPort: () => ipcRenderer.invoke('get-backend-port'),
  getAppToken: () => ipcRenderer.invoke('get-app-token'),
  // Documents PDF export through Chromium's print engine in the main
  // process (electron/pdf-export.cjs). Progress arrives per jobId; the
  // unsubscribe function returned by onExportPdfProgress must be called
  // when the export settles.
  exportPdf: (payload) => ipcRenderer.invoke('export-pdf', payload),
  cancelExportPdf: (jobId) => ipcRenderer.invoke('export-pdf-cancel', jobId),
  onExportPdfProgress: (callback) => {
    const listener = (event, update) => callback(update);
    ipcRenderer.on('export-pdf-progress', listener);
    return () => ipcRenderer.removeListener('export-pdf-progress', listener);
  },
  getLocalIps: () => ipcRenderer.invoke('get-local-ips'),
  // The editor's right-click menu: the word Chromium flagged under the
  // pointer and its suggestions (electron/spellcheck.cjs forwards them from
  // the webContents' context-menu event, at most 6 of at most 64 characters);
  // "Add to dictionary" and Settings > General > Editor's custom words and
  // languages go the other way, each validated in the main process.
  onEditorContextMenu: (callback) => {
    const listener = (event, payload) => callback(payload);
    ipcRenderer.on('editor-context-menu', listener);
    return () => ipcRenderer.removeListener('editor-context-menu', listener);
  },
  spellcheck: {
    addWord: (word) => ipcRenderer.invoke('spellcheck:add-word', word),
    removeWord: (word) => ipcRenderer.invoke('spellcheck:remove-word', word),
    listWords: () => ipcRenderer.invoke('spellcheck:list-words'),
    // a list of words read from a file in the renderer (Settings > Editor's
    // Import custom words, the database import), merged: never a path
    importWords: (words) => ipcRenderer.invoke('spellcheck:import-words', words),
    getLanguages: () => ipcRenderer.invoke('spellcheck:languages'),
    setLanguages: (codes) => ipcRenderer.invoke('spellcheck:set-languages', codes),
  },
  readEnvFile: () => ipcRenderer.invoke('read-env-file'),
  writeEnvFile: (envData) => ipcRenderer.invoke('write-env-file', envData),
  // Settings dialog: plain values + which secrets are stored (never their
  // values); a save changes a secret only when a new one is typed.
  readSettings: () => ipcRenderer.invoke('read-settings'),
  writeSettings: (payload) => ipcRenderer.invoke('write-settings', payload),
  // UI zoom: the main process owns the current zoom factor (it applies it
  // to every window's webContents and persists it across restarts). The
  // changed event fires on every zoom change - menu shortcut or Settings
  // dropdown - so the Settings UI never shows a stale value.
  getZoomFactor: () => ipcRenderer.invoke('get-zoom-factor'),
  setZoomFactor: (factor) => ipcRenderer.invoke('set-zoom-factor', factor),
  onZoomFactorChanged: (callback) => {
    const listener = (event, factor) => callback(factor);
    ipcRenderer.on('zoom-factor-changed', listener);
    return () => ipcRenderer.removeListener('zoom-factor-changed', listener);
  },
  // Debug status bar: like zoom, the main process owns the toggle (persisted
  // to ui-settings.json) and broadcasts changes to every window. While the
  // bar is enabled the main process also pushes CPU/memory numbers to every
  // window on a single shared interval ('debug-metrics'); see the debug-bar
  // section in main.cjs.
  // Keyboard shortcuts (electron/shortcuts.cjs): this profile's overrides,
  // kept in ui-settings.json by the main process, which validates a new map,
  // rebuilds the menu's accelerators and tells every window
  getShortcuts: () => ipcRenderer.invoke('get-shortcuts'),
  setShortcuts: (overrides) => ipcRenderer.invoke('set-shortcuts', overrides),
  onShortcutsChanged: (callback) => {
    const listener = (event, state) => callback(state);
    ipcRenderer.on('shortcuts-changed', listener);
    return () => ipcRenderer.removeListener('shortcuts-changed', listener);
  },
  // The File System library (electron/fs-library-ipc.cjs): Markdown files in
  // a folder chosen with the native picker IN the main process. Nothing here
  // takes an absolute path: files and folders are named relative to that
  // folder and checked there; every call answers { ok, ... } or
  // { ok: false, code, message }.
  fsLibrary: {
    state: () => ipcRenderer.invoke('fs-library:state'),
    chooseFolder: () => ipcRenderer.invoke('fs-library:choose-folder'),
    open: (options) => ipcRenderer.invoke('fs-library:open', options),
    close: () => ipcRenderer.invoke('fs-library:close'),
    setWatch: (enabled) => ipcRenderer.invoke('fs-library:set-watch', enabled),
    reveal: (rel) => ipcRenderer.invoke('fs-library:reveal', rel),
    // (options: { includeHidden } - the Files menu's "Show hidden files")
    list: (folder, cursor, options) => ipcRenderer.invoke('fs-library:list', folder, cursor, options),
    folders: () => ipcRenderer.invoke('fs-library:folders'),
    find: (query, options) => ipcRenderer.invoke('fs-library:find', query, options),
    exists: (paths) => ipcRenderer.invoke('fs-library:exists', paths),
    count: (paths) => ipcRenderer.invoke('fs-library:count', paths),
    read: (rel) => ipcRenderer.invoke('fs-library:read', rel),
    readImage: (rel) => ipcRenderer.invoke('fs-library:read-image', rel),
    readMedia: (rel) => ipcRenderer.invoke('fs-library:read-media', rel),
    mediaKind: (rel) => ipcRenderer.invoke('fs-library:media-kind', rel),
    version: (rel) => ipcRenderer.invoke('fs-library:version', rel),
    write: (rel, content, options) => ipcRenderer.invoke('fs-library:write', rel, content, options),
    createFile: (folder, name, content) => ipcRenderer.invoke('fs-library:create-file', folder, name, content),
    createFolder: (parent, name) => ipcRenderer.invoke('fs-library:create-folder', parent, name),
    rename: (rel, newName, options) => ipcRenderer.invoke('fs-library:rename', rel, newName, options),
    move: (rel, folder) => ipcRenderer.invoke('fs-library:move', rel, folder),
    duplicate: (rel) => ipcRenderer.invoke('fs-library:duplicate', rel),
    trash: (rel) => ipcRenderer.invoke('fs-library:trash', rel),
    openTrash: () => ipcRenderer.invoke('fs-library:open-trash'),
    readAll: () => ipcRenderer.invoke('fs-library:read-all'),
    onChanged: (callback) => {
      const listener = (event, change) => callback(change);
      ipcRenderer.on('fs-library:changed', listener);
      return () => ipcRenderer.removeListener('fs-library:changed', listener);
    },
    onStateChanged: (callback) => {
      const listener = (event, state) => callback(state);
      ipcRenderer.on('fs-library:state-changed', listener);
      return () => ipcRenderer.removeListener('fs-library:state-changed', listener);
    },
  },
  // The image viewer of the Files section (src/components/features/documents/ImageViewer.jsx): while it is the
  // active pane, View > Zoom In / Zoom Out / Actual Size (and their shortcuts) act on the image, not the interface.
  imageViewer: {
    setActive: (active) => ipcRenderer.send('image-viewer:active', active === true),
    onZoom: (callback) => {
      const listener = (event, direction) => callback(direction);
      ipcRenderer.on('image-viewer:zoom', listener);
      return () => ipcRenderer.removeListener('image-viewer:zoom', listener);
    },
  },
  // The Run panel (electron/run-ipc.cjs): running a file of the Files folder with an interpreter. A file is
  // named relative to the Files folder; an interpreter by the id the main process gave it. No channel takes a
  // program's path or a command line: the binary of a user-defined interpreter is chosen with the native
  // picker in the main process (chooseBinary) and stays there.
  run: {
    status: () => ipcRenderer.invoke('run:status'),
    rescan: () => ipcRenderer.invoke('run:rescan'),
    saveSettings: (partial) => ipcRenderer.invoke('run:save-settings', partial),
    chooseBinary: () => ipcRenderer.invoke('run:choose-binary'),
    saveInterpreter: (draft) => ipcRenderer.invoke('run:save-interpreter', draft),
    deleteInterpreter: (id) => ipcRenderer.invoke('run:delete-interpreter', id),
    resolve: (rel) => ipcRenderer.invoke('run:resolve', rel),
    choose: (rel, id, scope, folder) => ipcRenderer.invoke('run:choose', rel, id, scope, folder),
    start: (rel, options) => ipcRenderer.invoke('run:start', rel, options),
    // a fenced code block of a Markdown document (electron/run-ipc.cjs, "CODE BLOCKS"): the window sends the
    // block's text, its language and where it is from; the interpreter, the folder and the file it is run from
    // are the main process's
    startBlock: (request, options) => ipcRenderer.invoke('run:start-block', request, options),
    resolveBlock: (request) => ipcRenderer.invoke('run:resolve-block', request),
    chooseBlockFolder: () => ipcRenderer.invoke('run:choose-block-folder'),
    stop: (rel) => ipcRenderer.invoke('run:stop', rel),
    input: (rel, text) => ipcRenderer.invoke('run:input', rel, text),
    endInput: (rel) => ipcRenderer.invoke('run:end-input', rel),
    clear: (rel) => ipcRenderer.invoke('run:clear', rel),
    runs: () => ipcRenderer.invoke('run:runs'),
    forgetTrust: () => ipcRenderer.invoke('run:forget-trust'),
    onEvent: (callback) => {
      const listener = (event, payload) => callback(payload);
      ipcRenderer.on('run:event', listener);
      return () => ipcRenderer.removeListener('run:event', listener);
    },
    onStateChanged: (callback) => {
      const listener = (event, state) => callback(state);
      ipcRenderer.on('run:state-changed', listener);
      return () => ipcRenderer.removeListener('run:state-changed', listener);
    },
  },
  // The Run panel's terminals (electron/terminal-manager.cjs, through electron/run-ipc.cjs): a terminal is the
  // user's login shell on a pseudo-terminal in the main process. The window names a folder relative to the
  // Files folder and a terminal by the id it was given; it never names a shell, a program or an absolute path.
  terminal: {
    start: (request) => ipcRenderer.invoke('terminal:start', request),
    send: (id, data) => ipcRenderer.invoke('terminal:send', id, data),
    resize: (id, cols, rows) => ipcRenderer.invoke('terminal:resize', id, cols, rows),
    ack: (id, count) => ipcRenderer.invoke('terminal:ack', id, count),
    end: (id) => ipcRenderer.invoke('terminal:end', id),
    retitle: (id, title) => ipcRenderer.invoke('terminal:retitle', id, title),
    all: () => ipcRenderer.invoke('terminal:all'),
    attach: (id) => ipcRenderer.invoke('terminal:attach', id),
    onEvent: (callback) => {
      const listener = (event, payload) => callback(payload);
      ipcRenderer.on('terminal:event', listener);
      return () => ipcRenderer.removeListener('terminal:event', listener);
    },
  },
  getDebugBarEnabled: () => ipcRenderer.invoke('get-debug-bar-enabled'),
  setDebugBarEnabled: (enabled) => ipcRenderer.invoke('set-debug-bar-enabled', enabled),
  onDebugBarChanged: (callback) => {
    const listener = (event, enabled) => callback(enabled);
    ipcRenderer.on('debug-bar-changed', listener);
    return () => ipcRenderer.removeListener('debug-bar-changed', listener);
  },
  onDebugMetrics: (callback) => {
    const listener = (event, metrics) => callback(metrics);
    ipcRenderer.on('debug-metrics', listener);
    return () => ipcRenderer.removeListener('debug-metrics', listener);
  },
  getUsername: () => ipcRenderer.invoke('get-username'),
  // Desktop profiles (electron/profiles.cjs): the name of the open one and
  // the picker (the app relaunches)
  getProfileName: () => ipcRenderer.invoke('get-profile-name'),
  switchProfile: () => ipcRenderer.invoke('switch-profile'),
  // Home server link (electron/home-server.cjs): the token never reaches
  // this renderer; requests are made by the main process
  homeServerStatus: () => ipcRenderer.invoke('home-server:status'),
  homeServerLink: (details) => ipcRenderer.invoke('home-server:link', details),
  homeServerUnlink: () => ipcRenderer.invoke('home-server:unlink'),
  homeServerFetch: (path, init) => ipcRenderer.invoke('home-server:fetch', path, init),
  homeServerVersion: (url) => ipcRenderer.invoke('home-server:version', url),
  // the settings scope (electron/account-settings.cjs): plain values and
  // set / not set only - a secret value never crosses this bridge
  accountSettingsState: () => ipcRenderer.invoke('account-settings:state'),
  accountSettingsSetScope: (scope) => ipcRenderer.invoke('account-settings:set-scope', scope),
  accountSettingsRefresh: () => ipcRenderer.invoke('account-settings:refresh'),
  accountSettingsWrite: (payload) => ipcRenderer.invoke('account-settings:write', payload),
  accountSettingsDeviceSummary: () => ipcRenderer.invoke('account-settings:device-summary'),
  accountSettingsCopyFromDevice: (choice) => ipcRenderer.invoke('account-settings:copy-from-device', choice),
  onAccountSettingsChanged: (callback) => {
    const listener = (event, state) => callback(state);
    ipcRenderer.on('account-settings:changed', listener);
    return () => ipcRenderer.removeListener('account-settings:changed', listener);
  },
  getAppVersion: () => ipcRenderer.invoke('get-app-version'),
  // Release check (electron/update-check.cjs): the status, one request now,
  // the automatic-check setting, "Skip this version", and the main process
  // telling the window that a release is to be shown / that the Help menu
  // asked for a check.
  updateCheckStatus: () => ipcRenderer.invoke('update-check:status'),
  updateCheckRun: () => ipcRenderer.invoke('update-check:run'),
  updateCheckSetAuto: (enabled) => ipcRenderer.invoke('update-check:set-auto', enabled),
  updateCheckDismiss: (version) => ipcRenderer.invoke('update-check:dismiss', version),
  onUpdateAvailable: (callback) => {
    const listener = (event, status) => callback(status);
    ipcRenderer.on('update-available', listener);
    return () => ipcRenderer.removeListener('update-available', listener);
  },
  onCheckForUpdates: (callback) => {
    // Confirmed to the main process, which answers with a native dialog
    // when no window does (electron/help-menu.cjs)
    const listener = () => { ipcRenderer.send('check-for-updates:received'); callback(); };
    ipcRenderer.on('check-for-updates', listener);
    return () => ipcRenderer.removeListener('check-for-updates', listener);
  },
  getHostname: () => ipcRenderer.invoke('get-hostname'),
  getMachineIdOverride: () => ipcRenderer.invoke('get-machine-id-override'),
  jiraFetch: (endpoint, options) => ipcRenderer.invoke('jira-fetch', endpoint, options),
  // Main-process proxy for workflow "restapi" nodes so they can reach
  // arbitrary user-configured URLs regardless of CORS (webSecurity is
  // enabled on all BrowserWindows); see 'workflow-http-request' in main.cjs.
  workflowHttpRequest: (url, options) => ipcRenderer.invoke('workflow-http-request', url, options),
  whoisLookup: (domain) => ipcRenderer.invoke('whois-lookup', domain),
  openToolsWindow: () => ipcRenderer.invoke('open-tools-window'),
  openDiagnosticsWindow: () => ipcRenderer.invoke('open-diagnostics-window'),
  openSearchWindow: () => ipcRenderer.invoke('open-search-window'),
  openAIChatWindow: () => ipcRenderer.invoke('open-ai-chat-window'),
  openCalendarWindow: () => ipcRenderer.invoke('open-calendar-window'),
  openKanbanWindow: () => ipcRenderer.invoke('open-kanban-window'),
  openWorkflowWindow: () => ipcRenderer.invoke('open-workflow-window'),
  openTasksWindow: () => ipcRenderer.invoke('open-tasks-window')
});
