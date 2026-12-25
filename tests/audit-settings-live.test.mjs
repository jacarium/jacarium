/**
 * Settings > Audit in the REAL app (Vite dev server + headless Chrome over
 * CDP, the REAL Flask backend in accounts mode with a synthetic
 * administrator) over a synthetic audit log (tests/helpers/audit-fixture.py:
 * invented accounts, documentation addresses), read at +0100:
 *   - the tab shows the summary tiles and the rows the SERVER grouped
 *     (backend/audit_view.py), under their day; no flat table, no "Show more";
 *   - a repeated event is one row with its count; its button opens the
 *     single times, by the mouse and by the keyboard (Enter), and says so
 *     (aria-expanded);
 *   - the filters (kind, account, search, time range, whole period) and
 *     Previous / Next are answered by the server; the count line follows;
 *   - failures and deletions carry the warning / danger colours of the
 *     theme, a new address and a new device (a linked desktop, shown by
 *     its name) are marked;
 *   - light and dark, at a desktop, a narrow and a phone width: non-blank,
 *     the dialog does not overflow sideways, the count button stays inside
 *     the page; Reduce motion leaves no transition on the page's controls;
 *   - no runtime exception.
 * Screenshots go to AUDIT_SHOTS_DIR (kept) or a temp dir (removed).
 *
 * Skips cleanly without Chrome, the backend venv, or when :5173 is busy
 * (the backend takes a free port of its own). Run: node tests/audit-settings-live.test.mjs
 */
import { spawnSync } from 'node:child_process';
import { spawnReaped } from './helpers/reap.mjs';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { launchDocumentsApp, REPO, sleep } from './helpers/live-documents-app.mjs';
import { dismissWhatsNew } from './helpers/visual-snapshots.mjs';

const VITE_PORT = 5173;   // the only dev origin the backend's CORS allow-list accepts
// the backend takes a free port of its own (the page is pointed at it: launchDocumentsApp's backendUrl), so the test
// neither needs :8080 nor talks to what listens there
const freePort = () => new Promise((resolve, reject) => { const s = createServer(); s.once('error', reject); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); }); });
const FLASK_PORT = Number(process.env.AUDIT_LIVE_BACKEND_PORT) || await freePort();
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${detail ? ' | ' + String(detail).slice(0, 300) : ''}`); if (!ok) failed++; };
const portFree = (port) => new Promise((resolve) => { const s = createServer(); s.once('error', () => resolve(false)); s.listen(port, '127.0.0.1', () => s.close(() => resolve(true))); });
const PYTHON = path.join(REPO, 'backend', 'venv', 'bin', 'python');
if (!existsSync(PYTHON)) { console.log('SKIP: backend/venv missing'); process.exit(0); }
if (!(await portFree(VITE_PORT))) { console.log(`SKIP: port ${VITE_PORT} is busy`); process.exit(0); }
if (spawnSync('node', ['-e', "require.resolve('pngjs')"], { cwd: REPO, stdio: 'ignore' }).status !== 0) { console.log('SKIP: pngjs missing'); process.exit(0); }

// ---- the backend: accounts mode, throwaway data ----
const DATA = mkdtempSync(path.join(tmpdir(), 'audit-live-data-'));
const backend = spawnReaped(PYTHON, ['app.py'], {
  cwd: path.join(REPO, 'backend'),
  env: { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('JACARIUM_'))), HOME: DATA, PORT: String(FLASK_PORT), JACARIUM_AUTH_MODE: 'accounts', JACARIUM_REPORTS_ROOT: path.join(DATA, 'reports'), JACARIUM_KNOWN_HOSTS: path.join(DATA, '.ssh', 'known_hosts') },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let backendLog = '';
backend.stdout.on('data', (d) => { backendLog += d; });
backend.stderr.on('data', (d) => { backendLog += d; });
let up = false;
for (let i = 0; i < 200 && !up; i++) { try { up = (await fetch(`http://127.0.0.1:${FLASK_PORT}/health`)).ok; } catch { await sleep(250); } }
const stopBackend = () => { try { backend.kill('SIGTERM'); } catch { /* gone */ } rmSync(DATA, { recursive: true, force: true }); };
if (!up) { console.log('FAIL: the backend did not start\n' + backendLog.slice(-800)); stopBackend(); process.exit(1); }
const setupCode = readFileSync(path.join(DATA, 'setup-code'), 'utf8').trim();

