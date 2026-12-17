#!/usr/bin/env node
/**
 * The Log Viewer's date range takes a time of day.
 *
 * THE NEED: a load stops at the viewer's row limit (diagLogView.maxRows, 1,000,000) and the date range chose whole
 * days only, so a day with more rows than the limit could not be read around the moment needed.
 *
 * THE CHANGE (tabs/_log_view.html range_picker, diagnostics-ui.js diagLogView.sourceRange, parsers/log_window.py):
 * two fields beside the range button - From and To, a time of day on the range's first and last day, 24-hour
 * hh:mm or hh:mm:ss, the shared ui-input. Empty: the whole day, as before. Both ends are inclusive and a To is
 * read through the end of its last unit (To 14:30: through 14:30:59). The times are the clock the logs state: no
 * zone is applied. A cross-link's window (from / to, the end exclusive) lands in the fields; the row-limit alert
 * ("Limit Reached") names them.
 *
 * Static: the fields are the shared component on the tokens, the window and the alert are as described.
 * Browser (the app in Vite, playwright-core, the planted mock sosreport with a journal of one line every 10 seconds
 * over Oct 9 - Oct 12, the viewer's stream and date range answered by the real routes), dark and light:
 *   - the fields are there, empty, look like the page's other fields, and Tab goes From, To, the range button;
 *   - no times: the whole days are read, the last seconds of the last day included;
 *   - 14:00 to 14:30 on one day: the 186 rows of the window and no other; seconds; Enter loads;
 *   - a time that is none, and a To before its From, are said under the range and Load Logs reads nothing;
 *   - the limit reached inside a window: "Limit Reached", the text names the From and To times;
 *   - a cross-link with a window fills the fields and loads the window;
 *   - Get Date Range is whole days again;
 *   - every source of the report selected (13: journals, secure and maillog without a year, dnf, rhsm, an app log,
 *     the audit log, httpd and nginx access logs), Oct 10 - Oct 12 with From 10:00 and To 11:00: no row the page
 *     receives or lists is before the From or after the To. The fixture's secure is not in time order, and the
 *     journal reader's byte range (a binary search) let its rows of 14:25 through - the To "did not work".
 *
 *   node tests/log-viewer-time-range-frame.test.mjs    env: SMOKE_PORT, TIMERANGE_OUT (screenshots), SKIP_BROWSER_TESTS=1 (static only)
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
const GROUP = 'Log Collection';
const STEP = 10;                              // one line every 10 seconds
const LINES = 3.5 * 86400 / STEP;             // Oct 9 00:00:00 - Oct 12 11:59:50
const LIMIT = 50;

// ---------------------------------------------------------------------------
// Static
// ---------------------------------------------------------------------------
{
  const ui = read('backend/static/diagnostics-ui.js');
  const tpl = read('backend/templates/tabs/_log_view.html');
  const css = read('backend/static/styles.css');
  const picker = tpl.slice(tpl.indexOf('{% macro range_picker('), tpl.indexOf('{% macro source_picker('));
  const field = (id) => (picker.match(new RegExp(`<input[^>]*id="${id}"[^>]*>`)) || [''])[0];
  check('_log_view.html: the range picker (shared by the Log Viewer and the Histogram) has the From and To time fields - text fields of the shared kind (ui-input), labelled, described by the error note',
    [field('range-time-from'), field('range-time-to')].every((f) => /type="text"/.test(f) && /class="ui-input/.test(f) && /aria-label="(From|To) time/.test(f) && /aria-describedby="range-time-error"/.test(f) && !/style=/.test(f))
    && /<p id="range-time-error" class="ui-note ui-note-bad[^"]*" role="alert" hidden>/.test(picker), field('range-time-from'));
  const rules = css.split('\n').filter((l) => /\.lv-time|\.lv-range-error|\.lv-range-controls|aria-invalid/.test(l));
  check('styles.css: the fields\' layout and the invalid state are rules on the theme tokens - no colour of their own', rules.length >= 5 && rules.every((l) => !/#[0-9a-fA-F]{3,8}\b|rgba?\(/.test(l)) && rules.some((l) => /aria-invalid="true"\][^{]*\{ border-color: var\(--chart-bad\) !important/.test(l)), rules.join('\n'));
  const win = ui.slice(ui.indexOf('  function window_() {'), ui.indexOf('  function setWindow(from, to) {'));
  check('diagnostics-ui.js: the window is the slider\'s days with the fields\' times (00:00 / 23:59 when empty), a time that is none or a To before its From is `invalid`',
    /from \|\| '00:00'/.test(win) && /to \|\| '23:59'/.test(win) && /invalid/.test(win) && /timeOf\(timeFrom\)/.test(win), win.slice(0, 300));
  const load = ui.slice(ui.indexOf('  async function loadLogs() {'), ui.indexOf('  function abortLoading() {'));
  check('diagnostics-ui.js: Load Logs reads nothing for a window that is not valid; the row limit\'s alert is "Limit Reached" and names the From and To times',
    /if \(range\.invalid\) \{\s*showAlert\('Time Range Not Valid'/.test(load) && /showAlert\('Limit Reached'/.test(load) && /Narrow the date range or set the From and To times/.test(load) && !/Not Everything Is Loaded/.test(ui));
  check('the search guide (the "?") names the time range', /<dt>Time range<\/dt>/.test(tpl) && /From and To fields beside the Date Range/.test(tpl));
  const rule = read('backend/parsers/log_window.py');
  check('parsers/log_window.py states the rule (both ends inclusive, a To through its last unit) and the time zone (none: the clock the logs state)', /THE RULE/.test(rule) && /THE TIME ZONE/.test(rule) && /not converted/.test(rule));
}
if (process.env.SKIP_BROWSER_TESTS) { console.log(failed ? `\n${failed} check(s) failed` : '\nAll static checks passed (browser part skipped)'); process.exit(failed ? 1 : 0); }
let pw; try { pw = req('playwright-core'); } catch { console.log('SKIP: playwright-core is not installed'); process.exit(failed ? 1 : 0); }
const PYTHON = path.join(REPO, 'backend', 'venv', 'bin', 'python');
if (!fs.existsSync(PYTHON)) { console.log('SKIP: backend/venv missing - cannot render the tabs'); process.exit(failed ? 1 : 0); }

// ---------------------------------------------------------------------------
// The fixture: the planted mock sosreport, its journal replaced by one made-up line every 10 seconds, Oct 9 - Oct 12
// ---------------------------------------------------------------------------
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'log-viewer-time-range-'));
const gen = spawnSync(PYTHON, [path.join(REPO, 'tests', 'fixtures', 'diagnostics-mock', 'generate.py'), '--out', work, '--no-archives'], { encoding: 'utf8' });
if (gen.status !== 0) { console.log('SKIP: could not build the synthetic diagnostics fixtures: ' + (gen.stderr || '').slice(0, 200)); process.exit(failed ? 1 : 0); }
const NAME = 'sosreport-web-01-2026-10-13-abcdef';
const FULL = path.join(work, NAME);
{
  const t0 = Date.UTC(2026, 9, 9, 0, 0, 0), pad = (n) => String(n).padStart(2, '0');
  const buf = [];
  for (let i = 0; i < LINES; i++) {
    const d = new Date(t0 + i * STEP * 1000);
    buf.push(`Oct ${String(d.getUTCDate()).padStart(2, ' ')} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())} web-01 svc${i % 40}[${1000 + (i % 500)}]: request ${i} handled for client 192.0.2.${i % 250} in ${i % 977} ms`);
  }
  fs.writeFileSync(path.join(FULL, 'sos_commands', 'logs', 'journalctl_' + '--no' + '-pager'), buf.join('\n') + '\n');
}
const KEYS = ['log_collection', 'log_viewer'];
const out = path.join(work, 'html');
const ren = spawnSync(PYTHON, [path.join(REPO, 'tests', 'helpers', 'diagnostics-render.py'), '--out', out, '--fixture', FULL, '--tabs', ...KEYS], { encoding: 'utf8' });
check('the Log Viewer renders through Flask over the mock sosreport', ren.status === 0, (ren.stderr || '').slice(-400));
if (ren.status !== 0) { console.log(`\n${failed} check(s) failed`); process.exit(1); }
const full = { html: Object.fromEntries(KEYS.map((k) => [k, fs.readFileSync(path.join(out, `${k}.html`), 'utf8')])), tabs: JSON.parse(fs.readFileSync(path.join(out, 'tabs.json'), 'utf8')) };

const PORT = Number(process.env.SMOKE_PORT || 5413);
const OUT = process.env.TIMERANGE_OUT || '';   // screenshots when set
if (OUT) fs.mkdirSync(OUT, { recursive: true });
const api = await startDiagnosticsApi(PYTHON, REPO);
if (!api) { console.log('SKIP: the diagnostics API helper did not start'); process.exit(failed ? 1 : 0); }
const vite = spawn(process.execPath, [path.join(REPO, 'node_modules', 'vite', 'bin', 'vite.js'), '--port', String(PORT), '--strictPort'], { cwd: REPO, stdio: 'ignore' });
const BASE = `http://localhost:${PORT}`;
let browser;
const stop = async () => { try { if (browser) await browser.close(); } catch { /* gone */ } try { vite.kill('SIGTERM'); } catch { /* gone */ } api.stop(); try { fs.rmSync(work, { recursive: true, force: true }); } catch { /* left for the OS */ } };
let ready = false;
for (let i = 0; i < 240 && !ready; i++) { try { ready = (await fetch(BASE + '/')).ok; } catch { await sleep(250); } }
if (!ready) { await stop(); console.log('SKIP: Vite did not start'); process.exit(failed ? 1 : 0); }
try { browser = await pw.chromium.launch(); } catch (e) { await stop(); console.log('SKIP: no Chromium for playwright-core: ' + e.message.slice(0, 100)); process.exit(failed ? 1 : 0); }

