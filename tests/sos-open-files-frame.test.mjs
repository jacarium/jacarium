#!/usr/bin/env node
/**
 * System > Open Files (backend/templates/tabs/sosreport_open_files.html,
 * backend/parsers/sosreport/open_files.py) inside the REAL app's
 * diagnostics frame.
 *
 * THE CHANGE: a sosreport's lsof listing got its plugin, built like the
 * Processes page: the Findings strip, three chart cards (the open files by
 * type as a doughnut, the processes with the most as horizontal bars that
 * filter the files to a process on a click, the open files by user), then
 * two views switched by chips: "Open files" (one row per open file with
 * the process that holds it; the rows come a page at a time from the
 * backend, POST /sosreport_open_files, sorted, searched and filtered
 * there) and "Top processes" (the sums per process with the breakdown by
 * type; a click on a process shows its files in the other view).
 *
 * Static: the registry entry, the frame's proxy allowlist, the template
 * on the shared pieces only (no utility class the frame lacks, no Font
 * Awesome, no marked-safe output, no innerHTML, no colour of its own, no
 * style block, no Chart.js config outside the shared helper).
 *
 * Live (Vite from this checkout + playwright-core's Chromium; the backend
 * calls on localhost:8080 are answered by routes: the tab's HTML rendered
 * by tests/helpers/diagnostics-render.py over the synthetic diagnostics
 * mock, the page's row requests by the real route kept up on a loopback
 * port by tests/helpers/diagnostics-api-server.mjs, so the user's own app
 * on :8080 is never touched), in dark and light:
 *   - the sidebar offers Open Files under System, after Processes;
 *   - the three charts draw with a size, the doughnut with a legend entry
 *     per type in the palette's roles (the deleted files on the warning
 *     colour, different in the two themes), tooltips in the shared number
 *     format;
 *   - Open files: 100 rows, the largest first; EVERY column sorts both
 *     ways on real values (numbers as numbers, descriptors by number, the
 *     rows without a size last), one marker; the search finds a file's
 *     holders and takes a regular expression; the type, PID and deleted
 *     filters; the pager; a row opens into its details with a copy button;
 *     sizes through the shared byte formatter with KiB on hover;
 *   - Top processes: every column sorts both ways on real values; a click
 *     on a process shows its files; a click on a bar of the chart too;
 *   - File watchers (inotify), the third view: four status cards in one
 *     row, each with its badge (the watches in use as an estimate for the
 *     whole system, its hint the command that counts them per process on
 *     the live system; the watchers, which are inotify instances, of the
 *     user with the most; the limit messages in the logs;
 *     max_user_watches), no note, the line that keeps watchers apart from
 *     watches above the tables, the three charts (the watchers by
 *     user with the limit's marker and the near-limit user on the warning
 *     colour, the top processes, the programs), the limits, the users
 *     with the shared meter, the processes, the log messages; every table
 *     sorts on real values by the shared sorter; the search; a click on a
 *     process or on a bar shows its files in the first view;
 *   - at 420 px nothing scrolls sideways and the charts shrink.
 * Screenshots go to OF_OUT (or a temp dir).
 *
 * SKIPS (exit 0) without playwright-core / Chromium, without backend/venv
 * or python3, or with SKIP_BROWSER_TESTS set.
 * Run: node tests/sos-open-files-frame.test.mjs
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
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail ? ' | ' + String(detail).slice(0, 600) : ''}`); if (!ok) failed++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- static ----
{
  const registry = fs.readFileSync(path.join(REPO, 'backend', 'log_viewer.py'), 'utf8');
  check('the registry: System holds Open Files right after Processes, and the page\'s rows have their route', /'processes':\s*\{[^}]*\},\s*'open_files':\s*\{\s*'module': 'parsers\.sosreport\.open_files'/.test(registry) && /@log_viewer\.route\("\/sosreport_open_files", methods=\["POST"\]\)/.test(registry));
  const page = fs.readFileSync(path.join(REPO, 'src', 'components', 'DiagnosticsPage.jsx'), 'utf8');
  check('DiagnosticsPage: the frame may ask for /sosreport_open_files (one-shot allowlist only) and the tab has its icon', /DIAGNOSTICS_API_ALLOWLIST = new Set\(\[[^\]]*'\/sosreport_open_files'[^\]]*\]\)/.test(page) && !/DIAGNOSTICS_API_STREAM_ALLOWLIST = new Set\(\[[^\]]*open_files/.test(page) && /'fas fa-folder-tree': FolderTree/.test(page));
  const src = fs.readFileSync(path.join(REPO, 'backend', 'templates', 'tabs', 'sosreport_open_files.html'), 'utf8');
  const utilities = ['grid-cols-', 'col-span-', 'bg-gray-', 'text-gray-', 'md:', 'space-y-', 'shadow-md'].filter((c) => src.includes(c));
  check('the template: no utility class the frame does not compile, no Font Awesome, no marked-safe output, no innerHTML', utilities.length === 0 && !src.includes('class="fas') && !/\|\s*safe/.test(src) && !/innerHTML|insertAdjacentHTML|document\.write/.test(src), utilities.join(','));
  check('the template: the shared pieces only (no style block, no inline style, no colour, no Chart.js config of its own; the shared chart helper, pager, tables and byte formatter)',
    !/<style/.test(src) && !/style="/.test(src) && !/#[0-9a-fA-F]{3,8}\b|rgba?\(/.test(src) && !/new Chart\s*\(/.test(src)
    && /diagChart\.make\(/.test(src) && /diagChart\.categoryBars\(/.test(src) && /diagPager\.render\(/.test(src) && /diagTables\.xrowPanel\(/.test(src) && /fmt\.bytes\(/.test(src) && /ui\.findings\(findings\)/.test(src));
}

// ---- live ----
if (process.env.SKIP_BROWSER_TESTS) { console.log('SKIP: SKIP_BROWSER_TESTS is set'); process.exit(failed ? 1 : 0); }
let pw; try { pw = req('playwright-core'); } catch { console.log('SKIP: playwright-core is not installed'); process.exit(failed ? 1 : 0); }
const PYTHON = path.join(REPO, 'backend', 'venv', 'bin', 'python');
if (!fs.existsSync(PYTHON)) { console.log('SKIP: backend/venv missing - cannot render the tab'); process.exit(failed ? 1 : 0); }
const OUT = process.env.OF_OUT || fs.mkdtempSync(path.join(os.tmpdir(), 'sos-open-files-frame-'));
fs.mkdirSync(OUT, { recursive: true });
const NAME = 'sosreport-web-01-2026-10-13-abcdef';
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'sos-open-files-fixture-'));
const gen = spawnSync(PYTHON, [path.join(REPO, 'tests', 'fixtures', 'diagnostics-mock', 'generate.py'), '--out', work, '--no-archives'], { encoding: 'utf8' });
if (gen.status !== 0) { console.log('SKIP: could not build the synthetic diagnostics fixture: ' + (gen.stderr || '').slice(0, 200)); process.exit(failed ? 1 : 0); }
const HTML_DIR = path.join(work, 'html');
const TABS = ['open_files', 'processes'];
const ren = spawnSync(PYTHON, [path.join(REPO, 'tests', 'helpers', 'diagnostics-render.py'), '--out', HTML_DIR, '--fixture', path.join(work, NAME), '--tabs', ...TABS], { encoding: 'utf8' });
check('the tab renders through Flask over the synthetic report', ren.status === 0, (ren.stderr || '').slice(-300));
if (ren.status !== 0) process.exit(1);
const REPORT = { name: NAME, path: '/tmp/sos-open-files-frame/' + NAME, type: 'sosreport', modified: 1760000000 };
const tabs = JSON.parse(fs.readFileSync(path.join(HTML_DIR, 'tabs.json'), 'utf8'));
const html = Object.fromEntries(TABS.map((t) => [t, fs.readFileSync(path.join(HTML_DIR, `${t}.html`), 'utf8')]));

const api = await startDiagnosticsApi(PYTHON, REPO);
if (!api) { console.log('SKIP: the diagnostics API helper did not start'); process.exit(failed ? 1 : 0); }
const PORT = Number(process.env.SMOKE_PORT || 5363);
const vite = spawn(process.execPath, [path.join(REPO, 'node_modules', 'vite', 'bin', 'vite.js'), '--port', String(PORT), '--strictPort'], { cwd: REPO, stdio: 'ignore' });
const BASE = `http://localhost:${PORT}`;
let ready = false;
for (let i = 0; i < 240 && !ready; i++) { try { ready = (await fetch(BASE + '/')).ok; } catch { await sleep(250); } }
if (!ready) { vite.kill(); api.stop(); console.log('SKIP: Vite did not start'); process.exit(failed ? 1 : 0); }
let browser;
try { browser = await pw.chromium.launch(); } catch (e) { vite.kill(); api.stop(); console.log('SKIP: no Chromium for playwright-core: ' + e.message.slice(0, 100)); process.exit(failed ? 1 : 0); }
const stop = async () => { try { await browser.close(); } catch { /* gone */ } try { vite.kill('SIGTERM'); } catch { /* gone */ } api.stop(); fs.rmSync(work, { recursive: true, force: true }); };
const asked = [];

