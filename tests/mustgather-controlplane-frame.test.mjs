#!/usr/bin/env node
/*
 * Cluster > Control Plane of a must-gather in the real Diagnostics frame: the shared kinds page
 * (backend/templates/tabs/_kinds.html) over backend/parsers/mustgather/controlplane.py - etcd, kube-apiserver,
 * kube-controller-manager and kube-scheduler, a row each.
 *
 * Static: the tab is registered last under Cluster with an icon the sidebar maps; its template is two lines over the
 * shared page; the parser has no markup, colour or style of its own.
 *
 * Browser (the app in Vite, playwright-core, the synthetic must-gather rendered through Flask like
 * mustgather-scc-frame.test.mjs), dark and light: the sidebar lists the tab after Firing Alerts; the list has its
 * columns and the four components, the worst first, each state the shared badge; the Findings strip holds the planted
 * problems; the search and the problems checkbox filter; no horizontal overflow at 1360 and 420; a row opens the
 * shared detail page - etcd with its Summary, the Nodes, Members and Log warnings tables, the Conditions of the
 * ClusterOperator and its JSON; a pod's link opens Workloads > Pod on that pod; a log row's link opens the Log Viewer
 * with the member's etcd log and the message as the search. A gather without anything of the control plane shows the
 * Findings strip alone.
 *
 * Nothing here copies to the clipboard, and the only processes started are this test's own Vite and Chromium.
 *
 *   node tests/mustgather-controlplane-frame.test.mjs    env: SMOKE_PORT, CONTROLPLANE_OUT (screenshots), SKIP_BROWSER_TESTS=1 (static only)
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


const KEY = 'controlplane', TAB = 'Control Plane', KIND = 'Control plane component', PLURAL = 'control plane components';
const NAMES = ['etcd', 'kube-apiserver', 'kube-controller-manager', 'kube-scheduler'];
const COLS = 'Component,Operator,Revision,Pods ready,Restarts,Log warnings,Status';

// ---------------------------------------------------------------------------
// Static
// ---------------------------------------------------------------------------
{
  const registry = read('backend/log_viewer.py');
  const mg = registry.slice(registry.indexOf("'mustgather': {"));
  const cluster = mg.slice(mg.indexOf("'system': {"), mg.indexOf("'compute': {"));
  const diag = read('src/components/DiagnosticsPage.jsx');
  check('registered last under Cluster with its parser, its icon and its label; the sidebar maps the icon',
    new RegExp(`'alerts': \\{[^}]*\\},[\\s\\S]*'${KEY}': \\{\\s*'module': 'parsers\\.mustgather\\.${KEY}',\\s*'icon': 'fas fa-gauge-high',\\s*'label': '${TAB}'\\s*\\},\\s*\\},\\s*\\},`).test(cluster) && /'fas fa-gauge-high': Gauge,/.test(diag));
  const tpl = read(`backend/templates/tabs/mustgather_${KEY}.html`);
  check('the template is two lines over the shared kinds page, nothing of its own', tpl.split('\n').filter((l) => l.trim() && !l.startsWith('{#')).join('\n') === '{% import "tabs/_kinds.html" as kinds %}\n{{ kinds.page(data, findings) }}');
  const parser = read(`backend/parsers/mustgather/${KEY}.py`);
  check('the parser names the shared pieces only: no markup, no colour, no style; its states come from _kinds.judge',
    /_kinds\.judge\(/.test(parser) && !/<\/?(div|span|table|tr|td|p|a|b|i|br)\b/.test(parser) && !/#[0-9a-fA-F]{6}\b/.test(parser) && !/rgba?\(/.test(parser) && !/style=/.test(parser));
  check('a log pattern is a plain lower-case substring - what the Log Viewer searches for', (parser.match(/^ {4}\('[a-z]+', '[^']+', '([^']+)', '(warn|bad)', '[^']+'\),/gm) || []).length === 7
    && (parser.match(/^ {4}\('[a-z]+', '[^']+', '([^']+)',/gm) || []).every((l) => { const term = l.split("', '")[2].replace(/',$/, ''); return term === term.toLowerCase() && !/[\\^$*+?()[\]|]/.test(term); }));
}
if (process.env.SKIP_BROWSER_TESTS) { console.log(failed ? `\n${failed} check(s) failed` : '\nAll static checks passed (browser part skipped)'); process.exit(failed ? 1 : 0); }
let pw; try { pw = req('playwright-core'); } catch { console.log('SKIP: playwright-core is not installed'); process.exit(failed ? 1 : 0); }
const PYTHON = path.join(REPO, 'backend', 'venv', 'bin', 'python');
if (!fs.existsSync(PYTHON)) { console.log('SKIP: backend/venv missing - cannot render the tabs'); process.exit(failed ? 1 : 0); }

// ---------------------------------------------------------------------------
// The fixture: the synthetic must-gather, the tabs rendered through Flask; the same gather without anything of the control plane beside it
// ---------------------------------------------------------------------------
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'mustgather-controlplane-frame-'));
const gen = spawnSync(PYTHON, [path.join(REPO, 'tests', 'fixtures', 'diagnostics-mock', 'generate.py'), '--out', work, '--no-archives'], { encoding: 'utf8' });
if (gen.status !== 0) { console.log('SKIP: could not build the synthetic diagnostics fixtures: ' + (gen.stderr || '').slice(0, 200)); process.exit(failed ? 1 : 0); }
const NAME = 'must-gather.local.1234567890';
const GATHER = path.join(work, NAME);
const KEYS = [KEY, 'pod', 'log_viewer'];
const render = (fixture, out, keys) => spawnSync(PYTHON, [path.join(REPO, 'tests', 'helpers', 'diagnostics-render.py'), '--out', out, '--fixture', fixture, '--report-type', 'mustgather', '--tabs', ...keys], { encoding: 'utf8' });
const htmlDir = path.join(work, 'html');
const ren = render(GATHER, htmlDir, KEYS);
check('the tab (and Pod, the Log Viewer) renders through Flask over the synthetic must-gather', ren.status === 0, (ren.stderr || '').slice(-400));
if (ren.status !== 0) { console.log(`\n${failed} check(s) failed`); process.exit(1); }
const BARE = path.join(work, 'bare', NAME);
fs.cpSync(GATHER, BARE, { recursive: true });
const GONE = ['etcd_info', 'clusteroperators', 'operator.openshift.io', 'openshift-etcd', 'openshift-kube-apiserver', 'openshift-kube-controller-manager', 'openshift-kube-scheduler'];
const strip = (dir) => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); if (e.isDirectory()) { if (GONE.includes(e.name)) fs.rmSync(p, { recursive: true, force: true }); else strip(p); } } };
strip(BARE);
const bareDir = path.join(work, 'html-bare');
const renBare = render(BARE, bareDir, [KEY]);
check('the tab renders over a gather that holds nothing of the control plane', renBare.status === 0, (renBare.stderr || '').slice(-400));
const html = Object.fromEntries(KEYS.map((k) => [k, fs.readFileSync(path.join(htmlDir, `${k}.html`), 'utf8')]));
const bareHtml = renBare.status === 0 ? { [KEY]: fs.readFileSync(path.join(bareDir, `${KEY}.html`), 'utf8') } : {};
const report = { name: NAME, path: '/tmp/mustgather-controlplane/' + NAME, type: 'mustgather', modified: 1760000000, tabs: JSON.parse(fs.readFileSync(path.join(htmlDir, 'tabs.json'), 'utf8')) };

const PORT = Number(process.env.SMOKE_PORT || 5388);
const OUT = process.env.CONTROLPLANE_OUT || '';   // screenshots of the list and the etcd detail, dark and light, when set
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
    try { localStorage.setItem('whatsNewLastSeen', '99.0.0'); localStorage.setItem('app-theme', JSON.stringify(theme)); localStorage.setItem('diagnosticsReportsDirectory', '/tmp/mustgather-controlplane'); localStorage.removeItem('diagnostics-page-session'); } catch { /* storage off */ }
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
const setField = (frame, selector, value) => frame.evaluate(({ selector, value }) => { const f = document.querySelector(selector); f.value = value; f.dispatchEvent(new Event(f.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })); }, { selector, value });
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
  return {
    cols: Array.from(document.querySelectorAll('#kindListPanel thead th')).map((t) => t.textContent.trim()),
    rows: rows.map((r) => Array.from(r.cells).map((c) => c.textContent.trim()).join('|')),
    badges: rows.map((r) => { const b = r.querySelector('.ui-badge'); return (Array.from(b.classList).find((c) => c.startsWith('ui-badge-')) || '').replace('ui-badge-', '') + ':' + b.textContent.trim(); }),
    why: rows.map((r) => r.querySelector('.ui-badge').title),
    marked: rows.filter((r) => r.classList.contains('ui-row-bad') || r.classList.contains('ui-row-warn')).length,
    keys: rows.map((r) => r.getAttribute('data-detail')),
    count: document.getElementById('filteredKindCount').textContent, hidden: document.getElementById('kindListPanel').hidden,
    strip: Array.from(document.querySelectorAll('#diagnostics-content > .ui-findings .ui-finding')).map((f) => (Array.from(f.querySelectorAll('.ui-badge')).map((b) => b.textContent.trim()).join(',') + ':' + f.querySelector('.ui-finding-title').textContent.trim())),
    stripText: (document.querySelector('#diagnostics-content > .ui-findings') || { textContent: '' }).textContent,
    namespaces: !!document.getElementById('kindNamespaceFilter'), only: !!document.getElementById('kind-only-problematic'),
    facets: Array.from(document.querySelectorAll('#kindListPanel select[data-kind-facet]')).map((s) => s.getAttribute('aria-label') + ': ' + Array.from(s.options).map((o) => o.textContent).join('/')),
    pagerHidden: document.getElementById('kindPaginationControls').hidden,
    sorted: Array.from(document.querySelectorAll('#kindListPanel thead th')).filter((t) => t.getAttribute('aria-sort') && t.getAttribute('aria-sort') !== 'none').map((t) => t.textContent.trim()),
    search: document.getElementById('kindSearchInput').getAttribute('aria-label'),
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
    open: true, title: v.querySelector('.ui-detail-title').textContent, crumbs: Array.from(v.querySelectorAll('.ui-detail-crumb')).map((c) => c.textContent), badge: badge ? badge.textContent.trim() : '', badgeKind: badge ? (Array.from((badge.querySelector('.ui-badge') || badge).classList).find((c) => c.startsWith('ui-badge-')) || '').replace('ui-badge-', '') : '',
    actions: Array.from(v.querySelectorAll('.ui-detail-actions button')).map((b) => b.textContent.trim()),
    sections: Array.from(v.querySelectorAll('details.ui-detail-section > summary')).map((s) => s.textContent.trim()), findings: Array.from(v.querySelectorAll('.ui-finding-title')).map((f) => f.textContent),
    kv, tables, wideLabels: sum ? Array.from(sum.querySelectorAll('.ui-kv > div > dt')).filter((dt) => dt.scrollWidth > dt.clientWidth + 1).map((dt) => dt.textContent) : [], links: Array.from(v.querySelectorAll('button.ui-link[data-tab]')).map((b) => [b.textContent.trim(), b.getAttribute('data-tab'), b.getAttribute('data-sub-tab'), b.getAttribute('data-query')].join('|')),
    emptyText: Array.from(v.querySelectorAll('details.ui-detail-section p.ui-muted')).map((p) => p.textContent),
  };
});
// (the first cell holds the chevron that unfolds the columns a narrow pane hides: the click is on the next cell that is shown)
const openDetail = async (frame, key, title) => { await frame.locator(`tr[data-detail="${key}"] > td:not(:first-child):not(.ui-col-hidden)`).first().click({ position: { x: 20, y: 10 } }); return titled(frame, title); };
// a cross-link or an action of the open detail: click it, wait for the other tab's frame (and its detail, when a title is given)
const follow = async (page, frame, selector, subTab, title) => {
  const clicked = await frame.evaluate((selector) => { const b = document.querySelector('.ui-detail:not([hidden]) ' + selector); if (!b) return false; b.click(); return true; }, selector);
  if (!clicked) return { clicked };
  let target = null, landed = false;
  for (let i = 0; i < 6 && !landed; i++) { target = await frameFor(page, subTab); landed = target ? (title ? await titled(target, title).catch(() => false) : true) : false; }   // the frame is made anew on a tab change
  return { clicked, landed, frame: target, d: landed && title ? await detail(target) : null };
};


