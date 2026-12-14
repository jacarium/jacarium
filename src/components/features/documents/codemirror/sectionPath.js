/**
 * The section the top of the editor's view is in: the chain of Markdown headings above the first line that
 * shows (H1 > H2 > H3 ...), for the editor's "current section" line (DocumentEditor's SectionLine).
 *
 * The headings come from the editor's Markdown syntax tree (markdownLanguage.js), never from a pattern over the
 * text: a `# comment` inside a fenced code block (bash, YAML, a Dockerfile) is code in that tree and is not a
 * heading. Only top-level headings count (ATX `#`..`######` and Setext underlines); one inside a quote or a
 * list item is part of that block. A front matter block - `---` on the first line, closed by `---` or `...` -
 * is skipped: CommonMark reads its last line as a Setext heading, which it is not.
 *
 * Cost. The list of headings is built from the tree once per tree (a WeakMap on the tree object: the tree is
 * new only when the document or the parse moved on), by walking the tree's top-level nodes - one step per
 * block, no text scanned but the headings' own. A scroll frame does a binary search in that list and walks back
 * through the few headings of the chain: nothing in it grows with the document.
 *
 * Which line. The chain is that of the first line showing under the section line itself: a heading belongs to
 * the chain once its line has started to scroll out of sight (or under the line). And the line shows only when
 * something has scrolled out above the view: at the top of a document that starts with its title, the title is
 * right there and nothing is shown.
 */
import { performanceSettings } from '../../../../utils/performanceSettings';
import { ViewPlugin } from '@codemirror/view';
import { syntaxTree } from '@codemirror/language';
import { treeChanged, treeFor } from './markdownLanguage';

const ATX = /^ATXHeading([1-6])$/;
const SETEXT = /^SetextHeading([12])$/;
// what a heading's text is not: its own marks and the marks of the inline markup inside it
const SKIPPED = new Set(['HeaderMark', 'EmphasisMark', 'CodeMark', 'LinkMark', 'StrikethroughMark', 'URL', 'LinkTitle', 'LinkLabel']);

/** The end of a front matter block at the start of the document (the offset after its closing line), or 0. */
export function frontMatterEnd(doc) {
  if (doc.lines < 2 || doc.line(1).text.trimEnd() !== '---') return 0;
  const last = Math.min(doc.lines, 400);   // a front matter is a few lines; an unclosed `---` is a rule, not one
  for (let n = 2; n <= last; n++) {
    const text = doc.line(n).text.trimEnd();
    if (text === '---' || text === '...') return doc.line(n).to;
  }
  return 0;
}

function headingText(node, doc) {
  let text = '';
  let at = node.from;
  const cursor = node.cursor();
  if (cursor.firstChild()) {
    do {
      if (!SKIPPED.has(cursor.name)) continue;
      if (cursor.from > at) text += doc.sliceString(at, cursor.from);
      at = Math.max(at, cursor.to);
    } while (cursor.next() && cursor.from < node.to);
  }
  if (at < node.to) text += doc.sliceString(at, node.to);
  return text.replace(/\s+/g, ' ').trim();
}

const indexes = new WeakMap();   // tree -> { headings, upto }

/** The top-level headings of the parsed part of the document, in order: [{ from, level, text }]. */
export function headingIndex(state, tree = syntaxTree(state)) {
  const known = indexes.get(tree);
  if (known) return known;
  const doc = state.doc;
  const skip = frontMatterEnd(doc);
  const headings = [];
  for (let node = tree.topNode.firstChild; node; node = node.nextSibling) {
    const match = ATX.exec(node.name) || SETEXT.exec(node.name);
    if (!match || node.from < skip) continue;
    const text = headingText(node, doc);
    if (text) headings.push({ from: node.from, level: Number(match[1]), text });
  }
  const index = { headings, upto: tree.length };
  indexes.set(tree, index);
  return index;
}

/**
 * The chain of headings a position is under: the nearest heading at or before `pos`, then each nearer-to-the-top
 * heading of a lower level, outermost first. `inclusive` false leaves out a heading that starts exactly at `pos`.
 */
