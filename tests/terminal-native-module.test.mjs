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
 *     below, and each was compared with the same file in microsoft/node-pty of the same version (published
 *     by Microsoft's own npm account) and found identical, for all six platforms - 1.2.0-beta.18 on
 *     2026-12-04, 1.2.0-beta.19 on 2026-12-22;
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

const VERSION = '1.2.0-beta.19';   // @lydell/node-pty, "based on node-pty@1.2.0-beta.19"
/** The tarball integrity of each package, as reviewed. */
const INTEGRITY = {
  '@lydell/node-pty': 'sha512-/L5do6rkKDreqfWshbcVrb4U49hiGcl2NKe4wMn/XfukEqC209qLIcSdNdD76dZp3d++aHemO49TDIfBgUXsTQ==',
  '@lydell/node-pty-darwin-arm64': 'sha512-EZd2PIxyYyweMQvku/Q0FR2HJ704MSET/fmIjmNmlSJL79Fpw9ZuL1HZfTK+EKKxj4hHuPp1XrESRUZz5aO5aw==',
  '@lydell/node-pty-darwin-x64': 'sha512-8ZLQfpZrLHWjER80OJRV4WYgoO5q/uCGnO7X8q2flcx3bGJ+3U30MjVsTwLB7xltlQ9J/q5m7qah0vDvvONOtg==',
  '@lydell/node-pty-linux-arm64': 'sha512-tT0r1Po/VgbZk2wHyBX5dTJZ+LNa6lkCKBPUYVU9FTU0o7JVL6RCxkAqA6EW+m7w9gTwrZWkwSCjWxPnb9NGkw==',
  '@lydell/node-pty-linux-x64': 'sha512-b7S42RQA6Sh4TMu4gS7xqKngi0UyjV+MIyPKDOCEKGe7eaC7yeP+6pDM2mhg9pS7tp6KOkcl3849cQjZbR+60A==',
  '@lydell/node-pty-win32-arm64': 'sha512-waEKwusRNjDhNaC4nEYcAjnCpcV/Z8rsXt1XHpLRUnMd5qdzhjiQTvFrBqy5oEpGjYFpILznfh0ktqQmNxf8xQ==',
  '@lydell/node-pty-win32-x64': 'sha512-Uwmuo/roPYPa5iSxuW4nQZlSgGYjF+td6oOOgtQvv29VU3BLyT7FiBfflirNbEVAoasy+kdpNkoe4rUbnbPX7Q==',
};
/** sha256 of every binary, per platform package: identical to microsoft/node-pty@1.2.0-beta.19's prebuilds. */
const BINARIES = {
  'darwin-arm64': { 'prebuilds/darwin-arm64/pty.node': '154126fa3e72ab0d6ae485979fc0b4a257fecdc77c673a46b7be972b2eca9d43', 'prebuilds/darwin-arm64/spawn-helper': '4e419a4b22cafb02773d564b1a5247208ca4de7fe2bef2baf1815ad65146937e' },
  'darwin-x64': { 'prebuilds/darwin-x64/pty.node': '488751fbf1866622a731ce11983d2d5b4ada2cdc840a270e41513d85eee8ce33', 'prebuilds/darwin-x64/spawn-helper': '53f41c374a81b4aa86c7e24ca4f387603df2b275289b0b17f07846854554dbdb' },
  'linux-arm64': { 'prebuilds/linux-arm64/pty.node': '19e94a4605aa6f02be788434400621fad0ff1b018f449920fbe363b12230f313' },
  'linux-x64': { 'prebuilds/linux-x64/pty.node': 'ab8de5ac0377b2695852c17189389aec041b1f3cb5ad5d7c6ad0dd3ae1c4df8d' },
  'win32-arm64': {
    'prebuilds/win32-arm64/conpty.node': '035d196474c19a64df6f6c253a6dc9e1b8dfe16363298e32ded708c62c8fc9ff', 'prebuilds/win32-arm64/conpty_console_list.node': 'fa3c4bfecd09698ac116040826c9253e0da7b0f6ccc5c6a6c0098bedfc813e11',
    'prebuilds/win32-arm64/conpty/conpty.dll': 'b3a9f975c51d5b9b96d290bf784e990e3f85203b063c21614457353f566266ff', 'prebuilds/win32-arm64/conpty/OpenConsole.exe': '7fa560be0c9b6c81db5d1b855a4a6e0f3ee5a2ea75d36eebb3ae44443b8d4866',
  },
  'win32-x64': {
    'prebuilds/win32-x64/conpty.node': 'b1b023ece9192952fbd4e4b7138ed28fc7f48dddd669723653f904a60ba59f9f', 'prebuilds/win32-x64/conpty_console_list.node': '1af922b964b022f95e6b004f7e69decce932c957db3c9704dfd9eb8922f99565',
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
