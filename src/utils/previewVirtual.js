/**
 * The Markdown preview of a long document, holding only the blocks near the view.
 *
 * A long preview used to hold every block of the document: 134,000 elements for 91,000 lines, 1.3 million for
 * 900,000 - built, sanitised and laid out before anything showed (opening took 4 s and 12-15 s), and kept in
 * memory for as long as the preview was open. Here the preview is a column of PAGES, about PAGE_BLOCKS
 * consecutive blocks each (the same div.md-chunk the grouping of src/utils/previewChunks.js makes):
 *
 *   - a page near the view is FILLED: it holds its blocks' nodes, put there and kept up to date by
 *     src/utils/previewPatch.js exactly as in a short preview (same nodes for a block that did not change, the
 *     mermaid rules) - and only then are its blocks parsed and sanitised at all (the renderer's blocks are lazy:
 *     interactiveMarkdown.js createPreviewRenderer, `lazyFrom`);
 *   - every other page is PENDING: an empty div as tall as the page was when it was last filled, or as tall as
 *     its source lines are expected to be (the average height per line of the pages measured so far). It carries
 *     the source line of its first block in data-source-line, as a block does - so everything that maps a line
 *     to a place in the preview and back (src/utils/previewPlace.js: the reader's place, the side preview
 *     following its editor) goes through a pending page as through one long block, lands near the place, the
 *     pages there are filled as the view arrives, and the next frame's answer is the place (settleScroll).
 *
 * Pages are filled on scroll (the view and a buffer around it) before the frame is painted, and the farthest
 * are emptied again beyond MAX_FILLED - except a page with a drawn diagram or a field in it, which keeps its
 * nodes. A page above the view that changes height when filled moves the scroll offset by the difference: what
 * the reader looks at stays where it is.
 *
 * The text size changes (a reading aid, the zoom) or the pane gets another width: every filled page changes height
 * together. The pending pages - measured or guessed at the old size - are scaled by the same ratio, and the view
 * is put back on the line it showed: the scrollbar and the line <-> offset mapping stay right.
 *
 * A browser lays out nothing taller than about 33.5 million pixels (Chromium and WebKit; Firefox half of that):
 * a preview whose pages' expected heights add up to more - a document of a million lines and up - simply ended
 * there, its last part out of reach and the scroll sync wrong beyond it. So when the expected heights of the
 * PENDING pages would take the preview past MAX_SCROLL_PX they are shown scaled down, all by the same factor
 * (filled pages are as tall as they are). Nothing else changes: a place inside a pending page is still found by
 * its share of the page's lines, the page is filled as the view arrives, and the offset is corrected by what it
 * grew - only the scrollbar's thumb moves a little faster through what is not loaded.
 *
 * An update of the document (updateVirtualPreview with the renderer's new blocks) touches the pages the change
 * is in: the blocks before and after it are the same objects as before, so their pages stay as they are - a
 * filled page among them only has its source lines brought up to date when lines were added or removed above.
 */
import { performanceSettings } from './performanceSettings.js';
import { patchPreviewBlocks, forgetPreviewBlocks } from './previewPatch.js';
import { CHUNK_CLASS } from './previewChunks.js';
import { previewLineAtOffset, previewOffsetForLine } from './previewPlace.js';

/** A document rendered into at least this many blocks gets the virtual preview (about 12,000 lines of mixed markdown); a shorter one keeps its whole DOM, as it always had. */
export const VIRTUAL_MIN_BLOCKS = 3000;
/** Blocks per page. */
export const PAGE_BLOCKS = 100;
/** Filled pages kept at most (pages with a diagram or a field in them are kept beyond it). */
export const MAX_FILLED = 24;
export const PAGE_CLASS = 'md-page';
export const PENDING_CLASS = 'md-page-pending';
export const VIRTUAL_CLASS = 'md-virtual';
const SOURCE_LINE = 'data-source-line';
export const BUFFER_VIEWS = 1.5;  // filled above and below the view, in view heights
const DEFAULT_LINE_PX = 24;       // a source line's height before anything was measured
/** The preview is never laid out taller than this (see above: under every engine's limit). */
export const MAX_SCROLL_PX = 15000000;
const KEEP = '.mermaid-diagram, textarea, .interactive-input';

