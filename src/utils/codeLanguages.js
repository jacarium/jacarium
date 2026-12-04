/**
 * The languages of the editor's code mode (a text file of the Files section that is not Markdown): which one a
 * file is - by its name, as an IDE tells - what it is called in the status bar, and whether it is highlighted.
 *
 * The grammars are CodeMirror's own registry, @codemirror/language-data: about 140 languages (the Lezer grammars
 * of the @codemirror/lang-* packages and the ports of the classic stream modes), each loaded on demand - the
 * registry itself is names, extensions and a loader, so importing it costs a few kilobytes and no grammar.
 * On top of it, in this order:
 *
 *   1. FILE NAMES the registry does not know ('.gitconfig' and '.env' are properties files, '.zshrc' is a shell
 *      script, 'Containerfile' a Dockerfile, 'Pipfile' TOML ...);
 *   2. the registry's own file-name patterns (Dockerfile, CMakeLists.txt, Jenkinsfile, nginx*.conf, Gemfile ...);
 *   3. EXTENSIONS this app maps differently from the registry or that it lacks ('.zsh' / '.fish' shell, '.cfg' /
 *      '.conf' properties, '.jsonc' JSON, '.m' Objective-C, '.text' plain text ...);
 *   4. the registry's extensions;
 *   5. what an IDE names but CodeMirror has no grammar for (Makefile, Batch, Terraform, GraphQL, Svelte ...): the
 *      NAME is shown, the text is plain;
 *   6. everything else: Plain Text.
 *
 * A file's language can be chosen by hand (the status bar's language list); the choice is remembered per file
 * on this device (languageChoices below).
 *
 * No CodeMirror view code is imported here: the status bar and the tests read this module; codeMode.js loads a
 * grammar through `description.load()`.
 */
import { useSyncExternalStore } from 'react';
import { languages } from '@codemirror/language-data';

const BY_NAME = new Map(languages.map((description) => [description.name, description]));
/** What the status bar says for a registry name that reads better another way. */
const DISPLAY = { 'Properties files': 'Properties', Shell: 'Shell Script', LESS: 'Less', diff: 'Diff', JSX: 'JavaScript JSX', TSX: 'TypeScript JSX', 'C#': 'C#', sTeX: 'sTeX' };

