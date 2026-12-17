#!/usr/bin/env node
/**
 * Load Logs over a large journal: the Log Viewer stays a page.
 *
 * THE BUG: in Diagnostics, Load Logs sometimes turned the Log Viewer's place in the page into a blank grey area
 * while it was loading. The rows of a load live in the viewer's frame, and nothing bounded what a load cost it:
 *   - every chunk of 5,000 rows that arrived filtered, counted and charted ALL the rows loaded so far and drew the
 *     table again, so a journal of some million lines froze the frame for minutes (the work grows with the square
 *     of the rows) while the chunks still to be read queued up in it;
 *   - a selection was read whole, however many rows it held: the frame's memory grew until its process was ended,
 *     and a frame without a process is drawn as an empty grey box.
 *
 * THE FIX (backend/static/diagnostics-ui.js, the shared viewer): while rows arrive the viewer shows them again at
 * most every 250 ms (never for longer than a fifth of the time), once more when the load ends; and a load stops at
 * diagLogView.maxRows rows (1,000,000), keeps them, stops the read and says so - a narrower range, a level or a
 * search (applied while the files are read) reaches the rest.
 *
 * Static: the per-chunk callback no longer runs the filters itself; the limit is there.
 * Browser (the app in Vite, playwright-core, the planted mock sosreport with a journal of 120,000 lines - large
 * enough for the parallel read -, the viewer's stream answered by the real route), dark and light:
 *   - a whole load: every row arrives, the table is drawn far fewer times than chunks arrived, the frame answers
 *     while the load runs, no alert, no page error;
 *   - with the limit at 50,000: the load ends by itself with the first 50,000 rows, says "(the limit)" and what to
 *     do, and the viewer works on (a search narrows the loaded rows);
 *   - Load Logs, Abort, Load Logs again at once: the second load ends with every row;
 *   - the frame is there with its content after each of them;
 *   - the Limit Reached message is the app's dialog over the whole window. (It was a fixed box inside the frame: the
 *     frame is as tall as its page and never scrolls, so the box was centred in the page - below the fold of the
 *     loaded table, reached only by scrolling - and its backdrop dimmed the frame alone.) With the pane scrolled
 *     down the loaded table: the backdrop covers the window exactly, the box lies whole inside it, OK is on top and
 *     has the focus, nothing scrolled, and Escape (dark) or Enter (light) closes it with the focus back in the frame.
 *
 *   node tests/log-viewer-large-load-frame.test.mjs    env: SMOKE_PORT, LOGLOAD_OUT (screenshots), LOGLOAD_LINES, SKIP_BROWSER_TESTS=1 (static only)
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { startDiagnosticsApi } from './helpers/diagnostics-api-server.mjs';
import { alertState, closeAlert, alertBox } from './helpers/diagnostics-alert.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const req = createRequire(path.join(REPO, 'package.json'));
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail ? ' | ' + String(detail).slice(0, 1500) : ''}`); if (!ok) failed += 1; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const read = (p) => fs.readFileSync(path.join(REPO, p), 'utf8');
const GROUP = 'Log Collection';
const LINES = Number(process.env.LOGLOAD_LINES || 120000);
const LIMIT = 50000;

// ---------------------------------------------------------------------------
// Static
// ---------------------------------------------------------------------------
{
  const ui = read('backend/static/diagnostics-ui.js');
  const load = ui.slice(ui.indexOf('  async function loadLogs() {'), ui.indexOf('  function abortLoading() {'));
  const perChunk = load.slice(load.indexOf('stream = adapter.load('), load.indexOf('}, progress);'));
  check('diagnostics-ui.js: the rows of a chunk are added and shown again soon (refreshSoon) - the per-chunk callback does not filter, count and draw every row itself',
    perChunk.length > 100 && /refreshSoon\(\);/.test(perChunk) && !/applyFilters\(\)/.test(perChunk) && !/allEntries\.push\(\.\.\./.test(ui), perChunk.slice(0, 300));
  check('a load stops at diagLogView.maxRows (1,000,000) rows: the read is cancelled, the count says "(the limit)" and an alert says what to do',
    /window\.diagLogView\.maxRows = 1000000;/.test(ui) && /window\.diagLogView\.maxRows/.test(load) && /loadCapped = true;/.test(perChunk) && /stream\.cancel\(\)/.test(perChunk) && /\(the limit\)/.test(load) && /showAlert\('Limit Reached'/.test(load));
}
{
  const ui = read('backend/static/diagnostics-ui.js');
  const page = read('src/components/DiagnosticsPage.jsx');
  const fn = ui.slice(ui.indexOf('function alerter() {'), ui.indexOf('// the cross-link grammar of a Log Collection page'));
  check('a page\'s message box is the app\'s dialog: alerter() hands showAlert to window.diagnosticsAlert when the app is around the frame, the frame posts type "alert" and the app shows the shared ConfirmationModal as an alert',
    /if \(typeof window\.diagnosticsAlert === 'function'\) return /.test(fn) && /window\.diagnosticsAlert = function \(title, message, type\)/.test(page) && /type: 'alert'/.test(page) && /if \(type === 'alert'\)/.test(page)
    && /import ConfirmationModal from '\.\/common\/modals\/ConfirmationModal';/.test(page) && /<ConfirmationModal\s+alert\s/.test(page), fn.slice(0, 200));
}
if (process.env.SKIP_BROWSER_TESTS) { console.log(failed ? `\n${failed} check(s) failed` : '\nAll static checks passed (browser part skipped)'); process.exit(failed ? 1 : 0); }
let pw; try { pw = req('playwright-core'); } catch { console.log('SKIP: playwright-core is not installed'); process.exit(failed ? 1 : 0); }
const PYTHON = path.join(REPO, 'backend', 'venv', 'bin', 'python');
if (!fs.existsSync(PYTHON)) { console.log('SKIP: backend/venv missing - cannot render the tabs'); process.exit(failed ? 1 : 0); }

// ---------------------------------------------------------------------------
// The fixture: the planted mock sosreport, its journal replaced by LINES made-up lines over Oct 9 - Oct 12
// ---------------------------------------------------------------------------
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'log-viewer-large-load-'));
const gen = spawnSync(PYTHON, [path.join(REPO, 'tests', 'fixtures', 'diagnostics-mock', 'generate.py'), '--out', work, '--no-archives'], { encoding: 'utf8' });
if (gen.status !== 0) { console.log('SKIP: could not build the synthetic diagnostics fixtures: ' + (gen.stderr || '').slice(0, 200)); process.exit(failed ? 1 : 0); }
const NAME = 'sosreport-web-01-2026-10-13-abcdef';
const FULL = path.join(work, NAME);
{
  const fd = fs.openSync(path.join(FULL, 'sos_commands', 'logs', 'journalctl_' + '--no' + '-pager'), 'w');
  const t0 = Date.UTC(2026, 9, 9, 0, 0, 0), span = 3.5 * 86400 * 1000, pad = (n) => String(n).padStart(2, '0');
  let buf = [];
  for (let i = 0; i < LINES; i++) {
    const d = new Date(t0 + Math.floor(span * i / LINES));
    buf.push(`Oct ${String(d.getUTCDate()).padStart(2, ' ')} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())} web-01 svc${i % 40}[${1000 + (i % 500)}]: request ${i} handled for client 192.0.2.${i % 250} in ${i % 977} ms ${i % 13 === 0 ? 'error: upstream timed out' : 'ok'} path=/api/v1/items/${i % 10007}`);
    if (buf.length >= 20000) { fs.writeSync(fd, buf.join('\n') + '\n'); buf = []; }
  }
  if (buf.length) fs.writeSync(fd, buf.join('\n') + '\n');
  fs.closeSync(fd);
}
const KEYS = ['log_collection', 'log_viewer'];
const out = path.join(work, 'html');
const ren = spawnSync(PYTHON, [path.join(REPO, 'tests', 'helpers', 'diagnostics-render.py'), '--out', out, '--fixture', FULL, '--tabs', ...KEYS], { encoding: 'utf8' });
check('the Log Viewer renders through Flask over the mock sosreport with the large journal', ren.status === 0, (ren.stderr || '').slice(-400));
if (ren.status !== 0) { console.log(`\n${failed} check(s) failed`); process.exit(1); }
const full = { html: Object.fromEntries(KEYS.map((k) => [k, fs.readFileSync(path.join(out, `${k}.html`), 'utf8')])), tabs: JSON.parse(fs.readFileSync(path.join(out, 'tabs.json'), 'utf8')) };

const PORT = Number(process.env.SMOKE_PORT || 5412);
const OUT = process.env.LOGLOAD_OUT || '';   // screenshots when set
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
const stream = async (r) => {
  let body = {}; try { body = r.request().postDataJSON() || {}; } catch { /* no body */ }
  try {
    const res = await fetch(`http://127.0.0.1:${api.port}/parse_log_viewer_stream`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    await r.fulfill({ status: res.status, contentType: res.headers.get('content-type') || 'text/event-stream', body: await res.text() });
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
// the Log Viewer as the user reads it (its message box is the app's dialog: helpers/diagnostics-alert.mjs)
const viewerIn = (frame) => frame.evaluate(() => {
  const t = (id) => (document.getElementById(id) || {}).textContent || '';
  const rows = Array.from(document.querySelectorAll('#log-table-body tr'));
  const note = document.getElementById('log-link-note');
  return {
    checked: Array.from(document.querySelectorAll('.log-file-checkbox:checked')).map((c) => c.getAttribute('data-name')),
    display: t('log-file-selection-display').trim(), search: (document.getElementById('log-search') || {}).value, loaded: t('loaded-count').trim(), loadLabel: t('load-logs-btn').trim(),
    rows: rows.length, messages: rows.slice(0, 200).map((r) => r.cells[r.cells.length - 1].textContent.trim().slice(0, 160)),
    note: note && !note.hidden ? note.textContent : '', noteColor: note ? getComputedStyle(note).color : '',
  };
});
const viewer = async (frame) => ({ ...(await viewerIn(frame)), ...(await alertState(frame)) });
const waitLoaded = async (frame) => { for (let i = 0; i < 120; i++) { const s = await viewer(frame); if (/^Loaded [\d,]+ entries$/.test(s.loaded) && s.loadLabel === 'Load Logs') return s; await sleep(250); } return viewer(frame); };
const shot = async (page, name) => { if (OUT) await page.screenshot({ path: path.join(OUT, name), fullPage: false }); };
const waitFor = async (fn, ms = 120000, step = 200) => { const end = Date.now() + ms; let last; while (Date.now() < end) { last = await fn(); if (last) return last; await sleep(step); } return last; };
// the load is over: the button is Load Logs again and the count is a final one (no "…", no "N / total")
const ended = (frame, ms) => waitFor(async () => { const s = await viewer(frame); return s.loadLabel === 'Load Logs' && /^Loaded (the first )?[\d,]+ entries( \(the limit\)| \(aborted\))?$/.test(s.loaded) ? s : null; }, ms);
// the frame is a page: its document answers, the viewer is in it, and the parent gives it room
const alive = async (page, frame) => {
  const inside = await Promise.race([frame.evaluate(() => !!document.getElementById('log-view') && document.body.scrollHeight), sleep(10000).then(() => 0)]).catch(() => 0);
  const box = await page.evaluate(() => { const f = document.querySelector('iframe[title="Diagnostics content"][data-tab="log_viewer"]'); return f ? Math.round(f.getBoundingClientRect().height) : 0; });
  return { inside, box, ok: inside > 200 && box > 200 };
};

try {
  for (const theme of ['dark', 'light']) {
    const { context, page, errors, opened } = await open(theme, FULL, full);
    check(`${theme}: the mock sosreport opens in the Diagnostics page`, opened);
    const v = await openTab(page, 'Log Viewer', 'log_viewer');
    check(`${theme}: the Log Viewer opens with the journal selected`, !!v && (await viewer(v)).checked.join() === 'journalctl (system)', v ? JSON.stringify((await viewer(v)).checked) : 'no frame');
    if (!v) { await context.close(); continue; }
    // what the load costs the frame: the times the table is drawn, and the longest the frame did not answer
    await v.evaluate(() => {
      window.__draws = 0; window.__chunks = 0; window.__gap = 0; window.__sample = true;
      new MutationObserver((records) => { window.__draws += records.length; }).observe(document.getElementById('log-table-body'), { childList: true });
      window.addEventListener('message', (e) => { const d = e.data; if (d && d.__diagnosticsApi === true && d.type === 'chunk' && typeof d.text === 'string') window.__chunks += (d.text.match(/\ndata: |^data: /g) || []).length; });
      let last = performance.now();
      (function tick() { const now = performance.now(); if (window.__sample) window.__gap = Math.max(window.__gap, now - last); last = now; setTimeout(tick, 20); })();
    });
    const reset = () => v.evaluate(() => { window.__draws = 0; window.__chunks = 0; window.__gap = 0; });
    const cost = () => v.evaluate(() => ({ draws: window.__draws, chunks: window.__chunks, gap: Math.round(window.__gap) }));

    // ---- a whole load
    await reset();
    let t0 = Date.now();
    await v.evaluate(() => document.getElementById('load-logs-btn').click());
    let s = await ended(v);
    let c = await cost();
    const took = Date.now() - t0;
    check(`${theme}: Load Logs reads the whole journal (${s && s.loaded}), no alert`, !!s && s.loaded === `Loaded ${LINES.toLocaleString('en-US')} entries` && s.rows === 100 && !s.modal, JSON.stringify(s && { loaded: s.loaded, rows: s.rows, modal: s.modal, alert: s.alert }));
    check(`${theme}: while the rows arrived the table was drawn again a few times, not once per chunk (${c.draws} draws, ${c.chunks} events of the stream, ${took} ms)`,
      c.chunks >= LINES / 5000 && c.draws >= 1 && c.draws <= 3 + Math.ceil(took / 250), JSON.stringify(c));
    check(`${theme}: the frame is there, with the viewer in it`, (await alive(page, v)).ok, JSON.stringify(await alive(page, v)));
    await shot(page, `logload-whole-${theme}.png`);

    // ---- the limit
    await v.evaluate((n) => { window.diagLogView.maxRows = n; }, LIMIT);
    await reset();
    // the pane scrolled down the loaded table, the keyboard in the frame (on Load Logs), as after a read of the rows
    const scrolled = await page.evaluate(() => {
      let el = document.querySelector('iframe[title="Diagnostics content"][data-tab="log_viewer"]');
      const frameHeight = Math.round(el.getBoundingClientRect().height);
      for (el = el.parentElement; el; el = el.parentElement) { if (el.scrollHeight > el.clientHeight + 200 && /auto|scroll/.test(getComputedStyle(el).overflowY)) break; }
      if (!el) return { frameHeight, top: -1 };
      el.setAttribute('data-test-scroller', ''); el.scrollTop = 700;
      return { frameHeight, top: Math.round(el.scrollTop), view: el.clientHeight };
    });
    const scrollTop = () => page.evaluate(() => Math.round((document.querySelector('[data-test-scroller]') || { scrollTop: -1 }).scrollTop));
    await v.evaluate(() => { const b = document.getElementById('load-logs-btn'); b.focus({ preventScroll: true }); b.click(); });
    s = await ended(v);
    check(`${theme}: with the limit at ${LIMIT.toLocaleString('en-US')} the load ends by itself with the first rows and says so (${s && s.loaded})`,
      !!s && s.loaded === `Loaded the first ${LIMIT.toLocaleString('en-US')} entries (the limit)` && s.rows === 100, JSON.stringify(s && { loaded: s.loaded, rows: s.rows }));
    check(`${theme}: an alert says that the limit is reached and what reaches the rest ("${s && s.alert}")`,
      !!s && s.modal && s.alert === 'Limit Reached' && s.alertText.includes(`at most ${LIMIT.toLocaleString('en-US')} entries`) && /Narrow the date range/.test(s.alertText) && /search/.test(s.alertText), JSON.stringify(s && { modal: s.modal, alert: s.alert, text: s.alertText }));
    await shot(page, `logload-limit-${theme}.png`);
    // where the message is: over the whole window, whatever the page's length and the pane's scroll
    const box = (await alertBox(v)) || { view: [0, 0], backdrop: [], panel: [0, 0, 0, 0], ok: [] };
    const [vw, vh] = box.view, [px, py, pw2, ph] = box.panel;
    const inFrame = await v.evaluate(() => !document.getElementById('alert-modal').classList.contains('hidden'));
    const after = await scrollTop();
    check(`${theme}: the page is longer than the pane (the frame ${scrolled.frameHeight} px, the pane ${scrolled.view} px) and the pane is scrolled down it (${scrolled.top} px)`,
      scrolled.frameHeight > scrolled.view + 600 && scrolled.top === 700, JSON.stringify(scrolled));
    check(`${theme}: the message's backdrop covers the whole window (${box.backdrop} of ${box.view}), not the frame alone`,
      String(box.backdrop) === String([0, 0, vw, vh]) && vw === 1360 && vh === 900 && !inFrame, JSON.stringify({ box, inFrame }));
    check(`${theme}: its box lies whole inside the window, centred (${box.panel})`,
      px >= 0 && py >= 0 && px + pw2 <= vw && py + ph <= vh && pw2 > 200 && ph > 100 && Math.abs(px + pw2 / 2 - vw / 2) <= 1 && Math.abs(py + ph / 2 - vh / 2) <= 1, JSON.stringify(box));
    check(`${theme}: OK is on top (the pointer over it meets it) and has the focus; the dialog is a modal dialog named by its title`,
      box.okOnTop === true && box.okFocused === true && box.role === 'dialog' && box.ariaModal === 'true' && box.label === 'Limit Reached', JSON.stringify(box));
    check(`${theme}: nothing scrolled to show it (the pane at ${after} px, the window at ${box.scrollY})`, after === scrolled.top && box.scrollY === 0, JSON.stringify({ after, scrolled, y: box.scrollY }));
    // the keyboard closes it: Escape (dark), Enter on the focused OK (light); the focus goes back into the frame
    const key = theme === 'dark' ? 'Escape' : 'Enter';
    await page.keyboard.press(key);
    const gone = await waitFor(async () => !(await alertState(v)).modal, 5000, 50);
    await sleep(100);
    const back = await page.evaluate(() => { const a = document.activeElement; return a ? a.tagName + (a.getAttribute('data-tab') ? ':' + a.getAttribute('data-tab') : '') : ''; });
    check(`${theme}: ${key} closes it, the focus goes back into the Log Viewer's frame (${back}) and the pane stays where it was`, gone === true && back === 'IFRAME:log_viewer' && (await scrollTop()) === scrolled.top, JSON.stringify({ gone, back, top: await scrollTop() }));
    await closeAlert(v);
    // the viewer works on over the loaded rows: a search narrows them
    const narrowed = await v.evaluate(async () => {
      const f = document.getElementById('log-search'); f.value = '"request 13 handled"'; f.dispatchEvent(new Event('input', { bubbles: true }));
      for (let i = 0; i < 100; i++) { const rows = document.querySelectorAll('#log-table-body tr'); if (rows.length === 1) return rows[0].textContent; await new Promise((r) => setTimeout(r, 100)); }
      return String(document.querySelectorAll('#log-table-body tr').length);
    });
    check(`${theme}: the viewer works on over the loaded rows: a search narrows them to the one line`, /request 13 handled/.test(narrowed), narrowed.slice(0, 200));
    await v.evaluate(() => { const f = document.getElementById('log-search'); f.value = ''; f.dispatchEvent(new Event('input', { bubbles: true })); window.diagLogView.maxRows = 1000000; });

    // ---- Load Logs, Abort, Load Logs again at once
    await v.evaluate(() => document.getElementById('load-logs-btn').click());
    const aborting = await waitFor(async () => (await viewer(v)).loadLabel === 'Abort Loading', 20000, 20);
    await v.evaluate(() => { const b = document.getElementById('load-logs-btn'); b.click(); b.click(); });   // (Abort, then Load Logs)
    s = await ended(v);
    check(`${theme}: Load Logs, Abort and Load Logs again at once: the second load ends with every row (${s && s.loaded}), no alert`,
      aborting === true && !!s && s.loaded === `Loaded ${LINES.toLocaleString('en-US')} entries` && s.rows === 100 && !s.modal, JSON.stringify(s && { loaded: s.loaded, rows: s.rows, modal: s.modal, alert: s.alert, text: s.alertText }));
    c = await cost();
    check(`${theme}: the frame answered throughout (the longest it was busy: ${c.gap} ms)`, c.gap < 5000, JSON.stringify(c));
    check(`${theme}: the frame is there after it, with the viewer in it`, (await alive(page, v)).ok, JSON.stringify(await alive(page, v)));
    check(`${theme}: no page error`, errors.length === 0, errors.join(' | '));
    await context.close();
  }
} finally {
  await stop();
}
console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
