#!/usr/bin/env node
/*
 * The tables inside a detail (a check's Found table, a kind's detail tables, a row's details panel, a folded block)
 * and the section tables of a page that has no pager of its own (System > Open Files > File watchers) are the
 * shared nested table (backend/static/diagnostics-ui.js: diagTables.nest):
 *
 *   more than NEST_SEARCH (10) rows   a search field, and a select per column with a small set of values;
 *   more than NEST_PAGE (25) rows     the shared pager (diagPager), "Rows per page" (25 / 50 / 100 / All) and the
 *                                     status "Showing 1-25 of N rows" (diagPager.status);
 *   up to 10 rows                     the table as it was: no control.
 *
 * A long list in a detail (diagDetail.list) shows its first 15 items and "Show N more" (the chips' fold).
 *
 * Static: the component, its thresholds, where it is applied, no styling of its own.
 *
 * Browser (the app in Vite, playwright-core, the planted mock reports rendered through Flask):
 *   the walk    EVERY tab of both mocks, and every detail its list opens: no table shows more than a page of rows
 *               without a pager; every nested table over the search threshold has the search field, over a page the
 *               pager; none at or under the threshold has a control; every control is named after its table.
 *               With every row's details and folded block open, every nested table has a scroll box of its own
 *               (.ui-table-wrap: diagTables.wrapTable): wider than the box it scrolls sideways with a scrollbar on
 *               show (Chromium runs with its scrollbars, the overlay kind asked for, as on macOS), it is never cut
 *               by a box that hides; nothing empty under its last row; no cell's content cut; no row taller than
 *               its content.
 *   Network     sosreport > Network Configuration, both themes, at 1360, 1024, 420, 1920, 2560 and back to 1360,
 *   Config      14 states of the nmcli table (rows closed / open, the nested table paged, searched, without a match,
 *               all rows, the page filter, expand / collapse all): no blank area, no cut cell, no row taller than
 *               its content; "nmcli -f all con" (15 columns, the last one FILENAME) scrolls sideways in its box.
 *   Security    a sosreport check's Found table: pages, search, a column filter narrowing the rows, "Open logs"
 *               still a link on a later page, the state of two tables independent, keyboard reachable.
 *   Open Files  File watchers > Watchers by process: pages and search on the shared component (no field of its own).
 *   must-gather a kind's detail table (Security Context Constraints).
 *   log lines   File watchers > Log messages of a limit that was hit: paged, the page a normal size.
 *
 * Nothing here copies to the clipboard; the only processes started are this test's own Vite, Chromium and the
 * loopback API helper, which it ends itself.
 *
 *   node tests/diagnostics-nested-tables-frame.test.mjs
 *   env: SMOKE_PORT, NESTED_OUT (screenshots), NESTED_AUDIT (a JSON file: every table the walk met),
 *        NESTED_REPORTS=sosreport,mustgather, NESTED_TABS=sec_logins,open_files (a subset of the walk),
 *        NESTED_ONLY=walk|scenarios|netcfg, NESTED_THEMES=dark,light, NESTED_SHOTS_ALL=1 (a screenshot per state),
 *        SKIP_BROWSER_TESTS=1 (static only)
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
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail ? ' | ' + String(detail).slice(0, 2500) : ''}`); if (!ok) failed += 1; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const read = (p) => fs.readFileSync(path.join(REPO, p), 'utf8');

const NEST_SEARCH = 10, NEST_PAGE = 25, LIST_LIMIT = 15;

// ---------------------------------------------------------------------------
// Static
// ---------------------------------------------------------------------------
{
  const ui = read('backend/static/diagnostics-ui.js');
  check('diagnostics-ui.js: the shared nested table with its thresholds (search over 10 rows, a page of 25, sizes 25 / 50 / 100 / All)',
    /var NEST_SEARCH = 10, NEST_PAGE = 25, NEST_SIZES = \[25, 50, 100, -1\]/.test(ui) && /function nest\(table, opts\)/.test(ui) && /nest: nest/.test(ui));
  check('it draws its pages with the shared pager and writes its status with the shared status text', /window\.diagPager\.render\(pager, \{/.test(ui) && /window\.diagPager\.status\(status, \{/.test(ui));
  check('diagDetail.table hands every table it builds to it, by the name of its section', /function table\(head, rows, opts\) \{[\s\S]{0,1600}window\.diagTables\.nest\(t, \{ name: /.test(ui));
  const css0 = read('backend/static/styles.css');
  check('diagTables.wrapTable: a table in another table (a row\'s details) gets a box of its own - the outer table\'s box does not count; a table.ui-nested gets the plain one and is not handed to the fit',
    /var host = table\.parentElement \? table\.parentElement\.closest\('table'\) : null;\s*if \(box && !\(host && box\.contains\(host\)\)\) return;/.test(ui) && /'ui-table-wrap' \+ \(table\.classList\.contains\('ui-nested'\) \? ' ui-table-wrap-plain' : ''\)/.test(ui) && /table\.classList\.contains\('ui-nested'\) \|\| table\.closest\('\.au-diff'\)/.test(ui));
  check('styles.css: the plain box is the shared box without border or card (no overflow or scrollbar rule of its own); a nested text column keeps 32ch above the stacked layout',
    /\.ui-table-wrap\.ui-table-wrap-plain \{ border: 0; border-radius: 0; background: transparent; \}/.test(css0) && !/ui-table-wrap-plain[^{]*\{[^}]*(overflow|scrollbar)/.test(css0) && /@media \(min-width: 641px\) \{\s*#diagnostics-content \.ui-xrow-body table\.ui-nested td\.ui-text \{ min-width: 32ch; \}/.test(css0));
  check('diagDetail.list folds a long list to its first 15 items with "Show N more"', /var LIST_LIMIT = 15/.test(ui) && /ui-list-more/.test(ui));
  const css = read('backend/static/styles.css');
  check('no colour, border or font of its own: the nested table\'s rules only place the shared bar and pager', !/\.ui-nest(?![a-z])[^{]*\{[^}]*(color|background|border|font)[^}]*\}/.test(css));
  const of = read('backend/templates/tabs/sosreport_open_files.html');
  check('Open Files: the File watchers tables are the shared nested table; the process table has no search field of its own', !/id="inSearch"/.test(of) && /data-nest="Watchers by process"/.test(of) && /data-nest="Log messages"/.test(of));
}
if (process.env.SKIP_BROWSER_TESTS) { console.log(failed ? `\n${failed} check(s) failed` : '\nAll static checks passed (browser part skipped)'); process.exit(failed ? 1 : 0); }
let pw; try { pw = req('playwright-core'); } catch { console.log('SKIP: playwright-core is not installed'); process.exit(failed ? 1 : 0); }
const PYTHON = path.join(REPO, 'backend', 'venv', 'bin', 'python');
if (!fs.existsSync(PYTHON)) { console.log('SKIP: backend/venv missing - cannot render the tabs'); process.exit(failed ? 1 : 0); }

// ---------------------------------------------------------------------------
// The fixtures: both planted mocks, every tab rendered through Flask
// ---------------------------------------------------------------------------
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'nested-tables-'));
const gen = spawnSync(PYTHON, [path.join(REPO, 'tests', 'fixtures', 'diagnostics-mock', 'generate.py'), '--out', work, '--no-archives'], { encoding: 'utf8' });
if (gen.status !== 0) { console.log('SKIP: could not build the synthetic diagnostics fixtures: ' + (gen.stderr || '').slice(0, 200)); process.exit(failed ? 1 : 0); }
const ONLY_REPORTS = (process.env.NESTED_REPORTS || 'sosreport,mustgather').split(',');
const ONLY_TABS = process.env.NESTED_TABS ? new Set(process.env.NESTED_TABS.split(',')) : null;
const REPORTS = [
  { type: 'sosreport', name: 'sosreport-web-01-2026-10-13-abcdef' },
  { type: 'mustgather', name: 'must-gather.local.1234567890' },
].filter((r) => ONLY_REPORTS.includes(r.type));
const ONLY = process.env.NESTED_ONLY || '';   // 'walk', 'scenarios' or 'netcfg'; all when unset
const WALK = !ONLY || ONLY === 'walk', SCENARIOS = !ONLY || ONLY === 'scenarios', NETCFG = !ONLY || ONLY === 'netcfg';
function prepare(rep, tag) {
  const out = path.join(work, 'html-' + tag);
  // the registry: every group and every sub-tab, in the sidebar's order
  const reg = spawnSync(PYTHON, ['-c', `import sys, json; sys.path.insert(0, ${JSON.stringify(path.join(REPO, 'backend'))}); import log_viewer; print(json.dumps(log_viewer.tabs_metadata_of(${JSON.stringify(rep.type)})))`], { encoding: 'utf8' });
  rep.tabs = JSON.parse(reg.stdout.trim().split('\n').pop());
  rep.where = [];
  for (const g of rep.tabs) { rep.where.push({ key: g.tab_name, label: g.label.trim(), group: null }); for (const s of g.sub_tabs || []) rep.where.push({ key: s.tab_name, label: s.label.trim(), group: g.label.trim() }); }
  const keys = rep.where.map((w) => w.key).filter((k) => !rep.only || rep.only.includes(k));
  const ren = spawnSync(PYTHON, [path.join(REPO, 'tests', 'helpers', 'diagnostics-render.py'), '--out', out, '--fixture', rep.dir, '--report-type', rep.type, '--tabs', ...keys], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  check(`${rep.type}: every tab (${keys.length}) renders through Flask over the planted mock`, ren.status === 0, (ren.stderr || '').slice(-600));
  if (ren.status !== 0) { console.log(`\n${failed} check(s) failed`); process.exit(1); }
  rep.html = Object.fromEntries(keys.map((k) => [k, fs.readFileSync(path.join(out, `${k}.html`), 'utf8')]));
}
for (const rep of REPORTS) { rep.dir = path.join(work, rep.name); prepare(rep, rep.type); }

// The mock's detail tables of the sosreport are small (a check's Found table has 8 rows at most, File watchers 5
// processes and 1 log message), so the scenarios run over a COPY of it with larger listings appended - made-up names,
// RFC 5737 documentation addresses, nothing from a real system; the mock itself and what verify.py counts stay as
// they are:
//   var/log/secure       30 addresses with 20 failed SSH logins each (L1: one row per address), 14 accounts and
//                        14 groups created (L6: Kind is Account or Group)
//   the lsof listing     30 processes with one inotify descriptor each, of three users (Watchers by process)
//   the journal          40 messages of an inotify limit that was hit, of two programs and both limits (Log messages)
const PLANT = { addresses: 30, accounts: 14, groups: 14, watchers: 30, messages: 40 };
const PLANTED = { type: 'sosreport', name: 'sosreport-web-01-2026-10-13-abcdef', only: ['security', 'sec_logins', 'system', 'open_files', 'log_collection', 'log_viewer'] };
if (SCENARIOS && ONLY_REPORTS.includes('sosreport')) {
  PLANTED.dir = path.join(work, 'planted', PLANTED.name);
  fs.mkdirSync(path.dirname(PLANTED.dir), { recursive: true });
  fs.cpSync(path.join(work, PLANTED.name), PLANTED.dir, { recursive: true, verbatimSymlinks: true });
  const two = (n) => String(n).padStart(2, '0');
  const secure = [];
  for (let a = 0; a < PLANT.addresses; a++) for (let i = 0; i < 20; i++) secure.push(`Oct 12 06:${two(a)}:${two(i)} web-01 sshd[${40000 + a * 20 + i}]: Failed password for invalid user test from 192.0.2.${101 + a} port ${50000 + a * 20 + i} ssh2`);
  for (let i = 0; i < PLANT.accounts; i++) secure.push(`Oct 12 07:00:${two(i)} web-01 useradd[${41000 + i}]: new user: name=exuser${two(i)}, UID=${2100 + i}, GID=${2100 + i}, home=/srv/exuser${two(i)}, shell=/bin/bash, from=none`);
  for (let i = 0; i < PLANT.groups; i++) secure.push(`Oct 12 07:01:${two(i)} web-01 groupadd[${41100 + i}]: new group: name=exgroup${two(i)}, GID=${2200 + i}`);
  fs.appendFileSync(path.join(PLANTED.dir, 'var', 'log', 'secure'), secure.join('\n') + '\n');
  const lsof = [];
  for (let i = 0; i < PLANT.watchers; i++) lsof.push(`${'exw' + String(i).padStart(4, '0')}${String(9100 + i).padStart(13)}${String([0, 1000, 1001][i % 3]).padStart(19)}   5r  a_inode                 0,14          0  10538 inotify`);
  fs.appendFileSync(path.join(PLANTED.dir, 'sos_commands', 'process', 'lsof_M_-n_-l_-c'), lsof.join('\n') + '\n');
  const journal = [];
  for (let i = 0; i < PLANT.messages; i++) journal.push(i % 2 ? `Oct 12 14:29:${two(i)} web-01 example-agent[${6200 + i}]: inotify_init1 failed: Too many open files` : `Oct 12 14:29:${two(i)} web-01 example-sync[${6100 + i}]: inotify_add_watch(/srv/example/data/d${two(i)}) failed: No space left on device`);
  fs.appendFileSync(path.join(PLANTED.dir, 'sos_commands', 'logs', 'journalctl_--no-pager'), journal.join('\n') + '\n');
  prepare(PLANTED, 'planted');
}

const PORT = Number(process.env.SMOKE_PORT || 5447);
const OUT = process.env.NESTED_OUT || '';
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
// headless Chromium hides every scrollbar (--hide-scrollbars): the flag is dropped and the overlay kind (macOS) asked
// for, so a box's scrollbar takes its real room only when the stylesheet draws the classic one (as tests/diagnostics-dpdk-tables.test.mjs)
try { browser = await pw.chromium.launch({ ignoreDefaultArgs: ['--hide-scrollbars'], args: ['--enable-features=OverlayScrollbar'] }); } catch (e) { await stop(); console.log('SKIP: no Chromium for playwright-core: ' + e.message.slice(0, 100)); process.exit(failed ? 1 : 0); }

// the viewer's stream, answered by the real route: the whole event stream, as the backend sends it
const stream = async (r) => {
  let body = {}; try { body = r.request().postDataJSON() || {}; } catch { /* no body */ }
  try {
    const res = await fetch(`http://127.0.0.1:${api.port}/parse_log_viewer_stream`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    await r.fulfill({ status: res.status, contentType: res.headers.get('content-type') || 'text/event-stream', body: await res.text() });
  } catch (e) { await r.fulfill({ status: 502, json: { error: String(e && e.message || e).slice(0, 200) } }).catch(() => {}); }
};
async function open(theme, rep) {
  const context = await browser.newContext({ viewport: { width: 1360, height: 900 }, reducedMotion: 'reduce', colorScheme: theme });
  await context.addInitScript(({ theme, dir }) => {
    try { localStorage.setItem('whatsNewLastSeen', '99.0.0'); localStorage.setItem('app-theme', JSON.stringify(theme)); localStorage.setItem('diagnosticsReportsDirectory', dir); localStorage.removeItem('diagnostics-page-session'); } catch { /* storage off */ }
  }, { theme, dir: path.dirname(rep.dir) });
  await context.route('**/api/**', (r) => r.fulfill({ status: 404, json: { error: 'no backend in this test' } }));
  await context.route('**/api/settings', (r) => r.fulfill({ json: { values: {}, secrets: {}, revision: 1, revisions: {} } }));
  await context.route('**/api/version', (r) => r.fulfill({ json: { app: '3.3.6', protocol: 2 } }));
  await context.route('**/api/capabilities', (r) => r.fulfill({ json: { auth: { mode: 'app-token' }, capabilities: { settings: true } } }));
  await context.route('**/socket.io/**', (r) => r.abort());
  await context.route('http://localhost:8080/**', (r) => r.fulfill({ status: 404, json: { error: 'not faked' } }));
  await context.route('http://localhost:8080/health', (r) => r.fulfill({ json: { status: 'ok' } }));
  await context.route('http://localhost:8080/list_reports', (r) => r.fulfill({ json: { reports: [{ name: rep.name, path: rep.dir, type: rep.type, modified: 1760000000 }] } }));
  await context.route('http://localhost:8080/get_tabs', (r) => r.fulfill({ json: { tabs: rep.tabs, report_type: rep.type, directory: rep.dir } }));
  await context.route('http://localhost:8080/get_tab_data', (r) => r.fulfill({ json: {} }));
  await context.route('http://localhost:8080/static/styles.css', (r) => r.fulfill({ status: 200, contentType: 'text/css', body: read('backend/static/styles.css') }));
  await context.route('http://localhost:8080/load_tab', async (r) => { let body = {}; try { body = r.request().postDataJSON() || {}; } catch { /* no body */ } const key = body.sub_tab || body.tab; r.fulfill({ json: { html: rep.html[key] || `<div class="panel rounded-lg shadow-sm"><p>${key} (not rendered)</p></div>` } }); });
  await context.route('http://localhost:8080/sosreport_open_files', api.route);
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
  const opened = await page.waitForFunction((name) => { const b = Array.from(document.querySelectorAll('button')).find((el) => el.textContent.includes(name) && el.offsetParent); if (!b) return false; b.click(); return true; }, rep.name, { timeout: 20000 }).then(() => true).catch(() => false);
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
async function openTab(page, rep, key) {
  const w = rep.where.find((x) => x.key === key);
  if (w.group) { await expandGroup(page, w.group); await sleep(200); await clickSidebar(page, w.label, w.group); } else await clickSidebar(page, w.label);
  const frame = await frameFor(page, key);
  if (frame) await sleep(700);
  return frame;
}

// ---------------------------------------------------------------------------
// The walk: every table of the page on show (and of every detail the page's list opens)
// ---------------------------------------------------------------------------
// what one table is: its name, its rows (all, and those on show), where it is, and its controls
const collect = () => {
  const root = document.querySelector('#diagnostics-content') || document.body;
  const view = root.querySelector('.ui-detail:not([hidden])');
  const scope = view || root;
  const text = (n) => (n ? n.textContent.replace(/\s+/g, ' ').trim() : '');
  const out = { tables: [], lists: [] };
  scope.querySelectorAll('table').forEach((t) => {
    if (!view && t.closest('.ui-detail')) return;   // a detail's tables are counted when it is open
    const body = t.tBodies[0];
    const rows = body ? Array.from(body.rows).filter((r) => !r.classList.contains('ui-xrow-panel') && !r.classList.contains('ui-nest-none') && !r.querySelector(':scope > td.ui-match-none')) : [];
    const shown = rows.filter((r) => !r.hidden && r.style.display !== 'none');
    const nestBox = t.closest('.ui-nest');
    const mine = nestBox && nestBox.querySelector('table') === t ? nestBox : null;
    const ctx = t.closest('.ui-xrow-body') ? 'row details' : t.closest('.ui-detail') ? 'detail' : t.closest('details') ? 'folded block' : 'page';
    const card = t.closest('.panel, .ui-card, section') || root;
    const ownPager = Array.from(card.querySelectorAll('.ui-pager, .ui-pagebar')).some((p) => !p.closest('.ui-nest'));
    const ownSearch = Array.from(card.querySelectorAll('input[type="search"]')).some((p) => !p.closest('.ui-nest'));
    const sec = t.closest('details');
    const off = t.getAttribute('data-nest') === 'off';   // a table with a cap of its own (the top N and "show all")
    const name = (mine && mine.getAttribute('data-nest-name')) || (!off && t.getAttribute('data-nest')) || t.id || text(sec && sec.querySelector('summary .ui-card-title span')) || text(card.querySelector('.ui-card-title span')) || '(unnamed)';
    const controls = mine ? Array.from(mine.querySelectorAll(':scope > .ui-nest-bar input, :scope > .ui-nest-bar select, :scope > .ui-nest-bar button, :scope > .ui-nest-pager button, :scope > .ui-nest-pager input')).filter((c) => !c.closest('label[hidden], nav[hidden], .ui-nest-bar[hidden]')) : [];
    out.tables.push({
      name, ctx, off, id: t.id || '', cls: t.className, rows: rows.length, shown: shown.length, ownPager, ownSearch,
      nest: !!mine, search: !!(mine && mine.querySelector(':scope > .ui-nest-bar input[type="search"]')),
      filters: mine ? Array.from(mine.querySelectorAll(':scope > .ui-nest-bar select[data-nest-col]')).map((s) => s.getAttribute('aria-label')) : [],
      pager: !!(mine && mine.querySelector(':scope > nav.ui-nest-pager:not([hidden]) button')),
      size: !!(mine && Array.from(mine.querySelectorAll(':scope > .ui-nest-bar select[data-nest-size]')).some((s) => !s.closest('label[hidden], nav[hidden], .ui-nest-bar[hidden]'))),
      status: mine ? text(mine.querySelector(':scope > .ui-nest-bar .ui-status')) : '',
      unnamed: controls.filter((c) => { const label = c.getAttribute('aria-label') || c.title || text(c); return !label || (mine.getAttribute('data-nest-name') && c.matches('input[type="search"], select') && !label.includes(mine.getAttribute('data-nest-name'))); }).length,
      untabbable: controls.filter((c) => c.tabIndex < 0).length,
    });
  });
  scope.querySelectorAll('ul.ui-detail-list').forEach((ul) => {
    const items = Array.from(ul.children).filter((li) => li.tagName === 'LI' && !li.classList.contains('ui-list-more-item'));
    out.lists.push({ items: items.length, shown: items.filter((li) => !li.hidden).length, more: !!ul.querySelector('.ui-list-more') });
  });
  return out;
};
// how every nested table on show sits in its box (every row's details open): a table wider than its box is in a box
// that scrolls sideways (never cut by an overflow: hidden ancestor), nothing empty under its last row, no cell cut
const layout = () => {
  const root = document.querySelector('#diagnostics-content') || document.body;
  const view = root.querySelector('.ui-detail:not([hidden])');
  const scope = view || root;
  const vis = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  const text = (n) => n.textContent.replace(/\s+/g, ' ').trim().slice(0, 40);
  const out = { seen: 0, scrolling: 0, bad: [] };
  scope.querySelectorAll('table').forEach((t) => {
    if (!view && t.closest('.ui-detail')) return;
    const ctx = t.closest('.ui-xrow-body') ? 'row details' : t.closest('.ui-detail') ? 'detail' : t.closest('details') ? 'folded block' : '';
    if (!ctx || !vis(t) || t.closest('.au-diff')) return;
    out.seen += 1;
    const name = `${t.id || t.className.split(' ').slice(0, 2).join('.')} (${ctx}) "${text(t.tHead || t)}"`;
    const tr = t.getBoundingClientRect();
    // the boxes around it, inside out: one that cuts (hidden / clip) before one that scrolls is content out of reach
    let box = null;
    for (let a = t.parentElement; a && a !== document.body; a = a.parentElement) {
      const ox = getComputedStyle(a).overflowX;
      if (ox === 'visible') continue;
      if (ox === 'auto' || ox === 'scroll') { box = a; break; }
      if (tr.right > a.getBoundingClientRect().right + 1) { out.bad.push(`${name}: ${Math.round(tr.right - a.getBoundingClientRect().right)} px cut at the right edge of ${a.tagName.toLowerCase()}.${a.className.split(' ')[0]} (overflow-x: ${ox}), no scrollbar`); break; }
    }
    const own = box && !(t.parentElement.closest('table') && box.contains(t.parentElement.closest('table')));
    if (!own) out.bad.push(`${name}: no scroll box of its own`);
    else {
      if (box.scrollWidth > box.clientWidth + 1) { out.scrolling += 1; if (box.offsetHeight - box.clientHeight < 8) out.bad.push(`${name}: wider than its box (${box.scrollWidth} in ${box.clientWidth}) and no scrollbar on show`); }
      else if (box === t.parentElement && box.offsetHeight - box.clientHeight > 4) out.bad.push(`${name}: a scrollbar though it fits`);
      // (two boxes side by side in a grid are as tall as the taller one: not counted)
      if (box === t.parentElement && !/grid|flex/.test(getComputedStyle(box.parentElement).display) && box.clientHeight - tr.height > 24) out.bad.push(`${name}: ${Math.round(box.clientHeight - tr.height)} px empty under the table in its box`);
    }
    if (document.documentElement.clientWidth <= 640) return;
    const rows = [t.tHead && t.tHead.rows[0], ...Array.from(t.tBodies[0] ? t.tBodies[0].rows : [])].filter((r) => r && vis(r));
    const sum = rows.reduce((n, r) => n + r.getBoundingClientRect().height, 0);
    if (rows.length && tr.height - sum > 24 && !t.querySelector('tfoot, caption')) out.bad.push(`${name}: ${Math.round(tr.height - sum)} px of the table under its last row`);
    rows.forEach((r) => {
      if (r.classList.contains('ui-xrow-panel')) return;
      let tallest = 0;
      Array.from(r.cells).filter(vis).forEach((c) => {
        const cs = getComputedStyle(c);
        const cut = cs.overflowX !== 'visible' || cs.overflowY !== 'visible';
        if (cut && cs.textOverflow !== 'ellipsis' && !c.querySelector('.ui-clamp') && (c.scrollWidth > c.clientWidth + 1 || c.scrollHeight > c.clientHeight + 1)) out.bad.push(`${name}: a cell's content is cut (${c.scrollWidth}x${c.scrollHeight} in ${c.clientWidth}x${c.clientHeight}): "${text(c)}"`);
        const rg = document.createRange(); rg.selectNodeContents(c); tallest = Math.max(tallest, rg.getBoundingClientRect().height);
      });
      if (tallest && r.getBoundingClientRect().height - tallest > 40) out.bad.push(`${name}: a row ${Math.round(r.getBoundingClientRect().height)} px tall for ${Math.round(tallest)} px of content: "${text(r)}"`);
    });
  });
  return out;
};
async function fitOf(frame) {
  await frame.evaluate(() => { const scope = document.querySelector('#diagnostics-content .ui-detail:not([hidden])') || document; scope.querySelectorAll('tr.ui-xrow:not(.ui-open)').forEach((r) => { if (!r.hidden && window.diagTables) window.diagTables.open(r, true); }); scope.querySelectorAll('details:not([open])').forEach((d) => { d.setAttribute('data-test-opened', ''); d.open = true; }); });
  await sleep(200);
  const got = await frame.evaluate(layout);
  await frame.evaluate(() => { document.querySelectorAll('tr.ui-xrow.ui-open').forEach((r) => window.diagTables.open(r, false)); document.querySelectorAll('details[data-test-opened]').forEach((d) => { d.open = false; d.removeAttribute('data-test-opened'); }); });
  return got;
}
async function walk(frame) {
  const found = [];
  const list = await frame.evaluate(collect);
  found.push({ at: 'page', ...list, fit: await fitOf(frame) });
  const keys = await frame.evaluate(() => Array.from(document.querySelectorAll('tbody tr[data-detail]')).filter((r) => !r.closest('.ui-detail')).map((r) => r.getAttribute('data-detail')));
  for (const key of keys) {
    const ok = await frame.evaluate((key) => window.diagDetail && window.diagDetail.open(key), key);
    if (!ok) continue;
    await sleep(140);   // the tables are set up on the frame's mutation pass (50 ms)
    found.push({ at: key, ...(await frame.evaluate(collect)), fit: await fitOf(frame) });
    await frame.evaluate(() => window.diagDetail.back());
    await sleep(30);
  }
  return found;
}

const audit = [];
try {
  for (const rep of WALK ? REPORTS : []) {
    const { context, page, errors, opened } = await open('dark', rep);
    check(`${rep.type}: the mock opens in the Diagnostics page`, opened);
    const bad = { unpaged: [], noSearch: [], noPager: [], extra: [], unnamed: [], lists: [], fit: [] };
    let tables = 0, nested = 0, details = 0, laid = 0, scrolling = 0;
    for (const w of rep.where) {
      if (ONLY_TABS && !ONLY_TABS.has(w.key)) continue;
      const frame = await openTab(page, rep, w.key);
      if (!frame) { check(`${rep.type} > ${w.key}: the tab opens`, false); continue; }
      const found = await walk(frame);
      details += found.length - 1;
      for (const f of found) {
        laid += f.fit.seen; scrolling += f.fit.scrolling;
        f.fit.bad.forEach((b) => bad.fit.push(`${w.key}${f.at === 'page' ? '' : ' [' + f.at + ']'} > ${b}`));
        for (const t of f.tables) {
          tables += 1; if (t.nest) nested += 1;
          const where = `${w.key}${f.at === 'page' ? '' : ' [' + f.at + ']'} > ${t.name} (${t.ctx}, ${t.rows} rows, ${t.shown} on show)`;
          audit.push({ report: rep.type, tab: w.key, at: f.at, ...t });
          // no table shows more than a page of the largest size at once without a pager of its own or the shared one
          // (the Log Collection table is the page's own design: the top N per section and "Show all")
          if (t.shown > NEST_PAGE && !t.nest && !t.ownPager && !/\blc-table\b/.test(t.cls)) bad.unpaged.push(where);
          if (t.nest) {
            if (t.rows > NEST_SEARCH && !t.search) bad.noSearch.push(where);
            if (t.rows > NEST_PAGE && !(t.pager && t.size && t.shown <= NEST_PAGE && /^Showing 1–/.test(t.status))) bad.noPager.push(where + ' status=' + t.status);
            if (t.rows <= NEST_SEARCH && (t.search || t.pager || t.filters.length || t.size)) bad.extra.push(where);
            if (t.rows <= NEST_PAGE && (t.pager || t.size)) bad.extra.push(where + ' (a pager for one page)');
            if (t.unnamed || t.untabbable) bad.unnamed.push(where + ` unnamed=${t.unnamed} untabbable=${t.untabbable}`);
          } else if (t.ctx !== 'page' && !t.ownPager && t.rows > NEST_SEARCH && !(t.off && t.shown <= NEST_PAGE) && !/\b(lc-table|au-diff)\b/.test(t.cls)) bad.noSearch.push(where + ' (not the shared nested table)');
        }
        for (const l of f.lists) if (l.items > LIST_LIMIT && !(l.more && l.shown === LIST_LIMIT)) bad.lists.push(`${w.key} [${f.at}]: a list of ${l.items} items, ${l.shown} on show`);
      }
    }
    const uniq = (a) => Array.from(new Set(a));
    console.log(`  (${rep.type}: ${tables} tables met, ${nested} with the shared controls, ${details} details opened)`);
    check(`${rep.type}: every nested table on show (${laid}: in a row's details, a detail page, a folded block; ${scrolling} wider than their box) has a scroll box of its own - wider than the box it scrolls sideways with a scrollbar on show, never cut by a box that hides; nothing empty under its last row; no cell with its content cut; no row taller than its content`, laid > 0 && bad.fit.length === 0, uniq(bad.fit).slice(0, 60).join('\n'));
    check(`${rep.type}: no table of any tab or detail shows more than a page (${NEST_PAGE}) of rows without a pager`, bad.unpaged.length === 0, uniq(bad.unpaged).join('\n'));
    check(`${rep.type}: every nested table with more than ${NEST_SEARCH} rows has the search field`, bad.noSearch.length === 0, uniq(bad.noSearch).join('\n'));
    check(`${rep.type}: every nested table with more than a page of rows is paged: the pager, rows per page, "Showing 1–N of M", one page of rows on show`, bad.noPager.length === 0, uniq(bad.noPager).join('\n'));
    check(`${rep.type}: no table at or under the threshold gets a control`, bad.extra.length === 0, uniq(bad.extra).join('\n'));
    check(`${rep.type}: every control of a nested table is named (search and selects after the table) and reachable with Tab`, bad.unnamed.length === 0, uniq(bad.unnamed).join('\n'));
    check(`${rep.type}: a list of more than ${LIST_LIMIT} items in a detail is folded with "Show N more"`, bad.lists.length === 0, uniq(bad.lists).join('\n'));
    check(`${rep.type}: no page error on the walk`, errors.length === 0, errors.join(' | '));
    await context.close();
  }
  if (process.env.NESTED_AUDIT) fs.writeFileSync(process.env.NESTED_AUDIT, JSON.stringify(audit, null, 1));
  // ---------------------------------------------------------------------------
  // The scenarios: the mock sosreport with larger listings planted in a copy (made-up names, documentation addresses),
  // and the mock must-gather as it is
  // ---------------------------------------------------------------------------
  const nestOf = (frame, sel) => frame.evaluate((sel) => {
    const t = document.querySelector(sel); if (!t) return null;
    const text = (n) => n.textContent.replace(/\s+/g, ' ').trim();
    const rows = Array.from(t.tBodies[0].rows).filter((r) => !r.classList.contains('ui-xrow-panel') && !r.classList.contains('ui-nest-none'));
    const box = t.closest('.ui-nest');
    if (!box || box.querySelector('table') !== t) return { nest: false, rows: rows.length };
    const shown = rows.filter((r) => !r.hidden);
    const pager = box.querySelector(':scope > nav.ui-nest-pager');
    const q = box.querySelector(':scope > .ui-nest-bar input[type="search"]');
    const size = box.querySelector(':scope > .ui-nest-bar select[data-nest-size]');
    return {
      nest: true, name: box.getAttribute('data-nest-name'), rows: rows.length, shown: shown.map((r) => Array.from(r.cells).map(text)), status: text(box.querySelector('.ui-status')), live: box.querySelector('.ui-status').getAttribute('aria-live'),
      pager: !pager.hidden, pagerLabel: pager.getAttribute('aria-label'), pages: Array.from(pager.querySelectorAll('.ui-pager-page')).map((b) => b.textContent + (b.getAttribute('aria-current') ? '*' : '')),
      search: q.getAttribute('aria-label'), value: q.value, uiSearch: q.hasAttribute('data-ui-search'),
      size: size.closest('label[hidden], nav[hidden], .ui-nest-bar[hidden]') ? null : { label: size.getAttribute('aria-label'), value: size.value, options: Array.from(size.options).map((o) => o.textContent).join('/') },
      filters: Array.from(box.querySelectorAll(':scope > .ui-nest-bar select[data-nest-col]')).map((s) => ({ label: s.getAttribute('aria-label'), value: s.value, options: Array.from(s.options).map((o) => o.textContent) })),
      none: t.querySelector('tr.ui-nest-none') ? text(t.querySelector('tr.ui-nest-none')) : '',
      links: shown.map((r) => { const b = r.querySelector('button[data-tab]'); return b ? { text: text(b), tab: b.getAttribute('data-tab'), sub: b.getAttribute('data-sub-tab'), query: b.getAttribute('data-query'), aria: b.getAttribute('aria-label') } : null; }),
      height: document.documentElement.scrollHeight,
    };
  }, sel);
  const act = async (frame, sel, what, value) => {
    await frame.evaluate(({ sel, what, value }) => {
      const box = document.querySelector(sel).closest('.ui-nest');
      const fire = (el, type) => el.dispatchEvent(new Event(type, { bubbles: true }));
      if (what === 'search') { const q = box.querySelector('input[type="search"]'); q.value = value; fire(q, 'input'); }
      else if (what === 'size') { const s = box.querySelector('select[data-nest-size]'); s.value = String(value); fire(s, 'change'); }
      else if (what === 'filter') { const s = Array.from(box.querySelectorAll('select[data-nest-col]')).find((x) => x.getAttribute('aria-label').startsWith(value[0] + ',')); s.value = Array.from(s.options).find((o) => o.textContent === value[1]).value; fire(s, 'change'); }
      else if (what === 'page') box.querySelector(`nav.ui-nest-pager button[aria-label="Page ${value}"]`).click();
    }, { sel, what, value });
    await sleep(what === 'search' ? 320 : 120);
  };
  // the table of a section of the detail on show, marked for the selectors above
  const probe = async (frame, title) => {
    await frame.evaluate((title) => {
      const view = document.querySelector('.ui-detail:not([hidden])');
      const sec = Array.from(view.querySelectorAll('details.ui-detail-section')).find((d) => d.querySelector('summary .ui-card-title span').textContent.trim() === title);
      const t = sec && sec.querySelector('table'); if (t) t.setAttribute('data-probe', title);
    }, title);
    return `table[data-probe="${title}"]`;
  };
  const openDetail = async (frame, key) => { const ok = await frame.evaluate((key) => window.diagDetail.open(key), key); await sleep(350); return ok; };
  const styleOf = (frame, sel) => frame.evaluate((sel) => { const el = document.querySelector(sel); if (!el) return null; const cs = getComputedStyle(el); return ['color', 'backgroundColor', 'borderTopColor', 'borderTopWidth', 'borderTopLeftRadius', 'fontSize', 'fontFamily', 'fontWeight'].map((p) => cs[p]).join(' | '); }, sel);
  const shot = async (page, name) => { if (OUT) await page.screenshot({ path: path.join(OUT, name + '.png'), fullPage: false }); };

  if (SCENARIOS && REPORTS.some((r) => r.type === 'sosreport')) {
    for (const theme of ['dark', 'light']) {
      const { context, page, errors, opened } = await open(theme, PLANTED);
      check(`${theme}: the sosreport with the larger listings opens`, opened);
      // ---- a Security check's Found table ----
      let frame = await openTab(page, PLANTED, 'sec_logins');
      check(`${theme}: Security > Logins opens`, !!frame);
      if (frame) {
        check(`${theme}: L1's detail opens`, await openDetail(frame, 'L1'));
        const found = await probe(frame, 'Found');
        const first = await nestOf(frame, found);
        const total = first && first.rows;
        check(`${theme}: L1 > Found (${total} rows): the first page of 25, "Showing 1–25 of ${total} rows", the pager with page 1 current, rows per page 25 / 50 / 100 / All`,
          !!first && first.nest && total > NEST_PAGE && first.shown.length === 25 && first.status === `Showing 1–25 of ${total} rows` && first.live === 'polite' && first.pager && first.pages[0] === '1*' && first.pages.length === Math.ceil(total / 25)
          && first.size && first.size.options === '25/50/100/All' && first.size.value === '25', JSON.stringify(first && { ...first, shown: first.shown.length, links: 0 }));
        check(`${theme}: its controls are named after the table: "Search Found", "Rows per page, Found", "Pages, Found"; the field is not the page's search (a Findings link never fills it)`,
          !!first && first.name === 'Found' && first.search === 'Search Found' && first.size.label === 'Rows per page, Found' && first.pagerLabel === 'Pages, Found' && !first.uiSearch, JSON.stringify(first && [first.name, first.search, first.size, first.pagerLabel]));
        check(`${theme}: every row of the page has its "Open logs" link (the Logs column), named by its file, filtered by the row's address`,
          !!first && first.links.every((l, i) => l && l.text === 'Open logs' && l.tab === 'log_collection' && l.sub === 'log_viewer' && l.aria === 'Open logs: var/log/secure' && l.query === 'sources=secure%2Celse%3Adefault&q=' + first.shown[i][1]), JSON.stringify(first && first.links.slice(0, 2)));
        // the controls look like the list's own (the same shared classes): the same computed design in this theme
        const box = `.ui-nest:has(${found})`;
        const same = [[box + ' input[type="search"]', '#kindSearchInput'], [box + ' select[data-nest-size]', '#kindPageSizeSelect'], [box + ' .ui-status', '#filteredKindCount']];
        const styles = [];
        for (const [a, b] of same) styles.push([await styleOf(frame, a), await styleOf(frame, b)]);
        check(`${theme}: the search field, the select and the status text have the computed colours, border, radius and font of the list's own controls`, styles.every(([a, b]) => a && a === b), JSON.stringify(styles));
        await shot(page, `${theme}-security-found-page1`);
        // page 2, from the keyboard: the last link of the table, Tab to the pager, to "Page 2", Enter
        await frame.evaluate((sel) => { const t = document.querySelector(sel); const links = Array.from(t.querySelectorAll('tbody tr:not([hidden]) button[data-tab]')); links[links.length - 1].focus(); }, found);
        const walked = [];
        for (let i = 0; i < 3; i++) { await page.keyboard.press('Tab'); walked.push(await frame.evaluate(() => { const a = document.activeElement; return (a.getAttribute('aria-label') || a.title || a.textContent || a.tagName).trim() + (a.closest('.ui-nest-pager') ? ' @pager' : ''); })); if (walked[walked.length - 1] === 'Page 2 @pager') break; }
        await page.keyboard.press('Enter'); await sleep(150);
        const second = await nestOf(frame, found);
        const focus = await frame.evaluate(() => { const a = document.activeElement; return (a.getAttribute('aria-label') || '') + (a.getAttribute('aria-current') ? '*' : '') + (a.closest('.ui-nest-pager') ? ' @pager' : ''); });
        check(`${theme}: Tab reaches the pager after the table, Enter on "Page 2" shows rows 26–${Math.min(50, total)} and the keyboard stays on the pager`,
          walked[walked.length - 1] === 'Page 2 @pager' && !!second && second.status === `Showing 26–${Math.min(50, total)} of ${total} rows` && second.shown.length === Math.min(50, total) - 25 && second.pages[1] === '2*' && focus === 'Page 2* @pager'
          && second.shown.every((r) => !first.shown.some((f) => f[1] === r[1])), JSON.stringify({ walked, focus, status: second && second.status, shown: second && second.shown.length }));
        check(`${theme}: the rows of page 2 keep their "Open logs" links`, !!second && second.links.length > 0 && second.links.every((l, i) => l && l.text === 'Open logs' && l.query.endsWith('&q=' + second.shown[i][1])), JSON.stringify(second && second.links.slice(0, 2)));
        // the search: over all the rows, back on page 1, "filtered from"
        await act(frame, found, 'search', '192.0.2.11');
        const searched = await nestOf(frame, found);
        check(`${theme}: the search finds the rows on any page ("192.0.2.11": .11x), counts them and says what it filtered from; one page, no pager`,
          !!searched && searched.shown.length === 10 && searched.shown.every((r) => r[1].startsWith('192.0.2.11')) && searched.status === `Showing 1–10 of 10 rows (filtered from ${total})` && !searched.pager, JSON.stringify(searched && { status: searched.status, shown: searched.shown.map((r) => r[1]), pager: searched.pager }));
        await act(frame, found, 'search', 'no-such-address');
        const none = await nestOf(frame, found);
        check(`${theme}: a search without a match: "No matching rows" in the table, "No rows" in the status`, !!none && none.shown.length === 0 && none.none === 'No matching rows' && /^No rows \(filtered from/.test(none.status), JSON.stringify(none && [none.none, none.status]));
        await act(frame, found, 'search', '');
        await act(frame, found, 'size', 50);
        const fifty = await nestOf(frame, found);
        check(`${theme}: rows per page 50: ${Math.min(50, total)} rows on show`, !!fifty && fifty.shown.length === Math.min(50, total) && fifty.status === `Showing 1–${Math.min(50, total)} of ${total} rows` && !fifty.none, JSON.stringify(fifty && fifty.status));
        // "Open logs" still opens the Log Viewer
        await frame.evaluate((sel) => document.querySelector(sel).querySelector('tbody tr:not([hidden]) button[data-tab]').click(), found);
        const viewer = await frameFor(page, 'log_viewer');
        check(`${theme}: a click on "Open logs" opens Log Collection > Log Viewer`, !!viewer);
        // ---- a column select: L6's accounts and groups ----
        frame = await openTab(page, PLANTED, 'sec_logins');
        check(`${theme}: L6's detail opens`, !!frame && await openDetail(frame, 'L6'));
        const l6 = await probe(frame, 'Found');
        const before = await nestOf(frame, l6);
        const kind = before && before.filters.find((f) => f.label === 'Kind, Found');
        check(`${theme}: L6 > Found (${before && before.rows} rows): a select for Kind (All / Account / Group), none for Name, What or the Logs links`,
          !!before && before.nest && !!kind && kind.options.join('/') === 'All/Account/Group' && !before.filters.some((f) => /^(Name|What|Logs),/.test(f.label)), JSON.stringify(before && before.filters));
        await act(frame, l6, 'page', 2);
        await act(frame, l6, 'filter', ['Kind', 'Group']);
        const groups = await nestOf(frame, l6);
        check(`${theme}: Kind = Group narrows the rows to the groups, from page 1, and the status says so`, !!groups && groups.shown.length > 0 && groups.shown.every((r) => r[0] === 'Group') && groups.shown.length <= 25 && new RegExp(`^Showing 1–${groups.shown.length} of (\\d+) rows \\(filtered from ${before.rows}\\)$`).test(groups.status)
          && Number(/of (\d+) rows/.exec(groups.status)[1]) >= PLANT.groups && Number(/of (\d+) rows/.exec(groups.status)[1]) < before.rows, JSON.stringify(groups && { status: groups.status, kinds: Array.from(new Set(groups.shown.map((r) => r[0]))) }));
        await act(frame, l6, 'search', 'exgroup07');
        const one = await nestOf(frame, l6);
        check(`${theme}: the search and the select work together (Group + "exgroup07": one row)`, !!one && one.shown.length === 1 && one.shown[0][1] === 'exgroup07', JSON.stringify(one && one.shown));
        await shot(page, `${theme}-security-found-filter`);
        // the detail is drawn anew when it is opened again (as its folded sections are): the table starts over
        await frame.evaluate(() => window.diagDetail.back()); await sleep(200);
        await openDetail(frame, 'L6');
        const again = await nestOf(frame, await probe(frame, 'Found'));
        check(`${theme}: Back and the detail again: drawn anew like the rest of the detail, the table on page 1 without a search or filter`, !!again && again.value === '' && again.filters.every((f) => f.value === '') && again.shown.length === 25, JSON.stringify(again && [again.value, again.status]));
        // a small table of the same page stays as it was
        await frame.evaluate(() => window.diagDetail.back()); await sleep(200);
        const smallKey = await frame.evaluate(() => { const keys = Array.from(document.querySelectorAll('tbody tr[data-detail]')).map((r) => r.getAttribute('data-detail')); return keys.find((k) => k !== 'L1' && k !== 'L6' && k !== 'L11' && k !== 'L12'); });
        await openDetail(frame, smallKey);
        const small = await frame.evaluate(() => { const v = document.querySelector('.ui-detail:not([hidden])'); return Array.from(v.querySelectorAll('table')).map((t) => ({ rows: t.tBodies[0].rows.length, nest: !!t.closest('.ui-nest') })); });
        check(`${theme}: a check with a small Found table (${smallKey}: ${small.map((s) => s.rows).join(', ')} rows) has no control`, small.length > 0 && small.every((s) => s.rows <= NEST_SEARCH && !s.nest), JSON.stringify(small));
      }
      // ---- Open Files > File watchers ----
      frame = await openTab(page, PLANTED, 'open_files');
      check(`${theme}: System > Open Files opens`, !!frame);
      if (frame) {
        await frame.evaluate(() => document.querySelector('#of-views [data-view="inotify"]').click()); await sleep(900);
        const P = '#inotifyProcesses', L = '#inotifyLog';
        const procs = await nestOf(frame, P);
        check(`${theme}: Watchers by process (${procs && procs.rows} rows): the shared nested table - page 1 of 25, the pager, "Search Watchers by process", a select for User, none for the numbers or the process links`,
          !!procs && procs.nest && procs.rows === 5 + PLANT.watchers && procs.shown.length === 25 && procs.status === `Showing 1–25 of ${procs.rows} rows` && procs.pager && procs.search === 'Search Watchers by process' && procs.name === 'Watchers by process'
          && procs.filters.map((f) => f.label).join(';') === 'User, Watchers by process', JSON.stringify(procs && { status: procs.status, name: procs.name, filters: procs.filters, shown: procs.shown.length }));
        const allHeight = await (async () => { await act(frame, P, 'size', -1); await act(frame, L, 'size', -1); const h = (await nestOf(frame, P)).height; await act(frame, P, 'size', 25); await act(frame, L, 'size', 25); return h; })();
        const pagedHeight = (await nestOf(frame, P)).height;
        check(`${theme}: paged, the page is shorter than with every row on it (${pagedHeight} px against ${allHeight} px)`, pagedHeight < allHeight - 400, `${pagedHeight} / ${allHeight}`);
        await act(frame, P, 'search', 'exw001');
        const found = await nestOf(frame, P);
        const log0 = await nestOf(frame, L);
        check(`${theme}: its search narrows the processes ("exw001": exw0010 to exw0019)`, !!found && found.shown.length === 10 && found.shown.every((r) => r[0].startsWith('exw001')) && found.status === `Showing 1–10 of 10 rows (filtered from ${procs.rows})`, JSON.stringify(found && [found.status, found.shown.map((r) => r[0])]));
        check(`${theme}: Log messages (${log0 && log0.rows} rows, the log lines of a limit that was hit): paged on its own - page 1 of 25 whatever the other table searches for; selects for Program and Limit`,
          !!log0 && log0.nest && log0.name === 'Log messages' && log0.rows > PLANT.messages && log0.shown.length === 25 && log0.value === '' && log0.status === `Showing 1–25 of ${log0.rows} rows` && log0.pager
          && log0.filters.map((f) => f.label).join(';') === 'Program, Log messages;Limit, Log messages', JSON.stringify(log0 && { status: log0.status, filters: log0.filters, value: log0.value }));
        await act(frame, L, 'filter', ['Limit', 'watcher limit (EMFILE)']);
        const emfile = await nestOf(frame, L);
        const stillFound = await nestOf(frame, P);
        check(`${theme}: Limit = watcher limit narrows the messages; the processes keep their own search`, !!emfile && emfile.shown.length > 0 && emfile.shown.every((r) => r[2] === 'watcher limit (EMFILE)') && new RegExp(`\\(filtered from ${log0.rows}\\)$`).test(emfile.status) && stillFound.value === 'exw001' && stillFound.shown.length === 10,
          JSON.stringify(emfile && [emfile.status, stillFound.value]));
        await shot(page, `${theme}-open-files-watchers`);
        // a sort keeps the page: the shared sorter orders all the rows, the nested table shows the first 25 of the new order
        await act(frame, P, 'search', '');
        await frame.evaluate(() => document.querySelector('#inotifyProcesses thead th[data-key="command"]').click()); await sleep(250);
        const sorted = await nestOf(frame, P);
        const names = sorted ? sorted.shown.map((r) => r[0]) : [];
        check(`${theme}: a sort by Command orders every row and the first page shows the first 25 of that order`, names.length === 25 && names.every((n, i) => !i || names[i - 1].localeCompare(n, undefined, { numeric: true, sensitivity: 'base' }) <= 0) && sorted.status === `Showing 1–25 of ${procs.rows} rows`, JSON.stringify(names.slice(0, 6)));
        await act(frame, P, 'page', 2);
        const pid = await frame.evaluate(() => { const b = document.querySelector('#inotifyProcesses tbody tr:not([hidden]) [data-of-pid]'); const id = b.getAttribute('data-of-pid'); b.click(); return id; }); await sleep(900);
        const jumped = await frame.evaluate(() => ({ files: !document.getElementById('of-files-panel').hidden, watchers: document.getElementById('of-inotify-view').hidden, pid: document.getElementById('ofPid').value }));
        check(`${theme}: a process link on page 2 still shows that process's open files`, jumped.files && jumped.watchers && jumped.pid === pid, JSON.stringify({ jumped, pid }));
      }
      check(`${theme}: no page error (sosreport scenarios)`, errors.length === 0, errors.join(' | '));
      await context.close();
    }
  }

  if (SCENARIOS && REPORTS.some((r) => r.type === 'mustgather')) {
    const MG = REPORTS.find((r) => r.type === 'mustgather');
    const { context, page, errors, opened } = await open('dark', MG);
    check('the mock must-gather opens', opened);
    // ---- a kind's detail table ----
    let frame = await openTab(page, MG, 'securitycontextconstraints');
    check('Workloads > SecurityContextConstraints opens', !!frame);
    if (frame) {
      check('restricted-v2\'s detail opens', await openDetail(frame, 'restricted-v2'));
      const T = await probe(frame, 'Pods admitted');
      const first = await nestOf(frame, T);
      check(`restricted-v2 > Pods admitted (${first && first.rows} rows): page 1 of 25, two pages, "Search Pods admitted", a select for Namespace`,
        !!first && first.nest && first.rows > NEST_PAGE && first.rows <= 50 && first.shown.length === 25 && first.pages.join(',') === '1*,2' && first.search === 'Search Pods admitted' && first.status === `Showing 1–25 of ${first.rows} rows`
        && first.filters.some((f) => f.label === 'Namespace, Pods admitted'), JSON.stringify(first && { status: first.status, pages: first.pages, filters: first.filters.map((f) => f.label) }));
      await act(frame, T, 'page', 2);
      const second = await nestOf(frame, T);
      check('page 2 has the rest, each pod still a link to its detail', !!second && second.shown.length === first.rows - 25 && second.status === `Showing 26–${first.rows} of ${first.rows} rows` && second.links.every((l) => l && l.tab === 'workloads' && l.sub === 'pod' && /^detail=/.test(l.query)), JSON.stringify(second && [second.status, second.links[0]]));
      const ns = first.filters.find((f) => f.label === 'Namespace, Pods admitted').options[1];
      await act(frame, T, 'filter', ['Namespace', ns]);
      const narrowed = await nestOf(frame, T);
      check(`Namespace = ${ns} narrows the pods`, !!narrowed && narrowed.shown.length > 0 && narrowed.shown.length < first.rows && narrowed.shown.every((r) => r[0] === ns) && narrowed.status.endsWith(`(filtered from ${first.rows})`), JSON.stringify(narrowed && narrowed.status));
      await shot(page, 'dark-mustgather-scc-pods');
      // a long list folds
      const list = await frame.evaluate(() => {
        const ul = window.diagDetail.list(Array.from({ length: 20 }, (_, i) => 'item ' + i)); document.querySelector('.ui-detail:not([hidden]) .ui-detail-body').appendChild(ul);
        const items = () => Array.from(ul.children).filter((li) => !li.classList.contains('ui-list-more-item') && !li.hidden).length; const b = ul.querySelector('.ui-list-more');
        const a = [items(), b.textContent, b.getAttribute('aria-expanded'), b.tabIndex]; b.click(); const c = [items(), b.textContent, b.getAttribute('aria-expanded')]; b.click(); const d = items();
        const short = window.diagDetail.list(['a', 'b']); ul.remove();
        return { a, c, d, short: short.querySelectorAll('button').length };
      });
      check('a list of 20 values in a detail shows 15 and "Show 5 more" (a button, aria-expanded); "Show less" folds it again; a short list has no button', list.a.join('|') === '15|Show 5 more|false|0' && list.c.join('|') === '20|Show less|true' && list.d === 15 && list.short === 0, JSON.stringify(list));
    }
    // ---- a row's details: closed and opened again, the table keeps its search ----
    frame = await openTab(page, MG, 'nmstate');
    check('Network > Node network (nmstate) opens', !!frame);
    if (frame) {
      const kept = await frame.evaluate(async () => {
        const wait = (ms) => new Promise((r) => setTimeout(r, ms));
        const t = Array.from(document.querySelectorAll('.ui-xrow-body table')).find((x) => x.closest('.ui-nest') && x.tBodies[0].rows.length > 10);
        if (!t) return null;
        const row = t.closest('tr.ui-xrow-panel').previousElementSibling;
        window.diagTables.open(row, true); await wait(50);
        const box = t.closest('.ui-nest'); const q = box.querySelector('input[type="search"]');
        const all = Array.from(t.tBodies[0].rows).length; const word = t.tBodies[0].rows[0].cells[0].textContent.trim();
        q.value = word; q.dispatchEvent(new Event('input', { bubbles: true })); await wait(300);
        const shown = () => Array.from(t.tBodies[0].rows).filter((r) => !r.hidden).length;
        const a = shown();
        window.diagTables.open(row, false); await wait(50); const closed = t.closest('tr.ui-xrow-panel').hidden;
        window.diagTables.open(row, true); await wait(50);
        return { all, a, closed, b: shown(), value: q.value, word, label: q.getAttribute('aria-label'), pager: !box.querySelector('nav.ui-nest-pager').hidden, size: !box.querySelector('select[data-nest-size]').closest('label[hidden], nav[hidden], .ui-nest-bar[hidden]') };
      });
      check('a table of 11 to 25 rows in a row\'s details: the search alone (no pager, no rows per page); the row closed and opened again keeps the search and its rows',
        !!kept && kept.all > NEST_SEARCH && kept.all <= NEST_PAGE && kept.a < kept.all && kept.a > 0 && kept.closed && kept.b === kept.a && kept.value === kept.word && /^Search \S/.test(kept.label) && !kept.pager && !kept.size, JSON.stringify(kept));
    }
    check('no page error (must-gather scenarios)', errors.length === 0, errors.join(' | '));
    await context.close();
  }
  // ---------------------------------------------------------------------------
  // No blank area under a table: Network > Network Configuration (its "nmcli as collected" table of expandable
  // rows, each with a nested table), in every state a reader gets it into
  // ---------------------------------------------------------------------------
  // what takes room without showing anything, in px, for every table on show: under the last row inside the table's
  // box, inside the table (its height against its rows'), inside an open row's details (the panel against its
  // content), under a nested table's pager; and the frame against its document
  const slack = (frame) => frame.evaluate(() => {
    const vis = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
    const stacked = document.documentElement.clientWidth <= 640;
    const out = [];
    const note = (what, where, px, extra) => { if (px > 12) out.push(`${what} ${where}: ${Math.round(px)} px${extra ? ' ' + extra : ''}`); };
    document.querySelectorAll('#diagnostics-content table').forEach((t) => {
      if (!vis(t)) return;
      const where = '#' + (t.id || t.className.split(' ').slice(0, 2).join('.')) + (t.closest('.ui-xrow-body') ? ' in ' + (t.closest('.ui-nest') ? t.closest('.ui-nest').getAttribute('data-nest-name') : 'a row') : '');
      const wrap = t.parentElement.classList.contains('ui-table-wrap') ? t.parentElement : t;
      const rows = Array.from(t.tBodies[0] ? t.tBodies[0].rows : []).filter(vis);
      const last = rows[rows.length - 1]; if (!last) return;
      const head = t.tHead ? t.tHead.getBoundingClientRect().height : 0;
      note('under the last row of', where, wrap.getBoundingClientRect().bottom - last.getBoundingClientRect().bottom);
      note('table taller than its rows', where, t.getBoundingClientRect().height - head - rows.reduce((s, r) => s + r.getBoundingClientRect().height, 0));
      note('box scrolls down', where, wrap.scrollHeight - wrap.clientHeight);
      rows.forEach((r) => {
        if (!r.classList.contains('ui-xrow-panel')) return;
        const body = r.querySelector('.ui-xrow-body'); if (!body) return;
        note('panel taller than its details in', where, r.getBoundingClientRect().height - body.getBoundingClientRect().height - 40);
        const kids = Array.from(body.children).filter(vis); const lk = kids[kids.length - 1];
        if (lk) note('details taller than their content in', where, body.getBoundingClientRect().bottom - lk.getBoundingClientRect().bottom - 24, lk.className);
      });
    });
    // a cell that cuts its content (overflow hidden and more content than room), and a row far taller than the
    // tallest content any of its cells shows
    document.querySelectorAll('#diagnostics-content table').forEach((t) => {
      if (!vis(t)) return;
      const where = '#' + (t.id || t.className.split(' ').slice(0, 2).join('.'));
      Array.from(t.rows).filter(vis).forEach((r) => {
        if (r.classList.contains('ui-xrow-panel')) return;
        let tallest = 0;
        if (stacked) return;   // under 640 px a row is a block of stacked cells
        Array.from(r.cells).filter(vis).forEach((c) => {
          // a cell that reaches past a box that cuts what leaves it (overflow hidden, no scrollbar): hidden content
          for (let a = c.parentElement; a && a !== document.body; a = a.parentElement) {
            const ox = getComputedStyle(a).overflowX;
            if (ox === 'visible') continue;
            if ((ox === 'hidden' || ox === 'clip') && c.getBoundingClientRect().right > a.getBoundingClientRect().right + 1) out.push(`a cell is cut off at the right edge of ${a.tagName.toLowerCase()}.${a.className.split(' ')[0]} (no scrollbar) in ${where}: "${c.textContent.replace(/\s+/g, ' ').trim().slice(0, 40)}" (${Math.round(c.getBoundingClientRect().right - a.getBoundingClientRect().right)} px past it)`);
            if (ox === 'auto' || ox === 'scroll') break;
          }
          const cs = getComputedStyle(c);
          const cut = (cs.overflowX !== 'visible' && c.scrollWidth > c.clientWidth + 1) || (cs.overflowY !== 'visible' && c.scrollHeight > c.clientHeight + 1);
          if (cut && !c.querySelector('.ui-clamp')) out.push(`a cell cuts its content in ${where}: "${c.textContent.replace(/\s+/g, ' ').trim().slice(0, 60)}" (${c.scrollWidth}x${c.scrollHeight} in ${c.clientWidth}x${c.clientHeight})`);
          const range = document.createRange(); range.selectNodeContents(c); tallest = Math.max(tallest, range.getBoundingClientRect().height);
        });
        if (tallest) note('row taller than what its cells show in', where, r.getBoundingClientRect().height - tallest - 16, `"${r.textContent.replace(/\s+/g, ' ').trim().slice(0, 50)}"`);
      });
    });
    document.querySelectorAll('#diagnostics-content .ui-nest').forEach((box) => {
      if (!vis(box)) return;
      const kids = Array.from(box.children).filter(vis); const lk = kids[kids.length - 1];
      note('nested table box taller than its content', box.getAttribute('data-nest-name'), box.getBoundingClientRect().bottom - lk.getBoundingClientRect().bottom);
    });
    const root = document.querySelector('#diagnostics-content');
    const tops = Array.from(root.querySelectorAll('.panel, .ui-findings')).filter(vis);
    const bottom = Math.max(...tops.map((p) => p.getBoundingClientRect().bottom + window.scrollY));
    note('document taller than its last card', 'the page', document.documentElement.scrollHeight - bottom - 60);
    return { out, doc: document.documentElement.scrollHeight };
  });
  const frameSlack = async (page, frame, state) => {
    const s = await slack(frame);
    const outer = await page.evaluate(() => { const f = document.querySelector('iframe[title="Diagnostics content"]'); return f ? f.getBoundingClientRect().height : 0; });
    if (outer - s.doc > 60) s.out.push(`the frame is ${Math.round(outer - s.doc)} px taller than its document (${Math.round(outer)} against ${s.doc})`);
    return s.out.map((l) => `[${state}] ${l}`);
  };
  async function frameWidth(page, fw) {
    await page.evaluate(() => { const f = document.querySelector('iframe[title="Diagnostics content"]'); if (f.dataset.w === undefined) f.dataset.w = f.style.width; });
    // up to 1360: the frame alone is narrowed in a 1360 window; wider: the window grows (the frame takes what the sidebar leaves)
    await page.setViewportSize({ width: Math.max(1360, fw), height: 1000 });
    await page.evaluate((fw) => { const f = document.querySelector('iframe[title="Diagnostics content"]'); f.style.width = fw >= 1360 ? f.dataset.w : fw + 'px'; }, fw);
    await sleep(900);
  }
  if (NETCFG && REPORTS.some((r) => r.type === 'sosreport')) {
    const SOS = REPORTS.find((r) => r.type === 'sosreport');
    for (const theme of (process.env.NESTED_THEMES || 'dark,light').split(',')) {
      const { context, page, errors, opened } = await open(theme, SOS);
      check(`${theme}: the mock sosreport opens (Network Configuration)`, opened);
      const frame = await openTab(page, SOS, 'network_config');
      check(`${theme}: Network > Network Configuration opens`, !!frame);
      if (frame) {
        for (const width of [1360, 1024, 420, 1920, 2560, 1360]) {   // narrow first, then wide: the window widened without a reload
          await frameWidth(page, width);
          const found = [];
          const wideChecks = [];
          const step = async (state, fn, wait = 350) => { if (fn) await frame.evaluate(fn); await sleep(wait); found.push(...await frameSlack(page, frame, state)); if (OUT && process.env.NESTED_SHOTS_ALL) await page.screenshot({ path: path.join(OUT, `${theme}-netcfg-${width}-${state.replace(/\W+/g, '-')}.png`), fullPage: true }); };
          const DEV = 'nmcli_dev_show';   // the capture with the largest nested table (78 rows: paged)
          await frame.evaluate(() => { document.querySelectorAll('tr.ui-xrow.ui-open').forEach((r) => window.diagTables.open(r, false)); });
          await step('every row closed');
          await step('one row open (a paged nested table)', () => { const r = Array.from(document.querySelectorAll('#nc-nmcli tr.nc-row')).find((x) => { const t = x.nextElementSibling.querySelector('table'); return t && t.tBodies[0].rows.length > 25; }); window.diagTables.open(r, true); r.scrollIntoView({ block: 'start' }); });
          const N = '#nc-nmcli tr.ui-open + tr.ui-xrow-panel .ui-nest';
          await step('its last page', () => { const b = document.querySelectorAll('#nc-nmcli tr.ui-open + tr.ui-xrow-panel .ui-nest nav.ui-nest-pager .ui-pager-page'); b[b.length - 1].click(); });
          await step('a search narrowing it to a few rows', () => { const q = document.querySelector('#nc-nmcli tr.ui-open + tr.ui-xrow-panel .ui-nest input[type="search"]'); q.value = 'GENERAL.MTU'; q.dispatchEvent(new Event('input', { bubbles: true })); }, 500);
          await step('a search without a match', () => { const q = document.querySelector('#nc-nmcli tr.ui-open + tr.ui-xrow-panel .ui-nest input[type="search"]'); q.value = 'no such key'; q.dispatchEvent(new Event('input', { bubbles: true })); }, 500);
          await step('the search cleared, every row on one page', () => { const box = document.querySelector('#nc-nmcli tr.ui-open + tr.ui-xrow-panel .ui-nest'); const q = box.querySelector('input[type="search"]'); q.value = ''; q.dispatchEvent(new Event('input', { bubbles: true })); const s = box.querySelector('select[data-nest-size]'); s.value = '-1'; s.dispatchEvent(new Event('change', { bubbles: true })); }, 500);
          await step('back to pages of 25', () => { const s = document.querySelector('#nc-nmcli tr.ui-open + tr.ui-xrow-panel .ui-nest select[data-nest-size]'); s.value = '25'; s.dispatchEvent(new Event('change', { bubbles: true })); });
          await step('the row closed again', () => { document.querySelectorAll('#nc-nmcli tr.ui-xrow.ui-open').forEach((r) => window.diagTables.open(r, false)); });
          await step('the widest capture open (nmcli -f all con: 15 columns, the last one FILENAME)', () => { const r = Array.from(document.querySelectorAll('#nc-nmcli tr.nc-row')).find((x) => x.getAttribute('data-nc-key') === 'nmcli_-f_all_con'); window.diagTables.open(r, true); r.scrollIntoView({ block: 'start' }); }, 600);
          if (OUT) await frame.locator('#nc-nmcli tr.ui-open + tr.ui-xrow-panel').first().screenshot({ path: path.join(OUT, `${theme}-netcfg-${width}-nmcli-all-con.png`) }).catch(() => {});
          // the 15-column capture: in its own scroll box (the shared table box), scrolling sideways when it is wider than
          // the panel and not when it fits; the FILENAME paths on a line or two, never a character a line
          const wideOne = await frame.evaluate(() => {
            const t = document.querySelector('#nc-nmcli tr.ui-open + tr.ui-xrow-panel table'); const wrap = t.parentElement; const cs = getComputedStyle(wrap);
            const cells = Array.from(t.tBodies[0].rows).filter((r) => !r.hidden).map((r) => r.cells[r.cells.length - 1]);
            const line = parseFloat(getComputedStyle(cells[0]).lineHeight) || 17;
            return { wrap: wrap.className, ox: cs.overflowX, border: cs.borderTopWidth, tableW: Math.round(t.getBoundingClientRect().width), room: wrap.clientWidth, scrolls: wrap.scrollWidth > wrap.clientWidth + 1, bar: wrap.offsetHeight - wrap.clientHeight, lines: Math.max(...cells.map((c) => Math.round(c.getBoundingClientRect().height / line))), fit: t.classList.contains('ui-fit') };
          });
          wideChecks.push({ width, ...wideOne });
          await step('every nmcli row open', () => document.querySelector('[data-xrow-all="open"][data-table="#nc-nmcli"]').click(), 900);
          await step('the page filtered to a few captures', () => { const f = document.getElementById('nc-filter'); f.value = 'bond0'; f.dispatchEvent(new Event('input', { bubbles: true })); }, 600);
          await step('the page filter cleared', () => { const f = document.getElementById('nc-filter'); f.value = ''; f.dispatchEvent(new Event('input', { bubbles: true })); }, 600);
          await step('every nmcli row closed', () => document.querySelector('[data-xrow-all="close"][data-table="#nc-nmcli"]').click(), 900);
          await step('every interface and profile open', () => { document.querySelectorAll('[data-xrow-all="open"]').forEach((b) => { if (b.getAttribute('data-table') !== '#nc-nmcli') b.click(); }); }, 900);
          await step('every row closed at the end', () => { document.querySelectorAll('[data-xrow-all="close"]').forEach((b) => b.click()); }, 900);
          const w1 = wideChecks[0];
          check(`${theme}: at ${width} "nmcli -f all con" sits in its own table box (plain: no border), which scrolls sideways with a scrollbar of its own when the table is wider than the panel (${w1 && w1.tableW} px in ${w1 && w1.room}) and has none when it fits; its FILENAME paths wrap in view on at most 3 lines`,
            !!w1 && /\bui-table-wrap\b/.test(w1.wrap) && /\bui-table-wrap-plain\b/.test(w1.wrap) && (w1.ox === 'auto' || w1.ox === 'scroll') && w1.border === '0px' && !w1.fit && (width <= 640 || (w1.scrolls === (w1.tableW > w1.room + 1) && (w1.scrolls ? w1.bar >= 8 : w1.bar === 0) && w1.lines <= 3)), JSON.stringify(w1));
          check(`${theme}: Network Configuration at ${width}: no blank area under a table, in a row's details, under a nested table or under the page in any of 14 states (closed, open, paged, last page, searched, no match, all rows, filtered, expanded, collapsed)`, found.length === 0, Array.from(new Set(found)).join('\n'));
        }
        await frameWidth(page, 1360);
      }
      check(`${theme}: no page error (Network Configuration)`, errors.length === 0, errors.join(' | '));
      await context.close();
    }
  }
} catch (e) {
  check('the test ran to its end', false, e && e.stack || String(e));
} finally {
  await stop();
}
console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
