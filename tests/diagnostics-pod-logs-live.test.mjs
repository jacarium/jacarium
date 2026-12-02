#!/usr/bin/env node
/*
 * The sosreport Log Viewer over a report with Kubernetes pod logs (var/log/pods), in the real frame.
 *
 * The app in Vite, Chromium (playwright-core). The report is the synthetic one of tests/helpers/sos_pods_fixture.py;
 * its Log Viewer tab is rendered through Flask (tests/helpers/diagnostics-render.py) and the viewer's two routes -
 * the streamed parse and the date range - are answered for real by the Flask test client
 * (tests/helpers/diagnostics-api.py) over that report.
 *
 *   1. the picker lists the pod logs under one "Pod logs" heading, each named "namespace / pod / container / file"
 *      (the rotation and the compressed one too), after the other logs; no var/log/containers link is a second
 *      entry; the picker's search finds them by namespace; the system journal is the one checked;
 *   2. a pod log selected and loaded: its entries in the table - the pod as namespace/pod, the container with its
 *      stream, the levels - and a line the runtime cut (CRI "P" pieces) is ONE row;
 *   3. the search finds a phrase that sits across the cut; the level filter and the charts work as for any log;
 *   4. the compressed rotation loads too; Get Range sets the slider from the selected pod log;
 *   5. nothing overflows, no error on the page or in the frame.
 *
 *   node tests/diagnostics-pod-logs-live.test.mjs        env: SMOKE_PORT (5403), PODLOGS_OUT (a screenshot of the picker), SKIP_BROWSER_TESTS=1
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { reapOnExit } from './helpers/reap.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const req = createRequire(path.join(REPO, 'package.json'));
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail ? ' | ' + String(detail).slice(0, 1500) : ''}`); if (!ok) failed += 1; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const read = (p) => fs.readFileSync(path.join(REPO, p), 'utf8');
if (process.env.SKIP_BROWSER_TESTS) { console.log('SKIP: SKIP_BROWSER_TESTS is set'); process.exit(0); }
let pw; try { pw = req('playwright-core'); } catch { console.log('SKIP: playwright-core is not installed'); process.exit(0); }
const PYTHON = path.join(REPO, 'backend', 'venv', 'bin', 'python');
if (!fs.existsSync(PYTHON)) { console.log('SKIP: backend/venv missing - cannot render the tab'); process.exit(0); }

// ---- the fixture: the synthetic report, its Log Viewer tab rendered through Flask
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'diagnostics-pod-logs-'));
const gen = spawnSync(PYTHON, [path.join(REPO, 'tests', 'helpers', 'sos_pods_fixture.py'), '--out', work], { encoding: 'utf8' });
if (gen.status !== 0) { console.log('SKIP: could not build the synthetic report: ' + (gen.stderr || '').slice(0, 200)); process.exit(0); }
const paths = JSON.parse(gen.stdout);
const htmlDir = path.join(work, 'html');
const ren = spawnSync(PYTHON, [path.join(REPO, 'tests', 'helpers', 'diagnostics-render.py'), '--out', htmlDir, '--fixture', paths.report, '--report-type', 'sosreport', '--tabs', 'log_viewer'], { encoding: 'utf8' });
check('the Log Viewer tab renders through Flask over the synthetic report', ren.status === 0, (ren.stderr || '').slice(-400));
if (ren.status !== 0) { console.log(`\n${failed} check(s) failed`); process.exit(1); }
const report = { name: path.basename(paths.report), path: paths.report, type: 'sosreport', modified: 1760000000, html: fs.readFileSync(path.join(htmlDir, 'log_viewer.html'), 'utf8'), tabs: JSON.parse(fs.readFileSync(path.join(htmlDir, 'tabs.json'), 'utf8')) };
const WEB = 'shop-frontend / web-7d9f8c6b5-abcde / web / ';
const POD_LOGS = ['kube-example / dns-default-x1y2z / dns / 0.log', 'shop-backend / api-0 / api / 0.log', 'shop-frontend / web-7d9f8c6b5-abcde / proxy / 0.log', WEB + '0.log', WEB + '1.log', WEB + '1.log.20261011-090000.gz', WEB + '1.log.20261012-090000'];

const PORT = Number(process.env.SMOKE_PORT || 5403);
// (the dev server is this test's own child: stopped through its handle below, and with this process however it ends)
const vite = reapOnExit(spawn(process.execPath, [path.join(REPO, 'node_modules', 'vite', 'bin', 'vite.js'), '--port', String(PORT), '--strictPort'], { cwd: REPO, stdio: 'ignore' }));
const BASE = `http://localhost:${PORT}`;
let ready = false;
for (let i = 0; i < 240 && !ready; i++) { try { ready = (await fetch(BASE + '/')).ok; } catch { await sleep(250); } }
if (!ready) { try { vite.kill('SIGTERM'); } catch { /* gone */ } console.log('SKIP: Vite did not start'); process.exit(0); }
let browser;
try { browser = await pw.chromium.launch(); } catch (e) { try { vite.kill('SIGTERM'); } catch { /* gone */ } console.log('SKIP: no Chromium for playwright-core: ' + e.message.slice(0, 100)); process.exit(0); }
const stop = async () => { try { await browser.close(); } catch { /* gone */ } try { vite.kill('SIGTERM'); } catch { /* gone */ } fs.rmSync(work, { recursive: true, force: true }); };

