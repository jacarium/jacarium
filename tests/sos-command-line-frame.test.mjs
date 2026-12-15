#!/usr/bin/env node
/*
 * System > Command Line of a sosreport in the real Diagnostics frame (parsers/sosreport/commands.py).
 *
 * Static: the tab is registered in the System group with an icon the sidebar maps; the template is on the shared
 * pieces (findings strip, card title, filter bar, the filter-and-page function of diagnostics-ui.js that System
 * > Package Changes uses, the shared sort and pager) with no style, colour or markup built from strings of its own.
 *
 * Browser (the app in Vite, playwright-core, the mock sosreport rendered through Flask), dark and light: the sidebar
 * lists the tab after Package Changes; the Findings strip counts the commands; the table is newest first, 50 rows a
 * page with the pager; the search, the Source, User, As and Date selects narrow it and both counts follow; a column
 * sorts; the planted password is nowhere in the frame and <redacted> stands in its place; a long command is cut to
 * the cell with the whole text in its title; the card's header is its title and count alone (no list of files) and the
 * title-to-filter gap is the one of Package Changes > Transactions; "Open logs" asks for the Log Viewer with the line's file, minute and
 * process id; no horizontal overflow at 1360 and 420. Over the quiet report cron's commands alone; over a report
 * that holds nothing the Findings strip alone, at Info level.
 *
 * Nothing here copies to the clipboard, and the only processes started are this test's own Vite and Chromium.
 *
 *   node tests/sos-command-line-frame.test.mjs    env: SMOKE_PORT, COMMAND_LINE_OUT (screenshots), SKIP_BROWSER_TESTS=1 (static only)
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
const KEY = 'commands', GROUP = 'System', LABEL = 'Command Line', AFTER = 'Package Changes';
const SECRET = 'EXAMPLE-not-a-real-password-91c2';

// ---------------------------------------------------------------------------
// Static
// ---------------------------------------------------------------------------
{
  const registry = read('backend/log_viewer.py');
  const jsx = read('src/components/DiagnosticsPage.jsx');
  const icon = (/'commands': \{\s*'module': 'parsers\.sosreport\.commands',\s*'icon': '(fa[srb] fa-[a-z0-9-]+)',\s*'label': 'Command Line'/.exec(registry) || [])[1];
  check('System > Command Line is registered on its own parser with an icon the sidebar maps', icon === 'fas fa-terminal' && jsx.includes(`'${icon}':`), String(icon));
  const tpl = read('backend/templates/tabs/sosreport_commands.html');
  const pieces = ['ui.card_title(', 'ui.filter_bar(', 'ui.search(', 'ui.rows(', 'window.diagPager.paged', 'class="ui-cmd"', 'class="ui-link"'];
  check(`the template is on the shared pieces (${pieces.length} of them, the findings strip first) with no style, colour, Font Awesome or markup built from strings`,
    tpl.includes('ui.findings(') && pieces.every((s) => tpl.includes(s)) && !/<style|style="|#[0-9a-fA-F]{6}\b|innerHTML|\bfa[srb]? fa-|\|\s*safe/.test(tpl), pieces.filter((s) => !tpl.includes(s)).join());
  check('the filter-and-page function lives once, in diagnostics-ui.js; this page and Package Changes call it', (read('backend/static/diagnostics-ui.js').match(/function paged\(/g) || []).length === 1
    && !/function paged/.test(tpl) && !/function paged/.test(read('backend/templates/tabs/sosreport_packages.html')) && read('backend/templates/tabs/sosreport_packages.html').includes('window.diagPager.paged'));
  check('the parser carries no markup', !/<(div|span|table|button)\b/.test(read('backend/parsers/sosreport/commands.py')));
}
if (process.env.SKIP_BROWSER_TESTS) { console.log(failed ? `\n${failed} check(s) failed` : '\nAll static checks passed (browser part skipped)'); process.exit(failed ? 1 : 0); }
let pw; try { pw = req('playwright-core'); } catch { console.log('SKIP: playwright-core is not installed'); process.exit(failed ? 1 : 0); }
const PYTHON = path.join(REPO, 'backend', 'venv', 'bin', 'python');
if (!fs.existsSync(PYTHON)) { console.log('SKIP: backend/venv missing - cannot render the tab'); process.exit(failed ? 1 : 0); }

// ---------------------------------------------------------------------------
// The fixture: the mock sosreports (planted, quiet) rendered through Flask; beside them a report that holds nothing
// ---------------------------------------------------------------------------
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'sos-command-line-frame-'));
const gen = spawnSync(PYTHON, [path.join(REPO, 'tests', 'fixtures', 'diagnostics-mock', 'generate.py'), '--out', work, '--no-archives'], { encoding: 'utf8' });
if (gen.status !== 0) { console.log('SKIP: could not build the synthetic diagnostics fixtures: ' + (gen.stderr || '').slice(0, 200)); process.exit(failed ? 1 : 0); }
const NAME = 'sosreport-web-01-2026-10-13-abcdef';
const QUIET = 'sosreport-web-03-2026-10-13-nothing';
const render = (fixture, out) => spawnSync(PYTHON, [path.join(REPO, 'tests', 'helpers', 'diagnostics-render.py'), '--out', out, '--fixture', fixture, '--tabs', KEY, 'packages'], { encoding: 'utf8' });
const BARE = path.join(work, 'bare', NAME);
fs.mkdirSync(path.join(BARE, 'sos_commands'), { recursive: true });
fs.writeFileSync(path.join(BARE, 'version.txt'), 'sosreport: 4.7.0\n');
const pageOf = (label, fixture, dir) => {
  const ren = render(fixture, path.join(work, dir));
  check(`the page renders through Flask over ${label}`, ren.status === 0, (ren.stderr || '').slice(-400));
  return ren.status === 0 ? { [KEY]: fs.readFileSync(path.join(work, dir, `${KEY}.html`), 'utf8'), packages: fs.readFileSync(path.join(work, dir, 'packages.html'), 'utf8') } : null;
};
const html = pageOf('the mock sosreport', path.join(work, NAME), 'html');
const quietHtml = pageOf('the quiet sosreport', path.join(work, QUIET), 'html-quiet');
const bareHtml = pageOf('a report that holds nothing', BARE, 'html-bare');
if (!html || !quietHtml || !bareHtml) { console.log(`\n${failed} check(s) failed`); process.exit(1); }
check('the journal of the mock holds the planted password and the rendered page does not', fs.readFileSync(path.join(work, NAME, 'sos_commands/logs/journalctl_--no-pager'), 'utf8').includes(SECRET) && !html[KEY].includes(SECRET));
const report = { name: NAME, path: '/tmp/sos-command-line-frame/' + NAME, type: 'sosreport', modified: 1760000000, tabs: JSON.parse(fs.readFileSync(path.join(work, 'html', 'tabs.json'), 'utf8')) };

const PORT = Number(process.env.SMOKE_PORT || 5427);
const OUT = process.env.COMMAND_LINE_OUT || '';   // screenshots when set
if (OUT) fs.mkdirSync(OUT, { recursive: true });
const vite = spawn(process.execPath, [path.join(REPO, 'node_modules', 'vite', 'bin', 'vite.js'), '--port', String(PORT), '--strictPort'], { cwd: REPO, stdio: 'ignore' });
const BASE = `http://localhost:${PORT}`;
let ready = false;
for (let i = 0; i < 240 && !ready; i++) { try { ready = (await fetch(BASE + '/')).ok; } catch { await sleep(250); } }
if (!ready) { vite.kill(); console.log('SKIP: Vite did not start'); process.exit(failed ? 1 : 0); }
let browser;
try { browser = await pw.chromium.launch(); } catch (e) { vite.kill(); console.log('SKIP: no Chromium for playwright-core: ' + e.message.slice(0, 100)); process.exit(failed ? 1 : 0); }
const stop = async () => { try { await browser.close(); } catch { /* gone */ } try { vite.kill('SIGTERM'); } catch { /* gone */ } try { fs.rmSync(work, { recursive: true, force: true }); } catch { /* left for the OS */ } };

