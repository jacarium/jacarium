#!/usr/bin/env node
/**
 * The app's status bar is under the content of every page, and nothing is
 * left in a corner (Playwright Chromium against the Vite dev server, no
 * backend).
 *
 * src/components/common/AppStatusBar.jsx is mounted once per window. Each
 * page's content column is a ContentShell (ContentShell.jsx) that ends with
 * the bar's place, and the bar moves its one element into the place that is
 * showing: so it sits under the CONTENT only - right of the rail and of the
 * page's sidebar, left of a panel on the right - and those run the full
 * height beside it. The app's indicators are at its right (the connection
 * indicator, the debug line, the Zen label), the page's own items at its left
 * (Documents: Ln / Col, Markdown, UTF-8).
 *
 * On every page of the rail (Documents, Calendars, Robin, Kanban, Tasks,
 * Workflow Builder, Diagnostics, JQL Search, Tools), at the Interface text
 * size 100% and 150%:
 *   - there is exactly one status bar, a labelled region, in the flow of the
 *     page (not fixed), with exactly one connection indicator in it, and no
 *     [data-testid="status-corner"] anywhere;
 *   - its left and right edges are the content column's, its bottom edge the
 *     window's; the rail and the page's sidebar end left of it and reach the
 *     window's bottom themselves (they are not above the bar);
 *   - nothing overlaps: the element under points just above the bar is the
 *     page's, under the bar's own points the bar's, under the sidebar at the
 *     bar's height the sidebar's; the document does not scroll;
 *   - going from page to page keeps the SAME indicator element (the bar is
 *     moved, the indicators are not remounted).
 * Then, on Documents, Kanban, Tasks and Tools:
 *   - a panel opened on the right (AI chat) and one on the left (Quick
 *     Notes): each edge of the bar moves in with the content, and the panels
 *     are beside the bar down to the window's bottom, never over or under it;
 *   - the page's sidebar folded away: the bar's left edge moves to the
 *     content's new left edge; back again, it returns.
 * And:
 *   - Documents shows its items at the bar's left, the other pages none; a
 *     dragged sidebar edge moves the bar's left edge with the content;
 *   - Kanban and Diagnostics: every scrolling area and frame ends above the
 *     bar;
 *   - the Settings dialog opens over the bar (a dialog owns the window);
 *   - zen mode: the bar stays whole under the content (the page's items too), with the Zen item
 *     (which leaves zen) and the connection indicator; the page items and
 *     the debug line are hidden;
 *   - a standalone window (?standalone=tools, ?standalone=kanban) has the
 *     same bar under its content;
 *   - the phone layout has no bar: the indicator is where the phone's chrome
 *     shows it, right above the bottom navigation bar, not over it.
 *
 * Port STATUS_BAR_TEST_PORT (5369).
 * Run: node tests/status-bar-everywhere-live.test.mjs
 */
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { reapOnExit } from './helpers/reap.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const req = createRequire(path.join(REPO, 'package.json'));
const PORT = Number(process.env.STATUS_BAR_TEST_PORT || 5369);
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail !== '' ? ' | ' + String(detail).slice(0, 900) : ''}`); if (!ok) failed++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
if (process.env.SKIP_BROWSER_TESTS) { console.log('SKIP: SKIP_BROWSER_TESTS is set'); process.exit(0); }
let pw;
try { pw = req('playwright-core'); } catch { console.log('SKIP: playwright-core is not installed'); process.exit(0); }
const portFree = (port) => new Promise((resolve) => { const s = createServer(); s.once('error', () => resolve(false)); s.listen(port, '127.0.0.1', () => s.close(() => resolve(true))); });
if (!(await portFree(PORT))) { console.log(`SKIP: port ${PORT} is busy (STATUS_BAR_TEST_PORT)`); process.exit(0); }
let browser;
try { browser = await pw.chromium.launch(); } catch (e) { console.log(`SKIP: Chromium could not start (${String(e.message).split('\n')[0]})`); process.exit(0); }
const vite = reapOnExit(spawn(process.execPath, [path.join(REPO, 'node_modules', 'vite', 'bin', 'vite.js'), '--port', String(PORT), '--strictPort'], { cwd: REPO, stdio: 'ignore' }));
const URL_ = `http://localhost:${PORT}/`;
let ready = false;
for (let i = 0; i < 240 && !ready; i++) { try { ready = (await fetch(URL_)).ok; } catch { await sleep(250); } }
const stop = async () => { try { await browser.close(); } catch { /* gone */ } try { vite.kill('SIGTERM'); } catch { /* gone */ } };
if (!ready) { console.log('SKIP: the Vite dev server did not come up'); await stop(); process.exit(0); }

