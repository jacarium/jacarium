/**
 * Copying from the virtual preview (src/utils/previewVirtual.js).
 *
 * A long document's preview holds the blocks of the pages near the view only, so a selection that runs through
 * pages not filled - everything (Cmd/Ctrl+A), or a drag from one place to a far one - would copy what happens
 * to be in the DOM: the two ends and nothing between. The copy is built here instead, from what the selection
 * covers: the part of its first page from where it starts (the nodes on screen), every block of every page
 * between - rendered from the renderer's blocks, in the DOM or not - and the part of its last page up to where
 * it ends. Both what a copy from a preview gives: the HTML, and its text (blocks on their own lines, a blank
 * line around a paragraph, table cells apart by a tab - what the browser's own copy writes for them).
 *
 * A selection inside pages that are all filled is left to the browser: nothing changes for it.
 *
 * Up to SYNC_BLOCKS blocks the clipboard is written in the copy event itself. More than that (a whole long
 * document) would hold the main thread for seconds: it is built in slices, the event loop running between
 * them, and written through the asynchronous Clipboard API, which takes its data as a promise.
 */
import { virtualPreviewPages } from './previewVirtual.js';
import { stripRunButtons } from './previewRunButtons.js';

/** Blocks rendered inside the copy event itself; beyond it the copy is built in slices. */
export const SYNC_BLOCKS = 3000;
const SLICE_MS = 24;

const BLOCKS = new Set(['ADDRESS', 'ARTICLE', 'ASIDE', 'BLOCKQUOTE', 'DETAILS', 'DIV', 'DL', 'DT', 'DD', 'FIELDSET', 'FIGCAPTION', 'FIGURE', 'FOOTER', 'FORM', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'HEADER', 'HR', 'LI', 'MAIN', 'NAV', 'OL', 'PRE', 'SECTION', 'SUMMARY', 'TABLE', 'THEAD', 'TBODY', 'TFOOT', 'TR', 'UL']);
const SKIP = new Set(['SCRIPT', 'STYLE', 'TEMPLATE', 'NOSCRIPT']);

/**
 * The text of a tree as a copy writes it (innerText's rules, without a layout: the tree need not be in the
 * document): a block on its own line, a blank line around a paragraph, <br> a line break, cells apart by a tab,
 * white space collapsed outside <pre>.
 */
export function plainTextOf(root) {
  const parts = [];   // strings, and numbers: the line breaks required at that place
  const walk = (node, pre) => {
    if (node.nodeType === 3) { parts.push(pre ? node.data : node.data.replace(/[ \t\r\n\f]+/g, ' ')); return; }
    if (node.nodeType !== 1 && node.nodeType !== 11) return;
    const tag = node.nodeName;
    if (SKIP.has(tag)) return;
    if (tag === 'BR') { parts.push('\n'); return; }
    const breaks = tag === 'P' ? 2 : BLOCKS.has(tag) ? 1 : 0;
    if (breaks) parts.push(breaks);
    if ((tag === 'TD' || tag === 'TH') && node.previousElementSibling) parts.push('\t');
    const inner = pre || tag === 'PRE' || tag === 'TEXTAREA';
    for (let child = node.firstChild; child; child = child.nextSibling) walk(child, inner);
    if (breaks) parts.push(breaks);
  };
  walk(root, false);
  let out = '';
  let due = 0;
  for (const part of parts) {
    if (typeof part === 'number') { due = Math.max(due, part); continue; }
    if (!part) continue;
    let text = part;
    // (collapsed white space at the start of a line is not written)
    if ((out === '' || due > 0 || out.endsWith('\n')) && text.startsWith(' ') && text.trim() === '') continue;
    if (out === '' || due > 0) text = text.replace(/^ /, '');
    if (due > 0 && out !== '') out += '\n'.repeat(due);
    due = 0;
    out += text;
  }
  return out;
}

/** The HTML of a list of the renderer's blocks, wrappers included. */
export function htmlOfBlocks(blocks) {
  let out = '';
  for (const b of blocks) out += b.children ? `<div class="${b.wrap.className}" ${b.wrap.attr}="">${htmlOfBlocks(b.children)}</div>` : b.html;
  return out;
}

/**
 * What `range` covers in the virtual preview `container`, as parts in document order: { fragment } (nodes of a
 * filled page, cloned) or { blocks } (the blocks of a whole page). null: not a virtual preview, a range outside
 * it, or one inside filled pages only - the browser's own copy is right for those.
 */
