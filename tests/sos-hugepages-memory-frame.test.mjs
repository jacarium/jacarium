#!/usr/bin/env node
/**
 * Hugepages in the sosreport Memory Accounting page (Control Groups >
 * Memory Accounting, backend/templates/tabs/sosreport_cgroups_memory.html)
 * inside the REAL app's diagnostics frame, in dark and light.
 *
 * THE CHANGE: the Total Memory Usage chart gained two series right after
 * Used, "Hugepages Reserved" (the whole pool, every page size) and
 * "Hugepages Used" (the part of the pool that is not free), each with its
 * own palette role and its own entry in the chart's legend, and a note under
 * the chart that says how they relate to Used: `free` counts the whole pool
 * inside Used, so the bars are parts of Used and never an addition to it. A
 * report without hugepages gets none of it (no zero bars, no extra legend
 * entry).
 *
 * Live (Vite from this checkout + playwright-core's Chromium, headless; the
 * backend calls on localhost:8080 are answered by routes from HTML rendered
 * by tests/helpers/diagnostics-render.py with the backend venv over two
 * synthetic reports written here, so the user's own app on :8080 is never
 * touched). Per theme:
 *   with hugepages (32 x 1 GiB with 24 used + 1024 x 2 MiB idle, on a host
 *   whose free says 64 GiB total / 40 GiB used): the two bars sit after
 *   Used with 34 GiB and 24 GiB, are painted in the theme's categorical
 *   tokens (--chart-cat-3 / --chart-cat-7, as wide as the other bars), the
 *   chart's legend lists the three series with those colours, the tooltip
 *   gives GiB with the exact KiB and says the pool is part of Used, the
 *   note gives the figures through the shared byte formatter with the KiB
 *   on hover, the pools per size and "Used without the pool"; nothing
 *   overflows, also at 420 px; a theme switch inside the frame rebuilds the
 *   chart with the bars and the figures intact; the shared component probes
 *   (tests/helpers/diagnostics-probe.mjs) find nothing wrong with the chart;
 *   without hugepages: the seven original bars in one series, no note.
 * The dark and the light run must resolve different colours for the bars.
 * Screenshots go to HP_OUT (or a temp dir).
 *
 * Synthetic data only: the reports are made up here (no real host, address
 * or capture).
 *
 * SKIPS (exit 0) without playwright-core / Chromium, without backend/venv,
 * or with SKIP_BROWSER_TESTS set. Port: SMOKE_PORT, else
 * JACARIUM_TEST_OWN_PORT, else 5411.
 * Run: node tests/sos-hugepages-memory-frame.test.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { probeComponents } from './helpers/diagnostics-probe.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const req = createRequire(path.join(REPO, 'package.json'));
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail ? ' | ' + String(detail).slice(0, 500) : ''}`); if (!ok) failed++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

if (process.env.SKIP_BROWSER_TESTS) { console.log('SKIP: SKIP_BROWSER_TESTS is set'); process.exit(0); }
let pw; try { pw = req('playwright-core'); } catch { console.log('SKIP: playwright-core is not installed'); process.exit(0); }
const PYTHON = path.join(REPO, 'backend', 'venv', 'bin', 'python');
if (!fs.existsSync(PYTHON)) { console.log('SKIP: backend/venv missing - cannot render the tab'); process.exit(0); }
const OUT = process.env.HP_OUT || fs.mkdtempSync(path.join(os.tmpdir(), 'sos-hugepages-frame-'));
fs.mkdirSync(OUT, { recursive: true });

// ---- the two synthetic reports ----
const WORK = fs.mkdtempSync(path.join(os.tmpdir(), 'sos-hugepages-fixture-'));
const NAMES = { hugepages: 'sosreport-node-01-2026-10-13-abcdef', none: 'sosreport-node-02-2026-10-13-abcdef' };
const write = (root, rel, body) => { const p = path.join(root, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, body); };
const meminfo = (total, free) => 'MemTotal:       67108864 kB\nMemFree:         8388608 kB\nMemAvailable:   20971520 kB\n' + `HugePages_Total:   ${total}\nHugePages_Free:    ${free}\nHugePages_Rsvd:        0\nHugePages_Surp:        0\nHugepagesize:       2048 kB\n`;
function build(kind) {
  const root = path.join(WORK, NAMES[kind]);
  write(root, 'sys/fs/cgroup/memory/memory.usage_in_bytes', '0\n');
  write(root, 'sys/fs/cgroup/memory/memory.limit_in_bytes', '9223372036854771712\n');
  write(root, 'sys/fs/cgroup/memory/system.slice/memory.usage_in_bytes', '2147483648\n');
  write(root, 'sys/fs/cgroup/memory/system.slice/memory.limit_in_bytes', '4294967296\n');
  write(root, 'sos_commands/memory/free_-m', '               total        used        free      shared  buff/cache   available\nMem:           65536       40960        8192         512       16384       20480\nSwap:              0           0           0\n');
  write(root, 'sos_commands/process/ps_auxwwwm', 'USER PID %CPU %MEM VSZ RSS TTY STAT START TIME COMMAND\nroot 1 0.0 0.1 1 1 ? Ss Oct12 1:23 /usr/lib/systemd/systemd\n');
  write(root, 'proc/1/cgroup', '4:memory:/system.slice\n');
  if (kind === 'hugepages') {
    write(root, 'proc/meminfo', meminfo(1024, 1024));
    const pool = (size, total, free) => { write(root, `sys/kernel/mm/hugepages/hugepages-${size}kB/nr_hugepages`, `${total}\n`); write(root, `sys/kernel/mm/hugepages/hugepages-${size}kB/free_hugepages`, `${free}\n`); };
    pool(1048576, 32, 8); pool(2048, 1024, 1024);
  } else {
    write(root, 'proc/meminfo', meminfo(0, 0));
  }
  return root;
}
const html = {};
let tabs = null;
for (const kind of ['hugepages', 'none']) {
  const out = path.join(WORK, 'html-' + kind);
  const ren = spawnSync(PYTHON, [path.join(REPO, 'tests', 'helpers', 'diagnostics-render.py'), '--out', out, '--fixture', build(kind), '--tabs', 'cgroups_memory'], { encoding: 'utf8' });
  check(`${kind}: the Memory Accounting tab renders through Flask over the synthetic report`, ren.status === 0, (ren.stderr || '').slice(-400));
  if (ren.status !== 0) process.exit(1);
  html[kind] = fs.readFileSync(path.join(out, 'cgroups_memory.html'), 'utf8');
  tabs = JSON.parse(fs.readFileSync(path.join(out, 'tabs.json'), 'utf8'));
}

const PORT = Number(process.env.SMOKE_PORT || process.env.JACARIUM_TEST_OWN_PORT || 5411);
const vite = spawn(process.execPath, [path.join(REPO, 'node_modules', 'vite', 'bin', 'vite.js'), '--port', String(PORT), '--strictPort'], { cwd: REPO, stdio: 'ignore' });
const BASE = `http://localhost:${PORT}`;
let ready = false;
for (let i = 0; i < 240 && !ready; i++) { try { ready = (await fetch(BASE + '/')).ok; } catch { await sleep(250); } }
if (!ready) { vite.kill(); console.log('SKIP: Vite did not start'); process.exit(failed ? 1 : 0); }
let browser;
try { browser = await pw.chromium.launch(); } catch (e) { vite.kill(); console.log('SKIP: no Chromium for playwright-core: ' + e.message.slice(0, 100)); process.exit(failed ? 1 : 0); }
const stop = async () => { try { await browser.close(); } catch { /* gone */ } try { vite.kill('SIGTERM'); } catch { /* gone */ } fs.rmSync(WORK, { recursive: true, force: true }); };

