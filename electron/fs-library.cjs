// The File System library (the Documents page's FILES section): the files of
// ONE folder the user picked, listed, moved and - the text ones - read and
// written by the main process only. The tree lists every regular file, as an
// IDE's explorer does. What a file is decides what is done with it (fileKindOf):
//
//   markdown  .md .markdown: read, written and created (New File makes one);
//   sheet     .jsheet: a Jacarium sheet (New Sheet makes one). It is JSON TEXT,
//             and accepted here on purpose as exactly that: read, written and
//             created through the text path below, under the same checks and
//             the same size limit as every text file. The renderer validates
//             what the JSON says (src/utils/sheets/model.js); this process
//             never parses it;
//   text      every other file that IS text: read and written exactly like a
//             Markdown file. "Is text" is decided on the bytes, not on an
//             extension list (sniffText / decodeFile): valid UTF-8 without a
//             NUL byte (with or without a BOM), or UTF-16 with a BOM (LE or
//             BE). Anything else - Latin-1 and the other 8-bit encodings,
//             UTF-16 without a BOM, UTF-32, binary data, a binary renamed
//             .txt - is refused with 'not-text' ("binary or unsupported
//             encoding") and never half-read or re-encoded;
//   image     png jpg jpeg gif webp svg bmp ico avif (IMAGE_TYPES): never read
//             as text and never written; readImage() hands the bytes, capped
//             at maxImageBytes, to the image viewer (an .svg is an image
//             here: it is shown, not edited);
//   pdf       .pdf: never read as text and never written; readMedia() hands
//             the bytes (maxPdfBytes) to the PDF viewer;
//   audio     mp3 m4a aac wav ogg oga opus flac weba webm (AUDIO_TYPES):
//             likewise, to the audio player (maxAudioBytes);
//   binary    the kinds that are never text whatever their bytes look like
//             (BINARY_EXTENSIONS: archives, office documents, executables,
//             video, fonts, databases, images the viewer does not show):
//             never read, never written.
//
// Every file, whatever its kind, is listed and can be renamed, moved,
// duplicated and moved to the trash (file-system operations, no content
// read). The renderer never sends an absolute path: every call names a file or
// a folder RELATIVE to the chosen root ('Runbooks/Incident triage.md', POSIX
// separators), and every such name goes through resolveInside(), which
// refuses anything that is not a plain path below the root:
//
//   - not a string, empty where a name is needed, longer than MAX_REL_LENGTH,
//     a NUL, a backslash, a drive letter, a leading '/' (absolute);
//   - a '.', '..' or empty segment, or one of this module's own temp files
//     (isInternalName: never listed, never reachable). The names an explorer
//     hides (EXCLUDED_NAMES: .git and the other version-control folders,
//     node_modules, .DS_Store, Thumbs.db, .obsidian, .trash) ARE paths of the
//     library - they are listed only when a listing asks for them (list's
//     `includeHidden`: the Files menu's "Show hidden files"), never walked
//     (Find in Files, Move to Folder's targets, counts), never watched, and
//     no new file or folder can be given one of them as its name. Other
//     dotfiles (.gitignore, .env.example) are ordinary files;
//   - for reading and writing text: a file of an image or binary kind (by
//     its extension: 'not-text'). A NEW file is named as typed: .md is added
//     only to a name with no extension at all that is not a well-known
//     extensionless name (newFileName). A rename never adds an extension;
//   - a path that leaves the root through a symbolic link: the real path of
//     the directory that will hold the entry must be the root's real path
//     plus exactly the segments named, and the entry itself must not be a
//     symbolic link. Symbolic links inside the folder are neither listed nor
//     followed (the root itself may be one: it is resolved once, when chosen).
//
// Reads are size-limited (32 MB, about 600,000 lines: measured, a file of
// 100,000 lines - 5 MB - types as smoothly as a short one and one of 500,000 -
// 26 MB - is still usable, exactly like the same text as a database
// document; past the limit the file is refused with a message that names its
// size and the limit, never half-read) and decoded strictly (see `text` above:
// a file that is not valid text is refused, never re-encoded by accident).
// Writes are atomic (a temp file in the same directory, fsync, rename) and
// NEVER reformat: the file keeps its encoding (UTF-8, UTF-16 LE / BE), its BOM,
// its line endings (LF, CRLF or CR; a file that mixes them keeps each
// untouched line's own ending - encodeKeepingEndings), its final newline (or
// the lack of one) and its mode. The bytes change where the user edited.
// A write names the version the editor last saw - a hash of the bytes for an
// ordinary file; for a big one (over HASH_LIMIT) its size, modification time
// in nanoseconds and inode, so a save never has to read 100 MB back to know
// the file is still the one it read. When the file on disk is another,
// nothing is written and the caller is told
// (the editor then asks: Keep mine / Reload theirs). Deleting moves to the OS
// trash (the injected `trash`, shell.trashItem in the app) - this module never
// unlinks a user's file - and the root itself can never be deleted, renamed
// or moved.
//
// Free of Electron imports (the trash function and the watcher's clock are
// passed in), so tests/fs-library.test.mjs runs the real code on a temp dir.

const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { watchTree, watchingState } = require('./fs-tree-watch.cjs');

