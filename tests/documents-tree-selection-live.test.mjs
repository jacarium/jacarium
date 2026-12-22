#!/usr/bin/env node
/**
 * The DOCUMENTS tree behaves as the FILES tree does (the same hook, src/hooks/useTreeSelection.js, and the same
 * focus outline, SelectableTree) - in a real browser (Chromium), against the dev server.
 *
 *   - one row is selected at a time: a click selects a category (the selected folder's highlight) or a
 *     document (which also opens, as before); the selection is announced and kept across a reload;
 *   - the selected category - or the selected document's category - is where New Document creates (the + and
 *     the menu, which names it: "New Document in Work"), and it is the first Move to Category suggestion;
 *   - the keyboard, as in Files: Up / Down, Left / Right (close, open, step out, step in), Enter (open /
 *     toggle), Home / End, F2 (rename in place), the context-menu key and Shift+F10 (the row's menu);
 *   - a category selected with the keys looks exactly as one selected with the mouse, and the focus outline
 *     is around the whole list whatever row is selected - light, dark and high contrast;
 *   - a category with its own icon shows the chevron in the icon's place while hovered OR while it is the
 *     tree's selected row and the tree has the focus (the keys are on it) - the same in every theme and with
 *     or without Reduce motion;
 *   - double-click rename, drag onto a category and the counts still work.
 *
 * Port DOCUMENTS_TREE_TEST_PORT (5373). Run: node tests/documents-tree-selection-live.test.mjs
 */
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { reapOnExit } from './helpers/reap.mjs';
import { COLOR_PROBE } from './helpers/color.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const req = createRequire(path.join(REPO, 'package.json'));
const PORT = Number(process.env.DOCUMENTS_TREE_TEST_PORT || 5373);
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail !== '' ? ' | ' + String(detail).slice(0, 900) : ''}`); if (!ok) failed++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
if (process.env.SKIP_BROWSER_TESTS) { console.log('SKIP: SKIP_BROWSER_TESTS is set'); process.exit(0); }
let pw;
try { pw = req('playwright-core'); } catch { console.log('SKIP: playwright-core is not installed'); process.exit(0); }
const portFree = (port) => new Promise((resolve) => { const s = createServer(); s.once('error', () => resolve(false)); s.listen(port, '127.0.0.1', () => s.close(() => resolve(true))); });
if (!(await portFree(PORT))) { console.log(`SKIP: port ${PORT} is busy (DOCUMENTS_TREE_TEST_PORT)`); process.exit(0); }
let browser;
try { browser = await pw.chromium.launch(); } catch (e) { console.log(`SKIP: Chromium could not start (${String(e.message).split('\n')[0]})`); process.exit(0); }
const vite = reapOnExit(spawn(process.execPath, [path.join(REPO, 'node_modules', 'vite', 'bin', 'vite.js'), '--port', String(PORT), '--strictPort'], { cwd: REPO, stdio: 'ignore' }));
const URL_ = `http://localhost:${PORT}/`;
const stop = async () => { try { await browser.close(); } catch { /* closed */ } try { vite.kill(); } catch { /* gone */ } };   // this test's own children
let ready = false;
for (let i = 0; i < 120; i++) { try { const r = await fetch(URL_); if (r.ok) { ready = true; break; } } catch { /* not up yet */ } await sleep(500); }
if (!ready) { console.log('SKIP: the Vite dev server did not come up'); await stop(); process.exit(0); }


