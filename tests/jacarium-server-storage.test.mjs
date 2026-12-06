#!/usr/bin/env node
/**
 * `jacarium-server files storage`: the users' files on a file system of their own (deploy/jacarium-server), RUN for
 * real against fakes - the fake engines of tests/helpers/fake-engine.mjs (a temp HOME, a PATH without this
 * machine's engines) plus stand-ins, written here, for everything that would touch a disk: sudo, findmnt,
 * mountpoint, df, fallocate, mkfs.ext4, e2fsck, resize2fs, systemd-escape, systemctl and chown. NOTHING is
 * mounted, formatted or run as root; every path is inside the test's own temp directory.
 *
 *   1. a mounted directory (--path), rootful Docker: what is refused (the system disk, the disk of the app's
 *      data, a file system without owners, a move without --migrate, a move nobody confirmed), the migration
 *      (the runner stopped, copied, VERIFIED, the old volume kept), the runner bound to the directory without
 *      Docker making it, status and doctor, a later update, backup and restore, and what happens when the copy
 *      is not identical, the target is not empty or too small, or the disk is not mounted (fail closed)
 *   2. a fixed-size image (--size), an adopted podman container: reserved, formatted, a mount unit that
 *      local-fs.target wants; an existing file is never formatted; grow; shrink refused; a mount that fails
 *   3. the script's own words: the unit and the run line take the directory, the help names the commands
 *
 * Not here: a real mount, a real loop device, a real ext4 - the commands are checked as they are given.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeFakeMachine, findBash } from './helpers/fake-engine.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let failed = 0;
const check = (name, ok, detail = '') => { if (!ok) failed += 1; console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail ? ` (${String(detail).split('\n').join(' | ').slice(0, 1800)})` : ''}`); };
if (!findBash()) { console.log('SKIP: no bash 4.4+ here; deploy/jacarium-server needs it'); process.exit(0); }

const ROOT = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'jacarium-storage-test-'));
const REPO_NAME = 'quay.io/zerodayz/jacarium';
const id = (c) => c.repeat(64);
const valuesOf = (c, flag) => c.args.flatMap((x, k) => (c.args[k - 1] === flag ? [x] : []));
const GB = 1024 * 1024 * 1024;

/** A fake machine with the disk tools faked too. `mounts`: "<directory> <source> <type>" lines findmnt answers from. */
function machine(name, options) {
  const dir = path.join(ROOT, name);
  const box = makeFakeMachine(dir, options);
  const script = (file, text) => fs.writeFileSync(path.join(box.bin, file), text, { mode: 0o755 });
  const q = JSON.stringify;
  const calls = path.join(dir, 'calls.log');
  const mounted = path.join(dir, 'mounted');
  const table = path.join(dir, 'mounts');
  const units = path.join(dir, 'systemd');
  fs.mkdirSync(units, { recursive: true });
  for (const f of [calls, mounted, table]) fs.writeFileSync(f, '');
  // sudo: written down, then run as the test's own user (chown to another owner is only written down)
  script('sudo', `#!/bin/sh\nprintf '%s\\n' "sudo $*" >> ${q(calls)}\ncase "$1" in chown) exit 0 ;; esac\nexec "$@"\n`);
  script('chown', `#!/bin/sh\nprintf '%s\\n' "chown $*" >> ${q(calls)}\nexit 0\n`);
  // findmnt -n -o SOURCE,FSTYPE,TARGET --target <path>: a mounted image first, then the table, then the system disk
  script('findmnt', `#!/bin/sh\nfor last; do :; done\nbest=""; line="/dev/root ext4 /"\nwhile read -r where; do [ -n "$where" ] || continue; case "$last/" in "$where"/*) line="/dev/loop7 ext4 $where"; best="$where$where" ;; esac; done < ${q(mounted)}\n`
    + `while read -r where source type; do [ -n "$where" ] || continue; case "$last/" in "$where"/*) [ \${#where} -gt \${#best} ] && { best="$where"; line="$source $type $where"; } ;; esac; done < ${q(table)}\necho "$line"\n`);
  script('mountpoint', `#!/bin/sh\nfor last; do :; done\ngrep -qxF "$last" ${q(mounted)}\n`);
  // df: the numbers of the file <dir>/df ("<1K-blocks> <used> <available>"), or plenty
  script('df', `#!/bin/sh\nfor last; do :; done\n[ -e "$last" ] || { echo "df: $last: No such file or directory" >&2; exit 1; }\nset -- $(cat ${q(path.join(dir, 'df'))} 2>/dev/null || echo "104857600 10485760 94371840")\n`
    + `echo "Filesystem 1024-blocks Used Available Capacity Mounted on"\ncase " $0 $* " in *) ;; esac\necho "fake $1 $2 $3 $(( $2 * 100 / $1 ))% /somewhere"\n`);
  // fallocate -l <bytes> <file>: a file of that length (sparse here; the real one reserves it)
  script('fallocate', `#!/bin/sh\nprintf '%s\\n' "fallocate $*" >> ${q(calls)}\n[ -f ${q(path.join(dir, 'fallocate-fails'))} ] && exit 1\ndd if=/dev/zero of="$3" bs=1 count=0 seek="$2" 2>/dev/null\n`);
  for (const tool of ['mkfs.ext4', 'e2fsck', 'resize2fs']) script(tool, `#!/bin/sh\nprintf '%s\\n' "${tool} $*" >> ${q(calls)}\nexit 0\n`);
  script('systemd-escape', `#!/bin/sh\nfor last; do :; done\nprintf '%s.mount\\n' "$(printf '%s' "\${last#/}" | sed 's/-/\\\\x2d/g; s|/|-|g')"\n`);
  // systemctl: a .mount unit "mounts" its Where= (the list findmnt and mountpoint read); the rest as the shared fake
  script('systemctl', `#!/bin/sh\nprintf '%s\\n' "systemctl $*" >> ${q(calls)}\nfor last; do :; done\ncase "$last" in *.mount)\n  where="$(sed -n 's/^Where=//p' ${q(units)}/"$last" 2>/dev/null)"\n  case " $* " in\n`
    + `    *" stop "*) grep -vxF "$where" ${q(mounted)} > ${q(mounted)}.new; mv ${q(mounted)}.new ${q(mounted)} ;;\n`
    + `    *" start "*|*" enable "*) [ -f ${q(path.join(dir, 'mount-fails'))} ] && exit 1; [ -n "$where" ] && ! grep -qxF "$where" ${q(mounted)} && echo "$where" >> ${q(mounted)} ;;\n  esac\n  exit 0 ;;\nesac\n`
    + 'case "$*" in *is-system-running*) echo running ;; *is-enabled*) echo enabled ;; *is-active*) echo active ;; esac\nexit 0\n');
  const places = { JACARIUM_STORAGE_ROOT: path.join(dir, 'var-lib-jacarium'), JACARIUM_SYSTEMD_DIR: units };
  return {
    ...box, dir, units, places,
    cli: (args, more = {}) => box.run(args, { ...more, extraEnv: { ...places, ...(more.extraEnv || {}) } }),
    calls: () => fs.readFileSync(calls, 'utf8').split('\n').filter(Boolean),
    mounts: (lines) => fs.writeFileSync(table, lines.map((l) => `${l}\n`).join('')),
    mounted: () => fs.readFileSync(mounted, 'utf8').split('\n').filter(Boolean),
    conf: () => fs.readFileSync(path.join(box.home, '.config', 'jacarium', 'deploy-to-host.conf'), 'utf8'),
    volume: (volume) => path.join(dir, 'volumes', volume),
  };
}
/** Files of two accounts as a runner leaves them: folders 0700, a private file, an executable, a link, the uid map. */
function seed(files) {
  for (const [account, text] of [['acc-alice', '# alice\n'], ['acc-bob', '# bob\n']]) {
    fs.mkdirSync(path.join(files, account, 'notes', 'deep'), { recursive: true });
    fs.chmodSync(path.join(files, account), 0o700);
    fs.writeFileSync(path.join(files, account, 'notes', 'one.md'), text, { mode: 0o600 });
    fs.writeFileSync(path.join(files, account, 'notes', 'deep', 'run.sh'), 'echo hi\n', { mode: 0o700 });
    fs.symlinkSync('notes/one.md', path.join(files, account, 'link.md'));
  }
  fs.mkdirSync(path.join(files, '.runner'), { recursive: true, mode: 0o700 });
  fs.chmodSync(files, 0o711);   // (the runner's own mode for /files)
  fs.writeFileSync(path.join(files, '.runner', 'uids.json'), '{"next": 20002, "users": {"acc-alice": 20000, "acc-bob": 20001}}', { mode: 0o600 });
}
const read = (...parts) => { try { return fs.readFileSync(path.join(...parts), 'utf8'); } catch { return null; } };
const mode = (...parts) => fs.statSync(path.join(...parts)).mode & 0o777;
const holdsSeed = (files) => read(files, 'acc-alice', 'notes', 'one.md') === '# alice\n' && read(files, 'acc-bob', 'notes', 'one.md') === '# bob\n'
  && mode(files, 'acc-alice') === 0o700 && mode(files, 'acc-alice', 'notes', 'one.md') === 0o600 && mode(files, 'acc-bob', 'notes', 'deep', 'run.sh') === 0o700
  && fs.readlinkSync(path.join(files, 'acc-alice', 'link.md')) === 'notes/one.md' && /20001/.test(read(files, '.runner', 'uids.json') || '');
