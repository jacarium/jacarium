#!/usr/bin/env node
/**
 * Long names in the Documents sidebar: "Shorten long names in the middle" (Settings > Editor, on by default).
 *   - src/utils/nameShortening.js: the switch (on unless switched off, stored per device, a window event) and
 *     splitName - where a long name is divided: the end with the file extension stays (8 to 10 characters or
 *     so), short names are not split, a dotfile's leading dot is no extension, a name without one keeps its
 *     plain end, an over-long "extension" is not one, a character outside the basic plane is never cut;
 *   - the REAL src/components/common/NameText.jsx in jsdom: on, a long name is a head that is cut and a tail
 *     that never shrinks, the full name in `title` and - once - for a screen reader (the parts are hidden from
 *     it, the whole name is one undrawn text over them); off, exactly the element there always was (one `truncate` element with the name and its `title`);
 *     a change of the switch is followed without a remount; another tooltip (a file's path) and another
 *     element (a div) are kept;
 *   - the REAL Settings > Editor section: the toggle with its label and hint, on by default, switching it
 *     off stores 'false' and the open names follow; it is read back on the next mount.
 * (Settings has no search index: there is nothing to register the toggle in.)
 *
 * Synthetic names only. Run: node tests/name-text.test.mjs
 * Preconditions: npm install; npm install --no-save jsdom (SKIP without it).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire, isBuiltin } from 'node:module';

const here = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(here, '..');
const req = createRequire(path.join(REPO, 'package.json'));
const resolvable = (n) => { try { req.resolve(n); return true; } catch { return false; } };
for (const dep of ['esbuild', 'react', 'react-dom']) { if (!resolvable(dep)) { console.error(`Missing dependency "${dep}". Run: npm install`); process.exit(1); } }
if (!resolvable('jsdom')) { console.log('SKIP: jsdom not installed (npm install --no-save jsdom)'); process.exit(0); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0; let total = 0;
function check(name, cond, detail = '') { total += 1; if (cond) console.log(`PASS: ${name}`); else { failures += 1; console.log(`FAIL: ${name}${detail !== '' ? ` | ${String(detail).slice(0, 500)}` : ''}`); } }
async function waitFor(fn, timeout = 5000) { const t0 = Date.now(); for (;;) { let v; try { v = await fn(); } catch { v = null; } if (v) return v; if (Date.now() - t0 > timeout) return null; await sleep(20); } }

/* ---------- 1. the split ---------- */
console.log('--- 1. splitName ---');
const N = await import(new URL('../src/utils/nameShortening.js', import.meta.url).href);
const parts = (name) => { const { head, tail } = N.splitName(name); return `${head}|${tail}`; };
check('a long file name keeps its end and its extension: "quarterly-report-final-v3.pdf" -> "...l-v3.pdf"', parts('quarterly-report-final-v3.pdf') === 'quarterly-report-fina|l-v3.pdf', parts('quarterly-report-final-v3.pdf'));
check('two versions of one name differ in the part that stays', N.splitName('quarterly-report-final-v2.pdf').tail !== N.splitName('quarterly-report-final-v3.pdf').tail);
check('a longer extension keeps four characters of the name in front of it (".docx" -> 9, ".backup" -> 11 characters)', parts('minutes-of-the-planning-meeting.docx') === 'minutes-of-the-planning-mee|ting.docx' && N.splitName('database-dump-2026-01-01.backup').tail === '1-01.backup', `${parts('minutes-of-the-planning-meeting.docx')} ${N.splitName('database-dump-2026-01-01.backup').tail}`);
check('a name without an extension keeps its last 8 characters', parts('meeting notes from the long week') === 'meeting notes from the l|ong week', parts('meeting notes from the long week'));
check('a dotfile: the leading dot is no extension - the last 8 characters stay', parts('.a-long-dotfile-configuration') === '.a-long-dotfile-confi|guration', parts('.a-long-dotfile-configuration'));
check('a dotfile with an extension keeps the extension', N.splitName('.a-long-dotfile-configuration.yaml').tail === 'tion.yaml', N.splitName('.a-long-dotfile-configuration.yaml').tail);
check('what follows a dot is no extension when it is long or has a space: the plain end stays', N.splitName('release-notes.for-the-whole-team').tail === 'ole-team' && N.splitName('Notes from 12.5 and the days after').tail === 'ys after', `${N.splitName('release-notes.for-the-whole-team').tail} ${N.splitName('Notes from 12.5 and the days after').tail}`);
check('a trailing dot is no extension', N.splitName('a sentence that ends with a dot.').tail === 'h a dot.');
check('short names are not split (the whole name is the head, no tail)', ['Short', 'notes.md', 'README', '.env', '', 'fifteen-chars-x'].every((n) => N.splitName(n).head === n && N.splitName(n).tail === ''));
check('the shortest name that is split leaves 8 characters in front of the part that stays (16 without an extension)', N.splitName('sixteen-chars-xy').tail === 'chars-xy' && N.splitName('sixteen-chars-xy').head === 'sixteen-');
check('head + tail is always the name', ['quarterly-report-final-v3.pdf', '.a-long-dotfile-configuration', 'meeting notes from the long week', 'x'.repeat(300) + '.tar.gz'].every((n) => { const s = N.splitName(n); return s.head + s.tail === n; }));
check('counted in code points: a character outside the basic plane is never cut in two', (() => { const n = 'a-long-name-with-emoji-\u{1F600}\u{1F600}\u{1F600}\u{1F600}\u{1F600}\u{1F600}\u{1F600}\u{1F600}\u{1F600}'; const s = N.splitName(n); return s.head + s.tail === n && Array.from(s.tail).length === 8 && Array.from(s.tail).every((c) => c === '\u{1F600}'); })());
check('not a string: nothing to split', N.splitName(null).head === '' && N.splitName(undefined).tail === '' && N.splitName(12345).head === '12345');

