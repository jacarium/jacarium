#!/usr/bin/env node
/**
 * The terminal's native module, held to what was reviewed when it was added (2026-12-04,
 * docs/security/native-modules.md).
 *
 * The integrated terminal needs a pseudo-terminal, which is native code. The project builds nothing natively
 * and its audit gate rests on that: tests/helpers/audit-exceptions.mjs's tar provenance guard says node-gyp
 * never runs, because nothing that is packaged has a binding.gyp. The terminal therefore uses
 * @lydell/node-pty - microsoft/node-pty's own prebuilt binaries, repackaged one package per platform, with no
 * install script, no binding.gyp and no dependency - instead of node-pty itself (which ships a binding.gyp and
 * an install script that falls back to `node-gyp rebuild`, and has no Linux prebuilt in its stable line).
 * This test keeps that true and bound to the reviewed bytes:
 *
 *   - package.json pins @lydell/node-pty to ONE exact version; the lock holds it and the six platform packages
 *     at that version, each optional, each for one os / cpu, each with the tarball integrity that was reviewed;
 *   - no @lydell or @xterm package has an install script, a binding.gyp, `gypfile` or a dependency - in the
 *     lock, and in what is installed here;
 *   - the binaries installed for this platform are byte for byte the reviewed ones: their sha256 is pinned
 *     below, and on 2026-12-04 each was compared with the same file in microsoft/node-pty@1.2.0-beta.18
 *     (published by Microsoft's own npm account) and found identical, for all six platforms;
 *   - the tar provenance guard still passes UNCHANGED with the module in the tree (it is imported from the
 *     gate's own helper and run as it is);
 *   - the build configuration never rebuilds native modules (`npmRebuild: false`, no nodeGypRebuild, no
 *     buildDependenciesFromSource) and unpacks the platform packages from the asar (a .node file and the
 *     macOS spawn-helper must be real files; the macOS ad-hoc signing hook signs every Mach-O file it finds);
 *   - only electron/terminal-manager.cjs loads the module, lazily and inside a try: an app without it starts.
 *
 * Moving to another version means reading it again: the versions, integrities and hashes here are moved by
 * hand, with the comparison against microsoft/node-pty repeated.
 *
 * Run: node tests/terminal-native-module.test.mjs
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { tarProvenanceGuard } from './helpers/audit-exceptions.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail ? ' | ' + String(detail).slice(0, 700) : ''}`); if (!ok) failed++; };
const readJson = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };
const sha256 = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

const VERSION = '1.2.0-beta.18';   // @lydell/node-pty, "based on node-pty@1.2.0-beta.18"
/** The tarball integrity of each package, as reviewed. */
const INTEGRITY = {
  '@lydell/node-pty': 'sha512-ryy4liRcw6QBBKWDIbJgTW7Pw8NI2xjri/5s/LZg/jJ8ZVg8MgA1xI/vjpT5qTvDvPjUpU5NybJBrKRgK/QvlA==',
  '@lydell/node-pty-darwin-arm64': 'sha512-gJizeNHkkKCoggtj5Q0yf4btK6dPfr7E063SrOh1jHXp3IyjiErU4KwT7Cn29qb/OY5pBo/Utctenl03MyBtAg==',
  '@lydell/node-pty-darwin-x64': 'sha512-xnJQz+i5v7pkR1xo14ffTwvMm2DoK3KqPACQaJqxtMVkM7ojv14/KmkaV2jte7Q0BIzfU+VbKVUL9Zmf23G8VQ==',
  '@lydell/node-pty-linux-arm64': 'sha512-fM8jRcZDZwG7ihEOx/R7N1aGHdT4Fd6IQj1d6Jp7Qb9FeDWlIwLuVlxUkJOsW4V1ZmJe1xZl2+WR0RjqMvb2+Q==',
  '@lydell/node-pty-linux-x64': 'sha512-LGikvfcvoPrxXO7o1gCsd5ErrRWnQFYLxjJfX0uwBpi0oGPiTERUBLzKspzZs7wjXZqF30mnNB/C09uotu5vRA==',
  '@lydell/node-pty-win32-arm64': 'sha512-S6h4G3zYGe+pPQxhlNxg+MvJNUIwXFxhnUufx1QT45TgratKMxQfoGPidvnwoLwuXQ3hqQ7SsI93rH8RUoL09g==',
  '@lydell/node-pty-win32-x64': 'sha512-wBSMeAwEL04t694ln+QbLnc98YeF3mAwWm/NP8acYDAobPw/WK7KKpk8z07iyxv0gRH2Z2/L/f6vgtnBgxE0Bg==',
};
/** sha256 of every binary, per platform package: identical to microsoft/node-pty@1.2.0-beta.18's prebuilds. */
const BINARIES = {
  'darwin-arm64': { 'prebuilds/darwin-arm64/pty.node': 'f983005bf974757273c43bf4f4d0aa06c9b8ed23727ac7216c360e8b4f910016', 'prebuilds/darwin-arm64/spawn-helper': 'b048430502a56571754816110c0c949de3db45bfd8d70f4c4ab77034ff8b84d3' },
  'darwin-x64': { 'prebuilds/darwin-x64/pty.node': '18556f115c210c569a4e096b95d666fa46b55eb03e19b4c1ecbfb9550b844639', 'prebuilds/darwin-x64/spawn-helper': 'bc40532ee0c44ce57cc627dcd2934e189c09e17bc227a484df2eaa053acd0252' },
  'linux-arm64': { 'prebuilds/linux-arm64/pty.node': '38feeae040a5368badc0c0124fdaeadb4ead9dc7bbfd910d85765ffe64e102eb' },
  'linux-x64': { 'prebuilds/linux-x64/pty.node': 'adf50727d557bb6e6ecd2a8657f3758107576e6ff443db3f594b4e1330f3a305' },
  'win32-arm64': {
    'prebuilds/win32-arm64/conpty.node': '308bebfe7811c45383ea21a67bb53d332ce6c7d46c41fc74e0417727874ce85d', 'prebuilds/win32-arm64/conpty_console_list.node': 'ad254f30cd4709ddf256bf4d05ee27a0e2d4381deb44c3c2cc9b29fbeca16383',
    'prebuilds/win32-arm64/conpty/conpty.dll': 'b3a9f975c51d5b9b96d290bf784e990e3f85203b063c21614457353f566266ff', 'prebuilds/win32-arm64/conpty/OpenConsole.exe': '7fa560be0c9b6c81db5d1b855a4a6e0f3ee5a2ea75d36eebb3ae44443b8d4866',
  },
  'win32-x64': {
    'prebuilds/win32-x64/conpty.node': '4d2112f9316c9927145e821f20d470369c7ac8ffe63e981fb62a57c303f7f488', 'prebuilds/win32-x64/conpty_console_list.node': 'e57843ce4fcac607c8c0fabc89c4c475c9aa5b98166fd6e10f4751882223e500',
    'prebuilds/win32-x64/conpty/conpty.dll': '3319b484b80bb53d1f4d0a9eb0ea60fd0f61da69db7280ca43b84215f19245ff', 'prebuilds/win32-x64/conpty/OpenConsole.exe': '7f68c840226505004215c0b82d4e502c24b5bc3f4b93c4baaaa19bd679c0def8',
  },
};
const PLATFORM_PACKAGES = Object.keys(BINARIES).map((p) => `@lydell/node-pty-${p}`);

