/**
 * The npm audit gate of the root app and of jacarium-central, in two tiers:
 *
 *   1. the shipped product - `npm audit --omit=dev`: what goes into the
 *      installers and the container image must have NOTHING at Moderate or
 *      above (a Low is reported, not failing);
 *   2. the whole tree, dev included - `npm audit`: nothing High or Critical
 *      anywhere; a Moderate or Low that exists only in the build / lint /
 *      test tooling is printed every run - advisory, package@version, the
 *      dependency path from the root, whether the lock marks it dev - but
 *      does not fail (OSV-Scanner on GitHub still sees it in the lock file,
 *      where a VEX decision in vex/decisions.yaml answers it, as with
 *      minimatch; the list says whether one exists).
 *
 * The one way a High or Critical passes (tests/helpers/audit-exceptions.mjs):
 * the finding is dev-only, vex/decisions.yaml holds a not_affected decision
 * for that exact advisory id naming the package at the installed version, AND
 * the package's code guard passes (for tar: the three known callers, extract
 * and create alone, never synchronous, a file in every extract but node-gyp's
 * piped download; and where the archives come from - toolset archives with a
 * sha256 pinned in electron-builder's code and checked before extraction, no
 * configured route around it, no native module that would run node-gyp, the
 * electron-builder and node-gyp versions that were read; for plist: every
 * installed copy is older than 5.0.0, the release that added the binary
 * parser the advisory is in, and none of its files names it). Each excepted
 * finding is printed. A decision without a
 * guard, a failing guard, another version, another advisory or a finding in
 * the shipped tree fails as before; the fixtures and a synthetic caller prove
 * each of those.
 *
 * Dev-only means: the full audit reports the advisory for the package and the
 * `--omit=dev` audit does not. A package in both trees counts as shipped. The
 * classification is cross-checked against `npm ls --omit=dev <package>` for
 * one listed package, and the rules are exercised offline against fixture
 * reports (a Moderate in a shipped package fails, a High in a dev package
 * fails, a Moderate in a dev package passes and is listed).
 *
 * Also kept, offline: the lock file resolves http-cache-semantics to 4.3.0 or
 * later (GHSA-ch52-4w7c-c8xp through electron-builder > @electron/get > got >
 * cacheable-request; the fix stays inside package-lock.json - no override, no
 * electron-builder bump), and the minimatch override (GHSA-g3hv-75wg-m249)
 * stays targeted and exact: the 9.x / 10.x copies are 11.0.10 (11.0.3 until
 * 2026-12-01; GHSA-cf2h-pxjq-68xw, GHSA-c859-jr93-m5j4, GHSA-hqmv-qgp3-jx75;
 * 11.0.8 until 2026-12-05; GHSA-3924-r96c-gp9w),
 * glob 7's 3.1.5 and filelist's 5.1.9 untouched (minimatch 11 removed what
 * glob 7 reads); and every ws copy in both locks is 8.23.0 or later
 * (GHSA-37g9-w4hg-h9qr: an override under engine.io-client in the root, whose
 * newest release still pins ws ~8.21; engine.io 6.6.13 and socket.io-adapter
 * 2.5.9 ask for it themselves in jacarium-central).
 *
 * The audits need the npm registry: a project's audit checks skip cleanly
 * offline; the lock, override, `npm ls` and fixture checks run regardless.
 * Run: node tests/npm-audit-clean.test.mjs
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { GUARDS, loadDecisions, parseDecisions, plistBinaryParserGuard, tarCallerGuard, tarProvenanceGuard, TAR_CALLERS, TAR_REVIEWED_VERSIONS } from './helpers/audit-exceptions.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${detail ? ' | ' + String(detail).slice(0, 600) : ''}`); if (!ok) failed++; };
const parseVersion = (v) => String(v).split('-')[0].split('.').map((x) => Number(x) || 0);
const cmp = (a, b) => { const x = parseVersion(a), y = parseVersion(b); for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) < (y[i] || 0) ? -1 : 1; return 0; };
const atLeast = (version, wanted) => cmp(version, wanted) >= 0;
const RANK = { info: 0, low: 1, moderate: 2, high: 3, critical: 4 };

// ---------------------------------------------------------------------------
// the lock file as a graph: every resolved copy of a package, and the path from the root to a lock entry
// ---------------------------------------------------------------------------
const copiesOf = (lock, name) => Object.entries(lock.packages || {}).filter(([k]) => k === `node_modules/${name}` || k.endsWith(`/node_modules/${name}`)).map(([k, v]) => ({ key: k, version: v.version, dev: v.dev === true }));
const entryName = (key) => key.slice(key.lastIndexOf('node_modules/') + 'node_modules/'.length);
/** the lock entry `name` resolves to from `from` (npm's nesting: the nearest node_modules walking up) */
function resolveFrom(lock, from, name) {
  let base = from;
  for (;;) {
    const cand = `${base ? base + '/' : ''}node_modules/${name}`;
    if (lock.packages[cand]) return cand;
    if (!base) return null;
    const i = base.lastIndexOf('/node_modules/');
    base = i === -1 ? '' : base.slice(0, i);
  }
}
/** the shortest dependency path from the root to `target`, as names ('a > b > c'); '' when unreachable */
function depPath(lock, target) {
  const seen = new Map([['', null]]);
  const queue = [''];
  while (queue.length) {
    const key = queue.shift();
    if (key === target) {
      const names = [];
      for (let k = key; k; k = seen.get(k)) names.unshift(entryName(k));
      return names.join(' > ');
    }
    const entry = lock.packages[key] || {};
    const deps = { ...(entry.dependencies || {}), ...(entry.optionalDependencies || {}), ...(key === '' ? (entry.devDependencies || {}) : {}) };
    for (const name of Object.keys(deps)) {
      const next = resolveFrom(lock, key, name);
      if (next && !seen.has(next)) { seen.set(next, key); queue.push(next); }
    }
  }
  return '';
}

