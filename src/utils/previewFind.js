/**
 * The Find bar in the preview.
 *
 * The bar searches the document's SOURCE (as it does in the editor) - the one thing that is whole whatever the
 * preview holds: a long document's preview has the blocks of the pages near the view only
 * (src/utils/previewVirtual.js), so the browser's own find, or a search of the DOM, would see a few pages of
 * it. A match is shown in the preview by its source line: the preview goes there (the page is filled as it
 * arrives) and the query is marked in the rendered text with the CSS Custom Highlight API - ranges over the
 * text as it is, no node added, so the preview's DOM stays what the renderer made (and what the patch expects).
 *
 * The match's text is looked for in the block its line is in. A match in the source that the rendered text
 * does not have - the characters of the markup itself - is still gone to; nothing is marked for it.
 */
import { previewBlockForLine } from './previewPlace.js';

export const FIND_HIGHLIGHT = 'preview-find';
export const FIND_CURRENT_HIGHLIGHT = 'preview-find-current';

/** The 1-based line of character `offset` in `text`. */
export function lineOfOffset(text, offset) {
  let line = 1;
  for (let i = text.indexOf('\n'); i !== -1 && i < offset; i = text.indexOf('\n', i + 1)) line += 1;
  return line;
}
/** The offset at which 1-based line `line` starts in `text` (its length when there is no such line). */
export function offsetOfLine(text, line) {
  let at = 0;
  for (let n = 1; n < line; n++) { const next = text.indexOf('\n', at); if (next === -1) return text.length; at = next + 1; }
  return at;
}

const supported = () => typeof CSS !== 'undefined' && !!CSS.highlights && typeof Highlight === 'function';

/** Remove the Find bar's marks from the preview. */
export function clearPreviewFind() {
  if (!supported()) return;
  CSS.highlights.delete(FIND_HIGHLIGHT);
  CSS.highlights.delete(FIND_CURRENT_HIGHLIGHT);
}

// the ranges of `query` in the text under `root` (a match may run over several text nodes: bold inside a word)
function rangesIn(root, query, caseSensitive) {
  const doc = root.ownerDocument;
  const walker = doc.createTreeWalker(root, 4 /* NodeFilter.SHOW_TEXT */);
  const nodes = [];
  const starts = [];
  let text = '';
  for (let node = walker.nextNode(); node; node = walker.nextNode()) { nodes.push(node); starts.push(text.length); text += node.data; }
  if (!nodes.length) return [];
  const hay = caseSensitive ? text : text.toLowerCase();
  const needle = caseSensitive ? query : query.toLowerCase();
  if (!needle || hay.length !== text.length) return [];   // (a lower-casing that changes the length: positions would not hold)
  const nodeAt = (offset) => { let lo = 0, hi = nodes.length - 1, at = 0; while (lo <= hi) { const mid = (lo + hi) >> 1; if (starts[mid] <= offset) { at = mid; lo = mid + 1; } else hi = mid - 1; } return at; };
  const out = [];
  for (let i = hay.indexOf(needle); i !== -1; i = hay.indexOf(needle, i + needle.length)) {
    const a = nodeAt(i);
    const b = nodeAt(i + needle.length - 1);
    const range = doc.createRange();
    range.setStart(nodes[a], i - starts[a]);
    range.setEnd(nodes[b], i + needle.length - starts[b]);
    out.push(range);
  }
  return out;
}

/**
 * Mark the Find bar's query in the preview: every occurrence in what the preview holds, and the current match -
 * the `ordinal`-th occurrence (0-based) in the block that source line `line` is in.
 * @returns {{ marked: number, current: boolean }}  occurrences marked, and whether the current match is among them
 */
export function markPreviewFind(container, { query, caseSensitive = false, line = null, ordinal = 0 } = {}) {
  clearPreviewFind();
  if (!supported() || !container || !query) return { marked: 0, current: false };
  const all = rangesIn(container, query, caseSensitive);
  if (all.length) CSS.highlights.set(FIND_HIGHLIGHT, new Highlight(...all));
  let current = false;
  if (line != null) {
    const block = previewBlockForLine(container, line);
    if (block && block.firstChild) {
      const inBlock = rangesIn(block, query, caseSensitive);
      if (inBlock.length) { CSS.highlights.set(FIND_CURRENT_HIGHLIGHT, new Highlight(inBlock[Math.min(inBlock.length - 1, Math.max(0, ordinal))])); current = true; }
    }
  }
  return { marked: all.length, current };
}

/** The source line of the preview block that holds `line`, for counting the matches before the current one in the same block (null: no block). */
export function blockLineOf(container, line) {
  const block = container ? previewBlockForLine(container, line) : null;
  if (!block) return null;
  const n = Number(block.getAttribute('data-source-line'));
  return Number.isFinite(n) && n >= 1 ? n : null;
}
