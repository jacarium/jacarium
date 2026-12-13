"""
One user's session in the runner: `python -I agent.py <socket fd>`, started by the supervisor (supervisor.py)
AS THAT USER - the user's own uid and gid, no capabilities, the user's folder as its working directory and HOME.
Everything a user does on the server happens in this process or below it:

  - the Files library over the user's folder (fslib.py): this process can only reach what its uid can, and the
    library refuses every path that is not a plain path inside the folder;
  - runs: an interpreter of the runner's own table (named by its id; the supervisor's list) with ONE file as its
    argument - a file of the folder, or the temporary file a code block's text was written to (0600, in a 0700
    directory, removed when the run is over). Popen with an argument ARRAY, never a shell, never `-c`;
    a session and process group of its own (Stop signals that group: SIGTERM, then SIGKILL); output decoded as
    UTF-8 into a ring buffer (the newest `outputChars`; the rest counted); ended after `timeoutSeconds`;
    at most `maxRuns` at once;
  - terminals: the shell (or, for "Run in: Terminal", the same interpreter and argument array) on a
    pseudo-terminal; closing one hangs up its session (SIGHUP, then SIGKILL); output is held back while the
    browser has not acknowledged what it was sent; at most `maxTerminals`.

Every program is started through child.py (no_new_privs, umask 077, the controlling terminal). The environment
of a program is the small one the supervisor made (PATH, HOME = the folder, LANG, TERM): the runner holds no
secret of the app, and nothing of its own environment is passed on.

It speaks frames (wire.py) with the supervisor over the socket it was handed: { id, op, args } in,
{ id, ok, ... } out, and { event, payload } for what the user's programs print. It is not trusted by the
supervisor, which tags everything this process says with the user it started it for.

When SIGTERM arrives (the user's Stop, or the runner stopping) every process group it started is killed and it
exits; with per-user uids the supervisor's uid-wide kill ends whatever is left.

HOW LONG A SESSION LIVES. Closing the browser ends nothing that is running: the supervisor says when no window of
the user is connected any more (`session.clients`, attached: false) and when one is again.
  - a program keeps its run limit (`timeoutSeconds`), watched or not, and its output is kept (the ring);
  - a terminal nobody is connected to is ended after `terminalIdleSeconds` without any output or input - a
    job that prints goes on, a shell that was forgotten does not stay for ever. Its output is not held back
    while nobody reads it: the newest `replayChars` are kept for the window that comes back (term.attach);
  - a session with nothing running and no terminal ends after `idleSeconds`.
"""
import base64
import codecs
import fcntl
import json
import os
import select
import signal
import socket
import struct
import subprocess
import sys
import tempfile
import termios
import threading
import time
from concurrent.futures import ThreadPoolExecutor

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import fslib  # noqa: E402
import interpreters as interp  # noqa: E402
import wire  # noqa: E402

CHILD = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'child.py')
DEFAULT_LIMITS = {
    'outputChars': 1024 * 1024, 'maxBatchChars': 256 * 1024, 'timeoutSeconds': 900, 'maxRuns': 4, 'maxTerminals': 4,
    'idleSeconds': 900, 'terminalIdleSeconds': 3600, 'killGraceSeconds': 2.5, 'replayChars': 256 * 1024, 'highWater': 2 * 1024 * 1024, 'lowWater': 256 * 1024,
    'maxInputChars': 64 * 1024, 'maxWriteChars': 1024 * 1024, 'maxBlockChars': 1024 * 1024, 'keptRuns': 32,
}


class OpError(Exception):
    def __init__(self, code, message):
        super().__init__(message)
        self.code = code
        self.message = message


def quote(arg):
    import re
    return "'" + arg.replace("'", "'\\''") + "'" if arg == '' or re.search(r'[\s"\'$`\\;&|<>(){}*?!#~]', arg) else arg


def signal_name(code):
    try:
        return signal.Signals(code).name
    except ValueError:
        return f'SIG{code}'


