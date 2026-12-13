#!/usr/bin/env node
/*
 * The must-gather security pages (Security & Certificates > Security Checks, Workload Security, Network Exposure,
 * Authentication, API Server & Encryption, Image Policy, SCC & Admission, Secrets & Config) in the real
 * Diagnostics frame. They are drawn by the shared kinds page (backend/templates/tabs/_kinds.html over
 * backend/parsers/mustgather/_kinds.py): no template, style or script of their own.
 *
 * Static: the eight tabs lead the Security group with an icon the sidebar maps; each template is the two lines
 * over the shared page; the shared page draws a parser's own filters (select[data-kind-facet]) with the shared
 * select; the group page is on the shared status cards, note and buttons, with no styling of its own.
 *
 * Browser (the app in Vite, playwright-core, the synthetic must-gather rendered through Flask like
 * mustgather-kinds-frame.test.mjs): the sidebar lists the tabs; each page has its columns, the planted rows, the
 * result as the shared badge, the Findings strip with what a must-gather cannot show; the search and the page's
 * own selects filter (Workload Security: the shared Namespaces select too); no horizontal overflow at 1360 and
 * 420; a row opens the shared detail page (the Summary, the table of what was found, the cross-links); a check
 * whose input is not in the gather says "Not in this must-gather" with the files looked for, never Pass; the
 * group page counts the checks. No planted secret value is anywhere in a page. Dark and light.
 *
 * Nothing here copies to the clipboard, and the only processes started are this test's own Vite and Chromium.
 *
 *   node tests/mustgather-security-frame.test.mjs    env: SMOKE_PORT, SEC_OUT (screenshots), SKIP_BROWSER_TESTS=1 (static only)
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

const GROUP = 'Security & Certificates';
// key, sidebar label, the list's columns, a row to open (its key and the detail's title), a search that narrows, the page's own selects
const PAGES = [
  { key: 'sec_checks', label: 'Security Checks', cols: ['ID', 'Shown on', 'Check', 'Source', 'Severity', 'Found', 'Result'], open: 'G2', has: ['A1', 'B3', 'W1', 'L1', 'G2'], facets: ['severity', 'result'] },
  { key: 'sec_workloads', label: 'Workload Security', cols: ['Namespace', 'Name', 'Kind', 'SCC', 'Pods', 'Findings', 'Checks', 'Severity'], open: 'sec-demo/legacy-admin', has: ['sec-demo/legacy-admin', 'sec-demo/node-agent', 'sec-demo/frontend', 'sec-demo/sec-report'], facets: ['check', 'severity'], namespaced: true },
  { key: 'sec_network', label: 'Network Exposure', cols: ['ID', 'Check', 'Source', 'Severity', 'Found', 'Result'], open: 'F1', has: ['F1', 'F2', 'W26', 'W27', 'W28'], facets: ['severity', 'result'] },
  { key: 'sec_auth', label: 'Authentication', cols: ['ID', 'Check', 'Source', 'Severity', 'Found', 'Result'], open: 'A1', has: ['A1', 'A2', 'A3', 'A4', 'A5'], facets: ['severity', 'result'] },
  { key: 'sec_apiserver', label: 'API Server & Encryption', cols: ['ID', 'Check', 'Source', 'Severity', 'Found', 'Result'], open: 'B3', has: ['B1', 'B2', 'B3', 'B4', 'B5', 'D7'], facets: ['severity', 'result'] },
  { key: 'sec_images', label: 'Image Policy', cols: ['ID', 'Check', 'Source', 'Severity', 'Found', 'Result'], open: 'C1', has: ['C1', 'C2', 'C3', 'C4', 'C5', 'C6'], facets: ['severity', 'result'] },
  { key: 'sec_admission', label: 'SCC & Admission', cols: ['ID', 'Check', 'Source', 'Severity', 'Found', 'Result'], open: 'A7', has: ['A6', 'A7', 'F3', 'F4', 'F5', 'G5'], facets: ['severity', 'result'] },
  { key: 'sec_secrets', label: 'Secrets & Config', cols: ['ID', 'Check', 'Source', 'Severity', 'Found', 'Result'], open: 'F6', has: ['F6', 'W16', 'X3', 'E1', 'E2', 'E3', 'A8'], facets: ['severity', 'result'] },
  { key: 'sec_rbac', label: 'RBAC', cols: ['ID', 'Check', 'Source', 'Severity', 'Found', 'Result'], open: 'R1', has: ['R1', 'R2', 'R3', 'R4', 'R5', 'R6'], facets: ['severity', 'result'] },
  { key: 'sec_nodes', label: 'Node Configuration', cols: ['ID', 'Check', 'Source', 'Severity', 'Found', 'Result'], open: 'N5', has: ['N1', 'N2', 'N3', 'N4', 'N5', 'N6', 'N7', 'N8'], facets: ['severity', 'result'] },
];

// ---------------------------------------------------------------------------
// Static
// ---------------------------------------------------------------------------
{
  const whole = read('backend/log_viewer.py');
  const registry = whole.slice(whole.indexOf("'mustgather': {"));   // the must-gather registry only: the sosreport's, before it, has a sec_checks page too
  const jsx = read('src/components/DiagnosticsPage.jsx');
  const shared = read('backend/templates/tabs/_kinds.html');
  const group = read('backend/templates/tabs/mustgather_security.html');
  const order = PAGES.map((p) => registry.indexOf(`'${p.key}': {`));
  check('the eight pages are registered in this order, before the CSRs and the TLS secrets, each on its own parser',
    order.every((i) => i > 0) && order.every((i, n) => n === 0 || i > order[n - 1]) && order[order.length - 1] < registry.indexOf("'csr': {", order[0])
    && PAGES.every((p) => new RegExp(`'${p.key}': \\{[^}]*'module': 'parsers\\.mustgather\\.${p.key}'[^}]*'label': '${p.label}'`).test(registry)), order.join(','));
  const icons = PAGES.map((p) => (new RegExp(`'${p.key}': \\{[^}]*'icon': '(fa[srb] fa-[a-z0-9-]+)'`).exec(registry) || [])[1]);
  check('each has an icon of its own that the sidebar maps', icons.every((i) => i && jsx.includes(`'${i}'`)) && new Set(icons).size === icons.length, icons.join(', '));
  check('each template is the two lines over the shared kinds page', PAGES.every((p) => read(`backend/templates/tabs/mustgather_${p.key}.html`).includes('{% import "tabs/_kinds.html" as kinds %}\n{{ kinds.page(data, findings) }}\n')
    && !/<style|<script|style=/.test(read(`backend/templates/tabs/mustgather_${p.key}.html`))));
  check("the shared page draws a parser's own filters with the shared select and filters on the object's facets; still no styling of its own",
    /select aria-label="\{\{ f\.label \}\}" data-kind-facet="\{\{ f\.key \}\}" class="ui-select"/.test(shared) && shared.includes('it.raw._facets') && !/<style|style="|#[0-9a-fA-F]{6}\b|innerHTML/.test(shared));
  check('the group page is on the shared pieces - the status cards, the note, the buttons to the pages, a details table - with no style, colour or markup built from strings',
    group.includes('ui-grid ui-grid-4') && group.includes('ui.note(') && group.includes('ui.open_tab(') && group.includes('ui-details') && !/<style|style="|#[0-9a-fA-F]{6}\b|innerHTML/.test(group));
  check('no security parser carries markup: the pages are data for the shared page', fs.readdirSync(path.join(REPO, 'backend/parsers/mustgather')).filter((f) => /^(sec_|_seccheck)/.test(f)).every((f) => !/<(div|span|table|button)\b/.test(read('backend/parsers/mustgather/' + f))));
}
if (process.env.SKIP_BROWSER_TESTS) { console.log(failed ? `\n${failed} check(s) failed` : '\nAll static checks passed (browser part skipped)'); process.exit(failed ? 1 : 0); }
let pw; try { pw = req('playwright-core'); } catch { console.log('SKIP: playwright-core is not installed'); process.exit(failed ? 1 : 0); }
const PYTHON = path.join(REPO, 'backend', 'venv', 'bin', 'python');
if (!fs.existsSync(PYTHON)) { console.log('SKIP: backend/venv missing - cannot render the tabs'); process.exit(failed ? 1 : 0); }

// ---------------------------------------------------------------------------
// The fixture: the synthetic must-gather, the tabs rendered through Flask; beside it a gather that holds only events
// ---------------------------------------------------------------------------
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'mustgather-security-frame-'));
const gen = spawnSync(PYTHON, [path.join(REPO, 'tests', 'fixtures', 'diagnostics-mock', 'generate.py'), '--out', work, '--no-archives'], { encoding: 'utf8' });
if (gen.status !== 0) { console.log('SKIP: could not build the synthetic diagnostics fixtures: ' + (gen.stderr || '').slice(0, 200)); process.exit(failed ? 1 : 0); }
const NAME = 'must-gather.local.1234567890';
const GATHER = path.join(work, NAME);
const KEYS = ['security', ...PAGES.map((p) => p.key), 'tls_secrets', 'nodes'];
const render = (fixture, out, keys) => spawnSync(PYTHON, [path.join(REPO, 'tests', 'helpers', 'diagnostics-render.py'), '--out', out, '--fixture', fixture, '--report-type', 'mustgather', '--tabs', ...keys], { encoding: 'utf8' });
const htmlDir = path.join(work, 'html');
const ren = render(GATHER, htmlDir, KEYS);
check('the group page and every security page render through Flask over the synthetic must-gather', ren.status === 0, (ren.stderr || '').slice(-400));
if (ren.status !== 0) { console.log(`\n${failed} check(s) failed`); process.exit(1); }
const BARE = path.join(work, 'bare', NAME);
fs.mkdirSync(path.join(BARE, 'namespaces', 'demo', 'core'), { recursive: true });
fs.writeFileSync(path.join(BARE, 'timestamp'), '2026-10-12 14:40:12.123456789 +0000 UTC m=+0.05\n');
fs.writeFileSync(path.join(BARE, 'namespaces', 'demo', 'core', 'events.yaml'), 'kind: EventList\nitems: []\n');
const bareDir = path.join(work, 'html-bare');
const renBare = render(BARE, bareDir, ['security', ...PAGES.map((p) => p.key)]);
check('they render over a gather that holds nothing they read', renBare.status === 0, (renBare.stderr || '').slice(-400));
const html = Object.fromEntries(KEYS.map((k) => [k, fs.readFileSync(path.join(htmlDir, `${k}.html`), 'utf8')]));
const bareHtml = renBare.status === 0 ? Object.fromEntries(['security', ...PAGES.map((p) => p.key)].map((k) => [k, fs.readFileSync(path.join(bareDir, `${k}.html`), 'utf8')])) : {};
const report = { name: NAME, path: '/tmp/mustgather-security/' + NAME, type: 'mustgather', modified: 1760000000, tabs: JSON.parse(fs.readFileSync(path.join(htmlDir, 'tabs.json'), 'utf8')) };
const mockSrc = read('tests/fixtures/diagnostics-mock/mock_security.py');
const MARKERS = ['ENV_MARKER', 'TOKEN_MARKER'].map((n) => (new RegExp(`^${n} = "([^"]+)"`, 'm').exec(mockSrc) || [])[1]);
check('the rendered pages hold the planted workload and no planted secret value: not an environment value, not a ConfigMap value, no key material',
  MARKERS.every(Boolean) && html.sec_workloads.includes('"name": "legacy-admin"') && Object.values(html).every((h) => MARKERS.every((m) => !h.includes(m)) && !h.includes('PLACEHOLDER-not-a-real') && !h.includes('BEGIN CERTIFICATE') && !h.includes('PRIVATE KEY-----'))
  && !Object.values(html).some((h) => h.includes('NOT_EVALUATED')), MARKERS.join(','));

const PORT = Number(process.env.SMOKE_PORT || 5377);
const OUT = process.env.SEC_OUT || '';   // screenshots of each list and one detail of each, dark and light, when set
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
    try { localStorage.setItem('whatsNewLastSeen', '99.0.0'); localStorage.setItem('app-theme', JSON.stringify(theme)); localStorage.setItem('diagnosticsReportsDirectory', '/tmp/mustgather-security'); localStorage.removeItem('diagnostics-page-session'); } catch { /* storage off */ }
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
    if (r.right > w + 1) {
      let clip = null;
      for (let p = el.parentElement; p; p = p.parentElement) { const cs = getComputedStyle(p); if (/(auto|scroll|hidden|clip)/.test(cs.overflowX)) { clip = p; break; } }
      if (!clip || clip.getBoundingClientRect().right > w + 1) bad.push(el.tagName.toLowerCase() + (el.className && typeof el.className === 'string' ? '.' + el.className.split(/\s+/)[0] : '') + ' right ' + Math.round(r.right));
    }
  });
  return { w, pageOver: document.documentElement.scrollWidth > w + 1, bad: bad.slice(0, 6) };
});
const setField = (frame, id, value) => frame.evaluate(({ id, value }) => { const f = document.getElementById(id); if (f.type === 'checkbox') { f.checked = !!value; f.dispatchEvent(new Event('change', { bubbles: true })); } else { f.value = value; f.dispatchEvent(new Event(f.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })); } }, { id, value });
const jsonText = async (frame, title) => {
  const openIt = (title) => { const sec = Array.from(document.querySelectorAll('.ui-detail:not([hidden]) details.ui-detail-section')).find((d) => d.querySelector('summary').textContent.trim() === title); if (!sec) return false; sec.open = true; sec.dispatchEvent(new Event('toggle')); return true; };
  if (!(await frame.evaluate(openIt, title))) return '';
  await sleep(700);
  return frame.evaluate((title) => { const sec = Array.from(document.querySelectorAll('.ui-detail:not([hidden]) details.ui-detail-section')).find((d) => d.querySelector('summary').textContent.trim() === title); return Array.from(sec.querySelectorAll('.ui-code-line-text')).map((l) => l.textContent).join('\n'); }, title);
};
const titled = (f, title) => (f ? f.waitForFunction((title) => { const v = document.querySelector('.ui-detail:not([hidden])'); return !!v && v.querySelector('.ui-detail-title').textContent === title; }, title, { timeout: 30000 }).then(() => true).catch(() => false) : false);
const shot = async (page, name) => { if (OUT) await page.screenshot({ path: path.join(OUT, name), fullPage: false }); };
// the list as the user reads it: the header, every row's cells (a badge with its kind), the status line, the strip
const list = (frame) => frame.evaluate(() => {
  const rows = Array.from(document.querySelectorAll('#kind-table-body tr'));
  const ns = document.getElementById('kindNamespaceFilter');
  return {
    cols: Array.from(document.querySelectorAll('#kindListPanel thead th')).map((t) => t.textContent.trim()),
    rows: rows.map((r) => Array.from(r.cells).map((c) => c.textContent.trim())),
    badges: rows.map((r) => { const b = r.querySelector('.ui-badge'); return (Array.from(b.classList).find((c) => c.startsWith('ui-badge-')) || '').replace('ui-badge-', '') + ':' + b.textContent.trim(); }),
    why: rows.map((r) => r.querySelector('.ui-badge').title),
    keys: rows.map((r) => r.getAttribute('data-detail')),
    count: document.getElementById('filteredKindCount').textContent, hidden: document.getElementById('kindListPanel').hidden,
    strip: Array.from(document.querySelectorAll('#diagnostics-content > .ui-findings .ui-finding-title')).map((f) => f.textContent.trim()),
    namespaces: ns ? Array.from(ns.options).map((o) => o.textContent) : null,
    pagerHidden: document.getElementById('kindPaginationControls').hidden,
    sorted: Array.from(document.querySelectorAll('#kindListPanel thead th')).filter((t) => t.getAttribute('aria-sort') && t.getAttribute('aria-sort') !== 'none').map((t) => t.textContent.trim()),
    search: document.getElementById('kindSearchInput').getAttribute('aria-label'), only: document.querySelector('label[for="kind-only-problematic"]').textContent.trim(),
  };
});
const detail = (frame) => frame.evaluate(() => {
  const v = document.querySelector('.ui-detail:not([hidden])');
  if (!v) return { open: false };
  const section = (name) => Array.from(v.querySelectorAll('details.ui-detail-section')).find((d) => d.querySelector('summary').textContent.trim().startsWith(name));
  const kv = {}; const sum = section('Summary'); if (sum) sum.querySelectorAll('.ui-kv > div').forEach((d) => { kv[d.querySelector('dt').textContent] = d.querySelector('dd').textContent.trim(); });
  const tables = {};
  v.querySelectorAll('details.ui-detail-section').forEach((s) => { const t = s.querySelector('table.ui-table'); if (t) tables[s.querySelector('summary').textContent.trim().replace(/ \d+$/, '')] = Array.from(t.querySelectorAll('tbody tr')).map((r) => Array.from(r.cells).map((c) => { const b = c.querySelector('.ui-badge'); return (b ? '[' + (Array.from(b.classList).find((x) => x.startsWith('ui-badge-')) || '').replace('ui-badge-', '') + ']' : '') + c.textContent.trim(); }).join('|')); });
  const badge = v.querySelector('.ui-detail-badge');
  return {
    open: true, title: v.querySelector('.ui-detail-title').textContent, crumbs: Array.from(v.querySelectorAll('.ui-detail-crumb')).map((c) => c.textContent), badge: badge.textContent.trim(), badgeKind: (Array.from((badge.querySelector('.ui-badge') || badge).classList).find((c) => c.startsWith('ui-badge-')) || '').replace('ui-badge-', ''),
    actions: Array.from(v.querySelectorAll('.ui-detail-actions button')).map((b) => b.textContent.trim()), pos: v.querySelector('.ui-detail-pos').textContent,
    sections: Array.from(v.querySelectorAll('details.ui-detail-section > summary')).map((s) => s.textContent.trim()), findings: Array.from(v.querySelectorAll('.ui-finding-title')).map((f) => f.textContent),
    kv, tables, wideLabels: sum ? Array.from(sum.querySelectorAll('.ui-kv > div > dt')).filter((dt) => dt.scrollWidth > dt.clientWidth + 1).map((dt) => dt.textContent) : [], links: Array.from(v.querySelectorAll('button.ui-link[data-tab]')).map((b) => [b.textContent.trim(), b.getAttribute('data-tab'), b.getAttribute('data-sub-tab'), b.getAttribute('data-query')].join('|')),
    listHidden: document.getElementById('kindListPanel').hidden,
  };
});
const openDetail = async (frame, key, title) => { await frame.locator(`tr[data-detail="${key}"] > td:nth-child(2)`).click({ position: { x: 20, y: 10 } }); return titled(frame, title); };
// a cross-link of the open detail: click it, wait for the other tab's frame and its detail
const follow = async (page, frame, subTab, title) => {
  const clicked = await frame.evaluate((subTab) => { const b = document.querySelector(`.ui-detail:not([hidden]) details.ui-detail-section button.ui-link[data-sub-tab="${subTab}"]`); if (!b) return false; b.click(); return true; }, subTab);
  if (!clicked) return { clicked };
  let target = null, landed = false;
  for (let i = 0; i < 6 && !landed; i++) { target = await frameFor(page, subTab); landed = target ? await titled(target, title).catch(() => false) : false; }   // the frame is made anew on a tab change
  return { clicked, landed, d: landed ? await detail(target) : null };
};

