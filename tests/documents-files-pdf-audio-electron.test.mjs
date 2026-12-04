#!/usr/bin/env node
/**
 * Files opens a PDF in the PDF viewer and an audio file in the audio player -
 * in the real desktop app, over a folder in a temp directory. Every fixture
 * is made here (a PDF built with pdf-lib, a near-silent WAV of raw PCM): no
 * real or copyrighted media.
 *
 * PDF (pdf.js):
 *   - opens with its page count; only the pages near the view are drawn (a
 *     PDF of 80 pages holds a handful of canvases); next / previous, the page
 *     field (type a number, Enter), Home / End;
 *   - zoom in / out, Fit width, Fit page, Actual size, rotate; View > Zoom
 *     acts on the PDF while it is the active pane;
 *   - Find (Cmd / Ctrl+F in the viewer): the matches are counted over all the
 *     pages and highlighted, Enter goes to the next;
 *   - the text can be selected (the text layer);
 *   - the PDF's JavaScript does NOT run (alert / print / open are never
 *     called, no scripting sandbox is loaded), its link is not live (no
 *     anchor in the page, a click navigates nothing, nothing is handed to the
 *     system browser), and nothing is fetched from outside the app;
 *   - the status bar says the page, the zoom and the size; an outside change
 *     reloads it and keeps the page and the zoom; a PDF over the size limit
 *     says so; the toolbar takes the theme, the page stays white.
 *
 * Audio:
 *   - one player bar centred in the pane with the file's name above it; play /
 *     pause by its button and by Space, the seek bar, M mutes;
 *   - the tab shows a speaker while its audio plays (crossed out when muted);
 *     the tab's menu has Mute tab / Unmute tab and Pause;
 *   - playback goes on when another tab is shown; starting a second audio tab
 *     pauses the first; closing the tab stops it;
 *   - the status bar says elapsed / total.
 *
 * SAFETY: only the temp directory this test creates is used; the native
 * folder picker, the trash, the quit dialog and shell.openExternal are
 * replaced in the app's main process.
 *
 * Run: node tests/documents-files-pdf-audio-electron.test.mjs
 */
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { PDFDocument, PDFName, PDFString, StandardFonts } from 'pdf-lib';
import { launchElectronApp, sleep } from './helpers/electron-app.mjs';

