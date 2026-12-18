#!/usr/bin/env node
/**
 * Histogram: the Window tag of a bar filters the Messages and the Busiest sources too.
 *
 * A click on a bar of "Lines per time bucket" tagged the Anomalies with the bar's interval (tests/
 * log-histogram-bar-window-frame.test.mjs); the Messages and the Busiest sources stayed those of the whole log. The
 * bar's tooltip says "errors: 149, warnings: 69, info: 240, other: 33": under the tag the Messages now list that
 * bar's messages with their lines counted inside it, the line beside the filters repeats the bar's four numbers,
 * and the Busiest sources are the bar's sources by their lines in it - so a click on the next bar shows what
 * changed. The tag (the shared filter chip, the same one over each of the three) removes the filter from all
 * three; a new analysis removes the tag.
 *
 * The page asks /log_histogram_window for a bar (backend/log_viewer.py; the engine's window() over the index the
 * analysis keeps - tests/log_histogram_window_messages.test.py): the result holds the most frequent messages of the
 * whole log, which are not a bar's. Once per bar of an analysis; until the answer the lists stay as they were.
 *
 * Browser (the app in Vite, playwright-core; two synthetic sosreports - tests/fixtures/diagnostics-mock/
 * mock_histogram_spans.py: ten days by the hour with a service that states its level, 149 days by the day; the real
 * /log_histogram_stream and /log_histogram_window, served by one backend process - tests/helpers/
 * diagnostics-api-server.mjs - since the window is answered from the analysis the server holds):
 *   - before a click: the whole log's messages and sources, no tag;
 *   - the bar of 14:00: the tag over the anomalies, the messages and the sources; the Messages' line reads the
 *     bar's own numbers (read here from the chart's datasets: 14 / 6 / 120 / 30); 7 messages whose lines add up to
 *     the bar's, each first and last inside the hour; the sources are the bar's 5, the service first;
 *   - the next bar (15:00): 149 / 69 / 240 / 33, the message of 14 lines now has 149, a message of that hour alone
 *     is listed; 6 sources; back to 14:00 without asking the server again;
 *   - the level and the source filters and the click on a source work on the window's rows;
 *   - the hour to midnight names both dates; an empty bar says so in the shared no-match cell over the whole table,
 *     names the window, and the sources' card keeps the tag with a sentence in the chart's place;
 *   - the tag (clicked over the Messages) returns all three to the whole log; a new analysis removes it;
 *   - a window the server cannot count (the analysis no longer held) says so in the table, nothing breaks;
 *   - a slow answer: the lists stay as they were, dimmed, until it comes; the answer for a bar left meanwhile is
 *     dropped (the last bar clicked is the one shown);
 *   - bars of a day: "Window: 2026-08-10", the day's messages; the next day's differ.
 *
 *   node tests/log-histogram-window-messages-frame.test.mjs    env: SMOKE_PORT, WINDOWMSG_OUT (screenshots), SKIP_BROWSER_TESTS=1 (static only)
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { startDiagnosticsApi } from './helpers/diagnostics-api-server.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const req = createRequire(path.join(REPO, 'package.json'));
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail ? ' | ' + String(detail).slice(0, 1500) : ''}`); if (!ok) failed += 1; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const read = (p) => fs.readFileSync(path.join(REPO, p), 'utf8');

// ---------------------------------------------------------------------------
// Static
// ---------------------------------------------------------------------------
{
  const ui = read('backend/static/diagnostics-ui.js');
  const ctl = ui.slice(ui.indexOf('diagLogHistogram: Log Collection > Histogram'));
  const tpl = read('backend/templates/tabs/_log_histogram.html');
  const count = ctl.slice(ctl.indexOf('    function countWindow(w) {'), ctl.indexOf('    function clearWindow() {'));
  check('diagnostics-ui.js: a bar\'s messages and sources are asked of /log_histogram_window (the analysis\' id, the bar\'s from / to), once per bar, and an answer for a bar left meanwhile changes nothing',
    /diagnosticsApiRequest\('\/log_histogram_window', \{ directory: opts\.directory, id: result\.id, from: w\.from, to: w\.to \}\)/.test(count) && /windows\.has\(key\)/.test(count) && /if \(view\.window !== w\) return;/.test(count) && /windows\.clear\(\)/.test(ctl), count.slice(0, 300));
  check('diagnostics-ui.js: under the tag the Messages and the Busiest sources read the window\'s rows, not the whole log\'s', /const all = w \? \(win \? win\.templates : \[\]\) : /.test(ctl) && /const rows = w \? \(win \? win\.groups : \[\]\) : /.test(ctl));
  const chips = ['lh-window-chip', 'lh-templates-window-chip', 'lh-groups-window-chip'];
  check('the tag is the shared filter chip (button.ui-chip.ui-on) over each of the three it filters, in their filter bars; no style of its own',
    chips.every((id) => new RegExp(`<button type="button" class="ui-chip ui-on" id="${id}" hidden`).test(tpl)) && /WINDOW_CHIPS = \['lh-window-chip', 'lh-templates-window-chip', 'lh-groups-window-chip'\]/.test(ctl)
    && /ui\.filter_bar\(id='lh-group-filters'\)/.test(tpl) && !/style=/.test(tpl.slice(tpl.indexOf('lh-groups-window-chip') - 200, tpl.indexOf('lh-groups-note') + 80)) && !/lh-(groups|templates)-window|lh-group-filters|lh-groups-note/.test(read('backend/static/styles.css')));
  check('the empty Messages table says so in the shared no-match cell (noneRow: td.ui-match-none) and names the window', /`No message in \$\{w\.text\}: /.test(ctl) && (ctl.match(/noneRow\(\$\('lh-templates'\)/g) || []).length === 1);
  check('DiagnosticsPage: the frame may ask for /log_histogram_window (one-shot)', /DIAGNOSTICS_API_ALLOWLIST = new Set\(\[[^\]]*'\/log_histogram_window'/.test(read('src/components/DiagnosticsPage.jsx')));
}
if (process.env.SKIP_BROWSER_TESTS) { console.log(failed ? `\n${failed} check(s) failed` : '\nAll static checks passed (browser part skipped)'); process.exit(failed ? 1 : 0); }
let pw; try { pw = req('playwright-core'); } catch { console.log('SKIP: playwright-core is not installed'); process.exit(failed ? 1 : 0); }
const PYTHON = path.join(REPO, 'backend', 'venv', 'bin', 'python');
if (!fs.existsSync(PYTHON)) { console.log('SKIP: backend/venv missing - cannot render the tabs'); process.exit(failed ? 1 : 0); }
const OUT = process.env.WINDOWMSG_OUT || '';   // screenshots when set
if (OUT) fs.mkdirSync(OUT, { recursive: true });

// ---------------------------------------------------------------------------
// The fixtures: two synthetic sosreports (hours with levels, days)
// ---------------------------------------------------------------------------
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'log-histogram-window-messages-'));
const gen = spawnSync(PYTHON, ['-I', '-c', `import sys, json; sys.path.insert(0, ${JSON.stringify(path.join(REPO, 'tests', 'fixtures', 'diagnostics-mock'))}); import mock_histogram_spans as m; print(json.dumps([m.levels_sosreport(${JSON.stringify(work)})[0], m.days_sosreport(${JSON.stringify(work)})[0]]))`], { encoding: 'utf8' });
if (gen.status !== 0) { console.log('SKIP: could not build the synthetic fixtures: ' + (gen.stderr || '').slice(-300)); process.exit(failed ? 1 : 0); }
const [LEVELS, DAYS] = JSON.parse(gen.stdout.trim().split('\n').pop());
const reports = {};
for (const [key, dir] of [['levels', LEVELS], ['days', DAYS]]) {
  const htmlDir = path.join(work, 'html-' + key);
  const ren = spawnSync(PYTHON, [path.join(REPO, 'tests', 'helpers', 'diagnostics-render.py'), '--out', htmlDir, '--fixture', dir, '--report-type', 'sosreport', '--tabs', 'log_histogram'], { encoding: 'utf8' });
  check(`the Histogram of the ${key} report renders through Flask`, ren.status === 0, (ren.stderr || '').slice(-400));
  if (ren.status !== 0) { console.log(`\n${failed} check(s) failed`); process.exit(1); }
  reports[key] = { name: path.basename(dir), path: dir, type: 'sosreport', modified: 1760000000, html: { log_histogram: fs.readFileSync(path.join(htmlDir, 'log_histogram.html'), 'utf8') }, tabs: JSON.parse(fs.readFileSync(path.join(htmlDir, 'tabs.json'), 'utf8')) };
}

const PORT = Number(process.env.SMOKE_PORT || 5451);
const vite = spawn(process.execPath, [path.join(REPO, 'node_modules', 'vite', 'bin', 'vite.js'), '--port', String(PORT), '--strictPort'], { cwd: REPO, stdio: 'ignore' });
const BASE = `http://localhost:${PORT}`;
let browser;
let api;
const stop = async () => { try { if (browser) await browser.close(); } catch { /* gone */ } try { if (api) api.stop(); } catch { /* gone */ } try { vite.kill('SIGTERM'); } catch { /* gone */ } try { fs.rmSync(work, { recursive: true, force: true }); } catch { /* left for the OS */ } };
let ready = false;
for (let i = 0; i < 240 && !ready; i++) { try { ready = (await fetch(BASE + '/')).ok; } catch { await sleep(250); } }
if (!ready) { await stop(); console.log('SKIP: Vite did not start'); process.exit(failed ? 1 : 0); }
try { browser = await pw.chromium.launch(); } catch (e) { await stop(); console.log('SKIP: no Chromium for playwright-core: ' + e.message.slice(0, 100)); process.exit(failed ? 1 : 0); }
// the real routes, in ONE backend process on a loopback port of its own (the window is answered from the analysis
// that process holds): never the user's backend on :8080
api = await startDiagnosticsApi(PYTHON, REPO);
if (!api) { await stop(); console.log('SKIP: the backend routes did not start'); process.exit(failed ? 1 : 0); }

