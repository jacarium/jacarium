#!/usr/bin/env node
/**
 * The FILES tree lists EVERY file of the folder, as an IDE's explorer does -
 * in the real desktop app, over a mixed folder in a temp directory.
 *
 *   - listing: Markdown, text, image, PDF, JSON, archive, code and dotfiles
 *     are all rows, each with the icon of its type (data-file-type + an svg);
 *     what an explorer hides - .git, node_modules, .DS_Store - is there only while "Show hidden files" is on;
 *     the folder counts count all files;
 *   - a file that is not Markdown is a row like any other (not greyed out);
 *     a click on a BINARY file (an archive) says "Opening .xyz files
 *     isn't supported yet" in the status bar with a Reveal action, and opens
 *     nothing: no tab, the editor unchanged, the file's bytes unchanged on
 *     disk (text files and images do open:
 *     tests/documents-files-text-images-electron.test.mjs);
 *   - a file's menu has the file-system actions (Duplicate, Move to Folder,
 *     Rename, Reveal, Delete) and no Preview; Rename, Move, Duplicate
 *     and Delete (to the trash stand-in) work and never change its bytes;
 *   - a Markdown file opens, edits and saves exactly as before.
 *
 * SAFETY: only the temp directory this test creates is used. The native
 * folder picker, shell.trashItem, shell.openPath and shell.showItemInFolder
 * are replaced in the app's main process, so neither the real Trash nor
 * Finder is ever reached; the test stops if the stand-ins cannot be installed.
 *
 * Run: node tests/documents-files-all-types-electron.test.mjs
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { launchElectronApp, sleep } from './helpers/electron-app.mjs';

let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail ? ' | ' + String(detail).slice(0, 600) : ''}`); if (!ok) failed++; };

const WORK = await fsp.realpath(await fsp.mkdtemp(path.join(os.tmpdir(), 'jacarium-files-types-')));
const ROOT = path.join(WORK, 'Mixed library');
const TRASH = path.join(WORK, 'trash');
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01, 0x02, 0xff, 0xfe, 0x00, 0x0d, 0x0a]);
const PDF = Buffer.concat([Buffer.from('%PDF-1.4\r\n'), Buffer.from([0xe2, 0xe3, 0xcf, 0xd3, 0x00, 0x0a]), Buffer.from('%%EOF\n')]);
const ZIP = Buffer.from([0x50, 0x4b, 0x05, 0x06, ...new Array(18).fill(0)]);
const JSON_TEXT = '{\r\n\t"name": "sample",   "list": [1,2,3]\r\n}';   // odd spacing and CRLF: any reformatting would show
const FIXTURE = {
  'README.md': Buffer.from('# Mixed library\n'),
  'notes.txt': Buffer.from('plain text\r\nwith CRLF and a trailing space \n'),
  'logo.png': PNG,
  'manual.pdf': PDF,
  'data.json': Buffer.from(JSON_TEXT),
  'bundle.zip': ZIP,
  'archive.tar': Buffer.from([0x75, 0x73, 0x74, 0x61, 0x72, 0x00, 0x30, 0x30]),
  'script.py': Buffer.from('print("sample")\n'),
  'Makefile': Buffer.from('all:\n\techo sample\n'),
  '.gitignore': Buffer.from('node_modules\n'),
  '.env.example': Buffer.from('SAMPLE_KEY=value\n'),
  'Docs/guide.md': Buffer.from('# Guide\n'),
  'Docs/diagram.png': PNG,
  // what an explorer hides
  '.DS_Store': Buffer.from('x'),
  '.git/config': Buffer.from('[core]\n'),
  '.git/notes.md': Buffer.from('hidden\n'),
  'node_modules/pkg/index.js': Buffer.from('module.exports = 1;\n'),
  'node_modules/pkg/README.md': Buffer.from('# pkg\n'),
};
for (const [rel, bytes] of Object.entries(FIXTURE)) {
  await fsp.mkdir(path.dirname(path.join(ROOT, rel)), { recursive: true });
  await fsp.writeFile(path.join(ROOT, rel), bytes);
}
await fsp.mkdir(TRASH);
const cleanup = () => fsp.rm(WORK, { recursive: true, force: true });   // this test's own temp directory

const launched = await launchElectronApp({ profilePrefix: 'electron-files-types-' });
if (launched.skip) { console.log(`SKIP: ${launched.skip}`); await cleanup(); process.exit(0); }
const { app, page, close } = launched;

const bytes = (...segments) => fs.readFileSync(path.join(ROOT, ...segments));
const exists = (...segments) => fs.existsSync(path.join(ROOT, ...segments));
const same = (rel, expected = FIXTURE[rel]) => exists(rel) && bytes(rel).equals(expected);
const tid = (id) => page.locator(`[data-testid="${id}"]`);
const waitFor = async (fn, ms = 8000, step = 150) => { const end = Date.now() + ms; let last; while (Date.now() < end) { last = await fn(); if (last) return last; await sleep(step); } return last; };
const editorValue = () => page.evaluate(() => { const el = document.querySelector('[data-testid="documents-pane-left"] .sc-editor-cm'); return el && el.editorSurface ? el.editorSurface.value : null; });
const stripText = () => page.evaluate(() => { const pane = document.querySelector('[data-testid="documents-pane-left"]'); const strip = pane && pane.firstElementChild; return strip ? strip.textContent : ''; });
const rows = () => page.evaluate(() => Array.from(document.querySelectorAll('[data-testid="files-file"]')).map((r) => ({ path: r.dataset.filePath, type: r.dataset.fileType, icon: !!r.querySelector('[data-testid="files-file-icon"] svg'), iconTitle: r.querySelector('[data-testid="files-file-icon"]')?.getAttribute('title') })));
const fileRow = (rel) => page.locator(`[data-testid="files-section"] .sc-row:has([data-file-path="${rel}"])`).first();
const folder = (name) => page.locator('[data-testid="files-folder"]').filter({ hasText: new RegExp(`^${name}$`) }).first();
const message = async () => (await tid('status-bar-message').textContent()).trim();
const menuText = () => tid('files-context-menu').textContent();

try {
  const stubbed = await app.evaluate(({ dialog, shell }, { root, trash }) => {
    const nodeFs = process.mainModule.require('fs');
    const nodePath = process.mainModule.require('path');
    global.__filesTest = { picks: [root], trashed: [], opened: [] };
    dialog.showOpenDialog = async () => { const pick = global.__filesTest.picks.shift(); return pick ? { canceled: false, filePaths: [pick] } : { canceled: true, filePaths: [] }; };
    shell.trashItem = async (absolute) => { global.__filesTest.trashed.push(absolute); nodeFs.renameSync(absolute, nodePath.join(trash, `${global.__filesTest.trashed.length}-${nodePath.basename(absolute)}`)); };
    shell.openPath = async (absolute) => { global.__filesTest.opened.push(absolute); return ''; };
    shell.showItemInFolder = (absolute) => { global.__filesTest.opened.push(absolute); };
    return shell.trashItem.toString().includes('__filesTest') && shell.showItemInFolder.toString().includes('__filesTest');
  }, { root: ROOT, trash: TRASH });
  check('the folder picker, the trash and Reveal are stand-ins for this run', stubbed === true);
  if (!stubbed) throw new Error('the trash could not be replaced: stopping before anything could reach the real Trash');

  // --- show Files over the mixed folder ------------------------------------------------------------------
  await page.locator('[data-testid="documents-header"] button[aria-label="Menu"]').click();
  await tid('view-menu').hover();
  await tid('view-menu-files').click();
  await tid('storage-folder-choose').click();
  await tid('storage-folder-preview').waitFor({ timeout: 5000 });
  await tid('storage-folder-open').click();
  await tid('files-section').waitFor({ timeout: 8000 });
  // (this run is about the dotfiles too: hidden files are off by default - the Files menu's "Show hidden files" turns them on)
  await page.locator('[data-testid="files-header"] button[aria-label="Menu"]').click();
  await tid('files-show-hidden').click();
  await waitFor(async () => (await rows()).length >= 10);

  // --- the listing: every file, with its type's icon -------------------------------------------------------
  let listed = await rows();
  const typeOf = Object.fromEntries(listed.map((r) => [r.path, r.type]));
  const WANT = { '.DS_Store': 'data', '.env.example': 'data', '.gitignore': 'data', 'archive.tar': 'archive', 'Makefile': 'code', 'README.md': 'markdown', 'bundle.zip': 'archive', 'data.json': 'data', 'logo.png': 'image', 'manual.pdf': 'pdf', 'notes.txt': 'text', 'script.py': 'code' };
  check('the top level lists every file of any type, dotfiles too (hidden files are shown: .DS_Store with them), each with its kind', JSON.stringify(Object.keys(typeOf).sort()) === JSON.stringify(Object.keys(WANT).sort()) && Object.entries(WANT).every(([p, t]) => typeOf[p] === t), JSON.stringify(typeOf));
  check('every row has a file-type icon (an svg of the shared icon set) that names its type', listed.every((r) => r.icon && !!r.iconTitle) && listed.find((r) => r.path === 'manual.pdf').iconTitle === 'PDF document' && listed.find((r) => r.path === 'logo.png').iconTitle === 'Image', JSON.stringify(listed));
  const icons = await page.evaluate(() => Object.fromEntries(Array.from(document.querySelectorAll('[data-testid="files-file"]')).map((r) => [r.dataset.fileType, r.querySelector('[data-testid="files-file-icon"] svg').innerHTML])));
  check('the kinds have different icons (markdown, text, code, data, image, pdf, archive)', new Set(Object.values(icons)).size === Object.keys(icons).length && Object.keys(icons).length === 7, Object.keys(icons).join(','));
  const folderRows = await page.evaluate(() => Array.from(document.querySelectorAll('[data-testid="files-folder"]')).map((f) => f.textContent.trim()));
  // ("Show hidden files" is on in this run: what an explorer hides is listed too, marked hidden - closed, nothing inside it read)
  const hiddenRows = await page.evaluate(() => Array.from(document.querySelectorAll('[data-testid="files-tree"] [data-hidden="true"]')).map((el) => el.getAttribute('data-key')).sort());
  check('with hidden files shown, what an explorer hides is listed too - .git, node_modules, .DS_Store - marked hidden; a folder row is its name alone (no file count)', JSON.stringify(folderRows) === JSON.stringify(['.git', 'Docs', 'node_modules'])
    && JSON.stringify(hiddenRows) === JSON.stringify(['file:.DS_Store', 'file:.env.example', 'file:.gitignore', 'folder:.git', 'folder:node_modules']) && !listed.some((r) => /node_modules\/|\.git\//.test(r.path)), `${JSON.stringify(folderRows)} ${JSON.stringify(hiddenRows)}`);
  // ...and not without it: the menu's row is switched off and on again
  const toggleHidden = async () => { await page.locator('[data-testid="files-header"] button[aria-label="Menu"]').click(); await tid('files-show-hidden').click(); };
  await toggleHidden();
  const plainRows = await waitFor(async () => { const now = await page.evaluate(() => Array.from(document.querySelectorAll('[data-testid="files-tree"] [data-key]')).map((el) => el.getAttribute('data-key'))); return now.some((k) => /^(file|folder):\./.test(k)) || now.includes('folder:node_modules') ? null : now; });
  check('hidden files off: no dot name, no node_modules in the tree', Array.isArray(plainRows) && plainRows.includes('folder:Docs') && plainRows.includes('file:README.md'), JSON.stringify(plainRows));
  await toggleHidden();
  check('...on again: they are back', (await waitFor(async () => (await page.evaluate(() => !!document.querySelector('[data-key="folder:.git"]') && !!document.querySelector('[data-key="file:.DS_Store"]'))))) === true);
  await folder('Docs').click();
  listed = await rows();
  check('a folder lists its files of every type', listed.some((r) => r.path === 'Docs/guide.md' && r.type === 'markdown') && listed.some((r) => r.path === 'Docs/diagram.png' && r.type === 'image'), JSON.stringify(listed.map((r) => r.path)));
  const look = await page.evaluate(() => {
    const of = (rel) => { const row = document.querySelector(`[data-file-path="${rel}"]`); const label = row.querySelector('span.truncate'); const icon = row.querySelector('svg'); return { color: getComputedStyle(label).color, icon: getComputedStyle(icon).color, opacity: getComputedStyle(row.closest('.sc-row')).opacity, cursor: getComputedStyle(row.closest('.sc-row')).cursor }; };
    return { md: of('README.md'), png: of('logo.png'), txt: of('notes.txt') };
  });
  check('a file that is not Markdown is a row like any other: the same text and icon colours, not greyed out', JSON.stringify(look.png) === JSON.stringify(look.md) && JSON.stringify(look.txt) === JSON.stringify(look.md) && look.png.opacity === '1', JSON.stringify(look));

  // --- Markdown first: opens and saves as ever -----------------------------------------------------------------
  await fileRow('README.md').click();
  check('a Markdown file opens with its text', (await waitFor(async () => (await editorValue()) === '# Mixed library\n')) === true, await editorValue());
  await page.evaluate(() => { const s = document.querySelector('[data-testid="documents-pane-left"] .sc-editor-cm').editorSurface; s.focus(); const end = s.value.length; s.setSelectionRange(end, end); });
  await page.keyboard.insertText('typed\n');
  check('...and an edit is saved to it', (await waitFor(() => bytes('README.md').toString() === '# Mixed library\ntyped\n')) === true, bytes('README.md').toString());
  await waitFor(async () => (await page.locator('[data-testid="tab-modified"]').count()) === 0);   // (saved: the tab's "M" has gone)
  const stripBefore = await stripText();

  // --- a click on any other file: a message, nothing opened, nothing written -------------------------------------
  for (const [rel, wanted] of [['archive.tar', "Opening .tar files isn't supported yet"], ['bundle.zip', "Opening .zip files isn't supported yet"]]) {
    await fileRow(rel).click();
    const said = await waitFor(async () => ((await message()) === wanted ? wanted : null), 4000);
    check(`clicking ${rel}: the status bar says "${wanted}"`, said === wanted, await message());
  }
  const action = tid('status-bar-message-action');
  check('...with a Reveal action beside it (a labelled button in the status bar)', (await action.count()) === 1 && /Reveal in Finder|Show in Files|Show in Explorer/.test(await action.textContent()) && await action.evaluate((b) => b.tagName === 'BUTTON' && !!b.closest('[data-testid="app-status-bar"]')));
  check('the message is not a dialog: nothing blocks the page', (await page.locator('[role="dialog"], [role="alertdialog"]').count()) === 0);
  await sleep(1500);   // past any autosave
  check('nothing was opened: the same tabs, the editor still shows the Markdown file', (await stripText()) === stripBefore && (await editorValue()) === '# Mixed library\ntyped\n' && !/archive\.tar|bundle\.zip/.test(await stripText()), await stripText());
  check('nothing was written: every clicked file has its bytes', ['archive.tar', 'bundle.zip'].every((rel) => same(rel)));
  check('the selection moved to the clicked row (it is a row like any other)', (await page.evaluate(() => document.querySelector('[data-file-path="bundle.zip"]').dataset.selected)) === 'true');
  await action.click();
  check('the Reveal action shows that file in the file manager (the stand-in)', (await waitFor(async () => (await app.evaluate(() => global.__filesTest.opened)).some((p) => p.endsWith('bundle.zip')))) === true, JSON.stringify(await app.evaluate(() => global.__filesTest.opened)));
  // the keyboard: Enter on a selected binary row says the same
  await fileRow('bundle.zip').click();
  await waitFor(async () => (await message()) === "Opening .zip files isn't supported yet");
  await tid('files-tree').focus();
  await page.keyboard.press('ArrowUp');
  const keyed = await page.evaluate(() => document.querySelector('[data-testid="files-file"][data-selected="true"]')?.dataset.filePath);
  await page.keyboard.press('Enter');
  check('the keyboard does the same: Arrow Up to the row above, Enter says that file is not opened', keyed === 'archive.tar' && (await waitFor(async () => (await message()) === "Opening .tar files isn't supported yet")) === true && (await stripText()) === stripBefore && same('archive.tar'), `${keyed}: ${await message()}`);
  check('the message is announced to a screen reader (a polite status region)', await tid('status-bar-message').evaluate((el) => { const live = el.closest('[aria-live], [role="status"]'); return !!live; }));

  // --- its menu: the file-system actions -----------------------------------------------------------------------
  await fileRow('logo.png').click({ button: 'right' });
  await tid('files-context-menu').waitFor({ timeout: 4000 });
  let menu = await menuText();
  check('an image\'s menu: Open in Right Side, Duplicate, Move to Folder, Rename, Reveal, Delete File - no Preview', /Open in Right Side/.test(menu) && /Duplicate/.test(menu) && /Move to Folder/.test(menu) && /Rename/.test(menu) && /Reveal in Finder|Show in Files|Show in Explorer/.test(menu) && /Delete File/.test(menu) && !/Preview/.test(menu), menu);
  await page.keyboard.press('Escape');
  await fileRow('bundle.zip').click({ button: 'right' });
  await tid('files-context-menu').waitFor({ timeout: 4000 });
  menu = await menuText();
  check('a binary file\'s menu: the file-system actions - no Open in a side, no Preview', /Duplicate/.test(menu) && /Move to Folder/.test(menu) && /Rename/.test(menu) && /Delete File/.test(menu) && !/Open in|Preview/.test(menu), menu);
  await page.keyboard.press('Escape');
  await fileRow('logo.png').click({ button: 'right' });
  await tid('files-context-menu').waitFor({ timeout: 4000 });
  // Rename
  await tid('files-rename').click();
  const input = page.locator('[data-testid="files-section"] input[type="text"]').first();
  await input.waitFor({ timeout: 4000 });
  check('Rename shows the whole name, extension included', (await input.inputValue()) === 'logo.png');
  await input.fill('mark.png');
  await input.press('Enter');
  check('Rename renames the file on disk as typed, its bytes the same', (await waitFor(() => exists('mark.png') && !exists('logo.png'))) === true && bytes('mark.png').equals(PNG));
  await waitFor(async () => (await fileRow('mark.png').count()) === 1);
  await fileRow('mark.png').click({ button: 'right' });
  await tid('files-rename').click();
  await input.waitFor({ timeout: 4000 });
  await input.fill('mark');
  await input.press('Enter');
  check('...a name without an extension stays as typed (no .md is added to a non-Markdown file)', (await waitFor(() => exists('mark') && !exists('mark.png') && !exists('mark.md'))) === true && bytes('mark').equals(PNG));
  await waitFor(async () => (await fileRow('mark').count()) === 1);
  await fileRow('mark').click({ button: 'right' });
  await tid('files-rename').click();
  await input.waitFor({ timeout: 4000 });
  await input.fill('logo.png');
  await input.press('Enter');
  await waitFor(() => exists('logo.png'));
  // Move to Folder
  await waitFor(async () => (await fileRow('manual.pdf').count()) === 1);
  await fileRow('manual.pdf').click({ button: 'right' });
  await tid('files-context-menu').waitFor({ timeout: 4000 });
  await tid('files-move-to-folder').hover();
  await page.locator('[data-testid="files-move-to-folder-submenu"] button', { hasText: 'Docs' }).first().click();
  check('Move to Folder moves a PDF on disk, its bytes the same', (await waitFor(() => exists('Docs', 'manual.pdf') && !exists('manual.pdf'))) === true && bytes('Docs', 'manual.pdf').equals(PDF));
  check('...and it is listed in that folder (the folder row shows no count)', (await waitFor(async () => (await fileRow('Docs/manual.pdf').count()) === 1)) === true && (await folder('Docs').textContent()).trim() === 'Docs');
  // Duplicate
  await fileRow('data.json').click({ button: 'right' });
  await tid('files-duplicate').click();
  check('Duplicate copies a JSON file beside it, byte for byte (nothing reformatted)', (await waitFor(() => exists('data (Copy).json'))) === true && bytes('data (Copy).json').equals(Buffer.from(JSON_TEXT)) && same('data.json'));
  await sleep(600);
  check('...and opens nothing', (await stripText()) === stripBefore, await stripText());
  await fileRow('bundle.zip').click({ button: 'right' });
  await tid('files-duplicate').click();
  check('Duplicate copies a binary file too', (await waitFor(() => exists('bundle (Copy).zip'))) === true && bytes('bundle (Copy).zip').equals(ZIP));
  // Delete -> the trash
  await waitFor(async () => (await fileRow('data (Copy).json').count()) === 1);
  await fileRow('data (Copy).json').click({ button: 'right' });
  await tid('files-delete').click();
  await page.locator('button', { hasText: 'Move to Trash' }).click();
  const trashed = await waitFor(async () => { const t = await app.evaluate(() => global.__filesTest.trashed); return t.length ? t : null; });
  check('Delete File moves a non-Markdown file to the trash (the stand-in), not unlinked', !!trashed && trashed.length === 1 && trashed[0] === path.join(ROOT, 'data (Copy).json') && !exists('data (Copy).json') && fs.readFileSync(path.join(TRASH, '1-data (Copy).json')).equals(Buffer.from(JSON_TEXT)), JSON.stringify(trashed));
  check('...and its row goes', (await waitFor(async () => (await fileRow('data (Copy).json').count()) === 0)) === true);

  // --- drag and drop: any file onto a folder ------------------------------------------------------------------------
  await sleep(700);   // (the confirmation has closed)
  await page.mouse.click(900, 400);
  // (the first top-level row, right under the folder: both ends of the drag are in view in the short list)
  // (the drag is delivered as the browser's own drag events on the row and on the folder: a pointer-driven drag
  // over this short, scrolled list does not land reliably in the test window; the nested-folders test drags by pointer)
  const dropped = await page.evaluate(async () => {
    const row = Array.from(document.querySelectorAll('[data-testid="files-section"] .sc-row')).find((r) => r.querySelector('[data-file-path=".env.example"]'));
    const target = Array.from(document.querySelectorAll('[data-testid="files-folder"]')).find((f) => f.textContent.trim() === 'Docs');
    const data = new DataTransfer();
    const fire = (el, type) => el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: data }));
    const wait = () => new Promise((r) => setTimeout(r, 120));
    const started = fire(row, 'dragstart'); await wait();
    const over = fire(target, 'dragover'); await wait();
    const highlighted = /bg-os-blue\/20/.test(target.className);
    fire(target, 'drop'); fire(row, 'dragend');
    return { draggable: row.getAttribute('draggable'), started, accepted: !over, highlighted, types: Array.from(data.types) };
  });
  check('a non-Markdown row is draggable and a folder accepts it (the drop target lights up)', dropped.draggable === 'true' && dropped.accepted && dropped.highlighted && dropped.types.length === 1, JSON.stringify(dropped));
  check('dropping a dotfile on a folder moves it on disk, its bytes the same', (await waitFor(() => exists('Docs', '.env.example') && !exists('.env.example'))) === true && bytes('Docs', '.env.example').equals(FIXTURE['.env.example']), await message());

  // --- an outside change of a file that is not open: the tree follows, no M, no message -----------------------------
  await sleep(1300);
  await fsp.writeFile(path.join(ROOT, 'fresh.csv'), 'a,b\n1,2\n');
  check('a file another app creates appears in the tree (any type)', (await waitFor(async () => (await fileRow('fresh.csv').count()) === 1)) === true);
  await fsp.writeFile(path.join(ROOT, 'script.py'), 'print("changed outside")\n');
  await sleep(1800);
  check('a non-Markdown file changed outside gets the "M" marker ("Changed outside Jacarium") and reloads nothing', (await fileRow('script.py').locator('[data-testid="files-modified"][data-change="outside"]').count()) === 1 && (await editorValue()) === '# Mixed library\ntyped\n');

  // --- at the end: what was never acted on is byte-for-byte what it was ----------------------------------------------
  check('untouched files are unchanged: the image, the archive, the dotfiles, the Makefile, the nested image', ['logo.png', 'bundle.zip', '.gitignore', 'notes.txt', 'Makefile', 'Docs/diagram.png', 'data.json'].every((rel) => same(rel)));
  check('the hidden folders were never touched', same('.git/config') && same('.git/notes.md') && same('node_modules/pkg/index.js') && same('.DS_Store'));
  check('the Markdown file kept working throughout', (await editorValue()) === '# Mixed library\ntyped\n' && /README\.md/.test(await stripText()));
} catch (error) {
  failed += 1;
  console.log(`FAIL: the test threw - ${error && error.stack}`);
  try { await page.screenshot({ path: path.join(os.tmpdir(), 'jacarium-files-types-failure.png') }); console.log(`(screenshot: ${path.join(os.tmpdir(), 'jacarium-files-types-failure.png')})`); } catch { /* no window */ }
} finally {
  await close();
  await cleanup();
}

console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
