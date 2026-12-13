#!/usr/bin/env python3
"""
Files, the Run panel and its terminals on a self-hosted server: the app's side (backend/server_files.py) over the
real runner (backend/runner/supervisor.py), which this test starts as a process of its own on a unix socket in a
temp directory.

Hermetic: a temp HOME for the app, a temp directory as the Files volume, synthetic accounts and files, and a temp
PATH for the runner with a FAKE python3 (a shell script, as tests/run-ipc.test.mjs fakes it) and /bin/sh as the
terminal's shell - this machine's interpreters, HOME and clipboard are never used. The runner runs in its `shared`
isolation here (no root on a developer's machine): what per-user uids add is proven in a container by
tests/server-files-container.test.mjs. Only the processes this test started are ended.

What it proves:
  - OFF BY DEFAULT: without JACARIUM_FILES_RUN the endpoints answer 404, the websocket is refused and the
    capability says so;
  - NO FALLBACK: enabled but without a runner every call answers `runner-unavailable`, the status says
    Unavailable with the hint to deploy it - and the app starts no process (subprocess.Popen, os.fork,
    os.posix_spawn, pty.fork are trapped; the app's modules name none of them);
  - a runner that does not separate users is refused by the app unless it was told to accept it;
  - the runner refuses a connection without the shared secret, or with a wrong one;
  - WHO: no session 401, no X-Requested-With 403, a device token 403; a signed-in NON-ADMIN is allowed; only
    an administrator sees the runner's overall status;
  - FILES: create, list, read, save with a version conflict - in the user's own folder (<volume>/<account id>);
    `..`, absolute paths, another account's folder and a symbolic link out of the folder are refused; one
    account cannot list or read another's files;
  - TRUST: nothing runs and no terminal opens before the folder's question was answered (trust-required), the
    answer is remembered per account on the server; a code block needs the document's answer (once / always),
    "always" covers exactly the allowed text, and a shared document is asked about every time;
  - RUNS: output arrives on the owner's socket only; Stop ends the process group; a run longer than the
    server allows is ended; one account cannot stop or see another's run;
  - TERMINALS: the websocket needs the session cookie, the same origin and no device token; keys typed reach
    the shell and its output comes back to the owner only; another account cannot write to it;
  - THE SESSION CONTROLS: Running with counts, Restart ends only the caller's programs (another account's
    terminal stays alive), Stop -> Stopped; the last window gone -> the account's programs are stopped;
  - the runner gone -> Unavailable again; a deleted account's folder is set aside, not deleted.

  backend/venv/bin/python tests/server_files.test.py
Exit code 0 = all checks passed, 1 = failure (details on stdout).
"""
import json
import os
import signal
import socket
import shutil
import subprocess
import sys
import tempfile
import time

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(HERE)
BACKEND = os.path.join(REPO, 'backend')

TMP = os.path.realpath(tempfile.mkdtemp(prefix='jsf-'))
HOME = os.path.join(TMP, 'data')
FILES = os.path.join(TMP, 'files')
SOCK_DIR = os.path.join(TMP, 's')
BIN = os.path.join(TMP, 'bin')
RUN_TMP = os.path.join(TMP, 'tmp')
for d in (HOME, FILES, SOCK_DIR, BIN, RUN_TMP):
    os.makedirs(d)
SOCKET = os.path.join(SOCK_DIR, 'r.sock')
os.environ['HOME'] = HOME
SHARES = os.path.join(TMP, 'share-permissions.json')
os.environ['JACARIUM_CENTRAL_SHARES'] = SHARES
os.environ['JACARIUM_AUTH_MODE'] = 'accounts'
os.environ['JACARIUM_REPORTS_ROOT'] = os.path.join(HOME, 'reports')
os.environ['JACARIUM_RUNNER_SOCKET'] = SOCKET
os.environ['JACARIUM_RUN_DISCONNECT_GRACE'] = '0.6'
for key in ('JACARIUM_ENV_FILE', 'JACARIUM_ACCOUNTS_DB', 'JACARIUM_FILES_RUN', 'JACARIUM_RUNNER_ALLOW_SHARED'):
    os.environ.pop(key, None)

sys.path.insert(0, BACKEND)
os.chdir(BACKEND)
try:
    import flask_socketio  # noqa: F401
except ImportError as e:
    print(f'Missing dependency ({e}). Run with the backend venv: backend/venv/bin/python tests/server_files.test.py')
    sys.exit(1)

import app as app_module  # noqa: E402
import accounts  # noqa: E402
import extensions  # noqa: E402
import server_files  # noqa: E402
from user_context import user_home_for  # noqa: E402

results = []


def check(name, passed, detail=''):
    results.append((name, bool(passed)))
    print(f"{'PASS' if passed else 'FAIL'} - {name}{f' ({detail})' if detail and not passed else ''}")


def write(path, text, mode=0o644):
    with open(path, 'w', encoding='utf-8') as handle:
        handle.write(text)
    os.chmod(path, mode)


# the fake interpreters: a "python3" that is a shell script (scripts in this test are shell), and sh
write(os.path.join(BIN, 'python3'), '#!/bin/sh\nif [ "$1" = "--version" ]; then echo "Python 3.14.0"; exit 0; fi\nexec /bin/sh "$@"\n', 0o755)
write(os.path.join(BIN, 'sh'), '#!/bin/sh\nexec /bin/sh "$@"\n', 0o755)
os.symlink('/bin/sleep', os.path.join(BIN, 'sleep'))   # (what the synthetic scripts call)
PY = f'detected:{os.path.join(BIN, "python3")}'

BASE = 'https://console.test'
HDR = {'X-Requested-With': 'Jacarium'}
NS = '/ws/server-files'
alice = accounts.create_user('alice', 'alices password', role='admin', require_empty=True)
bob = accounts.create_user('bob', 'bobs password')
carol = accounts.create_user('carol', 'carols password')
COOKIES = {u['id']: accounts.create_session(u['id']) for u in (alice, bob, carol)}
web = app_module.app.test_client()
CLIENTS = {}
for _u in (alice, bob, carol):
    CLIENTS[_u['id']] = app_module.app.test_client()
    CLIENTS[_u['id']].set_cookie('__Host-jacarium_session', COOKIES[_u['id']], domain='console.test', path='/', secure=True)


def headers(user=None, csrf=True, extra=None):
    h = dict(HDR) if csrf else {}
    h.update(extra or {})
    return h


def http(user):
    return CLIENTS[user['id']] if user else web


def call(user, channel, *args, **kw):
    r = http(user).post('/api/server-files/call', json={'channel': channel, 'args': list(args)}, headers=headers(user, **kw), base_url=BASE)
    return r.get_json() if r.status_code == 200 else {'http': r.status_code, **(r.get_json(silent=True) or {})}


def status(user):
    r = http(user).get('/api/server-files/status', headers=headers(user), base_url=BASE)
    return r.status_code, (r.get_json(silent=True) or {})


def connect(user=None, cookie=None, extra=None):
    h = dict(extra or {})
    value = cookie or (COOKIES[user['id']] if user else None)
    if value:
        h['Cookie'] = f'__Host-jacarium_session={value}'
    return extensions.socketio.test_client(app_module.app, namespace=NS, headers=h or None)


def events(sock, name=None):
    got = sock.get_received(NS)
    return [e['args'][0] for e in got if (name is None or e['name'] == name) and e.get('args')]


def wait_for(fn, seconds=8.0):
    deadline = time.time() + seconds
    while time.time() < deadline:
        value = fn()
        if value:
            return value
        time.sleep(0.05)
    return fn()


def finished(sock, key, seconds=8.0):
    """(what the run of `key` printed, its exit view or {}) once it has ended."""
    got = []
    wait_for(lambda: got.extend(e for e in events(sock, 'run:event') if e.get('key') == key) or any(e.get('type') == 'exit' for e in got), seconds)
    return ''.join(c['text'] for e in got if e.get('type') == 'output' for c in e['chunks']), next((e['run'] for e in got if e.get('type') == 'exit'), {})


runner = None