const states = new WeakMap();   // container -> { container, pages, blocks, lines, measuredPx, measuredLines, onScroll, observer }

const firstLine = (list) => {
  for (const b of list) {
    if (b.line != null) return b.line;
    if (b.children) { const inner = firstLine(b.children); if (inner != null) return inner; }
  }
  return null;
};
const sameList = (a, b) => { if (a.length !== b.length) return false; for (let i = 0; i < a.length; i++) if (!same(a[i], b[i])) return false; return true; };
// the same block as before: the same object (the renderer keeps one per block), or - for what it makes anew on
// every render, a wrapper and the text between blocks - the same key over the same blocks
function same(a, b) {
  if (a === b) return true;
  if (a.children || b.children) return !!a.children && !!b.children && a.key === b.key && sameList(a.children, b.children);
  return a.line == null && b.line == null && a.key === b.key;
}

const linePx = (state) => (state.measuredLines > 0 ? Math.max(4, state.measuredPx / state.measuredLines) : DEFAULT_LINE_PX);
const estimate = (state, page) => Math.max(8, Math.round(Math.max(1, page.lines) * linePx(state)));

function makePage(state, blocks) {
  const el = state.container.ownerDocument.createElement('div');
  el.className = `${CHUNK_CLASS} ${PAGE_CLASS}`;
  const page = { el, blocks, filled: false, line: 1, lines: 1, height: null, guess: null, guessLines: 0, shownLine: null, shownHeight: null };
  state.byEl.set(el, page);
  return page;
}
// a pending page shows its line and its height (set only when they changed)
function showPending(state, page) {
  // (a guess stands until the page's share of lines changes: the pages do not all move every time one is measured)
  if (page.height == null && (page.guess == null || page.guessLines !== page.lines)) { page.guess = estimate(state, page); page.guessLines = page.lines; }
  const height = Math.max(2, Math.round((page.height != null ? page.height : page.guess) * state.scale));
  if (page.shownLine !== page.line) { page.el.setAttribute(SOURCE_LINE, String(page.line)); page.shownLine = page.line; }
  if (page.shownHeight !== height) { page.el.style.height = `${height}px`; page.shownHeight = height; }
}
function setPending(state, page) {
  page.filled = false;
  page.shownLine = null;
  page.shownHeight = null;
  page.el.classList.add(PENDING_CLASS);
  showPending(state, page);
}

// where the pages' lines are, from the blocks they hold (after the pages changed)
function place(state) {
  const { pages } = state;
  let line = 1;
  for (const page of pages) { const first = firstLine(page.blocks); if (first != null) line = first; page.nextLine = line; }
  for (let i = 0; i < pages.length; i++) {
    const page = pages[i];
    const next = i + 1 < pages.length ? pages[i + 1].nextLine : Math.max(page.nextLine + 1, (state.lines || page.nextLine) + 1);
    const lines = Math.max(1, next - page.nextLine);
    const moved = page.line !== page.nextLine;
    page.line = page.nextLine;
    page.lines = lines;
    if (!page.filled) showPending(state, page);
    else if (moved) patchPreviewBlocks(page.el, page.blocks);   // the blocks' own source lines, brought up to date
  }
  rescale(state);
}

const topOf = (state, el, box) => el.getBoundingClientRect().top - box.top + state.container.scrollTop;

function fill(state, page) {
  const { container } = state;
  const el = page.el;
  const above = el.getBoundingClientRect().top < container.getBoundingClientRect().top;
  const before = above ? el.offsetHeight : 0;
  el.classList.remove(PENDING_CLASS);
  el.removeAttribute(SOURCE_LINE);
  el.style.height = '';
  forgetPreviewBlocks(el);
  patchPreviewBlocks(el, page.blocks);
  page.filled = true;
  page.shownLine = null;
  page.shownHeight = null;
  const after = el.offsetHeight;
  if (after > 0) {
    if (page.height == null) { state.measuredPx += after; state.measuredLines += page.lines; }
    page.height = after;
  }
  // a page above the view's top edge: what the reader looks at stays where it is
  if (above && after !== before) container.scrollTop += after - before;
  if (state.pageObserver) state.pageObserver.observe(el);
}

