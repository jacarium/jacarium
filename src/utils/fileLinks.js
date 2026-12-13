/**
 * Links to a file of Files: the [[file:...]] directive, the sibling of the
 * document link (src/utils/docLinks.js).
 *
 *   [[file:Runbooks/Incident triage.md]]               the file's name as the link text
 *   [[file:Runbooks/Incident triage.md|custom text]]   custom link text
 *
 * A file has no permanent id, so the link IS its path: relative to the Files
 * folder (never to the document the link is in), "/" between the names on
 * every platform. A rename or a move of the file therefore breaks the link
 * ("File not found") until it is picked again.
 *
 * Escaping (encodeFileLinkPath / decodeFileLinkPath): a path is written as it
 * is - spaces included - except the few characters that would end or split
 * the directive or be read as Markdown code, which are percent-encoded:
 *
 *   %  ->  %25     [  ->  %5B     ]  ->  %5D     |  ->  %7C     `  ->  %60
 *   a line break -> %0A / %0D, a space at the very start or end -> %20
 *
 * Decoding turns exactly those ASCII %XX sequences back and leaves anything
 * else alone, so a path typed by hand needs no escaping unless it holds one
 * of them (a literal "%41" in a name is typed "%2541").
 *
 * A link can never name anything outside the Files folder: fileLinkPath()
 * refuses an absolute path, a drive letter, a backslash, a NUL and any ".",
 * ".." or empty segment BEFORE anything is asked of the host - and the host
 * (electron/fs-library.cjs, backend/runner/fslib.py: parseRelative /
 * resolveInside) checks every path again, symbolic links included.
 *
 * Pure: a resolver (createFileLinkResolver - the live one is
 * src/utils/fileLinkStore.js) is handed to the renderer
 * (src/utils/interactiveMarkdown.js), the editor's chips
 * (codemirror/docLinkChips.js) and the PDF export. It travels on the document
 * links' resolver as `resolve.fileLinks`, so every place that already hands
 * that one on needs nothing new. Everything that ends up in HTML goes through
 * escapeDocLinkText here and DOMPurify in the renderer.
 */
import { escapeDocLinkLabel, escapeDocLinkText } from './docLinks.js';

/** A [[file:path]] / [[file:path|text]] directive. Neither part spans a line or contains "]" / "|" (the path's own are encoded). */
export const FILE_LINK_RE = /\[\[file:([^\]|\n]+?)(?:\|([^\]\n]+?))?\]\]/g;
export const FILE_LINK_OPENER = '[[file:';

const MAX_PATH_LENGTH = 1024;   // (the hosts' MAX_REL_LENGTH)
const MAX_NAME_LENGTH = 255;
const ENCODED = { '%': '%25', '[': '%5B', ']': '%5D', '|': '%7C', '`': '%60', '\n': '%0A', '\r': '%0D' };

