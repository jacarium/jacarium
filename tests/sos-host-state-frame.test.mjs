#!/usr/bin/env node
/*
 * Four pages of a sosreport in the real Diagnostics frame: System > Package Changes, System > Subscription & Repos,
 * Kernel > Kdump and Disk > Multipath.
 *
 * Static: each tab is registered in its group with an icon the sidebar maps; each template is on the shared pieces
 * (findings strip, card title, filter bar, key/value grid, code block, badges, the shared sort and pager) with no
 * style, colour or markup built from strings of its own.
 *
 * Browser (the app in Vite, playwright-core, the mock sosreport rendered through Flask), dark and light, a block per
 * tab: the sidebar lists the tab in its group; the Findings strip shows what the mock plants; the page's cards and
 * tables show the facts; the search and the page's own filter narrow the table; no horizontal overflow at 1360 and
 * 420. Over the quiet report nothing is BAD or WARN and multipath reads "not in use" with the strip alone. Over a
 * report that holds nothing each page is the Findings strip alone, at Info level.
 *
 * Nothing here copies to the clipboard, and the only processes started are this test's own Vite and Chromium.
 *
 *   node tests/sos-host-state-frame.test.mjs    env: SMOKE_PORT, HOST_STATE_OUT (screenshots), SKIP_BROWSER_TESTS=1 (static only)
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const req = createRequire(path.join(REPO, 'package.json'));
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail ? ' | ' + String(detail).slice(0, 1500) : ''}`); if (!ok) failed += 1; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const read = (p) => fs.readFileSync(path.join(REPO, p), 'utf8');

// the tabs: key, group, label, the sidebar entry before it, the icon, the area of its screenshots, the shared pieces of its template
const TABS = [
  { key: 'packages', group: 'System', label: 'Package Changes', after: 'Scheduled Jobs', icon: 'fas fa-cubes', area: 'packages', pieces: ['ui.card_title(', 'ui.kv(', 'ui.filter_bar(', 'ui.search(', 'ui.rows(', 'ui.badge(', 'window.diagPager.paged'] },
  { key: 'subscription', group: 'System', label: 'Subscription & Repos', after: 'Command Line', icon: 'fas fa-certificate', area: 'subscription', pieces: ['ui.card_title(', 'ui.kv(', 'ui.filter_bar(', 'ui.search(', 'ui.check(', 'ui.badge(', 'ui.fold(', 'ui.code(', 'diagPager.status(', 'diagTables.sortable('] },
  { key: 'kernel_kdump', group: 'Kernel', label: 'Kdump', after: 'OOM Killer', icon: 'fas fa-box-archive', area: 'kdump', pieces: ['ui.card_title(', 'ui.kv(', 'ui.badge(', 'ui.fold(', 'ui.code(', 'ui.open_tab('] },
  { key: 'disk_multipath', group: 'Disk', label: 'Multipath', after: 'Disk Usage', icon: 'fas fa-route', area: 'multipath', pieces: ['ui.card_title(', 'ui.filter_bar(', 'ui.search(', 'ui.check(', 'ui.badge(', 'ui.fold(', 'ui.code(', 'diagPager.status(', 'diagTables.sortable('] },
];

// ---------------------------------------------------------------------------
// Static
// ---------------------------------------------------------------------------
{
  const registry = read('backend/log_viewer.py');
  const jsx = read('src/components/DiagnosticsPage.jsx');
  for (const t of TABS) {
    const module = t.key;
    const icon = (new RegExp(`'${t.key}': \\{\\s*'module': 'parsers\\.sosreport\\.${module}',\\s*'icon': '(fa[srb] fa-[a-z0-9-]+)',\\s*'label': '${t.label.replace('&', '&')}'`).exec(registry) || [])[1];
    check(`${t.group} > ${t.label} is registered on its own parser with an icon the sidebar maps`, icon === t.icon && jsx.includes(`'${icon}':`), String(icon));
    const tpl = read(`backend/templates/tabs/sosreport_${t.key}.html`);
    check(`${t.label}: the template is on the shared pieces (${t.pieces.length} of them, the findings strip first) with no style, colour, Font Awesome or markup built from strings`,
      tpl.includes('ui.findings(') && t.pieces.every((s) => tpl.includes(s)) && !/<style|style="|#[0-9a-fA-F]{6}\b|innerHTML|\bfa[srb]? fa-|\|\s*safe/.test(tpl), t.pieces.filter((s) => !tpl.includes(s)).join());
    check(`${t.label}: the parser carries no markup`, !/<(div|span|table|button)\b/.test(read(`backend/parsers/sosreport/${t.key}.py`)));
  }
}
if (process.env.SKIP_BROWSER_TESTS) { console.log(failed ? `\n${failed} check(s) failed` : '\nAll static checks passed (browser part skipped)'); process.exit(failed ? 1 : 0); }
let pw; try { pw = req('playwright-core'); } catch { console.log('SKIP: playwright-core is not installed'); process.exit(failed ? 1 : 0); }
const PYTHON = path.join(REPO, 'backend', 'venv', 'bin', 'python');
if (!fs.existsSync(PYTHON)) { console.log('SKIP: backend/venv missing - cannot render the tabs'); process.exit(failed ? 1 : 0); }


// ---------------------------------------------------------------------------
// The fixture: the mock sosreports (planted, quiet) rendered through Flask; beside them a report that holds nothing
// ---------------------------------------------------------------------------
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'sos-host-state-frame-'));
const gen = spawnSync(PYTHON, [path.join(REPO, 'tests', 'fixtures', 'diagnostics-mock', 'generate.py'), '--out', work, '--no-archives'], { encoding: 'utf8' });
if (gen.status !== 0) { console.log('SKIP: could not build the synthetic diagnostics fixtures: ' + (gen.stderr || '').slice(0, 200)); process.exit(failed ? 1 : 0); }
const NAME = 'sosreport-web-01-2026-10-13-abcdef';
const QUIET = 'sosreport-web-03-2026-10-13-nothing';
const KEYS = TABS.map((t) => t.key);
const render = (fixture, out, keys) => spawnSync(PYTHON, [path.join(REPO, 'tests', 'helpers', 'diagnostics-render.py'), '--out', out, '--fixture', fixture, '--tabs', ...keys], { encoding: 'utf8' });
const BARE = path.join(work, 'bare', NAME);
fs.mkdirSync(path.join(BARE, 'sos_commands'), { recursive: true });
fs.writeFileSync(path.join(BARE, 'version.txt'), 'sosreport: 4.7.0\n');
const pagesOf = (label, fixture, dir) => {
  const ren = render(fixture, path.join(work, dir), KEYS);
  check(`the four pages render through Flask over ${label}`, ren.status === 0, (ren.stderr || '').slice(-400));
  return ren.status === 0 ? Object.fromEntries(KEYS.map((k) => [k, fs.readFileSync(path.join(work, dir, `${k}.html`), 'utf8')])) : null;
};
const html = pagesOf('the mock sosreport', path.join(work, NAME), 'html');
const quietHtml = pagesOf('the quiet sosreport', path.join(work, QUIET), 'html-quiet');
const bareHtml = pagesOf('a report that holds nothing', BARE, 'html-bare');
if (!html || !quietHtml || !bareHtml) { console.log(`\n${failed} check(s) failed`); process.exit(1); }
const report = { name: NAME, path: '/tmp/sos-host-state-frame/' + NAME, type: 'sosreport', modified: 1760000000, tabs: JSON.parse(fs.readFileSync(path.join(work, 'html', 'tabs.json'), 'utf8')) };

const PORT = Number(process.env.SMOKE_PORT || 5419);
const OUT = process.env.HOST_STATE_OUT || '';   // screenshots when set
if (OUT) fs.mkdirSync(OUT, { recursive: true });
const vite = spawn(process.execPath, [path.join(REPO, 'node_modules', 'vite', 'bin', 'vite.js'), '--port', String(PORT), '--strictPort'], { cwd: REPO, stdio: 'ignore' });
const BASE = `http://localhost:${PORT}`;
let ready = false;
for (let i = 0; i < 240 && !ready; i++) { try { ready = (await fetch(BASE + '/')).ok; } catch { await sleep(250); } }
if (!ready) { vite.kill(); console.log('SKIP: Vite did not start'); process.exit(failed ? 1 : 0); }
let browser;
try { browser = await pw.chromium.launch(); } catch (e) { vite.kill(); console.log('SKIP: no Chromium for playwright-core: ' + e.message.slice(0, 100)); process.exit(failed ? 1 : 0); }
const stop = async () => { try { await browser.close(); } catch { /* gone */ } try { vite.kill('SIGTERM'); } catch { /* gone */ } try { fs.rmSync(work, { recursive: true, force: true }); } catch { /* left for the OS */ } };

