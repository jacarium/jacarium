#!/usr/bin/env node
/*
 * Workloads > Config Map behaves like the other Workloads pages: the same rows, the same click, the same detail
 * opening. Compared with Workloads > Stateful Set in the real Diagnostics frame (the app in Vite, playwright-core,
 * the synthetic must-gather rendered through Flask), with real mouse events - never element.click().
 *
 *   - the row: the same class, the same attributes, plain cells without a child that could take the click, the
 *     same cursor on the row and on its cells;
 *   - a click anywhere in the row - on the text of every cell, on the empty part of a cell - opens the detail on
 *     the first click, within the same bound as a Stateful Set's (the time from mousedown to the detail on show
 *     and painted, measured in the frame and printed);
 *   - the detail is whole when it opens - the Findings, the Summary, the Data table with its values - without a
 *     request to the backend, and nothing is added, removed or rewritten in it afterwards;
 *   - rows clicked one after another, a double click, Enter on a focused row: each opens its own detail;
 *   - a Reveal still on its way when the detail is left: Back stays on the list, the next row opens at once, the
 *     late answer changes nothing and no revealed value reaches the page;
 *   - the Pod Disruption Budget rows (clamped Namespace and Name cells): a click on the text opens the detail too.
 *
 * The route is answered by the real backend code (the Flask test client), after a delay this test sets. Nothing
 * here copies to the clipboard, and the only processes started are this test's own Vite and Chromium.
 *
 *   node tests/mustgather-configmap-parity.test.mjs      env: SMOKE_PORT, SKIP_BROWSER_TESTS=1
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
const PASSWORD = 'PLACEHOLDER-not-a-real-password';
const OPEN_BOUND_MS = 150;   // mousedown -> the detail on show and painted, for either kind

if (process.env.SKIP_BROWSER_TESTS) { console.log('SKIP: browser tests are off'); process.exit(0); }
let pw; try { pw = req('playwright-core'); } catch { console.log('SKIP: playwright-core is not installed'); process.exit(0); }
const PYTHON = path.join(REPO, 'backend', 'venv', 'bin', 'python');
if (!fs.existsSync(PYTHON)) { console.log('SKIP: backend/venv missing - cannot render the tabs'); process.exit(0); }

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'mustgather-configmap-parity-'));
const gen = spawnSync(PYTHON, [path.join(REPO, 'tests', 'fixtures', 'diagnostics-mock', 'generate.py'), '--out', work, '--no-archives'], { encoding: 'utf8' });
if (gen.status !== 0) { console.log('SKIP: could not build the synthetic diagnostics fixtures: ' + (gen.stderr || '').slice(0, 200)); process.exit(0); }
const NAME = 'must-gather.local.1234567890';
const GATHER = path.join(work, NAME);
const KEYS = ['configmap', 'statefulset', 'pdb'];
const htmlDir = path.join(work, 'html');
const ren = spawnSync(PYTHON, [path.join(REPO, 'tests', 'helpers', 'diagnostics-render.py'), '--out', htmlDir, '--fixture', GATHER, '--report-type', 'mustgather', '--tabs', ...KEYS], { encoding: 'utf8' });
check('the Config Map, Stateful Set and Pod Disruption Budget tabs render through Flask over the synthetic must-gather', ren.status === 0, (ren.stderr || '').slice(-400));
if (ren.status !== 0) { console.log(`\n${failed} check(s) failed`); process.exit(1); }
const report = { name: NAME, path: '/tmp/mustgather-configmap/' + NAME, type: 'mustgather', modified: 1760000000, html: Object.fromEntries(KEYS.map((k) => [k, fs.readFileSync(path.join(htmlDir, `${k}.html`), 'utf8')])), tabs: JSON.parse(fs.readFileSync(path.join(htmlDir, 'tabs.json'), 'utf8')) };
function backend(route, body) {
  const tmp = path.join(work, `req-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}.json`);
  fs.writeFileSync(tmp, JSON.stringify(body));
  const out = spawnSync(PYTHON, ['-I', path.join(REPO, 'tests', 'helpers', 'diagnostics-api.py'), '--path', route, '--body-file', tmp], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  fs.unlinkSync(tmp);
  let parsed = { status: 500, json: { error: (out.stderr || '').slice(-300) } };
  try { parsed = JSON.parse(out.stdout); } catch { /* the error above */ }
  return parsed;
}

