#!/usr/bin/env node
/**
 * The side preview's parts that run without a browser (src/utils/sidePreview.js; the live behaviour is in
 * tests/tab-side-preview-live.test.mjs and tests/tab-side-preview-electron.test.mjs):
 *
 *   1. the preview tabs' state: opening adds one tab per document and pane (a second request only shows it),
 *      closing removes it, a preview lives only while its document is a tab of the OPPOSITE pane (the lifecycle:
 *      a closed, deleted or moved-over source closes it; nothing else does), stored values are made whole;
 *   2. what a pane shows: the chosen preview while the pane's editor holds the document it held then (or is
 *      still loading), the editor once it holds another, a preview whenever the pane has no document tab;
 *   3. the pace: a short document follows the typing, a long one waits for a pause, a huge one waits as long
 *      as the ordinary preview does for a collaborator's edits;
 *   4. the live text: an editor registers, a preview reads and listens; nothing is called without a listener;
 *   5. the wiring, read from the sources: the menu item is the shared ContextMenuItem, offered only where panes
 *      can be split; the toolbar's Preview button and the menu's "Preview" are what they were; the side preview
 *      is the editor's own preview (no second renderer).
 *
 * Run: node tests/tab-side-preview.test.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(REPO, rel), 'utf8');
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail !== '' ? ' | ' + String(detail).slice(0, 600) : ''}`); if (!ok) failed++; };

const sp = await import(path.join(REPO, 'src', 'utils', 'sidePreview.js'));
const {
  activeSidePreview, closeSidePreview, emptySidePreviews, hasLiveListeners, hasLiveSource, isPreviewTabId, normalizeSidePreviews,
  notifyLiveScroll, notifyLiveText, openSidePreview, otherPane, previewTabId, pruneSidePreviews, readLiveCaretLine, readLiveText, readLiveTopLine,
  registerLiveSource, showPaneEditor, sidePreviewSchedule, subscribeLive, SIDE_PREVIEW_LIVE_CHARS,
} = sp;

// ---- 1. the state
check('previewTabId is a string no document id equals; isPreviewTabId tells them apart', previewTabId(7) === 'preview:7' && isPreviewTabId('preview:7') && !isPreviewTabId(7) && !isPreviewTabId('7') && !isPreviewTabId(null));
check('otherPane', otherPane('left') === 'right' && otherPane('right') === 'left');
let s = emptySidePreviews();
s = openSidePreview(s, 'right', 1, null);
check('opening a preview adds its tab to the pane and puts it in front', JSON.stringify(s.right) === JSON.stringify({ ids: [1], active: 1, over: null }) && s.left.ids.length === 0, JSON.stringify(s));
s = openSidePreview(s, 'right', 2, 9);
check('a second document: a second tab, in front, remembering the document the pane\'s editor held', JSON.stringify(s.right) === JSON.stringify({ ids: [1, 2], active: 2, over: 9 }), JSON.stringify(s.right));
const again = openSidePreview(s, 'right', 1, 9);
check('the same document again: shown, never a duplicate tab', JSON.stringify(again.right) === JSON.stringify({ ids: [1, 2], active: 1, over: 9 }), JSON.stringify(again.right));
check('... also when the id comes back as a string (a tab id read from the DOM or storage)', openSidePreview(s, 'right', '1', 9).right.ids.length === 2);
check('closing the preview in front leaves the pane to its editor; the other tab stays', JSON.stringify(closeSidePreview(again, 'right', 1).right) === JSON.stringify({ ids: [2], active: null, over: null }));
check('closing a preview behind keeps what is in front', JSON.stringify(closeSidePreview(again, 'right', 2).right) === JSON.stringify({ ids: [1], active: 1, over: 9 }));
check('closing one that is not there changes nothing (the same object)', closeSidePreview(again, 'left', 1) === again);
check('showPaneEditor keeps the tabs and clears the front; without a front it is the same object', JSON.stringify(showPaneEditor(again, 'right').right) === JSON.stringify({ ids: [1, 2], active: null, over: null }) && showPaneEditor(emptySidePreviews(), 'left').left.active === null && (() => { const e = emptySidePreviews(); return showPaneEditor(e, 'left') === e; })());

// the lifecycle: bound to the document being a tab of the opposite pane
const both = openSidePreview(openSidePreview(emptySidePreviews(), 'right', 1, null), 'left', 5, 1);
check('a preview stays while its document is a tab of the opposite pane (the same object: nothing to store)', pruneSidePreviews(both, { left: [1, 2], right: [5] }) === both);
check('the source tab closed (or its document deleted: its tab goes with it): the preview closes', pruneSidePreviews(both, { left: [2], right: [5] }).right.ids.length === 0 && pruneSidePreviews(both, { left: [2], right: [5] }).left.ids.join() === '5');
check('the source tab moved into the preview\'s own pane: the preview closes', pruneSidePreviews(both, { left: [], right: [5, 1] }).right.ids.length === 0);
check('the other pane\'s preview is not touched by it', pruneSidePreviews(both, { left: [2], right: [5] }).left === both.left);
check('a rename or a move to another category is not a reason: ids only', pruneSidePreviews(both, { left: ['1'], right: ['5'] }) === both);
const prunedFront = pruneSidePreviews(openSidePreview(both, 'right', 2, 7), { left: [1], right: [5] });
check('pruning the preview in front clears the front', JSON.stringify(prunedFront.right) === JSON.stringify({ ids: [1], active: null, over: null }), JSON.stringify(prunedFront.right));

check('a stored value is made whole: nothing, garbage, duplicates, an unknown front', JSON.stringify(normalizeSidePreviews(null)) === JSON.stringify(emptySidePreviews()) && JSON.stringify(normalizeSidePreviews('x')) === JSON.stringify(emptySidePreviews()) && JSON.stringify(normalizeSidePreviews({ left: { ids: [3, 3, null, 4], active: 8, over: 2 }, right: 5 })) === JSON.stringify({ left: { ids: [3, 4], active: null, over: null }, right: { ids: [], active: null, over: null } }));

// ---- 2. what a pane shows
const pane = { ids: [1, 2], active: 2, over: 9 };
check('no previews: the editor', activeSidePreview({ ids: [], active: null, over: null }, { documentTabs: 3, paneDocumentId: 9 }) === null);
check('the chosen preview while the pane\'s editor holds the document it held then', activeSidePreview(pane, { documentTabs: 2, paneDocumentId: 9 }) === 2);
check('... and while that editor is still loading (a reload): the preview stays in front', activeSidePreview(pane, { documentTabs: 2, paneDocumentId: null }) === 2);
check('another document in the pane\'s editor (one was opened): the editor shows', activeSidePreview(pane, { documentTabs: 2, paneDocumentId: 4 }) === null);
check('a pane that had no document when the preview took it: a document opened there shows', activeSidePreview({ ids: [1], active: 1, over: null }, { documentTabs: 1, paneDocumentId: 4 }) === null);
check('no preview chosen: the editor', activeSidePreview({ ids: [1], active: null, over: null }, { documentTabs: 1, paneDocumentId: 4 }) === null);
check('a pane with previews and no document tab shows a preview whatever was chosen', activeSidePreview({ ids: [1, 2], active: null, over: null }, { documentTabs: 0 }) === 1 && activeSidePreview(pane, { documentTabs: 0, paneDocumentId: null }) === 2);

// ---- 3. the pace
const short = sidePreviewSchedule(2000); const edge = sidePreviewSchedule(SIDE_PREVIEW_LIVE_CHARS); const long = sidePreviewSchedule(SIDE_PREVIEW_LIVE_CHARS + 1); const huge = sidePreviewSchedule(3000000);
check('a short document follows the typing: at most one render per interval, not waiting for a pause', short.trailing === false && short.wait >= 50 && short.wait <= 250 && edge.trailing === false, JSON.stringify({ short, edge }));
check('a long document, before any update of it was measured: its first update comes within a third of a second of typing (not only after the pause)', long.trailing === false && long.wait >= 250 && long.wait <= 400, JSON.stringify(long));
check('once measured, the pace follows the cost of an update, whatever the length: a cheap one (block by block) follows the typing closely, a dearer one less often, a heavy one only after the pause', (() => { const cheap = sidePreviewSchedule(120000, 4); const mid = sidePreviewSchedule(120000, 25); const heavy = sidePreviewSchedule(120000, 90); const shortHeavy = sidePreviewSchedule(2000, 90); return cheap.trailing === false && cheap.wait <= 100 && mid.trailing === false && mid.wait >= 120 && mid.wait > cheap.wait && heavy.trailing === true && heavy.wait >= 250 && shortHeavy.trailing === true; })(), JSON.stringify([sidePreviewSchedule(120000, 4), sidePreviewSchedule(120000, 25), sidePreviewSchedule(120000, 90)]));
check('a very long document not measured yet waits for the pause as before; measured cheap (its text is lexed only where it changed) it follows the typing like any other; measured heavy it waits for a pause twelve times the cost long, two seconds at most', sidePreviewSchedule(3000000).trailing === true && sidePreviewSchedule(3000000).wait === 1500 && sidePreviewSchedule(3000000, 6).trailing === false && sidePreviewSchedule(3000000, 6).wait <= 100 && sidePreviewSchedule(3000000, 90).trailing === true && sidePreviewSchedule(3000000, 90).wait === 1080 && sidePreviewSchedule(3000000, 170).wait === 2000 && sidePreviewSchedule(3000000, 900).wait === 2000, JSON.stringify([sidePreviewSchedule(3000000), sidePreviewSchedule(3000000, 6), sidePreviewSchedule(3000000, 90)]));
check('an update never follows a pause shorter than twice its cost, whatever the cap: one that costs 5 s waits for a 10 s pause, one that costs 15 s for 30 s (a document rendered whole on every update used to run again after every two-second pause); up to a 1 s cost nothing changes', sidePreviewSchedule(60000000, 5000).wait === 10000 && sidePreviewSchedule(60000000, 5000).trailing === true && sidePreviewSchedule(60000000, 15000).wait === 30000 && sidePreviewSchedule(120000, 1000).wait === 2000 && sidePreviewSchedule(120000, 900).wait === 2000 && sidePreviewSchedule(120000, 90).wait === 1080, JSON.stringify([sidePreviewSchedule(60000000, 5000), sidePreviewSchedule(60000000, 15000), sidePreviewSchedule(120000, 1000)]));
check('the cost of a preview\'s updates is reported, read and forgotten per document', (() => { sp.reportSideRenderCost(77, 6.5); const a = sp.sideRenderCost('77'); const none = sp.sideRenderCost(78); sp.forgetSideRenderCost(77); return a === 6.5 && none === null && sp.sideRenderCost(77) === null; })());
check('a huge document not measured yet waits as long as the ordinary preview does for a collaborator\'s edits', huge.trailing === true && huge.wait === 1500 && sidePreviewSchedule(1e9).wait === 2000, JSON.stringify(huge));
check('no size, or nonsense: the short pace', JSON.stringify(sidePreviewSchedule()) === JSON.stringify(short) && JSON.stringify(sidePreviewSchedule('x')) === JSON.stringify(short));

// ---- 4. the live text
check('nothing registered: no source, no listeners, null answers', !hasLiveSource(1) && !hasLiveListeners(1) && readLiveText(1) === null && readLiveTopLine(1) === null && !hasLiveSource(null));
let text = 'one'; let reads = 0;
const unregister = registerLiveSource(1, { readText: () => { reads += 1; return text; }, readTopLine: () => 12, readCaretLine: () => 30 });
notifyLiveText(1); notifyLiveScroll(1, 3);
check('an editor registered and announcing changes with no preview open reads nothing (typing pays nothing)', hasLiveSource(1) && reads === 0);
const events = [];
const off = subscribeLive('1', (e) => events.push(e));
check('a preview listens by the same document, whatever the id\'s type', hasLiveListeners(1) && hasLiveListeners('1') && !hasLiveListeners(2));
notifyLiveText(1); text = 'two'; notifyLiveScroll(1, 40, true); notifyLiveText(2);
check('it hears that document\'s text and scroll announcements, and only that document\'s', JSON.stringify(events) === JSON.stringify([{ type: 'text' }, { type: 'scroll', line: 40, atEnd: true, lines: null }]), JSON.stringify(events));
check('the text is read when the preview asks, as it is then; so are the top line and the caret\'s line', reads === 0 && readLiveText(1) === 'two' && reads === 1 && readLiveTopLine('1') === 12 && readLiveCaretLine(1) === 30 && readLiveCaretLine(2) === null);
const unregister2 = registerLiveSource(1, { readText: () => 'second editor' });
check('a second editor of the same document: announced, and the latest answers', events[events.length - 1].type === 'source' && events[events.length - 1].live === true && readLiveText(1) === 'second editor' && readLiveTopLine(1) === null);
unregister2();
check('it leaves: the first answers again', readLiveText(1) === 'two' && events[events.length - 1].live === true);
unregister();
check('the last editor leaves: announced as not live, no text any more', events[events.length - 1].type === 'source' && events[events.length - 1].live === false && readLiveText(1) === null && !hasLiveSource(1));
off();
const before = events.length; notifyLiveText(1);
check('unsubscribed: nothing more arrives, no listener is left', events.length === before && !hasLiveListeners(1));
const bad = registerLiveSource(3, { readText: () => { throw new Error('gone'); }, readTopLine: () => NaN });
check('a source that throws or answers nonsense reads as null', readLiveText(3) === null && readLiveTopLine(3) === null);
bad();
const offBad = subscribeLive(4, () => { throw new Error('listener'); });
const heard = []; const offGood = subscribeLive(4, (e) => heard.push(e.type));
const consoleError = console.error; console.error = () => {};
notifyLiveText(4);
console.error = consoleError;
check('a failing listener does not stop the others', heard.join() === 'text');
offBad(); offGood();

// ---- 5. the wiring
const page = read('src/components/DocumentsPage.jsx');
const editor = read('src/components/features/documents/DocumentEditor.jsx');
const paneSrc = read('src/components/features/documents/SidePreviewPane.jsx');
const item = page.slice(page.indexOf('testId="tab-preview-other-pane"') - 400, page.indexOf('testId="tab-preview-other-pane"') + 200);
check('the menu item is the shared ContextMenuItem with the two labels by pane', /<ContextMenuItem\s+action="previewSide"\s+label=\{tabContextMenuPane === 'left' \? 'Preview in Right Pane' : 'Preview in Left Pane'\}/.test(item) && /import \{ [^}]*\bContextMenuItem\b[^}]*\} from '\.\/common\/menus\/ContextMenu'/.test(page), item);
check('it is rendered only where panes can be split (not the phone layout, not a narrow window)', /\{splitPanesAvailable && tabContextMenuPane && canPreview\(tabContextMenuTarget\) && \(\s*<ContextMenuItem\s+action="previewSide"/.test(page) && /return !isMobile && !narrow;/.test(read('src/hooks/useSplitPanes.js')) && /PHONE_WIDTH_QUERY/.test(read('src/hooks/useSplitPanes.js')));
check('its icon is one of the shared menu icons', /previewSide: Columns2,/.test(read('src/components/common/menus/menuIcons.js')));
check('the menu\'s "Preview" still only toggles the document\'s own preview (the togglePreviewMode event)', /async function handlePreview\(doc\) \{\s*try \{[^}]*window\.dispatchEvent\(new CustomEvent\('togglePreviewMode', \{\s*detail: \{\s*documentId: doc\.id\s*\}\s*\}\)\);/.test(page));
const toggle = editor.slice(editor.indexOf('const togglePreview = () => {'), editor.indexOf('// The "/" popup: one list'));
check('the toolbar button\'s handler knows nothing of panes or side previews', toggle.length > 200 && !/sidePreview|split|pane/i.test(toggle), toggle.slice(0, 200));
const button = editor.slice(editor.indexOf('data-testid="editor-mode-toggle"') - 120, editor.indexOf('data-testid="editor-mode-toggle"') + 900);
check('the toolbar button is the same button: onClick={togglePreview}, Preview / Edit, aria-pressed', /onClick=\{togglePreview\}/.test(button) && /aria-pressed=\{isPreviewActive\}/.test(button) && /'Edit'/.test(button) && /'Preview'/.test(button) && !/sidePreview/.test(button), button.slice(0, 300));
check('the side preview is the editor\'s own preview, always on, without the toolbar', /const isPreviewActive = !codeMode && \(sidePreview \|\| previewMode \|\| previewAllDocuments\);/.test(editor) && /\{!sidePreview && <div\s+ref=\{attachToolbar\}/.test(editor) && /<DocumentEditor\s+documentId=\{previewTabId\(documentId\)\}\s+sidePreviewOf=\{documentId\}/.test(paneSrc) && /const SidePreviewView = memo\(/.test(paneSrc));
// the eye is the toolbar's Preview button and nothing else: the pane preview - its tab, its header, its view - has none
check('the pane preview uses no eye icon: neither its view nor the tab strip imports or renders one', !/\bEye\b/.test(paneSrc) && !/\bEye\b/.test(read('src/components/features/documents/TabBar.jsx')) && /import \{ FileText \} from 'lucide-react';/.test(paneSrc));
check('... while the toolbar\'s own Preview button keeps its eye', /<Eye size=\{16\} className="text-os-text-primary" \/>/.test(button));
check('no second renderer: SidePreviewPane never calls the markdown pipeline itself', !/processInteractiveMarkdown|dangerouslySetInnerHTML|marked/.test(paneSrc));
check('the editor announces its text and its scrolling, and builds no string for it', /notifyLiveText\(documentId\)/.test(editor) && /hasLiveListeners\(liveId\)/.test(editor) && /registerLiveSource\(documentId, \{/.test(editor));
check('the side previews are stored apart from the panes\' document tabs (which follow the account\'s devices)', /useLocalStorage\(SIDE_PREVIEWS_KEY, emptySidePreviews\(\)\)/.test(page) && sp.SIDE_PREVIEWS_KEY === 'documentSidePreviews');
check('the phone layout shows none and forgets none', /isMobile \? emptySidePreviews\(\) : pruneSidePreviews\(/.test(page) && /if \(isMobile\) return;\s*setStoredSidePreviews/.test(page));

console.log(`\n${failed ? failed + ' check(s) failed' : 'All checks passed'}`);
process.exit(failed ? 1 : 0);