// ---------------------------------------------------------------------------
// the two-tier rule over a full audit report, the --omit=dev report and the lock (pure: the fixtures run it too)
// ---------------------------------------------------------------------------
const advisoryId = (via) => (via.url || '').split('/').pop() || String(via.source || via.title || '');
/** every (advisory, package) the report names directly: the entries whose `via` carries advisory objects */
function advisoriesOf(report) {
  const out = [];
  for (const [name, x] of Object.entries(report.vulnerabilities || {})) {
    for (const via of x.via || []) {
      if (typeof via !== 'object') continue;   // a string names the dependency a finding comes through: its advisory is on that package's own entry
      out.push({ id: advisoryId(via), name, severity: via.severity || x.severity, range: via.range || '', title: via.title || '', nodes: x.nodes || [] });
    }
  }
  return out;
}
/**
 * Why a dev-only High / Critical may pass, or the reason it may not ('' = excepted): a not_affected decision for
 * this exact id that names the package at every installed version, and that package's guard passing.
 * `decisions` is parseDecisions()'s Map; `guards` maps a package name to () => ({ ok, problems }).
 */
function exceptionFor(a, versions, { decisions, guards }) {
  const d = decisions.get(a.id);
  if (!d) return { reason: 'no decision in vex/decisions.yaml for this advisory' };
  if (d.status !== 'not_affected') return { reason: `the decision for it is "${d.status}", not not_affected` };
  const allowed = d.packages.get(a.name);
  if (!allowed) return { reason: `the decision does not name ${a.name} in its components` };
  const other = versions.filter((v) => !allowed.has(v));
  if (!versions.length || other.length) return { reason: `the decision covers ${a.name} ${[...allowed].join(', ')}, not the installed ${other.join(', ') || '?'}` };
  const guard = guards[a.name];
  if (!guard) return { reason: `no code guard exists for ${a.name} (tests/helpers/audit-exceptions.mjs)` };
  let result;
  try { result = guard(); } catch (e) { result = { ok: false, problems: [`the guard threw: ${e.message}`] }; }
  if (!result || !result.ok) return { reason: `the code guard for ${a.name} fails: ${((result && result.problems) || ['?']).join('; ')}` };
  return { reason: '', decision: d, guard: result };
}

/**
 * { failures, listed, excepted }: failures are the strings that fail the gate; listed is every finding (advisory,
 * copy, path, tier) for the report; excepted the dev-only High / Critical findings a decision and its guard let
 * pass. Shipped = named by the --omit=dev audit for the same package: never excepted.
 */
function evaluate({ full, prod, lock, vexNotAffected = new Set(), decisions = new Map(), guards = {} }) {
  const failures = [];
  const listed = [];
  const excepted = [];
  const shippedKeys = new Set(advisoriesOf(prod).map((a) => `${a.id} ${a.name}`));
  for (const a of advisoriesOf(full)) {
    const shipped = shippedKeys.has(`${a.id} ${a.name}`);
    const rank = RANK[a.severity] || 0;
    const nodes = a.nodes.length ? a.nodes : copiesOf(lock, a.name).map((c) => c.key);
    const versions = [];
    for (const node of nodes) {
      const entry = (lock.packages || {})[node] || {};
      if (entry.version) versions.push(entry.version);
      const item = { id: a.id, severity: a.severity, name: a.name, version: entry.version || '?', node, path: depPath(lock, node) || node, lockDev: entry.dev === true, shipped, vex: vexNotAffected.has(a.id) || decisions.has(a.id) && decisions.get(a.id).status === 'not_affected' };
      listed.push(item);
    }
    if (shipped && rank >= RANK.moderate) failures.push(`${a.id} (${a.severity}) in the SHIPPED tree: ${a.name} ${a.range} - the product must have nothing at moderate or above${decisions.has(a.id) ? ' (a decision exists; nothing shipped is ever excepted)' : ''}`);
    else if (!shipped && rank >= RANK.high) {
      const ex = exceptionFor(a, versions, { decisions, guards });
      if (!ex.reason) excepted.push({ id: a.id, severity: a.severity, name: a.name, versions, range: a.range, justification: ex.decision.justification, callers: ex.guard.callers || [] });
      else failures.push(`${a.id} (${a.severity}) in a dev-only package: ${a.name} ${a.range} - nothing high or critical anywhere in the tree (not excepted: ${ex.reason})`);
    }
  }
  return { failures, listed, excepted };
}
/**
 * The report's High / Critical entries no excepted advisory accounts for. npm counts a package as high when a
 * dependency of it is (app-builder-lib through tar), so the totals are not zero while an exception stands: every
 * such entry must lead, through its `via` chain, only to excepted advisories.
 */
function unexplainedHigh(report, excepted) {
  const ok = new Set(excepted.map((x) => `${x.id} ${x.name}`));
  const vulns = report.vulnerabilities || {};
  const out = [];
  for (const [name, x] of Object.entries(vulns)) {
    if ((RANK[x.severity] || 0) < RANK.high) continue;
    const seen = new Set();
    const roots = [];
    const visit = (n) => {
      if (seen.has(n) || !vulns[n]) return;
      seen.add(n);
      for (const via of vulns[n].via || []) {
        if (typeof via === 'string') visit(via);
        else if ((RANK[via.severity || vulns[n].severity] || 0) >= RANK.high) roots.push(`${advisoryId(via)} ${n}`);
      }
    };
    visit(name);
    if (!roots.length || roots.some((r) => !ok.has(r))) out.push(`${name} (${x.severity}; from ${roots.filter((r) => !ok.has(r)).join(', ') || 'no advisory found'})`);
  }
  return out;
}
const describe = (item) => `${item.id} ${item.severity}  ${item.name}@${item.version}  ${item.path}  [${item.shipped ? 'SHIPPED' : 'dev-only'}${item.lockDev ? ', lock: dev' : item.shipped ? '' : ', lock: NOT marked dev'}${item.vex ? '; VEX not_affected' : '; no VEX decision - OSV-Scanner on GitHub flags it'}]`;

/** the not_affected ids of vex/decisions.yaml (one-line fields; no YAML library) */
function vexNotAffectedIds() {
  const ids = new Set();
  let text = '';
  try { text = fs.readFileSync(path.join(REPO, 'vex', 'decisions.yaml'), 'utf8'); } catch { return ids; }
  for (const block of text.split(/\n(?=  - id: )/)) {
    const id = /^  - id: (\S+)/.exec(block);
    if (!id || !/^    status: not_affected\s*$/m.test(block)) continue;
    ids.add(id[1]);
    const aliases = /^    aliases: \[(.*)\]/m.exec(block);
    if (aliases) for (const a of aliases[1].split(',')) ids.add(a.trim());
  }
  return ids;
}

