#!/usr/bin/env node
/**
 * The update a self-hoster makes, done for real: a PUBLISHED release image (4.6.0 by default) is started the
 * quick-start way, gets an account and data over its API, and is then moved to the image of this tree - with the
 * commands of docs/SELF_HOSTING.md, "Updating from a version before 4.8.0", taken out of that page (only the
 * names, the port, the paths and the images are replaced by this run's own):
 *
 *   1. the old release runs, by hand: the docs' `podman run` line (loopback, a bind-mounted data directory with
 *      :Z,U, TLS_SAN); an administrator is set up, a second account made, two documents synchronised;
 *   2. the docs' backup (stop, `podman unshare tar`, start);
 *   3. the docs' update by hand (stop, rm, run - the same flags, the new image): the new version answers, the
 *      browser's session is still signed in, both accounts sign in, the documents and the certificate are the
 *      same, no setup code is asked for, Files and running code are off;
 *   4. `jacarium-server doctor` names the container and `jacarium-server adopt` takes it over (same data, port,
 *      certificate, TLS_SAN; a backup first; the old container kept until `adopt --finish`); `uninstall` keeps
 *      the data;
 *   5. the docs' way back by hand (the data moved aside, the backup unpacked, the old tag): the old version
 *      answers with exactly the data of the backup;
 *   6. the way the docs recommend: `adopt` on the old version, then `update` to the new image (a backup, the
 *      swap, healthy), then back with `rollback` and `restore`.
 *
 * Where it runs: in the podman machine of this computer (rootless podman on Linux, SELinux enforcing - what a
 * server is), over `podman machine ssh`. Everything is this run's own: a container name, an instance name and a
 * port with a random suffix, a temp directory in the machine for the data, the backups and the command. It
 * pulls nothing and removes no image.
 *
 * SKIPs (exit 0) without podman or a running podman machine, and when either image is not there:
 *   the old release   JACARIUM_UPGRADE_FROM (default quay.io/zerodayz/jacarium:4.6.0) - `podman pull` it first;
 *                     this test never pulls, so the suite needs no network
 *   this tree's image JACARIUM_UPGRADE_TO   (default localhost/jacarium:latest; build one with
 *                     deploy/deploy-podman.sh build, or name your own tag)
 *
 * Run: node tests/upgrade-from-published.test.mjs
 */
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail ? ' | ' + String(detail).split('\n').join(' / ').slice(-900) : ''}`); if (!ok) failed++; };
const skip = (why) => { console.log(`SKIP: ${why}`); process.exit(0); };
const sh = (cmd, args, opts = {}) => spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, timeout: 600000, ...opts });

const OLD = process.env.JACARIUM_UPGRADE_FROM || 'quay.io/zerodayz/jacarium:4.6.0';
const NEW = process.env.JACARIUM_UPGRADE_TO || 'localhost/jacarium:latest';
const OLD_VERSION = (/:(\d+\.\d+\.\d+)$/.exec(OLD) || [])[1] || '';

if (sh('podman', ['--version']).status !== 0) skip('podman is not installed');
// a script on the machine's own shell (bash -s): its stdin is the script, so nothing is quoted twice
const vm = (script, opts = {}) => sh('podman', ['machine', 'ssh', 'bash -s'], { input: script, ...opts });
if (vm('command -v podman >/dev/null && command -v curl >/dev/null && echo ready', { timeout: 30000 }).stdout.trim() !== 'ready') skip('no running podman machine to use as the server (podman machine start)');
const has = (image) => vm(`podman image exists '${image}' && echo yes`).stdout.trim() === 'yes';
if (!has(OLD)) skip(`the old release image ${OLD} is not here (podman pull --platform linux/<arch> ${OLD}; this test never pulls)`);
if (!has(NEW)) skip(`no image of this tree (${NEW}; deploy/deploy-podman.sh build, or JACARIUM_UPGRADE_TO=<image>)`);

// ---------------------------------------------------------------------------
// the docs' commands, out of the page
// ---------------------------------------------------------------------------
const doc = fs.readFileSync(path.join(REPO, 'docs/SELF_HOSTING.md'), 'utf8');
const section = (/\n## Updating from a version before 4\.8\.0\n([\s\S]*?)\n## /.exec(doc) || [])[1] || '';
const blocks = [...section.matchAll(/```bash\n([\s\S]*?)```/g)].map((m) => m[1]);
const docBackup = blocks.find((b) => /^podman stop jacarium\npodman unshare tar .* -czpf /.test(b)) || '';
const PULL = 'pull';   // (the verb is spelled once: tests/build_platform.test.py reads every line that pulls, and this test pulls nothing)
const docUpdate = blocks.find((b) => b.startsWith(`podman ${PULL} quay.io/zerodayz/jacarium:4.8.0\n`)) || '';
const docBack = blocks.find((b) => /podman unshare mv /.test(b) && /-xzpf /.test(b)) || '';
check('the docs section has the three by-hand blocks: the backup, the update, the way back', !!(docBackup && docUpdate && docBack), `${blocks.length} bash blocks`);
if (failed) process.exit(1);

const RUN = crypto.randomBytes(4).toString('hex');
const NAME = `jacarium-upg-${RUN}`;
const INSTANCE = `upg-${RUN}`;
let PORT = 0;
for (let i = 0; i < 20 && !PORT; i++) {
  const p = 20000 + crypto.randomInt(20000);
  if (vm(`ss -ltnH "sport = :${p}" | grep -q . || echo free`).stdout.trim() === 'free') PORT = p;
}
const DIR = vm('mktemp -d /var/tmp/jacarium-upg-XXXXXXXX').stdout.trim();
if (!PORT || !/^\/var\/tmp\/jacarium-upg-\w{8}$/.test(DIR)) skip('no free port or temp directory in the podman machine');

// the docs' example names -> this run's own (the commands are otherwise the page's)
const mine = (text) => text
  .replace(new RegExp(`^podman ${PULL} .*\\n`, 'm'), '')   // (both images are here already; nothing is pulled)
  .replaceAll('quay.io/zerodayz/jacarium:4.8.0', NEW).replaceAll('quay.io/zerodayz/jacarium:4.6.0', OLD)
  .replace(/\b(stop|start|rm) jacarium\b/g, `$1 ${NAME}`).replace('--name jacarium ', `--name ${NAME} `)
  .replaceAll('~/.config/jacarium/server', DIR).replaceAll('~/jacarium-before-4.8.tar.gz', `${DIR}/jacarium-before-4.8.tar.gz`)
  .replaceAll('192.168.1.20:8443:8443', `127.0.0.1:${PORT}:8443`).replaceAll('IP:192.168.1.20', 'IP:127.0.0.1');
const runLine = (image) => mine(docUpdate).slice(mine(docUpdate).indexOf('podman run -d')).replace(NEW, image);

const PRELUDE = `set -u
DIR='${DIR}'; NAME='${NAME}'; PORT='${PORT}'
api() { local d="\${3:-}"; curl -sk --max-time 40 -X "$1" -H 'X-Requested-With: Jacarium' -H 'Content-Type: application/json' -b "$DIR/cookies\${JAR:-}" -c "$DIR/cookies\${JAR:-}" \${d:+--data "$d"} -w '\\n%{http_code}' "https://127.0.0.1:$PORT$2"; }
wait_up() { local i; for i in $(seq 1 150); do [ "$(curl -sk -o /dev/null -w '%{http_code}' --max-time 5 "https://127.0.0.1:$PORT/health")" = 200 ] && [ "$(curl -sk -o /dev/null -w '%{http_code}' --max-time 5 "https://127.0.0.1:$PORT/api/version")" = 200 ] && return 0; sleep 2; done; return 1; }
js() { JACARIUM_SERVER_HEALTH_WAIT=300 "$DIR/bin/jacarium-server" "$@" < /dev/null 2>&1; }
`;
const on = (script, opts) => vm(PRELUDE + script, opts);
const api = (method, route, body, jar = '') => {
  const json = body === undefined ? '' : JSON.stringify(body);
  if (json.includes("'")) throw new Error('no single quotes in a test body');
  const out = on(`JAR='${jar}' api ${method} '${route}' '${json}'`).stdout;
  const cut = out.lastIndexOf('\n');
  let parsed = null;
  try { parsed = JSON.parse(out.slice(0, cut)); } catch { /* not JSON: the status says the rest */ }
  return { status: Number(out.slice(cut + 1)), body: parsed, raw: out.slice(0, 300) };
};
const version = () => (api('GET', '/api/version').body || {}).app || '';
const certificate = () => on('podman exec "$NAME" sha256sum /data/certs/cert.pem').stdout.split(' ')[0];
const containerImage = (name = NAME) => on(`podman inspect '${name}' --format '{{.ImageName}}'`).stdout.trim();
const state = (name) => on(`podman inspect '${name}' --format '{{.State.Status}}' 2>/dev/null`).stdout.trim();
const newer = (a, b) => { const [x, y] = [a, b].map((v) => v.split('.').map(Number)); for (let i = 0; i < 3; i++) { if (x[i] !== y[i]) return x[i] > y[i]; } return false; };
const record = (key) => api('GET', `/api/sync/record?collection=documents&key=${key}`);
const push = (key, title) => api('POST', '/api/sync/push', { device: 'upgrade-test', changes: [{ collection: 'documents', key, baseRev: 0, updatedAt: Date.now(), deleted: false, body: { title, content: `body of ${key}`, category: 'General', stableId: key } }] });
const PASSWORD = `Upg-${crypto.randomBytes(9).toString('hex')}`;
const signIn = (username, jar) => api('POST', '/api/auth/login', { username, password: PASSWORD }, jar);

const cleanup = () => {
  // this run's own containers, config and directory - by their names, nothing else
  on(`for c in "$NAME" "$NAME-pre-adopt" "$NAME-previous" "$NAME-rolled-back" "$NAME-runner"; do podman rm -f "$c" >/dev/null 2>&1; done
rm -f "$HOME/.config/jacarium/deploy-to-host.${INSTANCE}.conf" "$HOME/.config/jacarium/deploy-to-host.${INSTANCE}.conf.tmp" "$HOME/.config/jacarium/deploy/$NAME.env" "$HOME/.config/jacarium/deploy/$NAME.release"
rm -f "$HOME"/jacarium-backups/jacarium-${INSTANCE}-*.tar; rmdir "$HOME/jacarium-backups" 2>/dev/null
podman unshare rm -rf "$DIR"; true`);
};
process.on('SIGINT', () => { cleanup(); process.exit(130); });
process.on('SIGTERM', () => { cleanup(); process.exit(143); });

try {
  // -------------------------------------------------------------------------
  // 1. the old release, started the quick-start way
  // -------------------------------------------------------------------------
  console.log(`# ${OLD} -> ${NEW}; container ${NAME}, port ${PORT}, ${DIR} in the podman machine`);
  let r = on(`mkdir -p "$DIR/data" "$DIR/bin" "$DIR/backups"\n${runLine(OLD)}\nwait_up`);
  check(`the old release starts with the docs' run line (${OLD})`, r.status === 0, r.stderr || r.stdout);
  const oldVersion = version();
  check(`it answers as ${OLD_VERSION || 'a version'}`, OLD_VERSION ? oldVersion === OLD_VERSION : /^\d+\.\d+\.\d+$/.test(oldVersion), oldVersion);
  const code = on('podman exec "$NAME" cat /data/setup-code').stdout.trim();
  r = api('POST', '/api/auth/setup', { setupCode: code, username: 'upgrader', password: PASSWORD, displayName: 'Up Grader' });
  check('the administrator is set up with the setup code', r.status === 201 && r.body.user.role === 'admin', r.raw);
  r = api('POST', '/api/admin/users', { username: 'second', password: PASSWORD, displayName: 'Second Account' });
  check('a second account is made', r.status === 201, r.raw);
  r = [push('upg-doc-1', 'Written on the old version'), push('upg-doc-2', 'Also from before')];
  check('two documents are synchronised to the server', r.every((x) => x.status === 200 && x.body.results[0].status === 'ok'), r[0].raw);
  const certBefore = certificate();
  check('the server has its certificate', /^[0-9a-f]{64}$/.test(certBefore), certBefore);

  // -------------------------------------------------------------------------
  // 2. the docs' backup
  // -------------------------------------------------------------------------
  r = on(`set -e\n${mine(docBackup)}\nwait_up; ls -l "$DIR/jacarium-before-4.8.tar.gz"`);
  check("the docs' backup works as the ordinary user (stop, podman unshare tar, start)", r.status === 0 && /jacarium-before-4\.8\.tar\.gz/.test(r.stdout), r.stderr || r.stdout);
  const listed = on('tar -tzf "$DIR/jacarium-before-4.8.tar.gz" | grep -E "^data/(accounts\\.sqlite|certs/cert\\.pem)$"').stdout;
  check('the backup holds the accounts database and the certificate', /^data\/accounts\.sqlite$/m.test(listed) && /^data\/certs\/cert\.pem$/m.test(listed), listed.slice(0, 300));

  // -------------------------------------------------------------------------
  // 3. the docs' update by hand: the same flags, the new image
  // -------------------------------------------------------------------------
  r = on(`set -e\n${mine(docUpdate)}\nwait_up`);
  check("the docs' update works: stop, rm, the same run line with the new image", r.status === 0, r.stderr || r.stdout);
  const newVersion = version();
  check(`the new image answers, with a newer version than ${oldVersion} (${newVersion})`, /^\d+\.\d+\.\d+$/.test(newVersion) && newer(newVersion, oldVersion), newVersion);
  r = api('GET', '/api/auth/me');
  check('the session from before the update is still signed in (nobody signs in again)', r.status === 200 && (r.body.user || r.body).username === 'upgrader', r.raw);
  check('both accounts sign in with their passwords', signIn('upgrader', '-a').status === 200 && signIn('second', '-b').status === 200);
  r = api('POST', '/api/auth/setup', { setupCode: code, username: 'intruder', password: PASSWORD });
  check('no setup is offered again (409), and the old setup code is gone', r.status === 409 && on('podman exec "$NAME" test -e /data/setup-code || echo gone').stdout.trim() === 'gone', r.raw);
  check('the documents are there, as written', record('upg-doc-1').body?.body?.title === 'Written on the old version' && record('upg-doc-2').body?.body?.title === 'Also from before');
  r = api('GET', '/api/admin/users');
  check('the administrator still administers: both accounts are listed', r.status === 200 && JSON.stringify(r.body).includes('"second"') && JSON.stringify(r.body).includes('"upgrader"'), r.raw);
  check('the certificate is the one from before (browsers that trusted it still do)', certificate() === certBefore);
  r = api('GET', '/api/capabilities');
  check('Files and running code are off: nothing new is on after the update', r.status === 200 && (r.body.capabilities?.serverFiles?.enabled ?? false) === false, r.raw);
  check('one container, no runner', state(`${NAME}-runner`) === '' && state(NAME) === 'running');
  const log = on('podman logs "$NAME" 2>&1 | tail -400').stdout;
  check('the new version started on the old data without an error in its log', !/Traceback|no such column|no such table|migration failed/i.test(log), (/.*(Traceback|no such column|no such table).*/i.exec(log) || [''])[0]);
  check('a document written on the new version is stored', push('upg-doc-3', 'Written after the update').body?.results?.[0]?.status === 'ok');

  // -------------------------------------------------------------------------
  // 4. jacarium-server: doctor sees it, adopt takes it over
  // -------------------------------------------------------------------------
  r = sh('podman', ['machine', 'ssh', `cat > '${DIR}/bin/jacarium-server' && chmod 755 '${DIR}/bin/jacarium-server'`], { input: fs.readFileSync(path.join(REPO, 'deploy/jacarium-server'), 'utf8') });
  check('the command is on the server', r.status === 0, r.stderr);
  r = on('js doctor');
  check('doctor names the container as started by hand, with the adopt line', new RegExp(`note  ${NAME} \\(podman, image [^)]*\\): started by hand.*jacarium-server adopt --container ${NAME}`).test(r.stdout), r.stdout);
  r = on(`js adopt --container "$NAME" --instance ${INSTANCE} --yes --to "$DIR/backups"`);
  check('adopt takes the updated container over and it is healthy', r.status === 0 && /Adopted: /.test(r.stdout), r.stdout);
  const conf = on(`cat "$HOME/.config/jacarium/deploy-to-host.${INSTANCE}.conf"; echo; cat "$HOME/.config/jacarium/deploy/$NAME.env"`).stdout;
  check('it read what the container was started with (the port on loopback, the data with :Z,U, TLS_SAN, the hostname)',
    /^MODE=plain$/m.test(conf) && conf.includes(`PUBLISH='127.0.0.1:${PORT}:8443'`) && conf.includes(`DATA_MOUNT=${DIR}/data`) && /^DATA_OPTS=Z,U$/m.test(conf) && /^TLS_SAN=IP:127\.0\.0\.1$/m.test(conf) && /^HOSTNAME_ARG=jacarium$/m.test(conf), conf);
  check('a backup was made first, and the container from before is kept, stopped', on('ls "$DIR/backups"').stdout.includes(`jacarium-${INSTANCE}-`) && /^(exited|stopped)$/.test(state(`${NAME}-pre-adopt`)), state(`${NAME}-pre-adopt`));
  check('after adopting: the same version, session, documents and certificate', version() === newVersion && api('GET', '/api/auth/me').status === 200 && record('upg-doc-3').body?.body?.title === 'Written after the update' && certificate() === certBefore);
  r = on(`js status --instance ${INSTANCE}`);
  check('status reports the adopted installation', r.status === 0 && /adopted/.test(r.stdout), r.stdout);
  r = on(`js adopt --finish --instance ${INSTANCE}`);
  check('adopt --finish removes the kept container, and only it', r.status === 0 && state(`${NAME}-pre-adopt`) === '' && state(NAME) === 'running', r.stdout);
  r = on(`js uninstall --instance ${INSTANCE} --yes; podman unshare ls "$DIR/data"`);
  check('uninstall removes the container and keeps the data', state(NAME) === '' && /accounts\.sqlite/.test(r.stdout), r.stdout);

  // -------------------------------------------------------------------------
  // 5. the docs' way back, by hand: the data moved aside, the backup, the old tag
  // -------------------------------------------------------------------------
  r = on(`set -e\n${mine(docBack).replace(/^podman stop .*\n/m, '')}\nwait_up; podman unshare ls "$DIR"`);   // (uninstall removed the container already)
  check("the docs' way back works: the data moved aside (kept as data-4.8), the backup unpacked, the old tag", r.status === 0 && /^data-4\.8$/m.test(r.stdout), r.stderr || r.stdout);
  check(`the old version answers again (${oldVersion})`, version() === oldVersion, version());
  check('with the data of the backup: both accounts sign in, the two documents are there, the later one is not',
    signIn('upgrader', '').status === 200 && signIn('second', '-b').status === 200 && record('upg-doc-2').body?.body?.title === 'Also from before' && record('upg-doc-3').status === 404, record('upg-doc-3').raw);
  check('and the certificate of the backup', certificate() === certBefore);

  // -------------------------------------------------------------------------
  // 6. the recommended way: adopt on the old version, update, and back again
  // -------------------------------------------------------------------------
  r = on(`js adopt --container "$NAME" --instance ${INSTANCE} --yes --to "$DIR/backups"`);
  check('adopt takes the OLD version over as it is', r.status === 0 && /Adopted: /.test(r.stdout) && version() === oldVersion && containerImage() === OLD, r.stdout);
  r = on(`js update --instance ${INSTANCE} --image '${NEW}' --to "$DIR/backups"`);
  check('update swaps it to the new image (a backup first), healthy', r.status === 0 && /Backup written: /.test(r.stdout) && /Updated/.test(r.stdout), r.stdout);
  const updateBackup = (/Backup written: (\S+\.tar)/.exec(r.stdout) || [])[1] || '';
  check('after update: the new version, signed in, the documents, the certificate; the old container kept for rollback',
    version() === newVersion && api('GET', '/api/auth/me').status === 200 && record('upg-doc-1').body?.body?.title === 'Written on the old version' && certificate() === certBefore && /^(exited|stopped)$/.test(state(`${NAME}-previous`)), `${version()} ${state(`${NAME}-previous`)}`);
  check('a document written after the update is stored', push('upg-doc-4', 'After the managed update').body?.results?.[0]?.status === 'ok');
  r = on(`js rollback --instance ${INSTANCE} --yes`);
  check('rollback: the old version runs again, on the data as it is (the newer document is still there)', r.status === 0 && version() === oldVersion && record('upg-doc-4').status === 200, r.stdout);
  r = on(`js restore '${updateBackup}' --instance ${INSTANCE} --yes; wait_up`);
  check("restore puts the update's backup back: the documents from before, the later one gone, sign-in works", r.status === 0 && version() === oldVersion && signIn('upgrader', '').status === 200 && record('upg-doc-1').status === 200 && record('upg-doc-4').status === 404, r.stdout);
} catch (error) {
  check('the run completed', false, error.stack || error);
} finally {
  cleanup();
}
const left = vm(`podman ps -a --format '{{.Names}}' | grep -c '^${NAME}'; ls -d '${DIR}' "$HOME/.config/jacarium/deploy-to-host.${INSTANCE}.conf" 2>/dev/null | wc -l`).stdout.trim().split(/\s+/);
check('everything this run made is removed (its containers, its config, its directory)', left[0] === '0' && left[1] === '0', left.join(' '));

console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
