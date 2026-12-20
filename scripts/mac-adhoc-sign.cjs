#!/usr/bin/env node
// Ad-hoc code signing of the macOS app (electron-builder afterPack hook, and
// the checker of the result).
//
// There is no Apple Developer ID yet, so the app cannot be signed with a
// real identity or notarised. Left alone, electron-builder then ships the
// bundle with nothing but the linker's ad-hoc signature on Electron's main
// executable: identifier "Electron", Info.plist not bound, no
// Contents/_CodeSignature - and a signature that says resources must be
// sealed while none are. Gatekeeper reports a downloaded copy of that as
// "damaged and can't be opened". An ad-hoc signature ("-": no certificate,
// no keychain, no network) over the WHOLE bundle is valid code: Gatekeeper
// then says the developer cannot be verified, which the user can override
// (System Settings > Privacy & Security > Open Anyway).
//
// Why a hook and not electron-builder's own `mac.identity: "-"`: in
// electron-builder 26.18 that path still runs `security find-identity`
// against the keychain search list first - whatever
// CSC_IDENTITY_AUTO_DISCOVERY says - and takes any real identity whose name
// contains "-" before falling back to ad-hoc. package.json therefore sets
// `mac.identity: null` (electron-builder never looks at a keychain) and
// this hook signs, with /usr/bin/codesign alone.
//
// How: inside-out, never `codesign --deep` for signing. Every Mach-O file
// and every nested bundle (.framework, .app, ...) is signed before the
// bundle that contains it, the app itself last: Electron Framework and its
// libraries, the Helper apps, the PyInstaller backend in
// Contents/Resources/flask-backend (its launcher, Python.framework, every
// .so / .dylib), native .node modules.
//
// No hardened runtime (`--options runtime`): it is a notarisation
// requirement, and notarisation needs the Developer ID this build does not
// have. With an ad-hoc signature there is no Team ID, so the hardened
// runtime's library validation would refuse the app's own libraries unless
// it is switched off again by entitlement - together with the JIT and
// unsigned-memory exceptions Electron (V8) and the frozen Python (cffi)
// need. What would remain is little, at the price of a launch-time risk in
// a build nobody can notarise. It belongs with the Developer ID work.
//
//   electron-builder: "afterPack": "scripts/mac-adhoc-sign.cjs"
//   node scripts/mac-adhoc-sign.cjs verify <Jacarium.app | .dmg | .zip> ...
//       checks each one (a dmg is mounted read-only, a zip extracted to a
//       temporary directory) and exits 1 when a signature is not as above.
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');

const CODESIGN = '/usr/bin/codesign';
// directories that are code bundles of their own: signed as a whole, after what is inside them
const BUNDLE_EXTENSIONS = new Set(['.app', '.framework', '.bundle', '.xpc', '.plugin', '.appex']);
const MACHO_MAGICS = new Set([
  0xfeedface, 0xfeedfacf, 0xcefaedfe, 0xcffaedfe,   // thin, 32 / 64 bit, either byte order
  0xcafebabe, 0xcafebabf, 0xbebafeca, 0xbfbafeca,   // universal
]);

function run(cmd, args) {
  try {
    return execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (err) {
    const detail = `${err.stdout || ''}${err.stderr || ''}`.trim();
    throw new Error(`${path.basename(cmd)} ${args.join(' ')}\n${detail || err.message}`, { cause: err });
  }
}

function isMachO(file) {
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    const head = Buffer.alloc(4);
    if (fs.readSync(fd, head, 0, 4, 0) < 4) return false;
    return MACHO_MAGICS.has(head.readUInt32BE(0));
  } catch {
    return false;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

const isBundleDir = (dir) => BUNDLE_EXTENSIONS.has(path.extname(dir).toLowerCase());

/**
 * What to sign under (and including) the app, in signing order: the deepest
 * first, a bundle after everything it contains. Symbolic links are never
 * followed or signed (PyInstaller links many libraries; a framework's
 * top-level entries are links into Versions/).
 */
function signingOrder(appPath) {
  const order = [];
  const walk = (dir) => {
    const entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        walk(full);
        if (isBundleDir(full)) order.push(full);
      } else if (entry.isFile() && isMachO(full)) {
        order.push(full);
      }
    }
  };
  walk(appPath);
  order.push(appPath);
  return order;
}