/** `npm audit --json` (with extra args) in `dir`: the report, or null when the registry is unreachable */
function audit(dir, extra = []) {
  const r = spawnSync('npm', ['audit', '--json', ...extra], { cwd: dir, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 120000 });
  let report = null;
  try { report = JSON.parse(r.stdout || '{}'); } catch { report = null; }
  if (!report || !report.metadata || (report.error && /ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ETIMEDOUT|network/i.test(JSON.stringify(report.error)))) return { report: null, why: (r.stderr || '').trim().slice(0, 120) || 'no report' };
  return { report };
}

// ---------------------------------------------------------------------------
// 1. the fixture reports (offline): the rule itself
// ---------------------------------------------------------------------------
{
  const lock = { packages: {
    '': { dependencies: { express: '^5' }, devDependencies: { eslint: '^10' } },
    'node_modules/express': { version: '5.0.0', dependencies: { qs: '^6' } },
    'node_modules/qs': { version: '6.0.0' },
    'node_modules/eslint': { version: '10.0.0', dev: true, dependencies: { minimatch: '^10' } },
    'node_modules/minimatch': { version: '10.2.6', dev: true },
  } };
  const adv = (name, severity, id, range) => ({ name, severity, isDirect: false, via: [{ source: 1, name, dependency: name, title: 't', url: `https://github.com/advisories/${id}`, severity, range }], effects: [], range, nodes: [`node_modules/${name}`], fixAvailable: false });
  const chain = (name, severity, via) => ({ name, severity, isDirect: true, via: [via], effects: [], range: '*', nodes: [`node_modules/${name}`], fixAvailable: false });
  const meta = (n) => ({ metadata: { vulnerabilities: { info: 0, low: 0, moderate: 0, high: 0, critical: 0, total: n } } });

  // a Moderate in a shipped package (qs, under express) - reported by both audits: fails
  const prodModerate = { ...meta(2), vulnerabilities: { qs: adv('qs', 'moderate', 'GHSA-TEST-0001', '<6.1.0'), express: chain('express', 'moderate', 'qs') } };
  const r1 = evaluate({ full: prodModerate, prod: prodModerate, lock });
  check('fixture: a Moderate in a production dependency (qs under express) fails the shipped tier', r1.failures.length === 1 && /GHSA-TEST-0001 \(moderate\) in the SHIPPED tree: qs/.test(r1.failures[0]) && r1.listed[0].path === 'express > qs' && r1.listed[0].shipped, JSON.stringify(r1));
  // a High in a dev package (minimatch under eslint) - only the full audit reports it: fails
  const devHigh = { ...meta(2), vulnerabilities: { minimatch: adv('minimatch', 'high', 'GHSA-TEST-0002', '<11.0.1'), eslint: chain('eslint', 'high', 'minimatch') } };
  const r2 = evaluate({ full: devHigh, prod: meta(0), lock });
  check('fixture: a High in a dev-only dependency (minimatch under eslint) fails the whole-tree tier', r2.failures.length === 1 && /GHSA-TEST-0002 \(high\) in a dev-only package: minimatch/.test(r2.failures[0]) && r2.listed[0].path === 'eslint > minimatch' && !r2.listed[0].shipped && r2.listed[0].lockDev, JSON.stringify(r2));
  // a Moderate in a dev package - only the full audit reports it: passes, listed
  const devModerate = { ...meta(2), vulnerabilities: { minimatch: adv('minimatch', 'moderate', 'GHSA-TEST-0003', '<11.0.1'), eslint: chain('eslint', 'moderate', 'minimatch') } };
  const r3 = evaluate({ full: devModerate, prod: meta(0), lock });
  check('fixture: a Moderate in a dev-only dependency passes and is listed with its path, marked dev-only', r3.failures.length === 0 && r3.listed.length === 1 && r3.listed[0].path === 'eslint > minimatch' && !r3.listed[0].shipped && r3.listed[0].lockDev && /dev-only, lock: dev/.test(describe(r3.listed[0])), JSON.stringify(r3));
  // the same advisory in both trees counts as shipped
  const both = { ...meta(1), vulnerabilities: { qs: adv('qs', 'low', 'GHSA-TEST-0004', '<6.1.0') } };
  const r4 = evaluate({ full: both, prod: both, lock });
  check('fixture: a Low in a shipped package is reported as SHIPPED, not failing', r4.failures.length === 0 && r4.listed.length === 1 && r4.listed[0].shipped, JSON.stringify(r4));

  // the documented exception: dev-only + a not_affected decision for the id, the package and the version + the guard
  const decisions = parseDecisions(['decisions:', '  - id: GHSA-TEST-0002', '    aliases: [CVE-TEST-2]', '    status: not_affected', '    justification: vulnerable_code_not_in_execute_path', '    components: [pkg:npm/minimatch@10.2.6]', '  - id: GHSA-TEST-0001', '    status: not_affected', '    justification: vulnerable_code_not_in_execute_path', '    components: [pkg:npm/qs@6.0.0]', '  - id: GHSA-TEST-0005', '    status: affected', '    components: [pkg:npm/minimatch@10.2.6]'].join('\n'));
  const pass = { minimatch: () => ({ ok: true, problems: [], callers: ['eslint/lib/x.js'] }), qs: () => ({ ok: true, problems: [] }) };
  const e1 = evaluate({ full: devHigh, prod: meta(0), lock, decisions, guards: pass });
  check('exception: a dev-only High with a not_affected decision for its id, package and version and a passing guard is excepted, not failing', e1.failures.length === 0 && e1.excepted.length === 1 && e1.excepted[0].id === 'GHSA-TEST-0002' && e1.excepted[0].name === 'minimatch' && unexplainedHigh(devHigh, e1.excepted).length === 0, JSON.stringify(e1));
  const e2 = evaluate({ full: devHigh, prod: meta(0), lock, decisions: new Map(), guards: pass });
  check('exception: the same dev-only High WITHOUT a decision still fails', e2.failures.length === 1 && e2.excepted.length === 0 && /not excepted: no decision/.test(e2.failures[0]) && unexplainedHigh(devHigh, e2.excepted).length === 2, JSON.stringify(e2));
  const e3 = evaluate({ full: devHigh, prod: meta(0), lock, decisions, guards: {} });
  check('exception: a decision without a code guard for the package still fails', e3.failures.length === 1 && e3.excepted.length === 0 && /no code guard exists for minimatch/.test(e3.failures[0]), JSON.stringify(e3));
  const e4 = evaluate({ full: devHigh, prod: meta(0), lock, decisions, guards: { minimatch: () => ({ ok: false, problems: ['x.js calls it with sync: true'] }) } });
  check('exception: a decision whose guard fails still fails, with the guard\'s finding', e4.failures.length === 1 && e4.excepted.length === 0 && /the code guard for minimatch fails: x\.js calls it with sync: true/.test(e4.failures[0]), JSON.stringify(e4));
  const prodHigh = { ...meta(2), vulnerabilities: { qs: adv('qs', 'high', 'GHSA-TEST-0001', '<6.1.0'), express: chain('express', 'high', 'qs') } };
  const e5 = evaluate({ full: prodHigh, prod: prodHigh, lock, decisions, guards: pass });
  check('exception: a finding in the SHIPPED tree with a decision and a passing guard still fails (production is never excepted)', e5.failures.length === 1 && e5.excepted.length === 0 && /in the SHIPPED tree: qs/.test(e5.failures[0]) && /nothing shipped is ever excepted/.test(e5.failures[0]), JSON.stringify(e5));
  const otherVersion = { packages: { ...lock.packages, 'node_modules/minimatch': { version: '10.2.7', dev: true } } };
  const e6 = evaluate({ full: devHigh, prod: meta(0), lock: otherVersion, decisions, guards: pass });
  check('exception: the decision names minimatch 10.2.6, so an installed 10.2.7 still fails', e6.failures.length === 1 && /covers minimatch 10\.2\.6, not the installed 10\.2\.7/.test(e6.failures[0]), JSON.stringify(e6));
  const otherId = { ...meta(2), vulnerabilities: { minimatch: adv('minimatch', 'critical', 'GHSA-TEST-0009', '<11.0.1'), eslint: chain('eslint', 'critical', 'minimatch') } };
  const e7 = evaluate({ full: otherId, prod: meta(0), lock, decisions, guards: pass });
  check('exception: another advisory of the same package, with no decision of its own, still fails', e7.failures.length === 1 && /GHSA-TEST-0009 \(critical\)/.test(e7.failures[0]), JSON.stringify(e7));
  const affected = { ...meta(2), vulnerabilities: { minimatch: adv('minimatch', 'high', 'GHSA-TEST-0005', '<11.0.1'), eslint: chain('eslint', 'high', 'minimatch') } };
  const e8 = evaluate({ full: affected, prod: meta(0), lock, decisions, guards: pass });
  check('exception: a decision that is not not_affected excepts nothing', e8.failures.length === 1 && /the decision for it is "affected"/.test(e8.failures[0]), JSON.stringify(e8));
  const two = { ...meta(3), vulnerabilities: { minimatch: { ...adv('minimatch', 'high', 'GHSA-TEST-0002', '<11.0.1'), via: [adv('minimatch', 'high', 'GHSA-TEST-0002', '<11.0.1').via[0], adv('minimatch', 'high', 'GHSA-TEST-0009', '<11.0.1').via[0]] }, eslint: chain('eslint', 'high', 'minimatch') } };
  const e9 = evaluate({ full: two, prod: meta(0), lock, decisions, guards: pass });
  check('exception: with one excepted and one undecided advisory on the same package the gate fails, and the package stays unexplained', e9.failures.length === 1 && e9.excepted.length === 1 && unexplainedHigh(two, e9.excepted).length === 2, JSON.stringify({ e9, u: unexplainedHigh(two, e9.excepted) }));
}

