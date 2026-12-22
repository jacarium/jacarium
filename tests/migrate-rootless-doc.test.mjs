#!/usr/bin/env node
/**
 * deploy/MIGRATE-ROOTLESS.md - moving a deployment that root runs (podman kube play, host directories) to
 * rootless podman - stays what was run for real on a podman machine (rootful store -> a new account, SELinux
 * enforcing, podman 5.3): this test keeps the page and the things it names in step.
 *
 *   - the steps are there, in order, each with its command: the account and its subordinate range, lingering; stop
 *     and pack with numeric owners; root's jacarium-server registration forgotten with `uninstall` (which, for an
 *     installation it only registered, removes the config and nothing else - read from the helper); unpack inside
 *     the account's namespace (podman unshare); the two paths of the pod file; the unit that plays it; the checks;
 *     the helper adopted again under the same instance name; clean-up; going back; the other shapes;
 *   - the values at the top are used by the commands, and their defaults are the names of
 *     deploy/jacarium.kube.files-run.yaml;
 *   - the numbers it gives are the code's: the app's uid (Containerfile), the runner's first uid and how many
 *     (supervisor.py), and they fit the range it asks for;
 *   - every jacarium-server command and option on the page exists in deploy/jacarium-server; every file and
 *     heading it links to exists;
 *   - it warns against `podman kube play --replace` beside the unit, and the helper restarts the unit instead;
 *   - deploy/README.md and docs/SELF_HOSTING.md link to it; it never calls the runner a sandbox, or anything safe.
 *
 * Static: nothing is started. Run: node tests/migrate-rootless-doc.test.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as yaml from 'js-yaml';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail ? ' | ' + String(detail).slice(0, 700) : ''}`); if (!ok) failed++; };
const read = (rel) => fs.readFileSync(path.join(REPO, rel), 'utf8');

const PAGE = 'deploy/MIGRATE-ROOTLESS.md';
const page = read(PAGE);
const helper = read('deploy/jacarium-server');
const code = [...page.matchAll(/```bash\n([\s\S]*?)```/g)].map((m) => m[1]).join('\n');
const section = (title) => { const at = page.indexOf(`\n## ${title}`); if (at < 0) return ''; const end = page.indexOf('\n## ', at + 4); return page.slice(at, end < 0 ? page.length : end); };

// --- the steps ------------------------------------------------------------------------------------------------------
const headings = page.split('\n').filter((l) => /^## /.test(l)).map((l) => l.slice(3));
check('the page has the values, seven numbered steps in order, going back and the other shapes', JSON.stringify(headings.map((h) => h.replace(/^(\d)\..*/, '$1'))) === JSON.stringify(['The values', '1', '2', '3', '4', '5', '6', '7', 'Going back', 'Other rootful shapes']), headings.join(' | '));
const one = section('1. ');
check('1: the account, its subordinate range looked at before one is added, lingering after it', /useradd -m "\$NEW_USER"/.test(one) && /grep "\^\$NEW_USER:" \/etc\/subuid \/etc\/subgid/.test(one) && /usermod --add-subuids \d+-\d+ --add-subgids \d+-\d+ "\$NEW_USER"/.test(one)
  && one.indexOf('usermod --add-subuids') < one.indexOf('loginctl enable-linger "$NEW_USER"') && /no\s+other line of the two files uses/.test(one));
check('...and what is on disk is checked against the range before anything is stopped', /find "\$OLD_BASE\/data" "\$OLD_BASE\/files" -printf '%U\\n%G\\n' \| sort -n \| tail -1/.test(one) && /JACARIUM_RUNNER_UID_BASE/.test(one));
const two = section('2. ');
check('2: stopped first, then packed as root with numeric owners and modes, readable by root only', two.indexOf('podman kube down "$OLD_FILE"') > 0 && two.indexOf('podman kube down "$OLD_FILE"') < two.indexOf('tar -C "$OLD_BASE" --numeric-owner -czpf')
  && /umask 077; tar -C "\$OLD_BASE" --numeric-owner -czpf \/root\/jacarium-rootful\.tgz data files/.test(two));
