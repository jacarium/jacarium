/**
 * "Move to Category" for a SELECTION is the same submenu as for one item.
 *
 * THE BUG: with several documents selected, right-click > "Move to Category"
 * opened a "Move Documents to Category" modal whose native dropdown ran off
 * the screen when there were many categories, so not every category could be
 * picked. One document had a submenu instead (the shared
 * src/components/common/menus/CategorySubmenu.jsx: search box, the
 * categories, "Create New"). Workflows had a modal of their own
 * (BulkMoveCategoryModal) and the Kanban list a third one (a text field).
 *
 * NOW: every selection menu renders that same CategorySubmenu and no modal
 * is opened for picking a category; "Create New" asks for the name only
 * (Documents: the sidebar's New Category modal, as for one document;
 * Workflows / Kanban: the shared one-field NameDialog) and then moves the
 * whole selection. The submenu itself stays inside the window: beside the
 * row, flipped to its left near the right edge, and under a height cap the
 * LIST scrolls while the search box and "Create New" stay in reach.
 *
 * Sections:
 *   1. source guards - the modals are gone, the selection menus render
 *      CategorySubmenu, no one-off colours;
 *   2. bulkMoveTargets (src/utils/multiSelect.js), pure;
 *   3. the real DocumentSidebar in jsdom: the selection's menu has the
 *      submenu (search, pick, Create New) and hands the category and the
 *      selected ids to onBulkMove once; no dialog opens for a pick;
 *   4. the real DocumentsPage over fake-indexeddb: Cmd-click two documents,
 *      pick an existing category / create a new one - every selected
 *      document is moved in the database, the others are not, and the
 *      selection ends;
 *   5. Workflows (context menu, list menu) and the Kanban board list: the
 *      same submenu; the NameDialog of "Create New";
 *   6. placement, with stubbed element rectangles: flips left at the right
 *      edge, moves up and is capped in a short window with the list (not
 *      the submenu) scrolling, one document's submenu included; the phone
 *      layout keeps its own full-width sheet.
 *
 * Hermetic: synthetic documents / workflows / boards only, an in-memory
 * IndexedDB, no network (fetch rejects), no clipboard, no real HOME.
 *
 * Run:  node tests/bulk-move-category-submenu.test.mjs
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
const WORKDIR = fs.mkdtempSync(path.join(os.tmpdir(), 'bulk-move-category-submenu-'));
const src = (...parts) => fs.readFileSync(path.join(REPO, 'src', ...parts), 'utf8');
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

let exitCode = 1;
try {
  // =====================================================================
  // Section 1: source guards
  // =====================================================================
  const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
  const allSrc = walk(path.join(REPO, 'src')).filter((f) => /\.(jsx?|mjs)$/.test(f));
  const mentions = (re) => allSrc.filter((f) => re.test(fs.readFileSync(f, 'utf8'))).map((f) => path.relative(REPO, f));
  check('section 1: BulkMoveCategoryModal is gone (the file, and every import of it)',
    !fs.existsSync(path.join(REPO, 'src', 'components', 'workflow', 'BulkMoveCategoryModal.jsx')) && mentions(/BulkMoveCategoryModal/).length === 0, mentions(/BulkMoveCategoryModal/).join());
  const pageSrc = src('components', 'DocumentsPage.jsx');
  check('section 1: DocumentsPage has no "Move Documents to Category" modal and no state for one',
    !/Move Documents to Category/.test(pageSrc) && !/showBulkMoveModal|bulkMoveCategory|handleBulkMoveConfirm/.test(pageSrc));
  const kanbanPageSrc = src('components', 'KanbanPage.jsx');
  check('section 1: KanbanPage has no "Move Boards" modal', !/Move Boards|showMoveCategoryModal|moveCategoryName/.test(kanbanPageSrc));
  check('section 1: the workflow library keeps no modal flag for the move', !/showBulkMoveModal/.test(src('hooks', 'useWorkflowLibraryActions.js')) && !/showBulkMoveModal/.test(src('components', 'WorkflowBuilder.jsx')));
  const menus = {
    'DocumentSidebar (bulk)': src('components', 'features', 'documents', 'DocumentSidebar.jsx'),
    WorkflowContextMenu: src('components', 'workflow', 'WorkflowContextMenu.jsx'),
    WorkflowListMenu: src('components', 'workflow', 'WorkflowListMenu.jsx'),
    KanbanBoardList: src('components', 'kanban', 'KanbanBoardList.jsx'),
  };
  for (const [name, text] of Object.entries(menus)) {
    const bulkPart = name.startsWith('DocumentSidebar') ? text.slice(text.indexOf("contextMenu.type === 'bulk'")) : text;
    check(`section 1: ${name} renders the shared CategorySubmenu for "Move to Category", not a plain button`,
      /import CategorySubmenu from '[./]+common\/menus\/CategorySubmenu'/.test(text) && /<CategorySubmenu\s+label="Move to Category"/.test(bulkPart)
      && !/<MenuItemIcon action="moveToCategory" \/>\s*Move to Category/.test(text));
  }
  const submenuSrc = src('components', 'common', 'menus', 'CategorySubmenu.jsx');
  check('section 1: the submenu is placed by the shared popup placement and its list scrolls inside (theme tokens only, no inline sizes)',
    /usePopupPosition\(menuRef/.test(submenuSrc) && /overflow: false/.test(submenuSrc) && /max-h-56 min-h-0 overflow-y-auto/.test(submenuSrc)
    && !/maxHeight:/.test(submenuSrc) && !/#[0-9a-fA-F]{3,8}\b/.test(submenuSrc.replace(/\/\*[\s\S]*?\*\//g, '')) && !/rgba?\(/.test(submenuSrc));
  const mobileCss = fs.readFileSync(path.join(REPO, 'src', 'mobile.css'), 'utf8');
  check('section 1: the phone layout still styles the submenu as a full-width sheet', /html\[data-mobile="true"\] \.sc-submenu \{[^}]*width: calc\(100vw - 24px\)[^}]*max-height: 50vh/.test(mobileCss));

  // =====================================================================
  // Section 2: bulkMoveTargets
  // =====================================================================
  {
    const { bulkMoveTargets } = await import(path.join(REPO, 'src', 'utils', 'multiSelect.js'));
    const cats = ['Alpha', 'Beta', 'General'];
    check('section 2: a mixed selection can go to every category', same(bulkMoveTargets(cats, [{ category: 'Alpha' }, { category: 'Beta' }]), cats));
    check('section 2: the category every selected item is already in is no target', same(bulkMoveTargets(cats, [{ category: 'Beta' }, { category: 'Beta' }]), ['Alpha', 'General']));
    check('section 2: an item without a category counts as General', same(bulkMoveTargets(cats, [{}, { category: 'General' }]), ['Alpha', 'Beta']));
    const out = bulkMoveTargets(cats, []);
    check('section 2: nothing selected: every category, as a new array (the caller may sort it)', same(out, cats) && out !== cats);
  }

  // =====================================================================
  // Sections 3-6: the real components in jsdom
  // =====================================================================
  const ENTRY = path.join(WORKDIR, 'entry.jsx');
  fs.writeFileSync(ENTRY, `
import React from 'react';
import { createRoot } from 'react-dom/client';
import DocumentsPage from '@worktree/src/components/DocumentsPage.jsx';
import DocumentSidebar from '@worktree/src/components/features/documents/DocumentSidebar.jsx';
import WorkflowContextMenu from '@worktree/src/components/workflow/WorkflowContextMenu.jsx';
import WorkflowListMenu from '@worktree/src/components/workflow/WorkflowListMenu.jsx';
import KanbanBoardList from '@worktree/src/components/kanban/KanbanBoardList.jsx';
import CategorySubmenu from '@worktree/src/components/common/menus/CategorySubmenu.jsx';
import NameDialog from '@worktree/src/components/common/modals/NameDialog.jsx';
import { NotificationProvider, useNotifications } from '@worktree/src/contexts/NotificationContext.jsx';
import { db } from '@worktree/src/db/database.js';
import { createDocument, getDocumentsMetadata } from '@worktree/src/utils/documents.js';
import { createDocumentCategory, getDocumentCategories } from '@worktree/src/utils/documentCategories.js';

const VIEWS = { documents: DocumentsPage, sidebar: DocumentSidebar, workflowContextMenu: WorkflowContextMenu, workflowListMenu: WorkflowListMenu, kanbanList: KanbanBoardList, submenu: CategorySubmenu, nameDialog: NameDialog };
const api = { db, createDocument, getDocumentsMetadata, createDocumentCategory, getDocumentCategories, history: [] };
let setView = null;
let key = 0;
function Probe() {
  const { history } = useNotifications();
  api.history = history;
  return null;
}
function Host() {
  const [view, set] = React.useState(null);
  setView = set;
  if (!view) return null;
  return React.createElement(VIEWS[view.kind], { key: view.key, ...view.props });
}
api.mount = (kind, props = {}) => setView({ kind, props, key: ++key });
api.unmount = () => setView(null);
api.ready = () => !!setView;
window.__harness = api;
createRoot(document.getElementById('root')).render(
  React.createElement(NotificationProvider, null, React.createElement(Probe), React.createElement(Host))
);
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
    logLevel: 'warning',
  });

  // ---------- jsdom + fake IndexedDB (same bootstrap as tests/tasks-create-document-in.test.mjs) ----------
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
  const quiet = (fn) => (...a) => { const s = String(a[0] ?? ''); if (/^\[|Warning:|act\(|Dexie|Error|no backend|Failed/.test(s)) return; fn(...a); };
  console.log = quiet(origLog); console.error = quiet(origErr); console.warn = quiet(origWarn);
  installEditorSurfaceInJsdom(window);   // what CodeMirror needs of jsdom (the Documents page mounts the editor)

  // element rectangles for section 6 (jsdom lays nothing out): a test puts a function here
  let rectOf = null;
  const zeroRect = window.HTMLElement.prototype.getBoundingClientRect;
  window.HTMLElement.prototype.getBoundingClientRect = function () {
    const r = rectOf && rectOf(this);
    if (!r) return zeroRect.call(this);
    return { x: r.left, y: r.top, left: r.left, top: r.top, width: r.width, height: r.height, right: r.left + r.width, bottom: r.top + r.height, toJSON() {} };
  };

  createRequire(import.meta.url)(BUNDLE);
  const { document } = window;
  const H = window.__harness;
  await waitFor(() => H.ready());

  const setNative = (el, value) => { Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(el, value); };
  const setInput = (el, value) => { setNative(el, value); el.dispatchEvent(new window.Event('input', { bubbles: true })); };
  const mouse = (el, type, init = {}) => {
    const ev = new window.MouseEvent(type, { bubbles: true, cancelable: true, clientX: 120, clientY: 80, ...init });
    el.dispatchEvent(ev);
    return ev;
  };
  const buttons = () => Array.from(document.querySelectorAll('button'));
  const button = (text) => buttons().find((b) => b.textContent.trim() === text) || null;
  const moveRow = () => button('Move to Category');
  const rowSpan = (title) => document.querySelector(`span[title="${title}"]`) || Array.from(document.querySelectorAll('span')).find((s) => s.textContent === title) || null;
  const submenuOf = (row) => row?.parentElement.querySelector('[role="menu"]') || null;
  const entries = (sub) => Array.from(sub?.querySelectorAll('button[role="menuitem"]') || []).map((b) => b.textContent.trim());
  const entry = (sub, text) => Array.from(sub.querySelectorAll('button[role="menuitem"]')).find((b) => b.textContent.trim() === text);
  const dialogs = () => document.querySelectorAll('[role="dialog"], .sc-modal-panel, .sc-modal-backdrop').length;
  /** open the "Move to Category" submenu of the menu on screen: by hover (hover = true) or by a click on the row */
  async function openSubmenu({ hover = true } = {}) {
    const row = await waitFor(moveRow);
    if (!row) return { row: null, sub: null };
    if (hover) mouse(row.parentElement, 'mouseover', { relatedTarget: document.body }); else row.click();
    return { row, sub: await waitFor(() => submenuOf(row)) };
  }

  // =====================================================================
  // Section 3: the real DocumentSidebar - the selection's menu
  // =====================================================================
  const sbDocs = [
    { id: 11, title: 'Note one', category: 'Alpha', updatedAt: 5 },
    { id: 12, title: 'Note two', category: 'Alpha', updatedAt: 4 },
    { id: 13, title: 'Note three', category: 'Beta', updatedAt: 3 },
    { id: 14, title: 'Note four', category: 'Gamma', updatedAt: 2 },
  ];
  const sbCats = ['Alpha', 'Beta', 'Gamma', 'Delta', 'General'];
  window.localStorage.setItem('expandedDocumentCategories', JSON.stringify(sbCats));
  const bulkCalls = [];
  const singleCalls = [];
  const sidebarProps = (selected) => ({
    documents: sbDocs, categories: sbCats, categoryData: [], currentDocument: null, rightPaneDocument: null,
    onSelectDocument: () => {}, onCreateDocument: () => {}, onRenameCategory: () => {}, onRefreshDocuments: async () => {},
    onUpdateDocumentCategory: async (d, cat) => { singleCalls.push([d.id, cat]); },
    selectionMode: selected.length > 0, selectedDocuments: selected, onSelectionChange: () => {}, onExitSelection: () => {},
    onBulkMove: async (cat, ids) => { bulkCalls.push([cat, ids]); },
  });
  H.mount('sidebar', sidebarProps([11, 13]));
  check('section 3: the real DocumentSidebar mounted with the rows', !!(await waitFor(() => rowSpan('Note one'))));
  mouse(rowSpan('Note one'), 'contextmenu');
  check('section 3: a right-click on a selected row opens the selection\'s menu ("2 selected")',
    /2 selected/.test((await waitFor(() => document.querySelector('[data-testid="bulk-menu-count"]')))?.textContent || ''));
  let { row, sub } = await openSubmenu();
  check('section 3: "Move to Category" is a submenu row (aria-haspopup), not an action', !!row && row.getAttribute('aria-haspopup') === 'menu');
  check('section 3: hovering it opens the shared submenu: a search box, every category (a mixed selection), "Create New"',
    !!sub && sub.classList.contains('sc-submenu') && !!sub.querySelector('input[placeholder="Search categories..."]')
    && same(entries(sub), [...sbCats, 'Create New']), JSON.stringify(entries(sub)));
  check('section 3: no modal opened for it', dialogs() === 0 && !document.querySelector('select'));
  setInput(sub.querySelector('input'), 'ta');
  check('section 3: the search box filters the categories', await waitFor(() => same(entries(sub), ['Beta', 'Delta', 'Create New'])), JSON.stringify(entries(sub)));
  setInput(sub.querySelector('input'), 'zzz');
  check('section 3: nothing matching: the empty note, "Create New" stays', await waitFor(() => same(entries(sub), ['Create New'])) && /No categories found/.test(sub.textContent));
  setInput(sub.querySelector('input'), 'delt');
  await waitFor(() => same(entries(sub), ['Delta', 'Create New']));
  entry(sub, 'Delta').click();
  check('section 3: picking a category hands it and the selected ids to onBulkMove, once',
    await waitFor(() => bulkCalls.length === 1) && same(bulkCalls[0], ['Delta', [11, 13]]) && singleCalls.length === 0, JSON.stringify(bulkCalls));
  check('section 3: ...the menu closes, and still no modal', await waitFor(() => !moveRow()) && dialogs() === 0);
  H.unmount(); await sleep(30);

  // every selected document in the same category: that category is no target; a click opens the submenu too
  H.mount('sidebar', sidebarProps([11, 12]));
  await waitFor(() => rowSpan('Note two'));
  mouse(rowSpan('Note two'), 'contextmenu');
  ({ row, sub } = await openSubmenu({ hover: false }));
  check('section 3: a click on the row opens the submenu as well; the category all selected documents share is not offered',
    !!sub && same(entries(sub), ['Beta', 'Gamma', 'Delta', 'General', 'Create New']), JSON.stringify(entries(sub)));
  // Create New: the sidebar's New Category modal (the same one as for one document), prefilled; the selection moves once it exists
  setInput(sub.querySelector('input'), '  Epsilon ');
  entry(sub, 'Create New').click();
  const nameInput = await waitFor(() => Array.from(document.querySelectorAll('input')).find((i) => i.value === 'Epsilon'));
  check('section 3: "Create New" opens the New Category modal prefilled with the search text; nothing moved yet',
    !!nameInput && /New Category/.test(document.body.textContent) && bulkCalls.length === 1 && !moveRow());
  button('Create Category').click();
  check('section 3: creating the category moves the whole selection into it (onBulkMove, once, with the ids selected at the time)',
    await waitFor(() => bulkCalls.length === 2) && same(bulkCalls[1], ['Epsilon', [11, 12]]) && singleCalls.length === 0, JSON.stringify(bulkCalls));
  check('section 3: ...the category exists and the modal closed', (await H.getDocumentCategories()).some((c) => c.name === 'Epsilon')
    && await waitFor(() => !button('Create Category')));
  H.unmount(); await sleep(30);

  // a cancelled New Category modal forgets the selection it was going to move
  H.mount('sidebar', sidebarProps([11, 12]));
  await waitFor(() => rowSpan('Note two'));
  mouse(rowSpan('Note two'), 'contextmenu');
  ({ sub } = await openSubmenu());
  entry(sub, 'Create New').click();
  await waitFor(() => button('Create Category'));
  button('Cancel').click();
  await waitFor(() => !button('Create Category'));
  // ...so a category created afterwards from one document's menu moves that document only
  H.unmount(); await sleep(30);
  H.mount('sidebar', sidebarProps([]));
  await waitFor(() => rowSpan('Note four'));
  mouse(rowSpan('Note four'), 'contextmenu');
  ({ sub } = await openSubmenu());
  check('section 3: one document: the same submenu, without its own category', !!sub && same(entries(sub), ['Alpha', 'Beta', 'Delta', 'General', 'Create New']), JSON.stringify(entries(sub)));
  entry(sub, 'Beta').click();
  check('section 3: one document: picking moves that document (onUpdateDocumentCategory), not a selection',
    await waitFor(() => singleCalls.length === 1) && same(singleCalls[0], [14, 'Beta']) && bulkCalls.length === 2);
  H.unmount(); await sleep(30);

  // =====================================================================
  // Section 4: the real DocumentsPage over the (in-memory) database
  // =====================================================================
  await H.createDocumentCategory({ name: 'Archive' });
  const ids = {};
  for (const [title, category] of [['Doc A', 'General'], ['Doc B', 'General'], ['Doc C', 'Inbox'], ['Doc D', 'Inbox'], ['Doc E', 'General']]) {
    ids[title] = await H.createDocument({ title, content: `${title} body`, category });
  }
  window.localStorage.setItem('expandedDocumentCategories', JSON.stringify(['General', 'Inbox', 'Archive', 'Projects']));
  const stored = async () => Object.fromEntries((await H.getDocumentsMetadata()).filter((d) => /^Doc /.test(d.title)).map((d) => [d.title, d.category]).sort((a, b) => a[0].localeCompare(b[0])));
  H.mount('documents', { selectedDocumentId: null, onDocumentOpened: () => {}, createNewDocument: false, onDocumentCreated: () => {}, onNavigate: () => {} });
  check('section 4: the real DocumentsPage mounted and lists the documents', !!(await waitFor(() => rowSpan('Doc A') && rowSpan('Doc D'), 20000)));
  const select = async (...titles) => { for (const t of titles) { mouse(rowSpan(t), 'click', { metaKey: true, ctrlKey: true }); await sleep(60); } };
  await select('Doc A', 'Doc C', 'Doc D');
  mouse(rowSpan('Doc C'), 'contextmenu');
  check('section 4: three documents selected: the selection\'s menu', /3 selected/.test((await waitFor(() => document.querySelector('[data-testid="bulk-menu-count"]')))?.textContent || ''));
  ({ row, sub } = await openSubmenu());
  check('section 4: its "Move to Category" is the submenu (search, the categories, Create New); no modal',
    !!sub && entries(sub).includes('Archive') && entries(sub).includes('General') && entries(sub).includes('Inbox') && entries(sub).at(-1) === 'Create New' && dialogs() === 0, JSON.stringify(entries(sub)));
  setInput(sub.querySelector('input'), 'arch');
  await waitFor(() => same(entries(sub), ['Archive', 'Create New']));
  entry(sub, 'Archive').click();
  check('section 4: picking "Archive" moves every selected document, and only those',
    await waitFor(async () => same(await stored(), { 'Doc A': 'Archive', 'Doc B': 'General', 'Doc C': 'Archive', 'Doc D': 'Archive', 'Doc E': 'General' })), JSON.stringify(await stored()));
  check('section 4: ...no modal was opened, and the sidebar shows them under Archive', dialogs() === 0 && !/Move Documents to Category/.test(document.body.textContent) && !!rowSpan('Doc C'));
  await sleep(200);
  mouse(rowSpan('Doc B'), 'contextmenu');
  check('section 4: ...and the selection ended: the next right-click is one document\'s menu', !!(await waitFor(() => button('Delete Document'))) && !document.querySelector('[data-testid="bulk-menu-count"]'));
  mouse(document.body, 'mousedown'); document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await waitFor(() => !button('Delete Document'));

  // Create New for a selection
  await select('Doc B', 'Doc E');
  mouse(rowSpan('Doc E'), 'contextmenu');
  check('section 4: a new selection of two', /2 selected/.test((await waitFor(() => document.querySelector('[data-testid="bulk-menu-count"]')))?.textContent || ''));
  ({ sub } = await openSubmenu());
  check('section 4: both are in General: General is not offered', !!sub && !entries(sub).includes('General') && entries(sub).includes('Archive'), JSON.stringify(entries(sub)));
  setInput(sub.querySelector('input'), 'Projects');
  entry(sub, 'Create New').click();
  const pageNameInput = await waitFor(() => Array.from(document.querySelectorAll('input')).find((i) => i.value === 'Projects'));
  check('section 4: "Create New" asks for the name in the New Category modal, prefilled; nothing moved yet',
    !!pageNameInput && !!button('Create Category') && (await stored())['Doc B'] === 'General');
  button('Create Category').click();
  check('section 4: creating it moves the whole selection into the new category',
    await waitFor(async () => same(await stored(), { 'Doc A': 'Archive', 'Doc B': 'Projects', 'Doc C': 'Archive', 'Doc D': 'Archive', 'Doc E': 'Projects' })), JSON.stringify(await stored()));
  check('section 4: ...the category is stored, and the modal closed', (await H.getDocumentCategories()).some((c) => c.name === 'Projects') && await waitFor(() => !button('Create Category')));
  await sleep(200);
  mouse(rowSpan('Doc A'), 'contextmenu');
  check('section 4: ...and the selection ended', !!(await waitFor(() => button('Delete Document'))) && !document.querySelector('[data-testid="bulk-menu-count"]'));
  H.unmount(); await sleep(100);

  // =====================================================================
  // Section 5: Workflows and Kanban - the same submenu
  // =====================================================================
  const workflows = [
    { id: 'w1', title: 'Flow one', category: 'Alpha' }, { id: 'w2', title: 'Flow two', category: 'Beta' }, { id: 'w3', title: 'Flow three', category: 'Gamma' },
  ];
  const wfCats = ['Alpha', 'Beta', 'Gamma'];
  const wf = { moved: [], toNew: [], closed: 0 };
  const noop = () => {};
  H.mount('workflowContextMenu', {
    menu: { type: 'bulk', x: 100, y: 100 }, workflows, selectedWorkflows: ['w1', 'w2'], currentMachineId: 'me', categories: wfCats,
    onClose: () => { wf.closed += 1; }, onBulkMove: (c) => wf.moved.push(c), onBulkMoveToNew: (q) => wf.toNew.push(q),
    onExportBase64: noop, onExportJson: noop, onBulkDelete: noop, onDuplicate: noop, onDelete: noop, onAddAIContext: noop, onShare: noop, onStopSharing: noop,
    onManagePermissions: noop, onShareMany: noop, onStopSharingMany: noop, onManageManyPermissions: noop,
  });
  ({ row, sub } = await openSubmenu());
  check('section 5: workflows, the selection\'s context menu: the same submenu (search, the categories, Create New)',
    !!sub && sub.classList.contains('sc-submenu') && !!sub.querySelector('input[placeholder="Search categories..."]') && same(entries(sub), [...wfCats, 'Create New']) && dialogs() === 0, JSON.stringify(entries(sub)));
  setInput(sub.querySelector('input'), 'gam');
  await waitFor(() => same(entries(sub), ['Gamma', 'Create New']));
  entry(sub, 'Gamma').click();
  check('section 5: ...picking hands the category to onBulkMove and closes the menu', same(wf.moved, ['Gamma']) && wf.closed === 1 && wf.toNew.length === 0);
  setInput(sub.querySelector('input'), ' Fresh ');
  entry(sub, 'Create New').click();
  check('section 5: ..."Create New" hands the search text to onBulkMoveToNew (the page asks for the name)', same(wf.toNew, ['Fresh']) && same(wf.moved, ['Gamma']) && wf.closed === 2);
  H.unmount(); await sleep(30);

  const wl = { moved: [], toNew: [], closed: 0 };
  H.mount('workflowListMenu', {
    anchorRect: { top: 10, bottom: 30, left: 200, right: 230 }, selectionMode: true, hasSelection: true, categories: wfCats, selectedItems: [workflows[1]],
    onClose: () => { wl.closed += 1; }, onBulkMove: (c) => wl.moved.push(c), onBulkMoveToNew: (q) => wl.toNew.push(q), onBulkDelete: noop,
  });
  ({ row, sub } = await openSubmenu({ hover: false }));
  check('section 5: workflows, the list\'s menu while selecting: the same submenu, without the category the selection is in',
    !!sub && same(entries(sub), ['Alpha', 'Gamma', 'Create New']) && dialogs() === 0, JSON.stringify(entries(sub)));
  entry(sub, 'Alpha').click();
  check('section 5: ...picking hands the category to onBulkMove and closes the menu', same(wl.moved, ['Alpha']) && wl.closed === 1);
  H.unmount(); await sleep(30);

  const boards = [
    { id: 1, title: 'Board one', category: 'Alpha', updatedAt: 3 }, { id: 2, title: 'Board two', category: 'Beta', updatedAt: 2 }, { id: 3, title: 'Board three', category: 'Gamma', updatedAt: 1 },
  ];
  window.localStorage.setItem('expandedKanbanCategories', JSON.stringify(['Alpha', 'Beta', 'Gamma']));
  const kb = { moved: [], toNew: [] };
  H.mount('kanbanList', {
    boards, currentBoardId: null, currentMachineId: 'me', selectionMode: true, selectedBoards: [1, 2],
    onBoardClick: noop, onBoardCreate: noop, onBoardDelete: noop, onToggleSelectionMode: noop, onToggleBoardSelection: noop, onBulkDelete: noop,
    onBulkMove: (c) => kb.moved.push(c), onBulkMoveToNew: (q) => kb.toNew.push(q),
  });
  const boardRow = await waitFor(() => Array.from(document.querySelectorAll('span, div')).find((el) => el.children.length === 0 && el.textContent === 'Board one'));
  check('section 5: the real KanbanBoardList mounted with the boards', !!boardRow);
  mouse(boardRow, 'contextmenu');
  ({ row, sub } = await openSubmenu());
  check('section 5: kanban, the selected boards\' menu: the same submenu (search, the board categories, Create New)',
    !!sub && sub.classList.contains('sc-submenu') && !!sub.querySelector('input[placeholder="Search categories..."]') && same(entries(sub), ['Alpha', 'Beta', 'Gamma', 'Create New']) && dialogs() === 0, JSON.stringify(entries(sub)));
  entry(sub, 'Gamma').click();
  check('section 5: ...picking hands the category to onBulkMove and closes the menu', same(kb.moved, ['Gamma']) && await waitFor(() => !moveRow()) && dialogs() === 0);
  mouse(boardRow, 'contextmenu');
  ({ sub } = await openSubmenu());
  setInput(sub.querySelector('input'), 'Later');
  entry(sub, 'Create New').click();
  check('section 5: ..."Create New" hands the search text to onBulkMoveToNew', same(kb.toNew, ['Later']) && same(kb.moved, ['Gamma']));
  H.unmount(); await sleep(30);

  // the name dialog the Workflows and Kanban pages open for "Create New"
  const named = [];
  let closed = 0;
  H.mount('nameDialog', { isOpen: true, title: 'New Category', label: 'Category name', confirmText: 'Create and Move', initialValue: 'Later', testId: 'bulk-new-category',
    onConfirm: async (name) => { named.push(name); }, onClose: () => { closed += 1; } });
  const dialogInput = await waitFor(() => document.querySelector('[data-testid="bulk-new-category-input"]'));
  check('section 5: the name dialog opens prefilled with the search text', !!dialogInput && dialogInput.value === 'Later');
  setInput(dialogInput, '  Later on ');
  await sleep(30);
  document.querySelector('[data-testid="bulk-new-category-confirm"]').click();
  check('section 5: ...confirming hands over the trimmed name once and closes', await waitFor(() => closed === 1) && same(named, ['Later on']));
  H.unmount(); await sleep(30);

  // =====================================================================
  // Section 6: the submenu stays inside the window
  // =====================================================================
  const VW = window.innerWidth; const VH = window.innerHeight;
  const many = Array.from({ length: 200 }, (_, i) => `Category ${String(i + 1).padStart(3, '0')}`);
  const picked = [];
  const SUB = { width: 220, height: 0 };
  let rowRect = null;
  rectOf = (el) => {
    if (el.classList?.contains('sc-submenu')) return { left: parseFloat(el.style.left) || 0, top: parseFloat(el.style.top) || 0, width: SUB.width, height: el.style.maxHeight ? Math.min(SUB.height, parseFloat(el.style.maxHeight)) : SUB.height };
    if (el.getAttribute?.('data-testid') === 'probe-move') return rowRect;
    return null;
  };
  const place = async ({ at, height, mobile = false }) => {
    H.unmount(); await sleep(30);
    if (mobile) document.documentElement.setAttribute('data-mobile', 'true'); else document.documentElement.removeAttribute('data-mobile');
    rowRect = at; SUB.height = height;
    H.mount('submenu', { label: 'Move to Category', categories: many, testId: 'probe-move', onSelect: (c) => picked.push(c), onCreateNew: () => {} });
    const host = await waitFor(() => document.querySelector('[data-testid="probe-move"]'));
    mouse(host, 'mouseover', { relatedTarget: document.body });
    const el = await waitFor(() => document.querySelector('[data-testid="probe-move-submenu"]'));
    await sleep(60);
    return { el, left: parseFloat(el.style.left), top: parseFloat(el.style.top), maxHeight: el.style.maxHeight ? parseFloat(el.style.maxHeight) : null };
  };
  check('section 6: the test window has a size', VW >= 600 && VH >= 400, `${VW}x${VH}`);
  // room on the right and below: beside the row, at its top, uncapped
  let p = await place({ at: { left: 100, top: 100, width: 180, height: 32 }, height: 300 });
  check('section 6: with room, the submenu opens at the row\'s right edge and top, uncapped', p.left === 280 && p.top === 100 && p.maxHeight === null && p.el.dataset.placement === 'right', JSON.stringify([p.left, p.top, p.maxHeight]));
  const list = p.el.querySelector('[data-testid="probe-move-list"]');
  check('section 6: 200 categories are all there, in a list that scrolls inside the submenu (capped height, may shrink)',
    entries(p.el).length === 201 && list.querySelectorAll('button[role="menuitem"]').length === 200
    && ['max-h-56', 'min-h-0', 'overflow-y-auto'].every((c) => list.classList.contains(c)) && p.el.classList.contains('flex') && p.el.classList.contains('flex-col'), list.className);
  check('section 6: the search box and "Create New" are outside the scrolling list (they stay in reach)',
    !list.contains(p.el.querySelector('input')) && !list.contains(entry(p.el, 'Create New')) && entry(p.el, 'Create New').classList.contains('shrink-0'));
  entry(p.el, 'Category 200').click();
  check('section 6: the last of 200 categories can be picked', same(picked, ['Category 200']));
  // the row near the right edge: the submenu flips to the row's left
  p = await place({ at: { left: VW - 200, top: 100, width: 180, height: 32 }, height: 300 });
  check('section 6: near the right edge the submenu flips to the left of the row, inside the window', p.left === VW - 200 - SUB.width && p.left >= 0 && p.left + SUB.width <= VW && p.el.dataset.placement === 'left', String(p.left));
  // the row near the bottom: moved up, whole
  p = await place({ at: { left: 100, top: VH - 40, width: 180, height: 32 }, height: 300 });
  check('section 6: near the bottom edge the submenu moves up and stays whole', p.top + 300 <= VH && p.top >= 0 && p.maxHeight === null, JSON.stringify([p.top, p.maxHeight]));
  // a submenu taller than the window: capped to it, the list scrolling (not the submenu itself)
  p = await place({ at: { left: 100, top: VH - 40, width: 180, height: 32 }, height: VH + 400 });
  check('section 6: taller than the window: capped inside it', p.maxHeight !== null && p.top >= 0 && p.top + p.maxHeight <= VH, JSON.stringify([p.top, p.maxHeight, VH]));
  check('section 6: ...and it is the list that scrolls: the submenu itself gets no scrollbar of its own', p.el.style.overflowY !== 'auto' && p.el.querySelector('[data-testid="probe-move-list"]').classList.contains('min-h-0'));
  // the phone: the full-width sheet of src/mobile.css under the row; the shared placement stands aside
  p = await place({ at: { left: 20, top: 100, width: 300, height: 44 }, height: 300, mobile: true });
  check('section 6: on a phone the submenu is the full-width sheet under its row (left 12, below the row), not placed beside it',
    p.left === 12 && p.top === 148 && p.maxHeight === null && !p.el.dataset.placement && p.el.classList.contains('sc-submenu'), JSON.stringify([p.left, p.top]));
  document.documentElement.removeAttribute('data-mobile');
  H.unmount(); await sleep(30);
  rectOf = null;

  // one document's menu and the selection's menu in the real sidebar: both placed the same way, at the right edge
  rectOf = (el) => {
    if (el.classList?.contains('sc-submenu')) return { left: parseFloat(el.style.left) || 0, top: parseFloat(el.style.top) || 0, width: SUB.width, height: el.style.maxHeight ? Math.min(SUB.height, parseFloat(el.style.maxHeight)) : SUB.height };
    if (el.tagName === 'DIV' && el.firstElementChild?.getAttribute?.('aria-haspopup') === 'menu') return { left: VW - 190, top: VH - 60, width: 180, height: 32 };
    return null;
  };
  SUB.height = VH + 200;
  window.localStorage.setItem('expandedDocumentCategories', JSON.stringify(sbCats));
  for (const [what, selected, title] of [['one document', [], 'Note four'], ['a selection', [11, 13], 'Note one']]) {
    H.mount('sidebar', { ...sidebarProps(selected), categories: [...sbCats, ...many] });
    await waitFor(() => rowSpan(title));
    mouse(rowSpan(title), 'contextmenu');
    ({ sub } = await openSubmenu());
    await sleep(60);
    const left = parseFloat(sub.style.left); const top = parseFloat(sub.style.top); const cap = parseFloat(sub.style.maxHeight);
    check(`section 6: ${what} in the sidebar, the menu at the window's corner with 200+ categories: the submenu flips left and is capped inside the window`,
      left === VW - 190 - SUB.width && top >= 0 && top + cap <= VH && sub.style.overflowY !== 'auto' && entries(sub).length > 200, JSON.stringify([left, top, cap]));
    H.unmount(); await sleep(30);
  }
  rectOf = null;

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
