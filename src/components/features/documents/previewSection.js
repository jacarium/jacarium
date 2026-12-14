/**
 * The "current section" line of the PREVIEW (the toolbar's Preview and the side preview): the same line as the
 * editor's (SectionLine.jsx; Settings > Editor > "Show current section"), for the place the preview is scrolled
 * to.
 *
 * The same headings. They come from the same Markdown parser as the editor's (codemirror/markdownLanguage.js)
 * through the same reading of its tree (codemirror/sectionPath.js headingIndex / headingChain) - over the text
 * the preview shows - so a place shows the chain the editor shows for it: a `# comment` in a code block is no
 * heading, a front matter block is skipped, a heading's inline markup is left out.
 *
 * The same place. The preview's top-level blocks carry their source line (data-source-line; src/utils/
 * previewPlace.js maps an offset in the preview to a line, as the reader's place and the side preview's scroll
 * do): the chain is that of the line showing under the section line, a heading joins it once its block has
 * started to slide under the line, and nothing is shown until a heading has scrolled out above the view.
 */
import { Text } from '@codemirror/state';
import { markdownLanguage } from './codemirror/markdownLanguage';
import { headingChain, headingIndex } from './codemirror/sectionPath';
import { previewLineAtOffset, previewOffsetForLine } from '../../../utils/previewPlace';

const cleaned = (text) => (typeof text === 'string' ? text.replace(/\r\n?/g, '\n') : '');

/** The headings of `text`, as the editor reads them: { doc, headings: [{ from, level, text }] }. */
export function previewHeadings(text) {
  const clean = cleaned(text);
  const doc = Text.of(clean.split('\n'));
  const { headings } = headingIndex({ doc }, markdownLanguage.parser.parse(clean));
  return { doc, headings };
}

/**
 * The same for a long text, without holding the window: the parser works in stretches of `sliceMs` (a megabyte
 * is a tenth of a second of it in one go) and `done(index)` is called when it is through. Returns a function
 * that stops it.
 */
export function previewHeadingsLater(text, done, sliceMs = 8) {
  const clean = cleaned(text);
  const doc = Text.of(clean.split('\n'));
  const parse = markdownLanguage.parser.startParse(clean);
  let timer = null;
  const step = () => {
    timer = null;
    const until = performance.now() + sliceMs;
    let tree = parse.advance();
    while (!tree && performance.now() < until) tree = parse.advance();
    if (tree) done({ doc, headings: headingIndex({ doc }, tree).headings });
    else timer = setTimeout(step, 0);
  };
  timer = setTimeout(step, 0);
  return () => { if (timer !== null) clearTimeout(timer); timer = null; };
}

/** The headings above offset `y` of the preview (a heading whose block starts above `y` counts). */
function chainAt(container, index, y, totalLines) {
  const first = container.querySelector('[data-source-line]');
  if (!first) return [];
  // above the first block (the preview's own padding): nothing has started yet
  const firstTop = first.getBoundingClientRect().top - container.getBoundingClientRect().top + container.scrollTop;
  if (firstTop > y - 1) return [];
  // (a pixel of slack, as in the editor: scrollTop is rounded)
  const at = previewLineAtOffset(container, y - 1, totalLines);
  if (at == null) return [];
  const line = Math.min(index.doc.lines, Math.max(1, Math.floor(at)));
  return headingChain(index.headings, index.doc.line(line).from, true);
}

/**
 * The chain to show for the preview `container` as it is scrolled now, [] for none.
 * @param index       previewHeadings() of the text the preview shows
 * @param barHeight   the section line's height in px (the first block showing is the one under it)
 * @param totalLines  the text's line count (a place inside the last block)
 */
export function previewSectionChain(container, index, barHeight, totalLines = null) {
  if (!container || !index || !index.headings.length) return [];
  const top = container.scrollTop;
  if (chainAt(container, index, top, totalLines).length === 0) return [];
  return chainAt(container, index, top + barHeight, totalLines);
}

/** The source line (1-based) of a heading of `index`. */
export function previewHeadingLine(index, heading) {
  return index.doc.lineAt(Math.max(0, Math.min(index.doc.length, heading.from))).number;
}

/** The scrollTop that puts the heading's block right under the section line. */
export function previewOffsetForHeading(container, index, heading, barHeight, totalLines = null) {
  return Math.max(0, previewOffsetForLine(container, previewHeadingLine(index, heading), totalLines) - barHeight);
}
