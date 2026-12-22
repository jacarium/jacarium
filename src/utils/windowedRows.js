/**
 * Windowing for a long list of rows of known heights (the FILES tree: a folder of tens of thousands of files):
 * only the rows in view, and a few around them, are rendered; the rest is two spacers of the right height, so the
 * scrollbar and every row's position are exactly what they would be with all rows in the page.
 *
 *   const offsets = rowOffsets(rows.length, (i) => heightOfRow(i));   // offsets[i] = where row i starts
 *   const { start, end } = visibleRange(offsets, scrollTop, viewportHeight, 12);
 *   <div style={{ height: offsets[start] }} />  rows.slice(start, end)  <div style={{ height: total - offsets[end] }} />
 *
 * Heights may differ by kind (a folder's header, a file's row) but are known without rendering the row.
 */

/** Where each row starts: a Float64Array of count + 1 entries (the last is the total height). */
export function rowOffsets(count, heightOf) {
  const offsets = new Float64Array(count + 1);
  for (let i = 0; i < count; i++) offsets[i + 1] = offsets[i] + heightOf(i);
  return offsets;
}

/** The index of the row that contains `y` (clamped to the list). */
export function rowAt(offsets, y) {
  const count = offsets.length - 1;
  if (count <= 0) return 0;
  let lo = 0; let hi = count - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (offsets[mid] <= y) lo = mid; else hi = mid - 1;
  }
  return lo;
}

/** The rows to render: [start, end) - those between scrollTop and scrollTop + viewport, plus `buffer` rows each way. */
export function visibleRange(offsets, scrollTop, viewport, buffer = 10) {
  const count = offsets.length - 1;
  if (count <= 0) return { start: 0, end: 0 };
  const first = rowAt(offsets, Math.max(0, scrollTop));
  const last = rowAt(offsets, Math.max(0, scrollTop + Math.max(0, viewport)));
  return { start: Math.max(0, first - buffer), end: Math.min(count, last + 1 + buffer) };
}

/** The scrollTop that brings row `index` into a viewport (unchanged when it is already fully in view). */
export function scrollTopToReveal(offsets, index, scrollTop, viewport) {
  if (index < 0 || index >= offsets.length - 1) return scrollTop;
  const top = offsets[index]; const bottom = offsets[index + 1];
  if (top < scrollTop) return top;
  if (bottom > scrollTop + viewport) return Math.max(0, bottom - viewport);
  return scrollTop;
}

// --- more rows than an element can be high ---------------------------------------------------------------------
// A browser has a largest height an element can have (Chrome and WebKit about 33.5 million px, Firefox about 17.9
// million): past it the element is cut, and the rows after that cannot be scrolled to - 2,000,000 rows of a Sheet
// at 28 px are 56 million. Above a safe cap the SCROLL SPACE is therefore scaled: the scrolled element is `height`
// high (the cap), and its scroll position stands for a position in the full ("virtual") height in proportion -
// the top is the top, the end is the end. What is drawn is placed by its virtual position less `shift` (the
// virtual position of the view's top less the scroll position), so near the view everything is exactly where its
// offsets say, pixel for pixel; only how far a scroll of one pixel goes is larger. Under the cap nothing is
// scaled: the virtual position IS the scroll position.

/** A height every browser can scroll (under Firefox's limit). */
export const SAFE_SCROLL_HEIGHT = 15000000;
let measuredCap = 0;
/**
 * The height the scroll space may have here: four fifths of the largest height this browser gives an element
 * (measured once, with an element that is never shown), never under SAFE_SCROLL_HEIGHT's worth of what it can do
 * and never over 30 million; SAFE_SCROLL_HEIGHT where it cannot be measured.
 */
export function scrollHeightCap(doc = typeof document !== 'undefined' ? document : null) {
  // (a live test's own cap - a small one makes a sheet of a few thousand rows scale)
  if (typeof window !== 'undefined' && Number(window.__JACARIUM_SCROLL_CAP__) > 0) return Number(window.__JACARIUM_SCROLL_CAP__);
  if (measuredCap) return measuredCap;
  let most = 0;
  try {
    if (doc && doc.body) {
      const probe = doc.createElement('div');
      probe.style.cssText = 'position:absolute;visibility:hidden;pointer-events:none;width:1px;top:0;left:0;height:40000000px';
      const box = doc.createElement('div');
      box.style.cssText = 'position:absolute;visibility:hidden;pointer-events:none;width:1px;height:1px;top:0;left:0;overflow:hidden';
      box.appendChild(probe); doc.body.appendChild(box);
      most = probe.getBoundingClientRect().height || 0;
      box.remove();
    }
  } catch { most = 0; }
  measuredCap = most >= 1000000 ? Math.min(30000000, Math.floor(most * 0.8)) : SAFE_SCROLL_HEIGHT;
  return measuredCap;
}
/** (tests) another cap than the browser's: a small one makes a short list scale. 0: measured again. */
export function setScrollHeightCapForTests(cap) { measuredCap = cap > 0 ? cap : 0; }

/**
 * The scroll space of `total` px of content in a viewport of `viewport` px, under `cap`:
 *
 *   height        how high the scrolled content is made (total, or the cap)
 *   scaled        whether it is scaled at all
 *   toVirtual(p)  the virtual position of the view's top for the scroll position p
 *   toPhysical(v) the scroll position for a virtual position (not rounded: the caller rounds, and keeps the
 *                 virtual position it asked for - see pinned())
 *
 * The ends meet exactly: toVirtual(0) is 0 and the largest scroll position is the largest virtual one.
 */
export function scrollScale(total, viewport, cap = SAFE_SCROLL_HEIGHT) {
  const view = Math.max(0, viewport);
  if (!(total > cap) || cap <= view) return { height: total, scaled: false, toVirtual: (p) => p, toPhysical: (v) => v };
  const maxP = cap - view; const maxV = total - view;
  return {
    height: cap,
    scaled: true,
    toVirtual: (p) => (p <= 0 ? 0 : p >= maxP ? maxV : (p * maxV) / maxP),
    toPhysical: (v) => (v <= 0 ? 0 : v >= maxV ? maxP : (v * maxP) / maxV),
  };
}

/**
 * A scroll position that was SET to show an exact virtual position: `pin` is { p, v } - the scroll position
 * written and the virtual position meant. While the element is still there (within a pixel), the virtual
 * position is the one meant - not the one the proportion gives back, which a whole pixel of scroll rounds by up
 * to half the scale. Answers the virtual position for the scroll position `p`.
 */
export function pinned(scale, pin, p) {
  if (!scale.scaled) return p;
  return pin && Math.abs(p - pin.p) < 1 ? pin.v : scale.toVirtual(p);
}