function signOne(target) {
  // --force replaces the linker's / PyInstaller's own ad-hoc signature; --timestamp=none: an ad-hoc
  // signature cannot carry a secure timestamp, and the build must not call Apple's timestamp service
  run(CODESIGN, ['--force', '--sign', '-', '--timestamp=none', target]);
}

/** Ad-hoc sign the whole app bundle, inside-out. Returns the number of signed items. */
function adhocSign(appPath) {
  if (!fs.existsSync(path.join(appPath, 'Contents', 'Info.plist'))) throw new Error(`mac-adhoc-sign: not an app bundle: ${appPath}`);
  const order = signingOrder(appPath);
  for (const target of order) signOne(target);
  return order.length;
}

/** `codesign -dv` of a path, as { identifier, flags, infoPlistBound, sealedResources, signature, raw }. */
function describe(target) {
  // codesign prints the description on stderr
  const res = spawnSync(CODESIGN, ['-dv', '--verbose=2', target], { encoding: 'utf8' });
  if (res.status !== 0) throw new Error(`codesign -dv ${target}\n${`${res.stdout || ''}${res.stderr || ''}`.trim() || res.error?.message || `exit ${res.status}`}`);
  const raw = res.stderr || '';
  const field = (name) => (raw.match(new RegExp(`^${name}=(.*)$`, 'm')) || [])[1] ?? null;
  return {
    identifier: field('Identifier'),
    signature: field('Signature'),
    flags: (raw.match(/flags=(\S+)/) || [])[1] ?? null,
    infoPlistBound: /^Info\.plist entries=\d+$/m.test(raw),
    sealedResources: /^Sealed Resources version=\d+/m.test(raw),
    raw: raw.trim(),
  };
}

/**
 * Check a signed app. Returns { ok, problems, description, nested }: `problems`
 * lists what is wrong (empty when ok), `nested` the number of Mach-O files and
 * bundles inside that were checked one by one.
 */
function verifyApp(appPath, { identifier } = {}) {
  const problems = [];
  let description = null;
  try {
    run(CODESIGN, ['--verify', '--deep', '--strict', '--verbose=2', appPath]);
  } catch (err) {
    problems.push(err.message);
  }
  try {
    description = describe(appPath);
    if (identifier && description.identifier !== identifier) problems.push(`identifier is ${description.identifier}, expected ${identifier}`);
    if (!description.infoPlistBound) problems.push('Info.plist is not bound to the signature');
    if (!description.sealedResources) problems.push('the resources are not sealed');
    if (description.flags && description.flags.includes('linker-signed')) problems.push(`only the linker's signature (flags ${description.flags})`);
  } catch (err) {
    problems.push(err.message);
  }
  if (!fs.existsSync(path.join(appPath, 'Contents', '_CodeSignature', 'CodeResources'))) problems.push('no Contents/_CodeSignature/CodeResources');
  // `--verify --deep` follows nested code in the standard places only; the backend's binaries sit in
  // Contents/Resources, sealed as resources. Each must carry a valid signature of its own too - an
  // unsigned or broken Mach-O there cannot be loaded on Apple silicon.
  const order = signingOrder(appPath).slice(0, -1);
  for (const target of order) {
    try {
      run(CODESIGN, ['--verify', '--strict', target]);
    } catch (err) {
      problems.push(err.message);
    }
  }
  return { ok: problems.length === 0, problems, description, nested: order.length };
}

/** The bundle identifier the build is configured with (package.json build.appId). */
function configuredAppId() {
  return require(path.join(__dirname, '..', 'package.json')).build.appId;
}

