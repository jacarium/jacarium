/**
 * The Run button of a code block, as a DOM element: the one button both places draw that are not React's - the
 * editor (a CodeMirror widget on the block's opening fence: codemirror/runBlocks.js) and the preview (put on
 * each runnable <pre> of the pages that hold their blocks: previewRunButtons.js).
 *
 * It is the shared icon button's look (src/components/ui/primitives.jsx IconButton: the same classes, over the
 * theme's tokens) with the shared icon set's Play and Square (lucide's own icon data, drawn as the React
 * components draw it), placed at the top right of its block by the .sc-run-block-btn rules in src/index.css.
 * Its name says what it does to which block: "Run bash block", and "Stop bash block" while that block runs.
 *
 * The button holds no text node - an icon and an accessible name - so nothing that reads the preview's text
 * (find, copy, the text of an export) ever sees it; it is not selectable and not part of a copy.
 */
import { __iconData as playData } from 'lucide-react/icons/play';
import { __iconData as squareData } from 'lucide-react/icons/square';

export const RUN_BLOCK_BUTTON_CLASS = 'sc-run-block-btn';
export const RUN_BLOCK_BUTTON_SELECTOR = `.${RUN_BLOCK_BUTTON_CLASS}`;
const SVG_NS = 'http://www.w3.org/2000/svg';
const ICONS = { run: [playData.name, playData.node], stop: [squareData.name, squareData.node] };
// (IconButton's own classes: the ghost tone, the focus ring)
const BUTTON_CLASSES = `${RUN_BLOCK_BUTTON_CLASS} sc-icon-btn inline-flex items-center justify-center p-1 rounded-sm transition-colors focus:outline-hidden focus-visible:ring-2 focus-visible:ring-os-blue/40 text-os-text-secondary hover:text-os-text-primary hover:bg-os-card-secondary`;

/** A lucide icon as an <svg> element (what <Play size={14} /> renders). */
function iconElement(doc, kind, size = 14) {
  const [name, nodes] = ICONS[kind];
  const svg = doc.createElementNS(SVG_NS, 'svg');
  const attributes = { xmlns: SVG_NS, width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', class: `lucide lucide-${name}`, 'aria-hidden': 'true' };
  for (const [key, value] of Object.entries(attributes)) svg.setAttribute(key, String(value));
  for (const [tag, attrs] of nodes) {
    const el = doc.createElementNS(SVG_NS, tag);
    for (const [key, value] of Object.entries(attrs)) if (key !== 'key') el.setAttribute(key, String(value));
    svg.appendChild(el);
  }
  return svg;
}

/** "Run bash block" / "Stop bash block". */
export const runBlockLabel = (language, running) => `${running ? 'Stop' : 'Run'} ${language} block`;

/** Bring a button up to date: its name, its tooltip, its icon and data-run-state ('idle' | 'running'). */
export function updateRunBlockButton(button, { language, running = false, hint = '' }) {
  const state = running ? 'running' : 'idle';
  const label = runBlockLabel(language, running);
  if (button.getAttribute('aria-label') !== label) button.setAttribute('aria-label', label);
  const title = running || !hint ? label : `${label}${hint}`;
  if (button.getAttribute('title') !== title) button.setAttribute('title', title);
  button.dataset.runLanguage = language;
  if (button.dataset.runState === state && button.firstChild) return button;
  button.dataset.runState = state;
  button.replaceChildren(iconElement(button.ownerDocument, running ? 'stop' : 'run'));
  return button;
}

/**
 * A new button for a block of `language`.
 * @param {Document} doc
 * @param {object} options  language; running; hint (the shortcut, " (Ctrl+Alt+Enter)"); tabbable (the preview:
 *                          a stop of the Tab key; the editor's is reached with the shortcut and the menu)
 */
export function createRunBlockButton(doc, { language, running = false, hint = '', tabbable = true }) {
  const button = doc.createElement('button');
  button.type = 'button';
  button.className = BUTTON_CLASSES;
  button.setAttribute('data-testid', 'run-block-button');
  button.setAttribute('contenteditable', 'false');
  if (!tabbable) button.tabIndex = -1;
  return updateRunBlockButton(button, { language, running, hint });
}
