#!/usr/bin/env node
/**
 * A fake container engine for the tests of deploy/jacarium-server: started as `podman` or `docker` through a
 * wrapper that tests/helpers/fake-engine.mjs writes, it answers the commands the script uses from a JSON file and
 * writes every call down. NO engine is touched, no image, no container, no network.
 *
 *   node fake-engine.cjs <state.json> <podman|docker> <engine arguments...>
 *
 * A container is what it was started with: its mounts, ports, environment, restart policy and labels are read
 * back from its `run` arguments (and from `labels` / `created` a test seeded). What does real work, so that a
 * test can follow real data:
 *   - `run --rm ... --entrypoint python3 -I -c <the packing script>` and `--entrypoint sh -c 'find /dst ...'` (backup and restore) run the
 *     test's Python / the host's sh on the directory behind the mount - a bind mount's own directory, or <dir>/volumes/<name>;
 *   - `exec ... importer.py <folder>` runs THIS TREE's backend/runner/importer.py on the folder behind /files.
 * `python -m accounts ...` is written down and answered from `accounts` in the state (the real command line is
 * tested where it lives: tests/accounts_host_cli.test.py).
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const [FILE, ENGINE, ...a] = process.argv.slice(2);
const DIR = path.dirname(FILE);
const REPO = path.resolve(__dirname, '..', '..');
// Two engine commands on the two ends of a pipe (`exec ... | run ...`, as `files export` does) read and write the
// state at the same time: one at a time, from reading it to writing it back.
const LOCK = `${FILE}.lock`;
let locked = false;
for (let tries = 0; !locked; tries += 1) {
  try { fs.mkdirSync(LOCK); locked = true; } catch { if (tries > 500) { try { fs.rmdirSync(LOCK); } catch { /* another took it */ } tries = 0; } Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10); }
}
const unlock = () => { if (locked) { locked = false; try { fs.rmdirSync(LOCK); } catch { /* gone */ } } };
process.on('exit', unlock);
const s = JSON.parse(fs.readFileSync(FILE, 'utf8'));
const me = s[ENGINE] || (s[ENGINE] = {});
for (const key of ['images', 'containers', 'registry', 'digests']) me[key] = me[key] || {};
me.volumes = me.volumes || [];
s.log.push(`${ENGINE} ${a.join(' ')}`);

const out = (text) => process.stdout.write(`${text}\n`);
const save = () => { const tmp = `${FILE}.${process.pid}`; fs.writeFileSync(tmp, JSON.stringify(s)); fs.renameSync(tmp, FILE); unlock(); };
const done = (code = 0) => { save(); process.exit(code); };
const format = () => (a.includes('--format') ? a[a.indexOf('--format') + 1] : '');
const imageId = (ref) => me.images[ref] || Object.values(me.images).find((id) => id === ref || `sha256:${id}` === ref || id.startsWith(ref));
const VALUE = new Set(['--name', '--hostname', '--restart', '--user', '--userns', '--cap-drop', '--cap-add', '--security-opt', '--tmpfs', '--pids-limit', '--memory', '--cpus', '--network', '-v', '-e', '-p',
  '--label', '--env-file', '-w', '--mount', '--health-cmd', '--health-interval', '--health-timeout', '--health-retries', '--health-start-period', '--entrypoint']);