const outDir = process.env.AUDIT_SHOTS_DIR || mkdtempSync(path.join(tmpdir(), 'audit-live-shots-'));
mkdirSync(outDir, { recursive: true });
const app = await launchDocumentsApp({ port: VITE_PORT, profilePrefix: 'audit-live-', backendUrl: `http://localhost:${FLASK_PORT}` });
if (app.skip) { console.log(`SKIP: ${app.skip}`); stopBackend(); process.exit(0); }

const { PNG } = await import('pngjs');
const pixelSpread = (file) => { const png = PNG.sync.read(readFileSync(file)); let min = 255, max = 0; for (let i = 0; i < png.data.length; i += 4 * 97) { const l = (png.data[i] + png.data[i + 1] + png.data[i + 2]) / 3; if (l < min) min = l; if (l > max) max = l; } return max - min; };
const shot = async (name) => { const f = path.join(outDir, `${name}.png`); const r = await app.send('Page.captureScreenshot', { format: 'png' }); writeFileSync(f, Buffer.from(r.result.data, 'base64')); return f; };
const setSize = (w, h, mobile = false) => app.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: mobile ? 2 : 1, mobile });
const setTheme = async (theme) => { await app.evaluate(`document.documentElement.classList.${theme === 'dark' ? 'add' : 'remove'}('dark')`); await sleep(400); };
const MODAL = `document.querySelector('[data-testid="settings-modal"]')`;
const Q = (id) => `document.querySelector('[data-testid="${id}"]')`;
const text = (id) => app.evaluate(`(${Q(id)} || {}).textContent || ''`);
const rows = () => app.evaluate(`Array.from(document.querySelectorAll('[data-testid="audit-group"]')).map((r) => ({ action: r.getAttribute('data-action'), count: Number(r.getAttribute('data-count')), severity: r.getAttribute('data-severity'), text: r.textContent }))`);
const choose = async (id, value) => { await app.evaluate(`(() => { const el = ${Q(id)}; Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(el, ${JSON.stringify(value)}); el.dispatchEvent(new Event('change', { bubbles: true })); })()`); await sleep(700); };
const typeInto = async (id, value) => { await app.evaluate(`(() => { const el = ${Q(id)}; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, ${JSON.stringify(value)}); el.dispatchEvent(new Event('input', { bubbles: true })); })()`); await sleep(1100); };
const clickId = async (id) => { const ok = await app.evaluate(`(() => { const el = ${Q(id)}; if (!el) return false; el.click(); return true; })()`); await sleep(700); return ok; };
const key = async (k) => { for (const type of ['keyDown', 'keyUp']) await app.send('Input.dispatchKeyEvent', { type, key: k, code: k, windowsVirtualKeyCode: k === 'Enter' ? 13 : 32, text: type === 'keyDown' && k === 'Enter' ? '\r' : undefined }); await sleep(300); };

