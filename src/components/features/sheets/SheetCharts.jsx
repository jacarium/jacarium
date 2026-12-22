import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import Chart from 'chart.js/auto';
import { ChartColumn, ChevronDown, ChevronRight, Download, Ellipsis, Pencil, Plus, Settings2, SquareDashedMousePointer, X } from 'lucide-react';
import ContextMenu, { ContextMenuDivider, ContextMenuItem } from '../../common/menus/ContextMenu';
import { useContextMenu } from '../../../hooks/useContextMenu';
import { Button, Card, Checkbox, EmptyState, Field, IconButton, Segmented, TextInput } from '../../ui';
import { useNotifications } from '../../../contexts/NotificationContext';
import { downloadBlob } from '../../../utils/exportHelpers';
import { SHEET_LIMITS, chartsOf } from '../../../utils/sheets/model.js';
import { PIE_SLICES, chartData, chartFileName, chartNotes, chartRange, chartSummary, chartTitle, parseRangeText, pieData, rangeText } from '../../../utils/sheets/chart.js';
import { scrollBehavior } from '../../../utils/readingAids';
import { isSettledRow, slidePanelIn, slidePanelOut, takePanelGhost } from '../../../utils/panelMotion';

/**
 * The CHARTS of a Sheet's tab: a panel beside the grid (under it on a phone and in a narrow pane) that lists the
 * charts kept with the tab (model.js `charts`), each as a card - its name, the chart, and what it reads. The
 * toolbar's Charts button shows and hides it; "New chart from selection" - its "+", and the button of a tab that
 * has no chart yet - makes one.
 *
 * A chart here is always there and always current: it is drawn from the tab's recalculated values (recalc.js -
 * `values` is a new view after every change of the sheet), so a cell that is typed into, pasted over, undone or
 * recalculated shows in the chart without anything being opened or chosen again. What is read per change is the
 * chart's range through chartData - at most CHART_LIMITS rows and columns, whatever the size of the sheet - and
 * only for a card that is unfolded; the picture is drawn again only when what it shows has changed (the values
 * of its own range, not any cell of the sheet), at most once a frame.
 *
 * Drawn by the chart.js the app ships (this component is its own chunk, loaded when a tab's charts first show)
 * in the theme's chart colours - --chart-cat-1..8, read from the page when the chart is drawn, and again when
 * the theme changes - without animation under Settings > Accessibility > Reduce motion.
 *
 * A card: its heading is the chart's NAME (model.js `title`: given when the chart is made, the accessible name of
 * the card and of the picture, the file name of its PNG) - a double click on it, or Rename in the card's menu,
 * renames it in place (Enter saves, Escape leaves it as it was); the chevron folds the card (remembered per
 * chart); the range under the chart is a button - it, and a click on the chart, select those cells in the grid;
 * the settings button opens what can be changed (name, bars / lines / pie, what is written along the X and the Y
 * axis, the range as text or from the selection, whether it follows rows added below) - each change one undo step
 * of the sheet; "Download PNG" saves the chart as a picture (640 px wide at least, at twice the pixels, on the theme's card
 * colour, with its axis labels); the menu (the "..." button, a right click, the Context Menu key) has all of it, and Delete (undo
 * brings the chart back). A sheet that is read-only shows its charts, folds them and downloads them, and changes
 * none.
 */
const cssVar = (name, fallback) => (getComputedStyle(window.document.documentElement).getPropertyValue(name).trim() || fallback);
const stillPage = () => window.document.documentElement.classList.contains('ra-reduce-motion');

