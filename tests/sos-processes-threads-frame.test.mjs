#!/usr/bin/env node
/*
 * System > Processes sorted by Threads, in the real Diagnostics frame (parsers/sosreport/processes.py,
 * templates/tabs/sosreport_processes.html).
 *
 * Static: the Threads header is a sort button of the table's own sort (lc-sort, sortBy), with no style, colour or
 * markup built from strings of its own.
 *
 * Browser (the app in Vite, playwright-core, a synthetic sosreport rendered through Flask), dark and light: the
 * table opens sorted by %CPU; the Threads header is a button that looks like the PID header's; a click sorts the
 * processes by their thread count, the most first (100, 10, 9, 2, 1 - numbers, where text would put 9 first), the
 * header says so (aria-sort, the shared arrow); a second click turns it (1, 2, 9, 10, 100); every cell shows its
 * count on the shared chip. The SELinux-labelled listing (ps auxZww, no thread lines) has the column too, counted
 * in the thread-level ps capture: the process that capture does not hold shows "-" and is last in both directions.
 * The window is 1800 wide (every column shown); at 1360 the pane hides its low-priority columns, Threads among them,
 * but never the column the table is sorted by.
 *
 * Nothing here copies to the clipboard, and the only processes started are this test's own Vite and Chromium.
 *
 *   node tests/sos-processes-threads-frame.test.mjs    env: SMOKE_PORT, PROCESSES_THREADS_OUT (screenshots), SKIP_BROWSER_TESTS=1 (static only)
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
const KEY = 'processes', GROUP = 'System', LABEL = 'Processes';

// ---------------------------------------------------------------------------
// Static
// ---------------------------------------------------------------------------
{
  const tpl = read('backend/templates/tabs/sosreport_processes.html');
  check('the Threads header is a sort button of the table\'s own sort (lc-sort, sortBy), the column shown for either kind of count',
    tpl.includes("tb.className = 'lc-sort'; tb.textContent = 'Threads'") && tpl.includes('sortBy(THREADS)') && tpl.includes('d.has_threads || d.thread_counts'));
  check('the template has no style, colour, Font Awesome or markup built from strings', !/<style|style="|#[0-9a-fA-F]{6}\b|innerHTML|\bfa[srb]? fa-|\|\s*safe/.test(tpl));
  check('the parser carries no markup', !/<(div|span|table|button)\b/.test(read('backend/parsers/sosreport/processes.py')));
}
if (process.env.SKIP_BROWSER_TESTS) { console.log(failed ? `\n${failed} check(s) failed` : '\nAll static checks passed (browser part skipped)'); process.exit(failed ? 1 : 0); }
let pw; try { pw = req('playwright-core'); } catch { console.log('SKIP: playwright-core is not installed'); process.exit(failed ? 1 : 0); }
const PYTHON = path.join(REPO, 'backend', 'venv', 'bin', 'python');
if (!fs.existsSync(PYTHON)) { console.log('SKIP: backend/venv missing - cannot render the tab'); process.exit(failed ? 1 : 0); }

// ---------------------------------------------------------------------------
// The fixture: a synthetic sosreport - ps auxwwwm with thread lines, ps auxZww without, the thread-level ps axo
// capture (which does not hold pid 4242)
// ---------------------------------------------------------------------------
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'sos-processes-threads-frame-'));
const NAME = 'sosreport-web-01-2026-10-13-threads';
const ROOT = path.join(work, NAME);
const put = (rel, body) => { const p = path.join(ROOT, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, body); };
// pid, user, %CPU, command, threads
const PROCS = [[1, 'root', '0.1', '/usr/lib/systemd/systemd --switched-root', 1], [700, 'root', '0.4', '/usr/sbin/rsyslogd -n', 2], [810, 'apache', '9.0', '/usr/sbin/httpd -DFOREGROUND', 9],
  [920, 'mysql', '4.5', '/usr/libexec/mariadbd --basedir=/usr', 10], [1500, 'app', '2.0', '/usr/bin/java -jar /opt/app/example.jar', 100]];
const HEAD = 'USER         PID %CPU %MEM      VSZ    RSS TTY      STAT START   TIME COMMAND';
const ZLABEL = 'system_u:system_r:init_t:s0'.padEnd(31) + ' ';
const psLine = (user, pid, cpu, cmd, label = '') => `${label}${user.padEnd(10)} ${String(pid).padStart(5)} ${cpu.padStart(4)}  0.1   200000  20000 ?        Sl   Sep19    0:01 ${cmd}`;
const threadLine = (user) => `${user.padEnd(10)}     -  0.0    -        -      - -        Sl   Sep19    0:00 -`;
const mLines = [HEAD], zLines = ['LABEL'.padEnd(31) + ' ' + HEAD], axo = [];
for (const [pid, user, cpu, cmd, n] of PROCS) {
  mLines.push(psLine(user, pid, cpu, cmd)); zLines.push(psLine(user, pid, cpu, cmd, ZLABEL));
  for (let k = 0; k < n; k++) { mLines.push(threadLine(user)); axo.push(`${pid} 1 ${user} ${user} ${pid + k} ${n} Sep19 ${path.basename(cmd.split(' ')[0])} 0::/system.slice`); }
}
zLines.push(psLine('root', 4242, '0.2', '/usr/bin/sleep 60', ZLABEL));   // started after the thread-level capture: no count
put('version.txt', 'sosreport: 4.7.0\n');
put('sos_commands/date/date', 'Tue Oct 13 12:00:00 UTC 2026\n');
put('sos_commands/process/ps_auxwwwm', mLines.join('\n') + '\n');
put('sos_commands/selinux/ps_auxZww', zLines.join('\n') + '\n');
put('sos_commands/process/ps_axo_pid_ppid_user_group_lwp_nlwp_start_time_comm_cgroup', axo.join('\n') + '\n');
const ren = spawnSync(PYTHON, [path.join(REPO, 'tests', 'helpers', 'diagnostics-render.py'), '--out', path.join(work, 'html'), '--fixture', ROOT, '--tabs', KEY], { encoding: 'utf8' });
check('the page renders through Flask over the synthetic sosreport', ren.status === 0, (ren.stderr || '').slice(-400));
if (ren.status !== 0) { fs.rmSync(work, { recursive: true, force: true }); console.log(`\n${failed} check(s) failed`); process.exit(1); }
const html = { [KEY]: fs.readFileSync(path.join(work, 'html', `${KEY}.html`), 'utf8') };
const report = { name: NAME, path: '/tmp/sos-processes-threads-frame/' + NAME, type: 'sosreport', modified: 1760000000, tabs: JSON.parse(fs.readFileSync(path.join(work, 'html', 'tabs.json'), 'utf8')) };

const PORT = Number(process.env.SMOKE_PORT || 5437);
const OUT = process.env.PROCESSES_THREADS_OUT || '';   // screenshots when set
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
  const context = await browser.newContext({ viewport: { width: 1800, height: 900 }, reducedMotion: 'reduce', colorScheme: theme });
  await context.addInitScript(({ theme }) => {
    try { localStorage.setItem('whatsNewLastSeen', '99.0.0'); localStorage.setItem('app-theme', JSON.stringify(theme)); localStorage.setItem('diagnosticsReportsDirectory', '/tmp/sos-processes-threads-frame'); localStorage.removeItem('diagnostics-page-session'); } catch { /* storage off */ }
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
  await context.route('http://localhost:8080/load_tab', async (r) => { let body = {}; try { body = r.request().postDataJSON() || {}; } catch { /* no body */ } const key = body.sub_tab || body.tab; r.fulfill({ json: { html: pages[key] || `<div class="panel rounded-lg shadow-sm"><p>${key} (not rendered)</p></div>` } }); });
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
async function openTab(page) {
  await expandGroup(page, GROUP); await sleep(200); await clickSidebar(page, LABEL, GROUP);
  const frame = await frameFor(page, KEY);
  if (frame) await sleep(900);
  return frame;
}
const j = (v) => JSON.stringify(v).slice(0, 1400);

