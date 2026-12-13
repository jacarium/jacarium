#!/usr/bin/env node
/*
 * Workloads > Config Map of a must-gather in the real Diagnostics frame (backend/templates/tabs/mustgather_configmap.html
 * over backend/parsers/mustgather/configmap.py and the /mustgather_configmap route).
 *
 * Static: the tab is registered under Workloads with an icon the sidebar maps; the frame bridge allow-lists the
 * route; the template is on the shared pieces (the Findings strip, the filter bar, the pager, diagDetail, the shared
 * code block and the JSON viewer) with no styling of its own (no style attribute, no colour, no <style>); the Pod and
 * Deployment details link a config map an env or a volume reads; Used by and the Volumes table are the shared detail's
 * (k8sDetail.usedBy, k8sDetail.volumes), drawn from the page's own record.
 *
 * Browser (the app in Vite, playwright-core, the synthetic must-gather rendered through Flask like
 * diagnostics-detail-pages.test.mjs; the route answered by the real backend code through the Flask test client):
 * the sidebar lists Config Map under Workloads; the list has the four planted config maps with their key counts,
 * sizes and creation times and no credential anywhere in the page; the search reads names and key names, the namespace
 * select and "Only with credential-like keys" filter, the header sorts; a row opens the shared detail page at once,
 * from the page's own (masked) record, without a request - the
 * breadcrumb, the key-count badge, the quick actions, the Findings, the Summary (owner linked, labels and
 * annotations as chips), the Data table (a multi-line value in the shared code block, binaryData as its size, the
 * credential-like values masked), Used by (the deployment and the pod that read it, each with how, each a link that
 * opens its detail; still there after a Reveal; a sentence for a config map nothing reads), Events, Field ownership and the JSON viewer with the
 * same masks and no reveal of its own; "Reveal masked values" asks the route with reveal: true and shows the
 * values there and in the JSON, "Hide values" masks them again (no request), a reopened detail is masked; "Open
 * pods" searches the Pods page for the config map; Back returns to the
 * list; the cross-link query "detail=<ns>/<name>" opens a detail; no horizontal overflow at 1360 and 420; the Pod
 * detail's env source, configMap volume and projected volume are links that open the config map's detail, and so
 * are the Deployment detail's (its pod template's envFrom and its Volumes); dark and light.
 *
 * Nothing here copies to the clipboard, and the only processes started are this test's own Vite and Chromium.
 *
 *   node tests/mustgather-configmap-frame.test.mjs      env: SMOKE_PORT, CONFIGMAP_OUT (screenshots), SKIP_BROWSER_TESTS=1 (static only)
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
const PASSWORD = 'PLACEHOLDER-not-a-real-password';
const TOKEN = 'PLACEHOLDER-not-a-real-token';

// ---------------------------------------------------------------------------
// Static
// ---------------------------------------------------------------------------
{
  const registry = read('backend/log_viewer.py');
  // the must-gather registry's own groups: the sosreport registry before it has a 'security' group too
  const mustgather = registry.slice(registry.indexOf("'mustgather': {"));
  const workloads = mustgather.slice(mustgather.indexOf("'workloads': {"), mustgather.indexOf("'security': {"));
  check('the registry lists Config Map under Workloads, after the Pod Disruption Budget', /'pdb': \{[\s\S]*'configmap': \{\s*'module': 'parsers\.mustgather\.configmap',\s*'icon': 'fas fa-sliders',\s*'label': 'Config Map'/.test(workloads));
  const diag = read('src/components/DiagnosticsPage.jsx');
  check('the sidebar maps the tab\'s icon and the frame bridge allow-lists /mustgather_configmap (a plain request, not a stream)',
    /'fas fa-sliders': SlidersHorizontal/.test(diag) && /DIAGNOSTICS_API_ALLOWLIST = new Set\(\[[^\]]*'\/mustgather_configmap'/.test(diag) && !/DIAGNOSTICS_API_STREAM_ALLOWLIST = new Set\(\[[^\]]*mustgather_configmap/.test(diag));
  const tpl = read('backend/templates/tabs/mustgather_configmap.html');
  const keyed = read('backend/templates/tabs/_detail.html');
  check('the template is on the shared pieces: the Findings strip, the filter bar with the page\'s search field, the pager, the detail page and the shared detail of an object with keyed values (k8sDetail.keyed)',
    /ui\.findings\(findings\)/.test(tpl) && /ui\.filter_bar\(\)/.test(tpl) && /data-ui-search/.test(tpl) && /diagPager\.render/.test(tpl) && /ui\.detail_page\('configmapDetail'\)/.test(tpl) && /detail\.k8s_detail_script\(\)/.test(tpl) && /K\.keyed\(\{/.test(tpl) && /data-detail/.test(tpl) && /D\.register\(o\.list, o\.view, \{ rows: 'tbody tr\[data-detail\]', render: render \}\);/.test(keyed));
  check('the shared detail is composed like every simpler kind\'s (k8sDetail.page, which draws the shared JSON viewer); a multi-line value is in the shared code block; the viewer\'s own key masking is off because the parser masked the object',
    /return page\(view, spec\);/.test(keyed) && /diagTables\.codeBlock\(/.test(keyed) && /spec\.codeOpts = \{ mask: false \};/.test(keyed) && !/diagCode\.render/.test(tpl));
  check('the rows are drawn like the Stateful Sets\' (the same row class, plain cells: no clamp that could take the click) and the detail renders at once from the page\'s record',
    tpl.includes("row.className = 'cursor-pointer border-b hover:bg-gray-50 dark:hover:bg-gray-800';") && read('backend/templates/tabs/mustgather_statefulset.html').includes('row.className = "cursor-pointer border-b hover:bg-gray-50 dark:hover:bg-gray-800";') && !/ui-cmd/.test(tpl) && /return show\(view, r, r\);/.test(keyed));
  check('a clamped cell in a row that opens a detail leaves the click to the row (diagTables)', /if \(span\.closest\('tr\[data-detail\]'\)\) return; e\.stopPropagation\(\);/.test(read('backend/static/diagnostics-ui.js')));
  check('the template has no styling of its own: no style attribute, no <style>, no colour value, no innerHTML', !/\sstyle=/.test(tpl) && !/<style/.test(tpl) && !/#[0-9a-fA-F]{3,8}\b/.test(tpl) && !/rgba?\(/.test(tpl) && !/\.style\./.test(tpl) && !/innerHTML/.test(tpl));
  check('the records come from the parser (masked); the route is asked only by the shared detail\'s two buttons',
    /var rows = \{\{ data\.configmaps \| tojson \}\};/.test(tpl) && /route: '\/mustgather_configmap'/.test(tpl) && !/api\(|fetch\(/.test(tpl) && /api\(o\.route, \{ directory: o\.directory, namespace: r\.namespace, name: r\.name, reveal: !!reveal \}\)/.test(keyed) && (keyed.match(/api\(o\.route/g) || []).length === 1 && (keyed.match(/\bask\(view, r, (true|false), /g) || []).length === 2 && !/\{\{ data \| tojson \}\}/.test(tpl));
  const shared = read('backend/templates/tabs/_detail.html');
  check('the shared detail links a config map an env or envFrom reads (k8sDetail.configMapLink), and the Pod detail its configMap volumes',
    /function configMapLink\(name, ns\) \{ return D\.link\(name, 'workloads', 'configmap', 'detail=' \+ ns \+ '\/' \+ name/.test(shared) && /configMapLink: configMapLink/.test(shared) && /K\.volumes\(vols, pod\.namespace\)/.test(read('backend/templates/tabs/mustgather_pod.html')) && /\(v\.kind === 'secret' \? secretLink : configMapLink\)\(v\.source, ns\)/.test(shared));
  check('Used by and the Volumes table are the shared detail\'s, for every kind: k8sDetail.usedBy in the keyed detail (from the page\'s own record, never the route\'s answer), k8sDetail.volumes in the Pod, the Deployment and the shared page; the template draws neither itself',
    /var used = \(r\._detail \|\| \{\}\)\.used_by;/.test(shared) && /usedBy\(used, o\.noun, o\.id \+ '-used-by'\)/.test(shared) && /volumes: volumes, usedBy: usedBy/.test(shared) && /D\.section\('Volumes', volumes\(d\.volumes,/.test(shared)
    && /K\.volumes\(d\.volumes, dep\.namespace\)/.test(read('backend/templates/tabs/mustgather_deployment.html')) && !/used_by|Used by/.test(tpl) && !/used_by|Used by/.test(read('backend/templates/tabs/mustgather_secret.html')));
  check('the reference finding is one helper for config maps and secrets (detail.pod_references, _objects.namespace_users), bounded: the pod manifests read per namespace, the users listed',
    /def pod_references\(spec\):/.test(read('backend/parsers/mustgather/detail.py')) && /detail\.pod_references\(spec\)/.test(read('backend/parsers/mustgather/_objects.py')) && /pods\[:PODS_SCANNED_MAX\]/.test(read('backend/parsers/mustgather/_objects.py')) && /found\[:USERS_MAX\]/.test(read('backend/parsers/mustgather/_objects.py'))
    && /_objects\.namespace_users\(root, ns_dir, MAX_FILE_BYTES\)/.test(read('backend/parsers/mustgather/configmap.py')) && !/configMapKeyRef|configMapRef/.test(read('backend/parsers/mustgather/configmap.py')));
  check('the parser masks by the audit pages\' rule; the files are read only inside the gather, up to a size limit (the reading shared with the Secrets)', /audit_bodies\.is_credential_key\(key\)/.test(read('backend/parsers/mustgather/configmap.py')) && /def inside\(root, path\)/.test(read('backend/parsers/mustgather/_objects.py')) && /if st\.st_size > max_bytes:/.test(read('backend/parsers/mustgather/_objects.py')) && /MAX_FILE_BYTES = /.test(read('backend/parsers/mustgather/configmap.py')));
}
if (process.env.SKIP_BROWSER_TESTS) { console.log(failed ? `\n${failed} check(s) failed` : '\nAll static checks passed (browser part skipped)'); process.exit(failed ? 1 : 0); }
let pw; try { pw = req('playwright-core'); } catch { console.log('SKIP: playwright-core is not installed'); process.exit(failed ? 1 : 0); }
const PYTHON = path.join(REPO, 'backend', 'venv', 'bin', 'python');
if (!fs.existsSync(PYTHON)) { console.log('SKIP: backend/venv missing - cannot render the tabs'); process.exit(failed ? 1 : 0); }

// ---------------------------------------------------------------------------
// The fixture: the synthetic must-gather, the tabs rendered through Flask
// ---------------------------------------------------------------------------
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'mustgather-configmap-frame-'));
const gen = spawnSync(PYTHON, [path.join(REPO, 'tests', 'fixtures', 'diagnostics-mock', 'generate.py'), '--out', work, '--no-archives'], { encoding: 'utf8' });
if (gen.status !== 0) { console.log('SKIP: could not build the synthetic diagnostics fixtures: ' + (gen.stderr || '').slice(0, 200)); process.exit(failed ? 1 : 0); }
const NAME = 'must-gather.local.1234567890';
const GATHER = path.join(work, NAME);
const KEYS = ['configmap', 'pod', 'deployment'];
const htmlDir = path.join(work, 'html');
const ren = spawnSync(PYTHON, [path.join(REPO, 'tests', 'helpers', 'diagnostics-render.py'), '--out', htmlDir, '--fixture', GATHER, '--report-type', 'mustgather', '--tabs', ...KEYS], { encoding: 'utf8' });
check('the Config Map, Pods and Deployment tabs render through Flask over the synthetic must-gather', ren.status === 0, (ren.stderr || '').slice(-400));
if (ren.status !== 0) { console.log(`\n${failed} check(s) failed`); process.exit(1); }
const report = { name: NAME, path: '/tmp/mustgather-configmap/' + NAME, type: 'mustgather', modified: 1760000000, html: Object.fromEntries(KEYS.map((k) => [k, fs.readFileSync(path.join(htmlDir, `${k}.html`), 'utf8')])), tabs: JSON.parse(fs.readFileSync(path.join(htmlDir, 'tabs.json'), 'utf8')) };
check('the rendered page holds the masked records: the plain values, the masks - neither a credential nor a binary', report.html.configmap.includes('ledger-export') && report.html.configmap.includes('(31 bytes)') && !report.html.configmap.includes(PASSWORD) && !report.html.configmap.includes(TOKEN) && !report.html.configmap.includes('iVBORw0KGgo'));
// the route, answered by the real backend code (the Flask test client) over the gather on disk
function backend(route, body) {
  const tmp = path.join(work, `req-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}.json`);
  fs.writeFileSync(tmp, JSON.stringify(body));
  const out = spawnSync(PYTHON, ['-I', path.join(REPO, 'tests', 'helpers', 'diagnostics-api.py'), '--path', route, '--body-file', tmp], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  fs.unlinkSync(tmp);
  let parsed = { status: 500, json: { error: (out.stderr || '').slice(-300) } };
  try { parsed = JSON.parse(out.stdout); } catch { /* the error above */ }
  return parsed;
}