async function open(theme, pages) {
  const context = await browser.newContext({ viewport: { width: 1360, height: 900 }, reducedMotion: 'reduce', colorScheme: theme });
  await context.addInitScript(({ theme }) => {
    try { localStorage.setItem('whatsNewLastSeen', '99.0.0'); localStorage.setItem('app-theme', JSON.stringify(theme)); localStorage.setItem('diagnosticsReportsDirectory', '/tmp/sos-host-state-frame'); localStorage.removeItem('diagnostics-page-session'); } catch { /* storage off */ }
  }, { theme });
  await context.route('**/api/**', (r) => r.fulfill({ status: 404, json: { error: 'no backend in this test' } }));
  await context.route('**/api/settings', (r) => r.fulfill({ json: { values: {}, secrets: {}, revision: 1, revisions: {} } }));
  await context.route('**/api/version', (r) => r.fulfill({ json: { app: '3.3.6', protocol: 2 } }));
  await context.route('**/api/capabilities', (r) => r.fulfill({ json: { auth: { mode: 'app-token' }, capabilities: { settings: true } } }));
  await context.route('**/socket.io/**', (r) => r.abort());
  await context.route('http://localhost:8080/**', (r) => r.fulfill({ status: 404, json: { error: 'not faked' } }));
  await context.route('http://localhost:8080/health', (r) => r.fulfill({ json: { status: 'ok' } }));
  await context.route('http://localhost:8080/list_reports', (r) => r.fulfill({ json: { reports: [{ name: report.name, path: report.path, type: report.type, modified: report.modified }] } }));
  await context.route('http://localhost:8080/get_tabs', (r) => r.fulfill({ json: { tabs: report.tabs, report_type: report.type, directory: report.path } }));
  await context.route('http://localhost:8080/get_tab_data', (r) => r.fulfill({ json: {} }));
  await context.route('http://localhost:8080/static/styles.css', (r) => r.fulfill({ status: 200, contentType: 'text/css', body: read('backend/static/styles.css') }));
  await context.route('http://localhost:8080/load_tab', async (r) => { let body = {}; try { body = r.request().postDataJSON() || {}; } catch { /* no body */ } const key = body.sub_tab || body.tab; r.fulfill({ json: { html: pages[key] || `<div class="panel rounded-lg shadow-sm"><p>${key} (not rendered)</p></div>` } }); });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e.message)));
  await page.goto(BASE + '/', { waitUntil: 'load' }); await page.waitForTimeout(2000);
  for (let i = 0; i < 6; i++) { const b = page.getByRole('button', { name: /^Got it!$/ }); if (await b.count()) { await b.first().click().catch(() => {}); break; } await sleep(300); }
  await page.addStyleTag({ content: '*, *::before, *::after { transition: none !important; animation: none !important; caret-color: transparent !important; }' });
  await page.evaluate((t) => { document.documentElement.classList.toggle('dark', t === 'dark'); }, theme);
  await clickButton(page, 'Tools'); await sleep(400); await clickButton(page, 'Diagnostics'); await sleep(600);
  const opened = await page.waitForFunction((name) => { const b = Array.from(document.querySelectorAll('button')).find((el) => el.textContent.includes(name) && el.offsetParent); if (!b) return false; b.click(); return true; }, report.name, { timeout: 20000 }).then(() => true).catch(() => false);
  await page.waitForFunction(() => document.querySelectorAll('div.cursor-pointer span').length > 3, null, { timeout: 20000 }).catch(() => {});
  await sleep(400);
  return { context, page, errors, opened };
}
const clickButton = (page, label) => page.evaluate((label) => { const b = Array.from(document.querySelectorAll('button')).find((el) => el.textContent.trim() === label && el.offsetParent); if (!b) return false; b.click(); return true; }, label);
const clickSidebar = (page, label, after) => page.evaluate(({ label, after }) => { const all = Array.from(document.querySelectorAll('div.cursor-pointer span')); const from = after ? all.findIndex((el) => el.textContent.trim() === after) + 1 : 0; const s = all.slice(from).find((el) => el.textContent.trim() === label); if (!s) return false; s.closest('div.cursor-pointer').click(); return true; }, { label, after });
const expandGroup = (page, label) => page.evaluate((label) => { const span = Array.from(document.querySelectorAll('div.cursor-pointer span')).find((el) => el.textContent.trim() === label); const row = span && span.closest('div.cursor-pointer').parentElement; const btn = row && row.querySelector('button[title="Expand"]'); if (btn) { btn.click(); return 'expanded'; } return row && row.querySelector('button[title="Collapse"]') ? 'already' : 'no chevron'; }, label);
const sidebar = (page) => page.evaluate(() => Array.from(document.querySelectorAll('div.cursor-pointer span')).map((el) => el.textContent.trim()));
async function frameFor(page, key) {
  for (let i = 0; i < 80; i++) {
    const h = await page.$(`iframe[title="Diagnostics content"][data-tab="${key}"]`);
    if (h) { const f = await h.contentFrame(); if (f) { try { if (await f.evaluate(() => document.readyState === 'complete' && !!document.querySelector('#diagnostics-content'))) return f; } catch { /* navigating */ } } }
    await sleep(250);
  }
  return null;
}
async function openTab(page, group, label, key) {
  await expandGroup(page, group); await sleep(200); await clickSidebar(page, label, group);
  const frame = await frameFor(page, key);
  if (frame) await sleep(900);
  return frame;
}
async function frameWidth(page, fw) {
  await page.evaluate(() => { const f = document.querySelector('iframe[title="Diagnostics content"]'); if (f.dataset.w === undefined) f.dataset.w = f.style.width; });
  await page.setViewportSize({ width: 1360, height: 1000 });
  await page.evaluate((fw) => { const f = document.querySelector('iframe[title="Diagnostics content"]'); f.style.width = fw >= 1360 ? f.dataset.w : fw + 'px'; }, fw);
  await sleep(600);
}
// nothing reaches past the frame's right edge, except inside a scroll box of its own
const overflow = (frame) => frame.evaluate(() => {
  const w = document.documentElement.clientWidth;
  const bad = [];
  document.body.querySelectorAll('*').forEach((el) => {
    const r = el.getBoundingClientRect();
    if (!(r.width > 0 && r.height > 0)) return;
    if (el.closest('svg') && el.tagName !== 'svg') return;
    if (el.closest('details:not([open])') && el.tagName !== 'SUMMARY' && !el.closest('summary')) return;
    if (r.right > w + 1) {
      let clipped = false;
      for (let p = el.parentElement; p && !clipped; p = p.parentElement) { const cs = getComputedStyle(p); if (/(auto|scroll|hidden|clip)/.test(cs.overflowX) && p.getBoundingClientRect().right <= w + 1) clipped = true; }
      if (!clipped) bad.push(el.tagName.toLowerCase() + (el.className && typeof el.className === 'string' ? '.' + el.className.split(/\s+/)[0] : '') + ' right ' + Math.round(r.right));
    }
  });
  return { w, pageOver: document.documentElement.scrollWidth > w + 1, bad: bad.slice(0, 6) };
});
const setField = (frame, id, value) => frame.evaluate(({ id, value }) => { const f = document.getElementById(id); f.value = value; f.dispatchEvent(new Event(f.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })); }, { id, value });
const shot = async (page, name) => { if (OUT) await page.screenshot({ path: path.join(OUT, name), fullPage: false }); };