async function open({ scheme = 'light', highContrast = false, motion = 'reduce' } = {}) {
  const context = await browser.newContext({ viewport: { width: 1360, height: 900 }, reducedMotion: motion, colorScheme: scheme === 'light' ? 'light' : 'dark' });
  await context.addInitScript((s) => {
    try {
      if (localStorage.getItem('whatsNewLastSeen') == null) {
        localStorage.setItem('whatsNewLastSeen', '99.0.0');
        localStorage.setItem('app-theme', s);
        localStorage.setItem('expandedDocumentCategories', JSON.stringify(['General', 'Work', 'Zeta']));
      }
    } catch { /* storage */ }
  }, scheme);
  await context.route('**/api/**', (r) => r.fulfill({ status: 404, json: { error: 'no backend in this test' } }));
  await context.route('**/socket.io/**', (r) => r.abort());
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => { const m = String(e.message || e); if (!/Failed to fetch|\/api\/|Load failed|ResizeObserver/.test(m)) errors.push(m); });
  await page.goto(URL_, { waitUntil: 'load' }); await sleep(1500);
  await page.evaluate(async () => {
    const { db } = await import('/src/db/database.js');
    await db.documents.clear();
    const now = new Date();
    // (General and Work have their own icon; Zeta has none - its header shows the chevron always)
    await db.documentCategories.clear();
    await db.documentCategories.add({ name: 'General', icon: 'general', position: 0, createdAt: now, updatedAt: now });
    await db.documentCategories.add({ name: 'Work', icon: 'cases', position: 1, createdAt: now, updatedAt: now });
    const ids = [];
    for (const [title, category] of [['Doc A', 'General'], ['Doc B', 'General'], ['Doc W', 'Work'], ['Doc Z', 'Zeta']]) ids.push(await db.documents.add({ title, content: `# ${title}\n`, category, stableId: `sid-${title}`, createdAt: now, updatedAt: now }));
    localStorage.setItem('documentOpenTabs', JSON.stringify([{ id: ids[1], title: 'Doc B', category: 'General' }]));
    localStorage.setItem('currentDocumentId', JSON.stringify(ids[1]));
    localStorage.removeItem('documentsTreeSelection');
  });
  await page.reload({ waitUntil: 'load' });
  await page.waitForSelector('.sc-editor-cm .cm-content', { timeout: 60000 });
  await sleep(1200);
  for (let i = 0; i < 6; i++) { const b = page.getByRole('button', { name: /^Got it!$/ }); if (await b.count()) { await b.first().click().catch(() => {}); break; } await sleep(250); }
  if (highContrast) { await page.evaluate(async () => { (await import('/src/utils/readingAids.js')).saveReadingAids({ highContrast: true }); }); await sleep(600); }
  await page.evaluate(COLOR_PROBE);
  return { context, page, errors };
}


/** The selection accent of a tree: the token (--selection-accent as the tree resolves it), the user's stored colour, the palette category it maps to, and a row's bar and tint against them. */
const accentOf = (page, treeSelector, rowSelector) => page.evaluate(async ([treeSel, rowSel]) => {
  const C = window.__color;
  const tree = document.querySelector(treeSel);
  const resolve = (value) => { const probe = document.createElement('i'); probe.style.color = value; tree.appendChild(probe); const c = getComputedStyle(probe).color; probe.remove(); return c; };
  const same = (a, b, tolerance = 1) => { const x = C.parse(a); const y = C.parse(b); return !!x && !!y && x.slice(0, 3).every((v, i) => Math.abs(v - y[i]) <= tolerance); };
  const { getMachineId } = await import('/src/utils/cloudCentralSync.js');
  const { getUserColor } = await import('/src/utils/userColors.js');
  const stored = getUserColor(await getMachineId());
  const token = resolve('var(--selection-accent)');
  const row = document.querySelector(rowSel);
  const cs = row ? getComputedStyle(row) : null;
  const under = row ? C.effectiveBg(row.parentElement) : null;
  const tint = cs ? C.parse(cs.backgroundColor) : null;
  return {
    stored, token, tokenIsUser: same(token, stored), tokenIsCategory: same(token, resolve('var(--dc-cat)')),
    bar: cs && cs.borderLeftColor, barIsToken: !!cs && same(cs.borderLeftColor, token), barWidth: cs && cs.borderLeftWidth,
    // the tint is the same colour at a low alpha
    tintIsToken: !!tint && same(`rgb(${tint[0]}, ${tint[1]}, ${tint[2]})`, token, 14), tintAlpha: tint ? Math.round(tint[3] * 100) / 100 : null,
    ratio: cs && under ? Math.round(C.contrast(C.parse(cs.borderLeftColor).slice(0, 3), C.over(C.parse(cs.backgroundColor), under)) * 100) / 100 : 0,
  };
}, [treeSelector, rowSelector]);

