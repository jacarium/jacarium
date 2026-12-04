// Quitting because of a signal: Ctrl+C in the terminal the app was started from (SIGINT, ./run.sh in
// development), or a SIGTERM from whoever manages the process.
//
// A signal is not a click: nobody is looking at a dialog, and a signal cannot answer one. The app's two
// questions on quitting are therefore treated differently from a quit asked for in the app (Cmd+Q, closing the
// window - those keep their questions exactly as they are):
//
//   - "Programs are still running" (the Run panel, electron/run-ipc.cjs) is NOT asked. Programs never outlive
//     the app anyway; stopping them is what the person at the terminal asked for. They are stopped the same way
//     as on any quit (each run's own process group, each terminal's own shell).
//
//   - Unsaved changes in files of the Files section are never thrown away by ONE signal. The first signal
//     shows the same question as always (Save All / Don't Save / Cancel) in the app's window and says so on
//     the terminal; the app keeps running until it is answered. A SECOND signal while the question is open
//     quits without saving, and says that too. (Saving on a signal without asking would write a half-edited
//     file over a good one; quitting at once would lose work to a mistyped Ctrl+C.)
//
//   - A quit that was started by a signal and does not finish within `graceMs` (something else refuses or
//     hangs) is finished by hand: the children are stopped and the process exits. The question about unsaved
//     files is the one thing that suspends this.
//
// Free of Electron imports: electron/main.cjs gives it what it needs; tests/signal-quit.test.mjs drives it with
// stand-ins.

const EXIT_CODES = { SIGINT: 130, SIGTERM: 143, SIGHUP: 129 };

/**
 * @param {object} deps
 *   quit()                 start the app's normal quit (app.quit)
 *   exit(code)             leave now (app.exit)
 *   cleanup()              stop the app's own children by their handles (the backend, runs, terminals, the watcher)
 *   askUnsaved(signal)     show the Save All / Don't Save / Cancel question; resolves 'save' | 'discard' | 'cancel';
 *                          `signal` (an AbortSignal) closes the question
 *   saveAll()              ask the window to save every file; resolves true when all are on disk
 *   log(line)              a line for the terminal (stderr)
 *   graceMs, setTimer, clearTimer   for tests
 */
function createSignalQuit({ quit, exit, cleanup, askUnsaved, saveAll, log = () => {}, graceMs = 5000, setTimer = setTimeout, clearTimer = clearTimeout }) {
  let active = false;      // a signal asked the app to quit, and that quit is still under way
  let force = false;       // ...and nothing may hold it up any more
  let asking = null;       // the AbortController of the open question about unsaved files
  let lastSignal = 'SIGINT';
  let timer = null;

  const disarm = () => { if (timer) { clearTimer(timer); timer = null; } };
  const arm = (ms = graceMs) => {
    disarm();
    timer = setTimer(() => {
      timer = null;
      log(`[Quit] the app did not quit within ${Math.round(ms / 100) / 10} s of ${lastSignal}: stopping its processes and leaving`);
      try { cleanup(); } catch { /* best effort: leaving anyway */ }
      exit(EXIT_CODES[lastSignal] || 1);
    }, ms);
    if (timer && typeof timer.unref === 'function') timer.unref();
  };
  const reset = () => { active = false; force = false; asking = null; disarm(); };

  /** A signal arrived. */
  function onSignal(name) {
    lastSignal = name;
    if (asking) {
      force = true;
      const question = asking;
      asking = null;
      log(`[Quit] ${name} again: quitting WITHOUT saving the changed files`);
      try { question.abort(); } catch { /* already closed */ }
      arm();
      quit();
      return;
    }
    if (active) {
      force = true;
      log(`[Quit] ${name} again: quitting now`);
      arm(Math.min(graceMs, 1500));
      quit();
      return;
    }
    active = true;
    log(`[Quit] ${name}: quitting`);
    arm();
    quit();
  }

  /**
   * The window refuses to unload because files have unsaved changes (Electron's will-prevent-unload).
   * @returns {'normal'|'unload'|'asked'}  normal: not a signal's quit, the caller asks as always;
   *   unload: unload anyway (the caller calls event.preventDefault()); asked: the question is open (or still is),
   *   the window stays
   */
  function onUnsaved() {
    if (!active) return 'normal';
    if (force) return 'unload';
    if (asking) return 'asked';
    disarm();   // (a person is being asked: the app waits for the answer, however long)
    const question = new AbortController();
    asking = question;
    log('[Quit] files have unsaved changes: answer the question in the app\'s window, or press Ctrl+C again to quit without saving');
    Promise.resolve()
      .then(() => askUnsaved(question.signal))
      .catch(() => 'cancel')
      .then(async (choice) => {
        if (asking !== question) return;   // (a second signal took over, and closed the question)
        asking = null;
        if (choice === 'discard') { force = true; arm(); quit(); return; }
        if (choice === 'save') {
          let saved = false;
          try { saved = (await saveAll()) === true; } catch { saved = false; }
          if (!active) return;
          if (saved) { arm(); quit(); return; }
          log('[Quit] the files could not all be saved: the app stays open');
        }
        reset();
      });
    return 'asked';
  }

  return {
    onSignal,
    onUnsaved,
    /** Is a signal's quit under way? (The Run panel then stops its programs without asking.) */
    unattended: () => active,
    state: () => ({ active, force, asking: !!asking, armed: !!timer }),
  };
}

module.exports = { createSignalQuit, EXIT_CODES };
