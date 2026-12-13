#!/usr/bin/env node
/**
 * What the [[file:...]] links (src/utils/fileLinks.js) ask of the DESKTOP host: `find` (the "Link to file"
 * picker's search) and `exists` (a link's "found / not found") of electron/fs-library.cjs, run for real on a
 * temp directory (fs.mkdtemp under os.tmpdir(), removed at the end; nothing else on the disk is touched), and
 * their IPC (electron/fs-library-ipc.cjs) with stand-ins for Electron - no Electron, no real HOME, no dialog.
 * tests/runner_file_links.test.py proves the same answers for the server's runner, on the same tree.
 *
 *   - find: names only; case ignored; a name that starts with the query before one that contains it, before
 *     a match in the folders only; every word must match; an empty query lists the first files; the limit
 *     holds (and is capped); what the tree hides (.git, node_modules ...), symbolic links and the library's
 *     own temp files are never answered; paths use "/" ;
 *   - exists: true for a regular file - also one with spaces, brackets, a percent sign; false for a missing
 *     file and for a folder; false - never an error, never a look outside - for "..", an absolute path, a
 *     backslash, a drive letter, a symbolic link to a file outside, a path through a linked directory;
 *   - a file OUTSIDE the root that does exist is "not there" by every spelling of its path;
 *   - the IPC: both channels answer { ok: true, ... }, take only strings (anything else is dropped), and
 *     without a chosen folder answer a refusal, not an exception.
 *
 * Synthetic names only. Run: node tests/fs-library-file-links.test.mjs
 */
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..');
const require = createRequire(import.meta.url);
const { createFsLibrary } = require(path.join(repo, 'electron', 'fs-library.cjs'));
const { installFsLibraryIpc } = require(path.join(repo, 'electron', 'fs-library-ipc.cjs'));
const { readUiSettings, persistUiSettings } = require(path.join(repo, 'electron', 'ui-settings.cjs'));

let failures = 0;
function check(name, pass, detail = '') {
  if (!pass) failures += 1;
  console.log(`${pass ? 'PASS' : 'FAIL'}: ${name}${pass || !detail ? '' : ` - ${detail}`}`);
}

const WORK = await fsp.realpath(await fsp.mkdtemp(path.join(os.tmpdir(), 'fs-library-file-links-')));
const HOME = path.join(WORK, 'home');
const ROOT = path.join(HOME, 'Library');
const OUTSIDE = path.join(WORK, 'outside');
const USER_DATA = path.join(HOME, 'profile');
const SETTINGS = path.join(USER_DATA, 'ui-settings.json');

// the tree both hosts are asked about (tests/runner_file_links.test.py builds the same one)
const TREE = [
  'README.md', 'run.md', 'Zeta.txt',
  'Runbooks/Sample triage.md', 'Runbooks/Sample rotation.md', 'Runbooks/prerun notes.md',
  'Drafts/Sample idea.md', 'Drafts/odd [1] 50% a|b.md', 'Drafts/Deep/Deeper/sample deep.md',
  'run/other.md', 'Scripts/sample.py', 'Scripts/data.bin',
  '.git/config', 'node_modules/pkg/sample index.js', 'Runbooks/write.md.jacarium-tmp',
];