// ---------------------------------------------------------------------------
// 1b. the tar guard against synthetic callers (offline): what it must refuse
// ---------------------------------------------------------------------------
{
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'audit-guard-'));
  const tree = (files) => {
    const nm = fs.mkdtempSync(path.join(work, 'nm-'));
    const root = path.join(nm, 'node_modules');
    for (const [rel, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), text); }
    return root;
  };
  const good = {
    'tar/index.js': 'module.exports = { extract() {}, create() {} }; // the package itself is not a caller: require("tar")',
    'app-builder-lib/out/targets/archive.js': 'const tar_1 = require("tar");\nasync function tar(a) { await (0, tar_1.create)(a, ["."]); }\nconst name = "x.tar.gz";',
    'app-builder-lib/out/util/electronGet.js': 'const tar = require("tar");\nasync function f(file, tmpDir) { if (file.endsWith(".tar.gz")) await tar.extract({ file, cwd: tmpDir, strip: 1 }); }',
    'node-gyp/lib/install.js': "const tar = require('tar')\nasync function g (tarPath, res, d) {\n  await tar.extract({ file: tarPath, strip: 1, cwd: d })\n  await pipeline(res.body, new ShaSum(), tar.extract({ strip: 1, cwd: d, filter: isValid, onwarn }))\n}",
  };
  const g0 = tarCallerGuard(tree(good));
  check('guard: the reviewed shape of the three callers passes', g0.ok && g0.callers.join() === Object.keys(TAR_CALLERS).sort().join(), JSON.stringify(g0));
  const refuses = (name, files, rx) => { const g = tarCallerGuard(tree({ ...good, ...files })); check(`guard: ${name} turns it red`, !g.ok && g.problems.some((p) => rx.test(p)), JSON.stringify(g.problems)); };
  refuses('a caller using sync: true', { 'app-builder-lib/out/util/electronGet.js': 'const tar = require("tar");\nfunction f(file, d) { tar.extract({ file, cwd: d, sync: true }); }' }, /electronGet\.js calls tar\.extract with sync: true/);
  refuses('a synchronous stream extraction (sync: true, no file)', { 'node-gyp/lib/install.js': "const tar = require('tar')\nfunction g (res, d) { const u = tar.extract({ sync: true, cwd: d }); res.pipe(u) }" }, /install\.js calls tar\.extract with sync: true/);
  refuses('UnpackSync', { 'node-gyp/lib/install.js': "const tar = require('tar')\nfunction g (d) { return new tar.UnpackSync({ cwd: d }) }" }, /UnpackSync/);
  refuses('tar.x(', { 'app-builder-lib/out/util/electronGet.js': 'const tar = require("tar");\nasync function f(file, d) { await tar.x({ file, cwd: d }); }' }, /uses tar\.x \(only extract and create were reviewed\)/);
  refuses('an extract() without a file in app-builder-lib', { 'app-builder-lib/out/util/electronGet.js': 'const tar = require("tar");\nfunction f(s, d) { s.pipe(tar.extract({ cwd: d, strip: 1 })); }' }, /electronGet\.js calls tar\.extract without a file option/);
  refuses('a second extract() without a file in node-gyp', { 'node-gyp/lib/install.js': good['node-gyp/lib/install.js'] + "\nasync function h (res, d) { await pipeline(res.body, tar.extract({ cwd: d })) }" }, /without a file option 2 time\(s\); 1 reviewed/);
  refuses('node-gyp\'s extract() without a file outside pipeline()', { 'node-gyp/lib/install.js': "const tar = require('tar')\nfunction g (res, d) { res.body.pipe(tar.extract({ strip: 1, cwd: d })) }" }, /outside the reviewed pipeline\(\) call/);
  refuses('a new file that requires tar', { 'some-new-tool/lib/unpack.js': "const tar = require('tar')\nmodule.exports = (f, d) => tar.extract({ file: f, cwd: d })" }, /some-new-tool\/lib\/unpack\.js loads tar and is not a reviewed caller/);
  refuses('a new file that imports tar (ESM)', { 'esm-tool/index.mjs': "import { extract } from 'tar'\nexport const f = (file, cwd) => extract({ file, cwd })" }, /esm-tool\/index\.mjs loads tar and is not a reviewed caller/);
  refuses('a known caller that destructures tar', { 'app-builder-lib/out/util/electronGet.js': 'const { extract } = require("tar");\nfunction f(file, d) { return extract({ file, cwd: d }); }' }, /in a way this guard does not read/);
  refuses('a tar *Sync command (the tar 8 names)', { 'app-builder-lib/out/targets/archive.js': 'const tar_1 = require("tar");\nfunction t(a) { (0, tar_1.createSync)(a, ["."]); }' }, /names a tar \*Sync command|uses tar\.createSync/);
  const none = tarCallerGuard(tree({ 'tar/index.js': 'module.exports = {}' }));
  check('guard: with no caller left it does not pass silently (the exception is to be removed)', !none.ok && /remove the decision/.test(none.problems[0]), JSON.stringify(none));
  fs.rmSync(work, { recursive: true, force: true });
}

