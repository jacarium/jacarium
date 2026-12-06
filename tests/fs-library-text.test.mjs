#!/usr/bin/env node
/**
 * The File System library opens every TEXT file and shows images - the
 * main-process module (electron/fs-library.cjs), run for real on a temp
 * directory (fs.mkdtemp under os.tmpdir(), removed at the end; nothing else
 * on the disk is touched; synthetic fixture names only).
 *
 *   - detection is on the BYTES, not on an extension list: txt, json, yaml,
 *     py, js, css, html, a dotfile and a file without an extension open;
 *     UTF-16 with a BOM (LE and BE) opens as what it is; Latin-1, UTF-16
 *     without a BOM, UTF-32 and a binary renamed .txt are refused
 *     ('not-text': "binary or unsupported encoding"); the known binary kinds
 *     (image, pdf, archive, office, executable) are refused on their name;
 *   - saving never reformats: after an edit of a .json and a .py file every
 *     byte outside the edit is the same - odd spacing, tabs, CRLF, a UTF-8
 *     BOM, UTF-16, CR-only endings, a missing final newline, the mode; a
 *     file that MIXES line endings keeps each untouched line's own ending;
 *   - images: readImage hands the bytes and the type of png / jpg / svg (and
 *     the other formats), refuses `..`, absolute paths, symbolic links, a
 *     file that is not an image and an image over the size limit; an image
 *     is never read as text or written;
 *   - Find in Files (readAll) reads text files and not binaries;
 *   - the renderer's list of kinds (src/utils/fileKinds.js) is the main
 *     process's.
 *
 * Run:  node tests/fs-library-text.test.mjs
 */
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const lib = require(path.resolve(here, '..', 'electron', 'fs-library.cjs'));
const { createFsLibrary, FsLibraryError, sniffText, decodeFile, encodeFile, encodeKeepingEndings, fileKindOf, IMAGE_TYPES, BINARY_EXTENSIONS, LIMITS } = lib;
const kinds = await import(path.resolve(here, '..', 'src', 'utils', 'fileKinds.js'));
const languages = await import(path.resolve(here, '..', 'src', 'utils', 'codeLanguages.js'));

let failures = 0;
function check(name, pass, detail = '') {
  if (!pass) failures += 1;
  console.log(`${pass ? 'PASS' : 'FAIL'}: ${name}${pass || !detail ? '' : ` - ${String(detail).slice(0, 500)}`}`);
}
const codeOf = async (fn) => { try { await fn(); return null; } catch (error) { return error instanceof FsLibraryError ? error.code : `threw ${error && error.message}`; } };

