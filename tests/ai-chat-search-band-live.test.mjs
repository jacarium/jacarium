#!/usr/bin/env node
/**
 * Robin's conversation search is a solid band of its own (Playwright against
 * the Vite dev server, no backend).
 *
 * "Search conversations..." on the AI Chat page (src/components/AIChatPage.jsx)
 * used to be a pill laid over the list: sticky inside the scroll region on a
 * transparent wrapper, with a floating shadow, so conversation titles scrolled
 * visibly behind and around it. It is now the shared SidebarSearch
 * (src/components/common/sidebar/SidebarSearch.jsx), the same component as
 * the Tools sidebar's search and the Workflows page's node library filter
 * (tests/tools-sidebar-search-band-live.test.mjs).
 *
 * What this test proves, in every built-in theme (light, the two darks, the
 * four gradient themes), on a profile seeded with placeholder conversations:
 *   - the band sits between the header and the list: header, band and list
 *     are siblings stacked without overlap, the band outside the scroll
 *     region;
 *   - the band is solid: an opaque background, the sidebar's own, with the
 *     header's divider above and its own divider below in the same colour;
 *   - the list is the scroll region: scrolled half way and to its end the
 *     band has not moved, no conversation is painted over the band, and
 *     every row the user can see starts below it;
 *   - the field works: typing filters by title (any case), a query without
 *     a match says so, the clear button and Escape empty it; picking a
 *     conversation still works under the band;
 *   - it matches Tools: the same band and field metrics as "Search tools...".
 *
 * Needs playwright-core with Chromium. Port CHAT_SEARCH_BAND_TEST_PORT (5249).
 * CHAT_SEARCH_BAND_SHOTS_DIR (optional): a folder for one screenshot of the
 * sidebar per theme, the list scrolled.
 * Run: node tests/ai-chat-search-band-live.test.mjs
 * Exit code 0 = all checks passed (or skipped: no browser), 1 = failure.
 */
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { reapOnExit } from './helpers/reap.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const req = createRequire(path.join(REPO, 'package.json'));
const PORT = Number(process.env.CHAT_SEARCH_BAND_TEST_PORT || 5249);
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail ? ' | ' + String(detail).slice(0, 900) : ''}`); if (!ok) failed++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
if (process.env.SKIP_BROWSER_TESTS) { console.log('SKIP: SKIP_BROWSER_TESTS is set'); process.exit(0); }
let pw;
try { pw = req('playwright-core'); } catch { console.log('SKIP: playwright-core is not installed'); process.exit(0); }
const portFree = (port) => new Promise((resolve) => { const s = createServer(); s.once('error', () => resolve(false)); s.listen(port, '127.0.0.1', () => s.close(() => resolve(true))); });
if (!(await portFree(PORT))) { console.log(`SKIP: port ${PORT} is busy (CHAT_SEARCH_BAND_TEST_PORT)`); process.exit(0); }
let browser;
try { browser = await pw.chromium.launch(); } catch (e) { console.log(`SKIP: Chromium could not start (${String(e.message).split('\n')[0]})`); process.exit(0); }
const vite = reapOnExit(spawn(process.execPath, [path.join(REPO, 'node_modules', 'vite', 'bin', 'vite.js'), '--port', String(PORT), '--strictPort'], { cwd: REPO, stdio: 'ignore' }));
const URL_ = `http://localhost:${PORT}/`;
let ready = false;
for (let i = 0; i < 240 && !ready; i++) { try { ready = (await fetch(URL_)).ok; } catch { await sleep(250); } }
const stop = async () => { try { await browser.close(); } catch { /* gone */ } try { vite.kill('SIGTERM'); } catch { /* gone */ } };
if (!ready) { console.log('SKIP: the Vite dev server did not come up'); await stop(); process.exit(0); }