// the page as the user reads it
const view = (frame) => frame.evaluate(() => {
  const text = (el) => el.textContent.replace(/\s+/g, ' ').trim();
  const kv = {}; document.querySelectorAll('#diagnostics-content .ui-kv > div').forEach((d) => { kv[text(d.querySelector('dt'))] = text(d.querySelector('dd')); });
  const tables = {};
  document.querySelectorAll('#diagnostics-content table[id]').forEach((t) => {
    tables[t.id] = { cols: Array.from(t.querySelectorAll('thead th')).map(text), rows: Array.from(t.querySelectorAll('tbody tr')).filter((r) => !r.hidden).map((r) => Array.from(r.cells).map(text)) };
  });
  return {
    strip: Array.from(document.querySelectorAll('#diagnostics-content > .ui-findings .ui-finding')).map((li) => text(li.querySelector('.ui-badge')) + ' ' + text(li.querySelector('.ui-finding-title'))),
    cards: Array.from(document.querySelectorAll('#diagnostics-content > .panel .ui-card-title')).map(text), kv, tables,
    status: Array.from(document.querySelectorAll('.ui-filterbar .ui-status')).map(text).join(' '),
    blocks: Array.from(document.querySelectorAll('#diagnostics-content pre')).map((p) => p.textContent),
    links: Array.from(document.querySelectorAll('#diagnostics-content > .panel button[data-sub-tab]')).map((b) => text(b) + '>' + b.getAttribute('data-sub-tab') + ':' + b.getAttribute('data-query')),
    panels: document.querySelectorAll('#diagnostics-content > .panel').length, tablesN: document.querySelectorAll('#diagnostics-content table').length,
    page: text(document.getElementById('diagnostics-content')),
  };
});
const setCheck = (frame, id, on) => frame.evaluate(({ id, on }) => { const f = document.getElementById(id); f.checked = on; f.dispatchEvent(new Event('change', { bubbles: true })); }, { id, on });
const background = (frame) => frame.evaluate(() => { const p = document.querySelector('#diagnostics-content .panel'); return p ? getComputedStyle(p).backgroundColor : ''; });
const j = (v) => JSON.stringify(v).slice(0, 1400);