// the viewer's stream, answered by the real route: the whole event stream, as the backend sends it
const asked = [];   // the bodies of the stream's requests, in order
const sent = [];    // timestamp_obj of every row the stream sent since it was last emptied
const stream = async (r) => {
  let body = {}; try { body = r.request().postDataJSON() || {}; } catch { /* no body */ }
  asked.push(body);
  try {
    const res = await fetch(`http://127.0.0.1:${api.port}/parse_log_viewer_stream`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const text = await res.text();
    // (the rows the page is sent: their times, for the checks that none is outside the window)
    for (const line of text.split('\n')) { if (!line.startsWith('data: ')) continue; try { for (const e of JSON.parse(line.slice(6)).entries || []) sent.push(String(e.timestamp_obj || '')); } catch { /* not a chunk */ } }
    await r.fulfill({ status: res.status, contentType: res.headers.get('content-type') || 'text/event-stream', body: text });
  } catch (e) { await r.fulfill({ status: 502, json: { error: String(e && e.message || e).slice(0, 200) } }).catch(() => {}); }
};

async function open(theme, fixture, pages) {
  const context = await browser.newContext({ viewport: { width: 1360, height: 900 }, reducedMotion: 'reduce', colorScheme: theme });
  await context.addInitScript(({ theme, dir }) => {
    try { localStorage.setItem('whatsNewLastSeen', '99.0.0'); localStorage.setItem('app-theme', JSON.stringify(theme)); localStorage.setItem('diagnosticsReportsDirectory', dir); localStorage.removeItem('diagnostics-page-session'); } catch { /* storage off */ }
  }, { theme, dir: path.dirname(fixture) });
  await context.route('**/api/**', (r) => r.fulfill({ status: 404, json: { error: 'no backend in this test' } }));
  await context.route('**/api/settings', (r) => r.fulfill({ json: { values: {}, secrets: {}, revision: 1, revisions: {} } }));
  await context.route('**/api/version', (r) => r.fulfill({ json: { app: '3.3.6', protocol: 2 } }));
  await context.route('**/api/capabilities', (r) => r.fulfill({ json: { auth: { mode: 'app-token' }, capabilities: { settings: true } } }));
  await context.route('**/socket.io/**', (r) => r.abort());
  await context.route('http://localhost:8080/**', (r) => r.fulfill({ status: 404, json: { error: 'not faked' } }));
  await context.route('http://localhost:8080/health', (r) => r.fulfill({ json: { status: 'ok' } }));
  await context.route('http://localhost:8080/list_reports', (r) => r.fulfill({ json: { reports: [{ name: NAME, path: fixture, type: 'sosreport', modified: 1760000000 }] } }));
  await context.route('http://localhost:8080/get_tabs', (r) => r.fulfill({ json: { tabs: pages.tabs, report_type: 'sosreport', directory: fixture } }));
  await context.route('http://localhost:8080/get_tab_data', (r) => r.fulfill({ json: {} }));
  await context.route('http://localhost:8080/static/styles.css', (r) => r.fulfill({ status: 200, contentType: 'text/css', body: read('backend/static/styles.css') }));
  await context.route('http://localhost:8080/load_tab', async (r) => { let body = {}; try { body = r.request().postDataJSON() || {}; } catch { /* no body */ } const key = body.sub_tab || body.tab; r.fulfill({ json: { html: pages.html[key] || `<div class="panel rounded-lg shadow-sm"><p>${key} (not rendered)</p></div>` } }); });
  await context.route('http://localhost:8080/get_log_date_range', api.route);
  await context.route('http://localhost:8080/parse_log_viewer_stream', stream);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e.message)));
  await page.goto(BASE + '/', { waitUntil: 'load' }); await page.waitForTimeout(2000);
  for (let i = 0; i < 6; i++) { const b = page.getByRole('button', { name: /^Got it!$/ }); if (await b.count()) { await b.first().click().catch(() => {}); break; } await sleep(300); }
  await page.addStyleTag({ content: '*, *::before, *::after { transition: none !important; animation: none !important; caret-color: transparent !important; }' });
  await page.evaluate((t) => { document.documentElement.classList.toggle('dark', t === 'dark'); }, theme);
  await clickButton(page, 'Tools'); await sleep(400); await clickButton(page, 'Diagnostics'); await sleep(600);
  const opened = await page.waitForFunction((name) => { const b = Array.from(document.querySelectorAll('button')).find((el) => el.textContent.includes(name) && el.offsetParent); if (!b) return false; b.click(); return true; }, NAME, { timeout: 20000 }).then(() => true).catch(() => false);
  await page.waitForFunction(() => document.querySelectorAll('div.cursor-pointer span').length > 3, null, { timeout: 20000 }).catch(() => {});
  await sleep(400);
  return { context, page, errors, opened };
}
const clickButton = (page, label) => page.evaluate((label) => { const b = Array.from(document.querySelectorAll('button')).find((el) => el.textContent.trim() === label && el.offsetParent); if (!b) return false; b.click(); return true; }, label);
const clickSidebar = (page, label, after) => page.evaluate(({ label, after }) => { const all = Array.from(document.querySelectorAll('div.cursor-pointer span')); const from = after ? all.findIndex((el) => el.textContent.trim() === after) + 1 : 0; const s = all.slice(from).find((el) => el.textContent.trim() === label); if (!s) return false; s.closest('div.cursor-pointer').click(); return true; }, { label, after });
const expandGroup = (page, label) => page.evaluate((label) => { const span = Array.from(document.querySelectorAll('div.cursor-pointer span')).find((el) => el.textContent.trim() === label); const row = span && span.closest('div.cursor-pointer').parentElement; const btn = row && row.querySelector('button[title="Expand"]'); if (btn) { btn.click(); return 'expanded'; } return 'open'; }, label);
async function frameFor(page, key) {
  for (let i = 0; i < 80; i++) {
    const h = await page.$(`iframe[title="Diagnostics content"][data-tab="${key}"]`);
    if (h) { const f = await h.contentFrame(); if (f) { try { if (await f.evaluate(() => document.readyState === 'complete' && !!document.querySelector('#diagnostics-content'))) return f; } catch { /* navigating */ } } }
    await sleep(250);
  }
  return null;
}
async function openTab(page, label, key) {
  await expandGroup(page, GROUP); await sleep(200); await clickSidebar(page, label, GROUP);
  const frame = await frameFor(page, key);
  if (frame) await sleep(900);
  return frame;
}
// the Log Viewer as the user reads it
const viewer = (frame) => frame.evaluate(() => {
  const t = (id) => (document.getElementById(id) || {}).textContent || '';
  const rows = Array.from(document.querySelectorAll('#log-table-body tr'));
  const note = document.getElementById('log-link-note');
  return {
    checked: Array.from(document.querySelectorAll('.log-file-checkbox:checked')).map((c) => c.getAttribute('data-name')),
    display: t('log-file-selection-display').trim(), search: (document.getElementById('log-search') || {}).value, loaded: t('loaded-count').trim(), loadLabel: t('load-logs-btn').trim(),
    alert: t('alert-modal-title').trim(), alertText: t('alert-modal-message').trim(),
    rows: rows.length, messages: rows.slice(0, 200).map((r) => r.cells[r.cells.length - 1].textContent.trim().slice(0, 160)),
    from: (document.getElementById('range-time-from') || {}).value, to: (document.getElementById('range-time-to') || {}).value,
    timeError: (() => { const e = document.getElementById('range-time-error'); return e && !e.hidden ? e.textContent : ''; })(),
    invalid: ['range-time-from', 'range-time-to'].filter((id) => (document.getElementById(id) || { getAttribute: () => null }).getAttribute('aria-invalid') === 'true'),
    stamps: rows.map((r) => r.cells[0].textContent.trim()),
    rangeNote: (() => { const e = document.getElementById('date-range-note'); return e && !e.hidden ? e.textContent : ''; })(),
    labels: [(document.getElementById('date-start-label') || {}).textContent, (document.getElementById('date-end-label') || {}).textContent],
    note: note && !note.hidden ? note.textContent : '', noteColor: note ? getComputedStyle(note).color : '', modal: !(document.getElementById('alert-modal') || { classList: { contains: () => true } }).classList.contains('hidden'),
  };
});
const waitLoaded = async (frame) => { for (let i = 0; i < 120; i++) { const s = await viewer(frame); if (/^Loaded [\d,]+ entries$/.test(s.loaded) && s.loadLabel === 'Load Logs') return s; await sleep(250); } return viewer(frame); };
const shot = async (page, name) => { if (OUT) await page.screenshot({ path: path.join(OUT, name), fullPage: false }); };
const waitFor = async (fn, ms = 120000, step = 200) => { const end = Date.now() + ms; let last; while (Date.now() < end) { last = await fn(); if (last) return last; await sleep(step); } return last; };
// the load is over: the button is Load Logs again and the count is a final one (no "…", no "N / total")
const ended = (frame, ms) => waitFor(async () => { const s = await viewer(frame); return s.loadLabel === 'Load Logs' && /^Loaded (the first )?[\d,]+ entries( \(the limit\)| \(aborted\))?$/.test(s.loaded) ? s : null; }, ms);
const closeAlert = (frame) => frame.evaluate(() => { const b = document.getElementById('alert-modal-ok'); if (b) b.click(); });
// the frame is a page: its document answers, the viewer is in it, and the parent gives it room
const alive = async (page, frame) => {
  const inside = await Promise.race([frame.evaluate(() => !!document.getElementById('log-view') && document.body.scrollHeight), sleep(10000).then(() => 0)]).catch(() => 0);
  const box = await page.evaluate(() => { const f = document.querySelector('iframe[title="Diagnostics content"][data-tab="log_viewer"]'); return f ? Math.round(f.getBoundingClientRect().height) : 0; });
  return { inside, box, ok: inside > 200 && box > 200 };
};

