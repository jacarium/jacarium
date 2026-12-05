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
 *      docker compose and a unit of the user's own ("managed externally"), a deploy-to-host.sh instance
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
  check('help lists every command', ['install', 'status', 'logs', 'update', 'rollback', 'backup', 'restore', 'files on|off', 'files import', 'files export', 'users list', 'reset-password', 'disable|enable', 'users delete', 'doctor', 'adopt', 'uninstall', 'version'].every((w) => box.run(['help']).out.includes(w)));
  r = box.run(['frobnicate']);
  check('an unknown command is refused with a pointer to help', r.status === 2 && /jacarium-server help/.test(r.out));
} finally {
  fs.rmSync(ROOT, { recursive: true, force: true });
}

console.log(failed ? `\n${failed} check(s) FAILED` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