const facets = (frame) => frame.evaluate(() => Object.fromEntries(Array.from(document.querySelectorAll('#kindListPanel select[data-kind-facet]')).map((s) => [s.getAttribute('data-kind-facet'), Array.from(s.options).map((o) => o.value)])));
const setFacet = (frame, key, value) => frame.evaluate(({ key, value }) => { const s = document.querySelector(`#kindListPanel select[data-kind-facet="${key}"]`); s.value = value; s.dispatchEvent(new Event('change', { bubbles: true })); }, { key, value });
const back = (frame) => frame.evaluate(() => { const b = document.querySelector('.ui-detail:not([hidden]) .ui-detail-back'); if (b) b.click(); return !!b; });
const groupPage = (frame) => frame.evaluate(() => ({
  cards: Object.fromEntries(Array.from(document.querySelectorAll('#securityChecksSummary .ui-card[data-card]')).map((c) => [c.getAttribute('data-card'), (c.querySelector('.ui-stat-value') || c).textContent.trim()])),
  badges: Array.from(document.querySelectorAll('#securityChecksSummary .ui-card[data-card] .ui-badge')).map((b) => b.textContent.trim()),
  note: (document.querySelector('.ui-note') || { textContent: '' }).textContent.trim(),
  strip: Array.from(document.querySelectorAll('#diagnostics-content > .ui-findings .ui-finding-title')).map((f) => f.textContent.trim()),
  buttons: Array.from(document.querySelectorAll('button[data-sub-tab]')).map((b) => b.getAttribute('data-sub-tab')),
  notPossible: document.querySelectorAll('#securityNotPossible tbody tr').length,
}));

