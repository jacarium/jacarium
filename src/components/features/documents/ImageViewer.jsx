import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Grid2x2, ImageOff, Loader2, Ratio, RotateCw, Scan, ZoomIn, ZoomOut } from 'lucide-react';
import ToolbarButton, { ToolbarSeparator } from './ToolbarButton';
import { useRovingToolbar } from '../../../hooks/toolbarMenu';
import { useLocalStorage } from '../../../hooks/useLocalStorage';
import { useShortcutHint } from '../../../shortcuts/useShortcut';
import NoticeBanner, { NoticeBannerAction } from '../../common/NoticeBanner';
import { EmptyState } from '../../ui';
import { diskVersionOf, fsPathOf, nameOf, onFsChanged, readFsImage } from '../../../storage/fsLibrary';

/**
 * The image viewer: what a pane of the Documents page shows for an image of the Files section (png, jpg, gif,
 * webp, svg, bmp, ico, avif - src/utils/fileKinds.js) in place of the editor. Read-only.
 *
 * Where the picture comes from. The main process reads the file - the same path checks as every other file of
 * the library, a size limit - and hands over its BYTES with the type its extension gives it
 * (electron/fs-library.cjs readImage). They become a blob: URL shown in an <img>. No file:// URL is ever built,
 * nothing outside the folder is reachable, and an SVG is only ever an IMAGE: its markup is never put into the
 * page, so a <script> or an event handler inside it cannot run (an <img> runs no script and loads nothing
 * external).
 *
 * The view. The image is centred on a neutral surface of the theme (--os-card-secondary), with a checkerboard
 * of theme tokens behind its transparent parts (switchable). It opens fitted to the pane (never enlarged past
 * 100%). The toolbar - the editor toolbar's strip and buttons - zooms out / in, shows the zoom, fits, shows the
 * actual size and rotates. Zooming also follows: View > Zoom In / Zoom Out / Actual Size and their shortcuts
 * (Cmd / Ctrl + / - / 0) while the viewer is the active pane (onMenuZoom), pinch and Cmd / Ctrl + wheel (about
 * the pointer), and + / - / 0 with the focus in the viewer. Larger than the pane, the image pans: scroll, drag,
 * or the arrow keys.
 *
 * A change of the file outside the app loads it again; the zoom, the rotation and the scroll position stay.
 *
 * @param {string} documentId            the file's id ('fs:<relative path>')
 * @param {boolean} [active]             this pane is the one the user is in: View > Zoom acts on the image
 * @param {(info: object|null) => void} [onInfo]   { width, height, size, format } for the status bar
 * @param {object|null} [fileConflict]   the file went away outside the app ({ deleted }): a notice, as in the editor
 * @param {(choice: string) => void} [onResolveFileConflict]
 */
const ZOOM_STEP = 1.25;
const MIN_SCALE = 0.02;
const MAX_SCALE = 32;
const FIT_PADDING = 32;   // px kept free around a fitted image
/** The view of each image opened in this window (id -> { mode, scale, rotation }): a tab left and come back to is as it was. */
const views = new Map();
const clampScale = (s) => Math.min(MAX_SCALE, Math.max(MIN_SCALE, s));