/** The chart.js configuration of a chart - on the page, and (with `image`) for the picture that is downloaded. */
function chartConfig(data, type, { image = null, xLabel = '', yLabel = '' } = {}) {
  const text = cssVar('--os-text-secondary', '#666');
  const grid = cssVar('--os-border', '#ccc');
  const surface = cssVar('--os-card', '#fff');
  // (the theme's categorical colours in their fixed order: a series - a slice - keeps its colour whatever else is drawn)
  const colours = Array.from({ length: 8 }, (_, i) => cssVar(`--chart-cat-${i + 1}`, text));
  const pie = type === 'pie' ? pieData(data) : null;
  // (a bar's corners: the radius scale's smallest step, read as the canvas needs it - a number of px; chart.js keeps it within the bar)
  const borderRadius = type === 'line' ? 0 : (parseFloat(cssVar('--radius-xs', '6px')) || 0);
  const common = {
    responsive: !image, maintainAspectRatio: false, layout: { padding: image ? 16 : 0 },
    ...(image ? { devicePixelRatio: image.scale } : {}),
    animation: image || stillPage() ? false : { duration: 200 },
    font: { family: getComputedStyle(window.document.body).fontFamily },   // (the app's own text font, as the cards around it)
  };
  // (the picture: a solid background in the theme's card colour, so it reads wherever it is pasted)
  const plugins = image ? [{ id: 'solid-background', beforeDraw: (chart) => { const { ctx } = chart; ctx.save(); ctx.globalCompositeOperation = 'destination-over'; ctx.fillStyle = image.background; ctx.fillRect(0, 0, chart.width, chart.height); ctx.restore(); } }] : [];
  if (type === 'pie') {
    return {
      type: 'pie',
      data: { labels: pie ? pie.labels : [], datasets: [{ label: pie ? pie.name : '', data: pie ? pie.values : [], backgroundColor: colours.slice(0, PIE_SLICES), borderColor: surface, borderWidth: 2 }] },
      options: { ...common, plugins: { legend: { display: true, position: 'bottom', labels: { color: text, boxWidth: 12 } }, tooltip: { enabled: !image } } },
      plugins,
    };
  }
  return {
    type: type === 'line' ? 'line' : 'bar',
    data: {
      labels: data.labels,
      datasets: data.series.map((s, i) => ({ label: s.name, data: s.data, backgroundColor: colours[i % colours.length], borderColor: colours[i % colours.length], borderWidth: type === 'line' ? 2 : 0, borderRadius, spanGaps: false, pointRadius: type === 'line' ? 2 : 0 })),
    },
    options: {
      ...common,
      interaction: { mode: 'index', intersect: false },
      plugins: { legend: { display: data.series.length > 1, labels: { color: text, boxWidth: 12 } }, tooltip: { enabled: !image } },
      // (what is written along an axis - model.js `xLabel` / `yLabel` - in the text's colour; an empty one takes no room)
      scales: { x: { title: { display: !!xLabel, text: xLabel, color: text }, ticks: { color: text }, grid: { display: false }, border: { color: grid } }, y: { beginAtZero: true, title: { display: !!yLabel, text: yLabel, color: text }, ticks: { color: text }, grid: { color: grid }, border: { display: false } } },
    },
    plugins,
  };
}
/** Can this be drawn: bars and lines need a number, a pie a number above zero. */
const drawable = (data, type) => !!data && (type !== 'pie' || !!pieData(data));

const IMAGE_SCALE = 2;
const PICTURE_WIDTH = 640;
/**
 * The chart as a PNG: drawn again off the page, `width` x `height` at twice the pixels, in the theme's colours as
 * they are now, on the theme's card colour. Resolves to a Blob.
 */
function chartPng(data, type, width, height, labels) {
  const canvas = window.document.createElement('canvas');
  canvas.width = width; canvas.height = height;
  canvas.style.width = `${width}px`; canvas.style.height = `${height}px`;
  const chart = new Chart(canvas, chartConfig(data, type, { ...labels, image: { scale: IMAGE_SCALE, background: cssVar('--os-card', '#ffffff') } }));
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => { chart.destroy(); if (blob) resolve(blob); else reject(new Error('The picture could not be made.')); }, 'image/png');
  });
}

/** A number that changes when the theme does (its colours are read from the page when a chart is drawn). */
function useThemeTick() {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (typeof MutationObserver === 'undefined') return undefined;
    let timer = 0;
    const observer = new MutationObserver(() => { clearTimeout(timer); timer = setTimeout(() => setTick((n) => n + 1), 60); });
    observer.observe(window.document.documentElement, { attributes: true, attributeFilter: ['class', 'style', 'data-theme', 'data-dark-variant', 'data-gradient'] });
    return () => { clearTimeout(timer); observer.disconnect(); };
  }, []);
  return tick;
}

