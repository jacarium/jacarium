/**
 * A path shortened in the MIDDLE, so it never widens a menu, a header or a tab: the start (where it lives) and
 * the last name (what it is) stay, what is between becomes an ellipsis.
 *
 *   ~/Notes/Work/Clients/2026/Jacarium  ->  ~/Notes/…/Jacarium
 *
 * The full path is never lost: whoever shows the short form gives the whole one as the tooltip and the
 * accessible name (src/components/common/PathText.jsx does both).
 */
export const ELLIPSIS = '…';

/**
 * @param {string} path  '/'-separated (a display path: the home folder already abbreviated to ~)
 * @param {number} [max=36]  the most characters the result has (at least 8)
 * @returns {string}
 */
export function middleEllipsis(path, max = 36) {
  const text = String(path || '');
  const limit = Math.max(8, Math.floor(max));
  if (text.length <= limit) return text;
  const trailing = text.endsWith('/') && text.length > 1 ? '/' : '';
  const segments = (trailing ? text.slice(0, -1) : text).split('/');
  const last = segments[segments.length - 1] + trailing;
  if (segments.length >= 3) {
    // as many leading folders as fit before ".../<last>"
    let head = segments[0];
    for (let i = 1; i < segments.length - 1; i++) {
      const next = `${head}/${segments[i]}`;
      if (`${next}/${ELLIPSIS}/${last}`.length > limit) break;
      head = next;
    }
    const candidate = `${head}/${ELLIPSIS}/${last}`;
    if (candidate.length <= limit) return candidate;
  }
  // the last name is too long by itself (or there is no folder to drop): a short start, then the name's own
  // start and end
  const first = segments.length >= 2 && segments[0].length <= 2 ? `${segments[0]}/` : '';   // '~/' or '/'
  const prefix = segments.length >= 2 ? `${first}${segments.length > 2 || !first ? `${ELLIPSIS}/` : ''}` : '';
  const room = Math.max(5, limit - prefix.length);
  if (last.length <= room) return `${prefix}${last}`;
  const keepEnd = Math.max(2, Math.floor((room - 1) / 2));
  const keepStart = Math.max(2, room - 1 - keepEnd);
  return `${prefix}${last.slice(0, keepStart)}${ELLIPSIS}${last.slice(last.length - keepEnd)}`;
}
