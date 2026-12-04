import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, FileX, Loader2, Ratio, RotateCw, Scan, Search, StretchHorizontal, X, ZoomIn, ZoomOut } from 'lucide-react';
import * as pdfjs from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import ToolbarButton, { ToolbarSeparator } from './ToolbarButton';
import { useRovingToolbar } from '../../../hooks/toolbarMenu';
import { eventIsAction, useShortcutHint } from '../../../shortcuts/useShortcut';
import NoticeBanner, { NoticeBannerAction } from '../../common/NoticeBanner';
import { EmptyState } from '../../ui';
import { diskVersionOf, fsPathOf, nameOf, onFsChanged, readFsMedia } from '../../../storage/fsLibrary';

/**
 * The PDF viewer: what a pane of the Documents page shows for a .pdf of the Files section. Read-only.
 *
 * pdf.js (pdfjs-dist) renders it: chosen over Chromium's built-in viewer (<embed>, with plugins switched on in
 * the window) because the toolbar, the keys, the status bar and the colours are then the app's own, and - above
 * all - because what the PDF may DO is decided here:
 *
 *   - the bytes come through the main process, with the library's path checks and a size limit
 *     (electron/fs-library.cjs readMedia), and are handed to pdf.js as data: no URL of the file is ever built;
 *   - PDF JavaScript never runs: only the page's drawing and its text are asked of pdf.js (page.render, the text
 *     layer) - no scripting sandbox is created, no form (XFA / AcroForm) layer, no annotation layer;
 *   - links are not live: without the annotation layer a link in a PDF is ink on the page, so nothing in a PDF
 *     can navigate the app or open a browser;
 *   - nothing is fetched: no range requests, no streaming, no remote character maps or fonts (a font the PDF
 *     does not embed is drawn with a system font), and the worker is the app's own bundled, same-origin file.
 *
 * The view: the pages one under the other (continuous scroll) on the theme's neutral surface; the PAGE stays
 * white. Only the pages near the view are rendered - a canvas and a selectable text layer each - and a page
 * scrolled far away gives its canvas back, so a PDF of a thousand pages opens at once and holds a handful.
 *
 * The toolbar (the editor toolbar's strip and buttons): zoom out / in with the zoom, Fit width, Fit page, Actual
 * size; previous / next page and a page field ("N" of total: type a number, Enter); Rotate; Find.
 * Keys: the arrows and PageUp / PageDown scroll, Home / End go to the first / last page; View > Zoom In / Zoom
 * Out / Actual Size (Cmd / Ctrl + / - / 0) while this pane is the active one; Cmd / Ctrl+F opens Find (the look
 * of the editor's Find bar: Enter next, Shift+Enter previous, Esc closes). Text can be selected and copied.
 *
 * A change of the file outside the app loads it again; the page and the zoom stay.
 */
const CSS_UNITS = 96 / 72;          // PDF points to CSS pixels: "100%" is the page at its printed size
const ZOOM_STEP = 1.25;
const MIN_ZOOM = 0.1;
const MAX_ZOOM = 8;
const PAGE_GAP = 16;                // px between the pages, and around them
const MAX_CANVAS_PIXELS = 16 * 1024 * 1024;
const MAX_MATCHES = 5000;
const FIND_HIGHLIGHT = 'sc-pdf-find';
const FIND_CURRENT = 'sc-pdf-find-current';
const clampZoom = (z) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z));
/** The view of each PDF opened in this window (id -> { mode, zoom, rotation, page }). */
const views = new Map();

let workerSet = false;
function ensureWorker() {
  if (workerSet) return;
  // (the worker is the app's own asset, served from the app's origin: nothing is loaded from elsewhere)
  pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
  workerSet = true;
}

