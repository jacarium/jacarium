#!/usr/bin/env node
/**
 * Interpreter detection and choice for the Run panel (electron/interpreters.cjs), over temp directories with
 * FAKE interpreters: small shell scripts named python3, node, ruby ... that print a version.
 *
 *   - detection: an interpreter on the PATH is found with its version; the same install under two names
 *     (python -> python3) is listed once; a `.venv` in the Files folder and a `venv` in its parent are found as
 *     environments; pyenv, nvm and rbenv versions are found; conda environments are found when conda exists
 *     (and not otherwise); the version cache means a second scan asks nobody; a binary that does not answer
 *     is listed without a version, in bounded time; a virtual environment's interpreter is NEVER started by
 *     a scan (the folder it is in may come from anywhere): its version is read from its pyvenv.cfg;
 *   - a file's language by its extension, a user-defined extension, and which shell runs which dialect;
 *   - the choice: remembered per file, per folder (the nearest folder above wins, per language), the default
 *     per language, else automatic with the folder's virtual environment first; a remembered interpreter that
 *     is gone falls back;
 *   - the command of a run is an argument array with the file as ONE argument (`go run <file>`, a `{file}`
 *     placeholder), and an environment that activates a virtual environment;
 *   - arguments typed by the user are split like words, with quotes - and nothing else is interpreted;
 *   - a user-defined interpreter is normalised (sizes, extension spelling, environment names).
 *
 * SAFETY: only a temp directory is read; the only programs started are this test's own fake interpreters.
 * The real PATH and the real home are never searched (PATH, HOME and the usual places are the temp ones).
 * POSIX only (skipped on Windows).
 *
 * Run: node tests/run-interpreters.test.mjs
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const I = require(path.join(repo, 'electron', 'interpreters.cjs'));

let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail ? ' | ' + String(detail).slice(0, 700) : ''}`); if (!ok) failed++; };
if (process.platform === 'win32') { console.log('SKIP: the fake interpreters are POSIX shell scripts'); process.exit(0); }

const WORK = await fsp.realpath(await fsp.mkdtemp(path.join(os.tmpdir(), 'jacarium-run-interpreters-')));
const HOME = path.join(WORK, 'home');
const BIN = path.join(WORK, 'bin');
const COMMON = path.join(WORK, 'usr-local-bin');
const ROOT = path.join(HOME, 'projects', 'library');
const fake = async (file, prints, { stderr = false } = {}) => {
  await fsp.mkdir(path.dirname(file), { recursive: true });
  await fsp.writeFile(file, `#!/bin/sh\necho "${prints}"${stderr ? ' >&2' : ''}\n`, { mode: 0o755 });
  return file;
};
const env = { PATH: `${BIN}:/nonexistent-dir`, HOME };
const scan = (extra = {}) => I.detect({ env, home: HOME, root: ROOT, commonDirs: [COMMON], platform: process.platform, ...extra });
const byPath = (list, file) => list.find((i) => i.path === file);

try {
  await fsp.mkdir(ROOT, { recursive: true });
  await fake(path.join(BIN, 'python3'), 'Python 3.12.7');
  await fsp.symlink(path.join(BIN, 'python3'), path.join(BIN, 'python'));
  await fake(path.join(BIN, 'node'), 'v22.11.0');
  await fake(path.join(BIN, 'bash'), 'GNU bash, version 5.2.37(1)-release (aarch64-apple-darwin)');
  await fake(path.join(BIN, 'zsh'), 'zsh 5.9 (arm64-apple-darwin)');
  await fake(path.join(BIN, 'ruby'), 'ruby 3.3.5 (2024-09-03 revision ef084cc8f4) [arm64-darwin]');
  await fake(path.join(BIN, 'go'), 'go version go1.23.2 darwin/arm64');
  await fake(path.join(BIN, 'deno'), 'deno 2.0.4 (stable, release, aarch64-apple-darwin)');
  await fake(path.join(BIN, 'not-an-interpreter'), 'nothing 9.9.9');
  await fsp.writeFile(path.join(BIN, 'php'), '#!/bin/sh\necho "PHP 8.3.1"\n', { mode: 0o644 });   // not executable
  await fake(path.join(COMMON, 'perl'), 'This is perl 5, version 38, subversion 2 (v5.38.2)');
  await fake(path.join(COMMON, 'python3.11'), 'Python 3.11.9', { stderr: true });
  // a virtual environment in the Files folder, another in its parent
  // (a virtual environment's interpreter must never be started by a scan: this one would leave a mark)
  const STARTED = path.join(WORK, 'VENV-WAS-STARTED');
  await fsp.mkdir(path.join(ROOT, '.venv', 'bin'), { recursive: true });
  await fsp.writeFile(path.join(ROOT, '.venv', 'bin', 'python'), `#!/bin/sh\necho started >> "${STARTED}"\necho "Python 9.9.9"\n`, { mode: 0o755 });
  await fsp.writeFile(path.join(ROOT, '.venv', 'pyvenv.cfg'), 'home = /usr/bin\ninclude-system-site-packages = false\nversion = 3.12.7\n');
  await fsp.mkdir(path.join(HOME, 'projects', 'venv', 'bin'), { recursive: true });
  await fsp.writeFile(path.join(HOME, 'projects', 'venv', 'bin', 'python3'), `#!/bin/sh\necho started >> "${STARTED}"\necho "Python 9.9.9"\n`, { mode: 0o755 });
  await fsp.writeFile(path.join(HOME, 'projects', 'venv', 'pyvenv.cfg'), 'home = /usr/bin\nversion_info = 3.10.1.final.0\n');
  await fake(path.join(ROOT, 'venv', 'bin', 'python'), 'Python 2.7.0');   // no pyvenv.cfg: just a folder called venv
  // version managers
  await fake(path.join(HOME, '.pyenv', 'versions', '3.9.18', 'bin', 'python3'), 'Python 3.9.18');
  await fake(path.join(HOME, '.nvm', 'versions', 'node', 'v20.18.0', 'bin', 'node'), 'v20.18.0');
  await fake(path.join(HOME, '.rbenv', 'versions', '3.2.0', 'bin', 'ruby'), 'ruby 3.2.0');
  // conda environments (found only once conda is on the PATH)
  const CONDA = path.join(HOME, 'miniconda3');
  await fake(path.join(CONDA, 'envs', 'science', 'bin', 'python'), 'Python 3.11.4');
  await fsp.mkdir(path.join(CONDA, 'envs', 'science', 'conda-meta'), { recursive: true });
  await fake(path.join(CONDA, 'bin', 'python'), 'Python 3.12.2');
  await fsp.mkdir(path.join(CONDA, 'conda-meta'), { recursive: true });

  // --- detection ---------------------------------------------------------------------------------------------
  const first = await scan();
  let list = first.interpreters;
  const py = byPath(list, path.join(BIN, 'python3'));
  check('a fake python3 on the temp PATH is detected, with its version', !!py && py.version === '3.12.7' && py.kind === 'python' && py.languages.includes('python') && py.source === 'path', JSON.stringify(py));
  check('...and labelled with the version and where it is', !!py && py.name === 'Python 3.12.7' && py.label === `Python 3.12.7 (${BIN})` && py.id === `detected:${path.join(BIN, 'python3')}`, py?.label);
  check('the same install under a second name (python -> python3) is listed once', list.filter((i) => i.kind === 'python' && i.source === 'path' && path.dirname(i.path) === BIN).length === 1);
  check('the other interpreters on the PATH are detected with their versions (node, bash, zsh, ruby, go, deno)', ['node:22.11.0', 'bash:5.2.37', 'zsh:5.9', 'ruby:3.3.5', 'go:1.23.2', 'deno:2.0.4'].every((want) => list.some((i) => i.source === 'path' && `${i.kind}:${i.version}`.startsWith(want))), JSON.stringify(list.filter((i) => i.source === 'path').map((i) => `${i.kind}:${i.version}`)));
  check('the usual places beside the PATH are searched too (perl, and a python3.11 that prints its version on stderr)', byPath(list, path.join(COMMON, 'perl'))?.kind === 'perl' && byPath(list, path.join(COMMON, 'python3.11'))?.version === '3.11.9', JSON.stringify(list.filter((i) => path.dirname(i.path) === COMMON)));
  check('a file that is not an interpreter, and one that is not executable, are not listed', !list.some((i) => /not-an-interpreter|php/.test(i.path)));
  const venv = byPath(list, path.join(ROOT, '.venv', 'bin', 'python'));
  check('a .venv in the Files folder is detected as a virtual environment', !!venv && venv.source === 'venv' && venv.label === 'Python 3.12.7 (.venv)', JSON.stringify(venv));
  const parentVenv = byPath(list, path.join(HOME, 'projects', 'venv', 'bin', 'python3'));
  check('...and a venv in a folder above it, named with that folder', !!parentVenv && parentVenv.source === 'venv' && parentVenv.label === 'Python 3.10.1 (venv in projects)', JSON.stringify(parentVenv));
  check('a virtual environment\'s interpreter is NOT started by the scan (it is in a folder that may come from anywhere): its version is read from pyvenv.cfg', !fs.existsSync(STARTED) && venv.version === '3.12.7' && parentVenv.version === '3.10.1');
  check('a folder merely called venv (no pyvenv.cfg) is not an environment', !list.some((i) => i.path.startsWith(path.join(ROOT, 'venv'))));
  check('pyenv, nvm and rbenv versions are detected', byPath(list, path.join(HOME, '.pyenv', 'versions', '3.9.18', 'bin', 'python3'))?.label === 'Python 3.9.18 (pyenv 3.9.18)' && byPath(list, path.join(HOME, '.nvm', 'versions', 'node', 'v20.18.0', 'bin', 'node'))?.label === 'Node.js 20.18.0 (nvm v20.18.0)' && byPath(list, path.join(HOME, '.rbenv', 'versions', '3.2.0', 'bin', 'ruby'))?.source === 'rbenv', JSON.stringify(list.filter((i) => ['pyenv', 'nvm', 'rbenv'].includes(i.source)).map((i) => i.label)));
  check('without conda there are no conda environments', !list.some((i) => i.source === 'conda'));
  check('the virtual environment comes first among the Python interpreters (the order of preference)', list.filter((i) => i.kind === 'python')[0].source === 'venv');

  // the cache: nobody is asked again
  let asked = 0;
  const counting = (file, args, options, cb) => { asked++; cb(null, 'Python 9.9.9', ''); };
  const second = await scan({ cache: first.cache, execFileImpl: counting });
  check('a second scan takes every version from the cache (no program is started)', asked === 0 && JSON.stringify(second.interpreters) === JSON.stringify(list), String(asked));
  await fake(path.join(BIN, 'python3'), 'Python 3.13.0 ');   // the binary changed (another size)
  const third = await scan({ cache: first.cache });
  check('...but a binary that changed is asked again', byPath(third.interpreters, path.join(BIN, 'python3'))?.version === '3.13.0');
  await fake(path.join(BIN, 'python3'), 'Python 3.12.7');

  // conda
  await fake(path.join(BIN, 'conda'), 'conda 24.9.2');
  await fsp.mkdir(path.join(HOME, '.conda'), { recursive: true });
  await fsp.writeFile(path.join(HOME, '.conda', 'environments.txt'), `${CONDA}\n${path.join(CONDA, 'envs', 'science')}\n${path.join(WORK, 'gone')}\n`);
  list = (await scan()).interpreters;
  check('with conda on the PATH its environments are detected (the list conda keeps)', byPath(list, path.join(CONDA, 'envs', 'science', 'bin', 'python'))?.label === 'Python 3.11.4 (conda science)' && byPath(list, path.join(CONDA, 'bin', 'python'))?.source === 'conda', JSON.stringify(list.filter((i) => i.source === 'conda').map((i) => i.label)));

  // a binary that never answers: bounded
  await fsp.writeFile(path.join(COMMON, 'ruby'), '#!/bin/sh\nexec /bin/sleep 5\n', { mode: 0o755 });
  const started = Date.now();
  const slow = await scan({ timeoutMs: 400 });
  check('...and no scan since has started a virtual environment\'s interpreter either (the cache, a changed binary, conda, a slow one)', !fs.existsSync(STARTED));
  check('a binary that does not answer is listed without a version, in bounded time', byPath(slow.interpreters, path.join(COMMON, 'ruby'))?.version === '' && Date.now() - started < 4000, `${Date.now() - started} ms`);
  await fsp.unlink(path.join(COMMON, 'ruby'));

  // --- languages ---------------------------------------------------------------------------------------------
  const user = [I.normalizeUserInterpreter({ id: 'user:abcdef', name: 'Lua 5.4', path: path.join(BIN, 'lua'), args: '-W "{file}" --flag', env: [{ key: 'LUA_PATH', value: './?.lua' }, { key: 'bad key', value: 'x' }, { key: '1BAD', value: 'x' }], cwd: 'root', extensions: 'lua, *.LUAU  .py' })];
  check('a user-defined interpreter is normalised (arguments split, bad environment names dropped, extensions spelled) - and a working-directory mode stored with it by an earlier version is read past, without an error', JSON.stringify(user[0]) === JSON.stringify({ id: 'user:abcdef', name: 'Lua 5.4', path: path.join(BIN, 'lua'), args: ['-W', '{file}', '--flag'], env: { LUA_PATH: './?.lua' }, extensions: ['.lua', '.luau', '.py'] }) && !('cwd' in user[0]), JSON.stringify(user[0]));
  check('...whatever that old value was (file, root, default, nonsense): the interpreter is the same one', ['file', 'root', 'default', 'nonsense', 7, null].every((cwd) => JSON.stringify(I.normalizeUserInterpreter({ id: 'user:abcdef', name: 'Lua', path: path.join(BIN, 'lua'), cwd, extensions: 'lua' })) === JSON.stringify({ id: 'user:abcdef', name: 'Lua', path: path.join(BIN, 'lua'), args: [], env: {}, extensions: ['.lua'] })));
  check('one without a name, a path or an extension - or with a relative path - is refused', [{ name: '', path: '/x', extensions: ['.a'] }, { name: 'a', path: 'relative/x', extensions: ['.a'] }, { name: 'a', path: '/x', extensions: [] }, { name: 'a', path: '/x', extensions: ['../etc'] }, null].every((v) => I.normalizeUserInterpreter(v, { makeId: () => 'user:generated' }) === null));
  check('a new one gets an id', I.normalizeUserInterpreter({ name: 'a', path: '/x', extensions: ['.a'] }, { makeId: () => 'user:generated' })?.id === 'user:generated');
  check('a file\'s language is read from its extension, whatever its case', I.languageOf('a/b/Script.PY') === 'python' && I.languageOf('x.mjs') === 'javascript' && I.languageOf('x.sh') === 'shell' && I.languageOf('main.go') === 'go' && I.languageOf('notes.md') === null && I.languageOf('Makefile') === null);
  check('an extension only a user-defined interpreter handles is a language of its own', I.languageOf('game.lua', user) === 'ext:.lua' && I.languageOf('game.lua') === null && I.languageLabel('ext:.lua') === '.lua files');

  // --- which interpreter a file gets ---------------------------------------------------------------------------
  const detected = list;
  const ids = (rel, extra = {}) => I.pick(rel, { detected, user, ...extra });
  const VENV = `detected:${path.join(ROOT, '.venv', 'bin', 'python')}`;
  const PATHPY = `detected:${path.join(BIN, 'python3')}`;
  const PYENV = `detected:${path.join(HOME, '.pyenv', 'versions', '3.9.18', 'bin', 'python3')}`;
  let r = ids('tools/report.py');
  check('with nothing remembered, the folder\'s virtual environment is chosen', r.interpreter?.id === VENV && r.reason === 'auto' && r.language === 'python', JSON.stringify([r.interpreter?.id, r.reason]));
  check('the candidates are the interpreters of the file\'s language, detected and user-defined', r.candidates.every((c) => c.user || c.languages.includes('python')) && r.candidates.some((c) => c.id === 'user:abcdef') && r.candidates.length >= 6, JSON.stringify(r.candidates.map((c) => c.id)));
  r = ids('tools/report.py', { defaults: { python: PATHPY } });
  check('the default interpreter of the language is used when there is one', r.interpreter?.id === PATHPY && r.reason === 'default');
  const choices = { files: { 'tools/report.py': PYENV }, folders: { '': { python: PATHPY }, 'tools/deep': { python: VENV, javascript: 'detected:nope' } } };
  r = ids('tools/report.py', { choices, defaults: { python: VENV } });
  check('an interpreter remembered for the file wins over everything', r.interpreter?.id === PYENV && r.reason === 'file');
  r = ids('tools/other.py', { choices, defaults: { python: VENV } });
  check('an interpreter remembered for a folder applies to the files inside it (here: the Files folder itself)', r.interpreter?.id === PATHPY && r.reason === 'folder' && r.folder === '');
  r = ids('tools/deep/er/x.py', { choices });
  check('...and the nearest folder above the file wins', r.interpreter?.id === VENV && r.reason === 'folder' && r.folder === 'tools/deep');
  r = ids('tools/deep/x.js', { choices });
  check('a folder\'s choice is per language, and a remembered interpreter that is gone falls back', r.interpreter?.kind === 'node' && r.reason === 'auto', JSON.stringify([r.interpreter?.id, r.reason]));
  check('a .zsh file gets zsh, a .bash file bash, a .sh file a shell that runs sh', ids('a.zsh').interpreter?.kind === 'zsh' && ids('a.bash').interpreter?.kind === 'bash' && ['bash', 'zsh', 'sh'].includes(ids('a.sh').interpreter?.kind) && !ids('a.bash').candidates.some((c) => c.kind === 'zsh'));
  check('a TypeScript file gets deno (node does not run it)', ids('a.ts').interpreter?.kind === 'deno' && !ids('a.ts').candidates.some((c) => c.kind === 'node'));
  check('a file nothing can run has no interpreter', ids('notes.md').interpreter === null && ids('x.php').interpreter === null && ids('x.php').language === 'php');
  check('a user-defined extension is run by the user\'s interpreter', ids('game.lua').interpreter?.id === 'user:abcdef' && ids('game.lua').interpreter.user === true);
  check('the folders above a file, nearest first', JSON.stringify(I.foldersAbove('a/b/c.py')) === JSON.stringify(['a/b', 'a', '']) && JSON.stringify(I.foldersAbove('c.py')) === JSON.stringify(['']));

  // --- the command ---------------------------------------------------------------------------------------------
  const script = path.join(ROOT, 'my dir', 'a; touch X $(x) `y`.py');
  let c = I.commandFor(ids('tools/report.py', { defaults: { python: PATHPY } }).interpreter, script);
  check('the command is the binary and an argument array with the file as ONE argument', c.file === path.join(BIN, 'python3') && JSON.stringify(c.args) === JSON.stringify([script]) && c.env.PYTHONUNBUFFERED === '1', JSON.stringify(c));
  c = I.commandFor(ids('tools/report.py').interpreter, script);
  check('a virtual environment is activated through the environment (VIRTUAL_ENV, its bin first on the PATH)', c.env.VIRTUAL_ENV === path.join(ROOT, '.venv') && c.env.__PATH_PREPEND__ === path.join(ROOT, '.venv', 'bin'), JSON.stringify(c.env));
  c = I.commandFor(ids('main.go').interpreter, script);
  check('Go runs as `go run <file>`, Deno as `deno run <file>`', JSON.stringify(c.args) === JSON.stringify(['run', script]) && JSON.stringify(I.commandFor(ids('a.ts').interpreter, script).args) === JSON.stringify(['run', script]));
  c = I.commandFor(ids('game.lua').interpreter, script);
  check('a user-defined interpreter\'s {file} argument is where the file goes (else it is appended)', JSON.stringify(c.args) === JSON.stringify(['-W', script, '--flag']) && c.env.LUA_PATH === './?.lua' && JSON.stringify(I.commandFor({ ...user[0], user: true, args: ['-x'] }, script).args) === JSON.stringify(['-x', script]));

  // --- typed arguments -----------------------------------------------------------------------------------------
  const split = (t) => JSON.stringify(I.splitArguments(t));
  check('typed arguments are split like words, with quotes', split('-u  -X dev') === '["-u","-X","dev"]' && split('--name "two words" \'single $HOME\' a\\ b ""') === '["--name","two words","single $HOME","a b",""]' && split('') === '[]' && split('   ') === '[]');
  check('...and nothing else is interpreted: ; | $() stay text', split('a;b | c $(d) `e` > f') === '["a;b","|","c","$(d)","`e`",">","f"]');
  check('arguments shown again in the settings split back to the same list', ['-u', 'two words', '', 'q"uote', 'back\\slash'].every((a) => JSON.stringify(I.splitArguments(I.joinArguments([a, 'x']))) === JSON.stringify([a, 'x'])));
} finally {
  await fsp.rm(WORK, { recursive: true, force: true });
}
console.log(failed ? `\n${failed} check(s) FAILED` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
