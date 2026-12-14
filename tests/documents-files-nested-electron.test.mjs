/**
 * Nested folders in the FILES section, in the REAL Electron app
 * (tests/helpers/electron-app.mjs; a temp folder; the folder picker and the
 * trash are stand-ins in the app's main process - nothing of the user's is
 * touched, see tests/documents-files-electron.test.mjs).
 *
 * The fixture is four levels deep: Alpha/Beta/Gamma/Delta/deep.md.
 *
 * What this proves:
 *   - the tree shows nested folders level by level, each with the count of
 *     the files below it, and renders a level only once its folder is
 *     opened (lazy);
 *   - a deep file's tab carries its full relative folder path;
 *   - an edit made by another app four levels down is picked up (the open
 *     file reloads, the status bar says so);
 *   - New Folder inside a nested folder; Rename of a nested folder;
 *   - Move to Folder offers every level and the top level; a file moves down
 *     four levels and back up to the top;
 *   - drag and drop of a file onto a nested folder moves it there;
 *   - renaming a PARENT folder while a nested file is open: the tab follows
 *     to the new path and the next save lands there;
 *   - deleting a folder that holds the open file: what was typed is saved
 *     first, the folder goes to the trash (with that text), the tab is KEPT
 *     and marked unavailable, the notice says where the file went - and
 *     "Keep mine" writes it back.
 *
 * SKIPs (exit 0) when the app cannot be launched.
 * Run: node tests/documents-files-nested-electron.test.mjs
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { launchElectronApp, sleep } from './helpers/electron-app.mjs';

let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail ? ' | ' + String(detail).slice(0, 500) : ''}`); if (!ok) failed++; };

const WORK = await fsp.realpath(await fsp.mkdtemp(path.join(os.tmpdir(), 'jacarium-files-nested-')));
const ROOT = path.join(WORK, 'Nested library');
const TRASH = path.join(WORK, 'trash');
await fsp.mkdir(path.join(ROOT, 'Alpha', 'Beta', 'Gamma', 'Delta'), { recursive: true });
await fsp.mkdir(path.join(ROOT, 'Other'));
await fsp.mkdir(TRASH);
await fsp.writeFile(path.join(ROOT, 'Alpha', 'Beta', 'Gamma', 'Delta', 'deep.md'), '# Deep\n');
await fsp.writeFile(path.join(ROOT, 'Alpha', 'Beta', 'mid.md'), '# Mid\n');
await fsp.writeFile(path.join(ROOT, 'Alpha', 'top.md'), '# Top\n');
await fsp.writeFile(path.join(ROOT, 'root.md'), '# Root\n');
const cleanup = () => fsp.rm(WORK, { recursive: true, force: true });   // this test's own temp directory

const launched = await launchElectronApp({ profilePrefix: 'electron-files-nested-' });
if (launched.skip) { console.log(`SKIP: ${launched.skip}`); await cleanup(); process.exit(0); }
const { app, page, close } = launched;

const disk = (...segments) => fs.readFileSync(path.join(ROOT, ...segments), 'utf8');
const exists = (...segments) => fs.existsSync(path.join(ROOT, ...segments));
const tid = (id) => page.locator(`[data-testid="${id}"]`);
const waitFor = async (fn, ms = 8000, step = 150) => { const end = Date.now() + ms; let last; while (Date.now() < end) { last = await fn(); if (last) return last; await sleep(step); } return last; };
const editorValue = () => page.evaluate(() => { const el = document.querySelector('[data-testid="documents-pane-left"] .sc-editor-cm'); return el && el.editorSurface ? el.editorSurface.value : null; });
const typeAtEnd = async (text) => {
  await page.evaluate(() => { const s = document.querySelector('[data-testid="documents-pane-left"] .sc-editor-cm').editorSurface; s.focus(); const end = s.value.length; s.setSelectionRange(end, end); });
  await page.keyboard.insertText(text);
};
const folder = (name) => page.locator('[data-testid="files-folder"]').filter({ hasText: new RegExp(`^${name}$`) }).first();
const folders = () => page.evaluate(() => Array.from(document.querySelectorAll('[data-testid="files-folder"]')).map((f) => ({ text: f.textContent.trim(), depth: Number(f.dataset.depth || 0) })));
const fileRow = (name) => page.locator('[data-testid="files-section"] .sc-row', { hasText: name }).first();
const tabFolder = () => page.evaluate(() => { const el = document.querySelector('[data-testid="documents-pane-left"] [data-tab-library="fs"]'); return el ? { title: el.getAttribute('title'), shown: el.textContent } : null; });
const sectionText = () => page.evaluate(() => document.querySelector('[data-testid="files-section"]').textContent);

try {
  const stubbed = await app.evaluate(({ dialog, shell }, { root, trash }) => {
    const nodeFs = process.mainModule.require('fs');
    const nodePath = process.mainModule.require('path');
    global.__filesTest = { picks: [root], trashed: [] };
    dialog.showOpenDialog = async () => { const pick = global.__filesTest.picks.shift(); return pick ? { canceled: false, filePaths: [pick] } : { canceled: true, filePaths: [] }; };
    shell.trashItem = async (absolute) => { global.__filesTest.trashed.push(absolute); nodeFs.renameSync(absolute, nodePath.join(trash, `${global.__filesTest.trashed.length}-${nodePath.basename(absolute)}`)); };
    shell.openPath = async () => '';
    shell.showItemInFolder = () => {};
    return shell.trashItem.toString().includes('__filesTest');
  }, { root: ROOT, trash: TRASH });
  check('the folder picker and the trash are stand-ins for this run', stubbed === true);
  if (!stubbed) throw new Error('the trash could not be replaced: stopping before anything could reach the real Trash');

  // --- show Files over the nested folder --------------------------------------------------------------
  await page.locator('[data-testid="documents-header"] button[aria-label="Menu"]').click();
  await tid('view-menu').hover();
  await tid('view-menu-files').click();
  await tid('storage-folder-choose').click();
  await tid('storage-folder-preview').waitFor({ timeout: 5000 });
  await tid('storage-folder-open').click();
  await tid('files-section').waitFor({ timeout: 8000 });

  // --- the tree, level by level --------------------------------------------------------------------------
  let tree = await folders();
  check('the top level: Alpha and Other, names only (no file counts); nothing deeper is rendered yet', JSON.stringify(tree) === JSON.stringify([{ text: 'Alpha', depth: 0 }, { text: 'Other', depth: 0 }]) && !/Beta|deep\.md|top\.md/.test(await sectionText()) && /root\.md/.test(await sectionText()), JSON.stringify(tree));
  await folder('Alpha').click();
  tree = await folders();
  check('opening Alpha shows Beta one level in, and Alpha\'s own file', tree.some((f) => f.text === 'Beta' && f.depth === 1) && /top\.md/.test(await sectionText()) && !/Gamma|mid\.md/.test(await sectionText()), JSON.stringify(tree));
  await folder('Beta').click();
  await folder('Gamma').click();
  await folder('Delta').click();
  tree = await folders();
  check('four levels open one by one: Beta, Gamma, Delta', ['Beta:1', 'Gamma:2', 'Delta:3'].every((want) => tree.some((f) => `${f.text}:${f.depth}` === want)) && /deep\.md/.test(await sectionText()) && /mid\.md/.test(await sectionText()), JSON.stringify(tree));
  const indent = await page.evaluate(() => Array.from(document.querySelectorAll('[data-testid="files-folder"]')).filter((f) => /^(Alpha|Beta|Gamma|Delta)$/.test(f.textContent.trim())).map((f) => f.querySelector('button').getBoundingClientRect().left));
  check('each level is indented further than its parent', indent.length === 4 && indent[0] < indent[1] && indent[1] < indent[2] && indent[2] < indent[3], JSON.stringify(indent));

  // --- Find in Files: "Search in" lists All Files and the TOP-LEVEL folders only ---------------------------------
  {
    const LONG = 'A top-level folder with a very long name that would never fit in a dropdown as it is written';
    await fsp.mkdir(path.join(ROOT, LONG));
    await fsp.writeFile(path.join(ROOT, LONG, 'long.md'), 'needle in the long folder\n');
    await fsp.writeFile(path.join(ROOT, 'Other', 'other.md'), 'needle outside Alpha\n');
    await waitFor(async () => (await page.locator('[data-testid="files-folder"]').count()) >= 6);
    await sleep(700);
    // a folder row is its icon and its name - no file count - so a long name has the row's whole width
    const longRow = await page.evaluate((name) => {
      // (the name is a NameText: its tooltip is the full name; shortened in the middle - Settings > Editor, the default -
      // the part that is cut is its head, and the element still ends at the row's right edge)
      const header = Array.from(document.querySelectorAll('[data-testid="files-folder"]')).find((x) => x.querySelector('[data-fit-name]')?.getAttribute('title') === name);
      const label = header.querySelector('[data-fit-name]'); const cut = label.querySelector('[data-fit-part]') || label; const hr = header.getBoundingClientRect(); const lr = label.getBoundingClientRect();
      return { counts: document.querySelectorAll('[data-testid="files-folder"] span.text-xs').length, digits: Array.from(document.querySelectorAll('[data-testid="files-folder"]')).filter((x) => /\d$/.test(x.textContent.trim())).length, truncated: cut.scrollWidth > cut.clientWidth, gap: Math.round(hr.right - lr.right), overflow: header.scrollWidth - header.clientWidth, section: document.querySelector('[data-testid="files-section"]').scrollWidth - document.querySelector('[data-testid="files-section"]').clientWidth };
    }, LONG);
    check('no folder row shows a file count; a long folder name is truncated at the row\'s right edge (it uses the space the count had), nothing overflows', longRow.counts === 0 && longRow.digits === 0 && longRow.truncated && longRow.gap <= 16 && longRow.overflow <= 0 && longRow.section <= 0, JSON.stringify(longRow));
    const select = page.locator('[data-find-category="true"]');
    const findState = () => page.evaluate(() => ({ summary: document.querySelector('[data-find-summary="true"]')?.textContent || '', results: document.querySelector('[data-find-results="true"]')?.textContent || '', scope: document.querySelector('[data-find-category="true"]')?.value }));
    // opened from a NESTED folder's menu: the scope falls back to its top-level folder
    await folder('Gamma').click({ button: 'right' });
    await tid('files-context-menu').waitFor({ timeout: 4000 });
    await page.locator('[data-testid="files-context-menu"] [role="menuitem"]', { hasText: 'Find in Files' }).click();
    await select.waitFor({ timeout: 5000 });
    const group = await page.evaluate(() => { const g = document.querySelector('[data-find-category="true"] optgroup[label="Files"]'); return g ? Array.from(g.querySelectorAll('option')).map((o) => ({ value: o.value, text: o.textContent.trim(), title: o.getAttribute('title') })) : null; });
    check('the Files group of "Search in": All Files, then only the top-level folders, alphabetical - no nested folder, no file', !!group && group[0].value === 'Files' && group[0].text === 'All Files' && JSON.stringify(group.slice(1).map((o) => o.value)) === JSON.stringify([`Files/${LONG}`, 'Files/Alpha', 'Files/Other']) && !group.some((o) => /Beta|Gamma|Delta|\.md/.test(o.value)), JSON.stringify(group));
    check('a scope that points at a nested folder falls back to its top-level folder, without an error', (await findState()).scope === 'Files/Alpha', JSON.stringify(await findState()));
    const longOption = group.find((o) => o.value === `Files/${LONG}`);
    const fit = await page.evaluate(() => { const sel = document.querySelector('[data-find-category="true"]'); const win = document.querySelector('[data-find-in-files="true"]'); const r = sel.getBoundingClientRect(); const w = win.getBoundingClientRect(); return { width: Math.round(r.width), inside: r.left >= w.left - 0.5 && r.right <= w.right + 0.5, overflow: win.scrollWidth - win.clientWidth }; });
    check('a long folder name is shortened in the middle (the full name is its tooltip) and the dropdown stays within its width', !!longOption && longOption.text.includes('…') && longOption.text.length <= 36 && longOption.title === LONG && fit.width <= 261 && fit.inside && fit.overflow <= 1, `${JSON.stringify(longOption)} ${JSON.stringify(fit)}`);
    await page.locator('[data-find-in-files="true"] input[type="text"]').first().fill('Deep');
    const inAlpha = await waitFor(async () => { const f = await findState(); return /^1 match in 1 file/.test(f.summary) && /deep\.md/.test(f.results) ? f : null; });
    check('a top-level folder\'s scope finds a match four levels down inside it', !!inAlpha, JSON.stringify(await findState()));
    await page.locator('[data-find-in-files="true"] input[type="text"]').first().fill('needle');
    check('...and nothing outside it (the matches in Other and in the long folder are not found)', (await waitFor(async () => /^No matches/.test((await findState()).summary))) === true, JSON.stringify(await findState()));
    await select.selectOption('Files/Other');
    check('scoped to another top-level folder: that folder\'s match only', (await waitFor(async () => { const f = await findState(); return /^1 match in 1 file/.test(f.summary) && /other\.md/.test(f.results); })) === true, JSON.stringify(await findState()));
    await select.selectOption('Files');
    check('All Files: both', (await waitFor(async () => /^2 matches in 2 files/.test((await findState()).summary))) === true, JSON.stringify(await findState()));
    await page.keyboard.press('Escape');
    await sleep(300);
    await fsp.rm(path.join(ROOT, LONG), { recursive: true, force: true });   // the test's own files
    await fsp.unlink(path.join(ROOT, 'Other', 'other.md'));
    await waitFor(async () => (await page.locator('[data-testid="files-folder"]').count()) === 5 && !/other\.md/.test(await sectionText()));
  }

  // --- a deep file: its tab, an outside edit ---------------------------------------------------------------
  await fileRow('deep.md').click();
  check('the deep file opens', (await waitFor(async () => (await editorValue()) === '# Deep\n')) === true, await editorValue());
  let tab = await tabFolder();
  check('its tab carries the full relative folder path', !!tab && tab.title === 'Alpha/Beta/Gamma/Delta/', JSON.stringify(tab));
  await fsp.writeFile(path.join(ROOT, 'Alpha', 'Beta', 'Gamma', 'Delta', 'deep.md'), '# Deep\nedited outside, four levels down\n');
  check('an outside edit four levels down reloads the open file', (await waitFor(async () => (await editorValue()) === '# Deep\nedited outside, four levels down\n')) === true, await editorValue());
  check('...and the status bar says so', /1 file changed outside Jacarium · reloaded/.test(await waitFor(async () => (await tid('status-bar-message').textContent()).trim() || null)));

  // --- New Folder inside a nested folder ---------------------------------------------------------------------
  await folder('Gamma').click({ button: 'right' });
  await tid('files-context-menu').waitFor({ timeout: 4000 });
  await page.locator('[data-testid="files-context-menu"] [role="menuitem"]', { hasText: 'New Folder' }).click();
  const newFolderInput = page.locator('[data-testid="files-folder"] input[type="text"]').first();
  await newFolderInput.waitFor({ timeout: 4000 });
  await newFolderInput.fill('Epsilon');
  await newFolderInput.press('Enter');
  check('New Folder inside Alpha/Beta/Gamma creates it there', (await waitFor(async () => exists('Alpha', 'Beta', 'Gamma', 'Epsilon') && (await folder('Epsilon').count()) === 1)) === true);

  // --- Move to Folder: every level, down and up ----------------------------------------------------------------
  await fileRow('root.md').click({ button: 'right' });
  await tid('files-context-menu').waitFor({ timeout: 4000 });
  await tid('files-move-to-folder').hover();
  await tid('files-move-to-folder-submenu').waitFor({ timeout: 4000 });
  const targets = await page.evaluate(() => Array.from(document.querySelectorAll('[data-testid="files-move-to-folder-submenu"] [role="menuitem"]')).map((b) => b.getAttribute('title') || b.textContent.trim()));
  check('Move to Folder offers every level (and not the folder the file is in)', ['Alpha', 'Alpha/Beta', 'Alpha/Beta/Gamma', 'Alpha/Beta/Gamma/Delta', 'Alpha/Beta/Gamma/Epsilon', 'Other'].every((t) => targets.includes(t)) && !targets.includes('Top level'), JSON.stringify(targets));
  await page.locator('[data-testid="files-move-to-folder-submenu"] [role="menuitem"][title="Alpha/Beta/Gamma/Epsilon"]').click();
  check('a file moves down four levels', (await waitFor(() => exists('Alpha', 'Beta', 'Gamma', 'Epsilon', 'root.md') && !exists('root.md'))) === true);
  await folder('Epsilon').click();
  await fileRow('root.md').click({ button: 'right' });
  await tid('files-context-menu').waitFor({ timeout: 4000 });
  await tid('files-move-to-folder').hover();
  await page.locator('[data-testid="files-move-to-folder-submenu"] [role="menuitem"]', { hasText: 'Top level' }).click();
  check('...and back up to the top level', (await waitFor(() => exists('root.md') && !exists('Alpha', 'Beta', 'Gamma', 'Epsilon', 'root.md'))) === true);

  // --- drag and drop onto a nested folder ------------------------------------------------------------------------
  await fileRow('top.md').dragTo(folder('Delta'));
  check('dragging a file onto a nested folder moves it there', (await waitFor(() => exists('Alpha', 'Beta', 'Gamma', 'Delta', 'top.md') && !exists('Alpha', 'top.md'))) === true, fs.readdirSync(path.join(ROOT, 'Alpha')).join(','));
  check('...and the folder rows still show names only (no counts)', (await folders()).every((f) => !/\d$/.test(f.text)) && (await folders()).some((f) => f.text === 'Delta'), JSON.stringify(await folders()));

  // --- rename a nested folder, then a parent, with the deep file open ----------------------------------------------
  await folder('Gamma').click({ button: 'right' });
  await tid('files-rename-folder').click();
  let input = page.locator('[data-testid="files-section"] input[type="text"]').first();
  await input.waitFor({ timeout: 4000 });
  await input.fill('Gamma two');
  await input.press('Enter');
  check('renaming a nested folder renames it on disk', (await waitFor(() => exists('Alpha', 'Beta', 'Gamma two', 'Delta', 'deep.md') && !exists('Alpha', 'Beta', 'Gamma'))) === true);
  check('...and the open file\'s tab follows to the new path', (await waitFor(async () => (await tabFolder())?.title === 'Alpha/Beta/Gamma two/Delta/')) === true, JSON.stringify(await tabFolder()));
  await folder('Alpha').click({ button: 'right' });
  await tid('files-rename-folder').click();
  input = page.locator('[data-testid="files-section"] input[type="text"]').first();
  await input.waitFor({ timeout: 4000 });
  await input.fill('Alpha renamed');
  await input.press('Enter');
  check('renaming a PARENT folder while a nested file is open: the tab shows the new path', (await waitFor(async () => (await tabFolder())?.title === 'Alpha renamed/Beta/Gamma two/Delta/')) === true && exists('Alpha renamed', 'Beta', 'Gamma two', 'Delta', 'deep.md'), JSON.stringify(await tabFolder()));
  check('...the file is still open with its text', (await editorValue()) === '# Deep\nedited outside, four levels down\n');
  await typeAtEnd('typed after the renames\n');
  check('...and the next save lands at the new path', (await waitFor(() => disk('Alpha renamed', 'Beta', 'Gamma two', 'Delta', 'deep.md').endsWith('typed after the renames\n'))) === true);
  check('no conflict was raised by the renames', (await tid('document-file-conflict').count()) === 0);

  // --- delete a folder that holds the open file ------------------------------------------------------------------------
  await typeAtEnd('typed just before the delete');
  // (the renamed folders start collapsed: open the way down to Beta)
  if ((await folder('Beta').count()) === 0) await folder('Alpha renamed').click();
  await folder('Beta').click({ button: 'right' });
  await tid('files-delete-folder').click();
  await page.locator('button', { hasText: 'Move to Trash' }).click();
  // (the open file has unsaved text: a file operation asks first - Save and continue)
  await tid('unsaved-save').waitFor({ timeout: 6000 });
  check('deleting a folder that holds a file with unsaved changes asks first, naming the file by its path', /deep\.md/.test(await tid('unsaved-files-names').textContent()) && (await tid('unsaved-files-body').getAttribute('data-operation')) === 'delete');
  await tid('unsaved-save').click();
  const trashed = await waitFor(async () => { const t = await app.evaluate(() => global.__filesTest.trashed); return t.length ? t : null; });
  check('Delete Folder moves the nested folder to the trash (the stand-in)', !!trashed && trashed[0] === path.join(ROOT, 'Alpha renamed', 'Beta') && !exists('Alpha renamed', 'Beta'), JSON.stringify(trashed));
  const inTrash = path.join(TRASH, '1-Beta', 'Gamma two', 'Delta', 'deep.md');
  check('what was typed was saved first: the copy in the trash has it', fs.existsSync(inTrash) && fs.readFileSync(inTrash, 'utf8').endsWith('typed just before the delete'), fs.existsSync(inTrash) ? fs.readFileSync(inTrash, 'utf8') : 'missing');
  const after = await waitFor(async () => page.evaluate(() => { const t = document.querySelector('[data-testid="documents-pane-left"] [data-tab-unavailable="true"]'); const banner = document.querySelector('[data-testid="document-file-conflict"]'); return t && banner ? { tab: t.textContent, title: t.getAttribute('title'), banner: banner.textContent } : null; }));
  check('the open file\'s tab is KEPT and marked unavailable; the notice says where the file went', !!after && /deep\.md/.test(after.tab) && /not available/i.test(after.tab + after.title) && /Moved to the trash/.test(after.banner), JSON.stringify(after));
  check('...and the editor still holds the text (nothing was lost silently)', (await editorValue()).endsWith('typed just before the delete'));
  await sleep(1500);
  check('the tab is still there after the tree refreshed', (await page.locator('[data-testid="documents-pane-left"] [data-tab-unavailable="true"]').count()) === 1);
  await tid('file-conflict-keep-mine').click();
  check('Keep mine writes the file back at its path (its folders are made again)', (await waitFor(() => exists('Alpha renamed', 'Beta', 'Gamma two', 'Delta', 'deep.md') && disk('Alpha renamed', 'Beta', 'Gamma two', 'Delta', 'deep.md').endsWith('typed just before the delete'))) === true);
  check('...and the tab is available again, the notice gone', (await waitFor(async () => (await page.locator('[data-testid="documents-pane-left"] [data-tab-unavailable="true"]').count()) === 0 && (await tid('document-file-conflict').count()) === 0)) === true);
} catch (error) {
  failed += 1;
  console.log(`FAIL: the test threw - ${error && error.stack}`);
  try { await page.screenshot({ path: path.join(os.tmpdir(), 'jacarium-files-nested-failure.png') }); console.log(`(screenshot: ${path.join(os.tmpdir(), 'jacarium-files-nested-failure.png')})`); } catch { /* no window */ }
} finally {
  await close();
  await cleanup();
}

console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
