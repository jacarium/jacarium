#!/usr/bin/env node
/*
 * The rows of "Used by" in the Config Map and Secret details of a must-gather (backend/templates/tabs/_detail.html
 * k8sDetail.usedBy, drawn by the shared detail table of backend/static/diagnostics-ui.js and fitted by
 * diagTables.fit), in the real Diagnostics frame.
 *
 * THE REPORT: in a Config Map's Used by, a Pod's row showed one line (Kind and Name) with many empty lines under it
 * before the next row.
 *
 * Static: Used by is the shared table and the shared list (no styling of its own); the fit shares a details table's
 * spare room between its wrapping columns.
 *
 * Browser (the app in Vite, playwright-core, the synthetic must-gather of tests/fixtures/diagnostics-mock plus a
 * namespace written here: a config map and a secret read by one pod, a config map and a secret read by a stateful
 * set and six pods in several ways; rendered through Flask like mustgather-configmap-frame.test.mjs), dark and
 * light, at a frame of 1008 px and at a narrow one (above the stacked layout):
 *   - every column of Used by has room (none squeezed to a few pixels), and every piece of text is inside its cell
 *     (nothing clipped away);
 *   - a row is as tall as its tallest cell's lines: the lines of text counted in the row account for its height
 *     (no empty lines), and a row whose user reads the object one way is one line tall;
 *   - the same for the Secret detail; the stacked layout (420 px) has no empty lines either.
 * Screenshots of the Config Map's Used by go to USEDBY_OUT when set.
 *
 * Synthetic data only (made-up names). Nothing here copies to the clipboard, and the only processes started are
 * this test's own Vite and Chromium.
 *
 *   node tests/mustgather-usedby-rows.test.mjs      env: SMOKE_PORT, USEDBY_OUT (screenshots), SKIP_BROWSER_TESTS=1 (static only)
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
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail ? ' | ' + String(detail).slice(0, 1800) : ''}`); if (!ok) failed += 1; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const read = (p) => fs.readFileSync(path.join(REPO, p), 'utf8');

// ---------------------------------------------------------------------------
// Static
// ---------------------------------------------------------------------------
{
  const shared = read('backend/templates/tabs/_detail.html');
  const ui = read('backend/static/diagnostics-ui.js');
  check('Used by is the shared detail table with the shared list in its How column, for config maps and secrets alike; no styling of its own',
    /D\.table\(\[\{ text: 'Kind', w: 'status' \}, \{ text: 'Name', w: 'wrap' \}, \{ text: 'How', w: 'wrap' \}\]/.test(shared) && /D\.list\(u\.uses\)/.test(shared) && !/\.style\.|\sstyle=/.test(shared.slice(shared.indexOf('function usedBy('), shared.indexOf('function resources('))));
  check('the fit gives every wrapping column of a details table its content\'s width (capped), not only the first: a second one is never left without a width',
    /if \(nested\) cols\.forEach\(function \(c, i\) \{ if \(!empty\[i\] && \(i === flex \|\| c\.kind === 'flex' \|\| c\.kind === 'wrap' \|\| c\.kind === 'clamp'\)\) want\[i\] = /.test(ui));
}
if (process.env.SKIP_BROWSER_TESTS) { console.log(failed ? `\n${failed} check(s) failed` : '\nAll static checks passed (browser part skipped)'); process.exit(failed ? 1 : 0); }
let pw; try { pw = req('playwright-core'); } catch { console.log('SKIP: playwright-core is not installed'); process.exit(failed ? 1 : 0); }
const PYTHON = path.join(REPO, 'backend', 'venv', 'bin', 'python');
if (!fs.existsSync(PYTHON)) { console.log('SKIP: backend/venv missing - cannot render the tabs'); process.exit(failed ? 1 : 0); }

// ---------------------------------------------------------------------------
// The fixture: the synthetic must-gather plus one namespace of readers, the tabs rendered through Flask
// ---------------------------------------------------------------------------
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'mustgather-usedby-rows-'));
const gen = spawnSync(PYTHON, [path.join(REPO, 'tests', 'fixtures', 'diagnostics-mock', 'generate.py'), '--out', work, '--no-archives'], { encoding: 'utf8' });
if (gen.status !== 0) { console.log('SKIP: could not build the synthetic diagnostics fixtures: ' + (gen.stderr || '').slice(0, 200)); process.exit(failed ? 1 : 0); }
const NAME = 'must-gather.local.1234567890';
const GATHER = path.join(work, NAME);
const NS = 'usedby-demo';
const SEVERAL = 6;   // the pods that read the shared config map and the shared secret
{
  // JSON is YAML: the files are written as the gather's .yaml
  // the gather's data directory: the image directory that holds namespaces/
  const data = fs.readdirSync(GATHER).map((d) => path.join(GATHER, d)).find((d) => fs.existsSync(path.join(d, 'namespaces'))) || GATHER;
  const base = path.join(data, 'namespaces', NS);
  const put = (rel, obj) => { const p = path.join(base, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, JSON.stringify(obj, null, 1) + '\n'); };
  const meta = (name, n) => ({ name, namespace: NS, creationTimestamp: '2026-10-01T08:00:00Z', uid: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`, resourceVersion: String(5000 + n) });
  put('core/configmaps.yaml', { apiVersion: 'v1', kind: 'ConfigMapList', items: [
    { apiVersion: 'v1', kind: 'ConfigMap', metadata: meta('lone-settings', 1), data: { MODE: 'demo' } },
    { apiVersion: 'v1', kind: 'ConfigMap', metadata: meta('shared-settings', 2), data: { MODE: 'demo', REGION: 'north', LEVEL: 'info', 'app.properties': 'a=1\nb=2\n' } },
  ] });
  put('core/secrets.yaml', { apiVersion: 'v1', kind: 'SecretList', items: [
    { apiVersion: 'v1', kind: 'Secret', type: 'Opaque', metadata: meta('lone-credentials', 3), data: { token: '' } },
    { apiVersion: 'v1', kind: 'Secret', type: 'Opaque', metadata: meta('shared-credentials', 4), data: { token: '', user: '', 'client.pem': '' } },
  ] });
  // a pod that reads the shared objects in several ways (a volume, a projected volume, envFrom, three env keys)
  const sharedSpec = () => ({
    containers: [{ name: 'worker', image: 'registry.example.com/demo/worker:1.0',
      envFrom: [{ configMapRef: { name: 'shared-settings' } }, { secretRef: { name: 'shared-credentials' } }],
      env: [{ name: 'MODE', valueFrom: { configMapKeyRef: { name: 'shared-settings', key: 'MODE' } } }, { name: 'REGION', valueFrom: { configMapKeyRef: { name: 'shared-settings', key: 'REGION' } } }, { name: 'LEVEL', valueFrom: { configMapKeyRef: { name: 'shared-settings', key: 'LEVEL' } } },
        { name: 'TOKEN', valueFrom: { secretKeyRef: { name: 'shared-credentials', key: 'token' } } }, { name: 'CLIENT_USER', valueFrom: { secretKeyRef: { name: 'shared-credentials', key: 'user' } } }],
      volumeMounts: [{ name: 'settings', mountPath: '/etc/demo' }, { name: 'bundle', mountPath: '/etc/bundle' }, { name: 'credentials', mountPath: '/etc/credentials' }] }],
    volumes: [{ name: 'settings', configMap: { name: 'shared-settings' } }, { name: 'credentials', secret: { secretName: 'shared-credentials' } },
      { name: 'bundle', projected: { sources: [{ configMap: { name: 'shared-settings' } }, { secret: { name: 'shared-credentials' } }] } }],
  });
  put('apps/statefulsets.yaml', { apiVersion: 'apps/v1', kind: 'StatefulSetList', items: [
    { apiVersion: 'apps/v1', kind: 'StatefulSet', metadata: meta('demo-worker', 10), spec: { replicas: SEVERAL, serviceName: 'demo-worker', selector: { matchLabels: { app: 'demo-worker' } }, template: { metadata: { labels: { app: 'demo-worker' } }, spec: sharedSpec() } } },
  ] });
  for (let i = 0; i < SEVERAL; i++) put(`pods/demo-worker-${i}/demo-worker-${i}.yaml`, { apiVersion: 'v1', kind: 'Pod', metadata: meta(`demo-worker-${i}`, 20 + i), spec: sharedSpec(), status: { phase: 'Running' } });
  // the one pod that reads the lone config map and the lone secret, one way each
  put('pods/demo-lone-reader/demo-lone-reader.yaml', { apiVersion: 'v1', kind: 'Pod', metadata: meta('demo-lone-reader', 40), status: { phase: 'Running' },
    spec: { containers: [{ name: 'reader', image: 'registry.example.com/demo/reader:1.0', volumeMounts: [{ name: 'settings', mountPath: '/etc/demo' }, { name: 'credentials', mountPath: '/etc/credentials' }] }],
      volumes: [{ name: 'settings', configMap: { name: 'lone-settings' } }, { name: 'credentials', secret: { secretName: 'lone-credentials' } }] } });
}
const KEYS = ['configmap', 'secret'];
const htmlDir = path.join(work, 'html');
const ren = spawnSync(PYTHON, [path.join(REPO, 'tests', 'helpers', 'diagnostics-render.py'), '--out', htmlDir, '--fixture', GATHER, '--report-type', 'mustgather', '--tabs', ...KEYS], { encoding: 'utf8', env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' } });
check('the Config Map and Secret tabs render through Flask over the synthetic must-gather', ren.status === 0, (ren.stderr || '').slice(-400));
if (ren.status !== 0) { fs.rmSync(work, { recursive: true, force: true }); console.log(`\n${failed} check(s) failed`); process.exit(1); }
const report = { name: NAME, path: '/tmp/mustgather-usedby/' + NAME, type: 'mustgather', modified: 1760000000, html: Object.fromEntries(KEYS.map((k) => [k, fs.readFileSync(path.join(htmlDir, `${k}.html`), 'utf8')])), tabs: JSON.parse(fs.readFileSync(path.join(htmlDir, 'tabs.json'), 'utf8')) };

const PORT = Number(process.env.SMOKE_PORT || 5357);
const OUT = process.env.USEDBY_OUT || '';
if (OUT) fs.mkdirSync(OUT, { recursive: true });
const vite = spawn(process.execPath, [path.join(REPO, 'node_modules', 'vite', 'bin', 'vite.js'), '--port', String(PORT), '--strictPort'], { cwd: REPO, stdio: 'ignore' });
const BASE = `http://localhost:${PORT}`;
let ready = false;
for (let i = 0; i < 240 && !ready; i++) { try { ready = (await fetch(BASE + '/')).ok; } catch { await sleep(250); } }
if (!ready) { vite.kill(); fs.rmSync(work, { recursive: true, force: true }); console.log('SKIP: Vite did not start'); process.exit(failed ? 1 : 0); }
let browser;
try { browser = await pw.chromium.launch(); } catch (e) { vite.kill(); fs.rmSync(work, { recursive: true, force: true }); console.log('SKIP: no Chromium for playwright-core: ' + e.message.slice(0, 100)); process.exit(failed ? 1 : 0); }
const stop = async () => { try { await browser.close(); } catch { /* gone */ } try { vite.kill('SIGTERM'); } catch { /* gone */ } try { fs.rmSync(work, { recursive: true, force: true }); } catch { /* left for the OS */ } };