export default function ImageViewer({ documentId, active = false, onInfo, fileConflict = null, onResolveFileConflict }) {
  const name = nameOf(fsPathOf(documentId) || '');
  const [image, setImage] = useState(null);       // { url, format, size, version }
  const [failure, setFailure] = useState(null);   // the message when the image cannot be shown
  const [natural, setNatural] = useState(null);   // { width, height } once the picture is decoded
  const [view, setView] = useState(() => views.get(documentId) || { mode: 'fit', scale: 1, rotation: 0 });
  const [pane, setPane] = useState({ width: 0, height: 0 });
  const [checker, setChecker] = useLocalStorage('imageViewerCheckerboard', true);
  const [panning, setPanning] = useState(false);
  const viewportRef = useRef(null);
  const versionRef = useRef(null);
  const anchorRef = useRef(null);                 // { x, y, ratio }: the point to keep still across a zoom
  const { attach: attachToolbar, onKeyDown: onToolbarKeyDown, onFocus: onToolbarFocus } = useRovingToolbar([!!image]);
  const zoomInHint = useShortcutHint('app.zoomIn');
  const zoomOutHint = useShortcutHint('app.zoomOut');
  const zoomResetHint = useShortcutHint('app.zoomReset');

  useEffect(() => { views.set(documentId, view); }, [documentId, view]);

  // --- the bytes: read through the main process, shown as a blob: URL ------------------------------------------
  const load = useCallback(async () => {
    try {
      const file = await readFsImage(documentId);
      const url = URL.createObjectURL(new Blob([file.bytes], { type: file.type }));
      versionRef.current = file.version;
      setFailure(null);
      setImage((previous) => { if (previous) URL.revokeObjectURL(previous.url); return { url, format: file.format, size: file.size, version: file.version }; });
    } catch (error) {
      versionRef.current = null;
      setImage((previous) => { if (previous) URL.revokeObjectURL(previous.url); return null; });
      setNatural(null);
      setFailure(error?.message || 'The image could not be read.');
    }
  }, [documentId]);
  const urlRef = useRef(null);
  useEffect(() => { urlRef.current = image?.url || null; }, [image]);
  useEffect(() => {
    queueMicrotask(load);   // (the read is asynchronous: its answer sets the state)
    return () => { if (urlRef.current) { URL.revokeObjectURL(urlRef.current); urlRef.current = null; } };
  }, [load]);
  // another app changed the file: the picture is read again (the view stays as it is)
  useEffect(() => onFsChanged(async () => {
    const disk = await diskVersionOf(documentId);
    if (disk !== null && disk !== versionRef.current) load();
  }), [documentId, load]);

  // --- the pane's size (the fit follows it) ----------------------------------------------------------------------
  useLayoutEffect(() => {
    const el = viewportRef.current;
    if (!el) return undefined;
    const measure = () => setPane((prev) => (prev.width === el.clientWidth && prev.height === el.clientHeight ? prev : { width: el.clientWidth, height: el.clientHeight }));
    measure();
    if (typeof ResizeObserver !== 'function') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [image]);

  // --- the geometry ----------------------------------------------------------------------------------------------
  const turned = view.rotation % 180 !== 0;
  const width = natural ? (turned ? natural.height : natural.width) : 0;    // the picture's size as it is turned
  const height = natural ? (turned ? natural.width : natural.height) : 0;
  const fitScale = width && height && pane.width && pane.height
    ? clampScale(Math.min(1, (pane.width - FIT_PADDING) / width, (pane.height - FIT_PADDING) / height))
    : 1;
  const scale = view.mode === 'fit' ? fitScale : view.scale;
  const boxWidth = Math.max(1, Math.round(width * scale));
  const boxHeight = Math.max(1, Math.round(height * scale));
  const pannable = boxWidth > pane.width || boxHeight > pane.height;
  const percent = Math.round(scale * 100);

  // --- zooming ---------------------------------------------------------------------------------------------------
  const scaleRef = useRef(scale);
  useLayoutEffect(() => { scaleRef.current = scale; }, [scale]);
  /** Zoom to `next`, keeping the point at (x, y) of the pane (its centre by default) where it is. */
  const zoomTo = useCallback((next, point = null) => {
    const el = viewportRef.current;
    const target = clampScale(next);
    if (el) anchorRef.current = { x: point ? point.x : el.clientWidth / 2, y: point ? point.y : el.clientHeight / 2, ratio: target / scaleRef.current };
    setView((prev) => ({ ...prev, mode: 'manual', scale: target }));
  }, []);
  const zoomIn = useCallback(() => zoomTo(scaleRef.current * ZOOM_STEP), [zoomTo]);
  const zoomOut = useCallback(() => zoomTo(scaleRef.current / ZOOM_STEP), [zoomTo]);
  const actualSize = useCallback(() => zoomTo(1), [zoomTo]);
  const fit = useCallback(() => { anchorRef.current = null; setView((prev) => ({ ...prev, mode: 'fit' })); }, []);
  const rotate = useCallback(() => { anchorRef.current = null; setView((prev) => ({ ...prev, rotation: (prev.rotation + 90) % 360 })); }, []);
  // after a zoom is laid out: scroll so that the anchored point has not moved
  useLayoutEffect(() => {
    const el = viewportRef.current;
    const anchor = anchorRef.current;
    anchorRef.current = null;
    if (!el || !anchor) return;
    el.scrollLeft = (el.scrollLeft + anchor.x) * anchor.ratio - anchor.x;
    el.scrollTop = (el.scrollTop + anchor.y) * anchor.ratio - anchor.y;
  }, [scale]);

  // pinch and Cmd / Ctrl + wheel zoom about the pointer (a listener that may cancel the event: the page must not zoom)
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return undefined;
    const onWheel = (e) => {
      if (!(e.ctrlKey || e.metaKey)) return;   // (a plain wheel scrolls: the pan)
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const factor = Math.min(2, Math.max(0.5, Math.exp(-e.deltaY * 0.01)));
      zoomTo(scaleRef.current * factor, { x: e.clientX - rect.left, y: e.clientY - rect.top });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [zoomTo, image]);

  // View > Zoom In / Zoom Out / Actual Size (and their shortcuts) act on the image while this pane is the active one
  useEffect(() => {
    const api = typeof window !== 'undefined' ? window.electronAPI?.imageViewer : null;
    if (!api || !active || !image) return undefined;
    api.setActive(true);
    const off = api.onZoom((direction) => { if (direction === 'in') zoomIn(); else if (direction === 'out') zoomOut(); else actualSize(); });
    return () => { off?.(); api.setActive(false); };
  }, [active, image, zoomIn, zoomOut, actualSize]);

  // the keys of a focused viewer: + / - / 0 (no modifier needed), and the arrows scroll (the browser's own)
  const onViewportKeyDown = (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === '+' || e.key === '=') { e.preventDefault(); zoomIn(); } else if (e.key === '-' || e.key === '_') { e.preventDefault(); zoomOut(); } else if (e.key === '0') { e.preventDefault(); actualSize(); }
  };

  // --- drag to pan -----------------------------------------------------------------------------------------------
  const dragRef = useRef(null);
  const onPointerDown = (e) => {
    const el = viewportRef.current;
    if (e.button !== 0 || !el || !pannable) return;
    dragRef.current = { x: e.clientX, y: e.clientY, left: el.scrollLeft, top: el.scrollTop };
    try { el.setPointerCapture(e.pointerId); } catch { /* a pointer that cannot be captured still pans while it is over the pane */ }
    setPanning(true);
  };
  const onPointerMove = (e) => {
    const el = viewportRef.current;
    const drag = dragRef.current;
    if (!el || !drag) return;
    el.scrollLeft = drag.left - (e.clientX - drag.x);
    el.scrollTop = drag.top - (e.clientY - drag.y);
  };
  const endDrag = (e) => {
    if (!dragRef.current) return;
    dragRef.current = null;
    try { viewportRef.current?.releasePointerCapture(e.pointerId); } catch { /* not captured */ }
    setPanning(false);
  };

  // --- what the status bar says ----------------------------------------------------------------------------------
  useEffect(() => {
    if (!onInfo) return undefined;
    onInfo(image ? { width: natural?.width || 0, height: natural?.height || 0, size: image.size, format: image.format } : null);
    return undefined;
  }, [image, natural, onInfo]);
  useEffect(() => () => { onInfo?.(null); }, [onInfo]);

  const onImageLoad = (e) => {
    const img = e.currentTarget;
    // (an SVG without a size of its own reports none: the browser's default box)
    setNatural({ width: img.naturalWidth || 300, height: img.naturalHeight || 150 });
  };

  return (
    <div className="flex flex-col h-full bg-os-card" data-testid="image-viewer" data-image-format={image?.format || ''}>
      <div
        ref={attachToolbar}
        onKeyDown={onToolbarKeyDown}
        onFocus={onToolbarFocus}
        role="toolbar"
        aria-label="Image toolbar"
        data-testid="image-toolbar"
        className="sc-editor-toolbar border-b border-os-border p-2 flex items-center gap-1 flex-wrap shrink-0 max-md:flex-nowrap max-md:overflow-x-auto"
      >
        <ToolbarButton Icon={ZoomOut} title={`Zoom out${zoomOutHint}`} onClick={zoomOut} disabled={!natural || scale <= MIN_SCALE} testId="image-zoom-out" />
        <output className="text-sm leading-none tabular-nums min-w-[3.5rem] text-center text-os-text-primary" aria-live="polite" aria-label="Zoom" data-testid="image-zoom-level">
          {natural ? `${percent}%` : '–'}
        </output>
        <ToolbarButton Icon={ZoomIn} title={`Zoom in${zoomInHint}`} onClick={zoomIn} disabled={!natural || scale >= MAX_SCALE} testId="image-zoom-in" />
        <ToolbarSeparator />
        <ToolbarButton Icon={Scan} title="Fit to window" onClick={fit} disabled={!natural} pressed={view.mode === 'fit'} testId="image-fit" />
        <ToolbarButton Icon={Ratio} title={`Actual size (100%)${zoomResetHint}`} onClick={actualSize} disabled={!natural} testId="image-actual-size" />
        <ToolbarSeparator />
        <ToolbarButton Icon={RotateCw} title="Rotate right" onClick={rotate} disabled={!natural} testId="image-rotate" />
        <ToolbarButton Icon={Grid2x2} title="Checkerboard behind transparency" onClick={() => setChecker(!checker)} pressed={!!checker} testId="image-checkerboard" />
      </div>

      {fileConflict && (
        <NoticeBanner tone="warning" testId="document-file-conflict" role="alert" title={fileConflict.trashed ? 'Moved to the trash:' : 'Deleted outside Jacarium:'}>
          <span>this image is no longer in the folder. The tab is kept until you close it.</span>
          <NoticeBannerAction onClick={() => onResolveFileConflict && onResolveFileConflict('theirs')} testId="file-conflict-reload-theirs">Close the tab</NoticeBannerAction>
        </NoticeBanner>
      )}

      <div
        ref={viewportRef}
        tabIndex={0}
        role="group"
        aria-label={`Image: ${name}`}
        data-testid="image-viewport"
        data-pannable={pannable ? 'true' : 'false'}
        onKeyDown={onViewportKeyDown}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        className={`sc-image-viewport flex-1 min-h-0 overflow-auto bg-os-card-secondary flex focus:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-os-blue/40 ${pannable ? (panning ? 'cursor-grabbing select-none' : 'cursor-grab') : ''}`}
      >
        {failure ? (
          <EmptyState className="m-auto" icon={ImageOff} title="This image cannot be shown" description={failure} testId="image-error" />
        ) : !image ? (
          <div className="m-auto text-os-text-muted" data-testid="image-loading" role="status" aria-label="Loading the image"><Loader2 size={20} className="animate-spin" aria-hidden="true" /></div>
        ) : (
          // (margin: auto centres the picture while it is smaller than the pane and lets it scroll from its edge when larger)
          <div className={`relative m-auto shrink-0 overflow-hidden ${checker ? 'sc-image-checker' : ''}`} style={{ width: `${boxWidth}px`, height: `${boxHeight}px`, visibility: natural ? 'visible' : 'hidden' }} data-testid="image-frame">
            <img
              src={image.url}
              alt={name}
              draggable={false}
              onLoad={onImageLoad}
              onError={() => { setNatural(null); setFailure('The file is not an image this viewer can show, or it is damaged.'); }}
              data-testid="image-view"
              className="absolute left-1/2 top-1/2 max-w-none select-none"
              style={{
                width: `${Math.max(1, Math.round((natural?.width || 0) * scale))}px`,
                height: `${Math.max(1, Math.round((natural?.height || 0) * scale))}px`,
                transform: `translate(-50%, -50%) rotate(${view.rotation}deg)`,
              }}
            />
          </div>
        )}
      </div>
    </div>
  );
}
