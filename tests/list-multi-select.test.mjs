/**
 * Selecting several rows works the same in every list with categories: the
 * Documents sidebar, the Workflows list, the Kanban boards, and the Tasks
 * page's instances and filters.
 *
 * One behaviour, src/hooks/useMultiSelect.js (the rule of a click is
 * src/utils/multiSelect.js, the look src/components/common/sidebar/
 * selectionStyle.js, the checkbox src/components/common/sidebar/
 * RowSelectBox.jsx):
 *   - Cmd / Ctrl-click toggles a row and starts selecting; Shift-click
 *     selects the range from the last toggled row; while selecting a plain
 *     click toggles (and does not open the row);
 *   - a right-click on a selected row opens the SELECTION's menu ("N
 *     selected"); on another row the selection becomes that row and its own
 *     menu shows; without a selection the row's own menu, as ever;
 *   - Esc ends selecting, Cmd / Ctrl+A selects every row, a click on the
 *     list's empty area ends selecting;
 *   - no header button for selecting: the list's menu says "Select
 *     multiple" / "Cancel selection" (the same entry on every page);
 *   - the status bar says "N selected · Esc to cancel" while a list selects
 *     - ONE item (src/components/common/SelectionStatusItem.jsx), told by
 *     the shared hook - and nothing when it ends or the list goes;
 *   - the selection's menu has "Move to Category" as the shared
 *     CategorySubmenu (search, the categories, "Create New") - never a
 *     modal - and it moves every selected item; "Create New" asks for the
 *     name and moves the selection there; "Delete Selected" asks once.
 *
 * Sections:
 *   1. source guards: every list uses the shared hook, style and submenu;
 *   2. Workflows: the real WorkflowList over a host that keeps the selection
 *      as the Workflows page does;
 *   3. Kanban: the real KanbanPage over the in-memory database;
 *   4. Tasks, the instances: the real TaskInstanceList over the database;
 *   5. Tasks, the filters: the real ReportsSidebar over the database;
 *   6. Documents: the real DocumentSidebar still does all of it through the
 *      same hook.
 *
 * Hermetic: synthetic items only, an in-memory IndexedDB, no network (fetch
 * rejects), no clipboard, no real HOME.
 *
 * Run:  node tests/list-multi-select.test.mjs
 * Preconditions (checked at startup):
 *   - repo deps installed:   npm install
 *   - test-only deps:        npm install --no-save jsdom fake-indexeddb
 * Exit code 0 = all checks passed, 1 = failure (details on stdout).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire, isBuiltin } from 'node:module';
import { fileURLToPath } from 'node:url';
import { installEditorSurfaceInJsdom } from './helpers/editor-surface.mjs';
import { viteImports } from './helpers/esbuild-vite-imports.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(here, '..');
const req = createRequire(path.join(REPO, 'package.json'));

function requireResolvable(name, hint) {
  try { req.resolve(name); } catch { console.error(`Missing dependency "${name}". ${hint}`); process.exit(1); }
}
requireResolvable('react', 'Run: npm install');
requireResolvable('react-dom', 'Run: npm install');
requireResolvable('dexie', 'Run: npm install');
requireResolvable('esbuild', 'Run: npm install');
requireResolvable('jsdom', 'Run: npm install --no-save jsdom fake-indexeddb');
requireResolvable('fake-indexeddb', 'Run: npm install --no-save jsdom fake-indexeddb');

const results = [];
function check(name, cond, detail) {
  results.push({ name, pass: !!cond });
  console.log(`${cond ? 'PASS' : 'FAIL'}: ${name}${detail ? ' | ' + detail : ''}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, timeoutMs = 5000, stepMs = 25) {
  const deadline = Date.now() + timeoutMs;
  let last;
  while (Date.now() < deadline) {
    try { last = await fn(); } catch { last = null; }
    if (last) return last;
    await sleep(stepMs);
  }
  return last;
}
const WORKDIR = fs.mkdtempSync(path.join(os.tmpdir(), 'list-multi-select-'));
const src = (...parts) => fs.readFileSync(path.join(REPO, 'src', ...parts), 'utf8');
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

let exitCode = 1;
try {
  // =====================================================================
  // Section 1: source guards
  // =====================================================================
  const lists = {
    DocumentSidebar: src('components', 'features', 'documents', 'DocumentSidebar.jsx'),
    WorkflowList: src('components', 'workflow', 'WorkflowList.jsx'),
    KanbanBoardList: src('components', 'kanban', 'KanbanBoardList.jsx'),
    TaskInstanceList: src('components', 'tasks', 'TaskInstanceList.jsx'),
    ReportsSidebar: src('components', 'tasks', 'ReportsSidebar.jsx'),
  };
  for (const [name, text] of Object.entries(lists)) {
    check(`section 1: ${name} selects through the shared hook (no copy of the click rule)`,
      /import \{[^}]*\buseMultiSelect\b[^}]*\} from '[./]+hooks\/useMultiSelect'/.test(text) && /useMultiSelect\(\{/.test(text) && /multi\.click\(/.test(text) && /multi\.menuFor\(/.test(text)
      && /\{\.\.\.multi\.scopeProps\}/.test(text) && !/multiSelectClick\(/.test(text));
  }
  const rowSrc = src('components', 'workflow', 'WorkflowRow.jsx');
  for (const [name, text] of Object.entries({ ...lists, WorkflowList: rowSrc })) {
    check(`section 1: ${name === 'WorkflowList' ? 'WorkflowRow' : name} paints a selected row with the shared SELECTED_ROW`, /\bSELECTED_ROW\b/.test(text) && !/isSelected\s*\?\s*'bg-os-blue\/10 border-os-blue'/.test(text));
  }
  check('section 1: the row checkbox is one component (ItemList and the workflow rows)',
    /<RowSelectBox\b/.test(src('components', 'common', 'sidebar', 'ItemList.jsx')) && /<RowSelectBox\b/.test(rowSrc) && !/SquareCheckBig/.test(rowSrc));
  check('section 1: the Documents page listens to the keys through the same hook file', /useSelectionKeys\(\{/.test(src('components', 'DocumentsPage.jsx')) && /import \{ useSelectionKeys \} from '\.\.\/hooks\/useMultiSelect'/.test(src('components', 'DocumentsPage.jsx')));
  for (const name of ['TaskInstanceList', 'ReportsSidebar']) {
    check(`section 1: ${name}: the selection's "Move to Category" is the shared CategorySubmenu, "Create New" the shared NameDialog`,
      /<CategorySubmenu\s+label="Move to Category"/.test(lists[name]) && /<NameDialog\b/.test(lists[name]) && /Delete Selected/.test(lists[name]) && /'Cancel selection' : 'Select multiple'/.test(lists[name]));
  }
  // no header button for selecting; the list's menu has the entry (the same words everywhere)
  const menus = {
    DocumentSidebar: lists.DocumentSidebar, TemplateSidebar: src('components', 'features', 'documents', 'TemplateSidebar.jsx'), FilesSidebar: src('components', 'features', 'documents', 'storage', 'FilesSidebar.jsx'),
    WorkflowListMenu: src('components', 'workflow', 'WorkflowListMenu.jsx'), KanbanBoardList: lists.KanbanBoardList, TaskInstanceList: lists.TaskInstanceList, ReportsSidebar: lists.ReportsSidebar,
  };
  for (const [name, text] of Object.entries(menus)) {
    check(`section 1: ${name}: the menu says "Select multiple" / "Cancel selection"`, /'Cancel selection' : 'Select multiple'/.test(text) && /selectMultiple/.test(text));
  }
  for (const [name, text] of Object.entries({ ...lists, TemplateSidebar: menus.TemplateSidebar, FilesSidebar: menus.FilesSidebar })) {
    check(`section 1: ${name} has no header button for selecting (no "Select multiple" title, no CheckSquare toggle)`, !/title=\{[^}]*Select multiple[^}]*\}|title="Select multiple"|Exit selection mode|<CheckSquare\b/.test(text));
  }
  // the status bar's line: one item, told by the shared hook - no page writes its own
  const allSrc = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? allSrc(path.join(dir, e.name)) : /\.(jsx?|mjs)$/.test(e.name) ? [path.join(dir, e.name)] : []));
  const hintFiles = allSrc(path.join(REPO, 'src')).filter((f) => /selected · Esc to cancel`/.test(fs.readFileSync(f, 'utf8'))).map((f) => path.relative(REPO, f).split(path.sep).join('/'));
  const itemSrc = src('components', 'common', 'SelectionStatusItem.jsx');
  check('section 1: "N selected · Esc to cancel" is rendered by ONE component (SelectionStatusItem), in the app\'s status bar, with theme tokens only',
    same(hintFiles, ['src/components/common/SelectionStatusItem.jsx']) && /<SelectionStatusItem \/>/.test(src('components', 'common', 'AppStatusBar.jsx')) && /text-os-text-primary/.test(itemSrc) && !/style=|#[0-9a-fA-F]{3,8}\b/.test(itemSrc), JSON.stringify(hintFiles));
  const hookSrc = src('hooks', 'useMultiSelect.js');
  check('section 1: the shared hook tells the status bar (useSelectionStatus, through useSelectionKeys), so every list with a selection does',
    /export function useSelectionStatus\(scope, count\)/.test(hookSrc) && /setStatusBarSelection\(scope, count\)/.test(hookSrc) && /clearStatusBarSelection\(scope\)/.test(hookSrc)
    && /useSelectionKeys\(\{ scope: keys === true && active \? scope : null, count: selected\.length,/.test(hookSrc) && /count: activeSelection\?\.count/.test(src('components', 'DocumentsPage.jsx'))
    && !/selection=|status-bar-selection/.test(src('components', 'features', 'documents', 'storage', 'StatusBar.jsx') + src('components', 'DocumentsPage.jsx')));
  for (const name of ['WorkflowList', 'KanbanBoardList', 'TaskInstanceList', 'ReportsSidebar']) {
    check(`section 1: ${name} has no status-bar code of its own`, !/StatusBar|statusBarSlot|Esc to cancel/.test(lists[name]));
  }
  check('section 1: no bulk-move modal anywhere', !fs.existsSync(path.join(REPO, 'src', 'components', 'workflow', 'BulkMoveCategoryModal.jsx'))
    && !/BulkMoveCategoryModal|showBulkMoveModal|showMoveCategoryModal/.test(Object.values(lists).join('\n') + src('components', 'KanbanPage.jsx') + src('components', 'WorkflowBuilder.jsx') + src('components', 'DocumentsPage.jsx')));

  // =====================================================================
  // The real components in jsdom
  // =====================================================================
  const ENTRY = path.join(WORKDIR, 'entry.jsx');
  fs.writeFileSync(ENTRY, `
import React from 'react';
import { createRoot } from 'react-dom/client';
import DocumentSidebar from '@worktree/src/components/features/documents/DocumentSidebar.jsx';
import WorkflowList from '@worktree/src/components/workflow/WorkflowList.jsx';
import KanbanPage from '@worktree/src/components/KanbanPage.jsx';
import TaskInstanceList from '@worktree/src/components/tasks/TaskInstanceList.jsx';
import ReportsSidebar from '@worktree/src/components/tasks/ReportsSidebar.jsx';
import SelectionStatusItem from '@worktree/src/components/common/SelectionStatusItem.jsx';
import { NotificationProvider } from '@worktree/src/contexts/NotificationContext.jsx';
import { db } from '@worktree/src/db/database.js';
import { createBoard, getBoards } from '@worktree/src/utils/kanban.js';
import { createInstance, getAllInstances } from '@worktree/src/utils/taskwarriorInstances.js';
import { createCustomReport, getCustomReports } from '@worktree/src/utils/customReports.js';

const api = { db, createBoard, getBoards, createInstance, getAllInstances, createCustomReport, getCustomReports, calls: {} };
const noop = () => {};

// the Workflows page keeps the selection (useWorkflowLibraryActions): this host does the same, and records the actions
function WorkflowsHost({ workflows }) {
  const [sel, setSel] = React.useState({ mode: false, ids: [] });
  const exit = () => setSel({ mode: false, ids: [] });
  api.workflowSelection = sel;
  return React.createElement(WorkflowList, {
    workflows, currentWorkflowId: null, sortBy: 'date', centralServerStatus: null,
    onWorkflowClick: (w) => api.calls.opened.push(w.id), onWorkflowDelete: noop, onWorkflowDuplicate: noop, onWorkflowRename: noop, onCategoryRename: noop,
    onWorkflowCategoryChange: noop, onNewWorkflow: noop, onExportAll: noop, onImport: noop, onExportBase64: noop, onImportBase64: noop, onOpenVariables: noop,
    onWorkflowsChanged: noop, onSortChange: noop,
    selectionMode: sel.mode, selectedWorkflows: sel.ids,
    onToggleSelectionMode: () => setSel((s) => ({ mode: !s.mode, ids: [] })),
    onToggleWorkflowSelection: (id) => setSel((s) => ({ ...s, ids: s.ids.includes(id) ? s.ids.filter((x) => x !== id) : [...s.ids, id] })),
    onSelectionChange: (ids) => setSel({ mode: true, ids }),
    onExitSelection: exit,
    onBulkMove: (category) => { api.calls.moved.push([category, sel.ids]); exit(); },
    onBulkMoveToNew: (query) => api.calls.toNew.push([query, sel.ids]),
    onBulkDelete: () => api.calls.deleted.push(sel.ids),
  });
}

// the Tasks page hands the instances to the list and reloads them when the list says so
function InstancesHost() {
  const [instances, setInstances] = React.useState(null);
  const load = React.useCallback(async () => setInstances(await getAllInstances()), []);
  React.useEffect(() => { load(); }, [load]);
  if (!instances) return null;
  return React.createElement(TaskInstanceList, {
    instances, activeInstance: instances.find((i) => i.isActive) || null, onRefresh: load, onInstanceSetActive: load,
    onInstanceClick: (i) => api.calls.opened.push(i.name), onInstanceCreate: noop, onInstanceUpdate: noop, onInstanceDelete: noop, onSortChange: noop,
  });
}

const VIEWS = {
  sidebar: (props) => React.createElement(DocumentSidebar, props),
  workflows: (props) => React.createElement(WorkflowsHost, props),
  kanban: () => React.createElement(KanbanPage),
  instances: () => React.createElement(InstancesHost),
  filters: (props) => React.createElement(ReportsSidebar, props),
};
let setView = null;
let key = 0;
function Host() {
  const [view, set] = React.useState(null);
  setView = set;
  // (the status bar's own selection item, as AppStatusBar mounts it: always there, whatever the page)
  return React.createElement(React.Fragment, null,
    React.createElement(SelectionStatusItem),
    view ? React.createElement(React.Fragment, { key: view.key }, VIEWS[view.kind](view.props)) : null);
}
api.mount = (kind, props = {}) => { api.calls = { opened: [], moved: [], toNew: [], deleted: [] }; setView({ kind, props, key: ++key }); };
api.unmount = () => setView(null);
api.ready = () => !!setView;
window.__harness = api;
createRoot(document.getElementById('root')).render(React.createElement(NotificationProvider, null, React.createElement(Host)));
`);

  const { build } = await import(req.resolve('esbuild'));
  const BUNDLE = path.join(WORKDIR, 'bundle.cjs');
  await build({
    entryPoints: [ENTRY],
    bundle: true,
    outfile: BUNDLE,
    format: 'cjs',
    platform: 'node',
    jsx: 'automatic',
    loader: { '.woff2': 'dataurl', '.js': 'jsx', '.jsx': 'jsx', '.mjs': 'jsx', '.css': 'empty', '.svg': 'dataurl', '.png': 'dataurl' },
    define: { 'process.env.NODE_ENV': '"development"' },
    resolveExtensions: ['.jsx', '.js', '.mjs', '.json'],
    nodePaths: [path.join(REPO, 'node_modules')],
    plugins: [viteImports({ repo: REPO }), {
      name: 'alias',
      setup(b) {
        b.onResolve({ filter: /^@worktree\// }, (args) => ({ path: path.join(REPO, args.path.replace(/^@worktree\//, '')) }));
        b.onResolve({ filter: /^[a-zA-Z][^:]*$|^@[a-zA-Z]/ }, (args) => {
          if (isBuiltin(args.path)) return { path: args.path, external: true };
          try { return { path: req.resolve(args.path) }; } catch { return null; }
        });
      },
    }],
    logLevel: 'error',
  });

  // ---------- jsdom + fake IndexedDB (same bootstrap as tests/bulk-move-category-submenu.test.mjs) ----------
  await import(req.resolve('fake-indexeddb/auto'));
  const { JSDOM } = await import(req.resolve('jsdom'));
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'http://localhost/', pretendToBeVisual: true });
  const { window } = dom;
  const define = (name, value) => { Object.defineProperty(globalThis, name, { value, configurable: true, writable: true }); };
  for (const name of ['window', 'document', 'navigator', 'HTMLElement', 'HTMLTextAreaElement', 'HTMLInputElement', 'HTMLSelectElement',
    'Element', 'Node', 'Event', 'KeyboardEvent', 'MouseEvent', 'CustomEvent', 'MutationObserver', 'DOMParser', 'localStorage', 'sessionStorage']) {
    define(name, window[name]);
  }
  define('getComputedStyle', window.getComputedStyle.bind(window));
  define('requestAnimationFrame', (cb) => setTimeout(cb, 0));
  define('cancelAnimationFrame', (id) => clearTimeout(id));
  class FakeObserver { observe() {} unobserve() {} disconnect() {} }
  define('ResizeObserver', FakeObserver); define('IntersectionObserver', FakeObserver);
  window.ResizeObserver = FakeObserver; window.IntersectionObserver = FakeObserver;
  window.requestAnimationFrame = (cb) => setTimeout(cb, 0);
  window.cancelAnimationFrame = (id) => clearTimeout(id);
  window.HTMLElement.prototype.scrollIntoView = function () {};
  window.HTMLElement.prototype.scrollTo = function () {};
  window.matchMedia = window.matchMedia || ((q) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent() { return false; } }));
  window.indexedDB = globalThis.indexedDB; window.IDBKeyRange = globalThis.IDBKeyRange;
  // no backend, no network: every request fails fast and harmlessly
  const failingFetch = () => Promise.reject(new Error('no backend in test'));
  define('fetch', failingFetch); window.fetch = failingFetch;
  const origLog = console.log; const origErr = console.error; const origWarn = console.warn;
  const quiet = (fn) => (...a) => { const s = String(a[0] ?? ''); if (/^\[|Warning:|act\(|Dexie|Error|no backend|Failed|WebSocket|socket/i.test(s)) return; fn(...a); };
  console.log = quiet(origLog); console.error = quiet(origErr); console.warn = quiet(origWarn);
  installEditorSurfaceInJsdom(window);

  createRequire(import.meta.url)(BUNDLE);
  const { document } = window;
  const H = window.__harness;
  await waitFor(() => H.ready());

  const setInput = (el, value) => { Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(el, value); el.dispatchEvent(new window.Event('input', { bubbles: true })); };
  const mouse = (el, type, init = {}) => { const ev = new window.MouseEvent(type, { bubbles: true, cancelable: true, clientX: 120, clientY: 80, ...init }); el.dispatchEvent(ev); return ev; };
  const key = (k, init = {}) => document.dispatchEvent(new window.KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...init }));
  const button = (text) => Array.from(document.querySelectorAll('button')).find((b) => b.textContent.trim() === text) || null;
  const entries = (sub) => Array.from(sub?.querySelectorAll('button[role="menuitem"]') || []).map((b) => b.textContent.trim());
  const entry = (sub, text) => Array.from(sub.querySelectorAll('button[role="menuitem"]')).find((b) => b.textContent.trim() === text);
  const dialogs = () => document.querySelectorAll('[role="dialog"], .sc-modal-panel').length;
  const closeMenus = async () => { mouse(document.body, 'mousedown'); await sleep(40); };

  /** The status bar's selection item: its text, the list it speaks of, whether it shows. */
  const hint = () => { const el = document.querySelector('[data-testid="status-bar-selection"]'); return el ? { text: el.textContent.trim(), section: el.getAttribute('data-section'), shown: !el.classList.contains('sr-only'), live: el.getAttribute('aria-live'), role: el.getAttribute('role') } : null; };
  const hintIs = (text, section) => waitFor(() => { const h = hint(); return !!h && h.text === text && h.section === section && h.shown && h.live === 'polite' && h.role === 'status'; }, 2000);
  const hintGone = () => waitFor(() => { const h = hint(); return !!h && h.text === '' && !h.shown && !h.section; }, 2000);

  /** Helpers bound to one list (its data-select-scope). */
  function list(scope) {
    const el = () => document.querySelector(`[data-select-scope="${scope}"]`);
    const rows = () => Array.from(el()?.querySelectorAll('[data-item-id]') || []);
    const row = (title) => rows().find((r) => r.textContent.includes(title)) || null;
    const selected = () => rows().filter((r) => r.getAttribute('data-multi-selected') === 'true').map((r) => r.textContent.trim());
    const selectedIs = (...titles) => waitFor(() => { const now = selected(); return now.length === titles.length && titles.every((t) => now.some((s) => s.includes(t))); }, 2000);
    const click = async (title, init = {}) => { mouse(row(title), 'click', init); await sleep(40); };
    const menu = async (title) => { mouse(row(title), 'contextmenu'); await sleep(60); };
    const count = () => document.querySelector('[data-testid="bulk-menu-count"]')?.textContent.trim() || null;
    const openMove = async () => {
      const moveRow = await waitFor(() => button('Move to Category'));
      if (!moveRow) return null;
      mouse(moveRow.parentElement, 'mouseover', { relatedTarget: document.body });
      return waitFor(() => moveRow.parentElement.querySelector('[role="menu"]'));
    };
    return { el, rows, row, selected, selectedIs, click, menu, count, openMove };
  }

  /**
   * The gestures every list shares. `titles`: four of its rows (in any order); `ownMenu`: an entry only one row's
   * own menu has; `opened()`: what a plain click opened so far (so a selection click is seen not to open).
   */
  async function gestures(page, L, { titles, ownMenu, opened, total, scope, openListMenu }) {
    await waitFor(() => titles.every((t) => L.row(t)));
    check(`${page}: no header button for selecting ("Select multiple" / "Exit selection mode")`, !document.querySelector('[title="Select multiple"], [title="Exit selection mode"]'));
    check(`${page}: not selecting, the status bar says nothing of a selection`, await hintGone(), JSON.stringify(hint()));
    // the list's menu: "Select multiple" starts selecting with nothing selected, "Cancel selection" ends it
    await openListMenu();
    const start = await waitFor(() => button('Select multiple'));
    check(`${page}: the list's menu has "Select multiple"`, !!start && !button('Cancel selection'));
    start?.click();
    check(`${page}: ...it starts selecting: every row gets a checkbox, the status bar says "0 selected · Esc to cancel"`,
      await waitFor(() => L.el().querySelectorAll('[data-testid="row-select"]').length === total) && L.selected().length === 0 && await hintIs('0 selected · Esc to cancel', scope), JSON.stringify(hint()));
    await openListMenu();
    const cancel = await waitFor(() => button('Cancel selection'));
    check(`${page}: while selecting the menu says "Cancel selection"`, !!cancel && !button('Select multiple'));
    cancel?.click();
    check(`${page}: ...it ends selecting, and the status bar's line goes`, await waitFor(() => !L.el().querySelector('[data-testid="row-select"]')) && await hintGone(), JSON.stringify(hint()));
    await closeMenus();
    // (the first four rows in the order the list shows them - by date, by name: each list has its own)
    const [a, b, c, d] = L.rows().map((r) => titles.find((t) => r.textContent.includes(t))).filter(Boolean);
    check(`${page}: the rows are there, none selected, no checkboxes`, !!a && !!d && L.selected().length === 0 && !L.el().querySelector('[data-testid="row-select"]'));
    const openedBefore = opened ? opened() : 0;
    await L.click(b, { metaKey: true, ctrlKey: true });
    check(`${page}: Cmd / Ctrl-click starts selecting with that row (it is not opened)`, await L.selectedIs(b) && (!opened || opened() === openedBefore));
    check(`${page}: ...the status bar says "1 selected · Esc to cancel" (a polite status, for this list)`, await hintIs('1 selected · Esc to cancel', scope), JSON.stringify(hint()));
    check(`${page}: ...every row gets a checkbox, the selected one checked`,
      L.el().querySelectorAll('[data-testid="row-select"]').length === total && L.row(b).querySelector('[data-testid="row-select"]')?.getAttribute('aria-checked') === 'true'
      && L.row(a).querySelector('[data-testid="row-select"]')?.getAttribute('aria-checked') === 'false');
    check(`${page}: ...the selected row has the shared selected-row look`, /selection-accent/.test(L.row(b).className) && !/selection-accent/.test(L.row(a).className), L.row(b).className);
    await L.click(d, { shiftKey: true });
    check(`${page}: Shift-click selects the range from the last toggled row`, await L.selectedIs(b, c, d), JSON.stringify(L.selected()));
    check(`${page}: ...the status bar follows the count ("3 selected · Esc to cancel")`, await hintIs('3 selected · Esc to cancel', scope), JSON.stringify(hint()));
    await L.click(c);
    check(`${page}: while selecting, a plain click toggles the row (and does not open it)`, await L.selectedIs(b, d) && (!opened || opened() === openedBefore), JSON.stringify(L.selected()));
    await L.click(c, { metaKey: true, ctrlKey: true });
    check(`${page}: Cmd / Ctrl-click adds it back`, await L.selectedIs(b, c, d));
    await L.menu(c);
    check(`${page}: a right-click on a selected row opens the selection's menu ("3 selected")`, L.count() === '3 selected' && !!button('Move to Category') && !!button('Delete Selected') && !button(ownMenu), String(L.count()));
    await closeMenus();
    check(`${page}: closing the menu keeps the selection`, !L.count() && await L.selectedIs(b, c, d));
    await L.menu(a);
    check(`${page}: a right-click on another row: the selection becomes that row, and its own menu shows`, await L.selectedIs(a) && !L.count() && !!(await waitFor(() => button(ownMenu))), JSON.stringify(L.selected()));
    await closeMenus();
    key('Escape');
    check(`${page}: Esc ends selecting (no selected row, no checkboxes)`, await waitFor(() => L.selected().length === 0 && !L.el().querySelector('[data-testid="row-select"]')));
    check(`${page}: ...and the status bar's line goes`, await hintGone(), JSON.stringify(hint()));
    await L.menu(a);
    check(`${page}: without a selection a right-click is the row's own menu, as ever`, !L.count() && !!(await waitFor(() => button(ownMenu))) && L.selected().length === 0);
    await closeMenus();
    await L.click(a, { metaKey: true, ctrlKey: true });
    key('a', { metaKey: true, ctrlKey: true });
    check(`${page}: Cmd / Ctrl+A selects every row of the list`, await waitFor(() => L.selected().length === total) && await hintIs(`${total} selected · Esc to cancel`, scope), `${L.selected().length} of ${total} ${JSON.stringify(hint())}`);
    mouse(L.el(), 'click');
    check(`${page}: a click on the list's empty area ends selecting, and the status bar's line goes`, await waitFor(() => L.selected().length === 0 && !L.el().querySelector('[data-testid="row-select"]')) && await hintGone());
    // a new selection starts fresh: a Shift-click right away is that one row, not a range from the old anchor
    await L.click(d, { shiftKey: true });
    check(`${page}: a new selection starts fresh (a Shift-click is that one row, no range from the last selection)`, await L.selectedIs(d), JSON.stringify(L.selected()));
    key('Escape');
    await waitFor(() => L.selected().length === 0);
  }
  /** A page that goes while its list is selecting takes the status bar's line with it (this unmounts the page). */
  async function leavesNoHint(page, L, title, scope) {
    await closeMenus();
    key('Escape');
    await waitFor(() => L.selected().length === 0 && L.row(title));
    await L.click(title, { metaKey: true, ctrlKey: true });
    const said = await hintIs('1 selected · Esc to cancel', scope);
    H.unmount();
    check(`${page}: leaving the page while selecting clears the status bar's line`, said && await hintGone(), JSON.stringify(hint()));
  }
  const menuButton = (selector) => async () => { await closeMenus(); mouse(document.querySelector(selector), 'click'); await sleep(60); };

  // =====================================================================
  // Section 2: Workflows
  // =====================================================================
  {
    const workflows = [
      { id: 'w1', title: 'Flow one', category: 'Alpha', nodes: [], edges: [] }, { id: 'w2', title: 'Flow two', category: 'Alpha', nodes: [], edges: [] },
      { id: 'w3', title: 'Flow three', category: 'Alpha', nodes: [], edges: [] }, { id: 'w4', title: 'Flow four', category: 'Beta', nodes: [], edges: [] },
      { id: 'w5', title: 'Flow five', category: 'Gamma', nodes: [], edges: [] },
    ];
    window.localStorage.setItem('expandedWorkflowCategories', JSON.stringify(['Alpha', 'Beta', 'Gamma']));
    H.mount('workflows', { workflows });
    const L = list('workflows');
    await waitFor(() => L.row('Flow one'));
    await gestures('workflows', L, { titles: ['Flow one', 'Flow two', 'Flow three', 'Flow four'], ownMenu: 'Delete Workflow', opened: () => H.calls.opened.length, total: 5, scope: 'workflows', openListMenu: menuButton('button[title="Workflow menu"]') });
    await L.click('Flow five');
    check('workflows: not selecting, a plain click opens the workflow, as ever', same(H.calls.opened, ['w5']) && L.selected().length === 0, JSON.stringify(H.calls.opened));
    // the selection's menu: Move to Category
    await L.click('Flow one', { metaKey: true, ctrlKey: true });
    await L.click('Flow two', { metaKey: true, ctrlKey: true });
    await L.menu('Flow two');
    let sub = await L.openMove();
    check('workflows: the selection\'s "Move to Category" is the submenu: search, the other categories, Create New - no modal',
      !!sub && sub.classList.contains('sc-submenu') && !!sub.querySelector('input[placeholder="Search categories..."]') && same(entries(sub), ['Beta', 'Gamma', 'Create New']) && dialogs() === 0, JSON.stringify(entries(sub)));
    setInput(sub.querySelector('input'), 'gam');
    await waitFor(() => same(entries(sub), ['Gamma', 'Create New']));
    entry(sub, 'Gamma').click();
    check('workflows: picking a category moves every selected workflow (one call, both ids), the menu closes, selecting ends',
      await waitFor(() => same(H.calls.moved, [['Gamma', ['w1', 'w2']]])) && await waitFor(() => !button('Move to Category') && L.selected().length === 0) && dialogs() === 0, JSON.stringify(H.calls.moved));
    await L.click('Flow three', { metaKey: true, ctrlKey: true });
    await L.click('Flow four', { metaKey: true, ctrlKey: true });
    await L.menu('Flow four');
    sub = await L.openMove();
    setInput(sub.querySelector('input'), 'Fresh');
    entry(sub, 'Create New').click();
    check('workflows: "Create New" hands the search text and keeps the selection for the name dialog', same(H.calls.toNew, [['Fresh', ['w3', 'w4']]]) && await L.selectedIs('Flow three', 'Flow four'));
    await L.menu('Flow three');
    button('Delete Selected').click();
    check('workflows: "Delete Selected" asks the page to delete the selection (its confirmation is the page\'s)', same(H.calls.deleted, [['w3', 'w4']]));
    await leavesNoHint('workflows', L, 'Flow five', 'workflows'); await sleep(100);
  }

  // =====================================================================
  // Section 3: Kanban - the real page over the database
  // =====================================================================
  {
    for (const [title, category] of [['Board one', 'Alpha'], ['Board two', 'Alpha'], ['Board three', 'Alpha'], ['Board four', 'Beta'], ['Board five', 'Gamma']]) await H.createBoard({ title, category, columns: [] });
    window.localStorage.setItem('expandedKanbanCategories', JSON.stringify(['Alpha', 'Beta', 'Gamma', 'Later']));
    const stored = async () => (await H.getBoards()).map((b) => `${b.title}:${b.category}`).sort().join(', ');
    H.mount('kanban');
    const L = list('boards');
    check('kanban: the real KanbanPage mounted with the boards', !!(await waitFor(() => L.row('Board one') && L.row('Board five'), 15000)));
    await gestures('kanban', L, { titles: ['Board one', 'Board two', 'Board three', 'Board four'], ownMenu: 'Delete Board', total: 5, scope: 'boards', openListMenu: menuButton('button[title="Menu"]') });
    await L.click('Board one', { metaKey: true, ctrlKey: true });
    await L.click('Board two', { metaKey: true, ctrlKey: true });
    await L.menu('Board one');
    let sub = await L.openMove();
    check('kanban: the selection\'s "Move to Category" is the submenu: search, the other categories, Create New - no modal',
      !!sub && sub.classList.contains('sc-submenu') && same(entries(sub), ['Beta', 'Gamma', 'Create New']) && dialogs() === 0, JSON.stringify(entries(sub)));
    setInput(sub.querySelector('input'), 'bet');
    await waitFor(() => same(entries(sub), ['Beta', 'Create New']));
    entry(sub, 'Beta').click();
    check('kanban: picking a category moves every selected board in the database, and only those',
      await waitFor(async () => (await stored()) === 'Board five:Gamma, Board four:Beta, Board one:Beta, Board three:Alpha, Board two:Beta'), await stored());
    check('kanban: ...selecting ended, and no modal was opened', await waitFor(() => L.selected().length === 0 && !L.el().querySelector('[data-testid="row-select"]')) && dialogs() === 0);
    await waitFor(() => L.row('Board three') && L.row('Board five'));
    await L.click('Board three', { metaKey: true, ctrlKey: true });
    await L.click('Board five', { metaKey: true, ctrlKey: true });
    await L.menu('Board five');
    sub = await L.openMove();
    setInput(sub.querySelector('input'), 'Later');
    entry(sub, 'Create New').click();
    const nameInput = await waitFor(() => document.querySelector('[data-testid="kanban-bulk-new-category-input"]'));
    check('kanban: "Create New" asks for the name (prefilled with the search text); nothing moved yet', !!nameInput && nameInput.value === 'Later' && /Board three:Alpha/.test(await stored()));
    document.querySelector('[data-testid="kanban-bulk-new-category-confirm"]').click();
    check('kanban: confirming moves the whole selection into the new category',
      await waitFor(async () => (await stored()) === 'Board five:Later, Board four:Beta, Board one:Beta, Board three:Later, Board two:Beta'), await stored());
    check('kanban: ...the dialog closed and selecting ended', await waitFor(() => !document.querySelector('[data-testid="kanban-bulk-new-category-input"]') && L.selected().length === 0));
    await leavesNoHint('kanban', L, 'Board one', 'boards'); await sleep(100);
  }

  // =====================================================================
  // Section 4: Tasks - the instances
  // =====================================================================
  {
    for (const [name, category] of [['Inst one', 'Alpha'], ['Inst two', 'Alpha'], ['Inst three', 'Alpha'], ['Inst four', 'Beta'], ['Inst five', 'Gamma']]) await H.createInstance({ name, category, dataPath: `/synthetic/${name.replace(' ', '-')}` });
    window.localStorage.setItem('expandedTaskInstanceCategories', JSON.stringify(['Alpha', 'Beta', 'Gamma', 'Later']));
    const stored = async () => (await H.getAllInstances()).map((i) => `${i.name}:${i.category}`).sort().join(', ');
    H.mount('instances');
    const L = list('task-instances');
    check('tasks (instances): the real TaskInstanceList mounted with the instances', !!(await waitFor(() => L.row('Inst one') && L.row('Inst five'), 10000)));
    await gestures('tasks (instances)', L, { titles: ['Inst one', 'Inst two', 'Inst three', 'Inst four'], ownMenu: 'Delete Instance', opened: () => H.calls.opened.length, total: 5, scope: 'task-instances', openListMenu: menuButton('button[title="Menu"]') });
    await L.click('Inst one', { metaKey: true, ctrlKey: true });
    await L.click('Inst two', { metaKey: true, ctrlKey: true });
    await L.menu('Inst two');
    check('tasks (instances): the selection\'s menu: Export Selected (JSON), Move to Category, Delete Selected', L.count() === '2 selected' && !!button('Export Selected (JSON)') && !!button('Move to Category') && !!button('Delete Selected'));
    let sub = await L.openMove();
    check('tasks (instances): "Move to Category" is the submenu: search, the other categories, Create New - no modal',
      !!sub && sub.classList.contains('sc-submenu') && !!sub.querySelector('input[placeholder="Search categories..."]') && same(entries(sub), ['Beta', 'Gamma', 'Create New']) && dialogs() === 0, JSON.stringify(entries(sub)));
    entry(sub, 'Gamma').click();
    check('tasks (instances): picking a category moves every selected instance in the database, and only those',
      await waitFor(async () => (await stored()) === 'Inst five:Gamma, Inst four:Beta, Inst one:Gamma, Inst three:Alpha, Inst two:Gamma'), await stored());
    check('tasks (instances): ...selecting ended, and no modal was opened', await waitFor(() => L.selected().length === 0 && !L.el().querySelector('[data-testid="row-select"]')) && dialogs() === 0);
    await waitFor(() => L.row('Inst three') && L.row('Inst four'));
    await L.click('Inst three', { metaKey: true, ctrlKey: true });
    await L.click('Inst four', { metaKey: true, ctrlKey: true });
    await L.menu('Inst four');
    sub = await L.openMove();
    setInput(sub.querySelector('input'), 'Later');
    entry(sub, 'Create New').click();
    const nameInput = await waitFor(() => document.querySelector('[data-testid="task-instances-bulk-new-category-input"]'));
    check('tasks (instances): "Create New" asks for the name (prefilled); nothing moved yet', !!nameInput && nameInput.value === 'Later' && /Inst three:Alpha/.test(await stored()));
    document.querySelector('[data-testid="task-instances-bulk-new-category-confirm"]').click();
    check('tasks (instances): confirming moves the whole selection into the new category',
      await waitFor(async () => (await stored()) === 'Inst five:Gamma, Inst four:Later, Inst one:Gamma, Inst three:Later, Inst two:Gamma'), await stored());
    await waitFor(() => L.selected().length === 0 && L.row('Inst one') && L.row('Inst two'));
    // Delete Selected: asked once, with the count; Cancel deletes nothing
    await L.click('Inst one', { metaKey: true, ctrlKey: true });
    await L.click('Inst two', { metaKey: true, ctrlKey: true });
    await L.menu('Inst one');
    button('Delete Selected').click();
    const ask = await waitFor(() => document.querySelector('[data-testid="confirm-ok"]'));
    check('tasks (instances): "Delete Selected" asks first, with the count', !!ask && /Delete 2 instances\?/.test(document.body.textContent) && (await H.getAllInstances()).length === 5);
    document.querySelector('[data-testid="confirm-cancel"]').click();
    await sleep(100);
    check('tasks (instances): Cancel deletes nothing and keeps the selection', (await H.getAllInstances()).length === 5 && await L.selectedIs('Inst one', 'Inst two'));
    await L.menu('Inst one');
    button('Delete Selected').click();
    (await waitFor(() => document.querySelector('[data-testid="confirm-ok"]'))).click();
    check('tasks (instances): confirming deletes the selected instances, and only those',
      await waitFor(async () => (await stored()) === 'Inst five:Gamma, Inst four:Later, Inst three:Later'), await stored());
    check('tasks (instances): ...and selecting ended', await waitFor(() => L.selected().length === 0 && !L.el().querySelector('[data-testid="row-select"]')));
    await leavesNoHint('tasks (instances)', L, 'Inst three', 'task-instances'); await sleep(100);
  }

  // =====================================================================
  // Section 5: Tasks - the filters
  // =====================================================================
  {
    for (const [name, category] of [['Filter one', 'Alpha'], ['Filter two', 'Alpha'], ['Filter three', 'Alpha'], ['Filter four', 'Beta'], ['Filter five', 'Gamma']]) await H.createCustomReport({ name, category, filter: `project:${name.split(' ')[1]}` });
    window.localStorage.setItem('expandedReportCategories', JSON.stringify(['Alpha', 'Beta', 'Gamma', 'Later']));
    const stored = async () => (await H.getCustomReports()).map((r) => `${r.name}:${r.category}`).sort().join(', ');
    const applied = [];
    H.mount('filters', { activeInstance: { id: 1, name: 'Synthetic' }, activeFilter: null, isCollapsed: false, onCollapsedChange: () => {}, onFilterApply: (f) => applied.push(f.filterName), onFilterClear: () => {} });
    const L = list('task-filters');
    check('tasks (filters): the real ReportsSidebar mounted with the filters', !!(await waitFor(() => L.row('Filter one') && L.row('Filter five'), 10000)));
    await gestures('tasks (filters)', L, { titles: ['Filter one', 'Filter two', 'Filter three', 'Filter four'], ownMenu: 'Delete Filter', opened: () => applied.length, total: 5, scope: 'task-filters', openListMenu: menuButton('button[title="Filters menu"]') });
    await L.click('Filter five');
    check('tasks (filters): not selecting, a plain click applies the filter, as ever', same(applied, ['Filter five']));
    await L.click('Filter one', { metaKey: true, ctrlKey: true });
    await L.click('Filter four', { metaKey: true, ctrlKey: true });
    await L.menu('Filter four');
    let sub = await L.openMove();
    check('tasks (filters): the selection\'s "Move to Category" is the submenu: search, every category (a mixed selection), Create New - no modal',
      !!sub && sub.classList.contains('sc-submenu') && !!sub.querySelector('input[placeholder="Search categories..."]') && same(entries(sub), ['Alpha', 'Beta', 'Gamma', 'Create New']) && dialogs() === 0, JSON.stringify(entries(sub)));
    entry(sub, 'Gamma').click();
    check('tasks (filters): picking a category moves every selected filter in the database, and only those',
      await waitFor(async () => (await stored()) === 'Filter five:Gamma, Filter four:Gamma, Filter one:Gamma, Filter three:Alpha, Filter two:Alpha'), await stored());
    check('tasks (filters): ...selecting ended, and no modal was opened', await waitFor(() => L.selected().length === 0 && !L.el().querySelector('[data-testid="row-select"]')) && dialogs() === 0);
    await waitFor(() => L.row('Filter two') && L.row('Filter three'));
    await L.click('Filter two', { metaKey: true, ctrlKey: true });
    await L.click('Filter three', { metaKey: true, ctrlKey: true });
    await L.menu('Filter three');
    sub = await L.openMove();
    setInput(sub.querySelector('input'), 'Later');
    entry(sub, 'Create New').click();
    const nameInput = await waitFor(() => document.querySelector('[data-testid="task-filters-bulk-new-category-input"]'));
    check('tasks (filters): "Create New" asks for the name (prefilled); nothing moved yet', !!nameInput && nameInput.value === 'Later' && /Filter two:Alpha/.test(await stored()));
    document.querySelector('[data-testid="task-filters-bulk-new-category-confirm"]').click();
    check('tasks (filters): confirming moves the whole selection into the new category',
      await waitFor(async () => (await stored()) === 'Filter five:Gamma, Filter four:Gamma, Filter one:Gamma, Filter three:Later, Filter two:Later'), await stored());
    await waitFor(() => L.selected().length === 0 && L.row('Filter one') && L.row('Filter five'));
    await L.click('Filter one', { metaKey: true, ctrlKey: true });
    await L.click('Filter five', { metaKey: true, ctrlKey: true });
    await L.menu('Filter one');
    button('Delete Selected').click();
    const ask = await waitFor(() => document.querySelector('[data-testid="confirm-ok"]'));
    check('tasks (filters): "Delete Selected" asks first, with the count', !!ask && /Delete 2 filters\?/.test(document.body.textContent) && (await H.getCustomReports()).length === 5);
    ask.click();
    check('tasks (filters): confirming deletes the selected filters, and only those',
      await waitFor(async () => (await stored()) === 'Filter four:Gamma, Filter three:Later, Filter two:Later'), await stored());
    check('tasks (filters): ...and selecting ended', await waitFor(() => L.selected().length === 0 && !L.el().querySelector('[data-testid="row-select"]')));
    await leavesNoHint('tasks (filters)', L, 'Filter two', 'task-filters'); await sleep(100);
  }

  // =====================================================================
  // Section 6: Documents - the same hook, the same behaviour
  // =====================================================================
  {
    const docs = [
      { id: 21, title: 'Note one', category: 'Alpha', updatedAt: 5 }, { id: 22, title: 'Note two', category: 'Alpha', updatedAt: 4 },
      { id: 23, title: 'Note three', category: 'Alpha', updatedAt: 3 }, { id: 24, title: 'Note four', category: 'Beta', updatedAt: 2 }, { id: 25, title: 'Note five', category: 'Gamma', updatedAt: 1 },
    ];
    window.localStorage.setItem('expandedDocumentCategories', JSON.stringify(['Alpha', 'Beta', 'Gamma']));
    const opened = [];
    // (the Documents page keeps the selection: here the test does, re-mounting the sidebar with it)
    let sel = { mode: false, ids: [] };
    const props = () => ({
      documents: docs, categories: ['Alpha', 'Beta', 'Gamma'], categoryData: [], currentDocument: null, rightPaneDocument: null,
      onSelectDocument: (d) => opened.push(d.id), onCreateDocument: () => {}, onRenameCategory: () => {}, onRefreshDocuments: async () => {},
      selectionMode: sel.mode, selectedDocuments: sel.ids,
      onSelectionChange: (ids) => { sel = { mode: true, ids }; }, onExitSelection: () => { sel = { mode: false, ids: [] }; },
    });
    H.mount('sidebar', props());
    const L = list('documents');
    await waitFor(() => L.row('Note one'));
    await L.click('Note two', { metaKey: true, ctrlKey: true });
    check('documents: Cmd / Ctrl-click asks for a selection of that row (and does not open the document)', same(sel, { mode: true, ids: [22] }) && opened.length === 0, JSON.stringify(sel));
    H.mount('sidebar', props());
    await waitFor(() => L.selected().length === 1);
    check('documents: the selected row has the shared look and a checked checkbox', /selection-accent/.test(L.row('Note two').className) && L.row('Note two').querySelector('[data-testid="row-select"]')?.getAttribute('aria-checked') === 'true');
    await L.click('Note four');
    check('documents: while selecting, a plain click toggles (a Shift-click after a re-mount starts from that row)', same(sel.ids, [22, 24]) && opened.length === 0, JSON.stringify(sel));
    H.mount('sidebar', props());
    await waitFor(() => L.selected().length === 2);
    await L.menu('Note four');
    check('documents: a right-click on a selected row opens the selection\'s menu', L.count() === '2 selected' && !!button('Move to Category') && !!button('Delete Selected'));
    await closeMenus();
    await L.menu('Note one');
    check('documents: a right-click on another row makes it the selection and shows its own menu', same(sel.ids, [21]) && !!(await waitFor(() => button('Delete Document'))) && !L.count(), JSON.stringify(sel));
    await closeMenus();
    mouse(L.el(), 'click');
    check('documents: a click on the empty area ends selecting', same(sel, { mode: false, ids: [] }));
    H.unmount(); await sleep(50);
  }

  console.log = origLog; console.error = origErr; console.warn = origWarn;
  const failed = results.filter((r) => !r.pass);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  if (failed.length) { console.log('Failed:'); for (const f of failed) console.log(`  - ${f.name}`); }
  exitCode = failed.length ? 1 : 0;
} catch (err) {
  console.error('UNEXPECTED ERROR:', err && err.stack || err);
  exitCode = 1;
} finally {
  try { fs.rmSync(WORKDIR, { recursive: true, force: true }); } catch { /* best effort */ }
}
process.exit(exitCode);
