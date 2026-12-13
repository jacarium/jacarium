#!/usr/bin/env node
/*
 * The sosreport's Security pages (Security > Security Checks, Logins & Accounts, SSH & Authentication, Processes &
 * Persistence, Scheduled Jobs, SELinux & Audit, Firewall & Exposure, Web Server TLS, Web Access Logs, and the group page) and Network > Connections in
 * the real Diagnostics frame.
 *
 * The security pages are drawn by the shared kinds page (backend/templates/tabs/_kinds.html): no template, style
 * or script of their own. Connections is on the shared findings strip, chart cards, filter bar, table and pager.
 *
 * Static: the tabs are registered in order with an icon the sidebar maps; each security template is the two lines
 * over the shared page; the Connections template has no style of its own, builds no markup from report content
 * and draws its charts through the shared chart helper only.
 *
 * Browser (the app in Vite, playwright-core, the mock sosreport rendered through Flask): the sidebar lists the
 * tabs; each security page has its columns, the planted rows, the result as the shared badge, the Findings strip
 * with what a sosreport cannot show; the search and the selects filter; a row opens the shared detail page (the
 * references, the remediation, what was found); a check whose input is not in the report says "Not in this
 * sosreport", never Pass; the group page counts the checks. Scheduled Jobs is the same shared page with a row per
 * job (cron, anacron, at, systemd timers): its columns, the Kind / Result / Check selects, the search, a job's
 * detail with the checks that matched, the link from a check to the job it found, never a command line. Connections: the four charts draw with a size in the
 * palette's colours (different in the two themes), each with a text alternative; the filters, a click on a chart,
 * the pager and a row's details work. No horizontal overflow at 1360 and 420. No planted secret is in any page.
 * Dark and light.
 *
 * Nothing here copies to the clipboard, and the only processes started are this test's own Vite and Chromium.
 *
 *   node tests/sos-security-network-frame.test.mjs    env: SMOKE_PORT, SEC_OUT (screenshots), SKIP_BROWSER_TESTS=1 (static only)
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

const GROUP = 'Security';
const NOREF = ['A2', 'A14'];   // checks that cite no benchmark or technique: the denials as such, the summary of the rule keys
const COLS = ['ID', 'Check', 'Source', 'Reference', 'Severity', 'Found', 'Result'];
// key, sidebar label, the list's columns, the check to open, checks the planted mock violates
const PAGES = [
  { key: 'sec_checks', label: 'Security Checks', cols: ['ID', 'Shown on', ...COLS.slice(1)], open: 'F4', has: ['L2', 'S1', 'P3', 'J1', 'A1', 'F4'] },
  { key: 'sec_logins', label: 'Logins & Accounts', cols: COLS, open: 'L2', has: ['L1', 'L2', 'L3', 'L4', 'L7', 'L11', 'L12', 'L13', 'L14'] },
  { key: 'sec_ssh', label: 'SSH & Authentication', cols: COLS, open: 'S1', has: ['S1', 'S2', 'S5', 'S8', 'S12', 'S13', 'S14'] },
  { key: 'sec_persistence', label: 'Processes & Persistence', cols: COLS, open: 'P3', has: ['P1', 'P2', 'P3', 'P7', 'P11', 'P14', 'P15', 'P16', 'P17'] },
  { key: 'sec_selinux', label: 'SELinux & Audit', cols: COLS, open: 'A1', has: ['A1', 'A2', 'A3', 'A8', 'A9', 'A10', 'A11', 'A12', 'A13', 'A14', 'A15'] },
  { key: 'sec_firewall', label: 'Firewall & Exposure', cols: COLS, open: 'F4', has: ['F2', 'F4', 'F5', 'F6'] },
  { key: 'sec_tls', label: 'Web Server TLS', cols: COLS, open: 'T1', has: ['T1', 'T2', 'T3'] },
  { key: 'sec_web', label: 'Web Access Logs', cols: COLS, open: 'W2', has: ['W1', 'W2'] },
];
// Scheduled Jobs lists jobs, not checks: the same shared page with columns of its own (its place in the sidebar: after Processes & Persistence)
const JOBS = { key: 'sec_jobs', label: 'Scheduled Jobs', cols: ['Job', 'Source', 'Runs as', 'Schedule', 'Next run', 'Last run', 'Program', 'Read from', 'Checks', 'Result'] };
const SIDEBAR = [...PAGES.slice(0, 4), JOBS, ...PAGES.slice(4)];
const CHARTS = ['connStateChart', 'connProcessChart', 'connRemoteChart', 'connListenChart'];

// ---------------------------------------------------------------------------
// Static
// ---------------------------------------------------------------------------
{
  const registry = read('backend/log_viewer.py');
  const jsx = read('src/components/DiagnosticsPage.jsx');
  const from = registry.indexOf("'module': 'parsers.sosreport.security'");
  const order = SIDEBAR.map((p) => registry.indexOf(`'${p.key}': {`, from));
  check('Security is a group of the sosreport; its nine pages are registered in this order, each on its own parser',
    from > 0 && order.every((i) => i > 0) && order.every((i, n) => n === 0 || i > order[n - 1])
    && SIDEBAR.every((p) => registry.includes(`'module': 'parsers.sosreport.${p.key}'`) && registry.includes(`'label': '${p.label}'`)), order.join(','));
  const icons = [...SIDEBAR.map((p) => (new RegExp(`'module': 'parsers\\.sosreport\\.${p.key}',\\s*'icon': '(fa[srb] fa-[a-z0-9-]+)'`).exec(registry) || [])[1]),
    (/'module': 'parsers\.sosreport\.network_connections',\s*'icon': '(fa[srb] fa-[a-z0-9-]+)',\s*'label': 'Connections'/.exec(registry) || [])[1]];
  check('each page and Network > Connections has an icon the sidebar maps, no two pages of the group the same', icons.every((i) => i && jsx.includes(`'${i}'`)) && new Set(icons).size === icons.length, icons.join(', '));
  check('each security template is the two lines over the shared kinds page', SIDEBAR.every((p) => read(`backend/templates/tabs/sosreport_${p.key}.html`).includes('{% import "tabs/_kinds.html" as kinds %}\n{{ kinds.page(data, findings) }}\n')
    && !/<style|<script|style=/.test(read(`backend/templates/tabs/sosreport_${p.key}.html`))));
  const group = read('backend/templates/tabs/sosreport_security.html');
  check('the group page is on the shared pieces - the Findings, the status cards, the buttons to the pages - with no style, colour or script of its own, and no second note under the cards',
    group.includes('ui-grid ui-grid-4') && group.includes('ui.findings(') && !group.includes('ui.note(') && group.includes('ui.open_tab(') && !/<style|<script|style="|#[0-9a-fA-F]{6}\b|innerHTML/.test(group));
  const conn = read('backend/templates/tabs/sosreport_network_connections.html');
  check('Connections: the shared findings, filter bar, search, table, expand rows and pager; charts only through the shared helper; no style, colour, Font Awesome or markup built from strings',
    ['ui.findings(', 'ui.filter_bar(', 'ui.search(', 'ui.pagebar(', 'ui.xrow_th()', 'ui.xrow_all(', 'ui.fold(', 'diagChart.make(', 'diagChart.categoryBars(', 'diagPager.render(', 'diagTables.xrowPanel(', 'diagDetail.badge('].every((s) => conn.includes(s))
    && !/<style|style="|#[0-9a-fA-F]{6}\b|innerHTML|new Chart\(|\bfa[srb]? fa-|\|\s*safe/.test(conn));
  check('each chart canvas carries a text alternative and the same numbers are on the page as tables', CHARTS.every((id) => new RegExp(`<canvas id="${id}" role="img" aria-label="`).test(conn)) && ['connStateTable', 'connProcessTable', 'connRemoteTable', 'connListenTable'].every((id) => conn.includes(`id="${id}"`)));
  check('no security parser carries markup: the pages are data for the shared page', fs.readdirSync(path.join(REPO, 'backend/parsers/sosreport')).filter((f) => /^(sec_|_seccheck|security|network_connections)/.test(f)).every((f) => !/<(div|span|table|button)\b/.test(read('backend/parsers/sosreport/' + f))));
}
if (process.env.SKIP_BROWSER_TESTS) { console.log(failed ? `\n${failed} check(s) failed` : '\nAll static checks passed (browser part skipped)'); process.exit(failed ? 1 : 0); }
let pw; try { pw = req('playwright-core'); } catch { console.log('SKIP: playwright-core is not installed'); process.exit(failed ? 1 : 0); }
const PYTHON = path.join(REPO, 'backend', 'venv', 'bin', 'python');
if (!fs.existsSync(PYTHON)) { console.log('SKIP: backend/venv missing - cannot render the tabs'); process.exit(failed ? 1 : 0); }

// ---------------------------------------------------------------------------
// The fixture: the mock sosreport (the planted one), the tabs rendered through Flask; beside it a report that holds nothing
// ---------------------------------------------------------------------------
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'sos-security-frame-'));
const gen = spawnSync(PYTHON, [path.join(REPO, 'tests', 'fixtures', 'diagnostics-mock', 'generate.py'), '--out', work, '--no-archives'], { encoding: 'utf8' });
if (gen.status !== 0) { console.log('SKIP: could not build the synthetic diagnostics fixtures: ' + (gen.stderr || '').slice(0, 200)); process.exit(failed ? 1 : 0); }
const NAME = 'sosreport-web-01-2026-10-13-abcdef';
const KEYS = ['security', ...SIDEBAR.map((p) => p.key), 'network_connections', 'processes'];
const render = (fixture, out, keys) => spawnSync(PYTHON, [path.join(REPO, 'tests', 'helpers', 'diagnostics-render.py'), '--out', out, '--fixture', fixture, '--tabs', ...keys], { encoding: 'utf8' });
const htmlDir = path.join(work, 'html');
const ren = render(path.join(work, NAME), htmlDir, KEYS);
check('the group page, every security page and Connections render through Flask over the mock sosreport', ren.status === 0, (ren.stderr || '').slice(-400));
if (ren.status !== 0) { console.log(`\n${failed} check(s) failed`); process.exit(1); }
const BARE = path.join(work, 'bare', NAME);
fs.mkdirSync(path.join(BARE, 'sos_commands'), { recursive: true });
fs.writeFileSync(path.join(BARE, 'version.txt'), 'sosreport: 4.7.0\n');
fs.mkdirSync(path.join(BARE, 'etc'), { recursive: true });
fs.writeFileSync(path.join(BARE, 'etc', 'passwd'), 'root:x:0:0::/root:/bin/bash\nbin:x:1:1::/bin:/sbin/nologin\n');   // the one input: three checks of Logins & Accounts read it
const bareDir = path.join(work, 'html-bare');
const BARE_KEYS = ['security', 'sec_logins', 'sec_ssh', 'sec_jobs', 'network_connections'];
const renBare = render(BARE, bareDir, BARE_KEYS);
check('they render over a report that holds one account file and nothing else they read', renBare.status === 0, (renBare.stderr || '').slice(-400));
const html = Object.fromEntries(KEYS.map((k) => [k, fs.readFileSync(path.join(htmlDir, `${k}.html`), 'utf8')]));
const bareHtml = renBare.status === 0 ? Object.fromEntries(BARE_KEYS.map((k) => [k, fs.readFileSync(path.join(bareDir, `${k}.html`), 'utf8')])) : {};
const report = { name: NAME, path: '/tmp/sos-security-frame/' + NAME, type: 'sosreport', modified: 1760000000, tabs: JSON.parse(fs.readFileSync(path.join(htmlDir, 'tabs.json'), 'utf8')) };
const SECRET = (/^PLANTED_SECRET = "([^"]+)"/m.exec(read('tests/fixtures/diagnostics-mock/mock_sos_security.py')) || [])[1];
check('the rendered pages hold the planted findings and not the planted secret value, a password hash or key material',
  !!SECRET && html.sec_logins.includes('203.0.113.99') && Object.entries(html).filter(([k]) => k !== 'processes').every(([, h]) => !h.includes(SECRET) && !h.includes('PRIVATE KEY-----') && !/\$6\$[A-Za-z0-9./]+\$/.test(h)), SECRET);

const PORT = Number(process.env.SMOKE_PORT || 5381);
const OUT = process.env.SEC_OUT || '';   // screenshots when set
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
    try { localStorage.setItem('whatsNewLastSeen', '99.0.0'); localStorage.setItem('app-theme', JSON.stringify(theme)); localStorage.setItem('diagnosticsReportsDirectory', '/tmp/sos-security-frame'); localStorage.removeItem('diagnostics-page-session'); } catch { /* storage off */ }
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
  const view = document.querySelector('.ui-detail:not([hidden])') || document.body;
  view.querySelectorAll('*').forEach((el) => {
    const r = el.getBoundingClientRect();
    if (!(r.width > 0 && r.height > 0)) return;
    if (el.closest('svg') && el.tagName !== 'svg') return;
    if (el.closest('details:not([open])') && el.tagName !== 'SUMMARY' && !el.closest('summary')) return;   // folded away
    if (r.right > w + 1) {
      let clipped = false;   // inside a box that clips or scrolls and itself ends within the frame (a cell of a table that scrolls in its wrap)
      for (let p = el.parentElement; p && !clipped; p = p.parentElement) { const cs = getComputedStyle(p); if (/(auto|scroll|hidden|clip)/.test(cs.overflowX) && p.getBoundingClientRect().right <= w + 1) clipped = true; }
      if (!clipped) bad.push(el.tagName.toLowerCase() + (el.className && typeof el.className === 'string' ? '.' + el.className.split(/\s+/)[0] : '') + ' right ' + Math.round(r.right));
    }
  });
  return { w, pageOver: document.documentElement.scrollWidth > w + 1, bad: bad.slice(0, 6) };
});
const setField = (frame, id, value) => frame.evaluate(({ id, value }) => { const f = document.getElementById(id); f.value = value; f.dispatchEvent(new Event(f.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })); }, { id, value });
const titled = (f, title) => (f ? f.waitForFunction((title) => { const v = document.querySelector('.ui-detail:not([hidden])'); return !!v && v.querySelector('.ui-detail-title').textContent === title; }, title, { timeout: 30000 }).then(() => true).catch(() => false) : false);
const shot = async (page, name) => { if (OUT) await page.screenshot({ path: path.join(OUT, name), fullPage: false }); };
const list = (frame) => frame.evaluate(() => {
  const rows = Array.from(document.querySelectorAll('#kind-table-body tr'));
  return {
    cols: Array.from(document.querySelectorAll('#kindListPanel thead th')).map((t) => t.textContent.trim()),
    rows: rows.map((r) => Array.from(r.cells).map((c) => c.textContent.trim())),
    badges: rows.map((r) => { const b = r.querySelector('.ui-badge'); return (Array.from(b.classList).find((c) => c.startsWith('ui-badge-')) || '').replace('ui-badge-', '') + ':' + b.textContent.trim(); }),
    why: rows.map((r) => r.querySelector('.ui-badge').title),
    keys: rows.map((r) => r.getAttribute('data-detail')),
    count: document.getElementById('filteredKindCount').textContent, hidden: document.getElementById('kindListPanel').hidden,
    strip: Array.from(document.querySelectorAll('#diagnostics-content > .ui-findings .ui-finding-title')).map((f) => f.textContent.trim()),
    namespaces: !!document.getElementById('kindNamespaceFilter'),
    only: (document.querySelector('label[for="kind-only-problematic"]') || { textContent: '' }).textContent.trim(),
  };
});
const detail = (frame) => frame.evaluate(() => {
  const v = document.querySelector('.ui-detail:not([hidden])');
  if (!v) return { open: false };
  const section = (name) => Array.from(v.querySelectorAll('details.ui-detail-section')).find((d) => d.querySelector('summary').textContent.trim().startsWith(name));
  const kv = {}; const sum = section('Summary'); if (sum) sum.querySelectorAll('.ui-kv > div').forEach((d) => { kv[d.querySelector('dt').textContent] = d.querySelector('dd').textContent.trim(); });
  const tables = {};
  v.querySelectorAll('details.ui-detail-section').forEach((s) => { const t = s.querySelector('table.ui-table'); if (t) tables[s.querySelector('summary').textContent.trim().replace(/ \d+$/, '')] = Array.from(t.querySelectorAll('tbody tr')).map((r) => Array.from(r.cells).map((c) => c.textContent.trim()).join('|')); });
  const badge = v.querySelector('.ui-detail-badge');
  return {
    open: true, title: v.querySelector('.ui-detail-title').textContent, badge: badge.textContent.trim(), badgeKind: (Array.from((badge.querySelector('.ui-badge') || badge).classList).find((c) => c.startsWith('ui-badge-')) || '').replace('ui-badge-', ''),
    actions: Array.from(v.querySelectorAll('.ui-detail-actions button')).map((b) => b.textContent.trim()), findings: Array.from(v.querySelectorAll('.ui-finding-title')).map((f) => f.textContent),
    kv, tables, wideLabels: sum ? Array.from(sum.querySelectorAll('.ui-kv > div > dt')).filter((dt) => dt.scrollWidth > dt.clientWidth + 1).map((dt) => dt.textContent) : [],
    listHidden: document.getElementById('kindListPanel').hidden, text: v.textContent,
  };
});
// the row is brought to the middle first: with a long Findings strip above the list, a row at the window's lower edge sits under the app's status bar
const openDetail = async (frame, key) => { const cell = frame.locator(`tr[data-detail="${key}"] > td:nth-child(2)`); await cell.evaluate((el) => el.scrollIntoView({ block: 'center' })); await cell.click({ position: { x: 20, y: 10 } }); return titled(frame, key); };
const facets = (frame) => frame.evaluate(() => Object.fromEntries(Array.from(document.querySelectorAll('#kindListPanel select[data-kind-facet]')).map((s) => [s.getAttribute('data-kind-facet'), Array.from(s.options).map((o) => o.value)])));
const setFacet = (frame, key, value) => frame.evaluate(({ key, value }) => { const s = document.querySelector(`#kindListPanel select[data-kind-facet="${key}"]`); s.value = value; s.dispatchEvent(new Event('change', { bubbles: true })); }, { key, value });
const back = (frame) => frame.evaluate(() => { const b = document.querySelector('.ui-detail:not([hidden]) .ui-detail-back'); if (b) b.click(); return !!b; });
const groupPage = (frame) => frame.evaluate(() => ({
  cards: Object.fromEntries(Array.from(document.querySelectorAll('#sosSecuritySummary .ui-card[data-card]')).map((c) => [c.getAttribute('data-card'), (c.querySelector('.ui-stat-value') || c).textContent.trim()])),
  badges: Array.from(document.querySelectorAll('#sosSecuritySummary .ui-card[data-card] .ui-badge')).map((b) => b.textContent.trim()),
  areas: Object.fromEntries(Array.from(document.querySelectorAll('#sosSecurityAreas .ui-card[data-card]')).map((c) => [c.getAttribute('data-card'), c.querySelector('.ui-badge').textContent.trim() + ' ' + c.querySelector('.ui-stat-value').textContent.trim()])),
  note: (document.querySelector('.ui-note') || { textContent: '' }).textContent.trim(),
  strip: Array.from(document.querySelectorAll('#diagnostics-content > .ui-findings .ui-finding-title')).map((f) => f.textContent.trim()),
  buttons: Array.from(document.querySelectorAll('button[data-sub-tab]')).map((b) => b.getAttribute('data-sub-tab')),
}));
// Connections as the user reads it
const conn = (frame) => frame.evaluate((ids) => {
  const rows = Array.from(document.querySelectorAll('#connectionsTable tbody tr.ui-xrow'));
  const chart = (id) => (window.Chart ? window.Chart.getChart(document.getElementById(id)) : null);
  const colours = (c) => (c ? [].concat(c.data.datasets[0].backgroundColor || []).map(String) : []);
  return {
    cols: Array.from(document.querySelectorAll('#connectionsTable thead th')).map((t) => t.textContent.trim()).filter(Boolean),
    rows: rows.slice(0, 400).map((r) => Array.from(r.cells).slice(1).map((c) => c.textContent.trim())),
    badges: Array.from(new Set(rows.map((r) => { const b = r.querySelector('.ui-badge'); return (Array.from(b.classList).find((c) => c.startsWith('ui-badge-')) || '').replace('ui-badge-', '') + ':' + b.textContent.trim(); }))),
    status: document.getElementById('connections-status').textContent.trim(), pages: document.querySelectorAll('#connections-pager button').length,
    strip: Array.from(document.querySelectorAll('#diagnostics-content > .ui-findings .ui-finding-title')).map((f) => f.textContent.trim()),
    charts: ids.map((id) => { const el = document.getElementById(id); const c = chart(id); const r = el.getBoundingClientRect(); return { id, w: Math.round(r.width), h: Math.round(r.height), type: c ? c.config.type : '', n: c ? c.data.labels.length : 0, sum: c ? c.data.datasets[0].data.reduce((a, b) => a + b, 0) : 0, colours: colours(c), label: el.getAttribute('aria-label') || '', role: el.getAttribute('role') }; }),
    stateLabels: (chart('connStateChart') || { data: { labels: [] } }).data.labels,
    filters: Object.fromEntries(['connSearch', 'connState', 'connProto', 'connProcess', 'connLocal', 'connRemote'].map((id) => [id, document.getElementById(id).value])),
    textTables: ['connStateTable', 'connProcessTable', 'connRemoteTable', 'connListenTable'].map((id) => document.querySelectorAll('#' + id + ' tbody tr').length),
  };
}, CHARTS);

