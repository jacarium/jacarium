#!/usr/bin/env node
/*
 * Workloads > Pod of a must-gather, the "Pods per Node" chart, in the real Diagnostics frame: readable at any node
 * count. The chart is diagChart.categoryBars (backend/static/diagnostics-ui.js): horizontal bars, one row per node,
 * most pods first, stacked by phase, with the capacity marker. Up to ROWS_FIT (24) rows the chart is what it was; with
 * more, it keeps its height, its value axis and its legend, and its rows scroll inside it (the row window: a
 * .ui-chart-scroll around the box, the category axis's min / max follow the scroll position), every row ROW_PX tall.
 *
 * Static: the helper has the row window and the shared CSS has the scroll box (theme tokens only); the template passes
 * no sizing of its own.
 *
 * Browser (the app in Vite, playwright-core, two synthetic must-gathers rendered through Flask - 150 nodes and 3
 * nodes, example.com names only):
 *   150 nodes, dark and light: the chart is 480 px tall inside a scroll box that scrolls; the rows in view are a
 *   handful (not 150), each at least 20 px apart; every label's box is clear of its neighbours' and the label column
 *   of the canvas really holds one separate run of ink per row; the label font is the one a small cluster gets (10.5
 *   px, never under the charts' 10 px); scrolling to the end shows every one of the 150 nodes once, in pod-count order
 *   (the fullest first); the value axis does not rescale while scrolling; the legend and the axis stay in view; the
 *   wheel and the keyboard scroll it; the tooltip names the node, its pods and its capacity; a click on a bar
 *   filters the table to that node (the chart is then one compact row) and clearing the filter brings the scroll box
 *   back; at a 420 px frame nothing overflows and the labels are still apart; the colours follow the theme.
 *   3 nodes: no scroll box, the 180 px chart, three rows in pod-count order, no axis title.
 *   The helper alone: 24 rows do not scroll, 25 do, 5000 rows are still a 480 px canvas.
 *
 * Nothing here copies to the clipboard, and the only processes started are this test's own Vite and Chromium.
 *
 *   node tests/mustgather-pods-per-node-frame.test.mjs    env: SMOKE_PORT, PODS_OUT (screenshots), PODS_TAG (their prefix), SKIP_BROWSER_TESTS=1 (static only)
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
const CHART_FONT_MIN = 10;   // the smallest text the chart helper draws (the value axis's ticks, the capacity labels)

// ---------------------------------------------------------------------------
// Static
// ---------------------------------------------------------------------------
{
  const ui = read('backend/static/diagnostics-ui.js');
  const css = read('backend/static/styles.css');
  const tpl = read('backend/templates/tabs/mustgather_pod.html');
  check('the helper: ROWS_FIT rows at once, the row window (a plugin that fits the rows to the plot, the scroll box around the chart box), exported beside ROW_PX',
    /var ROWS_FIT = 24;/.test(ui) && /var rowWindowPlugin = \{ id: 'diagRowWindow'/.test(ui) && /function rowWindow\(chart, total, unit\)/.test(ui) && /var windowed = rows\.length > ROWS_FIT;/.test(ui)
    && /el\('div', 'ui-chart-scroll'\)/.test(ui) && /ROW_PX: ROW_PX, ROWS_FIT: ROWS_FIT \}/.test(ui));
  const rules = css.split('\n').filter((l) => l.includes('.ui-chart-scroll'));
  check('the shared stylesheet has the scroll box: it scrolls down only, the chart box is sticky at its top, the focus ring is the theme\'s; no colour of its own',
    rules.some((l) => /\.ui-chart-scroll \{[^}]*overflow-y: auto/.test(l)) && rules.some((l) => /\.ui-chart-scroll > \.ui-chart \{ position: sticky; top: 0; \}/.test(l))
    && rules.some((l) => /\.ui-chart-scroll:focus-visible \{ outline: 2px solid var\(--os-blue\)/.test(l)) && !rules.some((l) => /#[0-9a-fA-F]{3,8}\b|rgba?\(/.test(l)), rules.join('\n'));
  const call = tpl.slice(tpl.indexOf("categoryBars('podsPerNodeChart'"), tpl.indexOf('// Pods per status chart'));
  check('the template draws the chart through the shared helper, names the rows "nodes" and sets no height, font or bar size of its own', /rowsLabel: 'nodes'/.test(call) && !/height|font|barThickness|\.style\./.test(call), call.slice(0, 600));
}
if (process.env.SKIP_BROWSER_TESTS) { console.log(failed ? `\n${failed} check(s) failed` : '\nAll static checks passed (browser part skipped)'); process.exit(failed ? 1 : 0); }
let pw; try { pw = req('playwright-core'); } catch { console.log('SKIP: playwright-core is not installed'); process.exit(failed ? 1 : 0); }
const PYTHON = path.join(REPO, 'backend', 'venv', 'bin', 'python');
if (!fs.existsSync(PYTHON)) { console.log('SKIP: backend/venv missing - cannot render the tabs'); process.exit(failed ? 1 : 0); }

// ---------------------------------------------------------------------------
// The fixtures: two synthetic must-gathers (nodes and pods only; YAML files written as JSON), rendered through Flask
// ---------------------------------------------------------------------------
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'mustgather-pods-per-node-'));
const CAPACITY = 250;
// 150 nodes: 3 masters, 3 infra, 144 workers; worker-007 at 240 of 250 pods (96%), worker-009 at 205 (82%), the rest 3..14
function nodesOf(n) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const role = i < 3 ? 'master' : (n > 10 && i < 6 ? 'infra' : 'worker');
    const idx = role === 'master' ? i : role === 'infra' ? i - 3 : i - (n > 10 ? 6 : 3) + 1;
    const name = role === 'worker' ? `worker-${String(idx).padStart(3, '0')}.example.com` : `${role}-${idx}.example.com`;
    let pods;
    if (n <= 10) pods = [12, 30, 5][i];
    else pods = name.startsWith('worker-007') ? 240 : name.startsWith('worker-009') ? 205 : role === 'master' ? 40 + i : 3 + ((i * 7) % 12);
    out.push({ name, role, pods });
  }
  return out;
}
function writeGather(dirName, nodes) {
  const root = path.join(work, dirName);
  const nodesDir = path.join(root, 'cluster-scoped-resources', 'core', 'nodes');
  fs.mkdirSync(nodesDir, { recursive: true });
  nodes.forEach((node, i) => {
    fs.writeFileSync(path.join(nodesDir, `${node.name}.yaml`), JSON.stringify({ apiVersion: 'v1', kind: 'Node', metadata: { name: node.name, labels: { [`node-role.kubernetes.io/${node.role}`]: '' } }, status: { allocatable: { pods: String(CAPACITY) }, capacity: { pods: String(CAPACITY) } } }));
    for (let k = 0; k < node.pods; k++) {
      const phase = k % 9 === 8 ? 'Pending' : 'Running';
      const pod = `app-${i}-${k}`;
      const dir = path.join(root, 'namespaces', 'app', 'pods', pod);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, `${pod}.yaml`), JSON.stringify({ apiVersion: 'v1', kind: 'Pod', metadata: { name: pod, namespace: 'app', creationTimestamp: '2026-10-01T00:00:00Z' }, spec: { nodeName: node.name, containers: [{ name: 'c', image: 'registry.example.com/app:1' }] },
        status: { phase, conditions: [{ type: 'Ready', status: phase === 'Running' ? 'True' : 'False' }], containerStatuses: [{ name: 'c', ready: phase === 'Running', restartCount: 0, state: phase === 'Running' ? { running: {} } : { waiting: { reason: 'ContainerCreating' } } }] } }));
    }
  });
  return root;
}
// the order the chart must show: most pods first, the name breaking a tie
const ordered = (nodes) => nodes.slice().sort((a, b) => b.pods - a.pods || a.name.localeCompare(b.name));
const labelOf = (n) => `${n.name.split('.')[0]} · ${n.role}`;
const BIG = nodesOf(150), SMALL = nodesOf(3);
const render = (fixture, out) => spawnSync(PYTHON, [path.join(REPO, 'tests', 'helpers', 'diagnostics-render.py'), '--out', out, '--fixture', fixture, '--report-type', 'mustgather', '--tabs', 'pod'], { encoding: 'utf8' });
const reports = {};
for (const [id, nodes] of [['big', BIG], ['small', SMALL]]) {
  const name = `must-gather.local.${id === 'big' ? '150nodes' : '3nodes'}`;
  const out = path.join(work, 'html-' + id);
  const ren = render(writeGather(name, nodes), out);
  check(`Workloads > Pod renders through Flask over the synthetic must-gather of ${nodes.length} nodes (${nodes.reduce((a, n) => a + n.pods, 0)} pods)`, ren.status === 0, (ren.stderr || '').slice(-400));
  if (ren.status !== 0) { console.log(`\n${failed} check(s) failed`); fs.rmSync(work, { recursive: true, force: true }); process.exit(1); }
  reports[id] = { name, path: '/tmp/mustgather-pods-per-node/' + name, type: 'mustgather', modified: 1760000000, tabs: JSON.parse(fs.readFileSync(path.join(out, 'tabs.json'), 'utf8')), pages: { pod: fs.readFileSync(path.join(out, 'pod.html'), 'utf8') } };
}

const PORT = Number(process.env.SMOKE_PORT || 5391);
const OUT = process.env.PODS_OUT || '';   // screenshots when set
const TAG = process.env.PODS_TAG || 'after';
if (OUT) fs.mkdirSync(OUT, { recursive: true });
const vite = spawn(process.execPath, [path.join(REPO, 'node_modules', 'vite', 'bin', 'vite.js'), '--port', String(PORT), '--strictPort'], { cwd: REPO, stdio: 'ignore' });
const BASE = `http://localhost:${PORT}`;
let ready = false;
for (let i = 0; i < 240 && !ready; i++) { try { ready = (await fetch(BASE + '/')).ok; } catch { await sleep(250); } }
if (!ready) { vite.kill(); fs.rmSync(work, { recursive: true, force: true }); console.log('SKIP: Vite did not start'); process.exit(failed ? 1 : 0); }
let browser;
try { browser = await pw.chromium.launch(); } catch (e) { vite.kill(); fs.rmSync(work, { recursive: true, force: true }); console.log('SKIP: no Chromium for playwright-core: ' + e.message.slice(0, 100)); process.exit(failed ? 1 : 0); }
const stop = async () => { try { await browser.close(); } catch { /* gone */ } try { vite.kill('SIGTERM'); } catch { /* gone */ } try { fs.rmSync(work, { recursive: true, force: true }); } catch { /* left for the OS */ } };