// ---------------------------------------------------------------------------
// 1c. the tar provenance guard (offline): the installed code and this project's configuration pass, and each
//     thing the "not attacker-controlled archive" argument rests on turns it red when it is taken away
// ---------------------------------------------------------------------------
{
  const real = tarProvenanceGuard(REPO);
  if (!fs.existsSync(path.join(REPO, 'node_modules', 'app-builder-lib', 'package.json'))) console.log('SKIP: the provenance guard needs node_modules (npm ci)');
  else {
    check('provenance: the installed electron-builder / node-gyp code and this project\'s configuration pass', real.ok, JSON.stringify(real.problems));
    const work = fs.mkdtempSync(path.join(os.tmpdir(), 'audit-provenance-'));
    // a copy of what the guard reads: the two manifests and the source files of the packages that download
    const copyJs = (from, to) => { for (const e of fs.readdirSync(from, { withFileTypes: true })) { if (e.name === 'node_modules') continue; const a = path.join(from, e.name), b = path.join(to, e.name); if (e.isDirectory()) copyJs(a, b); else if (/\.js$|^package\.json$/.test(e.name)) { fs.mkdirSync(to, { recursive: true }); fs.copyFileSync(a, b); } } };
    const clone = (mutate) => {
      const dir = fs.mkdtempSync(path.join(work, 'repo-'));
      for (const f of ['package.json', 'package-lock.json']) fs.copyFileSync(path.join(REPO, f), path.join(dir, f));
      for (const name of ['app-builder-lib', 'dmg-builder', 'electron-builder-squirrel-windows', '@electron/get', '@electron/rebuild', 'node-gyp']) copyJs(path.join(REPO, 'node_modules', name), path.join(dir, 'node_modules', name));
      mutate(dir);
      return tarProvenanceGuard(dir);
    };
    const edit = (dir, rel, fn) => { const f = path.join(dir, rel); const before = fs.readFileSync(f, 'utf8'); const after = fn(before); if (after === before) throw new Error(`the test's edit of ${rel} changed nothing`); fs.writeFileSync(f, after); };
    const editJson = (dir, rel, fn) => { const f = path.join(dir, rel); const o = JSON.parse(fs.readFileSync(f, 'utf8')); fn(o); fs.writeFileSync(f, JSON.stringify(o, null, 2)); };
    const copy = clone(() => {});
    check('provenance: an unchanged copy of what it reads passes too (the cases below change one thing each)', copy.ok, JSON.stringify(copy.problems));
    const refuses = (name, mutate, rx) => { let g; try { g = clone(mutate); } catch (e) { g = { ok: true, problems: [`the case could not be built: ${e.message}`] }; } check(`provenance: ${name} turns it red`, !g.ok && g.problems.some((p) => rx.test(p)), JSON.stringify(g.problems)); };
    const GET = 'node_modules/app-builder-lib/out/util/electronGet.js';
    refuses('a toolset download without checksums', (d) => edit(d, 'node_modules/dmg-builder/out/dmgUtil.js', (t) => t.replace(/checksums: \{[^}]*\},?/, '')), /dmgUtil\.js: a downloadBuilderToolset\(\) call passes no checksums/);
    refuses('a getBinFromUrl() without a checksum', (d) => edit(d, 'node_modules/app-builder-lib/out/toolsets/linux.js', (t) => t.replace('(0, binDownload_1.getBinFromUrl)("fpm@2.1.4", filename, fpmChecksums[filename])', '(0, binDownload_1.getBinFromUrl)("fpm@2.1.4", filename)')), /linux\.js: a getBinFromUrl\(\) call passes no checksum/);
    refuses('verification moved after the extraction', (d) => edit(d, GET, (t) => t.replace('await verifyDownloadedArchive(downloadedFile, label, expectedChecksum);', '').replace('await extractArchive(downloadedFile, extractDir);', 'await extractArchive(downloadedFile, extractDir);\n        await verifyDownloadedArchive(downloadedFile, label, expectedChecksum);')), /no longer verified before extractArchive\(\)/);
    refuses('checksums switched off unconditionally', (d) => edit(d, GET, (t) => t.replace('...(electronGetVerifiableChecksums != null ? { checksums: electronGetVerifiableChecksums } : { unsafelyDisableChecksums: true })', 'unsafelyDisableChecksums: true')), /checksums are switched off somewhere other than the one reviewed place/);
    refuses('a second place that extracts an archive', (d) => edit(d, GET, (t) => t.replace('async function downloadElectronArtifactZip(options) {', 'async function downloadElectronArtifactZip(options) {\n    await extractArchive(options.file, options.dir);')), /extractArchive\(\) is called 2 time\(s\)/);
    refuses('@electron/get no longer checking the download', (d) => edit(d, 'node_modules/@electron/get/dist/index.js', (t) => t.replace('await validateArtifact(details, tempDownloadPath, downloadArtifact);', '')), /@electron\/get: validateArtifact\(\) no longer checks/);
    refuses('another app-builder-lib version', (d) => editJson(d, 'node_modules/app-builder-lib/package.json', (o) => { o.version = '26.19.0'; }), /app-builder-lib is 26\.19\.0; its download and extraction code was read at 26\.18\.0/);
    refuses('another node-gyp version', (d) => editJson(d, 'node_modules/node-gyp/package.json', (o) => { o.version = '13.1.0'; }), /node-gyp is 13\.1\.0/);
    refuses('a tar.gz target in the build configuration', (d) => editJson(d, 'package.json', (o) => { o.build.linux.target = [...o.build.linux.target, 'tar.gz']; }), /the tar\.gz target\(s\) make app-builder-lib create a tar archive/);
    refuses('build.electronDownload', (d) => editJson(d, 'package.json', (o) => { o.build.electronDownload = { mirror: 'https://example.invalid/', isVerifyChecksum: false }; }), /build\.electronDownload is set/);
    refuses('a custom NSIS binary', (d) => editJson(d, 'package.json', (o) => { o.build.nsis = { ...(o.build.nsis || {}), customNsisBinary: { url: 'https://example.invalid/nsis.7z', checksum: 'x' } }; }), /a custom NSIS binary or resources archive is configured/);
    refuses('a framework other than Electron', (d) => editJson(d, 'package.json', (o) => { o.build.framework = 'proton'; }), /build\.framework is proton/);
    refuses('nodeGypRebuild', (d) => editJson(d, 'package.json', (o) => { o.build.nodeGypRebuild = true; }), /nodeGypRebuild is set: node-gyp would run/);
    const prod = Object.entries(rootLockForGuard().packages).find(([k, v]) => k.startsWith('node_modules/') && !k.slice(13).includes('node_modules/') && v.dev !== true)[0];
    refuses('a native module in the packaged tree (a binding.gyp in a production dependency)', (d) => { fs.mkdirSync(path.join(d, prod), { recursive: true }); fs.writeFileSync(path.join(d, prod, 'binding.gyp'), '{}'); }, /a native module is in the packaged tree/);
    refuses('an engines.node that allows a Node.js without zstd', (d) => editJson(d, 'package.json', (o) => { o.engines.node = '>=20.0.0'; }), /does not keep the build on Node\.js 22\.15\.0 or later/);
    check('provenance: the reviewed versions are the installed ones', Object.entries(TAR_REVIEWED_VERSIONS).every(([n, v]) => JSON.parse(fs.readFileSync(path.join(REPO, 'node_modules', n, 'package.json'), 'utf8')).version === v), JSON.stringify(TAR_REVIEWED_VERSIONS));
    fs.rmSync(work, { recursive: true, force: true });
  }
}
function rootLockForGuard() { return JSON.parse(fs.readFileSync(path.join(REPO, 'package-lock.json'), 'utf8')); }

