#!/usr/bin/env python3
"""
The runner: the ONE place of a self-hosted Jacarium where users' files live and users' programs run - a container
of its own (deploy/jacarium-runner.container) that sees the Files volume and nothing of the app: not its data
volume, its database, its settings, its keys or its environment. The app (backend/server_files.py) is its only
client; a browser never talks to it.

    python3 -I /app/backend/runner/supervisor.py          (the runner container's entrypoint)

THE CHANNEL. A unix socket (JACARIUM_RUNNER_SOCKET, /run/jacarium-runner/runner.sock) on a volume the app
container mounts too, mode 0660 root:root - the app's user is in group 0, the uids users' programs run under are
not, so a program started here cannot connect to it. On top of that a connection must first present the shared
secret (the file `secret` beside the socket, 0640, generated here on the first start): { auth } within five
seconds, compared in constant time, or the connection is closed. After that the client sends { id, op, user,
args } and gets { id, ok, ... }; what programs print arrives as { event, user, payload }. The runner executes
for the user the app names and trusts the app to have authenticated that user: that is the app's job (session,
CSRF, origin) and the reason nothing else may reach this socket.

USERS. A user is a stable account id ([A-Za-z0-9_-]{1,64}: the app's UUID, never a name). Each has
  - a folder: <files>/<user id>, mode 0700, created on first use;
  - a uid and gid of their own (JACARIUM_RUNNER_UID_BASE upward, 20000 by default), recorded in
    <files>/.runner/uids.json and never given to anyone else; the folder is owned by it;
  - a session: one agent process (agent.py) running AS that uid, with no capability, the folder as its
    working directory and HOME. It does the user's file operations and starts the user's programs and
    terminals, so the kernel - not a path check alone - keeps one user out of another's folder.
This process is the only one with any privilege: it runs as the container's root with exactly CAP_SETUID,
CAP_SETGID (start a session as its uid), CAP_CHOWN (hand a new folder to its uid) and CAP_KILL (stop a session),
and it never reads, writes or executes anything inside a user's folder. In rootless podman the container's root
is the unprivileged host account that runs podman, and the users' uids are in that account's subordinate range.
Without those capabilities (JACARIUM_RUNNER_ISOLATION=uid, the default) it refuses to start. `shared` - every
session under the runner's own uid, users separated by the library's path checks only, so one user's terminal
CAN read another's folder - exists for a server with one user and for the tests; it must be asked for by name, is
logged at every start, reported to the app, and the app refuses it unless it was told to accept it.

SESSIONS. session.start makes the folder and starts the agent (any request for a user does); session.stop ends
EVERYTHING of that user: with per-user uids `kill(-1, SIGKILL)` run as that uid - every process of the user,
whatever group or session it moved itself to - and nothing of anyone else; session.restart is stop, then start.
user.retire (the account was deleted) stops the session and renames the folder to <files>/.deleted-<id>-<time>:
nothing of a user's files is ever deleted by the runner.

STARTUP is strict: the files directory must exist, be a mount point (a volume: never the container's own file
system), be owned by this process and not writable by anyone else; the socket directory must be a mount as well.
Anything else is an error that says what to fix, and the process exits - the app then reports the runner as
unavailable and runs nothing itself.

Standard library only.
"""
import hmac
import json
import os
import re
import secrets
import selectors
import signal
import socket
import stat as statmod
import subprocess
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import interpreters as interp  # noqa: E402
import wire  # noqa: E402

VERSION = 1
USER_ID = re.compile(r'^[A-Za-z0-9_-]{1,64}$')
AGENT = os.path.join(HERE, 'agent.py')
NSS_WRAPPER = ('/usr/lib64/libnss_wrapper.so', '/usr/lib/libnss_wrapper.so')
CAP_BITS = {'CAP_CHOWN': 0, 'CAP_KILL': 5, 'CAP_SETGID': 6, 'CAP_SETUID': 7}


def log(*parts):
    print('[runner]', *parts, flush=True)


class StartupError(Exception):
    pass


def env_int(name, default, low, high):
    try:
        return min(high, max(low, int(os.environ.get(name, default))))
    except ValueError:
        return default