const MARKDOWN_EXTENSIONS = ['.md', '.markdown'];
// A Jacarium sheet: text (JSON). Named here so that the kind is a decision and not a fall-through to 'text'
// (src/utils/fileKinds.js and backend/runner/fslib.py have the same list; tests/sheets-files.test.mjs compares them).
const SHEET_EXTENSIONS = ['.jsheet'];
// The images the viewer shows (what Chromium renders), with the type their bytes are handed over as. The type
// comes from this table - never from the file's content, never from the renderer.
const IMAGE_TYPES = Object.freeze({
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp',
  '.svg': 'image/svg+xml', '.bmp': 'image/bmp', '.ico': 'image/x-icon', '.avif': 'image/avif',
});
// What the PDF viewer and the audio player show (what Chromium plays), with the type their bytes are handed over as.
const PDF_TYPES = Object.freeze({ '.pdf': 'application/pdf' });
const AUDIO_TYPES = Object.freeze({
  '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.oga': 'audio/ogg',
  '.opus': 'audio/ogg', '.flac': 'audio/flac', '.weba': 'audio/webm', '.webm': 'audio/webm',
});
// Never text, whatever the first bytes look like (src/utils/fileKinds.js has the same list for the renderer;
// tests/fs-library-text.test.mjs compares the two).
const BINARY_EXTENSIONS = Object.freeze([
  // images the viewer does not show
  '.tif', '.tiff', '.heic', '.heif', '.psd', '.raw', '.cr2', '.nef', '.icns',
  // documents
  '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx', '.odt', '.ods', '.odp', '.pages', '.numbers', '.key', '.epub',
  // archives and disk images
  '.zip', '.tar', '.gz', '.tgz', '.bz2', '.xz', '.7z', '.rar', '.zst', '.dmg', '.iso', '.jar', '.war',
  // executables and compiled code
  '.exe', '.dll', '.so', '.dylib', '.bin', '.o', '.a', '.class', '.pyc', '.wasm', '.msi', '.deb', '.rpm', '.apk', '.app',
  // video, fonts, databases
  '.mp4', '.mov', '.avi', '.mkv',
  '.ttf', '.otf', '.woff', '.woff2', '.eot', '.sqlite', '.db',
]);
const BINARY_SET = new Set(BINARY_EXTENSIONS);
// File names that are complete without an extension (lower case): a new file named so is not given .md.
// src/utils/codeLanguages.js names the same files (tests/fs-library-text.test.mjs checks that every extensionless
// name the language table knows is here).
const EXTENSIONLESS_NAMES = Object.freeze([
  'makefile', 'gnumakefile', 'dockerfile', 'containerfile', 'jenkinsfile', 'gemfile', 'rakefile', 'vagrantfile', 'brewfile', 'podfile',
  'procfile', 'pipfile', 'pkgbuild', 'buck', 'build', 'workspace', 'codeowners', 'license', 'licence', 'copying', 'notice', 'authors',
  'contributors', 'changelog', 'readme', 'todo', 'version', 'commit_editmsg', 'git-rebase-todo',
]);
const EXTENSIONLESS_SET = new Set(EXTENSIONLESS_NAMES);
const SNIFF_BYTES = 64 * 1024;                // the first chunk looked at to tell text from binary
// Not listed unless asked for: what an IDE's explorer hides by default. Version-control stores (.git, .hg,
// .svn: thousands of objects, and nothing a note-taker should rename by accident), dependency trees
// (node_modules), the file manager's own droppings (.DS_Store, Thumbs.db), and the settings / trash folders of
// the note app that may share the folder (.obsidian, .trash - not this app's: Delete goes to the system trash).
// Everything else is listed, dotfiles included (.gitignore, .env.example) - the renderer leaves those out
// itself while "Show hidden files" is off (src/utils/filesHidden.js).
// A listing that asks (list's `includeHidden`) gets these names too, and what is inside them when THAT folder
// is listed: one folder at a time, as ever. The walks of the whole tree (Find in Files, Move to Folder's
// targets, a count) and the watcher never enter them, asked or not: .git alone can hold more than the rest.
const EXCLUDED_NAMES = new Set(['.git', '.hg', '.svn', 'node_modules', '.DS_Store', 'Thumbs.db', '.obsidian', '.trash']);
const SKIPPED_DIRECTORIES = EXCLUDED_NAMES;   // (the name the first version used)
const TEMP_SUFFIX = '.jacarium-tmp';          // the atomic write's temp files
const MAX_REL_LENGTH = 1024;
const MAX_NAME_LENGTH = 255;
const LIMITS = Object.freeze({
  maxFileBytes: 32 * 1024 * 1024,   // one file read into the editor (see the header: chosen from measurement)
  maxImageBytes: 64 * 1024 * 1024,  // one image handed to the viewer
  maxPdfBytes: 128 * 1024 * 1024,   // one PDF handed to the PDF viewer
  maxAudioBytes: 128 * 1024 * 1024, // one audio file handed to the player
  hashLimitBytes: 4 * 1024 * 1024,  // up to here a file's version is the hash of its bytes; above, its stat
  maxSearchFileBytes: 16 * 1024 * 1024, // Find in Files reads files up to this size
  listChunk: 5000,                  // entries of one folder answered per call (a huge folder comes in chunks)
  maxFolders: 5000,                 // folders a whole-tree walk visits (Move to Folder targets, Find in Files, counts)
  maxDepth: 24,
  maxCount: 1000000,                // files a recursive count stops at ("at least")
  maxFind: 50,                      // files one name search answers (the "Link to file" picker shows a handful)
  maxExists: 2000,                  // paths one "are these files there" question may name
  maxSearchBytes: 128 * 1024 * 1024, // Find in Files: text read in one search
  previewFolders: 3,                // the folder-pick dialog's preview rows
  watchDebounceMs: 250,
});

class FsLibraryError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'FsLibraryError';
    this.code = code;
  }
}
const fail = (code, message) => { throw new FsLibraryError(code, message); };

const isHiddenName = (name) => name.startsWith('.');
/** The library's own bookkeeping - the atomic write's temp files: never listed, never reachable, whatever is asked. */
const isInternalName = (name) => name.endsWith(TEMP_SUFFIX);
/** A name that is not listed by default, not walked, not watched and not given to a new entry: an excluded one, or an internal one. */
const isExcludedName = (name) => EXCLUDED_NAMES.has(name) || isInternalName(name);
const isMarkdownName = (name) => MARKDOWN_EXTENSIONS.includes(path.extname(name).toLowerCase());
/** 'markdown' | 'sheet' | 'image' | 'pdf' | 'audio' | 'binary' | 'text' by the NAME alone ('text': to be proven on the bytes when it is read). */
function fileKindOf(name) {
  const ext = path.extname(String(name || '')).toLowerCase();
  if (MARKDOWN_EXTENSIONS.includes(ext)) return 'markdown';
  if (SHEET_EXTENSIONS.includes(ext)) return 'sheet';
  if (Object.prototype.hasOwnProperty.call(IMAGE_TYPES, ext)) return 'image';
  if (Object.prototype.hasOwnProperty.call(PDF_TYPES, ext)) return 'pdf';
  if (Object.prototype.hasOwnProperty.call(AUDIO_TYPES, ext)) return 'audio';
  if (BINARY_SET.has(ext)) return 'binary';
  return 'text';
}
const isImageName = (name) => fileKindOf(name) === 'image';
/** A file a viewer shows from its bytes: an image, a PDF, an audio file. */
const MEDIA_KINDS = Object.freeze({
  image: { types: IMAGE_TYPES, limit: 'maxImageBytes', noun: 'image', verb: 'show' },
  pdf: { types: PDF_TYPES, limit: 'maxPdfBytes', noun: 'PDF', verb: 'show' },
  audio: { types: AUDIO_TYPES, limit: 'maxAudioBytes', noun: 'audio file', verb: 'play' },
});
// A .webm file is a Matroska container that may hold audio alone or video: its NAME cannot say. Its tracks are
// declared near the start of the file - a TrackType element (id 0x83, one byte: 1 = video, 2 = audio) and a codec
// id ('V_VP8', 'V_VP9', 'V_AV1' ... for video, 'A_OPUS', 'A_VORBIS' for audio). Either mark of a video track in
// the head of the file makes it a video.
const WEBM_SNIFF_BYTES = 1024 * 1024;
const WEBM_VIDEO_TRACK = Buffer.from([0x83, 0x81, 0x01]);
const WEBM_VIDEO_CODECS = ['V_VP8', 'V_VP9', 'V_AV1', 'V_MPEG', 'V_THEORA', 'V_MS/VFW'].map((id) => Buffer.from(id, 'latin1'));
function webmHasVideo(head) {
  return head.includes(WEBM_VIDEO_TRACK) || WEBM_VIDEO_CODECS.some((id) => head.includes(id));
}
const isMediaName = (name) => Object.prototype.hasOwnProperty.call(MEDIA_KINDS, fileKindOf(name));
/** May this name hold text (Markdown, or anything that is not of an image or binary kind)? */
const isTextName = (name) => { const kind = fileKindOf(name); return kind === 'markdown' || kind === 'sheet' || kind === 'text'; };
const NOT_TEXT = 'This file is binary or uses an unsupported encoding. Text files in UTF-8, or in UTF-16 with a byte order mark, can be opened.';
const megabytes = (bytes) => { const mb = bytes / (1024 * 1024); return mb >= 10 ? String(Math.round(mb)) : mb.toFixed(1); };
const sha = (buffer) => crypto.createHash('sha256').update(buffer).digest('hex');

/** The segments of a relative POSIX path, or a thrown FsLibraryError('invalid-path'). '' is the root ([]). */
function parseRelative(rel) {
  if (typeof rel !== 'string') fail('invalid-path', 'The path is not text.');
  if (rel === '') return [];
  if (rel.length > MAX_REL_LENGTH) fail('invalid-path', 'The path is too long.');
  if (rel.includes('\0') || rel.includes('\\')) fail('invalid-path', 'The path contains a character that is not allowed.');
  if (rel.startsWith('/') || /^[a-zA-Z]:/.test(rel)) fail('invalid-path', 'Only paths inside the folder are allowed.');
  const segments = rel.split('/');
  for (const segment of segments) {
    if (segment === '' || segment === '.' || segment === '..') fail('invalid-path', 'Only paths inside the folder are allowed.');
    if (segment.length > MAX_NAME_LENGTH) fail('invalid-path', 'A name in the path is too long.');
    if (isInternalName(segment)) fail('invalid-path', 'That folder or file is not part of the library.');
  }
  return segments;
}

