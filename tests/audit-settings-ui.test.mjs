/**
 * Guards Settings > Audit (src/components/common/modals/settings/
 * AuditSettings.jsx) in jsdom with the REAL component and a mocked server
 * that answers the grouped view (backend/audit_view.py; here its client
 * copy src/utils/auditGroups.js, which tests/audit_view.test.py holds equal
 * to the server, over the same synthetic log - tests/helpers/audit-fixture.py:
 * invented accounts, documentation addresses):
 *   - the page asks for the grouped view of the last 7 days in the reader's
 *     time zone, shows the summary tiles, and lists the rows under their
 *     day (Today, Yesterday, a date) - lists, not a flat table;
 *   - repeats are one row with a count; its button (aria-expanded, a label
 *     that says how many times) opens the single times; a single event has
 *     no button; failures, deletions, a new address and a new device are
 *     marked, routine tickets are quiet;
 *   - the filters (kind, "needs attention", account, search, time range,
 *     by day / whole period) are sent to the server and go back to the
 *     first page;
 *   - paging: Previous / Next ask the server for the next rows (the grouping
 *     is the server's, over the whole log), the count line says what is
 *     shown; there is no "Show more";
 *   - a row of 250 shows its 200 latest times and says how many are left;
 *   - Export CSV / JSON ask for the filtered lines and write them (a cell a
 *     spreadsheet would run as a formula is written as text);
 *   - a linked desktop is shown by its name (or its short reference when
 *     nobody named it), told apart by device_id: a second desktop from a
 *     known address is a new device, a ticket by a revoked device carries
 *     "Revoked device"; lines without the field (older lines, sessions)
 *     keep their words and get no mark - also when the page groups an
 *     older server's lines itself;
 *   - an error of the server is said (role=alert); nothing matching is an
 *     empty state that offers the whole log.
 * (A server older than the grouped view: tests/settings-ui.test.mjs.)
 * Run: node tests/audit-settings-ui.test.mjs
 */
process.env.TZ = 'Etc/GMT-1';   // the reader is at +0100 (POSIX sign), whatever the machine says
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire, isBuiltin } from 'node:module';

