#!/usr/bin/env node
/*
 * Workloads > Secret of a must-gather in the real Diagnostics frame (backend/templates/tabs/mustgather_secret.html
 * over backend/parsers/mustgather/secret.py and the /mustgather_secret route).
 *
 * Static: the tab is registered under Workloads right after Config Map with an icon the sidebar maps; the frame
 * bridge allow-lists the route; the template is the Config Map page for another kind - the shared pieces, the
 * Stateful Sets' rows, the shared detail of an object with keyed values (k8sDetail.keyed) - with no styling and no
 * request of its own; the Pod and Deployment details link the secrets an env, an envFrom, a volume and the pull
 * secrets name.
 *
 * Browser (the app in Vite, playwright-core, the synthetic must-gather rendered through Flask; the route answered
 * by the real backend code through the Flask test client): the sidebar lists Secret after Config Map; the list has
 * the twelve planted secrets with their types, key counts and sizes, and no value anywhere in the page; the search
 * reads names, types and key names, the namespace and the type selects filter; a real click on a row opens the
 * shared detail at once, from the page's own record, without a request - the type badge, the Findings, the Summary
 * (type, owner linked, labels and annotations as chips), the Data table with EVERY value masked and the value
 * must-gather emptied reading "not collected by must-gather", Events, Field ownership and the JSON viewer with the
 * same masks; "Reveal masked values" asks the route with reveal: true and shows text values decoded, bytes as a
 * size; "Hide values" masks again without a request; a revealed detail left by Back leaves no value in the frame
 * and reopens masked; Used by (the shared k8sDetail.usedBy, from the page's own record): the deployment and the pod
 * that read the secret, each with how (envFrom, an env key, a volume, a projected volume, "image pull secret"), each
 * a link into its detail, names only - never a value - and the same after a Reveal; a secret nothing reads says so;
 * a secret whose values were all emptied says so and offers no Reveal; a service account token
 * shows its service account; a TLS secret links to its entry in Security & Certificates > TLS Secret Expiration;
 * the Pod detail's env, env from, secret volume and image pull secrets and the Deployment detail's pod template
 * and pull secrets link to the secret; no horizontal overflow at 1360 and 420; dark and light.
 *
 * Nothing here copies to the clipboard, and the only processes started are this test's own Vite and Chromium.
 *
 *   node tests/mustgather-secret-frame.test.mjs      env: SMOKE_PORT, SECRET_OUT (screenshots), SKIP_BROWSER_TESTS=1 (static only)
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
const TOKEN = 'PLACEHOLDER-not-a-real-api-token';
const CLIENT = 'PLACEHOLDER-not-a-real-client-password';
const B64 = Buffer.from(TOKEN).toString('base64');


// ---------------------------------------------------------------------------
// Static
// ---------------------------------------------------------------------------
{
  const registry = read('backend/log_viewer.py');
  // the must-gather registry's own groups: the sosreport registry before it has a 'security' group too
  const mustgather = registry.slice(registry.indexOf("'mustgather': {"));
  const workloads = mustgather.slice(mustgather.indexOf("'workloads': {"), mustgather.indexOf("'security': {"));
  check('the registry lists Secret under Workloads, right after Config Map; Security & Certificates keeps the TLS Secret Expiration page', /'configmap': \{[^}]*\},\s*(#[^\n]*\n\s*)*'secret': \{\s*'module': 'parsers\.mustgather\.secret',\s*'icon': 'fas fa-key',\s*'label': 'Secret'/.test(workloads) && /'tls_secrets': \{/.test(registry.slice(registry.indexOf("'security': {"))));
  const diag = read('src/components/DiagnosticsPage.jsx');
  check('the sidebar maps the tab\'s icon and the frame bridge allow-lists /mustgather_secret (a plain request, not a stream)',
    /'fas fa-key': KeyRound/.test(diag) && /DIAGNOSTICS_API_ALLOWLIST = new Set\(\[[^\]]*'\/mustgather_secret'/.test(diag) && !/DIAGNOSTICS_API_STREAM_ALLOWLIST = new Set\(\[[^\]]*mustgather_secret/.test(diag));
  const tpl = read('backend/templates/tabs/mustgather_secret.html');
  const keyed = read('backend/templates/tabs/_detail.html');
  check('the template is on the shared pieces: the Findings strip, the filter bar with the page\'s search field, the pager, the detail page and the shared detail of an object with keyed values (k8sDetail.keyed, the Config Map page\'s)',
    /ui\.findings\(findings\)/.test(tpl) && /ui\.filter_bar\(\)/.test(tpl) && /data-ui-search/.test(tpl) && /diagPager\.render/.test(tpl) && /ui\.detail_page\('secretDetail'\)/.test(tpl) && /detail\.k8s_detail_script\(\)/.test(tpl) && /K\.keyed\(\{/.test(tpl) && /K\.keyed\(\{/.test(read('backend/templates/tabs/mustgather_configmap.html')));
  check('the rows are drawn like the Stateful Sets\' (the same row class, plain cells: no clamp that could take the click)',
    tpl.includes("row.className = 'cursor-pointer border-b hover:bg-gray-50 dark:hover:bg-gray-800';") && !/ui-cmd/.test(tpl));
  check('the template has no styling of its own (no style attribute, no <style>, no colour value, no innerHTML) and no request of its own (the shared detail asks the route)',
    !/\sstyle=/.test(tpl) && !/<style/.test(tpl) && !/#[0-9a-fA-F]{3,8}\b/.test(tpl) && !/rgba?\(/.test(tpl) && !/\.style\./.test(tpl) && !/innerHTML/.test(tpl) && !/api\(|fetch\(|diagnosticsApiRequest/.test(tpl) && /route: '\/mustgather_secret'/.test(tpl) && /var rows = \{\{ data\.secrets \| tojson \}\};/.test(tpl));
  check('the shared detail says what the gather does not hold: a value that was not collected reads so, never a blank', /if \(k\.collected === false\) return D\.el\('span', 'ui-muted', 'not collected by must-gather'\);/.test(keyed) && /not collected by must-gather: it empties the values/.test(keyed));
  check('the shared detail links a secret an env or an envFrom reads (k8sDetail.secretLink), the Pod detail its secret volumes and pull secrets, the Deployment detail its template\'s pull secrets',
    /function secretLink\(name, ns\) \{ return D\.link\(name, 'workloads', 'secret', 'detail=' \+ ns \+ '\/' \+ name/.test(keyed) && /secretLink: secretLink/.test(keyed) && /\^\(configmap\|secret\) /.test(keyed)
    && /K\.volumes\(vols, pod\.namespace\)/.test(read('backend/templates/tabs/mustgather_pod.html')) && /\(v\.kind === 'secret' \? secretLink : configMapLink\)\(v\.source, ns\)/.test(keyed) && /K\.pullSecrets\(\(pod\.raw \|\| \{\}\)\.spec, pod\.namespace\)/.test(read('backend/templates/tabs/mustgather_pod.html')) && /K\.pullSecrets\(/.test(read('backend/templates/tabs/mustgather_deployment.html')));
  const parser = read('backend/parsers/mustgather/secret.py');
  check('Used by is the shared one, as the Config Maps\': the parser puts _objects.used_by(…, \'secret\', name) of the shared namespace_users into the page\'s record, the shared keyed detail draws it (k8sDetail.usedBy); the route\'s record (the Reveal) does not carry it and the template draws nothing of it itself',
    /r\['_detail'\]\['used_by'\] = _objects\.used_by\(users\[ns_dir\], ns_dir, 'secret', r\['name'\]\)/.test(parser) && /_objects\.namespace_users\(root, ns_dir, MAX_FILE_BYTES\)/.test(parser) && !/used_by/.test(parser.slice(parser.indexOf('def detail_of(')))
    && /var used = \(r\._detail \|\| \{\}\)\.used_by;/.test(keyed) && /usedBy\(used, o\.noun, o\.id \+ '-used-by'\)/.test(keyed) && /'image pull secret'/.test(read('backend/parsers/mustgather/detail.py')) && !/used_by|Used by/.test(tpl));
  check('the parser masks every value, reads through the shared confined reader (as the Config Maps) and does not parse certificates (the TLS page does)', /shown, rec\['masked'\] = _mask\(size\), True/.test(parser) && /_objects\.scan\(directory, 'secrets', 'Secret', _row, MAX_FILE_BYTES\)/.test(parser) && /_objects\.scan\(directory, 'configmaps', 'ConfigMap', _row, MAX_FILE_BYTES\)/.test(read('backend/parsers/mustgather/configmap.py')) && !/x509|cryptography|ssl/.test(parser));
}
if (process.env.SKIP_BROWSER_TESTS) { console.log(failed ? `\n${failed} check(s) failed` : '\nAll static checks passed (browser part skipped)'); process.exit(failed ? 1 : 0); }
let pw; try { pw = req('playwright-core'); } catch { console.log('SKIP: playwright-core is not installed'); process.exit(failed ? 1 : 0); }
const PYTHON = path.join(REPO, 'backend', 'venv', 'bin', 'python');
if (!fs.existsSync(PYTHON)) { console.log('SKIP: backend/venv missing - cannot render the tabs'); process.exit(failed ? 1 : 0); }

// ---------------------------------------------------------------------------
// The fixture: the synthetic must-gather, the tabs rendered through Flask
// ---------------------------------------------------------------------------
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'mustgather-secret-frame-'));
const gen = spawnSync(PYTHON, [path.join(REPO, 'tests', 'fixtures', 'diagnostics-mock', 'generate.py'), '--out', work, '--no-archives'], { encoding: 'utf8' });
if (gen.status !== 0) { console.log('SKIP: could not build the synthetic diagnostics fixtures: ' + (gen.stderr || '').slice(0, 200)); process.exit(failed ? 1 : 0); }
const NAME = 'must-gather.local.1234567890';
const GATHER = path.join(work, NAME);
const KEYS = ['secret', 'pod', 'deployment', 'tls_secrets'];
const htmlDir = path.join(work, 'html');
const ren = spawnSync(PYTHON, [path.join(REPO, 'tests', 'helpers', 'diagnostics-render.py'), '--out', htmlDir, '--fixture', GATHER, '--report-type', 'mustgather', '--tabs', ...KEYS], { encoding: 'utf8' });
check('the Secret, Pods, Deployments and TLS Secret Expiration tabs render through Flask over the synthetic must-gather', ren.status === 0, (ren.stderr || '').slice(-400));
if (ren.status !== 0) { console.log(`\n${failed} check(s) failed`); process.exit(1); }
const report = { name: NAME, path: '/tmp/mustgather-secret/' + NAME, type: 'mustgather', modified: 1760000000, html: Object.fromEntries(KEYS.map((k) => [k, fs.readFileSync(path.join(htmlDir, `${k}.html`), 'utf8')])), tabs: JSON.parse(fs.readFileSync(path.join(htmlDir, 'tabs.json'), 'utf8')) };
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

const PORT = Number(process.env.SMOKE_PORT || 5356);
const OUT = process.env.SECRET_OUT || '';   // screenshots of the list and the detail, dark and light, when set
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
    try { localStorage.setItem('whatsNewLastSeen', '99.0.0'); localStorage.setItem('app-theme', JSON.stringify(theme)); localStorage.setItem('diagnosticsReportsDirectory', '/tmp/mustgather-secret'); localStorage.removeItem('diagnostics-page-session'); } catch { /* storage off */ }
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
  await context.route('http://localhost:8080/mustgather_secret', (r) => { let body = {}; try { body = r.request().postDataJSON() || {}; } catch { /* no body */ } calls.push(body); const a = backend('/mustgather_secret', { ...body, directory: GATHER }); r.fulfill({ status: a.status, json: a.json }); });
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
const listRows = (frame) => frame.evaluate(() => Array.from(document.querySelectorAll('#secret-table-body tr')).map((r) => Array.from(r.cells).map((c) => c.textContent.trim())));
const setField = (frame, id, value) => frame.evaluate(({ id, value }) => { const f = document.getElementById(id); if (f.type === 'checkbox') { f.checked = !!value; f.dispatchEvent(new Event('change', { bubbles: true })); } else { f.value = value; f.dispatchEvent(new Event(f.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })); } }, { id, value });
const detail = (frame) => frame.evaluate(() => {
  const v = document.querySelector('.ui-detail:not([hidden])');
  if (!v) return { open: false };
  const section = (name) => Array.from(v.querySelectorAll('details.ui-detail-section')).find((d) => d.querySelector('summary').textContent.trim().startsWith(name));
  const kv = {}; const sum = section('Summary'); if (sum) sum.querySelectorAll('.ui-kv > div').forEach((d) => { kv[d.querySelector('dt').textContent] = d.querySelector('dd').textContent.trim(); });
  const data = section('Data');
  const keys = {}; if (data) data.querySelectorAll('#secret-keys tbody tr').forEach((r) => { keys[r.cells[0].textContent.trim()] = { size: r.cells[1].textContent.trim(), text: r.cells[2].textContent, pre: !!r.cells[2].querySelector('.ui-code > pre.ui-code-text'), copy: !!r.cells[2].querySelector('.ui-code > button.ui-code-copy'), masked: !!r.cells[2].querySelector('.ui-masked-dots') }; });
  const reveal = data && data.querySelector('button[data-secret-reveal]');
  const note = data && data.querySelector('p.ui-muted');
  return {
    open: true, title: v.querySelector('.ui-detail-title').textContent, crumbs: Array.from(v.querySelectorAll('.ui-detail-crumb')).map((c) => c.textContent), badge: v.querySelector('.ui-detail-badge').textContent.trim(),
    actions: Array.from(v.querySelectorAll('.ui-detail-actions button')).map((b) => b.textContent.trim()), pos: v.querySelector('.ui-detail-pos').textContent,
    sections: Array.from(v.querySelectorAll('details.ui-detail-section > summary')).map((s) => s.textContent.trim()), findings: Array.from(v.querySelectorAll('.ui-finding-title')).map((f) => f.textContent),
    kv, keys, note: note ? note.textContent : '', reveal: reveal ? { text: reveal.textContent.trim(), status: data.querySelector('.ui-filterbar .ui-status').textContent.trim() } : null,
    owner: sum ? Array.from(sum.querySelectorAll('button.ui-link[data-tab]')).map((b) => [b.textContent.trim(), b.getAttribute('data-tab'), b.getAttribute('data-sub-tab'), b.getAttribute('data-query')].join('|')) : [],
    chips: sum ? Array.from(sum.querySelectorAll('.ui-chip')).map((c) => c.textContent.trim()) : [],
    listHidden: document.getElementById('secretListPanel').hidden, text: v.textContent,
    usedBy: (() => { const sec = section('Used by'); if (!sec) return null; return { open: sec.open, all: sec.textContent, text: sec.querySelector('p.ui-muted') ? sec.querySelector('p.ui-muted').textContent : '', rows: Array.from(sec.querySelectorAll('#secret-used-by tbody tr')).map((r) => { const b = r.cells[1].querySelector('button.ui-link'); return [r.cells[0].textContent.trim(), b ? [b.textContent.trim(), b.getAttribute('data-tab'), b.getAttribute('data-sub-tab'), b.getAttribute('data-query')].join('|') : r.cells[1].textContent.trim(), Array.from(r.cells[2].querySelectorAll('li')).map((li) => li.textContent).join('; ')].join('|'); }) }; })(),
  };
});
const jsonText = async (frame) => {
  await frame.evaluate(() => { const sec = Array.from(document.querySelectorAll('.ui-detail:not([hidden]) details.ui-detail-section')).find((d) => d.querySelector('summary').textContent.trim() === 'Secret JSON'); sec.open = true; sec.dispatchEvent(new Event('toggle')); });
  await sleep(700);
  return frame.evaluate(() => { const sec = Array.from(document.querySelectorAll('.ui-detail:not([hidden]) details.ui-detail-section')).find((d) => d.querySelector('summary').textContent.trim() === 'Secret JSON'); const bar = sec.querySelector('.ui-code-bar'); return { text: Array.from(sec.querySelectorAll('.ui-code-line-text')).map((l) => l.textContent).join('\n'), lines: sec.querySelectorAll('.ui-code-line-text').length, revealOwn: bar ? Array.from(bar.querySelectorAll('button')).some((b) => /Reveal secrets/.test(b.textContent) && !b.hidden) : null, perValue: sec.querySelectorAll('.ui-code-reveal').length }; });
};