def effective_capabilities():
    try:
        with open('/proc/self/status', encoding='ascii') as handle:
            for line in handle:
                if line.startswith('CapEff:'):
                    return int(line.split()[1], 16)
    except OSError:
        pass
    return None


class Session:
    def __init__(self, user, uid, folder):
        self.user, self.uid, self.folder = user, uid, folder
        self.proc = None
        self.sock = None
        self.decoder = wire.Decoder()
        self.pending = {}      # internal id -> (client, client id)
        self.waiters = []      # callbacks for when it has ended
        self.started_at = time.time()
        self.stopping = False
        self.kill_at = None


class Runner:
    def __init__(self):
        self.files = os.environ.get('JACARIUM_RUNNER_FILES', '/files')
        self.socket_path = os.environ.get('JACARIUM_RUNNER_SOCKET', '/run/jacarium-runner/runner.sock')
        self.isolation = (os.environ.get('JACARIUM_RUNNER_ISOLATION') or 'uid').strip().lower()
        self.uid_base = env_int('JACARIUM_RUNNER_UID_BASE', 20000, 1000, 4000000000)
        self.uid_count = env_int('JACARIUM_RUNNER_UID_COUNT', 40000, 1, 1000000)
        self.max_sessions = env_int('JACARIUM_RUNNER_MAX_SESSIONS', 32, 1, 1000)
        self.limits = {
            'timeoutSeconds': env_int('JACARIUM_RUN_TIMEOUT', 900, 0, 7 * 24 * 3600),
            'maxRuns': env_int('JACARIUM_RUN_MAX_RUNS', 4, 1, 64),
            'maxTerminals': env_int('JACARIUM_RUN_MAX_TERMINALS', 4, 1, 64),
            'outputChars': env_int('JACARIUM_RUN_OUTPUT_CHARS', 1024 * 1024, 1024, 16 * 1024 * 1024),
            'idleSeconds': env_int('JACARIUM_RUNNER_IDLE', 900, 1, 24 * 3600),
            'terminalIdleSeconds': env_int('JACARIUM_RUN_TERMINAL_IDLE', 3600, 1, 30 * 24 * 3600),
        }
        self.nproc = env_int('JACARIUM_RUN_MAX_PROCESSES', 256, 16, 100000)
        self.tmp_root = None
        self.unmounted_ok = os.environ.get('JACARIUM_RUNNER_ALLOW_UNMOUNTED') == '1'
        self.selector = selectors.DefaultSelector()
        self.sessions = {}     # user id -> Session
        self.clients = {}      # socket -> { authed, decoder, deadline }
        self.sequence = 0
        self.started_at = time.time()
        self.secret = None
        self.interpreters = []
        self.scanned_at = 0.0
        self.listener = None
        self.stopping = False

    # --- startup ------------------------------------------------------------------------------------------------
    def check(self):
        if self.isolation not in ('uid', 'shared'):
            raise StartupError(f"JACARIUM_RUNNER_ISOLATION must be 'uid' or 'shared', not {self.isolation!r}.")
        if self.isolation == 'uid':
            if os.geteuid() != 0:
                raise StartupError('Per-user uids need the runner to start as the container\'s root (User=0 in the unit, with only CAP_SETUID, CAP_SETGID, '
                                   'CAP_CHOWN and CAP_KILL: deploy/jacarium-runner.container). It is running as uid %d.' % os.geteuid())
            caps = effective_capabilities()
            missing = [name for name, bit in CAP_BITS.items() if caps is not None and not caps & (1 << bit)]
            if missing:
                raise StartupError(f"The runner is missing {', '.join(missing)}: add AddCapability={' '.join(CAP_BITS)} to its unit (and nothing else).")
        else:
            log('WARNING: JACARIUM_RUNNER_ISOLATION=shared - every user\'s programs run under ONE uid: a user\'s terminal can read and change every other user\'s folder. '
                'Only for a server with a single user.')
        try:
            st = os.stat(self.files)
        except OSError:
            raise StartupError(f'The Files directory {self.files} does not exist in the runner: mount a volume there (Volume=...:{self.files}:Z).') from None
        if not statmod.S_ISDIR(st.st_mode):
            raise StartupError(f'{self.files} is not a directory.')
        self.files = os.path.realpath(self.files)
        if not self.unmounted_ok and not os.path.ismount(self.files):
            raise StartupError(f'{self.files} is not a mount point: nothing is mounted there, and users\' files must never be written into the container itself. '
                               f'Mount a volume or a host folder at {self.files}.')
        if st.st_uid != os.geteuid():
            raise StartupError(f'{self.files} is owned by uid {st.st_uid}, not by the runner (uid {os.geteuid()}). In rootless podman a host folder owned by the account '
                               'that runs podman is root\'s in the container - mount it without :U and without UserNS=keep-id.')
        if st.st_mode & 0o022:
            os.chmod(self.files, 0o711)
            log(f'{self.files} was writable by others: its mode is now 0711')
        elif (st.st_mode & 0o777) != 0o711:
            os.chmod(self.files, 0o711)
        path = os.path.join(self.files, '.runner')
        if not os.path.isdir(path) or os.path.islink(path):
            os.mkdir(path, 0o700)
        os.chmod(path, 0o700)
        if self.isolation == 'uid':
            # users' temporary directories: under a directory that is this process's own, so no user can put a
            # name in another's way
            base = os.environ.get('TMPDIR') or '/tmp'
            self.tmp_root = os.path.join(base, 'jacarium-runner')
            try:
                os.mkdir(self.tmp_root, 0o711)
            except FileExistsError:
                pass
            st = os.lstat(self.tmp_root)
            if not statmod.S_ISDIR(st.st_mode) or st.st_uid != os.geteuid():
                raise StartupError(f'{self.tmp_root} is not a directory of the runner\'s own: start the runner with an empty /tmp (Tmpfs=/tmp).')
            os.chmod(self.tmp_root, 0o711)
        directory = os.path.dirname(self.socket_path)
        if not os.path.isdir(directory):
            raise StartupError(f'The socket directory {directory} does not exist: mount the volume the app container shares with the runner there.')
        if not self.unmounted_ok and not os.path.ismount(directory):
            raise StartupError(f'{directory} is not a mount point: the app container cannot reach a socket made there. Mount the shared volume (the same one in both units).')
        os.chmod(directory, 0o750 if self.isolation == 'uid' else 0o700)

    def load_secret(self):
        path = os.path.join(os.path.dirname(self.socket_path), 'secret')
        try:
            with open(path, encoding='ascii') as handle:
                value = handle.read().strip()
        except OSError:
            value = ''
        if len(value) < 32:
            value = secrets.token_hex(32)
            fd = os.open(path + '.new', os.O_WRONLY | os.O_CREAT | os.O_TRUNC | os.O_NOFOLLOW, 0o640)
            with os.fdopen(fd, 'w', encoding='ascii') as handle:
                handle.write(value + '\n')
            os.replace(path + '.new', path)
            log(f'generated the shared secret {path}')
        os.chmod(path, 0o640 if self.isolation == 'uid' else 0o600)
        self.secret = value

    def listen(self):
        try:
            os.unlink(self.socket_path)
        except FileNotFoundError:
            pass
        listener = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        old = os.umask(0o177)
        try:
            listener.bind(self.socket_path)
        finally:
            os.umask(old)
        os.chmod(self.socket_path, 0o660 if self.isolation == 'uid' else 0o600)
        listener.listen(8)
        listener.setblocking(False)
        self.listener = listener
        self.selector.register(listener, selectors.EVENT_READ, ('listener', None))

    def discover(self):
        """The interpreters of this image. Each is asked for its version as an unprivileged uid, never as this process."""
        identity = {'user': 65534, 'group': 65534, 'extra_groups': []} if self.isolation == 'uid' else {}
        self.interpreters = interp.detect(identity)
        self.scanned_at = time.time()

    # --- users ----------------------------------------------------------------------------------------------------
    def _uids(self):
        path = os.path.join(self.files, '.runner', 'uids.json')
        try:
            with open(path, encoding='utf-8') as handle:
                data = json.load(handle)
            if isinstance(data, dict) and isinstance(data.get('users'), dict):
                return path, data
        except (OSError, ValueError):
            pass
        return path, {'next': self.uid_base, 'users': {}}

    def user_place(self, user, create=True):
        """(uid, folder) of a user: the folder made and handed to the user's own uid when it is not there yet."""
        folder = os.path.join(self.files, user)
        if self.isolation == 'shared':
            uid = os.geteuid()
        else:
            path, data = self._uids()
            uid = data['users'].get(user)
            if not isinstance(uid, int) or not self.uid_base <= uid < self.uid_base + self.uid_count:
                if not create:
                    return None, folder
                uid = max(int(data.get('next') or self.uid_base), self.uid_base)
                if uid >= self.uid_base + self.uid_count:
                    raise RunnerError('no-uid', 'This server has no user id left for another Files user.')
                data['users'][user] = uid
                data['next'] = uid + 1
                fd = os.open(path + '.new', os.O_WRONLY | os.O_CREAT | os.O_TRUNC | os.O_NOFOLLOW, 0o600)
                with os.fdopen(fd, 'w', encoding='utf-8') as handle:
                    json.dump(data, handle)
                    handle.flush()
                    os.fsync(handle.fileno())
                os.replace(path + '.new', path)
        try:
            st = os.lstat(folder)
        except FileNotFoundError:
            if not create:
                return uid, folder
            os.mkdir(folder, 0o700)
            if self.isolation == 'uid':
                os.chown(folder, uid, uid)
            log(f'made the folder of user {user} (uid {uid})')
            st = os.lstat(folder)
        if statmod.S_ISLNK(st.st_mode) or not statmod.S_ISDIR(st.st_mode):
            raise RunnerError('folder-missing', 'Your folder on the server is not a folder. Ask the administrator.')
        if self.isolation == 'uid' and st.st_uid != uid:
            # (a folder that is there but belongs to another uid - restored from a backup without its owners, or put
            # there by hand - is never taken over silently: the files in it would stay someone else's)
            raise RunnerError('folder-owner', f'Your folder on the server belongs to uid {st.st_uid}, not to your uid there ({uid}). Ask the administrator to fix its ownership.')
        return uid, folder

    def user_tmp(self, uid):
        """The user's own temporary directory (0700, theirs), inside one only this process can make entries in."""
        if self.isolation != 'uid':
            return os.environ.get('TMPDIR') or '/tmp'
        path = os.path.join(self.tmp_root, str(uid))
        try:
            os.mkdir(path, 0o700)
            os.chown(path, uid, uid)
        except FileExistsError:
            pass
        st = os.lstat(path)
        if not statmod.S_ISDIR(st.st_mode) or st.st_uid != uid:
            raise RunnerError('session-failed', 'Your temporary directory on the server could not be made.')
        return path

    def user_names(self, folder, uid, shell):
        """
        The environment that gives a user's programs a passwd entry for their uid, or {}. The uids are handed out at
        run time and the root file system is read-only, so /etc/passwd has no line for them - and ssh (git over
        ssh with it) refuses to start for a uid it cannot look up. With nss_wrapper's library in the image, the
        user gets a passwd and a group file of two lines each - root, and "user" with THEIR uid and THEIR folder as
        the home, which is where ssh then looks for ~/.ssh - in this process's own directory under /tmp (written by
        root, readable, not writable by the user), and the library is preloaded into the user's programs only.
        Nothing here names another user.
        """
        library = next((p for p in NSS_WRAPPER if os.path.isfile(p)), None)
        if not library or self.isolation != 'uid' or not self.tmp_root:
            return {}
        files = {'passwd': f'root:x:0:0:root:/root:/sbin/nologin\nuser:x:{uid}:{uid}:user:{folder}:{shell}\n', 'group': f'root:x:0:\nuser:x:{uid}:\n'}
        paths = {}
        for kind, text in files.items():
            path = os.path.join(self.tmp_root, f'{kind}-{uid}')
            try:
                fd = os.open(path + '.new', os.O_WRONLY | os.O_CREAT | os.O_TRUNC | os.O_NOFOLLOW, 0o644)
                with os.fdopen(fd, 'w', encoding='utf-8') as handle:
                    handle.write(text)
                os.chmod(path + '.new', 0o644)
                os.replace(path + '.new', path)
            except OSError as error:
                log(f'no passwd entry for uid {uid} ({error.strerror or error}): ssh will not start for this user')
                return {}
            paths[kind] = path
        return {'LD_PRELOAD': library, 'NSS_WRAPPER_PASSWD': paths['passwd'], 'NSS_WRAPPER_GROUP': paths['group']}

    def agent_env(self, folder, uid):
        path = ':'.join(interp.search_path())
        shell = next((s for s in (os.environ.get('JACARIUM_RUNNER_SHELL'), '/bin/bash', '/usr/bin/bash', '/bin/sh') if s and os.path.isabs(s) and os.path.isfile(s)), '/bin/sh')
        env = {'PATH': path, 'HOME': folder, 'USER': 'user', 'LOGNAME': 'user', 'SHELL': shell, 'LANG': 'C.UTF-8', 'LC_ALL': 'C.UTF-8',
               'TMPDIR': self.user_tmp(uid), 'PS1': r'[\w]\$ ', 'PYTHONUNBUFFERED': '1', 'PYTHONDONTWRITEBYTECODE': '1'}
        if not any(os.path.isfile(os.path.join(d, 'less')) for d in interp.search_path()):
            env['GIT_PAGER'] = 'cat'   # (the image has no pager: git log and git diff print, instead of failing to start one)
        env.update(self.user_names(folder, uid, shell))
        return env

    def start_session(self, user):
        existing = self.sessions.get(user)
        if existing:
            return existing
        if len(self.sessions) >= self.max_sessions:
            raise RunnerError('too-many-sessions', 'Too many people are using Files on this server right now. Try again in a moment.')
        uid, folder = self.user_place(user)
        ours, theirs = socket.socketpair(socket.AF_UNIX, socket.SOCK_STREAM)
        config = {'root': folder, 'interpreters': self.interpreters, 'limits': self.limits, 'env': self.agent_env(folder, uid),
                  'nproc': self.nproc if self.isolation == 'uid' else 0}
        identity = {'user': uid, 'group': uid, 'extra_groups': []} if self.isolation == 'uid' else {}
        try:
            # (the agent itself runs without the preloaded library: it is for the user's programs, which get config['env'])
            own = {k: v for k, v in config['env'].items() if k != 'LD_PRELOAD' and not k.startswith('NSS_WRAPPER_')}
            proc = subprocess.Popen([sys.executable, '-I', AGENT, str(theirs.fileno())], pass_fds=[theirs.fileno()], cwd='/',
                                    env={**own, 'JACARIUM_AGENT_CONFIG': json.dumps(config)}, stdin=subprocess.DEVNULL,
                                    start_new_session=True, close_fds=True, **identity)
        except OSError as error:
            ours.close()
            theirs.close()
            raise RunnerError('session-failed', f'Your session on the server could not be started: {error.strerror or error}') from error
        theirs.close()
        ours.settimeout(5.0)   # (a session that stops reading never holds up everyone else: it is ended)
        session = Session(user, uid, folder)
        session.proc, session.sock = proc, ours
        self.sessions[user] = session
        self.selector.register(ours, selectors.EVENT_READ, ('agent', session))
        log(f'session started for {user} (uid {uid}, pid {proc.pid})')
        return session

    def kill_session(self, session):
        """End everything of the user. With per-user uids: every process of that uid, by the kernel's own bookkeeping."""
        if session.stopping:
            return
        session.stopping = True
        if self.isolation == 'uid' and session.uid >= self.uid_base:
            try:
                subprocess.Popen([sys.executable, '-I', '-S', '-c', 'import os, signal\nos.kill(-1, signal.SIGKILL)'],
                                 user=session.uid, group=session.uid, extra_groups=[], stdin=subprocess.DEVNULL, close_fds=True).wait(5)
            except (OSError, subprocess.SubprocessError) as error:
                log(f'uid-wide kill for {session.user} failed: {error}')
        else:
            # (the agent's SIGTERM handler kills every process group it started, then exits)
            try:
                session.proc.send_signal(signal.SIGTERM)
            except OSError:
                pass
            session.kill_at = time.time() + 3.0

    def session_ended(self, session):
        if self.sessions.get(session.user) is not session:
            return
        del self.sessions[session.user]
        try:
            self.selector.unregister(session.sock)
        except (KeyError, ValueError):
            pass
        session.sock.close()
        try:
            session.proc.kill()
        except OSError:
            pass
        try:
            session.proc.wait(2)
        except subprocess.SubprocessError:
            pass
        for client, client_id, _wrap in session.pending.values():
            self.reply(client, {'id': client_id, 'ok': False, 'code': 'session-ended', 'message': 'Your session on the server has ended.'})
        log(f'session ended for {session.user}')
        self.broadcast({'event': 'session', 'user': session.user, 'payload': {'state': 'stopped'}})
        for waiter in session.waiters:
            waiter()

    # --- clients ----------------------------------------------------------------------------------------------------
    def reply(self, client, message):
        if client not in self.clients:
            return
        try:
            client.sendall(wire.encode(message))
        except OSError:
            self.drop_client(client)

    def broadcast(self, message):
        data = wire.encode(message)
        for client, state in list(self.clients.items()):
            if state['authed']:
                try:
                    client.sendall(data)
                except OSError:
                    self.drop_client(client)

    def drop_client(self, client):
        if self.clients.pop(client, None) is None:
            return
        try:
            self.selector.unregister(client)
        except (KeyError, ValueError):
            pass
        client.close()
        if not any(state['authed'] for state in self.clients.values()):
            # the app is gone (stopped, restarted): no window of anybody is connected through it any more
            for session in self.sessions.values():
                self.tell_clients(session, False)

    def tell_clients(self, session, attached):
        """Is a window of the session's user connected? What is running goes on either way (agent.py)."""
        if session.stopping:
            return
        try:
            session.sock.sendall(wire.encode({'id': 0, 'op': 'session.clients', 'args': {'attached': bool(attached)}}))
        except OSError:
            pass

    def status_of(self, user):
        session = self.sessions.get(user)
        uid, folder = self.user_place(user, create=False)
        return {'state': 'running' if session and not session.stopping else 'stopped', 'folder': folder, 'uid': uid if self.isolation == 'uid' else None,
                'startedAt': int(session.started_at * 1000) if session else None}

    def info(self):
        return {'version': VERSION, 'isolation': self.isolation, 'startedAt': int(self.started_at * 1000), 'sessions': len(self.sessions),
                'limits': self.limits, 'interpreters': len(self.interpreters)}

    def client_request(self, client, message):
        request_id, op, user = message.get('id'), message.get('op'), message.get('user')
        answer = lambda **fields: self.reply(client, {'id': request_id, **fields})   # noqa: E731
        try:
            if op == 'runner.info':
                return answer(ok=True, runner=self.info())
            if op == 'interpreters':
                # DISCOVERY happens here, in the runner, over the runner's own PATH - never in the app. `rescan`
                # (Settings > Interpreters > Rescan) looks again, at most every few seconds; every session is told.
                args = message.get('args') if isinstance(message.get('args'), dict) else {}
                if args.get('rescan') and time.time() - self.scanned_at > 5:
                    self.discover()
                    for session in self.sessions.values():
                        try:
                            session.sock.sendall(wire.encode({'id': 0, 'op': 'interpreters.set', 'args': {'interpreters': self.interpreters}}))
                        except OSError:
                            pass
                return answer(ok=True, interpreters=self.interpreters, scannedAt=int(self.scanned_at * 1000))
            if not isinstance(user, str) or not USER_ID.match(user) or user.startswith('-'):
                return answer(ok=False, code='invalid-user', message='No user was named.')
            if op == 'session.status':
                status = self.status_of(user)
                session = self.sessions.get(user)
                if not session or session.stopping:
                    return answer(ok=True, session={**status, 'runs': 0, 'terminals': 0})
                return self.forward(session, client, request_id, {'op': 'session.status', 'args': {}}, wrap=status)
            if op == 'session.start':
                self.start_session(user)
                return answer(ok=True, session=self.status_of(user))
            if op in ('session.attach', 'session.detach'):
                # the app says whether a window of the user is connected (never starts a session, never ends one)
                session = self.sessions.get(user)
                if session:
                    self.tell_clients(session, op == 'session.attach')
                return answer(ok=True, session=self.status_of(user))
            if op in ('session.stop', 'session.restart', 'user.retire'):
                def after():
                    try:
                        if op == 'session.restart':
                            self.start_session(user)
                        if op == 'user.retire':
                            self.retire(user)
                        answer(ok=True, session=self.status_of(user))
                    except RunnerError as error:
                        answer(ok=False, code=error.code, message=error.message)
                session = self.sessions.get(user)
                if not session:
                    return after()
                session.waiters.append(after)
                return self.kill_session(session)
            if not isinstance(op, str) or not op.startswith(('fs.', 'run.', 'term.')):
                return answer(ok=False, code='unknown-op', message='The runner does not know that request.')
            session = self.start_session(user)
            if session.stopping:
                return answer(ok=False, code='session-ended', message='Your session on the server is being stopped.')
            return self.forward(session, client, request_id, {'op': op, 'args': message.get('args') if isinstance(message.get('args'), dict) else {}})
        except RunnerError as error:
            return answer(ok=False, code=error.code, message=error.message)
        except OSError as error:
            log(f'{op} for {user} failed: {error}')
            return answer(ok=False, code='runner-error', message='The runner could not do that. Its log says why.')

    def forward(self, session, client, client_id, request, wrap=None):
        self.sequence += 1
        session.pending[self.sequence] = (client, client_id, wrap)
        try:
            session.sock.sendall(wire.encode({'id': self.sequence, **request}))
        except OSError:
            self.kill_session(session)
            self.session_ended(session)

    def retire(self, user):
        _uid, folder = self.user_place(user, create=False)
        if os.path.isdir(folder) and not os.path.islink(folder):
            # (beside it, under a name no account id can have: this process may rename in its own directory, but - without
            # CAP_DAC_OVERRIDE - not move a user's 0700 folder into another one)
            target = os.path.join(self.files, f".deleted-{user}-{time.strftime('%Y%m%d-%H%M%S')}")
            os.rename(folder, target)
            log(f'the folder of the deleted user {user} was moved to {target}')

    def agent_message(self, session, raw):
        try:
            message = json.loads(raw.decode('utf-8', 'surrogatepass'))
        except ValueError:
            return
        if not isinstance(message, dict):
            return
        if 'event' in message:
            name = message.get('event')
            if name in ('run', 'terminal') and isinstance(message.get('payload'), dict):
                self.broadcast({'event': name, 'user': session.user, 'payload': message['payload']})
            return
        pending = session.pending.pop(message.get('id'), None) if isinstance(message.get('id'), int) else None
        if not pending:
            return
        client, client_id, wrap = pending
        message['id'] = client_id
        if wrap is not None and message.get('ok'):
            message = {'id': client_id, 'ok': True, 'session': {**wrap, 'runs': message.get('runs', 0), 'terminals': message.get('terminals', 0), 'attached': message.get('attached') is not False}}
        self.reply(client, message)

    def on_client(self, client):
        state = self.clients[client]
        try:
            data = client.recv(1024 * 1024)
            frames = state['decoder'].feed(data) if data else None
        except (OSError, wire.WireError):
            frames = None
        if frames is None:
            return self.drop_client(client)
        for raw in frames:
            try:
                message = json.loads(raw.decode('utf-8', 'surrogatepass'))
            except ValueError:
                return self.drop_client(client)
            if not isinstance(message, dict):
                return self.drop_client(client)
            if not state['authed']:
                presented = message.get('auth')
                if not isinstance(presented, str) or not hmac.compare_digest(presented.encode('utf-8', 'replace'), self.secret.encode('ascii')):
                    log('a connection without the shared secret was refused')
                    try:
                        client.sendall(wire.encode({'ok': False, 'code': 'unauthenticated', 'message': 'The shared secret is missing or wrong.'}))
                    except OSError:
                        pass
                    return self.drop_client(client)
                state['authed'] = True
                state['deadline'] = None
                self.reply(client, {'ok': True, 'runner': self.info()})
                continue
            self.client_request(client, message)
            if client not in self.clients:
                return None
        return None

    def on_agent(self, session):
        try:
            data = session.sock.recv(1024 * 1024)
            frames = session.decoder.feed(data) if data else None
        except (OSError, wire.WireError):
            frames = None
        if frames is None:
            return self.session_ended(session)
        for raw in frames:
            self.agent_message(session, raw)
        return None

    def reap_orphans(self):
        """This process is the container's pid 1: what a user's program left behind (a process whose parent ended) becomes
        its child when it ends, and stays a zombie until someone waits for it. Its OWN children (the sessions) are left
        to their Popen objects."""
        if not hasattr(os, 'waitid'):
            return
        own = {session.proc.pid: session for session in self.sessions.values()}
        for _ in range(256):
            try:
                found = os.waitid(os.P_ALL, 0, os.WEXITED | os.WNOHANG | os.WNOWAIT)
            except ChildProcessError:
                return
            if found is None:
                return
            session = own.get(found.si_pid)
            if session:
                session.proc.poll()   # (collected by its own object; the loop below ends the session)
                continue
            try:
                os.waitpid(found.si_pid, os.WNOHANG)
            except ChildProcessError:
                return

    def serve(self):
        signal.signal(signal.SIGTERM, lambda *_: setattr(self, 'stopping', True))
        signal.signal(signal.SIGINT, lambda *_: setattr(self, 'stopping', True))
        signal.signal(signal.SIGPIPE, signal.SIG_IGN)
        while not self.stopping:
            for key, _events in self.selector.select(1.0):
                kind, session = key.data
                if kind == 'listener':
                    try:
                        client, _address = self.listener.accept()
                    except OSError:
                        continue
                    client.settimeout(10.0)
                    self.clients[client] = {'authed': False, 'decoder': wire.Decoder(), 'deadline': time.time() + 5.0}
                    self.selector.register(client, selectors.EVENT_READ, ('client', None))
                elif kind == 'client':
                    if key.fileobj in self.clients:
                        self.on_client(key.fileobj)
                elif self.sessions.get(session.user) is session:
                    self.on_agent(session)
            now = time.time()
            self.reap_orphans()
            for client, state in list(self.clients.items()):
                if state['deadline'] and now > state['deadline']:
                    self.drop_client(client)
            for session in list(self.sessions.values()):
                if session.proc.poll() is not None:
                    self.session_ended(session)
                elif session.stopping and session.kill_at and now > session.kill_at:
                    try:
                        os.killpg(session.proc.pid, signal.SIGKILL)
                    except OSError:
                        pass
                    self.session_ended(session)
        log('stopping: every session is ended')
        for session in list(self.sessions.values()):
            self.kill_session(session)
        deadline = time.time() + 4
        while self.sessions and time.time() < deadline:
            for session in list(self.sessions.values()):
                if session.proc.poll() is not None or self.isolation == 'uid':
                    self.session_ended(session)
            time.sleep(0.05)
        for session in list(self.sessions.values()):
            self.session_ended(session)
        try:
            os.unlink(self.socket_path)
        except OSError:
            pass