const THEMES = ['light', 'dark', 'dark-neutral', 'gradient-blue-purple', 'gradient-green-blue', 'gradient-orange-red', 'gradient-pink-purple'];
const BAND = '[data-testid="ai-chat-conversation-search-band"]';
const INPUT = '[data-testid="ai-chat-conversation-search"]';
const LIST = '[data-testid="ai-chat-conversation-list"]';
const ROWS = '[data-drawer-pick="true"]';
const CHAT = { band: BAND, input: INPUT, list: LIST, rows: ROWS };
const TOOLS = { band: '[data-testid="tools-sidebar-search-band"]', input: '[data-testid="tools-sidebar-search"]', list: '[data-testid="tools-sidebar-list"]', rows: 'button, .sc-row' };

// placeholder conversations only: 40 of them, three with "Alpha" in the title
const CONVERSATIONS = Array.from({ length: 40 }, (_, i) => {
  const n = String(i + 1).padStart(2, '0');
  return { id: `00000000-0000-4000-8000-0000000000${n}`, name: [5, 17, 33].includes(i + 1) ? `Sample Alpha topic ${n}` : `Placeholder conversation ${n}`, messages: [], createdAt: '2026-01-01T00:00:00.000Z', settings: {} };
});

// what the band, the field and the list look like and where they are
const snapshot = (sel) => sel.page.evaluate(({ band: bandSel, input: inputSel, list: listSel, rows: rowSel }) => {
  const band = document.querySelector(bandSel), input = document.querySelector(inputSel), list = document.querySelector(listSel);
  if (!band || !input || !list) return null;
  const box = (el) => { const r = el.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, height: r.height, width: r.width }; };
  const alpha = (c) => { const m = /rgba?\(([^)]+)\)/.exec(c); if (!m) return c.includes('/') ? parseFloat(c.split('/')[1]) : 1; const p = m[1].split(/[,/]/).map((x) => x.trim()); return p.length > 3 ? parseFloat(p[3]) : 1; };
  const header = band.previousElementSibling, sidebar = band.parentElement;
  const bcs = getComputedStyle(band), ics = getComputedStyle(input), lcs = getComputedStyle(list), hcs = header ? getComputedStyle(header) : null;
  // the topmost element at points across the band: each must belong to the band
  const b = box(band);
  const pts = []; for (const fx of [0.05, 0.3, 0.5, 0.7, 0.95]) for (const fy of [0.15, 0.5, 0.85]) pts.push([b.left + b.width * fx, b.top + b.height * fy]);
  const foreign = pts.map(([x, y]) => document.elementFromPoint(x, y)).filter((el) => !el || !band.contains(el)).map((el) => (el ? el.tagName + '.' + String(el.className).slice(0, 60) : 'none'));
  // rows of the list that are (partly) visible in its scroll port
  const l = box(list);
  const rows = Array.from(list.querySelectorAll(rowSel)).map(box).filter((r) => r.height > 0 && r.bottom > l.top && r.top < l.bottom);
  return {
    band: b, input: box(input), list: l, header: header ? box(header) : null, sidebar: box(sidebar),
    bandInsideList: list.contains(band), listIsNextSibling: band.nextElementSibling === list, headerText: header ? (header.textContent || '').trim() : null,
    bandBg: bcs.backgroundColor, bandBgAlpha: alpha(bcs.backgroundColor), sidebarBg: getComputedStyle(sidebar).backgroundColor,
    bandPosition: bcs.position, bandPointerEvents: bcs.pointerEvents, bandFlexShrink: bcs.flexShrink,
    bandBorderBottom: `${bcs.borderBottomWidth} ${bcs.borderBottomStyle} ${bcs.borderBottomColor}`,
    headerBorderBottom: hcs ? `${hcs.borderBottomWidth} ${hcs.borderBottomStyle} ${hcs.borderBottomColor}` : null,
    bandPadding: `${bcs.paddingTop} ${bcs.paddingRight} ${bcs.paddingBottom} ${bcs.paddingLeft}`,
    inputBg: ics.backgroundColor, inputBgAlpha: alpha(ics.backgroundColor), inputRadius: ics.borderTopLeftRadius, inputFontSize: ics.fontSize, inputShadow: ics.boxShadow,
    inputPadding: `${ics.paddingTop} ${ics.paddingRight} ${ics.paddingBottom} ${ics.paddingLeft}`, inputHeight: Math.round(input.getBoundingClientRect().height),
    listOverflowY: lcs.overflowY, scrollTop: list.scrollTop, scrollHeight: list.scrollHeight, clientHeight: list.clientHeight,
    foreign, visibleRows: rows.length, rowsAboveListTop: rows.filter((r) => r.top < l.top - 0.5).length, minVisibleRowTop: rows.length ? Math.min(...rows.map((r) => Math.max(r.top, l.top))) : null,
  };
}, { band: sel.band, input: sel.input, list: sel.list, rows: sel.rows });
const near = (a, b, tol = 1) => Math.abs(a - b) <= tol;
const metrics = (s) => ({ bandBg: s.bandBg, bandBorderBottom: s.bandBorderBottom, bandPadding: s.bandPadding, bandHeight: Math.round(s.band.height), inputBg: s.inputBg, inputRadius: s.inputRadius, inputFontSize: s.inputFontSize, inputPadding: s.inputPadding, inputHeight: s.inputHeight, inputShadow: s.inputShadow });
let compared = 0;