try {
  await app.send('Emulation.setTimezoneOverride', { timezoneId: 'Etc/GMT-1' });   // the reader is at +0100, as the fixture's days are
  const signedIn = await app.evaluate(`fetch('http://localhost:${FLASK_PORT}/api/auth/setup', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'Jacarium' }, body: JSON.stringify({ setupCode: ${JSON.stringify(setupCode)}, username: 'morgan', password: 'morgans password', displayName: 'Morgan Example' }) }).then((r) => r.status)`);
  check('the synthetic administrator is created from the page', signedIn === 201, String(signedIn));
  await app.send('Page.reload');
  await sleep(6000);
  await dismissWhatsNew(app);
  const loaded = await app.waitFor(`!!document.querySelector('[data-testid="status-corner"], nav, aside') && !document.querySelector('[data-testid="login-form"]')`, 15000);
  check('the app loads signed in', !!loaded);
  // the synthetic log replaces what the setup wrote (what the app adds afterwards is the administrator's own, from 127.0.0.1)
  const made = spawnSync(PYTHON, ['-I', path.join(REPO, 'tests', 'helpers', 'audit-fixture.py'), path.join(DATA, 'accounts-audit.log')], { encoding: 'utf8' });
  check('the synthetic audit log is in place', made.status === 0, made.stderr);

  const errorsBefore = app.errors.length;
  await app.evaluate(`window.dispatchEvent(new CustomEvent('openAppSettings', { detail: { tab: 'audit' } }))`);
  const opened = await app.waitFor(`!!(${MODAL}) && !!${Q('audit-summary')} && document.querySelectorAll('[data-testid="audit-group"]').length > 0`, 12000);
  check('Settings > Audit opens with the summary and rows', !!opened);

  // ---- the server's grouping, on the page ----
  await choose('audit-filter-user', 'alex');
  let list = await rows();
  const days = await app.evaluate(`Array.from(document.querySelectorAll('[data-testid="audit-day"] h4')).map((h) => h.textContent)`);
  check('alex, the last 7 days: 9 events in 6 rows under Today, Yesterday and a date', (await text('audit-count')).startsWith('Rows 1 - 6 of 6, for 9 events of ') && list.length === 6 && days.length === 3 && days[0] === 'Today' && days[1] === 'Yesterday' && /^(Mon|Tue|Wed|Thu|Fri|Sat|Sun) \d{1,2} [A-Z][a-z]{2} \d{4}$/.test(days[2]), `${await text('audit-count')} ${days.join('|')}`);
  const sessions = list.find((r) => r.count === 3);
  check('three tickets of one day are ONE row: first and last time, who, kind, address, 3x', sessions && sessions.action === 'central-ticket' && /13:49 - 22:30Server ticketalex sessionfrom 192\.0\.2\.10/.test(sessions.text) && sessions.severity === 'routine', sessions?.text);
  check('no flat table and no "Show more"', await app.evaluate(`!${Q('audit-settings')}.querySelector('table') && !Array.from(${Q('audit-settings')}.querySelectorAll('button')).some((b) => /show more/i.test(b.textContent))`));
  const marked = list.find((r) => /203\.0\.113\.77/.test(r.text));
  check('a new address and a new device are marked; the deletion is a danger', marked && /New address/.test(marked.text) && /New device/.test(marked.text) && list[0].action === 'data-deleted' && list[0].severity === 'danger', marked?.text);
  const named = list.find((r) => r.count === 2 && r.action === 'central-ticket');
  check('a linked desktop is shown by its name (the server sends device_id and device_name), the other one too', named && /Server ticketalex Work laptopfrom 192\.0\.2\.10/.test(named.text) && /Server ticketalex Home desktopfrom 203\.0\.113\.77/.test(marked.text) && !/Revoked device/.test(list.map((r) => r.text).join(' ')), `${named?.text} / ${marked?.text}`);
  const tiles = { week: await text('audit-tile-week'), who: await text('audit-tile-who'), attention: await text('audit-tile-attention') };
  check('the summary counts the whole log, not the filter: at least 14 events in 7 days, 4 failed; what needs attention is said', Number((/^(\d+)events in the last 7 days/.exec(tiles.week) || [])[1]) >= 14 && /4 failed or refused/.test(tiles.week) && /accounts \/ addresses in 7 days/.test(tiles.who) && /need attention in 7 days/.test(tiles.attention), JSON.stringify(tiles));

  // the unified Settings look (the rules of tests/settings-visual-audit.test.mjs, on this tab with rows that repeat)
  const structure = await app.evaluate(`(() => { const s = ${Q('audit-settings')}; const problems = [];
    for (const el of s.querySelectorAll('[class*="rounded-lg"], [class*="rounded-md"], [class*="rounded-xl"]')) problems.push('rounded box: ' + String(el.className).slice(0, 60));
    for (const el of s.querySelectorAll('input, select, textarea')) if (!el.className.includes('sc-field')) problems.push(el.tagName + ' without the shared field class');
    for (const el of s.querySelectorAll('button.sc-btn')) if (el.textContent.trim().length > 1 && el.querySelector('svg')) problems.push('text button with an icon: ' + el.textContent.trim());
    for (const el of s.querySelectorAll('button')) if (Number(getComputedStyle(el).fontWeight) > 400 && !el.getAttribute('aria-pressed')) problems.push('bold button: ' + el.textContent.trim());
    return problems; })()`);
  check('the tab keeps the unified Settings look (shared fields, no rounded boxes, no icon in a text button)', structure.length === 0, structure.slice(0, 4).join(' ; '));
  // ---- a row opens: mouse, then keyboard ----
  const TOGGLE = `Array.from(document.querySelectorAll('[data-testid="audit-group"]')).find((r) => r.getAttribute('data-count') === '3').querySelector('[data-testid="audit-group-toggle"]')`;
  await app.evaluate(`${TOGGLE}.click()`); await sleep(400);
  const openedTimes = await app.evaluate(`(() => { const t = ${TOGGLE}; const region = document.getElementById(t.getAttribute('aria-controls')); return { expanded: t.getAttribute('aria-expanded'), label: t.getAttribute('aria-label'), times: region ? Array.from(region.querySelectorAll('li')).map((li) => li.textContent) : null }; })()`);
  check('a click opens the single times (newest first), and the button says so', openedTimes.expanded === 'true' && (openedTimes.times || []).join(',') === '22:30:57,20:52:17,13:49:57' && /: 3 times\. Hide each time$/.test(openedTimes.label), JSON.stringify(openedTimes));
  await app.send('Emulation.setFocusEmulationEnabled', { enabled: true });
  await app.evaluate(`${TOGGLE}.focus()`);
  await key('Enter');
  const closed = await app.evaluate(`({ expanded: ${TOGGLE}.getAttribute('aria-expanded'), focused: document.activeElement === ${TOGGLE}, ring: getComputedStyle(${TOGGLE}).boxShadow + getComputedStyle(${TOGGLE}).outlineStyle })`);
  check('Enter on the focused button closes it again; the focus stays on it', closed.expanded === 'false' && closed.focused, JSON.stringify(closed));
  await key('Enter');
  check('...and opens it', await app.evaluate(`${TOGGLE}.getAttribute('aria-expanded')`) === 'true');

  // ---- screenshots and layout: light and dark, desktop, narrow, phone ----
  for (const theme of ['light', 'dark']) {
    await setTheme(theme);
    for (const [name, w, h, mobile] of [['desktop', 1400, 900, false], ['narrow', 800, 900, false], ['phone', 390, 844, true]]) {
      await setSize(w, h, mobile);
      await sleep(500);
      const file = await shot(`audit-${name}-${theme}`);
      check(`${name} (${theme}) renders non-blank`, pixelSpread(file) > 40);
      const layout = await app.evaluate(`(() => { const m = ${MODAL}; const s = ${Q('audit-settings')}; if (!m || !s) return { error: 'gone' };
        const right = Math.max(...Array.from(s.querySelectorAll('button, select, input, [data-testid="audit-group"], .sc-note')).map((el) => el.getBoundingClientRect().right));
        return { overflow: m.scrollWidth > m.clientWidth + 2 ? m.scrollWidth + '>' + m.clientWidth : '', right: Math.round(right), width: window.innerWidth, toggle: Math.round(${TOGGLE}.getBoundingClientRect().right) }; })()`);
      check(`${name} (${theme}): the dialog does not overflow sideways and every control stays inside the window`, !layout.error && layout.overflow === '' && layout.right <= layout.width + 1 && layout.toggle <= layout.width, JSON.stringify(layout));
    }
    const colours = await app.evaluate(`(() => { const badge = (action) => { const r = Array.from(document.querySelectorAll('[data-testid="audit-group"]')).find((x) => x.getAttribute('data-action') === action); return r ? getComputedStyle(r.querySelector('.sc-badge')).color : null; }; const root = getComputedStyle(document.documentElement); const probe = (v) => { const d = document.createElement('span'); d.style.color = 'var(' + v + ')'; document.body.appendChild(d); const c = getComputedStyle(d).color; d.remove(); return c; };
      return { danger: badge('data-deleted'), dangerToken: probe('--status-danger-fg'), routine: badge('central-ticket'), bg: root.getPropertyValue('--os-modal') || '' }; })()`);
    check(`${theme}: the deletion's label takes the theme's danger colour, the routine ticket does not`, colours.danger && colours.danger === colours.dangerToken && colours.routine !== colours.dangerToken, JSON.stringify(colours));
  }
  await setSize(1400, 900);
  await setTheme('light');

  // ---- filters and paging, answered by the server ----
  await choose('audit-filter-user', '');
  await choose('audit-filter-category', 'failure');
  list = await rows();
  check('kind "Failed and refused": four failed sign-ins from one address, one warning row', list.length === 1 && list[0].count === 4 && list[0].severity === 'warning' && /Sign-in failedsamfrom 203\.0\.113\.50/.test(list[0].text), list.map((r) => r.text).join(' / '));
  await choose('audit-filter-category', 'all');
  await typeInto('audit-search', '198.51.100.20');
  await choose('audit-filter-range', 'all');
  const counted = await text('audit-count');
  check('search + the whole log: sam\'s 63 sign-ins and 250 confirmations from that address, on two pages', /^Rows 1 - 50 of 64, for 313 events of \d+ in the log\.$/.test(counted) && /Page 1 of 2/.test(await text('audit-pager')), counted);
  check('Next shows the remaining rows', (await clickId('audit-next')) && /^Rows 51 - 64 of 64, for 313 events/.test(await text('audit-count')) && (await rows()).length === 14 && await app.evaluate(`${Q('audit-next')}.disabled && !${Q('audit-prev')}.disabled`), await text('audit-count'));
  await app.evaluate(`Array.from(${Q('audit-group-by')}.querySelectorAll('button')).find((b) => b.textContent === 'Whole period').click()`); await sleep(800);
  list = await rows();
  check('"Whole period": the same 313 events are two rows (63x and 250x), back on the first page', /^Rows 1 - 2 of 2, for 313 events/.test(await text('audit-count')) && list.map((r) => r.count).sort((a, b) => a - b).join(',') === '63,250' && !(await app.evaluate(`!!${Q('audit-next')}`)), list.map((r) => `${r.count} ${r.text.slice(0, 50)}`).join(' / '));
  for (const [name, w, h, mobile] of [['desktop', 1400, 900, false], ['phone', 390, 844, true]]) {
    await setSize(w, h, mobile);
    await sleep(500);
    await shot(`audit-period-${name}-light`);
    const fit = await app.evaluate(`Array.from(document.querySelectorAll('[data-testid="audit-group"]')).map((r) => { const when = r.querySelector('[data-testid="audit-group-when"]'); const badge = r.querySelector('.sc-badge').getBoundingClientRect(); const box = when.getBoundingClientRect(); return when.scrollWidth <= when.clientWidth + 1 && (badge.left >= box.right - 1 || badge.top >= box.bottom - 1) && r.getBoundingClientRect().right <= window.innerWidth; }).every(Boolean)`);
    check(`"Whole period" (${name}): the first and last day fit their column and do not run into the label`, fit === true);
  }
  await setSize(1400, 900);
  await typeInto('audit-search', 'nothing-like-this');
  check('nothing matching: the empty state offers the whole log', /Nothing matches/.test(await text('audit-empty')) && await clickId('audit-reset') && (await rows()).length > 0);

  // ---- reduce motion ----
  await app.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await sleep(600);
  const motion = await app.evaluate(`(() => { const s = ${Q('audit-settings')}; const moving = Array.from(s.querySelectorAll('*')).filter((el) => { const c = getComputedStyle(el); const longest = (v) => Math.max(...v.split(',').map((x) => parseFloat(x) * (/ms/.test(x) ? 1 : 1000) || 0)); return longest(c.transitionDuration) > 20 || (c.animationName !== 'none' && longest(c.animationDuration) > 20); });
    return { on: document.documentElement.classList.contains('ra-reduce-motion'), moving: moving.slice(0, 3).map((el) => el.tagName + '.' + String(el.className).slice(0, 40)) }; })()`);
  check('Reduce motion (the system\'s): nothing on the page moves', motion.on && motion.moving.length === 0, JSON.stringify(motion));
  await app.send('Emulation.setEmulatedMedia', { features: [] });

  const newErrors = app.errors.slice(errorsBefore);
  check('no runtime exception', newErrors.length === 0, newErrors.join(' || ').slice(0, 300));
  console.log(`screenshots in ${outDir}`);
} catch (error) {
  check('the test ran to the end', false, (error.stack || error.message) + '\n' + app.errors.slice(-3).join(' | '));
} finally {
  await app.close();
  stopBackend();
  if (!process.env.AUDIT_SHOTS_DIR) rmSync(outDir, { recursive: true, force: true });
}
console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
