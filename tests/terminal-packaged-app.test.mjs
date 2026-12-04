#!/usr/bin/env node
/**
 * The terminal's native module in the PACKAGED desktop app (dist-electron): it is where it must be, signed, and
 * it loads and opens a real pseudo-terminal - never against the user's data.
 *
 *   - the wrapper package is inside app.asar; the platform package is UNPACKED beside it
 *     (app.asar.unpacked/node_modules/@lydell/node-pty-<os>-<cpu>): pty.node, and on macOS the spawn-helper,
 *     executable;
 *   - on macOS both carry a valid signature (the afterPack hook scripts/mac-adhoc-sign.cjs signs every Mach-O
 *     file of the bundle; an unsigned one cannot be loaded on Apple silicon);
 *   - launched (a scratch profile, the mock keychain: tests/helpers/packaged-app.mjs), the app's main process
 *     loads the module through electron/terminal-manager.cjs and a pseudo-terminal runs /bin/sh, which answers
 *     on a real tty.
 *
 * SKIPS (exit 0) when there is no packaged app of this tree's version for this platform - it does not build
 * one. SAFETY: launchPackagedApp refuses a build that would open the real profile; the one process started is
 * the app's own pty child (/bin/sh running one echo), which ends by itself.
 *
 * Run: node tests/terminal-packaged-app.test.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { launchPackagedApp, testablePackagedApp } from './helpers/packaged-app.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail ? ' | ' + String(detail).slice(0, 700) : ''}`); if (!ok) failed++; };

if (process.env.SKIP_ELECTRON_TESTS) { console.log('SKIP: SKIP_ELECTRON_TESTS is set'); process.exit(0); }
const found = testablePackagedApp(process.env.TERMINAL_PACKAGED_DIST || undefined);
if (found.skip) { console.log(`SKIP: ${found.skip}`); process.exit(0); }
const { executablePath, asar } = found.app;
const host = `${process.platform}-${process.arch}`;
const unpacked = `${asar}.unpacked`;
const platformDir = path.join(unpacked, 'node_modules', '@lydell', `node-pty-${host}`);

// --- where the module is ---------------------------------------------------------------------------------------
const req = createRequire(path.join(REPO, 'package.json'));
const entries = new Set(req('@electron/asar').listPackage(asar).map((l) => String(l).trim().replace(/^[\\/]/, '').split(path.sep).join('/')));
check('the wrapper package is in app.asar', entries.has('node_modules/@lydell/node-pty/index.js') && entries.has('node_modules/@lydell/node-pty/package.json'));
check('electron/terminal-manager.cjs and electron/run-ipc.cjs are in app.asar', entries.has('electron/terminal-manager.cjs') && entries.has('electron/run-ipc.cjs') && entries.has('electron/launch-env.cjs'));
const native = path.join(platformDir, 'prebuilds', host, 'pty.node');
check(`the platform package (${host}) is unpacked beside the asar with its native module`, fs.existsSync(native) && fs.statSync(native).isFile(), platformDir);
check('no node-gyp build output was packaged (nothing was compiled)', !fs.existsSync(path.join(platformDir, 'build')) && !fs.existsSync(path.join(platformDir, 'binding.gyp')));
if (process.platform === 'darwin') {
  const helper = path.join(platformDir, 'prebuilds', host, 'spawn-helper');
  check('the macOS spawn-helper is unpacked and executable', fs.existsSync(helper) && (fs.statSync(helper).mode & 0o111) !== 0, helper);
  for (const file of [native, helper]) {
    let verified = '';
    try { execFileSync('/usr/bin/codesign', ['--verify', '--strict', file], { stdio: ['ignore', 'pipe', 'pipe'] }); verified = 'ok'; } catch (error) { verified = String(error.stderr || error.message); }
    check(`${path.basename(file)} carries a valid signature (signed with the bundle by the afterPack hook)`, verified === 'ok', verified);
  }
}

// --- it loads and opens a terminal in the packaged app -------------------------------------------------------------
let launched = null;
try {
  launched = await launchPackagedApp({ executablePath, asar, env: { JACARIUM_LOGIN_ENV: 'off' } });
  const result = await launched.app.evaluate(async () => {
    const pathModule = process.mainModule.require('path');
    const { loadPty, createTerminalManager } = process.mainModule.require('./terminal-manager.cjs');
    const loaded = loadPty();
    if (!loaded.pty) return { loaded: false, error: String(loaded.error && loaded.error.message) };
    const resolved = process.mainModule.require('module').createRequire(process.mainModule.filename).resolve('@lydell/node-pty');
    const events = [];
    const manager = createTerminalManager({ onEvent: (e) => events.push(e), flushMs: 5 });
    const os = process.mainModule.require('os');
    const opened = manager.create({ kind: 'run', key: 'packaged-check', title: 'check', file: '/bin/sh', args: ['-c', 'echo "packaged-pty-$((40+2)) on $(tty)"'], cwd: os.tmpdir(), env: { PATH: '/usr/bin:/bin' }, cols: 80, rows: 24 });
    if (!opened.ok) return { loaded: true, resolved, opened };
    const exit = await new Promise((resolve) => { const started = Date.now(); const timer = setInterval(() => { const e = events.find((x) => x.type === 'exit'); if (e || Date.now() - started > 10000) { clearInterval(timer); resolve(e || null); } }, 25); });
    manager.closeAll();
    return { loaded: true, resolved: resolved.split(pathModule.sep).join('/'), opened: { ok: true }, data: events.filter((e) => e.type === 'data').map((e) => e.data).join(''), exitCode: exit && exit.terminal.exitCode };
  });
  check('the packaged app\'s main process loads the terminal module (a prebuilt binary, from the unpacked package)', result.loaded === true && /app\.asar/.test(result.resolved || ''), JSON.stringify(result));
  check('...and a pseudo-terminal runs a program that answers on a real tty', result.opened && result.opened.ok === true && /packaged-pty-42 on \/dev\/(ttys|pts\/)\d+/.test(result.data || '') && result.exitCode === 0, JSON.stringify(result));
} catch (error) {
  check('the packaged app could be launched and asked', false, error && error.message);
} finally {
  if (launched) await launched.close();
}

console.log(failed ? `\n${failed} check(s) FAILED` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
