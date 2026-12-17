#!/usr/bin/env node
/**
 * A document with the wrapping directives - a [[centerpage]] cover, a
 * [[header]], a [[footer]], a [[toc]] - gets the fast, block-by-block live
 * preview like any other (src/utils/interactiveMarkdown.js groupWrappers,
 * src/utils/previewPatch.js: a wrapper is a shell whose content is patched
 * inside it). It used to be rendered whole on every update. Chromium AND
 * WebKit (Playwright against the Vite dev server, no backend), on the
 * directive variant of tests/helpers/preview-perf-fixture.mjs (~2,200 lines):
 *
 *   1. typing in a paragraph: the preview follows while typing; the four
 *      wrappers, the table of contents' entries and both diagrams are the
 *      same nodes afterwards;
 *   2. typing inside the header: the header's shell is the same element,
 *      only the paragraph in it is replaced;
 *   3. a keystroke reaches the preview well inside the old 300 ms pause;
 *   4. a link of the table of contents still jumps to its heading;
 *   5. the preview's DOM is what the whole-document render gives;
 *   6. a document that still cannot be split (a raw HTML table) is updated
 *      while typing too when its whole render is cheap enough: the pace
 *      follows the measured cost, not the kind of document.
 *
 * Port PREVIEW_DIRECTIVES_TEST_PORT (5380); PREVIEW_DIRECTIVES_ENGINES picks
 * the engines. Synthetic documents only.
 * Run: node tests/preview-directives-live.test.mjs
 */
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { reapOnExit } from './helpers/reap.mjs';
import { openTabMenu, seed, sleep } from './helpers/tab-side-preview-scenario.mjs';
import { previewPerfFixture } from './helpers/preview-perf-fixture.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const req = createRequire(path.join(REPO, 'package.json'));
const PORT = Number(process.env.PREVIEW_DIRECTIVES_TEST_PORT || 5380);
const ENGINES = (process.env.PREVIEW_DIRECTIVES_ENGINES || 'chromium,webkit').split(',').map((s) => s.trim()).filter(Boolean);
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail !== '' ? ' | ' + String(detail).slice(0, 1200) : ''}`); if (!ok) failed++; };
if (process.env.SKIP_BROWSER_TESTS) { console.log('SKIP: SKIP_BROWSER_TESTS is set'); process.exit(0); }
let pw;
try { pw = req('playwright-core'); } catch { console.log('SKIP: playwright-core is not installed'); process.exit(0); }
const portFree = (port) => new Promise((resolve) => { const s = createServer(); s.once('error', () => resolve(false)); s.listen(port, '127.0.0.1', () => s.close(() => resolve(true))); });
if (!(await portFree(PORT))) { console.log(`SKIP: port ${PORT} is busy (PREVIEW_DIRECTIVES_TEST_PORT)`); process.exit(0); }
const browsers = {};
for (const engine of ENGINES) {
  try { browsers[engine] = await pw[engine].launch(); } catch (e) { console.log(`SKIP (${engine}): it could not start (${String(e.message).split('\n')[0]})`); }
}
if (!Object.keys(browsers).length) { console.log('SKIP: no browser engine could start'); process.exit(0); }
// (the dev server is this test's own child: stopped through its handle below, and with this process however it ends)
const vite = reapOnExit(spawn(process.execPath, [path.join(REPO, 'node_modules', 'vite', 'bin', 'vite.js'), '--port', String(PORT), '--strictPort'], { cwd: REPO, stdio: 'ignore' }));
const URL_ = `http://localhost:${PORT}/`;
let ready = false;
for (let i = 0; i < 240 && !ready; i++) { try { ready = (await fetch(URL_)).ok; } catch { await sleep(250); } }
const stop = async () => { for (const b of Object.values(browsers)) { try { await b.close(); } catch { /* gone */ } } try { vite.kill('SIGTERM'); } catch { /* gone */ } };
if (!ready) { console.log('SKIP: the Vite dev server did not come up'); await stop(); process.exit(0); }

const pct = (list, p) => { const s = [...list].sort((a, b) => a - b); return s.length ? Math.round(s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))]) : null; };
const VIEW = '[data-testid="side-preview"] .markdown-preview';
const EDITOR = '[data-testid="documents-pane-left"] .sc-editor-cm';

