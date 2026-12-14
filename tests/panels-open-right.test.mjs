#!/usr/bin/env node
/**
 * "Open on the right" for the rail's panels (AI Chat, Quick Notes, Team
 * Chat) - the parts that run in jsdom:
 *   - the REAL CompactSidebar: right-clicking one of the three rail icons
 *     opens the rail's own context menu with "Open on the right" (PanelRight
 *     icon); clicking it sends the panel's toggle event with
 *     { side: 'right', open: true }; once the panel reports itself on the
 *     right - open or closed, the side is remembered - the item reads "Move
 *     to the left" and sends side 'left'; Quiz and the page icons offer no
 *     such item;
 *   - the REAL ResizableSidebar: side 'right' puts the column after the page
 *     (flex order-last), the handle on its left edge, and keeps its width
 *     under `<storageKey>Right`; moving sides swaps the stored widths; a drag
 *     never pushes the page (the row's flex-1 sibling) under 480 px, and a
 *     column that opens into too little room gives the difference back;
 *   - the wide sidebars: the Documents sidebar and the panels pass a 480 px
 *     floor and a 900 px guard - a stored width above the former caps (400 /
 *     500 / 600) is restored, a width too wide for the window is shown
 *     narrower (on opening and on a window resize) while the stored width
 *     stays, the floor holds for the editor pane beside a split or a side
 *     preview, and with a panel open beside the Documents sidebar the two
 *     share the room: the editor keeps 480 px, the Documents sidebar gives
 *     way first;
 *   - the resize handle of every ResizableSidebar: a separator (vertical, its
 *     value the width, "Resize sidebar", in the tab order, a focus ring);
 *     the arrows resize in 16 px steps, Home / End go to the ends, within
 *     the limits of a drag; a double-click or Enter fits the widest visible
 *     name (the elements marked data-fit-name), again returns to the width
 *     before; a panel has no names: there it does nothing;
 *   - the registry: three unassigned renderer actions in the Panels group
 *     ("Open AI Chat" etc., a rail click as a key), an override stored under
 *     the former panel.*Right ids migrated, the main-process twin in sync,
 *     and JQLBuilder registers them as plain toggles.
 * The layout in the real window (one panel right, left + right together,
 * moving rather than duplicating, the phone) is tests/panels-open-right-live.test.mjs.
 *
 * Run: node tests/panels-open-right.test.mjs
 * Preconditions: npm install; npm install --no-save jsdom (SKIP without it).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire, isBuiltin } from 'node:module';
import { spawnSync } from 'node:child_process';

const here = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(here, '..');
const req = createRequire(path.join(REPO, 'package.json'));
const resolvable = (n) => { try { req.resolve(n); return true; } catch { return false; } };
for (const dep of ['esbuild', 'react', 'react-dom']) { if (!resolvable(dep)) { console.error(`Missing dependency "${dep}". Run: npm install`); process.exit(1); } }
if (!resolvable('jsdom')) { console.log('SKIP: jsdom not installed (npm install --no-save jsdom)'); process.exit(0); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0; let total = 0;
function check(name, cond, detail = '') { total += 1; if (cond) console.log(`PASS: ${name}`); else { failures += 1; console.log(`FAIL: ${name}${detail ? ` | ${String(detail).slice(0, 500)}` : ''}`); } }
async function waitFor(fn, timeout = 5000) { const t0 = Date.now(); for (;;) { let v; try { v = await fn(); } catch { v = null; } if (v) return v; if (Date.now() - t0 > timeout) return null; await sleep(20); } }

const WORKDIR = fs.mkdtempSync(path.join(os.tmpdir(), 'panels-open-right-'));
const ENTRY = path.join(WORKDIR, 'entry.jsx');
fs.writeFileSync(ENTRY, `
import React from 'react';
import { createRoot } from 'react-dom/client';
import CompactSidebar from '@worktree/src/components/CompactSidebar.jsx';
import ResizableSidebar from '@worktree/src/components/ResizableSidebar.jsx';
import { NotificationProvider } from '@worktree/src/contexts/NotificationContext.jsx';
import { ChatProvider } from '@worktree/src/contexts/ChatContext.jsx';
import { ThemeProvider } from '@worktree/src/contexts/ThemeContext.jsx';
import { MobileProvider } from '@worktree/src/contexts/MobileContext.jsx';
let setView = null; let key = 0;
const api = {};
// the rail, or a flex row [column | page] with the real ResizableSidebar
function Host() {
  const [view, set] = React.useState(null); setView = set; if (!view) return null;
  if (view.kind === 'rail') return React.createElement(CompactSidebar, { key: view.key, currentPage: 'documents', onPageChange: () => {} });
  // the Documents page inside the app's canvas, a panel beside it: [ main [ docs sidebar | shell [ pane | pane ] ] | panel ]
  if (view.kind === 'docs') return React.createElement('div', { className: 'flex h-screen', 'data-testid': 'app-row', key: view.key },
    view.notes ? React.createElement(ResizableSidebar, { key: 'notes', side: 'left', storageKey: 'test-notes-width', defaultWidth: 400, minWidth: 300, maxWidth: 900, canvasMinWidth: 480, zenPanelId: 'draft', testId: 'notes' }, React.createElement('div', null, 'notes')) : null,
    React.createElement('div', { key: 'main', className: 'flex-1 flex', 'data-testid': 'main' },
      React.createElement('div', { className: 'flex h-full', 'data-testid': 'docs-row' },
        React.createElement(ResizableSidebar, { storageKey: 'test-docs-width', defaultWidth: 250, minWidth: 200, maxWidth: 900, canvasMinWidth: 480, testId: 'docs' }, React.createElement('div', null, ['a', 'b', 'c'].map((n) => React.createElement('span', { key: n, 'data-fit-name': '', 'data-testid': 'name-' + n }, 'name ' + n)))),
        React.createElement('div', { className: 'flex-1 flex', 'data-testid': 'shell' },
          React.createElement('div', { 'data-testid': 'pane-left', 'data-canvas-pane': '' }, 'editor'),
          view.split ? React.createElement('div', { 'data-testid': 'pane-right', 'data-canvas-pane': view.split === 'editors' ? '' : undefined }, view.split) : null))),
    view.panel ? React.createElement(ResizableSidebar, { key: 'panel', side: 'right', storageKey: 'test-ai-width', defaultWidth: 450, minWidth: 350, maxWidth: 900, canvasMinWidth: 480, zenPanelId: 'aiChat', testId: 'panel' }, React.createElement('div', null, 'panel')) : null);
  return React.createElement('div', { className: 'flex h-screen', 'data-testid': 'row' },
    React.createElement(ResizableSidebar, { key: view.key, side: view.side, storageKey: 'test-panel-width', defaultWidth: 300, minWidth: 200, maxWidth: 600, canvasMinWidth: 480, testId: 'col' }, React.createElement('div', null, 'panel')),
    React.createElement('div', { className: 'flex-1', 'data-testid': 'page' }, 'page'));
}
const whenReady = (fn) => { const go = () => (setView ? fn() : setTimeout(go, 10)); go(); };
api.mountRail = () => whenReady(() => setView({ kind: 'rail', key: ++key }));
api.mountColumn = (side, remount = false) => whenReady(() => setView((v) => ({ kind: 'column', side, key: remount || !v || v.kind !== 'column' ? ++key : v.key })));
api.mountDocs = (opts = {}, remount = false) => whenReady(() => setView((v) => ({ kind: 'docs', ...opts, key: remount || !v || v.kind !== 'docs' ? ++key : v.key })));
api.unmount = () => whenReady(() => setView(null));
window.__harness = api;
createRoot(document.getElementById('root')).render(React.createElement(MobileProvider, null, React.createElement(NotificationProvider, null, React.createElement(ChatProvider, null, React.createElement(ThemeProvider, null, React.createElement(Host))))));
`);
const { build } = await import(req.resolve('esbuild'));
const BUNDLE = path.join(WORKDIR, 'bundle.cjs');
await build({
  entryPoints: [ENTRY], bundle: true, outfile: BUNDLE, format: 'cjs', platform: 'node', jsx: 'automatic',
  loader: { '.js': 'jsx', '.jsx': 'jsx', '.mjs': 'jsx', '.css': 'empty', '.svg': 'dataurl', '.png': 'dataurl', '.mp3': 'dataurl', '.wav': 'dataurl' },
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
window.HTMLElement.prototype.scrollIntoView = function () {};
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
const rightClick = (el) => el.dispatchEvent(new window.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 30, clientY: 300 }));
const click = (el) => el.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));

/* ---------- 1. the rail's menu ---------- */
console.log('\n--- 1. the rail menu ---');
H.mountRail();
await waitFor(() => $('[data-testid="rail-ai-chat"]'));
const events = [];
for (const name of ['toggleAIChatSidebar', 'toggleDraftSidebar', 'toggleChatSidebar']) window.addEventListener(name, (e) => events.push({ name, detail: e.detail }));
const PANELS = [
  ['rail-ai-chat', 'toggleAIChatSidebar', 'aiChatSidebarStateChange'],
  ['rail-quick-notes', 'toggleDraftSidebar', 'draftSidebarStateChange'],
  ['rail-team-chat', 'toggleChatSidebar', 'chatSidebarStateChange'],
];
for (const [testId, toggleEvent, stateEvent] of PANELS) {
  rightClick($(`[data-testid="${testId}"]`));
  const menu = await waitFor(() => $('[data-testid="rail-panel-menu"]'));
  const item = menu && menu.querySelector('[data-testid="rail-panel-side"]');
  check(`${testId}: right-click opens the rail menu with "Open on the right" and the PanelRight icon`, !!item && item.textContent.trim() === 'Open on the right' && !!item.querySelector('svg.lucide-panel-right'), menu?.textContent);
  events.length = 0;
  click(item);
  await sleep(20);
  check(`${testId}: the item sends ${toggleEvent} with { side: 'right', open: true } and the menu closes`, events.length === 1 && events[0].name === toggleEvent && events[0].detail?.side === 'right' && events[0].detail?.open === true && !$('[data-testid="rail-panel-menu"]'), JSON.stringify(events));
  // the panel reports itself open on the right -> the item flips
  window.dispatchEvent(new window.CustomEvent(stateEvent, { detail: { isOpen: true, side: 'right' } }));
  await sleep(20);
  rightClick($(`[data-testid="${testId}"]`));
  await waitFor(() => $('[data-testid="rail-panel-side"]'));
  check(`${testId}: open on the right, the item reads "Move to the left" and sends side 'left'`, $('[data-testid="rail-panel-side"]').textContent.trim() === 'Move to the left' && (events.length = 0, click($('[data-testid="rail-panel-side"]')), events[0]?.detail?.side === 'left'), JSON.stringify(events));
  window.dispatchEvent(new window.CustomEvent(stateEvent, { detail: { isOpen: false, side: 'right' } }));
  await sleep(20);
  rightClick($(`[data-testid="${testId}"]`));
  await waitFor(() => $('[data-testid="rail-panel-side"]'));
  check(`${testId}: closed while remembered on the right, the item still reads "Move to the left" (a click would reopen it there)`, $('[data-testid="rail-panel-side"]').textContent.trim() === 'Move to the left');
  window.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); document.body.click(); await sleep(20);
  window.dispatchEvent(new window.CustomEvent(stateEvent, { detail: { isOpen: false, side: 'left' } }));
  await sleep(20);
  rightClick($(`[data-testid="${testId}"]`));
  await waitFor(() => $('[data-testid="rail-panel-side"]'));
  check(`${testId}: remembered on the left again, the item is back to "Open on the right"`, $('[data-testid="rail-panel-side"]').textContent.trim() === 'Open on the right');
  window.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); document.body.click(); await sleep(20);
}
check('the rail still has one menu type per icon: the Quiz icon offers no side item', !$$('button').some((b) => (b.getAttribute('title') || '') === 'Quiz' && b.getAttribute('data-testid')));
H.unmount();