const calls = { stream: 0, windows: [], fail: false, delay: 0 };
const body = (r) => { try { return r.request().postDataJSON() || {}; } catch { return {}; } };
async function open(theme) {
  // a tall view: the chart, the sources, the anomalies and the messages of a bar in one screenshot
  const context = await browser.newContext({ viewport: { width: 1440, height: 1900 }, reducedMotion: 'reduce', colorScheme: theme });
  await context.addInitScript(({ theme, dir }) => {
    try { localStorage.setItem('whatsNewLastSeen', '99.0.0'); localStorage.setItem('app-theme', JSON.stringify(theme)); localStorage.setItem('diagnosticsReportsDirectory', dir); localStorage.removeItem('diagnostics-page-session'); } catch { /* storage off */ }
    window.__errs = []; window.addEventListener('error', (e) => { window.__errs.push(((e.error && e.error.stack) || e.message || '').slice(0, 700)); });
  }, { theme, dir: work });
  await context.route('**/api/**', (r) => r.fulfill({ status: 404, json: { error: 'no backend in this test' } }));
  await context.route('**/api/settings', (r) => r.fulfill({ json: { values: {}, secrets: {}, revision: 1, revisions: {} } }));
  await context.route('**/api/version', (r) => r.fulfill({ json: { app: '4.2.0', protocol: 2 } }));
  await context.route('**/api/capabilities', (r) => r.fulfill({ json: { auth: { mode: 'app-token' }, capabilities: { settings: true } } }));
  await context.route('**/socket.io/**', (r) => r.abort());
  await context.route('http://localhost:8080/**', (r) => r.fulfill({ status: 404, json: { error: 'not faked' } }));
  await context.route('http://localhost:8080/health', (r) => r.fulfill({ json: { status: 'ok' } }));
  await context.route('http://localhost:8080/list_reports', (r) => r.fulfill({ json: { reports: Object.values(reports).map(({ name, path: p, type, modified }) => ({ name, path: p, type, modified })) } }));
  await context.route('http://localhost:8080/get_tabs', (r) => { const b = body(r); const rep = Object.values(reports).find((x) => x.path === b.directory) || reports.levels; r.fulfill({ json: { tabs: rep.tabs, report_type: rep.type, directory: rep.path } }); });
  await context.route('http://localhost:8080/get_tab_data', (r) => r.fulfill({ json: {} }));
  await context.route('http://localhost:8080/static/styles.css', (r) => r.fulfill({ status: 200, contentType: 'text/css', body: read('backend/static/styles.css') }));
  await context.route('http://localhost:8080/load_tab', (r) => { const b = body(r); const rep = Object.values(reports).find((x) => x.path === b.directory); const key = b.sub_tab || b.tab; r.fulfill({ json: { html: (rep && rep.html[key]) || `<div class="panel rounded-lg shadow-sm"><p>${key} (not rendered)</p></div>` } }); });
  // the Histogram's stream, a bar's window and the date range: the real routes over the synthetic reports
  await context.route('http://localhost:8080/log_histogram_stream', async (r) => {
    calls.stream += 1;
    try { const res = await fetch(`http://127.0.0.1:${api.port}/log_histogram_stream`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body(r)) }); await r.fulfill({ status: res.status, contentType: res.headers.get('content-type') || 'text/event-stream', body: await res.text() }); }
    catch (e) { await r.fulfill({ status: 502, json: { error: String(e && e.message || e).slice(0, 200) } }).catch(() => {}); }
  });
  await context.route('http://localhost:8080/log_histogram_window', async (r) => {
    const b = body(r);
    calls.windows.push(`${b.from}|${b.to}`);
    if (calls.delay) await sleep(calls.delay);
    // (calls.fail: the server no longer holds the analysis - an id it does not know)
    const a = await api.post('/log_histogram_window', calls.fail ? { ...b, id: '0'.repeat(24) } : b);
    await r.fulfill({ status: a.status, json: a.json });
  });
  await context.route('http://localhost:8080/log_histogram_cancel', api.route);
  await context.route('http://localhost:8080/get_log_date_range', api.route);
  const pg = await context.newPage();
  const errors = [];
  pg.on('pageerror', (e) => errors.push(String(e.stack || e.message).slice(0, 400)));
  await pg.goto(BASE + '/', { waitUntil: 'load' }); await pg.waitForTimeout(2000);
  for (let i = 0; i < 6; i++) { const b = pg.getByRole('button', { name: /^Got it!$/ }); if (await b.count()) { await b.first().click().catch(() => {}); break; } await sleep(300); }
  await pg.addStyleTag({ content: '*, *::before, *::after { transition: none !important; animation: none !important; caret-color: transparent !important; }' });
  await pg.evaluate((t) => { document.documentElement.classList.toggle('dark', t === 'dark'); }, theme);
  return { context, page: pg, errors };
}
const clickButton = (pg, label) => pg.evaluate((label) => { const b = Array.from(document.querySelectorAll('button')).find((el) => el.textContent.trim() === label && el.offsetParent); if (!b) return false; b.click(); return true; }, label);
const clickSidebar = (pg, label, after) => pg.evaluate(({ label, after }) => { const all = Array.from(document.querySelectorAll('div.cursor-pointer span')); const from = after ? all.findIndex((el) => el.textContent.trim() === after) + 1 : 0; const s = all.slice(from).find((el) => el.textContent.trim() === label); if (!s) return false; s.closest('div.cursor-pointer').click(); return true; }, { label, after });
const expandGroup = (pg, label) => pg.evaluate((label) => { const span = Array.from(document.querySelectorAll('div.cursor-pointer span')).find((el) => el.textContent.trim() === label); const row = span && span.closest('div.cursor-pointer').parentElement; const btn = row && row.querySelector('button[title="Expand"]'); if (btn) btn.click(); }, label);
async function frameFor(pg, key) {
  for (let i = 0; i < 120; i++) {
    const h = await pg.$(`iframe[title="Diagnostics content"][data-tab="${key}"]`);
    if (h) { const f = await h.contentFrame(); if (f) { try { if (await f.evaluate(() => document.readyState === 'complete' && !!document.querySelector('#diagnostics-content'))) return f; } catch { /* navigating */ } } }
    await sleep(250);
  }
  return null;
}
async function openHistogram(pg, rep) {
  await pg.waitForFunction((name) => { const b = Array.from(document.querySelectorAll('button')).find((el) => el.textContent.includes(name) && el.offsetParent); if (!b) return false; b.click(); return true; }, rep.name, { timeout: 20000 }).catch(() => {});
  await pg.waitForFunction(() => document.querySelectorAll('div.cursor-pointer span').length > 3, null, { timeout: 20000 }).catch(() => {});
  await sleep(400);
  await expandGroup(pg, 'Log Collection');
  await sleep(300);
  await clickSidebar(pg, 'Histogram', 'Log Collection');
  const f = await frameFor(pg, 'log_histogram');
  if (f) await sleep(900);
  return f;
}
// the page as the user reads it: the three tags, the Messages (rows, the line beside the filters, the paging), the
// Busiest sources (the chart's rows), the Anomalies - and the bar's own numbers, read from the chart's datasets
const state = (frame, t) => frame.evaluate((t) => {
  const text = (id) => (document.getElementById(id) || {}).textContent || '';
  const seen = (el) => !!el && !el.hidden && el.getClientRects().length > 0;
  const h = (document.getElementById('log-histogram') || {}).$handle;
  const res = h && h.result();
  const w = h && h.window ? h.window() : null;
  const cell = (r, col) => { const c = r.querySelector(`[data-col=${col}]`); return c ? c.textContent.trim() : ''; };
  const num = (s) => Number(String(s).replace(/[^\d]/g, ''));
  const none = (sel) => { const c = document.querySelector(sel + ' td.ui-match-none'); if (!c) return null; const r = c.getBoundingClientRect(); return { text: c.textContent, width: Math.round(r.width), height: Math.round(r.height), table: Math.round(c.closest('table').getBoundingClientRect().width), display: getComputedStyle(c).display }; };
  const g = h && h.charts.groups;
  const canvas = document.getElementById('lh-groups');
  const box = canvas.closest('.ui-chart');
  const tc = window.diagChart.charts().find((x) => x.canvas && x.canvas.id === 'lh-timeline');
  const bar = {};
  if (tc && t) tc.data.datasets.forEach((ds) => { const p = (ds.data || []).find((q) => q && q.bucket && q.bucket.t === t); bar[ds.label] = p ? p.y : null; });
  const rows = Array.from(document.querySelectorAll('#lh-templates-body tr.ui-xrow'));
  return {
    shown: !document.getElementById('lh-results').hidden, button: text('lh-analyze').trim(), status: text('lh-status').trim(),
    chips: ['lh-window-chip', 'lh-templates-window-chip', 'lh-groups-window-chip'].map((id) => { const c = document.getElementById(id); return seen(c) ? c.textContent : ''; }),
    chipClass: ['lh-window-chip', 'lh-templates-window-chip', 'lh-groups-window-chip'].map((id) => { const c = document.getElementById(id); const s = getComputedStyle(c); return `${c.className}|${s.backgroundColor}|${s.color}|${s.height}|${s.borderRadius}`; }),
    chipTitle: document.getElementById('lh-templates-window-chip').title,
    loaded: !w || !!w.data || !!w.error, windowError: w ? w.error : '',
    where: text('lh-templates-status').trim(), paging: text('lh-templates-page-status').trim(), count: text('lh-templates-count').trim(),
    rows: rows.map((r) => ({ lines: num(cell(r, 'lines')), level: cell(r, 'level'), source: cell(r, 'source'), template: cell(r, 'template'), first: cell(r, 'first'), last: cell(r, 'last'), query: (r.querySelector('[data-col=open] button') || { getAttribute() { return ''; } }).getAttribute('data-query'), panel: r.nextElementSibling ? r.nextElementSibling.textContent : '' })),
    none: none('#lh-templates-body'), noneAnomalies: none('#lh-anomalies-body'), anomalies: document.querySelectorAll('#lh-anomalies-body tr.ui-xrow').length, anomaliesWhere: text('lh-anomalies-status').trim(),
    busy: document.getElementById('lh-templates').classList.contains('ui-busy-table'),
    sources: g ? g.data.labels.map((name, i) => ({ name, count: g.data.datasets.reduce((n, ds) => n + (Number(ds.data[i]) || 0), 0), errors: Number((g.data.datasets.find((ds) => ds.label === 'errors') || { data: [] }).data[i]) || 0 })) : [],
    sourcesWhere: text('lh-groups-status').trim(), sourcesNote: text('lh-groups-note').trim(), sourcesBar: seen(document.getElementById('lh-group-filters')),
    sourcesChart: seen(box), sourcesCard: seen(canvas.closest('[data-chart-card]')), sourcesNoteBox: (() => { const n = document.getElementById('lh-groups-note'); const r = n.getBoundingClientRect(); return { width: Math.round(r.width), height: Math.round(r.height), card: Math.round(canvas.closest('[data-chart-card]').getBoundingClientRect().width) }; })(),
    bar,
    alert: (document.getElementById('alert-modal') && !document.getElementById('alert-modal').classList.contains('hidden')) ? text('alert-modal-title') + ': ' + text('alert-modal-message') : '',
    step: res && res.timeline ? res.timeline.step_seconds : 0, bucket: res && res.timeline && t ? res.timeline.buckets.find((b) => b.t === t) : null,
    whole: res ? { templates: res.templates.map((x) => ({ lines: x.count, template: x.template })), groups: res.groups.map((x) => ({ name: x.name, count: x.count })) } : null,
  };
}, t || '');
async function analyze(frame) {
  const before = calls.stream;
  await frame.evaluate(() => document.getElementById('lh-analyze').click());
  for (let i = 0; i < 480; i++) { const s = await state(frame); if (calls.stream > before && s.shown && s.button === 'Analyze' && /lines analyzed/.test(s.status)) { await sleep(300); return state(frame); } if (s.alert) return s; await sleep(250); }
  return state(frame);
}
// a click on the bar that starts at t, as a user clicks it: on the canvas, in the bar's column; then the window counted
async function pressBar(frame, t) {
  const pos = await frame.evaluate((t) => {
    const c = window.diagChart.charts().find((x) => x.canvas && x.canvas.id === 'lh-timeline');
    const p = c && c.$axis && c.$axis.points.find((q) => q.bucket.t === t);
    if (!p) return null;
    return { x: c.scales.x.getPixelForValue(p.x), y: c.chartArea.bottom - 3 };
  }, t);
  if (!pos) return false;
  await frame.locator('#lh-timeline').click({ position: pos });
  return true;
}
async function clickBar(frame, t) {
  await frame.evaluate(() => document.getElementById('lh-timeline').scrollIntoView({ block: 'center' }));
  await sleep(200);
  if (!await pressBar(frame, t)) return null;
  for (let i = 0; i < 80; i++) { await sleep(150); const s = await state(frame, t); if (s.loaded && !s.busy) break; }
  await sleep(250);
  return state(frame, t);
}
async function shot(pg, frame, file, sel) {
  if (!OUT) return;
  await frame.evaluate((sel) => document.querySelector(sel).scrollIntoView({ block: 'start' }), sel || '#lh-results').catch(() => {});
  await sleep(500);
  if (sel) await frame.locator(sel).screenshot({ path: path.join(OUT, file) }); else await pg.screenshot({ path: path.join(OUT, file) });
}
const setSelect = (frame, id, value) => frame.evaluate(({ id, value }) => { const s = document.getElementById(id); s.value = value; s.dispatchEvent(new Event('change', { bubbles: true })); }, { id, value });
const sum = (list, f) => list.reduce((n, x) => n + f(x), 0);
const LEVEL_OF = { critical: 'errors', error: 'errors', warning: 'warnings', info: 'info', debug: 'other', other: 'other' };
// the Messages under a tag: the tag over all three, the line with the bar's numbers, rows that add up to them
function windowed(name, s, text, from, to, want) {
  const tag = `Window: ${text}×`;
  check(`${name}: the tag "Window: ${text}" stands over the Anomalies, the Messages and the Busiest sources - the same chip, the same look`, !!s && s.chips.every((c) => c === tag) && new Set(s.chipClass.map((c) => c.replace(/^[^|]*\|/, ''))).size === 1 && s.chipClass.every((c) => /^ui-chip ui-on\|/.test(c)) && s.chipTitle.startsWith(text + ':') && s.anomaliesWhere === `in ${text}` && s.sourcesBar, JSON.stringify(s && { chips: s.chips, cls: s.chipClass, title: s.chipTitle }));
  const b = s.bar;
  const line = `in ${text}: ${want.n.toLocaleString()} line${want.n === 1 ? '' : 's'} - errors: ${want.errors}, warnings: ${want.warnings}, info: ${want.info}, other: ${want.other}`;
  check(`${name}: the bar says errors ${want.errors}, warnings ${want.warnings}, info ${want.info}, other ${want.other} (the chart's own datasets), and the Messages' line repeats exactly those: "${line}"`,
    b.errors === want.errors && b.warnings === want.warnings && b.info === want.info && b.other === want.other && s.bucket && s.bucket.n === want.n && s.where === line, JSON.stringify({ bar: b, n: s.bucket && s.bucket.n, where: s.where }));
  const by = { errors: 0, warnings: 0, info: 0, other: 0 };
  s.rows.forEach((r) => { by[LEVEL_OF[r.level] || 'other'] += r.lines; });
  const lo = from.replace('T', ' '), hi = to.replace('T', ' ');
  check(`${name}: ${want.messages} messages are listed, their lines add up to the bar's ${want.n} and, by level, to its four numbers; each one's first and last line are inside the window, its Log Viewer link is the window's`,
    s.rows.length === want.messages && s.count === String(want.messages) && sum(s.rows, (r) => r.lines) === want.n && by.errors === want.errors && by.warnings === want.warnings && by.info === want.info && by.other === want.other
    && s.rows.every((r) => r.first >= lo && r.first <= r.last && r.last < hi && r.query.includes(`&from=${from}&to=${to}&`)) && new RegExp(`of ${want.messages} messages$`).test(s.paging) && !s.none,
    JSON.stringify({ rows: s.rows.map((r) => [r.lines, r.level, r.first, r.last]), by, count: s.count, paging: s.paging, hi }));
  check(`${name}: the Busiest sources are the bar's ${want.sources}, by their lines in it (they add up to ${want.n}), the busiest first: ${want.top}`,
    s.sources.length === want.sources && sum(s.sources, (g) => g.count) === want.n && sum(s.sources, (g) => g.errors) === want.errors && `${s.sources[0].name} ${s.sources[0].count}` === want.top
    && s.sources.every((g, i) => !i || g.count <= s.sources[i - 1].count) && s.sourcesWhere === `in ${text}: ${want.sources} sources` && s.sourcesChart && !s.sourcesNote, JSON.stringify({ sources: s.sources, where: s.sourcesWhere, note: s.sourcesNote }));
}