// ---------------------------------------------------------------------------
// 1d. the plist guard (GHSA-rwwr-mcmf-whxp): the installed plist has no binary parser; what it must refuse
// ---------------------------------------------------------------------------
{
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'audit-plist-'));
  const tree = (files) => {
    const root = path.join(fs.mkdtempSync(path.join(work, 'nm-')), 'node_modules');
    for (const [rel, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), text); }
    return root;
  };
  const xmlOnly = (version) => ({
    'plist/package.json': JSON.stringify({ name: 'plist', version, main: 'index.js' }),
    'plist/index.js': "exports.parse = require('./lib/parse').parse; exports.build = require('./lib/build').build;",
    'plist/lib/parse.js': "const { DOMParser } = require('@xmldom/xmldom');\nexports.parse = function parse (xml) { return new DOMParser().parseFromString(xml); };",
    'plist/lib/build.js': 'exports.build = function build (obj) { return String(obj); };',
    'example-builder/out/util/plist.js': 'const plist_1 = require("plist");\nexports.read = (text) => (0, plist_1.parse)(text);',
  });
  const g0 = plistBinaryParserGuard(tree(xmlOnly('3.1.0')));
  check('plist guard: a 3.x copy with the XML parser alone passes, and the files that load it are listed', g0.ok && g0.callers.join() === 'example-builder/out/util/plist.js' && /plist 3\.1\.0: no binary parser in 1 installed copy/.test(g0.facts.join()), JSON.stringify(g0));
  const refuses = (name, files, rx) => { const g = plistBinaryParserGuard(tree(files)); check(`plist guard: ${name} turns it red`, !g.ok && g.problems.some((p) => rx.test(p)), JSON.stringify(g.problems)); };
  refuses('plist 5.0.0, the release that added the binary parser,', xmlOnly('5.0.0'), /plist 5\.0\.0: from 5\.0\.0 on plist has a binary parser/);
  refuses('a fixed plist 5.0.1 (the decision is then to be removed, not kept)', xmlOnly('5.0.1'), /is plist 5\.0\.1/);
  refuses('a 3.x copy that grew a binary parser', { ...xmlOnly('3.2.0'), 'plist/lib/parse-binary.js': 'exports.parseBinary = function parseBinary (buf) { return buf; };' }, /plist\/lib\/parse-binary\.js names the binary property-list format/);
  refuses('a parse() that looks for the bplist header', { ...xmlOnly('3.1.0'), 'plist/lib/parse.js': "exports.parse = (x) => (String(x).startsWith('bplist00') ? null : x);" }, /plist\/lib\/parse\.js names the binary property-list format/);
  refuses('a nested copy at 5.x beside a 3.x one', { ...xmlOnly('3.1.0'), 'example-sign/node_modules/plist/package.json': JSON.stringify({ name: 'plist', version: '5.1.2' }), 'example-sign/node_modules/plist/dist/index.js': 'export const parse = (x) => x;' }, /example-sign\/node_modules\/plist is plist 5\.1\.2/);
  const none = plistBinaryParserGuard(tree({ 'example-builder/index.js': 'module.exports = {};' }));
  check('plist guard: with no copy installed it does not pass silently (the exception is to be removed)', !none.ok && /remove the decision/.test(none.problems[0]), JSON.stringify(none));
  if (!fs.existsSync(path.join(REPO, 'node_modules', 'plist', 'package.json'))) console.log('SKIP: the plist guard on the installed tree needs node_modules (npm ci)');
  else {
    const real = plistBinaryParserGuard(path.join(REPO, 'node_modules'));
    check('plist guard: the installed tree passes - every copy of plist is 3.x without a binary parser', real.ok && real.callers.length > 0, JSON.stringify(real));
    const lockCopies = copiesOf(rootLockForGuard(), 'plist');
    check('plist guard: package-lock.json resolves plist to 3.x in every copy, each marked dev (the decision names these versions)', lockCopies.length > 0 && lockCopies.every((c) => /^3\./.test(c.version) && c.dev), lockCopies.map((c) => `${c.key}@${c.version}${c.dev ? '' : ' (not dev)'}`).join(', '));
  }
  fs.rmSync(work, { recursive: true, force: true });
}

