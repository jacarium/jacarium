"""
Files, the Run panel and its terminals for the app in a BROWSER, on a self-hosted server - the same Files
sidebar, Run panel and code-block buttons as the desktop app, over HTTP and a websocket instead of the desktop's
IPC (src/transport/serverBridge.js is the other end).

NOTHING RUNS HERE, and no user file is read or written here. Every file operation, every program and every
terminal happens in the RUNNER (backend/runner/supervisor.py): another container, which sees the Files volume
and nothing of this app - while this app's container does not mount the Files volume at all. This module
authenticates the user, decides what the user's own settings and trust say, and passes the request on over the
runner's authenticated unix socket (backend/runner_client.py) with the account's id. When the runner is not
reachable every call answers `runner-unavailable`: there is no fallback, and this module imports nothing that
could start a process.

WHO. Off unless the administrator of the instance sets JACARIUM_FILES_RUN=on in the app container's
environment, and only on a server with accounts (JACARIUM_AUTH_MODE=accounts). Then EVERY signed-in user has
it - each in a folder of their own in the runner, under a uid of their own. A request must come from a browser
session (the session cookie; a linked desktop's device token is refused: a desktop runs its own code locally),
and - like every state-changing request of this backend - carry the X-Requested-With header (extensions.py).

    GET  /api/server-files/status          { enabled, session: { state, runs, terminals, ... }, runner? (admins) }
    POST /api/server-files/call            { channel, args: [...] } -> the desktop bridge's answer for that call:
                                           { ok: true, ... } | { ok: false, code, message }
    POST /api/server-files/media           { path, kind } -> the file's bytes (an image, a PDF, audio) for its viewer
    websocket /ws/server-files (Socket.IO) what the user's programs print, and the keys typed into a terminal

    404 while the feature is off, 401 without a session, 403 for a device token or a missing header.

The websocket's handshake must carry the same session cookie and come from this origin (Flask-SocketIO refuses
any other Origin on a proxied server, and connect() checks it again); a socket belongs to one account and only
ever receives that account's events. When an account's last socket has been gone for
JACARIUM_RUN_DISCONNECT_GRACE seconds (30), everything it started in the runner is stopped.

TRUST, kept per account in the app's data (server_files_logic.UserStore), enforced here and not only in the page:
  - the folder: nothing in it runs and no terminal opens until the user answered the folder's question once
    (`trust-required` -> the page asks -> the call again with trustFolder);
  - a document's code block: runs only with the user's answer to its question (consent 'once' / 'always') or
    when its hash is one the user allowed with "Always for this document"; a document shared with the user is
    asked about every time and cannot be allowed for good.
"""
import os
import threading
import time
from urllib.parse import quote, urlsplit

from flask import Blueprint, Response, jsonify, request
from flask_socketio import disconnect, emit, join_room

import server_files_logic as logic
from extensions import ACCOUNTS, origin_is_own, socketio
from runner_client import RunnerClient
import central_ticket
from sync_store import SyncStore
from user_context import bind_socket_user, current_user, is_admin, server_home, socket_user, user_home_for

server_files_api = Blueprint('server_files_api', __name__)
NAMESPACE = '/ws/server-files'
DEPLOY_HINT = ('The runner is a second container (deploy/jacarium-runner.container): start it on the server, with the same socket volume as the app '
               '- deploy-to-host.sh --files-run on does both. '
               'docs/SELF_HOSTING.md, "Files and running code", has the steps.')


def enabled():
    """The administrator's switch (the app container's environment), and only with accounts."""
    return ACCOUNTS and (os.environ.get('JACARIUM_FILES_RUN') or '').strip().lower() in ('on', '1', 'true', 'yes')


def _socket_path():
    return os.environ.get('JACARIUM_RUNNER_SOCKET') or '/run/jacarium-runner/runner.sock'


def _grace():
    try:
        return max(0.0, float(os.environ.get('JACARIUM_RUN_DISCONNECT_GRACE', '30')))
    except ValueError:
        return 30.0


# --- the runner ---------------------------------------------------------------------------------------------------
_client = None
_client_lock = threading.Lock()
_detected = {'at': 0.0, 'list': []}


def _room(user_id):
    return f'user:{user_id}'


def _on_runner_event(user_id, name, payload):
    if not isinstance(user_id, str) or not isinstance(payload, dict):
        return
    if name == 'run':
        socketio.emit('run:event', payload, room=_room(user_id), namespace=NAMESPACE)
    elif name == 'terminal':
        socketio.emit('terminal:event', payload, room=_room(user_id), namespace=NAMESPACE)
    elif name == 'session':
        socketio.emit('session:changed', {'state': payload.get('state')}, room=_room(user_id), namespace=NAMESPACE)


def _on_runner_lost():
    _detected['at'] = 0.0
    socketio.emit('session:changed', {'state': 'unavailable'}, namespace=NAMESPACE)


def client():
    global _client
    with _client_lock:
        if _client is None or _client.socket_path != _socket_path():
            _client = RunnerClient(_socket_path(), on_event=_on_runner_event, on_disconnect=_on_runner_lost)
        return _client