/** A Files path as it is written inside a directive (see the header). */
export function encodeFileLinkPath(path) {
  return String(path ?? '')
    .replace(/[%[\]|`\n\r]/g, (c) => ENCODED[c])
    .replace(/^ +| +$/g, (spaces) => '%20'.repeat(spaces.length));
}

/** The path a directive's ref stands for: the ASCII %XX sequences turned back, everything else as written. */
export function decodeFileLinkPath(ref) {
  return String(ref ?? '').trim().replace(/%([0-7][0-9a-fA-F])/g, (_m, hex) => String.fromCharCode(parseInt(hex, 16)));
}

/**
 * Is `path` a plain path below the Files folder? The same rules as the hosts' parseRelative: text, not empty,
 * not too long, no NUL or backslash, not absolute (a leading "/", a drive letter), no "", "." or ".." segment.
 */
export function isSafeFilePath(path) {
  if (typeof path !== 'string' || path === '' || path.length > MAX_PATH_LENGTH) return false;
  if (path.includes('\0') || path.includes('\\')) return false;
  if (path.startsWith('/') || /^[a-zA-Z]:/.test(path)) return false;
  return path.split('/').every((segment) => segment !== '' && segment !== '.' && segment !== '..' && segment.length <= MAX_NAME_LENGTH);
}

/** The Files path of a directive's ref, or null when it is not a path inside the folder (never resolved, never opened). */
export function fileLinkPath(ref) {
  const path = decodeFileLinkPath(ref);
  return isSafeFilePath(path) ? path : null;
}

export const fileLinkName = (path) => String(path || '').slice(String(path || '').lastIndexOf('/') + 1);
export const fileLinkFolder = (path) => (String(path || '').includes('/') ? String(path).slice(0, String(path).lastIndexOf('/')) : '');

/** Every directive in `text`: { from, to, raw, ref, path (null: not a path inside the folder), label }, in document order. */
export function findFileLinks(text) {
  const out = [];
  const s = String(text || '');
  if (!s.includes(FILE_LINK_OPENER)) return out;
  for (const m of s.matchAll(FILE_LINK_RE)) {
    const ref = m[1].trim();
    out.push({ from: m.index, to: m.index + m[0].length, raw: m[0], ref, path: fileLinkPath(ref), label: m[2] != null ? m[2].trim() : '' });
  }
  return out;
}

/** The directive for a file of Files. */
export function fileLinkDirective(path, label = '') {
  const text = String(label || '').replace(/[\]\n\r]/g, ' ').trim();
  return text ? `[[file:${encodeFileLinkPath(path)}|${text}]]` : `[[file:${encodeFileLinkPath(path)}]]`;
}

/**
 * A resolver over what is known of the files. resolve(ref) answers
 *   { status: 'found', path, name, folder }     the file is there - or has not been looked at yet (`pending`:
 *                                                shown as a link until the host says otherwise, so a page of
 *                                                links does not flash "not found" while it is being checked)
 *   { status: 'missing', path, name, folder }   no such file in the folder
 *   { status: 'invalid' }                        not a path inside the folder ("..", absolute ...): never looked up
 *   { status: 'unavailable', path, name, folder, reason }   Files is not here, or not shown
 * `exists(path)`: true | false | undefined (not known yet). `available: false` makes every link 'unavailable'.
 */
export function createFileLinkResolver({ exists = () => undefined, available = true, reason = '' } = {}) {
  const resolve = (ref) => {
    const path = fileLinkPath(ref);
    if (path == null) return { status: 'invalid' };
    const entry = { path, name: fileLinkName(path), folder: fileLinkFolder(path) };
    if (!available) return { status: 'unavailable', ...entry, reason };
    const there = exists(path);
    if (there === false) return { status: 'missing', ...entry };
    return { status: 'found', ...entry, pending: there !== true };
  };
  resolve.available = available;
  return resolve;
}

/** The resolver of a place that cannot open a file anyway (the PDF export): every valid link is its file's name. */
export const NAME_ONLY_FILE_LINKS = createFileLinkResolver();
/** Without a resolver nothing is known of Files: every link says so. */
const NO_FILES = createFileLinkResolver({ available: false, reason: 'Files is not available here.' });

/**
 * The directive the caret is in, for the picker: with the caret after an unclosed "[[file:" on its line,
 * { start, end: caret, query, closed: false } (what is typed after it searches the files). null otherwise -
 * inside code, after a "|" (the custom text is being typed), and inside a directive that is already closed
 * (it names its file: there is nothing to convert, unlike a document's title form).
 */
export function fileLinkContextAt(text, caret, { isInsideCode = null } = {}) {
  const s = String(text || '');
  const pos = Math.max(0, Math.min(s.length, Number(caret) || 0));
  const lineStart = s.lastIndexOf('\n', pos - 1) + 1;
  let lineEnd = s.indexOf('\n', pos);
  if (lineEnd === -1) lineEnd = s.length;
  const before = s.slice(lineStart, pos);
  const open = before.lastIndexOf(FILE_LINK_OPENER);
  if (open === -1) return null;
  const typed = before.slice(open + FILE_LINK_OPENER.length);
  if (typed.includes(']]') || typed.includes('[[') || typed.includes('|')) return null;
  const after = s.slice(pos, lineEnd);
  const close = after.indexOf(']]');
  const reopen = after.indexOf('[[');
  if (close !== -1 && (reopen === -1 || close < reopen)) return null;
  if (isInsideCode && isInsideCode(s.slice(0, pos))) return null;
  return { start: lineStart + open, end: pos, query: decodeFileLinkPath(typed), closed: false };
}

/**
 * The files of `paths` that match `query`, best first, at most `limit`: every word of the query must be in the
 * path (case-insensitive); a name that starts with the query comes before a name that contains it, and that
 * before a match in the folders only. Each is { path, name, folder }. (The hosts search their own tree the same
 * way - `find` in electron/fs-library.cjs and backend/runner/fslib.py; this is the ranking they share, and what
 * a stand-in bridge of the tests uses.)
 */
export function searchFilePaths(paths, query, { limit = 8, exclude = null } = {}) {
  const q = String(query || '').trim().toLowerCase();
  const words = q.split(/\s+/).filter(Boolean);
  const ranked = [];
  for (const path of paths || []) {
    if (typeof path !== 'string' || path === '' || path === exclude) continue;
    const lower = path.toLowerCase();
    if (!words.every((w) => lower.includes(w))) continue;
    const name = fileLinkName(lower);
    const rank = !q ? 0 : name.startsWith(q) ? 0 : name.includes(q) ? 1 : words.every((w) => name.includes(w)) ? 2 : 3;
    ranked.push({ path, rank });
  }
  if (q) ranked.sort((a, b) => a.rank - b.rank);   // (stable: the given order - the tree's - within a rank)
  return ranked.slice(0, Math.max(0, limit)).map(({ path }) => ({ path, name: fileLinkName(path), folder: fileLinkFolder(path) }));
}

/**
 * The HTML of one directive for the preview. A file that is there (or not checked yet) is a link the preview's
 * click handler opens in Files (data-file-link = the path; href "#" so it is focusable and Enter activates it);
 * a missing file, a path that is not one of the folder, and Files not being here are muted, inert spans.
 */
export function renderFileLinkHtml({ ref, label }, resolve) {
  const hit = (typeof resolve === 'function' ? resolve : NO_FILES)(ref);
  if (hit.status === 'found') {
    return `<a href="#" class="doc-link file-link" data-file-link="${escapeDocLinkText(hit.path)}" title="Open ${escapeDocLinkText(hit.path)} in Files">${escapeDocLinkLabel(label || hit.name)}</a>`;
  }
  if (hit.status === 'unavailable') {
    return `<span class="doc-link file-link doc-link-missing file-link-unavailable" role="note" title="${escapeDocLinkText(hit.reason || 'Files is not available here.')}" data-file-link-unavailable="${escapeDocLinkText(hit.path)}"><span class="doc-link-state">File (Files is not available here):</span> ${escapeDocLinkLabel(label || hit.name)}</span>`;
  }
  const shown = escapeDocLinkLabel(label || (hit.status === 'missing' ? hit.path : decodeFileLinkPath(ref)));
  const why = hit.status === 'missing' ? 'File not found in Files' : 'Not a path inside the Files folder';
  return `<span class="doc-link file-link doc-link-missing" role="note" title="${why}" data-file-link-missing="${escapeDocLinkText(ref)}"><span class="doc-link-state">File not found:</span> ${shown}</span>`;
}

/** Replace every [[file:...]] directive of one piece of text that is outside code (src/utils/docLinks.js renderDocLinks walks the code). */
export function renderFileLinksIn(segment, resolve) {
  if (!segment.includes(FILE_LINK_OPENER)) return segment;
  return segment.replace(FILE_LINK_RE, (_raw, ref, label) => renderFileLinkHtml({ ref: ref.trim(), label: label != null ? label.trim() : '' }, resolve));
}
