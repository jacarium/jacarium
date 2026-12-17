#!/usr/bin/env node
/*
 * A Security check's "Open the audit log" (and its siblings) in the real Diagnostics frame: the Log Viewer opens with
 * the log the check read selected, searched for a term that finds lines there.
 *
 * THE BUG: on Security > SELinux & Audit, A11's "Open the audit log" opened Log Collection > Log Viewer with the
 * journal selected (the viewer's default) and "type=EXECVE" in the search: no line. The link named no file, and
 * the viewer shows an audit record as "[EXECVE] argc=2 ...", so the raw "type=EXECVE" is in no line it searches.
 *
 * THE FIX: the links are the viewer's cross-link "sources=<names>,else:default&q=<term>" (backend/parsers/sosreport/
 * _seccheck.py log_action / log_link; diagnostics-ui.js diagLogView.applyQuery): a name may hold * ("audit/audit.log*":
 * the log and its rotations), "else:default" opens the viewer's own selection with a note when the report lists none
 * of the files, and the term is a bare record type.
 *
 * Static: the grammar in diagnostics-ui.js (the * of a name, else:default, the note), the note's element in the
 * shared viewer, on the shared note style.
 *
 * Browser (the app in Vite, playwright-core, the planted mock sosreport rendered through Flask, the viewer's
 * requests answered by the real routes over it - tests/helpers/diagnostics-api.py --serve): a click on A11's "Open
 * the audit log" lands on the Log Viewer with audit/audit.log (and its rotation) checked and nothing else, EXECVE
 * in the search and EXECVE rows in the table; every other audit link (A2, A5-A9, A12-A15, L6) finds rows there
 * too, and the old "type=EXECVE" none; L11's "Open the secure log" selects var/log/secure; a client of W1 is a link
 * to the access logs searched for its address; in a report without var/log/secure the same link opens the journal
 * and a note says so (it goes when the selection is changed by hand). Dark and light.
 *
 * The Found table of a check's detail has a column "Logs" after "Read from": "Open logs" per log the row was read
 * from (_seccheck.open_logs), a shared link named by its file for a screen reader ("Open logs: var/log/secure"),
 * reachable and usable from the keyboard; it opens that file in the Log Viewer, filtered by the term the row's What
 * names (A6: the address), else by the row's Name when that is exactly one address or account (L1: the address) and
 * unfiltered where neither names a term (L2: "svcuser from 203.0.113.99"). A row read from a command's output has an
 * empty cell (A15), a check read from configuration no such column (S1): never a dead link.
 *
 * A row that states a time lands on the event (THE BUG: A11's "Open logs" opened the whole audit log, and the event -
 * "bash: opens a network connection through /dev/tcp ... 2026-10-12 03:18:30 UTC" - had to be hunted for): the link
 * carries the window (from / to, to the second, on the clock the viewer's Timestamp column shows: an audit record's
 * time is this machine's local time, whatever the row's UTC words say) and a term that is a field of the record (the
 * program) - never the command line. The click opens the audit log with From and To on the event's second and
 * "bash" in the search: the table shows the event's records, each stamped with that second, and a reload without
 * the term shows every record of the second and nothing else of the log. L2 opens the secure log at the login's
 * second searched for the address; W1 the access log from the client's first request to its last.
 *
 * Nothing here copies to the clipboard; the only processes started are this test's own Vite, Chromium and the
 * loopback API helper, which it ends itself.
 *
 *   node tests/sos-security-log-links-frame.test.mjs    env: SMOKE_PORT, LOGLINK_OUT (screenshots), SKIP_BROWSER_TESTS=1 (static only)
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { startDiagnosticsApi } from './helpers/diagnostics-api-server.mjs';
import { alertState, closeAlert } from './helpers/diagnostics-alert.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const req = createRequire(path.join(REPO, 'package.json'));
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail ? ' | ' + String(detail).slice(0, 1500) : ''}`); if (!ok) failed += 1; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// a link's literal term as the viewer puts it in its search: in quotes when the search grammar would read more into it
// (a space, a comma, an operator), else as it is (diagLogQuery.quote)
const asQuery = (t) => (/^[^\s,"'()|\\-][^\s,"'()|\\]*$/.test(t) && !/^(OR|AND|NOT)$/.test(t) ? t : '"' + t + '"');
const read = (p) => fs.readFileSync(path.join(REPO, p), 'utf8');

const GROUP = 'Security';
// the audit links: the check, the page it is on, the term its button searches for
const AUDIT = [['A2', 'avc'], ['A5', 'ANOM_'], ['A6', 'USER_AUTH,USER_LOGIN'], ['A7', 'CONFIG_CHANGE'], ['A8', 'MAC_STATUS'], ['A9', 'PATH'], ['A11', 'EXECVE'], ['A12', 'KERN_MODULE'], ['A13', 'TIME_'], ['A14', 'key='], ['A15', 'DAEMON_']];

// ---------------------------------------------------------------------------
// Static
// ---------------------------------------------------------------------------
{
  const ui = read('backend/static/diagnostics-ui.js');
  check('diagnostics-ui.js: a source name of a cross-link may hold * (matched over the whole listed name), and "else:default" is the fallback, not a source',
    /const glob = \(w\) => new RegExp\('\^' \+ w\.split\('\*'\)/.test(ui) && /w\.includes\('\*'\) \? glob\(w\)\.test\(d\.name \|\| ''\) : d\.name === w/.test(ui) && /named\.filter\(\(w\) => !w\.startsWith\('else:'\)\)/.test(ui) && /named\.includes\('else:default'\)/.test(ui));
  check('the fallback checks the sources the page selected by itself and says so in the link note; without it the alert stays ("No Matching Logs")',
    /function checkDefaults\(\)/.test(ui) && /box\.checked = box\.defaultChecked/.test(ui) && /sr\.linkNote\(`This report's Log Viewer lists no /.test(ui) && /showAlert\('No Matching Logs'/.test(ui));
  const view = read('backend/templates/tabs/_log_view.html');
  check('the note is one element of the shared viewer, on the shared note style (no style of its own)', /<p id="log-link-note" class="lv-range-note" role="status" hidden><\/p>/.test(view) && !/log-link-note/.test(read('backend/static/styles.css')));
  const sel = read('backend/parsers/sosreport/sec_selinux.py'), logins = read('backend/parsers/sosreport/sec_logins.py'), web = read('backend/parsers/sosreport/sec_web.py');
  check('no Security parser builds a Log Viewer link by hand: they go through sc.log_action / sc.log_link', [sel, logins, web].every((t) => !/'sub_tab': 'log_viewer'/.test(t) && !/_kinds\.link\([^)]*'log_viewer'/.test(t)) && /sc\.log_action\(/.test(sel) && /sc\.log_link\(/.test(web));
}
if (process.env.SKIP_BROWSER_TESTS) { console.log(failed ? `\n${failed} check(s) failed` : '\nAll static checks passed (browser part skipped)'); process.exit(failed ? 1 : 0); }
let pw; try { pw = req('playwright-core'); } catch { console.log('SKIP: playwright-core is not installed'); process.exit(failed ? 1 : 0); }
const PYTHON = path.join(REPO, 'backend', 'venv', 'bin', 'python');
if (!fs.existsSync(PYTHON)) { console.log('SKIP: backend/venv missing - cannot render the tabs'); process.exit(failed ? 1 : 0); }

// ---------------------------------------------------------------------------
// The fixtures: the planted mock sosreport, and a copy of it without var/log/secure (the journal is what is left)
// ---------------------------------------------------------------------------
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'sos-security-log-links-'));
const gen = spawnSync(PYTHON, [path.join(REPO, 'tests', 'fixtures', 'diagnostics-mock', 'generate.py'), '--out', work, '--no-archives'], { encoding: 'utf8' });
if (gen.status !== 0) { console.log('SKIP: could not build the synthetic diagnostics fixtures: ' + (gen.stderr || '').slice(0, 200)); process.exit(failed ? 1 : 0); }
const NAME = 'sosreport-web-01-2026-10-13-abcdef';
const FULL = path.join(work, NAME);
// a rotation of the audit log beside the live file: what "audit/audit.log*" is for
fs.writeFileSync(path.join(FULL, 'var', 'log', 'audit', 'audit.log.1'), 'type=EXECVE msg=audit(1791590400.100:77): argc=2 a0="ls" a1="/srv"\ntype=USER_END msg=audit(1791590460.100:78): pid=9 uid=0 auid=1000 ses=2 msg=\'op=PAM:session_close acct="alice" exe="/usr/sbin/sshd" res=success\'\n');
const BARE = path.join(work, 'nosecure', NAME);
fs.mkdirSync(path.dirname(BARE), { recursive: true });
fs.cpSync(FULL, BARE, { recursive: true, verbatimSymlinks: true });
fs.rmSync(path.join(BARE, 'var', 'log', 'secure'));
const KEYS = ['security', 'sec_selinux', 'sec_logins', 'sec_web', 'sec_ssh', 'log_collection', 'log_viewer'];
const render = (fixture, out) => spawnSync(PYTHON, [path.join(REPO, 'tests', 'helpers', 'diagnostics-render.py'), '--out', out, '--fixture', fixture, '--tabs', ...KEYS], { encoding: 'utf8' });
const pagesOf = (fixture, name) => {
  const out = path.join(work, name);
  const ren = render(fixture, out);
  check(`the security pages and the Log Viewer render through Flask over ${name === 'html' ? 'the mock sosreport' : 'its copy without var/log/secure'}`, ren.status === 0, (ren.stderr || '').slice(-400));
  if (ren.status !== 0) { console.log(`\n${failed} check(s) failed`); process.exit(1); }
  return { html: Object.fromEntries(KEYS.map((k) => [k, fs.readFileSync(path.join(out, `${k}.html`), 'utf8')])), tabs: JSON.parse(fs.readFileSync(path.join(out, 'tabs.json'), 'utf8')) };
};
const full = pagesOf(FULL, 'html');
const bare = pagesOf(BARE, 'html-nosecure');
check('the rendered pages carry the links as source lists, none with the raw "type=" term', /sources=audit%2Faudit\.log%2A%2Celse%3Adefault(&|\\u0026)q=EXECVE/.test(full.html.sec_selinux) && !/"query": ?"type=/.test(full.html.sec_selinux + full.html.sec_logins));

const PORT = Number(process.env.SMOKE_PORT || 5397);
const OUT = process.env.LOGLINK_OUT || '';   // screenshots when set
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
const titled = (f, title) => (f ? f.waitForFunction((title) => { const v = document.querySelector('.ui-detail:not([hidden])'); return !!v && v.querySelector('.ui-detail-title').textContent === title; }, title, { timeout: 30000 }).then(() => true).catch(() => false) : false);
const openDetail = async (frame, key) => { const cell = frame.locator(`tr[data-detail="${key}"] > td:nth-child(2)`); await cell.evaluate((el) => el.scrollIntoView({ block: 'center' })); await cell.click({ position: { x: 20, y: 10 } }); return titled(frame, key); };
// a check's button by its label: its query, and a real click on it
const action = (frame, label) => frame.evaluate((label) => { const b = Array.from(document.querySelectorAll('.ui-detail:not([hidden]) .ui-detail-actions button')).find((x) => x.textContent.trim() === label); return b ? { query: b.getAttribute('data-query'), tab: b.getAttribute('data-tab'), subTab: b.getAttribute('data-sub-tab'), title: b.title } : null; }, label);
const clickAction = async (frame, label) => { const b = frame.locator('.ui-detail:not([hidden]) .ui-detail-actions button', { hasText: label }).first(); if (!(await b.count())) return false; await b.scrollIntoViewIfNeeded(); await b.click(); return true; };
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
// the viewer a click on a link lands on: the frame of the Log Viewer, once the link's sources are loaded
const landed = async (page) => { const f = await frameFor(page, 'log_viewer'); if (!f) return { frame: null, s: { checked: [], rows: 0, messages: [] } }; await sleep(1200); return { frame: f, s: await waitLoaded(f) }; };
// the window the viewer holds: the From / To times, the note under the range, the Timestamp cell of every row
const times = (frame) => frame.evaluate(() => {
  const v = (id) => (document.getElementById(id) || {}).value || '';
  const note = document.getElementById('date-range-note');
  return { from: v('range-time-from'), to: v('range-time-to'), note: note && !note.hidden ? note.textContent : '', stamps: Array.from(document.querySelectorAll('#log-table-body tr')).map((r) => r.cells[0].textContent.trim()) };
});
const two = (n) => String(n).padStart(2, '0');
// an audit record's time as the Log Viewer shows it: the epoch as the local time of the machine the backend runs on (this one)
const auditClock = (epoch) => { const d = new Date(epoch * 1000); return { day: `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`, time: `${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}` }; };
const AUDIT_EPOCH = 1791774300;          // tests/fixtures/diagnostics-mock/mock_sos_security.py
const shot = async (page, name) => { if (OUT) await page.screenshot({ path: path.join(OUT, name), fullPage: false }); };

try {
  for (const theme of ['dark', 'light']) {
    const { context, page, errors, opened } = await open(theme, FULL, full);
    check(`${theme}: the mock sosreport opens in the Diagnostics page`, opened);

    // ---- A11: the reported click
    {
      const f = await openTab(page, 'SELinux & Audit', 'sec_selinux');
      const shown = f ? await openDetail(f, 'A11') : false;
      const a = shown ? await action(f, 'Open the audit log') : null;
      check(`${theme}: A11's detail has "Open the audit log": to the Log Viewer, the audit log and its rotations, searched for EXECVE (${a && a.title})`,
        !!a && a.tab === 'log_collection' && a.subTab === 'log_viewer' && a.query === 'sources=audit%2Faudit.log%2A%2Celse%3Adefault&q=EXECVE' && /the audit log and its rotated files, searched for EXECVE$/.test(a.title), JSON.stringify(a));
      await shot(page, `loglink-a11-detail-${theme}.png`);
      const clicked = shown ? await clickAction(f, 'Open the audit log') : false;
      const { frame: v, s } = clicked ? await landed(page) : { frame: null, s: { checked: [], rows: 0, messages: [] } };
      check(`${theme}: the click opens the Log Viewer with the audit log selected - audit/audit.log and its rotation, not the journal (${s.checked.join(', ')}; "${s.display}")`,
        !!v && JSON.stringify(s.checked.slice().sort()) === JSON.stringify(['audit/audit.log', 'audit/audit.log.1']) && s.display === '2 files selected', JSON.stringify(s.checked));
      check(`${theme}: EXECVE is in the search and the table shows the EXECVE records (${s.rows} rows, ${s.loaded}); no note, no alert`,
        s.search === 'EXECVE' && s.rows >= 7 && s.messages.length === s.rows && s.messages.every((m) => /execve/i.test(m)) && s.messages.filter((m) => m.startsWith('[EXECVE]')).length >= 7 && !s.note && !s.modal, JSON.stringify({ search: s.search, rows: s.rows, loaded: s.loaded, first: s.messages.slice(0, 3), note: s.note }));
      if (v) { await v.evaluate(() => document.getElementById('log-table-body').scrollIntoView({ block: 'center' })); await sleep(300); await shot(page, `loglink-a11-viewer-${theme}.png`); await v.evaluate(() => window.scrollTo(0, 0)); }

      // ---- every other audit link finds lines there; the old raw term none
      if (v) {
        const sel = await openTab(page, 'SELinux & Audit', 'sec_selinux');
        const queries = {};
        for (const [cid] of AUDIT) {
          await sel.evaluate(() => { const b = document.querySelector('.ui-detail:not([hidden]) .ui-detail-back'); if (b) b.click(); }); await sleep(150);
          queries[cid] = (await openDetail(sel, cid)) ? ((await action(sel, 'Open the audit log')) || {}).query : null;
        }
        const lg = await openTab(page, 'Logins & Accounts', 'sec_logins');
        queries.L6 = (await openDetail(lg, 'L6')) ? ((await action(lg, 'Open the audit log')) || {}).query : null;
        check(`${theme}: every audit check has the button, each to audit/audit.log* with its bare record type (${AUDIT.map(([c, t]) => c + ' ' + t).join('; ')})`,
          AUDIT.every(([cid, term]) => queries[cid] === 'sources=audit%2Faudit.log%2A%2Celse%3Adefault&q=' + encodeURIComponent(term)) && /^sources=audit%2Faudit\.log%2A%2Celse%3Adefault&q=ADD_USER%2CDEL_USER/.test(queries.L6 || ''), JSON.stringify(queries));
        // the buttons are clicked through the same bridge: the first click's viewer is asked for each link in turn
        await clickAction(lg, 'Open the audit log');
        const { frame: v2 } = await landed(page);
        const found = {};
        for (const [cid, query] of Object.entries(queries)) {
          if (!query || !v2) { found[cid] = -1; continue; }
          await v2.evaluate((q) => window.diagLinks.applyQuery(q), query); await sleep(500);
          const s2 = await waitLoaded(v2);
          found[cid] = JSON.stringify(s2.checked.slice().sort()) === JSON.stringify(['audit/audit.log', 'audit/audit.log.1']) && !s2.note && !s2.modal ? s2.rows : -1;
        }
        check(`${theme}: each of them finds lines in the audit log (${Object.entries(found).map(([c, n]) => c + ': ' + n).join(', ')})`, Object.values(found).length === AUDIT.length + 1 && Object.values(found).every((n) => n > 0), JSON.stringify(found));
        let old = { rows: -1 };
        if (v2) { await v2.evaluate(() => window.diagLinks.applyQuery('sources=audit%2Faudit.log%2A%2Celse%3Adefault&q=type%3DEXECVE')); await sleep(500); old = await waitLoaded(v2); }
        check(`${theme}: the old term "type=EXECVE" finds no line in the same file (the viewer shows "[EXECVE] ..."): ${old.rows} rows`, old.rows === 0 && old.search === 'type=EXECVE', JSON.stringify({ rows: old.rows, search: old.search }));
      }
    }

    // ---- Logins: the secure log
    {
      const f = await openTab(page, 'Logins & Accounts', 'sec_logins');
      const shown = f ? await openDetail(f, 'L11') : false;
      const clicked = shown ? await clickAction(f, 'Open the secure log') : false;
      const { frame: v, s } = clicked ? await landed(page) : { frame: null, s: { checked: [], rows: 0, messages: [] } };
      check(`${theme}: L11's "Open the secure log" opens the Log Viewer with var/log/secure selected (${s.checked.join(', ')}), "Failed password" in the search and such lines in the table (${s.rows} rows on the page)`,
        !!v && s.checked.join() === 'secure' && s.search === '"Failed password"' && s.rows > 0 && s.messages.every((m) => /Failed password/.test(m)) && !s.note && !s.modal, JSON.stringify({ checked: s.checked, search: s.search, rows: s.rows, first: s.messages.slice(0, 2) }));
      if (v) { await v.evaluate(() => document.getElementById('log-table-body').scrollIntoView({ block: 'center' })); await sleep(300); await shot(page, `loglink-l11-secure-${theme}.png`); }
      // L14's mail log
      const f2 = await openTab(page, 'Logins & Accounts', 'sec_logins');
      const shown2 = f2 ? await openDetail(f2, 'L14') : false;
      const clicked2 = shown2 ? await clickAction(f2, 'Open the mail log') : false;
      const m = clicked2 ? (await landed(page)).s : { checked: [], rows: 0, messages: [] };
      check(`${theme}: L14's "Open the mail log" selects var/log/maillog (${m.checked.join(', ')}) and finds the failed logins of Dovecot and Postfix (${m.rows} rows)`,
        m.checked.join() === 'maillog' && m.rows > 0 && m.messages.every((x) => /auth failed|authentication failed/.test(x)) && !m.note, JSON.stringify({ checked: m.checked, rows: m.rows, first: m.messages.slice(0, 2) }));
    }

    // ---- Web Access Logs: a client's link, and the page's button
    {
      const f = await openTab(page, 'Web Access Logs', 'sec_web');
      const shown = f ? await openDetail(f, 'W1') : false;
      const client = shown ? await f.evaluate(() => { const b = document.querySelector('.ui-detail:not([hidden]) table.ui-table button.ui-link[data-sub-tab="log_viewer"]'); return b ? { text: b.textContent.trim(), query: b.getAttribute('data-query') } : null; }) : null;
      const clicked = client ? await f.evaluate(() => { const b = document.querySelector('.ui-detail:not([hidden]) table.ui-table button.ui-link[data-sub-tab="log_viewer"]'); b.scrollIntoView({ block: 'center' }); b.click(); return true; }) : false;
      const { frame: v, s } = clicked ? await landed(page) : { frame: null, s: { checked: [], rows: 0, messages: [] } };
      check(`${theme}: a client W1 found (${client && client.text}) is a link to the access logs the scan read (${s.checked.join(', ')}), searched for its address: its requests are in the table (${s.rows} rows on the page)`,
        !!v && !!client && JSON.stringify(s.checked.slice().sort()) === JSON.stringify(['httpd/access_log', 'httpd/ssl_access_log', 'nginx/access.log']) && s.search === asQuery(client.text) && s.rows > 0 && s.messages.every((m) => m.includes(client.text) && /" \d{3} /.test(m)) && !s.note && !s.modal,
        JSON.stringify({ client, checked: s.checked, search: s.search, rows: s.rows, first: s.messages.slice(0, 2) }));
      if (v) { await v.evaluate(() => document.getElementById('log-table-body').scrollIntoView({ block: 'center' })); await sleep(300); await shot(page, `loglink-w1-access-${theme}.png`); }
      const f2 = await openTab(page, 'Web Access Logs', 'sec_web');
      const shown2 = f2 ? await openDetail(f2, 'W2') : false;
      const clicked2 = shown2 ? await clickAction(f2, 'Open the access logs') : false;
      const w = clicked2 ? (await landed(page)).s : { checked: [], rows: 0 };
      check(`${theme}: W2's "Open the access logs" selects the three access logs and loads them, with nothing in the search (${w.loaded})`,
        JSON.stringify((w.checked || []).slice().sort()) === JSON.stringify(['httpd/access_log', 'httpd/ssl_access_log', 'nginx/access.log']) && w.search === '' && w.rows > 0 && !w.note, JSON.stringify({ checked: w.checked, search: w.search, rows: w.rows }));
    }
    // ---- the Found table's Logs column: "Open logs" per log a row was read from
    {
      // the Found table of the open detail: its headers, and per row the Read from text and the Logs cell's links
      const found = (f) => f.evaluate(() => {
        const t = Array.from(document.querySelectorAll('.ui-detail:not([hidden]) table.ui-table')).find((x) => Array.from(x.querySelectorAll('thead th')).some((th) => th.textContent.trim() === 'Read from'));
        if (!t) return null;
        const head = Array.from(t.querySelectorAll('thead th')).map((th) => th.textContent.trim());
        const at = head.indexOf('Logs'), from = head.indexOf('Read from');
        const th = at >= 0 ? t.querySelectorAll('thead th')[at] : null, other = t.querySelectorAll('thead th')[from];
        const style = (el) => { const cs = getComputedStyle(el); return [cs.color, cs.fontSize, cs.fontWeight, cs.textTransform, cs.letterSpacing].join('|'); };
        return {
          head, sameHead: th ? style(th) === style(other) && th.className === other.className : null,
          rows: Array.from(t.querySelectorAll('tbody tr')).map((tr) => ({
            name: tr.cells[1].textContent.trim(), from: tr.cells[from].textContent.trim(), fromLinks: tr.cells[from].querySelectorAll('button, a').length,
            logs: at < 0 ? null : Array.from(tr.cells[at].querySelectorAll('button')).map((b) => ({ text: b.textContent.trim(), aria: b.getAttribute('aria-label'), cls: b.className, style: b.getAttribute('style'), type: b.type, tab: b.tabIndex, query: b.getAttribute('data-query'), subTab: b.getAttribute('data-sub-tab'), color: getComputedStyle(b).color })),
            cell: at < 0 ? null : tr.cells[at].textContent.trim(),
          })),
          nameLink: (() => { const b = t.querySelector('tbody td:nth-child(2) button.ui-link'); return b ? getComputedStyle(b).color : ''; })(),
        };
      });
      const back = async (f) => { await f.evaluate(() => { const b = document.querySelector('.ui-detail:not([hidden]) .ui-detail-back'); if (b) b.click(); }); await sleep(150); };
      let lg = await openTab(page, 'Logins & Accounts', 'sec_logins');
      await back(lg);
      // L2: the row states the time of the login and the address is in its Name ("svcuser from 203.0.113.99"): the second of the line, searched for the address
      const l2 = lg && await openDetail(lg, 'L2') ? await found(lg) : null;
      check(`${theme}: L2 (Name "${l2 && l2.rows[0] && l2.rows[0].name}", What "... at Oct 12 03:04:07 ...") opens its log at the second of the login, searched for the address`,
        !!l2 && l2.rows.length > 0 && l2.rows.every((r) => / from /.test(r.name) && r.logs && r.logs.length === 1 && /^sources=secure%2Celse%3Adefault&from=2026-10-12T03:0\d:\d\d&to=2026-10-12T03:0\d:\d\d&q=203\.0\.113\.99$/.test(r.logs[0].query))
        && l2.rows[0].logs[0].query === 'sources=secure%2Celse%3Adefault&from=2026-10-12T03:04:07&to=2026-10-12T03:04:08&q=203.0.113.99', JSON.stringify(l2 && l2.rows.map((r) => [r.name, r.logs && r.logs.map((b) => b.query)])));
      {
        const went = l2 ? await lg.evaluate(() => { const b = document.querySelector('.ui-detail:not([hidden]) table.ui-table button.ui-link[aria-label="Open logs: var/log/secure"]'); b.scrollIntoView({ block: 'center' }); b.click(); return true; }) : false;
        const k2 = went ? await landed(page) : { frame: null, s: { checked: [], rows: 0, messages: [] } };
        const t2 = k2.frame ? await times(k2.frame) : {};
        check(`${theme}: the click lands on the login: var/log/secure, From and To 03:04:07, the address in the search, and the table shows the Accepted line of that second alone (${k2.s.rows} row, "${(k2.s.messages[0] || '').slice(0, 60)}")`,
          !!k2.frame && k2.s.checked.join() === 'secure' && k2.s.search === '203.0.113.99' && t2.from === '03:04:07' && t2.to === '03:04:07' && k2.s.rows === 1 && /^Accepted password for svcuser from 203\.0\.113\.99/.test(k2.s.messages[0])
          && t2.stamps.every((x) => x.endsWith('03:04:07')) && /^Window 2026-10-12 03:04:07 - 03:04:08, from a link/.test(t2.note) && !k2.s.modal, JSON.stringify({ s: k2.s, t2 }));
        lg = await openTab(page, 'Logins & Accounts', 'sec_logins');
      }
      await back(lg);
      // L1: one log, What only describes ("240 failed logins"), Name is the address: the filter
      const l1 = lg && await openDetail(lg, 'L1') ? await found(lg) : null;
      const b1 = l1 && l1.rows[0] && l1.rows[0].logs ? l1.rows[0].logs[0] : null;
      check(`${theme}: L1's Found table has a column "Logs" after "Read from", its header drawn as the others; Read from is the text it was (${l1 && l1.rows[0] && l1.rows[0].from}), without a link`,
        !!l1 && JSON.stringify(l1.head) === JSON.stringify(['Kind', 'Name', 'What', 'Read from', 'Logs']) && l1.sameHead === true && l1.rows[0].from === 'var/log/secure' && l1.rows.every((r) => r.fromLinks === 0), JSON.stringify(l1 && { head: l1.head, same: l1.sameHead, row: l1.rows[0] }));
      check(`${theme}: the cell is one button "Open logs" - no path in its text -, the shared link (class ui-link, no style of its own), named "Open logs: var/log/secure" for a screen reader, in the tab order`,
        !!b1 && l1.rows[0].logs.length === 1 && b1.text === 'Open logs' && b1.aria === 'Open logs: var/log/secure' && b1.cls === 'ui-link' && !b1.style && b1.type === 'button' && b1.tab === 0 && b1.subTab === 'log_viewer' && /^\d+\.\d+\.\d+\.\d+$/.test(l1.rows[0].name) && b1.query === 'sources=secure%2Celse%3Adefault&q=' + l1.rows[0].name, JSON.stringify(b1));
      check(`${theme}: every row of L1 is filtered by its own Name, the address (${l1 ? l1.rows.map((r) => r.name).join(', ') : '-'})`,
        !!l1 && l1.rows.length > 0 && l1.rows.every((r) => r.logs.length === 1 && r.logs[0].query === 'sources=secure%2Celse%3Adefault&q=' + r.name), JSON.stringify(l1 && l1.rows.map((r) => [r.name, r.logs.map((b) => b.query)])));
      const byRole = lg ? await lg.getByRole('button', { name: 'Open logs: var/log/secure', exact: true }).count() : 0;
      check(`${theme}: it is found by that accessible name (${byRole} rows of L1 read from the secure log)`, !!l1 && byRole === l1.rows.length && byRole > 0, String(byRole));
      await shot(page, `loglink-openlogs-l1-${theme}.png`);
      // the keyboard: focus and Enter
      const viaKeys = b1 ? await (async () => { const b = lg.getByRole('button', { name: 'Open logs: var/log/secure', exact: true }).first(); await b.focus(); const focused = await lg.evaluate(() => document.activeElement && document.activeElement.getAttribute('aria-label')); await page.keyboard.press('Enter'); return focused; })() : null;
      const k = viaKeys ? await landed(page) : { frame: null, s: { checked: [], rows: 0, messages: [] } };
      check(`${theme}: focused and Enter pressed, it opens the Log Viewer with var/log/secure selected (${k.s.checked.join(', ')}) and the row's Name in the search - What names no term, Name is the address ${l1 && l1.rows[0].name} (${k.s.rows} rows on the page, each with it); no note, no alert`,
        viaKeys === 'Open logs: var/log/secure' && !!k.frame && k.s.checked.join() === 'secure' && k.s.search === asQuery(l1.rows[0].name) && k.s.rows > 0 && k.s.messages.length > 0 && k.s.messages.every((m) => m.includes(l1.rows[0].name)) && !k.s.note && !k.s.modal, JSON.stringify({ focused: viaKeys, checked: k.s.checked, search: k.s.search, rows: k.s.rows, note: k.s.note }));

      // A6: What names an address - the filter
      const sel = await openTab(page, 'SELinux & Audit', 'sec_selinux');
      await back(sel);
      const a6 = sel && await openDetail(sel, 'A6') ? await found(sel) : null;
      // (this report holds a rotation beside the live file: the scan read both, the row has a link to each)
      const r6 = a6 && a6.rows[0] && a6.rows[0].logs ? a6.rows[0] : null;
      const b6 = r6 ? r6.logs.find((b) => b.aria === 'Open logs: var/log/audit/audit.log') : null;
      check(`${theme}: A6 ("40 failed authentications from 203.0.113.99", read from ${r6 && r6.from}) links to the audit log and to its rotation, each filtered by that address`,
        !!b6 && r6.from === 'var/log/audit/audit.log.1, var/log/audit/audit.log' && JSON.stringify(r6.logs.map((b) => [b.text, b.aria, b.query])) === JSON.stringify([['Open logs', 'Open logs: var/log/audit/audit.log.1', 'sources=audit%2Faudit.log.1%2Celse%3Adefault&q=203.0.113.99'], ['Open logs', 'Open logs: var/log/audit/audit.log', 'sources=audit%2Faudit.log%2Celse%3Adefault&q=203.0.113.99']]), JSON.stringify(r6));
      const went = b6 ? await sel.evaluate(() => { const b = document.querySelector('.ui-detail:not([hidden]) table.ui-table button.ui-link[aria-label="Open logs: var/log/audit/audit.log"]'); b.scrollIntoView({ block: 'center' }); b.click(); return true; }) : false;
      const a = went ? await landed(page) : { frame: null, s: { checked: [], rows: 0, messages: [] } };
      check(`${theme}: the click opens the Log Viewer on that file alone (${a.s.checked.join(', ')} - not its rotation), 203.0.113.99 in the search, and the table shows the 40 failed authentications What counts (${a.s.rows} rows, of ${a.s.loaded})`,
        !!a.frame && a.s.checked.join() === 'audit/audit.log' && a.s.search === '203.0.113.99' && a.s.rows === 40 && a.s.messages.every((m) => m.startsWith('[USER_')) && !a.s.note && !a.s.modal, JSON.stringify({ checked: a.s.checked, search: a.s.search, rows: a.s.rows, first: a.s.messages.slice(0, 2) }));
      if (a.frame) { await a.frame.evaluate(() => document.getElementById('log-table-body').scrollIntoView({ block: 'center' })); await sleep(300); await shot(page, `loglink-openlogs-a6-viewer-${theme}.png`); }

      // A15: a row read from the audit log and a row read from a command's output in one table
      const sel2 = await openTab(page, 'SELinux & Audit', 'sec_selinux');
      await back(sel2);
      const a15 = sel2 && await openDetail(sel2, 'A15') ? await found(sel2) : null;
      const cmd = a15 ? a15.rows.find((r) => r.from === 'sos_commands/auditd/auditctl_-s') : null, logRow = a15 ? a15.rows.find((r) => / ?var\/log\/audit\/audit\.log$/.test(r.from)) : null;
      check(`${theme}: A15: the row read from the audit log has the link, the row read from \`auditctl -s\` an empty Logs cell - no dead link`, !!cmd && !!logRow && cmd.logs.length === 0 && cmd.cell === '' && logRow.logs.length === 1 && logRow.logs.every((b) => b.text === 'Open logs' && b.aria === 'Open logs: var/log/audit/audit.log' && /&from=[^&]+&to=[^&]+&q=DAEMON_(END|ABORT)$/.test(b.query)), JSON.stringify({ cmd, logRow }));

      // L6: several logs, a link each; W1: the link's colour is the Name link's
      const lg2 = await openTab(page, 'Logins & Accounts', 'sec_logins');
      await back(lg2);
      const l6 = lg2 && await openDetail(lg2, 'L6') ? await found(lg2) : null;
      const two = l6 ? l6.rows.find((r) => r.from === 'var/log/secure, var/log/audit/audit.log.1, var/log/audit/audit.log') : null;
      check(`${theme}: L6: a row read from the secure log and the audit logs has a link per log, each "Open logs", told apart by their accessible names`,
        !!two && JSON.stringify(two.logs.map((b) => [b.text, b.aria])) === JSON.stringify([['Open logs', 'Open logs: var/log/secure'], ['Open logs', 'Open logs: var/log/audit/audit.log.1'], ['Open logs', 'Open logs: var/log/audit/audit.log']]), JSON.stringify(l6 && l6.rows.map((r) => r.from)));
      const wb = await openTab(page, 'Web Access Logs', 'sec_web');
      await back(wb);
      const w1 = wb && await openDetail(wb, 'W1') ? await found(wb) : null;
      const w = w1 && w1.rows[0] ? w1.rows[0] : null;
      check(`${theme}: W1: the client ${w && w.name} was found in one of the three access logs the scan read: Read from names that log alone (${w && w.from}) and the one link opens it, filtered by the address; in the colour of the table's other link (${w && w.logs[0] && w.logs[0].color})`,
        !!w && w.name === '203.0.113.50' && w.from === 'var/log/httpd/access_log' && JSON.stringify(w.logs.map((b) => [b.aria, b.query])) === JSON.stringify([['Open logs: var/log/httpd/access_log', 'sources=httpd%2Faccess_log%2Celse%3Adefault&from=2026-10-12T03:09:00&to=2026-10-12T03:09:54&q=203.0.113.50']])
        && w1.rows.every((r) => r.logs.length >= 1 && r.from.split(', ').length === r.logs.length)
        && !!w1.nameLink && w.logs.every((b) => b.color === w1.nameLink && b.cls === 'ui-link'), JSON.stringify({ w, name: w1 && w1.nameLink }));
      await shot(page, `loglink-openlogs-w1-${theme}.png`);

      // ---- A11: the reported row lands on its event
      {
        const sel3 = await openTab(page, 'SELinux & Audit', 'sec_selinux');
        await back(sel3);
        const a11 = sel3 && await openDetail(sel3, 'A11') ? await found(sel3) : null;
        const what = sel3 ? await sel3.evaluate(() => Array.from(document.querySelectorAll('.ui-detail:not([hidden]) table.ui-table tbody tr')).map((tr) => tr.cells[1].textContent.trim() + ' | ' + tr.cells[2].textContent.trim()).find((t) => /^bash \| opens a network connection through \/dev\/tcp/.test(t)) || '') : '';
        const row = a11 ? a11.rows.find((r) => r.name === 'bash') : null;
        const at = auditClock(AUDIT_EPOCH + 810), next = auditClock(AUDIT_EPOCH + 811);
        const want = `sources=audit%2Faudit.log%2Celse%3Adefault&from=${at.day}T${at.time}&to=${next.day}T${next.time}&q=bash`;
        check(`${theme}: A11's row "bash - opens a network connection through /dev/tcp; ... 2026-10-12 03:18:30 UTC" (read from ${row && row.from}) has one "Open logs", to the file that holds the event, with the event's second as the window (${at.day} ${at.time} on this machine's clock) and the program as the term`,
          !!row && /2026-10-12 03:18:30 UTC$/.test(what) && row.from === 'var/log/audit/audit.log.1, var/log/audit/audit.log' && row.logs.length === 1 && row.logs[0].aria === 'Open logs: var/log/audit/audit.log' && row.logs[0].query === want, JSON.stringify({ what, row, want }));
        const all = a11 ? a11.rows.flatMap((r) => r.logs.map((b) => decodeURIComponent(b.query))) : [];
        check(`${theme}: no link of A11 holds a command line or an argument (the planted secret, the peer's address, /dev/tcp, an option) - ${all.length} links, each sources + window + the program`,
          all.length === 4 && all.every((q) => /^sources=audit\/audit\.log,else:default&from=[\dT:-]+&to=[\dT:-]+&q=[\w.]+$/.test(q)) && !all.some((q) => /PLANTED|203\.0\.113\.66|dev\/tcp|base64|curl|token/.test(q)), JSON.stringify(all));
        await shot(page, `loglink-a11-row-${theme}.png`);
        const went = row ? await sel3.evaluate(() => { const tr = Array.from(document.querySelectorAll('.ui-detail:not([hidden]) table.ui-table tbody tr')).find((r) => r.cells[1].textContent.trim() === 'bash'); const b = tr.querySelector('button.ui-link[data-sub-tab="log_viewer"]'); b.scrollIntoView({ block: 'center' }); b.click(); return true; }) : false;
        const e = went ? await landed(page) : { frame: null, s: { checked: [], rows: 0, messages: [] } };
        const t = e.frame ? await times(e.frame) : { stamps: [] };
        check(`${theme}: the click lands on the event: audit/audit.log alone (${e.s.checked.join(', ')}), From ${t.from} and To ${t.to} - the event's second -, "bash" in the search, and the table shows the event's records (${e.s.rows} rows: ${e.s.messages.map((m) => m.split(' ')[0]).join(' ')}), each stamped ${at.time}; the note names the window; no alert`,
          !!e.frame && e.s.checked.join() === 'audit/audit.log' && e.s.search === 'bash' && t.from === at.time && t.to === at.time && e.s.rows === 2 && e.s.messages[0].startsWith('[SYSCALL]') && /pid=9988 /.test(e.s.messages[0]) && e.s.messages[1].startsWith('[EXECVE]')
          && t.stamps.length === 2 && t.stamps.every((x) => x.endsWith(at.time)) && t.note.startsWith(`Window ${at.day} ${at.time} - ${next.time}, from a link`) && !e.s.note && !e.s.modal, JSON.stringify({ s: e.s, t }));
        if (e.frame) { await e.frame.evaluate(() => document.getElementById('log-table-body').scrollIntoView({ block: 'center' })); await sleep(300); await shot(page, `loglink-a11-event-${theme}.png`); await e.frame.evaluate(() => window.scrollTo(0, 0)); }
        // the window alone: the search cleared and the logs loaded again - every record of that second, nothing else of the log
        let around = { rows: -1, messages: [] }, ta = { stamps: [] };
        if (e.frame) {
          await e.frame.evaluate(() => { const i = document.getElementById('log-search'); i.value = ''; i.dispatchEvent(new Event('input', { bubbles: true })); document.getElementById('load-logs-btn').click(); });
          await sleep(900); around = await waitLoaded(e.frame); ta = await times(e.frame);
        }
        check(`${theme}: without the term the window still holds: the three records of the event (SYSCALL and its two EXECVE records) and no other line of the audit log - not the commands 10 seconds before and after (${around.rows} rows, ${around.loaded})`,
          around.rows === 3 && JSON.stringify(around.messages.map((m) => m.split(' ')[0]).sort()) === JSON.stringify(['[EXECVE]', '[EXECVE]', '[SYSCALL]']) && ta.stamps.every((x) => x.endsWith(at.time)) && ta.from === at.time && ta.to === at.time, JSON.stringify({ around, ta }));
        // W1's row: the access log from the client's first request to its last
        const wb2 = await openTab(page, 'Web Access Logs', 'sec_web');
        await back(wb2);
        const shownW = wb2 ? await openDetail(wb2, 'W1') : false;
        const wentW = shownW ? await wb2.evaluate(() => { const b = document.querySelector('.ui-detail:not([hidden]) table.ui-table button.ui-link[aria-label="Open logs: var/log/httpd/access_log"]'); b.scrollIntoView({ block: 'center' }); b.click(); return true; }) : false;
        const ew = wentW ? await landed(page) : { frame: null, s: { checked: [], rows: 0, messages: [] } };
        const tw = ew.frame ? await times(ew.frame) : { stamps: [] };
        check(`${theme}: W1's "Open logs" of 203.0.113.50 (15 requests, 03:09:00 to 03:09:53) lands on them: httpd/access_log, From 03:09:00, To 03:09:53, the address in the search, its 15 requests in the table`,
          !!ew.frame && ew.s.checked.join() === 'httpd/access_log' && ew.s.search === '203.0.113.50' && tw.from === '03:09:00' && tw.to === '03:09:53' && ew.s.rows === 15 && ew.s.messages.every((m) => m.includes('203.0.113.50')) && !ew.s.modal, JSON.stringify({ s: { ...ew.s, messages: ew.s.messages.slice(0, 2) }, from: tw.from, to: tw.to }));
      }

      // S1: read from configuration - no Logs column, no link to the Log Viewer
      const ssh = await openTab(page, 'SSH & Authentication', 'sec_ssh');
      const s1 = ssh && await openDetail(ssh, 'S1') ? await found(ssh) : null;
      const dead = ssh ? await ssh.evaluate(() => document.querySelectorAll('.ui-detail:not([hidden]) table.ui-table button[data-sub-tab="log_viewer"]').length) : -1;
      check(`${theme}: S1 was read from a configuration file (${s1 && s1.rows[0] && s1.rows[0].from}): no Logs column and no link to the Log Viewer in its table`,
        !!s1 && JSON.stringify(s1.head) === JSON.stringify(['Kind', 'Name', 'What', 'Read from']) && /^etc\/ssh\//.test(s1.rows[0].from) && dead === 0, JSON.stringify({ head: s1 && s1.head, dead }));
    }
    check(`${theme}: no page error`, errors.length === 0, errors.join(' | '));
    await context.close();

    // ---- the fallback: the same link in a report without var/log/secure
    {
      const b = await open(theme, BARE, bare);
      const f = await openTab(b.page, 'Logins & Accounts', 'sec_logins');
      const shown = f ? await openDetail(f, 'L11') : false;
      const clicked = shown ? await clickAction(f, 'Open the secure log') : false;
      const { frame: v, s } = clicked ? await landed(b.page) : { frame: null, s: { checked: [], rows: 0, messages: [] } };
      check(`${theme}: without var/log/secure the link opens the viewer's default - the journal (${s.checked.join(', ')}) - searched for "Failed password" (${s.rows} rows on the page), and a note says so: "${s.note}"`,
        !!v && s.checked.join() === 'journalctl (system)' && s.search === '"Failed password"' && s.rows > 0 && s.messages.every((m) => /Failed password/.test(m)) && !s.modal
        && s.note === "This report's Log Viewer lists no secure*, auth.log*: the link opened the log selected by default instead.", JSON.stringify({ checked: s.checked, search: s.search, rows: s.rows, note: s.note }));
      const visible = v ? await v.evaluate(() => { const n = document.getElementById('log-link-note'); const r = n.getBoundingClientRect(); const cs = getComputedStyle(n); return { h: r.height, w: r.width, color: cs.color, bg: getComputedStyle(document.body).backgroundColor, role: n.getAttribute('role') }; }) : {};
      check(`${theme}: the note is drawn (a status line in the secondary text colour, ${visible.color})`, visible.h > 8 && visible.w > 200 && visible.role === 'status' && visible.color !== visible.bg, JSON.stringify(visible));
      if (v) { await v.evaluate(() => document.getElementById('log-link-note').scrollIntoView({ block: 'center' })); await sleep(300); await shot(b.page, `loglink-fallback-note-${theme}.png`); }
      const after = v ? await v.evaluate(() => { const c = document.querySelector('.log-file-checkbox:not(:checked)'); c.checked = true; c.dispatchEvent(new Event('change', { bubbles: true })); return document.getElementById('log-link-note').hidden; }) : false;
      check(`${theme}: the note goes when the selection is changed by hand`, after === true);
      // a link without the fallback keeps the alert
      const none = v ? await v.evaluate(async () => { window.diagLinks.applyQuery('sources=nowhere*'); await new Promise((r) => setTimeout(r, 400)); return { checked: document.querySelectorAll('.log-file-checkbox:checked').length }; }) : {};
      if (v) { const a = await alertState(v); none.modal = a.modal; none.title = a.alert; await closeAlert(v); }
      check(`${theme}: a link that names no listed log and has no fallback still says so ("${none.title}") and checks nothing`, none.modal === true && none.title === 'No Matching Logs' && none.checked === 0, JSON.stringify(none));
      check(`${theme}: no page error in the report without the secure log`, b.errors.length === 0, b.errors.join(' | '));
      await b.context.close();
    }
  }
} finally {
  await stop();
}
console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
