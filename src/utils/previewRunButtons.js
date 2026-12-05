/**
 * The Run buttons of code blocks in the Markdown preview (the desktop app, and a self-hosted server with Files on; src/utils/runBlocks.js has the
 * whole feature): a button at the top right of every rendered <pre><code class="language-..."> whose language
 * an interpreter on this computer runs.
 *
 * The buttons are put on the blocks that are IN the preview's DOM, as they arrive: a MutationObserver sees the
 * nodes the preview's patch put in (src/utils/previewPatch.js: a block that did not change keeps its node, and
 * with it its button) and the pages a long document's virtual preview filled (src/utils/previewVirtual.js: a
 * page that is not filled holds no blocks, so it gets no buttons) - only what was added is looked at, never the
 * whole preview per change. They are never part of the HTML the renderer makes: an export, a PDF, the text
 * given to search or to an AI context and a copy are all made from the renderer's own output, where there is
 * no button. (And the button holds no text and cannot be selected: src/utils/runBlockButton.js.)
 *
 * A block of the preview is told apart by what the reader sees: its language (the class the renderer gave) and
 * its text; the top-level block's source line narrows it. The owner finds the document's block from those
 * (src/utils/runBlocks.js matchPreviewBlock) - the button itself knows nothing about the document.
 */
import { createRunBlockButton, RUN_BLOCK_BUTTON_CLASS, RUN_BLOCK_BUTTON_SELECTOR, updateRunBlockButton } from './runBlockButton.js';

/** 'bash' from the <code class="hljs language-bash"> of a <pre>, '' when it names none. */
export function languageOfPre(pre) {
  const code = pre.firstElementChild && pre.firstElementChild.tagName === 'CODE' ? pre.firstElementChild : pre.querySelector(':scope > code');
  if (!code) return '';
  for (const name of code.classList) if (name.startsWith('language-')) return name.slice(9).toLowerCase();
  return '';
}

/** What a button's block shows: { language, text, line } (line: the source line of the top-level block, or null). */
export function previewBlockOf(button) {
  const pre = button.closest('pre');
  if (!pre) return null;
  const code = pre.querySelector(':scope > code');
  if (!code) return null;
  const holder = pre.closest('[data-source-line]');
  const line = holder ? Number(holder.getAttribute('data-source-line')) : NaN;
  return { pre, language: languageOfPre(pre), text: code.textContent, line: Number.isFinite(line) ? line : null };
}

/** A fragment or an element without any Run button (a copy of a part of the preview: src/utils/previewCopy.js). */
export function stripRunButtons(root) {
  if (root && root.querySelectorAll) for (const button of root.querySelectorAll(RUN_BLOCK_BUTTON_SELECTOR)) button.remove();
  return root;
}

/**
 * Keep the runnable blocks of `container` (a preview) with their buttons.
 * @param {HTMLElement} container
 * @param {object} options
 *   isRunnable(language) => boolean
 *   hint                 the tooltip's addition
 *   onAdded(buttons)     buttons were put in (the owner draws "Stop" on the ones that run)
 * @returns {{ refresh(), buttons(), dispose() }}  refresh: the languages changed - every block is looked at again
 */
export function attachPreviewRunButtons(container, { isRunnable, hint = '', onAdded = null }) {
  const doc = container.ownerDocument;
  const eligible = (pre) => !pre.closest('.mermaid-diagram, .latex-block');
  const decorate = (pre, added) => {
    const existing = pre.querySelector(`:scope > ${RUN_BLOCK_BUTTON_SELECTOR}`);
    const language = eligible(pre) ? languageOfPre(pre) : '';
    const runnable = !!language && isRunnable(language);
    if (!runnable) { if (existing) existing.remove(); return; }
    if (existing) return;
    const button = createRunBlockButton(doc, { language, hint });
    pre.appendChild(button);
    added.push(button);
  };
  const scan = (root, added) => {
    if (root.nodeType !== 1) return;
    if (root.classList.contains(RUN_BLOCK_BUTTON_CLASS)) return;
    if (root.tagName === 'PRE') decorate(root, added);
    else if (root.firstElementChild) for (const pre of root.querySelectorAll('pre')) decorate(pre, added);
  };
  const report = (added) => { if (added.length && onAdded) onAdded(added); };
  const observer = new MutationObserver((records) => {
    const added = [];
    for (const record of records) for (const node of record.addedNodes) scan(node, added);
    report(added);
  });
  const refresh = () => { const added = []; for (const pre of container.querySelectorAll('pre')) decorate(pre, added); report(added); };
  refresh();
  observer.observe(container, { childList: true, subtree: true });
  return {
    refresh,
    buttons: () => Array.from(container.querySelectorAll(RUN_BLOCK_BUTTON_SELECTOR)),
    dispose: () => { observer.disconnect(); for (const button of container.querySelectorAll(RUN_BLOCK_BUTTON_SELECTOR)) button.remove(); },
  };
}

export { updateRunBlockButton };
