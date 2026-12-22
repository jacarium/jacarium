import { lazy, Suspense, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  AlignCenter, AlignLeft, AlignRight, ArrowDownAZ, ArrowDownToLine, ArrowDownZA, ArrowRightToLine, Bold, ChartColumn, Check, ChevronDown, ClipboardPaste, Copy, CornerDownLeft, DecimalsArrowLeft, DecimalsArrowRight, DollarSign, Ellipsis,
  Eraser, Eye, EyeOff, Funnel, FunnelX, Grid2x2, Italic, Loader2, Pencil, Percent, Pin, PinOff, Plus, Redo2, Scissors, SquareDashedMousePointer, Strikethrough, TableCellsMerge, TableCellsSplit, Undo2, Upload, WrapText, X,
} from 'lucide-react';
import ToolbarButton, { TOOLBAR_BUTTON, ToolbarSeparator } from '../documents/ToolbarButton';
import ToolbarMenu from '../documents/ToolbarMenu';
import { useRovingToolbar, useToolbarMenu } from '../../../hooks/toolbarMenu';
import { useContextMenu } from '../../../hooks/useContextMenu';
import { useLongPress } from '../../../hooks/useLongPress';
import { settleRows, stopPanelSlide, takePanelGhost } from '../../../utils/panelMotion';
import ContextMenu, { ContextMenuDivider, ContextMenuItem } from '../../common/menus/ContextMenu';
import NoticeBanner, { NoticeBannerAction } from '../../common/NoticeBanner';
import StatusBarItems from '../../common/StatusBarItems';
import NameDialog from '../../common/modals/NameDialog';
import ConfirmationModal from '../../common/ConfirmationModal';
import { EmptyState } from '../../ui';
import { Note } from '../../ui/primitives';
import { useNotifications } from '../../../contexts/NotificationContext';
import { useMobile } from '../../../contexts/MobileContext';
import { useLocalStorage } from '../../../hooks/useLocalStorage';
import ResizableSidebar from '../../ResizableSidebar';
import { copyToClipboard } from '../../../utils/markdownToJira';
import { clipboardReadIsSilent, clipboardShortcuts, pasteShortcutHint, readClipboardText } from '../../../utils/editorClipboard';
import { isDocumentOwner } from '../../../utils/cloudDocuments';
import { SHEET_ICON } from '../../../utils/fileTypeIcons';
import { SHEET_LIMITS, cellKey, chartsOf, colName, frozenLine, hiddenLines, newChartId, rangeName, serializeSheet, sheetRows, usedCells, usedExtent } from '../../../utils/sheets/model.js';
import { createCalc } from '../../../utils/sheets/recalc.js';
import { UNDO, isHuge, isLargeSheet, openingPlan, pendingSheets, readSheetHere, readSheetInBackground, serializeNow, serializeSteps, survey } from '../../../utils/sheets/large.js';
import { formulaRefs, formulaSpans, quoteSheetName, referencePlace } from '../../../utils/sheets/formula.js';
import { editText, formatValue } from '../../../utils/sheets/format.js';
import { parseCsv } from '../../../utils/sheets/csv.js';
import { criterionOf, distinctValues, hiddenRows } from '../../../utils/sheets/filter.js';
import { downloadTabCsv } from '../../../utils/sheets/exportFiles.js';
import { importedName, importedTab } from '../../../utils/sheets/csvImport.js';
import { chartData, chartDefaults, growsByDefault } from '../../../utils/sheets/chart.js';
import { anchorOf, expandRange, isOneCell, mergeAt, mergesIn } from '../../../utils/sheets/merges.js';
import * as ops from '../../../utils/sheets/ops.js';
import SheetGrid from './SheetGrid';
import SheetCsvImportModal from './SheetCsvImportModal';
import SheetFilterPopover from './SheetFilterPopover';
import SheetFunctionPicker from './SheetFunctionPicker';
import SheetFormulaAssist from './SheetFormulaAssist';
import { acceptFunction } from '../../../utils/sheets/formulaAssist.js';
import { completeFormula } from '../../../utils/sheets/formulaComplete.js';
import { checkFormula, markProblems } from '../../../utils/sheets/formulaCheck.js';

const SheetCharts = lazy(() => import('./SheetCharts'));
/** A pane narrower than this has its charts under the grid, as a phone has (beside it there is no room for both). */
const CHARTS_BESIDE_FROM = 640;
// (what the panel's width is remembered under, beside the grid - and what its closing is known by, under it)
const CHARTS_WIDTH_KEY = 'sheetChartsWidth';
const CHARTS_STACKED_KEY = 'sheetChartsStacked';

/**
 * The editor of a Sheet - of a Local Database record and of a .jsheet file alike: it is handed the sheet's TEXT
 * (`content`, the JSON of src/utils/sheets/model.js) and answers every change with the new text
 * (`onContentChange`, shaped like the Markdown editor's change event). So the Documents page saves a sheet with
 * the machinery it has for every document - the debounced save of a record, a file's auto-save rule, its
 * unsaved marker, its buffer, Keep mine / Reload theirs - and this component knows nothing of where the sheet
 * is kept.
 *
 * The text is read strictly (readSheet). One that cannot be read is NOT opened and never written back: the
 * pane says why.
 *
 * Shared parts: the editor toolbar's buttons, menus and roving focus (ToolbarButton, ToolbarMenu,
 * useRovingToolbar), the notice strip, the context menu, the name and confirmation dialogs, the app's import
 * dialog (Import CSV), and the windowing of the Files tree for the grid (SheetGrid).
 *
 * CHARTS (SheetCharts): a tab's charts are kept with it (model.js `charts`) and shown in a panel beside the grid -
 * under it on a phone and in a narrow pane - that stays while the sheet is worked on: each chart is drawn from the
 * recalculated values, so it follows every change. The toolbar's Charts button shows and hides the panel (there is
 * no chart dialog); "New chart from selection" - in the panel, and in a cell's menu - makes a chart of the selection
 * (of the table around a single cell); making, changing and deleting a chart are one undo step each. Whether the
 * panel shows and how wide it is are remembered in this browser, as the app's other panels are.
 *
 * Keys (the grid has the focus): arrows move, Shift extends; Tab / Enter move on; F2 or typing edits; Escape
 * leaves the edit; while editing (in the cell or in the formula bar - both grow with their lines) Alt+Enter
 * (Option+Enter on a Mac) or Ctrl+Enter puts a LINE BREAK into the text, and Enter / Shift+Enter / Tab still
 * finish; Alt+Down on a filter's header cell opens its dropdown; the Context Menu key or Shift+F10 opens the
 * menu of the active cell, and of a tab that has the focus; Delete clears; Cmd/Ctrl+Z / Shift+Z (Y) undo and redo; Cmd/Ctrl+B / I; Cmd/Ctrl+A all;
 * Cmd/Ctrl+D fills down and Cmd/Ctrl+R fills right (see fillDown below - on a sheet that can be changed and with the
 * grid focused only: everywhere else Cmd/Ctrl+R is the desktop menu's Reload);
 * copy, cut and paste carry the range as tab-separated text through the clipboard EVENT (no clipboard
 * permission is asked for, and nothing is read from the clipboard but what a paste hands over). Paste chosen from
 * a menu has no clipboard event: it takes the cells copied in this window, or reads the clipboard (pasteFromMenu).
 */

// A large sheet's text (large.js) is written this long after its last change, in steps of this many milliseconds.
const WRITE_AFTER_MS = 400;
const WRITE_STEP_MS = 12;
/** The undo steps that are kept: the last `steps`, as far back as `cells` changed cells and `whole` whole-tab steps go (the last one always). */
function trimHistory(list, limits) {
  let cells = 0; let whole = 0; let from = list.length;
  while (from > 0 && list.length - from < limits.steps) {
    const entry = list[from - 1];
    cells += ops.patchSize(entry.patches); whole += entry.whole ? 1 : 0;
    if (from < list.length && (cells > limits.cells || whole > limits.whole)) break;
    from -= 1;
  }
  return from === 0 ? list : list.slice(from);
}
const NO_HISTORY = { past: [], future: [] };
const NO_VALUES = [];
const NO_CELLS = new Map();
// Whether the cells copied last in this window (ops.lastCopy) are still what the clipboard holds, as far as the page
// can tell without reading it: not once the window lost the focus (another app or tab may have copied since) or
// something else of the page was copied or cut. Only a menu's Paste asks - Cmd/Ctrl+V compares the pasted text itself.
const copyKept = { inDoubt: false };
const doubtCopy = () => { copyKept.inDoubt = true; };
const trustCopy = () => { copyKept.inDoubt = false; };
const isMac = () => typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent || '');
const A1 = Object.freeze({ row: 0, col: 0 });
const MENU_LABELS = { cell: 'Cell actions', column: 'Column actions', row: 'Row actions', tab: 'Tab actions' };

/** A toolbar button that opens a menu (`menu`: useToolbarMenu; destructured - see DocumentEditor's ToolbarMenuButton). */
function MenuButton({ menu, ...props }) {
  const { anchor, toggle, open } = menu;
  return <ToolbarButton {...props} attach={anchor} expanded={open} onClick={toggle} />;
}
function Menu({ menu, onClosed = null, ...props }) {
  const { anchor, close, open } = menu;
  return <ToolbarMenu open={open} onClose={() => { close(); if (onClosed) onClosed(); }} anchorRef={anchor} {...props} />;
}

/**
 * The field a cell's text is typed into - in the cell, and the formula bar: a textarea that is as high as its
 * lines (one, to begin with), up to the height its class allows; past that it scrolls inside. `wrapped`: long
 * lines are broken within its width (a cell with Wrap text); else they run on, as the cell shows them. `grow`
 * false: one line whatever it holds (the formula bar while nothing is typed into it: moving over the cells does
 * not move the grid up and down).
 */
function GrowingField({ value, wrapped = false, grow = true, attach = null, autoFocus = false, ...props }) {
  const field = useRef(null);
  // (a field that opens with the key that was typed: the caret after it - a textarea would put it before)
  useLayoutEffect(() => {
    const el = field.current;
    if (!el || !autoFocus) return;
    el.focus({ preventScroll: true });
    el.setSelectionRange(el.value.length, el.value.length);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when it opens
  }, []);
  useLayoutEffect(() => {
    const el = field.current;
    if (!el) return;
    el.style.height = 'auto';
    if (grow) el.style.height = `${el.scrollHeight + (el.offsetHeight - el.clientHeight)}px`;
    else el.scrollTop = 0;
  }, [value, wrapped, grow]);
  return <textarea ref={(el) => { field.current = el; if (attach) attach(el); }} rows={1} wrap={wrapped ? 'soft' : 'off'} value={value} {...props} />;
}

/** A tab of the sheet at the bottom: a click shows it, a right click - a finger held on it, the Context Menu key - opens its menu. */
function SheetTab({ name, selected, editing = false, onShow, onPress = null, onRename, onMenu }) {
  const press = useLongPress(onMenu);
  return (
    <button
      type="button" role="tab" aria-selected={selected} aria-haspopup="menu" data-testid="sheet-tab" data-tab-name={name} data-editing={editing ? 'true' : undefined}
      onMouseDown={onPress} onClick={onShow} onDoubleClick={onRename} onContextMenu={onMenu}
      onKeyDown={(e) => {
        if (e.key !== 'ContextMenu' && !(e.shiftKey && e.key === 'F10')) return;
        const rect = e.currentTarget.getBoundingClientRect();
        onMenu({ clientX: rect.left + 8, clientY: rect.top, preventDefault: () => e.preventDefault(), stopPropagation: () => e.stopPropagation() });
      }}
      {...press}
      className={`px-4 py-2 text-sm whitespace-nowrap border-r border-os-border border-t-2 transition-colors focus:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-os-blue/40 ${selected ? 'bg-os-card text-os-text-primary border-t-os-blue' : 'text-os-text-secondary hover:bg-os-card border-t-transparent'}`}
    >
      {name}
    </button>
  );
}