// Which charts are folded is the reader's, not the sheet's (folding is no change of the sheet, and a read-only
// sheet folds too): remembered in this browser, per sheet and chart - the last FOLDED_KEPT of them.
const FOLDED_KEY = 'sheetChartsFolded';
const FOLDED_KEPT = 200;
function readFolded() {
  try { const list = JSON.parse(window.localStorage.getItem(FOLDED_KEY) || '[]'); return Array.isArray(list) ? list.filter((x) => typeof x === 'string') : []; } catch { return []; }
}
function writeFolded(list) {
  try { window.localStorage.setItem(FOLDED_KEY, JSON.stringify(list.slice(-FOLDED_KEPT))); } catch { /* no storage: folded for now */ }
}

// Under the grid (a phone, a narrow pane) the panel's HEIGHT is the reader's: a share of the pane, changed by the
// handle at its top edge (a finger or the pointer drags it, the arrow keys move it) and remembered in this browser.
// Beside the grid its width is the app's resizable column's (SheetEditor: ResizableSidebar).
const HEIGHT_KEY = 'sheetChartsHeight';
// (60 to start with: on a phone that is the panel's heading and the first chart whole - name, legend, bars and the
// names under them - over four rows of the grid)
const HEIGHT = Object.freeze({ least: 20, most: 75, start: 60, step: 5 });
const clampHeight = (value) => Math.max(HEIGHT.least, Math.min(HEIGHT.most, value));
function readHeight() {
  try { const saved = parseFloat(window.localStorage.getItem(HEIGHT_KEY)); return Number.isFinite(saved) ? clampHeight(saved) : HEIGHT.start; } catch { return HEIGHT.start; }
}
/** The handle at the top edge of the panel under the grid: a separator whose value is the panel's share of the pane, in percent. */
function HeightHandle({ height, onHeight, paneOf }) {
  const dragging = useRef(false);
  const put = (next, keep = true) => { const value = Math.round(clampHeight(next)); onHeight(value); if (keep) { try { window.localStorage.setItem(HEIGHT_KEY, String(value)); } catch { /* no storage: for now */ } } };
  const fromPointer = (e, keep) => { const pane = paneOf(); if (!pane) return; const box = pane.getBoundingClientRect(); if (box.height > 0) put(((box.bottom - e.clientY) / box.height) * 100, keep); };
  return (
    <div
      role="separator" aria-orientation="horizontal" aria-label="Resize charts" aria-valuenow={height} aria-valuemin={HEIGHT.least} aria-valuemax={HEIGHT.most} tabIndex={0} title="Drag to resize" data-testid="sheet-charts-resize" data-ra-control
      onPointerDown={(e) => { e.preventDefault(); dragging.current = true; e.currentTarget.setPointerCapture?.(e.pointerId); }}
      onPointerMove={(e) => { if (dragging.current) fromPointer(e, false); }}
      onPointerUp={(e) => { if (!dragging.current) return; dragging.current = false; fromPointer(e, true); }}
      onPointerCancel={() => { dragging.current = false; }}
      onKeyDown={(e) => {
        if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
        const next = e.key === 'ArrowUp' ? height + HEIGHT.step : e.key === 'ArrowDown' ? height - HEIGHT.step : e.key === 'Home' ? HEIGHT.least : e.key === 'End' ? HEIGHT.most : null;
        if (next === null) return;
        e.preventDefault(); e.stopPropagation(); put(next);
      }}
      className="shrink-0 flex items-center justify-center h-3 cursor-row-resize touch-none select-none border-t border-os-border bg-os-card outline-hidden hover:border-os-blue focus-visible:border-os-blue focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-os-blue/40"
    >
      <span aria-hidden="true" className="w-8 h-1 rounded-full bg-os-border" />
    </div>
  );
}

const TYPE_OPTIONS = [{ id: 'bar', label: 'Bars' }, { id: 'line', label: 'Lines' }, { id: 'pie', label: 'Pie' }];