async function open(theme) {
  const context = await browser.newContext({ viewport: { width: 1360, height: 900 }, reducedMotion: 'reduce', colorScheme: theme });
  await context.addInitScript(({ theme }) => {
    try {
      localStorage.setItem('whatsNewLastSeen', '99.0.0');
      localStorage.setItem('app-theme', JSON.stringify(theme));
      localStorage.setItem('diagnosticsReportsDirectory', '/tmp/sos-open-files-frame');
      localStorage.removeItem('diagnostics-page-session');
    } catch { /* storage off */ }
  }, { theme });
  await context.route('**/api/**', (r) => r.fulfill({ status: 404, json: { error: 'no backend in this test' } }));
  await context.route('http://localhost:8080/**', (r) => r.fulfill({ status: 404, json: { error: 'not faked' } }));
  await context.route('**/socket.io/**', (r) => r.abort());
  await context.route('**/api/settings', (r) => r.fulfill({ json: { values: {}, secrets: {}, revision: 1, revisions: {} } }));
  await context.route('**/api/version', (r) => r.fulfill({ json: { app: '4.7.0', protocol: 2 } }));
  await context.route('**/api/capabilities', (r) => r.fulfill({ json: { auth: { mode: 'app-token' }, capabilities: { settings: true } } }));
  await context.route('http://localhost:8080/health', (r) => r.fulfill({ json: { status: 'ok' } }));
  await context.route('http://localhost:8080/list_reports', (r) => r.fulfill({ json: { reports: [REPORT] } }));
  await context.route('http://localhost:8080/get_tabs', (r) => r.fulfill({ json: { tabs, report_type: 'sosreport', directory: REPORT.path } }));
  await context.route('http://localhost:8080/get_tab_data', (r) => r.fulfill({ json: {} }));
  await context.route('http://localhost:8080/static/styles.css', (r) => r.fulfill({ status: 200, contentType: 'text/css', body: fs.readFileSync(path.join(REPO, 'backend', 'static', 'styles.css'), 'utf8') }));
  await context.route('http://localhost:8080/load_tab', (r) => {
    let body = {}; try { body = r.request().postDataJSON() || {}; } catch { /* no body */ }
    const key = body.sub_tab || body.tab;
    r.fulfill({ json: { html: html[key] || `<div class="panel rounded-lg shadow-sm"><p>${key} (not part of this test)</p></div>` } });
  });
  // the page's rows: the real route over the synthetic report (the directory the tab was rendered for)
  await context.route('http://localhost:8080/sosreport_open_files', (r) => { try { asked.push(r.request().postDataJSON()); } catch { /* no body */ } return api.route(r); });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => { errors.push(String(e.message)); console.log('pageerror', String(e.message).slice(0, 160)); });
  await page.goto(BASE + '/', { waitUntil: 'load' }); await page.waitForTimeout(2000);
  for (let i = 0; i < 6; i++) { const b = page.getByRole('button', { name: /^Got it!$/ }); if (await b.count()) { await b.first().click().catch(() => {}); break; } await sleep(300); }
  await page.addStyleTag({ content: '*, *::before, *::after { transition: none !important; animation: none !important; caret-color: transparent !important; }' });
  await page.evaluate((t) => { document.documentElement.classList.toggle('dark', t === 'dark'); }, theme);
  return { context, page, errors };
}

const clickButton = (page, label) => page.evaluate((label) => { const b = Array.from(document.querySelectorAll('button')).find((el) => el.textContent.trim() === label); if (!b) return false; b.click(); return true; }, label);
const clickSidebarSpan = (page, label) => page.evaluate((label) => { const s = Array.from(document.querySelectorAll('div.cursor-pointer span')).find((el) => el.textContent.trim() === label); if (!s) return false; s.closest('div.cursor-pointer').click(); return true; }, label);
const expandGroup = (page, label) => page.evaluate((label) => {
  const span = Array.from(document.querySelectorAll('div.cursor-pointer span')).find((el) => el.textContent.trim() === label);
  const row = span && span.closest('div.cursor-pointer').parentElement;
  const btn = row && row.querySelector('button[title="Expand"]');
  if (btn) { btn.click(); return 'expanded'; }
  return row && row.querySelector('button[title="Collapse"]') ? 'already' : 'no chevron';
}, label);
const sidebarLabels = (page) => page.evaluate(() => Array.from(document.querySelectorAll('div.cursor-pointer span')).map((s) => s.textContent.trim()));
async function diagnosticsFrame(page, marker) {
  for (let i = 0; i < 60; i++) {
    for (const f of page.frames()) {
      if (f === page.mainFrame()) continue;
      try { if (await f.evaluate((m) => !!document.querySelector(m), marker)) return f; } catch { /* navigating */ }
    }
    await sleep(250);
  }
  return null;
}

// The rows of a table as the values a sort must order: the cell's text, a number for the numeric columns (the
// bytes from the size cell's hover text, "-" as null).
const tableRows = (frame, table) => frame.evaluate((table) => {
  const t = document.getElementById(table);
  const keys = Array.from(t.tHead.rows[0].cells).map((th) => th.getAttribute('data-key'));
  return Array.from(t.tBodies[0].rows).filter((r) => !r.classList.contains('ui-xrow-panel')).map((r) => {
    const out = {};
    keys.forEach((k, i) => {
      if (!k) return;
      const td = r.cells[i]; const text = td.textContent.trim();
      if (k === 'size') { const m = /\(([\d,]+) bytes\)/.exec(td.title || ''); out[k] = m ? Number(m[1].replace(/,/g, '')) : null; }
      else if (k === 'limit_pct') out[k] = text === '-' ? null : parseFloat(text);
      else if (td.classList.contains('ui-num')) out[k] = text === '-' ? null : Number(text.replace(/,/g, ''));
      else if (k === 'name') out[k] = td.title || text;
      else out[k] = text;
    });
    return out;
  });
}, table);
const sortState = (frame, table) => frame.evaluate((table) => Array.from(document.getElementById(table).tHead.rows[0].cells).filter((th) => th.hasAttribute('aria-sort')).map((th) => th.getAttribute('data-key') + ':' + th.getAttribute('aria-sort')), table);
const clickHeader = (frame, table, key) => frame.evaluate(({ table, key }) => { const th = Array.from(document.getElementById(table).tHead.rows[0].cells).find((h) => h.getAttribute('data-key') === key); th.querySelector('.lc-sort').click(); }, { table, key });
// is the column in order? numbers as numbers (null last either way), descriptors by their number (the named ones
// after the numbered when ascending), text without regard to case
function ordered(values, key, dir) {
  const sign = dir === 'ascending' ? 1 : -1;
  const fdKey = (v) => { const m = /^(\d+)/.exec(v); return m ? [0, Number(m[1])] : [1, 0]; };
  for (let i = 1; i < values.length; i++) {
    const a = values[i - 1], b = values[i];
    if (key === 'fd') { const x = fdKey(a), y = fdKey(b); const c = (x[0] - y[0]) || (x[1] - y[1]); if (c * sign > 0) return `${a} before ${b}`; continue; }
    if (typeof a === 'number' || typeof b === 'number' || a === null || b === null) {
      if (a === null && b !== null) return `an empty value before ${b}`;
      if (a === null || b === null) continue;
      if ((a - b) * sign > 0) return `${a} before ${b}`;
      continue;
    }
    if (a.toLowerCase().localeCompare(b.toLowerCase(), 'en', { sensitivity: 'base' }) * sign > 0 && (a.toLowerCase() < b.toLowerCase() ? -1 : 1) * sign > 0) return `${a} before ${b}`;
  }
  return '';
}
const setField = (frame, id, value) => frame.evaluate(({ id, value }) => { const el = document.getElementById(id); if (el.type === 'checkbox') { el.checked = !!value; el.dispatchEvent(new Event('change', { bubbles: true })); } else { el.value = value; el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })); } }, { id, value });
const statusText = (frame, id) => frame.evaluate((id) => document.getElementById(id).textContent, id);
const WAIT = 700;   // the field's 250 ms debounce, the busy state's frame and the route's answer

