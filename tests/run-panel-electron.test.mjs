#!/usr/bin/env node
/**
 * The Run panel in the real desktop app, over a temp Files folder with synthetic scripts and FAKE interpreters
 * on a temp PATH (a "python3" that prints a version and otherwise runs the file as a shell script, so no real
 * Python is needed):
 *
 *   - Run from a file's menu: the first run asks natively (a stand-in answers), the panel opens under the
 *     editor with the Output tab, the command as a header line, stdout and stderr live (stderr in the error
 *     colour, terminal colours as theme classes), the exit code and the duration;
 *   - layout: the panel spans the CONTENT COLUMN only - it starts right of the sidebar, ends with the content,
 *     and the status bar is the row under it, as wide as it; resizing with the divider and closing persist
 *     (this device), also across a reload; the status bar button and the shortcut toggle it; zen keeps it;
 *   - Stop ends the program and what it started and nothing else (its pids are gone, a process this test
 *     started beside it lives on); the input line reaches stdin; "End input" ends a program reading to the end;
 *   - the output ring holds its cap in the window too (a flood leaves at most the cap in the view, says so);
 *   - a file outside the folder is refused; a file name with `;`, spaces and `$(...)` runs and executes nothing;
 *   - Settings > Interpreters: the fake python3 and the folder's .venv are listed with versions, Rescan works,
 *     an interpreter of one's own is added through the (stand-in) file picker with arguments, an environment
 *     variable and extensions, and the env note says values are stored as plain text;
 *   - CODE FILES (a .py, a .sh, a .lua of one's own interpreter): Run is the first button of the code toolbar,
 *     the toolbar's shared button, and turns into Stop while the file runs; the status bar shows the file's
 *     interpreter right after its language, looking like it; a tab's and a FILES row's menu have "Run file";
 *   - Run saves first: with Auto save Off (the tab's "M" goes), the unsaved buffer of a tab that is not shown,
 *     and a large file whose size tier would save it later (and whose completion is off);
 *   - a viewer (an image) and a Markdown file have no Run and no interpreter;
 *   - the picker remembers an interpreter per file and per folder (the folder's choice applies to the files
 *     inside), and the settings file has them;
 *   - light and dark: the output's colours come from the theme (they change with it, stderr stays distinct).
 *
 * SAFETY: only temp directories; the app runs on a throwaway profile with the mock keychain (launchElectronApp),
 * a temp HOME and PATH, and JACARIUM_LOGIN_ENV=off so the real login shell and its profile are never run. The
 * native dialogs are stand-ins. The only processes ended are the app's own runs (by the app, through Stop) and
 * this test's own child (by its handle); pids are only ASKED about (signal 0). Every script ends by itself
 * within seconds, whatever happens to the test.
 *
 * Run: node tests/run-panel-electron.test.mjs
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { launchElectronApp, sleep } from './helpers/electron-app.mjs';
import { reapOnExit } from './helpers/reap.mjs';

let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail ? ' | ' + String(detail).slice(0, 700) : ''}`); if (!ok) failed++; };
if (process.platform === 'win32') { console.log('SKIP: the synthetic scripts are POSIX shell scripts'); process.exit(0); }

const WORK = await fsp.realpath(await fsp.mkdtemp(path.join(os.tmpdir(), 'jacarium-run-panel-')));
const HOME = path.join(WORK, 'home');
const BIN = path.join(WORK, 'bin');
const ROOT = path.join(HOME, 'Run library');
const SHOTS = process.env.RUN_PANEL_SHOTS || '';
const write = async (file, body, mode = 0o644) => { await fsp.mkdir(path.dirname(file), { recursive: true }); await fsp.writeFile(file, body, { mode }); return file; };
const fakePython = (version) => `#!/bin/sh\nif [ "$1" = "--version" ]; then echo "Python ${version}"; exit 0; fi\nexec /bin/sh "$@"\n`;
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (error) { return error.code === 'EPERM'; } };   // (signal 0 asks; it signals nothing)
const ODD = 'tools/odd name; touch INJECTED $(touch INJECTED2).py';
const LIMIT = 60000;

await write(path.join(BIN, 'python3'), fakePython('3.12.7'), 0o755);
await write(path.join(ROOT, '.venv', 'bin', 'python'), fakePython('3.11.0'), 0o755);
await write(path.join(ROOT, '.venv', 'pyvenv.cfg'), 'home = /usr/bin\nversion = 3.11.0\n');
await write(path.join(ROOT, 'hello.py'), 'echo "hello from stdout"\necho "hello from stderr" >&2\nprintf "\\033[32mgreen text\\033[0m and \\033[1;31mbold red\\033[0m\\n"\necho "cwd=$(pwd)"\nexit 3\n');
await write(path.join(ROOT, 'tools', 'sleeper.py'), '/bin/sleep 25 &\necho "pids $$ $!"\necho "ready"\nwait\n');
await write(path.join(ROOT, 'tools', 'echo.py'), 'echo "ready"\nread line\necho "got: $line"\n/bin/cat\necho "input ended"\n');
await write(path.join(ROOT, 'tools', 'flood.py'), 'i=0\nwhile [ $i -lt 30 ]; do /usr/bin/head -c 20000 /dev/zero | /usr/bin/tr "\\0" "x"; echo " line $i"; i=$((i+1)); done\necho "flood end"\n');
await write(path.join(ROOT, ODD), 'echo "odd ran"\n');
await write(path.join(ROOT, 'notes.md'), 'first note\n');
await write(path.join(ROOT, 'tools', 'app.py'), 'echo "app says: one"\n');
await write(path.join(ROOT, 'docs', 'guide.py'), 'echo "guide"\n');
await write(path.join(ROOT, 'docs', 'other.py'), 'echo "other"\n');
await write(path.join(ROOT, 'elsewhere', 'far.py'), 'echo "far"\n');
await write(path.join(ROOT, 'run.sh'), 'echo "shell ran"\nread line\necho "sh got: $line"\n/bin/sleep 20\n');
await write(path.join(ROOT, 'game.lua'), 'echo "lua body"\n');
await write(path.join(ROOT, 'big.py'), `${'# a line of a large file\n'.repeat(20500)}echo "big ran"\n`);
// (a 1 x 1 PNG)
await write(path.join(ROOT, 'pic.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'));
// a "bash" for the temp PATH: it answers --version and otherwise runs the file with /bin/sh
await write(path.join(BIN, 'bash'), '#!/bin/sh\nif [ "$1" = "--version" ]; then echo "GNU bash, version 5.2.0(1)-release"; exit 0; fi\nexec /bin/sh "$@"\n', 0o755);
await write(path.join(WORK, 'outside', 'evil.py'), 'echo ran > "$(/usr/bin/dirname "$0")/RAN"\n');
const RUNNER_A = await write(path.join(WORK, 'runners', 'runner-a'), '#!/bin/sh\necho "A runs $RUNNER_MODE $1"\nexec /bin/sh "$2"\n', 0o755);
const cleanup = () => fsp.rm(WORK, { recursive: true, force: true });   // this test's own temp directory

const launched = await launchElectronApp({
  profilePrefix: 'electron-run-panel-',
  ownPort: 5460,   // (a dev server of this test's own: never another checkout's on :5173)
  // (the PATH is the temp one alone, and the version managers' variables point nowhere: none of this machine's
  // interpreters is found, asked for its version or run)
  env: { HOME, PATH: BIN, SHELL: '/bin/sh', NVM_DIR: path.join(WORK, 'none'), PYENV_ROOT: path.join(WORK, 'none'), RBENV_ROOT: path.join(WORK, 'none'), CONDA_EXE: '', JACARIUM_LOGIN_ENV: 'off', JACARIUM_RUN_SCAN: 'on', JACARIUM_RUN_PATH_ONLY: '1', JACARIUM_RUN_OUTPUT_LIMIT: String(LIMIT) },
});
if (launched.skip) { console.log(`SKIP: ${launched.skip}`); await cleanup(); process.exit(0); }
const { app, page, close, userDataDir } = launched;
// an unrelated process of this test (its own child; ended by its handle at the end)
const bystander = reapOnExit(spawn('/bin/sleep', ['60'], { stdio: 'ignore' }));

const tid = (id) => page.locator(`[data-testid="${id}"]`);
const waitFor = async (fn, ms = 10000, step = 120) => { const end = Date.now() + ms; let last; while (Date.now() < end) { last = await fn(); if (last) return last; await sleep(step); } return last; };
const fileRow = (rel) => page.locator(`[data-testid="files-section"] .sc-row:has([data-file-path="${rel.replace(/"/g, '\\"')}"])`).first();
const folder = (name) => page.locator('[data-testid="files-folder"]').filter({ hasText: new RegExp(`^${name}$`) }).first();
const outputText = async () => ((await tid('run-output').count()) ? tid('run-output').innerText() : '');
const shownRun = () => page.evaluate(() => { const v = document.querySelector('[data-testid="run-output-view"]'); return v ? { key: v.dataset.runKey, id: v.dataset.runId, state: v.dataset.runState, end: !!v.querySelector('[data-testid="run-end"]') } : null; });
const seenRuns = new Set();
/** The Output shows a run of `key` that this test has not seen end yet, and it is over. */
const ended = (key, ms = 12000) => waitFor(async () => { const r = await shownRun(); if (!r || r.key !== key || r.state !== 'ended' || !r.end || seenRuns.has(r.id)) return false; seenRuns.add(r.id); return true; }, ms);
const running = (key, ms = 8000) => waitFor(async () => { const r = await shownRun(); return !!r && r.key === key && r.state === 'running'; }, ms);
const runFromTree = async (rel) => { await fileRow(rel).click({ button: 'right' }); await tid('menu-run-file').click(); };
const rect = (selector) => page.evaluate((s) => { const el = document.querySelector(s); if (!el) return null; const r = el.getBoundingClientRect(); return { left: Math.round(r.left), right: Math.round(r.right), top: Math.round(r.top), bottom: Math.round(r.bottom), width: Math.round(r.width), height: Math.round(r.height) }; }, selector);
const settingsFile = () => { try { return JSON.parse(fs.readFileSync(path.join(userDataDir, 'ui-settings.json'), 'utf8')); } catch { return {}; } };
const shot = async (name) => { if (SHOTS) { await fsp.mkdir(SHOTS, { recursive: true }); await page.screenshot({ path: path.join(SHOTS, `${name}.png`) }); } };
const editorValue = () => page.evaluate(() => { const el = document.querySelector('[data-testid="documents-pane-left"] .sc-editor-cm'); return el && el.editorSurface ? el.editorSurface.value : null; });

