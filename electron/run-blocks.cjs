// Code blocks of Markdown documents for the Run panel: which fenced blocks can be run, with what, and the
// temporary file a block's text is run from.
//
//   INFO_LANGUAGES  a fence's info string (```bash, ```py, ```node) -> the file extension the block is run as
//                   (and, for `node` / `deno` / `bun`, the one kind of interpreter that may run it). The
//                   extension is what ties a block to the interpreter table (electron/interpreters.cjs): a block
//                   is run exactly as a file of that extension would be - the same candidates, the same
//                   per-language default, the same folder choices.
//   blockTarget()   the target of an info string: one of the above, or the extension of a user-defined
//                   interpreter (```lua for an interpreter that handles .lua), or null - the block cannot be
//                   run. A transcript or plain text (```console, ```text, ```output) never can: see NEVER.
//   pickForBlock()  the interpreter of a block (interpreters.pick over a name of that extension).
//   createBlockFiles()  the temporary files: a directory of the app's own in the temp folder (0700), one file
//                   per run (created exclusively, 0600), removed when the run is over, the directory when the
//                   app quits. The block's text is WRITTEN to that file and the file is one argument of the
//                   interpreter (interpreters.commandFor): the text is never part of a command line, never
//                   given to `-c`, never read by a shell that was not asked to run exactly that file.
//
// Free of Electron imports: tests/run-blocks.test.mjs runs it over temp directories.

const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const crypto = require('crypto');
const interpreters = require('./interpreters.cjs');

const ext = (e, kinds = null) => Object.freeze({ ext: e, kinds });
const INFO_LANGUAGES = Object.freeze({
  bash: ext('.bash'), sh: ext('.sh'), shell: ext('.sh'), zsh: ext('.zsh'),
  python: ext('.py'), py: ext('.py'), python3: ext('.py'),
  js: ext('.js'), javascript: ext('.js'), mjs: ext('.mjs'), cjs: ext('.cjs'), node: ext('.js', ['node']),
  ts: ext('.ts'), typescript: ext('.ts'), deno: ext('.ts', ['deno']), bun: ext('.ts', ['bun']),
  ruby: ext('.rb'), rb: ext('.rb'),
  perl: ext('.pl'), pl: ext('.pl'),
  php: ext('.php'),
  go: ext('.go'), golang: ext('.go'),
  powershell: ext('.ps1'), pwsh: ext('.ps1'), ps1: ext('.ps1'),
});

// Never run, whatever interpreter the user defined: these name text to READ. A ```console block is a
// transcript - prompts, commands AND their output; running "the lines that start with `$ `" would be a guess
// (a continued line, a here-document, a `#` prompt, output that happens to start with `$`), and what ran would
// not be the block's text. The rule everywhere else is that the block's exact text is what runs, so a
// transcript has no Run: copy the command into a ```bash block to run it.
const NEVER = new Set(['text', 'txt', 'plain', 'plaintext', 'output', 'console', 'terminal', 'session', 'shell-session', 'shellsession', 'sh-session', 'log', 'none', 'nohighlight']);

const LIMITS = Object.freeze({ textChars: 1024 * 1024, info: 64, title: 160 });

/** 'bash' from 'bash', 'Bash title="x"', '{.bash}' or 'bash,linenos'; '' when there is none. */
function infoLanguage(info) {
  const first = String(info || '').trim().split(/[\s,{}]+/).filter(Boolean)[0] || '';
  return first.replace(/^\./, '').toLowerCase().slice(0, LIMITS.info);
}

/**
 * What a block with this info string is run as: { info, ext, kinds, language } or null.
 * @param {Array} user  the user-defined interpreters (their extensions make `lua` runnable for `.lua`)
 */