async function open(theme, kind) {
  const REPORT = { name: NAMES[kind], path: '/tmp/sos-hugepages-frame/' + NAMES[kind], type: 'sosreport', modified: 1760000000 };
  const context = await browser.newContext({ viewport: { width: 1360, height: 900 }, reducedMotion: 'reduce', colorScheme: theme });
  await context.addInitScript(({ theme }) => {
    try {
      localStorage.setItem('whatsNewLastSeen', '99.0.0');
      localStorage.setItem('app-theme', JSON.stringify(theme));
      localStorage.setItem('diagnosticsReportsDirectory', '/tmp/sos-hugepages-frame');
      localStorage.removeItem('diagnostics-page-session');
    } catch { /* storage off */ }
  }, { theme });
  await context.route('**/api/**', (r) => r.fulfill({ status: 404, json: { error: 'no backend in this test' } }));
  await context.route('http://localhost:8080/**', (r) => r.fulfill({ status: 404, json: { error: 'not faked' } }));
  await context.route('**/socket.io/**', (r) => r.abort());
  await context.route('**/api/settings', (r) => r.fulfill({ json: { values: {}, secrets: {}, revision: 1, revisions: {} } }));
  await context.route('**/api/version', (r) => r.fulfill({ json: { app: '3.3.3', protocol: 2 } }));
  await context.route('**/api/capabilities', (r) => r.fulfill({ json: { auth: { mode: 'app-token' }, capabilities: { settings: true } } }));
  await context.route('http://localhost:8080/health', (r) => r.fulfill({ json: { status: 'ok' } }));
  await context.route('http://localhost:8080/list_reports', (r) => r.fulfill({ json: { reports: [REPORT] } }));
  await context.route('http://localhost:8080/get_tabs', (r) => r.fulfill({ json: { tabs, report_type: 'sosreport', directory: REPORT.path } }));
  await context.route('http://localhost:8080/get_tab_data', (r) => r.fulfill({ json: {} }));
  await context.route('http://localhost:8080/static/styles.css', (r) => r.fulfill({ status: 200, contentType: 'text/css', body: fs.readFileSync(path.join(REPO, 'backend', 'static', 'styles.css'), 'utf8') }));
  await context.route('http://localhost:8080/load_tab', (r) => {
    let body = {}; try { body = r.request().postDataJSON() || {}; } catch { /* no body */ }
    const key = body.sub_tab || body.tab;
    r.fulfill({ json: { html: key === 'cgroups_memory' ? html[kind] : `<div class="panel rounded-lg shadow-sm"><p>${key} (not part of this test)</p></div>` } });
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => { errors.push(String(e.message)); console.log('pageerror', String(e.message).slice(0, 160)); });
  await page.goto(BASE + '/', { waitUntil: 'load' }); await page.waitForTimeout(2000);
  for (let i = 0; i < 6; i++) { const b = page.getByRole('button', { name: /^Got it!$/ }); if (await b.count()) { await b.first().click().catch(() => {}); break; } await sleep(300); }
  await page.addStyleTag({ content: '*, *::before, *::after { transition: none !important; animation: none !important; caret-color: transparent !important; }' });
  await page.evaluate((t) => { document.documentElement.classList.toggle('dark', t === 'dark'); }, theme);
  return { context, page, errors, REPORT };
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

// What the frame shows: the chart's bars (label, series, value, the colour set and the colour painted, the width),
// the tooltip's lines per bar, the chart's legend, the note and the layout.
const probe = (frame) => frame.evaluate(() => {
  const canvas = document.getElementById('totalMemoryUsageChart');
  const chart = window.Chart && canvas ? window.Chart.getChart(canvas) : null;
  if (!chart) return { chart: false };
  const dc = window.diagChart;
  const ctx = canvas.getContext('2d');
  const ratio = chart.currentDevicePixelRatio || window.devicePixelRatio || 1;
  const rgb = (c) => { const m = /rgba?\(([^)]+)\)/.exec(dc.rgba(c, 1)); return m ? m[1].split(',').slice(0, 3).map((v) => Math.round(parseFloat(v))) : [0, 0, 0]; };
  const cb = chart.options.plugins.tooltip.callbacks;
  // one bar per category: the series that has a value there
  const bars = chart.data.labels.map((label, i) => {
    const owners = chart.data.datasets.map((ds, di) => ({ ds, di })).filter((o) => o.ds.data[i] !== null && o.ds.data[i] !== undefined);
    const { ds, di } = owners[0] || { ds: { data: [] }, di: -1 };
    const el = di >= 0 ? chart.getDatasetMeta(di).data[i] : null;
    const px = el && Math.abs(el.base - el.y) > 6 ? Array.from(ctx.getImageData(Math.round(el.x * ratio), Math.round(((el.y + el.base) / 2) * ratio), 1, 1).data).slice(0, 3) : null;
    const item = { label, dataIndex: i, raw: ds.data[i], dataset: ds, datasetIndex: di };
    return { label, owners: owners.length, series: ds.label, role: ds.role || null, value: ds.data[i], color: el ? rgb(el.options.backgroundColor) : null, painted: px, width: el ? Math.round(el.width) : 0, x: el ? Math.round(el.x) : 0, tip: cb.label(item), help: [].concat(cb.afterLabel(item) || []) };
  });
  const palette = dc.palette();
  const note = document.getElementById('memoryHugepagesNote');
  const card = canvas.closest('[data-chart-card]');
  const w = document.documentElement.clientWidth;
  const rect = (el) => { const r = el.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height }; };
  const cardBg = rgb(getComputedStyle(card).backgroundColor);
  const tok = (name) => rgb(getComputedStyle(document.documentElement).getPropertyValue(name).trim() || getComputedStyle(document.body).getPropertyValue(name).trim() || '#000');
  const xs = chart.scales.x;
  return {
    chart: true, bars, w,
    series: chart.data.datasets.map((ds) => ds.label),
    cat1: rgb(palette.cat1), cat3: rgb(palette.cat3), cat7: rgb(palette.cat7), tok3: tok('--chart-cat-3'), tok7: tok('--chart-cat-7'), cardBg,
    ticks: chart.data.labels.map((_, i) => Math.round(xs.getPixelForValue(i))),
    chartLegend: chart.legend && chart.legend.legendItems ? chart.legend.legendItems.map((it) => ({ text: it.text, fill: rgb(it.fillStyle), color: rgb(it.fontColor || chart.options.plugins.legend.labels.color) })) : [],
    note: note ? { text: note.textContent, cls: note.className, rect: rect(note), color: rgb(getComputedStyle(note).color), sizes: Array.from(note.querySelectorAll('strong')).map((s) => ({ text: s.textContent, title: s.title })) } : null,
    canvasRect: rect(canvas), cardRect: rect(card),
    pageOver: document.documentElement.scrollWidth > w + 1,
  };
});
const near = (a, b, tol = 3) => a && b && a.every((v, i) => Math.abs(v - b[i]) <= tol);
const lum = (c) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); };
const contrast = (a, b) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);

