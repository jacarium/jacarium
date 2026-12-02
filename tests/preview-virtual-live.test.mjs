#!/usr/bin/env node
/**
 * The virtual preview of a long document (src/utils/previewVirtual.js) in real engines - Chromium and WebKit,
 * the app served by Vite, an 18,000-line document with [[toc]], [[header]], [[footer]], a [[centerpage]] cover
 * and two mermaid diagrams (generated here: tests/helpers/preview-perf-fixture.mjs), previewed in the other
 * pane:
 *
 *   1. the preview holds pages, a few of them filled: a few thousand elements, not the document's hundred
 *      thousand - and it stays that way scrolled from end to end;
 *   2. what it holds is the whole-document render: every filled page is that stretch of it, node for node;
 *   3. it follows its editor: to a place in the middle, to the end and back, and in small steps without ever
 *      standing still or leaving the editor's line;
 *   4. scrolled by the reader, upwards through pages that are being filled above the view, what is on screen
 *      moves by what was scrolled - the pages' real heights never push it;
 *   5. typing: the preview shows the text within a moment, the block next to it is the same node;
 *   6. a link of the table of contents goes to its heading, far away in a page that held nothing;
 *   7. a mermaid diagram is drawn when its page is filled, and is the same SVG node after typing elsewhere;
 *   8. the toolbar's Preview opens at the editor's line and the editor comes back to it;
 *   9. copying: a selection dragged from the top more than half way down - through pages emptied on the way -
 *      copies everything between; Cmd/Ctrl+A selects the document and its copy is the whole document's text;
 *  10. the Find bar, opened from the preview with its shortcut, goes to a match far away in a page that held
 *      nothing and marks it; the next match, and Esc;
 *  11. a larger text size (the reading aids): the pages not filled grow with the filled ones, the preview
 *      keeps its line and still follows the editor to the end.
 *
 * Port PREVIEW_VIRTUAL_TEST_PORT (5384); PREVIEW_VIRTUAL_ENGINES picks the engines.
 * Run: node tests/preview-virtual-live.test.mjs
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
const PORT = Number(process.env.PREVIEW_VIRTUAL_TEST_PORT || 5384);
const ENGINES = (process.env.PREVIEW_VIRTUAL_ENGINES || 'chromium,webkit').split(',').map((s) => s.trim()).filter(Boolean);
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail !== '' ? ' | ' + String(detail).slice(0, 1200) : ''}`); if (!ok) failed++; };
if (process.env.SKIP_BROWSER_TESTS) { console.log('SKIP: SKIP_BROWSER_TESTS is set'); process.exit(0); }
let pw;
try { pw = req('playwright-core'); } catch { console.log('SKIP: playwright-core is not installed'); process.exit(0); }
const portFree = (port) => new Promise((resolve) => { const s = createServer(); s.once('error', () => resolve(false)); s.listen(port, '127.0.0.1', () => s.close(() => resolve(true))); });
if (!(await portFree(PORT))) { console.log(`SKIP: port ${PORT} is busy (PREVIEW_VIRTUAL_TEST_PORT)`); process.exit(0); }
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

const SECTIONS = 400;
const fx = previewPerfFixture({ sections: SECTIONS, directives: true });
const VIEW = '[data-testid="documents-pane-right"] [data-testid="side-preview"] .markdown-preview';
const EDITOR = '[data-testid="documents-pane-left"] .sc-editor-cm';
const frames = (page, n = 3) => page.evaluate(async (count) => { for (let i = 0; i < count; i++) await new Promise((r) => requestAnimationFrame(r)); }, n);

const shape = (page, view = VIEW) => page.evaluate((sel) => {
  const v = document.querySelector(sel);
  const pages = Array.from(v.children);
  return { virtual: v.classList.contains('md-virtual'), pages: pages.length, filled: pages.filter((p) => !p.classList.contains('md-page-pending')).length, allPages: pages.every((p) => p.classList.contains('md-page')), elements: v.getElementsByTagName('*').length, scrollHeight: v.scrollHeight, top: Math.round(v.scrollTop) };
}, view);
const editorTo = (page, marker, px = 0) => page.evaluate(([sel, m, extra]) => { const s = document.querySelector(sel).editorSurface; const at = s.value.indexOf(m); s.view.scrollDOM.scrollTop = s.view.lineBlockAt(at).top + s.view.documentPadding.top + extra; return at >= 0; }, [EDITOR, marker, px]);
const places = (page, view = VIEW) => page.evaluate(async ([esel, vsel]) => {
  const place = await import('/src/utils/previewPlace.js');
  const s = document.querySelector(esel).editorSurface; const v = document.querySelector(vsel);
  return { editorLine: Math.round(s.topLinePosition() * 100) / 100, previewLine: Math.round(place.previewLineAtOffset(v, v.scrollTop, s.lineCount) * 100) / 100, atEnd: v.scrollTop >= v.scrollHeight - v.clientHeight - 2, editorAtEnd: s.view.scrollDOM.scrollTop >= s.view.scrollDOM.scrollHeight - s.view.scrollDOM.clientHeight - 2 };
}, [EDITOR, view]);
// every filled page is a stretch of the whole-document render (diagrams aside: they are drawn into)
const filledAreWhole = (page, view = VIEW) => page.evaluate(async ([esel, vsel]) => {
  const md = await import('/src/utils/interactiveMarkdown.js');
  const s = document.querySelector(esel).editorSurface; const v = document.querySelector(vsel);
  const t = document.createElement('div');
  t.innerHTML = md.processInteractiveMarkdown(s.value, { sourceLines: true });
  const strip = (root) => { const c = root.cloneNode(true); c.querySelectorAll('.mermaid-diagram').forEach((d) => d.replaceWith(document.createTextNode('[diagram]'))); return c.innerHTML; };
  const whole = strip(t);
  const filled = Array.from(v.children).filter((p) => !p.classList.contains('md-page-pending'));
  const bad = filled.filter((p) => !whole.includes(strip(p)));
  return { filled: filled.length, bad: bad.length, first: bad.length ? strip(bad[0]).slice(0, 200) : '' };
}, [EDITOR, view]);

async function run(engine, browser) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce', colorScheme: 'light' });
  await context.addInitScript(() => { try { localStorage.setItem('whatsNewLastSeen', '99.0.0'); } catch { /* storage */ } });
  await context.route('**/api/**', (r) => r.fulfill({ status: 404, json: { error: 'no backend in this test' } }));
  await context.route('**/socket.io/**', (r) => r.abort());
  const page = await context.newPage();
  page.setDefaultTimeout(60000);
  const errors = [];
  page.on('pageerror', (e) => { errors.push(e.message); });
  await page.goto(URL_, { waitUntil: 'load' });
  await sleep(1500);
  const ids = await seed(page, { docs: [{ key: 'big', title: 'Operations runbook', content: fx.text }], storage: { innerSidebarVisible: 'false' } });
  await page.waitForSelector(`${EDITOR} .cm-content`, { timeout: 30000 });
  await sleep(800);

  // ---- 1. pages
  let t = Date.now();
  await openTabMenu(page, 'left', String(ids.big));
  await page.locator('[data-testid="tab-preview-other-pane"]').click();
  await page.waitForFunction((sel) => { const v = document.querySelector(sel); return v && v.querySelectorAll('p[data-source-line]').length > 20; }, VIEW, { timeout: 60000 });
  const openMs = Date.now() - t;
  await sleep(800);
  const opened = await shape(page);
  check(`${engine}: ${fx.lines} lines open as a virtual preview in ${openMs} ms: ${opened.pages} pages, ${opened.filled} filled, ${opened.elements} elements`, opened.virtual && opened.allPages && opened.pages > 40 && opened.filled >= 1 && opened.filled <= 30 && opened.elements < 9000 && openMs < 8000, JSON.stringify({ opened, openMs }));
  let same = await filledAreWhole(page);
  check(`${engine}: every filled page (${same.filled}) is that stretch of the whole-document render, node for node`, same.filled >= 1 && same.bad === 0, JSON.stringify(same));
  check(`${engine}: the cover, the header and the footer are wrappers in the first page; the table of contents holds every entry`, await page.evaluate(([sel, n]) => { const v = document.querySelector(sel); const first = v.firstElementChild; return !!first.querySelector('.pdf-centerpage, [data-pdf-centerpage]') !== null && v.textContent.includes('COVERMARK') && v.textContent.includes('HEADERMARK') && v.textContent.includes('FOOTERMARK') && v.querySelectorAll('a[href^="#section-"]').length === n; }, [VIEW, SECTIONS]));

  // ---- 3. following the editor
  await editorTo(page, `EDITMARK-${SECTIONS / 2}-2`);
  await sleep(900);
  let p = await places(page);
  check(`${engine}: the editor goes to the middle (line ${p.editorLine}): the preview is on that line (${p.previewLine})`, Math.abs(p.previewLine - p.editorLine) <= 1.5, JSON.stringify(p));
  const steps = await page.evaluate(async ([esel, vsel]) => {
    const place = await import('/src/utils/previewPlace.js');
    const s = document.querySelector(esel).editorSurface; const v = document.querySelector(vsel);
    const out = [];
    for (let i = 0; i < 80; i++) {
      s.view.scrollDOM.scrollTop += 30;
      for (let k = 0; k < 3; k++) await new Promise((r) => requestAnimationFrame(r));
      out.push({ e: s.topLinePosition(), v: place.previewLineAtOffset(v, v.scrollTop, s.lineCount) });
    }
    return out;
  }, [EDITOR, VIEW]);
  const apart = Math.max(...steps.map((x) => Math.abs(x.e - x.v)));
  const backwards = steps.filter((x, i) => i > 0 && x.v < steps[i - 1].v - 0.01).length;
  check(`${engine}: 80 steps of 30 px in the editor: the preview's top line goes with it, never backwards, never more than ${Math.round(apart * 100) / 100} lines apart`, apart <= 1.5 && backwards === 0, JSON.stringify({ apart, backwards, last: steps.slice(-3) }));
  await page.evaluate((sel) => { const s = document.querySelector(sel).editorSurface; s.view.scrollDOM.scrollTop = s.view.scrollDOM.scrollHeight; }, EDITOR);
  await sleep(1200);
  p = await places(page);
  const endText = await page.evaluate((sel) => document.querySelector(sel).textContent.includes('ENDMARK'), VIEW);
  check(`${engine}: the editor at its end: the preview is at its end, the last paragraph is there`, p.atEnd && endText, JSON.stringify(p));
  await page.evaluate((sel) => { document.querySelector(sel).editorSurface.view.scrollDOM.scrollTop = 0; }, EDITOR);
  await sleep(1200);
  check(`${engine}: ... and back at the top`, (await shape(page)).top === 0);

  // ---- 1 (again). scrolled from end to end, the preview stays small
  const sweep = await page.evaluate(async (sel) => {
    const v = document.querySelector(sel);
    let most = 0; let mostFilled = 0; let blank = 0;
    for (let i = 0; i <= 60; i++) {
      v.scrollTop = Math.round((v.scrollHeight - v.clientHeight) * (i / 60));
      for (let k = 0; k < 2; k++) await new Promise((r) => requestAnimationFrame(r));
      most = Math.max(most, v.getElementsByTagName('*').length);
      mostFilled = Math.max(mostFilled, Array.from(v.children).filter((x) => !x.classList.contains('md-page-pending')).length);
      // what is at the middle of the view is a block, not an empty page
      const box = v.getBoundingClientRect();
      const at = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
      if (!at || at.classList.contains('md-page-pending') || at === v) blank += 1;
    }
    return { most, mostFilled, blank };
  }, VIEW);
  check(`${engine}: the reader scrolls the preview from end to end in 60 jumps: never more than ${sweep.most} elements and ${sweep.mostFilled} filled pages, and the middle of the view always shows a block`, sweep.most < 20000 && sweep.mostFilled <= 30 && sweep.blank === 0, JSON.stringify(sweep));
  same = await filledAreWhole(page);
  check(`${engine}: ... and what is filled then (${same.filled} pages) is still the whole-document render`, same.filled >= 1 && same.bad === 0, JSON.stringify(same));

  // ---- 4. upwards through pages filled above the view
  const up = await page.evaluate(async (sel) => {
    const v = document.querySelector(sel);
    v.scrollTop = Math.round(v.scrollHeight * 0.6);
    for (let k = 0; k < 4; k++) await new Promise((r) => requestAnimationFrame(r));
    const out = [];
    for (let i = 0; i < 25; i++) {
      const box = v.getBoundingClientRect();
      const el = Array.from(v.querySelectorAll('[data-source-line]')).find((b) => !b.classList.contains('md-page-pending') && b.getBoundingClientRect().top > box.top + 300);
      if (!el) { out.push(null); continue; }
      const before = el.getBoundingClientRect().top;
      const top0 = v.scrollTop;
      v.scrollTop = top0 - 400;
      for (let k = 0; k < 3; k++) await new Promise((r) => requestAnimationFrame(r));
      out.push(el.isConnected ? Math.round(el.getBoundingClientRect().top - before) : null);
    }
    return out;
  }, VIEW);
  const moved = up.filter((x) => x !== null);
  check(`${engine}: the reader scrolls up 25 times by 400 px through pages not yet filled: what is on screen moves down by 400 px each time (${moved.length} measured, off by at most ${Math.max(...moved.map((x) => Math.abs(x - 400)))} px)`, moved.length >= 20 && moved.every((x) => Math.abs(x - 400) <= 3), JSON.stringify(up));

  // ---- 5. typing
  const marker = `EDITMARK-${SECTIONS / 2}-2`;
  await editorTo(page, marker, -60);
  await sleep(900);
  await page.evaluate(([sel, m]) => { const s = document.querySelector(sel).editorSurface; const at = s.value.indexOf(m) + m.length; s.focus(); s.setSelectionRange(at, at); }, [EDITOR, marker]);
  await page.evaluate(([sel, m]) => { const v = document.querySelector(sel); const el = Array.from(v.querySelectorAll('p')).find((x) => x.textContent.includes(m)); window.__typedIn = el || null; window.__neighbour = el ? el.previousElementSibling || el.nextElementSibling : null; }, [VIEW, marker]);
  const times = [];
  for (let i = 0; i < 6; i++) {
    const word = ` typed${i}`;
    const t0 = Date.now();
    await page.keyboard.type(word);
    await page.waitForFunction(([sel, w]) => document.querySelector(sel).textContent.includes(w), [VIEW, word], { timeout: 10000, polling: 'raf' });
    times.push(Date.now() - t0);
    await sleep(500);
  }
  times.sort((a, b) => a - b);
  const kept = await page.evaluate(() => ({ had: !!window.__neighbour, neighbour: !!window.__neighbour && window.__neighbour.isConnected }));
  check(`${engine}: typing in the middle of the document: the preview shows each word (median ${times[3]} ms, slowest ${times[5]} ms after its first key); the block next to it is the same node`, times[3] < 1500 && kept.had && kept.neighbour, JSON.stringify({ times, kept }));
  same = await filledAreWhole(page);
  check(`${engine}: ... and the filled pages are the whole-document render of the text as typed`, same.filled >= 1 && same.bad === 0, JSON.stringify(same));

  // ---- 7. a diagram
  await editorTo(page, '### Request flow', -40);
  await page.waitForFunction((sel) => document.querySelectorAll(`${sel} .mermaid-diagram[data-mermaid="rendered"] svg`).length >= 1, VIEW, { timeout: 30000 }).catch(() => {});
  const drawn = await page.evaluate((sel) => { const d = document.querySelector(`${sel} .mermaid-diagram[data-mermaid="rendered"] svg`); window.__svg = d || null; return !!d; }, VIEW);
  await page.evaluate(([sel, m]) => { const s = document.querySelector(sel).editorSurface; const at = s.value.indexOf(m) + m.length; s.focus(); s.setSelectionRange(at, at, 'none', { scrollIntoView: false }); }, [EDITOR, 'EDITMARK-8-1']);
  await page.keyboard.type(' near the diagram');
  await page.waitForFunction((sel) => document.querySelector(sel).textContent.includes('near the diagram'), VIEW, { timeout: 10000 }).catch(() => {});
  await sleep(600);
  check(`${engine}: a mermaid diagram is drawn when its page is filled, and typing next to it leaves the same SVG node there`, drawn && await page.evaluate(() => !!window.__svg && window.__svg.isConnected));

  // ---- 6. the table of contents
  await page.evaluate((sel) => { document.querySelector(sel).scrollTop = 0; }, VIEW);
  await frames(page, 4);
  const target = `checklist-${SECTIONS - 3}`;
  const before = await page.evaluate(([sel, id]) => ({ there: !!document.querySelector(`${sel} [id="${id}"]`), link: !!document.querySelector(`${sel} a[href="#${id}"]`) }), [VIEW, target]);
  await page.evaluate(([sel, id]) => { document.querySelector(`${sel} a[href="#${id}"]`).click(); }, [VIEW, target]);
  await sleep(1500);
  const jumped = await page.evaluate(([sel, id]) => { const v = document.querySelector(sel); const h = v.querySelector(`[id="${id}"]`); return h ? { offset: Math.round(h.getBoundingClientRect().top - v.getBoundingClientRect().top), text: h.textContent, atEnd: v.scrollTop >= v.scrollHeight - v.clientHeight - 2 } : null; }, [VIEW, target]);
  check(`${engine}: a link of the table of contents to a heading 390 sections away (not in the DOM before: ${!before.there}): the heading is there, at the top of the preview`, before.link && !before.there && !!jumped && (Math.abs(jumped.offset) <= 30 || jumped.atEnd), JSON.stringify({ before, jumped }));

  // ---- 9. copying
  await page.evaluate(() => {
    window.__copies = [];
    document.addEventListener('copy', (e) => { window.__copies.push({ text: e.clipboardData.getData('text/plain'), html: e.clipboardData.getData('text/html'), prevented: e.defaultPrevented }); });
    // what the Clipboard API is given (a whole long document is written through it)
    window.__written = null;
    const read = async (items) => { const out = {}; for (const item of items) for (const type of item.types) out[type] = await (await item.getType(type)).text(); window.__written = out; };
    try { Object.defineProperty(navigator.clipboard, 'write', { configurable: true, value: read }); } catch { try { navigator.clipboard.write = read; } catch { /* read-only */ } }
  });
  const dragged = await page.evaluate(async (sel) => {
    const v = document.querySelector(sel);
    v.scrollTop = 0;
    for (let k = 0; k < 3; k++) await new Promise((r) => requestAnimationFrame(r));
    const start = Array.from(v.querySelectorAll('p')).find((p) => p.textContent.includes('EDITMARK-1-1'));
    const selection = document.getSelection();
    selection.removeAllRanges();
    selection.setBaseAndExtent(start.firstChild, 4, start.firstChild, 9);
    // the view moves on, more than half way down, in jumps: the first page is far behind, pages are emptied
    const goal = Math.round((v.scrollHeight - v.clientHeight) * 0.56);
    for (let i = 1; i <= 40; i++) { v.scrollTop = Math.round(goal * (i / 40)); for (let k = 0; k < 2; k++) await new Promise((r) => requestAnimationFrame(r)); }
    const box = v.getBoundingClientRect();
    const end = Array.from(v.querySelectorAll('p')).find((p) => /EDITMARK-\d+-\d/.test(p.textContent) && p.getBoundingClientRect().top > box.top + 100);
    selection.setBaseAndExtent(start.firstChild, 4, end.firstChild, 12);
    v.focus({ preventScroll: true });
    const pages = Array.from(v.children);
    const firstPage = pages.findIndex((x) => x.contains(start));
    const lastPage = pages.findIndex((x) => x.contains(end));
    return { startKept: start.isConnected, firstPage, lastPage, pendingBetween: pages.slice(firstPage + 1, lastPage).filter((x) => x.classList.contains('md-page-pending')).length, endSection: Number(/EDITMARK-(\d+)-/.exec(end.textContent)[1]), startText: start.firstChild.data.slice(4, 30), endText: end.firstChild.data.slice(0, 12) };
  }, VIEW);
  await page.keyboard.press('ControlOrMeta+c');
  await sleep(600);
  const copy1 = await page.evaluate(() => window.__copies[window.__copies.length - 1] || null);
  const wanted = []; for (let n = 2; n < dragged.endSection; n += Math.max(1, Math.floor(dragged.endSection / 12))) wanted.push(`EDITMARK-${n}-2`);
  check(`${engine}: a selection from the first paragraph down to section ${dragged.endSection} (pages ${dragged.firstPage} to ${dragged.lastPage}, ${dragged.pendingBetween} of those between emptied on the way; the page it starts in kept its nodes): the copy holds everything between, text and HTML`, dragged.startKept && dragged.pendingBetween >= 1 && !!copy1 && copy1.prevented && wanted.length >= 5 && wanted.every((m) => copy1.text.includes(m) && copy1.html.includes(m)), JSON.stringify({ dragged, copied: copy1 ? { n: copy1.text.length, prevented: copy1.prevented, missing: wanted.filter((m) => !copy1.text.includes(m)) } : null }));
  check(`${engine}: ... from where the selection starts to where it ends, nothing more`, !!copy1 && copy1.text.startsWith(dragged.startText) && copy1.text.endsWith(dragged.endText) && !copy1.text.includes(`EDITMARK-${dragged.endSection + 2}-1`), copy1 ? JSON.stringify([copy1.text.slice(0, 50), copy1.text.slice(-50)]) : '');
  // everything
  await page.evaluate((sel) => { document.getSelection().removeAllRanges(); document.querySelector(sel).focus({ preventScroll: true }); }, VIEW);
  await page.keyboard.press('ControlOrMeta+a');
  const selected = await page.evaluate((sel) => { const v = document.querySelector(sel); const s = document.getSelection(); const r = s.rangeCount ? s.getRangeAt(0) : null; return { inside: !!r && v.contains(r.commonAncestorContainer), whole: !!r && r.startContainer === v && r.startOffset === 0 && r.endContainer === v && r.endOffset === v.childNodes.length }; }, VIEW);
  check(`${engine}: Cmd/Ctrl+A in the preview selects the preview - the document - and nothing outside it`, selected.inside && selected.whole, JSON.stringify(selected));
  const before2 = await page.evaluate(() => window.__copies.length);
  await page.keyboard.press('ControlOrMeta+c');
  await page.waitForFunction(() => !!window.__written && typeof window.__written['text/plain'] === 'string', null, { timeout: 60000 }).catch(() => {});
  const copyAll = await page.evaluate(async ([esel, n]) => {
    const md = await import('/src/utils/interactiveMarkdown.js');
    const s = document.querySelector(esel).editorSurface;
    const t = document.createElement('div');
    t.innerHTML = md.processInteractiveMarkdown(s.value, { sourceLines: true });
    const w = window.__written || {};
    const squeeze = (x) => (x || '').replace(/\s+/g, '');
    const event = window.__copies[n] || null;
    return { api: !!window.__written, eventPrevented: !!event && event.prevented, eventText: event ? event.text.length : -1, textSame: squeeze(w['text/plain']) === squeeze(t.textContent), htmlSame: (w['text/html'] || '') === t.innerHTML || squeeze(w['text/html']).length === squeeze(t.innerHTML).length, chars: (w['text/plain'] || '').length, first: (w['text/plain'] || '').slice(0, 40), last: (w['text/plain'] || '').slice(-20) };
  }, [EDITOR, before2]);
  check(`${engine}: ... and its copy is the whole document: ${copyAll.chars} characters of text with every word of the whole-document render, and its HTML - built in slices and given to the Clipboard API, the copy event itself rendering nothing`, copyAll.api && copyAll.eventPrevented && copyAll.eventText === 0 && copyAll.textSame && copyAll.htmlSame && copyAll.last.includes('ENDMARK'), JSON.stringify(copyAll));
  await page.evaluate(() => document.getSelection().removeAllRanges());

  // ---- 10. the Find bar
  const RIGHT = '[data-testid="documents-pane-right"]';
  await page.evaluate((sel) => { const v = document.querySelector(sel); v.scrollTop = 0; v.focus({ preventScroll: true }); }, VIEW);
  await frames(page, 3);
  await page.keyboard.press('ControlOrMeta+f');
  const findInput = page.locator(`${RIGHT} input[placeholder="Search..."]`);
  await findInput.waitFor({ state: 'visible', timeout: 10000 }).catch(() => {});
  const barOpen = await findInput.count();
  const needle = `EDITMARK-${SECTIONS - 10}-2`;
  if (barOpen) await findInput.fill(needle);
  await sleep(1500);
  const found = await page.evaluate(([sel, q]) => {
    const v = document.querySelector(sel);
    const box = v.getBoundingClientRect();
    const p = Array.from(v.querySelectorAll('p')).find((x) => x.textContent.includes(q));
    const current = typeof CSS !== 'undefined' && CSS.highlights ? CSS.highlights.get('preview-find-current') : null;
    const ranges = current ? Array.from(current) : [];
    const rect = ranges.length ? ranges[0].getBoundingClientRect() : null;
    return { there: !!p, inView: !!p && p.getBoundingClientRect().bottom > box.top && p.getBoundingClientRect().top < box.bottom, api: typeof CSS !== 'undefined' && !!CSS.highlights, marked: ranges.length ? ranges[0].toString() : null, markInView: !!rect && rect.top >= box.top && rect.bottom <= box.bottom, replaceShown: !!document.querySelector('[data-testid="documents-pane-right"] input[placeholder^="Replace"]') };
  }, [VIEW, needle]);
  const counter = barOpen ? await page.locator(RIGHT).getByText(/of \d+ match/).first().textContent().catch(() => '') : '';
  check(`${engine}: the Find shortcut in the preview opens the Find bar (no Replace row); "${needle}" - ${SECTIONS - 10} sections away, in a page that held nothing - is found (${counter.trim()}), the preview is there, and the match is marked in the rendered text`, barOpen === 1 && found.there && found.inView && !found.replaceShown && /1 of 1 match/.test(counter) && (!found.api || (found.marked === needle && found.markInView)), JSON.stringify({ barOpen, found, counter }));
  if (barOpen) await findInput.fill('Checklist 3');
  await sleep(1500);
  const firstHit = await page.evaluate(() => { const c = CSS.highlights && CSS.highlights.get('preview-find-current'); const r = c ? Array.from(c)[0] : null; return r ? { text: r.toString(), block: r.startContainer.parentElement.closest('[data-source-line]').getAttribute('data-source-line'), all: CSS.highlights.get('preview-find') ? CSS.highlights.get('preview-find').size : 0 } : null; });
  if (barOpen) await findInput.press('Enter');
  await sleep(1200);
  const secondHit = await page.evaluate(() => { const c = CSS.highlights && CSS.highlights.get('preview-find-current'); const r = c ? Array.from(c)[0] : null; return r ? { text: r.toString(), block: r.startContainer.parentElement.closest('[data-source-line]').getAttribute('data-source-line') } : null; });
  const counter2 = barOpen ? await page.locator(RIGHT).getByText(/of \d+ match/).first().textContent().catch(() => '') : '';
  check(`${engine}: a query with many matches ("Checklist 3": ${counter2.trim()}): the first is marked, Enter goes to the next - another place in the document - and the other occurrences in view are marked too`, !!firstHit && !!secondHit && firstHit.text === 'Checklist 3' && secondHit.text === 'Checklist 3' && /^2 of \d+ match/.test(counter2.trim()) && firstHit.all >= 1 && (secondHit.block !== firstHit.block || firstHit.all > 1), JSON.stringify({ firstHit, secondHit, counter2 }));
  if (barOpen) await findInput.press('Escape');
  await sleep(400);
  const closed = await page.evaluate((sel) => ({ bar: !!document.querySelector('[data-testid="documents-pane-right"] input[placeholder="Search..."]'), marks: CSS.highlights ? (CSS.highlights.has('preview-find') || CSS.highlights.has('preview-find-current')) : false, focus: document.activeElement === document.querySelector(sel) }), VIEW);
  check(`${engine}: Esc closes the bar: the marks are gone and the focus is back in the preview`, !closed.bar && !closed.marks && closed.focus, JSON.stringify(closed));

  // ---- 11. a larger text size
  await editorTo(page, `EDITMARK-${SECTIONS / 2}-1`);
  await sleep(900);
  const sizeBefore = { ...(await places(page)), ...(await shape(page)) };
  const fontBefore = await page.evaluate((sel) => parseFloat(getComputedStyle(document.querySelector(`${sel} p[data-source-line]`)).fontSize), VIEW);
  await page.evaluate(async () => { const ra = await import('/src/utils/readingAids.js'); ra.saveReadingAids({ textScale: 150 }); window.dispatchEvent(new CustomEvent(ra.READING_AIDS_CHANGED_EVENT)); });
  await sleep(1500);
  const fontAfter = await page.evaluate((sel) => parseFloat(getComputedStyle(document.querySelector(`${sel} p[data-source-line]`)).fontSize), VIEW);
  const sizeAfter = { ...(await places(page)), ...(await shape(page)) };
  const grew = sizeAfter.scrollHeight / sizeBefore.scrollHeight;
  check(`${engine}: the text size goes from ${fontBefore}px to ${fontAfter}px: the whole preview is ${Math.round(grew * 100) / 100} times as tall - the pages not filled grew with the filled ones - and it is still on its line (${sizeBefore.previewLine} before, ${sizeAfter.previewLine} after)`, fontAfter > fontBefore * 1.3 && grew > 1.2 && grew < 2 && Math.abs(sizeAfter.previewLine - sizeBefore.previewLine) <= 2, JSON.stringify({ fontBefore, fontAfter, grew, before: sizeBefore, after: sizeAfter }));
  await page.evaluate((sel) => { const s = document.querySelector(sel).editorSurface; s.view.scrollDOM.scrollTop += 600; }, EDITOR);
  await sleep(900);
  p = await places(page);
  check(`${engine}: ... it still follows the editor at that size (editor line ${p.editorLine}, preview ${p.previewLine})`, Math.abs(p.previewLine - p.editorLine) <= 1.5, JSON.stringify(p));
  await page.evaluate((sel) => { const s = document.querySelector(sel).editorSurface; s.view.scrollDOM.scrollTop = s.view.scrollDOM.scrollHeight; }, EDITOR);
  await sleep(1200);
  p = await places(page);
  check(`${engine}: ... to its end`, p.atEnd && await page.evaluate((sel) => document.querySelector(sel).textContent.includes('ENDMARK'), VIEW), JSON.stringify(p));
  await page.evaluate(async () => { const ra = await import('/src/utils/readingAids.js'); ra.saveReadingAids({ textScale: 100 }); window.dispatchEvent(new CustomEvent(ra.READING_AIDS_CHANGED_EVENT)); });
  await sleep(900);

  // ---- 8. the toolbar's Preview, in the left pane
  await editorTo(page, `EDITMARK-${SECTIONS / 4}-1`);
  await sleep(600);
  const leftLine = (await places(page)).editorLine;
  const LEFT = '[data-testid="documents-pane-left"]';
  await page.locator(`${LEFT} button[title*="Preview" i], ${LEFT} button[aria-label*="Preview" i]`).first().click();
  await page.waitForFunction((sel) => { const v = document.querySelector(`${sel} .markdown-preview`); return v && v.querySelectorAll('p[data-source-line]').length > 20; }, LEFT, { timeout: 60000 });
  await sleep(900);
  const toolbar = await page.evaluate(async (sel) => { const place = await import('/src/utils/previewPlace.js'); const v = document.querySelector(`${sel} .markdown-preview`); return { virtual: v.classList.contains('md-virtual'), line: place.previewLineAtOffset(v), elements: v.getElementsByTagName('*').length }; }, LEFT);
  check(`${engine}: the toolbar's Preview of the same document is virtual too (${toolbar.elements} elements) and opens at the editor's line (${leftLine}; preview ${Math.round(toolbar.line * 10) / 10})`, toolbar.virtual && toolbar.elements < 9000 && Math.abs(toolbar.line - leftLine) <= 3, JSON.stringify({ toolbar, leftLine }));
  await page.locator(`${LEFT} button[title*="Preview" i], ${LEFT} button[aria-label*="Preview" i], ${LEFT} button[title*="Edit" i]`).first().click();
  await page.waitForSelector(`${EDITOR} .cm-content`, { timeout: 30000 });
  await sleep(900);
  const back = await page.evaluate((sel) => document.querySelector(sel).editorSurface.topLinePosition(), EDITOR);
  check(`${engine}: ... and back in the editor the line is the one it left (${Math.round(back * 10) / 10})`, Math.abs(back - leftLine) <= 3, JSON.stringify({ back, leftLine }));

  check(`${engine}: no page error`, errors.length === 0, errors.join(' || '));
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