function on(page) {
  const category = (name) => page.locator(`[data-testid="documents-tree"] [data-key="category:${name}"]`).first();
  const docRow = (title) => page.locator('[data-testid="documents-tree"] .sc-row', { hasText: title }).first();
  /** The selected rows' keys, with a document's title in place of its id ('category:Work', 'document:Doc A'). */
  const selected = () => page.evaluate(() => Array.from(document.querySelectorAll('[data-testid="documents-tree"] [data-selected="true"]')).map((el) => (el.dataset.key.startsWith('document:') ? `document:${(el.querySelector('span.truncate') || el).textContent.trim()}` : el.dataset.key)));
  const isSelected = async (key) => JSON.stringify(await selected()) === JSON.stringify([key]);
  const keys = () => page.evaluate(() => Array.from(document.querySelectorAll('[data-testid="documents-tree"] [data-key]')).map((el) => (el.dataset.key.startsWith('document:') ? `document:${(el.querySelector('span.truncate') || el).textContent.trim()}` : el.dataset.key)));
  const menuLabels = async () => { await page.locator('[data-testid="documents-header"] button[aria-label="Menu"]').click(); await sleep(300); return page.evaluate(() => Array.from(document.querySelectorAll('.sc-menu button')).map((b) => b.textContent.trim())); };
  const closeMenus = async () => { await page.keyboard.press('Escape'); await sleep(150); if (await page.locator('.sc-context-menu, [role="menu"]').count()) { await page.mouse.click(1000, 500); await sleep(150); } };
  const docs = () => page.evaluate(async () => { const { db } = await import('/src/db/database.js'); return (await db.documents.toArray()).map((d) => `${d.title}:${d.category}`).sort(); });
  const tabs = () => page.evaluate(() => { const pane = document.querySelector('[data-testid="documents-pane-left"]'); return pane && pane.firstElementChild ? pane.firstElementChild.textContent : ''; });
  const press = async (key) => { await page.keyboard.press(key); await sleep(140); };
  const look = (key) => page.evaluate((k) => {
    const el = Array.from(document.querySelectorAll('[data-testid="documents-tree"] [data-key]')).find((x) => x.dataset.key === k);
    const cs = getComputedStyle(el);
    return { bg: cs.backgroundColor, bar: cs.borderLeftColor, width: cs.borderLeftWidth, selected: el.dataset.selected, current: el.getAttribute('aria-current'), ratio: window.__color.measure(el.querySelector('span.truncate')).ratio };
  }, key);
  const outline = () => page.evaluate(() => {
    const C = window.__color;
    const tree = document.querySelector('[data-testid="documents-tree"]');
    const frame = tree.parentElement.querySelector('[data-testid="tree-focus-outline"]');
    const side = document.querySelector('[data-testid="documents-header"]').getBoundingClientRect();
    const t = tree.getBoundingClientRect(); const f = frame.getBoundingClientRect(); const cs = getComputedStyle(frame);
    const rows = Array.from(tree.querySelectorAll('.sc-row, [data-key^="category:"]')).map((r) => r.getBoundingClientRect()).filter((r) => r.bottom > t.top && r.top < t.bottom);
    const inside = rows.every((r) => r.left >= f.left - 0.5 && r.right <= f.right + 0.5 && Math.max(r.top, t.top) >= f.top - 0.5 && Math.min(r.bottom, t.bottom) <= f.bottom + 0.5);
    const colour = (cs.boxShadow.match(/(rgba?\([^)]*\)|oklab\([^)]*\)|oklch\([^)]*\)|color\([^)]*\))/g) || []).find((c) => c !== 'rgba(0, 0, 0, 0)');
    return { shown: cs.display !== 'none', shadow: cs.boxShadow, pointer: cs.pointerEvents, focusVisible: tree.matches(':focus-visible'), rows: rows.length, inside, flushLeft: Math.abs(f.left - side.left) <= 0.5, flushRight: Math.abs(f.right - side.right) <= 0.5, sameBox: Math.abs(f.top - t.top) <= 0.5 && Math.abs(f.bottom - t.bottom) <= 0.5, ratio: colour ? Math.round(C.ratioOf(colour, getComputedStyle(tree).backgroundColor) * 100) / 100 : 0 };
  });
  /** What a category's header shows in front of its name: its own icon, the chevron (and how the chevron is drawn). */
  const glyph = (name) => page.evaluate((n) => {
    const el = Array.from(document.querySelectorAll('[data-testid="documents-tree"] [data-key]')).find((x) => x.dataset.key === `category:${n}`);
    const icon = el.querySelector('[data-testid="category-icon"]'); const chevron = el.querySelector('[data-testid="category-chevron"]');
    const shown = (x) => !!x && getComputedStyle(x).display !== 'none' && x.getBoundingClientRect().width > 0;
    const cs = getComputedStyle(chevron); const r = chevron.getBoundingClientRect();
    return { icon: icon ? shown(icon) : null, chevron: shown(chevron), draw: shown(chevron) ? `${cs.color}|${cs.transform}|${Math.round(r.width)}x${Math.round(r.height)}|${Math.round(r.left - el.getBoundingClientRect().left)}` : null };
  }, name);
  const away = async () => { await page.mouse.move(900, 500); await sleep(250); };
  return { glyph, away, category, docRow, selected, isSelected, keys, menuLabels, closeMenus, docs, tabs, press, look, outline };
}
const okOutline = (o) => o.shown && o.focusVisible && o.shadow !== 'none' && o.pointer === 'none' && o.inside && o.flushLeft && o.flushRight && o.sameBox && o.ratio >= 3;

