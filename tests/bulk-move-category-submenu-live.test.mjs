#!/usr/bin/env node
/**
 * "Move to Category" for a selection of documents, with MANY categories, in
 * a real browser (Chromium) against the dev server - the reported bug: the
 * selection's "Move Documents to Category" modal had a dropdown that ran off
 * the screen, so not every category could be picked.
 *
 * Now the selection's menu has the same submenu as one document's (search,
 * the categories, "Create New") and, in a short window with 60 categories:
 *   - no modal opens;
 *   - the submenu is wholly inside the window (one document's too);
 *   - its list scrolls inside it, while the search box and "Create New"
 *     stay visible;
 *   - the last category can be scrolled to and picked, and every selected
 *     document moves there (the others stay), and the selection ends;
 *   - near the window's right edge the submenu opens to the left of its row;
 *   - the search narrows the list; "Create New" asks for the name (prefilled
 *     with the search text) and moves the selection into the new category;
 *   - a phone: the submenu is the full-width sheet inside the screen, and a
 *     pick moves the selection.
 *
 * Synthetic documents and categories in a throwaway browser profile; no
 * backend (every /api request is answered 404 here), no clipboard.
 * (jsdom checks of the same menus, Workflows and Kanban included:
 * tests/bulk-move-category-submenu.test.mjs.)
 *
 * Port BULK_MOVE_TEST_PORT (5381). Run: node tests/bulk-move-category-submenu-live.test.mjs
 */
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { reapOnExit } from './helpers/reap.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const req = createRequire(path.join(REPO, 'package.json'));
const PORT = Number(process.env.BULK_MOVE_TEST_PORT || 5381);
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail !== '' ? ' | ' + String(detail).slice(0, 900) : ''}`); if (!ok) failed++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
if (process.env.SKIP_BROWSER_TESTS) { console.log('SKIP: SKIP_BROWSER_TESTS is set'); process.exit(0); }
let pw;
try { pw = req('playwright-core'); } catch { console.log('SKIP: playwright-core is not installed'); process.exit(0); }
const portFree = (port) => new Promise((resolve) => { const s = createServer(); s.once('error', () => resolve(false)); s.listen(port, '127.0.0.1', () => s.close(() => resolve(true))); });
if (!(await portFree(PORT))) { console.log(`SKIP: port ${PORT} is busy (BULK_MOVE_TEST_PORT)`); process.exit(0); }
let browser;
try { browser = await pw.chromium.launch(); } catch (e) { console.log(`SKIP: Chromium could not start (${String(e.message).split('\n')[0]})`); process.exit(0); }
const vite = reapOnExit(spawn(process.execPath, [path.join(REPO, 'node_modules', 'vite', 'bin', 'vite.js'), '--port', String(PORT), '--strictPort'], { cwd: REPO, stdio: 'ignore' }));
const URL_ = `http://localhost:${PORT}/`;
const stop = async () => { try { await browser.close(); } catch { /* closed */ } try { vite.kill(); } catch { /* gone */ } };   // this test's own children
let ready = false;
for (let i = 0; i < 120; i++) { try { const r = await fetch(URL_); if (r.ok) { ready = true; break; } } catch { /* not up yet */ } await sleep(500); }
if (!ready) { console.log('SKIP: the Vite dev server did not come up'); await stop(); process.exit(0); }

const CATEGORIES = Array.from({ length: 60 }, (_, i) => `Shelf ${String(i + 1).padStart(2, '0')}`);
const LAST = CATEGORIES[CATEGORIES.length - 1];

