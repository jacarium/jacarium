#!/usr/bin/env node
/**
 * The image guard against a real engine: a project image under ANY name survives a pruning by the label.
 *
 * On 2026-12-25 a run of tests/deploy-to-host.test.mjs deleted a pulled `quay.io/.../jacarium:4.6.0` from the
 * machine it ran on (the image tests/upgrade-from-published.test.mjs starts from, which then skipped). The
 * 3.1.0 deploy scripts that test runs on purpose remove every image carrying the project's label; the guard
 * (tests/helpers/image-guard.mjs) held `localhost/jacarium*` names only. It goes by the label now, and this
 * test shows it with images it makes itself - nothing of anybody's is used, and nothing is downloaded:
 *
 *   A  FROM scratch, labelled like the project's final image, under two made-up names of a registry that
 *      does not exist (example.invalid/jacarium:0.0.1-<run>, example.invalid:5000/team/jacarium:<run>)
 *   B  the same, untagged (what a superseded build leaves)
 *   C  the same, under the name the "test" calls its own - the guard leaves it alone
 *   D  labelled as somebody else's - never the guard's business
 *
 *   1. without the guard nothing protects such an image: the pruning below removes C;
 *   2. inside the guard A and B are held by a container each, D and C are not; the 3.1.0 way of pruning (every
 *      tag of every labelled image, then the image, without force) and deploy/prune-images.sh leave A and B
 *      in the store; A's names, which the pruning took, are put back by release() and reported; a name that
 *      was moved onto another image is moved back; ids and digests are what they were;
 *   3. the guard leaves nothing: no holding container, no tag of its own, the image list is the one from before;
 *   4. an image removed by force all the same is reported as lost, by name, on stderr, and the process fails;
 *   5. a run that ends without release() (process.exit, SIGTERM) still puts back and lets go; what a run that
 *      was killed outright left is removed by the next one.
 *
 * The pruning this test does itself only ever touches the ids it built (they carry a label of this run), and
 * nothing here is removed by force (step 4 removes the holding containers first, as a forced removal would).
 *
 * Run: node tests/image-guard-live.test.mjs
 * SKIPs (exit 0) without podman or when its engine is not running, and with SKIP_CONTAINER_TESTS=1.
 */
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { guardImages, removeOwnTag } from './helpers/image-guard.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const GUARD = path.join(REPO, 'tests', 'helpers', 'image-guard.mjs');
const skip = (why) => { console.log(`SKIP: ${why}`); process.exit(0); };
if (process.env.SKIP_CONTAINER_TESTS === '1') skip('SKIP_CONTAINER_TESTS=1');
const podman = (args, opts = {}) => spawnSync('podman', args, { encoding: 'utf8', timeout: 180000, ...opts });
if (podman(['--version']).status !== 0) skip('podman is not installed');
if (podman(['info'], { stdio: 'ignore' }).status !== 0) skip('podman is installed but its engine is not running');