/* ---------- 2 + 3. the component and the Settings toggle, in jsdom ---------- */
const WORKDIR = fs.mkdtempSync(path.join(os.tmpdir(), 'name-text-'));
const ENTRY = path.join(WORKDIR, 'entry.jsx');
fs.writeFileSync(ENTRY, `
import React from 'react';
import { createRoot } from 'react-dom/client';
import NameText from '@worktree/src/components/common/NameText.jsx';
import EditorSettings from '@worktree/src/components/common/modals/settings/EditorSettings.jsx';
let setView = null; let key = 0;
function Host() {
  const [view, set] = React.useState(null); setView = set; if (!view) return null;
  if (view.kind === 'settings') return React.createElement('div', { key: view.key }, React.createElement(EditorSettings), React.createElement('div', { 'data-testid': 'live' }, React.createElement(NameText, { name: 'quarterly-report-final-v3.pdf' })));
  return React.createElement('div', { key: view.key, 'data-testid': 'names' }, view.names.map((n, i) => React.createElement('div', { key: i, className: 'flex items-center gap-2 flex-1 min-w-0', 'data-row': i }, React.createElement(NameText, n))));
}
const whenReady = (fn) => { const go = () => (setView ? fn() : setTimeout(go, 10)); go(); };
window.__harness = {
  names: (names) => whenReady(() => setView({ kind: 'names', names, key: ++key })),
  settings: () => whenReady(() => setView({ kind: 'settings', key: ++key })),
  unmount: () => whenReady(() => setView(null)),
};
createRoot(document.getElementById('root')).render(React.createElement(Host));
`);
const { build } = await import(req.resolve('esbuild'));
const BUNDLE = path.join(WORKDIR, 'bundle.cjs');
await build({
  entryPoints: [ENTRY], bundle: true, outfile: BUNDLE, format: 'cjs', platform: 'node', jsx: 'automatic',
  loader: { '.js': 'jsx', '.jsx': 'jsx', '.mjs': 'jsx', '.css': 'empty', '.svg': 'dataurl', '.png': 'dataurl', '.mp3': 'dataurl', '.wav': 'dataurl', '.woff2': 'dataurl' },
  define: { 'process.env.NODE_ENV': '"development"', 'import.meta.env': '{}' }, resolveExtensions: ['.jsx', '.js', '.mjs', '.json'], nodePaths: [path.join(REPO, 'node_modules')],
  plugins: [{ name: 'alias', setup(b) {
    b.onResolve({ filter: /^@worktree\// }, (a) => ({ path: path.join(REPO, a.path.replace(/^@worktree\//, '')) }));
    b.onResolve({ filter: /^[a-zA-Z][^:]*$|^@[a-zA-Z]/ }, (a) => { if (isBuiltin(a.path)) return { path: a.path, external: true }; try { return { path: req.resolve(a.path) }; } catch { return null; } });
  } }], logLevel: 'warning',
});
const { JSDOM } = await import(req.resolve('jsdom'));
const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'http://localhost/', pretendToBeVisual: true });
const { window } = dom;
const define = (name, value) => { Object.defineProperty(globalThis, name, { value, configurable: true, writable: true }); };
for (const name of ['window', 'document', 'navigator', 'HTMLElement', 'HTMLTextAreaElement', 'HTMLInputElement', 'Element', 'Node', 'Event', 'KeyboardEvent', 'MouseEvent', 'CustomEvent', 'localStorage', 'getComputedStyle']) define(name, name === 'getComputedStyle' ? window.getComputedStyle.bind(window) : window[name]);
define('requestAnimationFrame', (cb) => setTimeout(cb, 0)); define('cancelAnimationFrame', (id) => clearTimeout(id));
class FakeObserver { observe() {} unobserve() {} disconnect() {} }
define('ResizeObserver', FakeObserver); define('IntersectionObserver', FakeObserver); window.ResizeObserver = FakeObserver; window.IntersectionObserver = FakeObserver;
window.matchMedia = window.matchMedia || ((q) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent() { return false; } }));
const origLog = console.log; const origErr = console.error; const origWarn = console.warn;
const quiet = (fn) => (...a) => { const s = String(a[0] ?? ''); if (/^\[|Warning:|act\(|no backend|Failed to/.test(s)) return; fn(...a); };
console.log = quiet(origLog); console.error = quiet(origErr); console.warn = quiet(origWarn);
define('fetch', async () => ({ ok: false, status: 404, json: async () => ({}), text: async () => '' }));
createRequire(import.meta.url)(BUNDLE);
const { document } = window;
const H = window.__harness;
const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));
const has = (el, ...classes) => classes.every((c) => el.classList.contains(c));
// what a screen reader is given for an element: its text without what is aria-hidden
const spoken = (el) => { const copy = el.cloneNode(true); copy.querySelectorAll('[aria-hidden="true"]').forEach((n) => n.remove()); return copy.textContent; };
const shown = (el) => { const copy = el.cloneNode(true); copy.querySelectorAll('[data-name-full]').forEach((n) => n.remove()); return copy.textContent; };