// the viewer's routes, answered by the real backend code over the report
const calls = { stream: [], range: [] };
function backend(route, body) {
  const tmp = path.join(work, `req-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}.json`);
  fs.writeFileSync(tmp, JSON.stringify(body));
  const out = spawnSync(PYTHON, ['-I', path.join(REPO, 'tests', 'helpers', 'diagnostics-api.py'), '--path', route, '--body-file', tmp], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  fs.unlinkSync(tmp);
  let parsed = { status: 500, json: { error: (out.stderr || '').slice(-300) } };
  try { parsed = JSON.parse(out.stdout); } catch { /* the error above */ }
  return parsed;
}
const bodyOf = (r) => { try { return r.request().postDataJSON() || {}; } catch { return {}; } };

try {
  const context = await browser.newContext({ viewport: { width: 1360, height: 900 }, reducedMotion: 'reduce', colorScheme: 'light' });
  await context.addInitScript((dir) => {
    try { localStorage.setItem('whatsNewLastSeen', '99.0.0'); localStorage.setItem('diagnosticsReportsDirectory', dir); localStorage.removeItem('diagnostics-page-session'); } catch { /* storage off */ }
    window.__errs = []; window.addEventListener('error', (e) => { window.__errs.push(((e.error && e.error.stack) || e.message || '').slice(0, 700)); });
  }, work);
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
  await context.route('http://localhost:8080/load_tab', (r) => r.fulfill({ json: { html: report.html } }));
  await context.route('http://localhost:8080/parse_log_viewer_stream', (r) => { const body = bodyOf(r); calls.stream.push(body); const a = backend('/parse_log_viewer_stream', body); if (typeof a.text === 'string') r.fulfill({ status: a.status, contentType: 'text/event-stream', body: a.text }); else r.fulfill({ status: a.status, json: a.json }); });
  await context.route('http://localhost:8080/get_log_date_range', (r) => { const body = bodyOf(r); calls.range.push(body); const a = backend('/get_log_date_range', body); r.fulfill({ status: a.status, json: a.json }); });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e.stack || e.message).slice(0, 400)));
  await page.goto(BASE + '/', { waitUntil: 'load' }); await page.waitForTimeout(2000);
  for (let i = 0; i < 6; i++) { const b = page.getByRole('button', { name: /^Got it!$/ }); if (await b.count()) { await b.first().click().catch(() => {}); break; } await sleep(300); }
  const clickButton = (label) => page.evaluate((label) => { const b = Array.from(document.querySelectorAll('button')).find((el) => el.textContent.trim() === label && el.offsetParent); if (!b) return false; b.click(); return true; }, label);
  await clickButton('Tools'); await sleep(400); await clickButton('Diagnostics'); await sleep(600);
  const opened = await page.waitForFunction((name) => { const b = Array.from(document.querySelectorAll('button')).find((el) => el.textContent.includes(name) && el.offsetParent); if (!b) return false; b.click(); return true; }, report.name, { timeout: 20000 }).then(() => true).catch(() => false);
  check('the report opens', opened);
  await page.waitForFunction(() => document.querySelectorAll('div.cursor-pointer span').length > 3, null, { timeout: 20000 }).catch(() => {});
  await sleep(400);
  await page.evaluate(() => { const span = Array.from(document.querySelectorAll('div.cursor-pointer span')).find((el) => el.textContent.trim() === 'Log Collection'); const row = span && span.closest('div.cursor-pointer').parentElement; const btn = row && row.querySelector('button[title="Expand"]'); if (btn) btn.click(); });
  await sleep(300);
  await page.evaluate(() => { const all = Array.from(document.querySelectorAll('div.cursor-pointer span')); const from = all.findIndex((el) => el.textContent.trim() === 'Log Collection') + 1; const s = all.slice(from).find((el) => el.textContent.trim() === 'Log Viewer'); if (s) s.closest('div.cursor-pointer').click(); });
  let frame = null;
  for (let i = 0; i < 80 && !frame; i++) {
    const h = await page.$('iframe[title="Diagnostics content"][data-tab="log_viewer"]');
    if (h) { const f = await h.contentFrame(); if (f) { try { if (await f.evaluate(() => document.readyState === 'complete' && !!document.querySelector('#diagnostics-content'))) frame = f; } catch { /* navigating */ } } }
    if (!frame) await sleep(250);
  }
  check('the Log Viewer renders in the frame', !!frame);
  if (!frame) throw new Error('no frame');
  await sleep(900);
  await frame.evaluate(() => { window.__errs = []; window.addEventListener('error', (e) => { window.__errs.push(((e.error && e.error.stack) || e.message || '').slice(0, 600)); }); });

  // ---- 1. the picker
  await frame.evaluate(() => document.getElementById('log-file-dropdown-btn').click()); await sleep(300);
  const picker = await frame.evaluate(() => {
    const list = document.getElementById('log-file-list');
    const kids = Array.from(list.children);
    const heading = kids.findIndex((k) => k.classList.contains('ui-logview-group'));
    const g = kids[heading];
    return {
      groups: kids.filter((k) => k.classList.contains('ui-logview-group')).map((k) => k.textContent.trim()),
      before: kids.slice(0, heading).map((k) => (k.querySelector('.lv-files-name') || {}).textContent),
      after: kids.slice(heading + 1).map((k) => (k.querySelector('.lv-files-name') || {}).textContent),
      paths: Array.from(list.querySelectorAll('.log-file-checkbox')).map((c) => c.getAttribute('data-path')),
      checked: Array.from(list.querySelectorAll('.log-file-checkbox:checked')).map((c) => c.getAttribute('data-name')),
      headingBox: g ? (() => { const r = g.getBoundingClientRect(); return r.width > 0 && r.height > 0; })() : false,
      // shown whole: inside the panel and not cut (an ellipsis hides the container and the file - the part that tells them apart)
      namesFit: kids.slice(heading + 1).every((k) => { const n = k.querySelector('.lv-files-name'); const r = n.getBoundingClientRect(); const p = document.getElementById('log-file-dropdown-panel').getBoundingClientRect(); return r.right <= p.right + 1 && n.scrollWidth <= n.clientWidth + 1 && getComputedStyle(n).whiteSpace === 'normal'; }),
      unavailable: (document.getElementById('log-file-unavailable') || {}).textContent || '',
    };
  });
  check('the picker lists the pod logs under one "Pod logs" heading, named namespace / pod / container / file, in order, after the other logs',
    picker.groups.length === 1 && /^Pod logs/.test(picker.groups[0]) && picker.headingBox && JSON.stringify(picker.after) === JSON.stringify(POD_LOGS) && picker.before.includes('journalctl (system)') && picker.before.includes('example-app.log'), JSON.stringify(picker));
  check('no var/log/containers link is a second entry, nothing that leads out of the report is offered, and the note says 3 files are unavailable',
    !picker.paths.some((p) => p.includes('/containers/')) && !picker.paths.includes(paths.leak_pod) && new Set(picker.paths).size === picker.paths.length && /3 log files unavailable/.test(picker.unavailable), JSON.stringify({ paths: picker.paths, note: picker.unavailable }));
  check('the system journal is the one checked; the pod logs\' long names are shown whole (wrapped inside the panel, not cut)', picker.checked.length === 1 && picker.checked[0] === 'journalctl (system)' && picker.namesFit, JSON.stringify(picker.checked));
  if (process.env.PODLOGS_OUT) { fs.mkdirSync(process.env.PODLOGS_OUT, { recursive: true }); await frame.evaluate(() => { const l = document.getElementById('log-file-list'); l.scrollTop = l.scrollHeight; }); await page.screenshot({ path: path.join(process.env.PODLOGS_OUT, 'pod-logs-picker.png') }); }
  await frame.evaluate(() => { const f = document.getElementById('log-file-search'); f.value = 'shop-backend'; f.dispatchEvent(new Event('input', { bubbles: true })); }); await sleep(300);
  const found = await frame.evaluate(() => Array.from(document.querySelectorAll('.log-file-item')).filter((l) => l.offsetParent).map((l) => l.querySelector('.lv-files-name').textContent));
  check('the picker\'s search finds a pod log by its namespace', found.length === 1 && found[0] === 'shop-backend / api-0 / api / 0.log', JSON.stringify(found));
  await frame.evaluate(() => { const f = document.getElementById('log-file-search'); f.value = ''; f.dispatchEvent(new Event('input', { bubbles: true })); }); await sleep(200);

  // ---- 2. a pod log loaded
  const select = (names) => frame.evaluate((names) => { document.querySelectorAll('.log-file-checkbox').forEach((c) => { c.checked = names.includes(c.getAttribute('data-name')); c.dispatchEvent(new Event('change', { bubbles: true })); }); }, names);
  const rowsOf = () => frame.evaluate(() => Array.from(document.querySelectorAll('#log-table-body tr')).map((r) => ({ level: r.getAttribute('data-severity'), cells: Array.from(r.cells).map((c) => c.textContent.trim()) })));
  const loaded = async () => { for (let i = 0; i < 80; i++) { const s = await frame.evaluate(() => ({ loaded: (document.getElementById('loaded-count') || {}).textContent.trim(), label: document.getElementById('load-logs-btn').textContent.trim() })); if (/^Loaded [\d,]+ entries$/.test(s.loaded) && s.label === 'Load Logs') return s.loaded; await sleep(250); } return 'not loaded'; };
  const load = async () => { await frame.evaluate(() => { document.getElementById('loaded-count').textContent = ''; document.getElementById('load-logs-btn').click(); }); return loaded(); };
  await select([WEB + '1.log']);
  let status = await load();
  let rows = await rowsOf();
  const sent = calls.stream[calls.stream.length - 1] || {};
  check('Load Logs asks for the selected pod log by its path in the report', JSON.stringify(sent.log_paths) === JSON.stringify([paths.web_current]) && sent.directory === paths.report, JSON.stringify(sent));
  check(`the pod log's entries are in the table (${status}): 7 rows for its 9 CRI lines`, status === 'Loaded 7 entries' && rows.length === 7, JSON.stringify({ status, rows: rows.length }));
  const cut = rows.filter((r) => r.cells.join(' ').includes('mismatch'));
  check('a line the runtime cut is ONE row, its pieces joined', cut.length === 1 && cut[0].cells.join(' ').includes('order 4711 failed: checkout total mismatch for cart 99 (expected 12.50, charged 21.50)') && cut[0].level === 'error', JSON.stringify(cut));
  check('the columns: the time, the level, the pod as namespace/pod, the container with its stream',
    rows[0].cells.includes('shop-frontend/web-7d9f8c6b5-abcde') && rows[0].cells.includes('web[stdout]') && rows[0].cells.some((c) => /Oct 12 10:00:00/.test(c)) && rows.some((r) => r.cells.includes('web[stderr]'))
    && rows.filter((r) => r.level === 'warning').length === 1 && rows.filter((r) => r.level === 'critical').length === 1, JSON.stringify(rows.slice(0, 2)));

  // ---- 3. the search, the level filter, the charts
  await frame.evaluate(() => { const f = document.getElementById('log-search'); f.value = 'checkout total mismatch'; f.dispatchEvent(new Event('input', { bubbles: true })); }); await sleep(700);
  rows = await rowsOf();
  check('the search finds the phrase that sits across the cut: one row', rows.length === 1 && rows[0].cells.join(' ').includes('checkout total mismatch'), JSON.stringify(rows));
  await frame.evaluate(() => { const f = document.getElementById('log-search'); f.value = ''; f.dispatchEvent(new Event('input', { bubbles: true })); const s = document.getElementById('severity-filter'); s.value = 'critical'; s.dispatchEvent(new Event('change', { bubbles: true })); }); await sleep(700);
  rows = await rowsOf();
  check('the level filter works on a pod log: the one critical row', rows.length === 1 && rows[0].cells.join(' ').includes('panic: synthetic stack frame 1'), JSON.stringify(rows));
  await frame.evaluate(() => { const s = document.getElementById('severity-filter'); s.value = ''; s.dispatchEvent(new Event('change', { bubbles: true })); }); await sleep(500);
  const charts = await frame.evaluate(() => ({ shown: Array.from(document.querySelectorAll('[data-chart-card]')).filter((c) => !c.hidden).length, processes: Array.from(document.querySelectorAll('#process-filter option')).map((o) => o.value).filter(Boolean) }));
  check('the charts show, and the process filter offers the container\'s two streams', charts.shown >= 1 && JSON.stringify(charts.processes.slice().sort()) === JSON.stringify(['web[stderr]', 'web[stdout]']), JSON.stringify(charts));

  // ---- 4. the compressed rotation; Get Range
  await select([WEB + '1.log.20261011-090000.gz']);
  await frame.evaluate(() => document.getElementById('get-range-btn').click());
  for (let i = 0; i < 40 && calls.range.length === 0; i++) await sleep(250);
  await sleep(600);
  const range = await frame.evaluate(() => [document.getElementById('date-start-label').textContent, document.getElementById('date-end-label').textContent]);
  check('Get Range reads the compressed pod log\'s dates: the slider on its day', calls.range.length >= 1 && JSON.stringify((calls.range[calls.range.length - 1] || {}).log_paths) === JSON.stringify([paths.web_gz]) && range[0] === '2026-10-11' && range[1] === '2026-10-11', JSON.stringify({ range, calls: calls.range.length }));
  status = await load();
  rows = await rowsOf();
  check(`the compressed rotation loads (${status}): its 5 rows, the error among them`, status === 'Loaded 5 entries' && rows.length === 5 && rows.filter((r) => r.level === 'error').length === 1 && rows[0].cells.join(' ').includes('older request 0'), JSON.stringify({ status, n: rows.length }));

  // ---- 5. no overflow, no error
  const over = await frame.evaluate(() => ({ w: document.documentElement.clientWidth, page: document.documentElement.scrollWidth }));
  check('the page does not overflow sideways', over.page <= over.w + 1, JSON.stringify(over));
  const frameErrors = await frame.evaluate(() => window.__errs || []);
  check('no error on the page or in the frame', errors.length === 0 && frameErrors.length === 0, errors.concat(frameErrors).join(' || '));
  await context.close();
} catch (e) {
  check('the run completed', false, e && e.stack ? e.stack.split('\n').slice(0, 6).join(' ') : String(e));
} finally {
  await stop();
}
console.log(`\n${failed ? failed + ' check(s) failed' : 'All checks passed'}`);
process.exit(failed ? 1 : 0);
