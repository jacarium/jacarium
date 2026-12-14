#!/usr/bin/env node
/**
 * The editor's sticky "current section" line
 * (src/components/features/documents/SectionLine.jsx,
 * codemirror/sectionPath.js, Settings > Editor > "Show current section"),
 * in Chromium AND WebKit (Playwright against the Vite dev server, no
 * backend). A document with a front matter block, nested headings (ATX and
 * Setext, one with inline markup), a long fenced bash block full of
 * `# comment` lines and three very long headings:
 *
 *   - hidden at the top and above the first heading (the front matter is
 *     not a heading); scrolling into each section shows its chain; the `#`
 *     lines of the code block are ignored; a heading joins the chain as its
 *     line slides under the line;
 *   - clicking a segment scrolls the editor to that heading (the caret
 *     stays);
 *   - no layout shift: the editor's box and the origin of its text are the
 *     same with and without the line; the line is directly under the
 *     toolbar - and, when a notice is shown under the toolbar, directly
 *     under that notice, never over it;
 *   - a long chain is cut with ellipses on one line, with tooltips;
 *   - a navigation landmark, not a live region; buttons with labels;
 *   - the setting: on by default, off hides it at once in the open editor,
 *     kept across a reload, on again shows it;
 *   - zen mode hides it; a document without headings has none;
 *   - the PREVIEW has the same line (the toolbar's Preview, and the side
 *     preview next to its editor): the same chain for the same place,
 *     following the preview's own scroll, a segment scrolls the preview,
 *     hidden at the top, no layout shift, the same landmark, both themes,
 *     the one setting and zen; a selection does not move it;
 *   - a narrow desktop window still has it; the phone layout does not;
 *   - a big document (30,000 lines): the chain is right far down the
 *     document and scrolling stays cheap.
 *
 * The steps are in tests/helpers/editor-section-line-scenario.mjs (shared
 * with tests/editor-section-line-electron.test.mjs). Port
 * SECTION_LINE_TEST_PORT (5370); SECTION_LINE_ENGINES picks the engines.
 * Synthetic documents only.
 * Run: node tests/editor-section-line-live.test.mjs
 */
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { reapOnExit } from './helpers/reap.mjs';
import { seed } from './helpers/tab-side-preview-scenario.mjs';
import { HEADINGS, line, openGuide, runScenario, scrollToMarker, settingScenario, settled, sidePreviewScenario, sleep, waitLine, waitPreviewLine, zenScenario } from './helpers/editor-section-line-scenario.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const req = createRequire(path.join(REPO, 'package.json'));
const PORT = Number(process.env.SECTION_LINE_TEST_PORT || 5370);
const ENGINES = (process.env.SECTION_LINE_ENGINES || 'chromium,webkit').split(',').map((s) => s.trim()).filter(Boolean);
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail !== '' ? ' | ' + String(detail).slice(0, 1200) : ''}`); if (!ok) failed++; };
if (process.env.SKIP_BROWSER_TESTS) { console.log('SKIP: SKIP_BROWSER_TESTS is set'); process.exit(0); }
let pw;
try { pw = req('playwright-core'); } catch { console.log('SKIP: playwright-core is not installed'); process.exit(0); }
const portFree = (port) => new Promise((resolve) => { const s = createServer(); s.once('error', () => resolve(false)); s.listen(port, '127.0.0.1', () => s.close(() => resolve(true))); });
if (!(await portFree(PORT))) { console.log(`SKIP: port ${PORT} is busy (SECTION_LINE_TEST_PORT)`); process.exit(0); }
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

async function open(browser, contextOptions) {
  const context = await browser.newContext({ reducedMotion: 'reduce', colorScheme: 'light', ...contextOptions });
  await context.addInitScript(() => { try { localStorage.setItem('whatsNewLastSeen', '99.0.0'); } catch { /* storage */ } });
  await context.route('**/api/**', (r) => r.fulfill({ status: 404, json: { error: 'no backend in this test' } }));
  await context.route('**/socket.io/**', (r) => r.abort());
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => { errors.push(e.message); });
  page.on('console', (m) => { if (m.type() === 'error') { const t = m.text(); if (/Maximum update depth|Cannot update a component|Rendered (more|fewer) hooks/.test(t)) errors.push(t.slice(0, 500)); } });
  await page.goto(URL_, { waitUntil: 'load' });
  await sleep(1500);
  return { context, page, errors };
}

try {
  for (const [engine, browser] of Object.entries(browsers)) {
    // 1. the behaviour, the setting, zen
    let { context, page, errors } = await open(browser, { viewport: { width: 1360, height: 860 } });
    let ids = await openGuide(page);
    await runScenario(engine, page, check);
    await zenScenario(engine, page, check);
    await settingScenario(engine, page, check);

    // 2. themes: the line takes the theme's surface and text colours (light, then dark)
    await scrollToMarker(page, 'MARKSTEPS paragraph 8');
    let l = await waitLine(page, (x) => x.shown);
    const colours = () => page.evaluate(() => { const nav = document.querySelector('[data-testid="editor-section-line"]'); const toolbar = document.querySelector('[data-testid="editor-toolbar"]'); const cs = getComputedStyle(nav); return { bg: cs.backgroundColor, color: cs.color, border: cs.borderBottomColor, card: getComputedStyle(toolbar.parentElement).backgroundColor }; });
    const light = await colours();
    await page.evaluate(() => document.documentElement.classList.add('dark'));
    await sleep(300);
    const dark = await colours();
    await page.evaluate(() => document.documentElement.classList.remove('dark'));
    check(`${engine}: the line uses the theme's card surface (the toolbar's) in light and in dark, and changes with the theme`, light.bg === light.card && dark.bg === dark.card && light.bg !== dark.bg && light.color !== dark.color, JSON.stringify({ light, dark }));

    // 3. a notice under the toolbar: the line is directly under the notice, never over it
    await page.evaluate(async (id) => { const { db } = await import('/src/db/database.js'); await db.documents.update(id, { inCloud: true, cloudDocumentId: 'cloud-section-line-test', ownerId: 'someone@elsewhere.example' }); const tabs = JSON.parse(localStorage.getItem('documentOpenTabs') || '[]'); localStorage.setItem('documentOpenTabs', JSON.stringify(tabs.map((t) => (t.id === id ? { ...t, inCloud: true } : t)))); }, ids.guide);
    await page.reload({ waitUntil: 'load' });
    await settled(page);
    await scrollToMarker(page, 'MARKSTEPS paragraph 8');
    l = await waitLine(page, (x) => x.shown && x.banners.length > 0, 6000);
    const lowest = l.banners.length ? l.banners.reduce((a, b) => (b.bottom > a.bottom ? b : a)) : null;
    check(`${engine}: with a notice under the toolbar (${l.banners.map((b) => b.id).join(', ') || 'none shown'}) the section line is shown`, l.shown && !!lowest && l.chain.join('|') === [HEADINGS.day, HEADINGS.steps].join('|'), JSON.stringify({ shown: l.shown, banners: l.banners, chain: l.chain }));
    if (l.shown && lowest) {
      check(`${engine}: ... its top is the notice's bottom (${l.nav.top} vs ${lowest.bottom}): directly under it, no overlap, and the notice is under the toolbar`, Math.abs(l.nav.top - lowest.bottom) <= 1 && l.nav.top >= lowest.bottom - 1 && lowest.top >= l.toolbar.bottom - 1 && l.banners.every((b) => b.bottom <= l.nav.top + 1), JSON.stringify({ nav: l.nav, banners: l.banners, toolbar: l.toolbar }));
      check(`${engine}: ... and it is still the first thing above the text: at the editor's top edge`, Math.abs(l.nav.top - l.scroller.top) <= 1, JSON.stringify({ nav: l.nav, scroller: l.scroller }));
    }
    // the notice gone again (the document made local): the line moves up with the editor, under the toolbar
    await page.evaluate(async (id) => { const { db } = await import('/src/db/database.js'); await db.documents.update(id, { inCloud: false, cloudDocumentId: null, ownerId: null }); const tabs = JSON.parse(localStorage.getItem('documentOpenTabs') || '[]'); localStorage.setItem('documentOpenTabs', JSON.stringify(tabs.map((t) => (t.id === id ? { ...t, inCloud: false } : t)))); }, ids.guide);
    await page.reload({ waitUntil: 'load' });
    await settled(page);
    await scrollToMarker(page, 'MARKSTEPS paragraph 8');
    const l2 = await waitLine(page, (x) => x.shown, 6000);
    check(`${engine}: without the notice the line is directly under the toolbar again (it moved up by the notice's height)`, l2.shown && l2.banners.length === 0 && Math.abs(l2.nav.top - l2.toolbar.bottom) <= 1 && (!lowest || l2.nav.top < l.nav.top), JSON.stringify({ before: l.nav, after: l2.nav, toolbar: l2.toolbar }));
    check(`${engine}: no page error, no React error`, errors.length === 0, errors.join(' || '));
    await context.close();

    // 3b. the side preview: its own line next to the editor's
    ({ context, page, errors } = await open(browser, { viewport: { width: 1360, height: 860 } }));
    ids = await openGuide(page);
    await sidePreviewScenario(engine, page, check, ids);
    check(`${engine}, side preview: no page error, no React error`, errors.length === 0, errors.join(' || '));
    await context.close();

    // 4. a big document: the right chain far down, and scrolling costs next to nothing
    ({ context, page, errors } = await open(browser, { viewport: { width: 1360, height: 860 } }));
    const big = Array.from({ length: 150 }, (_, s) => [`# Chapter ${s + 1}`, '', ...Array.from({ length: 4 }, (_, t) => [`## Topic ${s + 1}.${t + 1}`, '', '```bash', '# not a heading', `echo "chapter ${s + 1} topic ${t + 1}"`, '```', '', ...Array.from({ length: 21 }, (_, p) => [`BIG ${s + 1}.${t + 1}.${p + 1} alpha bravo charlie delta echo foxtrot golf hotel india juliet kilo.`, '']).flat()].flat())].flat()).flat().join('\n');
    await seed(page, { docs: [{ key: 'big', title: 'Big sections', content: big }], storage: { innerSidebarVisible: 'false' } });
    await page.waitForSelector('.sc-editor-cm .cm-content', { timeout: 15000 });
    await sleep(800);
    const lines = big.split('\n').length;
    // (a far jump lands where CodeMirror's estimated heights put it, and settles once they are measured: the
    // expectation is read from the document's own text at the line that IS the first one under the section line)
    await scrollToMarker(page, 'BIG 120.3.10 ');
    await sleep(600);
    await scrollToMarker(page, 'BIG 120.3.10 ');
    await sleep(600);
    const expected = await page.evaluate(() => {
      const s = document.querySelector('.sc-editor-cm').editorSurface;
      const view = s.view;
      const block = view.lineBlockAtHeight(view.scrollDOM.scrollTop - view.documentPadding.top + s.sectionLineHeight());
      let n = view.state.doc.lineAt(block.from).number;
      let topic = null; let chapter = null;
      for (; n >= 1 && !chapter; n--) {
        const text = view.state.doc.line(n).text;
        if (!topic && /^## Topic /.test(text)) topic = text.slice(3);
        if (/^# Chapter /.test(text)) chapter = text.slice(2);
      }
      return [chapter, topic].filter(Boolean);
    });
    l = await waitLine(page, (x) => x.shown && x.chain.join('|') === expected.join('|'), 8000);
    check(`${engine}: in a document of ${lines} lines, far down, the chain is the section of the line at the top (${expected.join(' > ')})`, expected.length === 2 && /^Chapter 1[12]\d$/.test(expected[0]) && l.chain.join('|') === expected.join('|'), JSON.stringify({ chain: l.chain, expected }));
    const cost = await page.evaluate(async () => {
      const s = document.querySelector('.sc-editor-cm').editorSurface;
      const scroller = s.view.scrollDOM;
      const start = scroller.scrollTop;
      let longest = 0; let frames = 0; let last = performance.now();
      const seen = new Set();
      for (let i = 0; i < 90; i++) {
        scroller.scrollTop = start - i * 260;
        await new Promise((r) => requestAnimationFrame(r));
        const now = performance.now(); longest = Math.max(longest, now - last); last = now; frames += 1;
        const nav = document.querySelector('[data-testid="editor-section-line"]');
        if (nav) seen.add(nav.textContent);
      }
      return { longest: Math.round(longest), frames, chains: seen.size };
    });
    check(`${engine}: scrolling it through ${cost.frames} frames keeps every frame short (longest ${cost.longest} ms) while the chain follows (${cost.chains} different chains)`, cost.longest < 120 && cost.chains >= 4, JSON.stringify(cost));
    // ... and its preview (long: read in stretches, shown page by page) has the line for the same place, and a segment goes to its heading
    await scrollToMarker(page, 'BIG 120.3.10 ');
    await sleep(600);
    const inEditor = await waitLine(page, (x) => x.shown && x.chain.length === 2);
    await page.locator('[data-testid="documents-pane-left"] [data-testid="editor-mode-toggle"]').first().click();
    let pl = await waitPreviewLine(page, (x) => x.shown && x.chain.join('|') === inEditor.chain.join('|'), 'left', 15000);
    check(`${engine}: the big document's preview opens at the editor's place with the editor's chain (${inEditor.chain.join(' > ')})`, pl.shown && pl.chain.join('|') === inEditor.chain.join('|'), JSON.stringify({ editor: inEditor.chain, preview: pl.chain }));
    await page.locator('[data-testid="documents-pane-left"] [data-testid="editor-section-line"][data-view="preview"] [data-testid="editor-section-segment"]').nth(1).click();
    pl = await waitPreviewLine(page, (x) => x.shown && x.chain[0] === inEditor.chain[0] && x.chain[1] !== inEditor.chain[1], 'left', 8000);
    await sleep(500);
    const topicTop = await page.evaluate((text) => { const box = document.querySelector('[data-testid="documents-pane-left"] .markdown-preview'); const h = Array.from(box.querySelectorAll('h2')).find((el) => el.textContent.trim() === text); return h ? Math.round(h.getBoundingClientRect().top - box.getBoundingClientRect().top) : null; }, inEditor.chain[1]);
    check(`${engine}: ... clicking "${inEditor.chain[1]}" there puts that heading right under the line (${topicTop} px), which shows the section before it (${pl.chain.join(' > ')})`, pl.chain[0] === inEditor.chain[0] && /^Topic /.test(pl.chain[1] || '') && pl.chain[1] !== inEditor.chain[1] && topicTop !== null && Math.abs(topicTop - pl.nav.height) <= 3, JSON.stringify({ chain: pl.chain, topicTop }));
    check(`${engine}, big document: no page error`, errors.length === 0, errors.join(' || '));
    await context.close();

    // 5. a narrow desktop window: still there (it is one line over the text)
    ({ context, page, errors } = await open(browser, { viewport: { width: 700, height: 800 } }));
    ids = await openGuide(page);
    await scrollToMarker(page, 'MARKRUN paragraph 3');
    l = await waitLine(page, (x) => x.shown && x.chain.length === 3);
    check(`${engine}, narrow window: the line is shown, on one line, inside the editor's width`, l.shown && l.chain.length === 3 && l.oneLine && !l.navOverflows && l.nav.right <= l.scroller.right + 1, JSON.stringify({ chain: l.chain, nav: l.nav, scroller: l.scroller }));
    await context.close();

    // 6. the phone layout: not shown (a short screen, and targets too small for a finger)
    ({ context, page, errors } = await open(browser, { viewport: { width: 390, height: 800 }, hasTouch: true, isMobile: engine !== 'webkit' ? true : undefined, deviceScaleFactor: 2 }));
    if (!(await page.evaluate(() => window.matchMedia('(pointer: coarse)').matches))) {
      console.log(`SKIP (${engine}): this engine reports no coarse pointer under emulation - the phone layout cannot be reached here`);
    } else {
      ids = await openGuide(page);
      const phone = await page.evaluate(() => document.documentElement.getAttribute('data-mobile') === 'true');
      await scrollToMarker(page, 'MARKRUN paragraph 3');
      await sleep(700);
      l = await line(page);
      check(`${engine}, phone layout: the editor is scrolled into a section and no section line is shown`, phone && !l.shown && l.scrollTop > 200, JSON.stringify({ phone, shown: l.shown, scrollTop: l.scrollTop }));
      check(`${engine}, phone layout: no page error`, errors.length === 0, errors.join(' || '));
    }
    await context.close();
  }
} catch (e) {
  check('the run completed', false, e && e.stack ? e.stack.split('\n').slice(0, 6).join(' ') : String(e));
} finally {
  await stop();
}
console.log(`\n${failed ? failed + ' check(s) failed' : 'All checks passed'}`);
process.exit(failed ? 1 : 0);
