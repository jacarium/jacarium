#!/usr/bin/env node
/**
 * A fenced code block in the Documents editor is one continuous shape - no
 * seams between its lines. The block's background and its left bar are
 * painted line by line (CodeMirror's line decorations, .cm-line.cm-code-block
 * in src/index.css); on a phone (3 device pixels per CSS pixel, a line height
 * that is not a whole number of device pixels once the text size or the zoom
 * is anything but the default) two neighbouring line boxes round to different
 * device pixels and the page showed through between them: dark lines across
 * the block and a bar cut into segments, worst around wrapped and empty lines.
 * The fix paints an underlay behind every line that reaches one pixel into
 * its neighbours, in the same opaque colours (src/index.css).
 *
 * In WebKit AND Chromium (Playwright, against the Vite dev server, no
 * backend) at a phone's settings - 390 x 844, deviceScaleFactor 3, touch, the
 * phone layout - with a document whose fenced block has a wrapped line and
 * empty lines; unfocused and focused; at the default size, with a root font
 * size that makes the line height fractional (a phone's larger text), and
 * scaled and moved by fractions of a pixel (a CSS transform: the lines' edges
 * are then anti-aliased, which is what a phone does while it zooms and what
 * shows the seams in a headless browser too):
 *
 *   - the block's lines are consecutive boxes: no gap between one line's
 *     bottom and the next line's top, and every line carries the underlay,
 *     which overlaps its neighbours (first / last line: not outside the block);
 *   - a screenshot, read in device pixels: down the left bar's column, from
 *     the block's first line to its last, every pixel is the bar's colour;
 *     down a column of the block's background (left of the text), every
 *     pixel is the code background - no pixel of the page between two lines;
 *   - the block's outline is what it was: its first line's top and its last
 *     line's bottom are where the lines are, nothing painted above or below;
 *   - a desktop-sized page (1280 x 820, 1 device pixel per CSS pixel) passes
 *     the same checks, and the line heights are what they are without the
 *     underlay (it takes no room).
 *
 * Needs playwright-core (an engine that is not installed is SKIPPED by name)
 * and pngjs. Port CODE_SEAMS_TEST_PORT (5354); CODE_SEAMS_ENGINES picks the
 * engines. Synthetic text only.
 * Run: node tests/editor-code-block-seams-live.test.mjs
 */
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { reapOnExit } from './helpers/reap.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const req = createRequire(path.join(REPO, 'package.json'));
const PORT = Number(process.env.CODE_SEAMS_TEST_PORT || 5354);
const ENGINES = (process.env.CODE_SEAMS_ENGINES || 'webkit,chromium').split(',').map((s) => s.trim()).filter(Boolean);
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail !== '' ? ' | ' + String(detail).slice(0, 900) : ''}`); if (!ok) failed++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
if (process.env.SKIP_BROWSER_TESTS) { console.log('SKIP: SKIP_BROWSER_TESTS is set'); process.exit(0); }
let pw; let PNG;
try { pw = req('playwright-core'); } catch { console.log('SKIP: playwright-core is not installed'); process.exit(0); }
try { PNG = req('pngjs').PNG; } catch { console.log('SKIP: pngjs is not installed'); process.exit(0); }
const portFree = (port) => new Promise((resolve) => { const s = createServer(); s.once('error', () => resolve(false)); s.listen(port, '127.0.0.1', () => s.close(() => resolve(true))); });
if (!(await portFree(PORT))) { console.log(`SKIP: port ${PORT} is busy (CODE_SEAMS_TEST_PORT)`); process.exit(0); }
const browsers = {};
for (const engine of ENGINES) {
  try { browsers[engine] = await pw[engine].launch(); } catch (e) { console.log(`SKIP (${engine}): it could not start (${String(e.message).split('\n')[0]})`); }
}
if (!Object.keys(browsers).length) { console.log('SKIP: no browser engine could start'); process.exit(0); }
const vite = reapOnExit(spawn(process.execPath, [path.join(REPO, 'node_modules', 'vite', 'bin', 'vite.js'), '--port', String(PORT), '--strictPort'], { cwd: REPO, stdio: 'ignore' }));
const URL_ = `http://localhost:${PORT}/`;
let ready = false;
for (let i = 0; i < 240 && !ready; i++) { try { ready = (await fetch(URL_)).ok; } catch { await sleep(250); } }
const stop = async () => { for (const b of Object.values(browsers)) { try { await b.close(); } catch { /* gone */ } } try { vite.kill('SIGTERM'); } catch { /* gone */ } };
if (!ready) { console.log('SKIP: the Vite dev server did not come up'); await stop(); process.exit(0); }