async function openWith(browser, fixture, diagrams = 2) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce', colorScheme: 'light' });
  await context.addInitScript(() => { try { localStorage.setItem('whatsNewLastSeen', '99.0.0'); } catch { /* storage */ } });
  await context.route('**/api/**', (r) => r.fulfill({ status: 404, json: { error: 'no backend in this test' } }));
  await context.route('**/socket.io/**', (r) => r.abort());
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => { errors.push(e.message); });
  await page.goto(URL_, { waitUntil: 'load' });
  await sleep(1500);
  const ids = await seed(page, { docs: [{ key: 'big', title: 'Operations runbook', content: fixture.text }], storage: { innerSidebarVisible: 'false' } });
  await page.waitForSelector(`${EDITOR} .cm-content`, { timeout: 20000 });
  await sleep(600);
  await openTabMenu(page, 'left', String(ids.big));
  await page.locator('[data-testid="tab-preview-other-pane"]').click();
  await page.waitForFunction((sel) => { const v = document.querySelector(sel); return v && v.querySelectorAll('[data-source-line]').length > 300; }, VIEW, { timeout: 30000 });
  await page.waitForFunction(([sel, n]) => document.querySelectorAll(`${sel} .mermaid-diagram[data-mermaid="rendered"]`).length === n, [VIEW, diagrams], { timeout: 30000 });
  await sleep(600);
  // keystroke -> the preview changed; updates since the first key
  await page.evaluate((sel) => {
    const view = document.querySelector(sel);
    window.__k2p = []; window.__keyAt = null; window.__updates = []; window.__start = null;
    document.addEventListener('keydown', (e) => { if (e.key.length !== 1) return; const now = performance.now(); window.__keyAt = now; if (window.__start === null) window.__start = now; }, true);
    new MutationObserver(() => { const now = performance.now(); if (window.__keyAt !== null) { window.__k2p.push(now - window.__keyAt); window.__keyAt = null; } if (window.__start !== null) window.__updates.push(Math.round(now - window.__start)); }).observe(view, { childList: true, subtree: true, characterData: true });
  }, VIEW);
  return { context, page, errors };
}
const caret = (page, marker) => page.evaluate(([sel, m]) => { const s = document.querySelector(sel).editorSurface; const at = s.value.indexOf(m); s.focus(); s.setSelectionRange(at + m.length, at + m.length, 'none', { scrollIntoView: false }); return at >= 0; }, [EDITOR, marker]);
const typeBurst = async (page, text, delay = 60) => {
  await page.evaluate(() => { window.__updates = []; window.__start = null; });
  await page.keyboard.type(text, { delay });
  const during = await page.evaluate((ms) => window.__updates.filter((t, i, a) => i === 0 || t - a[i - 1] > 30).filter((t) => t < ms).length, text.length * delay);
  await sleep(1200);
  return during;
};
const sameAsWhole = (page) => page.evaluate(async ([esel, vsel]) => { const md = await import('/src/utils/interactiveMarkdown.js'); const s = document.querySelector(esel).editorSurface; const view = document.querySelector(vsel); const t = document.createElement('div'); t.innerHTML = md.processInteractiveMarkdown(s.value, { sourceLines: true }); const strip = (root) => { const c = root.cloneNode(true); c.querySelectorAll('.mermaid-diagram').forEach((d) => d.replaceWith(document.createTextNode('[diagram]'))); c.querySelectorAll('.md-chunk').forEach((k) => k.replaceWith(...k.childNodes)); return c.innerHTML; }; return strip(view) === strip(t); }, [EDITOR, VIEW]);

