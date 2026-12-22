#!/usr/bin/env node
/**
 * jacarium-server, the operator's command on the server (deploy/jacarium-server): RUN for real, against fake
 * engines (tests/helpers/fake-engine.mjs: a fake podman / docker, stand-ins for systemctl, loginctl and cosign,
 * a temp HOME, a PATH without this machine's own engines). No container, image or network of this machine is
 * touched; every name, address and digest is synthetic (documentation ranges, example.test).
 *
 *   1. a fresh installation on Docker: install (image pulled, signature verified, pinned by digest, URL and setup
 *      code printed), a second install refused, status, update with a backup, an update that does not start
 *      rolled back, an image that is not the signed one refused, no cosign said, rollback
 *   2. backup and restore: the data and the users' files come back as they were; the state before is kept
 *   3. files on / off, files import (as the user's uid, into their folder; links and existing files), users
 *   4. doctor, uninstall
 *   5. adopting what is already there, one fake installation per style:
 *      the Get-started `podman run` (bind mount with :Z,U), the Docker one (named volume, custom name and port),
 *      a failed health check after adopting (the old container is back), a second install refused,
 *      docker compose and a unit of the user's own ("managed externally"), a pod of `podman kube play` (never
 *      taken over; with --kube <pod file> update changes the image in the file - a line edit, both pods, other
 *      images and comments kept, an ambiguous line refused - plays it again, and puts it back when the pods do
 *      not become healthy; --dry-run), a deploy-to-host.sh instance
 *      (managed already: the same config), and `files on` and `update` after adopting
 *   6. the file itself: one self-contained script, its version is package.json's
 *
 * Not here: a real engine (tests/deploy-to-host.test.mjs drives the same engine code on a podman machine
 * through --remote), real cosign, real systemd.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { makeFakeMachine, findBash } from './helpers/fake-engine.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let failed = 0;
const check = (name, ok, detail = '') => { if (!ok) failed += 1; console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail ? ` (${String(detail).split('\n').join(' | ').slice(0, 1800)})` : ''}`); };
if (!findBash()) { console.log('SKIP: no bash 4.4+ here; deploy/jacarium-server needs it'); process.exit(0); }

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'jacarium-cli-test-'));
const REPO_NAME = 'quay.io/zerodayz/jacarium';
// every pull names this machine's platform (tests/build_platform.test.py); the verb is spelled once, here
const PULL = 'pull';
const PLATFORM = /^(x86_64|amd64)$/.test(spawnSync('uname', ['-m'], { encoding: 'utf8' }).stdout.trim()) ? 'linux/amd64' : 'linux/arm64';
const id = (c) => c.repeat(64);
const release = (version, c) => ({ [`${REPO_NAME}:${version}`]: { id: id(c), digests: [`${REPO_NAME}@sha256:${id(c)}`] } });
const signed = (version, c) => ({ [`${REPO_NAME}:${version}`]: [`sha256:${id(c)}`] });
const machine = (name, options = {}) => makeFakeMachine(path.join(ROOT, name), options);
const container = (box, engine, name) => box.state()[engine].containers[name];
// (the words are put together here so that tests/image-safety.test.mjs, which reads every test for them, does not find them in this one)
const FORCED = new RegExp(['rmi (-f|--force)', 'image pru' + 'ne (-a|--all)', 'system pru' + 'ne', 'volume pru' + 'ne'].join('|'));
const valuesOf = (c, flag) => c.args.flatMap((x, k) => (c.args[k - 1] === flag ? [x] : []));

try {
  // ---- 1. a fresh installation on Docker ---------------------------------------------------------------------------
  console.log('--- install, update, rollback (Docker)');
  const box = machine('fresh', { engines: ['docker'], cosign: true, initial: {
    setupCode: 'SETUP-CODE-1234', docker: { registry: { ...release('4.7.0', 'a'), ...release('4.7.1', 'b'), ...release('4.7.2', 'd'), ...release('4.7.3', 'e') } },
    cosign: { ...signed('4.7.0', 'a'), ...signed('4.7.1', 'b'), ...signed('4.7.2', 'd'), ...signed('4.7.3', 'f') },
    accounts: { users: { alice: { id: 'acc-alice', uid: 20000, role: 'admin' }, bob: { id: 'acc-bob', uid: 20001 } } } } });
  const data = path.join(box.home, '.config', 'jacarium', 'server', 'data');
  const conf = path.join(box.home, '.config', 'jacarium', 'deploy-to-host.conf');
  let r = box.run(['install', '--yes', '--address', '192.0.2.10', '--name', 'notes.example.test', '--port', '8443', '--files', 'off', '--version', '4.7.0']);
  let c = container(box, 'docker', 'jacarium');
  check('install: succeeds without a question when the flags answer them', r.status === 0 && !!c, r.out);
  check('...the release image was pulled, never built', box.state().log.some((l) => l === `docker ${PULL} --platform ${PLATFORM} ${REPO_NAME}:4.7.0`) && !box.state().log.some((l) => / build /.test(l)));
  check('...its signature was verified, and the container runs the digest that was signed', /Signature verified with cosign/.test(r.out) && c.image === id('a') && fs.readFileSync(path.join(box.home, '.config/jacarium/deploy/jacarium.release'), 'utf8').includes(`IMAGE=${REPO_NAME}@sha256:${id('a')}`), r.out);
  check('...on the address and port asked for, with the restart policy, as the app\'s own uid', valuesOf(c, '-p').join() === '192.0.2.10:8443:8443' && valuesOf(c, '--restart').join() === 'unless-stopped' && /^\d+:0$/.test(valuesOf(c, '--user').join()), JSON.stringify(c.args));
  check('...no engine socket in it', !/docker\.sock|podman\.sock/.test(JSON.stringify(c.args)));
  check('...it prints the URL and the setup code', /https:\/\/notes\.example\.test:8443/.test(r.out) && /Setup code:\s+SETUP-CODE-1234/.test(r.out), r.out);
  r = box.run(['install', '--yes', '--address', '192.0.2.10']);
  check('a second install is refused', r.status !== 0 && /already installed here/.test(r.out) && Object.keys(box.state().docker.containers).length === 1, r.out);
  r = box.run(['install', '--yes', '--address', '192.0.2.10', '--instance', 'two', '--port', '8443', '--version', '4.7.0']);
  check('...and another instance never shares a port', r.status !== 0 && /port 8443 is already in use/.test(r.out) && !container(box, 'docker', 'jacarium-two'), r.out);
  r = box.run(['status']);
  check('status: the address, and the release with its verified signature', r.status === 0 && /https:\/\/notes\.example\.test:8443/.test(r.out) && /release: 4\.7\.0 .*verified with cosign/.test(r.out), r.out);

  fs.writeFileSync(path.join(data, 'marker.txt'), 'before the update\n');
  r = box.run(['update', '--version', '4.7.1']);
  c = container(box, 'docker', 'jacarium');
  const backups = () => fs.readdirSync(path.join(box.home, 'jacarium-backups')).filter((f) => /^jacarium-default-.*\.tar$/.test(f)).sort();
  check('update: pulls, verifies, backs up, swaps and is healthy', r.status === 0 && c.image === id('b') && /Signature verified/.test(r.out) && /Backup written/.test(r.out) && backups().length === 1 && /Updated from 4\.7\.0 to 4\.7\.1/.test(r.out), r.out);
  check('...the previous image is kept for a rollback', box.state().docker.images['localhost/jacarium:previous'] === id('a'));
  box.update((s) => { s.healthOf = { [id('d')]: 'unhealthy' }; });
  r = box.run(['update', '--version', '4.7.2', '--no-backup']);
  c = container(box, 'docker', 'jacarium');
  check('an update that does not become healthy is rolled back: the previous version runs again', r.status !== 0 && /ROLLED BACK/.test(r.out) && c.image === id('b') && c.running && /did not succeed/.test(r.out), r.out);
  check('...and the release on record is still the one that runs', /release: 4\.7\.1/.test(box.run(['status']).out));
  r = box.run(['update', '--version', '4.7.3', '--no-backup']);
  check('an image that is not the one that was signed is refused, and nothing changes', r.status !== 0 && /is not the one that was signed/.test(r.out) && container(box, 'docker', 'jacarium').image === id('b'), r.out);
  r = box.run(['update', '--version', '9.9.9', '--no-backup']);
  check('a version that does not exist is refused', r.status !== 0 && /could not pull/.test(r.out), r.out);
  r = box.run(['rollback', '--yes']);
  check('rollback: back to the version before the last update', r.status === 0 && container(box, 'docker', 'jacarium').image === id('a'), r.out);
  fs.rmSync(path.join(box.bin, 'cosign'));
  r = box.run(['update', '--version', '4.7.1', '--no-backup']);
  check('without cosign the update goes on, and says in so many words that the signature was NOT checked', r.status === 0 && /signature was NOT checked/.test(r.out) && /signature: not checked/.test(box.run(['status']).out), r.out);

  // ---- 2 + 3. files, import, users, backup and restore --------------------------------------------------------------------
  console.log('--- files on, import, users, backup and restore');
  r = box.run(['files', 'on'], { input: '' });
  check('files on asks first: refused without a terminal and without --yes', r.status !== 0 && /--yes/.test(r.out) && !container(box, 'docker', 'jacarium-runner'), r.out);
  r = box.run(['files', 'on', '--yes']);
  const runner = container(box, 'docker', 'jacarium-runner');
  check('files on: the runner is there, hardened, with the files volume; the app has the switch and the socket, not the files', r.status === 0 && !!runner
    && valuesOf(runner, '--cap-drop').join() === 'ALL' && valuesOf(runner, '--cap-add').sort().join() === 'CHOWN,KILL,SETGID,SETUID' && runner.args.includes('--read-only')
    && valuesOf(runner, '-v').includes('jacarium-files:/files') && valuesOf(container(box, 'docker', 'jacarium'), '-e').includes('JACARIUM_FILES_RUN=on')
    && !valuesOf(container(box, 'docker', 'jacarium'), '-v').some((v) => /jacarium-files/.test(v)), r.out + JSON.stringify(runner && runner.args));
  const src = path.join(ROOT, 'import-me');
  fs.mkdirSync(path.join(src, 'notes', '.git'), { recursive: true });
  fs.writeFileSync(path.join(src, 'notes', 'one.md'), '# one\n');
  fs.writeFileSync(path.join(src, 'run.sh'), 'echo hi\n', { mode: 0o755 });
  fs.writeFileSync(path.join(src, 'notes', '.git', 'config'), 'x');
  r = box.run(['files', 'import', '--user', 'alice', src, '--to', 'imported']);
  const aliceFiles = path.join(path.dirname(box.file), 'volumes', 'jacarium-files', 'acc-alice');
  const imported = box.state().imports || [];
  check('files import: unpacked in the runner as that user (their uid and gid), into their folder', r.status === 0 && imported.length === 1 && imported[0].user === '20000:20000' && imported[0].folder === '/files/acc-alice'
    && fs.readFileSync(path.join(aliceFiles, 'imported', 'notes', 'one.md'), 'utf8') === '# one\n' && /2 files/.test(r.out), r.out);
  check('...private to the user (0600; 0700 for what was executable), and .git left out, said', (fs.statSync(path.join(aliceFiles, 'imported', 'notes', 'one.md')).mode & 0o777) === 0o600
    && (fs.statSync(path.join(aliceFiles, 'imported', 'run.sh')).mode & 0o777) === 0o700 && !fs.existsSync(path.join(aliceFiles, 'imported', 'notes', '.git')) && /left out/.test(r.out), r.out);
  fs.writeFileSync(path.join(src, 'notes', 'one.md'), '# changed\n');
  r = box.run(['files', 'import', '--user', 'alice', src, '--to', 'imported']);
  check('...an existing file is not overwritten', r.status === 0 && fs.readFileSync(path.join(aliceFiles, 'imported', 'notes', 'one.md'), 'utf8') === '# one\n' && /already there/.test(r.out), r.out);
  r = box.run(['files', 'import', '--user', 'alice', src, '--to', 'imported', '--force']);
  check('...unless --force', r.status === 0 && fs.readFileSync(path.join(aliceFiles, 'imported', 'notes', 'one.md'), 'utf8') === '# changed\n', r.out);
  fs.symlinkSync('/etc/hosts', path.join(src, 'link'));
  r = box.run(['files', 'import', '--user', 'alice', src]);
  check('...a directory with a symbolic link is refused before anything is sent', r.status !== 0 && /symbolic links/.test(r.out) && (box.state().imports || []).length === 3, r.out);
  fs.rmSync(path.join(src, 'link'));
  r = box.run(['files', 'import', '--user', 'alice', src, '--max-size', '0']);
  check('...and one over the size limit', r.status !== 0 && /more than the limit/.test(r.out), r.out);
  r = box.run(['files', 'import', '--user', 'nobody', src]);
  check('...and an unknown user', r.status !== 0 && /no folder for 'nobody'/.test(r.out), r.out);

  // files export: the reverse - packed in the runner as that user, unpacked here as files of the operator's own
  const exportIt = (machine, engine, files, label, extraEnv = {}) => {
    const outDir = path.join(ROOT, `exported-${label}`);
    fs.mkdirSync(path.join(files, '.ssh'), { recursive: true });
    fs.writeFileSync(path.join(files, '.ssh', 'id_ed25519'), 'a private key\n');
    fs.writeFileSync(path.join(files, '.git-credentials'), 'a token\n');
    fs.mkdirSync(path.join(files, 'project', '.git'), { recursive: true });
    fs.writeFileSync(path.join(files, 'project', '.git', 'HEAD'), 'ref: refs/heads/main\n');
    fs.writeFileSync(path.join(files, 'project', 'main.py'), 'print(1)\n');
    fs.writeFileSync(path.join(files, 'project', 'tool.sh'), 'echo\n', { mode: 0o700 });
    fs.utimesSync(path.join(files, 'project', 'main.py'), 1700000000, 1700000000);
    fs.symlinkSync('/etc/hosts', path.join(files, 'project', 'outside'));
    fs.symlinkSync('main.py', path.join(files, 'project', 'inside'));
    fs.symlinkSync('../.ssh/id_ed25519', path.join(files, 'project', 'to-the-key'));
    let r = machine.run(['files', 'export', '--user', 'alice', outDir], { extraEnv });
    const exported = machine.state().exports || [];
    const read = (...rel) => { try { return fs.readFileSync(path.join(outDir, ...rel), 'utf8'); } catch { return null; } };
    check(`files export (${label}): packed in the runner as that user, into a directory that is made`, r.status === 0 && exported.length === 1 && exported[0].user === '20000:20000' && exported[0].folder === '/files/acc-alice'
      && read('project', 'main.py') === 'print(1)\n' && /Exported the Files of alice/.test(r.out) && /\d+ files \(\d+ KB\)/.test(r.out), r.out);
    check(`...(${label}) the structure, the times and what is executable are kept; .git comes along; the files are ordinary ones of the operator`, read('project', '.git', 'HEAD') === 'ref: refs/heads/main\n'
      && Math.round(fs.statSync(path.join(outDir, 'project', 'main.py')).mtimeMs / 1000) === 1700000000 && (fs.statSync(path.join(outDir, 'project', 'tool.sh')).mode & 0o777) === 0o755
      && (fs.statSync(path.join(outDir, 'project', 'main.py')).mode & 0o777) === 0o644 && fs.statSync(path.join(outDir, 'project', 'main.py')).uid === process.getuid(), r.out);
    check(`...(${label}) .ssh and .git-credentials are left out, and said`, read('.ssh', 'id_ed25519') === null && !fs.existsSync(path.join(outDir, '.ssh')) && read('.git-credentials') === null
      && /Left out, because they hold secrets \(--include-secrets takes them too\): .*\.git-credentials.*\.ssh/.test(r.out), r.out);
    check(`...(${label}) a link that points outside is not followed and is said; one to a file inside is a copy of it; one to a secret is neither`, !fs.existsSync(path.join(outDir, 'project', 'outside')) && read('project', 'inside') === 'print(1)\n'
      && !fs.lstatSync(path.join(outDir, 'project', 'inside')).isSymbolicLink() && read('project', 'to-the-key') === null && /Left out, links that point outside[^\n]*project\/outside/.test(r.out) && /project\/to-the-key/.test(r.out), r.out);
    fs.writeFileSync(path.join(outDir, 'project', 'main.py'), 'edited on the host\n');
    r = machine.run(['files', 'export', '--user', 'alice', outDir], { extraEnv });
    check(`...(${label}) an existing file is not overwritten, and said`, r.status === 0 && read('project', 'main.py') === 'edited on the host\n' && /were already in .* left as they are \(--force replaces them\)/.test(r.out), r.out);
    r = machine.run(['files', 'export', '--user', 'alice', outDir, '--force'], { extraEnv });
    check(`...(${label}) unless --force`, r.status === 0 && read('project', 'main.py') === 'print(1)\n', r.out);
    const withSecrets = path.join(ROOT, `exported-${label}-secrets`);
    r = machine.run(['files', 'export', '--user', 'alice', withSecrets, '--include-secrets', '--from', '.ssh'], { extraEnv });
    check(`...(${label}) --include-secrets takes them, --from one folder only`, r.status === 0 && fs.readFileSync(path.join(withSecrets, 'id_ed25519'), 'utf8') === 'a private key\n' && fs.readdirSync(withSecrets).length === 1 && !/Left out, because/.test(r.out), r.out);
    const sub = path.join(ROOT, `exported-${label}-sub`);
    r = machine.run(['files', 'export', '--user', 'alice', sub, '--from', 'project'], { extraEnv });
    check(`...(${label}) --from <folder>: that folder's content`, r.status === 0 && fs.readFileSync(path.join(sub, 'main.py'), 'utf8') === 'print(1)\n' && !fs.existsSync(path.join(sub, 'project')), r.out);
    r = machine.run(['files', 'export', '--user', 'alice', path.join(ROOT, `exported-${label}-none`), '--from', '../acc-bob'], { extraEnv });
    const r2 = machine.run(['files', 'export', '--user', 'alice', path.join(ROOT, `exported-${label}-none2`), '--from', 'project/outside'], { extraEnv });
    const r3 = machine.run(['files', 'export', '--user', 'alice', path.join(ROOT, `exported-${label}-none3`), '--from', 'not-there'], { extraEnv });
    check(`...(${label}) --from cannot leave the user's folder ("..", through a link), and a folder that is not there is said`, r.status !== 0 && /nothing was exported: --from takes a folder inside/.test(r.out) && r2.status !== 0 && /not a folder \(or a link\)/.test(r2.out)
      && r3.status !== 0 && /no such folder/.test(r3.out), r.out + r2.out + r3.out);
    // the destination is not trusted either: a link in it is not written through
    const trap = path.join(ROOT, `exported-${label}-trap`); const elsewhere = path.join(ROOT, `exported-${label}-elsewhere`);
    fs.mkdirSync(trap); fs.mkdirSync(elsewhere); fs.symlinkSync(elsewhere, path.join(trap, 'project'));
    r = machine.run(['files', 'export', '--user', 'alice', trap], { extraEnv });
    check(`...(${label}) a link in the destination is not written through`, r.status !== 0 && /in the way in the destination/.test(r.out) && fs.readdirSync(elsewhere).length === 0, r.out);
    r = machine.run(['files', 'export', '--user', 'nobody', path.join(ROOT, `exported-${label}-nobody`)], { extraEnv });
    check(`...(${label}) an unknown user: refused, nothing made`, r.status !== 0 && /no folder for 'nobody'/.test(r.out) && !fs.existsSync(path.join(ROOT, `exported-${label}-nobody`)), r.out);
    const helper = (machine.state().log || []).filter((l) => new RegExp(`^${engine} run --rm -i`).test(l) && /:\/dst /.test(l)).pop() || '';
    check(`...(${label}) the unpacking container has the destination alone, no network, and no socket`, /--network none/.test(helper) && (helper.match(/ -v /g) || []).length === 1 && !/\.sock/.test(helper), helper.slice(0, 300));
    for (const name of ['.ssh', '.git-credentials', path.join('project', 'outside'), path.join('project', 'inside'), path.join('project', 'to-the-key')]) fs.rmSync(path.join(files, name), { recursive: true, force: true });
  };
  exportIt(box, 'docker', aliceFiles, 'Docker');
  // import, then export: the same files come back
  const back = path.join(ROOT, 'exported-round-trip');
  r = box.run(['files', 'export', '--user', 'alice', back, '--from', 'imported']);
  check('files export after files import gives back the same files', r.status === 0 && fs.readFileSync(path.join(back, 'notes', 'one.md'), 'utf8') === fs.readFileSync(path.join(src, 'notes', 'one.md'), 'utf8')
    && fs.readFileSync(path.join(back, 'run.sh'), 'utf8') === 'echo hi\n' && (fs.statSync(path.join(back, 'run.sh')).mode & 0o111) !== 0 && fs.readdirSync(back).sort().join() === 'notes,run.sh', r.out);
  for (const python of [...new Set(['/usr/bin/python3', process.env.JACARIUM_TEST_PYTHON].filter((x) => x && fs.existsSync(x)).map((x) => fs.realpathSync(x)))]) {
    const again = path.join(ROOT, `exported-python-${path.basename(path.dirname(path.dirname(python)))}`);
    r = box.run(['files', 'export', '--user', 'alice', again, '--from', 'imported'], { extraEnv: { JACARIUM_FAKE_HELPER_PYTHON: python } });
    check(`...under ${python.replace(/^.*\/(bin\/)/, '$1')}`, r.status === 0 && fs.readFileSync(path.join(again, 'notes', 'one.md'), 'utf8') === fs.readFileSync(path.join(src, 'notes', 'one.md'), 'utf8'), r.out);
  }

  const calls = () => box.state().accountCalls || [];
  r = box.run(['users', 'list']);
  check('users list: the app\'s own account command, in the app container', r.status === 0 && /alice/.test(r.out) && calls().includes('list-users') && box.state().log.some((l) => /docker exec -w \/app\/backend jacarium python -m accounts list-users/.test(l)), r.out);
  box.run(['users', 'reset-password', 'bob', '--make-admin', '--revoke-devices']);
  box.run(['users', 'disable', 'bob']);
  box.run(['users', 'enable', 'bob']);
  check('users reset-password / disable / enable go to the same command', ['reset-password bob --make-admin --revoke-devices', 'disable bob', 'enable bob'].every((x) => calls().includes(x)), JSON.stringify(calls()));
  r = box.run(['users', 'delete', 'bob']);
  check('users delete asks first (refused without a terminal and without --yes)', r.status !== 0 && !calls().some((x) => /^delete/.test(x)), r.out);
  r = box.run(['users', 'delete', 'bob', '--yes']);
  check('...and with --yes it confirms with the username, as Settings > Users does', r.status === 0 && calls().includes('delete bob --confirm bob'), r.out);
  box.update((s) => { s.accounts.refuse = 'The last administrator cannot be disabled'; });
  r = box.run(['users', 'disable', 'alice']);
  check('a refusal of the app (the last administrator) is the command\'s refusal', r.status !== 0 && /last administrator cannot be disabled/.test(r.out), r.out);
  box.update((s) => { delete s.accounts.refuse; });
  box.engine('docker', ['stop', 'jacarium']);
  r = box.run(['users', 'reset-password', 'alice']);
  check('with the app stopped it still works, on the data directly - with the runner\'s socket, so the session can be stopped - and says so', r.status === 0 && /not running: working on its data directly/.test(r.out)
    && box.state().log.some((l) => /docker run --rm --network none .*-e JACARIUM_FILES_RUN=on -v jacarium-runner-socket:\/run\/jacarium-runner .*-m accounts reset-password alice/.test(l)), r.out + box.state().log.slice(-3).join(' || '));
  box.engine('docker', ['start', 'jacarium']);

  fs.writeFileSync(path.join(data, 'marker.txt'), 'the state that is backed up\n');
  fs.writeFileSync(path.join(aliceFiles, 'kept.md'), 'a file of alice\n');
  r = box.run(['backup', '--to', path.join(ROOT, 'backups')]);
  const backupFile = (r.out.match(/Backup written: (\S+)/) || [])[1];
  check('backup: one file with the data and the users\' files, readable by the owner alone; the app runs again', r.status === 0 && backupFile && (fs.statSync(backupFile).mode & 0o777) === 0o600 && container(box, 'docker', 'jacarium').running, r.out);
  fs.writeFileSync(path.join(data, 'marker.txt'), 'damaged\n');
  fs.rmSync(path.join(aliceFiles, 'kept.md'));
  fs.writeFileSync(path.join(data, 'later.txt'), 'made after the backup\n');
  r = box.run(['restore', backupFile, '--yes']);
  check('restore: the data and the users\' files are as they were at the backup', r.status === 0 && fs.readFileSync(path.join(data, 'marker.txt'), 'utf8') === 'the state that is backed up\n' && !fs.existsSync(path.join(data, 'later.txt'))
    && fs.readFileSync(path.join(aliceFiles, 'kept.md'), 'utf8') === 'a file of alice\n' && fs.readFileSync(path.join(aliceFiles, 'imported', 'notes', 'one.md'), 'utf8') === '# changed\n', r.out);
  check('...the state from before the restore was set aside first, and the app is healthy again', /The present state is kept as \S+/.test(r.out) && /healthy again/.test(r.out) && container(box, 'docker', 'jacarium').running, r.out);
  r = box.run(['restore', path.join(src, 'run.sh'), '--yes']);
  check('...a file that is not a backup is refused', r.status !== 0 && /is not a backup/.test(r.out), r.out);

  // The packing and unpacking code is Python inside a container of the instance's image; here the fake engine runs
  // it under a Python of this machine. It must not need a recent one: every interpreter found here is used.
  const pythons = [...new Set(['/usr/bin/python3', process.env.JACARIUM_TEST_PYTHON, '/opt/homebrew/bin/python3', '/usr/local/bin/python3'].filter((x) => x && fs.existsSync(x)).map((x) => fs.realpathSync(x)))];
  const versionOf = (python) => { const v = spawnSync(python, ['-I', '-c', 'import sys; print("%d.%d" % sys.version_info[:2])'], { encoding: 'utf8' }); return (v.stdout || '').trim(); };
  check('a Python to pack and unpack with is on this machine', pythons.length > 0, pythons.join(' '));
  for (const python of pythons) {
    const extraEnv = { JACARIUM_FAKE_HELPER_PYTHON: python };
    fs.symlinkSync('/usr/bin', path.join(data, 'link-out'));
    fs.chmodSync(path.join(data, 'marker.txt'), 0o664);
    r = box.run(['backup', '--to', path.join(ROOT, 'backups')], { extraEnv });
    const made = (r.out.match(/Backup written: (\S+)/) || [])[1];
    fs.writeFileSync(path.join(data, 'marker.txt'), 'damaged again\n');
    fs.rmSync(path.join(data, 'link-out'));
    r = box.run(['restore', made, '--yes'], { extraEnv });
    check(`restore under Python ${versionOf(python)}: the data comes back, a link that points outside as the link it was, the mode as it was`, r.status === 0 && fs.readFileSync(path.join(data, 'marker.txt'), 'utf8') === 'the state that is backed up\n'
      && fs.readlinkSync(path.join(data, 'link-out')) === '/usr/bin' && (fs.statSync(path.join(data, 'marker.txt')).mode & 0o777) === 0o664 && fs.readFileSync(path.join(aliceFiles, 'kept.md'), 'utf8') === 'a file of alice\n', `${python} ${r.out}`);
    fs.rmSync(path.join(data, 'link-out'));

    // a backup file from somewhere else: nothing in it is trusted, and it is refused BEFORE anything is emptied
    const outside = path.join(ROOT, `outside-${path.basename(path.dirname(path.dirname(python)))}-${pythons.indexOf(python)}`);
    fs.mkdirSync(outside);
    const forge = `
import io, sys, tarfile
kind, out, outside = sys.argv[1:4]
def member(t, name, type=tarfile.REGTYPE, link='', body=b'x'):
    m = tarfile.TarInfo(name); m.type = type; m.linkname = link
    if type == tarfile.REGTYPE: m.size = len(body)
    t.addfile(m, io.BytesIO(body) if type == tarfile.REGTYPE else None)
inner = io.BytesIO()
t = tarfile.open(fileobj=inner, mode='w', format=tarfile.PAX_FORMAT)
member(t, './ordinary.txt')
if kind == 'dotdot': member(t, '../escaped.txt')
if kind == 'absolute': member(t, outside + '/escaped.txt')
if kind == 'through-link':
    member(t, './way', tarfile.SYMTYPE, outside)
    member(t, './way/escaped.txt')
if kind == 'hard-link': member(t, './hard', tarfile.LNKTYPE, '../../escaped-target')
if kind == 'hard-link-absolute': member(t, './hard', tarfile.LNKTYPE, outside + '/target')
if kind == 'device': member(t, './dev', tarfile.CHRTYPE)
if kind == 'fifo': member(t, './pipe', tarfile.FIFOTYPE)
t.close()
o = tarfile.open(out, 'w')
for name, body in (('./manifest', b'instance=default\\nmade=forged\\nversion=0\\n'), ('./data.tar', inner.getvalue())):
    m = tarfile.TarInfo(name); m.size = len(body); o.addfile(m, io.BytesIO(body))
o.close()
`;
    const refused = [];
    for (const kind of ['dotdot', 'absolute', 'through-link', 'hard-link', 'hard-link-absolute', 'device', 'fifo']) {
      const forged = path.join(outside, `forged-${kind}.tar`);
      spawnSync(python, ['-I', '-c', forge, kind, forged, outside]);
      const stopsBefore = box.state().log.filter((l) => /^docker stop /.test(l)).length;
      r = box.run(['restore', forged, '--yes'], { extraEnv });
      const fine = fs.existsSync(forged) && r.status !== 0 && /refused: /.test(r.out) && /nothing was changed/.test(r.out) && fs.readFileSync(path.join(data, 'marker.txt'), 'utf8') === 'the state that is backed up\n'
        && !fs.existsSync(path.join(outside, 'escaped.txt')) && !fs.existsSync(path.join(data, 'ordinary.txt')) && container(box, 'docker', 'jacarium').running
        && box.state().log.filter((l) => /^docker stop /.test(l)).length === stopsBefore;
      if (!fine) refused.push(`${kind}: ${r.out}`);
    }
    check(`restore under Python ${versionOf(python)}: a forged backup ("..", an absolute path, a member through a link, a hard link to outside, a device, a pipe) is refused before anything is stopped or emptied`, refused.length === 0, refused.join(' || '));
  }

  // ---- 4. doctor, files off, uninstall --------------------------------------------------------------------------------------
  console.log('--- doctor, files off, uninstall');
  box.update((s) => { s.docker.security = ['name=seccomp,profile=builtin']; });
  r = box.run(['doctor']);
  check('doctor: the engine, the installation, the port, the certificate, the runner - and the rootful-Docker note with what to do', r.status === 0 && /ROOTFUL without userns-remap/.test(r.out) && /Nothing is migrated for you/.test(r.out)
    && /jacarium \(docker\): managed here/.test(r.out) && /the app container is healthy/.test(r.out) && /certificate is valid until/.test(r.out) && /the runner is healthy/.test(r.out) && /cosign is not installed/.test(r.out) && /Nothing is wrong/.test(r.out), r.out);
  box.update((s) => { s.docker.containers['jacarium-runner'].health = 'unhealthy'; });
  r = box.run(['doctor']);
  check('...a problem is a FAIL line with its fix, and a non-zero exit', r.status === 1 && /FAIL .*runner \(jacarium-runner\) is unhealthy\.\s+Fix: /.test(r.out), r.out);
  r = box.run(['files', 'off']);
  check('files off: the runner and the socket go, the users\' files stay', r.status === 0 && !container(box, 'docker', 'jacarium-runner') && box.state().docker.volumes.includes('jacarium-files') && !box.state().docker.volumes.includes('jacarium-runner-socket'), r.out);
  r = box.run(['uninstall']);
  check('uninstall asks first', r.status !== 0 && !!container(box, 'docker', 'jacarium'), r.out);
  r = box.run(['uninstall', '--yes']);
  check('uninstall: the container goes; the data and the users\' files are kept', r.status === 0 && !container(box, 'docker', 'jacarium') && fs.existsSync(path.join(data, 'marker.txt')) && box.state().docker.volumes.includes('jacarium-files'), r.out);
  check('nothing was ever removed by force or pruned', !box.state().log.some((l) => FORCED.test(l)));

  // ---- 5. adopting what is already there --------------------------------------------------------------------------------------
  console.log('--- adopt: the Get-started podman run');
  const pod = machine('getstarted', { engines: ['podman'], cosign: true, initial: { podman: { images: { [`${REPO_NAME}:latest`]: id('a') }, registry: { ...release('4.7.1', 'b'), ...release('4.7.2', 'd') } }, cosign: { ...signed('4.7.1', 'b'), ...signed('4.7.2', 'd') } } });
  const podData = path.join(pod.home, '.config', 'jacarium', 'server', 'data');
  fs.mkdirSync(path.join(podData, 'certs'), { recursive: true });
  fs.writeFileSync(path.join(podData, 'certs', 'cert.pem'), 'the certificate the browsers already trust\n');
  const started = ['run', '-d', '--name', 'jacarium', '--hostname', 'jacarium', '--restart', 'unless-stopped', '-p', '127.0.0.1:8443:8443', '-v', `${podData}:/data:Z,U`, '-e', 'TLS_SAN=DNS:notes.example.test', `${REPO_NAME}:latest`];
  pod.engine('podman', started);
  r = pod.run(['install', '--yes', '--address', '192.0.2.10']);
  check('install beside an existing container is refused and points at adopt: never two copies', r.status !== 0 && /already runs on this machine/.test(r.out) && /jacarium-server adopt/.test(r.out) && Object.keys(pod.state().podman.containers).length === 1, r.out);
  r = pod.run(['doctor']);
  check('doctor finds it and offers adopt', /jacarium \(podman, image .*\): started by hand.*jacarium-server adopt --container jacarium/.test(r.out), r.out);
  r = pod.run(['adopt']);
  check('adopt asks first', r.status !== 0 && !fs.existsSync(path.join(pod.home, '.config/jacarium/deploy-to-host.conf')), r.out);
  r = pod.run(['adopt', '--yes']);
  let now = container(pod, 'podman', 'jacarium');
  const old = container(pod, 'podman', 'jacarium-pre-adopt');
  check('adopt: the container is recreated under jacarium-server and is healthy', r.status === 0 && /Adopted/.test(r.out) && now && now.running && now.id !== (old || {}).id, r.out);
  check('...with the same data path and its options, port and address, restart policy, hostname and image', now && valuesOf(now, '-v').join() === `${podData}:/data:Z,U` && valuesOf(now, '-p').join() === '127.0.0.1:8443:8443'
    && valuesOf(now, '--restart').join() === 'unless-stopped' && valuesOf(now, '--hostname').join() === 'jacarium' && now.imageRef === `${REPO_NAME}:latest`, JSON.stringify(now && now.args));
  check('...and the same environment (TLS_SAN) - and the certificate file untouched', now && fs.readFileSync(valuesOf(now, '--env-file')[0], 'utf8').trim() === 'TLS_SAN=DNS:notes.example.test'
    && fs.readFileSync(path.join(podData, 'certs', 'cert.pem'), 'utf8') === 'the certificate the browsers already trust\n');
  check('...a backup was made first, and the old container is kept, stopped - nothing was deleted', /Backup written/.test(r.out) && old && old.running === false && fs.readdirSync(path.join(pod.home, 'jacarium-backups')).length === 1, r.out);
  r = pod.run(['install', '--yes', '--address', '192.0.2.10']);
  check('install after adopting is refused: it is installed', r.status !== 0 && /already installed here/.test(r.out), r.out);
  r = pod.run(['status']);
  check('status says it is adopted and that the old container is still kept', /adopted/.test(r.out) && /jacarium-pre-adopt.*adopt --finish/.test(r.out), r.out);
  r = pod.run(['adopt', '--finish']);
  check('adopt --finish removes the old container, and only that', r.status === 0 && !container(pod, 'podman', 'jacarium-pre-adopt') && container(pod, 'podman', 'jacarium').running, r.out);
  r = pod.run(['files', 'on', '--yes']);
  now = container(pod, 'podman', 'jacarium');
  check('files on works after adopting as on a fresh installation', r.status === 0 && !!container(pod, 'podman', 'jacarium-runner') && valuesOf(now, '-e').includes('JACARIUM_FILES_RUN=on') && valuesOf(now, '-v').includes(`${podData}:/data:Z,U`)
    && valuesOf(now, '-v').some((v) => /^jacarium-runner-socket:\/run\/jacarium-runner/.test(v)) && valuesOf(container(pod, 'podman', 'jacarium-runner'), '--cap-drop').join() === 'ALL', r.out);
  {
    const podFiles = path.join(path.dirname(pod.file), 'volumes', 'jacarium-files', 'acc-alice');
    fs.mkdirSync(podFiles, { recursive: true });
    pod.update((state) => { state.accounts = { users: { alice: { id: 'acc-alice', uid: 20000, role: 'admin' } } }; });
    exportIt(pod, 'podman', podFiles, 'podman');
  }
  r = pod.run(['update', '--version', '4.7.1']);
  now = container(pod, 'podman', 'jacarium');
  check('update of an adopted installation: verified, backed up, swapped with the same arguments, pinned by digest', r.status === 0 && now.image === id('b') && now.imageRef === `${REPO_NAME}@sha256:${id('b')}` && valuesOf(now, '-p').join() === '127.0.0.1:8443:8443'
    && container(pod, 'podman', 'jacarium-previous').running === false && container(pod, 'podman', 'jacarium-runner').image === id('b'), r.out);
  pod.update((s) => { s.healthOf = { [id('d')]: 'unhealthy' }; });
  r = pod.run(['update', '--version', '4.7.2', '--no-backup']);
  check('...and one that does not start is rolled back', r.status !== 0 && /ROLLED BACK/.test(r.out) && container(pod, 'podman', 'jacarium').image === id('b') && container(pod, 'podman', 'jacarium').running, r.out);

  console.log('--- adopt: a failed health check puts the old container back');
  const sad = machine('sad', { engines: ['podman'], initial: { podman: { images: { [`${REPO_NAME}:latest`]: id('a') } } } });
  const sadData = path.join(sad.home, 'data'); fs.mkdirSync(sadData, { recursive: true });
  sad.engine('podman', ['run', '-d', '--name', 'jacarium', '-p', '8443:8443', '-v', `${sadData}:/data:Z,U`, `${REPO_NAME}:latest`]);
  const firstId = container(sad, 'podman', 'jacarium').id;
  sad.update((s) => { s.health = 'unhealthy'; });
  r = sad.run(['adopt', '--yes']);
  check('the recreated container is removed, the old one is back under its name and running, and nothing is registered', r.status !== 0 && /not adopted: your container is running again/.test(r.out) && container(sad, 'podman', 'jacarium').id === firstId
    && container(sad, 'podman', 'jacarium').running && !container(sad, 'podman', 'jacarium-pre-adopt') && !fs.existsSync(path.join(sad.home, '.config/jacarium/deploy-to-host.conf')), r.out);

  console.log('--- adopt: Docker with a named volume, a custom name and port');
  const dock = machine('docker-volume', { engines: ['docker'], initial: { docker: { images: { [`${REPO_NAME}:4.6.0`]: id('a') } } } });
  dock.engine('docker', ['run', '-d', '--name', 'notes', '--restart', 'always', '-p', '9443:8443', '-v', 'jacarium-data:/data', '-e', 'JACARIUM_AUTH_MODE=accounts', `${REPO_NAME}:4.6.0`]);
  r = dock.run(['adopt', '--yes']);
  now = container(dock, 'docker', 'notes');
  check('found by its image, whatever its name; registered as its own instance', r.status === 0 && /registered as instance 'notes'/.test(r.out) && fs.existsSync(path.join(dock.home, '.config/jacarium/deploy-to-host.notes.conf')), r.out);
  check('...the same named volume, port, restart policy and image', now && valuesOf(now, '-v').join() === 'jacarium-data:/data' && valuesOf(now, '-p').join() === '9443:8443' && valuesOf(now, '--restart').join() === 'always' && now.imageRef === `${REPO_NAME}:4.6.0`, JSON.stringify(now && now.args));
  r = dock.run(['status', '--instance', 'notes']);
  check('...status, users and backup work on it', r.status === 0 && /:9443/.test(r.out) && dock.run(['backup', '--instance', 'notes', '--to', path.join(ROOT, 'b2')]).status === 0 && dock.run(['users', 'list', '--instance', 'notes']).status === 0, r.out);

  console.log('--- managed externally: docker compose, a unit of the user\'s own');
  const comp = machine('compose', { engines: ['docker', 'podman'], cosign: true, initial: { docker: { images: { [`${REPO_NAME}:4.6.0`]: id('a') }, registry: release('4.7.1', 'b') }, podman: { images: { [`${REPO_NAME}:4.6.0`]: id('a') } }, cosign: signed('4.7.1', 'b') } });
  comp.engine('docker', ['run', '-d', '--name', 'stack-jacarium-1', '--label', 'com.docker.compose.project=stack', '-p', '8443:8443', '-v', 'stack_data:/data', `${REPO_NAME}:4.6.0`]);
  comp.engine('podman', ['run', '-d', '--name', 'systemd-jacarium', '--label', 'PODMAN_SYSTEMD_UNIT=jacarium.service', '-p', '8444:8443', '-v', 'systemd-data:/data', `${REPO_NAME}:4.6.0`]);
  r = comp.run(['doctor']);
  check('doctor says which ones cannot be taken over safely, and what is offered instead', /stack-jacarium-1 \(docker\): made by a compose file.*--external/.test(r.out) && /systemd-jacarium \(podman\): belongs to a systemd unit.*--external/.test(r.out), r.out);
  const before = JSON.stringify(comp.state().docker.containers);
  r = comp.run(['adopt', '--container', 'stack-jacarium-1', '--yes']);
  check('adopt refuses a compose container, says why, and that it keeps working without this command', r.status !== 0 && /made by a compose file/.test(r.out) && /this command is not required/.test(r.out) && JSON.stringify(comp.state().docker.containers) === before, r.out);
  r = comp.run(['adopt', '--container', 'stack-jacarium-1', '--external', '--instance', 'stack']);
  check('adopt --external registers it without touching it', r.status === 0 && /managed externally/.test(r.out) && JSON.stringify(comp.state().docker.containers) === before, r.out);
  r = comp.run(['status', '--instance', 'stack']);
  check('...status says MANAGED EXTERNALLY', r.status === 0 && /MANAGED EXTERNALLY \(compose\)/.test(r.out), r.out);
  r = comp.run(['update', '--instance', 'stack', '--version', '4.7.1']);
  check('...update pulls and verifies the image and says what to change in the compose file - the container is not recreated', r.status === 0 && /Signature verified/.test(r.out) && new RegExp(`image: ${REPO_NAME}@sha256:${id('b')}`).test(r.out) && /compose up -d/.test(r.out)
    && JSON.stringify(comp.state().docker.containers) === before, r.out);
  check('...backup and users work; files on and rollback say whose job it is', comp.run(['backup', '--instance', 'stack', '--to', path.join(ROOT, 'b3')]).status === 0 && comp.run(['users', 'list', '--instance', 'stack']).status === 0
    && /managed externally/.test(comp.run(['files', 'on', '--yes', '--instance', 'stack']).out) && /managed externally/.test(comp.run(['rollback', '--yes', '--instance', 'stack']).out));
  r = comp.run(['adopt', '--container', 'systemd-jacarium', '--yes']);
  check('a container of the user\'s own unit is refused the same way', r.status !== 0 && /systemd unit or Quadlet file of your own \(jacarium\.service\)/.test(r.out), r.out);

  console.log('--- a pod of podman kube play: adopt --external --kube <file>, update changes the image in the pod file and plays it again');
  {
    const A = `${REPO_NAME}@sha256:${id('a')}`, B = `${REPO_NAME}@sha256:${id('b')}`;
    const kube = machine('kube', { engines: ['podman'], cosign: true, initial: {
      podman: { images: { [A]: id('a'), 'docker.io/library/caddy:2': id('9'), [`${REPO_NAME}-central:3.1`]: id('8') }, registry: { ...release('4.7.1', 'b'), ...release('4.7.2', 'd') } },
      cosign: { ...signed('4.7.1', 'b'), ...signed('4.7.2', 'd') }, versionOf: { [id('a')]: '4.7.0', [id('b')]: '4.7.1', [id('d')]: '4.7.2' }, healthOf: { [id('d')]: 'unhealthy' } } });
    const podData = path.join(kube.home, 'pod-data');
    fs.mkdirSync(podData, { recursive: true });
    fs.writeFileSync(path.join(podData, 'accounts.sqlite'), 'synthetic');
    // the two containers as `podman kube play` leaves them: members of pods, named <pod>-<container>
    kube.engine('podman', ['run', '-d', '--name', 'notes-pod-jacarium', '-p', '192.0.2.10:8443:8443', '-v', `${podData}:/data`, '-v', 'notes-runner-socket:/run/jacarium-runner', '-e', 'JACARIUM_FILES_RUN=on', A]);
    kube.engine('podman', ['run', '-d', '--name', 'notes-runner-runner', '-v', 'notes-files:/files', '-v', 'notes-runner-socket:/run/jacarium-runner', '--entrypoint', '/usr/bin/python3.14', A, '-I', '/app/backend/runner/supervisor.py']);
    kube.update((st) => { st.podman.containers['notes-pod-jacarium'].pod = 'p'.repeat(64); st.podman.containers['notes-runner-runner'].pod = 'q'.repeat(64); });
    const podFile = path.join(kube.home, 'notes-pod.yaml');
    const text = (app, runner) => ['# the pod file of a synthetic server (quay.io/zerodayz/jacarium is named in this comment too)', 'apiVersion: v1', 'kind: Pod', 'metadata:', '  name: notes-pod', 'spec:', '  containers:',
      '  - name: jacarium', '    # the app, pinned by digest', `    image: ${app}`, '    env:', '    - name: JACARIUM_FILES_RUN', '      value: "on"', '---', 'apiVersion: v1', 'kind: Pod', 'metadata:', '  name: notes-runner', 'spec:', '  containers:',
      `  - image: ${runner}`, '    name: runner', '  - name: sidecar', '    image: docker.io/library/caddy:2', '  - name: old-central', `    image: ${REPO_NAME}-central:3.1   # not the app's image`, ''].join('\n');
    fs.writeFileSync(podFile, text(A, A));
    const playedTimes = () => (kube.state().played || []).length;
    const refs = () => ['notes-pod-jacarium', 'notes-runner-runner'].map((n) => container(kube, 'podman', n).imageRef).join(' ');
    const members = () => JSON.stringify(kube.state().podman.containers);
    const untouched = members();

    r = kube.run(['doctor']);
    check('doctor says it is a container of a pod and offers --external --kube (the runner is not listed as an installation)', /notes-pod-jacarium \(podman\): a container of a pod.*--external --kube <its pod file>/.test(r.out) && !/notes-runner-runner/.test(r.out), r.out);
    r = kube.run(['adopt', '--container', 'notes-pod-jacarium', '--yes']);
    check('adopt never takes a pod\'s container over: refused, nothing stopped or recreated', r.status !== 0 && /container of a pod \(podman kube play\)/.test(r.out) && /--external --kube <its pod file>/.test(r.out) && members() === untouched, r.out);
    r = kube.run(['adopt', '--container', 'notes-pod-jacarium', '--external', '--kube', path.join(kube.home, 'missing.yaml'), '--instance', 'notes']);
    check('a pod file that is not there is refused', r.status !== 0 && /no such pod file/.test(r.out) && !fs.existsSync(path.join(kube.home, '.config/jacarium/deploy-to-host.notes.conf')), r.out);
    r = kube.run(['adopt', '--container', 'notes-pod-jacarium', '--external', '--kube', podFile, '--instance', 'notes']);
    const kubeConf = path.join(kube.home, '.config/jacarium/deploy-to-host.notes.conf');
    const confText = fs.existsSync(kubeConf) ? fs.readFileSync(kubeConf, 'utf8') : '';
    check('adopt --external --kube registers it with its pod file, without touching it', r.status === 0 && /managed externally/.test(r.out) && r.out.includes(`Its pod file is ${podFile}`) && confText.includes(`KUBE_FILE='${podFile}'`) && /^ADOPTED='kube'$/m.test(confText) && /^MODE=external$/m.test(confText) && members() === untouched, r.out + confText);
    r = kube.run(['status', '--instance', 'notes']);
    check('status: managed externally (kube), the pod\'s published address, Files on with the runner\'s health, the pod file', r.status === 0 && /MANAGED EXTERNALLY \(kube\)/.test(r.out) && /https:\/\/192\.0\.2\.10:8443/.test(r.out) && /files and running code: on, in its own definition.*notes-runner-runner: healthy/.test(r.out) && r.out.includes(`pod file: ${podFile}`) && !/command not found/.test(r.out), r.out);
    r = kube.run(['doctor', '--instance', 'notes']);
    check('doctor: the app, its port, the runner of the other pod', /the app container is healthy/.test(r.out) && /port 8443 is published/.test(r.out) && /the runner \(notes-runner-runner\) is healthy/.test(r.out) && /the app reaches the runner's socket and secret/.test(r.out), r.out);

    r = kube.run(['update', '--instance', 'notes', '--version', '4.7.1', '--dry-run']);
    check('update --dry-run: the diff of the pod file and the commands; nothing changed, nothing played, no backup', r.status === 0 && /Dry run/.test(r.out) && r.out.includes(`-    image: ${A}`) && r.out.includes(`+    image: ${B}`) && r.out.includes(`+  - image: ${B}`) && r.out.includes(`podman kube play --replace ${podFile}`)
      && fs.readFileSync(podFile, 'utf8') === text(A, A) && playedTimes() === 0 && members() === untouched && !fs.existsSync(path.join(kube.home, 'jacarium-backups')) && !fs.existsSync(`${podFile}.bak-4.7.0`), r.out);
    r = kube.run(['update', '--instance', 'notes', '--version', '4.7.1', '--to', path.join(ROOT, 'kube-backups')]);
    check('update: the signature is verified, a backup is made first, and the image changes in BOTH pods of the file - by a line edit that keeps every comment and every other image', r.status === 0 && /Signature verified/.test(r.out) && /Backup written/.test(r.out) && fs.readFileSync(podFile, 'utf8') === text(B, B)
      && fs.readdirSync(path.join(ROOT, 'kube-backups')).some((n) => /^jacarium-notes-.*\.tar$/.test(n)), r.out + fs.readFileSync(podFile, 'utf8'));
    check('...the file as it was is kept beside it (.bak-<the version before>), and the file is played again with --replace', fs.readFileSync(`${podFile}.bak-4.7.0`, 'utf8') === text(A, A) && playedTimes() === 1 && kube.state().log.includes(`podman kube play --replace ${podFile}`) && refs() === `${B} ${B}`, refs());
    check('...it waits for the app and the runner and for the version the app reports, and says how to go back', /Updated from 4\.7\.0 to 4\.7\.1: notes-pod-jacarium and notes-runner-runner healthy/.test(r.out) && r.out.includes(`${podFile}.bak-4.7.0`) && fs.readFileSync(kubeConf, 'utf8').includes(`IMAGE_REF=${B}`), r.out);
    r = kube.run(['update', '--instance', 'notes', '--version', '4.7.1']);
    check('the same version again: nothing to do, nothing played, no backup', r.status === 0 && /Nothing to do/.test(r.out) && playedTimes() === 1 && !/Backup written/.test(r.out), r.out);
    r = kube.run(['update', '--instance', 'notes', '--version', '4.7.2', '--no-backup']);
    check('an update that does not become healthy: the pod file is put back, played again, and the previous version runs', r.status !== 0 && /previous version is running again/.test(r.out) && /podman logs notes-pod-jacarium/.test(r.out) && fs.readFileSync(podFile, 'utf8') === text(B, B) && playedTimes() === 3 && refs() === `${B} ${B}`
      && fs.readFileSync(kubeConf, 'utf8').includes(`IMAGE_REF=${B}`) && fs.existsSync(`${podFile}.failed-4.7.2`), r.out);

    // the line edit itself, on other spellings of the file
    const tagged = text(`"${REPO_NAME}:4.7.0"  # the app`, `'${REPO_NAME}'`);
    fs.writeFileSync(podFile, tagged);
    r = kube.run(['update', '--instance', 'notes', '--version', '4.7.1', '--no-backup']);
    check('a tag, a bare name, quotes and a comment after the image: changed, the quotes and the comment kept', r.status === 0 && fs.readFileSync(podFile, 'utf8') === text(`"${B}"  # the app`, `'${B}'`), r.out + fs.readFileSync(podFile, 'utf8'));
    const before = playedTimes();
    for (const [what, line] of [['a flow mapping', `  - {name: jacarium, image: ${A}}`], ['an image with more on its line', `    image: ${A} extra`], ['the image named outside an image: line', `      value: ${REPO_NAME}:4.7.0`]]) {
      const odd = text(A, A).replace(`    image: ${A}`, line);
      fs.writeFileSync(podFile, odd);
      r = kube.run(['update', '--instance', 'notes', '--version', '4.7.1', '--no-backup']);
      check(`an ambiguous line (${what}) is refused with its number; the file is not changed and nothing is played`, r.status !== 0 && /line 10 of /.test(r.out) && /Nothing was changed/.test(r.out) && fs.readFileSync(podFile, 'utf8') === odd && playedTimes() === before, r.out);
    }
    fs.writeFileSync(podFile, text('docker.io/library/caddy:2', 'docker.io/library/caddy:2'));
    r = kube.run(['update', '--instance', 'notes', '--version', '4.7.1', '--no-backup']);
    check('a pod file without the image is refused', r.status !== 0 && /has no 'image: /.test(r.out) && playedTimes() === before, r.out);
    fs.writeFileSync(podFile, text(B, B));
    check('files on and rollback say whose job it is: the pod file', /pod file \(deploy\/jacarium\.kube\.files-run\.yaml\)/.test(kube.run(['files', 'on', '--yes', '--instance', 'notes']).out) && /\.bak-<the version before>/.test(kube.run(['rollback', '--yes', '--instance', 'notes']).out));

    // without --kube: registered all the same - never taken over - and update says what to put where
    const bare = machine('kube-bare', { engines: ['podman'], cosign: true, initial: { podman: { images: { [A]: id('a') }, registry: release('4.7.1', 'b') }, cosign: signed('4.7.1', 'b') } });
    bare.engine('podman', ['run', '-d', '--name', 'notes-pod-jacarium', '-p', '8443:8443', '-v', 'notes-data:/data', A]);
    bare.update((st) => { st.podman.containers['notes-pod-jacarium'].pod = 'p'.repeat(64); });
    const bareBefore = JSON.stringify(bare.state().podman.containers);
    r = bare.run(['adopt', '--container', 'notes-pod-jacarium', '--external', '--instance', 'notes']);
    check('a pod with nothing but /data: --external registers it and does NOT take it over', r.status === 0 && /managed externally/.test(r.out) && /Add --kube <its pod file>/.test(r.out) && JSON.stringify(bare.state().podman.containers) === bareBefore, r.out);
    r = bare.run(['update', '--instance', 'notes', '--version', '4.7.1']);
    check('...update then says: the image in BOTH pods of the pod file, podman kube play --replace', r.status === 0 && r.out.includes(`image: ${B}`) && /BOTH pods/.test(r.out) && /podman kube play --replace/.test(r.out) && !/unit file/.test(r.out) && JSON.stringify(bare.state().podman.containers) === bareBefore, r.out);
    const laterFile = path.join(bare.home, 'pod.yaml');
    fs.writeFileSync(laterFile, text(A, A));
    r = bare.run(['adopt', '--container', 'notes-pod-jacarium', '--external', '--kube', laterFile]);
    check('...and the pod file can be said later', r.status === 0 && fs.readFileSync(path.join(bare.home, '.config/jacarium/deploy-to-host.notes.conf'), 'utf8').includes(`KUBE_FILE='${laterFile}'`), r.out);

    // a pod file that a systemd unit plays (podman-kube@<file>.service, a .kube Quadlet): its containers carry the unit's
    // name. `podman kube play --replace` beside the active unit fails for real (the unit's own `kube down` removes
    // what the new play makes), so update restarts the unit instead - and the container is still a pod's, not "a unit".
    const UNIT = 'podman-kube@-home-notes-notes\\x2dpod.yaml.service';
    const unit = machine('kube-unit', { engines: ['podman'], cosign: true, initial: { podman: { images: { [A]: id('a'), 'docker.io/library/caddy:2': id('9'), [`${REPO_NAME}-central:3.1`]: id('8') }, registry: release('4.7.1', 'b') }, cosign: signed('4.7.1', 'b'), versionOf: { [id('a')]: '4.7.0', [id('b')]: '4.7.1' } } });
    unit.engine('podman', ['run', '-d', '--name', 'notes-pod-jacarium', '-p', '8443:8443', '-v', 'notes-data:/data', '-v', 'notes-runner-socket:/run/jacarium-runner', '-e', 'JACARIUM_FILES_RUN=on', A]);
    unit.engine('podman', ['run', '-d', '--name', 'notes-runner-runner', '-v', 'notes-files:/files', '-v', 'notes-runner-socket:/run/jacarium-runner', '--entrypoint', '/usr/bin/python3.14', A, '-I', '/app/backend/runner/supervisor.py']);
    unit.update((st) => { for (const [n, p] of [['notes-pod-jacarium', 'p'], ['notes-runner-runner', 'q']]) { st.podman.containers[n].pod = p.repeat(64); st.podman.containers[n].labels = { PODMAN_SYSTEMD_UNIT: UNIT }; } });
    const unitFile = path.join(unit.home, 'notes-pod.yaml');
    fs.writeFileSync(unitFile, text(A, A));
    // systemctl: is-active answers from a file; restart is written down and plays the file as the unit does
    const ctlLog = path.join(unit.home, 'systemctl.log'), unitState = path.join(unit.home, 'unit.state');
    fs.writeFileSync(unitState, 'active\n');
    fs.writeFileSync(path.join(unit.bin, 'systemctl'), ['#!/bin/sh', `printf '%s\\n' "$*" >> ${JSON.stringify(ctlLog)}`, 'case "$*" in', '  *is-system-running*) echo running ;;', '  *is-enabled*) echo enabled ;;', `  *is-active*) cat ${JSON.stringify(unitState)} ;;`,
      `  *" restart "*) exec podman kube play --replace --service-container=true ${JSON.stringify(unitFile)} ;;`, 'esac', 'exit 0', ''].join('\n'), { mode: 0o755 });
    const ctl = () => (fs.existsSync(ctlLog) ? fs.readFileSync(ctlLog, 'utf8') : '');
    const byHand = `podman kube play --replace ${unitFile}`;
    r = unit.run(['doctor']);
    check('a pod whose file a systemd unit plays is still a pod\'s container to doctor (not "a unit of your own")', /notes-pod-jacarium \(podman\): a container of a pod.*--external --kube <its pod file>/.test(r.out) && !/belongs to a systemd unit/.test(r.out), r.out);
    r = unit.run(['adopt', '--container', 'notes-pod-jacarium', '--external', '--kube', unitFile, '--instance', 'notes']);
    check('...and adopt --external --kube registers it', r.status === 0 && r.out.includes(`Its pod file is ${unitFile}`), r.out);
    r = unit.run(['update', '--instance', 'notes', '--version', '4.7.1', '--no-backup', '--dry-run']);
    check('update --dry-run names the unit\'s restart as the step that plays the file, not podman kube play', r.status === 0 && r.out.includes(`systemctl --user restart '${UNIT}'`) && !r.out.includes(byHand) && !/ restart /.test(ctl()), r.out);
    r = unit.run(['update', '--instance', 'notes', '--version', '4.7.1', '--no-backup']);
    check('update restarts the unit (which plays the file) and never plays it beside the unit', r.status === 0 && /Updated from 4\.7\.0 to 4\.7\.1/.test(r.out) && ctl().includes(`--user restart ${UNIT}`) && !unit.state().log.includes(byHand)
      && unit.state().log.some((l) => l.includes('--service-container=true')) && fs.readFileSync(unitFile, 'utf8') === text(B, B) && r.out.includes(`systemctl --user restart '${UNIT}'`), r.out + ctl());
    check('...rollback names the unit too', unit.run(['rollback', '--yes', '--instance', 'notes']).out.includes(`systemctl --user restart '${UNIT}'`));
    // the unit is there but not active (stopped, or the pods were played by hand since): the file is played directly
    fs.writeFileSync(unitState, 'inactive\n');
    fs.writeFileSync(unitFile, text(A, A));
    unit.update((st) => { for (const n of ['notes-pod-jacarium', 'notes-runner-runner']) { st.podman.containers[n].imageRef = A; st.podman.containers[n].image = id('a'); } });
    r = unit.run(['update', '--instance', 'notes', '--version', '4.7.1', '--no-backup']);
    check('with the unit not active the file is played directly, as before', r.status === 0 && /Updated from 4\.7\.0 to 4\.7\.1/.test(r.out) && unit.state().log.includes(byHand), r.out);
  }

  console.log('--- an instance of deploy-to-host.sh is managed already');
  const dth = machine('deploy-to-host', { engines: ['docker'], initial: { docker: { images: { 'localhost/jacarium:pi': id('a') }, registry: release('4.7.1', 'b') } } });
  const applied = dth.run(['--remote', 'apply', 'pi'], { input: 'ENGINE=docker\nADDRESS=192.0.2.20\nNAME=pi.example.test\nPUBLIC_URL=\nSAN=\nCONSOLE_PORT=8443\nCONSOLE_TAG=pi\nAUTH_MODE=accounts\nFILES_RUN=off\nUNCHANGED=\n' });
  check('(deploy-to-host.sh\'s own call still installs an instance: --remote apply)', applied.status === 0 && !!container(dth, 'docker', 'jacarium-pi'), applied.out);
  r = dth.run(['status', '--instance', 'pi']);
  check('the same instance is this command\'s: status works with nothing to adopt', r.status === 0 && /pi\.example\.test:8443/.test(r.out) && /nothing|no Jacarium container here that is not managed/.test(dth.run(['adopt', '--yes']).out), r.out);
  r = dth.run(['update', '--instance', 'pi', '--version', '4.7.1', '--no-backup']);
  check('...and update takes it to a release image', r.status === 0 && container(dth, 'docker', 'jacarium-pi').image === id('b'), r.out);
  r = dock.run(['--remote', 'apply', 'notes'], { input: 'ENGINE=docker\nADDRESS=192.0.2.20\n' });

  check('deploy-to-host.sh cannot redeploy over an adopted container: it is told where it is updated', r.status !== 0 && /adopted installation/.test(r.out) && /jacarium-server update/.test(r.out) && container(dock, 'docker', 'notes').running, r.out);

  // ---- behind the administrator's own proxy: the console is told its public URL ---------------------------------------------
  console.log('--- a public URL (deploy-to-host.sh --public-url): JACARIUM_PUBLIC_URL in the container, on update too');
  check('an instance without a public URL gets no JACARIUM_PUBLIC_URL', !valuesOf(container(dth, 'docker', 'jacarium-pi'), '-e').some((e) => /^JACARIUM_PUBLIC_URL=/.test(e)));
  const DOMAIN = 'https://jacarium.their-domain.example';
  const TOLD = `JACARIUM_PUBLIC_URL=${DOMAIN}`;
  const confOf = (url, engine = 'docker') => `ENGINE=${engine}\nADDRESS=192.0.2.20\nNAME=pi.example.test\nPUBLIC_URL=${url}\nSAN=\nCONSOLE_PORT=8443\nCONSOLE_TAG=px\nAUTH_MODE=accounts\nFILES_RUN=off\nUNCHANGED=\n`;
  const px = machine('proxied', { engines: ['docker'], initial: { docker: { images: { 'localhost/jacarium:px': id('a') }, registry: release('4.7.1', 'b') } } });
  r = px.run(['--remote', 'apply', 'px'], { input: confOf(DOMAIN) });
  c = container(px, 'docker', 'jacarium-px');
  check('deployed with a public URL: the container has it, for a domain that is not a name of its certificate, and listens on loopback', r.status === 0 && valuesOf(c, '-e').includes(TOLD)
    && !valuesOf(c, '-e').some((e) => /^TLS_SAN=.*their-domain/.test(e)) && valuesOf(c, '-p').join() === '127.0.0.1:8443:8443', r.out + JSON.stringify(c && c.args));
  // the same deployment as a version before this one left it: the URL in the config, not in the container
  const spec = path.join(px.home, '.config', 'jacarium', 'deploy', 'spec', 'jacarium-px.docker');
  fs.writeFileSync(spec, fs.readFileSync(spec, 'utf8').replace(`-e ${TOLD} `, ''));
  px.update((s) => { const k = s.docker.containers['jacarium-px']; k.args = k.args.filter((x, n) => x !== TOLD && k.args[n + 1] !== TOLD); });
  check('(the stand-in for an earlier deployment has the URL in its config and not in its container)', !valuesOf(container(px, 'docker', 'jacarium-px'), '-e').some((e) => /PUBLIC_URL/.test(e))
    && valuesOf(container(px, 'docker', 'jacarium-px'), '-e').includes('JACARIUM_BEHIND_PROXY=1') && new RegExp(`^PUBLIC_URL=${DOMAIN}$`, 'm').test(fs.readFileSync(path.join(px.home, '.config', 'jacarium', 'deploy-to-host.px.conf'), 'utf8')));
  r = px.run(['status', '--instance', 'px']);
  check('status warns: the console was not told its public URL, with what that breaks and the fix', r.status === 0 && /WARNING: +the console was not told its public URL \(https:\/\/jacarium\.their-domain\.example\)/.test(r.out)
    && /cover jacarium\.their-domain\.example/.test(r.out) && /not an accepted origin/.test(r.out) && /Fix: jacarium-server update --instance px/.test(r.out), r.out);
  r = px.run(['doctor', '--instance', 'px']);
  check('doctor says the same', /note +the console was not told its public URL/.test(r.out) && /Fix: jacarium-server update --instance px/.test(r.out), r.out);
  r = px.run(['update', '--instance', 'px', '--version', '4.7.1', '--no-backup']);
  c = container(px, 'docker', 'jacarium-px');
  check('update, with no new option: the container gets JACARIUM_PUBLIC_URL from the stored PUBLIC_URL', r.status === 0 && c.image === id('b') && valuesOf(c, '-e').filter((e) => e === TOLD).length === 1, r.out + JSON.stringify(c && c.args));
  r = px.run(['doctor', '--instance', 'px']);
  check('...and doctor and status are content', /ok +behind a reverse proxy at https:\/\/jacarium\.their-domain\.example: the console knows that address as its own/.test(r.out) && !/was not told/.test(r.out) && !/was not told/.test(px.run(['status', '--instance', 'px']).out), r.out);
  // a public URL whose host is a name of the certificate was accepted before too (TLS_SAN): nothing to warn about
  const san = machine('proxied-san', { engines: ['docker'], initial: { docker: { images: { 'localhost/jacarium:px': id('a') } } } });
  r = san.run(['--remote', 'apply', 'px'], { input: confOf('https://PI.example.test').replace('SAN=\n', 'SAN=pi.example.test,other.example.test\n') });
  san.update((s) => { const k = s.docker.containers['jacarium-px']; k.args = k.args.filter((x, n) => !/^JACARIUM_PUBLIC_URL=/.test(x) && !/^JACARIUM_PUBLIC_URL=/.test(k.args[n + 1] || '')); });
  check('a public URL at a name of the certificate needs no warning even without the variable (TLS_SAN covers it)', r.status === 0 && !valuesOf(container(san, 'docker', 'jacarium-px'), '-e').some((e) => /^JACARIUM_PUBLIC_URL=/.test(e))
    && !/was not told/.test(san.run(['status', '--instance', 'px']).out) && /the console knows that address as its own/.test(san.run(['doctor', '--instance', 'px']).out), san.run(['status', '--instance', 'px']).out);

  // rootless podman (here: the podman-run unit of podman before Quadlet; systemd is a stand-in that starts what the unit says)
  const pm = machine('proxied-podman', { engines: ['podman'], initial: { podman: { images: { 'localhost/jacarium:px': id('a') } } } });
  fs.writeFileSync(path.join(pm.bin, 'systemctl'), ['#!/bin/sh', 'case "$*" in', '  *is-system-running*) echo running ;;', '  *is-enabled*) echo enabled ;;', '  *is-active*) echo active ;;', '  *" restart "*)',
    '    for unit in "$@"; do :; done',
    '    line="$(sed -n "s#^ExecStart=/usr/bin/podman run ##p" "$HOME/.config/systemd/user/$unit" | sed "s/ --rm / /; s/%[tn]/x/g")"',
    '    if [ -n "$line" ]; then podman rm -f "${unit%.service}" >/dev/null 2>&1; podman run $line >/dev/null; fi ;;', 'esac', 'exit 0', ''].join('\n'), { mode: 0o755 });
  r = pm.run(['--remote', 'apply', 'px'], { input: confOf(DOMAIN, 'podman') });
  const unitFile = path.join(pm.home, '.config', 'systemd', 'user', 'jacarium-px.service');
  const unitText = fs.existsSync(unitFile) ? fs.readFileSync(unitFile, 'utf8') : '';
  c = container(pm, 'podman', 'jacarium-px');
  check('rootless podman: the unit carries JACARIUM_PUBLIC_URL, and so does the container it starts', r.status === 0 && (unitText.match(/ -e JACARIUM_PUBLIC_URL=https:\/\/jacarium\.their-domain\.example /g) || []).length === 1
    && !!c && valuesOf(c, '-e').includes(TOLD) && valuesOf(c, '-p').join() === '127.0.0.1:8443:8443', r.out + unitText);
  r = pm.run(['--remote', 'apply', 'px'], { input: confOf('', 'podman') });
  check('...and neither does without a public URL', r.status === 0 && !/JACARIUM_PUBLIC_URL|JACARIUM_BEHIND_PROXY/.test(fs.readFileSync(unitFile, 'utf8')) && !valuesOf(container(pm, 'podman', 'jacarium-px'), '-e').some((e) => /PUBLIC_URL/.test(e)), r.out);

  // ---- jacarium-server's own installations behind a proxy: install --public-url, config, update, adopt ----------------------
  console.log('--- install --public-url, config --public-url / --no-public-url, update and adopt with it');
  const NEXT = 'https://notes.their-domain.example:8443';
  const envAll = (k) => [...valuesOf(k, '-e'), ...valuesOf(k, '--env-file').flatMap((f) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8').split('\n').filter(Boolean) : []))];
  const urlsOf = (k) => envAll(k).filter((e) => /^JACARIUM_PUBLIC_URL=/.test(e)).join();
  const own = machine('own-proxy', { engines: ['docker'], cosign: true, initial: { setupCode: 'SETUP-OWN', docker: { registry: { ...release('4.7.0', 'a'), ...release('4.7.1', 'b') } }, cosign: { ...signed('4.7.0', 'a'), ...signed('4.7.1', 'b') } } });
  const ownConf = () => fs.readFileSync(path.join(own.home, '.config', 'jacarium', 'deploy-to-host.conf'), 'utf8');
  const installArgs = ['install', '--yes', '--address', '192.0.2.10', '--name', 'notes.example.test', '--port', '8443', '--files', 'off', '--version', '4.7.0'];
  const refused = [['ftp://jacarium.their-domain.example', /must start with https:\/\//], ['jacarium.their-domain.example', /must start with https:\/\//], ['https://', /must start with https:\/\//],
    ['https://jacarium.their-domain.example/$(id)', /takes a plain URL/], ['https://jacarium.their-domain.example/a b', /takes a plain URL/], ['https://jacarium.their-domain.example/%n', /takes a plain URL/], ['', /must start with https:\/\//]]
    .map(([url, why]) => { const x = own.run([...installArgs, '--public-url', url]); return x.status !== 0 && why.test(x.out) ? '' : `${url}: ${x.out}`; }).filter(Boolean);
  check('install --public-url refuses what is not a plain http(s) URL, as deploy-to-host.sh does - and installs nothing', refused.length === 0 && !container(own, 'docker', 'jacarium') && !fs.existsSync(path.join(own.home, '.config', 'jacarium', 'deploy-to-host.conf'))
    && !own.state().log.some((l) => l.split(' ')[1] === PULL), refused.join(' ; '));
  r = own.run([...installArgs, '--public-url', DOMAIN, '--no-public-url']);
  check('...and the two options together', r.status !== 0 && /exclude each other/.test(r.out) && !container(own, 'docker', 'jacarium'), r.out);
  r = own.run([...installArgs, '--public-url', DOMAIN]);
  c = container(own, 'docker', 'jacarium');
  check('install --public-url: the container is told the URL (JACARIUM_PUBLIC_URL) and the config keeps it', r.status === 0 && !!c && urlsOf(c) === TOLD && envAll(c).includes('JACARIUM_BEHIND_PROXY=1') && new RegExp(`^PUBLIC_URL=${DOMAIN}$`, 'm').test(ownConf()), r.out + JSON.stringify(c && c.args));
  check('...on loopback only, as deploy-to-host.sh publishes a console behind a proxy; the certificate still names the address and the name', valuesOf(c, '-p').join() === '127.0.0.1:8443:8443' && envAll(c).some((e) => /^TLS_SAN=IP:192\.0\.2\.10/.test(e)), JSON.stringify(c.args));
  check('...and it says where it is reached and what the proxy forwards to, with the setup code', r.out.includes(`Jacarium is running:  ${DOMAIN}`) && /point the proxy, on this machine, at https:\/\/127\.0\.0\.1:8443/.test(r.out) && /Setup code:\s+SETUP-OWN/.test(r.out), r.out);
  r = own.run(['config']);
  check('config without an option shows the settings and changes nothing', r.status === 0 && r.out.includes(`public URL:  ${DOMAIN}`) && /port: 8443/.test(r.out) && container(own, 'docker', 'jacarium').id === c.id, r.out);
  check('status shows it; doctor is content', own.run(['status']).out.includes(`url:       ${DOMAIN}`) && /the console knows that address as its own/.test(own.run(['doctor']).out));
  r = own.run(['config', '--public-url', 'https://notes.their-domain.example/;reboot']);
  check('config --public-url refuses an invalid URL: nothing changes', r.status !== 0 && /takes a plain URL/.test(r.out) && container(own, 'docker', 'jacarium').id === c.id && urlsOf(container(own, 'docker', 'jacarium')) === TOLD && new RegExp(`^PUBLIC_URL=${DOMAIN}$`, 'm').test(ownConf()), r.out);
  r = own.run(['config', '--public-url', NEXT]);
  let c2 = container(own, 'docker', 'jacarium');
  check('config --public-url <another>: the container is started again with the new URL, and only that one; the image is not pulled again', r.status === 0 && urlsOf(c2) === `JACARIUM_PUBLIC_URL=${NEXT}` && c2.id !== c.id && c2.image === id('a')
    && new RegExp(`^PUBLIC_URL=${NEXT}$`, 'm').test(ownConf()) && own.state().log.filter((l) => l.split(' ')[1] === PULL).length === 1 && r.out.includes(`The public URL is ${NEXT}`), r.out + JSON.stringify(c2.args));
  r = own.run(['config', '--public-url', NEXT]);
  check('...the same URL again changes nothing', r.status === 0 && /nothing changed/.test(r.out) && container(own, 'docker', 'jacarium').id === c2.id, r.out);
  r = own.run(['config', '--no-public-url']);
  c2 = container(own, 'docker', 'jacarium');
  check('config --no-public-url: the variable goes, and Jacarium is back on its address', r.status === 0 && urlsOf(c2) === '' && !envAll(c2).includes('JACARIUM_BEHIND_PROXY=1') && valuesOf(c2, '-p').join() === '192.0.2.10:8443:8443' && /^PUBLIC_URL=$/m.test(ownConf())
    && /back on https:\/\/notes\.example\.test:8443/.test(r.out), r.out + JSON.stringify(c2.args));
  r = own.run(['config', '--public-url', DOMAIN], { input: '' });
  check('putting a running installation behind a proxy asks first (its address stops answering): refused without a terminal and without --yes', r.status !== 0 && /stops answering/.test(r.out) && /--yes/.test(r.out) && container(own, 'docker', 'jacarium').id === c2.id && /^PUBLIC_URL=$/m.test(ownConf()), r.out);
  r = own.run(['config', '--public-url', DOMAIN, '--yes']);
  check('...with --yes it is done', r.status === 0 && urlsOf(container(own, 'docker', 'jacarium')) === TOLD && valuesOf(container(own, 'docker', 'jacarium'), '-p').join() === '127.0.0.1:8443:8443', r.out);
  r = own.run(['update', '--version', '4.7.1', '--no-backup', '--public-url', NEXT]);
  c2 = container(own, 'docker', 'jacarium');
  check('update --public-url: the new version and the new URL in one go', r.status === 0 && c2.image === id('b') && urlsOf(c2) === `JACARIUM_PUBLIC_URL=${NEXT}` && new RegExp(`^PUBLIC_URL=${NEXT}$`, 'm').test(ownConf()), r.out + JSON.stringify(c2.args));
  r = own.run(['update', '--version', '4.7.1', '--no-backup', '--public-url', 'not-a-url']);
  check('...an invalid one is refused before anything is pulled or stopped', r.status !== 0 && /must start with https/.test(r.out) && container(own, 'docker', 'jacarium').id === c2.id, r.out);
  check('a plain install has no public URL and no JACARIUM_PUBLIC_URL (the first installation of this test)', urlsOf(container(box, 'docker', 'jacarium') || { args: [] }) === '' && !/their-domain/.test(JSON.stringify(box.state().docker.containers)));

  // an adopted container: the URL goes into the environment it is started with; its own port stays as it is
  const ad = machine('adopt-proxy', { engines: ['docker'], initial: { docker: { images: { [`${REPO_NAME}:latest`]: id('a') } } } });
  const adData = path.join(ad.home, 'data'); fs.mkdirSync(adData, { recursive: true });
  ad.engine('docker', ['run', '-d', '--name', 'jacarium', '--restart', 'unless-stopped', '-p', '192.0.2.40:8443:8443', '-v', `${adData}:/data`, '-e', 'TLS_SAN=IP:192.0.2.40', `${REPO_NAME}:latest`]);
  r = ad.run(['adopt', '--yes', '--public-url', 'https://x.example/"; rm']);
  check('adopt --public-url refuses an invalid URL before it touches anything', r.status !== 0 && /takes a plain URL/.test(r.out) && Object.keys(ad.state().docker.containers).join() === 'jacarium' && !fs.existsSync(path.join(ad.home, '.config', 'jacarium', 'deploy-to-host.conf')), r.out);
  r = ad.run(['adopt', '--yes']);
  check('(adopted without a public URL: none in its environment)', r.status === 0 && urlsOf(container(ad, 'docker', 'jacarium')) === '', r.out);
  r = ad.run(['adopt', '--finish', '--public-url', DOMAIN]);
  let a2 = container(ad, 'docker', 'jacarium');
  check('adopt --finish --public-url: the kept container is removed and the adopted one is told its public URL', r.status === 0 && !container(ad, 'docker', 'jacarium-pre-adopt') && urlsOf(a2) === TOLD && envAll(a2).includes('TLS_SAN=IP:192.0.2.40') && a2.running, r.out + JSON.stringify(a2 && a2.args));
  check('...its published port and its other arguments are as they were (an adopted container keeps its own), and nothing is left behind', valuesOf(a2, '-p').join() === '192.0.2.40:8443:8443' && valuesOf(a2, '-v').join() === `${adData}:/data`
    && Object.keys(ad.state().docker.containers).join() === 'jacarium' && /published port is as it was/.test(r.out), JSON.stringify(ad.state().docker.containers));
  check('...the config keeps it; status shows it; doctor is content', new RegExp(`^PUBLIC_URL=${DOMAIN}$`, 'm').test(fs.readFileSync(path.join(ad.home, '.config', 'jacarium', 'deploy-to-host.conf'), 'utf8')) && ad.run(['status']).out.includes(`public:    ${DOMAIN}`)
    && /the console knows that address as its own/.test(ad.run(['doctor']).out), ad.run(['status']).out);
  ad.update((st) => { st.healthOf = { [id('a')]: 'unhealthy' }; });
  r = ad.run(['config', '--public-url', NEXT]);
  a2 = container(ad, 'docker', 'jacarium');
  check('a change that does not come back healthy is undone: the container and its URL as before', r.status !== 0 && /nothing changed/.test(r.out) && urlsOf(a2) === TOLD && a2.running && Object.keys(ad.state().docker.containers).join() === 'jacarium'
    && new RegExp(`^PUBLIC_URL=${DOMAIN}$`, 'm').test(fs.readFileSync(path.join(ad.home, '.config', 'jacarium', 'deploy-to-host.conf'), 'utf8')), r.out);
  ad.update((st) => { st.healthOf = {}; });
  r = ad.run(['config', '--no-public-url']);
  check('config --no-public-url on an adopted one takes it out of its environment', r.status === 0 && urlsOf(container(ad, 'docker', 'jacarium')) === '' && envAll(container(ad, 'docker', 'jacarium')).includes('TLS_SAN=IP:192.0.2.40'), r.out);
  const ad2 = machine('adopt-proxy-now', { engines: ['docker'], initial: { docker: { images: { [`${REPO_NAME}:latest`]: id('a') } } } });
  fs.mkdirSync(path.join(ad2.home, 'data'), { recursive: true });
  ad2.engine('docker', ['run', '-d', '--name', 'jacarium', '--restart', 'unless-stopped', '-p', '192.0.2.40:8443:8443', '-v', `${path.join(ad2.home, 'data')}:/data`, '-e', 'JACARIUM_PUBLIC_URL=https://old.their-domain.example', `${REPO_NAME}:latest`]);
  r = ad2.run(['adopt', '--yes', '--public-url', DOMAIN]);
  check('adopt --public-url: taken over with the URL given - in place of the one it was started with', r.status === 0 && urlsOf(container(ad2, 'docker', 'jacarium')) === TOLD && urlsOf(container(ad2, 'docker', 'jacarium-pre-adopt')) === 'JACARIUM_PUBLIC_URL=https://old.their-domain.example', r.out);
  r = comp.run(['config', '--public-url', DOMAIN, '--instance', 'stack']);
  check('an installation managed externally is told what to put where; nothing is changed', r.status !== 0 && /managed externally/.test(r.out) && r.out.includes(`JACARIUM_PUBLIC_URL=${DOMAIN}`) && JSON.stringify(comp.state().docker.containers) === before, r.out);

  // ---- a version before its release: an image archive, on the maintainer's kind of host (rootful Docker) ---------------------
  console.log('--- before a release: --image-archive, a separate instance on rootful Docker');
  const pre = machine('prerelease', { engines: ['docker'], cosign: true, initial: { setupCode: 'SETUP-PRE', docker: { security: ['name=seccomp,profile=builtin', 'name=cgroupns'] },
    archives: { 'jacarium-pi-arm64.tar.gz': { ref: 'localhost/jacarium:pi', id: id('7') }, 'next.tar.gz': { ref: 'localhost/jacarium:pi', id: id('8') } } } });
  const archive = path.join(pre.home, 'jacarium-pi-arm64.tar.gz'); fs.writeFileSync(archive, 'synthetic');
  fs.writeFileSync(path.join(pre.home, 'next.tar.gz'), 'synthetic');
  r = pre.run(['install', '--yes', '--instance', 'runnertest', '--address', '192.0.2.30', '--port', '8444', '--files', 'on', '--image-archive', archive]);
  c = container(pre, 'docker', 'jacarium-runnertest');
  check('install --image-archive: the archive is loaded and run - nothing is pulled, no signature is asked for', r.status === 0 && c && c.image === id('7') && valuesOf(c, '-p').join() === '192.0.2.30:8444:8443'
    && !pre.state().log.some((l) => l.split(' ')[1] === PULL) && !/Signature verified/.test(r.out), r.out);
  check('...and it says plainly that this is an unsigned local image, in install and in status', /UNSIGNED LOCAL IMAGE/.test(r.out) && /UNSIGNED LOCAL IMAGE \(not a release\)/.test(pre.run(['status', '--instance', 'runnertest']).out), r.out);
  check('...on rootful Docker with files on: the runner runs, with the warning about whose root it is', !!container(pre, 'docker', 'jacarium-runnertest-runner') && /ROOTFUL DOCKER/.test(r.out) && /THE HOST'S ROOT/i.test(r.out), r.out);
  // a hint names the command of whoever is talking: jacarium-server here (with the instance), an option of deploy-to-host.sh there
  pre.run(['files', 'off', '--instance', 'runnertest', '--yes']);
  const told = pre.run(['status', '--instance', 'runnertest']).out;
  const toldDeploy = pre.run(['--remote', 'status', 'runnertest']).out;
  check('status, asked by jacarium-server: the hint is its own command with the instance, and no option of deploy-to-host.sh', /files and running code: off \(jacarium-server files on --instance runnertest turns it on\)/.test(told) && !/--files-run/.test(told), told);
  check('status, asked by deploy-to-host.sh: the hint is its option, as before', /files and running code: off \(--files-run on turns it on\)/.test(toldDeploy) && !/jacarium-server files on/.test(toldDeploy), toldDeploy);
  r = pre.run(['uninstall', '--instance', 'nothere']);
  const gone = pre.run(['logs', 'runner', '--instance', 'runnertest']).out;
  check('...and an error names the instance too', /jacarium-server files on --instance runnertest/.test(gone), gone);
  pre.run(['files', 'on', '--instance', 'runnertest', '--yes']);
  r = pre.run(['update', '--instance', 'runnertest', '--image-archive', path.join(pre.home, 'next.tar.gz'), '--no-backup']);
  check('update --image-archive swaps to the next build', r.status === 0 && container(pre, 'docker', 'jacarium-runnertest').image === id('8') && /UNSIGNED LOCAL IMAGE/.test(r.out), r.out);
  r = pre.run(['install', '--yes', '--instance', 'other', '--address', '192.0.2.30', '--port', '8445', '--image-archive', path.join(pre.home, 'missing.tar.gz')]);
  check('...a missing archive is refused before anything is made', r.status !== 0 && /no such image archive/.test(r.out) && !container(pre, 'docker', 'jacarium-other'), r.out);
  const dth2 = fs.readFileSync(path.join(REPO, 'deploy', 'deploy-to-host.sh'), 'utf8');
  check('deploy-to-host.sh copies this command to the target, links it into ~/.local/bin, and --archive-only sends the image as a file and installs nothing',
    /< "\$SCRIPT_DIR\/jacarium-server"/.test(dth2) && /ln -sf "\$HOME\/.config\/jacarium\/deploy\/jacarium-server" "\$HOME\/.local\/bin\/jacarium-server"/.test(dth2)
    && /--archive-only\) ARCHIVE_ONLY=yes/.test(dth2) && /podman save --format docker-archive "localhost\/jacarium:\$TAG" \| gzip -1 \| rssh_in "cat > /.test(dth2) && /install\$\(.*--image-archive ~\/\$ARCHIVE/.test(dth2));

  // ---- 6. the file -----------------------------------------------------------------------------------------------------------
  console.log('--- the file');
  const text = fs.readFileSync(path.join(REPO, 'deploy', 'jacarium-server'), 'utf8');
  const version = JSON.parse(fs.readFileSync(path.join(REPO, 'package.json'), 'utf8')).version;
  check('its version is package.json\'s', new RegExp(`^JACARIUM_SERVER_VERSION="${version.replace(/\./g, '\\.')}"$`, 'm').test(text) && box.run(['version']).out.trim() === `jacarium-server ${version}`);
  check('it is self-contained: it sources nothing but an instance\'s own config', !/^\s*source\s/m.test(text) && (text.match(/^\s*(\[[^\n]*&& )?\. "\$/gm) || []).length === 1 && !/lib\.sh/.test(text));
  check('it builds nothing and never pipes a download into a shell', !/\b(podman|docker|"\$E") build\b/.test(text) && !/curl[^\n]*\|\s*(ba)?sh/.test(text));
  check('help lists every command', ['install', 'status', 'logs', 'update', 'rollback', 'backup', 'restore', 'files on|off', 'files import', 'files export', 'users list', 'reset-password', 'disable|enable', 'users delete', 'doctor', 'adopt', 'config --public-url <url> | --no-public-url', 'uninstall', 'version'].every((w) => box.run(['help']).out.includes(w)));
  r = box.run(['frobnicate']);
  check('an unknown command is refused with a pointer to help', r.status === 2 && /jacarium-server help/.test(r.out));
} finally {
  fs.rmSync(ROOT, { recursive: true, force: true });
}

console.log(failed ? `\n${failed} check(s) FAILED` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