/* ---------- 2. the column ---------- */
console.log('\n--- 2. ResizableSidebar on either side ---');
window.localStorage.clear();
await sleep(30);
H.mountColumn('left');
await waitFor(() => $('[data-testid="col"]'));
const col = () => $('[data-testid="col"]');
const handle = () => col().querySelector('.cursor-col-resize');
const chromeScale = () => parseFloat(document.documentElement.style.getPropertyValue('--ra-chrome-scale')) || 1;
const stored = () => Number(col().getAttribute('data-width'));
// jsdom lays nothing out: the column's rect follows its inline width, `calc(<stored>px * var(--ra-chrome-scale, 1))`
const measure = () => { const el = col(); if (!el.__measured) { el.__measured = true; el.getBoundingClientRect = () => { const m = /calc\(([0-9.]+)px \* var\(--ra-chrome-scale, 1\)\)/.exec(el.style.width); const w = m ? Number(m[1]) * chromeScale() : 0; return { x: 0, y: 0, left: 0, top: 0, width: w, height: 0, right: w, bottom: 0 }; }; } return el.getBoundingClientRect().width; };
const rendered = () => measure();
const near = (a, b, tol = 0.01) => Math.abs(a - b) <= tol;
check('on the left: no order-last, the handle on the right edge, the width stored under the plain key', !col().classList.contains('order-last') && handle().className.includes('right-0') && col().getAttribute('data-side') === 'left' && window.localStorage.getItem('test-panel-width') === '300', col().className);
// a layout for the clamp: the row is 1200 wide, the column 300, the page the rest
const setLayout = (pageWidth) => { Object.defineProperty($('[data-testid="page"]'), 'clientWidth', { get: () => pageWidth, configurable: true }); };
setLayout(900);
// (the move/up listeners are attached by an effect after the mousedown render)
const drag = async (fromX, toX) => {
  handle().dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true, clientX: fromX }));
  await sleep(30);
  document.dispatchEvent(new window.MouseEvent('mousemove', { bubbles: true, clientX: toX }));
  await sleep(30);
  document.dispatchEvent(new window.MouseEvent('mouseup', { bubbles: true }));
  await sleep(30);
};
await drag(300, 400); await sleep(20);
check('a drag resizes it (300 -> 400) and stores the width; the rendered width follows (scale 1)', stored() === 400 && rendered() === 400 && window.localStorage.getItem('test-panel-width') === '400', `${stored()} ${rendered()}`);
setLayout(500); // the page has 500 px left: only 20 px of growth keep it at 480
await drag(400, 900); await sleep(20);
check('a drag never pushes the page under 480 px (500 px of page -> 20 px of growth, not 500)', stored() === 420 && rendered() === 420, `${stored()} ${rendered()}`);
// move to the right: its own width, the handle on the left edge, after the page
window.localStorage.setItem('test-panel-widthRight', '350');
setLayout(900);
H.mountColumn('right'); await sleep(30);
check('moved to the right (same instance): order-last, the handle on the left edge, the right-side width (350) in force', col().classList.contains('order-last') && handle().className.includes('left-0') && col().getAttribute('data-side') === 'right' && stored() === 350 && rendered() === 350, `${col().className} ${col().style.width}`);
await drag(0, -50); await sleep(20);
check('on the right the handle drags the other way (leftwards grows) and stores under <key>Right, the left width untouched', stored() === 400 && rendered() === 400 && window.localStorage.getItem('test-panel-widthRight') === '400' && window.localStorage.getItem('test-panel-width') === '420', `${col().style.width} ${window.localStorage.getItem('test-panel-widthRight')}`);
H.mountColumn('left'); await sleep(30);
check('back on the left: the left width (420) again', stored() === 420 && rendered() === 420 && !col().classList.contains('order-last'));
// opening into too little room
window.localStorage.setItem('test-panel-width', '600');
H.unmount(); await sleep(30);
H.mountColumn('left', true); await waitFor(() => $('[data-testid="col"]'));
check('a column that opens into too little room gives the page its 480 px back (no measurable page here: untouched)', stored() === 600 && rendered() === 600);
// ---- the interface scaled (Settings > Accessibility, "Scale the interface too": --ra-chrome-scale 1.5 on <html>): the
//      stored width stays unscaled px, the column renders at stored x 1.5, the handle tracks the pointer, the page's
//      480 px floor holds on rendered px
document.documentElement.style.setProperty('--ra-chrome-scale', '1.5');
window.localStorage.setItem('test-panel-width', '300'); window.localStorage.setItem('test-panel-widthRight', '350');
H.unmount(); await sleep(30);
H.mountColumn('left', true); await waitFor(() => $('[data-testid="col"]'));
check('at 1.5: a stored 300 renders at 450', stored() === 300 && rendered() === 450, `${stored()} ${rendered()}`);
setLayout(900);
await drag(450, 600); await sleep(20);   // the pointer moves 150 rendered px
check('at 1.5: a drag of 150 pointer px grows the stored width by 100 (300 -> 400) and the rendered width by 150 (450 -> 600): the handle tracks the pointer', near(stored(), 400) && near(rendered(), 600) && near(Number(window.localStorage.getItem('test-panel-width')), 400), `${stored()} ${rendered()}`);
setLayout(500);   // 500 rendered px of page: 20 rendered px of growth keep it at 480
await drag(600, 1200); await sleep(20);
check('at 1.5: the page keeps its 480 px on rendered px (20 rendered px of growth = 13.33 stored)', near(stored(), 400 + 20 / 1.5, 0.05) && near(rendered(), 620, 0.05), `${stored()} ${rendered()}`);
setLayout(900);
H.mountColumn('right'); await sleep(30);
check('at 1.5, on the right: the right width (350) renders at 525', stored() === 350 && rendered() === 525, `${stored()} ${rendered()}`);
await drag(0, -75); await sleep(20);
check('at 1.5, on the right: 75 pointer px leftwards grow the stored width by 50 (350 -> 400), rendered 600', near(stored(), 400) && near(rendered(), 600), `${stored()} ${rendered()}`);
document.documentElement.style.removeProperty('--ra-chrome-scale');
check('back at scale 1 the same stored width renders unscaled (400)', near(rendered(), 400), `${rendered()}`);
const src = (f) => fs.readFileSync(path.join(REPO, f), 'utf8');
check('the panels pass canvasMinWidth 480 and a 900 px guard as maxWidth; ResizableSidebar defaults to no floor', ['AIChatSidebar', 'DraftSidebar', 'ChatSidebar'].every((f) => /maxWidth=\{900\}[^\n]*\n(?:[^\n]*\n){1,6}?\s*canvasMinWidth=\{480\}/.test(src(`src/components/common/${f}.jsx`))) && /canvasMinWidth = null/.test(src('src/components/ResizableSidebar.jsx')));
check('the Documents sidebar passes the floor too (canvasMinWidth 480, maxWidth 900, the same storage key), and marks its editor panes - not a pane showing a side preview - for it', /minWidth=\{200\}\s*maxWidth=\{900\}\s*canvasMinWidth=\{480\}[^\n]*\n\s*storageKey="document-sidebar-width"/.test(src('src/components/DocumentsPage.jsx')) && /data-testid="documents-pane-left"\s*data-canvas-pane=\{leftSidePreview == null \? '' : undefined\}/.test(src('src/components/DocumentsPage.jsx')) && /data-testid="documents-pane-right"\s*data-canvas-pane=\{rightSidePreview == null \? '' : undefined\}/.test(src('src/components/DocumentsPage.jsx')));
H.unmount();

