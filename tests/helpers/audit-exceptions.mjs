/**
 * The documented exceptions of the npm audit gate (tests/npm-audit-clean.test.mjs).
 *
 * A High or Critical finding fails the gate. It may pass only when ALL of this holds:
 *   - it is dev-only (the `--omit=dev` audit does not name it): a finding in the shipped tree is never excepted;
 *   - vex/decisions.yaml has a `not_affected` decision for that exact advisory id whose `components` name the
 *     package at the exact version(s) installed (pkg:npm/<name>@<version>);
 *   - the package has a code guard here, and the guard passes: it checks, in the installed code, the reason the
 *     decision gives - so the day a dependency starts using what the decision says nobody uses, the gate is red.
 *
 * A decision alone excepts nothing, and neither does a guard alone. Adding an exception for another advisory of
 * a package that already has a guard is a decision in vex/decisions.yaml and nothing here, provided the guard's
 * checks are also the reason that advisory does not apply (docs/security/urgent-updates.md, 2026-12-02, says how).
 *
 * tar (GHSA-25mm-r35j-6hgm, 2026-12-02): the fix exists only in tar 8, a new API that node-gyp cannot use yet.
 * The guard holds the callers to what was verified: the only files that load tar are the three known ones, they
 * use `extract` and `create` alone, never synchronously, and every `extract` reads a `file` - except node-gyp's
 * one download, which pipes the response into the asynchronous stream. REMOVE the decision(s) and the guard's
 * entry once electron-builder (app-builder-lib) and node-gyp accept tar 8 and the tree holds a fixed tar.
 *
 * The seventeen tar advisories of 2026-12-02 all need a crafted archive. For those the reason is where the
 * archives come from, so the guard has a second half, tarProvenanceGuard(): app-builder-lib extracts only
 * toolset archives whose sha256 is written in electron-builder's own code and checked before extraction; the
 * project's configuration takes none of the routes without a pinned checksum; node-gyp - whose checksum comes
 * after the extraction and proves nothing here - never runs, because nothing packaged has a binding.gyp. It is
 * bound to the versions that were read (TAR_REVIEWED_VERSIONS): an update of electron-builder or node-gyp turns
 * the gate red until the code is read again.
 *
 * plist (GHSA-rwwr-mcmf-whxp, 2026-12-22): the advisory is in parseBinary(), the binary property-list parser
 * that plist 5.0.0 added (and that parse() calls by itself for a binary input from then on). The advisory's
 * range is "before 5.0.1", so it names the 3.x that electron-builder's packages pin, which has no binary parser
 * at all. The guard holds that: every installed copy of plist is older than 5 and no source file of it names
 * parseBinary or the bplist format. REMOVE the decision and the guard's entry once the tree holds plist 5.0.1 or
 * later - and read the callers first: with plist 5 a binary input reaches the parser the advisory is about.
 */
import fs from 'node:fs';
import path from 'node:path';

/**
 * vex/decisions.yaml as far as the gate needs it (one-line fields; no YAML library): a Map from every id and
 * alias to { id, status, justification, packages: Map<name, Set<version>> } with the npm components of the
 * decision. `text` is the file's content.
 */
export function parseDecisions(text) {
  const out = new Map();
  for (const block of String(text || '').split(/\n(?=  - id: )/)) {
    const id = /^  - id: (\S+)/m.exec(block);
    const status = /^    status: (\S+)\s*$/m.exec(block);
    if (!id || !status) continue;
    const packages = new Map();
    const components = /^    components: \[(.*)\]\s*$/m.exec(block);
    for (const c of components ? components[1].split(',') : []) {
      const m = /^pkg:npm\/(.+)@([^@]+)$/.exec(c.trim());
      if (!m) continue;
      const name = decodeURIComponent(m[1]);
      if (!packages.has(name)) packages.set(name, new Set());
      packages.get(name).add(m[2]);
    }
    const decision = { id: id[1], status: status[1], justification: (/^    justification: (\S+)\s*$/m.exec(block) || [])[1] || '', packages };
    out.set(decision.id, decision);
    const aliases = /^    aliases: \[(.*)\]/m.exec(block);
    for (const a of aliases ? aliases[1].split(',') : []) if (a.trim()) out.set(a.trim(), decision);
  }
  return out;
}

