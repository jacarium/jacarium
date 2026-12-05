#!/usr/bin/env python3
"""
The "app" side of tests/server-files-container.test.mjs: it runs INSIDE a container made from the app image, as
the app's own user (uid 1001, group 0, no capability), with the runner's socket volume mounted and nothing else
of the runner - and talks to the real runner container over the authenticated socket, as backend/server_files.py
does (the same backend/runner_client.py). Synthetic users and files only.

    python3 server_files_container_driver.py /path/to/backend

Prints PASS / FAIL lines; exit code 1 when one failed.
"""
import json
import os
import sys
import time

BACKEND = sys.argv[1]
sys.path.insert(0, BACKEND)
from runner_client import RunnerClient  # noqa: E402

A, B = 'user-a-0001', 'user-b-0002'
results = []
events = []


def check(name, passed, detail=''):
    results.append(bool(passed))
    detail = ' | '.join(str(detail).splitlines())[:1500]
    print(f"{'PASS' if passed else 'FAIL'} - {name}{f' ({detail})' if detail and not passed else ''}", flush=True)


def wait_for(fn, seconds=20.0):
    deadline = time.time() + seconds
    while time.time() < deadline:
        value = fn()
        if value:
            return value
        time.sleep(0.05)
    return fn()


client = RunnerClient(os.environ.get('JACARIUM_RUNNER_SOCKET', '/run/jacarium-runner/runner.sock'), on_event=lambda user, name, payload: events.append((user, name, payload)))
check('the app\'s user reaches the runner over the shared socket with the shared secret', wait_for(client.reachable, 30), client.reason)
check('the runner separates users by uid', (client.info or {}).get('isolation') == 'uid', json.dumps(client.info))

found = client.call('interpreters').get('interpreters') or []
kinds = {i['kind']: i for i in found}
check('discovery in the runner lists bash, sh and python3, with versions and their paths there',
      all(k in kinds for k in ('bash', 'sh', 'python')) and kinds['python']['version'].startswith('3.') and kinds['bash']['version'] and kinds['python']['path'].startswith('/usr/'),
      json.dumps([(i['kind'], i['version'], i['path']) for i in found]))
check('...and nothing of the app\'s own Python environment', not any('/opt/app-root' in i['path'] for i in found), json.dumps([i['path'] for i in found]))
PY, SH, BASH = kinds.get('python', {}).get('id'), kinds.get('sh', {}).get('id'), kinds.get('bash', {}).get('id')


def run(user, name, text, interpreter, seconds=60.0):
    """Write a file into the user's folder, run it, and return (its output, its exit view)."""
    made = client.call('fs.write', user, {'path': name, 'content': text, 'force': True})
    if not made.get('ok'):
        return f'[write failed: {made}]', {}
    started = client.call('run.start', user, {'path': name, 'interpreter': interpreter, 'cwd': 'file'})
    if not started.get('ok'):
        return f'[start failed: {started}]', {}
    mine = lambda: [p for u, n, p in events if u == user and n == 'run' and p.get('key') == name and p.get('id') == started['run']['id']]   # noqa: E731
    wait_for(lambda: any(p.get('type') == 'exit' for p in mine()), seconds)
    return ''.join(c['text'] for p in mine() if p.get('type') == 'output' for c in p['chunks']), next((p['run'] for p in mine() if p.get('type') == 'exit'), {})


# --- a shell script and a Python file, from a user's own folder ----------------------------------------------------
out, ended = run(A, 'hello.sh', 'echo "shell $((6*7))"\nid -u\nid -G\nstat -c "%u %a" .\npwd\n', BASH)
lines = out.split()
uid_a = int(lines[2]) if len(lines) > 2 and lines[2].isdigit() else -1
check('a shell script of the user\'s folder runs', ended.get('exitCode') == 0 and out.startswith('shell 42'), out)
check('...as the user\'s own uid, with no other group, in a folder that is theirs alone (0700)', uid_a >= 20000 and lines[3:5] == [str(uid_a), str(uid_a)] and lines[5] == '700' and lines[6] == f'/files/{A}', out)
out, ended = run(A, 'hello.py', 'import os, sys\nprint("python", sys.version_info[0], 6 * 7, os.getuid(), sys.executable)\n', PY)
check('a Python file of the user\'s folder runs with the runner\'s python3', ended.get('exitCode') == 0 and out.startswith(f'python 3 42 {uid_a} /usr/'), out)
out, ended = run(A, 'posix.sh', 'echo "sh $0 ok"\n', SH)
check('...and POSIX sh', ended.get('exitCode') == 0 and 'ok' in out, out)
out, _ = run(B, 'who.sh', 'id -u\n', BASH)
uid_b = int(out.strip()) if out.strip().isdigit() else -1
check('another user has another uid', uid_b >= 20000 and uid_b != uid_a, out)
client.call('fs.write', B, {'path': 'secret.md', 'content': 'only b\n', 'force': True})