const DOC = [
  '# Pipeline sample', '', 'A paragraph before the block.', '',
  '```yaml', 'mkdir -p .example', '', 'jobs:', '  build:', '    docker:',
  '      - image: python:3.6 # similar to "image" in the other system, a comment long enough to wrap on a phone',
  '    steps:', '      - checkout', '', '      - run: | # another comment that is long enough to wrap around to a second row here',
  '          pip install -r requirements.txt', '```', '', 'A paragraph after the block.', '',
].join('\n');

async function open(browser, options) {
  const context = await browser.newContext({ reducedMotion: 'reduce', ...options });
  await context.addInitScript(() => { try { localStorage.setItem('whatsNewLastSeen', '99.0.0'); localStorage.setItem('expandedDocumentCategories', JSON.stringify(['General'])); } catch { /* no storage */ } });
  await context.route('**/api/**', (r) => r.fulfill({ status: 404, json: { error: 'no backend in this test' } }));
  await context.route('**/socket.io/**', (r) => r.abort());
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(URL_, { waitUntil: 'load' }); await sleep(1500);
  await page.evaluate(async (doc) => {
    const { db } = await import('/src/db/database.js');
    await db.documents.clear();
    const id = await db.documents.add({ title: 'Pipeline sample', content: doc, category: 'General', stableId: 'sid-seams', createdAt: new Date(), updatedAt: new Date() });
    localStorage.setItem('documentOpenTabs', JSON.stringify([{ id, title: 'Pipeline sample' }]));
    localStorage.setItem('currentDocumentId', JSON.stringify(id));
  }, DOC);
  await page.reload({ waitUntil: 'load' });
  await sleep(1500);
  for (let i = 0; i < 6; i++) { const b = page.getByRole('button', { name: /^Got it!$/ }); if (await b.count()) { await b.first().click().catch(() => {}); break; } await sleep(250); }
  return { context, page, errors };
}

// the block's geometry, in CSS pixels
const geometry = (page) => page.evaluate(() => {
  const lines = Array.from(document.querySelectorAll('.sc-editor-cm .cm-line.cm-code-block'));
  const cs = lines.length ? getComputedStyle(lines[0]) : null;
  return {
    mobile: document.documentElement.getAttribute('data-mobile'),
    dpr: window.devicePixelRatio,
    codeBg: (() => { const d = document.createElement('div'); d.style.background = 'var(--os-code-bg)'; document.querySelector('.sc-editor-cm').appendChild(d); const c = getComputedStyle(d).backgroundColor; d.remove(); return c; })(),
    paint: cs ? cs.backgroundImage : null,
    lines: lines.map((l) => {
      const r = l.getBoundingClientRect();
      const u = getComputedStyle(l, '::after');
      return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, height: r.height, text: l.textContent.slice(0, 24), first: l.classList.contains('cm-code-block-first'), last: l.classList.contains('cm-code-block-last'),
        position: getComputedStyle(l).position,
        under: { content: u.content, position: u.position, top: parseFloat(u.top), bottom: parseFloat(u.bottom), z: u.zIndex, paint: u.backgroundImage, events: u.pointerEvents } };
    }),
  };
});
const rgb = (s) => (String(s).match(/[\d.]+/g) || []).slice(0, 3).map(Number);
const near = (a, b, tol = 2) => a.length === 3 && b.length === 3 && a.every((v, i) => Math.abs(v - b[i]) <= tol);

// a column of the screenshot, in device pixels, between two CSS y positions: how many pixels are not `colour`
async function column(page, g, xCss, colour, { from, to }) {
  const png = PNG.sync.read(await page.screenshot({ type: 'png', scale: 'device' }));
  const scale = png.width / (await page.evaluate(() => window.innerWidth));
  const x = Math.round(xCss * scale);
  const y0 = Math.ceil(from * scale) + 2; const y1 = Math.floor(to * scale) - 2;   // (the block's own top and bottom edges may be anti-aliased)
  const off = [];
  for (let y = y0; y <= y1 && y < png.height; y++) {
    const i = (y * png.width + x) * 4;
    const px = [png.data[i], png.data[i + 1], png.data[i + 2]];
    if (!near(px, colour)) off.push(`${y}:${px.join(',')}`);
  }
  return { scale, rows: Math.max(0, Math.min(y1, png.height - 1) - y0 + 1), off };
}