def start_runner(**extra):
    global runner
    env = {'PATH': BIN, 'JACARIUM_RUN_PATH': BIN, 'JACARIUM_RUNNER_FILES': FILES, 'JACARIUM_RUNNER_SOCKET': SOCKET, 'JACARIUM_RUNNER_ISOLATION': 'shared',
           'JACARIUM_RUNNER_ALLOW_UNMOUNTED': '1', 'JACARIUM_RUNNER_SHELL': '/bin/sh', 'TMPDIR': RUN_TMP, 'JACARIUM_RUN_TIMEOUT': '3', 'JACARIUM_RUN_TERMINAL_IDLE': '2', **extra}
    runner = subprocess.Popen([sys.executable, '-I', os.path.join(BACKEND, 'runner', 'supervisor.py')], env=env, stdout=subprocess.DEVNULL, stderr=subprocess.STDOUT)

    def listening():
        try:
            with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as probe:
                probe.connect(SOCKET)
            return True
        except OSError:
            return False
    wait_for(listening)
    server_files.client()._last_attempt = 0.0   # (the app tries again at once, not a second later)


def stop_runner():
    global runner
    if runner and runner.poll() is None:
        runner.send_signal(signal.SIGTERM)   # (only the process this test started; it ends its own sessions)
        try:
            runner.wait(10)
        except subprocess.TimeoutExpired:
            runner.kill()
    runner = None