/* ---------- 2b. the wide sidebars: Documents, and a panel beside it ---------- */
console.log('\n--- 2b. the Documents sidebar and a panel share the room ---');
// jsdom lays nothing out: the widths the columns measure follow the window width W and the columns' own data-width
const L = { W: 0, leftShare: 1 };
const widthOf = (id) => Number($(`[data-testid="${id}"]`)?.getAttribute('data-width')) || 0;
Object.defineProperty(window.Element.prototype, 'clientWidth', { configurable: true, get() {
  const id = this.getAttribute && this.getAttribute('data-testid');
  if (!L.W || !id) return 0;
  const shell = L.W - widthOf('panel') - widthOf('notes') - widthOf('docs');
  if (id === 'main') return L.W - widthOf('panel') - widthOf('notes');
  if (id === 'shell') return shell;
  if (id === 'pane-left') return shell * L.leftShare;
  if (id === 'pane-right') return shell * (1 - L.leftShare);
  return 0;
} });
const settle = async () => { for (let i = 0; i < 4; i++) { window.dispatchEvent(new window.Event('resize')); await sleep(20); } };   // (no ResizeObserver here: the window's resize event measures)
const resizeTo = async (W) => { L.W = W; await settle(); };
const editor = () => $('[data-testid="pane-left"]').clientWidth;
const handleOf = (id) => $(`[data-testid="${id}"] > .cursor-col-resize`);
const dragOn = async (id, by) => {
  handleOf(id).dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true, clientX: 500 })); await sleep(30);
  document.dispatchEvent(new window.MouseEvent('mousemove', { bubbles: true, clientX: 500 + by })); await sleep(30);
  document.dispatchEvent(new window.MouseEvent('mouseup', { bubbles: true })); await sleep(30);
  await settle();
};
const ls = (k) => window.localStorage.getItem(k);
window.localStorage.clear();
window.localStorage.setItem('test-docs-width', '700');
L.W = 1400; L.leftShare = 1;
H.mountDocs({}, true); await waitFor(() => $('[data-testid="docs"]')); await settle();
check('Documents: a stored width above the former 400 px cap (700) is restored', widthOf('docs') === 700 && ls('test-docs-width') === '700', `${widthOf('docs')}`);
check('Documents: the column tells the others its floor, its chosen and its least width', $('[data-testid="docs"]').getAttribute('data-canvas-floor') === '480' && $('[data-testid="docs"]').getAttribute('data-chosen-width') === '700' && $('[data-testid="docs"]').getAttribute('data-min-width') === '200');
await resizeTo(1000);
check('Documents: the window shrinks to 1000 - the sidebar is shown at 520 (the editor keeps 480), the stored width stays 700', widthOf('docs') === 520 && editor() === 480 && ls('test-docs-width') === '700', `${widthOf('docs')} ${editor()} ${ls('test-docs-width')}`);
await resizeTo(600);
check('Documents: a window too small for both - the sidebar stops at its minimum (200)', widthOf('docs') === 200 && ls('test-docs-width') === '700', `${widthOf('docs')}`);
await resizeTo(1400);
check('Documents: the window is wide again - the chosen 700 is back', widthOf('docs') === 700, `${widthOf('docs')}`);
H.unmount(); await sleep(30);
L.W = 1000;
H.mountDocs({}, true); await waitFor(() => $('[data-testid="docs"]')); await sleep(40);
check('Documents: opening into a window too small for the stored 700 - shown at 520 at once (no resize needed), 700 kept', widthOf('docs') === 520 && ls('test-docs-width') === '700', `${widthOf('docs')}`);
await resizeTo(1300);
await dragOn('docs', 500);
check('Documents: a drag stops where the editor would be narrower than 480 (1300 wide: 820), and stores that', widthOf('docs') === 820 && editor() === 480 && ls('test-docs-width') === '820', `${widthOf('docs')} ${editor()}`);
await resizeTo(2000);
await dragOn('docs', 500);
check('Documents: with room to spare the 900 px guard stops the drag', widthOf('docs') === 900 && ls('test-docs-width') === '900', `${widthOf('docs')}`);
// a split: two editors side by side - the floor holds for one pane, not for the two together
window.localStorage.setItem('test-docs-width', '250');
H.unmount(); await sleep(30);
L.W = 1400; L.leftShare = 0.5;
H.mountDocs({ split: 'editors' }, true); await waitFor(() => $('[data-testid="pane-right"]')); await settle();
await dragOn('docs', 600);
check('Documents, split in two editors: the drag stops with each editor pane at 480 (sidebar 440), not with the two together at 480', widthOf('docs') === 440 && editor() === 480 && $('[data-testid="pane-right"]').clientWidth === 480, `${widthOf('docs')} ${editor()}`);
// a side preview on the right (40%): the floor is the editor pane's, the preview is not counted
window.localStorage.setItem('test-docs-width', '250');
H.unmount(); await sleep(30);
L.leftShare = 0.6;
H.mountDocs({ split: 'preview' }, true); await waitFor(() => $('[data-testid="pane-right"]')); await settle();
await dragOn('docs', 900);
check('Documents, a side preview beside the editor: the drag stops with the editor pane at 480 (sidebar 600; the preview pane is 320)', near(widthOf('docs'), 600) && near(editor(), 480) && near($('[data-testid="pane-right"]').clientWidth, 320), `${widthOf('docs')} ${editor()}`);
await resizeTo(1200);
check('Documents, a side preview: a smaller window narrows the sidebar until the editor pane has its 480 again', near(widthOf('docs'), 400) && near(editor(), 480), `${widthOf('docs')} ${editor()}`);
// a panel on the right beside the Documents sidebar
window.localStorage.setItem('test-docs-width', '700');
window.localStorage.setItem('test-ai-widthRight', '800');
H.unmount(); await sleep(30);
L.W = 2200; L.leftShare = 1;
H.mountDocs({ panel: true }, true); await waitFor(() => $('[data-testid="panel"]')); await settle();
check('both open, a wide window: the panel\'s stored 800 (above the former 600 cap) and the sidebar\'s 700 are restored', widthOf('panel') === 800 && widthOf('docs') === 700 && editor() === 700, `${widthOf('panel')} ${widthOf('docs')} ${editor()}`);
await resizeTo(1700);
check('both open, the window shrinks to 1700: the Documents sidebar gives way first (420), the panel keeps its 800, the editor has 480', widthOf('panel') === 800 && widthOf('docs') === 420 && editor() === 480, `${widthOf('panel')} ${widthOf('docs')} ${editor()}`);
await resizeTo(1400);
check('both open, 1400: the sidebar is at its minimum (200), now the panel gives way (720); the editor still has 480', widthOf('panel') === 720 && widthOf('docs') === 200 && editor() === 480, `${widthOf('panel')} ${widthOf('docs')} ${editor()}`);
await resizeTo(1000);
check('both open, 1000: both at their minimum (350 and 200) - nothing left to give', widthOf('panel') === 350 && widthOf('docs') === 200, `${widthOf('panel')} ${widthOf('docs')}`);
check('both open: none of this touched the stored widths', ls('test-ai-widthRight') === '800' && ls('test-docs-width') === '700', `${ls('test-ai-widthRight')} ${ls('test-docs-width')}`);
await resizeTo(2200);
check('both open, wide again: 800 and 700 are back', widthOf('panel') === 800 && widthOf('docs') === 700, `${widthOf('panel')} ${widthOf('docs')}`);
// widening one while the other is open
window.localStorage.setItem('test-ai-widthRight', '500');
H.unmount(); await sleep(30);
L.W = 1700;
H.mountDocs({ panel: true }, true); await waitFor(() => $('[data-testid="panel"]')); await settle();
check('both open at 1700 (panel 500, sidebar 700): the editor has 500', widthOf('panel') === 500 && widthOf('docs') === 700 && editor() === 500, `${widthOf('panel')} ${widthOf('docs')} ${editor()}`);
await dragOn('docs', 300);
check('widening the Documents sidebar with the panel open: it stops with the editor at 480 (720), the panel is not pushed', widthOf('docs') === 720 && widthOf('panel') === 500 && editor() === 480, `${widthOf('panel')} ${widthOf('docs')} ${editor()}`);
await dragOn('panel', -200);
check('widening the panel with the Documents sidebar open: the panel grows (700), the sidebar gives way (520), the editor keeps 480', widthOf('panel') === 700 && widthOf('docs') === 520 && editor() === 480, `${widthOf('panel')} ${widthOf('docs')} ${editor()}`);
await dragOn('panel', -900);
check('widening the panel further: it stops at its 900 px guard or where the sidebar is at its minimum - here 900, the sidebar 320, the editor 480', widthOf('panel') === 900 && widthOf('docs') === 320 && editor() === 480, `${widthOf('panel')} ${widthOf('docs')} ${editor()}`);
await resizeTo(1500);
await dragOn('panel', -300);
check('the panel cannot be dragged past what the sidebar can give: 1500 wide, the sidebar at 200, the panel stays at 820, the editor at 480', widthOf('panel') === 820 && widthOf('docs') === 200 && editor() === 480, `${widthOf('panel')} ${widthOf('docs')} ${editor()}`);
// two panels and the Documents sidebar: the one that opened last gives way before the one that was there
window.localStorage.clear();
window.localStorage.setItem('test-docs-width', '300');
window.localStorage.setItem('test-ai-widthRight', '450');
window.localStorage.setItem('test-notes-width', '400');
H.unmount(); await sleep(30);
L.W = 2000;
H.mountDocs({ panel: true }, true); await waitFor(() => $('[data-testid="panel"]')); await settle();
H.mountDocs({ panel: true, notes: true }); await waitFor(() => $('[data-testid="notes"]')); await settle();
check('three columns around the editor, a wide window: each has its width (panel 450, notes 400, sidebar 300)', widthOf('panel') === 450 && widthOf('notes') === 400 && widthOf('docs') === 300 && editor() === 850, `${widthOf('panel')} ${widthOf('notes')} ${widthOf('docs')} ${editor()}`);
check('the columns carry the order they opened in: the panel before the notes (though the notes come first in the row)', Number($('[data-testid="panel"]').getAttribute('data-opened')) < Number($('[data-testid="notes"]').getAttribute('data-opened')) && $('[data-testid="app-row"]').firstElementChild === $('[data-testid="notes"]'));
await resizeTo(1600);
check('1600: the Documents sidebar gives way first (270); both panels keep their widths', widthOf('panel') === 450 && widthOf('notes') === 400 && widthOf('docs') === 270 && editor() === 480, `${widthOf('panel')} ${widthOf('notes')} ${widthOf('docs')} ${editor()}`);
await resizeTo(1480);
check('1480: the sidebar is at 200, now the panel that opened LAST gives way (notes 350); the one that was there keeps 450', widthOf('panel') === 450 && widthOf('notes') === 350 && widthOf('docs') === 200 && editor() === 480, `${widthOf('panel')} ${widthOf('notes')} ${widthOf('docs')} ${editor()}`);
await resizeTo(1400);
check('1400: the notes are at their minimum (300) too, now the first panel gives way (420); the editor still has 480', widthOf('panel') === 420 && widthOf('notes') === 300 && widthOf('docs') === 200 && editor() === 480, `${widthOf('panel')} ${widthOf('notes')} ${widthOf('docs')} ${editor()}`);
await resizeTo(2000);
check('wide again: 450, 400 and 300 are back, the stored widths were never touched', widthOf('panel') === 450 && widthOf('notes') === 400 && widthOf('docs') === 300 && ls('test-ai-widthRight') === '450' && ls('test-notes-width') === '400' && ls('test-docs-width') === '300');
// the other order: the notes first, then the panel
H.unmount(); await sleep(30);
L.W = 2000;
H.mountDocs({ notes: true }, true); await waitFor(() => $('[data-testid="notes"]')); await settle();
H.mountDocs({ notes: true, panel: true }); await waitFor(() => $('[data-testid="panel"]')); await settle();
await resizeTo(1480);
check('opened the other way round (notes, then the panel) it is the panel that gives way first at 1480 (400), the notes keep 400', widthOf('notes') === 400 && widthOf('panel') === 400 && widthOf('docs') === 200 && editor() === 480, `${widthOf('panel')} ${widthOf('notes')} ${widthOf('docs')} ${editor()}`);