const pkg = readJson(path.join(REPO, 'package.json'));
const lock = readJson(path.join(REPO, 'package-lock.json'));
const entry = (name) => (lock.packages || {})[`node_modules/${name}`] || null;

// --- the pin -------------------------------------------------------------------------------------------------------
check('package.json pins @lydell/node-pty to one exact version (no range: a pre-release line is never followed by itself)', pkg.dependencies['@lydell/node-pty'] === VERSION, pkg.dependencies['@lydell/node-pty']);
check('node-pty itself (binding.gyp, an install script that falls back to node-gyp) is not a dependency', !('node-pty' in { ...pkg.dependencies, ...pkg.devDependencies }) && !entry('node-pty') && !Object.keys(lock.packages).some((k) => /(^|\/)node_modules\/node-pty$/.test(k)));
const root = entry('@lydell/node-pty');
check('the lock holds the package at that version with the reviewed integrity, from the npm registry', !!root && root.version === VERSION && root.integrity === INTEGRITY['@lydell/node-pty'] && /^https:\/\/registry\.npmjs\.org\/@lydell\/node-pty\/-\//.test(root.resolved), JSON.stringify(root));
check('...which names exactly the six platform packages, at the same exact version', JSON.stringify(Object.keys(root.optionalDependencies || {}).sort()) === JSON.stringify([...PLATFORM_PACKAGES].sort()) && Object.values(root.optionalDependencies).every((v) => v === VERSION) && !root.dependencies);
for (const name of PLATFORM_PACKAGES) {
  const e = entry(name);
  const [, os, cpu] = /node-pty-([a-z0-9]+)-([a-z0-9]+)$/.exec(name);
  check(`${name}: in the lock at ${VERSION}, optional, for ${os} / ${cpu} only, with the reviewed integrity`, !!e && e.version === VERSION && e.optional === true && JSON.stringify(e.os) === JSON.stringify([os]) && JSON.stringify(e.cpu) === JSON.stringify([cpu]) && e.integrity === INTEGRITY[name] && e.resolved.startsWith('https://registry.npmjs.org/'), JSON.stringify(e));
}

// --- nothing that builds ---------------------------------------------------------------------------------------------
const family = Object.entries(lock.packages).filter(([key]) => /node_modules\/@(lydell|xterm)\//.test(key));
check('the lock marks no @lydell or @xterm package as having an install script, and none has a dependency', family.length === 10 && family.every(([, e]) => !e.hasInstallScript && !e.dependencies && !e.peerDependencies), family.filter(([, e]) => e.hasInstallScript || e.dependencies).map(([k]) => k).join(','));
check('none of them is a development-only package: they ship, so the licence list and the audit of the shipped tree cover them', family.every(([, e]) => e.dev !== true));
const installed = family.map(([key]) => path.join(REPO, key)).filter((dir) => fs.existsSync(dir));
const SCRIPT_HOOKS = ['preinstall', 'install', 'postinstall', 'prepare', 'preuninstall', 'postuninstall'];
const offenders = [];
for (const dir of installed) {
  const manifest = readJson(path.join(dir, 'package.json')) || {};
  if (fs.existsSync(path.join(dir, 'binding.gyp')) || manifest.gypfile === true) offenders.push(`${path.relative(REPO, dir)}: binding.gyp / gypfile`);
  for (const hook of SCRIPT_HOOKS) if (manifest.scripts && manifest.scripts[hook]) offenders.push(`${path.relative(REPO, dir)}: ${hook} script`);
  if (manifest.dependencies && Object.keys(manifest.dependencies).length) offenders.push(`${path.relative(REPO, dir)}: dependencies`);
  const gyp = [];
  (function walk(d) { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (/\.(gyp|gypi|cc|cpp|c|h)$/.test(e.name)) gyp.push(p); } })(dir);
  if (gyp.length) offenders.push(`${path.relative(REPO, dir)}: build sources (${gyp.length})`);
}
check(`what is installed here (${installed.length} packages) has no binding.gyp, no gypfile, no install script, no dependency and no native source to compile`, installed.length >= 4 && offenders.length === 0, offenders.join('; '));

// --- the reviewed bytes --------------------------------------------------------------------------------------------------
const host = `${process.platform}-${process.arch}`;
const hostDir = path.join(REPO, 'node_modules', '@lydell', `node-pty-${host}`);
if (!BINARIES[host]) {
  console.log(`SKIP: no prebuilt terminal binary exists for ${host} (the app runs without terminals there)`);
} else if (!fs.existsSync(hostDir)) {
  check(`the platform package for ${host} is installed (npm ci without --omit=optional)`, false, hostDir);
} else {
  const got = Object.fromEntries(Object.keys(BINARIES[host]).map((rel) => [rel, fs.existsSync(path.join(hostDir, rel)) ? sha256(path.join(hostDir, rel)) : 'missing']));
  check(`the binaries installed for ${host} are byte for byte the reviewed ones (identical to microsoft/node-pty@${VERSION})`, JSON.stringify(got) === JSON.stringify(BINARIES[host]), JSON.stringify(got));
  const native = [];
  (function walk(d) { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (/\.(node|dll|exe|dylib|so)$/.test(e.name) || e.name === 'spawn-helper') native.push(path.relative(hostDir, p).split(path.sep).join('/')); } })(hostDir);
  check('...and there is no other binary in the package', JSON.stringify(native.sort()) === JSON.stringify(Object.keys(BINARIES[host]).sort()), native.join(','));
  if (process.platform !== 'win32') check('the macOS / Linux helper and module are files of the package, not links', Object.keys(BINARIES[host]).every((rel) => fs.lstatSync(path.join(hostDir, rel)).isFile()));
  if (process.platform === 'darwin') check('the spawn-helper is executable (node-pty starts every terminal through it on macOS)', (fs.statSync(path.join(hostDir, `prebuilds/${host}/spawn-helper`)).mode & 0o111) !== 0);
  // loaded in a process of its own: a prebuilt N-API module, nothing compiled
  let loaded = '';
  try { loaded = execFileSync(process.execPath, ['-e', 'const p = require("@lydell/node-pty"); process.stdout.write(typeof p.spawn)'], { cwd: REPO, encoding: 'utf8', timeout: 20000 }); } catch (error) { loaded = `threw: ${error.message}`; }
  check('the module loads as it is (no build step ran, none exists)', loaded === 'function', loaded);
}

