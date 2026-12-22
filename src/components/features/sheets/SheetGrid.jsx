import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronsLeftRight, ChevronsUpDown, Funnel } from 'lucide-react';
import { DEFAULT_COL_WIDTH, SHEET_LIMITS, cellKey, colName, frozenLine, hiddenLines } from '../../../utils/sheets/model.js';
import { alignmentOf, formatValue } from '../../../utils/sheets/format.js';
import { createTextMeasure, fitColumnWidths } from '../../../utils/sheets/columnFit.js';
import { createRowHeights, isTallCell, tallCells } from '../../../utils/sheets/rowHeights.js';
import { anchorOf, expandRange, isOneCell, mergeAt, mergesOf, mergesOfRow } from '../../../utils/sheets/merges.js';
import { pinned, rowAt, rowOffsets, scrollHeightCap, scrollScale, scrollTopToReveal, visibleRange } from '../../../utils/windowedRows.js';
import { useLongPress } from '../../../hooks/useLongPress';
import { afterPanelMotion, panelMotionRunning } from '../../../utils/panelMotion';

/**
 * The grid of a Sheet tab: column letters, row numbers and the cells - WINDOWED on both axes with the Files
 * tree's windowing (src/utils/windowedRows.js): only the rows and columns in view (and a few around them) are
 * in the page, whatever the size of the tab, and the scrollbars are those of the whole tab.
 *
 * It draws and reports; it holds no sheet state. The editor (SheetEditor) owns the selection, the editing and
 * the keys: the grid element takes the keyboard focus (one tab stop) and names the active cell to assistive
 * technology with aria-activedescendant - role="grid" of role="row"s of role="gridcell"s, with aria-rowcount /
 * aria-colcount for the whole tab and aria-rowindex / aria-colindex on what is rendered.
 *
 * Sizes follow the text: the row height is measured from a cell of the page's own text size (so Settings >
 * Accessibility's text size and "scale the interface" grow the rows and the default column width with it).
 *
 * Rows have their OWN heights (src/utils/sheets/rowHeights.js): a row with a cell of several lines - text with
 * line breaks, or Wrap text broken within the column - is as high as that cell (ten lines at most; the cell
 * clips the rest with an ellipsis). The offsets of the windowing are built from those heights, so the scrollbar,
 * the row numbers, the selection, the editor's place and "bring the active cell into view" all use them. A wrapped
 * cell is measured in the page, in a hidden cell of the grid's own font - once, and again only when its text,
 * its column's width or the text size changes.
 *
 * A tab's filter (tab.filter): the cells of its header row carry a dropdown button (`onFilterButton`); the rows
 * it hides are not in `rowsShown` - the row numbers jump over them, and aria-rowindex stays the real row.
 * A right click on a column letter or a row number - a long press on a phone, as on a cell - is `onHeaderMenu`.
 * A press on a letter or a number selects the whole column or row; with Shift it selects from the selected one to
 * it, and dragged along the letters or the numbers it selects every one the pointer passes.
 *
 * The FILL HANDLE (`onFill`; never on a sheet that is read-only, never while a cell is edited): a small square in
 * the accent at the bottom right corner of the selection, a crosshair under the pointer - not a tab stop and not
 * in the accessibility tree (the grid is the one stop; the editor's Fill down / Fill right keys are the keyboard's
 * way). Dragged, it shows the range that would be filled in a dashed outline - down, up, right or left of the
 * selection, whichever the pointer is further out in - and the release reports `onFill(source, target)`. Near an
 * edge of the grid the drag scrolls it (the places are those of the windowing's offsets, so the rows' own heights
 * and the rows a filter hides are what they are on the screen: the outline runs over the shown rows). A double
 * click - a double tap - is `onFillToEnd`. Pointer events with touch-action none: a finger drags it without
 * scrolling the grid; on a phone the square has a finger-sized area around it.
 *
 * MERGED cells (model.js `merges`, src/utils/sheets/merges.js): a merge is one cell - the upper-left one, drawn
 * once over the place of all its cells (aria-rowspan / aria-colspan say how many), whatever part of it is in view;
 * the cells it covers are not drawn. A press anywhere in it is a press on that cell; the selection's outline and
 * the editor are as large as the merge.
 *
 * HIDDEN rows and columns (model.js `hidden`, hidden by the person - apart from the rows a filter hides): a hidden
 * column has no width and is not drawn; a hidden row is not among `rowsShown`. Where some are hidden a small
 * marker sits on the border between the letters / the numbers: a click is `onShowLines(axis, first, last)`.
 *
 * The FROZEN row and column (model.js `frozen`: one of each at most): the row is where it belongs until the grid
 * is scrolled past it - then it stays at the top, under the column letters, and the rows after it go on under
 * it; scrolled back, it is in its own place again. The column the same at the left, beside the row numbers. Both
 * are the browser's own sticky positioning, so nothing is computed while the grid scrolls and a finger scrolls it
 * as before: the frozen row is the one row that is laid out in the flow (its place is a margin), every row is a
 * flex line whose frozen cell is a sticky item, and both are in the page whatever the window of rows and columns
 * is. They lie over what scrolls under them, so the selection is drawn IN their cells (a tint, the active cell's
 * outline) and not by the overlays of the rest; the editor and the fill handle of a cell that is held in place
 * are put where it is held. A thicker line marks the row / the column while it is held. The active cell is
 * brought into view beside them, never under them.
 *
 * POINTING (`onPoint`, given while a formula is typed): a press on a cell or on a column letter is first offered
 * to the editor - `onPoint(at, 'start')`, `at` a cell { row, col } or a whole column { col, whole: true }. When
 * it takes it (true: the caret is where a reference can go) the press keeps the focus where the formula is typed
 * and selects nothing, and a drag reports every cell passed with 'extend'. `marks`: the cells the formula names
 * on this tab, drawn as dashed outlines ([{ r1, c1, r2, c2, cross }] - `cross`: read from another tab's formula).
 *
 * The COLUMNS' WIDTHS (never on a sheet that is read-only): the right border of a column letter is dragged
 * (`onResizeColumn`), within SHEET_LIMITS' least and greatest width. A DOUBLE CLICK on it fits the column to its
 * content, as the sidebars' resize handle fits the widest name (src/utils/sheets/columnFit.js: every filled cell
 * of the column, in view or not, the letter and a filter's dropdown; the same limits); with whole columns
 * selected and the border one of theirs, each of them is fitted. `onResizeColumns([{ col, width }])` reports
 * them together: one change, one undo step. A column with nothing in it stays as it is. Not on a phone, where
 * the sidebars have no handle either. The rows have no border to drag: their heights follow their cells.
 */