/* ---------- 2c. the resize handle: a separator, the keyboard, fit to the names ---------- */
console.log('\n--- 2c. the resize handle ---');
window.localStorage.clear();
window.localStorage.setItem('test-docs-width', '300');
window.localStorage.setItem('test-ai-widthRight', '400');
H.unmount(); await sleep(30);
L.W = 2000; L.leftShare = 1;
H.mountDocs({ panel: true }, true); await waitFor(() => $('[data-testid="panel"]')); await settle();
const sep = (id) => { const h = handleOf(id); return { role: h.getAttribute('role'), orientation: h.getAttribute('aria-orientation'), label: h.getAttribute('aria-label'), now: h.getAttribute('aria-valuenow'), min: h.getAttribute('aria-valuemin'), max: h.getAttribute('aria-valuemax'), tab: h.getAttribute('tabindex') }; };
const key = async (id, k, init = {}) => { const e = new window.KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...init }); handleOf(id).dispatchEvent(e); await sleep(30); await settle(); return e.defaultPrevented; };
check('the handle is a separator: role, vertical, "Resize sidebar", its value the width with the least and the greatest, in the tab order', JSON.stringify(sep('docs')) === JSON.stringify({ role: 'separator', orientation: 'vertical', label: 'Resize sidebar', now: '300', min: '200', max: '900', tab: '0' }), JSON.stringify(sep('docs')));
check('the panel\'s handle is the same separator with its own values', JSON.stringify(sep('panel')) === JSON.stringify({ role: 'separator', orientation: 'vertical', label: 'Resize sidebar', now: '400', min: '350', max: '900', tab: '0' }), JSON.stringify(sep('panel')));
check('it is still found by cursor-col-resize, still a reading-aids control (data-ra-control), and shows the focus ring token when focused by keyboard', handleOf('docs').classList.contains('cursor-col-resize') && handleOf('docs').hasAttribute('data-ra-control') && ['focus-visible:ring-2', 'focus-visible:ring-os-blue/40', 'focus-visible:border-os-blue'].every((c) => handleOf('docs').classList.contains(c)), handleOf('docs').className);
check('ArrowRight on the left sidebar\'s handle: 16 px wider, stored, the value follows, the key is taken', (await key('docs', 'ArrowRight')) === true && widthOf('docs') === 316 && ls('test-docs-width') === '316' && sep('docs').now === '316', `${widthOf('docs')}`);
check('ArrowLeft: 16 px narrower', (await key('docs', 'ArrowLeft')) && widthOf('docs') === 300 && ls('test-docs-width') === '300', `${widthOf('docs')}`);
check('on the right-hand panel the arrows are mirrored: ArrowLeft widens, ArrowRight narrows', (await key('panel', 'ArrowLeft')) && widthOf('panel') === 416 && ls('test-ai-widthRight') === '416' && (await key('panel', 'ArrowRight')) && widthOf('panel') === 400, `${widthOf('panel')}`);
check('Home: the least width (200); ArrowLeft there stays', (await key('docs', 'Home')) && widthOf('docs') === 200 && (await key('docs', 'ArrowLeft')) && widthOf('docs') === 200, `${widthOf('docs')}`);
check('End: the greatest width (the 900 px guard, with room for it)', (await key('docs', 'End')) && widthOf('docs') === 900 && editor() === 700 && sep('docs').now === '900', `${widthOf('docs')} ${editor()}`);
await key('docs', 'Home');
await resizeTo(1500);
check('End in a smaller window stops where the editor keeps 480 (1500 wide, the panel 400: 620), as a drag does', (await key('docs', 'End')) && widthOf('docs') === 620 && editor() === 480 && widthOf('panel') === 400, `${widthOf('docs')} ${editor()}`);
check('...and ArrowRight there adds nothing', (await key('docs', 'ArrowRight')) && widthOf('docs') === 620 && editor() === 480);
check('other keys, and the arrows with a modifier, are left alone', (await key('docs', 'a')) === false && (await key('docs', 'ArrowRight', { ctrlKey: true })) === false && (await key('docs', 'ArrowLeft', { metaKey: true })) === false && (await key('docs', 'Tab')) === false && widthOf('docs') === 620);
// fit to the names: name a is cut by 130 px, name b by 50, name c (scrolled out of the list) by 900
await resizeTo(2000);
window.localStorage.setItem('test-docs-width', '300');
H.unmount(); await sleep(30);
H.mountDocs({ panel: true }, true); await waitFor(() => $('[data-testid="panel"]')); await settle();
const nameWidths = { a: [380, 250], b: [300, 250], c: [1150, 250] };   // [the text, the room it has]
let fitted = false;   // once the column is wide enough nothing is cut
for (const n of ['a', 'b', 'c']) {
  const el = $(`[data-testid="name-${n}"]`);
  Object.defineProperty(el, 'scrollWidth', { get: () => nameWidths[n][0], configurable: true });
  Object.defineProperty(el, 'clientWidth', { get: () => (fitted && n !== 'c' ? nameWidths[n][0] : nameWidths[n][1]), configurable: true });
}
$('[data-testid="docs"]').getBoundingClientRect = () => ({ top: 0, bottom: 500, left: 0, right: 300, width: 300, height: 500, x: 0, y: 0 });
$('[data-testid="name-c"]').getBoundingClientRect = () => ({ top: 600, bottom: 620, left: 0, right: 250, width: 250, height: 20, x: 0, y: 600 });
const dbl = async (id) => { handleOf(id).dispatchEvent(new window.MouseEvent('dblclick', { bubbles: true, cancelable: true })); await sleep(30); await settle(); };
await dbl('docs'); fitted = true;
check('a double-click on the handle fits the widest VISIBLE name: 300 + the 130 px that were cut (+1), not the name scrolled out of view', widthOf('docs') === 431 && ls('test-docs-width') === '431' && sep('docs').now === '431', `${widthOf('docs')}`);
await dbl('docs'); fitted = false;
check('a double-click again returns to the width before (300)', widthOf('docs') === 300 && ls('test-docs-width') === '300', `${widthOf('docs')}`);
check('Enter on the focused handle does the same: fits (431)...', (await key('docs', 'Enter')) === true && widthOf('docs') === 431, `${widthOf('docs')}`);
fitted = true;
check('...and Enter again returns (300)', (await key('docs', 'Enter')) && widthOf('docs') === 300, `${widthOf('docs')}`);
fitted = false;
await key('docs', 'Enter'); fitted = true;
await key('docs', 'ArrowRight');
check('resized after a fit, the width before is forgotten: Enter with every name in full changes nothing (447)', widthOf('docs') === 447 && (await key('docs', 'Enter')) && widthOf('docs') === 447, `${widthOf('docs')}`);
fitted = false;
await key('docs', 'Home');
nameWidths.a = [1200, 150];   // a name far wider than the window has room for
await resizeTo(1300);
await dbl('docs');
check('the fit is held to the same limits as a drag: a very long name widens the column only until the editor has 480 (1300 wide, the panel 400: 420)', widthOf('docs') === 420 && editor() === 480, `${widthOf('docs')} ${editor()}`);
await dbl('docs');
check('...and again returns to the width before (200)', widthOf('docs') === 200, `${widthOf('docs')}`);
const panelBefore = widthOf('panel');
await dbl('panel'); await key('panel', 'Enter');
check('a panel has no names to fit: a double-click or Enter on its handle changes nothing', widthOf('panel') === panelBefore && ls('test-ai-widthRight') === String(panelBefore), `${widthOf('panel')}`);
L.W = 0;
H.unmount();