const WORK = await fsp.realpath(await fsp.mkdtemp(path.join(os.tmpdir(), 'fs-library-text-test-')));
const ROOT = path.join(WORK, 'library');
const OUTSIDE = path.join(WORK, 'outside');
const utf16 = (text, be = false) => { const body = Buffer.from(text, 'utf16le'); if (be) body.swap16(); return Buffer.concat([Buffer.from(be ? [0xfe, 0xff] : [0xff, 0xfe]), body]); };
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360f8cfc0f01f0005050201a5e5d8a00000000049454e44ae426082', 'hex');
const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9]);
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><rect width="4" height="4"/></svg>\n');
const JSON_BYTES = Buffer.from('{\r\n\t"name":   "sample",\r\n\t"list": [1,2,3]\r\n}');   // CRLF, tabs, odd spacing, no final newline
const PY_BYTES = Buffer.from('def sample():\n    return 1   \n\n\nprint(sample())\n');   // trailing spaces, blank lines
const FIXTURE = {
  'notes.txt': Buffer.from('plain text\nsecond line\n'),
  'data.json': JSON_BYTES,
  'config.yaml': Buffer.from('name: sample\nitems:\n  - one\n  - two\n'),
  'script.py': PY_BYTES,
  'app.js': Buffer.from('const sample = 1;\n'),
  'style.css': Buffer.from('.sample { color: red; }\n'),
  'page.html': Buffer.from('<!doctype html>\n<p>sample</p>\n'),
  '.gitignore': Buffer.from('build\n'),
  'LICENSE': Buffer.from('Sample licence text\n'),
  'utf16le.txt': utf16('café 世界\r\nsecond\r\n'),
  'utf16be.txt': utf16('big endian\nsecond\n', true),
  'bom.txt': Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('with a BOM\r\nsecond\r\n')]),
  'oldmac.txt': Buffer.from('one\rtwo\rthree'),
  'mixed.txt': Buffer.from('one\r\ntwo\nthree\r\nfour\nfive\r\nsix'),
  'latin1.txt': Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x0a]),                         // "caf\xe9": not valid UTF-8
  'utf16-nobom.txt': Buffer.from('no bom', 'utf16le'),
  'utf32.txt': Buffer.from([0xff, 0xfe, 0x00, 0x00, 0x61, 0x00, 0x00, 0x00]),
  'renamed-binary.txt': Buffer.concat([Buffer.from('MZ'), Buffer.from([0x90, 0x00, 0x03, 0x00, 0x00, 0x00, 0xff, 0xfe]), Buffer.from('sample needle')]),
  'late-binary.txt': Buffer.concat([Buffer.alloc(70000, 0x61), Buffer.from([0xff, 0xfe, 0x00])]),   // text in the first chunk, not after
  'logo.png': PNG,
  'photo.jpg': JPG,
  'drawing.svg': SVG,
  'manual.pdf': Buffer.from('%PDF-1.4 sample needle\n'),
  'bundle.zip': Buffer.from([0x50, 0x4b, 0x05, 0x06, ...new Array(18).fill(0)]),
  'report.docx': Buffer.from('PK sample needle'),
  'tool.exe': Buffer.from('MZ sample needle'),
  'Docs/deep.yaml': Buffer.from('key: sample needle in yaml\n'),
};

