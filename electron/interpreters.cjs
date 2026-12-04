// Interpreters for the Run panel: which languages can be run, which interpreters this computer has, and which
// one a file gets.
//
//   LANGUAGES   the built-in table: a language's file extensions, the binaries that run it and the fixed
//               arguments that go before the file (`go run <file>`, `deno run <file>`).
//   detect()    finds interpreters without blocking: the directories of the PATH (the login shell's, see
//               electron/launch-env.cjs) and the usual places (Homebrew, /usr/local/bin, /usr/bin, ~/.local/bin),
//               pyenv / nvm / rbenv versions, conda environments (when conda exists), and Python virtual
//               environments (.venv, venv) in the Files folder and its parents. Each binary found on the
//               user's own system is asked for its version (`--version`, a few seconds at most, a handful at
//               a time) - the answer is cached by the binary's path, size and modification time, so a later
//               scan asks only the new ones. Nothing here goes through a shell: every probe is execFile with
//               an argument array. A VIRTUAL ENVIRONMENT's interpreter is never started by a scan: it sits in
//               the Files folder (or above it), which may be a folder from anywhere - a scan runs with no
//               question asked, so nothing of that folder may be executed by it. Its version is read from
//               its pyvenv.cfg. (It runs when the user runs a file with it, after the folder's question.)
//   user-defined interpreters (Settings > Interpreters): a name, a binary, arguments, environment variables,
//               and the extensions it handles. normalizeUserInterpreter() makes any
//               stored or submitted value safe to keep (sizes, shapes, extension spelling).
//   pick()      the interpreter of a file: the choice remembered for the file, else the one remembered for the
//               nearest folder above it (per language), else the language's default, else the best detected
//               one (a virtual environment of the folder first, as editors do).
//   commandFor() the argument ARRAY of a run: [binary, ...arguments, file]. The file is one argument, whatever
//               its name holds; there is no command string anywhere.
//
// Free of Electron imports: tests/run-interpreters.test.mjs runs it over temp directories.

const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const { execFile } = require('child_process');

const LANGUAGES = Object.freeze([
  { id: 'python', label: 'Python', extensions: ['.py', '.pyw'], runners: [{ kind: 'python', binaries: [/^python(3(\.\d+)?)?$/], prefix: [], env: { PYTHONUNBUFFERED: '1' } }] },
  { id: 'javascript', label: 'JavaScript', extensions: ['.js', '.mjs', '.cjs'], runners: [
    { kind: 'node', binaries: [/^node$/], prefix: [] },
    { kind: 'deno', binaries: [/^deno$/], prefix: ['run'] },
    { kind: 'bun', binaries: [/^bun$/], prefix: ['run'] },
  ] },
  { id: 'typescript', label: 'TypeScript', extensions: ['.ts', '.mts'], runners: [
    { kind: 'deno', binaries: [/^deno$/], prefix: ['run'] },
    { kind: 'bun', binaries: [/^bun$/], prefix: ['run'] },
  ] },
  { id: 'shell', label: 'Shell', extensions: ['.sh', '.bash', '.zsh'], runners: [
    { kind: 'bash', binaries: [/^bash$/], prefix: [], extensions: ['.sh', '.bash'] },
    { kind: 'zsh', binaries: [/^zsh$/], prefix: [], extensions: ['.zsh', '.sh'] },
    { kind: 'sh', binaries: [/^sh$/], prefix: [], extensions: ['.sh'] },
  ] },
  { id: 'ruby', label: 'Ruby', extensions: ['.rb'], runners: [{ kind: 'ruby', binaries: [/^ruby$/], prefix: [] }] },
  { id: 'perl', label: 'Perl', extensions: ['.pl'], runners: [{ kind: 'perl', binaries: [/^perl$/], prefix: [] }] },
  { id: 'php', label: 'PHP', extensions: ['.php'], runners: [{ kind: 'php', binaries: [/^php$/], prefix: [] }] },
  { id: 'go', label: 'Go', extensions: ['.go'], runners: [{ kind: 'go', binaries: [/^go$/], prefix: ['run'] }] },
  // (`pwsh -File <file>`: the file is one argument of -File, never a command)
  { id: 'powershell', label: 'PowerShell', extensions: ['.ps1'], runners: [{ kind: 'pwsh', binaries: [/^pwsh$/, /^powershell$/], prefix: ['-File'] }] },
]);