export function loadDecisions(repo) {
  try { return parseDecisions(fs.readFileSync(path.join(repo, 'vex', 'decisions.yaml'), 'utf8')); } catch { return new Map(); }
}

// ---------------------------------------------------------------------------
// who loads a package: every source file under a node_modules directory that requires or imports it
// ---------------------------------------------------------------------------
const SOURCE = /\.(?:c|m)?js$/;
const escapeRx = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const loadsRx = (name) => new RegExp(`(?:require\\(\\s*|\\bfrom\\s*|\\bimport\\s*\\(\\s*|\\bimport\\s*)['"\`]${escapeRx(name)}(?:/[^'"\`]*)?['"\`]`);

/** [{ file (absolute), rel (the path after the last node_modules/), source }] for every file that loads `name`, its own copies aside */
export function filesLoading(nodeModules, name) {
  const rx = loadsRx(name);
  const found = [];
  const own = `${path.sep}node_modules${path.sep}${name.split('/').join(path.sep)}${path.sep}`;
  const walk = (dir) => {
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (e.name === '.bin' || e.name === '.cache' || (full + path.sep).includes(own)) continue;
        walk(full);
      } else if (e.isFile() && SOURCE.test(e.name)) {
        let source = '';
        try { source = fs.readFileSync(full, 'utf8'); } catch { continue; }
        if (!source.includes(name) || !rx.test(source)) continue;
        const marker = `node_modules${path.sep}`;
        found.push({ file: full, rel: full.slice(full.lastIndexOf(marker) + marker.length).split(path.sep).join('/'), source });
      }
    }
  };
  walk(nodeModules);
  return found.sort((a, b) => a.rel.localeCompare(b.rel));
}

/** the text of a call's argument list, from the index just after its opening parenthesis (strings skipped) */
function argumentsAt(source, start) {
  let depth = 1;
  let quote = '';
  for (let i = start; i < source.length && i < start + 4000; i++) {
    const ch = source[i];
    if (quote) { if (ch === '\\') i++; else if (ch === quote) quote = ''; continue; }
    if (ch === '\'' || ch === '"' || ch === '`') { quote = ch; continue; }
    if (ch === '(') depth++;
    else if (ch === ')' && --depth === 0) return source.slice(start, i);
  }
  return source.slice(start, start + 4000);
}