const ORIGINAL = ['Cgroup Used', 'Total', 'Used', 'Free', 'Available', 'Buff/Cache', 'Shared'];
const seen = {};
try {
  for (const theme of ['dark', 'light']) {
    for (const kind of ['hugepages', 'none']) {
      const tag = `${theme}, ${kind === 'hugepages' ? 'with hugepages' : 'no hugepages'}`;
      const { context, page, errors, REPORT } = await open(theme, kind);
      await clickButton(page, 'Tools'); await sleep(400);
      check(`${tag}: the Diagnostics page opens`, await clickButton(page, 'Diagnostics'));
      const opened = await page.waitForFunction((name) => { const b = Array.from(document.querySelectorAll('button')).find((el) => el.textContent.includes(name)); if (!b) return false; b.click(); return true; }, REPORT.name, { timeout: 20000 }).then(() => true).catch(() => false);
      check(`${tag}: the synthetic report is listed and opens`, opened);
      await page.waitForFunction(() => Array.from(document.querySelectorAll('div.cursor-pointer span')).some((s) => s.textContent.trim() === 'Control Groups'), null, { timeout: 20000 }).catch(() => {});
      await expandGroup(page, 'Control Groups'); await sleep(400);
      check(`${tag}: Memory Accounting opens from the sidebar`, await clickSidebarSpan(page, 'Memory Accounting'));
      const frame = await diagnosticsFrame(page, '#totalMemoryUsageChart');
      check(`${tag}: the Total Memory Usage chart is in the diagnostics frame`, !!frame);
      if (!frame) { await context.close(); continue; }
      await sleep(1200);
      const p = await probe(frame);
      check(`${tag}: the chart is drawn`, p.chart === true);
      if (!p.chart) { await context.close(); continue; }
      const labels = p.bars.map((b) => b.label);
      const by = Object.fromEntries(p.bars.map((b) => [b.label, b]));
      const shot = async (name) => { const file = path.join(OUT, `${name}-${theme}.png`); const el = await page.$('iframe[title="Diagnostics content"]'); await el.screenshot({ path: file }); console.log(`  screenshot: ${file}`); };

      const comp = await probeComponents(frame, { width: p.w });
      const chartProblems = comp.charts.filter((c) => /totalMemoryUsageChart/.test(c));
      check(`${tag}: the shared component probes find nothing wrong with the chart (box, legend swatches = series colours, every label, the value axis)`, chartProblems.length === 0, chartProblems.join(' ; '));

      if (kind === 'none') {
        check(`${tag}: the seven original bars and nothing else (no zero hugepage bars), one series, one legend entry`, labels.join() === ORIGINAL.join() && p.series.join() === 'Memory Usage' && p.chartLegend.length === 1, labels.join() + ' / ' + p.series.join());
        check(`${tag}: no note for hugepages in the page`, p.note === null);
        check(`${tag}: free's figures are drawn as before (total 65536, used 40960, free 8192 MiB), every bar in the series colour`, by.Total.value === 65536 && by.Used.value === 40960 && by.Free.value === 8192 && p.bars.every((b) => near(b.color, p.cat1, 2)), JSON.stringify(p.bars.map((b) => [b.value, b.color])));
        check(`${tag}: the Used tooltip gives the size through the shared formatter with the exact MiB and no hugepage remark`, by.Used.tip === 'Used: 40 GiB (40,960 MiB)' && by.Used.help.length === 0, by.Used.tip + ' / ' + by.Used.help.join(';'));
        await shot('memory-no-hugepages');
      } else {
        check(`${tag}: Hugepages Reserved and Hugepages Used sit right after Used, the other bars keep their order`,
          labels.join() === ['Cgroup Used', 'Total', 'Used', 'Hugepages Reserved', 'Hugepages Used', 'Free', 'Available', 'Buff/Cache', 'Shared'].join(), labels.join());
        const res = by['Hugepages Reserved'], used = by['Hugepages Used'];
        check(`${tag}: each is its own series (three in all), one bar per category`, p.series.join() === 'Memory Usage,Hugepages Reserved,Hugepages Used' && res.series === 'Hugepages Reserved' && used.series === 'Hugepages Used' && p.bars.every((b) => b.owners === 1) && p.bars.filter((b) => b.series === 'Memory Usage').length === 7, JSON.stringify(p.bars.map((b) => [b.label, b.series, b.owners])));
        check(`${tag}: reserved is every size summed (32 x 1 GiB + 1024 x 2 MiB = 34816 MiB), used is 24 x 1 GiB (24576 MiB), on the axis of free's MiB`, res.value === 34816 && used.value === 24576 && by.Total.value === 65536 && by.Used.value === 40960, JSON.stringify(p.bars.map((b) => b.value)));
        check(`${tag}: the pool is drawn as a part of Used (reserved <= Used <= Total, used <= reserved)`, used.value <= res.value && res.value <= by.Used.value && by.Used.value <= by.Total.value);
        check(`${tag}: the two series take the theme's categorical tokens (--chart-cat-3, --chart-cat-7) by palette role, distinct from each other and from the main series`,
          res.role === 'cat3' && used.role === 'cat7' && near(res.color, p.tok3, 2) && near(used.color, p.tok7, 2) && near(res.color, p.cat3, 2) && near(used.color, p.cat7, 2) && !near(res.color, used.color, 30) && !near(res.color, p.cat1, 30) && !near(used.color, p.cat1, 30) && p.bars.filter((b) => !/Hugepages/.test(b.label)).every((b) => near(b.color, p.cat1, 2)), JSON.stringify({ res: res.color, used: used.color, tok3: p.tok3, tok7: p.tok7, cat1: p.cat1 }));
        check(`${tag}: the bars are painted in those colours (the pixel at each bar's centre)`, near(res.painted, p.cat3, 40) && near(used.painted, p.cat7, 40) && near(by.Used.painted, p.cat1, 40) && !near(res.painted, used.painted, 40), JSON.stringify({ res: res.painted, cat3: p.cat3, used: used.painted, cat7: p.cat7 }));
        check(`${tag}: both painted bars stand out from the card (3:1 or more)`, contrast(res.painted, p.cardBg) >= 3 && contrast(used.painted, p.cardBg) >= 3, [contrast(res.painted, p.cardBg), contrast(used.painted, p.cardBg)].join());
        check(`${tag}: the hugepage bars are as wide as the others and centred on their own label (not squeezed into a third of the slot)`, p.bars.every((b, i) => Math.abs(b.width - by.Used.width) <= 1 && Math.abs(b.x - p.ticks[i]) <= 1) && res.width >= 12, JSON.stringify(p.bars.map((b, i) => [b.width, b.x, p.ticks[i]])));
        check(`${tag}: the chart's own legend lists the three series with the bars' colours, in the theme's text colour`,
          p.chartLegend.map((l) => l.text).join() === 'MEMORY USAGE,HUGEPAGES RESERVED,HUGEPAGES USED' && near(p.chartLegend[0].fill, by.Used.color, 2) && near(p.chartLegend[1].fill, res.color, 2) && near(p.chartLegend[2].fill, used.color, 2) && p.chartLegend.every((l) => contrast(l.color, p.cardBg) >= 4.5), JSON.stringify(p.chartLegend));
        check(`${tag}: the tooltip gives GiB with the exact KiB (the shared byte formatter)`, res.tip === 'Hugepages Reserved: 34 GiB (35,651,584 KiB)' && used.tip === 'Hugepages Used: 24 GiB (25,165,824 KiB)' && by.Used.tip === 'Used: 40 GiB (40,960 MiB)', res.tip + ' / ' + used.tip);
        check(`${tag}: the tooltip says how the bars relate to Used (Used includes the whole pool; reserved is part of Used, not added; used is part of reserved)`,
          /includes the whole hugepage pool \(34 GiB\), in use or not/.test(by.Used.help.join(' ')) && /part of Used, not added to it/.test(res.help.join(' ')) && /part of Hugepages Reserved/.test(used.help.join(' ')) && by.Total.help.length === 0, JSON.stringify([by.Used.help, res.help, used.help]));
        check(`${tag}: the note is readable on the card (4.5:1 or more)`, contrast(p.note.color, p.cardBg) >= 4.5, String(contrast(p.note.color, p.cardBg)));
        const t = p.note.text;
        check(`${tag}: the note explains the accounting: the pool is set aside out of Total and counted whole inside Used, not added to it`,
          /Hugepages reserved \(34 GiB\) is the pool the kernel set aside out of Total\./.test(t) && /The free command counts the whole pool inside Used, whether a page is in use or not, so these bars are parts of Used and are not added to it\./.test(t), t);
        check(`${tag}: the note gives used, idle and Used without the pool (24 GiB, 10 GiB, 40 - 34 = 6 GiB) and the pools per size`,
          /Hugepages used \(24 GiB\) is the part of the pool that is not free; 10 GiB of it is reserved but idle\./.test(t) && /Used without the pool: 6 GiB\./.test(t) && /Pools: 32 × 1 GiB \(24 used\), 1,024 × 2 MiB \(0 used\)\./.test(t) && !/not known/.test(t), t);
        check(`${tag}: every figure of the note carries the exact KiB on hover`, p.note.sizes.length === 4 && p.note.sizes.map((s) => s.text + '=' + s.title).join() === '34 GiB=35,651,584 KiB,24 GiB=25,165,824 KiB,10 GiB=10,485,760 KiB,6 GiB=6,291,456 KiB' && p.note.cls.split(' ').includes('ui-muted'), JSON.stringify(p.note.sizes));
        check(`${tag}: the note sits under the chart inside the card, nothing overflows at ${p.w}px`,
          p.note.rect.top >= p.canvasRect.bottom - 1 && p.note.rect.bottom <= p.cardRect.bottom + 1 && p.note.rect.right <= p.cardRect.right + 1 && p.note.rect.left >= p.cardRect.left - 1 && p.note.rect.height > 10 && p.canvasRect.height > 80 && !p.pageOver, JSON.stringify({ canvas: p.canvasRect, note: p.note.rect, card: p.cardRect }));
        seen[theme] = { cat3: p.cat3, cat7: p.cat7 };
        await shot('memory-hugepages');

        // a theme switch inside the frame (the page's own observer rebuilds the chart): the bars and the figures stay
        const flipped = await frame.evaluate(async () => {
          const root = document.documentElement; const was = root.classList.contains('dark');
          root.classList.toggle('dark'); await new Promise((r) => setTimeout(r, 400));
          const read = () => { const c = window.Chart.getChart(document.getElementById('totalMemoryUsageChart')); return c ? { labels: c.data.labels.slice(), data: c.data.labels.map((_, i) => c.data.datasets.map((d) => d.data[i]).find((v) => v !== null && v !== undefined)), series: c.data.datasets.length } : null; };
          const mid = read();
          root.classList.toggle('dark', was); await new Promise((r) => setTimeout(r, 400));
          return { mid, back: read() };
        });
        check(`${tag}: after a theme switch in the frame the rebuilt chart keeps the three series, the nine bars and their figures`,
          !!flipped.mid && !!flipped.back && flipped.mid.series === 3 && flipped.back.series === 3 && flipped.mid.labels.join() === labels.join() && flipped.back.labels.join() === labels.join() && flipped.mid.data.join() === p.bars.map((b) => b.value).join() && flipped.back.data.join() === p.bars.map((b) => b.value).join(), JSON.stringify(flipped));

        // narrow: the note wraps, nothing scrolls sideways
        await page.evaluate(() => { const f = document.querySelector('iframe[title="Diagnostics content"]'); f.dataset.w = f.style.width; f.style.width = '420px'; });
        await sleep(1200);
        const n = await probe(frame);
        check(`${tag}: at ${n.w}px the note stays inside the card under the chart, the chart keeps a size and its nine bars`, n.w <= 430 && n.note.rect.right <= n.cardRect.right + 1 && n.note.rect.top >= n.canvasRect.bottom - 1 && n.canvasRect.height > 80 && n.canvasRect.width > 200 && n.bars.length === 9 && n.bars.every((b) => b.width >= 4) && !n.pageOver, JSON.stringify({ w: n.w, canvas: n.canvasRect, note: n.note.rect, card: n.cardRect, widths: n.bars.map((b) => b.width) }));
        await shot('memory-hugepages-narrow-420');
        await page.evaluate(() => { const f = document.querySelector('iframe[title="Diagnostics content"]'); f.style.width = f.dataset.w || ''; });
      }
      check(`${tag}: no uncaught page errors`, errors.filter((e) => !/ResizeObserver/.test(e)).length === 0, errors.slice(0, 2).join(' | '));
      await context.close();
    }
  }
  check('the bars follow the theme: dark and light resolve different colours for both hugepage bars', !!seen.dark && !!seen.light && !near(seen.dark.cat3, seen.light.cat3, 8) && !near(seen.dark.cat7, seen.light.cat7, 8), JSON.stringify(seen));
} finally {
  await stop();
}
console.log(`screenshots: ${OUT}`);
console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