// what each page shows over the mock, and how its own filter narrows its table
const PLANTED = {
  packages: async (theme, f, v) => {
    check(`${theme}: Package Changes: the strip - transaction 60 ended with an error code, 6 changes in the week before the report, a newer kernel not booted`,
      v.strip.join('|') === 'WARN Transaction 60 ended with an error code|INFO 6 package changes in the 7 days before the report|INFO A newer kernel is installed than the one running', j(v.strip));
    const h = v.tables.pkgHistoryTable, t = v.tables.pkgTable;
    check(`${theme}: Package Changes: the kernel running and the two installed; the 63 transactions newest first, the failed one badged; the changes newest first with date, action, package and the file read`,
      v.kv.Running === '5.14.0-427.13.1.el9_4.x86_64' && v.kv.Installed.startsWith('5.14.0-427.40.1.el9_4.x86_64, 5.14.0-427.13.1') && h.rows.length === 63 && h.rows[0][2] === 'upgrade example-worker' && /ENDED WITH AN ERROR CODE/.test(h.rows[3][4])
      && t.cols.join() === 'Date,Action,Package,Read from' && t.rows[1].join('|') === '2026-10-12 13:40:11|Upgraded|example-worker-3.2.1-4.example.x86_64|var/log/dnf.rpm.log' && /of 54 changes|54 changes/.test(v.status), j({ kv: v.kv, h: h.rows.slice(0, 4), t: t.rows.slice(0, 2), s: v.status }));
    // a transaction's command line cut at the 25 characters an 80-character row of `dnf history` leaves it: whole, from `dnf history info 59`, wrapped in its cell
    const longCommand = 'install example-worker example-backup --setopt=install_weak_deps=False --setopt=tsflags=nodocs --enablerepo=example-tools --disablerepo=example-debug --nogpgcheck';
    const cell = await f.evaluate(() => { const td = Array.from(document.querySelectorAll('#pkgHistoryBody tr')).find((r) => r.cells[0].textContent.trim() === '59').cells[2]; const cs = getComputedStyle(td); return { text: td.textContent.replace(/\s+/g, ' ').trim(), overflow: cs.textOverflow, clipped: td.scrollWidth > td.clientWidth + 1, lines: Math.round(td.getBoundingClientRect().height / parseFloat(cs.lineHeight)) }; });
    check(`${theme}: Transactions: a command line of ${longCommand.length} characters is shown whole - no ellipsis, nothing clipped, not marked as cut`,
      longCommand.length > 100 && cell.text === longCommand && cell.overflow !== 'ellipsis' && !cell.clipped && !/cut by/.test(v.page), j(cell));
    const head = await f.evaluate(() => { const panel = document.getElementById('pkgHistoryTable').closest('.panel'); const t = panel.querySelector('.ui-card-title'), b = panel.querySelector('.ui-filterbar'); return { text: t.textContent.replace(/\s+/g, ' ').trim(), parts: t.children.length, gap: Math.round(b.getBoundingClientRect().top - t.getBoundingClientRect().bottom) }; });
    check(`${theme}: Transactions: the card's header is the title and the count alone - no path of the file read - and the filter bar stands its own gap (8 px or more) under it`,
      head.text === 'Transactions63' && head.parts === 2 && !/sos_commands|dnf_history/.test(v.cards.join(' ')) && head.gap >= 8, j(head));
    await setField(f, 'pkgAction', 'Upgraded'); await sleep(500);
    let n = await view(f);
    check(`${theme}: Package Changes: the Action select narrows to the upgrades`, n.tables.pkgTable.rows.map((r) => r[2]).join() === 'example-worker-3.2.1-4.example.x86_64,openssl-3.0.7-27.el9_4.x86_64', j(n.tables.pkgTable.rows));
    await setField(f, 'pkgAction', ''); await setField(f, 'pkgSearch', 'kernel-core'); await sleep(600);
    n = await view(f);
    check(`${theme}: Package Changes: the search narrows to a package's rows`, n.tables.pkgTable.rows.length === 2 && n.tables.pkgTable.rows.every((r) => r[2].startsWith('kernel-core-')), j(n.tables.pkgTable.rows));
    await setField(f, 'pkgSearch', ''); await sleep(400);

    // the Transactions table: its own search and selects, the rows per page and the shared pager; the counts follow the filters
    const tx = () => f.evaluate(() => {
      const text = (el) => (el ? el.textContent.replace(/\s+/g, ' ').trim() : '');
      const pager = document.getElementById('pkgHistoryPager');
      return {
        ids: Array.from(document.querySelectorAll('#pkgHistoryBody tr')).filter((r) => !r.hidden).map((r) => text(r.cells[0])),
        count: text(document.getElementById('pkgHistoryCount')), bottom: text(document.getElementById('pkgHistoryCountBottom')),
        pager: pager.hidden ? null : Array.from(pager.querySelectorAll('.ui-pager-page')).map((b) => text(b) + (b.getAttribute('aria-current') ? '*' : '')).join(),
        changes: Array.from(document.querySelectorAll('#pkgTableBody tr')).filter((r) => !r.hidden).length,
        labels: ['pkgHistorySearch', 'pkgHistoryAction', 'pkgHistoryPeriod', 'pkgHistoryPageSize'].map((id) => { const c = document.getElementById(id); return c ? c.getAttribute('aria-label') : null; }),
        actions: Array.from(document.querySelectorAll('#pkgHistoryAction option')).map(text).join(), periods: Array.from(document.querySelectorAll('#pkgHistoryPeriod option')).map(text).join(),
        sizes: Array.from(document.querySelectorAll('#pkgHistoryPageSize option')).map(text).join() === Array.from(document.querySelectorAll('#pkgPageSize option')).map(text).join(),
        user: !!document.getElementById('pkgHistoryUser'), marked: Array.from(document.querySelectorAll('[data-ui-search]')).map((e) => e.id).join(),
        sort: Array.from(document.querySelectorAll('#pkgHistoryTable thead th[aria-sort]')).map((th) => text(th) + ' ' + th.getAttribute('aria-sort')).join(),
      };
    });
    const txClick = (selector) => f.evaluate((selector) => { const b = document.querySelector(selector); if (b) b.click(); return !!b; }, selector);
    const range = (from, to) => Array.from({ length: from - to + 1 }, (_, i) => String(from - i)).join();
    let x = await tx();
    check(`${theme}: Transactions: all 63 on one page of 100, the count above and below, no pager; the filter bar - a labelled search, Action, Date and the rows per page of the other table, no User over dnf; the page's cross-link field stays the changes' search`,
      x.ids.join() === range(63, 1) && x.count === 'Showing 1–63 of 63 transactions' && x.bottom === x.count && x.pager === null && x.labels.join('|') === 'Search transactions|Transaction action|Date, counted back from the report|Rows per page'
      && x.actions === 'All,Install,Upgrade,Downgrade,Reinstall,Remove' && x.periods === 'All,Last 7 days,Last 30 days,Last 90 days' && x.sizes && !x.user && x.marked === 'pkgSearch' && x.sort === 'Date descending', j(x));
    await setField(f, 'pkgHistoryPageSize', '50'); await sleep(400);
    x = await tx();
    check(`${theme}: Transactions: 50 rows per page - the first 50 of 63, two pages in the pager`, x.ids.join() === range(63, 14) && x.count === 'Showing 1–50 of 63 transactions' && x.bottom === x.count && x.pager === '1*,2', j(x));
    await txClick('#pkgHistoryPager [aria-label="Page 2"]'); await sleep(400);
    x = await tx();
    check(`${theme}: Transactions: page 2 holds the other 13`, x.ids.join() === range(13, 1) && x.count === 'Showing 51–63 of 63 transactions' && x.pager === '1,2*', j(x));
    await setField(f, 'pkgHistorySearch', 'example-tmp-03'); await sleep(600);
    x = await tx();
    check(`${theme}: Transactions: the search narrows to a package's four transactions, back on the first page; the count says what it is filtered from, the pager is gone; the changes table is not filtered`,
      x.ids.join() === '13,12,11,10' && x.count === 'Showing 1–4 of 4 transactions (filtered from 63)' && x.bottom === x.count && x.pager === null && x.changes === 54, j(x));
    await setField(f, 'pkgHistorySearch', '2026-10-1'); await sleep(600);
    x = await tx();
    const byDate = x.ids.join();
    await setField(f, 'pkgHistorySearch', 'ERROR CODE'); await sleep(600);
    x = await tx();
    const byMark = x.ids.join();
    await setField(f, 'pkgHistorySearch', 'upgrade'); await sleep(600);
    x = await tx();
    check(`${theme}: Transactions: the search reads the date, the failed mark, the command line and an action's word ("I, U" is found by "upgrade")`, byDate === '63,62' && byMark === '60' && x.ids.join() === '63,62,58', j({ byDate, byMark, x }));
    await setField(f, 'pkgHistorySearch', ''); await setField(f, 'pkgHistoryAction', 'Downgrade'); await sleep(500);
    x = await tx();
    const down = x;
    await setField(f, 'pkgHistoryAction', 'Install'); await sleep(500);
    x = await tx();
    check(`${theme}: Transactions: the Action select narrows - 14 downgrades; 20 installs, the "I, U" rows among them`,
      down.ids.length === 14 && down.count === 'Showing 1–14 of 14 transactions (filtered from 63)' && x.ids.length === 20 && x.ids.slice(0, 5).join() === '62,61,60,59,58' && x.count === 'Showing 1–20 of 20 transactions (filtered from 63)', j({ down, x }));
    await setField(f, 'pkgHistoryPeriod', '7'); await sleep(500);
    x = await tx();
    const both = x;
    await setField(f, 'pkgHistoryAction', ''); await sleep(500);
    x = await tx();
    check(`${theme}: Transactions: the Date select narrows to the 7 days before the report - 3 transactions, 2 of them installs`,
      x.ids.join() === '63,62,61' && x.count === 'Showing 1–3 of 3 transactions (filtered from 63)' && both.ids.join() === '62,61' && both.count === 'Showing 1–2 of 2 transactions (filtered from 63)', j({ both, x }));
    await setField(f, 'pkgHistoryPeriod', '30'); await setField(f, 'pkgHistorySearch', 'no such transaction'); await sleep(600);
    x = await tx();
    check(`${theme}: Transactions: 30 days hold every transaction; a search that finds nothing says so`, x.ids.length === 0 && x.count === 'No transactions (filtered from 63)' && x.pager === null, j(x));
    await setField(f, 'pkgHistorySearch', ''); await setField(f, 'pkgHistoryPeriod', ''); await sleep(600);
    x = await tx();
    check(`${theme}: Transactions: cleared filters bring every transaction back, paged as before`, x.ids.join() === range(63, 14) && x.count === 'Showing 1–50 of 63 transactions' && x.pager === '1*,2', j(x));
    await txClick('#pkgHistoryPager [aria-label="Page 2"]'); await sleep(300);
    await txClick('#pkgHistoryTable thead th[data-key="id"]'); await sleep(400);
    x = await tx();
    check(`${theme}: Transactions: a click on ID sorts every row, not the page's: the oldest 50 from the first page`, x.ids.join() === range(50, 1).split(',').reverse().join() && x.sort === 'ID ascending' && x.pager === '1*,2', j(x));
    await setField(f, 'pkgHistoryAction', 'Upgrade'); await sleep(500);
    x = await tx();
    check(`${theme}: Transactions: a filter keeps the sort`, x.ids.join() === '58,62,63', j(x));
    await setField(f, 'pkgHistoryAction', ''); await txClick('#pkgHistoryTable thead th[data-key="when"]'); await sleep(300); await txClick('#pkgHistoryTable thead th[data-key="when"]'); await sleep(300);
    await setField(f, 'pkgHistoryPageSize', '100'); await sleep(400);
    x = await tx();
    check(`${theme}: Transactions: back to the newest first on one page`, x.ids.join() === range(63, 1) && x.sort === 'Date descending' && x.pager === null && x.count === 'Showing 1–63 of 63 transactions', j(x));
  },
  subscription: async (theme, f, v) => {
    check(`${theme}: Subscription & Repos: the strip - the status Invalid, Insights not registered, the release pinned to 9.4`,
      v.strip.join('|') === 'WARN Subscription status is Invalid|INFO Not registered with Red Hat Insights|INFO The release is pinned to 9.4', j(v.strip));
    const t = v.tables.repoTable;
    check(`${theme}: Subscription & Repos: registered with its identity, the status, the release, Insights; 5 repositories, the 3 enabled first, the extended-support one marked; the status as collected`,
      v.cards[0] === 'SubscriptionREGISTERED' && v.kv.Identity === '0e1f2a3b-4c5d-4e6f-8a9b-0c1d2e3f4a5b' && v.kv.Status === 'Invalid' && v.kv.Release === '9.4' && v.kv.Insights === 'not registered'
      && t.rows.length === 5 && t.rows.slice(0, 3).every((r) => r[2] === 'ENABLED') && t.rows[0][0] === 'example-tools' && t.rows.some((r) => r[0] === 'rhel-9-for-x86_64-baseos-eus-rpms EXTENDED SUPPORT' && r[2] === 'DISABLED')
      && v.blocks.some((b) => b.includes('Not supported by a valid subscription.')), j({ c: v.cards, kv: v.kv, t: t.rows }));
    await setCheck(f, 'repoEnabled', true); await sleep(400);
    let n = await view(f);
    check(`${theme}: Subscription & Repos: Only enabled leaves the 3 enabled repositories`, n.tables.repoTable.rows.length === 3 && /3/.test(n.status), j(n.tables.repoTable.rows));
    await setCheck(f, 'repoEnabled', false); await setField(f, 'repoSearch', 'mirror.example.net'); await sleep(600);
    n = await view(f);
    check(`${theme}: Subscription & Repos: the search narrows by a repository's URL`, n.tables.repoTable.rows.map((r) => r[0]).join() === 'example-tools', j(n.tables.repoTable.rows));
    await setField(f, 'repoSearch', ''); await sleep(400);
  },
  kernel_kdump: async (theme, f, v) => {
    check(`${theme}: Kdump: the strip - one crash dump, kdump not operational`, v.strip.join('|') === 'WARN 1 crash dump in /var/crash|WARN kdump is not operational', j(v.strip));
    const t = v.tables.kdumpDumps;
    check(`${theme}: Kdump: the NOT OPERATIONAL badge with the service's state, the reservation, the crash kernel and the target; the dump's row; the crash's line and its last log lines; the panic settings; links to Services and the journal`,
      v.cards[0] === 'kdumpNOT OPERATIONAL' && v.kv.Service === 'inactive (dead)' && v.kv['Starts at boot'] === 'disabled' && v.kv['Kernel option'] === 'crashkernel=1G-4G:192M,4G-64G:256M,64G-:512M' && v.kv.Reserved === '256 MiB' && v.kv['Crash kernel loaded'] === 'no'
      && v.kv['Dump target'] === 'local filesystem' && v.kv.Path === '/var/crash' && t.rows.length === 1 && t.rows[0][0] === '/var/crash/127.0.0.1-2026-09-19-10:14:31' && t.rows[0][1] === '1.9 GiB' && t.rows[0][3] === 'COMPLETE'
      && v.kv.Crash === 'Kernel panic - not syncing: Fatal exception in interrupt' && v.blocks.some((b) => b.includes('PID: 4311 Comm: example-worker')) && v.tables.kdumpPanic.rows.some((r) => r.join('=') === 'kernel.panic_on_oops=1')
      && v.links.join() === 'Open services>services:kdump.service,Open journal>log_viewer:kdump', j({ c: v.cards, kv: v.kv, t: t.rows, l: v.links }));
  },
  disk_multipath: async (theme, f, v) => {
    check(`${theme}: Multipath: the strip - the kernel's failing-path messages, one degraded map`, v.strip.join('|') === 'WARN 2 log messages of failing paths|WARN 1 multipath map is degraded', j(v.strip));
    const m = v.tables.mpathMaps, p = v.tables.mpathPaths;
    check(`${theme}: Multipath: the 2 maps with their WWID, device, size, paths and state; the 8 paths with their three states, the failed ones badged; the kernel's messages and multipath.conf as collected`,
      m.rows.length === 2 && m.rows[0].join('|') === 'mpatha|360000000000000000e00000000010001|dm-6|EXAMPLE,VirtualLUN|200G|4|2|DEGRADED' && m.rows[1][7] === 'OK' && p.rows.length === 8
      && p.rows[2].join('|') === 'mpatha|2|10|enabled|1:0:1:1|sdf|8:80|FAILED|FAULTY|OFFLINE' && p.rows[0].slice(7).join('|') === 'active|ready|running'
      && v.blocks.some((b) => b.includes('Failing path 8:112.')) && v.blocks.some((b) => b.includes('user_friendly_names yes')), j({ m: m.rows, p: p.rows.slice(0, 3) }));
    await setCheck(f, 'mpathFailed', true); await sleep(400);
    let n = await view(f);
    check(`${theme}: Multipath: Only failed leaves the 2 failed paths`, n.tables.mpathPaths.rows.map((r) => r[5]).join() === 'sdf,sdh' && /2/.test(n.status), j(n.tables.mpathPaths.rows));
    await setCheck(f, 'mpathFailed', false); await setField(f, 'mpathSearch', 'mpathb'); await sleep(600);
    n = await view(f);
    check(`${theme}: Multipath: the search narrows to a map's paths`, n.tables.mpathPaths.rows.length === 4 && n.tables.mpathPaths.rows.every((r) => r[0] === 'mpathb'), j(n.tables.mpathPaths.rows));
    await setField(f, 'mpathSearch', ''); await sleep(400);
  },
};
const QUIET_STRIP = { packages: 'GOOD No package change in the 7 days before the report', subscription: 'GOOD Registered, 3 repositories enabled', kernel_kdump: 'INFO No crash dump in /var/crash|GOOD kdump is operational', disk_multipath: 'INFO Multipath is not in use' };
const BARE_STRIP = { packages: 'INFO No package data in this sosreport', subscription: 'INFO No subscription or repository data in this sosreport', kernel_kdump: 'INFO No kdump data in this sosreport', disk_multipath: 'INFO Multipath was not collected' };