class RunnerError(Exception):
    def __init__(self, code, message):
        super().__init__(message)
        self.code, self.message = code, message


def healthcheck(socket_path):
    """`supervisor.py --health`: 0 when the runner answers on its socket (the container's health check)."""
    try:
        with open(os.path.join(os.path.dirname(socket_path), 'secret'), encoding='ascii') as handle:
            secret = handle.read().strip()
        with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as client:
            client.settimeout(4)
            client.connect(socket_path)
            wire.send(client, {'auth': secret})
            return 0 if wire.receive(client).get('ok') else 1
    except (OSError, EOFError, wire.WireError):
        return 1


def main():
    runner = Runner()
    if '--health' in sys.argv[1:]:
        return healthcheck(runner.socket_path)
    try:
        runner.check()
        runner.load_secret()
        runner.discover()
        runner.listen()
    except StartupError as error:
        log(f'ERROR: {error}')
        return 78   # EX_CONFIG: the unit's journal shows the line above
    except OSError as error:
        log(f'ERROR: the runner could not start: {error}')
        return 78
    log(f"ready on {runner.socket_path}: files {runner.files}, isolation {runner.isolation}, "
        f"interpreters: {', '.join(i['name'] for i in runner.interpreters) or 'none'}")
    runner.serve()
    return 0


if __name__ == '__main__':
    sys.exit(main())
