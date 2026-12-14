import { useCallback, useEffect, useRef, useState } from 'react';
import { SECTION_LINE_REM } from './codemirror/CodeMirrorSurface';
import { sameChain } from './codemirror/sectionPath';
import { previewHeadingLine, previewHeadings, previewHeadingsLater, previewOffsetForHeading, previewSectionChain } from './previewSection';
import { performanceSettings } from '../../../utils/performanceSettings';
import { settleScroll } from '../../../utils/previewPlace';
import { fillVirtualLine, isVirtualPreview } from '../../../utils/previewVirtual';

const NONE = { chain: [], inset: 0 };
const barHeight = () => SECTION_LINE_REM * (parseFloat(getComputedStyle(window.document.documentElement).fontSize) || 16);

/**
 * The preview's "current section" (previewSection.js) for DocumentEditor: what SectionLine shows over the
 * preview, and the jump a click in it makes.
 *
 * The headings are read once per text (a big one in short stretches and, while it is typed in, after a pause -
 * as in the editor: Settings > Performance); a scroll frame maps the top of the view to a source line and looks
 * its chain up - nothing in it grows with the document. While `enabled` is false nothing is parsed, listened to or measured.
 *
 * @param enabled       the setting, the layout, and a preview that is on screen
 * @param containerRef  the preview's scroller
 * @param source        the text the preview shows
 * @param lines         its line count
 * @param rendered      changes whenever the preview's content was put in again (its layout may have moved)
 * @param onGo          called before a click in the line scrolls the preview
 * @returns {{ section: { chain, inset }, goToHeading: (heading) => void }}
 */
export function usePreviewSection({ enabled, containerRef, source, lines, rendered, onGo }) {
  const [section, setSection] = useState(NONE);
  const indexRef = useRef(null);     // { text, index } of the last text read
  const linesRef = useRef(lines);
  const frameRef = useRef(null);
  const settleRef = useRef(null);
  useEffect(() => { linesRef.current = lines; }, [lines]);

  const measure = useCallback(() => {
    if (frameRef.current !== null) return;
    frameRef.current = requestAnimationFrame(() => {
      frameRef.current = null;
      const container = containerRef.current;
      const known = indexRef.current;
      if (!container || !known) return;
      const chain = previewSectionChain(container, known.index, barHeight(), linesRef.current);
      // (the line stops short of the preview's vertical scrollbar)
      const inset = Math.max(0, container.offsetWidth - container.clientWidth);
      setSection((was) => (was.inset === inset && sameChain(was.chain, chain) ? was : { chain, inset }));
    });
  }, [containerRef]);

  // the headings of the text shown
  useEffect(() => {
    if (!enabled) { indexRef.current = null; return undefined; }
    if (indexRef.current && indexRef.current.text === source) { measure(); return undefined; }
    const take = (index) => { indexRef.current = { text: source, index }; measure(); };
    const tuned = performanceSettings();
    if (source.length <= tuned.sectionLineLargeChars) { take(previewHeadings(source)); return undefined; }
    // a big text: read in short stretches (the window keeps answering), and while it is typed in only after a
    // pause (Settings > Performance) - the line shows the last reading's headings meanwhile
    let stop = null;
    const start = () => { stop = previewHeadingsLater(source, take); };
    const timer = setTimeout(start, indexRef.current === null ? 0 : tuned.sectionLineDelayMs);
    return () => { clearTimeout(timer); if (stop) stop(); };
  }, [enabled, source, measure]);

  // the place: the reader's scrolling, a view that follows its editor, a preview put in again, a resized pane
  useEffect(() => {
    const container = enabled ? containerRef.current : null;
    if (!container) return undefined;
    container.addEventListener('scroll', measure, { passive: true });
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null;
    if (observer) observer.observe(container);
    measure();
    return () => { container.removeEventListener('scroll', measure); if (observer) observer.disconnect(); };
  }, [enabled, containerRef, rendered, measure]);

  useEffect(() => () => {
    // (set back to null: React's StrictMode runs this and mounts again - a frame still noted would never be asked for again)
    if (frameRef.current !== null) { cancelAnimationFrame(frameRef.current); frameRef.current = null; }
    if (settleRef.current) { settleRef.current(); settleRef.current = null; }
  }, []);

  /** Scroll the preview so that the heading is the first block under the section line. */
  const goToHeading = useCallback((heading) => {
    const container = containerRef.current;
    const known = indexRef.current;
    if (!container || !known) return;
    if (onGo) onGo();
    if (settleRef.current) settleRef.current();
    const line = previewHeadingLine(known.index, heading);
    // (asked again over the next frames: a long preview is laid out only near the view - previewPlace.js)
    settleRef.current = settleScroll(container, () => {
      if (containerRef.current !== container) return null;
      if (isVirtualPreview(container)) fillVirtualLine(container, line);
      return previewOffsetForHeading(container, known.index, heading, barHeight(), linesRef.current);
    });
  }, [containerRef, onGo]);

  // (switched off, nothing is shown - and what was last measured is not what comes back with it)
  return { section: enabled ? section : NONE, goToHeading };
}
