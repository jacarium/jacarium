#!/usr/bin/env node
/**
 * Files and running code as a pod file for `podman kube play`: deploy/jacarium.kube.files-run.yaml, the same
 * pair as deploy/compose.files-run.yaml and deploy/jacarium-runner.container (tests/server-files-deploy.test.mjs
 * checks those two), and what docs/SELF_HOSTING.md and deploy/README.md say about it.
 *
 *   static (always) - the file is parsed, and:
 *   - TWO PODS, one container each: the app and the runner never share a network namespace (the app's backend
 *     and central server listen on its loopback and trust that only Caddy reaches them);
 *   - the runner: the supervisor as its command, the container's root with every capability dropped and exactly
 *     SETUID, SETGID, CHOWN and KILL added, no privilege escalation, a read-only root, /tmp in memory, limits on
 *     memory and CPUs, a health check, NO runAsNonRoot (it must be root), never privileged, never a namespace of
 *     the host; it mounts the Files volume and the socket's volume, and at /data an empty volume in memory -
 *     never the app's data; none of the app's environment;
 *   - the app: the switch, sign-in, the socket's volume and its data - NOT the Files volume; the image's user,
 *     runAsNonRoot, every capability dropped;
 *   - the same image in both, pinned by digest; the one volume both mount is the socket's; no engine socket, no
 *     secret, no machine name anywhere; the rootful warning with JACARIUM_RUNNER_UID_BASE is at the top;
 *   - it agrees with the compose file and the Quadlet unit (capabilities, limits, PATH, health check, entrypoint);
 *   - the doc's part and deploy/README.md: the commands, both pods' digest, the backup, the cosign line as
 *     "Pinning a release" has it, links that lead somewhere.
 *
 *   live, when podman and a local jacarium image are there (SKIP otherwise) - the file played as it is (scratch
 *   names, no published port, the local image in place of the digest): both pods start and turn healthy; the app
 *   reaches the runner and a file written through the app lands in the Files volume under the account's own
 *   uid (which the runner's root cannot read); the app container has no /files; the runner has an empty /data, a read-only root, exactly the four
 *   capabilities and nothing of the app on its loopback (8080, 3000, 8443 refused); then everything is taken down.
 *
 * Hermetic: pods and volumes of its own (random suffix), synthetic account and file; only what it made is removed.
 *
 * Run: node tests/kube-play-files-run.test.mjs
 */
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as yaml from 'js-yaml';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail ? ' | ' + String(detail).slice(0, 700) : ''}`); if (!ok) failed++; };
const read = (rel) => fs.readFileSync(path.join(REPO, rel), 'utf8');
const sh = (cmd, args, opts = {}) => spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, timeout: 180000, ...opts });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const live = (text) => text.split('\n').filter((line) => !/^\s*#/.test(line)).join('\n');   // (without comments)

const FILE = 'deploy/jacarium.kube.files-run.yaml';
const text = read(FILE);
const docs = yaml.loadAll(text).filter(Boolean);
const pods = docs.filter((d) => d.kind === 'Pod');
const claims = docs.filter((d) => d.kind === 'PersistentVolumeClaim').map((d) => d.metadata.name).sort();
const containersOf = (pod) => [...(pod.spec.containers || []), ...(pod.spec.initContainers || [])];
const isRunner = (pod) => containersOf(pod).some((c) => /supervisor\.py/.test([...(c.command || []), ...(c.args || [])].join(' ')));
const runnerPod = pods.find(isRunner) || { metadata: {}, spec: { containers: [{}] } };
const appPod = pods.find((p) => !isRunner(p)) || { metadata: {}, spec: { containers: [{}] } };
const runner = containersOf(runnerPod)[0];
const app = containersOf(appPod)[0];
const envOf = (c) => Object.fromEntries((c.env || []).map((e) => [e.name, e.value]));
// what a container mounts: path -> the pod's volume behind it
const mountsOf = (pod, c) => Object.fromEntries((c.volumeMounts || []).map((m) => [m.mountPath, { ...(pod.spec.volumes || []).find((v) => v.name === m.name), readOnly: !!m.readOnly }]));
const sourceOf = (v) => (v && v.persistentVolumeClaim ? `claim:${v.persistentVolumeClaim.claimName}` : v && v.hostPath ? `host:${v.hostPath.path}` : v && v.emptyDir ? 'empty' : 'none');
const rm = mountsOf(runnerPod, runner);
const am = mountsOf(appPod, app);

// --- two pods ------------------------------------------------------------------------------------------------------------
check('the file is the three claims (data, files, the socket) and TWO pods with one container each - not two containers in one pod', pods.length === 2 && pods.every((p) => containersOf(p).length === 1) && isRunner(runnerPod) && !isRunner(appPod)
  && JSON.stringify(claims) === JSON.stringify(['jacarium-data', 'jacarium-files', 'jacarium-runner-socket']) && docs.length === 5, `${docs.map((d) => d.kind).join()} ${claims}`);
check('...and it says why: one pod is one loopback, and the app\'s backend and central server trust theirs', /TWO PODS, not two containers in one pod/.test(text) && /127\.0\.0\.1:8080/.test(text) && /127\.0\.0\.1:3000/.test(text)
  && /--bind "127\.0\.0\.1:\$\{BACKEND_PORT\}"/.test(read('deploy/entrypoint.sh')) && /HOST=127\.0\.0\.1/.test(read('deploy/entrypoint.sh')));
check('neither pod uses a namespace of the host, and no container is privileged', pods.every((p) => !p.spec.hostNetwork && !p.spec.hostPID && !p.spec.hostIPC && !p.spec.shareProcessNamespace && containersOf(p).every((c) => !(c.securityContext || {}).privileged)));

// --- the runner ----------------------------------------------------------------------------------------------------------
const rs = runner.securityContext || {};
check('runner: the supervisor is what runs, isolated from the environment (-I)', JSON.stringify(runner.command) === '["/usr/bin/python3.14"]' && JSON.stringify(runner.args) === '["-I","/app/backend/runner/supervisor.py"]');
check('runner: the container\'s root, every capability dropped, then exactly SETUID, SETGID, CHOWN, KILL', rs.runAsUser === 0 && rs.runAsGroup === 0 && JSON.stringify(rs.capabilities.drop) === '["ALL"]' && JSON.stringify([...rs.capabilities.add].sort()) === '["CHOWN","KILL","SETGID","SETUID"]', JSON.stringify(rs));
check('runner: no privilege escalation, a read-only root, /tmp in memory', rs.allowPrivilegeEscalation === false && rs.readOnlyRootFilesystem === true && sourceOf(rm['/tmp']) === 'empty' && rm['/tmp'].emptyDir.medium === 'Memory');
check('runner: NO runAsNonRoot - not on the container, not on its pod (it must start as root) - and the file says what holds it instead', rs.runAsNonRoot === undefined && (runnerPod.spec.securityContext || {}).runAsNonRoot === undefined && (runnerPod.spec.securityContext || {}).runAsUser === undefined
  && /NO runAsNonRoot here/.test(text) && /exactly these four added, no new privileges, a read-only root/.test(text));
check('runner: limits on memory and CPUs for all users together, and the missing limit on processes is said', runner.resources.limits.memory === '1Gi' && String(runner.resources.limits.cpu) === '2' && /a limit on processes \(--pids-limit 512\): there is no field or annotation for it/.test(text));
check('runner: it mounts the Files volume and the socket\'s volume - and exactly those two beside /tmp and the empty /data', JSON.stringify(Object.keys(rm).sort()) === JSON.stringify(['/data', '/files', '/run/jacarium-runner', '/tmp']) && sourceOf(rm['/files']) === 'claim:jacarium-files' && sourceOf(rm['/run/jacarium-runner']) === 'claim:jacarium-runner-socket', JSON.stringify(rm));
check('runner: NO APP DATA - /data is an empty volume in memory (the image declares one there), never the app\'s claim or a folder of the host', sourceOf(rm['/data']) === 'empty' && rm['/data'].emptyDir.medium === 'Memory' && rm['/data'].readOnly === true
  && !(runnerPod.spec.volumes || []).some((v) => sourceOf(v) === 'claim:jacarium-data' || v.hostPath) && /^VOLUME \["\/data"\]/m.test(read('deploy/Containerfile')));
const renv = envOf(runner);
check('runner: its PATH is the image\'s own programs; nothing of the app\'s environment, no shared isolation, no unmounted files', renv.JACARIUM_RUN_PATH === '/usr/local/bin:/usr/bin:/bin' && Object.keys(renv).every((k) => /^JACARIUM_RUN(NER)?_/.test(k)) && !/app-root/.test(JSON.stringify(renv))
  && !('JACARIUM_RUNNER_ISOLATION' in renv) && !('JACARIUM_RUNNER_ALLOW_UNMOUNTED' in renv), JSON.stringify(renv));
check('runner: a health check (the supervisor\'s own), hostname jacarium-runner, no port', /supervisor\.py --health$/.test(runner.livenessProbe.exec.command.join(' ')) && runnerPod.spec.hostname === 'jacarium-runner' && !runner.ports);

// --- the app -------------------------------------------------------------------------------------------------------------
const aenv = envOf(app);
const as = { ...(appPod.spec.securityContext || {}), ...(app.securityContext || {}) };
check('app: the switch, sign-in, the socket\'s volume and its data - and NOT the Files volume', aenv.JACARIUM_FILES_RUN === 'on' && aenv.JACARIUM_AUTH_MODE === 'accounts' && JSON.stringify(Object.keys(am).sort()) === JSON.stringify(['/data', '/run/jacarium-runner'])
  && sourceOf(am['/data']) === 'claim:jacarium-data' && sourceOf(am['/run/jacarium-runner']) === 'claim:jacarium-runner-socket' && !(appPod.spec.volumes || []).some((v) => /files/.test(sourceOf(v))), JSON.stringify(am));
check('app: the image\'s user, runAsNonRoot, every capability dropped and none added, no privilege escalation', String(as.runAsUser) === (/^USER (\d+)/m.exec(read('deploy/Containerfile')) || [])[1] && as.runAsNonRoot === true && as.allowPrivilegeEscalation === false
  && JSON.stringify(as.capabilities.drop) === '["ALL"]' && !as.capabilities.add, JSON.stringify(as));
check('app: published on loopback, port 8443, hostname jacarium, the image\'s health check as its probe', app.ports.length === 1 && app.ports[0].hostIP === '127.0.0.1' && app.ports[0].containerPort === 8443 && appPod.spec.hostname === 'jacarium' && /central\/api\/health/.test(app.livenessProbe.exec.command.join(' ')));

// --- both ----------------------------------------------------------------------------------------------------------------
const shared = Object.values(am).map(sourceOf).filter((s) => s !== 'empty' && Object.values(rm).map(sourceOf).includes(s));
check('the ONE thing both pods mount is the socket\'s volume, at /run/jacarium-runner in both', JSON.stringify(shared) === '["claim:jacarium-runner-socket"]', JSON.stringify(shared));
check('the same image in both, pinned by digest', app.image === runner.image && /^quay\.io\/zerodayz\/jacarium@sha256:<[^>]+>$/.test(app.image), `${app.image} ${runner.image}`);
const ENGINE_SOCKET = /podman\.sock|docker\.sock|\/run\/podman|\/var\/run\/docker|\/run\/docker|\/run\/user\/\d+\/podman|CONTAINER_HOST|DOCKER_HOST/;
check('no podman or docker socket anywhere in it, no secret, no machine name, documentation addresses only', !ENGINE_SOCKET.test(text) && !/(KEY|TOKEN|PASSWORD|SECRET)[A-Z_]*[=:] ?\S{8,}/.test(live(text)) && !/\/Users\/|\/home\/[a-z]/.test(text)
  && (text.match(/\b\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}\b/g) || []).every((ip) => /^(127\.0\.0\.1|192\.0\.2\.\d+)$/.test(ip)));
const top = text.slice(0, text.indexOf('apiVersion:'));
check('the rootful warning is at the top: the host\'s root, the host\'s uids 20000 and up, JACARIUM_RUNNER_UID_BASE before the first start only', /ROOTFUL podman[^\n]*:\s*THE HOST'S ROOT/.test(top.replace(/\n# /g, ' ')) && /HOST's uids 20000 and up/.test(top) && /JACARIUM_RUNNER_UID_BASE/.test(top) && /BEFORE THE FIRST START and never afterwards/.test(top)
  && /# - name: JACARIUM_RUNNER_UID_BASE/.test(text));
check('a folder of the host for the files is offered, commented, with whose it must be and its SELinux label', /#\s+hostPath:\n\s*#\s+path: \/srv\/jacarium-files/.test(text) && /#\s+bind-mount-options: \/srv\/jacarium-files:Z/.test(text) && /root's own, uid 0, under rootful podman/.test(text));

// --- it agrees with the compose file and the unit ------------------------------------------------------------------------
const compose = read('deploy/compose.files-run.yaml');
const unit = read('deploy/jacarium-runner.container');
const unitCaps = ((/^AddCapability=(.*)$/m.exec(unit) || [])[1] || '').split(/\s+/).map((c) => c.replace(/^CAP_/, '')).sort();
check('the capabilities are the unit\'s and the compose file\'s', JSON.stringify(unitCaps) === JSON.stringify([...rs.capabilities.add].sort()) && /cap_add: \[SETUID, SETGID, CHOWN, KILL\]/.test(compose));
check('...the limits too (1 GiB, 2 CPUs), the PATH, the entrypoint and the health check', /--memory 1g --cpus 2/.test(unit) && /mem_limit: 1g/.test(compose) && unit.includes(`Environment=JACARIUM_RUN_PATH=${renv.JACARIUM_RUN_PATH}`)
  && unit.includes(`Exec=${runner.args.join(' ')}`) && unit.includes(`HealthCmd=${runner.livenessProbe.exec.command.join(' ')}`) && compose.includes(JSON.stringify([...runner.command, ...runner.args]).replace(/,/g, ', ')));
check('...and the app\'s part is the doc\'s pod file plus the switch and the socket', (() => {
  const doc = read('docs/SELF_HOSTING.md');
  const block = ([...doc.matchAll(/```yaml\n([\s\S]*?)```/g)].map((m) => m[1]).find((b) => /kind: Pod/.test(b)) || '');
  const docPod = yaml.loadAll(block).find((d) => d && d.kind === 'Pod');
  if (!docPod) return false;
  const theirs = docPod.spec.containers[0];
  const mine = JSON.parse(JSON.stringify(app));
  mine.env = mine.env.filter((e) => e.name !== 'JACARIUM_FILES_RUN');
  mine.volumeMounts = mine.volumeMounts.filter((m) => m.mountPath !== '/run/jacarium-runner');
  return JSON.stringify(mine) === JSON.stringify(theirs) && JSON.stringify(docPod.spec.securityContext) === JSON.stringify(appPod.spec.securityContext);
})());

// --- the doc and deploy/README.md ----------------------------------------------------------------------------------------
const doc = read('docs/SELF_HOSTING.md');
const part = (/\*\*With Files and running code\.\*\*([\s\S]*?)(?=\n\*\*Backups\.\*\*)/.exec(doc) || [])[1] || '';
check('docs/SELF_HOSTING.md has "With Files and running code" after the pod file, pointing at the file', part.length > 800 && part.includes(FILE) && doc.indexOf('**With Files and running code.**') > doc.indexOf('# jacarium.yaml'));
check('...start, update (the digest in BOTH pods, --replace), stop, back up', /podman kube play jacarium\.kube\.files-run\.yaml/.test(part) && /podman kube play --replace jacarium\.kube\.files-run\.yaml/.test(part) && /in both pods/i.test(part) && /podman kube down jacarium\.kube\.files-run\.yaml/.test(part)
  && /podman volume export jacarium-data/.test(part) && /podman volume export jacarium-files/.test(part));
check('...turning it on for a pod that exists already, how to check it, and whose root the runner\'s root is', /already (runs|run)/.test(part) && /JACARIUM_FILES_RUN/.test(part) && /podman ps/.test(part) && /healthy/.test(part) && /the host's root/.test(part) && /JACARIUM_RUNNER_UID_BASE/.test(part) && /two pods/i.test(part));
check('...and never calls it sandboxed or safe', !/\bsandbox(ed)?\b|\bis safe\b|\bsafely\b/i.test(part));
const readme = read('deploy/README.md');
const pinning = (/\*Pinning a release\.\*[\s\S]*?```bash\n([\s\S]*?)```/.exec(doc) || [])[1] || '';
const cosignLines = (t) => (/cosign verify [^\n]*\\\n[^\n]*\\\n[^\n]*/.exec(t) || [''])[0].replace(/\s+/g, ' ');
check('deploy/README.md: every file of deploy/ has its line, and the guide is linked, not repeated', fs.readdirSync(path.join(REPO, 'deploy')).filter((n) => n !== 'README.md').every((n) => readme.includes(`\`${n}\``)) && /\]\(\.\.\/docs\/SELF_HOSTING\.md/.test(readme) && readme.split('\n').length < 140,
  fs.readdirSync(path.join(REPO, 'deploy')).filter((n) => n !== 'README.md' && !readme.includes(`\`${n}\``)).join());
