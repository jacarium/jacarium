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
