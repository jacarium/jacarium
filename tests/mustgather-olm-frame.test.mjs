#!/usr/bin/env node
/*
 * Workloads > ClusterServiceVersion and Workloads > Subscription of a must-gather in the real Diagnostics frame
 * (backend/templates/tabs/mustgather_clusterserviceversion.html, mustgather_subscription.html over
 * backend/parsers/mustgather/clusterserviceversion.py, subscription.py).
 *
 * Static: the two tabs are registered under Workloads, labelled by their kind, with icons the sidebar maps; the
 * templates are on the shared pieces (the Findings strip, the filter bar, the shared table, the pager, the detail
 * page, k8sDetail.page with its Conditions / Events / Field ownership / JSON viewer) with no styling of their own
 * (no style attribute, no colour, no <style>, no innerHTML); the shared Conditions table knows a Subscription's
 * conditions (True is the problem); the Events page and an owner link open the two kinds.
 *
 * Browser (the app in Vite, playwright-core, the synthetic must-gather rendered through Flask like
 * mustgather-configmap-frame.test.mjs): the sidebar lists both tabs under Workloads after Secret; each list has its
 * columns and the planted objects, the worst first, the status as the shared badge; the search, the namespace
 * select and the checkboxes filter, a header click sorts; a row opens the shared detail page - the breadcrumb, the
 * badge, the quick actions, the object's Findings, the Summary, the sections and the JSON viewer with the whole
 * object; a Subscription's installed CSV is a link that opens that CSV's detail, a CSV copy links its original;
 * "Open subscriptions" searches the Subscription page; Back returns to the list; no horizontal overflow at 1360
 * and 420; a gather without any shows the Findings strip alone; dark and light.
 *
 * Nothing here copies to the clipboard, and the only processes started are this test's own Vite and Chromium.
 *
 *   node tests/mustgather-olm-frame.test.mjs      env: SMOKE_PORT, OLM_OUT (screenshots), SKIP_BROWSER_TESTS=1 (static only)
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
const AUDIT = 'example-audit-operator.v2.0.0', CACHE = 'example-cache-operator.v0.9.0', LEDGER = 'example-ledger-operator.v1.4.2';
// the two pages: the registry key, the label, the ids of the template
const CSV = { key: 'clusterserviceversion', label: 'ClusterServiceVersion', panel: 'csvListPanel', body: 'csv-table-body', view: 'csvDetail', search: 'csvSearchInput', ns: 'csvNamespaceFilter', count: 'filteredCsvCount', size: 'csvPageSizeSelect', pager: 'csvPaginationControls' };
const SUB = { key: 'subscription', label: 'Subscription', panel: 'subListPanel', body: 'sub-table-body', view: 'subDetail', search: 'subSearchInput', ns: 'subNamespaceFilter', count: 'filteredSubCount', size: 'subPageSizeSelect', pager: 'subPaginationControls' };

// ---------------------------------------------------------------------------
// Static
// ---------------------------------------------------------------------------
{
  const registry = read('backend/log_viewer.py');
  // the must-gather registry's own groups: the sosreport registry before it has a 'security' group too
  const mustgather = registry.slice(registry.indexOf("'mustgather': {"));
  const workloads = mustgather.slice(mustgather.indexOf("'workloads': {"), mustgather.indexOf("'security': {"));
  check('the registry lists ClusterServiceVersion and Subscription under Workloads, after the Secret, labelled by their kind',
    /'secret': \{[\s\S]*'clusterserviceversion': \{\s*'module': 'parsers\.mustgather\.clusterserviceversion',\s*'icon': 'fas fa-puzzle-piece',\s*'label': 'ClusterServiceVersion'\s*\},\s*'subscription': \{\s*'module': 'parsers\.mustgather\.subscription',\s*'icon': 'fas fa-rss',\s*'label': 'Subscription'/.test(workloads));
  const diag = read('src/components/DiagnosticsPage.jsx');
  check('the sidebar maps both tabs\' icons', /'fas fa-puzzle-piece': Puzzle,/.test(diag) && /'fas fa-rss': Rss,/.test(diag) && /\bPuzzle, Rss\b[^}]*\} from 'lucide-react'/.test(diag));
  const stateful = read('backend/templates/tabs/mustgather_statefulset.html');
  for (const p of [CSV, SUB]) {
    const tpl = read(`backend/templates/tabs/mustgather_${p.key}.html`);
    check(`${p.label}: the template is on the shared pieces - the Findings strip, the filter bar with the page's search field, the shared table, the pager, the detail page and the shared detail (k8sDetail.page)`,
      /ui\.findings\(findings\)/.test(tpl) && /ui\.filter_bar\(\)/.test(tpl) && /data-ui-search/.test(tpl) && /<table class="ui-table">/.test(tpl) && /diagPager\.render/.test(tpl) && new RegExp(`ui\\.detail_page\\('${p.view}'\\)`).test(tpl)
      && /detail\.k8s_detail_script\(\)/.test(tpl) && /return K\.page\(view, \{/.test(tpl) && /D\.register\(\w+ListPanel, document\.getElementById\('\w+Detail'\), \{ rows: 'tbody tr\[data-detail\]', render: \w+ \}\);/.test(tpl) && !/diagCode\.render/.test(tpl));
    check(`${p.label}: the rows are drawn like the Stateful Sets' (the same row class), the status is the shared badge (ui-badge-<kind>) and the tables of the detail are the shared ones (diagDetail.table)`,
      tpl.includes('row.className = "cursor-pointer border-b hover:bg-gray-50 dark:hover:bg-gray-800";') && stateful.includes('row.className = "cursor-pointer border-b hover:bg-gray-50 dark:hover:bg-gray-800";')
      && tpl.includes("badge.className = 'ui-badge ui-badge-' + it.state.kind;") && /D\.table\(\[/.test(tpl) && !/<table(?! class="ui-table">)/.test(tpl));
    check(`${p.label}: the template has no styling of its own: no style attribute, no <style>, no colour value, no innerHTML, no request`, !/\sstyle=/.test(tpl) && !/<style/.test(tpl) && !/#[0-9a-fA-F]{3,8}\b/.test(tpl) && !/rgba?\(/.test(tpl) && !/\.style\./.test(tpl) && !/innerHTML/.test(tpl) && !/fetch\(|diagnosticsApiRequest/.test(tpl));
    check(`${p.label}: the verdict is the parser's (_state): the list, the detail's badge and the Findings read one rule`, /return raw\._state \|\|/.test(tpl) && /badge: \{ kind: it\.state\.kind, text: it\.state\.text \}/.test(tpl) && new RegExp(`obj\\['_state'\\] = state`).test(read(`backend/parsers/mustgather/${p.key}.py`)));
  }
  const shared = read('backend/templates/tabs/_detail.html');
  check('the shared Conditions table knows a Subscription\'s conditions: a failure that is True is bad, an install plan under way is a warning',
    /CatalogSourcesUnhealthy: true, ResolutionFailed: true, InstallPlanFailed: true, InstallPlanMissing: true, BundleUnpackFailed: true \};/.test(shared) && /var busyKinds = \{ InstallPlanPending: true, BundleUnpacking: true \};/.test(shared) && /busyKinds\[type\] \? \(ok \? 'warn' : 'ok'\)/.test(shared));
  check('an owner that is a ClusterServiceVersion or a Subscription is a link to its page, and so is the object of an event',
    /OWNER_TABS = \{[^}]*ClusterServiceVersion: \['workloads', 'clusterserviceversion'\], Subscription: \['workloads', 'subscription'\]/.test(shared) && /OBJECT_TABS = \{[^}]*ClusterServiceVersion: \['workloads', 'clusterserviceversion'\], Subscription: \['workloads', 'subscription'\]/.test(read('backend/templates/tabs/mustgather_events.html')));
  check('the files are read like the Config Maps\' and the Secrets\': the shared reader, only inside the gather, up to its size limit, in both shapes',
    /_objects\.candidates\(root, plural, GROUP\)/.test(read('backend/parsers/mustgather/_olm.py')) && /_objects\.load\(root, path, kind, MAX_FILE_BYTES\)/.test(read('backend/parsers/mustgather/_olm.py'))
    && /files = \[os\.path\.join\(base, group, plural \+ '\.yaml'\)\]/.test(read('backend/parsers/mustgather/_objects.py')) && /def candidates\(root, plural, group='core'\):/.test(read('backend/parsers/mustgather/_objects.py')));
  check('the Workloads group page sums both parsers', /SUBS = \([^)]*'secret', 'clusterserviceversion', 'subscription'[,)]/.test(read('backend/parsers/mustgather/workloads.py')));
}
if (process.env.SKIP_BROWSER_TESTS) { console.log(failed ? `\n${failed} check(s) failed` : '\nAll static checks passed (browser part skipped)'); process.exit(failed ? 1 : 0); }
let pw; try { pw = req('playwright-core'); } catch { console.log('SKIP: playwright-core is not installed'); process.exit(failed ? 1 : 0); }
const PYTHON = path.join(REPO, 'backend', 'venv', 'bin', 'python');
if (!fs.existsSync(PYTHON)) { console.log('SKIP: backend/venv missing - cannot render the tabs'); process.exit(failed ? 1 : 0); }

// ---------------------------------------------------------------------------
// The fixture: the synthetic must-gather, the tabs rendered through Flask; a gather without any OLM object beside it
// ---------------------------------------------------------------------------
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'mustgather-olm-frame-'));
const gen = spawnSync(PYTHON, [path.join(REPO, 'tests', 'fixtures', 'diagnostics-mock', 'generate.py'), '--out', work, '--no-archives'], { encoding: 'utf8' });
if (gen.status !== 0) { console.log('SKIP: could not build the synthetic diagnostics fixtures: ' + (gen.stderr || '').slice(0, 200)); process.exit(failed ? 1 : 0); }
const NAME = 'must-gather.local.1234567890';
const GATHER = path.join(work, NAME);
const KEYS = [CSV.key, SUB.key, 'deployment', 'pod'];
const render = (fixture, out, keys) => spawnSync(PYTHON, [path.join(REPO, 'tests', 'helpers', 'diagnostics-render.py'), '--out', out, '--fixture', fixture, '--report-type', 'mustgather', '--tabs', ...keys], { encoding: 'utf8' });
const htmlDir = path.join(work, 'html');
const ren = render(GATHER, htmlDir, KEYS);
check('the ClusterServiceVersion, Subscription, Deployment and Pods tabs render through Flask over the synthetic must-gather', ren.status === 0, (ren.stderr || '').slice(-400));
if (ren.status !== 0) { console.log(`\n${failed} check(s) failed`); process.exit(1); }
// the same gather without its operators.coreos.com directories: the empty state
const BARE = path.join(work, 'bare', NAME);
fs.cpSync(GATHER, BARE, { recursive: true });
const strip = (dir) => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { if (!e.isDirectory()) continue; const p = path.join(dir, e.name); if (e.name === 'operators.coreos.com') fs.rmSync(p, { recursive: true, force: true }); else strip(p); } };
strip(BARE);
const bareDir = path.join(work, 'html-bare');
const renBare = render(BARE, bareDir, [CSV.key, SUB.key]);
check('both tabs render over a gather that holds no OLM object', renBare.status === 0, (renBare.stderr || '').slice(-400));
const html = Object.fromEntries(KEYS.map((k) => [k, fs.readFileSync(path.join(htmlDir, `${k}.html`), 'utf8')]));
const bareHtml = renBare.status === 0 ? Object.fromEntries([CSV.key, SUB.key].map((k) => [k, fs.readFileSync(path.join(bareDir, `${k}.html`), 'utf8')])) : {};
const report = { name: NAME, path: '/tmp/mustgather-olm/' + NAME, type: 'mustgather', modified: 1760000000, tabs: JSON.parse(fs.readFileSync(path.join(htmlDir, 'tabs.json'), 'utf8')) };
check('the rendered pages hold the objects and no icon image data', html[CSV.key].includes(`"name": "${AUDIT}"`) && html[SUB.key].includes('"name": "example-mesh-operator"') && !html[CSV.key].includes('iVBORw0KGgo'));

const PORT = Number(process.env.SMOKE_PORT || 5365);
const OUT = process.env.OLM_OUT || '';   // screenshots of each list and one detail of each, dark and light, when set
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
    try { localStorage.setItem('whatsNewLastSeen', '99.0.0'); localStorage.setItem('app-theme', JSON.stringify(theme)); localStorage.setItem('diagnosticsReportsDirectory', '/tmp/mustgather-olm'); localStorage.removeItem('diagnostics-page-session'); } catch { /* storage off */ }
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
// the list as the user reads it: the header, every row's cells (a badge with its kind), the status line, the strip
const list = (frame, p) => frame.evaluate((p) => {
  const badgeKind = (el) => { const b = el.querySelector('.ui-badge'); return b ? (Array.from(b.classList).find((c) => c.startsWith('ui-badge-')) || '').replace('ui-badge-', '') : ''; };
  return {
    cols: Array.from(document.querySelectorAll(`#${p.panel} thead th`)).map((t) => t.textContent.trim()),
    rows: Array.from(document.querySelectorAll(`#${p.body} tr`)).map((r) => Array.from(r.cells).map((c) => c.textContent.trim())),
    badges: Array.from(document.querySelectorAll(`#${p.body} tr`)).map((r) => { const b = r.querySelector('.ui-badge'); return badgeKind(r) + ':' + (b ? b.textContent.trim() : '') + ':' + (b ? b.title : ''); }),
    keys: Array.from(document.querySelectorAll(`#${p.body} tr`)).map((r) => r.getAttribute('data-detail')),
    count: document.getElementById(p.count).textContent, hidden: document.getElementById(p.panel).hidden,
    strip: Array.from(document.querySelectorAll('#diagnostics-content > .ui-findings .ui-finding-title')).map((f) => f.textContent.trim()),
    namespaces: Array.from(document.getElementById(p.ns).options).map((o) => o.textContent),
    pagerHidden: document.getElementById(p.pager).hidden,
  };
}, p);
const setField = (frame, id, value) => frame.evaluate(({ id, value }) => { const f = document.getElementById(id); if (f.type === 'checkbox') { f.checked = !!value; f.dispatchEvent(new Event('change', { bubbles: true })); } else { f.value = value; f.dispatchEvent(new Event(f.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })); } }, { id, value });
const detail = (frame, p) => frame.evaluate((p) => {
  const v = document.querySelector('.ui-detail:not([hidden])');
  if (!v) return { open: false };
  const section = (name) => Array.from(v.querySelectorAll('details.ui-detail-section')).find((d) => d.querySelector('summary').textContent.trim().startsWith(name));
  const kv = {}; const sum = section('Summary'); if (sum) sum.querySelectorAll('.ui-kv > div').forEach((d) => { kv[d.querySelector('dt').textContent] = d.querySelector('dd').textContent.trim(); });
  const table = (name) => { const s = section(name); return s ? Array.from(s.querySelectorAll('tbody tr')).map((r) => Array.from(r.cells).map((c) => { const b = c.querySelector('.ui-badge'); return (b ? '[' + (Array.from(b.classList).find((x) => x.startsWith('ui-badge-')) || '').replace('ui-badge-', '') + ']' : '') + c.textContent.trim(); }).join('|')) : null; };
  const badge = v.querySelector('.ui-detail-badge');
  return {
    open: true, title: v.querySelector('.ui-detail-title').textContent, crumbs: Array.from(v.querySelectorAll('.ui-detail-crumb')).map((c) => c.textContent), badge: badge.textContent.trim(), badgeKind: (Array.from((badge.querySelector('.ui-badge') || badge).classList).find((c) => c.startsWith('ui-badge-')) || '').replace('ui-badge-', ''),
    actions: Array.from(v.querySelectorAll('.ui-detail-actions button')).map((b) => b.textContent.trim()), pos: v.querySelector('.ui-detail-pos').textContent,
    sections: Array.from(v.querySelectorAll('details.ui-detail-section > summary')).map((s) => s.textContent.trim()), findings: Array.from(v.querySelectorAll('.ui-finding-title')).map((f) => f.textContent),
    kv, links: sum ? Array.from(sum.querySelectorAll('button.ui-link[data-tab]')).map((b) => [b.textContent.trim(), b.getAttribute('data-tab'), b.getAttribute('data-sub-tab'), b.getAttribute('data-query')].join('|')) : [],
    conditions: table('Conditions'), requirements: table('Requirements'), crds: table('Owned custom resource definitions'), health: table('Catalog health'),
    listHidden: document.getElementById(p.panel).hidden,
  };
}, p);
const jsonText = async (frame, title) => {
  const openIt = (title) => { const sec = Array.from(document.querySelectorAll('.ui-detail:not([hidden]) details.ui-detail-section')).find((d) => d.querySelector('summary').textContent.trim() === title); if (!sec) return false; sec.open = true; sec.dispatchEvent(new Event('toggle')); return true; };
  if (!(await frame.evaluate(openIt, title))) return '';
  await sleep(700);
  return frame.evaluate((title) => { const sec = Array.from(document.querySelectorAll('.ui-detail:not([hidden]) details.ui-detail-section')).find((d) => d.querySelector('summary').textContent.trim() === title); return Array.from(sec.querySelectorAll('.ui-code-line-text')).map((l) => l.textContent).join('\n'); }, title);
};
const titled = (f, title) => (f ? f.waitForFunction((title) => { const v = document.querySelector('.ui-detail:not([hidden])'); return !!v && v.querySelector('.ui-detail-title').textContent === title; }, title, { timeout: 30000 }).then(() => true).catch(() => false) : false);
const shot = async (page, name) => { if (OUT) await page.screenshot({ path: path.join(OUT, name), fullPage: false }); };