def runner_problem():
    """None when the runner can be used, else why not (shown to the user; nothing is run elsewhere)."""
    runner = client()
    if not runner.reachable():
        return f'The runner of this server is not reachable ({runner.reason}).'
    if (runner.info or {}).get('isolation') != 'uid' and os.environ.get('JACARIUM_RUNNER_ALLOW_SHARED') != '1':
        return ('The runner does not separate users (JACARIUM_RUNNER_ISOLATION=shared): this app does not use it. '
                'Run it with per-user uids, or - on a server with ONE user - set JACARIUM_RUNNER_ALLOW_SHARED=1 for the app.')
    return None


def _unavailable(problem):
    return {'ok': False, 'code': 'runner-unavailable', 'message': f'{problem} Files and running code are not available; nothing is run in the app itself.'}


def _runner(op, user, args=None, timeout=None):
    problem = runner_problem()
    if problem:
        return _unavailable(problem)
    return client().call(op, user['id'], args or {}, timeout=timeout)


def detected(rescan=False):
    """The interpreters the RUNNER found in its own image (name, version, path there): asked over the channel and kept
    for five minutes. This app looks for none itself - what its own container has is never listed and never run."""
    now = time.time()
    if rescan or now - _detected['at'] > 300 or not _detected['list']:
        answer = client().call('interpreters', None, {'rescan': bool(rescan)}, timeout=60)
        if answer.get('ok'):
            _detected['list'] = [i for i in answer.get('interpreters') or [] if isinstance(i, dict) and isinstance(i.get('id'), str)]
            _detected['at'] = now
    return _detected['list']


def retire_user(user_id):
    """An account was deleted: its session is stopped and its folder set aside in the runner (never deleted)."""
    if not enabled():
        return
    try:
        answer = client().call('user.retire', user_id, {}, timeout=15)
        if not answer.get('ok'):
            print(f'[Server Files] the folder of the deleted account {user_id} was not set aside: {answer.get("message") or answer.get("code")}')
    except Exception as error:   # noqa: BLE001 - deleting an account never fails on this
        print(f'[Server Files] retire failed: {error!r}')


def signed_out(user_id, *, everywhere=False, why='signed out'):
    """A web session of the account ended (sign-out, a session ended from the list, a password reset, the account
    disabled): the account's programs and terminals in the runner are stopped - the Stop button's stop, every
    process of that account's uid and nobody else's - when

      - NO web session of the account is left (signing out of one browser while still signed in on another ends
        nothing: the work is the account's, and the other browser is looking at it), or
      - `everywhere`: "Sign out everywhere else" and a disabled account always end it. Somebody who signs every
        other browser out does it because one of them is not trusted any more - what it started must not run on.

    Closing a tab is not signing out (see "how long a session lives" in backend/runner/agent.py). Returns whether
    a stop was asked for. Never raises: signing out does not fail on the runner."""
    if not enabled() or not user_id:
        return False
    try:
        import accounts as _accounts
        if not everywhere and _accounts.list_sessions(user_id):
            return False
        with _sockets_lock:
            timer = _stop_timers.pop(user_id, None)
        if timer:
            timer.cancel()
        answer = client().call('session.stop', user_id, {}, timeout=15)
        if answer.get('ok'):
            print(f'[Server Files] account {user_id} {why}: its programs and terminals were stopped')
        elif answer.get('code') != 'runner-unavailable':
            print(f'[Server Files] account {user_id} {why}, but its session was not stopped: {answer.get("message") or answer.get("code")}')
        return bool(answer.get('ok'))
    except Exception as error:   # noqa: BLE001
        print(f'[Server Files] stop after {why} failed: {error!r}')
        return False


# --- who ------------------------------------------------------------------------------------------------------------
def _access():
    """(user, None) for a signed-in browser session while the feature is on, else (None, refusal)."""
    if not enabled():
        return None, (jsonify({'error': 'Files and running code are not enabled on this server', 'code': 'disabled'}), 404)
    user = current_user()
    if not user:
        return None, (jsonify({'error': 'Sign in first'}), 401)
    import auth as _auth
    if _auth.bearer_token():
        return None, (jsonify({'error': 'Files and running code on the server are used from a browser session, not with a device token', 'code': 'browser-only'}), 403)
    return user, None


def store_of(user):
    return logic.UserStore(user_home_for(user['id']))


# --- sockets ----------------------------------------------------------------------------------------------------------
_sockets = {}          # user id -> { sid: {'cookie', 'checked'} }
_sockets_lock = threading.Lock()
_stop_timers = {}      # user id -> Timer


def _stop_if_gone(user_id):
    """No window of the account is connected any more (for the grace time): the runner is TOLD - nothing is stopped.
    What is running goes on within the runner's own limits (backend/runner/agent.py, "how long a session lives"):
    a program its run limit, a terminal until it was silent for too long, an empty session a few minutes."""
    with _sockets_lock:
        _stop_timers.pop(user_id, None)
        if _sockets.get(user_id):
            return
    try:
        client().call('session.detach', user_id, {}, timeout=15)
        print(f'[Server Files] no window of account {user_id} is connected: what it runs goes on, within the runner\'s limits')
    except Exception as error:   # noqa: BLE001
        print(f'[Server Files] telling the runner about the disconnect failed: {error!r}')


def _attached(user_id):
    try:
        client().call('session.attach', user_id, {}, timeout=10)
    except Exception as error:   # noqa: BLE001
        print(f'[Server Files] telling the runner about the connection failed: {error!r}')


