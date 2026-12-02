/**
 * The long-document work in a PACKAGED desktop build (dist-electron/<platform>/Jacarium.app), through the
 * isolated driver (tests/helpers/packaged-app.mjs: launchElectron, a scratch profile, the mock keychain) - what
 * only the real build can show: the preview's lexer worker loading from the app's own files under its real
 * protocol, and everything around it working there.
 *
 *   1. the lexer worker: opening the preview of a 180,000-line document starts a worker from the app's bundle;
 *      the "Rendering preview" state shows; the main thread keeps answering; the preview follows the editor and
 *      shows what is typed; the worker is let go when idle;
 *   2. Find in the preview: its shortcut opens the Find bar, a match far away is gone to and marked in the
 *      rendered text (the CSS Custom Highlight API in this build's engine); Esc clears it;
 *   3. copying from the preview: everything selected (its shortcut), the copy is the whole document - given to
 *      the Clipboard API in slices; a selection across pages that hold nothing, copied in the copy event. The
 *      system clipboard itself is NOT written by default (it is the user's): with PACKAGED_REAL_CLIPBOARD=1 the
 *      copy goes to it for real, its text and HTML saved before and put back after;
 *   4. the worker's fallbacks in the real build: its script not loading (the worker's `error`), and no Worker
 *      at all - the preview opens the same, lexed on the main thread;
 *   6. the spell checker still at work: on for the session, a misspelt word under the pointer reaches the
 *      editor's menu with suggestions;
 *   5. PDF export of a long document end to end (rendered in slices): the PDF, with everything in it, and the
 *      renderer's event loop running throughout. With PREVIEW_HUGE=1 also a 100,000-line document: how long
 *      the export takes, how many pages, whether the print engine copes.
 *
 * Skips - saying which build it found and how to make one - when there is no packaged app for this platform and
 * this version, or the build cannot be isolated. Synthetic documents only.
 * Run: node tests/packaged-preview-export.test.mjs
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { testablePackagedApp, buildSupportsUserDataOverride, launchPackagedApp } from './helpers/packaged-app.mjs';
import { createNewDocument, setEditorText, exportDocumentPdf, sleep } from './helpers/electron-app.mjs';
import { openTabMenu } from './helpers/tab-side-preview-scenario.mjs';
import { inspectPdf, pageOf } from './helpers/pdf-inspect.mjs';
import { FULL_FEATURE_DOC } from './helpers/pdf-export-fixtures.mjs';
import { previewPerfFixture } from './helpers/preview-perf-fixture.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail !== '' ? ' | ' + String(detail).slice(0, 1000) : ''}`); if (!ok) failed++; };
if (process.env.SKIP_BROWSER_TESTS || process.env.SKIP_ELECTRON_TESTS) { console.log('SKIP: SKIP_BROWSER_TESTS / SKIP_ELECTRON_TESTS is set'); process.exit(0); }
const { app: target, skip } = testablePackagedApp();
if (skip) { console.log(`SKIP: ${skip}`); process.exit(0); }
if (!buildSupportsUserDataOverride(target.asar)) { console.log('SKIP: this packaged build cannot be isolated (it does not honour JACARIUM_USER_DATA_DIR when packaged)'); process.exit(0); }
console.log(`packaged app: ${path.relative(REPO, target.executablePath)} (${target.platform} ${target.version})`);

const HUGE = !!process.env.PREVIEW_HUGE;
const REAL_CLIPBOARD = !!process.env.PACKAGED_REAL_CLIPBOARD;
const SECTIONS = 4000;
const long = previewPerfFixture({ sections: SECTIONS });
const HEADER = 'Example Runbook · internal copy';
const FOOTER = 'Generated for the example team';
const LEFT = '[data-testid="documents-pane-left"]';
const EDITOR = `${LEFT} .sc-editor-cm`;
const VIEW = '[data-testid="documents-pane-right"] [data-testid="side-preview"] .markdown-preview';
const keep = process.env.PDF_EXPORT_KEEP_DIR || null;
const outDir = keep || mkdtempSync(path.join(tmpdir(), 'packaged-preview-export-'));

// a long text into the editor as one paste (megabytes typed through the keyboard's insertText end the driver's
// connection to the page; a short one goes in with the helper's real input)
const setLongText = async (page, text) => {
  await page.locator('.sc-editor-cm .cm-content').first().click();
  await page.evaluate((value) => { const surface = document.querySelector('.sc-editor-cm').editorSurface; surface.focus(); const view = surface.view; view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: value }, selection: { anchor: 0 }, userEvent: 'input.paste' }); }, text);
  await page.waitForTimeout(1500);
};
const settle = async (page) => { for (let i = 0; i < 6; i++) { const b = page.getByRole('button', { name: /^Got it!$/ }); if (await b.count()) { await b.first().click().catch(() => {}); break; } await sleep(250); } };
const tabId = (page) => page.evaluate((sel) => document.querySelector(`${sel} [data-testid="document-tab"]`)?.getAttribute('data-tab-id') || null, LEFT);
const editorTo = (page, marker) => page.evaluate(([sel, m]) => { const s = document.querySelector(sel).editorSurface; const at = s.value.indexOf(m); s.view.scrollDOM.scrollTop = s.view.lineBlockAt(at).top + s.view.documentPadding.top; return at; }, [EDITOR, marker]);
const inView = (page, text) => page.evaluate(([sel, t]) => { const v = document.querySelector(sel); if (!v) return false; const box = v.getBoundingClientRect(); const p = Array.from(v.querySelectorAll('[data-source-line]')).filter((x) => !x.classList.contains('md-page-pending')).find((x) => x.textContent.includes(t)); if (!p) return false; const r = p.getBoundingClientRect(); return r.bottom > box.top && r.top < box.bottom; }, [VIEW, text]);
// (the preview glides to where its editor is - motion is not reduced in this build: asked until it is there)
// (the editor is put there again while waiting: after a reload it first goes to the place it remembers)
const comesIntoView = async (page, text, ms = 12000) => { for (let waited = 0; waited < ms; waited += 500) { if (await inView(page, text)) return true; if (waited % 2000 === 1500) await editorTo(page, text); await sleep(500); } return inView(page, text); };
const shape = (page) => page.evaluate((sel) => { const v = document.querySelector(sel); return v ? { virtual: v.classList.contains('md-virtual'), pages: v.children.length, filled: Array.from(v.children).filter((p) => !p.classList.contains('md-page-pending')).length, elements: v.getElementsByTagName('*').length } : null; }, VIEW);
const watchLoop = (page) => page.evaluate(() => {
  window.__loop = { longest: 0, last: performance.now(), on: true, indicator: false };
  const tick = () => { const now = performance.now(); window.__loop.longest = Math.max(window.__loop.longest, now - window.__loop.last); window.__loop.last = now; if (window.__loop.on) setTimeout(tick, 0); };
  setTimeout(tick, 0);
  window.__loopWatch = new MutationObserver(() => { if (document.querySelector('[data-testid="preview-rendering"]')) window.__loop.indicator = true; });
  window.__loopWatch.observe(document.body, { childList: true, subtree: true });
});
const endLoop = (page) => page.evaluate(() => { window.__loop.on = false; window.__loopWatch.disconnect(); return { longest: Math.round(window.__loop.longest), indicator: window.__loop.indicator }; });
async function openSide(page) {
  const id = await tabId(page);
  await watchLoop(page);
  await openTabMenu(page, 'left', String(id));
  await sleep(150);
  await page.evaluate(() => { window.__loop.longest = 0; window.__loop.last = performance.now(); });
  const t0 = Date.now();
  await page.locator('[data-testid="tab-preview-other-pane"]').click();
  await page.waitForFunction((sel) => { const v = document.querySelector(sel); return v && v.querySelectorAll('p[data-source-line]').length > 20; }, VIEW, { timeout: 120000 });
  return { ms: Date.now() - t0, ...(await endLoop(page)) };
}
// after a reload the side preview comes back by itself (or is opened): wait until it shows the document
async function sideShown(page) {
  await page.waitForSelector(`${EDITOR} .cm-content`, { timeout: 120000 });
  await settle(page);
  await sleep(1500);
  if (!(await page.locator(VIEW).count())) { const id = await tabId(page); await openTabMenu(page, 'left', String(id)); await page.locator('[data-testid="tab-preview-other-pane"]').click(); }
  await page.waitForFunction((sel) => { const v = document.querySelector(sel); return v && v.querySelectorAll('p[data-source-line]').length > 20; }, VIEW, { timeout: 120000 });
  await sleep(800);
}

let launched = null;
try {
  launched = await launchPackagedApp(target);
  const { app } = launched;
  const page = await app.firstWindow({ timeout: 120000 });
  page.setDefaultTimeout(120000);
  const errors = [];
  page.on('pageerror', (e) => { errors.push(e.message); });
  const workers = { started: 0, closed: 0, urls: [] };
  page.on('worker', (w) => { workers.started += 1; workers.urls.push(w.url()); w.on('close', () => { workers.closed += 1; }); });
  await sleep(3000);
  await settle(page);
  const where = await page.evaluate(() => ({ protocol: location.protocol, packaged: !/localhost|127\.0\.0\.1/.test(location.host || ''), worker: typeof Worker, highlights: typeof CSS !== 'undefined' && !!CSS.highlights }));
  console.log(`INFO: the app's page is served over ${where.protocol} (Worker: ${where.worker}; CSS highlights: ${where.highlights})`);
  check('the app\'s page comes from the build itself (not a dev server)', where.packaged && where.protocol !== 'http:' && where.protocol !== 'https:', JSON.stringify(where));

  // ---- 1. the lexer worker
  check('a new document opens on the empty profile', await createNewDocument(page));
  await setLongText(page, long.text);
  await sleep(2500);
  check(`the editor holds the ${long.lines}-line document (${Math.round(long.text.length / 1048576 * 10) / 10} MB)`, await page.evaluate(([sel, n]) => document.querySelector(sel).editorSurface.value.length === n, [EDITOR, long.text.length]));
  const before = workers.started;
  const opened = await openSide(page);
  const lexWorker = workers.urls.slice(before).find((u) => /previewLexWorker/.test(u)) || '';
  check(`opening its preview starts the lexer worker from the app's own files (${lexWorker.replace(/^.*\/(dist|app\.asar)\//, '.../$1/') || 'none'}) and shows the "Rendering preview" state`, workers.started - before === 1 && /previewLexWorker-[\w-]+\.js$/.test(lexWorker) && lexWorker.startsWith(where.protocol) && opened.indicator === true, JSON.stringify({ workers, opened }));
  check(`the preview opened in ${opened.ms} ms and the main thread kept answering: the longest stretch its event loop did not run in was ${opened.longest} ms`, opened.longest < 600 && opened.ms < 15000, JSON.stringify(opened));
  let s = await shape(page);
  check(`it is the virtual preview (${s.pages} pages, ${s.filled} filled, ${s.elements} elements)`, s.virtual && s.pages > 100 && s.filled >= 1 && s.elements < 9000, JSON.stringify(s));
  await editorTo(page, `EDITMARK-${SECTIONS / 2}-2`);
  await sleep(1200);
  check('it follows its editor: the paragraph at the editor\'s top, half way through the document, is in view in the preview (its page made from blocks lexed alone)', await comesIntoView(page, `EDITMARK-${SECTIONS / 2}-2`));
  await page.evaluate(([sel, m]) => { const surface = document.querySelector(sel).editorSurface; const at = surface.value.indexOf(m) + m.length; surface.focus(); surface.setSelectionRange(at, at); }, [EDITOR, `EDITMARK-${SECTIONS / 2}-2`]);
  const typedAt = Date.now();
  await page.keyboard.type(' typed in the packaged app');
  await page.waitForFunction((sel) => document.querySelector(sel).textContent.includes('typed in the packaged app'), VIEW, { timeout: 20000 }).catch(() => {});
  check(`typing shows in the preview (${Date.now() - typedAt} ms after the first key), with no further worker`, await page.evaluate((sel) => document.querySelector(sel).textContent.includes('typed in the packaged app'), VIEW) && workers.started - before === 1);
  for (let i = 0; i < 80 && workers.closed < workers.started; i++) await sleep(500);
  check(`the worker is let go once it has nothing left to do (${workers.started} started, ${workers.closed} ended); no page error`, workers.closed === workers.started && errors.length === 0, JSON.stringify({ workers, errors }));

  // ---- 2. Find in the preview
  await page.evaluate((sel) => { const v = document.querySelector(sel); v.scrollTop = 0; v.focus({ preventScroll: true }); }, VIEW);
  await sleep(300);
  await page.keyboard.press('ControlOrMeta+f');
  const RIGHT = '[data-testid="documents-pane-right"]';
  const findInput = page.locator(`${RIGHT} input[placeholder="Search..."]`);
  await findInput.waitFor({ state: 'visible', timeout: 10000 }).catch(() => {});
  const barOpen = await findInput.count();
  const needle = `EDITMARK-${SECTIONS - 10}-2`;
  if (barOpen) await findInput.fill(needle);
  await sleep(1800);
  const found = await page.evaluate(([sel, q]) => {
    const v = document.querySelector(sel);
    const box = v.getBoundingClientRect();
    const current = CSS.highlights ? CSS.highlights.get('preview-find-current') : null;
    const ranges = current ? Array.from(current) : [];
    const rect = ranges.length ? ranges[0].getBoundingClientRect() : null;
    return { there: v.textContent.includes(q), marked: ranges.length ? ranges[0].toString() : null, markInView: !!rect && rect.top >= box.top && rect.bottom <= box.bottom };
  }, [VIEW, needle]);
  check(`Find, opened from the preview with its shortcut: "${needle}" - ${SECTIONS - 10} sections away - is gone to and marked in the rendered text`, barOpen === 1 && found.there && found.marked === needle && found.markInView, JSON.stringify({ barOpen, found }));
  if (barOpen) await findInput.press('Escape');
  await sleep(400);
  check('Esc closes the bar and clears the marks', await page.evaluate(() => !document.querySelector('[data-testid="documents-pane-right"] input[placeholder="Search..."]') && !CSS.highlights.has('preview-find') && !CSS.highlights.has('preview-find-current')));

  // ---- 3. copying
  // (a) a selection across pages that hold nothing, through a copy event with its own data (no system clipboard)
  const across = await page.evaluate(async (sel) => {
    const v = document.querySelector(sel);
    v.scrollTop = 0;
    for (let k = 0; k < 4; k++) await new Promise((r) => requestAnimationFrame(r));
    const start = Array.from(v.querySelectorAll('p')).find((p) => p.textContent.includes('EDITMARK-1-1'));
    const selection = document.getSelection();
    selection.removeAllRanges();
    selection.setBaseAndExtent(start.firstChild, 4, start.firstChild, 9);
    const goal = Math.round((v.scrollHeight - v.clientHeight) * 0.06);
    for (let i = 1; i <= 40; i++) { v.scrollTop = Math.round(goal * (i / 40)); for (let k = 0; k < 2; k++) await new Promise((r) => requestAnimationFrame(r)); }
    const box = v.getBoundingClientRect();
    const end = Array.from(v.querySelectorAll('p')).find((p) => /EDITMARK-\d+-\d/.test(p.textContent) && p.getBoundingClientRect().top > box.top + 100);
    selection.setBaseAndExtent(start.firstChild, 4, end.firstChild, 12);
    const pages = Array.from(v.children);
    const first = pages.findIndex((x) => x.contains(start));
    const last = pages.findIndex((x) => x.contains(end));
    const data = new DataTransfer();
    const event = new ClipboardEvent('copy', { clipboardData: data, bubbles: true, cancelable: true });
    end.dispatchEvent(event);
    const endSection = Number(/EDITMARK-(\d+)-/.exec(end.textContent)[1]);
    const text = data.getData('text/plain');
    const wanted = []; for (let n = 2; n < endSection; n += Math.max(1, Math.floor(endSection / 12))) wanted.push(`EDITMARK-${n}-2`);
    return { first, last, pendingBetween: pages.slice(first + 1, last).filter((x) => x.classList.contains('md-page-pending')).length, taken: event.defaultPrevented, chars: text.length, html: data.getData('text/html').length, missing: wanted.filter((m) => !text.includes(m)), wanted: wanted.length, endSection };
  }, VIEW);
  check(`a selection from the first paragraph to section ${across.endSection} (pages ${across.first} to ${across.last}, ${across.pendingBetween} between holding nothing): the copy event carries everything between - ${across.chars} characters of text, and HTML`, across.taken && across.pendingBetween >= 1 && across.wanted >= 5 && across.missing.length === 0 && across.html > across.chars, JSON.stringify(across));
  // (b) everything: built in slices and given to the Clipboard API - whose write is watched here, not made
  await page.evaluate(() => {
    window.__written = null;
    const read = async (items) => { const out = {}; for (const item of items) for (const type of item.types) out[type] = await (await item.getType(type)).text(); window.__written = out; };
    window.__realWrite = navigator.clipboard.write ? navigator.clipboard.write.bind(navigator.clipboard) : null;
    try { Object.defineProperty(navigator.clipboard, 'write', { configurable: true, writable: true, value: read }); } catch { navigator.clipboard.write = read; }
  });
  await page.evaluate((sel) => { document.getSelection().removeAllRanges(); document.querySelector(sel).focus({ preventScroll: true }); }, VIEW);
  await page.keyboard.press('ControlOrMeta+a');
  const selected = await page.evaluate((sel) => { const v = document.querySelector(sel); const sl = document.getSelection(); const r = sl.rangeCount ? sl.getRangeAt(0) : null; return !!r && r.startContainer === v && r.endContainer === v && r.endOffset === v.childNodes.length; }, VIEW);
  await page.evaluate((sel) => { const v = document.querySelector(sel); v.dispatchEvent(new ClipboardEvent('copy', { clipboardData: new DataTransfer(), bubbles: true, cancelable: true })); }, VIEW);
  await page.waitForFunction(() => !!window.__written && typeof window.__written['text/plain'] === 'string', null, { timeout: 120000 }).catch(() => {});
  const all = await page.evaluate(() => { const w = window.__written || {}; const t = w['text/plain'] || ''; return { chars: t.length, html: (w['text/html'] || '').length, first: /Operations runbook/.test(t.slice(0, 200)), last: /ENDMARK\s*$/.test(t), typed: t.includes('typed in the packaged app'), sections: (t.match(/^Section \d+:/gm) || []).length }; });
  check(`the select-all shortcut selects the preview; its copy is the whole document - ${all.chars} characters of text from its title to its last line, all ${SECTIONS} sections, what was typed - handed to the Clipboard API`, selected && all.first && all.last && all.typed && all.sections === SECTIONS && all.html > all.chars, JSON.stringify({ selected, all }));
  await page.evaluate(() => { document.getSelection().removeAllRanges(); if (window.__realWrite) { try { Object.defineProperty(navigator.clipboard, 'write', { configurable: true, writable: true, value: window.__realWrite }); } catch { /* as it is */ } } });
  // (c) the system clipboard, only when asked for: what it held (text and HTML) is put back
  if (REAL_CLIPBOARD) {
    const saved = await app.evaluate(({ clipboard }) => ({ text: clipboard.readText(), html: clipboard.readHTML() }));
    try {
      await page.evaluate((sel) => { document.querySelector(sel).focus({ preventScroll: true }); }, VIEW);
      await page.keyboard.press('ControlOrMeta+a');
      await page.keyboard.press('ControlOrMeta+c');
      let got = '';
      for (let i = 0; i < 120 && !/ENDMARK\s*$/.test(got); i++) { await sleep(500); got = await app.evaluate(({ clipboard }) => clipboard.readText()); }
      const html = await app.evaluate(({ clipboard }) => clipboard.readHTML());
      check(`PACKAGED_REAL_CLIPBOARD: the system clipboard holds the whole document after the copy (${got.length} characters of text, ${html.length} of HTML)`, /Operations runbook/.test(got.slice(0, 200)) && /ENDMARK\s*$/.test(got) && html.length > got.length);
    } finally {
      await app.evaluate(({ clipboard }, was) => { clipboard.write({ text: was.text, html: was.html }); }, saved);
    }
  } else {
    console.log('INFO: the system clipboard was not written (it is the user\'s): PACKAGED_REAL_CLIPBOARD=1 copies to it for real and puts its text and HTML back');
  }

  // ---- 4. the worker's fallbacks, in the real build
  const context = app.context();
  await context.addInitScript(() => {
    // the worker's script does not load: the worker is made for a file that is not there
    const Real = window.Worker;
    if (typeof Real === 'function' && !window.__workerBroken) { window.__workerBroken = true; window.Worker = function BrokenWorker(url, options) { return new Real(new URL('no-such-worker-script.js', String(url)), options); }; }
  });
  const startedBefore = workers.started;
  await page.reload({ waitUntil: 'load' });
  await sideShown(page);
  s = await shape(page);
  await editorTo(page, `EDITMARK-${SECTIONS / 2}-1`);
  await sleep(1500);
  check(`the worker's script does not load (${workers.urls.slice(startedBefore).map((u) => u.split('/').pop()).join(', ') || 'no worker made'}): the preview opens all the same - virtual, following the editor - the document lexed on the main thread`, s.virtual && s.filled >= 1 && await comesIntoView(page, `EDITMARK-${SECTIONS / 2}-1`) && await page.evaluate(() => window.__workerBroken === true), JSON.stringify({ s, urls: workers.urls.slice(startedBefore) }));
  await context.addInitScript(() => { try { Object.defineProperty(window, 'Worker', { value: undefined, configurable: true, writable: true }); } catch { window.Worker = undefined; } });
  const startedBefore2 = workers.started;
  await page.reload({ waitUntil: 'load' });
  await sideShown(page);
  s = await shape(page);
  await editorTo(page, `EDITMARK-${SECTIONS / 4}-1`);
  await sleep(1500);
  check('no Worker in the engine: the same, and no worker is started', s.virtual && s.filled >= 1 && await comesIntoView(page, `EDITMARK-${SECTIONS / 4}-1`) && workers.started === startedBefore2 && await page.evaluate(() => typeof Worker === 'undefined'), JSON.stringify({ s, started: workers.started - startedBefore2, worker: await page.evaluate(() => typeof Worker), there: await page.evaluate(([sel, t]) => document.querySelector(sel).textContent.includes(t), [VIEW, `EDITMARK-${SECTIONS / 4}-1`]) }));
  check('no page error through all of it', errors.length === 0, errors.join(' || '));
  await launched.close();
  launched = null;

  // ---- 5. PDF export, a fresh app
  launched = await launchPackagedApp(target);
  const page2 = await launched.app.firstWindow({ timeout: 120000 });
  page2.setDefaultTimeout(120000);
  await sleep(3000);
  await settle(page2);
  const exportOne = async (label, text, sections, timeoutMs) => {
    if (text.length > 400000) await setLongText(page2, text); else await setEditorText(page2, text);
    await sleep(2500);
    await watchLoop(page2);
    const t0 = Date.now();
    const pdf = await exportDocumentPdf(page2, { timeoutMs });
    const elapsed = Date.now() - t0;
    const loop = await endLoop(page2);
    check(`${label}: Export PDF produced a PDF`, !!pdf, pdf ? `${pdf.length} bytes in ${elapsed} ms` : `no PDF within ${timeoutMs} ms`);
    if (!pdf) return;
    writeFileSync(path.join(outDir, `${label.replace(/\W+/g, '-')}.pdf`), pdf);
    const info = await inspectPdf(pdf);
    const n = info.pages;
    console.log(`INFO: ${label}: ${text.split('\n').length} lines -> ${n} pages, ${Math.round(pdf.length / 1048576 * 10) / 10} MB, in ${Math.round(elapsed / 100) / 10} s; the longest stretch the renderer's event loop did not run in: ${loop.longest} ms`);
    check(`${label}: ${n} pages; the cover alone on page 1; header, footer and "i / n" on every page`, n >= 40 && /Cover page for the export tests/.test(info.pageTexts[0]) && !/Paragraph 1:/.test(info.pageTexts[0]) && info.pageTexts.every((t, i) => t.includes(HEADER) && t.includes(FOOTER) && t.includes(`${i + 1} / ${n}`)), `pages=${n}`);
    check(`${label}: the table of contents resolves to its headings' pages; the long part is there in order, its last line on the last page`, info.dests.overview === pageOf(info, 'Paragraph 1:') && info.dests.appendix > info.dests.procedure && (() => { const a = pageOf(info, 'EDITMARK-2-1'); const b = pageOf(info, `EDITMARK-${Math.floor(sections / 2)}-2`); const c = pageOf(info, `EDITMARK-${sections}-1`); return a > 0 && b > a && c > b && pageOf(info, 'ENDMARK') === n; })(), JSON.stringify({ dests: info.dests, end: pageOf(info, 'ENDMARK'), n }));
    check(`${label}: the window kept answering - no stretch of the renderer's event loop over 3 s (${loop.longest} ms)`, loop.longest < 3000, JSON.stringify(loop));
  };
  check('a new document opens on the empty profile (export)', await createNewDocument(page2));

  // ---- 6. the spell checker, still at work in this build (as tests/electron-spellcheck-live.test.mjs asks it of
  // the app run from source): a misspelling typed with real key events is flagged - the context menu's
  // parameters in the main process carry it - and the editor's own menu offers to add it to the dictionary.
  // (Suggestions come with it on Hunspell; macOS' checker may hand none on a fresh profile: logged, not asserted.)
  await page2.locator('.sc-editor-cm .cm-content').first().click();
  await page2.evaluate(() => { const surface = document.querySelector('.sc-editor-cm').editorSurface; surface.focus(); surface.select(); });
  await page2.keyboard.type('This sentense is typed here ', { delay: 20 });
  await sleep(2500);
  const spell = await launched.app.evaluate(({ BrowserWindow }) => {
    global.__spellProbe = null;
    const windows = BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed());
    for (const w of windows) w.webContents.on('context-menu', (_event, params) => { global.__spellProbe = { misspelledWord: params.misspelledWord, suggestions: params.dictionarySuggestions }; });
    return { enabled: windows[0].webContents.session.isSpellCheckerEnabled() };
  });
  const bridge = await page2.evaluate(async () => ({ attr: document.querySelector('.sc-editor-cm .cm-content')?.getAttribute('spellcheck'), languages: await window.electronAPI.spellcheck.getLanguages().catch((e) => ({ error: String(e) })), words: await window.electronAPI.spellcheck.listWords().catch(() => null) }));
  check('the spell checker is on for the session, the editor\'s text is marked for it (spellcheck="true"), and the bridge answers its languages and the custom words', spell.enabled === true && bridge.attr === 'true' && !!bridge.languages && !bridge.languages.error && Array.isArray(bridge.words), JSON.stringify({ spell, bridge }));
  const at = await page2.evaluate(() => {
    const surface = document.querySelector('.sc-editor-cm').editorSurface;
    const start = surface.value.indexOf('sentense');
    surface.focus();
    surface.setSelectionRange(start, start + 'sentense'.length);
    const walker = document.createTreeWalker(document.querySelector('.sc-editor-cm .cm-content'), 4);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) { const i = n.data.indexOf('sentense'); if (i !== -1) { const r = document.createRange(); r.setStart(n, i + 2); r.setEnd(n, i + 6); const box = r.getBoundingClientRect(); return { x: box.left + box.width / 2, y: box.top + box.height / 2 }; } }
    return null;
  });
  let flagged = null;
  let menu = { add: false, suggestions: [] };
  for (let attempt = 0; attempt < 4 && at && !(flagged && flagged.misspelledWord); attempt++) {
    await launched.app.evaluate(() => { global.__spellProbe = null; });
    await page2.mouse.click(at.x, at.y, { button: 'right' });
    for (let i = 0; i < 20 && !flagged; i++) { await sleep(150); flagged = await launched.app.evaluate(() => global.__spellProbe); }
    await sleep(500);
    menu = await page2.evaluate(() => ({ add: !!document.querySelector('[data-testid="spell-add-word"]'), suggestions: Array.from(document.querySelectorAll('[data-testid="spell-suggestion"]')).map((el) => el.textContent.trim()) }));
    if (!(flagged && flagged.misspelledWord)) { flagged = null; await page2.keyboard.press('Escape').catch(() => {}); await sleep(1500); }
  }
  console.log(`INFO: the checker's suggestions for "sentense": ${JSON.stringify(flagged ? flagged.suggestions : null)}; in the editor's menu: ${JSON.stringify(menu.suggestions)}`);
  check('a misspelling typed into the editor ("sentense") is flagged: the context menu\'s parameters carry it, and the editor\'s own menu offers "Add to dictionary"', !!flagged && flagged.misspelledWord === 'sentense' && Array.isArray(flagged.suggestions) && menu.add === true, JSON.stringify({ at, flagged, menu }));
  await page2.keyboard.press('Escape').catch(() => {});
  await sleep(300);
  await exportOne('a 5,000-line document', `${FULL_FEATURE_DOC}\n\n${previewPerfFixture({ sections: 90 }).text}`, 90, 420000);
  if (HUGE) {
    const big = previewPerfFixture({ sections: 2200 });
    await exportOne('a 100,000-line document', `${FULL_FEATURE_DOC}\n\n${big.text}`, 2200, 40 * 60 * 1000);
  } else {
    console.log('INFO: the 100,000-line export runs with PREVIEW_HUGE=1 (it takes minutes)');
  }
  await launched.close();
  launched = null;
} catch (error) {
  check('the run completed', false, error && error.stack ? error.stack.split('\n').slice(0, 6).join(' ') : String(error));
} finally {
  if (launched) await launched.close();
}

if (!keep) rmSync(outDir, { recursive: true, force: true });
else console.log(`PDFs kept in ${outDir}`);
console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