async function open(theme, pages) {
  const context = await browser.newContext({ viewport: { width: 1360, height: 900 }, reducedMotion: 'reduce', colorScheme: theme });
  await context.addInitScript(({ theme }) => {
    try { localStorage.setItem('whatsNewLastSeen', '99.0.0'); localStorage.setItem('app-theme', JSON.stringify(theme)); localStorage.setItem('diagnosticsReportsDirectory', '/tmp/sos-command-line-frame'); localStorage.removeItem('diagnostics-page-session'); } catch { /* storage off */ }
  }, { theme });
  const loaded = [];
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
  await context.route('http://localhost:8080/load_tab', async (r) => { let body = {}; try { body = r.request().postDataJSON() || {}; } catch { /* no body */ } const key = body.sub_tab || body.tab; loaded.push(key); r.fulfill({ json: { html: pages[key] || `<div class="panel rounded-lg shadow-sm"><p>${key} (not rendered)</p></div>` } }); });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e.message)));
  await page.goto(BASE + '/', { waitUntil: 'load' }); await page.waitForTimeout(2000);
  for (let i = 0; i < 6; i++) { const b = page.getByRole('button', { name: /^Got it!$/ }); if (await b.count()) { await b.first().click().catch(() => {}); break; } await sleep(300); }
  await page.addStyleTag({ content: '*, *::before, *::after { transition: none !important; animation: none !important; caret-color: transparent !important; }' });
  await page.evaluate((t) => { document.documentElement.classList.toggle('dark', t === 'dark'); }, theme);
  await clickButton(page, 'Tools'); await sleep(400); await clickButton(page, 'Diagnostics'); await sleep(600);
  const opened = await page.waitForFunction((name) => { const b = Array.from(document.querySelectorAll('button')).find((el) => el.textContent.includes(name) && el.offsetParent); if (!b) return false; b.click(); return true; }, report.name, { timeout: 20000 }).then(() => true).catch(() => false);
  await page.waitForFunction(() => document.querySelectorAll('div.cursor-pointer span').length > 3, null, { timeout: 20000 }).catch(() => {});
  await sleep(400);
  return { context, page, errors, opened, loaded };
}
const clickButton = (page, label) => page.evaluate((label) => { const b = Array.from(document.querySelectorAll('button')).find((el) => el.textContent.trim() === label && el.offsetParent); if (!b) return false; b.click(); return true; }, label);
const clickSidebar = (page, label, after) => page.evaluate(({ label, after }) => { const all = Array.from(document.querySelectorAll('div.cursor-pointer span')); const from = after ? all.findIndex((el) => el.textContent.trim() === after) + 1 : 0; const s = all.slice(from).find((el) => el.textContent.trim() === label); if (!s) return false; s.closest('div.cursor-pointer').click(); return true; }, { label, after });
const expandGroup = (page, label) => page.evaluate((label) => { const span = Array.from(document.querySelectorAll('div.cursor-pointer span')).find((el) => el.textContent.trim() === label); const row = span && span.closest('div.cursor-pointer').parentElement; const btn = row && row.querySelector('button[title="Expand"]'); if (btn) { btn.click(); return 'expanded'; } return 'open'; }, label);
const sidebar = (page) => page.evaluate(() => Array.from(document.querySelectorAll('div.cursor-pointer span')).map((el) => el.textContent.trim()));
async function frameFor(page, key) {
  for (let i = 0; i < 80; i++) {
    const h = await page.$(`iframe[title="Diagnostics content"][data-tab="${key}"]`);
    if (h) { const f = await h.contentFrame(); if (f) { try { if (await f.evaluate(() => document.readyState === 'complete' && !!document.querySelector('#diagnostics-content'))) return f; } catch { /* navigating */ } } }
    await sleep(250);
  }
  return null;
}
async function openTab(page) {
  await expandGroup(page, GROUP); await sleep(200); await clickSidebar(page, LABEL, GROUP);
  const frame = await frameFor(page, KEY);
  if (frame) await sleep(900);
  return frame;
}
async function frameWidth(page, fw) {
  await page.evaluate(() => { const f = document.querySelector('iframe[title="Diagnostics content"]'); if (f.dataset.w === undefined) f.dataset.w = f.style.width; });
  await page.setViewportSize({ width: 1360, height: 1000 });
  await page.evaluate((fw) => { const f = document.querySelector('iframe[title="Diagnostics content"]'); f.style.width = fw >= 1360 ? f.dataset.w : fw + 'px'; }, fw);
  await sleep(600);
}
// nothing reaches past the frame's right edge, except inside a scroll box of its own
const overflow = (frame) => frame.evaluate(() => {
  const w = document.documentElement.clientWidth;
  const bad = [];
  document.body.querySelectorAll('*').forEach((el) => {
    const r = el.getBoundingClientRect();
    if (!(r.width > 0 && r.height > 0)) return;
    if (el.closest('svg') && el.tagName !== 'svg') return;
    if (r.right > w + 1) {
      let clipped = false;
      for (let p = el.parentElement; p && !clipped; p = p.parentElement) { const cs = getComputedStyle(p); if (/(auto|scroll|hidden|clip)/.test(cs.overflowX) && p.getBoundingClientRect().right <= w + 1) clipped = true; }
      if (!clipped) bad.push(el.tagName.toLowerCase() + (el.className && typeof el.className === 'string' ? '.' + el.className.split(/\s+/)[0] : '') + ' right ' + Math.round(r.right));
    }
  });
  return { w, pageOver: document.documentElement.scrollWidth > w + 1, bad: bad.slice(0, 6) };
});
const setField = (frame, id, value) => frame.evaluate(({ id, value }) => { const f = document.getElementById(id); f.value = value; f.dispatchEvent(new Event(f.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })); }, { id, value });
const j = (v) => JSON.stringify(v).slice(0, 1400);