try {
  const theme = 'dark';
  const { context, page: pg, errors } = await open(theme);
  await clickButton(pg, 'Tools'); await sleep(400); await clickButton(pg, 'Diagnostics'); await sleep(600);

  // ---- bars of an hour: a service that states its level
  const f = await openHistogram(pg, reports.levels);
  check('the Histogram of the ten-day report opens', !!f);
  if (f) {
    const s = await analyze(f);
    check('ten days: counted by the hour; before a click the Messages are the whole log\'s 8 (the routine ones first, 1,785 lines each), the sources its 6, and there is no tag',
      s.step === 3600 && s.rows.length === 8 && s.rows[0].lines === 1785 && s.sources.length === 6 && s.sources[0].count === 1785 && s.chips.every((c) => !c) && !s.where && !s.sourcesWhere && !s.sourcesBar && !calls.windows.length
      && s.rows.map((r) => r.lines).join() === s.whole.templates.map((x) => x.lines).join(), JSON.stringify({ step: s.step, rows: s.rows.map((r) => r.lines), sources: s.sources, chips: s.chips, alert: s.alert }));

    // bar A, then the next bar
    const a = await clickBar(f, '2026-11-06T14:00:00');
    windowed('the bar of 14:00', a, '2026-11-06 14:00 - 15:00', '2026-11-06T14:00', '2026-11-06T15:00', { n: 170, errors: 14, warnings: 6, info: 120, other: 30, messages: 7, sources: 5, top: 'appd 140' });
    const errA = a.rows.find((r) => /database connection refused/.test(r.template));
    check('the bar of 14:00: the service\'s error message has 14 lines here (163 in the whole log, as its details say), and the kernel\'s message of the next hour is not listed',
      !!errA && errA.lines === 14 && errA.level === 'error' && errA.source === 'appd' && /14 of this message's 163 lines are in 2026-11-06 14:00 - 15:00/.test(errA.panel) && !a.rows.some((r) => /Out of memory/.test(r.template)) && a.rows[0].lines === 120, JSON.stringify(errA));
    await shot(pg, f, 'messages-bar-a-14h.png');
    const b = await clickBar(f, '2026-11-06T15:00:00');
    windowed('the next bar (15:00)', b, '2026-11-06 15:00 - 16:00', '2026-11-06T15:00', '2026-11-06T16:00', { n: 491, errors: 149, warnings: 69, info: 240, other: 33, messages: 8, sources: 6, top: 'appd 458' });
    const errB = b.rows.find((r) => /database connection refused/.test(r.template));
    const oom = b.rows.find((r) => /Out of memory/.test(r.template));
    check('the next bar: the same message now has 149 lines - the increase is read by clicking from one bar to the next - and the hour\'s own message (3 kernel lines) is listed',
      !!errB && errB.lines === 149 && errB.template === errA.template && !!oom && oom.lines === 3 && oom.source === 'kernel' && b.sources.some((g) => g.name === 'kernel' && g.count === 3) && !a.sources.some((g) => g.name === 'kernel'), JSON.stringify({ errB, oom }));
    check('each bar was asked of the server once, with its interval (the end exclusive)', calls.windows.join(' ') === '2026-11-06T14:00|2026-11-06T15:00 2026-11-06T15:00|2026-11-06T16:00', calls.windows.join(' '));
    await shot(pg, f, 'messages-bar-b-15h.png');
    await shot(pg, f, 'busiest-sources-bar-b-15h.png', '[data-chart-card]:has(#lh-groups)');
    const a2 = await clickBar(f, '2026-11-06T14:00:00');
    check('back to the bar of 14:00: its messages and sources again, from the page\'s own memory (no third request)', calls.windows.length === 2 && a2.rows.map((r) => `${r.lines} ${r.template}`).join('|') === a.rows.map((r) => `${r.lines} ${r.template}`).join('|') && a2.where === a.where && JSON.stringify(a2.sources) === JSON.stringify(a.sources), JSON.stringify({ asked: calls.windows.length, where: a2.where }));

    // the Messages' own filters work on the window's rows
    await setSelect(f, 'lh-template-level', 'error'); await sleep(250);
    let x = await state(f, '2026-11-06T14:00:00');
    check('under the tag the Level filter lists the window\'s error messages (one, 14 lines); the line beside it still reads the bar', x.rows.length === 1 && x.rows[0].lines === 14 && x.where === a.where && /1 of 7 messages|of 1 .*7/.test(x.paging.replace(/\s+/g, ' ')) , JSON.stringify({ rows: x.rows.map((r) => r.lines), paging: x.paging }));
    await setSelect(f, 'lh-template-level', 'critical'); await sleep(250);
    x = await state(f, '2026-11-06T14:00:00');
    check('... a level the window has no message of: "No message matches." in the shared no-match cell', x.rows.length === 0 && !!x.none && x.none.text === 'No message matches.' && x.none.display === 'table-cell' && x.none.width >= x.none.table - 4, JSON.stringify(x.none));
    await setSelect(f, 'lh-template-level', ''); await sleep(200);
    {
      // a click on a source of the window's chart lists that source's messages of the window
      const pos = await f.evaluate(() => { const h = document.getElementById('log-histogram').$handle; const c = h.charts.groups; const m = c.getDatasetMeta(0).data[0]; return { x: Math.max(c.chartArea.left + 4, m.x - 4), y: m.y }; });
      await f.locator('#lh-groups').click({ position: pos });
      await sleep(400);
      x = await state(f, '2026-11-06T14:00:00');
      check('under the tag a click on the busiest source (appd) lists its 3 messages of the window - 140 lines', x.rows.length === 3 && x.rows.every((r) => r.source === 'appd') && sum(x.rows, (r) => r.lines) === 140, JSON.stringify(x.rows.map((r) => [r.lines, r.source])));
      await setSelect(f, 'lh-template-source', ''); await sleep(200);
    }

    // the hour that ends at midnight
    const m = await clickBar(f, '2026-11-06T23:00:00');
    windowed('the hour to midnight (23:00)', m, '2026-11-06 23:00 - 2026-11-07 00:00', '2026-11-06T23:00', '2026-11-07T00:00', { n: 60, errors: 0, warnings: 30, info: 0, other: 30, messages: 5, sources: 5, top: 'appd 30' });

    // an empty bar
    const q = await clickBar(f, '2026-11-08T03:00:00');
    const qText = '2026-11-08 03:00 - 04:00';
    check('an empty bar (03:00 of a quiet night) can be clicked: the tag over all three, the bar\'s numbers all 0 and the Messages\' line says so', !!q && q.chips.every((c) => c === `Window: ${qText}×`) && q.bucket && q.bucket.n === 0 && q.where === `in ${qText}: 0 lines - errors: 0, warnings: 0, info: 0, other: 0`, JSON.stringify(q && { chips: q.chips, where: q.where, bucket: q.bucket }));
    check('an empty bar: the Messages table says "No message in 2026-11-08 03:00 - 04:00: ..." in the shared no-match cell - a table cell over the whole table, on one line; the Anomalies say the same of theirs',
      !!q && q.rows.length === 0 && !!q.none && q.none.text.startsWith(`No message in ${qText}: `) && /Click the Window tag/.test(q.none.text) && q.none.display === 'table-cell' && q.none.width >= q.none.table - 4 && q.none.table > 600 && q.none.height < 70
      && q.count === '0' && !!q.noneAnomalies && q.noneAnomalies.text.startsWith(`No anomaly in ${qText}: `), JSON.stringify(q && { none: q.none, anomalies: q.noneAnomalies, count: q.count }));
    check('an empty bar: the Busiest sources\' card stays, with the tag and a sentence that names the window in the chart\'s place (no chart, no source)',
      !!q && q.sourcesCard && !q.sourcesChart && q.sources.length === 0 && q.sourcesBar && q.sourcesWhere === `in ${qText}` && q.sourcesNote.startsWith(`No source in ${qText}: `) && q.sourcesNoteBox.height > 10 && q.sourcesNoteBox.height < 60, JSON.stringify(q && { card: q.sourcesCard, chart: q.sourcesChart, where: q.sourcesWhere, note: q.sourcesNote, box: q.sourcesNoteBox }));
    await shot(pg, f, 'messages-empty-window.png');

    // from an empty bar to one with lines: the chart is back
    const b2 = await clickBar(f, '2026-11-06T15:00:00');
    check('from the empty bar to the bar of 15:00: the sources\' chart is back with its 6, the Messages with their 8, without asking again', !!b2 && b2.sourcesChart && b2.sources.length === 6 && !b2.sourcesNote && b2.rows.length === 8 && b2.where === b.where && calls.windows.filter((k) => k.startsWith('2026-11-06T15:00')).length === 1, JSON.stringify(b2 && { chart: b2.sourcesChart, sources: b2.sources.length, rows: b2.rows.length }));

    // the tag removes the filter from all three
    await f.evaluate(() => document.getElementById('lh-templates-window-chip').click());
    await sleep(400);
    let back = await state(f);
    check('a click on the tag over the Messages removes it everywhere: the whole log\'s messages (1,785 lines first), sources and anomalies again, no line beside the filters',
      back.chips.every((c) => !c) && !back.where && !back.sourcesWhere && !back.sourcesBar && !back.anomaliesWhere && back.rows.map((r) => `${r.lines} ${r.template}`).join('|') === s.rows.map((r) => `${r.lines} ${r.template}`).join('|')
      && JSON.stringify(back.sources) === JSON.stringify(s.sources) && back.anomalies === s.anomalies && back.sourcesChart && back.count === s.count, JSON.stringify({ chips: back.chips, where: back.where, rows: back.rows.map((r) => r.lines), sources: back.sources.length }));
    // ... and so does the tag over the sources, and the one over the anomalies
    for (const id of ['lh-groups-window-chip', 'lh-window-chip']) {
      await clickBar(f, '2026-11-06T15:00:00');
      await f.evaluate((id) => document.getElementById(id).click(), id);
      await sleep(300);
      back = await state(f);
      check(`... and so does the tag over the ${id === 'lh-window-chip' ? 'Anomalies' : 'Busiest sources'}`, back.chips.every((c) => !c) && !back.where && back.rows.length === 8 && back.rows[0].lines === 1785 && back.sources.length === 6 && back.sources[0].count === 1785, JSON.stringify({ chips: back.chips, rows: back.rows.map((r) => r.lines) }));
    }

    // a new analysis removes the tag
    await clickBar(f, '2026-11-06T15:00:00');
    const again = await analyze(f);
    check('a new analysis (the same one, from the server\'s cache) removes the tag: the whole log in all three', /from the cache/.test(again.status) && again.chips.every((c) => !c) && !again.where && !again.sourcesWhere && again.rows.length === 8 && again.rows[0].lines === 1785 && again.sources.length === 6, JSON.stringify({ status: again.status, chips: again.chips, rows: again.rows.map((r) => r.lines) }));
    const n = calls.windows.length;
    const b3 = await clickBar(f, '2026-11-06T15:00:00');
    check('... and a bar of the new analysis is asked of the server anew, and answered (its numbers again)', calls.windows.length === n + 1 && !!b3 && b3.where === b.where && b3.rows.length === 8, JSON.stringify({ asked: calls.windows.length - n, where: b3 && b3.where }));

    // the server no longer holds the analysis
    calls.fail = true;
    const lost = await clickBar(f, '2026-11-06T16:00:00');
    calls.fail = false;
    check('a window the server cannot count (it no longer holds the analysis): the Messages say why and what to do in the no-match cell, the sources\' card too; the Anomalies of the bar are still listed; nothing breaks',
      !!lost && lost.chips.every((c) => c === 'Window: 2026-11-06 16:00 - 17:00×') && lost.rows.length === 0 && !!lost.none && /^The messages of 2026-11-06 16:00 - 17:00 could not be counted: This analysis is no longer held\. Click Analyze again/.test(lost.none.text) && lost.none.display === 'table-cell'
      && lost.where === 'in 2026-11-06 16:00 - 17:00' && /^The sources of 2026-11-06 16:00 - 17:00 could not be counted: /.test(lost.sourcesNote) && !lost.sourcesChart && lost.anomaliesWhere === 'in 2026-11-06 16:00 - 17:00', JSON.stringify(lost && { none: lost.none, where: lost.where, note: lost.sourcesNote }));
    const ok = await clickBar(f, '2026-11-06T14:00:00');
    check('... and the next bar clicked is counted again', !!ok && ok.rows.length === 7 && ok.where === a.where && ok.sourcesChart && ok.sources.length === 5, JSON.stringify(ok && { rows: ok.rows.length, where: ok.where }));

    // a slow answer, and a second bar clicked before it comes
    calls.delay = 900;
    await pressBar(f, '2026-11-07T09:00:00');
    await sleep(350);
    const waiting = await state(f, '2026-11-07T09:00:00');
    await pressBar(f, '2026-11-07T10:00:00');
    let last = null;
    for (let i = 0; i < 60; i++) { await sleep(150); last = await state(f, '2026-11-07T10:00:00'); if (last.loaded && !last.busy && /lines/.test(last.where)) break; }
    await sleep(1200);   // (the first bar's answer has come by now, were it to be shown)
    const settled = await state(f, '2026-11-07T10:00:00');
    calls.delay = 0;
    check('while a bar is being counted the tag is the new bar\'s and the Messages stay as they were (the bar of 14:00\'s 7), dimmed under the busy state - no empty table in between',
      waiting.chips.every((c) => c === 'Window: 2026-11-07 09:00 - 10:00×') && !waiting.loaded && waiting.busy && waiting.rows.length === 7 && !waiting.none, JSON.stringify({ chips: waiting.chips, loaded: waiting.loaded, busy: waiting.busy, rows: waiting.rows.length }));
    check('a second bar clicked before the first answer: the second bar\'s messages are shown (10:00, its 30 lines), and the first bar\'s late answer changes nothing',
      !!last && last.where === 'in 2026-11-07 10:00 - 11:00: 30 lines - errors: 0, warnings: 0, info: 0, other: 30' && settled.where === last.where && settled.chips.every((c) => c === 'Window: 2026-11-07 10:00 - 11:00×') && sum(settled.rows, (r) => r.lines) === 30 && settled.rows.every((r) => r.first >= '2026-11-07 10:00' && r.last < '2026-11-07 11:00') && !settled.busy
      && calls.windows.slice(-2).join(' ') === '2026-11-07T09:00|2026-11-07T10:00 2026-11-07T10:00|2026-11-07T11:00', JSON.stringify({ where: last && last.where, settled: settled.where, asked: calls.windows.slice(-2) }));
  }

  // ---- bars of a day
  await pg.evaluate(() => { const b = Array.from(document.querySelectorAll('button')).find((el) => /Load different report/.test(el.textContent) && el.offsetParent); if (b) b.click(); });
  await sleep(600);
  const d = await openHistogram(pg, reports.days);
  check('the Histogram of the 149-day report opens', !!d);
  if (d) {
    const s = await analyze(d);
    check('149 days: counted by the day; the whole log\'s 6 messages, no tag', s.step === 86400 && s.rows.length === 6 && s.chips.every((c) => !c), JSON.stringify({ step: s.step, rows: s.rows.length, alert: s.alert }));
    const a = await clickBar(d, '2026-08-10T00:00:00');
    windowed('a bar of a day (2026-08-10)', a, '2026-08-10', '2026-08-10T00:00', '2026-08-11T00:00', { n: 408, errors: 0, warnings: 0, info: 0, other: 408, messages: 5, sources: 5, top: 'kernel 360' });
    check('a bar of a day: the day\'s burst is its first message - 360 lines, from 09:00 to 14:59 of that day', /nfs/.test(a.rows[0].template) && a.rows[0].lines === 360 && a.rows[0].first === '2026-08-10 09:00' && a.rows[0].last === '2026-08-10 14:59', JSON.stringify(a.rows[0]));
    await shot(pg, d, 'messages-day-bar.png');
    const b = await clickBar(d, '2026-08-11T00:00:00');
    windowed('the next day (2026-08-11)', b, '2026-08-11', '2026-08-11T00:00', '2026-08-12T00:00', { n: 48, errors: 0, warnings: 0, info: 0, other: 48, messages: 4, sources: 4, top: 'chronyd 12' });
    check('the next day: no burst among its messages', !b.rows.some((r) => /nfs/.test(r.template)));
    const first = await clickBar(d, '2026-06-01T00:00:00');
    check('the first day (the log begins at 03:17): its 42 lines, the earliest at 03:17', !!first && /^in 2026-06-01: 42 lines - /.test(first.where) && sum(first.rows, (r) => r.lines) === 42 && first.rows.map((r) => r.first).sort()[0] === '2026-06-01 03:17', JSON.stringify(first && { where: first.where, firsts: first.rows.map((r) => r.first) }));
  }
  const frameErrs = await pg.evaluate(() => window.__errs || []);
  check('no uncaught error in the app or the frame', !errors.length && !frameErrs.length, JSON.stringify(errors.concat(frameErrs)).slice(0, 600));
  await context.close();
} finally {
  await stop();
}
console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
