/**
 * A file tab is as fast as a document tab, in the REAL Electron app
 * (tests/helpers/electron-app.mjs; a temp folder; the folder picker and the
 * trash are stand-ins in the app's main process).
 *
 * A file of the Files section opens in the same DocumentEditor and the same
 * preview as a document of the database, so everything done for long
 * documents applies to it: the incremental preview, the virtual preview of a
 * long one, the lexer worker, the adaptive pace. This test MEASURES that, the
 * same text (tests/helpers/preview-perf-fixture.mjs) once as a file and once
 * as a database document, at about 2,000, 20,000 and 100,000 lines:
 *
 *   open            a click on the row until the editor holds the whole text
 *   typing          keystroke -> next frame, p50 / p95, with the preview of
 *                   the document open in the other pane
 *   to the preview  a typed marker until the preview shows it
 *   save            the last keystroke until the text is stored (the file
 *                   on disk / the database record), the 1 s debounce included
 *
 * and checks that the file is in the same league as the document (generous
 * factors: a loaded machine on the development build must pass), that from
 * 20,000 lines the preview of BOTH is the virtual one and at 100,000 lines a
 * worker lexed it for both, and what is specific to files:
 *
 *   - typing in a file never touches the database's sync tracker;
 *   - the app's own saves are not reported as outside edits (no message, no
 *     "M", no conflict), also when saves follow each other closely;
 *   - an edit made by another app reloads the file with the editor's scroll
 *     position and caret where they were;
 *   - the previews of a file and of a document with the same text do not mix
 *     (each shows its own marker after switching tabs);
 *   - a file over the size limit is not opened: the status bar says
 *     "This file is too large to open here (N MB, limit M MB)".
 *
 * FILES_PERF_LINES=2000,20000,100000 chooses the sizes. The numbers are
 * printed as a table. SKIPs (exit 0) when the app cannot be launched.
 * Run: node tests/documents-files-performance-electron.test.mjs
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { launchElectronApp, sleep } from './helpers/electron-app.mjs';
import { previewPerfFixture } from './helpers/preview-perf-fixture.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const { LIMITS } = require(path.join(REPO, 'electron', 'fs-library.cjs'));

let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail ? ' | ' + String(detail).slice(0, 500) : ''}`); if (!ok) failed++; };
const SIZES = (process.env.FILES_PERF_LINES || '2000,20000,100000').split(',').map(Number).filter((n) => n > 0);
const pct = (arr, p) => { if (!arr.length) return 0; const s = [...arr].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };
const r1 = (n) => Math.round(n * 10) / 10;

const WORK = await fsp.realpath(await fsp.mkdtemp(path.join(os.tmpdir(), 'jacarium-files-perf-')));
const ROOT = path.join(WORK, 'Perf library');
await fsp.mkdir(ROOT);
await fsp.mkdir(path.join(WORK, 'trash'));
const fixtures = SIZES.map((lines) => { const f = previewPerfFixture({ sections: Math.max(1, Math.round((lines - 230) / 45.3)) }); return { want: lines, ...f, name: `perf-${lines}.md` }; });
for (const f of fixtures) await fsp.writeFile(path.join(ROOT, f.name), f.text);
// a file over the size limit (sparse text: only its size matters)
const TOO_BIG = LIMITS.maxFileBytes + 1024 * 1024;
{ const h = await fsp.open(path.join(ROOT, 'too-large.md'), 'w'); await h.truncate(TOO_BIG); await h.close(); }
const cleanup = () => fsp.rm(WORK, { recursive: true, force: true });   // this test's own temp directory

const launched = await launchElectronApp({ profilePrefix: 'electron-files-perf-' });
// (Files' Auto save makes big files save less often by default - above 100,000 lines only when the editor loses
// the focus. This test measures a file against a document under the same 1 s autosave, so the tiers are set aside.)
const SAME_AUTOSAVE = { mode: 'afterDelay', delay: 1000, tiers: [1, 2, 3].map(() => ({ lines: 5000000, mode: 'afterDelay', delay: 1000 })) };
if (launched.skip) { console.log(`SKIP: ${launched.skip}`); await cleanup(); process.exit(0); }
const { app, page, close } = launched;

const tid = (id) => page.locator(`[data-testid="${id}"]`);
const waitFor = async (fn, ms = 60000, step = 50) => { const end = Date.now() + ms; let last; while (Date.now() < end) { last = await fn(); if (last) return last; await sleep(step); } return last; };
const LEFT = '[data-testid="documents-pane-left"]';
const RIGHT = '[data-testid="documents-pane-right"]';
const EDITOR = `${LEFT} .sc-editor-cm`;
const PREVIEW = `${RIGHT} [data-testid="side-preview"] .markdown-preview`;
const editorLength = () => page.evaluate((sel) => { const el = document.querySelector(sel); return el && el.editorSurface ? el.editorSurface.value.length : -1; }, EDITOR);
const closeMenus = async () => { await page.keyboard.press('Escape').catch(() => {}); await page.mouse.click(900, 300).catch(() => {}); await sleep(150); };

/** Open the document's preview in the other pane (the tab's menu) and wait until it shows text. */
async function openSidePreview(tabId) {
  await closeMenus();
  await page.locator(`${LEFT} [data-testid="document-tab"][data-tab-id="${tabId}"]`).click({ button: 'right', position: { x: 24, y: 12 } });
  await tid('tab-preview-other-pane').click();
  await page.waitForFunction((sel) => { const v = document.querySelector(sel); return v && v.querySelectorAll('p').length > 3 && !document.querySelector('[data-testid="preview-rendering"]'); }, PREVIEW, { timeout: 180000 });
  await sleep(400);
}
async function closeSidePreview() {
  await closeMenus();
  const tab = page.locator(`${RIGHT} [data-testid="document-tab"]`).first();
  if (await tab.count()) { await tab.click({ button: 'right', position: { x: 24, y: 12 } }); await tid('tab-close-preview').click().catch(() => {}); }
  await sleep(300);
}
/** Put the caret after a marker, type `text` with real key events, and return the keystroke -> frame times. */
async function typeMeasured(marker, text) {
  await page.evaluate(([sel, m]) => {
    const s = document.querySelector(sel).editorSurface; const at = s.value.indexOf(m) + m.length;
    s.view.scrollDOM.scrollTop = Math.max(0, s.view.lineBlockAt(at).top - 120);
    s.focus(); s.setSelectionRange(at, at);
    window.__keys = []; let t0 = 0;
    const content = s.contentDOM;
    window.__keyDown = () => { t0 = performance.now(); };
    window.__keyInput = () => { const start = t0; requestAnimationFrame(() => window.__keys.push(performance.now() - start)); };
    content.addEventListener('keydown', window.__keyDown, true);
    content.addEventListener('input', window.__keyInput, true);
  }, [EDITOR, marker]);
  await sleep(200);
  await page.keyboard.type(text, { delay: 35 });
  await sleep(250);
  return page.evaluate((sel) => { const c = document.querySelector(sel).editorSurface.contentDOM; c.removeEventListener('keydown', window.__keyDown, true); c.removeEventListener('input', window.__keyInput, true); return window.__keys; }, EDITOR);
}