async function run(engine, browser) {
  const fx = previewPerfFixture({ directives: true });
  let { context, page, errors } = await openWith(browser, fx);
  const shells = () => page.evaluate((sel) => { const v = document.querySelector(sel); const q = (c) => v.querySelectorAll(c).length; return { cover: q('.pdf-centerpage'), header: q('.pdf-header'), footer: q('.pdf-footer'), toc: q('.pdf-toc'), tocItems: v.querySelectorAll('.pdf-toc li').length, markers: q('[data-pdf-directive$="-start"], [data-pdf-directive$="-end"]') }; }, VIEW);
  const s0 = await shells();
  check(`${engine}: the preview of the directive document (${fx.lines} lines) has its cover page, header, footer and table of contents as wrappers (${s0.tocItems} entries), no marker left`, s0.cover === 1 && s0.header === 1 && s0.footer === 1 && s0.toc === 1 && s0.tocItems === 120 && s0.markers === 0, JSON.stringify(s0));
  await page.evaluate((sel) => { const v = document.querySelector(sel); window.__kept = { header: v.querySelector('.pdf-header'), footer: v.querySelector('.pdf-footer'), cover: v.querySelector('.pdf-centerpage'), toc: v.querySelector('.pdf-toc'), items: Array.from(v.querySelectorAll('.pdf-toc li')), svgs: Array.from(v.querySelectorAll('.mermaid-diagram-output > svg')), headerP: v.querySelector('.pdf-header p') }; }, VIEW);
  const kept = () => page.evaluate((sel) => { const v = document.querySelector(sel); const k = window.__kept; const items = Array.from(v.querySelectorAll('.pdf-toc li')); return { header: v.querySelector('.pdf-header') === k.header, footer: v.querySelector('.pdf-footer') === k.footer, cover: v.querySelector('.pdf-centerpage') === k.cover, toc: v.querySelector('.pdf-toc') === k.toc, items: items.length === k.items.length && items.every((li, i) => li === k.items[i]), svgs: Array.from(v.querySelectorAll('.mermaid-diagram-output > svg')).every((svg, i) => svg === k.svgs[i]) && k.svgs.length === 2, headerP: v.querySelector('.pdf-header p') === k.headerP, headerText: v.querySelector('.pdf-header').textContent.trim() }; }, VIEW);

  // 1. typing in a paragraph
  await caret(page, 'EDITMARK-20-2');
  const during = await typeBurst(page, ' typing in a paragraph of the document');
  let k = await kept();
  check(`${engine}: typing in a paragraph, the preview is updated while typing (${during} times) - the document is not rendered whole after a pause any more`, during >= 5 && (await page.evaluate((sel) => /typing in a paragraph of the document/.test(document.querySelector(sel).textContent), VIEW)), String(during));
  check(`${engine}: ... and the cover, header, footer and table of contents are the same elements, its ${s0.tocItems} entries and both diagrams the same nodes`, k.header && k.footer && k.cover && k.toc && k.items && k.svgs && k.headerP, JSON.stringify(k));

  // 2. typing inside the header
  await caret(page, 'HEADERMARK');
  const inHeader = await typeBurst(page, ' typed in the header');
  k = await kept();
  check(`${engine}: typing inside the header (${inHeader} updates while typing): the header's shell is the same element, the paragraph in it is the new one, nothing else is touched`, inHeader >= 3 && k.header && !k.headerP && /HEADERMARK typed in the header/.test(k.headerText) && k.footer && k.cover && k.toc && k.items && k.svgs, JSON.stringify(k));

  // 3. single keys
  await caret(page, 'EDITMARK-12-1');
  await page.evaluate(() => { window.__k2p = []; });
  for (let i = 0; i < 12; i++) { await page.keyboard.type('y'); await sleep(800); }
  const k2p = await page.evaluate(() => window.__k2p.slice());
  console.log(`INFO (${engine}): directive document - keystroke to preview updated: p50 ${pct(k2p, 50)} ms, p95 ${pct(k2p, 95)} ms`);
  check(`${engine}: a keystroke reaches the preview of the directive document in under 300 ms (p50 ${pct(k2p, 50)} ms)`, k2p.length >= 8 && pct(k2p, 50) < 300, JSON.stringify(k2p.map(Math.round)));

  // 4. a link of the table of contents jumps to its heading
  const jump = await page.evaluate(async (sel) => {
    const v = document.querySelector(sel);
    const link = Array.from(v.querySelectorAll('.pdf-toc a')).find((a) => /^Details 30$/.test(a.textContent.trim()));
    if (!link) return { link: false };
    const target = v.querySelector(link.getAttribute('href'));
    v.scrollTop = 0;
    link.click();
    await new Promise((r) => setTimeout(r, 900));
    const box = v.getBoundingClientRect(); const r = target ? target.getBoundingClientRect() : null;
    return { link: true, href: link.getAttribute('href'), target: !!target, heading: target ? target.textContent.trim() : null, offset: r ? Math.round(r.top - box.top) : null, inView: !!r && r.top >= box.top - 2 && r.top < box.bottom };
  }, VIEW);
  check(`${engine}: a link of the table of contents (${jump.href}) still jumps to its heading ("${jump.heading}", ${jump.offset} px from the preview's top)`, jump.link && jump.target && jump.heading === 'Details 30' && jump.inView, JSON.stringify(jump));

  // 5. the DOM is the whole-document render's
  check(`${engine}: after it all the preview's DOM is what a whole render of the editor's text gives (diagrams aside)`, await sameAsWhole(page));
  check(`${engine}: no page error`, errors.length === 0, errors.join(' || '));
  await context.close();

  // 6. a document that cannot be split (a raw HTML table): updated while typing all the same, when a whole render is cheap
  ({ context, page, errors } = await openWith(browser, previewPerfFixture({ rawTable: true })));
  await caret(page, 'EDITMARK-20-2');
  // The pace of a change is set by what the LAST update cost (sidePreviewSchedule), so one update over the app's
  // limit - a busy machine does that to a 20 ms render - holds the preview back until the next pause, and the
  // update after that pause may be cheap again: the cost read after a burst is not the cost that set its pace.
  // So the costs are read where the app reads them (a listener beside the preview's own, at every change), the
  // limit is the app's own, and the count is asserted of a burst every change of which was paced by a cost under
  // that limit (a few bursts at most; a machine too busy for one: nothing to assert about the count).
  const limit = await page.evaluate(async () => {
    const sp = await import('/src/utils/sidePreview.js'); const ps = await import('/src/utils/performanceSettings.js');
    const id = Number(document.querySelector('[data-testid="side-preview"]').getAttribute('data-preview-of'));
    window.__paced = [];
    window.__costNow = () => sp.sideRenderCost(id);
    window.__costSay = (ms) => sp.reportSideRenderCost(id, ms);
    sp.subscribeLive(id, (event) => { if (event.type !== 'scroll' && event.type !== 'source') window.__paced.push(sp.sideRenderCost(id)); });
    return ps.performanceSettings().paceHeavyCostMs;
  });
  await typeBurst(page, ' warm up the measurement', 60);
  // ... the other way round first: one update said to have cost three times the limit, and the preview waits for
  // the pause; the update after the pause is measured again, so the dear one does not hold the bursts that follow
  const dear = limit * 3;
  await page.evaluate((ms) => window.__costSay(ms), dear);
  const heldBack = await typeBurst(page, ' typing after an update that was dear');
  // (the wait after a dear update grows with its cost - longer than the burst's own rest: until the text is shown)
  const shown = await page.waitForFunction((vsel) => document.querySelector(vsel).textContent.includes('typing after an update that was dear'), VIEW, { timeout: 20000 }).then(() => true, () => false);
  const after = await page.evaluate(([esel, isShown]) => ({ cost: window.__costNow(), shown: isShown, typed: document.querySelector(esel).editorSurface.value.includes('typing after an update that was dear') }), [EDITOR, shown]);
  check(`${engine}: after an update that cost ${dear} ms (over the ${limit} ms limit) the preview waits for the pause (${heldBack} updates while typing), shows the text then, and that update is measured anew (${after.cost === null ? 'nothing' : Math.round(after.cost) + ' ms'}): one dear update does not hold the preview back for good`, heldBack === 0 && after.typed && after.shown && after.cost !== null && after.cost !== dear, JSON.stringify({ heldBack, after }));
  const bursts = [];
  for (let i = 0; i < 6 && !(bursts.length && bursts[bursts.length - 1].live); i++) {
    await page.evaluate(() => { window.__paced = []; });
    const updates = await typeBurst(page, ` typing in a document that is rendered whole (${i + 1})`);
    const paced = await page.evaluate(() => window.__paced.slice());
    const measured = paced.filter((c) => c !== null);
    const worst = measured.length ? Math.max(...measured) : null;
    bursts.push({ updates, changes: paced.length, worst: worst === null ? null : Math.round(worst), live: paced.length > 0 && measured.length === paced.length && worst <= limit });
  }
  const last = bursts[bursts.length - 1];
  const cost = await page.evaluate(() => window.__costNow());
  console.log(`INFO (${engine}): raw-table document (rendered whole): ${bursts.map((b) => `${b.updates} updates while typing (the dearest update that set its pace: ${b.worst === null ? 'unmeasured' : b.worst + ' ms'})`).join('; ')}; the limit is ${limit} ms`);
  check(`${engine}: a document that is still rendered whole (a raw HTML table) is updated while typing too when that render is cheap (${last.live ? `${last.updates} updates in a burst whose pace was set by updates of at most ${last.worst} ms` : `no burst of ${bursts.length} was paced by updates under the limit: no count to hold`}; the limit is ${limit} ms): the pace follows the cost`, cost !== null && bursts.every((b) => b.changes > 0) && (!last.live || last.updates >= 3), JSON.stringify({ limit, cost, bursts }));
  check(`${engine}: ... and its preview is the whole render's`, await sameAsWhole(page));
  check(`${engine}, whole-rendered document: no page error`, errors.length === 0, errors.join(' || '));
  await context.close();
}

try {
  for (const [engine, browser] of Object.entries(browsers)) await run(engine, browser);
} catch (e) {
  check('the run completed', false, e && e.stack ? e.stack.split('\n').slice(0, 6).join(' ') : String(e));
} finally {
  await stop();
}
console.log(`\n${failed ? failed + ' check(s) failed' : 'All checks passed'}`);
process.exit(failed ? 1 : 0);