/* ---------- 3. the registry ---------- */
console.log('\n--- 3. the shortcut registry ---');
const R = await import(new URL('../src/shortcuts/registry.js', import.meta.url).href);
const panels = R.ACTIONS.filter((a) => a.group === 'panels');
check('three Panels actions - Open AI Chat / Quick Notes / Team Chat - unassigned on both platforms, renderer-owned, everywhere', panels.length === 3 && panels.map((a) => a.id).join() === 'panel.aiChat,panel.quickNotes,panel.teamChat' && panels.map((a) => a.label).join() === 'Open AI Chat,Open Quick Notes,Open Team Chat' && panels.every((a) => a.owner === 'renderer' && a.scope === 'global' && R.defaultChord(a, 'mac') === null && R.defaultChord(a, 'other') === null) && R.GROUPS.some((g) => g.id === 'panels' && g.label === 'Panels'), panels.map((a) => a.id).join());
const twin = spawnSync(process.execPath, [path.join(REPO, 'scripts', 'sync-shortcuts-registry.mjs'), '--check'], { encoding: 'utf8' });
check('the main-process twin (electron/shortcuts-registry.cjs) is in sync', twin.status === 0, twin.stdout + twin.stderr);
const jql = fs.readFileSync(path.join(REPO, 'src/components/JQLBuilder.jsx'), 'utf8');
check('JQLBuilder remembers each side per device (useLocalStorage panelSide.*), and the settings scopes / copy sheet never see those keys', /useLocalStorage\('panelSide\.aiChat', 'left'\)/.test(jql) && /useLocalStorage\('panelSide\.draft', 'left'\)/.test(jql) && /useLocalStorage\('panelSide\.chat', 'left'\)/.test(jql) && !/panelSide/.test(fs.readFileSync(path.join(REPO, 'src/services/settingsStore.js'), 'utf8')) && !/panelSide/.test(fs.readFileSync(path.join(REPO, 'src/components/common/modals/settings/fieldCatalog.js'), 'utf8')));
check('an override stored under a former id (panel.aiChatRight) is kept under the new one', (() => { const n = R.normalizeOverrides({ 'panel.aiChatRight': 'Mod+Shift+KeyJ', 'panel.teamChatRight': null }); return n.overrides['panel.aiChat'] === 'Mod+Shift+KeyJ' && n.overrides['panel.teamChat'] === null && n.dropped.length === 0 && !('panel.aiChatRight' in n.overrides); })());
check('JQLBuilder registers the three actions as a plain toggle (the rail click: remembered side, or close) and hosts the panels on their side', /useShortcut\('panel\.aiChat', \(\) => \{ window\.dispatchEvent\(new CustomEvent\('toggleAIChatSidebar'\)\)/.test(jql) && /useShortcut\('panel\.quickNotes', \(\) => \{ window\.dispatchEvent\(new CustomEvent\('toggleDraftSidebar'\)\)/.test(jql) && /useShortcut\('panel\.teamChat', \(\) => \{ window\.dispatchEvent\(new CustomEvent\('toggleChatSidebar'\)\)/.test(jql) && /side=\{isMobile \? 'left' : panelSides\.aiChat\}/.test(jql) && /side=\{isMobile \? 'left' : panelSides\.draft\}/.test(jql) && /side=\{isMobile \? 'left' : panelSides\.chat\}/.test(jql));

console.log(`\n${total - failures}/${total} checks passed`);
fs.rmSync(WORKDIR, { recursive: true, force: true });
process.exit(failures ? 1 : 0);