async function open(theme, report) {
  const context = await browser.newContext({ viewport: { width: 1360, height: 1000 }, reducedMotion: 'reduce', colorScheme: theme });
  await context.addInitScript(({ theme }) => {
    try { localStorage.setItem('whatsNewLastSeen', '99.0.0'); localStorage.setItem('app-theme', JSON.stringify(theme)); localStorage.setItem('diagnosticsReportsDirectory', '/tmp/mustgather-pods-per-node'); localStorage.removeItem('diagnostics-page-session'); } catch { /* storage off */ }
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
  await context.route('http://localhost:8080/load_tab', async (r) => { let body = {}; try { body = r.request().postDataJSON() || {}; } catch { /* no body */ } const key = body.sub_tab || body.tab; r.fulfill({ json: { html: report.pages[key] || `<div class="panel rounded-lg shadow-sm"><p>${key} (not rendered)</p></div>` } }); });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e.message)));
  await page.goto(BASE + '/', { waitUntil: 'load' }); await page.waitForTimeout(2000);
  for (let i = 0; i < 6; i++) { const b = page.getByRole('button', { name: /^Got it!$/ }); if (await b.count()) { await b.first().click().catch(() => {}); break; } await sleep(300); }
  await page.addStyleTag({ content: '*, *::before, *::after { transition: none !important; animation: none !important; caret-color: transparent !important; }' });
  await page.evaluate((t) => { document.documentElement.classList.toggle('dark', t === 'dark'); }, theme);
  await clickButton(page, 'Tools'); await sleep(400); await clickButton(page, 'Diagnostics'); await sleep(600);
  await page.waitForFunction((name) => { const b = Array.from(document.querySelectorAll('button')).find((el) => el.textContent.includes(name) && el.offsetParent); if (!b) return false; b.click(); return true; }, report.name, { timeout: 20000 }).catch(() => {});
  await page.waitForFunction(() => document.querySelectorAll('div.cursor-pointer span').length > 3, null, { timeout: 20000 }).catch(() => {});
  await sleep(400);
  await expandGroup(page, 'Workloads'); await sleep(200); await clickSidebar(page, 'Pod', 'Workloads');
  const frame = await frameFor(page, 'pod');
  if (frame) await frame.waitForFunction(() => typeof Chart === 'function' && !!Chart.getChart(document.getElementById('podsPerNodeChart')), null, { timeout: 30000 }).catch(() => {});
  await sleep(900);
  return { context, page, errors, frame };
}
const clickButton = (page, label) => page.evaluate((label) => { const b = Array.from(document.querySelectorAll('button')).find((el) => el.textContent.trim() === label && el.offsetParent); if (!b) return false; b.click(); return true; }, label);
const clickSidebar = (page, label, after) => page.evaluate(({ label, after }) => { const all = Array.from(document.querySelectorAll('div.cursor-pointer span')); const from = after ? all.findIndex((el) => el.textContent.trim() === after) + 1 : 0; const s = all.slice(from).find((el) => el.textContent.trim() === label); if (!s) return false; s.closest('div.cursor-pointer').click(); return true; }, { label, after });
const expandGroup = (page, label) => page.evaluate((label) => { const span = Array.from(document.querySelectorAll('div.cursor-pointer span')).find((el) => el.textContent.trim() === label); const row = span && span.closest('div.cursor-pointer').parentElement; const btn = row && row.querySelector('button[title="Expand"]'); if (btn) { btn.click(); return 'expanded'; } return row && row.querySelector('button[title="Collapse"]') ? 'already' : 'no chevron'; }, label);
async function frameFor(page, key) {
  for (let i = 0; i < 80; i++) {
    const h = await page.$(`iframe[title="Diagnostics content"][data-tab="${key}"]`);
    if (h) { const f = await h.contentFrame(); if (f) { try { if (await f.evaluate(() => document.readyState === 'complete' && !!document.querySelector('#diagnostics-content'))) return f; } catch { /* navigating */ } } }
    await sleep(250);
  }
  return null;
}
async function frameWidth(page, fw) {
  await page.evaluate(() => { const f = document.querySelector('iframe[title="Diagnostics content"]'); if (f.dataset.w === undefined) f.dataset.w = f.style.width; });
  await page.evaluate((fw) => { const f = document.querySelector('iframe[title="Diagnostics content"]'); f.style.width = fw >= 1360 ? f.dataset.w : fw + 'px'; }, fw);
  await sleep(700);
}
const shot = async (page, frame, name) => {
  if (!OUT) return;
  await page.screenshot({ path: path.join(OUT, `${TAG}-${name}.png`), fullPage: false });
  const card = frame.locator('#podsPerNodeChart').locator('xpath=ancestor::*[@data-chart-card][1]');
  await card.screenshot({ path: path.join(OUT, `${TAG}-${name}-card.png`) }).catch(() => {});
};