check('the rendered page holds masks and sizes only: no placeholder, no base64 of one, no certificate text', report.html.secret.includes('(32 bytes)') && !report.html.secret.includes(TOKEN) && !report.html.secret.includes(B64) && !report.html.secret.includes(CLIENT) && !report.html.secret.includes('BEGIN CERTIFICATE') && !report.html.secret.includes('UkVEQUNURUQ'));
const clean = (frame) => frame.evaluate(({ a, b, c }) => { const html = document.documentElement.innerHTML; return !html.includes(a) && !html.includes(b) && !html.includes(c); }, { a: TOKEN, b: CLIENT, c: B64 });
const titleOf = (frame) => frame.evaluate(() => { const v = document.querySelector('.ui-detail:not([hidden])'); return v ? v.querySelector('.ui-detail-title').textContent : null; });
const KEY = 'payments-demo/payments-api-secrets';
const API_POD = 'payments-api-5f6d7c8b9-uvwxy';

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
    check(`${theme}: the sidebar lists Secret under Workloads, right after Config Map; TLS Secret Expiration stays under Security & Certificates`, side.indexOf('Secret') === side.indexOf('Config Map') + 1 && side.indexOf('Secret') < side.indexOf('Security & Certificates'), side.join(' | '));
    const frame = await openTab(page, 'Workloads', 'Secret', 'secret');
    check(`${theme}: the Secret page renders in the frame`, !!frame);
    if (!frame) { await context.close(); continue; }
    if (OUT) await page.screenshot({ path: path.join(OUT, `secret-list-1360-${theme}.png`), fullPage: false });
    let rows = await listRows(frame);
    const head = await frame.evaluate(() => ({ cols: Array.from(document.querySelectorAll('#secretListPanel thead th')).map((t) => t.textContent.trim()), count: document.getElementById('filteredSecretCount').textContent, strip: Array.from(document.querySelectorAll('#diagnostics-content > .ui-findings .ui-finding-title')).map((f) => f.textContent), namespaces: Array.from(document.getElementById('secretNamespaceFilter').options).map((o) => o.textContent), types: Array.from(document.getElementById('secretTypeFilter').options).map((o) => o.textContent) }));
    const mine = rows.find((r) => r[1] === 'payments-api-secrets') || [];
    check(`${theme}: the list: Namespace, Name, Type, Keys, Size, Created; the twelve secrets sorted by namespace and name, with their types, key counts, sizes and creation times`,
      head.cols.join(',') === 'Namespace,Name,Type,Keys,Size,Created' && rows.length === 12 && rows[0][0] === 'openshift-monitoring' && rows[11][1] === 'postgres-demo-credentials' && mine.join('|') === 'payments-demo|payments-api-secrets|Opaque|4|174 B|2026-10-03 14:40:12 (9 d)' && head.count === '12 of 12 secrets', JSON.stringify({ head, mine }));
    check(`${theme}: the page's Findings strip says how much of the values the gather holds; the selects list the namespaces and the types`,
      head.strip.includes('Values of 3 secrets not collected by must-gather') && head.strip.includes('12 secrets in 2 namespaces') && head.namespaces.join(',') === 'All,openshift-monitoring,payments-demo' && head.types.join(',') === 'All,Opaque,kubernetes.io/dockerconfigjson,kubernetes.io/service-account-token,kubernetes.io/tls', JSON.stringify(head));
    check(`${theme}: no value of any secret is in the list page (no placeholder, no base64 of one)`, await clean(frame));
    await setField(frame, 'search-input', 'client.properties'); const byKey = (await listRows(frame)).map((r) => r[1]).join(',');
    await setField(frame, 'search-input', 'DOCKERCONFIGJSON'); const byType = (await listRows(frame)).map((r) => r[1]).join(',');
    await setField(frame, 'search-input', 'payments token'); const byBoth = (await listRows(frame)).map((r) => r[1]).join(',');
    const status = await frame.evaluate(() => document.getElementById('filteredSecretCount').textContent);
    await setField(frame, 'search-input', 'no-such-thing'); const none = (await listRows(frame)).length;
    await setField(frame, 'search-input', '');
    check(`${theme}: the search finds a secret by a key name, by its type (any case) and by several words; the status says the filter; nothing matches nothing`, byKey === 'payments-api-secrets' && byType === 'payments-pull-secret' && byBoth === 'payments-api-secrets,payments-builder-token-x7k2p' && /^2 of 12 shown · filter: search "payments token"$/.test(status) && none === 0, JSON.stringify({ byKey, byType, byBoth, status, none }));
    await setField(frame, 'secretNamespaceFilter', 'payments-demo'); const inNs = (await listRows(frame)).length;
    await setField(frame, 'secretTypeFilter', 'kubernetes.io/tls'); const inBoth = (await listRows(frame)).map((r) => r[1]).join(',');
    await setField(frame, 'secretNamespaceFilter', ''); const ofType = (await listRows(frame)).length;
    const typeStatus = await frame.evaluate(() => document.getElementById('filteredSecretCount').textContent);
    await setField(frame, 'secretTypeFilter', '');
    check(`${theme}: the namespace select and the type select filter the list, alone and together`, inNs === 5 && inBoth === 'payments-api-tls' && ofType === 7 && /filter: type kubernetes\.io\/tls$/.test(typeStatus), JSON.stringify({ inNs, inBoth, ofType, typeStatus }));
    await frame.evaluate(() => window.sortBy('type')); const byTypeSort = (await listRows(frame)).map((r) => r[2]);
    await frame.evaluate(() => window.sortBy('size')); await frame.evaluate(() => window.sortBy('size')); const bySizeDesc = (await listRows(frame))[0][1];
    await frame.evaluate(() => window.sortBy('namespace'));
    check(`${theme}: a header click sorts (Type: Opaque first; Size twice: the largest first)`, byTypeSort[0] === 'Opaque' && byTypeSort[11] === 'kubernetes.io/tls' && bySizeDesc === 'node-exporter-tls', JSON.stringify({ byTypeSort, bySizeDesc }));   // the one secret that carries a real (made-up, 1024-bit) certificate: the Security checks' E3

    // ---- the detail, masked: a real mouse click on the name's text
    await frame.locator(`tr[data-detail="${KEY}"] > td:nth-child(2)`).click({ position: { x: 20, y: 10 } });
    let d = await detail(frame);
    check(`${theme}: a click on the name in the row opens the detail at once, whole (the Data table in it), without asking the backend`, d.open && Object.keys(d.keys).length === 4 && calls.length === 0, JSON.stringify({ open: d.open, calls }));
    check(`${theme}: the detail's bar: the title, the breadcrumb Secrets / namespace / name, the type as the badge, the quick actions; the list is hidden`,
      d.open && d.title === 'payments-api-secrets' && d.crumbs.join('/') === 'Secrets/payments-demo/payments-api-secrets' && d.badge === 'Opaque' && d.actions.join(',') === 'Copy name,Copy JSON,Open pods,Open events' && d.listHidden, JSON.stringify({ t: d.title, c: d.crumbs, b: d.badge, a: d.actions }));
    check(`${theme}: the sections, in the order of every Workloads detail: Summary, Data, Used by, Events, Field ownership, Secret JSON`, d.open && d.sections.join(' | ') === 'Summary | Data 4 | Used by 2 | Events 0 | Field ownership 2 | Secret JSON', d.open && d.sections.join(' | '));
    check(`${theme}: Used by, open, from the page's own record: the deployment whose pod template reads the secret, then the pod, each a link to its detail with how it reads it (envFrom, the env and the key's name)`,
      !!d.usedBy && d.usedBy.open && d.usedBy.rows.join('\n') === ['Deployment|payments-api|workloads|deployment|detail=payments-demo/payments-api|envFrom (api); env API_TOKEN (api): key api-token',
        `Pod|${API_POD}|workloads|pod|detail=payments-demo/${API_POD}|envFrom (api); env API_TOKEN (api): key api-token`].join('\n') && calls.length === 0, JSON.stringify(d.usedBy));
    check(`${theme}: Used by names who and how only: no value, no mask and no size of the secret is in it`, !!d.usedBy && !d.usedBy.all.includes(TOKEN) && !d.usedBy.all.includes(B64) && !d.usedBy.all.includes(CLIENT) && !d.usedBy.all.includes('••••') && !/\d+ bytes/.test(d.usedBy.all), d.usedBy && d.usedBy.all);
    check(`${theme}: the secret's own Findings: the value must-gather did not collect, the person's edit before the gather`, d.open && d.findings.includes('1 of 4 values not collected by must-gather') && d.findings.some((f) => f.startsWith('Edited by kubectl-edit 35 min before the gather')), d.open && d.findings.join(' | '));
    check(`${theme}: the Summary: namespace, type, the keys and how many were not collected, the size, created, the owner as a link to the Deployment, the UID, the file, labels and annotations as chips (the last-applied copy masked)`,
      d.kv.Namespace === 'payments-demo' && d.kv.Type === 'Opaque' && d.kv.Keys === '4 (1 of them not collected by must-gather)' && d.kv.Size === '174 B' && d.kv.Created === '2026-10-03 14:40:12 (9 d before the gather)' && d.owner.includes('Deployment payments-api|workloads|deployment|payments-api')
      && d.kv.File === 'namespaces/payments-demo/core/secrets.yaml' && d.chips.includes('app=payments-api') && d.chips.includes('example.com/rotated-by=team-payments') && d.chips.some((c) => /^kubectl\.kubernetes\.io\/last-applied-configuration=•••• \(\d+ bytes\)$/.test(c)), JSON.stringify({ kv: d.kv, owner: d.owner, chips: d.chips }));
    check(`${theme}: the Data table: EVERY value the gather holds is masked ("•••• (N bytes)"), whatever its key; the emptied one reads "not collected by must-gather", not a blank; the bar counts them and offers Reveal`,
      Object.keys(d.keys).join(',') === 'api-token,client.properties,keystore.p12,signing-key' && d.keys['api-token'].text === '•••• (32 bytes)' && d.keys['api-token'].masked && d.keys['client.properties'].text === '•••• (94 bytes)' && d.keys['client.properties'].masked && d.keys['keystore.p12'].text === '•••• (48 bytes)'
      && d.keys['signing-key'].text === 'not collected by must-gather' && d.keys['signing-key'].size === '' && !d.keys['signing-key'].masked && d.reveal && d.reveal.text === 'Reveal masked values' && d.reveal.status === '3 values masked' && /^1 value of 4 was not collected by must-gather/.test(d.note), JSON.stringify({ k: d.keys, r: d.reveal, n: d.note }));
    check(`${theme}: no value is anywhere in the frame, and the detail asked the route nothing`, await clean(frame) && calls.length === 0, JSON.stringify(calls));
    let json = await jsonText(frame, 'Secret JSON');
    let parsed = null; try { parsed = JSON.parse(json.text); } catch { /* checked below */ }
    check(`${theme}: the JSON viewer shows the same object: the same masks under data, the last-applied copy masked whole; it offers no reveal of its own (the page's Reveal is the one way)`,
      !!parsed && parsed.kind === 'Secret' && parsed.type === 'Opaque' && parsed.data['api-token'] === '•••• (32 bytes)' && parsed.data['signing-key'] === '' && /^•••• \(\d+ bytes\)$/.test(parsed.metadata.annotations['kubectl.kubernetes.io/last-applied-configuration'])
      && !json.text.includes(TOKEN) && !json.text.includes(B64) && json.revealOwn === false && json.perValue === 0, JSON.stringify({ json: json.text.slice(0, 300), revealOwn: json.revealOwn, perValue: json.perValue }));
    if (OUT) await page.screenshot({ path: path.join(OUT, `secret-detail-1360-${theme}.png`), fullPage: false });
    for (const fw of [1360, 420]) {
      await frameWidth(page, fw);
      await frame.evaluate(() => { document.querySelectorAll('.ui-detail:not([hidden]) details.ui-detail-section').forEach((s) => { s.open = true; }); }); await sleep(300);
      const o = await overflow(frame);
      check(`${theme}: the Secret detail has no horizontal overflow at ${fw} with every section open`, !o.pageOver && o.bad.length === 0, JSON.stringify(o));
    }
    await frameWidth(page, 1360);

    // ---- Reveal, Hide
    await frame.evaluate(() => { document.querySelector('button[data-secret-reveal="reveal"]').click(); });
    await frame.waitForFunction(() => !!document.querySelector('button[data-secret-reveal="hide"]'), null, { timeout: 30000 }).catch(() => {});
    d = await detail(frame);
    check(`${theme}: "Reveal masked values" asks the route with reveal: true: a text value decoded, the multi-line one in the shared code block, bytes that are not text as their size, the emptied one still not collected; the button turns to "Hide values"`,
      calls.length === 1 && calls[0].reveal === true && calls[0].namespace === 'payments-demo' && calls[0].name === 'payments-api-secrets' && d.keys['api-token'].text === TOKEN && !d.keys['api-token'].masked
      && d.keys['client.properties'].pre && d.keys['client.properties'].text === `endpoint=https://api.example.com/v1\nuser=demo\npassword=${CLIENT}\n` && d.keys['keystore.p12'].text === 'binary, 48 B' && d.keys['signing-key'].text === 'not collected by must-gather'
      && d.reveal && d.reveal.text === 'Hide values' && d.reveal.status === '3 values shown', JSON.stringify({ calls, k: d.keys, r: d.reveal }));
    check(`${theme}: Used by stays as it was after a Reveal (it is the page's record, the route's answer is the values) and still holds no value`, !!d.usedBy && d.usedBy.rows.length === 2 && d.sections.includes('Used by 2') && !d.usedBy.all.includes(TOKEN) && !d.usedBy.all.includes(CLIENT), JSON.stringify(d.usedBy));
    json = await jsonText(frame, 'Secret JSON');
    parsed = null; try { parsed = JSON.parse(json.text); } catch { /* checked below */ }
    check(`${theme}: after Reveal the JSON viewer shows the decoded values too (the bytes still a size)`, !!parsed && parsed.data['api-token'] === TOKEN && parsed.data['keystore.p12'] === '(binary, 48 B)', json.text.slice(0, 300));
    await frame.evaluate(() => { document.querySelector('button[data-secret-reveal="hide"]').click(); });
    await frame.waitForFunction(() => !!document.querySelector('button[data-secret-reveal="reveal"]'), null, { timeout: 30000 }).catch(() => {});
    d = await detail(frame);
    check(`${theme}: "Hide values" masks them again (the page's own record: no request) and no value is left in the frame`, calls.length === 1 && d.keys['api-token'].text === '•••• (32 bytes)' && d.reveal.text === 'Reveal masked values' && await clean(frame), JSON.stringify({ calls: calls.length, k: d.keys['api-token'] }));
    // revealed, then left by Back: nothing stays, the next visit is masked
    await frame.evaluate(() => { document.querySelector('button[data-secret-reveal="reveal"]').click(); });
    await frame.waitForFunction(() => !!document.querySelector('button[data-secret-reveal="hide"]'), null, { timeout: 30000 }).catch(() => {});
    await frame.locator('#secretDetail [data-detail-back]').click();
    await sleep(300);
    const back = await frame.evaluate(() => ({ list: !document.getElementById('secretListPanel').hidden, detail: document.getElementById('secretDetail').hidden, rows: document.querySelectorAll('#secret-table-body tr').length, focused: document.activeElement && document.activeElement.getAttribute('data-detail') }));
    check(`${theme}: Back returns to the list (twelve rows), the opened row focused, and no revealed value is left anywhere in the frame`, back.list && back.detail && back.rows === 12 && back.focused === KEY && await clean(frame), JSON.stringify(back));
    await frame.locator(`tr[data-detail="${KEY}"] > td:nth-child(3)`).click({ position: { x: 20, y: 10 } });
    d = await detail(frame);
    check(`${theme}: a detail opened again is masked again (reveal is never remembered), without a request`, d.open && calls.length === 2 && d.keys['api-token'].text === '•••• (32 bytes)' && d.reveal.text === 'Reveal masked values', JSON.stringify({ calls: calls.length, k: d.keys && d.keys['api-token'] }));
    await frame.evaluate(() => window.diagDetail.back()); await sleep(300);

    // ---- what must-gather leaves of a secret; the service account; the certificate
    await frame.evaluate(() => window.diagLinks.applyQuery('detail=payments-demo/payments-pull-secret')); await sleep(400);
    d = await detail(frame);
    check(`${theme}: a secret whose values were all emptied (the cross-link query opens it): the detail says the values were not collected by must-gather - in the Findings, the Summary and the Data section - and offers no Reveal`,
      d.open && d.title === 'payments-pull-secret' && d.badge === 'kubernetes.io/dockerconfigjson' && d.findings.includes('Values not collected by must-gather') && d.kv.Keys === '1 (values not collected by must-gather)' && !('Size' in d.kv) && d.reveal === null
      && /^The values were not collected by must-gather/.test(d.note) && d.keys['.dockerconfigjson'].text === 'not collected by must-gather', JSON.stringify({ t: d.title, f: d.findings, kv: d.kv, n: d.note, k: d.keys }));
    check(`${theme}: the pull secret is used by the deployment and the pod that name it in imagePullSecrets: "image pull secret"`,
      !!d.usedBy && d.usedBy.rows.join('\n') === ['Deployment|payments-api|workloads|deployment|detail=payments-demo/payments-api|image pull secret', `Pod|${API_POD}|workloads|pod|detail=payments-demo/${API_POD}|image pull secret`].join('\n'), JSON.stringify(d.usedBy));
    await frame.evaluate(() => window.diagDetail.back()); await sleep(300);
    await frame.evaluate(() => window.diagLinks.applyQuery('detail=payments-demo/payments-builder-token-x7k2p')); await sleep(400);
    d = await detail(frame);
    check(`${theme}: a service account token: its type, the service account's name, the public certificate masked, the token not collected`,
      d.open && d.badge === 'kubernetes.io/service-account-token' && d.kv['Service account'] === 'payments-builder' && d.keys['ca.crt'].masked && d.keys.token.text === 'not collected by must-gather' && d.reveal.status === '1 value masked' && /^3 values of 4 were not collected/.test(d.note), JSON.stringify({ b: d.badge, kv: d.kv, k: d.keys, n: d.note }));
    const sa = d;
    await frame.evaluate(() => window.diagDetail.back()); await sleep(300);
    await frame.evaluate(() => window.diagLinks.applyQuery('detail=payments-demo/payments-api-tls')); await sleep(400);
    d = await detail(frame);
    check(`${theme}: a secret no pod spec names (the service account's token) says so in Used by (count 0), never an empty table`, !!sa.usedBy && sa.usedBy.rows.length === 0 && sa.usedBy.text === 'No pod and no workload of payments-demo in the gather mounts or reads this secret.' && sa.sections.includes('Used by 0'), JSON.stringify(sa.usedBy));
    check(`${theme}: a TLS secret is used by the deployment whose projected volume reads it and by the pod that mounts it`,
      !!d.usedBy && d.usedBy.rows.join('\n') === ['Deployment|payments-api|workloads|deployment|detail=payments-demo/payments-api|projected volume settings', `Pod|${API_POD}|workloads|pod|detail=payments-demo/${API_POD}|volume tls`].join('\n') && calls.length === 2, JSON.stringify(d.usedBy));
    const certLink = await frame.evaluate(() => { const b = document.querySelector('.ui-detail:not([hidden]) button.ui-link[data-sub-tab="tls_secrets"]'); return b ? [b.textContent.trim(), b.getAttribute('data-tab'), b.getAttribute('data-query')].join('|') : null; });
    check(`${theme}: a TLS secret: the certificate's expiry is a link to its entry in Security & Certificates > TLS Secret Expiration (the certificate is parsed there, not here)`, d.open && d.badge === 'kubernetes.io/tls' && certLink === 'expires 2026-11-05 14:40:12|security|detail=payments-demo/payments-api-tls' && d.keys['tls.key'].masked && d.keys['tls.crt'].masked, JSON.stringify({ certLink, kv: d.kv }));
    await frame.evaluate(() => { document.querySelector('.ui-detail:not([hidden]) button.ui-link[data-sub-tab="tls_secrets"]').click(); });
    const tls = await frameFor(page, 'tls_secrets');
    const tlsTitle = tls ? await tls.waitForFunction(() => { const v = document.querySelector('#tlsDetail:not([hidden])'); return v ? v.querySelector('.ui-detail-title').textContent : false; }, null, { timeout: 30000 }).then((h) => h.jsonValue()).catch(() => null) : null;
    check(`${theme}: the link opens TLS Secret Expiration on that certificate's detail`, tlsTitle === 'payments-api-tls', String(tlsTitle));

    // ---- the Pod detail links the secrets its env, env from, volume and pull secrets name
    const pods = await openTab(page, 'Workloads', 'Pod', 'pod');
    check(`${theme}: the Pods page renders`, !!pods);
    if (pods) {
      await pods.locator('tr[data-detail="payments-demo/payments-api-5f6d7c8b9-uvwxy"] > td:nth-child(2)').click({ position: { x: 20, y: 10 } }); await sleep(600);
      const links = await pods.evaluate(() => { const v = document.querySelector('.ui-detail:not([hidden])'); if (!v) return null; const sec = (name) => Array.from(v.querySelectorAll('details.ui-detail-section')).find((d) => d.querySelector('summary').textContent.trim().startsWith(name)); const of = (s) => (s ? Array.from(s.querySelectorAll('button.ui-link[data-sub-tab="secret"]')).map((b) => [b.textContent.trim(), b.getAttribute('data-tab'), b.getAttribute('data-query')].join('|')) : []); const row = (s, name) => { const x = Array.from(s.querySelectorAll('.ui-kv > div')).find((el) => el.querySelector('dt').textContent === name); return x ? x.querySelector('dd').textContent.trim() : ''; }; return { summary: of(sec('Summary')), pull: row(sec('Summary'), 'Image pull secrets'), containers: of(sec('Containers')), env: row(sec('Containers'), 'Env'), envFrom: row(sec('Containers'), 'Env from'), vol: of(sec('Volumes')), volRows: Array.from(sec('Volumes').querySelectorAll('tbody tr')).map((r) => Array.from(r.cells).map((c) => c.textContent.trim()).join('|')) }; });
      check(`${theme}: the Pod detail: the env's source "secret payments-api-secrets/api-token", the env from "secret payments-api-secrets", the secret volume's source and the image pull secret are links to the secret's detail (the config map's link stays)`,
        !!links && links.containers.join(',') === 'payments-api-secrets|workloads|detail=payments-demo/payments-api-secrets,payments-api-secrets|workloads|detail=payments-demo/payments-api-secrets' && /API_TOKEN ← secret payments-api-secrets\/api-token/.test(links.env) && /LOG_LEVEL ← configmap payments-config\/LOG_LEVEL/.test(links.env) && links.envFrom === 'secret payments-api-secrets'
        && links.vol.join(',') === 'payments-api-tls|workloads|detail=payments-demo/payments-api-tls' && links.volRows.includes('tls|secret|payments-api-tls') && links.summary.join(',') === 'payments-pull-secret|workloads|detail=payments-demo/payments-pull-secret' && links.pull === 'payments-pull-secret', JSON.stringify(links));
      const before = calls.length;
      await pods.evaluate(() => { const v = document.querySelector('.ui-detail:not([hidden])'); const sec = Array.from(v.querySelectorAll('details.ui-detail-section')).find((d) => d.querySelector('summary').textContent.trim().startsWith('Containers')); sec.open = true; sec.querySelector('button.ui-link[data-sub-tab="secret"]').click(); });
      const target = await frameFor(page, 'secret');
      const landed = target ? await target.waitForFunction(() => { const v = document.querySelector('#secretDetail:not([hidden])'); return !!v && v.querySelector('.ui-detail-title').textContent === 'payments-api-secrets' && !!v.querySelector('#secret-keys'); }, null, { timeout: 30000 }).then(() => true).catch(() => false) : false;
      const td = landed ? await detail(target) : { open: false };
      check(`${theme}: the link opens Workloads > Secret on that secret's detail, masked, without a request`, landed && td.title === 'payments-api-secrets' && td.keys['api-token'].text === '•••• (32 bytes)' && calls.length === before && await clean(target), JSON.stringify({ landed, t: td.title, calls: calls.length - before }));
      // "Open pods": the Pods page searched for the secret's name
      if (landed) {
        await target.evaluate(() => { Array.from(document.querySelectorAll('.ui-detail:not([hidden]) .ui-detail-actions button')).find((b) => b.textContent.trim() === 'Open pods').click(); });
        const users = await frameFor(page, 'pod');
        if (users) await sleep(900);
        const found = users ? await users.evaluate(() => ({ rows: Array.from(document.querySelectorAll('tbody tr[data-detail]')).map((r) => r.getAttribute('data-detail')), search: (document.querySelector('[data-ui-search]') || {}).value })) : null;
        check(`${theme}: "Open pods" opens the Pods page searched for the secret: the pod that reads it`, !!found && found.search === 'payments-api-secrets' && found.rows.join(',') === 'payments-demo/payments-api-5f6d7c8b9-uvwxy', JSON.stringify(found));
      }
    }
    // ---- the Deployment detail: its pod template's env and env from, its pull secrets
    const deps = await openTab(page, 'Workloads', 'Deployment', 'deployment');
    check(`${theme}: the Deployments page renders`, !!deps);
    if (deps) {
      await deps.locator('tr[data-detail="payments-demo/payments-api"] > td:nth-child(2)').click({ position: { x: 20, y: 10 } }); await sleep(600);
      const links = await deps.evaluate(() => { const v = document.querySelector('.ui-detail:not([hidden])'); if (!v) return null; const sec = (name) => Array.from(v.querySelectorAll('details.ui-detail-section')).find((d) => d.querySelector('summary').textContent.trim().startsWith(name)); const of = (s) => (s ? Array.from(s.querySelectorAll('button.ui-link[data-sub-tab="secret"]')).map((b) => [b.textContent.trim(), b.getAttribute('data-query')].join('|')) : []); return { summary: of(sec('Summary')), template: of(sec('Pod template')), text: sec('Pod template').textContent }; });
      check(`${theme}: the Deployment detail: the pod template's env source and env from, and the image pull secret in the Summary, are links to the secret's detail`,
        !!links && links.summary.join(',') === 'payments-pull-secret|detail=payments-demo/payments-pull-secret' && links.template.join(',') === 'payments-api-secrets|detail=payments-demo/payments-api-secrets,payments-api-secrets|detail=payments-demo/payments-api-secrets' && /API_TOKEN ← secret payments-api-secrets\/api-token/.test(links.text), JSON.stringify(links));
    }
    // ---- Used by's links open the user's detail; the Deployment detail's Volumes link back to the secret
    const titled = (f, title) => (f ? f.waitForFunction((title) => { const v = document.querySelector('.ui-detail:not([hidden])'); return !!v && v.querySelector('.ui-detail-title').textContent === title; }, title, { timeout: 30000 }).then(() => true).catch(() => false) : false);
    const secrets = await openTab(page, 'Workloads', 'Secret', 'secret');
    check(`${theme}: the Secret page renders again`, !!secrets);
    if (secrets) {
      await secrets.evaluate(() => window.diagLinks.applyQuery('detail=payments-demo/payments-api-tls'));
      await titled(secrets, 'payments-api-tls');
      await secrets.evaluate(() => { document.querySelector('#secret-used-by button.ui-link[data-sub-tab="deployment"]').click(); });
      const users = await frameFor(page, 'deployment');
      const onDep = await titled(users, 'payments-api');
      check(`${theme}: the Deployment link of Used by opens Workloads > Deployment on that deployment's detail`, onDep);
      if (onDep) {
        const before = calls.length;
        await users.evaluate(() => { const v = document.querySelector('.ui-detail:not([hidden])'); const sec = Array.from(v.querySelectorAll('details.ui-detail-section')).find((x) => x.querySelector('summary').textContent.trim().startsWith('Volumes')); sec.open = true; sec.querySelector('button.ui-link[data-sub-tab="secret"]').click(); });
        const again = await frameFor(page, 'secret');
        const landed = await titled(again, 'payments-api-tls');
        const ad = landed ? await detail(again) : { open: false };
        check(`${theme}: the Deployment detail links back: its projected volume's secret opens the secret's detail again, masked, from the page's record (no request)`, landed && calls.length === before && !!ad.usedBy && ad.usedBy.rows.length === 2 && ad.keys['tls.key'].masked, JSON.stringify({ landed, calls: calls.length - before }));
        if (landed) {
          await again.evaluate(() => { document.querySelector('#secret-used-by button.ui-link[data-sub-tab="pod"]').click(); });
          check(`${theme}: the Pod link of Used by opens Workloads > Pod on that pod's detail`, await titled(await frameFor(page, 'pod'), API_POD));
        }
      }
    }
    check(`${theme}: no page error`, errors.length === 0, errors.join(' | '));
    await context.close();
  }
} finally {
  await stop();
}
console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
