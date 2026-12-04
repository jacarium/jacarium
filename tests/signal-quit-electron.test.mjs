#!/usr/bin/env node
/**
 * Ctrl+C quits the desktop app (SIGINT to its main process, as the terminal ./run.sh was started from sends
 * it), in the REAL app - electron/signal-quit.cjs has the rules, tests/signal-quit.test.mjs its logic, and
 * tests/run-login-env-terminal.test.mjs the terminal side (the signal arriving at all).
 *
 *   1. idle: one SIGINT, the app is gone within seconds, and so is everything it started (its backend, its
 *      helper processes);
 *   2. with a program running from the Run panel (a script and the process it started) and a terminal open:
 *      one SIGINT, the app is gone within seconds WITHOUT asking "programs are still running" (a signal cannot
 *      answer), the program, what it started and the terminal's shell are gone - and a process of this test's
 *      own beside them is not;
 *   3. with a file of the Files section changed and not saved: ONE SIGINT does not quit - the usual question is
 *      shown, not blocking, and the app stays; a SECOND SIGINT quits without saving: the file on disk is as it
 *      was.
 *
 * SAFETY: each app is this test's own (tests/helpers/electron-app.mjs: a temp profile, the mock keychain, a dev
 * server on a port of its own). SIGINT goes to the app's main process through the handle Playwright holds for
 * the child it started (app.process()) - never to a pid looked up, a name or a group. Whether a process is
 * alive is asked with signal 0, which signals nothing. The interpreters are fakes on a temp PATH with a temp
 * HOME; none of this machine's is found or run, and the login shell is not asked. The native dialogs are
 * stand-ins; the clipboard is not used.
 * POSIX only. Run: node tests/signal-quit-electron.test.mjs
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { launchElectronApp } from './helpers/electron-app.mjs';
import { descendantPids } from './helpers/bounded-electron.mjs';
import { sleep } from './helpers/live-documents-app.mjs';
import { reapOnExit } from './helpers/reap.mjs';

let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail ? ' | ' + String(detail).slice(0, 700) : ''}`); if (!ok) failed++; };
if (process.platform === 'win32') { console.log('SKIP: signals and shells here are POSIX'); process.exit(0); }
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { loadPty } = createRequire(import.meta.url)(path.join(repo, 'electron', 'terminal-manager.cjs'));
const hasPty = !!loadPty().pty;

const QUIT_WITHIN = 8000;   // "promptly": the app's own deadline for a signal's quit is 5 s
const OWN_PORT = Number(process.env.SIGNAL_QUIT_TEST_PORT || 5470);
const WORK = await fsp.realpath(await fsp.mkdtemp(path.join(os.tmpdir(), 'jacarium-signal-quit-')));
const HOME = path.join(WORK, 'home');
const BIN = path.join(WORK, 'bin');
const ROOT = path.join(HOME, 'Signal library');
const ASKED = path.join(WORK, 'programs-question-asked');   // written by the stand-in if the blocking question is ever asked
const write = async (file, body, mode = 0o644) => { await fsp.mkdir(path.dirname(file), { recursive: true }); await fsp.writeFile(file, body, { mode }); return file; };
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (error) { return error.code === 'EPERM'; } };   // (signal 0 asks; it signals nothing)
const waitFor = async (fn, ms = 10000, step = 120) => { const end = Date.now() + ms; let last; while (Date.now() < end) { last = await fn(); if (last) return last; await sleep(step); } return last; };

await write(path.join(BIN, 'python3'), '#!/bin/sh\nif [ "$1" = "--version" ]; then echo "Python 3.12.7"; exit 0; fi\nexec /bin/sh "$@"\n', 0o755);
await write(path.join(ROOT, 'sleeper.py'), '/bin/sleep 60 &\necho "pids $$ $!"\necho "ready"\nwait\n');
await write(path.join(ROOT, 'notes.md'), '# notes\n');
await write(path.join(ROOT, 'other.md'), '# other\n');
const RUN_ENV = { HOME, PATH: BIN, SHELL: '/bin/sh', PS1: '$ ', ENV: '', NVM_DIR: path.join(WORK, 'none'), PYENV_ROOT: path.join(WORK, 'none'), RBENV_ROOT: path.join(WORK, 'none'), CONDA_EXE: '', JACARIUM_LOGIN_ENV: 'off', JACARIUM_RUN_SCAN: 'on', JACARIUM_RUN_PATH_ONLY: '1' };

/** SIGINT to the app's main process (Playwright's handle of its own child), and how it ended - or null when it is still there after `ms`. */
function signalAndWait(app, ms = QUIT_WITHIN) {
  const child = app.process();
  const started = Date.now();
  return new Promise((resolve) => {
    if (child.exitCode !== null || child.signalCode !== null) { resolve({ code: child.exitCode, signal: child.signalCode, ms: 0, already: true }); return; }
    const timer = setTimeout(() => { child.removeListener('exit', onExit); resolve(null); }, ms);
    const onExit = (code, signal) => { clearTimeout(timer); resolve({ code, signal, ms: Date.now() - started }); };
    child.once('exit', onExit);
    child.kill('SIGINT');
  });
}
const isRunning = (app) => { const child = app.process(); return child.exitCode === null && child.signalCode === null; };
const tidOf = (page) => (id) => page.locator(`[data-testid="${id}"]`);
const showFiles = async (page) => {
  const tid = tidOf(page);
  await page.locator('[data-testid="documents-header"] button[aria-label="Menu"]').click();
  await tid('view-menu').hover();
  await tid('view-menu-files').click();
  await tid('storage-folder-choose').click();
  await tid('storage-folder-preview').waitFor({ timeout: 20000 });
  await tid('storage-folder-open').click();
  await tid('files-section').waitFor({ timeout: 20000 });
  await waitFor(async () => (await page.locator('[data-testid="files-file"]').count()) >= 2);
};
const fileRowOf = (page) => (rel) => page.locator(`[data-testid="files-section"] .sc-row:has([data-file-path="${rel}"])`).first();
/** The native dialogs as stand-ins: the folder picker picks ROOT; questions answer `answer`; the BLOCKING question leaves a mark and cancels. */
const standIns = (app, { answer = 0, hold = false } = {}) => app.evaluate(({ dialog, shell }, { root, asked, answer, hold }) => {
  const nodeFs = process.mainModule.require('fs');
  global.__quitTest = { picks: [root], questions: [], closed: 0 };
  dialog.showOpenDialog = async () => { const pick = global.__quitTest.picks.shift(); return pick ? { canceled: false, filePaths: [pick] } : { canceled: true, filePaths: [] }; };
  dialog.showMessageBox = (...args) => {
    const options = args[args.length - 1];
    global.__quitTest.questions.push({ message: options.message, buttons: options.buttons, signal: !!options.signal });
    // (held: the question stays open, as a real one does until somebody answers - or until its signal closes it)
    if (hold && options.signal) return new Promise((resolve) => { options.signal.addEventListener('abort', () => { global.__quitTest.closed += 1; resolve({ response: options.cancelId }); }); });
    return Promise.resolve({ response: answer });
  };
  dialog.showMessageBoxSync = (...args) => { nodeFs.writeFileSync(asked, JSON.stringify(args[args.length - 1].message || '')); return 1; };
  shell.trashItem = async () => {};
  shell.openPath = async () => '';
  shell.showItemInFolder = () => {};
  return dialog.showMessageBox.toString().includes('__quitTest') && dialog.showMessageBoxSync.toString().includes('asked');
}, { root: ROOT, asked: ASKED, answer, hold });

