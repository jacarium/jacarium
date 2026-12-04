#!/usr/bin/env node
/**
 * Every FILE tab has its own unsaved buffer, and a file operation on a file
 * with unsaved changes asks first - in the real desktop app, over a folder in
 * a temp directory.
 *
 * A. Background buffers (Files auto save: Off)
 *   - edit file A, switch to B, edit B, switch back: A's edits, its undo
 *     history, its caret and its scroll position are intact; no question was
 *     asked, both tabs show "M", the status bar says "Unsaved" for the active
 *     one, and NOTHING was written;
 *   - Save (Cmd / Ctrl+S) writes the active tab only; Save All writes every
 *     dirty buffer;
 *   - a file that changes on disk while its background buffer is dirty is a
 *     conflict: its "M" says so, nothing is overwritten, and Keep mine /
 *     Reload theirs appears when the tab is activated;
 *   - an Auto save rule applies per tab: with "After delay" the tab that is
 *     left is written, without a question;
 *   - closing a dirty tab in the background asks Save / Don't Save / Cancel;
 *   - quitting with only a BACKGROUND buffer dirty asks (the stand-in for
 *     the window's Save All / Don't Save / Cancel dialog);
 *   - the buffers are held for open tabs only (the store is empty once the
 *     tabs are saved or closed); the memory of several large dirty tabs is
 *     measured and printed (NUMBERS) - and what is typed at the end of
 *     each of those large files is exactly what its editor then holds.
 *
 * B. Prompts before file operations
 *   - Rename, Move, Duplicate and Delete of a file with unsaved changes ask
 *     "Save and continue / Discard changes and continue / Cancel"; Cancel
 *     does nothing; Save writes the edits first; Discard goes on with the
 *     file as it is on disk (a delete just deletes, to the trash stand-in) -
 *     the bytes on disk are checked each time;
 *   - a folder with a dirty file inside asks once; a multi-select delete
 *     with two dirty files asks ONCE and lists both.
 *
 * SAFETY: only the temp directory this test creates is used. The native
 * folder picker, the quit dialog, shell.trashItem, shell.openPath and
 * shell.showItemInFolder are replaced in the app's main process; the test
 * stops if the stand-ins cannot be installed.
 *
 * Run: node tests/documents-files-buffers-electron.test.mjs
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { launchElectronApp, sleep } from './helpers/electron-app.mjs';

let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail ? ' | ' + String(detail).slice(0, 700) : ''}`); if (!ok) failed++; };
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';

const WORK = await fsp.realpath(await fsp.mkdtemp(path.join(os.tmpdir(), 'jacarium-files-buffers-')));
const ROOT = path.join(WORK, 'Buffers library');
const TRASH = path.join(WORK, 'trash');
const LONG = `# long\n${Array.from({ length: 400 }, (_, i) => `line ${i + 1}`).join('\n')}\n`;
const FIXTURE = {
  'a.md': LONG,
  'b.py': 'print("bee")\n',
  'c.txt': 'cee\n',
  'd.md': '# dee\n',
  'e.md': '# eee\n',
  'f.md': '# eff\n',
  'g.txt': 'gee\n',
  'h.txt': 'aitch\n',
  'Docs/inner.md': '# inner\n',
  'Target/keep.md': '# keep\n',
};
for (const [rel, text] of Object.entries(FIXTURE)) {
  await fsp.mkdir(path.dirname(path.join(ROOT, rel)), { recursive: true });
  await fsp.writeFile(path.join(ROOT, rel), text);
}
await fsp.mkdir(TRASH);
const cleanup = () => fsp.rm(WORK, { recursive: true, force: true });   // this test's own temp directory

const launched = await launchElectronApp({ profilePrefix: 'electron-files-buffers-' });
if (launched.skip) { console.log(`SKIP: ${launched.skip}`); await cleanup(); process.exit(0); }
const { app, page, close } = launched;

const disk = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const exists = (rel) => fs.existsSync(path.join(ROOT, rel));
const tid = (id) => page.locator(`[data-testid="${id}"]`);
const waitFor = async (fn, ms = 8000, step = 100) => { const end = Date.now() + ms; let last; while (Date.now() < end) { last = await fn(); if (last) return last; await sleep(step); } return last; };
const fileRow = (rel) => page.locator(`[data-testid="files-section"] .sc-row:has([data-file-path="${rel}"])`).first();
const folderRow = (name) => page.locator('[data-testid="files-folder"]').filter({ hasText: new RegExp(`^${name}$`) }).first();
const surface = (fn, arg) => page.evaluate(({ source, a }) => { const el = document.querySelector('[data-testid="documents-pane-left"] .sc-editor-cm'); if (!el || !el.editorSurface) return null; return (new Function('s', 'a', `return (${source})(s, a)`))(el.editorSurface, a); }, { source: fn.toString(), a: arg });
const editorValue = () => surface((s) => s.value);
const open = async (rel, expected) => { await fileRow(rel).click(); return waitFor(async () => (await editorValue()) === expected, 6000); };
const typeAt = async (offset, text) => { await surface((s, at) => { s.focus(); const pos = at < 0 ? s.value.length : at; s.setSelectionRange(pos, pos); }, offset); await page.keyboard.insertText(text); };
const marks = () => page.evaluate(() => ({
  status: document.querySelector('[data-testid="status-bar-unsaved"]')?.textContent || null,
  tabs: Array.from(document.querySelectorAll('[data-testid="tab-modified"]')).map((el) => `${el.dataset.change}`),
  tree: Array.from(document.querySelectorAll('[data-testid="files-modified"]')).map((el) => `${el.closest('.sc-row')?.querySelector('[data-file-path]')?.dataset.filePath}:${el.dataset.change}`),
}));
const dialog = async () => ((await tid('unsaved-files-dialog').count()) ? { operation: await tid('unsaved-files-body').getAttribute('data-operation'), text: await tid('unsaved-files-dialog').textContent(), buttons: await page.evaluate(() => Array.from(document.querySelectorAll('[data-testid="unsaved-files-dialog"] button')).map((b) => b.textContent.trim())) } : null);
const answer = async (which) => { await tid(`unsaved-${which}`).click(); await waitFor(async () => (await tid('unsaved-files-dialog').count()) === 0, 4000); };
const buffers = () => page.evaluate(async () => (await import('/src/utils/fileBuffers.js')).fileBufferStats());
const setMode = (settings) => page.evaluate(async (s) => { const m = await import('/src/utils/filesAutoSave.js'); m.setFilesAutoSave((old) => ({ ...old, ...s })); }, settings);
const NO_TIERS = [{ lines: 5000000, mode: 'afterDelay', delay: 200 }, { lines: 5000000, mode: 'afterDelay', delay: 200 }, { lines: 5000000, mode: 'afterDelay', delay: 200 }];
const tab = (name) => page.locator('[data-testid="documents-pane-left"] [draggable="true"]', { hasText: name }).first();
const menuItem = async (rel, testId) => { await fileRow(rel).click({ button: 'right' }); await tid('files-context-menu').waitFor({ timeout: 4000 }); await tid(testId).click(); };
const renameTo = async (rel, name) => { await menuItem(rel, 'files-rename'); const input = page.locator('[data-testid="files-section"] input[type="text"]').first(); await input.waitFor({ timeout: 4000 }); await input.fill(name); await input.press('Enter'); };
const trashed = () => app.evaluate(() => global.__filesTest.trashed.map((p) => p.split('/').pop()));
const inTrash = (name) => { const hit = fs.readdirSync(TRASH).find((n) => n.endsWith(`-${name}`)); return hit ? fs.readFileSync(path.join(TRASH, hit), 'utf8') : null; };
const numbers = {};

try {
  const stubbed = await app.evaluate(({ dialog: d, shell }, { root, trash }) => {
    const nodeFs = process.mainModule.require('fs');
    const nodePath = process.mainModule.require('path');
    global.__filesTest = { picks: [root], trashed: [], quitAnswers: [], quitAsked: [] };
    d.showOpenDialog = async () => { const pick = global.__filesTest.picks.shift(); return pick ? { canceled: false, filePaths: [pick] } : { canceled: true, filePaths: [] }; };
    d.showMessageBoxSync = (_win, options) => { global.__filesTest.quitAsked.push(options.buttons.join('|')); return global.__filesTest.quitAnswers.length ? global.__filesTest.quitAnswers.shift() : 2; };
    shell.trashItem = async (absolute) => { global.__filesTest.trashed.push(absolute); nodeFs.renameSync(absolute, nodePath.join(trash, `${global.__filesTest.trashed.length}-${nodePath.basename(absolute)}`)); };
    shell.openPath = async () => '';
    shell.showItemInFolder = () => {};
    return shell.trashItem.toString().includes('__filesTest') && d.showMessageBoxSync.toString().includes('quitAsked');
  }, { root: ROOT, trash: TRASH });
  check('the folder picker, the trash and the quit dialog are stand-ins for this run', stubbed === true);
  if (!stubbed) throw new Error('the stand-ins could not be installed: stopping');

  await page.locator('[data-testid="documents-header"] button[aria-label="Menu"]').click();
  await tid('view-menu').hover();
  await tid('view-menu-files').click();
  await tid('storage-folder-choose').click();
  await tid('storage-folder-preview').waitFor({ timeout: 20000 });
  await tid('storage-folder-open').click();
  await tid('files-section').waitFor({ timeout: 20000 });
  await fileRow('a.md').waitFor({ timeout: 10000 });
  await setMode({ mode: 'off', tiers: NO_TIERS });

  // === A. background buffers ===================================================================================
  check('a.md opens', (await open('a.md', LONG)) === true);
  // two separate edits (two undo steps), a caret in the middle, and a scroll position
  await typeAt(-1, 'first edit\n');
  await sleep(700);   // (CodeMirror joins edits typed close together: a pause makes the next its own undo step)
  await typeAt(-1, 'second edit\n');
  const caret = LONG.indexOf('line 200');
  await surface((s, at) => { s.setSelectionRange(at, at + 4, 'none', { scrollIntoView: false }); s.scrollToLine(180); }, caret);
  await sleep(300);
  const left = await surface((s) => ({ scrollTop: Math.round(s.scrollTop), top: s.topVisibleLine(), start: s.selectionStart, end: s.selectionEnd }));
  const A_EDITED = `${LONG}first edit\nsecond edit\n`;
  await fileRow('b.py').click();
  check('switching to another file with unsaved edits asks nothing and opens it', (await waitFor(async () => (await editorValue()) === FIXTURE['b.py'], 6000)) === true && (await dialog()) === null);
  let m = await marks();
  check('the tab left keeps its "M" (on the tab and in the tree); nothing was written', m.tabs.length === 1 && m.tree.join() === 'a.md:unsaved' && disk('a.md') === LONG, JSON.stringify(m));
  let held = await buffers();
  check('its text is held as the tab\'s buffer (one buffer, with its editor state)', held.buffers === 1 && held.editorStates >= 1 && held.withHistory >= 1, JSON.stringify(held));
  const remembered = await page.evaluate(async () => { const e = (await import('/src/utils/fileBuffers.js')).editorStateOf('fs:a.md'); return e ? { topLine: e.topLine, scrollTop: Math.round(e.scrollTop), lines: e.lines, history: e.history } : null; });
  check('...with the line that was at the top of its view', !!remembered && remembered.topLine === 180 && remembered.history === true, JSON.stringify(remembered));
  await typeAt(-1, 'x = 1\n');
  await sleep(300);
  m = await marks();
  check('editing the second file: both tabs show "M", the status bar says "Unsaved" for the active one', m.tabs.length === 2 && m.tree.length === 2 && m.status === 'Unsaved' && disk('b.py') === FIXTURE['b.py'], JSON.stringify(m));
  await fileRow('a.md').click();
  check('back on the first file: its edits are intact', (await waitFor(async () => (await editorValue()) === A_EDITED, 6000)) === true && (await dialog()) === null, (await editorValue() || '').slice(-60));
  await sleep(400);
  const back = await surface((s) => ({ scrollTop: Math.round(s.scrollTop), top: s.topVisibleLine(), start: s.selectionStart, end: s.selectionEnd, undo: s.undoDepth }));
  check('...its caret and selection are where they were', back.start === left.start && back.end === left.end, JSON.stringify({ left, back }));
  check('...its scroll position too (the same line at the top)', back.top === left.top && left.top === 180 && back.scrollTop > 500, JSON.stringify({ left, back }));
  await surface((s) => { s.focus(); s.undo(); });
  const undone = await editorValue();
  check('...and its undo history: Undo takes back the last edit only', back.undo >= 2 && undone === `${LONG}first edit\n`, `${back.undo} / ${(undone || '').slice(-40)}`);
  await surface((s) => { s.redo(); });
  check('...Redo brings it back', (await editorValue()) === A_EDITED);
  m = await marks();
  held = await buffers();
  check('both are still unsaved and marked; nothing was written by all this switching', m.tabs.length === 2 && m.status === 'Unsaved' && disk('a.md') === LONG && disk('b.py') === FIXTURE['b.py'] && held.buffers === 1, `${JSON.stringify(m)} ${JSON.stringify(held)}`);
  // Save: the active tab only
  await page.keyboard.press(`${MOD}+s`);
  check('Save (Cmd / Ctrl+S) writes the active tab only', (await waitFor(() => disk('a.md') === A_EDITED, 6000)) === true && disk('b.py') === FIXTURE['b.py'] && (await waitFor(async () => (await marks()).tabs.length === 1, 4000)) === true, JSON.stringify(await marks()));
  // Save All: every dirty buffer
  await typeAt(-1, 'third edit\n');
  await page.keyboard.press(`${MOD}+Alt+s`);
  check('Save All (Cmd / Ctrl+Alt+S) writes every dirty buffer: the active tab and the one in the background', (await waitFor(() => disk('a.md') === `${A_EDITED}third edit\n` && disk('b.py') === `${FIXTURE['b.py']}x = 1\n`, 6000)) === true && (await waitFor(async () => (await marks()).tabs.length === 0 && (await buffers()).buffers === 0, 4000)) === true, `${JSON.stringify(await marks())} ${JSON.stringify(await buffers())}`);

  // an outside change to a background-dirty file
  check('c.txt opens', (await open('c.txt', 'cee\n')) === true);
  await typeAt(-1, 'mine\n');
  await fileRow('d.md').click();
  await waitFor(async () => (await editorValue()) === '# dee\n');
  await fsp.writeFile(path.join(ROOT, 'c.txt'), 'changed outside\n');
  const conflicted = await waitFor(async () => { const now = await marks(); return now.tree.includes('c.txt:both') ? now : null; }, 10000);
  check('a file that changes on disk while its background buffer is dirty: its "M" says both (the danger mark), on the tab too', !!conflicted && conflicted.tabs.includes('both'), JSON.stringify(await marks()));
  check('...nothing was overwritten: the disk has theirs, the buffer mine', disk('c.txt') === 'changed outside\n' && (await buffers()).buffers === 1 && (await tid('document-file-conflict').count()) === 0);
  await fileRow('c.txt').click();
  check('activating the tab shows Keep mine / Reload theirs, with my text in the editor', (await waitFor(async () => (await tid('document-file-conflict').count()) === 1 && (await editorValue()) === 'cee\nmine\n', 6000)) === true && disk('c.txt') === 'changed outside\n', await editorValue());
  await page.keyboard.press(`${MOD}+s`);
  await sleep(600);
  check('...and a Save does not overwrite the other version while the question is open', disk('c.txt') === 'changed outside\n');
  await tid('file-conflict-keep-mine').click();
  check('Keep mine writes my text', (await waitFor(() => disk('c.txt') === 'cee\nmine\n', 6000)) === true && (await waitFor(async () => (await marks()).tabs.length === 0, 4000)) === true);
  await typeAt(-1, 'again\n');
  await fileRow('d.md').click();
  await waitFor(async () => (await editorValue()) === '# dee\n');
  await fsp.writeFile(path.join(ROOT, 'c.txt'), 'theirs\n');
  await waitFor(async () => (await marks()).tree.includes('c.txt:both'), 10000);
  await fileRow('c.txt').click();
  await tid('file-conflict-reload-theirs').waitFor({ timeout: 6000 });
  await tid('file-conflict-reload-theirs').click();
  check('Reload theirs shows the file as it is on disk; no mark is left', (await waitFor(async () => (await editorValue()) === 'theirs\n' && (await marks()).tabs.length === 0, 6000)) === true && disk('c.txt') === 'theirs\n', await editorValue());

  // the rule applies per tab: After delay writes the tab that is left
  await setMode({ mode: 'afterDelay', delay: 20000, tiers: NO_TIERS.map((t) => ({ ...t, delay: 20000 })) });
  await typeAt(-1, 'by rule\n');
  await fileRow('d.md').click();
  check('Auto save "After delay": the tab that is left is written at once, without a question', (await waitFor(() => disk('c.txt') === 'theirs\nby rule\n', 6000)) === true && (await dialog()) === null && (await waitFor(async () => (await marks()).tabs.length === 0, 4000)) === true);
  await setMode({ mode: 'off', tiers: NO_TIERS });

  // closing a dirty tab that is in the background asks
  await waitFor(async () => (await editorValue()) === '# dee\n');
  await typeAt(-1, 'dee edit\n');
  await fileRow('e.md').click();
  await waitFor(async () => (await editorValue()) === '# eee\n');
  await tab('d.md').locator('button[title="Close tab"]').click();
  let asked = await waitFor(dialog, 4000);
  check('closing a dirty tab in the background asks Save / Don\'t Save / Cancel', !!asked && !asked.operation && asked.buttons.join('|') === "Cancel|Don't Save|Save" && /d\.md/.test(asked.text), JSON.stringify(asked));
  await answer('cancel');
  check('Cancel: the tab and its buffer stay', (await tab('d.md').count()) === 1 && (await buffers()).buffers === 1 && disk('d.md') === '# dee\n');
  await tab('d.md').locator('button[title="Close tab"]').click();
  await waitFor(dialog, 4000);
  await answer('discard');
  check('Don\'t Save: the tab closes, the edits are given up, the buffer is dropped', (await waitFor(async () => (await tab('d.md').count()) === 0, 4000)) === true && disk('d.md') === '# dee\n' && (await buffers()).buffers === 0, JSON.stringify(await buffers()));

  // quitting with only a background buffer dirty
  await typeAt(-1, 'eee edit\n');
  await fileRow('f.md').click();
  await waitFor(async () => (await editorValue()) === '# eff\n');
  await page.evaluate(() => { window.close(); });
  await sleep(900);
  const quit = await app.evaluate(() => global.__filesTest.quitAsked);
  check('closing the window with an unsaved BACKGROUND tab asks Save All / Don\'t Save / Cancel; Cancel keeps the window and the buffer', quit.length === 1 && quit[0] === "Save All|Don't Save|Cancel" && !page.isClosed() && (await buffers()).buffers === 1 && disk('e.md') === '# eee\n', JSON.stringify(quit));

  // === B. prompts before file operations =======================================================================
  // Rename (the dirty file is in the background): Cancel, then Discard
  await renameTo('e.md', 'renamed.md');
  asked = await waitFor(dialog, 4000);
  check('Rename of a file with unsaved changes asks: Cancel / Discard and continue / Save and continue', !!asked && asked.operation === 'rename' && asked.buttons.join('|') === 'Cancel|Discard and continue|Save and continue' && /There are unsaved changes in:/.test(asked.text) && /e\.md/.test(asked.text) && /Discarding renames the file as it is on disk\./.test(asked.text), JSON.stringify(asked));
  // --- the dialog is the app's shared confirmation dialog: its buttons and its footer, in every look --------------------
  {
    const sharedSource = fs.readFileSync(new URL('../src/components/common/modals/ConfirmationModal.jsx', import.meta.url), 'utf8');
    const FOOTER = 'flex items-center justify-end gap-2 mt-6';
    check('the shared confirmation dialog\'s footer is a right-aligned row of shared Buttons (what the prompt is compared with)', sharedSource.includes(`className="${FOOTER}"`) && /<Button variant="secondary" size="lg"/.test(sharedSource));
    const measure = () => page.evaluate(async (footerClass) => {
      const { BUTTON } = await import('/src/components/ui/primitives.jsx');
      const lg = (cls) => cls.replace('px-3 py-1.5 text-xs', 'px-4 py-2 text-sm');
      const dialogEl = document.querySelector('[data-testid="unsaved-files-dialog"]');
      const actions = document.querySelector('[data-testid="unsaved-files-actions"]');
      // a reference footer, built from the shared dialog's own classes and the shared Button's, inside the same panel
      const ref = document.createElement('div');
      ref.className = footerClass;
      ref.style.visibility = 'hidden';
      const variants = { 'unsaved-cancel': 'secondary', 'unsaved-discard': 'danger', 'unsaved-save': 'primary' };
      for (const [id, variant] of Object.entries(variants)) { const b = document.createElement('button'); b.type = 'button'; b.className = lg(BUTTON[variant]); b.textContent = document.querySelector(`[data-testid="${id}"]`).textContent; b.dataset.ref = id; ref.appendChild(b); }
      actions.parentElement.appendChild(ref);
      const style = (el) => { const c = getComputedStyle(el); const r = el.getBoundingClientRect(); return { padding: `${c.paddingTop} ${c.paddingRight} ${c.paddingBottom} ${c.paddingLeft}`, font: `${c.fontSize}/${c.lineHeight} ${c.fontWeight}`, radius: c.borderRadius, border: `${c.borderTopWidth} ${c.borderTopColor}`, background: c.backgroundColor, color: c.color, height: Math.round(r.height * 10) / 10, width: Math.round(r.width * 10) / 10 }; };
      const out = { buttons: {}, refs: {}, footer: null, refFooter: null, inside: true, rowTop: [] };
      for (const id of Object.keys(variants)) { const b = document.querySelector(`[data-testid="${id}"]`); out.buttons[id] = style(b); out.refs[id] = style(ref.querySelector(`[data-ref="${id}"]`)); out.rowTop.push(Math.round(b.getBoundingClientRect().top)); const br = b.getBoundingClientRect(); const dr = dialogEl.getBoundingClientRect(); if (br.left < dr.left || br.right > dr.right + 0.5) out.inside = false; }
      const foot = (el) => { const c = getComputedStyle(el); return `${c.display} ${c.justifyContent} ${c.alignItems} ${c.columnGap} ${c.marginTop}`; };
      out.footer = foot(actions); out.refFooter = foot(ref);
      const path = document.querySelector('[data-testid="unsaved-files-names"] .sc-path');
      out.path = path ? { title: path.getAttribute('title'), oneLine: path.getBoundingClientRect().height < 2 * parseFloat(getComputedStyle(path).lineHeight || '20') } : null;
      out.rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
      ref.remove();
      return out;
    }, FOOTER);
    const looks = [
      ['light', async () => {}],
      ['dark', async () => { await page.evaluate(() => document.documentElement.classList.add('dark')); }],
      ['high contrast', async () => { await page.evaluate(async () => { document.documentElement.classList.remove('dark'); (await import('/src/utils/readingAids.js')).saveReadingAids({ highContrast: true }); }); }],
      ['150% Interface size', async () => { await page.evaluate(async () => { (await import('/src/utils/readingAids.js')).saveReadingAids({ highContrast: false, interfaceScale: 150 }); }); }],
    ];
    let baseRem = null;
    for (const [look, apply] of looks) {
      await apply();
      await sleep(350);
      const got = await measure();
      if (baseRem == null) baseRem = got.rem;
      const same = Object.keys(got.buttons).every((id) => JSON.stringify(got.buttons[id]) === JSON.stringify(got.refs[id]));
      check(`${look}: the prompt's buttons ARE the shared Button (the same padding, font, radius, border, colours and size as one built from the shared classes)`, same, JSON.stringify(got));
      check(`${look}: its footer is the shared dialog's - one right-aligned row with the shared gap, inside the dialog, each button with real padding`, got.footer === got.refFooter && /flex-end/.test(got.footer) && new Set(got.rowTop).size === 1 && got.inside && Object.values(got.buttons).every((b) => parseFloat(b.padding) >= 6 && b.height >= 30), JSON.stringify({ footer: got.footer, ref: got.refFooter, rowTop: got.rowTop, inside: got.inside }));
      if (look === 'light') check('the file is shown by its path with the shared middle-ellipsis PathText: one line, the full path in its tooltip', !!got.path && got.path.title === 'e.md' && got.path.oneLine, JSON.stringify(got.path));
      if (look === '150% Interface size') check('...and at 150% the buttons are larger by the interface scale (they follow the root size)', got.rem > baseRem * 1.4 && parseFloat(got.buttons['unsaved-save'].padding) >= 11, `${baseRem} -> ${got.rem}`);
    }
    await page.evaluate(async () => { (await import('/src/utils/readingAids.js')).resetReadingAids(); document.documentElement.classList.remove('dark'); });
    await sleep(300);
  }
  await answer('cancel');
  await sleep(400);
  check('Cancel: nothing is renamed, nothing written, the buffer stays', exists('e.md') && !exists('renamed.md') && disk('e.md') === '# eee\n' && (await buffers()).buffers === 1);
  await page.keyboard.press('Escape');
  await renameTo('e.md', 'renamed.md');
  await waitFor(dialog, 4000);
  await answer('discard');
  check('Discard: the file is renamed as it is on disk, and the buffer is dropped', (await waitFor(() => exists('renamed.md') && !exists('e.md'), 6000)) === true && disk('renamed.md') === '# eee\n' && (await buffers()).buffers === 0, JSON.stringify(await buffers()));

  // Move (the dirty file is the one shown): Save
  await typeAt(-1, 'eff edit\n');
  await fileRow('f.md').click({ button: 'right' });
  await tid('files-context-menu').waitFor({ timeout: 4000 });
  await tid('files-move-to-folder').hover();
  await page.locator('[data-testid="files-move-to-folder-submenu"] button', { hasText: 'Target' }).first().click();
  asked = await waitFor(dialog, 4000);
  check('Move of a file with unsaved changes asks', !!asked && asked.operation === 'move' && /f\.md/.test(asked.text), JSON.stringify(asked));
  await answer('save');
  check('Save and continue: the edits are written, then the file is moved', (await waitFor(() => exists('Target/f.md') && !exists('f.md'), 6000)) === true && disk('Target/f.md') === '# eff\neff edit\n');
  check('...and its tab follows, clean', (await waitFor(async () => (await editorValue()) === '# eff\neff edit\n' && (await marks()).tabs.length === 0, 6000)) === true, JSON.stringify(await marks()));

  // Duplicate: Discard copies the disk version
  check('g.txt opens', (await open('g.txt', 'gee\n')) === true);
  await typeAt(-1, 'gee edit\n');
  await menuItem('g.txt', 'files-duplicate');
  asked = await waitFor(dialog, 4000);
  check('Duplicate of a file with unsaved changes asks', !!asked && asked.operation === 'duplicate', JSON.stringify(asked));
  await answer('discard');
  check('Discard: the copy is the file as it is on disk, and the edits are given up', (await waitFor(() => exists('g (Copy).txt'), 6000)) === true && disk('g (Copy).txt') === 'gee\n' && disk('g.txt') === 'gee\n' && (await waitFor(async () => (await editorValue()) === 'gee\n', 4000)) === true);

  // Delete: Cancel, then Save (the trash gets the saved text)
  await typeAt(-1, 'last words\n');
  await menuItem('g.txt', 'files-delete');
  await page.locator('button', { hasText: 'Move to Trash' }).click();
  asked = await waitFor(dialog, 4000);
  check('Delete of a file with unsaved changes asks', !!asked && asked.operation === 'delete' && /g\.txt/.test(asked.text), JSON.stringify(asked));
  await answer('cancel');
  await sleep(400);
  check('Cancel: nothing is deleted', exists('g.txt') && (await trashed()).length === 0 && disk('g.txt') === 'gee\n');
  await menuItem('g.txt', 'files-delete');
  await page.locator('button', { hasText: 'Move to Trash' }).click();
  await waitFor(dialog, 4000);
  await answer('save');
  check('Save and continue: the edits are written, then the file goes to the trash (with them)', (await waitFor(() => !exists('g.txt'), 6000)) === true && inTrash('g.txt') === 'gee\nlast words\n', String(inTrash('g.txt')));
  // Delete: Discard just deletes
  check('h.txt opens', (await open('h.txt', 'aitch\n')) === true);
  await typeAt(-1, 'never saved\n');
  await menuItem('h.txt', 'files-delete');
  await page.locator('button', { hasText: 'Move to Trash' }).click();
  await waitFor(dialog, 4000);
  await answer('discard');
  check('Discard: the file just goes to the trash, as it is on disk', (await waitFor(() => !exists('h.txt'), 6000)) === true && inTrash('h.txt') === 'aitch\n', String(inTrash('h.txt')));

  // a folder with a dirty file inside
  await folderRow('Docs').click();
  await fileRow('Docs/inner.md').waitFor({ timeout: 6000 });
  check('Docs/inner.md opens', (await open('Docs/inner.md', '# inner\n')) === true);
  await typeAt(-1, 'inner edit\n');
  await folderRow('Docs').click({ button: 'right' });
  await tid('files-context-menu').waitFor({ timeout: 4000 });
  await tid('files-rename-folder').click();
  const folderInput = page.locator('[data-testid="files-section"] input[type="text"]').first();
  await folderInput.waitFor({ timeout: 4000 });
  await folderInput.fill('Papers');
  await folderInput.press('Enter');
  asked = await waitFor(dialog, 4000);
  check('renaming a FOLDER that holds a file with unsaved changes asks once, naming the file by its path', !!asked && asked.operation === 'rename' && /Docs\/inner\.md/.test(asked.text), JSON.stringify(asked));
  await answer('save');
  check('Save and continue: the file is saved under its old path, then the folder is renamed', (await waitFor(() => exists('Papers/inner.md') && !exists('Docs'), 6000)) === true && disk('Papers/inner.md') === '# inner\ninner edit\n');

  // a multi-select delete with two dirty files: one prompt
  check('a.md opens again', (await open('a.md', `${A_EDITED}third edit\n`)) === true);
  await typeAt(-1, 'dirty a\n');
  await fileRow('b.py').click();
  await waitFor(async () => (await editorValue()) === `${FIXTURE['b.py']}x = 1\n`);
  await typeAt(-1, 'dirty_b = 1\n');
  await page.mouse.click(900, 500);
  await fileRow('a.md').click({ modifiers: [MOD] });
  await fileRow('b.py').click({ modifiers: [MOD] });
  await fileRow('c.txt').click({ modifiers: [MOD] });
  await fileRow('c.txt').click({ button: 'right' });
  await tid('files-bulk-delete').click();
  await page.locator('[role="dialog"] button', { hasText: 'Move to Trash' }).click();
  asked = await waitFor(dialog, 4000);
  check('a multi-select delete with two dirty files asks ONCE and lists both (not the clean one)', !!asked && asked.operation === 'delete' && /2 files have unsaved changes/.test(asked.text) && /a\.md/.test(asked.text) && /b\.py/.test(asked.text) && !/c\.txt/.test(asked.text), JSON.stringify(asked));
  const trashedBefore = (await trashed()).length;
  await answer('discard');
  check('Discard: all three go to the trash as they are on disk; no second question', (await waitFor(async () => (await trashed()).length === trashedBefore + 3, 8000)) === true && (await dialog()) === null && inTrash('b.py') === `${FIXTURE['b.py']}x = 1\n` && inTrash('a.md') === `${A_EDITED}third edit\n`, JSON.stringify(await trashed()));
  check('no buffer is left for a file that is gone', (await waitFor(async () => (await buffers()).buffers === 0, 4000)) === true, JSON.stringify(await buffers()));

  // === memory: several large dirty tabs ============================================================================
  const BIG = Array.from({ length: 60000 }, (_, i) => `line ${i + 1} of a larger file, padded to a typical width .................`).join('\n');
  const bigNames = ['big1.txt', 'big2.txt', 'big3.txt', 'big4.txt'];
  for (const name of bigNames) await fsp.writeFile(path.join(ROOT, name), BIG);
  await fileRow('big4.txt').waitFor({ timeout: 10000 });
  const heap = async () => { await page.evaluate(() => { if (window.gc) window.gc(); }); return page.evaluate(() => (performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) : null)); };
  const heapBefore = await heap();
  const typedExactly = [];
  for (const name of bigNames) {
    await fileRow(name).click();
    await waitFor(async () => ((await editorValue()) || '').length === BIG.length, 15000);
    await typeAt(-1, '\nedited');
    await sleep(200);
    typedExactly.push((await editorValue()) === `${BIG}\nedited`);
  }
  // (text with a line break that the BROWSER inserts - an input method, dictation, insertText - at the end of a
  // file long enough to have lines above the view that are not drawn. @codemirror/view 6.44.0 - 6.44.2 read the
  // drawn lines back one position early and deleted the line break above them: the file lost a character, far
  // from the caret. Held at 6.43.15 for that: docs/security/urgent-updates.md, 2026-12-04.)
  check('text with a line break inserted by the browser at the end of a large file leaves every other character alone', typedExactly.length === bigNames.length && typedExactly.every(Boolean), JSON.stringify(typedExactly));
  await fileRow('d.md').click();
  await waitFor(async () => (await editorValue()) === '# dee\n', 8000);
  await sleep(500);
  const heapAfter = await heap();
  held = await buffers();
  numbers.largeDirtyTabs = { files: bigNames.length, megabytesEach: +(BIG.length / 1048576).toFixed(1), linesEach: 60000, buffers: held.buffers, bufferCharactersMB: +(held.characters / 1048576).toFixed(1), heapBeforeMB: heapBefore, heapAfterMB: heapAfter, heapGrowthMB: heapBefore != null ? heapAfter - heapBefore : null };
  check('four large dirty tabs are all held as buffers (each with its text and what was on disk)', held.buffers === 4 && held.characters >= 8 * BIG.length, JSON.stringify(numbers.largeDirtyTabs));
  await page.keyboard.press(`${MOD}+Alt+s`);
  check('Save All writes them all, and the buffers are released', (await waitFor(() => bigNames.every((n) => disk(n) === `${BIG}\nedited`), 20000)) === true && (await waitFor(async () => (await buffers()).buffers === 0, 6000)) === true, JSON.stringify(await buffers()));
  console.log(`NUMBERS ${JSON.stringify(numbers)}`);
} catch (error) {
  failed += 1;
  console.log(`FAIL: the run stopped: ${error && error.stack ? error.stack : error}`);
  try { await page.screenshot({ path: path.join(os.tmpdir(), 'jacarium-files-buffers-failure.png') }); console.log(`(screenshot: ${path.join(os.tmpdir(), 'jacarium-files-buffers-failure.png')})`); } catch { /* no window */ }
} finally {
  await app.evaluate(() => { global.__filesTest.quitAnswers.push(1, 1, 1); }).catch(() => {});   // (Don't Save: let the window go)
  await close();
  await cleanup();
}

console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