function empty(state, page) {
  const { container } = state;
  if (state.pageObserver) state.pageObserver.unobserve(page.el);
  const above = page.el.getBoundingClientRect().top < container.getBoundingClientRect().top;
  const height = page.el.offsetHeight;
  if (height > 0) page.height = height;
  page.el.textContent = '';
  forgetPreviewBlocks(page.el);
  setPending(state, page);
  // (pending, it may be shown shorter than it was - the heights are scaled in a very long preview: a page above
  // the view takes the difference off the offset, so what the reader looks at stays where it is)
  if (above && state.scale !== 1) { const now = page.el.offsetHeight; if (now !== height) container.scrollTop += now - height; }
}

// The factor the pending pages' heights are shown by: 1, or what keeps the whole preview within MAX_SCROLL_PX.
// Brought up to date when the pages change; applied to every pending page when it moved by more than a little.
function rescale(state) {
  let filled = 0;
  let pending = 0;
  for (const page of state.pages) {
    if (page.filled) { filled += page.height || 0; continue; }
    if (page.height == null && (page.guess == null || page.guessLines !== page.lines)) { page.guess = estimate(state, page); page.guessLines = page.lines; }
    pending += page.height != null ? page.height : page.guess;
  }
  const room = Math.max(MAX_SCROLL_PX / 10, MAX_SCROLL_PX - filled);
  const next = pending > room ? room / pending : 1;
  if (next === state.scale || (next !== 1 && state.scale !== 1 && Math.abs(next - state.scale) / state.scale < 0.02)) return;
  state.scale = next;
  for (const page of state.pages) if (!page.filled) showPending(state, page);
}

/** Fill the pages in and around the view; empty the farthest beyond MAX_FILLED. */
function fillVisible(state) {
  const { container, pages } = state;
  if (!pages.length || !container.isConnected) return;
  const view = container.clientHeight;
  // (Settings > Performance: how far beyond the view is filled, how many pages are kept - MAX_FILLED and
  // BUFFER_VIEWS are the defaults)
  const { maxFilledPages: maxFilled, bufferViews } = performanceSettings();
  for (let pass = 0; pass < 4; pass++) {
    const box = container.getBoundingClientRect();
    const from = container.scrollTop - bufferViews * view;
    const to = container.scrollTop + view + bufferViews * view;
    // the last page starting at or above `from`
    let lo = 0, hi = pages.length - 1, first = 0;
    while (lo <= hi) { const mid = (lo + hi) >> 1; if (topOf(state, pages[mid].el, box) <= from) { first = mid; lo = mid + 1; } else hi = mid - 1; }
    let filledNow = 0;
    for (let i = first; i < pages.length && filledNow < maxFilled; i++) {
      const page = pages[i];
      if (i > first && topOf(state, page.el, container.getBoundingClientRect()) > to) break;
      if (!page.filled) { fill(state, page); filledNow += 1; }
    }
    if (!filledNow) break;
  }
  // the farthest filled pages go, beyond the limit
  let filled = 0;
  for (const page of pages) if (page.filled) filled += 1;
  if (filled <= maxFilled) return;
  const box = container.getBoundingClientRect();
  const middle = container.scrollTop + view / 2;
  const far = [];
  pages.forEach((page) => {
    if (!page.filled) return;
    const top = topOf(state, page.el, box);
    const distance = Math.max(0, top - middle, middle - (top + page.el.offsetHeight));
    if (distance > (bufferViews + 0.5) * view) far.push({ page, distance });
  });
  far.sort((a, b) => b.distance - a.distance);
  const active = container.ownerDocument.activeElement;
  // (a selection being dragged through the document: the pages its two ends are in keep their nodes)
  const selection = typeof container.ownerDocument.getSelection === 'function' ? container.ownerDocument.getSelection() : null;
  const ends = selection && selection.rangeCount && !selection.isCollapsed ? [selection.anchorNode, selection.focusNode] : [];
  for (const { page } of far) {
    if (filled <= maxFilled) break;
    if (page.el.querySelector(KEEP) || (active && page.el.contains(active)) || ends.some((node) => node && page.el.contains(node))) continue;
    empty(state, page);
    filled -= 1;
  }
}