// ---------------------------------------------------------------------------
// the tar guard
// ---------------------------------------------------------------------------
/** what was verified on 2026-12-01: these files load tar, and only node-gyp's download calls extract() without a file */
export const TAR_CALLERS = {
  'app-builder-lib/out/targets/archive.js': { extractWithoutFile: 0 },
  'app-builder-lib/out/util/electronGet.js': { extractWithoutFile: 0 },
  'node-gyp/lib/install.js': { extractWithoutFile: 1, withoutFileInside: /\bpipeline\s*\(/ },
};
const TAR_ALLOWED_MEMBERS = new Set(['extract', 'create']);
const SYNC_TRUE = /\bsync\s*:\s*(?:true|!0|1)\b/;
const HAS_FILE = /(?:^|[{,\s])(?:file|['"]file['"])\s*[:,}]/;

/**
 * { ok, problems, callers }: ok when every file under `nodeModules` that loads tar is a known caller, uses
 * tar.extract / tar.create alone, never with `sync`, never UnpackSync or the extractSync family, and reads a
 * `file` in every extract() - node-gyp's one piped download aside.
 */
export function tarCallerGuard(nodeModules, { callers = TAR_CALLERS } = {}) {
  const problems = [];
  const found = filesLoading(nodeModules, 'tar');
  if (!found.length) problems.push('no file loads tar any more: the exception has nothing to stand on - remove the decision and this guard');
  for (const { rel, source } of found) {
    const known = callers[rel];
    if (!known) { problems.push(`${rel} loads tar and is not a reviewed caller: read how it uses tar before anything is excepted`); continue; }
    if (/\bUnpackSync\b/.test(source)) problems.push(`${rel} names UnpackSync (the synchronous stream extraction)`);
    if (/\b(?:extract|list|create|replace|update)Sync\b/.test(source)) problems.push(`${rel} names a tar *Sync command`);
    const bindings = [...source.matchAll(/\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*require\(\s*['"]tar['"]\s*\)/g)].map((m) => m[1]);
    if (!bindings.length) { problems.push(`${rel} loads tar in a way this guard does not read (not a plain "const x = require('tar')"): review it`); continue; }
    let withoutFile = 0;
    for (const b of bindings) {
      // the binding as an identifier of its own: not a property (x.tar), not inside a file name ('.tar.gz', "tar.xz")
      const ident = `(?<![.\\w$'"\`/-])${escapeRx(b)}`;
      const member = new RegExp(`${ident}\\.([A-Za-z_$][\\w$]*)|${ident}\\[`, 'g');
      for (const m of source.matchAll(member)) {
        if (!m[1]) { problems.push(`${rel} reads tar by a computed member: review it`); continue; }
        if (!TAR_ALLOWED_MEMBERS.has(m[1])) { problems.push(`${rel} uses tar.${m[1]} (only extract and create were reviewed)`); continue; }
        const after = source.slice(m.index + m[0].length);
        const open = /^\s*\)?\s*\(/.exec(after);
        if (!open) { problems.push(`${rel} takes tar.${m[1]} without calling it: review it`); continue; }
        const args = argumentsAt(source, m.index + m[0].length + open[0].length);
        if (SYNC_TRUE.test(args)) problems.push(`${rel} calls tar.${m[1]} with sync: true`);
        if (m[1] === 'extract' && !HAS_FILE.test(args)) {
          withoutFile++;
          const before = source.slice(Math.max(0, m.index - 600), m.index);
          if (!known.extractWithoutFile) problems.push(`${rel} calls tar.extract without a file option (a stream extraction)`);
          else if (known.withoutFileInside && !known.withoutFileInside.test(before)) problems.push(`${rel} calls tar.extract without a file option outside the reviewed pipeline() call`);
        }
      }
    }
    if (SYNC_TRUE.test(source) && !problems.some((p) => p.startsWith(`${rel} calls`) && p.includes('sync'))) problems.push(`${rel} has a sync: true option (the synchronous API was not reviewed)`);
    if (withoutFile > (known.extractWithoutFile || 0)) problems.push(`${rel} calls tar.extract without a file option ${withoutFile} time(s); ${known.extractWithoutFile || 0} reviewed`);
  }
  return { ok: problems.length === 0, problems, callers: found.map((f) => f.rel) };
}

// ---------------------------------------------------------------------------
// the tar provenance guard: what the callers feed to tar
// ---------------------------------------------------------------------------
/**
 * The versions whose code was read for the provenance argument (2026-12-02). Another version of any of them fails
 * the guard until its download / verify / extract code is read again and the number here is moved.
 * @electron/get 5.1.0 (2026-12-18, read as a diff against 5.0.0): dist/index.js and dist/utils.js alone differ,
 * by one early refusal - downloadArtifact() throws for win32/ia32 and linux/armv7l from Electron 44 on, before
 * anything is downloaded; the download, the cache, validateArtifact() and its sumchecker call are byte for
 * byte 5.0.0's, and the package still extracts nothing itself.
 */
export const TAR_REVIEWED_VERSIONS = {
  'app-builder-lib': '26.18.0',
  'dmg-builder': '26.18.0',
  '@electron/get': '5.1.0',
  '@electron/rebuild': '4.2.1',
  'node-gyp': '12.4.0',
};
/** the lowest Node.js with zstd in zlib (GHSA-72fp-85cc-g945 needs a runtime without it) */
const NODE_WITH_ZSTD = [22, 15, 0];

const readText = (file) => { try { return fs.readFileSync(file, 'utf8'); } catch { return null; } };
const readJson = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };
/** the arguments of a call, split at its top-level commas */
function splitArguments(args) {
  const out = [];
  let depth = 0;
  let quote = '';
  let start = 0;
  for (let i = 0; i < args.length; i++) {
    const ch = args[i];
    if (quote) { if (ch === '\\') i++; else if (ch === quote) quote = ''; continue; }
    if (ch === '\'' || ch === '"' || ch === '`') quote = ch;
    else if (ch === '(' || ch === '[' || ch === '{') depth++;
    else if (ch === ')' || ch === ']' || ch === '}') depth--;
    else if (ch === ',' && depth === 0) { out.push(args.slice(start, i).trim()); start = i + 1; }
  }
  const last = args.slice(start).trim();
  if (last) out.push(last);
  return out;
}
/** every source file under node_modules (nested copies included) whose text contains one of `needles` */
function filesContaining(nodeModules, needles) {
  const found = [];
  const marker = `node_modules${path.sep}`;
  const walk = (dir) => {
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) { if (e.name !== '.bin' && e.name !== '.cache') walk(full); } else if (e.isFile() && SOURCE.test(e.name)) {
        const source = readText(full);
        if (source && needles.some((n) => source.includes(n))) found.push({ rel: full.slice(full.lastIndexOf(marker) + marker.length).split(path.sep).join('/'), source });
      }
    }
  };
  walk(nodeModules);
  return found.sort((a, b) => a.rel.localeCompare(b.rel));
}

/**
 * { ok, problems, facts }: the reason a crafted archive cannot reach tar in this build, checked in the installed
 * code and the project's configuration. Every tar advisory whose precondition is a hostile archive rests on it:
 *
 *   app-builder-lib (the only tar code that runs in a build): tar.extract() is called in extractArchive() alone,
 *   on the archive downloadAndExtract() has just fetched; every toolset download passes `checksums` - sha256
 *   values written in electron-builder's own code, which package-lock.json pins - and @electron/get checks them
 *   before it hands the file over (a non-sha256 value is checked by verifyDownloadedArchive before extraction).
 *   The routes without a pinned checksum need configuration this project does not have: `electronDownload`, a
 *   custom NSIS binary or resources, a framework other than Electron. tar.create() runs for tar.* targets only.
 *
 *   node-gyp: its checksum is compared AFTER the extraction, against a SHASUMS file from the same server, so it
 *   is no provenance at all; the argument is that it never runs - @electron/rebuild calls it for modules with a
 *   binding.gyp, and the tree that is packaged has none, nor does the configuration ask for a rebuild from source.
 */
export function tarProvenanceGuard(dir, { reviewed = TAR_REVIEWED_VERSIONS } = {}) {
  const problems = [];
  const facts = [];
  const nm = path.join(dir, 'node_modules');
  const pkg = readJson(path.join(dir, 'package.json'));
  const lock = readJson(path.join(dir, 'package-lock.json'));
  if (!pkg || !lock) return { ok: false, problems: ['package.json or package-lock.json could not be read'], facts };

  // 1. the code that was read
  for (const [name, version] of Object.entries(reviewed)) {
    const installed = (readJson(path.join(nm, name, 'package.json')) || {}).version;
    if (installed !== version) problems.push(`${name} is ${installed || 'not installed'}; its download and extraction code was read at ${version} - read it again (docs/security/urgent-updates.md, 2026-12-02) and move TAR_REVIEWED_VERSIONS`);
  }

  // 2. app-builder-lib: extraction only of the archive just verified
  const get = readText(path.join(nm, 'app-builder-lib', 'out', 'util', 'electronGet.js'));
  if (!get) problems.push('app-builder-lib/out/util/electronGet.js is missing');
  else {
    const fnStart = get.indexOf('async function extractArchive(');
    const fnEnd = fnStart === -1 ? -1 : get.indexOf('\nasync function ', fnStart + 10);
    const extracts = [...get.matchAll(/\btar\.extract\(/g)].map((m) => m.index);
    if (fnStart === -1 || fnEnd === -1 || !extracts.length || extracts.some((i) => i < fnStart || i > fnEnd)) problems.push('electronGet.js: tar.extract() is called outside extractArchive()');
    const calls = [...get.matchAll(/(?<!function )\bextractArchive\(/g)].map((m) => m.index);
    const dae = get.indexOf('async function downloadAndExtract(');
    const daeEnd = dae === -1 ? -1 : get.indexOf('\n}\n', dae);
    if (calls.length !== 1 || dae === -1 || calls[0] < dae || calls[0] > daeEnd) problems.push(`electronGet.js: extractArchive() is called ${calls.length} time(s); one call, inside downloadAndExtract(), was reviewed`);
    else {
      const body = get.slice(dae, daeEnd);
      const verify = body.indexOf('await verifyDownloadedArchive(downloadedFile, label, expectedChecksum)');
      const cache = body.indexOf('resolveFromArchiveCache(archiveCachePath, label, expectedChecksum)');
      const extract = body.indexOf('extractArchive(downloadedFile, extractDir)');
      if (verify === -1 || verify > extract) problems.push('electronGet.js: the downloaded archive is no longer verified before extractArchive()');
      if (cache === -1 || cache > extract) problems.push('electronGet.js: a cached archive is no longer checked against the expected checksum before extractArchive()');
    }
    const unsafe = [...get.matchAll(/unsafelyDisableChecksums: true/g)].length;
    if (unsafe !== 1 || !get.includes('...(electronGetVerifiableChecksums != null ? { checksums: electronGetVerifiableChecksums } : { unsafelyDisableChecksums: true })')) problems.push('electronGet.js: checksums are switched off somewhere other than the one reviewed place (a non-sha256 checksum, verified by hand before extraction)');
    if (!/const expectedChecksum = parsedChecksums === null \|\| parsedChecksums === void 0 \? void 0 : parsedChecksums\.get\(filenameWithExt\);/.test(get)) problems.push('electronGet.js: downloadBuilderToolset() no longer derives the expected checksum from `checksums`');
  }
  const eg = readText(path.join(nm, '@electron', 'get', 'dist', 'index.js'));
  if (!eg || !/!artifactDetails\.unsafelyDisableChecksums/.test(eg) || !/sumchecker/.test(eg) || !/await validateArtifact\(details, tempDownloadPath, downloadArtifact\)/.test(eg)) problems.push('@electron/get: validateArtifact() no longer checks a download against the given checksums before returning it');

  // 3. every toolset download names a checksum
  // (frameworks/LibUiFramework.js is the Proton / libui framework: its Node.js download takes the checksum from
  // the server it downloads from. It runs for `framework: proton | libui` only, which check 4 refuses.)
  const NON_ELECTRON_FRAMEWORK = 'app-builder-lib/out/frameworks/LibUiFramework.js';
  const downloaders = filesContaining(nm, ['downloadBuilderToolset', 'getBinFromUrl', 'getBinFromCustomLoc']);
  let downloads = 0;
  for (const { rel, source } of downloaders) {
    if (rel === NON_ELECTRON_FRAMEWORK) continue;
    for (const m of source.matchAll(/(?<!function )\bdownloadBuilderToolset\)?\(/g)) {
      const args = argumentsAt(source, m.index + m[0].length);
      downloads++;
      if (!/\bchecksums\b/.test(args)) problems.push(`${rel}: a downloadBuilderToolset() call passes no checksums`);
      if (/checksums:\s*[^,}]*\?[^,}]*:\s*undefined/.test(args) && rel !== 'app-builder-lib/out/binDownload.js') problems.push(`${rel}: a downloadBuilderToolset() call may pass undefined checksums`);
    }
  }
  if (!downloads) problems.push('no downloadBuilderToolset() call was found: the download code changed - read it again');
  for (const { rel, source } of downloaders) {
    for (const m of source.matchAll(/(?<!function )\bgetBinFromUrl\)?\(/g)) {
      const args = splitArguments(argumentsAt(source, m.index + m[0].length));
      if (args.length < 3 || /^(?:undefined|null|void 0)$/.test(args[2])) problems.push(`${rel}: a getBinFromUrl() call passes no checksum`);
    }
  }
  const custom = downloaders.filter((f) => /(?<!function )\bgetBinFromCustomLoc\)?\(/.test(f.source)).map((f) => f.rel).filter((rel) => rel !== 'app-builder-lib/out/toolsets/windows.js');
  if (custom.length) problems.push(`${custom.join(', ')}: a download from a custom location outside the reviewed NSIS options`);
  facts.push(`${downloads} toolset download call(s), each with a pinned checksum`);

  // 4. the project's configuration takes none of the routes without a pinned checksum, and builds no tar.* target
  const build = pkg.build || {};
  const targetsOf = (o) => (o && o.target ? (Array.isArray(o.target) ? o.target : [o.target]) : []).map((t) => (typeof t === 'string' ? t : t && t.target)).filter(Boolean);
  const targets = ['mac', 'linux', 'win', 'mas', 'masDev'].flatMap((k) => targetsOf(build[k]));
  const tarTargets = targets.filter((t) => /^tar\./.test(t));
  if (tarTargets.length) problems.push(`package.json build: the ${tarTargets.join(', ')} target(s) make app-builder-lib create a tar archive - not reviewed`);
  if (build.electronDownload) problems.push('package.json build.electronDownload is set: Electron would come from a configured source, with checksums that can be switched off');
  if (build.nsis && (build.nsis.customNsisBinary || build.nsis.customNsisResources)) problems.push('package.json build.nsis: a custom NSIS binary or resources archive is configured (a download whose checksum is the configuration\'s own)');
  if (build.framework && build.framework !== 'electron') problems.push(`package.json build.framework is ${build.framework}: its Node.js download takes its checksum from the server it downloads from`);
  if (build.nodeGypRebuild) problems.push('package.json build.nodeGypRebuild is set: node-gyp would run');
  if (build.buildDependenciesFromSource) problems.push('package.json build.buildDependenciesFromSource is set: node-gyp would run');
  facts.push(`targets: ${targets.join(', ') || 'none'}`);

  // 5. node-gyp never runs: nothing that is packaged has a binding.gyp
  const native = [];
  if (fs.existsSync(path.join(dir, 'binding.gyp'))) native.push('the project itself');
  for (const [key, entry] of Object.entries(lock.packages || {})) {
    if (!key || entry.dev === true) continue;
    const at = path.join(dir, ...key.split('/'));
    if (fs.existsSync(path.join(at, 'binding.gyp')) || (readJson(path.join(at, 'package.json')) || {}).gypfile === true) native.push(key);
  }
  if (native.length) problems.push(`a native module is in the packaged tree (${native.slice(0, 5).join(', ')}): @electron/rebuild would run node-gyp, whose headers are extracted before their checksum is compared`);

  // 6. the runtime of the build has zstd in zlib
  const floor = /^\s*>=\s*(\d+)(?:\.(\d+))?(?:\.(\d+))?\s*$/.exec((pkg.engines || {}).node || '');
  const have = floor ? [Number(floor[1]), Number(floor[2] || 0), Number(floor[3] || 0)] : null;
  const atLeast = have && (have[0] !== NODE_WITH_ZSTD[0] ? have[0] > NODE_WITH_ZSTD[0] : have[1] !== NODE_WITH_ZSTD[1] ? have[1] > NODE_WITH_ZSTD[1] : have[2] >= NODE_WITH_ZSTD[2]);
  if (!atLeast) problems.push(`package.json engines.node (${(pkg.engines || {}).node || 'unset'}) does not keep the build on Node.js ${NODE_WITH_ZSTD.join('.')} or later`);

  return { ok: problems.length === 0, problems, facts };
}

// ---------------------------------------------------------------------------
// the plist guard: the installed plist has no binary parser
// ---------------------------------------------------------------------------
/** the first plist with parseBinary() (and a parse() that hands binary input to it) */
export const PLIST_BINARY_PARSER_SINCE = 5;
const PLIST_BINARY = /\bparseBinary\b|\bbuildBinary\b|bplist/;

/** every installed copy of `name` under `nodeModules`, nested ones included: [{ dir, rel, version }] */
function copiesInstalled(nodeModules, name) {
  const found = [];
  const walk = (nm) => {
    let entries = [];
    try { entries = fs.readdirSync(nm, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (!e.isDirectory() || e.name === '.bin' || e.name === '.cache') continue;
      const dirs = e.name.startsWith('@') ? (() => { try { return fs.readdirSync(path.join(nm, e.name), { withFileTypes: true }).filter((x) => x.isDirectory()).map((x) => path.join(nm, e.name, x.name)); } catch { return []; } })() : [path.join(nm, e.name)];
      for (const dir of dirs) {
        const pkg = readJson(path.join(dir, 'package.json'));
        if (pkg && pkg.name === name) found.push({ dir, rel: path.relative(nodeModules, dir).split(path.sep).join('/'), version: String(pkg.version || '') });
        walk(path.join(dir, 'node_modules'));
      }
    }
  };
  walk(nodeModules);
  return found.sort((a, b) => a.rel.localeCompare(b.rel));
}

/**
 * { ok, problems, callers, facts }: ok when every installed copy of plist is older than the release that added
 * the binary parser and none of its source files names parseBinary, buildBinary or the bplist format - the
 * vulnerable code of GHSA-rwwr-mcmf-whxp is not in the tree. `callers` are the files that load plist, for the
 * record: what they parse does not matter while the parser is not there.
 */
export function plistBinaryParserGuard(nodeModules) {
  const problems = [];
  const copies = copiesInstalled(nodeModules, 'plist');
  if (!copies.length) problems.push('no copy of plist is installed any more: the exception has nothing to stand on - remove the decision and this guard');
  for (const { dir, rel, version } of copies) {
    const major = Number(version.split('.')[0]);
    if (!Number.isInteger(major) || major >= PLIST_BINARY_PARSER_SINCE) problems.push(`${rel} is plist ${version || '?'}: from ${PLIST_BINARY_PARSER_SINCE}.0.0 on plist has a binary parser and parse() uses it for binary input - the decision is about 3.x; take 5.0.1 or later (5.1.2 completes the fix) and read what the callers parse`);
    const walk = (d) => {
      let entries = [];
      try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
      for (const e of entries) {
        const full = path.join(d, e.name);
        if (e.isDirectory()) { if (e.name !== 'node_modules') walk(full); } else if (e.isFile() && SOURCE.test(e.name)) {
          const source = readText(full);
          if (source && PLIST_BINARY.test(source)) problems.push(`${rel}/${path.relative(dir, full).split(path.sep).join('/')} names the binary property-list format (parseBinary / buildBinary / bplist): the vulnerable code may be present`);
        }
      }
    };
    walk(dir);
  }
  return { ok: problems.length === 0, problems, callers: filesLoading(nodeModules, 'plist').map((f) => f.rel), facts: [`plist ${[...new Set(copies.map((c) => c.version))].join(', ') || '-'}: no binary parser in ${copies.length} installed cop${copies.length === 1 ? 'y' : 'ies'}`] };
}

/** package name -> (repo directory) => { ok, problems, callers }: the guard a decision for that package needs */
export const GUARDS = {
  plist: (dir) => plistBinaryParserGuard(path.join(dir, 'node_modules')),
  tar: (dir) => {
    const callers = tarCallerGuard(path.join(dir, 'node_modules'));
    const provenance = tarProvenanceGuard(dir);
    return { ok: callers.ok && provenance.ok, problems: [...callers.problems, ...provenance.problems], callers: callers.callers, facts: provenance.facts };
  },
};
