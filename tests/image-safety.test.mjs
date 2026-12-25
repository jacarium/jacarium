#!/usr/bin/env node
/**
 * Nobody's images are removed but one's own.
 *
 * On 2026-12-04 a run of tests/deploy-to-host.test.mjs deleted `localhost/jacarium:latest` and `:previous` from
 * the machine it ran on. The deploy script's pruning (deploy/jacarium-server) removed EVERY image of the project
 * that was not the deployed instance's own - untagging all of its tags - and kept the rollback image under one
 * tag (`previous`) for all instances; the test's cleanup used `rmi -f`. The test's "target" is the podman machine
 * of the developer, whose image store is the developer's own. This test holds what was fixed:
 *
 *   1. THE SCRIPT'S PRUNING, RUN FOR REAL against a fake engine with a store like that machine's: after a deploy
 *      of instance X the only removals are the project's untagged images that no container uses and the tags X
 *      itself deployed earlier. `latest`, another instance's tag and its rollback image, an image somebody
 *      tagged by hand, an untagged image a container uses: all still there. Never by force.
 *   2. the script, read: no `rmi` with force; every loop over the project's images asks for untagged ones only;
 *      the rollback and failed tags carry the instance's name (the default instance keeps `previous`/`failed`).
 *   3. THE TESTS, read: none removes an image by force, prunes an engine's images, containers or volumes at
 *      large, or removes "all" of anything; the test that deploys uses the image guard and fails when an image
 *      that was there before it has moved.
 *   4. the image guard itself (tests/helpers/image-guard.mjs) against the fake engine: it holds what was there -
 *      every image with the project's label, whatever its registry (on 2026-12-25 the deploy test deleted a
 *      pulled quay.io release: the guard knew localhost names only), and the untagged ones - leaves the test's
 *      own tags out, puts back and REPORTS a tag that moved or went, names an image that is gone for good,
 *      removes only its own holding containers, and removeOwnTag never forces.
 *      (The same against a real engine, with throwaway images: tests/image-guard-live.test.mjs.)
 *
 * Hermetic: no container engine is used - a fake `podman` (a script of this test, in a temp dir) answers.
 *
 * Run: node tests/image-safety.test.mjs
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { guardImages, removeOwnTag } from './helpers/image-guard.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail ? ' | ' + String(detail).slice(0, 700) : ''}`); if (!ok) failed++; };
const read = (rel) => fs.readFileSync(path.join(REPO, rel), 'utf8');

// --- a fake engine -------------------------------------------------------------------------------------------------------
// store.json: { images: [{ id, name ('<none>:<none>' when untagged), label }], containers: [{ name, image }], log: [] }
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'jacarium-image-safety-'));
const STORE = path.join(TMP, 'store.json');
const FAKE = path.join(TMP, 'podman');
fs.writeFileSync(FAKE, `#!/usr/bin/env node
const fs = require('fs');
const store = JSON.parse(fs.readFileSync(${JSON.stringify(STORE)}, 'utf8'));
const args = process.argv.slice(2);
const save = () => fs.writeFileSync(${JSON.stringify(STORE)}, JSON.stringify(store));
const out = (lines) => { process.stdout.write(lines.join('\\n') + (lines.length ? '\\n' : '')); };
const find = (ref) => store.images.find((i) => i.name === ref) || store.images.find((i) => i.id === ref || i.id.startsWith(ref));
const used = (id) => store.containers.some((c) => c.image === id);
store.log.push(args.join(' '));
let code = 0;
if (args[0] === 'ps') out(args.join(' ').includes('.Names') ? store.containers.map((c) => c.name) : store.containers.map((c) => c.image));
else if (args[0] === 'images') {
  let list = store.images;
  const filters = args.filter((a, n) => args[n - 1] === '--filter');
  for (const f of filters) {
    if (f.startsWith('label=')) list = list.filter((i) => 'com.jacarium.image=' + i.label === f.slice(6));
    if (f === 'dangling=true') list = list.filter((i) => i.name === '<none>:<none>');
  }
  const format = args[args.indexOf('--format') + 1] || '';
  out(list.map((i) => (format.includes('Repository') ? i.id + ' ' + i.name : i.id)));
} else if (args[0] === 'image' && (args[1] === 'inspect' || args[1] === 'exists')) {
  const image = find(args[args.length - 1]);
  if (!image) code = 1; else if (args[1] === 'inspect') out(['sha256:' + image.id]);
} else if (args[0] === 'rmi') {
  const force = args.includes('-f') || args.includes('--force');
  for (const ref of args.slice(1).filter((a) => !a.startsWith('-'))) {
    const image = find(ref);
    if (!image) { code = 1; continue; }
    const tags = store.images.filter((i) => i.id === image.id);
    if (image.name === ref && tags.length > 1) store.images = store.images.filter((i) => i !== image);          // (only that tag)
    else if (used(image.id) && !force) code = 2;                                                                // (in use: refused)
    else if (image.name !== ref && tags.length > 1 && !force) code = 2;                                         // (by id, several tags: refused)
    else store.images = store.images.filter((i) => i.id !== image.id);
  }
} else if (args[0] === 'untag') {
  const name = args[args.length - 1];
  const image = store.images.find((i) => i.name === name);
  if (image) { if (store.images.filter((i) => i.id === image.id).length > 1) store.images = store.images.filter((i) => i !== image); else image.name = '<none>:<none>'; }
} else if (args[0] === 'tag') {
  const image = find(args[1]);
  if (!image) code = 1;
  else { const old = store.images.find((i) => i.name === args[2]); if (old) { if (store.images.filter((i) => i.id === old.id).length > 1) store.images = store.images.filter((i) => i !== old); else old.name = '<none>:<none>'; } const bare = store.images.find((i) => i.id === image.id && i.name === '<none>:<none>'); if (bare) bare.name = args[2]; else store.images.push({ id: image.id, name: args[2], label: image.label }); }
} else if (args[0] === 'create') {
  const image = find(args[args.length - 1]);
  if (!image) code = 1; else store.containers.push({ name: args[args.indexOf('--name') + 1], image: image.id });
} else if (args[0] === 'rm') {
  const name = args[args.length - 1];
  store.containers = store.containers.filter((c) => c.name !== name);
}
save();
process.exit(code);
`, { mode: 0o755 });
const id = (letter) => letter.repeat(64);
const setStore = (images, containers = []) => fs.writeFileSync(STORE, JSON.stringify({ images, containers, log: [] }));
const store = () => JSON.parse(fs.readFileSync(STORE, 'utf8'));
const names = () => store().images.map((i) => (i.name === '<none>:<none>' ? `untagged-${i.id[0]}` : i.name)).sort();

try {
  // --- 1. the script's pruning, run ------------------------------------------------------------------------------------------
  const remoteHost = read('deploy/jacarium-server');
  const pruneText = (/^ {4}prune_images\(\) \{\n[\s\S]*?^ {4}\}$/m.exec(remoteHost) || [''])[0];
  check('deploy/jacarium-server has prune_images', pruneText.length > 400);
  const runPrune = (instance, tag) => {
    const base = path.join(TMP, 'state');
    fs.mkdirSync(path.join(base, 'deploy'), { recursive: true });
    const previous = instance === 'default' ? 'previous' : `previous-${instance}`;
    const failedTag = instance === 'default' ? 'failed' : `failed-${instance}`;
    const name = instance === 'default' ? 'jacarium' : `jacarium-${instance}`;
    const script = `set -u\nE=podman; ENGINE=podman; CONSOLE_TAG=${tag}; PREVIOUS_TAG=${previous}; FAILED_TAG=${failedTag}; BASE=${base}; CONSOLE_NAME=${name}\n`
      + `image_id() { "$E" image inspect --format '{{.Id}}' "$1" 2>/dev/null | sed 's/^sha256://'; }\nTAG_RECORD="$BASE/deploy/$CONSOLE_NAME.tags"\n${pruneText}\nprune_images\n`;
    return spawnSync('bash', ['-c', script], { encoding: 'utf8', env: { ...process.env, PATH: `${TMP}:${process.env.PATH}` } });
  };
  const machine = () => [
    { id: id('a'), name: 'localhost/jacarium:latest', label: 'deploy' },            // the developer's own build
    { id: id('b'), name: 'localhost/jacarium:previous', label: 'deploy' },          // the default instance's rollback image
    { id: id('c'), name: 'localhost/jacarium:sf-test', label: 'deploy' },           // tagged by hand, for another test
    { id: id('c'), name: 'localhost/jacarium:also-c', label: 'deploy' },
    { id: id('d'), name: 'localhost/jacarium:dt1', label: 'deploy' },               // instance dt1: deployed now
    { id: id('e'), name: 'localhost/jacarium:previous-dt1', label: 'deploy' },      // ...its rollback image
    { id: id('f'), name: '<none>:<none>', label: 'deploy' },                        // a superseded build
    { id: id('g'), name: '<none>:<none>', label: 'deploy' },                        // an untagged image a container uses
    { id: id('h'), name: 'localhost/jacarium:dt2', label: 'deploy' },               // another instance
    { id: id('i'), name: 'localhost/jacarium:previous-dt2', label: 'deploy' },
    { id: id('j'), name: 'localhost/jacarium:v1', label: 'deploy' },                // a tag dt1 deployed earlier
    { id: id('k'), name: 'localhost/other:latest', label: 'somebody-else' },
    { id: id('l'), name: '<none>:<none>', label: 'somebody-else' },
    { id: id('m'), name: 'registry.example.invalid/team/jacarium:9.9.9', label: 'deploy' },   // a release somebody pulled
  ];
  setStore(machine(), [{ name: 'someones-container', image: id('g') }]);
  fs.mkdirSync(path.join(TMP, 'state', 'deploy'), { recursive: true });
  fs.writeFileSync(path.join(TMP, 'state', 'deploy', 'jacarium-dt1.tags'), 'v1\n');
  let r = runPrune('dt1', 'dt1');
  const gone = machine().map((i) => (i.name === '<none>:<none>' ? `untagged-${i.id[0]}` : i.name)).filter((n) => !names().includes(n));
  check('pruning after a deploy of one instance removes the project\'s unused untagged image and the tag that instance deployed before - nothing else',
    r.status === 0 && JSON.stringify(gone.sort()) === JSON.stringify(['localhost/jacarium:v1', 'untagged-f']), `${gone.join(', ')} | ${r.stderr}`);
  check('...latest, the default instance\'s rollback image, a hand-made tag, the other instance and its rollback image are all still there',
    ['localhost/jacarium:latest', 'localhost/jacarium:previous', 'localhost/jacarium:sf-test', 'localhost/jacarium:also-c', 'localhost/jacarium:dt2', 'localhost/jacarium:previous-dt2', 'localhost/jacarium:dt1', 'localhost/jacarium:previous-dt1', 'untagged-g', 'localhost/other:latest', 'untagged-l', 'registry.example.invalid/team/jacarium:9.9.9'].every((n) => names().includes(n)), names().join(', '));
  const removals = store().log.filter((l) => /^(rmi|untag|image prune|system prune)/.test(l));
  check('...nothing was removed by force, and nothing by a tag that is not this instance\'s', removals.length === 2 && !removals.some((l) => /(^| )(-f|--force|-a|--all)( |$)/.test(l)), removals.join(' ; '));
  check('...the instance writes down the tag it runs now', fs.readFileSync(path.join(TMP, 'state', 'deploy', 'jacarium-dt1.tags'), 'utf8') === 'dt1\n');
  // a recorded tag that somebody else's name is: never by a name this instance did not deploy; a hostile record changes nothing
  setStore(machine());
  fs.writeFileSync(path.join(TMP, 'state', 'deploy', 'jacarium-dt1.tags'), 'dt1\nprevious-dt1\nfailed-dt1\n../x\nlatest;rm\n\n');
  r = runPrune('dt1', 'dt1');
  check('the tags an instance keeps (its own, its rollback and failed image) and a record that is not a tag are never removed', r.status === 0 && ['localhost/jacarium:dt1', 'localhost/jacarium:previous-dt1', 'localhost/jacarium:latest'].every((n) => names().includes(n))
    && store().log.filter((l) => /^rmi/.test(l)).length === 2, store().log.filter((l) => /^rmi/.test(l)).join(' ; '));
  // the same image under the old and the new tag: the old TAG goes, the image stays
  setStore([{ id: id('d'), name: 'localhost/jacarium:dt1', label: 'deploy' }, { id: id('d'), name: 'localhost/jacarium:v1', label: 'deploy' }, { id: id('a'), name: 'localhost/jacarium:latest', label: 'deploy' }]);
  fs.writeFileSync(path.join(TMP, 'state', 'deploy', 'jacarium-dt1.tags'), 'v1\n');
  r = runPrune('dt1', 'dt1');
  check('an earlier tag of the image that is deployed now loses the tag only', JSON.stringify(names()) === JSON.stringify(['localhost/jacarium:dt1', 'localhost/jacarium:latest']), names().join(', '));

  // --- 2. the script, read ---------------------------------------------------------------------------------------------------
  const code = remoteHost.split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');
  const forced = code.split('\n').filter((l) => /\brmi\b[^|;\n]*\s(-f|--force)\b/.test(l));
  check('jacarium-server never removes an image by force', forced.length === 0, forced.join(' | '));
  const loops = code.split('\n').filter((l) => /images --filter "label=com\.jacarium\.image=/.test(l));
  check('...every loop over the project\'s images asks for the untagged ones only', loops.length >= 2 && loops.every((l) => /--filter "dangling=true"/.test(l)), loops.join(' | '));
  check('...docker\'s pruning is by the project\'s label and never -a', (code.match(/docker image prune[^\n]*/g) || []).every((l) => /--filter "label=com\.jacarium\.image=/.test(l) && !/\s(-a|--all)\b/.test(l)));
  check('...the rollback and failed tags belong to the instance', /PREVIOUS_TAG="previous-\$INSTANCE"; FAILED_TAG="failed-\$INSTANCE"/.test(code) && !/localhost\/\$image:(previous|failed)\b/.test(code) && !/jacarium:(previous|failed)\b/.test(code));
  const localScript = read('deploy/deploy-to-host.sh').split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');
  check('deploy-to-host.sh itself removes no image', !/\brmi\b/.test(localScript) && !/image prune|system prune/.test(localScript));

  // --- 3. the tests, read ----------------------------------------------------------------------------------------------------
  const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.name === 'node_modules' ? [] : e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
  const testFiles = walk(path.join(REPO, 'tests')).filter((f) => /\.(mjs|js|cjs|py|sh)$/.test(f) && path.basename(f) !== 'image-safety.test.mjs');
  const RULES = [
    ['removes an image by force', /\brmi\b['",\s]+(-f|--force)\b|\brmi\b[^\n]{0,80}['" ](-f|--force)['" ]/],
    ['prunes an engine at large', /\b(system|image|images|volume|container|builder)['",\s]+prune\b/],
    ['removes all images or containers', /\b(rmi|rm)['",\s]+(-a|--all|-af|-fa)\b|\$\((podman|docker) (ps|images) -a?q/],
    ['prunes every image of the project', /prune-images\.sh[^\n]*--all/],
  ];
  const offences = [];
  for (const file of testFiles) {
    const text = fs.readFileSync(file, 'utf8');
    text.split('\n').forEach((line, n) => {
      if (/^\s*(\/\/|\*|#)/.test(line)) return;
      for (const [what, rule] of RULES) if (rule.test(line)) offences.push(`${path.relative(REPO, file)}:${n + 1} ${what}`);
    });
  }
  check(`no test removes an image by force, prunes an engine or removes "all" (${testFiles.length} files read)`, testFiles.length > 100 && offences.length === 0, offences.join(' | '));
  const deployTest = read('tests/deploy-to-host.test.mjs');
  check('the test that deploys holds the images that were there before it, removes its own by their tags, and fails when one moved',
    /guardImages\(\{ own:/.test(deployTest) && /removeOwnTag\(/.test(deployTest) && /imageReport\.moved\.length === 0 && imageReport\.missing\.length === 0 && imageReport\.lost\.length === 0/.test(deployTest) && /guard\.release\(\)/.test(deployTest));
  // a test that runs the project's pruning script against a real engine does it under the guard, and lets go only after its last pruning
  const pruners = testFiles.filter((f) => fs.readFileSync(f, 'utf8').split('\n').some((line) => !/^\s*(\/\/|\*|#)/.test(line) && /'prune-images\.sh'/.test(line)));
  const unguarded = pruners.filter((f) => { const text = fs.readFileSync(f, 'utf8'); return !/guardImages\(/.test(text) || text.lastIndexOf('prune-images.sh') > text.lastIndexOf('guard.release()'); });
  check(`every test that runs deploy/prune-images.sh holds the images that were there before it (${pruners.map((f) => path.basename(f)).join(', ')})`, pruners.length >= 2 && unguarded.length === 0, unguarded.map((f) => path.basename(f)).join(', '));
  check('...tests/container-deploy.test.mjs lets go only after its last pruning, and fails when an image moved or went', /\n  prune\(\);\n[^\n]*\n  imageReport = imageReport \|\| guard\.release\(\);\n\};/.test(read('tests/container-deploy.test.mjs'))
    && /imageReport\.moved\.length === 0 && imageReport\.missing\.length === 0 && imageReport\.lost\.length === 0/.test(read('tests/container-deploy.test.mjs')));

  // --- 4. the image guard ----------------------------------------------------------------------------------------------------
  setStore(machine(), [{ name: 'jacarium-test-image-guard-999999999-0', image: id('a') }, { name: 'someones-container', image: id('g') }]);
  const guard = guardImages({ engine: FAKE, own: (name) => /:(dt1|previous-dt1)$/.test(name) });
  check('the guard writes down every tag of the project that is not the test\'s own, and holds each image with a container of its own',
    guard.before.size === 8 && !guard.before.has('localhost/jacarium:dt1') && !guard.before.has('localhost/other:latest') && guard.held === 9
    && store().containers.filter((c) => c.name.startsWith(`jacarium-test-image-guard-${process.pid}-`)).length === 9, `${guard.before.size} ${guard.held}`);
  check('...by the project\'s label, whatever the registry: a pulled release is held, and so are the untagged images; somebody else\'s are not',
    guard.before.get('registry.example.invalid/team/jacarium:9.9.9') === id('m') && guard.images.has(id('f')) && guard.images.has(id('g')) && !guard.images.has(id('k')) && !guard.images.has(id('l')) && !guard.images.has(id('d')) && !guard.images.has(id('e'))
    && !store().containers.some((c) => /image-guard/.test(c.name) && [id('k'), id('l')].includes(c.image)), [...guard.images.keys()].map((k) => k[0]).join(''));
  check('...a holding container of a run that is gone was removed, nobody else\'s container', !store().containers.some((c) => /999999999/.test(c.name)) && store().containers.some((c) => c.name === 'someones-container'));
  spawnSync(FAKE, ['rmi', 'localhost/jacarium:also-c']);                              // a tag goes
  spawnSync(FAKE, ['tag', id('d'), 'localhost/jacarium:latest']);                     // a tag moves
  spawnSync(FAKE, ['untag', 'registry.example.invalid/team/jacarium:9.9.9']);         // the pulled release loses its name (the 3.1.0 pruning)
  check('...the pulled release cannot be removed either, by its tag or by its id', spawnSync(FAKE, ['rmi', id('m')]).status !== 0 && store().images.some((i) => i.id === id('m')));
  check('...a held image is not removed without force', spawnSync(FAKE, ['rmi', 'localhost/jacarium:previous']).status !== 0 && names().includes('localhost/jacarium:previous'));
  removeOwnTag('localhost/jacarium:dt1', { engine: FAKE });
  removeOwnTag('localhost/jacarium:nothing', { engine: FAKE });
  const report = guard.release();
  check('release() reports what moved and what went, and puts both back', JSON.stringify(report.moved) === '["localhost/jacarium:latest"]' && JSON.stringify(report.missing.sort()) === '["localhost/jacarium:also-c","registry.example.invalid/team/jacarium:9.9.9"]' && report.restored.length === 3 && report.lost.length === 0
    && store().images.find((i) => i.name === 'localhost/jacarium:latest').id === id('a') && store().images.find((i) => i.name === 'localhost/jacarium:also-c').id === id('c')
    && store().images.find((i) => i.name === 'registry.example.invalid/team/jacarium:9.9.9').id === id('m'), JSON.stringify(report));
  check('...removes its own holding containers and only those', JSON.stringify(store().containers.map((c) => c.name)) === '["someones-container"]');
  check('...and nothing here used force', !store().log.some((l) => /(^| )(-f|--force)( |$)/.test(l)) && !names().includes('localhost/jacarium:dt1'), store().log.filter((l) => /-f/.test(l)).join(' ; '));
  check('a second release() does nothing', guard.release().restored.length === 0);
  // an image removed by force although it was held: nothing can put it back - said, by name, and the run fails
  setStore(machine());
  const second = guardImages({ engine: FAKE, loud: false });
  spawnSync(FAKE, ['rmi', '--force', id('m')]);
  const lostReport = second.release();
  check('an image that is gone although it was held is reported as lost with its id and its tags (and not as restored)', lostReport.lost.length === 1 && lostReport.lost[0].id === id('m') && JSON.stringify(lostReport.lost[0].tags) === '["registry.example.invalid/team/jacarium:9.9.9"]'
    && lostReport.missing.includes('registry.example.invalid/team/jacarium:9.9.9') && lostReport.restored.length === 0 && !store().containers.some((c) => /image-guard/.test(c.name)), JSON.stringify(lostReport));
  const guardText = read('tests/helpers/image-guard.mjs').split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n');
  check('...which a test cannot miss: the guard says it on stderr and sets the exit code; it releases on exit and on a signal too', /IMAGE GUARD: an image that was on this machine before the test is GONE/.test(guardText) && /process\.exitCode = 1/.test(guardText) && /process\.on\('exit', release\)/.test(guardText) && /SIGINT: 2, SIGTERM: 15, SIGHUP: 1/.test(guardText));
  check('the guard itself pulls nothing, forces nothing, prunes nothing and makes no image or tag of its own', !/'(pull|build|load|import|commit|push)'/.test(guardText) && !/-f'|--force|prune/.test(guardText) && (guardText.match(/\['tag', /g) || []).length === 1);
} finally {
  fs.rmSync(TMP, { recursive: true, force: true });
}

console.log(failed ? `${failed} check(s) FAILED` : 'All checks passed');
process.exit(failed ? 1 : 0);