const release = (version, c) => ({ [`${REPO_NAME}:${version}`]: { id: id(c), digests: [`${REPO_NAME}@sha256:${id(c)}`] } });

try {
  // ---- 1. a mounted directory, rootful Docker ---------------------------------------------------------------------------
  console.log('--- files storage --path (rootful Docker)');
  const box = machine('disk', { engines: ['docker'], initial: { docker: { security: ['name=seccomp,profile=builtin'], registry: { ...release('4.7.0', 'a'), ...release('4.7.1', 'b') } },
    accounts: { users: { alice: { id: 'acc-alice', uid: 20000, role: 'admin' }, bob: { id: 'acc-bob', uid: 20001 } } } } });
  let r = box.cli(['install', '--yes', '--address', '192.0.2.10', '--name', 'notes.example.test', '--port', '8443', '--files', 'on', '--version', '4.7.0']);
  const runner = () => box.state().docker.containers['jacarium-runner'];
  check('an installation with Files on: the runner has the volume', r.status === 0 && valuesOf(runner(), '-v').includes('jacarium-files:/files'), r.out);
  const volume = box.volume('jacarium-files');
  seed(volume);
  const ssd = path.join(box.dir, 'mnt', 'ssd');
  const stick = path.join(box.dir, 'mnt', 'stick');
  const beside = path.join(box.home, 'beside-the-data');
  for (const d of [ssd, stick, beside]) fs.mkdirSync(d, { recursive: true });
  const target = path.join(ssd, 'jacarium-files');

  r = box.cli(['files', 'storage']);
  check('files storage alone reports: the volume, its space, and that it shares the system disk', r.status === 0 && /files: +volume jacarium-files/.test(r.out) && /space: .* free/.test(r.out) && /WARNING: the users' files share the disk of the system/.test(r.out)
    && /files storage --path/.test(r.out) && /files storage --size/.test(r.out), r.out);
  check('status says the same, and doctor notes it without calling it a failure', /WARNING: the users' files share the disk/.test(box.cli(['status']).out) && /note +the users' files are in the volume jacarium-files, on the disk of the system/.test(box.cli(['doctor']).out));

  const unchanged = () => valuesOf(runner(), '-v').includes('jacarium-files:/files') && runner().running && !/^FILES_DIR=./m.test(box.conf()) && !fs.existsSync(target) && holdsSeed(volume);
  r = box.cli(['files', 'storage', '--path', ssd, '--migrate', '--yes']);
  check('a directory on the system disk is refused (nothing is mounted there)', r.status !== 0 && /is on the system disk/.test(r.out) && /--size <n>G/.test(r.out) && unchanged(), r.out);
  box.mounts([`${ssd} /dev/sda1 ext4`, `${stick} /dev/sdb1 exfat`, `${box.home} /dev/sdc1 ext4`]);
  r = box.cli(['files', 'storage', '--path', stick, '--migrate', '--yes']);
  check('a file system that keeps no owners (exFAT) is refused, and the reason is said', r.status !== 0 && /exfat file system/.test(r.out) && /keeps owners and modes/.test(r.out) && unchanged(), r.out);
  r = box.cli(['files', 'storage', '--path', beside, '--migrate', '--yes']);
  check('the file system of the app\'s data is refused', r.status !== 0 && /holds the app's data/.test(r.out) && unchanged(), r.out);
  r = box.cli(['files', 'storage', '--path', 'relative/dir']);
  check('a path that is not absolute and plain is refused', r.status !== 0 && /absolute path/.test(r.out), r.out);
  r = box.cli(['files', 'storage', '--path', ssd, '--size', '2G']);
  check('--path and --size together are refused', r.status !== 0 && /not both/.test(r.out), r.out);
  r = box.cli(['files', 'storage', '--path', ssd]);
  check('existing files are never moved unasked: without --migrate nothing changes', r.status !== 0 && /Add --migrate/.test(r.out) && /kept, untouched/.test(r.out) && unchanged(), r.out);
  r = box.cli(['files', 'storage', '--path', ssd, '--migrate'], { input: '' });
  check('...and with it the move is asked first: refused without a terminal and without --yes', r.status !== 0 && /--yes/.test(r.out) && unchanged(), r.out);

  // a copy that is not identical: the helper's Python is wrapped so that one file changes after it was unpacked
  const tamper = path.join(box.dir, 'tamper-python');
  fs.writeFileSync(tamper, `#!/bin/sh\n${JSON.stringify(box.env.JACARIUM_TEST_PYTHON)} "$@"; code=$?\nfor last; do :; done\n[ "$last" = unpack ] && echo changed >> ${JSON.stringify(path.join(target, 'acc-bob', 'notes', 'one.md'))}\nexit $code\n`, { mode: 0o755 });
  r = box.cli(['files', 'storage', '--path', ssd, '--migrate', '--yes'], { extraEnv: { JACARIUM_FAKE_HELPER_PYTHON: tamper } });
  check('a copy that differs from the original is refused: removed again, the runner back on the volume, nothing changed', r.status !== 0 && /NOT identical/.test(r.out) && /nothing changed/.test(r.out)
    && fs.readdirSync(target).length === 0 && valuesOf(runner(), '-v').includes('jacarium-files:/files') && runner().running && !/^FILES_DIR=./m.test(box.conf()) && holdsSeed(volume), r.out);
  fs.writeFileSync(path.join(target, 'stray.txt'), 'something else lives here\n');
  r = box.cli(['files', 'storage', '--path', ssd, '--migrate', '--yes']);
  check('a new place that is not empty is refused, and what is in it stays', r.status !== 0 && /is not empty/.test(r.out) && read(target, 'stray.txt') !== null && runner().running && holdsSeed(volume), r.out);
  fs.rmSync(path.join(target, 'stray.txt'));
  fs.writeFileSync(path.join(box.dir, 'df'), '2048 1536 512\n');
  r = box.cli(['files', 'storage', '--path', ssd, '--migrate', '--yes']);
  check('a new place that is too small is refused before anything is copied', r.status !== 0 && /does not fit/.test(r.out) && fs.readdirSync(target).length === 0 && runner().running, r.out);
  fs.rmSync(path.join(box.dir, 'df'));

  const before = box.state().log.length;
  r = box.cli(['files', 'storage', '--path', ssd, '--migrate', '--yes']);
  const log = box.state().log.slice(before);
  const stopAt = log.findIndex((l) => l === 'docker stop jacarium-runner');
  const packAt = log.findIndex((l) => /^docker run --rm [\s\S]* pack$/.test(l));
  const startAt = log.findIndex((l) => /^docker run -d --name jacarium-runner /.test(l));
  check('--migrate: the runner is stopped, the files copied and verified, and only then the runner started on the new place', r.status === 0 && stopAt >= 0 && stopAt < packAt && packAt < startAt
    && /Verified: \d+ files and folders, identical/.test(r.out) && /live in .*mnt\/ssd\/jacarium-files now/.test(r.out), r.out + log.join(' | '));
  check('...every file is there as it was: contents, modes, links, the uid map', holdsSeed(target));
  check('...the directory was given to the runner\'s root (rootful Docker: root) and is 0711', box.calls().some((l) => l === `sudo chown 0:0 ${target}`) && mode(target) === 0o711, box.calls().join(' | '));
  check('...the runner binds the directory WITHOUT Docker making it (--mount, not -v), and nothing else changed about it', valuesOf(runner(), '--mount').join() === `type=bind,source=${target},target=/files`
    && !valuesOf(runner(), '-v').some((v) => /:\/files/.test(v)) && valuesOf(runner(), '--cap-drop').join() === 'ALL' && valuesOf(runner(), '--cap-add').sort().join() === 'CHOWN,KILL,SETGID,SETUID' && runner().running, JSON.stringify(runner().args));
  check('...the old volume is kept, untouched, and how to remove it is said', holdsSeed(volume) && box.state().docker.volumes.includes('jacarium-files') && /old volume jacarium-files is kept, untouched/.test(r.out) && /docker volume rm jacarium-files/.test(r.out), r.out);
  check('...the choice is in the instance\'s config', new RegExp(`^FILES_DIR=${target}$`, 'm').test(box.conf()) && /^FILES_IMAGE=$/m.test(box.conf()), box.conf());
  r = box.cli(['status']);
  check('status: where the files live, on which file system, its space - and no warning any more', new RegExp(`files: +directory ${target} \\(ext4 on /dev/sda1, mounted at ${ssd}\\)`).test(r.out) && /space: .* in all, .* used, .* free/.test(r.out) && !/WARNING: the users' files share/.test(r.out), r.out);
  r = box.cli(['doctor']);
  check('doctor: fine', new RegExp(`ok +the users' files are in ${target}`).test(r.out) && !/FAIL/.test(r.out), r.out);
  r = box.cli(['files', 'storage', '--path', ssd, '--migrate', '--yes']);
  check('asked again for the same place: nothing to do', r.status === 0 && /live in .* already/.test(r.out), r.out);
  r = box.cli(['update', '--version', '4.7.1', '--no-backup']);
  check('an update keeps the storage: the new runner binds the same directory', r.status === 0 && runner().image === id('b') && valuesOf(runner(), '--mount').join() === `type=bind,source=${target},target=/files` && new RegExp(`^FILES_DIR=${target}$`, 'm').test(box.conf()), r.out);

  r = box.cli(['backup', '--to', path.join(box.dir, 'backups')]);
  const backup = (r.out.match(/Backup written: (\S+)/) || [])[1];
  fs.writeFileSync(path.join(target, 'acc-alice', 'notes', 'one.md'), '# changed after the backup\n');
  r = box.cli(['restore', backup, '--yes']);
  check('backup and restore read and write the directory, not the old volume', r.status === 0 && read(target, 'acc-alice', 'notes', 'one.md') === '# alice\n' && holdsSeed(volume), r.out);

  // the disk is gone (not mounted at boot): the directory below the mount point is not there
  fs.renameSync(target, `${target}.away`);
  r = box.cli(['status']);
  check('the storage missing: status says so, and that nothing is written to the system disk', /NOT THERE \(is its disk mounted\?\)/.test(r.out) && /nothing is written to the system disk/.test(r.out), r.out);
  r = box.cli(['doctor']);
  check('...doctor fails, with the fix', r.status !== 0 && /FAIL +the Files storage .* is not there/.test(r.out) && /mount its disk/.test(r.out), r.out);
  const runsBefore = box.state().log.filter((l) => /^docker run -d --name jacarium-runner /.test(l)).length;
  r = box.cli(['files', 'on', '--yes', '--network', 'off']);
  check('...and a runner is NOT started without it (fail closed): said at once, no run, no directory made in its place', r.status !== 0 && !fs.existsSync(target) && /Files storage .* is not there/.test(r.out)
    && box.state().log.filter((l) => /^docker run -d --name jacarium-runner /.test(l)).length === runsBefore, r.out);
  fs.renameSync(`${target}.away`, target);
  r = box.cli(['files', 'on', '--yes', '--network', 'on']);
  check('mounted again: the runner starts on it', r.status === 0 && runner() && runner().running && valuesOf(runner(), '--mount').join() === `type=bind,source=${target},target=/files`, r.out);
  r = box.cli(['uninstall', '--purge', '--yes']);
  check('uninstall --purge never removes a storage of its own, and says so', r.status === 0 && holdsSeed(target) && /users' files kept: directory .*not removed by this command/.test(r.out), r.out);
  check('nothing was formatted, reserved or mounted for --path', !box.calls().some((l) => /mkfs|fallocate|\.mount/.test(l)), box.calls().join(' | '));

  // ---- 2. a fixed-size image, an adopted podman container -------------------------------------------------------------
  console.log('--- files storage --size (podman, adopted)');
  const pod = machine('image', { engines: ['podman'], initial: { podman: { images: { [`${REPO_NAME}:latest`]: id('a') } }, accounts: { users: { alice: { id: 'acc-alice', uid: 20000, role: 'admin' } } } } });
  const podData = path.join(pod.home, 'jacarium-data');
  fs.mkdirSync(podData, { recursive: true });
  pod.engine('podman', ['run', '-d', '--name', 'jacarium', '-p', '8443:8443', '-v', `${podData}:/data:Z,U`, `${REPO_NAME}:latest`]);
  r = pod.cli(['adopt', '--yes']);
  r = pod.cli(['files', 'on', '--yes']);
  const podRunner = () => pod.state().podman.containers['jacarium-runner'];
  check('an adopted podman container with Files on', r.status === 0 && !!podRunner() && valuesOf(podRunner(), '-v').includes('jacarium-files:/files'), r.out);
  seed(pod.volume('jacarium-files'));
  const image = path.join(pod.places.JACARIUM_STORAGE_ROOT, 'jacarium-files.img');
  const mount = path.join(pod.places.JACARIUM_STORAGE_ROOT, 'jacarium-files');
  const store = path.join(mount, 'jacarium-files');
  const unitName = `${mount.slice(1).replace(/-/g, '\\x2d').replace(/\//g, '-')}.mount`;

  r = pod.cli(['files', 'storage', '--size', 'lots']);
  check('--size wants a size', r.status !== 0 && /--size <n>G or <n>M/.test(r.out), r.out);
  r = pod.cli(['files', 'storage', '--size', '1G']);
  check('--size with files present and no --migrate: refused BEFORE an image is made', r.status !== 0 && /Add --migrate/.test(r.out) && !fs.existsSync(image) && pod.calls().every((l) => !/fallocate|mkfs/.test(l)), r.out);
  fs.writeFileSync(path.join(pod.dir, 'df'), '2097152 1048576 1048576\n');
  r = pod.cli(['files', 'storage', '--size', '1G', '--migrate', '--yes']);
  check('an image that would leave the system disk under 1 GB free is refused', r.status !== 0 && /would leave less than 1024 MB for the system/.test(r.out) && !fs.existsSync(image), r.out);
  fs.rmSync(path.join(pod.dir, 'df'));
  fs.mkdirSync(path.dirname(image), { recursive: true });
  fs.writeFileSync(image, 'somebody else\'s file\n');
  r = pod.cli(['files', 'storage', '--size', '1G', '--migrate', '--yes']);
  check('a file that exists already is NEVER formatted', r.status !== 0 && /exists already, and an existing file is never formatted/.test(r.out) && read(image) === 'somebody else\'s file\n' && pod.calls().every((l) => !/mkfs|fallocate/.test(l)), r.out);
  fs.rmSync(image);
  fs.writeFileSync(path.join(pod.dir, 'mount-fails'), '');
  r = pod.cli(['files', 'storage', '--size', '1G', '--migrate', '--yes']);
  check('an image that does not mount: said, and the runner stays on the volume', r.status !== 0 && /did not mount at/.test(r.out) && valuesOf(podRunner(), '-v').includes('jacarium-files:/files') && podRunner().running && !/^FILES_DIR=./m.test(pod.conf()), r.out);
  fs.rmSync(path.join(pod.dir, 'mount-fails'));
  fs.rmSync(image);
  fs.rmSync(path.join(pod.units, unitName));

  // the image is made and mounted, but the copy into it is not identical: nothing is switched, the image stays for the next attempt
  const spoil = path.join(pod.dir, 'tamper-python');
  fs.writeFileSync(spoil, `#!/bin/sh\n${JSON.stringify(pod.env.JACARIUM_TEST_PYTHON)} "$@"; code=$?\nfor last; do :; done\n[ "$last" = unpack ] && echo changed >> ${JSON.stringify(path.join(store, 'acc-alice', 'notes', 'one.md'))}\nexit $code\n`, { mode: 0o755 });
  r = pod.cli(['files', 'storage', '--size', '1G', '--migrate', '--yes'], { extraEnv: { JACARIUM_FAKE_HELPER_PYTHON: spoil } });
  check('the image made, the copy not identical: the runner stays on the volume, the copy is removed', r.status !== 0 && /NOT identical/.test(r.out) && valuesOf(podRunner(), '-v').includes('jacarium-files:/files') && podRunner().running
    && !/^FILES_DIR=./m.test(pod.conf()) && fs.readdirSync(store).length === 0 && pod.mounted().includes(mount), r.out);
  r = pod.cli(['files', 'storage', '--size', '1G', '--migrate', '--yes']);
  check('...and the next attempt uses that image: it is not made, reserved or formatted a second time', /image .* of an earlier attempt is mounted/.test(r.out) && pod.calls().filter((l) => /^sudo mkfs/.test(l)).length === 2 && pod.calls().filter((l) => /^sudo fallocate/.test(l)).length === 2, r.out + pod.calls().join(' | '));
  const calls = pod.calls();
  const unit = read(pod.units, unitName) || '';
  check('--size: the whole size is reserved, then formatted as ext4 - through sudo, on the new file only', r.status === 0 && calls.includes(`sudo fallocate -l ${GB} ${image}`) && calls.includes(`sudo mkfs.ext4 -q -F -m 0 -L jacarium-files ${image}`)
    && calls.indexOf(`sudo fallocate -l ${GB} ${image}`) < calls.indexOf(`sudo mkfs.ext4 -q -F -m 0 -L jacarium-files ${image}`) && fs.statSync(image).size === GB, r.out + calls.join(' | '));
  check('...a mount unit named after its mount point: the image, loop, nodev, nosuid - wanted (not required) by local-fs.target, so it is there before the engine and never stops a boot',
    new RegExp(`^What=${image}$`, 'm').test(unit) && new RegExp(`^Where=${mount}$`, 'm').test(unit) && /^Type=ext4$/m.test(unit) && /^Options=loop,nodev,nosuid,noatime$/m.test(unit) && /^WantedBy=local-fs\.target$/m.test(unit) && !/RequiredBy/.test(unit)
    && calls.some((l) => l === `sudo systemctl enable --now ${unitName}`) && pod.mounted().includes(mount), unit + calls.join(' | '));
  check('...the files moved into a directory BELOW the mount point, verified, owned by this account (rootless: the runner\'s root)', holdsSeed(store) && /Verified: \d+ files and folders, identical/.test(r.out) && !calls.some((l) => /chown 0:0/.test(l)) && mode(store) === 0o711, r.out);
  check('...the runner mounts it with the SELinux label of its own (:Z); podman refuses a source that is not there', valuesOf(podRunner(), '-v').includes(`${store}:/files:Z`) && !valuesOf(podRunner(), '-v').includes('jacarium-files:/files') && podRunner().running, JSON.stringify(podRunner().args));
  check('...the config knows the directory and the image; the old volume is kept', new RegExp(`^FILES_DIR=${store}$`, 'm').test(pod.conf()) && new RegExp(`^FILES_IMAGE=${image}$`, 'm').test(pod.conf()) && holdsSeed(pod.volume('jacarium-files')) && /podman volume rm jacarium-files/.test(r.out), pod.conf());
  r = pod.cli(['status']);
  check('status names the image and its space', new RegExp(`files: +directory ${store}`).test(r.out) && new RegExp(`a fixed-size image, ${image}`).test(r.out), r.out);

  r = pod.cli(['files', 'storage', '--size', '1G']);
  check('the same size again: nothing to do', r.status === 0 && /already: nothing to do/.test(r.out), r.out);
  r = pod.cli(['files', 'storage', '--size', '512M', '--yes']);
  check('a smaller size is refused: an image is never shrunk', r.status !== 0 && /making it smaller is not supported/.test(r.out) && fs.statSync(image).size === GB && !pod.calls().some((l) => /resize2fs/.test(l)), r.out);
  r = pod.cli(['files', 'storage', '--size', '2G'], { input: '' });
  check('growing asks first (the runner stops)', r.status !== 0 && /--yes/.test(r.out) && fs.statSync(image).size === GB, r.out);
  const mark = pod.calls().length;
  const engineMark = pod.state().log.length;
  r = pod.cli(['files', 'storage', '--size', '2G', '--yes']);
  const grow = pod.calls().slice(mark);
  const order = [`sudo systemctl stop ${unitName}`, `sudo fallocate -l ${2 * GB} ${image}`, `sudo e2fsck -f -p ${image}`, `sudo resize2fs ${image}`, `sudo systemctl start ${unitName}`].map((l) => grow.indexOf(l));
  check('grow: the runner stopped, the image unmounted, extended, checked, the file system grown, mounted again, the runner started', r.status === 0 && order.every((n, k) => n >= 0 && (k === 0 || n > order[k - 1])) && fs.statSync(image).size === 2 * GB
    && pod.mounted().includes(mount) && pod.state().log.slice(engineMark).includes('podman stop jacarium-runner') && pod.state().log.slice(engineMark).includes('podman start jacarium-runner') && podRunner().running && holdsSeed(store), r.out + grow.join(' | '));
  check('growing formats nothing', !grow.some((l) => /mkfs/.test(l)));

  // ---- 3. the script's own words ------------------------------------------------------------------------------------
  console.log('--- the script');
  const text = fs.readFileSync(path.join(REPO, 'deploy', 'jacarium-server'), 'utf8');
  check('the Quadlet unit and the podman-run unit take the directory when there is one (a source podman does not make)', /^\}?Volume=\$\(files_source\):\/files:Z$/m.test(text) && / -v \$\(files_source\):\/files:Z /.test(text));
  check('a deploy keeps the storage: apply writes FILES_DIR and FILES_IMAGE back from the stored config', /echo "FILES_DIR=\$FILES_DIR"; echo "FILES_IMAGE=\$FILES_IMAGE"/.test(text) && /FILES_DIR="\$\{FILES_DIR:-\}"; FILES_IMAGE="\$\{FILES_IMAGE:-\}"/.test(text));
  r = box.cli(['help']);
  check('help names the three forms and --migrate', /files storage +where the users' files live/.test(r.out) && /files storage --path <dir> \[--migrate\]/.test(r.out) && /files storage --size <n>G \[--image <file>\] \[--migrate\]/.test(r.out), r.out);
  const doc = fs.readFileSync(path.join(REPO, 'docs', 'SELF_HOSTING.md'), 'utf8');
  check('docs/SELF_HOSTING.md: the section, the two how-tos and the commands', /A disk of their own for Files/.test(doc) && /files storage --path/.test(doc) && /files storage --size/.test(doc) && /--migrate/.test(doc) && /USB SSD/.test(doc));
} finally {
  fs.rmSync(ROOT, { recursive: true, force: true });
}

console.log(failed ? `\n${failed} check(s) FAILED` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
