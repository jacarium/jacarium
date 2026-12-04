#!/usr/bin/env node
/**
 * Running the code blocks of Markdown documents, in the main process (electron/run-blocks.cjs and the
 * 'run:start-block' / 'run:resolve-block' / 'run:choose-block-folder' channels of electron/run-ipc.cjs), with
 * stand-ins for Electron over a real Files library on a temp folder and FAKE interpreters on a temp PATH:
 *
 *   - the language table: bash / sh / shell / zsh, python / py, js / javascript / node, ruby, perl, php, go,
 *     powershell / pwsh, deno / bun map to the interpreter table; no language, text, output, console, json,
 *     yaml and unknown names map to nothing; a user-defined interpreter's extension is a language; a transcript
 *     stays unrunnable whatever the user defined;
 *   - what can be run HERE is what an interpreter was found for (a fake bash and python3: not ruby, not go);
 *   - the temporary files: a 0700 directory of the app's own, a 0600 file created exclusively, removed after
 *     the run and when the app quits;
 *   - a block runs as `<interpreter> <temp file>`: ONE argument, the block's text in the file byte for byte
 *     (quotes, `$()`, `;`, backticks, unicode), nothing of it evaluated by a shell on the way, and the file is
 *     gone when the run is over; the header names the document and the block;
 *   - the working directory: "Run files from" for a Markdown file of the Files folder (its folder by default,
 *     the top of the Files folder when the setting says so - the same setting as Run file); for a Document the
 *     Files folder when there is one, the home folder when there is none, or the folder chosen with the native
 *     picker (and back to the default);
 *   - trust: the folder is confirmed natively once (Cancel: nothing is written, nothing runs), also the folder
 *     of a Document's blocks;
 *   - stdin reaches a block's program; Stop ends it; one live run per block, several blocks one after another;
 *   - "Run in: Terminal": the same executable and argument array (the temp file) go to a terminal;
 *   - refused: an empty block, one that is too large, a NUL, an unrunnable language, a bad document id, a file
 *     outside the folder - and nothing is written for any of them;
 *   - settings an earlier version stored (an interpreter's own working directory, unknown modes) are read past.
 *
 * SAFETY: temp directories only (the temp folder of the block files too); the dialogs are stand-ins; the only
 * processes are this test's own scripts, started and ended through the manager under test. POSIX only.
 *
 * Run: node tests/run-blocks.test.mjs
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const { installRunIpc } = require(path.join(repo, 'electron', 'run-ipc.cjs'));
const B = require(path.join(repo, 'electron', 'run-blocks.cjs'));
const I = require(path.join(repo, 'electron', 'interpreters.cjs'));
const { createFsLibrary } = require(path.join(repo, 'electron', 'fs-library.cjs'));

let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail ? ' | ' + String(detail).slice(0, 900) : ''}`); if (!ok) failed++; };
if (process.platform === 'win32') { console.log('SKIP: the synthetic scripts are POSIX shell scripts'); process.exit(0); }

const WORK = await fsp.realpath(await fsp.mkdtemp(path.join(os.tmpdir(), 'jacarium-run-blocks-')));
const HOME = path.join(WORK, 'home');
const BIN = path.join(WORK, 'bin');
const TMP = path.join(WORK, 'tmp');
const ROOT = path.join(HOME, 'Library folder');
const ELSEWHERE = path.join(WORK, 'chosen folder');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const waitFor = async (fn, ms = 8000, step = 40) => { const end = Date.now() + ms; let last; while (Date.now() < end) { last = await fn(); if (last) return last; await sleep(step); } return last; };
const write = async (file, body, mode = 0o644) => { await fsp.mkdir(path.dirname(file), { recursive: true }); await fsp.writeFile(file, body, { mode }); return file; };
const modeOf = (file) => (fs.statSync(file).mode & 0o777).toString(8);
const blockFilesIn = () => { try { return fs.readdirSync(TMP).flatMap((d) => fs.readdirSync(path.join(TMP, d)).map((f) => path.join(TMP, d, f))); } catch { return []; } };

// "bash": answers --version, otherwise runs the file as a shell script (the block's text IS the program)
const FAKE_BASH = '#!/bin/sh\nif [ "$1" = "--version" ]; then echo "GNU bash, version 5.2.0(1)-release"; exit 0; fi\nexec /bin/sh "$@"\n';
// "python3": answers --version, otherwise SHOWS what it was given - how many arguments, the file's path, its
// mode, where it runs, and the file byte for byte - and executes none of it
const FAKE_PYTHON = '#!/bin/sh\nif [ "$1" = "--version" ]; then echo "Python 3.12.7"; exit 0; fi\necho "argc=$#"\necho "file=$1"\necho "cwd=$(pwd)"\necho "---"\n/bin/cat "$1"\necho "---"\n';

function fakeTerminals() {
  const log = { created: [] };
  let n = 0;
  return {
    log,
    availability: () => ({ ok: true }),
    create: (spec) => { const terminal = { id: `term-${++n}`, kind: spec.kind, key: spec.key || null, title: spec.title, cwd: spec.cwdLabel, running: true }; log.created.push(spec); return { ok: true, terminal }; },
    close: () => ({ ok: true }), closeAll: () => 0, write: () => ({ ok: true }), resize: (id, cols, rows) => ({ ok: true, cols, rows }), ack: () => ({ ok: true }),
    attach: () => ({ ok: false, code: 'not-found', message: 'gone' }), rename: () => ({ ok: false, code: 'not-found', message: 'gone' }), list: () => [], liveCount: () => 0, busyCount: () => 0,
  };
}

function standIns(savedSettings, { root = ROOT } = {}) {
  const handlers = new Map();
  const sent = [];
  const dialogs = { messages: [], answers: [], picks: [] };
  const electron = {
    ipcMain: { handle: (channel, fn) => handlers.set(channel, fn) },
    dialog: {
      showMessageBox: async (...args) => { dialogs.messages.push(args[args.length - 1]); return { response: dialogs.answers.length ? dialogs.answers.shift() : 1 }; },
      showMessageBoxSync: () => 1,
      showOpenDialog: async (...args) => { dialogs.lastOpen = args[args.length - 1]; const pick = dialogs.picks.shift(); return pick ? { canceled: false, filePaths: [pick] } : { canceled: true, filePaths: [] }; },
    },
    app: { on: () => {} },
    windows: () => [{ isDestroyed: () => false, webContents: { send: (channel, payload) => sent.push({ channel, payload }) } }],
    windowOf: () => null,
  };
  const terminals = fakeTerminals();
  const installed = installRunIpc(electron, {
    readSettings: () => savedSettings,
    saveSettings: (partial) => { Object.assign(savedSettings, JSON.parse(JSON.stringify(partial))); },
    library: () => (root ? library : null),
    loginEnv: async () => ({ env: { PATH: BIN, HOME, FROM_LOGIN_ENV: 'yes' }, source: 'launch' }),
    home: HOME,
    managerOptions: { flushMs: 20, killGraceMs: 500 },
    terminals,
    detectOptions: { commonDirs: [] },   // (only the temp PATH is searched: never this machine's real interpreters)
    tempDir: TMP,
  });
  const invoke = (channel, ...args) => handlers.get(channel)({ sender: {} }, ...args);
  const events = (key) => sent.filter((s) => s.channel === 'run:event' && s.payload.key === key).map((s) => s.payload);
  const output = (key) => events(key).filter((e) => e.type === 'output').flatMap((e) => e.chunks).map((c) => c.text).join('');
  const exited = (key) => events(key).find((e) => e.type === 'exit');
  return { handlers, sent, dialogs, invoke, events, output, exited, installed, terminals: terminals.log };
}
let library = null;

try {
  await write(path.join(BIN, 'bash'), FAKE_BASH, 0o755);
  await write(path.join(BIN, 'python3'), FAKE_PYTHON, 0o755);
  await write(path.join(ROOT, 'notes', 'deep', 'runbook.md'), '# Runbook\n');
  await write(path.join(ROOT, 'top.md'), '# Top\n');
  await write(path.join(WORK, 'outside', 'evil.md'), '# no\n');
  await fsp.mkdir(TMP, { recursive: true });
  await fsp.mkdir(ELSEWHERE, { recursive: true });
  library = createFsLibrary({ root: ROOT, trash: async () => {} });

  console.log('--- 1. the language table ---');
  const ext = (info, user = []) => { const t = B.blockTarget(info, user); return t ? t.ext : null; };
  check('bash / sh / shell / zsh are the shell; python / py; js / javascript / node; ruby; perl; php; go; powershell / pwsh; deno / bun',
    ext('bash') === '.bash' && ext('sh') === '.sh' && ext('shell') === '.sh' && ext('zsh') === '.zsh' && ext('python') === '.py' && ext('py') === '.py'
    && ext('js') === '.js' && ext('javascript') === '.js' && ext('node') === '.js' && ext('ruby') === '.rb' && ext('perl') === '.pl' && ext('php') === '.php'
    && ext('go') === '.go' && ext('powershell') === '.ps1' && ext('pwsh') === '.ps1' && ext('deno') === '.ts' && ext('bun') === '.ts');
  check('each is a language of the interpreter table (a block is run as a file of that extension would be)', ['bash', 'sh', 'zsh'].every((i) => B.blockTarget(i).language === 'shell') && B.blockTarget('py').language === 'python' && B.blockTarget('node').language === 'javascript' && B.blockTarget('go').language === 'go' && B.blockTarget('pwsh').language === 'powershell' && B.blockTarget('deno').language === 'typescript');
  check('the info string is read as written: case, attributes and a leading dot do not matter', ext('Bash') === '.bash' && ext('python title="x.py"') === '.py' && ext('{.python .numberLines}') === '.py' && ext('bash,linenos') === '.bash' && B.infoLanguage('  SH  ') === 'sh');
  check('no language, text, output, console, json, yaml and unknown names cannot be run', ['', '   ', 'text', 'txt', 'plain', 'output', 'console', 'terminal', 'shell-session', 'json', 'yaml', 'yml', 'mermaid', 'latex', 'diff', 'rust', 'nonsense', '$(touch x)', '../../x'].every((i) => B.blockTarget(i) === null));
  const lua = I.normalizeUserInterpreter({ id: 'user:abcdef', name: 'Lua', path: '/bin/sh', extensions: 'lua yaml console' });
  check('a user-defined interpreter\'s extension is a language (```lua), also one the table does not run (```yaml)', ext('lua', [lua]) === '.lua' && B.blockTarget('lua', [lua]).language === 'ext:.lua' && ext('yaml', [lua]) === '.yaml' && ext('lua') === null);
  check('...but a transcript is never run, whatever interpreter was defined for it', B.blockTarget('console', [lua]) === null);
  check('```node is Node only; ```js takes the language\'s best (Node before Deno before Bun)', (() => {
    const detected = [{ id: 'd:deno', kind: 'deno', languages: ['javascript', 'typescript'], source: 'path', path: '/x/deno' }, { id: 'd:node', kind: 'node', languages: ['javascript'], source: 'path', path: '/x/node' }];
    const onlyDeno = [detected[0]];
    return B.pickForBlock(B.blockTarget('js'), { detected }).interpreter.id === 'd:node' && B.pickForBlock(B.blockTarget('node'), { detected }).interpreter.id === 'd:node'
      && B.pickForBlock(B.blockTarget('js'), { detected: onlyDeno }).interpreter.id === 'd:deno' && B.pickForBlock(B.blockTarget('node'), { detected: onlyDeno }).interpreter === null
      && B.pickForBlock(B.blockTarget('deno'), { detected }).interpreter.id === 'd:deno' && B.pickForBlock(B.blockTarget('bun'), { detected }).interpreter === null;
  })());

  console.log('\n--- 2. the temporary files ---');
  {
    const files = B.createBlockFiles({ baseDir: TMP });
    const TEXT = 'echo "a"\n';
    const one = await files.write(TEXT, '.sh');
    const two = await files.write('print(1)\n', '.py');
    check('a block\'s file is in a directory of the app\'s own in the temp folder: 0700, the file 0600, with the language\'s extension', path.dirname(one).startsWith(path.join(TMP, 'jacarium-blocks-')) && modeOf(path.dirname(one)) === '700' && modeOf(one) === '600' && one.endsWith('.sh') && two.endsWith('.py') && one !== two, `${modeOf(path.dirname(one))} ${modeOf(one)}`);
    check('...holding the text exactly', fs.readFileSync(one, 'utf8') === TEXT);
    files.remove(one);
    await waitFor(() => !fs.existsSync(one), 2000);
    check('it is removed after its run; a path that is not one of its files is never removed', !fs.existsSync(one) && (files.remove(path.join(ROOT, 'top.md')), fs.existsSync(path.join(ROOT, 'top.md'))));
    const dir = path.dirname(two);
    files.dispose();
    check('quitting removes what is left, and the directory', !fs.existsSync(two) && !fs.existsSync(dir));
  }

  console.log('\n--- 3. a block of a Markdown file of the Files folder ---');
  const saved = {};
  let t = standIns(saved);
  let state = (await t.invoke('run:status')).state;
  await waitFor(() => t.sent.some((s) => s.channel === 'run:state-changed' && s.payload.scanning === false));
  state = (await t.invoke('run:status')).state;
  check('what can be run here is what an interpreter was found for: bash, sh, shell and python - not zsh, ruby, go, node', ['bash', 'sh', 'shell', 'python', 'py', 'python3'].every((i) => state.blockLanguages.includes(i)) && !['zsh', 'ruby', 'go', 'node', 'js', 'console', 'json'].some((i) => state.blockLanguages.includes(i)), JSON.stringify(state.blockLanguages));
  const FILE = { kind: 'file', path: 'notes/deep/runbook.md' };
  const FILE_KEY = 'block:fs:notes/deep/runbook.md#';
  // every character a shell would act on, and unicode: it must arrive in the file as it is
  const NASTY = 'print("double" + \'single\')\n$(touch INJECTED)\n`touch INJECTED2`; touch INJECTED3 && echo $HOME | tee INJECTED4\n\\n \\\\ %s %d $((1+1)) ${PATH} !! ~ * ? > /dev/null < x\nžluťoučký kůň \u{1F600} 日本語\n\ttab and trailing space \n';
  let answer = await t.invoke('run:resolve-block', { source: FILE, ordinal: 2, info: 'python' });
  check('the question\'s facts come from the main process: the interpreter, the folder, whether the folder was allowed - and nothing was started or written', answer.ok === true && answer.block.runnable === true && answer.block.interpreter.label.startsWith('Python 3.12.7') && answer.block.cwd === '~/Library folder/notes/deep' && answer.block.folderTrusted === false && answer.block.key === `${FILE_KEY}2` && blockFilesIn().length === 0 && t.dialogs.messages.length === 0, JSON.stringify(answer));

  answer = await t.invoke('run:start-block', { source: FILE, ordinal: 2, info: 'python', text: NASTY });
  check('the first run in a Files folder is confirmed natively (Cancel: nothing is written, nothing runs)', answer.ok === false && answer.code === 'not-trusted' && t.dialogs.messages.length === 1 && /Run code from this folder/.test(t.dialogs.messages[0].message) && blockFilesIn().length === 0 && t.events(`${FILE_KEY}2`).length === 0);
  t.dialogs.answers.push(0);
  answer = await t.invoke('run:start-block', { source: FILE, ordinal: 2, info: 'python', text: NASTY });
  await waitFor(() => t.exited(`${FILE_KEY}2`));
  let out = t.output(`${FILE_KEY}2`);
  const shownFile = (/^file=(.*)$/m.exec(out) || [])[1] || '';
  check('the block runs: the header names the document and the block', answer.ok === true && answer.run.title === 'runbook.md › block 2 (python)' && answer.key === `${FILE_KEY}2` && answer.run.cwd === '~/Library folder/notes/deep' && /block-2\.py$/.test(answer.run.command) && answer.run.interpreter.startsWith('Python 3.12.7'), JSON.stringify(answer.run));
  check('the interpreter got ONE argument: a file of the app\'s own temp directory', out.includes('argc=1\n') && shownFile.startsWith(path.join(TMP, 'jacarium-blocks-')) && shownFile.endsWith('.py'), out.slice(0, 300));
  check('the block\'s text reached it byte for byte (quotes, $(), ;, backticks, unicode, a tab, a trailing space)', out.includes(`---\n${NASTY}---\n`), JSON.stringify(out));
  check('nothing of the text was evaluated by a shell on the way', !['INJECTED', 'INJECTED2', 'INJECTED3', 'INJECTED4'].some((f) => fs.existsSync(path.join(ROOT, 'notes', 'deep', f)) || fs.existsSync(path.join(ROOT, f)) || fs.existsSync(path.join(HOME, f))));
  check('it ran in the Markdown file\'s folder', out.includes(`cwd=${path.join(ROOT, 'notes', 'deep')}\n`), out);
  await waitFor(() => !fs.existsSync(shownFile), 3000);
  check('the temporary file is removed when the run is over', shownFile && !fs.existsSync(shownFile) && blockFilesIn().length === 0, JSON.stringify(blockFilesIn()));

  await t.invoke('run:save-settings', { cwd: 'root' });
  t.sent.length = 0;
  await t.invoke('run:start-block', { source: FILE, ordinal: 2, info: 'py', text: 'x\n' });
  await waitFor(() => t.exited(`${FILE_KEY}2`));
  check('"Run files from: the top of the Files folder" applies to a Markdown file\'s blocks too', t.output(`${FILE_KEY}2`).includes(`cwd=${ROOT}\n`) && t.dialogs.messages.length === 2, t.output(`${FILE_KEY}2`));
  await t.invoke('run:save-settings', { cwd: 'file' });

  console.log('\n--- 4. stdin, Stop, one run per block ---');
  t.sent.length = 0;
  answer = await t.invoke('run:start-block', { source: FILE, ordinal: 1, info: 'bash', text: 'echo "ready"\nread line\necho "got: $line"\necho "second"\nread other\n' });
  await waitFor(() => t.output(`${FILE_KEY}1`).includes('ready'));
  const liveFiles = blockFilesIn();
  check('while it runs its file is there (0600), and it was not asked about again', liveFiles.length === 1 && modeOf(liveFiles[0]) === '600' && liveFiles[0].endsWith('.bash') && t.dialogs.messages.length === 2);
  check('the same block cannot be started twice', (await t.invoke('run:start-block', { source: FILE, ordinal: 1, info: 'bash', text: 'echo again\n' })).code === 'already-running' && blockFilesIn().length === 1);
  answer = await t.invoke('run:start-block', { source: FILE, ordinal: 3, info: 'sh', text: 'echo "third block"\n' });
  await waitFor(() => t.exited(`${FILE_KEY}3`));
  check('another block of the document runs meanwhile, with its own output', answer.ok === true && t.output(`${FILE_KEY}3`) === 'third block\n' && !t.exited(`${FILE_KEY}1`));
  await t.invoke('run:input', `${FILE_KEY}1`, 'typed line\n');
  await waitFor(() => t.output(`${FILE_KEY}1`).includes('second'));
  check('a line typed into the Output tab reaches the block\'s stdin', t.output(`${FILE_KEY}1`).includes('got: typed line\n'), t.output(`${FILE_KEY}1`));
  answer = await t.invoke('run:stop', `${FILE_KEY}1`);
  await waitFor(() => t.exited(`${FILE_KEY}1`));
  await waitFor(() => blockFilesIn().length === 0, 3000);
  check('Stop ends it (the run manager\'s own Stop), and its file is removed', answer.ok === true && !!t.exited(`${FILE_KEY}1`) && t.exited(`${FILE_KEY}1`).run.signal === 'SIGTERM' && blockFilesIn().length === 0, JSON.stringify(t.exited(`${FILE_KEY}1`)));

  console.log('\n--- 5. a block of a Document (the database) ---');
  const DOC = { kind: 'document', id: '42', title: 'Runbook' };
  t.sent.length = 0;
  answer = await t.invoke('run:start-block', { source: DOC, ordinal: 3, info: 'python', text: 'doc block\n' });
  await waitFor(() => t.exited('block:doc:42#3'));
  check('a Document\'s block runs in the Files folder when one is open (already allowed: no question)', answer.ok === true && answer.run.title === 'Runbook › block 3 (python)' && t.output('block:doc:42#3').includes(`cwd=${ROOT}\n`) && t.dialogs.messages.length === 2 && state.blockCwd === 'auto', t.output('block:doc:42#3'));
  check('the state says where Documents\' blocks run now', (await t.invoke('run:status')).state.blockFolderNow === '~/Library folder' && (await t.invoke('run:status')).state.blockFolder === null);
  check('choosing no folder changes nothing', (await t.invoke('run:choose-block-folder')).cancelled === true && saved.runPanel.blockCwd !== 'folder');
  check('"folder" cannot be chosen by the window without the picker', (await t.invoke('run:save-settings', { blockCwd: 'folder', blockFolder: '/' })).state.blockCwd === 'auto' && !saved.runPanel.blockFolder);
  t.dialogs.picks.push(ELSEWHERE);
  answer = await t.invoke('run:choose-block-folder');
  check('the folder for Document code blocks is chosen with the native folder picker and kept', answer.ok === true && answer.state.blockCwd === 'folder' && answer.state.blockFolderNow.endsWith('/chosen folder') && saved.runPanel.blockFolder === ELSEWHERE && t.dialogs.lastOpen.properties.includes('openDirectory'), JSON.stringify(answer.state && answer.state.blockFolderNow));
  t.sent.length = 0;
  answer = await t.invoke('run:start-block', { source: DOC, ordinal: 1, info: 'python', text: 'x\n' });
  check('that folder is confirmed natively before the first run in it (Cancel: nothing runs)', answer.code === 'not-trusted' && t.dialogs.messages.length === 3 && /Run code blocks in this folder/.test(t.dialogs.messages[2].message) && t.dialogs.messages[2].detail.includes('chosen folder') && blockFilesIn().length === 0);
  t.dialogs.answers.push(0);
  await t.invoke('run:start-block', { source: DOC, ordinal: 1, info: 'python', text: 'x\n' });
  await waitFor(() => t.exited('block:doc:42#1'));
  check('...then the block runs there, and the folder is not asked about again', t.output('block:doc:42#1').includes(`cwd=${ELSEWHERE}\n`) && saved.runPanel.trusted.includes(ELSEWHERE), t.output('block:doc:42#1'));
  check('a Markdown file\'s blocks are not moved by it: they follow "Run files from"', (await t.invoke('run:resolve-block', { source: FILE, ordinal: 1, info: 'sh' })).block.cwd === '~/Library folder/notes/deep');
  answer = await t.invoke('run:save-settings', { blockCwd: 'auto' });
  check('"Use the default" goes back to the Files folder', answer.state.blockCwd === 'auto' && answer.state.blockFolderNow === '~/Library folder' && (await t.invoke('run:resolve-block', { source: DOC, ordinal: 1, info: 'sh' })).block.cwd === '~/Library folder');
  await fsp.rm(ELSEWHERE, { recursive: true, force: true });
  t.dialogs.picks.push(path.join(WORK, 'chosen folder'));
  check('a folder that does not exist cannot be chosen', (await t.invoke('run:choose-block-folder')).ok === false);

  console.log('\n--- 6. Run in: Terminal ---');
  await t.invoke('run:save-settings', { runIn: 'terminal' });
  answer = await t.invoke('run:start-block', { source: DOC, ordinal: 7, info: 'bash', text: 'echo "$(whoami)"; echo `date`\n' });
  const spec = t.terminals.created[0];
  check('with "Run in: Terminal" the block has a terminal of its own', answer.ok === true && !!answer.terminal && answer.key === 'block:doc:42#7' && spec.kind === 'run' && spec.key === 'block:doc:42#7' && spec.title === 'Runbook › block 7 (bash)');
  check('...the SAME executable and argument array: the interpreter and the temporary file as its one argument - no shell, no command line, no -c', spec.file === path.join(BIN, 'bash') && spec.args.length === 1 && spec.args[0].startsWith(path.join(TMP, 'jacarium-blocks-')) && spec.args[0].endsWith('.bash') && !spec.args.includes('-c') && fs.readFileSync(spec.args[0], 'utf8') === 'echo "$(whoami)"; echo `date`\n' && modeOf(spec.args[0]) === '600' && spec.cwd === ROOT && spec.env.TERM === 'xterm-256color', JSON.stringify({ file: spec.file, args: spec.args }));
  await t.invoke('run:save-settings', { runIn: 'output' });

  console.log('\n--- 7. refused ---');
  const before = blockFilesIn().length;
  const refusals = [
    [{ source: DOC, ordinal: 1, info: 'bash', text: '' }, 'invalid-block'],
    [{ source: DOC, ordinal: 1, info: 'bash', text: '  \n\n' }, 'invalid-block'],
    [{ source: DOC, ordinal: 1, info: 'bash', text: `echo ${'x'.repeat(B.LIMITS.textChars)}\n` }, 'too-large'],
    [{ source: DOC, ordinal: 1, info: 'bash', text: 'echo a\0b\n' }, 'invalid-block'],
    [{ source: DOC, ordinal: 1, info: 'bash' }, 'invalid-block'],
    [{ source: DOC, ordinal: 1, info: 'console', text: '$ ls\n' }, 'not-runnable'],
    [{ source: DOC, ordinal: 1, info: 'json', text: '{}\n' }, 'not-runnable'],
    [{ source: DOC, ordinal: 1, info: '', text: 'ls\n' }, 'not-runnable'],
    [{ source: DOC, ordinal: 1, info: 'ruby', text: 'puts 1\n' }, 'no-interpreter'],
    [{ source: DOC, ordinal: 0, info: 'bash', text: 'ls\n' }, 'invalid-block'],
    [{ source: DOC, ordinal: 1.5, info: 'bash', text: 'ls\n' }, 'invalid-block'],
    [{ source: { kind: 'document', id: '../../x y', title: 't' }, ordinal: 1, info: 'bash', text: 'ls\n' }, 'invalid-block'],
    [{ source: { kind: 'nothing' }, ordinal: 1, info: 'bash', text: 'ls\n' }, 'invalid-block'],
    [{ source: { kind: 'file', path: '../outside/evil.md' }, ordinal: 1, info: 'bash', text: 'ls\n' }, null],
    [{ source: { kind: 'file', path: path.join(WORK, 'outside', 'evil.md') }, ordinal: 1, info: 'bash', text: 'ls\n' }, null],
    [{ source: { kind: 'file', path: 'missing.md' }, ordinal: 1, info: 'bash', text: 'ls\n' }, 'not-found'],
  ];
  const got = [];
  for (const [request] of refusals) got.push(await t.invoke('run:start-block', request));
  check('an empty block, one too large, a NUL, no text, an unrunnable or missing language, no interpreter, a bad block number, a bad document, a file outside the folder or missing: refused', got.every((g, i) => g.ok === false && (refusals[i][1] === null || g.code === refusals[i][1])), JSON.stringify(got.map((g) => g.code)));
  check('...and nothing was written for any of them', blockFilesIn().length === before);
  check('a document\'s title is only a label: control characters are taken out, its length is bounded', await (async () => {
    t.sent.length = 0;
    const a = await t.invoke('run:start-block', { source: { kind: 'document', id: 'abc-1', title: `Bad\u0007\ntitle ${'x'.repeat(500)}` }, ordinal: 1, info: 'python', text: 'x\n' });
    await waitFor(() => t.exited('block:doc:abc-1#1'));
    return a.ok === true && !/[\x00-\x1f]/.test(a.run.title) && a.run.title.length < 200;
  })());

  console.log('\n--- 8. no Files folder; settings of an earlier version ---');
  t.installed.dispose();
  check('quitting removes every block file and the directory', blockFilesIn().length === 0 && fs.readdirSync(TMP).length === 0, JSON.stringify(fs.readdirSync(TMP)));
  const old = { runPanel: { cwd: 'root', blockCwd: 'home', blockFolder: 7, user: [{ id: 'user:abcdef', name: 'Lua', path: path.join(BIN, 'bash'), args: [], env: {}, cwd: 'root', extensions: ['.lua'] }, { id: 'user:ghijkl', name: 'Other', path: path.join(BIN, 'bash'), cwd: 'nonsense', extensions: ['.oth'] }] } };
  t = standIns(old, { root: null });
  state = (await t.invoke('run:status')).state;
  await waitFor(() => t.sent.some((s) => s.channel === 'run:state-changed' && s.payload.scanning === false));
  check('settings an earlier version stored are read past without an error: the interpreters are there without a working directory, an unknown folder mode is the default', state.user.length === 2 && state.user.every((u) => !('cwd' in u)) && state.cwd === 'root' && state.blockCwd === 'auto' && state.blockFolder === null, JSON.stringify(state.user));
  check('...and their languages can be run as code blocks', (await t.invoke('run:status')).state.blockLanguages.includes('lua'));
  check('with no Files folder a Document\'s blocks run in the home folder by default', state.blockFolderNow === '~');
  check('...a Markdown file\'s block needs the Files folder', (await t.invoke('run:start-block', { source: FILE, ordinal: 1, info: 'bash', text: 'ls\n' })).code === 'no-folder');
  t.dialogs.answers.push(0);
  answer = await t.invoke('run:start-block', { source: DOC, ordinal: 1, info: 'python', text: 'home\n' });
  await waitFor(() => t.exited('block:doc:42#1'));
  check('...asked about once natively, then run there', answer.ok === true && t.dialogs.messages.length === 1 && t.dialogs.messages[0].detail.startsWith('~') && t.output('block:doc:42#1').includes(`cwd=${HOME}\n`), t.output('block:doc:42#1'));
  answer = await t.invoke('run:start-block', { source: DOC, ordinal: 2, info: 'lua', text: 'echo "lua block in $(pwd)"\n' });
  await waitFor(() => t.exited('block:doc:42#2'));
  check('a block of a user-defined interpreter\'s language runs with it, where every block runs (its stored working directory is not used)', answer.ok === true && t.output('block:doc:42#2') === `lua block in ${HOME}\n`, t.output('block:doc:42#2'));
  t.installed.dispose();
} finally {
  await fsp.rm(WORK, { recursive: true, force: true });
}
console.log(failed ? `\n${failed} check(s) FAILED` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