const PORT = Number(process.env.SMOKE_PORT || 5353);
const vite = spawn(process.execPath, [path.join(REPO, 'node_modules', 'vite', 'bin', 'vite.js'), '--port', String(PORT), '--strictPort'], { cwd: REPO, stdio: 'ignore' });
const BASE = `http://localhost:${PORT}`;
let ready = false;
for (let i = 0; i < 240 && !ready; i++) { try { ready = (await fetch(BASE + '/')).ok; } catch { await sleep(250); } }
if (!ready) { vite.kill(); console.log('SKIP: Vite did not start'); process.exit(failed ? 1 : 0); }
let browser;
try { browser = await pw.chromium.launch(); } catch (e) { vite.kill(); console.log('SKIP: no Chromium for playwright-core: ' + e.message.slice(0, 100)); process.exit(failed ? 1 : 0); }
const stop = async () => { try { await browser.close(); } catch { /* gone */ } try { vite.kill('SIGTERM'); } catch { /* gone */ } try { fs.rmSync(work, { recursive: true, force: true }); } catch { /* left for the OS */ } };

const calls = [];
const route = { delay: 0 };   // how long the route waits before it answers
async function open() {
  const context = await browser.newContext({ viewport: { width: 1360, height: 900 }, reducedMotion: 'reduce', colorScheme: 'dark' });
  await context.addInitScript(() => {
    try { localStorage.setItem('whatsNewLastSeen', '99.0.0'); localStorage.setItem('app-theme', JSON.stringify('dark')); localStorage.setItem('diagnosticsReportsDirectory', '/tmp/mustgather-configmap'); localStorage.removeItem('diagnostics-page-session'); } catch { /* storage off */ }
  });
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
  await context.route('http://localhost:8080/load_tab', async (r) => { let body = {}; try { body = r.request().postDataJSON() || {}; } catch { /* no body */ } const key = body.sub_tab || body.tab; r.fulfill({ json: { html: report.html[key] || `<div class="panel rounded-lg shadow-sm"><p>${key} (not rendered)</p></div>` } }); });
  await context.route('http://localhost:8080/mustgather_configmap', async (r) => { let body = {}; try { body = r.request().postDataJSON() || {}; } catch { /* no body */ } calls.push(body); const wait = route.delay; const a = backend('/mustgather_configmap', { ...body, directory: GATHER }); if (wait) await sleep(wait); r.fulfill({ status: a.status, json: a.json }).catch(() => {}); });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e.message)));
  await page.goto(BASE + '/', { waitUntil: 'load' }); await page.waitForTimeout(2000);
  for (let i = 0; i < 6; i++) { const b = page.getByRole('button', { name: /^Got it!$/ }); if (await b.count()) { await b.first().click().catch(() => {}); break; } await sleep(300); }
  await page.addStyleTag({ content: '*, *::before, *::after { transition: none !important; animation: none !important; caret-color: transparent !important; }' });
  return { context, page, errors };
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
async function openTab(page, label, key) {
  await expandGroup(page, 'Workloads'); await sleep(200); await clickSidebar(page, label, 'Workloads');
  const frame = await frameFor(page, key);
  if (frame) await sleep(900);
  return frame;
}