// The chart as it is drawn: the boxes, the rows in view with each label's box (from the scale's own ticks and font), the
// runs of ink down the label column of the canvas, the bars, the axes
const state = (frame) => frame.evaluate(() => {
  const canvas = document.getElementById('podsPerNodeChart');
  const chart = Chart.getChart(canvas);
  if (!chart) return null;
  const box = canvas.closest('.ui-chart');
  const wrap = box.parentElement.classList.contains('ui-chart-scroll') ? box.parentElement : null;
  const y = chart.scales.y, x = chart.scales.x, ca = chart.chartArea;
  const font = y.options.ticks.font || {};
  const size = Number(font.size);
  const ctx = canvas.getContext('2d');
  ctx.save(); ctx.font = `${size}px ${font.family}`;
  const labels = y.ticks.map((t, i) => { const text = String(Array.isArray(t.label) ? t.label.join(' ') : t.label); const cy = y.getPixelForTick(i); const w = ctx.measureText(text).width; return { text, full: chart.data.labels[t.value], index: t.value, top: cy - size * 0.6, bottom: cy + size * 0.6, left: y.right - 8 - w, right: y.right - 8, cy }; });
  ctx.restore();
  // ink down the label column: the device rows that hold a drawn pixel, as runs
  const dpr = canvas.width / canvas.clientWidth;
  const col = ctx.getImageData(0, 0, Math.max(1, Math.floor((y.right - 6) * dpr)), canvas.height);
  const runs = []; let run = null;
  for (let r = Math.floor(ca.top * dpr); r < Math.ceil(ca.bottom * dpr); r++) {
    let ink = false;
    for (let c = 0; c < col.width && !ink; c++) if (col.data[(r * col.width + c) * 4 + 3] > 40) ink = true;
    if (ink) { if (!run) { run = { from: r, to: r }; runs.push(run); } else run.to = r; } else run = null;
  }
  const bars = chart.getDatasetMeta(0).data.filter((b) => b.y >= ca.top && b.y <= ca.bottom).map((b) => ({ y: b.y, h: b.height }));
  const cr = canvas.getBoundingClientRect(), wr = wrap ? wrap.getBoundingClientRect() : null, br = box.getBoundingClientRect();
  const card = canvas.closest('[data-chart-card]').getBoundingClientRect();
  const legend = chart.legend;
  return {
    rows: chart.data.labels.length, labels, runs: runs.length, runHeights: runs.map((r) => (r.to - r.from + 1) / dpr), fontSize: size, fontFamily: String(font.family),
    counts: (chart.$diagRows || []).map((r) => r.count), names: (chart.$diagRows || []).map((r) => r.name), nodes: (chart.$diagRows || []).map((r) => r.node),
    boxH: Math.round(br.height), canvasH: Math.round(cr.height), canvasW: Math.round(cr.width), plotH: ca.bottom - ca.top, yWidth: y.width, chartW: chart.width,
    wrap: wrap ? { h: Math.round(wr.height), client: wrap.clientHeight, scroll: wrap.scrollHeight, top: wrap.scrollTop, overflowY: getComputedStyle(wrap).overflowY, tabindex: wrap.getAttribute('tabindex'), label: wrap.getAttribute('aria-label'), pad: wrap.lastElementChild.offsetHeight, canvasTop: Math.round(cr.top - wr.top), xOver: wrap.scrollWidth > wrap.clientWidth + 1 } : null,
    bars, barMin: Math.min(...bars.map((b) => b.h)),
    xMax: x.max, xTitle: x.options.title && x.options.title.display ? x.options.title.text : '', xTitleColor: x.options.title && x.options.title.color,
    tickColor: y.options.ticks.color, legend: legend && legend.legendItems ? legend.legendItems.map((i) => i.text) : [], legendInBox: !!legend && legend.top >= 0 && legend.bottom <= chart.height + 1, legendColor: chart.options.plugins.legend.labels.color,
    colors: chart.data.datasets.map((d) => String(Array.isArray(d.backgroundColor) ? d.backgroundColor[0] : d.backgroundColor)),
    cardRight: Math.round(card.right), docW: document.documentElement.clientWidth, pageOver: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
    yMin: y.min, yMax: y.max,
  };
});
// no label's box meets the next one's; at least `gap` px of pitch between rows
const apart = (labels) => labels.every((l, i) => i === 0 || l.top >= labels[i - 1].bottom);
const pitch = (labels) => (labels.length < 2 ? Infinity : Math.min(...labels.slice(1).map((l, i) => l.cy - labels[i].cy)));
// A point of the chart's canvas in page coordinates, from where the canvas is NOW: the app's own scroll box moves under a
// focus() (the browser scrolls the focused chart into view), so a box measured before it is some pixels off - a row off
// when the Findings above the chart are a line taller. Every pointer action measures the canvas again.
const canvasPoint = async (frame, dx, dy) => { const b = await frame.locator('#podsPerNodeChart').boundingBox(); return [b.x + dx, b.y + dy]; };
const rowsFrom = (frame, firstRow) => frame.waitForFunction((firstRow) => { const w = document.querySelector('.ui-chart-scroll'); const c = Chart.getChart(document.getElementById('podsPerNodeChart')); return !!w && !!c && w.scrollTop === firstRow * 22 && c.scales.y.min === firstRow; }, firstRow, { timeout: 10000 }).catch(() => {});
const scrollTo = async (frame, top) => { await frame.evaluate((top) => { const w = document.querySelector('.ui-chart-scroll'); w.scrollTop = top; return new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 60)))); }, top); };