/** The picture of one chart: a canvas that follows `data` (drawn again when it differs from what is drawn, once a frame). */
function ChartCanvas({ data, type, label, xLabel, yLabel, themeTick, compact, onPress, canvasRef }) {
  const chart = useRef(null);
  const frame = useRef(0);
  // (what the chart shows, as text: two answers of chartData with the same text are the same picture)
  const shown = useMemo(() => JSON.stringify([data.labels, data.series]), [data]);
  const latest = useRef({ data, shown });
  useEffect(() => { latest.current = { data, shown }; });
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    const made = new Chart(canvas, chartConfig(latest.current.data, type, { xLabel, yLabel }));
    chart.current = made;
    canvas.dataset.shown = latest.current.shown;
    canvas.dataset.draws = String(Number(canvas.dataset.draws || 0) + 1);
    return () => { cancelAnimationFrame(frame.current); made.destroy(); chart.current = null; };
  }, [type, xLabel, yLabel, themeTick, canvasRef]);
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!chart.current || !canvas || canvas.dataset.shown === shown) return undefined;
    // (a burst of changes - a paste, undo held down - is one picture: the last, at the next frame)
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      const made = chart.current;
      if (!made) return;
      const config = chartConfig(latest.current.data, type, { xLabel, yLabel });
      made.data = config.data; made.options = config.options;
      made.update();
      canvas.dataset.shown = latest.current.shown;
      canvas.dataset.draws = String(Number(canvas.dataset.draws || 0) + 1);
    });
    return undefined;
  }, [shown, type, xLabel, yLabel, canvasRef]);
  return (
    <div className={`relative ${compact ? 'h-36' : 'h-56'}`}>
      <canvas ref={canvasRef} role="img" aria-label={label} onClick={onPress} data-testid="sheet-chart-canvas" data-type={type} data-series={data.series.length} data-points={data.labels.length} data-x-label={type === 'pie' ? '' : xLabel} data-y-label={type === 'pie' ? '' : yLabel} className="cursor-pointer" />
    </div>
  );
}

/** A one-line text of a chart (its name, an axis label): typed here, put into the sheet when the field is left or Enter is pressed - one undo step. */
function ChartText({ label, value, placeholder, testId, onPut }) {
  const id = useId();
  const [draft, setDraft] = useState(value);
  // (the sheet changed under the field - an undo, a rename in the heading: it shows the chart as it is)
  const [seen, setSeen] = useState(value);
  if (seen !== value) { setSeen(value); setDraft(value); }
  const put = () => { const next = draft.trim(); if (next !== value) onPut(next); else if (draft !== value) setDraft(value); };
  return (
    <Field label={label} htmlFor={id}>
      <TextInput id={id} size="sm" value={draft} maxLength={SHEET_LIMITS.maxChartTitle} placeholder={placeholder} onChange={(e) => setDraft(e.target.value)} onBlur={put}
        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); put(); } else if (e.key === 'Escape' && draft !== value) { e.preventDefault(); e.stopPropagation(); setDraft(value); } }} data-testid={testId} />
    </Field>
  );
}