async function open(theme) {
  const context = await browser.newContext({ viewport: { width: 1360, height: 1000 }, reducedMotion: 'reduce', colorScheme: theme });
  await context.addInitScript(({ theme }) => {
    try { localStorage.setItem('whatsNewLastSeen', '99.0.0'); localStorage.setItem('app-theme', JSON.stringify(theme)); localStorage.setItem('diagnosticsReportsDirectory', '/tmp/mustgather-usedby'); localStorage.removeItem('diagnostics-page-session'); } catch { /* storage off */ }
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
  await context.route('http://localhost:8080/load_tab', async (r) => { let body = {}; try { body = r.request().postDataJSON() || {}; } catch { /* no body */ } const key = body.sub_tab || body.tab; r.fulfill({ json: { html: report.html[key] || `<div class="panel rounded-lg shadow-sm"><p>${key} (not rendered)</p></div>` } }); });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e.message)));
  await page.goto(BASE + '/', { waitUntil: 'load' }); await page.waitForTimeout(2000);
  for (let i = 0; i < 6; i++) { const b = page.getByRole('button', { name: /^Got it!$/ }); if (await b.count()) { await b.first().click().catch(() => {}); break; } await sleep(300); }
  await page.addStyleTag({ content: '*, *::before, *::after { transition: none !important; animation: none !important; caret-color: transparent !important; }' });
  await page.evaluate((t) => { document.documentElement.classList.toggle('dark', t === 'dark'); }, theme);
  return { context, page, errors };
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
  await page.evaluate((fw) => { const f = document.querySelector('iframe[title="Diagnostics content"]'); f.style.width = fw >= 1360 ? f.dataset.w : fw + 'px'; }, fw);
  await sleep(700);
}
async function openDetail(frame, key) {
  await frame.evaluate(() => { const back = document.querySelector('.ui-detail:not([hidden]) .ui-detail-bar button'); if (back && back.textContent.trim() === 'Back') back.click(); });
  await sleep(250);
  await frame.locator(`tr[data-detail="${key}"] > td:nth-child(2)`).click({ position: { x: 12, y: 8 } });
  await sleep(700);
}
// The Used by table of the open detail, measured. Per row: its height, and per visible cell its width, the lines of
// text in it (the distinct tops of the text's own boxes) and whether a piece of text lies outside the cell (clipped
// away). `need` is the height the row's tallest cell asks for: its lines at the cell's line height, the gaps of its
// list, the cell's padding.
const usedBy = (frame, id) => frame.evaluate((id) => {
  const table = document.getElementById(id);
  if (!table) return null;
  const rects = (node) => { const out = []; const w = document.createTreeWalker(node, NodeFilter.SHOW_TEXT); while (w.nextNode()) { if (!w.currentNode.nodeValue.trim()) continue; const r = document.createRange(); r.selectNodeContents(w.currentNode); Array.prototype.forEach.call(r.getClientRects(), (b) => { if (b.width > 0 && b.height > 0) out.push(b); }); } return out; };
  const stacked = getComputedStyle(table).display === 'block';
  const rows = Array.from(table.tBodies[0].rows).map((tr) => {
    const cells = Array.from(tr.cells).filter((td) => getComputedStyle(td).display !== 'none').map((td) => {
      const box = td.getBoundingClientRect(), cs = getComputedStyle(td), boxes = rects(td);
      const tops = []; boxes.forEach((b) => { if (!tops.some((t) => Math.abs(t - b.top) < 4)) tops.push(b.top); });
      const ul = td.querySelector('ul.ui-detail-list');
      const gaps = ul ? Math.max(0, ul.children.length - 1) * (parseFloat(getComputedStyle(ul).rowGap) || 0) : 0;
      const line = parseFloat(cs.lineHeight) || 17.5;
      return { w: Math.round(box.width), h: Math.round(box.height), lines: tops.length, items: ul ? ul.children.length : 0, text: td.textContent.trim().length,
        outside: boxes.filter((b) => b.left < box.left - 1 || b.right > box.right + 1 || b.top < box.top - 1 || b.bottom > box.bottom + 1).length,
        need: Math.ceil(tops.length * line + gaps + parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom) + parseFloat(cs.borderBottomWidth || 0)) };
    });
    return { h: Math.round(tr.getBoundingClientRect().height), kind: tr.cells[0].textContent.trim(), name: tr.cells[1].textContent.trim(), cells };
  });
  return { stacked, width: Math.round(table.getBoundingClientRect().width), head: Array.from(table.tHead.rows[0].cells).map((th) => th.textContent.trim()), rows, fit: table.$fitDebug ? { want: table.$fitDebug.want, kinds: table.$fitDebug.kinds, wide: table.$fitDebug.wide } : null };
}, id);
// what the measured table must hold: every column with room, every text inside its cell, and no row taller than
// its lines (the tolerance: a row's minimum height and rounding)
function judge(u) {
  const bad = [];
  const MIN_W = 56, MIN_ROW = 34;
  u.rows.forEach((r) => {
    r.cells.forEach((c, i) => {
      if (!u.stacked && c.w < MIN_W) bad.push(`${r.kind} ${r.name}: column ${u.head[i]} is ${c.w} px wide`);
      if (c.outside) bad.push(`${r.kind} ${r.name}: ${c.outside} piece(s) of text of ${u.head[i]} outside the cell`);
      if (c.text && !c.lines) bad.push(`${r.kind} ${r.name}: ${u.head[i]} has text but no visible line`);
    });
    // stacked: the cells under each other, a list under its header's label (one more line), the row's own padding
    const need = u.stacked ? r.cells.reduce((s, c) => s + c.need + (c.items ? 18 : 0), 0) + 10 : Math.max(MIN_ROW, ...r.cells.map((c) => c.need));
    if (r.h > need + 6) bad.push(`${r.kind} ${r.name}: the row is ${r.h} px tall, its content needs ${need} px (lines per cell: ${r.cells.map((c) => c.lines).join(', ')})`);
  });
  return bad;
}

