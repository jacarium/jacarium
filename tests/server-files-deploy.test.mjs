#!/usr/bin/env node
/**
 * The deployment of Files and running code on a server: the runner's Quadlet unit
 * (deploy/jacarium-runner.container), the compose file (deploy/compose.files-run.yaml) and the examples in
 * docs/SELF_HOSTING.md.
 *
 *   static (always)
 *   - NO CONTAINER CONTROL: nothing in deploy/ and no example in the doc mounts a podman or docker socket, and
 *     the backend has no code that talks to one;
 *   - the runner: the container's root with exactly CAP_SETUID, CAP_SETGID, CAP_CHOWN and CAP_KILL after
 *     dropping all, no-new-privileges, a read-only root with a tmpfs /tmp, limits, Restart=always, a health
 *     check, never privileged, never the host's network or pid namespace; it mounts the Files volume and the
 *     socket's volume and NOT the app's data; its PATH leaves the app's Python environment out;
 *   - the app: the switch and the socket's volume, and NOT the Files volume;
 *   - what `deploy-to-host.sh --files-run on` installs (deploy/jacarium-server) is that unit line for line, with the
 *     deployed image; the console's side is the doc's drop-in; podman and sign-in only; the users' files go with
 *     `uninstall --purge` alone;
 *   - the Quadlet unit, the compose file and the doc's copies agree with each other and with what
 *     tests/server-files-container.test.mjs runs.
 *
 *   live, when the tooling is there (SKIP otherwise)
 *   - `quadlet -dryrun` accepts the runner's unit and generates the podman arguments above;
 *   - THE TWO CONTAINERS TOGETHER (podman and a local jacarium image; this tree's backend mounted over the
 *     image's): the app container with the switch and the runner container, as the unit starts them, sharing
 *     only the socket's volume. Over the app's own HTTPS: an account is made, the runner is reachable, its
 *     interpreters are listed (bash, sh, python3 - of the runner's PATH), a file is created and run, and it ran
 *     under the account's own uid in the runner; the app container has no /files and no engine socket; with
 *     the runner stopped the app says so and runs nothing. Then the same again as deploy-to-host.sh --files-run on
 *     starts them: the app under --userns=keep-id:uid=1001,gid=0 and started first, the runner after it.
 *
 * Hermetic: containers, volumes and names of its own (random suffix), no published port (requests are made
 * inside the app container), synthetic account and files; only what this test created is removed.
 *
 * Run: node tests/server-files-deploy.test.mjs
 */
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail ? ' | ' + String(detail).slice(0, 600) : ''}`); if (!ok) failed++; };
const read = (rel) => fs.readFileSync(path.join(REPO, rel), 'utf8');
const sh = (cmd, args, opts = {}) => spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, timeout: 120000, ...opts });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const unit = read('deploy/jacarium-runner.container');
const compose = read('deploy/compose.files-run.yaml');
const doc = read('docs/SELF_HOSTING.md');
const live = (text) => text.split('\n').filter((line) => !/^\s*#/.test(line)).join('\n');   // (without comments)
const fields = (text, name) => [...live(text).matchAll(new RegExp(`^${name}=(.*)$`, 'gm'))].map((m) => m[1].trim());
const CAPS = ['CAP_CHOWN', 'CAP_KILL', 'CAP_SETGID', 'CAP_SETUID'];

// --- no container control ----------------------------------------------------------------------------------------------
const ENGINE_SOCKET = /podman\.sock|docker\.sock|\/run\/podman|\/var\/run\/docker|\/run\/docker|\/run\/user\/\d+\/podman|CONTAINER_HOST|DOCKER_HOST/;
const deployFiles = fs.readdirSync(path.join(REPO, 'deploy')).filter((name) => fs.statSync(path.join(REPO, 'deploy', name)).isFile());
const mounting = deployFiles.filter((name) => ENGINE_SOCKET.test(live(read(`deploy/${name}`))));
check('nothing in deploy/ mounts or names a podman or docker socket', mounting.length === 0 && deployFiles.includes('jacarium-runner.container') && deployFiles.includes('compose.files-run.yaml') && deployFiles.includes('jacarium.kube.files-run.yaml'), mounting.join(', '));
const docBlocks = [...doc.matchAll(/```(\w+)\n([\s\S]*?)```/g)].map((m) => ({ lang: m[1], text: m[2] }));
check('no example in docs/SELF_HOSTING.md mounts one either', docBlocks.length > 5 && !docBlocks.some((b) => /(Volume=|-v |volumes:|hostPath)/.test(b.text) && ENGINE_SOCKET.test(b.text)));
const backendFiles = ['server_files.py', 'server_files_logic.py', 'runner_client.py', ...fs.readdirSync(path.join(REPO, 'backend', 'runner')).filter((n) => n.endsWith('.py')).map((n) => `runner/${n}`)];
const controlling = backendFiles.filter((name) => /\bpodman\b.*\b(run|exec|restart|stop|start)\b|docker\.sock|podman\.sock|import docker|systemctl['", ]+(--user['", ]+)?(restart|stop|start)/.test(read(`backend/${name}`).split('\n').filter((line) => !/^\s*#|StartupError|'hint'|"hint"|hint =/.test(line)).join('\n')));
check('the backend and the runner have no code that controls containers or units', controlling.length === 0, controlling.join(', '));

// --- the runner's unit ---------------------------------------------------------------------------------------------------
const caps = fields(unit, 'AddCapability').join(' ').split(/\s+/).filter(Boolean).sort();
check('runner unit: every capability dropped, then exactly CAP_SETUID, CAP_SETGID, CAP_CHOWN, CAP_KILL', fields(unit, 'DropCapability').join() === 'all' && JSON.stringify(caps) === JSON.stringify(CAPS), JSON.stringify(caps));
check('runner unit: the container\'s root, no new privileges, a read-only root, a tmpfs /tmp', fields(unit, 'User').join() === '0' && fields(unit, 'NoNewPrivileges').join() === 'true' && fields(unit, 'ReadOnly').join() === 'true' && fields(unit, 'Tmpfs').join() === '/tmp');
const podmanArgs = fields(unit, 'PodmanArgs').join(' ');
check('runner unit: limits on processes, memory and CPUs', /--pids-limit \d+/.test(podmanArgs) && /--memory \S+/.test(podmanArgs) && /--cpus \S+/.test(podmanArgs), podmanArgs);
check('runner unit: never privileged, never the host\'s namespaces, no device, no publish', !/--privileged|--pid[= ]host|--network[= ]host|--ipc[= ]host|--userns[= ]host|--device|--cap-add/.test(podmanArgs) && !/^(Privileged|PublishPort|AddDevice|PodmanArgs=.*--cap-add)/m.test(live(unit)) && !fields(unit, 'Network').some((v) => v === 'host'));
const volumes = fields(unit, 'Volume');
check('runner unit: it mounts the Files volume (:Z, its own) and the socket\'s volume (:z, shared) - and nothing else, not the app\'s data', volumes.length === 2 && volumes.some((v) => /^[\w%/.-]+:\/files:Z$/.test(v)) && volumes.some((v) => /^[\w-]+:\/run\/jacarium-runner:z$/.test(v)) && !volumes.some((v) => /\/data\b|jacarium-data/.test(v)), JSON.stringify(volumes));
check('runner unit: the supervisor is what runs, isolated from the environment (-I)', /--entrypoint \/usr\/bin\/python3\.14/.test(podmanArgs) && fields(unit, 'Exec').join() === '-I /app/backend/runner/supervisor.py');
check('runner unit: its PATH is the image\'s own programs, without the app\'s Python environment', fields(unit, 'Environment').includes('JACARIUM_RUN_PATH=/usr/local/bin:/usr/bin:/bin') && !fields(unit, 'Environment').some((v) => /app-root|JACARIUM_RUNNER_ISOLATION=shared|ALLOW_UNMOUNTED/.test(v)));
check('runner unit: systemd restarts it, podman knows its health, the image is pinned like the app\'s', /^Restart=always$/m.test(unit) && /supervisor\.py --health$/.test(fields(unit, 'HealthCmd').join()) && /^quay\.io\/zerodayz\/jacarium@sha256:<[^>]+>$/.test(fields(unit, 'Image').join()) && /^WantedBy=default\.target$/m.test(unit));
check('runner unit: no secret and no machine name in it', !/(KEY|TOKEN|PASSWORD|SECRET)[A-Z_]*=\S{8,}/.test(live(unit)) && !/\/Users\/|\/home\/[a-z]|\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}/.test(unit));

check('runner unit: no anonymous volume for the image\'s /data', /--image-volume ignore/.test(podmanArgs));

// --- what deploy-to-host.sh --files-run on installs (deploy/jacarium-server) -------------------------------------------------
const remoteHost = read('deploy/jacarium-server');
const shVar = (name) => (new RegExp(`^${name}="([^"]*)"$`, 'm').exec(remoteHost) || [])[1] || '';
const renderer = (/^render_runner\(\) \{[\s\S]*?^\}$/m.exec(remoteHost) || [''])[0];
const limitsFn = (/^runner_limits\(\) \{[\s\S]*?^\}$/m.exec(remoteHost) || [''])[0];
const [beforeElse, asService] = renderer.split(/^    else$/m);
const asQuadlet = (beforeElse || '').split("printf '%s' \"")[1] || '';   // (the unit's text)
const filled = (asQuadlet || '').replace(/\$\{limits:\+PodmanArgs=\$limits\n\}/, 'PodmanArgs=--pids-limit 512 --memory 1g --cpus 2\n')
  .replace(/\$RUNNER_CAPS/g, shVar('RUNNER_CAPS')).replace(/\$RUNNER_PATH/g, shVar('RUNNER_PATH')).replace(/\$RUNNER_HEALTH/g, shVar('RUNNER_HEALTH'))
  .replace(/\$\(runner_extra_quadlet\)/g, '').replace(/\$RUNNER_NAME/g, 'jacarium-runner')// (the files: the volume, unless `files storage` gave them a directory of their own - files_source)
  .replace(/\$\(files_source\)/g, remoteHost.includes('files_source() { if [ -n "${FILES_DIR:-}" ]; then echo "$FILES_DIR"; else echo "$FILES_VOLUME"; fi; }') ? 'jacarium-files' : '').replace(/\$SOCKET_VOLUME/g, 'jacarium-runner-socket');
