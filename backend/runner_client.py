"""
The app's side of the channel to the runner (backend/runner/supervisor.py): one connection to the runner's unix
socket, authenticated with the shared secret that lies beside it, kept open while it works and made again when
it does not.

    client = RunnerClient(socket_path, on_event=lambda user, name, payload: ...)
    client.call('fs.list', user='<account id>', args={'folder': ''})   -> { ok: True, ... } | { ok: False, code, message }

call() never raises and NEVER does the work itself: when the runner is not there - not deployed, stopped, its
socket not mounted, the secret unreadable or refused - the answer is { ok: False, code: 'runner-unavailable' }
with a message that says so, and that is all that happens. This module starts no process and touches no user
file; nothing in the app does.
"""
import itertools
import os
import socket
import threading
import time

from runner import wire

UNAVAILABLE = 'The runner of this server is not reachable, so Files and running code are not available. Nothing is run anywhere else.'


class RunnerClient:
    def __init__(self, socket_path, on_event=None, on_disconnect=None, timeout=60.0):
        self.socket_path = socket_path
        self.on_event = on_event or (lambda user, name, payload: None)
        self.on_disconnect = on_disconnect or (lambda: None)
        self.timeout = timeout
        self._lock = threading.Lock()          # the connection and what waits on it
        self._send_lock = threading.Lock()
        self._sock = None
        self._pending = {}                     # id -> [event, answer]
        self._ids = itertools.count(1)
        self._last_attempt = 0.0
        self.reason = 'not connected yet'
        self.info = None                       # the runner's own description (version, isolation, ...), once connected

    # --- the connection -----------------------------------------------------------------------------------------
    def _connect(self):
        """A connected, authenticated socket, or None (self.reason says why). Called with the lock held."""
        if self._sock is not None:
            return self._sock
        now = time.time()
        if now - self._last_attempt < 1.0:
            return None
        self._last_attempt = now
        self.info = None
        directory = os.path.dirname(self.socket_path)
        try:
            with open(os.path.join(directory, 'secret'), encoding='ascii') as handle:
                secret = handle.read().strip()
        except OSError:
            self.reason = f'the runner\'s shared secret is not readable in {directory} (is the runner deployed, and its socket volume mounted into the app container?)'
            return None
        sock = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        try:
            sock.settimeout(5.0)
            sock.connect(self.socket_path)
            wire.send(sock, {'auth': secret})
            hello = wire.receive(sock)
        except (OSError, EOFError, wire.WireError) as error:
            sock.close()
            self.reason = f'the runner does not answer on {self.socket_path} ({getattr(error, "strerror", None) or error.__class__.__name__})'
            return None
        if not hello.get('ok'):
            sock.close()
            self.reason = 'the runner refused the shared secret'
            return None
        sock.settimeout(None)
        self._sock = sock
        self.info = hello.get('runner') if isinstance(hello.get('runner'), dict) else {}
        self.reason = ''
        threading.Thread(target=self._read, args=(sock,), daemon=True).start()
        return sock

    def _read(self, sock):
        try:
            while True:
                message = wire.receive(sock)
                if 'event' in message:
                    try:
                        self.on_event(message.get('user'), message.get('event'), message.get('payload'))
                    except Exception as error:   # noqa: BLE001 - a listener never ends the connection
                        print(f'[Runner] event handler failed: {error!r}')
                    continue
                with self._lock:
                    waiting = self._pending.pop(message.get('id'), None)
                if waiting:
                    waiting[1] = message
                    waiting[0].set()
        except (EOFError, OSError, wire.WireError):
            pass
        self._drop(sock, 'the connection to the runner was lost')

    def _drop(self, sock, reason):
        with self._lock:
            if self._sock is not sock:
                return
            self._sock = None
            self.info = None
            self.reason = reason
            waiting, self._pending = list(self._pending.values()), {}
        try:
            sock.close()
        except OSError:
            pass
        for entry in waiting:
            entry[0].set()
        try:
            self.on_disconnect()
        except Exception as error:   # noqa: BLE001
            print(f'[Runner] disconnect handler failed: {error!r}')

    # --- the calls ----------------------------------------------------------------------------------------------
    def unavailable(self):
        return {'ok': False, 'code': 'runner-unavailable', 'message': UNAVAILABLE, 'reason': self.reason}

    def call(self, op, user=None, args=None, timeout=None):
        with self._lock:
            sock = self._connect()
            if sock is None:
                return self.unavailable()
            request_id = next(self._ids)
            entry = [threading.Event(), None]
            self._pending[request_id] = entry
        try:
            wire.send(sock, {'id': request_id, 'op': op, 'user': user, 'args': args or {}}, self._send_lock)
        except (OSError, wire.WireError):
            self._drop(sock, 'the connection to the runner was lost')
            return self.unavailable()
        if not entry[0].wait(timeout or self.timeout):
            with self._lock:
                self._pending.pop(request_id, None)
            return {'ok': False, 'code': 'runner-timeout', 'message': 'The runner did not answer in time.'}
        if entry[1] is None:
            return self.unavailable()
        answer = dict(entry[1])
        answer.pop('id', None)
        return answer

    def reachable(self):
        """Is the runner there now? (One cheap request; a lost connection is made again first.)"""
        answer = self.call('runner.info', timeout=5.0)
        if answer.get('ok') and isinstance(answer.get('runner'), dict):
            self.info = answer['runner']
            return True
        return False

    def close(self):
        with self._lock:
            sock = self._sock
        if sock is not None:
            self._drop(sock, 'closed')