/** A single file or folder name typed by the user: one segment, nothing that is a path. */
function validName(name, { file = false } = {}) {
  if (typeof name !== 'string') fail('invalid-name', 'The name is not text.');
  const trimmed = name.trim();
  if (!trimmed) fail('invalid-name', 'The name is empty.');
  if (trimmed.length > MAX_NAME_LENGTH) fail('invalid-name', 'The name is too long.');
  // what no common file system takes, plus the separators
  if (/[\0/\\:*?"<>|]/.test(trimmed) || /[\x00-\x1f]/.test(trimmed)) fail('invalid-name', 'The name contains a character that is not allowed in file names (/ \\ : * ? " < > |).');
  if (trimmed === '.' || trimmed === '..') fail('invalid-name', 'That is not a name.');
  if (/[. ]$/.test(trimmed)) fail('invalid-name', 'The name must not end with a dot or a space.');
  if (isExcludedName(trimmed)) fail('invalid-name', 'That name is reserved (the library does not show it).');
  return file ? newFileName(trimmed) : trimmed;
}

/**
 * The name of a NEW file, from what the user typed: exactly that when it has an extension ('script.py',
 * 'config.yaml', 'notes.txt'), is a dotfile ('.env', '.gitignore') or is a well-known name that has none
 * ('Makefile', 'Dockerfile', 'LICENSE' - EXTENSIONLESS_NAMES); only a bare name with no extension at all
 * ('Plan') becomes a Markdown file ('Plan.md').
 */
function newFileName(name) {
  if (name.startsWith('.') || path.extname(name) !== '' || EXTENSIONLESS_SET.has(name.toLowerCase())) return name;
  return `${name}.md`;
}

/** '~/Notes/Jacarium' for a path under the home directory (what the UI shows). */
function displayPath(absolute, home = os.homedir()) {
  if (!absolute) return '';
  if (home && (absolute === home || absolute.startsWith(home + path.sep))) return `~${absolute.slice(home.length)}`.split(path.sep).join('/');
  return absolute;
}

const utf16BomOf = (buffer) => (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe ? 'utf16le' : buffer.length >= 2 && buffer[0] === 0xfe && buffer[1] === 0xff ? 'utf16be' : null);

/**
 * Do these FIRST bytes of a file (up to SNIFF_BYTES) look like text? UTF-16 with a BOM: yes (decodeFile proves the
 * rest). Otherwise: no NUL byte, and valid UTF-8 - a sequence cut by the end of the chunk is not an error unless
 * the chunk is the whole file (`whole`).
 */
function sniffText(chunk, { whole = false } = {}) {
  if (utf16BomOf(chunk)) return true;
  if (chunk.includes(0)) return false;
  try { new TextDecoder('utf-8', { fatal: true }).decode(chunk, { stream: !whole }); } catch { return false; }
  return true;
}

/** How many of each line ending a text holds: { crlf, lf, cr }. */
function countEndings(text) {
  let crlf = 0; let lf = 0; let cr = 0;
  for (let i = text.indexOf('\n'); i !== -1; i = text.indexOf('\n', i + 1)) { if (i > 0 && text.charCodeAt(i - 1) === 13) crlf += 1; else lf += 1; }
  for (let i = text.indexOf('\r'); i !== -1; i = text.indexOf('\r', i + 1)) { if (text.charCodeAt(i + 1) !== 10) cr += 1; }
  return { crlf, lf, cr };
}

/**
 * What the bytes of a file are: { text (LF inside), raw (the text with its own endings), encoding ('utf8' |
 * 'utf16le' | 'utf16be'), bom, eol ('\n' | '\r\n' | '\r': the ending most lines use), mixed (more than one
 * ending in use) } - or a thrown 'not-text'. Strict: every byte must decode (UTF-8, or UTF-16 after its BOM)
 * and no character may be a NUL, so what is written back from the text is the same bytes.
 */
function decodeFile(buffer) {
  const utf16 = utf16BomOf(buffer);
  const utf8Bom = !utf16 && buffer.length >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf;
  let raw = '';
  let decodedOk = true;
  try {
    if (utf16) {
      if (buffer.length % 2) decodedOk = false;
      else raw = new TextDecoder(utf16 === 'utf16le' ? 'utf-16le' : 'utf-16be', { fatal: true, ignoreBOM: true }).decode(buffer.subarray(2));
    } else {
      raw = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(utf8Bom ? buffer.subarray(3) : buffer);
    }
  } catch {
    decodedOk = false;
  }
  // (a NUL: binary data that happens to decode - and UTF-32, whose BOM starts like UTF-16 LE's)
  if (!decodedOk || raw.includes('\0')) fail('not-text', NOT_TEXT);
  const hasCr = raw.includes('\r');
  const { crlf, lf, cr } = hasCr ? countEndings(raw) : { crlf: 0, lf: 1, cr: 0 };
  // the ending most lines use (LF when none leads); a file with several keeps each line's own on a save
  const eol = crlf > lf && crlf >= cr ? '\r\n' : cr > lf && cr > crlf ? '\r' : '\n';
  const mixed = hasCr && [crlf, lf, cr].filter((n) => n > 0).length > 1;
  return { text: hasCr ? raw.replace(/\r\n?/g, '\n') : raw, raw, encoding: utf16 || 'utf8', bom: !!utf16 || utf8Bom, eol, mixed };
}

/** A string as the bytes of the file's encoding, with its BOM. */
function encodeString(string, { bom = false, encoding = 'utf8' } = {}) {
  if (encoding === 'utf16le' || encoding === 'utf16be') {
    const body = Buffer.from(string, 'utf16le');
    if (encoding === 'utf16be') body.swap16();
    return Buffer.concat([Buffer.from(encoding === 'utf16le' ? [0xff, 0xfe] : [0xfe, 0xff]), body]);   // (UTF-16 is only ever opened with its BOM)
  }
  const body = Buffer.from(string, 'utf8');
  return bom ? Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), body]) : body;
}

/** The bytes to write for editor text (LF inside), in the file's own convention: encoding, BOM, ONE line ending. */
function encodeFile(text, { bom = false, eol = '\n', encoding = 'utf8' } = {}) {
  const given = String(text);
  const normalised = given.includes('\r') ? given.replace(/\r\n?/g, '\n') : given;
  return encodeString(eol === '\n' ? normalised : normalised.replace(/\n/g, eol), { bom, encoding });
}

/**
 * The bytes to write for editor text over a file that MIXES line endings (`original`: its text as it is on
 * disk, endings and all). The editor holds LF only, so which line had which ending is read back from the
 * original: the lines the edit did not touch - the common lines at the start and at the end - keep their own
 * ending, byte for byte; the lines in between (what the user changed or typed) take the file's leading one.
 */
function encodeKeepingEndings(text, original, { bom = false, eol = '\n', encoding = 'utf8' } = {}) {
  const given = String(text);
  const lines = (given.includes('\r') ? given.replace(/\r\n?/g, '\n') : given).split('\n');
  const oldLines = []; const oldEndings = [];
  const ending = /\r\n|\r|\n/g;
  let at = 0;
  for (let m = ending.exec(original); m; m = ending.exec(original)) { oldLines.push(original.slice(at, m.index)); oldEndings.push(m[0]); at = m.index + m[0].length; }
  oldLines.push(original.slice(at));
  const most = Math.min(lines.length, oldLines.length);
  let head = 0;
  while (head < most && lines[head] === oldLines[head]) head += 1;
  let tail = 0;
  while (tail < most - head && lines[lines.length - 1 - tail] === oldLines[oldLines.length - 1 - tail]) tail += 1;
  const parts = [];
  for (let i = 0; i < lines.length; i++) {
    parts.push(lines[i]);
    if (i === lines.length - 1) break;
    // the ending AFTER line i: the original line's own when the line is one of the untouched ones
    const old = i < head ? i : i >= lines.length - tail ? oldLines.length - (lines.length - i) : -1;
    parts.push(old >= 0 && old < oldEndings.length ? oldEndings[old] : eol);
  }
  return encodeString(parts.join(''), { bom, encoding });
}