// the clock in the frame: the last mousedown, the moment the detail view is shown, the frame painted after it, the
// moment `sel` (what the detail is for) is in it; what the detail held when it was shown
const instrument = (frame, viewId, sel) => frame.evaluate(({ viewId, sel }) => {
  const view = document.getElementById(viewId);
  const t = window.__clock = { down: 0, shown: 0, painted: 0, filled: 0, atShow: null };
  const snap = () => ({ sections: view.querySelectorAll('details.ui-detail-section').length, findings: view.querySelectorAll('.ui-finding-title').length, filled: !!view.querySelector(sel), rows: view.querySelectorAll('tbody tr').length, text: view.textContent.length, title: (view.querySelector('.ui-detail-title') || {}).textContent || '' });
  window.__snap = snap;
  document.addEventListener('mousedown', () => { t.down = performance.now(); t.shown = 0; t.painted = 0; t.filled = 0; t.atShow = null; t.atPaint = null; }, true);
  const seen = () => {
    if (view.hidden) return;
    if (!t.shown) { t.shown = performance.now(); t.atShow = snap(); requestAnimationFrame(() => { requestAnimationFrame(() => { t.painted = performance.now(); t.atPaint = snap(); }); }); }
    if (!t.filled && view.querySelector(sel)) t.filled = performance.now();
  };
  new MutationObserver(seen).observe(view, { attributes: true, attributeFilter: ['hidden'], childList: true, subtree: true });
}, { viewId, sel });
const clock = (frame) => frame.evaluate(() => { const t = window.__clock; return { open: t.shown ? Math.round((t.shown - t.down) * 10) / 10 : null, painted: t.painted ? Math.round((t.painted - t.down) * 10) / 10 : null, filled: t.filled ? Math.round((t.filled - t.down) * 10) / 10 : null, atShow: t.atShow, atPaint: t.atPaint, now: window.__snap() }; });
const shown = (frame, viewId) => frame.evaluate((viewId) => { const v = document.getElementById(viewId); return v.hidden ? null : v.querySelector('.ui-detail-title').textContent; }, viewId);
// a real mouse click in cell n of the row: on its text (where: 'text') or on the empty part to the right of it
async function clickCell(frame, key, n, where) {
  const cell = frame.locator(`tr[data-detail="${key}"] > td:nth-child(${n})`);
  const pos = await cell.evaluate((td, where) => {
    const box = td.getBoundingClientRect();
    const range = document.createRange(); range.selectNodeContents(td);
    const text = range.getBoundingClientRect();
    if (where === 'text' && text.width > 0) return { x: Math.max(1, text.left - box.left + Math.min(8, text.width / 2)), y: text.top - box.top + text.height / 2, on: document.elementFromPoint(text.left + Math.min(8, text.width / 2), text.top + text.height / 2).tagName };
    return { x: Math.max(1, box.width - 3), y: box.height / 2, on: 'TD' };
  }, where);
  await cell.click({ position: { x: pos.x, y: pos.y }, timeout: 5000 });
  return pos.on;
}
const back = async (frame, viewId) => { await frame.locator(`#${viewId} [data-detail-back]`).click({ timeout: 5000 }); };
const rowShape = (frame) => frame.evaluate(() => {
  const row = document.querySelector('tbody tr[data-detail]');
  const cs = getComputedStyle(row);
  return {
    cls: row.className, attrs: Array.from(row.attributes).map((a) => a.name).sort().join(','), tabindex: row.getAttribute('tabindex'),
    cells: Array.from(row.cells).map((c) => ({ tag: c.tagName, attrs: Array.from(c.attributes).map((a) => a.name).sort().join(','), cls: c.className.replace(/\s*ui-col-\S+/g, '').trim(), taker: !!c.querySelector('.ui-clamp, a, button, input, select, label, details, [data-copy]'), cursor: getComputedStyle(c).cursor, select: getComputedStyle(c).userSelect })),
    cursor: cs.cursor, th: Array.from(document.querySelectorAll('thead th')).map((h) => h.className.replace(/\s*ui-col-\S+/g, '').trim() + '|' + Array.from(h.attributes).map((a) => a.name).filter((n) => !/^(title|data-sorted|aria-sort|style)$/.test(n)).sort().join(',')),
  };
});
const med = (xs) => { const s = xs.filter((x) => x !== null).sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : null; };

