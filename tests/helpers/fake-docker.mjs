/**
 * A fake `docker` for tests of the deploy scripts: an executable that answers the commands
 * deploy/jacarium-server uses, from a JSON file, and writes every call down. No engine is touched.
 *
 *   const fake = makeFakeDocker(dir, { security: ['name=seccomp,profile=builtin', 'name=cgroupns'], images: { 'localhost/jacarium:t': 'a'.repeat(64) } });
 *   spawnSync('bash', [script, ...], { env: { ...env, PATH: `${fake.bin}:${env.PATH}` } });
 *   fake.state()   // { images, containers: { name: { args, image, running, health } }, volumes: [...], log: [...] }
 *
 * State: images (ref -> id), containers (name -> { args: [...], image: id, running, health }), volumes (names;
 * a `run -v name:/path` makes one, as Docker does), security (docker info's SecurityOptions), limits
 * ({ pids, memory, cpu }: what the host can enforce), health (what a new container's health check reports).
 */
import fs from 'node:fs';
import path from 'node:path';

export function makeFakeDocker(dir, initial = {}) {
  const bin = path.join(dir, 'fake-bin');
  const file = path.join(dir, 'fake-docker.json');
  fs.mkdirSync(bin, { recursive: true });
  const write = (state) => fs.writeFileSync(file, JSON.stringify(state));
  write({ version: '29.8.1', security: ['name=seccomp,profile=builtin', 'name=cgroupns'], limits: { pids: true, memory: true, cpu: true }, health: 'healthy',
    images: {}, containers: {}, volumes: [], log: [], ...initial });
  fs.writeFileSync(path.join(bin, 'docker'), `#!/usr/bin/env node
const fs = require('fs');
const FILE = ${JSON.stringify(file)};
const s = JSON.parse(fs.readFileSync(FILE, 'utf8'));
const a = process.argv.slice(2);
const out = (text) => process.stdout.write(String(text) + '\\n');
// (written whole and renamed: two calls at once (logs of both containers) never leave half a file)
const done = (code = 0) => { const tmp = FILE + '.' + process.pid; fs.writeFileSync(tmp, JSON.stringify(s)); fs.renameSync(tmp, FILE); process.exit(code); };
const format = () => (a.includes('--format') ? a[a.indexOf('--format') + 1] : '');
const imageId = (ref) => s.images[ref] || Object.values(s.images).find((id) => id === ref || id.startsWith(ref));
s.log.push(a.join(' '));
if (a[0] === '--version') { out('Docker version ' + s.version + ', build 0000000'); done(); }
if (a[0] === 'version') { out(s.version); done(); }
if (a[0] === 'info') {
  const f = format();
  if (f.includes('SecurityOptions')) out(JSON.stringify(s.security));
  else if (f.includes('PidsLimit')) out([s.limits.pids, s.limits.memory, s.limits.cpu].join(' '));
  done();
}
if (a[0] === 'image' && a[1] === 'inspect') { const id = imageId(a[a.length - 1]); if (!id) done(1); out(format().includes('.Id') ? 'sha256:' + id : id); done(); }
if (a[0] === 'image' && a[1] === 'prune') done();
if (a[0] === 'inspect') {
  const c = s.containers[a[a.length - 1]];
  if (!c) done(1);
  const f = format();
  if (f.includes('.State.Health')) out(c.running ? c.health : 'exited');
  else if (f.includes('RestartPolicy')) out((c.args[c.args.indexOf('--restart') + 1]) || 'no');
  else if (f.includes('.Image')) out('sha256:' + c.image);
  else if (f.includes('Labels')) out('');
  done();
}
if (a[0] === 'run') {
  const name = a[a.indexOf('--name') + 1];
  if (s.containers[name]) { process.stderr.write('Conflict. The container name is already in use\\n'); done(125); }
  const VALUE = new Set(['--name', '--hostname', '--restart', '--user', '--cap-drop', '--cap-add', '--security-opt', '--tmpfs', '--pids-limit', '--memory', '--cpus', '--network', '-v', '-e', '-p', '--env-file',
    '--health-cmd', '--health-interval', '--health-timeout', '--health-retries', '--health-start-period', '--entrypoint']);
  let n = 1;
  while (n < a.length && a[n].startsWith('-')) n += VALUE.has(a[n]) ? 2 : 1;
  const image = imageId(a[n]);
  if (!image) { process.stderr.write('Unable to find image ' + a[n] + '\\n'); done(125); }
  for (let k = 1; k < n; k++) if (a[k] === '-v' && !a[k + 1].startsWith('/') && !a[k + 1].startsWith('~')) { const v = a[k + 1].split(':')[0]; if (!s.volumes.includes(v)) s.volumes.push(v); }
  s.containers[name] = { args: a.slice(1), image, imageRef: a[n], command: a.slice(n + 1), running: true, health: s.health };
  out('c'.repeat(64));
  done();
}
if (a[0] === 'rm') { for (const name of a.slice(1).filter((x) => !x.startsWith('-'))) delete s.containers[name]; done(); }
if (a[0] === 'stop' || a[0] === 'start') { const c = s.containers[a[a.length - 1]]; if (!c) done(1); c.running = a[0] === 'start'; done(); }
if (a[0] === 'tag') { const id = imageId(a[1]); if (!id) done(1); s.images[a[2]] = id; done(); }
if (a[0] === 'rmi') { let code = 0; for (const ref of a.slice(1).filter((x) => !x.startsWith('-'))) { if (s.images[ref]) delete s.images[ref]; else code = 1; } done(code); }
if (a[0] === 'ps') { const f = format(); out(Object.entries(s.containers).map(([name, c]) => (f.includes('ImageID') ? c.image : f.includes('Status') ? (c.running ? 'Up 1 minute (' + c.health + ')' : 'Exited (0)') : name)).join('\\n')); done(); }
if (a[0] === 'logs') { out('[runner] ready on /run/jacarium-runner/runner.sock (synthetic log of ' + a[a.length - 1] + ')'); done(); }
if (a[0] === 'volume') {
  const name = a[a.length - 1];
  if (a[1] === 'inspect') done(s.volumes.includes(name) ? 0 : 1);
  if (a[1] === 'rm') {
    const used = Object.values(s.containers).some((c) => c.args.some((x, k) => c.args[k - 1] === '-v' && x.split(':')[0] === name));
    if (!s.volumes.includes(name) || used) done(1);
    s.volumes = s.volumes.filter((v) => v !== name);
    done();
  }
  if (a[1] === 'ls') { out(s.volumes.join('\\n')); done(); }
}
if (a[0] === 'network') done(1);
done(0);
`, { mode: 0o755 });
  return { bin, file, state: () => JSON.parse(fs.readFileSync(file, 'utf8')), update: (fn) => { const state = JSON.parse(fs.readFileSync(file, 'utf8')); fn(state); write(state); } };
}