async function checks(tag, page, { wrapped = true } = {}) {
  // bring the whole block into view, away from the edges
  await page.evaluate(() => { const first = document.querySelector('.sc-editor-cm .cm-line.cm-code-block'); if (first) first.scrollIntoView({ block: 'start' }); const s = document.querySelector('.sc-editor-cm .cm-scroller'); if (s) s.scrollTop = Math.max(0, s.scrollTop - 60); });
  await sleep(500);
  const g = await geometry(page);
  const L = g.lines;
  check(`${tag}: the block's lines are there (a wrapped line and empty lines among them)`, L.length === 13 && L[0].first && L[L.length - 1].last && (!wrapped || L.some((l) => l.height > L[0].height * 1.6)) && L.some((l) => l.text === ''), JSON.stringify(L.map((l) => [l.text, Math.round(l.height * 100) / 100])));
  if (L.length < 3) return;
  const gaps = L.slice(1).map((l, i) => Math.round((l.top - L[i].bottom) * 1000) / 1000);
  check(`${tag}: the lines are consecutive boxes (no gap between one line's bottom and the next line's top)`, gaps.every((d) => Math.abs(d) < 0.01), JSON.stringify(gaps));
  const bg = rgb(g.codeBg);
  check(`${tag}: every line carries the underlay: behind the line (z-index -1), painted exactly as the line is (the edge and the background as one layer), no pointer events, reaching one pixel into its neighbours - but not outside the block on the first and the last line`,
    L.every((l, i) => l.position === 'relative' && l.under.content !== 'none' && l.under.position === 'absolute' && l.under.z === '-1' && l.under.events === 'none' && /gradient/.test(l.under.paint) && l.under.paint === g.paint
      && Math.abs(l.under.top - (i === 0 ? 0 : -1)) < 0.01 && Math.abs(l.under.bottom - (i === L.length - 1 ? 0 : -1)) < 0.01),
    JSON.stringify(L.map((l) => l.under)).slice(0, 700));
  const first = L[0]; const last = L[L.length - 1];
  const visible = last.bottom < (await page.evaluate(() => window.innerHeight)) && first.top > 0;
  check(`${tag}: (the whole block is in view)`, visible, JSON.stringify({ top: first.top, bottom: last.bottom }));
  // the bar's colour: read from the middle of the first line's bar, then required all the way down
  const probe = PNG.sync.read(await page.screenshot({ type: 'png', scale: 'device' }));
  const scale = probe.width / (await page.evaluate(() => window.innerWidth));
  const at = (xCss, yCss) => { const i = (Math.round(yCss * scale) * probe.width + Math.round(xCss * scale)) * 4; return [probe.data[i], probe.data[i + 1], probe.data[i + 2]]; };
  const barColour = at(first.left + 1.5, (first.top + first.bottom) / 2);
  const pageColour = at(first.left + 1.5, first.top - 6);
  const bandColour = at(first.left + 5, (first.top + first.bottom) / 2);
  check(`${tag}: (the bar, the code background and the page are three different colours in the screenshot; ${Math.round(scale * 100) / 100} device pixels per CSS pixel)`, !near(barColour, bandColour, 10) && near(bandColour, bg, 3) && !near(bandColour, pageColour, 3) && !near(barColour, pageColour, 10), JSON.stringify({ barColour, bandColour, bg, pageColour }));
  const bar = await column(page, g, first.left + 1.5, barColour, { from: first.top, to: last.bottom });
  check(`${tag}: down the left bar's column every device pixel is the bar's colour, from the first line to the last (${bar.rows} rows)`, bar.rows > 100 && bar.off.length === 0, `${bar.off.length} off: ${bar.off.slice(0, 12).join(' ')}`);
  const band = await column(page, g, first.left + 5, bandColour, { from: first.top, to: last.bottom });
  check(`${tag}: down a column of the block's background every device pixel is the code background (${band.rows} rows)`, band.rows > 100 && band.off.length === 0, `${band.off.length} off: ${band.off.slice(0, 12).join(' ')}`);
  // nothing painted outside the block: just above the first line and just below the last, the page's colour
  const above = at(first.left + 5, first.top - 2); const below = at(first.left + 5, last.bottom + 2);
  check(`${tag}: nothing is painted above the first line or below the last (the block's outline is the lines')`, near(above, pageColour, 3) && near(below, pageColour, 3), JSON.stringify({ above, below, pageColour }));
}