const rows = [];
try {
  if (!launched.skip) await launched.page.evaluate(async (v) => { (await import('/src/utils/filesAutoSave.js')).setFilesAutoSave(v); }, SAME_AUTOSAVE);
  const stubbed = await app.evaluate(({ dialog, shell }, { root, trash }) => {
    const nodeFs = process.mainModule.require('fs');
    const nodePath = process.mainModule.require('path');
    global.__filesTest = { picks: [root], trashed: [] };
    dialog.showOpenDialog = async () => { const pick = global.__filesTest.picks.shift(); return pick ? { canceled: false, filePaths: [pick] } : { canceled: true, filePaths: [] }; };
    shell.trashItem = async (absolute) => { global.__filesTest.trashed.push(absolute); nodeFs.renameSync(absolute, nodePath.join(trash, `${global.__filesTest.trashed.length}-${nodePath.basename(absolute)}`)); };
    return shell.trashItem.toString().includes('__filesTest');
  }, { root: ROOT, trash: path.join(WORK, 'trash') });
  if (!stubbed) throw new Error('the trash could not be replaced: stopping');

  // the same texts as database documents; the workers counted; the tracker's signals counted
  const ids = await page.evaluate(async (docs) => {
    const m = await import('/src/utils/documents.js');
    const out = {};
    for (const d of docs) out[d.name] = await m.createDocument({ title: `db ${d.name}`, content: d.text, category: 'General' });
    const W = window.Worker; window.__workers = 0;
    window.Worker = new Proxy(W, { construct(target, args) { window.__workers += 1; return new target(...args); } });
    const tracker = await import('/src/sync/tracker.js'); window.__tracked = 0; tracker.changeSignal.subscribe(() => { window.__tracked += 1; });
    localStorage.setItem('expandedDocumentCategories', JSON.stringify(['General']));
    return out;
  }, fixtures.map((f) => ({ name: f.name, text: f.text })));
  await page.reload();
  await page.waitForLoadState('domcontentloaded');
  await sleep(2500);
  await page.evaluate(async () => {
    const W = window.Worker; window.__workers = 0;
    window.Worker = new Proxy(W, { construct(target, args) { window.__workers += 1; return new target(...args); } });
    const tracker = await import('/src/sync/tracker.js'); window.__tracked = 0; tracker.changeSignal.subscribe(() => { window.__tracked += 1; });
  });

  // show Files over the folder
  await page.locator('[data-testid="documents-header"] button[aria-label="Menu"]').click();
  await tid('view-menu').hover();
  await tid('view-menu-files').click();
  await tid('storage-folder-choose').click();
  await tid('storage-folder-preview').waitFor({ timeout: 10000 });
  await tid('storage-folder-open').click();
  await tid('files-section').waitFor({ timeout: 10000 });

  for (const f of fixtures) {
    const result = {};
    for (const kind of ['document', 'file']) {
      const tabId = kind === 'file' ? `fs:${f.name}` : ids[f.name];
      const rowSel = kind === 'file' ? page.locator('[data-testid="files-section"] .sc-row', { hasText: f.name }).first() : page.locator('[data-document-list="true"] .sc-row', { hasText: `db ${f.name}` }).first();
      const workersBefore = await page.evaluate(() => window.__workers);
      // open
      let t = Date.now();
      await rowSel.click();
      await waitFor(async () => (await editorLength()) === f.chars, 120000, 20);
      const openMs = Date.now() - t;
      // the preview in the other pane
      t = Date.now();
      await openSidePreview(tabId);
      const previewMs = Date.now() - t;
      const preview = await page.evaluate((sel) => { const v = document.querySelector(sel); return { virtual: v.classList.contains('md-virtual'), workers: window.__workers }; }, PREVIEW);
      // typing, the preview open
      const trackedBefore = await page.evaluate(() => window.__tracked);
      const keys = await typeMeasured('EDITMARK-3-1', ' quick typing of a plain sentence for the measurement');
      // a marker, until the preview shows it
      const marker = `ZQ${kind === 'file' ? 'FILE' : 'DOC'}${f.want}MARK`;
      await page.evaluate(([sel, m]) => { const s = document.querySelector(sel).editorSurface; const at = s.value.indexOf(m) + m.length; s.focus(); s.setSelectionRange(at, at); }, [EDITOR, 'EDITMARK-3-2']);
      await page.keyboard.type(` ${marker}`, { delay: 10 });
      t = Date.now();
      await page.waitForFunction(([sel, m]) => document.querySelector(sel)?.textContent.includes(m), [PREVIEW, marker], { timeout: 120000, polling: 25 });
      const toPreviewMs = Date.now() - t;
      // stored
      const stored = kind === 'file'
        ? await waitFor(() => fs.readFileSync(path.join(ROOT, f.name), 'utf8').includes(marker), 60000, 25)
        : await waitFor(() => page.evaluate(async ([id, m]) => { const { db } = await import('/src/db/database.js'); const d = await db.documents.get(id); return !!d && d.content.includes(m); }, [tabId, marker]), 60000, 60);
      const saveMs = Date.now() - t;
      await sleep(1500);
      const tracked = (await page.evaluate(() => window.__tracked)) - trackedBefore;
      result[kind] = { openMs, previewMs, p50: r1(pct(keys, 0.5)), p95: r1(pct(keys, 0.95)), keys: keys.length, toPreviewMs, saveMs, stored: !!stored, virtual: preview.virtual, workers: preview.workers - workersBefore, tracked };
      rows.push({ lines: f.lines, kind, ...result[kind] });
      if (kind === 'file') {
        const quiet = await page.evaluate(() => ({ message: document.querySelector('[data-testid="status-bar-message"]')?.textContent.trim() || '', modified: document.querySelectorAll('[data-testid="files-modified"]').length, conflict: !!document.querySelector('[data-testid="document-file-conflict"]') }));
        check(`${f.lines} lines: the file's own saves are not reported as outside edits (no message, no "M", no conflict)`, quiet.message === '' && quiet.modified === 0 && !quiet.conflict, JSON.stringify(quiet));
      }
      await closeSidePreview();
    }
    const d = result.document; const fl = result.file;
    check(`${f.lines} lines: both were typed into (${fl.keys} / ${d.keys} keystrokes measured) and both were stored`, fl.keys >= 30 && d.keys >= 30 && fl.stored && d.stored, JSON.stringify(result));
    check(`${f.lines} lines: the file opens in the document's league (${fl.openMs} ms vs ${d.openMs} ms)`, fl.openMs <= d.openMs * 3 + 800, JSON.stringify(result));
    check(`${f.lines} lines: typing with the preview open - file p50 ${fl.p50} / p95 ${fl.p95} ms, document p50 ${d.p50} / p95 ${d.p95} ms`, fl.p50 <= Math.max(d.p50 * 2, d.p50 + 25) && fl.p95 <= Math.max(d.p95 * 2, d.p95 + 60), JSON.stringify(result));
    check(`${f.lines} lines: a typed marker reaches the preview as fast (${fl.toPreviewMs} ms vs ${d.toPreviewMs} ms)`, fl.toPreviewMs <= d.toPreviewMs * 2 + 1500, JSON.stringify(result));
    check(`${f.lines} lines: the save lands as fast (${fl.saveMs} ms vs ${d.saveMs} ms, the 1 s debounce included)`, fl.saveMs <= d.saveMs + 2500, JSON.stringify(result));
    check(`${f.lines} lines: the same preview path - virtual: file ${fl.virtual}, document ${d.virtual}; workers started: file ${fl.workers}, document ${d.workers}`, fl.virtual === d.virtual && (fl.workers > 0) === (d.workers > 0), JSON.stringify(result));
    if (f.lines >= 15000) check(`${f.lines} lines: the file's preview is the virtual one`, fl.virtual === true, JSON.stringify(fl));
    if (f.lines >= 90000) check(`${f.lines} lines: a worker lexed the file's preview (as the document's)`, fl.workers > 0 && d.workers > 0, JSON.stringify(result));
    check(`${f.lines} lines: typing in the file never touched the database's sync tracker (document: ${d.tracked} signals, file: ${fl.tracked})`, fl.tracked === 0, JSON.stringify(result));
  }

  // ---- the previews of a file and of a document with the same text do not mix ---------------------------------
  {
    const f = fixtures[Math.min(1, fixtures.length - 1)];
    const fileTab = `fs:${f.name}`; const docTab = ids[f.name];
    await page.locator(`${LEFT} [data-testid="document-tab"][data-tab-id="${fileTab}"]`).click();
    await waitFor(async () => (await editorLength()) > 0 && page.evaluate(([sel]) => document.querySelector(sel).editorSurface.value.includes('FILE'), [EDITOR]), 60000);
    await openSidePreview(fileTab);
    const inFile = await page.evaluate((sel) => document.querySelector(sel).textContent, PREVIEW);
    await closeSidePreview();
    await page.locator(`${LEFT} [data-testid="document-tab"][data-tab-id="${docTab}"]`).click();
    await waitFor(() => page.evaluate(([sel]) => document.querySelector(sel).editorSurface.value.includes('DOC'), [EDITOR]), 60000);
    await openSidePreview(docTab);
    const inDoc = await page.evaluate((sel) => document.querySelector(sel).textContent, PREVIEW);
    await closeSidePreview();
    check('the preview of the file shows the file\'s marker and the document\'s shows the document\'s (no cache shared between them)', new RegExp(`ZQFILE${f.want}MARK`).test(inFile) && !/ZQDOC/.test(inFile) && new RegExp(`ZQDOC${f.want}MARK`).test(inDoc) && !/ZQFILE/.test(inDoc));

    // ---- an outside edit reloads with the scroll position and the caret kept ----------------------------------
    await page.locator(`${LEFT} [data-testid="document-tab"][data-tab-id="${fileTab}"]`).click();
    await waitFor(() => page.evaluate(([sel]) => document.querySelector(sel).editorSurface.value.includes('FILE'), [EDITOR]), 60000);
    await sleep(1500);
    await page.evaluate(([sel]) => { const s = document.querySelector(sel).editorSurface; const at = s.value.indexOf('EDITMARK-20-1'); s.view.scrollDOM.scrollTop = s.view.lineBlockAt(at).top; s.focus(); s.setSelectionRange(at, at + 8, 'none', { scrollIntoView: false }); }, [EDITOR]);
    await sleep(800);   // (the editor measures the lines now in view: the position is read once it has settled)
    const before = await page.evaluate(([sel]) => { const s = document.querySelector(sel).editorSurface; return { top: s.view.scrollDOM.scrollTop, from: s.selectionStart, to: s.selectionEnd, length: s.value.length }; }, [EDITOR]);
    const onDisk = fs.readFileSync(path.join(ROOT, f.name), 'utf8');
    await fsp.writeFile(path.join(ROOT, f.name), `${onDisk}\nAPPENDED-OUTSIDE by another app.\n`);
    const reloaded = await waitFor(() => page.evaluate(([sel]) => document.querySelector(sel).editorSurface.value.includes('APPENDED-OUTSIDE'), [EDITOR]), 20000);
    const after = await page.evaluate(([sel]) => { const s = document.querySelector(sel).editorSurface; return { top: s.view.scrollDOM.scrollTop, from: s.selectionStart, to: s.selectionEnd, length: s.value.length }; }, [EDITOR]);
    check('an edit made by another app reloads the open file', reloaded === true && after.length > before.length);
    check('...with the editor\'s scroll position and the caret where they were', Math.abs(after.top - before.top) <= 4 && after.from === before.from && after.to === before.to, JSON.stringify({ before, after }));
    check('...and the status bar says so', /1 file changed outside Jacarium · reloaded/.test((await tid('status-bar-message').textContent()).trim()));
  }

  // ---- a file over the limit is not opened, and says why ------------------------------------------------------
  {
    const lengthBefore = await editorLength();
    await page.locator('[data-testid="files-section"] .sc-row', { hasText: 'too-large.md' }).first().click();
    const said = await waitFor(async () => { const t = (await tid('status-bar-message').textContent()).trim(); return /too large to open here/.test(t) ? t : null; }, 15000);
    const limitMb = Math.round(LIMITS.maxFileBytes / 1048576);
    check(`a file over the limit (${limitMb} MB) is not opened: the status bar says its size and the limit`, !!said && new RegExp(`This file is too large to open here \\(${Math.round(TOO_BIG / 1048576)} MB, limit ${limitMb} MB\\)`).test(said), String(said));
    check('...and the editor still shows the document it had', (await editorLength()) === lengthBefore && !/too-large\.md/.test(await page.evaluate((sel) => document.querySelector(sel)?.firstElementChild?.textContent || '', LEFT)));
  }

  console.log('\n  lines    kind       open ms  preview ms  typing p50  p95   to preview ms  save ms  virtual  workers');
  for (const r of rows) console.log(`  ${String(r.lines).padStart(6)}   ${r.kind.padEnd(9)} ${String(r.openMs).padStart(8)}  ${String(r.previewMs).padStart(10)}  ${String(r.p50).padStart(10)}  ${String(r.p95).padStart(4)}  ${String(r.toPreviewMs).padStart(13)}  ${String(r.saveMs).padStart(7)}  ${String(r.virtual).padStart(7)}  ${String(r.workers).padStart(7)}`);
} catch (error) {
  failed += 1;
  console.log(`FAIL: the test threw - ${error && error.stack}`);
  try { await page.screenshot({ path: path.join(os.tmpdir(), 'jacarium-files-perf-failure.png') }); console.log(`(screenshot: ${path.join(os.tmpdir(), 'jacarium-files-perf-failure.png')})`); } catch { /* no window */ }
} finally {
  await close();
  await cleanup();
}

console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