def _arm_stop(user_id):
    """(Re)start the countdown that stops the account's session when no window of it is connected."""
    with _sockets_lock:
        old = _stop_timers.pop(user_id, None)
        if old:
            old.cancel()
        if _sockets.get(user_id):
            return
        timer = threading.Timer(_grace(), _stop_if_gone, args=(user_id,))
        timer.daemon = True
        _stop_timers[user_id] = timer
        timer.start()


def _same_origin():
    origin = request.headers.get('Origin')
    if not origin:
        return True   # (not a browser page: the session cookie is SameSite=Strict and still required)
    hosts = {h.strip().lower() for h in (request.host, request.headers.get('X-Forwarded-Host', '')) if h and h.strip()}
    # (...or a name this server was deployed under: a second proxy in front may not pass the browser's Host on)
    return (urlsplit(origin).netloc or '').lower() in hosts or origin_is_own(origin)


@socketio.on('connect', namespace=NAMESPACE)
def _socket_connect(_auth_payload=None):
    if not enabled():
        return False
    import auth as _auth
    if _auth.bearer_token() or not _same_origin():
        print('[Server Files] rejected a websocket: not a same-origin browser session')
        return False
    cookie = _auth.session_cookie_value()
    import accounts as _accounts
    user = _accounts.validate_session(cookie)
    if not user or user.get('mustChangePassword'):
        print('[Server Files] rejected a websocket: not signed in')
        return False
    bind_socket_user(request.sid, user)
    with _sockets_lock:
        first = not _sockets.get(user['id'])
        _sockets.setdefault(user['id'], {})[request.sid] = {'cookie': cookie, 'checked': time.time()}
        timer = _stop_timers.pop(user['id'], None)
    if timer:
        timer.cancel()
    if first:   # a window is back: the runner holds the terminals' output back for it again (not waited for)
        threading.Thread(target=_attached, args=(user['id'],), daemon=True).start()
    join_room(_room(user['id']))
    emit('ready', {'ok': True})
    return None


@socketio.on('disconnect', namespace=NAMESPACE)
def _socket_disconnect(*_args):
    user = socket_user(request.sid)
    bind_socket_user(request.sid, None)
    if not user:
        return
    with _sockets_lock:
        mine = _sockets.get(user['id'], {})
        mine.pop(request.sid, None)
        if not mine:
            _sockets.pop(user['id'], None)
    _arm_stop(user['id'])


def _socket_account():
    """The account of this socket while its session is still good (checked again once a minute), else None."""
    user = socket_user(request.sid)
    if not user or not enabled():
        return None
    with _sockets_lock:
        entry = _sockets.get(user['id'], {}).get(request.sid)
    if not entry:
        return None
    if time.time() - entry['checked'] > 60:
        import accounts as _accounts
        fresh = _accounts.validate_session(entry['cookie'])
        if not fresh or fresh['id'] != user['id']:
            disconnect()
            return None
        entry['checked'] = time.time()
    return user


@socketio.on('terminal:send', namespace=NAMESPACE)
def _socket_terminal_send(data):
    user = _socket_account()
    if user and isinstance(data, dict) and isinstance(data.get('id'), str) and isinstance(data.get('data'), str):
        client().call('term.send', user['id'], {'id': data['id'], 'data': data['data']}, timeout=10)


@socketio.on('terminal:ack', namespace=NAMESPACE)
def _socket_terminal_ack(data):
    user = _socket_account()
    if user and isinstance(data, dict) and isinstance(data.get('id'), str):
        client().call('term.ack', user['id'], {'id': data['id'], 'count': data.get('count')}, timeout=10)


# --- the calls --------------------------------------------------------------------------------------------------------
class Refusal(Exception):
    def __init__(self, code, message, **extra):
        super().__init__(message)
        self.answer = {'ok': False, 'code': code, 'message': message, **extra}


def refuse(code, message, **extra):
    raise Refusal(code, message, **extra)


def _through(answer):
    """A runner answer as the call's answer; a refusal of the runner is the call's refusal."""
    if not answer.get('ok'):
        raise Refusal(answer.get('code') or 'error', answer.get('message') or 'That did not work.')
    return {k: v for k, v in answer.items() if k != 'ok'}


def _rel(value):
    if not isinstance(value, str) or not value:
        refuse('invalid-path', 'No file was named.')
    return value


def _arg(args, index, default=None):
    return args[index] if len(args) > index else default


def _public_interpreter(i):
    return {'id': i['id'], 'name': i.get('name') or '', 'label': i.get('label') or i.get('name') or '', 'path': i.get('path') or '',
            'version': i.get('version') or '', 'source': 'server', 'languages': i.get('languages') or [], 'kind': i.get('kind') or ''}


def fs_state(user, settings=None):
    settings = settings or store_of(user).load()
    limits = {'maxFileBytes': 16 * 1024 * 1024, 'maxImageBytes': 16 * 1024 * 1024, 'maxPdfBytes': 32 * 1024 * 1024, 'maxAudioBytes': 32 * 1024 * 1024}
    return {'root': 'Your folder on this server', 'name': 'Files', 'visible': settings['visible'], 'watch': False, 'missing': False,
            'extensions': ['.md', '.markdown'], 'remote': True, **limits}