const unitLines = live(unit).split('\n').map((l) => l.trim()).filter((l) => l && !/^Image=/.test(l));
const absent = unitLines.filter((l) => !filled.split('\n').includes(l));
check('the script writes the runner\'s unit as deploy/jacarium-runner.container has it, line for line (but the image: the deployed one, never pulled)', unitLines.length > 25 && absent.length === 0 && /^Image=\$image$/m.test(filled) && /^Pull=never$/m.test(filled), absent.join(' | '));
const extra = filled.split('\n').map((l) => l.trim()).filter((l) => /^[A-Za-z]+=/.test(l) && !unitLines.includes(l) && !/^(Image|Pull)=/.test(l));
check('...and adds nothing to it (no capability, no mount, no user namespace, no port)', extra.length === 0, extra.join(' | '));
check('...but, when the instance says so, Network=none and a uid base that is not the default', /\$\(runner_extra_quadlet\)HealthCmd=/.test(asQuadlet) && /runner_extra_quadlet\(\) \{\n\s+\[ "\$FILES_RUN_NETWORK" = off \] && printf 'Network=none\\n'\n\s+\[ -n "\$RUNNER_UID_BASE" \] && \[ "\$RUNNER_UID_BASE" != 20000 \] && printf 'Environment=JACARIUM_RUNNER_UID_BASE=%s\\n' "\$RUNNER_UID_BASE"\n\s+return 0\n\}/.test(remoteHost));
check('...the limits it leaves out are only those this account has no cgroup controller for, and it says so', ['pids) out="$out --pids-limit 512"', 'memory "*) out="$out --memory 1g"', 'cpu "*) out="$out --cpus 2"'].every((part) => limitsFn.includes(part.replace('pids) ', 'pids "*) '))) && (limitsFn.match(/warn "runner: no /g) || []).length === 3, limitsFn);
check('...without Quadlet the same container as a podman run service', ['--cap-drop=all$caps', '--security-opt no-new-privileges', '--read-only', '--tmpfs /tmp', '--image-volume ignore', '--pull=never', '--user 0:0', '-v $(files_source):/files:Z', '-v $SOCKET_VOLUME:/run/jacarium-runner:z', 'Restart=always']
  .every((part) => (asService || '').includes(part)) && !/--privileged|--userns|--pid[= ]host|--network[= ]host|-p /.test(asService || '') && /for c in \$RUNNER_CAPS; do caps="\$caps --cap-add=\$c"; done/.test(asService || ''));
check('...the console\'s side is the doc\'s drop-in (the switch, the socket\'s volume) - written and removed by the script',
  /Environment=JACARIUM_FILES_RUN=on\nVolume=\$SOCKET_VOLUME:\/run\/jacarium-runner:z"/.test(remoteHost) && /rm -f "\$FILES_RUN_DROPIN"/.test(remoteHost) && !/FILES_VOLUME:[^\n]*\n?[^\n]*CONSOLE_NAME" "Jacarium/.test(remoteHost)
  && !/Volume=\$FILES_VOLUME[^\n]*\n(?![\s\S]*render_runner)/.test(remoteHost.slice(remoteHost.indexOf('FILES_RUN_DROPIN='))));
// (behind a proxy the console is told its public URL - backend/extensions.py accepts live connections from it; the fake-engine
// runs are in tests/deploy-docker-runner.test.mjs and tests/jacarium-server-cli.test.mjs, a real target in tests/deploy-to-host.test.mjs)
const consoleSpec = (/define_container "\$CONSOLE_NAME" "Jacarium \(browser deployment with the central server\)"[^\n]*<<EOF\n([\s\S]*?)\nEOF\n/.exec(remoteHost) || [])[1] || '';
check('the console\'s definition carries JACARIUM_PUBLIC_URL when the deployment has a public URL, and no line for it otherwise', consoleSpec.split('\n').includes('${PUBLIC_URL_ENV:+Env=JACARIUM_PUBLIC_URL=$PUBLIC_URL_ENV}')
  && consoleSpec.split('\n').includes('${PUBLIC_URL:+Env=JACARIUM_BEHIND_PROXY=1}') && /PUBLIC_URL_ENV=""\n\s+if public_url_usable; then\n\s+PUBLIC_URL_ENV="\$PUBLIC_URL"/.test(remoteHost), consoleSpec);
check('...one definition for every engine: a Quadlet Environment=, a podman-run unit\'s -e, docker run\'s -e', /Env=\*\)\s+body="\$body\nEnvironment=\$\{line#Env=\}"/.test(remoteHost) && /Env=\*\)\s+args="\$args -e \$\{line#Env=\}"/.test(remoteHost)
  && /Env=\*\)\s+printf -- '-e\\n%s\\n' "\$\{line#Env=\}"/.test(remoteHost));