function build(state, blocks) {
  const { container } = state;
  container.textContent = '';
  forgetPreviewBlocks(container);
  container.classList.add(VIRTUAL_CLASS);
  state.pages = [];
  const fragment = container.ownerDocument.createDocumentFragment();
  const size = performanceSettings().pageBlocks;   // (Settings > Performance; PAGE_BLOCKS is the default)
  for (let i = 0; i < blocks.length || i === 0; i += size) {
    const page = makePage(state, blocks.slice(i, i + size));
    state.pages.push(page);
    fragment.appendChild(page.el);
  }
  for (const page of state.pages) page.el.classList.add(PENDING_CLASS);
  container.appendChild(fragment);
}

function change(state, blocks) {
  const old = state.blocks;
  const { pages } = state;
  const most = Math.min(old.length, blocks.length);
  let head = 0;
  while (head < most && same(old[head], blocks[head])) head += 1;
  if (head === old.length && head === blocks.length) return;
  let tail = 0;
  while (tail < most - head && same(old[old.length - 1 - tail], blocks[blocks.length - 1 - tail])) tail += 1;
  // the pages the changed stretch [head, old.length - tail) is in (an insertion: the page it goes into)
  const lastChanged = Math.max(head, old.length - tail - 1);
  let p0 = pages.length - 1, p1 = pages.length - 1, start0 = 0, start1 = 0;
  for (let i = 0, start = 0, found = false; i < pages.length; i++) {
    const end = start + pages[i].blocks.length;
    if (!found && (head < end || i === pages.length - 1)) { p0 = i; start0 = start; found = true; }
    if (found && (lastChanged < end || i === pages.length - 1)) { p1 = i; start1 = start; break; }
    start = end;
  }
  // what those pages hold now: their blocks before the change, the new stretch, their blocks after it
  const after = Math.max(0, start1 + pages[p1].blocks.length - (old.length - tail));
  const merged = blocks.slice(start0, blocks.length - tail + after);
  const pieces = [];
  const size = performanceSettings().pageBlocks;
  if (merged.length <= 2 * size) pieces.push(merged);
  else for (let i = 0; i < merged.length; i += size) pieces.push(merged.slice(i, i + size));
  const kept = pages[p0];
  kept.blocks = pieces[0];
  kept.height = kept.filled ? kept.height : null;
  if (kept.filled) patchPreviewBlocks(kept.el, kept.blocks);
  else kept.shownHeight = null;
  for (let i = p0 + 1; i <= p1; i++) { if (state.pageObserver) state.pageObserver.unobserve(pages[i].el); pages[i].el.remove(); }
  const added = pieces.slice(1).map((piece) => makePage(state, piece));
  let before = kept.el.nextSibling;
  for (const page of added) { page.el.classList.add(PENDING_CLASS); state.container.insertBefore(page.el, before); before = page.el.nextSibling; }
  pages.splice(p0 + 1, p1 - p0, ...added);
}

/**
 * Bring `container` (the .markdown-preview element) to the renderer's lazy blocks, as a virtual preview.
 * @param {HTMLElement} container
 * @param {object[]} blocks   createPreviewRenderer().render(text, { html: false, lazyFrom }).blocks
 * @param {{ lines?: number }} [options]  the document's line count (the last page's share of lines)
 */
export function updateVirtualPreview(container, blocks, { lines = null } = {}) {
  if (!container) return;
  let state = states.get(container);
  const mine = state && state.pages.length && state.pages[0].el.parentNode === container && state.pages[state.pages.length - 1].el.parentNode === container;
  if (!state) {
    state = { container, pages: [], blocks: [], lines: null, measuredPx: 0, measuredLines: 0, onScroll: null, observer: null, pageObserver: null, byEl: new WeakMap(), topLine: null, frame: null, scale: 1 };
    state.onScroll = () => { fillVisible(state); state.topLine = previewLineAtOffset(container, container.scrollTop, state.lines); };
    if (typeof ResizeObserver === 'function') state.pageObserver = new ResizeObserver((entries) => resized(state, entries));
    container.addEventListener('scroll', state.onScroll, { passive: true });
    if (typeof ResizeObserver === 'function') { state.observer = new ResizeObserver(() => fillVisible(state)); state.observer.observe(container); }
    states.set(container, state);
  }
  state.lines = lines;
  if (!mine) build(state, blocks);
  else change(state, blocks);
  state.blocks = blocks;
  place(state);
  if (mine) {
    // An update: the pages in view hold their blocks already. Whether the change brought another page into the
    // view is looked at in the next frame, with the layout the browser does then anyway - asked for here it
    // would be a second layout inside every keystroke's update.
    if (state.frame == null && typeof requestAnimationFrame === 'function') {
      state.frame = requestAnimationFrame(() => { state.frame = null; if (states.get(container) !== state) return; fillVisible(state); state.topLine = previewLineAtOffset(container, container.scrollTop, state.lines); });
    }
    return;
  }
  fillVisible(state);
  // the first pages are measured: the others' heights are guessed again, once, from what a line turned out to take
  if (state.measuredLines > 0) { for (const page of state.pages) if (!page.filled) page.guess = null; state.scale = 1; rescale(state); for (const page of state.pages) if (!page.filled) showPending(state, page); }
  state.topLine = previewLineAtOffset(container, container.scrollTop, state.lines);
}