// the page as the user reads it: the strip, the visible rows by column name, the counts, the pager, the selects
const view = (frame) => frame.evaluate(() => {
  const text = (el) => (el ? el.textContent.replace(/\s+/g, ' ').trim() : '');
  const table = document.getElementById('cmdTable');
  const cols = table ? Array.from(table.querySelectorAll('thead th')).map(text) : [];
  const at = (name) => cols.indexOf(name);
  const rows = table ? Array.from(table.querySelectorAll('tbody tr')).filter((r) => !r.hidden) : [];
  const col = (name) => rows.map((r) => (at(name) >= 0 && r.cells[at(name)] ? text(r.cells[at(name)]) : ''));
  const pager = document.getElementById('cmdPager');
  const options = (id) => Array.from(document.querySelectorAll('#' + id + ' option')).map(text).join();
  return {
    strip: Array.from(document.querySelectorAll('#diagnostics-content > .ui-findings .ui-finding')).map((li) => text(li.querySelector('.ui-badge')) + ' ' + text(li.querySelector('.ui-finding-title'))),
    cols, n: rows.length, time: col('Time'), user: col('User'), as: col('As'), source: col('Source'), command: col('Command'), result: col('Result'), logs: col('Logs'),
    count: text(document.getElementById('cmdCount')), bottom: text(document.getElementById('cmdCountBottom')),
    pager: !pager || pager.hidden ? null : Array.from(pager.querySelectorAll('.ui-pager-page')).map((b) => text(b) + (b.getAttribute('aria-current') ? '*' : '')).join(),
    sources: options('cmdSource'), users: options('cmdUser'), targets: options('cmdTarget'), periods: options('cmdPeriod'), sizes: options('cmdPageSize'),
    size: (document.getElementById('cmdPageSize') || {}).value, sort: table ? Array.from(table.querySelectorAll('thead th[aria-sort]')).map((th) => text(th) + ' ' + th.getAttribute('aria-sort')).join() : '',
    labels: ['cmdSearch', 'cmdSource', 'cmdUser', 'cmdTarget', 'cmdPeriod', 'cmdPageSize'].map((id) => { const c = document.getElementById(id); return c ? c.getAttribute('aria-label') : null; }),
    panels: document.querySelectorAll('#diagnostics-content > .panel').length, tablesN: document.querySelectorAll('#diagnostics-content table').length,
    notes: document.querySelectorAll('#diagnostics-content .ui-note').length, title: text(document.querySelector('#diagnostics-content > .panel .ui-card-title')), titleParts: document.querySelectorAll('#diagnostics-content > .panel .ui-card-title > *').length, gap: (() => { const t = document.querySelector('#diagnostics-content > .panel .ui-card-title'), b = document.querySelector('#diagnostics-content > .panel .ui-filterbar'); return t && b ? Math.round(b.getBoundingClientRect().top - t.getBoundingClientRect().bottom) : null; })(), page: text(document.getElementById('diagnostics-content')), html: document.getElementById('diagnostics-content').innerHTML.length,
    secret: document.documentElement.outerHTML.includes('EXAMPLE-not-a-real-password') || document.documentElement.outerHTML.includes('91c2'),
  };
});
const click = (frame, selector) => frame.evaluate((selector) => { const b = document.querySelector(selector); if (b) b.click(); return !!b; }, selector);
const background = (frame) => frame.evaluate(() => { const p = document.querySelector('#diagnostics-content .panel'); return p ? getComputedStyle(p).backgroundColor : ''; });