export function headingChain(headings, pos, inclusive = true) {
  let lo = 0; let hi = headings.length - 1; let last = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const before = inclusive ? headings[mid].from <= pos : headings[mid].from < pos;
    if (before) { last = mid; lo = mid + 1; } else hi = mid - 1;
  }
  const chain = [];
  let level = 7;
  for (let i = last; i >= 0 && level > 1; i--) {
    if (headings[i].level < level) { chain.unshift(headings[i]); level = headings[i].level; }
  }
  return chain;
}

/** Above this size a change of the document is followed after a pause, not per keystroke (the list of headings is rebuilt per tree). */
export const SECTION_PATH_LARGE_CHARS = 300000;
export const SECTION_PATH_LARGE_DELAY = 150;

export const sameChain = (a, b) => a.length === b.length && a.every((h, i) => h.from === b[i].from && h.level === b[i].level && h.text === b[i].text);

/**
 * The plugin: reports the chain through `options.onChange(chain)` whenever it changes ([] hides the line).
 *   options.enabled()    is the line wanted at all (the setting, the layout, a document CodeMirror can take one
 *                        more measure for)? Asked before every measure: while it says no, nothing is measured.
 *   options.barHeight()  the line's height in px (the first line showing is the one under it)
 * `view.plugin(sectionPath...)?.refresh()` measures again (the setting changed).
 */
export function sectionPath(options) {
  return ViewPlugin.fromClass(class {
    constructor(view) {
      this.view = view;
      this.chain = null;   // nothing reported yet: the first measure always reports (a fresh view, another document)
      this.timer = null;
      this.measure = { key: this, read: () => this.read(), write: (chain) => this.write(chain) };
      this.onScroll = () => { if (options.enabled()) view.requestMeasure(this.measure); };
      view.scrollDOM.addEventListener('scroll', this.onScroll, { passive: true });
      view.requestMeasure(this.measure);
    }

    update(update) {
      // Only what can change the answer without a scroll: the text and the tree. NOT every viewport or geometry
      // update: asking for a measure from within the updates a measure causes keeps a very tall document (two
      // million lines) re-measuring, and its scroll position walks back (the fault the drawn selection is
      // switched off for there - CodeMirrorSurface.js isHugeDocument; tests/editor-huge-document-scroll.test.mjs).
      // Scrolling is followed by the scroll listener.
      if (!(update.docChanged || treeChanged(update))) return;
      if (!options.enabled()) {
        // switched off by the document itself (it grew too tall): one last measure takes the line away
        if (this.chain && this.chain.length) update.view.requestMeasure(this.measure);
        return;
      }
      // typing in (or the parser working through) a big document: one rebuild of the headings after a pause
      // (Settings > Performance; SECTION_PATH_LARGE_CHARS and _DELAY are the defaults)
      const tuned = performanceSettings();
      if (update.state.doc.length > tuned.sectionLineLargeChars) {
        if (this.timer !== null) clearTimeout(this.timer);
        this.timer = setTimeout(() => { this.timer = null; this.view.requestMeasure(this.measure); }, tuned.sectionLineDelayMs);
        return;
      }
      update.view.requestMeasure(this.measure);
    }

    refresh() { this.view.requestMeasure(this.measure); }

    /** The headings above the line at document height `y` (a heading whose line starts above `y` counts). */
    chainAt(y) {
      const view = this.view;
      const block = view.lineBlockAtHeight(Math.max(0, y));
      // the tree as far as that line (pushed there for a moment when the parse has not reached it yet)
      const { headings } = headingIndex(view.state, treeFor(view.state, Math.min(view.state.doc.length, block.to)));
      return headingChain(headings, block.from, block.top < y - 1);   // (a pixel of slack: scrollTop is rounded)
    }

    read() {
      if (!options.enabled()) return [];
      const view = this.view;
      const top = view.scrollDOM.scrollTop - view.documentPadding.top;
      // nothing has scrolled out above the view: no line (the title of a document is still on screen)
      if (this.chainAt(top).length === 0) return [];
      return this.chainAt(top + options.barHeight());
    }

    write(chain) {
      if (this.chain && sameChain(chain, this.chain)) return;
      this.chain = chain;
      options.onChange(chain);
    }

    destroy() {
      this.view.scrollDOM.removeEventListener('scroll', this.onScroll);
      if (this.timer !== null) clearTimeout(this.timer);
    }
  });
}