try {
  for (const theme of THEMES) {
    const context = await browser.newContext({ viewport: { width: 1360, height: 560 }, reducedMotion: 'reduce', colorScheme: theme === 'light' ? 'light' : 'dark' });
    await context.addInitScript(({ theme, conversations }) => { try { localStorage.setItem('whatsNewLastSeen', '99.0.0'); localStorage.setItem('app-theme', theme); if (!localStorage.getItem('aiChatPageConversations')) { localStorage.setItem('aiChatPageConversations', JSON.stringify(conversations)); localStorage.setItem('aiChatPageCurrentConversation', conversations[0].id); } } catch { /* storage */ } }, { theme, conversations: CONVERSATIONS });
    await context.route('**/api/**', (r) => r.fulfill({ status: 404, json: { error: 'no backend in this test' } }));
    await context.route('**/socket.io/**', (r) => r.abort());
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => { const m = String(e.message || e); if (!/Failed to fetch|\/api\//.test(m)) errors.push(m); });
    const domClick = (locator) => locator.first().evaluate((el) => el.click());
    const goTo = async (label) => { const b = page.locator(`nav.w-16 button[aria-label="${label}"]`); if (await b.count()) { await domClick(b); } else { await domClick(page.locator('[data-testid="rail-more"]')); await sleep(250); await domClick(page.locator('[data-testid="rail-more-menu"] button', { hasText: label })); } await page.mouse.move(700, 300); await sleep(700); };
    await page.goto(URL_, { waitUntil: 'load' }); await sleep(1500);
    for (let i = 0; i < 6; i++) { const b = page.getByRole('button', { name: /^Got it!$/ }); if (await b.count()) { await b.first().click().catch(() => {}); break; } await sleep(300); }
    await goTo('Robin');
    await page.locator(INPUT).waitFor({ timeout: 10000 }).catch(() => {});
    const sel = { page, ...CHAT };
    let s = await snapshot(sel);
    check(`${theme}: Robin's sidebar has its search band, field and list`, !!s);
    if (!s) { check(`${theme}: no page errors`, errors.length === 0, errors.join(' | ')); await context.close(); continue; }
    const rowCount = () => page.locator(`${LIST} ${ROWS}`).count();
    check(`${theme}: the seeded placeholder conversations are listed`, (await rowCount()) === CONVERSATIONS.length, String(await rowCount()));

    // ---- structure: header, band, list stacked; the band outside the scroll region
    check(`${theme}: the band is a sibling between the ROBIN header and the list, not inside the scroll region`, !s.bandInsideList && s.listIsNextSibling && /^robin$/i.test(s.headerText), JSON.stringify(s));
    check(`${theme}: header, band and list are stacked edge to edge without overlap, each the sidebar's width`, s.header && near(s.header.bottom, s.band.top) && near(s.band.bottom, s.list.top) && near(s.band.width, s.list.width) && near(s.band.width, s.header.width), JSON.stringify({ header: s.header, band: s.band, list: s.list }));
    check(`${theme}: the band is in the normal flow (not sticky, takes clicks, keeps its height)`, s.bandPosition === 'static' && s.bandPointerEvents !== 'none' && s.bandFlexShrink === '0', JSON.stringify({ p: s.bandPosition, pe: s.bandPointerEvents, fs: s.bandFlexShrink }));
    check(`${theme}: the list ends at the sidebar's bottom edge (it does not grow past it)`, near(s.list.bottom, s.sidebar.bottom), JSON.stringify({ list: s.list, sidebar: s.sidebar }));

    // ---- solid: an opaque background, the sidebar's; a divider above (the header's) and below, the same line
    check(`${theme}: the band's background is opaque and is the sidebar's surface colour`, s.bandBgAlpha === 1 && s.bandBg === s.sidebarBg, JSON.stringify({ band: s.bandBg, sidebar: s.sidebarBg }));
    check(`${theme}: a 1px divider above (the header's) and below (the band's), the same colour`, /^1px solid /.test(s.bandBorderBottom) && s.bandBorderBottom === s.headerBorderBottom, JSON.stringify({ band: s.bandBorderBottom, header: s.headerBorderBottom }));
    check(`${theme}: the field is the squared sidebar field (opaque, no pill radius, no floating shadow)`, s.inputBgAlpha === 1 && parseFloat(s.inputRadius) < 9 && s.inputShadow === 'none', JSON.stringify({ bg: s.inputBg, r: s.inputRadius, sh: s.inputShadow }));
    check(`${theme}: the field keeps its placeholder and has an accessible name`, (await page.locator(INPUT).getAttribute('placeholder')) === 'Search conversations...' && (await page.locator(INPUT).getAttribute('aria-label')) === 'Search conversations');

    // ---- the list scrolls under the band, nothing shows through
    check(`${theme}: the list is the scroll region and has more rows than fit`, s.listOverflowY === 'auto' && s.scrollHeight > s.clientHeight + 40, JSON.stringify({ o: s.listOverflowY, sh: s.scrollHeight, ch: s.clientHeight }));
    check(`${theme}: at the top, every point of the band shows the band (no row over it) and the first row starts below it`, s.foreign.length === 0 && s.visibleRows > 0 && s.minVisibleRowTop >= s.band.bottom - 0.5, JSON.stringify({ foreign: s.foreign, min: s.minVisibleRowTop, band: s.band }));
    const before = s;
    await page.evaluate((listSel) => { const l = document.querySelector(listSel); l.scrollTop = Math.round((l.scrollHeight - l.clientHeight) / 2) + 7; }, LIST); await sleep(250);
    s = await snapshot(sel);
    check(`${theme}: scrolled half way (rows cut by the list's top edge): the band has not moved and still shows only itself`, s.scrollTop > 0 && s.rowsAboveListTop > 0 && near(s.band.top, before.band.top, 0.5) && near(s.band.bottom, before.band.bottom, 0.5) && s.foreign.length === 0 && near(s.list.top, s.band.bottom), JSON.stringify({ st: s.scrollTop, cut: s.rowsAboveListTop, band: s.band, before: before.band, foreign: s.foreign }));
    if (process.env.CHAT_SEARCH_BAND_SHOTS_DIR) await page.screenshot({ path: path.join(process.env.CHAT_SEARCH_BAND_SHOTS_DIR, `chat-${theme}.png`), clip: { x: 0, y: 0, width: 420, height: 400 } });
    await page.evaluate((listSel) => { const l = document.querySelector(listSel); l.scrollTop = l.scrollHeight; }, LIST); await sleep(250);
    s = await snapshot(sel);
    check(`${theme}: scrolled to the end: the band still in place, the field where it was`, s.scrollTop > 0 && near(s.band.top, before.band.top, 0.5) && near(s.input.top, before.input.top, 0.5) && s.foreign.length === 0, JSON.stringify({ band: s.band, input: s.input, before: before.input }));
    await page.evaluate((listSel) => { document.querySelector(listSel).scrollTop = 0; }, LIST);

    if (theme === 'light' || theme === 'dark') {
      // ---- the field works: typing filters, the clear button and Escape empty it
      const all = await rowCount();
      await page.locator(INPUT).fill('ALPHA'); await sleep(300);
      const names = await page.locator(`${LIST} ${ROWS} h3`).allTextContents();
      check(`${theme}: typing "ALPHA" narrows the list to the conversations with it in the title (any case)`, names.length === 3 && names.every((n) => /alpha/i.test(n)), JSON.stringify({ all, names }));
      const clear = page.locator(`${BAND} button[aria-label="Clear search"]`);
      const geo = await page.evaluate(({ bandSel, inputSel }) => { const i = document.querySelector(inputSel).getBoundingClientRect(); const within = (el) => { if (!el) return null; const b = el.getBoundingClientRect(); return b.left >= i.left && b.right <= i.right && b.top >= i.top && b.bottom <= i.bottom; }; const band = document.querySelector(bandSel); return { icon: within(band.querySelector('svg')), clear: within(band.querySelector('button')) }; }, { bandSel: BAND, inputSel: INPUT });
      check(`${theme}: with text, the magnifier and the clear button are inside the field`, (await clear.count()) === 1 && geo.icon === true && geo.clear === true, JSON.stringify(geo));
      // picking a conversation from the filtered list still works
      await page.locator(`${LIST} ${ROWS}`, { hasText: 'Sample Alpha topic 17' }).click(); await sleep(250);
      check(`${theme}: a conversation picked from the filtered list becomes the current one`, (await page.locator('h2', { hasText: /^Sample Alpha topic 17$/ }).count()) === 1 && (await page.evaluate(() => localStorage.getItem('aiChatPageCurrentConversation'))) === CONVERSATIONS[16].id);
      await clear.click(); await sleep(250);
      check(`${theme}: the clear button empties the field, goes away, and the list is back`, (await page.locator(INPUT).inputValue()) === '' && (await clear.count()) === 0 && (await rowCount()) === all, String(await rowCount()));
      await page.locator(INPUT).fill('zzz-no-such-conversation'); await sleep(250);
      check(`${theme}: a query with no match says so, under the band`, (await rowCount()) === 0 && (await page.locator(LIST, { hasText: 'No conversations match your search' }).count()) === 1);
      await page.locator(INPUT).press('Escape'); await sleep(250);
      check(`${theme}: Escape empties the field and the list is back`, (await page.locator(INPUT).inputValue()) === '' && (await rowCount()) === all);
      s = await snapshot(sel);
      const m = metrics(s);

      // ---- the Tools sidebar's search is the same component: the same band and field
      await goTo('Tools');
      const tools = await snapshot({ page, ...TOOLS });
      check(`${theme}: the Tools page shows its search band`, !!tools);
      if (tools) {
        const tm = metrics(tools);
        check(`${theme}: "Search conversations..." and "Search tools..." have the same band and field (colours, divider, padding, heights, radius, font size)`, JSON.stringify(tm) === JSON.stringify(m), JSON.stringify({ chat: m, tools: tm }));
        compared++;
      }
    }
    check(`${theme}: no page errors`, errors.length === 0, errors.join(' | '));
    await context.close();
  }
  check('the band was compared with the Tools band in the light and the dark theme', compared === 2, String(compared));
} catch (e) {
  check('the test ran to its end', false, e && e.stack ? e.stack : String(e));
} finally {
  await stop();
}
console.log(failed ? `\n${failed} check(s) FAILED` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
