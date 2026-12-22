/**
 * What a file of the Files section is, by its NAME - the renderer's copy of the main process's rule
 * (electron/fs-library.cjs fileKindOf; tests/fs-library-text.test.mjs compares the two lists):
 *
 *   markdown  .md .markdown             opens in the Markdown editor
 *   sheet     .jsheet                   opens in the Sheet editor: a Jacarium sheet (src/utils/sheets/model.js), which
 *                                       is JSON text - read, written and created like every other text file
 *   image     IMAGE_EXTENSIONS          opens in the image viewer (read-only)
 *   pdf       .pdf                      opens in the PDF viewer (read-only)
 *   audio     AUDIO_EXTENSIONS          opens in the audio player (read-only). A .webm is audio by its name only:
 *                                       the main process looks inside it, and one with a video track is refused
 *   binary    BINARY_EXTENSIONS         never opened: "Opening .xyz files isn't supported yet"
 *   text      everything else           opens in the editor's code mode IF its bytes are text - which only the
 *                                       main process can say, when it reads the file (UTF-8, or UTF-16 with a
 *                                       BOM, and no NUL byte). A file that turns out not to be text is refused
 *                                       there ('not-text') and the page says "isn't supported yet".
 *
 * The name decides which VIEW a file gets; it never decides that a file is text.
 */
export const MARKDOWN_EXTENSIONS = Object.freeze(['.md', '.markdown']);
/** A Jacarium sheet: JSON text that the Sheet editor opens (never the code editor). */
export const SHEET_EXTENSIONS = Object.freeze(['.jsheet']);
/** What the image viewer shows (what Chromium renders). */
export const IMAGE_EXTENSIONS = Object.freeze(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.bmp', '.ico', '.avif']);
/** What the PDF viewer and the audio player open (what Chromium plays). */
export const PDF_EXTENSIONS = Object.freeze(['.pdf']);
export const AUDIO_EXTENSIONS = Object.freeze(['.mp3', '.m4a', '.aac', '.wav', '.ogg', '.oga', '.opus', '.flac', '.weba', '.webm']);
/** Never text, whatever the bytes look like. */
export const BINARY_EXTENSIONS = Object.freeze([
  '.tif', '.tiff', '.heic', '.heif', '.psd', '.raw', '.cr2', '.nef', '.icns',
  '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx', '.odt', '.ods', '.odp', '.pages', '.numbers', '.key', '.epub',
  '.zip', '.tar', '.gz', '.tgz', '.bz2', '.xz', '.7z', '.rar', '.zst', '.dmg', '.iso', '.jar', '.war',
  '.exe', '.dll', '.so', '.dylib', '.bin', '.o', '.a', '.class', '.pyc', '.wasm', '.msi', '.deb', '.rpm', '.apk', '.app',
  '.mp4', '.mov', '.avi', '.mkv',
  '.ttf', '.otf', '.woff', '.woff2', '.eot', '.sqlite', '.db',
]);
const IMAGES = new Set(IMAGE_EXTENSIONS);
const AUDIO = new Set(AUDIO_EXTENSIONS);
const BINARIES = new Set(BINARY_EXTENSIONS);

/** 'photo.PNG' -> '.png'; '' for a name without an extension and for a dotfile ('.gitignore'), as Node's path.extname. */
export function extensionOf(pathOrName) {
  const text = String(pathOrName || '');
  const base = text.slice(text.lastIndexOf('/') + 1);
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(dot).toLowerCase() : '';
}

/** 'markdown' | 'sheet' | 'image' | 'pdf' | 'audio' | 'binary' | 'text' for a file's path or name. */
export function fileKindOfPath(pathOrName) {
  const ext = extensionOf(pathOrName);
  if (MARKDOWN_EXTENSIONS.includes(ext)) return 'markdown';
  if (SHEET_EXTENSIONS.includes(ext)) return 'sheet';
  if (IMAGES.has(ext)) return 'image';
  if (PDF_EXTENSIONS.includes(ext)) return 'pdf';
  if (AUDIO.has(ext)) return 'audio';
  if (BINARIES.has(ext)) return 'binary';
  return 'text';
}
export const isImagePath = (pathOrName) => fileKindOfPath(pathOrName) === 'image';
/** The kinds a read-only viewer shows from the file's bytes (never text, never written). */
export const VIEWER_KINDS = Object.freeze(['image', 'pdf', 'audio']);
export const isViewerKind = (kind) => VIEWER_KINDS.includes(kind);
/** The kinds whose content is text the app reads and writes (Markdown, a sheet's JSON, any other text file). */
export const TEXT_KINDS = Object.freeze(['markdown', 'sheet', 'text']);
export const isTextKind = (kind) => TEXT_KINDS.includes(kind);
export const isSheetPath = (pathOrName) => fileKindOfPath(pathOrName) === 'sheet';
/** A text file that is not Markdown: the editor's code mode. */
export const isCodePath = (pathOrName) => fileKindOfPath(pathOrName) === 'text';
/** Can the Files section open it at all (the editor or the viewer)? */
export const isOpenablePath = (pathOrName) => fileKindOfPath(pathOrName) !== 'binary';

/** '12.3 KB', '4.1 MB' - a file's size as the status bar says it. */
export function formatBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10 * 1024 ? 1 : 0)} KB`;
  return `${(n / (1024 * 1024)).toFixed(n < 10 * 1024 * 1024 ? 1 : 0)} MB`;
}
