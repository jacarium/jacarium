#!/usr/bin/env node
/**
 * Files and running code on a DOCKER target: what `deploy-to-host.sh --files-run on` does there.
 *
 * The target-side script (deploy/jacarium-server) is RUN, for real, with a fake `docker` in its PATH
 * (tests/helpers/fake-docker.mjs: it answers from a JSON file and writes every call down), a temp HOME and a
 * temp /etc for the host's accounts. No container engine is used and nothing of this machine is touched.
 *
 *   ROOTFUL DOCKER (the daemon is neither rootless nor userns-remap)
 *   - `apply` with FILES_RUN=on starts the runner with `docker run --restart unless-stopped`: the deployed image,
 *     the container's root, every capability dropped and exactly SETUID, SETGID, CHOWN, KILL added,
 *     no-new-privileges, no seccomp override, a read-only root, tmpfs /tmp and a read-only tmpfs /data (no
 *     anonymous volume), limits on processes, memory and CPU, a health check; the Files volume and the socket's
 *     volume - not the console's data, no port, no privilege, no host namespace, NO ENGINE SOCKET anywhere;
 *   - the console gets the switch and the socket's volume, not the Files volume, and still runs as <uid>:0;
 *   - the warning that the supervisor is the host's root is printed in full the first time, in one line after;
 *   - a redeploy does not restart the runner; a changed setting does;
 *   - the users' uids: 20000 on a host with nothing there; another block when the host has an account, a group
 *     or a subordinate range in it (said); kept once chosen; --runner-uid-base is refused once files exist;
 *   - a limit the host cannot enforce is left out, and said; --files-run-network off gives `--network none`;
 *   - status, logs, stop and start include the runner;
 *   - off removes the runner, its definition and the socket's volume and keeps the users' files; uninstall
 *     keeps them, uninstall --purge removes them.
 *   USERNS-REMAP and ROOTLESS Docker: the same container, no warning, uids from 20000 whatever the host has.
 *   BEHIND A PROXY (--public-url): the console gets JACARIUM_PUBLIC_URL - and only then; an update of the stored
 *   deployment keeps it; a different URL in sso.env is said; --no-public-url takes it away.
 *   PODMAN is not asked about Docker: the unit gets Network=none / the uid base only when they are set.
 *   The local script no longer refuses Docker, and has the two options.
 *   Never: an image removed by force, an engine-wide prune, a container this instance did not make.
 *
 * NOT covered here (no Docker engine on this machine): that Docker itself accepts these arguments and that the
 * two real containers reach each other - see the report / docs. The same container under podman is covered by
 * tests/server-files-container.test.mjs and tests/server-files-deploy.test.mjs.
 *
 * Run: node tests/deploy-docker-runner.test.mjs      (needs bash 4+; SKIPs otherwise)
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeFakeDocker } from './helpers/fake-docker.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT = path.join(REPO, 'deploy', 'jacarium-server');
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail ? ' | ' + String(detail).slice(0, 900) : ''}`); if (!ok) failed++; };

const bashVersion = Number((/version (\d+)/.exec(spawnSync('bash', ['--version'], { encoding: 'utf8' }).stdout || '') || [])[1] || 0);
if (bashVersion < 4) { console.log(`SKIP: bash ${bashVersion || '?'} here; deploy/jacarium-server needs bash 4+`); process.exit(0); }

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'jacarium-docker-runner-'));
const IMAGE = 'a'.repeat(64);
const ROOTFUL = ['name=seccomp,profile=builtin', 'name=cgroupns'];

/** The home directory field of a fake passwd line, built here so no literal home path sits in the source. */
const homeOf = (user) => ['', 'home', user].join('/');

