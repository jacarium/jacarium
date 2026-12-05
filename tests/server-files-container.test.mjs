#!/usr/bin/env node
/**
 * The runner of a self-hosted server in a REAL container (backend/runner/, deploy/jacarium-runner.container):
 * what the kernel enforces between users, which tests/server_files.test.py cannot show on a developer's machine.
 *
 * It starts two containers from the app image with podman, the way the deploy examples do:
 *   - the RUNNER: the container's root with exactly CAP_SETUID, CAP_SETGID, CAP_CHOWN and CAP_KILL, every other
 *     capability dropped, no-new-privileges, a read-only root file system, tmpfs /tmp, limits on processes and
 *     memory; the Files volume and the socket volume, and nothing else;
 *   - the "APP": the image's own user (1001, group 0) with no capability, the socket volume only - it runs
 *     tests/helpers/server_files_container_driver.py, which talks to the runner as the backend does.
 * The tree's own backend/runner and backend/runner_client.py are mounted over the image's (read-only), so the
 * code under test is this tree's whatever the image was built from.
 *
 * What it proves (the driver's checks, plus the ones here):
 *   - discovery in the runner lists bash, sh and python3; a shell script and a Python file of a user's folder
 *     run end to end, under the user's own uid, in a 0700 folder that is the user's;
 *   - one user's program and terminal cannot read, list or write another user's folder, the shared secret, the
 *     uid table or the image, cannot connect to the runner's socket, have no capability and no_new_privs;
 *   - pip works per user (a venv in the user's folder, and pip install --user) with a tiny wheel made on the
 *     spot - offline; a system-wide install is not possible;
 *   - git per user (an image with git-core; JACARIUM_TEST_NEED_GIT=1 fails without it): init and commit in a
 *     user's folder, the author from that user's own ~/.gitconfig, ssh and ssh-keygen find the user (a passwd
 *     entry of their own through nss_wrapper) and keep ~/.ssh in the user's folder at 0700 / 0600, another user
 *     reads none of it, the Files panel never shows the keys, and all of it is there in the next session;
 *   - Stop / Restart end every process of the caller - one that left its process group too - and nobody else's;
 *   - the runner's own process holds the four capabilities and no other, with no_new_privs, on a read-only root;
 *   - STARTUP VALIDATION: without a Files volume, or started as the wrong user, the runner exits with an
 *     error that says what to fix.
 *
 * Hermetic: volumes and containers with a random name of this test's own, removed at the end (only those);
 * synthetic users and files; no network is needed (pip installs from a local file). Nothing of this machine is
 * mounted but this tree, read-only.
 *
 * SKIPs (exit 0, saying so) when podman or the image is not there:
 *   JACARIUM_TEST_IMAGE=localhost/jacarium:latest node tests/server-files-container.test.mjs
 */
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const IMAGE = process.env.JACARIUM_TEST_IMAGE || 'localhost/jacarium:latest';
const ID = `jacarium-sf-test-${crypto.randomBytes(4).toString('hex')}`;
const FILES = `${ID}-files`;
const SOCK = `${ID}-sock`;
const RUNNER = `${ID}-runner`;

let failed = 0;
let passed = 0;
const check = (name, ok, detail = '') => { if (ok) passed += 1; else failed += 1; console.log(`${ok ? 'PASS' : 'FAIL'} - ${name}${!ok && detail ? ` (${detail})` : ''}`); };
const podman = (args, options = {}) => spawnSync('podman', args, { encoding: 'utf8', timeout: 120000, ...options });
const skip = (why) => { console.log(`SKIP - ${why}`); process.exit(0); };

if (podman(['--version']).status !== 0) skip('podman is not installed');
if (podman(['image', 'exists', IMAGE]).status !== 0) skip(`the image ${IMAGE} is not there (build it with deploy/deploy-podman.sh, or set JACARIUM_TEST_IMAGE)`);

// the runner's flags: what deploy/jacarium-runner.container says, as podman run arguments
const HARDENING = ['--cap-drop=all', '--security-opt', 'no-new-privileges', '--read-only', '--tmpfs', '/tmp', '--image-volume', 'ignore', '--pids-limit', '512', '--memory', '1g'];
const RUNNER_CAPS = ['--cap-add=setuid', '--cap-add=setgid', '--cap-add=chown', '--cap-add=kill'];
const CODE = ['-v', `${path.join(REPO, 'backend', 'runner')}:/app/backend/runner:ro`];
const ENTRY = ['--entrypoint', '/usr/bin/python3.14', IMAGE, '-I', '/app/backend/runner/supervisor.py'];
const RUN_PATH = ['-e', 'JACARIUM_RUN_PATH=/usr/local/bin:/usr/bin:/bin'];