// --- the gate's own guard, as it is --------------------------------------------------------------------------------------
const guard = tarProvenanceGuard(REPO);
check('the tar provenance guard (tests/helpers/audit-exceptions.mjs, unchanged) still passes with the terminal module in the tree: node-gyp never runs', guard.ok === true, guard.problems.join(' | '));

// --- the build -------------------------------------------------------------------------------------------------------------
const build = pkg.build || {};
check('the build never rebuilds native modules: npmRebuild is false, and neither nodeGypRebuild nor buildDependenciesFromSource is set', build.npmRebuild === false && !build.nodeGypRebuild && !build.buildDependenciesFromSource);
check('the platform packages are unpacked from the asar (a native module and its helper must be real files on disk)', Array.isArray(build.asarUnpack) && build.asarUnpack.includes('node_modules/@lydell/node-pty-*/**'), JSON.stringify(build.asarUnpack));
const signer = fs.readFileSync(path.join(REPO, 'scripts', 'mac-adhoc-sign.cjs'), 'utf8');
check('the macOS ad-hoc signing hook signs every Mach-O file under the app - the unpacked pty.node and spawn-helper included', build.afterPack === 'scripts/mac-adhoc-sign.cjs' && /isMachO\(full\)/.test(signer) && /walk\(appPath\)/.test(signer));

// --- who loads it ------------------------------------------------------------------------------------------------------------
const loaders = [];
for (const dir of ['electron', 'src', 'scripts']) {
  (function walk(d) { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (/\.(c|m)?jsx?$/.test(e.name) && /(?:require\(|from\s*|import\(\s*)['"]@lydell\/node-pty/.test(fs.readFileSync(p, 'utf8'))) loaders.push(path.relative(REPO, p).split(path.sep).join('/')); } })(path.join(REPO, dir));
}
const manager = fs.readFileSync(path.join(REPO, 'electron', 'terminal-manager.cjs'), 'utf8');
check('only electron/terminal-manager.cjs loads the module (the window never does)', JSON.stringify(loaders) === JSON.stringify(['electron/terminal-manager.cjs']), loaders.join(','));
check('...lazily and inside a try: an app without the module still starts, and the Terminal tab says why it has no terminals', /function loadPty\(\) \{\s*try \{ return \{ pty: require\('@lydell\/node-pty'\) \}; \} catch \(error\) \{ return \{ error \}; \}/.test(manager) && !/^const .*require\('@lydell\/node-pty'\)/m.test(manager));

console.log(failed ? `\n${failed} check(s) FAILED` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
