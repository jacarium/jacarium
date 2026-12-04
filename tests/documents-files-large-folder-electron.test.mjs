#!/usr/bin/env node
/**
 * The FILES tree with a HUGE folder - 20,000 files generated at test time - in the real desktop app.
 *
 * The tree has no cap and no "...N more" row: a folder's children are listed (by the main process, in chunks)
 * when the folder is opened, and of the open rows only those in view are in the page. Checked here, with the
 * numbers printed:
 *
 *   - opening the app's Files section does not read the huge folder; expanding it lists all 20,000 files
 *     (the time is measured and reported);
 *   - the number of rows in the DOM stays bounded, at the top, in the middle and at the end;
 *   - scrolling to the end shows the last file; End / Arrow keys reach and select the last rows;
 *   - a click selects a row far down; Cmd/Ctrl-click then Shift-click across a scroll selects the whole range,
 *     rows that were never rendered included;
 *   - Rename and Delete (to the trash stand-in) work on rows far down;
 *   - a file another app adds to / removes from the open huge folder appears / goes (the watcher);
 *   - Delete Folder's confirmation states the folder's real count.
 *
 * SAFETY: only the temp directory this test creates is used; the native folder picker, shell.trashItem,
 * shell.openPath and shell.showItemInFolder are replaced in the app's main process; the test stops if not.
 *
 * Run: node tests/documents-files-large-folder-electron.test.mjs
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { launchElectronApp, sleep } from './helpers/electron-app.mjs';

let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail ? ' | ' + String(detail).slice(0, 600) : ''}`); if (!ok) failed++; };
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';
const COUNT = 20000;
const pad = (n) => String(n).padStart(5, '0');

const WORK = await fsp.realpath(await fsp.mkdtemp(path.join(os.tmpdir(), 'jacarium-files-large-')));
const ROOT = path.join(WORK, 'Large library');
const TRASH = path.join(WORK, 'trash');
await fsp.mkdir(path.join(ROOT, 'Huge', 'aa-nested'), { recursive: true });
await fsp.mkdir(path.join(ROOT, 'Small'));
await fsp.mkdir(TRASH);
const generateStart = Date.now();
for (let i = 1; i <= COUNT; i += 500) await Promise.all(Array.from({ length: Math.min(500, COUNT - i + 1) }, (_, k) => fsp.writeFile(path.join(ROOT, 'Huge', `file-${pad(i + k)}.md`), '')));
const generateMs = Date.now() - generateStart;
await fsp.writeFile(path.join(ROOT, 'Huge', 'aa-nested', 'inner.md'), '# Inner\n');
await fsp.writeFile(path.join(ROOT, 'Small', 'a.md'), '# A\n');
await fsp.writeFile(path.join(ROOT, 'root.md'), '# Root\n');
const cleanup = () => fsp.rm(WORK, { recursive: true, force: true });   // this test's own temp directory

const launched = await launchElectronApp({ profilePrefix: 'electron-files-large-' });
if (launched.skip) { console.log(`SKIP: ${launched.skip}`); await cleanup(); process.exit(0); }
const { app, page, close } = launched;

const exists = (...segments) => fs.existsSync(path.join(ROOT, ...segments));
const tid = (id) => page.locator(`[data-testid="${id}"]`);
const waitFor = async (fn, ms = 20000, step = 50) => { const end = Date.now() + ms; let last; while (Date.now() < end) { last = await fn(); if (last) return last; await sleep(step); } return last; };
const folder = (name) => page.locator('[data-testid="files-folder"]').filter({ hasText: new RegExp(`^${name}$`) }).first();
const fileRow = (rel) => page.locator(`[data-testid="files-section"] .sc-row:has([data-file-path="${rel}"])`).first();
const rowCount = async () => Number(await tid('files-tree').getAttribute('data-row-count'));
const dom = () => page.evaluate(() => { const tree = document.querySelector('[data-testid="files-tree"]'); return { files: tree.querySelectorAll('[data-testid="files-file"]').length, folders: tree.querySelectorAll('[data-testid="files-folder"]').length, nodes: tree.querySelectorAll('*').length, scrollHeight: tree.scrollHeight, clientHeight: tree.clientHeight, scrollTop: Math.round(tree.scrollTop) }; });
const scrollTo = async (where) => { await page.evaluate((w) => { const tree = document.querySelector('[data-testid="files-tree"]'); tree.scrollTop = w === 'end' ? tree.scrollHeight : w === 'middle' ? tree.scrollHeight / 2 : 0; }, where); await sleep(250); };
const selectedKeys = () => page.evaluate(() => Array.from(document.querySelectorAll('[data-testid="files-section"] [data-selected="true"]')).map((el) => el.dataset.key));
const inView = (rel) => page.evaluate((r) => { const el = document.querySelector(`[data-file-path="${r}"]`); const tree = document.querySelector('[data-testid="files-tree"]'); if (!el) return false; const a = el.closest('.sc-row').getBoundingClientRect(); const t = tree.getBoundingClientRect(); return a.top >= t.top - 1 && a.bottom <= t.bottom + 1; }, rel);
const hint = () => page.evaluate(() => (document.querySelector('[data-testid="status-bar-selection"]')?.textContent || '').trim());
const numbers = {};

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
  await tid('storage-folder-preview').waitFor({ timeout: 30000 });
  await tid('storage-folder-open').click();
  const openStart = Date.now();
  await tid('files-section').waitFor({ timeout: 20000 });
  await folder('Huge').waitFor({ timeout: 20000 });
  numbers.showTreeMs = Date.now() - openStart;
  check('the section opens on the top level only: the huge folder is not read until it is opened', (await rowCount()) === 3 && (await dom()).files === 1, `${await rowCount()} rows`);

  // --- expanding the huge folder --------------------------------------------------------------------------------
  const expandStart = Date.now();
  await folder('Huge').click();
  const expanded = await waitFor(async () => ((await rowCount()) === COUNT + 4 ? true : null), 60000);
  numbers.expandMs = Date.now() - expandStart;
  check(`expanding the folder lists all ${COUNT.toLocaleString()} files (no cap): the tree has ${COUNT + 4} rows`, expanded === true, `${await rowCount()} rows after ${numbers.expandMs} ms`);
  check('...quickly (under 5 s; the number is reported below)', numbers.expandMs < 5000, `${numbers.expandMs} ms`);
  let d = await dom();
  numbers.domRowsTop = d.files + d.folders;
  check('the rows in the page stay bounded (a window of rows, not 20,000)', d.files + d.folders <= 120 && d.scrollHeight > d.clientHeight * 100, JSON.stringify(d));
  check('there is no "…N more" row and no limit sentence', (await page.locator('[data-testid="files-more"], [data-testid="files-more-unlisted"]').count()) === 0 && !/…\d|more$|first 10,000/.test(await tid('files-section').textContent()));
  check('folders first, then the files in natural order', await page.evaluate(() => { const keys = Array.from(document.querySelectorAll('[data-testid="files-tree"] [data-key]')).map((el) => el.dataset.key); return keys[0] === 'folder:Huge' && keys[1] === 'folder:Huge/aa-nested' && keys[2] === 'file:Huge/file-00001.md' && keys[3] === 'file:Huge/file-00002.md'; }));

  // --- scrolling ----------------------------------------------------------------------------------------------------
  const scrollStart = Date.now();
  await page.evaluate(() => { const tree = document.querySelector('[data-testid="files-tree"]'); tree.scrollTop = tree.scrollHeight; });
  const sawLast = await waitFor(async () => ((await fileRow(`Huge/file-${pad(COUNT)}.md`).count()) === 1 ? true : null), 10000, 16);
  numbers.scrollToEndMs = Date.now() - scrollStart;
  check('scrolling to the end shows the last file of the folder, and the rows after it', sawLast === true && (await fileRow('root.md').count()) === 1 && (await inView('root.md')), `${numbers.scrollToEndMs} ms`);
  d = await dom();
  numbers.domRowsEnd = d.files + d.folders;
  check('...with the page still holding a bounded number of rows', d.files + d.folders <= 120, JSON.stringify(d));
  await scrollTo('middle');
  d = await dom();
  numbers.domRowsMiddle = d.files + d.folders;
  const middle = await page.evaluate(() => { const tree = document.querySelector('[data-testid="files-tree"]').getBoundingClientRect(); const rows = Array.from(document.querySelectorAll('[data-testid="files-file"]')).filter((r) => { const b = r.getBoundingClientRect(); return b.top >= tree.top && b.bottom <= tree.bottom; }); return rows.length ? rows[Math.floor(rows.length / 2)].dataset.filePath : null; });
  check('in the middle too: a bounded window, around file 10,000', d.files + d.folders <= 120 && /file-(09|10)\d{3}\.md$/.test(middle || ''), `${middle} ${JSON.stringify(d)}`);

  // --- selection and the keyboard on rows far down --------------------------------------------------------------------
  await fileRow(middle).click();
  check('a click selects a row in the middle of the list (and opens it)', JSON.stringify(await selectedKeys()) === JSON.stringify([`file:${middle}`]));
  await tid('files-tree').focus();
  await page.keyboard.press('End');
  await sleep(300);
  check('End selects the very last row and brings it into view', JSON.stringify(await selectedKeys()) === JSON.stringify(['file:root.md']) && (await inView('root.md')), JSON.stringify(await selectedKeys()));
  await page.keyboard.press('ArrowUp'); await sleep(120);
  await page.keyboard.press('ArrowUp'); await sleep(200);
  check('Arrow Up from the end reaches the huge folder\'s last file', JSON.stringify(await selectedKeys()) === JSON.stringify([`file:Huge/file-${pad(COUNT)}.md`]) && (await inView(`Huge/file-${pad(COUNT)}.md`)), JSON.stringify(await selectedKeys()));
  await page.keyboard.press('Home');
  await sleep(300);
  check('Home selects the first row and scrolls back to it', JSON.stringify(await selectedKeys()) === JSON.stringify(['folder:Huge']) && (await dom()).scrollTop === 0, JSON.stringify(await selectedKeys()));
  for (let i = 0; i < 40; i++) await page.keyboard.press('ArrowDown');
  await sleep(300);
  const walked = (await selectedKeys())[0];
  check('holding Arrow Down walks down the rows, the selected row kept in view as the window moves', walked === `file:Huge/file-${pad(39)}.md` && (await inView(`Huge/file-${pad(39)}.md`)), String(walked));

  // --- multi-select across a scroll ------------------------------------------------------------------------------------
  await scrollTo('top');
  await fileRow('Huge/file-00003.md').click({ modifiers: [MOD] });
  await scrollTo('end');
  await fileRow(`Huge/file-${pad(COUNT - 2)}.md`).click({ modifiers: ['Shift'] });
  await sleep(400);
  const want = COUNT - 2 - 3 + 1;
  check(`Cmd/Ctrl-click near the top, scroll to the end, Shift-click: the whole range is selected (${want.toLocaleString()} rows, most of them never rendered)`, (await hint()) === `${want} selected · Esc to cancel`, await hint());
  await scrollTo('middle');
  const ticked = await page.evaluate(() => { const boxes = Array.from(document.querySelectorAll('[data-testid="files-tree"] [data-testid="row-select"]')); return { rows: boxes.length, checked: boxes.filter((b) => b.getAttribute('aria-checked') === 'true').length }; });
  check('...and the rows in between show as selected when they are scrolled to', ticked.rows > 5 && ticked.checked === ticked.rows, JSON.stringify(ticked));
  await page.evaluate(() => { if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur(); });
  await page.keyboard.press('Escape');
  await sleep(300);
  check('Esc ends it', (await hint()) === '');

  // --- rename and delete on rows far down --------------------------------------------------------------------------------
  await scrollTo('end');
  await fileRow(`Huge/file-${pad(COUNT)}.md`).click({ button: 'right' });
  await tid('files-rename').click();
  const input = page.locator('[data-testid="files-tree"] input[type="text"]').first();
  await input.waitFor({ timeout: 4000 });
  await input.fill('renamed last.md');   // (a rename is exactly what is typed: it never adds an extension)
  await input.press('Enter');
  check('Rename on the last file renames it on disk', (await waitFor(() => exists('Huge', 'renamed last.md') && !exists('Huge', `file-${pad(COUNT)}.md`), 8000)) === true);
  check('...and the tree shows it under its new name, still listing every file', (await waitFor(async () => ((await rowCount()) === COUNT + 4 && (await fileRow('Huge/renamed last.md').count()) === 1 ? true : null), 8000)) === true, `${await rowCount()} rows`);
  await fileRow(`Huge/file-${pad(COUNT - 1)}.md`).click({ button: 'right' });
  await tid('files-delete').click();
  await page.locator('button', { hasText: 'Move to Trash' }).click();
  const trashed = await waitFor(async () => { const t = await app.evaluate(() => global.__filesTest.trashed); return t.length ? t : null; }, 8000);
  check('Delete on a row far down moves that file to the trash (the stand-in)', !!trashed && trashed[0] === path.join(ROOT, 'Huge', `file-${pad(COUNT - 1)}.md`) && !exists('Huge', `file-${pad(COUNT - 1)}.md`), JSON.stringify(trashed));
  check('...and the tree has one row less', (await waitFor(async () => ((await rowCount()) === COUNT + 3 ? true : null), 8000)) === true, `${await rowCount()} rows`);

  // --- the watcher, in the open huge folder -------------------------------------------------------------------------------
  await sleep(800);
  const watchStart = Date.now();
  await fsp.writeFile(path.join(ROOT, 'Huge', 'added outside.md'), '# Added\n');
  const added = await waitFor(async () => ((await rowCount()) === COUNT + 4 ? true : null), 15000);
  numbers.watcherRefreshMs = Date.now() - watchStart;
  await scrollTo('top');
  check('a file another app adds to the open huge folder appears in the tree (in its place in the order)', added === true && (await waitFor(async () => (await fileRow('Huge/added outside.md').count()) === 1, 5000)) === true, `${await rowCount()} rows after ${numbers.watcherRefreshMs} ms`);
  await fsp.unlink(path.join(ROOT, 'Huge', 'file-00001.md'));
  check('...and one it removes goes', (await waitFor(async () => ((await rowCount()) === COUNT + 3 && (await fileRow('Huge/file-00001.md').count()) === 0 ? true : null), 15000)) === true, `${await rowCount()} rows`);

  // --- the folder's count is the main process's -----------------------------------------------------------------------------
  await folder('Huge').click({ button: 'right' });
  await tid('files-context-menu').waitFor({ timeout: 4000 });
  await tid('files-delete-folder').click();
  const dialog = await waitFor(async () => { const t = await page.evaluate(() => document.querySelector('[role="dialog"]')?.textContent || ''); return /system trash/.test(t) ? t : null; }, 10000);
  const realCount = fs.readdirSync(path.join(ROOT, 'Huge')).filter((n) => n.endsWith('.md')).length + 1;
  check('Delete Folder asks first, stating the folder\'s real file count (counted in the main process)', !!dialog && dialog.replace(/,/g, '').includes(`${realCount} files`), `${realCount}: ${String(dialog).slice(0, 220)}`);
  await page.locator('[role="dialog"] button', { hasText: 'Cancel' }).first().click();
  await sleep(300);
  check('cancelled: nothing more went to the trash', (await app.evaluate(() => global.__filesTest.trashed.length)) === 1 && exists('Huge', 'file-00002.md'));

  // --- closing and opening it again ---------------------------------------------------------------------------------------------
  await folder('Huge').click();
  check('closing the folder leaves the top level', (await waitFor(async () => ((await rowCount()) === 3 ? true : null), 8000)) === true, `${await rowCount()} rows`);
  const again = Date.now();
  await folder('Huge').click();
  await waitFor(async () => ((await rowCount()) === COUNT + 3 ? true : null), 60000);
  numbers.expandAgainMs = Date.now() - again;
  check('opening it again lists it again', (await rowCount()) === COUNT + 3, `${await rowCount()} rows`);
  console.log(`NUMBERS ${JSON.stringify({ files: COUNT, generateFixtureMs: generateMs, ...numbers })}`);
} catch (error) {
  failed += 1;
  console.log(`FAIL: the test threw - ${error && error.stack}`);
  console.log(`NUMBERS (so far) ${JSON.stringify({ files: COUNT, generateFixtureMs: generateMs, ...numbers })}`);
  try { await page.screenshot({ path: path.join(os.tmpdir(), 'jacarium-files-large-failure.png') }); console.log(`(screenshot: ${path.join(os.tmpdir(), 'jacarium-files-large-failure.png')})`); } catch { /* no window */ }
} finally {
  await close();
  await cleanup();
}

console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