const palettes = {};
try {
  for (const theme of ['dark', 'light']) {
    const { context, page, errors } = await open(theme);
    await clickButton(page, 'Tools'); await sleep(400);
    check(`${theme}: the Diagnostics page opens`, await clickButton(page, 'Diagnostics'));
    const opened = await page.waitForFunction((name) => { const b = Array.from(document.querySelectorAll('button')).find((el) => el.textContent.includes(name)); if (!b) return false; b.click(); return true; }, REPORT.name, { timeout: 20000 }).then(() => true).catch(() => false);
    check(`${theme}: the synthetic report is listed and opens`, opened);
    await page.waitForFunction(() => Array.from(document.querySelectorAll('div.cursor-pointer span')).some((s) => s.textContent.trim() === 'System'), null, { timeout: 20000 }).catch(() => {});
    check(`${theme}: System expands`, ['expanded', 'already'].includes(await expandGroup(page, 'System')));
    await sleep(400);
    const labels = await sidebarLabels(page);
    check(`${theme}: the sidebar offers Open Files under System, right after Processes`, labels.indexOf('Open Files') === labels.indexOf('Processes') + 1 && labels.indexOf('Processes') > labels.indexOf('System'), labels.join(','));
    check(`${theme}: Open Files clicked`, await clickSidebarSpan(page, 'Open Files'));
    const frame = await diagnosticsFrame(page, '#openFilesTable');
    check(`${theme}: Open Files rendered in the diagnostics frame`, !!frame);
    if (!frame) { await context.close(); continue; }
    await sleep(1200);
    const iframe = await page.$('iframe[title="Diagnostics content"]');
    const shotFrame = async (name) => {
      const file = path.join(OUT, `${name}-${theme}.png`);
      const h = await frame.evaluate(() => document.body.scrollHeight);
      await page.setViewportSize({ width: 1360, height: Math.min(6000, h + 140) });
      await sleep(700);
      await iframe.screenshot({ path: file });
      await page.setViewportSize({ width: 1360, height: 900 });
      await sleep(300);
      console.log(`  screenshot: ${file}`);
    };
    const before = asked.length;

    // ---- the strip and the charts ----
    const top = await frame.evaluate(() => {
      const chart = (id) => window.Chart.getChart(document.getElementById(id));
      const strip = Array.from(document.querySelectorAll('.ui-finding')).map((f) => f.querySelector('.ui-badge').textContent.trim() + ': ' + f.querySelector('.ui-finding-title').textContent.trim());
      const canvases = ['ofTypeChart', 'ofTopChart', 'ofUserChart'].map((id) => { const c = document.getElementById(id); const card = c.closest('[data-chart-card]'); return { id, w: c.clientWidth, h: c.clientHeight, drawn: !!chart(id), card: !!card, title: card ? card.querySelector('.ui-card-title').textContent.trim() : '' }; });
      const type = chart('ofTypeChart'), topChart = chart('ofTopChart'), user = chart('ofUserChart');
      const legend = type.legend && type.legend.legendItems ? type.legend.legendItems.map((i) => ({ text: i.text, fill: String(i.fillStyle) })) : [];
      const colours = type.getDatasetMeta(0).data.map((arc) => String(arc.options.backgroundColor));
      const tip = (c, raw, i) => { const cb = c.options.plugins.tooltip.callbacks; const title = () => { try { return String(cb.title([{ dataIndex: i, raw, dataset: c.data.datasets[0] }])); } catch { return ''; } }; return [title(), String(cb.label({ dataIndex: i, raw, dataset: c.data.datasets[0] })), cb.afterBody ? [].concat(cb.afterBody([{ dataIndex: i, raw, dataset: c.data.datasets[0] }])).join(' / ') : ''].join(' | '); };
      const order = Array.from(document.querySelectorAll('#diagnostics-content > *, body > *')).filter((e) => e.matches && (e.matches('.ui-findings') || e.matches('.ui-grid-charts') || e.matches('#of-views') || e.matches('#of-files-panel'))).map((e) => e.className.split(' ')[0] || e.id);
      return {
        strip, canvases, legend, colours, order,
        typeLabels: type.data.labels, typeSum: type.data.datasets[0].data.reduce((a, b) => a + b, 0), typeCounts: type.data.datasets[0].data.slice(), typeKind: type.config.type,
        topLabels: topChart.data.labels, topValues: topChart.data.datasets[0].data, topAxis: topChart.options.indexAxis, userLabels: user.data.labels, userAxis: user.options.indexAxis,
        tipType: tip(type, 12345, 0), tipTop: tip(topChart, 990, 0), tipUser: tip(user, 1085, 0),
        chips: Array.from(document.querySelectorAll('#of-views .ui-chip')).map((c) => c.textContent.replace(/\s+/g, ' ').trim() + (c.classList.contains('ui-on') ? '*' : '') + '/' + c.getAttribute('aria-pressed')),
        gridCols: getComputedStyle(document.querySelector('.ui-grid-charts')).gridTemplateColumns.split(' ').length,
      };
    });
    check(`${theme}: the Findings strip comes first, worst first: the process at its descriptor limit (BAD), the deleted logs holding 6.7 GiB (WARN)`, top.order[0] === 'ui-findings' && top.order[1] === 'ui-grid-charts' && top.strip[0] === 'BAD: 1 process near the open-files limit' && top.strip.filter((t) => /^WARN/.test(t))[0] === 'WARN: 2 deleted files still open, holding 6.7 GiB on disk', JSON.stringify({ order: top.order, strip: top.strip }));
    check(`${theme}: three chart cards side by side above the table, each drawn by the shared helper on a canvas with a size`, top.gridCols === 3 && top.canvases.every((c) => c.drawn && c.card && c.w > 150 && c.h > 80) && top.canvases[1].title === 'Top 10 processes by open files', JSON.stringify({ cols: top.gridCols, canvases: top.canvases }));
    check(`${theme}: open files by type is a doughnut whose segments add up to every open file, with a legend entry per type and its count (regular, directory, IPv4, IPv6, unix, pipe, other, deleted)`,
      top.typeKind === 'doughnut' && top.typeSum === 1477 && top.typeLabels.join() === 'regular file,directory,IPv4 socket,IPv6 socket,unix socket,pipe / FIFO,other,deleted, still open' && top.legend.map((l) => l.text.toLowerCase()).join() === top.typeLabels.map((l, i) => l.toLowerCase() + ' ' + top.typeCounts[i]).join(), JSON.stringify({ sum: top.typeSum, labels: top.typeLabels, legend: top.legend.map((l) => l.text) }));
    check(`${theme}: the doughnut's colours are the palette's roles: eight different colours, none black or transparent, the legend's swatches the same`, new Set(top.colours).size === 8 && top.colours.every((c) => !/^(#000|#000000|rgba?\(0, 0, 0|transparent)/.test(c)) && top.legend.every((l, i) => l.fill === top.colours[i]), JSON.stringify({ colours: top.colours, legend: top.legend.map((l) => l.fill) }));
    palettes[theme] = top.colours;
    check(`${theme}: the top processes are horizontal bars, the most open files first (the same name twice told apart by the PID), the users too`, top.topAxis === 'y' && top.userAxis === 'y' && top.topLabels.length === 10 && top.topLabels[0] === 'example-worker (4311)' && top.topValues[0] === 990 && top.topValues.every((v, i) => i === 0 || top.topValues[i - 1] >= v) && top.userLabels.join() === 'svcuser,apache,root,chrony,user', JSON.stringify({ labels: top.topLabels, values: top.topValues, users: top.userLabels }));
    check(`${theme}: the tooltips use the shared number format (12.3k, a share in %) and say what a click does`, /12\.3k open files \(\d+(\.\d)?%\)/.test(top.tipType) && /example-worker \(pid 4311, svcuser\)/.test(top.tipTop) && /open files: 990/.test(top.tipTop) && /983 descriptors/.test(top.tipTop) && /4 deleted, still open/.test(top.tipTop) && /click: filter to this/.test(top.tipTop) && /user svcuser/.test(top.tipUser) && /73\.5% of the open files/.test(top.tipUser), JSON.stringify([top.tipType, top.tipTop, top.tipUser]));
    check(`${theme}: three view chips with their counts, Open files selected`, top.chips.join(' | ') === 'Open files 1477*/true | Top processes 22/false | File watchers (inotify) 115/false', top.chips.join(' | '));

    // ---- Open files ----
    let rows = await tableRows(frame, 'openFilesTable');
    const first = await frame.evaluate(() => { const r = document.querySelector('#openFilesTable tbody tr.ui-xrow'); const size = r.cells[6], name = r.cells[7]; return { size: size.textContent.trim(), sizeTitle: size.title, name: name.textContent.replace(/\s+/g, ' ').trim(), badge: (name.querySelector('.ui-badge') || {}).textContent, badgeClass: (name.querySelector('.ui-badge') || {}).className, headers: Array.from(document.querySelectorAll('#openFilesTable thead th')).map((th) => th.textContent.trim()) }; });
    check(`${theme}: Open files: the first page (100 rows) came with the tab, no request yet; the columns of the Processes table's kind (command, PID, user, FD, type, size, name)`, rows.length === 100 && asked.length === before && first.headers.join('|') === '|Command|PID|User|FD|Type|Size|Name', JSON.stringify({ rows: rows.length, asked: asked.length - before, headers: first.headers }));
    check(`${theme}: Open files: the largest first (Size, descending, the one marker), a deleted file badged; the size through the shared byte formatter, KiB on hover`, (await sortState(frame, 'openFilesTable')).join() === 'size:descending' && ordered(rows.map((r) => r.size), 'size', 'descending') === ''
      && first.size === '6 GiB' && first.sizeTitle === '6,291,577 KiB (6,442,574,400 bytes)' && first.badge === 'deleted' && /ui-badge-warn/.test(first.badgeClass) && first.name === 'deleted /var/log/example/worker payments.log.1 (deleted)', JSON.stringify(first));
    check(`${theme}: Open files: the status counts every row and the pager has its pages`, /^Showing 1–100 of 1,477 open files$/.test(await statusText(frame, 'of-files-status')) && await frame.evaluate(() => { const p = document.getElementById('of-files-pager'); return !p.hidden && p.querySelectorAll('.ui-pager-page').length >= 3; }), await statusText(frame, 'of-files-status'));
    await shotFrame('open-files');
    const sortProblems = [];
    for (const key of ['command', 'pid', 'user', 'fd', 'type', 'size', 'name']) {
      for (let click = 0; click < 2; click++) {
        await clickHeader(frame, 'openFilesTable', key); await sleep(WAIT);
        const marks = await sortState(frame, 'openFilesTable');
        rows = await tableRows(frame, 'openFilesTable');
        const dir = marks.length === 1 && marks[0].startsWith(key + ':') ? marks[0].split(':')[1] : '';
        if (!dir) { sortProblems.push(`${key}: the marker is ${marks.join('+') || 'nowhere'}`); continue; }
        const bad = ordered(rows.map((r) => r[key]), key, dir);
        if (bad || rows.length !== 100) sortProblems.push(`${key} ${dir}: ${bad || rows.length + ' rows'}`);
      }
    }
    const sortsAsked = asked.slice(before).map((q) => q.sort + ':' + q.dir);
    check(`${theme}: Open files: every column sorts both ways on real values (PID and size as numbers, FD by the descriptor's number, text without regard to case), one marker, by the backend`, sortProblems.length === 0 && new Set(sortsAsked).size === 14, sortProblems.join('; ') + ' asked ' + sortsAsked.join(','));
    await clickHeader(frame, 'openFilesTable', 'size'); await sleep(WAIT);   // back to the largest first
    await clickHeader(frame, 'openFilesTable', 'size'); await sleep(WAIT);
    if ((await sortState(frame, 'openFilesTable')).join() !== 'size:descending') { await clickHeader(frame, 'openFilesTable', 'size'); await sleep(WAIT); }

    await setField(frame, 'ofSearch', 'access_log'); await sleep(WAIT);
    rows = await tableRows(frame, 'openFilesTable');
    check(`${theme}: the search answers "who has this file open": the four httpd processes holding access_log and ssl_access_log, "filtered from" in the status`, rows.length === 8 && rows.every((r) => r.command === 'httpd' && /access_log$/.test(r.name)) && new Set(rows.map((r) => r.pid)).size === 4 && /^Showing 1–8 of 8 open files \(filtered from 1,477\)$/.test(await statusText(frame, 'of-files-status')), JSON.stringify(rows.slice(0, 2)) + await statusText(frame, 'of-files-status'));
    await setField(frame, 'ofSearch', 'batch 0000\\d\\.dat$'); await sleep(WAIT);
    rows = await tableRows(frame, 'openFilesTable');
    check(`${theme}: the search takes a regular expression and finds names with blanks`, rows.length > 0 && rows.every((r) => /batch 0000\d\.dat$/.test(r.name)), JSON.stringify(rows.slice(0, 2)));
    await setField(frame, 'ofSearch', '(deleted'); await sleep(WAIT);
    check(`${theme}: a broken regular expression is searched as text, and the status says so`, (await tableRows(frame, 'openFilesTable')).length === 3 && /not a regular expression: searched as text/.test(await statusText(frame, 'of-files-status')), await statusText(frame, 'of-files-status'));
    await setField(frame, 'ofSearch', 'svcuser'); await sleep(WAIT);
    check(`${theme}: the search finds a user's files`, /of 1,085 open files \(filtered from 1,477\)/.test(await statusText(frame, 'of-files-status')), await statusText(frame, 'of-files-status'));
    await setField(frame, 'ofSearch', ''); await setField(frame, 'ofDeleted', true); await sleep(WAIT);
    rows = await tableRows(frame, 'openFilesTable');
    check(`${theme}: "Deleted only": the four deleted files with their sizes, the largest first`, rows.length === 4 && rows.map((r) => r.size).join() === '6442574400,734003200,268435456,' && rows.slice(0, 3).every((r) => /\(deleted\)$/.test(r.name)), JSON.stringify(rows.map((r) => [r.size, r.name])));
    await setField(frame, 'ofDeleted', false); await setField(frame, 'ofType', 'ipv6'); await sleep(WAIT);
    rows = await tableRows(frame, 'openFilesTable');
    check(`${theme}: the Type filter: the five IPv6 sockets`, rows.length === 5 && rows.every((r) => r.type === 'IPv6'), JSON.stringify(rows.map((r) => r.type)));
    await setField(frame, 'ofType', ''); await setField(frame, 'ofPid', '2301'); await sleep(WAIT);
    rows = await tableRows(frame, 'openFilesTable');
    check(`${theme}: the PID filter: one process's files`, rows.length > 5 && rows.every((r) => r.pid === 2301 && r.command === 'httpd'), JSON.stringify(rows.slice(0, 2)));
    await setField(frame, 'ofPid', ''); await sleep(WAIT);

    const paged = await frame.evaluate(async () => {
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const pager = document.getElementById('of-files-pager');
      const firstName = () => document.querySelector('#openFilesTable tbody tr.ui-xrow').cells[7].title;
      const one = firstName();
      Array.from(pager.querySelectorAll('.ui-pager-page')).find((b) => b.textContent.trim() === '2').click(); await sleep(600);
      const two = firstName(), status2 = document.getElementById('of-files-status').textContent, current = pager.querySelector('[aria-current="page"]').textContent.trim();
      const size = document.getElementById('ofPageSize'); size.value = '250'; size.dispatchEvent(new Event('change', { bubbles: true })); await sleep(600);
      const count250 = document.querySelectorAll('#openFilesTable tbody tr.ui-xrow').length, status250 = document.getElementById('of-files-status').textContent;
      size.value = '100'; size.dispatchEvent(new Event('change', { bubbles: true })); await sleep(600);
      return { one, two, status2, current, count250, status250, options: Array.from(size.options).map((o) => o.value).join() };
    });
    check(`${theme}: the pager: page 2 shows rows 101 to 200, rows per page 250 shows 250 from the first page again (never the whole listing: no "All")`, paged.current === '2' && paged.one !== paged.two && /^Showing 101–200 of 1,477 open files$/.test(paged.status2) && paged.count250 === 250 && /^Showing 1–250 of/.test(paged.status250) && paged.options === '50,100,250,500,1000', JSON.stringify(paged));

    const expanded = await frame.evaluate(() => {
      const row = document.querySelector('#openFilesTable tbody tr.ui-xrow');
      row.querySelector('.ui-xrow-btn').click();
      const panel = row.nextElementSibling;
      const kv = Array.from(panel.querySelectorAll('.ui-kv > div')).map((d) => d.querySelector('dt').textContent + '=' + d.querySelector('dd').textContent);
      const code = panel.querySelector('.ui-code'); const copy = code && code.querySelector('button');
      const out = { open: !panel.hidden, expanded: row.getAttribute('aria-expanded'), kv, code: code ? code.querySelector('pre').textContent : '', copy: copy ? (copy.getAttribute('aria-label') || copy.title || copy.textContent) : '', fdTitle: row.cells[4].title, userTitle: row.cells[3].title };
      return out;
    });
    check(`${theme}: a row opens into its details: the process, the user with its id, what the descriptor is, the size in bytes, the device and the node, and the whole name with a copy button`,
      expanded.open && expanded.expanded === 'true' && expanded.kv.join('; ') === 'Command=example-worker; PID=4311; User=svcuser (uid 990); FD=980w (descriptor 980, open for writing); Type=REG; Size=6 GiB (6,442,574,400 bytes); Device=253,3; Node=' + expanded.kv[7].split('=')[1]
      && expanded.code === '/var/log/example/worker payments.log.1 (deleted)' && /Copy name/.test(expanded.copy) && expanded.fdTitle === 'descriptor 980, open for writing' && expanded.userTitle === 'uid 990', JSON.stringify(expanded));
    await shotFrame('open-files-row');
    await frame.evaluate(() => document.querySelector('#openFilesTable tbody tr.ui-xrow .ui-xrow-btn').click());

    // ---- Top processes ----
    await frame.evaluate(() => document.querySelector('#of-views [data-view="processes"]').click()); await sleep(400);
    const procView = await frame.evaluate(() => ({
      filesHidden: document.getElementById('of-files-panel').hidden, shown: !document.getElementById('of-processes-panel').hidden && document.getElementById('openFilesProcesses').getBoundingClientRect().height > 50,
      chips: Array.from(document.querySelectorAll('#of-views .ui-chip')).map((c) => (c.classList.contains('ui-on') ? '*' : '') + c.getAttribute('aria-pressed')).join(),
      headers: Array.from(document.querySelectorAll('#openFilesProcesses thead th')).map((th) => th.textContent.trim()), status: document.getElementById('of-processes-status').textContent,
      firstRow: Array.from(document.querySelector('#openFilesProcesses tbody tr').cells).map((td) => td.textContent.trim()), limitTitle: document.querySelector('#openFilesProcesses tbody tr').lastElementChild.title, deletedTitle: document.querySelector('#openFilesProcesses tbody tr').cells[12].title,
    }));
    check(`${theme}: the chip switches to Top processes: the 22 processes, the most open files first, with the breakdown by type, the deleted files and the share of the descriptor limit`,
      procView.filesHidden && procView.shown && procView.chips === 'false,*true,false' && procView.headers.join('|') === 'Command|PID|User|Open files|Descriptors|REG|DIR|IPv4|IPv6|unix|FIFO|Other|Deleted|Of limit' && /^Showing 1–22 of 22 processes$/.test(procView.status)
      && procView.firstRow.join('|') === 'example-worker|4311|svcuser|990|983|204|197|196|0|195|195|3|4|96%' && procView.limitTitle === '983 of 1,024 descriptors' && procView.deletedTitle === '6.9 GiB in deleted files', JSON.stringify(procView));
    await shotFrame('open-files-processes');
    const procProblems = [];
    for (const key of ['command', 'pid', 'user', 'total', 'fds', 'reg', 'dir', 'ipv4', 'ipv6', 'unix', 'fifo', 'other', 'deleted', 'limit_pct']) {
      for (let click = 0; click < 2; click++) {
        await clickHeader(frame, 'openFilesProcesses', key); await sleep(60);
        const marks = await sortState(frame, 'openFilesProcesses');
        const prows = await tableRows(frame, 'openFilesProcesses');
        const dir = marks.length === 1 && marks[0].startsWith(key + ':') ? marks[0].split(':')[1] : '';
        if (!dir) { procProblems.push(`${key}: the marker is ${marks.join('+') || 'nowhere'}`); continue; }
        const bad = ordered(prows.map((r) => r[key]), key, dir);
        if (bad || prows.length !== 22) procProblems.push(`${key} ${dir}: ${bad || prows.length + ' rows'}`);
      }
    }
    check(`${theme}: Top processes: every column sorts both ways on real values (the counts as numbers, a process without a captured limit last either way), one marker`, procProblems.length === 0, procProblems.join('; '));
    await clickHeader(frame, 'openFilesProcesses', 'total'); await sleep(60);
    await setField(frame, 'ofProcSearch', '^httpd'); await sleep(WAIT);
    let prows = await tableRows(frame, 'openFilesProcesses');
    check(`${theme}: Top processes: the search (a regular expression) and the minimum narrow the list`, prows.length === 4 && prows.every((r) => r.command === 'httpd') && /\(filtered from 22\)/.test(await statusText(frame, 'of-processes-status')), JSON.stringify(prows.map((r) => r.command)));
    await setField(frame, 'ofProcSearch', ''); await setField(frame, 'ofProcMin', '70'); await sleep(WAIT);
    prows = await tableRows(frame, 'openFilesProcesses');
    check(`${theme}: ... "Open files ≥ 70" leaves the two workers and the CGI program with its inotify descriptors`, prows.map((r) => r.pid).sort().join() === '4311,4312,5123', JSON.stringify(prows.map((r) => r.pid)));
    await setField(frame, 'ofProcMin', ''); await sleep(WAIT);
    // a click on a process: its files in the Open files view
    await frame.evaluate(() => { const b = Array.from(document.querySelectorAll('#openFilesProcesses tbody .ui-link')).find((x) => x.closest('tr').getAttribute('data-pid') === '4312'); b.click(); }); await sleep(WAIT);
    rows = await tableRows(frame, 'openFilesTable');
    const afterProc = await frame.evaluate(() => ({ files: !document.getElementById('of-files-panel').hidden, procs: document.getElementById('of-processes-panel').hidden, pid: document.getElementById('ofPid').value, chip: document.querySelector('#of-views .ui-on').getAttribute('data-view'), status: document.getElementById('of-files-status').textContent }));
    check(`${theme}: a click on a process shows its files: the Open files view, the PID filter set, only that process's 74 rows`, afterProc.files && afterProc.procs && afterProc.pid === '4312' && afterProc.chip === 'files' && rows.length === 74 && rows.every((r) => r.pid === 4312) && /^Showing 1–74 of 74 open files \(filtered from 1,477\)$/.test(afterProc.status), JSON.stringify(afterProc));
    await setField(frame, 'ofPid', ''); await sleep(WAIT);

    // a click on a bar of the top-processes chart does the same
    await frame.evaluate(() => document.querySelector('#of-views [data-view="processes"]').click()); await sleep(300);
    const bar = await frame.evaluate(() => { const c = window.Chart.getChart(document.getElementById('ofTopChart')); const el = c.getDatasetMeta(0).data[1]; document.getElementById('ofTopChart').scrollIntoView({ block: 'center' }); return { x: (el.base + el.x) / 2, y: el.y, label: c.data.labels[1], key: c.data.keys[1] }; });
    await frame.locator('#ofTopChart').click({ position: { x: bar.x, y: bar.y }, force: true }); await sleep(WAIT);
    rows = await tableRows(frame, 'openFilesTable');
    const afterBar = await frame.evaluate(() => ({ files: !document.getElementById('of-files-panel').hidden, pid: document.getElementById('ofPid').value, chip: document.querySelector('#of-views .ui-on').getAttribute('data-view') }));
    check(`${theme}: a click on a bar of the top-processes chart ("${bar.label}") filters the Open files view to that process`, afterBar.files && afterBar.chip === 'files' && afterBar.pid === String(bar.key) && rows.length > 0 && rows.every((r) => String(r.pid) === String(bar.key)), JSON.stringify({ bar, afterBar, rows: rows.length }));
    await setField(frame, 'ofPid', ''); await sleep(WAIT);
    check(`${theme}: clearing the PID brings every row back`, /^Showing 1–100 of 1,477 open files$/.test(await statusText(frame, 'of-files-status')), await statusText(frame, 'of-files-status'));
    check(`${theme}: every request named the report's directory and a page of at most 1000 rows`, asked.slice(before).length > 20 && asked.slice(before).every((q) => q.directory === path.join(work, NAME) && q.page_size <= 1000));

    // ---- File watchers (inotify) ----
    await frame.evaluate(() => document.querySelector('#of-views [data-view="inotify"]').click()); await sleep(900);
    const watch = await frame.evaluate(() => {
      const chart = (id) => window.Chart.getChart(document.getElementById(id));
      const view = document.getElementById('of-inotify-view');
      const cells = (id) => Array.from(document.getElementById(id).tBodies[0].rows).map((r) => Array.from(r.cells).map((td) => td.textContent.replace(/\s+/g, ' ').trim()));
      const user = chart('inUserChart'), top = chart('inTopChart'), prog = chart('inProgramChart');
      const tip = (c, i) => { const cb = c.options.plugins.tooltip.callbacks; try { return [].concat(cb.afterBody([{ dataIndex: i, raw: c.data.datasets[0].data[i], dataset: c.data.datasets[0] }]) || []).join(' / '); } catch { return ''; } };
      const code = Array.from(view.querySelectorAll('.ui-code')).map((c) => ({ text: c.querySelector('pre').textContent, inNote: !!c.closest('#of-inotify-note'), copy: (c.querySelector('button') || {}).getAttribute ? (c.querySelector('button').getAttribute('aria-label') || c.querySelector('button').title || c.querySelector('button').textContent) : '' }));
      const meter = document.querySelector('#inotifyUsers tbody tr .ui-meter');
      return {
        shown: !view.hidden && view.getBoundingClientRect().height > 200, othersHidden: document.getElementById('of-files-panel').hidden && document.getElementById('of-processes-panel').hidden,
        chips: Array.from(document.querySelectorAll('#of-views .ui-chip')).map((c) => (c.classList.contains('ui-on') ? '*' : '') + c.getAttribute('aria-pressed')).join(),
        notes: view.querySelectorAll('.ui-note').length,
        order: Array.from(view.children).filter((e) => e.offsetParent !== null).map((e) => e.id || e.className.split(' ')[0]),
        stats: Array.from(view.querySelectorAll('#of-inotify-summary .ui-card')).map((c) => { const v = c.querySelector('.ui-stat-value'), b = c.querySelector('.ui-card-title .ui-badge'), sub = c.querySelector('.ui-card-sub'); return { top: Math.round(c.getBoundingClientRect().top), title: c.querySelector('.ui-card-title > span').textContent.trim(), sub: sub ? sub.textContent.trim() : '', hint: sub ? (sub.title || '') : '', badge: b ? b.textContent.trim() : '', badgeClass: b ? b.className : '', badgeColour: b ? getComputedStyle(b).color : '', value: v.textContent.trim(), valueClass: v.className, valueColour: getComputedStyle(v).color, size: parseFloat(getComputedStyle(v).fontSize), line: c.querySelector('.ui-muted').textContent.replace(/\s+/g, ' ').trim(), right: c.getBoundingClientRect().right, top: Math.round(c.getBoundingClientRect().top) }; }),
        kernelCard: (() => { const c = document.querySelector('#of-inotify-summary .ui-card'); const cs = getComputedStyle(c); return cs.borderTopWidth + '/' + cs.display + '/' + cs.flexDirection; })(), viewRight: view.getBoundingClientRect().right,
        statCols: getComputedStyle(view.querySelector('#of-inotify-summary .ui-grid')).gridTemplateColumns.split(' ').length,
        line: (document.getElementById('of-inotify-instances-line') || {}).textContent, lineNext: (() => { const l = document.getElementById('of-inotify-instances-line'), p = l.closest('.panel'), t = p.querySelector('table'); return (l.compareDocumentPosition(t) & Node.DOCUMENT_POSITION_FOLLOWING ? t.id : '') + '>' + p.nextElementSibling.querySelector('table').id; })(),
        titles: Array.from(view.querySelectorAll('.ui-card-title > span:first-child')).map((t) => t.textContent.trim()), heads: ['inotifyUsers', 'inotifyProcesses'].map((id) => Array.from(document.getElementById(id).tHead.rows[0].cells).map((th) => th.textContent.trim()).join('|')),
        canvases: ['inUserChart', 'inTopChart', 'inProgramChart'].map((id) => { const c = document.getElementById(id); return { id, w: c.clientWidth, h: c.clientHeight, drawn: !!chart(id), card: !!c.closest('[data-chart-card]') }; }),
        gridCols: getComputedStyle(view.querySelector('.ui-grid-charts')).gridTemplateColumns.split(' ').length,
        userLabels: user.data.labels, userValues: user.data.datasets[0].data, userAxis: user.options.indexAxis, userColours: user.getDatasetMeta(0).data.map((b) => String(b.options.backgroundColor)), userTip: tip(user, 0),
        topLabels: top.data.labels, topValues: top.data.datasets[0].data, topTip: tip(top, 0),
        progKind: prog.config.type, progLabels: prog.data.labels, progSum: prog.data.datasets[0].data.reduce((a, b) => a + b, 0),
        limits: cells('inotifyLimits').map((r) => r[0] + '=' + r[1] + '@' + r[4]), limitsWhat: cells('inotifyLimits').map((r) => r[2]).join(' | '), users: cells('inotifyUsers'), userRowClass: document.querySelector('#inotifyUsers tbody tr').className.trim(),
        meter: meter ? { role: meter.getAttribute('data-role'), text: meter.querySelector('.ui-meter-value').textContent.trim(), title: meter.title } : null,
        procs: cells('inotifyProcesses'), log: cells('inotifyLog').map((r) => r.slice(0, 4).join(' | ')), logBadges: Array.from(document.querySelectorAll('#inotifyLog .ui-badge')).every((b) => /ui-badge-warn/.test(b.className)),
        count: document.querySelector('#of-inotify-toolbar .ui-count-text').textContent.trim(), controls: view.querySelectorAll('.ui-nest').length, code, muted: Array.from(view.querySelectorAll('.ui-muted')).map((m) => m.textContent.replace(/\s+/g, ' ').trim()),
      };
    });
    check(`${theme}: the third chip shows File watchers (the other two views hidden): the status cards first, then the charts, the limits, the two tables of watchers, the log; no note and no command block`, watch.shown && watch.othersHidden && watch.chips === 'false,false,*true'
      && watch.order.join() === 'of-inotify-summary,ui-grid-charts,panel,panel,panel,panel' && watch.notes === 0 && watch.code.length === 0, JSON.stringify({ shown: watch.shown, chips: watch.chips, order: watch.order, notes: watch.notes }));
    const st = Object.fromEntries(watch.stats.map((c) => [c.title, c]));
    check(`${theme}: four status cards with their badges in ONE row (max_user_watches beside the other three), inside the view's width, the figures large: Watches in use, Watchers, Limit messages in the logs, max_user_watches`, watch.stats.map((c) => c.title).join('|') === 'Watches in use|Watchers|Limit messages in the logs|max_user_watches' && new Set(watch.stats.map((c) => c.top)).size === 1 && watch.statCols === 4
      && watch.stats.every((c) => c.size >= 18 && c.right <= watch.viewRight + 1 && /^(GOOD|WARN|BAD|NO DATA)$/.test(c.badge)), JSON.stringify(watch.stats.map((c) => [c.title, c.badge, c.size, Math.round(c.right)])));
    check(`${theme}: "Watches in use (whole system, estimated): 7,702 of 8,192 (94%)" WARN; "Watchers (most by one user): apache 105 of 128 (82%)" WARN; "Limit messages in the logs: 3" BAD; "max_user_watches: 8,192" WARN as the watches in use (94% of the report's own value), its line neutral`,
      st['Watches in use'].sub === 'whole system, estimated' && st['Watches in use'].value === '7,702 of 8,192 (94%)' && st['Watches in use'].badge === 'WARN' && st.Watchers.sub === 'most by one user' && st.Watchers.value === 'apache 105 of 128 (82%)' && st.Watchers.badge === 'WARN'
      && st['Limit messages in the logs'].value === '3' && st['Limit messages in the logs'].badge === 'BAD' && st.max_user_watches.value === '8,192' && st.max_user_watches.badge === 'WARN' && st.max_user_watches.badge === st['Watches in use'].badge && st.max_user_watches.line === 'Watches one user may hold (sysctl).', JSON.stringify(watch.stats.map((c) => [c.title, c.sub, c.value, c.badge])));
    check(`${theme}: the badges are the shared badge (the strip's kinds) and the figures take the shared warning and danger colours: a BAD figure is not a WARN figure's colour`, /ui-badge-warn/.test(st.Watchers.badgeClass) && /ui-badge-bad/.test(st['Limit messages in the logs'].badgeClass) && /ui-warn/.test(st.Watchers.valueClass) && /ui-bad/.test(st['Limit messages in the logs'].valueClass)
      && st.Watchers.valueColour !== st['Limit messages in the logs'].valueColour && st.Watchers.valueColour === st['Watches in use'].valueColour, JSON.stringify(watch.stats.map((c) => [c.title, c.badgeClass, c.valueClass, c.valueColour])));
    check(`${theme}: the Watches in use card says what the figure is (all users together, an estimate, the per-user limit) and nothing about processes; its hint is the command for the live system`, st['Watches in use'].line === 'All users together, estimated from the kernel (proc/slabinfo). Limit: max_user_watches per user.'
      && st['Watches in use'].hint === "Per process: run on the live system: for p in /proc/[0-9]*; do n=$(cat $p/fdinfo/* 2>/dev/null | grep -c '^inotify'); [ $n -gt 0 ] && echo \"$n $(cat $p/comm)\"; done | sort -rn | head", JSON.stringify(st['Watches in use']));
    check(`${theme}: instances are called watchers (the charts, the tables, the columns with the 128 limit, the limits table), and one line directly above the user and process tables keeps them apart from watches`,
      watch.titles.join('|') === 'Watches in use|Watchers|Limit messages in the logs|max_user_watches|Watchers by user|Top 5 processes by watchers|Watchers by program|Limits|Watchers by user|Watchers by process|Log messages of a limit that was hit'
      && watch.heads[0] === 'User|Processes|Watchers|Of the limit (128)|Most in' && watch.heads[1] === "Command|PID|User|Watchers|Of the user's limit (128)" && watch.line === 'A watcher can hold many watches; only watchers are counted per process.' && /watchers \(inotify instances\) one user may open/.test(watch.limitsWhat) && watch.lineNext === 'inotifyUsers>inotifyProcesses', JSON.stringify({ titles: watch.titles, heads: watch.heads, line: watch.line }));
    check(`${theme}: File watchers: three chart cards drawn by the shared helper once the view shows, each with a size`, watch.gridCols === 3 && watch.canvases.every((c) => c.drawn && c.card && c.w > 150 && c.h > 60), JSON.stringify(watch.canvases));
    check(`${theme}: the watchers by user are horizontal bars with the limit: apache's 105 of 128 on the warning colour, root's 10 not`, watch.userAxis === 'y' && watch.userLabels.join() === 'apache,root' && watch.userValues.join() === '105,10' && watch.userColours[0] !== watch.userColours[1]
      && /1 process/.test(watch.userTip) && /82% of max_user_instances/.test(watch.userTip) && /capacity 128/.test(watch.userTip), JSON.stringify({ labels: watch.userLabels, values: watch.userValues, colours: watch.userColours, tip: watch.userTip }));
    check(`${theme}: the top processes by watchers (example-cgi first, 105) and the programs' doughnut adding up to every watcher`, watch.topLabels[0] === 'example-cgi' && watch.topValues.join() === '105,5,2,2,1' && /91\.3% of the watchers/.test(watch.topTip) && /click: filter to this/.test(watch.topTip)
      && watch.progKind === 'doughnut' && watch.progSum === 115 && watch.progLabels.join() === 'example-cgi,systemd,NetworkManager,tuned,crond', JSON.stringify({ labels: watch.topLabels, values: watch.topValues, tip: watch.topTip, prog: watch.progLabels }));
    check(`${theme}: the limits of sysctl -a with where they were read and where they are configured (the estimate of the watches is in the summary, not under the table)`, watch.limits.join('; ') === 'fs.inotify.max_user_watches=8,192@sos_commands/kernel/sysctl_-a; fs.inotify.max_user_instances=128@sos_commands/kernel/sysctl_-a; fs.inotify.max_queued_events=16,384@sos_commands/kernel/sysctl_-a'
      && watch.muted.some((m) => /^Configured in etc\/sysctl\.d\/90-example\.conf \(fs\.inotify\.max_user_watches = 8192\)\.$/.test(m)) && !watch.muted.some((m) => /An estimate, and not per process or user/.test(m)), JSON.stringify({ limits: watch.limits, muted: watch.muted }));
    check(`${theme}: the users: apache's row marked, its share on the shared meter in the warning role (the same threshold as the Finding)`, watch.users.map((r) => r.join('|')).join('; ') === 'apache|1|105|82.0%|example-cgi (pid 5123); root|4|10|7.8%|systemd (pid 1)' && watch.userRowClass === 'ui-row-warn'
      && watch.meter && watch.meter.role === 'warn' && watch.meter.text === '82.0%' && watch.meter.title === '105 of 128 watchers', JSON.stringify({ users: watch.users, cls: watch.userRowClass, meter: watch.meter }));
    check(`${theme}: the processes, the most watchers first, and the count`, watch.procs.map((r) => r.join('|')).join('; ') === 'example-cgi|5123|apache|105|82.0%; systemd|1|root|5|3.9%; NetworkManager|901|root|2|1.6%; tuned|6001|root|2|1.6%; crond|7001|root|1|0.8%' && watch.count === '5', JSON.stringify({ procs: watch.procs, count: watch.count }));
    check(`${theme}: the log messages of a limit that was hit, each with its limit badged (the backup's full disk is not one)`, watch.log.length === 3 && watch.logBadges && /^Oct 12 13:05:00 \| example-cgi \| watch limit \(ENOSPC\) \| inotify_add_watch\(\/srv\/example\/spool\/in\) failed: No space left on device$/.test(watch.log[0])
      && /example-worker \| watch limit \(ENOSPC\) \| Error: ENOSPC: System limit for number of file watchers reached/.test(watch.log[1]) && /systemd \| watcher limit \(EMFILE\) \| Failed to allocate directory watch: Too many open files$/.test(watch.log[2]), JSON.stringify(watch.log));
    await shotFrame('open-files-inotify');
    await frame.evaluate(() => document.getElementById('of-inotify-view').scrollIntoView({ block: 'start' })); await sleep(200);
    const watchProblems = [];
    const WATCH_TABLES = { inotifyLimits: ['name', 'value', 'what', 'default', 'source'], inotifyUsers: ['user', 'processes', 'instances', 'pct', 'top'], inotifyProcesses: ['command', 'pid', 'user', 'instances', 'user_pct'], inotifyLog: ['time', 'program', 'kind', 'message', 'source'] };
    for (const [table, keys] of Object.entries(WATCH_TABLES)) {
      for (const key of keys) {
        for (let click = 0; click < 2; click++) {
          await frame.evaluate(({ table, key }) => Array.from(document.getElementById(table).tHead.rows[0].cells).find((h) => h.getAttribute('data-key') === key).click(), { table, key }); await sleep(40);
          const marks = await sortState(frame, table);
          const dir = marks.length === 1 && marks[0].startsWith(key + ':') ? marks[0].split(':')[1] : '';
          if (!dir) { watchProblems.push(`${table} ${key}: the marker is ${marks.join('+') || 'nowhere'}`); continue; }
          // the value the shared sorter compares: the cell's data-sort, else its text; numbers as numbers
          const values = await frame.evaluate(({ table, key }) => { const t = document.getElementById(table); const i = Array.from(t.tHead.rows[0].cells).findIndex((h) => h.getAttribute('data-key') === key); return Array.from(t.tBodies[0].rows).map((r) => { const c = r.cells[i]; const v = c.hasAttribute('data-sort') ? c.getAttribute('data-sort') : c.textContent.replace(/\s+/g, ' ').trim(); return /^[-+]?\d[\d,]*(\.\d+)?%?$/.test(v) ? parseFloat(v.replace(/,/g, '')) : v; }); }, { table, key });
          const numeric = values.every((v) => typeof v === 'number');
          const sign = dir === 'ascending' ? 1 : -1;
          for (let i = 1; i < values.length; i++) {
            const c = numeric ? values[i - 1] - values[i] : String(values[i - 1]).localeCompare(String(values[i]), undefined, { numeric: true, sensitivity: 'base' });
            if (c * sign > 0) { watchProblems.push(`${table} ${key} ${dir}: ${values[i - 1]} before ${values[i]}`); break; }
          }
        }
      }
    }
    check(`${theme}: File watchers: every column of its four tables sorts both ways on real values (the counts and the shares as numbers), one marker, by the shared sorter`, watchProblems.length === 0, watchProblems.join('; '));
    // the search, the column selects and the pager of these tables are the shared nested table's (diagTables.nest), which
    // adds them over ten rows: the mock's tables are smaller, so none has a control (tests/diagnostics-nested-tables-frame.test.mjs
    // pages and searches them over a larger listing)
    check(`${theme}: File watchers: no search field of the page's own; the mock's small tables (5 processes) get no control`, watch.controls === 0 && !(await frame.evaluate(() => !!document.getElementById('inSearch'))), JSON.stringify(watch.controls));
    await frame.evaluate(() => document.querySelector('#inotifyProcesses [data-of-pid="5123"]').click()); await sleep(WAIT);
    rows = await tableRows(frame, 'openFilesTable');
    const afterWatcher = await frame.evaluate(() => ({ files: !document.getElementById('of-files-panel').hidden, view: document.getElementById('of-inotify-view').hidden, pid: document.getElementById('ofPid').value, chip: document.querySelector('#of-views .ui-on').getAttribute('data-view') }));
    check(`${theme}: a click on a process of File watchers shows its files in the Open files view (the PID filter, the existing route): example-cgi's 116 rows, 105 of them inotify`, afterWatcher.files && afterWatcher.view && afterWatcher.pid === '5123' && afterWatcher.chip === 'files' && rows.length === 100
      && rows.every((r) => r.pid === 5123) && /^Showing 1–100 of 116 open files \(filtered from 1,477\)$/.test(await statusText(frame, 'of-files-status')) && rows.filter((r) => r.name === 'inotify' && r.type === 'a_inode').length > 80, JSON.stringify({ afterWatcher, n: rows.length, status: await statusText(frame, 'of-files-status') }));
    await setField(frame, 'ofPid', ''); await sleep(WAIT);
    await frame.evaluate(() => document.querySelector('#of-views [data-view="inotify"]').click()); await sleep(400);
    const wbar = await frame.evaluate(() => { const c = window.Chart.getChart(document.getElementById('inTopChart')); const el = c.getDatasetMeta(0).data[1]; document.getElementById('inTopChart').scrollIntoView({ block: 'center' }); return { x: (el.base + el.x) / 2, y: el.y, label: c.data.labels[1], key: c.data.keys[1] }; });
    await frame.locator('#inTopChart').click({ position: { x: Math.max(wbar.x, 4), y: wbar.y }, force: true }); await sleep(WAIT);
    rows = await tableRows(frame, 'openFilesTable');
    const afterWbar = await frame.evaluate(() => ({ files: !document.getElementById('of-files-panel').hidden, pid: document.getElementById('ofPid').value, chip: document.querySelector('#of-views .ui-on').getAttribute('data-view') }));
    check(`${theme}: a click on a bar of the File watchers top chart ("${wbar.label}") does the same`, afterWbar.files && afterWbar.chip === 'files' && afterWbar.pid === String(wbar.key) && rows.length > 0 && rows.every((r) => String(r.pid) === String(wbar.key)), JSON.stringify({ wbar, afterWbar }));
    await setField(frame, 'ofPid', ''); await sleep(WAIT);

    // ---- narrow ----
    await page.evaluate(() => { const f = document.querySelector('iframe[title="Diagnostics content"]'); f.dataset.w = f.style.width; f.style.width = '420px'; });
    await sleep(1200);
    await shotFrame('open-files-narrow-420');
    const narrow = await frame.evaluate(async () => {
      const w = document.documentElement.clientWidth; const over = [];
      const measure = () => document.querySelectorAll('.ui-findings, .ui-grid-charts, .ui-grid-charts > *, #of-views, .panel, .ui-filterbar, .ui-table-wrap, .ui-pagebar').forEach((el) => { if (el.offsetParent !== null && el.getBoundingClientRect().right > w + 1) over.push(el.id || el.className.split(' ')[0]); });
      measure();
      const canvases = ['ofTypeChart', 'ofTopChart', 'ofUserChart'].map((id) => document.getElementById(id).clientWidth);
      const cols = getComputedStyle(document.querySelector('.ui-grid-charts')).gridTemplateColumns.split(' ').length;
      const wrap = document.querySelector('#of-files-panel .ui-table-wrap');
      document.querySelector('#of-views [data-view="processes"]').click(); await new Promise((r) => setTimeout(r, 400));
      measure();
      const pwrap = document.querySelector('#of-processes-panel .ui-table-wrap');
      document.querySelector('#of-views [data-view="inotify"]').click(); await new Promise((r) => setTimeout(r, 700));
      document.querySelectorAll('#of-inotify-view > *, #of-inotify-view .ui-grid-charts > *, #of-inotify-view .ui-code').forEach((el) => { if (el.offsetParent !== null && el.getBoundingClientRect().right > w + 1) over.push('inotify:' + (el.id || el.className.split(' ')[0])); });
      measure();
      const watchCanvases = ['inUserChart', 'inTopChart', 'inProgramChart'].map((id) => document.getElementById(id).clientWidth);
      const out = { w, over, canvases, watchCanvases, cols, pageOver: document.documentElement.scrollWidth > w + 1, tableInWrap: wrap.scrollWidth <= wrap.clientWidth + 1 || getComputedStyle(wrap).overflowX !== 'visible', procInWrap: pwrap.scrollWidth <= pwrap.clientWidth + 1 || getComputedStyle(pwrap).overflowX !== 'visible' };
      document.querySelector('#of-views [data-view="files"]').click();
      return out;
    });
    check(`${theme}: at ${narrow.w}px no horizontal page scroll, no block past the edge, the charts stacked in one column and shrunk with the frame, both tables inside their box`, !narrow.pageOver && narrow.over.length === 0 && narrow.w <= 430 && narrow.cols === 1 && narrow.canvases.every((c) => c > 100 && c < 420) && narrow.watchCanvases.every((c) => c > 100 && c < 420) && narrow.tableInWrap && narrow.procInWrap, JSON.stringify(narrow));
    await page.evaluate(() => { const f = document.querySelector('iframe[title="Diagnostics content"]'); f.style.width = f.dataset.w || ''; });
    await sleep(300);
    check(`${theme}: no uncaught page errors`, errors.filter((e) => !/ResizeObserver/.test(e)).length === 0, errors.slice(0, 2).join(' | '));
    await context.close();
  }
  check('the charts follow the theme: the doughnut\'s colours differ between dark and light', !!palettes.dark && !!palettes.light && palettes.dark.join() !== palettes.light.join(), JSON.stringify(palettes));
} finally {
  await stop();
}
console.log(`screenshots: ${OUT}`);
console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
