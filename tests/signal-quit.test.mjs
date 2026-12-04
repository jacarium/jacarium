#!/usr/bin/env node
/**
 * Quitting on a signal (electron/signal-quit.cjs), with stand-ins for the app: what Ctrl+C in the terminal the
 * app was started from does, and what it never does.
 *
 *   - one signal starts the app's normal quit and marks it as unattended (the Run panel stops its programs
 *     without asking); a quit that does not finish in time is finished by hand: the children are stopped by
 *     their handles and the process leaves with the signal's exit code;
 *   - unsaved files are never lost to ONE signal: the question is shown (without blocking), the deadline is
 *     suspended while it is open, the terminal is told; Cancel leaves the app running and as it was; Don't Save
 *     quits; Save All quits once the files are saved, and stays when they could not be;
 *   - a SECOND signal while the question is open closes it and quits without saving, and says so;
 *   - a quit asked for in the app (no signal) is left alone: the window's own question is asked as always;
 *   - electron/main.cjs wires it: SIGINT and SIGTERM, the Run panel's question skipped for a signal only, the
 *     window's question not blocking for a signal only; run.sh still hands the terminal's Ctrl+C to the app.
 *
 * Run: node tests/signal-quit.test.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { createSignalQuit, EXIT_CODES } = createRequire(import.meta.url)(path.join(repo, 'electron', 'signal-quit.cjs'));
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail ? ' | ' + String(detail).slice(0, 700) : ''}`); if (!ok) failed++; };
const tick = () => new Promise((resolve) => setImmediate(resolve));

/** One app, as the module sees it: what was called, timers that fire when the test says so, a question the test answers. */
function harness({ saveAnswer = true } = {}) {
  const calls = [];
  const logs = [];
  const timers = [];
  let question = null;
  const quitter = createSignalQuit({
    quit: () => calls.push('quit'),
    exit: (code) => calls.push(`exit ${code}`),
    cleanup: () => calls.push('cleanup'),
    askUnsaved: (signal) => new Promise((resolve) => {
      calls.push('ask');
      question = { resolve, signal };
      signal.addEventListener('abort', () => { calls.push('question closed'); resolve('cancel'); });   // (as the native dialog: closed, it answers Cancel)
    }),
    saveAll: async () => { calls.push('saveAll'); return saveAnswer; },
    log: (line) => logs.push(line),
    graceMs: 5000,
    setTimer: (fn, ms) => { const t = { fn, ms, live: true }; timers.push(t); return t; },
    clearTimer: (t) => { t.live = false; },
  });
  return { quitter, calls, logs, timers, answer: (choice) => question.resolve(choice), live: () => timers.filter((t) => t.live), fire: () => { const t = timers.filter((x) => x.live).pop(); t.live = false; t.fn(); } };
}

// --- one signal, nothing in the way -------------------------------------------------------------------------------------
{
  const h = harness();
  check('before any signal: not an unattended quit, and the window\'s question is the usual one', h.quitter.unattended() === false && h.quitter.onUnsaved() === 'normal' && h.calls.length === 0);
  h.quitter.onSignal('SIGINT');
  check('SIGINT starts the app\'s normal quit, once, and says so on the terminal', h.calls.join() === 'quit' && /SIGINT: quitting/.test(h.logs.join('\n')), h.calls.join());
  check('...as an unattended quit (the Run panel stops its programs without asking), with a deadline', h.quitter.unattended() === true && h.live().length === 1 && h.live()[0].ms === 5000);
  h.fire();
  check('a quit that does not finish in time is finished by hand: the children are stopped, then the process leaves with 130', h.calls.join() === 'quit,cleanup,exit 130', h.calls.join());
}
{
  const h = harness();
  h.quitter.onSignal('SIGTERM');
  h.fire();
  check('SIGTERM likewise, leaving with 143', h.calls.join() === 'quit,cleanup,exit 143' && EXIT_CODES.SIGTERM === 143, h.calls.join());
}
{
  const h = harness();
  h.quitter.onSignal('SIGINT');
  h.quitter.onSignal('SIGINT');
  check('a second signal while the quit is under way asks again, with a short deadline', h.calls.join() === 'quit,quit' && h.live().length === 1 && h.live()[0].ms === 1500 && /again: quitting now/.test(h.logs.join('\n')), JSON.stringify(h.live()));
  check('...and from then on nothing holds the window: unload anyway', h.quitter.onUnsaved() === 'unload');
}

