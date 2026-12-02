/**
 * The macOS app is ad-hoc signed as a whole bundle (4.5.3). Before, the
 * build carried only the linker's signature on Electron's main executable
 * (identifier "Electron", Info.plist not bound, no sealed resources) and a
 * downloaded copy was reported as "damaged and can't be opened".
 *
 *   - static, on every platform: package.json's build config signs through
 *     scripts/mac-adhoc-sign.cjs and never asks a keychain for an identity
 *     (mac.identity null - NOT "-", which makes electron-builder 26 run
 *     `security find-identity`); the workflow keeps identity discovery off
 *     and verifies the signature after packaging;
 *   - the signing order of the hook on a made-up bundle: the deepest first,
 *     a bundle after its contents, symbolic links left alone, the app last;
 *   - on macOS, when a packaged app of THIS version exists under
 *     dist-electron: `codesign --verify --deep --strict` passes, the
 *     resources are sealed, Info.plist is bound, the identifier is the
 *     appId, and every Mach-O inside (Electron Framework, the Helpers, the
 *     PyInstaller backend and its libraries) carries a valid signature.
 *     Otherwise that part SKIPs.
 * Run: node tests/macos-codesign.test.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { testablePackagedApp } from './helpers/packaged-app.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const req = createRequire(path.join(REPO, 'package.json'));
const signer = req('./scripts/mac-adhoc-sign.cjs');
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${detail ? ' | ' + String(detail).slice(0, 600) : ''}`); if (!ok) failed++; };

// --- the build configuration -------------------------------------------------
const pkg = JSON.parse(fs.readFileSync(path.join(REPO, 'package.json'), 'utf8'));
const build = pkg.build || {};
check('package.json build.afterPack is the ad-hoc signing hook, and the hook exists', build.afterPack === 'scripts/mac-adhoc-sign.cjs' && typeof signer === 'function' && signer.default === signer, String(build.afterPack));
check('build.mac.identity is null: electron-builder never looks for an identity in a keychain', Object.hasOwn(build.mac || {}, 'identity') && build.mac.identity === null, JSON.stringify(build.mac?.identity));
check('no hardened runtime and no entitlements are configured for the ad-hoc build', build.mac?.hardenedRuntime === undefined && build.mac?.entitlements === undefined && build.mac?.entitlementsInherit === undefined);
check('the hook is not shipped inside the app (build.files has no scripts/)', !(build.files || []).some((p) => p.startsWith('scripts')), JSON.stringify(build.files));
check('the identifier the hook expects is the appId', signer.configuredAppId() === build.appId && /^[a-z0-9.-]+$/i.test(build.appId || ''), build.appId);

const hookSrc = fs.readFileSync(path.join(REPO, 'scripts', 'mac-adhoc-sign.cjs'), 'utf8');
const hookCode = hookSrc.split('\n').filter((l) => !l.trim().startsWith('//')).join('\n');
check('the hook signs ad-hoc with codesign only: no `security` (keychain) command, no --deep, no timestamp service', hookCode.includes("'--sign', '-'") && hookCode.includes("'--timestamp=none'") && !/security/.test(hookCode) && !/'--deep'[^\n]*'--sign'|'--sign'[^\n]*'--deep'/.test(hookCode) && !/keychain/i.test(hookCode));

const workflow = fs.readFileSync(path.join(REPO, '.github', 'workflows', 'build.yml'), 'utf8');
check('build.yml keeps identity discovery off', /CSC_IDENTITY_AUTO_DISCOVERY:\s*'false'/.test(workflow));
const verifyStep = workflow.match(/- name: [^\n]*ad-hoc[^\n]*\n(?:[ \t]+[^\n]*\n|\n)*?[ \t]+run: \|\n((?:[ \t]{10,}[^\n]*\n|\n)+)/i);
check('build.yml verifies the signature after packaging, on the macOS runner only, the app and the dmg', !!verifyStep && /if: matrix\.platform == 'mac'/.test(verifyStep[0]) && /mac-adhoc-sign\.cjs verify/.test(verifyStep[1]) && /Jacarium\.app/.test(verifyStep[1]) && /\.dmg/.test(verifyStep[1]), verifyStep ? verifyStep[1].trim() : 'no such step');
check('that step comes after the build and before the installers are collected', !!verifyStep && workflow.indexOf('- name: Build') < workflow.indexOf(verifyStep[0]) && workflow.indexOf(verifyStep[0]) < workflow.indexOf('- name: Collect the installers'));

// --- the signing order, on a made-up bundle ------------------------------------
{
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'macos-codesign-order-'));
  try {
    const app = path.join(tmp, 'Demo.app');
    const macho = Buffer.from([0xcf, 0xfa, 0xed, 0xfe, 0, 0, 0, 0]);   // 64-bit little-endian Mach-O magic
    const put = (rel, data) => { const f = path.join(app, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, data); };
    put('Contents/Info.plist', '<plist/>');
    put('Contents/MacOS/Demo', macho);
    put('Contents/Frameworks/Lib.framework/Versions/A/Lib', macho);
    put('Contents/Frameworks/Lib.framework/Versions/A/Libraries/libx.dylib', macho);
    put('Contents/Frameworks/Demo Helper.app/Contents/MacOS/Demo Helper', macho);
    put('Contents/Resources/backend/backend', macho);
    put('Contents/Resources/backend/_internal/mod.so', macho);
    put('Contents/Resources/backend/_internal/data.txt', 'not code');
    put('Contents/Resources/backend/_internal/tiny', 'ab');
    fs.symlinkSync('Versions/A/Lib', path.join(app, 'Contents/Frameworks/Lib.framework/Lib'));
    fs.symlinkSync('mod.so', path.join(app, 'Contents/Resources/backend/_internal/link.so'));
    const order = signer.signingOrder(app).map((p) => path.relative(tmp, p));
    const at = (rel) => order.indexOf(rel);
    check('every Mach-O file and nested bundle is listed once, nothing else', order.length === 9 && new Set(order).size === 9 && !order.some((p) => /data\.txt|tiny|Info\.plist/.test(p)), order.join(', '));
    check('symbolic links are neither followed nor signed', !order.some((p) => p.endsWith('link.so') || p.endsWith('Lib.framework/Lib')), order.join(', '));
    check('a bundle comes after everything inside it', at('Demo.app/Contents/Frameworks/Lib.framework/Versions/A/Libraries/libx.dylib') < at('Demo.app/Contents/Frameworks/Lib.framework') && at('Demo.app/Contents/Frameworks/Lib.framework/Versions/A/Lib') < at('Demo.app/Contents/Frameworks/Lib.framework') && at('Demo.app/Contents/Frameworks/Demo Helper.app/Contents/MacOS/Demo Helper') < at('Demo.app/Contents/Frameworks/Demo Helper.app'), order.join(', '));
    check('the backend binaries in Resources are included, the app itself is last', at('Demo.app/Contents/Resources/backend/backend') >= 0 && at('Demo.app/Contents/Resources/backend/_internal/mod.so') >= 0 && order.at(-1) === 'Demo.app', order.join(', '));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

// --- the packaged app ------------------------------------------------------------
const done = () => { console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed'); process.exit(failed ? 1 : 0); };
if (process.platform !== 'darwin') { console.log('SKIP: the signature of the packaged app is checked on macOS only (codesign)'); done(); }
const { app: target, skip } = testablePackagedApp();
if (skip) { console.log(`SKIP: ${skip}`); done(); }
const appPath = path.resolve(target.executablePath, '..', '..', '..');
console.log(`packaged app: ${path.relative(REPO, appPath)} (${target.version})`);

const result = signer.verifyApp(appPath, { identifier: build.appId });
const d = result.description || {};
check('codesign --verify --deep --strict passes and every check of the verifier holds', result.ok, result.problems.join(' ; '));
check(`the identifier is ${build.appId}, not "Electron"`, d.identifier === build.appId, d.identifier);
check('the signature is ad-hoc and the bundle\'s own (not the linker\'s)', d.signature === 'adhoc' && !!d.flags && d.flags.includes('adhoc') && !d.flags.includes('linker-signed'), `${d.signature} ${d.flags}`);
check('no hardened runtime flag (ad-hoc: see scripts/mac-adhoc-sign.cjs)', !!d.flags && !d.flags.includes('runtime'), d.flags);
check('Info.plist is bound', d.infoPlistBound === true, `flags ${d.flags}`);
check('the resources are sealed (Contents/_CodeSignature/CodeResources)', d.sealedResources === true && fs.existsSync(path.join(appPath, 'Contents', '_CodeSignature', 'CodeResources')), `flags ${d.flags}`);

const nested = signer.signingOrder(appPath).map((p) => path.relative(appPath, p));
const has = (re) => nested.some((p) => re.test(p));
check('the nested code that was verified one by one includes Electron Framework, a Helper app, the backend launcher and its libraries', result.nested > 20 && has(/^Contents\/Frameworks\/Electron Framework\.framework$/) && has(/^Contents\/Frameworks\/[^/]+ Helper( \([A-Za-z]+\))?\.app$/) && has(/^Contents\/Resources\/flask-backend\/flask-backend$/) && has(/^Contents\/Resources\/flask-backend\/_internal\/.+\.(so|dylib)$/), `${result.nested} items`);
for (const rel of ['Contents/Frameworks/Electron Framework.framework', 'Contents/Resources/flask-backend/flask-backend']) {
  let desc = null; let error = '';
  try { desc = signer.describe(path.join(appPath, rel)); } catch (e) { error = e.message; }
  check(`${rel} carries an ad-hoc signature that is not the linker's`, !!desc && desc.signature === 'adhoc' && !String(desc.flags).includes('linker-signed'), desc ? `${desc.signature} ${desc.flags}` : error);
}
done();