const CM = { label: 'Config Map', key: 'configmap', view: 'configmapDetail', row: 'payments-demo/payments-config', title: 'payments-config', sel: '#configmap-keys' };
const SS = { label: 'Stateful Set', key: 'statefulset', view: 'statefulSetDetail', row: 'payments-demo/postgres-demo', title: 'postgres-demo', sel: 'details.ui-detail-section' };

try {
  const { context, page, errors } = await open();
  await clickButton(page, 'Tools'); await sleep(400); await clickButton(page, 'Diagnostics'); await sleep(600);
  const opened = await page.waitForFunction((name) => { const b = Array.from(document.querySelectorAll('button')).find((el) => el.textContent.includes(name) && el.offsetParent); if (!b) return false; b.click(); return true; }, report.name, { timeout: 20000 }).then(() => true).catch(() => false);
  check('the must-gather report opens', opened);
  await page.waitForFunction(() => document.querySelectorAll('div.cursor-pointer span').length > 3, null, { timeout: 20000 }).catch(() => {});
  await sleep(400);

  // ---- each kind: the row's shape, a click on every cell (its text, its empty part), the times
  const shape = {}; const times = {}; const firstTry = {};
  for (const kind of [SS, CM]) {
    const frame = await openTab(page, kind.label, kind.key);
    check(`${kind.label}: the page renders in the frame`, !!frame);
    if (!frame) continue;
    shape[kind.key] = await rowShape(frame);
    await instrument(frame, kind.view, kind.sel);
    const n = shape[kind.key].cells.length;
    const missed = []; times[kind.key] = { open: [], painted: [], filled: [] }; let whole = true; const moved = [];
    for (let c = 1; c <= n; c++) {
      for (const where of ['text', 'empty']) {
        const on = await clickCell(frame, kind.row, c, where);
        await sleep(120);   // one click, no retry: what is on show now is what the first click did
        const title = await shown(frame, kind.view);
        if (title !== kind.title) { missed.push(`cell ${c} ${where} (on ${on})`); continue; }
        await sleep(250);
        const t = await clock(frame);
        times[kind.key].open.push(t.open); times[kind.key].painted.push(t.painted); times[kind.key].filled.push(t.filled);
        if (!(t.atShow && t.atShow.filled)) whole = false;
        await sleep(900);   // anything late (an answer, a repaint) has landed: the detail is where it was
        const later = (await clock(frame)).now;
        if (!t.atPaint || !t.atShow || later.rows !== t.atShow.rows || later.text !== t.atShow.text || later.sections !== t.atShow.sections || later.findings !== t.atShow.findings) moved.push(JSON.stringify([t.atShow, t.atPaint, later]));
        await back(frame, kind.view); await sleep(120);
        if (await shown(frame, kind.view) !== null) missed.push(`back after cell ${c} ${where}`);
      }
    }
    firstTry[kind.key] = missed;
    check(`${kind.label}: a real click on the text and on the empty part of every one of the ${n} cells opens the detail, on the first click`, missed.length === 0, missed.join('; '));
    check(`${kind.label}: the detail is whole when it is shown (its sections, its Findings, its data) and nothing is added, removed or rewritten in it afterwards`, whole && moved.length === 0, JSON.stringify({ whole, moved: moved.slice(0, 2) }));
    console.log(`TIMING ${kind.label}: mousedown -> detail shown ${med(times[kind.key].open)} ms (max ${Math.max(...times[kind.key].open.filter((x) => x !== null), 0)}), -> painted ${med(times[kind.key].painted)} ms, -> data in it ${med(times[kind.key].filled)} ms (median of ${times[kind.key].open.length} clicks)`);
  }
  const a = shape.statefulset, b = shape.configmap;
  if (a && b) {
    check('the Config Map row is the Stateful Set row: the same class, the same attributes (class, data-detail, tabindex), focusable', a.cls === b.cls && a.attrs === b.attrs && a.tabindex === b.tabindex && b.attrs === 'class,data-detail,tabindex', JSON.stringify({ a: [a.cls, a.attrs], b: [b.cls, b.attrs] }));
    check('its cells are a Stateful Set\'s cells: the same attributes, the same class (none of its own), no element inside that could take the click (a clamp, a link, a button)', b.cells.every((c) => c.tag === 'TD' && c.attrs === a.cells[0].attrs && c.cls === a.cells[0].cls && !c.taker) && a.cells.every((c) => !c.taker), JSON.stringify({ a: a.cells[0], b: b.cells }));
    check('the same pointer cursor and the same text selection on the row and on every cell', a.cursor === 'pointer' && b.cursor === 'pointer' && b.cells.every((c) => c.cursor === a.cells[0].cursor && c.select === a.cells[0].select), JSON.stringify({ a: a.cursor, b: b.cursor, cells: b.cells.map((c) => c.cursor) }));
    check('the headers are the Stateful Set\'s: the same class, sorted by a click, no width or priority attribute of their own', b.th.every((h) => h === a.th[0]) && a.th[0] === 'cursor-pointer|class,onclick', JSON.stringify({ a: a.th[0], b: b.th }));
    const mo = med(times.configmap.painted), so = med(times.statefulset.painted);
    check(`both open within the same bound: mousedown to the detail painted under ${OPEN_BOUND_MS} ms for every click, the data in it at that moment`,
      times.configmap.painted.length > 0 && times.statefulset.painted.length > 0 && [...times.configmap.painted, ...times.statefulset.painted].every((x) => x !== null && x < OPEN_BOUND_MS) && times.configmap.filled.every((x, i) => x !== null && x <= times.configmap.painted[i]), JSON.stringify({ configmap: times.configmap, statefulset: times.statefulset, mo, so }));
  }
  check('opening a Config Map detail asked the backend nothing', calls.length === 0, JSON.stringify(calls));

  // ---- the Config Map list under quick hands
  const frame = await frameFor(page, 'configmap');
  if (frame) {
    const keys = await frame.evaluate(() => Array.from(document.querySelectorAll('tbody tr[data-detail]')).map((r) => r.getAttribute('data-detail')));
    const wrong = [];
    for (let round = 0; round < 3; round++) {
      for (const key of keys) {
        await clickCell(frame, key, 2, 'text');
        const title = await shown(frame, CM.view);
        if (title !== key.split('/')[1]) wrong.push(`${key}: ${title}`);
        await back(frame, CM.view);
        if (await shown(frame, CM.view) !== null) wrong.push(`${key}: still open after Back`);
      }
    }
    check(`rows clicked one after another without a pause (${keys.length} rows, three rounds): every click opens its own detail, every Back the list`, keys.length === 4 && wrong.length === 0, wrong.join('; '));
    await frame.locator(`tr[data-detail="${CM.row}"] > td:nth-child(2)`).dblclick({ timeout: 5000 });
    check('a double click on a row opens its detail (and leaves it open)', await shown(frame, CM.view) === CM.title);
    await back(frame, CM.view);
    await frame.locator(`tr[data-detail="${CM.row}"]`).focus(); await page.keyboard.press('Enter');
    check('Enter on a focused row opens its detail, like every Workloads list', await shown(frame, CM.view) === CM.title);

    // a Reveal on its way (the route answers late) while the detail is left
    route.delay = 1500;
    const before = calls.length;
    await frame.locator('button[data-configmap-reveal="reveal"]').click({ timeout: 5000 });
    await back(frame, CM.view);
    const onList = await shown(frame, CM.view) === null;
    await clickCell(frame, 'payments-demo/kube-root-ca.crt', 2, 'text');
    const other = await shown(frame, CM.view);
    const otherWhole = await frame.evaluate(() => !!document.querySelector('#configmapDetail #configmap-keys'));
    await sleep(2600);   // the late answer has arrived
    const after = await frame.evaluate((secret) => ({ title: document.getElementById('configmapDetail').hidden ? null : document.querySelector('#configmapDetail .ui-detail-title').textContent, leaked: document.documentElement.innerHTML.includes(secret), reveal: !!document.querySelector('#configmapDetail button[data-configmap-reveal]') }), PASSWORD);
    check('a Reveal still on its way: Back shows the list, a click on another row opens that row\'s detail at once and whole, and the late answer changes nothing - no revealed value reaches the page',
      calls.length === before + 1 && calls[before].reveal === true && onList && other === 'kube-root-ca.crt' && otherWhole && after.title === 'kube-root-ca.crt' && !after.leaked && !after.reveal, JSON.stringify({ calls: calls.length - before, onList, other, otherWhole, after }));
    await back(frame, CM.view);
    // the same, staying on the list: nothing bounces back to a detail
    await clickCell(frame, CM.row, 2, 'text');
    await frame.locator('button[data-configmap-reveal="reveal"]').click({ timeout: 5000 });
    await back(frame, CM.view);
    await sleep(2600);
    const stay = await frame.evaluate((secret) => ({ detail: document.getElementById('configmapDetail').hidden, list: !document.getElementById('configmapListPanel').hidden, leaked: document.documentElement.innerHTML.includes(secret) }), PASSWORD);
    check('a Reveal answered after Back: the list stays, the hidden detail holds no revealed value', stay.detail && stay.list && !stay.leaked, JSON.stringify(stay));
    // Reveal answered while its detail is on show: the values are there; a click while it is on its way is not lost
    await clickCell(frame, CM.row, 1, 'text');
    await frame.locator('button[data-configmap-reveal="reveal"]').click({ timeout: 5000 });
    const busy = await frame.evaluate(() => { const b = document.querySelector('button[data-configmap-reveal]'); return b.disabled && b.classList.contains('ui-loading') && !!document.querySelector('#configmap-keys'); });
    const revealed = await frame.waitForFunction((secret) => document.querySelector('#configmapDetail').textContent.includes(secret) && !!document.querySelector('button[data-configmap-reveal="hide"]'), PASSWORD, { timeout: 15000 }).then(() => true).catch(() => false);
    check('a Reveal on its way keeps the detail as it is (the button busy, the table in place); its answer shows the values', busy && revealed, JSON.stringify({ busy, revealed }));
    route.delay = 0;
    await back(frame, CM.view);
    await clickCell(frame, CM.row, 2, 'text');
    const again = await frame.evaluate((secret) => ({ masked: document.querySelectorAll('#configmap-keys .ui-masked-dots').length, leaked: document.documentElement.innerHTML.includes(secret) }), PASSWORD);
    check('opened again after a Reveal: masked again, from the page\'s own data', again.masked === 2 && !again.leaked, JSON.stringify(again));
  }

  // ---- the other list with clamped Namespace and Name cells: the click on the text is the row's too
  const pdb = await openTab(page, 'Pod Disruption Budget', 'pdb');
  check('Pod Disruption Budget: the page renders in the frame', !!pdb);
  if (pdb) {
    const key = await pdb.evaluate(() => { const r = document.querySelector('tbody tr[data-detail]'); return r ? r.getAttribute('data-detail') : null; });
    const got = [];
    for (const c of [1, 2]) {
      const on = key ? await clickCell(pdb, key, c, 'text') : 'no row';
      got.push(on + ':' + (key ? await shown(pdb, 'pdbDetail') : null));
      if (key) { await back(pdb, 'pdbDetail').catch(() => {}); }
    }
    check('Pod Disruption Budget: a click on the clamped text of the Namespace and of the Name opens the detail (the clamp leaves the click to the row)', !!key && got.every((g) => g === 'SPAN:' + key.split('/')[1]), JSON.stringify({ key, got }));
  }
  check('no page error', errors.length === 0, errors.join(' | '));
  await context.close();
} finally {
  await stop();
}
console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