const bystander = reapOnExit(spawn('/bin/sleep', ['300'], { stdio: 'ignore' }));   // an unrelated process of this test
let skipped = false;
try {
  // --- 1. idle ------------------------------------------------------------------------------------------------------
  {
    const launched = await launchElectronApp({ profilePrefix: 'electron-signal-quit-idle-', ownPort: OWN_PORT });
    if (launched.skip) { console.log(`SKIP: ${launched.skip}`); skipped = true; throw new Error('skip'); }
    const { app, close } = launched;
    try {
      const pid = app.process().pid;
      const children = descendantPids(pid);
      check(`the app is running (pid ${pid}) with processes of its own (${children.length}: its backend, its helpers)`, isRunning(app) && children.length > 0);
      const ended = await signalAndWait(app);
      check(`idle: SIGINT quits the app (${ended ? `${ended.ms} ms, exit code ${ended.code}${ended.signal ? `, ${ended.signal}` : ''}` : `still running after ${QUIT_WITHIN} ms`})`, !!ended && !ended.already && ended.ms < QUIT_WITHIN, JSON.stringify(ended));
      const gone = await waitFor(() => children.every((p) => !alive(p)), 6000);
      check('...and what it started is gone with it (the backend, the helper processes)', gone === true, children.filter(alive).join(','));
      check('...a process of this test\'s own is untouched', alive(bystander.pid) && bystander.exitCode === null);
    } finally { await close(); }
  }

  // --- 2. a program running from the Run panel, and a terminal open --------------------------------------------------
  {
    const launched = await launchElectronApp({ profilePrefix: 'electron-signal-quit-run-', ownPort: OWN_PORT, env: RUN_ENV });
    if (launched.skip) { console.log(`SKIP: ${launched.skip}`); skipped = true; throw new Error('skip'); }
    const { app, page, close } = launched;
    const tid = tidOf(page);
    const fileRow = fileRowOf(page);
    try {
      check('the native dialogs are stand-ins for this run', (await standIns(app, { answer: 0 })) === true);
      await showFiles(page);
      await fileRow('sleeper.py').click({ button: 'right' });
      await tid('menu-run-file').click();
      const outputText = async () => ((await tid('run-output').count()) ? tid('run-output').innerText() : '');
      await waitFor(async () => /ready/.test(await outputText()), 15000);
      const pids = (/pids (\d+) (\d+)/.exec(await outputText()) || []).slice(1).map(Number);
      check('a program is running from the Run panel: its process and the one it started are alive', pids.length === 2 && pids.every(alive), `${pids.join(' ')} | ${await outputText()}`);
      let shellPid = null;
      if (hasPty) {
        await tid('run-tab-terminal').click();
        await tid('terminal-empty-new').click();
        await page.locator('[data-testid="terminal-view"] .xterm-rows').waitFor({ timeout: 15000 });
        const screen = () => page.evaluate(() => { const rows = document.querySelector('[data-testid="terminal-view"] .xterm-rows'); return rows ? Array.from(rows.children, (r) => r.textContent.replace(/ /g, ' ').trimEnd()).join('\n') : ''; });
        await waitFor(async () => /\$/.test(await screen()));
        await page.locator('[data-testid="terminal-view"] .xterm-helper-textarea').focus();
        await page.keyboard.type('echo "shellpid=$$"\n', { delay: 5 });
        await waitFor(async () => /shellpid=\d+/.test(await screen()), 8000);
        shellPid = Number((/shellpid=(\d+)/.exec(await screen()) || [])[1]);
        check('a terminal is open: its shell is a process of its own', Number.isInteger(shellPid) && shellPid > 1 && alive(shellPid), String(shellPid));
      } else console.log(`SKIP: the terminal component is not installed for ${process.platform}-${process.arch}: the program alone`);
      const all = shellPid ? [...pids, shellPid] : pids;
      const ended = await signalAndWait(app);
      check(`with a program running and a terminal open: SIGINT quits the app (${ended ? `${ended.ms} ms` : `still running after ${QUIT_WITHIN} ms`})`, !!ended && !ended.already && ended.ms < QUIT_WITHIN, JSON.stringify(ended));
      check('...without the "programs are still running" question: a signal cannot answer it', !fs.existsSync(ASKED), fs.existsSync(ASKED) ? fs.readFileSync(ASKED, 'utf8') : '');
      const gone = await waitFor(() => all.every((p) => !alive(p)), 8000);
      check('...the program, the process it started and the terminal\'s shell are gone', gone === true, all.filter(alive).join(','));
      check('...and only they: a process of this test\'s own beside them is alive', alive(bystander.pid) && bystander.exitCode === null);
    } finally { await close(); }
  }

  // --- 3. a file with unsaved changes ---------------------------------------------------------------------------------
  {
    const launched = await launchElectronApp({ profilePrefix: 'electron-signal-quit-unsaved-', ownPort: OWN_PORT, env: { HOME } });
    if (launched.skip) { console.log(`SKIP: ${launched.skip}`); skipped = true; throw new Error('skip'); }
    const { app, page, close } = launched;
    const tid = tidOf(page);
    const fileRow = fileRowOf(page);
    try {
      check('the native dialogs are stand-ins for this run (the question stays open until answered or closed)', (await standIns(app, { hold: true })) === true);
      await showFiles(page);
      await page.evaluate(async () => { const m = await import('/src/utils/filesAutoSave.js'); m.setFilesAutoSave((old) => ({ ...old, mode: 'off' })); });   // (Cmd/Ctrl+S only: an edit stays unsaved)
      await fileRow('notes.md').click();
      const editorValue = () => page.evaluate(() => { const el = document.querySelector('[data-testid="documents-pane-left"] .sc-editor-cm'); return el && el.editorSurface ? el.editorSurface.value : null; });
      await waitFor(async () => (await editorValue()) === '# notes\n');
      await page.evaluate(() => { const s = document.querySelector('[data-testid="documents-pane-left"] .sc-editor-cm').editorSurface; s.focus(); const end = s.value.length; s.setSelectionRange(end, end); });
      await page.keyboard.insertText('not saved ');
      await waitFor(async () => (await tid('status-bar-unsaved').count()) === 1, 5000);
      check('a file of the Files section has changes that are not on disk', (await editorValue()) === '# notes\nnot saved ' && fs.readFileSync(path.join(ROOT, 'notes.md'), 'utf8') === '# notes\n' && (await tid('status-bar-unsaved').count()) === 1);

      const first = await signalAndWait(app, 3500);
      check('ONE SIGINT does not quit an app with unsaved files: 3.5 s later it is still running', first === null && isRunning(app), JSON.stringify(first));
      const asked = await waitFor(async () => { const q = await app.evaluate(() => global.__quitTest.questions); return q.length ? q : null; }, 4000);
      check('...the usual question is shown in the app - Save All / Don\'t Save / Cancel - and not as a blocking one', !!asked && asked.length === 1 && asked[0].message === 'Save changes to your files?' && asked[0].buttons.join('|') === "Save All|Don't Save|Cancel" && asked[0].signal === true && !fs.existsSync(ASKED), JSON.stringify(asked));
      check('...the window and its unsaved text are still there', (await editorValue()) === '# notes\nnot saved ' && fs.readFileSync(path.join(ROOT, 'notes.md'), 'utf8') === '# notes\n');

      const second = await signalAndWait(app);
      check(`a SECOND SIGINT while the question is open quits (${second ? `${second.ms} ms` : `still running after ${QUIT_WITHIN} ms`})`, !!second && !second.already && second.ms < QUIT_WITHIN, JSON.stringify(second));
      check('...without saving: the file on disk is as it was', fs.readFileSync(path.join(ROOT, 'notes.md'), 'utf8') === '# notes\n');
    } finally { await close(); }
  }
} catch (error) {
  if (!skipped) check('the run completed', false, error && error.stack ? error.stack : String(error));
} finally {
  try { bystander.kill('SIGKILL'); } catch { /* gone */ }   // (this test's own process, by its handle)
  await fsp.rm(WORK, { recursive: true, force: true });
}
console.log(failed ? `\n${failed} check(s) FAILED` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