const LONG = 'quarterly-report-final-v3.pdf';
const SPACED = 'meeting notes from the long week';
const NAMES = [
  { name: LONG, className: 'text-sm text-os-text-primary' },
  { name: 'notes.md', className: 'text-sm text-os-text-primary' },
  { name: SPACED, className: 'text-sm font-medium' },
  { name: '.a-long-dotfile-configuration', className: 'text-sm' },
  { name: 'budget-for-the-next-year.xlsx', title: 'finance/2026/budget-for-the-next-year.xlsx', className: 'text-sm' },
  { name: 'A template with a rather long name', as: 'div', className: 'text-sm text-os-text-primary', testId: 'template-name' },
];
const row = (i) => $(`[data-row="${i}"]`).firstElementChild;

console.log('\n--- 2. NameText, the setting on (the default) ---');
window.localStorage.clear();
check('nothing stored: the setting is on', N.isNameMiddleEnabled() === true);
H.names(NAMES);
await waitFor(() => $('[data-testid="names"]'));
{
  const el = row(0);
  const [sr, head, tail] = el.children;
  check('a long name is one element in three parts: the full name (not drawn), a head and a tail', el.tagName === 'SPAN' && el.children.length === 3 && el.getAttribute('data-name-shortened') === 'middle', el.outerHTML);
  check('the head is cut when the row is narrow (min-w-0, truncate, shrinks before anything else); the tail never shrinks (shrink-0) and keeps the end with the extension', has(head, 'min-w-0', 'truncate', 'shrink-[999]') && head.textContent === 'quarterly-report-fina' && has(tail, 'shrink-0') && !has(tail, 'truncate') && tail.textContent === 'l-v3.pdf', el.outerHTML);
  check('what is shown is the name, head then tail', shown(el) === LONG, shown(el));
  check('the element never widens its row: a flex box that may shrink and clips (flex min-w-0 overflow-hidden), no horizontal scrolling, not content-sized', has(el, 'flex', 'min-w-0', 'overflow-hidden') && !Array.from(el.classList).some((c) => c.startsWith('overflow-x-') || ['w-max', 'min-w-max', 'w-fit', 'inline-flex', 'whitespace-nowrap'].includes(c)), el.className);
  check('the caller\'s text classes are kept', has(el, 'text-sm', 'text-os-text-primary'));
  check('the full name is the tooltip', el.getAttribute('title') === LONG);
  check('a screen reader gets the full name once, in one piece: the two parts are aria-hidden, the whole name is one text that is not hidden from it', spoken(el) === LONG && head.getAttribute('aria-hidden') === 'true' && tail.getAttribute('aria-hidden') === 'true' && sr.hasAttribute('data-name-full') && sr.textContent === LONG && !sr.hasAttribute('aria-hidden') && !sr.hasAttribute('hidden') && !has(sr, 'hidden') && !has(sr, 'invisible'), el.outerHTML);
  check('that text is laid over the name without being drawn (absolute inset-0, opacity-0, clipped, one line, not selectable): a click on the name or a search for its text lands where the name is shown', has(sr, 'absolute', 'inset-0', 'opacity-0', 'overflow-hidden', 'whitespace-nowrap', 'select-none') && has(el, 'relative'), sr.className);
  check('the resize handle can read what is cut: the element is marked data-fit-name, the head data-fit-part', el.hasAttribute('data-fit-name') && head.hasAttribute('data-fit-part') && !tail.hasAttribute('data-fit-part'));
}
{
  const el = row(1);
  check('a short name is untouched: one truncate element with the name and its tooltip, no parts', el.children.length === 0 && el.textContent === 'notes.md' && has(el, 'truncate', 'text-sm') && el.getAttribute('title') === 'notes.md' && !el.hasAttribute('data-name-shortened') && !has(el, 'flex'), el.outerHTML);
}
{
  const el = row(2);
  const [, head, tail] = el.children;
  check('a name without an extension keeps its last 8 characters; a space at the cut is kept (drawn as a no-break space)', tail.textContent === 'ong week' && head.textContent === 'meeting notes from the l' && shown(el) === SPACED && spoken(el) === SPACED && el.getAttribute('title') === SPACED, el.outerHTML);
  const BEFORE = 'a-name-with-a-space-x 12345678';   // the space is the head's last character
  const AFTER = 'a-name-with-a-space-xy 1234567';    // the space is the tail's first character
  H.names([{ name: BEFORE }, { name: AFTER }]);
  await waitFor(() => row(1) && row(1).getAttribute('title') === AFTER);
  check('a space right at the cut is not lost at the edge of its part: it is drawn as a no-break space (head\'s end, tail\'s start)', row(0).children[1].textContent === 'a-name-with-a-space-x\u00A0' && row(0).children[2].textContent === '12345678' && row(1).children[2].textContent === '\u00A01234567', row(0).outerHTML + row(1).outerHTML);
  check('...while the spoken name and the tooltip have the plain space', spoken(row(0)) === BEFORE && spoken(row(1)) === AFTER && row(0).getAttribute('title') === BEFORE && row(1).getAttribute('title') === AFTER);
  H.names(NAMES);
  await waitFor(() => row(5));
}
{
  const el = row(3);
  check('a dotfile: the leading dot is no extension - the end of the name stays', el.children[2].textContent === 'guration' && spoken(el) === '.a-long-dotfile-configuration' && el.getAttribute('title') === '.a-long-dotfile-configuration', el.outerHTML);
}
{
  const el = row(4);
  check('another tooltip (a file\'s path) is kept; the spoken name is the name', el.getAttribute('title') === 'finance/2026/budget-for-the-next-year.xlsx' && spoken(el) === 'budget-for-the-next-year.xlsx' && el.children[2].textContent === 'year.xlsx', el.outerHTML);
}
{
  const el = row(5);
  check('another element (a div) and a test id are kept', el.tagName === 'DIV' && el.getAttribute('data-testid') === 'template-name' && el.getAttribute('title') === 'A template with a rather long name' && spoken(el) === 'A template with a rather long name');
}