const KIND_LABEL = { python: 'Python', node: 'Node.js', deno: 'Deno', bun: 'Bun', bash: 'Bash', zsh: 'Zsh', sh: 'sh', ruby: 'Ruby', perl: 'Perl', php: 'PHP', go: 'Go', pwsh: 'PowerShell' };
const VERSION_ARGS = { go: ['version'], perl: ['-e', 'print $^V'], sh: null };
const VERSION_TIMEOUT_MS = 4000;
const PROBE_CONCURRENCY = 6;
const MAX_FOUND = 200;
const LIMITS = Object.freeze({ name: 80, path: 1024, args: 32, arg: 1024, env: 64, envKey: 128, envValue: 4096, extensions: 16, userInterpreters: 50, choices: 2000 });
const CWD_MODES = ['file', 'root'];

const exeNames = (name, platform) => (platform === 'win32' ? [`${name}.exe`, `${name}.cmd`, `${name}.bat`] : [name]);
const isWindowsScript = (file) => /\.(cmd|bat)$/i.test(file);

/** The language id of a file name by its extension among the built-in ones, or null. */
function builtinLanguageOf(ext) {
  const found = LANGUAGES.find((l) => l.extensions.includes(ext));
  return found ? found.id : null;
}
/** '.py' for 'a/b/script.PY'; '' for a name without an extension. */
function extensionOf(name) {
  return path.extname(String(name || '')).toLowerCase();
}
/** '.lua' from 'lua', '*.LUA' or '.lua'; null for anything that is not a plain extension. */
function normalizeExtension(value) {
  const text = String(value || '').trim().toLowerCase().replace(/^\*/, '');
  const ext = text.startsWith('.') ? text : `.${text}`;
  return /^\.[a-z0-9_+-]{1,16}$/.test(ext) ? ext : null;
}
/**
 * The language of a file for running it: a built-in language by its extension, or 'ext:<.x>' when only a
 * user-defined interpreter handles the extension, or null (the file cannot be run).
 */
function languageOf(name, userInterpreters = []) {
  const ext = extensionOf(name);
  if (!ext) return null;
  const builtin = builtinLanguageOf(ext);
  if (builtin) return builtin;
  return userInterpreters.some((u) => u.extensions.includes(ext)) ? `ext:${ext}` : null;
}
function languageLabel(language) {
  if (!language) return '';
  if (language.startsWith('ext:')) return `${language.slice(4)} files`;
  const found = LANGUAGES.find((l) => l.id === language);
  return found ? found.label : language;
}

