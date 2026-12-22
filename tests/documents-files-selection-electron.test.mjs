#!/usr/bin/env node
/**
 * The FILES tree's selection, and where New File / New Folder create - in the
 * real desktop app, over a nested folder in a temp directory.
 *
 *   - one row is selected at a time: a click selects a folder (the shared
 *     selected-row look), a file, or the root (the path line, the empty area
 *     under the rows);
 *   - New File / New Folder from the section's menu and the + create inside
 *     the selected folder, beside the selected file, or at the top level for
 *     the root; the menu names the target; the target opens and the new item
 *     appears where it landed as an inline rename with its text selected
 *     ("Untitled.md", "New folder"); the item is on disk in the right place;
 *   - a folder's own menu (right-click) creates inside that folder;
 *   - the keyboard: Up / Down move the selection, Right / Left open and close
 *     a folder (and step in / out), Enter opens a file or toggles a folder;
 *   - the selection is kept across a reload.
 *
 * (The highlight's colours and contrast in the light, dark, custom and
 * high-contrast themes are measured in documents-files-theme-live.test.mjs.)
 *
 * SAFETY: only the temp directory this test creates is used; the native
 * folder picker, shell.trashItem, shell.openPath and shell.showItemInFolder
 * are replaced in the app's main process; the test stops if they cannot be.
 *
 * Run: node tests/documents-files-selection-electron.test.mjs
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { launchElectronApp, sleep } from './helpers/electron-app.mjs';

let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail ? ' | ' + String(detail).slice(0, 600) : ''}`); if (!ok) failed++; };

const WORK = await fsp.realpath(await fsp.mkdtemp(path.join(os.tmpdir(), 'jacarium-files-select-')));
const ROOT = path.join(WORK, 'Tree library');
const TRASH = path.join(WORK, 'trash');
await fsp.mkdir(path.join(ROOT, 'Alpha', 'Beta'), { recursive: true });
await fsp.mkdir(path.join(ROOT, 'Other'));
await fsp.mkdir(TRASH);
await fsp.writeFile(path.join(ROOT, 'Alpha', 'Beta', 'inner.md'), '# Inner\n');
await fsp.writeFile(path.join(ROOT, 'Alpha', 'a.md'), '# A\n');
await fsp.writeFile(path.join(ROOT, 'root.md'), '# Root\n');
const cleanup = () => fsp.rm(WORK, { recursive: true, force: true });   // this test's own temp directory

const launched = await launchElectronApp({ profilePrefix: 'electron-files-select-' });
if (launched.skip) { console.log(`SKIP: ${launched.skip}`); await cleanup(); process.exit(0); }
const { app, page, close } = launched;

const exists = (...segments) => fs.existsSync(path.join(ROOT, ...segments));
const tid = (id) => page.locator(`[data-testid="${id}"]`);
const waitFor = async (fn, ms = 8000, step = 150) => { const end = Date.now() + ms; let last; while (Date.now() < end) { last = await fn(); if (last) return last; await sleep(step); } return last; };
const editorValue = () => page.evaluate(() => { const el = document.querySelector('[data-testid="documents-pane-left"] .sc-editor-cm'); return el && el.editorSurface ? el.editorSurface.value : null; });
const stripText = () => page.evaluate(() => { const pane = document.querySelector('[data-testid="documents-pane-left"]'); const strip = pane && pane.firstElementChild; return strip ? strip.textContent : ''; });
const folder = (name) => page.locator('[data-testid="files-folder"]').filter({ hasText: new RegExp(`^${name}$`) }).first();
const fileRow = (rel) => page.locator(`[data-testid="files-section"] .sc-row:has([data-file-path="${rel}"])`).first();
/** What is selected: the keys of every selected row ('folder:Alpha', 'file:root.md', 'root'). */
const selected = () => page.evaluate(() => Array.from(document.querySelectorAll('[data-testid="files-section"] [data-selected="true"]')).map((el) => (el.dataset.testid === 'files-root' ? 'root' : el.dataset.key)));
const isSelected = async (key) => JSON.stringify(await selected()) === JSON.stringify([key]);
const keys = () => page.evaluate(() => Array.from(document.querySelectorAll('[data-testid="files-tree"] [data-key]')).map((el) => el.dataset.key));
const openMenu = async () => { await page.locator('[data-testid="files-header"] button[aria-label="Menu"]').click(); await page.locator('.sc-menu').first().waitFor({ timeout: 4000 }); };
const menuLabels = () => page.evaluate(() => Array.from(document.querySelectorAll('.sc-menu button')).map((b) => b.textContent.trim()));
const menuItem = (label) => page.locator('.sc-menu button', { hasText: label }).first();
/** The inline rename field of the tree (a new item being named where it landed). */
const inline = () => page.locator('[data-testid="files-tree"] input[type="text"]').first();
const inlineState = () => inline().evaluate((el) => ({ value: el.value, focused: document.activeElement === el, allSelected: el.selectionStart === 0 && el.selectionEnd === el.value.length, baseSelected: el.value.slice(el.selectionStart, el.selectionEnd) === el.value.replace(/\.[^.]+$/, ''), inFolder: el.closest('[data-testid="files-folder"]')?.dataset.key || null, path: el.closest('[data-file-path]')?.dataset.filePath || null }));
const press = async (key) => { await page.keyboard.press(key); await sleep(120); };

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

  await page.locator('[data-testid="documents-header"] button[aria-label="Menu"]').click();
  await tid('view-menu').hover();
  await tid('view-menu-files').click();
  await tid('storage-folder-choose').click();
  await tid('storage-folder-preview').waitFor({ timeout: 5000 });
  await tid('storage-folder-open').click();
  await tid('files-section').waitFor({ timeout: 8000 });
  await folder('Alpha').waitFor({ timeout: 8000 });

  // --- the selection ---------------------------------------------------------------------------------------
  check('nothing is selected at first', (await selected()).length === 0);
  await openMenu();
  let labels = await menuLabels();
  check('with nothing selected the menu says New File and New Folder (the top level)', labels.includes('New File') && labels.includes('New Folder'), labels.join(' | '));
  await page.keyboard.press('Escape');
  await page.mouse.click(900, 400);
  await folder('Alpha').click();
  check('a click selects a folder (and opens it): one selected row', (await isSelected('folder:Alpha')) && (await folder('Beta').count()) === 1, JSON.stringify(await selected()));
  await sleep(500);   // (the row's colour transition)
  const look = await page.evaluate(() => {
    const on = document.querySelector('[data-testid="files-folder"][data-selected="true"]'); const off = document.querySelector('[data-testid="files-folder"][data-selected="false"]');
    const s = (el) => { const c = getComputedStyle(el); return { bg: c.backgroundColor, bar: c.borderLeftColor, width: c.borderLeftWidth }; };
    return { on: s(on), off: s(off), current: on.getAttribute('aria-current') };
  });
  check('the selected folder has the selected row\'s accent bar and tint; another folder does not', parseFloat(look.on.width) > 3 && look.on.bar !== 'rgba(0, 0, 0, 0)' && look.on.bg !== 'rgba(0, 0, 0, 0)' && look.off.bar === 'rgba(0, 0, 0, 0)' && look.current === 'true', JSON.stringify(look));
  await folder('Beta').click();
  check('selecting another folder moves the selection (only one row at a time)', await isSelected('folder:Alpha/Beta'), JSON.stringify(await selected()));

  // --- New File with a nested folder selected ------------------------------------------------------------------
  await openMenu();
  labels = await menuLabels();
  check('the menu names the target: New File in Alpha/Beta/, New Folder in Alpha/Beta/', labels.includes('New File in Alpha/Beta/') && labels.includes('New Folder in Alpha/Beta/'), labels.join(' | '));
  await menuItem('New File in').click();
  await inline().waitFor({ timeout: 5000 });
  let field = await inlineState();
  check('New File lands in the selected nested folder on disk: Alpha/Beta/Untitled.md, nowhere else', exists('Alpha', 'Beta', 'Untitled.md') && !exists('Untitled.md') && !exists('Alpha', 'Untitled.md'));
  check('...and appears there as an inline rename: "Untitled.md", focused, its base name selected (typing keeps the extension)', field.value === 'Untitled.md' && field.focused && field.baseSelected && !field.allSelected && field.path === 'Alpha/Beta/Untitled.md', JSON.stringify(field));
  await inline().fill('Plan');
  await inline().press('Enter');
  check('naming it renames the file where it is (the .md kept)', (await waitFor(() => exists('Alpha', 'Beta', 'Plan.md') && !exists('Alpha', 'Beta', 'Untitled.md'))) === true);
  check('...then it opens, and is the selected row', (await waitFor(async () => /Plan\.md/.test(await stripText()) && (await editorValue()) === '' && (await isSelected('file:Alpha/Beta/Plan.md')))) === true, `${await stripText()} ${JSON.stringify(await selected())}`);

  // --- New Folder with a file selected: beside the file -----------------------------------------------------------
  await openMenu();
  labels = await menuLabels();
  check('with a file selected the target is its folder', labels.includes('New Folder in Alpha/Beta/'), labels.join(' | '));
  await menuItem('New Folder in').click();
  await inline().waitFor({ timeout: 5000 });
  field = await inlineState();
  check('New Folder lands beside the selected file: Alpha/Beta/New folder, as an inline rename with its text selected', exists('Alpha', 'Beta', 'New folder') && !exists('New folder') && field.value === 'New folder' && field.focused && field.allSelected && field.inFolder === 'folder:Alpha/Beta/New folder', JSON.stringify(field));
  await inline().fill('Sub');
  await inline().press('Enter');
  check('naming it renames the folder where it is; it is the selected row', (await waitFor(async () => exists('Alpha', 'Beta', 'Sub') && !exists('Alpha', 'Beta', 'New folder') && (await isSelected('folder:Alpha/Beta/Sub')))) === true, JSON.stringify(await selected()));

  // --- the root ----------------------------------------------------------------------------------------------------
  await tid('files-root').click();
  await page.mouse.move(900, 400);   // (off the line: its selected look, not its hover)
  await sleep(500);
  const rootLook = await tid('files-root').evaluate((el) => ({ selected: el.dataset.selected, current: el.getAttribute('aria-current'), bg: getComputedStyle(el).backgroundColor }));
  check('a click on the strip under the rows selects the folder itself, and nothing else; the strip keeps the list\'s own surface (no fill of its own)', (await isSelected('root')) && rootLook.current === 'true' && rootLook.bg === 'rgba(0, 0, 0, 0)', JSON.stringify(rootLook));
  await openMenu();
  labels = await menuLabels();
  check('with the root selected the menu says New File / New Folder again', labels.includes('New File') && labels.includes('New Folder'), labels.join(' | '));
  await menuItem('New File').click();
  await inline().waitFor({ timeout: 5000 });
  field = await inlineState();
  check('New File with the root selected lands at the top level, as an inline rename', exists('Untitled.md') && field.value === 'Untitled.md' && field.baseSelected && field.path === 'Untitled.md', JSON.stringify(field));
  await inline().press('Escape');
  check('Escape keeps the file as "Untitled.md" (it exists) and opens it', (await waitFor(async () => /Untitled\.md/.test(await stripText()) && (await inline().count()) === 0)) === true && exists('Untitled.md'), await stripText());
  // the + button follows the selection too
  await folder('Other').click();
  check('(Other is selected)', await isSelected('folder:Other'));
  // (the + opens a menu: New File / New Sheet)
  await page.locator('[data-testid="files-header"] button[title^="New file"]').click();
  await page.locator('[data-menu-item="new-file"]').click();
  await inline().waitFor({ timeout: 5000 });
  check('the + creates inside the selected folder too: Other/Untitled.md, as an inline rename', exists('Other', 'Untitled.md') && (await inlineState()).path === 'Other/Untitled.md');
  await inline().fill('From plus');
  await inline().press('Enter');
  await waitFor(() => exists('Other', 'From plus.md'));
  // the empty area under the rows is the root
  await folder('Other').click();   // (closes Other; it is the selected row)
  const tree = await tid('files-tree').boundingBox();
  const lastRow = await page.evaluate(() => { const rows = document.querySelectorAll('[data-testid="files-tree"] .sc-row, [data-testid="files-tree"] [data-testid="files-folder"]'); return Math.max(...Array.from(rows, (r) => r.getBoundingClientRect().bottom)); });
  if (tree.y + tree.height - lastRow > 12) {
    await page.mouse.click(tree.x + tree.width / 2, tree.y + tree.height - 5);
    check('a click on the empty area under the rows selects the root', await isSelected('root'), JSON.stringify(await selected()));
  } else {
    console.log('PASS: (no empty area under the rows at this window height: the click-below check is skipped)');
  }

  // --- a folder's own menu -------------------------------------------------------------------------------------------
  await folder('Alpha').click({ button: 'right' });
  await tid('files-context-menu').waitFor({ timeout: 4000 });
  check('a folder\'s menu has New File and New Folder', /New File/.test(await tid('files-context-menu').textContent()) && /New Folder/.test(await tid('files-context-menu').textContent()));
  await tid('files-folder-new-file').click();
  await inline().waitFor({ timeout: 5000 });
  field = await inlineState();
  check('right-click a folder > New File creates inside THAT folder (not the earlier selection), named in place', exists('Alpha', 'Untitled.md') && field.path === 'Alpha/Untitled.md' && field.value === 'Untitled.md' && field.baseSelected, JSON.stringify(field));
  await inline().fill('From menu');
  await inline().press('Enter');
  check('...and it is named there', (await waitFor(() => exists('Alpha', 'From menu.md') && !exists('Alpha', 'Untitled.md'))) === true);
  await waitFor(async () => (await inline().count()) === 0);
  await folder('Other').click({ button: 'right' });
  await tid('files-folder-new-folder').click();
  await inline().waitFor({ timeout: 5000 });
  field = await inlineState();
  check('right-click a closed folder > New Folder opens it and creates inside it, named in place', exists('Other', 'New folder') && field.inFolder === 'folder:Other/New folder' && field.value === 'New folder', JSON.stringify(field));
  await inline().fill('Inbox');
  await inline().press('Enter');
  check('...and it is named there', (await waitFor(() => exists('Other', 'Inbox') && !exists('Other', 'New folder'))) === true);
  await waitFor(async () => (await inline().count()) === 0);

  // --- the keyboard ---------------------------------------------------------------------------------------------------
  await folder('Alpha').click();            // Alpha was open: this closes it, and selects it
  if (!(await page.evaluate(() => !!document.querySelector('[data-key="folder:Alpha/Beta"]')))) await folder('Alpha').click();
  await tid('files-tree').focus();
  let order = await keys();
  await page.evaluate(() => document.querySelector('[data-key="folder:Alpha"] button').focus());
  check('(Alpha is selected and open)', (await isSelected('folder:Alpha')) && order.includes('folder:Alpha/Beta'), JSON.stringify(order));
  await press('ArrowDown');
  check('Arrow Down moves the selection to the next visible row (and the tree takes the focus)', (await isSelected(order[order.indexOf('folder:Alpha') + 1])) && await page.evaluate(() => document.activeElement === document.querySelector('[data-testid="files-tree"]')), JSON.stringify(await selected()));
  await press('ArrowUp');
  check('Arrow Up moves it back', await isSelected('folder:Alpha'));
  await press('ArrowLeft');
  check('Arrow Left closes an open folder (the selection stays)', (await isSelected('folder:Alpha')) && (await page.evaluate(() => !document.querySelector('[data-key="folder:Alpha/Beta"]'))));
  await press('ArrowRight');
  check('Arrow Right opens it', (await waitFor(async () => page.evaluate(() => !!document.querySelector('[data-key="folder:Alpha/Beta"]')))) === true);
  await press('ArrowRight');
  check('Arrow Right on an open folder steps into it', await isSelected('folder:Alpha/Beta'), JSON.stringify(await selected()));
  await press('Enter');
  const betaOpen = await page.evaluate(() => !!document.querySelector('[data-file-path="Alpha/Beta/inner.md"]'));
  await press('Enter');
  check('Enter toggles a folder', betaOpen !== (await page.evaluate(() => !!document.querySelector('[data-file-path="Alpha/Beta/inner.md"]'))));
  if (!(await page.evaluate(() => !!document.querySelector('[data-file-path="Alpha/Beta/inner.md"]')))) await press('Enter');
  order = await keys();
  for (let i = 0; i < 12 && !(await isSelected('file:Alpha/Beta/inner.md')); i++) await press('ArrowDown');
  check('Arrow Down reaches a file inside the nested folder', await isSelected('file:Alpha/Beta/inner.md'), JSON.stringify(await selected()));
  await press('Enter');
  check('Enter opens the selected file', (await waitFor(async () => (await editorValue()) === '# Inner\n')) === true, await editorValue());
  await tid('files-tree').focus();
  await press('ArrowLeft');
  check('Arrow Left on a file steps out to its folder', await isSelected('folder:Alpha/Beta'), JSON.stringify(await selected()));
  await press('End');
  order = await keys();
  check('End selects the last row, Home the first', await isSelected(order[order.length - 1]), JSON.stringify(await selected()));
  await press('Home');
  check('...Home the first', await isSelected(order[0]), JSON.stringify(await selected()));
  await press('F2');
  check('F2 renames the selected row in place', (await waitFor(async () => (await inline().count()) === 1)) === true && (await inlineState()).value === order[0].replace(/^folder:/, ''));
  await inline().press('Escape');
  check('typing in the rename field does not move the selection', await isSelected(order[0]));

  // --- kept across a reload ----------------------------------------------------------------------------------------------
  await fileRow('root.md').click();
  await waitFor(async () => (await editorValue()) === '# Root\n');
  await folder('Other').click();
  const before = await selected();
  await page.reload();
  await tid('files-section').waitFor({ timeout: 20000 });
  await folder('Alpha').waitFor({ timeout: 8000 });
  check('the selection is kept across a reload', (await waitFor(async () => JSON.stringify(await selected()) === JSON.stringify(before))) === true && before[0] === 'folder:Other', `${JSON.stringify(before)} -> ${JSON.stringify(await selected())}`);
  await openMenu();
  check('...and it is still where new items go', (await menuLabels()).includes('New File in Other/'));
  await page.keyboard.press('Escape');
  check('nothing reached the trash in this run', (await app.evaluate(() => global.__filesTest.trashed.length)) === 0);
} catch (error) {
  failed += 1;
  console.log(`FAIL: the test threw - ${error && error.stack}`);
  try { await page.screenshot({ path: path.join(os.tmpdir(), 'jacarium-files-select-failure.png') }); console.log(`(screenshot: ${path.join(os.tmpdir(), 'jacarium-files-select-failure.png')})`); } catch { /* no window */ }
} finally {
  await close();
  await cleanup();
}

console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