console.log('\n--- 2b. NameText, the setting off ---');
N.setNameMiddleEnabled(false);
await waitFor(() => row(0) && row(0).children.length === 0);
check('switched off, the open names follow at once (no remount)', row(0).children.length === 0);
check('off: stored as \'false\' on this device', window.localStorage.getItem(N.NAME_MIDDLE_SETTING) === 'false' && N.isNameMiddleEnabled() === false);
{
  // what the rows rendered before NameText: <span title={name} className="text-sm truncate ...">{name}</span>
  const el = row(0);
  check('off: exactly the element there always was - one span, the name as its only text, `truncate`, the tooltip; no parts, no second text, nothing aria-hidden', el.tagName === 'SPAN' && el.childNodes.length === 1 && el.firstChild.nodeType === 3 && el.textContent === LONG && has(el, 'truncate', 'text-sm', 'text-os-text-primary') && !has(el, 'flex') && el.getAttribute('title') === LONG && !el.querySelector('[aria-hidden], [data-name-full]') && !el.hasAttribute('aria-label') && !el.hasAttribute('data-name-shortened'), el.outerHTML);
  check('off: the classes are the caller\'s and `truncate`, nothing else', Array.from(el.classList).sort().join(' ') === 'text-os-text-primary text-sm truncate', el.className);
  check('off: every name is one truncate element with its tooltip (the path for a file, a div for a template)', NAMES.every((n, i) => { const e = row(i); return e.children.length === 0 && e.textContent === n.name && has(e, 'truncate') && e.getAttribute('title') === (n.title || n.name) && e.tagName === (n.as === 'div' ? 'DIV' : 'SPAN'); }));
  check('off: the resize handle still finds the name (data-fit-name on the element itself)', el.hasAttribute('data-fit-name'));
}
N.setNameMiddleEnabled(true);
await waitFor(() => row(0) && row(0).children.length === 3);
check('switched on again: the long names are in parts again, \'true\' stored', row(0).children.length === 3 && window.localStorage.getItem(N.NAME_MIDDLE_SETTING) === 'true');
H.unmount(); await sleep(30);

