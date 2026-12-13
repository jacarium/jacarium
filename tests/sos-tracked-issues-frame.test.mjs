#!/usr/bin/env node
/*
 * Security > Tracked Issues of a sosreport in the real Diagnostics frame: the shared kinds page
 * (backend/templates/tabs/_kinds.html) over backend/parsers/sosreport/sec_tracked.py - the selected public issues
 * (backend/parsers/_tracked/catalogue.py), a row each with its result.
 *
 * Static: the tab is registered last in the Security group, after Web Access Logs, with an icon the sidebar maps; its template is two lines over the shared
 * page; the parsers and the catalogue have no markup, colour or style of their own.
 *
 * Browser (the app in Vite, playwright-core, the synthetic sosreport rendered through Flask), dark and light: the
 * sidebar lists the tab in its place; no subtitle note under the Findings strip; the list has its
 * columns, the issues with the shared badge and the reason on hover; the selects and "Only affected" filter; no
 * horizontal overflow at 1360 and 420; a row opens the shared detail page - Summary with the sources, Checked with the installed and the fixed build;
 * the Security group page carries the Tracked Issues card and its Open button lands on the page. The quiet report
 * shows Not affected and one GOOD line.
 *
 * Nothing here copies to the clipboard, and the only processes started are this test's own Vite and Chromium.
 *
 *   node tests/sos-tracked-issues-frame.test.mjs    env: SMOKE_PORT, TRACKED_OUT (screenshots), SKIP_BROWSER_TESTS=1 (static only)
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

const KEY = 'sec_tracked', TAB = 'Tracked Issues', PLURAL = 'tracked issues', RT = 'sosreport', GROUP = 'Security';
const COLS = 'ID,Issue,Affects,Severity,Result';

// ---------------------------------------------------------------------------
// Static
// ---------------------------------------------------------------------------
{
  const registry = read('backend/log_viewer.py');
  const sos = registry.slice(registry.indexOf("'sosreport': {"), registry.indexOf("'mustgather': {"));
  const diag = read('src/components/DiagnosticsPage.jsx');
  check('registered last in the Security group, after Web Access Logs, with its parser, its icon and its label; the sidebar maps the icon',
    /'sec_web': \{[^}]*\},(?:\s*#[^\n]*)*\s*'sec_tracked': \{\s*'module': 'parsers\.sosreport\.sec_tracked',\s*'icon': 'fas fa-bug',\s*'label': 'Tracked Issues'\s*\},\s*\}/.test(sos) && /'fas fa-bug': Bug,/.test(diag));
  const tpl = read(`backend/templates/tabs/${RT}_${KEY}.html`);
  check('the template is two lines over the shared kinds page, nothing of its own', tpl.split('\n').filter((l) => l.trim() && !l.startsWith('{#')).join('\n') === '{% import "tabs/_kinds.html" as kinds %}\n{{ kinds.page(data, findings) }}');
  const own = ['backend/parsers/_tracked/core.py', 'backend/parsers/_tracked/catalogue.py', 'backend/parsers/_tracked/rpmver.py', `backend/parsers/${RT}/sec_tracked.py`].map(read).join('\n');
  check('the parsers and the catalogue name the shared pieces only: no markup, no colour, no style', !/<\/?(div|span|table|tr|td|p|a|b|i|br)\b/.test(own) && !/#[0-9a-fA-F]{6}\b/.test(own) && !/rgba?\(/.test(own) && !/style=/.test(own));
  const kinds = read('backend/templates/tabs/_kinds.html');
  check('the shared page has no subtitle note: the Findings strip, then the list', !kinds.includes('pg.about') && !/ui\.note\(/.test(kinds.split('id="kindListPanel"')[0]));
  const group = read(`backend/templates/tabs/${RT}_security.html`);
  check('the group page shows the card with the shared card classes: no style or colour of its own', group.includes('data-card="sec_tracked"') && !/style=|#[0-9a-fA-F]{6}\b/.test(group.slice(group.indexOf('data-card="sec_tracked"') - 200, group.indexOf('data-card="sec_tracked"') + 900)));
}
if (process.env.SKIP_BROWSER_TESTS) { console.log(failed ? `\n${failed} check(s) failed` : '\nAll static checks passed (browser part skipped)'); process.exit(failed ? 1 : 0); }
let pw; try { pw = req('playwright-core'); } catch { console.log('SKIP: playwright-core is not installed'); process.exit(failed ? 1 : 0); }
const PYTHON = path.join(REPO, 'backend', 'venv', 'bin', 'python');
if (!fs.existsSync(PYTHON)) { console.log('SKIP: backend/venv missing - cannot render the tabs'); process.exit(failed ? 1 : 0); }

// ---------------------------------------------------------------------------
// The fixture: the synthetic reports (planted, quiet), the tabs rendered through Flask
// ---------------------------------------------------------------------------
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'sosreport-tracked-frame-'));
const gen = spawnSync(PYTHON, [path.join(REPO, 'tests', 'fixtures', 'diagnostics-mock', 'generate.py'), '--out', work, '--no-archives'], { encoding: 'utf8' });
if (gen.status !== 0) { console.log('SKIP: could not build the synthetic diagnostics fixtures: ' + (gen.stderr || '').slice(0, 200)); process.exit(failed ? 1 : 0); }
const NAME = 'sosreport-web-01-2026-10-13-abcdef', QUIET = 'sosreport-web-03-2026-10-13-nothing';
const KEYS = [KEY, 'security', 'packages'];
const render = (fixture, out, keys) => spawnSync(PYTHON, [path.join(REPO, 'tests', 'helpers', 'diagnostics-render.py'), '--out', out, '--fixture', fixture, '--report-type', RT, '--tabs', ...keys], { encoding: 'utf8' });
const pagesOf = (label, fixture, dir) => {
  const ren = render(fixture, path.join(work, dir), KEYS);
  check(`the pages render through Flask over ${label}`, ren.status === 0, (ren.stderr || '').slice(-400));
  return ren.status === 0 ? Object.fromEntries(KEYS.map((k) => [k, fs.readFileSync(path.join(work, dir, `${k}.html`), 'utf8')])) : null;
};
const html = pagesOf('the planted report', path.join(work, NAME), 'html');
const quietHtml = pagesOf('the quiet report', path.join(work, QUIET), 'html-quiet');
if (!html || !quietHtml) { console.log(`\n${failed} check(s) failed`); process.exit(1); }
const report = { name: NAME, path: '/tmp/sosreport-tracked-frame/' + NAME, type: RT, modified: 1760000000, tabs: JSON.parse(fs.readFileSync(path.join(work, 'html', 'tabs.json'), 'utf8')) };

const PORT = Number(process.env.SMOKE_PORT || 5442);
const OUT = process.env.TRACKED_OUT || '';   // screenshots of the list, the detail and the group page, dark and light, when set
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
    try { localStorage.setItem('whatsNewLastSeen', '99.0.0'); localStorage.setItem('app-theme', JSON.stringify(theme)); localStorage.setItem('diagnosticsReportsDirectory', '/tmp/sosreport-tracked-frame'); localStorage.removeItem('diagnostics-page-session'); } catch { /* storage off */ }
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
const expandGroup = (page, label) => page.evaluate((label) => { const span = Array.from(document.querySelectorAll('div.cursor-pointer span')).find((el) => el.textContent.trim() === label); const row = span && span.closest('div.cursor-pointer').parentElement; const btn = row && row.querySelector('button[title="Expand"]'); if (btn) { btn.click(); return 'expanded'; } return row && row.querySelector('button[title="Collapse"]') ? 'already' : 'no chevron'; }, label);
async function frameFor(page, key) {
  for (let i = 0; i < 80; i++) {
    const h = await page.$(`iframe[title="Diagnostics content"][data-tab="${key}"]`);
    if (h) { const f = await h.contentFrame(); if (f) { try { if (await f.evaluate(() => document.readyState === 'complete' && !!document.querySelector('#diagnostics-content'))) return f; } catch { /* navigating */ } } }
    await sleep(250);
  }
  return null;
}
async function openTab(page, group, label, key) {
  await expandGroup(page, group); await sleep(200); await clickSidebar(page, label, group);
  const frame = await frameFor(page, key);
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
  const view = document.querySelector('.ui-detail:not([hidden])') || document.body;
  view.querySelectorAll('*').forEach((el) => {
    const r = el.getBoundingClientRect();
    if (!(r.width > 0 && r.height > 0)) return;
    if (el.closest('svg') && el.tagName !== 'svg') return;
    if (r.right > w + 1) {
      let clip = null;
      for (let p = el.parentElement; p; p = p.parentElement) { const cs = getComputedStyle(p); if (/(auto|scroll|hidden|clip)/.test(cs.overflowX)) { clip = p; break; } }
      if (!clip || clip.getBoundingClientRect().right > w + 1) bad.push(el.tagName.toLowerCase() + (el.className && typeof el.className === 'string' ? '.' + el.className.split(/\s+/)[0] : '') + ' right ' + Math.round(r.right));
    }
  });
  return { w, pageOver: document.documentElement.scrollWidth > w + 1, bad: bad.slice(0, 6) };
});
const setField = (frame, selector, value) => frame.evaluate(({ selector, value }) => { const f = document.querySelector(selector); f.value = value; f.dispatchEvent(new Event(f.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })); }, { selector, value });
const jsonText = async (frame, title) => {
  const openIt = (title) => { const sec = Array.from(document.querySelectorAll('.ui-detail:not([hidden]) details.ui-detail-section')).find((d) => d.querySelector('summary').textContent.trim() === title); if (!sec) return false; sec.open = true; sec.dispatchEvent(new Event('toggle')); return true; };
  if (!(await frame.evaluate(openIt, title))) return '';
  await sleep(700);
  return frame.evaluate((title) => { const sec = Array.from(document.querySelectorAll('.ui-detail:not([hidden]) details.ui-detail-section')).find((d) => d.querySelector('summary').textContent.trim() === title); return Array.from(sec.querySelectorAll('.ui-code-line-text')).map((l) => l.textContent).join('\n'); }, title);
};
const titled = (f, title) => (f ? f.waitForFunction((title) => { const v = document.querySelector('.ui-detail:not([hidden])'); return !!v && v.querySelector('.ui-detail-title').textContent === title; }, title, { timeout: 30000 }).then(() => true).catch(() => false) : false);
const shot = async (page, name) => { if (OUT) await page.screenshot({ path: path.join(OUT, name), fullPage: false }); };
// the list as the user reads it: the header, every row's cells (a badge with its kind), the status line, the strip
const list = (frame) => frame.evaluate(() => {
  const rows = Array.from(document.querySelectorAll('#kind-table-body tr'));
  return {
    cols: Array.from(document.querySelectorAll('#kindListPanel thead th')).map((t) => t.textContent.trim()),
    rows: rows.map((r) => Array.from(r.cells).map((c) => c.textContent.trim()).join('|')),
    badges: rows.map((r) => { const b = r.querySelector('.ui-badge'); return (Array.from(b.classList).find((c) => c.startsWith('ui-badge-')) || '').replace('ui-badge-', '') + ':' + b.textContent.trim(); }),
    why: rows.map((r) => r.querySelector('.ui-badge').title),
    marked: rows.filter((r) => r.classList.contains('ui-row-bad') || r.classList.contains('ui-row-warn')).length,
    keys: rows.map((r) => r.getAttribute('data-detail')),
    count: document.getElementById('filteredKindCount').textContent, hidden: document.getElementById('kindListPanel').hidden,
    strip: Array.from(document.querySelectorAll('#diagnostics-content > .ui-findings .ui-finding')).map((f) => (Array.from(f.querySelectorAll('.ui-badge')).map((b) => b.textContent.trim()).join(',') + ':' + f.querySelector('.ui-finding-title').textContent.trim())),
    stripText: (document.querySelector('#diagnostics-content > .ui-findings') || { textContent: '' }).textContent,
    namespaces: !!document.getElementById('kindNamespaceFilter'), only: !!document.getElementById('kind-only-problematic'),
    facets: Array.from(document.querySelectorAll('#kindListPanel select[data-kind-facet]')).map((s) => s.getAttribute('aria-label') + ': ' + Array.from(s.options).map((o) => o.textContent).join('/')),
    pagerHidden: document.getElementById('kindPaginationControls').hidden,
    sorted: Array.from(document.querySelectorAll('#kindListPanel thead th')).filter((t) => t.getAttribute('aria-sort') && t.getAttribute('aria-sort') !== 'none').map((t) => t.textContent.trim()),
    search: document.getElementById('kindSearchInput').getAttribute('aria-label'),
  };
});
const detail = (frame) => frame.evaluate(() => {
  const v = document.querySelector('.ui-detail:not([hidden])');
  if (!v) return { open: false };
  const section = (name) => Array.from(v.querySelectorAll('details.ui-detail-section')).find((d) => d.querySelector('summary').textContent.trim().startsWith(name));
  const kv = {}; const sum = section('Summary'); if (sum) sum.querySelectorAll('.ui-kv > div').forEach((d) => { kv[d.querySelector('dt').textContent] = d.querySelector('dd').textContent.trim(); });
  const tables = {};
  v.querySelectorAll('details.ui-detail-section').forEach((s) => { const t = s.querySelector('table.ui-table'); if (t) tables[s.querySelector('summary').textContent.trim().replace(/ \d+$/, '')] = Array.from(t.querySelectorAll('tbody tr')).map((r) => Array.from(r.cells).map((c) => c.textContent.trim()).join('|')); });
  const badge = v.querySelector('.ui-detail-badge');
  return {
    open: true, title: v.querySelector('.ui-detail-title').textContent, crumbs: Array.from(v.querySelectorAll('.ui-detail-crumb')).map((c) => c.textContent), badge: badge ? badge.textContent.trim() : '', badgeKind: badge ? (Array.from((badge.querySelector('.ui-badge') || badge).classList).find((c) => c.startsWith('ui-badge-')) || '').replace('ui-badge-', '') : '',
    actions: Array.from(v.querySelectorAll('.ui-detail-actions button')).map((b) => b.textContent.trim()),
    sections: Array.from(v.querySelectorAll('details.ui-detail-section > summary')).map((s) => s.textContent.trim()), findings: Array.from(v.querySelectorAll('.ui-finding-title')).map((f) => f.textContent),
    kv, tables, wideLabels: sum ? Array.from(sum.querySelectorAll('.ui-kv > div > dt')).filter((dt) => dt.scrollWidth > dt.clientWidth + 1).map((dt) => dt.textContent) : [], links: Array.from(v.querySelectorAll('button.ui-link[data-tab]')).map((b) => [b.textContent.trim(), b.getAttribute('data-tab'), b.getAttribute('data-sub-tab'), b.getAttribute('data-query')].join('|')),
    emptyText: Array.from(v.querySelectorAll('details.ui-detail-section p.ui-muted')).map((p) => p.textContent),
  };
});
// (the first cell holds the chevron that unfolds the columns a narrow pane hides: the click is on the next cell that is shown)
const openDetail = async (frame, key, title) => { await frame.locator(`tr[data-detail="${key}"] > td:not(:first-child):not(.ui-col-hidden)`).first().click({ position: { x: 20, y: 10 } }); return titled(frame, title); };
// a cross-link or an action of the open detail: click it, wait for the other tab's frame (and its detail, when a title is given)
const follow = async (page, frame, selector, subTab, title) => {
  const clicked = await frame.evaluate((selector) => { const b = document.querySelector('.ui-detail:not([hidden]) ' + selector); if (!b) return false; b.click(); return true; }, selector);
  if (!clicked) return { clicked };
  let target = null, landed = false;
  for (let i = 0; i < 6 && !landed; i++) { target = await frameFor(page, subTab); landed = target ? (title ? await titled(target, title).catch(() => false) : true) : false; }   // the frame is made anew on a tab change
  return { clicked, landed, frame: target, d: landed && title ? await detail(target) : null };
};