const here = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(here, '..');
const req = createRequire(path.join(REPO, 'package.json'));
for (const dep of ['react', 'esbuild', 'jsdom']) { try { req.resolve(dep); } catch { console.error(`Missing dependency "${dep}". Run: npm install --no-save jsdom`); process.exit(1); } }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const WORKDIR = fs.mkdtempSync(path.join(os.tmpdir(), 'audit-settings-ui-'));
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${detail ? ' | ' + String(detail).slice(0, 300) : ''}`); if (!ok) failed++; };

// ---- the synthetic log (the same one the server test uses) ----
const NOW = Date.UTC(2026, 11, 25, 11, 0, 0) / 1000;   // 12:00 at +0100
const VENV = path.join(REPO, 'backend', 'venv', 'bin', 'python');
const LOG = path.join(WORKDIR, 'accounts-audit.log');
const made = spawnSync(fs.existsSync(VENV) ? VENV : 'python3', ['-I', path.join(here, 'helpers', 'audit-fixture.py'), LOG, String(NOW)], { encoding: 'utf8' });
if (made.status !== 0) { console.log(`SKIP: python is needed for the fixture (${(made.stderr || made.error?.message || '').slice(0, 120)})`); fs.rmSync(WORKDIR, { recursive: true, force: true }); process.exit(0); }
// as the flat route sends them: newest first, {at, action, fields}
const ENTRIES = fs.readFileSync(LOG, 'utf8').split('\n').filter(Boolean).reverse().map((line) => { const [at, action, ...rest] = line.split(' '); return { at, action, fields: Object.fromEntries(rest.filter((p) => p.includes('=')).map((p) => [p.slice(0, p.indexOf('=')), p.slice(p.indexOf('=') + 1)])) }; }).filter((e) => e.action);
const rules = await import(path.join(REPO, 'src', 'utils', 'auditGroups.js'));

const ENTRY = path.join(WORKDIR, 'entry.jsx');
fs.writeFileSync(ENTRY, `
import React from 'react';
import { createRoot } from 'react-dom/client';
import AuditSettings from '@worktree/src/components/common/modals/settings/AuditSettings.jsx';
import * as platform from '@worktree/src/utils/platform.js';
let root = null;
export { platform };
export function mount(props) { if (root) root.unmount(); root = createRoot(document.getElementById('root')); root.render(<AuditSettings {...props} />); }
export function unmount() { if (root) { root.unmount(); root = null; } }
`);
const { build } = await import(req.resolve('esbuild'));
const BUNDLE = path.join(WORKDIR, 'bundle.cjs');
await build({
  entryPoints: [ENTRY], bundle: true, outfile: BUNDLE, format: 'cjs', platform: 'node', jsx: 'automatic',
  loader: { '.js': 'jsx', '.jsx': 'jsx', '.mjs': 'jsx', '.css': 'empty', '.svg': 'dataurl', '.png': 'dataurl' },
  define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': '{}' },
  resolveExtensions: ['.jsx', '.js', '.mjs', '.json'], nodePaths: [path.join(REPO, 'node_modules')],
  plugins: [{ name: 'alias', setup(b) {
    b.onResolve({ filter: /^@worktree\// }, (a) => ({ path: path.join(REPO, a.path.replace(/^@worktree\//, '')) }));
    b.onResolve({ filter: /^[a-zA-Z][^:]*$|^@[a-zA-Z]/ }, (a) => { if (isBuiltin(a.path)) return { path: a.path, external: true }; try { return { path: req.resolve(a.path) }; } catch { return null; } });
  } }],
  logLevel: 'warning',
});

const { JSDOM, VirtualConsole } = await import(req.resolve('jsdom'));
const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'https://console.test/', pretendToBeVisual: true, virtualConsole: new VirtualConsole() });
const { window } = dom;
const define = (name, value) => Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
for (const k of ['window', 'document', 'navigator', 'HTMLElement', 'HTMLInputElement', 'HTMLSelectElement', 'Element', 'Node', 'KeyboardEvent', 'MouseEvent', 'MutationObserver', 'localStorage', 'sessionStorage']) define(k, window[k]);
define('getComputedStyle', window.getComputedStyle.bind(window));
define('requestAnimationFrame', (cb) => setTimeout(cb, 0));
define('cancelAnimationFrame', (id) => clearTimeout(id));
Date.now = () => NOW * 1000;   // the page's "now" (its time ranges); timers are untouched
let written = null;
URL.createObjectURL = (blob) => { written = blob; return 'blob:audit-test'; };
URL.revokeObjectURL = () => {};
const doc = window.document;
const click = (el) => el.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
const type = (input, value) => { Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(input, value); input.dispatchEvent(new window.Event('input', { bubbles: true })); };
const choose = (select, value) => { Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value').set.call(select, value); select.dispatchEvent(new window.Event('change', { bubbles: true })); };
const byTestId = (id) => doc.querySelector(`[data-testid="${id}"]`);
const all = (id) => Array.from(doc.querySelectorAll(`[data-testid="${id}"]`));
const settle = async (ms = 120) => { await sleep(ms); };
const rows = () => all('audit-group');
const rowOf = (re) => rows().find((r) => re.test(r.textContent));

// ---- the mocked server ----
const calls = [];
let broken = null;
globalThis.fetch = async (url, options = {}) => {
  const u = new URL(String(url));
  const json = (status, answer) => ({ ok: status < 400, status, json: async () => answer });
  if (u.pathname === '/api/capabilities') return json(200, { authMode: 'accounts', auth: { mode: 'accounts', user: { id: 'u-alex', username: 'alex', role: 'admin' }, admin: true }, capabilities: {} });
  if (u.pathname === '/api/admin/audit') {
    const p = Object.fromEntries(u.searchParams);
    calls.push(p);
    if (broken) return json(broken.status, { error: broken.error });
    const num = (v) => (v === undefined || v === '' ? null : Number(v));
    const flt = { since: num(p.since), until: num(p.until), category: p.category || '', attention: p.attention === '1', user: p.user || '', q: p.q || '', by: p.by, tz: num(p.tz) };
    if (p.view === 'groups') return json(200, rules.overviewFromEntries(ENTRIES, flt, { offset: Number(p.offset || 0), limit: Number(p.limit || 50), now: NOW }));
    if (p.view === 'events') return json(200, rules.eventsFromEntries(ENTRIES, flt));
    return json(200, { entries: ENTRIES.slice(0, Number(p.limit || 200)) });
  }
  return json(404, { error: `unmocked ${options.method || 'GET'} ${u.pathname}` });
};
window.fetch = globalThis.fetch;
const last = () => calls[calls.length - 1];

const { mount, unmount, platform } = createRequire(import.meta.url)(BUNDLE);
await platform.initializePlatform();

try {
  mount({});
  await settle(200);
  // ---- what is asked, the summary ----
  check('the page asks for the grouped view: the last 7 days, by day, the reader\'s time zone, the first 50 rows', calls.length === 1 && last().view === 'groups' && Number(last().since) === NOW - 7 * 86400 && last().by === 'day' && last().tz === '60' && last().limit === '50' && last().offset === '0' && !('category' in last()) && !('user' in last()) && !('q' in last()), JSON.stringify(last()));
  check('no note about an older server', !byTestId('audit-legacy-note'));
  const tile = (id) => byTestId(id)?.textContent || '';
  check('the summary: 5 events in the last 24 hours, none failed', /^5events in the last 24 hours/.test(tile('audit-tile-day')) && /none failed or refused/.test(tile('audit-tile-day')), tile('audit-tile-day'));
  check('...14 in the last 7 days, 4 failed or refused', /^14events in the last 7 days4 failed or refused/.test(tile('audit-tile-week')), tile('audit-tile-week'));
  check('...3 accounts from 4 addresses, 1 new address and 1 new device', /^3 \/ 4accounts \/ addresses in 7 days1 new address, 1 new device/.test(tile('audit-tile-who')), tile('audit-tile-who'));
  check('...6 need attention, with a way to see them', /^6need attention in 7 days/.test(tile('audit-tile-attention')) && !!byTestId('audit-show-attention') && /status-warning/.test(byTestId('audit-tile-attention').className), tile('audit-tile-attention'));
  check('the summary is a labelled group', byTestId('audit-summary').getAttribute('role') === 'group' && byTestId('audit-summary').getAttribute('aria-label') === 'Summary');

  // ---- the rows under their day ----
  const days = all('audit-day');
  check('the rows are under their day: Today, Yesterday, then the date', days.map((d) => d.querySelector('h4')?.textContent).join(' | ') === 'Today | Yesterday | Wed 23 Dec 2026', days.map((d) => d.querySelector('h4')?.textContent).join(' | '));
  check('14 events are 8 rows (3 + 4 + 1)', rows().length === 8 && days.map((d) => d.querySelectorAll('[data-testid="audit-group"]').length).join(',') === '3,4,1', days.map((d) => d.querySelectorAll('[data-testid="audit-group"]').length).join(','));
  check('each day is a labelled list of rows (no table, no "Show more")', days.every((d) => d.querySelector('ul[aria-label]') && Array.from(d.querySelector('ul').children).every((li) => li.tagName === 'LI')) && /^Events of Today$/.test(days[0].querySelector('ul').getAttribute('aria-label')) && !doc.querySelector('table') && !Array.from(doc.querySelectorAll('button')).some((b) => /show more/i.test(b.textContent)));
  const first = rows()[0];
  check('newest first: the data deletion, marked as a danger, with who did it', first.getAttribute('data-severity') === 'danger' && /04:00:00All data deleted on the serverjo by alex 12 record\(s\)/.test(first.textContent) && /status-danger/.test(first.querySelector('.sc-badge').className), first.textContent);
  check('a single event has no count button', !first.querySelector('button'));
  const repeated = days[2].querySelector('[data-testid="audit-group"]');
  check('three tickets of the 23rd are ONE row: first and last time, who, kind, address, 3x', repeated.getAttribute('data-count') === '3' && /13:49 - 22:30Server ticketalex sessionfrom 192\.0\.2\.10/.test(repeated.textContent) && /3x/.test(repeated.textContent), repeated.textContent);
  check('...quiet (routine), not a warning', repeated.getAttribute('data-severity') === 'routine' && !/status-(warning|danger)/.test(repeated.querySelector('.sc-badge').className));
  const toggle = repeated.querySelector('[data-testid="audit-group-toggle"]');
  check('its button says what it opens and that it is closed', toggle.getAttribute('aria-expanded') === 'false' && toggle.getAttribute('aria-label') === 'Server ticket, alex session from 192.0.2.10: 3 times. Show each time' && !repeated.querySelector('[data-testid="audit-group-times"]'), toggle.getAttribute('aria-label'));
  click(toggle);
  await settle(60);
  const times = repeated.querySelector('[data-testid="audit-group-times"]');
  check('opened: the three times, newest first, in the region the button names', toggle.getAttribute('aria-expanded') === 'true' && times && times.id === toggle.getAttribute('aria-controls') && Array.from(times.querySelectorAll('li')).map((li) => li.textContent).join(',') === '22:30:57,20:52:17,13:49:57' && /Hide each time$/.test(toggle.getAttribute('aria-label')) && /Account identity on the central server alex@account-1/.test(times.textContent) && !/Device [0-9a-f]{8}/.test(times.textContent), times?.textContent);
  click(toggle);
  await settle(60);
  check('...and closed again', toggle.getAttribute('aria-expanded') === 'false' && !repeated.querySelector('[data-testid="audit-group-times"]'));
  const fresh = rowOf(/203\.0\.113\.77/);
  check('an account used from a new address by a new device is marked', /New address/.test(fresh.textContent) && /New device/.test(fresh.textContent) && fresh.getAttribute('data-count') === '1', fresh.textContent);
  check('...the known address is not', !/New address|New device/.test(rowOf(/01:32 - 02:58/).textContent), rowOf(/01:32 - 02:58/)?.textContent);
  const desktop = rowOf(/01:32 - 02:58/);
  check('a linked desktop is shown by its name, not as "token"', /Server ticketalex Work laptopfrom 192\.0\.2\.10/.test(desktop.textContent) && /Server ticketalex Home desktopfrom 203\.0\.113\.77/.test(fresh.textContent) && !/token/.test(desktop.textContent + fresh.textContent), `${desktop.textContent} / ${fresh.textContent}`);
  check('...its reference is the tooltip, and the count button names the device', Array.from(desktop.querySelectorAll('span')).some((el) => el.getAttribute('title') === 'Device 4f1c0a9be2d7') && desktop.querySelector('[data-testid="audit-group-toggle"]').getAttribute('aria-label') === 'Server ticket, alex Work laptop from 192.0.2.10: 2 times. Show each time');
  click(desktop.querySelector('[data-testid="audit-group-toggle"]'));
  await settle(60);
  check('...opened: the short reference, apart from the account\'s identity', /Device 4f1c0a9b \(/.test(desktop.querySelector('[data-testid="audit-group-times"]').textContent) && /Account identity on the central server alex@account-1/.test(desktop.querySelector('[data-testid="audit-group-times"]').textContent), desktop.querySelector('[data-testid="audit-group-times"]')?.textContent);
  click(desktop.querySelector('[data-testid="audit-group-toggle"]'));
  await settle(60);
  const failure = rowOf(/Sign-in failed/);
  check('four failed sign-ins are one warning row, 4x', failure.getAttribute('data-count') === '4' && failure.getAttribute('data-severity') === 'warning' && /08:50 - 08:53Sign-in failedsamfrom 203\.0\.113\.50/.test(failure.textContent) && /status-warning/.test(failure.querySelector('.sc-badge').className), failure.textContent);
  check('the count line says what is shown', byTestId('audit-count').textContent === 'Rows 1 - 8 of 8, for 14 events of 327 in the log.' && byTestId('audit-count').getAttribute('role') === 'status', byTestId('audit-count').textContent);
  check('one page: no Previous / Next', !byTestId('audit-prev') && !byTestId('audit-next'));
  check('every filter has a name', ['audit-search', 'audit-filter-category', 'audit-filter-user', 'audit-filter-range'].every((id) => byTestId(id).getAttribute('aria-label')) && byTestId('audit-filters').getAttribute('role') === 'search' && Array.from(byTestId('audit-group-by').querySelectorAll('button')).map((b) => `${b.textContent}:${b.getAttribute('aria-pressed')}`).join(',') === 'By day:true,Whole period:false');

  // ---- filters ----
  choose(byTestId('audit-filter-category'), 'failure');
  await settle();
  check('kind "Failed and refused": asked of the server, one row of 4', last().category === 'failure' && last().offset === '0' && rows().length === 1 && rows()[0].getAttribute('data-count') === '4' && byTestId('audit-count').textContent === 'Rows 1 - 1 of 1, for 4 events of 327 in the log.', JSON.stringify(last()));
  check('...the summary does not change with the filters', /^14events/.test(tile('audit-tile-week')));
  click(byTestId('audit-show-attention'));
  await settle();
  check('"Show them" filters to what needs attention: the failures, the deletion, the new address', last().attention === '1' && !('category' in last()) && byTestId('audit-filter-category').value === 'attention' && rows().map((r) => r.getAttribute('data-action')).sort().join(',') === 'central-ticket,data-deleted,sign-in-failed' && !byTestId('audit-show-attention'), rows().map((r) => r.getAttribute('data-action')).join(','));
  choose(byTestId('audit-filter-category'), 'all');
  await settle();
  check('the accounts offered are the server\'s', Array.from(byTestId('audit-filter-user').options).map((o) => o.textContent).join(',') === 'Every account,alex,jo,sam');
  choose(byTestId('audit-filter-user'), 'jo');
  await settle();
  check('account jo: what happened to jo', last().user === 'jo' && rows().map((r) => r.getAttribute('data-action')).join(',') === 'data-deleted,user-created' && /Account createdjo -> user by alex|Account createdjo by alex -> user/.test(rows()[1].textContent), rows().map((r) => r.textContent).join(' / '));
  choose(byTestId('audit-filter-user'), '');
  await settle();
  const before = calls.length;
  type(byTestId('audit-search'), '203.0.113');
  await settle(60);
  check('the search waits for the typing to pause', calls.length === before);
  await settle(450);
  check('...then asks the server: both addresses of that network', last().q === '203.0.113' && rows().length === 2 && rows().every((r) => /203\.0\.113\./.test(r.textContent)), JSON.stringify(last()));
  type(byTestId('audit-search'), 'no-such-thing');
  await settle(500);
  check('nothing matching: an empty state that offers the whole log', /Nothing matches/.test(byTestId('audit-empty')?.textContent || '') && /The log holds 327 events/.test(byTestId('audit-empty').textContent) && !!byTestId('audit-reset') && byTestId('audit-export-csv').disabled, byTestId('audit-empty')?.textContent);
  click(byTestId('audit-reset'));
  await settle(500);

  // ---- paging over the whole log ----
  check('the whole log: no time bound is sent; 72 rows for 327 events, the first 50 shown', !('since' in last()) && !('q' in last()) && byTestId('audit-filter-range').value === 'all' && rows().length === 50 && byTestId('audit-count').textContent === 'Rows 1 - 50 of 72, for 327 events.', `${JSON.stringify(last())} ${byTestId('audit-count').textContent}`);
  check('Previous is off on the first page, Next is on; the page is named', byTestId('audit-prev').disabled && !byTestId('audit-next').disabled && /Page 1 of 2/.test(byTestId('audit-pager').textContent));
  const firstPage = rows().map((r) => r.textContent);
  const firstDays = all('audit-day').map((d) => d.getAttribute('data-day'));
  click(byTestId('audit-next'));
  await settle();
  check('Next asks the server for the rows from 50 on: the other 22, none of them shown before', last().offset === '50' && rows().length === 22 && byTestId('audit-count').textContent === 'Rows 51 - 72 of 72, for 327 events.' && byTestId('audit-next').disabled && !byTestId('audit-prev').disabled && all('audit-day').every((d) => !firstDays.includes(d.getAttribute('data-day'))) && /Page 2 of 2/.test(byTestId('audit-pager').textContent), byTestId('audit-count').textContent);
  check('...older days carry their date', all('audit-day').every((d) => /^(Mon|Tue|Wed|Thu|Fri|Sat|Sun) \d{1,2} (Oct|Nov) 2026$/.test(d.querySelector('h4').textContent)), all('audit-day')[0]?.querySelector('h4').textContent);
  click(byTestId('audit-prev'));
  await settle();
  check('Previous goes back', last().offset === '0' && rows().length === 50 && rows().map((r) => r.textContent).join() === firstPage.join());
  click(byTestId('audit-next'));
  await settle();
  choose(byTestId('audit-filter-category'), 'signin');
  await settle();
  check('a filter goes back to the first page', last().offset === '0' && last().category === 'signin');
  choose(byTestId('audit-filter-category'), 'all');
  await settle();

  // ---- a row over the cap of times ----
  const big = rowOf(/Password confirmed/);
  check('250 confirmations are one row, 250x', big && big.getAttribute('data-count') === '250' && /10:00 - 10:04/.test(big.textContent), big?.textContent.slice(0, 120));
  click(big.querySelector('[data-testid="audit-group-toggle"]'));
  await settle(80);
  check('...opened: its 200 latest times, and how many are left', big.querySelectorAll('[data-testid="audit-group-times"] li').length === 200 && /and 50 earlier times/.test(big.textContent) && big.querySelector('[data-testid="audit-group-times"] ul').getAttribute('aria-label') === 'The 200 latest times');

  // ---- the whole period ----
  click(Array.from(byTestId('audit-group-by').querySelectorAll('button')).find((b) => b.textContent === 'Whole period'));
  await settle();
  check('"Whole period" asks the server to group over the days: no day headings, 9 rows', last().by === 'period' && last().offset === '0' && all('audit-day').length === 1 && !doc.querySelector('[data-testid="audit-day"] h4') && rows().length === 9 && byTestId('audit-count').textContent === 'Rows 1 - 9 of 9, for 327 events.', `${rows().length} ${byTestId('audit-count').textContent}`);
  const session = rowOf(/alex session/);
  check('the session tickets of two days are one row of 4, from its first day to its last time', session.getAttribute('data-count') === '4' && /23 Dec - 24 Dec 21:11/.test(session.textContent), session.textContent);
  const daily = rowOf(/Signed insam/);
  check('63 daily sign-ins of sam from one address are one row', daily.getAttribute('data-count') === '63' && /1 Oct - 24 Dec 09:00/.test(daily.textContent), daily.textContent.slice(0, 80));
  click(session.querySelector('[data-testid="audit-group-toggle"]'));
  await settle(60);
  check('...opened: the times carry their date', Array.from(session.querySelectorAll('[data-testid="audit-group-times"] li')).map((li) => li.textContent).join(',') === '2026-12-24 21:11:13,2026-12-23 22:30:57,2026-12-23 20:52:17,2026-12-23 13:49:57');

  // ---- export ----
  choose(byTestId('audit-filter-category'), 'routine');
  await settle();
  click(byTestId('audit-export-csv'));
  await settle(150);
  const csv = written ? await written.text() : '';
  check('Export CSV asks for the filtered lines (view=events, the same filters) and writes one line each', last().view === 'events' && last().category === 'routine' && csv.split('\r\n').filter(Boolean).length === 8 && csv.startsWith('when,event,action,user,by,address,new_address,new_device,revoked_device,details\r\n') && /\+0100,Server ticket,central-ticket,alex,,203\.0\.113\.77,yes,yes,,identity=alex@account-1 device=token device_id=9a3e5c7d1b20 device_name=Home_desktop\r\n/.test(csv), csv.slice(0, 260));
  check('...and says so', /^7 events written to jacarium-audit-\d{4}-\d{2}-\d{2}\.csv\.$/.test(byTestId('audit-export-status')?.textContent || ''), byTestId('audit-export-status')?.textContent);
  written = null;
  click(byTestId('audit-export-json'));
  await settle(150);
  const exported = written ? JSON.parse(await written.text()) : {};
  check('Export JSON writes the events with the filters they were chosen by', exported.total === 7 && exported.events?.length === 7 && exported.filters?.category === 'routine' && exported.events[0].fields.ip === '203.0.113.77' && exported.truncated === false, JSON.stringify(exported).slice(0, 200));
  const hostile = rules.toCsv([{ at: '2026-12-25T04:00:00+0100', action: 'sign-in-failed', fields: { user: '=cmd|x', ip: '203.0.113.9', reason: 'a "quoted", thing' } }]);
  check('a cell a spreadsheet would run is written as text; quotes and commas are escaped', hostile.includes(",'=cmd|x,") && hostile.includes('"reason=a ""quoted"", thing"'), hostile);

  // ---- devices: the words of a line, and the rules over the device log (an older server's lines, grouped here) ----
  const label = rules.deviceLabel;
  check('the words for a device: its name; an unnamed one by its short reference; older lines as they are',
    label({ device: 'token', device_id: '4f1c0a9be2d7', device_name: 'Work_laptop' }) === 'Work laptop' && label({ device: 'Home_desktop', device_id: '9a3e5c7d1b20' }) === 'Home desktop'
    && label({ device_id: '9a3e5c7d1b20', device_name: 'Home_desktop' }) === 'Home desktop' && label({ device: 'token', device_id: 'c05d2e8f1a36', device_name: 'device' }) === 'device c05d2e8f'
    && label({ device: 'device', device_id: 'c05d2e8f1a36' }) === 'device c05d2e8f' && label({ device: 'token', device_id: 'c05d2e8f1a36' }) === 'device c05d2e8f'
    && label({ device: 'token' }) === 'token' && label({ device: 'session' }) === 'session' && label({ device: 'alexs_desktop' }) === 'alexs desktop' && label({}) === '' && rules.describe({ user: 'alex', by: 'alex', device_id: '9a3e5c7d1b20', device_name: 'Home_desktop' }) === 'alex Home desktop');
  const DEVICE_LOG = path.join(WORKDIR, 'devices.json');
  const dumped = spawnSync(fs.existsSync(VENV) ? VENV : 'python3', ['-I', '-c', `import importlib.util, json, sys\nspec = importlib.util.spec_from_file_location('f', sys.argv[1])\nm = importlib.util.module_from_spec(spec)\nspec.loader.exec_module(m)\njson.dump(m.device_lines(int(sys.argv[2])), open(sys.argv[3], 'w'))`, path.join(here, 'helpers', 'audit-fixture.py'), String(NOW), DEVICE_LOG], { encoding: 'utf8' });
  const deviceEntries = dumped.status === 0 ? JSON.parse(fs.readFileSync(DEVICE_LOG, 'utf8')).reverse().map((line) => { const [at, action, ...rest] = line.split(' '); return { at, action, fields: Object.fromEntries(rest.map((p) => [p.slice(0, p.indexOf('=')), p.slice(p.indexOf('=') + 1)])) }; }) : [];
  const marked = rules.prepare(deviceEntries);
  const mark = (pick) => marked.filter(pick).map((e) => `${e.at.slice(5, 10)} ${e.action} ${e.fields.user} ${e.fields.device_id || e.fields.device}`);
  check('the device log: 16 lines', marked.length === 16, dumped.stderr || marked.length);
  check('a second desktop from a known address, and a second unnamed one, are new devices - nothing else is', mark((e) => e.newDevice).join(' | ') === '12-20 central-ticket sam 71b9e4a0d5c2 | 12-21 device-linked alex 9a3e5c7d1b20', mark((e) => e.newDevice).join(' | '));
  check('no line without the device field is a new device (older lines, browser sessions)', marked.filter((e) => !e.fields.device_id).every((e) => !e.newDevice && !e.revokedDevice) && marked.filter((e) => !e.fields.device_id).length === 7);
  check('a ticket by a device after it was revoked (singly, or at a password recovery) is marked', mark((e) => e.revokedDevice).join(' | ') === '12-23 central-ticket sam c05d2e8f1a36 | 12-24 central-ticket alex 9a3e5c7d1b20', mark((e) => e.revokedDevice).join(' | '));
  const csvDevices = rules.toCsv(rules.eventsFromEntries(deviceEntries, { user: 'alex' }).entries).split('\r\n');
  check('...and the export says so', /central-ticket,alex,,192\.0\.2\.10,,,yes,identity=alex@account-1 device=token device_id=9a3e5c7d1b20 device_name=Home_desktop$/.test(csvDevices[2]), csvDevices[2]);

  // an older server (the flat route only) over that log: the page groups and marks it itself
  unmount();
  const mainFetch = globalThis.fetch;
  globalThis.fetch = window.fetch = async (url, options) => { const u = new URL(String(url)); return u.pathname === '/api/admin/audit' ? { ok: true, status: 200, json: async () => ({ entries: deviceEntries.slice(0, Number(u.searchParams.get('limit') || 200)) }) } : mainFetch(url, options); };
  mount({});
  await settle(300);
  choose(byTestId('audit-filter-range'), 'all');
  await settle(200);
  check('an older server: the page says so and groups its lines itself', !!byTestId('audit-legacy-note') && rows().length === 14, rows().length);
  const linkedRow = rowOf(/Desktop profile linkedalex Home desktop/);
  check('...the second desktop is a new device at its linking, from the known address', linkedRow && /New device/.test(linkedRow.textContent) && !/New address/.test(linkedRow.textContent), linkedRow?.textContent);
  const revokedRows = rows().filter((r) => /Revoked device/.test(r.textContent));
  check('...a ticket by a revoked device carries a red "Revoked device"', revokedRows.length === 2 && /Server ticketalex Home desktopfrom 192\.0\.2\.10Revoked device/.test(revokedRows[0].textContent) && /status-danger/.test(Array.from(revokedRows[0].querySelectorAll('.sc-badge')).pop().className), revokedRows.map((r) => r.textContent).join(' / '));
  check('...the revoking names the device; an unnamed desktop shows its short reference', !!rowOf(/Device revokedalex Home desktop/) && !!rowOf(/Server ticketsam device c05d2e8f/) && !!rowOf(/Server ticketsam device 71b9e4a0from 198\.51\.100\.20New device/), rows().map((r) => r.textContent).join(' / '));
  check('...the older lines keep their words and get no mark', /3x/.test(rowOf(/Server ticketalex tokenfrom/).textContent) && !/New|Revoked/.test(rowOf(/Server ticketalex tokenfrom/).textContent) && !/New|Revoked/.test(rowOf(/Desktop profile linkedalex alexs desktop/).textContent));
  unmount();
  globalThis.fetch = window.fetch = mainFetch;
  mount({});
  await settle(200);
  choose(byTestId('audit-filter-category'), 'routine');
  click(Array.from(byTestId('audit-group-by').querySelectorAll('button')).find((b) => b.textContent === 'Whole period'));
  await settle();

  // ---- refresh, errors ----
  const n = calls.length;
  click(Array.from(doc.querySelectorAll('button')).find((b) => b.textContent.trim() === 'Refresh'));
  await settle();
  check('Refresh asks again with the same filters', calls.length === n + 1 && last().view === 'groups' && last().category === 'routine' && last().by === 'period');
  broken = { status: 403, error: 'Administrators only' };
  click(Array.from(doc.querySelectorAll('button')).find((b) => b.textContent.trim() === 'Refresh'));
  await settle();
  const alert = doc.querySelector('[data-testid="audit-settings"] [role="alert"]');
  check('a refusal of the server is said (role=alert)', alert && /Administrators only/.test(alert.textContent), alert?.textContent);
  unmount();
  mount({ server: 'console.example' });
  await settle(200);
  check('refused from the start: the error and no rows of anyone', /Administrators only/.test(doc.querySelector('[role="alert"]')?.textContent || '') && rows().length === 0 && /Audit log of console\.example/.test(byTestId('audit-settings').textContent));
  unmount();
} catch (error) {
  check('the scenario ran to the end', false, error.stack || error.message);
} finally {
  try { unmount(); } catch { /* done */ }
  fs.rmSync(WORKDIR, { recursive: true, force: true });
}
console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