/** One page: a white sheet of the page's size; near the view it is drawn (a canvas) with its text over it. */
function PdfPage({ pdf, number, scale, rotation, baseSize, root, onSize, onTextLayer }) {
  const boxRef = useRef(null);
  const canvasHostRef = useRef(null);
  const textRef = useRef(null);
  const [near, setNear] = useState(false);
  const [size, setSize] = useState(null);       // this page's own size at scale 1, rotation 0 (points)
  const [rendered, setRendered] = useState(false);

  useEffect(() => {
    const el = boxRef.current;
    if (!el || !root || typeof IntersectionObserver !== 'function') return undefined;
    const observer = new IntersectionObserver((entries) => { for (const entry of entries) setNear(entry.isIntersecting); }, { root, rootMargin: '100% 0px 100% 0px' });
    observer.observe(el);
    return () => observer.disconnect();
  }, [root]);

  useEffect(() => {
    if (!near || !pdf) return undefined;
    let cancelled = false;
    let task = null;
    let layer = null;
    const host = canvasHostRef.current;
    const textHost = textRef.current;
    (async () => {
      try {
        const page = await pdf.getPage(number);
        if (cancelled) return;
        const natural = page.getViewport({ scale: 1, rotation: 0 });
        setSize((prev) => (prev && prev.width === natural.width && prev.height === natural.height ? prev : { width: natural.width, height: natural.height }));
        onSize?.(number, { width: natural.width, height: natural.height });
        const viewport = page.getViewport({ scale, rotation: (page.rotate + rotation) % 360 });
        // the canvas at the screen's pixel density, within a sane pixel budget
        let density = window.devicePixelRatio || 1;
        if (viewport.width * viewport.height * density * density > MAX_CANVAS_PIXELS) density = Math.sqrt(MAX_CANVAS_PIXELS / (viewport.width * viewport.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.floor(viewport.width * density));
        canvas.height = Math.max(1, Math.floor(viewport.height * density));
        canvas.style.width = '100%';
        canvas.style.height = '100%';
        canvas.style.display = 'block';
        canvas.setAttribute('aria-hidden', 'true');
        // (annotationMode 0: no annotation is drawn or made live - links, forms and scripts stay out)
        task = page.render({ canvas, canvasContext: canvas.getContext('2d'), viewport, transform: density !== 1 ? [density, 0, 0, density, 0, 0] : undefined, annotationMode: pdfjs.AnnotationMode.DISABLE, background: '#ffffff' });
        await task.promise;
        if (cancelled) return;
        host.replaceChildren(canvas);
        textHost.replaceChildren();
        textHost.style.setProperty('--total-scale-factor', String(scale));
        textHost.style.setProperty('--scale-factor', String(scale));
        layer = new pdfjs.TextLayer({ textContentSource: page.streamTextContent({ includeMarkedContent: false }), container: textHost, viewport });
        await layer.render();
        if (cancelled) return;
        setRendered(true);
        onTextLayer?.(number, { divs: layer.textDivs, strings: layer.textContentItemsStr });
      } catch (error) {
        if (!cancelled && error?.name !== 'RenderingCancelledException') console.error(`[PDF] page ${number} could not be drawn:`, error);
      }
    })();
    return () => {
      cancelled = true;
      try { task?.cancel(); } catch { /* done */ }
      try { layer?.cancel(); } catch { /* done */ }
      // (far from the view, or about to be drawn again: the canvas and the text go - the sheet keeps its size)
      host?.replaceChildren();
      textHost?.replaceChildren();
      setRendered(false);
      onTextLayer?.(number, null);
    };
  }, [near, pdf, number, scale, rotation, onSize, onTextLayer]);

  const own = size || baseSize;
  const turned = rotation % 180 !== 0;
  const width = Math.round((turned ? own.height : own.width) * scale);
  const height = Math.round((turned ? own.width : own.height) * scale);
  return (
    <div
      ref={boxRef}
      className="sc-pdf-page relative mx-auto shrink-0 shadow-sm"
      style={{ width: `${width}px`, height: `${height}px`, marginBottom: `${PAGE_GAP}px` }}
      data-testid="pdf-page"
      data-page-number={number}
      data-rendered={rendered ? 'true' : 'false'}
      role="img"
      aria-label={`Page ${number}`}
    >
      <div ref={canvasHostRef} className="absolute inset-0" />
      <div ref={textRef} className="sc-pdf-text textLayer" data-testid="pdf-text-layer" />
    </div>
  );
}

export default function PdfViewer({ documentId, active = false, onInfo, fileConflict = null, onResolveFileConflict }) {
  const name = nameOf(fsPathOf(documentId) || '');
  const [doc, setDoc] = useState(null);           // { pdf, pages, base: { width, height }, size, version }
  const [failure, setFailure] = useState(null);
  const [view, setView] = useState(() => views.get(documentId) || { mode: 'width', zoom: 1, rotation: 0, page: 1 });
  const [pane, setPane] = useState({ width: 0, height: 0 });
  const [page, setPage] = useState(() => (views.get(documentId)?.page || 1));
  const [pageField, setPageField] = useState(null);     // what is typed in the page field (null: shows the page)
  const [root, setRoot] = useState(null);
  const [find, setFind] = useState({ open: false, query: '', matches: [], current: -1, searching: false });
  const scrollRef = useRef(null);
  const findInputRef = useRef(null);
  const versionRef = useRef(null);
  const pdfRef = useRef(null);
  const layersRef = useRef(new Map());            // page number -> { divs, strings } of the drawn text layers
  const itemsRef = useRef(new Map());             // page number -> the strings of its text (for Find)
  const keepRef = useRef(null);                   // { page, fraction }: the place to keep across a zoom or a reload
  const pageRef = useRef(page);
  useLayoutEffect(() => { pageRef.current = page; }, [page]);
  const { attach: attachToolbar, onKeyDown: onToolbarKeyDown, onFocus: onToolbarFocus } = useRovingToolbar([!!doc]);
  const zoomInHint = useShortcutHint('app.zoomIn');
  const zoomOutHint = useShortcutHint('app.zoomOut');
  const zoomResetHint = useShortcutHint('app.zoomReset');
  const findHint = useShortcutHint('editor.find');

  useEffect(() => { views.set(documentId, { ...view, page }); }, [documentId, view, page]);

  // --- the document: its bytes through the main process, opened by pdf.js with everything active switched off ----
  const load = useCallback(async () => {
    try {
      ensureWorker();
      const file = await readFsMedia(documentId);
      const pdf = await pdfjs.getDocument({
        data: file.bytes,
        // nothing is fetched and nothing is run: no ranges, no streaming, no worker fetches, no forms
        disableRange: true, disableStream: true, disableAutoFetch: true, useWorkerFetch: false, enableXfa: false,
        useSystemFonts: true, stopAtErrors: false, verbosity: 0,
      }).promise;
      const first = await pdf.getPage(1);
      const base = first.getViewport({ scale: 1, rotation: 0 });
      const previous = pdfRef.current;
      pdfRef.current = pdf;
      versionRef.current = file.version;
      layersRef.current = new Map();
      itemsRef.current = new Map();
      setFailure(null);
      setDoc({ pdf, pages: pdf.numPages, base: { width: base.width, height: base.height }, size: file.size, version: file.version });
      if (previous) { try { previous.destroy(); } catch { /* gone */ } }
    } catch (error) {
      versionRef.current = null;
      const message = error?.name === 'PasswordException' ? 'This PDF is protected by a password. Protected PDFs cannot be shown here.'
        : error?.name === 'InvalidPDFException' ? 'The file is not a PDF this viewer can read, or it is damaged.'
          : (error?.message || 'The PDF could not be read.');
      setDoc(null);
      setFailure(message);
    }
  }, [documentId]);
  useEffect(() => {
    queueMicrotask(load);   // (the read is asynchronous: its answer sets the state)
    return () => { const pdf = pdfRef.current; pdfRef.current = null; if (pdf) { try { pdf.destroy(); } catch { /* gone */ } } };
  }, [load]);
  // another app changed the file: it is read again - the page and the zoom stay
  useEffect(() => onFsChanged(async () => {
    const disk = await diskVersionOf(documentId);
    if (disk !== null && disk !== versionRef.current) { keepRef.current = { page: pageRef.current, fraction: 0 }; load(); }
  }), [documentId, load]);

  // --- the pane's size ----------------------------------------------------------------------------------------
  const attachScroll = useCallback((el) => { scrollRef.current = el; setRoot(el); }, []);
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return undefined;
    const measure = () => setPane((prev) => (prev.width === el.clientWidth && prev.height === el.clientHeight ? prev : { width: el.clientWidth, height: el.clientHeight }));
    measure();
    if (typeof ResizeObserver !== 'function') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [root]);

  // --- the geometry -------------------------------------------------------------------------------------------
  const turned = view.rotation % 180 !== 0;
  const baseWidth = doc ? (turned ? doc.base.height : doc.base.width) : 0;
  const baseHeight = doc ? (turned ? doc.base.width : doc.base.height) : 0;
  const fitWidth = baseWidth && pane.width ? clampZoom((pane.width - 2 * PAGE_GAP) / (baseWidth * CSS_UNITS)) : 1;
  const fitPage = baseWidth && pane.width && pane.height ? clampZoom(Math.min(fitWidth, (pane.height - 2 * PAGE_GAP) / (baseHeight * CSS_UNITS))) : 1;
  const zoom = view.mode === 'width' ? fitWidth : view.mode === 'page' ? fitPage : view.zoom;
  const scale = zoom * CSS_UNITS;
  const percent = Math.round(zoom * 100);

  // --- the page in view, and going to a page ------------------------------------------------------------------
  const pageElement = useCallback((number) => scrollRef.current?.querySelector(`[data-page-number="${number}"]`) || null, []);
  const goToPage = useCallback((number, { fraction = 0 } = {}) => {
    const el = scrollRef.current;
    const total = pdfRef.current?.numPages || 1;
    const target = Math.min(total, Math.max(1, Math.round(Number(number) || 1)));
    const box = pageElement(target);
    if (!el || !box) return;
    el.scrollTop = Math.max(0, box.offsetTop - PAGE_GAP + fraction * box.offsetHeight);
    setPage(target);
  }, [pageElement]);
  const onScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    // the page that holds the middle of the view (the sheets are in order: a binary search over their tops)
    const boxes = el.querySelectorAll('[data-page-number]');
    if (!boxes.length) return;
    const middle = el.scrollTop + el.clientHeight / 2;
    let low = 0; let high = boxes.length - 1;
    while (low < high) { const mid = (low + high + 1) >> 1; if (boxes[mid].offsetTop <= middle) low = mid; else high = mid - 1; }
    setPage((prev) => (prev === low + 1 ? prev : low + 1));
  }, []);
  /** Remember where the view is (the page at its top, and how far into it), to put it back after a re-layout. */
  const keepPlace = useCallback(() => {
    const el = scrollRef.current;
    const box = pageElement(pageRef.current);
    if (!el || !box) { keepRef.current = { page: pageRef.current, fraction: 0 }; return; }
    keepRef.current = { page: pageRef.current, fraction: Math.max(0, Math.min(1, (el.scrollTop - box.offsetTop + PAGE_GAP) / Math.max(1, box.offsetHeight))) };
  }, [pageElement]);
  useLayoutEffect(() => {
    const keep = keepRef.current || (doc ? { page: views.get(documentId)?.page || 1, fraction: 0 } : null);
    keepRef.current = null;
    if (keep && doc) goToPage(keep.page, { fraction: keep.fraction });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- after a zoom, a rotation or a (re)load is laid out
  }, [scale, view.rotation, doc]);

  // --- zooming ------------------------------------------------------------------------------------------------
  const zoomRef = useRef(zoom);
  useLayoutEffect(() => { zoomRef.current = zoom; }, [zoom]);
  const setZoom = useCallback((next) => { keepPlace(); setView((prev) => ({ ...prev, mode: 'manual', zoom: clampZoom(next) })); }, [keepPlace]);
  const zoomIn = useCallback(() => setZoom(zoomRef.current * ZOOM_STEP), [setZoom]);
  const zoomOut = useCallback(() => setZoom(zoomRef.current / ZOOM_STEP), [setZoom]);
  const actualSize = useCallback(() => setZoom(1), [setZoom]);
  const setMode = useCallback((mode) => { keepPlace(); setView((prev) => ({ ...prev, mode })); }, [keepPlace]);
  const rotate = useCallback(() => { keepPlace(); setView((prev) => ({ ...prev, rotation: (prev.rotation + 90) % 360 })); }, [keepPlace]);
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return undefined;
    const onWheel = (e) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      setZoom(zoomRef.current * Math.min(2, Math.max(0.5, Math.exp(-e.deltaY * 0.01))));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [setZoom, root]);
  // View > Zoom In / Zoom Out / Actual Size (and their shortcuts) act on the PDF while this pane is the active one
  useEffect(() => {
    const api = typeof window !== 'undefined' ? window.electronAPI?.imageViewer : null;
    if (!api || !active || !doc) return undefined;
    api.setActive(true);
    const off = api.onZoom((direction) => { if (direction === 'in') zoomIn(); else if (direction === 'out') zoomOut(); else actualSize(); });
    return () => { off?.(); api.setActive(false); };
  }, [active, doc, zoomIn, zoomOut, actualSize]);

  // --- Find ---------------------------------------------------------------------------------------------------
  const openFind = useCallback(() => { setFind((prev) => ({ ...prev, open: true })); setTimeout(() => { findInputRef.current?.focus(); findInputRef.current?.select(); }, 0); }, []);
  const closeFind = useCallback(() => { setFind({ open: false, query: '', matches: [], current: -1, searching: false }); scrollRef.current?.focus(); }, []);
  /** The strings of a page's text, in the order of its text layer's spans (read once per page). */
  const itemsOf = useCallback(async (pdf, number) => {
    if (itemsRef.current.has(number)) return itemsRef.current.get(number);
    const content = await (await pdf.getPage(number)).getTextContent();
    const strings = content.items.filter((item) => typeof item.str === 'string').map((item) => item.str);
    itemsRef.current.set(number, strings);
    return strings;
  }, []);
  // the search: every page's text, asked page by page (a new query stops the one before)
  const query = find.query;
  useEffect(() => {
    const pdf = doc?.pdf;
    const needle = query.trim().toLowerCase();
    if (!pdf || !find.open || !needle) return undefined;
    let cancelled = false;
    const timer = setTimeout(async () => {
      const matches = [];
      setFind((prev) => ({ ...prev, searching: true }));
      for (let number = 1; number <= pdf.numPages && !cancelled && matches.length < MAX_MATCHES; number++) {
        let strings = [];
        try { strings = await itemsOf(pdf, number); } catch { /* a page whose text cannot be read has no match */ }
        for (let item = 0; item < strings.length; item++) {
          const hay = strings[item].toLowerCase();
          // (kept as "the n-th occurrence in this piece of text": the drawn text layer is asked again where that is)
          let nth = 0;
          for (let at = hay.indexOf(needle); at !== -1 && matches.length < MAX_MATCHES; at = hay.indexOf(needle, at + needle.length)) { matches.push({ page: number, item, nth, needle }); nth += 1; }
        }
      }
      if (cancelled) return;
      // the first match at or after the page in view
      const from = matches.findIndex((m) => m.page >= pageRef.current);
      setFind((prev) => ({ ...prev, matches, current: matches.length ? (from === -1 ? 0 : from) : -1, searching: false }));
    }, 180);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [query, find.open, doc, itemsOf]);
  const findRef = useRef(find);
  /** Paint the matches of the drawn pages (the CSS Custom Highlight API: no element is added to the text layer). */
  const paintFind = useCallback(() => {
    if (typeof CSS === 'undefined' || !CSS.highlights || typeof Highlight !== 'function') return;
    const all = new Highlight();
    const current = new Highlight();
    const { matches, current: index, open } = findRef.current;
    if (open) {
      matches.forEach((match, i) => {
        const layer = layersRef.current.get(match.page);
        const node = layer?.divs?.[match.item]?.firstChild;
        if (!node || node.nodeType !== 3) return;
        const hay = node.data.toLowerCase();
        let start = hay.indexOf(match.needle);
        for (let n = 0; n < match.nth && start !== -1; n++) start = hay.indexOf(match.needle, start + match.needle.length);
        if (start === -1) return;
        const range = new Range();
        range.setStart(node, start);
        range.setEnd(node, start + match.needle.length);
        (i === index ? current : all).add(range);
      });
    }
    CSS.highlights.set(FIND_HIGHLIGHT, all);
    CSS.highlights.set(FIND_CURRENT, current);
  }, []);
  useEffect(() => { findRef.current = find; paintFind(); }, [find, paintFind]);
  useEffect(() => () => { if (typeof CSS !== 'undefined' && CSS.highlights) { CSS.highlights.delete(FIND_HIGHLIGHT); CSS.highlights.delete(FIND_CURRENT); } }, []);
  // the current match comes into view: its page, then the match itself once that page's text is drawn
  useEffect(() => {
    const match = find.matches[find.current];
    if (!match) return;
    const reveal = () => {
      const node = layersRef.current.get(match.page)?.divs?.[match.item];
      if (node) { node.scrollIntoView({ block: 'center', inline: 'nearest' }); return true; }
      return false;
    };
    if (!reveal()) goToPage(match.page);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- when the current match changes
  }, [find.current, find.matches]);
  const findStep = useCallback((step) => setFind((prev) => (prev.matches.length ? { ...prev, current: (prev.current + step + prev.matches.length) % prev.matches.length } : prev)), []);
  const onTextLayer = useCallback((number, layer) => {
    if (layer) layersRef.current.set(number, layer); else layersRef.current.delete(number);
    paintFind();
  }, [paintFind]);
  const onPageSize = useCallback(() => {}, []);

  // --- keys ---------------------------------------------------------------------------------------------------
  const onKeyDown = (e) => {
    if (eventIsAction(e, 'editor.find')) { e.preventDefault(); e.stopPropagation(); openFind(); return; }
    if (e.target instanceof HTMLInputElement) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === 'Home') { e.preventDefault(); goToPage(1); } else if (e.key === 'End') { e.preventDefault(); goToPage(doc?.pages || 1); } else if (e.key === '+' || e.key === '=') { e.preventDefault(); zoomIn(); } else if (e.key === '-' || e.key === '_') { e.preventDefault(); zoomOut(); } else if (e.key === '0') { e.preventDefault(); actualSize(); } else if (e.key === 'Escape' && find.open) { e.preventDefault(); closeFind(); }
  };

  // --- what the status bar says -------------------------------------------------------------------------------
  const info = useMemo(() => (doc ? { kind: 'pdf', page, pages: doc.pages, zoom: percent, size: doc.size } : null), [doc, page, percent]);
  useEffect(() => { onInfo?.(info); }, [info, onInfo]);
  useEffect(() => () => { onInfo?.(null); }, [onInfo]);

  const commitPageField = () => { if (pageField != null && pageField.trim()) goToPage(pageField); setPageField(null); };
  const pages = useMemo(() => (doc ? Array.from({ length: doc.pages }, (_, i) => i + 1) : []), [doc]);

  return (
    // (Find's chord - the registry's editor.find - is read by this element's own key handler: the viewer is not the editor's scope)
    <div className="relative flex flex-col h-full bg-os-card" data-testid="pdf-viewer" data-pdf-pages={doc?.pages || 0} onKeyDown={onKeyDown}>
      <div
        ref={attachToolbar}
        onKeyDown={onToolbarKeyDown}
        onFocus={onToolbarFocus}
        role="toolbar"
        aria-label="PDF toolbar"
        data-testid="pdf-toolbar"
        className="sc-editor-toolbar border-b border-os-border p-2 flex items-center gap-1 flex-wrap shrink-0 max-md:flex-nowrap max-md:overflow-x-auto"
      >
        <ToolbarButton Icon={ZoomOut} title={`Zoom out${zoomOutHint}`} onClick={zoomOut} disabled={!doc || zoom <= MIN_ZOOM} testId="pdf-zoom-out" />
        <output className="text-sm leading-none tabular-nums min-w-[3.5rem] text-center text-os-text-primary" aria-live="polite" aria-label="Zoom" data-testid="pdf-zoom-level">{doc ? `${percent}%` : '–'}</output>
        <ToolbarButton Icon={ZoomIn} title={`Zoom in${zoomInHint}`} onClick={zoomIn} disabled={!doc || zoom >= MAX_ZOOM} testId="pdf-zoom-in" />
        <ToolbarSeparator />
        <ToolbarButton Icon={StretchHorizontal} title="Fit width" onClick={() => setMode('width')} disabled={!doc} pressed={view.mode === 'width'} testId="pdf-fit-width" />
        <ToolbarButton Icon={Scan} title="Fit page" onClick={() => setMode('page')} disabled={!doc} pressed={view.mode === 'page'} testId="pdf-fit-page" />
        <ToolbarButton Icon={Ratio} title={`Actual size (100%)${zoomResetHint}`} onClick={actualSize} disabled={!doc} testId="pdf-actual-size" />
        <ToolbarSeparator />
        <ToolbarButton Icon={ChevronUp} title="Previous page" onClick={() => goToPage(page - 1)} disabled={!doc || page <= 1} testId="pdf-previous-page" />
        <label className="inline-flex items-center gap-1 text-sm text-os-text-primary">
          <span className="sr-only">Page</span>
          <input
            type="text"
            inputMode="numeric"
            value={pageField ?? String(doc ? page : '')}
            disabled={!doc}
            onChange={(e) => setPageField(e.target.value.replace(/[^0-9]/g, ''))}
            onFocus={(e) => e.currentTarget.select()}
            onBlur={commitPageField}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commitPageField(); e.currentTarget.blur(); scrollRef.current?.focus(); } else if (e.key === 'Escape') { setPageField(null); e.currentTarget.blur(); } }}
            aria-label={`Page (of ${doc?.pages || 0})`}
            data-testid="pdf-page-field"
            className="w-12 px-1.5 py-1 text-sm text-center tabular-nums border border-os-border rounded-sm bg-os-input-bg text-os-text-primary focus:outline-hidden focus:border-os-blue focus:ring-1 focus:ring-os-blue disabled:opacity-50"
          />
          <span className="tabular-nums text-os-text-secondary whitespace-nowrap" data-testid="pdf-page-count">/ {doc?.pages || 0}</span>
        </label>
        <ToolbarButton Icon={ChevronDown} title="Next page" onClick={() => goToPage(page + 1)} disabled={!doc || page >= (doc?.pages || 1)} testId="pdf-next-page" />
        <ToolbarSeparator />
        <ToolbarButton Icon={RotateCw} title="Rotate right" onClick={rotate} disabled={!doc} testId="pdf-rotate" />
        <ToolbarButton Icon={Search} title={`Find${findHint}`} onClick={openFind} disabled={!doc} pressed={find.open} testId="pdf-find" />
      </div>

      {fileConflict && (
        <NoticeBanner tone="warning" testId="document-file-conflict" role="alert" title={fileConflict.trashed ? 'Moved to the trash:' : 'Deleted outside Jacarium:'}>
          <span>this PDF is no longer in the folder. The tab is kept until you close it.</span>
          <NoticeBannerAction onClick={() => onResolveFileConflict && onResolveFileConflict('theirs')} testId="file-conflict-reload-theirs">Close the tab</NoticeBannerAction>
        </NoticeBanner>
      )}

      {/* Find: the look of the editor's Find bar */}
      {find.open && (
        <div className="absolute top-16 right-4 bg-os-card border border-os-border rounded-lg shadow-lg p-3 z-50 w-80" data-testid="pdf-find-bar" role="search" aria-label="Find in the PDF">
          <div className="flex items-center justify-between mb-2">
            <div className="flex items-center gap-2">
              <Search size={16} className="text-os-text-primary" aria-hidden="true" />
              <span className="text-sm font-semibold text-os-text-primary">Find</span>
            </div>
            <button type="button" onClick={closeFind} className="p-1 hover:bg-os-card-secondary rounded-sm transition-colors" title="Close (Esc)" aria-label="Close (Esc)" data-testid="pdf-find-close">
              <X size={14} className="text-os-text-primary" aria-hidden="true" />
            </button>
          </div>
          <div className="flex items-center gap-1">
            <input
              ref={findInputRef}
              type="text"
              value={find.query}
              onChange={(e) => setFind((prev) => ({ ...prev, query: e.target.value, ...(e.target.value.trim() ? {} : { matches: [], current: -1 }) }))}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); findStep(e.shiftKey ? -1 : 1); } else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeFind(); } }}
              placeholder="Search..."
              aria-label="Find in the PDF"
              data-testid="pdf-find-input"
              className="flex-1 min-w-0 px-2 py-1.5 text-sm border border-os-border rounded-sm bg-os-input-bg text-os-text-primary focus:outline-hidden focus:border-os-blue focus:ring-1 focus:ring-os-blue"
            />
            <button type="button" onClick={() => findStep(-1)} disabled={find.matches.length === 0} className="p-1.5 hover:bg-os-card-secondary rounded-sm transition-colors disabled:opacity-50 disabled:cursor-not-allowed" title="Previous (Shift+Enter)" aria-label="Previous (Shift+Enter)" data-testid="pdf-find-previous">
              <ChevronUp size={16} className="text-os-text-primary" aria-hidden="true" />
            </button>
            <button type="button" onClick={() => findStep(1)} disabled={find.matches.length === 0} className="p-1.5 hover:bg-os-card-secondary rounded-sm transition-colors disabled:opacity-50 disabled:cursor-not-allowed" title="Next (Enter)" aria-label="Next (Enter)" data-testid="pdf-find-next">
              <ChevronDown size={16} className="text-os-text-primary" aria-hidden="true" />
            </button>
          </div>
          {find.query.trim() && (
            <div className="text-xs text-os-text-muted mt-1" role="status" data-testid="pdf-find-count">
              {find.searching ? 'Searching…' : find.matches.length === 0 ? 'No matches found' : `${find.current + 1} of ${find.matches.length}${find.matches.length >= MAX_MATCHES ? '+' : ''} matches`}
            </div>
          )}
        </div>
      )}

      <div
        ref={attachScroll}
        tabIndex={0}
        role="document"
        aria-label={`PDF: ${name}`}
        data-testid="pdf-scroll"
        onScroll={onScroll}
        className="sc-pdf-scroll flex-1 min-h-0 overflow-auto bg-os-card-secondary focus:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-os-blue/40"
        style={{ padding: `${PAGE_GAP}px ${PAGE_GAP}px 0` }}
      >
        {failure ? (
          <EmptyState className="h-full" icon={FileX} title="This PDF cannot be shown" description={failure} testId="pdf-error" />
        ) : !doc ? (
          <div className="h-full flex items-center justify-center text-os-text-muted" data-testid="pdf-loading" role="status" aria-label="Loading the PDF"><Loader2 size={20} className="animate-spin" aria-hidden="true" /></div>
        ) : (
          // (the sheets may be wider than the pane: the row grows with them, so the view scrolls sideways from its edge)
          <div className="flex flex-col min-w-full w-max">
            {pages.map((number) => (
              <PdfPage key={number} pdf={doc.pdf} number={number} scale={scale} rotation={view.rotation} baseSize={doc.base} root={root} onSize={onPageSize} onTextLayer={onTextLayer} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