check('...only a plain URL goes there (nothing a shell or a unit file reads as more), and status and doctor say when a console was not told', /public_url_usable\(\) \{\n\s+case "\$\{PUBLIC_URL:-\}" in https:\/\/\?\*\|http:\/\/\?\*\) ;; \*\) return 1 ;; esac\n\s+case "\$PUBLIC_URL" in \*\[!A-Za-z0-9\.:\/_~\\\[\\\]-\]\*\) return 1 ;; esac/.test(remoteHost)
  && (remoteHost.match(/gap="\$\(public_url_gap\)"/g) || []).length === 3);
check('...only with sign-in (podman or Docker); the users\' files are removed by `uninstall --purge` alone', !/\[ "\$ENGINE" = podman \] \|\| die "Files and running code/.test(remoteHost) && /\[ "\$AUTH_MODE" = accounts \] \|\| die "Files and running code/.test(remoteHost)
  && (remoteHost.match(/volume rm "\$FILES_VOLUME"/g) || []).length === 2 && /if \[ "\$PURGE" = "--purge" \]; then\n\s+"\$E" volume rm "\$FILES_VOLUME"/.test(remoteHost)
  // (the second one is an adopted installation's `uninstall --purge`)
  && /if \[ -n "\$\{OPT\[purge\]:-\}" \]; then\n\s+"\$E" volume rm "\$FILES_VOLUME"/.test(remoteHost));
