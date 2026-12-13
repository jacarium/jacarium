#!/usr/bin/env node
/**
 * Running the fenced code blocks of Markdown documents in the real desktop app, over a temp Files folder,
 * synthetic Documents and FAKE interpreters on a temp PATH (a "bash" that runs the file with /bin/sh; a
 * "python3" that SHOWS what it was given - the argument count, the file's path, the folder, the file byte for
 * byte - and executes none of it):
 *
 *   - detection in the editor: bash / sh / python blocks have the Run button on their opening fence line;
 *     text, json, a fence without a language, an unknown language (rust) and a transcript (console) have none;
 *     the button shows on hover and while the caret is in the block, is the shared icon button with an
 *     accessible name ("Run bash block"), and takes no room;
 *   - a click asks first (the first run of a document): the interpreter, the folder, the block's first lines;
 *     Cancel runs nothing; "Run once" runs it - the Run panel opens with "Runbook > block 1 (bash)", the output
 *     arrives, the input line reaches stdin - and asks again next time; "Always for this document" is
 *     remembered for the document's blocks as they are (another block then runs without a question);
 *   - while a block runs its button is Stop, and Stop ends it;
 *   - the exact text: a Python block with quotes, $(), ;, backticks and unicode reaches the interpreter as ONE
 *     file argument, byte for byte, nothing evaluated; the temporary file is gone afterwards;
 *   - the shortcut ("Run the code block at the caret") and the editor menu's "Run code block";
 *   - the working directory: a Document's block runs in the Files folder (one is open); a Markdown file's
 *     block in the file's folder; the folder chosen in Settings > Interpreters > Advanced after that;
 *   - trust: a document shared with the user always asks, names who, and offers no "Always"; so does a
 *     document last edited by someone else; a Markdown file's block that was edited after "Always" asks again;
 *   - the preview and the side preview have the same button on each runnable block (a Tab stop), and it runs
 *     the block; what an export is made from (the renderer's own output) has no button, nor has a copy;
 *   - "Run in: Terminal": the block runs in a terminal of its own, from the temp file, which is removed after;
 *   - high contrast shows the buttons always; light and dark: the button is the theme's colours with enough
 *     contrast;
 *   - ZEN: the status bar stays whole (the line and column, the language, the interpreter, the Run panel toggle,
 *     the connection) under the zen content column, with zen as one item of it ("Zen · Esc to leave") and no
 *     other zen bar or label; the Run panel stays, at its height, above the bar, nothing overlapping; Ctrl+`
 *     toggles it; Run file and a block's button and shortcut run in zen with the output there; a run started
 *     in zen goes on outside it and back; the panel's open state is one state; light, dark and high contrast;
 *   - Settings > Interpreters: a folded Advanced section with "Run files from" and the "Folder for Document
 *     code blocks" (the path and Change...), and an interpreter of one's own has no working directory.
 *
 * SAFETY: only temp directories (the folder of the block files too: JACARIUM_RUN_TEMP_DIR); the app runs on a throwaway profile with
 * the mock keychain (launchElectronApp), a temp HOME and PATH, and JACARIUM_LOGIN_ENV=off so the real login
 * shell and its profile are never run. The native dialogs are stand-ins. The only processes ended are the
 * app's own runs (by the app, through Stop); every script ends by itself within seconds. Nothing is copied to
 * the real clipboard.
 *
 * Run: node tests/run-blocks-electron.test.mjs
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { launchElectronApp, sleep } from './helpers/electron-app.mjs';
import { contrast as contrastRatio, parseCssColor as parseColor } from './helpers/color.mjs';

let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail ? ' | ' + String(detail).slice(0, 900) : ''}`); if (!ok) failed++; };
if (process.platform === 'win32') { console.log('SKIP: the synthetic scripts are POSIX shell scripts'); process.exit(0); }

const WORK = await fsp.realpath(await fsp.mkdtemp(path.join(os.tmpdir(), 'jacarium-run-blocks-app-')));
const HOME = path.join(WORK, 'home');
const BIN = path.join(WORK, 'bin');
const TMP = path.join(WORK, 'tmp');
const ROOT = path.join(HOME, 'Block library');
const CHOSEN = path.join(WORK, 'chosen folder');
const SHOTS = process.env.RUN_BLOCKS_SHOTS || '';
const write = async (file, body, mode = 0o644) => { await fsp.mkdir(path.dirname(file), { recursive: true }); await fsp.writeFile(file, body, { mode }); return file; };
const FENCE = '```';
const NASTY = 'print("double" + \'single\')\n$(touch INJECTED)\n`touch INJECTED2`; touch INJECTED3 && echo $HOME\nžluťoučký kůň \u{1F600} 日本語 ${PATH} $((1+1))\n';
const RUNBOOK = [
  '# Runbook', '', 'Synthetic text.', '',
  `${FENCE}bash`, 'echo "block one"', 'echo "cwd=$(pwd)"', 'read line', 'echo "got: $line"', FENCE, '',
  `${FENCE}text`, 'plain text', FENCE, '',
  `${FENCE}json`, '{"a": 1}', FENCE, '',
  FENCE, 'no language', FENCE, '',
  `${FENCE}rust`, 'fn main() {}', FENCE, '',
  `${FENCE}console`, '$ ls', 'a  b', FENCE, '',
  `${FENCE}sh`, 'echo "sh block ran"', FENCE, '',
  `${FENCE}python`, NASTY.replace(/\n$/, ''), FENCE, '',
  `${FENCE}bash`, 'echo "sleeping"', '/bin/sleep 30', FENCE, '',
  'The end.', '',
].join('\n');
const SHARED = `# Shared\n\n${FENCE}bash\necho "shared ran"\n${FENCE}\n`;
const EDITED = `# Edited elsewhere\n\n${FENCE}bash\necho "edited ran"\n${FENCE}\n`;
const FILE_FIRST = 'echo "file block in $(pwd)"';
const FILE_MD = `# File runbook\n\n${FENCE}bash\necho "file block in $(pwd)"\n${FENCE}\n\nText between.\n\n${FENCE}sh\necho "second file block"\n${FENCE}\n`;

await write(path.join(BIN, 'bash'), '#!/bin/sh\nif [ "$1" = "--version" ]; then echo "GNU bash, version 5.2.0(1)-release"; exit 0; fi\nexec /bin/sh "$@"\n', 0o755);
await write(path.join(BIN, 'python3'), '#!/bin/sh\nif [ "$1" = "--version" ]; then echo "Python 3.12.7"; exit 0; fi\necho "argc=$#"\necho "file=$1"\necho "cwd=$(pwd)"\necho "---"\n/bin/cat "$1"\necho "---"\n', 0o755);
await write(path.join(ROOT, 'notes', 'runbook.md'), FILE_MD);
await write(path.join(ROOT, 'readme.md'), '# Readme\n');
await write(path.join(ROOT, 'hello.sh'), 'echo "hello from the file"\n');
await fsp.mkdir(TMP, { recursive: true });
await fsp.mkdir(CHOSEN, { recursive: true });
const cleanup = () => fsp.rm(WORK, { recursive: true, force: true });   // this test's own temp directory
const blockFiles = () => { try { return fs.readdirSync(TMP).filter((d) => d.startsWith('jacarium-blocks-')).flatMap((d) => fs.readdirSync(path.join(TMP, d)).map((f) => path.join(TMP, d, f))); } catch { return []; } };

const launched = await launchElectronApp({
  profilePrefix: 'electron-run-blocks-',
  ownPort: 5480,   // (a dev server of this test's own: never another checkout's)
  env: { HOME, PATH: BIN, SHELL: '/bin/sh', JACARIUM_RUN_TEMP_DIR: TMP, NVM_DIR: path.join(WORK, 'none'), PYENV_ROOT: path.join(WORK, 'none'), RBENV_ROOT: path.join(WORK, 'none'), CONDA_EXE: '', JACARIUM_LOGIN_ENV: 'off', JACARIUM_RUN_SCAN: 'on', JACARIUM_RUN_PATH_ONLY: '1' },
});
if (launched.skip) { console.log(`SKIP: ${launched.skip}`); await cleanup(); process.exit(0); }
const { app, page, close } = launched;
const errors = [];
page.on('pageerror', (e) => errors.push(e && e.message ? e.message : String(e)));

const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';
const tid = (id) => page.locator(`[data-testid="${id}"]`);
const waitFor = async (fn, ms = 10000, step = 120) => { const end = Date.now() + ms; let last; while (Date.now() < end) { last = await fn(); if (last) return last; await sleep(step); } return last; };
const shot = async (name) => { if (SHOTS) { await fsp.mkdir(SHOTS, { recursive: true }); await page.screenshot({ path: path.join(SHOTS, `${name}.png`) }); } };
const outputText = async () => ((await tid('run-output').count()) ? tid('run-output').innerText() : '');
const shownRun = () => page.evaluate(() => { const v = document.querySelector('[data-testid="run-output-view"]'); return v ? { key: v.dataset.runKey, id: v.dataset.runId, state: v.dataset.runState, end: !!v.querySelector('[data-testid="run-end"]'), label: v.querySelector('[data-testid="run-output"]').getAttribute('aria-label') } : null; });
const seenRuns = new Set();
const ended = (key, ms = 12000) => waitFor(async () => { const r = await shownRun(); if (!r || r.key !== key || r.state !== 'ended' || !r.end || seenRuns.has(r.id)) return false; seenRuns.add(r.id); return true; }, ms);
const running = (key, ms = 8000) => waitFor(async () => { const r = await shownRun(); return !!r && r.key === key && r.state === 'running'; }, ms);
const EDITOR = '[data-testid="documents-pane-left"] .sc-editor-cm';
/**
 * The editor's Run buttons, in document order: [{ label, state, opacity, tabIndex, line }]. The editor draws the
 * lines on screen only, so the document is walked through from its start to its end (and the view put back);
 * `opacity` is what the button shows then - shownButtons() reads the screen as it is, without moving it.
 */
