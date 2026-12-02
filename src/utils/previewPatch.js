/**
 * The Markdown preview's DOM, patched instead of replaced.
 *
 * The preview is re-rendered on every change of a live preview - each keystroke of the side preview, each edit
 * of a collaborator. Putting the new HTML in whole rebuilt every block: a rendered ```mermaid diagram went back
 * to its placeholder and was drawn again a moment later, and a long document paid for the layout of a thousand
 * nodes to show one changed word. The preview is brought up to date block by block instead:
 *
 *   - a block that is what it was stays THE SAME NODES, untouched and never moved (only its data-source-line is
 *     brought up to date - the lines below an edit shift) - so a diagram whose source did not change keeps its
 *     rendered SVG element, a field keeps what was typed into it, and the browser lays out nothing for it;
 *   - a block that changed is replaced by the new one, a new one is inserted, one that is gone is removed;
 *   - a ```mermaid block whose SOURCE changed (it is being typed in) keeps its node and what it shows - the
 *     last good diagram - while its hidden source is brought up to date and it is marked
 *     data-mermaid-stale: src/utils/mermaidDiagrams.js draws the new source behind it and swaps the SVG in at
 *     once when it is ready (the caller waits for a pause in the typing first, MERMAID_EDIT_DELAY). A diagram
 *     that appears while the preview is live is marked the same way: it too is drawn after the pause.
 *
 * Two ways in, one patch:
 *   patchPreviewBlocks(container, blocks)  the renderer's own blocks (interactiveMarkdown.js
 *       createPreviewRenderer: [{ key, html, line }]): a block is known by its key - no HTML is parsed or
 *       serialised for a block that did not change;
 *   patchPreview(container, html)          one HTML string (a document the renderer could not split, a huge
 *       one): its top-level nodes are the blocks, known by the HTML they came with minus the source line.
 *
 * A big preview is grouped into chunks after it is filled (src/utils/previewChunks.js): the blocks are then the
 * chunks' children. The patch does not care - it replaces, inserts and removes a block where it stands, in
 * whatever parent it stands in - so a long document is patched like a short one.
 */
import { CHUNK_CLASS } from './previewChunks.js';

const DIAGRAM_CLASS = 'mermaid-diagram';
const OUTPUT_CLASS = 'mermaid-diagram-output';
const MERMAID_STALE_ATTR = 'data-mermaid-stale';   // (src/utils/mermaidDiagrams.js MERMAID_STALE_ATTR)
const SOURCE_LINE = 'data-source-line';

const states = new WeakMap();   // container -> [{ key, nodes }] : the blocks it holds, in order

const isElement = (node) => !!node && node.nodeType === 1;
const isDiagram = (node) => isElement(node) && node.classList.contains(DIAGRAM_CLASS);
const diagramSource = (el) => { const code = el.querySelector('code'); return code ? code.textContent : ''; };
const firstElement = (nodes) => nodes.find(isElement) || null;
const diagramOf = (unit) => { const el = unit.nodes ? firstElement(unit.nodes) : null; return isDiagram(el) ? el : null; };

function signatureOf(node) {
  if (!isElement(node)) return `#${node.nodeType}\n${node.nodeValue || ''}`;
  if (isDiagram(node)) return `mermaid\n${diagramSource(node)}`;
  // (the attribute is cut out of the serialised opening tag - the node itself is not touched: taking it off and
  // putting it back would move it to the end of the node's attributes)
  const line = node.getAttribute(SOURCE_LINE);
  const html = node.outerHTML;
  return line === null ? html : html.replace(` ${SOURCE_LINE}="${line}"`, '');
}

function parse(container, html) {
  const template = container.ownerDocument.createElement('template');
  template.innerHTML = html || '';
  return Array.from(template.content.childNodes);
}

/* A unit is one block on its way in: { key, line, nodes | null, html | null, diagram }. Its nodes are made only
   when it turns out to be new (a block from the renderer) - or they came with it (a node of a whole HTML). */
const MERMAID_MARK = `class="${DIAGRAM_CLASS}"`;
function unitsFromBlocks(container, blocks) {
  return blocks.map((block) => {
    // a wrapper ([[toc]], [[header]] ...: interactiveMarkdown.js groupWrappers): a shell known by its kind, with
    // the blocks inside it as its own list - kept while they are patched, never rebuilt for an edit inside it
    if (block.children) return { key: block.key, source: block.key, line: null, nodes: null, html: null, diagram: false, wrap: block.wrap, children: unitsFromBlocks(container, block.children) };
    const unit = { key: block.key || block.html, source: block.key || block.html, line: block.line == null ? null : String(block.line), nodes: null, html: block.html, diagram: false };
    if (block.html.includes(MERMAID_MARK)) {
      // a diagram is known by its source (its key), and its node may be needed for an edit: made now (there are few)
      unit.nodes = parse(container, block.html);
      const el = diagramOf(unit);
      if (el) { unit.diagram = true; unit.key = `mermaid\n${diagramSource(el)}`; }
    }
    return unit;
  });
}
function unitsFromHtml(container, html) {
  return parse(container, html).map((node) => ({ key: signatureOf(node), source: null, line: isElement(node) ? node.getAttribute(SOURCE_LINE) : null, nodes: [node], html: null, diagram: isDiagram(node) }));
}
function materialise(container, unit) {
  if (unit.nodes) return unit.nodes;
  if (unit.children) {
    const shell = container.ownerDocument.createElement('div');
    shell.className = unit.wrap.className;
    shell.setAttribute(unit.wrap.attr, '');
    fill(shell, unit.children);
    unit.nodes = [shell];
  } else unit.nodes = parse(container, unit.html);
  return unit.nodes;
}

