/**
 * The IPC contract of the File System library: electron/fs-library-ipc.cjs
 * (the handlers), electron/preload.cjs (the bridge) and src/storage/
 * fsLibrary.js (the renderer side), run together WITHOUT Electron: ipcMain,
 * dialog, shell and the windows are stand-ins, the "bridge" calls the real
 * handlers, and the folder is a temp directory (fs.mkdtemp under
 * os.tmpdir(), removed at the end).
 *
 * What this proves:
 *   - the preload exposes exactly the channels the main process handles (and
 *     nothing else under fs-library:), and main.cjs installs the handlers
 *     with the app's own data folder as a forbidden root;
 *   - no handler takes an absolute path: the folder comes from the native
 *     picker in the main process (the pending choice), and a renderer that
 *     sends absolute or traversing paths gets { ok: false } and changes
 *     nothing;
 *   - every answer is { ok: true, ... } or { ok: false, code, message };
 *   - choose -> open (existing / new), close (only the view), set-watch,
 *     the state persisted through the merge helper and restored, a missing
 *     folder reported as `missing`;
 *   - the renderer module: listing as documents, read / save / conflict
 *     (FsConflictError, then force), create, rename and move answering the
 *     moved ids, trash through shell.trashItem, Find in Files' readAll,
 *     the changed / state-changed events.
 *
 * Run:  node tests/fs-library-ipc.test.mjs
 */
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..');
const require = createRequire(import.meta.url);
const { installFsLibraryIpc, CHANNELS, EVENTS } = require(path.join(repo, 'electron', 'fs-library-ipc.cjs'));
const { readUiSettings, persistUiSettings } = require(path.join(repo, 'electron', 'ui-settings.cjs'));