try {
  for (const theme of ['dark', 'light']) {
    const { context, page, errors } = await open(theme);
    await clickButton(page, 'Tools'); await sleep(400); await clickButton(page, 'Diagnostics'); await sleep(600);
    const opened = await page.waitForFunction((name) => { const b = Array.from(document.querySelectorAll('button')).find((el) => el.textContent.includes(name) && el.offsetParent); if (!b) return false; b.click(); return true; }, report.name, { timeout: 20000 }).then(() => true).catch(() => false);
    check(`${theme}: the must-gather report opens`, opened);
    await page.waitForFunction(() => document.querySelectorAll('div.cursor-pointer span').length > 3, null, { timeout: 20000 }).catch(() => {});
    await sleep(400);
    for (const [label, key, one, several, oneHow] of [['Config Map', 'configmap', 'lone-settings', 'shared-settings', 'volume settings'], ['Secret', 'secret', 'lone-credentials', 'shared-credentials', 'volume credentials']]) {
      const frame = await openTab(page, 'Workloads', label, key);
      check(`${theme}: the ${label} page renders in the frame`, !!frame);
      if (!frame) continue;
      const id = `${key}-used-by`;

      // ---- read by one pod, one way: one row, one line
      await openDetail(frame, `${NS}/${one}`);
      let u = await usedBy(frame, id);
      check(`${theme}: ${label} read by one pod: Used by is one row (Pod, its name, how), every column with room and its text inside it`,
        !!u && u.head.join(',') === 'Kind,Name,How' && u.rows.length === 1 && u.rows[0].kind === 'Pod' && u.rows[0].name === 'demo-lone-reader' && u.rows[0].cells.length === 3 && u.rows[0].cells[2].items === 1 && judge(u).length === 0, JSON.stringify({ bad: u && judge(u), u }));
      check(`${theme}: ${label} read by one pod: the row is one line tall (no empty lines under Kind and Name)`, !!u && u.rows.length === 1 && u.rows[0].cells.every((c) => c.lines === 1) && u.rows[0].h <= 36, JSON.stringify(u && u.rows));
      check(`${theme}: ${label} read by one pod: How says "${oneHow}"`, await frame.evaluate(({ id, how }) => { const t = document.getElementById(id); return !!t && t.tBodies[0].rows[0].cells[2].textContent.trim() === how; }, { id, how: oneHow }));

      // ---- read by a stateful set and six pods, several ways each
      await openDetail(frame, `${NS}/${several}`);
      u = await usedBy(frame, id);
      const rowsOk = !!u && u.rows.length === SEVERAL + 1 && u.rows[0].kind === 'StatefulSet' && u.rows.slice(1).every((r, i) => r.kind === 'Pod' && r.name === `demo-worker-${i}`);
      check(`${theme}: ${label} read by several: the stateful set, then its ${SEVERAL} pods, each with the ways it reads it listed in How`, rowsOk && u.rows.every((r) => r.cells.length === 3 && r.cells[2].items >= 3), JSON.stringify(u && u.rows.map((r) => [r.kind, r.name, r.cells.map((c) => c.items)])));
      check(`${theme}: ${label} read by several: every column has room and every text is inside its cell; no row is taller than its lines`, !!u && judge(u).length === 0, JSON.stringify({ bad: u && judge(u), fit: u && u.fit, first: u && u.rows[1] }));
      check(`${theme}: ${label} read by several: each way is on a line of its own (as many lines as ways at this width) and the rows are equally tall`,
        rowsOk && u.rows.every((r) => r.cells[2].lines === r.cells[2].items && r.cells[0].lines === 1 && r.cells[1].lines === 1) && new Set(u.rows.slice(1).map((r) => r.h)).size === 1, JSON.stringify(u && u.rows.map((r) => [r.h, r.cells.map((c) => c.lines + '/' + c.items)])));
      if (OUT && key === 'configmap') {
        const sec = frame.locator('.ui-detail:not([hidden]) details.ui-detail-section', { has: frame.locator(`#${id}`) });
        await sec.scrollIntoViewIfNeeded().catch(() => {});
        await sec.screenshot({ path: path.join(OUT, `usedby-configmap-${theme}.png`) }).catch(() => {});
      }

      // ---- a narrow frame (the row layout still), then the stacked layout
      await frameWidth(page, 700);
      u = await usedBy(frame, id);
      check(`${theme}: ${label} read by several, a 700 px frame: every column has room, nothing clipped, no row taller than its lines`, !!u && !u.stacked && u.rows.length === SEVERAL + 1 && judge(u).length === 0, JSON.stringify({ bad: u && judge(u), fit: u && u.fit, first: u && u.rows[1] }));
      await frameWidth(page, 420);
      u = await usedBy(frame, id);
      check(`${theme}: ${label} read by several, a 420 px frame (stacked rows): nothing clipped, no row taller than its lines`, !!u && u.stacked && u.rows.length === SEVERAL + 1 && judge(u).length === 0, JSON.stringify({ bad: u && judge(u), first: u && u.rows[1] }));
      await frameWidth(page, 1360);
    }
    check(`${theme}: no page error`, errors.length === 0, errors.join(' | '));
    await context.close();
  }
} finally {
  await stop();
}
console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