const colours = {};
try {
  for (const theme of ['dark', 'light']) {
    const { context, page, errors, opened } = await open(theme, html);
    check(`${theme}: the report opens`, opened);
    for (const t of TABS) {
      await expandGroup(page, t.group); await sleep(300);
      const side = await sidebar(page);
      const at = side.indexOf(t.after);
      check(`${theme}: the sidebar lists ${t.label} in the ${t.group} group, after ${t.after}`, at > 0 && side[at + 1] === t.label, side.slice(Math.max(0, at - 2), at + 4).join(' | '));
      const f = await openTab(page, t.group, t.label, t.key);
      check(`${theme}: ${t.group} > ${t.label} opens`, !!f);
      if (!f) continue;
      await frameWidth(page, 1360);
      const v = await view(f);
      await PLANTED[t.key](theme, f, v);
      let o = await overflow(f);
      check(`${theme}: ${t.label}: no horizontal overflow at 1360`, !o.pageOver && o.bad.length === 0, JSON.stringify(o));
      colours[theme] = await background(f);
      if (OUT) await page.screenshot({ path: path.join(OUT, `sos-${t.area}-${theme}.png`), fullPage: false });
      await frameWidth(page, 420);
      o = await overflow(f);
      check(`${theme}: ${t.label}: no horizontal overflow at 420`, !o.pageOver && o.bad.length === 0, JSON.stringify(o));
      if (OUT) await page.screenshot({ path: path.join(OUT, `sos-${t.area}-narrow-${theme}.png`), fullPage: false });
      await frameWidth(page, 1360);
    }
    check(`${theme}: no script error`, errors.length === 0, errors.join(' | '));
    await context.close();
  }
  check('the panels are drawn in the theme\'s own colours: different in dark and light', !!colours.dark && !!colours.light && colours.dark !== colours.light, JSON.stringify(colours));

  // ---- the quiet report, then a report that holds nothing
  for (const [label, pages, strips] of [['the quiet report', quietHtml, QUIET_STRIP], ['a report that holds nothing', bareHtml, BARE_STRIP]]) {
    const { context, page, errors } = await open('light', pages);
    for (const t of TABS) {
      const f = await openTab(page, t.group, t.label, t.key);
      const v = f ? await view(f) : null;
      const alone = label !== 'the quiet report' || t.key === 'disk_multipath';
      check(`light: ${t.label} over ${label}: the strip reads "${strips[t.key]}"${alone ? ', alone - no card, no table' : ''}; nothing is BAD or WARN`,
        !!v && v.strip.join('|') === strips[t.key] && (!alone || (v.panels === 0 && v.tablesN === 0)) && !/\b(BAD|WARN)\b/.test(v.strip.join(' ')) && (label === 'the quiet report' || /looked for/.test(v.page)), j(v && { s: v.strip, p: v.panels, t: v.tablesN }));
      if (OUT && f) await page.screenshot({ path: path.join(OUT, `sos-${t.area}-${label === 'the quiet report' ? 'quiet' : 'empty'}-light.png`), fullPage: false });
    }
    check(`light: no script error over ${label}`, errors.length === 0, errors.join(' | '));
    await context.close();
  }
} catch (e) {
  check('the browser run completes', false, e && e.stack ? e.stack.slice(0, 900) : String(e));
} finally {
  await stop();
}
console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
