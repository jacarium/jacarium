import { ChevronRight } from 'lucide-react';
import { SECTION_LINE_REM } from './codemirror/CodeMirrorSurface';

/**
 * The "current section" line of the editor and of the preview: the chain of headings the top of the view is in
 * (`Day 3 - Build a Docker Image > Steps > Run`), from codemirror/sectionPath.js (the preview: previewSection.js).
 *
 *  - Laid OVER the top of the text (position: absolute in the editor's own box, under the toolbar and under any
 *    notice shown below it), with a fixed height: the text does not move when it appears, changes or goes.
 *    Nothing is rendered while there is no chain (the view is above the first heading, or there is none).
 *  - One line. Every heading may shrink to an ellipsis (the innermost one last), so a long chain is shortened in
 *    its middle parts; the whole chain is the line's tooltip and each heading's own text is its tooltip.
 *  - Each heading is a button that scrolls its view to it. It is a navigation landmark and is NOT a live
 *    region: it changes with every scroll and must not be announced each time.
 *  - The interface's text size (rem) and the theme's tokens, like the toolbar above it.
 *
 * @param {{ from: number, level: number, text: string }[]} chain  outermost heading first
 * @param {number} [inset]  px kept free at the right (the view's scrollbar)
 * @param {(heading) => void} onGo
 * @param {'editor' | 'preview'} [view]  the view it lies over (the preview has the same line: usePreviewSection.js)
 */
export default function SectionLine({ chain = [], inset = 0, onGo, view = 'editor' }) {
  if (!chain.length) return null;
  const whole = chain.map((h) => h.text).join(' › ');
  return (
    <nav
      aria-label="Current section"
      aria-live="off"
      title={whole}
      data-testid="editor-section-line"
      data-view={view}
      className="sc-section-line absolute top-0 left-0 z-10 flex items-center gap-1 px-3 overflow-hidden bg-os-card border-b border-os-border text-xs text-os-text-secondary select-none"
      style={{ height: `${SECTION_LINE_REM}rem`, right: `${inset}px` }}
    >
      {chain.map((heading, i) => {
        const last = i === chain.length - 1;
        return (
          <span key={`${heading.from}:${heading.level}`} className={`flex items-center gap-1 min-w-0 ${last ? 'shrink-[0.2]' : 'shrink'}`}>
            {i > 0 && <ChevronRight size={12} className="shrink-0 text-os-text-muted" aria-hidden="true" />}
            <button
              type="button"
              onClick={() => onGo && onGo(heading)}
              title={heading.text}
              aria-label={`Go to heading: ${heading.text}`}
              data-testid="editor-section-segment"
              data-level={heading.level}
              className={`min-w-0 truncate rounded-sm px-1 py-0.5 hover:bg-os-card-secondary hover:text-os-text-primary focus:outline-hidden focus-visible:ring-2 focus-visible:ring-os-blue/40 transition-colors ${last ? 'text-os-text-primary' : ''}`}
            >
              {heading.text}
            </button>
          </span>
        );
      })}
    </nav>
  );
}
