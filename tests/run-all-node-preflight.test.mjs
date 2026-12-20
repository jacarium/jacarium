/**
 * Guards the Node.js preflight of tests/run-all.sh
 * (tests/helpers/check-node-version.sh).
 *
 * Why: rebuild.sh switches to the .nvmrc version through nvm inside its own
 * process only. `./rebuild.sh && npm ci && tests/run-all.sh` from a shell
 * whose default node was 24.18.0 ran `npm ci` and the whole suite on that
 * version while .nvmrc pinned 26.15.1 (found 2026-12-20). The preflight stops
 * the run before the first test instead.
 *
 * What this test proves (the real scripts; the other versions are tiny fake
 * `node` / `npm` scripts in a temp directory put first on the PATH, nothing
 * is installed):
 *   - a node of another version: exit code 1, both versions named, the two
 *     fixes printed (nvm use, the PATH of the pinned version);
 *   - the pinned node with an npm that runs on another Node.js: exit code 1,
 *     both versions named;
 *   - ALLOW_NODE_MISMATCH=1: exit code 0 with a warning that names both;
 *   - an .nvmrc that is empty, holds white space only or cannot be read:
 *     exit code 1 with a message that says so, also under
 *     ALLOW_NODE_MISMATCH=1, and no "✓" line - an empty pinned version used
 *     to match a node that printed nothing;
 *   - a node or an npm that prints no version (exit code 0 or not): exit
 *     code 1, "unknown", never a match;
 *   - the node this test runs on, when it is the pinned one: exit code 0
 *     (SKIP when the suite itself runs under ALLOW_NODE_MISMATCH);
 *   - run-all.sh with the other node stops with "No test was run" before
 *     the dependency check and any test;
 *   - run-all.sh calls check_node before check_dependencies, check_browsers
 *     and the first run_test, and exits 1 when the preflight fails;
 *   - rebuild.sh remembers the caller's node before nvm and warns at the end.
 *
 * Exit code 0 = all checks passed, 1 = failure (details on stdout).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PREFLIGHT = path.join(REPO, 'tests', 'helpers', 'check-node-version.sh');
const RUN_ALL = path.join(REPO, 'tests', 'run-all.sh');
const WANT = fs.readFileSync(path.join(REPO, '.nvmrc'), 'utf8').trim().replace(/^v/, '');
const OTHER = '24.18.0';
let failed = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} - ${name}${ok || !detail ? '' : `\n       ${detail}`}`);
  if (!ok) failed = 1;
};
const baseEnv = () => {
  const env = { ...process.env };
  delete env.ALLOW_NODE_MISMATCH;
  delete env.NVMRC_FILE;
  return env;
};
const run = (script, dirs, extra = {}) => {
  const env = { ...baseEnv(), ...extra };
  env.PATH = [...dirs, env.PATH].join(path.delimiter);
  const r = spawnSync('bash', [script], { cwd: REPO, env, encoding: 'utf8', timeout: 60000 });
  return { status: r.status, out: `${r.stdout || ''}${r.stderr || ''}` };
};
const script = (dir, name, body) => fs.writeFileSync(path.join(dir, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'jacarium-node-preflight-'));
try {
  // a node of another version, with a marker that tells whether anything else was asked of it
  const otherNode = path.join(tmp, 'other-node');
  const marker = path.join(tmp, 'node-was-run-for');
  fs.mkdirSync(otherNode);
  script(otherNode, 'node', `if [ "$1" = "--version" ]; then echo v${OTHER}; exit 0; fi\necho "$@" >> "${marker}"\nexit 0`);

  // --- a node of another version ------------------------------------------------
  let r = run(PREFLIGHT, [otherNode]);
  check('another node: exit code 1', r.status === 1, `status ${r.status}\n${r.out}`);
  check('another node: both versions are named', r.out.includes(`❌ node is ${OTHER} (${path.join(otherNode, 'node')}), .nvmrc pins ${WANT}`), r.out);
  check('another node: the fixes are nvm use and the PATH of the pinned version',
    /Fix: nvm use/.test(r.out) && r.out.includes(`export PATH="$HOME/.nvm/versions/node/v${WANT}/bin:$PATH"`), r.out);
  check('another node: the way past is named', r.out.includes('ALLOW_NODE_MISMATCH=1'), r.out);

  // --- ALLOW_NODE_MISMATCH --------------------------------------------------------
  r = run(PREFLIGHT, [otherNode], { ALLOW_NODE_MISMATCH: '1' });
  check('ALLOW_NODE_MISMATCH=1: exit code 0', r.status === 0, `status ${r.status}\n${r.out}`);
  check('ALLOW_NODE_MISMATCH=1: a warning names both versions and says the result does not count',
    r.out.includes(`⚠️  node is ${OTHER}`) && r.out.includes(`.nvmrc pins ${WANT}`) && /ALLOW_NODE_MISMATCH is set: .*does not count/.test(r.out), r.out);

  // --- the pinned node, an npm on another Node.js ---------------------------------
  const pinned = path.join(tmp, 'pinned-node');
  const otherNpm = path.join(tmp, 'other-npm');
  const pinnedNpm = path.join(tmp, 'pinned-npm');
  for (const d of [pinned, otherNpm, pinnedNpm]) fs.mkdirSync(d);
  script(pinned, 'node', `echo v${WANT}`);
  script(otherNpm, 'npm', `echo '{'; echo '  "npm": "11.0.0",'; echo '  "node": "${OTHER}",'; echo '  "v8": "1"'; echo '}'`);
  script(pinnedNpm, 'npm', `echo '{'; echo '  "npm": "11.0.0",'; echo '  "node": "${WANT}",'; echo '  "v8": "1"'; echo '}'`);
  r = run(PREFLIGHT, [otherNpm, pinned]);
  check('npm on another Node.js: exit code 1', r.status === 1, `status ${r.status}\n${r.out}`);
  check('npm on another Node.js: node passes, npm is refused with both versions',
    r.out.includes(`✓ node ${WANT} `) && r.out.includes(`❌ npm (${path.join(otherNpm, 'npm')}) runs on Node.js ${OTHER}, .nvmrc pins ${WANT}`), r.out);
  r = run(PREFLIGHT, [pinnedNpm, pinned]);
  check('node and npm on the pinned version (fakes): exit code 0, both reported',
    r.status === 0 && r.out.includes(`✓ node ${WANT} `) && r.out.includes(`runs on Node.js ${WANT}`) && !r.out.includes('❌'), `status ${r.status}\n${r.out}`);

  // --- .nvmrc written with a leading v ---------------------------------------------
  const vFile = path.join(tmp, 'nvmrc-v');
  fs.writeFileSync(vFile, `v${WANT}\n`);
  r = run(PREFLIGHT, [pinnedNpm, pinned], { NVMRC_FILE: vFile });
  check('a .nvmrc with a leading v is read as the same version', r.status === 0, `status ${r.status}\n${r.out}`);

  // --- an .nvmrc without a version ----------------------------------------------------
  // (an empty pinned version matched a node that printed nothing: "✓ node  (...) is the version in .nvmrc")
  const silent = path.join(tmp, 'silent-node');
  const failing = path.join(tmp, 'failing-node');
  const silentNpm = path.join(tmp, 'silent-npm');
  const failingNpm = path.join(tmp, 'failing-npm');
  for (const d of [silent, failing, silentNpm, failingNpm]) fs.mkdirSync(d);
  script(silent, 'node', 'exit 0');
  script(failing, 'node', 'exit 3');
  script(silentNpm, 'npm', 'exit 0');
  script(failingNpm, 'npm', 'exit 4');
  const emptyFile = path.join(tmp, 'nvmrc-empty');
  const blankFile = path.join(tmp, 'nvmrc-blank');
  fs.writeFileSync(emptyFile, '');
  fs.writeFileSync(blankFile, ' \t\r\n\n');
  for (const [label, file] of [['an empty .nvmrc', emptyFile], ['a .nvmrc of white space only', blankFile]]) {
    for (const [who, dirs] of [['the pinned node', [pinnedNpm, pinned]], ['a node that prints nothing', [silentNpm, silent]]]) {
      r = run(PREFLIGHT, dirs, { NVMRC_FILE: file });
      check(`${label}, ${who}: exit code 1, "is empty", nothing passes`,
        r.status === 1 && r.out.includes(`❌ ${file} is empty: the Node.js version to test with is not known`) && !r.out.includes('✓'), `status ${r.status}\n${r.out}`);
    }
    r = run(PREFLIGHT, [silentNpm, silent], { NVMRC_FILE: file, ALLOW_NODE_MISMATCH: '1' });
    check(`${label}: ALLOW_NODE_MISMATCH=1 is no way past`, r.status === 1 && r.out.includes('is empty') && !r.out.includes('✓') && !r.out.includes('⚠️'), `status ${r.status}\n${r.out}`);
  }
  if (typeof process.getuid === 'function' && process.getuid() === 0) {
    console.log('SKIP: running as root, which reads a file of mode 000 - the unreadable .nvmrc is not tested.');
  } else {
    const lockedFile = path.join(tmp, 'nvmrc-locked');
    fs.writeFileSync(lockedFile, `${WANT}\n`);
    fs.chmodSync(lockedFile, 0o000);
    for (const extra of [{}, { ALLOW_NODE_MISMATCH: '1' }]) {
      r = run(PREFLIGHT, [silentNpm, silent], { NVMRC_FILE: lockedFile, ...extra });
      check(`an unreadable .nvmrc${extra.ALLOW_NODE_MISMATCH ? ', ALLOW_NODE_MISMATCH=1' : ''}: exit code 1, "cannot be read", nothing passes, no shell error`,
        r.status === 1 && r.out.includes(`❌ ${lockedFile} cannot be read: the Node.js version to test with is not known`) && !r.out.includes('✓') && !/Permission denied|line \d+:/.test(r.out), `status ${r.status}\n${r.out}`);
    }
    fs.chmodSync(lockedFile, 0o600);
  }

  // --- a node or an npm that prints no version -----------------------------------------
  for (const [who, dir] of [['a node that prints nothing (exit code 0)', silent], ['a node that fails (exit code 3)', failing]]) {
    r = run(PREFLIGHT, [pinnedNpm, dir]);
    check(`${who}: exit code 1, "node is unknown", no match`,
      r.status === 1 && r.out.includes(`❌ node is unknown (${path.join(dir, 'node')}), .nvmrc pins ${WANT}`) && !r.out.includes('✓'), `status ${r.status}\n${r.out}`);
  }
  for (const [who, dir] of [['an npm that prints nothing (exit code 0)', silentNpm], ['an npm that fails (exit code 4)', failingNpm]]) {
    r = run(PREFLIGHT, [dir, pinned]);
    check(`${who}: exit code 1, "runs on Node.js unknown", no match`,
      r.status === 1 && r.out.includes(`❌ npm (${path.join(dir, 'npm')}) runs on Node.js unknown, .nvmrc pins ${WANT}`) && !r.out.includes('✓ npm'), `status ${r.status}\n${r.out}`);
  }

  // --- the real node ----------------------------------------------------------------
  if (process.version !== `v${WANT}`) {
    console.log(`SKIP: this test runs on Node.js ${process.version}, not the pinned ${WANT} (ALLOW_NODE_MISMATCH) - the preflight is not run against the real node.`);
  } else {
    r = run(PREFLIGHT, [path.dirname(process.execPath)]);
    check('the real node and its npm: exit code 0', r.status === 0, `status ${r.status}\n${r.out}`);
    check('the real node and its npm: both are reported on the pinned version',
      r.out.includes(`✓ node ${WANT} (${process.execPath})`) && r.out.includes(`runs on Node.js ${WANT}`), r.out);
  }

  // --- run-all.sh with the other node ------------------------------------------------
  r = run(RUN_ALL, [otherNode]);
  check('run-all.sh on another node: exit code 1', r.status === 1, `status ${r.status}\n${r.out.slice(0, 2000)}`);
  check('run-all.sh on another node: "No test was run", both versions named',
    r.out.includes('❌ No test was run') && r.out.includes(`node is ${OTHER}`) && r.out.includes(`.nvmrc pins ${WANT}`), r.out.slice(0, 2000));
  check('run-all.sh on another node: no dependency check, no browser check, no test',
    !r.out.includes('Checking dependencies') && !r.out.includes('playwright-core') && !/\.test\.(mjs|py)/.test(r.out) && !r.out.includes('━━━'), r.out.slice(0, 2000));
  check('run-all.sh on another node: that node was asked for its version only', !fs.existsSync(marker), fs.existsSync(marker) ? fs.readFileSync(marker, 'utf8') : '');
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

// --- run-all.sh, statically ---------------------------------------------------------
const runAll = fs.readFileSync(RUN_ALL, 'utf8');
const lines = runAll.split('\n');
const lineOf = (re) => lines.findIndex((l) => re.test(l));
const call = lineOf(/^check_node$/);
const deps = lineOf(/^check_dependencies$/);
const browsers = lineOf(/^check_browsers$/);
const firstTest = lineOf(/^\s*run_test "\$file"/);
const firstRunTest = lineOf(/^\s*run_test\b(?!\(\))/);
check('run-all.sh calls check_node once, before check_dependencies, check_browsers and the first run_test',
  call >= 0 && lines.filter((l) => /^check_node$/.test(l)).length === 1 && deps > call && browsers > call && firstTest > call && firstRunTest > call,
  `check_node ${call}, check_dependencies ${deps}, check_browsers ${browsers}, first run_test ${firstRunTest}`);
const firstNode = lineOf(/^(?!\s*#).*(\bnode |\bnpm )/);
check('no line of run-all.sh runs node or npm before the check_node call',
  lines.slice(0, call).every((l, i) => /^\s*#/.test(l) || !/(^|[\s(;&|])(node|npm) /.test(l) || (i > lineOf(/^check_node\(\) \{/) && /^\s*echo /.test(l))),
  `first node/npm line ${firstNode}`);
const body = (runAll.match(/^check_node\(\) \{\n([\s\S]*?)\n\}\n/m) || [])[1] || '';
check('check_node runs the preflight script', body.includes('bash "$SCRIPT_DIR/helpers/check-node-version.sh"'), body);
check('check_node ends the run with exit 1 and "No test was run" when the preflight fails', /No test was run/.test(body) && /\n\s*exit 1\s*$/.test(body), body);
check('check_node has one way to return: the preflight passed (ALLOW_NODE_MISMATCH is the preflight\'s own)',
  (body.match(/return 0/g) || []).length === 1 && !/ALLOW_NODE_MISMATCH|SKIP_/.test(body), body);

// --- rebuild.sh ------------------------------------------------------------------------
const rebuild = fs.readFileSync(path.join(REPO, 'rebuild.sh'), 'utf8');
check('rebuild.sh reads the caller\'s node before nvm switches',
  /build_here\(\) \{\n\s*CALLER_NODE="\$\(node --version 2>\/dev\/null \|\| true\)"\n\s*load_nvm\n/.test(rebuild));
check('rebuild.sh ends with a warning when the caller\'s node is not the .nvmrc version',
  /\nif \[ -f \.nvmrc \] && \[ "\$\{CALLER_NODE#v\}" != [^\n]*\.nvmrc\)" \]; then\n\s*log_warning "this shell's node is [^\n]*nvm use[^\n]*\nfi\n/.test(rebuild.slice(rebuild.indexOf('Build mode:'))));

console.log(failed ? '\nFAILED' : '\nAll checks passed');
process.exit(failed);