def run_state(user, settings=None):
    settings = settings or store_of(user).load()
    found = detected()
    info = client().info or {}
    return {
        'languages': [{'id': l['id'], 'label': l['label'], 'extensions': l['extensions']} for l in logic.LANGUAGES],
        'detected': [_public_interpreter(i) for i in found], 'user': [],
        'defaults': settings['defaults'], 'cwd': settings['cwd'], 'runIn': settings['runIn'], 'terminalCwd': settings['terminalCwd'],
        'blockLanguages': logic.runnable_infos(found, settings['defaults']), 'blockCwd': 'auto', 'blockFolder': None, 'blockFolderNow': '~',
        'scanning': False, 'scannedAt': int(_detected['at'] * 1000), 'envSource': None, 'folder': '~', 'trusted': settings['folderTrusted'],
        # a default that names an interpreter the runner does not have (any more): shown as missing, never replaced by another program
        'missing': [{'language': language, 'id': value, 'path': value[len('detected:'):] if value.startswith('detected:') else value}
                    for language, value in settings['defaults'].items() if not any(i['id'] == value for i in found)],
        'runnable': logic.runnable_extensions(found), 'limits': {'outputChars': (info.get('limits') or {}).get('outputChars'),
                                                               'timeoutSeconds': (info.get('limits') or {}).get('timeoutSeconds')},
        'remote': True,
    }


def _resolution(rel, settings):
    result = logic.pick(rel, detected(), settings['choices'], settings['defaults'])
    label = lambda i: i.get('label') or i.get('name') or ''   # noqa: E731
    chosen = result['interpreter']
    return {
        'path': rel, 'language': result['language'], 'languageLabel': logic.language_label(result['language']), 'runnable': bool(chosen),
        'interpreter': {'id': chosen['id'], 'label': label(chosen), 'name': chosen.get('name') or '', 'user': False} if chosen else None,
        'reason': result['reason'], 'folder': result.get('folder'), 'missing': logic.missing_choice(rel, detected(), settings['choices']),
        'candidates': [{'id': c['id'], 'label': label(c), 'user': False, 'path': c.get('path') or ''} for c in result['candidates']],
    }


def _require_folder_trust(user, settings, options, purpose):
    """The folder's question, once per account: answered in the page, remembered here."""
    if settings['folderTrusted']:
        return
    if isinstance(options, dict) and options.get('trustFolder') is True:
        store_of(user).update(lambda s: s.__setitem__('folderTrusted', True))
        settings['folderTrusted'] = True
        socketio.emit('run:state-changed', run_state(user), room=_room(user['id']), namespace=NAMESPACE)
        return
    refuse('trust-required', 'Nothing was run.' if purpose != 'terminal' else 'No terminal was opened.', purpose=purpose, folder='~')


def _block(request_, settings):
    """What the page says a block is: where it is from, which one, its language. Nothing is run here."""
    r = request_ if isinstance(request_, dict) else {}
    source = r.get('source') if isinstance(r.get('source'), dict) else {}
    ordinal = r.get('ordinal')
    if not isinstance(ordinal, int) or isinstance(ordinal, bool) or not 1 <= ordinal <= 1000000:
        refuse('invalid-block', 'No code block was named.')
    target = logic.block_target(r.get('info') if isinstance(r.get('info'), str) else '')
    if not target:
        refuse('not-runnable', 'Jacarium does not know how to run this kind of code block.')
    if source.get('kind') == 'file':
        rel = _rel(source.get('path'))
        folder = rel.rsplit('/', 1)[0] if '/' in rel else ''
        return {'target': target, 'ordinal': ordinal, 'key': f'block:fs:{rel}#{ordinal}', 'trust': f'fs:{rel}', 'name': rel.rsplit('/', 1)[-1],
                'path': rel, 'folder': folder, 'purpose': 'run'}
    if source.get('kind') == 'document':
        doc = str(source.get('id')) if isinstance(source.get('id'), (str, int)) and not isinstance(source.get('id'), bool) else ''
        if not logic.DOCUMENT_ID.match(doc):
            refuse('invalid-block', 'No document was named.')
        title = ''.join(' ' if ord(c) < 32 or ord(c) == 127 else c for c in str(source.get('title') or '')).strip()[:160] or 'Document'
        # the document's lasting id (its synchronisation key): what the SERVER knows the document by. Without
        # it the server cannot tell whose the document is, and asks every time.
        stable = source.get('stableId') if isinstance(source.get('stableId'), str) and logic.DOCUMENT_ID.match(source.get('stableId')) else None
        return {'target': target, 'ordinal': ordinal, 'key': f'block:doc:{doc}#{ordinal}', 'trust': f'doc:{stable or doc}', 'name': title,
                'path': None, 'folder': None, 'purpose': 'block', 'document': stable}
    return refuse('invalid-block', 'No document was named.')


_shares = {'path': None, 'stamp': None, 'records': {}}
_shares_lock = threading.Lock()


def _shares_records():
    """The central server's record of owners, read again when its file changed."""
    path = os.environ.get('JACARIUM_CENTRAL_SHARES') or os.path.join(server_home(), 'central', 'data', 'share-permissions.json')
    try:
        st = os.stat(path)
        stamp = (st.st_mtime_ns, st.st_size, st.st_ino)
    except OSError:
        stamp = None
    with _shares_lock:
        if _shares['path'] != path or _shares['stamp'] != stamp:
            _shares.update(path=path, stamp=stamp, records=logic.read_shares(path) if stamp else {})
        return _shares['records']