let failures = 0;
function check(name, pass, detail = '') {
  if (!pass) failures += 1;
  console.log(`${pass ? 'PASS' : 'FAIL'}: ${name}${pass || !detail ? '' : ` - ${detail}`}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const WORK = await fsp.realpath(await fsp.mkdtemp(path.join(os.tmpdir(), 'fs-library-ipc-test-')));
const HOME = path.join(WORK, 'home');
const NOTES = path.join(HOME, 'Notes');
const USER_DATA = path.join(HOME, 'profile');
const SETTINGS = path.join(USER_DATA, 'ui-settings.json');
const OUTSIDE = path.join(WORK, 'outside');

/** Stand-ins for Electron, recording what was asked of them. */
function fakeElectron() {
  const handlers = new Map();
  const sent = [];
  const trashed = [];
  const revealed = [];
  const picks = [];
  const trashOpened = [];   // what 'fs-library:open-trash' was called with by the handler (the real Trash is never opened here)
  const electron = {
    ipcMain: { handle: (channel, fn) => { if (handlers.has(channel)) throw new Error(`duplicate handler ${channel}`); handlers.set(channel, fn); } },
    dialog: { showOpenDialog: async (...args) => { const options = args[args.length - 1]; electron.lastDialogOptions = options; const pick = picks.shift(); return pick ? { canceled: false, filePaths: [pick] } : { canceled: true, filePaths: [] }; } },
    shell: {
      trashItem: async (absolute) => { trashed.push(absolute); await fsp.rename(absolute, path.join(WORK, `trashed-${trashed.length}-${path.basename(absolute)}`)); },
      openPath: async (absolute) => { revealed.push(['open', absolute]); return ''; },
      showItemInFolder: (absolute) => { revealed.push(['show', absolute]); },
    },
    windows: () => [{ isDestroyed: () => false, webContents: { send: (channel, payload) => sent.push([channel, payload]) } }],
    windowOf: () => null,
  };
  const invoke = (channel, ...args) => { const fn = handlers.get(channel); if (!fn) throw new Error(`no handler for ${channel}`); return fn({ sender: {} }, ...args); };
  return { electron, handlers, sent, trashed, revealed, picks, trashOpened, trashAnswer: { ok: true, via: 'stand-in' }, invoke };
}
const install = (fake) => installFsLibraryIpc(fake.electron, {
  readSettings: () => readUiSettings(SETTINGS),
  saveSettings: (partial) => persistUiSettings(SETTINGS, partial),
  forbidden: () => [USER_DATA],
  home: HOME,
  openTrash: async (...args) => { fake.trashOpened.push(args); if (fake.trashAnswer === 'throw') throw new Error('synthetic failure'); return fake.trashAnswer; },
});

let disposers = [];
try {
  await fsp.mkdir(path.join(NOTES, 'Runbooks'), { recursive: true });
  await fsp.mkdir(USER_DATA, { recursive: true });
  await fsp.mkdir(OUTSIDE);
  await fsp.writeFile(path.join(NOTES, 'Runbooks', 'Incident triage.md'), '---\ntitle: Incident triage\ntags: [ops, on-call]\n---\n# Incident triage\n');
  await fsp.writeFile(path.join(NOTES, 'README.md'), 'readme\n');
  await fsp.writeFile(path.join(OUTSIDE, 'secret.md'), 'SECRET\n');
  persistUiSettings(SETTINGS, { zoomFactor: 1.1 });

  // --- the bridge and the handlers name the same channels --------------------------
  const preloadSrc = fs.readFileSync(path.join(repo, 'electron', 'preload.cjs'), 'utf8');
  const mainSrc = fs.readFileSync(path.join(repo, 'electron', 'main.cjs'), 'utf8');
  const invoked = Array.from(preloadSrc.matchAll(/ipcRenderer\.invoke\('(fs-library:[a-z-]+)'/g), (m) => m[1]).sort();
  const listened = Array.from(preloadSrc.matchAll(/ipcRenderer\.on\('(fs-library:[a-z-]+)'/g), (m) => m[1]).sort();
  const fake = fakeElectron();
  const installed = install(fake);
  disposers.push(installed.dispose);
  await installed.ready;
  check('the preload invokes exactly the channels the main process handles', JSON.stringify(invoked) === JSON.stringify([...CHANNELS].sort()) && JSON.stringify(Array.from(fake.handlers.keys()).sort()) === JSON.stringify([...CHANNELS].sort()), `${invoked.join(',')} vs ${Array.from(fake.handlers.keys()).sort().join(',')}`);
  check('the preload listens to exactly the events the main process sends', JSON.stringify(listened) === JSON.stringify([...EVENTS].sort()));
  check('the bridge is one object of functions under electronAPI.fsLibrary (no raw ipcRenderer, no path helper)', /fsLibrary: \{/.test(preloadSrc) && !/fsLibrary:[^}]*ipcRenderer\s*[,}]/.test(preloadSrc));
  check("main.cjs installs the handlers and forbids the app's own data folder as the root", /installFsLibraryIpc\(/.test(mainSrc) && /forbidden: \(\) => \[app\.getPath\('userData'\)\]/.test(mainSrc) && /fsLibraryIpc\.dispose\(\)/.test(mainSrc));
  check('main.cjs keeps contextIsolation on and nodeIntegration off for its windows', !/contextIsolation:\s*false/.test(mainSrc) && !/nodeIntegration:\s*true/.test(mainSrc));
  const ipcSrc = fs.readFileSync(path.join(repo, 'electron', 'fs-library-ipc.cjs'), 'utf8');
  check('only the folder picker and the saved setting ever supply the root', (ipcSrc.match(/checkRoot\(/g) || []).length === 4 && /checkRoot\(answer\.filePaths\[0\]/.test(ipcSrc) && /checkRoot\(saved\.root/.test(ipcSrc));

  // --- nothing chosen yet ----------------------------------------------------------
  const first = await fake.invoke('fs-library:state');
  check('state: no folder at first', first.ok === true && first.state.root === null && first.state.visible === false && first.state.missing === false);
  const noFolder = await fake.invoke('fs-library:list');
  check('a call without a folder is refused as data', noFolder.ok === false && noFolder.code === 'no-folder' && typeof noFolder.message === 'string');
  const openNothing = await fake.invoke('fs-library:open', { mode: 'existing' });
  check('open without a pending choice or a remembered folder is refused', openNothing.ok === false && openNothing.code === 'no-folder');
  // an absolute path smuggled into open() is not a way to choose a folder
  const smuggled = await fake.invoke('fs-library:open', { mode: 'existing', root: OUTSIDE, folder: OUTSIDE, path: OUTSIDE });
  check('open ignores any path sent by the renderer', smuggled.ok === false && (await fake.invoke('fs-library:state')).state.root === null);

  // --- choosing ----------------------------------------------------------------------
  const cancelled = await fake.invoke('fs-library:choose-folder');
  check('choose-folder: a cancelled picker', cancelled.ok === true && cancelled.cancelled === true);
  check('the picker asks for a directory', JSON.stringify(fake.electron.lastDialogOptions.properties) === JSON.stringify(['openDirectory', 'createDirectory']));
  fake.picks.push(USER_DATA);
  const forbidden = await fake.invoke('fs-library:choose-folder');
  check("choose-folder refuses the app's own data folder", forbidden.ok === false && forbidden.code === 'invalid-root');
  fake.picks.push(HOME);
  check('choose-folder refuses the home folder itself', (await fake.invoke('fs-library:choose-folder')).ok === false);
  fake.picks.push(NOTES);
  const chosen = await fake.invoke('fs-library:choose-folder');
  check('choose-folder: the display path (~), a preview and what "new" would create', chosen.ok === true && chosen.folder === '~/Notes' && chosen.preview.totalFiles === 2 && chosen.preview.folders[0].name === 'Runbooks' && chosen.empty === false && chosen.newFolder === '~/Notes/Jacarium', JSON.stringify(chosen));
  check('choosing alone changes nothing', (await fake.invoke('fs-library:state')).state.root === null && readUiSettings(SETTINGS).fsLibrary === undefined);

  // --- opening -----------------------------------------------------------------------
  const opened = await fake.invoke('fs-library:open', { mode: 'existing', watch: true });
  check('open: FILES is shown over the chosen folder', opened.ok === true && opened.state.root === '~/Notes' && opened.state.name === 'Notes' && opened.state.visible === true && opened.state.watch === true);
  const stored = readUiSettings(SETTINGS);
  check('the folder is remembered per device in ui-settings.json, other settings kept', stored.fsLibrary.root === NOTES && stored.fsLibrary.visible === true && stored.zoomFactor === 1.1);
  check('state-changed is sent to the windows', fake.sent.some(([channel, payload]) => channel === 'fs-library:state-changed' && payload.visible === true));

  // --- a renderer sending hostile paths ------------------------------------------------
  const hostile = [
    ['fs-library:read', path.join(OUTSIDE, 'secret.md')], ['fs-library:read', '../outside/secret.md'], ['fs-library:read', '../../outside/secret.md'],
    ['fs-library:write', '../outside/secret.md', 'pwned', { force: true }], ['fs-library:write', path.join(OUTSIDE, 'secret.md'), 'pwned', { force: true }],
    ['fs-library:create-file', '../outside', 'new'], ['fs-library:create-file', '', '../../outside/new'],
    ['fs-library:create-folder', '..', 'made'], ['fs-library:rename', 'README.md', '../outside/moved.md'],
    ['fs-library:move', 'README.md', '../outside'], ['fs-library:move', 'README.md', OUTSIDE],
    ['fs-library:duplicate', '../outside/secret.md'], ['fs-library:duplicate', path.join(OUTSIDE, 'secret.md')], ['fs-library:duplicate', ''],
    ['fs-library:trash', '../outside/secret.md'], ['fs-library:trash', ''], ['fs-library:trash', '..'], ['fs-library:trash', OUTSIDE],
    ['fs-library:reveal', '../outside'], ['fs-library:reveal', OUTSIDE], ['fs-library:version', '../outside/secret.md'],
    ['fs-library:read', { path: 'README.md' }], ['fs-library:read', null], ['fs-library:write', 'README.md', { toString: () => 'x' }],
  ];
  const answers = [];
  for (const [channel, ...args] of hostile) answers.push(await fake.invoke(channel, ...args));
  check('every hostile path is refused as { ok: false, code, message }', answers.every((a) => a.ok === false && typeof a.code === 'string' && typeof a.message === 'string'), JSON.stringify(answers.filter((a) => a.ok !== false)));
  check('nothing outside the folder changed, nothing was trashed or revealed', fs.readFileSync(path.join(OUTSIDE, 'secret.md'), 'utf8') === 'SECRET\n' && fs.readdirSync(OUTSIDE).length === 1 && fake.trashed.length === 0 && fake.revealed.length === 0 && fs.existsSync(path.join(NOTES, 'README.md')) && !fs.existsSync(path.join(WORK, 'made')));

  // --- the renderer module over a bridge that calls these handlers ----------------------
  const listeners = { changed: new Set(), state: new Set() };
  const deliver = () => { for (const [channel, payload] of fake.sent.splice(0)) { for (const fn of (channel === 'fs-library:changed' ? listeners.changed : listeners.state)) fn(payload); } };
  const camel = (channel) => channel.replace('fs-library:', '').replace(/-([a-z])/g, (_, c) => c.toUpperCase());
  const bridge = Object.fromEntries(CHANNELS.map((channel) => [camel(channel), async (...args) => { const answer = await fake.invoke(channel, ...args); deliver(); return answer; }]));
  bridge.onChanged = (fn) => { listeners.changed.add(fn); return () => listeners.changed.delete(fn); };
  bridge.onStateChanged = (fn) => { listeners.state.add(fn); return () => listeners.state.delete(fn); };
  check('the stand-in bridge has the preload bridge\'s method names', Array.from(preloadSrc.matchAll(/^ {4}([a-zA-Z]+): \(/gm), (m) => m[1]).filter((n) => CHANNELS.map(camel).includes(n)).length === CHANNELS.length);
  globalThis.window = { electronAPI: { fsLibrary: bridge } };
  const R = await import(path.join(repo, 'src', 'storage', 'fsLibrary.js'));
  const FM = await import(path.join(repo, 'src', 'storage', 'frontMatter.js'));

  let stateEvents = 0;
  const unsubscribe = R.subscribeFsState(() => { stateEvents += 1; });
  await R.refreshFsState();
  check('renderer: the state arrives (open, the folder shown as ~/Notes)', R.isFsLibraryAvailable() && R.isFsLibraryOpen() && R.getFsState().root === '~/Notes' && stateEvents >= 1);
  const rootOnly = await R.listFsLibrary();
  check('renderer: the tree is listed as far as it is open - with nothing expanded, the library folder\'s children only', rootOnly.documents.every((d) => !d.path.includes('/')) && rootOnly.folders.includes('Runbooks') && JSON.stringify(rootOnly.loadedFolders) === '[""]', JSON.stringify(rootOnly.documents.map((d) => d.path)));
  const tree = await R.listFsLibrary(['Runbooks', 'Runbooks/Deep', 'Gone', 'Not/Reachable']);
  const triage = tree.documents.find((d) => d.path === 'Runbooks/Incident triage.md');
  check('renderer: files are documents - id fs:<path>, the file name as the title, the folder as the category', !!triage && triage.id === 'fs:Runbooks/Incident triage.md' && triage.title === 'Incident triage.md' && triage.category === 'Runbooks' && triage.library === 'fs' && !('content' in triage) && tree.documents.find((d) => d.path === 'README.md').category === '' && JSON.stringify(tree.folders) === '["Runbooks"]');
  const doc = await R.getFsDocument(triage.id);
  check('renderer: a file opens with its raw text; front matter is read for display only', doc.content.startsWith('---\ntitle: Incident triage\n') && doc.frontMatter.title === 'Incident triage' && JSON.stringify(doc.frontMatter.tags) === '["ops","on-call"]');
  check('front matter: absent, block lists and quoted values', JSON.stringify(FM.readFrontMatter('# no front matter\n')) === '{}' && JSON.stringify(FM.readFrontMatter('---\ntitle: "A: b"\ntags:\n  - one\n  - "#two"\n---\nx')) === JSON.stringify({ title: 'A: b', tags: ['one', 'two'] }) && FM.frontMatterBlock('---\nnever closed\n') === null);
  await R.writeFsDocument(triage.id, `${doc.content}More.\n`);
  check('renderer: a save hits the disk, the front matter untouched', fs.readFileSync(path.join(NOTES, 'Runbooks', 'Incident triage.md'), 'utf8') === `${doc.content}More.\n`);
  await R.writeFsDocument(triage.id, `${doc.content}More.\nAnd more.\n`);
  check('renderer: a second save follows the first (the version moves with each save)', fs.readFileSync(path.join(NOTES, 'Runbooks', 'Incident triage.md'), 'utf8').endsWith('And more.\n'));
  await fsp.writeFile(path.join(NOTES, 'Runbooks', 'Incident triage.md'), 'edited in another app\n');
  let conflict = null;
  try { await R.writeFsDocument(triage.id, 'my unsaved text\n'); } catch (error) { conflict = error; }
  check('renderer: a save over an outside edit throws FsConflictError and writes nothing', conflict instanceof R.FsConflictError && conflict.deleted === false && fs.readFileSync(path.join(NOTES, 'Runbooks', 'Incident triage.md'), 'utf8') === 'edited in another app\n');
  check('renderer: the disk version differs from the one the editor knows', (await R.diskVersionOf(triage.id)) !== R.knownVersionOf(triage.id));
  await R.writeFsDocument(triage.id, 'my unsaved text\n', { force: true });
  check('renderer: Keep mine (force) writes it', fs.readFileSync(path.join(NOTES, 'Runbooks', 'Incident triage.md'), 'utf8') === 'my unsaved text\n' && (await R.diskVersionOf(triage.id)) === R.knownVersionOf(triage.id));
  const newId = await R.createFsDocument({ title: 'Untitled', category: 'Runbooks' });
  check('renderer: New File creates Untitled.md in the folder', newId === 'fs:Runbooks/Untitled.md' && fs.existsSync(path.join(NOTES, 'Runbooks', 'Untitled.md')));
  const renamed = await R.updateFsDocument(newId, { title: 'Cert rotation' }, { newFile: true });
  check('renderer: a rename answers the moved ids', renamed.id === 'fs:Runbooks/Cert rotation.md' && JSON.stringify(renamed.moved) === JSON.stringify([{ from: newId, to: 'fs:Runbooks/Cert rotation.md' }]) && fs.existsSync(path.join(NOTES, 'Runbooks', 'Cert rotation.md')));
  await R.writeFsDocument(renamed.id, 'after the rename\n');
  check('renderer: the known version moves with the rename (the next save is no false conflict)', fs.readFileSync(path.join(NOTES, 'Runbooks', 'Cert rotation.md'), 'utf8') === 'after the rename\n');
  const folderPath = await R.createFsFolder('', 'Drafts');
  const movedDoc = await R.updateFsDocument(renamed.id, { category: 'Drafts' });
  check('renderer: New Folder, then Move to Folder', folderPath === 'Drafts' && movedDoc.id === 'fs:Drafts/Cert rotation.md' && fs.existsSync(path.join(NOTES, 'Drafts', 'Cert rotation.md')));
  // any file type: listed (marked as not Markdown), duplicated by the file system, never read as a document
  const BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff, 0xfe, 0x0d, 0x0a]);
  await fsp.writeFile(path.join(NOTES, 'Drafts', 'logo.png'), BYTES);
  const mixed = (await R.listFsLibrary(['Drafts', 'Runbooks'])).documents;
  const png = mixed.find((d) => d.path === 'Drafts/logo.png');
  check('renderer: a file that is not Markdown is listed, marked markdown: false (Markdown files: true)', !!png && png.markdown === false && png.title === 'logo.png' && png.category === 'Drafts' && mixed.find((d) => d.path === 'README.md').markdown === true, JSON.stringify(png));
  const copyId = await R.duplicateFsFile(png.id);
  check('renderer: Duplicate copies any file beside it, byte for byte', copyId === 'fs:Drafts/logo (Copy).png' && fs.readFileSync(path.join(NOTES, 'Drafts', 'logo (Copy).png')).equals(BYTES) && fs.readFileSync(path.join(NOTES, 'Drafts', 'logo.png')).equals(BYTES));
  let refusedRead = null;
  try { await R.getFsDocument(png.id); } catch (error) { refusedRead = error; }
  let refusedWrite = null;
  try { await R.writeFsDocument(png.id, 'text', { force: true }); } catch (error) { refusedWrite = error; }
  const shown = refusedRead ? null : await R.getFsDocument(png.id);
  const image = await R.readFsImage(png.id).catch((error) => error);
  check('renderer: an image opens as a document WITHOUT text (kind image; the viewer reads its bytes through readFsImage) and is never written; its bytes are unchanged', !refusedRead && shown.kind === 'image' && shown.content === '' && typeof shown.version === 'string' && image.type === 'image/png' && Buffer.from(image.bytes).equals(BYTES) && !!refusedWrite && refusedWrite.code === 'not-text' && fs.readFileSync(path.join(NOTES, 'Drafts', 'logo.png')).equals(BYTES), `${refusedRead && refusedRead.message} / ${image && image.message}`);
  const pngMoved = await R.updateFsDocument(png.id, { title: 'mark.png' });
  check('renderer: renaming it keeps the name as typed', pngMoved.id === 'fs:Drafts/mark.png' && fs.readFileSync(path.join(NOTES, 'Drafts', 'mark.png')).equals(BYTES));
  await fsp.unlink(path.join(NOTES, 'Drafts', 'mark.png'));            // the test's own files (the trash is checked below)
  await fsp.unlink(path.join(NOTES, 'Drafts', 'logo (Copy).png'));
  const before = (await R.listFsLibrary(['Drafts', 'Runbooks'])).documents;
  const folderMoved = await R.renameFsFolder('Drafts', 'Archive', before);
  check('renderer: renaming a folder answers every file that moved with it', JSON.stringify(folderMoved) === JSON.stringify([{ from: 'fs:Drafts/Cert rotation.md', to: 'fs:Archive/Cert rotation.md' }]) && fs.existsSync(path.join(NOTES, 'Archive', 'Cert rotation.md')));
  await R.deleteFsDocument('fs:Archive/Cert rotation.md');
  check('renderer: delete goes through shell.trashItem', fake.trashed.length === 1 && fake.trashed[0] === path.join(NOTES, 'Archive', 'Cert rotation.md') && !fs.existsSync(path.join(NOTES, 'Archive', 'Cert rotation.md')));
  await R.deleteFsFolder('Archive');
  check('renderer: deleting a folder trashes the folder', fake.trashed.length === 2 && fake.trashed[1] === path.join(NOTES, 'Archive'));
  const everything = await R.getFsDocumentsWithContent();
  check('renderer: Find in Files gets every file with its text', everything.documents.length === 2 && everything.documents.every((d) => typeof d.content === 'string' && d.library === 'fs'));
  check('renderer: a missing file reads as null, a refused one throws FsLibraryError', (await R.getFsDocument('fs:nope.md')) === null && await R.getFsDocument('fs:../outside/secret.md').then(() => false, (e) => e instanceof R.FsLibraryError && e.code === 'invalid-path'));
  // --- the system's Trash: nothing from the renderer reaches it ---------------------------
  check('open-trash: the renderer module has it on the desktop bridge', R.hasSystemTrash() === true);
  await R.openSystemTrash();
  const hostileTrash = await fake.invoke('fs-library:open-trash', OUTSIDE, { path: OUTSIDE, target: '../outside' }, ['-a', 'Calculator']);
  check('open-trash: opened by the main process, with NO argument - whatever the renderer sends', fake.trashOpened.length === 2 && fake.trashOpened.every((args) => args.length === 0) && hostileTrash.ok === true && Object.keys(hostileTrash).join() === 'ok', JSON.stringify([fake.trashOpened, hostileTrash]));
  fake.trashAnswer = { ok: false, tried: [{ via: 'stand-in', error: 'ENOENT' }] };
  const refusedTrash = await fake.invoke('fs-library:open-trash');
  const thrownTrash = await R.openSystemTrash().then(() => null, (e) => e);
  fake.trashAnswer = 'throw';
  const brokenTrash = await fake.invoke('fs-library:open-trash');
  fake.trashAnswer = { ok: true, via: 'stand-in' };
  check('open-trash: a failure is an answer { ok: false, code, message } (a short sentence, no path, no stack), and FsLibraryError in the renderer',
    refusedTrash.ok === false && refusedTrash.code === 'open-trash-failed' && refusedTrash.message === 'The Trash could not be opened.'
    && thrownTrash instanceof R.FsLibraryError && thrownTrash.code === 'open-trash-failed' && brokenTrash.ok === false && brokenTrash.code === 'open-trash-failed' && brokenTrash.message === refusedTrash.message, JSON.stringify([refusedTrash, brokenTrash]));
  check('open-trash: the handler reads no argument and names no program itself (electron/system-trash.cjs decides, with execFile and no shell)',
    /handle\('fs-library:open-trash', async \(\) => \{/.test(ipcSrc) && !/child_process|execFile|spawn\(/.test(ipcSrc) && /openTrash: \(\) => ipcRenderer\.invoke\('fs-library:open-trash'\),/.test(preloadSrc));
  await R.revealInFileManager();
  await R.revealInFileManager(triage.id);
  check('reveal: the folder is opened, a file is shown in it', JSON.stringify(fake.revealed) === JSON.stringify([['open', NOTES], ['show', path.join(NOTES, 'Runbooks', 'Incident triage.md')]]));

  // --- the watcher's event reaches the renderer -------------------------------------------
  const changes = [];
  const stopListening = R.onFsChanged((change) => changes.push(change.paths));
  await sleep(600);
  deliver();            // what the library's own operations above caused: not what is asked here
  changes.length = 0;
  await fsp.writeFile(path.join(NOTES, 'README.md'), 'changed outside\n');
  for (let waited = 0; waited < 5000 && !fake.sent.some(([c]) => c === 'fs-library:changed'); waited += 100) await sleep(100);
  deliver();
  check('an outside edit arrives as fs-library:changed with relative paths', changes.flat().includes('README.md'), JSON.stringify(changes));
  stopListening();
  await sleep(400);
  fake.sent.length = 0;
  const noWatch = await R.setFsWatch(false);
  await fsp.writeFile(path.join(NOTES, 'README.md'), 'changed outside again\n');
  await sleep(600);
  check('set-watch(false): remembered, and no more events', noWatch.watch === false && readUiSettings(SETTINGS).fsLibrary.watch === false && !fake.sent.some(([c]) => c === 'fs-library:changed'));

  // --- closing is only the view ---------------------------------------------------------
  const closed = await R.closeFsLibrary();
  check('close: FILES is hidden, the folder remembered, nothing deleted', closed.visible === false && closed.root === '~/Notes' && readUiSettings(SETTINGS).fsLibrary.root === NOTES && fs.existsSync(path.join(NOTES, 'README.md')) && !R.isFsLibraryOpen());
  const reopened = await R.openFsLibrary({ mode: 'existing', watch: true });
  check('open with no pending choice shows the remembered folder again', reopened.visible === true && reopened.root === '~/Notes');

  // --- "Create a new empty folder" --------------------------------------------------------
  fake.picks.push(NOTES);
  await R.chooseFsFolder();
  const fresh = await R.openFsLibrary({ mode: 'new', watch: false });
  check('open(new) in a folder that has files uses a new "Jacarium" folder inside it', fresh.root === '~/Notes/Jacarium' && fs.statSync(path.join(NOTES, 'Jacarium')).isDirectory() && (await R.listFsLibrary()).documents.length === 0);
  const EMPTY = path.join(HOME, 'Empty');
  await fsp.mkdir(EMPTY);
  fake.picks.push(EMPTY);
  const emptyChoice = await R.chooseFsFolder();
  const inEmpty = await R.openFsLibrary({ mode: 'new', watch: false });
  check('open(new) in an empty folder uses that folder', emptyChoice.empty === true && emptyChoice.newFolder === '~/Empty' && inEmpty.root === '~/Empty' && fs.readdirSync(EMPTY).length === 0);

  // --- restart: the state is restored; a folder that is gone is "missing", not forgotten ----
  installed.dispose();
  const second = fakeElectron();
  const again = install(second);
  disposers.push(again.dispose);
  await again.ready;
  const restored = (await second.invoke('fs-library:state')).state;
  check('after a restart the folder and its visibility are restored', restored.root === '~/Empty' && restored.visible === true && restored.missing === false && restored.watch === false);
  again.dispose();
  await fsp.rmdir(EMPTY);   // the test's own empty folder
  const third = fakeElectron();
  const gone = install(third);
  disposers.push(gone.dispose);
  await gone.ready;
  const missing = (await third.invoke('fs-library:state')).state;
  const listMissing = await third.invoke('fs-library:list');
  check('a folder that is gone is reported as missing and kept in the settings', missing.missing === true && missing.root === '~/Empty' && missing.visible === true && listMissing.ok === false && listMissing.code === 'folder-missing' && readUiSettings(SETTINGS).fsLibrary.root === EMPTY);
  unsubscribe();

  // --- how the folder is followed: state.watching, for the status bar's notice ---------------
  // (off while nothing is watched; 'polling' with the limit's numbers when the system's watch limit is used up -
  // sent to the windows as a state change, twice: at once, and when the numbers are read; 'events' again, by
  // itself, when the watches can be had. The watcher is a stand-in; /proc a directory of this test.)
  check('state.watching: off while the folder is not watched (missing, or "Watch the folder" off)', missing.watching?.mode === 'off' && missing.watching.reason === null && restored.watching?.mode === 'off', JSON.stringify([missing.watching, restored.watching]));
  gone.dispose();
  await fsp.mkdir(EMPTY);   // (the folder is back)
  const PROC = path.join(WORK, 'proc');
  await fsp.mkdir(path.join(PROC, 'sys', 'fs', 'inotify'), { recursive: true });
  await fsp.writeFile(path.join(PROC, 'sys', 'fs', 'inotify', 'max_user_watches'), '65536\n');
  let free = false;
  const watchesClosed = [];
  const fullUntilFreed = (absolute) => {
    if (!free) throw Object.assign(new Error(`ENOSPC: System limit for number of file watchers reached, watch '${absolute}'`), { code: 'ENOSPC' });
    return { on() {}, close() { watchesClosed.push(absolute); } };
  };
  const fourth = fakeElectron();
  const limited = installFsLibraryIpc(fourth.electron, {
    readSettings: () => readUiSettings(SETTINGS), saveSettings: (partial) => persistUiSettings(SETTINGS, partial), forbidden: () => [USER_DATA], home: HOME,
    watchOptions: { strategy: 'tree', watchImpl: fullUntilFreed, pollMs: 60, retryMs: 100, procRoot: PROC },
  });
  disposers.push(limited.dispose);
  await limited.ready;
  const stateChanges = () => fourth.sent.filter(([channel]) => channel === 'fs-library:state-changed').map(([, payload]) => payload.watching);
  const turnedOn = (await fourth.invoke('fs-library:set-watch', true)).state;
  check('state.watching: the limit used up when the watching starts - the answer already says "polling", with the reason', turnedOn.watch === true && turnedOn.watching.mode === 'polling' && turnedOn.watching.reason === 'limit-watches', JSON.stringify(turnedOn.watching));
  for (let waited = 0; waited < 3000 && !stateChanges().some((w) => w.max === 65536); waited += 20) await sleep(20);
  const withNumbers = (await fourth.invoke('fs-library:state')).state.watching;
  check('state.watching: the limit\'s numbers follow as a state change to the windows',
    stateChanges().some((w) => w.mode === 'polling' && w.reason === 'limit-watches' && w.setting === 'fs.inotify.max_user_watches' && w.max === 65536 && w.inUse === null && w.holder === null) && withNumbers.max === 65536, JSON.stringify(stateChanges()));
  await fsp.writeFile(path.join(EMPTY, 'newfile.md'), '');   // `touch newfile.md`, by "another program"
  for (let waited = 0; waited < 3000 && !fourth.sent.some(([channel, payload]) => channel === 'fs-library:changed' && payload.paths.includes('newfile.md')); waited += 20) await sleep(20);
  check('...and meanwhile a new empty file still reaches the windows (the folder is compared)', fourth.sent.some(([channel, payload]) => channel === 'fs-library:changed' && payload.paths.includes('newfile.md')), JSON.stringify(fourth.sent.map(([channel]) => channel)));
  free = true;
  for (let waited = 0; waited < 4000 && stateChanges().at(-1)?.mode !== 'events'; waited += 20) await sleep(20);
  const recovered = (await fourth.invoke('fs-library:state')).state.watching;
  check('state.watching: the watches can be had again - the windows are told "events", nothing left of the limit', stateChanges().at(-1)?.mode === 'events' && JSON.stringify(recovered) === JSON.stringify({ mode: 'events', reason: null, setting: null, max: null, inUse: null, holder: null }), JSON.stringify([stateChanges().at(-1), recovered]));
  const turnedOff = (await fourth.invoke('fs-library:set-watch', false)).state;
  check('state.watching: off again with "Watch the folder" off (the watch is closed)', turnedOff.watching.mode === 'off' && watchesClosed.length === 1, JSON.stringify([turnedOff.watching, watchesClosed.length]));
  await fsp.unlink(path.join(EMPTY, 'newfile.md'));   // the test's own file
} catch (error) {
  failures += 1;
  console.log(`FAIL: the test threw - ${error && error.stack}`);
} finally {
  for (const dispose of disposers) { try { dispose(); } catch { /* disposed */ } }
  await fsp.rm(WORK, { recursive: true, force: true });   // the test's own temp directory
}

console.log(failures ? `\n${failures} check(s) failed` : '\nAll checks passed');
process.exit(failures ? 1 : 0);
