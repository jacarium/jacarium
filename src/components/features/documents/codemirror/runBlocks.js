/**
 * The Run button of a fenced code block in the editor (the desktop app, and a self-hosted server with Files on; src/utils/runBlocks.js has the
 * whole feature): a small button at the top right of a block whose language an interpreter on this computer
 * runs - a CodeMirror widget at the end of the block's opening fence line. It shows while the pointer is over
 * the block, while the caret is in the block, and while the block runs (then it is Stop).
 *
 * The blocks come from the Markdown tree the surface already parses (FencedCode with its CodeInfo), for the
 * VISIBLE ranges only, rebuilt when the document, the viewport or the tree changes - like the block styling
 * (codeBlocks.js) - so a document of any length costs what its screen costs, and a keystroke costs nothing for
 * the blocks off screen. A block's number in the document is only counted when it is needed: while a block of
 * this document runs (to draw Stop on the right one) and when a button is pressed.
 *
 * The configuration comes through a facet the surface reconfigures (CodeMirrorSurface.setRunBlocks):
 *   languages  Set of the info strings that can be run here
 *   running    Set of the numbers of the blocks that are running now
 *   hint       the shortcut, for the tooltip
 *   onRun(block) / onStop(block)   block: { ordinal, info, language, text, from, to, line }
 * With no configuration (a browser, the phone) the extension draws nothing.
 *
 * Keyboard: the button is not a Tab stop - Tab indents in the editor - the block at the caret is run with the
 * editor's shortcut (editor.runBlock) and with "Run code block" in the editor's menu.
 */
import { Facet } from '@codemirror/state';
import { Decoration, ViewPlugin, WidgetType } from '@codemirror/view';
import { syntaxTree } from '@codemirror/language';
import { treeChanged, treeFor } from './markdownLanguage';
import { blockOfNode, countFencedBefore, fencedNodeAt, infoLanguage } from '../../../../utils/runBlocks';
import { createRunBlockButton, RUN_BLOCK_BUTTON_SELECTOR, updateRunBlockButton } from '../../../../utils/runBlockButton';

export const runBlocksFacet = Facet.define({
  combine: (values) => (values.length ? values[values.length - 1] : null),
});

const SHOWN_CLASS = 'is-shown';

/** The block at `pos` (anywhere in it, its fences included) with its number, or null. */
export function runBlockAt(state, pos, tree = syntaxTree(state)) {
  const node = fencedNodeAt(tree, pos);
  if (!node) return null;
  return { ...blockOfNode(state.doc, node), ordinal: countFencedBefore(tree, node.from) + 1 };
}

class RunButtonWidget extends WidgetType {
  constructor(language, running, shown, hint) {
    super();
    this.language = language;
    this.running = running;
    this.shown = shown;
    this.hint = hint;
  }
  eq(other) { return other.language === this.language && other.running === this.running && other.shown === this.shown && other.hint === this.hint; }
  toDOM(view) {
    const button = createRunBlockButton(document, { language: this.language, running: this.running, hint: this.hint, tabbable: false });
    button.classList.add('cm-run-block-btn');
    button.classList.toggle(SHOWN_CLASS, this.shown);
    // a press on the button is never the editor's: the caret and the selection stay where they are
    button.addEventListener('mousedown', (event) => { event.preventDefault(); });
    button.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      const config = view.state.facet(runBlocksFacet);
      if (!config) return;
      let pos;
      try { pos = view.posAtDOM(button); } catch { return; }
      // (which block, its number and its text are read now, from the document as it is now)
      const block = runBlockAt(view.state, pos);
      if (!block) return;
      if (button.dataset.runState === 'running') config.onStop?.(block); else config.onRun?.(block);
    });
    return button;
  }
  updateDOM(dom) {
    if (!dom.matches || !dom.matches(RUN_BLOCK_BUTTON_SELECTOR)) return false;
    updateRunBlockButton(dom, { language: this.language, running: this.running, hint: this.hint });
    dom.classList.toggle(SHOWN_CLASS, this.shown);
    return true;
  }
  // (the button's own events are the button's - its listeners above: the editor neither moves the caret nor
  // selects for them, and none of the editor's handlers sees them)
  ignoreEvent() { return true; }
}

