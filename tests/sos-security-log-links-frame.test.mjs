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

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const req = createRequire(path.join(REPO, 'package.json'));
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail ? ' | ' + String(detail).slice(0, 1500) : ''}`); if (!ok) failed += 1; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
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
const KEYS = ['security', 'sec_selinux', 'sec_logins', 'sec_web', 'log_collection', 'log_viewer'];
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
// the Log Viewer as the user reads it
const viewer = (frame) => frame.evaluate(() => {
  const t = (id) => (document.getElementById(id) || {}).textContent || '';
  const rows = Array.from(document.querySelectorAll('#log-table-body tr'));
  const note = document.getElementById('log-link-note');
  return {
    checked: Array.from(document.querySelectorAll('.log-file-checkbox:checked')).map((c) => c.getAttribute('data-name')),
    display: t('log-file-selection-display').trim(), search: (document.getElementById('log-search') || {}).value, loaded: t('loaded-count').trim(), loadLabel: t('load-logs-btn').trim(),
    rows: rows.length, messages: rows.slice(0, 200).map((r) => r.cells[r.cells.length - 1].textContent.trim().slice(0, 160)),
    note: note && !note.hidden ? note.textContent : '', noteColor: note ? getComputedStyle(note).color : '', modal: !(document.getElementById('alert-modal') || { classList: { contains: () => true } }).classList.contains('hidden'),
  };
});
const waitLoaded = async (frame) => { for (let i = 0; i < 120; i++) { const s = await viewer(frame); if (/^Loaded [\d,]+ entries$/.test(s.loaded) && s.loadLabel === 'Load Logs') return s; await sleep(250); } return viewer(frame); };
// the viewer a click on a link lands on: the frame of the Log Viewer, once the link's sources are loaded
const landed = async (page) => { const f = await frameFor(page, 'log_viewer'); if (!f) return { frame: null, s: { checked: [], rows: 0, messages: [] } }; await sleep(1200); return { frame: f, s: await waitLoaded(f) }; };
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
        !!v && s.checked.join() === 'secure' && s.search === 'Failed password' && s.rows > 0 && s.messages.every((m) => /Failed password/.test(m)) && !s.note && !s.modal, JSON.stringify({ checked: s.checked, search: s.search, rows: s.rows, first: s.messages.slice(0, 2) }));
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
        !!v && !!client && JSON.stringify(s.checked.slice().sort()) === JSON.stringify(['httpd/access_log', 'httpd/ssl_access_log', 'nginx/access.log']) && s.search === client.text && s.rows > 0 && s.messages.every((m) => m.includes(client.text) && /" \d{3} /.test(m)) && !s.note && !s.modal,
        JSON.stringify({ client, checked: s.checked, search: s.search, rows: s.rows, first: s.messages.slice(0, 2) }));
      if (v) { await v.evaluate(() => document.getElementById('log-table-body').scrollIntoView({ block: 'center' })); await sleep(300); await shot(page, `loglink-w1-access-${theme}.png`); }
      const f2 = await openTab(page, 'Web Access Logs', 'sec_web');
      const shown2 = f2 ? await openDetail(f2, 'W2') : false;
      const clicked2 = shown2 ? await clickAction(f2, 'Open the access logs') : false;
      const w = clicked2 ? (await landed(page)).s : { checked: [], rows: 0 };
      check(`${theme}: W2's "Open the access logs" selects the three access logs and loads them, with nothing in the search (${w.loaded})`,
        JSON.stringify((w.checked || []).slice().sort()) === JSON.stringify(['httpd/access_log', 'httpd/ssl_access_log', 'nginx/access.log']) && w.search === '' && w.rows > 0 && !w.note, JSON.stringify({ checked: w.checked, search: w.search, rows: w.rows }));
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
        !!v && s.checked.join() === 'journalctl (system)' && s.search === 'Failed password' && s.rows > 0 && s.messages.every((m) => /Failed password/.test(m)) && !s.modal
        && s.note === "This report's Log Viewer lists no secure*, auth.log*: the link opened the log selected by default instead.", JSON.stringify({ checked: s.checked, search: s.search, rows: s.rows, note: s.note }));
      const visible = v ? await v.evaluate(() => { const n = document.getElementById('log-link-note'); const r = n.getBoundingClientRect(); const cs = getComputedStyle(n); return { h: r.height, w: r.width, color: cs.color, bg: getComputedStyle(document.body).backgroundColor, role: n.getAttribute('role') }; }) : {};
      check(`${theme}: the note is drawn (a status line in the secondary text colour, ${visible.color})`, visible.h > 8 && visible.w > 200 && visible.role === 'status' && visible.color !== visible.bg, JSON.stringify(visible));
      if (v) { await v.evaluate(() => document.getElementById('log-link-note').scrollIntoView({ block: 'center' })); await sleep(300); await shot(b.page, `loglink-fallback-note-${theme}.png`); }
      const after = v ? await v.evaluate(() => { const c = document.querySelector('.log-file-checkbox:not(:checked)'); c.checked = true; c.dispatchEvent(new Event('change', { bubbles: true })); return document.getElementById('log-link-note').hidden; }) : false;
      check(`${theme}: the note goes when the selection is changed by hand`, after === true);
      // a link without the fallback keeps the alert
      const none = v ? await v.evaluate(async () => { window.diagLinks.applyQuery('sources=nowhere*'); await new Promise((r) => setTimeout(r, 400)); const m = document.getElementById('alert-modal'); const out = { modal: !m.classList.contains('hidden'), title: document.getElementById('alert-modal-title').textContent, checked: document.querySelectorAll('.log-file-checkbox:checked').length }; document.getElementById('alert-modal-ok').click(); return out; }) : {};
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