const PAGES = ['Documents', 'Calendars', 'Robin', 'Kanban', 'Tasks', 'Workflow Builder', 'Diagnostics', 'JQL Search', 'Tools'];

async function open({ viewport = { width: 1360, height: 860 }, phone = false, query = '' } = {}) {
  const context = await browser.newContext({ viewport, reducedMotion: 'reduce', ...(phone ? { hasTouch: true, isMobile: true } : {}) });
  await context.addInitScript(() => { try { localStorage.setItem('whatsNewLastSeen', '99.0.0'); localStorage.setItem('expandedDocumentCategories', JSON.stringify(['General'])); if (localStorage.getItem('panelSide.aiChat') == null) localStorage.setItem('panelSide.aiChat', JSON.stringify('right')); } catch { /* no storage */ } });
  await context.route('**/api/**', (r) => r.fulfill({ status: 404, json: { error: 'no backend in this test' } }));
  await context.route('**/socket.io/**', (r) => r.abort());
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => { const m = String(e.message || e); if (!/Failed to fetch|\/api\/|Load failed|ResizeObserver/.test(m)) errors.push(m); });
  await page.goto(`${URL_}${query}`, { waitUntil: 'load' }); await sleep(1800);
  for (let i = 0; i < 6; i++) { const b = page.getByRole('button', { name: /^Got it!$/ }); if (await b.count()) { await b.first().click().catch(() => {}); break; } await sleep(250); }
  return { context, page, errors };
}
// (a page the short rail folded into its "..." menu - at 150% - is chosen there)
const goTo = async (page, label) => {
  const b = page.locator(`nav.w-16 button[aria-label="${label}"]`);
  if (await b.count()) await b.first().click();
  else { await page.locator('[data-testid="rail-more"]').click(); await sleep(250); await page.locator('[data-testid="rail-more-menu"] button', { hasText: label }).first().click(); }
  await page.mouse.move(700, 400); await sleep(1100);
};
const setAids = async (page, patch) => { await page.evaluate(async (p) => { (await import('/src/utils/readingAids.js')).saveReadingAids(p); }, patch); await sleep(500); };

/** The bar, the content column it is under, the sidebar and panels beside it. */
const measure = (page) => page.evaluate(() => {
  const round = (n) => Math.round(n * 10) / 10;
  const bars = Array.from(document.querySelectorAll('[data-testid="app-status-bar"]'));
  const bar = bars[0];
  if (!bar) return { bars: 0, corners: document.querySelectorAll('[data-testid="status-corner"]').length };
  const r = bar.getBoundingClientRect();
  const shell = bar.closest('.sc-content-shell');
  const c = shell ? shell.getBoundingClientRect() : null;
  const indicators = Array.from(document.querySelectorAll('[data-testid="connection-indicator"]'));
  if (!window.__indicator) window.__indicator = indicators[0];
  const rail = document.querySelector('nav.w-16');
  const sidebar = Array.from(document.querySelectorAll('[data-side="left"]')).find((el) => el.offsetParent !== null && el.getBoundingClientRect().width > 40) || null;
  const s = sidebar ? sidebar.getBoundingClientRect() : null;
  const xs = [0.1, 0.5, 0.9].map((f) => Math.round(r.left + r.width * f));
  const owner = (x, y) => { const el = document.elementFromPoint(x, y); return el ? (bar.contains(el) ? 'bar' : (sidebar && sidebar.contains(el) ? 'sidebar' : 'page')) : 'none'; };
  const vh = window.innerHeight;
  return {
    bars: bars.length, corners: document.querySelectorAll('[data-testid="status-corner"]').length,
    role: bar.getAttribute('role'), label: bar.getAttribute('aria-label'), position: getComputedStyle(bar).position, inShell: !!shell,
    left: round(r.left), right: round(r.right), top: round(r.top), bottom: round(r.bottom), height: Math.round(r.height), vh, vw: window.innerWidth,
    contentLeft: c ? round(c.left) : null, contentRight: c ? round(c.right) : null, contentBottom: c ? round(c.bottom) : null,
    railRight: rail && getComputedStyle(rail).display !== 'none' ? round(rail.getBoundingClientRect().right) : 0, railBottom: rail && getComputedStyle(rail).display !== 'none' ? round(rail.getBoundingClientRect().bottom) : vh,
    sidebar: s ? { right: round(s.right), bottom: round(s.bottom), under: owner(Math.round(s.left + s.width / 2), Math.round(r.top + r.height / 2)) } : null,
    indicators: indicators.length, indicatorInBar: indicators.length === 1 && bar.contains(indicators[0]), sameIndicator: window.__indicator === indicators[0],
    above: xs.map((x) => owner(x, r.top - 3)), on: xs.map((x) => owner(x, r.top + r.height / 2)),
    pageScroll: document.documentElement.scrollHeight - vh, pageScrollX: document.documentElement.scrollWidth - window.innerWidth,
    items: document.querySelector('[data-testid="status-bar-items"]')?.textContent || '', itemsHidden: document.querySelector('[data-testid="status-bar-items"]')?.hidden,
  };
});
const near = (a, b) => a != null && b != null && Math.abs(a - b) <= 1;
const sound = (s) => s.bars === 1 && s.corners === 0 && s.role === 'region' && s.label === 'Status bar' && s.position !== 'fixed' && s.inShell && s.indicators === 1 && s.indicatorInBar;
const underContent = (s) => near(s.left, s.contentLeft) && near(s.right, s.contentRight) && near(s.bottom, s.vh) && near(s.contentBottom, s.vh) && s.left >= s.railRight - 1 && near(s.railBottom, s.vh)
  && (!s.sidebar || (s.sidebar.right <= s.left + 1 && near(s.sidebar.bottom, s.vh) && s.sidebar.under === 'sidebar'));