try {
  const stubbed = await app.evaluate(({ dialog, shell }, { root }) => {
    global.__runTest = { picks: [root], messages: [], sync: [], answer: 0 };
    dialog.showOpenDialog = async () => { const pick = global.__runTest.picks.shift(); return pick ? { canceled: false, filePaths: [pick] } : { canceled: true, filePaths: [] }; };
    dialog.showMessageBox = async (...args) => { global.__runTest.messages.push(args[args.length - 1]); return { response: global.__runTest.answer }; };
    dialog.showMessageBoxSync = (...args) => { global.__runTest.sync.push(args[args.length - 1]); return 0; };
    shell.trashItem = async () => {};
    shell.openPath = async () => '';
    shell.showItemInFolder = () => {};
    return dialog.showMessageBox.toString().includes('__runTest') && dialog.showOpenDialog.toString().includes('__runTest');
  }, { root: ROOT });
  check('the native dialogs are stand-ins for this run', stubbed === true);
  if (!stubbed) throw new Error('the dialogs could not be replaced: stopping');

  // --- show Files over the temp folder -------------------------------------------------------------------------
  await page.locator('[data-testid="documents-header"] button[aria-label="Menu"]').click();
  await tid('view-menu').hover();
  await tid('view-menu-files').click();
  await tid('storage-folder-choose').click();
  await tid('storage-folder-preview').waitFor({ timeout: 5000 });
  await tid('storage-folder-open').click();
  await tid('files-section').waitFor({ timeout: 8000 });
  await waitFor(async () => (await page.locator('[data-testid="files-file"]').count()) >= 2);

  // --- the panel starts closed; the status bar has its toggle ----------------------------------------------------
  await tid('status-bar-run-panel').waitFor({ timeout: 8000 });
  check('the panel is closed at first; the status bar has its toggle (not pressed)', (await tid('run-panel').count()) === 0 && (await tid('status-bar-run-panel').getAttribute('aria-pressed')) === 'false');

  // --- Run from a file's menu ----------------------------------------------------------------------------------
  await waitFor(() => page.evaluate(async () => (await window.electronAPI.run.status()).state.runnable.includes('.py')));
  await fileRow('hello.py').click({ button: 'right' });
  check('a code file\'s menu has "Run file"', (await tid('menu-run-file').count()) === 1 && /Run file/.test(await tid('menu-run-file').textContent()));
  await page.keyboard.press('Escape');
  await fileRow('notes.md').click({ button: 'right' });
  check('a file no interpreter runs has no "Run file"', (await tid('menu-run-file').count()) === 0);
  await page.keyboard.press('Escape');

  await app.evaluate(() => { global.__runTest.answer = 1; });
  await runFromTree('hello.py');
  await sleep(600);
  let messages = await app.evaluate(() => global.__runTest.messages);
  check('the first run asks with a native dialog that names the folder; Cancel runs nothing', messages.length === 1 && /Run code from this folder/.test(messages[0].message) && messages[0].detail.includes('Run library') && (await tid('run-output-view').count()) === 0, JSON.stringify(messages));
  check('...but the panel is open (empty), as the user asked to run', (await tid('run-panel').count()) === 1 && (await tid('run-empty').count()) === 1);
  await app.evaluate(() => { global.__runTest.answer = 0; });
  await runFromTree('hello.py');
  await ended('hello.py');
  let text = await outputText();
  check('Run: the panel shows the Output tab with the command as a header line', (await tid('run-tab-output').getAttribute('aria-selected')) === 'true' && /\$ .*\.venv\/bin\/python.* hello\.py/.test(await tid('run-command').innerText()), await tid('run-command').innerText());
  check('stdout and stderr are in the output', text.includes('hello from stdout') && text.includes('hello from stderr') && text.includes(`cwd=${ROOT}`), text);
  check('the exit code and the duration are shown', /\[Exited with code 3 in [\d.]+ m?s\]/.test(await tid('run-end').innerText()) && (await tid('run-end').getAttribute('data-exit-code')) === '3', await tid('run-end').innerText());
  const styles = await page.evaluate(() => {
    const out = document.querySelector('[data-testid="run-output"]');
    const span = (needle) => Array.from(out.querySelectorAll('span')).find((s) => s.textContent.includes(needle));
    const colour = (el) => (el ? getComputedStyle(el).color : null);
    return { err: colour(span('hello from stderr')), errClass: span('hello from stderr')?.className, green: colour(span('green text')), greenClass: span('green text')?.className, red: span('bold red')?.className, redWeight: span('bold red') ? getComputedStyle(span('bold red')).fontWeight : null, plain: getComputedStyle(out).color, raw: out.textContent.includes('\u001b') || out.textContent.includes('[32m'), bg: getComputedStyle(out).backgroundColor };
  });
  check('stderr is styled distinctly (the error colour), not like stdout', styles.errClass === 'run-stream-err' && styles.err !== styles.plain, JSON.stringify(styles));
  check('terminal colours are rendered as theme classes (no escape codes in the text)', styles.greenClass === 'run-ansi-fg-green' && styles.green !== styles.plain && /run-ansi-fg-red/.test(styles.red) && /run-ansi-bold/.test(styles.red) && Number(styles.redWeight) >= 700 && styles.raw === false, JSON.stringify(styles));
  check('the run\'s start and end are announced politely; the output itself is a log that is not announced', (await tid('run-announcement').getAttribute('aria-live')) === 'polite' && /hello\.py: Exited with code 3/.test(await tid('run-announcement').textContent()) && (await tid('run-output').getAttribute('role')) === 'log' && (await tid('run-output').getAttribute('aria-live')) === 'off' && (await tid('run-panel').getAttribute('role')) === 'region' && !!(await tid('run-panel').getAttribute('aria-label')));
  messages = await app.evaluate(() => global.__runTest.messages);
  check('the folder is asked about once', messages.length === 2);
  await shot('01-output-light');

  // --- layout: the content column only ---------------------------------------------------------------------------
  const layout = async () => ({ panel: await rect('[data-testid="run-panel"]'), sidebar: await rect('[data-testid="document-sidebar"]'), shell: await rect('.sc-content-shell'), bar: await rect('[data-testid="app-status-bar"]'), editor: await rect('#editor-container, .sc-content-shell .sc-empty'), win: await page.evaluate(() => ({ w: window.innerWidth, h: window.innerHeight })) });
  let l = await layout();
  check('the panel starts where the content starts: right of the sidebar, never under it', !!l.panel && !!l.sidebar && l.panel.left >= l.sidebar.right - 1 && l.panel.left === l.shell.left, JSON.stringify(l));
  check('...and is as wide as the content column', l.panel.width === l.shell.width && l.panel.right === l.shell.right);
  check('the status bar is the row under the panel, as wide as it; the content is above it', l.bar.top >= l.panel.bottom - 1 && l.bar.left === l.panel.left && l.bar.width === l.panel.width && l.bar.bottom <= l.win.h + 1 && l.panel.top > l.shell.top + 40, JSON.stringify(l));
  const before = l.panel.left;
  // resize with the shared divider
  const startY = l.panel.top - 2;   // (the divider's strip lies over the boundary)
  const midX = Math.round((l.panel.left + l.panel.right) / 2);
  await page.mouse.move(midX, startY);
  await page.mouse.down();
  await page.mouse.move(midX, startY - 120, { steps: 6 });
  await page.mouse.up();
  await sleep(500);
  const resized = await rect('[data-testid="run-panel"]');
  const storedHeight = await page.evaluate(() => localStorage.getItem('run-panel-height'));
  check('dragging the divider resizes the panel', resized.height >= l.panel.height + 90 && resized.left === before, `${l.panel.height} -> ${resized.height}`);
  check('...and the split is kept on this device', storedHeight !== null && Number(storedHeight) > 0 && Number(storedHeight) < 68, String(storedHeight));

  // --- toggles ----------------------------------------------------------------------------------------------------
  await tid('status-bar-run-panel').click();
  await sleep(400);
  check('the status bar button closes the panel (and says so)', (await tid('run-panel').count()) === 0 && (await tid('status-bar-run-panel').getAttribute('aria-pressed')) === 'false' && (await page.evaluate(() => localStorage.getItem('run-panel-open'))) === 'false');
  const shellFull = await rect('[data-testid="run-panel-layout"]');
  check('closed, the content has the whole column again', shellFull.bottom >= (await rect('[data-testid="app-status-bar"]')).top - 2, JSON.stringify(shellFull));
  await page.keyboard.press('Control+Backquote');
  await sleep(400);
  check('the shortcut (Control+`) opens it, with the output still there, and moves the focus into it', (await tid('run-panel').count()) === 1 && (await outputText()).includes('hello from stdout') && (await page.evaluate(() => document.activeElement === document.querySelector('[data-testid="run-panel"]'))) === true);
  await page.keyboard.press('Control+Backquote');
  await sleep(300);
  check('...and closes it again', (await tid('run-panel').count()) === 0);
  await page.keyboard.press('Control+Backquote');
  await sleep(300);
  await tid('run-panel-close').click();
  await sleep(300);
  check('the panel\'s own Close button closes it', (await tid('run-panel').count()) === 0);
  await tid('status-bar-run-panel').click();
  await sleep(400);
  check('reopened, it has the height it was resized to', Math.abs((await rect('[data-testid="run-panel"]')).height - resized.height) <= 3, `${(await rect('[data-testid="run-panel"]')).height} vs ${resized.height}`);

  // --- Stop: that run's processes, and only them -------------------------------------------------------------------
  await folder('tools').click();
  await waitFor(async () => (await fileRow('tools/sleeper.py').count()) > 0);
  await runFromTree('tools/sleeper.py');
  await running('tools/sleeper.py');
  await waitFor(async () => /ready/.test(await outputText()));
  const pids = /pids (\d+) (\d+)/.exec(await outputText()).slice(1).map(Number);
  check('a running program: its process and the one it started are alive; the toggle counts it', alive(pids[0]) && alive(pids[1]) && /1 running/.test(await tid('status-bar-run-panel').textContent()) && (await tid('run-stop').isEnabled()) && (await tid('run-clear').isDisabled()), pids.join(' '));
  check('the run selector lists both runs (one per file)', (await tid('run-select').locator('option').count()) === 2 && /sleeper\.py \(running\)/.test(await tid('run-select').textContent()));
  await tid('run-stop').click();
  await ended('tools/sleeper.py');
  await waitFor(() => !alive(pids[0]) && !alive(pids[1]), 5000);
  check('Stop ends the program and what it started: both pids are gone', !alive(pids[0]) && !alive(pids[1]), pids.join(' '));
  check('...and nothing else: the process this test started beside it is alive', alive(bystander.pid) && bystander.exitCode === null);
  check('the output says it was stopped', /\[Stopped after/.test(await tid('run-end').innerText()), await tid('run-end').innerText());

  // --- input ------------------------------------------------------------------------------------------------------
  await runFromTree('tools/echo.py');
  await running('tools/echo.py');
  await waitFor(async () => /ready/.test(await outputText()));
  await tid('run-input').fill('typed into stdin');
  await tid('run-input').press('Enter');
  check('the input line reaches the program\'s stdin', (await waitFor(async () => /got: typed into stdin/.test(await outputText()))) === true, await outputText());
  await tid('run-input').fill('more');
  await tid('run-input-send').click();
  await waitFor(async () => /more\nmore/.test(await outputText()));
  await tid('run-input-end').click();
  await ended('tools/echo.py');
  check('"End input" ends a program that reads to the end', /input ended/.test(await outputText()) && (await tid('run-input').count()) === 0, await outputText());

  // --- the ring buffer in the window --------------------------------------------------------------------------------
  await runFromTree('tools/flood.py');
  await ended('tools/flood.py', 20000);
  // (the run's end and its last output reach the window separately: "ended" can be shown a moment before the
  // final chunk is drawn, so wait for the program's last line in the view - up to 10 s; when it never comes,
  // the check below fails on `end`, which is then a real loss and not a race)
  await waitFor(() => page.evaluate(() => (document.querySelector('[data-testid="run-output"]')?.textContent || '').includes('flood end')), 10000);
  const flood = await page.evaluate(() => { const out = document.querySelector('[data-testid="run-output"]'); return { length: out.textContent.length, dropped: document.querySelector('[data-testid="run-dropped"]')?.textContent || '', end: out.textContent.includes('flood end') }; });
  check('a program that prints 600,000 characters leaves at most the cap in the view, the newest kept', flood.length <= LIMIT + 400 && flood.end === true, JSON.stringify(flood));
  check('...and the view says the start was not kept', /characters of the output are not kept/.test(flood.dropped), flood.dropped);

  // --- confinement, no shell ------------------------------------------------------------------------------------------
  const refusals = await page.evaluate(async (outside) => {
    const out = {};
    for (const rel of ['../outside/evil.py', outside, 'tools/../../outside/evil.py', '', 'tools']) out[rel] = await window.electronAPI.run.start(rel);
    return out;
  }, path.join(WORK, 'outside', 'evil.py'));
  check('a file outside the Files folder is refused by the main process', Object.values(refusals).every((a) => a.ok === false) && !fs.existsSync(path.join(WORK, 'outside', 'RAN')), JSON.stringify(Object.fromEntries(Object.entries(refusals).map(([k, v]) => [k, v.code]))));
  await runFromTree(ODD);
  await ended(ODD);
  check('a file whose name has spaces, ; and $(...) runs', /odd ran/.test(await outputText()) && /\[Exited with code 0/.test(await tid('run-end').innerText()), await outputText());
  check('...and nothing in its name was executed', !fs.existsSync(path.join(ROOT, 'tools', 'INJECTED')) && !fs.existsSync(path.join(ROOT, 'tools', 'INJECTED2')) && !fs.existsSync(path.join(ROOT, 'INJECTED')));
  await tid('run-rerun').click();
  await ended(ODD);
  check('Run again runs it again', /odd ran/.test(await outputText()));
  await tid('run-clear').click();
  await sleep(300);
  check('Clear forgets a finished run (another run shows)', !(await tid('run-select').textContent()).includes('odd name') && (await tid('run-select').locator('option').count()) === 4);

  // --- Settings > Interpreters ---------------------------------------------------------------------------------------
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('openAppSettings', { detail: { tab: 'interpreters' } })));
  await tid('interpreters-settings').waitFor({ timeout: 8000 });
  const detected = await page.evaluate(() => Array.from(document.querySelectorAll('[data-testid="interpreter-detected"]')).map((row) => ({ name: row.querySelector('[data-testid="interpreter-name"]').textContent, path: row.querySelector('[data-testid="interpreter-path"]').textContent, text: row.textContent })));
  check('the fake python3 on the temp PATH is listed with its version', detected.some((d) => d.name === 'Python 3.12.7' && d.path.endsWith('/bin/python3') && /On the PATH/.test(d.text)), JSON.stringify(detected));
  check('the folder\'s .venv is listed as a virtual environment', detected.some((d) => d.name === 'Python 3.11.0' && d.path === '~/Run library/.venv/bin/python' && /Virtual environment/.test(d.text)), JSON.stringify(detected));
  check('only the temp PATH was searched (none of this machine\'s interpreters)', detected.length === 3 && detected.every((d) => d.path.startsWith('~/Run library/') || d.path.includes(`${path.basename(WORK)}/bin/`)), JSON.stringify(detected.map((d) => d.path)));
  check('the trust model is stated, and the folder shows as allowed to run code', /with your rights/.test(await tid('interpreters-trust-note').textContent()) && /Allowed to run code/.test(await tid('run-trust').textContent()));
  await write(path.join(BIN, 'ruby'), '#!/bin/sh\necho "ruby 3.3.5"\n', 0o755);
  await tid('interpreters-rescan').click();
  check('Rescan finds an interpreter that was added, without blocking the dialog', (await waitFor(async () => (await tid('interpreters-detected-list').textContent()).includes('Ruby 3.3.5'))) === true, await tid('interpreters-detected-list').textContent());
  check('a default interpreter per language can be chosen', (await tid('run-default-python').locator('option').count()) === 3 && (await tid('run-default-python').inputValue()) === '');
  await shot('02-settings-interpreters');

  // an interpreter of one's own, for a language nothing here detects (.lua)
  const addRunner = async (name, binary, { args = '', env = null, extensions = 'lua' } = {}) => {
    await tid('interpreter-add').click();
    await app.evaluate((_e, pick) => { global.__runTest.picks.push(pick); }, binary);
    await tid('interpreter-form-choose').click();
    await waitFor(async () => (await tid('interpreter-form-binary').textContent()).includes(path.basename(binary)));
    await tid('interpreter-form-name').fill(name);
    if (args) await tid('interpreter-form-args').fill(args);
    await tid('interpreter-form-extensions').fill(extensions);
    if (env) { await tid('interpreter-form-env-add').click(); await tid('interpreter-form-env-key').fill(env[0]); await tid('interpreter-form-env-value').fill(env[1]); }
    await tid('interpreter-form-save').click();
    await waitFor(async () => (await tid('interpreter-form').count()) === 0);
  };
  await tid('interpreter-add').click();
  check('the form says environment values are stored as plain text on this device', /plain text/.test(await tid('interpreter-env-note').textContent()) && (await tid('interpreter-form-save').isDisabled()));
  await tid('interpreter-form-cancel').click();
  await addRunner('Lua runner', RUNNER_A, { args: '--flag', env: ['RUNNER_MODE', 'strict'] });
  const users = await page.evaluate(() => Array.from(document.querySelectorAll('[data-testid="interpreter-user"]')).map((row) => row.textContent));
  check('an interpreter of one\'s own is added through the file picker, with arguments, a variable and extensions', users.length === 1 && /Lua runner.*\.lua.*runner-a --flag/.test(users[0]), JSON.stringify(users));
  const stored = settingsFile().runPanel;
  check('it is kept per device in the settings file (the binary is the picked one)', stored.user.length === 1 && stored.user[0].path === RUNNER_A && stored.user[0].env.RUNNER_MODE === 'strict' && JSON.stringify(stored.user[0].args) === '["--flag"]' && stored.trusted.includes(ROOT), JSON.stringify(stored.user));
  // Auto save Off for what follows: nothing is written unless Run (or Save) writes it
  await page.locator('[data-testid="settings-modal"] [role="tab"]', { hasText: /^Editor$/ }).click();
  await tid('files-autosave-mode').selectOption('off');
  await page.keyboard.press('Escape');
  await waitFor(async () => (await tid('settings-modal').count()) === 0);

  // --- a code file: the code toolbar's Run, the interpreter next to the language ----------------------------------------
  // Typed text goes where the BROWSER's caret is, and the editor's own selection is only where it will be once the
  // browser's has followed: a click outside the editor just before (the rail, a menu) leaves a selection change on
  // its way, and text inserted before that has settled lands where the browser put the caret on focus - the start
  // of the file. So the text is inserted only once the editor has the focus and both carets are at the end (asked
  // again until they are), and the helper returns when the text is the end of the file.
  const typeAtEnd = async (text) => {
    const atEnd = await waitFor(() => page.evaluate(() => {
      const s = document.querySelector('[data-testid="documents-pane-left"] .sc-editor-cm').editorSurface;
      const view = s.view, end = s.value.length, sel = document.getSelection();
      const settled = document.activeElement === view.contentDOM && s.selectionStart === end && s.selectionEnd === end
        && !!sel && sel.rangeCount === 1 && sel.isCollapsed && view.contentDOM.contains(sel.anchorNode) && view.posAtDOM(sel.anchorNode, sel.anchorOffset) === end;
      if (!settled) { s.focus(); s.setSelectionRange(end, end); }
      return settled;
    }), 10000, 50);
    if (!atEnd) throw new Error('the caret did not settle at the end of the file');
    await page.keyboard.insertText(text);
    if (!(await waitFor(async () => (await editorValue()).endsWith(text), 5000, 50))) throw new Error(`the typed text is not the end of the file: ${JSON.stringify(await editorValue())}`);
  };
  const openFile = async (rel, expected) => { await fileRow(rel).click(); await waitFor(async () => (await editorValue()) === expected); };
  const leftTab = (name) => page.locator('[data-testid="documents-pane-left"] [data-testid="document-tab"]').filter({ hasText: name }).first();
  const disk = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
  const interpreter = () => tid('status-bar-interpreter');
  await openFile('tools/app.py', 'echo "app says: one"\n');
  await tid('tb-run').waitFor({ timeout: 6000 });
  const toolbar = await page.evaluate(() => {
    const group = document.querySelector('[data-testid="documents-pane-left"] [data-testid="toolbar-group-code"]');
    const run = group && group.querySelector('[data-testid="tb-run"]');
    const find = group && group.querySelector('[data-testid="tb-find"]');
    return { inGroup: !!run, first: !!run && group.firstElementChild === run, sameClass: !!run && !!find && run.className === find.className, title: run && run.title, label: run && run.getAttribute('aria-label'), icon: !!run && !!run.querySelector('svg') };
  });
  check('a code file has Run in the code toolbar: the first button of its group, the toolbar\'s shared button', toolbar.inGroup && toolbar.first && toolbar.sameClass && toolbar.icon && /^Run file/.test(toolbar.title) && toolbar.label === toolbar.title, JSON.stringify(toolbar));
  await interpreter().waitFor({ timeout: 6000 });
  const bar = await page.evaluate(() => {
    const items = document.querySelector('[data-testid="status-bar-items"]');
    // (as they are SEEN, left to right)
    const order = Array.from(items.querySelectorAll('[data-testid]')).filter((el) => /^status-bar-(language|interpreter|encoding|caret|run-panel)$/.test(el.dataset.testid)).sort((x, y) => x.getBoundingClientRect().left - y.getBoundingClientRect().left).map((el) => el.dataset.testid);
    const it = items.querySelector('[data-testid="status-bar-interpreter"]');
    const lang = items.querySelector('[data-testid="status-bar-language"]');
    const cs = (el) => { const s = getComputedStyle(el); return `${s.color}|${s.fontSize}|${s.fontWeight}|${s.backgroundColor}|${s.paddingLeft}`; };
    const indicators = document.querySelector('[data-testid="status-bar-indicators"]');
    return { order, text: it.textContent, language: lang.textContent, same: cs(it) === cs(lang), left: it.getBoundingClientRect().right <= indicators.getBoundingClientRect().left };
  });
  check('the status bar shows the file\'s interpreter right after its language, at the left, looking like it', bar.text === 'Python 3.11.0 (.venv)' && bar.language === 'Python' && bar.order.indexOf('status-bar-interpreter') === bar.order.indexOf('status-bar-language') + 1 && bar.same && bar.left && bar.order[bar.order.length - 1] === 'status-bar-run-panel', JSON.stringify(bar));

  // --- Run saves first: Auto save Off, the "M" marker ---------------------------------------------------------------------
  await typeAtEnd('echo "typed just now"\n');
  await sleep(1500);
  check('with Auto save Off the edit is not on disk and the tab has its "M"', disk('tools/app.py') === 'echo "app says: one"\n' && (await leftTab('app.py').locator('[data-testid="tab-modified"]').count()) === 1);
  await tid('tb-run').click();
  await ended('tools/app.py');
  text = await outputText();
  check('Run saves the file first, Auto save Off or not: the program is what the editor shows', text.includes('app says: one') && text.includes('typed just now') && disk('tools/app.py') === 'echo "app says: one"\necho "typed just now"\n', text);
  check('...and the tab\'s "M" is gone (the file is saved)', (await waitFor(async () => (await leftTab('app.py').locator('[data-testid="tab-modified"]').count()) === 0)) === true);
  await typeAtEnd('echo "and F5"\n');
  await page.keyboard.press('F5');
  await ended('tools/app.py');
  check('the Run shortcut (F5) runs the active file, saved first', (await outputText()).includes('and F5') && disk('tools/app.py').endsWith('echo "and F5"\n'), await outputText());
  await leftTab('app.py').click({ button: 'right' });
  check('a code file\'s tab has "Run file" in its menu', (await tid('menu-run-file').count()) === 1);
  await page.keyboard.press('Escape');
  await page.mouse.click(5, 5);

  // a tab that is open but not shown keeps its unsaved text in its buffer: Run from the FILES row saves that buffer
  await typeAtEnd('echo "from the buffer"\n');
  await openFile('run.sh', 'echo "shell ran"\nread line\necho "sh got: $line"\n/bin/sleep 20\n');
  check('the code file\'s edit is still unsaved in its (hidden) tab', !disk('tools/app.py').includes('from the buffer') && (await leftTab('app.py').locator('[data-testid="tab-modified"]').count()) === 1);
  await runFromTree('tools/app.py');
  await ended('tools/app.py');
  check('Run on a file whose tab is not shown saves that tab\'s buffer first and runs it', (await outputText()).includes('from the buffer') && disk('tools/app.py').endsWith('echo "from the buffer"\n'), await outputText());
  check('...without changing which tab is shown, and its "M" is gone', (await editorValue()).startsWith('echo "shell ran"') && (await waitFor(async () => (await leftTab('app.py').locator('[data-testid="tab-modified"]').count()) === 0)) === true);

  // --- a shell file: Run, stdin, Stop from the toolbar ----------------------------------------------------------------------
  check('a .sh file gets a shell: Run in its toolbar, the shell in the status bar next to its language', (await tid('tb-run').count()) === 1 && /^Bash 5\.2/.test(await interpreter().textContent()) && /Shell/i.test(await tid('status-bar-language').textContent()), `${await interpreter().textContent()} / ${await tid('status-bar-language').textContent()}`);
  await tid('tb-run').click();
  await running('run.sh');
  await waitFor(async () => /shell ran/.test(await outputText()));
  check('while it runs the toolbar\'s button is Stop', (await tid('tb-stop').count()) === 1 && (await tid('tb-run').count()) === 0 && /^Stop run\.sh/.test(await tid('tb-stop').getAttribute('title')));
  await tid('run-input').fill('line for the shell script');
  await tid('run-input').press('Enter');
  check('the input line reaches a shell script\'s stdin', (await waitFor(async () => /sh got: line for the shell script/.test(await outputText()))) === true, await outputText());
  await tid('tb-stop').click();
  await ended('run.sh');
  check('the toolbar\'s Stop ends it; the button is Run again', /\[Stopped after/.test(await tid('run-end').innerText()) && (await waitFor(async () => (await tid('tb-run').count()) === 1)) === true && alive(bystander.pid));

  // --- a large file: its Auto save tier does not stand between Run and the editor's text -------------------------------------
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('openAppSettings', { detail: { tab: 'editor' } })));
  await tid('files-autosave-mode').waitFor({ timeout: 8000 });
  await tid('files-autosave-mode').selectOption('afterDelay');
  await page.keyboard.press('Escape');
  await waitFor(async () => (await tid('settings-modal').count()) === 0);
  await fileRow('big.py').click();
  await waitFor(async () => { const v = await editorValue(); return !!v && v.endsWith('echo "big ran"\n'); }, 15000);
  await typeAtEnd('echo "big typed"\n');
  await tid('tb-run').click();   // (at once: this file's tier saves after 3 s, and completion is off at its size)
  await ended('big.py', 20000);
  check('a file above the size tiers (20,500 lines: saved after 3 s, completion off) is saved and run at once all the same', /big ran/.test(await outputText()) && /big typed/.test(await outputText()) && disk('big.py').endsWith('echo "big typed"\n'), (await outputText()).slice(-200));

  // --- viewers and Markdown: no Run -------------------------------------------------------------------------------------------
  await fileRow('pic.png').click({ button: 'right' });
  check('an image has no "Run file"', (await tid('files-context-menu').count()) === 1 && (await tid('menu-run-file').count()) === 0);
  await page.keyboard.press('Escape');
  await fileRow('pic.png').click();
  await waitFor(async () => (await leftTab('pic.png').count()) === 1 && (await page.locator('[data-testid="documents-pane-left"] .sc-editor-cm:visible').count()) === 0, 8000);
  check('an image\'s viewer has no Run button and no interpreter in the status bar (the Run panel\'s toggle stays)', (await tid('tb-run').count()) === 0 && (await interpreter().count()) === 0 && (await tid('status-bar-run-panel').count()) === 1);
  await fileRow('notes.md').click();
  await waitFor(async () => (await editorValue()) === 'first note\n');
  check('a Markdown file has none either (nothing runs .md here)', (await tid('tb-run').count()) === 0 && (await interpreter().count()) === 0);

  // --- an interpreter of one's own runs its extension, with its arguments and environment ---------------------------------------
  await openFile('game.lua', 'echo "lua body"\n');
  await tid('tb-run').waitFor({ timeout: 6000 });
  check('a file of an extension only one\'s own interpreter handles is a code file with Run and that interpreter', (await interpreter().textContent()) === 'Lua runner');
  await tid('tb-run').click();
  await ended('game.lua');
  check('it runs with the interpreter\'s arguments and environment', (await outputText()).includes('A runs strict --flag') && (await outputText()).includes('lua body'), await outputText());

  // --- the picker: per file, per folder ---------------------------------------------------------------------------------
  const VENV_LABEL = 'Python 3.11.0 (.venv)';
  const PATH_LABEL = /^Python 3\.12\.7 \(/;
  await leftTab('app.py').click();
  await waitFor(async () => (await interpreter().count()) === 1 && (await interpreter().textContent()) === VENV_LABEL);
  await interpreter().click();
  await tid('interpreter-picker').waitFor({ timeout: 4000 });
  const options = await page.evaluate(() => Array.from(document.querySelectorAll('[data-testid="interpreter-option"]')).map((o) => ({ text: o.textContent, checked: o.getAttribute('aria-checked') })));
  check('the picker lists the file\'s interpreters (the .venv and the python3 on the PATH) with the current one checked, and Configure...', options.length === 2 && /Python 3\.11\.0 \(\.venv\)/.test(options[0].text) && options[0].checked === 'true' && /Python 3\.12\.7/.test(options[1].text) && options[1].checked === 'false' && (await tid('interpreter-configure').count()) === 1 && (await tid('interpreter-picker').getAttribute('role')) === 'menu', JSON.stringify(options));
  const pickerRect = await rect('[data-testid="interpreter-picker"]');
  check('the picker opens above the status bar, inside the window', pickerRect.bottom <= (await rect('[data-testid="app-status-bar"]')).top + 6 && pickerRect.top >= 0 && pickerRect.left >= 0, JSON.stringify(pickerRect));
  await shot('03-interpreter-picker');
  await page.locator('[data-testid="interpreter-option"]').nth(1).click();
  await waitFor(async () => PATH_LABEL.test(await interpreter().textContent()));
  check('choosing one makes it the file\'s interpreter', PATH_LABEL.test(await interpreter().textContent()) && (await interpreter().getAttribute('data-reason')) === 'file');
  await tid('tb-run').click();
  await ended('tools/app.py');
  check('...and it is the one that runs (the header names the python3 on the PATH, not the .venv)', /\/bin\/python3 app\.py/.test(await tid('run-command').innerText()) && !/\.venv/.test(await tid('run-command').innerText()), await tid('run-command').innerText());
  await folder('docs').click();
  await waitFor(async () => (await fileRow('docs/guide.py').count()) > 0);
  await openFile('docs/guide.py', 'echo "guide"\n');
  check('another file is not affected (the choice was for the one file)', (await waitFor(async () => (await interpreter().count()) === 1 && (await interpreter().textContent()) === VENV_LABEL)) === true);
  await interpreter().click();
  await page.locator('[data-testid="interpreter-option"]').nth(1).click();
  await waitFor(async () => PATH_LABEL.test(await interpreter().textContent()));
  await interpreter().click();
  check('the picker offers the folder: "Use for Python files in "docs""', /Use for Python files in "docs"/.test(await tid('interpreter-use-for-folder').textContent()), await tid('interpreter-use-for-folder').textContent());
  await tid('interpreter-use-for-folder').click();
  await waitFor(async () => (await interpreter().getAttribute('data-reason')) === 'folder');
  await openFile('docs/other.py', 'echo "other"\n');
  check('the folder\'s choice applies to the other files inside it', (await waitFor(async () => PATH_LABEL.test(await interpreter().textContent()) && (await interpreter().getAttribute('data-reason')) === 'folder')) === true, await interpreter().textContent());
  await folder('elsewhere').click();
  await waitFor(async () => (await fileRow('elsewhere/far.py').count()) > 0);
  await openFile('elsewhere/far.py', 'echo "far"\n');
  check('...and not to a file in another folder', (await waitFor(async () => (await interpreter().textContent()) === VENV_LABEL)) === true);
  const choices = settingsFile().runPanel.choices[ROOT];
  check('the choices are remembered per file and per folder in the settings file', !!choices && /bin\/python3$/.test(choices.files['tools/app.py']) && /bin\/python3$/.test(choices.folders.docs.python) && !('docs/guide.py' in choices.files), JSON.stringify(choices));
  await interpreter().click();
  await tid('interpreter-configure').click();
  check('"Configure..." opens Settings on Interpreters', (await waitFor(async () => (await tid('interpreters-settings').count()) === 1)) === true);
  await page.keyboard.press('Escape');
  await waitFor(async () => (await tid('settings-modal').count()) === 0);

  // --- dark theme, zen -----------------------------------------------------------------------------------------------------
  await fileRow('hello.py').click({ button: 'right' });
  await tid('menu-run-file').click();
  await ended('hello.py');
  const colours = () => page.evaluate(() => { const out = document.querySelector('[data-testid="run-output"]'); const err = Array.from(out.querySelectorAll('span')).find((s) => s.textContent.includes('hello from stderr')); return { bg: getComputedStyle(out).backgroundColor, text: getComputedStyle(out).color, err: getComputedStyle(err).color }; });
  const light = await colours();
  await page.evaluate(() => document.documentElement.classList.add('dark'));
  await sleep(300);
  const dark = await colours();
  await shot('04-output-dark');
  check('the output\'s colours come from the theme: they change with it, and stderr stays distinct in both', light.bg !== dark.bg && light.text !== dark.text && light.err !== dark.err && dark.err !== dark.text && light.err !== light.text, JSON.stringify({ light, dark }));
  await page.evaluate(() => document.documentElement.classList.remove('dark'));
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+Shift+E' : 'Control+Shift+E');
  await sleep(700);
  const zenOn = await page.evaluate(() => document.querySelector('[data-testid="app-status-bar"]')?.dataset.zen === 'true');
  check('zen mode keeps the panel, with its output, above the status bar', zenOn && (await tid('run-panel').count()) === 1 && (await outputText()).includes('hello from stdout') && (await rect('[data-testid="run-panel"]')).bottom <= (await rect('[data-testid="app-status-bar"]')).top + 1);
  check('...and the status bar keeps its Run panel toggle there (pressed)', (await tid('status-bar-run-panel').getAttribute('aria-pressed')) === 'true');
  await page.keyboard.press('Escape');
  await sleep(700);
  check('...and it is there, with its output, when zen ends', (await tid('run-panel').count()) === 1 && (await outputText()).includes('hello from stdout'));

  // --- a reload: the panel's state and the runs of this session ---------------------------------------------------------------
  const heightBefore = (await rect('[data-testid="run-panel"]')).height;
  await page.reload();
  await page.waitForLoadState('domcontentloaded');
  await tid('run-panel').waitFor({ timeout: 20000 });
  await waitFor(async () => (await tid('run-output').count()) > 0, 15000);
  check('after a reload the panel is open as it was, with the same height', Math.abs((await rect('[data-testid="run-panel"]')).height - heightBefore) <= 3, `${(await rect('[data-testid="run-panel"]')).height} vs ${heightBefore}`);
  check('...and the runs of this session are shown again (the main process kept their output)', (await tid('run-select').locator('option').count()) >= 4 && (await page.evaluate(() => document.querySelector('[data-testid="run-panel"]').textContent.length)) > 100);
  check('nothing is left running', (await page.evaluate(async () => (await window.electronAPI.run.runs()).runs.filter((r) => r.running).length)) === 0 && alive(bystander.pid));
  const asked = await app.evaluate(() => ({ messages: global.__runTest.messages.length, sync: global.__runTest.sync.length }));
  check('the folder was asked about exactly once more after the Cancel (never again), and quitting was never asked about', asked.messages === 2 && asked.sync === 0, JSON.stringify(asked));
} catch (error) {
  check('the test ran to its end', false, error && (error.stack || error.message));
} finally {
  try { bystander.kill(); } catch { /* gone */ }   // (this test's own child, by its handle)
  await close();
  await cleanup();
}
console.log(failed ? `\n${failed} check(s) FAILED` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