try {
  for (const theme of ['dark', 'light']) {
    const { context, page, errors, opened } = await open(theme, html);
    check(`${theme}: the must-gather report opens`, opened);

    // ---- the sidebar
    await expandGroup(page, 'Cluster'); await sleep(300);
    const side = await page.evaluate(() => Array.from(document.querySelectorAll('div.cursor-pointer span')).map((el) => el.textContent.trim()));
    check(`${theme}: the sidebar lists ${TAB} under Cluster after Firing Alerts, before Compute`, side.indexOf(TAB) === side.indexOf('Firing Alerts') + 1 && side.indexOf('Compute') === side.indexOf(TAB) + 1, side.join(','));

    // ---- the list
    let frame = await openTab(page, 'Cluster', TAB, KEY);
    check(`${theme}: the page renders in the frame`, !!frame);
    if (!frame) { await context.close(); continue; }
    await shot(page, `mustgather-etcd-list-${theme}.png`);
    const l = await list(frame);
    check(`${theme}: list: the columns, no namespace filter, the problems checkbox, no select of its own`, l.cols.join(',') === COLS && !l.namespaces && l.only && l.facets.length === 0 && l.search === `Search ${PLURAL}`, JSON.stringify({ c: l.cols, n: l.namespaces, o: l.only, f: l.facets }));
    check(`${theme}: list: the four components, the ones with a problem first, each state the shared badge with its reason on hover`,
      l.rows.join('\n') === ['etcd|Available|7|3/3|0|59|Database near quota', 'kube-apiserver|Progressing|11, 12|3/3|0|-|Progressing', 'kube-controller-manager|Available|9|3/3|6|-|Pod restarting', 'kube-scheduler|Available|8|3/3|0|-|Healthy'].join('\n')
      && l.badges.join(',') === 'warn:Database near quota,warn:Progressing,warn:Pod restarting,ok:Healthy' && l.why[0] === '6.5 GiB of 8.0 GiB on master-2.' && l.marked === 0 && l.count === `4 of 4 ${PLURAL}` && l.pagerHidden, JSON.stringify({ r: l.rows, b: l.badges, w: l.why, c: l.count }));
    check(`${theme}: the Findings strip: the planted problems, the warnings first, the defragmentation hint as INFO, no GOOD line`,
      l.strip.length === 11 && l.strip.slice(0, 10).every((s) => s.startsWith('WARN')) && l.strip[0].endsWith(':36 slow etcd requests logged') && l.strip.includes('WARN:etcd database at 81% of its quota') && l.strip.includes('WARN:kube-apiserver revisions differ across nodes')
      && l.strip.includes('WARN:kube-controller-manager-master-1 restarted 6 times') && l.strip[10] === 'INFO:etcd database file is 54% free space' && l.stripText.includes('Defragmentation would release 3.5 GiB on master-2.'), JSON.stringify(l.strip));
    await setField(frame, '#kindSearchInput', 'progressing'); await sleep(250);
    const searched = await list(frame);
    await setField(frame, '#kindSearchInput', ''); await frame.evaluate(() => { document.getElementById('kind-only-problematic').click(); }); await sleep(250);
    const only = await list(frame);
    await frame.evaluate(() => { document.getElementById('kind-only-problematic').click(); }); await sleep(250);
    check(`${theme}: list: the search finds a component by a cell; the problems checkbox leaves the Healthy one out`, searched.keys.join() === 'kube-apiserver' && /^1 of 4 shown/.test(searched.count) && only.keys.join() === 'etcd,kube-apiserver,kube-controller-manager', JSON.stringify({ s: searched.keys, c: searched.count, o: only.keys }));
    await frame.evaluate(() => { window.sortKindBy('restarts'); window.sortKindBy('restarts'); }); const byRestarts = await list(frame);
    await frame.evaluate(() => window.sortKindBy('state'));
    check(`${theme}: list: a header click sorts - Restarts as numbers, the marker follows; Status returns to the worst first`, byRestarts.keys[0] === 'kube-controller-manager' && byRestarts.sorted.join() === 'Restarts' && (await list(frame)).keys.join() === NAMES.join(), JSON.stringify(byRestarts.keys));
    for (const fw of [1360, 420]) {
      await frameWidth(page, fw);
      const o = await overflow(frame);
      check(`${theme}: the list has no horizontal overflow at ${fw}`, !o.pageOver && o.bad.length === 0, JSON.stringify(o));
    }
    await frameWidth(page, 1360);

    // ---- the etcd detail: a real mouse click on the row
    const shown = await openDetail(frame, 'etcd', 'etcd');
    let d = await detail(frame);
    check(`${theme}: detail: a click on a row opens the shared detail page - the title, the breadcrumb, the state as the badge, the quick actions`,
      shown && d.open && d.title === 'etcd' && d.crumbs.join('/') === `${PLURAL}/etcd` && d.badge === 'Database near quota' && d.badgeKind === 'warn' && d.actions.join(',') === 'Copy name,Copy JSON,Open pods,Open etcd logs', JSON.stringify({ t: d.title, c: d.crumbs, b: d.badge, k: d.badgeKind, a: d.actions }));
    if (d.open) {
      check(`${theme}: detail: the component's findings, then Summary, Nodes, Members, Log warnings, the ClusterOperator's Conditions, the JSON last`,
        d.findings.length === 8 && d.findings.includes('Database near quota') && d.findings.includes('Fragmented') && d.sections.join(' | ').startsWith('Summary | Nodes 3 | Members 3 | Log warnings 11 | Conditions 4') && /JSON$/.test(d.sections[d.sections.length - 1]), JSON.stringify({ f: d.findings, s: d.sections }));
      const want = { Operator: 'Available', Version: '4.16.12', 'Latest revision': '7', 'Node revisions': '7', 'Pods ready': '3 of 3', Members: '3, 3 healthy', Leader: 'master-0', 'Database size': '6.5 GiB, 81% of the 8.0 GiB quota', 'In use': '3.0 GiB (46% of the file)', Alarms: 'none', 'Raft term': '17' };
      check(`${theme}: detail: the Summary - operator, revisions, pods, members, leader, the database against its quota, alarms; no label runs into its value`,
        Object.entries(want).every(([k, v]) => d.kv[k] === v) && !('Namespace' in d.kv) && d.wideLabels.length === 0, JSON.stringify({ kv: d.kv, wide: d.wideLabels }));
      check(`${theme}: detail: Nodes, Members and Log warnings in the shared table; a pod and a log row are links`,
        (d.tables.Nodes || [])[0] === 'master-0|7|-|-|etcd-master-0|Running|0' && /^master-0\|https:\/\/[0-9.]+:2379\|healthy, 9\.123ms\|leader\|6\.5 GiB\|3\.0 GiB\|51234567$/.test((d.tables.Members || [])[0] || '')
        && (d.tables['Log warnings'] || []).includes('etcd-master-1|Late heartbeat|6|Open logs') && d.links.includes('etcd-master-0|workloads|pod|detail=openshift-etcd/etcd-master-0')
        && d.links.some((l) => /^Open logs\|log_collection\|log_viewer\|sources=openshift-etcd%2Fetcd-master-1%2Fetcd&from=2026-\d\d-\d\dT\d\d:\d\d:\d\d&to=2026-\d\d-\d\dT\d\d:\d\d:\d\d&q=failed%20to%20send%20out%20heartbeat$/.test(l)), JSON.stringify({ t: d.tables, l: d.links.slice(0, 6) }));
      const text = await jsonText(frame, `${KIND} JSON`);
      check(`${theme}: detail: the JSON viewer shows the ClusterOperator as the gather holds it and none of the parser's own keys`,
        text.startsWith('{') && text.includes('"kind": "ClusterOperator"') && text.includes('"name": "etcd"') && !/\n {2}"_/.test(text), text.slice(0, 300));
      await frame.evaluate(() => { document.querySelectorAll('.ui-detail:not([hidden]) details.ui-detail-section').forEach((s) => { s.open = !/JSON$/.test(s.querySelector('summary').textContent.trim()); }); window.scrollTo(0, 0); const sc = document.scrollingElement; if (sc) sc.scrollTop = 0; }); await sleep(400);
      await shot(page, `mustgather-etcd-detail-${theme}.png`);
      if (OUT) await page.screenshot({ path: path.join(OUT, `mustgather-etcd-detail-full-${theme}.png`), fullPage: true });
      for (const fw of [1360, 420]) {
        await frameWidth(page, fw);
        const o = await overflow(frame);
        check(`${theme}: the detail has no horizontal overflow at ${fw} with every section open`, !o.pageOver && o.bad.length === 0, JSON.stringify(o));
      }
      await frameWidth(page, 1360);
      await frame.evaluate(() => window.diagDetail.back()); await sleep(500);
      const back = await frame.evaluate(() => ({ list: !document.getElementById('kindListPanel').hidden, detail: document.getElementById('kindDetail').hidden, rows: document.querySelectorAll('#kind-table-body tr').length, focused: document.activeElement && document.activeElement.getAttribute('data-detail') }));
      check(`${theme}: detail: Back returns to the list, the opened row focused`, back.list && back.detail && back.rows === 4 && back.focused === 'etcd', JSON.stringify(back));

      // a component that is rolling out, and the healthy one
      await openDetail(frame, 'kube-apiserver', 'kube-apiserver');
      d = await detail(frame);
      check(`${theme}: detail of kube-apiserver: Progressing, the node that is a revision behind with its target, no etcd section`,
        d.badge === 'Progressing' && d.badgeKind === 'warn' && d.findings.join(',') === 'Progressing,Revisions differ' && d.kv['Node revisions'] === '11, 12' && (d.tables.Nodes || [])[2] === 'master-2|11|12|-|kube-apiserver-master-2|Running|0'
        && !('Members' in d.tables) && !('Leader' in d.kv) && d.actions.join(',') === 'Copy name,Copy JSON,Open pods', JSON.stringify({ b: d.badge, f: d.findings, kv: d.kv, t: d.tables, a: d.actions }));
      await frame.evaluate(() => window.diagDetail.back()); await sleep(400);
      await openDetail(frame, 'kube-scheduler', 'kube-scheduler');
      d = await detail(frame);
      check(`${theme}: detail of kube-scheduler: Healthy (the ok badge), no finding`, d.badge === 'Healthy' && d.badgeKind === 'ok' && d.findings.length === 0 && d.kv['Pods ready'] === '3 of 3', JSON.stringify({ b: d.badge, f: d.findings, kv: d.kv }));
      check(`${theme}: no page error so far`, errors.length === 0, errors.join(' | '));

      // a pod's link: Workloads > Pod, on that pod
      const toPod = await follow(page, frame, 'details.ui-detail-section button.ui-link[data-sub-tab="pod"]', 'pod', 'openshift-kube-scheduler-master-0');
      check(`${theme}: detail: a pod's link opens Workloads > Pod on that pod's detail`, toPod.clicked && toPod.landed && toPod.d.title === 'openshift-kube-scheduler-master-0', JSON.stringify({ c: toPod.clicked, l: toPod.landed }));

      // a log row's link: the Log Viewer, the member's etcd log checked, the message in the search
      frame = await openTab(page, 'Cluster', TAB, KEY);
      if (frame) {
        await openDetail(frame, 'etcd', 'etcd');
        const toLogs = await follow(page, frame, 'details.ui-detail-section button.ui-link[data-query^="sources=openshift-etcd%2Fetcd-master-1%2Fetcd&from="][data-query$="&q=slow%20fdatasync"]', 'log_viewer');
        let lv = null;
        if (toLogs.landed) {
          await toLogs.frame.waitForFunction(() => { const s = document.querySelector('#log-search-input, [data-ui-search]'); return !!s && s.value === '"slow fdatasync"'; }, null, { timeout: 15000 }).catch(() => {});
          // the link's window (the message's first line to its last) is in the From / To times, and the note under the range names it
          await toLogs.frame.waitForFunction(() => { const f = document.getElementById('range-time-from'); return !!f && /^\d\d:\d\d:\d\d$/.test(f.value); }, null, { timeout: 15000 }).catch(() => {});
          lv = await toLogs.frame.evaluate(() => ({ from: (document.getElementById('range-time-from') || {}).value || '', to: (document.getElementById('range-time-to') || {}).value || '', note: (document.getElementById('date-range-note') || {}).textContent || '', checked: Array.from(document.querySelectorAll('.log-file-checkbox:checked')).map((c) => c.getAttribute('data-name')), search: Array.from(document.querySelectorAll('input[type="search"], input[type="text"]')).map((i) => i.value).filter(Boolean) }));
        }
        check(`${theme}: detail: a log row's link lands on the message: From ${lv && lv.from} and To ${lv && lv.to} hold the window from its first line to its last ("${lv && lv.note.slice(0, 60)}")`,
          !!lv && /^\d\d:\d\d:\d\d$/.test(lv.from) && /^\d\d:\d\d:\d\d$/.test(lv.to) && lv.from <= lv.to && /^Window 2026-\d\d-\d\d \d\d:\d\d:\d\d - \d\d:\d\d:\d\d.*from a link/.test(lv.note), JSON.stringify(lv));
        check(`${theme}: detail: a log row's link opens the Log Viewer with that member's etcd log and its rotated files checked and the message as the search`,
          toLogs.clicked && toLogs.landed && !!lv && lv.checked.join() === 'openshift-etcd/etcd-master-1/etcd (current),openshift-etcd/etcd-master-1/etcd (rotated 20261012-114012),openshift-etcd/etcd-master-1/etcd (rotated 20261012-124012)' && lv.search.includes('"slow fdatasync"'), JSON.stringify(lv || toLogs));
      }
    }
    await context.close();

    // ================================================================ a gather without anything of the control plane
    const bare = await open(theme, bareHtml);
    frame = await openTab(bare.page, 'Cluster', TAB, KEY);
    const e = frame ? await list(frame) : null;
    check(`${theme}: a gather without control plane data: the Findings strip alone (the list hidden) - one INFO line that names the places looked for`,
      !!e && e.hidden && e.strip.join('|') === 'INFO:No control plane data in this must-gather' && e.stripText.includes('etcd_info') && bare.errors.length === 0, JSON.stringify(e && { h: e.hidden, s: e.strip, t: e.stripText.slice(0, 400) }));
    await bare.context.close();
  }
} finally {
  await stop();
}
console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