const editorButtons = () => page.evaluate(async (sel) => {
  const surface = document.querySelector(sel).editorSurface;
  const view = surface.view;
  const frame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  const found = new Map();
  const collect = () => { for (const b of document.querySelectorAll(`${sel} .cm-run-block-btn`)) found.set(view.posAtDOM(b.closest('.cm-line')), { label: b.getAttribute('aria-label'), state: b.dataset.runState, opacity: getComputedStyle(b).opacity, tabIndex: b.tabIndex, line: b.closest('.cm-line').textContent.trim(), svg: !!b.querySelector('svg.lucide') }); };
  const back = surface.scrollTop;
  const step = Math.max(80, Math.floor(surface.clientHeight * 0.6));
  for (let top = 0; ; top += step) { surface.scrollTop = top; await frame(); collect(); if (top >= surface.scrollHeight - surface.clientHeight) break; }
  surface.scrollTop = back;
  await frame();
  return [...found.entries()].sort((a, b) => a[0] - b[0]).map(([, v]) => v);
}, EDITOR);
/** The buttons on screen now, by their fence line's first content line: { [nextLineText]: opacity }. */
const shownButtons = () => page.evaluate((sel) => Object.fromEntries(Array.from(document.querySelectorAll(`${sel} .cm-run-block-btn`), (b) => [((b.closest('.cm-line').nextElementSibling || {}).textContent || '').trim(), getComputedStyle(b).opacity])), EDITOR);
/** Bring the block whose first content line is `first` into view; its opening fence line. */
const blockLine = async (first) => {
  await page.evaluate(({ sel, first: f }) => { const s = document.querySelector(sel).editorSurface; s.scrollToPos(s.value.indexOf(f), { center: true }); }, { sel: EDITOR, first });
  await sleep(250);
  // (the line is marked for the moment of the press: the editor's own lines carry nothing to tell them apart by)
  const marked = await page.evaluate(({ sel, first: f }) => {
    for (const old of document.querySelectorAll('[data-test-block]')) old.removeAttribute('data-test-block');
    const button = Array.from(document.querySelectorAll(`${sel} .cm-run-block-btn`)).find((b) => ((b.closest('.cm-line').nextElementSibling || {}).textContent || '').trim() === f);
    if (!button) return false;
    button.closest('.cm-line').setAttribute('data-test-block', '1');
    return true;
  }, { sel: EDITOR, first });
  if (!marked) throw new Error(`no Run button on the block that starts with: ${first}`);
  return page.locator(`${EDITOR} .cm-line[data-test-block="1"]`).first();
};
const BLOCKS = ['echo "block one"', 'echo "sh block ran"', 'print("double" + \'single\')', 'echo "sleeping"'];
/** Hover the n-th runnable block of the open document (or the block whose first content line is given) and press its button. */
const pressEditorButton = async (n) => {
  const line = await blockLine(typeof n === 'string' ? n : BLOCKS[n]);
  await line.hover({ position: { x: 30, y: 6 } });
  await line.locator('.cm-run-block-btn').click();
};
const dialog = () => page.evaluate(() => {
  const d = document.querySelector('[data-testid="run-block-confirm"]');
  if (!d) return null;
  const text = (id) => { const el = d.querySelector(`[data-testid="${id}"]`); return el ? el.textContent : null; };
  return { what: text('run-block-confirm-what'), reason: text('run-block-confirm-reason'), code: text('run-block-confirm-code'), interpreter: text('run-block-confirm-interpreter'), cwd: text('run-block-confirm-cwd'), always: !!d.querySelector('[data-testid="run-block-always"]'), once: !!d.querySelector('[data-testid="run-block-once"]'), focus: document.activeElement ? document.activeElement.getAttribute('data-testid') : null, foreign: d.querySelector('[data-testid="run-block-confirm-body"]').dataset.foreign || null, why: d.querySelector('[data-testid="run-block-confirm-body"]').dataset.why || null };
});
const waitDialog = () => waitFor(dialog, 6000);
const noDialog = async (ms = 900) => { await sleep(ms); return (await dialog()) === null; };
const openTab = async (id) => { await page.locator(`[data-testid="documents-pane-left"] [data-testid="document-tab"][data-tab-id="${id}"]`).click({ position: { x: 24, y: 12 } }); await sleep(500); };
const editorValue = () => page.evaluate((sel) => { const el = document.querySelector(sel); return el && el.editorSurface ? el.editorSurface.value : null; }, EDITOR);
const caretIn = (needle, offset = 2) => page.evaluate(({ sel, needle: n, offset: o }) => { const s = document.querySelector(sel).editorSurface; const at = s.value.indexOf(n) + o; s.focus(); s.setSelectionRange(at, at); return at; }, { sel: EDITOR, needle, offset });
const nativeMessages = () => app.evaluate(() => global.__blockTest.messages.map((m) => m.message));