/** What can be changed of a chart: every change is put into the sheet as it is made (one undo step each). */
function ChartSettings({ chart, range, selection, onChange }) {
  const id = useId();
  const stored = rangeText(chart);
  const [rangeDraft, setRangeDraft] = useState(stored);
  const [problem, setProblem] = useState(null);
  // (the sheet changed under the form - an undo, a row inserted: the field shows the chart's range as it is)
  const [seen, setSeen] = useState(stored);
  if (seen !== stored) { setSeen(stored); setRangeDraft(stored); setProblem(null); }
  const putRange = () => {
    if (rangeDraft.trim().toUpperCase() === stored) { setProblem(null); setRangeDraft(stored); return; }
    const next = parseRangeText(rangeDraft, SHEET_LIMITS);
    if (!next) { setProblem('Not a range of cells: write it like A1:C10.'); return; }
    setProblem(null);
    onChange(next);
  };
  const selected = rangeText(selection);
  return (
    <div className="space-y-3 rounded-sm border border-os-border bg-os-card-secondary p-3" data-testid="sheet-chart-settings">
      <ChartText label="Name" value={chart.title || ''} placeholder="Named after what it draws" testId="sheet-chart-title-input" onPut={(title) => onChange({ title })} />
      <Field label="Type">
        <Segmented size="sm" value={chart.type} onChange={(type) => onChange({ type })} options={TYPE_OPTIONS} testId="sheet-chart-type" />
      </Field>
      {/* (a pie has no axes: their labels are kept for when it is bars or lines again, and not asked for here) */}
      {chart.type !== 'pie' && (
        <div className="grid grid-cols-2 gap-2">
          <ChartText label="X axis label" value={chart.xLabel || ''} placeholder="None" testId="sheet-chart-x-label" onPut={(xLabel) => onChange({ xLabel })} />
          <ChartText label="Y axis label" value={chart.yLabel || ''} placeholder="None" testId="sheet-chart-y-label" onPut={(yLabel) => onChange({ yLabel })} />
        </div>
      )}
      <Field label="Cells" htmlFor={`${id}-range`} error={problem} hint={chart.grow && rangeText(range) !== stored ? `Drawn now: ${rangeText(range)}` : null}>
        <div className="flex items-center gap-2">
          <TextInput id={`${id}-range`} size="sm" mono value={rangeDraft} spellCheck={false} autoCapitalize="characters" aria-invalid={problem ? 'true' : undefined} onChange={(e) => setRangeDraft(e.target.value)} onBlur={putRange} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); putRange(); } }} data-testid="sheet-chart-range-input" />
          <Button size="sm" className="shrink-0" disabled={selected === stored} title={`Draw the selected cells (${selected})`} onClick={() => { setProblem(null); onChange(selection); }} data-testid="sheet-chart-use-selection">Use selection</Button>
        </div>
      </Field>
      <Checkbox label="Include rows added below" hint="The chart goes on down to the first empty row under its cells." checked={!!chart.grow} onChange={(grow) => onChange({ grow })} testId="sheet-chart-grow" />
    </div>
  );
}

/** The chart's name being changed in its heading: Enter (or leaving the field) saves it, Escape leaves it as it was; an empty name is no rename. */
function ChartRename({ name, onDone }) {
  const field = useRef(null);
  const closed = useRef(false);
  useEffect(() => { const el = field.current; if (el) { el.focus({ preventScroll: true }); el.select(); } }, []);
  const end = (value) => { if (closed.current) return; closed.current = true; onDone(value); };
  return (
    <TextInput size="sm" defaultValue={name} maxLength={SHEET_LIMITS.maxChartTitle} aria-label="Chart name" data-testid="sheet-chart-rename" className="min-w-0 flex-1"
      onFocus={(e) => { field.current = e.currentTarget; }} autoFocus
      onBlur={(e) => end(e.currentTarget.value)}
      onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); end(e.currentTarget.value); } else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); end(null); } }} />
  );
}