try {
  for (const [rel, bytes] of Object.entries(FIXTURE)) {
    await fsp.mkdir(path.dirname(path.join(ROOT, rel)), { recursive: true });
    await fsp.writeFile(path.join(ROOT, rel), bytes);
  }
  await fsp.mkdir(OUTSIDE);
  await fsp.writeFile(path.join(OUTSIDE, 'secret.png'), PNG);
  await fsp.symlink(path.join(OUTSIDE, 'secret.png'), path.join(ROOT, 'link.png'));
  await fsp.symlink(OUTSIDE, path.join(ROOT, 'linked-dir'));
  const library = createFsLibrary({ root: ROOT, trash: async () => { throw new Error('the trash is not used here'); } });
  const disk = (rel) => fs.readFileSync(path.join(ROOT, rel));

  // --- detection ---------------------------------------------------------------------------------------------
  for (const rel of ['notes.txt', 'data.json', 'config.yaml', 'script.py', 'app.js', 'style.css', 'page.html', '.gitignore', 'LICENSE']) {
    const read = await library.read(rel).catch((e) => e);
    check(`a text file opens: ${rel}`, typeof read.content === 'string' && read.encoding === 'utf8' && read.content === FIXTURE[rel].toString('utf8').replace(/\r\n/g, '\n'), read.message);
  }
  const le = await library.read('utf16le.txt');
  const be = await library.read('utf16be.txt');
  check('UTF-16 LE with a BOM opens as what it is (text, encoding, CRLF)', le.content === 'café 世界\nsecond\n' && le.encoding === 'utf16le' && le.bom === true && le.eol === 'crlf', JSON.stringify(le));
  check('UTF-16 BE with a BOM opens as what it is', be.content === 'big endian\nsecond\n' && be.encoding === 'utf16be' && be.eol === 'lf', JSON.stringify(be));
  const refusedMessage = await library.read('latin1.txt').then(() => '', (e) => e.message);
  check('Latin-1 (invalid UTF-8) is refused as "binary or unsupported encoding"', await codeOf(() => library.read('latin1.txt')) === 'not-text' && /binary or uses an unsupported encoding/.test(refusedMessage), refusedMessage);
  check('UTF-16 without a BOM and UTF-32 are refused', await codeOf(() => library.read('utf16-nobom.txt')) === 'not-text' && await codeOf(() => library.read('utf32.txt')) === 'not-text');
  check('a binary renamed .txt is refused', await codeOf(() => library.read('renamed-binary.txt')) === 'not-text');
  check('a file that is text in its first chunk only is refused too (every byte is proven)', await codeOf(() => library.read('late-binary.txt')) === 'not-text');
  check('the known binary kinds are refused on their name, whatever their bytes: image, pdf, archive, office, executable', (await Promise.all(['logo.png', 'drawing.svg', 'manual.pdf', 'bundle.zip', 'report.docx', 'tool.exe'].map((rel) => codeOf(() => library.read(rel))))).every((code) => code === 'not-text'));
  check('sniffText: the first chunk decides; a character cut by the chunk\'s end is not an error unless the chunk is the file', sniffText(Buffer.from('plain')) && !sniffText(Buffer.from([0x61, 0x00])) && sniffText(Buffer.from([0x61, 0xe4, 0xb8])) && !sniffText(Buffer.from([0x61, 0xe4, 0xb8]), { whole: true }) && sniffText(utf16('x')) && !sniffText(Buffer.from([0x63, 0xe9, 0x0a])));
  check('fileKindOf: markdown, image, binary, and "text" for everything else', fileKindOf('a.md') === 'markdown' && fileKindOf('a.PNG') === 'image' && fileKindOf('a.svg') === 'image' && fileKindOf('a.zip') === 'binary' && fileKindOf('a.py') === 'text' && fileKindOf('.gitignore') === 'text' && fileKindOf('Makefile') === 'text' && fileKindOf('a.unknownext') === 'text');
  check('the renderer has the same lists of kinds as the main process', JSON.stringify([...kinds.IMAGE_EXTENSIONS].sort()) === JSON.stringify(Object.keys(IMAGE_TYPES).sort()) && JSON.stringify([...kinds.BINARY_EXTENSIONS].sort()) === JSON.stringify([...BINARY_EXTENSIONS].sort()) && ['a.md', 'b.png', 'c.pdf', 'd.py', '.env', 'Makefile', 'e.zip', 'f.wav'].every((n) => kinds.fileKindOfPath(n) === fileKindOf(n)));
  check('languages by name: YAML, Python, JSON, Plain Text, a dotfile, a Dockerfile', languages.languageOfPath('a/config.yaml').name === 'YAML' && languages.languageOfPath('script.py').name === 'Python' && languages.languageOfPath('data.json').name === 'JSON' && languages.languageOfPath('notes.txt').name === 'Plain Text' && languages.languageOfPath('.env.example').name === 'Properties' && languages.languageOfPath('Dockerfile').name === 'Dockerfile' && languages.languageOfPath('app.tsx').id === 'TSX' && languages.languageOfPath('Makefile').name === 'Makefile' && languages.languageOfPath('Makefile').highlight === false && languages.languageOfPath('conf/nginx.conf').name === 'Nginx' && languages.languageOfPath('main.tf').name === 'Terraform' && languages.languageOfPath('x.proto').name === 'ProtoBuf' && languages.languageOfPath('a.zsh').name === 'Shell Script' && languages.languageOfPath('App.vue').name === 'Vue' && languages.languageOfPath('.gitignore').name === 'Ignore' && languages.languageOfPath('q.graphql').highlight === false && languages.LANGUAGE_REGISTRY.length > 100);

  // --- saving: every byte but the edit -------------------------------------------------------------------------
  const edit = async (rel, change) => { const before = await library.read(rel); const after = change(before.content); const saved = await library.write(rel, after, { expectedVersion: before.version }); return { saved, before, after }; };
  await fsp.chmod(path.join(ROOT, 'script.py'), 0o755);
  let r = await edit('data.json', (t) => t.replace('"sample"', '"changed"'));
  check('.json: only the edited bytes change (CRLF, tabs, odd spacing, no final newline kept)', r.saved.ok && disk('data.json').equals(Buffer.from(JSON_BYTES.toString('latin1').replace('"sample"', '"changed"'), 'latin1')), JSON.stringify(disk('data.json').toString()));
  r = await edit('script.py', (t) => t.replace('return 1', 'return 2'));
  check('.py: only the edited bytes change (trailing spaces, blank lines, final newline, mode 755 kept)', r.saved.ok && disk('script.py').equals(Buffer.from(PY_BYTES.toString().replace('return 1', 'return 2'))) && (fs.statSync(path.join(ROOT, 'script.py')).mode & 0o777) === 0o755, JSON.stringify(disk('script.py').toString()));
  r = await edit('bom.txt', (t) => t.replace('second', 'changed'));
  check('a UTF-8 BOM and CRLF are kept', disk('bom.txt').equals(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('with a BOM\r\nchanged\r\n')])));
  r = await edit('utf16le.txt', (t) => t.replace('second', 'changed'));
  check('UTF-16 LE stays UTF-16 LE with its BOM and CRLF', disk('utf16le.txt').equals(utf16('café 世界\r\nchanged\r\n')));
  r = await edit('utf16be.txt', (t) => `${t}added`);
  check('UTF-16 BE stays UTF-16 BE', disk('utf16be.txt').equals(utf16('big endian\nsecond\nadded', true)));
  r = await edit('oldmac.txt', (t) => t.replace('two', 'TWO'));
  check('CR-only line endings are kept, and so is the missing final newline', (await library.read('oldmac.txt')).eol === 'cr' && disk('oldmac.txt').equals(Buffer.from('one\rTWO\rthree')));
  r = await edit('notes.txt', (t) => t.slice(0, -1));
  check('removing the final newline is the user\'s edit: nothing is added back', disk('notes.txt').equals(Buffer.from('plain text\nsecond line')));
  const mixedRead = await library.read('mixed.txt');
  check('a file that mixes line endings says so', mixedRead.mixedEol === true && mixedRead.content === 'one\ntwo\nthree\nfour\nfive\nsix');
  r = await edit('mixed.txt', (t) => t.replace('three', 'THREE'));
  check('...and keeps each untouched line\'s own ending when one line is edited', disk('mixed.txt').equals(Buffer.from('one\r\ntwo\nTHREE\r\nfour\nfive\r\nsix')), JSON.stringify(disk('mixed.txt').toString()));
  r = await edit('mixed.txt', (t) => t.replace('four\n', 'four\nnew line\n'));
  check('...a line typed in the middle takes the file\'s leading ending, the others keep theirs', disk('mixed.txt').equals(Buffer.from('one\r\ntwo\nTHREE\r\nfour\nnew line\r\nfive\r\nsix')), JSON.stringify(disk('mixed.txt').toString()));
  r = await edit('mixed.txt', (t) => t);
  check('...saving it unchanged writes the same bytes', disk('mixed.txt').equals(Buffer.from('one\r\ntwo\nTHREE\r\nfour\nnew line\r\nfive\r\nsix')));
  check('decodeFile / encodeFile round-trip every convention exactly', ['utf16le.txt', 'utf16be.txt', 'bom.txt', 'oldmac.txt', 'data.json', 'script.py'].every((rel) => { const bytes = disk(rel); const d = decodeFile(bytes); return !d.mixed && encodeFile(d.text, d).equals(bytes); }));
  check('encodeKeepingEndings: an unchanged mixed text is its own bytes', (() => { const bytes = Buffer.from('a\r\nb\nc\rd\n'); const d = decodeFile(bytes); return d.mixed && encodeKeepingEndings(d.text, d.raw, d).equals(bytes); })());
  const stale = await library.write('app.js', 'const sample = 2;\n', { expectedVersion: 'not-the-version' });
  check('the version check applies to any text file: a stale save writes nothing', stale.ok === false && stale.conflict === true && disk('app.js').equals(FIXTURE['app.js']));
  check('no temp file is left behind', !(await fsp.readdir(ROOT)).some((n) => n.endsWith('.jacarium-tmp')));
  check('a text file over the size limit is refused, never half-read', await codeOf(() => createFsLibrary({ root: ROOT, trash: async () => {}, limits: { maxFileBytes: 8 } }).read('config.yaml')) === 'too-large' && LIMITS.maxFileBytes === 32 * 1024 * 1024);

  // --- images ------------------------------------------------------------------------------------------------
  const png = await library.readImage('logo.png');
  const jpg = await library.readImage('photo.jpg');
  const svg = await library.readImage('drawing.svg');
  check('readImage: the bytes, the type from the extension, the format, the size and a version', Buffer.from(png.bytes).equals(PNG) && png.type === 'image/png' && png.format === 'PNG' && png.size === PNG.length && typeof png.version === 'string' && jpg.type === 'image/jpeg' && jpg.format === 'JPEG' && svg.type === 'image/svg+xml' && svg.format === 'SVG' && Buffer.from(svg.bytes).equals(SVG));
  check('the image formats: png, jpg, jpeg, gif, webp, svg, bmp, ico, avif', JSON.stringify(Object.keys(IMAGE_TYPES).sort()) === JSON.stringify(['.avif', '.bmp', '.gif', '.ico', '.jpeg', '.jpg', '.png', '.svg', '.webp']));
  check('readImage refuses ..', await codeOf(() => library.readImage('../outside/secret.png')) === 'invalid-path');
  check('readImage refuses an absolute path', await codeOf(() => library.readImage(path.join(OUTSIDE, 'secret.png'))) === 'invalid-path');
  check('readImage refuses a symbolic link, and a path through a linked directory', await codeOf(() => library.readImage('link.png')) === 'outside-root' && await codeOf(() => library.readImage('linked-dir/secret.png')) === 'outside-root');
  check('readImage refuses one of the library\'s own temp files and a NUL (a hidden folder is a path like any other: a missing image there is "not found")', await codeOf(() => library.readImage('.logo.png.0a1b2c.jacarium-tmp')) === 'invalid-path' && await codeOf(() => library.readImage('.git/logo.png')) === 'not-found' && await codeOf(() => library.readImage('logo.png\0.txt')) === 'invalid-path');
  check('readImage refuses a file that is not an image, and a missing one', await codeOf(() => library.readImage('notes.txt')) === 'not-image' && await codeOf(() => library.readImage('manual.pdf')) === 'not-image' && await codeOf(() => library.readImage('missing.png')) === 'not-found');
  const small = createFsLibrary({ root: ROOT, trash: async () => {}, limits: { maxImageBytes: 16 } });
  const capMessage = await small.readImage('logo.png').then(() => '', (e) => e.message);
  check('readImage refuses an image over the size limit, with a message that names it', await codeOf(() => small.readImage('logo.png')) === 'too-large' && /too large to show here \(.* MB, limit .* MB\)/.test(capMessage) && LIMITS.maxImageBytes === 64 * 1024 * 1024, capMessage);
  check('an image is never written, and never read as text', await codeOf(() => library.write('logo.png', 'text', { force: true })) === 'not-text' && await codeOf(() => library.write('drawing.svg', '<svg/>', { force: true })) === 'not-text' && await codeOf(() => library.read('drawing.svg')) === 'not-text' && disk('logo.png').equals(PNG) && disk('drawing.svg').equals(SVG));
  check('a file of any kind has a version (an outside change is seen)', (await library.version('logo.png')).version === png.version && (await library.version('missing.png')).version === null);

  // --- PDF and audio: the same confined, read-only, size-limited path as images -------------------------------------
  await fsp.writeFile(path.join(ROOT, 'tone.wav'), Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(40, 1)]));
  await fsp.writeFile(path.join(ROOT, 'song.mp3'), Buffer.from([0xff, 0xfb, 0x90, 0x00]));
  await fsp.writeFile(path.join(OUTSIDE, 'secret.pdf'), Buffer.from('%PDF-1.4 secret'));
  await fsp.symlink(path.join(OUTSIDE, 'secret.pdf'), path.join(ROOT, 'link.pdf'));
  const pdfMedia = await library.readMedia('manual.pdf');
  const wavMedia = await library.readMedia('tone.wav');
  check('readMedia: a PDF and an audio file with their kind, bytes, type and a version; an image too', pdfMedia.kind === 'pdf' && pdfMedia.type === 'application/pdf' && Buffer.from(pdfMedia.bytes).equals(FIXTURE['manual.pdf']) && wavMedia.kind === 'audio' && wavMedia.type === 'audio/wav' && wavMedia.format === 'WAV' && typeof wavMedia.version === 'string' && (await library.readMedia('song.mp3')).type === 'audio/mpeg' && (await library.readMedia('logo.png')).kind === 'image');
  check('the kinds by name: pdf, audio (mp3 m4a aac wav ogg oga opus flac weba webm) - and the renderer agrees', fileKindOf('a.pdf') === 'pdf' && ['mp3', 'm4a', 'aac', 'wav', 'ogg', 'oga', 'opus', 'flac', 'weba', 'webm'].every((e) => fileKindOf(`a.${e}`) === 'audio' && kinds.fileKindOfPath(`a.${e}`) === 'audio') && kinds.fileKindOfPath('a.PDF') === 'pdf' && fileKindOf('a.mp4') === 'binary' && JSON.stringify([...kinds.AUDIO_EXTENSIONS].sort()) === JSON.stringify(Object.keys(lib.AUDIO_TYPES).sort()));
  check('readMedia refuses .., an absolute path, a symbolic link, a linked directory, a temp file of the library', await codeOf(() => library.readMedia('../outside/secret.pdf')) === 'invalid-path' && await codeOf(() => library.readMedia(path.join(OUTSIDE, 'secret.pdf'))) === 'invalid-path' && await codeOf(() => library.readMedia('link.pdf')) === 'outside-root' && await codeOf(() => library.readMedia('linked-dir/secret.pdf')) === 'outside-root' && await codeOf(() => library.readMedia('.a.mp3.0a1b2c.jacarium-tmp')) === 'invalid-path');
  check('readMedia refuses what no viewer shows (text, an archive, an office document) and a missing file', await codeOf(() => library.readMedia('notes.txt')) === 'not-media' && await codeOf(() => library.readMedia('bundle.zip')) === 'not-media' && await codeOf(() => library.readMedia('report.docx')) === 'not-media' && await codeOf(() => library.readMedia('missing.pdf')) === 'not-found');
  const tight = createFsLibrary({ root: ROOT, trash: async () => {}, limits: { maxPdfBytes: 8, maxAudioBytes: 8 } });
  const pdfCap = await tight.readMedia('manual.pdf').then(() => '', (e) => e.message);
  const audioCap = await tight.readMedia('tone.wav').then(() => '', (e) => e.message);
  check('each kind has its own size limit, with a message that names it', /This PDF is too large to show here \(.* MB, limit .* MB\)/.test(pdfCap) && /This audio file is too large to play here/.test(audioCap) && LIMITS.maxPdfBytes === 128 * 1024 * 1024 && LIMITS.maxAudioBytes === 128 * 1024 * 1024, `${pdfCap} / ${audioCap}`);
  check('a PDF or an audio file is never read as text and never written', await codeOf(() => library.read('tone.wav')) === 'not-text' && await codeOf(() => library.write('manual.pdf', 'x', { force: true })) === 'not-text' && await codeOf(() => library.write('tone.wav', 'x', { force: true })) === 'not-text' && disk('manual.pdf').equals(FIXTURE['manual.pdf']));

  // --- .webm: audio or video by what is inside, not by the name ------------------------------------------------------
  // (the head of a Matroska file: the EBML header, then a track entry with its type and codec id)
  const webm = (trackType, codec) => Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x84, 0x42, 0x82, 0x84]), Buffer.from('webm'), Buffer.from([0x18, 0x53, 0x80, 0x67, 0x16, 0x54, 0xae, 0x6b, 0xae, 0x83, 0x81, trackType, 0x86, 0x80 + codec.length]), Buffer.from(codec), Buffer.alloc(32, 7)]);
  await fsp.writeFile(path.join(ROOT, 'voice.webm'), webm(2, 'A_OPUS'));
  await fsp.writeFile(path.join(ROOT, 'clip.webm'), webm(1, 'V_VP9'));
  check('a .webm with an audio track only is audio: mediaKind says so and readMedia hands it over', (await library.mediaKind('voice.webm')).kind === 'audio' && (await library.readMedia('voice.webm')).type === 'audio/webm' && lib.webmHasVideo(webm(2, 'A_VORBIS')) === false);
  check('a .webm with a VIDEO track is not: mediaKind says video and readMedia refuses it', (await library.mediaKind('clip.webm')).kind === 'video' && await codeOf(() => library.readMedia('clip.webm')) === 'not-media' && lib.webmHasVideo(webm(1, 'V_VP8')) === true && lib.webmHasVideo(Buffer.from('xx V_AV1 xx')) === true);
  check('mediaKind answers the name\'s kind for the others, under the same path checks', (await library.mediaKind('tone.wav')).kind === 'audio' && (await library.mediaKind('manual.pdf')).kind === 'pdf' && await codeOf(() => library.mediaKind('../outside/secret.pdf')) === 'invalid-path' && await codeOf(() => library.mediaKind('link.pdf')) === 'outside-root' && await codeOf(() => library.mediaKind('notes.txt')) === 'not-media');
  // --- new files keep the name that was typed -----------------------------------------------------------------------
  const extensionless = [...Object.keys(languages.LANGUAGE_MAPPINGS.fileNames), ...Object.keys(languages.LANGUAGE_MAPPINGS.namedOnlyFiles)].filter((name) => !name.startsWith('.') && !name.includes('.'));
  check('every extensionless file name the language table knows is a name a new file may have without .md', extensionless.length >= 10 && extensionless.every((name) => lib.EXTENSIONLESS_NAMES.includes(name)) && ['Makefile', 'Dockerfile', 'LICENSE', 'Jenkinsfile'].every((name) => lib.newFileName(name) === name), extensionless.filter((name) => !lib.EXTENSIONLESS_NAMES.includes(name)).join(','));

  // --- Find in Files -----------------------------------------------------------------------------------------
  const all = await library.readAll();
  const found = all.documents.filter((d) => d.content.includes('sample needle')).map((d) => d.path).sort();
  check('readAll finds text in a .yaml file and reads no binary (pdf, docx, exe, a binary renamed .txt, images)', JSON.stringify(found) === JSON.stringify(['Docs/deep.yaml']) && all.documents.some((d) => d.path === 'config.yaml') && all.documents.some((d) => d.path === 'utf16le.txt') && !all.documents.some((d) => /\.(png|jpg|svg|pdf|zip|docx|exe|wav|mp3|webm)$/.test(d.path) || d.path === 'renamed-binary.txt' || d.path === 'latin1.txt'), JSON.stringify(all.documents.map((d) => d.path)));
  const capped = await createFsLibrary({ root: ROOT, trash: async () => {}, limits: { maxSearchFileBytes: 20 } }).readAll();
  check('readAll keeps the per-file size skip (counted in skipped)', !capped.documents.some((d) => d.path === 'page.html') && capped.skipped >= 1 && LIMITS.maxSearchFileBytes === 16 * 1024 * 1024);
} finally {
  await fsp.rm(WORK, { recursive: true, force: true });   // this test's own temp directory
}

console.log(failures ? `\n${failures} check(s) failed` : '\nAll checks passed');
process.exit(failures ? 1 : 0);