try {
  for (const theme of ['dark', 'light']) {
    const { context, page, errors, opened } = await open(theme, html);
    check(`${theme}: the must-gather report opens`, opened);
    await expandGroup(page, GROUP); await sleep(300);
    const side = await page.evaluate(() => Array.from(document.querySelectorAll('div.cursor-pointer span')).map((el) => el.textContent.trim()));
    const at = side.indexOf(GROUP);
    check(`${theme}: the sidebar lists the security pages under ${GROUP}, before the tracked issues, the CSRs and the TLS secrets`,
      at >= 0 && JSON.stringify(side.slice(at + 1, at + 1 + PAGES.length + 3)) === JSON.stringify([...PAGES.map((p) => p.label), 'Tracked Issues', 'Certificate Signing Requests', 'TLS Secret Expiration']), side.slice(at, at + 12).join(' | '));

    // ---- the group page
    await clickSidebar(page, GROUP);
    const gf = await frameFor(page, 'security');
    if (gf) await sleep(900);
    const g = gf ? await groupPage(gf) : null;
    check(`${theme}: the group page counts the checks on the shared status cards (violations, passed, not judged, the scope), says what a must-gather cannot show, links to the checks and the workloads and names the 55 StackRox policies it cannot answer`,
      !!g && parseInt(g.cards.violations, 10) > 40 && g.cards.violations.endsWith(' of 119') && Number(g.cards.passed) > 5 && g.cards.missing === '4' && 'scope' in g.cards && g.note.startsWith('A must-gather cannot show: image vulnerabilities, running processes')
      && ['sec_checks', 'sec_workloads'].every((k) => g.buttons.includes(k)) && g.notPossible === 55 && g.strip.some((t) => t.startsWith('Workload Security: W9 ')) && g.strip.filter((t) => t.startsWith('A must-gather cannot show')).length === 1, JSON.stringify(g).slice(0, 900));
    if (gf) { const o = await overflow(gf); check(`${theme}: the group page has no horizontal overflow at 1360`, !o.pageOver && o.bad.length === 0, JSON.stringify(o)); }
    if (theme === 'dark' || OUT) await shot(page, `jacarium-mg-sec-group-${theme}.png`);

    // ---- every page
    for (const p of PAGES) {
      const f = await openTab(page, GROUP, p.label, p.key);
      check(`${theme}: ${p.label} opens`, !!f);
      if (!f) continue;
      const l = await list(f);
      const fc = await facets(f);
      check(`${theme}: ${p.label}: the columns, the planted rows, each with the shared badge, and the page's own selects beside the search${p.namespaced ? ' and the shared Namespaces select' : ' (no Namespaces select)'}`,
        JSON.stringify(l.cols) === JSON.stringify(p.cols) && p.has.every((k) => l.keys.includes(k) || Number((l.count.match(/\d+/g) || []).pop()) > l.keys.length) && l.badges.every((b) => /^(bad|warn|info|ok|muted):/.test(b)) && !l.hidden
        && JSON.stringify(Object.keys(fc)) === JSON.stringify(p.facets) && (l.namespaces !== null) === !!p.namespaced && Object.values(fc).every((o) => o.length > 1 && o[0] === ''), JSON.stringify({ cols: l.cols, keys: l.keys.slice(0, 12), fc, count: l.count }));
      check(`${theme}: ${p.label}: the Findings strip says what a must-gather cannot show; the worst rows come first`,
        l.strip.some((t) => t.startsWith('A must-gather cannot show: image vulnerabilities')) && (() => { const rank = { bad: 0, warn: 1, info: 2, muted: 3, ok: 4 }; const r = l.badges.map((b) => rank[b.split(':')[0]]); return r[0] === Math.min(...r); })(), JSON.stringify({ strip: l.strip.slice(0, 4), badges: l.badges.slice(0, 6) }));
      let o = await overflow(f);
      check(`${theme}: ${p.label}: no horizontal overflow at 1360`, !o.pageOver && o.bad.length === 0, JSON.stringify(o));
      await shot(page, `jacarium-mg-sec-${p.key.replace('sec_', '')}-list-${theme}.png`);
      if (OUT) {   // the table is below the Findings strip: a second picture with it in view
        await f.evaluate(() => document.getElementById('kindListPanel').scrollIntoView({ block: 'start' })); await sleep(300);
        await shot(page, `jacarium-mg-sec-${p.key.replace('sec_', '')}-table-${theme}.png`);
        await f.evaluate(() => document.getElementById('diagnostics-content').scrollIntoView({ block: 'start' })); await sleep(200);
      }

      // the filters: the search, a select of the page, the shared Namespaces select
      const total = Number((l.count.match(/\d+/g) || []).pop());      // "1-100 of 119" on a paged list
      if (p.namespaced) {
        await setField(f, 'kindNamespaceFilter', 'sec-demo');
        let n = await list(f);
        check(`${theme}: ${p.label}: the shared Namespaces select narrows to a namespace - openshift-* namespaces are rows like any other`, JSON.stringify([...n.keys].sort()) === JSON.stringify([...p.has].sort()) && l.namespaces.some((x) => x.startsWith('openshift-')), n.keys.join(','));
        await setFacet(f, 'check', 'W9');
        n = await list(f);
        check(`${theme}: ${p.label}: the Check select narrows to the workloads a check fired on`, JSON.stringify(n.keys) === JSON.stringify(['sec-demo/legacy-admin']) && n.rows[0].join('|').includes('W9'), n.keys.join(','));
        await setFacet(f, 'check', ''); await setFacet(f, 'severity', 'High');
        n = await list(f);
        check(`${theme}: ${p.label}: the Severity select narrows to the workloads with a finding of that severity`, n.keys.includes('sec-demo/legacy-admin') && !n.keys.includes('sec-demo/frontend'), n.keys.join(','));
        await setFacet(f, 'severity', ''); await setField(f, 'kindNamespaceFilter', '');
      } else {
        await setFacet(f, 'result', 'Violation');
        const n = await list(f);
        check(`${theme}: ${p.label}: the Result select narrows to the violated checks`, n.keys.length > 0 && n.keys.length <= total && n.badges.every((b) => b.endsWith(':Violation')), JSON.stringify(n.badges));
        await setFacet(f, 'result', '');
      }
      await setField(f, 'kindSearchInput', p.open.split('/').pop());
      const s = await list(f);
      check(`${theme}: ${p.label}: the search narrows the list`, s.keys.includes(p.open) && s.keys.length < total, `${s.keys.join(',')} of ${total}`);
      await setField(f, 'kindSearchInput', '');

      // the detail
      const title = p.open.split('/').pop();
      const shown = await openDetail(f, p.open, title);
      const d = shown ? await detail(f) : { open: false };
      if (p.namespaced) {
        const rows = (d.tables || {})['Security findings'] || [];
        check(`${theme}: ${p.label}: a row opens the shared detail page - the workload, its kind and namespace, and a table of every finding with the check, StackRox or jacarium, the severity, the container and the field`,
          d.open && d.listHidden && d.kv.Namespace === 'sec-demo' && d.kv.Kind === 'Deployment' && rows.length >= 20 && rows.some((r) => r.startsWith('W1|Privileged Container|StackRox|')) && rows.some((r) => r.startsWith('X2|') && r.includes('|Jacarium|'))
          && rows.some((r) => r.startsWith('W16|') && r.includes('value not shown')) && MARKERS.every((m) => !JSON.stringify(d).includes(m)), JSON.stringify({ kv: d.kv, rows: rows.slice(0, 4), sections: d.sections }).slice(0, 1200));
      } else {
        check(`${theme}: ${p.label}: a row opens the shared detail page - the check, where it comes from, what is looked at, the secure setting and the remediation`,
          d.open && d.listHidden && !!d.kv.Check && !!d.kv.Source && !!d.kv['Secure setting'] && !!d.kv.Severity && d.wideLabels.length === 0, JSON.stringify({ kv: d.kv, sections: d.sections, tables: Object.keys(d.tables || {}) }).slice(0, 1200));
        if (p.key === 'sec_auth') check(`${theme}: ${p.label}: A1's input is not in the gather - the badge says "Not in this must-gather" (never Pass), the detail's finding names what is missing and the files looked for`,
          d.badge === 'Not in this must-gather' && d.badgeKind === 'muted' && d.findings.some((t) => t.startsWith('No Secrets of kube-system in this must-gather')) && (d.kv['Looked for'] || '').includes('namespaces/kube-system/core/secrets.yaml'), JSON.stringify({ badge: d.badge, kind: d.badgeKind, findings: d.findings, kv: d.kv }));
        if (p.key === 'sec_apiserver') check(`${theme}: ${p.label}: B3 is a violation - the shared bad badge, the objects found in a table`, d.badge === 'Violation' && d.badgeKind === 'bad' && (d.tables.Found || []).some((r) => r.includes('profile Old')), JSON.stringify({ badge: d.badge, tables: d.tables }));
        if (p.key === 'sec_rbac') {
          const found = d.tables.Found || [], own = d.tables['Platform (by design)'] || [];
          check(`${theme}: ${p.label}: R1 lists every cluster-admin - the user and the default service account under Found (the violation, 2), the platform's own in a table of their own, each row with its namespace, kind and name and the shared Info badge "Platform (by design)", not counted`,
            d.badge === 'Violation' && d.badgeKind === 'bad' && found.length === 2 && d.kv.Found === '2 objects' && own.length === 2 && own.every((r) => r.endsWith('|[info]Platform (by design)'))
            && own.some((r) => r.startsWith('openshift-example-operator|ClusterRoleBinding|example-operator-admin|')) && own.some((r) => r.includes('Group system:masters is cluster-admin'))
            && !found.some((r) => r.includes('openshift-example-operator') || r.includes('system:masters')) && (d.kv['Platform (by design)'] || '').includes('not counted'), JSON.stringify({ badge: d.badge, kv: d.kv, tables: d.tables }).slice(0, 1400));
        }
        if (p.key === 'sec_secrets') check(`${theme}: ${p.label}: F6 names the ConfigMap and the key, never the value`, (d.tables.Found || []).some((r) => r.includes('value not shown')) && !JSON.stringify(d).includes('PLACEHOLDER'), JSON.stringify(d.tables));
        if (p.key === 'sec_checks') check(`${theme}: ${p.label}: a cluster check links to the page that holds the objects (Nodes)`, d.actions.includes('Open nodes') && d.kv.Page === undefined || d.actions.includes('Open nodes'), JSON.stringify(d.actions));
      }
      await shot(page, `jacarium-mg-sec-${p.key.replace('sec_', '')}-detail-${theme}.png`);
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
      }
    }
    check(`${theme}: no page error`, errors.length === 0, errors.join(' | '));
    await context.close();
  }

  // ---- a gather that holds nothing these pages read: nothing is shown as passed
  if (renBare.status === 0) {
    const { context, page, errors } = await open('light', bareHtml);
    await expandGroup(page, GROUP); await sleep(300);
    await clickSidebar(page, GROUP);
    const gf = await frameFor(page, 'security');
    if (gf) await sleep(900);
    const g = gf ? await groupPage(gf) : null;
    check('light: the group page over a gather that holds nothing: no violation and no GOOD for it, the checks counted as not judged - not as passed - and ACS said to be not in this must-gather',
      !!g && g.cards.violations === '0 of 119' && Number(g.cards.missing) > 70 && Number(g.cards.passed) <= 1 && g.badges[0] === 'NO DATA' && g.strip.some((t) => t.startsWith('ACS not found in this must-gather')), JSON.stringify(g).slice(0, 700));
    await shot(page, 'jacarium-mg-sec-group-empty-light.png');
    for (const p of PAGES.filter((x) => ['sec_auth', 'sec_workloads'].includes(x.key))) {
      const f = await openTab(page, GROUP, p.label, p.key);
      const l = f ? await list(f) : null;
      if (p.key === 'sec_auth') {
        check(`light: ${p.label} over that gather: every check is listed as "Not in this must-gather" on the muted badge, the Findings name what is missing and the checks it leaves unjudged`,
          !!l && l.keys.length === 9 && l.badges.every((b) => b === 'muted:Not in this must-gather') && l.why.every((w) => w.startsWith('looked for ')) && l.strip.some((t) => t === 'No OAuth configuration in this must-gather: A2, A3, A4, A5, A9, A10, A11 not judged'), JSON.stringify(l).slice(0, 900));
        await shot(page, 'jacarium-mg-sec-auth-missing-light.png');
      } else {
        check(`light: ${p.label} over that gather: no workload - the Findings strip alone says there is none and where the parser looked`, !!l && l.hidden && l.strip.some((t) => /^No (workloads|pods)/i.test(t) && t.includes('in this must-gather')), JSON.stringify(l).slice(0, 700));
      }
    }
    check('light: no page error on the empty pages', errors.length === 0, errors.join(' | '));
    await context.close();
  }
} finally {
  await stop();
}
console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