function ChartCard({ chart, tab, values, hidden, readOnly, folded, settings, renaming, selection, sheetTitle, themeTick, compact, actions, onFold, onSettings, onRename, onMenu, onChange, onSelectRange }) {
  const { addNotification } = useNotifications();
  const bodyId = useId();
  const canvas = useRef(null);
  const heading = useRef(null);
  const range = useMemo(() => chartRange(tab, chart), [tab, chart]);
  const { r1, c1, r2, c2 } = range;
  // (a folded chart reads nothing)
  const data = useMemo(() => (folded ? null : chartData(values, { r1, c1, r2, c2 }, hidden)), [folded, values, r1, c1, r2, c2, hidden]);
  const name = chart.title || (folded ? `Chart of ${rangeText(range)}` : chartTitle(chart, data));
  const canDraw = drawable(data, chart.type);
  const notes = canDraw ? chartNotes(data, chart.type) : [];
  const Chevron = folded ? ChevronRight : ChevronDown;
  const labels = { xLabel: chart.xLabel || '', yLabel: chart.yLabel || '' };

  // "Download PNG": through the app's download path (downloadBlob - the one the exports use, a save in the desktop
  // app and a browser download on a server alike); the file is named after the sheet, the tab and the chart
  const downloadPng = async () => {
    try {
      const shown = canvas.current;
      // (a card in a narrow panel is small: the picture is drawn at PICTURE_WIDTH at least, in the card's proportions)
      const w = Math.round(shown?.clientWidth || PICTURE_WIDTH); const h = Math.round(shown?.clientHeight || PICTURE_WIDTH / 2);
      const width = Math.max(w, PICTURE_WIDTH);
      const blob = await chartPng(data, chart.type, width, Math.round(h * (width / w)), labels);
      downloadBlob(blob, chartFileName(sheetTitle, tab.name, 'png', chart.title || ''));
    } catch (error) {
      addNotification({ type: 'error', title: 'Chart', message: error.message || 'The picture could not be made.' });
    }
  };
  // (what the card's menu does is the card's: the panel's menu asks for it by the chart's id)
  useEffect(() => { actions.current.set(chart.id, { download: canDraw ? downloadPng : null }); const map = actions.current; return () => { map.delete(chart.id); }; });
  const menuAt = (el) => { const rect = el.getBoundingClientRect(); return { clientX: rect.left, clientY: rect.bottom + 2, preventDefault() {}, stopPropagation() {} }; };
  const endRename = (value) => {
    const next = value === null ? '' : value.trim();
    onRename(false);
    if (next && next !== (chart.title || '')) onChange({ title: next });
    // (the keys are the heading's again)
    setTimeout(() => { if (heading.current && heading.current.isConnected) heading.current.focus({ preventScroll: true }); }, 0);
  };

  return (
    <Card padded={false} testId="sheet-chart" role="group" aria-label={`Chart: ${name}`} data-chart-id={chart.id} data-chart-name={name} data-folded={folded ? 'true' : 'false'} data-range={rangeText(range)}
      onContextMenu={(e) => { if (!/^(INPUT|TEXTAREA)$/.test(e.target.tagName)) onMenu(e); }}>
      <div className="flex items-center gap-0.5 p-1">
        <IconButton icon={Chevron} label={folded ? `Show the chart ${name}` : `Fold the chart ${name}`} aria-expanded={!folded} aria-controls={bodyId} onClick={() => onFold(!folded)} data-testid="sheet-chart-fold" />
        {renaming && !readOnly
          ? <ChartRename name={chart.title || name} onDone={endRename} />
          : (
            // (the heading: the chart's name; a double click - F2 or Enter with the focus on it - renames it here)
            <h4 ref={heading} tabIndex={readOnly ? undefined : 0} title={readOnly ? name : `${name} - double-click to rename`} data-testid="sheet-chart-title"
              onDoubleClick={readOnly ? undefined : () => onRename(true)}
              onKeyDown={readOnly ? undefined : (e) => { if (e.key === 'F2' || e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); onRename(true); } else if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) { e.preventDefault(); e.stopPropagation(); onMenu(menuAt(e.currentTarget)); } }}
              className="min-w-0 flex-1 truncate px-1.5 py-1 text-sm text-os-text-primary rounded-sm focus:outline-hidden focus-visible:ring-2 focus-visible:ring-os-blue/40">
              {name}
            </h4>
          )}
        {!readOnly && <IconButton icon={Settings2} label="Chart settings" aria-expanded={settings && !folded} onClick={() => onSettings(!(settings && !folded))} data-testid="sheet-chart-edit" />}
        <IconButton icon={Download} label="Download PNG" disabled={folded || !canDraw} onClick={downloadPng} data-testid="sheet-chart-download" />
        <IconButton icon={Ellipsis} label="Chart actions" aria-haspopup="menu" onClick={(e) => onMenu(menuAt(e.currentTarget))} data-testid="sheet-chart-menu-button" />
      </div>
      {!folded && (
        <div id={bodyId} className="px-3 pb-3 space-y-2">
          {settings && !readOnly && <ChartSettings chart={chart} range={range} selection={selection} onChange={onChange} />}
          {canDraw
            ? <ChartCanvas data={data} type={chart.type} label={`${name}: ${chartSummary(data, chart.type)}`} {...labels} themeTick={themeTick} compact={compact} canvasRef={canvas} onPress={() => onSelectRange(range)} />
            : <EmptyState compact icon={ChartColumn} title="Nothing to draw" description={chart.type === 'pie' && data ? 'A pie needs numbers above zero in its first column of numbers.' : 'These cells hold no numbers. Give the chart a first column of names and a first row of titles if you have them.'} testId="sheet-chart-empty" />}
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-xs text-os-text-muted">
            <button type="button" onClick={() => onSelectRange(range)} title="Select these cells in the grid" aria-label={`Cells ${rangeText(range)}: select them in the grid`} data-testid="sheet-chart-range"
              className="font-mono text-os-text-secondary underline decoration-dotted underline-offset-2 rounded-sm hover:text-os-text-primary focus:outline-hidden focus-visible:ring-2 focus-visible:ring-os-blue/40">
              {rangeText(range)}
            </button>
            {notes.map((note) => <span key={note} data-testid="sheet-chart-note">{note}</span>)}
          </div>
        </div>
      )}
    </Card>
  );
}