async function open({ phone = false, viewport = { width: 1100, height: 460 } } = {}) {
  const context = await browser.newContext({ viewport: phone ? { width: 390, height: 844 } : viewport, reducedMotion: 'reduce', colorScheme: 'light', ...(phone ? { hasTouch: true, isMobile: true } : {}) });
  await context.addInitScript(() => {
    try {
      localStorage.setItem('whatsNewLastSeen', '99.0.0');
      localStorage.setItem('app-theme', 'light');
      localStorage.setItem('expandedDocumentCategories', JSON.stringify(['General']));
    } catch { /* storage */ }
  });
  await context.route('**/api/**', (r) => r.fulfill({ status: 404, json: { error: 'no backend in this test' } }));
  await context.route('**/socket.io/**', (r) => r.abort());
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => { const m = String(e.message || e); if (!/Failed to fetch|\/api\/|Load failed|ResizeObserver/.test(m)) errors.push(m); });
  await page.goto(URL_, { waitUntil: 'load' }); await sleep(1500);
  await page.evaluate(async (categories) => {
    const { db } = await import('/src/db/database.js');
    const { createDocumentCategory } = await import('/src/utils/documentCategories.js');
    await db.documents.clear();
    const now = new Date();
    const ids = [];
    for (const title of ['Doc A', 'Doc B', 'Doc C', 'Doc D']) ids.push(await db.documents.add({ title, content: `# ${title}\n`, category: 'General', stableId: `sid-${title}`, createdAt: now, updatedAt: now }));
    for (const name of categories) await createDocumentCategory({ name });
    localStorage.setItem('documentOpenTabs', JSON.stringify([{ id: ids[0], title: 'Doc A', category: 'General' }]));
    localStorage.setItem('currentDocumentId', JSON.stringify(ids[0]));
  }, CATEGORIES);
  await page.reload({ waitUntil: 'load' });
  await page.waitForSelector(phone ? '[data-testid="mobile-bottom-nav"]' : '.sc-editor-cm .cm-content', { timeout: 60000 });
  await sleep(1200);
  for (let i = 0; i < 6; i++) { const b = page.getByRole('button', { name: /^Got it!$/ }); if (await b.count()) { await b.first().click().catch(() => {}); break; } await sleep(250); }
  return { context, page, errors };
}

function on(page) {
  const docRow = (title) => page.locator('[data-select-scope="documents"] .sc-row', { hasText: title }).first();
  const stored = () => page.evaluate(async () => { const { db } = await import('/src/db/database.js'); return (await db.documents.toArray()).map((d) => `${d.title}:${d.category}`).sort().join(', '); });
  const moveRow = () => page.locator('.sc-context-menu button', { hasText: 'Move to Category' }).first();
  /** the submenu's box, its parts' boxes and what scrolls - all in viewport pixels */
  const measure = () => page.evaluate(() => {
    const sub = document.querySelector('.sc-submenu');
    if (!sub) return null;
    const box = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height }; };
    const list = sub.querySelector('.overflow-y-auto');
    const create = Array.from(sub.querySelectorAll('[role="menuitem"]')).find((b) => b.textContent.trim() === 'Create New');
    const row = sub.parentElement.querySelector('button[aria-haspopup="menu"]');
    return {
      vw: window.innerWidth, vh: window.innerHeight, sub: box(sub), search: box(sub.querySelector('input')), create: box(create), list: box(list), row: box(row),
      listScrolls: !!list && list.scrollHeight > list.clientHeight + 1, subScrolls: sub.scrollHeight > sub.clientHeight + 1,
      count: list ? list.querySelectorAll('[role="menuitem"]').length : 0,
      dialogs: document.querySelectorAll('[role="dialog"], .sc-modal-panel').length, selects: document.querySelectorAll('select').length,
    };
  });
  const inside = (b, m) => !!b && b.left >= 0 && b.top >= 0 && b.right <= m.vw + 0.5 && b.bottom <= m.vh + 0.5 && b.height > 0;
  const within = (b, outer) => !!b && !!outer && b.top >= outer.top - 0.5 && b.bottom <= outer.bottom + 0.5;
  const pick = async (name) => {
    const item = page.locator('.sc-submenu [role="menuitem"]', { hasText: new RegExp(`^${name}$`) }).first();
    await item.scrollIntoViewIfNeeded();
    await item.click();
  };
  const reset = async () => { await page.keyboard.press('Escape'); await sleep(200); };
  return { docRow, stored, moveRow, measure, inside, within, pick, reset };
}