// a time typed into a field as a user does: the text, then Tab (the field's change)
const type = async (frame, id, text) => { await frame.fill('#' + id, text); await frame.press('#' + id, 'Tab'); };
const setDays = (frame, a, b) => frame.evaluate(({ a, b }) => {
  const s = document.getElementById('date-slider-start'), e = document.getElementById('date-slider-end');
  s.value = Math.min(a, Number(e.value)); s.dispatchEvent(new Event('input', { bubbles: true }));
  e.value = b; e.dispatchEvent(new Event('input', { bubbles: true }));
  s.value = a; s.dispatchEvent(new Event('input', { bubbles: true }));
}, { a, b });
const pageRows = (frame, n) => frame.evaluate((n) => { const s = document.getElementById('page-size'); s.value = String(n); s.dispatchEvent(new Event('change', { bubbles: true })); }, n);
const loadNow = async (frame) => { asked.length = 0; await frame.evaluate(() => document.getElementById('load-logs-btn').click()); return ended(frame); };
const last = () => asked[asked.length - 1] || {};
const N = (n) => n.toLocaleString('en-US');

try {
  for (const theme of ['dark', 'light']) {
    const { context, page, errors, opened } = await open(theme, FULL, full);
    check(`${theme}: the mock sosreport opens in the Diagnostics page`, opened);
    const v = await openTab(page, 'Log Viewer', 'log_viewer');
    check(`${theme}: the Log Viewer opens with the journal selected`, !!v && (await viewer(v)).checked.join() === 'journalctl (system)', v ? JSON.stringify((await viewer(v)).checked) : 'no frame');
    if (!v) { await context.close(); continue; }

    // ---- the fields
    const look = await v.evaluate(() => {
      const css = (el) => { const c = getComputedStyle(el); return [c.borderTopColor, c.backgroundColor, c.color, c.borderTopLeftRadius, c.height, c.borderTopWidth].join(' | '); };
      const f = document.getElementById('range-time-from'), t = document.getElementById('range-time-to'), s = document.getElementById('log-search');
      const box = (el) => { const r = el.getBoundingClientRect(); return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) }; };
      return { from: f && css(f), to: t && css(t), search: s && css(s), values: [f && f.value, t && t.value], placeholders: [f && f.placeholder, t && t.placeholder],
        labels: Array.from(document.querySelectorAll('.lv-time')).map((l) => l.textContent.trim()), boxes: [f && box(f), t && box(t), box(document.getElementById('single-date-button'))], width: document.documentElement.clientWidth };
    });
    check(`${theme}: From and To are beside the range button, empty, with 00:00 and 23:59 as what an empty field means`,
      look.values.join() === ',' && look.placeholders.join() === '00:00,23:59' && look.labels.join() === 'From,To' && look.boxes[0].w > 60 && look.boxes[0].x < look.boxes[1].x && look.boxes[1].x < look.boxes[2].x && look.boxes[2].x + look.boxes[2].w <= look.width, JSON.stringify(look));
    check(`${theme}: they are the page's field: the border, the background, the text colour, the radius and the height of the search field`, !!look.from && look.from === look.search && look.to === look.search, JSON.stringify(look));
    await v.focus('#range-time-from'); await v.press('#range-time-from', 'Tab');
    const second = await v.evaluate(() => document.activeElement && document.activeElement.id);
    await v.press('#range-time-to', 'Tab');
    const third = await v.evaluate(() => document.activeElement && document.activeElement.id);
    check(`${theme}: Tab goes from From to To to the range button`, second === 'range-time-to' && third === 'single-date-button', `${second}, ${third}`);
    await shot(page, `timerange-empty-${theme}.png`);

    // ---- no times: whole days
    let s = await loadNow(v);
    check(`${theme}: no times: the whole range is read (${s && s.loaded}), asked as 00:00 of the first day to 23:59 of the last`, !!s && s.loaded === `Loaded ${N(LINES)} entries` && last().start_date === '2026-10-09T00:00' && last().end_date === '2026-10-12T23:59' && !s.modal, JSON.stringify({ loaded: s && s.loaded, asked: last() }));
    await setDays(v, 0, 0);
    s = await loadNow(v);
    check(`${theme}: one day, no times: the day whole - its 8,640 lines, the last at 23:59:50 (the day's last seconds are read)`, !!s && s.loaded === `Loaded ${N(8640)} entries` && last().start_date === '2026-10-09T00:00' && last().end_date === '2026-10-09T23:59', JSON.stringify({ loaded: s && s.loaded, asked: last() }));

    // ---- 14:00 to 14:30 on Oct 10
    await setDays(v, 1, 1);
    await type(v, 'range-time-from', '14:00');
    await type(v, 'range-time-to', '14:30');
    await pageRows(v, 500);
    s = await loadNow(v);
    check(`${theme}: Oct 10, From 14:00 To 14:30: asked as 2026-10-10T14:00 to 2026-10-10T14:30`, last().start_date === '2026-10-10T14:00' && last().end_date === '2026-10-10T14:30' && s.labels.join() === '2026-10-10,2026-10-10', JSON.stringify({ asked: last(), labels: s && s.labels }));
    check(`${theme}: the rows are the window's and no other: 186 rows, 14:00:00 through 14:30:50 (${s && s.loaded})`,
      !!s && s.loaded === 'Loaded 186 entries' && s.rows === 186 && s.stamps.every((t) => /^Oct 10 14:(?:[0-2]\d|30):\d\d$/.test(t)) && s.stamps[0] === 'Oct 10 14:00:00' && s.stamps[185] === 'Oct 10 14:30:50' && !s.modal && !s.timeError,
      JSON.stringify(s && { loaded: s.loaded, rows: s.rows, first: s.stamps[0], last: s.stamps[s.stamps.length - 1], error: s.timeError }));
    await shot(page, `timerange-window-${theme}.png`);

    // ---- seconds, and Enter loads
    await v.fill('#range-time-from', '14:00:10');
    await v.fill('#range-time-to', '14:00:40');
    asked.length = 0;
    await v.press('#range-time-to', 'Enter');
    await waitFor(async () => asked.length > 0, 10000, 50);
    s = await ended(v);
    check(`${theme}: seconds, and Enter in the field loads: 14:00:10 to 14:00:40 is the four rows at :10 :20 :30 :40`, !!s && last().start_date === '2026-10-10T14:00:10' && last().end_date === '2026-10-10T14:00:40' && s.stamps.join() === 'Oct 10 14:00:10,Oct 10 14:00:20,Oct 10 14:00:30,Oct 10 14:00:40',
      JSON.stringify({ asked: last(), stamps: s && s.stamps }));
    await type(v, 'range-time-from', '9:05');
    s = await viewer(v);
    check(`${theme}: a time typed short is put in its form (9:05 becomes 09:05)`, s.from === '09:05' && !s.timeError, JSON.stringify({ from: s.from, error: s.timeError }));

    // ---- what is not a window is said, and nothing is read
    await type(v, 'range-time-from', '25:00');
    s = await viewer(v);
    check(`${theme}: 25:00 is no time of day: said under the range, the field marked`, /From time is not a time of day/.test(s.timeError) && s.invalid.join() === 'range-time-from', JSON.stringify({ error: s.timeError, invalid: s.invalid }));
    await sleep(500);   // (the field's border changes over 0.15 s)
    const markColor = await v.evaluate(() => { const probe = document.createElement('i'); probe.style.color = 'var(--chart-bad)'; document.getElementById('diagnostics-content').appendChild(probe); const want = getComputedStyle(probe).color; probe.remove(); return [getComputedStyle(document.getElementById('range-time-from')).borderTopColor, want]; });
    check(`${theme}: the marked field's border is the theme's bad role`, markColor[0] === markColor[1], markColor.join(' vs '));
    await shot(page, `timerange-invalid-${theme}.png`);
    asked.length = 0;
    await v.evaluate(() => document.getElementById('load-logs-btn').click());
    await sleep(600);
    s = await viewer(v);
    check(`${theme}: Load Logs with it reads nothing and says why ("${s.alert}")`, asked.length === 0 && s.modal && s.alert === 'Time Range Not Valid' && /hh:mm or hh:mm:ss/.test(s.alertText) && s.loadLabel === 'Load Logs', JSON.stringify({ asked: asked.length, alert: s.alert, text: s.alertText }));
    await closeAlert(v);
    await type(v, 'range-time-from', '15:00');
    await type(v, 'range-time-to', '14:00');
    s = await viewer(v);
    check(`${theme}: a To before its From on the same day is said, both fields marked`, /To time \(14:00\) is before the From time \(15:00\)/.test(s.timeError) && s.invalid.length === 2, JSON.stringify({ error: s.timeError, invalid: s.invalid }));
    await setDays(v, 1, 2);
    s = await viewer(v);
    asked.length = 0;
    await v.evaluate(() => document.getElementById('load-logs-btn').click());
    s = await ended(v);
    check(`${theme}: over two days the same times are a window (Oct 10 15:00 to Oct 11 14:00): read, the error gone (${s && s.loaded})`, !!s && !s.timeError && !s.modal && last().start_date === '2026-10-10T15:00' && last().end_date === '2026-10-11T14:00' && s.loaded === `Loaded ${N(23 * 360 + 6)} entries`, JSON.stringify({ loaded: s && s.loaded, asked: last(), error: s && s.timeError, alert: s && s.alert }));

    // ---- the limit inside a window
    await setDays(v, 1, 1);
    await type(v, 'range-time-from', '14:00');
    await type(v, 'range-time-to', '14:30');
    await v.evaluate((n) => { window.diagLogView.maxRows = n; }, LIMIT);
    s = await loadNow(v);
    check(`${theme}: the limit (${LIMIT}) reached: "${s && s.alert}", the text says to narrow the date range or set the From and To times`,
      !!s && s.loaded === `Loaded the first ${LIMIT} entries (the limit)` && s.modal && s.alert === 'Limit Reached' && s.alertText.includes(`at most ${LIMIT} entries`) && /Narrow the date range or set the From and To times beside it \(for example 14:00 to 14:30\)/.test(s.alertText) && /search/.test(s.alertText),
      JSON.stringify(s && { loaded: s.loaded, modal: s.modal, alert: s.alert, text: s.alertText }));
    await shot(page, `timerange-limit-${theme}.png`);
    await closeAlert(v);
    await v.evaluate(() => { window.diagLogView.maxRows = 1000000; });

    // ---- a cross-link's window (the end exclusive) lands in the fields
    asked.length = 0;
    await v.evaluate(() => window.diagLogView.applyQuery('sources=' + encodeURIComponent('journalctl (system)') + '&from=2026-10-11T09:00&to=2026-10-11T09:20&q=' + encodeURIComponent('handled')));
    await waitFor(async () => asked.length > 0, 20000, 100);
    s = await ended(v);
    check(`${theme}: a link with from=09:00 and to=09:20 (exclusive): From 09:00, To 09:19, the day on the slider, the note names the window`,
      !!s && s.from === '09:00' && s.to === '09:19' && s.labels.join() === '2026-10-11,2026-10-11' && /Window 2026-10-11 09:00 - 09:20, from a link/.test(s.rangeNote) && /Clear them to read whole days/.test(s.rangeNote), JSON.stringify(s && { from: s.from, to: s.to, labels: s.labels, note: s.rangeNote }));
    check(`${theme}: ...and its rows are 09:00:00 through 09:19:50, nothing of 09:20 (${s && s.loaded})`, !!s && last().start_date === '2026-10-11T09:00' && last().end_date === '2026-10-11T09:19' && s.loaded === 'Loaded 120 entries' && s.stamps[0] === 'Oct 11 09:00:00' && s.stamps[s.stamps.length - 1] === 'Oct 11 09:19:50',
      JSON.stringify({ asked: last(), loaded: s && s.loaded, first: s && s.stamps[0], last: s && s.stamps[s.stamps.length - 1] }));
    await type(v, 'range-time-to', '09:30');
    s = await viewer(v);
    check(`${theme}: a time changed by hand: the link's note goes`, !s.rangeNote, s.rangeNote);

    // ---- Get Date Range: whole days again
    await v.evaluate(() => document.getElementById('get-range-btn').click());
    s = await waitFor(async () => { const x = await viewer(v); return x.from === '' && x.to === '' && x.labels.join() === '2026-10-09,2026-10-12' ? x : null; }, 20000);
    check(`${theme}: Get Date Range reads the whole range again: the times are empty`, !!s, JSON.stringify(await viewer(v)).slice(0, 300));
    await v.evaluate(() => { const f = document.getElementById('log-search'); f.value = ''; f.dispatchEvent(new Event('input', { bubbles: true })); });
    s = await loadNow(v);
    check(`${theme}: ...and Load Logs reads every line (${s && s.loaded})`, !!s && s.loaded === `Loaded ${N(LINES)} entries` && last().start_date === '2026-10-09T00:00' && last().end_date === '2026-10-12T23:59', JSON.stringify({ loaded: s && s.loaded, asked: last() }));

    // ---- every source of the report, a window over three days: no row outside it
    await v.evaluate(() => document.getElementById('select-all-logs').click());
    await setDays(v, 1, 3);
    await type(v, 'range-time-from', '10:00');
    await type(v, 'range-time-to', '11:00');
    sent.length = 0;
    s = await loadNow(v);
    const body = last();
    const lo = '2026-10-10T10:00:00', hi = '2026-10-12T11:00:59.999999';
    const early = sent.filter((t) => !t || t < lo), late = sent.filter((t) => !t || t > hi);
    const kinds = (body.log_paths || []).map((x) => x.slice(FULL.length + 1));
    check(`${theme}: all ${s.checked.length} sources selected (the journals, secure, maillog, dnf, rhsm, the app log, the audit log, the access logs) and asked for Oct 10 10:00 to Oct 12 11:00`,
      s.checked.length >= 13 && kinds.length === s.checked.length && ['var/log/secure', 'var/log/maillog', 'var/log/audit/audit.log', 'var/log/httpd/access_log', 'var/log/nginx/access.log', 'var/log/dnf.log', 'var/log/rhsm/rhsm.log'].every((k) => kinds.includes(k))
      && body.start_date === '2026-10-10T10:00' && body.end_date === '2026-10-12T11:00', JSON.stringify({ checked: s.checked, start: body.start_date, end: body.end_date }));
    check(`${theme}: of the ${N(sent.length)} rows the page is sent none is after the To (Oct 12 11:00, read through 11:00:59)`, sent.length > 17000 && late.length === 0, `${late.length} late: ${late.slice(0, 5).join(', ')}`);
    check(`${theme}: ... and none is before the From (Oct 10 10:00)`, sent.length > 17000 && early.length === 0, `${early.length} early: ${early.slice(0, 5).join(', ')}`);
    // From and To are the two ends of the whole range (the first day's From to the last day's To), not a window
    // repeated on each day: the afternoon of the day between is read
    const has = (prefix) => sent.some((t) => t.startsWith(prefix));
    check(`${theme}: the times are the ends of the whole range, not a window on each day: Oct 11 15:00 is in, Oct 10 09:59 and Oct 12 14:25 are not`,
      has('2026-10-11T15:00:00') && has('2026-10-10T10:00:00') && has('2026-10-12T11:00:50') && !has('2026-10-10T09:59') && !has('2026-10-12T14:25') && !has('2026-10-12T11:01'),
      JSON.stringify({ oct11_1500: has('2026-10-11T15:00:00'), oct10_0959: has('2026-10-10T09:59'), oct12_1425: has('2026-10-12T14:25') }));
    check(`${theme}: the viewer loaded those rows, all of them (${s.loaded})`, s.loaded === `Loaded ${N(sent.length)} entries` && !s.modal, JSON.stringify({ loaded: s.loaded, alert: s.alert }));
    // the table, oldest first (as it opens) and newest first: its first and last rows are inside the window
    const stamp = (t) => { const m = /^Oct (\d+) (\d\d:\d\d:\d\d)/.exec(t || ''); return m ? `2026-10-${m[1].padStart(2, '0')}T${m[2]}` : ''; };
    const oldest = s.stamps.map(stamp);
    let newest = oldest;
    for (let i = 0; i < 2 && newest[0] === oldest[0]; i++) {   // (the first click on the header may sort oldest first again)
      await v.evaluate(() => document.querySelector('#log-view th[onclick="sortTable(0)"]').click());
      await sleep(600);
      newest = (await viewer(v)).stamps.map(stamp);
    }
    check(`${theme}: the table's oldest rows start at the From (${oldest[0]}) and its newest rows end at the To (${newest[0]}): no listed row is outside the window`,
      oldest.length > 0 && newest.length > 0 && oldest.concat(newest).every((t) => t && t >= lo && t <= hi) && oldest[0] < newest[0] && newest[0] >= '2026-10-12T11:00:00', JSON.stringify({ oldest: oldest.slice(0, 3), newest: newest.slice(0, 3) }));
    // the rows of secure (not in time order in the report) among them: the search narrows to sshd, the newest first
    await v.evaluate(() => { const f = document.getElementById('log-search'); f.value = 'sshd'; f.dispatchEvent(new Event('input', { bubbles: true })); });
    await sleep(900);
    const sshd = (await viewer(v)).stamps.map(stamp);
    check(`${theme}: the sshd rows (var/log/secure, whose parts are not in time order) are inside the window too (first ${sshd[0]})`, sshd.length > 0 && sshd.every((t) => t && t >= lo && t <= hi), JSON.stringify(sshd.slice(0, 5)));
    check(`${theme}: no page error`, errors.length === 0, errors.join(' | '));
    await context.close();
  }
} finally {
  await stop();
}
console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