// Filled pages changed height. One page: its text changed. Most of them at once, by about the same ratio: the
// text size or the pane's width changed - the pending pages are scaled with them and the view keeps its line.
function resized(state, entries) {
  const { container, pages } = state;
  if (!container.isConnected) return;
  let filled = 0;
  for (const page of pages) if (page.filled) filled += 1;
  let changed = 0, was = 0, now = 0;
  for (const entry of entries) {
    const page = state.byEl.get(entry.target);
    if (!page || !page.filled) continue;
    const height = entry.target.offsetHeight;
    if (!(height > 0)) continue;
    if (page.height > 0 && Math.abs(height - page.height) > 1) { changed += 1; was += page.height; now += height; }
    page.height = height;
  }
  if (changed < 2 || changed < Math.ceil(filled * 0.6) || !(was > 0)) return;
  const ratio = now / was;
  if (Math.abs(ratio - 1) < 0.02) return;
  state.measuredPx *= ratio;
  for (const page of pages) {
    if (page.filled) continue;
    if (page.height != null) page.height = Math.max(8, Math.round(page.height * ratio));
    page.guess = null;
    showPending(state, page);
  }
  rescale(state);
  if (state.topLine != null) container.scrollTop = previewOffsetForLine(container, state.topLine, state.lines);
  fillVisible(state);
}

/** Is `container` a virtual preview now? */
export function isVirtualPreview(container) {
  return !!container && states.has(container);
}

/** Stop treating `container` as a virtual preview and empty it (the caller fills it another way). */
export function dropVirtualPreview(container) {
  const state = container && states.get(container);
  if (!state) return;
  container.removeEventListener('scroll', state.onScroll);
  if (state.observer) state.observer.disconnect();
  if (state.pageObserver) state.pageObserver.disconnect();
  if (state.frame != null && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(state.frame);
  for (const page of state.pages) forgetPreviewBlocks(page.el);
  states.delete(container);
  container.classList.remove(VIRTUAL_CLASS);
  container.textContent = '';
  forgetPreviewBlocks(container);
}

/** Fill the page holding source line `line` (a jump to a heading, a search): its blocks are then in the DOM. Returns the page's element (null: not a virtual preview). */
export function fillVirtualLine(container, line) {
  const state = container && states.get(container);
  if (!state || !state.pages.length) return null;
  const { pages } = state;
  let lo = 0, hi = pages.length - 1, at = 0;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (pages[mid].line <= line) { at = mid; lo = mid + 1; } else hi = mid - 1; }
  if (!pages[at].filled) fill(state, pages[at]);
  return pages[at].el;
}

/** What a virtual preview holds: { pages, filled, blocks } (null: not one). */
export function virtualPreviewStats(container) {
  const state = container && states.get(container);
  if (!state) return null;
  let filled = 0;
  for (const page of state.pages) if (page.filled) filled += 1;
  return { pages: state.pages.length, filled, blocks: state.blocks.length, scale: state.scale };
}

/** Fill every page (a test; a document about to be read whole). */
export function fillAllVirtualPages(container) {
  const state = container && states.get(container);
  if (!state) return;
  for (const page of state.pages) if (!page.filled) fill(state, page);
}

/** The pages of a virtual preview, in order: [{ el, blocks, filled }] (null: not one) - what a copy of a selection across pages is built from (src/utils/previewCopy.js). */
export function virtualPreviewPages(container) {
  const state = container && states.get(container);
  return state ? state.pages : null;
}
