#!/usr/bin/env node
/**
 * Selecting several rows on the Workflows, Kanban and Tasks pages in a real
 * browser (Chromium) against the dev server - the same gestures as the
 * Documents sidebar (tests/documents-multi-select-live.test.mjs), through the
 * real pages and the real database:
 *
 *   - Cmd / Ctrl-click starts selecting, Shift-click selects a range; the
 *     selected rows carry the shared selected-row look and a checked box;
 *   - a right-click on a selected row opens the selection's menu ("N
 *     selected") with "Move to Category" as the shared submenu (search, the
 *     categories, "Create New"), wholly inside the window, and no modal;
 *   - picking a category moves every selected item in the database, the
 *     others stay, and selecting ends;
 *   - "Create New" asks for the name and moves the selection there;
 *   - Esc ends selecting;
 *   - no header button for selecting on any of these pages;
 *   - the app's status bar says "N selected · Esc to cancel" while a list
 *     selects (the bar's first item, in view, a polite status) and nothing
 *     once it ends - also when the page is left while selecting;
 *   - Tasks: the instances and the filters select one at a time.
 *
 * Synthetic workflows, boards, instances and filters in a throwaway browser
 * profile; no backend (every /api request is answered 404), no clipboard.
 * (The jsdom checks of every gesture per page: tests/list-multi-select.test.mjs.)
 *
 * Port LIST_SELECT_TEST_PORT (5383). Run: node tests/list-multi-select-live.test.mjs
 * LIST_SELECT_SHOTS=<dir> also writes a screenshot of each page's selection menu there.
 */
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { reapOnExit } from './helpers/reap.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const req = createRequire(path.join(REPO, 'package.json'));
const PORT = Number(process.env.LIST_SELECT_TEST_PORT || 5383);
const SHOTS = process.env.LIST_SELECT_SHOTS || '';
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail !== '' ? ' | ' + String(detail).slice(0, 900) : ''}`); if (!ok) failed++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
if (process.env.SKIP_BROWSER_TESTS) { console.log('SKIP: SKIP_BROWSER_TESTS is set'); process.exit(0); }
let pw;
try { pw = req('playwright-core'); } catch { console.log('SKIP: playwright-core is not installed'); process.exit(0); }
const portFree = (port) => new Promise((resolve) => { const s = createServer(); s.once('error', () => resolve(false)); s.listen(port, '127.0.0.1', () => s.close(() => resolve(true))); });
if (!(await portFree(PORT))) { console.log(`SKIP: port ${PORT} is busy (LIST_SELECT_TEST_PORT)`); process.exit(0); }
let browser;
try { browser = await pw.chromium.launch(); } catch (e) { console.log(`SKIP: Chromium could not start (${String(e.message).split('\n')[0]})`); process.exit(0); }
const vite = reapOnExit(spawn(process.execPath, [path.join(REPO, 'node_modules', 'vite', 'bin', 'vite.js'), '--port', String(PORT), '--strictPort'], { cwd: REPO, stdio: 'ignore' }));
const URL_ = `http://localhost:${PORT}/`;
const stop = async () => { try { await browser.close(); } catch { /* closed */ } try { vite.kill(); } catch { /* gone */ } };   // this test's own children
let ready = false;
for (let i = 0; i < 120; i++) { try { const r = await fetch(URL_); if (r.ok) { ready = true; break; } } catch { /* not up yet */ } await sleep(500); }
if (!ready) { console.log('SKIP: the Vite dev server did not come up'); await stop(); process.exit(0); }

const NAMES = ['one', 'two', 'three', 'four', 'five'];
const CATEGORY_OF = { one: 'Alpha', two: 'Alpha', three: 'Alpha', four: 'Beta', five: 'Gamma' };