try {
  const palette = {};
  for (const theme of ['dark', 'light']) {
    const { context, page, errors, opened } = await open(theme, html);
    check(`${theme}: the sosreport opens`, opened);
    await expandGroup(page, GROUP); await sleep(300);
    const side = await page.evaluate(() => Array.from(document.querySelectorAll('div.cursor-pointer span')).map((el) => el.textContent.trim()));
    const at = side.indexOf(GROUP);
    check(`${theme}: the sidebar lists the nine pages under ${GROUP}`, at >= 0 && JSON.stringify(side.slice(at + 1, at + 1 + SIDEBAR.length)) === JSON.stringify(SIDEBAR.map((p) => p.label)), side.slice(at, at + 10).join(' | '));

    // ---- the group page
    await clickSidebar(page, GROUP);
    const gf = await frameFor(page, 'security');
    if (gf) await sleep(900);
    const g = gf ? await groupPage(gf) : null;
    check(`${theme}: the group page counts the checks on the shared status cards, has a card per page with its badge and a button to it, the Findings of every page named after it, and says what a sosreport cannot show once, in the Findings - not again under the cards`,
      !!g && g.cards.violations === '77 of 79' && g.cards.passed === '2' && g.cards.missing === '0' && g.cards.source === 'Jacarium' && g.badges[0] === 'BAD'
      && Object.keys(g.areas).join() === [...SIDEBAR.slice(1).map((p) => p.key), 'sec_tracked'].join() && g.areas.sec_logins.startsWith('BAD 14 of 14') && g.areas.sec_jobs.startsWith('BAD 10 of 10') && g.areas.sec_selinux.startsWith('BAD 15 of 15')
      && SIDEBAR.every((p) => g.buttons.includes(p.key)) && g.note === '' && g.strip.some((t) => t.startsWith('Logins & Accounts: L2 ')) && g.strip.filter((t) => t.startsWith('A sosreport cannot show')).length === 1, JSON.stringify(g).slice(0, 1200));
    if (gf) { const o = await overflow(gf); check(`${theme}: the group page has no horizontal overflow at 1360`, !o.pageOver && o.bad.length === 0, JSON.stringify(o)); }
    await shot(page, `jacarium-sos-sec-group-${theme}.png`);
    if (OUT && gf) { await gf.evaluate(() => document.getElementById('sosSecuritySummary').scrollIntoView({ block: 'start' })); await sleep(300); await shot(page, `jacarium-sos-sec-group-cards-${theme}.png`); }

    // ---- every page
    for (const p of PAGES) {
      const f = await openTab(page, GROUP, p.label, p.key);
      check(`${theme}: ${p.label} opens`, !!f);
      if (!f) continue;
      const l = await list(f);
      const fc = await facets(f);
      check(`${theme}: ${p.label}: the columns (the source and the reference among them), the planted rows, each result on the shared badge, the Severity and Result selects beside the search, no Namespaces select`,
        JSON.stringify(l.cols) === JSON.stringify(p.cols) && p.has.every((k) => l.keys.includes(k)) && l.badges.every((b) => /^(bad|warn|info|ok|muted):/.test(b)) && !l.hidden && !l.namespaces
        && JSON.stringify(Object.keys(fc)) === JSON.stringify(['severity', 'result']) && l.only === 'Only violations', JSON.stringify({ cols: l.cols, keys: l.keys.slice(0, 14), fc, only: l.only }));
      const src = l.cols.indexOf('Source'), ref = l.cols.indexOf('Reference');
      check(`${theme}: ${p.label}: every row's source reads Jacarium, its reference names the CIS section, the STIG rule, the MITRE technique id or the NIST IR 8547 or SP 800-52 Rev. 2 section (A2 and A14 cite none), and the badge's hover text ends with what the check is based on; the worst rows come first`,
        l.rows.every((r, i) => r[src] === 'Jacarium' && (NOREF.includes(l.keys[i]) ? r[ref] === '-' : /^(CIS \d+(\.\d+)+|STIG RHEL-09-\d{6}|T\d{4}|NIST IR 8547 \d+(\.\d+)+|SP 800-52r2 \d+(\.\d+)+)/.test(r[ref]))) && l.why.every((w, i) => NOREF.includes(l.keys[i]) || /Based on (CIS RHEL 9 Benchmark v2\.0\.0 \d|MITRE ATT&CK T\d{4}|DISA STIG RHEL 9 V2R10 RHEL-09-|NIST IR 8547 \d|NIST SP 800-52 Rev\. 2 \d)/.test(w))
        && (() => { const rank = { bad: 0, warn: 1, info: 2, muted: 3, ok: 4 }; const r = l.badges.map((b) => rank[b.split(':')[0]]); return r[0] === Math.min(...r); })(), JSON.stringify({ row: l.rows[0], why: l.why[0], badges: l.badges.slice(0, 5) }));
      check(`${theme}: ${p.label}: the Findings strip has a line per violation and says what a sosreport cannot show`, l.strip.some((t) => t.startsWith(p.has[0] + ' ') || t.includes(': ' + p.has[0] + ' ')) && l.strip.some((t) => t.startsWith('A sosreport cannot show: memory contents')), JSON.stringify(l.strip.slice(0, 5)));
      let o = await overflow(f);
      check(`${theme}: ${p.label}: no horizontal overflow at 1360`, !o.pageOver && o.bad.length === 0, JSON.stringify(o));
      const short = p.key.replace('sec_', '');
      await shot(page, `jacarium-sos-sec-${short}-findings-${theme}.png`);
      if (OUT) { await f.evaluate(() => document.getElementById('kindListPanel').scrollIntoView({ block: 'start' })); await sleep(300); await shot(page, `jacarium-sos-sec-${short}-list-${theme}.png`); await f.evaluate(() => document.getElementById('diagnostics-content').scrollIntoView({ block: 'start' })); await sleep(200); }

      const total = Number(l.count.match(/\d+/));
      await setFacet(f, 'result', 'Violation');
      let n = await list(f);
      check(`${theme}: ${p.label}: the Result select narrows to the violated checks`, n.keys.length > 0 && n.keys.length <= total && n.badges.every((b) => b.endsWith(':Violation')), JSON.stringify(n.badges));
      const sevCol = l.cols.indexOf('Severity');
      const sev = l.rows[0][sevCol];
      await setFacet(f, 'result', ''); await setFacet(f, 'severity', sev);
      n = await list(f);
      check(`${theme}: ${p.label}: the Severity select narrows to the checks of one severity`, n.keys.length > 0 && (n.keys.length < total || new Set(l.rows.map((r) => r[sevCol])).size === 1) && n.rows.every((r) => r[sevCol] === sev), JSON.stringify(n.rows.map((r) => r[sevCol])));
      await setFacet(f, 'severity', '');
      await setField(f, 'kindSearchInput', p.open); await sleep(500);
      n = await list(f);
      check(`${theme}: ${p.label}: the search narrows the list`, n.keys.includes(p.open) && n.keys.length < total, `${n.keys.join(',')} of ${total}`);
      await setField(f, 'kindSearchInput', ''); await sleep(500);

      const shown = await openDetail(f, p.open);
      const d = shown ? await detail(f) : { open: false };
      check(`${theme}: ${p.label}: a row opens the shared detail page - the check, the severity, the source Jacarium, what it is based on, what is looked at, the secure setting, the remediation - and a table of what was found with the file it was read from`,
        d.open && d.listHidden && d.badge === 'Violation' && !!d.kv.Check && d.kv.Source === 'Jacarium' && /CIS RHEL 9 Benchmark v2\.0\.0 \d|MITRE ATT&CK T\d{4}|DISA STIG RHEL 9|NIST SP 800-52 Rev\. 2 \d/.test(d.kv['Based on'] || '') && !!d.kv['Secure setting'] && !!d.kv.Remediation && !!d.kv.Severity
        && (d.tables.Found || []).length > 0 && d.wideLabels.length === 0 && !d.text.includes(SECRET), JSON.stringify({ badge: d.badge, kv: d.kv, tables: d.tables, wide: d.wideLabels }).slice(0, 1400));
      if (p.key === 'sec_persistence') check(`${theme}: ${p.label}: P3 names the programs and why they matched, never their arguments`, ((d.tables || {}).Found || []).some((r) => r.includes('bash') && r.includes('203.0.113.66:4444')) && !JSON.stringify(d.tables).includes('--token'), JSON.stringify(d.tables));
      if (p.key === 'sec_checks') check(`${theme}: ${p.label}: F4's detail has buttons to the page that shows it and to Network > Connections`, d.actions.includes('Open Firewall & Exposure') && d.actions.includes('Open connections'), JSON.stringify(d.actions));
      await shot(page, `jacarium-sos-sec-${short}-detail-${theme}.png`);
      if (shown) {
        o = await overflow(f);
        check(`${theme}: ${p.label}: the detail has no horizontal overflow at 1360`, !o.pageOver && o.bad.length === 0, JSON.stringify(o));
        if (theme === 'dark') {
          await frameWidth(page, 420);
          o = await overflow(f);
          check(`${theme}: ${p.label}: nor at 420`, !o.pageOver && o.bad.length === 0, JSON.stringify(o));
          await back(f); await sleep(400);
          o = await overflow(f);
          check(`${theme}: ${p.label}: the list has no horizontal overflow at 420`, !o.pageOver && o.bad.length === 0, JSON.stringify(o));
          await frameWidth(page, 1360);
        } else { await back(f); await sleep(300); }
        const again = await list(f);
        check(`${theme}: ${p.label}: Back returns to the list`, !again.hidden && again.keys.length > 0);
        // the two weaker signs of a miner: a connection to a mining pool's port (P14), a load from no package (P15)
        if (p.key === 'sec_persistence') {
          const MINER = [['P14', 'warn:Violation', ['example-cruncher', 'is connected to 203.0.113.140:14444, a port mining pools use'], ['Open connections', 'Open processes']],
            ['P15', 'info:Violation', ['/srv/example/bin/example-cruncher', '187 % of a CPU on average since it started'], ['Open processes']]];
          for (const [id, badge, want, buttons] of MINER) {
            const up = await openDetail(f, id);
            const m = up ? await detail(f) : { open: false, tables: {}, kv: {}, actions: [], text: '' };
            const found = (m.tables.Found || []).join(' ');
            check(`${theme}: ${p.label}: ${id} is on the list with its severity's badge and opens the shared detail - Jacarium, based on ATT&CK T1496.001, the program and the peer or the load, the buttons to ${buttons.join(' and ')} - without a command line, a private peer or a listening port`,
              again.badges[again.keys.indexOf(id)] === badge && m.open && m.badge === 'Violation' && m.kv.Source === 'Jacarium' && (m.kv['Based on'] || '').includes('MITRE ATT&CK T1496.001 (Resource Hijacking: Compute Hijacking)')
              && want.every((w) => found.includes(w)) && buttons.every((b) => m.actions.includes(b)) && !m.text.includes(SECRET) && !found.includes('--key') && !found.includes('10.0.0.20') && !found.includes('203.0.113.76')
              && /Builds, databases, JVMs|A port is a hint, not proof/.test(m.kv.Remediation || ''), JSON.stringify({ badge: again.badges[again.keys.indexOf(id)], kv: m.kv, tables: m.tables, actions: m.actions }).slice(0, 1400));
            await shot(page, `jacarium-sos-sec-persistence-${id.toLowerCase()}-detail-${theme}.png`);
            if (!up) continue;
            o = await overflow(f);
            check(`${theme}: ${p.label}: ${id}'s detail has no horizontal overflow at 1360`, !o.pageOver && o.bad.length === 0, JSON.stringify(o));
            if (theme === 'dark') {
              await frameWidth(page, 420);
              o = await overflow(f);
              check(`${theme}: ${p.label}: ${id}'s detail: nor at 420`, !o.pageOver && o.bad.length === 0, JSON.stringify(o));
              await frameWidth(page, 1360);
            }
            await back(f); await sleep(300);
          }
        }
        // post-quantum readiness (S13): Low, based on NIST IR 8547, said as readiness - not as a break
        if (p.key === 'sec_ssh') {
          const up = await openDetail(f, 'S13');
          const m = up ? await detail(f) : { open: false, tables: {}, kv: {}, actions: [], text: '' };
          const found = (m.tables.Found || []).join(' ');
          check(`${theme}: ${p.label}: S13 is on the list as Low (an info badge) with its NIST reference in the column and opens the shared detail - Jacarium, based on NIST IR 8547 4.1.2, the KexAlgorithms line and what this OpenSSH has, harvest now, decrypt later in plain words, what to change`,
            again.badges[again.keys.indexOf('S13')] === 'info:Violation' && again.rows[again.keys.indexOf('S13')].includes('NIST IR 8547 4.1.2') && m.open && m.badge === 'Violation' && m.kv.Source === 'Jacarium' && m.kv.Severity === 'Low'
            && m.kv['Based on'] === 'NIST IR 8547 4.1.2 (Key Establishment)' && found.includes('KexAlgorithms') && found.includes('no post-quantum key exchange in the list; OpenSSH 8.7 has sntrup761x25519-sha512@openssh.com but does not offer it by default')
            && found.includes('etc/ssh/sshd_config') && (m.kv.About || '').includes('Readiness, not a sign of compromise and not a known break') && (m.kv.About || '').includes('harvest now, decrypt later')
            && (m.kv.Remediation || '').includes('mlkem768x25519-sha256') && m.wideLabels.length === 0, JSON.stringify({ badge: again.badges[again.keys.indexOf('S13')], kv: m.kv, tables: m.tables }).slice(0, 1800));
          await shot(page, `jacarium-sos-sec-ssh-s13-detail-${theme}.png`);
          if (up) {
            o = await overflow(f);
            check(`${theme}: ${p.label}: S13's detail has no horizontal overflow at 1360`, !o.pageOver && o.bad.length === 0, JSON.stringify(o));
            if (theme === 'dark') {
              await frameWidth(page, 420);
              o = await overflow(f);
              check(`${theme}: ${p.label}: S13's detail: nor at 420`, !o.pageOver && o.bad.length === 0, JSON.stringify(o));
              await frameWidth(page, 1360);
            }
            await back(f); await sleep(300);
          }
          // SHA-1 and DSA signatures (S14) and the weakened crypto policy with its subpolicies (S8): rows and details of the same shared page
          for (const [id, sev, refs, based, finds, about] of [
            ['S14', 'Medium', 'CIS 1.6.3 · NIST SP 800-131A Rev. 2 3, 9', 'NIST SP 800-131A Rev. 2 9 (Hash Functions)',
              ['ssh-rsa', 'ssh-dss', 'HostKeyAlgorithms: DSA (a 160-bit key with SHA-1)', 'CASignatureAlgorithms: RSA with SHA-1; TrustedUserCAKeys is set', '/etc/ssh/ssh_host_dsa_key', 'etc/ssh/sshd_config'], 'ssh-rsa is the RSA signature with SHA-1, not the RSA key'],
            ['S8', 'Medium', 'CIS 1.6.1, 1.6.3', 'CIS RHEL 9 Benchmark v2.0.0 1.6.3 (Ensure system wide crypto policy disables sha1 hash and signature support)',
              ['LEGACY', 'SHA1', 'turns SHA-1 back on', 'EXAMPLE-COMPAT', 'a subpolicy of this host that turns on protocol@TLS: TLS1.1, min_rsa_size = 1024', 'etc/crypto-policies/policies/modules/EXAMPLE-COMPAT.pmod'], 'NO-ENFORCE-EMS'],
          ]) {
            const opened = await openDetail(f, id);
            const d = opened ? await detail(f) : { open: false, tables: {}, kv: {}, actions: [], text: '' };
            const found = (d.tables.Found || []).join(' ');
            check(`${theme}: ${p.label}: ${id} is on the list as ${sev} (a warning badge) with its references in the column and opens the shared detail - Jacarium, what it is based on, each thing found with the file it was read from, and its own words`,
              again.badges[again.keys.indexOf(id)] === 'warn:Violation' && again.rows[again.keys.indexOf(id)].includes(refs) && d.open && d.badge === 'Violation' && d.kv.Source === 'Jacarium' && d.kv.Severity === sev
              && (d.kv['Based on'] || '').includes(based) && finds.every((t) => found.includes(t)) && (d.kv.About || '').includes(about) && d.wideLabels.length === 0,
              JSON.stringify({ badge: again.badges[again.keys.indexOf(id)], row: again.rows[again.keys.indexOf(id)], kv: d.kv, tables: d.tables }).slice(0, 1800));
            await shot(page, `jacarium-sos-sec-ssh-${id.toLowerCase()}-detail-${theme}.png`);
            if (opened) {
              o = await overflow(f);
              check(`${theme}: ${p.label}: ${id}'s detail has no horizontal overflow at 1360`, !o.pageOver && o.bad.length === 0, JSON.stringify(o));
              if (theme === 'dark') {
                await frameWidth(page, 420);
                o = await overflow(f);
                check(`${theme}: ${p.label}: ${id}'s detail: nor at 420`, !o.pageOver && o.bad.length === 0, JSON.stringify(o));
                await frameWidth(page, 1360);
              }
              await back(f); await sleep(300);
            }
          }
        }
      }
    }

    // ---- Scheduled Jobs: a row per job, on the same shared page
    {
      const f = await openTab(page, GROUP, JOBS.label, JOBS.key);
      check(`${theme}: ${JOBS.label} opens`, !!f);
      if (f) {
        const l = await list(f);
        const fc = await facets(f);
        const at = (name) => l.cols.indexOf(name);
        const row = (key) => l.rows[l.keys.indexOf(key)] || [];
        check(`${theme}: ${JOBS.label}: a row per job with its source, who it runs as, the schedule, the next and the last run, the program, the file and the checks; the Kind, Result and Check selects beside the search, no Namespaces select`,
          JSON.stringify(l.cols) === JSON.stringify(JOBS.cols) && l.keys.length === 31 && !l.hidden && !l.namespaces && JSON.stringify(Object.keys(fc)) === JSON.stringify(['kind', 'result', 'check'])
          && JSON.stringify(fc.kind) === JSON.stringify(['', 'Cron', 'Anacron', 'At', 'Systemd timer', 'Access control']) && JSON.stringify(fc.check) === JSON.stringify(['', 'J1', 'J2', 'J3', 'J4', 'J5', 'J6', 'J7', 'J8', 'J9', 'J10'])
          && row('etc/cron.d/example-report:1')[at('Runs as')] === 'svcuser' && row('etc/cron.d/example-report:1')[at('Schedule')] === '30 2 * * *' && row('etc/cron.d/example-report:1')[at('Program')] === '/usr/libexec/example-report'
          && row('example-backup.timer')[at('Next run')] === 'Tue 2026-10-13 02:00:00 UTC' && row('example-backup.timer')[at('Last run')] === 'Mon 2026-10-12 02:00:00 UTC' && row('at job 7')[at('Runs as')] === 'apache'
          && row('var/spool/cron/apache:1')[at('Source')] === 'User crontab (/var/spool/cron)' && row('etc/anacrontab:9')[at('Source')] === 'anacron (/etc/anacrontab)', JSON.stringify({ cols: l.cols, n: l.keys.length, fc, row: row('example-backup.timer') }));
        check(`${theme}: ${JOBS.label}: each result on the shared badge - Violation in the worst check's colour first, Pass for a job nothing was found in - and the Checks column names the checks`,
          l.badges.every((b) => /^(bad|warn|info|ok|muted):/.test(b)) && l.badges[0] === 'bad:Violation' && l.badges[l.keys.indexOf('logrotate.timer')] === 'ok:Pass' && row('cache-refresh.timer')[at('Checks')] === 'J1, J8'
          && l.badges[l.keys.indexOf('at job 7')] === 'info:Violation' && row('at job 7')[at('Checks')] === 'J4' && /J1: .*downloads a script and pipes it to a shell/.test(l.why[l.keys.indexOf('cache-refresh.timer')]), JSON.stringify(l.badges.slice(0, 12)));
        check(`${theme}: ${JOBS.label}: the Findings strip has a line per violated check, counts the jobs, says each place a sosreport does not hold and what it cannot show`,
          l.strip.some((t) => t === 'J1 Suspicious scheduled job: 8 found') && l.strip.includes('29 scheduled jobs listed') && l.strip.some((t) => t.startsWith('A sosreport does not hold these places a job can be scheduled'))
          && l.strip.some((t) => t.startsWith('A sosreport cannot show: memory contents')), JSON.stringify(l.strip));
        const pageText = await f.evaluate(() => document.getElementById('diagnostics-content').textContent);
        check(`${theme}: ${JOBS.label}: no command line on the page: not the planted secret, not a job's arguments or the URL it downloads from`, !pageText.includes(SECRET) && !pageText.includes('--env prod') && !pageText.includes('/r.sh') && !pageText.includes('base64 -d'));
        let o = await overflow(f);
        check(`${theme}: ${JOBS.label}: no horizontal overflow at 1360`, !o.pageOver && o.bad.length === 0, JSON.stringify(o));
        await shot(page, `jacarium-sos-sec-jobs-findings-${theme}.png`);
        if (OUT) { await f.evaluate(() => document.getElementById('kindListPanel').scrollIntoView({ block: 'start' })); await sleep(300); await shot(page, `jacarium-sos-sec-jobs-list-${theme}.png`); await f.evaluate(() => document.getElementById('diagnostics-content').scrollIntoView({ block: 'start' })); await sleep(200); }

        await setFacet(f, 'kind', 'At');
        let n = await list(f);
        check(`${theme}: ${JOBS.label}: the Kind select narrows to the at jobs`, n.keys.join() === 'at job 3,at job 7', n.keys.join());
        await setFacet(f, 'kind', ''); await setFacet(f, 'check', 'J1');
        n = await list(f);
        check(`${theme}: ${JOBS.label}: the Check select narrows to the jobs one check found`, n.keys.length === 8 && n.badges.every((b) => b === 'bad:Violation') && n.keys.includes('run-r7c21a9d04e.timer') && n.keys.includes('var/log/cron#1'), n.keys.join());
        await setFacet(f, 'check', ''); await setFacet(f, 'result', 'Pass');
        n = await list(f);
        check(`${theme}: ${JOBS.label}: the Result select narrows to the jobs nothing was found in`, n.keys.length > 0 && n.keys.length < 31 && n.badges.every((b) => b === 'ok:Pass'), JSON.stringify(n.badges));
        await setFacet(f, 'result', '');
        await setField(f, 'kindSearchInput', 'apache'); await sleep(500);
        n = await list(f);
        check(`${theme}: ${JOBS.label}: the search narrows the list (the jobs of one account)`, n.keys.join() === 'at job 7,var/spool/cron/apache:1' || n.keys.join() === 'var/spool/cron/apache:1,at job 7', n.keys.join());
        await setField(f, 'kindSearchInput', ''); await sleep(500);

        // the job's own cell: the columns after it give way on a narrow pane
        await f.locator('tr[data-detail="cache-refresh.timer"] > td:first-child').click({ position: { x: 70, y: 10 } });
        const shown = await titled(f, 'cache-refresh.timer');
        const d = shown ? await detail(f) : { open: false };
        check(`${theme}: ${JOBS.label}: a row opens the shared detail page - the source, who it runs as, the schedule, the runs, the program, what it activates, the file - with a table of the checks that matched and buttons to Security Checks and System > Services; never the command line`,
          d.open && d.listHidden && d.badge === 'Violation' && d.badgeKind === 'bad' && d.kv.Source === 'systemd timer (local: /etc/systemd)' && d.kv['Runs as'] === 'root' && d.kv.Schedule === 'OnBootSec=2min; OnUnitActiveSec=15min' && d.kv.Program === '/bin/sh'
          && d.kv.Activates === 'cache-refresh.service' && d.kv['Read from'] === 'etc/systemd/system/cache-refresh.timer' && (d.tables.Checks || []).length === 2 && d.tables.Checks[0].startsWith('J1|Suspicious scheduled job|High|')
          && d.actions.includes('Open security checks') && d.actions.includes('Open services') && d.wideLabels.length === 0 && !d.text.includes(SECRET) && !d.text.includes('curl'), JSON.stringify({ badge: d.badge, kv: d.kv, tables: d.tables, actions: d.actions, wide: d.wideLabels }).slice(0, 1400));
        await shot(page, `jacarium-sos-sec-jobs-detail-${theme}.png`);
        if (shown) {
          o = await overflow(f);
          check(`${theme}: ${JOBS.label}: the detail has no horizontal overflow at 1360`, !o.pageOver && o.bad.length === 0, JSON.stringify(o));
          if (theme === 'dark') {
            await frameWidth(page, 420);
            o = await overflow(f);
            check(`${theme}: ${JOBS.label}: nor at 420`, !o.pageOver && o.bad.length === 0, JSON.stringify(o));
            await back(f); await sleep(400);
            o = await overflow(f);
            check(`${theme}: ${JOBS.label}: the list has no horizontal overflow at 420`, !o.pageOver && o.bad.length === 0, JSON.stringify(o));
            await frameWidth(page, 1360);
          } else { await back(f); await sleep(300); }
          const again = await list(f);
          check(`${theme}: ${JOBS.label}: Back returns to the list`, !again.hidden && again.keys.length === 31);
        }
      }
      // what a check found is a link to the job's own detail (a key with a slash and a colon in it)
      const cf2 = await openTab(page, GROUP, 'Security Checks', 'sec_checks');
      const shownJ1 = cf2 ? await openDetail(cf2, 'J1') : false;
      const KEY = 'etc/cron.d/sysupdate:1';
      const clicked = shownJ1 ? await cf2.evaluate((key) => { const b = Array.from(document.querySelectorAll('.ui-detail:not([hidden]) button.ui-link')).find((x) => x.textContent.trim() === key); if (b) b.click(); return !!b; }, KEY) : false;
      let landed = false;
      for (let i = 0; i < 6 && clicked && !landed; i++) { const t = await frameFor(page, JOBS.key); await sleep(700); landed = t ? await titled(t, KEY) : false; }
      check(`${theme}: Security Checks: J1 is shown on Scheduled Jobs, and a job it found is a link that opens that job's detail there`, shownJ1 && clicked && landed, JSON.stringify({ shownJ1, clicked, landed }));
      await clickSidebar(page, GROUP); await sleep(500);
    }

    // ---- a check's button to Connections sets that page's own filters (the shared "filters=" cross-link)
    {
      const ff = await openTab(page, GROUP, 'Firewall & Exposure', 'sec_firewall');
      const shownF4 = ff ? await openDetail(ff, 'F4') : false;
      const clicked = shownF4 ? await ff.evaluate(() => { const b = Array.from(document.querySelectorAll('.ui-detail:not([hidden]) .ui-detail-actions button')).find((x) => x.textContent.trim() === 'Open connections'); if (b) b.click(); return !!b; }) : false;
      let linked = null;
      for (let i = 0; i < 6 && clicked && !(linked && linked.filters.connState === 'LISTEN'); i++) { const t = await frameFor(page, 'network_connections'); await sleep(900); linked = t ? await conn(t).catch(() => null) : null; }
      check(`${theme}: Firewall & Exposure: F4's "Open connections" opens Network > Connections filtered to the listening sockets`,
        clicked && !!linked && linked.filters.connState === 'LISTEN' && linked.rows.length > 0 && linked.rows.every((r) => r[1] === 'LISTEN'), JSON.stringify(linked && { f: linked.filters, n: linked.rows.length, status: linked.status }));
      await clickSidebar(page, GROUP); await sleep(500);   // away, so the next open starts from the page's own defaults
    }

    // ---- P14's button to Connections: the established sockets, the pool connections among them
    {
      const pf = await openTab(page, GROUP, 'Processes & Persistence', 'sec_persistence');
      const shownP14 = pf ? await openDetail(pf, 'P14') : false;
      const clicked = shownP14 ? await pf.evaluate(() => { const b = Array.from(document.querySelectorAll('.ui-detail:not([hidden]) .ui-detail-actions button')).find((x) => x.textContent.trim() === 'Open connections'); if (b) b.click(); return !!b; }) : false;
      let linked = null;
      for (let i = 0; i < 6 && clicked && !(linked && linked.filters.connState === 'ESTABLISHED'); i++) { const t = await frameFor(page, 'network_connections'); await sleep(900); linked = t ? await conn(t).catch(() => null) : null; }
      check(`${theme}: Processes & Persistence: P14's "Open connections" opens Network > Connections filtered to the established sockets`,
        clicked && !!linked && linked.filters.connState === 'ESTABLISHED' && linked.rows.length > 0 && linked.rows.every((r) => r[1] === 'ESTABLISHED'), JSON.stringify(linked && { f: linked.filters, n: linked.rows.length, status: linked.status }));
      await clickSidebar(page, GROUP); await sleep(500);
    }

    // ---- Network > Connections
    const cf = await openTab(page, 'Network', 'Connections', 'network_connections');
    check(`${theme}: Network > Connections opens`, !!cf);
    if (cf) {
      await cf.waitForFunction(() => window.Chart && window.Chart.getChart(document.getElementById('connListenChart')) && document.querySelectorAll('#connectionsTable tbody tr.ui-xrow').length > 0, null, { timeout: 20000 }).catch(() => {});
      await sleep(600);
      const c = await conn(cf);
      palette[theme] = c.charts[0].colours.join();
      check(`${theme}: Connections: the Findings strip leads with the warnings (CLOSE_WAIT, SYN_RECV, the port malware is known for, 120 connections from one address)`,
        ['60 sockets in CLOSE_WAIT', '55 sockets in SYN_RECV'].every((t) => c.strip.includes(t)) && c.strip.some((t) => t.includes('to a port malware is known for')) && c.strip.some((t) => t.startsWith('120 connections from one remote address')), JSON.stringify(c.strip));
      check(`${theme}: Connections: four charts draw with a size - the states as a doughnut whose segments add up to every internet socket, the processes, the remote addresses and the listening ports as bars - each canvas an image with a text alternative, the same numbers as tables`,
        c.charts.every((x) => x.w > 150 && x.h > 80 && x.n > 1 && x.role === 'img' && x.label.length > 20) && c.charts[0].type === 'doughnut' && c.charts.slice(1).every((x) => x.type === 'bar')
        && c.charts[0].sum === 271 && c.stateLabels.includes('CLOSE_WAIT') && c.textTables.every((n, i) => n === c.charts[i].n), JSON.stringify({ charts: c.charts.map((x) => [x.id, x.w, x.h, x.type, x.n, x.sum]), tables: c.textTables }));
      check(`${theme}: Connections: the charts' colours are the palette's (none black or transparent)`, c.charts.every((x) => x.colours.length > 0 && x.colours.every((v) => !/^(#000|#000000|rgba?\(0, 0, 0|transparent)/.test(v))), JSON.stringify(c.charts.map((x) => x.colours.slice(0, 3))));
      check(`${theme}: Connections: the table - protocol, state, local and peer address:port, direction, process, PID, user - shows the internet sockets first, a page of 100, the state on the shared badge`,
        JSON.stringify(c.cols) === JSON.stringify(['Protocol', 'State', 'Local address:port', 'Peer address:port', 'Direction', 'Process', 'PID', 'User']) && c.rows.length === 100 && c.filters.connProto === 'inet'
        && c.status === 'Showing 1–100 of 271 sockets (filtered from 276)' && c.pages > 2 && c.badges.every((b) => /^(ok|info|warn|muted):/.test(b)), JSON.stringify({ cols: c.cols, status: c.status, badges: c.badges, pages: c.pages }));
      let o = await overflow(cf);
      check(`${theme}: Connections: no horizontal overflow at 1360`, !o.pageOver && o.bad.length === 0, JSON.stringify(o));
      await shot(page, `jacarium-sos-net-connections-findings-${theme}.png`);
      await cf.evaluate(() => document.getElementById('connections-charts').scrollIntoView({ block: 'start' })); await sleep(400);
      await shot(page, `jacarium-sos-net-connections-graphs-${theme}.png`);
      // the text equivalent of the charts: opened, it fits the page
      await cf.evaluate(() => { const d = document.querySelector('#connections-text details'); d.open = true; d.scrollIntoView({ block: 'start' }); }); await sleep(400);
      o = await overflow(cf);
      const tt = await cf.evaluate(() => Array.from(document.querySelectorAll('#connStateTable tbody tr')).map((r) => r.textContent.trim().replace(/\s+/g, ' ')));
      check(`${theme}: Connections: "The charts as tables" opens to the same numbers as text, without overflow`, tt.includes('CLOSE_WAIT60') && tt.includes('SYN_RECV55') && !o.pageOver && o.bad.length === 0, JSON.stringify({ tt, o }));
      await shot(page, `jacarium-sos-net-connections-graphs-as-tables-${theme}.png`);
      await cf.evaluate(() => { document.querySelector('#connections-text details').open = false; }); await sleep(200);

      // the filters
      await setField(cf, 'connState', 'CLOSE_WAIT'); await sleep(500);
      let n = await conn(cf);
      check(`${theme}: Connections: the State select narrows to the 60 CLOSE_WAIT sockets, on the warning badge`, n.rows.length === 60 && n.rows.every((r) => r[1] === 'CLOSE_WAIT') && n.badges.join() === 'warn:CLOSE_WAIT' && /of 60 sockets/.test(n.status), n.status);
      await setField(cf, 'connState', ''); await setField(cf, 'connProcess', 'sshd'); await sleep(500);
      n = await conn(cf);
      check(`${theme}: Connections: the Process select narrows to a process's sockets`, n.rows.length > 0 && n.rows.every((r) => r[5] === 'sshd'), JSON.stringify(n.rows.slice(0, 3)));
      await setField(cf, 'connProcess', ''); await setField(cf, 'connRemote', '203.0.113.66'); await sleep(700);
      n = await conn(cf);
      check(`${theme}: Connections: the remote field narrows to the connections with one peer`, n.rows.length > 0 && n.rows.length < 10 && n.rows.every((r) => r[3].startsWith('203.0.113.66:')), JSON.stringify(n.rows));
      await setField(cf, 'connRemote', ''); await setField(cf, 'connLocal', ':22'); await sleep(700);
      n = await conn(cf);
      check(`${theme}: Connections: the local field narrows by local address or port`, n.rows.length > 0 && n.rows.every((r) => r[2].includes(':22')), JSON.stringify(n.rows.slice(0, 3)));
      await setField(cf, 'connLocal', ''); await setField(cf, 'connSearch', 'LISTEN.*httpd'); await sleep(700);
      n = await conn(cf);
      check(`${theme}: Connections: the search takes a regular expression over a row's text`, n.rows.length > 0 && n.rows.every((r) => r[1] === 'LISTEN' && r[5] === 'httpd'), JSON.stringify(n.rows.slice(0, 3)));
      await setField(cf, 'connSearch', ''); await setField(cf, 'connProto', ''); await sleep(700);
      n = await conn(cf);
      check(`${theme}: Connections: Protocol "All" adds the unix and netlink sockets`, n.status === 'Showing 1–100 of 276 sockets', n.status);
      await setField(cf, 'connProto', 'inet'); await sleep(500);

      // a click on a chart filters the table
      const seg = await cf.evaluate(() => { const c = window.Chart.getChart(document.getElementById('connStateChart')); const i = c.data.labels.indexOf('SYN_RECV'); const el = c.getDatasetMeta(0).data[i]; const p = el.getCenterPoint ? el.getCenterPoint() : el.tooltipPosition(); document.getElementById('connStateChart').scrollIntoView({ block: 'center' }); return { x: p.x, y: p.y, i }; });
      await sleep(300);
      await cf.locator('#connStateChart').click({ position: { x: seg.x, y: seg.y } }); await sleep(700);
      n = await conn(cf);
      check(`${theme}: Connections: a click on a state's segment filters the table to that state`, n.filters.connState === 'SYN_RECV' && n.rows.length === 55 && n.rows.every((r) => r[1] === 'SYN_RECV'), JSON.stringify({ seg, f: n.filters, rows: n.rows.length }));
      await setField(cf, 'connState', ''); await sleep(400);
      const bar = await cf.evaluate(() => { const c = window.Chart.getChart(document.getElementById('connRemoteChart')); const el = c.getDatasetMeta(0).data[0]; document.getElementById('connRemoteChart').scrollIntoView({ block: 'center' }); return { x: (el.base + el.x) / 2, y: el.y, label: c.data.labels[0] }; });
      await sleep(300);
      await cf.locator('#connRemoteChart').click({ position: { x: bar.x, y: bar.y } }); await sleep(700);
      n = await conn(cf);
      check(`${theme}: Connections: a click on a remote address's bar filters the table to its 120 connections`, n.filters.connRemote === '203.0.113.200' && /of 120 sockets/.test(n.status), JSON.stringify({ bar, f: n.filters, status: n.status }));
      await setField(cf, 'connRemote', ''); await sleep(700);

      // the pager and a row's details
      const went = await cf.evaluate(() => { const b = Array.from(document.querySelectorAll('#connections-pager button')).find((x) => x.textContent.trim() === '2'); if (b) b.click(); return !!b; });
      await sleep(400);
      n = await conn(cf);
      check(`${theme}: Connections: the pager goes to the second page`, went && n.status.startsWith('Showing 101–200 of 271 sockets'), n.status);
      await setField(cf, 'connRemote', '192.0.2.77'); await sleep(700);
      await cf.locator('#connectionsTable tbody tr.ui-xrow').first().click({ position: { x: 200, y: 10 } }); await sleep(400);
      const x = await cf.evaluate(() => { const r = document.querySelector('#connectionsTable tbody tr.ui-xrow'); const p = r.nextElementSibling; const kv = {}; p.querySelectorAll('.ui-kv > div').forEach((d) => { kv[d.querySelector('dt').textContent] = d.querySelector('dd').textContent; }); return { expanded: r.getAttribute('aria-expanded'), hidden: p.hidden, kv, link: (p.querySelector('button.ui-link') || { textContent: '' }).textContent.trim(), sub: (p.querySelector('button.ui-link') || { getAttribute: () => '' }).getAttribute('data-sub-tab'), code: !!p.querySelector('.ui-code, pre, .ui-code-line-text') }; });
      check(`${theme}: Connections: a row opens into its details - the state explained, the two endpoints, the direction, the process with its pid, the user - with a link to the process`,
        x.expanded === 'true' && !x.hidden && /ESTABLISHED \(connected\)/.test(x.kv.State || '') && (x.kv.Peer || '').startsWith('192.0.2.77:') && /incoming/.test(x.kv.Direction || '') && /sshd \(pid \d+\)/.test(x.kv.Process || '') && x.link === 'Open the process' && x.sub === 'processes', JSON.stringify(x));
      await cf.evaluate(() => document.getElementById('connections-panel').scrollIntoView({ block: 'start' })); await sleep(300);
      await shot(page, `jacarium-sos-net-connections-detail-${theme}.png`);
      await setField(cf, 'connRemote', ''); await sleep(700);
      await shot(page, `jacarium-sos-net-connections-list-${theme}.png`);
      if (theme === 'dark') {
        await frameWidth(page, 420);
        o = await overflow(cf);
        check(`${theme}: Connections: no horizontal overflow at 420`, !o.pageOver && o.bad.length === 0, JSON.stringify(o));
        await frameWidth(page, 1360);
      }
    }
    check(`${theme}: no page error`, errors.length === 0, errors.join(' | '));
    await context.close();
  }
  check('the charts take the theme: the doughnut is not coloured the same in dark and light', !!palette.dark && !!palette.light && palette.dark !== palette.light, JSON.stringify(palette));

  // ---- a report that holds nothing these pages read: nothing is shown as passed
  if (renBare.status === 0) {
    const { context, page, errors } = await open('light', bareHtml);
    await expandGroup(page, GROUP); await sleep(300);
    await clickSidebar(page, GROUP);
    const gf = await frameFor(page, 'security');
    if (gf) await sleep(900);
    const g = gf ? await groupPage(gf) : null;
    check('light: the group page over a report that holds one account file: no violation, the three checks it answers passed, the other 76 counted as not judged - not as passed; every page with a check that was not judged is NO DATA, Logins & Accounts with its three passes too',
      !!g && g.cards.violations === '0 of 79' && g.cards.missing === '76' && g.cards.passed === '3' && g.badges[0] === 'NO DATA' && g.badges[2] === 'NO DATA'
      && ['sec_logins', 'sec_ssh', 'sec_persistence', 'sec_jobs', 'sec_selinux', 'sec_firewall', 'sec_tls', 'sec_web'].every((k) => g.areas[k].startsWith('NO DATA 0 of ')), JSON.stringify(g).slice(0, 900));
    await shot(page, 'jacarium-sos-sec-group-missing-light.png');
    const lf = await openTab(page, GROUP, 'Logins & Accounts', 'sec_logins');
    const ll = lf ? await list(lf) : null;
    check('light: Logins & Accounts over that report: the three checks the file answers pass, the eleven others are listed as "Not in this sosreport" on the muted badge - never Pass - the hover text names the files looked for and the Findings the checks left unjudged',
      !!ll && ll.keys.length === 14 && ['L4', 'L5', 'L8'].every((k) => ll.badges[ll.keys.indexOf(k)] === 'ok:Pass') && ll.badges.filter((b) => b === 'muted:Not in this sosreport').length === 11
      && ll.why.filter((w) => /looked for /i.test(w)).length === 11 && ll.strip.some((t) => / in this sosreport: L1.* not judged$/.test(t)), JSON.stringify(ll).slice(0, 1200));
    await shot(page, 'jacarium-sos-sec-logins-missing-light.png');
    const f = await openTab(page, GROUP, 'SSH & Authentication', 'sec_ssh');
    const l = f ? await list(f) : null;
    check('light: SSH & Authentication over that report holds nothing it reads: no list of unjudged rows - the Findings strip says once that none of the 14 checks was judged',
      !!l && l.hidden && l.keys.length === 0 && l.strip[0] === 'Nothing the 14 security checks read is in this sosreport: none judged', JSON.stringify(l).slice(0, 900));
    await shot(page, 'jacarium-sos-sec-ssh-missing-light.png');
    const jf = await openTab(page, GROUP, JOBS.label, JOBS.key);
    const jl = jf ? await list(jf) : null;
    check('light: Scheduled Jobs over that report holds no job and nothing its checks read: no row - the Findings strip says once that none of the 10 checks was judged, then what a sosreport never holds of scheduling; nothing reads Pass or GOOD',
      !!jl && jl.hidden && jl.keys.length === 0 && jl.strip[0] === 'Nothing the 10 security checks read is in this sosreport: none judged' && jl.strip.some((t) => t.startsWith('A sosreport does not hold these places a job can be scheduled'))
      && await jf.evaluate(() => !document.querySelector('.ui-finding-good, .ui-badge-good, .ui-badge-ok')), JSON.stringify(jl).slice(0, 900));
    await shot(page, 'jacarium-sos-sec-jobs-missing-light.png');
    const cf = await openTab(page, 'Network', 'Connections', 'network_connections');
    const empty = cf ? await cf.evaluate(() => ({ strip: Array.from(document.querySelectorAll('.ui-finding-title')).map((x) => x.textContent.trim()), table: !!document.getElementById('connectionsTable'), charts: document.querySelectorAll('canvas').length })) : null;
    check('light: Connections over that report: the Findings strip alone says there is no socket listing; no chart, no table', !!empty && empty.strip.join() === 'No socket listing in this report' && !empty.table && empty.charts === 0, JSON.stringify(empty));
    check('light: no page error on the empty pages', errors.length === 0, errors.join(' | '));
    await context.close();
  }
} finally {
  await stop();
}
console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
