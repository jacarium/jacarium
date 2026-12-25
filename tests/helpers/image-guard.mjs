/**
 * The images of this machine are not a test's to remove.
 *
 * A test that deploys (tests/deploy-to-host.test.mjs) uses a container engine whose image store it SHARES with
 * the person at the machine - their own `localhost/jacarium:latest`, a rollback image, another test's image, a
 * release they pulled. On 2026-12-04 such a run deleted `localhost/jacarium:latest` and `:previous`: the deploy
 * script's pruning removed every image of the project that was not the test instance's own, with all of its
 * tags, and the test's cleanup used `rmi -f`. The script is fixed (deploy/jacarium-server, prune_images); this
 * helper keeps a test honest whatever a script does - the 3.1.0 scripts a test runs on purpose still prune that
 * way. On 2026-12-25 the same test deleted a pulled `quay.io/.../jacarium:4.6.0` (the image
 * tests/upgrade-from-published.test.mjs starts from): the guard then knew `localhost/jacarium*` names only, and
 * the old pruning goes by the project's LABEL. So does the guard now:
 *
 *   const guard = guardImages({ own: (name) => name.endsWith(`:${INSTANCE}`) });
 *   ... the test ...
 *   const report = guard.release();   // { moved, missing, restored, lost, unheld }
 *
 *   - guardImages() writes down EVERY image that is there BEFORE the test and carries one of the project's
 *     labels (com.jacarium.image=deploy|central|builder) - whatever its registry, repository or tag, and the
 *     untagged ones too - plus whatever is named localhost/jacarium[-central]:*, by image id, with its digest
 *     and every tag that is not the test's own. Each of those images is held with a container that is created
 *     and never started: an image a container uses is skipped by every pruning there is, and `rmi` without
 *     force refuses it. Nothing is pulled, nothing is copied.
 *   - release() compares: a tag that points elsewhere or is gone is put back (the image is still there - it
 *     was held) and reported, so the test can FAIL on it. An image that is gone all the same (removed by
 *     force) cannot be put back from here: it is reported in `lost` with its id, its tags and its digest, said
 *     on stderr, and the process exit code is set to 1 (loud: false leaves that to the caller). Then the guard
 *     removes its own holding containers, and only those.
 *   - release() also runs when the process exits without it, and on SIGINT/SIGTERM/SIGHUP when the test has no
 *     handler of its own (a test's own handler is expected to exit; the exit runs it).
 *   - removeOwnTag() is how a test removes an image it made: by its tag, never by force. An image that has
 *     another tag only loses this one; an image a container still uses is untagged, not removed.
 *
 * Holding containers of runs that were killed outright (their process is gone) are removed when the next run
 * starts. The guard makes no image and no tag of its own, so containers are all it could leave.
 */
import { spawnSync } from 'node:child_process';

const run = (engine, args) => spawnSync(engine, args, { encoding: 'utf8', timeout: 120000, maxBuffer: 16 * 1024 * 1024 });
const PREFIX = 'jacarium-test-image-guard';
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
/** The labels every image this project builds carries (deploy/Containerfile; `central` and `builder` are images of earlier versions). */
export const PROJECT_LABELS = ['com.jacarium.image=deploy', 'com.jacarium.image=central', 'com.jacarium.image=builder'];
const SIGNALS = { SIGINT: 2, SIGTERM: 15, SIGHUP: 1 };
// The guards of this process that still hold images. One listener per signal for all of them: when the test has no
// handler of its own, the signal releases every guard and ends the process as the signal would have.
const active = new Set();
const onSignal = {};
function watchSignals() {
  for (const [sig, number] of Object.entries(SIGNALS)) {
    if (onSignal[sig]) continue;
    onSignal[sig] = () => { if (process.listenerCount(sig) > 1) return; for (const release of [...active]) release(); process.exit(128 + number); };   // (a test's own handler exits itself)
    process.on(sig, onSignal[sig]);
  }
}
function unwatchSignals() {
  if (active.size) return;
  for (const sig of Object.keys(SIGNALS)) if (onSignal[sig]) { process.off(sig, onSignal[sig]); delete onSignal[sig]; }
}