// 1. whole file names (lower case) -> a registry name
const FILE_NAMES = {
  containerfile: 'Dockerfile',
  '.bashrc': 'Shell', '.bash_profile': 'Shell', '.bash_aliases': 'Shell', '.bash_logout': 'Shell', '.zshrc': 'Shell', '.zshenv': 'Shell', '.zprofile': 'Shell', '.profile': 'Shell', '.envrc': 'Shell', pkgbuild: 'Shell',
  '.gitconfig': 'Properties files', '.gitattributes': 'Properties files', '.gitmodules': 'Properties files', '.editorconfig': 'Properties files', '.npmrc': 'Properties files', '.yarnrc': 'Properties files', '.env': 'Properties files', '.flake8': 'Properties files', '.pylintrc': 'Properties files',
  '.babelrc': 'JSON', '.eslintrc': 'JSON', '.prettierrc': 'JSON', '.stylelintrc': 'JSON', 'composer.lock': 'JSON', '.swcrc': 'JSON',
  pipfile: 'TOML', 'cargo.lock': 'TOML', 'poetry.lock': 'TOML', 'uv.lock': 'TOML',
  '.clang-format': 'YAML', '.clang-tidy': 'YAML', '.yamllint': 'YAML',
  gemfile: 'Ruby', rakefile: 'Ruby', vagrantfile: 'Ruby', brewfile: 'Ruby', podfile: 'Ruby',
  jenkinsfile: 'Groovy',
  'cmakelists.txt': 'CMake',
  'build.bazel': 'Python', workspace: 'Python',
};
// (a name that starts like one of these is that too: 'Dockerfile.dev', '.env.example', '.env.local')
const FILE_NAME_PREFIXES = [['dockerfile.', 'Dockerfile'], ['containerfile.', 'Dockerfile'], ['.env.', 'Properties files']];
// 3. extensions (lower case, no dot) -> a registry name, or null for "plain text, whatever the registry says"
const EXTENSIONS = {
  zsh: 'Shell', fish: 'Shell', command: 'Shell',
  cfg: 'Properties files', conf: 'Properties files', cnf: 'Properties files', env: 'Properties files', desktop: 'Properties files', service: 'Properties files', prefs: 'Properties files',
  jsonc: 'JSON', json5: 'JSON', jsonl: 'JSON', ndjson: 'JSON', geojson: 'JSON', webmanifest: 'JSON', ipynb: 'JSON', code_workspace: 'JSON', 'code-workspace': 'JSON', har: 'JSON',
  xhtml: 'HTML', svelte: 'HTML', astro: 'HTML', ejs: 'HTML', cshtml: 'HTML', razor: 'HTML',
  plist: 'XML', csproj: 'XML', vbproj: 'XML', fsproj: 'XML', props: 'XML', targets: 'XML', xaml: 'XML', xslt: 'XML', rss: 'XML', atom: 'XML', wsdl: 'XML', resx: 'XML', storyboard: 'XML', xib: 'XML',
  pyi: 'Python', gemspec: 'Ruby', rake: 'Ruby', ru: 'Ruby', erb: 'HTML',
  h: 'C', m: 'Objective-C', v: 'Verilog', pl: 'Perl', pm: 'Perl', t: 'Perl',
  mdx: null, text: null, txt: null, log: null, csv: null, tsv: null, in: null, cl: 'Common Lisp',
  cjs: 'JavaScript', mts: 'TypeScript', cts: 'TypeScript', es6: 'JavaScript',
  psql: 'PostgreSQL', mysql: 'MySQL', kql: null,
  bashrc: 'Shell', dockerfile: 'Dockerfile', lock: null,
  cu: 'C++', cuh: 'C++', ixx: 'C++', inl: 'C++', ipp: 'C++', tpp: 'C++',
  ex: null, exs: null,
};
// 5. named, not highlighted: an IDE knows the language, CodeMirror has no grammar for it
const NAMED_ONLY_EXTENSIONS = {
  mk: 'Makefile', mak: 'Makefile', bat: 'Batch', cmd: 'Batch', tf: 'Terraform', tfvars: 'Terraform', hcl: 'HCL', graphql: 'GraphQL', gql: 'GraphQL',
  log: 'Log', csv: 'CSV', tsv: 'TSV', rst: 'reStructuredText', bib: 'BibTeX', ex: 'Elixir', exs: 'Elixir', zig: 'Zig', nim: 'Nim', sol: 'Solidity', prisma: 'Prisma',
  glsl: 'GLSL', vert: 'GLSL', frag: 'GLSL', hlsl: 'HLSL', shader: 'ShaderLab', raku: 'Raku', p6: 'Raku', adoc: 'AsciiDoc', org: 'Org', mdx: 'MDX', kql: 'Kusto',
  lock: 'Lock File', ahk: 'AutoHotkey', awk: 'AWK', sed: 'sed', nix: 'Nix', bicep: 'Bicep',
};
const NAMED_ONLY_FILES = {
  makefile: 'Makefile', gnumakefile: 'Makefile', '.gitignore': 'Ignore', '.dockerignore': 'Ignore', '.npmignore': 'Ignore', '.eslintignore': 'Ignore', '.prettierignore': 'Ignore',
  'go.mod': 'Go Module', 'go.sum': 'Go Checksums', codeowners: 'CODEOWNERS', procfile: 'Procfile', license: 'Plain Text', 'commit_editmsg': 'Git Commit', 'git-rebase-todo': 'Git Rebase',
};

const describe = (description, name = null) => Object.freeze({
  id: description ? description.name : null,          // the registry's name: the key of the grammar
  name: name || (description ? (DISPLAY[description.name] || description.name) : 'Plain Text'),
  highlight: !!description,
  description: description || null,
});
export const PLAIN_TEXT = describe(null);

/** The language of a registry name (null / unknown: Plain Text). */
export function languageByName(name) {
  const description = name ? BY_NAME.get(name) : null;
  return description ? describe(description) : PLAIN_TEXT;
}