export default function SheetCharts({ tab, values, hidden = null, readOnly = false, sheetTitle = '', storageId = '', selection, docked = true, compact = false, motionKey = 'sheetCharts', shownId = null, onAdd, onChange, onDelete, onSelectRange, onClose, onKeyDown }) {
  const charts = chartsOf(tab);
  const themeTick = useThemeTick();
  const [folded, setFolded] = useState(readFolded);
  const section = useRef(null);
  const [height, setHeight] = useState(readHeight);     // under the grid: the panel's share of the pane, in percent
  // Under the grid the panel opens and closes with the shared panel motion (src/index.css, src/utils/panelMotion.js -
  // beside the grid the resizable column does it): opened in a pane that was already there it comes up from the pane's
  // lower edge at its full height - its cards are laid out and its charts drawn once - and closed, an empty stand-in
  // closes in its place. Nothing moves under Reduce motion (the stylesheet gives no duration).
  useLayoutEffect(() => {
    const node = section.current;
    if (docked || !node) return undefined;
    const row = node.parentElement;
    const shownPx = takePanelGhost(row, motionKey);
    if (isSettledRow(row)) slidePanelIn(node, shownPx, 'bottom');
    return () => slidePanelOut(node, 'bottom', motionKey);
  }, [docked, motionKey]);
  const [settingsOf, setSettingsOf] = useState(null);   // the chart whose settings are open (one at a time)
  const [renamingOf, setRenamingOf] = useState(null);   // the chart whose name is being typed in its heading
  const actions = useRef(new Map());                    // chart id -> what its card does for the menu ({ download })
  const { contextMenu, contextMenuRef, openContextMenu, closeContextMenu } = useContextMenu();
  const menuChart = contextMenu.visible ? charts.find((c) => c.id === contextMenu.target) || null : null;
  const fromMenu = (act) => () => { const chart = menuChart; closeContextMenu(); if (chart) act(chart); };
  const foldKey = (chart) => `${storageId}:${tab.id}:${chart.id}`;
  const fold = (chart, on) => setFolded((list) => { const key = foldKey(chart); const next = list.filter((k) => k !== key); if (on) next.push(key); writeFolded(next); return next; });
  // (the chart that has just been made: in view)
  const list = useRef(null);
  const [seenShown, setSeenShown] = useState(null);
  if (shownId !== seenShown) { setSeenShown(shownId); if (shownId) setSettingsOf(null); }
  useEffect(() => {
    if (!shownId || !list.current) return;
    const card = Array.from(list.current.querySelectorAll('[data-chart-id]')).find((el) => el.dataset.chartId === shownId);
    // (the list's scroll padding is its padding: a card brought into view keeps the same space over it as the first
    // card of a list that was never scrolled)
    if (card && card.scrollIntoView) card.scrollIntoView({ block: 'nearest', behavior: scrollBehavior() });
  }, [shownId]);
  return (
    <section ref={section} aria-label="Charts" data-testid="sheet-charts" data-docked={docked ? 'true' : 'false'} onKeyDown={onKeyDown} className={`flex flex-col min-h-0 bg-os-card-secondary ${docked ? 'h-full' : 'shrink-0 sc-slide-in-bottom'}`} style={docked ? undefined : { height: `${height}%` }}>
      {!docked && <HeightHandle height={height} onHeight={setHeight} paneOf={() => (section.current ? section.current.parentElement : null)} />}
      <div className="flex items-center gap-1 pl-3 pr-1 py-1 border-b border-os-border bg-os-card shrink-0">
        <h3 className="sc-section-title flex-1 min-w-0 truncate text-xs font-text font-semibold text-os-text-primary uppercase tracking-wide">Charts{charts.length ? <span className="ml-1.5 font-normal text-os-text-muted" data-testid="sheet-charts-count">{charts.length}</span> : null}</h3>
        {!readOnly && <IconButton icon={Plus} label={`New chart from selection (${rangeText(selection)})`} onClick={onAdd} data-testid="sheet-charts-add" />}
        <IconButton icon={X} label="Hide charts" onClick={onClose} data-testid="sheet-charts-close" />
      </div>
      <div ref={list} data-testid="sheet-charts-list" className="flex-1 min-h-0 overflow-y-auto p-3 scroll-py-3 space-y-3">
        {charts.length === 0 && (
          <EmptyState compact icon={ChartColumn} title="No charts on this tab" testId="sheet-charts-empty"
            description={readOnly ? 'This sheet is read-only: a chart cannot be added.' : 'Select the cells to draw - or one cell of a table - and make a chart of them. It is kept with the sheet and follows its cells.'}
            action={readOnly ? null : <Button variant="primary" size="sm" onClick={onAdd} data-testid="sheet-charts-new">New chart from selection</Button>} />
        )}
        {charts.map((chart) => (
          <ChartCard
            key={chart.id} chart={chart} tab={tab} values={values} hidden={hidden} readOnly={readOnly} sheetTitle={sheetTitle} themeTick={themeTick} compact={compact} selection={selection} actions={actions}
            folded={folded.includes(foldKey(chart))} settings={settingsOf === chart.id} renaming={renamingOf === chart.id}
            onFold={(on) => fold(chart, on)} onSettings={(on) => { if (on) fold(chart, false); setSettingsOf(on ? chart.id : null); }}
            onRename={(on) => setRenamingOf(on ? chart.id : null)} onMenu={(e) => openContextMenu(e, 'chart', chart.id)}
            onChange={(change) => onChange(chart.id, change)} onSelectRange={onSelectRange}
          />
        ))}
      </div>
      <ContextMenu ref={contextMenuRef} isVisible={contextMenu.visible && !!menuChart} x={contextMenu.x} y={contextMenu.y} onClose={closeContextMenu} label="Chart actions" testId="sheet-chart-menu">
        {menuChart && (
          <>
            <ContextMenuItem action="rename" label="Rename" disabled={readOnly} onClick={fromMenu((chart) => setRenamingOf(chart.id))} testId="sheet-chart-menu-rename" />
            <ContextMenuItem icon={Pencil} label="Chart settings" disabled={readOnly} onClick={fromMenu((chart) => { fold(chart, false); setSettingsOf(chart.id); })} testId="sheet-chart-menu-settings" />
            <ContextMenuItem icon={SquareDashedMousePointer} label="Select its cells" onClick={fromMenu((chart) => onSelectRange(chartRange(tab, chart)))} testId="sheet-chart-menu-select" />
            <ContextMenuItem action="export" label="Download PNG" disabled={folded.includes(foldKey(menuChart))} onClick={() => { const chart = menuChart; closeContextMenu(); const does = chart ? actions.current.get(chart.id) : null; if (does && does.download) does.download(); }} testId="sheet-chart-menu-download" />
            <ContextMenuDivider />
            <ContextMenuItem action="delete" danger label="Delete chart" disabled={readOnly} onClick={fromMenu((chart) => onDelete(chart.id))} testId="sheet-chart-menu-delete" />
          </>
        )}
      </ContextMenu>
    </section>
  );
}