def _standing(user, block):
    """Whose the block's document is, as the SERVER knows it (logic.document_standing). A file of the user's own
    folder is the user's; a document is looked up in the account's synchronised data and the central server's
    record of owners."""
    if block['path'] is not None:
        return {'foreign': None, 'content': None, 'file': True}
    record = None
    path = os.path.join(user_home_for(user['id']), 'sync.sqlite')
    if block.get('document') and os.path.isfile(path):   # (looked at, never created here)
        store = None
        try:
            store = SyncStore(path)
            record = store.get('documents', block['document'])
        except Exception:   # noqa: BLE001 - no synchronised data (yet): the document is unknown to the server
            record = None
        finally:
            if store is not None:
                store.close()
    return logic.document_standing(record, _shares_records(), central_ticket.machine_id_for(user))


def _pick_block(block, settings):
    return logic.pick_for_block(block['target'], detected(), settings['choices'], settings['defaults'], block['folder'])


def _size(options):
    o = options if isinstance(options, dict) else {}
    return {'cols': o.get('cols'), 'rows': o.get('rows')}


def _call(user, channel, args):
    store = store_of(user)
    uid = user['id']
    run = lambda op, a=None, timeout=None: _through(_runner(op, user, a, timeout))   # noqa: E731

    # --- the session (the Run panel's indicator) ---
    if channel == 'session.status':
        return {'session': session_view(user)}
    if channel in ('session.start', 'session.stop', 'session.restart'):
        _through(_runner(channel, user, {}, timeout=20))
        return {'session': session_view(user)}

    # --- Files ---
    if channel == 'fs.state':
        return {'state': fs_state(user)}   # (the runner is not asked: the folder is made by the first look into it)
    if channel in ('fs.open', 'fs.close'):
        settings = store.update(lambda s: s.__setitem__('visible', channel == 'fs.open'))
        return {'state': fs_state(user, settings)}
    if channel == 'fs.setWatch':
        return {'state': fs_state(user)}
    if channel in ('fs.chooseFolder', 'fs.reveal'):
        refuse('unavailable', 'On a server your Files folder is the one the server gives you: there is nothing to choose or to show in a file manager.')
    if channel == 'fs.list':
        # (the third argument: { includeHidden } - the Files menu's "Show hidden files"; anything but true is the default)
        options = _arg(args, 2)
        return run('fs.list', {'folder': _arg(args, 0, ''), 'cursor': _arg(args, 1), 'includeHidden': isinstance(options, dict) and options.get('includeHidden') is True})
    if channel == 'fs.folders':
        return run('fs.folders')
    # the editor's "Link to file" picker and its links' found / not found (src/utils/fileLinks.js): the runner
    # checks every path against the user's folder like any other (fslib.resolve_inside)
    if channel == 'fs.find':
        options = _arg(args, 1) if isinstance(_arg(args, 1), dict) else {}
        query = _arg(args, 0, '')
        limit = options.get('limit')
        return run('fs.find', {'query': query if isinstance(query, str) else '', 'limit': limit if isinstance(limit, int) and not isinstance(limit, bool) else 8})
    if channel == 'fs.exists':
        paths = _arg(args, 0)
        return run('fs.exists', {'paths': [p for p in paths if isinstance(p, str)][:2000] if isinstance(paths, list) else []})
    if channel == 'fs.count':
        return run('fs.count', {'paths': _arg(args, 0, [])})
    if channel == 'fs.read':
        return run('fs.read', {'path': _arg(args, 0)})
    if channel == 'fs.mediaKind':
        return run('fs.media_kind', {'path': _arg(args, 0)})
    if channel == 'fs.version':
        return run('fs.version', {'path': _arg(args, 0)})
    if channel == 'fs.write':
        options = _arg(args, 2) if isinstance(_arg(args, 2), dict) else {}
        content = _arg(args, 1)
        if not isinstance(content, str):
            refuse('invalid-content', 'The text is missing.')
        return run('fs.write', {'path': _arg(args, 0), 'content': content, 'expectedVersion': options.get('expectedVersion'), 'force': options.get('force') is True})
    if channel == 'fs.createFile':
        return run('fs.create_file', {'folder': _arg(args, 0), 'name': _arg(args, 1), 'content': _arg(args, 2)})
    if channel == 'fs.createFolder':
        return run('fs.create_folder', {'parent': _arg(args, 0), 'name': _arg(args, 1)})
    if channel == 'fs.rename':
        options = _arg(args, 2) if isinstance(_arg(args, 2), dict) else {}
        return run('fs.rename', {'path': _arg(args, 0), 'name': _arg(args, 1), 'newFile': options.get('newFile') is True})
    if channel == 'fs.move':
        return run('fs.move', {'path': _arg(args, 0), 'folder': _arg(args, 1)})
    if channel == 'fs.duplicate':
        return run('fs.duplicate', {'path': _arg(args, 0)})
    if channel == 'fs.trash':
        return run('fs.trash', {'path': _arg(args, 0)})
    # the trash of the user's folder: its items are named by an id the runner gave, never by a path
    if channel == 'fs.trashTotals':
        return run('fs.trash_totals')
    if channel == 'fs.trashList':
        return run('fs.trash_list')
    if channel == 'fs.trashRestore':
        options = _arg(args, 1) if isinstance(_arg(args, 1), dict) else {}
        return run('fs.trash_restore', {'id': _arg(args, 0), 'to': options.get('to') if isinstance(options.get('to'), str) else None, 'keepBoth': options.get('keepBoth') is True})
    if channel == 'fs.trashDelete':
        ids = _arg(args, 0)
        return run('fs.trash_delete', {'ids': [i for i in ids if isinstance(i, str)][:10000] if isinstance(ids, list) else []}, timeout=120)
    if channel == 'fs.trashEmpty':
        return run('fs.trash_empty', timeout=120)
    if channel == 'fs.readAll':
        return run('fs.read_all', timeout=120)
    if channel == 'fs.usage':
        # (the user's own folder and the room left on the Files storage; the runner keeps the answer: fslib.FolderUsage)
        return run('fs.usage', timeout=120)

    # --- the Run panel ---
    settings = store.load()
    if channel != 'terminal.all' and (channel.startswith('run.') or channel.startswith('terminal.')):
        problem = runner_problem()   # (first: without a runner there are no interpreters to decide anything with)
        if problem:
            raise Refusal(**{k: v for k, v in _unavailable(problem).items() if k != 'ok'})
    if channel in ('run.status', 'run.rescan'):
        if channel == 'run.rescan':
            detected(rescan=True)
        return {'state': run_state(user, settings)}
    if channel == 'run.saveSettings':
        partial = _arg(args, 0) if isinstance(_arg(args, 0), dict) else {}
        known = {i['id'] for i in detected()}

        def change(s):
            if partial.get('cwd') in logic.CWD_MODES:
                s['cwd'] = partial['cwd']
            if partial.get('runIn') in logic.RUN_IN:
                s['runIn'] = partial['runIn']
            if partial.get('terminalCwd') in logic.TERMINAL_CWD:
                s['terminalCwd'] = partial['terminalCwd']
            if isinstance(partial.get('defaults'), dict):
                for language, value in partial['defaults'].items():
                    if value in (None, ''):
                        s['defaults'].pop(language, None)
                    elif isinstance(value, str) and value in known and any(l['id'] == language for l in logic.LANGUAGES):
                        s['defaults'][language] = value
        state = run_state(user, store.update(change))
        socketio.emit('run:state-changed', state, room=_room(uid), namespace=NAMESPACE)
        return {'state': state}
    if channel in ('run.chooseBinary', 'run.saveInterpreter', 'run.deleteInterpreter', 'run.chooseBlockFolder'):
        refuse('unavailable', 'A server runs code with the interpreters of its runner only: none can be added, and code blocks run in your folder.')
    if channel == 'run.resolve':
        return {'resolution': _resolution(_rel(_arg(args, 0)), settings)}
    if channel == 'run.choose':
        rel, chosen, scope, folder = _rel(_arg(args, 0)), _arg(args, 1), _arg(args, 2, 'file'), _arg(args, 3)
        result = logic.pick(rel, detected(), settings['choices'], settings['defaults'])
        if chosen is not None and not any(c['id'] == chosen for c in result['candidates']):
            refuse('unknown-interpreter', 'That interpreter is not available for this file.')
        above = logic.folders_above(rel)
        target = folder if isinstance(folder, str) else above[0]
        if scope == 'folder' and target not in above:
            refuse('invalid-path', 'That folder is not above the file.')

        def change(s):
            files, folders = s['choices']['files'], s['choices']['folders']
            if scope == 'folder':
                by_language = dict(folders.get(target) or {})
                if chosen is None:
                    by_language.pop(result['language'], None)
                else:
                    by_language[result['language']] = chosen
                if by_language:
                    folders[target] = by_language
                else:
                    folders.pop(target, None)
                files.pop(rel, None)
            elif chosen is None:
                files.pop(rel, None)
            else:
                files[rel] = chosen
            for old in list(files)[:max(0, len(files) - logic.MAX_CHOICES)]:
                del files[old]
        settings = store.update(change)
        socketio.emit('run:state-changed', run_state(user, settings), room=_room(uid), namespace=NAMESPACE)
        return {'resolution': _resolution(rel, settings)}
    if channel == 'run.start':
        rel, options = _rel(_arg(args, 0)), _arg(args, 1)
        run('fs.is_file', {'path': rel})
        result = logic.pick(rel, detected(), settings['choices'], settings['defaults'])
        if not result['interpreter']:
            refuse('no-interpreter', f"No {logic.language_label(result['language'])} interpreter is in this server's runner." if result['language']
                   else 'Jacarium does not know how to run this kind of file.')
        _require_folder_trust(user, settings, options, 'run')
        answer = run('run.start', {'path': rel, 'interpreter': result['interpreter']['id'], 'cwd': settings['cwd'],
                                   'terminal': settings['runIn'] == 'terminal', **_size(options)})
        if answer.get('existing'):
            return {'terminal': None, 'existing': answer['existing']}
        return {'terminal': answer['terminal']} if answer.get('terminal') else {'run': answer.get('run')}
    if channel == 'run.resolveBlock':
        block = _block(_arg(args, 0), settings)
        chosen = _pick_block(block, settings)['interpreter']
        return {'block': {
            'key': block['key'], 'language': block['target']['info'], 'languageLabel': logic.language_label(block['target']['language']), 'runnable': bool(chosen),
            'interpreter': {'id': chosen['id'], 'label': chosen.get('label') or chosen.get('name'), 'path': chosen.get('path') or ''} if chosen else None,
            'cwd': f"~/{block['folder']}" if block['folder'] and settings['cwd'] != 'root' else '~',
            'folderTrusted': settings['folderTrusted'], 'runIn': settings['runIn'],
        }}
    if channel == 'run.blockTrust':
        block_source = _block({'source': _arg(args, 0), 'ordinal': 1, 'info': 'sh'}, settings)
        # whose the document is, said by the server: the page asks accordingly (and is refused if it does not)
        foreign = _standing(user, block_source)['foreign']
        return {'record': {'hashes': [] if foreign else settings['blockTrust'].get(block_source['trust'], [])}, 'foreign': foreign}
    if channel == 'run.startBlock':
        request_, options = _arg(args, 0), _arg(args, 1) if isinstance(_arg(args, 1), dict) else {}
        text = request_.get('text') if isinstance(request_, dict) else None
        if not isinstance(text, str) or not text.strip():
            refuse('invalid-block', 'The code block is empty.')
        if len(text) > 1024 * 1024:
            refuse('too-large', 'The code block is too large to run.')
        if '\0' in text:
            refuse('invalid-block', 'The code block is not text.')
        block = _block(request_, settings)
        chosen = _pick_block(block, settings)['interpreter']
        if not chosen:
            refuse('no-interpreter', f"No interpreter for {block['target']['info']} code blocks is in this server's runner.")
        # the document's question: answered now, or answered "Always" for exactly this block before
        digest = logic.block_hash(block['target']['info'], text)
        # Whose the document is: the SERVER's answer (its own records). The page can only add to it (a document
        # last edited by someone else, which only the page sees) - "not foreign" from the page counts for nothing.
        standing = _standing(user, block)
        foreign = bool(standing['foreign']) or options.get('foreign') is True
        consent = options.get('consent') if options.get('consent') in ('once', 'always') else None
        # an earlier "Always" covers this exact code, in this document: a file of the user's folder, or a document
        # of the user's own whose copy on the server has the code in it
        allowed = (not foreign and digest in settings['blockTrust'].get(block['trust'], [])
                   and (standing.get('file') or logic.block_in_document(text, standing['content'])))
        if not allowed and not consent:
            refuse('block-consent-required', 'This code block has not been allowed to run.', foreign=standing['foreign'])
        _require_folder_trust(user, settings, options, block['purpose'])
        if consent == 'always' and not foreign:
            hashes = options.get('hashes') if isinstance(options.get('hashes'), list) else []
            store.remember_blocks(block['trust'], [*hashes[:logic.MAX_TRUST_HASHES], digest])
        answer = run('run.block', {'text': text, 'ext': block['target']['ext'], 'key': block['key'], 'ordinal': block['ordinal'],
                                   'title': f"{block['name']} › block {block['ordinal']} ({block['target']['info']})", 'interpreter': chosen['id'],
                                   'path': block['path'], 'cwd': settings['cwd'], 'terminal': settings['runIn'] == 'terminal', **_size(options)})
        if answer.get('existing'):
            return {'terminal': None, 'existing': answer['existing'], 'key': block['key']}
        return {'terminal': answer['terminal'], 'key': block['key']} if answer.get('terminal') else {'run': answer.get('run'), 'key': block['key']}
    if channel == 'run.stop':
        return {'run': run('run.stop', {'key': _rel(_arg(args, 0))}).get('run')}
    if channel == 'run.input':
        run('run.input', {'key': _rel(_arg(args, 0)), 'text': _arg(args, 1) if isinstance(_arg(args, 1), str) else ''})
        return {}
    if channel == 'run.endInput':
        run('run.input', {'key': _rel(_arg(args, 0)), 'end': True})
        return {}
    if channel == 'run.clear':
        run('run.clear', {'key': _rel(_arg(args, 0))})
        return {}
    if channel == 'run.runs':
        status = _runner('session.status', user)
        if status.get('ok') and (status.get('session') or {}).get('state') != 'running':
            return {'runs': []}   # (asking what runs never starts a session)
        return {'runs': run('run.list').get('runs', [])}
    if channel == 'run.forgetTrust':
        def forget(s):
            s['folderTrusted'] = False
            s['blockTrust'] = {}
        state = run_state(user, store.update(forget))
        socketio.emit('run:state-changed', state, room=_room(uid), namespace=NAMESPACE)
        return {'state': state}

    # --- terminals ---
    if channel == 'terminal.start':
        r = _arg(args, 0) if isinstance(_arg(args, 0), dict) else {}
        _require_folder_trust(user, settings, r, 'terminal')
        return {'terminal': run('term.start', {'folder': r.get('folder') if isinstance(r.get('folder'), str) else '', **_size(r)}).get('terminal')}
    if channel == 'terminal.all':
        problem = runner_problem()
        if problem:
            return {'terminals': [], 'available': False, 'reason': _unavailable(problem)['message']}
        status = _runner('session.status', user)
        if not status.get('ok') or (status.get('session') or {}).get('state') != 'running':
            return {'terminals': [], 'available': True, 'reason': ''}
        return {'terminals': run('term.all').get('terminals', []), 'available': True, 'reason': ''}
    if channel in ('terminal.send', 'terminal.resize', 'terminal.ack', 'terminal.end', 'terminal.retitle', 'terminal.attach'):
        terminal_id = _arg(args, 0)
        if not isinstance(terminal_id, str) or not terminal_id:
            refuse('not-found', 'No terminal was named.')
        if channel == 'terminal.send':
            run('term.send', {'id': terminal_id, 'data': _arg(args, 1) if isinstance(_arg(args, 1), str) else ''})
            return {}
        if channel == 'terminal.resize':
            return run('term.resize', {'id': terminal_id, 'cols': _arg(args, 1), 'rows': _arg(args, 2)})
        if channel == 'terminal.ack':
            run('term.ack', {'id': terminal_id, 'count': _arg(args, 1)})
            return {}
        if channel == 'terminal.end':
            run('term.end', {'id': terminal_id})
            return {}
        if channel == 'terminal.retitle':
            return run('term.retitle', {'id': terminal_id, 'title': _arg(args, 1)})
        return run('term.attach', {'id': terminal_id})
    return refuse('unknown-channel', 'The server does not know that request.')