/**
 * Is this folder one the library may use as its root? Its real path, or a thrown FsLibraryError.
 * `forbidden`: directories the root must not be, contain or sit inside (the app's own profile).
 */
async function checkRoot(candidate, { forbidden = [], home = os.homedir() } = {}) {
  if (typeof candidate !== 'string' || !path.isAbsolute(candidate)) fail('invalid-root', 'Choose a folder.');
  let real;
  try { real = await fsp.realpath(candidate); } catch { fail('invalid-root', 'The folder does not exist any more.'); }
  const stat = await fsp.stat(real);
  if (!stat.isDirectory()) fail('invalid-root', 'That is not a folder.');
  if (real === path.parse(real).root) fail('invalid-root', 'The whole disk cannot be the library folder. Choose a folder inside it.');
  let realHome = home;
  try { realHome = home ? await fsp.realpath(home) : home; } catch { /* no home: nothing to compare */ }
  if (realHome && real === realHome) fail('invalid-root', 'The home folder itself cannot be the library folder. Choose a folder inside it.');
  for (const dir of forbidden) {
    if (!dir) continue;
    let realDir = dir;
    try { realDir = await fsp.realpath(dir); } catch { /* not there: compare as given */ }
    if (real === realDir || real.startsWith(realDir + path.sep) || realDir.startsWith(real + path.sep)) {
      fail('invalid-root', "Jacarium's own data folder cannot be the library folder.");
    }
  }
  try { await fsp.access(real, fs.constants.R_OK | fs.constants.W_OK); } catch { fail('invalid-root', 'Jacarium cannot read and write in that folder.'); }
  return real;
}

/**
 * The library over one root.
 * @param {{ root: string, trash: (absolutePath: string) => Promise<void>, limits?: object, log?: Function }} options
 *   root: the REAL path of the folder (checkRoot's result)
 */