function syncSourceLine(nodes, line) {
  const el = firstElement(nodes);
  if (!el) return;
  if (line === null) { if (el.hasAttribute(SOURCE_LINE)) el.removeAttribute(SOURCE_LINE); } else if (el.getAttribute(SOURCE_LINE) !== line) el.setAttribute(SOURCE_LINE, line);
}

/** The kept diagram block takes the new source (hidden while its diagram shows) and waits to be drawn again. */
function editDiagram(kept, source) {
  const code = kept.querySelector('code');
  if (code && code.textContent !== source) code.textContent = source;
  kept.setAttribute(MERMAID_STALE_ATTR, '1');
}

function fill(container, units) {
  container.textContent = '';
  const fragment = container.ownerDocument.createDocumentFragment();
  for (const unit of units) for (const node of materialise(container, unit)) fragment.appendChild(node);
  container.appendChild(fragment);
  states.set(container, units.map(record));
}
// what is remembered of a block in a container: its key, its nodes, and - for a block of the renderer's - the
// renderer's own key (`source`), its source line and whether it is a wrapper's shell
const record = (unit) => ({ key: unit.key, nodes: unit.nodes, source: unit.source, line: unit.line, wrap: !!unit.children });
// are the remembered blocks still this container's (its first and its last: a container something else emptied or refilled has neither)
const attached = (container, old) => [old[0], old[old.length - 1]].every((u) => !u || u.nodes.every((n) => container.contains(n)));

/**
 * Which present block each new block is: plan[i] = the index of the old block new block i keeps, or -1. A kept
 * block is never moved, so the kept pairs rise in both lists. Blocks that occur once in each list are the fixed
 * points (the longest rising run of them: one that would need a move is no match); the rest - blank text
 * between blocks, a repeated rule or line - are paired in order between two fixed points, so a repeated block
 * never drags a unique one out of place.
 */
function align(oldKeys, newKeys) {
  const plan = new Array(newKeys.length).fill(-1);
  const count = (keys) => { const m = new Map(); keys.forEach((k, i) => { const e = m.get(k); if (e) e.n += 1; else m.set(k, { n: 1, at: i }); }); return m; };
  const inOld = count(oldKeys);
  const inNew = count(newKeys);
  // the fixed points, as (new index, old index), then their longest run rising in the old index
  const pairs = [];
  newKeys.forEach((k, i) => { const o = inOld.get(k); if (o && o.n === 1 && inNew.get(k).n === 1) pairs.push([i, o.at]); });
  const tails = [];   // tails[len - 1] = index into pairs of the smallest old index ending a run of that length
  const prev = new Array(pairs.length).fill(-1);
  pairs.forEach(([, o], idx) => {
    let lo = 0, hi = tails.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (pairs[tails[mid]][1] < o) lo = mid + 1; else hi = mid; }
    if (lo > 0) prev[idx] = tails[lo - 1];
    tails[lo] = idx;
  });
  const fixed = [];
  for (let idx = tails.length ? tails[tails.length - 1] : -1; idx !== -1; idx = prev[idx]) fixed.unshift(pairs[idx]);
  for (const [i, o] of fixed) plan[i] = o;
  // between two fixed points: the same key, in order
  const fill = (i0, i1, o0, o1) => {
    if (i1 - i0 <= 1 || o1 - o0 <= 1) return;
    const queues = new Map();
    for (let o = o0 + 1; o < o1; o++) { const k = oldKeys[o]; if (!queues.has(k)) queues.set(k, []); queues.get(k).push(o); }
    let last = o0;
    for (let i = i0 + 1; i < i1; i++) {
      const queue = queues.get(newKeys[i]);
      if (!queue) continue;
      while (queue.length && queue[0] <= last) queue.shift();
      if (queue.length) { last = queue.shift(); plan[i] = last; }
    }
  };
  let i0 = -1; let o0 = -1;
  for (const [i, o] of fixed) { fill(i0, i, o0, o); i0 = i; o0 = o; }
  fill(i0, newKeys.length, o0, oldKeys.length);
  return plan;
}

function patch(container, units) {
  const old = states.get(container);
  // the first fill - or a container something else emptied or refilled: everything in, as it is
  if (!old || !attached(container, old)) { fill(container, units); return; }
  states.set(container, patchRange(container, old, units, null));
}