// the table as the user reads it: the header that is sorted, the Threads header, every row's PID and Threads cell
const view = (frame) => frame.evaluate(() => {
  const text = (el) => (el ? el.textContent.replace(/\s+/g, ' ').trim() : '');
  const ths = Array.from(document.querySelectorAll('#processesTable > thead th'));
  const cols = ths.map(text);
  const th = ths[cols.indexOf('Threads')] || null;
  const btn = th && th.querySelector('button');
  const pidBtn = ths[cols.indexOf('PID')] && ths[cols.indexOf('PID')].querySelector('button');
  const look = (b) => { if (!b) return null; const cs = getComputedStyle(b); return [b.className.replace(/\s*lc-(sorted|asc)/g, ''), cs.fontSize, cs.fontWeight, cs.fontFamily, cs.backgroundColor, cs.borderTopWidth, cs.padding, cs.textTransform].join('|'); };
  const sortedTh = ths.find((h) => h.hasAttribute('aria-sort'));
  const rows = Array.from(document.querySelectorAll('#processesTable tbody tr.ui-xrow'));
  return {
    cols, sorted: sortedTh ? text(sortedTh) + ' ' + sortedTh.getAttribute('aria-sort') : '',
    thClass: th ? th.className : '', thTitle: th ? th.title : '', button: !!btn && btn.tagName === 'BUTTON' && btn.type === 'button', btnClass: btn ? btn.className : '',
    arrow: btn ? getComputedStyle(btn, '::after').content : '', sameLook: !!btn && look(btn) === look(pidBtn), colour: btn ? getComputedStyle(btn).color : '', pidColour: pidBtn ? getComputedStyle(pidBtn).color : '',
    pids: rows.map((r) => r.getAttribute('data-pid')),
    threads: rows.map((r) => text(r.children[cols.indexOf('Threads')])),
    chips: rows.map((r) => { const c = r.children[cols.indexOf('Threads')]; const chip = c && c.querySelector('span'); return chip ? chip.className : (c ? c.className : ''); }),
    hiddenCol: !!th && th.classList.contains('ui-col-hidden'), note: text(document.querySelector('.ui-table-note')),
    file: document.getElementById('datasetSelect').value,
    status: text(document.getElementById('processes-status')),
  };
});
const clickHeader = async (frame, name) => { await frame.evaluate((name) => { const th = Array.from(document.querySelectorAll('#processesTable > thead th')).find((h) => h.textContent.trim() === name); th.querySelector('button').click(); }, name); await sleep(400); };
const clickThreads = (frame) => clickHeader(frame, 'Threads');
const DESC = ['100 threads', '10 threads', '9 threads', '2 threads', '1 thread'];
const ASC = DESC.slice().reverse();