/** Every listed image: [{ id, name ('' when untagged), digest }], one entry per tag. `filter`: one `--filter` value. */
function list(engine, filter) {
  const out = run(engine, ['images', '--no-trunc', ...(filter ? ['--filter', filter] : []), '--format', '{{.ID}} {{.Repository}}:{{.Tag}} {{.Digest}}']).stdout || '';
  return out.split('\n').map((line) => line.trim().split(/\s+/)).filter(([id]) => id).map(([id, name = '', digest = '']) => ({
    id: id.replace(/^sha256:/, ''), name: /<none>/.test(name) ? '' : name, digest: /^sha256:/.test(digest) ? digest : '',
  }));
}

export function guardImages({ engine = 'podman', labels = PROJECT_LABELS, repositories = /^localhost\/jacarium(-central)?:/, own = () => false, loud = true } = {}) {
  // what a killed run left behind (its own kind only: the name carries the pid of the run that made it)
  for (const name of (run(engine, ['ps', '-a', '--format', '{{.Names}}']).stdout || '').split('\n')) {
    const m = new RegExp(`^${PREFIX}-(\\d+)-\\d+$`).exec(name.trim());
    if (m && !alive(Number(m[1]))) run(engine, ['rm', name.trim()]);
  }
  // the project's images: by label (any registry, any tag, untagged), and by the local names
  const images = new Map();   // id -> { tags: [names that are not the test's own], digest }
  const note = ({ id, name, digest }, byLabel) => {
    if (name && own(name)) return;
    if (!byLabel && !(name && repositories && repositories.test(name))) return;
    const image = images.get(id) || { tags: [], digest };
    if (name && !image.tags.includes(name)) image.tags.push(name);
    images.set(id, image);
  };
  for (const label of labels) for (const entry of list(engine, `label=${label}`)) note(entry, true);
  const all = list(engine);
  for (const entry of all) note(entry, false);
  for (const entry of all) note(entry, images.has(entry.id));   // (every other tag of an image already written down, too)
  const before = new Map();   // tag -> id
  for (const [id, image] of images) for (const tag of image.tags) before.set(tag, id);

  const holders = [];
  const unheld = [];
  [...images.keys()].forEach((id, n) => {
    const name = `${PREFIX}-${process.pid}-${n}`;
    if (run(engine, ['create', '--name', name, '--network', 'none', '--entrypoint', '/bin/true', id]).status === 0) holders.push(name);
    else unheld.push(id);
  });

  let released = false;
  function release() {
    const report = { moved: [], missing: [], restored: [], lost: [], unheld };
    if (released) return report;
    released = true;
    process.off('exit', release);
    active.delete(release);
    unwatchSignals();
    const now = list(engine);
    const there = new Set(now.map((entry) => entry.id));
    const tagNow = new Map(now.filter((entry) => entry.name).map((entry) => [entry.name, entry.id]));
    for (const [id, image] of images) {
      if (!there.has(id)) {   // gone although it was held (removed by force): nothing here can make it again
        report.lost.push({ id, tags: image.tags, digest: image.digest });
        report.missing.push(...image.tags);
        continue;
      }
      for (const name of image.tags) {
        if (tagNow.get(name) === id) continue;
        (tagNow.has(name) ? report.moved : report.missing).push(name);
        if (run(engine, ['tag', id, name]).status === 0) report.restored.push(name);
      }
    }
    for (const name of holders) run(engine, ['rm', name]);
    const notBack = [...report.moved, ...report.missing].filter((name) => !report.restored.includes(name));
    if (loud && (report.lost.length || notBack.length)) {
      for (const image of report.lost) console.error(`IMAGE GUARD: an image that was on this machine before the test is GONE and cannot be put back from here: ${image.id.slice(0, 12)} (${image.tags.join(', ') || 'untagged'}${image.digest ? `, digest ${image.digest}` : ''})`);
      for (const name of notBack.filter((n) => !report.lost.some((image) => image.tags.includes(n)))) console.error(`IMAGE GUARD: the tag ${name} could not be put back on ${before.get(name).slice(0, 12)}`);
      process.exitCode = 1;
    }
    return report;
  }
  // a run that ends without release() - an exception, process.exit() half-way, a signal - still puts back and lets go
  process.on('exit', release);
  active.add(release);
  watchSignals();
  return { before, images, held: holders.length, holders, unheld, release };
}

/** Remove an image this test made, by its tag: never by force, never more than the tag when the image is shared or used. */
export function removeOwnTag(name, { engine = 'podman' } = {}) {
  if (run(engine, ['image', 'exists', name]).status !== 0) return;
  if (run(engine, ['rmi', name]).status !== 0) run(engine, ['untag', name]);
}