/** `old` (blocks standing in the container, in order) brought to `units`; `anchor`: the node that follows them (null: the container's end). Answers what stands there now. */
function patchRange(container, old, units, anchor) {
  const plan = align(old.map((u) => u.key), units.map((u) => u.key));
  // a diagram being typed in: its block, by position among the diagram blocks that found no match, in order
  const used = new Set(plan.filter((i) => i !== -1));
  const edited = new Set();
  {
    const spare = old.map((u, i) => i).filter((i) => !used.has(i) && diagramOf(old[i]));
    let lower = -1;
    units.forEach((unit, i) => {
      if (plan[i] !== -1) { lower = plan[i]; return; }
      if (!unit.diagram) return;
      const upper = plan.slice(i + 1).find((x) => x !== -1);
      const at = spare.findIndex((x) => x > lower && (upper === undefined || x < upper));
      if (at === -1) { diagramOf(unit).setAttribute(MERMAID_STALE_ATTR, '1'); return; }   // a diagram that appears live
      plan[i] = spare.splice(at, 1)[0]; used.add(plan[i]); edited.add(i); lower = plan[i];
    });
  }

  // the blocks that go, then - back to front - the new blocks before the kept block that follows them
  old.forEach((u, i) => { if (!used.has(i)) for (const node of u.nodes) if (node.parentNode) node.parentNode.removeChild(node); });
  const next = new Array(units.length);
  let before = anchor;
  for (let i = units.length - 1; i >= 0; i--) {
    const unit = units[i];
    if (plan[i] !== -1) {
      const kept = old[plan[i]];
      if (unit.children) patch(kept.nodes[0], unit.children);   // the shell stays; what is inside it is patched
      else syncSourceLine(kept.nodes, unit.line);
      if (edited.has(i)) editDiagram(diagramOf(kept), diagramSource(diagramOf(unit)));
      next[i] = { ...record(unit), nodes: kept.nodes };
    } else {
      const nodes = materialise(container, unit);
      // (after the last block: the container's end - its last chunk when it is chunked)
      const tail = container.lastElementChild && container.lastElementChild.classList.contains(CHUNK_CLASS) ? container.lastElementChild : container;
      const parent = before ? before.parentNode : tail;
      for (const node of nodes) parent.insertBefore(node, before && before.parentNode === parent ? before : null);
      next[i] = record(unit);
    }
    if (next[i].nodes.length) before = next[i].nodes[0];
  }
  // a chunk left empty goes too
  for (const chunk of Array.from(container.children)) if (chunk.classList.contains(CHUNK_CLASS) && !chunk.firstChild) chunk.remove();
  return next;
}

/**
 * The renderer's blocks into a container that holds the renderer's blocks of a moment ago: an edit changes a
 * few blocks in one place, so the blocks before it and after it are the ones standing there - known by the
 * renderer's own key, one comparison each, nothing built for them (their source line is brought up to date, a
 * wrapper's content is patched inside its shell). Only what lies between is aligned and patched (patchRange).
 * This is what keeps the patch of a 25,000-block preview at a fraction of a millisecond per unchanged block.
 */
function patchBlocks(container, blocks) {
  const old = states.get(container);
  if (!old || !attached(container, old)) { fill(container, unitsFromBlocks(container, blocks)); return; }
  const stands = (unit, block) => {
    if (block.children) {
      if (!unit.wrap || unit.source !== block.key) return false;
      patchBlocks(unit.nodes[0], block.children);
      return true;
    }
    if (unit.wrap || unit.source !== block.key) return false;
    const line = block.line == null ? null : String(block.line);
    if (unit.line !== line) { syncSourceLine(unit.nodes, line); unit.line = line; }
    return true;
  };
  const most = Math.min(old.length, blocks.length);
  let head = 0;
  while (head < most && stands(old[head], blocks[head])) head += 1;
  let tail = 0;
  while (tail < most - head && stands(old[old.length - 1 - tail], blocks[blocks.length - 1 - tail])) tail += 1;
  if (head + tail === old.length && old.length === blocks.length) return;
  let anchor = null;
  for (let i = old.length - tail; i < old.length && !anchor; i++) anchor = old[i].nodes[0] || null;
  const middle = patchRange(container, old.slice(head, old.length - tail), unitsFromBlocks(container, blocks.slice(head, blocks.length - tail)), anchor);
  states.set(container, old.slice(0, head).concat(middle, old.slice(old.length - tail)));
}

/** Forget what `container` was last patched to (it was emptied, or is filled another way from now on): the next patch fills it. */
export function forgetPreviewBlocks(container) {
  if (container) states.delete(container);
}

/**
 * Bring `container` (the .markdown-preview element, or a page of a virtual preview) to the renderer's blocks.
 */
export function patchPreviewBlocks(container, blocks) {
  if (!container) return;
  patchBlocks(container, blocks || []);
}

/**
 * Bring `container` to one HTML string: its top-level nodes are the blocks (see the header).
 * @param {HTMLElement} container
 * @param {string} html  the preview's sanitised HTML
 */
export function patchPreview(container, html) {
  if (!container) return;
  patch(container, unitsFromHtml(container, html));
}
