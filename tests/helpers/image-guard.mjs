/**
 * The images of this machine are not a test's to remove.
 *
 * A test that deploys (tests/deploy-to-host.test.mjs) uses a container engine whose image store it SHARES with
 * the person at the machine - their own `localhost/jacarium:latest`, a rollback image, another test's image.
 * On 2026-12-04 such a run deleted `localhost/jacarium:latest` and `:previous`: the deploy script's pruning
 * removed every image of the project that was not the test instance's own, with all of its tags, and the
 * test's cleanup used `rmi -f`. The script is fixed (deploy/jacarium-server, prune_images); this helper keeps a
 * test honest whatever a script does - the 3.1.0 scripts a test runs on purpose still prune that way:
 *
 *   const guard = guardImages({ own: (name) => name.endsWith(`:${INSTANCE}`) });
 *   ... the test ...
 *   const report = guard.release();   // { moved: [...], missing: [...], restored: [...] }
 *
 *   - guardImages() writes down every tag of the project's repositories that is there BEFORE the test and is
 *     not the test's own, and holds each of those images with a container that is created and never started
 *     (an image a container uses is skipped by every pruning there is, and `rmi` without force refuses it);
 *   - release() compares: a tag that points elsewhere or is gone is put back (the image is still there - it
 *     was held) and reported, so the test can FAIL on it; then it removes its own holding containers, and
 *     only those.
 *   - removeOwnTag() is how a test removes an image it made: by its tag, never by force. An image that has
 *     another tag only loses this one; an image a container still uses is untagged, not removed.
 *
 * Holding containers of runs that were killed (their process is gone) are removed when the next run starts.
 */
import { spawnSync } from 'node:child_process';

const run = (engine, args) => spawnSync(engine, args, { encoding: 'utf8', timeout: 120000 });
const PREFIX = 'jacarium-test-image-guard';
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };

function tagsOf(engine, repositories) {
  const out = run(engine, ['images', '--no-trunc', '--format', '{{.ID}} {{.Repository}}:{{.Tag}}']).stdout || '';
  const tags = new Map();
  for (const line of out.split('\n')) {
    const [id, name] = line.trim().split(' ');
    if (!id || !name || /<none>/.test(name) || !repositories.test(name)) continue;
    tags.set(name, id.replace(/^sha256:/, ''));
  }
  return tags;
}

export function guardImages({ engine = 'podman', repositories = /^localhost\/jacarium(-central)?:/, own = () => false } = {}) {
  // what a killed run left behind (its own kind only: the name carries the pid of the run that made it)
  for (const name of (run(engine, ['ps', '-a', '--format', '{{.Names}}']).stdout || '').split('\n')) {
    const m = new RegExp(`^${PREFIX}-(\\d+)-\\d+$`).exec(name.trim());
    if (m && !alive(Number(m[1]))) run(engine, ['rm', name.trim()]);
  }
  const before = new Map([...tagsOf(engine, repositories)].filter(([name]) => !own(name)));
  const holders = [];
  [...new Set(before.values())].forEach((id, n) => {
    const name = `${PREFIX}-${process.pid}-${n}`;
    if (run(engine, ['create', '--name', name, '--network', 'none', '--entrypoint', '/bin/true', id]).status === 0) holders.push(name);
  });
  let released = false;
  return {
    before,
    held: holders.length,
    release() {
      const report = { moved: [], missing: [], restored: [] };
      if (released) return report;
      released = true;
      const now = tagsOf(engine, repositories);
      for (const [name, id] of before) {
        if (now.get(name) === id) continue;
        (now.has(name) ? report.moved : report.missing).push(name);
        if (run(engine, ['tag', id, name]).status === 0) report.restored.push(name);
      }
      for (const name of holders) run(engine, ['rm', name]);
      return report;
    },
  };
}

/** Remove an image this test made, by its tag: never by force, never more than the tag when the image is shared or used. */
export function removeOwnTag(name, { engine = 'podman' } = {}) {
  if (run(engine, ['image', 'exists', name]).status !== 0) return;
  if (run(engine, ['rmi', name]).status !== 0) run(engine, ['untag', name]);
}
