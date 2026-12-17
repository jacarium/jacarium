#!/usr/bin/env node
/**
 * `npm run lint` is clean and stays clean: the lint script refuses warnings (eslint --max-warnings 0), so the
 * five react-hooks/exhaustive-deps warnings of 3.4.5 cannot creep back silently (OpenSSF Best Practices
 * warnings_fixed; CONTRIBUTING.md asks for a clean lint), and no new exhaustive-deps suppression without a reason
 * (the `-- <reason>` form) joins the 81 that predate that rule - a ratchet that only goes down.
 *
 * And the lint itself runs here, the very command scripts/publish-snapshot.sh and scripts/publish-release.sh run
 * before they publish (`npm run --silent lint`, the whole repository: src, electron, scripts, backend/static, ...):
 * before, this test only read package.json, so two ESLint errors in backend/static/diagnostics-ui.js passed
 * the suite and were first refused by the publish scripts (.publish-hooks/tests/publish_snapshot.test.py).
 *
 * Run: node tests/lint-clean.test.mjs   (about 20 s: one ESLint run over the repository; no network)
 */
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${ok || !detail ? '' : ' | ' + String(detail).slice(0, 400)}`); if (!ok) failed++; };

const pkg = JSON.parse(fs.readFileSync(path.join(REPO, 'package.json'), 'utf8'));
check('package.json: the lint script refuses warnings (eslint --max-warnings 0)', /\beslint\b.*--max-warnings 0\b/.test(pkg.scripts.lint), pkg.scripts.lint);

// the publish scripts run exactly this: `npm --prefix "$REPO" run --silent lint`, and refuse to publish when it fails
for (const script of ['scripts/publish-snapshot.sh', 'scripts/publish-release.sh']) {
  const text = fs.readFileSync(path.join(REPO, script), 'utf8');
  check(`${script} runs the lint this test runs (npm --prefix "$REPO" run --silent lint)`, text.includes('npm --prefix "$REPO" run --silent lint'));
}
const lint = spawnSync('npm', ['--prefix', REPO, 'run', '--silent', 'lint'], { cwd: REPO, encoding: 'utf8', timeout: 600000, maxBuffer: 64 * 1024 * 1024 });
const lintOut = `${lint.stdout || ''}${lint.stderr || ''}`.trim();
check('npm run lint is clean over the whole repository (what the publish scripts run): no error, no warning',
  lint.status === 0, lint.error ? String(lint.error) : `exit ${lint.status}${lint.signal ? ` (${lint.signal})` : ''}`);
if (lint.status !== 0 && lintOut) console.log(lintOut.split('\n').slice(-40).join('\n'));

const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : /\.(jsx?|cjs|mjs)$/.test(e.name) ? [path.join(dir, e.name)] : []));
const bare = [];
for (const f of [...walk(path.join(REPO, 'src')), ...walk(path.join(REPO, 'electron'))]) {
  const lines = fs.readFileSync(f, 'utf8').split('\n');
  lines.forEach((l, i) => {
    if (/eslint-disable(-next-line|-line)?\s+react-hooks\/exhaustive-deps/.test(l) && !/--\s*\S/.test(l)) bare.push(`${path.relative(REPO, f)}:${i + 1}`);
  });
}
// a ratchet: 81 suppressions predate the rule that a suppression names its reason; new ones must, and the
// count can only go down (lower the number here when some are given reasons or removed)
const BARE_SUPPRESSIONS_MAX = 81;
check(`no new react-hooks/exhaustive-deps suppression without a reason (-- <reason>): ${bare.length} bare, at most ${BARE_SUPPRESSIONS_MAX}`, bare.length <= BARE_SUPPRESSIONS_MAX, bare.slice(-5).join(', '));

const contributing = fs.readFileSync(path.join(REPO, 'CONTRIBUTING.md'), 'utf8');
check('CONTRIBUTING.md asks for a clean lint', /npm run lint/.test(contributing));

console.log(`\n${failed ? `${failed} check(s) failed` : 'All checks passed'}`);
process.exit(failed ? 1 : 0);