console.log('\n--- 3. Settings > Editor ---');
window.localStorage.clear();
H.settings();
const toggle = await waitFor(() => $('[data-testid="editor-name-middle-toggle"]'));
const isOn = (el) => (el.getAttribute('aria-checked') ?? String(el.checked)) === 'true';
const section = $('[data-testid="editor-section"]');
check('the Editor section has the toggle "Shorten long names in the middle" with its one-line hint', !!toggle && section.contains(toggle) && section.textContent.includes('Shorten long names in the middle') && section.textContent.includes('Keeps the end of the name and the file extension visible.'), section?.textContent.slice(0, 300));
check('it is on by default (nothing stored)', !!toggle && isOn(toggle) && window.localStorage.getItem(N.NAME_MIDDLE_SETTING) === null, toggle?.outerHTML);
check('...and the names are shortened in the middle', $('[data-testid="live"]').firstElementChild.children.length === 3);
toggle.click();
await waitFor(() => !isOn($('[data-testid="editor-name-middle-toggle"]')));
check('switching it off: the toggle is off, \'false\' is stored, an open name is cut at its end again', !isOn($('[data-testid="editor-name-middle-toggle"]')) && window.localStorage.getItem(N.NAME_MIDDLE_SETTING) === 'false' && $('[data-testid="live"]').firstElementChild.children.length === 0, $('[data-testid="live"]').innerHTML);
H.unmount(); await sleep(30);
H.settings();
await waitFor(() => $('[data-testid="editor-name-middle-toggle"]'));
check('it persists: Settings opened again shows it off, the names stay cut at the end', !isOn($('[data-testid="editor-name-middle-toggle"]')) && $('[data-testid="live"]').firstElementChild.children.length === 0);
$('[data-testid="editor-name-middle-toggle"]').click();
await waitFor(() => isOn($('[data-testid="editor-name-middle-toggle"]')));
check('switching it on again stores \'true\' and the names follow', window.localStorage.getItem(N.NAME_MIDDLE_SETTING) === 'true' && $('[data-testid="live"]').firstElementChild.children.length === 3);
const settingsDir = path.join(REPO, 'src', 'components', 'common', 'modals', 'settings');
check('Settings has no search index to register the toggle in (when one is added, this toggle belongs in it)', !fs.readdirSync(settingsDir).some((f) => /search/i.test(f)) && !/placeholder="[^"]*[Ss]earch settings/.test(fs.readdirSync(settingsDir).filter((f) => f.endsWith('.jsx')).map((f) => fs.readFileSync(path.join(settingsDir, f), 'utf8')).join('\n')));
void $$;

console.log(`\n${total - failures}/${total} checks passed`);
fs.rmSync(WORKDIR, { recursive: true, force: true });
process.exit(failures ? 1 : 0);