const PORT = Number(process.env.SMOKE_PORT || 5351);
const OUT = process.env.CONFIGMAP_OUT || '';   // screenshots of the list and the detail, dark and light, when set
if (OUT) fs.mkdirSync(OUT, { recursive: true });
const vite = spawn(process.execPath, [path.join(REPO, 'node_modules', 'vite', 'bin', 'vite.js'), '--port', String(PORT), '--strictPort'], { cwd: REPO, stdio: 'ignore' });
const BASE = `http://localhost:${PORT}`;
let ready = false;
for (let i = 0; i < 240 && !ready; i++) { try { ready = (await fetch(BASE + '/')).ok; } catch { await sleep(250); } }
if (!ready) { vite.kill(); console.log('SKIP: Vite did not start'); process.exit(failed ? 1 : 0); }
let browser;
try { browser = await pw.chromium.launch(); } catch (e) { vite.kill(); console.log('SKIP: no Chromium for playwright-core: ' + e.message.slice(0, 100)); process.exit(failed ? 1 : 0); }
const stop = async () => { try { await browser.close(); } catch { /* gone */ } try { vite.kill('SIGTERM'); } catch { /* gone */ } try { fs.rmSync(work, { recursive: true, force: true }); } catch { /* left for the OS */ } };

async function open(theme) {
  const context = await browser.newContext({ viewport: { width: 1360, height: 900 }, reducedMotion: 'reduce', colorScheme: theme });
  await context.addInitScript(({ theme }) => {
    try { localStorage.setItem('whatsNewLastSeen', '99.0.0'); localStorage.setItem('app-theme', JSON.stringify(theme)); localStorage.setItem('diagnosticsReportsDirectory', '/tmp/mustgather-configmap'); localStorage.removeItem('diagnostics-page-session'); } catch { /* storage off */ }
  }, { theme });
  const calls = [];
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
  await context.route('http://localhost:8080/load_tab', async (r) => { let body = {}; try { body = r.request().postDataJSON() || {}; } catch { /* no body */ } const key = body.sub_tab || body.tab; r.fulfill({ json: { html: report.html[key] || `<div class="panel rounded-lg shadow-sm"><p>${key} (not rendered)</p></div>` } }); });
  // the report's listed directory is a stand-in; the gather itself is under work/
  await context.route('http://localhost:8080/mustgather_configmap', (r) => { let body = {}; try { body = r.request().postDataJSON() || {}; } catch { /* no body */ } calls.push(body); const a = backend('/mustgather_configmap', { ...body, directory: GATHER }); r.fulfill({ status: a.status, json: a.json }); });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e.message)));
  await page.goto(BASE + '/', { waitUntil: 'load' }); await page.waitForTimeout(2000);
  for (let i = 0; i < 6; i++) { const b = page.getByRole('button', { name: /^Got it!$/ }); if (await b.count()) { await b.first().click().catch(() => {}); break; } await sleep(300); }
  await page.addStyleTag({ content: '*, *::before, *::after { transition: none !important; animation: none !important; caret-color: transparent !important; }' });
  await page.evaluate((t) => { document.documentElement.classList.toggle('dark', t === 'dark'); }, theme);
  return { context, page, errors, calls };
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
// nothing in the detail reaches past the frame's right edge, except inside a scroll box of its own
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
const listRows = (frame) => frame.evaluate(() => Array.from(document.querySelectorAll('#configmap-table-body tr')).map((r) => Array.from(r.cells).map((c) => c.textContent.trim())));
const setField = (frame, id, value) => frame.evaluate(({ id, value }) => { const f = document.getElementById(id); if (f.type === 'checkbox') { f.checked = !!value; f.dispatchEvent(new Event('change', { bubbles: true })); } else { f.value = value; f.dispatchEvent(new Event(f.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })); } }, { id, value });
const detail = (frame) => frame.evaluate(() => {
  const v = document.querySelector('.ui-detail:not([hidden])');
  if (!v) return { open: false };
  const section = (name) => Array.from(v.querySelectorAll('details.ui-detail-section')).find((d) => d.querySelector('summary').textContent.trim().startsWith(name));
  const kv = {}; const sum = section('Summary'); if (sum) sum.querySelectorAll('.ui-kv > div').forEach((d) => { kv[d.querySelector('dt').textContent] = d.querySelector('dd').textContent.trim(); });
  const data = section('Data');
  const keys = {}; if (data) data.querySelectorAll('#configmap-keys tbody tr').forEach((r) => { keys[r.cells[0].textContent.trim()] = { size: r.cells[1].textContent.trim(), text: r.cells[2].textContent, pre: !!r.cells[2].querySelector('.ui-code > pre.ui-code-text'), copy: !!r.cells[2].querySelector('.ui-code > button.ui-code-copy'), masked: !!r.cells[2].querySelector('.ui-masked-dots') }; });
  const reveal = data && data.querySelector('button[data-configmap-reveal]');
  return {
    open: true, title: v.querySelector('.ui-detail-title').textContent, crumbs: Array.from(v.querySelectorAll('.ui-detail-crumb')).map((c) => c.textContent), badge: v.querySelector('.ui-detail-badge').textContent.trim(),
    actions: Array.from(v.querySelectorAll('.ui-detail-actions button')).map((b) => b.textContent.trim()), pos: v.querySelector('.ui-detail-pos').textContent,
    sections: Array.from(v.querySelectorAll('details.ui-detail-section > summary')).map((s) => s.textContent.trim()), findings: Array.from(v.querySelectorAll('.ui-finding-title')).map((f) => f.textContent),
    usedBy: (() => { const sec = section('Used by'); if (!sec) return null; return { open: sec.open, text: sec.querySelector('p.ui-muted') ? sec.querySelector('p.ui-muted').textContent : '', rows: Array.from(sec.querySelectorAll('#configmap-used-by tbody tr')).map((r) => { const b = r.cells[1].querySelector('button.ui-link'); return [r.cells[0].textContent.trim(), b ? [b.textContent.trim(), b.getAttribute('data-tab'), b.getAttribute('data-sub-tab'), b.getAttribute('data-query')].join('|') : r.cells[1].textContent.trim(), Array.from(r.cells[2].querySelectorAll('li')).map((li) => li.textContent).join('; ')].join('|'); }) }; })(),
    kv, keys, reveal: reveal ? { text: reveal.textContent.trim(), status: data.querySelector('.ui-filterbar .ui-status').textContent.trim() } : null,
    owner: sum ? Array.from(sum.querySelectorAll('button.ui-link[data-tab]')).map((b) => [b.textContent.trim(), b.getAttribute('data-tab'), b.getAttribute('data-sub-tab'), b.getAttribute('data-query')].join('|')) : [],
    chips: sum ? Array.from(sum.querySelectorAll('.ui-chip')).map((c) => c.textContent.trim()) : [],
    listHidden: document.getElementById('configmapListPanel').hidden, text: v.textContent,
  };
});
const jsonText = async (frame) => {
  await frame.evaluate(() => { const sec = Array.from(document.querySelectorAll('.ui-detail:not([hidden]) details.ui-detail-section')).find((d) => d.querySelector('summary').textContent.trim() === 'ConfigMap JSON'); sec.open = true; sec.dispatchEvent(new Event('toggle')); });
  await sleep(700);
  return frame.evaluate(() => { const sec = Array.from(document.querySelectorAll('.ui-detail:not([hidden]) details.ui-detail-section')).find((d) => d.querySelector('summary').textContent.trim() === 'ConfigMap JSON'); const bar = sec.querySelector('.ui-code-bar'); return { text: Array.from(sec.querySelectorAll('.ui-code-line-text')).map((l) => l.textContent).join('\n'), lines: sec.querySelectorAll('.ui-code-line-text').length, revealOwn: bar ? Array.from(bar.querySelectorAll('button')).some((b) => /Reveal secrets/.test(b.textContent) && !b.hidden) : null, perValue: sec.querySelectorAll('.ui-code-reveal').length }; });
};