/**
 * The buttons for `ranges` of `state`: one per closed fenced block whose language can be run, at the end of
 * its opening line. Exported for the tests.
 * @param {number|null} caretBlock  the start of the block the caret is in (its button shows), or null
 */
export function runBlockDecorations(state, ranges, config, caretBlock = null) {
  if (!config || !config.languages || !config.languages.size) return Decoration.none;
  const marks = [];
  const doc = state.doc;
  const tree = treeFor(state, ranges.length ? ranges[ranges.length - 1].to : 0);
  const running = config.running && config.running.size ? config.running : null;
  for (const { from, to } of ranges) {
    tree.iterate({
      from,
      to,
      enter: (node) => {
        if (node.name !== 'FencedCode') return undefined;
        const open = doc.lineAt(node.from);
        // (the opening line is in the range: the button sits on it)
        if (open.from < from || open.from > to) return false;
        const cursor = node.node.cursor();
        let language = '';
        let closed = false;
        if (cursor.firstChild()) {
          do {
            if (cursor.name === 'CodeInfo') language = infoLanguage(doc.sliceString(cursor.from, Math.min(cursor.to, cursor.from + 80)));
            closed = cursor.name === 'CodeMark' && cursor.from > open.to;
          } while (cursor.nextSibling());
        }
        if (!closed || !language || !config.languages.has(language)) return false;
        const isRunning = !!running && running.has(countFencedBefore(tree, node.from) + 1);
        const widget = new RunButtonWidget(language, isRunning, caretBlock === node.from, config.hint || '');
        marks.push(Decoration.widget({ widget, side: 1 }).range(open.to));
        return false;
      },
    });
  }
  return Decoration.set(marks, true);
}

/** The start of the fenced block the main caret is in, or null (one walk up the tree from the caret). */
function caretBlockOf(state) {
  const head = state.selection.main.head;
  const node = fencedNodeAt(syntaxTree(state), head);
  return node ? node.from : null;
}

const plugin = ViewPlugin.fromClass(class {
  constructor(view) {
    this.config = view.state.facet(runBlocksFacet);
    this.caretBlock = this.config ? caretBlockOf(view.state) : null;
    this.decorations = runBlockDecorations(view.state, view.visibleRanges, this.config, this.caretBlock);
    this.hovered = null;   // the button of the block the pointer is over
  }
  update(update) {
    const config = update.state.facet(runBlocksFacet);
    const configChanged = config !== this.config;
    this.config = config;
    if (!config) { if (configChanged) this.decorations = Decoration.none; return; }
    let caretMoved = false;
    if (update.selectionSet || update.docChanged || configChanged || treeChanged(update)) {
      const caretBlock = caretBlockOf(update.state);
      caretMoved = caretBlock !== this.caretBlock;
      this.caretBlock = caretBlock;
    }
    if (update.docChanged || update.viewportChanged || configChanged || caretMoved || treeChanged(update)) {
      this.decorations = runBlockDecorations(update.state, update.view.visibleRanges, config, this.caretBlock);
    }
  }
  /** The pointer is over this line (or left the lines): the button of its block shows. DOM only: no transaction. */
  hover(line) {
    let button = null;
    if (line && line.classList.contains('cm-code-block')) {
      let first = line;
      for (let hops = 0; first && !first.classList.contains('cm-code-block-first') && hops < 400; hops++) {
        first = first.previousElementSibling;
        if (first && !first.classList.contains('cm-code-block')) first = null;
      }
      button = first ? first.querySelector(RUN_BLOCK_BUTTON_SELECTOR) : null;
    }
    if (button === this.hovered) return;
    if (this.hovered) this.hovered.classList.remove('is-hovered');
    this.hovered = button;
    if (button) button.classList.add('is-hovered');
  }
}, {
  decorations: (value) => value.decorations,
  eventHandlers: {
    mouseover(event) {
      if (!this.config) return;
      const target = event.target;
      this.hover(target && target.closest ? target.closest('.cm-line') : null);
    },
    mouseleave() { this.hover(null); },
  },
});

/** The extension: the configuration (null: nothing is drawn) and the buttons. */
export function runBlocks(config = null) {
  return [runBlocksFacet.of(config), plugin];
}
