import { useSyncExternalStore } from 'react';
import { isNameMiddleEnabled, splitName, subscribeNameMiddle } from '../../utils/nameShortening';

/** Settings > Editor, "Shorten long names in the middle" - followed live. */
function useNameMiddle() {
  return useSyncExternalStore(subscribeNameMiddle, isNameMiddleEnabled, () => true);
}

// A space at the cut would be dropped at the edge of its part: drawn as a no-break space (the parts are for the
// eye only - the name itself is read from the full text)
const NBSP = '\u00A0';
const keepEdgeSpaces = (head, tail) => [head.replace(/\s$/, NBSP), tail.replace(/^\s/, NBSP)];

/**
 * A document, file, folder or template name on one line that never widens its row (next to PathText, which
 * does the same for paths).
 *
 * With "Shorten long names in the middle" on (Settings > Editor, the default) a long name is in two parts
 * (src/utils/nameShortening.js): the head is cut with an ellipsis when the row is too narrow, the tail - the end
 * of the name with its file extension - never shrinks, so "report-final-v2.pdf" and "report-final-v3.pdf"
 * stay apart. Off - and for a name too short to split - the name is one element cut at its end, as it always
 * was.
 *
 * Either way the full name is the tooltip (`title`, or another text such as a file's path), and what a screen
 * reader gets is the full name, once: split in two, the parts are hidden from it (aria-hidden) and the whole
 * name is one text laid over them, not drawn (opacity 0) - in the name's own place, so a click on the name, or
 * a search for its text, finds it where it is shown. Pure CSS - nothing is measured.
 *
 * The element is marked `data-fit-name` (and the part that can be cut `data-fit-part`): the sidebar's resize
 * handle reads how much is cut to fit the column to its names (src/components/ResizableSidebar.jsx).
 *
 * @param {string} name  the full name
 * @param {string} [title=name]  the tooltip
 * @param {string} [as='span']  the element
 * @param {string} [className]  the text's classes (size, weight, colour) - not `truncate`
 * @param {string} [testId]
 */
export default function NameText({ name, title, as: Tag = 'span', className = '', testId }) {
  const full = String(name ?? '');
  const middle = useNameMiddle();
  const { head, tail } = middle ? splitName(full) : { head: full, tail: '' };
  if (!tail) {
    return <Tag title={title ?? full} className={`${className} truncate`} data-fit-name="" data-testid={testId}>{name}</Tag>;
  }
  const [shownHead, shownTail] = keepEdgeSpaces(head, tail);
  return (
    <Tag title={title ?? full} className={`${className} relative flex min-w-0 overflow-hidden`} data-fit-name="" data-name-shortened="middle" data-testid={testId}>
      <span data-name-full="" className="absolute inset-0 overflow-hidden whitespace-nowrap opacity-0 select-none">{full}</span>
      <span aria-hidden="true" data-fit-part="" className="min-w-0 shrink-[999] truncate">{shownHead}</span>
      <span aria-hidden="true" className="shrink-0 whitespace-pre">{shownTail}</span>
    </Tag>
  );
}