try:
    # --- off by default ---------------------------------------------------------------------------------------------
    code, _ = status(bob)
    check('off by default: the status endpoint answers 404', code == 404, str(code))
    check('off by default: a call answers 404', call(bob, 'fs.list', '').get('http') == 404)
    r = http(bob).post('/api/server-files/media', json={'path': 'a.png'}, headers=headers(bob), base_url=BASE)
    check('off by default: the media endpoint answers 404', r.status_code == 404)
    check('off by default: the websocket is refused', not connect(bob).is_connected(NS))
    caps = http(bob).get('/api/capabilities', headers=headers(bob), base_url=BASE).get_json()
    check('off by default: the capability says so', caps['capabilities'].get('serverFiles') == {'enabled': False}, json.dumps(caps['capabilities'].get('serverFiles')))

    os.environ['JACARIUM_FILES_RUN'] = 'on'
    caps = http(bob).get('/api/capabilities', headers=headers(bob), base_url=BASE).get_json()
    check('enabled by the administrator\'s switch: the capability is on for a signed-in user', caps['capabilities'].get('serverFiles') == {'enabled': True})
    caps = web.get('/api/capabilities', base_url=BASE).get_json()
    check('...and not for someone who is not signed in', caps['capabilities'].get('serverFiles', {'enabled': False}) == {'enabled': False})

    # --- no runner: nothing falls back to the app --------------------------------------------------------------------
    spawned = []
    import pty
    real = (subprocess.Popen, os.fork, os.posix_spawn, pty.fork, os.system)

    def trap(name):
        def trapped(*a, **k):
            spawned.append(name)
            raise RuntimeError(f'the app must not start a process ({name})')
        return trapped
    subprocess.Popen, os.fork, os.posix_spawn, pty.fork, os.system = trap('Popen'), trap('fork'), trap('posix_spawn'), trap('pty.fork'), trap('system')
    try:
        answers = [
            call(bob, 'fs.list', ''), call(bob, 'fs.createFile', '', 'x.md', 'x'), call(bob, 'fs.read', 'x.md'),
            call(bob, 'run.start', 'x.py', {'trustFolder': True}), call(bob, 'terminal.start', {'folder': '', 'trustFolder': True}),
            call(bob, 'run.startBlock', {'source': {'kind': 'document', 'id': 'd1', 'title': 'D'}, 'ordinal': 1, 'info': 'sh', 'text': 'echo no\n'}, {'consent': 'once', 'trustFolder': True}),
            call(bob, 'run.status'), call(bob, 'session.start'),
        ]
        code, st = status(bob)
    finally:
        subprocess.Popen, os.fork, os.posix_spawn, pty.fork, os.system = real
    check('no runner: every call answers runner-unavailable', all(a.get('ok') is False and a.get('code') == 'runner-unavailable' for a in answers), json.dumps([a.get('code') for a in answers]))
    check('no runner: the message says nothing is run in the app', all('nothing is run in the app' in a.get('message', '') for a in answers), answers[0].get('message', ''))
    check('no runner: the app started no process', spawned == [], str(spawned))
    check('no runner: the status is Unavailable, with how to deploy the runner', code == 200 and st['session']['state'] == 'unavailable' and 'jacarium-runner.container' in st['session']['hint'], json.dumps(st))
    check('no runner: the terminals say why there are none', call(bob, 'terminal.all').get('available') is False)
    check('no runner: no file was written for the user anywhere', not os.listdir(FILES) and not os.path.exists(os.path.join(user_home_for(bob['id']), 'x.md')))
    words = ('subprocess', 'Popen', 'os.system', 'os.fork', 'os.exec', 'os.spawn', 'posix_spawn', 'import pty', 'openpty', 'multiprocessing')
    named = [(name, w) for name in ('server_files.py', 'server_files_logic.py', 'runner_client.py') for w in words
             if any(w in line and not line.lstrip().startswith(('#', '"""')) and 'import' in line or f'{w}(' in line for line in open(os.path.join(BACKEND, name), encoding='utf-8'))]
    check('the app\'s modules for this feature name no way to start a process', named == [], str(named))

    # --- the runner, and who may talk to it -----------------------------------------------------------------------------
    start_runner()
    check('the runner made its socket and the shared secret (not readable by others)', os.path.exists(SOCKET) and (os.stat(os.path.join(SOCK_DIR, 'secret')).st_mode & 0o007) == 0)
    sys.path.insert(0, BACKEND)
    from runner import wire

    def raw(first):
        with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as s:
            s.settimeout(8)
            s.connect(SOCKET)
            wire.send(s, first)
            try:
                reply = wire.receive(s)
                try:
                    wire.send(s, {'id': 2, 'op': 'fs.list', 'user': bob['id'], 'args': {'folder': ''}})
                    return reply, wire.receive(s)
                except (EOFError, OSError):
                    return reply, None
            except (EOFError, OSError):
                return None, None
    first, second = raw({'id': 1, 'op': 'fs.list', 'user': bob['id'], 'args': {'folder': ''}})
    check('the runner refuses a request without the shared secret, and closes', (first or {}).get('code') == 'unauthenticated' and second is None, json.dumps([first, second]))
    first, second = raw({'auth': 'x' * 64})
    check('the runner refuses a wrong secret', (first or {}).get('code') == 'unauthenticated' and second is None)
    check('...and made no folder for the user it was asked about', not os.path.exists(os.path.join(FILES, bob['id'])))

    answer = call(bob, 'fs.list', '')
    check('a runner that does not separate users is refused by the app', answer.get('code') == 'runner-unavailable' and 'does not separate users' in answer.get('message', ''), json.dumps(answer))
    os.environ['JACARIUM_RUNNER_ALLOW_SHARED'] = '1'   # (this test's runner has no root: see the header)

    # --- who --------------------------------------------------------------------------------------------------------------
    r = web.post('/api/server-files/call', json={'channel': 'fs.list', 'args': ['']}, headers=HDR, base_url=BASE)
    check('not signed in: 401', r.status_code == 401, str(r.status_code))
    r = http(bob).post('/api/server-files/call', json={'channel': 'fs.list', 'args': ['']}, headers=headers(bob, csrf=False), base_url=BASE)
    check('without the X-Requested-With header: 403', r.status_code == 403, str(r.status_code))
    _token_id, token = accounts.create_device_token(bob['id'], 'laptop')
    r = web.post('/api/server-files/call', json={'channel': 'fs.list', 'args': ['']}, headers={**HDR, 'Authorization': f'Bearer {token}'}, base_url=BASE)
    check('a device token (a linked desktop) is refused: 403', r.status_code == 403 and r.get_json().get('code') == 'browser-only', f'{r.status_code}')
    answer = call(bob, 'fs.list', '')
    check('a signed-in non-admin is allowed', answer.get('ok') is True and answer.get('files') == [], json.dumps(answer))
    check('...in a folder of their own: <volume>/<account id>, mode 0700', os.path.isdir(os.path.join(FILES, bob['id'])) and (os.stat(os.path.join(FILES, bob['id'])).st_mode & 0o777) == 0o700)
    code, st = status(bob)
    check('a non-admin sees their session, not the runner\'s overall status', code == 200 and st['session']['state'] == 'running' and 'runner' not in st, json.dumps(st))
    code, st = status(alice)
    check('an administrator also sees the runner (version, sessions, since when) - read-only', st.get('runner', {}).get('version') == 1 and st['runner'].get('sessions') == 1 and st['runner'].get('startedAt'), json.dumps(st))

    # --- Files ------------------------------------------------------------------------------------------------------------
    made = call(bob, 'fs.createFile', '', 'notes', '# Bob\n')
    check('a new file gets .md and is in the user\'s folder', made.get('ok') and made['file']['path'] == 'notes.md' and os.path.isfile(os.path.join(FILES, bob['id'], 'notes.md')), json.dumps(made))
    read = call(bob, 'fs.read', 'notes.md')
    check('it is read back with its version', read.get('ok') and read['file']['content'] == '# Bob\n' and len(read['file']['version']) == 64)
    saved = call(bob, 'fs.write', 'notes.md', '# Bob 2\n', {'expectedVersion': read['file']['version']})
    stale = call(bob, 'fs.write', 'notes.md', '# Bob 3\n', {'expectedVersion': read['file']['version']})
    check('a save names the version it saw; a stale one is a conflict and writes nothing', saved.get('saved') is True and stale.get('saved') is False and stale.get('conflict') is True
          and open(os.path.join(FILES, bob['id'], 'notes.md')).read() == '# Bob 2\n', json.dumps([saved, stale]))
    call(alice, 'fs.createFile', '', 'secret.md', 'alice only\n')
    listing = call(alice, 'fs.list', '')
    check('one account does not see another\'s files', [f['path'] for f in listing.get('files', [])] == ['secret.md'], json.dumps(listing))
    check('...and cannot read one by its name', call(alice, 'fs.read', 'notes.md').get('code') == 'not-found')
    escapes = ['../' + alice['id'] + '/secret.md', '/etc/passwd', 'a/../../x', '..', './notes.md', 'a\\b', f'{alice["id"]}/secret.md/../secret.md', 'x\0y']
    codes = [call(bob, 'fs.read', p).get('code') for p in escapes]
    check('.. , absolute paths and another account\'s folder are refused', all(c == 'invalid-path' for c in codes), json.dumps(codes))
    codes = [call(bob, 'fs.write', '../' + alice['id'] + '/secret.md', 'x', {'force': True}).get('code'), call(bob, 'fs.list', '..').get('code'),
             call(bob, 'fs.move', 'notes.md', '../' + alice['id']).get('code'), call(bob, 'fs.rename', 'notes.md', '../x.md').get('code'),
             call(bob, 'fs.createFile', '..', 'x.md', '').get('code'), call(bob, 'fs.trash', '../' + alice['id']).get('code'), call(bob, 'run.start', '../' + alice['id'] + '/secret.md', {'trustFolder': True}).get('code')]
    check('...for writing, listing, moving, renaming, creating, deleting and running too', all(c in ('invalid-path', 'invalid-name') for c in codes), json.dumps(codes))
    os.symlink(os.path.join(FILES, alice['id']), os.path.join(FILES, bob['id'], 'door'))
    os.symlink(os.path.join(FILES, alice['id'], 'secret.md'), os.path.join(FILES, bob['id'], 'link.md'))
    codes = [call(bob, 'fs.read', 'door/secret.md').get('code'), call(bob, 'fs.read', 'link.md').get('code'), call(bob, 'fs.list', 'door').get('code'),
             call(bob, 'fs.write', 'door/new.md', 'x', {'force': True}).get('code')]
    check('a symbolic link out of the folder is refused (read, list, write)', all(c == 'outside-root' for c in codes), json.dumps(codes))
    check('...and is not listed', [f['path'] for f in call(bob, 'fs.list', '').get('files', [])] == ['notes.md'] and call(bob, 'fs.list', '').get('folders') == [])
    check('alice\'s file is untouched', open(os.path.join(FILES, alice['id'], 'secret.md')).read() == 'alice only\n' and os.listdir(os.path.join(FILES, alice['id'])) == ['secret.md'])
    call(bob, 'fs.createFile', '', 'old.md', 'x')
    gone = call(bob, 'fs.trash', 'old.md')
    check('Delete moves a file into the folder\'s own .trash (nothing is unlinked), which is never listed', gone.get('ok') and os.path.isdir(os.path.join(FILES, bob['id'], '.trash'))
          and call(bob, 'fs.list', '.trash').get('code') == 'invalid-path' and 'old.md' not in [f['path'] for f in call(bob, 'fs.list', '')['files']], json.dumps(gone))

    # --- the Files menu's line: the user's own usage, and the room left on the Files storage -----------------------------
    used = call(bob, 'fs.usage')
    vfs = os.statvfs(FILES)
    check('fs.usage: what the user\'s own folder takes (the trash included), and the storage\'s size and free space - read from the runner', used.get('ok') is True
          and isinstance(used['usage'].get('used'), int) and used['usage']['used'] > 0 and used['usage'].get('total') == vfs.f_blocks * vfs.f_frsize
          and isinstance(used['usage'].get('free'), int) and 0 < used['usage']['free'] <= used['usage']['total'] and used['usage'].get('measuredAt'), json.dumps(used))
    theirs = call(alice, 'fs.usage')
    check('...each account is told about its own folder only (no name, no path, nobody else\'s numbers)', theirs.get('ok') is True and set(theirs['usage']) == {'used', 'entries', 'capped', 'measuredAt', 'total', 'free'}
          and theirs['usage']['entries'] == 1 and used['usage']['entries'] > theirs['usage']['entries'], json.dumps(theirs))
    r = web.post('/api/server-files/call', json={'channel': 'fs.usage', 'args': []}, headers=HDR, base_url=BASE)
    check('...and nobody who is not signed in', r.status_code == 401, str(r.status_code))

    # --- the trash: listed, restored, deleted for good - through the backend, as the account's own uid in the runner ----
    totals = call(bob, 'fs.trashTotals')
    listed = call(bob, 'fs.trashList')
    item = (listed.get('items') or [{}])[0]
    check('the trash is listed with its totals: the file, where it was, when, its size', totals.get('ok') and totals.get('count') == 1 and totals.get('size') == 1 and listed.get('count') == 1
          and item.get('name') == 'old.md' and item.get('path') == 'old.md' and item.get('size') == 1 and item.get('folder') is False and isinstance(item.get('deletedAt'), int), json.dumps([totals, listed]))
    check('...and nothing in the answer is a path of the server\'s disk', FILES not in json.dumps(listed) and TMP not in json.dumps(listed))
    check('another account has a trash of its own: empty', call(alice, 'fs.trashList').get('items') == [] and call(alice, 'fs.trashTotals').get('count') == 0)
    codes = [call(alice, 'fs.trashRestore', item['id']).get('code'), call(alice, 'fs.trashRestore', f"../{bob['id']}/.trash/{item['id']}").get('code'),
             call(alice, 'fs.trashRestore', f"../../{bob['id']}/.trash/{item['id']}", {'to': ''}).get('code')]
    stolen = call(alice, 'fs.trashDelete', [item['id'], f"../{bob['id']}/.trash/{item['id']}", '..', f"../{bob['id']}"])
    check('...and cannot restore or delete an item of another account\'s trash, by its id or by a path', all(c == 'not-found' for c in codes) and stolen.get('deleted') == 0 and len(stolen.get('failed', [])) == 4
          and os.listdir(os.path.join(FILES, alice['id'])) == ['secret.md'] and os.path.isdir(os.path.join(FILES, bob['id'], '.trash', item['id'])), json.dumps([codes, stolen]))
    bad_ids = ['..', '../' + alice['id'], '/etc', '.info', item['id'] + '/old.md', 'a\\b', 'x\0y', '', 7, None, {'id': item['id']}]
    codes = [call(bob, 'fs.trashRestore', i).get('code') for i in bad_ids]
    removed = call(bob, 'fs.trashDelete', bad_ids)
    check('an id that is not one item of the trash is refused: .., a path, the notes folder, not text', all(c == 'not-found' for c in codes) and removed.get('deleted') == 0, json.dumps([codes, removed]))
    codes = [call(bob, 'fs.trashRestore', item['id'], {'to': t}).get('code') for t in ('..', '../' + alice['id'], '/tmp', os.path.join(FILES, alice['id']), 'a/../..', '.ssh', '.trash', 'door')]
    check('Restore refuses a place outside the folder, an internal name, and a place through a link', all(c in ('invalid-path', 'outside-root') for c in codes)
          and os.listdir(os.path.join(FILES, alice['id'])) == ['secret.md'] and not os.path.exists(os.path.join(FILES, bob['id'], '.ssh')), json.dumps(codes))
    call(bob, 'fs.createFile', '', 'old.md', 'newer')
    clash = call(bob, 'fs.trashRestore', item['id'])
    both = call(bob, 'fs.trashRestore', item['id'], {'keepBoth': True})
    check('Restore where a file of that name is now: "exists"; asked to keep both, it comes back under a new name', clash.get('code') == 'exists' and both.get('ok') and both['restored']['path'] == 'old 2.md'
          and open(os.path.join(FILES, bob['id'], 'old 2.md')).read() == 'x' and open(os.path.join(FILES, bob['id'], 'old.md')).read() == 'newer' and call(bob, 'fs.trashTotals').get('count') == 0, json.dumps([clash, both]))
    call(bob, 'fs.createFolder', '', 'gone')
    call(bob, 'fs.createFile', 'gone', 'inner.md', 'inner')
    call(bob, 'fs.trash', 'gone/inner.md')
    call(bob, 'fs.trash', 'gone')
    inner = next(i for i in call(bob, 'fs.trashList')['items'] if i['name'] == 'inner.md')
    back = call(bob, 'fs.trashRestore', inner['id'])
    check('Restore when the folder is gone: it is made again', back.get('ok') and back['restored']['path'] == 'gone/inner.md' and open(os.path.join(FILES, bob['id'], 'gone', 'inner.md')).read() == 'inner.md'[:0] + 'inner', json.dumps(back))
    call(bob, 'fs.trash', 'old 2.md')
    call(bob, 'fs.trash', 'old.md')
    ids = [i['id'] for i in call(bob, 'fs.trashList')['items']]
    removed = call(bob, 'fs.trashDelete', ids[:1])
    check('Delete permanently: that item is gone for good, the others stay', removed.get('deleted') == 1 and removed.get('failed') == [] and call(bob, 'fs.trashTotals').get('count') == len(ids) - 1
          and not os.path.exists(os.path.join(FILES, bob['id'], '.trash', ids[0])), json.dumps(removed))
    emptied = call(bob, 'fs.trashEmpty')
    check('Empty Trash: nothing is left in it, and the folder is untouched', emptied.get('ok') and emptied.get('deleted') == len(ids) - 1 and os.listdir(os.path.join(FILES, bob['id'], '.trash')) == []
          and call(bob, 'fs.trashList').get('items') == [] and os.path.isfile(os.path.join(FILES, bob['id'], 'notes.md')) and os.path.isfile(os.path.join(FILES, bob['id'], 'gone', 'inner.md')), json.dumps(emptied))
    shutil.rmtree(os.path.join(FILES, bob['id'], 'gone'))

    # --- hidden names: "Show hidden files" asks the runner for them (synthetic folders: nothing here is a repository) ----
    vcs = '.' + 'git'
    for rel in (f'{vcs}/config', 'node_modules/pkg/index.js', '.DS_Store', '.ssh/id_synthetic', '.git-credentials', '.bashrc'):
        absolute = os.path.join(FILES, bob['id'], *rel.split('/'))
        os.makedirs(os.path.dirname(absolute), exist_ok=True)
        write(absolute, f'{rel}\n')
    entries = lambda answer: [f['path'] for f in answer.get('folders', [])] + [f['path'] for f in answer.get('files', [])]   # noqa: E731
    plain = entries(call(bob, 'fs.list', ''))
    check('by default the listing has no hidden name an explorer hides (as before); an ordinary dot file is listed', plain == ['.bashrc', 'notes.md'], json.dumps(plain))
    shown = entries(call(bob, 'fs.list', '', None, {'includeHidden': True}))
    check('asked (includeHidden): the version-control folder, node_modules and .DS_Store are listed too', shown == [vcs, 'node_modules', '.bashrc', '.DS_Store', 'notes.md'], json.dumps(shown))
    check('...and never the trash, the ssh keys or the stored passwords', not {'.trash', '.ssh', '.git-credentials'} & set(shown))
    check('anything but exactly true is the default listing', all(entries(call(bob, 'fs.list', '', None, o)) == plain for o in ({'includeHidden': 'yes'}, {'includeHidden': 1}, {}, 'true', ['includeHidden'])))
    check('a hidden folder is listed when it is asked for, and its file is read', entries(call(bob, 'fs.list', vcs, None, {'includeHidden': True})) == [f'{vcs}/config']
          and call(bob, 'fs.read', f'{vcs}/config')['file']['content'] == f'{vcs}/config\n')
    codes = [call(bob, 'fs.list', '.trash', None, {'includeHidden': True}).get('code'), call(bob, 'fs.list', '.ssh', None, {'includeHidden': True}).get('code'),
             call(bob, 'fs.read', '.ssh/id_synthetic').get('code'), call(bob, 'fs.read', '.git-credentials').get('code'), call(bob, 'fs.trash', '.ssh').get('code'),
             call(bob, 'fs.write', '.ssh/authorized_keys', 'x', {'force': True}).get('code'), call(bob, 'fs.move', 'notes.md', '.ssh').get('code')]
    check('the internal names stay unreachable with the option: list, read, delete, write, move into', all(c == 'invalid-path' for c in codes), json.dumps(codes))
    check('Move to Folder\'s targets and Find in Files do not enter the hidden folders', call(bob, 'fs.folders').get('folders') == []
          and sorted(d['path'] for d in call(bob, 'fs.readAll').get('documents', [])) == ['.bashrc', 'notes.md'], json.dumps(call(bob, 'fs.folders')))
    for rel in (vcs, 'node_modules', '.DS_Store', '.ssh', '.git-credentials', '.bashrc'):
        target = os.path.join(FILES, bob['id'], rel)
        shutil.rmtree(target) if os.path.isdir(target) else os.remove(target)

    # --- the [[file:...]] links: the picker's search and a link's "found / not found" (src/utils/fileLinks.js) -------------
    call(bob, 'fs.createFolder', '', 'Linked')
    call(bob, 'fs.createFile', 'Linked', 'Sample target [1].md', 'target')
    found = call(bob, 'fs.find', 'sample target', {'limit': 5})
    check('fs.find answers the account\'s own files by name, as relative paths', found.get('ok') and [f['path'] for f in found.get('files', [])] == ['Linked/Sample target [1].md'] and FILES not in json.dumps(found), json.dumps(found))
    check('...an empty query lists files; a query or a limit that is not what it should be is the default', call(bob, 'fs.find', '').get('ok') and len(call(bob, 'fs.find', '').get('files', [])) >= 2
          and call(bob, 'fs.find', {'q': 1}, 'ten').get('ok') and len(call(bob, 'fs.find', '', {'limit': 1}).get('files', [])) == 1)
    check('...and never another account\'s: alice finds nothing of bob\'s, by name or by a path', call(alice, 'fs.find', 'sample target').get('files') == []
          and call(alice, 'fs.find', f"../{bob['id']}").get('files') == [] and call(alice, 'fs.find', bob['id']).get('files') == [], json.dumps(call(alice, 'fs.find', 'sample')))
    asked = ['Linked/Sample target [1].md', 'Linked/Removed.md', 'Linked', f"../{alice['id']}/secret.md", os.path.join(FILES, alice['id'], 'secret.md'), '..', '/etc/hosts', 'door/secret.md', '.trash', 'a\\b']
    there = call(bob, 'fs.exists', asked + [7, None])
    check('fs.exists: the file is there; a missing one, a folder, another account\'s file (by "..", by its absolute path, through a link), the trash: not there - and not an error',
          there.get('ok') and there.get('exists') == {**{p: False for p in asked}, 'Linked/Sample target [1].md': True}, json.dumps(there))
    check('...alice asking for bob\'s file by any spelling is told "not there"', call(alice, 'fs.exists', ['Linked/Sample target [1].md', f"../{bob['id']}/Linked/Sample target [1].md"]).get('exists')
          == {'Linked/Sample target [1].md': False, f"../{bob['id']}/Linked/Sample target [1].md": False})
    check('...and what is not a list is no question', call(bob, 'fs.exists', 'Linked/Sample target [1].md').get('exists') == {})
    check('both need what every Files call needs: no session 401', call(None, 'fs.find', 'sample').get('http') == 401 and call(None, 'fs.exists', ['notes.md']).get('http') == 401)
    call(bob, 'fs.trash', 'Linked')

    # --- the websocket ------------------------------------------------------------------------------------------------------
    check('the websocket without a session cookie is refused', not connect().is_connected(NS))
    check('...with a bogus cookie too', not connect(cookie='not-a-session').is_connected(NS))
    check('...from another origin too', not connect(bob, extra={'Origin': 'https://evil.example'}).is_connected(NS))
    check('...and with a device token', not connect(extra={'Authorization': f'Bearer {token}'}).is_connected(NS))
    b, a = connect(bob), connect(alice)
    check('a signed-in account\'s websocket connects', b.is_connected(NS) and a.is_connected(NS))
    events(b), events(a)

    # --- trust, runs ----------------------------------------------------------------------------------------------------------
    write(os.path.join(FILES, bob['id'], 'hello.py'), 'echo "hello $((6*7))"\npwd\n')
    write(os.path.join(FILES, bob['id'], 'wait.py'), 'echo started\nsleep 30 &\nwait\n')
    state = call(bob, 'run.status')
    check('the Run panel\'s state: the runner\'s interpreters only, the folder not trusted yet', state.get('ok') and [d['id'] for d in state['state']['detected']] == [PY, f'detected:{os.path.join(BIN, "sh")}']
          and state['state']['trusted'] is False and state['state']['user'] == [] and '.py' in state['state']['runnable'] and 'python' in state['state']['blockLanguages'], json.dumps(state)[:400])
    answer = call(bob, 'run.start', 'hello.py')
    check('nothing runs before the folder\'s question is answered: trust-required', answer.get('code') == 'trust-required' and answer.get('purpose') == 'run', json.dumps(answer))
    check('...nor does a terminal open', call(bob, 'terminal.start', {'folder': ''}).get('code') == 'trust-required')
    time.sleep(0.3)
    check('...and nothing was started', call(bob, 'run.runs').get('runs') == [] and not events(b, 'run:event'))
    answer = call(bob, 'run.start', 'hello.py', {'trustFolder': True})
    check('answered: the file runs', answer.get('ok') and answer['run']['key'] == 'hello.py' and answer['run']['command'].endswith('python3 hello.py') and answer['run']['cwd'] == '~', json.dumps(answer))
    got = []
    wait_for(lambda: got.extend(events(b, 'run:event')) or any(e.get('type') == 'exit' for e in got))
    text = ''.join(c['text'] for e in got if e.get('type') == 'output' for c in e['chunks'])
    check('its output and exit arrive on the owner\'s websocket', 'hello 42' in text and os.path.join(FILES, bob['id']) in text and any(e.get('type') == 'exit' and e['run']['exitCode'] == 0 for e in got), text)
    check('...and on nobody else\'s', events(a, 'run:event') == [])
    check('the answer is remembered per account on the server (not in the page)', call(bob, 'run.status')['state']['trusted'] is True and call(alice, 'run.status')['state']['trusted'] is False
          and json.load(open(os.path.join(user_home_for(bob['id']), '.jacarium', 'server-files.json')))['folderTrusted'] is True)
    answer = call(bob, 'run.start', 'wait.py')
    check('...so the next run does not ask', answer.get('ok') is True, json.dumps(answer))
    wait_for(lambda: any(e.get('type') == 'output' for e in events(b, 'run:event')))
    check('another account cannot stop it, see it or run the file', call(alice, 'run.stop', 'wait.py').get('code') == 'not-running' and call(alice, 'run.runs').get('runs') == []
          and call(alice, 'run.start', 'wait.py', {'trustFolder': True}).get('code') == 'not-found')
    stopped = call(bob, 'run.stop', 'wait.py')
    got = []
    wait_for(lambda: got.extend(events(b, 'run:event')) or any(e.get('type') == 'exit' for e in got))
    check('Stop ends the program (its process group)', stopped.get('ok') and any(e.get('type') == 'exit' and e['run']['signal'] in ('SIGTERM', 'SIGKILL') for e in got), json.dumps(got)[:300])
    call(bob, 'run.start', 'wait.py')
    got = []
    wait_for(lambda: got.extend(events(b, 'run:event')) or any(e.get('type') == 'exit' for e in got), 12)
    ended = next((e['run'] for e in got if e.get('type') == 'exit'), {})
    check('a run longer than the server allows is ended, and says so', 'longer than this server allows' in (ended.get('error') or ''), json.dumps(ended))
    check('no interpreter for a file: refused with words', call(bob, 'run.start', 'notes.md').get('code') == 'no-interpreter')
    limit = [call(bob, 'fs.createFile', '', f'w{n}.py', 'sleep 20\n') and call(bob, 'run.start', f'w{n}.py') for n in range(5)]
    check('at most four programs at once per account', [x.get('ok') for x in limit] == [True, True, True, True, False] and limit[4].get('code') == 'too-many', json.dumps([x.get('code') for x in limit]))
    for n in range(4):
        call(bob, 'run.stop', f'w{n}.py')
    wait_for(lambda: not [r for r in call(bob, 'run.runs').get('runs', []) if r['running']])
    time.sleep(0.3)
    events(b)

    # --- code blocks ---------------------------------------------------------------------------------------------------------
    # what the SERVER holds about bob's documents: his synchronised data, and the central server's record of owners
    from sync_store import SyncStore
    import central_ticket
    from user_context import user_home_for
    BOB_ID, ALICE_ID = central_ticket.machine_id_for(bob), central_ticket.machine_id_for(alice)
    CODE = 'echo block-$((1+1))\n'
    body = lambda extra=None, code=CODE: {'title': 'Runbook', 'content': f'# Runbook\n\n```sh\n{code}```\n', **(extra or {})}
    sync = SyncStore(os.path.join(user_home_for(bob['id']), 'sync.sqlite'))
    sync.push([{'collection': 'documents', 'key': 'st-own', 'body': body()},
               {'collection': 'documents', 'key': 'st-own-other', 'body': {'title': 'Other', 'content': 'nothing to run here\n'}},
               {'collection': 'documents', 'key': 'st-shared', 'body': body({'inCloud': True, 'cloudDocumentId': 'cloud-1', 'ownerId': BOB_ID})},   # (the row LIES: it names bob as the owner)
               {'collection': 'documents', 'key': 'st-mine-shared', 'body': body({'inCloud': True, 'cloudDocumentId': 'cloud-2', 'ownerId': BOB_ID})},
               {'collection': 'documents', 'key': 'st-legacy', 'body': body({'inCloud': True, 'cloudDocumentId': 'cloud-3', 'ownerId': ALICE_ID})},
               {'collection': 'documents', 'key': 'st-gone', 'body': body()}], 'test-device')
    sync.push([{'collection': 'documents', 'key': 'st-gone', 'deleted': True, 'baseRev': 1}], 'test-device')
    sync.close()
    write(SHARES, json.dumps({'cloud-1': {'ownerId': ALICE_ID, 'permissions': {BOB_ID: 'write'}, 'kind': 'document'},
                              'cloud-2': {'ownerId': BOB_ID, 'permissions': {ALICE_ID: 'write'}, 'kind': 'document'}}))
    doc = lambda stable, local='7': {'kind': 'document', 'id': local, 'title': 'Runbook', **({'stableId': stable} if stable else {})}
    block = {'source': doc('st-own'), 'ordinal': 2, 'info': 'sh', 'text': CODE}
    KEY = 'block:doc:7#2'
    resolved = call(bob, 'run.resolveBlock', {k: v for k, v in block.items() if k != 'text'})
    check('a block resolves to what its question shows: interpreter and folder', resolved.get('ok') and resolved['block']['runnable'] and resolved['block']['cwd'] == '~' and resolved['block']['interpreter']['path'].endswith('/sh'), json.dumps(resolved))
    check('a block does not run without the document\'s answer', call(bob, 'run.startBlock', block).get('code') == 'block-consent-required')
    answer = call(bob, 'run.startBlock', block, {'consent': 'once'})
    text, ended = finished(b, KEY)
    check('"Run once": it runs, from a temporary file, titled as on the desktop', answer.get('ok') and answer['key'] == KEY and 'block-2' in text and answer['run']['title'] == 'Runbook › block 2 (sh)'
          and answer['run']['command'].endswith('sh block-2.sh') and ended.get('exitCode') == 0, json.dumps(answer) + text)
    check('...whose file is gone afterwards', wait_for(lambda: not [f for d in os.listdir(RUN_TMP) for f in os.listdir(os.path.join(RUN_TMP, d))]))
    check('"once" is not remembered', call(bob, 'run.startBlock', block).get('code') == 'block-consent-required')
    always = call(bob, 'run.startBlock', block, {'consent': 'always', 'hashes': ['f' * 64, 'not-a-hash']})
    finished(b, KEY)
    trust = call(bob, 'run.blockTrust', block['source'])
    record = trust['record']['hashes']
    check('"Always for this document" is - a document of the user\'s own, the server says', always.get('ok') is True and record[0] == 'f' * 64 and len(record) == 2 and trust['foreign'] is None, json.dumps([always, trust]))
    again = call(bob, 'run.startBlock', block)
    finished(b, KEY)
    check('...for exactly that text', again.get('ok') is True and call(bob, 'run.startBlock', {**block, 'text': 'echo changed\n'}).get('code') == 'block-consent-required', json.dumps(again))
    check('...for that account only', call(alice, 'run.startBlock', block).get('code') == 'block-consent-required')
    check('the page saying "foreign" is believed (it can only add): asked about, whatever was allowed', call(bob, 'run.startBlock', block, {'foreign': True}).get('code') == 'block-consent-required')

    # --- "shared with you" is the SERVER's decision ---------------------------------------------------------------------------
    def standing(stable):
        return call(bob, 'run.blockTrust', doc(stable))

    def allow_always(stable):
        """The page (lying, or mistaken) says nothing about "foreign" and asks for "Always"; then tries again without any consent."""
        first = call(bob, 'run.startBlock', {**block, 'source': doc(stable)}, {'consent': 'always', 'foreign': False})
        if first.get('ok'):
            finished(b, KEY)
        return first, call(bob, 'run.startBlock', {**block, 'source': doc(stable)}, {'foreign': False}), call(bob, 'run.blockTrust', doc(stable))

    shared = standing('st-shared')
    check('a document the central server records under another owner is shared with the user - whatever the document\'s own row says',
          shared.get('ok') and shared['foreign'] == {'reason': 'shared', 'by': 'alice'} and shared['record']['hashes'] == [], json.dumps(shared))
    first, second, kept = allow_always('st-shared')
    check('...it runs with the user\'s answer, "Always" is NOT kept, and a request that claims "not foreign" is asked again',
          first.get('ok') is True and second.get('code') == 'block-consent-required' and second.get('foreign') == {'reason': 'shared', 'by': 'alice'} and kept['record']['hashes'] == [], json.dumps([first, second, kept]))
    legacy = standing('st-legacy')
    first, second, kept = allow_always('st-legacy')
    check('a shared document the central server has no record of: its row\'s owner decides - somebody else\'s is asked about every time',
          legacy['foreign'] == {'reason': 'shared', 'by': 'alice'} and first.get('ok') is True and second.get('code') == 'block-consent-required' and kept['record']['hashes'] == [], json.dumps([legacy, second]))
    for label, stable in (('a document the server has never been given', 'st-never'), ('a document without a lasting id', None), ('a deleted document', 'st-gone')):
        said = standing(stable)
        first, second, kept = allow_always(stable)
        check(f'{label} is not the user\'s own as far as the server can tell: asked about every time, nothing kept',
              said['foreign'] == {'reason': 'unknown', 'by': ''} and first.get('ok') is True and second.get('code') == 'block-consent-required' and kept['record']['hashes'] == [], json.dumps([said, first, second]))
    mine = standing('st-mine-shared')
    first, second, kept = allow_always('st-mine-shared')
    if second.get('ok'):
        finished(b, KEY)
    check('a document the user shares with others is still the user\'s own: "Always" is kept', mine['foreign'] is None and first.get('ok') is True and second.get('ok') is True and len(kept['record']['hashes']) == 1, json.dumps([mine, second]))
    # the page names ANOTHER document of the user's (one whose code was allowed) for code that is not in it
    other = call(bob, 'run.startBlock', {**block, 'source': doc('st-own'), 'text': 'echo from-somewhere-else\n'})
    check('an "Always" covers the allowed code only', other.get('code') == 'block-consent-required', json.dumps(other))
    borrowed = call(bob, 'run.startBlock', {**block, 'source': doc('st-own-other')}, {'consent': 'always'})
    finished(b, KEY)
    check('...and only in a document whose copy on the server has that code: naming one that does not is asked again',
          borrowed.get('ok') is True and call(bob, 'run.startBlock', {**block, 'source': doc('st-own-other')}).get('code') == 'block-consent-required')
    write(SHARES, json.dumps({'cloud-1': {'ownerId': ALICE_ID, 'permissions': {}, 'kind': 'document'}, 'cloud-2': {'ownerId': ALICE_ID, 'permissions': {}, 'kind': 'document'}}))
    os.utime(SHARES, (time.time() + 5, time.time() + 5))
    moved = call(bob, 'run.startBlock', {**block, 'source': doc('st-mine-shared')})
    check('the central server\'s record changing is seen at the next request: the document is somebody else\'s now, and its "Always" counts for nothing',
          moved.get('code') == 'block-consent-required' and moved.get('foreign') == {'reason': 'shared', 'by': 'alice'}, json.dumps(moved))
    check('no synchronised data is created for an account that has none (alice)', not os.path.exists(os.path.join(user_home_for(alice['id']), 'sync.sqlite')))
    check('a transcript is never run', call(bob, 'run.startBlock', {**block, 'info': 'console'}, {'consent': 'once'}).get('code') == 'not-runnable')
    wait_for(lambda: not [r for r in call(bob, 'run.runs').get('runs', []) if r['running']])
    events(b)

    # --- terminals ------------------------------------------------------------------------------------------------------------
    opened = call(bob, 'terminal.start', {'folder': '', 'cols': 90, 'rows': 20})
    check('a terminal opens in the user\'s folder', opened.get('ok') and opened['terminal']['kind'] == 'shell' and opened['terminal']['cwd'] == '~' and opened['terminal']['cols'] == 90, json.dumps(opened))
    tid = opened['terminal']['id']
    b.emit('terminal:send', {'id': tid, 'data': 'echo T$((40+2)); pwd\n'}, namespace=NS)
    seen = []
    wait_for(lambda: seen.extend(events(b, 'terminal:event')) or 'T42' in ''.join(e.get('data', '') for e in seen))
    typed = ''.join(e.get('data', '') for e in seen)
    check('keys typed over the websocket reach the shell; its output comes back', 'T42' in typed and os.path.join(FILES, bob['id']) in typed, typed[-200:])
    check('...to the owner only', events(a, 'terminal:event') == [])
    a.emit('terminal:send', {'id': tid, 'data': 'echo INTRUDER\n'}, namespace=NS)
    time.sleep(0.5)
    check('another account cannot write to it or close it', 'INTRUDER' not in ''.join(e.get('data', '') for e in events(b, 'terminal:event'))
          and call(alice, 'terminal.send', tid, 'x').get('code') == 'not-found' and call(alice, 'terminal.end', tid).get('code') == 'not-found')
    check('the terminals of an account are its own', [t['id'] for t in call(bob, 'terminal.all')['terminals']] == [tid] and call(alice, 'terminal.all')['terminals'] == [])

    # --- the session controls -----------------------------------------------------------------------------------------------------
    alice_terminal = call(alice, 'terminal.start', {'folder': '', 'trustFolder': True})['terminal']['id']
    view = call(bob, 'session.status')['session']
    check('the indicator: Running, with the count of the user\'s own programs and terminals', view['state'] == 'running' and view['terminals'] == 1 and view['runs'] == 0, json.dumps(view))
    call(bob, 'run.start', 'wait.py')
    check('...a run counts', wait_for(lambda: call(bob, 'session.status')['session']['runs'] == 1))
    events(b), events(a)
    restarted = call(bob, 'session.restart')['session']
    check('Restart: a fresh session, the caller\'s programs and terminals are gone', restarted['state'] == 'running' and restarted['terminals'] == 0 and restarted['runs'] == 0
          and call(bob, 'terminal.all')['terminals'] == [] and call(bob, 'run.runs')['runs'] == [], json.dumps(restarted))
    alive = call(alice, 'terminal.all')['terminals']
    a.emit('terminal:send', {'id': alice_terminal, 'data': 'echo STILL-$((2+3))\n'}, namespace=NS)
    seen = []
    wait_for(lambda: seen.extend(events(a, 'terminal:event')) or 'STILL-5' in ''.join(e.get('data', '') for e in seen))
    check('...and another account\'s terminal is still alive and answering', [t['id'] for t in alive] == [alice_terminal] and alive[0]['running'] and 'STILL-5' in ''.join(e.get('data', '') for e in seen))
    stopped = call(bob, 'session.stop')['session']
    check('Stop: Stopped, and asking for the status does not start it again', stopped['state'] == 'stopped' and call(bob, 'session.status')['session']['state'] == 'stopped'
          and call(bob, 'run.runs')['runs'] == [] and call(bob, 'session.status')['session']['state'] == 'stopped', json.dumps(stopped))
    check('...alice is still running', call(alice, 'session.status')['session'] == {**call(alice, 'session.status')['session'], 'state': 'running', 'terminals': 1})
    check('Start: Running again', call(bob, 'session.start')['session']['state'] == 'running')
    check('the session changes are pushed to the owner\'s websocket', any(e.get('state') == 'stopped' for e in events(b, 'session:changed')) and events(a, 'session:changed') == [])

    # --- closing the browser ends nothing that is running -----------------------------------------------------------------------
    raw = lambda user: server_files.client().call('session.status', user['id'], {}).get('session', {})   # noqa: E731
    write(os.path.join(FILES, alice['id'], 'later.sh'), 'echo begun\nsleep 1.5\necho LATER-$((4+4))\n')
    call(alice, 'run.start', 'later.sh', {'trustFolder': True})
    a.emit('terminal:send', {'id': alice_terminal, 'data': 'while :; do echo tick; sleep 0.5; done\n'}, namespace=NS)
    quiet = call(alice, 'terminal.start', {'cols': 80, 'rows': 24})['terminal']['id']
    check('with a window connected the session is attached', raw(alice).get('attached') is True and raw(alice).get('terminals') == 2, json.dumps(raw(alice)))
    a.disconnect(namespace=NS)
    check('the last window gone: the runner is told (after the grace time), and NOTHING is stopped', wait_for(lambda: raw(alice).get('attached') is False, 6)
          and raw(alice).get('state') == 'running' and raw(alice).get('terminals') == 2 and raw(alice).get('runs') == 1, json.dumps(raw(alice)))
    time.sleep(3.2)   # (longer than the test's limit for a silent terminal, and than the program takes)
    ids = sorted(t['id'] for t in server_files.client().call('term.all', alice['id'], {}).get('terminals', []) if t['running'])
    check('a terminal that keeps printing goes on with nobody connected; one that was silent for too long is closed', ids == [alice_terminal], json.dumps(ids))
    listed = server_files.client().call('run.list', alice['id'], {}).get('runs', [])
    later = next((r for r in listed if r['key'] == 'later.sh'), {})
    check('a program runs to its end with nobody connected, and its output is kept', later.get('running') is False and later.get('exitCode') == 0
          and 'LATER-8' in ''.join(c['text'] for c in later.get('output', {}).get('chunks', [])), json.dumps(later)[:300])
    a = connect(alice)
    check('a window again: the session is attached again', wait_for(lambda: raw(alice).get('attached') is True, 6))
    back = call(alice, 'terminal.all')['terminals']
    replay = call(alice, 'terminal.attach', alice_terminal)
    check('...its terminal is there with what it showed (the earlier output, and what was printed meanwhile)', [t['id'] for t in back if t['running']] == [alice_terminal]
          and 'STILL-5' in replay.get('replay', '') and replay.get('replay', '').count('tick') >= 5, replay.get('replay', '')[-200:])
    runs_back = call(alice, 'run.runs')['runs']
    check('...and the program\'s output, for the Run panel', any(r['key'] == 'later.sh' and 'LATER-8' in ''.join(c['text'] for c in r['output']['chunks']) for r in runs_back))
    seen = []
    check('...the terminal is live for the new window', wait_for(lambda: seen.extend(events(a, 'terminal:event')) or any('tick' in e.get('data', '') for e in seen), 4))
    check('...the others\' sessions were never touched', call(bob, 'session.status')['session']['state'] == 'running')
    call(alice, 'terminal.end', alice_terminal)
    a.disconnect(namespace=NS)

    # --- interpreters: discovered in the runner, validated by the runner ---------------------------------------------------------
    listed = call(bob, 'run.status')['state']['detected']
    check('discovery is the runner\'s: name, version and the path there - nothing of the app\'s own machine is listed',
          [(d['name'], d['version'], d['path']) for d in listed] == [('Python 3.14.0', '3.14.0', os.path.join(BIN, 'python3')), ('sh', '', os.path.join(BIN, 'sh'))]
          and not any(os.path.realpath(sys.executable) == os.path.realpath(d['path']) or d['path'].startswith(('/usr', '/opt', '/bin')) for d in listed), json.dumps(listed))
    check('an interpreter the runner did not discover cannot be chosen for a file', call(bob, 'run.choose', 'hello.py', 'detected:/bin/sh', 'file').get('code') == 'unknown-interpreter'
          and call(bob, 'run.choose', 'hello.py', '/bin/sh', 'file').get('code') == 'unknown-interpreter')
    saved = call(bob, 'run.saveSettings', {'defaults': {'python': f'detected:{sys.executable}', 'shell': '/bin/sh'}})
    check('...nor made a default (a desktop\'s path never reaches a server run)', saved.get('ok') and saved['state']['defaults'] == {}, json.dumps(saved.get('state', {}).get('defaults')))
    direct = [server_files.client().call('run.start', bob['id'], {'path': 'hello.py', 'interpreter': i, 'cwd': 'file'}).get('code') for i in ('detected:/bin/sh', '/bin/sh', f'detected:{sys.executable}', None)]
    check('the runner itself refuses an interpreter that is not in its own discovery, whoever asks', direct == ['no-interpreter'] * 4, json.dumps(direct))
    check('the runner forwards only file, run and terminal requests to a session', server_files.client().call('interpreters.set', bob['id'], {'interpreters': [{'id': 'x', 'path': '/bin/sh'}]}).get('code') == 'unknown-op')
    chosen = call(bob, 'run.saveSettings', {'defaults': {'python': PY}})
    check('a discovered interpreter can be the default', chosen['state']['defaults'] == {'python': PY} and chosen['state']['missing'] == [])
    call(bob, 'run.choose', 'hello.py', PY, 'file')
    os.unlink(os.path.join(BIN, 'python3'))   # (the runner's image changed: its python is gone)
    rescanned = call(bob, 'run.rescan')
    check('Rescan asks the runner again: the interpreter that disappeared is not listed', rescanned.get('ok') and [d['id'] for d in rescanned['state']['detected']] == [f'detected:{os.path.join(BIN, "sh")}'], json.dumps(rescanned)[:300])
    check('...the default that named it shows as missing', rescanned['state']['missing'] == [{'language': 'python', 'id': PY, 'path': os.path.join(BIN, 'python3')}] and '.py' not in rescanned['state']['runnable'], json.dumps(rescanned['state']['missing']))
    resolution = call(bob, 'run.resolve', 'hello.py')['resolution']
    check('...the file\'s own choice too, and the file is not runnable', resolution['runnable'] is False and resolution['missing'] == {'id': PY, 'path': os.path.join(BIN, 'python3'), 'scope': 'file'}, json.dumps(resolution))
    check('...and running it is refused: no other interpreter stands in', call(bob, 'run.start', 'hello.py').get('code') == 'no-interpreter'
          and server_files.client().call('run.start', bob['id'], {'path': 'hello.py', 'interpreter': PY, 'cwd': 'file'}).get('code') == 'no-interpreter')

    # --- signing out ends what the account runs --------------------------------------------------------------------------------
    dave = accounts.create_user('dave', 'daves password')

    def sign_in(user):
        raw_cookie = accounts.create_session(user['id'])
        browser = app_module.app.test_client()
        browser.set_cookie('__Host-jacarium_session', raw_cookie, domain='console.test', path='/', secure=True)
        return browser

    def ask(browser, channel, *args):
        r = browser.post('/api/server-files/call', json={'channel': channel, 'args': list(args)}, headers=HDR, base_url=BASE)
        return r.get_json() if r.status_code == 200 else {'http': r.status_code}

    def runner_state(user):
        st = server_files.client().call('session.status', user['id'], {}).get('session', {})
        return st.get('state'), st.get('runs'), st.get('terminals')

    def at_work(browser):
        """A terminal with a process that left its group, and a program: what Stop would have to end."""
        ask(browser, 'fs.createFile', '', 'spin.sh', 'sleep 2.8\n')
        tid = ask(browser, 'terminal.start', {'cols': 80, 'rows': 24, 'trustFolder': True})['terminal']['id']
        ask(browser, 'terminal.send', tid, '(setsid sleep 300 &) ; echo up\n')
        ask(browser, 'run.start', 'spin.sh', {'trustFolder': True})
        return wait_for(lambda: runner_state(dave) == ('running', 1, 1), 4)

    bob_terminal = call(bob, 'terminal.start', {'cols': 80, 'rows': 24})['terminal']['id']
    bob_before = runner_state(bob)
    one, two = sign_in(dave), sign_in(dave)
    check('an account at work: a program and a terminal run in its session', at_work(one), json.dumps(runner_state(dave)))
    r = one.post('/api/auth/logout', headers=HDR, base_url=BASE)
    check('signing out of one browser while another is still signed in ends nothing', r.status_code == 200 and ask(one, 'run.runs').get('http') == 401 and runner_state(dave)[0] == 'running' and runner_state(dave)[2] == 1, json.dumps(runner_state(dave)))
    ask(two, 'run.start', 'spin.sh', {})
    wait_for(lambda: runner_state(dave)[1] == 1, 3)
    r = two.post('/api/auth/logout', headers=HDR, base_url=BASE)
    check('signing out of the last browser stops the account\'s programs and terminals', r.status_code == 200 and runner_state(dave) == ('stopped', 0, 0), json.dumps(runner_state(dave)))
    check('...and nobody else\'s: another account\'s session and terminal go on', runner_state(bob) == bob_before and bob_before[0] == 'running' and bob_before[2] >= 1
          and any(t['id'] == bob_terminal and t['running'] for t in call(bob, 'terminal.all')['terminals']), f'{bob_before} {runner_state(bob)}')
    check('...and nothing was started for an account that is signed out', server_files.client().call('term.all', dave['id'], {}).get('terminals', []) == [] or runner_state(dave)[0] == 'stopped')

    one, two = sign_in(dave), sign_in(dave)
    at_work(one)
    r = one.delete('/api/auth/sessions', headers=HDR, base_url=BASE)
    check('"Sign out everywhere else" always stops them - this browser stays signed in, and is told', r.status_code == 200 and r.get_json().get('runnerStopped') is True and r.get_json().get('ended') == 1
          and runner_state(dave) == ('stopped', 0, 0) and ask(one, 'session.status').get('ok') is True and ask(two, 'run.runs').get('http') == 401, f'{r.get_json()} {runner_state(dave)}')

    two = sign_in(dave)
    at_work(one)
    others = [x['id'] for x in accounts.list_sessions(dave['id'])]
    mine = next(x['id'] for x in one.get('/api/auth/sessions', headers=HDR, base_url=BASE).get_json()['sessions'] if x['current'])
    other = next(x for x in others if x != mine)
    r = one.delete(f'/api/auth/sessions/{other}', headers=HDR, base_url=BASE)
    check('ending one session from the list while another remains ends nothing', r.status_code == 200 and runner_state(dave)[0] == 'running' and runner_state(dave)[2] == 1, json.dumps(runner_state(dave)))
    r = http(alice).delete(f'/api/admin/users/{dave["id"]}/sessions/{mine}', headers=headers(alice), base_url=BASE)
    check('an administrator ending the account\'s last session stops them', r.status_code == 200 and runner_state(dave) == ('stopped', 0, 0), f'{r.status_code} {runner_state(dave)}')

    one = sign_in(dave)
    sign_in(dave)
    at_work(one)
    r = http(alice).post(f'/api/admin/users/{dave["id"]}/disable', headers=headers(alice), base_url=BASE)
    check('disabling an account stops its programs and terminals, however many browsers it had', r.status_code == 200 and r.get_json()['user']['disabled'] is True and runner_state(dave) == ('stopped', 0, 0)
          and ask(one, 'run.runs').get('http') == 401, f'{r.status_code} {runner_state(dave)}')
    http(alice).post(f'/api/admin/users/{dave["id"]}/enable', headers=headers(alice), base_url=BASE)
    one = sign_in(dave)
    at_work(one)
    r = http(alice).post(f'/api/admin/users/{dave["id"]}/password', json={'newPassword': 'daves other password'}, headers=headers(alice), base_url=BASE)
    check('an administrator resetting the password (which signs the account out) stops them too', r.status_code == 200 and runner_state(dave) == ('stopped', 0, 0), f'{r.status_code} {r.get_json()} {runner_state(dave)}')
    check('through all of it the other account was never touched', runner_state(bob) == bob_before and any(t['id'] == bob_terminal and t['running'] for t in call(bob, 'terminal.all')['terminals']), f'{bob_before} {runner_state(bob)}')
    call(bob, 'terminal.end', bob_terminal)
    os.environ.pop('JACARIUM_FILES_RUN', None)
    quiet_browser = sign_in(dave)
    r = quiet_browser.post('/api/auth/logout', headers=HDR, base_url=BASE)
    os.environ['JACARIUM_FILES_RUN'] = 'on'
    check('with the feature off signing out works as ever and asks the runner nothing', r.status_code == 200 and r.get_json() == {'ok': True})

    # --- a deleted account ----------------------------------------------------------------------------------------------------------
    call(carol, 'fs.createFile', '', 'kept.md', 'carol\n')
    r = http(alice).delete(f'/api/admin/users/{carol["id"]}', json={'confirmUsername': 'carol'}, headers=headers(alice), base_url=BASE)
    kept = [d for d in os.listdir(FILES) if d.startswith(f'.deleted-{carol["id"]}-')]
    check('a deleted account\'s folder is set aside (.deleted-<id>-<time>), with its files', r.status_code == 200 and not os.path.exists(os.path.join(FILES, carol['id'])) and len(kept) == 1
          and open(os.path.join(FILES, kept[0], 'kept.md')).read() == 'carol\n', f'{r.status_code} {kept}')

    # --- the runner gone ------------------------------------------------------------------------------------------------------------
    events(b)
    stop_runner()
    check('the runner stopped: Unavailable is pushed', wait_for(lambda: any(e.get('state') == 'unavailable' for e in events(b, 'session:changed'))))
    code, st = status(bob)
    check('...the status says Unavailable, calls answer runner-unavailable', st['session']['state'] == 'unavailable' and call(bob, 'fs.list', '').get('code') == 'runner-unavailable'
          and call(bob, 'run.start', 'hello.py').get('code') == 'runner-unavailable')
    start_runner(JACARIUM_RUNNER_IDLE='2')
    check('the runner back (systemd restarts it): the app reconnects by itself', wait_for(lambda: call(bob, 'fs.read', 'notes.md').get('ok') is True, 6))
    check('a session with nothing running ends by itself after the idle time', server_files.client().call('session.status', bob['id'], {})['session']['state'] == 'running'
          and wait_for(lambda: server_files.client().call('session.status', bob['id'], {})['session']['state'] == 'stopped', 8))
    b.disconnect(namespace=NS)
finally:
    stop_runner()
    time.sleep(0.2)

failed = [name for name, ok in results if not ok]
print()
print(f'{len(results) - len(failed)}/{len(results)} checks passed')
sys.exit(1 if failed else 0)