export function virtualSelectionParts(container, range) {
  const pages = virtualPreviewPages(container);
  if (!pages || !pages.length || !range || range.collapsed) return null;
  if (!container.contains(range.startContainer) || !container.contains(range.endContainer)) return null;
  const doc = container.ownerDocument;
  const pageOf = (node) => { let el = node; while (el && el.parentNode !== container) el = el.parentNode; return el ? pages.findIndex((p) => p.el === el) : -1; };
  // where the range starts: a page taken whole (a boundary between pages, or in a page that holds nothing), or from inside one
  let first, firstWhole;
  if (range.startContainer === container) { first = range.startOffset; firstWhole = true; }
  else { first = pageOf(range.startContainer); firstWhole = first !== -1 && !pages[first].filled; }
  let last, lastWhole;
  if (range.endContainer === container) { last = range.endOffset - 1; lastWhole = true; }
  else { last = pageOf(range.endContainer); lastWhole = false; if (last !== -1 && !pages[last].filled) { last -= 1; lastWhole = true; } }
  if (first === -1 || last === -1 || first >= pages.length || last < first) return null;
  let allFilled = true;
  for (let i = first; i <= last && allFilled; i++) if (!pages[i].filled) allFilled = false;
  if (allFilled) return null;
  const parts = [];
  for (let i = first; i <= last; i++) {
    const page = pages[i];
    const fromInside = i === first && !firstWhole;
    const toInside = i === last && !lastWhole;
    if (!fromInside && !toInside) { parts.push({ blocks: page.blocks }); continue; }
    const part = doc.createRange();
    if (fromInside) part.setStart(range.startContainer, range.startOffset); else part.setStart(page.el, 0);
    if (toInside) part.setEnd(range.endContainer, range.endOffset); else part.setEnd(page.el, page.el.childNodes.length);
    // (a code block's Run button is the app's, not the document's: never part of a copy)
    parts.push({ fragment: stripRunButtons(part.cloneContents()) });
  }
  return parts;
}

const countBlocks = (parts) => parts.reduce((n, part) => n + (part.blocks ? part.blocks.length : 0), 0);

function renderPart(doc, part) {
  const holder = doc.createElement('div');
  if (part.fragment) holder.appendChild(part.fragment);
  else { const tpl = doc.createElement('template'); tpl.innerHTML = htmlOfBlocks(part.blocks); holder.appendChild(tpl.content); }
  return { html: holder.innerHTML, text: plainTextOf(holder) };
}
const join = (pieces) => ({ html: pieces.map((p) => p.html).join(''), text: pieces.map((p) => p.text).filter((t) => t !== '').join('\n\n') });

/** The parts as { html, text }, at once. */
export function buildCopy(doc, parts) {
  return join(parts.map((part) => renderPart(doc, part)));
}
/** The same, in slices: the event loop runs between them (typing and scrolling go on while a long copy is built). */
export async function buildCopySliced(doc, parts, { sliceMs = SLICE_MS } = {}) {
  const pieces = [];
  let started = performance.now();
  for (const part of parts) {
    pieces.push(renderPart(doc, part));
    if (performance.now() - started > sliceMs) { await new Promise((resolve) => setTimeout(resolve, 0)); started = performance.now(); }
  }
  return join(pieces);
}

/**
 * The copy event of a virtual preview. Answers null when the browser's own copy is right (it then goes on),
 * else { blocks, done }: the event is taken, `done` resolves to true once the clipboard holds the copy.
 * @param {HTMLElement} container  the .markdown-preview element
 * @param {ClipboardEvent} event
 */
export function copyVirtualSelection(container, event, { nav = typeof navigator !== 'undefined' ? navigator : null, syncBlocks = SYNC_BLOCKS } = {}) {
  const doc = container && container.ownerDocument;
  const selection = doc && typeof doc.getSelection === 'function' ? doc.getSelection() : null;
  if (!selection || !selection.rangeCount || selection.isCollapsed) return null;
  const parts = virtualSelectionParts(container, selection.getRangeAt(0));
  if (!parts) return null;
  const blocks = countBlocks(parts);
  const data = event && event.clipboardData;
  if (data && blocks <= syncBlocks) {
    const { html, text } = buildCopy(doc, parts);
    data.setData('text/plain', text);
    data.setData('text/html', html);
    event.preventDefault();
    return { blocks, done: Promise.resolve(true) };
  }
  if (event) event.preventDefault();
  const built = buildCopySliced(doc, parts);
  const clipboard = nav && nav.clipboard;
  // (the write is asked for now, inside the user's gesture; its data arrives when it is built)
  if (clipboard && typeof clipboard.write === 'function' && typeof ClipboardItem === 'function') {
    try {
      const item = new ClipboardItem({
        'text/plain': built.then((b) => new Blob([b.text], { type: 'text/plain' })),
        'text/html': built.then((b) => new Blob([b.html], { type: 'text/html' })),
      });
      return { blocks, done: clipboard.write([item]).then(() => true, () => built.then((b) => (typeof clipboard.writeText === 'function' ? clipboard.writeText(b.text).then(() => true, () => false) : false))) };
    } catch { /* an engine whose ClipboardItem takes no promise: the text below */ }
  }
  if (clipboard && typeof clipboard.writeText === 'function') return { blocks, done: built.then((b) => clipboard.writeText(b.text)).then(() => true, () => false) };
  return { blocks, done: built.then(() => false) };
}

/** Select everything in the preview (Cmd/Ctrl+A in a virtual preview: the document, not the window). */
export function selectWholePreview(container) {
  const doc = container && container.ownerDocument;
  const selection = doc && typeof doc.getSelection === 'function' ? doc.getSelection() : null;
  if (!selection) return false;
  selection.selectAllChildren(container);
  return true;
}