const values = (args, flag) => args.flatMap((x, k) => (args[k - 1] === flag ? [x] : []));
const first = (args, flag, fallback = '') => values(args, flag)[0] || fallback;
const volumeDir = (name) => { const d = path.join(DIR, 'volumes', name); fs.mkdirSync(d, { recursive: true }); return d; };
const hostOf = (source) => (source.startsWith('/') ? source : volumeDir(source));
// (-v source:destination[:options], and --mount type=bind,source=...,target=... - a directory bound without being made)
const bindOf = (m) => { const f = Object.fromEntries(m.split(',').map((x) => x.split('='))); return { source: f.source || f.src || '', destination: f.target || f.destination || f.dst || '', options: '', volume: false, strict: true }; };
const mountsOf = (c) => [...values(c.args, '-v').map((v) => { const [source, destination, options = ''] = v.split(':'); return { source, destination, options, volume: !source.startsWith('/') }; }), ...values(c.args, '--mount').map(bindOf)];
const envOf = (c) => [...(s.imageEnv || []), ...values(c.args, '-e'), ...values(c.args, '--env-file').flatMap((f) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8').split('\n').filter(Boolean) : []))];
const labelsOf = (c) => ({ ...(/jacarium/.test(c.imageRef) || c.titled ? { 'org.opencontainers.image.title': 'Jacarium' } : {}), ...Object.fromEntries(values(c.args, '--label').map((l) => l.split('='))), ...(c.labels || {}) });
const portsOf = (c) => values(c.args, '-p').map((p) => { const parts = p.split(':'); return parts.length === 3 ? { ip: parts[0], host: parts[1], container: parts[2] } : { ip: '', host: parts[0], container: parts[1] }; });

function split(args) {   // the options of run / exec, then the image or container, then the command
  let n = 0;
  while (n < args.length && args[n].startsWith('-')) n += VALUE.has(args[n]) ? 2 : 1;
  return { options: args.slice(0, n), target: args[n], command: args.slice(n + 1) };
}

function accounts(command) {   // python -m accounts <...>: written down, answered from the state
  const book = s.accounts || {};
  (s.accountCalls = s.accountCalls || []).push(command.join(' '));
  const [verb, name] = command;
  if (verb === 'list-users') { out('USERNAME  ROLE   STATE     DISPLAY NAME'); for (const [n, u] of Object.entries(book.users || {})) out(`${n}  ${u.role || 'user'}  ${u.disabled ? 'disabled' : 'active'}  ${n}`); return 0; }
  const user = (book.users || {})[name];
  if (!user) { process.stderr.write('error: no such user. Known usernames: ' + Object.keys(book.users || {}).join(', ') + '\n'); return 1; }
  if (verb === 'files-place') { out(`${user.id} ${user.uid} /files/${user.id}`); return 0; }
  if (book.refuse) { process.stderr.write(`error: ${book.refuse}\n`); return 1; }
  out(`${verb}: ${name} (synthetic answer of the fake)`);
  return 0;
}

if (a[0] === '--version') { out(ENGINE === 'podman' ? `podman version ${me.version || '5.2.2'}` : `Docker version ${me.version || '29.8.1'}, build 0000000`); done(); }
if (a[0] === 'version') { out(me.version || (ENGINE === 'podman' ? '5.2.2' : '29.8.1')); done(); }
if (a[0] === 'info') {
  const f = format();
  if (me.down) done(1);
  if (f.includes('DockerRootDir')) out(me.rootDir || '/var/lib/docker');
  else if (f.includes('SecurityOptions')) out(JSON.stringify(me.security || ['name=seccomp,profile=builtin', 'name=rootless']));
  else if (f.includes('PidsLimit')) out('true true true');
  done();
}
if (a[0] === 'pull') {
  const ref = a[a.length - 1];
  const entry = me.registry[ref];
  if (!entry) { process.stderr.write(`manifest unknown: ${ref}\n`); done(125); }
  me.images[ref] = entry.id;
  me.digests[entry.id] = entry.digests;
  for (const d of entry.digests) me.images[d] = entry.id;
  out(entry.id);
  done();
}
if (a[0] === 'load') {   // load -i <archive>: the image the state says the archive holds ({ archives: { "<file name>": { ref, id } } })
  const entry = (s.archives || {})[path.basename(a[a.indexOf('-i') + 1] || '')];
  if (!entry) { process.stderr.write('not an image archive\n'); done(125); }
  me.images[entry.ref] = entry.id;
  out(`Loaded image: ${entry.ref}`);
  done();
}
if (a[0] === 'image' && a[1] === 'inspect') {
  const id = imageId(a[a.length - 1]);
  if (!id) done(1);
  const f = format();
  if (f.includes('RepoDigests')) out((me.digests[id] || []).join('\n'));
  else if (f.includes('.Config.Env')) out((s.imageEnv || []).join('\n'));
  else if (f.includes('.Config.User')) out('1001');
  else out(`sha256:${id}`);
  done();
}
if (a[0] === 'image' && (a[1] === 'prune' || a[1] === 'ls')) done();
if (a[0] === 'inspect') {
  const c = me.containers[a[a.length - 1]];
  if (!c) done(1);
  const f = format();
  const labels = labelsOf(c);
  if (f.includes('org.opencontainers.image.title')) out(`${c.imageRef}|${labels['org.opencontainers.image.title'] || ''}|${labels['com.docker.compose.project'] || ''}${labels['io.podman.compose.project'] || ''}|${labels.PODMAN_SYSTEMD_UNIT || ''}|${c.command.join(' ')} `);
  else if (f.includes('PODMAN_SYSTEMD_UNIT')) out(labels.PODMAN_SYSTEMD_UNIT || '');
  else if (f.includes('Labels')) out('');
  else if (f.includes('.State.Health')) out(c.running ? c.health : 'exited');
  else if (f.includes('.State.Running')) out(String(!!c.running));
  else if (f.includes('RestartPolicy')) out(first(c.args, '--restart', 'no'));
  // (a container of a pod - `podman kube play` - has its pod's id, no port bindings of its own, and reports the pod's ports)
  else if (f.trim() === '{{.Pod}}') out(c.pod || '');
  else if (f.includes('json .HostConfig.PortBindings') && c.pod) out('{}');
  else if (f.includes('eq .Destination')) out((mountsOf(c).find((m) => f.includes(`"${m.destination}"`)) || { source: '' }).source);
  else if (f.includes('json .HostConfig.PortBindings') || f.includes('json .NetworkSettings.Ports')) out(JSON.stringify(Object.fromEntries(portsOf(c).map((p) => [`${p.container}/tcp`, [{ HostIp: p.ip, HostPort: String(p.host) }]]))));
  // (as the real engines answer: Docker's binds are the -v arguments as given; podman's have lost Z, z and U -
  // "<source>:<destination>:rw,rprivate,rbind" - and only the command the container was made with still has them)
  else if (f.includes('.Config.CreateCommand')) { if (ENGINE !== 'podman') done(1); out(['podman', 'run', ...c.args, c.imageRef, ...(c.command || [])].join('\n')); }
  else if (f.includes('.HostConfig.Binds')) out(values(c.args, '-v').map((v) => (ENGINE !== 'podman' ? v : `${v.split(':').slice(0, 2).join(':')}:${/(^|,)ro(,|$)/.test(v.split(':')[2] || '') ? 'ro' : 'rw'},rprivate,rbind`)).join('\n'));
  else if (f.includes('range .Mounts') && f.includes('.Destination')) out(mountsOf(c).map((m) => `${m.destination}|${m.source}`).join('\n'));
  else if (f.includes('range .Mounts')) out(mountsOf(c).map((m) => m.source).join(' ') + ' ');
  else if (f.includes('NetworkMode')) out(first(c.args, '--network', ENGINE === 'podman' ? 'slirp4netns' : 'bridge'));
  else if (f.includes('UsernsMode')) out(first(c.args, '--userns'));
  else if (f.includes('.Config.User')) out(first(c.args, '--user', '1001'));
  else if (f.includes('.Config.Hostname')) out(first(c.args, '--hostname', c.id.slice(0, 12)));
  else if (f.includes('.Config.Env')) out(envOf(c).join('\n'));
  else if (f.includes('.Config.Image')) out(c.imageRef);
  else if (f.includes('{{.Id}}')) out(c.id);
  else if (f.includes('.Image')) out(`sha256:${c.image}`);
  done();
}
if (a[0] === 'run') {
  const { options, target, command } = split(a.slice(1));
  const image = imageId(target);
  if (!image) { process.stderr.write(`Unable to find image ${target}\n`); done(125); }
  if (options.includes('--rm')) {
    const entry = first(options, '--entrypoint');
    const mounts = values(options, '-v').map((v) => v.split(':'));
    const mapped = (text) => mounts.reduce((t, [source, destination]) => t.split(destination).join(hostOf(source)), text);
    save();
    if (entry === 'python3' && command[1] === '-c') {
      // the script's own Python, on the directory behind /src or /dst. JACARIUM_FAKE_HELPER_PYTHON picks the
      // interpreter (the test runs restore under more than one: the code must not need a recent Python)
      const r = spawnSync(process.env.JACARIUM_FAKE_HELPER_PYTHON || process.env.JACARIUM_TEST_PYTHON || 'python3', ['-I', '-c', mapped(command[2]), ...command.slice(3)], { stdio: 'inherit' });
      process.exit(r.status === null ? 1 : r.status);
    }
    if (entry === 'sh') {
      const r = spawnSync(entry, command.map(mapped), { stdio: 'inherit' });
      process.exit(r.status === null ? 1 : r.status);
    }
    if (entry === 'python' && command[0] === '-m' && command[1] === 'accounts') { const code = accounts(command.slice(2)); done(code); }
    process.exit(0);
  }
  const name = first(options, '--name');
  if (me.containers[name]) { process.stderr.write('the container name is already in use\n'); done(125); }
  // a bind source that is not there: --mount never makes it (either engine), and podman's -v does not either
  for (const m of [...values(options, '--mount').map(bindOf), ...(ENGINE === 'podman' ? values(options, '-v').map((v) => ({ source: v.split(':')[0] })) : [])]) {
    if (m.source.startsWith('/') && !fs.existsSync(m.source)) { process.stderr.write(`bind source path does not exist: ${m.source}\n`); done(125); }
  }
  for (const v of values(options, '-v')) { const source = v.split(':')[0]; if (!source.startsWith('/') && !me.volumes.includes(source)) me.volumes.push(source); }
  const health = (s.healthOf || {})[image] || s.health || 'healthy';
  me.containers[name] = { args: options, image, imageRef: target, command, running: true, health, id: (s.nextId = (s.nextId || 0) + 1).toString(16).padStart(64, 'c') };
  // (the app's first start leaves its one-time setup code in the data directory)
  const data = values(options, '-v').map((v) => v.split(':')).find((m) => m[1] === '/data');
  if (data && s.setupCode && data[0].startsWith('/') && fs.existsSync(data[0]) && !fs.existsSync(path.join(data[0], 'setup-code'))) fs.writeFileSync(path.join(data[0], 'setup-code'), s.setupCode);
  out(me.containers[name].id);
  done();
}
if (a[0] === 'exec') {
  const { target, command } = split(a.slice(1));
  const c = me.containers[target];
  if (!c || !c.running) { process.stderr.write(`container ${target} is not running\n`); done(1); }
  const line = command.join(' ');
  if (/-m accounts/.test(line)) done(accounts(command.slice(command.indexOf('accounts') + 1)));
  if (command.includes('-c') && /sys\.stdout\.buffer/.test(command[command.indexOf('-c') + 1] || '')) {
    // `files export`: the script's packer, run on the folder behind /files (as the test's own user: the fake has no uids)
    const at = command.indexOf('-c');
    const files = mountsOf(c).find((m) => m.destination === '/files');
    const folder = command[at + 2].replace(/^\/files/, hostOf(files.source));
    (s.exports = s.exports || []).push({ user: first(split(a.slice(1)).options, '--user'), folder: command[at + 2], args: command.slice(at + 3) });
    save();
    const r = spawnSync(process.env.JACARIUM_FAKE_HELPER_PYTHON || process.env.JACARIUM_TEST_PYTHON || 'python3', ['-I', '-c', command[at + 1], folder, ...command.slice(at + 3)], { stdio: 'inherit' });
    process.exit(r.status === null ? 1 : r.status);
  }
  if (/importer\.py/.test(line)) {
    const at = command.findIndex((x) => /importer\.py$/.test(x));
    const files = mountsOf(c).find((m) => m.destination === '/files');
    const folder = command[at + 1].replace(/^\/files/, hostOf(files.source));
    fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
    (s.imports = s.imports || []).push({ user: first(split(a.slice(1)).options, '--user'), folder: command[at + 1], args: command.slice(at + 2) });
    save();
    const r = spawnSync(process.env.JACARIUM_TEST_PYTHON || 'python3', ['-I', path.join(REPO, 'backend', 'runner', 'importer.py'), folder, ...command.slice(at + 2)], { stdio: 'inherit' });
    process.exit(r.status === null ? 1 : r.status);
  }
  // (GET /api/version asked in the container: the version the state gives the image - { versionOf: { "<image id>": "4.7.1" } })
  if (/api\/version/.test(line)) { out(JSON.stringify({ app: (s.versionOf || {})[c.image] || '', protocol: 2 })); done(); }
  if (/openssl x509/.test(line)) { if (/-enddate/.test(line)) out('notAfter=Jan  1 00:00:00 2036 GMT'); done(); }
  done(0);
}
// kube play --replace <file>: the containers of pods (state: `pod` on a container) get the images of the file's
// `image:` lines, in the file's order; an image that is not on the machine fails, as a pull that fails would
if (a[0] === 'kube' && a[1] === 'play') {
  if (ENGINE !== 'podman') done(125);
  const images = fs.readFileSync(a[a.length - 1], 'utf8').split('\n').filter((l) => !/^\s*#/.test(l)).map((l) => (/^\s*(?:-\s+)?image:\s+["']?([^\s"'#]+)/.exec(l) || [])[1]).filter(Boolean);
  const members = Object.values(me.containers).filter((c) => c.pod);
  if (images.some((ref) => !imageId(ref))) { process.stderr.write('Error: unable to find the image\n'); done(125); }
  members.forEach((c, k) => { const ref = images[k]; if (!ref) return; c.imageRef = ref; c.image = imageId(ref); c.running = true; c.health = (s.healthOf || {})[c.image] || s.health || 'healthy'; });
  (s.played = s.played || []).push(images);
  done();
}
if (a[0] === 'rename') { const c = me.containers[a[1]]; if (!c || me.containers[a[2]]) done(1); me.containers[a[2]] = c; delete me.containers[a[1]]; done(); }
if (a[0] === 'rm') { let code = 0; for (const name of a.slice(1).filter((x) => !x.startsWith('-'))) { if (me.containers[name]) delete me.containers[name]; else code = 1; } done(code); }
if (a[0] === 'stop' || a[0] === 'start') { const c = me.containers[a[a.length - 1]]; if (!c) done(1); c.running = a[0] === 'start'; done(); }
if (a[0] === 'tag') { const id = imageId(a[1]); if (!id) done(1); me.images[a[2]] = id; done(); }
if (a[0] === 'rmi') { let code = 0; for (const ref of a.slice(1).filter((x) => !x.startsWith('-'))) { if (me.images[ref]) delete me.images[ref]; else code = 1; } done(code); }
if (a[0] === 'ps') {
  const f = format();
  const filter = a.includes('--filter') ? a[a.indexOf('--filter') + 1].replace(/^name=\^?/, '').replace(/\$$/, '') : null;
  const rows = Object.entries(me.containers).filter(([name]) => !filter || name === filter);
  out(rows.map(([name, c]) => (f.includes('ImageID') ? c.image : f.includes('Status') ? (c.running ? `Up 1 minute (${c.health})` : 'Exited (0)')
    : f.includes('Ports') ? portsOf(c).map((p) => `${p.ip || '0.0.0.0'}:${p.host}->${p.container}/tcp`).join(', ') : name)).join('\n'));
  done();
}
if (a[0] === 'logs') { out(`synthetic log of ${a[a.length - 1]}`); done(); }
if (a[0] === 'volume') {
  const name = a[a.length - 1];
  if (a[1] === 'inspect') { if (!me.volumes.includes(name)) done(1); if (format().includes('Mountpoint')) out(volumeDir(name)); done(0); }
  if (a[1] === 'create') { if (!me.volumes.includes(name)) me.volumes.push(name); out(name); done(); }
  if (a[1] === 'rm') {
    const used = Object.values(me.containers).some((c) => mountsOf(c).some((m) => m.source === name));
    if (!me.volumes.includes(name) || used) done(1);
    me.volumes = me.volumes.filter((v) => v !== name);
    fs.rmSync(path.join(DIR, 'volumes', name), { recursive: true, force: true });
    done();
  }
  if (a[1] === 'ls') { out(me.volumes.join('\n')); done(); }
}
if (a[0] === 'network') done(1);
done(0);