try {
  const stubbed = await app.evaluate(({ dialog: d, shell }, { root }) => {
    global.__blockTest = { picks: [root], messages: [], answer: 0 };
    d.showOpenDialog = async () => { const pick = global.__blockTest.picks.shift(); return pick ? { canceled: false, filePaths: [pick] } : { canceled: true, filePaths: [] }; };
    d.showMessageBox = async (...args) => { global.__blockTest.messages.push(args[args.length - 1]); return { response: global.__blockTest.answer }; };
    d.showMessageBoxSync = () => 0;
    shell.trashItem = async () => {};
    shell.openPath = async () => '';
    shell.showItemInFolder = () => {};
    return d.showMessageBox.toString().includes('__blockTest') && d.showOpenDialog.toString().includes('__blockTest');
  }, { root: ROOT });
  check('the native dialogs are stand-ins for this run', stubbed === true);
  if (!stubbed) throw new Error('the dialogs could not be replaced: stopping');

  // --- synthetic Documents: a local one, one shared with the user, one of the user's own in the cloud -----------------
  const ids = await page.evaluate(async ({ runbook, shared, edited }) => {
    const { db } = await import('/src/db/database.js');
    const { getMachineId } = await import('/src/utils/cloudCentralSync.js');
    const me = await getMachineId();
    await db.documents.clear();
    const add = (doc) => db.documents.add({ category: 'General', createdAt: new Date(), updatedAt: new Date(), ...doc });
    const out = { me };
    out.runbook = await add({ title: 'Runbook', content: runbook, stableId: 'sid-runbook' });
    out.shared = await add({ title: 'Shared notes', content: shared, stableId: 'sid-shared', inCloud: true, ownerId: 'alice@elsewhere' });
    out.edited = await add({ title: 'Edited notes', content: edited, stableId: 'sid-edited', inCloud: true, ownerId: me });
    const tabs = [['runbook', 'Runbook', false], ['shared', 'Shared notes', true], ['edited', 'Edited notes', true]].map(([key, title, inCloud]) => ({ id: out[key], title, category: 'General', inCloud }));
    for (const key of ['documentRightPane', 'documentSplitViewEnabled', 'documentSidePreviews', 'previewAllDocuments', 'documentPlaces', 'run-block-trust']) localStorage.removeItem(key);
    localStorage.setItem('run-block-remote-edits', JSON.stringify({ [out.edited]: { by: 'bob', at: 1 } }));
    localStorage.setItem('documentOpenTabs', JSON.stringify(tabs));
    localStorage.setItem('currentDocumentId', JSON.stringify(out.runbook));
    localStorage.setItem('expandedDocumentCategories', JSON.stringify(['General']));
    localStorage.setItem('whatsNewLastSeen', '99.0.0');
    return out;
  }, { runbook: RUNBOOK, shared: SHARED, edited: EDITED });
  await page.reload({ waitUntil: 'load' });
  await sleep(2000);
  for (let i = 0; i < 6; i++) { const b = page.getByRole('button', { name: /^Got it!$/ }); if (await b.count()) { await b.first().click().catch(() => {}); break; } await sleep(250); }
  const DOC = `block:doc:${ids.runbook}#`;

  // --- show Files over the temp folder (a Document's blocks run there by default) -------------------------------------
  await page.locator('[data-testid="documents-header"] button[aria-label="Menu"]').click();
  await tid('view-menu').hover();
  await tid('view-menu-files').click();
  await tid('storage-folder-choose').click();
  await tid('storage-folder-preview').waitFor({ timeout: 5000 });
  await tid('storage-folder-open').click();
  await tid('files-section').waitFor({ timeout: 8000 });
  await openTab(ids.runbook);
  await waitFor(async () => (await editorButtons()).length >= 4, 15000);

  console.log('--- 1. detection in the editor ---');
  let buttons = await editorButtons();
  check('bash, sh and python blocks have a Run button; text, json, no language, rust and console have none', buttons.map((b) => b.label).join('|') === 'Run bash block|Run sh block|Run python block|Run bash block', JSON.stringify(buttons.map((b) => b.label)));
  check('each sits on its block\'s opening fence line', buttons.map((b) => b.line).join('|') === '```bash|```sh|```python|```bash', JSON.stringify(buttons.map((b) => b.line)));
  check('it is the shared icon (lucide Play), not a Tab stop of the editor, and not painted until the block is pointed at', buttons.every((b) => b.svg && b.tabIndex === -1 && b.state === 'idle' && b.opacity === '0'), JSON.stringify(buttons));
  const heights = () => page.evaluate((sel) => Array.from(document.querySelectorAll(`${sel} .cm-line.cm-code-block-first`), (l) => Math.round(l.getBoundingClientRect().height * 10)), EDITOR);
  const h = await heights();
  check('the button takes no room: a fence line with one is as tall as one without', h.length >= 5 && new Set(h).size === 1, JSON.stringify(h));
  await (await blockLine(BLOCKS[0])).hover({ position: { x: 30, y: 6 } });
  await sleep(250);
  let shown = await shownButtons();
  check('pointing at a block shows its button (and no other)', shown[BLOCKS[0]] === '1' && Object.entries(shown).every(([k, v]) => k === BLOCKS[0] || v === '0'), JSON.stringify(shown));
  await page.locator(`${EDITOR} .cm-line`, { hasText: 'echo "cwd=' }).first().hover();
  await sleep(250);
  check('...also from a line inside the block', (await shownButtons())[BLOCKS[0]] === '1');
  await page.mouse.move(5, 5);
  await caretIn('echo "sh block ran"');
  await page.evaluate(({ sel }) => { const s = document.querySelector(sel).editorSurface; s.scrollToPos(s.value.indexOf('echo "sh block ran"'), { center: true }); }, { sel: EDITOR });
  await sleep(300);
  shown = await shownButtons();
  check('the caret in a block shows its button', shown[BLOCKS[1]] === '1' && Object.entries(shown).every(([k, v]) => k === BLOCKS[1] || v === '0'), JSON.stringify(shown));
  await shot('01-editor-buttons');

  console.log('\n--- 2. the question, Run once, the output, stdin ---');
  await pressEditorButton(0);
  let d = await waitDialog();
  check('the first run of a document asks: what, why, the interpreter, the folder, the block\'s lines', !!d && d.what === 'Runbook › block 1 (bash)' && /first time/.test(d.reason) && d.interpreter.startsWith('Bash 5.2.0') && d.cwd.includes('Block library') && d.code.includes('echo "block one"') && d.code.includes('read line') && d.why === 'first', JSON.stringify(d));
  check('...with "Run once", "Always for this document" and Cancel - the focus on the dialog itself, on no button that runs code', !!d && d.once && d.always && d.focus === 'run-block-confirm', JSON.stringify(d));
  await shot('02-confirm');
  await tid('run-block-cancel').click();
  await sleep(500);
  check('Cancel runs nothing: no question from the system, no panel, no file', (await dialog()) === null && (await nativeMessages()).length === 0 && (await tid('run-panel').count()) === 0 && blockFiles().length === 0);
  await pressEditorButton(0);
  await waitDialog();
  await page.keyboard.press('Escape');
  await sleep(400);
  check('Escape is Cancel', (await dialog()) === null && (await tid('run-panel').count()) === 0);
  await pressEditorButton(0);
  await waitDialog();
  await tid('run-block-once').click();
  check('"Run once" starts it: the Run panel opens on the block\'s run', await running(`${DOC}1`), JSON.stringify(await shownRun()));
  const native = await nativeMessages();
  check('the folder was asked about by the system, once, before it ran', native.length === 1 && /Run code/.test(native[0]), JSON.stringify(native));
  check('the Output names the document and the block', (await shownRun()).label === 'Output of Runbook › block 1 (bash)' && /block-1\.bash/.test(await tid('run-command').innerText()), JSON.stringify(await shownRun()));
  await waitFor(async () => (await outputText()).includes('cwd='));
  let text = await outputText();
  check('the output arrives; a Document\'s block runs in the Files folder (one is open)', text.includes('block one') && text.includes(`cwd=${ROOT}`), text);
  buttons = await editorButtons();
  check('while it runs the block\'s button is Stop, and shows', buttons[0].label === 'Stop bash block' && buttons[0].state === 'running' && buttons[0].opacity === '1' && buttons[3].state === 'idle' && buttons[3].opacity === '0', JSON.stringify(buttons));
  await tid('run-input').fill('typed in the panel');
  await tid('run-input').press('Enter');
  check('the input line reaches the block\'s stdin, and it ends', (await ended(`${DOC}1`)) && (await outputText()).includes('got: typed in the panel'), await outputText());
  await waitFor(() => blockFiles().length === 0, 3000);
  check('its temporary file is gone, and the button is Run again', blockFiles().length === 0 && (await editorButtons())[0].label === 'Run bash block');

  console.log('\n--- 3. Always for this document; the exact text ---');
  await pressEditorButton(2);
  d = await waitDialog();
  check('"Run once" was for once: the next run asks again, showing the block as text', !!d && d.what === 'Runbook › block 8 (python)' && d.code.includes('$(touch INJECTED)') && d.code.includes('\u{1F600}') && d.interpreter.startsWith('Python 3.12.7') && d.always, JSON.stringify(d));
  await tid('run-block-always').click();
  check('"Always for this document" runs it', await ended(`${DOC}8`), JSON.stringify(await shownRun()));
  text = await page.evaluate(() => document.querySelector('[data-testid="run-output"]').textContent);
  const shownFile = (/file=(\S+\.py)/.exec(text) || [])[1] || '';
  check('the interpreter got ONE argument, a file of the app\'s temp directory', text.includes('argc=1') && shownFile.startsWith(path.join(TMP, 'jacarium-blocks-')), text.slice(0, 400));
  check('the block\'s text reached it byte for byte (quotes, $(), ;, backticks, unicode)', text.includes(`---\n${NASTY}---`), JSON.stringify(text));
  check('nothing of it was evaluated, and the file is removed afterwards', !['INJECTED', 'INJECTED2', 'INJECTED3'].some((f) => fs.existsSync(path.join(ROOT, f)) || fs.existsSync(path.join(HOME, f))) && !!shownFile && !fs.existsSync(shownFile) && blockFiles().length === 0);
  await pressEditorButton(1);
  check('"Always" is remembered: another block of the document runs without a question', (await ended(`${DOC}7`)) && (await dialog()) === null && (await outputText()).includes('sh block ran'), await outputText());
  check('...on this device: the hashes of the document\'s blocks as they are now, under the document\'s lasting id', await page.evaluate(() => { const all = JSON.parse(localStorage.getItem('run-block-trust') || '{}'); return !!all['doc:sid-runbook'] && all['doc:sid-runbook'].hashes.length === 8 && all['doc:sid-runbook'].hashes.every((h) => /^[0-9a-f]{64}$/.test(h)); }), await page.evaluate(() => localStorage.getItem('run-block-trust')));

  console.log('\n--- 4. Stop; the shortcut; the menu ---');
  await pressEditorButton(3);
  check('the last block runs (no question)', (await running(`${DOC}9`)) && (await waitFor(async () => (await outputText()).includes('sleeping'))));
  await pressEditorButton(3);
  check('its Stop button ends it', (await ended(`${DOC}9`)) && /Stopped/.test(await tid('run-end').innerText()), await outputText());
  await caretIn('echo "sh block ran"');
  await page.keyboard.press(`${MOD}+Alt+Enter`);
  check('the shortcut runs the block the caret is in', await ended(`${DOC}7`), JSON.stringify(await shownRun()));
  const before = await editorValue();
  await caretIn('Synthetic text.');
  await page.keyboard.press(`${MOD}+Alt+Enter`);
  await sleep(600);
  check('...and does nothing outside a runnable block (the text is as it was)', (await editorValue()) === before && !(await shownRun()).state.includes('running'));
  await page.locator(`${EDITOR} .cm-line`, { hasText: 'echo "sh block ran"' }).first().click({ button: 'right' });
  await tid('menu-run-block').waitFor({ timeout: 4000 });
  check('the editor\'s menu has "Run code block" on a runnable block, with its shortcut', /Run code block/.test(await tid('menu-run-block').innerText()));
  await tid('menu-run-block').click();
  check('...which runs it', await ended(`${DOC}7`));
  await page.locator(`${EDITOR} .cm-line`, { hasText: 'plain text' }).first().click({ button: 'right' });
  await tid('editor-context-menu').waitFor({ timeout: 4000 });
  check('...and is not offered on a block that cannot be run', (await tid('menu-run-block').count()) === 0);
  await page.keyboard.press('Escape');

  console.log('\n--- 5. the preview and the side preview ---');
  await page.locator('[data-testid="documents-pane-left"] [data-testid="editor-mode-toggle"]').first().click();
  const PREVIEW = '[data-testid="documents-pane-left"] .markdown-preview';
  await waitFor(() => page.evaluate((sel) => document.querySelectorAll(`${sel} pre .sc-run-block-btn`).length >= 4, PREVIEW));
  const previewButtons = (sel) => page.evaluate((s) => Array.from(document.querySelectorAll(`${s} pre`), (pre) => { const b = pre.querySelector(':scope > .sc-run-block-btn'); const code = pre.querySelector('code'); return { language: (code && Array.from(code.classList).find((c) => c.startsWith('language-'))) || '', label: b ? b.getAttribute('aria-label') : null, tabIndex: b ? b.tabIndex : null, text: pre.textContent }; }), sel);
  let pv = await previewButtons(PREVIEW);
  check('the preview has the button on each runnable block (bash, sh, python, bash) and on no other', pv.length === 9 && pv.map((p) => p.label || '-').join('|') === 'Run bash block|-|-|-|-|-|Run bash block|Run python block|Run bash block', JSON.stringify(pv.map((p) => [p.language, p.label])));
  check('...a Tab stop there, with no text of its own in the block', pv.filter((p) => p.label).every((p) => p.tabIndex === 0) && pv[0].text === 'echo "block one"\necho "cwd=$(pwd)"\nread line\necho "got: $line"\n', JSON.stringify(pv[0]));
  const exported = await page.evaluate(async (md) => {
    const { processInteractiveMarkdown, renderDocumentInSlices } = await import('/src/utils/interactiveMarkdown.js');
    const { plainTextOf } = await import('/src/utils/previewCopy.js');
    const { stripRunButtons } = await import('/src/utils/previewRunButtons.js');
    const html = processInteractiveMarkdown(md);
    const container = document.createElement('div');
    await renderDocumentInSlices(md, { container });
    const live = document.querySelector('[data-testid="documents-pane-left"] .markdown-preview');
    const range = document.createRange();
    range.selectNodeContents(live);
    const copied = stripRunButtons(range.cloneContents());
    const holder = document.createElement('div');
    holder.appendChild(copied);
    const print = Array.from(document.styleSheets).some((sheet) => { try { return Array.from(sheet.cssRules).some((r) => r.media && /print/.test(r.media.mediaText) && /sc-run-block-btn/.test(r.cssText)); } catch { return false; } });
    return { html: /run-block|<button/.test(html), sliced: container.querySelectorAll('.sc-run-block-btn, button').length, pres: container.querySelectorAll('pre').length, copy: holder.querySelectorAll('.sc-run-block-btn').length, copyText: plainTextOf(holder).includes('echo "block one"'), liveText: plainTextOf(live).includes('Run bash'), select: getComputedStyle(live.querySelector('.sc-run-block-btn')).userSelect, print };
  }, RUNBOOK);
  check('what an export or a PDF is made from - the renderer\'s own output - has no button', exported.html === false && exported.sliced === 0 && exported.pres === 9, JSON.stringify(exported));
  check('a copy of the preview has none, the button is not selectable text, and it is never printed', exported.copy === 0 && exported.copyText && !exported.liveText && exported.select === 'none' && exported.print, JSON.stringify(exported));
  await page.locator(`${PREVIEW} pre`).nth(7).hover();
  await page.locator(`${PREVIEW} pre`).nth(7).locator('.sc-run-block-btn').click();
  check('a preview button runs its block: the Python block, the same text', (await ended(`${DOC}8`)) && (await page.evaluate(() => document.querySelector('[data-testid="run-output"]').textContent)).includes(`---\n${NASTY}---`), JSON.stringify(await shownRun()));
  await page.locator(`${PREVIEW} pre`).nth(8).locator('.sc-run-block-btn').focus();
  await page.keyboard.press('Enter');
  check('...from the keyboard too (focus, Enter); while it runs the preview\'s button is Stop', (await running(`${DOC}9`)) && (await waitFor(async () => (await previewButtons(PREVIEW))[8].label === 'Stop bash block')), JSON.stringify((await previewButtons(PREVIEW))[8]));
  await page.locator(`${PREVIEW} pre`).nth(8).locator('.sc-run-block-btn').click();
  check('...and stops it', (await ended(`${DOC}9`)) && (await waitFor(async () => (await previewButtons(PREVIEW))[8].label === 'Run bash block')));
  await shot('03-preview-buttons');
  await sleep(1100);
  await page.locator('[data-testid="documents-pane-left"] [data-testid="editor-mode-toggle"]').first().click();
  await waitFor(async () => (await editorButtons()).length >= 4);
  // the side preview of the document, in the right pane
  await page.locator(`[data-testid="documents-pane-left"] [data-testid="document-tab"][data-tab-id="${ids.runbook}"]`).click({ button: 'right', position: { x: 24, y: 12 } });
  await tid('tab-preview-other-pane').first().click();
  const SIDE = '[data-testid="documents-pane-right"] [data-testid="side-preview"] .markdown-preview';
  await waitFor(() => page.evaluate((sel) => document.querySelectorAll(`${sel} pre .sc-run-block-btn`).length >= 4, SIDE), 12000);
  pv = await previewButtons(SIDE);
  check('the side preview has the same buttons', pv.map((p) => p.label || '-').join('|') === 'Run bash block|-|-|-|-|-|Run bash block|Run python block|Run bash block', JSON.stringify(pv.map((p) => p.label)));
  await page.locator(`${SIDE} pre`).nth(6).hover();
  await page.locator(`${SIDE} pre`).nth(6).locator('.sc-run-block-btn').click();
  check('...and one runs its block, as the document\'s own (trusted: no question)', (await ended(`${DOC}7`)) && (await dialog()) === null, JSON.stringify(await shownRun()));
  await page.locator('[data-testid="tab-close-preview"]').first().click().catch(async () => { await page.locator(`[data-testid="documents-pane-right"] [data-testid="document-tab"] button`).first().click({ force: true }); });
  await sleep(600);

  console.log('\n--- 6. documents of other people ---');
  await openTab(ids.shared);
  await waitFor(async () => (await editorButtons()).length === 1);
  await pressEditorButton('echo "shared ran"');
  d = await waitDialog();
  check('a document shared with the user asks, says who shared it, and offers no "Always"', !!d && d.what === 'Shared notes › block 1 (bash)' && /shared with you by alice/.test(d.reason) && d.foreign === 'shared' && d.always === false && d.once === true, JSON.stringify(d));
  await tid('run-block-once').click();
  const SHARED_KEY = `block:doc:${ids.shared}#1`;
  check('"Run once" runs it', (await ended(SHARED_KEY)) && (await outputText()).includes('shared ran'));
  await pressEditorButton('echo "shared ran"');
  d = await waitDialog();
  check('...and it asks every time', !!d && d.foreign === 'shared' && d.always === false);
  await tid('run-block-cancel').click();
  await openTab(ids.edited);
  await waitFor(async () => (await editorButtons()).length === 1);
  await pressEditorButton('echo "edited ran"');
  d = await waitDialog();
  check('a document last edited by someone else asks, says who, and offers no "Always"', !!d && /last edited by bob/.test(d.reason) && d.foreign === 'edited' && d.always === false, JSON.stringify(d));
  await tid('run-block-cancel').click();
  check('...and Cancel ran nothing', !(await shownRun()) || (await shownRun()).key === SHARED_KEY);

  console.log('\n--- 7. a Markdown file of the Files folder ---');
  await page.locator('[data-testid="files-folder"]').filter({ hasText: /^notes$/ }).first().click();
  await page.locator('[data-testid="files-section"] .sc-row:has([data-file-path="notes/runbook.md"])').first().click();
  await waitFor(async () => (await editorButtons()).length === 2, 10000);
  buttons = await editorButtons();
  check('a Markdown file has the buttons on its runnable blocks', buttons.map((b) => b.label).join('|') === 'Run bash block|Run sh block', JSON.stringify(buttons));
  const FILE = 'block:fs:notes/runbook.md#';
  await pressEditorButton(FILE_FIRST);
  d = await waitDialog();
  check('its first run asks too (the folder itself is already allowed), naming the file and its folder', !!d && d.what === 'runbook.md › block 1 (bash)' && d.cwd.endsWith('Block library/notes') && d.always, JSON.stringify(d));
  await tid('run-block-always').click();
  check('it runs in the FILE\'s folder', (await ended(`${FILE}1`)) && (await outputText()).includes(`file block in ${path.join(ROOT, 'notes')}`) && (await nativeMessages()).length === 1, await outputText());
  await pressEditorButton('echo "second file block"');
  check('"Always" covered the file\'s blocks as they are: the second runs without a question', (await ended(`${FILE}2`)) && (await dialog()) === null && (await outputText()).includes('second file block'));
  // edit the second block: it is asked about again
  await caretIn('echo "second file block"', 'echo "second file block"'.length);
  await page.keyboard.type(' ; echo "edited"');
  await sleep(400);
  await pressEditorButton('echo "second file block" ; echo "edited"');
  d = await waitDialog();
  check('a block edited since asks again, showing the new text', !!d && d.why === 'changed' && /changed/.test(d.reason) && d.code.includes('echo "edited"') && d.always, JSON.stringify(d));
  await tid('run-block-once').click();
  check('...and runs the text as it is in the editor now (not what is on disk)', (await ended(`${FILE}2`)) && (await outputText()).includes('edited'), await outputText());
  await pressEditorButton(FILE_FIRST);
  check('...while the block that did not change still runs without a question', (await ended(`${FILE}1`)) && (await dialog()) === null);

  console.log('\n--- 8. Settings > Interpreters: Advanced ---');
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('openAppSettings', { detail: { tab: 'interpreters' } })));
  await tid('interpreters-advanced').waitFor({ timeout: 8000 });
  const advanced = () => page.evaluate(() => { const a = document.querySelector('[data-testid="interpreters-advanced"]'); const region = a.querySelector('[role="region"]'); return { open: a.dataset.open, hidden: region.hidden, cwd: (a.querySelector('[data-testid="run-cwd"]') || {}).value, options: Array.from(a.querySelectorAll('[data-testid="run-cwd"] option'), (o) => o.textContent), folder: a.querySelector('[data-testid="block-folder"]').dataset.mode, path: a.querySelector('[data-testid="block-folder"]').textContent, title: (a.querySelector('[data-testid="block-folder-path"]') || {}).title || '', hints: Array.from(a.querySelectorAll('[data-testid="run-cwd-field"], [data-testid="block-folder-field"]'), (f) => f.textContent) }; });
  let adv = await advanced();
  check('Advanced is a folded section of Settings > Interpreters', adv.open === 'false' && adv.hidden === true, JSON.stringify(adv));
  await tid('interpreters-advanced-toggle').click();
  adv = await advanced();
  check('"Run files from": the file\'s folder (the default) / the top of the Files folder, with what it means', adv.open === 'true' && adv.cwd === 'file' && adv.options.join('|') === "The file's folder|The top of the Files folder" && /Relative paths like data\.csv are looked up here/.test(adv.hints[0]), JSON.stringify(adv));
  check('"Folder for Document code blocks": the Files folder by default, shown as a path, with Change...', adv.folder === 'auto' && /Block library/.test(adv.path) && /By default the open Files folder, otherwise your home folder/.test(adv.hints[1]) && (await tid('block-folder-change').count()) === 1 && (await tid('block-folder-default').count()) === 0, JSON.stringify(adv));
  check('"Working directory" is no longer among the Running settings', (await page.locator('[data-testid="interpreters-running"] [data-testid="run-cwd"]').count()) === 0);
  await tid('interpreter-add').click();
  await tid('interpreter-form').waitFor({ timeout: 4000 });
  check('an interpreter of one\'s own has no working directory of its own', (await tid('interpreter-form-cwd').count()) === 0 && !/Working directory/.test(await tid('interpreter-form').innerText()));
  await tid('interpreter-form-cancel').click();
  await app.evaluate((_e, chosen) => { global.__blockTest.picks.push(chosen); }, CHOSEN);
  await tid('block-folder-change').click();
  await waitFor(async () => (await advanced()).folder === 'folder');
  adv = await advanced();
  check('Change... chooses a folder with the system\'s picker; the path shows shortened, whole in its tooltip', adv.folder === 'folder' && /chosen folder/.test(adv.path) && (await tid('block-folder-default').count()) === 1, JSON.stringify(adv));
  await shot('04-settings-advanced');
  await page.selectOption('[data-testid="run-cwd"]', 'root');
  await sleep(300);
  await page.keyboard.press('Escape');
  await sleep(500);
  if (await tid('interpreters-advanced').count()) { await page.locator('[role="dialog"] button[aria-label="Close"]').first().click().catch(() => {}); await sleep(400); }
  await pressEditorButton(FILE_FIRST);
  check('with "the top of the Files folder" a Markdown file\'s block runs there', (await ended(`${FILE}1`)) && (await outputText()).includes(`file block in ${ROOT}\n`), await outputText());
  await openTab(ids.runbook);
  await waitFor(async () => (await editorButtons()).length >= 4);
  await pressEditorButton(1);
  check('a Document\'s block now runs in the chosen folder, after the system asked about that folder once', (await ended(`${DOC}7`)) && (await nativeMessages()).length === 2 && /Run code blocks in this folder/.test((await nativeMessages())[1]) && (await tid('run-command').getAttribute('title')).includes('chosen folder'), JSON.stringify([await nativeMessages(), await tid('run-command').getAttribute('title')]));
  await page.evaluate(() => window.electronAPI.run.saveSettings({ blockCwd: 'auto', cwd: 'file' }));

  console.log('\n--- 9. Run in: Terminal ---');
  const hasTerminals = await page.evaluate(async () => { const a = await window.electronAPI.terminal.all(); return !!(a && a.ok && a.available); });
  if (!hasTerminals) console.log('SKIP: terminals are not available on this computer (the terminal component could not be loaded)');
  else {
    await page.evaluate(() => window.electronAPI.run.saveSettings({ runIn: 'terminal' }));
    await sleep(300);
    await pressEditorButton(1);
    await page.locator('[data-testid="terminal-view"] .xterm-rows').waitFor({ timeout: 15000 });
    const screen = () => page.evaluate(() => { const rows = document.querySelector('[data-testid="terminal-view"] .xterm-rows'); return rows ? Array.from(rows.children, (r) => r.textContent.replace(/ /g, ' ').trimEnd()).join('\n') : ''; });
    check('with "Run in: Terminal" the block runs in a terminal of its own', (await waitFor(async () => (await screen()).includes('sh block ran'), 10000)) && (await page.evaluate(() => document.querySelector('[data-testid="run-panel"]').dataset.runTab)) === 'terminal', await screen());
    const terms = await page.evaluate(async () => (await window.electronAPI.terminal.all()).terminals);
    check('...named after the document and the block', terms.some((t) => t.kind === 'run' && t.key === `block:doc:${ids.runbook}#7` && t.title === 'Runbook › block 7 (sh)'), JSON.stringify(terms));
    await waitFor(() => blockFiles().length === 0, 5000);
    check('...and its temporary file is removed when the program has ended', blockFiles().length === 0, JSON.stringify(blockFiles()));
    await page.evaluate(() => window.electronAPI.run.saveSettings({ runIn: 'output' }));
    await sleep(300);
  }

  console.log('\n--- 10. themes, contrast ---');
  const paint = () => page.evaluate((sel) => {
    const b = document.querySelector(`${sel} .cm-run-block-btn`);
    const cs = getComputedStyle(b);
    return { color: cs.color, background: cs.backgroundColor, border: cs.borderTopColor, opacity: cs.opacity, block: getComputedStyle(b.closest('.cm-line')).backgroundImage, width: Math.round(b.getBoundingClientRect().width) };
  }, EDITOR);
  await caretIn('echo "block one"');
  await sleep(300);
  const wasDark = await page.evaluate(() => document.documentElement.classList.contains('dark'));
  await page.evaluate(() => document.documentElement.classList.remove('dark'));
  await sleep(350);
  const light = await paint();
  await shot('05-light');
  await page.evaluate(() => document.documentElement.classList.add('dark'));
  await sleep(350);
  const dark = await paint();
  await shot('05-dark');
  await page.evaluate((on) => document.documentElement.classList.toggle('dark', on), wasDark);
  const ratio = (p) => contrastRatio(parseColor(p.color), parseColor(p.background));
  check('light and dark: the button is the theme\'s colours (they change with it), the icon readable on its ground', light.color !== dark.color && light.background !== dark.background && ratio(light) >= 4.5 && ratio(dark) >= 4.5, JSON.stringify({ light, dark, ratios: [ratio(light), ratio(dark)] }));
  await page.mouse.move(5, 5);
  await caretIn('Synthetic text.');
  await page.evaluate(() => document.documentElement.classList.add('ra-high-contrast'));
  await sleep(300);
  buttons = await editorButtons();
  check('high contrast: the buttons are always there', buttons.length === 4 && buttons.every((b) => b.opacity === '1'), JSON.stringify(buttons.map((b) => b.opacity)));
  await page.evaluate(() => document.documentElement.classList.remove('ra-high-contrast'));
  const sized = async (scale) => { await page.evaluate((s) => document.documentElement.style.setProperty('--ra-reading-scale', String(s)), scale); await sleep(300); return (await paint()).width; };
  const small = await sized(1);
  const big = await sized(1.5);
  await page.evaluate(() => document.documentElement.style.removeProperty('--ra-reading-scale'));
  check('the button is never smaller than 20px', small >= 20 && big >= small, `${small} ${big}`);

  console.log('\n--- 11. zen: the status bar and the Run panel stay; code is run from zen ---');
  const zen = (on) => page.evaluate(async (v) => { (await import('/src/utils/readingAids.js')).zenMode.set(v); }, on);
  const box = (selector) => page.evaluate((sel) => { const el = document.querySelector(sel); if (!el) return null; const r = el.getBoundingClientRect(); return { left: Math.round(r.left), right: Math.round(r.right), top: Math.round(r.top), bottom: Math.round(r.bottom), height: Math.round(r.height) }; }, selector);
  const bar = () => page.evaluate(() => {
    const el = document.querySelector('[data-testid="app-status-bar"]');
    const shell = el.closest('.sc-content-shell');
    const r = el.getBoundingClientRect(); const c = shell.getBoundingClientRect();
    const item = el.querySelector('[data-testid="zen-badge"]');
    const cs = getComputedStyle(el);
    return {
      zen: el.dataset.zen || '', left: Math.round(r.left), right: Math.round(r.right), top: Math.round(r.top), bottom: Math.round(r.bottom), height: Math.round(r.height),
      shellLeft: Math.round(c.left), shellRight: Math.round(c.right), shellBottom: Math.round(c.bottom), window: [window.innerWidth, window.innerHeight],
      items: Array.from(el.querySelectorAll('[data-testid="status-bar-items"] *')).filter((n) => !n.closest('select') && n.children.length === 0).map((n) => n.textContent).join(' | '), itemsHidden: el.querySelector('[data-testid="status-bar-items"]').hidden,
      toggle: !!el.querySelector('[data-testid="status-bar-run-panel"]'), indicators: Array.from(el.querySelector('[data-testid="status-bar-indicators"]').querySelectorAll('button, [role="status"], [role="img"], [data-testid]')).filter((n) => n.getAttribute('data-testid') !== 'zen-badge' && n.getAttribute('data-testid') !== 'zen-announce').length,
      zenItem: item ? { text: item.textContent.trim(), name: item.getAttribute('aria-label'), color: getComputedStyle(item).color, opacity: getComputedStyle(item).opacity } : null,
      background: cs.backgroundColor, color: cs.color,
      zenElsewhere: Array.from(document.querySelectorAll('[data-testid="zen-badge"], .sc-zen-item')).filter((n) => !el.contains(n)).length,
      otherBars: Array.from(document.querySelectorAll('.sc-status-bar, [data-testid="status-corner"]')).filter((n) => n !== el).length,
      rail: (() => { const n = document.querySelector('nav.w-16'); return n ? getComputedStyle(n).display : 'missing'; })(),
    };
  });
  const TOGGLE_PANEL = 'Control+Backquote';
  await page.evaluate(() => window.electronAPI.run.saveSettings({ runIn: 'output' }));
  // a code file, opened before zen (the Files tree is the sidebar's, which zen puts away)
  await page.locator('[data-testid="files-section"] .sc-row:has([data-file-path="hello.sh"])').first().click();
  await tid('tb-run').waitFor({ timeout: 8000 });
  if (!(await tid('run-panel').count())) await tid('status-bar-run-panel').click();
  await tid('run-panel').waitFor({ timeout: 5000 });
  const normal = { bar: await bar(), panel: await box('[data-testid="run-panel"]') };
  await page.keyboard.press(`${MOD}+Shift+E`);
  await sleep(800);
  let z = await bar();
  check('zen is on: the rail and the sidebar are gone, the status bar is still there', z.zen === 'true' && z.rail === 'none', JSON.stringify(z));
  check('in zen the status bar keeps ALL its items: the line and column, the language, the interpreter, the Run panel toggle, and the same indicators on the right (the sync / connection item)', z.itemsHidden === false && /Ln \d+, Col \d+/.test(z.items) && /Shell|Bash/.test(z.items) && /Run panel/.test(z.items) && z.toggle && z.indicators === normal.bar.indicators && (await waitFor(async () => (await tid('status-bar-interpreter').count()) === 1 && /Bash 5\.2\.0/.test(await tid('status-bar-interpreter').innerText()), 6000)) === true, JSON.stringify({ ...z, items: z.items.slice(0, 80), interpreter: await tid('status-bar-interpreter').count() }));
  check('...sized to the zen content column: its edges are the content\'s, it is the last row, never wider than what is above it', z.left === z.shellLeft && z.right === z.shellRight && Math.abs(z.bottom - z.shellBottom) <= 1 && Math.abs(z.bottom - z.window[1]) <= 1, JSON.stringify(z));
  check('zen is an item of that bar - "Zen · Esc to leave", named with the way out - and there is no other zen bar, strip or floating label', !!z.zenItem && z.zenItem.text === 'Zen · Esc to leave' && /^Zen mode: Esc/.test(z.zenItem.name) && z.zenElsewhere === 0 && z.otherBars === 0, JSON.stringify(z));
  check('no jump: the bar is as tall as outside zen, at the same bottom edge', z.height === normal.bar.height && z.bottom === normal.bar.bottom, JSON.stringify([normal.bar.height, z.height]));
  let panel = await box('[data-testid="run-panel"]');
  check('the Run panel is still open in zen, at the height it had, above the status bar and inside the content column', !!panel && Math.abs(panel.height - normal.panel.height) <= 2 && panel.bottom <= z.top + 1 && panel.left >= z.shellLeft && panel.right <= z.shellRight, JSON.stringify({ panel, normal: normal.panel, z }));
  const editorBox = await box(EDITOR);
  check('nothing overlaps: the editor ends where the panel starts, the panel where the bar starts', !!editorBox && editorBox.bottom <= panel.top + 1 && panel.bottom <= z.top + 1, JSON.stringify({ editorBox, panel, top: z.top }));
  // Ctrl+` in zen: closes the open panel, opens it again
  await page.locator(`${EDITOR} .cm-content`).click();
  await page.keyboard.press(TOGGLE_PANEL);
  await sleep(500);
  const closedInZen = (await tid('run-panel').count()) === 0;
  await page.keyboard.press(TOGGLE_PANEL);
  await sleep(600);
  panel = await box('[data-testid="run-panel"]');
  check('Ctrl+` hides and shows the panel in zen (the same height again)', closedInZen && !!panel && Math.abs(panel.height - normal.panel.height) <= 2, JSON.stringify({ closedInZen, panel }));
  // Run file in zen (the shortcut): the output shows there
  await page.locator(`${EDITOR} .cm-content`).click();
  await page.keyboard.press(`${MOD}+Alt+KeyR`);
  check('Run file works in zen: the file\'s output is in the panel', (await ended('hello.sh')) && (await outputText()).includes('hello from the file') && (await bar()).zen === 'true', await outputText());
  // a code block in zen: the buttons are there, one runs
  await page.keyboard.press(TOGGLE_PANEL);
  await sleep(400);
  await page.evaluate(() => { const tab = Array.from(document.querySelectorAll('[data-testid="documents-pane-left"] [data-testid="document-tab"]')).find((t) => /Runbook/.test(t.textContent)); tab.click(); });
  await sleep(700);
  check('the code blocks keep their Run buttons in zen', (await waitFor(async () => (await editorButtons()).length === 4)) === true && (await bar()).zen === 'true');
  check('...and for a Document the bar has the sync / connection item beside the Zen item', await page.evaluate(() => { const item = document.querySelector('[data-testid="app-status-bar"] [data-testid="zen-badge"]'); const next = item && item.nextElementSibling; return !!next && next.getAttribute('data-testid') === 'connection-indicator'; }));
  await pressEditorButton(1);
  check('a block\'s button runs it in zen - the panel opens by itself - and the output shows', (await ended(`${DOC}7`)) && (await outputText()).includes('sh block ran') && (await tid('run-panel').count()) === 1 && (await bar()).zen === 'true', await outputText());
  await caretIn('echo "sh block ran"');
  await page.keyboard.press(`${MOD}+Alt+Enter`);
  check('...and so does the shortcut', await ended(`${DOC}7`));
  // a run started in zen is still going after zen, and one going outside zen is there in zen
  await pressEditorButton(3);
  check('a block started in zen runs', (await running(`${DOC}9`)) && (await waitFor(async () => (await outputText()).includes('sleeping'))));
  await page.locator(`${EDITOR} .cm-content`).click();
  await page.keyboard.press('Escape');
  await sleep(800);
  let out = await bar();
  check('Esc leaves zen: the Zen item is gone, the bar is the same bar', out.zen === '' && out.zenItem === null && out.height === normal.bar.height && out.rail !== 'none', JSON.stringify(out));
  check('...the run started in zen is still running, its panel still open at the same height', (await running(`${DOC}9`)) && Math.abs((await box('[data-testid="run-panel"]')).height - normal.panel.height) <= 2 && (await editorButtons())[3].label === 'Stop bash block');
  await zen(true);
  await sleep(700);
  check('...and back in zen it is still there, running: Stop in zen ends it', (await running(`${DOC}9`)) && (await bar()).zen === 'true');
  await pressEditorButton(3);
  check('Stop works in zen', (await ended(`${DOC}9`)) && /Stopped/.test(await tid('run-end').innerText()));
  // closed in zen stays closed outside zen (one state)
  await tid('run-panel-close').click();
  await tid('zen-badge').click();
  await sleep(700);
  out = await bar();
  check('a click on the Zen item leaves zen; the panel closed in zen is closed outside zen too (one state)', out.zen === '' && out.zenItem === null && (await tid('run-panel').count()) === 0 && (await tid('status-bar-run-panel').getAttribute('aria-pressed')) === 'false', JSON.stringify(out));
  await tid('status-bar-run-panel').click();
  await sleep(400);
  // themes and high contrast, in zen
  await zen(true);
  await sleep(600);
  const wasDarkZen = await page.evaluate(() => document.documentElement.classList.contains('dark'));
  await page.evaluate(() => document.documentElement.classList.remove('dark'));
  await sleep(350);
  const zLight = await bar();
  await shot('06-zen-light');
  await page.evaluate(() => document.documentElement.classList.add('dark'));
  await sleep(350);
  const zDark = await bar();
  await shot('06-zen-dark');
  const itemRatio = (b) => contrastRatio(parseColor(b.zenItem.color), parseColor(b.background));
  check('zen, light and dark: the bar and its Zen item are the theme\'s colours, the item readable on the bar', zLight.background !== zDark.background && zLight.zenItem.color !== zDark.zenItem.color && itemRatio(zLight) >= 4.5 && itemRatio(zDark) >= 4.5, JSON.stringify({ light: [zLight.background, zLight.zenItem.color, itemRatio(zLight)], dark: [zDark.background, zDark.zenItem.color, itemRatio(zDark)] }));
  await page.evaluate(() => document.documentElement.classList.add('ra-high-contrast'));
  await sleep(350);
  const zHigh = await bar();
  check('zen, high contrast: the bar keeps its items and the Zen item, at full strength', zHigh.itemsHidden === false && !!zHigh.zenItem && zHigh.zenItem.opacity === '1' && itemRatio(zHigh) >= 7 && (await editorButtons()).every((b) => b.opacity === '1'), JSON.stringify({ ratio: itemRatio(zHigh), zHigh }));
  await page.evaluate((on) => { document.documentElement.classList.remove('ra-high-contrast'); document.documentElement.classList.toggle('dark', on); }, wasDarkZen);
  await zen(false);
  await sleep(500);


  check('no renderer error', errors.length === 0, errors.join(' || '));
} catch (e) {
  check('the run completed', false, e && e.stack ? e.stack.split('\n').slice(0, 8).join(' ') : String(e));
  await shot('99-failure').catch(() => {});
} finally {
  await close();
  await cleanup();
}
console.log(failed ? `\n${failed} check(s) FAILED` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
