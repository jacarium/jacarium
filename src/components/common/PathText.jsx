import { middleEllipsis } from '../../utils/middleEllipsis';

/**
 * A folder or file path that never widens what it sits in: shortened in the middle (the start and the last name
 * stay - src/utils/middleEllipsis.js), on one line; when the box is narrower than that short form the part
 * before the last name gives way first, so the ellipsis stays in the middle and the last name stays readable.
 * The full path is the tooltip and the accessible name.
 *
 * @param {string} path  the full display path (the home folder as ~)
 * @param {number} [max=36]  the most characters shown
 * @param {string} [prefix]  text in front that is part of the line ("Last used folder: ")
 * @param {boolean} [mono=true]  the path in the code font
 * @param {string} [className]
 * @param {string} [testId]
 */
export default function PathText({ path, max = 36, prefix = '', mono = true, className = '', testId }) {
  const full = String(path || '');
  // The short form, in two parts: everything up to the last name, and the last name. The first part gives way
  // when the box is narrower than the short form (its own ellipsis falls in the middle of the whole); the last
  // name - what the path IS - stays, and is cut only when it alone does not fit.
  const short = middleEllipsis(full, max);
  const body = short.endsWith('/') && short.length > 1 ? short.slice(0, -1) : short;
  const cut = body.lastIndexOf('/') + 1;
  const head = short.slice(0, cut);
  const tail = short.slice(cut);
  const font = mono ? 'font-mono' : '';
  return (
    <span
      className={`sc-path flex min-w-0 max-w-full whitespace-nowrap ${className}`}
      title={full}
      aria-label={`${prefix}${full}`}
      data-testid={testId}
      data-full-path={full}
    >
      {prefix && <span className="shrink-0 whitespace-pre">{prefix}</span>}
      {head && <span className={`${font} min-w-0 shrink-[999] truncate`}>{head}</span>}
      <span className={`${font} min-w-0 truncate`}>{tail}</span>
    </span>
  );
}