check('...and the script never mounts an engine socket or the console\'s data into the runner', !ENGINE_SOCKET.test(live(remoteHost)) && !/CONSOLE_DATA/.test(renderer));

// --- the compose file ----------------------------------------------------------------------------------------------------
const service = (name) => { const m = new RegExp(`^  ${name}:\\n([\\s\\S]*?)(?=^  \\S|^\\S)`, 'm').exec(live(compose)); return m ? m[1] : ''; };
const app = service('jacarium');
const runner = service('jacarium-runner');
check('compose: two services', app.length > 0 && runner.length > 0);
check('compose runner: the same hardening as the unit', /user: "0:0"/.test(runner) && /cap_drop: \[ALL\]/.test(runner) && /cap_add: \[SETUID, SETGID, CHOWN, KILL\]/.test(runner) && /security_opt: \["no-new-privileges"\]/.test(runner) && /read_only: true/.test(runner) && /tmpfs: \[\/tmp, "\/data:ro,size=64k"\]/.test(runner) && /pids_limit: \d+/.test(runner) && /mem_limit: \S+/.test(runner) && /cpus: \S+/.test(runner) && /restart: always/.test(runner) && !/privileged|network_mode: host|pid: host|ports:/.test(runner), runner);
check('compose runner: the Files volume and the socket\'s volume, not the app\'s data', /- jacarium-files:\/files:Z/.test(runner) && /- jacarium-runner-socket:\/run\/jacarium-runner:z/.test(runner) && !/- [^\n]*:\/data|jacarium-data/.test(runner) && /JACARIUM_RUN_PATH: \/usr\/local\/bin:\/usr\/bin:\/bin/.test(runner) && /supervisor\.py", "--health"/.test(runner));
check('compose app: the switch and the socket\'s volume - and NOT the Files volume, no capability, no engine socket', /JACARIUM_FILES_RUN: "on"/.test(app) && /- jacarium-runner-socket:\/run\/jacarium-runner:z/.test(app) && /- jacarium-data:\/data/.test(app) && !/\/files|cap_add|privileged|user:/.test(app), app);

// --- the doc -------------------------------------------------------------------------------------------------------------
const section = (/^### Files and running code\n([\s\S]*?)(?=^### |^## )/m.exec(doc) || [])[1] || '';
check('docs/SELF_HOSTING.md has the section', section.length > 2000);
check('...which names the switch, both volumes, the unit file and how to restart the runner', /JACARIUM_FILES_RUN=on/.test(section) && /jacarium-runner-socket:\/run\/jacarium-runner:z/.test(section) && /jacarium-files:\/files:Z/.test(section) && /deploy\/jacarium-runner\.container/.test(section) && /systemctl --user restart jacarium-runner/.test(section));
check('...says what users can and cannot reach, and never calls it sandboxed or safe', /their own folder/i.test(section) && /network/.test(section) && /not .*the app's data|never .*the app's data|no access to the app's data/i.test(section) && !/\bsandbox(ed)?\b(?! is not)|\bis safe\b|\bsafely\b/i.test(section.replace(/not a sandbox|never call[^.]*\./gi, '')));
check('...and that the app container never gets the engine\'s socket', /podman or docker socket/.test(section));
check('...the deploy script\'s option, what off and uninstall keep, and the tags of the instance', /--files-run on/.test(section) && /keeps the users' files/.test(section) && /uninstall --purge/.test(section) && /previous-<instance>/.test(doc));
check('...and how long things live: nothing ends with the browser; the three settings with their defaults', /Closing the browser ends nothing/.test(section) && /JACARIUM_RUN_TIMEOUT/.test(section) && /JACARIUM_RUN_TERMINAL_IDLE/.test(section) && /JACARIUM_RUNNER_IDLE/.test(section) && /JACARIUM_RUN_DISCONNECT_GRACE/.test(section)
  && /'terminalIdleSeconds': env_int\('JACARIUM_RUN_TERMINAL_IDLE', 3600,/.test(read('backend/runner/supervisor.py')) && /1 hour/.test(section));
check('...that signing out of the last browser stops the account\'s programs and terminals, and "everywhere else" and disabling always do', /Signing out ends them/.test(section) && /no other browser is signed in/.test(section) && /Sign out everywhere\s+else[^.]*always stops them/.test(section) && /Disabling an\s+account/.test(section) && /at sign-out/.test(section));
check('...that whose a document is, is decided by the server', /the server's\s+decision, not the page's/.test(section));

// --- live: quadlet -dryrun -----------------------------------------------------------------------------------------------
const podman = sh('podman', ['--version']).status === 0;
if (!podman) console.log('SKIP: podman is not installed - the quadlet dry run and the two containers are skipped');
else {
  const local = ['/usr/libexec/podman/quadlet', '/usr/lib/podman/quadlet', '/usr/lib/systemd/user-generators/podman-user-generator'].find((p) => fs.existsSync(p));
  let dry = null;
  if (local) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jacarium-quadlet-'));
    fs.writeFileSync(path.join(dir, 'jacarium-runner.container'), unit);
    dry = sh(local, ['-dryrun', '-user'], { env: { ...process.env, QUADLET_UNIT_DIRS: dir } });
    fs.rmSync(dir, { recursive: true, force: true });
  } else if (sh('podman', ['machine', 'ssh', 'test -x /usr/libexec/podman/quadlet']).status === 0) {
    const dir = `/tmp/jacarium-quadlet-runner-${process.pid}`;
    dry = sh('podman', ['machine', 'ssh', `mkdir -p ${dir} && cat > ${dir}/jacarium-runner.container && QUADLET_UNIT_DIRS=${dir} /usr/libexec/podman/quadlet -dryrun -user; s=$?; rm -rf ${dir}; exit $s`], { input: unit });
  }
  // the app's side as the doc gives it: the doc's jacarium.container with the drop-in beside it
  const appUnit = (docBlocks.find((b) => b.lang === 'ini' && /\[Container\]/.test(b.text) && /@sha256:/.test(b.text)) || {}).text || '';
  const dropIn = (docBlocks.find((b) => b.lang === 'ini' && /jacarium\.container\.d\/files-run\.conf/.test(b.text)) || {}).text || '';
  check('the doc gives the app\'s two lines as a drop-in: the switch and the socket\'s volume, nothing else', fields(dropIn, 'Environment').join() === 'JACARIUM_FILES_RUN=on' && fields(dropIn, 'Volume').join() === 'jacarium-runner-socket:/run/jacarium-runner:z' && live(dropIn).trim().split('\n').length === 3, dropIn);
  let dryApp = null;
  if (local) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jacarium-quadlet-'));
    fs.mkdirSync(path.join(dir, 'jacarium.container.d'));
    fs.writeFileSync(path.join(dir, 'jacarium.container'), appUnit);
    fs.writeFileSync(path.join(dir, 'jacarium.container.d', 'files-run.conf'), dropIn);
    dryApp = sh(local, ['-dryrun', '-user'], { env: { ...process.env, QUADLET_UNIT_DIRS: dir } });
    fs.rmSync(dir, { recursive: true, force: true });
  } else if (dry) {
    const dir = `/tmp/jacarium-quadlet-app-${process.pid}`;
    const b64 = (text) => Buffer.from(text).toString('base64');
    dryApp = sh('podman', ['machine', 'ssh', `mkdir -p ${dir}/jacarium.container.d && echo ${b64(appUnit)} | base64 -d > ${dir}/jacarium.container && echo ${b64(dropIn)} | base64 -d > ${dir}/jacarium.container.d/files-run.conf && QUADLET_UNIT_DIRS=${dir} /usr/libexec/podman/quadlet -dryrun -user; s=$?; rm -rf ${dir}; exit $s`]);
  }
  if (dryApp) check('quadlet -dryrun: the app\'s unit with the drop-in gets the switch and the socket\'s volume, and still no Files volume', dryApp.status === 0 && /--env JACARIUM_FILES_RUN=on/.test(dryApp.stdout) && /-v jacarium-runner-socket:\/run\/jacarium-runner:z/.test(dryApp.stdout) && !/:\/files/.test(dryApp.stdout) && !ENGINE_SOCKET.test(dryApp.stdout), (dryApp.stderr || dryApp.stdout).slice(-900));
  if (!dry) console.log('SKIP: no quadlet binary here or in the podman machine - the dry run is skipped');
  else {
    const out = dry.stdout;
    check('quadlet -dryrun accepts the runner\'s unit and generates jacarium-runner.service', dry.status === 0 && /jacarium-runner\.service/.test(out), (dry.stderr || out).slice(-600));
    check('...with the capabilities, no-new-privileges, the read-only root, the tmpfs, the user, the volumes and the health check', /--cap-drop[= ]all/i.test(out) && CAPS.every((c) => new RegExp(`--cap-add[= ]${c}`, 'i').test(out)) && /--security-opt[= ]no-new-privileges/.test(out) && /--read-only/.test(out) && /--tmpfs \/tmp/.test(out) && /--user 0/.test(out) && /-v jacarium-files:\/files:Z/.test(out) && /-v jacarium-runner-socket:\/run\/jacarium-runner:z/.test(out) && /--health-cmd/.test(out) && /--entrypoint \/usr\/bin\/python3\.14/.test(out) && /--pids-limit 512/.test(out), out.slice(-1500));
    check('...and no other capability, no privilege, no engine socket in the generated command', (out.match(/--cap-add/g) || []).length === 4 && !/--privileged/.test(out) && !ENGINE_SOCKET.test(out));
  }
}

// --- live: the two containers together -----------------------------------------------------------------------------------
const IMAGE = process.env.JACARIUM_TEST_IMAGE || 'localhost/jacarium:latest';
if (podman && sh('podman', ['image', 'exists', IMAGE]).status !== 0) console.log(`SKIP: the image ${IMAGE} is not there (build it with deploy/deploy-podman.sh, or set JACARIUM_TEST_IMAGE) - the two containers are skipped`);
else if (podman) {
  // twice: as the doc's examples start the two containers, and as deploy-to-host.sh starts them - the console under
  // UserNS=keep-id:uid=1001,gid=0 (its uid 1001 is the account that runs podman, which is the runner's root), started
  // BEFORE the runner
  const modes = [
    { prefix: '', app: [], appFirst: false },
    { prefix: 'as deploy-to-host.sh starts them (the app under --userns=keep-id:uid=1001,gid=0, first): ', app: ['--userns=keep-id:uid=1001,gid=0'], appFirst: true },
  ];
  const together = async (mode) => {
    const ID = `jacarium-sfd-test-${crypto.randomBytes(4).toString('hex')}`;
    const APP = `${ID}-app`, RUNNER = `${ID}-runner`, FILES = `${ID}-files`, SOCK = `${ID}-sock`, DATA = `${ID}-data`;
    const chk = (name, ...rest) => check(mode.prefix + name, ...rest);
    const pod = (args, opts = {}) => sh('podman', args, opts);
    const cleanup = () => {
      for (const name of [APP, RUNNER]) pod(['rm', '--force', '--time', '2', name]);
      for (const name of [FILES, SOCK, DATA]) pod(['volume', 'rm', '--force', name]);
    };
    // the unit's own arguments, from the unit (so the test runs what the file says)
    const runnerArgs = ['run', '--detach', '--name', RUNNER, '--user', '0:0', '--cap-drop=all', ...caps.map((c) => `--cap-add=${c}`), '--security-opt', 'no-new-privileges', '--read-only', '--tmpfs', '/tmp',
      ...podmanArgs.replace(/--entrypoint \S+/, '').trim().split(/\s+/), ...fields(unit, 'Environment').flatMap((e) => ['-e', e]),
      '-v', `${FILES}:/files:Z`, '-v', `${SOCK}:/run/jacarium-runner:z`, '-v', `${path.join(REPO, 'backend', 'runner')}:/app/backend/runner:ro`,
      '--entrypoint', '/usr/bin/python3.14', IMAGE, '-I', '/app/backend/runner/supervisor.py'];
    const appArgs = (extra = []) => ['run', '--detach', '--name', APP, '-e', 'JACARIUM_AUTH_MODE=accounts', ...extra, '-v', `${DATA}:/data`, '-v', `${SOCK}:/run/jacarium-runner:z`, '-v', `${path.join(REPO, 'backend')}:/app/backend:ro`, IMAGE];
    const curl = (method, url, body) => {
      const args = ['exec', APP, 'curl', '-sk', '-m', '60', '-c', '/tmp/jar', '-b', '/tmp/jar', '-X', method, '-H', 'X-Requested-With: Jacarium', '-H', 'Origin: https://127.0.0.1:8443', '-w', '\n%{http_code}'];
      if (body !== undefined) args.push('-H', 'Content-Type: application/json', '--data-binary', JSON.stringify(body));
      const r = pod([...args, `https://127.0.0.1:8443${url}`]);
      const at = r.stdout.lastIndexOf('\n');
      let json = null;
      try { json = JSON.parse(r.stdout.slice(0, at)); } catch { /* not JSON */ }
      return { status: Number(r.stdout.slice(at + 1)), json, text: r.stdout.slice(0, at) };
    };
    const call = (channel, ...args) => curl('POST', '/api/server-files/call', { channel, args }).json || {};
    const healthy = async (seconds) => { for (let i = 0; i < seconds; i++) { if (pod(['exec', APP, 'curl', '-fsk', '-m', '5', 'https://127.0.0.1:8443/health']).status === 0) return true; await sleep(1000); } return false; };
    try {
      let r;
      if (!mode.appFirst) {
        r = pod(runnerArgs);
        chk('the runner container starts as its unit says', r.status === 0, r.stderr);
      }
      r = pod(appArgs(['-e', 'JACARIUM_FILES_RUN=on', ...mode.app]), { timeout: 180000 });
      chk('the app container starts with the switch and the socket\'s volume', r.status === 0 && await healthy(120), r.stderr || pod(['logs', '--tail', '30', APP]).stderr);
      if (mode.appFirst) {
        // (the order of a first `--files-run on`: the console is restarted with the socket's volume, then the runner starts)
        r = pod(runnerArgs);
        chk('the runner container starts after it, on the volume the app container made', r.status === 0, r.stderr);
        chk('...the app runs as uid 1001 mapped to the account that runs podman - the runner\'s root', pod(['exec', APP, 'id', '-u']).stdout.trim() === '1001' && /^\s*1001\s+0\s+1$/m.test(pod(['exec', APP, 'cat', '/proc/self/uid_map']).stdout), pod(['exec', APP, 'cat', '/proc/self/uid_map']).stdout);
      }
      const setupCode = pod(['exec', APP, 'cat', '/data/setup-code']).stdout.trim();
      const made = curl('POST', '/api/auth/setup', { setupCode, username: 'alice', password: 'alices password', displayName: 'Alice Example' });
      chk('a synthetic account is made over the app\'s own HTTPS', made.status === 201, `${made.status} ${made.text.slice(0, 200)}`);
      let status = {};
      for (let i = 0; i < 40; i++) { status = curl('GET', '/api/server-files/status').json || {}; if (status.runner && status.runner.reachable) break; await sleep(1000); }
      chk('the app reaches the runner over the shared socket (it could read the secret and connect)', status.enabled === true && status.runner && status.runner.reachable === true && status.runner.isolation === 'uid', JSON.stringify(status).slice(0, 500));
      const run = call('run.status');
      const found = ((run.state || run).detected || []).map((d) => d.path);
      chk('the interpreters listed are the runner\'s own: bash, sh and python3 of its PATH - nothing of the app\'s environment', ['/usr/bin/bash', '/usr/bin/sh'].every((p) => found.includes(p)) && found.some((p) => /^\/usr\/bin\/python3/.test(p)) && !found.some((p) => /app-root|venv/.test(p)), JSON.stringify(found));
      const created = call('fs.createFile', '', 'who.sh', 'id -u > uid.txt\npwd > where.txt\n');
      chk('a file is created in the account\'s folder', created.ok === true, JSON.stringify(created));
      const refused = call('run.start', 'who.sh', {});
      chk('running it asks the folder\'s question first', refused.ok === false && refused.code === 'trust-required', JSON.stringify(refused));
      const started = call('run.start', 'who.sh', { trustFolder: true });
      chk('...and runs it once allowed', started.ok === true, JSON.stringify(started));
      let uid = '';
      for (let i = 0; i < 40 && !uid; i++) { await sleep(500); const got = call('fs.read', 'uid.txt'); if (got.ok) uid = String((got.file || got).content || '').trim(); }
      const where = String(((call('fs.read', 'where.txt')).file || {}).content || '').trim();
      const me = (curl('GET', '/api/auth/me').json || {});
      const account = (me.user || me).id;
      chk('it ran in the RUNNER, under a uid of the account\'s own (20000 and up), in the account\'s folder', Number(uid) >= 20000 && where === `/files/${account}`, `${uid} ${where} ${account}`);
      const owner = pod(['exec', RUNNER, 'stat', '-c', '%u %a', `/files/${account}`]).stdout.trim();
      chk('the folder belongs to that uid alone (0700)', owner === `${uid} 700`, owner);
      const inApp = pod(['exec', APP, 'sh', '-c', 'ls /files 2>&1; ls /run/podman /var/run/docker.sock /run/user 2>&1; id -u; cat /proc/self/status | grep CapEff']).stdout;
      chk('the app container has no /files, no engine socket, and is not root', /\/files.*No such file/.test(inApp) && !/podman\.sock|docker\.sock$/m.test(inApp) && /^1001$/m.test(inApp), inApp);
      const sock = pod(['exec', APP, 'sh', '-c', 'ls /run/jacarium-runner']).stdout.trim().split(/\s+/).sort().join(' ');
      chk('what the two containers share is the socket and the secret, nothing else', sock === 'runner.sock secret', sock);
      // the runner gone
      pod(['stop', '--time', '5', RUNNER]);
      await sleep(1500);
      const gone = call('run.start', 'who.sh', {});
      const goneStatus = curl('GET', '/api/server-files/status').json || {};
      chk('the runner stopped: the app says it is unavailable and runs nothing itself', gone.ok === false && gone.code === 'runner-unavailable' && goneStatus.runner && goneStatus.runner.reachable === false, JSON.stringify(gone));
      if (mode.appFirst) return;
      // off by default: the same app container without the switch
      pod(['rm', '--force', '--time', '5', APP]);
      r = pod(appArgs(), { timeout: 180000 });
      chk('the app container starts without the switch', r.status === 0 && await healthy(120), r.stderr);
      const signedIn = curl('POST', '/api/auth/login', { username: 'alice', password: 'alices password' });
      const off = curl('POST', '/api/server-files/call', { channel: 'fs.state', args: [] });
      const offCaps = (curl('GET', '/api/capabilities').json || {}).capabilities || {};
      chk('without the switch the endpoints are not there for a signed-in user (404) and the server says the feature is off, socket volume or not', signedIn.status === 200 && off.status === 404 && offCaps.serverFiles && offCaps.serverFiles.enabled === false, `${signedIn.status} ${off.status} ${JSON.stringify(offCaps.serverFiles)}`);
    } catch (error) {
      chk('the two containers could be tested', false, error.stack || String(error));
    } finally {
      cleanup();
    }
  };
  for (const mode of modes) await together(mode);
}

console.log(failed ? `${failed} check(s) FAILED` : 'All checks passed');
process.exit(failed ? 1 : 0);
