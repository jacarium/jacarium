/**
 * Guards the browser preflight of tests/run-all.sh
 * (tests/helpers/check-playwright-browsers.mjs).
 *
 * Why: every real-browser test SKIPs with exit code 0 when its browser cannot
 * start. After playwright-core 1.65.2 -> 1.66.0 the new browser builds were
 * not installed and the full suite passed with 167 SKIPs. The preflight stops
 * the run before the first test instead.
 *
 * What this test proves (the real script, the repo's own playwright-core):
 *   - against an empty PLAYWRIGHT_BROWSERS_PATH (a temp directory) it exits 1,
 *     names chromium, chromium-headless-shell, webkit and firefox, and prints
 *     the exact `npx playwright-core install ...` command;
 *   - against this machine's browser cache it exits 0 with the four present
 *     (headless Chromium is started once; SKIP when SKIP_BROWSER_TESTS is set);
 *   - run-all.sh runs the preflight after the dependency check and before the
 *     first test, exits 1 when it fails, and honours SKIP_BROWSER_TESTS.
 *
 * Exit code 0 = all checks passed, 1 = failure (details on stdout).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PREFLIGHT = path.join(REPO, 'tests', 'helpers', 'check-playwright-browsers.mjs');
const BROWSERS = ['chromium', 'chromium-headless-shell', 'webkit', 'firefox'];
let failed = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} - ${name}${ok || !detail ? '' : `\n       ${detail}`}`);
  if (!ok) failed = 1;
};
const preflight = (env) => {
  const r = spawnSync(process.execPath, [PREFLIGHT], { cwd: REPO, env, encoding: 'utf8', timeout: 120000 });
  return { status: r.status, out: `${r.stdout || ''}${r.stderr || ''}` };
};

// --- an empty browser cache -------------------------------------------------
const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'jacarium-no-browsers-'));
try {
  const r = preflight({ ...process.env, PLAYWRIGHT_BROWSERS_PATH: empty });
  check('an empty browser cache: exit code 1', r.status === 1, `status ${r.status}\n${r.out}`);
  for (const name of BROWSERS) {
    check(`an empty browser cache: ${name} is reported missing`, new RegExp(`^❌ ${name}: `, 'm').test(r.out), r.out);
  }
  check('an empty browser cache: the install command names the four browsers',
    r.out.includes(`Fix: npx playwright-core install ${BROWSERS.join(' ')}`), r.out);
  check('an empty browser cache: nothing was downloaded into it', fs.readdirSync(empty).length === 0, fs.readdirSync(empty).join(' '));
} finally {
  fs.rmSync(empty, { recursive: true, force: true });
}

// --- this machine's browsers --------------------------------------------------
if (process.env.SKIP_BROWSER_TESTS) {
  console.log('SKIP: SKIP_BROWSER_TESTS is set - the preflight is not run against this machine\'s browsers.');
} else {
  const r = preflight({ ...process.env });
  check('this machine\'s browsers: exit code 0', r.status === 0, `status ${r.status}\n${r.out}`);
  for (const name of BROWSERS) {
    check(`this machine's browsers: ${name} is present`, new RegExp(`^✓ ${name}: `, 'm').test(r.out), r.out);
  }
  check('this machine\'s browsers: no install command is printed', !r.out.includes('playwright-core install'), r.out);
}

// --- run-all.sh ---------------------------------------------------------------
const runAll = fs.readFileSync(path.join(REPO, 'tests', 'run-all.sh'), 'utf8');
const lineOf = (re) => runAll.split('\n').findIndex((l) => re.test(l));
const deps = lineOf(/^check_dependencies$/);
const call = lineOf(/^check_browsers$/);
const firstTest = lineOf(/^\s*run_test "\$file"/);
check('run-all.sh calls check_browsers after check_dependencies and before the first test',
  deps >= 0 && call > deps && firstTest > call, `check_dependencies ${deps}, check_browsers ${call}, first run_test ${firstTest}`);
const body = (runAll.match(/^check_browsers\(\) \{\n([\s\S]*?)\n\}\n/m) || [])[1] || '';
check('check_browsers runs the preflight script', body.includes('node "$SCRIPT_DIR/helpers/check-playwright-browsers.mjs"'), body);
check('check_browsers ends the run with exit 1 when the preflight fails', /\n\s*exit 1\s*$/.test(body), body);
check('check_browsers is passed only by SKIP_BROWSER_TESTS', /\$\{SKIP_BROWSER_TESTS:-\}/.test(body) && (body.match(/return 0/g) || []).length === 2, body);

console.log(failed ? '\nFAILED' : '\nAll checks passed');
process.exit(failed);