const clear = (s) => s.above.every((o) => o === 'page') && s.on.every((o) => o === 'bar') && s.pageScroll <= 1 && s.pageScrollX <= 1;

try {
  // ---- every page, at 100% and 150% ----------------------------------------------------------------------
  {
    const { context, page, errors } = await open();
    await page.evaluate(async () => { const m = await import('/src/utils/documents.js'); await m.createDocument({ title: 'Sample note', content: '# Sample\n\ntext\n', category: 'General' }); });
    for (const scale of [100, 150]) {
      await setAids(page, { interfaceScale: scale });
      const heights = [];
      for (const label of PAGES) {
        await goTo(page, label);
        const s = await measure(page);
        heights.push(s.height);
        check(`${scale}% ${label}: one status bar in the page's flow with the one connection indicator in it; nothing in a corner`, sound(s), JSON.stringify(s));
        check(`${scale}% ${label}: the bar's edges are the content column's; the rail${s.sidebar ? ' and the sidebar' : ''} run the full height beside it`, underContent(s), JSON.stringify(s));
        check(`${scale}% ${label}: nothing overlaps - the page above the bar, the bar on its own row, no page scroll`, clear(s), JSON.stringify(s));
        check(`${scale}% ${label}: the indicator is the same element as on the first page (moved, not remounted)`, s.sameIndicator === true);
        if (label !== 'Documents') check(`${scale}% ${label}: no page items at the bar's left`, s.items.trim() === '', s.items);
      }
      check(`${scale}%: the bar has the same height on every page (${heights[0]}px)`, heights.every((h) => h === heights[0]), JSON.stringify(heights));
      if (scale === 150) check('at 150% the bar is taller than at 100% (it follows the Interface text size)', heights[0] > 28, String(heights[0]));
    }
    await setAids(page, { interfaceScale: 100 });

    // ---- panels and sidebars: the bar follows the content ---------------------------------------------------
    for (const label of ['Documents', 'Kanban', 'Tasks', 'Tools']) {
      await goTo(page, label);
      const base = await measure(page);
      // AI chat on the right (this test's setting), Quick Notes on the left: a panel on each side of the content
      await page.evaluate(() => window.dispatchEvent(new CustomEvent('toggleAIChatSidebar', { detail: { open: true } })));
      await sleep(900);
      const withRight = await measure(page);
      check(`${label}: a panel opened on the right - the bar's right edge moves in with the content (${base.right} -> ${withRight.right}) and stays the content's`, withRight.right < base.right - 100 && near(withRight.left, base.left) && underContent(withRight) && sound(withRight) && clear(withRight), JSON.stringify(withRight));
      await page.evaluate(() => window.dispatchEvent(new CustomEvent('toggleDraftSidebar', { detail: { open: true } })));
      await sleep(900);
      const withBoth = await measure(page);
      // (the panel that was open keeps its width when the second one opens: the bar's right edge stays - except on
      // Documents, where the panels and the page's sidebar all narrow for the editor's 480 px, so the edge may move out)
      check(`${label}: a second panel opened on the left - the bar's left edge moves in too (${base.left} -> ${withBoth.left}); both edges are the content's`, withBoth.left > base.left + 100 && (label === 'Documents' ? withBoth.right >= withRight.right - 1 : near(withBoth.right, withRight.right)) && near(withBoth.left, withBoth.contentLeft) && near(withBoth.right, withBoth.contentRight) && near(withBoth.bottom, withBoth.vh) && sound(withBoth) && clear(withBoth), JSON.stringify(withBoth));
      const beside = await page.evaluate(([l, r]) => { const bar = document.querySelector('[data-testid="app-status-bar"]'); const b = bar.getBoundingClientRect(); const y = Math.round(b.top + b.height / 2); const at = (x) => { const el = document.elementFromPoint(x, y); return !!el && !bar.contains(el) && !el.closest('.sc-content-shell'); }; return { right: at(Math.round(r + 40)), left: at(Math.round(l - 40)) }; }, [withBoth.left, withBoth.right]);
      check(`${label}: the panels run beside the bar down to the window's bottom (the bar is under neither)`, beside.left && beside.right, JSON.stringify(beside));
      await page.evaluate(() => { window.dispatchEvent(new CustomEvent('toggleAIChatSidebar', { detail: { open: false } })); window.dispatchEvent(new CustomEvent('toggleDraftSidebar', { detail: { open: false } })); });
      await sleep(800);
      let back = await measure(page);
      if (!near(back.right, base.right)) { await page.evaluate(() => window.dispatchEvent(new CustomEvent('toggleAIChatSidebar'))); await sleep(700); back = await measure(page); }
      if (!near(back.left, base.left)) { await page.evaluate(() => window.dispatchEvent(new CustomEvent('toggleDraftSidebar'))); await sleep(700); back = await measure(page); }
      check(`${label}: the panels closed - the bar's edges are back with the content's`, near(back.right, base.right) && near(back.left, base.left) && underContent(back), JSON.stringify(back));
      if (base.sidebar) {
        await page.evaluate(() => window.dispatchEvent(new CustomEvent('toggleInnerSidebar')));
        await sleep(700);
        const folded = await measure(page);
        check(`${label}: the page's sidebar folded away - the bar's left edge moves out with the content (${base.left} -> ${folded.left})`, folded.left < base.left - 100 && underContent(folded) && clear(folded), JSON.stringify(folded));
        await page.evaluate(() => window.dispatchEvent(new CustomEvent('toggleInnerSidebar')));
        await sleep(700);
        check(`${label}: the sidebar back - the bar's left edge returns`, near((await measure(page)).left, base.left));
      }
    }

    // ---- Documents: its items at the left; a dragged sidebar edge ---------------------------------------------
    await goTo(page, 'Documents');
    await page.locator('.sc-row', { hasText: 'Sample note' }).first().click().catch(() => {});
    await page.waitForSelector('.sc-editor-cm .cm-content', { timeout: 20000 });
    await page.locator('.sc-editor-cm .cm-content').click();
    await sleep(500);
    let s = await measure(page);
    check('Documents: the bar\'s left shows the editor\'s line (Ln, Col · Markdown · UTF-8)', /Ln \d+, Col \d+/.test(s.items) && /Markdown/.test(s.items) && /UTF-8/.test(s.items), s.items);
    check('Documents with a document open: the bar starts at the editor\'s left edge and the editor ends above it', underContent(s) && clear(s) && (await page.evaluate(() => { const e = document.querySelector('#editor-container').getBoundingClientRect(); const b = document.querySelector('[data-testid="app-status-bar"]').getBoundingClientRect(); return e.bottom <= b.top + 0.5 && Math.abs(e.left - b.left) <= 1 && Math.abs(e.right - b.right) <= 1; })), JSON.stringify(s));
    // drag the sidebar's edge 80px to the right: the content and the bar follow
    const edge = await page.evaluate(() => { const sb = Array.from(document.querySelectorAll('[data-side="left"]')).find((el) => el.offsetParent !== null); const r = sb.getBoundingClientRect(); return { x: r.right, y: r.top + 200 }; });
    await page.mouse.move(edge.x - 1, edge.y); await page.mouse.down(); await page.mouse.move(edge.x + 40, edge.y, { steps: 4 }); await page.mouse.move(edge.x + 80, edge.y, { steps: 4 }); await page.mouse.up();
    await sleep(500);
    const dragged = await measure(page);
    check(`Documents: the sidebar dragged wider - the bar's left edge follows the content (${s.left} -> ${dragged.left})`, dragged.left > s.left + 40 && underContent(dragged) && clear(dragged), JSON.stringify(dragged));
    await goTo(page, 'Tasks');
    check('leaving Documents takes its items out of the bar', ((await measure(page)).items || '').trim() === '');

    // ---- Kanban and Diagnostics: scrolling areas and frames end above the bar ---------------------------------
    await goTo(page, 'Kanban');
    const created = await page.evaluate(() => { const b = Array.from(document.querySelectorAll('button')).find((el) => /^(Create Board|New Board)$/.test(el.textContent.trim()) && el.offsetParent); if (!b) return false; b.click(); return true; });
    await sleep(1200);
    const lowAreas = () => page.evaluate(() => {
      const bar = document.querySelector('[data-testid="app-status-bar"]'); const top = bar.getBoundingClientRect().top; const shell = bar.closest('.sc-content-shell');
      const scrollers = Array.from(shell.querySelectorAll('*')).filter((el) => { const cs = getComputedStyle(el); return /(auto|scroll)/.test(cs.overflowY + cs.overflowX) && el.clientHeight > 80 && !bar.contains(el); });
      const frames = Array.from(shell.querySelectorAll('iframe'));
      return { scrollers: scrollers.length, below: scrollers.filter((el) => el.getBoundingClientRect().bottom > top + 0.5).length, frames: frames.length, framesBelow: frames.filter((f) => f.getBoundingClientRect().bottom > top + 0.5).length };
    });
    const kanban = await lowAreas();
    check(`Kanban${created ? ' (a board open)' : ''}: every scrolling area of the content ends above the bar`, kanban.below === 0 && clear(await measure(page)), JSON.stringify(kanban));
    await goTo(page, 'Diagnostics');
    const diag = await lowAreas();
    check('Diagnostics: its scrolling areas and frames end above the bar', diag.below === 0 && diag.framesBelow === 0 && clear(await measure(page)), JSON.stringify(diag));

    // ---- a dialog owns the window: it opens over the bar ------------------------------------------------------
    await page.evaluate(async () => { (await import('/src/utils/openSettings.js')).openAppSettings('general'); });
    await sleep(900);
    const dialog = await page.evaluate(() => { const bar = document.querySelector('[data-testid="app-status-bar"]'); const r = bar.getBoundingClientRect(); const el = document.elementFromPoint(r.left + 40, r.top + r.height / 2); const d = document.querySelector('[role="dialog"]'); return { open: !!d, over: !!el && !bar.contains(el) }; });
    check('the Settings dialog opens over the bar (its backdrop covers it)', dialog.open && dialog.over, JSON.stringify(dialog));
    await page.keyboard.press('Escape'); await sleep(500);
    await page.evaluate(() => { const b = Array.from(document.querySelectorAll('button')).find((el) => /^(Cancel|Close)$/.test(el.textContent.trim()) && el.closest('[role="dialog"]')); if (b) b.click(); });
    await sleep(400);

    // ---- zen: the same bar, whole, under the content; zen is an item of it ------------------------------------------
    await goTo(page, 'Documents');
    const beforeZen = await measure(page);
    await page.evaluate(async () => { (await import('/src/utils/readingAids.js')).zenMode.set(true); });
    await sleep(700);
    s = await measure(page);
    const zen = await page.evaluate(() => { const bar = document.querySelector('[data-testid="app-status-bar"]'); const badge = document.querySelector('[data-testid="zen-badge"]'); const indicators = bar.querySelector('[data-testid="status-bar-indicators"]'); const connection = bar.querySelector('[data-testid="connection-indicator"]'); return { zen: bar.dataset.zen, badgeInBar: !!badge && bar.contains(badge), badgeTitle: badge?.getAttribute('title') || '', badgeText: badge ? badge.textContent.trim() : '', badgeName: badge?.getAttribute('aria-label') || '', besideConnection: !!badge && !!connection && indicators.contains(badge) && badge.nextElementSibling === connection, zenElsewhere: Array.from(document.querySelectorAll('[data-testid="zen-badge"], .sc-zen-item')).filter((el) => !bar.contains(el)).length, otherBars: Array.from(document.querySelectorAll('[data-testid="status-corner"], [data-testid="zen-bar"], .sc-status-bar')).filter((el) => el !== bar).length, debug: !!bar.querySelector('[aria-label="Debug status bar"]'), rail: (() => { const n = document.querySelector('nav.w-16'); return n ? getComputedStyle(n).display : 'missing'; })() }; });
    check('zen: the ONE status bar stays whole under the content - the page\'s items (the line, the language) are still in it - and the rail is gone', sound(s) && zen.zen === 'true' && s.itemsHidden === false && /Ln \d+, Col \d+/.test(s.items) && s.items === beforeZen.items && zen.rail === 'none', JSON.stringify({ zen, s }));
    check('zen: zen is an item of that bar, on the right beside the connection indicator: "Zen · Esc to leave", named with the chords', zen.badgeInBar && zen.besideConnection && zen.badgeText === 'Zen · Esc to leave' && /Zen mode: Esc/.test(zen.badgeTitle) && zen.badgeName === zen.badgeTitle, JSON.stringify(zen));
    check('zen: there is no other zen bar, strip or floating label', zen.zenElsewhere === 0 && zen.otherBars === 0 && s.bars === 1 && s.corners === 0, JSON.stringify({ zen, bars: s.bars, corners: s.corners }));
    check('zen: no jump - the bar is as tall as it was, at the same place of the window', s.height === beforeZen.height && near(s.bottom, beforeZen.bottom) && near(s.top, beforeZen.top), JSON.stringify({ before: [beforeZen.top, beforeZen.height], zen: [s.top, s.height] }));
    check('zen: the bar\'s edges are still the content\'s and the page ends above it', near(s.left, s.contentLeft) && near(s.right, s.contentRight) && near(s.bottom, s.vh) && s.above.every((o) => o === 'page') && s.pageScroll <= 1, JSON.stringify(s));
    await page.locator('[data-testid="zen-badge"]').click();
    await sleep(600);
    s = await measure(page);
    check('a click on the Zen item leaves zen; the bar is as it was, with the page items and without the item', (await page.locator('[data-testid="zen-badge"]').count()) === 0 && (await page.evaluate(async () => (await import('/src/utils/readingAids.js')).zenMode.on)) === false && s.itemsHidden === false && sound(s) && s.sameIndicator === true, JSON.stringify(s));
    check('no page errors on the desktop pages', errors.length === 0, errors.join(' | '));
    await context.close();
  }

  // ---- standalone windows --------------------------------------------------------------------------------------
  for (const name of ['tools', 'kanban']) {
    const { context, page, errors } = await open({ query: `?standalone=${name}` });
    const s = await measure(page);
    check(`standalone ${name}: the same status bar, one connection indicator, nothing in a corner`, sound(s), JSON.stringify(s));
    check(`standalone ${name}: the bar is under the content column and nothing overlaps`, underContent(s) && clear(s), JSON.stringify(s));
    check(`standalone ${name}: no page errors`, errors.length === 0, errors.join(' | '));
    await context.close();
  }

  // ---- the phone layout: no bar; the indicator above the navigation bar ------------------------------------------
  {
    const { context, page, errors } = await open({ viewport: { width: 390, height: 844 }, phone: true });
    const phone = await page.evaluate(() => {
      const nav = document.querySelector('[data-testid="mobile-bottom-nav"]'); const corner = document.querySelector('[data-testid="status-corner"]'); const icon = document.querySelector('[data-testid="connection-indicator"]');
      const n = nav.getBoundingClientRect(); const i = icon.getBoundingClientRect();
      return { mobile: document.documentElement.dataset.mobile, bars: document.querySelectorAll('[data-testid="app-status-bar"]').length, corner: !!corner && corner.contains(icon), indicators: document.querySelectorAll('[data-testid="connection-indicator"]').length, aboveNav: i.bottom <= n.top + 0.5, inside: i.right <= window.innerWidth && i.left >= 0, placeHeights: Array.from(document.querySelectorAll('[data-testid="status-bar-place"]')).map((p) => Math.round(p.getBoundingClientRect().height)), navBottom: Math.round(n.bottom), vh: window.innerHeight };
    });
    check('phone: no status bar; the one indicator sits right above the bottom navigation bar (where the phone\'s chrome shows it), not over it', phone.mobile === 'true' && phone.bars === 0 && phone.corner && phone.indicators === 1 && phone.aboveNav && phone.inside, JSON.stringify(phone));
    check('phone: the layout reserves nothing for a bar (its place is empty) and the navigation bar is at the bottom edge', phone.placeHeights.every((h) => h === 0) && Math.abs(phone.navBottom - phone.vh) <= 1, JSON.stringify(phone));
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