// --- unsaved files --------------------------------------------------------------------------------------------------------
{
  const h = harness();
  h.quitter.onSignal('SIGINT');
  const verdict = h.quitter.onUnsaved();
  await tick();
  check('unsaved files and ONE signal: the window stays, the question is asked, the terminal is told', verdict === 'asked' && h.calls.join() === 'quit,ask' && /unsaved changes: answer the question in the app's window, or press Ctrl\+C again to quit without saving/.test(h.logs.join('\n')), h.calls.join());
  check('...and the deadline is suspended while a person is asked', h.live().length === 0 && h.quitter.state().asking === true);
  check('the window asking again while the question is open opens no second one', h.quitter.onUnsaved() === 'asked' && h.calls.filter((c) => c === 'ask').length === 1);
  h.answer('cancel');
  await tick(); await tick();
  check('Cancel: the app stays open and is as it was - no quit, no deadline, the next quit asks about programs again', h.calls.join() === 'quit,ask' && h.live().length === 0 && h.quitter.unattended() === false && h.quitter.onUnsaved() === 'normal', JSON.stringify(h.quitter.state()));
}
{
  const h = harness();
  h.quitter.onSignal('SIGINT');
  h.quitter.onUnsaved();
  await tick();
  h.answer('discard');
  await tick(); await tick();
  check('Don\'t Save: the quit goes on, and the window unloads without asking again', h.calls.join() === 'quit,ask,quit' && h.quitter.onUnsaved() === 'unload' && h.live().length === 1, h.calls.join());
}
{
  const h = harness({ saveAnswer: true });
  h.quitter.onSignal('SIGINT');
  h.quitter.onUnsaved();
  await tick();
  h.answer('save');
  await tick(); await tick(); await tick();
  check('Save All: the files are saved first, then the quit goes on', h.calls.join() === 'quit,ask,saveAll,quit' && h.live().length === 1, h.calls.join());
}
{
  const h = harness({ saveAnswer: false });
  h.quitter.onSignal('SIGINT');
  h.quitter.onUnsaved();
  await tick();
  h.answer('save');
  await tick(); await tick(); await tick();
  check('Save All that could not save everything: the app stays open, and says why', h.calls.join() === 'quit,ask,saveAll' && h.quitter.unattended() === false && /could not all be saved/.test(h.logs.join('\n')), h.calls.join());
}
{
  const h = harness();
  h.quitter.onSignal('SIGINT');
  h.quitter.onUnsaved();
  await tick();
  h.quitter.onSignal('SIGINT');
  await tick(); await tick();
  check('a SECOND signal while the question is open: the question is closed and the app quits without saving, saying so', h.calls.join() === 'quit,ask,question closed,quit' && /again: quitting WITHOUT saving the changed files/.test(h.logs.join('\n')), h.calls.join());
  check('...the window unloads anyway, the closed question\'s "Cancel" changes nothing, and the deadline is back', h.quitter.onUnsaved() === 'unload' && h.quitter.unattended() === true && h.live().length === 1 && h.calls.filter((c) => c === 'quit').length === 2, JSON.stringify(h.quitter.state()));
}

// --- the wiring -----------------------------------------------------------------------------------------------------------
const main = fs.readFileSync(path.join(repo, 'electron', 'main.cjs'), 'utf8');
const runIpc = fs.readFileSync(path.join(repo, 'electron', 'run-ipc.cjs'), 'utf8');
check('main.cjs listens to SIGINT and SIGTERM once the app is ready (Electron\'s own handlers, installed while it starts, would replace an earlier one) and hands them to the module', /app\.whenReady\(\)\.then\(\(\) => \{\s*for \(const name of \['SIGINT', 'SIGTERM'\]\) process\.on\(name, \(\) => signalQuit\.onSignal\(name\)\);\s*\}\);/.test(main));
check('...its cleanup stops only what this process holds: the backend, the Run panel\'s programs, the watcher', /cleanup: \(\) => \{\s*try \{ if \(serverProcess\) serverProcess\.kill\(\); \}[^\n]*\n\s*try \{ runIpc\.dispose\(\); \}[^\n]*\n\s*try \{ fsLibraryIpc\.dispose\(\); \}/.test(main) && !/pkill|killall/.test(main));
check('the window\'s question: a signal\'s quit goes through the module first, any other quit is asked as before (the blocking question)', /const fromSignal = signalQuit\.onUnsaved\(\);\s*if \(fromSignal !== 'normal'\) \{ if \(fromSignal === 'unload'\) event\.preventDefault\(\); return; \}\s*const choice = dialog\.showMessageBoxSync\(mainWindow, UNSAVED_FILES_QUESTION\);/.test(main));
check('the Run panel\'s "programs are still running" question is skipped for a signal\'s quit only, and will-quit still stops them', /if \(!count \|\| quitConfirmed\) return;\s*if \(unattendedQuit\(\)\) return;/.test(runIpc) && /unattendedQuit = \(\) => false/.test(runIpc) && /unattendedQuit: \(\) => signalQuit\.unattended\(\)/.test(main) && /app\.on\('will-quit', \(\) => \{ manager\.stopAll\(\); terminals\.closeAll\(\);[^\n}]*\}\);/.test(runIpc));   // (whatever else it cleans up after those two - the run blocks' temp files)

// run.sh (development): the dev server and Electron stay in the terminal's own foreground process group, so the
// terminal's Ctrl+C reaches them; nothing is moved to the background, to a session of its own, or behind a trap
const runSh = fs.readFileSync(path.join(repo, 'run.sh'), 'utf8');
const devLine = runSh.split('\n').find((l) => /concurrently/.test(l) && !/^\s*#/.test(l)) || '';
check('run.sh hands the terminal to the dev server and Electron: exec, concurrently -k, in the foreground', /^\s*exec npx concurrently -k /.test(devLine) && !/&\s*$/.test(devLine) && !/\bsetsid\b|\bnohup\b|\bdisown\b/.test(runSh) && !/trap\s+['"]{2}\s+(INT|SIGINT)|trap\s+-\s/.test(runSh), devLine);
check('...and says so', /Ctrl\+C stops both/.test(runSh));

console.log(failed ? `\n${failed} check(s) FAILED` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
