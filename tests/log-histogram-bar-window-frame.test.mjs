#!/usr/bin/env node
/**
 * Histogram: a click on a bar selects that bar's interval.
 *
 * THE DEFECT: a click on a bar of "Lines per time bucket" put a tag "Window: HH:MM" over the Anomalies - the bar's
 * time of day with no date, whatever the bar covered - and the line beside it said "in <date> HH:MM - HH:MM", the
 * end's time of day without its date. On a chart whose bars are days both read as an empty window ("Window: 03:17",
 * "in 2026-08-10 03:17 - 03:17": a bar began at the time of the log's first line, not at midnight), on a chart of
 * several days the tag did not say which day. A bar with no anomaly in it (most bars) left a table that showed
 * nothing: its sentence "No anomaly matches these filters." was a td.ui-status - .ui-status is a flex box, a flex
 * cell is no table cell, its colspan was ignored - so it stood letter under letter in the 30 px first column ("N",
 * "o" and the rest cut off). A new analysis kept the tag of the bar clicked before, with no filter behind it. With
 * the From time of the date range (4.14.0) the bars of any chart could start at a minute like 10:07.
 *
 * THE CHANGE (parsers/logtime.py bucket_plan(align=True), parsers/log_histogram.py, diagnostics-ui.js
 * diagLogHistogram): the Histogram's buckets start on the round times of their step (a day at midnight, an hour on
 * the hour, 10 minutes at :00 :10 ...), a click selects [the bar's start, its start + the step), and the tag, the
 * line beside it and the empty table name that interval: the day for a bar of a day, the date with both times for a
 * shorter one, both dates when it ends at midnight. The empty table's sentence is the shared no-match cell
 * (td.ui-match-none) over every column; a new analysis removes the tag.
 *
 * Browser (the app in Vite, playwright-core, two synthetic sosreports - tests/fixtures/diagnostics-mock/
 * mock_histogram_spans.py: 149 days at a line every half hour, ten days at a line a minute, a planted burst and a
 * planted run of failed logins in each - the analysis answered by the real /log_histogram_stream):
 *   - bars of a day: every bar starts at midnight and holds the lines of its day; a click on the day of the burst
 *     tags "Window: 2026-08-10" and lists exactly the anomalies that overlap that day; a quiet day lists none and
 *     says so with the day; the tag removes the filter;
 *   - bars of an hour: "Window: 2026-10-14 10:00 - 11:00", and the bar from 23:00 names both dates;
 *     a quiet hour lists none and the table says so over its whole width;
 *   - the Date Range narrowed to one day: bars of 10 minutes, "Window: 2026-10-14 10:30 - 10:40";
 *   - From 10:07 and To 11:59 on that day: bars of a minute from 10:07, "Window: 2026-10-14 10:20 - 10:21";
 *   - From 10:07 over four days: bars of 30 minutes on the half hours, the first one holding the lines from 10:07.
 * In each case the rows listed are compared with the analysis' own anomalies, selected here by their from / to.
 *
 *   node tests/log-histogram-bar-window-frame.test.mjs    env: SMOKE_PORT, BARWINDOW_OUT (screenshots), SKIP_BROWSER_TESTS=1 (static only)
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

// ---------------------------------------------------------------------------
// Static
// ---------------------------------------------------------------------------
{
  const ui = read('backend/static/diagnostics-ui.js');
  const ctl = ui.slice(ui.indexOf('diagLogHistogram: Log Collection > Histogram'));
  const set = ctl.slice(ctl.indexOf('    function setWindow(bucket) {'), ctl.indexOf("    $('lh-window-chip').addEventListener('click'"));
  check('diagnostics-ui.js: a bar\'s window is its start and its start + the step, and the tag is the interval\'s text (windowText) - not the bucket\'s time-of-day label, not an end cut to its time',
    /const from = bucket\.t\.slice\(0, 16\)/.test(set) && /\+ step\)\.toISOString\(\)\.slice\(0, 16\)/.test(set) && /windowText\(/.test(set) && !/bucket\.label/.test(set) && !/to\.slice\(11\)/.test(ctl), set.slice(0, 400));
  check('diagnostics-ui.js: a table with nothing to list says so in the shared no-match cell (td.ui-match-none) - not in a td.ui-status, which is a flex box and no table cell', /function noneRow\(table, text\)/.test(ctl) && /el\('td', 'ui-match-none', text\)/.test(ctl) && !/className = 'ui-status'/.test(ctl) && (ctl.match(/noneRow\(\$\('lh-(anomalies|templates)'\)/g) || []).length === 2);
  check('parsers/log_histogram.py asks for buckets on the round times of their step', /bucket_plan\(.*align=True\)/.test(read('backend/parsers/log_histogram.py')));
}
if (process.env.SKIP_BROWSER_TESTS) { console.log(failed ? `\n${failed} check(s) failed` : '\nAll static checks passed (browser part skipped)'); process.exit(failed ? 1 : 0); }
let pw; try { pw = req('playwright-core'); } catch { console.log('SKIP: playwright-core is not installed'); process.exit(failed ? 1 : 0); }
const PYTHON = path.join(REPO, 'backend', 'venv', 'bin', 'python');
if (!fs.existsSync(PYTHON)) { console.log('SKIP: backend/venv missing - cannot render the tabs'); process.exit(failed ? 1 : 0); }
const OUT = process.env.BARWINDOW_OUT || '';   // screenshots when set
if (OUT) fs.mkdirSync(OUT, { recursive: true });

// ---------------------------------------------------------------------------
// The fixtures: two synthetic sosreports (days, hours)
// ---------------------------------------------------------------------------
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'log-histogram-bar-window-'));
const gen = spawnSync(PYTHON, ['-I', '-c', `import sys, json; sys.path.insert(0, ${JSON.stringify(path.join(REPO, 'tests', 'fixtures', 'diagnostics-mock'))}); import mock_histogram_spans as m; print(json.dumps([m.days_sosreport(${JSON.stringify(work)})[0], m.hours_sosreport(${JSON.stringify(work)})[0]]))`], { encoding: 'utf8' });
if (gen.status !== 0) { console.log('SKIP: could not build the synthetic fixtures: ' + (gen.stderr || '').slice(-300)); process.exit(failed ? 1 : 0); }
const [DAYS, HOURS] = JSON.parse(gen.stdout.trim().split('\n').pop());
const reports = {};
for (const [key, dir] of [['days', DAYS], ['hours', HOURS]]) {
  const htmlDir = path.join(work, 'html-' + key);
  const ren = spawnSync(PYTHON, [path.join(REPO, 'tests', 'helpers', 'diagnostics-render.py'), '--out', htmlDir, '--fixture', dir, '--report-type', 'sosreport', '--tabs', 'log_histogram'], { encoding: 'utf8' });
  check(`the Histogram of the ${key} report renders through Flask`, ren.status === 0, (ren.stderr || '').slice(-400));
  if (ren.status !== 0) { console.log(`\n${failed} check(s) failed`); process.exit(1); }
  reports[key] = { name: path.basename(dir), path: dir, type: 'sosreport', modified: 1760000000, html: { log_histogram: fs.readFileSync(path.join(htmlDir, 'log_histogram.html'), 'utf8') }, tabs: JSON.parse(fs.readFileSync(path.join(htmlDir, 'tabs.json'), 'utf8')) };
}

const PORT = Number(process.env.SMOKE_PORT || 5449);
const vite = spawn(process.execPath, [path.join(REPO, 'node_modules', 'vite', 'bin', 'vite.js'), '--port', String(PORT), '--strictPort'], { cwd: REPO, stdio: 'ignore' });
const BASE = `http://localhost:${PORT}`;
let browser;
const stop = async () => { try { if (browser) await browser.close(); } catch { /* gone */ } try { vite.kill('SIGTERM'); } catch { /* gone */ } try { fs.rmSync(work, { recursive: true, force: true }); } catch { /* left for the OS */ } };
let ready = false;
for (let i = 0; i < 240 && !ready; i++) { try { ready = (await fetch(BASE + '/')).ok; } catch { await sleep(250); } }
if (!ready) { await stop(); console.log('SKIP: Vite did not start'); process.exit(failed ? 1 : 0); }
try { browser = await pw.chromium.launch(); } catch (e) { await stop(); console.log('SKIP: no Chromium for playwright-core: ' + e.message.slice(0, 100)); process.exit(failed ? 1 : 0); }

