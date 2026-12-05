// The Help menu's two actions that leave the window: Give Feedback and
// Check for Updates... (electron/main.cjs builds the menu from
// helpMenuItems()).
//
// Give Feedback opens the project's issue tracker in the default browser:
// one fixed https URL, compared exactly before it reaches
// shell.openExternal. No contact address is shown anywhere - feedback, bug
// reports and feature requests all go to GitHub Issues. Only when the
// browser cannot be opened does a dialog appear, with the address to copy.
//
// Check for Updates... always answers the click with something visible:
//   - the app's main window is in front and loaded: it is told
//     ('check-for-updates') and shows "Checking...", then the new version,
//     "You have the latest version" or "Could not check for updates" with
//     the reason (src/components/UpdateAvailable.jsx). The preload's
//     listener confirms that the page heard it
//     ('check-for-updates:received' -> rendererReceived());
//   - no such window (all windows closed on macOS, a Tasks / Kanban /
//     Workflow window in front, the page still loading), or the window did
//     not confirm in RENDERER_ACK_MS: the check runs here and the answer is
//     a native dialog.
// A click while a check is running adds nothing: the window ignores it, and
// here one native check runs at a time (the checker itself also shares one
// request between callers).
//
// Kept free of Electron imports (main.cjs passes dialog, shell, the windows
// and the checker in), which is what makes tests/help-menu.test.mjs possible
// without a browser, a window or GitHub.

const FEEDBACK_URL = 'https://github.com/jacarium/jacarium/issues';
const RENDERER_ACK_MS = 1500;

/** True for the one address Give Feedback may open. */
function isFeedbackUrl(url) {
  return url === FEEDBACK_URL;
}

/**
 * Help > Give Feedback: the issues page in the default browser.
 * Resolves to { opened, url }; never throws.
 */
async function giveFeedback({ shell, dialog, url = FEEDBACK_URL, log = () => {} }) {
  if (!isFeedbackUrl(url)) {
    log('[Help] Give Feedback: refused an address that is not the issues page');
    return { opened: false, url: null };
  }
  try {
    await shell.openExternal(url);
    return { opened: true, url };
  } catch (error) {
    log(`[Help] Give Feedback: the browser did not open: ${error && error.message}`);
    try {
      await dialog.showMessageBox({
        type: 'info',
        title: 'Give Feedback',
        message: 'Report a bug or suggest a feature on GitHub',
        detail: `The browser could not be opened. The address is:\n\n${url}`,
        buttons: ['OK']
      });
    } catch { /* nothing more to show */ }
    return { opened: false, url };
  }
}

/** The window that can show the check itself: the app's main window, loaded, and in front (or nothing else in front). */
function rendererTarget({ mainWindow, focusedWindow }) {
  if (!mainWindow || mainWindow.isDestroyed()) return null;
  if (focusedWindow && focusedWindow !== mainWindow) return null;
  const contents = mainWindow.webContents;
  if (!contents || contents.isDestroyed() || contents.isLoading() || contents.isCrashed()) return null;
  return mainWindow;
}

/** What the native dialog says for a status of the checker (update-check.cjs status()). */
function updateDialogFor(status) {
  if (status && status.updateAvailable) {
    const stale = status.lastError ? `\n\nGitHub could not be reached just now (${status.lastError}); this is from the last check that worked.` : '';
    return {
      kind: 'update',
      options: {
        type: 'info',
        title: 'Check for Updates',
        message: `Jacarium ${status.latestVersion} is available`,
        detail: `You have ${status.currentVersion}.${stale}`,
        buttons: [(status.download && status.download.label) || 'Open the releases page', 'Later'],
        defaultId: 0,
        cancelId: 1
      }
    };
  }
  if (!status || status.lastError) {
    return {
      kind: 'error',
      options: {
        type: 'warning',
        title: 'Check for Updates',
        message: 'Could not check for updates',
        detail: (status && status.lastError) || 'The check did not finish.',
        buttons: ['OK']
      }
    };
  }
  return {
    kind: 'latest',
    options: {
      type: 'info',
      title: 'Check for Updates',
      message: 'You have the latest version',
      detail: `Jacarium ${status.currentVersion} is the newest release.`,
      buttons: ['OK']
    }
  };
}