try {
  {
    const { context, page, errors } = await open();
    const h = on(page);
    const tree = page.locator('[data-testid="documents-tree"]');

    // --- the selection ----------------------------------------------------------------------------------------
    check('nothing is selected at first; the Documents list is one focusable tree', (await h.selected()).length === 0 && (await tree.getAttribute('tabindex')) === '0' && (await tree.getAttribute('role')) === 'group');
    let labels = await h.menuLabels();
    check('with nothing selected the menu says New Document', labels.includes('New Document'), labels.join(' | '));
    await h.closeMenus();
    await h.category('Work').locator('button').last().click();
    await page.mouse.move(900, 500); await sleep(450);
    check('a click selects a category (and closes or opens it): one selected row, announced', (await h.isSelected('category:Work')) && /Category Work/.test(await page.locator('[data-testid="documents-selection-announce"]').textContent()), JSON.stringify(await h.selected()));
    const byMouse = await h.look('category:Work');
    const other = await h.look('category:General');
    check('the selected category has the selected row\'s accent bar and tint (as a selected folder in Files); another category has neither, and nothing shifts', byMouse.width === '4px' && byMouse.bar !== 'rgba(0, 0, 0, 0)' && byMouse.bg !== 'rgba(0, 0, 0, 0)' && byMouse.current === 'true' && other.bar === 'rgba(0, 0, 0, 0)' && other.width === '4px' && other.selected === 'false', JSON.stringify({ byMouse, other }));
    check('a click on a category leaves the focus on the tree', await page.evaluate(() => document.activeElement === document.querySelector('[data-testid="documents-tree"]')));

    // --- where a new document goes --------------------------------------------------------------------------------
    labels = await h.menuLabels();
    check('the menu names the target: New Document in Work', labels.includes('New Document in Work'), labels.join(' | '));
    await page.locator('.sc-menu button', { hasText: 'New Document in Work' }).click();
    await sleep(1200);
    let all = await h.docs();
    check('New Document with a category selected creates the document in THAT category and opens it (as documents are created today: "Untitled Document", opened)', all.filter((d) => /:Work$/.test(d)).length === 2 && all.filter((d) => /:General$/.test(d)).length === 2 && /Untitled Document/.test(await h.tabs()), all.join(', '));
    await h.docRow('Doc A').click();
    await sleep(500);
    check('a click on a document selects it and opens it, as before', (await h.isSelected('document:Doc A')) && /Doc A/.test(await h.tabs()), JSON.stringify(await h.selected()));
    labels = await h.menuLabels();
    check('with a document selected the target is its category: New Document in General', labels.includes('New Document in General'), labels.join(' | '));
    await h.closeMenus();
    // (the + opens a menu: New Document / New Sheet)
    await page.locator('[data-testid="documents-header"] button[title="Add new"]').click();
    await page.locator('[data-menu-item="new-document"]').click();
    await sleep(1200);
    all = await h.docs();
    check('the + creates in the selected document\'s category too', all.filter((d) => /:General$/.test(d)).length === 3 && all.filter((d) => /:Work$/.test(d)).length === 2, all.join(', '));

    // Move to Category: the selected category first
    await h.category('Zeta').locator('button').last().click();
    if (!(await page.evaluate(() => Array.from(document.querySelectorAll('[data-testid="documents-tree"] .sc-row')).some((r) => /Doc Z/.test(r.textContent))))) await h.category('Zeta').locator('button').last().click();
    await h.docRow('Doc A').click({ button: 'right' });
    await sleep(300);
    await page.locator('.sc-context-menu button, .sc-context-menu [role="menuitem"]', { hasText: 'Move to Category' }).first().hover();
    await sleep(500);
    const suggestions = await page.evaluate(() => { const sub = Array.from(document.querySelectorAll('.sc-context-menu .fixed, .sc-context-menu [class*="submenu"]')).pop(); return sub ? Array.from(sub.querySelectorAll('button')).map((b) => b.textContent.trim()).filter((t) => t && !/Create New/.test(t)) : []; });
    check('Move to Category lists the selected category first', suggestions[0] === 'Zeta' && suggestions.includes('Work') && !suggestions.includes('General'), suggestions.join(' | '));
    await h.closeMenus();
    await page.evaluate(() => { if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur(); });

    // --- the keyboard ----------------------------------------------------------------------------------------------
    await tree.focus();
    await h.press('Home');
    let order = await h.keys();
    check('Home selects the first row (the first category)', (await h.isSelected(order[0])) && order[0] === 'category:General', JSON.stringify(await h.selected()));
    await h.press('ArrowDown');
    check('Arrow Down moves the selection to the next visible row', await h.isSelected(order[1]), `${JSON.stringify(await h.selected())} of ${JSON.stringify(order)}`);
    await h.press('ArrowUp');
    check('Arrow Up moves it back onto the category', await h.isSelected('category:General'));
    const byKeys = await (async () => { await sleep(400); return h.look('category:General'); })();
    check('a category selected with the arrow keys looks exactly as one selected with the mouse: the same accent bar and background', byKeys.bar === byMouse.bar && byKeys.bg === byMouse.bg && byKeys.width === '4px' && byKeys.current === 'true', JSON.stringify({ byKeys, byMouse }));
    // --- the icon-to-chevron swap: hover, and the row the keys are on ----------------------------------------------
    await h.away();
    const onKeys = await h.glyph('General');
    const restWork = await h.glyph('Work');
    check('a category with its own icon shows the icon (not the chevron) when it is neither hovered nor the tree\'s active row', restWork.icon === true && restWork.chevron === false, JSON.stringify(restWork));
    check('the category the arrow keys are on shows the chevron in place of its icon', onKeys.chevron === true && onKeys.icon === false, JSON.stringify(onKeys));
    await h.press('ArrowDown');
    const leftByKeys = await h.glyph('General');
    await h.press('ArrowUp');
    check('moving the keys away restores the icon; moving back shows the chevron again', leftByKeys.icon === true && leftByKeys.chevron === false && (await h.glyph('General')).chevron === true, JSON.stringify(leftByKeys));
    await h.press('ArrowDown');
    await h.category('General').hover();
    await sleep(250);
    const hovered = await h.glyph('General');
    await h.away();
    await h.press('ArrowUp');
    const keyed = await h.glyph('General');
    check('...exactly as on hover: the same chevron, colour, turn, size and place', hovered.chevron === true && hovered.icon === false && keyed.draw === hovered.draw && !!keyed.draw, JSON.stringify({ hovered, keyed }));
    await h.category('Work').locator('button').last().click();
    await h.away();
    const mouseSelected = await h.glyph('Work');
    const noLongerActive = await h.glyph('General');
    check('a category selected with the mouse follows the same rule: it is the tree\'s active row and the tree has the focus, so it shows the chevron when the pointer has left (the other one has its icon back)', mouseSelected.chevron === true && mouseSelected.icon === false && noLongerActive.icon === true && noLongerActive.chevron === false, JSON.stringify({ mouseSelected, noLongerActive }));
    await page.locator('.sc-editor-cm .cm-content').click();
    await h.away();
    const unfocused = await h.glyph('Work');
    check('when the tree loses the focus the selected category shows its icon again (it is still selected)', unfocused.icon === true && unfocused.chevron === false && (await h.isSelected('category:Work')), JSON.stringify(unfocused));
    const plain = await h.glyph('Zeta');
    check('a category without an icon shows the chevron always (nothing to swap)', plain.icon === null && plain.chevron === true, JSON.stringify(plain));
    await h.category('Work').locator('button').last().click();   // (open again, as it was)
    await tree.focus();
    await h.press('Home');
    const general = order.filter((k) => k.startsWith('document:')).length;
    await h.press('ArrowLeft');
    check('Arrow Left closes an open category (the selection stays)', (await h.isSelected('category:General')) && (await h.keys()).length < order.length);
    await h.press('ArrowRight');
    check('Arrow Right opens it', (await h.keys()).length === order.length && general > 0);
    await h.press('ArrowRight');
    check('Arrow Right on an open category steps into it', (await h.selected())[0] === order[1], JSON.stringify(await h.selected()));
    await h.press('ArrowLeft');
    check('Arrow Left on a document steps out to its category', await h.isSelected('category:General'));
    await h.press('Enter');
    const closed = (await h.keys()).length;
    await h.press('Enter');
    check('Enter toggles a category', closed < order.length && (await h.keys()).length === order.length);
    for (let i = 0; i < 12 && !(await h.isSelected('document:Doc W')); i++) await h.press('ArrowDown');
    if (!(await h.isSelected('document:Doc W'))) { await h.category('Work').locator('button').last().click(); await tree.focus(); for (let i = 0; i < 12 && !(await h.isSelected('document:Doc W')); i++) await h.press('ArrowDown'); }
    check('Arrow Down reaches a document of another category', await h.isSelected('document:Doc W'), JSON.stringify(await h.selected()));
    await h.press('Enter');
    await sleep(500);
    check('Enter opens the selected document', /Doc W/.test(await h.tabs()), await h.tabs());
    await tree.focus();
    await h.press('ContextMenu');
    await sleep(300);
    const menuText = await page.evaluate(() => Array.from(document.querySelectorAll('.sc-context-menu button')).map((b) => b.textContent.trim()).join(' | '));
    check('the context-menu key opens the selected document\'s own menu', /Duplicate/.test(menuText) && /Delete Document/.test(menuText), menuText.slice(0, 300));
    await h.closeMenus();
    await tree.focus();
    await h.press('Shift+F10');
    await sleep(300);
    check('...and so does Shift+F10', (await page.locator('.sc-context-menu button', { hasText: 'Duplicate' }).count()) >= 1);
    await h.closeMenus();
    await tree.focus();
    await h.press('F2');
    const renameInput = page.locator('[data-testid="documents-tree"] input[type="text"]').first();
    check('F2 renames the selected document in place', (await renameInput.count()) === 1 && (await renameInput.inputValue()) === 'Doc W');
    await renameInput.fill('Doc W2');
    await renameInput.press('Enter');
    await sleep(700);
    check('...the rename is saved, and the keys are the tree\'s again', (await h.docs()).includes('Doc W2:Work') && await page.evaluate(() => { const a = document.activeElement; return !a || a.tagName !== 'INPUT'; }), (await h.docs()).join(', '));
    await tree.focus();
    await h.press('End');
    order = await h.keys();
    check('End selects the last row', await h.isSelected(order[order.length - 1]), JSON.stringify(await h.selected()));
    await h.press('Home');
    await h.press('F2');
    check('F2 on a category renames the category in place', (await renameInput.count()) === 1 && (await renameInput.inputValue()) === 'General');
    await renameInput.press('Escape');
    await sleep(300);

    // --- no regressions around it: double-click rename, drag to a category ---------------------------------------------
    await h.docRow('Doc B').dblclick();
    check('a double click still renames a document in place', (await renameInput.count()) === 1 && (await renameInput.inputValue()) === 'Doc B');
    await renameInput.click({ modifiers: ['Shift'] });
    await sleep(200);
    check('a Shift-click inside the rename field is the field\'s: it does not start selecting rows', (await renameInput.count()) === 1 && (await page.locator('[data-testid="row-select"]').count()) === 0 && (await page.evaluate(() => document.querySelector('[data-testid="status-bar-selection"]').textContent.trim())) === '');
    await renameInput.press('Escape');
    await sleep(300);
    const dropped = await page.evaluate(async () => {
      const row = Array.from(document.querySelectorAll('[data-testid="documents-tree"] .sc-row')).find((r) => /Doc B/.test(r.textContent));
      const target = document.querySelector('[data-testid="documents-tree"] [data-key="category:Work"]');
      const data = new DataTransfer();
      const fire = (el, type) => el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: data }));
      const wait = () => new Promise((r) => setTimeout(r, 150));
      fire(row, 'dragstart'); await wait(); fire(target, 'dragover'); await wait(); fire(target, 'drop'); fire(row, 'dragend'); await wait();
      return row.getAttribute('draggable');
    });
    await sleep(700);
    check('dragging a document onto a category still moves it', dropped === 'true' && (await h.docs()).includes('Doc B:Work'), (await h.docs()).join(', '));
    check('the category counts follow', /3$/.test((await h.category('Work').textContent()).trim()), await h.category('Work').textContent());

    // --- kept across a reload ---------------------------------------------------------------------------------------------
    await h.category('Zeta').locator('button').last().click();
    const before = await h.selected();
    await page.reload({ waitUntil: 'load' });
    await page.waitForSelector('[data-testid="documents-tree"] [data-key]', { timeout: 60000 });
    await sleep(800);
    check('the selection is kept across a reload', before[0] === 'category:Zeta' && JSON.stringify(await h.selected()) === JSON.stringify(before), `${JSON.stringify(before)} -> ${JSON.stringify(await h.selected())}`);
    labels = await h.menuLabels();
    check('...and it is still where a new document goes', labels.includes('New Document in Zeta'), labels.join(' | '));
    await h.closeMenus();
    check('no page errors', errors.length === 0, errors.join(' | '));
    await context.close();
  }

  // --- the highlight and the focus outline, theme by theme ---------------------------------------------------------------
  for (const [name, scheme, highContrast] of [['Light', 'light', false], ['Dark', 'dark', false], ['Light + high contrast', 'light', true], ['Dark + high contrast', 'dark', true]]) {
    const { context, page } = await open({ scheme, highContrast });
    const h = on(page);
    const floor = highContrast ? 7 : 4.5;
    await h.category('Work').locator('button').last().click();
    await h.category('Work').locator('button').last().click();   // (open again; it is selected)
    await page.mouse.move(900, 500); await sleep(450);
    const mouse = await h.look('category:Work');
    await page.locator('[data-testid="documents-tree"]').focus();
    await h.press('Home');
    await sleep(400);
    const keysOnCategory = await h.look('category:General');
    const outCategory = await h.outline();
    {
      await h.category('General').hover(); await sleep(250);
      const hov = await h.glyph('General');
      await h.away();
      const key = await h.glyph('General');
      const rest = await h.glyph('Work');
      check(`${name}: the category the keys are on shows the chevron exactly as a hovered one does (icon hidden; the same colour, turn and size); another category keeps its icon`, key.chevron === true && key.icon === false && key.draw === hov.draw && !!key.draw && rest.icon === true && rest.chevron === false, JSON.stringify({ hov, key, rest }));
    }
    {
      const cat = await accentOf(page, '[data-testid="documents-tree"]', '[data-testid="documents-tree"] [data-key="category:General"]');
      check(`${name}: the selected category's bar is the user-colour token (--selection-accent) and its tint the same colour at 10% - as a selected folder in Files`, cat.barIsToken && cat.barWidth === '4px' && cat.tintIsToken && cat.tintAlpha === 0.1, JSON.stringify(cat));
      if (highContrast) check(`${name}: in high contrast the token is the palette's category colour, and the bar reaches 3:1 against the row`, cat.tokenIsCategory && cat.ratio >= 3, JSON.stringify(cat));
      else check(`${name}: the token is the user's own colour - the colour of the bar on the user's own documents`, cat.tokenIsUser && await page.evaluate(() => { const C = window.__color; const tree = document.querySelector('[data-testid="documents-tree"]'); const probe = document.createElement('i'); probe.style.color = 'var(--selection-accent)'; tree.appendChild(probe); const token = C.parse(getComputedStyle(probe).color); probe.remove(); const row = tree.querySelector('.sc-row'); const bar = C.parse(getComputedStyle(row).borderLeftColor); return !!row && token.slice(0, 3).every((v, i) => Math.abs(v - bar[i]) <= 1); }), JSON.stringify(cat));
      if (name === 'Light') {
        await page.evaluate(async () => { (await import('/src/utils/readingAids.js')).saveReadingAids({ colorVision: 'deuteranopia' }); });
        await sleep(600);
        const cv = await accentOf(page, '[data-testid="documents-tree"]', '[data-testid="documents-tree"] [data-key="category:General"]');
        check(`${name}: when the colour changes (a colour-vision palette) the category's bar follows at once`, cv.barIsToken && cv.tokenIsCategory, JSON.stringify(cv));
        await page.evaluate(async () => { (await import('/src/utils/readingAids.js')).saveReadingAids({ colorVision: 'none' }); });
        await sleep(600);
      }
    }
    check(`${name}: a category selected with the keys has the accent bar and the tint of one selected with the mouse; its name reaches ${floor}:1`, keysOnCategory.selected === 'true' && keysOnCategory.width === '4px' && keysOnCategory.bar !== 'rgba(0, 0, 0, 0)' && keysOnCategory.bar === mouse.bar && keysOnCategory.bg === mouse.bg && keysOnCategory.ratio >= floor, JSON.stringify({ keysOnCategory, mouse }));
    await h.press('ArrowDown');
    await sleep(400);
    const outDocument = await h.outline();
    const docLook = await page.evaluate(() => { const row = document.querySelector('[data-testid="documents-tree"] .sc-row[data-selected="true"]'); return row ? { bg: getComputedStyle(row).backgroundColor, ratio: window.__color.measure(row.querySelector('span.truncate')).ratio } : null; });
    await h.press('End');
    await sleep(300);
    const outLast = await h.outline();
    check(`${name}: with the keys in the tree the focus outline is around the whole list - on a category, on a document inside it and on the last row alike (every row inside, flush with the section, 3:1)`, okOutline(outCategory) && okOutline(outDocument) && okOutline(outLast) && outCategory.shadow === outDocument.shadow && outDocument.shadow === outLast.shadow, JSON.stringify({ outCategory, outDocument, outLast }));
    check(`${name}: a selected document row is tinted and its title reaches ${floor}:1`, !!docLook && docLook.bg !== 'rgba(0, 0, 0, 0)' && docLook.ratio >= floor, JSON.stringify(docLook));
    const shotDir = process.env.TREE_OUTLINE_SHOTS;
    if (shotDir && !highContrast) {
      const box = await page.locator('[data-testid="document-sidebar"]').boundingBox();
      await h.press('Home');
      await page.screenshot({ path: `${shotDir}/documents-outline-${scheme}-category.png`, clip: { x: box.x, y: box.y, width: box.width, height: Math.min(box.height, 420) } });
      await h.press('ArrowDown');
      await page.screenshot({ path: `${shotDir}/documents-outline-${scheme}-document.png`, clip: { x: box.x, y: box.y, width: box.width, height: Math.min(box.height, 420) } });
    }
    await context.close();
  }
  // --- the swap does not depend on motion: the same with and without Reduce motion ---------------------------------------
  {
    const seen = {};
    for (const motion of ['reduce', 'no-preference']) {
      const { context, page } = await open({ motion });
      const h = on(page);
      await page.locator('[data-testid="documents-tree"]').focus();
      await h.press('Home');
      await h.away();
      await sleep(400);
      const key = await h.glyph('General');
      await h.press('ArrowDown');
      await h.category('General').hover(); await sleep(400);
      const hov = await h.glyph('General');
      await h.away();
      seen[motion] = { key, hov, rest: await h.glyph('General') };
      await context.close();
    }
    const same = (m) => m.key.chevron === true && m.key.icon === false && m.key.draw === m.hov.draw && m.rest.icon === true && m.rest.chevron === false;
    check('with and without Reduce motion the swap is the same: keys and hover show the chevron, away shows the icon', same(seen.reduce) && same(seen['no-preference']) && seen.reduce.key.draw === seen['no-preference'].key.draw, JSON.stringify(seen));
  }
} catch (error) {
  failed += 1;
  console.log(`FAIL: the test threw - ${error && error.stack}`);
} finally {
  await stop();
}
console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