const note = (frame) => frame.evaluate(() => { const n = document.querySelector('#diagnostics-content > .ui-note'); const f = document.querySelector('#diagnostics-content > .ui-findings'); return { text: n ? n.textContent.trim() : '', below: !!n && !!f && !!(f.compareDocumentPosition(n) & Node.DOCUMENT_POSITION_FOLLOWING), count: document.querySelectorAll('#diagnostics-content > .ui-note').length, strip: !!f, said: /checked against this report/i.test(document.querySelector('#diagnostics-content').textContent) }; });
const card = (frame) => frame.evaluate(() => { const c = document.querySelector('.ui-card[data-card="sec_tracked"]'); if (!c) return null; return { title: c.querySelector('.ui-card-title span').textContent.trim(), badge: c.querySelector('.ui-badge').textContent.trim(), value: c.querySelector('.ui-stat-value').textContent.trim(), text: c.querySelector('.ui-muted').textContent.trim(), strip: Array.from(document.querySelectorAll('.ui-finding-title')).map((f) => f.textContent.trim()).filter((t) => t.startsWith('Tracked Issues: ')) }; });

try {
  for (const theme of ['dark', 'light']) {
    const { context, page, errors, opened } = await open(theme, html);
    check(`${theme}: the report opens`, opened);

    // ---- the sidebar
    await expandGroup(page, GROUP); await sleep(300);
    const side = await page.evaluate(() => Array.from(document.querySelectorAll('div.cursor-pointer span')).map((el) => el.textContent.trim()));
    const groupEnd = side.indexOf('Web Access Logs');
    check(`${theme}: the sidebar lists ${TAB} last in Security, after Web Access Logs`, groupEnd > side.indexOf(GROUP) && side.indexOf(TAB) === groupEnd + 1 && side.filter((x) => x === TAB).length === 1, side.join(','));

    // ---- the list
    let frame = await openTab(page, GROUP, TAB, KEY);
    check(`${theme}: the page renders in the frame`, !!frame);
    if (!frame) { await context.close(); continue; }
    await shot(page, `tracked-issues-sosreport-list-${theme}.png`);
    const n = await note(frame);
    check(`${theme}: no subtitle note: the Findings strip leads the page, then the list`, n.text === '' && n.count === 0 && n.strip && !n.said, JSON.stringify(n));
    const l = await list(frame);
    check(`${theme}: list: the columns, no namespace filter, the Severity and Result selects, "Only affected"`,
      l.cols.join(',') === COLS && !l.namespaces && l.only && l.facets.join(' | ') === 'Severity: All/Critical/Important/Moderate/Low | Result: All/Affected/Mitigated/Not affected/Can\'t tell' && l.search === `Search ${PLURAL}`, JSON.stringify({ c: l.cols, n: l.namespaces, o: l.only, f: l.facets, s: l.search }));
    check(`${theme}: list: the two issues, the affected one first - the shared badges, the reason on hover; the Findings strip names the affected one BAD, then the scope note`,
      l.rows.join('\n') === ['CVE-2026-136270|glibc lets a local user gain the rights of a setuid program|glibc on Red Hat Enterprise Linux 9|Important|Affected', 'RHSA-2026:111466|OpenSSL security update for Red Hat Enterprise Linux 9|OpenSSL on Red Hat Enterprise Linux 9|Important|Not affected'].join('\n')
      && l.badges.join() === 'bad:Affected,ok:Not affected' && l.why.join(' | ') === 'glibc 2.34-100.el9_4.2 is older than the fixed 2.34-290.el9_9.2. | openssl-libs is not installed.' && l.count === `2 of 2 ${PLURAL}`
      && l.strip.join(' | ') === 'BAD:CVE-2026-136270: affected | INFO:A selected list, not a vulnerability scan', JSON.stringify({ r: l.rows, b: l.badges, w: l.why, c: l.count, s: l.strip }));
    await frame.evaluate(() => { document.getElementById('kind-only-problematic').click(); }); await sleep(250);
    const only = await list(frame);
    await frame.evaluate(() => { document.getElementById('kind-only-problematic').click(); }); await sleep(250);
    await setField(frame, 'select[data-kind-facet="result"]', 'Not affected'); await sleep(250);
    const notAffected = await list(frame);
    await setField(frame, 'select[data-kind-facet="result"]', ''); await setField(frame, 'select[data-kind-facet="severity"]', 'Important'); await sleep(250);
    const important = await list(frame);
    await setField(frame, 'select[data-kind-facet="severity"]', ''); await setField(frame, '#kindSearchInput', 'glibc'); await sleep(250);
    const searched = await list(frame);
    await setField(frame, '#kindSearchInput', ''); await sleep(250);
    check(`${theme}: list: "Only affected", the Result and Severity selects and the search filter the rows`,
      only.keys.join() === 'CVE-2026-136270' && notAffected.keys.join() === 'RHSA-2026:111466' && important.keys.join() === 'CVE-2026-136270,RHSA-2026:111466' && searched.keys.join() === 'CVE-2026-136270', JSON.stringify({ o: only.keys, n: notAffected.keys, i: important.keys, s: searched.keys }));
    for (const fw of [1360, 420]) {
      await frameWidth(page, fw);
      const o = await overflow(frame);
      check(`${theme}: the list has no horizontal overflow at ${fw}`, !o.pageOver && o.bad.length === 0, JSON.stringify(o));
    }
    await frameWidth(page, 1360);

    // ---- the detail: a real mouse click on the row
    const shown = await openDetail(frame, 'CVE-2026-136270', 'CVE-2026-136270');
    const d = await detail(frame);
    check(`${theme}: detail: the shared detail page - the title, the breadcrumb, Affected as the bad badge, the quick action to Package Changes`,
      shown && d.open && d.title === 'CVE-2026-136270' && d.crumbs.join('/') === `${PLURAL}/CVE-2026-136270` && d.badge === 'Affected' && d.badgeKind === 'bad' && d.actions.includes('Open Package Changes'), JSON.stringify({ t: d.title, c: d.crumbs, b: d.badge, k: d.badgeKind, a: d.actions }));
    check(`${theme}: detail: the Summary - the result and why, Red Hat's rating, the erratum as the alias, the public sources, the remediation; no label runs into its value`,
      d.open && d.kv.Why === 'glibc 2.34-100.el9_4.2 is older than the fixed 2.34-290.el9_9.2.' && d.kv.Severity === 'Important (Red Hat), CVSS 7.8' && d.kv['Also known as'] === 'RHSA-2026:110819'
      && d.kv.Sources.includes('https://access.redhat.com/security/cve/CVE-2026-136270') && d.kv.Sources.includes('https://access.redhat.com/errata/RHSA-2026:110819') && d.kv.Remediation === 'Update glibc to the fixed build or later.' && d.wideLabels.length === 0, JSON.stringify({ kv: d.kv, wide: d.wideLabels }));
    check(`${theme}: detail: Checked in the shared table - the release, the fixed build, the installed one marked older, the note on the minor release`,
      d.open && d.sections.join(' | ').startsWith('Summary | Checked 4') && (d.tables.Checked || []).join('\n') === ['Release|Red Hat Enterprise Linux release 9.4 (Plow)|etc/redhat-release', "Fixed build|glibc, glibc-common, glibc-minimal-langpack 2.34-290.el9_9.2|the entry's sources",
        'Installed|glibc 2.34-100.el9_4.2 (x86_64): older than the fixed build|installed-rpms', 'Minor release|the installed build is of el9_4: an extended-support stream can carry its own fixed build|installed-rpms'].join('\n'), JSON.stringify({ s: d.sections, t: d.tables }));
    if (d.open) {
      await frame.evaluate(() => { document.querySelectorAll('.ui-detail:not([hidden]) details.ui-detail-section').forEach((s) => { s.open = !/JSON$/.test(s.querySelector('summary').textContent.trim()); }); window.scrollTo(0, 0); }); await sleep(400);
      await shot(page, `tracked-issues-sosreport-detail-${theme}.png`);
      if (OUT) await page.screenshot({ path: path.join(OUT, `tracked-issues-sosreport-detail-full-${theme}.png`), fullPage: true });
      for (const fw of [1360, 420]) {
        await frameWidth(page, fw);
        const o = await overflow(frame);
        check(`${theme}: the detail has no horizontal overflow at ${fw} with every section open`, !o.pageOver && o.bad.length === 0, JSON.stringify(o));
      }
      await frameWidth(page, 1360);
      const clicked = await frame.evaluate(() => { const b = Array.from(document.querySelectorAll('.ui-detail:not([hidden]) .ui-detail-actions button')).find((x) => x.textContent.trim() === 'Open Package Changes'); if (!b) return false; b.click(); return true; });
      let pk = null;
      for (let i = 0; i < 6 && clicked && !pk; i++) pk = await frameFor(page, 'packages');
      check(`${theme}: detail: Open Package Changes lands on System > Package Changes`, clicked && !!pk);
    }

    // ---- the group page: the card, its Open button
    await clickSidebar(page, GROUP);
    const gf = await frameFor(page, 'security');
    if (gf) await sleep(900);
    const c = gf ? await card(gf) : null;
    await shot(page, `tracked-issues-sosreport-group-${theme}.png`);
    check(`${theme}: the Security group page: the Tracked Issues card - BAD, 1 of 2, the counts - and the finding under the page's name`,
      !!c && c.title === TAB && c.badge === 'BAD' && c.value === '1 of 2' && c.text === "1 not affected, 0 mitigated, 0 can't tell." && c.strip.join() === 'Tracked Issues: CVE-2026-136270: affected', JSON.stringify(c));
    if (gf) {
      await gf.evaluate(() => document.querySelector('.ui-card[data-card="sec_tracked"] button.ui-finding-link').click());
      let landed = null;
      for (let i = 0; i < 6 && !landed; i++) landed = await frameFor(page, KEY);
      if (landed) await sleep(700);
      check(`${theme}: the card's Open button lands on the page`, !!landed && (await list(landed)).keys.length === 2);
    }
    check(`${theme}: no page error`, errors.length === 0, errors.join(' | '));
    await context.close();

    // ================================================================ the quiet report
    const quiet = await open(theme, quietHtml);
    frame = await openTab(quiet.page, GROUP, TAB, KEY);
    const q = frame ? await list(frame) : null;
    await shot(quiet.page, `tracked-issues-sosreport-quiet-${theme}.png`);
    check(`${theme}: the quiet report: every issue Not affected with the ok badge, one GOOD line beside the scope note, no BAD`,
      !!q && q.badges.length === 2 && q.badges.every((b) => b === 'ok:Not affected') && q.strip.join(' | ') === 'INFO:A selected list, not a vulnerability scan | GOOD:2 tracked issues: not affected' && quiet.errors.length === 0, JSON.stringify(q && { b: q.badges, s: q.strip }));
    await quiet.context.close();
  }
} finally {
  await stop();
}
console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