check('...updating a podman kube play deployment: with jacarium-server (adopt --external --kube once, then update), and by hand in numbered steps', /adopt --container \S+ --external --kube \S+/.test(readme) && /jacarium-server update/.test(readme) && /--dry-run/.test(readme)
  && /^1\. /m.test(readme) && /^6\. /m.test(readme) && /podman kube play --replace/.test(readme) && /BOTH pods/i.test(readme) && /podman volume export/.test(readme) && /api\/version/.test(readme));
check('...the cosign line is "Pinning a release"\'s own, word for word', cosignLines(pinning).length > 150 && cosignLines(readme) === cosignLines(pinning), cosignLines(readme));
check('...why a digest and not :latest, what an update does to running programs, going back', /:latest/.test(readme) && /running programs\s+and terminals/.test(readme) && /Going back|Roll back|go back/i.test(readme) && /\.bak-/.test(readme));
// the helper comes from a release, the way the quick start gets it: the same lines apart from the version, so no checksum is written
// into the page (deploy/jacarium-server carries the release's version, so its sha256 changes with every release) and nothing is taken from a branch
const getLines = (t) => t.split('\n').filter((l) => /releases\/download\/v\$V\/(jacarium-server|SHA256SUMS\.txt)$|^sha256sum --check|install -m 755 jacarium-server/.test(l)).join('\n');
const quickStart = (/## Quick start: `jacarium-server`[\s\S]*?```bash\n([\s\S]*?)```/.exec(doc) || [])[1] || '';
const readmeGet = (/### With `jacarium-server`[\s\S]*?```bash\n([\s\S]*?)```/.exec(readme) || [])[1] || '';
check('...the helper is the release\'s file, checked against SHA256SUMS.txt: the quick start\'s own lines, word for word', getLines(quickStart).split('\n').length === 4 && getLines(readmeGet) === getLines(quickStart) && /^V=X\.Y\.Z$/m.test(readmeGet), getLines(readmeGet));
check('...no checksum is written into the page and nothing comes from a branch', !/\b[0-9a-f]{64}\b/.test(readme) && !/raw\.githubusercontent\.com/.test(readme) && !/until then|development snapshot/i.test(readme));
// what SHA256SUMS.txt lists is this very file: the release hands deploy/jacarium-server over at the release's version
const buildYml = read('.github/workflows/build.yml');
check('...and the release publishes deploy/jacarium-server itself, at the release\'s version (build.yml)', buildYml.includes('cp deploy/jacarium-server out/vex/jacarium-server') && /grep -qx "JACARIUM_SERVER_VERSION=\\"\$\{version\}\\"" deploy\/jacarium-server/.test(buildYml));
const linked = [...readme.matchAll(/\]\((\.\.?\/[^)#]+)(#[^)]+)?\)/g)].map((m) => ({ file: path.join(REPO, 'deploy', m[1]), anchor: (m[2] || '').slice(1) }));
const anchors = (t) => t.split('\n').filter((l) => /^#+ /.test(l)).map((l) => l.replace(/^#+ /, '').toLowerCase().replace(/[^\w\- ]/g, '').replace(/ /g, '-'));
check('...its links lead somewhere (files and headings)', linked.length >= 2 && linked.every((l) => fs.existsSync(l.file) && (!l.anchor || anchors(fs.readFileSync(l.file, 'utf8')).includes(l.anchor))), linked.filter((l) => !fs.existsSync(l.file) || (l.anchor && !anchors(fs.readFileSync(l.file, 'utf8')).includes(l.anchor))).map((l) => `${l.file}#${l.anchor}`).join());
check('...and the doc\'s update table sends a pod file there', /a pod file \(`podman kube play`\)[^\n]*deploy\/README\.md/.test(doc));

// --- live: the file, played ----------------------------------------------------------------------------------------------
const IMAGE = process.env.JACARIUM_TEST_IMAGE || 'localhost/jacarium:latest';
if (sh('podman', ['--version']).status !== 0) console.log('SKIP: podman is not installed - the pod file is not played');
else if (sh('podman', ['image', 'exists', IMAGE]).status !== 0) console.log(`SKIP: the image ${IMAGE} is not there (build it with deploy/deploy-podman.sh, or set JACARIUM_TEST_IMAGE) - the pod file is not played`);
else {
  const ID = `jacarium-kpf-test-${crypto.randomBytes(4).toString('hex')}`;
  const APP = `${ID}-app-jacarium`, RUNNER = `${ID}-runner-runner`;
  const played = text.split('quay.io/zerodayz/jacarium@sha256:<the release\'s digest>').join(IMAGE)
    .replace(/jacarium-data/g, `${ID}-data`).replace(/jacarium-files/g, `${ID}-files`).replace(/jacarium-runner-socket/g, `${ID}-sock`)
    .replace(/^ {2}name: jacarium-runner$/m, `  name: ${ID}-runner`).replace(/^ {2}name: jacarium$/m, `  name: ${ID}-app`)
    .replace(/^ {6}hostIP: 127\.0\.0\.1\n {6}hostPort: 8443\n/m, '');   // (no published port: requests are made inside the app container)
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jacarium-kube-files-'));
  const file = path.join(dir, 'pods.yaml');
  fs.writeFileSync(file, played);
  const pod = (args, opts = {}) => sh('podman', args, opts);
  const down = () => {
    pod(['kube', 'down', '--force', file]);
    for (const p of [`${ID}-app`, `${ID}-runner`]) pod(['pod', 'rm', '--force', p]);
    for (const v of [`${ID}-data`, `${ID}-files`, `${ID}-sock`]) pod(['volume', 'rm', '--force', v]);
    fs.rmSync(dir, { recursive: true, force: true });
  };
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
  const health = (name) => pod(['inspect', '--format', '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}', name]).stdout.trim();
  try {
    const play = pod(['kube', 'play', file], { timeout: 300000 });
    check(`podman kube play accepts the file (image ${IMAGE}) and makes two pods`, play.status === 0 && pod(['pod', 'exists', `${ID}-app`]).status === 0 && pod(['pod', 'exists', `${ID}-runner`]).status === 0, (play.stderr || '').slice(-500));
    let ok = false;
    for (let i = 0; i < 150 && !ok; i++) { ok = health(APP) === 'healthy' && health(RUNNER) === 'healthy'; if (!ok) await sleep(2000); }
    check('both containers turn healthy', ok, `${health(APP)} ${health(RUNNER)} | ${pod(['logs', '--tail', '20', RUNNER]).stderr}`);
    const facts = pod(['inspect', RUNNER, '--format', '{{.Config.User}}|{{.HostConfig.ReadonlyRootfs}}|{{.HostConfig.SecurityOpt}}|{{.HostConfig.Memory}}|{{.HostConfig.NanoCpus}}|{{range .Mounts}}{{.Destination}}={{.Type}}:{{.Name}} {{end}}']).stdout.trim();
    check('the runner as podman made it: root, a read-only root, no new privileges, 1 GiB, the two volumes', /^0:0\|true\|\[[^\]]*no-new-privileges[^\]]*\]\|1073741824\|/.test(facts) && facts.includes(`/files=volume:${ID}-files`) && facts.includes(`/run/jacarium-runner=volume:${ID}-sock`) && !facts.includes(`${ID}-data`), facts);
    const inside = pod(['exec', RUNNER, 'sh', '-c', 'grep CapEff /proc/self/status; grep NoNewPrivs /proc/self/status; ls -A /data | wc -l; grep -c " /data .* tmpfs " /proc/self/mountinfo; touch /probe 2>&1; env | grep -c -E "^(JACARIUM_FILES_RUN|TLS_SAN)="']).stdout;
    check('...exactly CHOWN, KILL, SETGID and SETUID in effect, no new privileges, an empty /data in memory, a read-only root, none of the app pod\'s environment', /CapEff:\s+00000000000000e1/.test(inside) && /NoNewPrivs:\s+1/.test(inside) && /^0\n1\n/m.test(inside) && /Read-only file system/.test(inside) && /\n0\n?$/.test(inside), inside);
    const probe = 'import socket\nfor p in (8080, 3000, 8443):\n    s = socket.socket(); s.settimeout(3)\n    try:\n        s.connect(("127.0.0.1", p)); print(p, "OPEN")\n    except OSError as e:\n        print(p, "closed")\n    s.close()\n';
    const fromRunner = pod(['exec', RUNNER, '/usr/bin/python3.14', '-I', '-c', probe]).stdout;
    const fromApp = pod(['exec', APP, 'python3', '-c', probe]).stdout;
    check('TWO network namespaces: on the runner\'s loopback nothing of the app answers (8080, 3000, 8443) - in the app container all three do', fromRunner === '8080 closed\n3000 closed\n8443 closed\n' && fromApp === '8080 OPEN\n3000 OPEN\n8443 OPEN\n', `${fromRunner} | ${fromApp}`);
    const setupCode = pod(['exec', APP, 'cat', '/data/setup-code']).stdout.trim();
    const made = curl('POST', '/api/auth/setup', { setupCode, username: 'alice', password: 'alices password', displayName: 'Alice Example' });
    check('a synthetic account is made over the app\'s own HTTPS', made.status === 201, `${made.status} ${made.text.slice(0, 200)}`);
    let status = {};
    for (let i = 0; i < 40; i++) { status = curl('GET', '/api/server-files/status').json || {}; if (status.runner && status.runner.reachable) break; await sleep(1000); }
    check('the app says Files are on and reaches the runner over the shared volume', status.enabled === true && status.runner && status.runner.reachable === true && status.runner.isolation === 'uid', JSON.stringify(status).slice(0, 400));
    const created = call('fs.createFile', '', 'note.txt', 'written through the app\n');
    const me = (curl('GET', '/api/auth/me').json || {});
    const account = (me.user || me).id;
    const back = String(((call('fs.read', 'note.txt')).file || {}).content || '');
    const landed = pod(['exec', RUNNER, 'sh', '-c', `stat -c '%u %a' /files/${account}; cat /files/${account}/note.txt 2>&1`]).stdout;
    check('a file written through the app lands in the Files volume, in the account\'s folder, which belongs to a uid of its own (0700) - even the runner\'s root, without DAC_OVERRIDE, does not read it', created.ok === true && back === 'written through the app\n'
      && /^(\d+) 700\n.*Permission denied/.test(landed) && Number(landed.split(' ')[0]) >= 20000, `${JSON.stringify(created)} ${back} ${landed}`);
    const inApp = pod(['exec', APP, 'sh', '-c', 'ls /files 2>&1; id -u; ls /run/jacarium-runner']).stdout;
    check('the app container has no /files, is not root, and shares the socket and the secret - nothing else', /\/files.*No such file/.test(inApp) && /^1001$/m.test(inApp) && /runner\.sock\nsecret\n$/.test(inApp), inApp);
  } catch (error) {
    check('the pod file could be played', false, error.stack || String(error));
  } finally {
    down();
    const left = pod(['ps', '-a', '--format', '{{.Names}}']).stdout.split('\n').filter((n) => n.startsWith(ID)).concat(pod(['volume', 'ls', '--format', '{{.Name}}']).stdout.split('\n').filter((n) => n.startsWith(ID)));
    check('everything this test made is gone', left.length === 0, left.join());
  }
}

console.log(failed ? `${failed} check(s) FAILED` : 'All checks passed');
process.exit(failed ? 1 : 0);
