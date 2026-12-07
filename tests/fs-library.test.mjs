/**
 * The File System library's main-process module (electron/fs-library.cjs),
 * run for real on a temp directory (fs.mkdtemp under os.tmpdir(), removed
 * at the end; nothing else on the disk is touched).
 *
 * What this proves:
 *   - path confinement: `..`, absolute paths, backslashes, NULs, hidden
 *     segments, non-Markdown names and symbolic links (a linked file, a
 *     linked directory, a link pointing outside the root) are all refused,
 *     for reading, writing, creating, renaming, moving and deleting;
 *   - listing: folders and every regular file (any type, dotfiles too);
 *     what an explorer hides (.git, .obsidian, node_modules, .DS_Store) and
 *     symbolic links skipped, the cap reported as `truncated`;
 *   - a file that is not Markdown is listed, renamed, moved, duplicated and
 *     trashed (bytes untouched) but never read or written;
 *   - reading: size limit, UTF-8 only (UTF-16 and invalid bytes refused),
 *     BOM and line endings reported;
 *   - writing: atomic (no temp file left, the old content intact when the
 *     rename fails), the file's BOM, CRLF line endings and mode kept, front
 *     matter byte-for-byte, a conflict (the file changed or was deleted on
 *     disk) refused unless forced;
 *   - create never replaces, rename / move never replace, a case-only rename
 *     works;
 *   - delete goes to the injected trash, never unlinks, never the root;
 *   - the watcher reports outside edits (debounced, hidden and temp names
 *     left out) and stops;
 *   - the root check refuses the disk root, the home folder and the app's
 *     own data folder.
 *
 * Run:  node tests/fs-library.test.mjs
 * Exit code 0 = all checks passed, 1 = failure.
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
const { createFsLibrary, checkRoot, previewFolder, parseRelative, validName, displayPath, decodeFile, encodeFile, FsLibraryError } = lib;

let failures = 0;
function check(name, pass, detail = '') {
  if (!pass) failures += 1;
  console.log(`${pass ? 'PASS' : 'FAIL'}: ${name}${pass || !detail ? '' : ` - ${detail}`}`);
}
const codeOf = async (fn) => { try { await fn(); return null; } catch (error) { return error instanceof FsLibraryError ? error.code : `threw ${error && error.message}`; } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const WORK = await fsp.realpath(await fsp.mkdtemp(path.join(os.tmpdir(), 'fs-library-test-')));
const ROOT = path.join(WORK, 'library');
const OUTSIDE = path.join(WORK, 'outside');
const TRASH = path.join(WORK, 'trash');
const trashed = [];
const trash = async (absolute) => { trashed.push(absolute); await fsp.rename(absolute, path.join(TRASH, `${trashed.length}-${path.basename(absolute)}`)); };

try {
  await fsp.mkdir(ROOT); await fsp.mkdir(OUTSIDE); await fsp.mkdir(TRASH);
  await fsp.mkdir(path.join(ROOT, 'Runbooks', 'Deep'), { recursive: true });
  await fsp.mkdir(path.join(ROOT, 'Drafts'));
  await fsp.mkdir(path.join(ROOT, '.git'));
  await fsp.mkdir(path.join(ROOT, '.obsidian'));
  await fsp.mkdir(path.join(ROOT, 'node_modules', 'pkg'), { recursive: true });
  const FRONT = '---\ntitle: Incident triage\ntags: [ops, on-call]\nupdated: 2026-01-02T03:04\n---\n# Incident triage\nFirst 15 minutes.\n';
  await fsp.writeFile(path.join(ROOT, 'Runbooks', 'Incident triage.md'), FRONT);
  await fsp.writeFile(path.join(ROOT, 'Runbooks', 'Deep', 'Nested.markdown'), 'nested\n');
  await fsp.writeFile(path.join(ROOT, 'README.md'), 'readme\n');
  await fsp.writeFile(path.join(ROOT, 'notes.txt'), 'not markdown\n');
  // other file types and dotfiles (listed), and what an explorer hides (not listed)
  const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01, 0x02, 0xff, 0xfe, 0x00]);
  await fsp.writeFile(path.join(ROOT, 'Runbooks', 'logo.png'), PNG);
  await fsp.writeFile(path.join(ROOT, '.gitignore'), 'node_modules\n');
  await fsp.writeFile(path.join(ROOT, '.DS_Store'), 'x');
  await fsp.writeFile(path.join(ROOT, '.obsidian', 'app.json'), '{}');
  await fsp.writeFile(path.join(ROOT, '.git', 'config.md'), 'hidden\n');
  await fsp.writeFile(path.join(ROOT, 'node_modules', 'pkg', 'README.md'), 'skipped\n');
  await fsp.writeFile(path.join(OUTSIDE, 'secret.md'), 'SECRET\n');
  await fsp.symlink(path.join(OUTSIDE, 'secret.md'), path.join(ROOT, 'link.md'));
  await fsp.symlink(OUTSIDE, path.join(ROOT, 'linked-dir'));

  const library = createFsLibrary({ root: ROOT, trash });

  // --- names and relative paths ------------------------------------------------
  const refused = (rel) => { try { parseRelative(rel); return false; } catch (e) { return e.code === 'invalid-path'; } };
  check('parseRelative: a plain relative path is its segments', JSON.stringify(parseRelative('Runbooks/Incident triage.md')) === '["Runbooks","Incident triage.md"]' && parseRelative('').length === 0);
  check('parseRelative refuses .., ., empty segments, absolute paths, drive letters, backslashes, NUL, the library\'s own temp files, non-strings',
    ['../x.md', 'a/../b.md', './a.md', 'a//b.md', '/etc/passwd', 'C:/x.md', 'a\\b.md', 'a\0.md', 'a/.x.md.abc123.jacarium-tmp', '.x.jacarium-tmp/a.md', 'a/'].every(refused) && refused(42) && refused(null));
  // ("Show hidden files": what an explorer hides is a path of the library - it is LISTED only when asked for)
  check('parseRelative takes the names an explorer hides (.git, node_modules, .DS_Store ...): they are reachable, and listed only when asked',
    ['.git/config.md', 'a/.git/x', 'node_modules/x.md', '.obsidian/app.json', 'a/.DS_Store', 'a/Thumbs.db', '.trash/old.md'].every((rel) => !refused(rel)));
  check('parseRelative takes other dotfiles and any extension (they are ordinary files)', JSON.stringify(parseRelative('a/.hidden.md')) === '["a",".hidden.md"]' && JSON.stringify(parseRelative('.gitignore')) === '[".gitignore"]' && JSON.stringify(parseRelative('img/logo.png')) === '["img","logo.png"]');
  check('parseRelative refuses an over-long path', refused(`${'a/'.repeat(600)}x.md`));
  const badName = (name, options) => { try { validName(name, options); return false; } catch (e) { return e.code === 'invalid-name'; } };
  check('validName: a NEW file\'s name is what was typed - .md only for a bare name with no extension', validName('Plan', { file: true }) === 'Plan.md' && validName(' Plan.markdown ', { file: true }) === 'Plan.markdown' && validName('a.txt', { file: true }) === 'a.txt' && validName('script.py', { file: true }) === 'script.py' && validName('config.yaml', { file: true }) === 'config.yaml' && validName('archive.tar.gz', { file: true }) === 'archive.tar.gz');
  check('...and not for a dotfile or a well-known name that has no extension (Makefile, Dockerfile, LICENSE ...)', validName('.env', { file: true }) === '.env' && validName('Makefile', { file: true }) === 'Makefile' && validName('Dockerfile', { file: true }) === 'Dockerfile' && validName('LICENSE', { file: true }) === 'LICENSE' && validName('makefile', { file: true }) === 'makefile' && validName('Notes of the day', { file: true }) === 'Notes of the day.md');
  check('validName refuses separators, traversal, hidden names, control characters, trailing dots and empty names',
    ['a/b', 'a\\b', '..', '.', '', '   ', 'a:b', 'a\nb', 'name.', 'x?'].every((n) => badName(n, { file: true })) && badName('node_modules') && badName('.git') && badName('.DS_Store') && badName('x.jacarium-tmp') && badName(7));
  check('validName takes a dotfile name and leaves a non-Markdown name as typed', validName('.env.example') === '.env.example' && validName('photo.png') === 'photo.png' && validName('.hidden', { file: true }) === '.hidden');
  check('displayPath abbreviates the home folder', displayPath(path.join('/home/someone', 'Notes'), '/home/someone') === '~/Notes' && displayPath('/srv/notes', '/home/someone') === '/srv/notes');

  // --- listing -------------------------------------------------------------------
  // the listing is per folder: the DIRECT children of one folder, nothing below (a folder is listed when it is opened)
  const rootListing = await library.list();
  check('list(): the library folder\'s direct children only - folders first, then files, natural order; nothing nested', JSON.stringify(rootListing.folders.map((f) => f.path)) === JSON.stringify(['Drafts', 'Runbooks']) && JSON.stringify(rootListing.files.map((f) => f.path)) === JSON.stringify(['.gitignore', 'notes.txt', 'README.md']) && rootListing.total === 5 && rootListing.next === null && rootListing.folder === '', JSON.stringify(rootListing));
  const runbooks = await library.list('Runbooks');
  check('list(folder): that folder\'s direct children, with their paths from the root', JSON.stringify(runbooks.folders.map((f) => f.path)) === JSON.stringify(['Runbooks/Deep']) && JSON.stringify(runbooks.files.map((f) => f.path)) === JSON.stringify(['Runbooks/Incident triage.md', 'Runbooks/logo.png']) && runbooks.folder === 'Runbooks', JSON.stringify(runbooks));
  check('list: a row is a name - no file is stat-ed for the listing (no size, no time)', rootListing.files.every((f) => Object.keys(f).join() === 'path'));
  check('list refuses a folder outside, a link and a file', await codeOf(() => library.list('../outside')) === 'invalid-path' && await codeOf(() => library.list('linked-dir')) === 'outside-root' && await codeOf(() => library.list('README.md')) !== null);
  // --- hidden names: listed only when the listing asks (the Files menu's "Show hidden files") ---
  {
    const names = (part) => [...part.folders, ...part.files].map((f) => f.path);
    const asked = await library.list('', null, { includeHidden: true });
    check('list(includeHidden): the folder\'s direct children with what an explorer hides - .git, node_modules, .DS_Store - folders first; still no links', JSON.stringify(asked.folders.map((f) => f.path)) === JSON.stringify(['.git', '.obsidian', 'Drafts', 'node_modules', 'Runbooks']) && JSON.stringify(asked.files.map((f) => f.path)) === JSON.stringify(['.DS_Store', '.gitignore', 'notes.txt', 'README.md']) && asked.total === 9, JSON.stringify(asked));
    check('...and only when it is exactly true: nothing, false, "yes", 1 are the default listing', (await Promise.all([undefined, {}, { includeHidden: false }, { includeHidden: 'yes' }, { includeHidden: 1 }].map((o) => library.list('', null, o)))).every((part) => JSON.stringify(names(part)) === JSON.stringify(names(rootListing))));
    check('a hidden folder is listed when IT is asked for - one folder, nothing below it', JSON.stringify(names(await library.list('.git', null, { includeHidden: true }))) === JSON.stringify(['.git/config.md']) && JSON.stringify(names(await library.list('node_modules', null, { includeHidden: true }))) === JSON.stringify(['node_modules/pkg']));
    check('...and is reachable without the option too (a tab that is open stays usable when hidden files go off)', JSON.stringify(names(await library.list('.git'))) === JSON.stringify(['.git/config.md']) && (await library.read('.git/config.md')).content === 'hidden\n');
    await fsp.writeFile(path.join(ROOT, '.note.md.0a1b2c.jacarium-tmp'), 'half-written\n');
    const withTemp = await library.list('', null, { includeHidden: true });
    check('the library\'s own temp files are never listed, asked or not, and never reachable', !names(withTemp).some((p) => p.endsWith('.jacarium-tmp')) && !names(await library.list()).some((p) => p.endsWith('.jacarium-tmp')) && await codeOf(() => library.read('.note.md.0a1b2c.jacarium-tmp')) === 'invalid-path' && await codeOf(() => library.remove('.note.md.0a1b2c.jacarium-tmp')) === 'invalid-path');
    await fsp.rm(path.join(ROOT, '.note.md.0a1b2c.jacarium-tmp'));
    const everyFolder = await library.folders();
    check('the walks of the whole tree never enter them: Move to Folder\'s targets have no .git or node_modules', !everyFolder.folders.some((f) => /(^|\/)(\.git|node_modules)(\/|$)/.test(f)), JSON.stringify(everyFolder.folders));
    const searched = await library.readAll();
    check('...and Find in Files does not read .git or node_modules', searched.documents.length > 0 && !searched.documents.some((d) => /(^|\/)(\.git|node_modules)\//.test(d.path)), searched.documents.map((d) => d.path).join());
    const counted = await library.count(['.git']);
    check('a hidden folder can be counted (its delete confirmation)', counted.folders === 1 && counted.inside === 1, JSON.stringify(counted));
  }
  // the whole tree, walked folder by folder (what the old one-call listing answered), for the checks below
  const listing = { files: [], folders: [] };
  for (const queue = ['']; queue.length;) { const part = await library.list(queue.shift()); for (const f of part.folders) { listing.folders.push(f); queue.push(f.path); } for (const f of part.files) listing.files.push(f); }
  const filePaths = listing.files.map((f) => f.path).sort();
  check('list: every regular file, of any type, dotfiles too, nested ones too - but not what an explorer hides (.git, .obsidian, node_modules, .DS_Store) nor links', JSON.stringify(filePaths) === JSON.stringify(['.gitignore', 'README.md', 'Runbooks/Deep/Nested.markdown', 'Runbooks/Incident triage.md', 'Runbooks/logo.png', 'notes.txt']), JSON.stringify(filePaths));
  check('list: folders without hidden ones, node_modules or linked directories', JSON.stringify(listing.folders.map((f) => f.path).sort()) === JSON.stringify(['Drafts', 'Runbooks', 'Runbooks/Deep']), JSON.stringify(listing.folders));
  // a very large folder comes in chunks: no call carries the whole folder
  {
    const big = path.join(ROOT, 'Big');
    await fsp.mkdir(big);
    await Promise.all(Array.from({ length: 23 }, (_, i) => fsp.writeFile(path.join(big, `file${i + 1}.md`), '')));
    await fsp.mkdir(path.join(big, 'zz-sub'));
    const chunked = createFsLibrary({ root: ROOT, trash, limits: { listChunk: 10 } });
    const parts = []; let cursor = null; const seen = [];
    do { const part = await chunked.list('Big', cursor); parts.push(part); for (const f of [...part.folders, ...part.files]) seen.push(f.path.slice(4)); cursor = part.next; } while (cursor);
    check('list: a large folder is answered in chunks (10 + 10 + 4), each with the total, the last without a cursor', parts.length === 3 && parts.map((x) => x.folders.length + x.files.length).join() === '10,10,4' && parts.every((x) => x.total === 24) && parts[2].next === null && !!parts[0].next.token, JSON.stringify(parts.map((x) => [x.folders.length, x.files.length, x.next])));
    check('...the chunks together are the folder: folders first, then files in NATURAL order (file2 before file10), no entry twice', seen[0] === 'zz-sub' && seen[1] === 'file1.md' && seen[2] === 'file2.md' && seen[10] === 'file10.md' && seen[23] === 'file23.md' && new Set(seen).size === 24, seen.join(' '));
    const again = await chunked.list('Big', { token: 'gone', offset: 20 });
    check('a chunk asked for with a cursor that is not known any more is read again from that offset', again.files.length === 4 && again.next === null);
    const all = await library.folders();
    check('folders(): every folder\'s path (Move to Folder\'s targets), without the hidden ones', JSON.stringify(all.folders) === JSON.stringify(['Big', 'Big/zz-sub', 'Drafts', 'Runbooks', 'Runbooks/Deep']) && all.truncated === false, JSON.stringify(all));
    const counted = await library.count(['Big', 'Runbooks', 'README.md', '../outside', 'missing.md']);
    check('count(paths): the files and folders given and the files inside the folders, recursively (a delete confirmation\'s counts); paths outside are not counted', counted.files === 1 && counted.folders === 2 && counted.inside === 23 + 3 && counted.capped === false, JSON.stringify(counted));
    const cappedCount = await createFsLibrary({ root: ROOT, trash, limits: { maxCount: 5 } }).count(['Big']);
    check('count: a bounded count says so ("at least")', cappedCount.capped === true && cappedCount.inside === 5, JSON.stringify(cappedCount));
    await fsp.rm(big, { recursive: true, force: true });   // the test's own folder
  }
  const preview = await previewFolder(ROOT);
  check('previewFolder: counts the Markdown files per top folder and in all (what the dialog calls ".md")', preview.totalFiles === 3 && preview.rootFiles === 1 && preview.folders.find((f) => f.name === 'Runbooks')?.files === 2, JSON.stringify(preview));

  // --- confinement ---------------------------------------------------------------
  check('read refuses ..', await codeOf(() => library.read('../outside/secret.md')) === 'invalid-path');
  check('read refuses an absolute path', await codeOf(() => library.read(path.join(OUTSIDE, 'secret.md'))) === 'invalid-path');
  check('read refuses a symbolic link to a file outside', await codeOf(() => library.read('link.md')) === 'outside-root');
  check('read refuses a path through a linked directory', await codeOf(() => library.read('linked-dir/secret.md')) === 'outside-root');
  check('read opens a text file that is not Markdown (text is decided on the bytes), and refuses an image or a PDF by its kind', (await library.read('notes.txt')).content === 'not markdown\n' && await codeOf(() => library.read('Runbooks/logo.png')) === 'not-text' && await codeOf(() => library.read('manual.pdf')) === 'not-text');
  check('read refuses the library\'s own temp file', await codeOf(() => library.read('Runbooks/.x.md.abc123.jacarium-tmp')) === 'invalid-path');
  check('write refuses to go through a linked directory', await codeOf(() => library.write('linked-dir/secret.md', 'x', { force: true })) === 'outside-root' && fs.readFileSync(path.join(OUTSIDE, 'secret.md'), 'utf8') === 'SECRET\n');
  check('write refuses a symbolic link', await codeOf(() => library.write('link.md', 'x', { force: true })) === 'outside-root' && fs.readFileSync(path.join(OUTSIDE, 'secret.md'), 'utf8') === 'SECRET\n');
  check('createFile refuses a linked directory and a traversing folder', await codeOf(() => library.createFile('linked-dir', 'new')) === 'outside-root' && await codeOf(() => library.createFile('..', 'new')) === 'invalid-path' && !fs.existsSync(path.join(OUTSIDE, 'new.md')) && !fs.existsSync(path.join(WORK, 'new.md')));
  check('createFile refuses a name that is a path', await codeOf(() => library.createFile('', '../escape')) === 'invalid-name' && await codeOf(() => library.createFile('', 'a/b')) === 'invalid-name');
  check('move refuses a destination outside', await codeOf(() => library.move('README.md', '../outside')) === 'invalid-path' && await codeOf(() => library.move('README.md', 'linked-dir')) === 'outside-root' && fs.existsSync(path.join(ROOT, 'README.md')));
  check('rename refuses a name that is a path', await codeOf(() => library.rename('README.md', '../../escape.md')) === 'invalid-name' && fs.existsSync(path.join(ROOT, 'README.md')));
  check('remove refuses the root, .., links and paths outside', await codeOf(() => library.remove('')) === 'invalid-path' && await codeOf(() => library.remove('..')) === 'invalid-path' && await codeOf(() => library.remove('link.md')) === 'outside-root' && await codeOf(() => library.remove('linked-dir')) === 'outside-root' && trashed.length === 0);
  check('an image is never read as text or written (only listed, moved and shown); a file of any kind has a version', await codeOf(() => library.read('Runbooks/logo.png')) === 'not-text' && await codeOf(() => library.write('Runbooks/logo.png', 'text', { force: true })) === 'not-text' && await codeOf(() => library.write('manual.pdf', 'text', { force: true })) === 'not-text' && typeof (await library.version('notes.txt')).version === 'string' && typeof (await library.version('Runbooks/logo.png')).version === 'string' && fs.readFileSync(path.join(ROOT, 'Runbooks', 'logo.png')).equals(PNG) && fs.readFileSync(path.join(ROOT, 'notes.txt'), 'utf8') === 'not markdown\n');
  check('createFile names the file as typed (an extension is kept; a bare name is Markdown)', (await library.createFile('', 'data.json', '{}')).path === 'data.json' && (await library.createFile('', 'Bare name')).path === 'Bare name.md');
  await fsp.unlink(path.join(ROOT, 'data.json'));   // the test's own files
  await fsp.unlink(path.join(ROOT, 'Bare name.md'));
  // a directory swapped for a link AFTER the library was made is still refused (the check is per call)
  await fsp.mkdir(path.join(ROOT, 'Swap'));
  await fsp.writeFile(path.join(ROOT, 'Swap', 'a.md'), 'a\n');
  await fsp.rename(path.join(ROOT, 'Swap'), path.join(WORK, 'Swap-real'));
  await fsp.symlink(OUTSIDE, path.join(ROOT, 'Swap'));
  check('a folder replaced by a link is refused on the next call', await codeOf(() => library.read('Swap/secret.md')) === 'outside-root');
  await fsp.unlink(path.join(ROOT, 'Swap'));   // the test's own link

  // --- reading -------------------------------------------------------------------
  const read = await library.read('Runbooks/Incident triage.md');
  check('read: the raw text with its front matter, LF, no BOM', read.content === FRONT && read.eol === 'lf' && read.bom === false && typeof read.version === 'string' && read.version.length === 64);
  await fsp.writeFile(path.join(ROOT, 'big.md'), Buffer.alloc(2048, 0x61));
  const small = createFsLibrary({ root: ROOT, trash, limits: { maxFileBytes: 1024 } });
  check('read refuses a file over the size limit', await codeOf(() => small.read('big.md')) === 'too-large');
  check('...with a message that names the size and the limit', await small.read('big.md').then(() => '', (e) => e.message) === 'This file is too large to open here (0.0 MB, limit 0.0 MB).' && /\(\d+(\.\d)? MB, limit 32 MB\)/.test(`(1 MB, limit ${Math.round(library.limits.maxFileBytes / 1048576)} MB)`));
  await fsp.writeFile(path.join(ROOT, 'utf16.md'), Buffer.from([0xff, 0xfe, 0x61, 0x00]));
  await fsp.writeFile(path.join(ROOT, 'binary.md'), Buffer.from([0xc3, 0x28, 0xa0, 0xa1]));
  check('read opens UTF-16 with a BOM as what it is, and refuses invalid UTF-8 (never re-encoded by accident)', await library.read('utf16.md').then((f) => f.content === 'a' && f.encoding === 'utf16le' && f.bom === true, () => false) && await codeOf(() => library.read('binary.md')) === 'not-text');
  check('decodeFile / encodeFile round-trip BOM + CRLF bytes exactly', (() => { const bytes = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('a\r\nb\r\n', 'utf8')]); const d = decodeFile(bytes); return d.bom && d.eol === '\r\n' && d.text === 'a\nb\n' && encodeFile(d.text, d).equals(bytes); })());

  // --- writing -------------------------------------------------------------------
  const edited = `${FRONT}More.\n`;
  const saved = await library.write('Runbooks/Incident triage.md', edited, { expectedVersion: read.version });
  const onDisk = fs.readFileSync(path.join(ROOT, 'Runbooks', 'Incident triage.md'));
  check('write: saved, the front matter byte-for-byte, a new version', saved.ok === true && onDisk.toString('utf8') === edited && onDisk.subarray(0, Buffer.byteLength(FRONT)).equals(Buffer.from(FRONT)) && saved.version !== read.version);
  check('write: no temp file is left beside the file', fs.readdirSync(path.join(ROOT, 'Runbooks')).every((n) => !n.includes('jacarium-tmp')));
  // CRLF + BOM + mode are the file's own and are kept
  const crlfBytes = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('---\r\ntitle: W\r\n---\r\nline one\r\nline two\r\n', 'utf8')]);
  await fsp.writeFile(path.join(ROOT, 'windows.md'), crlfBytes);
  await fsp.chmod(path.join(ROOT, 'windows.md'), 0o600);
  const win = await library.read('windows.md');
  check('read: CRLF arrives as LF, the BOM is not part of the text', win.eol === 'crlf' && win.bom === true && win.content === '---\ntitle: W\n---\nline one\nline two\n');
  await library.write('windows.md', win.content, { expectedVersion: win.version });
  check('write: an unchanged text is the same bytes again (BOM, CRLF)', fs.readFileSync(path.join(ROOT, 'windows.md')).equals(crlfBytes));
  await library.write('windows.md', `${win.content}line three\n`, { expectedVersion: (await library.version('windows.md')).version });
  const winAfter = fs.readFileSync(path.join(ROOT, 'windows.md'));
  check('write: an edit keeps BOM and CRLF, and the front matter bytes', winAfter.subarray(0, crlfBytes.length).equals(crlfBytes) && winAfter.toString('utf8').endsWith('line three\r\n') && !/[^\r]\n/.test(winAfter.toString('utf8')));
  check('write: the file mode is kept', process.platform === 'win32' || (fs.statSync(path.join(ROOT, 'windows.md')).mode & 0o777) === 0o600);
  // conflict: the file changed outside since the editor read it
  const before = await library.read('README.md');
  await fsp.writeFile(path.join(ROOT, 'README.md'), 'changed by another app\n');
  const conflict = await library.write('README.md', 'mine\n', { expectedVersion: before.version });
  check('write: a file changed on disk is NOT overwritten (conflict)', conflict.ok === false && conflict.conflict === true && fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8') === 'changed by another app\n');
  const forced = await library.write('README.md', 'mine\n', { expectedVersion: before.version, force: true });
  check('write: force (Keep mine) writes it', forced.ok === true && fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8') === 'mine\n');
  await fsp.writeFile(path.join(ROOT, 'gone.md'), 'x\n');
  const gone = await library.read('gone.md');
  await fsp.unlink(path.join(ROOT, 'gone.md'));   // the test's own file
  const deletedConflict = await library.write('gone.md', 'still mine\n', { expectedVersion: gone.version });
  check('write: a file deleted on disk is a conflict too, not silently recreated', deletedConflict.ok === false && deletedConflict.deleted === true && !fs.existsSync(path.join(ROOT, 'gone.md')));
  // Keep mine for a file whose folders are gone: they are made again inside the root (never through a link)
  await library.write('Gone folder/Deeper/kept.md', 'kept text\n', { force: true });
  check('write(force): a file whose folders went away is written again, its folders re-made', fs.readFileSync(path.join(ROOT, 'Gone folder', 'Deeper', 'kept.md'), 'utf8') === 'kept text\n');
  check('write (not forced) into a folder that is gone is refused', await codeOf(() => library.write('Another gone/x.md', 'x', {})) === 'not-found' && !fs.existsSync(path.join(ROOT, 'Another gone')));
  check('write(force) never re-makes folders through a link or outside', await codeOf(() => library.write('linked-dir/New/x.md', 'x', { force: true })) === 'outside-root' && await codeOf(() => library.write('../New/x.md', 'x', { force: true })) === 'invalid-path' && fs.readdirSync(OUTSIDE).length === 1 && !fs.existsSync(path.join(WORK, 'New')));
  check('version: null for a file that is gone, the hash for one that is there', (await library.version('gone.md')).version === null && (await library.version('README.md')).version === forced.version);
  // atomic: when the rename cannot happen the old content stays and the temp file is removed
  if (process.platform !== 'win32' && process.getuid && process.getuid() !== 0) {
    await fsp.mkdir(path.join(ROOT, 'Locked'));
    await fsp.writeFile(path.join(ROOT, 'Locked', 'kept.md'), 'old\n');
    const kept = await library.read('Locked/kept.md');
    await fsp.chmod(path.join(ROOT, 'Locked'), 0o500);
    let threw = false;
    try { await library.write('Locked/kept.md', 'new\n', { expectedVersion: kept.version }); } catch { threw = true; }
    await fsp.chmod(path.join(ROOT, 'Locked'), 0o700);
    check('write: a failed write leaves the old content and no temp file', threw && fs.readFileSync(path.join(ROOT, 'Locked', 'kept.md'), 'utf8') === 'old\n' && fs.readdirSync(path.join(ROOT, 'Locked')).length === 1);
  } else {
    console.log('SKIP: failed-write atomicity (needs a non-root POSIX user)');
  }

  // --- big files: the version is the file's stat, a save does not read the file back -----------------
  {
    const big = createFsLibrary({ root: ROOT, trash, limits: { hashLimitBytes: 1024 } });
    const body = `${'x'.repeat(60)}\r\n`.repeat(100);   // 6,200 bytes, CRLF
    const bigBytes = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(body, 'utf8')]);
    await fsp.writeFile(path.join(ROOT, 'bigfile.md'), bigBytes);
    const first = await big.read('bigfile.md');
    check('a big file\'s version is its stat (size, mtime in ns, inode), not a hash of its bytes', /^stat:\d+:\d+:\d+$/.test(first.version) && first.eol === 'crlf' && first.bom === true && (await big.version('bigfile.md')).version === first.version);
    let reads = 0;
    const realReadFile = fsp.readFile;
    fsp.readFile = (...args) => { reads += 1; return realReadFile.apply(fsp, args); };
    const saved1 = await big.write('bigfile.md', `${first.content}added line\n`, { expectedVersion: first.version });
    fsp.readFile = realReadFile;
    const after = fs.readFileSync(path.join(ROOT, 'bigfile.md'));
    check('a save of a big file does not read it back (no whole-file read), keeps its BOM and CRLF, and answers the new stat version', saved1.ok && reads === 0 && after.subarray(0, bigBytes.length).equals(bigBytes) && after.toString('utf8').endsWith('added line\r\n') && /^stat:/.test(saved1.version) && saved1.version !== first.version && (await big.version('bigfile.md')).version === saved1.version);
    const saved2 = await big.write('bigfile.md', `${first.content}added line\nand another\n`, { expectedVersion: saved1.version });
    check('...and the next save follows it (the app\'s own write is not a conflict)', saved2.ok === true);
    await sleep(20);
    await fsp.writeFile(path.join(ROOT, 'bigfile.md'), Buffer.from(`${'y'.repeat(60)}\n`.repeat(100)));
    const refused = await big.write('bigfile.md', 'mine\n', { expectedVersion: saved2.version });
    check('a big file changed outside is a conflict too (its stat is another)', refused.ok === false && refused.conflict === true && fs.readFileSync(path.join(ROOT, 'bigfile.md'), 'utf8').startsWith('yyyy'));
    // a big file never read here: its conventions are sampled from its start
    await fsp.writeFile(path.join(ROOT, 'unread.md'), Buffer.from(`${'z'.repeat(60)}\r\n`.repeat(100)));
    await big.write('unread.md', 'one\ntwo\n', { force: true });
    check('a big file that was never read keeps its line endings on a forced save (sampled from its start)', fs.readFileSync(path.join(ROOT, 'unread.md'), 'utf8') === 'one\r\ntwo\r\n');
    await fsp.unlink(path.join(ROOT, 'bigfile.md')); await fsp.unlink(path.join(ROOT, 'unread.md'));   // the test's own files
  }

  // --- create, rename, move ------------------------------------------------------
  const created = await library.createFile('Drafts', 'Untitled');
  const second = await library.createFile('Drafts', 'Untitled');
  check('createFile: .md added, a second one gets a free name, nothing replaced', created.path === 'Drafts/Untitled.md' && second.path === 'Drafts/Untitled 2.md' && fs.readFileSync(path.join(ROOT, 'Drafts', 'Untitled.md'), 'utf8') === '');
  check('createFile with unique:false refuses an existing name', await codeOf(() => library.createFile('Drafts', 'Untitled', 'x', { unique: false })) === 'exists');
  const folder = await library.createFolder('', 'Talks');
  check('createFolder: created; a second one of the same name is refused', folder.path === 'Talks' && fs.statSync(path.join(ROOT, 'Talks')).isDirectory() && await codeOf(() => library.createFolder('', 'Talks')) === 'exists');
  const bare = await library.rename('Drafts/Untitled.md', 'Plan');
  check('rename uses the name exactly as typed: it never adds an extension (a Markdown file renamed "Plan" is "Plan")', bare.path === 'Drafts/Plan' && fs.existsSync(path.join(ROOT, 'Drafts', 'Plan')) && !fs.existsSync(path.join(ROOT, 'Drafts', 'Plan.md')));
  const typed = await library.rename('Drafts/Plan', 'script.py');
  check('...nor changes one: "script.py" is "script.py"; and back to .md when that is typed', typed.path === 'Drafts/script.py' && (await library.rename('Drafts/script.py', 'Untitled.md')).path === 'Drafts/Untitled.md');
  const named = await library.rename('Drafts/Untitled.md', 'Makefile', { newFile: true });
  check('naming a file that was just created (newFile): a well-known extensionless name and a typed extension are kept', named.path === 'Drafts/Makefile' && (await library.rename('Drafts/Makefile', '.env', { newFile: true })).path === 'Drafts/.env' && (await library.rename('Drafts/.env', 'Untitled.md', { newFile: true })).path === 'Drafts/Untitled.md');
  const renamed = await library.rename('Drafts/Untitled.md', 'Plan', { newFile: true });
  check('...and a bare name becomes a Markdown file (Plan.md)', renamed.path === 'Drafts/Plan.md' && renamed.from === 'Drafts/Untitled.md' && fs.existsSync(path.join(ROOT, 'Drafts', 'Plan.md')) && !fs.existsSync(path.join(ROOT, 'Drafts', 'Untitled.md')));
  check('rename never replaces another file', await codeOf(() => library.rename('Drafts/Plan.md', 'Untitled 2.md')) === 'exists' && fs.existsSync(path.join(ROOT, 'Drafts', 'Plan.md')));
  const recased = await library.rename('Drafts/Plan.md', 'plan.md');
  check('rename: a change of case only works', recased.path === 'Drafts/plan.md' && fs.readdirSync(path.join(ROOT, 'Drafts')).includes('plan.md'));
  const moved = await library.move('Drafts/plan.md', 'Talks');
  check('move: the file is in the other folder', moved.path === 'Talks/plan.md' && fs.existsSync(path.join(ROOT, 'Talks', 'plan.md')) && !fs.existsSync(path.join(ROOT, 'Drafts', 'plan.md')));
  await fsp.writeFile(path.join(ROOT, 'Drafts', 'plan.md'), 'other\n');
  check('move never replaces a file of the same name', await codeOf(() => library.move('Drafts/plan.md', 'Talks')) === 'exists' && fs.readFileSync(path.join(ROOT, 'Drafts', 'plan.md'), 'utf8') === 'other\n');
  const toRoot = await library.move('Runbooks/Deep/Nested.markdown', '');
  check('move: into the library folder itself', toRoot.path === 'Nested.markdown' && fs.existsSync(path.join(ROOT, 'Nested.markdown')));
  const folderRenamed = await library.rename('Runbooks', 'Playbooks');
  check('rename: a folder (its files come with it)', folderRenamed.folder === true && folderRenamed.path === 'Playbooks' && fs.existsSync(path.join(ROOT, 'Playbooks', 'Incident triage.md')));
  check('move: a folder cannot go into itself', await codeOf(() => library.move('Playbooks', 'Playbooks/Deep')) === 'invalid-path');
  const folderMoved = await library.move('Talks', 'Playbooks');
  check('move: a folder into another folder', folderMoved.path === 'Playbooks/Talks' && fs.existsSync(path.join(ROOT, 'Playbooks', 'Talks', 'plan.md')));

  // --- delete = trash ------------------------------------------------------------
  const removed = await library.remove('Drafts/plan.md');
  check('remove: the file went to the trash function (not unlinked)', removed.path === 'Drafts/plan.md' && trashed.length === 1 && trashed[0] === path.join(ROOT, 'Drafts', 'plan.md') && fs.readdirSync(TRASH).length === 1 && !fs.existsSync(path.join(ROOT, 'Drafts', 'plan.md')));
  await library.remove('Playbooks/Talks');
  check('remove: a folder goes to the trash with what is in it', trashed.length === 2 && fs.existsSync(path.join(TRASH, '2-Talks', 'plan.md')));

  // --- files that are not Markdown: file-system operations only, bytes untouched ---------------
  {
    const bytesAt = (...segments) => fs.readFileSync(path.join(ROOT, ...segments));
    const r1 = await library.rename('Playbooks/logo.png', 'mark.png');
    check('rename: a non-Markdown file is renamed as typed (no .md added), its bytes the same', r1.path === 'Playbooks/mark.png' && bytesAt('Playbooks', 'mark.png').equals(PNG) && !fs.existsSync(path.join(ROOT, 'Playbooks', 'logo.png')));
    const r2 = await library.rename('Playbooks/mark.png', 'mark');
    check('rename: ...also to a name without an extension (it is not made a Markdown file)', r2.path === 'Playbooks/mark' && bytesAt('Playbooks', 'mark').equals(PNG));
    await library.rename('Playbooks/mark', 'logo.png');
    const dot = await library.rename('.gitignore', '.gitignore-old');
    check('rename: a dotfile', dot.path === '.gitignore-old' && fs.existsSync(path.join(ROOT, '.gitignore-old')));
    check('rename never replaces another file, whatever its type; an excluded name is refused', await codeOf(() => library.rename('notes.txt', 'README.md')) === 'exists' && await codeOf(() => library.rename('notes.txt', '.git')) === 'invalid-name' && await codeOf(() => library.rename('notes.txt', '../notes.txt')) === 'invalid-name' && fs.readFileSync(path.join(ROOT, 'notes.txt'), 'utf8') === 'not markdown\n');
    const m1 = await library.move('Playbooks/logo.png', 'Drafts');
    check('move: a non-Markdown file into another folder', m1.path === 'Drafts/logo.png' && bytesAt('Drafts', 'logo.png').equals(PNG));
    check('move refuses a destination outside for any file type', await codeOf(() => library.move('Drafts/logo.png', '../outside')) === 'invalid-path' && await codeOf(() => library.move('Drafts/logo.png', 'linked-dir')) === 'outside-root' && fs.readdirSync(OUTSIDE).length === 1);
    const d1 = await library.duplicate('Drafts/logo.png');
    const d2 = await library.duplicate('Drafts/logo.png');
    check('duplicate: a copy beside the file with the same bytes, a free name each time, nothing replaced', d1.path === 'Drafts/logo (Copy).png' && d2.path === 'Drafts/logo (Copy) 2.png' && bytesAt('Drafts', 'logo (Copy).png').equals(PNG) && bytesAt('Drafts', 'logo (Copy) 2.png').equals(PNG) && bytesAt('Drafts', 'logo.png').equals(PNG));
    const d3 = await library.duplicate('README.md');
    const d4 = await library.duplicate('.gitignore-old');
    check('duplicate: a Markdown file and a dotfile too', d3.path === 'README (Copy).md' && fs.readFileSync(path.join(ROOT, 'README (Copy).md'), 'utf8') === fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8') && d4.path === '.gitignore-old (Copy)' && fs.existsSync(path.join(ROOT, '.gitignore-old (Copy)')));
    check('duplicate refuses a folder, a link and a path outside', await codeOf(() => library.duplicate('Drafts')) === 'invalid-path' && await codeOf(() => library.duplicate('link.md')) === 'outside-root' && await codeOf(() => library.duplicate('../outside/secret.md')) === 'invalid-path');
    const before = trashed.length;
    await library.remove('Drafts/logo (Copy).png');
    await library.remove('notes.txt');
    check('remove: non-Markdown files go to the trash function like any other', trashed.length === before + 2 && trashed[before] === path.join(ROOT, 'Drafts', 'logo (Copy).png') && !fs.existsSync(path.join(ROOT, 'notes.txt')) && fs.readdirSync(TRASH).some((n) => n.endsWith('-notes.txt')));
    await fsp.writeFile(path.join(ROOT, 'notes.txt'), 'not markdown\n');   // (the later checks watch it)
    await fsp.unlink(path.join(ROOT, 'README (Copy).md'));                  // the test's own copies
    await fsp.unlink(path.join(ROOT, '.gitignore-old (Copy)'));
  }
  const source = fs.readFileSync(path.resolve(here, '..', 'electron', 'fs-library.cjs'), 'utf8').replace(/\/\/[^\n]*/g, '');
  check('the module unlinks nothing but its own temp file and removes no directory', (source.match(/\bunlink\(/g) || []).length === 1 && /unlink\(temp\)/.test(source) && !/\brm\(|rmdir|rmSync|unlinkSync/.test(source));

  // --- Find in Files -------------------------------------------------------------
  const all = await library.readAll();
  check('readAll: the readable files with their text; unreadable ones counted', all.documents.some((d) => d.path === 'Playbooks/Incident triage.md' && d.content === edited) && all.skipped >= 1 && !all.documents.some((d) => d.path === 'binary.md') && all.documents.some((d) => d.path === 'notes.txt') && !all.documents.some((d) => /\.(png|pdf|zip)$/.test(d.path)));

  // --- watching ------------------------------------------------------------------
  const batches = [];
  const stop = library.watch((change) => batches.push(change.paths), { debounceMs: 80 });
  await sleep(250);
  await fsp.writeFile(path.join(ROOT, 'Playbooks', 'Incident triage.md'), 'edited outside\n');
  await fsp.writeFile(path.join(ROOT, '.git', 'index.md'), 'hidden change\n');
  await fsp.writeFile(path.join(ROOT, 'notes.txt'), 'not markdown, changed\n');
  // (on macOS the watcher may first deliver what happened just before it started: wait for THIS edit)
  let waited = 0;
  while (!batches.flat().includes('Playbooks/Incident triage.md') && waited < 8000) { await sleep(100); waited += 100; }
  await sleep(300);
  const seen = batches.flat();
  check('watch: an outside edit of a Markdown file is reported', seen.includes('Playbooks/Incident triage.md'), JSON.stringify(batches));
  check('watch: a change of any listed file is reported (the tree shows them all); an excluded folder\'s churn is not', seen.includes('notes.txt') && !seen.some((p) => p.startsWith('.git/')), JSON.stringify(batches));
  batches.length = 0;
  await library.write('README.md', 'via the library\n', { force: true });
  waited = 0;
  while (!batches.flat().includes('README.md') && waited < 5000) { await sleep(100); waited += 100; }
  check("watch: the atomic write's temp file is never reported", batches.flat().every((p) => !p.includes('jacarium-tmp')), JSON.stringify(batches));
  stop();
  batches.length = 0;
  await fsp.writeFile(path.join(ROOT, 'README.md'), 'after stop\n');
  await sleep(400);
  check('watch: nothing after stop()', batches.length === 0);
  // debounce with a stand-in watcher: a burst is one batch
  let emit = null;
  const fakeWatch = (_root, _options, listener) => { emit = listener; return { on() {}, close() {} }; };
  const bursts = [];
  const stopFake = library.watch((change) => bursts.push(change.paths), { debounceMs: 40, watchImpl: fakeWatch, strategy: 'recursive' });
  emit('change', 'a.md'); emit('change', 'a.md'); emit('rename', path.join('Sub', 'b.md')); emit('change', '.hidden.md'); emit('change', 'x.png');
  emit('change', path.join('.git', 'index')); emit('change', path.join('node_modules', 'pkg', 'index.js')); emit('change', '.a.md.0a1b2c.jacarium-tmp'); emit('change', '.DS_Store');
  await sleep(150);
  check('watch: a burst is one debounced batch of distinct paths', bursts.length === 1 && JSON.stringify(bursts[0].sort()) === JSON.stringify(['.hidden.md', 'Sub/b.md', 'a.md', 'x.png']), JSON.stringify(bursts));
  stopFake();

  // --- watching on Linux: one watch per shown folder (electron/fs-tree-watch.cjs) ---
  // (Node's recursive watch on Linux takes an inotify watch per file and folder, .git and node_modules
  // included, and goes quiet when the system's limit is reached. The strategy is run here on any OS: the
  // folders are real - a temp directory - and the per-folder watch is a stand-in the test fires by hand.)
  {
    const TREE = path.join(WORK, 'tree');
    for (const dir of ['Sub/Deep', '.git/objects', 'node_modules/pkg', '.config']) await fsp.mkdir(path.join(TREE, ...dir.split('/')), { recursive: true });
    for (const file of ['a.md', 'Sub/b.md', 'Sub/Deep/c.md', '.git/objects/x', 'node_modules/pkg/index.js', '.config/s.txt']) await fsp.writeFile(path.join(TREE, ...file.split('/')), 'x\n');
    const logs = [];
    const treeLibrary = createFsLibrary({ root: TREE, trash, log: (line) => logs.push(line) });
    const live = new Map();     // absolute folder -> its listener
    const asked = [];           // the options every watch was asked with
    let room = Infinity;        // how many watches the "system" still gives
    const dirWatch = (absolute, options, listener) => {
      asked.push(options);
      if (live.size >= room) throw Object.assign(new Error('ENOSPC: System limit for number of file watchers reached'), { code: 'ENOSPC' });
      live.set(absolute, listener);
      return { on() {}, close() { if (live.get(absolute) === listener) live.delete(absolute); } };
    };
    const at = (rel) => live.get(rel ? path.join(TREE, ...rel.split('/')) : TREE);
    const liveFolders = () => Array.from(live.keys(), (absolute) => path.relative(TREE, absolute).split(path.sep).join('/')).sort();
    const got = [];
    const settle = async (wanted) => { for (let waited = 0; waited < 3000 && !wanted.every((p) => got.flat().includes(p)); waited += 20) await sleep(20); await sleep(120); };

    const stopTree = treeLibrary.watch((change) => got.push(change.paths), { debounceMs: 30, strategy: 'tree', watchImpl: dirWatch, poll: false });
    await stopTree.tree.ready();
    check('tree watch: one watch per shown folder - none in .git or node_modules, none per file, none recursive',
      JSON.stringify(liveFolders()) === JSON.stringify(['', '.config', 'Sub', 'Sub/Deep']) && asked.every((o) => !o.recursive && o.persistent === false), JSON.stringify(liveFolders()));

    at('')('change', 'a.md'); at('Sub')('change', 'b.md'); at('Sub/Deep')('change', 'c.md'); at('')('change', '.git'); at('')('rename', 'node_modules'); at('Sub')('change', '.b.md.0a1b2c.jacarium-tmp');
    await settle(['Sub/Deep/c.md']);
    check('tree watch: a folder\'s event is reported with its path from the root; excluded names are not', JSON.stringify(got.flat().sort()) === JSON.stringify(['Sub/Deep/c.md', 'Sub/b.md', 'a.md']), JSON.stringify(got));

    // a folder that appears - already filled, as `mkdir -p x/y && echo > x/y/f` leaves it - is watched and what is in it reported
    got.length = 0;
    await fsp.mkdir(path.join(TREE, 'New', 'Inner', '.git'), { recursive: true });
    await fsp.writeFile(path.join(TREE, 'New', 'Inner', 'n.md'), 'n\n');
    at('')('rename', 'New');
    await settle(['New/Inner/n.md']);
    check('tree watch: a new folder gets its watches, and what it already holds is reported', ['New', 'New/Inner', 'New/Inner/n.md'].every((p) => got.flat().includes(p)) && liveFolders().includes('New') && liveFolders().includes('New/Inner') && !liveFolders().some((p) => p.includes('.git')), JSON.stringify([got, liveFolders()]));
    got.length = 0;
    at('New/Inner')('change', 'n.md');
    await settle(['New/Inner/n.md']);
    check('tree watch: a later change in the new folder is reported', got.flat().includes('New/Inner/n.md'), JSON.stringify(got));

    // a renamed folder: the watches under the old name are closed (they would report the old path), the new name is watched
    got.length = 0;
    const oldSub = at('Sub');
    await fsp.rename(path.join(TREE, 'Sub'), path.join(TREE, 'Moved'));
    at('')('rename', 'Sub'); at('')('rename', 'Moved');
    await settle(['Sub', 'Moved/Deep/c.md']);
    check('tree watch: a renamed folder is followed (old watches closed, new ones set, both names reported)',
      ['Sub', 'Moved', 'Moved/b.md', 'Moved/Deep/c.md'].every((p) => got.flat().includes(p)) && JSON.stringify(liveFolders()) === JSON.stringify(['', '.config', 'Moved', 'Moved/Deep', 'New', 'New/Inner']), JSON.stringify([got, liveFolders()]));
    got.length = 0;
    oldSub('change', 'b.md'); at('Moved')('change', 'b.md');
    await settle(['Moved/b.md']);
    check('tree watch: nothing is reported under the old name any more', JSON.stringify(got.flat()) === JSON.stringify(['Moved/b.md']), JSON.stringify(got));

    // a folder that goes (this test's own temp folder: moved away, as the trash does)
    got.length = 0;
    await fsp.rename(path.join(TREE, 'New'), path.join(WORK, 'tree-gone'));
    at('')('rename', 'New');
    await settle(['New']);
    check('tree watch: a removed folder loses its watches', got.flat().includes('New') && JSON.stringify(liveFolders()) === JSON.stringify(['', '.config', 'Moved', 'Moved/Deep']), JSON.stringify([got, liveFolders()]));

    stopTree();
    check('tree watch: stop() closes every watch', live.size === 0, JSON.stringify(liveFolders()));
    check('tree watch: nothing was logged while every watch could be had', logs.length === 0, JSON.stringify(logs));

    // the system's limit: said once, never thrown, and the folder is compared every few seconds instead
    room = 2;
    got.length = 0;
    const stopFull = treeLibrary.watch((change) => got.push(change.paths), { debounceMs: 30, strategy: 'tree', watchImpl: dirWatch, pollMs: 60 });
    await stopFull.tree.ready();
    await sleep(250);   // (the first look is what later ones are compared with)
    check('tree watch: at the limit the watches that could be had stay, the reason is logged once, comparing starts',
      live.size === 2 && logs.filter((line) => line.includes('ENOSPC')).length === 1 && logs.length === 1 && stopFull.tree.polling() === true && got.length === 0, JSON.stringify([liveFolders(), logs, got]));
    const unwatched = ['.config', 'Moved', 'Moved/Deep'].find((rel) => !liveFolders().includes(rel));
    await fsp.writeFile(path.join(TREE, ...unwatched.split('/'), 'late.md'), 'late\n');
    await fsp.rename(path.join(TREE, 'a.md'), path.join(TREE, 'a2.md'));
    await settle([`${unwatched}/late.md`, 'a.md', 'a2.md']);
    check('tree watch: a change in a folder that got no watch is found by comparing (new, renamed, gone)', [`${unwatched}/late.md`, 'a.md', 'a2.md'].every((p) => got.flat().includes(p)) && !got.flat().some((p) => /(^|\/)(\.git|node_modules)(\/|$)/.test(p)), JSON.stringify(got));
    stopFull();
    got.length = 0;
    await fsp.writeFile(path.join(TREE, 'after-stop.md'), 'x\n');
    await sleep(300);
    check('tree watch: nothing is compared or reported after stop()', got.length === 0 && live.size === 0, JSON.stringify(got));

    // No watch at all: the user's inotify INSTANCES are used up (fs.inotify.max_user_instances, 128 by default and
    // shared by every program of the session), so the very first watch is refused with EMFILE. Before, the
    // watcher was simply not there - "Watch the folder" on, nothing said in a packaged build, the tree never
    // following. Now the folder is compared instead, and `touch` - a new EMPTY file, or only a new modification
    // time on an existing one - is found.
    room = 0;
    logs.length = 0;
    got.length = 0;
    const refuse = (absolute) => { throw Object.assign(new Error(`EMFILE: too many open files, watch '${absolute}'`), { code: 'EMFILE' }); };
    const stopNone = treeLibrary.watch((change) => got.push(change.paths), { debounceMs: 30, strategy: 'tree', watchImpl: refuse, pollMs: 60 });
    await sleep(250);
    check('tree watch: when not even the folder itself can be watched (EMFILE) nothing throws, the log names the limit once, comparing starts',
      typeof stopNone === 'function' && stopNone.tree.watched().length === 0 && stopNone.tree.polling() === true && logs.length === 1 && /EMFILE/.test(logs[0]) && /max_user_instances/.test(logs[0]), JSON.stringify(logs));
    await fsp.writeFile(path.join(TREE, 'touched-new.md'), '');   // `touch touched-new.md`
    const later = new Date(Date.now() + 5000);
    await fsp.utimes(path.join(TREE, 'a2.md'), later, later);     // `touch a2.md`
    await settle(['touched-new.md', 'a2.md']);
    check('tree watch: without any watch, a new empty file and a touched file are still reported', got.flat().includes('touched-new.md') && got.flat().includes('a2.md'), JSON.stringify(got));
    stopNone();

    // The watch limit already used up when the app starts (another program - an IDE - holds nearly all of
    // fs.inotify.max_user_watches): the FIRST watch, the folder's own, is refused with ENOSPC. Said once, with
    // the limit and who holds it (read from /proc - here a stand-in directory of this test), then compared.
    {
      const PROC = path.join(WORK, 'proc');
      await fsp.mkdir(path.join(PROC, 'sys', 'fs', 'inotify'), { recursive: true });
      await fsp.writeFile(path.join(PROC, 'sys', 'fs', 'inotify', 'max_user_watches'), '558260\n');
      const fakeProcess = async (pid, name, watchCounts) => {
        await fsp.mkdir(path.join(PROC, pid, 'fd'), { recursive: true });
        await fsp.mkdir(path.join(PROC, pid, 'fdinfo'));
        await fsp.writeFile(path.join(PROC, pid, 'comm'), `${name}\n`);
        await fsp.symlink('/dev/null', path.join(PROC, pid, 'fd', '0'));
        for (const [index, count] of watchCounts.entries()) {
          const fd = String(7 + index);
          await fsp.symlink('anon_inode:inotify', path.join(PROC, pid, 'fd', fd));
          await fsp.writeFile(path.join(PROC, pid, 'fdinfo', fd), `pos:\t0\nflags:\t02004000\nmnt_id:\t16\nino:\t1057\n${'inotify wd:1 ino:2 sdev:3 mask:fc6 ignored_mask:0 fhandle-bytes:8 fhandle-type:1 f_handle:00\n'.repeat(count)}`);
        }
      };
      await fakeProcess('4242', 'editor', [7, 3]);
      await fakeProcess('4343', 'indexer', [2]);
      await fsp.mkdir(path.join(PROC, 'self'));   // (not a process: passed by)
      const { inotifyUsage, limitDetail } = require(path.resolve(here, '..', 'electron', 'fs-tree-watch.cjs'));
      const usage = await inotifyUsage({ procRoot: PROC });
      check('inotifyUsage: the watches and instances of the user\'s programs, and who holds most', JSON.stringify(usage) === JSON.stringify({ watches: 12, instances: 3, top: { name: 'editor', watches: 10, instances: 2 }, complete: true }), JSON.stringify(usage));
      check('inotifyUsage / limitDetail never throw: no /proc gives null, and a line with the setting\'s name only',
        (await inotifyUsage({ procRoot: path.join(WORK, 'no-proc') })) === null && (await limitDetail('ENOSPC', { procRoot: path.join(WORK, 'no-proc') })) === ' (ENOSPC; fs.inotify.max_user_watches)'
        && (await limitDetail('ENOSPC', { procRoot: PROC, usage: () => { throw new Error('unreadable'); } })) === ' (ENOSPC; fs.inotify.max_user_watches = 558260)' && (await limitDetail('ENFILE')) === ' (ENFILE)');

      logs.length = 0;
      got.length = 0;
      let calls = 0;
      const full = (absolute) => { calls += 1; throw Object.assign(new Error(`ENOSPC: System limit for number of file watchers reached, watch '${absolute}'`), { code: 'ENOSPC' }); };
      const stopFullAtStart = treeLibrary.watch((change) => got.push(change.paths), { debounceMs: 30, strategy: 'tree', watchImpl: full, pollMs: 60, procRoot: PROC });
      await sleep(300);
      check('tree watch: the limit already used up at the start (ENOSPC on the first watch) - no throw, said once with the limit and its holder, comparing starts',
        calls === 1 && stopFullAtStart.tree.watched().length === 0 && stopFullAtStart.tree.polling() === true && logs.length === 1
        && logs[0] === "[FsLibrary] the folder cannot be watched: the system's file watch limit is reached (ENOSPC; fs.inotify.max_user_watches = 558260; 12 in use by your programs, 10 of them by editor); Files checks the folder every few seconds instead", JSON.stringify(logs));
      await fsp.writeFile(path.join(TREE, 'touched-at-limit.md'), '');
      await settle(['touched-at-limit.md']);
      check('tree watch: ...and a new empty file is found by comparing', got.flat().includes('touched-at-limit.md') && logs.length === 1, JSON.stringify([got, logs]));
      stopFullAtStart();

      // What the window is told (onMode), and the way back: the watches are tried again every retryMs; once
      // they can be had the folder is watched, the comparing ends and the mode says 'events' again.
      room = Infinity;
      logs.length = 0;
      got.length = 0;
      const modes = [];
      let free = false;
      let refused = 0;
      const fullUntilFreed = (absolute, options, listener) => {
        if (!free) { refused += 1; throw Object.assign(new Error(`ENOSPC: System limit for number of file watchers reached, watch '${absolute}'`), { code: 'ENOSPC' }); }
        return dirWatch(absolute, options, listener);
      };
      const stopRecovering = treeLibrary.watch((change) => got.push(change.paths), { debounceMs: 30, strategy: 'tree', watchImpl: fullUntilFreed, pollMs: 60, retryMs: 100, procRoot: PROC, onMode: (watching) => modes.push(watching) });
      await sleep(450);
      check('tree watch: onMode says "polling" at once with the reason, then again with the limit, what is in use and who holds most',
        modes.length === 2 && JSON.stringify(modes[0]) === JSON.stringify({ mode: 'polling', reason: 'limit-watches', setting: null, max: null, inUse: null, holder: null })
        && JSON.stringify(modes[1]) === JSON.stringify({ mode: 'polling', reason: 'limit-watches', setting: 'fs.inotify.max_user_watches', max: 558260, inUse: 12, holder: { name: 'editor', count: 10 } }), JSON.stringify(modes));
      check('tree watch: while the limit lasts the watches are tried again, quietly (one log line, the mode unchanged)', refused >= 3 && logs.length === 1 && modes.length === 2 && stopRecovering.tree.polling() === true, JSON.stringify([refused, logs, modes.length]));
      free = true;
      for (let waited = 0; waited < 4000 && modes[modes.length - 1].mode !== 'events'; waited += 20) await sleep(20);
      await sleep(150);
      check('tree watch: the limit gone - every shown folder gets its watch, the comparing ends, onMode says "events", the log says so once',
        JSON.stringify(modes[modes.length - 1]) === JSON.stringify({ mode: 'events', reason: null, setting: null, max: null, inUse: null, holder: null }) && modes.length === 3
        && stopRecovering.tree.polling() === false && JSON.stringify(liveFolders()) === JSON.stringify(['', '.config', 'Moved', 'Moved/Deep'])
        && logs.length === 2 && logs[1] === '[FsLibrary] the folder is watched again: the limit is no longer reached', JSON.stringify([modes, liveFolders(), logs]));
      check('tree watch: ...and the listener is told to read everything again (what changed between the last look and the first watch)', got.flat().includes(''), JSON.stringify(got));
      got.length = 0;
      at('')('change', 'a2.md');
      await settle(['a2.md']);
      await fsp.writeFile(path.join(TREE, 'unseen-without-event.md'), '');
      await sleep(300);
      check('tree watch: after that, events are what is reported - nothing is compared any more', got.flat().includes('a2.md') && !got.flat().includes('unseen-without-event.md'), JSON.stringify(got));
      stopRecovering();
      check('tree watch: stop() after a recovery closes every watch and ends the retries', live.size === 0);
      // a folder that could be watched from the start says so, once
      const calm = [];
      const stopCalm = treeLibrary.watch(() => {}, { debounceMs: 30, strategy: 'tree', watchImpl: dirWatch, poll: false, onMode: (watching) => calm.push(watching) });
      await stopCalm.tree.ready();
      check('tree watch: onMode says "events" once when every watch could be had', calm.length === 1 && calm[0].mode === 'events' && calm[0].reason === null, JSON.stringify(calm));
      stopCalm();
    }

    // the strategy by platform, and on Linux the real thing: the kernel's events, no stand-in
    const stopReal = treeLibrary.watch((change) => got.push(change.paths), { debounceMs: 30 });
    check('watch: the per-folder strategy is the default on Linux only', (stopReal.tree !== null) === (process.platform === 'linux'));
    if (process.platform === 'linux') {
      await stopReal.tree.ready();
      check('tree watch (Linux, real): only the shown folders are watched', JSON.stringify(stopReal.tree.watched().sort()) === JSON.stringify(['', '.config', 'Moved', 'Moved/Deep']), JSON.stringify(stopReal.tree.watched()));
      await fsp.mkdir(path.join(TREE, 'Real', 'Inner'), { recursive: true });
      await fsp.writeFile(path.join(TREE, 'Real', 'Inner', 'r.md'), 'r\n');
      await fsp.writeFile(path.join(TREE, '.git', 'index'), 'churn\n');
      await settle(['Real/Inner/r.md']);
      got.length = 0;
      await fsp.appendFile(path.join(TREE, 'Real', 'Inner', 'r.md'), 'more\n');
      await fsp.appendFile(path.join(TREE, 'Moved', 'Deep', 'c.md'), 'more\n');
      await settle(['Real/Inner/r.md', 'Moved/Deep/c.md']);
      check('tree watch (Linux, real): edits in a folder created after the start and in a nested folder are reported; .git churn is not',
        got.flat().includes('Real/Inner/r.md') && got.flat().includes('Moved/Deep/c.md') && !got.flat().some((p) => p.startsWith('.git')), JSON.stringify(got));
    }
    stopReal();
  }

  // --- the root check ------------------------------------------------------------
  check('checkRoot: a real folder is accepted (its real path)', await checkRoot(ROOT, { home: WORK }) === ROOT);
  check('checkRoot refuses the disk root', await codeOf(() => checkRoot(path.parse(ROOT).root, { home: WORK })) === 'invalid-root');
  check('checkRoot refuses the home folder itself', await codeOf(() => checkRoot(WORK, { home: WORK })) === 'invalid-root');
  check('checkRoot refuses the app data folder, a folder inside it and a folder containing it', await codeOf(() => checkRoot(ROOT, { home: WORK, forbidden: [ROOT] })) === 'invalid-root' && await codeOf(() => checkRoot(path.join(ROOT, 'Drafts'), { home: WORK, forbidden: [ROOT] })) === 'invalid-root' && await codeOf(() => checkRoot(ROOT, { home: WORK, forbidden: [path.join(ROOT, 'Drafts')] })) === 'invalid-root');
  check('checkRoot refuses a file, a missing folder and a relative path', await codeOf(() => checkRoot(path.join(ROOT, 'README.md'), { home: WORK })) === 'invalid-root' && await codeOf(() => checkRoot(path.join(ROOT, 'nope'), { home: WORK })) === 'invalid-root' && await codeOf(() => checkRoot('relative/folder', { home: WORK })) === 'invalid-root');
  const linkedRoot = path.join(WORK, 'root-link');
  await fsp.symlink(ROOT, linkedRoot);
  check('checkRoot resolves a root that is itself a link', await checkRoot(linkedRoot, { home: WORK }) === ROOT);
  check('nothing outside the library was touched', fs.readFileSync(path.join(OUTSIDE, 'secret.md'), 'utf8') === 'SECRET\n' && fs.readdirSync(OUTSIDE).length === 1);
} catch (error) {
  failures += 1;
  console.log(`FAIL: the test threw - ${error && error.stack}`);
} finally {
  try { await fsp.chmod(path.join(ROOT, 'Locked'), 0o700); } catch { /* not there */ }
  await fsp.rm(WORK, { recursive: true, force: true });   // the test's own temp directory
}

console.log(failures ? `\n${failures} check(s) failed` : '\nAll checks passed');
process.exit(failures ? 1 : 0);