def session_view(user):
    """The Run panel's indicator: { state: 'running' | 'stopped' | 'unavailable', runs, terminals, startedAt, reason, hint }."""
    problem = runner_problem()
    if problem:
        return {'state': 'unavailable', 'runs': 0, 'terminals': 0, 'startedAt': None, 'reason': problem, 'hint': DEPLOY_HINT}
    answer = client().call('session.status', user['id'], {}, timeout=10)
    if not answer.get('ok'):
        return {'state': 'unavailable', 'runs': 0, 'terminals': 0, 'startedAt': None, 'reason': answer.get('message') or 'The runner did not answer.', 'hint': DEPLOY_HINT}
    session = answer.get('session') or {}
    return {'state': 'running' if session.get('state') == 'running' else 'stopped', 'runs': int(session.get('runs') or 0),
            'terminals': int(session.get('terminals') or 0), 'startedAt': session.get('startedAt'), 'reason': '', 'hint': ''}


def capability():
    """For /api/capabilities: whether this user's page shows Files and the Run panel (nothing about the runner's state)."""
    if not enabled() or not current_user():
        return {'enabled': False}
    import auth as _auth
    return {'enabled': not _auth.bearer_token()}


@server_files_api.route('/api/server-files/status', methods=['GET'])
def status():
    user, refusal = _access()
    if refusal:
        return refusal
    answer = {'enabled': True, 'session': session_view(user)}
    if is_admin():
        info = client().info or {}
        # read-only: the container itself is systemd's (systemctl --user restart jacarium-runner); the app cannot touch it
        answer['runner'] = {'reachable': answer['session']['state'] != 'unavailable' or bool(info), 'version': info.get('version'), 'isolation': info.get('isolation'),
                            'startedAt': info.get('startedAt'), 'sessions': info.get('sessions'), 'interpreters': info.get('interpreters')}
    return jsonify(answer)