const created = { containers: [], volumes: [] };
function cleanup() {
  for (const name of created.containers) podman(['rm', '--force', '--time', '2', name]);
  for (const name of created.volumes) podman(['volume', 'rm', '--force', name]);
}

try {
  for (const volume of [FILES, SOCK]) { podman(['volume', 'create', volume]); created.volumes.push(volume); }

  // --- startup validation -------------------------------------------------------------------------------------------
  let r = podman(['run', '--rm', '--user', '0:0', ...HARDENING, ...RUNNER_CAPS, ...RUN_PATH, '-v', `${SOCK}:/run/jacarium-runner`, ...CODE, ...ENTRY]);
  check('without a Files volume the runner does not start, and says what to mount', r.status === 78 && /\/files (does not exist|is not a mount point)/.test(r.stdout + r.stderr), `${r.status} ${r.stdout}${r.stderr}`);
  r = podman(['run', '--rm', '--user', '1001:0', ...HARDENING, ...RUN_PATH, '-v', `${FILES}:/files`, '-v', `${SOCK}:/run/jacarium-runner`, ...CODE, ...ENTRY]);
  check('started as an unprivileged user it refuses to run without per-user uids, and says how the unit must start it', r.status === 78 && /Per-user uids need/.test(r.stdout + r.stderr), `${r.status} ${r.stdout}${r.stderr}`);
  r = podman(['run', '--rm', '--user', '0:0', ...HARDENING, ...RUN_PATH, '-v', `${FILES}:/files`, '-v', `${SOCK}:/run/jacarium-runner`, ...CODE, ...ENTRY]);
  check('...and without the four capabilities it names the ones that are missing', r.status === 78 && /missing CAP_CHOWN, CAP_KILL, CAP_SETGID, CAP_SETUID/.test(r.stdout + r.stderr), `${r.status} ${r.stdout}${r.stderr}`);
  r = podman(['run', '--rm', '--user', '0:0', ...HARDENING, ...RUNNER_CAPS, ...RUN_PATH, '-v', `${FILES}:/files`, ...CODE, ...ENTRY]);
  check('without the socket volume it does not start either', r.status === 78 && /socket directory|not a mount point/.test(r.stdout + r.stderr), `${r.status} ${r.stdout}${r.stderr}`);

  // --- the runner ---------------------------------------------------------------------------------------------------------
  r = podman(['run', '--detach', '--name', RUNNER, '--user', '0:0', ...HARDENING, ...RUNNER_CAPS, ...RUN_PATH, '-v', `${FILES}:/files`, '-v', `${SOCK}:/run/jacarium-runner`, ...CODE, ...ENTRY]);
  created.containers.push(RUNNER);
  check('the runner container starts', r.status === 0, r.stderr);
  let ready = false;
  for (let n = 0; n < 60 && !ready; n++) {
    ready = /\[runner\] ready on/.test(podman(['logs', RUNNER]).stdout);
    if (!ready) spawnSync('sleep', ['0.5']);
  }
  const logs = podman(['logs', RUNNER]);
  check('...validates its volumes and is ready, with per-user uids', ready && /isolation uid/.test(logs.stdout), logs.stdout + logs.stderr);
  r = podman(['exec', RUNNER, '/usr/bin/python3.14', '-I', '/app/backend/runner/supervisor.py', '--health']);
  check('its health check answers', r.status === 0, `${r.status} ${r.stderr}`);
  r = podman(['exec', RUNNER, 'grep', '-E', '^(CapEff|CapBnd|NoNewPrivs):', '/proc/1/status']);
  const status = r.stdout.replace(/\s+/g, ' ');
  // CAP_CHOWN (bit 0), CAP_KILL (5), CAP_SETGID (6), CAP_SETUID (7) = 0xe1 - and nothing else, in the bounding set too
  check('the runner\'s own process has exactly CAP_CHOWN, CAP_KILL, CAP_SETGID and CAP_SETUID, and no_new_privs', /CapEff: 00000000000000e1/.test(status) && /CapBnd: 00000000000000e1/.test(status) && /NoNewPrivs: 1/.test(status), status);
  r = podman(['exec', RUNNER, 'sh', '-c', 'echo x > /planted; echo "rootfs:$?"; ls -A /data | wc -l']);
  check('...on a read-only root file system, with nothing of the app\'s data', /rootfs:[^0]/.test(r.stdout) && /\n0\s*$/.test(r.stdout), r.stdout + r.stderr);

  r = podman(['inspect', '--format', '{{range .Mounts}}{{.Type}}:{{.Name}}:{{.Destination}} {{end}}', RUNNER]);
  const mounted = r.stdout.trim().split(' ').filter(Boolean).sort();
  check('...and no anonymous volume: its mounts are the Files volume, the socket\'s volume and (in this test) the tree\'s code',
    JSON.stringify(mounted) === JSON.stringify([`bind::/app/backend/runner`, `volume:${FILES}:/files`, `volume:${SOCK}:/run/jacarium-runner`].sort()), r.stdout);
  // (the compose file's way for engines without --image-volume: a read-only tmpfs over the image's /data)
  r = podman(['create', '--name', `${ID}-tmpfs`, '--read-only', '--tmpfs', '/tmp', '--tmpfs', '/data:ro,size=64k', '--entrypoint', '/bin/true', IMAGE]);
  created.containers.push(`${ID}-tmpfs`);
  const tmpfsMounts = podman(['inspect', '--format', '{{range .Mounts}}{{.Type}}:{{.Destination}} {{end}}', `${ID}-tmpfs`]).stdout.trim();
  check('...a tmpfs at /data (the compose file) makes no anonymous volume either', r.status === 0 && !/volume:/.test(tmpfsMounts), `${r.stderr} ${tmpfsMounts}`);

  // --- the app's side -----------------------------------------------------------------------------------------------------
  r = podman(['run', '--rm', '--name', `${ID}-app`, '--user', '1001:0', '--cap-drop=all', '--security-opt', 'no-new-privileges', '--network', 'none', '-e', `JACARIUM_TEST_NEED_GIT=${process.env.JACARIUM_TEST_NEED_GIT || ''}`,
    '-v', `${SOCK}:/run/jacarium-runner`, '-v', `${REPO}:/w:ro`, '--entrypoint', '/usr/bin/python3.14', IMAGE, '-I', '/w/tests/helpers/server_files_container_driver.py', '/w/backend'], { timeout: 540000 });
  created.containers.push(`${ID}-app`);
  for (const line of (r.stdout || '').split('\n')) {
    if (/^PASS - /.test(line)) { passed += 1; console.log(line); } else if (/^FAIL - /.test(line)) { failed += 1; console.log(line); } else if (/^SKIP/.test(line)) console.log(line);
  }
  if (failed) console.log(`--- the runner's log ---\n${podman(['logs', '--tail', '40', RUNNER]).stdout}`);
  check('the driver ran to its end in the app-side container', r.status === 0 || /checks passed/.test(r.stdout || ''), `${r.status} ${(r.stderr || '').slice(-800)}`);

  r = podman(['exec', RUNNER, 'sh', '-c', 'stat -c "%u %g %a %n" /files /files/user-a-0001 /files/user-b-0002 /run/jacarium-runner/secret /run/jacarium-runner/runner.sock']);
  const owners = r.stdout.trim().split('\n').map((l) => l.split(' '));
  check('on the volume: the top is the runner\'s (0711), each folder its user\'s own uid and 0700; secret 0640 and socket 0660 for group 0',
    owners.length === 5 && owners[0].slice(0, 3).join(' ') === '0 0 711' && Number(owners[1][0]) >= 20000 && owners[1][2] === '700' && Number(owners[2][0]) >= 20000 && owners[2][0] !== owners[1][0]
    && owners[3].slice(0, 3).join(' ') === '0 0 640' && owners[4].slice(0, 3).join(' ') === '0 0 660', r.stdout);

  // the container stops within its time (systemd restarts it: Restart=always), ending every session
  r = podman(['stop', '--time', '10', RUNNER]);
  const after = podman(['inspect', '--format', '{{.State.ExitCode}}', RUNNER]);
  check('SIGTERM ends the runner cleanly', r.status === 0 && after.stdout.trim() === '0', `${after.stdout} ${podman(['logs', '--tail', '5', RUNNER]).stdout}`);
} finally {
  cleanup();
}

console.log(`\n${passed}/${passed + failed} checks passed`);
process.exit(failed ? 1 : 0);
