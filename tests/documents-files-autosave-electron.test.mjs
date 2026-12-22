#!/usr/bin/env node
/**
 * Files: Auto save (Settings > Editor) - in the real desktop app, over a temp folder.
 *
 *   - After delay (the default, 1 s): the file is written a moment after typing stops;
 *   - Off: nothing is written until Cmd / Ctrl+S; leaving the file (another tab, closing the tab, closing the
 *     Files section, closing the window) asks Save / Don't Save / Cancel - edits are never dropped silently;
 *   - On focus change: written when the editor loses the focus (and when the tab is left), not while typing;
 *   - On window change: written when the window loses the focus;
 *   - by size: a file that grows past a tier's threshold switches to the tier's rule at once, and the status bar
 *     says so;
 *   - an unsaved file has a dot on its tab and on its row in the tree, and "Unsaved" in the status bar;
 *   - the setting is kept per device (a reload keeps it);
 *   - the numbers: typing latency and save time at 100,000 and 500,000 lines, After delay against Off.
 *
 * SAFETY: only the temp directory this test creates is used; the native folder picker, the trash, Reveal and
 * the quit dialog (dialog.showMessageBoxSync) are replaced in the app's main process; the test stops if not.
 *
 * Run: node tests/documents-files-autosave-electron.test.mjs
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { launchElectronApp, sleep } from './helpers/electron-app.mjs';

let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail ? ' | ' + String(detail).slice(0, 500) : ''}`); if (!ok) failed++; };
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';

const WORK = await fsp.realpath(await fsp.mkdtemp(path.join(os.tmpdir(), 'jacarium-files-autosave-')));
const ROOT = path.join(WORK, 'Autosave library');
const TRASH = path.join(WORK, 'trash');
await fsp.mkdir(ROOT, { recursive: true });
await fsp.mkdir(TRASH);
for (const n of ['a.md', 'b.md', 'c.md', 'grow.md']) await fsp.writeFile(path.join(ROOT, n), `# ${n}\n`);
const bigText = (lines) => { const out = new Array(lines); for (let i = 0; i < lines; i++) out[i] = `line ${i + 1} of the sample text`; return `${out.join('\n')}\n`; };
await fsp.writeFile(path.join(ROOT, 'big-100k.md'), bigText(100000));
await fsp.writeFile(path.join(ROOT, 'big-500k.md'), bigText(500000));
const cleanup = () => fsp.rm(WORK, { recursive: true, force: true });   // this test's own temp directory

const launched = await launchElectronApp({ profilePrefix: 'electron-files-autosave-' });
if (launched.skip) { console.log(`SKIP: ${launched.skip}`); await cleanup(); process.exit(0); }
const { app, page, close } = launched;

const disk = (name) => fs.readFileSync(path.join(ROOT, name), 'utf8');
const tid = (id) => page.locator(`[data-testid="${id}"]`);
const waitFor = async (fn, ms = 8000, step = 60) => { const end = Date.now() + ms; let last; while (Date.now() < end) { last = await fn(); if (last) return last; await sleep(step); } return last; };
const fileRow = (rel) => page.locator(`[data-testid="files-section"] .sc-row:has([data-file-path="${rel}"])`).first();
const editorValue = () => page.evaluate(() => { const el = document.querySelector('[data-testid="documents-pane-left"] .sc-editor-cm'); return el && el.editorSurface ? el.editorSurface.value : null; });
const focusEnd = () => page.evaluate(() => { const s = document.querySelector('[data-testid="documents-pane-left"] .sc-editor-cm').editorSurface; s.focus(); const end = s.value.length; s.setSelectionRange(end, end); });
const type = async (text) => { await focusEnd(); await page.keyboard.insertText(text); };
const open = async (name, timeout = 8000) => { await fileRow(name).click(); return waitFor(async () => { const v = await editorValue(); return v !== null && (await page.evaluate((n) => (document.querySelector('[data-testid="documents-pane-left"]')?.firstElementChild?.textContent || '').includes(n), name)) && v === disk(name); }, timeout); };
const setMode = (settings) => page.evaluate(async (s) => { const m = await import('/src/utils/filesAutoSave.js'); m.setFilesAutoSave((old) => ({ ...old, ...s })); return m.getFilesAutoSave(); }, settings);
const NO_TIERS = [{ lines: 5000000, mode: 'afterDelay', delay: 200 }, { lines: 5000000, mode: 'afterDelay', delay: 200 }, { lines: 5000000, mode: 'afterDelay', delay: 200 }];
const marks = () => page.evaluate(() => ({ status: !!document.querySelector('[data-testid="status-bar-unsaved"]'), tab: document.querySelectorAll('[data-testid="tab-modified"]').length, tree: document.querySelectorAll('[data-testid="files-modified"]').length, letters: Array.from(document.querySelectorAll('[data-testid="tab-modified"], [data-testid="files-modified"]')).map((el) => `${el.textContent}:${el.dataset.change}:${el.getAttribute('title')}`).join(), dots: (document.querySelector('[data-testid="document-sidebar"]').textContent + document.querySelector('[data-testid="documents-pane-left"]').firstElementChild.textContent).includes('●'), statusText: document.querySelector('[data-testid="status-bar-unsaved"]')?.textContent || '' }));
const dialogShown = () => tid('unsaved-files-dialog').count();
const numbers = {};

try {
  const stubbed = await app.evaluate(({ dialog, shell }, { root, trash }) => {
    const nodeFs = process.mainModule.require('fs');
    const nodePath = process.mainModule.require('path');
    global.__filesTest = { picks: [root], trashed: [], quitAnswers: [], quitAsked: [] };
    dialog.showOpenDialog = async () => { const pick = global.__filesTest.picks.shift(); return pick ? { canceled: false, filePaths: [pick] } : { canceled: true, filePaths: [] }; };
    dialog.showMessageBoxSync = (_win, options) => { global.__filesTest.quitAsked.push(options.buttons.join('|')); return global.__filesTest.quitAnswers.length ? global.__filesTest.quitAnswers.shift() : 2; };
    shell.trashItem = async (absolute) => { global.__filesTest.trashed.push(absolute); nodeFs.renameSync(absolute, nodePath.join(trash, `${global.__filesTest.trashed.length}-${nodePath.basename(absolute)}`)); };
    shell.openPath = async () => '';
    shell.showItemInFolder = () => {};
    return shell.trashItem.toString().includes('__filesTest') && dialog.showMessageBoxSync.toString().includes('quitAsked');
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

  // --- the default: after a delay of 1 s (what Files always did) ---------------------------------------------------
  const defaults = await page.evaluate(async () => (await import('/src/utils/filesAutoSave.js')).getFilesAutoSave());
  check('the default is After delay, 1000 ms (nothing changes on upgrade), with the three size tiers', defaults.mode === 'afterDelay' && defaults.delay === 1000 && defaults.tiers.map((t) => `${t.lines}:${t.mode}`).join() === '20000:afterDelay,100000:onFocusChange,500000:off', JSON.stringify(defaults));
  check('a.md opens', (await open('a.md')) === true);
  await type('one ');
  await sleep(250);
  let m = await marks();
  check('typing marks the file changed at once: "Unsaved" in the status bar, and "M" (tooltip "Unsaved changes") on its tab and on its row in the tree - no dot anywhere', m.status && m.statusText === 'Unsaved' && m.tab === 1 && m.tree === 1 && m.letters === 'M:unsaved:Unsaved changes,M:unsaved:Unsaved changes' && !m.dots && disk('a.md') === '# a.md\n', JSON.stringify(m));
  const sameStyle = await page.evaluate(() => { const a = getComputedStyle(document.querySelector('[data-testid="tab-modified"]')); const b = getComputedStyle(document.querySelector('[data-testid="files-modified"]')); return a.color === b.color && a.fontWeight === b.fontWeight && a.fontSize === b.fontSize; });
  check('the tab\'s "M" has the tree\'s style', sameStyle === true);
  check('...and about a second later it is written, the marks gone', (await waitFor(() => disk('a.md') === '# a.md\none ', 5000)) === true && (await waitFor(async () => { const x = await marks(); return !x.status && x.tab === 0 && x.tree === 0; }, 3000)) === true, disk('a.md'));

  // --- Off: Cmd / Ctrl+S only ---------------------------------------------------------------------------------------
  await setMode({ mode: 'off' });
  await type('two ');
  await sleep(2600);
  m = await marks();
  check('Off: nothing is written while typing or after it (2.6 s later the file is as it was); it is marked unsaved', disk('a.md') === '# a.md\none ' && m.status && m.tab === 1 && m.tree === 1, disk('a.md'));
  await page.keyboard.press(`${MOD}+s`);
  check(`Off: ${MOD}+S saves the file, and the marks go`, (await waitFor(() => disk('a.md') === '# a.md\none two ', 5000)) === true && (await waitFor(async () => !(await marks()).status, 3000)) === true, disk('a.md'));
  // unsaved edits AND an outside change: the notice, and "M" says both
  await type('mine ');
  await fsp.writeFile(path.join(ROOT, 'a.md'), '# a.md\nchanged outside\n');
  await tid('document-file-conflict').waitFor({ timeout: 8000 });
  m = await marks();
  check('both: the Keep mine / Reload theirs notice, and "M" with "Unsaved changes · also changed outside Jacarium" on the row and the tab', m.letters === 'M:both:Unsaved changes · also changed outside Jacarium,M:both:Unsaved changes · also changed outside Jacarium' && disk('a.md') === '# a.md\nchanged outside\n', JSON.stringify(m));
  await tid('file-conflict-keep-mine').click();
  check('Keep mine still writes the editor\'s text (in Off mode too), and the "M" goes', (await waitFor(() => disk('a.md') === '# a.md\none two mine ', 5000)) === true && (await waitFor(async () => (await marks()).tree === 0 && (await marks()).tab === 0, 4000)) === true, disk('a.md'));
  await type('theirs? ');
  await fsp.writeFile(path.join(ROOT, 'a.md'), '# a.md\none two ');
  await tid('document-file-conflict').waitFor({ timeout: 8000 });
  await tid('file-conflict-reload-theirs').click();
  check('Reload theirs still shows the file as it is on disk; no "M" is left', (await waitFor(async () => (await editorValue()) === '# a.md\none two ' && (await marks()).tree === 0 && !(await marks()).status, 5000)) === true, await editorValue());
  // the "M" sits on the tab's title line, right after the name - also when the name is long
  {
    const LONG = `${'a very long file name that goes on and on '.repeat(3).trim()}.md`;
    await fsp.writeFile(path.join(ROOT, LONG), '# long\n');
    await fileRow(LONG).waitFor({ timeout: 8000 });
    await fileRow(LONG).click();
    await tid('unsaved-files-dialog').waitFor({ timeout: 800 }).catch(() => {});
    if (await dialogShown()) await tid('unsaved-discard').click();
    await waitFor(async () => (await editorValue()) === '# long\n', 6000);
    await type('x');
    await sleep(300);
    const place = await page.evaluate(() => {
      const mark = document.querySelector('[data-testid="tab-modified"]'); if (!mark) return null;
      const line = mark.closest('[data-testid="tab-title-line"]'); const name = line.querySelector('[data-tab-unavailable], span.font-medium') || line.firstElementChild;
      const tab = mark.closest('[draggable="true"]'); const sub = tab.querySelector('[data-tab-library="fs"]');
      const a = mark.getBoundingClientRect(); const n = name.getBoundingClientRect(); const t = tab.getBoundingClientRect(); const s = sub ? sub.getBoundingClientRect() : null;
      return { afterName: a.left >= n.right - 0.5, sameLine: Math.abs((a.top + a.bottom) / 2 - (n.top + n.bottom) / 2) <= 2, aboveSubtitle: !s || a.bottom <= s.top + 1, inTab: a.right <= t.right + 0.5 && a.width > 0, gap: Math.round(a.left - n.right) };
    });
    check('on a tab with a long file name the "M" is on the title line, right after the name, centred with it, above the folder line, and not cut off', !!place && place.afterName && place.sameLine && place.aboveSubtitle && place.inTab && place.gap <= 12, JSON.stringify(place));
    await page.keyboard.press(`${MOD}+s`);
    await waitFor(async () => (await marks()).tab === 0, 4000);
    await open('a.md');
  }
  // leaving the file: no question - the edits stay in the tab's buffer (every file tab has its own)
  await type('three ');
  await fileRow('b.md').click();
  check('Off: switching to another file with unsaved edits asks NOTHING: the other file opens, nothing is written, the tab left keeps its "M"', (await waitFor(async () => (await editorValue()) === '# b.md\n', 5000)) === true && (await dialogShown()) === 0 && disk('a.md') === '# a.md\none two ' && (await marks()).tab === 1 && (await marks()).tree === 1, `${await editorValue()} / ${disk('a.md')} / ${JSON.stringify(await marks())}`);
  await type('bee ');
  await fileRow('a.md').click();
  check('...and back: its edits are there; both tabs are marked, nothing was written', (await waitFor(async () => (await editorValue()) === '# a.md\none two three ', 5000)) === true && (await dialogShown()) === 0 && disk('a.md') === '# a.md\none two ' && disk('b.md') === '# b.md\n' && (await marks()).tab === 2 && (await marks()).status, `${await editorValue()} / ${JSON.stringify(await marks())}`);
  await page.keyboard.press(`${MOD}+Alt+s`);
  check('Save All writes the file shown and the one in the background; the marks go', (await waitFor(async () => disk('a.md') === '# a.md\none two three ' && disk('b.md') === '# b.md\nbee ' && (await marks()).tab === 0, 6000)) === true, `${disk('a.md')} / ${disk('b.md')} / ${JSON.stringify(await marks())}`);
  // closing the tab
  await type('four ');
  await page.locator('[data-testid="documents-pane-left"] [draggable="true"]', { hasText: 'a.md' }).first().locator('button[title="Close tab"]').click();
  check('Off: closing the tab of an unsaved file asks too', (await waitFor(async () => (await dialogShown()) === 1, 4000)) === true);
  await tid('unsaved-save').click();
  check('...Save writes it and closes the tab', (await waitFor(async () => disk('a.md') === '# a.md\none two three four ' && !/a\.md/.test(await page.evaluate(() => document.querySelector('[data-testid="documents-pane-left"]').firstElementChild.textContent)), 5000)) === true, disk('a.md'));

  // --- On focus change -----------------------------------------------------------------------------------------------
  await setMode({ mode: 'onFocusChange' });
  check('c.md opens', (await open('c.md')) === true);
  await type('focus ');
  await sleep(1800);
  check('On focus change: nothing is written while the editor has the focus', disk('c.md') === '# c.md\n' && (await marks()).status);
  await tid('files-tree').focus();
  check('...it is written when the editor loses the focus', (await waitFor(() => disk('c.md') === '# c.md\nfocus ', 5000)) === true, disk('c.md'));
  await type('again ');
  await fileRow('b.md').click();
  check('...and when the tab is left - without asking', (await waitFor(async () => disk('c.md') === '# c.md\nfocus again ' && (await editorValue()) === '# b.md\nbee ', 5000)) === true && (await dialogShown()) === 0, disk('c.md'));

  // --- On window change ------------------------------------------------------------------------------------------------
  await setMode({ mode: 'onWindowChange' });
  await type('window ');
  await tid('files-tree').focus();
  await sleep(1800);
  check('On window change: neither typing nor leaving the editor writes the file', disk('b.md') === '# b.md\nbee ' && (await marks()).status, disk('b.md'));
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  check('...it is written when the window loses the focus', (await waitFor(() => disk('b.md') === '# b.md\nbee window ', 5000)) === true, disk('b.md'));

  // --- by size: the rule follows the file as it grows ---------------------------------------------------------------------
  await setMode({ mode: 'afterDelay', delay: 400, tiers: [{ lines: 1000, mode: 'afterDelay', delay: 3000 }, { lines: 1200, mode: 'onFocusChange', delay: 3000 }, { lines: 1400, mode: 'off', delay: 3000 }] });
  check('grow.md opens', (await open('grow.md')) === true);
  await type('small ');
  check('a small file follows the chosen mode (after 400 ms); the status bar shows no rule note', (await waitFor(() => disk('grow.md') === '# grow.md\nsmall ', 4000)) === true && (await tid('status-bar-autosave-rule').count()) === 0);
  await type(`\n${'filler line\n'.repeat(1500)}`);
  await sleep(1800);
  const note = await waitFor(async () => ((await tid('status-bar-autosave-rule').count()) ? (await tid('status-bar-autosave-rule').textContent()).trim() : null), 5000);
  check('grown past the top tier (1,400 lines) the rule switches at once: "Auto save off (large file) – press ⌘S to save" in the status bar (Ctrl+S off a Mac)', note === `Auto save off (large file) – press ${process.platform === 'darwin' ? '⌘S' : 'Ctrl+S'} to save`, String(note));
  const grownOnDisk = disk('grow.md').length;
  await type('tail');
  await sleep(1500);
  check('...and typing in it is no longer written on a timer', disk('grow.md').length === grownOnDisk && !disk('grow.md').endsWith('tail') && (await marks()).status);
  await page.keyboard.press(`${MOD}+s`);
  check(`...until ${MOD}+S`, (await waitFor(() => disk('grow.md').endsWith('tail'), 5000)) === true);

  // --- the setting is kept on this device ------------------------------------------------------------------------------------
  await setMode({ mode: 'onFocusChange', delay: 2500 });
  await page.reload();
  await tid('files-section').waitFor({ timeout: 30000 });
  const kept = await page.evaluate(async () => (await import('/src/utils/filesAutoSave.js')).getFilesAutoSave());
  check('after a reload the mode, the delay and the tiers are what was chosen', kept.mode === 'onFocusChange' && kept.delay === 2500 && kept.tiers.map((t) => t.lines).join() === '1000,1200,1400', JSON.stringify(kept));
  await page.evaluate(async () => { (await import('/src/utils/filesAutoSave.js')).resetFilesAutoSaveTiers(); });
  check('Reset to defaults brings the tiers back', (await page.evaluate(async () => (await import('/src/utils/filesAutoSave.js')).getFilesAutoSave().tiers.map((t) => t.lines).join())) === '20000,100000,500000');

  // --- the numbers: big files, After delay against Off ---------------------------------------------------------------------------
  for (const [name, label] of [['big-100k.md', '100k'], ['big-500k.md', '500k']]) {
    for (const mode of ['afterDelay', 'off']) {
      await setMode({ mode, delay: 1000, tiers: NO_TIERS });
      const openStart = Date.now();
      const opened = await open(name, 90000);
      const openMs = Date.now() - openStart;
      if (!opened) { numbers[`${label}.${mode}`] = { opened: false, openMs }; check(`${label} lines, ${mode}: the file opens`, false, `${openMs} ms`); continue; }
      await focusEnd();
      const before = fs.statSync(path.join(ROOT, name)).mtimeMs;
      let writes = 0; let last = before;
      const poll = setInterval(() => { try { const t = fs.statSync(path.join(ROOT, name)).mtimeMs; if (t !== last) { writes += 1; last = t; } } catch { /* mid-rename */ } }, 50);
      const latencies = [];
      for (let i = 0; i < 12; i++) {
        const t0 = Date.now();
        await page.keyboard.insertText('x');
        await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
        latencies.push(Date.now() - t0);
        await sleep(250);
      }
      await sleep(2500);
      clearInterval(poll);
      const sorted = latencies.slice().sort((x, y) => x - y);
      const saveStart = Date.now();
      await type('!');
      await page.keyboard.press(`${MOD}+s`);
      const saved = await waitFor(() => disk(name).endsWith('!'), 60000, 25);
      const saveMs = Date.now() - saveStart;
      numbers[`${label}.${mode}`] = { openMs, typingMedianMs: sorted[Math.floor(sorted.length / 2)], typingMaxMs: sorted[sorted.length - 1], writesWhileTyping: writes, saveMs };
      check(`${label} lines, ${mode === 'off' ? 'Off' : 'After delay'}: ${mode === 'off' ? 'no write while typing' : 'written while typing'}; ${MOD}+S saves`, saved === true && (mode === 'off' ? writes === 0 : writes >= 1), JSON.stringify(numbers[`${label}.${mode}`]));
    }
  }
  console.log(`NUMBERS ${JSON.stringify(numbers)}`);

  // --- closing the Files section, and the window, with an unsaved file ----------------------------------------------------------------
  await setMode({ mode: 'off', tiers: NO_TIERS });
  check('a.md opens again', (await open('a.md')) === true);
  await type('five ');
  await page.locator('[data-testid="files-header"] button[aria-label="Menu"]').click();
  await page.locator('.sc-menu button', { hasText: 'Close folder' }).click();
  check('closing the Files section with an unsaved file asks first', (await waitFor(async () => (await dialogShown()) === 1, 4000)) === true);
  await tid('unsaved-cancel').click();
  await sleep(400);
  check('Cancel: the section and the file stay', (await tid('files-section').count()) === 1 && (await editorValue()) === '# a.md\none two three four five ' && disk('a.md') === '# a.md\none two three four ');
  await page.evaluate(() => { window.close(); });
  await sleep(900);
  const asked = await app.evaluate(() => global.__filesTest.quitAsked);
  check('closing the window with an unsaved file asks Save All / Don\'t Save / Cancel; Cancel keeps the window and the edits', asked.length === 1 && asked[0] === "Save All|Don't Save|Cancel" && (await editorValue()) === '# a.md\none two three four five ' && disk('a.md') === '# a.md\none two three four ', JSON.stringify(asked));
  await app.evaluate(() => { global.__filesTest.quitAnswers.push(0); });
  await page.evaluate(() => { window.close(); }).catch(() => {});
  check('Save All: the file is written before the window goes', (await waitFor(() => disk('a.md') === '# a.md\none two three four five ', 8000)) === true, disk('a.md'));
  check('...and then the window closes', (await waitFor(() => page.isClosed(), 8000)) === true);
} catch (error) {
  failed += 1;
  console.log(`FAIL: the test threw - ${error && error.stack}`);
  console.log(`NUMBERS (so far) ${JSON.stringify(numbers)}`);
  try { await page.screenshot({ path: path.join(os.tmpdir(), 'jacarium-files-autosave-failure.png') }); console.log(`(screenshot: ${path.join(os.tmpdir(), 'jacarium-files-autosave-failure.png')})`); } catch { /* no window */ }
} finally {
  await close();
  await cleanup();
}

console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