try {
  for (const theme of ['dark', 'light']) {
    const { context, page, errors, calls } = await open(theme);
    await clickButton(page, 'Tools'); await sleep(400); await clickButton(page, 'Diagnostics'); await sleep(600);
    const opened = await page.waitForFunction((name) => { const b = Array.from(document.querySelectorAll('button')).find((el) => el.textContent.includes(name) && el.offsetParent); if (!b) return false; b.click(); return true; }, report.name, { timeout: 20000 }).then(() => true).catch(() => false);
    check(`${theme}: the must-gather report opens`, opened);
    await page.waitForFunction(() => document.querySelectorAll('div.cursor-pointer span').length > 3, null, { timeout: 20000 }).catch(() => {});
    await sleep(400);

    // ---- the sidebar and the list
    await expandGroup(page, 'Workloads'); await sleep(300);
    const side = await page.evaluate(() => Array.from(document.querySelectorAll('div.cursor-pointer span')).map((el) => el.textContent.trim()));
    check(`${theme}: the sidebar lists Config Map under Workloads, after Pod Disruption Budget`, side.indexOf('Config Map') === side.indexOf('Pod Disruption Budget') + 1 && side.indexOf('Workloads') < side.indexOf('Config Map') && side.indexOf('Config Map') < side.indexOf('Security & Certificates'), side.join(' | '));
    const frame = await openTab(page, 'Workloads', 'Config Map', 'configmap');
    check(`${theme}: the Config Map page renders in the frame`, !!frame);
    if (!frame) { await context.close(); continue; }
    if (OUT) await page.screenshot({ path: path.join(OUT, `configmap-list-1360-${theme}.png`), fullPage: false });
    let rows = await listRows(frame);
    const head = await frame.evaluate(() => ({ cols: Array.from(document.querySelectorAll('#configmapListPanel thead th')).map((t) => t.textContent.trim()), count: document.getElementById('filteredConfigmapCount').textContent, strip: Array.from(document.querySelectorAll('#diagnostics-content > .ui-findings .ui-finding-title')).map((f) => f.textContent), namespaces: Array.from(document.getElementById('configmapNamespaceFilter').options).map((o) => o.textContent) }));
    check(`${theme}: the list: Namespace, Name, Keys, Size, Created; the four config maps sorted by namespace and name, with their key counts, sizes and creation times`,
      head.cols.join(',') === 'Namespace,Name,Keys,Size,Created' && rows.length === 4 && rows.map((r) => r[0] + '/' + r[1]).join(',') === 'kube-system/cluster-config-v1,openshift-etcd/etcd-endpoints,payments-demo/kube-root-ca.crt,payments-demo/payments-config'
      && rows[3][2] === '6' && rows[3][3] === '279 B' && rows[3][4] === '2026-10-03 14:40:12 (9 d)' && rows[1][2] === '3' && head.count === '4 of 4 config maps', JSON.stringify({ head, rows }));
    check(`${theme}: the page's Findings strip names the config maps with credential-like keys and the count; the namespace select lists the three namespaces`, head.strip.includes('1 config map with credential-like keys') && head.strip.includes('4 config maps in 3 namespaces') && head.namespaces.join(',') === 'All,kube-system,openshift-etcd,payments-demo', JSON.stringify(head));
    check(`${theme}: no credential is in the list page and the list shows no value (the multi-line value is in no row)`, await frame.evaluate(({ a, b }) => { const html = document.documentElement.innerHTML; return !html.includes(a) && !html.includes(b) && !document.getElementById('configmapListPanel').textContent.includes('ledger-export'); }, { a: PASSWORD, b: TOKEN }));
    // the search reads the name, the namespace and the key names; several words must all match
    await setField(frame, 'search-input', 'application.yaml'); rows = await listRows(frame);
    const byKey = rows.map((r) => r[1]).join(',');
    await setField(frame, 'search-input', 'ETCD'); rows = await listRows(frame);
    const byNs = rows.map((r) => r[1]).join(',');
    await setField(frame, 'search-input', 'payments ca.crt'); rows = await listRows(frame);
    const byBoth = rows.map((r) => r[1]).join(',');
    const status = await frame.evaluate(() => document.getElementById('filteredConfigmapCount').textContent);
    await setField(frame, 'search-input', 'no-such-thing'); const none = (await listRows(frame)).length;
    await setField(frame, 'search-input', '');
    check(`${theme}: the search finds a config map by a key name, by its namespace (any case) and by several words; the status says the filter; nothing matches nothing`, byKey === 'payments-config' && byNs === 'etcd-endpoints' && byBoth === 'kube-root-ca.crt' && /^1 of 4 shown · filter: search "payments ca\.crt"$/.test(status) && none === 0, JSON.stringify({ byKey, byNs, byBoth, status, none }));
    await setField(frame, 'configmapNamespaceFilter', 'payments-demo'); const inNs = (await listRows(frame)).map((r) => r[1]).join(',');
    await setField(frame, 'configmapNamespaceFilter', '');
    await setField(frame, 'configmap-only-masked', true); const onlyMasked = (await listRows(frame)).map((r) => r[1]).join(',');
    await setField(frame, 'configmap-only-masked', false);
    check(`${theme}: the namespace select and "Only with credential-like keys" filter the list`, inNs === 'kube-root-ca.crt,payments-config' && onlyMasked === 'payments-config', JSON.stringify({ inNs, onlyMasked }));
    await frame.evaluate(() => window.sortBy('size')); const bySize = (await listRows(frame)).map((r) => r[1]).join(',');
    await frame.evaluate(() => window.sortBy('size')); const bySizeDesc = (await listRows(frame)).map((r) => r[1]).join(',');
    await frame.evaluate(() => window.sortBy('namespace'));
    check(`${theme}: a header click sorts (Size: smallest first, again: largest first)`, bySize === 'etcd-endpoints,kube-root-ca.crt,payments-config,cluster-config-v1' && bySizeDesc === 'cluster-config-v1,payments-config,kube-root-ca.crt,etcd-endpoints', JSON.stringify({ bySize, bySizeDesc }));
    await setField(frame, 'configmapPageSizeSelect', '50');
    check(`${theme}: rows per page keeps the list (4 rows fit one page: no pager drawn)`, (await listRows(frame)).length === 4 && await frame.evaluate(() => document.getElementById('configmapPaginationControls').hidden));
    await setField(frame, 'configmapPageSizeSelect', '100');

    // ---- the detail, masked
    // a real mouse click on the name's text: the detail is there at once, whole, without a request
    await frame.locator('tr[data-detail="payments-demo/payments-config"] > td:nth-child(2)').click({ position: { x: 20, y: 10 } });
    let d = await detail(frame);
    check(`${theme}: a click on the name in the row opens the detail at once, whole (the Data table in it), without asking the backend`, d.open && Object.keys(d.keys).length === 6 && calls.length === 0, JSON.stringify({ open: d.open, calls }));
    check(`${theme}: the detail's bar: the title, the breadcrumb Config Maps / namespace / name, the key-count badge, the quick actions, Previous / Next; the list is hidden`,
      d.open && d.title === 'payments-config' && d.crumbs.join('/') === 'Config Maps/payments-demo/payments-config' && d.badge === '6 keys' && d.actions.join(',') === 'Copy name,Copy JSON,Open pods,Open events,Previous,Next'.split(',').slice(0, 4).join(',') && d.pos === '4 of 4' && d.listHidden, JSON.stringify({ t: d.title, c: d.crumbs, b: d.badge, a: d.actions, p: d.pos }));
    check(`${theme}: the sections, in the order of every Workloads detail: Summary, Data, Used by, Events, Field ownership, ConfigMap JSON`, d.open && d.sections.join(' | ') === 'Summary | Data 6 | Used by 2 | Events 0 | Field ownership 2 | ConfigMap JSON', d.open && d.sections.join(' | '));
    check(`${theme}: Used by, open, from the page's own record: the deployment whose pod template reads the config map, then the pod, each a link to its detail with how it reads it`,
      !!d.usedBy && d.usedBy.open && d.usedBy.rows.join('\n') === ['Deployment|payments-api|workloads|deployment|detail=payments-demo/payments-api|projected volume settings; envFrom (api)',
        'Pod|payments-api-5f6d7c8b9-uvwxy|workloads|pod|detail=payments-demo/payments-api-5f6d7c8b9-uvwxy|volume config; env LOG_LEVEL (api): key LOG_LEVEL'].join('\n') && calls.length === 0, JSON.stringify(d.usedBy));
    check(`${theme}: the config map's own Findings: the masked values named, the person's edit before the gather`, d.open && d.findings.includes('2 values masked') && d.findings.some((f) => f.startsWith('Edited by kubectl-edit 20 min before the gather')), d.open && d.findings.join(' | '));
    check(`${theme}: the Summary: namespace, the keys, the size, created, the owner as a link to the Deployment, the UID, the file, labels and annotations as chips`,
      d.kv.Namespace === 'payments-demo' && d.kv.Keys === '5 data, 1 binary' && d.kv.Size === '279 B' && d.kv.Created === '2026-10-03 14:40:12 (9 d before the gather)' && d.owner.includes('Deployment payments-api|workloads|deployment|payments-api') && /^000000da-/.test(d.kv.UID)
      && d.kv.File === 'namespaces/payments-demo/core/configmaps.yaml' && d.chips.includes('app=payments-api') && d.chips.includes('example.com/config-revision=7') && d.chips.some((c) => /^kubectl\.kubernetes\.io\/last-applied-configuration=\(\d+ B, in the JSON below\)$/.test(c)), JSON.stringify({ kv: d.kv, owner: d.owner, chips: d.chips }));
    check(`${theme}: the Data table: every key with its size; a plain value as text, the multi-line value whole in the shared code block with its copy button, binaryData as its size only`,
      Object.keys(d.keys).join(',') === 'LOG_LEVEL,UPSTREAM_URL,api-token,application.yaml,db_password,logo.png' && d.keys.LOG_LEVEL.text === 'info' && d.keys.LOG_LEVEL.size === '4 B' && !d.keys.LOG_LEVEL.pre
      && d.keys['application.yaml'].pre && d.keys['application.yaml'].copy && d.keys['application.yaml'].text === 'server:\n  port: 8080\n  upstream: https://api.example.com/v1\nretries: 3\nfeatures:\n  refunds: true\n  ledger-export: false\n'
      && d.keys['logo.png'].text === 'binary, 70 B' && d.keys['logo.png'].size === '70 B', JSON.stringify(d.keys));
    check(`${theme}: the values under the credential-like keys are masked ("•••• (N bytes)"), the bar offers "Reveal masked values" and counts them; the placeholders are nowhere in the frame`,
      d.keys.db_password.text === '•••• (31 bytes)' && d.keys.db_password.masked && d.keys['api-token'].text === '•••• (28 bytes)' && d.reveal && d.reveal.text === 'Reveal masked values' && d.reveal.status === '2 credential-like values masked'
      && await frame.evaluate(({ a, b }) => { const html = document.documentElement.innerHTML; return !html.includes(a) && !html.includes(b); }, { a: PASSWORD, b: TOKEN }), JSON.stringify({ k: d.keys.db_password, r: d.reveal }));
    check(`${theme}: the detail asked the route nothing`, calls.length === 0, JSON.stringify(calls));
    let json = await jsonText(frame);
    let parsed = null; try { parsed = JSON.parse(json.text); } catch { /* checked below */ }
    check(`${theme}: the JSON viewer shows the same object: the same masks under data, binaryData as its size, the last-applied copy masked; it offers no reveal of its own (the page's Reveal is the one way)`,
      !!parsed && parsed.kind === 'ConfigMap' && parsed.data.db_password === '•••• (31 bytes)' && parsed.data['api-token'] === '•••• (28 bytes)' && parsed.data.LOG_LEVEL === 'info' && parsed.binaryData['logo.png'] === '(binary, 70 B)'
      && /"db_password":"•••• \(31 bytes\)"/.test(parsed.metadata.annotations['kubectl.kubernetes.io/last-applied-configuration']) && !json.text.includes(PASSWORD) && !json.text.includes(TOKEN) && json.revealOwn === false && json.perValue === 0 && json.lines > 30, JSON.stringify({ json: json.text.slice(0, 300), revealOwn: json.revealOwn, perValue: json.perValue }));
    if (OUT) await page.screenshot({ path: path.join(OUT, `configmap-detail-1360-${theme}.png`), fullPage: false });
    for (const fw of [1360, 420]) {
      await frameWidth(page, fw);
      await frame.evaluate(() => { document.querySelectorAll('.ui-detail:not([hidden]) details.ui-detail-section').forEach((s) => { s.open = true; }); }); await sleep(300);
      const o = await overflow(frame);
      check(`${theme}: the Config Map detail has no horizontal overflow at ${fw} with every section open`, !o.pageOver && o.bad.length === 0, JSON.stringify(o));
    }
    await frameWidth(page, 1360);

    // ---- Reveal, Hide
    await frame.evaluate(() => { document.querySelector('button[data-configmap-reveal="reveal"]').click(); });
    await frame.waitForFunction(() => !!document.querySelector('button[data-configmap-reveal="hide"]'), null, { timeout: 30000 }).catch(() => {});
    d = await detail(frame);
    check(`${theme}: "Reveal masked values" asks the route with reveal: true and shows the values; the button turns to "Hide values"; the finding about masked values is gone`,
      calls.length === 1 && calls[0].reveal === true && calls[0].namespace === 'payments-demo' && calls[0].name === 'payments-config' && d.keys.db_password.text === PASSWORD && d.keys['api-token'].text === TOKEN && !d.keys.db_password.masked && d.reveal && d.reveal.text === 'Hide values' && d.reveal.status === '2 credential-like values shown' && !d.findings.includes('2 values masked')
      && d.keys['logo.png'].text === 'binary, 70 B', JSON.stringify({ calls, k: d.keys.db_password, r: d.reveal }));
    check(`${theme}: Used by stays as it was after a Reveal (it is the page's record, the route's answer is the values)`, !!d.usedBy && d.usedBy.rows.length === 2 && d.sections.includes('Used by 2'), JSON.stringify(d.usedBy));
    json = await jsonText(frame);
    parsed = null; try { parsed = JSON.parse(json.text); } catch { /* checked below */ }
    check(`${theme}: after Reveal the JSON viewer shows the values too (binaryData still its size)`, !!parsed && parsed.data.db_password === PASSWORD && parsed.data['api-token'] === TOKEN && parsed.binaryData['logo.png'] === '(binary, 70 B)', json.text.slice(0, 300));
    await frame.evaluate(() => { document.querySelector('button[data-configmap-reveal="hide"]').click(); });
    await frame.waitForFunction(() => !!document.querySelector('button[data-configmap-reveal="reveal"]'), null, { timeout: 30000 }).catch(() => {});
    d = await detail(frame);
    check(`${theme}: "Hide values" masks them again (the page's own record: no request) and the placeholders are gone from the frame`, calls.length === 1 && d.keys.db_password.text === '•••• (31 bytes)' && d.reveal.text === 'Reveal masked values'
      && await frame.evaluate(({ a, b }) => { const html = document.documentElement.innerHTML; return !html.includes(a) && !html.includes(b); }, { a: PASSWORD, b: TOKEN }), JSON.stringify({ calls: calls.length, k: d.keys.db_password }));
    // revealed, then left by Back: the next visit is masked
    await frame.evaluate(() => { document.querySelector('button[data-configmap-reveal="reveal"]').click(); });
    await frame.waitForFunction(() => !!document.querySelector('button[data-configmap-reveal="hide"]'), null, { timeout: 30000 }).catch(() => {});
    await frame.evaluate(() => window.diagDetail.back()); await sleep(500);
    const back = await frame.evaluate(() => ({ list: !document.getElementById('configmapListPanel').hidden, detail: document.getElementById('configmapDetail').hidden, rows: document.querySelectorAll('#configmap-table-body tr').length, focused: document.activeElement && document.activeElement.getAttribute('data-detail') }));
    check(`${theme}: Back returns to the list (four rows), the opened row focused`, back.list && back.detail && back.rows === 4 && back.focused === 'payments-demo/payments-config', JSON.stringify(back));
    const gone = await frame.evaluate(({ a, b }) => { const html = document.documentElement.innerHTML; return !html.includes(a) && !html.includes(b); }, { a: PASSWORD, b: TOKEN });
    check(`${theme}: back on the list after a Reveal, no revealed value is left anywhere in the frame`, gone);
    await frame.locator('tr[data-detail="payments-demo/payments-config"] > td:nth-child(1)').click({ position: { x: 20, y: 10 } });
    d = await detail(frame);
    check(`${theme}: a detail opened again is masked again (reveal is never remembered), without a request`, d.open && calls.length === 2 && d.keys.db_password.text === '•••• (31 bytes)' && d.reveal.text === 'Reveal masked values', JSON.stringify({ calls: calls.length, k: d.keys && d.keys.db_password }));
    // Previous walks the list's order: the CA bundle, not credential-like, shown as it is, no Reveal offered
    await frame.evaluate(() => { document.querySelector('.ui-detail:not([hidden]) [data-detail-prev]').click(); });
    await frame.waitForFunction(() => { const v = document.querySelector('.ui-detail:not([hidden])'); return v && v.querySelector('.ui-detail-title').textContent === 'kube-root-ca.crt' && !!v.querySelector('#configmap-keys'); }, null, { timeout: 30000 }).catch(() => {});
    d = await detail(frame);
    check(`${theme}: Previous opens the config map before it: a CA bundle under ca.crt is shown (a certificate is not a credential), no Reveal`, d.open && d.title === 'kube-root-ca.crt' && d.pos === '3 of 4' && d.keys['ca.crt'].pre && /^-----BEGIN CERTIFICATE-----\n/.test(d.keys['ca.crt'].text) && d.reveal === null, JSON.stringify({ t: d.title, p: d.pos, k: d.keys, s: d.sections }).slice(0, 600));
    check(`${theme}: the CA bundle is used by the pod whose service account volume projects it`, !!d.usedBy && d.usedBy.rows.join('\n') === 'Pod|payments-api-5f6d7c8b9-uvwxy|workloads|pod|detail=payments-demo/payments-api-5f6d7c8b9-uvwxy|projected volume kube-api-access-x1y2z', JSON.stringify(d.usedBy));
    await frame.evaluate(() => window.diagDetail.back()); await sleep(400);
    // the cross-link query
    await frame.evaluate(() => window.diagLinks.applyQuery('detail=kube-system/cluster-config-v1'));
    await frame.waitForFunction(() => { const v = document.querySelector('.ui-detail:not([hidden])'); return v && v.querySelector('.ui-detail-title').textContent === 'cluster-config-v1' && !!v.querySelector('#configmap-keys'); }, null, { timeout: 30000 }).catch(() => {});
    d = await detail(frame);
    check(`${theme}: the cross-link query "detail=<ns>/<name>" opens that detail (the one-object file's config map, its install-config multi-line)`, d.open && d.title === 'cluster-config-v1' && d.kv.File === 'namespaces/kube-system/configmaps/cluster-config-v1.yaml' && d.keys['install-config'].pre && /networkType: OVNKubernetes/.test(d.keys['install-config'].text), JSON.stringify({ t: d.title, kv: d.kv }).slice(0, 500));
    check(`${theme}: a config map nothing reads says so in Used by (count 0), never an empty table`, !!d.usedBy && d.usedBy.rows.length === 0 && d.usedBy.text === 'No pod and no workload of kube-system in the gather mounts or reads this config map.' && d.sections.includes('Used by 0'), JSON.stringify(d.usedBy));
    await frame.evaluate(() => window.diagDetail.back()); await sleep(300);
    // a config map the gather does not hold: the route's 404 reads as a sentence, never a stack
    const missing = await frame.evaluate(async () => { const r = await window.diagnosticsApiRequest('/mustgather_configmap', { directory: 'x', namespace: 'payments-demo', name: 'nope' }); return { ok: r.ok, status: r.status, error: r.json && r.json.error }; });
    check(`${theme}: the frame's request for an unknown config map is answered 404 with a readable reason`, missing.ok === false && missing.status === 404 && missing.error === 'no such config map in this must-gather', JSON.stringify(missing));

    // ---- Used by's links open the user's detail; the Deployment detail links back (its pod template's envFrom, its Volumes)
    const linksOf = (f, name) => f.evaluate((name) => { const v = document.querySelector('.ui-detail:not([hidden])'); const sec = v && Array.from(v.querySelectorAll('details.ui-detail-section')).find((x) => x.querySelector('summary').textContent.trim().startsWith(name)); if (!sec) return null; return { rows: Array.from(sec.querySelectorAll('tbody tr')).map((r) => Array.from(r.cells).map((c) => c.textContent.trim()).join('|')), links: Array.from(sec.querySelectorAll('button.ui-link[data-sub-tab="configmap"], button.ui-link[data-sub-tab="secret"]')).map((b) => [b.textContent.trim(), b.getAttribute('data-sub-tab'), b.getAttribute('data-query')].join('|')) }; }, name);
    const titled = (f, title) => (f ? f.waitForFunction((title) => { const v = document.querySelector('.ui-detail:not([hidden])'); return !!v && v.querySelector('.ui-detail-title').textContent === title; }, title, { timeout: 30000 }).then(() => true).catch(() => false) : false);
    await frame.evaluate(() => window.diagLinks.applyQuery('detail=payments-demo/payments-config'));
    await titled(frame, 'payments-config');
    await frame.evaluate(() => { document.querySelector('#configmap-used-by button.ui-link[data-sub-tab="deployment"]').click(); });
    const deps = await frameFor(page, 'deployment');
    const onDep = await titled(deps, 'payments-api');
    const depVols = onDep ? await linksOf(deps, 'Volumes') : null;
    const depEnv = onDep ? await linksOf(deps, 'Pod template') : null;
    check(`${theme}: the Deployment link of Used by opens Workloads > Deployment on that deployment's detail`, onDep, JSON.stringify({ onDep }));
    check(`${theme}: the Deployment detail links back: its pod template's envFrom names the config map as a link, and its Volumes (the projected one) link the config map and the secret it projects`,
      !!depVols && !!depEnv && depEnv.links.includes('payments-config|configmap|detail=payments-demo/payments-config') && depVols.rows.join('\n') === 'settings|projected|configmap payments-configsecret payments-api-tls'
      && depVols.links.join(',') === 'payments-config|configmap|detail=payments-demo/payments-config,payments-api-tls|secret|detail=payments-demo/payments-api-tls', JSON.stringify({ depVols, depEnv }));
    if (onDep) {
      const before = calls.length;
      await deps.evaluate(() => { const v = document.querySelector('.ui-detail:not([hidden])'); const sec = Array.from(v.querySelectorAll('details.ui-detail-section')).find((x) => x.querySelector('summary').textContent.trim().startsWith('Volumes')); sec.open = true; sec.querySelector('button.ui-link[data-sub-tab="configmap"]').click(); });
      const again = await frameFor(page, 'configmap');
      const landed = await titled(again, 'payments-config');
      check(`${theme}: that link opens the config map's detail again, from the page's record (no request)`, landed && calls.length === before && (await detail(again)).usedBy.rows.length === 2, JSON.stringify({ landed, calls: calls.length - before }));
      if (landed) {
        await again.evaluate(() => { document.querySelector('#configmap-used-by button.ui-link[data-sub-tab="pod"]').click(); });
        const onPod = await titled(await frameFor(page, 'pod'), 'payments-api-5f6d7c8b9-uvwxy');
        check(`${theme}: the Pod link of Used by opens Workloads > Pod on that pod's detail`, onPod);
      }
    }

    // ---- the Pod detail links the config map its env and its volume read
    const pods = await openTab(page, 'Workloads', 'Pod', 'pod');
    check(`${theme}: the Pods page renders`, !!pods);
    if (pods) {
      await pods.evaluate(() => { document.querySelector('tr[data-detail="payments-demo/payments-api-5f6d7c8b9-uvwxy"]').click(); }); await sleep(900);
      const links = await pods.evaluate(() => { const v = document.querySelector('.ui-detail:not([hidden])'); if (!v) return null; const sec = (name) => Array.from(v.querySelectorAll('details.ui-detail-section')).find((d) => d.querySelector('summary').textContent.trim().startsWith(name)); const of = (s) => (s ? Array.from(s.querySelectorAll('button.ui-link[data-sub-tab="configmap"]')).map((b) => [b.textContent.trim(), b.getAttribute('data-tab'), b.getAttribute('data-query')].join('|')) : []); const env = Array.from(sec('Containers').querySelectorAll('.ui-kv > div')).find((x) => x.querySelector('dt').textContent === 'Env'); return { env: of(sec('Containers')), envText: env ? env.querySelector('dd').textContent.trim() : '', vol: of(sec('Volumes')), volRows: Array.from(sec('Volumes').querySelectorAll('tbody tr')).map((r) => Array.from(r.cells).map((c) => c.textContent.trim()).join('|')) }; });
      check(`${theme}: the Pod detail: the env's source reads "configmap payments-config/LOG_LEVEL" with the name a link to the config map, the configMap volume's source is the same link, and the projected volume links the config map it projects beside its other sources as text`,
        !!links && links.env.join(',') === 'payments-config|workloads|detail=payments-demo/payments-config' && links.envText.startsWith('LOG_LEVEL ← configmap payments-config/LOG_LEVEL') && links.vol.join(',') === 'kube-root-ca.crt|workloads|detail=payments-demo/kube-root-ca.crt,payments-config|workloads|detail=payments-demo/payments-config' && links.volRows.includes('config|configMap|payments-config') && links.volRows.includes('kube-api-access-x1y2z|projected|configmap kube-root-ca.crtserviceAccountToken'), JSON.stringify(links));
      const before = calls.length;
      await pods.evaluate(() => { const v = document.querySelector('.ui-detail:not([hidden])'); const sec = Array.from(v.querySelectorAll('details.ui-detail-section')).find((d) => d.querySelector('summary').textContent.trim().startsWith('Volumes')); sec.open = true; sec.querySelector('button.ui-link[data-sub-tab="configmap"][data-query="detail=payments-demo/payments-config"]').click(); });
      const target = await frameFor(page, 'configmap');
      const landed = target ? await target.waitForFunction(() => { const v = document.querySelector('.ui-detail:not([hidden])'); return !!v && v.querySelector('.ui-detail-title').textContent === 'payments-config' && !!v.querySelector('#configmap-keys'); }, null, { timeout: 30000 }).then(() => true).catch(() => false) : false;
      const td = landed ? await detail(target) : { open: false };
      check(`${theme}: the link opens Workloads > Config Map on that config map's detail, masked`, landed && td.title === 'payments-config' && td.keys.db_password.text === '•••• (31 bytes)' && calls.length === before, JSON.stringify({ landed, t: td.title, calls: calls.length - before }));
    }
    // "Open pods": the Pods page searched for the config map's name - the pods that mount or read it
    const from = await frameFor(page, 'configmap');
    if (from && (await detail(from)).open) {
      await from.evaluate(() => { Array.from(document.querySelectorAll('.ui-detail:not([hidden]) .ui-detail-actions button')).find((b) => b.textContent.trim() === 'Open pods').click(); });
      const users = await frameFor(page, 'pod');
      if (users) await sleep(900);
      const found = users ? await users.evaluate(() => ({ rows: Array.from(document.querySelectorAll('tbody tr[data-detail]')).map((r) => r.getAttribute('data-detail')), search: (document.querySelector('[data-ui-search]') || {}).value })) : null;
      check(`${theme}: "Open pods" opens the Pods page searched for the config map: the one pod that mounts and reads it`, !!found && found.search === 'payments-config' && found.rows.join(',') === 'payments-demo/payments-api-5f6d7c8b9-uvwxy', JSON.stringify(found));
    }
    check(`${theme}: no page error`, errors.length === 0, errors.join(' | '));
    await context.close();
  }
} finally {
  await stop();
}
console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