/** A synthetic Docker host: its own HOME, /etc and fake engine. */
function host(name, { security = ROOTFUL, limits, passwd = '', group = '', subuid = '' } = {}) {
  const dir = path.join(ROOT, name);
  fs.mkdirSync(path.join(dir, 'home'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'etc'));
  fs.writeFileSync(path.join(dir, 'etc', 'passwd'), `root:x:0:0::/root:/bin/sh\noperator:x:1000:1000::${homeOf('operator')}:/bin/bash\n${passwd}`);
  fs.writeFileSync(path.join(dir, 'etc', 'group'), `root:x:0:\noperator:x:1000:\n${group}`);
  if (subuid) { fs.writeFileSync(path.join(dir, 'etc', 'subuid'), subuid); fs.writeFileSync(path.join(dir, 'etc', 'subgid'), subuid); }
  const fake = makeFakeDocker(dir, { security, images: { 'localhost/jacarium:dk': IMAGE }, ...(limits ? { limits } : {}) });
  const env = { PATH: `${fake.bin}:${process.env.PATH}`, HOME: path.join(dir, 'home'), JACARIUM_DEPLOY_ETC: path.join(dir, 'etc'), LANG: 'C' };
  const run = (args, input = '') => { const r = spawnSync('bash', [SCRIPT, '--remote', ...args], { encoding: 'utf8', env, input, timeout: 120000 }); return { status: r.status, out: `${r.stdout}${r.stderr}` }; };
  const apply = (extra = {}) => run(['apply', 'dk'], Object.entries({ ENGINE: 'docker', ADDRESS: '192.0.2.10', NAME: 'console.test', PUBLIC_URL: '', PROXY_CA_FROM: '', PROXY_CA_PATH: '', SAN: '', CONSOLE_PORT: '18443',
    CONSOLE_TAG: 'dk', AUTH_MODE: 'accounts', FILES_RUN: 'on', FILES_RUN_NETWORK: 'on', RUNNER_UID_BASE_ASKED: '', UNCHANGED: '', ...extra }).map(([k, v]) => `${k}=${v}`).join('\n') + '\n');
  const conf = () => fs.readFileSync(path.join(dir, 'home', '.config', 'jacarium', 'deploy-to-host.dk.conf'), 'utf8');
  return { dir, fake, run, apply, conf, runner: () => fake.state().containers['jacarium-dk-runner'], consoleC: () => fake.state().containers['jacarium-dk'] };
}
// (what the engine must never be asked: an image by force, a clean-up of everything, "all")
const FORCED = new RegExp('^rmi .*(-f|--force)');
const WIDE = new RegExp(`^(system|volume|container) ${'pru'}ne`);
const ALL = new RegExp(`${'pru'}ne .*(-a|--all)\\b`);
const valuesOf = (args, flag) => args.flatMap((x, n) => (args[n - 1] === flag ? [x] : []));
const runsOf = (state, name) => state.log.filter((l) => l.startsWith('run ') && l.includes(`--name ${name} `)).length;