try {
  for (const rel of TREE) {
    await fsp.mkdir(path.dirname(path.join(ROOT, rel)), { recursive: true });
    await fsp.writeFile(path.join(ROOT, rel), `${rel}\n`);
  }
  await fsp.mkdir(OUTSIDE, { recursive: true });
  await fsp.mkdir(USER_DATA, { recursive: true });
  await fsp.writeFile(path.join(OUTSIDE, 'sample secret.md'), 'SECRET\n');
  await fsp.symlink(path.join(OUTSIDE, 'sample secret.md'), path.join(ROOT, 'sample link.md'));
  await fsp.symlink(OUTSIDE, path.join(ROOT, 'linked-dir'));

  const library = createFsLibrary({ root: ROOT, trash: async () => {} });
  const paths = async (query, options) => (await library.find(query, options)).files.map((f) => f.path);

  console.log('\n--- find ---');
  let hits = await paths('sample', { limit: 50 });
  check('"sample": every file whose name or path holds it, names that START with it first, case ignored', hits.join('|') === 'Drafts/Sample idea.md|Runbooks/Sample rotation.md|Runbooks/Sample triage.md|Scripts/sample.py|Drafts/Deep/Deeper/sample deep.md', hits.join('|'));
  check('...never a hidden folder\'s file, a symbolic link or a temp file of the library', !hits.some((p) => /node_modules|\.git|link|jacarium-tmp/.test(p)));
  hits = await paths('run', { limit: 50 });
  check('"run": name starts with it (run.md), then name contains it (prerun notes.md), then folder only (run/other.md, Runbooks/...)', hits[0] === 'run.md' && hits[1] === 'Runbooks/prerun notes.md' && hits.slice(2).sort().join('|') === 'Runbooks/Sample rotation.md|Runbooks/Sample triage.md|run/other.md', hits.join('|'));
  check('every word must match, in the name or the folders', (await paths('drafts idea')).join('|') === 'Drafts/Sample idea.md' && (await paths('deep sample')).join('|') === 'Drafts/Deep/Deeper/sample deep.md');
  check('a query with the path\'s own characters: brackets, a percent sign, a pipe', (await paths('odd [1] 50%')).join('|') === 'Drafts/odd [1] 50% a|b.md');
  check('nothing matches: an empty list, not an error', (await paths('no-such-name-here')).length === 0);
  hits = await paths('');
  check('an empty query lists the first files of the tree (the top level first), 8 by default', hits.length === 8 && hits.slice(0, 3).join('|') === 'README.md|run.md|Zeta.txt', hits.join('|'));
  check('the limit holds, and is capped at the library\'s own (50)', (await paths('sample', { limit: 2 })).length === 2 && (await paths('', { limit: 100000 })).length === 12 && (await paths('', { limit: -3 })).length === 1 && (await paths('', { limit: 'many' })).length === 8);
  check('a query that is not text is an empty query; paths use "/"', (await paths(null)).length === 8 && (await paths({ a: 1 })).length === 8 && (await paths('deep')).every((p) => !p.includes('\\')));
  check('a traversal in the QUERY is only text to match: nothing outside is found', (await paths('../outside')).length === 0 && (await paths('secret')).length === 0 && (await paths(OUTSIDE)).length === 0);
  const capped = createFsLibrary({ root: ROOT, trash: async () => {}, limits: { maxFolders: 1 } });
  check('a tree larger than the walk says so (truncated)', (await capped.find('sample', { limit: 50 })).truncated === true && (await library.find('sample')).truncated === false);

  console.log('\n--- exists ---');
  const exists = async (...asked) => (await library.exists(asked)).exists;
  let answer = await exists('README.md', 'Runbooks/Sample triage.md', 'Drafts/odd [1] 50% a|b.md', 'Drafts/Deep/Deeper/sample deep.md', 'Scripts/data.bin');
  check('regular files are there - with spaces, brackets, a percent sign, nested, of any kind', Object.values(answer).length === 5 && Object.values(answer).every((v) => v === true), JSON.stringify(answer));
  answer = await exists('Runbooks/Removed.md', 'Runbooks', 'Drafts/Deep', 'nope/x.md', 'readme.MD.bak');
  check('a missing file, a folder and a file in a missing folder are not', Object.values(answer).every((v) => v === false), JSON.stringify(answer));
  const ESCAPES = ['../outside/sample secret.md', '..', '../../etc/hosts', 'Runbooks/../../outside/sample secret.md', 'Runbooks/../README.md', './README.md', 'Runbooks//Sample triage.md',
    path.join(OUTSIDE, 'sample secret.md'), path.join(ROOT, 'README.md'), '/etc/hosts', 'C:/Windows/win.ini', 'c:README.md', '..\\outside\\sample secret.md', 'Runbooks\\Sample triage.md',
    'sample link.md', 'linked-dir/sample secret.md', 'linked-dir', 'README.md\0.txt', '', 'Runbooks/write.md.jacarium-tmp', 'README.md/', `${'a/'.repeat(40)}x.md`];
  answer = await exists(...ESCAPES);
  check('"..", absolute paths (even the file\'s own), drive letters, backslashes, a symbolic link, a path through a linked directory, a NUL, a temp file: all "not there", none an error', Object.keys(answer).length === ESCAPES.length && Object.values(answer).every((v) => v === false), JSON.stringify(Object.entries(answer).filter(([, v]) => v !== false)));
  check('...while the file outside really exists (the answer is the confinement, not luck)', (await fsp.readFile(path.join(OUTSIDE, 'sample secret.md'), 'utf8')) === 'SECRET\n');
  check('what is not text is left out; not a list is no question', JSON.stringify((await library.exists(['README.md', 7, null, { p: 1 }])).exists) === '{"README.md":true}' && JSON.stringify((await library.exists('README.md')).exists) === '{}' && JSON.stringify((await library.exists(null)).exists) === '{}');
  const few = createFsLibrary({ root: ROOT, trash: async () => {}, limits: { maxExists: 2 } });
  check('one question names a bounded number of paths', Object.keys((await few.exists(['README.md', 'run.md', 'Zeta.txt'])).exists).length === 2);
  await fsp.rm(path.join(ROOT, 'README.md'));
  check('a file removed meanwhile is not there the next time it is asked', (await exists('README.md'))['README.md'] === false);

  console.log('\n--- the IPC ---');
  const handlers = new Map();
  const electron = {
    ipcMain: { handle: (channel, fn) => handlers.set(channel, fn) },
    dialog: { showOpenDialog: async () => ({ canceled: true, filePaths: [] }) },
    shell: { trashItem: async () => {}, openPath: async () => '', showItemInFolder: () => {} },
    windows: () => [], windowOf: () => null,
  };
  const invoke = (channel, ...args) => handlers.get(channel)({ sender: {} }, ...args);
  const options = { readSettings: () => readUiSettings(SETTINGS), saveSettings: (partial) => persistUiSettings(SETTINGS, partial), forbidden: () => [USER_DATA], home: HOME, openTrash: async () => ({ ok: true }) };
  let ipc = installFsLibraryIpc(electron, options);
  await ipc.ready;
  let refused = [await invoke('fs-library:find', 'sample', { limit: 5 }), await invoke('fs-library:exists', ['run.md'])];
  check('without a chosen folder both channels answer a refusal (no-folder), not an exception', refused.every((a) => a.ok === false && a.code === 'no-folder'), JSON.stringify(refused));
  ipc.dispose();
  persistUiSettings(SETTINGS, { fsLibrary: { root: ROOT, visible: true, watch: false } });
  handlers.clear();
  ipc = installFsLibraryIpc(electron, options);
  await ipc.ready;
  let found = await invoke('fs-library:find', 'sample', { limit: 3 });
  check('fs-library:find answers { ok, files: [{ path }], truncated } with the limit', found.ok === true && found.files.length === 3 && found.files.every((f) => typeof f.path === 'string' && !path.isAbsolute(f.path)) && found.truncated === false, JSON.stringify(found));
  found = await invoke('fs-library:find', { evil: true }, 'not options');
  check('...a query that is not text and options that are not an object are the defaults', found.ok === true && found.files.length === 8);
  let there = await invoke('fs-library:exists', ['run.md', '../outside/sample secret.md', path.join(OUTSIDE, 'sample secret.md'), 42, 'sample link.md']);
  check('fs-library:exists answers { ok, exists } - the traversal, the absolute path and the link are false, the number is dropped', there.ok === true && JSON.stringify(there.exists) === JSON.stringify({ 'run.md': true, '../outside/sample secret.md': false, [path.join(OUTSIDE, 'sample secret.md')]: false, 'sample link.md': false }), JSON.stringify(there));
  there = await invoke('fs-library:exists', '../outside/sample secret.md');
  check('...and a single string is no list', there.ok === true && JSON.stringify(there.exists) === '{}');
  ipc.dispose();
  const preloadSrc = await fsp.readFile(path.join(repo, 'electron', 'preload.cjs'), 'utf8');
  check('the preload\'s bridge has both calls, each one invoke with what it was given', /find: \(query, options\) => ipcRenderer\.invoke\('fs-library:find', query, options\),/.test(preloadSrc) && /exists: \(paths\) => ipcRenderer\.invoke\('fs-library:exists', paths\),/.test(preloadSrc));
} finally {
  await fsp.rm(WORK, { recursive: true, force: true });
}
console.log(`\n${failures === 0 ? 'All checks passed' : `${failures} check(s) failed`}`);
process.exit(failures ? 1 : 0);
