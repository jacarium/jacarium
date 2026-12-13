#!/usr/bin/env node
/*
 * Workloads > SCC (the SecurityContextConstraints) of a must-gather in the real Diagnostics frame: the shared kinds page
 * (backend/templates/tabs/_kinds.html) over backend/parsers/mustgather/securitycontextconstraints.py - every SCC with
 * its settings, a list that judges nothing.
 *
 * Static: the tab is registered last under Workloads, labelled by the kind's full name, with an icon the sidebar
 * maps; its template is two lines over the shared page; the parser judges nothing (no _kinds.judge) and the Security
 * checks read the SCCs through it; the shared page draws the problems checkbox only for a page that has one.
 *
 * Browser (the app in Vite, playwright-core, the synthetic must-gather rendered through Flask like
 * mustgather-kinds-frame.test.mjs), dark and light: the sidebar lists the tab with its whole label; the list has its
 * columns and the 15 SCCs of the fixture, the custom ones first, the origin as the shared badge (muted / info - never
 * ok, warn or bad, no row marked); the Findings strip counts and holds no good, warn or bad line; the search and the
 * Origin and Privileged selects filter, and there is no problems checkbox; a header click sorts (the priority and the
 * pods as numbers); no horizontal overflow at 1360 and 420; a row opens the shared detail page - the breadcrumb, the
 * origin as the badge, no finding, every setting in the Summary, the pods admitted under the SCC, and the JSON
 * viewer with the object as the gather holds it; a pod's link opens Workloads > Pod on that pod; Back returns to the
 * list. From Security > SCC & Admission the SCC a check found (A6) opens here on that SCC, and the check's own
 * button opens the list; a workload's SCC on Workload Security does the same. A gather without SCCs shows the
 * Findings strip alone, naming the folder it looked for.
 *
 * Nothing here copies to the clipboard, and the only processes started are this test's own Vite and Chromium.
 *
 *   node tests/mustgather-scc-frame.test.mjs    env: SMOKE_PORT, SCC_OUT (screenshots), SKIP_BROWSER_TESTS=1 (static only)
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

// TAB: the sidebar entry and the page heading (the abbreviation); LABEL: the kind's name, what the page's own texts say and the hover title of the two
const KEY = 'securitycontextconstraints', TAB = 'SCC', LABEL = 'SecurityContextConstraints';
const SHIPPED = ['anyuid', 'hostaccess', 'hostmount-anyuid', 'hostnetwork', 'hostnetwork-v2', 'nested-container', 'node-exporter', 'nonroot', 'nonroot-v2', 'privileged', 'restricted', 'restricted-v2', 'restricted-v3'];
const CUSTOM = ['example-app-scc', 'example-legacy-scc'];
const COLS = 'Name,Priority,Privileged,Host access,Run as user,SELinux,Volumes,Pods,Origin';

// ---------------------------------------------------------------------------
// Static
// ---------------------------------------------------------------------------
{
  const registry = read('backend/log_viewer.py');
  const mg = registry.slice(registry.indexOf("'mustgather': {"));
  const workloads = mg.slice(mg.indexOf("'workloads': {"), mg.indexOf("'storage': {"));
  const diag = read('src/components/DiagnosticsPage.jsx');
  check('registered last under Workloads with its parser, its icon, the label SCC and the kind\'s full name as the title; the sidebar maps the icon and shows the title on hover, so does the page heading',
    new RegExp(`'persistentvolumeclaim': \\{[^}]*\\},[\\s\\S]*'${KEY}': \\{\\s*'module': 'parsers\\.mustgather\\.${KEY}',\\s*'icon': 'fas fa-user-lock',\\s*'label': '${TAB}',\\s*'title': '${LABEL}'\\s*\\},\\s*\\}\\s*\\},`).test(workloads)
    && /title=\{subTab\.title \|\| undefined\}/.test(read('src/components/features/diagnostics/DiagnosticsSidebar.jsx')) && /<h1 [^\n]*title=\{[^\n]*\?\.title\) \|\| undefined\}>/.test(diag)
    && /'fas fa-user-lock': UserLock,/.test(diag) && /\bUserLock\b[^}]*\} from 'lucide-react'/.test(diag));
  const tpl = read(`backend/templates/tabs/mustgather_${KEY}.html`);
  check('the template is two lines over the shared kinds page, nothing of its own', tpl.split('\n').filter((l) => l.trim() && !l.startsWith('{#')).join('\n') === '{% import "tabs/_kinds.html" as kinds %}\n{{ kinds.page(data, findings) }}');
  const parser = read(`backend/parsers/mustgather/${KEY}.py`);
  check('the parser judges nothing: no _kinds.judge, no severity of its own; the page has no problems filter (only=\'\')', !/_kinds\.judge\(/.test(parser) && !/finding\('(bad|warn|good)'/.test(parser) && /only=''/.test(parser) && /d\['findings'\] = \[\]/.test(parser));
  check('one reader: the Security checks read the SCCs through this module and link an SCC to its row here', /sccs, looked, _unread = scc_page\.read_all\(directory\)/.test(read('backend/parsers/mustgather/sec_admission.py'))
    && (read('backend/parsers/mustgather/sec_admission.py').match(/link=scc_page\.link\(name\)/g) || []).length === 2 && /SHIPPED_SCC = scc_page\.SHIPPED/.test(read('backend/parsers/mustgather/sec_admission.py'))
    && /scc_page\.link\(w\['scc'\]\) if w\['scc'\] in sccs/.test(read('backend/parsers/mustgather/sec_workloads.py')));
  const shared = read('backend/templates/tabs/_kinds.html');
  check('the shared kinds page draws the problems checkbox only for a page that has one, and has no styling of its own', /\{% if pg\.only %\}<label class="ui-check-label" for="kind-only-problematic">/.test(shared)
    && !/\sstyle=/.test(shared) && !/<style/.test(shared) && !/#[0-9a-fA-F]{3,8}\b/.test(shared) && !/rgba?\(/.test(shared) && !/\.style\./.test(shared) && !/innerHTML/.test(shared));
  check('the Workloads group page sums the new parser', /'persistentvolumeclaim', 'securitycontextconstraints'\)/.test(read('backend/parsers/mustgather/workloads.py')));
}
if (process.env.SKIP_BROWSER_TESTS) { console.log(failed ? `\n${failed} check(s) failed` : '\nAll static checks passed (browser part skipped)'); process.exit(failed ? 1 : 0); }
let pw; try { pw = req('playwright-core'); } catch { console.log('SKIP: playwright-core is not installed'); process.exit(failed ? 1 : 0); }
const PYTHON = path.join(REPO, 'backend', 'venv', 'bin', 'python');
if (!fs.existsSync(PYTHON)) { console.log('SKIP: backend/venv missing - cannot render the tabs'); process.exit(failed ? 1 : 0); }

// ---------------------------------------------------------------------------
// The fixture: the synthetic must-gather, the tabs rendered through Flask; the same gather without its SCCs beside it
// ---------------------------------------------------------------------------
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'mustgather-scc-frame-'));
const gen = spawnSync(PYTHON, [path.join(REPO, 'tests', 'fixtures', 'diagnostics-mock', 'generate.py'), '--out', work, '--no-archives'], { encoding: 'utf8' });
if (gen.status !== 0) { console.log('SKIP: could not build the synthetic diagnostics fixtures: ' + (gen.stderr || '').slice(0, 200)); process.exit(failed ? 1 : 0); }
const NAME = 'must-gather.local.1234567890';
const GATHER = path.join(work, NAME);
const KEYS = [KEY, 'pod', 'sec_admission', 'sec_workloads'];
const render = (fixture, out, keys) => spawnSync(PYTHON, [path.join(REPO, 'tests', 'helpers', 'diagnostics-render.py'), '--out', out, '--fixture', fixture, '--report-type', 'mustgather', '--tabs', ...keys], { encoding: 'utf8' });
const htmlDir = path.join(work, 'html');
const ren = render(GATHER, htmlDir, KEYS);
check('the tab (and Pod, SCC & Admission, Workload Security) renders through Flask over the synthetic must-gather', ren.status === 0, (ren.stderr || '').slice(-400));
if (ren.status !== 0) { console.log(`\n${failed} check(s) failed`); process.exit(1); }
const BARE = path.join(work, 'bare', NAME);
fs.cpSync(GATHER, BARE, { recursive: true });
const strip = (dir) => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); if (e.isDirectory()) { if (e.name === 'security.openshift.io') fs.rmSync(p, { recursive: true, force: true }); else strip(p); } } };
strip(BARE);
const bareDir = path.join(work, 'html-bare');
const renBare = render(BARE, bareDir, [KEY]);
check('the tab renders over a gather that holds no SCC', renBare.status === 0, (renBare.stderr || '').slice(-400));
const html = Object.fromEntries(KEYS.map((k) => [k, fs.readFileSync(path.join(htmlDir, `${k}.html`), 'utf8')]));
const bareHtml = renBare.status === 0 ? { [KEY]: fs.readFileSync(path.join(bareDir, `${KEY}.html`), 'utf8') } : {};
const report = { name: NAME, path: '/tmp/mustgather-scc/' + NAME, type: 'mustgather', modified: 1760000000, tabs: JSON.parse(fs.readFileSync(path.join(htmlDir, 'tabs.json'), 'utf8')) };

const PORT = Number(process.env.SMOKE_PORT || 5387);
const OUT = process.env.SCC_OUT || '';   // screenshots of the list and a detail, dark and light, when set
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
    try { localStorage.setItem('whatsNewLastSeen', '99.0.0'); localStorage.setItem('app-theme', JSON.stringify(theme)); localStorage.setItem('diagnosticsReportsDirectory', '/tmp/mustgather-scc'); localStorage.removeItem('diagnostics-page-session'); } catch { /* storage off */ }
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
    await expandGroup(page, 'Workloads'); await sleep(300);
    const side = await page.evaluate((label) => {
      const spans = Array.from(document.querySelectorAll('div.cursor-pointer span'));
      const mine = spans.find((el) => el.textContent.trim() === label);
      const row = mine && mine.closest('div.cursor-pointer');
      return { labels: spans.map((el) => el.textContent.trim()), title: row ? row.getAttribute('title') : null, titled: Array.from(document.querySelectorAll('div.cursor-pointer[title]')).length, cut: mine ? mine.scrollWidth > mine.clientWidth + 1 : null, over: row ? row.scrollWidth > row.clientWidth + 1 : null, oneLine: mine ? mine.getBoundingClientRect().height < 30 : null };
    }, TAB);
    check(`${theme}: the sidebar lists ${TAB} under Workloads after PersistentVolumeClaim, before Storage - not the kind's long name; the hover title is ${LABEL} (the only entry with one); the whole label fits on one line`,
      side.labels.indexOf(TAB) === side.labels.indexOf('PersistentVolumeClaim') + 1 && side.labels.indexOf('Storage') === side.labels.indexOf(TAB) + 1 && !side.labels.includes(LABEL) && side.title === LABEL && side.titled === 1 && side.cut === false && side.over === false && side.oneLine === true, JSON.stringify({ cut: side.cut, over: side.over, oneLine: side.oneLine, at: side.labels.indexOf(TAB), title: side.title, titled: side.titled }));

    // ---- the list
    let frame = await openTab(page, 'Workloads', TAB, KEY);
    const head = await page.evaluate(() => { const h = document.querySelector('h1.text-xl'); return h && { text: h.textContent.trim(), title: h.getAttribute('title') }; });
    check(`${theme}: the page heading reads ${TAB}, the kind's full name on hover`, !!head && head.text === TAB && head.title === LABEL, JSON.stringify(head));
    if (OUT) { await page.evaluate((label) => { const el = Array.from(document.querySelectorAll('div.cursor-pointer span')).find((e) => e.textContent.trim() === label); if (el) el.scrollIntoView({ block: 'center' }); }, TAB); await sleep(200); await shot(page, `scc-sidebar-1360-${theme}.png`); }
    check(`${theme}: the page renders in the frame`, !!frame);
    if (!frame) { await context.close(); continue; }
    await shot(page, `scc-list-1360-${theme}.png`);
    let l = await list(frame);
    check(`${theme}: list: the columns (${COLS.replace(/,/g, ', ')}); the 15 SCCs of the fixture, the custom ones first, then the shipped ones by name; no Namespace column or select`,
      l.cols.join(',') === COLS && l.keys.join(',') === [...CUSTOM, ...SHIPPED].join(',') && l.count === `15 of 15 ${LABEL}` && !l.hidden && !l.namespaces, JSON.stringify({ cols: l.cols, keys: l.keys, count: l.count }));
    check(`${theme}: list: a row is the SCC's settings as text - the custom ones, restricted-v2 and privileged`,
      l.rows[0] === 'example-app-scc|5|No|none|MustRunAs 1001|MustRunAs|6 types|2|Custom'
      && l.rows[1] === 'example-legacy-scc|20|Yes|network, PID, IPC, ports, paths|RunAsAny|RunAsAny|every type|0|Custom'
      && l.rows.includes('privileged|-|Yes|network, PID, IPC, ports, paths|RunAsAny|RunAsAny|every type|1|Platform')
      && l.rows.includes('restricted-v2|-|No|none|MustRunAsRange|MustRunAs|8 types|31|Platform'), JSON.stringify(l.rows.slice(0, 3)));
    check(`${theme}: list: the origin is the shared badge (info for a custom SCC, muted for a shipped one) with what it means as its title; no badge is ok, warn or bad and no row is marked - not even the privileged custom one`,
      l.badges.slice(0, 2).join() === 'info:Custom,info:Custom' && l.badges.slice(2).every((b) => b === 'muted:Platform') && l.why.every((w) => w.length > 0) && l.marked === 0, JSON.stringify(l.badges));
    check(`${theme}: list: the Findings strip counts (the SCCs by origin, the pods that name their SCC) at INFO level - no good, warn or bad line, no check id`,
      l.strip.join('|') === `INFO:37 of 37 pods name the SCC they were admitted under|INFO:15 ${LABEL}: 13 shipped by OpenShift, 2 custom` && !/\b(A6|A7|Violation|Critical)\b/.test(l.stripText), JSON.stringify(l.strip));
    check(`${theme}: list: the filter bar is the search field named after the page and the Origin and Privileged selects; no problems checkbox on a page that judges nothing`,
      l.search === `Search ${LABEL}` && l.facets.join(' | ') === 'Origin: All/Platform (shipped by OpenShift)/Custom | Privileged: All/Allowed/Not allowed' && !l.only, JSON.stringify({ s: l.search, f: l.facets, only: l.only }));
    await setField(frame, '#kindSearchInput', 'MUSTRUNASNONROOT'); const found = await list(frame);
    await setField(frame, '#kindSearchInput', 'no-such-thing'); const none = (await list(frame)).keys.length; await setField(frame, '#kindSearchInput', '');
    check(`${theme}: list: the search finds by any cell (any case) and the status says the filter; nothing matches nothing`, found.keys.join() === 'nonroot,nonroot-v2' && found.count.includes('filter: search "MUSTRUNASNONROOT"') && none === 0, JSON.stringify({ k: found.keys, c: found.count, none }));
    await setField(frame, 'select[data-kind-facet="origin"]', 'Custom'); const custom = await list(frame);
    await setField(frame, 'select[data-kind-facet="privileged"]', 'Yes'); const both = await list(frame);
    await setField(frame, 'select[data-kind-facet="origin"]', ''); const priv = await list(frame); await setField(frame, 'select[data-kind-facet="privileged"]', '');
    check(`${theme}: list: Origin and Privileged filter the list, alone and together, and the status names them`,
      custom.keys.join() === CUSTOM.join() && custom.count === '2 of 15 shown · filter: origin Custom' && both.keys.join() === 'example-legacy-scc' && priv.keys.join() === 'example-legacy-scc,node-exporter,privileged' && priv.count.includes('privileged Allowed'),
      JSON.stringify({ c: custom.keys, cc: custom.count, b: both.keys, p: priv.keys, pc: priv.count }));
    await frame.evaluate(() => window.sortKindBy('name')); const byName = (await list(frame)).keys;
    await frame.evaluate(() => { window.sortKindBy('priority'); window.sortKindBy('priority'); }); const byPriority = await list(frame);
    await frame.evaluate(() => { window.sortKindBy('pods'); window.sortKindBy('pods'); }); const byPods = await list(frame);
    await frame.evaluate(() => window.sortKindBy('state'));
    check(`${theme}: list: a header click sorts - Name; Priority and Pods as numbers (20, 10, 5; 31, 3, 2, 1), the marker follows; the Origin header returns to the custom ones first`,
      byName.join() === [...CUSTOM, ...SHIPPED].sort().join() && byPriority.keys.slice(0, 3).join() === 'example-legacy-scc,anyuid,example-app-scc' && byPriority.sorted.join() === 'Priority'
      && byPods.keys.slice(0, 4).join() === 'restricted-v2,hostaccess,example-app-scc,privileged' && byPods.sorted.join() === 'Pods' && (await list(frame)).keys.join() === [...CUSTOM, ...SHIPPED].join(), JSON.stringify({ byName, p: byPriority.keys.slice(0, 3), pods: byPods.keys.slice(0, 4) }));
    check(`${theme}: list: the rows fit one page: no pager drawn`, l.pagerHidden);
    for (const fw of [1360, 420]) {
      await frameWidth(page, fw);
      const o = await overflow(frame);
      check(`${theme}: the list has no horizontal overflow at ${fw}`, !o.pageOver && o.bad.length === 0, JSON.stringify(o));
      if (fw === 420) await shot(page, `scc-list-420-${theme}.png`);
    }
    await frameWidth(page, 1360);

    // ---- the detail: a real mouse click on the row
    const shown = await openDetail(frame, 'example-app-scc', 'example-app-scc');
    let d = await detail(frame);
    check(`${theme}: detail: a click on a row opens the shared detail page - the title, the breadcrumb ${LABEL} / name, the origin as the badge, the quick actions`,
      shown && d.open && d.title === 'example-app-scc' && d.crumbs.join('/') === `${LABEL}/example-app-scc` && d.badge === 'Custom' && d.badgeKind === 'info' && d.actions.join(',') === 'Copy name,Copy JSON,Open SCC checks,Open workload security', JSON.stringify({ t: d.title, c: d.crumbs, b: d.badge, k: d.badgeKind, a: d.actions }));
    if (d.open) {
      check(`${theme}: detail: no finding, no verdict; the sections are Summary, the pods admitted, then the shared ones a cluster-scoped object without conditions has (Field ownership), the JSON last - no empty Conditions or Events`, d.findings.length === 0 && d.sections.join(' | ') === `Summary | Pods admitted 2 | Field ownership 0 | ${LABEL} JSON`, JSON.stringify({ f: d.findings, s: d.sections }));
      const want = { Origin: 'Custom', Priority: '5', 'Privileged containers': 'No', 'Privilege escalation': 'No', 'Run as user': 'MustRunAs 1001', 'SELinux context': 'MustRunAs', FSGroup: 'MustRunAs 2000-2999', 'Supplemental groups': 'MustRunAs 3000-3099, 5000-5000',
        Volumes: 'configMap, emptyDir, flexVolume, persistentVolumeClaim, projected, secret', 'Flex volume drivers': 'example.test/archive', 'Allowed capabilities': 'NET_BIND_SERVICE', 'Default added capabilities': 'CHOWN', 'Required dropped capabilities': 'every capability (ALL)',
        'Host network': 'No', 'Host PID': 'No', 'Host IPC': 'No', 'Host ports': 'No', 'Host paths (hostPath volumes)': 'No', 'Read-only root filesystem': 'required', 'Seccomp profiles': 'runtime/default', 'Forbidden sysctls': 'kernel.*',
        Users: 'system:serviceaccount:demo-app:demo-cache', Groups: 'example-app-operators', 'Pods admitted': '2 pods of this must-gather' };
      check(`${theme}: detail: the Summary holds every setting of the SCC, who it names and Created; what the object does not say is left out; no label runs into its value`,
        Object.entries(want).every(([k, v]) => d.kv[k] === v) && !('Namespace' in d.kv) && !('User namespace' in d.kv) && !('Allowed unsafe sysctls' in d.kv) && /^not in the object/.test(d.kv['Granted through RBAC'] || '') && /before the gather\)$/.test(d.kv.Created || '') && d.wideLabels.length === 0,
        JSON.stringify({ kv: d.kv, wide: d.wideLabels }));
      check(`${theme}: detail: the pods admitted under the SCC in the shared table, each a link to its detail on Workloads > Pod`,
        (d.tables['Pods admitted'] || []).join(',') === 'demo-app|demo-cache-6c8d7f9b4-pqrst,demo-app|demo-migrate-1a2b3c4d5-crash' && d.links.includes('demo-cache-6c8d7f9b4-pqrst|workloads|pod|detail=demo-app/demo-cache-6c8d7f9b4-pqrst'), JSON.stringify({ t: d.tables, l: d.links }));
      const text = await jsonText(frame, `${LABEL} JSON`);
      check(`${theme}: detail: the JSON viewer shows the object as the gather holds it (kind, metadata, the settings at the top level - no spec or status) and none of the parser's own keys`,
        text.startsWith('{') && text.includes(`"kind": "${LABEL}"`) && text.includes('"name": "example-app-scc"') && /\n {2}"fsGroup": \{/.test(text) && text.includes('"readOnlyRootFilesystem": true') && text.includes('"uid": 1001')
        && !/\n {2}"spec": /.test(text) && !/\n {2}"status": /.test(text) && !/\n {2}"_/.test(text), text.slice(0, 300));
      await frame.evaluate(() => { document.querySelectorAll('.ui-detail:not([hidden]) details.ui-detail-section').forEach((s) => { s.open = !/JSON$/.test(s.querySelector('summary').textContent.trim()); }); window.scrollTo(0, 0); const sc = document.scrollingElement; if (sc) sc.scrollTop = 0; }); await sleep(400);
      await shot(page, `scc-detail-1360-${theme}.png`);
      for (const fw of [1360, 420]) {
        await frameWidth(page, fw);
        const o = await overflow(frame);
        check(`${theme}: the detail has no horizontal overflow at ${fw} with every section open`, !o.pageOver && o.bad.length === 0, JSON.stringify(o));
      }
      await frameWidth(page, 1360);
      await frame.evaluate(() => window.diagDetail.back()); await sleep(500);
      const back = await frame.evaluate(() => ({ list: !document.getElementById('kindListPanel').hidden, detail: document.getElementById('kindDetail').hidden, rows: document.querySelectorAll('#kind-table-body tr').length, focused: document.activeElement && document.activeElement.getAttribute('data-detail') }));
      check(`${theme}: detail: Back returns to the list, the opened row focused`, back.list && back.detail && back.rows === 15 && back.focused === 'example-app-scc', JSON.stringify(back));

      // an SCC no pod was admitted under, and a shipped one
      await openDetail(frame, 'nonroot', 'nonroot');
      d = await detail(frame);
      check(`${theme}: detail of a shipped SCC without pods: the muted origin badge, no finding, the empty pods section says so, no workload-security button`,
        d.badge === 'Platform' && d.badgeKind === 'muted' && d.findings.length === 0 && d.kv['Run as user'] === 'MustRunAsNonRoot' && d.kv['Pods admitted'] === '0 pods of this must-gather'
        && d.emptyText.some((t) => t.startsWith('No pod of this must-gather was admitted under this SCC')) && d.actions.join(',') === 'Copy name,Copy JSON,Open SCC checks', JSON.stringify({ b: d.badge, k: d.badgeKind, kv: d.kv, e: d.emptyText, a: d.actions }));
      await frame.evaluate(() => window.diagDetail.back()); await sleep(400);

      // a pod's link: Workloads > Pod, on that pod
      await openDetail(frame, 'example-app-scc', 'example-app-scc');
      const toPod = await follow(page, frame, 'details.ui-detail-section button.ui-link[data-sub-tab="pod"]', 'pod', 'demo-cache-6c8d7f9b4-pqrst');
      check(`${theme}: detail: a pod's link opens Workloads > Pod on that pod's detail`, toPod.clicked && toPod.landed && toPod.d.title === 'demo-cache-6c8d7f9b4-pqrst', JSON.stringify({ c: toPod.clicked, l: toPod.landed }));
    }

    // ================================================================ from the Security pages
    frame = await openTab(page, 'Security & Certificates', 'SCC & Admission', 'sec_admission');
    check(`${theme}: Security > SCC & Admission renders`, !!frame);
    if (frame) {
      await openDetail(frame, 'A6', 'A6');
      d = await detail(frame);
      check(`${theme}: Security > SCC & Admission, A6: the check is what it was (Violation, Medium, the custom permissive SCC found); the SCC is a link to its row on Workloads > ${TAB}, and the detail has a button to the list`,
        d.badge === 'Violation' && d.kv.Severity === 'Medium' && (d.tables.Found || []).length === 1 && d.tables.Found[0].includes('example-legacy-scc') && d.links.includes(`example-legacy-scc|workloads|${KEY}|detail=example-legacy-scc`)
        && d.actions.includes(`Open ${LABEL}`), JSON.stringify({ b: d.badge, kv: d.kv, t: d.tables, l: d.links, a: d.actions }));
      await shot(page, `scc-security-a6-1360-${theme}.png`);
      const toScc = await follow(page, frame, `details.ui-detail-section button.ui-link[data-sub-tab="${KEY}"]`, KEY, 'example-legacy-scc');
      check(`${theme}: ... the link opens Workloads > ${TAB} with that SCC opened: its settings, no verdict`,
        toScc.clicked && toScc.landed && toScc.d.badge === 'Custom' && toScc.d.findings.length === 0 && toScc.d.kv['Privileged containers'] === 'Yes' && toScc.d.kv.Priority === '20' && toScc.d.kv['Allowed capabilities'] === 'SYS_ADMIN, NET_ADMIN'
        && toScc.d.kv.Users === 'system:serviceaccount:sec-demo:legacy-admin', JSON.stringify(toScc.d || toScc));
      if (toScc.landed) {
        await shot(page, `scc-opened-from-security-1360-${theme}.png`);
        const backToChecks = await follow(page, toScc.frame, '.ui-detail-actions button[data-sub-tab="sec_admission"], .ui-detail-actions button:nth-of-type(3)', 'sec_admission', null);
        const there = backToChecks.landed ? await backToChecks.frame.evaluate(() => ({ search: (document.getElementById('kindSearchInput') || {}).value, rows: Array.from(document.querySelectorAll('#kind-table-body tr')).map((r) => r.getAttribute('data-detail')) })) : null;
        check(`${theme}: ... and the SCC's "Open SCC checks" goes back to Security > SCC & Admission, searched for the SCC checks (A6, A7)`, backToChecks.clicked && backToChecks.landed && there.search === 'SCC' && there.rows.includes('A6') && there.rows.includes('A7'), JSON.stringify(there));
      }
      frame = await openTab(page, 'Security & Certificates', 'SCC & Admission', 'sec_admission');
      await frame.evaluate(() => { const s = document.getElementById('kindSearchInput'); s.value = ''; s.dispatchEvent(new Event('input', { bubbles: true })); }); await sleep(300);
      await openDetail(frame, 'A7', 'A7');
      const toList = await follow(page, frame, '.ui-detail-actions button:nth-of-type(3)', KEY, null);
      const listed = toList.landed ? await list(toList.frame) : null;
      check(`${theme}: Security > SCC & Admission, A7: "Open ${LABEL}" opens the list of every SCC`, toList.clicked && toList.landed && listed.keys.length === 15 && !listed.hidden, JSON.stringify(listed && listed.keys));
    }
    frame = await openTab(page, 'Security & Certificates', 'Workload Security', 'sec_workloads');
    check(`${theme}: Security > Workload Security renders`, !!frame);
    if (frame) {
      await frame.locator('tr[data-detail="sec-demo/legacy-admin"] > td:nth-child(2)').click({ position: { x: 20, y: 10 } });
      await titled(frame, 'legacy-admin');
      d = await detail(frame);
      check(`${theme}: Security > Workload Security: a workload's SCC is a link to that SCC on Workloads > ${TAB}`, d.links.includes(`privileged|workloads|${KEY}|detail=privileged`), JSON.stringify(d.links));
      const toScc = await follow(page, frame, `details.ui-detail-section button.ui-link[data-sub-tab="${KEY}"]`, KEY, 'privileged');
      check(`${theme}: ... and opens it: the pod admitted under it is listed`, toScc.clicked && toScc.landed && (toScc.d.tables['Pods admitted'] || []).join() === 'sec-demo|legacy-admin-5c9d7f6b4-bbbbb', JSON.stringify(toScc.d && toScc.d.tables));
    }
    check(`${theme}: no page error`, errors.length === 0, errors.join(' | '));
    await context.close();

    // ================================================================ a gather without SCCs
    const bare = await open(theme, bareHtml);
    frame = await openTab(bare.page, 'Workloads', TAB, KEY);
    const e = frame ? await list(frame) : null;
    check(`${theme}: a gather without SCCs: the Findings strip alone (the list hidden) - one INFO line that says there is none and names the folder looked for`,
      !!e && e.hidden && e.strip.join('|') === `INFO:No ${LABEL} in this must-gather` && e.stripText.includes('cluster-scoped-resources/security.openshift.io/securitycontextconstraints/*.yaml') && bare.errors.length === 0, JSON.stringify(e && { h: e.hidden, s: e.strip, t: e.stripText.slice(0, 400) }));
    if (frame) await shot(bare.page, `scc-none-1360-${theme}.png`);
    await bare.context.close();
  }
} finally {
  await stop();
}
console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
