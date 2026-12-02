/**
 * The reader's place in the Markdown preview: the preview's top-level
 * blocks carry `data-source-line` (src/utils/interactiveMarkdown.js
 * renderWithSourceLines, the preview path only), so DocumentEditor can
 * scroll the preview to the line that was at the top of the editor and the
 * editor to the block at the top of the preview. Binary searches: the
 * blocks are in document order, their lines and positions ascend, and a
 * huge preview has a hundred thousand of them.
 */

/**
 * The preview's block for a source line: the element whose data-source-line
 * is the greatest one not above `line` (the nearest preceding block), the
 * first block when every block is below the line, null without blocks.
 */
export function previewBlockForLine(container, line) {
  const blocks = container.querySelectorAll('[data-source-line]');
  if (!blocks.length) return null;
  let lo = 0, hi = blocks.length - 1, best = null;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const n = Number(blocks[mid].getAttribute('data-source-line'));
    if (n <= line) { best = blocks[mid]; lo = mid + 1; } else hi = mid - 1;
  }
  return best || blocks[0];
}

/**
 * The source line of the preview's top visible block (the first block whose
 * bottom is below the scroller's top edge), or null without blocks.
 */
export function previewTopVisibleLine(container) {
  const blocks = container.querySelectorAll('[data-source-line]');
  if (!blocks.length) return null;
  const top = container.getBoundingClientRect().top;
  let lo = 0, hi = blocks.length - 1, first = blocks.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (blocks[mid].getBoundingClientRect().bottom > top + 1) { first = mid; hi = mid - 1; } else lo = mid + 1;
  }
  return Number(blocks[first].getAttribute('data-source-line')) || null;
}

/** Scroll `container` so that `block` sits at its top edge. */
export function scrollPreviewToBlock(container, block) {
  container.scrollTop = Math.max(0, block.getBoundingClientRect().top - container.getBoundingClientRect().top + container.scrollTop);
}

/* ---- continuous mapping: a source line (with a fraction) <-> an offset in the preview ----
 *
 * The blocks give fixed points: block i starts at source line L(i) and at offset T(i) in the preview. Between
 * two fixed points the mapping is linear: half way through a block's lines is half way down the block. So a
 * view that follows another (the side preview following its editor) moves continuously through a long block -
 * a 200-line listing, a long table - instead of standing still until the next block's first line arrives, and
 * a place inside a long block is kept across Editor <-> Preview. Only the two blocks around the position are
 * measured (a binary search over the blocks' lines or tops), whatever the document's length.
 */

const lineOf = (el) => Number(el.getAttribute('data-source-line')) || 1;
const offsetOf = (container, el, box) => el.getBoundingClientRect().top - box.top + container.scrollTop;

// the two fixed points around block index `at` (-1: before the first block), or null past the last one
function span(container, blocks, at, box, totalLines) {
  const fromLine = at === -1 ? 1 : lineOf(blocks[at]);
  const fromTop = at === -1 ? 0 : offsetOf(container, blocks[at], box);
  if (at + 1 < blocks.length) return { fromLine, fromTop, toLine: lineOf(blocks[at + 1]), toTop: offsetOf(container, blocks[at + 1], box) };
  if (totalLines != null && totalLines + 1 > fromLine) return { fromLine, fromTop, toLine: totalLines + 1, toTop: container.scrollHeight };
  return { fromLine, fromTop, toLine: fromLine, toTop: fromTop };
}

/**
 * The preview offset (a scrollTop) of source line `line` (1-based, may carry a fraction: 12.5 is half way down
 * line 12). `totalLines`: the document's line count, for a position inside the last block (without it the last
 * block's start is the answer there).
 */
export function previewOffsetForLine(container, line, totalLines = null) {
  const blocks = container.querySelectorAll('[data-source-line]');
  if (!blocks.length || !(line > 1)) return 0;
  let lo = 0, hi = blocks.length - 1, at = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lineOf(blocks[mid]) <= line) { at = mid; lo = mid + 1; } else hi = mid - 1;
  }
  const s = span(container, blocks, at, container.getBoundingClientRect(), totalLines);
  const fraction = s.toLine > s.fromLine ? Math.min(1, Math.max(0, (line - s.fromLine) / (s.toLine - s.fromLine))) : 0;
  const end = Math.max(0, container.scrollHeight - container.clientHeight);
  return Math.min(end, Math.max(0, s.fromTop + fraction * (s.toTop - s.fromTop)));
}

/**
 * The source line (with its fraction) shown at `offset` of the preview (default: its top edge now): the inverse
 * of previewOffsetForLine. null without blocks.
 */
export function previewLineAtOffset(container, offset = container.scrollTop, totalLines = null) {
  const blocks = container.querySelectorAll('[data-source-line]');
  if (!blocks.length) return null;
  const box = container.getBoundingClientRect();
  // The last block starting at or above the offset. A big preview's blocks are inside chunks the browser lays
  // out only near the viewport (previewChunks.js): the boxes of blocks in a chunk it is skipping say nothing, so
  // the search goes by what IS laid out - first the container's own children (the chunks, or the blocks of a
  // short preview), then the blocks of the one chunk the offset is in.
  const lastAtOrAbove = (list) => {
    let lo = 0, hi = list.length - 1, found = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (offsetOf(container, list[mid], box) <= offset + 0.5) { found = mid; lo = mid + 1; } else hi = mid - 1;
    }
    return found;
  };
  const top = container.children;
  const outer = lastAtOrAbove(top);
  let block = null;
  if (outer !== -1) {
    const el = top[outer];
    if (el.hasAttribute('data-source-line')) block = el;
    else {
      const inner = el.querySelectorAll('[data-source-line]');
      const i = lastAtOrAbove(inner);
      // above the chunk's first block: the block before the chunk
      block = i !== -1 ? inner[i] : null;
      if (!block) for (let k = outer - 1; k >= 0 && !block; k--) { const prev = top[k].hasAttribute('data-source-line') ? [top[k]] : top[k].querySelectorAll('[data-source-line]'); if (prev.length) block = prev[prev.length - 1]; }
    }
  }
  const at = block ? Array.prototype.indexOf.call(blocks, block) : -1;
  const s = span(container, blocks, at, box, totalLines);
  const fraction = s.toTop > s.fromTop ? Math.min(1, Math.max(0, (offset - s.fromTop) / (s.toTop - s.fromTop))) : 0;
  return s.fromLine + fraction * (s.toLine - s.fromLine);
}

/**
 * Put `container` at the offset `goalOf()` answers - and keep it there until the layout has settled. A big
 * preview is laid out only near the viewport (src/utils/previewChunks.js: content-visibility), so the offsets
 * of far blocks are estimates until the view gets there: the first answer lands near the place, the blocks
 * around it become real, and the next frame's answer is the place. Re-asked each frame until it stops moving
 * (twice in a row within a pixel) or `maxFrames` have passed. Returns a function that stops it.
 */
export function settleScroll(container, goalOf, { maxFrames = 12 } = {}) {
  let frame = null;
  let steady = 0;
  let frames = 0;
  const step = () => {
    frame = null;
    if (!container.isConnected) return;
    const goal = goalOf();
    if (goal == null) return;
    if (Math.abs(goal - container.scrollTop) > 1) { container.scrollTop = goal; steady = 0; } else steady += 1;
    frames += 1;
    if (steady < 2 && frames < maxFrames) frame = requestAnimationFrame(step);
  };
  step();
  return () => { if (frame !== null) cancelAnimationFrame(frame); frame = null; };
}