const colours = {};
try {
  for (const theme of ['dark', 'light']) {
    const { context, page, errors, opened, loaded } = await open(theme, html);
    check(`${theme}: the report opens`, opened);
    await expandGroup(page, GROUP); await sleep(300);
    const side = await sidebar(page);
    const at = side.indexOf(AFTER);
    check(`${theme}: the sidebar lists ${LABEL} in the ${GROUP} group, after ${AFTER}`, at > 0 && side[at + 1] === LABEL, side.slice(Math.max(0, at - 2), at + 4).join(' | '));
    const f = await openTab(page);
    check(`${theme}: ${GROUP} > ${LABEL} opens`, !!f);
    if (!f) { await context.close(); continue; }
    await frameWidth(page, 1360);
    let v = await view(f);
    check(`${theme}: the strip - 138 commands, 9 run as root through sudo, 6 refused or failed - all INFO, no line about masking`,
      v.strip.join('|') === 'INFO 138 commands in the logs|INFO 9 commands run as root through sudo|INFO 6 commands refused or failed' && !/secret|mask/i.test(v.strip.join(' ')), j(v.strip));
    check(`${theme}: one table - Time, User, As, Source, Command, Result, TTY, PWD, Host, Logs - newest first, 50 of the 138 commands on the first of three pages, the count above and below`,
      v.cols.join() === 'Time,User,As,Source,Command,Result,TTY,PWD,Host,Logs' && v.n === 50 && v.size === '50' && v.time[0] === '2026-10-12 14:00:19' && v.time.join() === v.time.slice().sort().reverse().join()
      && v.count === 'Showing 1–50 of 138 commands' && v.bottom === v.count && v.pager === '1*,2,3' && /Time descending/.test(v.sort) && v.tablesN === 1, j({ c: v.cols, n: v.n, t: v.time[0], count: v.count, p: v.pager, s: v.sort }));
    check(`${theme}: the filter bar - a labelled search, Source with its counts, User, As, Date counted back from the report, rows per page`,
      v.labels.join('|') === 'Search commands, users, terminals, directories|Source|User|As (the account the command ran as)|Date, counted back from the report|Rows per page'
      && v.sources === 'All,sudo (13),su (3),pkexec (2),cron (115),audit (3),systemd-run (2)' && v.users === 'All,UID 1101,apache,exuser01,exuser02,root,svcuser,user' && v.targets === 'All,UID 1101,exuser03,root,svcuser,user'
      && v.periods === 'All,Last 7 days,Last 30 days,Last 90 days' && v.sizes === '25,50,100,250,500,All', j({ l: v.labels, s: v.sources, u: v.users, t: v.targets, p: v.periods, z: v.sizes }));
    check(`${theme}: the planted password is nowhere in the frame; no note about masking`, !v.secret && v.notes === 0 && !/A value that reads as a secret/.test(v.page), j({ n: v.notes }));
    check(`${theme}: the card's header is the title and the count alone - "COMMANDS 138" - with no list of the files read`, v.title === 'Commands138' && v.titleParts === 2 && !/journalctl_--no-pager|var\/log\/messages/.test(v.title), v.title);
    const gapHere = v.gap;

    await click(f, '#cmdPager [aria-label="Page 3"]'); await sleep(400);
    v = await view(f);
    check(`${theme}: page 3 holds the last 38 commands, the oldest last`, v.n === 38 && v.count === 'Showing 101–138 of 138 commands' && v.pager === '1,2,3*' && v.time[37] === '2026-10-09 00:49:54', j({ n: v.n, c: v.count, p: v.pager }));
    await setField(f, 'cmdSource', 'sudo'); await sleep(500);
    v = await view(f);
    check(`${theme}: Source = sudo: its 13 commands on one page, back on page 1, both counts following the filter; the two masked lines show <redacted>`,
      v.n === 13 && v.source.every((s) => s === 'sudo') && v.count === 'Showing 1–13 of 13 commands (filtered from 138)' && v.bottom === v.count && v.pager === null
      && v.command.filter((c) => c.includes('<redacted>')).join('|') === '/usr/bin/curl -s -u exuser01:<redacted> https://repo.example.com/api/v1/packages?token=<redacted>&arch=x86_64|/usr/bin/mysql -u exampleapp -p<redacted> exampledb -e select 1',
      j({ n: v.n, c: v.count, cmd: v.command.filter((c) => c.includes('redacted')) }));
    const long = await f.evaluate(() => {
      const td = Array.from(document.querySelectorAll('#cmdTableBody tr')).filter((r) => !r.hidden).map((r) => r.querySelector('td.ui-cmd')).find((c) => c.textContent.includes('/usr/bin/rsync'));
      const cs = getComputedStyle(td);
      return { title: td.getAttribute('title'), text: td.textContent.trim(), font: cs.fontFamily, table: td.closest('table').getBoundingClientRect().right <= document.documentElement.clientWidth + 1 };
    });
    check(`${theme}: a long command (two sudo lines joined) is whole in the cell's text and title, in the monospace of the command cells, inside the page's width`,
      long.title === long.text && /^\/usr\/bin\/rsync -a --delete .* --exclude lock --exclude queue --exclude sessions --exclude uploads$/.test(long.title) && /mono/i.test(long.font) && long.table, j(long));
    await setField(f, 'cmdUser', 'exuser02'); await sleep(500);
    v = await view(f);
    check(`${theme}: Source = sudo and User = exuser02: three commands, one refused in the log's words`, v.n === 3 && v.user.every((u) => u === 'exuser02') && v.result.join('|') === '||Refused: command not allowed' && /of 3 commands \(filtered from 138\)/.test(v.count), j({ u: v.user, r: v.result, c: v.count }));
    await setField(f, 'cmdUser', ''); await setField(f, 'cmdTarget', 'exuser03'); await sleep(500);
    v = await view(f);
    check(`${theme}: Source = sudo and As = exuser03: the one command run as another account`, v.n === 1 && v.command[0].startsWith('/usr/bin/psql') && v.as[0] === 'exuser03', j({ n: v.n, c: v.command }));
    await setField(f, 'cmdSource', ''); await sleep(500);
    v = await view(f);
    check(`${theme}: As = exuser03 over every source: sudo's command and the failed su`, v.n === 2 && v.source.join() === 'su,sudo' && v.result[0] === 'Failed', j({ s: v.source, r: v.result }));
    await setField(f, 'cmdTarget', ''); await setField(f, 'cmdSearch', 'EXAMPLE-CTL'); await sleep(600);
    v = await view(f);
    check(`${theme}: the search is over every column, whatever the case: example-ctl finds pkexec's two commands and the audit record`, v.n === 3 && v.source.join() === 'audit,pkexec,pkexec' && /of 3 commands \(filtered from 138\)/.test(v.count), j({ s: v.source, c: v.count }));
    await setField(f, 'cmdSearch', '/dev/pts/2'); await sleep(600);
    v = await view(f);
    check(`${theme}: the search finds a terminal`, v.n === 1 && v.source[0] === 'pkexec' && v.result[0] === 'Refused: Not authorized', j({ n: v.n, s: v.source }));
    await setField(f, 'cmdSearch', 'no such command'); await sleep(600);
    v = await view(f);
    check(`${theme}: a search that finds nothing: no row, "No commands" above and below, no pager`, v.n === 0 && v.count === 'No commands (filtered from 138)' && v.bottom === v.count && v.pager === null, j({ c: v.count }));
    await setField(f, 'cmdSearch', ''); await setField(f, 'cmdPeriod', '7'); await sleep(500);
    v = await view(f);
    check(`${theme}: Date = last 7 days: every command of this report is in the week before it`, v.count === 'Showing 1–50 of 138 commands' && v.pager === '1*,2,3', v.count);
    await setField(f, 'cmdPeriod', ''); await setField(f, 'cmdSource', 'audit'); await sleep(400);
    await click(f, '#cmdTable thead th[data-key="user"] button, #cmdTable thead th[data-key="user"]'); await sleep(500);
    v = await view(f);
    check(`${theme}: a column sorts: the audit commands by User`, v.user.join() === 'UID 1101,user,user' && /User ascending/.test(v.sort), j({ u: v.user, s: v.sort }));
    await setField(f, 'cmdSource', 'pkexec'); await sleep(500);
    const link = await f.evaluate(() => { const b = Array.from(document.querySelectorAll('#cmdTableBody tr')).filter((r) => !r.hidden)[0].querySelector('button.ui-link'); const cs = getComputedStyle(b); return { text: b.textContent.trim(), tab: b.getAttribute('data-tab'), sub: b.getAttribute('data-sub-tab'), query: b.getAttribute('data-query'), aria: b.getAttribute('aria-label'), border: cs.borderTopWidth, bg: cs.backgroundColor }; });
    check(`${theme}: "Open logs" is the shared link: the Log Viewer, the journal (else the default), the minute of the line, its process id; named for a screen reader`,
      link.text === 'Open logs' && link.tab === 'log_collection' && link.sub === 'log_viewer' && /^sources=journalctl%20%28system%29%2Celse%3Adefault&from=2026-10-12T10:2[56]&to=2026-10-12T10:2[67]&q=48(25|27)$/.test(link.query)
      && /^Open logs: pkexec at 2026-10-12 10:2/.test(link.aria) && link.border === '0px', j(link));
    await setField(f, 'cmdSource', 'cron'); await setField(f, 'cmdSearch', 'base64'); await sleep(600);
    v = await view(f);
    check(`${theme}: a command read from var/log/cron, which the Log Viewer does not list, names its file instead of a link`, v.n > 0 && v.logs.every((l) => l === 'var/log/cron'), j(v.logs.slice(0, 3)));
    await setField(f, 'cmdSearch', ''); await setField(f, 'cmdSource', ''); await sleep(500);
    let o = await overflow(f);
    check(`${theme}: no horizontal overflow at 1360`, !o.pageOver && o.bad.length === 0, JSON.stringify(o));
    colours[theme] = await background(f);
    if (OUT) await page.screenshot({ path: path.join(OUT, `sos-command-line-${theme}.png`), fullPage: false });
    await frameWidth(page, 420);
    o = await overflow(f);
    check(`${theme}: no horizontal overflow at 420`, !o.pageOver && o.bad.length === 0, JSON.stringify(o));
    if (OUT) await page.screenshot({ path: path.join(OUT, `sos-command-line-narrow-${theme}.png`), fullPage: false });
    await frameWidth(page, 1360);
    await setField(f, 'cmdSource', 'pkexec'); await sleep(500);
    await f.evaluate(() => { Array.from(document.querySelectorAll('#cmdTableBody tr')).filter((r) => !r.hidden)[0].querySelector('button.ui-link').click(); });
    const viewer = await frameFor(page, 'log_viewer');
    check(`${theme}: a click on "Open logs" opens Log Collection > Log Viewer`, !!viewer && loaded.includes('log_viewer'), loaded.join());
    // the gap between a card's title and its filter bar is the shared one: the same as on Package Changes > Transactions
    await clickSidebar(page, 'Package Changes', GROUP);
    const pk = await frameFor(page, 'packages');
    if (pk) await sleep(900);
    const gapThere = pk ? await pk.evaluate(() => { const panel = document.getElementById('pkgHistoryTable').closest('.panel'); const t = panel.querySelector('.ui-card-title'), b = panel.querySelector('.ui-filterbar'); return Math.round(b.getBoundingClientRect().top - t.getBoundingClientRect().bottom); }) : null;
    check(`${theme}: the title-to-filter gap is the one of Package Changes > Transactions (${gapThere} px), at least the filter bar's own 8 px`, gapHere !== null && gapThere !== null && gapHere === gapThere && gapHere >= 8, j({ here: gapHere, there: gapThere }));
    check(`${theme}: no script error`, errors.length === 0, errors.join(' | '));
    await context.close();
  }
  check('the panel is drawn in the theme\'s own colours: different in dark and light', !!colours.dark && !!colours.light && colours.dark !== colours.light, JSON.stringify(colours));

  // ---- the quiet report, then a report that holds nothing
  for (const [label, pages] of [['the quiet report', quietHtml], ['a report that holds nothing', bareHtml]]) {
    const { context, page, errors } = await open('light', pages);
    const f = await openTab(page);
    const v = f ? await view(f) : null;
    if (label === 'the quiet report') {
      check('light: over the quiet report: cron\'s 105 commands alone, one INFO line, nothing masked, only cron in the Source select',
        !!v && v.strip.join('|') === 'INFO 105 commands in the logs' && v.sources === 'All,cron (105)' && v.count === 'Showing 1–50 of 105 commands' && !v.page.includes('<redacted> ') && v.source.every((s) => s === 'cron'), j(v && { s: v.strip, c: v.count, o: v.sources }));
    } else {
      check('light: over a report that holds nothing: the strip alone - "No journal or authentication log", INFO, where it was looked for - no card, no table',
        !!v && v.strip.join('|') === 'INFO No journal or authentication log in this sosreport' && v.panels === 0 && v.tablesN === 0 && /looked for/.test(v.page), j(v && { s: v.strip, p: v.panels, t: v.tablesN }));
    }
    check(`light: no script error over ${label}`, errors.length === 0, errors.join(' | '));
    await context.close();
  }
} catch (e) {
  check('the browser run completes', false, e && e.stack ? e.stack.slice(0, 900) : String(e));
} finally {
  await stop();
}
console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
