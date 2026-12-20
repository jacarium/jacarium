/**
 * The two self-hosting examples in docs/SELF_HOSTING.md - the Quadlet
 * `.container` unit and the pod file for `podman kube play` - must not drift
 * from the deployment they describe:
 *
 *   - static (always): both pin the image by digest
 *     (quay.io/zerodayz/jacarium@sha256:...); the container port, the /data
 *     mount, the default JACARIUM_AUTH_MODE, the user id and the health
 *     check agree with deploy/Containerfile and deploy/deploy-podman.sh (the
 *     published address and port are the script's defaults); nothing in
 *     them is a secret, a host path or a machine name; the Quadlet unit has
 *     the restart policy and WantedBy the deploy script's own unit has
 *     (deploy/jacarium-server); "Updating from a version before 4.8.0" is
 *     linked from the top of the page and from the README, has a row for
 *     every way of installing, the backup before any update, a run line
 *     that is the quick start's own (only the image differs), the download
 *     lines of the quick start, only commands and options the command has,
 *     links that lead somewhere, and the way back (its by-hand commands are
 *     run for real by tests/upgrade-from-published.test.mjs);
 *   - live, when the tooling is there (SKIP otherwise): the unit passes
 *     `quadlet -dryrun` (the binary on this machine, or inside the podman
 *     machine), and the pod file plays with podman - a local jacarium image
 *     in place of the digest, port 8081, scratch names - until its health
 *     check answers, then everything is taken down, the volume included.
 * Run: node tests/self-hosting-examples.test.mjs
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${detail ? ' | ' + String(detail).slice(0, 400) : ''}`); if (!ok) failed++; };
const read = (rel) => fs.readFileSync(path.join(REPO, rel), 'utf8');
const sh = (cmd, args, opts = {}) => spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, timeout: 120000, ...opts });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const portFree = (port) => new Promise((resolve) => { const s = createServer(); s.once('error', () => resolve(false)); s.listen(port, '127.0.0.1', () => s.close(() => resolve(true))); });

// ---------------------------------------------------------------------------
// the examples, out of the doc; the deployment, out of its sources
// ---------------------------------------------------------------------------
const doc = read('docs/SELF_HOSTING.md');
const blocks = [...doc.matchAll(/```(\w+)\n([\s\S]*?)```/g)].map((m) => ({ lang: m[1], text: m[2] }));
const unit = (blocks.find((b) => b.lang === 'ini' && /\[Container\]/.test(b.text) && /@sha256:/.test(b.text)) || {}).text || '';
const yaml = (blocks.find((b) => b.lang === 'yaml' && /kind: Pod/.test(b.text)) || {}).text || '';
check('docs/SELF_HOSTING.md has the Quadlet unit (an ini block with [Container] and a digest) and the pod file (a yaml block with kind: Pod)', unit.length > 0 && yaml.length > 0);

const containerfile = read('deploy/Containerfile');
const deployScript = read('deploy/deploy-podman.sh');
const remoteHost = read('deploy/jacarium-server');
const want = {
  user: (/^USER (\d+)/m.exec(containerfile) || [])[1],
  port: (/^EXPOSE (\d+)/m.exec(containerfile) || [])[1],
  volume: (/^VOLUME \["([^"]+)"\]/m.exec(containerfile) || [])[1],
  authMode: (/^\s*JACARIUM_AUTH_MODE=(\w+)/m.exec(containerfile) || [])[1],
  health: (/^HEALTHCHECK[\s\S]*?CMD ([\s\S]*?)\n\n/m.exec(containerfile) || [])[1] || '',
  bind: (/^BIND_ADDRESS="\$\{BIND_ADDRESS:-([^}]+)\}"/m.exec(deployScript) || [])[1],
  hostPort: (/^PORT="\$\{PORT:-(\d+)\}"/m.exec(deployScript) || [])[1],
  publish: (/-p "\$\{BIND_ADDRESS\}:\$\{PORT\}:(\d+)"/.exec(deployScript) || [])[1],
  mount: (/-v "\$\{DATA_DIR\}:([^:"]+)/.exec(deployScript) || [])[1],
  env: (/-e "(JACARIUM_AUTH_MODE)=\$AUTH_MODE"/.exec(deployScript) || [])[1],
};
check('the sources give every fact (Containerfile: USER, EXPOSE, VOLUME, JACARIUM_AUTH_MODE, HEALTHCHECK; deploy-podman.sh: the address, port, publish, mount, env)', Object.values(want).every((v) => v), JSON.stringify(want));
check('deploy-podman.sh publishes the port the image exposes and mounts the volume the image declares', want.publish === want.port && want.mount === want.volume, `${want.publish} vs ${want.port}, ${want.mount} vs ${want.volume}`);
// the health check's two URLs (the console and the central server behind it) and the marker file
const healthParts = [...want.health.matchAll(/https:\/\/127\.0\.0\.1:\$\{HTTPS_PORT\}(\/[^"\s]*)/g)].map((m) => m[1]);
const marker = (/\[ ! -f (\S+) \]/.exec(want.health) || [])[1];
check('the Containerfile HEALTHCHECK checks /health and /central/api/health behind a marker file', healthParts.includes('/health') && healthParts.includes('/central/api/health') && !!marker, JSON.stringify({ healthParts, marker }));

const DIGEST = /quay\.io\/zerodayz\/jacarium@sha256:<[^>]+>/;
const unitField = (name) => (new RegExp(`^${name}=(.*)$`, 'm').exec(unit) || [])[1];
const noSecret = (text) => !/(KEY|TOKEN|PASSWORD|SECRET)[A-Z_]*=(?!<)[^\s,<]{8,}/.test(text) && !/(?:api|ticket)[-_ ]?key\s*[:=]\s*[A-Za-z0-9+/]{16,}/i.test(text);
const noHostBits = (text) => !/\/Users\/|\/home\/[a-z]|\/var\/folders|\.local\b|\.internal\b|\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}(?!\.)/.test(text.replace(/127\.0\.0\.1|192\.168\.1\.20/g, ''));

// ---------------------------------------------------------------------------
// the Quadlet unit against the deployment and the unit deploy-to-host.sh writes
// ---------------------------------------------------------------------------
{
  check('Quadlet: Image= is the release pinned by digest, with a placeholder', DIGEST.test(unitField('Image') || ''), unitField('Image'));
  check(`Quadlet: PublishPort= is deploy-podman.sh's default address and port onto the image's port (${want.bind}:${want.hostPort}:${want.port})`, unitField('PublishPort') === `${want.bind}:${want.hostPort}:${want.port}`, unitField('PublishPort'));
  check(`Quadlet: Volume= is a named volume on ${want.volume}`, /^[a-z][a-z0-9-]*:\/data$/.test(unitField('Volume') || '') && (unitField('Volume') || '').endsWith(`:${want.volume}`), unitField('Volume'));
  check(`Quadlet: Environment=${want.env}=${want.authMode}, the image's default and the script's env`, unitField('Environment') === `${want.env}=${want.authMode}`, unitField('Environment'));
  check(`Quadlet: the UserNS line names the image's user (${want.user})`, new RegExp(`UserNS=keep-id:uid=${want.user},gid=0`).test(unit));
  const remoteUnit = (/\[Container\]\nContainerName=\$name\nImage=\$image\nPull=never\nUserNS=keep-id:uid=(\d+),gid=0/.exec(remoteHost) || [])[1];
  check('deploy/jacarium-server maps the same user id in its own unit', remoteUnit === want.user, `${remoteUnit} vs ${want.user}`);
  for (const line of ['Restart=always', 'RestartSec=5', 'TimeoutStartSec=600', 'WantedBy=default.target', 'After=network-online.target', 'Wants=network-online.target']) {
    check(`Quadlet: ${line}, as in the unit deploy-to-host.sh writes`, unit.includes(`\n${line}\n`) && remoteHost.includes(`\n${line}\n`));
  }
  check('Quadlet: ContainerName and HostName are jacarium (the sync identity; the quick start uses the same)', unitField('ContainerName') === 'jacarium' && unitField('HostName') === 'jacarium');
  check('Quadlet: no HealthCmd (the image health check is inherited) and no AutoUpdate with a digest pin', !/^HealthCmd=/m.test(unit) && !/^AutoUpdate=/m.test(unit) && !/^Label=io\.containers\.autoupdate/m.test(unit));
  check('Quadlet: no secret value, no host path, no machine name', noSecret(unit) && noHostBits(unit));
  const lines = unit.split('\n').filter((l) => l.trim() && !l.trim().startsWith('#'));
  check(`Quadlet: a short unit (${lines.length} lines without comments, 15-25)`, lines.length >= 15 && lines.length <= 25);
  check('the doc says how to get and verify the digest with SECURITY.md\'s commands', /gh attestation verify oci:\/\/quay\.io\/zerodayz\/jacarium:X\.Y\.Z/.test(doc) && /cosign verify quay\.io\/zerodayz\/jacarium:X\.Y\.Z/.test(doc) && /docker-manifest-digest/.test(doc));
  check('the doc gives the install steps (the directory, daemon-reload, start, status, logs, linger)', /~\/\.config\/containers\/systemd/.test(doc) && /systemctl --user daemon-reload/.test(doc) && /systemctl --user start jacarium\.service/.test(doc) && /systemctl --user status jacarium\.service/.test(doc) && /journalctl --user -u jacarium\.service/.test(doc) && /loginctl enable-linger/.test(doc));
  check('the doc says where secrets go (podman secret / Secret=) and what AutoUpdate=registry needs (a tag)', /podman secret create/.test(doc) && /Secret=<name>,type=env/.test(doc) && /AutoUpdate=registry/.test(doc) && /must be a tag/.test(doc));
}

// ---------------------------------------------------------------------------
// the pod file against the deployment
// ---------------------------------------------------------------------------
{
  const y = (re) => (re.exec(yaml) || [])[1];
  check('pod file: image is the release pinned by digest, with a placeholder', DIGEST.test(y(/^\s+image: (.+)$/m) || ''), y(/^\s+image: (.+)$/m));
  check(`pod file: containerPort ${want.port}, published on ${want.bind}:${want.hostPort} like the script's default`, y(/containerPort: (\d+)/) === want.port && y(/hostIP: (\S+)/) === want.bind && y(/hostPort: (\d+)/) === want.hostPort, `${y(/containerPort: (\d+)/)} ${y(/hostIP: (\S+)/)}:${y(/hostPort: (\d+)/)}`);
  check(`pod file: the volume is a persistentVolumeClaim mounted at ${want.volume}, no hostPath`, y(/mountPath: (\S+)/) === want.volume && /persistentVolumeClaim:/.test(yaml) && /kind: PersistentVolumeClaim/.test(yaml) && !/hostPath/.test(yaml));
  check(`pod file: runs as the image's user (${want.user}), non-root, every capability dropped, no privilege escalation`, y(/runAsUser: (\d+)/) === want.user && /runAsNonRoot: true/.test(yaml) && /drop: \[ALL\]/.test(yaml) && /allowPrivilegeEscalation: false/.test(yaml));
  check(`pod file: ${want.env}=${want.authMode}`, new RegExp(`- name: ${want.env}\\n\\s+value: ${want.authMode}`).test(yaml));
  const liveness = y(/livenessProbe:\n\s+exec:\n\s+command: \[.*?"((?:[^"\\]|\\.)*)"\]/);
  check('pod file: the liveness probe is the image HEALTHCHECK (both URLs, the marker file, the container port)', !!liveness && healthParts.every((p) => liveness.includes(`https://127.0.0.1:${want.port}${p}`)) && liveness.includes(`[ ! -f ${marker} ]`), liveness);
  check('pod file: a readiness probe on /health, resource requests and limits', /readinessProbe:/.test(yaml) && /resources:\n\s+requests:/.test(yaml) && /limits:/.test(yaml));
  check('pod file: hostname jacarium, no secret value, no host path, no machine name', y(/^\s+hostname: (\S+)/m) === 'jacarium' && noSecret(yaml) && noHostBits(yaml));
  check('the doc gives podman kube play / --replace / down / down --force and the Kubernetes caveat (Deployment, Service or Ingress, the certificate, fsGroup)', /podman kube play jacarium\.yaml/.test(doc) && /podman kube play --replace/.test(doc) && /podman kube down --force jacarium\.yaml/.test(doc) && /`Deployment`/.test(doc) && /`Service` or an Ingress/.test(doc) && /\/data\/certs/.test(doc) && /fsGroup: 0` needs/.test(doc));
}

// ---------------------------------------------------------------------------
// "Updating from a version before 4.8.0": the commands a self-hoster copies
// ---------------------------------------------------------------------------
{
  const TITLE = 'Updating from a version before 4.8.0';
  const SLUG = '#updating-from-a-version-before-480';
  const start = doc.indexOf(`\n## ${TITLE}\n`);
  const section = start < 0 ? '' : doc.slice(start, doc.indexOf('\n## ', start + 4));
  check(`the page has the section "${TITLE}", before the by-hand quick start`, section.length > 2000 && start < doc.indexOf('\n## Quick start with the published image\n'));
  check('it is linked from the top of the page (before the first section) and from the README', doc.slice(0, doc.indexOf('\n## ')).includes(`](${SLUG})`) && read('README.md').includes(`docs/SELF_HOSTING.md${SLUG}`));

  // GitHub's anchors: lower case, punctuation dropped, spaces to dashes
  const slug = (title) => title.toLowerCase().replace(/[^\w\- ]/g, '').replace(/ /g, '-');
  const anchors = new Set([...doc.matchAll(/^#{1,4} (.+)$/gm)].map((m) => slug(m[1])));
  const links = [...section.matchAll(/\]\(#([^)]+)\)/g)].map((m) => m[1]);
  check('every link of the section leads to a heading of the page', links.length >= 8 && links.every((l) => anchors.has(l)), links.filter((l) => !anchors.has(l)).join(' '));
  check('it links "When the live connection is blocked", Files, the Files storage and "Adopt it"',
    ['when-the-live-connection-is-blocked', 'files-and-running-code', 'a-disk-of-their-own-for-files', 'already-running-jacarium-adopt-it'].every((l) => links.includes(l)));

  // the decision table: one row per way of installing
  const table = section.slice(section.indexOf('| I installed with'), section.indexOf('\n### '));
  const rows = table.split('\n').filter((l) => l.startsWith('|')).slice(2);
  const rowFor = (re) => rows.find((r) => re.test(r.split('|')[1])) || '';
  check('the decision table: by hand (podman run / docker run) -> by hand as before, or jacarium-server', /#by-hand-as-before/.test(rowFor(/`podman run` or `docker run`/)) && /#or-hand-it-to-jacarium-server/.test(rowFor(/`podman run` or `docker run`/)));
  check('the decision table: deploy-to-host.sh and deploy-podman.sh -> run the script again', /run the script again/.test(rowFor(/deploy-to-host\.sh/)) && /run it again/.test(rowFor(/deploy-podman\.sh/)));
  check('the decision table: a Quadlet unit, a pod file, a compose file; a reverse proxy; 3.1; the desktop app', !!rowFor(/Quadlet unit.*pod file.*compose file/) && /#behind-a-reverse-proxy-of-your-own/.test(rowFor(/reverse proxy/)) && !!rowFor(/3\.0\.x or 3\.1/) && /updates as always/.test(rowFor(/desktop app/)));

  // the parts, in the order somebody follows them: the backup first
  const at = (title) => section.indexOf(`\n### ${title}\n`);
  const order = ['First, every time: a backup', 'By hand, as before', 'Or hand it to `jacarium-server`', 'Installed from a checkout, a unit or a compose file', 'Behind a reverse proxy of your own', 'New in 4.8.0, and off until you turn it on', 'Going back'].map(at);
  check('the parts are all there, the backup before every way of updating', order.every((n, i) => n > 0 && (i === 0 || n > order[i - 1])), order.join(' '));
  const part = (title) => { const from = at(title); const to = section.indexOf('\n### ', from + 5); return section.slice(from, to < 0 ? undefined : to); };
  const bash = (text) => [...text.matchAll(/```bash\n([\s\S]*?)```/g)].map((m) => m[1].replace(/^ {2}/gm, ''));

  const backups = bash(part('First, every time: a backup'));
  check('the backup: the container is stopped, the data copied (podman unshare tar; the Docker volume through a container), started again',
    backups.length === 2 && /^podman stop jacarium\npodman unshare tar -C ~\/\.config\/jacarium\/server -czpf (\S+) data\npodman start jacarium\n$/.test(backups[0])
    && /^docker stop jacarium\ndocker run --rm -v jacarium-data:\/data:ro .* tar -C \/ -czpf \/backup\/\S+ data\ndocker start jacarium\n$/.test(backups[1]), backups.join('---').replace(/\n/g, ' / '));
  const backupFile = (/-czpf (\S+) data/.exec(backups[0] || '') || [])[1];

  // the run line is the quick start's own: whoever followed "Sharing it on your network" has exactly these flags
  const runOf = (text) => ((/podman run -d[\s\S]*?quay\.io\/zerodayz\/jacarium:\S+/.exec(text) || [''])[0]).replace(/\\\n\s*/g, ' ').replace(/\s+/g, ' ');
  const quickStart = runOf((/2\. Recreate the container published on that address[\s\S]*?```bash\n([\s\S]*?)```/.exec(doc) || [])[1] || '');
  const byHand = bash(part('By hand, as before'))[0] || '';
  check("the update by hand: pull, stop and rm, then the quick start's run line with the release's tag (nothing else differs)",
    quickStart.length > 100 && byHand.startsWith(`podman ${'pull'} quay.io/zerodayz/jacarium:4.8.0\npodman stop jacarium && podman rm jacarium\npodman run -d `) && runOf(byHand) === quickStart.replace(':latest', ':4.8.0'), `${runOf(byHand)} | ${quickStart}`);
  check(`the run line publishes the image's port and mounts its volume (${want.port}, ${want.volume})`, runOf(byHand).includes(`:${want.port}:${want.port} `) && runOf(byHand).includes(`:${want.volume}:Z,U `));
  const back = bash(part('Going back'));
  check('going back by hand: the data is moved aside (not deleted), the backup of the first step unpacked, the same run line with the old tag',
    /^podman stop jacarium && podman rm jacarium\npodman unshare mv ~\/\.config\/jacarium\/server\/data ~\/\.config\/jacarium\/server\/data-4\.8\n/.test(back[0] || '') && (back[0] || '').includes(`podman unshare tar -C ~/.config/jacarium/server -xzpf ${backupFile}\n`)
    && runOf(back[0] || '') === quickStart.replace(':latest', ':4.6.0') && !/rm -rf/.test(part('Going back')), (back[0] || '').replace(/\n/g, ' / '));
  check('going back with the command: rollback (the version) and restore (the data), and what a backup does not hold', /^jacarium-server rollback\b/m.test(back[1] || '') && /^jacarium-server restore ~\/jacarium-backups\//m.test(back[1] || '') && /What was written after the backup/.test(part('Going back')));

  // the command: downloaded and checked as in the quick start, then doctor, adopt, update
  const firstQuickStart = (/```bash\n(V=\d+\.\d+\.\d+\n[\s\S]*?)```/.exec(doc) || [])[1] || '';
  const handOver = bash(part('Or hand it to `jacarium-server`'));
  check("getting the command: the quick start's own lines for 4.8.0 (checked against SHA256SUMS.txt, nothing piped into a shell)",
    firstQuickStart.length > 100 && (handOver[0] || '').replace(/^V=.*$/m, 'V=') === firstQuickStart.replace(/^V=.*$/m, 'V=') && /^V=4\.8\.0$/m.test(handOver[0] || '') && /sha256sum --check/.test(handOver[0]) && !/\|\s*(ba)?sh\b/.test(section), (handOver[0] || '').replace(/\n/g, ' / '));
  const steps = (handOver[1] || '').split('\n').map((l) => l.replace(/\s+#.*$/, '').trim()).filter(Boolean);
  check('then: doctor, adopt, update, adopt --finish - in that order', JSON.stringify(steps) === JSON.stringify(['jacarium-server doctor', 'jacarium-server adopt', 'jacarium-server update', 'jacarium-server adopt --finish']), steps.join(' ; '));
  check('it says what update installs later on (the release of the command, or --version)', /update --version X\.Y\.Z/.test(part('Or hand it to `jacarium-server`')));

  // only what the command has. `config` and --public-url arrive with fix/public-url-origin, for the same release:
  // until that is merged they are the two names this check lets through.
  const verbs = new Set(((/^\s+(help\|version\|install\|[a-z|]+)\) CMD="cli:\$CMD"/m.exec(remoteHost) || [])[1] || '').split('|'));
  const pending = (name) => ['config', 'public-url'].includes(name) && !remoteHost.includes('OPT[public-url]');
  const used = [...new Set([...section.matchAll(/jacarium-server ([a-z]+)\b/g)].map((m) => m[1]))];
  check(`every jacarium-server command the section names exists (${used.join(', ')})`, verbs.size > 10 && used.length >= 8 && used.every((v) => verbs.has(v) || pending(v)), used.filter((v) => !verbs.has(v)).join(' '));
  const flags = [...new Set([...section.matchAll(/jacarium-server[^`\n|]*/g)].flatMap((m) => [...m[0].matchAll(/ --([a-z-]+)/g)].map((f) => f[1])))];
  const hasFlag = (f) => remoteHost.includes(`OPT[${f}]`) || new RegExp(`--[a-z|-]*\\b${f}\\b[a-z|-]*\\) OPT\\[`).test(remoteHost) || pending(f);
  check(`and every option (${flags.map((f) => `--${f}`).join(', ')})`, flags.length >= 5 && flags.every(hasFlag), flags.filter((f) => !hasFlag(f)).join(' '));
  const isNew = part('New in 4.8.0, and off until you turn it on');
  check('files on and files storage are subcommands the command has', /^cli:files\)[\s\S]{0,400}^\s+on\|off\)/m.test(remoteHost) && /^\s+storage\)/m.test(remoteHost) && isNew.includes('`jacarium-server files on`') && isNew.includes('`jacarium-server files storage --path <dir>` or `--size <n>G`'));

  // from a checkout; a unit, a pod file, a compose file
  const checkout = part('Installed from a checkout, a unit or a compose file');
  check('deploy-to-host.sh: stop, the backup on the target, the checkout, the same command again - and stop is a verb of the script',
    /^deploy\/deploy-to-host\.sh (\S+) stop\nssh \1 'podman unshare tar -C ~\/\.config\/jacarium\/server -czpf \S+ data'\ngit pull.*\ndeploy\/deploy-to-host\.sh \1( +#.*)?\n$/.test(bash(checkout)[0] || '') && /deploy\|status\|logs\|stop\|start/.test(read('deploy/deploy-to-host.sh')), (bash(checkout)[0] || '').replace(/\n/g, ' / '));
  check("the data paths it names are the script's (the default instance and a named one)", remoteHost.includes('CONSOLE_DATA="$BASE/server/data"') && remoteHost.includes('CONSOLE_DATA="$BASE/instances/$INSTANCE/console-data"') && checkout.includes('~/.config/jacarium/instances/<name>/console-data'));
  check('a unit, a pod file, a compose file: the new image in the file, restarted with its own tool, or adopt --external', /systemctl --user daemon-reload && systemctl --user restart\s+jacarium\.service/.test(checkout) && /podman kube play --replace jacarium\.yaml/.test(checkout) && /docker\s+compose up -d/.test(checkout) && /adopt --container <name> --external/.test(checkout));

  // behind a reverse proxy: the two settings the server reads its own names from
  const proxy = part('Behind a reverse proxy of your own');
  const extensions = read('backend/extensions.py');
  check('behind a proxy: JACARIUM_PUBLIC_URL or the name in TLS_SAN - the two the server accepts live connections from', /os\.environ\.get\('TLS_SAN'\)/.test(extensions) && /os\.environ\.get\('JACARIUM_PUBLIC_URL'\)/.test(extensions)
    && /-e JACARIUM_PUBLIC_URL=https:\/\/jacarium\.example\.com\b/.test(proxy) && /-e TLS_SAN="IP:192\.168\.1\.20,DNS:jacarium\.example\.com"/.test(proxy) && /Live connection blocked/.test(proxy) && /Safari/.test(proxy));
  check('a name added to TLS_SAN does not regenerate a certificate that exists (the entrypoint reads it only when it generates one)', /if \[ ! -s "\$CERT_FILE" \][\s\S]{0,500}\$\{TLS_SAN\}/.test(read('deploy/entrypoint.sh')) && /does not change a certificate that exists/.test(proxy));

  // what is new is off; nothing in the section is a secret, somebody's path or a real address
  check('what is new is opt-in: --public-url too, the runner is said not to be a sandbox, and Files is off unless JACARIUM_FILES_RUN says on',
    isNew.includes('`--public-url https://jacarium.example.com`') && isNew.includes('not a sandbox') && /os\.environ\.get\('JACARIUM_FILES_RUN'\) or ''\)\.strip\(\)\.lower\(\) in \('on'/.test(read('backend/server_files.py')) && !/JACARIUM_FILES_RUN/.test(containerfile));
  check("example addresses and names only, no secret, nobody's home directory", noSecret(bash(section).join('\n')) && !/\/Users\/|\/home\/[a-z]|\/var\/folders/.test(section)
    && [...section.matchAll(/\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}/g)].every((m) => ['192.168.1.20', '192.168.0.50', '127.0.0.1'].includes(m[0])) && [...section.matchAll(/https:\/\/([a-z0-9.-]+)/g)].every((m) => ['jacarium.example.com', 'github.com', 'localhost'].includes(m[1])));
}

// ---------------------------------------------------------------------------
// live: quadlet -dryrun, and the pod file played with podman (SKIP without the tooling)
// ---------------------------------------------------------------------------
const podman = sh('podman', ['--version']).status === 0;
if (!podman) console.log('SKIP: podman is not installed - the quadlet dry run and the kube play are skipped');
else {
  // quadlet: the binary here, or inside the podman machine (macOS)
  const local = ['/usr/libexec/podman/quadlet', '/usr/lib/podman/quadlet', '/usr/lib/systemd/user-generators/podman-user-generator'].find((p) => fs.existsSync(p));
  let dry = null;
  if (local) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jacarium-quadlet-'));
    fs.writeFileSync(path.join(dir, 'jacarium.container'), unit);
    dry = sh(local, ['-dryrun', '-user'], { env: { ...process.env, QUADLET_UNIT_DIRS: dir } });
    fs.rmSync(dir, { recursive: true, force: true });
  } else if (sh('podman', ['machine', 'ssh', 'test -x /usr/libexec/podman/quadlet']).status === 0) {
    const dir = `/tmp/jacarium-quadlet-${process.pid}`;
    dry = sh('podman', ['machine', 'ssh', `mkdir -p ${dir} && cat > ${dir}/jacarium.container && QUADLET_UNIT_DIRS=${dir} /usr/libexec/podman/quadlet -dryrun -user; s=$?; rm -rf ${dir}; exit $s`], { input: unit });
  }
  if (!dry) console.log('SKIP: no quadlet binary here or in the podman machine - the dry run is skipped');
  else check('quadlet -dryrun accepts the unit and generates jacarium.service with the image, port and volume', dry.status === 0 && /jacarium\.service/.test(dry.stdout) && /quay\.io\/zerodayz\/jacarium@sha256:/.test(dry.stdout) && /--publish 127\.0\.0\.1:8443:8443|-p 127\.0\.0\.1:8443:8443/.test(dry.stdout) && /jacarium-data:\/data/.test(dry.stdout), (dry.stderr || dry.stdout || '').slice(-300));

  // kube play: a local jacarium image stands in for the digest; scratch names; port 8081
  const images = sh('podman', ['images', '--format', '{{.Repository}}:{{.Tag}}']).stdout.split('\n').filter((l) => /^localhost\/jacarium:\d/.test(l)).sort().reverse();
  const PORT = 8081;
  if (!images.length) console.log('SKIP: no local jacarium image (localhost/jacarium:<version>) to play the pod file with');
  else if (!(await portFree(PORT))) console.log(`SKIP: port ${PORT} is busy - the kube play is skipped`);
  else {
    const image = images[0];
    const name = `jacarium-example-test-${process.pid}`;
    const played = yaml
      .replace(/quay\.io\/zerodayz\/jacarium@sha256:<[^>]+>/, image)
      .replace(/hostPort: \d+/, `hostPort: ${PORT}`)
      .replace(/name: jacarium-data/g, `name: ${name}-data`).replace(/claimName: jacarium-data/, `claimName: ${name}-data`)
      .replace(/^  name: jacarium$/m, `  name: ${name}`);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jacarium-kube-'));
    const file = path.join(dir, 'jacarium.yaml');
    fs.writeFileSync(file, played);
    const down = () => { sh('podman', ['kube', 'down', '--force', file]); sh('podman', ['pod', 'rm', '-f', name]); sh('podman', ['volume', 'rm', '-f', `${name}-data`]); };
    try {
      const play = sh('podman', ['kube', 'play', file], { timeout: 180000 });
      check(`podman kube play accepts the pod file (image ${image}, port ${PORT})`, play.status === 0, (play.stderr || '').slice(-300));
      let healthy = false, central = false, status = '';
      for (let i = 0; i < 36 && !(healthy && central); i++) {
        await sleep(2500);
        healthy = sh('curl', ['-sk', '-o', '/dev/null', '-w', '%{http_code}', `https://127.0.0.1:${PORT}/health`]).stdout === '200';
        central = sh('curl', ['-sk', '-o', '/dev/null', '-w', '%{http_code}', `https://127.0.0.1:${PORT}/central/api/health`]).stdout === '200';
      }
      status = sh('podman', ['ps', '--filter', `name=${name}-jacarium`, '--format', '{{.Status}}']).stdout.trim();
      check('the played pod answers /health and /central/api/health on the published port', healthy && central, `health ${healthy}, central ${central}, status ${status}`);
      const uid = sh('podman', ['exec', `${name}-jacarium`, 'id', '-u']).stdout.trim();
      check(`the container runs as uid ${want.user} on the claim's volume`, uid === want.user && sh('podman', ['volume', 'exists', `${name}-data`]).status === 0, `uid ${uid}`);
      for (let i = 0; i < 20 && !/healthy/.test(status); i++) { await sleep(3000); status = sh('podman', ['ps', '--filter', `name=${name}-jacarium`, '--format', '{{.Status}}']).stdout.trim(); }
      check('the liveness probe passes (podman reports the container healthy)', /\(healthy\)/.test(status), status);
    } finally {
      down();
      fs.rmSync(dir, { recursive: true, force: true });
    }
    const left = sh('podman', ['ps', '-a', '--filter', `name=${name}`, '--format', '{{.Names}}']).stdout.trim();
    const volLeft = sh('podman', ['volume', 'exists', `${name}-data`]).status === 0;
    check('everything the play created is removed (the pod, its containers, the volume)', !left && !volLeft, `${left} ${volLeft ? 'volume left' : ''}`);
  }
}

console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