// ---------------------------------------------------------------------------
// 2. the root app: the lock guards (offline), then the two audits
// ---------------------------------------------------------------------------
const rootLock = JSON.parse(fs.readFileSync(path.join(REPO, 'package-lock.json'), 'utf8'));
const rootPkg = JSON.parse(fs.readFileSync(path.join(REPO, 'package.json'), 'utf8'));
{
  const hcs = copiesOf(rootLock, 'http-cache-semantics');
  check('root: package-lock.json resolves http-cache-semantics to 4.3.0 or later everywhere (GHSA-ch52-4w7c-c8xp)', hcs.length > 0 && hcs.every((c) => atLeast(c.version, '4.3.0')), hcs.map((c) => `${c.key}@${c.version}`).join(', '));
  const mm = copiesOf(rootLock, 'minimatch');
  const mmOverride = rootPkg.overrides && rootPkg.overrides['minimatch@>=9.0.0'];
  check('root: package.json overrides minimatch@>=9.0.0 to exactly 11.0.10 (the override of the security-lane install of 2026-11-03, moved on 2026-12-01 and on 2026-12-05; a range would float to a version younger than the lanes allow)', mmOverride === '11.0.10', JSON.stringify(mmOverride));
  check('root: every minimatch copy from the 9.x / 10.x lines is 11.0.10, and the 3.x / 5.x copies glob 7, dir-compare and filelist read are untouched', mm.length > 0 && mm.every((c) => c.version === '11.0.10' || c.version.startsWith('3.') || c.version.startsWith('5.')) && mm.some((c) => c.version === '11.0.10'), mm.map((c) => `${c.key}@${c.version}`).join(', '));
  check('root: every minimatch copy is a dev dependency in the lock (nothing shipped uses it)', mm.length > 0 && mm.every((c) => c.dev), mm.filter((c) => !c.dev).map((c) => c.key).join(', '));
  const cs = copiesOf(rootLock, 'cross-spawn');
  check('root: package-lock.json resolves cross-spawn to 7.1.1 or later everywhere, dev only (GHSA-ghv9-86vm-4v8m, GHSA-w3gc-668g-rf8f; the exact override)', cs.length > 0 && cs.every((c) => atLeast(c.version, '7.1.1') && c.dev) && /^\d+\.\d+\.\d+$/.test(String(rootPkg.overrides && rootPkg.overrides['cross-spawn'])), cs.map((c) => `${c.key}@${c.version}`).join(', '));
  check('root: no husky in the lock (cross-spawn 7.1.1+ names it in a prepare script npm does not run for a registry install)', copiesOf(rootLock, 'husky').length === 0, copiesOf(rootLock, 'husky').map((c) => c.key).join(', '));
  const tarCopies = copiesOf(rootLock, 'tar');
  check('root: package-lock.json resolves tar to 7.5.24 or later everywhere, dev only (GHSA-ph3c-p786-j4rp is fixed there; the exact override - the other tar advisories are the documented exceptions below)', tarCopies.length > 0 && tarCopies.every((c) => atLeast(c.version, '7.5.24') && c.dev) && /^\d+\.\d+\.\d+$/.test(String(rootPkg.overrides && rootPkg.overrides.tar)), tarCopies.map((c) => `${c.key}@${c.version}`).join(', '));
  const ws = copiesOf(rootLock, 'ws');
  check('root: package-lock.json resolves ws to 8.23.0 or later everywhere (GHSA-37g9-w4hg-h9qr; the override under engine.io-client)', ws.length > 0 && ws.every((c) => atLeast(c.version, '8.23.0')), ws.map((c) => `${c.key}@${c.version}`).join(', '));
  const sv = copiesOf(rootLock, 'semver');
  const svFixed = (v) => (v.startsWith('5.') && atLeast(v, '5.7.3')) || (v.startsWith('6.') && atLeast(v, '6.3.2')) || (!v.startsWith('5.') && !v.startsWith('6.') && atLeast(v, '7.8.6'));
  check('root: package-lock.json resolves every semver copy to a fixed version - 5.7.3, 6.3.2 or 7.8.6 and later in each line - dev only (GHSA-rfgr-cjwv-66j6, the range-parsing ReDoS)', sv.length > 0 && sv.every((c) => svFixed(c.version) && c.dev), sv.map((c) => `${c.key}@${c.version}`).join(', '));
  const svOverride = rootPkg.overrides && rootPkg.overrides['app-builder-lib'] && rootPkg.overrides['app-builder-lib']['semver@~7.7.3'];
  check('root: package.json overrides app-builder-lib\'s own semver (it asks for ~7.7.3, a line with no fixed release) to ^7.8.6, and only that request - the 5.x and 6.x copies below app-builder-lib keep their lines', svOverride === '^7.8.6' && Object.keys(rootPkg.overrides['app-builder-lib']).length === 1, JSON.stringify(rootPkg.overrides && rootPkg.overrides['app-builder-lib']));
}