try {
  for (const theme of ['dark', 'light']) {
    const { context, page, errors, opened } = await open(theme, html);
    check(`${theme}: the must-gather report opens`, opened);

    // ---- the sidebar
    await expandGroup(page, 'Workloads'); await sleep(300);
    const side = await page.evaluate(() => Array.from(document.querySelectorAll('div.cursor-pointer span')).map((el) => el.textContent.trim()));
    check(`${theme}: the sidebar lists ClusterServiceVersion and Subscription under Workloads, after Secret`, side.indexOf('ClusterServiceVersion') === side.indexOf('Secret') + 1 && side.indexOf('Subscription') === side.indexOf('Secret') + 2 && side.indexOf('Workloads') < side.indexOf('Secret') && side.indexOf('Subscription') < side.indexOf('Security & Certificates'), side.join(' | '));

    // ================================================================ ClusterServiceVersion
    let frame = await openTab(page, 'Workloads', CSV.label, CSV.key);
    check(`${theme}: the ClusterServiceVersion page renders in the frame`, !!frame);
    if (!frame) { await context.close(); continue; }
    await shot(page, `clusterserviceversion-list-1360-${theme}.png`);
    let l = await list(frame, CSV);
    check(`${theme}: CSV list: Namespace, Name, Display name, Version, Phase, Replaces, Age; the four planted CSVs and the tracked issue's operator (mock_tracked.py), the Failed one first, then by namespace and name`,
      l.cols.join(',') === 'Namespace,Name,Display name,Version,Phase,Replaces,Age' && l.keys.join(',') === [`demo-app/${AUDIT}`, `demo-app/${CACHE}`, `demo-app/${LEDGER}`, 'external-secrets-operator/external-secrets-operator.v1.0.0', `payments-demo/${LEDGER}`].join(',')
      && l.rows[0].join('|') === `demo-app|${AUDIT}|Example Audit Operator|2.0.0|Failed|-|3 h 10 min` && l.rows[1].join('|') === `demo-app|${CACHE}|Example Cache Operator|0.9.0|Succeeded|example-cache-operator.v0.8.3|12 d` && l.count === '5 of 5 ClusterServiceVersions' && !l.hidden, JSON.stringify(l));
    check(`${theme}: CSV list: the phase is the shared status badge - Failed bad (its reason and message as the title), Succeeded ok`, l.badges[0] === 'bad:Failed:InstallCheckFailed: install timeout' && l.badges.slice(1).every((b) => b.startsWith('ok:Succeeded:')), JSON.stringify(l.badges));
    check(`${theme}: CSV list: the page's Findings strip names the Failed CSV; the namespace select lists the three namespaces`, l.strip.join('|') === `demo-app/${AUDIT}: Failed` && l.namespaces.join(',') === 'All,demo-app,external-secrets-operator,payments-demo', JSON.stringify({ s: l.strip, n: l.namespaces }));
    await setField(frame, CSV.search, 'LEDGER'); const byName = (await list(frame, CSV)).keys.join(',');
    await setField(frame, 'csv-hide-copies', true); l = await list(frame, CSV); const noCopies = l.keys.join(','); const status = l.count;
    await setField(frame, CSV.search, ''); const allNoCopies = (await list(frame, CSV)).keys.length;
    await setField(frame, 'csv-hide-copies', false);
    await setField(frame, CSV.search, 'no-such-thing'); const none = (await list(frame, CSV)).rows.length; await setField(frame, CSV.search, '');
    check(`${theme}: CSV list: the search finds by name (any case); "Hide copies" leaves the original; the status says the filters; nothing matches nothing`,
      byName === `demo-app/${LEDGER},payments-demo/${LEDGER}` && noCopies === `payments-demo/${LEDGER}` && status === '1 of 5 shown · filter: copies hidden, search "LEDGER"' && allNoCopies === 4 && none === 0, JSON.stringify({ byName, noCopies, status, allNoCopies, none }));
    await setField(frame, CSV.ns, 'payments-demo'); const inNs = (await list(frame, CSV)).keys.join(','); await setField(frame, CSV.ns, '');
    await setField(frame, 'csv-only-problematic', true); const onlyBad = (await list(frame, CSV)).keys.join(','); await setField(frame, 'csv-only-problematic', false);
    check(`${theme}: CSV list: the namespace select and "Only not Succeeded" filter the list`, inNs === `payments-demo/${LEDGER}` && onlyBad === `demo-app/${AUDIT}`, JSON.stringify({ inNs, onlyBad }));
    await frame.evaluate(() => window.sortCsvBy('age')); const byAge = (await list(frame, CSV)).rows.map((r) => r[6]).join(',');
    await frame.evaluate(() => window.sortCsvBy('version')); const byVersion = (await list(frame, CSV)).rows.map((r) => r[3]).join(',');
    await frame.evaluate(() => window.sortCsvBy('version')); const byVersionDesc = (await list(frame, CSV)).rows.map((r) => r[3]).join(',');
    await frame.evaluate(() => window.sortCsvBy('phase'));
    check(`${theme}: CSV list: a header click sorts (Age: youngest first; Version, again: reversed)`, byAge === '3 h 10 min,12 d,12 d,12 d,40 d' && byVersion === '0.9.0,1.0.0,1.4.2,1.4.2,2.0.0' && byVersionDesc === '2.0.0,1.4.2,1.4.2,1.0.0,0.9.0', JSON.stringify({ byAge, byVersion, byVersionDesc }));
    await setField(frame, CSV.size, '50');
    check(`${theme}: CSV list: rows per page keeps the list (5 rows fit one page: no pager drawn)`, (await list(frame, CSV)).rows.length === 5 && (await list(frame, CSV)).pagerHidden);
    await setField(frame, CSV.size, '100');
    for (const fw of [1360, 420]) {
      await frameWidth(page, fw);
      const o = await overflow(frame);
      check(`${theme}: the CSV list has no horizontal overflow at ${fw}`, !o.pageOver && o.bad.length === 0, JSON.stringify(o));
    }
    await frameWidth(page, 1360);

    // ---- the detail of the Failed CSV: a real mouse click on the name's text
    await frame.locator(`tr[data-detail="demo-app/${AUDIT}"] > td:nth-child(2)`).click({ position: { x: 20, y: 10 } });
    await titled(frame, AUDIT);
    let d = await detail(frame, CSV);
    check(`${theme}: CSV detail: a click on a row opens the shared detail page - the title, the breadcrumb ClusterServiceVersions / namespace / name, the phase as the badge, the quick actions; the list is hidden`,
      d.open && d.title === AUDIT && d.crumbs.join('/') === `ClusterServiceVersions/demo-app/${AUDIT}` && d.badge === 'Failed' && d.badgeKind === 'bad' && d.actions.join(',') === 'Copy name,Copy JSON,Open subscriptions,Open pods' && d.pos === '1 of 5' && d.listHidden, JSON.stringify({ t: d.title, c: d.crumbs, b: d.badge, k: d.badgeKind, a: d.actions, p: d.pos }));
    check(`${theme}: CSV detail: the sections, in the order of every Workloads detail: Summary, Conditions, Requirements, Owned CRDs, Events, Field ownership, the JSON`,
      d.open && d.sections.join(' | ') === 'Summary | Conditions 4 | Requirements 3 | Owned custom resource definitions 1 | Events 0 | Field ownership 2 | ClusterServiceVersion JSON', d.open && d.sections.join(' | '));
    check(`${theme}: CSV detail: its own Findings lead with the failed phase`, d.open && d.findings[0] === 'Phase Failed: InstallCheckFailed', d.open && d.findings.join(' | '));
    check(`${theme}: CSV detail: the Summary - namespace, display name, version, phase with its reason, the message, provider, install modes, created; its deployment a link to the Deployment's detail`,
      d.kv.Namespace === 'demo-app' && d.kv['Display name'] === 'Example Audit Operator' && d.kv.Version === '2.0.0' && d.kv.Phase === 'Failed (InstallCheckFailed)' && d.kv.Message === 'install timeout' && d.kv.Provider === 'Example Org'
      && d.kv['Install modes'] === 'OwnNamespace, SingleNamespace, AllNamespaces' && d.kv.Created === '2026-10-12 11:30:12 (3 h 10 min before the gather)' && d.links.includes('example-audit-operator|workloads|deployment|detail=demo-app/example-audit-operator') && !('Copy of' in d.kv), JSON.stringify({ kv: d.kv, links: d.links }));
    check(`${theme}: CSV detail: Conditions is the phase history in the shared table, each phase its badge (the last one Failed, bad, with its reason and message)`,
      !!d.conditions && d.conditions.length === 4 && d.conditions[0].startsWith('[warn]Pending|RequirementsUnknown|') && d.conditions[3] === '[bad]Failed|InstallCheckFailed|install timeout|2026-10-12 11:36:12', JSON.stringify(d.conditions));
    check(`${theme}: CSV detail: the requirements with their status badges, the owned CRD`, !!d.requirements && d.requirements.length === 3 && d.requirements[0].startsWith('CustomResourceDefinition|audittrails.example.com|apiextensions.k8s.io/v1|[ok]Present|') && d.crds.join() === 'AuditTrail|audittrails.example.com|v1|AuditTrail instance', JSON.stringify({ r: d.requirements, c: d.crds }));
    const csvJson = await jsonText(frame, 'ClusterServiceVersion JSON');
    let parsed = null; try { parsed = JSON.parse(csvJson); } catch { /* checked below */ }
    check(`${theme}: CSV detail: the JSON viewer shows the whole object (metadata, spec with its install strategy, status with its conditions), the icon as its size, none of the parser's own keys`,
      !!parsed && parsed.kind === 'ClusterServiceVersion' && parsed.metadata.name === AUDIT && parsed.spec.install.spec.deployments[0].name === 'example-audit-operator' && parsed.status.conditions.length === 4 && parsed.status.requirementStatus.length === 3
      && parsed.spec.icon[0].base64data === '(70 B, not shown)' && !Object.keys(parsed).some((k) => k.startsWith('_')), csvJson.slice(0, 300));
    await frame.evaluate(() => { document.querySelectorAll('.ui-detail:not([hidden]) details.ui-detail-section').forEach((s) => { if (!/JSON$/.test(s.querySelector('summary').textContent.trim())) s.open = true; }); }); await sleep(300);
    await frame.evaluate(() => { const s = Array.from(document.querySelectorAll('.ui-detail:not([hidden]) details.ui-detail-section')).find((x) => /JSON$/.test(x.querySelector('summary').textContent.trim())); if (s) s.open = false; window.scrollTo(0, 0); const sc = document.scrollingElement; if (sc) sc.scrollTop = 0; }); await sleep(300);
    await shot(page, `clusterserviceversion-detail-1360-${theme}.png`);
    for (const fw of [1360, 420]) {
      await frameWidth(page, fw);
      await frame.evaluate(() => { document.querySelectorAll('.ui-detail:not([hidden]) details.ui-detail-section').forEach((s) => { s.open = true; }); }); await sleep(300);
      const o = await overflow(frame);
      check(`${theme}: the CSV detail has no horizontal overflow at ${fw} with every section open`, !o.pageOver && o.bad.length === 0, JSON.stringify(o));
    }
    await frameWidth(page, 1360);
    await frame.evaluate(() => window.diagDetail.back()); await sleep(500);
    const back = await frame.evaluate((p) => ({ list: !document.getElementById(p.panel).hidden, detail: document.getElementById(p.view).hidden, rows: document.querySelectorAll(`#${p.body} tr`).length, focused: document.activeElement && document.activeElement.getAttribute('data-detail') }), CSV);
    check(`${theme}: CSV detail: Back returns to the list (five rows), the opened row focused`, back.list && back.detail && back.rows === 5 && back.focused === `demo-app/${AUDIT}`, JSON.stringify(back));
    // the copy: named as one, its original a link that opens the original's detail in this page
    await frame.evaluate((k) => window.diagLinks.applyQuery('detail=' + k), `demo-app/${LEDGER}`);
    await titled(frame, LEDGER);
    d = await detail(frame, CSV);
    check(`${theme}: CSV detail: the cross-link query "detail=<ns>/<name>" opens the copy - a finding and the Summary name the original (a link), the spec is said to be there`,
      d.open && d.crumbs.join('/') === `ClusterServiceVersions/demo-app/${LEDGER}` && d.badge === 'Succeeded' && d.badgeKind === 'ok' && d.findings.includes(`A copy of payments-demo/${LEDGER}`) && d.kv['Copy of'] === `payments-demo/${LEDGER}`
      && d.links.includes(`payments-demo/${LEDGER}|workloads|clusterserviceversion|detail=payments-demo/${LEDGER}`) && /in the original/.test(d.kv.Spec || '') && d.kv.Replaces === 'example-ledger-operator.v1.4.1', JSON.stringify({ c: d.crumbs, f: d.findings, kv: d.kv, l: d.links }));
    await frame.evaluate(() => { document.querySelector('.ui-detail:not([hidden]) button.ui-link[data-sub-tab="clusterserviceversion"]').click(); });
    // the link opens the tab again with its query: the frame may be a new one
    let onOriginal = false;
    for (let i = 0; i < 60 && !onOriginal; i++) {
      await sleep(250);
      frame = await frameFor(page, CSV.key);
      try { onOriginal = !!frame && await frame.evaluate((crumb) => { const v = document.querySelector('.ui-detail:not([hidden])'); return !!v && Array.from(v.querySelectorAll('.ui-detail-crumb')).map((c) => c.textContent).join('/') === crumb; }, `ClusterServiceVersions/payments-demo/${LEDGER}`); } catch { /* the frame is being replaced */ }
    }
    d = onOriginal ? await detail(frame, CSV) : { open: false, kv: {}, links: [] };
    check(`${theme}: CSV detail: the copy's link opens the original's detail (no "Copy of", its deployment listed)`, onOriginal && !('Copy of' in d.kv) && d.links.includes('example-ledger-operator|workloads|deployment|detail=payments-demo/example-ledger-operator'), JSON.stringify({ onOriginal, kv: d.kv, l: d.links }));
    // "Open subscriptions": the Subscription page searched for the CSV
    await frame.evaluate(() => { Array.from(document.querySelectorAll('.ui-detail:not([hidden]) .ui-detail-actions button')).find((b) => b.textContent.trim() === 'Open subscriptions').click(); });
    let subs = await frameFor(page, SUB.key);
    if (subs) await sleep(900);
    const found = subs ? await subs.evaluate(() => ({ rows: Array.from(document.querySelectorAll('tbody tr[data-detail]')).map((r) => r.getAttribute('data-detail')), search: (document.querySelector('[data-ui-search]') || {}).value })) : null;
    check(`${theme}: "Open subscriptions" opens the Subscription page searched for the CSV: the subscription that installed it`, !!found && found.search === LEDGER && found.rows.join(',') === 'payments-demo/example-ledger-operator', JSON.stringify(found));

    // ================================================================ Subscription
    subs = await openTab(page, 'Workloads', SUB.label, SUB.key);
    check(`${theme}: the Subscription page renders in the frame`, !!subs);
    if (!subs) { await context.close(); continue; }
    await setField(subs, SUB.search, ''); await sleep(300);
    await shot(page, `subscription-list-1360-${theme}.png`);
    l = await list(subs, SUB);
    check(`${theme}: Subscription list: Namespace, Name, Package, Channel, Source, Approval, Installed CSV, Current CSV, State; the five planted ones and the tracked issue's, the failed first, then the pending upgrade, then the rest`,
      l.cols.join(',') === 'Namespace,Name,Package,Channel,Source,Approval,Installed CSV,Current CSV,State' && l.keys.join(',') === 'payments-demo/example-backup-operator,payments-demo/example-mesh-operator,demo-app/example-cache-operator,demo-app/example-audit-operator,external-secrets-operator/openshift-external-secrets-operator,payments-demo/example-ledger-operator'
      && l.rows[0].join('|') === 'payments-demo|example-backup-operator|example-backup-operator|stable|example-retired-catalog|Automatic|-|example-backup-operator.v3.1.0|UpgradePending'
      && l.rows[1].join('|') === 'payments-demo|example-mesh-operator|example-mesh-operator|fast|example-partner-catalog|Automatic|-|-|ResolutionFailed'
      && l.rows[2].join('|') === `demo-app|example-cache-operator|example-cache-operator|stable|example-catalog|Manual|${CACHE}|example-cache-operator.v0.10.0|UpgradePending`
      && l.rows[5].join('|') === `payments-demo|example-ledger-operator|example-ledger-operator|stable|example-catalog|Automatic|${LEDGER}|${LEDGER}|AtLatestKnown` && l.count === '6 of 6 Subscriptions' && !l.hidden, JSON.stringify(l));
    check(`${theme}: Subscription list: the state is the shared status badge - a failed condition bad, UpgradePending warn (the install plan that waits as the title), AtLatestKnown ok`,
      l.badges[0].startsWith('bad:UpgradePending:InstallPlanMissing: ReferencedInstallPlanNotFound; CatalogSource example-retired-catalog is not in payments-demo') && l.badges[1].startsWith('bad:ResolutionFailed:ResolutionFailed: ErrorPreventedResolution') && l.badges[2] === 'warn:UpgradePending:install plan install-x4k9q waits for Manual approval' && l.badges[3].startsWith('ok:AtLatestKnown:') && l.badges[4].startsWith('ok:AtLatestKnown:'), JSON.stringify(l.badges));
    check(`${theme}: Subscription list: the Findings strip names the failed and the pending ones, worst first, then the install plans that are gone`, l.strip.join('|') === 'payments-demo/example-backup-operator: UpgradePending|payments-demo/example-mesh-operator: ResolutionFailed|demo-app/example-cache-operator: UpgradePending|2 install plans not in the must-gather' && l.namespaces.join(',') === 'All,demo-app,external-secrets-operator,payments-demo', JSON.stringify(l.strip));
    await setField(subs, SUB.search, 'manual'); const byApproval = (await list(subs, SUB)).keys.join(',');
    await setField(subs, SUB.search, 'v0.10.0'); l = await list(subs, SUB); const byCsv = l.keys.join(','); const subStatus = l.count; await setField(subs, SUB.search, '');
    await setField(subs, SUB.ns, 'demo-app'); const subInNs = (await list(subs, SUB)).keys.join(','); await setField(subs, SUB.ns, '');
    await setField(subs, 'sub-only-problematic', true); const subOnly = (await list(subs, SUB)).keys.join(','); await setField(subs, 'sub-only-problematic', false);
    check(`${theme}: Subscription list: the search reads the approval and the CSVs; the namespace select and "Only not at latest" filter`,
      byApproval === 'demo-app/example-cache-operator' && byCsv === 'demo-app/example-cache-operator' && subStatus === '1 of 6 shown · filter: search "v0.10.0"' && subInNs === 'demo-app/example-cache-operator,demo-app/example-audit-operator'
      && subOnly === 'payments-demo/example-backup-operator,payments-demo/example-mesh-operator,demo-app/example-cache-operator', JSON.stringify({ byApproval, byCsv, subStatus, subInNs, subOnly }));
    await subs.evaluate(() => window.sortSubBy('channel')); const byChannel = (await list(subs, SUB)).rows.map((r) => r[3]).join(',');
    await subs.evaluate(() => window.sortSubBy('channel')); const byChannelDesc = (await list(subs, SUB)).rows.map((r) => r[3]).join(',');
    await subs.evaluate(() => window.sortSubBy('state'));
    check(`${theme}: Subscription list: a header click sorts (Channel, again: reversed)`, byChannel === 'alpha,fast,stable,stable,stable,stable-v1' && byChannelDesc === 'stable-v1,stable,stable,stable,fast,alpha', JSON.stringify({ byChannel, byChannelDesc }));
    for (const fw of [1360, 420]) {
      await frameWidth(page, fw);
      const o = await overflow(subs);
      check(`${theme}: the Subscription list has no horizontal overflow at ${fw}`, !o.pageOver && o.bad.length === 0, JSON.stringify(o));
    }
    await frameWidth(page, 1360);

    // ---- the detail of the upgrade that waits for approval
    await subs.locator('tr[data-detail="demo-app/example-cache-operator"] > td:nth-child(2)').click({ position: { x: 20, y: 10 } });
    await titled(subs, 'example-cache-operator');
    d = await detail(subs, SUB);
    check(`${theme}: Subscription detail: the shared detail page - the title, the breadcrumb Subscriptions / namespace / name, the state as the badge, the quick actions; the list is hidden`,
      d.open && d.title === 'example-cache-operator' && d.crumbs.join('/') === 'Subscriptions/demo-app/example-cache-operator' && d.badge === 'UpgradePending' && d.badgeKind === 'warn' && d.actions.join(',') === 'Copy name,Copy JSON,Open ClusterServiceVersions,Open pods' && d.pos === '3 of 6' && d.listHidden, JSON.stringify({ t: d.title, c: d.crumbs, b: d.badge, k: d.badgeKind, a: d.actions, p: d.pos }));
    check(`${theme}: Subscription detail: the sections, in the order of every Workloads detail: Summary, Conditions, Events, Field ownership, Catalog health, the JSON`, d.open && d.sections.join(' | ') === 'Summary | Conditions 2 | Events 0 | Field ownership 2 | Catalog health 1 | Subscription JSON', d.open && d.sections.join(' | '));
    check(`${theme}: Subscription detail: the Summary - package, channel, source, approval, the CSVs (each a link to its detail), the state with its reason, the install plan`,
      d.kv.Namespace === 'demo-app' && d.kv.Package === 'example-cache-operator' && d.kv.Channel === 'stable' && d.kv.Source === 'example-catalog in demo-app' && d.kv['Install plan approval'] === 'Manual' && d.kv['Starting CSV'] === CACHE
      && d.kv['Installed CSV'] === CACHE && d.kv['Current CSV'] === 'example-cache-operator.v0.10.0' && d.kv.State === 'UpgradePending (install plan install-x4k9q waits for Manual approval)' && d.kv['Install plan'] === 'install-x4k9q'
      && d.links.filter((x) => x.includes('|clusterserviceversion|')).join(',') === `${CACHE}|workloads|clusterserviceversion|detail=demo-app/${CACHE},example-cache-operator.v0.10.0|workloads|clusterserviceversion|detail=demo-app/example-cache-operator.v0.10.0`
      && d.links.includes('example-catalog in demo-app|workloads|catalogsource|detail=demo-app/example-catalog') && d.links.includes('install-x4k9q|workloads|installplan|detail=demo-app/install-x4k9q') && d.findings[0] === 'State UpgradePending', JSON.stringify({ kv: d.kv, links: d.links, f: d.findings }));
    check(`${theme}: Subscription detail: Conditions is the shared table - a healthy catalog ok, an install plan that is pending a warning (not the green of a True)`,
      !!d.conditions && d.conditions.length === 2 && d.conditions[0].startsWith('CatalogSourcesUnhealthy|[ok]False|AllCatalogSourcesHealthy|') && d.conditions[1].startsWith('InstallPlanPending|[warn]True|RequiresApproval|'), JSON.stringify(d.conditions));
    check(`${theme}: Subscription detail: the catalog health with its badge`, !!d.health && d.health.join() === 'example-catalog|demo-app|[ok]Healthy|2026-10-12 14:10:12', JSON.stringify(d.health));
    const subJson = await jsonText(subs, 'Subscription JSON');
    parsed = null; try { parsed = JSON.parse(subJson); } catch { /* checked below */ }
    check(`${theme}: Subscription detail: the JSON viewer shows the whole object (spec, status with its conditions and install plan), none of the parser's own keys`,
      !!parsed && parsed.kind === 'Subscription' && parsed.spec.installPlanApproval === 'Manual' && parsed.status.conditions.length === 2 && parsed.status.installPlanRef.name === 'install-x4k9q' && parsed.status.state === 'UpgradePending' && !Object.keys(parsed).some((k) => k.startsWith('_')), subJson.slice(0, 300));
    await subs.evaluate(() => { document.querySelectorAll('.ui-detail:not([hidden]) details.ui-detail-section').forEach((s) => { s.open = !/JSON$/.test(s.querySelector('summary').textContent.trim()); }); window.scrollTo(0, 0); }); await sleep(300);
    await shot(page, `subscription-detail-1360-${theme}.png`);
    for (const fw of [1360, 420]) {
      await frameWidth(page, fw);
      await subs.evaluate(() => { document.querySelectorAll('.ui-detail:not([hidden]) details.ui-detail-section').forEach((s) => { s.open = true; }); }); await sleep(300);
      const o = await overflow(subs);
      check(`${theme}: the Subscription detail has no horizontal overflow at ${fw} with every section open`, !o.pageOver && o.bad.length === 0, JSON.stringify(o));
    }
    await frameWidth(page, 1360);
    // the failed one: Previous walks the list's order; its conditions are red where True is the problem
    await subs.evaluate(() => { document.querySelector('.ui-detail:not([hidden]) [data-detail-prev]').click(); });
    await titled(subs, 'example-mesh-operator');
    d = await detail(subs, SUB);
    check(`${theme}: Subscription detail: Previous opens the failed one - a bad badge, its conditions bad where True is the problem, its catalog Unhealthy, no CSV installed`,
      d.open && d.badge === 'ResolutionFailed' && d.badgeKind === 'bad' && d.pos === '2 of 6' && !!d.conditions && d.conditions[0].startsWith('CatalogSourcesUnhealthy|[bad]True|UnhealthyCatalogSourceFound|') && d.conditions[1].startsWith('ResolutionFailed|[bad]True|ErrorPreventedResolution|')
      && d.health.join() === 'example-partner-catalog|payments-demo|[bad]Unhealthy|2026-10-12 14:10:12' && !('Installed CSV' in d.kv) && !d.links.some((x) => x.includes('|clusterserviceversion|')), JSON.stringify({ b: d.badge, c: d.conditions, h: d.health, kv: d.kv }));
    // an installed CSV's link opens its detail on the ClusterServiceVersion page
    await subs.evaluate(() => window.diagLinks.applyQuery('detail=demo-app/example-audit-operator'));
    await titled(subs, 'example-audit-operator');
    await subs.evaluate(() => { document.querySelector('.ui-detail:not([hidden]) button.ui-link[data-sub-tab="clusterserviceversion"]').click(); });
    const csvFrame = await frameFor(page, CSV.key);
    const landed = await titled(csvFrame, AUDIT);
    check(`${theme}: Subscription detail: the installed CSV's link opens Workloads > ClusterServiceVersion on that CSV's detail`, landed && (await detail(csvFrame, CSV)).badge === 'Failed', JSON.stringify({ landed }));
    check(`${theme}: no page error`, errors.length === 0, errors.join(' | '));
    await context.close();
  }

  // ---- a gather without any OLM object: the Findings strip alone, like a gather without budgets
  if (renBare.status === 0) {
    const { context, page, errors } = await open('light', bareHtml);
    for (const p of [CSV, SUB]) {
      const frame = await openTab(page, 'Workloads', p.label, p.key);
      const e = frame ? await frame.evaluate((p) => ({ hidden: document.getElementById(p.panel).hidden, shown: !!document.getElementById(p.panel).offsetParent, strip: Array.from(document.querySelectorAll('#diagnostics-content > .ui-findings .ui-finding')).map((f) => f.textContent.replace(/\s+/g, ' ').trim()), detail: document.getElementById(p.view).hidden }), p) : null;
      check(`light: ${p.label} over a gather without any: the Findings strip alone says there is none and where the parser looked; no empty table`,
        !!e && e.hidden && !e.shown && e.detail && e.strip.length === 1 && e.strip[0].includes(`No ${p.label}s in this must-gather`) && e.strip[0].includes('namespaces/*/operators.coreos.com/'), JSON.stringify(e));
    }
    check('light: no page error on the empty pages', errors.length === 0, errors.join(' | '));
    await context.close();
  }
} finally {
  await stop();
}
console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
