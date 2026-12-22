#!/usr/bin/env node
/**
 * Sheets: a LARGE sheet - 300,000 rows, a 21 MB .jsheet file - in the real desktop app, over a temp folder.
 *
 *   - it opens behind the "Opening sheet of 300,000 rows..." notice, and its whole-column sum is right;
 *   - the status bar says what saves it: 300,000 rows are past the "on focus change" tier of Files: Auto save
 *     ("Auto save on tab change or <Save>"), a sheet being counted in rows;
 *   - the scroll space is scaled (the test makes the largest element this window may have 3,000,000 px, where
 *     the sheet's rows are 8,400,000 px): scrolled to the end, the last row is row 300,000 with its own value,
 *     the row above it is right above it, and the first row is back at the top;
 *   - a value typed into the last row is in the sum at once (the dependency graph: no recalculation of the
 *     sheet), the file is marked unsaved and NOT written while the editor has the focus;
 *   - Cmd / Ctrl+S writes it: the file on disk is a sheet with the typed value, and the mark goes;
 *   - Undo takes the value back (the cells are changed in place and undone by a patch), Redo puts it again;
 *   - leaving the editor (a click outside it) writes the file: the tier's rule.
 *
 * SAFETY: only the temp directory this test creates is used; the native folder picker, the trash and the quit
 * dialog are replaced in the app's main process; the test stops if not. The app runs on a dev server of its own
 * (never :5173, which another checkout may hold).
 *
 * Run: node tests/sheets-huge-electron.test.mjs
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { launchElectronApp, sleep } from './helpers/electron-app.mjs';

let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail !== '' ? ' | ' + String(detail).slice(0, 500) : ''}`); if (!ok) failed++; };
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';
const ROWS = 300000;

const WORK = await fsp.realpath(await fsp.mkdtemp(path.join(os.tmpdir(), 'jacarium-sheets-huge-')));
const ROOT = path.join(WORK, 'Huge library');
const TRASH = path.join(WORK, 'trash');
await fsp.mkdir(ROOT, { recursive: true });
await fsp.mkdir(TRASH);
// the sheet (invented): A a number per row, B a small number, C a text; D1 the sum of A, D2 the count of B
{
  const parts = ['"A1":{"v":"Id","b":1},"B1":{"v":"Weight","b":1},"C1":{"v":"Item","b":1},"D1":{"v":"=SUM(A:A)"},"D2":{"v":"=COUNT(B:B)"},"D3":{"v":"=D1+D2"}'];
  for (let r = 2; r <= ROWS; r++) parts.push(`"A${r}":{"v":${r}},"B${r}":{"v":${r % 7}},"C${r}":{"v":"item ${r % 500}"}`);
  await fsp.writeFile(path.join(ROOT, 'big.jsheet'), `{"format":"jacarium-sheet","version":1,"active":0,"tabs":[{"id":"t1","name":"Data","rows":${ROWS},"cols":26,"cells":{${parts.join(',')}}}]}\n`);
}
await fsp.writeFile(path.join(ROOT, 'note.md'), '# A note\n');
const SUM = ROWS * (ROWS + 1) / 2 - 1;   // 2 + 3 + ... + 300,000
const cleanup = () => fsp.rm(WORK, { recursive: true, force: true });   // this test's own temp directory

const launched = await launchElectronApp({ profilePrefix: 'electron-sheets-huge-', ownPort: process.env.JACARIUM_TEST_OWN_PORT || 5470 });
if (launched.skip) { console.log(`SKIP: ${launched.skip}`); await cleanup(); process.exit(0); }
const { app, page, close } = launched;

const tid = (id) => page.locator(`[data-testid="${id}"]`);
const waitFor = async (fn, ms = 8000, step = 60) => { const end = Date.now() + ms; let last; while (Date.now() < end) { last = await fn(); if (last) return last; await sleep(step); } return last; };
const fileRow = (rel) => page.locator(`[data-testid="files-section"] .sc-row:has([data-file-path="${rel}"])`).first();
const cell = (ref) => page.locator(`[data-testid="sheet-editor"] [data-testid="sheet-cell"][data-cell="${ref}"]`).first();
const shown = async (ref) => ((await cell(ref).count()) ? (await cell(ref).textContent()) : null);
const number = (text) => (text === null ? null : Number(String(text).replace(/,/g, '')));
const scrollGrid = (where) => page.evaluate((to) => { const g = document.querySelector('[data-testid="sheet-grid"]'); g.scrollTop = to === 'end' ? g.scrollHeight : 0; }, where);
const diskSize = () => fs.statSync(path.join(ROOT, 'big.jsheet')).size;
const diskCell = (ref) => { const text = fs.readFileSync(path.join(ROOT, 'big.jsheet'), 'utf8'); const at = text.indexOf(`"${ref}":{"v":`); return at < 0 ? null : text.slice(at + ref.length + 8, text.indexOf('}', at)); };
const heads = () => page.evaluate(() => { const list = Array.from(document.querySelectorAll('[data-testid="sheet-row-header"]')).map((el) => Number(el.textContent)).sort((x, y) => x - y); const g = document.querySelector('[data-testid="sheet-grid"]'); return `rows ${list[0]}, ${list[1]}..${list[list.length - 1]} (${list.length}); scrollTop ${Math.round(g.scrollTop)} of ${g.scrollHeight}`; });
const unsaved = () => tid('status-bar-unsaved').count();

try {
  const stubbed = await app.evaluate(({ dialog, shell }, { root, trash }) => {
    const nodeFs = process.mainModule.require('fs');
    const nodePath = process.mainModule.require('path');
    global.__filesTest = { picks: [root], trashed: [] };
    dialog.showOpenDialog = async () => { const pick = global.__filesTest.picks.shift(); return pick ? { canceled: false, filePaths: [pick] } : { canceled: true, filePaths: [] }; };
    dialog.showMessageBoxSync = () => 2;
    shell.trashItem = async (absolute) => { global.__filesTest.trashed.push(absolute); nodeFs.renameSync(absolute, nodePath.join(trash, `${global.__filesTest.trashed.length}-${nodePath.basename(absolute)}`)); };
    shell.openPath = async () => '';
    shell.showItemInFolder = () => {};
    return shell.trashItem.toString().includes('__filesTest') && dialog.showOpenDialog.toString().includes('picks');
  }, { root: ROOT, trash: TRASH });
  check('the folder picker, the trash and the quit dialog are stand-ins for this run', stubbed === true);
  if (!stubbed) throw new Error('the stand-ins could not be installed: stopping');
  // (the largest element this window may have: smaller than the sheet's rows are high, so the scroll space is scaled)
  await page.evaluate(async () => { (await import('/src/utils/windowedRows.js')).setScrollHeightCapForTests(3000000); });

  await page.locator('[data-testid="documents-header"] button[aria-label="Menu"]').click();
  await tid('view-menu').hover();
  await tid('view-menu-files').click();
  await tid('storage-folder-choose').click();
  await tid('storage-folder-preview').waitFor({ timeout: 20000 });
  await tid('storage-folder-open').click();
  await tid('files-section').waitFor({ timeout: 20000 });
  await fileRow('big.jsheet').waitFor({ timeout: 10000 });
  const sizeBefore = diskSize();

  // --- it opens behind the notice -------------------------------------------------------------------------------------
  // (the notice is on screen for a second or so: watched for in the page, from before the click)
  await page.evaluate(() => {
    window.__opening = null;
    const look = () => { const note = document.querySelector('[data-testid="sheet-opening-note"]'); if (note && !window.__opening) window.__opening = { text: note.textContent.trim(), busy: !!note.closest('[aria-busy="true"]'), spinner: !!note.querySelector('svg') }; };
    new MutationObserver(look).observe(document.body, { childList: true, subtree: true });
  });
  const started = Date.now();
  await fileRow('big.jsheet').click();
  await page.waitForSelector('[data-testid="sheet-grid"] [data-testid="sheet-row-header"]', { timeout: 120000 });
  const openMs = Date.now() - started;
  const opening = await page.evaluate(() => window.__opening);
  check('the sheet opens behind the notice "Opening sheet of 300,000 rows…", with the spinner of a huge document\'s preview', !!opening && opening.text === 'Opening sheet of 300,000 rows…' && opening.busy && opening.spinner, JSON.stringify(opening));
  console.log(`INFO: a ${(sizeBefore / 1048576).toFixed(1)} MB sheet of ${ROWS.toLocaleString('en-US')} rows opened in ${openMs} ms`);
  check('its whole-column sum is right (D1 =SUM(A:A)), and so are the count and the formula that reads both', number(await waitFor(() => shown('D1'), 20000)) === SUM && number(await shown('D2')) === ROWS - 1 && number(await shown('D3')) === SUM + ROWS - 1, `${await shown('D1')} ${await shown('D2')} ${await shown('D3')}`);

  // --- the status bar: what saves it -----------------------------------------------------------------------------------
  const note = await waitFor(async () => ((await tid('status-bar-autosave-rule').count()) ? (await tid('status-bar-autosave-rule').textContent()).trim() : null), 8000);
  check('the status bar says what saves a sheet of 300,000 rows: "Auto save on tab change or <Save>" (rows count as lines: past 100,000)', note === `Auto save on tab change or ${process.platform === 'darwin' ? '⌘S' : 'Ctrl+S'}`, note);

  // --- the scroll space is scaled; the end is the end --------------------------------------------------------------------
  const space = await page.evaluate(() => { const g = document.querySelector('[data-testid="sheet-grid"]'); const inner = g.querySelector('[data-scaled]'); return { height: g.scrollHeight, scaled: inner ? inner.getAttribute('data-scaled') : null }; });
  check('the scroll space is scaled: 3,000,000 px stand for the 8,400,000 px of the rows', space.scaled === 'true' && space.height <= 3000100, JSON.stringify(space));
  await scrollGrid('end');
  const last = await waitFor(async () => ((await shown(`A${ROWS}`)) !== null ? true : null), 10000);
  const placed = await page.evaluate((rows) => {
    const g = document.querySelector('[data-testid="sheet-grid"]');
    const box = (ref) => { const el = g.querySelector(`[data-testid="sheet-cell"][data-cell="${ref}"]`); return el ? el.getBoundingClientRect() : null; };
    const a = box(`A${rows}`); const above = box(`A${rows - 1}`); const view = g.getBoundingClientRect();
    return a && above ? { gap: Math.round(a.top - above.bottom), inView: a.bottom <= view.bottom + 1 && a.top >= view.top, fromBottom: Math.round(view.bottom - a.bottom), heads: Array.from(g.querySelectorAll('[data-testid="sheet-row-header"]')).map((el) => Number(el.textContent)).sort((x, y) => x - y).slice(-3) } : null;
  }, ROWS);
  check('scrolled to the end: the last row is row 300,000 with its own values, in view, the row above it right above it', last === true && number(await shown(`A${ROWS}`)) === ROWS && (await shown(`C${ROWS}`)) === `item ${ROWS % 500}` && !!placed && Math.abs(placed.gap) <= 1 && placed.inView && placed.heads.join() === `${ROWS - 2},${ROWS - 1},${ROWS}`, JSON.stringify(placed));

  // --- a value typed into the last row ------------------------------------------------------------------------------------
  await cell(`A${ROWS}`).click();
  check('a click on the last row\'s cell selects it (the name box says A300000)', (await waitFor(async () => (await tid('sheet-name-box').textContent()) === `A${ROWS}`, 4000)) === true, await tid('sheet-name-box').textContent());
  const typedAt = Date.now();
  await page.keyboard.type('5');
  await page.keyboard.press('Enter');
  const typedShown = await waitFor(async () => number(await shown(`A${ROWS}`)) === 5, 10000);
  const typedMs = Date.now() - typedAt;
  check('the typed value shows in its cell, the row still in view (the selection moved on to a new row below it)', typedShown === true, `${await shown(`A${ROWS}`)} - ${await heads()}`);
  await scrollGrid('top');
  const after = await waitFor(async () => (number(await shown('D1')) === SUM - ROWS + 5 ? true : null), 10000);
  check('the value is in the sum at once, and in the formula that reads the sum (only what reads the cell is recalculated)', after === true && number(await shown('D3')) === SUM - ROWS + 5 + ROWS - 1, `${await shown('D1')} ${await shown('D3')}`);
  console.log(`INFO: typing a value into row ${ROWS.toLocaleString('en-US')} and seeing it took ${typedMs} ms (keys and waits included)`);
  const top = await page.evaluate(() => { const g = document.querySelector('[data-testid="sheet-grid"]'); const box = (ref) => { const el = g.querySelector(`[data-testid="sheet-cell"][data-cell="${ref}"]`); return el ? el.getBoundingClientRect() : null; }; const a1 = box('A1'); const a2 = box('A2'); return a1 && a2 ? { gap: Math.round(a2.top - a1.bottom), fromTop: Math.round(a1.top - g.getBoundingClientRect().top) } : null; });
  check('back at the top the first rows are where they belong', number(await shown('A2')) === 2 && !!top && Math.abs(top.gap) <= 1 && top.fromTop >= 0 && top.fromTop < 60, `${JSON.stringify(top)} - ${await heads()}`);
  check('the file is marked unsaved', (await waitFor(async () => (await unsaved()) > 0, 5000)) === true);
  await sleep(3500);
  check('...and is NOT written while the editor has the focus (3.5 s later the file is as it was): the tier\'s rule, not "after delay"', diskSize() === sizeBefore && diskCell(`A${ROWS}`) === String(ROWS) && (await unsaved()) > 0, `${diskSize()} / ${sizeBefore}`);

  // --- Save ------------------------------------------------------------------------------------------------------------
  const saveAt = Date.now();
  await page.keyboard.press(`${MOD}+s`);
  const saved = await waitFor(() => diskCell(`A${ROWS}`) === '5', 30000);
  const saveMs = Date.now() - saveAt;
  check(`${MOD}+S writes the sheet: the file holds the typed value, and the unsaved mark goes`, saved === true && (await waitFor(async () => (await unsaved()) === 0, 8000)) === true, diskCell(`A${ROWS}`));
  console.log(`INFO: ${MOD}+S wrote the ${(diskSize() / 1048576).toFixed(1)} MB file in ${saveMs} ms`);
  const onDisk = JSON.parse(fs.readFileSync(path.join(ROOT, 'big.jsheet'), 'utf8'));
  check('the file on disk is the whole sheet: 300,000 rows, 899,999 + 3 cells, the formulas as they were', onDisk.format === 'jacarium-sheet' && onDisk.tabs[0].rows === ROWS && Object.keys(onDisk.tabs[0].cells).length === 3 * ROWS + 3 && onDisk.tabs[0].cells.D1.v === '=SUM(A:A)' && onDisk.tabs[0].cells.A2.v === 2, `${Object.keys(onDisk.tabs[0].cells).length}`);

  // --- Undo and Redo ------------------------------------------------------------------------------------------------------
  await page.evaluate(() => document.querySelector('[data-testid="sheet-grid"]').focus({ preventScroll: true }));
  await page.keyboard.press(`${MOD}+z`);
  check('Undo takes the value back: the sum is what it was', (await waitFor(async () => (number(await shown('D1')) === SUM ? true : null), 10000)) === true, await shown('D1'));
  await scrollGrid('end');
  check('...and the last row holds 300,000 again', (await waitFor(async () => (number(await shown(`A${ROWS}`)) === ROWS ? true : null), 10000)) === true, `${await shown(`A${ROWS}`)} - ${await heads()}`);
  await page.evaluate(() => document.querySelector('[data-testid="sheet-grid"]').focus({ preventScroll: true }));
  await page.keyboard.press(`${MOD}+Shift+z`);
  check('Redo puts it again', (await waitFor(async () => (number(await shown(`A${ROWS}`)) === 5 ? true : null), 10000)) === true, await shown(`A${ROWS}`));
  await page.keyboard.press(`${MOD}+z`);
  await waitFor(async () => (number(await shown(`A${ROWS}`)) === ROWS ? true : null), 10000);
  check('the undone sheet is unsaved (the file holds the 5)', (await waitFor(async () => (await unsaved()) > 0, 5000)) === true && diskCell(`A${ROWS}`) === '5');

  // --- the focus leaves the editor: the tier's rule writes the file ----------------------------------------------------------
  await tid('status-bar-items').click({ position: { x: 5, y: 5 } }).catch(() => {});
  await page.evaluate(() => { if (document.activeElement && document.activeElement.closest('[data-testid="sheet-editor"]')) document.activeElement.blur(); });
  check('the focus leaves the editor: the file is written (on focus change), with the value that was undone to', (await waitFor(() => diskCell(`A${ROWS}`) === String(ROWS), 30000)) === true && (await waitFor(async () => (await unsaved()) === 0, 8000)) === true, diskCell(`A${ROWS}`));
} catch (error) {
  check('the test ran to its end', false, error && error.stack ? error.stack : String(error));
} finally {
  await close().catch(() => {});
  await cleanup().catch(() => {});
}

console.log(`\n${failed === 0 ? 'ALL PASSED' : `${failed} FAILED`}`);
process.exit(failed ? 1 : 0);
