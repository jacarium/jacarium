/**
 * Real-app test of the PDF export of a LONG document under Electron: the document is rendered for the export a
 * slice at a time (src/utils/interactiveMarkdown.js renderDocumentInSlices, used by src/utils/pdfExportNative.js
 * from PDF_SLICED_FROM_CHARS characters on), the window answering in between. Driven with Playwright _electron
 * through tests/helpers/electron-app.mjs (launchElectron: a throwaway profile, the mock keychain) and read back
 * with tests/helpers/pdf-inspect.mjs.
 *
 *   1. the HTML handed to the print engine: rendered in slices in the app's own renderer process, it is - to the
 *      character - the one-call render's (what the export did before);
 *   2. the export of that document produces a PDF with everything in it: the cover, the header and footer bands
 *      and the page number on every page, the table of contents resolving to its headings' pages, the diagrams,
 *      the document's last line on its last page;
 *   3. while it was rendered the renderer's event loop kept running (the longest stretch it did not is reported
 *      and bounded), and the progress showed how far the render was.
 *
 * The document is synthetic: tests/helpers/pdf-export-fixtures.mjs followed by tests/helpers/preview-perf-fixture.mjs.
 * Skips (exit 0 with a SKIP line) when the Electron app cannot be launched here.
 *
 * Run: node tests/pdf-export-slices-electron.test.mjs
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { launchElectronApp, createNewDocument, setEditorText, exportDocumentPdf } from './helpers/electron-app.mjs';
import { inspectPdf, pageOf } from './helpers/pdf-inspect.mjs';
import { FULL_FEATURE_DOC } from './helpers/pdf-export-fixtures.mjs';
import { previewPerfFixture } from './helpers/preview-perf-fixture.mjs';

let failed = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${detail ? ' | ' + String(detail).slice(0, 900) : ''}`);
  if (!ok) failed++;
};
const HEADER = 'Example Runbook · internal copy';
const FOOTER = 'Generated for the example team';
const SECTIONS = 90;
const LONG_DOC = `${FULL_FEATURE_DOC}\n\n${previewPerfFixture({ sections: SECTIONS }).text}`;

const electronApp = await launchElectronApp({ profilePrefix: 'pdf-export-slices-' });
if (electronApp.skip) { console.log('SKIP: ' + electronApp.skip); process.exit(0); }
const keep = process.env.PDF_EXPORT_KEEP_DIR || null;
const outDir = keep || mkdtempSync(path.join(tmpdir(), 'pdf-export-slices-'));

try {
  const { page } = electronApp;
  const limit = await page.evaluate(async () => (await import('/src/utils/pdfExportNative.js')).PDF_SLICED_FROM_CHARS);
  check(`the document is long enough to be rendered in slices (${LONG_DOC.length} characters, from ${limit} on)`, LONG_DOC.length >= limit);

  // ---- 1. the HTML, in the app's own renderer
  const same = await page.evaluate(async (text) => {
    const md = await import('/src/utils/interactiveMarkdown.js');
    const make = () => { const shell = document.createElement('div'); shell.style.cssText = 'position: fixed; left: -10000px; top: 0; width: 730px;'; const el = document.createElement('div'); el.className = 'markdown-preview pdf-export-root'; el.style.cssText = 'box-sizing: border-box; width: 730px; background-color: #ffffff;'; shell.appendChild(el); document.body.appendChild(shell); return { shell, el }; };
    const one = make();
    one.el.innerHTML = md.processInteractiveMarkdown(text, { resolveDocLink: null });
    const expected = one.el.outerHTML;
    one.shell.remove();
    const sliced = make();
    const ok = await md.renderDocumentInSlices(text, { container: sliced.el, chunkClass: 'md-chunk' });
    const got = await md.outerHtmlInSlices(sliced.el, { unwrapClass: 'md-chunk' });
    const wrappers = sliced.el.querySelectorAll(':scope > .md-chunk').length;
    sliced.shell.remove();
    let at = 0;
    while (at < got.length && at < expected.length && got[at] === expected[at]) at += 1;
    return { ok, same: got === expected, chars: expected.length, wrappers, diff: got === expected ? '' : `${JSON.stringify(got.slice(Math.max(0, at - 40), at + 60))} vs ${JSON.stringify(expected.slice(Math.max(0, at - 40), at + 60))}` };
  }, LONG_DOC);
  check(`rendered in slices in the app's renderer (${same.wrappers} temporary chunks), the HTML handed to the print engine is the one-call render's, character for character (${same.chars} characters)`, same.ok === true && same.same === true && same.wrappers >= 2, same.diff);

  // ---- 2 and 3. the export
  check('a new document opens on the empty profile', await createNewDocument(page));
  await setEditorText(page, LONG_DOC);
  await page.waitForTimeout(1500);
  await page.evaluate(() => {
    // the longest stretch the renderer's event loop did not run in, and what the progress said
    window.__loop = { longest: 0, last: performance.now(), on: true, labels: [] };
    const tick = () => { const now = performance.now(); window.__loop.longest = Math.max(window.__loop.longest, now - window.__loop.last); window.__loop.last = now; if (window.__loop.on) setTimeout(tick, 0); };
    setTimeout(tick, 0);
    window.__loopWatch = new MutationObserver(() => { const text = document.body.innerText || ''; const m = /Rendering preview[^\n]*/.exec(text); if (m && window.__loop.labels[window.__loop.labels.length - 1] !== m[0]) window.__loop.labels.push(m[0]); });
    window.__loopWatch.observe(document.body, { childList: true, subtree: true, characterData: true });
  });
  const t0 = Date.now();
  const pdf = await exportDocumentPdf(page, { timeoutMs: 420000 });
  const elapsed = Date.now() - t0;
  const loop = await page.evaluate(() => { window.__loop.on = false; window.__loopWatch.disconnect(); return { longest: Math.round(window.__loop.longest), labels: window.__loop.labels.slice(0, 40) }; });
  check('Export PDF of the long document produced a PDF', !!pdf, pdf ? `${pdf.length} bytes in ${elapsed} ms` : 'no blob captured');
  console.log(`INFO: the renderer's event loop: the longest stretch it did not run in during the whole export was ${loop.longest} ms; "Rendering preview" was shown as: ${JSON.stringify(loop.labels.slice(0, 6))}${loop.labels.length > 6 ? ` ... (${loop.labels.length} states)` : ''}`);
  check(`the window kept answering while the document was exported: no stretch of the renderer's event loop longer than 2.5 s (the longest: ${loop.longest} ms)`, loop.longest < 2500, JSON.stringify(loop));
  if (pdf) {
    writeFileSync(path.join(outDir, 'electron-long.pdf'), pdf);
    const info = await inspectPdf(pdf);
    const n = info.pages;
    check(`the document spans many pages (${n})`, n >= 40, `pages=${n}`);
    check('[[centerpage]]: page 1 is the cover alone', /Example Runbook/.test(info.pageTexts[0]) && /Cover page for the export tests/.test(info.pageTexts[0]) && !/Paragraph 1:/.test(info.pageTexts[0]));
    check('[[header]] and [[footer]] bands are stamped on every page', info.pageTexts.every((t) => t.includes(HEADER) && t.includes(FOOTER)), info.pageTexts.map((t, i) => (t.includes(HEADER) && t.includes(FOOTER) ? '' : `p${i + 1}`)).filter(Boolean).slice(0, 10).join(','));
    check('every page carries its "i / n" page number', info.pageTexts.every((t, i) => t.includes(`${i + 1} / ${n}`)));
    const overviewPage = pageOf(info, 'Paragraph 1:');
    check('[[toc]] numbers resolve to the pages the headings landed on', info.dests.overview === overviewPage && info.dests.procedure > overviewPage && info.dests.appendix > info.dests.procedure, JSON.stringify(info.dests));
    check('the long part is all there, in order: a section near its start, its middle and its end, and the document\'s last line on the last page', (() => { const a = pageOf(info, 'EDITMARK-2-1'); const b = pageOf(info, `EDITMARK-${SECTIONS / 2}-2`); const c = pageOf(info, `EDITMARK-${SECTIONS}-1`); const end = pageOf(info, 'ENDMARK'); return a > 0 && b > a && c > b && end === n; })(), JSON.stringify({ a: pageOf(info, 'EDITMARK-2-1'), b: pageOf(info, `EDITMARK-${SECTIONS / 2}-2`), c: pageOf(info, `EDITMARK-${SECTIONS}-1`), end: pageOf(info, 'ENDMARK'), n }));
    check('the diagrams of both parts are vector text (their labels extractable)', info.pageTexts.some((t) => /Intake queue/.test(t)) && info.pageTexts.some((t) => /Authorised\?/.test(t)));
    check('the long listing and a highlighted code block are exported as text', info.pageTexts.some((t) => /LONGBLOCK line 200:/.test(t)) && info.pageTexts.some((t) => /def restart/.test(t)));
    check('a document outline (bookmarks) is generated from the headings', info.outline.length >= 1);
  }
} finally {
  await electronApp.close();
}

if (!keep) rmSync(outDir, { recursive: true, force: true });
else console.log(`PDFs kept in ${outDir}`);
console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