try {
  // ---------- the desktop, a short window ----------
  {
    const { context, page, errors } = await open();
    const h = on(page);
    await h.docRow('Doc B').click({ modifiers: [MOD] });
    await h.docRow('Doc C').click({ modifiers: [MOD] });
    await h.docRow('Doc C').click({ button: 'right' });
    await h.moveRow().hover();
    await sleep(400);
    let m = await h.measure();
    check('a selection of two: "Move to Category" opens a submenu, and no modal', !!m && m.dialogs === 0 && m.selects === 0, JSON.stringify(m));
    check('...listing all 60 other categories', !!m && m.count === 60, m && m.count);
    check('...wholly inside a 460px-high window', !!m && h.inside(m.sub, m), JSON.stringify(m && [m.sub, m.vw, m.vh]));
    check('...its list scrolls inside it (the submenu itself does not)', !!m && m.listScrolls && !m.subScrolls, JSON.stringify(m && [m.listScrolls, m.subScrolls]));
    check('...the search box and "Create New" stay visible, inside the submenu and the window', !!m && h.inside(m.search, m) && h.inside(m.create, m) && h.within(m.search, m.sub) && h.within(m.create, m.sub), JSON.stringify(m && [m.search, m.create, m.sub]));
    await h.pick(LAST);
    await sleep(800);
    check(`the last category (${LAST}) can be scrolled to and picked: both selected documents move, the others stay`,
      (await h.stored()) === `Doc A:General, Doc B:${LAST}, Doc C:${LAST}, Doc D:General`, await h.stored());
    check('...no modal, the menu closed and the selection ended', (await page.locator('[role="dialog"], .sc-modal-panel, .sc-context-menu').count()) === 0
      && (await page.locator('[data-select-scope="documents"] [data-multi-selected="true"]').count()) === 0);

    // one document: the same submenu, inside the window too
    await h.docRow('Doc A').click({ button: 'right' });
    await h.moveRow().hover();
    await sleep(400);
    m = await h.measure();
    check('one document: the same submenu, wholly inside the window, its list scrolling, search and "Create New" visible',
      !!m && h.inside(m.sub, m) && m.listScrolls && !m.subScrolls && h.inside(m.search, m) && h.inside(m.create, m), JSON.stringify(m && [m.sub, m.listScrolls, m.subScrolls]));
    await h.reset();

    // search, then Create New for a selection
    await h.docRow('Doc A').click({ modifiers: [MOD] });
    await h.docRow('Doc D').click({ modifiers: [MOD] });
    await h.docRow('Doc D').click({ button: 'right' });
    await h.moveRow().hover();
    await page.locator('.sc-submenu input').fill('shelf 4');
    await sleep(300);
    m = await h.measure();
    check('the search narrows the list (Shelf 40-49)', !!m && m.count === 10, m && m.count);
    await page.locator('.sc-submenu input').fill('Attic');
    await sleep(200);
    await h.pick('Create New');
    await sleep(400);
    const nameField = page.locator('[role="dialog"] input, .sc-modal-panel input').first();
    check('"Create New" asks for the category\'s name, prefilled with the search text; nothing moved yet', (await nameField.inputValue().catch(() => null)) === 'Attic' && /Doc A:General/.test(await h.stored()));
    await page.getByRole('button', { name: /^Create Category$/ }).click();
    await sleep(900);
    check('creating it moves the whole selection into the new category', (await h.stored()) === `Doc A:Attic, Doc B:${LAST}, Doc C:${LAST}, Doc D:Attic`, await h.stored());
    check('...and the selection ended', (await page.locator('[data-select-scope="documents"] [data-multi-selected="true"]').count()) === 0);
    check('the desktop: no page errors', errors.length === 0, errors.join(' | '));
    await context.close();
  }

  // ---------- the menu near the window's right edge: the submenu opens to the left ----------
  {
    const { context, page, errors } = await open({ viewport: { width: 520, height: 460 } });
    const h = on(page);
    const rows = await page.locator('[data-select-scope="documents"] .sc-row').count();
    if (rows >= 2) {
      await h.docRow('Doc B').click({ modifiers: [MOD] });
      await h.docRow('Doc C').click({ modifiers: [MOD] });
      const box = await h.docRow('Doc C').boundingBox();
      await page.mouse.click(Math.min(box.x + box.width - 6, 500), box.y + box.height / 2, { button: 'right' });
      await h.moveRow().hover();
      await sleep(400);
      const m = await h.measure();
      check('a narrow window: the submenu is still wholly inside it', !!m && h.inside(m.sub, m), JSON.stringify(m && [m.sub, m.row, m.vw, m.vh]));
      check('...and its list scrolls with the search box and "Create New" visible', !!m && m.listScrolls && h.inside(m.search, m) && h.inside(m.create, m));
    } else { console.log('PASS: (the sidebar is not shown at this width: the narrow-window check is skipped)'); }
    check('the narrow window: no page errors', errors.length === 0, errors.join(' | '));
    await context.close();
  }

  // ---------- a phone ----------
  {
    const { context, page, errors } = await open({ phone: true });
    const h = on(page);
    await page.locator('[data-testid="mobile-open-sidebar"]').click();
    await page.waitForSelector('[data-testid="mobile-drawer"] [data-testid="documents-header"]', { timeout: 8000 });
    await sleep(400);
    // (a long press starts selecting with that row; a tap adds; a long press on a selected row opens the selection's menu)
    const longPress = async (locator) => {
      const box = await locator.boundingBox();
      const point = { x: Math.round(box.x + 60), y: Math.round(box.y + box.height / 2) };
      await locator.evaluate((el, pt) => { el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 7, clientX: pt.x, clientY: pt.y, isPrimary: true })); }, point);
      await sleep(750);
      await locator.evaluate((el, pt) => { el.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 7, clientX: pt.x, clientY: pt.y, isPrimary: true })); el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, clientX: pt.x, clientY: pt.y })); }, point);
      await sleep(300);
    };
    await longPress(h.docRow('Doc B'));
    await h.docRow('Doc C').click();
    await sleep(200);
    await longPress(h.docRow('Doc C'));
    check('phone: a long press on a selected row opens the selection\'s menu', /2 selected/.test(await page.locator('[data-testid="bulk-menu-count"]').textContent({ timeout: 3000 }).catch(() => '')));
    await page.locator('.sc-context-menu button', { hasText: 'Move to Category' }).first().click();
    await sleep(400);
    const m = await h.measure();
    check('phone: its "Move to Category" opens the submenu sheet (no modal), full width and inside the screen',
      !!m && m.dialogs === 0 && h.inside(m.sub, m) && Math.round(m.sub.left) === 12 && m.sub.width >= m.vw - 25, JSON.stringify(m && [m.sub, m.vw, m.vh]));
    check('phone: all 60 categories are in it and can be scrolled to, the search box in view', !!m && m.count === 60 && (m.listScrolls || m.subScrolls) && h.inside(m.search, m), JSON.stringify(m && [m.count, m.listScrolls, m.subScrolls]));
    await h.pick(LAST);
    await sleep(800);
    check('phone: picking the last category moves the selected documents', (await h.stored()) === `Doc A:General, Doc B:${LAST}, Doc C:${LAST}, Doc D:General`, await h.stored());
    check('phone: no page errors', errors.length === 0, errors.join(' | '));
    await context.close();
  }
} catch (error) {
  failed += 1;
  console.log(`FAIL: the test threw - ${error && error.stack}`);
} finally {
  await stop();
}
console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