// ---------------------------------------------------------------------------
// arguments typed by the user: a list, split the way a shell would split words (quotes group), nothing more -
// no variables, no globbing, no command substitution: the result is an argument array, never a command line
// ---------------------------------------------------------------------------
function splitArguments(text) {
  const out = [];
  let current = '';
  let quote = '';
  let has = false;
  const source = String(text || '');
  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    if (quote) {
      if (ch === quote) quote = '';
      else if (ch === '\\' && quote === '"' && i + 1 < source.length && '"\\'.includes(source[i + 1])) current += source[++i];
      else current += ch;
    } else if (ch === '"' || ch === '\'') { quote = ch; has = true; }
    else if (ch === '\\' && i + 1 < source.length) { current += source[++i]; has = true; }
    else if (/\s/.test(ch)) { if (has || current) { out.push(current); current = ''; has = false; } }
    else current += ch;
  }
  if (has || current) out.push(current);
  return out;
}
/** The arguments as the settings field shows them again (quoted where a space or a quote needs it). */
function joinArguments(args) {
  return (args || []).map((a) => (a === '' || /[\s"'\\]/.test(a) ? `"${a.replace(/(["\\])/g, '\\$1')}"` : a)).join(' ');
}

// ---------------------------------------------------------------------------
// user-defined interpreters
// ---------------------------------------------------------------------------
/** A stored or submitted user interpreter as a valid one, or null. `id` is kept when it looks like one of ours. */
function normalizeUserInterpreter(value, { makeId } = {}) {
  const v = value && typeof value === 'object' ? value : null;
  if (!v) return null;
  const name = String(v.name || '').replace(/[\x00-\x1f]/g, ' ').trim().slice(0, LIMITS.name);
  const file = typeof v.path === 'string' ? v.path : '';
  if (!name || !file || file.length > LIMITS.path || file.includes('\0') || !path.isAbsolute(file)) return null;
  const args = (Array.isArray(v.args) ? v.args : splitArguments(v.args)).filter((a) => typeof a === 'string' && !a.includes('\0')).map((a) => a.slice(0, LIMITS.arg)).slice(0, LIMITS.args);
  const env = {};
  const pairs = Array.isArray(v.env) ? v.env.map((p) => [p && p.key, p && p.value]) : Object.entries(v.env && typeof v.env === 'object' ? v.env : {});
  for (const [rawKey, rawValue] of pairs) {
    const key = String(rawKey || '').trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key) || key.length > LIMITS.envKey || Object.keys(env).length >= LIMITS.env) continue;
    const text = String(rawValue ?? '');
    if (text.includes('\0')) continue;
    env[key] = text.slice(0, LIMITS.envValue);
  }
  const extensions = [...new Set((Array.isArray(v.extensions) ? v.extensions : String(v.extensions || '').split(/[\s,;]+/)).map(normalizeExtension).filter(Boolean))].slice(0, LIMITS.extensions);
  if (!extensions.length) return null;
  // (an interpreter had a working-directory mode of its own once: a stored `cwd` is read past, never an error -
  // where programs start is one setting for all of them, electron/run-ipc.cjs)
  const id = typeof v.id === 'string' && /^user:[a-z0-9-]{6,64}$/.test(v.id) ? v.id : (makeId ? makeId() : null);
  if (!id) return null;
  return { id, name, path: file, args, env, extensions };
}

// ---------------------------------------------------------------------------
// detection
// ---------------------------------------------------------------------------
const exists = async (file) => { try { return (await fsp.stat(file)).isFile(); } catch { return false; } };
const isDir = async (dir) => { try { return (await fsp.stat(dir)).isDirectory(); } catch { return false; } };
const listDir = async (dir) => { try { return await fsp.readdir(dir); } catch { return []; } };
async function executable(file, platform) {
  try {
    const stat = await fsp.stat(file);
    if (!stat.isFile()) return null;
    if (platform !== 'win32') await fsp.access(file, fs.constants.X_OK);
    return stat;
  } catch { return null; }
}

/** [{ dir, source, tag }] every directory that may hold interpreters, in the order of preference. */
async function searchDirectories({ env, platform, home, root, commonDirs = null }) {
  const dirs = [];
  const seen = new Set();
  const add = (dir, source, tag = '') => { if (dir && path.isAbsolute(dir) && !seen.has(dir)) { seen.add(dir); dirs.push({ dir, source, tag }); } };
  const bin = platform === 'win32' ? 'Scripts' : 'bin';

  // virtual environments of the Files folder and of the folders above it (nearest first)
  if (root && path.isAbsolute(root)) {
    let at = root;
    for (let hops = 0; hops < 8; hops++) {
      for (const name of ['.venv', 'venv']) {
        if (await exists(path.join(at, name, 'pyvenv.cfg'))) add(path.join(at, name, bin), 'venv', hops === 0 ? name : `${name} in ${path.basename(at)}`);
      }
      const up = path.dirname(at);
      if (up === at || at === home) break;
      at = up;
    }
  }
  const sep = platform === 'win32' ? ';' : ':';
  for (const dir of String(env.PATH || env.Path || '').split(sep).filter(Boolean)) add(dir, 'path');
  const common = commonDirs || (platform === 'win32' ? [] : ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin', home ? path.join(home, '.local', 'bin') : null]);
  for (const dir of common) add(dir, 'path');

  // version managers: every installed version
  const pyenv = env.PYENV_ROOT || (home ? path.join(home, '.pyenv') : null);
  if (pyenv) for (const v of (await listDir(path.join(pyenv, 'versions'))).sort().reverse()) add(path.join(pyenv, 'versions', v, bin), 'pyenv', v);
  const nvm = env.NVM_DIR || (home ? path.join(home, '.nvm') : null);
  if (nvm) for (const v of (await listDir(path.join(nvm, 'versions', 'node'))).sort().reverse()) add(path.join(nvm, 'versions', 'node', v, 'bin'), 'nvm', v);
  const rbenv = env.RBENV_ROOT || (home ? path.join(home, '.rbenv') : null);
  if (rbenv) for (const v of (await listDir(path.join(rbenv, 'versions'))).sort().reverse()) add(path.join(rbenv, 'versions', v, 'bin'), 'rbenv', v);

  // conda environments, when conda exists: the list conda itself keeps, and the envs folder beside the binary
  const condaDirs = [];
  for (const { dir } of dirs.filter((d) => d.source === 'path')) {
    for (const name of exeNames('conda', platform)) if (await exists(path.join(dir, name))) condaDirs.push(dir);
  }
  if (condaDirs.length || env.CONDA_EXE) {
    const prefixes = new Set();
    if (home) {
      try { for (const line of (await fsp.readFile(path.join(home, '.conda', 'environments.txt'), 'utf8')).split(/\r?\n/)) if (line.trim() && path.isAbsolute(line.trim())) prefixes.add(line.trim()); } catch { /* no list */ }
    }
    const bases = new Set();
    if (env.CONDA_EXE && path.isAbsolute(env.CONDA_EXE)) bases.add(path.dirname(path.dirname(env.CONDA_EXE)));
    for (const dir of condaDirs) { try { bases.add(path.dirname(path.dirname(await fsp.realpath(path.join(dir, exeNames('conda', platform)[0]))))); } catch { /* unreadable */ } }
    for (const base of bases) {
      prefixes.add(base);
      for (const name of await listDir(path.join(base, 'envs'))) prefixes.add(path.join(base, 'envs', name));
    }
    for (const prefix of [...prefixes].slice(0, 50)) {
      if (await isDir(path.join(prefix, 'conda-meta'))) add(platform === 'win32' ? prefix : path.join(prefix, 'bin'), 'conda', path.basename(prefix));
    }
  }
  return dirs;
}

/** 'Homebrew', '/usr/bin', ... : where a binary found on the PATH lives, for its label. */
function placeOf(file, home) {
  const dir = path.dirname(file);
  if (/^\/opt\/homebrew\/|^\/usr\/local\/(Cellar|opt)\/|^\/home\/linuxbrew\//.test(file)) return 'Homebrew';
  if (/[\\/]\.pyenv[\\/]shims$/.test(dir)) return 'pyenv';
  if (/[\\/]\.rbenv[\\/]shims$/.test(dir)) return 'rbenv';
  if (home && dir.startsWith(home + path.sep)) return `~${dir.slice(home.length)}`.split(path.sep).join('/');
  return dir;
}

/** The version in what `--version` printed: '3.12.1' from 'Python 3.12.1', '' when there is none. */
function parseVersion(text) {
  const m = /(\d+\.\d+(?:\.\d+)?(?:[-+.\w]*)?)/.exec(String(text || '').split(/\r?\n/).find((l) => /\d+\.\d+/.test(l)) || '');
  return m ? m[1].replace(/[),;]+$/, '').slice(0, 40) : '';
}

/** The Python version a virtual environment's pyvenv.cfg names ('' when it names none): read, never executed. */
async function venvVersion(interpreterPath) {
  try {
    const cfg = await fsp.readFile(path.join(path.dirname(path.dirname(interpreterPath)), 'pyvenv.cfg'), 'utf8');
    const line = /^\s*version(?:_info)?\s*=\s*(\d+\.\d+(?:\.\d+)?)/m.exec(cfg.slice(0, 8192));
    return line ? line[1] : '';
  } catch { return ''; }
}

function probeVersion(file, kind, { env, platform, execFileImpl = execFile, timeoutMs = VERSION_TIMEOUT_MS }) {
  const args = Object.prototype.hasOwnProperty.call(VERSION_ARGS, kind) ? VERSION_ARGS[kind] : ['--version'];
  if (!args) return Promise.resolve('');
  // (a .cmd / .bat shim cannot be started without a shell on Windows: never executed - listed without a version)
  if (platform === 'win32' && isWindowsScript(file)) return Promise.resolve('');
  return new Promise((resolve) => {
    try {
      execFileImpl(file, args, { shell: false, timeout: timeoutMs, env, windowsHide: true, maxBuffer: 64 * 1024, encoding: 'utf8' }, (error, stdout, stderr) => {
        resolve(parseVersion(`${stdout || ''}\n${stderr || ''}`));
      });
    } catch { resolve(''); }
  });
}

/**
 * Every interpreter found: [{ id, language(s), kind, name, path, version, source, tag, label, prefix, env }].
 * @param {object} options
 *   env: the environment to search with (its PATH) and to run the version probes in
 *   home: the home directory; root: the Files folder (virtual environments), or null
 *   cache: { [path]: { size, mtimeMs, version } } from a previous scan; the returned `cache` replaces it
 *   commonDirs: the usual places searched besides the PATH (tests pass their own)
 */
async function detect({ env = {}, platform = process.platform, home = env.HOME || env.USERPROFILE || '', root = null, cache = {}, execFileImpl, timeoutMs, commonDirs = null } = {}) {
  const dirs = await searchDirectories({ env, platform, home, root, commonDirs });
  const found = [];
  const byReal = new Set();
  const runners = LANGUAGES.flatMap((language) => language.runners.map((runner) => ({ language, runner })));
  for (const { dir, source, tag } of dirs) {
    if (found.length >= MAX_FOUND) break;
    const names = await listDir(dir);
    if (!names.length) continue;
    // the names in this directory that are interpreters, the plain name first (python3, python, then python3.x)
    const matches = [];
    for (const name of names) {
      const bare = platform === 'win32' ? name.replace(/\.(exe|cmd|bat)$/i, '') : name;
      if (platform === 'win32' && bare === name) continue;
      const hit = runners.find(({ runner }) => runner.binaries.some((rx) => rx.test(bare)));
      if (hit) matches.push({ name, kind: hit.runner.kind, rank: bare === `${hit.runner.kind}3` ? 0 : bare === hit.runner.kind ? 1 : 2 });
    }
    matches.sort((x, y) => x.rank - y.rank || x.name.localeCompare(y.name, undefined, { numeric: true }));
    const kindsSeen = new Set();
    for (const { name, kind } of matches) {
      // an environment (venv, conda, a manager's version) is ONE interpreter per kind, by its plain name
      if (source !== 'path') { if (kindsSeen.has(kind)) continue; kindsSeen.add(kind); }
      const file = path.join(dir, name);
      const stat = await executable(file, platform);
      if (!stat) continue;
      // the same install reached by several names (python3 -> python3.12, /bin/sh on the PATH twice) is listed
      // once; an environment (venv, conda, a version manager's version) is its own entry whatever its binary links to
      let real = file;
      try { real = await fsp.realpath(file); } catch { /* as given */ }
      const key = source === 'path' ? `${kind}:${real}` : `${kind}:${file}`;
      if (byReal.has(key)) continue;
      byReal.add(key);
      found.push({ kind, path: file, source, tag, size: stat.size, mtimeMs: stat.mtimeMs });
      if (found.length >= MAX_FOUND) break;
    }
  }

  // versions: from the cache when the binary is the one it was read from, else asked - a few at a time
  const nextCache = {};
  let cursor = 0;
  const worker = async () => {
    while (cursor < found.length) {
      const item = found[cursor++];
      // A virtual environment lives in (or above) the Files folder - a folder that may have come from anywhere.
      // A scan never starts anything from there: its version is what its pyvenv.cfg says.
      if (item.source === 'venv') { item.version = await venvVersion(item.path); continue; }
      const cached = cache && cache[item.path];
      if (cached && cached.size === item.size && cached.mtimeMs === item.mtimeMs && typeof cached.version === 'string') item.version = cached.version;
      else item.version = await probeVersion(item.path, item.kind, { env, platform, execFileImpl, timeoutMs });
      nextCache[item.path] = { size: item.size, mtimeMs: item.mtimeMs, version: item.version };
    }
  };
  await Promise.all(Array.from({ length: Math.min(PROBE_CONCURRENCY, found.length) }, worker));

  const interpreters = found.map((item) => {
    const languages = LANGUAGES.filter((l) => l.runners.some((r) => r.kind === item.kind));
    const runner = languages[0].runners.find((r) => r.kind === item.kind);
    const where = item.source === 'path' ? placeOf(item.path, home) : item.source === 'venv' ? item.tag : `${item.source} ${item.tag}`.trim();
    const base = `${KIND_LABEL[item.kind] || item.kind}${item.version ? ` ${item.version}` : ''}`;
    return {
      id: `detected:${item.path}`,
      kind: item.kind,
      languages: languages.map((l) => l.id),
      extensions: runner.extensions || null,   // (a shell runs its own dialect's files only)
      name: base,
      label: `${base} (${where})`,
      path: item.path,
      version: item.version || '',
      source: item.source,
      tag: item.tag || '',
      prefix: runner.prefix,
      env: runner.env || {},
    };
  });
  return { interpreters, cache: nextCache };
}

// ---------------------------------------------------------------------------
// which interpreter a file gets
// ---------------------------------------------------------------------------
/** The interpreters (detected and user-defined) that can run a file of this name, the best first. */
function candidatesFor(name, { detected = [], user = [] } = {}) {
  const ext = extensionOf(name);
  const language = languageOf(name, user);
  if (!language) return [];
  const mine = user.filter((u) => u.extensions.includes(ext)).map((u) => ({ ...u, user: true, label: u.name }));
  const SOURCE_RANK = { venv: 0, path: 1, conda: 2, pyenv: 3, nvm: 3, rbenv: 3 };
  // the language's own order of runners first (node before deno before bun), then where the interpreter is from
  const builtin = LANGUAGES.find((l) => l.id === language);
  const kindRank = (kind) => { const at = builtin ? builtin.runners.findIndex((r) => r.kind === kind) : -1; return at === -1 ? 99 : at; };
  const theirs = detected
    .filter((d) => d.languages.includes(language) && (!d.extensions || d.extensions.includes(ext)))
    .map((d, index) => ({ d, index }))
    .sort((a, b) => kindRank(a.d.kind) - kindRank(b.d.kind) || (SOURCE_RANK[a.d.source] ?? 9) - (SOURCE_RANK[b.d.source] ?? 9) || a.index - b.index)
    .map(({ d }) => d);
  return [...theirs, ...mine];
}

/** The folders above a file, nearest first: 'a/b/c.py' -> ['a/b', 'a', '']. */
function foldersAbove(rel) {
  const segments = String(rel || '').split('/').slice(0, -1);
  const out = [];
  for (let n = segments.length; n >= 0; n--) out.push(segments.slice(0, n).join('/'));
  return out;
}

/**
 * The interpreter of the file at `rel` (relative to the Files folder) and why:
 * { interpreter, reason: 'file'|'folder'|'default'|'auto', folder?, language, candidates } - interpreter null
 * when nothing on this computer runs the file.
 * @param {object} choices  { files: { [rel]: id }, folders: { [folderRel]: { [language]: id } } }
 * @param {object} defaults { [language]: id }
 */
function pick(rel, { detected = [], user = [], choices = {}, defaults = {} } = {}) {
  const language = languageOf(rel, user);
  const candidates = candidatesFor(rel, { detected, user });
  const byId = (id) => candidates.find((c) => c.id === id) || null;
  const base = { language, candidates };
  if (!language || !candidates.length) return { ...base, interpreter: null, reason: 'none' };
  const own = choices.files && byId(choices.files[rel]);
  if (own) return { ...base, interpreter: own, reason: 'file' };
  for (const folder of foldersAbove(rel)) {
    const chosen = choices.folders && choices.folders[folder] && byId(choices.folders[folder][language]);
    if (chosen) return { ...base, interpreter: chosen, reason: 'folder', folder };
  }
  const preferred = byId(defaults[language]);
  if (preferred) return { ...base, interpreter: preferred, reason: 'default' };
  return { ...base, interpreter: candidates[0], reason: 'auto' };
}

/**
 * What a run executes: { file, args, env } - `file` the interpreter's binary, `args` its arguments with the
 * script's absolute path as ONE of them (in the place of a `{file}` argument when the user wrote one, else at
 * the end), `env` what the interpreter adds to the environment.
 */
function commandFor(interpreter, scriptPath) {
  const before = interpreter.user ? interpreter.args : interpreter.prefix || [];
  const placed = before.includes('{file}');
  const args = placed ? before.map((a) => (a === '{file}' ? scriptPath : a)) : [...before, scriptPath];
  const env = { ...(interpreter.env || {}) };
  if (!interpreter.user && (interpreter.source === 'venv' || interpreter.source === 'conda')) {
    // what activating the environment would set
    const prefix = path.dirname(path.dirname(interpreter.path));
    if (interpreter.source === 'venv') env.VIRTUAL_ENV = prefix; else env.CONDA_PREFIX = prefix;
    env.__PATH_PREPEND__ = path.dirname(interpreter.path);
  }
  return { file: interpreter.path, args, env };
}

module.exports = {
  LANGUAGES, LIMITS, CWD_MODES, KIND_LABEL,
  extensionOf, normalizeExtension, builtinLanguageOf, languageOf, languageLabel,
  splitArguments, joinArguments, normalizeUserInterpreter,
  searchDirectories, parseVersion, venvVersion, detect, candidatesFor, foldersAbove, pick, commandFor, isWindowsScript,
};