// --- electron-builder hook -------------------------------------------------
async function afterPack(context) {
  // 'mas' builds are signed by electron-builder with a real identity or not at all
  if (context.electronPlatformName !== 'darwin') return;
  const appPath = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`);
  if (process.platform !== 'darwin') {
    // a macOS zip packed on Linux (rebuild.sh --platform mac on a Linux host): there is no codesign
    console.warn(`  • mac-adhoc-sign: SKIPPED - ${path.basename(appPath)} was packed on ${process.platform}, which has no codesign; this build stays unsigned and macOS will call a downloaded copy damaged`);
    return;
  }
  const identifier = context.packager.appInfo.id;
  const count = adhocSign(appPath);
  const result = verifyApp(appPath, { identifier });
  if (!result.ok) throw new Error(`mac-adhoc-sign: ${appPath} did not verify after signing:\n- ${result.problems.join('\n- ')}`);
  console.log(`  • mac-adhoc-sign: ad-hoc signed ${count} items  app=${path.basename(appPath)} identifier=${result.description.identifier} flags=${result.description.flags}`);
}

// --- command line ----------------------------------------------------------
function findApps(dir) {
  return fs.readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isDirectory() && e.name.endsWith('.app'))
    .map((e) => path.join(dir, e.name));
}

/** Run fn(appPath) for the app(s) a path stands for: an .app itself, or those inside a .dmg / .zip. */
function withApps(target, fn) {
  const ext = path.extname(target).toLowerCase();
  if (ext === '.app') return [fn(target)];
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'mac-adhoc-verify-'));
  try {
    if (ext === '.dmg') {
      const mount = path.join(scratch, 'mnt');
      fs.mkdirSync(mount);
      run('/usr/bin/hdiutil', ['attach', '-nobrowse', '-readonly', '-noautoopen', '-mountpoint', mount, target]);
      try {
        const apps = findApps(mount);
        if (!apps.length) throw new Error(`no .app in ${target}`);
        return apps.map(fn);
      } finally {
        run('/usr/bin/hdiutil', ['detach', mount]);
      }
    }
    if (ext === '.zip') {
      // ditto, as Finder's Archive Utility: keeps the symbolic links the signature covers
      run('/usr/bin/ditto', ['-x', '-k', target, scratch]);
      const apps = findApps(scratch);
      if (!apps.length) throw new Error(`no .app in ${target}`);
      return apps.map(fn);
    }
    throw new Error(`${target}: not an .app, .dmg or .zip`);
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}

function main(argv) {
  const [command, ...targets] = argv;
  if (command !== 'verify' || !targets.length) {
    console.error('usage: node scripts/mac-adhoc-sign.cjs verify <Jacarium.app | file.dmg | file.zip> ...');
    return 2;
  }
  if (process.platform !== 'darwin') {
    console.error('mac-adhoc-sign verify: needs macOS (codesign)');
    return 2;
  }
  const identifier = configuredAppId();
  let failed = false;
  for (const target of targets) {
    try {
      withApps(target, (appPath) => {
        const result = verifyApp(appPath, { identifier });
        const where = appPath === target ? target : `${target} > ${path.basename(appPath)}`;
        if (result.ok) {
          console.log(`ok       ${where}: identifier ${result.description.identifier}, ${result.description.flags}, Info.plist bound, resources sealed, ${result.nested} nested binaries and bundles valid`);
        } else {
          failed = true;
          console.error(`FAILED   ${where}:\n- ${result.problems.join('\n- ')}`);
        }
      });
    } catch (err) {
      failed = true;
      console.error(`FAILED   ${target}: ${err.message}`);
    }
  }
  return failed ? 1 : 0;
}

module.exports = afterPack;
module.exports.default = afterPack;
Object.assign(module.exports, { adhocSign, verifyApp, describe, signingOrder, configuredAppId, withApps });

if (require.main === module) process.exitCode = main(process.argv.slice(2));