class Agent:
    def __init__(self, sock, config):
        self.sock = sock
        self.send_lock = threading.Lock()
        self.lock = threading.RLock()
        self.root = os.path.realpath(config['root'])
        self.library = fslib.FsLibrary(self.root)
        self.usage = fslib.FolderUsage(self.root)
        self.interpreters = {i['id']: i for i in config.get('interpreters', [])}
        self.limits = {**DEFAULT_LIMITS, **(config.get('limits') or {})}
        self.env = dict(config.get('env') or {})
        self.runs = {}        # key -> run
        self.terminals = {}   # id -> terminal
        self.sequence = 0
        self.block_dir = None
        self.started_at = time.time()
        self.last_use = time.time()
        self.attached = True      # is a window of the user connected? (the supervisor says: op_session_clients)
        self.detached_at = None
        self.pool = ThreadPoolExecutor(max_workers=4)

    # --- the socket -------------------------------------------------------------------------------------------
    def send(self, message):
        try:
            wire.send(self.sock, message, self.send_lock)
        except OSError:
            self.shutdown(1)

    def event(self, name, payload):
        self.send({'event': name, 'payload': payload})

    def display(self, absolute):
        if absolute == self.root:
            return '~'
        if absolute.startswith(self.root + os.sep):
            return '~' + absolute[len(self.root):]
        return absolute

    # --- what a program is started with -------------------------------------------------------------------------
    def interpreter(self, interpreter_id):
        found = self.interpreters.get(interpreter_id) if isinstance(interpreter_id, str) else None
        if not found:
            raise OpError('no-interpreter', 'That interpreter is not available on this server.')
        return found

    def environment(self, added=None, terminal=False):
        env = {**self.env, **(added or {})}
        if terminal:
            env.update({'TERM': 'xterm-256color', 'COLORTERM': 'truecolor', 'TERM_PROGRAM': 'Jacarium'})
        return env

    def folder_of(self, absolute, cwd_mode):
        return self.root if cwd_mode == 'root' else os.path.dirname(absolute)

    def file_target(self, rel):
        if not isinstance(rel, str) or not rel:
            raise OpError('invalid-path', 'No file was named.')
        absolute, _segments, st = self.library.resolve_inside(rel, kind='anyfile')
        return absolute

    def live_runs(self):
        return [r for r in self.runs.values() if not r['ended']]

    def live_terminals(self):
        return [t for t in self.terminals.values() if not t['exited']]

    # --- runs (pipes) -------------------------------------------------------------------------------------------
    def run_view(self, run):
        live = not run['ended']
        return {
            'key': run['key'], 'id': run['id'], 'title': run['title'], 'command': run['command'], 'cwd': run['cwdLabel'], 'interpreter': run['interpreter'],
            'startedAt': run['startedAt'], 'endedAt': run['endedAt'], 'running': live, 'stopping': run['stopping'] and live,
            'exitCode': run['exitCode'], 'signal': run['signal'], 'error': run['error'], 'pid': run['proc'].pid if live else None,
        }

    def _remember(self, run, stream, text):
        chunks = run['chunks']
        limit = self.limits['outputChars']
        if len(text) > limit:
            run['dropped'] += len(text) - limit
            text = text[-limit:]
        if chunks and chunks[-1]['stream'] == stream and len(chunks[-1]['text']) < 8192:
            chunks[-1]['text'] += text
        else:
            chunks.append({'stream': stream, 'text': text})
        run['size'] += len(text)
        while run['size'] > limit and chunks:
            over = run['size'] - limit
            first = chunks[0]
            if len(first['text']) <= over:
                chunks.pop(0)
                run['size'] -= len(first['text'])
                run['dropped'] += len(first['text'])
            else:
                first['text'] = first['text'][over:]
                run['size'] -= over
                run['dropped'] += over

    def _read_stream(self, run, stream, pipe):
        fd = pipe.fileno()
        decoder = codecs.getincrementaldecoder('utf-8')('replace')
        cap = self.limits['maxBatchChars']
        while True:
            try:
                data = os.read(fd, 65536)
            except OSError:
                data = b''
            done = not data
            text = decoder.decode(data, final=done)
            # (what else is there right now goes into the same batch: one event, not one per write)
            while not done and len(text) < cap:
                try:
                    ready, _w, _x = select.select([fd], [], [], 0.02)
                    if not ready:
                        break
                    more = os.read(fd, 65536)
                except (OSError, ValueError):
                    more = b''
                if not more:
                    done = True
                text += decoder.decode(more, final=done)
            if text:
                dropped = 0
                if len(text) > cap:
                    dropped = len(text) - cap
                with self.lock:
                    self._remember(run, stream, text)
                self.event('run', {'type': 'output', 'key': run['key'], 'id': run['id'], 'chunks': [{'stream': stream, 'text': text[-cap:]}], 'dropped': dropped})
            if done:
                return

    def _wait_run(self, run, readers):
        code = run['proc'].wait()
        # (a program that exits while something it started still holds its output open: a moment later the run is over all the same)
        for reader in readers:
            reader.join(0.4)
        for pipe in (run['proc'].stdout, run['proc'].stderr):
            try:
                os.close(pipe.fileno())
            except (OSError, ValueError):
                pass
        with self.lock:
            run['ended'] = True
            run['endedAt'] = int(time.time() * 1000)
            run['exitCode'] = code if code >= 0 else None
            run['signal'] = signal_name(-code) if code < 0 else None
            if run['exitCode'] in (126, 127) and not run['chunks']:
                run['error'] = 'The interpreter could not be started.'
            self._forget_script(run)
            view = self.run_view(run)
        self.event('run', {'type': 'exit', 'key': run['key'], 'id': run['id'], 'run': view})

    def _forget_script(self, holder):
        script = holder.get('script')
        if script:
            holder['script'] = None
            try:
                os.unlink(script)
            except OSError:
                pass

    def _spawn(self, argv, cwd, env, tty=None):
        command = [sys.executable, '-I', '-S', CHILD]
        if tty is not None:
            command += ['--tty', str(tty)]
        command += ['--', *argv]
        if tty is not None:
            return subprocess.Popen(command, cwd=cwd, env=env, stdin=tty, stdout=tty, stderr=tty, pass_fds=[tty], close_fds=True)
        return subprocess.Popen(command, cwd=cwd, env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                start_new_session=True, close_fds=True)

    def start_run(self, spec):
        """spec: { key, title, argv, cwd, env, command, interpreter, script }"""
        with self.lock:
            existing = self.runs.get(spec['key'])
            if existing and not existing['ended']:
                raise OpError('already-running', 'This is already running. Stop it first.')
            if len(self.live_runs()) >= self.limits['maxRuns']:
                raise OpError('too-many', f"{self.limits['maxRuns']} programs are already running for you on this server. Stop one first.")
            self.sequence += 1
            try:
                proc = self._spawn(spec['argv'], spec['cwd'], spec['env'])
            except OSError as error:
                raise OpError('spawn-failed', f'The program could not be started: {error.strerror or error}') from error
            timeout = self.limits['timeoutSeconds']
            run = {
                'key': spec['key'], 'id': f'run-{os.getpid()}-{self.sequence}', 'title': spec['title'], 'command': spec['command'], 'cwdLabel': self.display(spec['cwd']),
                'interpreter': spec['interpreter'], 'startedAt': int(time.time() * 1000), 'endedAt': None, 'exitCode': None, 'signal': None, 'error': None,
                'stopping': False, 'ended': False, 'proc': proc, 'chunks': [], 'size': 0, 'dropped': 0, 'script': spec.get('script'),
                'deadline': time.time() + timeout if timeout else None,
            }
            self.runs.pop(spec['key'], None)
            self.runs[spec['key']] = run
            for key in [k for k, r in self.runs.items() if r['ended']][:max(0, len(self.runs) - self.limits['keptRuns'])]:
                del self.runs[key]
            view = self.run_view(run)
        self.event('run', {'type': 'started', 'key': run['key'], 'id': run['id'], 'run': view})
        readers = [threading.Thread(target=self._read_stream, args=(run, name, pipe), daemon=True) for name, pipe in (('out', proc.stdout), ('err', proc.stderr))]
        for reader in readers:
            reader.start()
        threading.Thread(target=self._wait_run, args=(run, readers), daemon=True).start()
        return view

    def _signal_group(self, proc, signum):
        """Signal the process group of a child this agent started and still holds - nothing else, never pid <= 1."""
        if proc.poll() is not None:
            return False
        pid = proc.pid
        if not isinstance(pid, int) or pid <= 1 or pid in (os.getpid(), os.getppid()):
            return False
        try:
            os.killpg(pid, signum)
            return True
        except OSError:
            try:
                proc.send_signal(signum)
                return True
            except OSError:
                return False

    def _kill_later(self, proc):
        timer = threading.Timer(self.limits['killGraceSeconds'], lambda: self._signal_group(proc, signal.SIGKILL))
        timer.daemon = True
        timer.start()

    def stop_run(self, key, reason=None):
        with self.lock:
            run = self.runs.get(str(key))
            if not run or run['ended']:
                raise OpError('not-running', 'Nothing is running for this file.')
            first = not run['stopping']
            run['stopping'] = True
            if reason:
                run['error'] = reason
            view = self.run_view(run)
        self._signal_group(run['proc'], signal.SIGTERM)
        if first:
            self._kill_later(run['proc'])
        return view

    def run_snapshot(self, run):
        return {**self.run_view(run), 'output': {'chunks': [dict(c) for c in run['chunks']], 'dropped': run['dropped']}}

    # --- terminals (a pty) ----------------------------------------------------------------------------------------
    def terminal_view(self, t):
        live = not t['exited']
        return {'id': t['id'], 'kind': t['kind'], 'key': t['key'], 'title': t['title'], 'cwd': t['cwdLabel'], 'command': t['command'], 'running': live,
                'exitCode': t['exitCode'], 'signal': t['signal'], 'pid': t['proc'].pid if live else None, 'cols': t['cols'], 'rows': t['rows'], 'createdAt': t['createdAt']}

    @staticmethod
    def _clamp(value, low, high, fallback):
        try:
            return min(high, max(low, int(round(float(value)))))
        except (TypeError, ValueError):
            return fallback

    @staticmethod
    def _set_size(fd, cols, rows):
        fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack('HHHH', rows, cols, 0, 0))

    def _read_terminal(self, t):
        fd = t['master']
        decoder = codecs.getincrementaldecoder('utf-8')('replace')
        while True:
            with t['flow']:
                # (held back only for a window that reads: with nobody connected the program is not made to wait)
                while t['unacked'] > self.limits['highWater'] and not t['exited'] and not t['closing'] and self.attached:
                    t['flow'].wait(1.0)
            try:
                data = os.read(fd, 65536)
            except OSError:
                data = b''
            text = decoder.decode(data, final=not data)
            if text:
                with self.lock:
                    t['replay'] = (t['replay'] + text)[-self.limits['replayChars']:]
                    t['unacked'] = t['unacked'] + len(text) if self.attached else 0
                    t['activity'] = time.time()
                self.event('terminal', {'type': 'data', 'id': t['id'], 'data': text})
            if not data:
                break
        code = t['proc'].wait()
        with self.lock:
            t['exited'] = True
            t['exitCode'] = code if code >= 0 else None
            t['signal'] = signal_name(-code) if code < 0 else None
            self._forget_script(t)
            view = self.terminal_view(t)
            closing = t['closing']
        try:
            os.close(fd)
        except OSError:
            pass
        self.event('terminal', {'type': 'exit', 'id': t['id'], 'terminal': view})
        if closing:
            self.remove_terminal(t['id'])

    def remove_terminal(self, terminal_id):
        with self.lock:
            if self.terminals.pop(terminal_id, None) is None:
                return
        self.event('terminal', {'type': 'closed', 'id': terminal_id})

    def open_terminal(self, spec):
        """spec: { kind, key?, title, argv, cwd, env, cols, rows, command, script? }"""
        with self.lock:
            kind = 'run' if spec.get('kind') == 'run' else 'shell'
            key = str(spec['key']) if kind == 'run' and spec.get('key') else None
            if key:
                same = next((t for t in self.terminals.values() if t['key'] == key), None)
                if same and not same['exited']:
                    return {'existing': same['id']}
                if same:
                    self.remove_terminal(same['id'])
            if len(self.live_terminals()) >= self.limits['maxTerminals']:
                raise OpError('too-many', f"There are already {self.limits['maxTerminals']} terminals for you on this server. Close one first.")
            cols = self._clamp(spec.get('cols'), 2, 1000, 80)
            rows = self._clamp(spec.get('rows'), 1, 500, 24)
            master, slave = os.openpty()
            try:
                self._set_size(master, cols, rows)
                proc = self._spawn(spec['argv'], spec['cwd'], spec['env'], tty=slave)
            except OSError as error:
                os.close(master)
                raise OpError('spawn-failed', f'The terminal could not be started: {error.strerror or error}') from error
            finally:
                os.close(slave)
            self.sequence += 1
            timeout = self.limits['timeoutSeconds'] if kind == 'run' else 0
            t = {
                'id': f'term-{os.getpid()}-{self.sequence}', 'kind': kind, 'key': key, 'title': str(spec.get('title') or 'Terminal')[:80], 'cwdLabel': self.display(spec['cwd']),
                'command': spec.get('command') or '', 'proc': proc, 'master': master, 'cols': cols, 'rows': rows, 'createdAt': int(time.time() * 1000),
                'exited': False, 'exitCode': None, 'signal': None, 'replay': '', 'unacked': 0, 'closing': False, 'flow': threading.Condition(),
                'script': spec.get('script'), 'deadline': time.time() + timeout if timeout else None, 'activity': time.time(),
            }
            self.terminals[t['id']] = t
            view = self.terminal_view(t)
        self.event('terminal', {'type': 'created', 'id': t['id'], 'terminal': view})
        threading.Thread(target=self._read_terminal, args=(t,), daemon=True).start()
        return {'terminal': view}

    def terminal(self, terminal_id, live=False):
        t = self.terminals.get(str(terminal_id))
        if not t:
            raise OpError('not-found', 'That terminal is not there any more.')
        if live and t['exited']:
            raise OpError('not-running', 'The terminal has ended.')
        return t

    def close_terminal(self, terminal_id):
        t = self.terminal(terminal_id)
        if t['exited']:
            self.remove_terminal(t['id'])
            return
        first = not t['closing']
        t['closing'] = True
        with t['flow']:
            t['flow'].notify_all()
        self._signal_group(t['proc'], signal.SIGHUP)
        if first:
            self._kill_later(t['proc'])

    # --- the requests -------------------------------------------------------------------------------------------
    def _block_script(self, text, extension):
        if self.block_dir is None or not os.path.isdir(self.block_dir):
            self.block_dir = tempfile.mkdtemp(prefix='jacarium-blocks-')
        self.sequence += 1
        path = os.path.join(self.block_dir, f'block-{self.sequence}-{os.urandom(6).hex()}{extension}')
        fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
        with os.fdopen(fd, 'w', encoding='utf-8', newline='') as handle:
            handle.write(text)
        return path

    def _start(self, args, argv, cwd, env, key, title, label, script=None):
        """A run in the Output tab, or - with `terminal` - on a pty of its own."""
        command = ' '.join(quote(a) for a in [argv[0], *[label if a == (script or args.get('_absolute')) else a for a in argv[1:]]])
        interpreter = args['_interpreter']
        if args.get('terminal'):
            opened = self.open_terminal({'kind': 'run', 'key': key, 'title': title, 'argv': argv, 'cwd': cwd, 'env': self.environment(env, terminal=True),
                                         'cols': args.get('cols'), 'rows': args.get('rows'), 'command': command, 'script': script})
            if 'existing' in opened and script:
                os.unlink(script)
            return {'terminal': opened.get('terminal'), 'existing': opened.get('existing'), 'key': key}
        run = self.start_run({'key': key, 'title': title, 'argv': argv, 'cwd': cwd, 'env': self.environment(env), 'command': command,
                              'interpreter': interpreter.get('label') or interpreter['name'], 'script': script})
        return {'run': run, 'key': key}

    def op_run_start(self, args):
        rel = args.get('path')
        absolute = self.file_target(rel)
        interpreter = self.interpreter(args.get('interpreter'))
        command = interp.command_for(interpreter, absolute)
        cwd = self.folder_of(absolute, args.get('cwd'))
        label = rel if args.get('cwd') == 'root' else os.path.basename(absolute)
        return self._start({**args, '_interpreter': interpreter, '_absolute': absolute}, [command['file'], *command['args']], cwd, command['env'], rel, os.path.basename(absolute), label)

    def op_run_block(self, args):
        text = args.get('text')
        if not isinstance(text, str) or not text.strip():
            raise OpError('invalid-block', 'The code block is empty.')
        if len(text) > self.limits['maxBlockChars']:
            raise OpError('too-large', 'The code block is too large to run.')
        if '\0' in text:
            raise OpError('invalid-block', 'The code block is not text.')
        extension = args.get('ext')
        if not isinstance(extension, str) or not extension.startswith('.') or not extension[1:].isalnum() or len(extension) > 17:
            raise OpError('invalid-block', 'Jacarium does not know how to run this kind of code block.')
        key, title = args.get('key'), args.get('title')
        if not isinstance(key, str) or not key.startswith('block:') or len(key) > 1400 or not isinstance(title, str):
            raise OpError('invalid-block', 'No code block was named.')
        interpreter = self.interpreter(args.get('interpreter'))
        # where it runs: the folder of the Markdown file it is in ("Run files from"), or the top of the folder (a Document)
        cwd = self.folder_of(self.file_target(args['path']), args.get('cwd')) if args.get('path') is not None else self.root
        with self.lock:
            live = self.runs.get(key)
            if live and not live['ended']:
                raise OpError('already-running', 'This code block is already running. Stop it first.')
        script = self._block_script(text, extension)
        try:
            command = interp.command_for(interpreter, script)
            label = f"block-{int(args.get('ordinal') or 0)}{extension}"
            return self._start({**args, '_interpreter': interpreter}, [command['file'], *command['args']], cwd, command['env'], key, title[:300], label, script=script)
        except BaseException:
            try:
                os.unlink(script)
            except OSError:
                pass
            raise

    def op_run_stop(self, args):
        return {'run': self.stop_run(args.get('key'))}

    def op_run_input(self, args):
        run = self.runs.get(str(args.get('key')))
        if not run or run['ended'] or not run['proc'].stdin or run['proc'].stdin.closed:
            raise OpError('not-running', 'The program is not reading input.')
        try:
            if args.get('end'):
                run['proc'].stdin.close()
            else:
                run['proc'].stdin.write(str(args.get('text') or '')[:self.limits['maxInputChars']].encode('utf-8', 'replace'))
                run['proc'].stdin.flush()
        except (OSError, ValueError) as error:
            raise OpError('input-failed', 'The input could not be written.') from error
        return {}

    def op_run_clear(self, args):
        with self.lock:
            run = self.runs.get(str(args.get('key')))
            if run and not run['ended']:
                raise OpError('running', 'The program is still running.')
            self.runs.pop(str(args.get('key')), None)
        return {}

    def op_run_list(self, _args):
        with self.lock:
            return {'runs': [self.run_snapshot(r) for r in self.runs.values()]}

    def op_run_get(self, args):
        with self.lock:
            run = self.runs.get(str(args.get('key')))
            return {'run': self.run_view(run) if run else None}

    def op_term_start(self, args):
        folder = args.get('folder') if isinstance(args.get('folder'), str) else ''
        cwd, _segments, _st = self.library.resolve_inside(folder, kind='folder', allow_root=True)
        shell = next((s for s in (self.env.get('SHELL'), '/bin/bash', '/bin/sh') if isinstance(s, str) and os.path.isabs(s) and os.path.isfile(s)), '/bin/sh')
        return self.open_terminal({'kind': 'shell', 'title': os.path.basename(shell), 'argv': [shell, '-l'], 'cwd': cwd, 'env': self.environment(terminal=True),
                                   'cols': args.get('cols'), 'rows': args.get('rows'), 'command': shell})

    def op_term_send(self, args):
        t = self.terminal(args.get('id'), live=True)
        data = str(args.get('data') or '')[:self.limits['maxWriteChars']].encode('utf-8', 'replace')
        try:
            view = memoryview(data)
            while view:
                view = view[os.write(t['master'], view):]
        except OSError as error:
            raise OpError('write-failed', 'The terminal did not take the input.') from error
        t['activity'] = time.time()
        return {}

    def op_term_resize(self, args):
        t = self.terminal(args.get('id'), live=True)
        cols = self._clamp(args.get('cols'), 2, 1000, t['cols'])
        rows = self._clamp(args.get('rows'), 1, 500, t['rows'])
        if (cols, rows) != (t['cols'], t['rows']):
            try:
                self._set_size(t['master'], cols, rows)
            except OSError as error:
                raise OpError('resize-failed', 'The terminal could not be resized.') from error
            t['cols'], t['rows'] = cols, rows
        return {'cols': cols, 'rows': rows}

    def op_term_ack(self, args):
        t = self.terminals.get(str(args.get('id')))
        if t:
            with t['flow']:
                try:
                    t['unacked'] = max(0, t['unacked'] - max(0, int(args.get('count') or 0)))
                except (TypeError, ValueError):
                    pass
                if t['unacked'] < self.limits['lowWater']:
                    t['flow'].notify_all()
        return {}

    def op_term_end(self, args):
        self.close_terminal(args.get('id'))
        return {}

    def op_term_retitle(self, args):
        t = self.terminal(args.get('id'))
        title = ''.join(' ' if ord(c) < 32 else c for c in str(args.get('title') or '')).strip()[:80]
        if not title:
            raise OpError('invalid-name', 'The name is empty.')
        t['title'] = title
        view = self.terminal_view(t)
        self.event('terminal', {'type': 'renamed', 'id': t['id'], 'terminal': view})
        return {'terminal': view}

    def op_term_all(self, _args):
        with self.lock:
            return {'terminals': [self.terminal_view(t) for t in self.terminals.values()]}

    def op_term_attach(self, args):
        t = self.terminal(args.get('id'))
        with t['flow']:
            t['unacked'] = 0
            t['flow'].notify_all()
        return {'terminal': self.terminal_view(t), 'replay': t['replay']}

    def op_interpreters_set(self, args):
        """From the supervisor only (it forwards no such request of the app): what it found when it looked again."""
        self.interpreters = {i['id']: i for i in args.get('interpreters') or [] if isinstance(i, dict) and isinstance(i.get('id'), str)}
        return {}

    def op_session_clients(self, args):
        """From the supervisor only: is a window of the user connected? (See "how long a session lives".)"""
        attached = args.get('attached') is True
        with self.lock:
            if attached == self.attached:
                return {}
            self.attached = attached
            self.detached_at = None if attached else time.time()
            terminals = list(self.terminals.values())
        for t in terminals:   # nobody reads: nothing is held back for them
            with t['flow']:
                t['unacked'] = 0
                t['flow'].notify_all()
        return {}

    def op_session_status(self, _args):
        with self.lock:
            return {'startedAt': int(self.started_at * 1000), 'runs': len(self.live_runs()), 'terminals': len(self.live_terminals()), 'attached': self.attached}

    # Files: the library's own answers, shaped as the desktop's IPC shapes them (electron/fs-library-ipc.cjs)
    def op_fs_list(self, a):
        return self.library.list(a.get('folder') or '', a.get('cursor'), include_hidden=a.get('includeHidden') is True)

    def op_fs_folders(self, _a):
        return self.library.folders()

    def op_fs_find(self, a):
        return self.library.find(a.get('query'), limit=a.get('limit'))

    def op_fs_exists(self, a):
        return self.library.exists(a.get('paths'))

    def op_fs_count(self, a):
        return {'count': self.library.count([p for p in (a.get('paths') or []) if isinstance(p, str)])}

    def op_fs_read(self, a):
        return {'file': self.library.read(a.get('path'))}

    def op_fs_media(self, a):
        media = self.library.read_media(a.get('path'), kind='image' if a.get('kind') == 'image' else 'media')
        return {'media': {**media, 'bytes': base64.b64encode(media['bytes']).decode('ascii')}}

    def op_fs_media_kind(self, a):
        return self.library.media_kind(a.get('path'))

    def op_fs_version(self, a):
        return self.library.version(a.get('path'))

    def op_fs_write(self, a):
        result = self.library.write(a.get('path'), a.get('content'), expected_version=a.get('expectedVersion') if isinstance(a.get('expectedVersion'), str) else None, force=a.get('force') is True)
        written = result.pop('ok')
        return {'saved': written, **result}

    def op_fs_create_file(self, a):
        return {'file': self.library.create_file(a.get('folder'), a.get('name'), a.get('content') if isinstance(a.get('content'), str) else '')}

    def op_fs_create_folder(self, a):
        return self.library.create_folder(a.get('parent'), a.get('name'))

    def op_fs_rename(self, a):
        return {'moved': self.library.rename(a.get('path'), a.get('name'), new_file=a.get('newFile') is True)}

    def op_fs_move(self, a):
        return {'moved': self.library.move(a.get('path'), a.get('folder'))}

    def op_fs_duplicate(self, a):
        return {'copy': self.library.duplicate(a.get('path'))}

    def op_fs_trash(self, a):
        return self.library.remove(a.get('path'))

    # the trash (the user's own .trash): listed, put back, deleted for good - ids, never paths (fslib.py)
    def op_fs_trash_totals(self, _a):
        return self.library.trash_totals()

    def op_fs_trash_list(self, _a):
        return self.library.trash_list()

    def op_fs_trash_restore(self, a):
        return {'restored': self.library.trash_restore(a.get('id'), to=a.get('to') if isinstance(a.get('to'), str) else None, keep_both=a.get('keepBoth') is True)}

    def op_fs_trash_delete(self, a):
        return self.library.trash_delete(a.get('ids'))

    def op_fs_trash_empty(self, _a):
        return self.library.trash_empty()

    def op_fs_read_all(self, _a):
        return self.library.read_all()

    def op_fs_usage(self, _a):
        """What the user's folder takes and what its file system has left (kept and refreshed: fslib.FolderUsage)."""
        return {'usage': self.usage.get()}

    def op_fs_is_file(self, a):
        self.file_target(a.get('path'))
        return {}

    FS_MESSAGES = {'EACCES': 'Jacarium is not allowed to do that in this folder.', 'EPERM': 'Jacarium is not allowed to do that in this folder.',
                   'ENOENT': 'The file or folder does not exist any more.', 'ENOSPC': 'The Files storage of this server is full. Delete something, or ask the administrator for more room.', 'EDQUOT': 'The Files storage of this server is full. Delete something, or ask the administrator for more room.'}

    def handle(self, message):
        request_id = message.get('id')
        name = 'op_' + str(message.get('op') or '').replace('.', '_')
        handler = getattr(self, name, None) if name.replace('_', '').isalnum() else None
        if name not in ('op_session_status', 'op_session_clients', 'op_interpreters_set'):   # (being asked how it is, is not being used)
            self.last_use = time.time()
        try:
            if not callable(handler):
                raise OpError('unknown-op', 'The runner does not know that request.')
            args = message.get('args')
            result = handler(args if isinstance(args, dict) else {})
            self.send({'id': request_id, 'ok': True, **(result or {})})
        except (OpError, fslib.FsError) as error:
            self.send({'id': request_id, 'ok': False, 'code': error.code, 'message': error.message})
        except OSError as error:
            import errno
            code = errno.errorcode.get(error.errno, 'error')
            self.send({'id': request_id, 'ok': False, 'code': code, 'message': self.FS_MESSAGES.get(code, 'The folder could not be read or written.')})
        except Exception as error:   # noqa: BLE001 - a request never ends the session
            sys.stderr.write(f'[agent] {message.get("op")} failed: {error!r}\n')
            self.send({'id': request_id, 'ok': False, 'code': 'error', 'message': 'That did not work.'})

    # --- the session's life -------------------------------------------------------------------------------------
    def janitor(self):
        while True:
            time.sleep(1.0)
            now = time.time()
            minutes = max(1, round(self.limits['timeoutSeconds'] / 60))
            reason = f"Stopped: it ran longer than this server allows ({minutes} {'minute' if minutes == 1 else 'minutes'})."
            with self.lock:
                late_runs = [r['key'] for r in self.live_runs() if r['deadline'] and now > r['deadline'] and not r['stopping']]
                late_terminals = [t['id'] for t in self.live_terminals() if t['deadline'] and now > t['deadline'] and not t['closing']]
                # a terminal nobody is connected to, silent for too long (counted from when the last window went)
                quiet = self.limits['terminalIdleSeconds']
                forgotten = [] if self.attached or self.detached_at is None else [
                    t['id'] for t in self.live_terminals() if not t['closing'] and t['id'] not in late_terminals and now - max(t['activity'], self.detached_at) > quiet]
                busy = bool(self.live_runs() or self.live_terminals())
            for key in late_runs:
                try:
                    self.stop_run(key, reason=reason)
                except OpError:
                    pass
            for terminal_id in late_terminals:
                t = self.terminals.get(terminal_id)
                if t:
                    self.event('terminal', {'type': 'data', 'id': terminal_id, 'data': f'\r\n{reason}\r\n'})
                    self._signal_group(t['proc'], signal.SIGHUP)
                    self._kill_later(t['proc'])
                    t['deadline'] = None
            for terminal_id in forgotten:
                t = self.terminals.get(terminal_id)
                if t:
                    mins = max(1, round(quiet / 60))
                    note = f"\r\nClosed: nobody was connected and nothing happened here for {mins} {'minute' if mins == 1 else 'minutes'}.\r\n"
                    with self.lock:
                        t['replay'] = (t['replay'] + note)[-self.limits['replayChars']:]
                    self.event('terminal', {'type': 'data', 'id': terminal_id, 'data': note})
                    self._signal_group(t['proc'], signal.SIGHUP)
                    self._kill_later(t['proc'])
            if busy:
                self.last_use = now
            elif now - self.last_use > self.limits['idleSeconds']:
                self.shutdown(0)

    def shutdown(self, code=0):
        """Every process group this session started is killed, its temporary files removed; then the session ends."""
        for holder in [*self.runs.values(), *self.terminals.values()]:
            self._signal_group(holder['proc'], signal.SIGKILL)
            self._forget_script(holder)
        if self.block_dir:
            try:
                os.rmdir(self.block_dir)
            except OSError:
                pass
        os._exit(code)

    def serve(self):
        signal.signal(signal.SIGTERM, lambda *_: self.shutdown(0))
        signal.signal(signal.SIGHUP, signal.SIG_IGN)
        threading.Thread(target=self.janitor, daemon=True).start()
        self.send({'event': 'ready', 'payload': {'pid': os.getpid(), 'uid': os.getuid()}})
        while True:
            try:
                message = wire.receive(self.sock)
            except (EOFError, OSError, wire.WireError):
                self.shutdown(0)
            op = str(message.get('op') or '')
            # (terminal keys keep their order; file reads never wait behind one another's disk)
            if op.startswith('fs.'):
                self.pool.submit(self.handle, message)
            else:
                self.handle(message)


def main():
    fd = int(sys.argv[1])
    config = json.loads(os.environ.pop('JACARIUM_AGENT_CONFIG'))
    child_env = config.get('env') or {}
    os.umask(0o077)
    if sys.platform.startswith('linux'):
        try:
            import ctypes
            ctypes.CDLL(None).prctl(38, 1, 0, 0, 0)   # PR_SET_NO_NEW_PRIVS, for this session and everything below it
        except Exception:   # noqa: BLE001
            pass
    if child_env.get('TMPDIR'):
        tempfile.tempdir = child_env['TMPDIR']
    if config.get('nproc'):
        import resource
        try:
            resource.setrlimit(resource.RLIMIT_NPROC, (int(config['nproc']), int(config['nproc'])))
        except (ValueError, OSError):
            pass
    os.chdir(config['root'])
    sock = socket.socket(fileno=fd)
    sock.setblocking(True)
    Agent(sock, config).serve()


if __name__ == '__main__':
    main()