try {
  for (const theme of ['dark', 'light']) {
    const { context, page, errors, opened } = await open(theme, html);
    check(`${theme}: the report opens`, opened);
    const frame = await openTab(page);
    check(`${theme}: System > Processes opens in the frame`, !!frame);
    if (!frame) { await context.close(); continue; }

    // the listing with thread lines (ps auxwwwm)
    let v = await view(frame);
    check(`${theme}: the table opens on ps auxwwwm sorted by %CPU, the most first, with a Threads column last`, v.file === 'ps_auxwwwm' && v.sorted === '%CPU descending' && v.cols[v.cols.length - 1] === 'Threads' && v.pids.join() === '810,920,1500,700,1', j({ f: v.file, s: v.sorted, c: v.cols, p: v.pids }));
    check(`${theme}: the Threads header is a sort button that looks like the PID header's (the shared lc-sort, the same type and colour), not yet sorted`,
      v.button && v.btnClass === 'lc-sort' && v.sameLook && v.colour === v.pidColour && /^ui-num\b/.test(v.thClass) && !v.hiddenCol, j({ b: v.button, c: v.btnClass, l: v.sameLook, col: [v.colour, v.pidColour], th: v.thClass }));
    check(`${theme}: every row shows its thread count on the shared chip ("1 thread", "100 threads")`, v.threads.slice().sort().join() === DESC.slice().sort().join() && v.chips.every((c) => c === 'ui-chip ui-static'), j({ t: v.threads, c: v.chips }));
    const unsortedColour = v.colour;

    await clickThreads(frame);
    v = await view(frame);
    check(`${theme}: a click on Threads sorts by the count, the most first: 100, 10, 9, 2, 1 (numbers: text would put 9 first)`, v.threads.join() === DESC.join() && v.pids.join() === '1500,920,810,700,1', j({ t: v.threads, p: v.pids }));
    check(`${theme}: the header says so: aria-sort descending on Threads alone, the shared down arrow, the sorted header's colour`, v.sorted === 'Threads descending' && v.btnClass === 'lc-sort lc-sorted' && /▾/.test(v.arrow) && v.colour !== unsortedColour, j({ s: v.sorted, c: v.btnClass, a: v.arrow, col: [v.colour, unsortedColour] }));
    if (OUT) await page.screenshot({ path: path.join(OUT, `sos-processes-threads-${theme}.png`), fullPage: false });

    await clickThreads(frame);
    v = await view(frame);
    check(`${theme}: a second click turns it: 1, 2, 9, 10, 100, aria-sort ascending, the up arrow`, v.threads.join() === ASC.join() && v.sorted === 'Threads ascending' && v.btnClass === 'lc-sort lc-sorted lc-asc' && /▴/.test(v.arrow), j({ t: v.threads, s: v.sorted, c: v.btnClass, a: v.arrow }));

    // another header takes the sort back
    await clickHeader(frame, 'PID');
    v = await view(frame);
    check(`${theme}: a click on PID takes the sort from Threads (PID descending, Threads unmarked)`, v.sorted === 'PID descending' && v.btnClass === 'lc-sort' && v.pids.join() === '1500,920,810,700,1', j({ s: v.sorted, c: v.btnClass, p: v.pids }));

    // the listing without thread lines (ps auxZww): the counts of the thread-level capture, pid 4242 without one
    await frame.evaluate(() => { const s = document.getElementById('datasetSelect'); s.value = 'ps_auxZww'; s.dispatchEvent(new Event('change', { bubbles: true })); }); await sleep(700);
    v = await view(frame);
    check(`${theme}: ps auxZww (no thread lines) has the Threads column too, its header saying where the counts come from; the process not in that capture shows "-"`,
      v.file === 'ps_auxZww' && v.sorted === '%CPU descending' && v.button && /thread-level ps capture/.test(v.thTitle) && v.threads[v.pids.indexOf('4242')] === '-' && v.threads.filter((t) => t !== '-').sort().join() === DESC.slice().sort().join(), j({ f: v.file, s: v.sorted, t: v.threads, p: v.pids, title: v.thTitle }));
    check(`${theme}: ps auxZww: the status line counts the processes and claims no thread total (the listing has none)`, /6 processes/.test(v.status) && !/threads/.test(v.status), v.status);
    await clickThreads(frame);
    v = await view(frame);
    check(`${theme}: ps auxZww by Threads, the most first: 100, 10, 9, 2, 1, then the process without a count`, v.threads.join() === DESC.concat('-').join() && v.pids[5] === '4242' && v.sorted === 'Threads descending', j({ t: v.threads, p: v.pids, s: v.sorted }));
    await clickThreads(frame);
    v = await view(frame);
    check(`${theme}: ps auxZww by Threads, the fewest first: 1, 2, 9, 10, 100 - the process without a count still last`, v.threads.join() === ASC.concat('-').join() && v.pids[5] === '4242' && v.sorted === 'Threads ascending', j({ t: v.threads, p: v.pids, s: v.sorted }));
    if (OUT) await page.screenshot({ path: path.join(OUT, `sos-processes-threads-zww-${theme}.png`), fullPage: false });

    // the search narrows the sorted table and keeps the order
    await frame.evaluate(() => { const f = document.getElementById('processFilter'); f.value = 'usr/sbin|sleep'; f.dispatchEvent(new Event('input', { bubbles: true })); }); await sleep(700);
    v = await view(frame);
    check(`${theme}: a search keeps the Threads order over the rows it leaves (2, 9, then "-")`, v.threads.join() === '2 threads,9 threads,-' && v.sorted === 'Threads ascending', j({ t: v.threads, s: v.sorted }));

    // a narrow pane hides the low-priority columns, Threads among them - never while the table is sorted by it
    await page.setViewportSize({ width: 1360, height: 900 }); await sleep(900);
    v = await view(frame);
    check(`${theme}: at 1360 the table sorted by Threads keeps the Threads column (the note under the table does not name it)`, !v.hiddenCol && !/Threads/.test(v.note) && v.sorted === 'Threads ascending', j({ h: v.hiddenCol, n: v.note, s: v.sorted }));
    if (OUT) await page.screenshot({ path: path.join(OUT, `sos-processes-threads-1360-${theme}.png`), fullPage: false });
    await clickHeader(frame, 'PID'); await sleep(600);
    v = await view(frame);
    check(`${theme}: at 1360, sorted by PID again, Threads is one of the columns the width hides (as before; the note names it)`, v.hiddenCol && /Hidden at this width:.*Threads/.test(v.note) && v.sorted === 'PID descending', j({ h: v.hiddenCol, n: v.note, s: v.sorted }));

    check(`${theme}: no script error`, errors.length === 0, errors.join(' | '));
    await context.close();
  }
} catch (e) {
  check('the browser run completes', false, e && e.stack ? e.stack.slice(0, 900) : String(e));
} finally {
  await stop();
}
console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
