#!/usr/bin/env node
/**
 * The Run panel's Terminal tab in the real desktop app: real shells (/bin/sh, a temp HOME) on real
 * pseudo-terminals, drawn by xterm.js.
 *
 *   - the first terminal in a folder asks natively (a stand-in answers: Cancel opens nothing, Open Terminal
 *     does); it is a shell in the Files folder: a typed command is echoed and answered, on a real tty;
 *   - it is fitted to the panel: resizing the panel changes the rows the program sees (stty size);
 *   - several terminals (+ new, the list, rename, close): each keeps its own screen; closing one ends ITS
 *     shell (the pid is gone) and not the other, nor a process this test started;
 *   - copy and paste through the terminal's menu; Select All; Clear;
 *   - themes: the terminal's colours are the theme's tokens, in light and dark, and with high contrast;
 *   - the keys belong to the program: a shortcut of the app that is not for terminals (F5: Run file) does
 *     nothing while the terminal has the focus, while the panel's own toggle works there;
 *   - "Run in: Terminal": Run starts the file's interpreter on a terminal of its own (not through a shell: a
 *     file name with `;` and `$(...)` executes nothing), which says how it ended and stays until closed - a .py
 *     through a fake python3 on the temp PATH, and a .sh from the code toolbar, whose input is typed in the
 *     terminal and which the toolbar's Stop ends;
 *   - closing the panel and a reload of the window keep the terminals and what they showed;
 *   - when the app closes, the shells are ended.
 *
 * SAFETY: only temp directories; a throwaway profile and the mock keychain (launchElectronApp); a temp HOME, so
 * the shells read no profile of the real user; JACARIUM_LOGIN_ENV=off. The native dialogs are stand-ins. The
 * CLIPBOARD is a stand-in too: the system clipboard belongs to whoever sits at the machine and no profile
 * isolates it, so the window's Clipboard API is replaced by one that keeps its text in the page - the test
 * stops if that cannot be done, and Electron's own clipboard module is never called. The only processes ended
 * are the app's own terminals (by the app) and this test's own child (by its handle); pids are only asked
 * about (signal 0).
 *
 * Run: node tests/run-terminal-electron.test.mjs
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { launchElectronApp, sleep } from './helpers/electron-app.mjs';
import { reapOnExit } from './helpers/reap.mjs';

let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail ? ' | ' + String(detail).slice(0, 700) : ''}`); if (!ok) failed++; };
if (process.platform === 'win32') { console.log('SKIP: the shells here are POSIX'); process.exit(0); }
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { loadPty } = createRequire(import.meta.url)(path.join(repo, 'electron', 'terminal-manager.cjs'));
if (!loadPty().pty) { console.log(`SKIP: the terminal component is not installed for ${process.platform}-${process.arch}`); process.exit(0); }

const WORK = await fsp.realpath(await fsp.mkdtemp(path.join(os.tmpdir(), 'jacarium-run-terminal-')));
const HOME = path.join(WORK, 'home');
const BIN = path.join(WORK, 'bin');
const ROOT = path.join(HOME, 'Terminal library');
const SHOTS = process.env.RUN_PANEL_SHOTS || '';
const write = async (file, body, mode = 0o644) => { await fsp.mkdir(path.dirname(file), { recursive: true }); await fsp.writeFile(file, body, { mode }); return file; };
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (error) { return error.code === 'EPERM'; } };   // (signal 0 asks; it signals nothing)
const ODD = 'odd name; touch INJECTED $(touch INJECTED2).py';
// (tools by their full path: the app's PATH is the temp one, and a run's terminal has no shell profile to add to it)
const TTY = '/usr/bin/tty';
const STTY = fs.existsSync('/bin/stty') ? '/bin/stty' : '/usr/bin/stty';

await write(path.join(BIN, 'python3'), '#!/bin/sh\nif [ "$1" = "--version" ]; then echo "Python 3.12.7"; exit 0; fi\nexec /bin/sh "$@"\n', 0o755);
await write(path.join(ROOT, 'hello.py'), 'if [ -t 1 ]; then echo "stdout is a terminal"; else echo "stdout is a pipe"; fi\nprintf "name? "\nread name\necho "hello $name"\nexit 3\n');
await write(path.join(ROOT, ODD), 'echo "odd ran in a terminal"\n');
await write(path.join(ROOT, 'job.sh'), `echo "sh on $(${TTY})"\nprintf "word? "\nread word\necho "sh got $word"\necho "jobpid=$$"\n/bin/sleep 25\n`);
// a "bash" for the temp PATH: it answers --version and otherwise runs the file with /bin/sh
await write(path.join(BIN, 'bash'), '#!/bin/sh\nif [ "$1" = "--version" ]; then echo "GNU bash, version 5.2.0(1)-release"; exit 0; fi\nexec /bin/sh "$@"\n', 0o755);
await write(path.join(ROOT, 'notes.md'), 'notes\n');
await write(path.join(ROOT, 'sub', 'inner.md'), 'inner\n');
const cleanup = () => fsp.rm(WORK, { recursive: true, force: true });   // this test's own temp directory

const launched = await launchElectronApp({
  profilePrefix: 'electron-run-terminal-',
  ownPort: 5460,   // (a dev server of this test's own: never another checkout's on :5173)
  // (the PATH is the temp one alone: the scan finds the fake interpreters and none of this machine's)
  env: { HOME, PATH: BIN, SHELL: '/bin/sh', PS1: '$ ', ENV: '', NVM_DIR: path.join(WORK, 'none'), PYENV_ROOT: path.join(WORK, 'none'), RBENV_ROOT: path.join(WORK, 'none'), CONDA_EXE: '', JACARIUM_LOGIN_ENV: 'off', JACARIUM_RUN_SCAN: 'on', JACARIUM_RUN_PATH_ONLY: '1' },
});
if (launched.skip) { console.log(`SKIP: ${launched.skip}`); await cleanup(); process.exit(0); }
const { app, page, close } = launched;
const bystander = reapOnExit(spawn('/bin/sleep', ['90'], { stdio: 'ignore' }));   // an unrelated process of this test

const tid = (id) => page.locator(`[data-testid="${id}"]`);
const waitFor = async (fn, ms = 10000, step = 120) => { const end = Date.now() + ms; let last; while (Date.now() < end) { last = await fn(); if (last) return last; await sleep(step); } return last; };
const fileRow = (rel) => page.locator(`[data-testid="files-section"] .sc-row:has([data-file-path="${rel.replace(/"/g, '\\"')}"])`).first();
/** What the terminal on screen shows, as text (xterm's rows). */
const screen = () => page.evaluate(() => { const rows = document.querySelector('[data-testid="terminal-view"] .xterm-rows'); return rows ? Array.from(rows.children, (r) => r.textContent.replace(/ /g, ' ').trimEnd()).join('\n').replace(/\n+$/, '') : ''; });
const activeTerminal = () => page.evaluate(() => { const v = document.querySelector('[data-testid="terminal-view"]'); return v ? { id: v.dataset.terminalId, kind: v.dataset.terminalKind, state: v.dataset.terminalState } : null; });
const focusTerminal = async () => { await page.locator('[data-testid="terminal-view"] .xterm-helper-textarea').focus(); };
const type = async (text) => { await focusTerminal(); await page.keyboard.type(text, { delay: 5 }); };
const shot = async (name) => { if (SHOTS) { await fsp.mkdir(SHOTS, { recursive: true }); await page.screenshot({ path: path.join(SHOTS, `${name}.png`) }); } };
const rect = (selector) => page.evaluate((s) => { const el = document.querySelector(s); if (!el) return null; const r = el.getBoundingClientRect(); return { left: Math.round(r.left), right: Math.round(r.right), top: Math.round(r.top), bottom: Math.round(r.bottom), width: Math.round(r.width), height: Math.round(r.height) }; }, selector);
/**
 * The answer to a command typed into the terminal: what follows `marker=` in its output. Each call gets a marker
 * of its own (marker1, marker2 ...), so an earlier answer still on the screen is never taken for this one; the
 * typed line itself does not count (there the marker is followed by `$`, in the answer by the value).
 */