@server_files_api.route('/api/server-files/call', methods=['POST'])
def call():
    user, refusal = _access()
    if refusal:
        return refusal
    body = request.get_json(silent=True)
    channel = body.get('channel') if isinstance(body, dict) else None
    args = body.get('args') if isinstance(body, dict) and isinstance(body.get('args'), list) else []
    if not isinstance(channel, str) or len(channel) > 64:
        return jsonify({'ok': False, 'code': 'unknown-channel', 'message': 'The server does not know that request.'}), 400
    with _sockets_lock:
        connected = bool(_sockets.get(user['id']))
    try:
        answer = {'ok': True, **(_call(user, channel, args) or {})}
    except Refusal as refusal_:
        answer = refusal_.answer
    if not connected and channel not in ('session.status', 'session.stop', 'run.status', 'fs.state'):
        _arm_stop(user['id'])   # (a session used without a window connected does not stay for ever)
    return jsonify(answer)


@server_files_api.route('/api/server-files/media', methods=['POST'])
def media():
    """An image, a PDF or an audio file of the user's folder for its viewer: the bytes, never a page to navigate to."""
    user, refusal = _access()
    if refusal:
        return refusal
    body = request.get_json(silent=True)
    body = body if isinstance(body, dict) else {}
    answer = _runner('fs.media', user, {'path': body.get('path'), 'kind': 'image' if body.get('kind') == 'image' else 'media'}, timeout=120)
    if not answer.get('ok'):
        return jsonify({'ok': False, 'code': answer.get('code') or 'error', 'message': answer.get('message') or 'That did not work.'}), 200
    import base64
    import json
    found = answer['media']
    data = base64.b64decode(found.pop('bytes'))
    response = Response(data, mimetype='application/octet-stream')
    response.headers['X-Jacarium-Media'] = quote(json.dumps(found, separators=(',', ':')))
    response.headers['X-Content-Type-Options'] = 'nosniff'
    response.headers['Content-Disposition'] = 'attachment'
    response.headers['Cache-Control'] = 'no-store'
    return response