check('...root\'s registration: what it holds, what update as root would do with it, and the helper\'s own way to forget it', /deploy-to-host\.\$INSTANCE\.conf/.test(two) && /deploy\/\$APP\.release/.test(two) && /plays the OLD file again/.test(two)
  && /jacarium-server uninstall --instance "\$INSTANCE" --yes/.test(two) && /Forgotten here\./.test(two) && /do not remove that directory by hand/.test(two));
// ...and that is what `uninstall` does for an installation it only registered: the config and the release note, nothing else
const uninstall = (/\ncli:uninstall\)\n([\s\S]*?)\n    ;;\n/.exec(helper) || [])[1] || '';
const external = (/if \[ "\$MODE" = external \]; then\n([\s\S]*?)\n    elif /.exec(uninstall) || [])[1] || '';
check('...which, for an externally managed installation, removes its config and release note and touches no container, volume or data', /^\s*rm -f "\$CONF" "\$\(RELEASE_FILE\)"; note "Forgotten here\./.test(external) && external.trim().split('\n').length === 1 && !/"\$E"|volume|rm -rf|find /.test(external), external);
check('...the config is where the page says it is', /CONF="\$BASE\/deploy-to-host\.\$INSTANCE\.conf"/.test(helper) && /BASE="\$HOME\/\.config\/jacarium"/.test(helper) && /RELEASE_FILE\(\) \{ echo "\$BASE\/deploy\/\$CONSOLE_NAME\.release"; \}/.test(helper));
check('...the archive and the pod file are handed over as the account\'s own, mode 600', (two.match(/install -o "\$NEW_USER" -g "\$NEW_USER" -m 600 /g) || []).length === 2 && /"\$OLD_FILE" "\$NEW_FILE"/.test(two));
const three = section('3. ');
check('3: a real login session (not su, not sudo -u), and how to tell', /machinectl shell \$NEW_USER@/.test(three) && /ssh \$NEW_USER@/.test(three) && /Not `su` and not `sudo -u`/.test(three) && /XDG_RUNTIME_DIR/.test(three) && /systemctl --user is-system-running/.test(three));
check('...unpacked inside the account\'s namespace with numeric owners and modes, and looked at from inside it', /podman unshare cat \/proc\/self\/uid_map/.test(three) && /podman unshare tar --numeric-owner -xpzf "\$NEW_HOME\/jacarium-rootful\.tgz"/.test(three)
  && /podman unshare ls -lan "\$NEW_BASE" "\$NEW_BASE\/files"/.test(three) && /podman system migrate/.test(three) && /Cannot change ownership/.test(three) && !/chown/.test(code));
const four = section('4. ');
check('4: the pod file - the two directories and their annotations, nothing else', /sed -i "s#\$OLD_BASE#\$NEW_BASE#g" "\$NEW_FILE"/.test(four) && /grep -c "\$OLD_BASE" "\$NEW_FILE"/.test(four) && /bind-mount-options/.test(four) && /not the\s+port/.test(four));
const five = section('5. ');
check('5: the image pulled into the account\'s store, then the unit that plays the file, enabled', /podman pull "\$\(grep -m1 -o 'quay\.io\/zerodayz\/jacarium\[@:\]/.test(five) && /systemctl --user enable --now "\$UNIT"/.test(five) && five.indexOf('podman pull') < five.indexOf('enable --now'));
check('...and never `podman kube play --replace` by hand while that unit is active: restart the unit', /Do not run `podman kube play --replace` by hand while the unit is active/.test(five) && /systemctl --user restart "\$UNIT"/.test(five));
const six = section('6. ');
check('6: the checks - health, the version, the runner\'s log, the label, an existing account, its files, a run', /podman ps/.test(six) && /api\/version/.test(six) && /podman logs "\$RUNNER"/.test(six) && /ls -dZ/.test(six) && /sign\s+in with an account that existed/.test(six) && /Files/.test(six) && /Run panel/.test(six));
check('...the helper adopted again by the new account under the same instance name, then status, doctor and a dry run of update', /jacarium-server adopt --container "\$APP" --external --kube "\$NEW_FILE" --instance "\$INSTANCE"/.test(six) && /jacarium-server doctor/.test(six)
  && /jacarium-server status --instance "\$INSTANCE"/.test(six) && /jacarium-server update --instance "\$INSTANCE" --version \S.* --dry-run/.test(six));
const seven = section('7. ');
check('7: clean-up names what is root\'s (the socket\'s old volume, the image), keeps root\'s archive, and says how backups are made from now on', /podman volume rm/.test(seven) && /podman image rm/.test(seven) && /Keep `\/root\/jacarium-rootful\.tgz`/.test(seven)
  && /podman unshare tar -C "\$NEW_BASE" --numeric-owner -czpf/.test(seven) && seven.indexOf('systemctl --user stop "$UNIT"') < seven.indexOf('podman unshare tar -C'));
const back = section('Going back');
check('going back: the unit off, the old file played as root, registered again; what was written since is not in it', /systemctl --user disable --now "\$UNIT"/.test(back) && /podman kube play "\$OLD_FILE"/.test(back) && /adopt --container "\$APP" --external --kube "\$OLD_FILE"/.test(back)
  && /written after the move is not in it/.test(back) && /tar -C "\$OLD_BASE" --numeric-owner -xpzf \/root\/jacarium-rootful\.tgz/.test(back));
const other = section('Other rootful shapes');
check('the other shapes: named volumes (export, import), a Quadlet unit, a compose file, the helper\'s own installs - and which of them was run', /podman volume export jacarium-data/.test(other) && /podman volume import jacarium-data/.test(other) && /Quadlet/.test(other)
  && /\/etc\/containers\/systemd/.test(other) && /~\/\.config\/containers\/systemd/.test(other) && /compose\.files-run\.yaml/.test(other) && /jacarium-server install/.test(other) && /deploy-to-host\.sh/.test(other) && /only the volume export and import/.test(other));

// --- the values -----------------------------------------------------------------------------------------------------
const values = section('The values');
const value = (name) => (new RegExp(`^${name}=(\\S+)`, 'm').exec(values) || [])[1];
const used = [...new Set([...code.matchAll(/\$\{?([A-Z_]{3,})\b/g)].map((m) => m[1]))].filter((n) => n !== 'XDG_RUNTIME_DIR');
check('every value a command uses is set at the top, and every value at the top is used', used.every((n) => value(n) !== undefined) && ['OLD_FILE', 'OLD_BASE', 'NEW_USER', 'APP', 'RUNNER', 'INSTANCE', 'NEW_HOME', 'NEW_BASE', 'NEW_FILE', 'UNIT'].every((n) => used.includes(n)), used.filter((n) => value(n) === undefined).join());
const pods = yaml.loadAll(read('deploy/jacarium.kube.files-run.yaml')).filter((d) => d && d.kind === 'Pod');
const names = pods.map((p) => `${p.metadata.name}-${p.spec.containers[0].name}`);
check('the default container names are those of deploy/jacarium.kube.files-run.yaml, and the instance name is what adopt gives that container', names.includes(value('APP')) && names.includes(value('RUNNER')) && value('APP') !== value('RUNNER')
  && (value('APP') === 'jacarium' ? 'default' : value('APP').replace(/^jacarium-/, '')) === value('INSTANCE') && /case "\$target" in jacarium-\*\) INSTANCE="\$\{target#jacarium-\}"/.test(helper), `${names} ${value('APP')} ${value('RUNNER')} ${value('INSTANCE')}`);
check('the unit is podman\'s template, named after the new pod file', value('UNIT') === '"podman-kube@$(systemd-escape' && /UNIT="podman-kube@\$\(systemd-escape "\$NEW_FILE"\)\.service"/.test(values));

// --- the numbers ----------------------------------------------------------------------------------------------------
const supervisor = read('backend/runner/supervisor.py');
const appUid = (/^USER (\d+)/m.exec(read('deploy/Containerfile')) || [])[1];
const base = Number((/'JACARIUM_RUNNER_UID_BASE', (\d+),/.exec(supervisor) || [])[1]);
const count = Number((/'JACARIUM_RUNNER_UID_COUNT', (\d+),/.exec(supervisor) || [])[1]);
const range = /usermod --add-subuids (\d+)-(\d+) --add-subgids (\d+)-(\d+)/.exec(page) || [];
const ids = Number(range[2]) - Number(range[1]) + 1;
check('the numbers are the code\'s: the app\'s uid, the users\' first and last uid, the folder modes', page.includes(`uid ${appUid} with group 0`) && page.includes(`(${base} to ${base + count - 1})`) && /mode 0711/.test(page) && /mode 0700/.test(page)
  && /os\.chmod\(self\.files, 0o711\)/.test(supervisor) && /uids\.json/.test(page) && /'\.runner', 'uids\.json'/.test(supervisor), `${appUid} ${base} ${count}`);
check('...and the range it asks for holds them (65536 ids, the same for uids and gids)', ids === 65536 && range[1] === range[3] && range[2] === range[4] && base + count <= ids && Number(appUid) < ids && /65536 ids or more/.test(page), `${ids}`);

// --- the helper's commands ------------------------------------------------------------------------------------------
const cli = [...code.matchAll(/^\s*(?:#\s*)?jacarium-server (\w+)([^\n#]*)/gm)].map((m) => ({ cmd: m[1], rest: m[2] }));
const known = ((/^\s+(help\|version\|[a-z|]+)\) CMD="cli:\$CMD"/m.exec(helper) || [])[1] || '').split('|');
check('every jacarium-server command on the page exists', cli.length >= 7 && cli.every((c) => known.includes(c.cmd)), cli.filter((c) => !known.includes(c.cmd)).map((c) => c.cmd).join());
const flags = [...new Set(cli.flatMap((c) => c.rest.match(/--[a-z-]+/g) || []))];
// (a switch is in the parser's list; an option with a value is read as ${OPT[name]})
const hasFlag = (f) => new RegExp(`${f}[|)]`).test(helper) || helper.includes(`OPT[${f.slice(2)}]`);
check('...and every option it gives them', flags.length >= 6 && flags.every(hasFlag), flags.filter((f) => !hasFlag(f)).join());
check('the helper restarts the unit that plays a pod file instead of playing it beside the unit - what the page relies on', /kube_unit\(\) \{/.test(helper) && /if \[ -n "\$\{KUBE_UNIT:-\}" \]; then kube_systemctl restart "\$KUBE_UNIT"/.test(helper)
  && /KUBE_UNIT="\$\(kube_unit\)"; play="\$\(kube_play_command\)"/.test(helper) && /knows that a unit plays the file/.test(six));

// --- links, and what it must not say -----------------------------------------------------------------------------------
const anchors = (t) => t.split('\n').filter((l) => /^#+ /.test(l)).map((l) => l.replace(/^#+ /, '').toLowerCase().replace(/[^\w\- ]/g, '').replace(/ /g, '-'));
const links = [...page.matchAll(/\]\(([^)#]*)(#[^)]+)?\)/g)].map((m) => ({ file: m[1] ? path.join(REPO, 'deploy', m[1]) : path.join(REPO, PAGE), anchor: (m[2] || '').slice(1) }));
const dead = links.filter((l) => !fs.existsSync(l.file) || (l.anchor && !anchors(fs.readFileSync(l.file, 'utf8')).includes(l.anchor)));
check('its links lead somewhere (files and headings)', links.length >= 4 && dead.length === 0, dead.map((l) => `${l.file}#${l.anchor}`).join());
check('deploy/README.md lists it and docs/SELF_HOSTING.md sends a rootful deployment there', /`MIGRATE-ROOTLESS\.md` \| \[[^\]]+\]\(MIGRATE-ROOTLESS\.md\)/.test(read('deploy/README.md')) && /\]\(\.\.\/deploy\/MIGRATE-ROOTLESS\.md\)/.test(read('docs/SELF_HOSTING.md')));
check('deploy/README.md says the same about a file that a unit plays', /restart that\s+unit instead/.test(read('deploy/README.md')));
check('it says whose root the runner\'s root is before and after, and never calls anything a sandbox or safe', /the runner's root under rootful podman is the host's root/.test(page) && /the runner's root is that\s+account/.test(page) && !/\bsandbox(ed)?\b|\bsafe\b|\bsafely\b|\bsecure(ly)?\b/i.test(page));
check('no machine name, no address that is not a placeholder, no secret', !/\/Users\/|\/var\/home\//.test(page) && !(page.match(/\b\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}\b/g) || []).length && !/(KEY|TOKEN|PASSWORD|SECRET)[A-Z_]*[=:] ?\S{8,}/.test(page));

console.log(failed ? `${failed} check(s) FAILED` : 'All checks passed');
process.exit(failed ? 1 : 0);