/** The language of a file by its name or path: { id, name, highlight, description }. Never null. */
export function detectLanguage(pathOrName) {
  const text = String(pathOrName || '');
  const base = text.slice(text.lastIndexOf('/') + 1);
  const lower = base.toLowerCase();
  // 1. whole names
  if (FILE_NAMES[lower]) return languageByName(FILE_NAMES[lower]);
  for (const [prefix, name] of FILE_NAME_PREFIXES) if (lower.startsWith(prefix)) return languageByName(name);
  if (NAMED_ONLY_FILES[lower]) return describe(null, NAMED_ONLY_FILES[lower]);
  // 2. the registry's file-name patterns
  for (const description of languages) if (description.filename && description.filename.test(base)) return describe(description);
  const dot = base.lastIndexOf('.');
  const ext = dot > 0 ? lower.slice(dot + 1) : '';
  if (ext) {
    // 3. this app's extensions
    if (Object.prototype.hasOwnProperty.call(EXTENSIONS, ext)) {
      if (EXTENSIONS[ext]) return languageByName(EXTENSIONS[ext]);
      return describe(null, NAMED_ONLY_EXTENSIONS[ext] || null);
    }
    // 4. the registry's (its extensions are case-sensitive for a few: 'R', 'BUILD')
    const exact = base.slice(dot + 1);
    for (const description of languages) if (description.extensions.includes(exact) || description.extensions.includes(ext)) return describe(description);
    // 5. named only
    if (NAMED_ONLY_EXTENSIONS[ext]) return describe(null, NAMED_ONLY_EXTENSIONS[ext]);
  }
  return PLAIN_TEXT;
}

// --- a language chosen by hand, per file (this device) --------------------------------------------------------
export const LANGUAGE_CHOICES_KEY = 'codeLanguageChoices';
const MAX_CHOICES = 300;
const listeners = new Set();
let choices = null;
function readChoices() {
  if (choices) return choices;
  try { const stored = JSON.parse(localStorage.getItem(LANGUAGE_CHOICES_KEY) || '{}'); choices = stored && typeof stored === 'object' && !Array.isArray(stored) ? stored : {}; } catch { choices = {}; }
  return choices;
}
/** The language chosen for this file by hand: a registry name, '' for Plain Text, or undefined (none: detected). */
export const chosenLanguageOf = (path) => { const all = readChoices(); return Object.prototype.hasOwnProperty.call(all, path) ? all[path] : undefined; };
/** Choose a file's language (a registry name, '' for Plain Text) or, with null, go back to detecting it. */
export function chooseLanguage(path, name) {
  const next = { ...readChoices() };
  delete next[path];
  if (name === '' || (typeof name === 'string' && BY_NAME.has(name))) next[path] = name;
  const keys = Object.keys(next);
  for (const key of keys.slice(0, Math.max(0, keys.length - MAX_CHOICES))) delete next[key];   // (the oldest go first)
  choices = next;
  try { localStorage.setItem(LANGUAGE_CHOICES_KEY, JSON.stringify(next)); } catch { /* no storage: this session only */ }
  for (const fn of listeners) fn();
}
export function subscribeLanguageChoices(fn) { listeners.add(fn); return () => listeners.delete(fn); }
/** (tests) forget what was read. */
export function resetLanguageChoicesForTests() { choices = null; }

/** The language a file is shown in: the one chosen by hand for it, else the detected one. */
export function languageOfPath(pathOrName) {
  const chosen = chosenLanguageOf(String(pathOrName || ''));
  if (chosen === '') return PLAIN_TEXT;
  if (chosen) return languageByName(chosen);
  return detectLanguage(pathOrName);
}
const choicesSnapshot = () => readChoices();
/** languageOfPath, live: a component re-renders when a choice changes. */
export function useLanguageOfPath(pathOrName) {
  useSyncExternalStore(subscribeLanguageChoices, choicesSnapshot, choicesSnapshot);
  return languageOfPath(pathOrName);
}

/** Every language that has a grammar: [{ id, name }] sorted by name (the status bar's list). */
export const HIGHLIGHTED_LANGUAGES = Object.freeze(languages.map((description) => ({ id: description.name, name: DISPLAY[description.name] || description.name })).sort((a, b) => a.name.localeCompare(b.name)));
/** The names an IDE knows that open as plain text here (no CodeMirror grammar): for the docs. */
export const NAMED_PLAIN_LANGUAGES = Object.freeze(Array.from(new Set([...Object.values(NAMED_ONLY_EXTENSIONS), ...Object.values(NAMED_ONLY_FILES)])).filter((name) => name !== 'Plain Text').sort());
/** The registry (for the docs' table and the tests): [{ name, extensions, filename }]. */
export const LANGUAGE_REGISTRY = languages;
/** This app's own extension and file-name mappings (for the docs' table). */
export const LANGUAGE_MAPPINGS = Object.freeze({ fileNames: FILE_NAMES, fileNamePrefixes: FILE_NAME_PREFIXES, extensions: EXTENSIONS, namedOnlyExtensions: NAMED_ONLY_EXTENSIONS, namedOnlyFiles: NAMED_ONLY_FILES });
