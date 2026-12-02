#!/usr/bin/env node
/**
 * An inline rename in a sidebar is a text field like any other: pressing and
 * dragging inside it selects text, it does not drag the row. The rows are
 * `draggable` (drag a document, a board, a workflow to a category), and the
 * browser starts a drag from any press-and-move inside a draggable element -
 * the rename's input included; in Safari a draggable ancestor makes text
 * selection in a field inside it fail whatever the handlers do. The shared
 * row (src/components/common/sidebar/ListRow.jsx, through
 * src/hooks/useDragUnlessEditing.js) turns its own `draggable` off while a
 * text field in it is edited; the Kanban column header uses the same hook.
 *
 * Chromium AND WebKit (Playwright, against the Vite dev server, no backend),
 * for each sidebar whose rows are draggable and rename in place - Documents,
 * Kanban (the boards), Workflows - and for a Kanban column's title:
 *
 *   1. double-click the row: the rename input opens, focused;
 *   2. press near the start of the text and drag right;
 *   3. part of the text is selected (selectionStart < selectionEnd), no drag
 *      started (no dragstart event anywhere, no drop indicator), no element
 *      around the input is draggable, and the input is still open with its
 *      text; a double-click in it selects a word, Shift + click extends the
 *      selection;
 *   4. Escape ends the rename (the name unchanged) and the row drags again:
 *      the row is draggable and a press-and-move on it fires dragstart.
 *
 * Port RENAME_DRAG_TEST_PORT (5358); RENAME_DRAG_ENGINES picks the engines.
 * Synthetic names only.
 * Run: node tests/rename-no-drag-live.test.mjs
 */
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { reapOnExit } from './helpers/reap.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const req = createRequire(path.join(REPO, 'package.json'));
const PORT = Number(process.env.RENAME_DRAG_TEST_PORT || 5358);
const ENGINES = (process.env.RENAME_DRAG_ENGINES || 'chromium,webkit').split(',').map((s) => s.trim()).filter(Boolean);
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail !== '' ? ' | ' + String(detail).slice(0, 900) : ''}`); if (!ok) failed++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
if (process.env.SKIP_BROWSER_TESTS) { console.log('SKIP: SKIP_BROWSER_TESTS is set'); process.exit(0); }
let pw;
try { pw = req('playwright-core'); } catch { console.log('SKIP: playwright-core is not installed'); process.exit(0); }
const portFree = (port) => new Promise((resolve) => { const s = createServer(); s.once('error', () => resolve(false)); s.listen(port, '127.0.0.1', () => s.close(() => resolve(true))); });
if (!(await portFree(PORT))) { console.log(`SKIP: port ${PORT} is busy (RENAME_DRAG_TEST_PORT)`); process.exit(0); }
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

const NAMES = { document: 'Quarterly planning notes', board: 'Release planning board', workflow: 'Nightly report workflow', column: 'Waiting for review' };
const COLUMNS = [{ id: 'c-todo', title: NAMES.column, color: 'blue' }, { id: 'c-done', title: 'Finished items', color: 'green' }];

// the element that holds `text` as its own label (the innermost one), marked for the test
const mark = (page, text, attr) => page.evaluate(([t, a]) => {
  document.querySelectorAll(`[${a}]`).forEach((e) => e.removeAttribute(a));
  const all = Array.from(document.querySelectorAll('aside *, nav *, [class*="sidebar"] *, .sc-kanban-column-header *, .sc-row *, body *')).filter((e) => e.children.length === 0 && e.textContent.trim() === t && e.offsetParent !== null && !e.closest('[role="tab"]') && !e.closest('[role="tablist"]'));
  // the shared sidebar row first (the same name may also label a tab or a page header), then a column header
  const el = all.find((e) => e.closest('.sc-row')) || all.find((e) => e.closest('.sc-kanban-column-header')) || null;
  if (!el) return null;
  el.setAttribute(a, '1');
  const r = el.getBoundingClientRect();
  const drag = el.closest('[draggable="true"]');
  return { x: Math.round(r.left + Math.min(20, r.width / 2)), y: Math.round(r.top + r.height / 2), draggableAncestor: !!drag, row: !!el.closest('.sc-row'), count: all.length };
}, [text, attr]);

async function renameCase(tag, page, label) {
  await page.evaluate(() => { window.__drags = []; if (!window.__dragSpy) { window.__dragSpy = true; window.addEventListener('dragstart', (e) => { window.__drags.push({ target: e.target.tagName, prevented: e.defaultPrevented }); }, true); window.addEventListener('dragstart', (e) => { window.__drags.push({ target: e.target.tagName, bubbled: true, prevented: e.defaultPrevented }); }); } });
  const at = await mark(page, label, 'data-test-rename-label');
  check(`${tag}: the row "${label}" is there, inside a draggable element`, !!at && at.draggableAncestor, JSON.stringify(at));
  if (!at) return;
  // (open the item first, as a user has: a document that opens takes the focus for its editor a moment later)
  if (at.row) { await page.mouse.click(at.x, at.y); await sleep(1200); await page.mouse.move(at.x + 2, at.y); }
  await page.mouse.dblclick(at.x, at.y);
  await sleep(600);
  // the rename input: the focused text input carrying the name
  const input = () => page.evaluate((name) => {
    const a = document.activeElement;
    const el = a && a.tagName === 'INPUT' ? a : Array.from(document.querySelectorAll('input[type="text"]')).find((i) => i.value === name && i.offsetParent !== null);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { focused: document.activeElement === el, value: el.value, start: el.selectionStart, end: el.selectionEnd, left: r.left, right: r.right, top: r.top, bottom: r.bottom,
      draggableAround: (() => { for (let p = el; p; p = p.parentElement) { if (p.draggable === true || p.getAttribute('draggable') === 'true') return p.className.slice(0, 60) || p.tagName; } return null; })(),
      dropIndicators: document.querySelectorAll('[class*="drag-over"], [data-drag-over="true"], .sc-drop-indicator').length };
  }, label);
  let i = await input();
  check(`${tag}: a double-click opens the rename input, focused, with the name`, !!i && i.focused && i.value === label, JSON.stringify(i) + ' ' + JSON.stringify(at) + ' inputs: ' + (await page.evaluate(() => Array.from(document.querySelectorAll('input')).filter((x) => x.offsetParent).map((x) => `${x.type}:${x.value.slice(0, 20)}`).join(','))));
  if (!i) return;
  check(`${tag}: while it is open no element around the input is draggable (the attribute itself is off)`, i.draggableAround === null, String(i.draggableAround));
  // collapse the selection at the start (a rename opens with the text selected), then press and drag right
  const y = Math.round((i.top + i.bottom) / 2);
  const x0 = Math.round(i.left + 12);
  await page.mouse.click(x0, y); await sleep(150);
  await page.evaluate(() => { window.__drags.length = 0; });
  await page.mouse.move(x0, y); await page.mouse.down();
  for (let k = 1; k <= 8; k++) { await page.mouse.move(x0 + k * 9, y + (k % 2)); await sleep(25); }
  await sleep(150);
  const during = await input();
  await page.mouse.up(); await sleep(250);
  i = await input();
  const drags = await page.evaluate(() => window.__drags.slice());
  check(`${tag}: press and drag right inside the input selects part of the text (${i ? `${i.start}..${i.end}` : 'no input'})`, !!i && i.end > i.start && i.end - i.start >= 3 && i.end - i.start < label.length, JSON.stringify(i));
  check(`${tag}: ...no drag started (no dragstart event, no drop indicator), and nothing became draggable during it`, drags.length === 0 && !!during && during.draggableAround === null && during.dropIndicators === 0, JSON.stringify({ drags, during }));
  check(`${tag}: ...the input is still open, focused, the name untouched`, !!i && i.focused && i.value === label, JSON.stringify(i));
  // a double-click selects a word, Shift + click extends
  const mid = Math.round(i.left + 30);
  await page.mouse.dblclick(mid, y); await sleep(250);
  i = await input();
  const word = i ? i.value.slice(i.start, i.end).trim() : '';
  check(`${tag}: a double-click in the input selects a word ("${word}")`, !!i && i.focused && word.length >= 2 && label.split(' ').includes(word), JSON.stringify(i));
  await page.mouse.click(x0, y); await sleep(120);
  const before = await input();
  await page.keyboard.down('Shift'); await page.mouse.click(Math.round(Math.min(i.right - 8, i.left + 110)), y); await page.keyboard.up('Shift'); await sleep(250);
  i = await input();
  check(`${tag}: Shift + click extends the selection from the caret`, !!i && i.focused && i.start === before.start && i.end > i.start + 3, JSON.stringify({ before, i }));
  check(`${tag}: (still no drag after all of that)`, (await page.evaluate(() => window.__drags.length)) === 0);
  // Escape ends the rename; the row drags again
  await page.keyboard.press('Escape'); await sleep(500);
  const after = await mark(page, label, 'data-test-rename-label');
  check(`${tag}: Escape ends the rename, the name unchanged, and the row is draggable again`, !!after && after.draggableAncestor && !(await input()), JSON.stringify(after));
  if (!after) return;
  await page.evaluate(() => { window.__drags.length = 0; });
  await page.mouse.move(after.x, after.y); await page.mouse.down();
  for (let k = 1; k <= 6; k++) { await page.mouse.move(after.x + k * 4, after.y + k * 7); await sleep(40); }
  await sleep(200);
  const dragged = await page.evaluate(() => window.__drags.slice());
  await page.mouse.up(); await sleep(300);
  await page.keyboard.press('Escape').catch(() => {});
  check(`${tag}: press and move on the row drags it as before (dragstart fires, not prevented)`, dragged.length >= 1 && dragged.every((d) => !d.prevented), JSON.stringify(dragged));
}

async function run(engine, browser) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  await context.addInitScript(() => { try { localStorage.setItem('whatsNewLastSeen', '99.0.0'); localStorage.setItem('expandedDocumentCategories', JSON.stringify(['General'])); } catch { /* storage */ } });
  await context.route('**/api/**', (r) => r.fulfill({ status: 404, json: { error: 'no backend in this test' } }));
  await context.route('**/socket.io/**', (r) => r.abort());
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => { const m = String(e.message || e); if (!/Failed to fetch|\/api\/|Load failed/.test(m)) errors.push(m); });
  const dismiss = async () => { for (let i = 0; i < 6; i++) { const b = page.getByRole('button', { name: /^Got it!$/ }); if (await b.count()) { await b.first().click().catch(() => {}); await sleep(150); } else break; } };
  const goTo = async (label) => { const b = page.locator(`nav.w-16 button[aria-label="${label}"]`); if (await b.count()) { await b.first().click(); } else { await page.locator('[data-testid="rail-more"]').click(); await sleep(200); await page.locator('[data-testid="rail-more-menu"] button', { hasText: label }).first().click(); } await page.mouse.move(900, 450); await sleep(800); };
  // a collapsed category hides its rows: open the one the rows are in
  const openCategory = async (label) => { if (!(await mark(page, label, 'data-test-probe'))) { await page.locator('button, [role="button"]', { hasText: /^General/ }).first().click().catch(() => {}); await sleep(500); } };
  try {
    await page.goto(URL_, { waitUntil: 'load' }); await sleep(1500); await dismiss();
    await page.evaluate(async ({ names, columns }) => {
      const { db } = await import('/src/db/database.js');
      const now = new Date();
      await db.documents.clear();
      await db.documents.add({ title: names.document, content: '# Notes\n\nSynthetic text.\n', category: 'General', stableId: 'sid-rename', createdAt: now, updatedAt: now });
      await db.documents.add({ title: 'Another document here', content: '# Other\n', category: 'General', stableId: 'sid-rename-2', createdAt: now, updatedAt: now });
      const boardId = await db.kanbanBoards.add({ title: names.board, category: 'General', columns, createdAt: now, updatedAt: now });
      await db.kanbanBoards.add({ title: 'Another board here', category: 'General', columns, createdAt: now, updatedAt: now });
      await db.kanbanCards.add({ boardId, title: 'A card', status: 'c-todo', position: 0, createdAt: now, updatedAt: now });
      await db.workflows.add({ title: names.workflow, category: 'General', nodes: [], edges: [], createdAt: now, updatedAt: now });
      await db.workflows.add({ title: 'Another workflow here', category: 'General', nodes: [], edges: [], createdAt: now, updatedAt: now });
    }, { names: NAMES, columns: COLUMNS });
    await page.reload({ waitUntil: 'load' }); await sleep(1800); await dismiss();

    await goTo('Documents'); await openCategory(NAMES.document);
    await renameCase(`${engine} Documents`, page, NAMES.document);

    await goTo('Kanban'); await openCategory(NAMES.board);
    await renameCase(`${engine} Kanban boards`, page, NAMES.board);
    // open the board: its column header drags the column and renames in place
    const board = await mark(page, NAMES.board, 'data-test-probe');
    if (board) { await page.mouse.click(board.x, board.y); await sleep(1200); }
    await renameCase(`${engine} Kanban column title`, page, NAMES.column);

    await goTo('Workflow Builder'); await openCategory(NAMES.workflow);
    await renameCase(`${engine} Workflows`, page, NAMES.workflow);

    check(`${engine}: no page error`, errors.length === 0, errors.join(' || '));
  } finally { await context.close(); }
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