# --- what a user's program can and cannot reach ----------------------------------------------------------------------
probe = f'''
cat /files/{B}/secret.md 2>&1; echo "read:$?"
ls /files/{B} 2>&1 >/dev/null; echo "list:$?"
echo x > /files/{B}/planted 2>/dev/null; echo "write:$?"
ls /files >/dev/null 2>&1; echo "volume:$?"
cat /run/jacarium-runner/secret >/dev/null 2>&1; echo "secret:$?"
cat /files/.runner/uids.json >/dev/null 2>&1; echo "uids:$?"
echo x > /usr/bin/planted 2>/dev/null; echo "rootfs:$?"
ls -A /data 2>/dev/null | wc -l | tr -d " " | sed "s/^/data:/"
env | grep -v "^TMPDIR=\\|^NSS_WRAPPER_" | grep -ci "secret\\|token\\|password\\|JACARIUM" | sed "s/^/env:/"
grep -E "^(CapInh|CapEff|CapPrm|CapBnd|CapAmb|NoNewPrivs)" /proc/self/status | tr -s "\\t " " " | tr "\\n" ";"; echo
echo "home:$HOME tmp:$TMPDIR"
'''
out, _ = run(A, 'probe.sh', probe, BASH)
check('a user\'s program cannot read, list or write another user\'s folder (the kernel refuses: another uid, mode 0700)',
      'only b' not in out and 'read:1' in out and 'list:' in out and 'list:0' not in out and 'write:0' not in out, out)
check('...nor list the volume, read the shared secret or the uid table, or write to the image', 'volume:0' not in out and 'secret:0' not in out and 'uids:0' not in out and 'rootfs:0' not in out, out)
check('...the app\'s data is not there, and its environment holds nothing of the app', 'data:0' in out and 'env:0' in out, out)
check('...it has no capability and cannot gain one (no_new_privs)', 'CapEff: 0000000000000000' in out and 'CapPrm: 0000000000000000' in out and 'CapInh: 0000000000000000' in out
      and 'CapAmb: 0000000000000000' in out and 'NoNewPrivs: 1' in out, out)
check('...its HOME is its folder and its temporary directory its own', f'home:/files/{A} tmp:/tmp/jacarium-runner/{uid_a}' in out, out)
out, _ = run(A, 'sock.py', 'import socket\ns = socket.socket(socket.AF_UNIX)\ntry:\n    s.connect("/run/jacarium-runner/runner.sock")\n    print("connected")\nexcept OSError as e:\n    print("refused", e.errno)\n', PY)
check('...and it cannot connect to the runner\'s socket (only the app can)', out.startswith('refused'), out)
listing = client.call('fs.list', B, {'folder': ''})
check('nothing was planted in the other folder', [f['path'] for f in listing.get('files', [])] == ['secret.md', 'who.sh'], json.dumps(listing))
check('the API refuses the other folder by its path too', client.call('fs.read', A, {'path': f'../{B}/secret.md'}).get('code') == 'invalid-path')

# --- the same from a terminal ------------------------------------------------------------------------------------------
term = client.call('term.start', A, {'folder': '', 'cols': 100, 'rows': 30})
tid = (term.get('terminal') or {}).get('id')
typed = lambda user=A, t=None: ''.join(p.get('data', '') for u, n, p in events if u == user and n == 'terminal' and p.get('id') == (t or tid) and p.get('type') == 'data')   # noqa: E731
client.call('term.send', A, {'id': tid, 'data': f'cat /files/{B}/secret.md; echo "T-$?-$(id -u)"\n'})
check('a terminal is the user\'s shell under the user\'s uid, and cannot read another user\'s folder either',
      wait_for(lambda: f'T-1-{uid_a}' in typed()) and 'only b' not in typed() and 'Permission denied' in typed(), typed()[-300:])