let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail ? ' | ' + String(detail).slice(0, 700) : ''}`); if (!ok) failed++; };
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';

/** A PDF of `pages` pages, each saying its number; `texts[n]` adds a line on page n. With a JavaScript open action and a link. */
async function makePdf(pages, texts = {}, { active = true } = {}) {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  for (let n = 1; n <= pages; n++) {
    const page = pdf.addPage([400, 560]);
    page.drawText(`Sample page ${n}`, { x: 40, y: 500, size: 18, font });
    if (texts[n]) page.drawText(texts[n], { x: 40, y: 460, size: 12, font });
    if (n === 1 && active) {
      // a link over the middle of the page, to an address that must never be opened
      const link = pdf.context.register(pdf.context.obj({ Type: 'Annot', Subtype: 'Link', Rect: [20, 100, 380, 440], Border: [0, 0, 0], A: { Type: 'Action', S: 'URI', URI: PDFString.of('https://example.invalid/from-the-pdf') } }));
      page.node.set(PDFName.of('Annots'), pdf.context.obj([link]));
    }
  }
  if (active) pdf.addJavaScript('probe', 'app.alert("pdf javascript ran"); this.print(); app.launchURL("https://example.invalid/from-pdf-js", true);');
  return Buffer.from(await pdf.save());
}
/** A WAV of `seconds`: 8 kHz, 8-bit mono, a tone one step off silence (it cannot be heard). */
function makeWav(seconds) {
  const rate = 8000; const samples = rate * seconds;
  const data = Buffer.alloc(samples);
  for (let i = 0; i < samples; i++) data[i] = 128 + (Math.floor(i / 20) % 2);
  const header = Buffer.alloc(44);
  header.write('RIFF', 0); header.writeUInt32LE(36 + samples, 4); header.write('WAVE', 8); header.write('fmt ', 12);
  header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22); header.writeUInt32LE(rate, 24); header.writeUInt32LE(rate, 28); header.writeUInt16LE(1, 32); header.writeUInt16LE(8, 34);
  header.write('data', 36); header.writeUInt32LE(samples, 40);
  return Buffer.concat([header, data]);
}

const WORK = await fsp.realpath(await fsp.mkdtemp(path.join(os.tmpdir(), 'jacarium-files-pdf-audio-')));
const ROOT = path.join(WORK, 'Media library');
const FIXTURE = {
  'small.pdf': await makePdf(4, { 2: 'a needle here and another needle there', 3: 'the last needle' }),
  'large.pdf': await makePdf(80, { 77: 'far away words' }, { active: false }),
  'tone.wav': makeWav(40),
  'second.wav': makeWav(40),
  'notes.txt': Buffer.from('plain text\n'),
};
await fsp.mkdir(ROOT, { recursive: true });
for (const [rel, bytes] of Object.entries(FIXTURE)) await fsp.writeFile(path.join(ROOT, rel), bytes);
// (a sparse 129 MB file: over the viewer's limit, and it takes no room on the disk)
{ const handle = await fsp.open(path.join(ROOT, 'huge.pdf'), 'w'); await handle.truncate(129 * 1024 * 1024); await handle.close(); }
const cleanup = () => fsp.rm(WORK, { recursive: true, force: true });   // this test's own temp directory

const launched = await launchElectronApp({ profilePrefix: 'electron-files-pdf-audio-' });
if (launched.skip) { console.log(`SKIP: ${launched.skip}`); await cleanup(); process.exit(0); }
const { app, page, close } = launched;

const tid = (id) => page.locator(`[data-testid="${id}"]`);
const waitFor = async (fn, ms = 8000, step = 100) => { const end = Date.now() + ms; let last; while (Date.now() < end) { last = await fn(); if (last) return last; await sleep(step); } return last; };
const fileRow = (rel) => page.locator(`[data-testid="files-section"] .sc-row:has([data-file-path="${rel}"])`).first();
const text = async (id) => ((await tid(id).count()) ? (await tid(id).first().textContent()).trim() : null);
const pdf = () => page.evaluate(() => {
  const root = document.querySelector('[data-testid="pdf-viewer"]');
  if (!root) return null;
  const pages = Array.from(root.querySelectorAll('[data-testid="pdf-page"]'));
  const first = pages[0]?.getBoundingClientRect();
  const scroll = root.querySelector('[data-testid="pdf-scroll"]');
  return {
    pages: pages.length, rendered: pages.filter((p) => p.dataset.rendered === 'true').map((p) => Number(p.dataset.pageNumber)), canvases: root.querySelectorAll('canvas').length,
    first: first ? { width: Math.round(first.width), height: Math.round(first.height) } : null, port: scroll ? { width: scroll.clientWidth, height: scroll.clientHeight, top: Math.round(scroll.scrollTop) } : null,
    pageBackground: pages[0] ? getComputedStyle(pages[0]).backgroundColor : null, surface: scroll ? getComputedStyle(scroll).backgroundColor : null, toolbar: getComputedStyle(root).backgroundColor,
    anchors: root.querySelectorAll('a[href], .annotationLayer, form, iframe, embed, object').length,
  };
});
const zoom = async () => Number.parseInt(await text('pdf-zoom-level'), 10);
const pageNow = () => text('status-bar-pdf-page');
const audio = (id) => page.evaluate(async (fileId) => { const m = await import('/src/utils/audioTabs.js'); const el = m.audioElementOf(fileId); return el ? { paused: el.paused, muted: el.muted, time: el.currentTime, duration: el.duration, has: m.hasAudio(fileId) } : { has: m.hasAudio(fileId) }; }, id);
const tab = (name) => page.locator('[data-testid="documents-pane-left"] [draggable="true"]', { hasText: name }).first();
const tabAudio = (name) => tab(name).locator('[data-testid="tab-audio"]');
const menuZoom = (id) => app.evaluate(({ Menu }, itemId) => { Menu.getApplicationMenu().getMenuItemById(itemId).click(); }, id);
const luminance = (rgb) => { const [r, g, b] = rgb.match(/[\d.]+/g).slice(0, 3).map((v) => { const c = Number(v) / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const contrast = (a, b) => { const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };

try {
  const stubbed = await app.evaluate(({ dialog, shell }, { root }) => {
    global.__filesTest = { picks: [root], trashed: [], external: [] };
    dialog.showOpenDialog = async () => { const pick = global.__filesTest.picks.shift(); return pick ? { canceled: false, filePaths: [pick] } : { canceled: true, filePaths: [] }; };
    dialog.showMessageBoxSync = () => 1;
    shell.trashItem = async (absolute) => { global.__filesTest.trashed.push(absolute); };
    shell.openPath = async () => '';
    shell.showItemInFolder = () => {};
    shell.openExternal = async (url) => { global.__filesTest.external.push(url); };
    return shell.openExternal.toString().includes('__filesTest');
  }, { root: ROOT });
  check('the folder picker, the trash and the system browser are stand-ins for this run', stubbed === true);
  if (!stubbed) throw new Error('the stand-ins could not be installed: stopping');

  await page.locator('[data-testid="documents-header"] button[aria-label="Menu"]').click();
  await tid('view-menu').hover();
  await tid('view-menu-files').click();
  await tid('storage-folder-choose').click();
  await tid('storage-folder-preview').waitFor({ timeout: 20000 });
  await tid('storage-folder-open').click();
  await tid('files-section').waitFor({ timeout: 20000 });
  await fileRow('small.pdf').waitFor({ timeout: 10000 });
  // (the development server bundles pdf.js the first time it is asked for and may reload the page once: asked for
  // now, before anything this test looks at is set up)
  await page.evaluate(() => import('/src/components/features/documents/PdfViewer.jsx').then(() => true)).catch(() => {});
  await sleep(2500);
  await tid('files-section').waitFor({ timeout: 30000 });
  await fileRow('small.pdf').waitFor({ timeout: 10000 });
  // what a PDF's JavaScript would reach for, recorded
  await page.evaluate(() => { window.__pdfCalls = []; for (const name of ['alert', 'confirm', 'print', 'open']) window[name] = (...args) => { window.__pdfCalls.push(`${name}:${args.join(',')}`); return null; }; document.title = 'before-pdf'; });
  const urlBefore = page.url();
  const icons = await page.evaluate(() => Object.fromEntries(Array.from(document.querySelectorAll('[data-testid="files-file"]')).map((r) => [r.dataset.filePath, `${r.dataset.fileType}:${r.querySelector('[data-testid="files-file-icon"]')?.getAttribute('title')}`])));
  check('PDF and audio files have their own icons in the tree', icons['small.pdf'] === 'pdf:PDF document' && icons['tone.wav'] === 'audio:Audio file', JSON.stringify(icons));

  // === PDF ============================================================================================================
  await fileRow('small.pdf').click();
  await tid('pdf-viewer').waitFor({ timeout: 15000 });
  let v = await waitFor(async () => { const now = await pdf(); return now && now.pages === 4 && now.rendered.includes(1) ? now : null; }, 15000);
  check('a PDF opens in the PDF viewer with its pages: 4, the first drawn on a canvas', !!v && v.pages === 4 && v.canvases >= 1 && (await text('pdf-page-count')) === '/ 4', JSON.stringify(v));
  check('the toolbar is the PDF\'s: zoom, fit width, fit page, actual size, previous / next page, the page field, rotate, find - no editor', JSON.stringify(await page.evaluate(() => Array.from(document.querySelectorAll('[data-testid="pdf-toolbar"] button, [data-testid="pdf-toolbar"] input')).map((b) => b.dataset.testid))) === JSON.stringify(['pdf-zoom-out', 'pdf-zoom-in', 'pdf-fit-width', 'pdf-fit-page', 'pdf-actual-size', 'pdf-previous-page', 'pdf-page-field', 'pdf-next-page', 'pdf-rotate', 'pdf-find']) && (await page.locator('[data-testid="documents-pane-left"] .sc-editor-cm').count()) === 0);
  check('the status bar: Page 1 of 4, the zoom, the file size - no caret, no language', (await pageNow()) === 'Page 1 of 4' && /^\d+%$/.test(await text('status-bar-pdf-zoom')) && /^\d+(\.\d)? (B|KB|MB)$/.test(await text('status-bar-pdf-bytes')) && (await tid('status-bar-caret').count()) === 0 && (await tid('status-bar-language').count()) === 0);
  check('it opens fitted to the width (Fit width is on), the page white on the theme\'s surface', (await tid('pdf-fit-width').getAttribute('aria-pressed')) === 'true' && !!v && Math.abs(v.first.width - (v.port.width - 32)) <= 2 && v.pageBackground === 'rgb(255, 255, 255)' && v.surface !== v.pageBackground, JSON.stringify(v));
  check('one tab stop in the toolbar (a roving tabindex), every control named', await page.evaluate(() => { const buttons = Array.from(document.querySelectorAll('[data-testid="pdf-toolbar"] button:not([disabled])')); return buttons.filter((b) => b.tabIndex === 0).length === 1 && buttons.every((b) => !!b.getAttribute('aria-label')) && !!document.querySelector('[data-testid="pdf-page-field"]').getAttribute('aria-label'); }));

  // pages
  await tid('pdf-next-page').click();
  check('Next page goes to page 2', (await waitFor(async () => (await pageNow()) === 'Page 2 of 4', 4000)) === true && (await tid('pdf-page-field').inputValue()) === '2', await pageNow());
  await tid('pdf-previous-page').click();
  check('Previous page goes back', (await waitFor(async () => (await pageNow()) === 'Page 1 of 4', 4000)) === true);
  await tid('pdf-page-field').fill('4');
  await tid('pdf-page-field').press('Enter');
  check('typing a page number and Enter jumps there', (await waitFor(async () => (await pageNow()) === 'Page 4 of 4', 4000)) === true, await pageNow());
  await tid('pdf-scroll').focus();
  await page.keyboard.press('Home');
  const home = await waitFor(async () => (await pageNow()) === 'Page 1 of 4', 4000);
  await page.keyboard.press('End');
  check('Home / End go to the first / the last page', home === true && (await waitFor(async () => (await pageNow()) === 'Page 4 of 4', 4000)) === true);
  await page.keyboard.press('Home');
  await waitFor(async () => (await pageNow()) === 'Page 1 of 4', 4000);
  const scrollBefore = (await pdf()).port.top;
  await page.keyboard.press('PageDown');
  check('PageDown scrolls (continuous scroll)', (await waitFor(async () => (await pdf()).port.top > scrollBefore, 3000)) === true);
  await page.keyboard.press('Home');

  // zoom
  const fitZoom = await zoom();
  await tid('pdf-zoom-in').click();
  check('Zoom in enlarges the page; the readout and the status bar follow', (await waitFor(async () => (await zoom()) > fitZoom && (await text('status-bar-pdf-zoom')) === `${await zoom()}%`, 4000)) === true && (await tid('pdf-fit-width').getAttribute('aria-pressed')) === 'false', `${fitZoom} -> ${await zoom()}`);
  await tid('pdf-zoom-out').click(); await tid('pdf-zoom-out').click();
  check('Zoom out shrinks it', (await waitFor(async () => (await zoom()) < fitZoom, 4000)) === true);
  await tid('pdf-actual-size').click();
  v = await waitFor(async () => { const now = await pdf(); return (await zoom()) === 100 ? now : null; }, 4000);
  check('Actual size is 100%: a 400 pt page is 533 px wide', !!v && Math.abs(v.first.width - 533) <= 1, JSON.stringify(v?.first));
  await tid('pdf-fit-page').click();
  v = await waitFor(async () => { const now = await pdf(); return now.first.height <= now.port.height ? now : null; }, 4000);
  check('Fit page shows the whole page in the pane', !!v && v.first.height <= v.port.height && v.first.width <= v.port.width && (await tid('pdf-fit-page').getAttribute('aria-pressed')) === 'true', JSON.stringify(v));
  await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows().find((w) => !w.webContents.getURL().startsWith('devtools:')).focus(); });
  const fitPageZoom = await zoom();
  await menuZoom('view-zoom-in');
  check('View > Zoom In (Cmd / Ctrl + =) zooms the PDF while it is the active pane', (await waitFor(async () => (await zoom()) > fitPageZoom, 4000)) === true, `${fitPageZoom} -> ${await zoom()}`);
  await menuZoom('view-zoom-reset');
  check('View > Actual Size (Cmd / Ctrl + 0) shows it at 100%', (await waitFor(async () => (await zoom()) === 100, 4000)) === true);
  const upright = (await pdf()).first;
  await tid('pdf-rotate').click();
  v = await waitFor(async () => { const now = await pdf(); return now.first.width === upright.height ? now : null; }, 5000);
  check('Rotate turns the pages a quarter', !!v && v.first.height === upright.width, JSON.stringify({ upright, turned: v?.first }));
  await tid('pdf-rotate').click(); await tid('pdf-rotate').click(); await tid('pdf-rotate').click();
  await tid('pdf-fit-width').click();
  await waitFor(async () => (await zoom()) === fitZoom, 4000);

  // the text layer: selectable text
  const layerText = await waitFor(() => page.evaluate(() => { const layer = document.querySelector('[data-page-number="1"] [data-testid="pdf-text-layer"]'); if (!layer || !layer.textContent.includes('Sample page 1')) return null; const sel = window.getSelection(); sel.selectAllChildren(layer); const picked = sel.toString(); sel.removeAllRanges(); return picked; }), 6000);
  check('the page\'s text can be selected (and so copied): the text layer over the drawing', /Sample page 1/.test(layerText || ''), layerText);

  // Find
  await tid('pdf-scroll').focus();
  await page.keyboard.press(`${MOD}+f`);
  check('Cmd / Ctrl+F in the viewer opens Find (the editor\'s Find bar look)', (await waitFor(async () => (await tid('pdf-find-bar').count()) === 1 && (await page.evaluate(() => document.activeElement?.dataset.testid)) === 'pdf-find-input', 3000)) === true);
  await page.keyboard.type('needle', { delay: 20 });
  check('Find counts the matches over all the pages: 3', (await waitFor(async () => (await text('pdf-find-count')) === '1 of 3 matches', 6000)) === true, await text('pdf-find-count'));
  const marks = await waitFor(() => page.evaluate(() => { const all = CSS.highlights.get('sc-pdf-find'); const current = CSS.highlights.get('sc-pdf-find-current'); if (!current || current.size !== 1) return null; const range = Array.from(current)[0]; return { others: all ? all.size : 0, current: range.toString(), page: Number(range.startContainer.parentElement.closest('[data-page-number]').dataset.pageNumber) }; }), 6000);
  check('...and highlights them on the drawn pages: the current one is the word, on page 2', !!marks && marks.current === 'needle' && marks.page === 2 && marks.others >= 1, JSON.stringify(marks));
  check('...the view went to that page', (await waitFor(async () => (await pageNow()) === 'Page 2 of 4', 4000)) === true, await pageNow());
  await page.keyboard.press('Enter'); await page.keyboard.press('Enter');
  check('Enter goes to the next match (the third, on page 3)', (await waitFor(async () => (await text('pdf-find-count')) === '3 of 3 matches' && (await pageNow()) === 'Page 3 of 4', 5000)) === true, `${await text('pdf-find-count')} ${await pageNow()}`);
  await page.keyboard.press('Shift+Enter');
  check('Shift+Enter goes back', (await waitFor(async () => (await text('pdf-find-count')) === '2 of 3 matches', 4000)) === true);
  await page.keyboard.press('Escape');
  check('Esc closes Find and clears the marks', (await waitFor(async () => (await tid('pdf-find-bar').count()) === 0, 3000)) === true && (await page.evaluate(() => (CSS.highlights.get('sc-pdf-find-current')?.size || 0) + (CSS.highlights.get('sc-pdf-find')?.size || 0))) === 0);

  // what a PDF must not do
  await page.keyboard.press('Home');
  await waitFor(async () => (await pageNow()) === 'Page 1 of 4', 4000);
  const pageBox = await page.locator('[data-page-number="1"]').boundingBox();
  await page.mouse.click(pageBox.x + pageBox.width / 2, pageBox.y + Math.min(pageBox.height / 2, 300));   // (where the PDF's link is)
  await sleep(700);
  const active = await page.evaluate(() => ({ calls: window.__pdfCalls, title: document.title, sandbox: performance.getEntriesByType('resource').filter((r) => /pdf\.sandbox|quickjs/i.test(r.name)).length, foreign: performance.getEntriesByType('resource').map((r) => r.name).filter((n) => !n.startsWith(location.origin) && !/^(blob:|data:|devtools:)/.test(n)) }));
  check('the PDF\'s JavaScript did NOT run: no alert, print or open was called, no scripting sandbox was loaded', active.calls.length === 0 && active.title === 'before-pdf' && active.sandbox === 0, JSON.stringify(active));
  check('its link is not live: no anchor, form or annotation layer in the viewer; the click navigated nothing and opened no browser', (await pdf()).anchors === 0 && page.url() === urlBefore && (await app.evaluate(() => global.__filesTest.external.length)) === 0 && app.windows().filter((w) => !w.url().startsWith('devtools:')).length === 1, `${page.url()} ${JSON.stringify(await app.evaluate(() => global.__filesTest.external))}`);
  check('nothing was fetched from outside the app', active.foreign.length === 0, JSON.stringify(active.foreign));
  { const source = await fsp.readFile(new URL('../src/components/features/documents/PdfViewer.jsx', import.meta.url), 'utf8'); check('the worker is the app\'s own bundled file (imported as an asset of the build), and the viewer names no remote address', /from 'pdfjs-dist\/build\/pdf\.worker\.min\.mjs\?url'/.test(source) && /workerSrc = pdfWorkerUrl/.test(source) && !/https?:\/\//.test(source.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, ''))); }

  // an outside change: reloaded, the page and the zoom kept
  await tid('pdf-page-field').fill('3');
  await tid('pdf-page-field').press('Enter');
  await waitFor(async () => (await pageNow()) === 'Page 3 of 4', 4000);
  await tid('pdf-zoom-in').click();
  const keptZoom = await zoom();
  await fsp.writeFile(path.join(ROOT, 'small.pdf'), await makePdf(6, { 3: 'rewritten outside' }));
  check('an outside change reloads the PDF (6 pages now) and keeps the page and the zoom', (await waitFor(async () => (await pageNow()) === 'Page 3 of 6' && (await zoom()) === keptZoom, 12000)) === true, `${await pageNow()} ${await zoom()} (kept ${keptZoom})`);
  check('...with the new text on its page', (await waitFor(() => page.evaluate(() => document.querySelector('[data-page-number="3"] [data-testid="pdf-text-layer"]')?.textContent.includes('rewritten outside')), 8000)) === true);

  // the theme: the toolbar and the surface follow it, the page stays white
  const light = await pdf();
  await page.evaluate(() => document.documentElement.classList.add('dark'));
  await sleep(400);
  const dark = await pdf();
  const darkTokens = await page.evaluate(() => { const probe = document.createElement('div'); probe.style.cssText = 'background: var(--os-card); color: var(--os-text-primary); position: fixed; left: -99px;'; document.body.appendChild(probe); const out = { card: getComputedStyle(probe).backgroundColor, text: getComputedStyle(probe).color }; probe.remove(); return out; });
  const iconColour = await page.evaluate(() => getComputedStyle(document.querySelector('[data-testid="pdf-zoom-in"]')).color);
  check('dark theme: the toolbar and the surface are the theme\'s, its icons readable; the page is still white', dark.toolbar === darkTokens.card && dark.toolbar !== light.toolbar && dark.surface !== light.surface && dark.pageBackground === 'rgb(255, 255, 255)' && contrast(iconColour, dark.toolbar) >= 4.5, JSON.stringify({ dark, darkTokens, iconColour }));
  await page.evaluate(() => document.documentElement.classList.remove('dark'));

  // a large PDF is drawn lazily
  await fileRow('large.pdf').click();
  v = await waitFor(async () => { const now = await pdf(); return now && now.pages === 80 && now.rendered.includes(1) ? now : null; }, 15000);
  await sleep(1200);
  v = await pdf();
  check('a PDF of 80 pages draws only the pages near the view (a handful of canvases, not 80)', !!v && v.pages === 80 && v.rendered.length >= 1 && v.rendered.length <= 8 && v.canvases <= 8 && !v.rendered.includes(40), JSON.stringify(v && { rendered: v.rendered, canvases: v.canvases }));
  await tid('pdf-page-field').fill('77');
  await tid('pdf-page-field').press('Enter');
  v = await waitFor(async () => { const now = await pdf(); return now.rendered.includes(77) && !now.rendered.includes(1) ? now : null; }, 10000);
  check('going to page 77 draws it and gives the first pages\' canvases back', !!v && v.canvases <= 8 && (await pageNow()) === 'Page 77 of 80', JSON.stringify(v && { rendered: v.rendered, canvases: v.canvases }));
  // the size limit
  await fileRow('huge.pdf').click();
  const tooLarge = await waitFor(async () => ((await tid('pdf-error').count()) ? (await tid('pdf-error').textContent()) : null), 10000);
  check('a PDF over the size limit is not loaded: the viewer says so, naming the size and the limit', /This PDF cannot be shown/.test(tooLarge || '') && /too large to show here \(129 MB, limit 128 MB\)/.test(tooLarge || ''), tooLarge);
  // no Preview for a PDF
  await tab('large.pdf').click({ button: 'right' });
  const tabMenu = await waitFor(() => page.evaluate(() => { const item = document.querySelector('[data-testid="tab-reveal-in-folder"]'); return item ? item.parentElement.textContent : null; }), 4000);
  check('a PDF\'s tab menu has no Preview and no Preview in the other pane', !!tabMenu && !/Preview/.test(tabMenu), tabMenu);
  await page.keyboard.press('Escape');
  await page.mouse.click(900, 600);

  // === audio ==========================================================================================================
  const TONE = 'fs:tone.wav';
  await fileRow('tone.wav').click();
  await tid('audio-bar').waitFor({ timeout: 10000 });
  check('an audio file opens in the audio player: its name, and 0:00 of its length', (await text('audio-name')) === 'tone.wav' && (await waitFor(async () => (await text('audio-time')) === '0:00 / 0:40', 6000)) === true, `${await text('audio-name')} ${await text('audio-time')}`);
  const layout = await page.evaluate(() => { const bar = document.querySelector('[data-testid="audio-bar"]').getBoundingClientRect(); const area = document.querySelector('[data-testid="audio-player"]').getBoundingClientRect(); const name = document.querySelector('[data-testid="audio-name"]').getBoundingClientRect(); const controls = Array.from(document.querySelectorAll('[data-testid="audio-bar"] [data-testid]')).map((el) => el.dataset.testid); return { dx: Math.round(bar.left + bar.width / 2 - area.left - area.width / 2), dy: Math.round((name.top + bar.bottom) / 2 - area.top - area.height / 2), nameAbove: name.bottom <= bar.top, controls, others: document.querySelectorAll('[data-testid="audio-player"] audio[controls], [data-testid="audio-player"] img').length }; });
  check('one player bar in the middle of the pane, the name above it, nothing else: play, time, seek, mute, volume, speed', Math.abs(layout.dx) <= 2 && Math.abs(layout.dy) <= 3 && layout.nameAbove && JSON.stringify(layout.controls) === JSON.stringify(['audio-play', 'audio-time', 'audio-seek', 'audio-mute', 'audio-volume', 'audio-rate']) && layout.others === 0, JSON.stringify(layout));
  check('no speaker on the tab while nothing plays', (await tabAudio('tone.wav').count()) === 0);
  await tid('audio-play').click();
  check('Play starts it (the button becomes Pause)', (await waitFor(async () => (await audio(TONE)).paused === false && (await audio(TONE)).time > 0, 6000)) === true && /Pause/.test(await tid('audio-play').getAttribute('aria-label')), JSON.stringify(await audio(TONE)));
  check('while it plays its tab shows a speaker', (await waitFor(async () => (await tabAudio('tone.wav').count()) === 1, 3000)) === true && (await tabAudio('tone.wav').getAttribute('data-audio')) === 'playing' && (await tabAudio('tone.wav').getAttribute('aria-label')) === 'Playing');
  check('the status bar says elapsed / total', (await waitFor(async () => /^0:0[1-9] \/ 0:40$/.test((await text('status-bar-audio-time')) || ''), 6000)) === true && (await text('status-bar-audio-format')) === 'WAV', await text('status-bar-audio-time'));
  await tid('audio-bar').focus();
  await page.keyboard.press('Space');
  check('Space pauses (the speaker leaves the tab)', (await waitFor(async () => (await audio(TONE)).paused === true, 3000)) === true && (await waitFor(async () => (await tabAudio('tone.wav').count()) === 0, 3000)) === true);
  await page.keyboard.press('Space');
  check('Space plays again', (await waitFor(async () => (await audio(TONE)).paused === false, 3000)) === true);
  await tid('audio-seek').fill('20');
  check('the seek bar moves the position', (await waitFor(async () => { const a = await audio(TONE); return a.time >= 20 && a.time < 26; }, 3000)) === true && /^0:2\d \/ 0:40$/.test(await text('audio-time')), JSON.stringify(await audio(TONE)));
  await tid('audio-bar').focus();
  await page.keyboard.press('ArrowLeft');
  check('Left seeks back 5 seconds', (await waitFor(async () => { const a = await audio(TONE); return a.time >= 14.5 && a.time < 20; }, 3000)) === true, JSON.stringify(await audio(TONE)));
  await page.keyboard.press('m');
  check('M mutes: the element is muted and the tab\'s speaker is crossed out', (await waitFor(async () => (await audio(TONE)).muted === true, 3000)) === true && (await waitFor(async () => (await tabAudio('tone.wav').getAttribute('data-audio')) === 'muted', 3000)) === true && (await tid('audio-mute').getAttribute('aria-pressed')) === 'true');
  await page.keyboard.press('m');
  await waitFor(async () => (await audio(TONE)).muted === false, 3000);
  // the tab's menu
  await tab('tone.wav').click({ button: 'right' });
  await tid('tab-mute').waitFor({ timeout: 4000 });
  check('the tab\'s menu offers Mute tab and Pause', (await tid('tab-mute').textContent()).trim() === 'Mute tab' && (await tid('tab-play-pause').textContent()).trim() === 'Pause');
  await tid('tab-mute').click();
  check('Mute tab mutes it: `muted` and the icon', (await waitFor(async () => (await audio(TONE)).muted === true && (await tabAudio('tone.wav').getAttribute('data-audio')) === 'muted', 3000)) === true);
  await tab('tone.wav').click({ button: 'right' });
  await tid('tab-mute').waitFor({ timeout: 4000 });
  const unmuteLabel = (await tid('tab-mute').textContent()).trim();
  await tid('tab-mute').click();
  check('...and Unmute tab unmutes it', unmuteLabel === 'Unmute tab' && (await waitFor(async () => (await audio(TONE)).muted === false && (await tabAudio('tone.wav').getAttribute('data-audio')) === 'playing', 3000)) === true);
  // another tab: it goes on
  await fileRow('notes.txt').click();
  await waitFor(async () => (await page.locator('[data-testid="documents-pane-left"] .sc-editor-cm').count()) === 1, 6000);
  const before = (await audio(TONE)).time;
  await sleep(1200);
  check('playback goes on when another tab is shown, and the speaker stays on its tab', (await audio(TONE)).paused === false && (await audio(TONE)).time > before + 0.5 && (await tabAudio('tone.wav').count()) === 1, JSON.stringify(await audio(TONE)));
  // one at a time
  await fileRow('second.wav').click();
  await tid('audio-bar').waitFor({ timeout: 10000 });
  await waitFor(async () => (await text('audio-name')) === 'second.wav', 4000);
  await tid('audio-play').click();
  check('starting a second audio tab pauses the first: one plays at a time', (await waitFor(async () => (await audio('fs:second.wav')).paused === false && (await audio(TONE)).paused === true, 6000)) === true && (await waitFor(async () => (await tabAudio('second.wav').count()) === 1 && (await tabAudio('tone.wav').count()) === 0, 3000)) === true, `${JSON.stringify(await audio(TONE))} ${JSON.stringify(await audio('fs:second.wav'))}`);
  // the look in the dark theme
  await page.evaluate(() => document.documentElement.classList.add('dark'));
  await sleep(400);
  const bar = await page.evaluate(() => { const el = document.querySelector('[data-testid="audio-bar"]'); const cs = getComputedStyle(el); const time = getComputedStyle(document.querySelector('[data-testid="audio-time"]')); const name = getComputedStyle(document.querySelector('[data-testid="audio-name"]')); const surface = getComputedStyle(el.parentElement.parentElement); const probe = document.createElement('div'); probe.style.cssText = 'background: var(--os-card); position: fixed; left: -99px;'; document.body.appendChild(probe); const card = getComputedStyle(probe).backgroundColor; probe.remove(); return { background: cs.backgroundColor, time: time.color, name: name.color, surface: surface.backgroundColor, card, icon: getComputedStyle(document.querySelector('[data-testid="audio-play"]')).color, accent: getComputedStyle(document.querySelector('[data-testid="audio-seek"]')).accentColor }; });
  check('dark theme: the bar is the theme\'s card, its time, icon and the name readable (4.5:1)', bar.background === bar.card && contrast(bar.time, bar.background) >= 4.5 && contrast(bar.icon, bar.background) >= 4.5 && contrast(bar.name, bar.surface) >= 4.5 && bar.accent !== 'auto', JSON.stringify(bar));
  await page.evaluate(() => document.documentElement.classList.remove('dark'));
  // closing stops it
  await tab('second.wav').locator('button[title="Close tab"]').click();
  check('closing the tab stops its audio and frees it', (await waitFor(async () => (await audio('fs:second.wav')).has === false, 4000)) === true && (await tab('second.wav').count()) === 0);
  await tab('tone.wav').click();
  await tid('audio-bar').waitFor({ timeout: 6000 });
  check('the first tab kept its place while it was paused', (await audio(TONE)).time > 10 && (await audio(TONE)).paused === true, JSON.stringify(await audio(TONE)));
  check('no question was asked and nothing was written by any of this (viewers are read-only)', (await tid('unsaved-files-dialog').count()) === 0 && (await tid('tab-modified').count()) === 0 && (await fsp.readFile(path.join(ROOT, 'tone.wav'))).equals(FIXTURE['tone.wav']));
} catch (error) {
  failed += 1;
  console.log(`FAIL: the run stopped: ${error && error.stack ? error.stack : error}`);
  try { await page.screenshot({ path: path.join(os.tmpdir(), 'jacarium-files-pdf-audio-failure.png') }); console.log(`(screenshot: ${path.join(os.tmpdir(), 'jacarium-files-pdf-audio-failure.png')})`); } catch { /* no window */ }
} finally {
  await close();
  await cleanup();
}

console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
