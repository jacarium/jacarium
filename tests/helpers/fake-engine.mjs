/**
 * A machine made of fakes for the tests of deploy/jacarium-server: a temp HOME, and a PATH that holds ONLY what
 * the test put there plus /usr/bin and /bin - a fake `podman` and/or `docker` (tests/helpers/fake-engine.cjs),
 * and stand-ins for systemctl, loginctl, ip, curl and (when asked for) cosign. The real engines of the machine
 * the test runs on are not on that PATH, so nothing of theirs can be reached.
 *
 *   const box = makeFakeMachine(dir, { engines: ['docker'], cosign: true });
 *   box.run(['install', '--yes', ...])        -> { status, out }
 *   box.engine('docker', ['run', ...])        the fake itself (to seed a container the way a person started it)
 *   box.state() / box.update((s) => { ... })  the JSON state: { log, docker: { images, containers, volumes,
 *                                             registry, digests }, podman: {...}, health, healthOf, accounts, ... }
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..', '..');

export function findBash() {
  for (const candidate of [process.env.JACARIUM_TEST_BASH, '/opt/homebrew/bin/bash', '/usr/local/bin/bash', '/usr/bin/bash', '/bin/bash'].filter(Boolean)) {
    const r = spawnSync(candidate, ['-c', 'echo "${BASH_VERSINFO[0]}${BASH_VERSINFO[1]}"'], { encoding: 'utf8' });
    if (r.status === 0 && Number(r.stdout.trim()) >= 44) return candidate;
  }
  return null;
}

export function makeFakeMachine(dir, { engines = ['docker'], cosign = false, initial = {} } = {}) {
  const bin = path.join(dir, 'bin');
  const home = path.join(dir, 'home');
  const file = path.join(dir, 'state.json');
  fs.mkdirSync(bin, { recursive: true });
  fs.mkdirSync(home, { recursive: true });
  const write = (state) => fs.writeFileSync(file, JSON.stringify(state));
  write({ log: [], health: 'healthy', imageEnv: ['PATH=/opt/app-root/bin:/usr/bin', 'LANG=C.UTF-8'], ...initial });
  const script = (name, text) => fs.writeFileSync(path.join(bin, name), text, { mode: 0o755 });
  for (const name of engines) script(name, `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(path.join(HERE, 'fake-engine.cjs'))} ${JSON.stringify(file)} ${name} "$@"\n`);
  script('systemctl', '#!/bin/sh\ncase "$*" in *is-system-running*) echo running ;; *is-enabled*) echo enabled ;; *is-active*) echo active ;; esac\nexit 0\n');
  script('loginctl', '#!/bin/sh\ncase "$*" in *show-user*) echo yes ;; esac\nexit 0\n');
  script('ip', '#!/bin/sh\necho "192.0.2.1 via 192.0.2.254 dev eth0 src 192.0.2.10 uid 1000"\n');
  script('curl', '#!/bin/sh\nexit 0\n');
  // cosign verify <ref> ...: the digests "signed" for the ref, from the state (cosign: { "<ref>": ["sha256:..."] })
  if (cosign) script('cosign', `#!${process.execPath}\nconst s = JSON.parse(require('fs').readFileSync(${JSON.stringify(file)}, 'utf8'));\nconst d = (s.cosign || {})[process.argv[3]];\nif (!d) { console.error('no matching signatures'); process.exit(1); }\nconsole.log(JSON.stringify(d.map((x) => ({ critical: { image: { 'docker-manifest-digest': x } } }))));\n`);
  const env = { HOME: home, PATH: `${bin}:/usr/bin:/bin`, LANG: 'C', TMPDIR: dir, COPYFILE_DISABLE: '1', JACARIUM_SERVER_POLL: '0.02', JACARIUM_TEST_PYTHON: process.env.JACARIUM_TEST_PYTHON || '/usr/bin/python3',
    JACARIUM_DEPLOY_ETC: path.join(dir, 'etc') };
  fs.mkdirSync(env.JACARIUM_DEPLOY_ETC, { recursive: true });
  for (const f of ['passwd', 'group', 'subuid', 'subgid']) fs.writeFileSync(path.join(env.JACARIUM_DEPLOY_ETC, f), '');
  const bash = findBash();
  const strip = (text) => String(text || '').replace(/\x1b\[[0-9;]*m/g, '');
  return {
    bash, bin, home, file, env,
    state: () => JSON.parse(fs.readFileSync(file, 'utf8')),
    update: (fn) => { const state = JSON.parse(fs.readFileSync(file, 'utf8')); fn(state); write(state); },
    run: (args, { input = '', extraEnv = {} } = {}) => {
      const r = spawnSync(bash, [path.join(REPO, 'deploy', 'jacarium-server'), ...args], { encoding: 'utf8', env: { ...env, ...extraEnv }, input, timeout: 180000 });
      return { status: r.status, out: strip(r.stdout) + strip(r.stderr) };
    },
    engine: (name, args) => spawnSync(path.join(bin, name), args, { encoding: 'utf8', env }),
  };
}