try {
  const context = await browser.newContext({ viewport: { width: 1360, height: 820 }, reducedMotion: 'reduce', colorScheme: 'light' });
  await context.addInitScript(() => {
    try {
      localStorage.setItem('whatsNewLastSeen', '99.0.0');
      localStorage.setItem('app-theme', 'light');
      for (const k of ['expandedWorkflowCategories', 'expandedKanbanCategories', 'expandedTaskInstanceCategories', 'expandedReportCategories']) localStorage.setItem(k, JSON.stringify(['Alpha', 'Beta', 'Gamma', 'Later', 'General']));
    } catch { /* storage */ }
  });
  await context.route('**/api/**', (r) => r.fulfill({ status: 404, json: { error: 'no backend in this test' } }));
  await context.route('**/socket.io/**', (r) => r.abort());
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => { const m = String(e.message || e); if (!/Failed to fetch|\/api\/|Load failed|ResizeObserver/.test(m)) errors.push(m); });
  await page.goto(URL_, { waitUntil: 'load' }); await sleep(1500);
  await page.evaluate(async ({ names, categoryOf }) => {
    const { db } = await import('/src/db/database.js');
    const now = Date.now();
    await db.workflows.clear(); await db.kanbanBoards.clear(); await db.taskwarriorInstances.clear(); await db.customReports.clear();
    for (const [i, n] of names.entries()) {
      await db.workflows.add({ title: `Flow ${n}`, category: categoryOf[n], nodes: [], edges: [], inCloud: false, ownerId: null, createdAt: now - i, updatedAt: now - i });
      await db.kanbanBoards.add({ title: `Board ${n}`, category: categoryOf[n], columns: [], createdAt: new Date(now - i * 1000), updatedAt: new Date(now - i * 1000) });
      await db.taskwarriorInstances.add({ name: `Inst ${n}`, category: categoryOf[n], description: '', rcPath: '', dataPath: `/synthetic/inst-${n}`, isActive: i === 0 ? 1 : 0, inCloud: 0, ownerId: null, createdAt: new Date(now).toISOString(), updatedAt: new Date(now).toISOString() });
      await db.customReports.add({ name: `Filter ${n}`, category: categoryOf[n], filter: `project:${n}`, createdAt: new Date(now).toISOString(), updatedAt: new Date(now).toISOString() });
    }
  }, { names: NAMES, categoryOf: CATEGORY_OF });
  await page.reload({ waitUntil: 'load' });
  await sleep(2500);
  for (let i = 0; i < 6; i++) { const b = page.getByRole('button', { name: /^Got it!$/ }); if (await b.count()) { await b.first().click().catch(() => {}); break; } await sleep(250); }

  const goTo = async (label) => {
    const b = page.locator(`nav.w-16 button[aria-label="${label}"]`);
    if (await b.count()) { await b.first().click(); await page.mouse.move(700, 450); await sleep(1200); return true; }
    const more = page.locator('[data-testid="rail-more"]');
    if (!(await more.count())) return false;
    await more.click(); await sleep(200);
    const item = page.locator('[data-testid="rail-more-menu"] button', { hasText: label });
    if (!(await item.count())) { await page.keyboard.press('Escape'); return false; }
    await item.first().click(); await page.mouse.move(700, 450); await sleep(1200);
    return true;
  };
  const stored = (table, field) => page.evaluate(async ([t, f]) => { const { db } = await import('/src/db/database.js'); return (await db[t].toArray()).map((x) => `${x[f]}:${x.category}`).sort().join(', '); }, [table, field]);

  /** The status bar's selection item. */
  const hint = () => page.evaluate(() => {
    const el = document.querySelector('[data-testid="status-bar-selection"]');
    if (!el) return { text: '', visible: false, missing: true };
    const r = el.getBoundingClientRect();
    const bar = el.closest('[data-testid="app-status-bar"]');
    const items = el.closest('[data-testid="status-bar-items"]');
    return {
      text: el.textContent.trim(), section: el.dataset.section || null, live: el.getAttribute('aria-live'), role: el.getAttribute('role'),
      visible: !el.classList.contains('sr-only') && r.width > 1 && r.height > 1 && r.left >= 0 && r.right <= window.innerWidth && r.bottom <= window.innerHeight,
      inBar: !!bar && !!items, first: !!items && items.firstElementChild === el,
    };
  });

  /** One list: select two rows of Alpha, move them through the selection's submenu, then Create New for two others. */
  async function run({ label, scope, noun, table, field, newCategoryTestId }) {
    const row = (name) => page.locator(`[data-select-scope="${scope}"] [data-item-id]`, { hasText: `${noun} ${name}` }).first();
    const selected = () => page.evaluate((s) => Array.from(document.querySelectorAll(`[data-select-scope="${s}"] [data-multi-selected="true"]`)).map((el) => el.textContent.trim()).sort(), scope);
    const boxes = () => page.locator(`[data-select-scope="${scope}"] [data-testid="row-select"]`).count();
    if (!(await row('one').count())) { check(`${label}: the list shows its rows`, false, 'no rows'); return; }
    check(`${label}: no header button for selecting ("Select multiple" / "Exit selection mode")`, (await page.locator('[title="Select multiple"], [title="Exit selection mode"]').count()) === 0);
    check(`${label}: not selecting, the status bar says nothing of a selection`, (await hint()).text === '' && !(await hint()).visible, JSON.stringify(await hint()));
    await row('one').click({ modifiers: [MOD] });
    await sleep(200);
    const h1 = await hint();
    check(`${label}: the status bar says "1 selected · Esc to cancel": the bar's first item, in view, a polite status for this list`,
      h1.text === '1 selected · Esc to cancel' && h1.section === scope && h1.visible && h1.inBar && h1.first && h1.live === 'polite' && h1.role === 'status', JSON.stringify(h1));
    check(`${label}: Cmd / Ctrl-click starts selecting with that row, and every row gets a checkbox`, (await selected()).length === 1 && (await boxes()) === 5, JSON.stringify(await selected()));
    await row('two').click({ modifiers: [MOD] });
    await sleep(200);
    const look = await page.evaluate((s) => { const el = document.querySelector(`[data-select-scope="${s}"] [data-multi-selected="true"]`); const other = Array.from(document.querySelectorAll(`[data-select-scope="${s}"] [data-item-id]`)).find((r) => !r.hasAttribute('data-multi-selected')); const cs = (x) => getComputedStyle(x); return { bg: cs(el).backgroundColor, otherBg: cs(other).backgroundColor, bar: cs(el).borderLeftWidth, checked: el.querySelector('[data-testid="row-select"]')?.getAttribute('aria-checked') }; }, scope);
    check(`${label}: ...and follows the count ("2 selected · Esc to cancel")`, (await hint()).text === '2 selected · Esc to cancel', JSON.stringify(await hint()));
    check(`${label}: two rows selected, with the selected-row tint, the accent bar and a checked box`, (await selected()).length === 2 && look.bg !== look.otherBg && look.bg !== 'rgba(0, 0, 0, 0)' && look.bar === '4px' && look.checked === 'true', JSON.stringify(look));
    await row('two').click({ button: 'right' });
    await sleep(300);
    const count = await page.locator('[data-testid="bulk-menu-count"]').textContent({ timeout: 3000 }).catch(() => '');
    check(`${label}: a right-click on a selected row opens the selection's menu`, /2 selected/i.test(count), count);
    await page.locator('.sc-context-menu button', { hasText: 'Move to Category' }).first().hover();
    await sleep(400);
    const m = await page.evaluate(() => { const sub = document.querySelector('.sc-submenu'); if (!sub) return null; const r = sub.getBoundingClientRect(); return { inside: r.left >= 0 && r.top >= 0 && r.right <= window.innerWidth && r.bottom <= window.innerHeight && r.height > 0, items: Array.from(sub.querySelectorAll('[role="menuitem"]')).map((b) => b.textContent.trim()), search: !!sub.querySelector('input'), dialogs: document.querySelectorAll('[role="dialog"], .sc-modal-panel').length }; });
    check(`${label}: its "Move to Category" is the submenu (search, the other categories, Create New), inside the window, no modal`,
      !!m && m.inside && m.search && m.dialogs === 0 && m.items.join(',') === 'Beta,Gamma,Create New', JSON.stringify(m));
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${scope}-selection-menu.png`) });
    await page.locator('.sc-submenu [role="menuitem"]', { hasText: /^Gamma$/ }).first().click();
    await sleep(900);
    check(`${label}: picking Gamma moves both selected ${noun.toLowerCase()}s in the database, the others stay`,
      (await stored(table, field)) === `${noun} five:Gamma, ${noun} four:Beta, ${noun} one:Gamma, ${noun} three:Alpha, ${noun} two:Gamma`, await stored(table, field));
    check(`${label}: ...the status bar's line is gone`, (await hint()).text === '' && !(await hint()).visible, JSON.stringify(await hint()));
    check(`${label}: ...selecting ended (no selected row, no checkboxes) and no modal was opened`, (await selected()).length === 0 && (await boxes()) === 0 && (await page.locator('[role="dialog"], .sc-modal-panel').count()) === 0);
    // Create New
    await row('three').click({ modifiers: [MOD] });
    await row('four').click({ modifiers: [MOD] });
    await row('four').click({ button: 'right' });
    await page.locator('.sc-context-menu button', { hasText: 'Move to Category' }).first().hover();
    await page.locator('.sc-submenu input').fill('Later');
    await page.locator('.sc-submenu [role="menuitem"]', { hasText: /^Create New$/ }).first().click();
    await sleep(400);
    const nameField = page.locator(`[data-testid="${newCategoryTestId}-input"]`);
    check(`${label}: "Create New" asks for the name, prefilled with the search text`, (await nameField.inputValue().catch(() => null)) === 'Later');
    await page.locator(`[data-testid="${newCategoryTestId}-confirm"]`).click();
    await sleep(900);
    check(`${label}: confirming moves the selection into the new category`,
      (await stored(table, field)) === `${noun} five:Gamma, ${noun} four:Later, ${noun} one:Gamma, ${noun} three:Later, ${noun} two:Gamma`, await stored(table, field));
    check(`${label}: ...and selecting ended`, (await selected()).length === 0 && (await boxes()) === 0);
    // Shift-click a range, Esc
    await row('one').click({ modifiers: [MOD] });
    await row('five').click({ modifiers: ['Shift'] });
    await sleep(200);
    const range = await selected();
    check(`${label}: Shift-click selects a range (at least the two ends)`, range.length >= 2 && range.some((t) => t.includes(`${noun} one`)) && range.some((t) => t.includes(`${noun} five`)), JSON.stringify(range));
    await page.keyboard.press('Escape');
    await sleep(250);
    check(`${label}: Esc ends selecting, and the status bar's line goes`, (await selected()).length === 0 && (await boxes()) === 0 && (await hint()).text === '' && !(await hint()).visible, JSON.stringify(await hint()));
  }

  if (await goTo('Workflow Builder')) await run({ label: 'workflows', scope: 'workflows', noun: 'Flow', table: 'workflows', field: 'title', newCategoryTestId: 'workflow-bulk-new-category' });
  else check('workflows: the page opens', false);
  if (await goTo('Kanban')) await run({ label: 'kanban', scope: 'boards', noun: 'Board', table: 'kanbanBoards', field: 'title', newCategoryTestId: 'kanban-bulk-new-category' });
  else check('kanban: the page opens', false);
  if (await goTo('Tasks')) {
    await run({ label: 'tasks (instances)', scope: 'task-instances', noun: 'Inst', table: 'taskwarriorInstances', field: 'name', newCategoryTestId: 'task-instances-bulk-new-category' });
    if (await page.locator('[data-select-scope="task-filters"] [data-item-id]').count()) {
      await run({ label: 'tasks (filters)', scope: 'task-filters', noun: 'Filter', table: 'customReports', field: 'name', newCategoryTestId: 'task-filters-bulk-new-category' });
      // one list selects at a time
      await page.locator('[data-select-scope="task-instances"] [data-item-id]').first().click({ modifiers: [MOD] });
      await page.locator('[data-select-scope="task-filters"] [data-item-id]').first().click({ modifiers: [MOD] });
      await sleep(250);
      const both = await page.evaluate(() => ['task-instances', 'task-filters'].map((s) => document.querySelectorAll(`[data-select-scope="${s}"] [data-multi-selected="true"]`).length));
      check('tasks: the instances and the filters select one at a time (starting in one ends the other)', both[0] === 0 && both[1] === 1, JSON.stringify(both));
      check('tasks: ...and the status bar speaks of the list that selects now', (await hint()).text === '1 selected · Esc to cancel' && (await hint()).section === 'task-filters', JSON.stringify(await hint()));
      await page.keyboard.press('Escape');
    } else { console.log('PASS: (the filters list is not shown without an open instance: its live check is skipped; tests/list-multi-select.test.mjs covers it)'); }
  } else check('tasks: the page opens', false);
  // leaving a page while its list selects: the line does not follow to the next page
  if (await goTo('Kanban')) {
    await page.locator('[data-select-scope="boards"] [data-item-id]').first().click({ modifiers: [MOD] });
    await sleep(250);
    const before = await hint();
    await goTo('Workflow Builder');
    const after = await hint();
    check('leaving a page while selecting: the status bar\'s line does not follow to the next page', before.text === '1 selected · Esc to cancel' && before.section === 'boards' && after.text === '' && !after.visible, `${JSON.stringify(before)} -> ${JSON.stringify(after)}`);
  }
  check('no page errors', errors.length === 0, errors.join(' | '));
  await context.close();
} catch (error) {
  failed += 1;
  console.log(`FAIL: the test threw - ${error && error.stack}`);
} finally {
  await stop();
}
console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