const vex = vexNotAffectedIds();
const decisions = loadDecisions(REPO);
function auditProject(label, dir, lock) {
  const full = audit(dir);
  const prod = audit(dir, ['--omit=dev']);
  if (!full.report || !prod.report) { console.log(`SKIP: ${label}: npm audit could not reach the registry (${full.why || prod.why})`); return null; }
  const f = full.report.metadata.vulnerabilities || {}, p = prod.report.metadata.vulnerabilities || {};
  console.log(`${label}: npm audit --omit=dev ${JSON.stringify(p)}; npm audit ${JSON.stringify(f)}`);
  const guardResults = new Map();
  const guards = Object.fromEntries(Object.entries(GUARDS).map(([name, run]) => [name, () => { if (!guardResults.has(name)) guardResults.set(name, run(dir)); return guardResults.get(name); }]));
  const { failures, listed, excepted } = evaluate({ full: full.report, prod: prod.report, lock, vexNotAffected: vex, decisions, guards });
  for (const x of excepted) console.log(`  ${label}: EXCEPTED ${x.id} (${x.severity}) ${x.name}@${x.versions.join(', ')} ${x.range} - dev-only; vex/decisions.yaml: not_affected (${x.justification})`);
  for (const name of new Set(excepted.map((x) => x.name))) { const g = guardResults.get(name) || {}; console.log(`  ${label}: the code guard for ${name} passed (${excepted.filter((x) => x.name === name).length} excepted): callers ${(g.callers || []).join(', ') || '-'}${(g.facts || []).length ? '; ' + g.facts.join('; ') : ''}`); }
  const unexplained = unexplainedHigh(full.report, excepted);
  check(`${label}: the shipped tree (--omit=dev) has nothing at moderate or above`, (p.moderate || 0) === 0 && (p.high || 0) === 0 && (p.critical || 0) === 0 && !failures.some((x) => / in the SHIPPED tree/.test(x)), failures.filter((x) => / in the SHIPPED tree/.test(x)).join(' || '));
  check(`${label}: the whole tree (dev included) has nothing high or critical${excepted.length ? ` but the ${excepted.length} documented exception(s) printed above` : ''}`, (excepted.length ? unexplained.length === 0 : (f.high || 0) === 0 && (f.critical || 0) === 0) && !failures.some((x) => / in a dev-only package/.test(x)), [...failures.filter((x) => / in a dev-only package/.test(x)), ...(excepted.length ? unexplained.map((u) => `high or critical in the report with no excepted advisory behind it: ${u}`) : [])].join(' || '));
  const shippedLow = listed.filter((x) => x.shipped);
  const devOnly = listed.filter((x) => !x.shipped);
  if (shippedLow.length) { console.log(`  ${label}: shipped findings below moderate (reported, not failing):`); for (const x of shippedLow) console.log(`    ${describe(x)}`); }
  console.log(`  ${label}: dev-only findings (reported, not failing): ${devOnly.length}`);
  for (const x of devOnly) console.log(`    ${describe(x)}`);
  const notMarkedDev = devOnly.filter((x) => !x.lockDev);
  check(`${label}: every dev-only finding sits on a lock entry the lock marks dev (the two audits and the lock agree)`, notMarkedDev.length === 0, notMarkedDev.map(describe).join(' || '));
  return { listed, devOnly };
}

const root = auditProject('root', REPO, rootLock);
if (root && root.devOnly.length) {
  // the classification against npm's own production tree, for one listed package (minimatch when it is there)
  const name = (root.devOnly.find((x) => x.name === 'minimatch') || root.devOnly[0]).name;
  const r = spawnSync('npm', ['ls', '--omit=dev', name, '--json'], { cwd: REPO, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, timeout: 120000 });
  let tree = null;
  try { tree = JSON.parse(r.stdout || '{}'); } catch { tree = null; }
  const inProd = tree && tree.dependencies && Object.keys(tree.dependencies).length > 0;
  check(`root: npm ls --omit=dev ${name} agrees that it is not in the production tree`, !!tree && !inProd, tree ? JSON.stringify(tree.dependencies || {}).slice(0, 200) : (r.stderr || '').slice(0, 200));
}

// ---------------------------------------------------------------------------
// 3. jacarium-central: the same two tiers (no devDependencies today, so the two audits coincide)
// ---------------------------------------------------------------------------
{
  const dir = path.join(REPO, 'jacarium-central');
  const lock = JSON.parse(fs.readFileSync(path.join(dir, 'package-lock.json'), 'utf8'));
  const ws = copiesOf(lock, 'ws');
  check('jacarium-central: package-lock.json resolves ws to 8.23.0 or later everywhere (GHSA-37g9-w4hg-h9qr)', ws.length > 0 && ws.every((c) => atLeast(c.version, '8.23.0')), ws.map((c) => `${c.key}@${c.version}`).join(', '));
  const eio = copiesOf(lock, 'engine.io');
  check('jacarium-central: package-lock.json resolves engine.io to 6.6.12 or later (GHSA-v775-f652-7rv6)', eio.length > 0 && eio.every((c) => atLeast(c.version, '6.6.12')), eio.map((c) => `${c.key}@${c.version}`).join(', '));
  auditProject('jacarium-central', dir, lock);
}

console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