function createFsLibrary({ root, trash, limits: limitOverrides = {}, log = () => {} }) {
  if (typeof root !== 'string' || !path.isAbsolute(root)) fail('invalid-root', 'No folder.');
  if (typeof trash !== 'function') throw new Error('createFsLibrary needs a trash function');
  const limits = { ...LIMITS, ...limitOverrides };
  const abs = (segments) => path.join(root, ...segments);

  /**
   * The absolute path of `rel`, proven to be inside the root: the directory holding it is, by its real path,
   * exactly root + the segments before the last (no symbolic link on the way), and the entry is not a link.
   * @param {'file'|'anyfile'|'image'|'folder'|'any'} kind   'file': a file that may hold text (not of an image or
   *   binary kind); 'image': one of IMAGE_TYPES; 'anyfile': any regular file
   * @param {boolean} mustExist
   */
  async function resolveInside(rel, { kind = 'any', mustExist = true, allowRoot = false } = {}) {
    const segments = parseRelative(rel);
    if (segments.length === 0) {
      if (!allowRoot) fail('invalid-path', 'That is the library folder itself.');
      return { absolute: root, segments, stat: await fsp.lstat(root) };
    }
    if (segments.length > limits.maxDepth) fail('invalid-path', 'The folder is nested too deeply.');
    // kind 'file': a text file (what is read and written: Markdown, or any name that is not of an image or binary
    // kind - the bytes are proven to be text when they are read); 'image': what the viewer shows; 'anyfile': any
    // regular file (what is renamed, moved, duplicated, trashed or asked for its version)
    if (kind === 'file' && !isTextName(segments[segments.length - 1])) fail('not-text', 'Only text files can be opened and saved here.');
    if (kind === 'image' && !isImageName(segments[segments.length - 1])) fail('not-image', 'That file is not an image the viewer shows.');
    if (kind === 'media' && !isMediaName(segments[segments.length - 1])) fail('not-media', 'That file is not an image, a PDF or an audio file.');
    const parent = abs(segments.slice(0, -1));
    let realParent;
    try { realParent = await fsp.realpath(parent); } catch { fail('not-found', 'The folder does not exist any more.'); }
    if (realParent !== parent) fail('outside-root', 'That path leaves the library folder.');
    const absolute = path.join(parent, segments[segments.length - 1]);
    let stat = null;
    try { stat = await fsp.lstat(absolute); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (stat && stat.isSymbolicLink()) fail('outside-root', 'Symbolic links are not part of the library.');
    if (!stat && mustExist) fail('not-found', kind === 'folder' ? 'The folder does not exist any more.' : 'The file does not exist any more.');
    if (stat && (kind === 'file' || kind === 'anyfile' || kind === 'image' || kind === 'media') && !stat.isFile()) fail('invalid-path', 'That is not a file.');
    if (stat && kind === 'folder' && !stat.isDirectory()) fail('invalid-path', 'That is not a folder.');
    return { absolute, segments, stat };
  }

  // folders first, then names in natural order ("file2" before "file10"), case ignored
  const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
  /**
   * The entries of ONE directory that the tree shows: [{ name, folder }] - excluded names and links left out, sorted.
   * `includeHidden`: the excluded names too (.git, node_modules ...); the library's own temp files never.
   */
  async function children(segments, { includeHidden = false } = {}) {
    const entries = await fsp.readdir(abs(segments), { withFileTypes: true });
    const out = [];
    const left = includeHidden ? isInternalName : isExcludedName;
    for (const entry of entries) {
      if (left(entry.name) || entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) out.push({ name: entry.name, folder: true });
      else if (entry.isFile()) out.push({ name: entry.name, folder: false });
    }
    out.sort((x, y) => (x.folder === y.folder ? collator.compare(x.name, y.name) : (x.folder ? -1 : 1)));
    return out;
  }
  // a listing that is answered in several chunks: token -> { entries, prefix, at } (dropped when read to the end, or stale)
  const openListings = new Map();
  let listingSeq = 0;
  const forgetStaleListings = () => { const now = Date.now(); for (const [token, l] of openListings) if (now - l.at > 60000) openListings.delete(token); };
  /**
   * The DIRECT children of one folder ('' = the library folder): { folder, folders: [{ path }], files: [{ path }],
   * total, next }. Nothing below them is read: a folder's own children are listed when IT is asked for (the tree
   * asks when a folder is opened). No file is stat-ed - a row needs the name and the kind only - so a folder of
   * tens of thousands of files is one readdir and one sort.
   * A very large folder is answered in chunks of `limits.listChunk` entries: `next` ({ token, offset }) is passed
   * back as `cursor` for the following chunk (the sorted entries are kept until the last chunk is read), so
   * neither the main process nor one IPC message carries the whole folder at once. Folders come first, then files,
   * each in natural name order.
   * `includeHidden` (the Files menu's "Show hidden files"): the names that are otherwise left out are listed too
   * (.git, node_modules, .DS_Store ...) - of THIS folder only, as everything else here.
   */
  async function list(folder = '', cursor = null, { includeHidden = false } = {}) {
    forgetStaleListings();
    let listing = cursor && typeof cursor === 'object' && openListings.get(cursor.token);
    // (a chunk asked for after its listing was dropped is read again, from where the caller is)
    const offset = cursor && Number.isInteger(cursor.offset) && cursor.offset >= 0 ? cursor.offset : 0;
    if (!listing) {
      const rel = typeof folder === 'string' ? folder : '';
      const segments = rel ? (await resolveInside(rel, { kind: 'folder' })).segments : [];
      listing = { entries: await children(segments, { includeHidden: includeHidden === true }), prefix: segments.length ? `${segments.join('/')}/` : '', rel: segments.join('/'), at: Date.now() };
    }
    const slice = listing.entries.slice(offset, offset + limits.listChunk);
    const end = offset + slice.length;
    let next = null;
    if (end < listing.entries.length) {
      const token = (cursor && openListings.has(cursor.token)) ? cursor.token : `l${++listingSeq}`;
      listing.at = Date.now();
      openListings.set(token, listing);
      next = { token, offset: end };
    } else if (cursor && cursor.token) {
      openListings.delete(cursor.token);
    }
    const folders = []; const files = [];
    for (const entry of slice) (entry.folder ? folders : files).push({ path: `${listing.prefix}${entry.name}` });
    return { folder: listing.rel, folders, files, total: listing.entries.length, next };
  }

  /**
   * A walk of the whole tree, one directory at a time (asynchronous: the main process keeps answering), for what
   * needs more than one folder: `onFolder(path)` and `onFile(path)` are called in listing order; a callback that
   * answers false stops the walk. Bounded by maxFolders and maxDepth (`truncated`).
   */
  async function walk(from, { onFolder, onFile } = {}) {
    const queue = [from];
    let visited = 0;
    let truncated = false;
    while (queue.length) {
      const segments = queue.shift();
      let entries;
      try { entries = await children(segments); } catch { continue; }
      for (const entry of entries) {
        const rel = [...segments, entry.name];
        if (entry.folder) {
          if (rel.length > limits.maxDepth || visited >= limits.maxFolders) { truncated = true; continue; }
          visited += 1;
          if (onFolder && (await onFolder(rel.join('/'))) === false) return { truncated, stopped: true };
          queue.push(rel);
        } else if (onFile && (await onFile(rel.join('/'))) === false) return { truncated, stopped: true };
      }
    }
    return { truncated, stopped: false };
  }
  /** Every folder's path (no files are read or stat-ed): Move to Folder's targets. { folders: [paths], truncated } */
  async function folders() {
    const out = [];
    const { truncated } = await walk([], { onFolder: (rel) => { out.push(rel); } });
    return { folders: out.sort((x, y) => collator.compare(x, y)), truncated };
  }
  /**
   * The files whose name or path matches `query`, best first, at most `limit` (the "Link to file" picker of the
   * editor): { files: [{ path }], truncated }. Names only - nothing is read or stat-ed; the names the tree hides
   * are not walked. Every word of the query must be in the path (case ignored); a name that starts with the query
   * comes before a name that contains it, and that before a match in the folders only (the same ranking as
   * src/utils/fileLinks.js searchFilePaths). An empty query answers the first files of the tree.
   */
  async function find(query, { limit = 8 } = {}) {
    const q = typeof query === 'string' ? query.trim().toLowerCase().slice(0, MAX_REL_LENGTH) : '';
    const words = q.split(/\s+/).filter(Boolean);
    const max = Math.max(1, Math.min(limits.maxFind, Number.isInteger(limit) ? limit : 8));
    const ranks = [[], [], [], []];
    let seen = 0;
    const walked = await walk([], {
      onFile: (rel) => {
        seen += 1;
        const lower = rel.toLowerCase();
        if (words.every((w) => lower.includes(w))) {
          const name = lower.slice(lower.lastIndexOf('/') + 1);
          const rank = !q || name.startsWith(q) ? 0 : name.includes(q) ? 1 : words.every((w) => name.includes(w)) ? 2 : 3;
          if (ranks[rank].length < max) ranks[rank].push(rel);
        }
        // (the best rank is full, or nothing ranks: no later file can change the answer)
        return ranks[0].length < max && seen < limits.maxCount;
      },
    });
    return { files: ranks.flat().slice(0, max).map((rel) => ({ path: rel })), truncated: walked.truncated || (walked.stopped && seen >= limits.maxCount) };
  }
  /**
   * Which of the given paths are files of the library now: { exists: { [path]: boolean } } (the [[file:...]]
   * links' "found / not found"). Each path goes through resolveInside like every other: one that is not a plain
   * path below the root, leaves it through a link, or is not a regular file is simply not there. One lstat each.
   */
  async function exists(paths) {
    const out = {};
    for (const rel of Array.isArray(paths) ? paths.slice(0, limits.maxExists) : []) {
      if (typeof rel !== 'string') continue;
      try { out[rel] = !!(await resolveInside(rel, { kind: 'anyfile', mustExist: false })).stat; } catch { out[rel] = false; }
    }
    return { exists: out };
  }
  /**
   * How many files and folders the given paths hold, recursively - for a confirmation that states the counts
   * ("1 folder with 8,170 files inside"): { files, folders, inside, capped }. `files` / `folders`: the paths
   * themselves by kind; `inside`: the files below the folders. Names only: nothing is stat-ed but the paths given.
   */
  async function count(paths) {
    let files = 0; let foldersGiven = 0; let inside = 0; let capped = false;
    for (const rel of Array.isArray(paths) ? paths.slice(0, 10000) : []) {
      let target;
      try { target = await resolveInside(rel, { kind: 'any' }); } catch { continue; }
      if (target.stat.isFile()) { files += 1; continue; }
      if (!target.stat.isDirectory()) continue;
      foldersGiven += 1;
      const result = await walk(target.segments, { onFile: () => { inside += 1; return inside < limits.maxCount; } });
      if (result.truncated || result.stopped) capped = true;
    }
    return { files, folders: foldersGiven, inside, capped };
  }

  /**
   * A big file's version: what its stat says (size, modification time to the nanosecond, inode) - never its
   * 100 MB read back and hashed. An ordinary file's version is the hash of its bytes (versionOfBytes).
   */
  async function statVersion(absolute) {
    const s = await fsp.stat(absolute, { bigint: true });
    return `stat:${s.size}:${s.mtimeNs}:${s.ino}`;
  }
  const isBig = (size) => size > limits.hashLimitBytes;
  // the conventions (BOM, line ending) of the big files read or written here: a save keeps them without
  // reading the file again. Keyed by path, valid while the file's stat version is the remembered one.
  const bigConventions = new Map();

  /** One text file: { content (LF), version, mtimeMs, size, encoding, bom, eol, mixedEol } - size-limited, text only (decodeFile). */
  async function read(rel) {
    const { absolute, stat } = await resolveInside(rel, { kind: 'file' });
    if (stat.size > limits.maxFileBytes) fail('too-large', `This file is too large to open here (${megabytes(stat.size)} MB, limit ${megabytes(limits.maxFileBytes)} MB).`);
    const before = isBig(stat.size) ? await statVersion(absolute) : null;
    const buffer = await fsp.readFile(absolute);
    // (the first chunk says "binary" at once; decodeFile then proves every byte)
    if (!sniffText(buffer.subarray(0, SNIFF_BYTES), { whole: buffer.length <= SNIFF_BYTES })) fail('not-text', NOT_TEXT);
    const decoded = decodeFile(buffer);
    let fileVersion;
    if (isBig(buffer.length)) {
      fileVersion = await statVersion(absolute);
      // (changed while it was being read: the text may be torn - read it again next time, never trust it)
      if (before && before !== fileVersion) fail('busy', 'The file is being written by another app. Try again in a moment.');
      bigConventions.set(absolute, { version: fileVersion, bom: decoded.bom, eol: decoded.eol, encoding: decoded.encoding, mixed: decoded.mixed });
    } else {
      fileVersion = sha(buffer);
    }
    return {
      path: rel, content: decoded.text, version: fileVersion, mtimeMs: Math.round(stat.mtimeMs), size: buffer.length,
      encoding: decoded.encoding, bom: decoded.bom, eol: decoded.eol === '\r\n' ? 'crlf' : decoded.eol === '\r' ? 'cr' : 'lf', mixedEol: decoded.mixed,
    };
  }

  /**
   * One image for the viewer: { path, bytes, type (from IMAGE_TYPES, by the extension), format, size, version,
   * mtimeMs }. Read-only, size-limited (maxImageBytes), the same confinement as every other path. The bytes are
   * handed over as they are: the renderer shows them in an <img> (a blob of this type), never as markup.
   */
  async function readImage(rel) {
    const { absolute, stat, segments } = await resolveInside(rel, { kind: 'image' });
    if (stat.size > limits.maxImageBytes) fail('too-large', `This image is too large to show here (${megabytes(stat.size)} MB, limit ${megabytes(limits.maxImageBytes)} MB).`);
    const before = isBig(stat.size) ? await statVersion(absolute) : null;
    const bytes = await fsp.readFile(absolute);
    const fileVersion = isBig(bytes.length) ? await statVersion(absolute) : sha(bytes);
    if (before && before !== fileVersion) fail('busy', 'The file is being written by another app. Try again in a moment.');
    const ext = path.extname(segments[segments.length - 1]).toLowerCase();
    return { path: rel, bytes, type: IMAGE_TYPES[ext], format: ext === '.jpg' || ext === '.jpeg' ? 'JPEG' : ext.slice(1).toUpperCase(), size: bytes.length, version: fileVersion, mtimeMs: Math.round(stat.mtimeMs) };
  }

  /**
   * One image, PDF or audio file for its viewer: { path, kind, bytes, type (from the kind's table, by the
   * extension), format, size, version, mtimeMs }. The same as readImage for every kind a viewer shows: read-only,
   * the same confinement, the kind's own size limit - and a message that names the size and the limit past it.
   */
  async function readMedia(rel) {
    const { absolute, stat, segments } = await resolveInside(rel, { kind: 'media' });
    const name = segments[segments.length - 1];
    const kind = fileKindOf(name);
    const media = MEDIA_KINDS[kind];
    const limit = limits[media.limit];
    if (stat.size > limit) fail('too-large', `This ${media.noun} is too large to ${media.verb} here (${megabytes(stat.size)} MB, limit ${megabytes(limit)} MB).`);
    const before = isBig(stat.size) ? await statVersion(absolute) : null;
    const bytes = await fsp.readFile(absolute);
    const fileVersion = isBig(bytes.length) ? await statVersion(absolute) : sha(bytes);
    if (before && before !== fileVersion) fail('busy', 'The file is being written by another app. Try again in a moment.');
    const ext = path.extname(name).toLowerCase();
    // (.webm is audio by its name only: one with a video track is not for the audio player)
    if (ext === '.webm' && webmHasVideo(bytes.subarray(0, WEBM_SNIFF_BYTES))) fail('not-media', 'This .webm file has a video track. Video files are not played here.');
    return { path: rel, kind, bytes, type: media.types[ext], format: ext === '.jpg' || ext === '.jpeg' ? 'JPEG' : ext.slice(1).toUpperCase(), size: bytes.length, version: fileVersion, mtimeMs: Math.round(stat.mtimeMs) };
  }

  /**
   * What a viewer file really holds, where its name does not say: 'video' for a .webm with a video track, else
   * the kind of its name. Only the head of the file is read.
   */
  async function mediaKind(rel) {
    const { absolute, stat, segments } = await resolveInside(rel, { kind: 'media' });
    const name = segments[segments.length - 1];
    const kind = fileKindOf(name);
    if (path.extname(name).toLowerCase() !== '.webm') return { path: rel, kind };
    const handle = await fsp.open(absolute, 'r');
    try {
      const head = Buffer.alloc(Math.min(stat.size, WEBM_SNIFF_BYTES));
      const { bytesRead } = await handle.read(head, 0, head.length, 0);
      return { path: rel, kind: webmHasVideo(head.subarray(0, bytesRead)) ? 'video' : kind };
    } finally { await handle.close(); }
  }

  /** The version of the file (of any kind) as it is on disk now (see read), or null when it is gone. A big file is not read. */
  async function version(rel) {
    const { absolute, stat } = await resolveInside(rel, { kind: 'anyfile', mustExist: false });
    if (!stat) return { path: rel, version: null };
    if (isBig(stat.size)) return { path: rel, version: await statVersion(absolute), mtimeMs: Math.round(stat.mtimeMs) };
    return { path: rel, version: sha(await fsp.readFile(absolute)), mtimeMs: Math.round(stat.mtimeMs) };
  }

  /** Make the folders of a relative path that are missing, one level at a time; an existing level must be a real directory. */
  async function ensureFolders(segments) {
    if (segments.length > limits.maxDepth) fail('invalid-path', 'The folder is nested too deeply.');
    for (let depth = 1; depth <= segments.length; depth++) {
      const level = abs(segments.slice(0, depth));
      let stat = null;
      try { stat = await fsp.lstat(level); } catch (error) { if (error.code !== 'ENOENT') throw error; }
      if (stat && (stat.isSymbolicLink() || !stat.isDirectory())) fail('outside-root', 'That path leaves the library folder.');
      if (!stat) await fsp.mkdir(level);
    }
  }

  /** Bytes to a temp file beside the target, flushed, then renamed over it: a reader never sees half a file. */
  async function writeAtomic(absolute, buffer, mode) {
    const temp = path.join(path.dirname(absolute), `.${path.basename(absolute)}.${crypto.randomBytes(6).toString('hex')}.jacarium-tmp`);
    let handle = null;
    try {
      handle = await fsp.open(temp, 'wx', mode == null ? 0o644 : mode & 0o777);
      await handle.writeFile(buffer);
      await handle.sync();
      await handle.close();
      handle = null;
      await fsp.rename(temp, absolute);
    } catch (error) {
      if (handle) { try { await handle.close(); } catch { /* closed */ } }
      try { await fsp.unlink(temp); } catch { /* never created, or renamed */ }   // only ever this module's own temp file
      throw error;
    }
  }

  /**
   * Save editor text over an existing file, in the file's own convention (BOM, line endings, mode).
   * expectedVersion: what the editor last read or wrote. When the file on disk is another (edited in another
   * app meanwhile) nothing is written: { ok: false, conflict: true, version } - unless force (Keep mine).
   * A file that was deleted meanwhile is a conflict too (force writes it again).
   */
  async function write(rel, content, { expectedVersion = null, force = false } = {}) {
    if (typeof content !== 'string') fail('invalid-content', 'The text is missing.');
    let target;
    try {
      target = await resolveInside(rel, { kind: 'file', mustExist: false });
    } catch (error) {
      // Keep mine for a file whose folder went away (trashed, removed by another app): the folders are made
      // again - inside the root, level by level, never through a link - and the file is written into them.
      if (!(force && error instanceof FsLibraryError && error.code === 'not-found')) throw error;
      await ensureFolders(parseRelative(rel).slice(0, -1));
      target = await resolveInside(rel, { kind: 'file', mustExist: false });
    }
    const { absolute, stat } = target;
    let convention = { bom: false, eol: '\n', encoding: 'utf8' };
    let original = null;   // the text on disk with its own endings, when the file mixes them (encodeKeepingEndings)
    const conventionOf = (decoded) => { if (decoded.mixed) original = decoded.raw; return { bom: decoded.bom, eol: decoded.eol, encoding: decoded.encoding }; };
    let mode = null;
    if (stat) {
      if (stat.size > limits.maxFileBytes) fail('too-large', 'The file on disk is too large to be replaced from the editor.');
      if (isBig(stat.size)) {
        // a big file: its stat tells whether it is still the one the editor read; its conventions are the ones
        // remembered from that read (or, for a file never read here, sampled from its first megabyte)
        const currentVersion = await statVersion(absolute);
        if (!force && expectedVersion && currentVersion !== expectedVersion) return { ok: false, conflict: true, version: currentVersion };
        const known = bigConventions.get(absolute);
        // (a big file with ONE kind of line ending, read here: nothing of it is read again. Any other - never read
        // here, or mixing its endings - is read once more, so that what is written keeps what the file has)
        if (known && known.version === currentVersion && !known.mixed) convention = { bom: known.bom, eol: known.eol, encoding: known.encoding || 'utf8' };
        else {
          try { convention = conventionOf(decodeFile(await fsp.readFile(absolute))); } catch { /* not text any more: written as plain UTF-8 */ }
        }
      } else {
        const current = await fsp.readFile(absolute);
        const currentVersion = sha(current);
        if (!force && expectedVersion && currentVersion !== expectedVersion) return { ok: false, conflict: true, version: currentVersion };
        try { convention = conventionOf(decodeFile(current)); } catch { /* not text any more: written as plain UTF-8 */ }
      }
      mode = stat.mode;
    } else if (!force) {
      return { ok: false, conflict: true, version: null, deleted: true };
    }
    const buffer = original == null ? encodeFile(content, convention) : encodeKeepingEndings(content, original, convention);
    if (buffer.length > limits.maxFileBytes) fail('too-large', 'The text is larger than the library accepts for one file.');
    await writeAtomic(absolute, buffer, mode);
    const after = await fsp.stat(absolute);
    let written;
    if (isBig(buffer.length)) {
      written = await statVersion(absolute);
      bigConventions.set(absolute, { version: written, bom: convention.bom, eol: convention.eol, encoding: convention.encoding, mixed: original != null });
    } else {
      written = sha(buffer);
      bigConventions.delete(absolute);
    }
    return { ok: true, path: rel, version: written, mtimeMs: Math.round(after.mtimeMs), size: buffer.length };
  }

  /** A name not taken yet in the folder: 'Untitled.md', 'Untitled 2.md', ... */
  async function freeName(folderAbsolute, name) {
    const ext = path.extname(name);
    const base = name.slice(0, name.length - ext.length);
    for (let n = 1; n < 1000; n++) {
      const candidate = n === 1 ? name : `${base} ${n}${ext}`;
      try { await fsp.lstat(path.join(folderAbsolute, candidate)); } catch (error) { if (error.code === 'ENOENT') return candidate; throw error; }
    }
    fail('exists', 'Too many files with that name.');
    return null;
  }

  /** A new text file in `folder` ('' = the root), named as typed (newFileName: 'Untitled' is 'Untitled.md'). Never replaces a file: the name is made unique, or 'exists'. */
  async function createFile(folder, name, content = '', { unique = true } = {}) {
    const { absolute: folderAbsolute, segments } = await resolveInside(folder, { kind: 'folder', allowRoot: true });
    let fileName = validName(name, { file: true });
    if (unique) fileName = await freeName(folderAbsolute, fileName);
    const rel = [...segments, fileName].join('/');
    const target = await resolveInside(rel, { kind: 'file', mustExist: false });
    if (target.stat) fail('exists', `"${fileName}" already exists in that folder.`);
    const buffer = encodeFile(typeof content === 'string' ? content : '', {});
    if (buffer.length > limits.maxFileBytes) fail('too-large', 'The text is larger than the library accepts for one file.');
    const handle = await fsp.open(target.absolute, 'wx', 0o644);   // 'wx': fails rather than replace
    try { await handle.writeFile(buffer); await handle.sync(); } finally { await handle.close(); }
    const stat = await fsp.stat(target.absolute);
    return { path: rel, version: sha(buffer), mtimeMs: Math.round(stat.mtimeMs), size: buffer.length };
  }

  /** A new folder `name` inside `parent` ('' = the root). */
  async function createFolder(parent, name) {
    const { segments } = await resolveInside(parent, { kind: 'folder', allowRoot: true });
    const folderName = validName(name);
    const rel = [...segments, folderName].join('/');
    const target = await resolveInside(rel, { kind: 'folder', mustExist: false });
    if (target.stat) fail('exists', `"${folderName}" already exists.`);
    await fsp.mkdir(target.absolute);
    return { path: rel };
  }

  /** Is `to` free - or the very same entry as `from` (a rename that only changes the case, where names fold)? */
  async function assertFree(fromStat, toAbsolute, label) {
    let existing = null;
    try { existing = await fsp.lstat(toAbsolute); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (existing && !(existing.ino === fromStat.ino && existing.dev === fromStat.dev)) fail('exists', `"${label}" already exists there.`);
  }

  /**
   * Rename a file or a folder in place (the same parent). Never replaces another entry. The name is used exactly as
   * typed: a rename never adds or changes an extension. `newFile`: this is the naming of a file that was just
   * created ("Untitled.md" being given its name) - then a bare name with no extension gets .md, as a new file does.
   */
  async function rename(rel, newName, { newFile = false } = {}) {
    const from = await resolveInside(rel, { kind: 'any' });
    const isFile = from.stat.isFile();
    if (!isFile && !from.stat.isDirectory()) fail('invalid-path', 'That is neither a file nor a folder.');
    const name = validName(newName, { file: isFile && newFile === true });
    const toRel = [...from.segments.slice(0, -1), name].join('/');
    if (toRel === rel) return { path: rel, from: rel, folder: !isFile };
    const to = await resolveInside(toRel, { kind: isFile ? 'anyfile' : 'folder', mustExist: false });
    await assertFree(from.stat, to.absolute, name);
    await fsp.rename(from.absolute, to.absolute);
    return { path: toRel, from: rel, folder: !isFile };
  }

  /** Move a file or a folder into another folder of the library ('' = the root), keeping its name. */
  async function move(rel, folder) {
    const from = await resolveInside(rel, { kind: 'any' });
    const isFile = from.stat.isFile();
    if (!isFile && !from.stat.isDirectory()) fail('invalid-path', 'That is neither a file nor a folder.');
    const dest = await resolveInside(folder, { kind: 'folder', allowRoot: true });
    const name = from.segments[from.segments.length - 1];
    const toRel = [...dest.segments, name].join('/');
    if (toRel === rel) return { path: rel, from: rel, folder: !isFile };
    if (!isFile && (toRel === rel || toRel.startsWith(`${rel}/`))) fail('invalid-path', 'A folder cannot be moved into itself.');
    const to = await resolveInside(toRel, { kind: isFile ? 'anyfile' : 'folder', mustExist: false });
    await assertFree(from.stat, to.absolute, name);
    await fsp.rename(from.absolute, to.absolute);
    return { path: toRel, from: rel, folder: !isFile };
  }

  /**
   * A copy of a file beside it: 'Plan (Copy).md', 'photo (Copy).png' (a free name is found when that one is
   * taken). The bytes are copied by the file system - nothing is read into the app, so any file type and size
   * can be duplicated - and the copy never replaces a file (COPYFILE_EXCL).
   */
  async function duplicate(rel) {
    const from = await resolveInside(rel, { kind: 'anyfile' });
    const name = from.segments[from.segments.length - 1];
    const ext = name.lastIndexOf('.') > 0 ? name.slice(name.lastIndexOf('.')) : '';
    const copyName = await freeName(path.dirname(from.absolute), `${name.slice(0, name.length - ext.length)} (Copy)${ext}`);
    const toRel = [...from.segments.slice(0, -1), validName(copyName)].join('/');
    const to = await resolveInside(toRel, { kind: 'anyfile', mustExist: false });
    if (to.stat) fail('exists', `"${copyName}" already exists there.`);
    await fsp.copyFile(from.absolute, to.absolute, fs.constants.COPYFILE_EXCL);
    return { path: toRel, from: rel };
  }

  /** A file or a folder (with what is in it) to the OS trash. Never the root, never an unlink. */
  async function remove(rel) {
    const target = await resolveInside(rel, { kind: 'any' });   // '' (the root) is refused by resolveInside
    const isFile = target.stat.isFile();
    if (!isFile && !target.stat.isDirectory()) fail('invalid-path', 'That is neither a file nor a folder.');
    if (target.absolute === root || !target.absolute.startsWith(root + path.sep)) fail('outside-root', 'That path leaves the library folder.');
    await trash(target.absolute);
    return { path: rel, folder: !isFile };
  }

  /** Is the file text, by its first chunk (sniffText)? Only that chunk is read. */
  async function looksLikeText(absolute, size) {
    const handle = await fsp.open(absolute, 'r');
    try {
      const chunk = Buffer.alloc(Math.min(size, SNIFF_BYTES));
      const { bytesRead } = await handle.read(chunk, 0, chunk.length, 0);
      return sniffText(chunk.subarray(0, bytesRead), { whole: size <= SNIFF_BYTES });
    } finally { await handle.close(); }
  }

  /**
   * Every TEXT file with its text, for Find in Files: [{ path, content, mtimeMs }]. Images and the binary kinds
   * are passed by on their name (nothing of them is read); a file whose first chunk is not text (a binary with
   * a text-like name) is passed by after that chunk; a text file over the size limit, or one that cannot be
   * read, is left out and counted in `skipped`. Reading stops at maxSearchBytes (`truncated`).
   */
  async function readAll() {
    const documents = [];
    let bytes = 0;
    let skipped = 0;
    let truncated = false;
    // (Find in Files reads the text files - the ones the editor opens - one after another, as the walk finds them)
    const walked = await walk([], {
      onFile: async (rel) => {
        if (!isTextName(rel)) return true;
        const absolute = abs(rel.split('/'));
        let size;
        try { size = (await fsp.stat(absolute)).size; } catch { skipped += 1; return true; }
        if (size > limits.maxSearchFileBytes) { skipped += 1; return true; }
        // (not Markdown: is it text at all? A binary is not a file the search "skipped" - it has no text)
        if (!isMarkdownName(rel)) { try { if (!(await looksLikeText(absolute, size))) return true; } catch { skipped += 1; return true; } }
        if (bytes + size > limits.maxSearchBytes) { truncated = true; return false; }
        try {
          const one = await read(rel);
          documents.push({ path: one.path, content: one.content, mtimeMs: one.mtimeMs });
          bytes += one.size;
        } catch { skipped += 1; }
        return true;
      },
    });
    if (walked.truncated) truncated = true;
    return { documents, skipped, truncated };
  }

  /**
   * Watch the folder for changes made by other apps: `onChange({ paths })` once per burst (debounced), with
   * the relative paths touched (hidden names and the atomic write's temp files left out; a rename arrives as
   * both names). The listener decides what a change means (the renderer re-reads the tree and compares the
   * open files' versions, so the app's own saves are recognised by their content, not by timing).
   * Returns stop() (stop.tree: the per-folder watcher, when that is the strategy). No dependency.
   *
   * strategy 'recursive' (macOS, Windows): fs.watch with `recursive`, one handle for the whole tree.
   * strategy 'tree' (Linux): one watch per shown folder, see electron/fs-tree-watch.cjs. Node's recursive
   * watch there takes an inotify watch for every file and folder, the excluded ones included, and goes quiet
   * about whatever is left when the system's limit is reached - or, with the limit already used up by another
   * program, throws ENOSPC at the start and is not there at all. `poll`, `pollMs`, `maxFolders` and `procRoot`
   * are that watcher's options, `retryMs` how often it tries the watches again after a limit, and
   * `onMode(watching)` is told how the folder is followed ({ mode: 'events' | 'polling', reason, ... }: see there).
   */
  function watch(onChange, { debounceMs = limits.watchDebounceMs, watchImpl = fs.watch, strategy = process.platform === 'linux' ? 'tree' : 'recursive', poll, pollMs, maxFolders, procRoot, retryMs, onMode = null } = {}) {
    let timer = null;
    let pending = new Set();
    let stopped = false;
    const flush = () => {
      timer = null;
      if (stopped || pending.size === 0) return;
      const paths = Array.from(pending);
      pending = new Set();
      try { onChange({ paths }); } catch (error) { log(`[FsLibrary] watch listener failed: ${error.message}`); }
    };
    // ('': something changed, the listener re-reads everything)
    const note = (rel) => {
      if (stopped) return;
      // (an excluded folder's churn - .git above all - and this module's temp files are nobody's news; every
      // other file is in the tree, so its coming and going is)
      if (rel && rel.split('/').some((segment) => isExcludedName(segment))) return;
      pending.add(rel);
      if (timer) clearTimeout(timer);
      timer = setTimeout(flush, debounceMs);
    };
    let close = () => {};
    let tree = null;
    try {
      if (strategy === 'tree') {
        tree = watchTree({
          root, isExcluded: isExcludedName, onPath: note, log, watchDir: watchImpl, poll,
          ...(pollMs ? { pollMs } : {}), ...(maxFolders ? { maxFolders } : {}), ...(procRoot ? { procRoot } : {}), ...(retryMs ? { retryMs } : {}),
          onMode,
        });
        close = tree.stop;
      } else {
        // no name (some platforms): something changed
        const watcher = watchImpl(root, { recursive: true, persistent: false }, (eventType, filename) => note(filename ? String(filename).split(path.sep).join('/') : ''));
        watcher.on('error', (error) => log(`[FsLibrary] watcher error: ${error.message}`));
        close = () => watcher.close();
        if (typeof onMode === 'function') { try { onMode(watchingState('events')); } catch { /* the listener's own */ } }
      }
    } catch (error) {
      log(`[FsLibrary] the folder cannot be watched: ${error.message}`);
      return () => {};
    }
    const stop = () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      try { close(); } catch { /* closed */ }
    };
    stop.tree = tree;
    return stop;
  }

  return { root, limits, list, folders, find, exists, count, walk, read, readImage, readMedia, mediaKind, version, write, createFile, createFolder, rename, move, duplicate, remove, readAll, watch, resolveInside };
}

/**
 * What the folder-pick dialog shows of a folder before it is used: how many Markdown files, and the first
 * folders with their counts ({ name, files }), the rest summed ("N more folders").
 */
async function previewFolder(realRoot, { limits: limitOverrides = {} } = {}) {
  const library = createFsLibrary({ root: realRoot, trash: async () => {}, limits: limitOverrides });
  const top = new Map();
  let rootFiles = 0;
  let totalFiles = 0;
  const walked = await library.walk([], {
    onFolder: (rel) => { const first = rel.split('/')[0]; if (!top.has(first)) top.set(first, 0); },
    onFile: (rel) => {
      if (!isMarkdownName(rel)) return;   // the preview says ".md": it counts those
      totalFiles += 1;
      const segments = rel.split('/');
      if (segments.length === 1) rootFiles += 1; else top.set(segments[0], (top.get(segments[0]) || 0) + 1);
    },
  });
  const all = Array.from(top, ([name, files]) => ({ name, files })).sort((a, b) => b.files - a.files || a.name.localeCompare(b.name));
  const shown = all.slice(0, library.limits.previewFolders);
  return { folders: shown, moreFolders: all.length - shown.length, rootFiles, totalFiles, truncated: walked.truncated };
}

module.exports = {
  MARKDOWN_EXTENSIONS, SHEET_EXTENSIONS, IMAGE_TYPES, PDF_TYPES, AUDIO_TYPES, BINARY_EXTENSIONS, SNIFF_BYTES, EXCLUDED_NAMES, SKIPPED_DIRECTORIES, LIMITS, FsLibraryError,
  EXTENSIONLESS_NAMES, newFileName, webmHasVideo,
  parseRelative, validName, displayPath, sniffText, decodeFile, encodeFile, encodeKeepingEndings, checkRoot, createFsLibrary, previewFolder,
  isMarkdownName, isImageName, isTextName, fileKindOf, isHiddenName, isExcludedName, isInternalName,
};