/**
 * Help > Check for Updates...
 * @param {object} deps
 * @param {function} deps.getMainWindow     () => the app's main BrowserWindow or null
 * @param {function} deps.getFocusedWindow  () => BrowserWindow.getFocusedWindow()
 * @param {function} deps.runCheck          () => Promise<status> (the checker's manual check)
 * @param {object}   deps.dialog            Electron's dialog
 * @param {function} deps.openExternal      (url) => Promise (http(s) only)
 * @param {function} [deps.setTimer]        setTimeout
 * @param {number}   [deps.ackMs]           how long the window has to confirm
 * @param {function} [deps.log]
 * @returns {{ click: () => Promise<string>, rendererReceived: () => void }}
 *   click() resolves to how it was answered: 'renderer', 'native:update',
 *   'native:latest', 'native:error' or 'busy'.
 */
function createManualUpdateCheck(deps) {
  const log = deps.log || (() => {});
  const setTimer = deps.setTimer || setTimeout;
  const ackMs = deps.ackMs == null ? RENDERER_ACK_MS : deps.ackMs;
  let nativeRunning = false;
  let waitingForRenderer = null;

  async function native() {
    if (nativeRunning) return 'busy';
    nativeRunning = true;
    try {
      let status = null;
      try { status = await deps.runCheck(); } catch (error) { status = { updateAvailable: false, lastError: String(error && error.message || error) }; }
      const { kind, options } = updateDialogFor(status);
      const answer = await deps.dialog.showMessageBox(options);
      if (kind === 'update' && answer && answer.response === 0 && status.download && status.download.url) {
        try { await deps.openExternal(status.download.url); } catch (error) { log(`[UpdateCheck] the download did not open: ${error && error.message}`); }
      }
      return `native:${kind}`;
    } catch (error) {
      log(`[UpdateCheck] the manual check could not be shown: ${error && error.message}`);
      return 'native:error';
    } finally {
      nativeRunning = false;
    }
  }

  function click() {
    const target = rendererTarget({ mainWindow: deps.getMainWindow(), focusedWindow: deps.getFocusedWindow() });
    if (!target) return native();
    if (waitingForRenderer) return waitingForRenderer.promise;
    const waiting = {};
    waiting.promise = new Promise((resolve) => { waiting.resolve = resolve; });
    waitingForRenderer = waiting;
    waiting.confirm = () => {
      if (waitingForRenderer !== waiting) return;
      waitingForRenderer = null;
      waiting.resolve('renderer');
    };
    try {
      target.webContents.send('check-for-updates');
    } catch (error) {
      log(`[UpdateCheck] the window could not be told: ${error && error.message}`);
      waitingForRenderer = null;
      return native();
    }
    // The page confirms that it heard; one that does not (a page that never
    // mounted the listener) gets the native dialog instead.
    const timer = setTimer(() => {
      if (waitingForRenderer !== waiting) return;
      waitingForRenderer = null;
      log('[UpdateCheck] the window did not start the check; answering with a dialog');
      native().then(waiting.resolve);
    }, ackMs);
    if (timer && typeof timer.unref === 'function') timer.unref();
    return waiting.promise;
  }

  /** The window heard 'check-for-updates' ('check-for-updates:received'): it shows the check itself. */
  function rendererReceived() {
    if (waitingForRenderer) waitingForRenderer.confirm();
  }

  return { click, rendererReceived };
}

/**
 * The Help menu's items.
 * @param {object} deps
 * @param {string}   deps.version           app.getVersion()
 * @param {function} deps.showWhatsNew      () => void
 * @param {function} deps.checkForUpdates   () => void
 * @param {function} deps.giveFeedback      () => void
 */
function helpMenuItems(deps) {
  return [
    { label: 'What\'s New', click: () => { deps.showWhatsNew(); } },
    // One request to GitHub on this click (works with the automatic check off)
    { label: 'Check for Updates...', click: () => { deps.checkForUpdates(); } },
    { label: 'Give Feedback', click: () => { deps.giveFeedback(); } },
    { type: 'separator' },
    { label: `Version ${deps.version}`, enabled: false }
  ];
}

module.exports = {
  FEEDBACK_URL,
  RENDERER_ACK_MS,
  isFeedbackUrl,
  giveFeedback,
  rendererTarget,
  updateDialogFor,
  createManualUpdateCheck,
  helpMenuItems
};