export default function SheetEditor({ documentId, document: sheetDocument = null, title = '', content, onContentChange, pendingKey = null, locked = false, fileConflict = null, onResolveFileConflict, statusActive = true }) {
  const { addNotification } = useNotifications();
  const { isMobile } = useMobile();
  const [extending, setExtending] = useState(false);   // the phone's "Select a range": the next cell tapped ends it
  // A sheet shared with the team: its owner and the members with Read & Write edit it, the others read it (the
  // rule of a shared document, src/utils/cloudDocuments.js).
  const shared = !!(sheetDocument && sheetDocument.inCloud);
  const [mayWrite, setMayWrite] = useState(!shared);
  useEffect(() => {
    let current = true;
    isDocumentOwner(shared ? sheetDocument : null).then((yes) => { if (current) setMayWrite(yes); }).catch(() => { if (current) setMayWrite(false); });
    return () => { current = false; };
  }, [shared, sheetDocument]);
  const gridId = `sheet-${useId().replace(/[^A-Za-z0-9_-]/g, '')}`;
  // A long text, or a sheet in Large document mode, opens behind a notice (large.js openingPlan): `opening` holds
  // the text that is being read. Every other sheet is read here, at once, as it always was.
  const initial = useMemo(() => {
    const plan = openingPlan(content);
    if (plan.deferred) return { sheet: null, error: null, hints: null, opening: { text: content, rows: plan.rows, background: plan.background } };
    const read = readSheetHere(content);
    return { ...read, hints: survey(read.sheet), opening: null };
  }, []);   // eslint-disable-line react-hooks/exhaustive-deps -- the first text only; later texts go through the block below
  const [opening, setOpening] = useState(initial.opening);
  const [sheet, setSheet] = useState(initial.sheet);
  const [error, setError] = useState(initial.error);
  const [tabIndex, setTabIndex] = useState(initial.sheet ? initial.sheet.active : 0);
  const [selection, setSelection] = useState({ anchor: A1, focus: A1 });
  const [editing, setEditing] = useState(null);   // { row, col, draft, from: 'cell' | 'bar', tabId: the tab of the cell }
  // The undo history: a step is { sheet: the sheet before, tabIndex, selection, changes: the cells the step changed
  // (for the recalculation; null: anything), patches: what those cells were, when the sheet is changed in place (a
  // large sheet - ops.js record), whole: the step replaced a tab's cells altogether }.
  const [history, setHistory] = useState(NO_HISTORY);
  const selections = useRef(new Map());   // tab id -> its selection, while this pane is open
  // What goes with the sheet and is not state: its calculation (recalc.js: kept, and updated by what a change
  // touched), the hints it is built from (what whoever read the sheet counted), and the text that is still to be
  // written (a large sheet's - `write`).
  const [engine] = useState(() => ({ calc: null, hints: initial.hints, hintsFor: initial.sheet, write: { sheet: null, active: 0, timer: 0, steps: null }, take: null }));
  // The text changed under the editor (the file was reloaded, a sync brought another version, the tab's buffer
  // was put back): read it again. A text this editor itself produced (`ownText`) is not read back.
  const [ownText, setOwnText] = useState(content);
  const [seenText, setSeenText] = useState(content);
  if (content !== seenText) {
    setSeenText(content);
    if (content !== ownText) {
      setOwnText(content);
      setEditing(null); setHistory(NO_HISTORY);
      // (a text of this editor's that was still to be written is of the sheet that is replaced)
      clearTimeout(engine.write.timer); engine.write.sheet = null; engine.write.steps = null; pendingSheets.clear(pendingKey, engine.takeForPage);
      const plan = openingPlan(content);
      if (plan.deferred) { setOpening({ text: content, rows: plan.rows, background: plan.background }); setSheet(null); setError(null); }
      else {
        const next = readSheetHere(content);
        engine.hints = survey(next.sheet); engine.hintsFor = next.sheet;
        setOpening(null); setSheet(next.sheet); setError(next.error);
        if (next.sheet) { setTabIndex(Math.min(tabIndex, next.sheet.tabs.length - 1)); setSelection({ anchor: A1, focus: A1 }); }
      }
    }
  }
  // The notice is painted, then the text is read: on the background thread (the window answers meanwhile), or
  // here where there is none.
  useEffect(() => {
    if (!opening) return undefined;
    const signal = { cancelled: false };
    let frame = 0; let timer = 0; let late = 0; let started = false;
    const read = async () => {
      if (started || signal.cancelled) return;
      started = true;
      let answer = opening.background ? await readSheetInBackground(opening.text, signal) : null;
      if (signal.cancelled) return;
      if (!answer) answer = readSheetHere(opening.text);
      engine.hints = survey(answer.sheet, { known: answer.known }); engine.hintsFor = answer.sheet;
      setSheet(answer.sheet); setError(answer.error); setOpening(null);
      if (answer.sheet) { setTabIndex(Math.min(answer.sheet.active || 0, answer.sheet.tabs.length - 1)); setSelection({ anchor: A1, focus: A1 }); }
    };
    frame = requestAnimationFrame(() => { timer = setTimeout(read, 0); });
    late = setTimeout(read, 300);   // (a window in the background paints no frame)
    return () => { signal.cancelled = true; cancelAnimationFrame(frame); clearTimeout(timer); clearTimeout(late); };
  }, [opening, engine]);

  const readOnly = locked || !sheet || !mayWrite;
  const tab = sheet ? sheet.tabs[Math.min(tabIndex, sheet.tabs.length - 1)] : null;
  // (the calculation of THIS sheet: a change has updated it already - commit, travel; anything else builds it)
  if (sheet && (!engine.calc || engine.calc.sheet !== sheet)) engine.calc = createCalc(sheet, engine.hintsFor === sheet ? engine.hints : null);
  if (!sheet) engine.calc = null;
  const computed = sheet ? engine.calc.values : NO_VALUES;
  const values = tab ? computed[Math.min(tabIndex, sheet.tabs.length - 1)] : NO_CELLS;

  const say = (message) => addNotification({ type: 'error', title: 'Sheet', message });
  const focusGrid = () => { const el = window.document.getElementById(gridId); if (el) el.focus({ preventScroll: true }); };

  /** A change of the sheet: into the undo history, and out as the document's new text. */
  const deliver = (text) => { setOwnText(text); onContentChange({ target: { value: text } }); };
  // A large sheet's text is not written with every change: a moment after the last one, in steps the window
  // answers between. Until it is, the page can have it at once (pendingSheets - it asks before it saves or
  // leaves the sheet), and so can this editor (the window is left).
  const takeText = () => {
    const w = engine.write;
    if (!w.sheet) return null;
    clearTimeout(w.timer);
    const text = serializeNow({ ...w.sheet, active: w.active });
    w.sheet = null; w.steps = null;
    pendingSheets.clear(pendingKey, engine.takeForPage);
    setOwnText(text);
    return text;
  };
  const emit = (next, active) => {
    const w = engine.write;
    clearTimeout(w.timer); w.steps = null;
    if (!isLargeSheet(next)) {
      w.sheet = null; pendingSheets.clear(pendingKey, engine.takeForPage);
      deliver(serializeSheet({ ...next, active }));
      return;
    }
    w.sheet = next; w.active = active;
    pendingSheets.set(pendingKey, engine.takeForPage);
    const step = () => {
      if (w.sheet !== next) return;
      if (!w.steps) w.steps = serializeSteps({ ...next, active });
      const started = performance.now();
      for (;;) {
        const part = w.steps.next();
        if (part.done) { w.sheet = null; w.steps = null; pendingSheets.clear(pendingKey, engine.takeForPage); engine.deliver(part.value); return; }
        if (performance.now() - started > WRITE_STEP_MS) break;
      }
      w.timer = setTimeout(step, 0);
    };
    w.timer = setTimeout(step, WRITE_AFTER_MS);
  };
  // (what the timers and the page call is this render's - the functions above read the pane's props)
  useEffect(() => { engine.deliver = deliver; engine.take = takeText; });
  if (!engine.takeForPage) engine.takeForPage = () => (engine.take ? engine.take() : null);
  useEffect(() => {
    // the window is left with a text not written yet: written now, so the page has it for what it does then
    const now = () => { const text = engine.take ? engine.take() : null; if (text !== null) engine.deliver(text); };
    const hidden = () => { if (window.document.visibilityState === 'hidden') now(); };
    window.addEventListener('blur', now); window.addEventListener('pagehide', now); window.document.addEventListener('visibilitychange', hidden);
    return () => {
      window.removeEventListener('blur', now); window.removeEventListener('pagehide', now); window.document.removeEventListener('visibilitychange', hidden);
      clearTimeout(engine.write.timer); engine.write.sheet = null; engine.write.steps = null;
      pendingSheets.clear(pendingKey, engine.takeForPage);
    };
  }, [engine, pendingKey]);
  const undoLimits = (s) => (!isLargeSheet(s) ? UNDO.small : isHuge(sheetRows(s), 0) ? UNDO.huge : UNDO.large);
  /** The calculation follows a step from the sheet in view to `next`, by the cells the step changed (null: built again when it is next asked for). */
  const recalc = (next, changes, large) => {
    if (changes && engine.calc && engine.calc.sheet === sheet) { engine.calc.update(next, large ? changes.map((c) => ({ ...c, count: usedCells(next.tabs[c.tab]) })) : changes); return; }
    // (a large sheet: its tabs' cells are known again - a step that replaced them made new ones - and so are its formulas)
    engine.hints = large ? survey(next, { force: true }) : null; engine.hintsFor = next;
  };
  // (`at`: the tab and the selection an undo goes back to, when they are not the ones in view - an edit that is
  // finished while another tab shows)
  const commit = (change, { tabTo = tabIndex, select = null, at = null } = {}) => {
    if (readOnly) return false;
    const large = isLargeSheet(sheet);
    let done;
    try { done = ops.record(sheet, change, { inPlace: large }); } catch (e) { say(e.message || 'That change could not be made.'); return false; }
    const next = done.next;
    if (next === sheet) { if (tabTo !== tabIndex) setTabIndex(tabTo); if (select) setSelection(select); return true; }
    // a sheet that has become large (an import, a paste): from here on it is one
    const many = done.changes === null || done.changes.reduce((n, c) => n + c.keys.size, 0) > 1000;
    const grown = !large && many ? survey(next) : null;
    if (grown) { engine.hints = grown; engine.hintsFor = next; engine.calc = null; } else recalc(next, done.changes, large);
    const step = { sheet, tabIndex: at ? at.tabIndex : tabIndex, selection: at ? at.selection : selection, changes: grown ? null : done.changes, patches: done.patches, whole: large && done.changes === null };
    setHistory((h) => ({ past: trimHistory([...h.past, step], undoLimits(next)), future: [] }));
    setSheet(next);
    if (tabTo !== tabIndex) setTabIndex(tabTo);
    if (select) setSelection(select);
    emit(next, tabTo);
    return true;
  };
  const travel = (from, to) => {
    if (readOnly || !history[from].length) return;
    const step = history[from][history[from].length - 1];
    // (a large sheet: the cells go back in place, and what is put back is the step the other way)
    const back = step.patches ? ops.applyPatches(step.patches) : null;
    recalc(step.sheet, step.changes, isLargeSheet(step.sheet));
    const other = { ...step, sheet, tabIndex, selection, patches: back };
    setHistory((h) => ({ ...h, [from]: h[from].slice(0, -1), [to]: [...h[to], other] }));
    setSheet(step.sheet); setTabIndex(step.tabIndex); setSelection(step.selection); setEditing(null);
    emit(step.sheet, step.tabIndex);
  };
  const undo = () => travel('past', 'future');
  const redo = () => travel('future', 'past');

  // --- the rows shown (the filter) -------------------------------------------------------------------------
  // The tab's filter (model.js) hides the data rows that fail a column's criterion: the grid is given the rows that
  // show, and what counts, copies, charts and exports the tab leaves the hidden rows out (`hidden`: null without one).
  const filter = tab ? tab.filter || null : null;
  const hiddenSet = useMemo(() => (tab ? hiddenRows(tab, values) : new Set()), [tab, values]);
  const hidden = hiddenSet.size ? hiddenSet : null;
  // The rows and columns the PERSON hid (model.js `hidden`) are apart from the filter's: they take no room in the
  // grid and the keys step over them, and they are data like any other - a copy, the counts, a chart and an export
  // have them (only the filter's rows are left out there).
  const userHiddenRows = hiddenLines(tab, 'row');
  const hiddenColSet = useMemo(() => new Set(hiddenLines(tab, 'col')), [tab]);
  const rowsShown = useMemo(() => {
    if (!tab || (!hiddenSet.size && !userHiddenRows.length)) return null;
    const off = userHiddenRows.length ? new Set(userHiddenRows) : null;
    const shown = [];
    for (let r = 0; r < tab.rows; r++) if (!hiddenSet.has(r) && !(off && off.has(r))) shown.push(r);
    return shown;
  }, [tab, hiddenSet, userHiddenRows]);

  // --- selection and movement ------------------------------------------------------------------------------
  // (merged cells - merges.js: the selection covers every merge it reaches into; the active cell is its merge's
  // upper-left cell, wherever in the merge the selection was put)
  const range = expandRange(tab, ops.normalRange(selection.anchor, selection.focus));
  const active = anchorOf(tab, selection.anchor);
  const activeKey = cellKey(active.row, active.col);
  const activeCell = tab ? tab.cells[activeKey] : null;
  const clampCell = (at) => ({ row: Math.max(0, Math.min(tab.rows - 1, at.row)), col: Math.max(0, Math.min(tab.cols - 1, at.col)) });
  /** The row `steps` shown rows away from `row` (the filter hides rows; movement steps over them). */
  const stepRow = (row, steps) => {
    if (!rowsShown) return row + steps;
    let index = rowsShown.indexOf(row);
    if (index < 0) index = Math.max(0, rowsShown.findIndex((r) => r > row));
    // (past the last row that shows, with no filter on: the row after the tab's last - the tab grows, as without hidden rows)
    if (!hidden && index + steps >= rowsShown.length && rowsShown[rowsShown.length - 1] === tab.rows - 1) return tab.rows - 1 + (index + steps - rowsShown.length + 1);
    return rowsShown[Math.max(0, Math.min(rowsShown.length - 1, index + steps))];
  };
  /** The column `steps` shown columns away from `col` (hidden columns are stepped over); past the last one: the column after the tab's last. */
  const stepCol = (col, steps) => {
    if (!hiddenColSet.size || !steps) return col + steps;
    const dir = steps > 0 ? 1 : -1;
    let at = col; let left = Math.abs(steps);
    while (left > 0) {
      let next = at + dir;
      while (next >= 0 && next < tab.cols && hiddenColSet.has(next)) next += dir;
      if (next < 0) break;
      at = next; left -= 1;
      if (next >= tab.cols) break;
    }
    return at;
  };
  /** Where a step from `from` starts: the edge of its merge in the step's direction (a merge is stepped over as one cell). */
  const edgeOf = (from, dRow, dCol) => {
    const merge = mergeAt(tab, from.row, from.col);
    return merge ? { row: dRow > 0 ? merge.r2 : dRow < 0 ? merge.r1 : from.row, col: dCol > 0 ? merge.c2 : dCol < 0 ? merge.c1 : from.col } : from;
  };
  const move = (dRow, dCol, { extend = false } = {}) => {
    const from = edgeOf(extend ? selection.focus : active, dRow, dCol);
    let target = { row: dRow ? stepRow(from.row, dRow) : from.row, col: stepCol(from.col, dCol) };
    // one more row or column when the edge is passed (never while a filter is on, never past the limits)
    if (!readOnly && !hidden && (target.row >= tab.rows || target.col >= tab.cols) && target.row < SHEET_LIMITS.maxRows && target.col < SHEET_LIMITS.maxCols) {
      const grown = ops.growTab(sheet, tabIndex, target.row + 1, target.col + 1);
      const at = { row: target.row, col: target.col };
      commit(() => grown, { select: extend ? { anchor: selection.anchor, focus: at } : { anchor: at, focus: at } });
      return;
    }
    target = clampCell(target);
    if (!extend) target = anchorOf(tab, target);
    setSelection(extend ? { anchor: selection.anchor, focus: target } : { anchor: target, focus: target });
  };

  // --- editing a cell ----------------------------------------------------------------------------------------
  const startEdit = (where, draft = null, from = 'cell') => {
    if (readOnly) return;
    const at = anchorOf(tab, where);   // (a merge is edited in its upper-left cell)
    const cell = tab.cells[cellKey(at.row, at.col)];
    setSelection({ anchor: at, focus: at });
    setEditing({ row: at.row, col: at.col, draft: draft === null ? editText(cell) : draft, from, tabId: tab.id });
  };
  // The tab of the cell that is edited. While a formula is typed another tab may be in view (its cells are clicked
  // for the formula - `point` below): the edit is the home tab's all the while, and ends there.
  const editTab = editing && sheet ? sheet.tabs.findIndex((t) => t.id === editing.tabId) : -1;
  const editAway = !!editing && editTab >= 0 && editTab !== tabIndex;
  const showTab = (index) => {
    setFilterMenu(null);
    selections.current.set(tab.id, selection);
    setTabIndex(index);
    setSelection(selections.current.get(sheet.tabs[index].id) || { anchor: A1, focus: A1 });
  };
  // (the field loses the focus when the grid takes it back: that blur must not finish - or, after Escape, commit -
  // the edit a second time, with what this render still holds)
  const closing = useRef(false);
  const pointed = useRef(null);   // { draft, from, to, anchor }: the reference the last click wrote, in that very text
  const keeping = useRef(false);  // the edit moves to the formula bar for another tab: the cell's field going away does not finish it
  // (an edit that ends while another tab shows: the keys are the grid's once the edited cell's tab is in the page again)
  const gridNext = useRef(false);
  useEffect(() => { if (gridNext.current) { gridNext.current = false; focusGrid(); } });
  const backToGrid = () => { closing.current = true; try { focusGrid(); } finally { closing.current = false; } };
  const finishEdit = (dRow = 0, dCol = 0) => {
    if (!editing || closing.current || keeping.current) return;
    const { row, col } = editing;
    const draft = completeFormula(editing.draft);   // (the brackets a formula left open are closed: =SUM(A2:B2 is put in as =SUM(A2:B2))
    setEditing(null);
    pointed.current = null;
    if (editAway) {
      // (finished while another tab shows: the text goes into its own cell, and its tab is the one in view again)
      const home = sheet.tabs[editTab];
      const next = anchorOf(home, { row: Math.max(0, Math.min(home.rows - 1, row + dRow)), col: Math.max(0, Math.min(home.cols - 1, col + dCol)) });
      selections.current.set(tab.id, selection);
      setFilterMenu(null);
      const done = commit((s) => ops.setCellInput(s, editTab, row, col, draft), { tabTo: editTab, select: { anchor: next, focus: next }, at: { tabIndex: editTab, selection: { anchor: { row, col }, focus: { row, col } } } });
      if (!done) { setTabIndex(editTab); setSelection({ anchor: { row, col }, focus: { row, col } }); }
      gridNext.current = true;
      return;
    }
    const edge = edgeOf({ row, col }, dRow, dCol);
    const next = anchorOf(tab, clampCell({ row: dRow ? stepRow(edge.row, dRow) : row, col: stepCol(edge.col, dCol) }));
    commit((s) => ops.setCellInput(s, tabIndex, row, col, draft), { select: { anchor: next, focus: next } });
    backToGrid();
  };
  const cancelEdit = () => {
    const back = editAway ? editTab : -1;
    setEditing(null);
    pointed.current = null;
    if (back >= 0) { showTab(back); gridNext.current = true; } else backToGrid();
  };
  // A line break at the caret of the field that is being typed into (the cell's, or the formula bar's): Alt+Enter
  // (Option+Enter on a Mac), Ctrl+Enter, and "Insert line break" of the phone's More - a phone's keyboard has no
  // such key. The caret is put after it once the new text is in the field.
  const field = useRef(null);       // the field of the edit (kept when the phone's More takes the focus from it)
  const caretAfter = useRef(null);  // { el, at }: where the caret goes after the next render
  const insertLineBreak = (el = field.current) => {
    if (!editing) return;
    const from = el ? el.selectionStart : editing.draft.length; const to = el ? el.selectionEnd : from;
    const draft = `${editing.draft.slice(0, from)}\n${editing.draft.slice(to)}`;
    if (draft.length > SHEET_LIMITS.maxText) { say(`A cell holds at most ${SHEET_LIMITS.maxText} characters.`); return; }
    caretAfter.current = { el, at: from + 1 };
    setEditing({ ...editing, draft });
  };
  useLayoutEffect(() => {
    const caret = caretAfter.current;
    if (!caret) return;
    caretAfter.current = null;
    if (!caret.el || !caret.el.isConnected) return;
    caret.el.focus({ preventScroll: true });
    caret.el.setSelectionRange(caret.at, caret.at);
    // (the caret's line into view, in a field that scrolls inside)
    if (caret.at >= caret.el.value.length) caret.el.scrollTop = caret.el.scrollHeight;
  });
  /** Is the focus going to the phone's "More" (its button, its menu)? Then the edit stays open: More has "Insert line break". */
  const toMore = (e) => !!(e.relatedTarget && e.relatedTarget.closest && e.relatedTarget.closest('[data-testid="sheet-more"], [data-testid="sheet-more-menu"], [data-testid="sheet-fx"], [data-testid="sheet-function-picker"]'));
  const onEditorKey = (e) => {
    if (e.nativeEvent && e.nativeEvent.isComposing) { e.stopPropagation(); return; }
    if (assist.current && assist.current.onKey(e)) return;   // (the list of functions is open: Up / Down, Tab, Enter and Escape are its own)
    if (e.key === 'Enter' && (e.altKey || e.ctrlKey) && !e.metaKey) { e.preventDefault(); e.stopPropagation(); insertLineBreak(e.currentTarget); }
    else if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); finishEdit(e.shiftKey ? -1 : 1, 0); }
    else if (e.key === 'Tab') { e.preventDefault(); e.stopPropagation(); finishEdit(0, e.shiftKey ? -1 : 1); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cancelEdit(); }
    else e.stopPropagation();   // the caret's keys are the field's own
  };

  // --- what the toolbar does -----------------------------------------------------------------------------------
  // (after a toolbar action the keys are the grid's again, as the text has the caret back after a document's)
  const onRange = (change) => { commit((s) => change(s, tabIndex, range)); if (!editing) focusGrid(); };
  // --- sorting (the menus of a column letter, of a filter's dropdown, of a selection; the phone's More) ------
  // (a column's sort takes the whole block of data: what stays in place is the frozen row and a filter's header -
  // ops.sortTarget; no row is taken for titles by its looks)
  const sortTargetOf = (col) => (tab ? ops.sortTarget(tab, values, col, active.col === col ? active.row : null) : null);
  const sortColumn = (col, descending) => {
    const target = sortTargetOf(col);
    if (!target) { say(`There is nothing to sort in column ${colName(col)}.`); return; }
    commit((s) => ops.sortRange(s, tabIndex, target.range, col, { descending }, values));
    focusGrid();
  };
  /** The rows of the selection only, by the active cell's column (no header row: it sorts what is selected). */
  const sortSelection = (descending) => { commit((s) => ops.sortRange(s, tabIndex, range, active.col, { descending }, values)); focusGrid(); };

  // --- rows and columns: insert, delete, clear (the menus of a row number and of a column letter) ---------------
  // The rows / columns a menu opened on row / column `index` speaks of: all the selected ones when whole rows /
  // columns are selected and it is one of them, else that one. [first, last].
  const linesOf = (axis, index) => {
    // (the rows / columns the person selected, not the ones a merged cell that reaches out of them adds to the selection)
    const range = ops.normalRange(selection.anchor, selection.focus);
    const whole = axis === 'row' ? range.c1 === 0 && range.c2 === tab.cols - 1 : range.r1 === 0 && range.r2 === tab.rows - 1;
    const [a, b] = axis === 'row' ? [range.r1, range.r2] : [range.c1, range.c2];
    return whole && index >= a && index <= b ? [a, b] : [index, index];
  };
  const lineName = (axis, i) => (axis === 'row' ? String(i + 1) : colName(i));
  /** "row" / "rows 3–7" / "column" / "columns C–E". */
  const linesText = (axis, [a, b]) => { const word = axis === 'row' ? 'row' : 'column'; return a === b ? word : `${word}s ${lineName(axis, a)}–${lineName(axis, b)}`; };
  const selectLines = (axis, a, b) => { const r = ops.linesRange(tab, axis, a, b); return { anchor: { row: r.r1, col: r.c1 }, focus: { row: r.r2, col: r.c2 }, still: true }; };
  // (one undo step each; after a delete the same place is selected - the row that moved up into it)
  const deleteLines = (axis, [a, b]) => {
    setFilterMenu(null);
    // (a chart whose cells are all deleted goes with them: said, since the panel may not be in view)
    const lost = chartsOf(tab).filter((c) => (axis === 'row' ? c.r1 >= a && c.r2 <= b : c.c1 >= a && c.c2 <= b)).length;
    const done = commit((s) => ops.deleteLines(s, tabIndex, axis, a, b - a + 1), { select: selectLines(axis, a, a) });
    if (done && lost) addNotification({ type: 'info', title: 'Sheet', message: `${lost === 1 ? 'A chart was' : `${lost} charts were`} deleted with ${lost === 1 ? 'its' : 'their'} cells. Undo brings ${lost === 1 ? 'it' : 'them'} back.` });
    focusGrid();
  };
  const clearLines = (axis, [a, b]) => { commit((s) => ops.clearRange(s, tabIndex, ops.linesRange(tab, axis, a, b))); focusGrid(); };
  const insertLines = (axis, [a, b], after) => { const n = b - a + 1; const at = after ? b + 1 : a; setFilterMenu(null); commit((s) => ops.insertLines(s, tabIndex, axis, at, n), { select: selectLines(axis, at, at + n - 1) }); focusGrid(); };

  // --- merged cells (the toolbar's Merge, the cell's menu, the phone's More) ------------------------------------
  // Merge all / Merge rows (each row of the selection becomes one cell) / Merge columns (each column); Unmerge. One undo step each.
  // A merge keeps its upper-left value: when other cells of it hold values the person is asked first.
  const [mergeAsk, setMergeAsk] = useState(null);   // the mode of the merge that waits for "Merge" / "Cancel"
  const hasMerge = !!tab && mergesIn(tab, range).length > 0;
  const canMerge = (mode) => !readOnly && !!tab && ops.mergePlan(range, mode).length > 0 && !(mode === 'all' && isOneCell(tab, range));
  const mergeNow = (mode) => { commit((s) => ops.mergeRange(s, tabIndex, range, mode), { select: { anchor: { row: range.r1, col: range.c1 }, focus: { row: range.r2, col: range.c2 }, still: true } }); focusGrid(); };
  const merge = (mode) => { if (!canMerge(mode)) return; if (ops.mergeLoses(tab, range, mode)) setMergeAsk(mode); else mergeNow(mode); };
  const unmerge = () => { commit((s) => ops.unmergeRange(s, tabIndex, range), { select: { anchor: { row: range.r1, col: range.c1 }, focus: { row: range.r2, col: range.c2 }, still: true } }); focusGrid(); };

  // --- freeze a row, a column ---------------------------------------------------------------------------------------
  // One row and one column of a tab at most (model.js `frozen`): it stays at the top / at the left once the grid is
  // scrolled past it. Part of the sheet, as in spreadsheet programs - saved with it, one undo step, and not to be
  // changed on a sheet that is read-only.
  const frozenAt = (axis) => frozenLine(tab, axis);
  const freeze = (axis, index) => { commit((s) => ops.setFrozen(s, tabIndex, axis, index)); focusGrid(); };

  // --- hide and show rows and columns ---------------------------------------------------------------------------
  // One undo step each. After a hide the row / column after what was hidden is selected (before it when it was
  // the last): the selection is never left on something that does not show.
  const hideLines = (axis, [a, b]) => {
    const off = new Set(hiddenLines(tab, axis)); for (let i = a; i <= b; i++) off.add(i);
    const size = axis === 'row' ? tab.rows : tab.cols;
    let at = b + 1; while (at < size && off.has(at)) at += 1;
    if (at >= size) { at = a - 1; while (at >= 0 && off.has(at)) at -= 1; }
    setFilterMenu(null);
    commit((s) => ops.setLinesHidden(s, tabIndex, axis, a, b, true), at >= 0 ? { select: selectLines(axis, at, at) } : {});
    focusGrid();
  };
  const showLines = (axis, a, b) => { commit((s) => ops.setLinesHidden(s, tabIndex, axis, a, b, false), { select: selectLines(axis, a, b) }); focusGrid(); };

  // --- the filter ---------------------------------------------------------------------------------------------
  const [filterMenu, setFilterMenu] = useState(null);   // { col, anchor }: the dropdown of a header cell that is open
  const createFilter = (row, col = null) => { commit((s) => ops.createFilter(s, tabIndex, row, col)); focusGrid(); };
  const removeFilter = () => { setFilterMenu(null); commit((s) => ops.setFilter(s, tabIndex, null)); focusGrid(); };
  const closeFilterMenu = () => { setFilterMenu(null); focusGrid(); };
  const openFilterMenu = (col, anchor = null) => {
    if (!filter || col < filter.c1 || col > filter.c2) return;
    // (the filter is part of the sheet: what cannot be changed cannot be filtered or sorted)
    if (readOnly) { say('This sheet is read-only: its filter cannot be changed.'); return; }
    if (editing) finishEdit(0, 0);
    let rect = anchor;
    if (!rect) { const el = window.document.querySelector(`#${gridId} [data-testid="sheet-filter-button"][data-col="${col}"]`); rect = el ? el.getBoundingClientRect() : { left: 80, top: 160, right: 80, bottom: 160 }; }
    setFilterMenu({ col, anchor: { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom } });
  };

  // --- fill: the fill handle, Fill down / Fill right ---------------------------------------------------------------
  // One undo step each. The rows a filter hides are left as they are (ops.fillRange `skip`).
  const fill = (source, target, { series = true, still = false, select = true } = {}) => {
    const all = { anchor: { row: target.r1, col: target.c1 }, focus: { row: Math.min(tab.rows - 1, target.r2), col: Math.min(tab.cols - 1, target.c2) }, ...(still ? { still: true } : {}) };
    commit((s) => ops.fillRange(s, tabIndex, source, target, { skip: hidden, series }), select ? { select: all } : {});
    focusGrid();
  };
  /** A double click on the handle: down to the end of the data in the column beside the selection. */
  const fillToEnd = () => {
    const end = ops.fillDownEnd(tab, range);
    if (end === null) { say('There is no data beside the selection to fill down along.'); return; }
    fill(range, { ...range, r2: end }, { still: true });
  };
  /** Cmd/Ctrl+D: the top row of the selection copied down over it - into a single row, the row above it. */
  const fillDown = () => {
    if (range.r1 !== range.r2) { fill({ ...range, r2: range.r1 }, range, { series: false, select: false }); return; }
    const above = range.r1 > 0 ? stepRow(range.r1, -1) : range.r1;
    if (above >= range.r1) return;
    fill({ ...range, r1: above, r2: above }, { ...range, r1: above }, { series: false, select: false });
  };
  /** Cmd/Ctrl+R: the left column of the selection copied right over it - into a single column, the column on its left. */
  const fillRight = () => {
    if (range.c1 !== range.c2) { fill({ ...range, c2: range.c1 }, range, { series: false, select: false }); return; }
    if (range.c1 === 0) return;
    fill({ ...range, c1: range.c1 - 1, c2: range.c1 - 1 }, { ...range, c1: range.c1 - 1 }, { series: false, select: false });
  };

  // --- "fx": the list of the functions ---------------------------------------------------------------------------
  const [fxMenu, setFxMenu] = useState(null);   // { anchor, back }: the list is open; `back` had the focus
  const fxButton = useRef(null);
  const bar = useRef(null);
  const openFx = () => {
    if (readOnly || !fxButton.current) return;
    const rect = fxButton.current.getBoundingClientRect();
    setFilterMenu(null);
    setFxMenu({ anchor: { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom }, back: window.document.activeElement });
  };
  const closeFx = () => {
    const back = fxMenu ? fxMenu.back : null;
    setFxMenu(null);
    if (back && back.isConnected && back !== window.document.body && typeof back.focus === 'function') back.focus({ preventScroll: true }); else focusGrid();
  };
  /**
   * A function chosen from the list: NAME( goes into the formula bar - at the caret of the edit (over what is
   * selected there) when the text is a formula; into a cell that is not being edited at the end of its formula;
   * and as =NAME( where there is no formula yet. The edit goes on in the formula bar, the caret after the bracket.
   */
  const chooseFunction = (name) => {
    setFxMenu(null);
    if (readOnly) return;
    const text = editing ? editing.draft : editText(activeCell);
    const el = editing ? field.current : null;
    let draft; let caret;
    if (text[0] === '=') {
      const from = el && el.isConnected ? el.selectionStart : text.length; const to = el && el.isConnected ? el.selectionEnd : from;
      draft = `${text.slice(0, from)}${name}(${text.slice(to)}`; caret = from + name.length + 1;
    } else { draft = `=${name}(`; caret = draft.length; }
    if (draft.length > SHEET_LIMITS.maxText) { say(`A cell holds at most ${SHEET_LIMITS.maxText} characters.`); return; }
    field.current = bar.current;
    caretAfter.current = { el: bar.current, at: caret };
    setEditing(editing ? { ...editing, draft, from: 'bar' } : { row: active.row, col: active.col, draft, from: 'bar', tabId: tab.id });
  };

  // --- the functions offered while a formula is typed (SheetFormulaAssist: the list, and the hint of a call) --------
  // A function taken from the list: NAME( in place of the letters typed, the caret inside the bracket - in the
  // field that is typed into, the cell's or the formula bar's. The edit goes on.
  const assist = useRef(null);
  const acceptSuggestion = (name, from, to) => {
    if (!editing || readOnly) return;
    const next = acceptFunction(editing.draft, from, to, name);
    if (next.text.length > SHEET_LIMITS.maxText) { say(`A cell holds at most ${SHEET_LIMITS.maxText} characters.`); return; }
    caretAfter.current = { el: field.current, at: next.caret };
    setEditing({ ...editing, draft: next.text });
  };

  // --- pointing: a click on a cell while a formula is typed puts the cell's address into it ------------------------
  // As spreadsheet programs do. Where a reference can go at the caret (formula.js referencePlace: after "=", "(",
  // ",", an operator, the ":" of a range) a click on a cell writes B3 there, a drag B3:D7, a click on a column
  // letter B:B (the formulas have whole columns, not whole rows). Another click before anything else is typed
  // replaces what the last one wrote. Anywhere else a click ends the edit, as it always did. While pointing, a
  // click on another TAB shows that tab and keeps the edit - in the formula bar, with a line saying which cell is
  // edited: its cells are written with the tab's name (Data!B3, 'Q1 Sales'!B3:B10); Enter puts the formula into
  // its own cell and shows that cell's tab again, Escape leaves it as it was.
  const pointedStill = (el = field.current) => {
    const last = pointed.current;
    return !!last && !!editing && last.draft === editing.draft && (!el || !el.isConnected || (el.selectionStart === last.to && el.selectionEnd === last.to));
  };
  const canPoint = () => {
    if (!editing || readOnly || editing.draft[0] !== '=') return false;
    const el = field.current && field.current.isConnected ? field.current : null;
    return pointedStill(el) || referencePlace(editing.draft, el ? el.selectionStart : editing.draft.length, el ? el.selectionEnd : editing.draft.length);
  };
  const point = (at, phase) => {
    if (!editing || readOnly || editing.draft[0] !== '=') return false;
    const el = field.current && field.current.isConnected ? field.current : null;
    const draft = editing.draft;
    const last = pointed.current;
    let from; let to; let anchor;
    if (phase === 'extend') {
      if (!last || last.draft !== draft || !!last.anchor.whole !== !!at.whole) return false;
      ({ from, to, anchor } = last);
    } else if (pointedStill(el)) { from = last.from; to = last.to; anchor = at; }
    else {
      from = el ? el.selectionStart : draft.length; to = el ? el.selectionEnd : from;
      if (!referencePlace(draft, from, to)) return false;
      anchor = at;
    }
    let name;
    if (at.whole) name = `${colName(Math.min(anchor.col, at.col))}:${colName(Math.max(anchor.col, at.col))}`;
    else {
      // (a merged cell is its upper-left cell; a range that reaches into one covers it)
      const over = expandRange(tab, ops.normalRange(anchor, at));
      const one = isOneCell(tab, over);
      name = one ? cellKey(over.r1, over.c1) : `${cellKey(over.r1, over.c1)}:${cellKey(over.r2, over.c2)}`;
    }
    const text = `${editAway ? `${quoteSheetName(tab.name)}!` : ''}${name}`;
    const next = `${draft.slice(0, from)}${text}${draft.slice(to)}`;
    if (next.length > SHEET_LIMITS.maxText) { say(`A cell holds at most ${SHEET_LIMITS.maxText} characters.`); return true; }
    pointed.current = { draft: next, from, to: from + text.length, anchor };
    caretAfter.current = { el, at: from + text.length };
    setEditing({ ...editing, draft: next });
    return true;
  };
  // (a drag goes on over several renders: each cell passed is given to the editor as it is then)
  const latestPoint = useRef(point);
  useEffect(() => { latestPoint.current = point; });
  const pointNow = (at, phase) => latestPoint.current(at, phase);
  /** Does a click on a tab keep the edit: the tab of the edited cell always, another one while a reference can go at the caret. */
  const tabKeepsEdit = (index) => !!editing && index !== tabIndex && editing.draft[0] === '=' && (index === editTab || canPoint());
  const showTabEditing = (index) => {
    const el = field.current && field.current.isConnected ? field.current : null;
    const caret = el ? el.selectionStart : editing.draft.length;
    keeping.current = true;
    window.setTimeout(() => { keeping.current = false; }, 0);
    showTab(index);
    // (the edit goes on in the formula bar: the cell's own field is with its tab)
    if (editing.from !== 'bar') setEditing({ ...editing, from: 'bar' });
    field.current = bar.current;
    caretAfter.current = { el: bar.current, at: caret };
  };

  const exportCsv = (index = tabIndex) => downloadTabCsv(sheet.tabs[index], computed[index], title);

  const [showImport, setShowImport] = useState(false);
  const [renaming, setRenaming] = useState(null);     // a tab's index
  const [removing, setRemoving] = useState(null);     // a tab's index
  const alignMenu = useToolbarMenu();
  const borderMenu = useToolbarMenu();
  const mergeMenu = useToolbarMenu();
  const moreMenu = useToolbarMenu();
  const { attach: attachToolbar, onKeyDown: onToolbarKeyDown, onFocus: onToolbarFocus } = useRovingToolbar([readOnly, !!sheet, isMobile]);
  const { contextMenu, contextMenuRef, openContextMenu, closeContextMenu } = useContextMenu();

  // --- charts (SheetCharts: the panel beside the grid) --------------------------------------------------------------
  const [chartsOpen, setChartsOpen] = useLocalStorage('sheetChartsOpen', true);
  const [shownChart, setShownChart] = useState(null);   // the chart made last: the panel brings it into view
  const tabCharts = chartsOf(tab);
  // (a tab WITH charts shows the panel unless it was hidden - remembered; a tab without any shows it only once it
  // was asked for in this pane: a sheet nobody charts gives no room to an empty panel)
  const [chartsAsked, setChartsAsked] = useState(false);
  const chartsShown = !!tab && (tabCharts.length > 0 ? chartsOpen !== false : chartsAsked);
  const showCharts = (on) => { setChartsOpen(on); setChartsAsked(on); };
  // (beside the grid where the pane is wide enough for both; under it on a phone and in a narrow pane)
  const root = useRef(null);
  const [narrow, setNarrow] = useState(false);
  useLayoutEffect(() => {
    const el = root.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const measure = () => { const width = el.clientWidth; if (width > 0) setNarrow(width < CHARTS_BESIDE_FROM); };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [!!sheet, !!opening]);   // eslint-disable-line react-hooks/exhaustive-deps -- the pane's element: there once the sheet is read
  const chartsStacked = isMobile || narrow;
  // The panel opens and closes with the app's panel motion (src/utils/panelMotion.js, src/index.css: the duration and
  // easing the sidebars and the Run panel have, none under Reduce motion) - when it is OPENED or CLOSED in a pane that
  // was there. It shows in place when it comes with its sheet, and when not it but the pane changed: another tab, or
  // the layout going from beside the grid to under it.
  const body = useRef(null);
  useEffect(() => { if (body.current) settleRows(body.current); });
  const tabId = tab ? tab.id : null;
  useLayoutEffect(() => {
    const row = body.current;
    if (!row) return;
    const still = () => {
      if (!row.isConnected) return;
      for (const el of Array.from(row.children)) stopPanelSlide(el);
      takePanelGhost(row, `${CHARTS_WIDTH_KEY}Right`); takePanelGhost(row, CHARTS_STACKED_KEY);
    };
    still();
    queueMicrotask(still);   // (a closing panel's stand-in is put in after the commit)
  }, [chartsStacked, tabId]);
  /** "New chart from selection" (the panel's, a cell's menu): a chart of the selection - of the table around a single cell - named, kept with the tab and shown. It follows rows added below, unless its cells end right over filled rows that were left out (chart.js growsByDefault). */
  const addChart = () => {
    if (readOnly || !tab) return;
    if (editing) finishEdit(0, 0);
    const one = isOneCell(tab, range);
    const of = one ? ops.dataRegion(tab, active.row, active.col) : range;
    const data = chartData(values, of, hidden);
    if (one && !data) { say('There is nothing to draw around this cell: select the cells that hold the numbers.'); return; }
    const id = newChartId();
    // (its name and its axis labels, from what it draws: chart.js chartDefaults - the person renames it in its card)
    if (!commit((s) => ops.addChart(s, tabIndex, of, { id, grow: growsByDefault(tab, of), ...chartDefaults(data, tabCharts) }))) return;
    showCharts(true); setShownChart(id);
  };
  const selectChartRange = (r) => {
    const anchor = clampCell({ row: r.r1, col: r.c1 }); const focus = clampCell({ row: r.r2, col: r.c2 });
    setSelection({ anchor, focus });
    focusGrid();
  };
  // (undo and redo from the panel too - not in its fields, which undo their own typing)
  const onChartsKey = (e) => {
    const mod = isMac() ? e.metaKey : e.ctrlKey;
    const k = e.key.toLowerCase();
    if (!mod || e.altKey || readOnly || (k !== 'z' && k !== 'y') || /^(INPUT|TEXTAREA)$/.test(e.target.tagName)) return;
    e.preventDefault(); e.stopPropagation();
    if (k === 'y' || e.shiftKey) redo(); else undo();
  };

  const importCsv = (data) => {
    if (data.kind !== 'csv') return;
    commit((s) => ops.addTab(s, importedTab(data, importedName(data.fileName), s.tabs.map((t) => t.name))), { tabTo: sheet.tabs.length, select: { anchor: A1, focus: A1 } });
  };

  // --- tabs -----------------------------------------------------------------------------------------------------
  const goToTab = (index) => {
    if (index === tabIndex) return;
    setEditing(null);
    pointed.current = null;
    showTab(index);
  };

  // (undo and redo also from the toolbar: after a button or a menu the focus is still there)
  const onToolbarKey = (e) => {
    const mod = isMac() ? e.metaKey : e.ctrlKey;
    const k = e.key.toLowerCase();
    if (mod && !e.altKey && !readOnly && (k === 'z' || k === 'y')) { e.preventDefault(); e.stopPropagation(); if (k === 'y' || e.shiftKey) redo(); else undo(); return; }
    onToolbarKeyDown(e);
  };

  // --- keys, on the grid -----------------------------------------------------------------------------------------
  const onGridKey = (e) => {
    if (editing || !tab) return;
    const mod = isMac() ? e.metaKey : e.ctrlKey;
    const key = e.key;
    const done = () => { e.preventDefault(); e.stopPropagation(); };
    if (mod && !e.altKey) {
      const k = key.toLowerCase();
      if (k === 'z') { done(); if (e.shiftKey) redo(); else undo(); return; }
      if (k === 'y') { done(); redo(); return; }
      if (k === 'b') { done(); onRange((s, t, r) => ops.toggleFlag(s, t, r, 'b')); return; }
      if (k === 'i') { done(); onRange((s, t, r) => ops.toggleFlag(s, t, r, 'i')); return; }
      // (fill down / right, as spreadsheet programs have them - not on a sheet that cannot be changed: there the
      // chords stay the app's, Cmd/Ctrl+R the desktop's Reload)
      if (k === 'd' && !e.shiftKey && !readOnly) { done(); fillDown(); return; }
      if (k === 'r' && !e.shiftKey && !readOnly) { done(); fillRight(); return; }
      if (k === 'a') { done(); setSelection({ anchor: A1, focus: { row: tab.rows - 1, col: tab.cols - 1 } }); return; }
      if (key === 'Home') { done(); setSelection({ anchor: A1, focus: A1 }); return; }
      return;   // copy, cut, paste: the clipboard events below; everything else is the app's
    }
    // (a filter's header cell: Alt+Down opens its dropdown, as in spreadsheet programs)
    if (e.altKey && key === 'ArrowDown' && filter && active.row === filter.row && active.col >= filter.c1 && active.col <= filter.c2) { done(); openFilterMenu(active.col); return; }
    if (e.altKey) return;
    // (the Context Menu key, Shift+F10: the active cell's menu, at the cell)
    if (key === 'ContextMenu' || (e.shiftKey && key === 'F10')) {
      const el = window.document.getElementById(`${gridId}-${activeKey}`);
      const rect = el ? el.getBoundingClientRect() : e.currentTarget.getBoundingClientRect();
      openContextMenu({ clientX: rect.left + 8, clientY: rect.bottom, preventDefault: () => e.preventDefault(), stopPropagation: () => e.stopPropagation() }, 'cell', active);
      return;
    }
    switch (key) {
      case 'ArrowUp': done(); move(-1, 0, { extend: e.shiftKey }); return;
      case 'ArrowDown': done(); move(1, 0, { extend: e.shiftKey }); return;
      case 'ArrowLeft': done(); move(0, -1, { extend: e.shiftKey }); return;
      case 'ArrowRight': done(); move(0, 1, { extend: e.shiftKey }); return;
      case 'Tab': done(); move(0, e.shiftKey ? -1 : 1); return;
      case 'Enter': done(); move(e.shiftKey ? -1 : 1, 0); return;
      case 'PageDown': done(); move(20, 0, { extend: e.shiftKey }); return;
      case 'PageUp': done(); move(-20, 0, { extend: e.shiftKey }); return;
      case 'Home': { done(); const col = hiddenColSet.has(0) ? stepCol(0, 1) : 0; setSelection({ anchor: { row: active.row, col }, focus: { row: active.row, col } }); return; }
      case 'End': { done(); let col = Math.max(0, usedExtent(tab).cols - 1); if (hiddenColSet.has(col)) col = stepCol(col, -1); setSelection({ anchor: { row: active.row, col }, focus: { row: active.row, col } }); return; }
      case 'F2': done(); startEdit(active); return;
      case 'Escape': if (range.r1 !== range.r2 || range.c1 !== range.c2) { done(); setSelection({ anchor: active, focus: active }); } return;
      case 'Delete': case 'Backspace': done(); onRange(ops.clearRange); return;
      default:
    }
    if (key.length === 1 && !readOnly) { done(); startEdit(active, key); }
  };
  // (the cells as copied - formulas and looks - are kept for a paste of that very text; with rows hidden by the
  // filter the copy is of the rows that show, as text: what is pasted is what was seen)
  const rememberCopy = (tsv) => { trustCopy(); ops.rememberCopy(hidden && [...hidden].some((r) => r >= range.r1 && r <= range.r2) ? null : { tsv, copied: ops.copyCells(tab, range) }); };
  const onCopy = (e) => {
    if (editing || !tab || !e.clipboardData) return;
    const tsv = ops.rangeToTsv(range, values, hidden);
    e.clipboardData.setData('text/plain', tsv);
    e.preventDefault();
    rememberCopy(tsv);
  };
  // (Copy / Cut chosen from a menu - there is no clipboard event to put the text on: the app's own copy helper)
  const copyRange = () => {
    if (!tab) return;
    const tsv = ops.rangeToTsv(range, values, hidden);
    rememberCopy(tsv);
    // (the helper's fallback copies through a field of its own - a copy event of the page: the cells are the clipboard's once it is done)
    copyToClipboard(tsv).then((ok) => { if (ok) trustCopy(); else { doubtCopy(); say('The cells could not be copied to the clipboard.'); } });
  };
  // (what is cut leaves its place whole: the values go and its merged cells are separate cells again - they are pasted with it)
  const cutRange = (s, t, r) => ops.unmergeRange(ops.clearRange(s, t, r), t, r);
  const onCut = (e) => { if (editing || readOnly) return; onCopy(e); onRange(cutRange); };
  // (one paste for Cmd/Ctrl+V and for the menus: the very text copied here last brings its cells - formulas, looks,
  // merges - unless values alone are asked for; any other text is spread over the cells as tab-separated values)
  const pasteText = (text, { valuesOnly = false } = {}) => {
    if (editing || readOnly || !tab || !text) return;
    const at = { row: range.r1, col: range.c1 };
    const lastCopy = ops.lastCopy();
    if (!valuesOnly && lastCopy && lastCopy.tsv === text) {
      const end = clampCell({ row: at.row + lastCopy.copied.rows - 1, col: at.col + lastCopy.copied.cols - 1 });
      commit((s) => ops.pasteCells(s, tabIndex, at.row, at.col, lastCopy.copied), { select: { anchor: at, focus: { row: Math.max(end.row, at.row + lastCopy.copied.rows - 1), col: Math.max(end.col, at.col + lastCopy.copied.cols - 1) } } });
      return;
    }
    let rows;
    try { rows = parseCsv(text.replace(/\r?\n$/, ''), { delimiter: '\t' }).rows; } catch (problem) { say(problem.message); return; }
    if (!rows.length) return;
    const width = rows.reduce((n, r) => Math.max(n, r.length), 1);
    commit((s) => ops.pasteRows(s, tabIndex, at.row, at.col, rows), { select: { anchor: at, focus: { row: Math.min(SHEET_LIMITS.maxRows - 1, at.row + rows.length - 1), col: Math.min(SHEET_LIMITS.maxCols - 1, at.col + width - 1) } } });
  };
  const onPaste = (e) => {
    if (editing || readOnly || !e.clipboardData) return;
    const text = e.clipboardData.getData('text/plain');
    e.preventDefault();
    pasteText(text);
  };
  // Paste chosen from a menu. There is no clipboard event, so the text is asked for:
  //   - where reading shows nothing (the desktop app; a browser that already allows it) the clipboard is read, and
  //     the paste is the keys' paste of that text;
  //   - elsewhere the cells copied here last are pasted without a read - no permission is asked for - while they
  //     are still what the clipboard holds as far as the page knows (copyKept);
  //   - otherwise the clipboard is read (the browser may ask, or show its own Paste button), and when it cannot be
  //     (no Clipboard API, a page over http, the permission refused) a message says the keys still paste.
  // The read takes a moment: the paste is made by the editor as it is then (latestPaste), not as it was at the click.
  const latestPaste = useRef(null);
  useEffect(() => { latestPaste.current = pasteText; });
  useEffect(() => {
    window.addEventListener('blur', doubtCopy);
    window.document.addEventListener('copy', doubtCopy, true);
    window.document.addEventListener('cut', doubtCopy, true);
    return () => {
      window.removeEventListener('blur', doubtCopy);
      window.document.removeEventListener('copy', doubtCopy, true);
      window.document.removeEventListener('cut', doubtCopy, true);
    };
  }, []);
  const pasteFromMenu = async (options) => {
    if (readOnly || !tab) return;
    focusGrid();
    const own = ops.lastCopy();
    const ownText = own && !copyKept.inDoubt ? own.tsv : null;
    let text = null;
    if (ownText === null || await clipboardReadIsSilent()) text = await readClipboardText();
    if (text === null) text = ownText;
    if (text === null) { addNotification({ type: 'info', title: 'Sheet', message: pasteShortcutHint(isMac()) }); return; }
    if (latestPaste.current) latestPaste.current(text, options);
  };

  // --- the selection's sum, average and count (the status bar) --------------------------------------------------------
  // Counted here, at once - but a selection of more cells than ops.STATS_WALK in a large sheet (every cell selected)
  // is counted in steps, the window answering between them, and shows when it is done.
  const statsCells = tab ? (range.r2 - range.r1 + 1) * (range.c2 - range.c1 + 1) : 0;
  const statsWanted = !!tab && statusActive && statsCells > 1 && !isOneCell(tab, range);
  const statsInSteps = statsWanted && statsCells > ops.STATS_WALK && isLargeSheet(sheet);
  const statsNow = useMemo(
    () => (statsWanted && !statsInSteps ? ops.selectionStats(values, { r1: range.r1, c1: range.c1, r2: range.r2, c2: range.c2 }, hidden) : null),
    [statsWanted, statsInSteps, values, range.r1, range.c1, range.r2, range.c2, hidden],
  );
  const [statsLater, setStatsLater] = useState(null);   // { values, stats }: the stats of a selection counted in steps
  useEffect(() => {
    if (!statsInSteps) return undefined;
    const steps = ops.selectionStatsSteps(tab, values, { r1: range.r1, c1: range.c1, r2: range.r2, c2: range.c2 }, hidden);
    let timer = 0;
    const step = () => {
      const started = performance.now();
      for (;;) {
        const part = steps.next();
        if (part.done) { setStatsLater({ values, range: `${range.r1},${range.c1},${range.r2},${range.c2}`, stats: part.value }); return; }
        if (performance.now() - started > WRITE_STEP_MS) break;
      }
      timer = setTimeout(step, 0);
    };
    timer = setTimeout(step, 150);
    return () => clearTimeout(timer);
  }, [statsInSteps, tab, values, range.r1, range.c1, range.r2, range.c2, hidden]);

  // --- a sheet that is being read -----------------------------------------------------------------------------------
  // (the notice of a huge document's preview - "Rendering preview of N lines..." - for a sheet)
  if (opening) {
    return (
      <div className="flex-1 flex flex-col min-h-0 bg-os-card" data-testid="sheet-editor" data-sheet-opening="true" aria-busy="true">
        <div className="px-6 py-4">
          <Note tone="info" icon={null} testId="sheet-opening-note">
            <span className="inline-flex items-center gap-2">
              <Loader2 size={14} className="animate-spin" aria-hidden="true" />
              {opening.rows > 0 ? `Opening sheet of ${opening.rows.toLocaleString()} rows…` : 'Opening sheet…'}
            </span>
          </Note>
        </div>
      </div>
    );
  }
  // --- a sheet that cannot be read --------------------------------------------------------------------------------
  if (!sheet) {
    return (
      <div className="flex-1 flex flex-col min-h-0 bg-os-card" data-testid="sheet-editor" data-sheet-error="true">
        <div className="flex-1 flex items-center justify-center p-6">
          <EmptyState icon={SHEET_ICON} title="This sheet cannot be opened" description={`${error || 'The sheet could not be read.'} Nothing was changed.`} testId="sheet-unreadable" />
        </div>
      </div>
    );
  }

  const barValue = editing ? editing.draft : editText(activeCell);
  // the cells the formula being typed names on the tab in view: outlined in the grid (a reference to another tab
  // only while that tab shows)
  const refMarks = (() => {
    if (!editing || editing.draft[0] !== '=' || editTab < 0) return null;
    const out = [];
    for (const ref of formulaRefs(editing.draft)) {
      const of = ref.sheet === null ? editTab : sheet.tabs.findIndex((t) => t.name.toLowerCase() === ref.sheet.toLowerCase());
      if (of !== tabIndex || ref.r1 >= tab.rows || ref.c1 >= tab.cols) continue;
      out.push({ r1: ref.r1, c1: ref.c1, r2: Math.min(ref.r2, tab.rows - 1), c2: Math.min(ref.c2, tab.cols - 1), cross: ref.sheet !== null });
    }
    return out.length ? out : null;
  })();
  // (what is wrong with the formula as it is written is underlined: formulaCheck.js - said, not enforced)
  const spans = barValue[0] === '=' ? markProblems(formulaSpans(barValue), checkFormula(barValue)) : null;
  const barGrows = !!editing && editing.from === 'bar';   // (the formula bar is as high as its lines while it is typed into)
  const flagOn = (flag) => ops.rangeHasFlag(tab, range, flag);
  const colLetter = colName(active.col);

  // --- what the toolbar's buttons and menus do (one list: the toolbar, the phone's "More", the cell's menu) ----
  const act = {
    bold: () => onRange((s, t, r) => ops.toggleFlag(s, t, r, 'b')),
    italic: () => onRange((s, t, r) => ops.toggleFlag(s, t, r, 'i')),
    strike: () => onRange((s, t, r) => ops.toggleFlag(s, t, r, 's')),
    currency: () => onRange((s, t, r) => ops.setNumberFormat(s, t, r, 'currency', { toggle: true })),
    percent: () => onRange((s, t, r) => ops.setNumberFormat(s, t, r, 'percent', { toggle: true })),
    fewer: () => onRange((s, t, r) => ops.changeDecimals(s, t, r, -1, values)),
    more: () => onRange((s, t, r) => ops.changeDecimals(s, t, r, 1, values)),
    wrap: () => onRange((s, t, r) => ops.toggleFlag(s, t, r, 'w')),
    filter: () => (filter ? removeFilter() : createFilter(active.row, active.col)),
    chart: addChart,
    charts: () => { showCharts(!chartsShown); if (chartsShown) focusGrid(); },
    importCsv: () => setShowImport(true),
    edit: () => startEdit(active),
    copy: () => copyRange(),
    cut: () => { copyRange(); onRange(cutRange); },
    paste: () => pasteFromMenu(),
    pasteValues: () => pasteFromMenu({ valuesOnly: true }),
    clear: () => onRange(ops.clearRange),
  };
  const align = (id, label, Icon, value) => ({ id, label, Icon, kind: 'radio', checked: value === null ? !activeCell || !activeCell.a : !!activeCell && activeCell.a === value, onSelect: () => onRange((s, t, r) => ops.setAlignment(s, t, r, value)) });
  const alignItems = [align('auto', 'Automatic', undefined, null), align('l', 'Left', AlignLeft, 'l'), align('c', 'Centre', AlignCenter, 'c'), align('r', 'Right', AlignRight, 'r')];
  const border = (id, label) => ({ id, label, onSelect: () => onRange((s, t, r) => ops.setBorders(s, t, r, id)) });
  const borderItems = [border('all', 'All borders'), border('outer', 'Outside border'), border('top', 'Top border'), border('bottom', 'Bottom border'), border('none', 'No borders')];
  // (Unmerge first when the selection holds a merge: it is what the button is for then)
  const mergeChoices = [
    { id: 'all', Icon: TableCellsMerge, label: 'Merge all', disabled: !canMerge('all'), onSelect: () => merge('all') },
    { id: 'rows', label: 'Merge rows', disabled: !canMerge('rows'), onSelect: () => merge('rows') },
    { id: 'cols', label: 'Merge columns', disabled: !canMerge('cols'), onSelect: () => merge('cols') },
  ];
  const unmergeChoice = { id: 'unmerge', Icon: TableCellsSplit, label: 'Unmerge', disabled: readOnly || !hasMerge, onSelect: unmerge };
  const mergeItems = hasMerge ? [unmergeChoice, ...mergeChoices] : [...mergeChoices, unmergeChoice];
  const sortItems = [
    { id: 'asc', Icon: ArrowDownAZ, label: `Sort A to Z by column ${colLetter}`, onSelect: () => sortColumn(active.col, false) },
    { id: 'desc', Icon: ArrowDownZA, label: `Sort Z to A by column ${colLetter}`, onSelect: () => sortColumn(active.col, true) },
    ...(range.r1 !== range.r2 ? [
      { id: 'range-asc', label: `Sort the selected rows A to Z by column ${colLetter}`, onSelect: () => sortSelection(false) },
      { id: 'range-desc', label: `Sort the selected rows Z to A by column ${colLetter}`, onSelect: () => sortSelection(true) },
    ] : []),
  ];
  // The phone's "More": everything the wide toolbar has that is not on the strip, in its groups. What changes the
  // sheet is left out of a sheet that is read-only.
  const prefixed = (prefix, items) => items.map((item) => ({ ...item, id: `${prefix}-${item.id}` }));
  // While a cell is being edited More is the edit's: a phone's keyboard has no key for a line break.
  const moreItems = !isMobile ? [] : editing ? [
    { heading: `Editing ${editAway ? `${sheet.tabs[editTab].name}!` : ''}${cellKey(editing.row, editing.col)}` },
    { id: 'line-break', Icon: CornerDownLeft, label: 'Insert line break', onSelect: () => insertLineBreak() },
    { id: 'finish-edit', Icon: Check, label: 'Done', onSelect: () => finishEdit(0, 0) },
  ] : [
    { heading: 'Cell' },
    ...(readOnly ? [] : [{ id: 'cut', Icon: Scissors, label: 'Cut', onSelect: act.cut }]),
    { id: 'copy', Icon: Copy, label: 'Copy', onSelect: act.copy },
    ...(readOnly ? [] : [
      { id: 'paste', Icon: ClipboardPaste, label: 'Paste', onSelect: act.paste },
      { id: 'paste-values', label: 'Paste values only', onSelect: act.pasteValues },
      { id: 'clear', Icon: Eraser, label: 'Clear', onSelect: act.clear },
      { id: 'fill-down', Icon: ArrowDownToLine, label: 'Fill down', onSelect: fillDown },
      { id: 'fill-right', Icon: ArrowRightToLine, label: 'Fill right', onSelect: fillRight },
    ]),
    { heading: 'Sheet' },
    { id: 'charts', Icon: ChartColumn, label: chartsShown ? 'Hide charts' : tabCharts.length ? `Charts (${tabCharts.length})` : 'Charts', onSelect: act.charts },
    ...(readOnly ? [] : [{ id: 'import', Icon: Upload, label: 'Import CSV into a new tab', onSelect: act.importCsv }]),
    // (the tab's own menu has it too - a finger held on the tab; the workbook of all tabs: the sheet's menu in the list)
    { id: 'export-csv', label: 'Export CSV (this tab)', onSelect: () => exportCsv() },
    ...(readOnly ? [] : [
      { heading: 'Text' },
      { id: 'italic', Icon: Italic, label: 'Italic', onSelect: act.italic },
      { id: 'strike', Icon: Strikethrough, label: 'Strikethrough', onSelect: act.strike },
      { id: 'wrap', Icon: WrapText, label: flagOn('w') ? 'Do not wrap text' : 'Wrap text', onSelect: act.wrap },
      { heading: 'Number' },
      { id: 'currency', Icon: DollarSign, label: 'Currency', onSelect: act.currency },
      { id: 'percent', Icon: Percent, label: 'Percent', onSelect: act.percent },
      { id: 'decimals-fewer', Icon: DecimalsArrowLeft, label: 'Fewer decimals', onSelect: act.fewer },
      { id: 'decimals-more', Icon: DecimalsArrowRight, label: 'More decimals', onSelect: act.more },
      { heading: 'Align' },
      ...prefixed('align', alignItems),
      { heading: 'Borders' },
      ...prefixed('borders', borderItems),
      { heading: 'Merge cells' },
      ...prefixed('merge', mergeItems),
      { heading: 'Rows' },
      { id: 'filter', Icon: filter ? FunnelX : Funnel, label: filter ? 'Remove filter' : `Create filter (row ${active.row + 1} as its header)`, onSelect: act.filter },
      ...(filter && active.col >= filter.c1 && active.col <= filter.c2 ? [{ id: 'filter-column', label: `Filter column ${colLetter}…`, onSelect: () => openFilterMenu(active.col) }] : []),
      ...prefixed('sort', sortItems),
    ]),
  ];

  // The selection in the app's status bar, beside the page's own items (the language "Sheet", the save state): the
  // sum, the average and the count of a range - of the sheet the bar speaks for, and of more than one cell.
  const stats = statsInSteps ? (statsLater && statsLater.values === values && statsLater.range === `${range.r1},${range.c1},${range.r2},${range.c2}` ? statsLater.stats : null) : statsNow;
  const statText = (n) => formatValue(Number.isInteger(n) ? n : Math.round(n * 1e4) / 1e4, null);
  const statLine = stats && stats.count > 0
    ? [stats.numbers > 0 ? `Sum ${statText(stats.sum)}` : null, stats.numbers > 0 ? `Average ${statText(stats.average)}` : null, `Count ${stats.count}`].filter(Boolean).join(' · ')
    : '';

  // The edit in the cell: a field over the cell, as wide as its column and as high as its lines (the cell's own
  // height at least; past twelve lines it scrolls inside). An edit in the formula bar shows its text here.
  const wrapped = !!activeCell && activeCell.w === 1;
  const cellEditor = (box) => (
    editing.from === 'cell' ? (
      <GrowingField
        autoFocus aria-label={`Cell ${activeKey}`} aria-multiline="true" data-testid="sheet-cell-editor" spellCheck={false}
        value={editing.draft} wrapped={wrapped} attach={(el) => { if (el) field.current = el; }}
        onChange={(e) => setEditing({ ...editing, draft: e.target.value })}
        onKeyDown={onEditorKey}
        onBlur={(e) => { if (!toMore(e)) finishEdit(0, 0); }}
        onMouseDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()} onContextMenu={(e) => e.stopPropagation()}
        style={{ minHeight: box.height }}
        className={`sc-sheet-cell-editor block w-full max-h-[18em] resize-none overflow-x-hidden px-2 leading-normal text-sm bg-os-input-bg text-os-text-primary border-2 border-os-blue outline-hidden ${isMobile ? 'py-2' : 'py-0.5'}`}
      />
    ) : (
      <div aria-hidden="true" style={{ minHeight: box.height }} className={`w-full px-2 text-sm leading-normal bg-os-input-bg text-os-text-primary border-2 border-os-blue overflow-hidden ${wrapped ? 'sc-sheet-wrap' : 'whitespace-pre'} ${isMobile ? 'py-2' : 'py-0.5'}`}>{editing.draft}</div>
    )
  );

  // (the phone's More while a cell is edited: the press on its button does not take the focus - and the keyboard -
  // from the field)
  const keepEditForMore = (e) => { if (isMobile && editing && e.target.closest && e.target.closest('[data-testid="sheet-more"]')) e.preventDefault(); };
  const hiddenOfTab = (index) => !!sheet.tabs[index] && hiddenRows(sheet.tabs[index], computed[index]).size > 0;

  // --- the menus of a cell, a column letter, a row number and a tab -------------------------------------------------
  const menuType = contextMenu.type;
  const keys = isMobile ? {} : clipboardShortcuts(isMac());
  const menuAt = contextMenu.target;
  const columnTarget = menuType === 'column' ? sortTargetOf(menuAt) : null;
  // (a row number's and a column letter's own entries: insert, delete, clear - the same for both)
  const lineItems = (axis, index) => {
    const lines = linesOf(axis, index);
    const n = lines[1] - lines[0] + 1;
    const word = axis === 'row' ? 'row' : 'column';
    const [before, after] = axis === 'row' ? ['above', 'below'] : ['left', 'right'];
    const insertLabel = (side) => (n === 1 ? `Insert ${word} ${side}` : `Insert ${n} ${word}s ${side}`);
    const id = `sheet-${word}-menu`;
    return (
      <>
        <ContextMenuItem icon={Plus} label={insertLabel(before)} disabled={readOnly} onClick={() => { closeContextMenu(); insertLines(axis, lines, false); }} testId={`${id}-insert-before`} />
        <ContextMenuItem icon={Plus} label={insertLabel(after)} disabled={readOnly} onClick={() => { closeContextMenu(); insertLines(axis, lines, true); }} testId={`${id}-insert-after`} />
        <ContextMenuItem action="delete" danger label={`Delete ${linesText(axis, lines)}`} disabled={readOnly} onClick={() => { closeContextMenu(); deleteLines(axis, lines); }} testId={`${id}-delete`} />
        <ContextMenuItem icon={Eraser} label={n === 1 ? `Clear ${word} contents` : `Clear contents of ${linesText(axis, lines)}`} disabled={readOnly} onClick={() => { closeContextMenu(); clearLines(axis, lines); }} testId={`${id}-clear`} />
        <ContextMenuDivider />
        <ContextMenuItem icon={EyeOff} label={`Hide ${linesText(axis, lines)}`} disabled={readOnly} onClick={() => { closeContextMenu(); hideLines(axis, lines); }} testId={`${id}-hide`} />
        {/* (what is hidden among the rows / columns of the menu, or right beside them: one entry for each run, by its name) */}
        {ops.hiddenRunsAt(tab, axis, lines[0], lines[1]).map((run) => (
          <ContextMenuItem key={run[0]} icon={Eye} label={`Show ${word}${run[0] === run[1] ? ` ${lineName(axis, run[0])}` : `s ${lineName(axis, run[0])}–${lineName(axis, run[1])}`}`} disabled={readOnly} onClick={() => { closeContextMenu(); showLines(axis, run[0], run[1]); }} testId={`${id}-show`} />
        ))}
        <ContextMenuDivider />
        {/* (the row / the column of the menu itself - one is frozen at most: "Freeze" on another moves the freeze) */}
        {frozenAt(axis) === index
          ? <ContextMenuItem icon={PinOff} label={`Unfreeze ${word} ${lineName(axis, index)}`} disabled={readOnly} onClick={() => { closeContextMenu(); freeze(axis, null); }} testId={`${id}-freeze`} />
          : <ContextMenuItem icon={Pin} label={`Freeze ${word} ${lineName(axis, index)}`} hint={frozenAt(axis) >= 0 ? `In place of ${word} ${lineName(axis, frozenAt(axis))}` : undefined} disabled={readOnly} onClick={() => { closeContextMenu(); freeze(axis, index); }} testId={`${id}-freeze`} />}
      </>
    );
  };
  const filterItem = (row, col, testId) => (filter
    ? <ContextMenuItem icon={FunnelX} label="Remove filter" disabled={readOnly} onClick={() => { closeContextMenu(); removeFilter(); }} testId={testId} />
    : <ContextMenuItem icon={Funnel} label="Create filter" hint={`Row ${row + 1} as its header`} disabled={readOnly} onClick={() => { closeContextMenu(); createFilter(row, col); }} testId={testId} />);

  return (
    <div ref={root} className="flex-1 flex flex-col min-h-0 bg-os-card" data-testid="sheet-editor" data-sheet-id={documentId}>
      {fileConflict && (
        <NoticeBanner tone="warning" testId="document-file-conflict" role="alert" title={fileConflict.trashed ? 'Moved to the trash:' : fileConflict.deleted ? 'Deleted outside Jacarium:' : 'Changed outside Jacarium:'}>
          <span>{fileConflict.deleted || fileConflict.trashed ? 'this file is no longer in the folder. The tab and its sheet are kept.' : 'this file was changed in another app, and you have unsaved changes here. Nothing has been overwritten.'}</span>
          <NoticeBannerAction onClick={() => onResolveFileConflict && onResolveFileConflict('mine')} testId="file-conflict-keep-mine">{fileConflict.deleted ? 'Keep mine (save the file again)' : 'Keep mine'}</NoticeBannerAction>
          <NoticeBannerAction onClick={() => onResolveFileConflict && onResolveFileConflict('theirs')} testId="file-conflict-reload-theirs">{fileConflict.deleted ? 'Close the tab' : 'Reload theirs'}</NoticeBannerAction>
        </NoticeBanner>
      )}
      {!locked && !mayWrite && <NoticeBanner tone="readonly" testId="sheet-shared-read-only" title="Read only:">this sheet is shared with you to read. Its owner can give you Read &amp; Write.</NoticeBanner>}
      {locked && <NoticeBanner tone="readonly" testId="sheet-locked" title="Locked:">this sheet is read-only. Unlock it from its menu to edit.</NoticeBanner>}

      {/* Toolbar: one tab stop, arrows between the buttons (the editor toolbar's model). On a phone it is the
          editor toolbar's phone form: a few buttons and "More", one swipeable row. */}
      <div ref={attachToolbar} onKeyDown={onToolbarKey} onFocus={onToolbarFocus} onMouseDown={keepEditForMore} role="toolbar" aria-label="Sheet toolbar" data-testid="sheet-toolbar" className="sc-editor-toolbar flex items-center gap-0.5 px-2 py-1 border-b border-os-border bg-os-card overflow-x-auto shrink-0">
        <ToolbarButton Icon={Undo2} title="Undo" onClick={() => { undo(); focusGrid(); }} disabled={readOnly || !history.past.length} testId="sheet-undo" />
        <ToolbarButton Icon={Redo2} title="Redo" onClick={() => { redo(); focusGrid(); }} disabled={readOnly || !history.future.length} testId="sheet-redo" />
        <ToolbarSeparator />
        <ToolbarButton Icon={Bold} title="Bold" pressed={flagOn('b')} disabled={readOnly} onClick={act.bold} testId="sheet-bold" />
        {!isMobile && (
          <>
            <ToolbarButton Icon={Italic} title="Italic" pressed={flagOn('i')} disabled={readOnly} onClick={act.italic} testId="sheet-italic" />
            <ToolbarButton Icon={Strikethrough} title="Strikethrough" pressed={flagOn('s')} disabled={readOnly} onClick={act.strike} testId="sheet-strike" />
            <ToolbarSeparator />
            <ToolbarButton Icon={DollarSign} title="Currency" pressed={!!activeCell && activeCell.f === 'currency'} disabled={readOnly} onClick={act.currency} testId="sheet-currency" />
            <ToolbarButton Icon={Percent} title="Percent" pressed={!!activeCell && activeCell.f === 'percent'} disabled={readOnly} onClick={act.percent} testId="sheet-percent" />
            <ToolbarButton Icon={DecimalsArrowLeft} title="Fewer decimals" disabled={readOnly} onClick={act.fewer} testId="sheet-decimals-fewer" />
            <ToolbarButton Icon={DecimalsArrowRight} title="More decimals" disabled={readOnly} onClick={act.more} testId="sheet-decimals-more" />
            <ToolbarSeparator />
            <MenuButton menu={alignMenu} Icon={activeCell && activeCell.a === 'c' ? AlignCenter : activeCell && activeCell.a === 'r' ? AlignRight : AlignLeft} title="Align" disabled={readOnly} testId="sheet-align" />
            <MenuButton menu={borderMenu} Icon={Grid2x2} title="Borders" disabled={readOnly} testId="sheet-borders" />
            {/* (with a merge in the selection the button is Unmerge's: its icon and its name say so, and Unmerge is the menu's first entry) */}
            <MenuButton menu={mergeMenu} Icon={hasMerge ? TableCellsSplit : TableCellsMerge} title={hasMerge ? 'Unmerge cells' : 'Merge cells'} disabled={readOnly} testId="sheet-merge" />
            <ToolbarButton Icon={WrapText} title="Wrap text" pressed={flagOn('w')} disabled={readOnly} onClick={act.wrap} testId="sheet-wrap" />
            <ToolbarSeparator />
            {/* (the one button of the charts: it shows and hides their panel, and is on while the panel shows) */}
            <ToolbarButton Icon={ChartColumn} title="Charts" pressed={chartsShown} onClick={act.charts} testId="sheet-charts-button" />
            <div className="flex-1" />
            <ToolbarButton Icon={Upload} title="Import CSV into a new tab" disabled={readOnly} onClick={act.importCsv} testId="sheet-import" />
          </>
        )}
        {isMobile && (
          <>
            {/* a finger has no Shift and no drag over the cells (a drag scrolls): the range ends at the next cell tapped */}
            <ToolbarButton Icon={SquareDashedMousePointer} title="Select a range: tap its last cell" pressed={extending} onClick={() => setExtending((on) => !on)} testId="sheet-select-range" />
            <ToolbarButton Icon={Pencil} title="Edit cell" disabled={readOnly} onClick={act.edit} testId="sheet-edit-cell" />
            <MenuButton menu={moreMenu} Icon={Ellipsis} title="More" testId="sheet-more" />
          </>
        )}
      </div>
      {!isMobile && (
        <>
          <Menu menu={alignMenu} label="Align" testId="sheet-align-menu" items={alignItems} />
          <Menu menu={borderMenu} label="Borders" testId="sheet-borders-menu" items={borderItems} />
          <Menu menu={mergeMenu} label="Merge cells" testId="sheet-merge-menu" items={mergeItems} />
        </>
      )}
      {/* (More closed while a cell is edited, without "Done": the caret is back in the field) */}
      {isMobile && <Menu menu={moreMenu} label="More" testId="sheet-more-menu" items={moreItems} onClosed={() => { if (editing && field.current) { const el = field.current; setTimeout(() => { if (el.isConnected) el.focus({ preventScroll: true }); }, 0); } }} />}

      {/* The name box and the formula bar */}
      <div className="flex items-stretch border-b border-os-border bg-os-card shrink-0 text-sm">
        <output aria-label="Selected cells" data-testid="sheet-name-box" className="w-24 shrink-0 px-3 py-1.5 border-r border-os-border text-os-text-secondary font-mono text-center truncate">{rangeName({ row: range.r1, col: range.c1 }, { row: range.r2, col: range.c2 })}</output>
        {/* "fx": the list of the functions (SheetFunctionPicker). The press does not take the focus - the caret of an edit stays where it is */}
        <button
          type="button" ref={fxButton} data-testid="sheet-fx" aria-label="Insert function" aria-haspopup="dialog" aria-expanded={!!fxMenu}
          title={readOnly ? 'This sheet is read-only: a function cannot be inserted' : 'Insert function'} disabled={readOnly}
          onMouseDown={(e) => e.preventDefault()} onClick={() => (fxMenu ? closeFx() : openFx())}
          className={`${TOOLBAR_BUTTON} sc-sheet-fx shrink-0 self-stretch px-2 text-sm border-r border-os-border`}
        >
          <span className="italic">fx</span>
          <ChevronDown size={12} aria-hidden="true" className="text-os-text-secondary" />
        </button>
        <div className="sc-sheet-formula relative flex-1 min-w-0 font-mono">
          {spans && <div aria-hidden="true" data-testid="sheet-formula-colours" className="absolute inset-0 px-1 py-1.5 leading-normal whitespace-pre overflow-hidden pointer-events-none text-os-text-primary">{spans.map((span, i) => <span key={i} data-kind={span.kind} data-problem={span.problem ? 'true' : undefined}>{span.text}</span>)}{'\n'}</div>}
          <GrowingField
            aria-label="Formula bar" aria-multiline="true" data-testid="sheet-formula-bar" spellCheck={false} readOnly={readOnly}
            value={barValue} grow={barGrows} attach={(el) => { bar.current = el; if (el && editing && editing.from === 'bar') field.current = el; }}
            onFocus={(e) => { field.current = e.currentTarget; if (!editing && !readOnly) setEditing({ row: active.row, col: active.col, draft: editText(activeCell), from: 'bar', tabId: tab.id }); }}
            onChange={(e) => setEditing(editing ? { ...editing, draft: e.target.value, from: 'bar' } : { row: active.row, col: active.col, draft: e.target.value, from: 'bar', tabId: tab.id })}
            onKeyDown={(e) => { if (editing) onEditorKey(e); }}
            onBlur={(e) => { if (editing && editing.from === 'bar' && !toMore(e)) finishEdit(0, 0); }}
            onScroll={(e) => { const under = e.currentTarget.previousSibling; if (under) { under.scrollLeft = e.currentTarget.scrollLeft; under.scrollTop = e.currentTarget.scrollTop; } }}
            className={`relative block w-full max-h-[9em] resize-none px-1 py-1.5 leading-normal bg-transparent outline-hidden ${barGrows ? '' : 'overflow-hidden'} focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-os-blue/40 ${spans ? 'sc-sheet-formula-input' : 'text-os-text-primary'}`}
          />
        </div>
        {/* (another tab is in view while a formula is typed: whose formula it is) */}
        {editAway && <output data-testid="sheet-editing-hint" className="shrink-0 self-center px-2 text-xs text-os-text-secondary whitespace-nowrap border-l border-os-border">{`Editing ${quoteSheetName(sheet.tabs[editTab].name)}!${cellKey(editing.row, editing.col)}`}</output>}
      </div>

      <div ref={body} className={`flex flex-1 min-h-0 overflow-hidden ${chartsStacked ? 'flex-col' : ''}`} data-testid="sheet-body" data-panel-row>
      <div className="flex flex-col flex-1 min-w-0 min-h-0">
      <SheetGrid
        key={tab.id}
        gridId={gridId} tab={tab} values={values} rowsShown={rowsShown} label={`${title || 'Sheet'}, tab ${tab.name}`}
        selection={selection} editing={editAway ? null : editing} readOnly={readOnly} editor={cellEditor}
        onPoint={editing && !readOnly && editing.draft[0] === '=' ? pointNow : null} marks={refMarks}
        onHeaderMenu={(e, kind, index) => { if (editing) finishEdit(0, 0); openContextMenu(e, kind === 'col' ? 'column' : 'row', index); }}
        onFilterButton={openFilterMenu} filterOpen={filterMenu ? filterMenu.col : null}
        onSelect={(anchor, focus, { still = false } = {}) => {
          if (editing) { const away = editAway; finishEdit(0, 0); if (away) return; }   // (finished from another tab: the edited cell's tab shows again, with its own selection)
          if (extending) { setExtending(false); setSelection((s) => ({ anchor: s.anchor, focus })); return; }
          setSelection(still ? { anchor, focus, still: true } : { anchor, focus });
        }}
        touch={isMobile}
        onCellMenu={(e, at) => openContextMenu(e, 'cell', at)}
        onExtend={(focus) => setSelection((s) => ({ anchor: s.anchor, focus }))}
        onEdit={(at) => startEdit(at)}
        onResizeColumn={(col, width) => commit((s) => ops.setColumnWidth(s, tabIndex, colName(col), width))}
        onResizeColumns={(list) => commit((s) => ops.setColumnWidths(s, tabIndex, Object.fromEntries(list.map(({ col, width }) => [colName(col), width]))))}
        onKeyDown={onGridKey} onCopy={onCopy} onCut={onCut} onPaste={onPaste}
        onFill={(source, target) => fill(source, target)} onFillToEnd={fillToEnd}
        onShowLines={showLines}
      />
      </div>
      {chartsShown && (() => {
        const panel = (
          <Suspense fallback={null}>
            <SheetCharts
              key={tab.id} tab={tab} values={values} hidden={hidden} readOnly={readOnly} sheetTitle={title} storageId={documentId || ''} selection={range}
              docked={!chartsStacked} compact={chartsStacked} motionKey={CHARTS_STACKED_KEY} shownId={shownChart}
              onAdd={addChart} onChange={(id, change) => commit((s) => ops.updateChart(s, tabIndex, id, change))} onDelete={(id) => commit((s) => ops.deleteChart(s, tabIndex, id))}
              onSelectRange={selectChartRange} onClose={() => { showCharts(false); focusGrid(); }} onKeyDown={onChartsKey}
            />
          </Suspense>
        );
        // (beside the grid: the app's resizable column - its handle, its keys, its remembered width - never more than
        // two thirds of the pane)
        return chartsStacked ? panel : <ResizableSidebar overlay motion side="right" storageKey={CHARTS_WIDTH_KEY} defaultWidth={360} minWidth={260} maxWidth={900} zenLabel={null} className="max-w-[66%]" testId="sheet-charts-column">{panel}</ResizableSidebar>;
      })()}
      </div>

      {/* The tabs of the sheet */}
      <div className="sc-sheet-tabs flex items-stretch border-t border-os-border bg-os-card-secondary shrink-0 overflow-x-auto" role="tablist" aria-label="Sheet tabs" data-testid="sheet-tabs">
        {sheet.tabs.map((t, index) => (
          <SheetTab key={t.id} name={t.name} selected={index === tabIndex} editing={!!editing && editAway && index === editTab} onPress={(e) => { if (e.button === 0 && tabKeepsEdit(index)) e.preventDefault(); }} onShow={() => (tabKeepsEdit(index) ? showTabEditing(index) : goToTab(index))} onRename={() => { if (!readOnly) setRenaming(index); }} onMenu={(e) => openContextMenu(e, 'tab', index)} />
        ))}
        <button type="button" title="New tab" aria-label="New tab" disabled={readOnly} data-testid="sheet-add-tab" onClick={() => commit((s) => ops.addTab(s), { tabTo: sheet.tabs.length, select: { anchor: A1, focus: A1 } })} className="px-3 text-os-text-secondary hover:bg-os-card disabled:opacity-50 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-os-blue/40">
          <Plus size={14} aria-hidden="true" />
        </button>
      </div>

      {statusActive && (
        <StatusBarItems>
          {/* (one item that may be cut when the bar is narrow - the whole line is its title; Count stays readable first
              to go is the end) */}
          {statLine && (
            <span className="min-w-0 truncate" title={statLine} data-testid="status-bar-sheet-selection">
              {stats.numbers > 0 && <><span data-testid="status-bar-sheet-sum">{`Sum ${statText(stats.sum)}`}</span>{' · '}<span data-testid="status-bar-sheet-average">{`Average ${statText(stats.average)}`}</span>{' · '}</>}
              <span data-testid="status-bar-sheet-count">{`Count ${stats.count}`}</span>
            </span>
          )}
        </StatusBarItems>
      )}

      <ContextMenu ref={contextMenuRef} isVisible={contextMenu.visible} x={contextMenu.x} y={contextMenu.y} onClose={closeContextMenu} label={MENU_LABELS[menuType] || 'Tab actions'} testId={`sheet-${menuType || 'tab'}-menu`}>
        {menuType === 'cell' && (
          <>
            <ContextMenuItem icon={Pencil} label="Edit" disabled={readOnly} onClick={() => { const at = menuAt; closeContextMenu(); startEdit(at); }} testId="sheet-cell-menu-edit" />
            {/* (Cut / Copy / Paste as in the editor's menu: the shared icons, the keys at the right - not on a phone, which has none) */}
            <ContextMenuItem action="cut" label="Cut" shortcut={keys.cut} disabled={readOnly} onClick={() => { closeContextMenu(); act.cut(); }} testId="sheet-cell-menu-cut" />
            <ContextMenuItem action="copy" label="Copy" shortcut={keys.copy} onClick={() => { closeContextMenu(); act.copy(); focusGrid(); }} testId="sheet-cell-menu-copy" />
            <ContextMenuItem action="paste" label="Paste" shortcut={keys.paste} disabled={readOnly} onClick={() => { closeContextMenu(); act.paste(); }} testId="sheet-cell-menu-paste" />
            <ContextMenuItem label="Paste values only" disabled={readOnly} onClick={() => { closeContextMenu(); act.pasteValues(); }} testId="sheet-cell-menu-paste-values" />
            <ContextMenuItem icon={Eraser} label="Clear" disabled={readOnly} onClick={() => { closeContextMenu(); act.clear(); }} testId="sheet-cell-menu-clear" />
            <ContextMenuDivider />
            {range.r1 !== range.r2 && (
              <>
                <ContextMenuItem icon={ArrowDownAZ} label={`Sort range by column ${colLetter}, A to Z`} disabled={readOnly} onClick={() => { closeContextMenu(); sortSelection(false); }} testId="sheet-cell-menu-sort-asc" />
                <ContextMenuItem icon={ArrowDownZA} label={`Sort range by column ${colLetter}, Z to A`} disabled={readOnly} onClick={() => { closeContextMenu(); sortSelection(true); }} testId="sheet-cell-menu-sort-desc" />
              </>
            )}
            {filterItem(menuAt.row, menuAt.col, 'sheet-cell-menu-filter')}
            <ContextMenuItem icon={ChartColumn} label="New chart from selection" disabled={readOnly} onClick={() => { closeContextMenu(); act.chart(); }} testId="sheet-cell-menu-chart" />
            <ContextMenuDivider />
            {mergeItems.map((choice) => (
              <ContextMenuItem key={choice.id} icon={choice.Icon} label={choice.label} disabled={choice.disabled} onClick={() => { closeContextMenu(); choice.onSelect(); }} testId={`sheet-cell-menu-merge-${choice.id}`} />
            ))}
          </>
        )}
        {menuType === 'column' && (
          <>
            <ContextMenuItem icon={ArrowDownAZ} label="Sort A to Z" disabled={readOnly || !columnTarget} onClick={() => { const col = menuAt; closeContextMenu(); sortColumn(col, false); }} testId="sheet-column-menu-sort-asc" />
            <ContextMenuItem icon={ArrowDownZA} label="Sort Z to A" disabled={readOnly || !columnTarget} onClick={() => { const col = menuAt; closeContextMenu(); sortColumn(col, true); }} testId="sheet-column-menu-sort-desc" />
            {filter && menuAt >= filter.c1 && menuAt <= filter.c2 && (
              <>
                <ContextMenuDivider />
                <ContextMenuItem icon={Funnel} label={`Filter column ${colName(menuAt)}…`} onClick={() => { const col = menuAt; closeContextMenu(); openFilterMenu(col); }} testId="sheet-column-menu-filter" />
              </>
            )}
            <ContextMenuDivider />
            {lineItems('col', menuAt)}
          </>
        )}
        {menuType === 'row' && (
          <>
            {lineItems('row', menuAt)}
            <ContextMenuDivider />
            {filterItem(menuAt, null, 'sheet-row-menu-filter')}
          </>
        )}
        {menuType === 'tab' && (
          <>
            <ContextMenuItem action="rename" label="Rename" disabled={readOnly} onClick={() => { setRenaming(menuAt); closeContextMenu(); }} testId="sheet-tab-rename" />
            <ContextMenuItem action="export" label="Export CSV" hint={hiddenOfTab(menuAt) ? 'The rows the filter shows' : undefined} onClick={() => { const index = menuAt; closeContextMenu(); exportCsv(index); }} testId="sheet-tab-export-csv" />
            <ContextMenuItem icon={X} danger label="Delete Tab" disabled={readOnly || sheet.tabs.length <= 1} onClick={() => { setRemoving(menuAt); closeContextMenu(); }} testId="sheet-tab-delete" />
          </>
        )}
      </ContextMenu>
      {filterMenu && filter && (
        <SheetFilterPopover
          key={`${tab.id}-${filterMenu.col}`}
          column={colName(filterMenu.col)} title={formatValue(values.get(cellKey(filter.row, filterMenu.col)), tab.cells[cellKey(filter.row, filterMenu.col)]).replace(/\s*\n\s*/g, ' ')}
          values={distinctValues(tab, values, filterMenu.col)} criterion={criterionOf(filter, filterMenu.col)} anchor={filterMenu.anchor} mobile={isMobile}
          onApply={(criterion) => { const col = filterMenu.col; setFilterMenu(null); commit((s) => ops.setFilterColumn(s, tabIndex, col, criterion)); focusGrid(); }}
          onSort={(descending) => { const col = filterMenu.col; setFilterMenu(null); sortColumn(col, descending); }}
          onClose={closeFilterMenu}
        />
      )}
      {editing && !readOnly && !fxMenu && <SheetFormulaAssist ref={assist} field={field} from={editing.from} text={editing.draft} mobile={isMobile} onAccept={acceptSuggestion} />}
      {fxMenu && !readOnly && <SheetFunctionPicker anchor={fxMenu.anchor} mobile={isMobile} onChoose={chooseFunction} onClose={closeFx} />}
      <NameDialog
        isOpen={renaming !== null && !!sheet.tabs[renaming]} title="Rename Tab" label="Tab name" confirmText="Rename" testId="sheet-tab-name"
        initialValue={renaming !== null && sheet.tabs[renaming] ? sheet.tabs[renaming].name : ''}
        onConfirm={async (name) => { const next = ops.renameTab(sheet, renaming, name); commit(() => next); }}
        onClose={() => setRenaming(null)}
      />
      {removing !== null && sheet.tabs[removing] && (
        <ConfirmationModal
          isOpen title="Delete Tab" message={`Delete the tab "${sheet.tabs[removing].name}" and everything in it? Formulas on other tabs that read it will show #REF!. Undo brings it back.`}
          confirmText="Delete" dangerous
          onConfirm={() => { const index = removing; setRemoving(null); commit((s) => ops.deleteTab(s, index), { tabTo: Math.max(0, Math.min(tabIndex > index ? tabIndex - 1 : tabIndex, sheet.tabs.length - 2)), select: { anchor: A1, focus: A1 } }); }}
          onClose={() => setRemoving(null)}
        />
      )}
      {mergeAsk && (
        <ConfirmationModal
          isOpen title="Merge cells" message="Merging keeps only the upper-left value. The other values in the selection are removed. Undo brings them back."
          confirmText="Merge"
          onConfirm={() => { const mode = mergeAsk; setMergeAsk(null); mergeNow(mode); }}
          onClose={() => { setMergeAsk(null); focusGrid(); }}
        />
      )}
      <SheetCsvImportModal isOpen={showImport} onClose={() => setShowImport(false)} onImport={importCsv} target="a new tab of this sheet" />
    </div>
  );
}