try {
  // ---- rootful Docker ---------------------------------------------------------------------------------------------------
  const pi = host('rootful');
  let r = pi.apply();
  check('rootful Docker: the deploy with --files-run on succeeds, console first, then the runner', r.status === 0 && /console: healthy/.test(r.out) && /runner: healthy/.test(r.out) && r.out.indexOf('console: healthy') < r.out.indexOf('runner: (re)starting'), r.out.slice(-900));
  let state = pi.fake.state();
  const args = pi.runner().args;
  check('the runner is started with docker run, detached, restarting unless stopped, from the deployed image', args[0] === '-d' && valuesOf(args, '--restart').join() === 'unless-stopped' && pi.runner().imageRef === 'localhost/jacarium:dk' && pi.runner().image === pi.consoleC().image);
  check('...as the container\'s root with every capability dropped and exactly SETUID, SETGID, CHOWN and KILL', valuesOf(args, '--user').join() === '0:0' && valuesOf(args, '--cap-drop').join() === 'ALL' && valuesOf(args, '--cap-add').sort().join() === 'CHOWN,KILL,SETGID,SETUID', valuesOf(args, '--cap-add').join());
  check('...no-new-privileges and Docker\'s own seccomp profile (none is named, none is switched off)', valuesOf(args, '--security-opt').join() === 'no-new-privileges' && !args.join(' ').includes('seccomp') && !args.join(' ').includes('apparmor'));
  check('...a read-only root, a tmpfs /tmp, and a read-only tmpfs over the image\'s /data (no anonymous volume)', args.includes('--read-only') && JSON.stringify(valuesOf(args, '--tmpfs')) === JSON.stringify(['/tmp', '/data:ro,size=64k']));
  check('...limits on processes, memory and CPU', valuesOf(args, '--pids-limit').join() === '512' && valuesOf(args, '--memory').join() === '1g' && valuesOf(args, '--cpus').join() === '2');
  check('...the Files volume and the socket\'s volume and nothing else: not the console\'s data, no host path, no engine socket', JSON.stringify(valuesOf(args, '-v')) === JSON.stringify(['jacarium-dk-files:/files', 'jacarium-dk-runner-socket:/run/jacarium-runner']));
  check('...no port, no privilege, no host namespace, no device; the network is the default bridge', !args.some((x) => ['-p', '--publish', '--privileged', '--pid', '--ipc', '--userns', '--device', '--network', '--net', '--volumes-from', '--group-add'].includes(x) || /^--(pid|ipc|userns|network|net)=/.test(x)));
  check('...the supervisor is what runs, isolated from the environment, with a health check', valuesOf(args, '--entrypoint').join() === '/usr/bin/python3.14' && pi.runner().command.join(' ') === '-I /app/backend/runner/supervisor.py' && valuesOf(args, '--health-cmd').join() === '/usr/bin/python3.14 -I /app/backend/runner/supervisor.py --health');
  check('...its PATH is the image\'s own programs, and the users\' uids are told to it', JSON.stringify(valuesOf(args, '-e')) === JSON.stringify(['JACARIUM_RUN_PATH=/usr/local/bin:/usr/bin:/bin', 'JACARIUM_RUNNER_UID_BASE=20000', 'JACARIUM_RUNNER_UID_COUNT=40000']), valuesOf(args, '-e').join(' '));
  const cArgs = pi.consoleC().args;
  check('the console gets the switch and the socket\'s volume - NOT the Files volume - and runs as <uid>:0 as before', valuesOf(cArgs, '-e').includes('JACARIUM_FILES_RUN=on') && valuesOf(cArgs, '-v').includes('jacarium-dk-runner-socket:/run/jacarium-runner')
    && !valuesOf(cArgs, '-v').some((v) => /files/.test(v.split(':')[0]) || /:\/files/.test(v)) && new RegExp(`^${process.getuid()}:0$`).test(valuesOf(cArgs, '--user').join()) && !cArgs.includes('--cap-add') && !cArgs.includes('--privileged'), cArgs.join(' '));
  check('no call to the engine names its socket', !state.log.some((l) => /docker\.sock|podman\.sock|\/var\/run\/docker|\/run\/docker/.test(l)));
  check('rootful Docker is said in full: the host\'s root, four capabilities, what an escape means, the alternatives', /FILES AND RUNNING CODE ON ROOTFUL DOCKER/.test(r.out) && /THE HOST'S ROOT/.test(r.out) && /four capabilities/.test(r.out) && /is root on/.test(r.out) && /userns-remap/.test(r.out) && /rootless Docker/.test(r.out) && /host uid 20000 and up/.test(r.out) && /--files-run off/.test(r.out));
  check('the choice and the uids are kept in the instance\'s config', /^FILES_RUN=on$/m.test(pi.conf()) && /^FILES_RUN_NETWORK=on$/m.test(pi.conf()) && /^RUNNER_UID_BASE=20000$/m.test(pi.conf()), pi.conf());
  r = pi.run(['status', 'dk']);
  check('status shows the runner: its container, health, restart policy, ROOTFUL DOCKER and the network', /files and running code: on \(jacarium-dk-runner\)/.test(r.out) && /restart: +unless-stopped/.test(r.out) && /health: healthy/.test(r.out) && /ROOTFUL DOCKER/.test(r.out) && /host uids 20000 and up/.test(r.out) && /network: +on/.test(r.out), r.out);
  r = pi.run(['logs', 'dk']);
  check('logs shows the runner\'s lines too, marked', r.status === 0 && /^\[runner\] .*jacarium-dk-runner/m.test(r.out) && /synthetic log of jacarium-dk\)/.test(r.out), r.out);

  r = pi.apply();
  state = pi.fake.state();
  check('a redeploy keeps it and does not start the runner again; the warning is one line now', r.status === 0 && /runner: unchanged/.test(r.out) && runsOf(state, 'jacarium-dk-runner') === 1 && !/FILES AND RUNNING CODE ON ROOTFUL DOCKER/.test(r.out) && /rootful Docker - the runner's supervisor is the host's root/.test(r.out), r.out.slice(-600));
  r = pi.apply({ FILES_RUN_NETWORK: 'off' });
  check('--files-run-network off: the runner is started again with --network none', r.status === 0 && valuesOf(pi.runner().args, '--network').join() === 'none' && runsOf(pi.fake.state(), 'jacarium-dk-runner') === 2 && /^FILES_RUN_NETWORK=off$/m.test(pi.conf()) && /network: +none/.test(pi.run(['status', 'dk']).out));
  r = pi.apply({ FILES_RUN_NETWORK: 'on', RUNNER_UID_BASE_ASKED: '300000' });
  check('--runner-uid-base once the users\' files exist is refused: it would lock everybody out', r.status !== 0 && /belong to the uids from 20000 on/.test(r.out) && /^RUNNER_UID_BASE=20000$/m.test(pi.conf()), r.out.slice(-400));
  r = pi.run(['stop', 'dk']);
  check('stop stops both containers; start starts both', /runner: stop/.test(r.out) && pi.runner().running === false && pi.consoleC().running === false && /runner: start/.test(pi.run(['start', 'dk']).out) && pi.runner().running === true);

  // off, on, uninstall
  r = pi.apply({ FILES_RUN: 'off' });
  state = pi.fake.state();
  check('--files-run off: the runner and the socket\'s volume are removed, the users\' files kept, and said', r.status === 0 && !state.containers['jacarium-dk-runner'] && JSON.stringify(state.volumes) === '["jacarium-dk-files"]' && /users' files are kept in the volume jacarium-dk-files/.test(r.out)
    && !fs.existsSync(path.join(pi.dir, 'home', '.config', 'jacarium', 'deploy', 'spec', 'jacarium-dk-runner.docker')), `${JSON.stringify(state.volumes)} ${r.out.slice(-400)}`);
  check('...the console runs without the switch and the socket\'s volume', !valuesOf(pi.consoleC().args, '-e').some((e) => /FILES_RUN/.test(e)) && !valuesOf(pi.consoleC().args, '-v').some((v) => /runner-socket/.test(v)) && /files and running code: off/.test(pi.run(['status', 'dk']).out));
  r = pi.apply({ FILES_RUN: 'on' });
  check('on again: the same volume, the same uids, and the full warning again (it was turned on anew)', r.status === 0 && valuesOf(pi.runner().args, '-e').includes('JACARIUM_RUNNER_UID_BASE=20000') && pi.fake.state().volumes.includes('jacarium-dk-files') && /FILES AND RUNNING CODE ON ROOTFUL DOCKER/.test(r.out));
  r = pi.run(['uninstall', 'dk']);
  state = pi.fake.state();
  check('uninstall removes both containers and the socket\'s volume and keeps the users\' files', r.status === 0 && Object.keys(state.containers).length === 0 && JSON.stringify(state.volumes) === '["jacarium-dk-files"]' && /users' files kept: volume jacarium-dk-files/.test(r.out), `${Object.keys(state.containers)} ${state.volumes} ${r.out}`);
  r = pi.run(['uninstall', 'dk', '--purge']);
  check('uninstall --purge removes them', r.status === 0 && pi.fake.state().volumes.length === 0 && /users' files removed/.test(r.out), r.out);
  const all = pi.fake.state().log;
  check('nothing was removed by force but this instance\'s own containers; no engine-wide prune', !all.some((l) => FORCED.test(l) || WIDE.test(l) || (/^image p/.test(l) && !/--filter label=com\.jacarium\.image=/.test(l)) || ALL.test(l))
    && all.filter((l) => /^rm /.test(l)).every((l) => /^rm -f jacarium-dk(-runner)?$/.test(l) || /^rm -f jacarium-central-dk$/.test(l)), all.filter((l) => /^(rm|rmi|.*prune)/.test(l)).join(' ; '));

  // ---- behind the administrator's own proxy: the public URL goes to the console ----------------------------------------------
  // (a proxy may replace the Host header: the backend accepts a live connection from the origin of JACARIUM_PUBLIC_URL,
  // tests/socket_origin.test.py - so the deployment has to hand it over, also for a domain that is in no certificate name)
  const DOMAIN = 'https://jacarium.their-domain.example';
  const envOf = (h) => valuesOf(h.consoleC().args, '-e');
  const dataOf = (h) => path.join(h.dir, 'home', '.config', 'jacarium', 'instances', 'dk', 'console-data');
  const lan = host('no-proxy');
  r = lan.apply({ FILES_RUN: 'off' });
  check('without a public URL the console gets no JACARIUM_PUBLIC_URL (and no proxy switch), on the LAN address', r.status === 0 && !envOf(lan).some((e) => /^JACARIUM_(PUBLIC_URL|BEHIND_PROXY)=/.test(e)) && valuesOf(lan.consoleC().args, '-p').join() === '192.0.2.10:18443:8443', envOf(lan).join(' '));
  r = lan.apply({ FILES_RUN: 'off', PUBLIC_URL: DOMAIN });
  check('--public-url: the console is told the URL as JACARIUM_PUBLIC_URL - a domain that is in none of its certificate\'s names - on loopback, restarted for it',
    r.status === 0 && envOf(lan).includes(`JACARIUM_PUBLIC_URL=${DOMAIN}`) && envOf(lan).includes('JACARIUM_BEHIND_PROXY=1') && !envOf(lan).some((e) => /^TLS_SAN=.*their-domain/.test(e))
    && valuesOf(lan.consoleC().args, '-p').join() === '127.0.0.1:18443:8443' && runsOf(lan.fake.state(), 'jacarium-dk') === 2, `${envOf(lan).join(' ')} ${r.out.slice(-300)}`);
  check('...it is in the persisted definition too, once', (fs.readFileSync(path.join(lan.dir, 'home', '.config', 'jacarium', 'deploy', 'spec', 'jacarium-dk.docker'), 'utf8').match(/-e JACARIUM_PUBLIC_URL=https:\/\/jacarium\.their-domain\.example /g) || []).length === 1);
  r = lan.run(['apply', 'dk']);
  check('a run with no option (an update of the stored deployment) keeps it, from the stored PUBLIC_URL, without another restart', r.status === 0 && envOf(lan).includes(`JACARIUM_PUBLIC_URL=${DOMAIN}`) && runsOf(lan.fake.state(), 'jacarium-dk') === 2 && new RegExp(`^PUBLIC_URL=${DOMAIN}$`, 'm').test(lan.conf()), r.out.slice(-300));
  check('status shows the URL and has nothing to warn about', (() => { const o = lan.run(['status', 'dk']).out; return o.includes(`url:       ${DOMAIN}`) && !/was not told its public URL/.test(o); })());
  fs.mkdirSync(dataOf(lan), { recursive: true });
  fs.writeFileSync(path.join(dataOf(lan), 'sso.env'), 'JACARIUM_PUBLIC_URL=https://other.their-domain.example\nJACARIUM_OIDC_ISSUER=https://id.their-domain.example\n');
  r = lan.run(['apply', 'dk']);
  check('single sign-on set up in sso.env with ANOTHER public URL: said, with the redirect URI that now applies', r.status === 0 && /sso\.env names JACARIUM_PUBLIC_URL=https:\/\/other\.their-domain\.example/.test(r.out) && r.out.includes(`${DOMAIN}/api/auth/sso/callback`), r.out.slice(-600));
  fs.writeFileSync(path.join(dataOf(lan), 'sso.env'), `JACARIUM_PUBLIC_URL=${DOMAIN}/\n`);
  check('...the same URL there is nothing to say', !/sso\.env/.test(lan.run(['apply', 'dk']).out));
  r = lan.apply({ FILES_RUN: 'off', PUBLIC_URL: 'https://jacarium.their-domain.example/%n' });
  check('a URL that is more than a plain URL never reaches the container\'s definition, and that is said', r.status === 0 && !envOf(lan).some((e) => /^JACARIUM_PUBLIC_URL=/.test(e)) && /is not a plain http\(s\) URL/.test(r.out), `${envOf(lan).join(' ')} ${r.out.slice(-300)}`);
  r = lan.apply({ FILES_RUN: 'off', PUBLIC_URL: '' });
  check('--no-public-url: the variable goes with it, and the console is back on the LAN address', r.status === 0 && !envOf(lan).some((e) => /^JACARIUM_(PUBLIC_URL|BEHIND_PROXY)=/.test(e)) && valuesOf(lan.consoleC().args, '-p').join() === '192.0.2.10:18443:8443', envOf(lan).join(' '));

  // ---- the host's own accounts ---------------------------------------------------------------------------------------------
  const busy = host('account-in-range', { passwd: `svc:x:20500:20500::${homeOf('svc')}:/bin/sh\n` });
  r = busy.apply();
  check('a host with an account between 20000 and 59999: the users get another block of uids, and it is said', r.status === 0 && /uids start at 200000000 instead/.test(r.out) && valuesOf(busy.runner().args, '-e').includes('JACARIUM_RUNNER_UID_BASE=200000000') && /^RUNNER_UID_BASE=200000000$/m.test(busy.conf()) && /host uid 200000000 and up/.test(r.out), r.out.slice(-500));
  fs.writeFileSync(path.join(busy.dir, 'etc', 'passwd'), 'root:x:0:0::/root:/bin/sh\n');
  r = busy.apply();
  check('...and keeps it when the host changes afterwards (the folders belong to those uids)', r.status === 0 && /^RUNNER_UID_BASE=200000000$/m.test(busy.conf()) && runsOf(busy.fake.state(), 'jacarium-dk-runner') === 1);
  const ranged = host('subuid-in-range', { subuid: 'operator:10000:65536\n' });
  r = ranged.apply();
  check('a subordinate uid range that reaches into the block counts too', r.status === 0 && /^RUNNER_UID_BASE=200000000$/m.test(ranged.conf()));
  const grouped = host('group-in-range', { group: 'shared:x:59999:\n', subuid: 'operator:100000:65536\n' });
  r = grouped.apply();
  check('...and a group id; a subordinate range elsewhere (100000 and up) does not', r.status === 0 && /^RUNNER_UID_BASE=200000000$/m.test(grouped.conf()) && /^RUNNER_UID_BASE=20000$/m.test((() => { const h = host('subuid-elsewhere', { subuid: 'operator:100000:65536\n' }); h.apply(); return h.conf(); })()));
  const chosen = host('asked');
  r = chosen.apply({ RUNNER_UID_BASE_ASKED: '700000' });
  check('--runner-uid-base at the first deploy is taken', r.status === 0 && valuesOf(chosen.runner().args, '-e').includes('JACARIUM_RUNNER_UID_BASE=700000') && /^RUNNER_UID_BASE=700000$/m.test(chosen.conf()));

  // ---- limits the host cannot enforce ----------------------------------------------------------------------------------------
  const weak = host('no-memory-cgroup', { limits: { pids: true, memory: false, cpu: true } });
  r = weak.apply();
  check('a host without the memory cgroup: no --memory (Docker would only warn), and the deploy says so and how to turn it on', r.status === 0 && !weak.runner().args.includes('--memory') && weak.runner().args.includes('--pids-limit') && weak.runner().args.includes('--cpus')
    && (r.out.match(/cannot limit memory/g) || []).length === 1 && /cgroup_enable=memory/.test(r.out), r.out.slice(-500));

  // ---- userns-remap and rootless -------------------------------------------------------------------------------------------
  for (const [label, option] of [['userns-remap', 'name=userns'], ['rootless', 'name=rootless']]) {
    const h = host(label, { security: ['name=seccomp,profile=builtin', option, 'name=cgroupns'], passwd: `svc:x:20500:20500::${homeOf('svc')}:/bin/sh\n` });
    r = h.apply();
    const a = h.runner().args;
    check(`${label} Docker: the same container, NO warning about the host's root, uids from 20000 (they are the namespace's own)`, r.status === 0 && !/ROOTFUL|HOST'S ROOT|host's root/.test(r.out) && new RegExp(`\\(docker, ${label}\\)`).test(r.out)
      && valuesOf(a, '--cap-add').sort().join() === 'CHOWN,KILL,SETGID,SETUID' && valuesOf(a, '-e').includes('JACARIUM_RUNNER_UID_BASE=20000') && new RegExp(`root: +${label}`).test(h.run(['status', 'dk']).out), r.out.slice(-400));
  }
  // rootful -> userns-remap later: the mark goes, so going back to rootful warns in full again
  const moved = host('remap-later');
  moved.apply();
  moved.fake.update((s) => { s.security = ['name=userns']; });
  r = moved.apply();
  moved.fake.update((s) => { s.security = ROOTFUL; });
  check('a daemon that got userns-remap is not warned about; back to rootful, the full warning returns', !/ROOTFUL|host's root/.test(r.out) && /FILES AND RUNNING CODE ON ROOTFUL DOCKER/.test(moved.apply().out));

  // ---- refusals ---------------------------------------------------------------------------------------------------------------
  const open = host('no-sign-in');
  r = open.apply({ AUTH_MODE: 'none' });
  check('without sign-in it is refused before anything is started', r.status !== 0 && /need sign-in/.test(r.out) && Object.keys(open.fake.state().containers).length === 0, r.out.slice(-300));

  // ---- the scripts, read ------------------------------------------------------------------------------------------------------
  const local = fs.readFileSync(path.join(REPO, 'deploy', 'deploy-to-host.sh'), 'utf8');
  const remote = fs.readFileSync(SCRIPT, 'utf8');
  check('deploy-to-host.sh no longer refuses Docker, warns about rootful Docker before deploying, and has the two options', !/--files-run on needs podman/.test(local) && /ROOTFUL Docker/.test(local) && /--files-run-network\) /.test(local) && /--runner-uid-base\) /.test(local)
    && /FILES_RUN_NETWORK=\$FILES_RUN_NETWORK/.test(local) && /RUNNER_UID_BASE_ASKED=\$RUNNER_UID_BASE_OPT/.test(local) && /--runner-uid-base is for rootful Docker only/.test(local));
  check('the target tells the sender what kind of Docker it is', /echo "docker_isolation=\$\(docker_isolation\)"/.test(remote));
  check('podman: the unit gets Network=none and the uid base only when they are set', /\[ "\$FILES_RUN_NETWORK" = off \] && printf 'Network=none\\n'/.test(remote) && /"\$RUNNER_UID_BASE" != 20000 \] && printf 'Environment=JACARIUM_RUNNER_UID_BASE=%s\\n'/.test(remote));
  const compose = fs.readFileSync(path.join(REPO, 'deploy', 'compose.files-run.yaml'), 'utf8');
  const service = (/^ {2}jacarium-runner:\n([\s\S]*?)(?=^ {2}\S|^\S)/m.exec(compose.split('\n').filter((l) => !/^\s*#/.test(l)).join('\n')) || [])[1] || '';
  check('the compose file is the same container: user, capabilities, no-new-privileges, read-only, the two tmpfs, limits, restart, volumes, PATH, health', /user: "0:0"/.test(service) && /cap_drop: \[ALL\]/.test(service) && /cap_add: \[SETUID, SETGID, CHOWN, KILL\]/.test(service)
    && /security_opt: \["no-new-privileges"\]/.test(service) && /read_only: true/.test(service) && /tmpfs: \[\/tmp, "\/data:ro,size=64k"\]/.test(service) && /pids_limit: 512/.test(service) && /mem_limit: 1g/.test(service) && /cpus: 2/.test(service)
    && /restart: (always|unless-stopped)/.test(service) && /jacarium-files:\/files/.test(service) && /jacarium-runner-socket:\/run\/jacarium-runner/.test(service) && /JACARIUM_RUN_PATH: \/usr\/local\/bin:\/usr\/bin:\/bin/.test(service) && /supervisor\.py", "--health"/.test(service), service);
  check('...and says what rootful Docker means and where the uid base goes', /rootful Docker/i.test(compose) && /JACARIUM_RUNNER_UID_BASE/.test(compose) && /userns-remap/.test(compose));
  const doc = fs.readFileSync(path.join(REPO, 'docs', 'SELF_HOSTING.md'), 'utf8');
  const part = (/\*\*Files and running code with Docker\.\*\*([\s\S]*?)\n\*\*Turning it on by hand\*\*/.exec(doc) || [])[1] || '';
  check('docs/SELF_HOSTING.md has "Files and running code with Docker": the three kinds of daemon, what rootful means, the warning', part.length > 2500 && /rootless Docker/.test(part) && /`userns-remap`/.test(part) && /the host's root/.test(part) && /root on the host/.test(part)
    && /uids 20000 and up/.test(part) && /prints this as a warning/.test(part) && /no warning with rootless Docker or\s+`userns-remap`/.test(part) && !/\bis safe\b|\bsafely\b/.test(part));
  check('...how to turn userns-remap on, and why not blindly: Docker\'s other directory, and the console\'s data changing hands', /\{ "userns-remap": "default" \}/.test(part) && /\/etc\/docker\/daemon\.json/.test(part) && /Do not turn this on blindly/.test(part)
    && /\/var\/lib\/docker\/<uid>\.<gid>\//.test(part) && /remapped uid that does not own\s+it/.test(part) && /do not do it for you/.test(part) && /back up the data directory/.test(part));
  check('...the uid block and its option, the network option, and no socket', /RUNNER_UID_BASE/.test(part) && /--runner-uid-base <n>/.test(part) && /No port, no docker socket/.test(part) && /--files-run-network off/.test(doc));
} catch (error) {
  check('the test ran to its end', false, error.stack || String(error));
} finally {
  fs.rmSync(ROOT, { recursive: true, force: true });
}

console.log(failed ? `${failed} check(s) FAILED` : 'All checks passed');
process.exit(failed ? 1 : 0);