let answers = 0;
const answerOf = async (command, marker, ms = 8000) => {
  const unique = `${marker}${++answers}`;
  await type(`${command.split(`${marker}=`).join(`${unique}=`)}\n`);
  let found = null;
  await waitFor(async () => { const m = new RegExp(`${unique}=([^$\\s][^\\s]*)`).exec(await screen()); found = m ? m[1] : null; return !!found; }, ms);
  return found;
};

let pids = [];
try {
  const stubbed = await app.evaluate(({ dialog, shell }, { root }) => {
    global.__termTest = { picks: [root], messages: [], sync: [], answer: 1 };
    dialog.showOpenDialog = async () => { const pick = global.__termTest.picks.shift(); return pick ? { canceled: false, filePaths: [pick] } : { canceled: true, filePaths: [] }; };
    dialog.showMessageBox = async (...args) => { global.__termTest.messages.push(args[args.length - 1]); return { response: global.__termTest.answer }; };
    dialog.showMessageBoxSync = (...args) => { global.__termTest.sync.push(args[args.length - 1]); return 0; };
    shell.trashItem = async () => {};
    shell.openPath = async () => '';
    shell.showItemInFolder = () => {};
    shell.openExternal = async (url) => { global.__termTest.opened = url; };
    return dialog.showMessageBox.toString().includes('__termTest');
  }, { root: ROOT });
  check('the native dialogs are stand-ins for this run', stubbed === true);
  if (!stubbed) throw new Error('the dialogs could not be replaced: stopping');
  // (a clipboard of the test's own: the system clipboard is never read or written)
  const fakeClipboard = await page.evaluate(() => {
    let held = '';
    const fake = { readText: async () => held, writeText: async (text) => { held = String(text); } };
    Object.defineProperty(navigator, 'clipboard', { configurable: true, get: () => fake });
    window.__testClipboard = { get: () => held, set: (text) => { held = String(text); } };
    return navigator.clipboard === fake;
  });
  check('the clipboard is a stand-in for this run (the system clipboard is not touched)', fakeClipboard === true);
  if (!fakeClipboard) throw new Error('the clipboard could not be replaced: stopping before anything reaches the real one');

  await page.locator('[data-testid="documents-header"] button[aria-label="Menu"]').click();
  await tid('view-menu').hover();
  await tid('view-menu-files').click();
  await tid('storage-folder-choose').click();
  await tid('storage-folder-preview').waitFor({ timeout: 5000 });
  await tid('storage-folder-open').click();
  await tid('files-section').waitFor({ timeout: 8000 });
  await waitFor(async () => (await page.locator('[data-testid="files-file"]').count()) >= 2);

  // --- the Terminal tab, the first terminal ---------------------------------------------------------------------
  await tid('status-bar-run-panel').click();
  await tid('run-panel').waitFor({ timeout: 5000 });
  check('the panel has an Output and a Terminal tab', (await tid('run-tab-output').count()) === 1 && (await tid('run-tab-terminal').count()) === 1);
  await tid('run-tab-terminal').click();
  check('with no terminal open the tab says so and offers one', (await tid('terminal-empty').count()) === 1 && (await tid('terminal-empty-new').count()) === 1 && (await tid('run-panel').getAttribute('data-run-tab')) === 'terminal');
  await tid('terminal-empty-new').click();
  await sleep(700);
  let messages = await app.evaluate(() => global.__termTest.messages);
  check('the first terminal in a folder asks with a native dialog that names the folder; Cancel opens nothing', messages.length === 1 && /Open a terminal in this folder/.test(messages[0].message) && messages[0].detail.includes('Terminal library') && /your rights/.test(messages[0].detail) && messages[0].buttons[0] === 'Open Terminal' && (await tid('terminal-view').count()) === 0, JSON.stringify(messages));
  await app.evaluate(() => { global.__termTest.answer = 0; });
  await tid('terminal-empty-new').click();
  await tid('terminal-view').waitFor({ timeout: 10000 });
  await page.locator('[data-testid="terminal-view"] .xterm-rows').waitFor({ timeout: 15000 });
  await waitFor(async () => /\$/.test(await screen()));
  const first = await activeTerminal();
  check('a terminal opens: a shell with a prompt, drawn by xterm.js', !!first && first.kind === 'shell' && first.state === 'running' && /\$/.test(await screen()), await screen());
  const sum = await answerOf('echo "sum=$((40+2))"', 'sum');
  check('a typed command is echoed and executed: the answer is on the screen', sum === '42' && (await screen()).includes('echo "sum1=$((40+2))"'), await screen());
  const where = await answerOf('echo "cwd=$(/usr/bin/basename "$(pwd)" | /usr/bin/tr " " "_")"', 'cwd');
  const same = await answerOf(`[ "$(pwd)" = "${ROOT}" ] && echo "same=$((1+1))"`, 'same');
  check('the shell starts in the Files folder', where === 'Terminal_library' && same === '2', `${where} ${same}`);
  const tty = await answerOf(`echo "tty=$(${TTY})"`, 'tty');
  check('it is a real terminal', /^\/dev\/(ttys|pts\/)\d+$/.test(tty), tty);
  const pid1 = Number(await answerOf('echo "pid=$$"', 'pid'));
  pids.push(pid1);
  check('the shell is a process of its own', Number.isInteger(pid1) && pid1 > 1 && alive(pid1), String(pid1));
  await shot('05-terminal-light');

  // --- fitted to the panel: a resize reaches the program ----------------------------------------------------------
  const size1 = (await answerOf(`echo "size=$(${STTY} size | /usr/bin/tr " " "x")"`, 'size')).split('x').map(Number);
  const view = await rect('[data-testid="terminal-view"]');
  const panel = await rect('[data-testid="run-panel"]');
  check('the terminal fills the tab (the panel\'s width, its height under the tab strip)', view.width === panel.width && view.bottom === panel.bottom && size1[0] >= 3 && size1[1] >= 40, JSON.stringify({ view, panel, size1 }));
  const midX = Math.round((panel.left + panel.right) / 2);
  await page.mouse.move(midX, panel.top - 2);
  await page.mouse.down();
  await page.mouse.move(midX, panel.top - 160, { steps: 6 });
  await page.mouse.up();
  await sleep(900);
  const panelAfter = await rect('[data-testid="run-panel"]');
  const size2 = (await answerOf(`echo "size=$(${STTY} size | /usr/bin/tr " " "x")"`, 'size')).split('x').map(Number);
  check('resizing the panel resizes the terminal: the program sees more rows, the same columns', size2[0] >= size1[0] + 4 && size2[1] === size1[1], `${size1.join('x')} -> ${size2.join('x')}; panel ${panel.height} -> ${panelAfter.height}`);

  // --- several terminals --------------------------------------------------------------------------------------------
  await type('echo "first-$((1+0))-terminal"\n');
  await waitFor(async () => (await screen()).includes('first-1-terminal'));
  await tid('terminal-new').click();
  await waitFor(async () => { const a = await activeTerminal(); return !!a && a.id !== first.id; });
  await waitFor(async () => /\$/.test(await screen()));
  const second = await activeTerminal();
  const pid2 = Number(await answerOf('echo "pid=$$"', 'pid'));
  pids.push(pid2);
  check('+ opens a second terminal: another shell, an empty screen of its own (no second question)', second.id !== first.id && pid2 !== pid1 && alive(pid2) && !(await screen()).includes('first-1-terminal') && (await app.evaluate(() => global.__termTest.messages.length)) === 2);
  check('the list has both', (await tid('terminal-select').locator('option').count()) === 2);
  await tid('terminal-rename').click();
  await tid('terminal-rename-input').fill('build log');
  await tid('terminal-rename-input').press('Enter');
  await waitFor(async () => /2: build log/.test(await tid('terminal-select').textContent()));
  check('a terminal can be renamed', /2: build log/.test(await tid('terminal-select').textContent()), await tid('terminal-select').textContent());
  await tid('terminal-select').selectOption(first.id);
  await waitFor(async () => (await activeTerminal()).id === first.id);
  check('switching back shows the first terminal with everything it showed', (await waitFor(async () => (await screen()).includes('first-1-terminal'))) === true, await screen());
  await tid('terminal-select').selectOption(second.id);
  await waitFor(async () => (await activeTerminal()).id === second.id);
  await tid('terminal-close').click();
  await waitFor(async () => !alive(pid2) && (await activeTerminal())?.id === first.id, 6000);
  check('closing a terminal ends its shell (the pid is gone) and shows the other', !alive(pid2) && (await activeTerminal())?.id === first.id && (await tid('terminal-select').count()) === 0);
  check('...and only it: the first shell and a process this test started are alive', alive(pid1) && alive(bystander.pid));

  // --- copy, paste, select all, clear ---------------------------------------------------------------------------------
  await type('echo "copy-me-$((7*6))"\n');
  await waitFor(async () => (await screen()).includes('copy-me-42'));
  await page.locator('[data-testid="terminal-screen"]').click({ button: 'right', position: { x: 60, y: 30 } });
  await tid('terminal-menu').waitFor({ timeout: 3000 });
  check('the terminal\'s menu is the shared context menu: Copy (off with no selection), Paste, Select All, Clear', (await tid('terminal-menu').getAttribute('role')) === 'menu' && (await tid('terminal-menu-copy').isDisabled()) && (await tid('terminal-menu-paste').isEnabled()) && (await tid('terminal-menu-select-all').count()) === 1 && (await tid('terminal-menu-clear').count()) === 1);
  await tid('terminal-menu-select-all').click();
  await page.locator('[data-testid="terminal-screen"]').click({ button: 'right', position: { x: 60, y: 30 } });
  check('with a selection, Copy is on', await tid('terminal-menu-copy').isEnabled());
  await tid('terminal-menu-copy').click();
  const copied = await waitFor(() => page.evaluate(() => window.__testClipboard.get()));
  check('Select All and Copy put the screen\'s text on the clipboard', /copy-me-42/.test(copied), String(copied).slice(-200));
  await page.evaluate(() => window.__testClipboard.set('echo "pasted-$((20+3))"'));
  await page.locator('[data-testid="terminal-screen"]').click({ button: 'right', position: { x: 60, y: 30 } });
  await tid('terminal-menu-paste').click();
  await sleep(300);
  await page.keyboard.press('Enter');
  check('Paste types the clipboard\'s text into the terminal', (await waitFor(async () => (await screen()).includes('pasted-23'))) === true, await screen());
  await page.locator('[data-testid="terminal-screen"]').click({ button: 'right', position: { x: 60, y: 30 } });
  await tid('terminal-menu-clear').click();
  await sleep(400);
  check('Clear empties the screen', !(await screen()).includes('pasted-23') && !(await screen()).includes('copy-me-42'), await screen());

  // the menu and what is outside it: a press on its padding (inside, not an item) keeps it; Escape closes it; a press outside closes it
  await page.locator('[data-testid="terminal-screen"]').click({ button: 'right', position: { x: 60, y: 30 } });
  await tid('terminal-menu').waitFor({ timeout: 3000 });
  const menuRect = await tid('terminal-menu').boundingBox();
  await page.mouse.move(menuRect.x + menuRect.width / 2, menuRect.y + 3); await page.mouse.down(); await page.mouse.up();   // (the menu's own padding above the first item; not a corner: those are rounded off)
  await sleep(200);
  check('a press inside the menu, beside its items, does not close it', (await tid('terminal-menu').count()) === 1);
  await page.keyboard.press('Escape'); await sleep(200);
  check('Escape closes the menu', (await tid('terminal-menu').count()) === 0);
  await page.locator('[data-testid="terminal-screen"]').click({ button: 'right', position: { x: 60, y: 30 } });
  await tid('terminal-menu').waitFor({ timeout: 3000 });
  const outsideBox = await tid('terminal-menu').boundingBox();
  const viewBox = await page.locator('[data-testid="terminal-view"]').boundingBox();
  const outsideX = outsideBox.x + outsideBox.width + 40 < viewBox.x + viewBox.width ? outsideBox.x + outsideBox.width + 40 : outsideBox.x - 20;
  await page.mouse.click(outsideX, viewBox.y + 8);
  await sleep(200);
  check('a press outside the menu closes it', (await tid('terminal-menu').count()) === 0);

  // --- themes ------------------------------------------------------------------------------------------------------------
  const look = () => page.evaluate(() => {
    const probe = document.createElement('span'); probe.className = 'os-terminal'; document.body.appendChild(probe);
    const token = { bg: getComputedStyle(probe).backgroundColor, fg: getComputedStyle(probe).color }; probe.remove();
    const rows = document.querySelector('[data-testid="terminal-view"] .xterm-rows');
    const viewEl = document.querySelector('[data-testid="terminal-view"]');
    return { token, fg: getComputedStyle(rows).color, bg: getComputedStyle(viewEl).backgroundColor, font: getComputedStyle(rows).fontFamily, size: getComputedStyle(rows).fontSize };
  });
  const light = await look();
  check('the terminal\'s colours are the theme\'s terminal tokens, its font the app\'s code font', light.fg === light.token.fg && light.bg === light.token.bg && /Red Hat Mono|mono/i.test(light.font), JSON.stringify(light));
  await page.evaluate(() => document.documentElement.classList.add('dark'));
  const dark = await waitFor(async () => { const l = await look(); return l.fg === l.token.fg && l.fg !== light.fg ? l : null; }, 5000);
  check('in the dark theme they are the dark theme\'s (the terminal follows the theme without a reload)', !!dark && dark.bg === dark.token.bg && dark.bg !== light.bg, JSON.stringify(dark));
  await shot('06-terminal-dark');
  await page.evaluate(() => document.documentElement.classList.add('ra-high-contrast'));
  const high = await waitFor(async () => { const l = await look(); return l.fg === l.token.fg && l.bg === l.token.bg ? l : null; }, 5000);
  check('with high contrast the terminal has the high-contrast tokens', !!high, JSON.stringify(high));
  await page.evaluate(() => document.documentElement.classList.remove('ra-high-contrast', 'dark'));

  // --- the Interface text size: the terminal's font is the app's small text, not a fixed number of pixels -------------------
  const fontLook = () => page.evaluate(() => {
    const probe = document.createElement('span'); probe.className = 'os-terminal font-mono text-xs'; document.body.appendChild(probe);
    const token = parseFloat(getComputedStyle(probe).fontSize); probe.remove();
    const rows = document.querySelector('[data-testid="terminal-view"] .xterm-rows');
    return { token, rows: parseFloat(getComputedStyle(rows).fontSize), root: parseFloat(getComputedStyle(document.documentElement).fontSize), rowHeight: rows.firstElementChild ? rows.firstElementChild.getBoundingClientRect().height : 0 };
  });
  const setInterface = (interfaceScale) => page.evaluate(async (interfaceScale) => { const m = await import('/src/utils/readingAids.js'); m.saveReadingAids({ interfaceScale }); }, interfaceScale);
  const size100 = await fontLook();
  check(`at 100 % the terminal's font is the small-text token (${size100.rows} px of a ${size100.root} px root)`, size100.rows > 0 && size100.rows === Math.round(size100.token), JSON.stringify(size100));
  await setInterface(150);
  const size150 = await waitFor(async () => { const l = await fontLook(); return l.rows === Math.round(l.token) && l.rows > size100.rows ? l : null; }, 5000);
  check(`at a 150 % Interface size it follows without a reload: 1.5 times the size (${size150 && size150.rows} px), taller rows`, !!size150 && size150.root === size100.root * 1.5 && size150.rows === Math.round(size100.token * 1.5) && size150.rowHeight > size100.rowHeight, JSON.stringify({ size100, size150 }));
  await shot('06b-terminal-interface-150');
  await setInterface(100);
  const sizeBack = await waitFor(async () => { const l = await fontLook(); return l.rows === size100.rows ? l : null; }, 5000);
  check('back at 100 % it is the size it was', !!sizeBack, JSON.stringify(sizeBack));
  await waitFor(async () => (await look()).fg === light.fg, 5000);

  // --- the keys belong to the program ----------------------------------------------------------------------------------------
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('openAppSettings', { detail: { tab: 'interpreters' } })));
  await tid('interpreters-settings').waitFor({ timeout: 8000 });
  check('Settings > Interpreters has "Run in" (Output is the default) and where new terminals start', (await tid('run-in').locator('button[aria-pressed="true"]').textContent()) === 'Output' && (await tid('terminal-cwd').inputValue()) === 'root');
  await page.keyboard.press('Escape');
  await waitFor(async () => (await tid('settings-modal').count()) === 0);
  const runsBefore = await page.evaluate(async () => (await window.electronAPI.run.runs()).runs.length);
  await focusTerminal();
  await page.keyboard.press('F5');
  await sleep(500);
  const typedF5 = await screen();
  await page.keyboard.press('Control+U');   // (the shell's own "erase the line": what F5 typed into it goes)
  check('...the key went to the program instead (the shell shows the F5 it received)', /\[15~/.test(typedF5), typedF5.split('\n').pop());
  check('a shortcut of the app that is not for terminals does nothing while the terminal has the focus', (await page.evaluate(async () => (await window.electronAPI.run.runs()).runs.length)) === runsBefore && (await tid('run-panel').getAttribute('data-run-tab')) === 'terminal');
  await page.keyboard.press('Control+Backquote');
  await sleep(400);
  check('...but the panel\'s own toggle works from inside the terminal', (await tid('run-panel').count()) === 0);
  await page.keyboard.press('Control+Backquote');
  await tid('terminal-view').waitFor({ timeout: 5000 });
  await sleep(500);
  check('reopened, the terminal is as it was, and has the focus again', (await activeTerminal()).id === first.id && alive(pid1) && (await page.evaluate(() => !!document.activeElement?.closest('[data-testid="terminal-view"]'))) === true);
  const still = await answerOf('echo "still=$((5*5))"', 'still');
  check('...and still answers', still === '25', await screen());

  // --- Run in: Terminal ----------------------------------------------------------------------------------------------------------
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('openAppSettings', { detail: { tab: 'interpreters' } })));
  await tid('interpreters-settings').waitFor({ timeout: 8000 });
  await tid('run-in').locator('button', { hasText: 'Terminal' }).click();
  await waitFor(async () => (await tid('run-in').locator('button[aria-pressed="true"]').textContent()) === 'Terminal');
  await page.keyboard.press('Escape');
  await waitFor(async () => (await tid('settings-modal').count()) === 0);
  await waitFor(() => page.evaluate(async () => (await window.electronAPI.run.status()).state.runnable.includes('.py')));
  // a .sh file from the code toolbar: the script on a terminal of its own, its input typed there, Stop in the toolbar
  await fileRow('job.sh').click();
  await tid('tb-run').waitFor({ timeout: 8000 });
  check('a shell file is a code file with Run in its toolbar and its shell in the status bar', /^Bash 5\.2/.test(await tid('status-bar-interpreter').textContent()), await tid('status-bar-interpreter').textContent());
  await tid('tb-run').click();
  await waitFor(async () => (await activeTerminal())?.kind === 'run' && (await screen()).includes('word?'), 10000);
  const jobTerm = await activeTerminal();
  check('with "Run in: Terminal" the toolbar\'s Run starts the .sh file on a terminal of its own (a real tty)', jobTerm.kind === 'run' && jobTerm.id !== first.id && /sh on \/dev\/(ttys|pts\/)\d+/.test(await screen()) && (await tid('run-panel').getAttribute('data-run-tab')) === 'terminal', await screen());
  await type('green\n');
  await waitFor(async () => /jobpid=\d+/.test(await screen()), 8000);
  const jobPid = Number(/jobpid=(\d+)/.exec(await screen())[1]);
  pids.push(jobPid);
  check('what is typed in the terminal is the script\'s stdin', (await screen()).includes('sh got green') && alive(jobPid), await screen());
  check('while it runs the toolbar\'s button is Stop, and the status bar counts it', (await tid('tb-stop').count()) === 1 && /1 running/.test(await tid('status-bar-run-panel').textContent()));
  await tid('tb-stop').click();
  await waitFor(() => !alive(jobPid), 6000);
  check('the toolbar\'s Stop ends the script (its pid is gone) and only it: the shell terminal and this test\'s own process live', !alive(jobPid) && alive(pid1) && alive(bystander.pid) && (await waitFor(async () => (await tid('tb-run').count()) === 1)) === true);

  await fileRow('hello.py').click({ button: 'right' });
  await tid('menu-run-file').click();
  await waitFor(async () => (await activeTerminal())?.kind === 'run', 8000);
  const runTerm = await activeTerminal();
  await waitFor(async () => (await screen()).includes('name?'));
  check('with "Run in: Terminal", Run opens the Terminal tab on a terminal of the run\'s own', runTerm.kind === 'run' && runTerm.id !== first.id && (await tid('run-panel').getAttribute('data-run-tab')) === 'terminal' && /hello\.py/.test(await tid('terminal-select').textContent()));
  check('the program runs ON the terminal (its output is a tty, not a pipe) and waits for input there', (await screen()).includes('stdout is a terminal') && (await screen()).includes('name?'), await screen());
  await type('Ada\n');
  await waitFor(async () => (await activeTerminal())?.state === 'ended' && /\[Exited with code 3\]/.test(await screen()), 8000);
  check('it reads what is typed; the terminal says how it ended and stays', (await screen()).includes('hello Ada') && /\[Exited with code 3\]/.test(await screen()), await screen());
  await fileRow(ODD).click({ button: 'right' });
  await tid('menu-run-file').click();
  await waitFor(async () => (await screen()).includes('odd ran in a terminal'), 8000);
  await waitFor(async () => (await activeTerminal())?.state === 'ended', 8000);
  check('a file whose name has spaces, ; and $(...) runs in a terminal too, and nothing in its name is executed', (await screen()).includes('odd ran in a terminal') && !fs.existsSync(path.join(ROOT, 'INJECTED')) && !fs.existsSync(path.join(ROOT, 'INJECTED2')), await screen());
  check('no shell prompt is in a run\'s terminal: the program was started directly', !/^\$ /m.test(await screen()), await screen());
  await tid('terminal-close').click();
  await sleep(400);
  await page.evaluate(async () => { await window.electronAPI.run.saveSettings({ runIn: 'output' }); });

  // --- a reload keeps the terminals ---------------------------------------------------------------------------------------------
  await tid('terminal-select').selectOption(first.id).catch(() => {});
  await waitFor(async () => (await activeTerminal())?.id === first.id);
  await type('echo "before-reload-$((3*3))"\n');
  await waitFor(async () => (await screen()).includes('before-reload-9'));
  await page.reload();
  await page.waitForLoadState('domcontentloaded');
  await tid('terminal-view').waitFor({ timeout: 25000 });
  check('after a reload of the window the terminal is there with what it showed', (await waitFor(async () => (await screen()).includes('before-reload-9'), 15000)) === true && alive(pid1), await screen());
  const after = await answerOf('echo "after=$((6*7))"', 'after');
  check('...and it is the same shell, still answering', after === '42' && Number(await answerOf('echo "pid=$$"', 'pid')) === pid1);
  const asked = await app.evaluate(() => ({ messages: global.__termTest.messages.length, sync: global.__termTest.sync.length }));
  check('the folder was asked about once (the run and the later terminals did not ask again)', asked.messages === 2 && asked.sync === 0, JSON.stringify(asked));
} catch (error) {
  check('the test ran to its end', false, error && (error.stack || error.message));
} finally {
  try { bystander.kill(); } catch { /* gone */ }   // (this test's own child, by its handle)
  await close();
  const gone = await waitFor(() => pids.every((pid) => !alive(pid)), 6000);
  check('when the app closes, its terminals\' shells are ended', gone === true, pids.filter(alive).join(','));
  await cleanup();
}
console.log(failed ? `\n${failed} check(s) FAILED` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