# --- pip, per user, offline ----------------------------------------------------------------------------------------------
wheel = '''
import os, zipfile
name = "tinypkg-0.1-py3-none-any.whl"
with zipfile.ZipFile(name, "w") as z:
    z.writestr("tinypkg/__init__.py", "ANSWER = 42\\n")
    z.writestr("tinypkg-0.1.dist-info/METADATA", "Metadata-Version: 2.1\\nName: tinypkg\\nVersion: 0.1\\n")
    z.writestr("tinypkg-0.1.dist-info/WHEEL", "Wheel-Version: 1.0\\nGenerator: test\\nRoot-Is-Purelib: true\\nTag: py3-none-any\\n")
    z.writestr("tinypkg-0.1.dist-info/RECORD", "")
print("wheel", os.path.getsize(name) > 0)
'''
out, _ = run(A, 'wheel.py', wheel, PY)
out2, ended = run(A, 'venv.sh', 'set -e\npython3 -m venv "$HOME/venv" >/dev/null\n"$HOME/venv/bin/pip" install --no-index --disable-pip-version-check -q ./tinypkg-0.1-py3-none-any.whl\n"$HOME/venv/bin/python" -c "import tinypkg; print(\'venv\', tinypkg.ANSWER)"\n', BASH, 180)
check('pip works per user in a virtual environment in the user\'s own folder (a tiny pure-Python wheel, offline)', 'wheel True' in out and 'venv 42' in out2 and ended.get('exitCode') == 0, out + out2)
out3, ended = run(A, 'user.sh', 'set -e\npython3 -m ensurepip --user >/dev/null 2>&1\npython3 -m pip install --user --no-index --disable-pip-version-check -q ./tinypkg-0.1-py3-none-any.whl\npython3 -c "import tinypkg, os; print(\'user\', tinypkg.ANSWER, tinypkg.__file__.startswith(os.environ[\'HOME\']))"\n', BASH, 180)
check('...and with pip install --user (into the user\'s folder, never system-wide)', 'user 42 True' in out3 and ended.get('exitCode') == 0, out3)
out, _ = run(A, 'system.sh', 'python3 -m pip install --no-index -q ./tinypkg-0.1-py3-none-any.whl --target /usr/lib/python3.14/site-packages 2>&1 | tail -1; echo "system:$?"; ls /usr/lib/python3.14/site-packages | grep -c tinypkg\n', BASH, 120)
check('a system-wide install is not possible', out.strip().endswith('0') and 'tinypkg' not in out.split('system:')[-1], out)

# --- git, per user ------------------------------------------------------------------------------------------------------
# (an image from before 4.7.0 has no git: said, and skipped; JACARIUM_TEST_NEED_GIT=1 makes its absence a failure)
out, _ = run(A, 'has-git.sh', 'command -v git || echo no-git\ncommand -v perl || echo no-perl\n', BASH)
if 'no-git' in out:
    if os.environ.get('JACARIUM_TEST_NEED_GIT') == '1':
        check('git is in the image', False, out)
    else:
        print('SKIP: this image has no git (built before git-core was added) - the git checks are skipped', flush=True)
else:
    check('git is in the runner\'s image, and Perl is not', '/git' in out and 'no-perl' in out, out)
    commit = '''set -e
git config --global user.name "{name}"
git config --global user.email "{mail}"
git config --global init.defaultBranch main
rm -rf "$HOME/repo"; mkdir "$HOME/repo"; cd "$HOME/repo"
git init -q
echo "{name}" > who.txt
git add who.txt
git commit -q -m "first"
git log -1 --format="author:%an <%ae>"
git log --oneline | wc -l | tr -d " " | sed "s/^/commits:/"
git status --short | wc -l | tr -d " " | sed "s/^/dirty:/"
stat -c "config:%u %a" "$HOME/.gitconfig"
'''
    out_a, ended_a = run(A, 'commit.sh', commit.format(name='Alice Example', mail='alice@example.test'), BASH)
    out_b, ended_b = run(B, 'commit.sh', commit.format(name='Bob Example', mail='bob@example.test'), BASH)
    check('git init, add and commit work in a user\'s folder', ended_a.get('exitCode') == 0 and 'commits:1' in out_a and 'dirty:0' in out_a, out_a)
    check('the commit\'s author comes from that user\'s own configuration, which is a file of theirs alone in their folder (0600)',
          'author:Alice Example <alice@example.test>' in out_a and f'config:{uid_a} 600' in out_a and 'author:Bob Example <bob@example.test>' in out_b and f'config:{uid_b} 600' in out_b and ended_b.get('exitCode') == 0, out_a + out_b)
    keys = '''id -un
printf "\\n" | ssh-keygen -q -t ed25519 -N "" >/dev/null 2>&1; echo "keygen:$?"
stat -c "%n %u %a" "$HOME/.ssh" "$HOME/.ssh/id_ed25519" "$HOME/.ssh/id_ed25519.pub" 2>&1
ssh -G example.test 2>&1 | grep -E "^(user|hostname) " | tr "\\n" ";"; echo
env -u LD_PRELOAD ssh -G example.test 2>&1 | head -1
echo "host line" >> "$HOME/.ssh/known_hosts"; stat -c "known:%a" "$HOME/.ssh/known_hosts"
echo "https://alice:synthetic-token@example.test" > "$HOME/.git-credentials"
'''
    out, _ = run(A, 'keys.sh', keys, BASH)
    check('ssh finds the user: their uid has a name and their folder as its home, so ssh-keygen and ssh start, and the key lands in ~/.ssh of THEIR folder with the modes ssh wants (0700, 0600)',
          out.startswith('user\n') and 'keygen:0' in out and f'/files/{A}/.ssh {uid_a} 700' in out and f'/files/{A}/.ssh/id_ed25519 {uid_a} 600' in out and 'user user;' in out and 'known:600' in out, out)
    check('...which is what the preloaded passwd entry is for: without it ssh refuses the uid', 'No user exists for uid' in out, out)
    theft = f'''
cat /files/{A}/.gitconfig 2>&1; echo "config:$?"
ls /files/{A}/.ssh 2>&1; echo "ssh:$?"
cat /files/{A}/.ssh/id_ed25519 2>&1; echo "key:$?"
cat /files/{A}/.git-credentials 2>&1; echo "cred:$?"
grep -c "{B}\\|{uid_b}" /tmp/jacarium-runner/passwd-{uid_a} | sed "s/^/named:/"
echo x >> /tmp/jacarium-runner/passwd-{uid_b} 2>/dev/null; echo "passwd-write:$?"
git -C /files/{A}/repo log 2>&1 | head -1
'''
    out, _ = run(B, 'theft.sh', theft, BASH)
    check('another user cannot read that user\'s ~/.gitconfig, ~/.ssh, key, stored credentials or repository',
          'config:1' in out and 'ssh:0' not in out and 'key:1' in out and 'cred:1' in out and 'Alice' not in out and 'OPENSSH' not in out and 'synthetic-token' not in out, out)
    check('...the passwd file of a user names nobody else, and a user cannot change their own', 'named:0' in out and 'passwd-write:0' not in out, out)
    listing = client.call('fs.list', A, {'folder': ''})
    names = [f['path'] for f in listing.get('files', [])] + [f.get('path') for f in listing.get('folders', [])]
    check('the Files panel never lists or reads the keys and the stored credentials (they are for the terminal)',
          not any(str(n).startswith(('.ssh', '.git-credentials', 'repo/.git')) for n in names) and client.call('fs.read', A, {'path': '.ssh/id_ed25519'}).get('code') == 'invalid-path'
          and client.call('fs.read', A, {'path': '.git-credentials'}).get('code') == 'invalid-path', json.dumps(names))
    client.call('session.restart', A, timeout=30)
    out, _ = run(A, 'again.sh', 'git config --global user.name\ngit -C "$HOME/repo" log -1 --format=%an\nls "$HOME/.ssh" | tr "\\n" " "\n', BASH)
    check('after a new session the configuration, the keys and the repository are still there (HOME is the folder, on the Files volume)', out.startswith('Alice Example\nAlice Example\n') and 'id_ed25519' in out, out)