async function run(engine, browser) {
  const phone = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, hasTouch: true, ...(engine === 'firefox' ? {} : { isMobile: true }) };
  for (const [name, options] of [['phone', phone], ['desktop', { viewport: { width: 1280, height: 820 }, deviceScaleFactor: 1 }]]) {
    const { context, page, errors } = await open(browser, options);
    try {
      const tag0 = `${engine} ${name}`;
      const hasEditor = await page.waitForSelector('.sc-editor-cm .cm-line.cm-code-block', { timeout: 20000 }).then(() => true, () => false);
      check(`${tag0}: the editor shows the document with its code block${name === 'phone' ? ' in the phone layout' : ''}`, hasEditor && (await page.evaluate(() => document.documentElement.getAttribute('data-mobile'))) === (name === 'phone' ? 'true' : null), await page.evaluate(() => document.documentElement.getAttribute('data-mobile')));
      if (!hasEditor) continue;
      const wrapped = name === 'phone';
      await checks(`${tag0}, at rest`, page, { wrapped });
      const heightsBefore = (await geometry(page)).lines.map((l) => Math.round(l.height * 100) / 100);
      // focused: a caret in the block (a tap on a line)
      const tap = await page.evaluate(() => { const l = document.querySelectorAll('.sc-editor-cm .cm-line.cm-code-block')[3].getBoundingClientRect(); return { x: l.left + 60, y: (l.top + l.bottom) / 2 }; });
      if (name === 'phone') await page.touchscreen.tap(tap.x, tap.y); else await page.mouse.click(tap.x, tap.y);
      await sleep(500);
      check(`${tag0}: (the editor has the focus)`, await page.evaluate(() => document.querySelector('.sc-editor-cm').editorSurface.view.hasFocus));
      await checks(`${tag0}, focused`, page, { wrapped });
      await page.evaluate(() => document.activeElement && document.activeElement.blur()); await sleep(200);
      // a text size that makes the line height a fraction of a device pixel
      for (const size of ['17.3px', '18.7px']) {
        await page.evaluate((s) => { document.documentElement.style.fontSize = s; }, size); await sleep(600);
        await checks(`${tag0}, root font size ${size}`, page, { wrapped });
      }
      await page.evaluate(() => { document.documentElement.style.fontSize = ''; }); await sleep(300);
      // scaled and moved by a fraction of a pixel (a transform: the lines' edges then fall between device pixels and
      // are anti-aliased, as on a phone while it zooms - where the page showed through between two lines)
      for (const transform of ['translate(0.37px, 0.41px)', 'scale(1.013) translate(0.2px, 0.3px)', 'scale(0.981)', 'scale(1.137)']) {
        await page.evaluate((t) => { const e = document.querySelector('.sc-editor-cm'); e.style.transformOrigin = '0 0'; e.style.transform = t; }, transform); await sleep(600);
        await checks(`${tag0}, ${transform}`, page, { wrapped });
      }
      await page.evaluate(() => { const e = document.querySelector('.sc-editor-cm'); e.style.transform = ''; e.style.transformOrigin = ''; }); await sleep(400);
      const heightsAfter = (await geometry(page)).lines.map((l) => Math.round(l.height * 100) / 100);
      check(`${tag0}: the lines' heights are unchanged by all of it (the underlay takes no room)`, JSON.stringify(heightsBefore) === JSON.stringify(heightsAfter), JSON.stringify({ heightsBefore, heightsAfter }));
      check(`${tag0}: no page error`, errors.length === 0, errors.join(' || '));
    } finally { await context.close(); }
  }
}

try {
  for (const [engine, browser] of Object.entries(browsers)) await run(engine, browser);
} catch (e) {
  check('the run completed', false, e && e.stack ? e.stack.split('\n').slice(0, 5).join(' ') : String(e));
} finally {
  await stop();
}
console.log(`\n${failed ? failed + ' check(s) failed' : 'All checks passed'}`);
process.exit(failed ? 1 : 0);