try {
  const want = ordered(BIG);
  const smallFont = {};
  // ---- 3 nodes: what it was ----
  {
    const s3 = await open('dark', reports.small);
    const st = s3.frame ? await state(s3.frame) : null;
    check('3 nodes: the chart is drawn, with no scroll box around it, in the 180 px box of a small chart', !!st && st.wrap === null && st.boxH === 180 && st.canvasH <= 180 && s3.errors.length === 0, JSON.stringify(st && { wrap: st.wrap, boxH: st.boxH, canvasH: st.canvasH, e: s3.errors }));
    check('3 nodes: three rows, most pods first (30, 12, 5), the short names with the role, no axis title', !!st && st.counts.join() === '30,12,5' && st.labels.map((l) => l.text).join('|') === ordered(SMALL).map(labelOf).join('|') && st.xTitle === '', JSON.stringify(st && { c: st.counts, l: st.labels.map((l) => l.text), t: st.xTitle }));
    check('3 nodes: the labels are apart, one run of ink per row, the bars as thick as a small chart\'s (16 px)', !!st && apart(st.labels) && st.runs === 3 && Math.round(st.barMin) === 16, JSON.stringify(st && { runs: st.runs, bar: st.barMin }));
    if (st) { smallFont.size = st.fontSize; smallFont.family = st.fontFamily; }
    if (s3.frame) await shot(s3.page, s3.frame, '3-nodes-1360-dark');
    await s3.context.close();
  }
  const seen = {};
  for (const theme of ['dark', 'light']) {
    const s = await open(theme, reports.big);
    const frame = s.frame;
    const st = frame ? await state(frame) : null;
    seen[theme] = st;
    if (frame) await shot(s.page, frame, `150-nodes-1360-${theme}`);
    check(`${theme}: 150 nodes: the chart holds all 150 rows, most pods first (240, 205, then the masters), in the fixture's order`, !!st && st.rows === 150 && st.counts.slice(0, 3).join() === '240,205,42' && st.counts.every((c, i) => i === 0 || c <= st.counts[i - 1]) && st.names.join('|') === want.map(labelOf).join('|') && s.errors.length === 0, JSON.stringify(st && { rows: st.rows, c: st.counts.slice(0, 6), n: st.names.slice(0, 4), e: s.errors }));
    check(`${theme}: 150 nodes: the chart area scrolls instead of squeezing - a 480 px box and canvas inside a scroll box of the same height whose content is taller, reachable by keyboard and named`,
      !!st && !!st.wrap && st.boxH === 480 && st.canvasH <= 480 && st.wrap.h === 480 && st.wrap.overflowY === 'auto' && st.wrap.scroll > st.wrap.client + 1000 && st.wrap.tabindex === '0' && st.wrap.label === '150 nodes, scrollable' && !st.wrap.xOver, JSON.stringify(st && { boxH: st.boxH, canvasH: st.canvasH, wrap: st.wrap }));
    check(`${theme}: 150 nodes: only the rows that fit are in view (15 to 24, not 150), each at least 20 px from the next, the bars at least 12 px thick`,
      !!st && st.labels.length >= 15 && st.labels.length <= 24 && st.bars.length === st.labels.length && pitch(st.labels) >= 20 && st.barMin >= 12, JSON.stringify(st && { n: st.labels.length, bars: st.bars.length, pitch: pitch(st.labels), bar: st.barMin }));
    check(`${theme}: 150 nodes: every label in view has its own box, clear of its neighbours', and the canvas holds one separate run of ink per row down the label column`,
      !!st && apart(st.labels) && st.runs === st.labels.length && Math.max(...st.runHeights) < 16, JSON.stringify(st && { runs: st.runs, n: st.labels.length, h: st.runHeights.slice(0, 5) }));
    check(`${theme}: 150 nodes: the label font is a small cluster's (${smallFont.size} px, the same family), not under the charts' ${CHART_FONT_MIN} px`, !!st && st.fontSize === smallFont.size && st.fontFamily === smallFont.family && st.fontSize >= CHART_FONT_MIN, JSON.stringify(st && { size: st.fontSize, family: st.fontFamily, small: smallFont }));
    check(`${theme}: 150 nodes: the first rows are the fullest nodes; the axis title says which rows are in view and that there are more`, !!st && st.labels[0].text === 'worker-007 · worker' && st.labels[1].text === 'worker-009 · worker' && st.yMin === 0
      && st.xTitle === `nodes 1–${st.labels.length} of 150 · scroll for more`, JSON.stringify(st && { l: st.labels.slice(0, 2).map((l) => l.text), t: st.xTitle }));
    check(`${theme}: 150 nodes: the legend (the phases with their totals) is inside the chart's box`, !!st && st.legendInBox && st.legend.length === 2 && /^RUNNING /.test(st.legend[0]) && /^PENDING /.test(st.legend[1]), JSON.stringify(st && st.legend));

    // scroll to the end, a screen of rows at a time: every node shows once, in order; the value axis never rescales
    if (st && st.wrap) {
      const all = []; const xs = new Set([st.xMax]); let okApart = true, okRuns = true, sticky = true, lastTitle = '';
      const visible = st.labels.length;
      for (let first = 0; ; first += visible) {
        await scrollTo(frame, first * 22);
        const p = await state(frame);
        p.labels.forEach((l) => { if (!all.length || l.index > all[all.length - 1].index) all.push(l); });
        xs.add(p.xMax); okApart = okApart && apart(p.labels) && pitch(p.labels) >= 20; okRuns = okRuns && p.runs === p.labels.length; sticky = sticky && p.wrap.canvasTop === 0 && p.legendInBox;
        lastTitle = p.xTitle;
        if (p.yMax >= 149) break;
        if (first > 400) break;
      }
      check(`${theme}: 150 nodes: scrolling to the end shows every node's label once, in pod-count order (the last is the emptiest)`, all.length === 150 && all.map((l) => l.full).join('|') === want.map(labelOf).join('|'), JSON.stringify({ n: all.length, first: all.slice(0, 3).map((l) => l.full), last: all.slice(-2).map((l) => l.full) }));
      check(`${theme}: 150 nodes: at every scroll position the labels are apart (20 px and more) with a run of ink each, the chart and its legend stay at the top of the scroll box, and the value axis keeps one range`, okApart && okRuns && sticky && xs.size === 1, JSON.stringify({ okApart, okRuns, sticky, xs: Array.from(xs) }));
      check(`${theme}: 150 nodes: at the end the title reads the last rows of 150, with nothing more to scroll to`, new RegExp(`^nodes ${150 - visible + 1}–150 of 150$`).test(lastTitle), lastTitle);
      if (theme === 'dark') await shot(s.page, frame, '150-nodes-1360-dark-scrolled-end');
      await scrollTo(frame, 0);
    }
    if (theme === 'dark' && st && st.wrap) {
      // the wheel over the chart, then the keyboard in the scroll box
      await s.page.mouse.move(...await canvasPoint(frame, st.canvasW / 2, 150));
      await s.page.mouse.wheel(0, 440); await rowsFrom(frame, 20);
      const w1 = await state(frame);
      check('150 nodes: the mouse wheel over the chart scrolls its rows (20 rows down: the 21st node is first)', !!w1 && w1.wrap.top === 440 && w1.yMin === 20 && w1.labels[0].full === labelOf(want[20]), JSON.stringify(w1 && { top: w1.wrap.top, yMin: w1.yMin, l: w1.labels[0].full }));
      await frame.evaluate(() => document.querySelector('.ui-chart-scroll').focus());
      await s.page.keyboard.press('End'); await sleep(500);
      const w2 = await state(frame);
      check('150 nodes: the End key in the focused scroll box goes to the last node', !!w2 && w2.yMax === 149 && w2.labels[w2.labels.length - 1].full === labelOf(want[149]), JSON.stringify(w2 && { yMax: w2.yMax, top: w2.wrap.top }));
      await s.page.keyboard.press('Home'); await rowsFrom(frame, 0);

      // the tooltip of the fullest node: the whole name with its role, the pods by phase, the count, the capacity with the percent
      const first = await state(frame);
      // (the focus() above scrolled the app's scroll box to bring the chart into view: the canvas is not where it was)
      await s.page.mouse.move(...await canvasPoint(frame, first.yWidth + 60, first.bars[0].y));
      // the tooltip is the first row's, not the one left by the pointer's place during the wheel
      await frame.waitForFunction(() => { const t = Chart.getChart(document.getElementById('podsPerNodeChart')).tooltip; return t.opacity > 0 && !!t.dataPoints && !!t.dataPoints[0] && t.dataPoints[0].dataIndex === 0; }, null, { timeout: 10000 }).catch(() => {});
      const tip = await frame.evaluate(() => { const t = Chart.getChart(document.getElementById('podsPerNodeChart')).tooltip; return { on: t.opacity > 0, title: (t.title || []).join(' '), body: (t.body || []).map((b) => b.lines.join(' ')), after: t.afterBody || [] }; });
      check('150 nodes: the tooltip names the node in full with its role, its pods by phase, the count, the capacity and the percent', tip.on && tip.title === 'worker-007.example.com (worker)' && tip.body.join('|') === 'Running: 214|Pending: 26'
        && tip.after.join('|') === '240 pods on worker-007.example.com|capacity 250 pods (96%)|click: filter to this', JSON.stringify(tip));

      // a click on the second row filters the table to that node; the chart is then one row, compact; clearing brings the scroll box back
      await s.page.mouse.click(...await canvasPoint(frame, first.yWidth + 60, first.bars[1].y));
      await frame.waitForFunction(() => document.getElementById('filter-node').value !== '' && Chart.getChart(document.getElementById('podsPerNodeChart')).data.labels.length === 1, null, { timeout: 10000 }).catch(() => {}); await sleep(300);
      const f1 = await state(frame);
      const sel = await frame.evaluate(() => ({ node: document.getElementById('filter-node').value, rows: Array.from(document.querySelectorAll('#pod-table-body tr')).length }));
      check('150 nodes: a click on a bar sets the Nodes filter to that node (its full name); the chart is then one row in the small box, nothing to scroll, no tab stop',
        sel.node === 'worker-009.example.com' && !!f1 && f1.rows === 1 && f1.boxH === 180 && f1.wrap && f1.wrap.pad === 0 && f1.wrap.scroll <= f1.wrap.client + 1 && f1.wrap.tabindex === null && f1.xTitle === '', JSON.stringify({ sel, f1: f1 && { rows: f1.rows, boxH: f1.boxH, wrap: f1.wrap, t: f1.xTitle } }));
      await frame.evaluate(() => { const f = document.getElementById('filter-node'); f.value = ''; f.dispatchEvent(new Event('change', { bubbles: true })); }); await sleep(900);
      const f2 = await state(frame);
      check('150 nodes: clearing the filter brings all 150 rows and the scroll box back, from the top', !!f2 && f2.rows === 150 && !!f2.wrap && f2.wrap.tabindex === '0' && f2.boxH === 480 && f2.yMin === 0 && f2.labels.length === st.labels.length && apart(f2.labels), JSON.stringify(f2 && { rows: f2.rows, wrap: f2.wrap, yMin: f2.yMin, n: f2.labels.length }));

      // a narrow frame
      await frameWidth(s.page, 420);
      const n = await state(frame);
      check('150 nodes at a 420 px frame: nothing overflows sideways, the chart still scrolls, the labels are apart at 20 px and more with a run of ink each, the label column takes no more than 40% of the chart',
        !!n && !n.pageOver && n.cardRight <= n.docW + 1 && !n.wrap.xOver && n.wrap.scroll > n.wrap.client + 1000 && apart(n.labels) && pitch(n.labels) >= 20 && n.runs === n.labels.length && n.yWidth <= n.chartW * 0.4 + 1 && n.fontSize === smallFont.size,
        JSON.stringify(n && { over: n.pageOver, card: n.cardRight, doc: n.docW, wrap: n.wrap, pitch: pitch(n.labels), runs: n.runs, labels: n.labels.length, yW: n.yWidth, cW: n.chartW }));
      await shot(s.page, frame, '150-nodes-420-dark');
      await frameWidth(s.page, 1360);

      // the helper alone, on a canvas of its own in the same frame: 24 rows do not scroll, 25 do, 5000 keep the 480 px canvas
      const lone = await frame.evaluate(async () => {
        const host = document.createElement('div'); document.getElementById('diagnostics-content').appendChild(host);
        const canvas = document.createElement('canvas'); host.appendChild(canvas);
        const rows = (n) => Array.from({ length: n }, (_, i) => ({ name: 'row-' + String(i).padStart(4, '0'), count: n - i }));
        const settle = () => new Promise((r) => setTimeout(r, 120));
        const out = {};
        for (const n of [24, 25, 5000, 3]) {
          const chart = window.diagChart.categoryBars(canvas, rows(n), {});
          await settle();
          const box = canvas.closest('.ui-chart'); const wrap = box.parentElement.classList.contains('ui-chart-scroll') ? box.parentElement : null;
          out[n] = { wrap: !!wrap, scrolls: !!wrap && wrap.scrollHeight > wrap.clientHeight + 1, tab: wrap ? wrap.getAttribute('tabindex') : null, boxH: box.offsetHeight, canvasH: canvas.clientHeight, ticks: chart.scales.y.ticks.length, title: chart.options.scales.x.title && chart.options.scales.x.title.text || '' };
          if (n === 5000) { wrap.scrollTop = wrap.scrollHeight; await settle(); out.end = { yMax: chart.scales.y.max, last: chart.scales.y.ticks[chart.scales.y.ticks.length - 1].label, title: chart.options.scales.x.title.text }; }
        }
        out.rowsFit = window.diagChart.ROWS_FIT;
        host.remove();
        return out;
      });
      check('the helper: 24 rows are one chart with every row and no scroll box; 25 rows scroll; 5000 rows are still a 480 px canvas that scrolls to its last row; 3 rows after that leave nothing to scroll',
        lone.rowsFit === 24 && !lone[24].wrap && lone[24].ticks === 24 && lone[24].boxH === 480 && lone[25].wrap && lone[25].scrolls && lone[25].tab === '0' && lone[25].ticks < 25 && /^rows 1–\d+ of 25 · scroll for more$/.test(lone[25].title)
        && lone[5000].scrolls && lone[5000].canvasH <= 480 && lone[5000].ticks <= 24 && lone.end.yMax === 4999 && lone.end.last === 'row-4999' && /^rows 4,9\d\d–5,000 of 5,000$/.test(lone.end.title)
        && lone[3].wrap && !lone[3].scrolls && lone[3].tab === null && lone[3].ticks === 3 && lone[3].boxH === 180, JSON.stringify(lone));
    }
    await s.context.close();
  }
  check('the chart follows the theme: the label, legend and axis-title colours differ between dark and light, the phases keep their colours\' roles (two series in both)',
    !!seen.dark && !!seen.light && seen.dark.tickColor !== seen.light.tickColor && seen.dark.legendColor !== seen.light.legendColor && seen.dark.xTitleColor !== seen.light.xTitleColor && seen.dark.colors.length === 2 && seen.light.colors.length === 2 && seen.dark.colors[0] !== seen.dark.colors[1],
    JSON.stringify({ dark: seen.dark && [seen.dark.tickColor, seen.dark.legendColor, seen.dark.xTitleColor, seen.dark.colors], light: seen.light && [seen.light.tickColor, seen.light.legendColor, seen.light.xTitleColor, seen.light.colors] }));
} finally {
  await stop();
}
console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