const AL = { l: 'text-left justify-start', c: 'text-center justify-center', r: 'text-right justify-end' };
const cellId = (gridId, row, col) => `${gridId}-${cellKey(row, col)}`;
const NO_HEIGHTS = new Map();

export default function SheetGrid({
  gridId, tab, values, rowsShown = null,
  selection, editing = null, readOnly = false,
  onSelect, onExtend, onEdit, onResizeColumn, onResizeColumns = null,
  onKeyDown, onCopy, onCut, onPaste,
  editor = null, label = 'Sheet',
  touch = false, onCellMenu = null, onHeaderMenu = null, onFilterButton = null, filterOpen = null,
  onFill = null, onFillToEnd = null, onShowLines = null,
  onPoint = null, marks = null,
}) {
  const scroller = useRef(null);
  const probe = useRef(null);
  const [view, setView] = useState({ top: 0, ptop: 0, left: 0, width: 800, height: 400 });   // top: of the rows (virtual); ptop: the scroll position
  const pin = useRef(null);   // { p, v }: the scroll position written for an exact virtual one (windowedRows.js pinned)
  const [unit, setUnit] = useState({ row: 28, line: 21, scale: 1 });
  const measurer = useRef(null);   // the hidden cell a wrapped text is measured in
  const [rowHeights] = useState(createRowHeights);
  const [heights, setHeights] = useState(NO_HEIGHTS);   // row -> height, of the rows taller than one line
  const [resizing, setResizing] = useState(null);   // { col, width } while a column's edge is dragged
  const drag = useRef(null);
  const [fillTo, setFillTo] = useState(null);   // the range a drag of the fill handle would fill (with the selection)
  const filling = useRef(null);

  // the row height and the scale of the default widths, from the text as it is rendered here
  useLayoutEffect(() => {
    const el = probe.current;
    if (!el) return undefined;
    const measure = () => {
      const height = Math.max(22, Math.ceil(el.getBoundingClientRect().height));
      const style = getComputedStyle(el);
      const font = parseFloat(style.fontSize) || 14;
      const line = parseFloat(style.lineHeight) || Math.round(font * 1.5);
      setUnit((u) => (u.row === height && u.line === line && u.scale === font / 14 ? u : { row: height, line, scale: font / 14 }));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return undefined;
    const exact = () => setView((v) => (v.width === el.clientWidth && v.height === el.clientHeight ? v : { ...v, width: el.clientWidth, height: el.clientHeight }));
    let forget = null;
    // While a panel beside the grid opens or closes (the charts: src/utils/panelMotion.js) the grid's room changes
    // with every frame: it is not measured frame by frame. Room that shrinks needs no cell that is not there; room
    // that grows is taken ONCE as all the room of the row (what the grid has when the panel is gone), and the exact
    // size is measured once when the motion has ended.
    const measure = () => {
      if (!panelMotionRunning()) { exact(); return; }
      const row = el.closest('[data-panel-row]');
      if (row) setView((v) => (el.clientWidth <= v.width && el.clientHeight <= v.height ? v : { ...v, width: Math.max(v.width, row.clientWidth), height: Math.max(v.height, row.clientHeight) }));
      if (forget) forget();
      forget = afterPanelMotion(() => { forget = null; exact(); });
    };
    exact();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => { observer.disconnect(); if (forget) forget(); };
  }, []);

  const PAD = touch ? 'py-2.5' : 'py-1';
  const filter = tab.filter || null;
  const rowCount = rowsShown ? rowsShown.length : tab.rows;
  const rowOf = (index) => (rowsShown ? rowsShown[index] : index);
  const headW = Math.round((String(tab.rows).length * 9 + 22) * unit.scale);
  const headH = unit.row;
  // the columns and rows the person hid (model.js `hidden`): a hidden column has no width; the hidden rows are
  // not in `rowsShown` (the editor leaves them out, with the rows the filter hides)
  const hiddenColList = hiddenLines(tab, 'col'); const hiddenRowList = hiddenLines(tab, 'row');
  const hiddenCols = useMemo(() => new Set(hiddenColList), [hiddenColList]);
  const widthOf = (col) => (hiddenCols.has(col) ? 0 : resizing && resizing.col === col ? resizing.width : Math.round((tab.widths[colName(col)] || DEFAULT_COL_WIDTH) * unit.scale));
  // eslint-disable-next-line react-hooks/exhaustive-deps -- widthOf reads exactly these
  const colOffsets = useMemo(() => rowOffsets(tab.cols, widthOf), [tab.cols, tab.widths, unit.scale, resizing, hiddenCols]);
  // the rows that are taller than a line: found in one walk of the cells, measured when they changed
  const tall = useMemo(() => tallCells(tab, values), [tab, values]);
  useLayoutEffect(() => {
    const el = measurer.current;
    if (!el) return;
    const measure = (text, width, cell) => {
      el.style.width = `${width}px`;
      el.style.fontWeight = cell.bold ? '600' : '';
      el.style.fontStyle = cell.italic ? 'italic' : '';
      el.textContent = text;
      return el.getBoundingClientRect().height;
    };
    const update = () => {
      const next = rowHeights(tall, unit, widthOf, measure);
      el.textContent = '';
      setHeights((old) => (old === next ? old : next));
    };
    update();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- widthOf reads the widths, the scale and the drag
  }, [rowHeights, tall, unit, tab.widths, resizing, hiddenCols]);
  const rowOffs = useMemo(() => rowOffsets(rowCount, (index) => heights.get(rowsShown ? rowsShown[index] : index) || unit.row), [rowCount, unit.row, heights, rowsShown]);
  const totalW = colOffsets[tab.cols];
  const totalH = rowOffs[rowCount];
  // More rows than an element can be high (windowedRows.js scrollScale): the scroll space is scaled, and what is
  // drawn is placed by its own offset less `shift` - exact near the view. Not scaled: shift is 0, as ever.
  const scale = useMemo(() => scrollScale(headH + totalH, view.height, scrollHeightCap()), [headH, totalH, view.height]);
  const shift = scale.scaled ? view.top - view.ptop : 0;
  /** The virtual position of the view's top, for the scroller as it is now. */
  const topNow = () => { const el = scroller.current; return el ? pinned(scale, pin.current, el.scrollTop) : 0; };
  /** Scroll so that the view's top is at the virtual position `top`: exactly there, whatever the scale. */
  const scrollToTop = (top) => {
    const el = scroller.current;
    if (!el) return;
    if (!scale.scaled) { if (top !== el.scrollTop) el.scrollTop = top; return; }
    const most = headH + totalH - el.clientHeight;
    const v = Math.max(0, Math.min(most, top));
    const p = Math.round(scale.toPhysical(v));
    pin.current = { p, v };
    if (el.scrollTop !== p) el.scrollTop = p;
    setView((old) => (old.top === v && old.ptop === p ? old : { ...old, top: v, ptop: p }));
  };
  const rows = visibleRange(rowOffs, view.top, view.height - headH, 6);
  const cols = visibleRange(colOffsets, view.left, view.width - headW, 3);

  // the frozen row and column (among what shows: a hidden one, or a row the filter hides, holds nothing in place)
  const frozenRow = frozenLine(tab, 'row');
  const frozenIndex = frozenRow < 0 || frozenRow >= tab.rows ? -1 : rowsShown ? rowsShown.indexOf(frozenRow) : frozenRow;
  const frozenColAt = frozenLine(tab, 'col');
  const frozenCol = frozenColAt >= 0 && frozenColAt < tab.cols && !hiddenCols.has(frozenColAt) ? frozenColAt : -1;
  const frozenH = frozenIndex >= 0 ? rowOffs[frozenIndex + 1] - rowOffs[frozenIndex] : 0;
  const frozenW = frozenCol >= 0 ? colOffsets[frozenCol + 1] - colOffsets[frozenCol] : 0;
  // (held in place: scrolled past - what the browser's sticky positioning does, said here for the line that marks it
  // and for the overlays that belong to a held cell)
  const rowHeld = frozenIndex >= 0 && view.top > rowOffs[frozenIndex];
  const colHeld = frozenCol >= 0 && view.left > colOffsets[frozenCol];
  const inFrozen = (row, col) => (frozenIndex >= 0 && row === frozenRow) || (frozenCol >= 0 && col === frozenCol);
  /** A box of the grid's content for a cell that may be held in place: where it is on the screen now. */
  const heldBox = (box, row, col) => {
    if (!box) return box;
    const top = rowHeld && row === frozenRow ? view.ptop + headH : box.top;
    const left = colHeld && col === frozenCol ? view.left + headW : box.left;
    return top === box.top && left === box.left ? box : { ...box, top, left };
  };

  const onScroll = (e) => {
    const el = e.currentTarget;
    const top = pinned(scale, pin.current, el.scrollTop);
    if (pin.current && Math.abs(el.scrollTop - pin.current.p) >= 1) pin.current = null;   // (scrolled on: the proportion from here)
    setView((v) => (v.top === top && v.ptop === el.scrollTop && v.left === el.scrollLeft ? v : { ...v, top, ptop: el.scrollTop, left: el.scrollLeft }));
  };

  // the active cell is brought into view when it changes (never on a plain scroll)
  const focus = selection.focus;
  const focusIndex = rowsShown ? rowsShown.indexOf(focus.row) : focus.row;
  useEffect(() => {
    const el = scroller.current;
    if (!el || focusIndex < 0 || selection.still) return;
    const now = topNow();
    let top = scrollTopToReveal(rowOffs, focusIndex, now, el.clientHeight - headH);
    let left = scrollTopToReveal(colOffsets, focus.col, el.scrollLeft, el.clientWidth - headW);
    // (a cell of the frozen row / column is in view wherever the grid is: it is held there)
    if (focusIndex === frozenIndex) top = now;
    if (focus.col === frozenCol) left = el.scrollLeft;
    // (a cell after the frozen row / column shows under / right of it, not behind it)
    if (frozenIndex >= 0 && focusIndex > frozenIndex && rowOffs[focusIndex] - frozenH < top) top = Math.max(0, rowOffs[focusIndex] - frozenH);
    if (frozenCol >= 0 && focus.col > frozenCol && colOffsets[focus.col] - frozenW < left) left = Math.max(0, colOffsets[focus.col] - frozenW);
    if (top !== now) scrollToTop(top);
    if (left !== el.scrollLeft) el.scrollLeft = left;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the active cell moves
  }, [focus.row, focus.col, focusIndex, tab.id]);

  // (merged cells - merges.js: the selection covers every merge it reaches into, and the active cell is its merge's
  // upper-left cell)
  const { r1, c1, r2, c2 } = expandRange(tab, { r1: Math.min(selection.anchor.row, selection.focus.row), c1: Math.min(selection.anchor.col, selection.focus.col), r2: Math.max(selection.anchor.row, selection.focus.row), c2: Math.max(selection.anchor.col, selection.focus.col) });
  const inSelection = (row, col) => row >= r1 && row <= r2 && col >= c1 && col <= c2;
  const active = anchorOf(tab, selection.anchor);

  // --- the pointer: a press selects, a drag extends, a double click edits -------------------------------------
  const cellAt = (target) => {
    const el = target && typeof target.closest === 'function' ? target.closest('[data-row][data-col]') : null;
    return el ? { row: Number(el.dataset.row), col: Number(el.dataset.col) } : null;
  };
  const pointAt = (target) => {
    const head = target && typeof target.closest === 'function' ? target.closest('[data-header="col"]') : null;
    return head ? { col: Number(head.dataset.index), whole: true } : cellAt(target);
  };
  const onMouseDown = (e) => {
    if (e.button !== 0) return;
    // (a formula is being typed: the press may be a reference for it - then the focus stays with the formula)
    if (onPoint) {
      const first = pointAt(e.target);
      if (first && onPoint(first, 'start')) {
        e.preventDefault();
        let last = first;
        const same = (a, b) => a.col === b.col && a.row === b.row && !!a.whole === !!b.whole;
        const move = (ev) => { const over = pointAt(window.document.elementFromPoint(ev.clientX, ev.clientY)); if (over && scroller.current && !same(over, last)) { last = over; onPoint(over, 'extend'); } };
        const up = () => { window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); };
        window.addEventListener('mousemove', move);
        window.addEventListener('mouseup', up);
        return;
      }
    }
    const header = e.target.closest ? e.target.closest('[data-header]') : null;
    if (header) {
      const kind = header.dataset.header;
      if (kind === 'corner') { onSelect({ row: 0, col: 0 }, { row: tab.rows - 1, col: tab.cols - 1 }, { still: true }); return; }
      // a column letter or a row number: the whole column / row; with Shift from the one that is selected to this
      // one, and dragged over the letters / numbers every one the pointer passes
      const index = Number(header.dataset.index);
      const whole = kind === 'col' ? r1 === 0 && r2 === tab.rows - 1 : c1 === 0 && c2 === tab.cols - 1;
      const from = e.shiftKey && whole ? (kind === 'col' ? active.col : active.row) : index;
      // (`still`: the grid stays where it is - the other end of a whole column or row is not brought into view)
      const select = (to) => (kind === 'col' ? onSelect({ row: 0, col: from }, { row: tab.rows - 1, col: to }, { still: true }) : onSelect({ row: from, col: 0 }, { row: to, col: tab.cols - 1 }, { still: true }));
      select(index);
      let over = index;
      const move = (ev) => {
        const el = window.document.elementFromPoint(ev.clientX, ev.clientY);
        const head = el && el.closest ? el.closest(`[data-header="${kind}"]`) : null;
        if (!head || !scroller.current || !scroller.current.contains(head)) return;
        const to = Number(head.dataset.index);
        if (to !== over) { over = to; select(to); }
      };
      const up = () => { window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); };
      window.addEventListener('mousemove', move);
      window.addEventListener('mouseup', up);
      return;
    }
    const at = cellAt(e.target);
    if (!at) return;
    wasActive.current = touch && !e.shiftKey && r1 === r2 && c1 === c2 && at.row === active.row && at.col === active.col;
    if (e.shiftKey) onExtend(at); else onSelect(at, at);
    drag.current = at;
    const move = (ev) => { const over = cellAt(window.document.elementFromPoint(ev.clientX, ev.clientY)); if (over && drag.current && (over.row !== drag.current.row || over.col !== drag.current.col)) { drag.current = over; onExtend(over); } };
    const up = () => { drag.current = null; window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  };
  const onDoubleClick = (e) => { const at = cellAt(e.target); if (at && !readOnly) onEdit(at); };
  // On a phone a double tap is not a double click everywhere: a tap on the cell that is already the active one
  // edits it (so the second tap of a double tap does). On the click, after the press has moved the focus.
  const wasActive = useRef(false);
  const onClick = (e) => {
    if (!touch || readOnly || editing || !wasActive.current) return;
    wasActive.current = false;
    const at = cellAt(e.target);
    if (at && at.row === active.row && at.col === active.col) onEdit(at);
  };
  // The cell's menu (a right click; a long press where the system makes one of it): on the cell pressed, which
  // becomes the active one unless it is inside the selection already.
  const onContextMenu = (e) => {
    const header = e.target && e.target.closest ? e.target.closest('[data-header]') : null;
    if (header) {
      if (onHeaderMenu && header.dataset.header !== 'corner') onHeaderMenu(e, header.dataset.header, Number(header.dataset.index));
      return;
    }
    const at = cellAt(e.target);
    if (!at || !onCellMenu) return;
    if (!inSelection(at.row, at.col)) onSelect(at, at);
    onCellMenu(e, at);
  };
  // (a phone: a finger held on a cell, a column letter or a row number opens the same menu - not every phone
  // makes a context-menu event of a long press)
  const press = useLongPress(touch ? onContextMenu : null);
  const editRow = editing ? editing.row : -1; const editCol = editing ? editing.col : -1;
  // The on-screen keyboard takes the lower part of the window: the cell being edited is scrolled above it.
  useEffect(() => {
    const vv = typeof window !== 'undefined' ? window.visualViewport : null;
    if (editRow < 0 || !vv) return undefined;
    const reveal = () => {
      const el = scroller.current; const at = window.document.getElementById(cellId(gridId, editRow, editCol));
      if (!el || !at) return;
      const over = at.getBoundingClientRect().bottom - (vv.offsetTop + vv.height);
      if (over > 0) scrollToTop(topNow() + over + 8);
    };
    vv.addEventListener('resize', reveal);
    return () => vv.removeEventListener('resize', reveal);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- (the scroll helpers read the scroller as it is then)
  }, [editRow, editCol, gridId]);
  const startResize = (e, col) => {
    e.preventDefault(); e.stopPropagation();
    const startX = e.clientX; const startW = widthOf(col);
    let width = startW;
    let moved = false;
    // (a pointer that has barely moved is a click or a double click - which fits the content - not a drag yet)
    const move = (ev) => { if (!moved && Math.abs(ev.clientX - startX) < 3) return; moved = true; width = Math.max(SHEET_LIMITS.minWidth, Math.min(SHEET_LIMITS.maxWidth, startW + ev.clientX - startX)); setResizing({ col, width }); };
    const up = () => { window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); setResizing(null); if (width !== startW) onResizeColumn(col, Math.round(width / unit.scale)); };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  };
  /** A double click on a column's border: the column - every selected one, when whole columns are selected and it is one of them - as wide as its content. */
  const fitColumns = (e, col) => {
    e.preventDefault(); e.stopPropagation();
    if (touch || readOnly || !onResizeColumns) return;
    const whole = r1 === 0 && r2 === tab.rows - 1 && col >= c1 && col <= c2 && c2 > c1;
    const fitted = [];
    if (whole) { for (let c = c1; c <= c2; c++) if (!hiddenCols.has(c)) fitted.push(c); } else fitted.push(col);   // (a hidden column is never fitted)
    const how = createTextMeasure(scroller.current);
    if (!how) return;
    const needs = fitColumnWidths(tab, values, fitted, { ...how, widthOf });
    how.done();
    const changes = [];
    for (const [c, px] of needs) {
      const width = Math.min(SHEET_LIMITS.maxWidth, Math.max(SHEET_LIMITS.minWidth, Math.ceil(px / how.scale)));
      if (width !== (tab.widths[colName(c)] || DEFAULT_COL_WIDTH)) changes.push({ col: c, width });
    }
    if (changes.length) onResizeColumns(changes);
  };

  // --- where the selection and the editor are drawn --------------------------------------------------------
  const indexOfRow = (row) => (rowsShown ? rowsShown.indexOf(row) : row);
  const boxOf = (ra, ca, rb, cb) => {
    let a = indexOfRow(ra); let b = indexOfRow(rb);
    if (rowsShown) {   // a filtered view: the shown rows between the two
      a = rowsShown.findIndex((r) => r >= ra); const last = rowsShown.findLastIndex ? rowsShown.findLastIndex((r) => r <= rb) : (() => { for (let i = rowsShown.length - 1; i >= 0; i--) if (rowsShown[i] <= rb) return i; return -1; })();
      b = last;
    }
    if (a < 0 || b < a) return null;
    let top = headH + rowOffs[a] - shift; let height = rowOffs[b + 1] - rowOffs[a];
    if (scale.scaled) {
      // (a box may be higher than an element can be - every row selected: it is drawn as far as a screen past the view)
      const from = Math.max(top, view.ptop - 4000); const to = Math.min(top + height, view.ptop + view.height + 4000);
      top = Math.min(from, to); height = Math.max(0, to - from);
    }
    return { left: headW + colOffsets[ca], top, width: colOffsets[cb + 1] - colOffsets[ca], height };
  };
  const rangeBox = isOneCell(tab, { r1, c1, r2, c2 }) ? null : boxOf(r1, c1, r2, c2);
  const activeMerge = mergeAt(tab, active.row, active.col);
  const activeBox = activeMerge ? boxOf(activeMerge.r1, activeMerge.c1, activeMerge.r2, activeMerge.c2) : boxOf(active.row, active.col, active.row, active.col);

  // --- the fill handle ---------------------------------------------------------------------------------------
  // (a selection that lies in the frozen row / column is where that is held)
  const selectionBox = heldBox(rangeBox || activeBox, r1 === r2 || (activeMerge && !rangeBox) ? r1 : -1, c1 === c2 || (activeMerge && !rangeBox) ? c1 : -1);
  const selectionHeld = !!selectionBox && selectionBox !== (rangeBox || activeBox);
  const fillBox = onFill && !readOnly && !editing ? selectionBox : null;
  const fillPreview = fillTo ? boxOf(fillTo.r1, fillTo.c1, fillTo.r2, fillTo.c2) : null;
  /** The range the selection would be filled to with the pointer at (x, y) of the window: null inside the selection. */
  const fillTargetAt = (x, y) => {
    const el = scroller.current; const box = selectionBox;
    if (!el || !box) return null;
    const bounds = el.getBoundingClientRect();
    const px = x - bounds.left + el.scrollLeft; const py = y - bounds.top + el.scrollTop;   // in the grid's content
    const outX = px < box.left ? box.left - px : px > box.left + box.width ? px - box.left - box.width : 0;
    const outY = py < box.top ? box.top - py : py > box.top + box.height ? py - box.top - box.height : 0;
    if (!outX && !outY) return null;
    if (outY >= outX) {
      const row = rowOf(rowAt(rowOffs, Math.max(0, py + (scale.scaled ? topNow() - el.scrollTop : 0) - headH)));
      return row > r2 ? { r1, c1, r2: row, c2 } : row < r1 ? { r1: row, c1, r2, c2 } : null;
    }
    const col = rowAt(colOffsets, Math.max(0, px - headW));
    return col > c2 ? { r1, c1, r2, c2: col } : col < c1 ? { r1, c1: col, r2, c2 } : null;
  };
  // (the handle of a selection in the frozen row / column is above them - and so not shown where the selection has
  // scrolled under the row numbers, the letters or the other frozen line)
  const fillRaised = selectionHeld || inFrozen(r2, c2);
  const fillCovered = !!fillBox && fillRaised && (
    fillBox.left + fillBox.width < view.left + headW + (colHeld && c2 !== frozenCol ? frozenW : 0) + 2
    || fillBox.top + fillBox.height < view.ptop + headH + (rowHeld && r2 !== frozenRow ? frozenH : 0) + 2);
  const editBox = heldBox(activeBox, active.row, active.col);
  const lastFillTap = useRef(0);
  const startFill = (e) => {
    if (e.button !== undefined && e.button > 0) return;
    e.preventDefault(); e.stopPropagation();
    const handle = e.currentTarget; const id = e.pointerId;
    try { handle.setPointerCapture(id); } catch { /* a pointer that cannot be captured: the window's listeners follow it */ }
    const state = { x: e.clientX, y: e.clientY, target: null, moved: false, timer: 0 };
    filling.current = state;
    const same = (a, b) => (!a || !b ? a === b : a.r1 === b.r1 && a.r2 === b.r2 && a.c1 === b.c1 && a.c2 === b.c2);
    const update = () => { const target = fillTargetAt(state.x, state.y); if (!same(target, state.target)) { state.target = target; setFillTo(target); } };
    // near an edge of the grid (or past it) the drag scrolls: faster the further out
    const EDGE = 28;
    const scroll = () => {
      const el = scroller.current;
      if (!el || !state.moved) return;
      const bounds = el.getBoundingClientRect();
      const speed = (near, far) => (near > 0 ? Math.min(40, 6 + near / 2) : far > 0 ? -Math.min(40, 6 + far / 2) : 0);
      const dy = speed(state.y - (bounds.bottom - EDGE), bounds.top + headH + EDGE - state.y);
      const dx = speed(state.x - (bounds.right - EDGE), bounds.left + headW + EDGE - state.x);
      if (!dx && !dy) return;
      const top = el.scrollTop; const left = el.scrollLeft;
      el.scrollTop = top + dy; el.scrollLeft = left + dx;
      if (el.scrollTop !== top || el.scrollLeft !== left) update();
    };
    state.timer = window.setInterval(scroll, 40);
    const move = (ev) => {
      if (ev.pointerId !== undefined && ev.pointerId !== id) return;
      if (!state.moved && Math.abs(ev.clientX - state.x) + Math.abs(ev.clientY - state.y) < 3) return;
      state.moved = true; state.x = ev.clientX; state.y = ev.clientY;
      update();
    };
    const end = (ev) => {
      if (ev.pointerId !== undefined && ev.pointerId !== id) return;
      window.clearInterval(state.timer);
      window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', end); window.removeEventListener('pointercancel', end);
      try { handle.releasePointerCapture(id); } catch { /* not captured */ }
      filling.current = null;
      setFillTo(null);
      const target = ev.type === 'pointerup' ? state.target : null;
      if (target) { lastFillTap.current = 0; onFill({ r1, c1, r2, c2 }, target); return; }
      // (a finger: the second tap of a double tap - not every phone makes a double click of it)
      if (ev.type === 'pointerup' && !state.moved && ev.pointerType === 'touch') {
        const now = Date.now();
        if (now - lastFillTap.current < 400) { lastFillTap.current = 0; if (onFillToEnd) onFillToEnd(); } else lastFillTap.current = now;
      }
    };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', end); window.addEventListener('pointercancel', end);
  };
  // (a grid that goes away in the middle of a drag: its timer with it)
  useEffect(() => () => { if (filling.current) window.clearInterval(filling.current.timer); }, []);
  const stopEvent = (e) => e.stopPropagation();

  const headerCell = 'absolute top-0 flex items-center justify-center text-xs border-r border-b border-os-border select-none';
  const renderedCols = [];
  for (let c = cols.start; c < cols.end; c++) if (!hiddenCols.has(c)) renderedCols.push(c);
  // --- the markers of what is hidden: a small button on the border where rows or columns are hidden -----------
  // (a click shows them again; not a tab stop - the grid is the one stop; the menus of the letters and the numbers
  // have "Show" too. Not on a sheet that is read-only: what is hidden is part of the sheet)
  const hiddenColRuns = useMemo(() => { const runs = []; for (const c of hiddenColList) { const run = runs[runs.length - 1]; if (run && run[1] === c - 1) run[1] = c; else runs.push([c, c]); } return runs; }, [hiddenColList]);
  /** The hidden rows between two rows that show (`after` < row < `before`): [first, last], or null. */
  const hiddenRowsBetween = (after, before) => {
    if (!hiddenRowList.length) return null;
    let lo = 0; let hi = hiddenRowList.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (hiddenRowList[mid] > after) hi = mid; else lo = mid + 1; }
    if (lo >= hiddenRowList.length || hiddenRowList[lo] >= before) return null;
    let last = lo;
    while (last + 1 < hiddenRowList.length && hiddenRowList[last + 1] < before) last += 1;
    return [hiddenRowList[lo], hiddenRowList[last]];
  };
  const marker = (axis, run, style) => {
    const name = (i) => (axis === 'row' ? String(i + 1) : colName(i));
    const label = `Show ${axis === 'row' ? 'row' : 'column'}${run[0] === run[1] ? ` ${name(run[0])}` : `s ${name(run[0])}–${name(run[1])}`}`;
    return (
      <button
        key={`hidden-${axis}-${run[0]}`} type="button" tabIndex={-1} aria-label={label} title={label}
        data-testid={axis === 'row' ? 'sheet-hidden-rows' : 'sheet-hidden-cols'} data-first={run[0]} data-last={run[1]}
        onMouseDown={stopEvent} onDoubleClick={stopEvent} onPointerDown={stopEvent} onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); }}
        onClick={(e) => { e.stopPropagation(); if (onShowLines) onShowLines(axis, run[0], run[1]); }}
        className={`absolute z-[9] inline-flex items-center justify-center rounded-sm border border-os-blue bg-os-card text-os-blue hover:bg-os-card-secondary focus:outline-hidden ${touch ? 'w-6 h-6' : 'w-3.5 h-3.5'}`}
        style={style}
      >
        {/* (the sizes are written out: an icon's size is one the interface-scale rules know - tests/icon-scale.test.mjs) */}
        {axis === 'row' ? (touch ? <ChevronsUpDown size={16} aria-hidden="true" /> : <ChevronsUpDown size={12} aria-hidden="true" />) : (touch ? <ChevronsLeftRight size={16} aria-hidden="true" /> : <ChevronsLeftRight size={12} aria-hidden="true" />)}
      </button>
    );
  };
  const MARK = touch ? 24 : 14;

  /**
   * A cell. `style`: where it is - in its row (left, width, height), or, for a merged cell, in the grid (left, top,
   * width, height: the box of its merge). A merged cell is the upper-left cell of its merge, as large as the merge.
   */
  const cellNode = (row, c, style, merge = null, sticky = false) => {
    const key = cellKey(row, c);
    const cell = tab.cells[key];
    const value = values.get(key);
    const text = value === undefined ? '' : formatValue(value, cell);
    const align = alignmentOf(value, cell);
    // several lines (line breaks, Wrap text): from the top of the cell, clipped after the row's ten lines
    const lines = isTallCell(cell, value);
    const dropdown = !!filter && row === filter.row && c >= filter.c1 && c <= filter.c2;
    const filtered = dropdown && !!filter.by && !!filter.by[colName(c)];
    // (a cell of the frozen row / column lies over the overlays of the selection: it shows the selection itself)
    const over = inFrozen(row, c);
    const place = sticky ? 'sticky shrink-0 z-[9] bg-os-card' : `absolute ${merge ? 'bg-os-card' : 'top-0'}`;
    return (
      <div
        key={c} id={cellId(gridId, row, c)} role="gridcell" aria-colindex={c + 2} aria-selected={inSelection(row, c)}
        aria-rowspan={merge && merge.r2 > merge.r1 ? merge.r2 - merge.r1 + 1 : undefined} aria-colspan={merge && merge.c2 > merge.c1 ? merge.c2 - merge.c1 + 1 : undefined}
        data-row={row} data-col={c} data-testid="sheet-cell" data-cell={key} data-bd={cell && cell.bd ? cell.bd : undefined}
        data-lines={lines ? (cell && cell.w ? 'wrap' : 'breaks') : undefined} data-merge={merge ? `${key}:${cellKey(merge.r2, merge.c2)}` : undefined}
        data-frozen={over ? 'true' : undefined}
        className={`sc-sheet-cell ${place} flex px-2 border-r border-b border-os-border overflow-hidden cursor-cell ${lines ? `items-start ${PAD}` : 'items-center whitespace-nowrap'} ${AL[align]}${cell && cell.b ? ' font-semibold' : ''}${cell && cell.i ? ' italic' : ''}${cell && cell.s ? ' line-through' : ''}${dropdown ? (touch ? ' pr-11' : ' pr-7') : ''}`}
        style={style}
      >
        {lines ? <span className={`sc-sheet-lines block w-full min-w-0 leading-normal ${cell && cell.w ? 'sc-sheet-wrap' : 'whitespace-pre'}`}>{text}</span> : text}
        {dropdown && (
          <button
            type="button" tabIndex={-1} aria-haspopup="dialog" aria-expanded={filterOpen === c}
            aria-label={`Filter ${text ? text.replace(/\s*\n\s*/g, ' ') : `column ${colName(c)}`}${filtered ? ' (filtered)' : ''}`} title={`Filter and sort column ${colName(c)} (Alt+Down)`}
            data-testid="sheet-filter-button" data-col={c} data-active={filtered ? 'true' : undefined}
            onMouseDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()} onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => { e.stopPropagation(); if (onFilterButton) onFilterButton(c, e.currentTarget.getBoundingClientRect()); }}
            className={`absolute right-0.5 top-1/2 -translate-y-1/2 inline-flex items-center justify-center rounded-sm border border-os-border bg-os-card hover:bg-os-card-secondary focus:outline-hidden focus-visible:ring-2 focus-visible:ring-os-blue/40 ${touch ? 'w-9 h-9' : 'w-5 h-5'} ${filtered ? 'text-os-blue' : 'text-os-text-secondary'}`}
          >
            {/* (the sizes are written out, 16 on a phone and 12 else: an icon's size is one the interface-scale rules know - tests/icon-scale.test.mjs) */}
            {filtered && (touch ? <Funnel size={16} fill="currentColor" aria-hidden="true" /> : <Funnel size={12} fill="currentColor" aria-hidden="true" />)}
            {!filtered && (touch ? <ChevronDown size={16} aria-hidden="true" /> : <ChevronDown size={12} aria-hidden="true" />)}
          </button>
        )}
        {over && rangeBox && inSelection(row, c) && <span aria-hidden="true" className="absolute inset-0 pointer-events-none bg-os-blue/10" />}
        {over && !editing && row === active.row && c === active.col && <span aria-hidden="true" data-testid="sheet-active" className="absolute inset-0 pointer-events-none border-2 border-os-blue" />}
        {sticky && colHeld && <span aria-hidden="true" data-testid="sheet-freeze-line" data-axis="col" className="absolute right-0 top-0 h-full w-0.5 pointer-events-none bg-os-text-muted" />}
      </div>
    );
  };
  // the merged cells that reach into the rows and columns in view: each drawn once, over the place of its cells
  const firstRow = rows.end > rows.start ? rowOf(rows.start) : 0; const lastRow = rows.end > rows.start ? rowOf(rows.end - 1) : -1;
  // (a merge that lies in the frozen row is drawn in that row, one in the frozen column is held with it)
  const inFrozenRow = (m) => frozenIndex >= 0 && m.r1 === frozenRow && m.r2 === frozenRow;
  const inFrozenCol = (m) => frozenCol >= 0 && m.c1 === frozenCol && m.c2 === frozenCol;
  const mergesInView = mergesOf(tab).length ? mergesOf(tab).filter((m) => !inFrozenRow(m) && m.r2 >= firstRow && m.r1 <= lastRow && ((m.c2 >= cols.start && m.c1 < cols.end) || inFrozenCol(m))) : [];
  const frozenRowMerges = frozenIndex >= 0 ? mergesOfRow(tab, frozenRow).filter((m) => inFrozenRow(m) && m.c2 >= cols.start && m.c1 < cols.end) : [];
  const letterNode = (c, sticky = false) => (
    <div
      key={c} role="columnheader" aria-colindex={c + 2} data-header="col" data-index={c} data-testid="sheet-col-header" data-selected={c >= c1 && c <= c2 ? 'true' : undefined} data-frozen={sticky ? 'true' : undefined}
      className={`${sticky ? 'sticky z-10 shrink-0 flex items-center justify-center text-xs border-r border-b border-os-border select-none' : headerCell} ${c >= c1 && c <= c2 ? 'sc-sheet-head-selected font-semibold' : 'bg-os-card-secondary text-os-text-secondary'}`}
      style={sticky ? { left: headW, marginLeft: colOffsets[c], width: colOffsets[c + 1] - colOffsets[c], height: headH } : { left: headW + colOffsets[c], width: colOffsets[c + 1] - colOffsets[c], height: headH }}
    >
      {colName(c)}
      {!readOnly && <span data-testid="sheet-col-resize" aria-hidden="true" title={touch ? undefined : 'Drag to resize; double-click to fit the content'} className="absolute top-0 right-0 h-full w-1.5 cursor-col-resize hover:bg-os-blue/40" onMouseDown={(e) => startResize(e, c)} onDoubleClick={(e) => fitColumns(e, c)} />}
      {sticky && colHeld && <span aria-hidden="true" className="absolute right-0 top-0 h-full w-0.5 pointer-events-none bg-os-text-muted" />}
    </div>
  );
  /** A row of the grid: its number and its cells. `held`: the frozen row, laid out in the flow so that it can stay at the top. */
  const rowNode = (index, held = false) => {
    const row = rowOf(index);
    const selectedRow = row >= r1 && row <= r2;
    const rowH = rowOffs[index + 1] - rowOffs[index];
    const rowMerges = mergesOfRow(tab, row);
    const covered = (c) => rowMerges.length > 0 && rowMerges.some((m) => c >= m.c1 && c <= m.c2);
    // rows hidden above this one (and, for the last row that shows, below it)
    const hiddenAbove = hiddenRowList.length && !readOnly ? hiddenRowsBetween(index > 0 ? rowOf(index - 1) : -1, row) : null;
    const hiddenBelow = hiddenRowList.length && !readOnly && index === rowCount - 1 ? hiddenRowsBetween(row, tab.rows) : null;
    return (
      <div
        key={row} role="row" aria-rowindex={row + 2} data-frozen-row={held ? 'true' : undefined} data-held={held && rowHeld ? 'true' : undefined}
        className={held ? 'sticky z-[11] flex bg-os-card' : 'absolute left-0 flex'}
        style={held ? { top: headH, marginTop: Math.max(0, rowOffs[index] - shift), height: rowH, width: headW + totalW } : { top: headH + rowOffs[index] - shift, height: rowH, width: headW + totalW }}
      >
        <div
          role="rowheader" aria-colindex={1} data-header="row" data-index={row} data-testid="sheet-row-header" data-selected={selectedRow ? 'true' : undefined} data-frozen={held ? 'true' : undefined}
          className={`sticky left-0 z-10 shrink-0 flex items-center justify-center text-xs border-r border-b border-os-border select-none ${selectedRow ? 'sc-sheet-head-selected font-semibold' : 'bg-os-card-secondary text-os-text-secondary'}`}
          style={{ width: headW, height: rowH }}
        >
          {row + 1}
          {hiddenAbove && marker('row', hiddenAbove, { left: Math.max(0, (headW - MARK) / 2), top: index === 0 ? 0 : -MARK / 2 })}
          {hiddenBelow && marker('row', hiddenBelow, { left: Math.max(0, (headW - MARK) / 2), top: rowH - MARK })}
        </div>
        {/* the frozen column's cell: a sticky item of the line (its place is a margin), held beside the row numbers */}
        {frozenCol >= 0 && !covered(frozenCol) && cellNode(row, frozenCol, { left: headW, marginLeft: colOffsets[frozenCol], width: frozenW, height: rowH }, null, true)}
        {renderedCols.map((c) => (c === frozenCol || covered(c) ? null : cellNode(row, c, { left: headW + colOffsets[c], width: colOffsets[c + 1] - colOffsets[c], height: rowH })))}
        {held && frozenRowMerges.map((m) => cellNode(m.r1, m.c1, { left: headW + colOffsets[m.c1], top: 0, width: colOffsets[m.c2 + 1] - colOffsets[m.c1], height: rowH }, m))}
        {held && rowHeld && <div aria-hidden="true" data-testid="sheet-freeze-line" data-axis="row" className="absolute left-0 bottom-0 z-[12] h-0.5 w-full pointer-events-none bg-os-text-muted" />}
      </div>
    );
  };

  return (
    <div
      ref={scroller}
      id={gridId}
      role="grid"
      aria-label={label}
      aria-rowcount={tab.rows + 1}
      aria-colcount={tab.cols + 1}
      aria-multiselectable="true"
      aria-readonly={readOnly ? 'true' : undefined}
      aria-activedescendant={activeBox ? cellId(gridId, active.row, active.col) : undefined}
      tabIndex={0}
      data-testid="sheet-grid"
      className="sc-sheet-grid relative flex-1 min-h-0 overflow-auto select-none bg-os-card text-os-text-primary text-sm outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-os-blue/40"
      {...(touch ? press : null)}
      onScroll={onScroll}
      onKeyDown={onKeyDown}
      onCopy={onCopy}
      onCut={onCut}
      onPaste={onPaste}
      onMouseDown={onMouseDown}
      onDoubleClick={onDoubleClick}
      onClick={onClick}
      onContextMenu={onContextMenu}
      data-touch={touch ? 'true' : undefined}
    >
      {/* (a cell of the page's own text: its height is the row height) */}
      <div ref={probe} data-sheet-probe="" aria-hidden="true" className={`absolute invisible pointer-events-none px-2 leading-normal whitespace-nowrap ${touch ? 'py-2.5' : 'py-1'}`}>0</div>
      {/* (a cell with Wrap text, as wide as its column: its height is its row's) */}
      <div ref={measurer} aria-hidden="true" className={`sc-sheet-wrap absolute left-0 top-0 invisible pointer-events-none px-2 border-r border-transparent leading-normal ${PAD}`} />
      {/* (a line of a cell, never broken: its width is what its column needs - src/utils/sheets/columnFit.js) */}
      <span data-sheet-fit="" aria-hidden="true" className="absolute left-0 top-0 invisible pointer-events-none whitespace-pre leading-normal" />
      <div className="relative" data-scaled={scale.scaled ? 'true' : undefined} style={{ width: headW + totalW, height: scale.height }}>
        {/* the column letters: stay at the top */}
        <div role="row" aria-rowindex={1} className="sticky top-0 z-20 flex" style={{ height: headH, width: headW + totalW }}>
          <div role="columnheader" aria-colindex={1} aria-label="Select all" data-header="corner" data-testid="sheet-corner" className="sticky left-0 z-30 shrink-0 bg-os-card-secondary border-r border-b border-os-border" style={{ width: headW, height: headH }} />
          {/* (the frozen column's letter: a sticky item, held beside the corner as its cells are beside the row numbers) */}
          {frozenCol >= 0 && letterNode(frozenCol, true)}
          {renderedCols.map((c) => (c === frozenCol ? null : letterNode(c)))}
          {/* where columns are hidden: a marker at the border between the letters (a click shows them) - just right of
              it, so the border of the column before stays free to be dragged and double-clicked */}
          {!readOnly && hiddenColRuns.map((run) => (run[1] < cols.start - 1 || run[0] > cols.end ? null : marker('col', run, { left: Math.max(headW, Math.min(headW + totalW - MARK, headW + colOffsets[run[0]] + 1)), top: Math.max(0, (headH - MARK) / 2) })))}
        </div>
        {/* the frozen row: in the flow, so that it stays under the letters once the grid is scrolled past it */}
        {frozenIndex >= 0 && rowNode(frozenIndex, true)}
        {/* the rows in view */}
        {Array.from({ length: Math.max(0, rows.end - rows.start) }, (_, i) => (rows.start + i === frozenIndex ? null : rowNode(rows.start + i)))}
        {/* the merged cells: one cell each, as large as its merge (what a filter or the person hid of it takes no room) */}
        {mergesInView.map((m) => {
          const box = boxOf(m.r1, m.c1, m.r2, m.c2);
          if (!box || !(box.width > 0) || !(box.height > 0)) return null;
          // (a merge down the frozen column: held with it - a line as high as the merge, the cell its sticky item)
          if (inFrozenCol(m)) return <div key={`merge-${m.r1}-${m.c1}`} role="row" aria-rowindex={m.r1 + 2} className="absolute left-0 flex pointer-events-none" style={{ top: box.top, height: box.height, width: headW + totalW }}>{cellNode(m.r1, m.c1, { left: headW, marginLeft: headW + colOffsets[m.c1], width: box.width, height: box.height, pointerEvents: 'auto' }, m, true)}</div>;
          return <div key={`merge-${m.r1}-${m.c1}`} role="row" aria-rowindex={m.r1 + 2} className="absolute left-0 top-0">{cellNode(m.r1, m.c1, box, m)}</div>;
        })}
        {/* the selection: the range's tint, and the active cell's outline in the accent */}
        {rangeBox && <div aria-hidden="true" data-testid="sheet-selection" className="absolute z-[5] pointer-events-none bg-os-blue/10 border border-os-blue" style={rangeBox} />}
        {activeBox && activeBox.width > 0 && !editing && !inFrozen(active.row, active.col) && <div aria-hidden="true" data-testid="sheet-active" className="absolute z-[6] pointer-events-none border-2 border-os-blue" style={activeBox} />}
        {/* the cells the formula being typed names on this tab */}
        {marks && marks.map((mark, i) => {
          const box = boxOf(mark.r1, mark.c1, mark.r2, mark.c2);
          return box && box.width > 0 && box.height > 0 ? <div key={`mark-${i}`} aria-hidden="true" data-testid="sheet-ref-mark" data-cross={mark.cross ? 'true' : undefined} data-range={`${cellKey(mark.r1, mark.c1)}:${cellKey(mark.r2, mark.c2)}`} className="absolute z-[6] pointer-events-none border-2 border-dashed" style={{ ...box, borderColor: mark.cross ? 'var(--os-code-title)' : 'var(--os-code-variable)' }} /> : null;
        })}
        {fillPreview && <div aria-hidden="true" data-testid="sheet-fill-preview" className="absolute z-[6] pointer-events-none border-2 border-dashed border-os-blue" style={fillPreview} />}
        {fillBox && !fillCovered && (
          <div
            aria-hidden="true" data-testid="sheet-fill-handle" title={touch ? undefined : 'Drag to fill; double-click to fill down'}
            onPointerDown={startFill} onMouseDown={stopEvent} onClick={stopEvent} onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); }}
            onDoubleClick={(e) => { e.stopPropagation(); if (!touch && onFillToEnd) onFillToEnd(); }}
            className={`absolute ${fillRaised ? 'z-[13]' : 'z-[8]'} flex items-center justify-center cursor-crosshair touch-none ${touch ? 'w-8 h-8' : 'w-3 h-3'}`}
            style={{ left: Math.min(fillBox.left + fillBox.width - (touch ? 16 : 6), headW + totalW - (touch ? 32 : 12)), top: Math.min(fillBox.top + fillBox.height - (touch ? 16 : 6), scale.height - (touch ? 32 : 12)) }}
          >
            <span className="block w-2 h-2 bg-os-blue border border-os-card" />
          </div>
        )}
        {activeBox && editing && editor && (
          <div className={`absolute ${inFrozen(active.row, active.col) ? 'z-[13]' : 'z-[7]'} select-text`} style={{ left: editBox.left, top: editBox.top, width: editBox.width, minHeight: editBox.height }}>{editor(editBox)}</div>
        )}
      </div>
    </div>
  );
}