const calls = { lastStream: null };
function backend(route, body) {
  const tmp = path.join(work, `req-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}.json`);
  fs.writeFileSync(tmp, JSON.stringify(body));
  const out = spawnSync(PYTHON, ['-I', path.join(REPO, 'tests', 'helpers', 'diagnostics-api.py'), '--path', route, '--body-file', tmp], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  fs.unlinkSync(tmp);
  let parsed = { status: 500, json: { error: (out.stderr || '').slice(-300) } };
  try { parsed = JSON.parse(out.stdout); } catch { /* the error above */ }
  return parsed;
}
const body = (r) => { try { return r.request().postDataJSON() || {}; } catch { return {}; } };
async function open(theme) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce', colorScheme: theme });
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
  await context.route('http://localhost:8080/get_tabs', (r) => { const b = body(r); const rep = Object.values(reports).find((x) => x.path === b.directory) || reports.days; r.fulfill({ json: { tabs: rep.tabs, report_type: rep.type, directory: rep.path } }); });
  await context.route('http://localhost:8080/get_tab_data', (r) => r.fulfill({ json: {} }));
  await context.route('http://localhost:8080/static/styles.css', (r) => r.fulfill({ status: 200, contentType: 'text/css', body: read('backend/static/styles.css') }));
  await context.route('http://localhost:8080/load_tab', (r) => { const b = body(r); const rep = Object.values(reports).find((x) => x.path === b.directory); const key = b.sub_tab || b.tab; r.fulfill({ json: { html: (rep && rep.html[key]) || `<div class="panel rounded-lg shadow-sm"><p>${key} (not rendered)</p></div>` } }); });
  // the Histogram's stream and the date range: the real routes over the synthetic reports
  await context.route('http://localhost:8080/log_histogram_stream', (r) => { const b = body(r); calls.lastStream = b; const a = backend('/log_histogram_stream', b); r.fulfill({ status: a.status, contentType: a.text !== undefined ? 'text/event-stream' : 'application/json', body: a.text !== undefined ? a.text : JSON.stringify(a.json) }); });
  await context.route('http://localhost:8080/log_histogram_cancel', (r) => { const a = backend('/log_histogram_cancel', body(r)); r.fulfill({ status: a.status, json: a.json }); });
  await context.route('http://localhost:8080/get_log_date_range', (r) => { const a = backend('/get_log_date_range', body(r)); r.fulfill({ status: a.status, json: a.json }); });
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
// the page as the user reads it, and the analysis it holds (the handle of diagLogHistogram.mount)
const state = (frame) => frame.evaluate(() => {
  const t = (id) => (document.getElementById(id) || {}).textContent || '';
  const chip = document.getElementById('lh-window-chip');
  const h = (document.getElementById('log-histogram') || {}).$handle;
  const res = h && h.result();
  const tl = res && res.timeline;
  return {
    shown: !document.getElementById('lh-results').hidden, button: t('lh-analyze').trim(), status: t('lh-status').trim(), summary: t('lh-summary').trim(),
    chip: chip && !chip.hidden ? chip.textContent : '', chipTitle: chip && !chip.hidden ? chip.title : '', where: t('lh-anomalies-status').trim(), paging: t('lh-anomalies-page-status').trim(),
    rows: Array.from(document.querySelectorAll('#lh-anomalies-body tr.ui-xrow')).map((r) => ({ id: r.getAttribute('data-anomaly'), when: r.querySelector('[data-col=when]').textContent.trim(), what: r.querySelector('[data-col=what]').textContent.trim() })),
    empty: (() => { const c = document.querySelector('#lh-anomalies-body td.ui-match-none'); if (!c) return null; return { text: c.textContent, width: Math.round(c.getBoundingClientRect().width), height: Math.round(c.getBoundingClientRect().height), table: Math.round(document.getElementById('lh-anomalies').getBoundingClientRect().width), display: getComputedStyle(c).display }; })(),
    oldEmpty: (() => { const c = document.querySelector('#lh-anomalies-body td.ui-status'); return c ? { text: c.textContent, width: Math.round(c.getBoundingClientRect().width), display: getComputedStyle(c).display } : null; })(),
    alert: (document.getElementById('alert-modal') && !document.getElementById('alert-modal').classList.contains('hidden')) ? t('alert-modal-title') + ': ' + t('alert-modal-message') : '',
    step: tl ? tl.step_seconds : 0, buckets: tl ? tl.buckets.filter((b) => !b.gap).map((b) => ({ t: b.t, n: b.n })) : [],
    anomalies: res ? res.anomalies.map((a) => ({ id: a.id, from: a.from, to: a.to, title: a.title })) : [], matched: res ? res.stats.matched : 0,
    from: (document.getElementById('range-time-from') || {}).value, to: (document.getElementById('range-time-to') || {}).value,
  };
});
async function analyze(frame) {
  calls.lastStream = null;
  await frame.evaluate(() => document.getElementById('lh-analyze').click());
  for (let i = 0; i < 480; i++) { const s = await state(frame); if (calls.lastStream && s.shown && s.button === 'Analyze' && /lines analyzed/.test(s.status)) return s; if (s.alert) return s; await sleep(250); }
  return state(frame);
}
// a click on the bar that starts at t, as a user clicks it: on the canvas, inside the bar
async function clickBar(frame, t) {
  await frame.evaluate(() => document.getElementById('lh-timeline').scrollIntoView({ block: 'center' }));
  await sleep(200);
  const pos = await frame.evaluate((t) => {
    const c = window.diagChart.charts().find((x) => x.canvas && x.canvas.id === 'lh-timeline');
    const p = c && c.$axis && c.$axis.points.find((q) => q.bucket.t === t);
    if (!p) return null;
    return { x: c.scales.x.getPixelForValue(p.x), y: c.chartArea.bottom - 3 };
  }, t);
  if (!pos) return null;
  await frame.locator('#lh-timeline').click({ position: pos });
  await sleep(400);
  return state(frame);
}
// a screenshot (BARWINDOW_OUT): the chart with the bar clicked, the tag and the anomalies below it
async function shot(pg, frame, file) {
  if (!OUT) return;
  await frame.locator('#lh-anomalies-section').scrollIntoViewIfNeeded().catch(() => {});
  await frame.evaluate(() => document.getElementById('lh-timeline').closest('section, .panel').scrollIntoView({ block: 'start' })).catch(() => {});
  await sleep(500);
  await pg.screenshot({ path: path.join(OUT, file) });
}
const type = async (frame, id, text) => { await frame.fill('#' + id, text); await frame.press('#' + id, 'Tab'); };
const setDays = (frame, a, b) => frame.evaluate(({ a, b }) => {
  const s = document.getElementById('date-slider-start'), e = document.getElementById('date-slider-end');
  s.value = Math.min(a, Number(e.value)); s.dispatchEvent(new Event('input', { bubbles: true }));
  e.value = b; e.dispatchEvent(new Event('input', { bubbles: true }));
  s.value = a; s.dispatchEvent(new Event('input', { bubbles: true }));
}, { a, b });
// the anomalies of an analysis that overlap [t, t + step): chosen here, from their from / to (the end exclusive)
const ms = (iso) => Date.parse(iso.length === 16 ? iso + ':00Z' : iso + 'Z');
const inside = (s, t) => s.anomalies.filter((a) => ms(a.from) < ms(t) + s.step * 1000 && ms(a.to) > ms(t)).map((a) => a.id);
const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
const listed = (s) => s.rows.map((r) => r.id);
const titles = (s) => s.rows.map((r) => r.what).join(' | ');
// one bar: the tag, the line beside it, the rows
function bar(name, before, s, t, text, want) {
  const ids = before ? inside(before, t) : [];
  check(`${name}: the tag reads "Window: ${text}" and the line beside the filters "in ${text}"`, !!s && s.chip === `Window: ${text}×` && s.where === `in ${text}` && s.chipTitle.startsWith(text + ':'), JSON.stringify(s && { chip: s.chip, where: s.where, title: s.chipTitle }));
  check(`${name}: the anomalies listed are exactly those of the analysis that overlap the bar (${ids.length})${want ? ', ' + want.say : ''}`, !!s && ids.length < 25 && same(listed(s), ids) && (!want || want.test(s)), JSON.stringify(s && { listed: s.rows, want: ids, empty: s.empty }));
}

try {
  const theme = 'dark';
  const { context, page: pg, errors } = await open(theme);
  await clickButton(pg, 'Tools'); await sleep(400); await clickButton(pg, 'Diagnostics'); await sleep(600);

  // ---- bars of a day
  const d = await openHistogram(pg, reports.days);
  check('the Histogram of the 149-day report opens', !!d);
  if (d) {
    const s = await analyze(d);
    check('149 days: the analysis asks for the slider\'s whole days and counts by the day', calls.lastStream && calls.lastStream.start === '2026-06-01T00:00' && calls.lastStream.end === '2026-10-28T23:59' && s.step === 86400 && /1 d per bucket/.test(s.summary), JSON.stringify({ asked: calls.lastStream, step: s.step, summary: s.summary, alert: s.alert }));
    const n = (t) => (s.buckets.find((b) => b.t === t) || {}).n;
    check('149 days: every bar starts at midnight and holds the lines of its day - 48 on a plain day, 42 on the first (the log begins at 03:17), 408 on the day of the burst', s.buckets.length === 150 && s.buckets.every((b) => /T00:00:00$/.test(b.t)) && s.buckets[0].t === '2026-06-01T00:00:00' && n('2026-06-01T00:00:00') === 42 && n('2026-06-02T00:00:00') === 48 && n('2026-08-10T00:00:00') === 408 && n('2026-09-20T00:00:00') === 408, JSON.stringify(s.buckets.slice(0, 3)) + ' ' + n('2026-08-10T00:00:00') + ' of ' + s.buckets.length);
    check('149 days: the anomalies are listed before any click, no tag', s.rows.length >= 4 && !s.chip && !s.where, JSON.stringify({ rows: s.rows.length, chip: s.chip, where: s.where }));
    const a = await clickBar(d, '2026-08-10T00:00:00');
    bar('a bar of a day (2026-08-10, the burst)', s, a, '2026-08-10T00:00:00', '2026-08-10', { say: 'the nfs burst among them, the failed logins of 2026-09-20 not', test: (x) => x.rows.length >= 1 && x.rows.some((r) => /nfs/.test(r.what)) && !x.rows.some((r) => /Failed password/.test(r.what)) && x.rows.every((r) => /^2026-08-10 00:00 - 2026-08-11 00:00$/.test(r.when)) });
    if (a) await shot(pg, d, 'after-fix-day-bar.png');
    const b = await clickBar(d, '2026-09-20T00:00:00');
    bar('another day (2026-09-20, the failed logins)', s, b, '2026-09-20T00:00:00', '2026-09-20', { say: 'the failed logins among them, the nfs burst not', test: (x) => x.rows.some((r) => /Failed password/.test(r.what)) && !x.rows.some((r) => /nfs/.test(r.what)) });
    const q = await clickBar(d, '2026-08-11T00:00:00');
    bar('a quiet day (2026-08-11)', s, q, '2026-08-11T00:00:00', '2026-08-11', { say: 'none, and the table says so with the day', test: (x) => x.rows.length === 0 && !!x.empty && /^No anomaly in 2026-08-11: /.test(x.empty.text) });
    check('a quiet day: the sentence is a table cell over the whole table, on one line - not letter under letter in the first column', !!q && !!q.empty && q.empty.display === 'table-cell' && q.empty.width >= q.empty.table - 4 && q.empty.table > 600 && q.empty.height < 70, JSON.stringify(q && q.empty));
    {
      // the kind filter with the window: the plain sentence, the same cell
      const k = await d.evaluate(() => { const sel = document.getElementById('lh-kind'); sel.value = 'rare'; sel.dispatchEvent(new Event('change')); const c = document.querySelector('#lh-anomalies-body td.ui-match-none'); const out = c ? { text: c.textContent, width: Math.round(c.getBoundingClientRect().width), table: Math.round(document.getElementById('lh-anomalies').getBoundingClientRect().width) } : null; sel.value = ''; sel.dispatchEvent(new Event('change')); return out; });
      check('a quiet day with a kind chosen too: "No anomaly matches these filters.", as wide as the table', !!k && k.text === 'No anomaly matches these filters.' && k.width >= k.table - 4, JSON.stringify(k));
    }
    if (q) await shot(pg, d, 'after-fix-day-bar-quiet.png');
    await d.evaluate(() => document.getElementById('lh-window-chip').click());
    await sleep(300);
    const back = await state(d);
    check('149 days: a click on the tag removes it and every anomaly is listed again', !back.chip && !back.where && same(listed(back), listed(s)), JSON.stringify({ chip: back.chip, rows: back.rows.length, was: s.rows.length }));
  }

  // ---- bars of an hour, of ten minutes, of a minute
  await pg.evaluate(() => { const b = Array.from(document.querySelectorAll('button')).find((el) => /Load different report/.test(el.textContent) && el.offsetParent); if (b) b.click(); });
  await sleep(600);
  const h = await openHistogram(pg, reports.hours);
  check('the Histogram of the ten-day report opens', !!h);
  if (h) {
    let s = await analyze(h);
    check('ten days: counted by the hour, every bar on the hour with its 60 lines (660 in the hour of the burst)', s.step === 3600 && s.buckets.length === 240 && s.buckets.every((b) => /:00:00$/.test(b.t)) && s.buckets[0].n === 60 && (s.buckets.find((b) => b.t === '2026-10-14T10:00:00') || {}).n === 660, JSON.stringify({ step: s.step, n: s.buckets.length, first: s.buckets.slice(0, 2), alert: s.alert }));
    let a = await clickBar(h, '2026-10-14T10:00:00');
    bar('a bar of an hour (2026-10-14 10:00)', s, a, '2026-10-14T10:00:00', '2026-10-14 10:00 - 11:00', { say: 'the nfs burst among them, the failed logins of 2026-10-17 not', test: (x) => x.rows.some((r) => /nfs/.test(r.what)) && !x.rows.some((r) => /Failed password/.test(r.what)) && x.rows.every((r) => r.when === '2026-10-14 10:00 - 11:00') });
    if (a) await shot(pg, h, 'after-fix-hour-bar.png');
    a = await clickBar(h, '2026-10-17T23:00:00');
    bar('the last hour of a day (2026-10-17 23:00)', s, a, '2026-10-17T23:00:00', '2026-10-17 23:00 - 2026-10-18 00:00', { say: 'the failed logins among them', test: (x) => x.rows.some((r) => /Failed password/.test(r.what)) && !x.rows.some((r) => /nfs/.test(r.what)) });
    // a quiet hour: the list is empty and the table says so, readably (the report: "the window shows nothing")
    a = await clickBar(h, '2026-10-15T03:00:00');
    bar('a quiet hour (2026-10-15 03:00)', s, a, '2026-10-15T03:00:00', '2026-10-15 03:00 - 04:00', { say: 'none', test: (x) => x.rows.length === 0 });
    check('a quiet hour: the empty table says "No anomaly in 2026-10-15 03:00 - 04:00: ..." in a table cell as wide as the table, on one line - before, the sentence was a flex box 30 px wide in the first column, cut to "N", "o"', !!a && !!a.empty && /^No anomaly in 2026-10-15 03:00 - 04:00: /.test(a.empty.text) && a.empty.display === 'table-cell' && a.empty.width >= a.empty.table - 4 && a.empty.table > 600 && a.empty.height < 70, JSON.stringify(a && { empty: a.empty, old: a.oldEmpty }));
    if (a) await shot(pg, h, 'after-fix-hour-bar-quiet.png');
    a = await clickBar(h, '2026-10-14T10:00:00');
    check('ten days: a click on another bar moves the tag to it', !!a && a.chip === 'Window: 2026-10-14 10:00 - 11:00×' && a.rows.some((r) => /nfs/.test(r.what)), JSON.stringify(a && { chip: a.chip, rows: titles(a) }));

    // the Date Range: one day
    await setDays(h, 2, 2);
    s = await analyze(h);
    check('the Date Range narrowed to 2026-10-14: that day is asked for and counted in bars of 10 minutes; the tag of the analysis before is gone', calls.lastStream && calls.lastStream.start === '2026-10-14T00:00' && calls.lastStream.end === '2026-10-14T23:59' && s.step === 600 && s.buckets.length === 144 && s.matched === 2040 && !s.chip && !s.where, JSON.stringify({ asked: calls.lastStream, step: s.step, n: s.buckets.length, matched: s.matched, chip: s.chip, alert: s.alert }));
    a = await clickBar(h, '2026-10-14T10:30:00');
    bar('a bar of 10 minutes (10:30)', s, a, '2026-10-14T10:30:00', '2026-10-14 10:30 - 10:40', { say: 'the burst among them', test: (x) => x.rows.some((r) => /^Burst: nfs/.test(r.what)) });

    // From and To on that day
    await type(h, 'range-time-from', '10:07');
    await type(h, 'range-time-to', '11:59');
    s = await analyze(h);
    check('From 10:07, To 11:59: the window is asked for (through 11:59:59) and counted by the minute from 10:07 - the 113 minutes\' lines and the 600 of the burst', calls.lastStream && calls.lastStream.start === '2026-10-14T10:07' && calls.lastStream.end === '2026-10-14T11:59' && s.step === 60 && s.buckets.length === 113 && s.buckets[0].t === '2026-10-14T10:07:00' && s.buckets[s.buckets.length - 1].t === '2026-10-14T11:59:00' && s.matched === 713, JSON.stringify({ asked: calls.lastStream, step: s.step, n: s.buckets.length, first: s.buckets[0], matched: s.matched, alert: s.alert }));
    a = await clickBar(h, '2026-10-14T10:20:00');
    bar('a bar of a minute (10:20)', s, a, '2026-10-14T10:20:00', '2026-10-14 10:20 - 10:21', { say: 'each one\'s own window holds 10:20', test: (x) => x.rows.length >= 1 && x.rows.every((r) => /^2026-10-14 (10:\d\d) - (\d\d:\d\d)$/.test(r.when) && r.when.slice(11, 16) <= '10:20' && r.when.slice(19) > '10:20') });
    if (a) await shot(pg, h, 'after-fix-minute-bar.png');

    // From over several days: the bars stay on the half hours
    await setDays(h, 2, 5);
    await type(h, 'range-time-to', '');
    s = await analyze(h);
    check('From 10:07 on 2026-10-14 to the end of 2026-10-17: bars of 30 minutes on the half hours - the first is 10:00, with the lines from 10:07 only (23, and 300 of the burst)', calls.lastStream && calls.lastStream.start === '2026-10-14T10:07' && calls.lastStream.end === '2026-10-17T23:59' && s.step === 1800 && s.buckets.every((b) => /:[03]0:00$/.test(b.t)) && s.buckets[0].t === '2026-10-14T10:00:00' && s.buckets[0].n === 323 && s.buckets[1].n === 330 && s.buckets[2].n === 30, JSON.stringify({ asked: calls.lastStream, step: s.step, first: s.buckets.slice(0, 3), alert: s.alert }));
    a = await clickBar(h, '2026-10-17T23:30:00');
    bar('a bar of 30 minutes (2026-10-17 23:30)', s, a, '2026-10-17T23:30:00', '2026-10-17 23:30 - 2026-10-18 00:00', { say: 'the failed logins among them', test: (x) => x.rows.some((r) => /Failed password|Error spike/.test(r.what)) && !x.rows.some((r) => /nfs/.test(r.what)) });
    // Get Date Range: whole days again
    await h.evaluate(() => document.getElementById('get-range-btn').click());
    for (let i = 0; i < 80; i++) { const x = await state(h); if (!x.from && !x.to) break; await sleep(250); }
    await sleep(500);
    s = await analyze(h);
    check('Get Date Range empties From and To and the analysis is the ten whole days again, by the hour', !s.from && !s.to && calls.lastStream && calls.lastStream.start === '2026-10-12T00:00' && calls.lastStream.end === '2026-10-21T23:59' && s.step === 3600 && s.buckets.length === 240, JSON.stringify({ asked: calls.lastStream, step: s.step, from: s.from, to: s.to, alert: s.alert }));
  }
  const frameErrs = await pg.evaluate(() => window.__errs || []);
  check('no uncaught error in the app or the frame', !errors.length && !frameErrs.length, JSON.stringify(errors.concat(frameErrs)).slice(0, 600));
  await context.close();
} finally {
  await stop();
}
console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