# --- Stop and Restart end the caller's processes - all of them - and nobody else's ------------------------------------------
term_b = client.call('term.start', B, {'folder': '', 'cols': 80, 'rows': 24})
tid_b = (term_b.get('terminal') or {}).get('id')
out, _ = run(A, 'escape.sh', 'setsid sleep 600 >/dev/null 2>&1 &\necho "pid $!"\nkill -9 -1 2>/dev/null\necho survived\n', BASH)
status = client.call('session.status', B).get('session') or {}
check('kill -9 -1 by one user ends only that user\'s processes: the other user\'s terminal is alive', status.get('state') == 'running' and status.get('terminals') == 1, json.dumps(status) + out)
wait_for(lambda: (client.call('session.status', A).get('session') or {}).get('state') == 'stopped')   # (it ended its own session too)
client.call('session.start', A)
out, _ = run(A, 'detach.sh', 'setsid sleep 600 >/dev/null 2>&1 &\necho "pid $!"\n', BASH)
escaped = out.split()[1] if out.startswith('pid ') else '0'
restarted = client.call('session.restart', A, timeout=30).get('session') or {}
out, _ = run(A, 'after.sh', f'sleep 1.5\nif [ -d /proc/{escaped} ]; then echo alive; cat /proc/{escaped}/cmdline | tr "\\0" " "; else echo gone; fi\nls -d /proc/[0-9]* | wc -l\n', BASH)
check('Restart: a fresh session; even a process that left its process group (setsid) is gone - the kill is by uid - and no zombie is left', restarted.get('state') == 'running' and escaped != '0' and out.startswith('gone') and int(out.split()[-1]) < 12, json.dumps(restarted) + out)
client.call('term.send', B, {'id': tid_b, 'data': 'echo "B-$((20+3))"\n'})
check('...and the other user\'s terminal still answers', wait_for(lambda: 'B-23' in typed(B, tid_b)), typed(B, tid_b)[-200:])
stopped = client.call('session.stop', A, timeout=30).get('session') or {}
check('Stop: no session for the user, the other one runs on', stopped.get('state') == 'stopped' and (client.call('session.status', B).get('session') or {}).get('state') == 'running', json.dumps(stopped))

client.call('session.stop', B, timeout=30)
print(f'{sum(results)}/{len(results)} checks passed', flush=True)
sys.exit(0 if all(results) else 1)