function blockTarget(info, user = []) {
  const name = infoLanguage(info);
  if (!name || NEVER.has(name) || !/^[a-z0-9_+#-]+$/.test(name)) return null;
  const known = Object.prototype.hasOwnProperty.call(INFO_LANGUAGES, name) ? INFO_LANGUAGES[name] : null;
  if (known) return { info: name, ext: known.ext, kinds: known.kinds, language: interpreters.languageOf(`block${known.ext}`, user) };
  const own = interpreters.normalizeExtension(name);
  if (own && user.some((u) => u.extensions.includes(own))) return { info: name, ext: own, kinds: null, language: interpreters.languageOf(`block${own}`, user) };
  return null;
}

/**
 * The interpreter of a block: interpreters.pick() for a file of the block's extension in `folder` (relative
 * to the Files folder; null for a document of the database: no folder choice applies), narrowed to the
 * block's kinds (```node is Node only).
 */
function pickForBlock(target, { detected = [], user = [], choices = {}, defaults = {}, folder = null } = {}) {
  const rel = `${folder ? `${folder}/` : ''}block${target.ext}`;
  const result = interpreters.pick(rel, { detected, user, choices: folder === null ? {} : choices, defaults });
  if (!target.kinds) return result;
  const allowed = (c) => !c.user && target.kinds.includes(c.kind);
  const candidates = result.candidates.filter(allowed);
  const interpreter = result.interpreter && allowed(result.interpreter) ? result.interpreter : candidates[0] || null;
  return { ...result, candidates, interpreter, reason: interpreter ? (interpreter === result.interpreter ? result.reason : 'auto') : 'none' };
}

/** Every info string a block can carry and be run on this computer (the windows show the button for these). */
function runnableInfos({ detected = [], user = [], defaults = {} } = {}) {
  const out = [];
  for (const name of Object.keys(INFO_LANGUAGES)) {
    const target = blockTarget(name, user);
    if (target && pickForBlock(target, { detected, user, defaults }).interpreter) out.push(name);
  }
  for (const u of user) {
    for (const e of u.extensions) {
      const name = e.slice(1);
      if (!out.includes(name) && blockTarget(name, user)) out.push(name);
    }
  }
  return out;
}

/**
 * The temporary files of block runs.
 * @param {object} options  baseDir: the temp folder (the app's); log
 */
function createBlockFiles({ baseDir, log = () => {} }) {
  let dir = null;
  let sequence = 0;
  const live = new Set();
  async function directory() {
    if (dir) { try { if ((await fsp.lstat(dir)).isDirectory()) return dir; } catch { /* gone: made again */ } }
    // (mkdtemp: a new directory with a random name, for this user only)
    dir = await fsp.mkdtemp(path.join(baseDir, 'jacarium-blocks-'));
    await fsp.chmod(dir, 0o700).catch(() => {});
    return dir;
  }
  /** Write `text` to a new file of extension `extension`: created exclusively, for this user only. Its path. */
  async function write(text, extension) {
    const folder = await directory();
    const file = path.join(folder, `block-${++sequence}-${crypto.randomBytes(6).toString('hex')}${extension}`);
    const handle = await fsp.open(file, 'wx', 0o600);
    try { await handle.writeFile(String(text), 'utf8'); } finally { await handle.close(); }
    live.add(file);
    return file;
  }
  function remove(file) {
    if (!file || !live.has(file)) return;
    live.delete(file);
    fsp.rm(file, { force: true }).catch((error) => log(`[Run] a block's temporary file could not be removed: ${error.message}`));
  }
  /** The app quits: every file, and the directory (synchronously: nothing can wait). */
  function dispose() {
    for (const file of live) { try { fs.rmSync(file, { force: true }); } catch { /* gone */ } }
    live.clear();
    if (dir) { try { fs.rmdirSync(dir); } catch { /* not empty or gone: left to the system's temp cleaning */ } dir = null; }
  }
  return { write, remove, dispose, directory: () => dir, liveCount: () => live.size };
}

module.exports = { INFO_LANGUAGES, NEVER, LIMITS, infoLanguage, blockTarget, pickForBlock, runnableInfos, createBlockFiles };