let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail ? ' | ' + String(detail).slice(0, 700) : ''}`); if (!ok) failed++; };

const RUN = `gt${process.pid}`;
const MINE = `com.jacarium.guardtest=${RUN}`;          // on every image of this run, and on nothing else
const A1 = `example.invalid/jacarium:0.0.1-${RUN}`;
const A2 = `example.invalid:5000/team/jacarium:${RUN}`;
const OWN = `example.invalid/jacarium:own-${RUN}`;
const OTHER = `example.invalid/somebody-else:${RUN}`;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'jacarium-image-guard-live-'));
const built = new Set();                               // the full ids this run built: all it may ever remove

/** A throwaway image FROM scratch (no base, no download): `what` makes each one a different image. */
function build(what, label, tag) {
  const dir = path.join(TMP, what);
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, 'what'), `${what} ${RUN}\n`);
  fs.writeFileSync(path.join(dir, 'Containerfile'), `FROM scratch\nCOPY what /what\nLABEL ${label} ${MINE}\n`);
  const r = podman(['build', '-q', '--layers=false', ...(tag ? ['-t', tag] : []), '-f', path.join(dir, 'Containerfile'), dir]);
  const id = (r.stdout || '').trim().split('\n').pop().replace(/^sha256:/, '');
  if (r.status !== 0 || !/^[0-9a-f]{64}$/.test(id)) throw new Error(`building ${what}: ${r.stderr}`);
  built.add(id);
  return id;
}
const exists = (id) => podman(['image', 'exists', id]).status === 0;
const idOf = (name) => (podman(['image', 'inspect', '--format', '{{.Id}}', name]).stdout || '').trim().replace(/^sha256:/, '');
const digestOf = (id) => (podman(['image', 'inspect', '--format', '{{.Digest}}', id]).stdout || '').trim();
const namesOf = (id) => (podman(['images', '--no-trunc', '--format', '{{.ID}} {{.Repository}}:{{.Tag}}']).stdout || '').split('\n')
  .map((l) => l.trim().split(' ')).filter(([i, n]) => i && i.replace(/^sha256:/, '') === id && n && !/<none>/.test(n)).map(([, n]) => n).sort();
const containers = () => (podman(['ps', '-a', '--format', '{{.Names}}']).stdout || '').split('\n').map((l) => l.trim()).filter(Boolean);
const holdersOf = (pid) => containers().filter((n) => n.startsWith(`jacarium-test-image-guard-${pid}-`));
/** Every image of the store that is not this run's: "id name digest" lines, sorted - the thing that must not change. */
const everybodyElses = () => (podman(['images', '--no-trunc', '--format', '{{.ID}} {{.Repository}}:{{.Tag}} {{.Digest}}']).stdout || '').split('\n')
  .map((l) => l.trim()).filter((l) => l && !built.has(l.split(' ')[0].replace(/^sha256:/, ''))).sort().join('\n');

/**
 * The 3.1.0 way of pruning, on this run's images only: every image with the project's label - each of its tags
 * removed, then the image. Never by force.
 */
function pruneByLabel() {
  const listed = (podman(['images', '--no-trunc', '--filter', 'label=com.jacarium.image=deploy', '--filter', `label=${MINE}`, '--format', '{{.ID}} {{.Repository}}:{{.Tag}}']).stdout || '')
    .split('\n').map((l) => l.trim().split(' ')).filter(([id]) => id).map(([id, name]) => [id.replace(/^sha256:/, ''), name]);
  const ids = [...new Set(listed.map(([id]) => id))].filter((id) => built.has(id));   // (built.has: this run's, whatever the filters said)
  for (const id of ids) {
    for (const [, name] of listed.filter(([i, n]) => i === id && !/<none>/.test(n))) if (podman(['rmi', name]).status !== 0) podman(['untag', id, name]);
    podman(['rmi', id]);
  }
  return ids;
}

const before = everybodyElses();
const containersBefore = containers().sort().join('\n');
let guard = null;
try {
  const a = build('a', 'com.jacarium.image=deploy com.jacarium.stage=app', A1);
  podman(['tag', a, A2]);
  const b = build('b', 'com.jacarium.image=deploy com.jacarium.stage=app');
  let c = build('c', 'com.jacarium.image=deploy com.jacarium.stage=app', OWN);
  const d = build('d', 'com.example.image=somebody-else', OTHER);
  const digestA = digestOf(a);
  check('the throwaway images are there: one under two names of a registry that does not exist, one untagged, the test\'s own, somebody else\'s',
    JSON.stringify(namesOf(a)) === JSON.stringify([A1, A2].sort()) && namesOf(b).length === 0 && exists(b) && idOf(OWN) === c && idOf(OTHER) === d && new Set([a, b, c, d]).size === 4 && /^sha256:[0-9a-f]{64}$/.test(digestA), `${namesOf(a)} ${digestA}`);

  // ---- 1. without the guard --------------------------------------------------------------------------------------------
  const removed = pruneByLabel();
  check('the control is honest: this pruning lists every labelled image of the run, whatever its name', removed.includes(a) && removed.includes(b) && removed.includes(c) && !removed.includes(d));
  check('1. without the guard a pruning by the label removes such an image, tagged under a registry name or not', !exists(a) && !exists(b) && !exists(c) && exists(d), `${exists(a)} ${exists(b)} ${exists(c)} ${exists(d)}`);
  for (const id of [a, b, c]) built.delete(id);

  // ---- 2. inside the guard ---------------------------------------------------------------------------------------------
  const a2 = build('a2', 'com.jacarium.image=deploy com.jacarium.stage=app', A1);
  podman(['tag', a2, A2]);
  const b2 = build('b2', 'com.jacarium.image=deploy com.jacarium.stage=app');
  c = build('c2', 'com.jacarium.image=deploy com.jacarium.stage=app', OWN);
  const digestA2 = digestOf(a2);
  const mineBefore = [a2, b2].map((id) => `${id} ${namesOf(id).join(',')} ${digestOf(id)}`).join('\n');

  guard = guardImages({ own: (name) => name === OWN, loud: false });
  check('2. the guard writes down the image under its registry names and the untagged one, by id, with the digest',
    guard.before.get(A1) === a2 && guard.before.get(A2) === a2 && guard.images.has(b2) && guard.images.get(b2).tags.length === 0 && guard.images.get(a2).digest === digestA2 && guard.unheld.length === 0,
    JSON.stringify([guard.images.get(a2), guard.images.get(b2), guard.unheld]));
  check('...not the test\'s own image, and not an image without the project\'s label', !guard.images.has(c) && !guard.before.has(OWN) && !guard.images.has(d) && !guard.before.has(OTHER));
  check('...and holds each with a container that was never started', holdersOf(process.pid).length === guard.images.size && guard.held === guard.images.size
    && guard.holders.every((n) => (podman(['inspect', '--format', '{{.State.Status}}', n]).stdout || '').trim() === 'created'), `${holdersOf(process.pid).length} of ${guard.images.size}`);

  const offered = pruneByLabel();
  check('...the pruning by the label is offered all three and removes the test\'s own', offered.includes(a2) && offered.includes(b2) && offered.includes(c) && !exists(c));
  check('...the held images are still in the store: the one that had registry names, and the untagged one', exists(a2) && exists(b2));
  const namesAfterPrune = namesOf(a2);
  // the project's own script, as tests/container-deploy.test.mjs and the deploy scripts run it (untagged images of the project)
  const script = spawnSync('bash', [path.join(REPO, 'deploy', 'prune-images.sh'), '--component', 'deploy'], { encoding: 'utf8' });
  check('...deploy/prune-images.sh leaves them too, and says a container uses them', script.status === 0 && exists(a2) && exists(b2) && new RegExp(`keeping ${b2.slice(0, 12)}[0-9a-f]* \\(app\\): a container uses it`).test(script.stdout), script.stdout.slice(-400));
  // a name moved onto another image (what a rebuild under the same tag does)
  podman(['tag', d, A1]);
  check('(a name of the held image now points at another image)', idOf(A1) === d);

  const report = guard.release();
  guard = null;
  const expectMissing = [A1, A2].filter((n) => !namesAfterPrune.includes(n) && n !== A1);
  check('release() puts every name back on the image it was on, and reports each: the moved one, and those the pruning took',
    JSON.stringify(report.moved) === JSON.stringify([A1]) && JSON.stringify(report.missing.sort()) === JSON.stringify(expectMissing.sort())
    && JSON.stringify(report.restored.sort()) === JSON.stringify([...report.moved, ...report.missing].sort()) && report.lost.length === 0
    && idOf(A1) === a2 && idOf(A2) === a2, JSON.stringify(report));
  check('...the pruning had taken at least one of the names (the test would prove nothing otherwise)', namesAfterPrune.length < 2, namesAfterPrune.join(' '));
  check('...ids, names and digests are what they were before the guard', [a2, b2].map((id) => `${id} ${namesOf(id).join(',')} ${digestOf(id)}`).join('\n') === mineBefore);

  // ---- 3. nothing of the guard is left ------------------------------------------------------------------------------------
  check('3. no holding container is left, and the containers of this machine are the ones from before', holdersOf(process.pid).length === 0 && containers().sort().join('\n') === containersBefore, containers().join(' '));
  check('...no tag of the guard\'s own exists (it makes none)', !/image-guard/.test(podman(['images', '--format', '{{.Repository}}:{{.Tag}}']).stdout || ''));
  check('...everybody else\'s images are untouched: same ids, same names, same digests', everybodyElses() === before);
  check('...and the process exit code was not touched', process.exitCode === undefined || process.exitCode === 0);

  // ---- 4. an image that is removed although it was held ----------------------------------------------------------------------
  // (in a child: the guard's own report on stderr and its exit code; the guard of the child knows this run's images only)
  const child = (body) => `import { guardImages } from ${JSON.stringify(GUARD)};\nconst guard = guardImages({ labels: [${JSON.stringify(MINE)}], repositories: null });\n${body}\n`;
  const lost = spawnSync(process.execPath, ['--input-type=module', '-e', child(`
    import { spawnSync } from 'node:child_process';
    for (const name of guard.holders) spawnSync('podman', ['rm', name]);
    spawnSync('podman', ['rmi', ${JSON.stringify(A1)}, ${JSON.stringify(A2)}]);
    const report = guard.release();
    console.log(JSON.stringify(report));`)], { encoding: 'utf8', timeout: 180000 });
  let lostReport = null;
  try { lostReport = JSON.parse(lost.stdout.trim().split('\n').pop()); } catch { /* reported below */ }
  check('4. an image that is gone although it was held is reported as lost: its id, its names, its digest', !!lostReport && lostReport.lost.length === 1 && lostReport.lost[0].id === a2
    && JSON.stringify(lostReport.lost[0].tags.sort()) === JSON.stringify([A1, A2].sort()) && lostReport.lost[0].digest === digestA2 && lostReport.restored.length === 0 && !exists(a2), `${lost.stdout} ${lost.stderr}`);
  check('...loudly: named on stderr, and the process fails without the test having to look', lost.status === 1 && lost.stderr.includes(`IMAGE GUARD: an image that was on this machine before the test is GONE and cannot be put back from here: ${a2.slice(0, 12)}`)
    && lost.stderr.includes(A1) && lost.stderr.includes(digestA2), `${lost.status} ${lost.stderr}`);
  built.delete(a2);

  // ---- 5. a run that ends without release() ---------------------------------------------------------------------------------
  const a3 = build('a3', 'com.jacarium.image=deploy com.jacarium.stage=app', A1);
  const exited = spawnSync(process.execPath, ['--input-type=module', '-e', child(`
    import { spawnSync } from 'node:child_process';
    spawnSync('podman', ['untag', ${JSON.stringify(a3)}, ${JSON.stringify(A1)}]);
    console.log(guard.holders.length);
    process.exit(0);`)], { encoding: 'utf8', timeout: 180000 });
  check('5. a run that exits without release(): the name is put back and the holding containers are gone', exited.status === 0 && Number(exited.stdout.trim()) >= 2 && idOf(A1) === a3 && holdersOf(exited.pid).length === 0,
    `${exited.status} ${exited.stdout} ${exited.stderr}`);

  const interrupted = async (signal) => {
    const proc = spawn(process.execPath, ['--input-type=module', '-e', child(`
      import { spawnSync } from 'node:child_process';
      spawnSync('podman', ['untag', ${JSON.stringify(a3)}, ${JSON.stringify(A1)}]);
      console.log('held ' + guard.holders.length);
      setInterval(() => {}, 1000);`)], { stdio: ['ignore', 'pipe', 'inherit'] });
    let out = '';
    await new Promise((resolve) => { proc.stdout.on('data', (chunk) => { out += chunk; if (/held \d+/.test(out)) resolve(); }); proc.on('exit', resolve); setTimeout(resolve, 120000); });
    const held = holdersOf(proc.pid).length;
    const ended = new Promise((resolve) => proc.on('exit', (code, sig) => resolve({ code, sig })));
    proc.kill(signal);
    return { pid: proc.pid, held, ...(await ended) };
  };
  const term = await interrupted('SIGTERM');
  check('...a run that is interrupted (SIGTERM, no handler of the test\'s own): the same, and it ends as the signal would have', term.held >= 2 && term.code === 143 && idOf(A1) === a3 && holdersOf(term.pid).length === 0, JSON.stringify(term));
  const killed = await interrupted('SIGKILL');
  check('...a run that is killed outright cannot: its holding containers stay', killed.sig === 'SIGKILL' && holdersOf(killed.pid).length === killed.held && killed.held >= 2, JSON.stringify(killed));
  const next = guardImages({ labels: [MINE], repositories: null, loud: false });
  check('...until the next run starts, which removes them (its process is gone) and no others', holdersOf(killed.pid).length === 0 && holdersOf(process.pid).length === next.held);
  next.release();
  check('...nothing of any guard is left', !containers().some((n) => /^jacarium-test-image-guard-/.test(n) && [process.pid, exited.pid, term.pid, killed.pid].some((pid) => n.includes(`-${pid}-`))));
} catch (error) {
  check('the run completed', false, error.stack || error.message);
} finally {
  if (guard) guard.release();
  // this run's own images, by the names it gave them and by the ids it built (untagged ones have no name): never by force
  for (const name of [A1, A2, OWN, OTHER]) removeOwnTag(name);
  for (const id of built) if (exists(id)) podman(['rmi', id]);
  fs.rmSync(TMP, { recursive: true, force: true });
}
check('the images this run made are gone, and everybody else\'s are what they were: same ids, same names, same digests', [...built].every((id) => !exists(id)) && everybodyElses() === before);
check('the containers of this machine are the ones from before', containers().sort().join('\n') === containersBefore);

console.log(failed ? `\n${failed} check(s) FAILED` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
