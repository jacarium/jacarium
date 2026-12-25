"""
Accounts for the browser deployment (``JACARIUM_AUTH_MODE=accounts``).

One SQLite file, ``accounts.sqlite`` next to the rest of the server state
(``JACARIUM_ACCOUNTS_DB``, default ``<HOME>/accounts.sqlite`` -
``/data/accounts.sqlite`` in the container):

    users          id, username (unique, case-insensitive), display_name,
                   password_hash (scrypt; '' for an account that signs in
                   with single sign-on only), role admin|user, disabled,
                   oidc_issuer + oidc_subject (the linked single sign-on
                   identity: the provider's issuer and its `sub`, unique
                   together - the only thing an SSO sign-in is matched by),
                   sso_invite_email (an administrator's one-time approval:
                   the next SSO sign-in with this verified email links),
                   created_at, password_changed_at
    sessions       id (sha256 of the cookie value - the raw id is never
                   stored), user_id, created_at, last_seen, user_agent,
                   sso_at (when this session last came back from the
                   identity provider - what "a fresh SSO round-trip" means)
    server_keys    name, value: secrets this server generates for itself
                   (the key that seals the SSO state cookie)
    device_tokens  for later phases (the desktop app linking to this server):
                   id, user_id, name, token_hash, created_at, last_seen, revoked

Passwords: ``hashlib.scrypt`` (stdlib, no extra wheel for the desktop
builds), n=2^15 r=8 p=1, a 32-byte salt, constant-time comparison.

Sessions: a 256-bit random id goes into the cookie; the table holds its
hash. A session is valid while it was used within SESSION_IDLE_SECONDS
(30 days, sliding) and is younger than SESSION_MAX_AGE_SECONDS (90 days).

First run: while the table is empty a one-time *setup code* is written to
``<HOME>/setup-code`` (0600) and printed to the log; POST /api/auth/setup
needs it and only works while no user exists, so whoever reaches a fresh
server first cannot simply become its admin.

Rate limiting: a per-key sliding window (ip, and username for logins) so
guessing turns into 429s. In-process state: the container runs one
gunicorn worker.

The desktop (app-token mode) and ``none`` mode never touch this module.
"""
import hashlib
import hmac
import os
import re
import secrets
import sqlite3

# How long a statement waits for another writer before "database is locked" (busy_timeout): a few seconds, never
# an endless wait - a second instance on the same data or an external tool holding the file gets a clear error.
BUSY_TIMEOUT_SECONDS = 5.0
import threading
import sys
import time
import uuid

DB_ENV = 'JACARIUM_ACCOUNTS_DB'

SESSION_IDLE_SECONDS = 30 * 24 * 3600
SESSION_MAX_AGE_SECONDS = 90 * 24 * 3600
SESSION_TOUCH_SECONDS = 300          # last_seen is written at most this often

USERNAME_RE = re.compile(r'^[a-z0-9][a-z0-9._-]{0,31}$')
PASSWORD_MIN_LENGTH = 8
PASSWORD_MAX_LENGTH = 1024
DISPLAY_NAME_MAX_LENGTH = 64

_SCRYPT_N = 2 ** 15
_SCRYPT_R = 8
_SCRYPT_P = 1
_SCRYPT_DKLEN = 32
# scrypt needs 128*n*r bytes (32 MiB here); OpenSSL's default cap is exactly that, so raise it
_SCRYPT_MAXMEM = 128 * _SCRYPT_N * _SCRYPT_R * 2

_lock = threading.RLock()
_conn = None
_conn_path = None


class AccountsError(ValueError):
    pass


# ---------------------------------------------------------------------------
# storage
# ---------------------------------------------------------------------------
def db_path():
    explicit = os.environ.get(DB_ENV)
    if explicit:
        return os.path.expanduser(explicit)
    return os.path.join(os.path.expanduser('~'), 'accounts.sqlite')


_SCHEMA = """
CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    username TEXT NOT NULL UNIQUE,
    display_name TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'user',
    disabled INTEGER NOT NULL DEFAULT 0,
    oidc_subject TEXT,
    created_at REAL NOT NULL,
    password_changed_at REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at REAL NOT NULL,
    last_seen REAL NOT NULL,
    user_agent TEXT
);
CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);
CREATE TABLE IF NOT EXISTS device_tokens (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    created_at REAL NOT NULL,
    last_seen REAL,
    revoked INTEGER NOT NULL DEFAULT 0
);
"""


def connection():
    """The process-wide connection (one worker; serialized by _lock)."""
    global _conn, _conn_path
    path = db_path()
    with _lock:
        if _conn is not None and _conn_path == path:
            return _conn
        if _conn is not None:
            _conn.close()
        directory = os.path.dirname(path) or '.'
        os.makedirs(directory, exist_ok=True)
        existed = os.path.exists(path)
        # a writer elsewhere (another instance on the same data, an external tool) is waited for a few seconds
        # (busy_timeout), then the statement fails with "database is locked" - a clear error the app shows, never
        # an endless wait (sqlite3's own default is 5 s too; named here so nothing depends on it)
        conn = sqlite3.connect(path, check_same_thread=False, isolation_level=None, timeout=BUSY_TIMEOUT_SECONDS)
        conn.row_factory = sqlite3.Row
        conn.execute(f'PRAGMA busy_timeout={int(BUSY_TIMEOUT_SECONDS * 1000)}')
        conn.execute('PRAGMA journal_mode=WAL')
        conn.execute('PRAGMA foreign_keys=ON')
        conn.executescript(_SCHEMA)
        _migrate(conn, path)
        if not existed:
            try:
                os.chmod(path, 0o600)
            except OSError:
                pass
        _conn, _conn_path = conn, path
        return conn


# The single sign-on columns (4.5.0). Additive only: no table is rebuilt, so the migration cannot lose a row -
# an SSO-only account keeps the NOT NULL password_hash with '' in it, which no password verifies against.
_SSO_MIGRATION = (
    ('users', 'oidc_issuer', 'ALTER TABLE users ADD COLUMN oidc_issuer TEXT'),
    ('users', 'sso_invite_email', 'ALTER TABLE users ADD COLUMN sso_invite_email TEXT'),
    ('sessions', 'sso_at', 'ALTER TABLE sessions ADD COLUMN sso_at REAL'),
)
_SSO_INDEX = ('CREATE UNIQUE INDEX IF NOT EXISTS users_sso_identity ON users(oidc_issuer, oidc_subject) '
              'WHERE oidc_issuer IS NOT NULL AND oidc_subject IS NOT NULL')
_SERVER_KEYS = 'CREATE TABLE IF NOT EXISTS server_keys (name TEXT PRIMARY KEY, value TEXT NOT NULL)'


def _columns(conn, table):
    return {row['name'] for row in conn.execute(f'PRAGMA table_info({table})').fetchall()}


def backup_before_migration(conn, path, label):
    """
    A consistent copy of the database next to it (SQLite's online backup, the WAL included) before a migration
    touches it: accounts.sqlite.before-<label>. Written once - a copy that is already there is the state before
    the first attempt and is kept. Returns its path. A failure stops the migration (the caller does not go on).
    """
    target = f'{path}.before-{label}'
    if os.path.exists(target):
        return target
    partial = target + '.partial'
    copy = sqlite3.connect(partial)
    try:
        conn.backup(copy)
        copy.execute('PRAGMA journal_mode=DELETE')
    finally:
        copy.close()
    try:
        os.chmod(partial, 0o600)
    except OSError:
        pass
    os.replace(partial, target)
    return target


def _migrate(conn, path=None):
    """Columns added after the first release (CREATE IF NOT EXISTS leaves an old table alone)."""
    if 'must_change_password' not in _columns(conn, 'users'):
        conn.execute('ALTER TABLE users ADD COLUMN must_change_password INTEGER NOT NULL DEFAULT 0')
    _migrate_sso(conn, path)


def _migrate_sso(conn, path=None, *, fail_after=None):
    """
    The single sign-on columns, in ONE transaction: every statement or none (SQLite's ALTER TABLE ADD COLUMN and
    CREATE INDEX are transactional), after a backup of a database that already holds accounts. A crash mid-way
    leaves the previous schema - the journal rolls the transaction back at the next open - and the next start
    simply runs it again. `fail_after` (tests) raises after that many statements, inside the transaction.
    """
    pending = [sql for table, column, sql in _SSO_MIGRATION if column not in _columns(conn, table)]
    tables = {row['name'] for row in conn.execute("SELECT name FROM sqlite_master WHERE type IN ('table', 'index')").fetchall()}
    if 'server_keys' not in tables:
        pending.append(_SERVER_KEYS)
    if 'users_sso_identity' not in tables:
        pending.append(_SSO_INDEX)
    if not pending:
        return False
    if path and conn.execute('SELECT COUNT(*) FROM users').fetchone()[0]:
        backup_before_migration(conn, path, 'sso')
    conn.execute('BEGIN IMMEDIATE')
    try:
        # an identity recorded by a pre-release build had no issuer: it cannot be matched and is dropped
        if 'oidc_issuer' not in _columns(conn, 'users'):
            conn.execute('UPDATE users SET oidc_subject = NULL WHERE oidc_subject IS NOT NULL')
        for done, sql in enumerate(pending):
            if fail_after is not None and done >= fail_after:
                raise RuntimeError('simulated crash in the SSO migration')
            conn.execute(sql)
        conn.execute('COMMIT')
    except BaseException:
        try:
            conn.execute('ROLLBACK')
        except sqlite3.OperationalError:
            pass
        raise
    return True


def reset_for_tests():
    """Forget the open connection (tests that switch the DB path)."""
    global _conn, _conn_path
    with _lock:
        if _conn is not None:
            _conn.close()
        _conn, _conn_path = None, None


# ---------------------------------------------------------------------------
# passwords
# ---------------------------------------------------------------------------
def hash_password(password):
    if not isinstance(password, str):
        raise AccountsError('password must be a string')
    if len(password) < PASSWORD_MIN_LENGTH:
        raise AccountsError(f'password must be at least {PASSWORD_MIN_LENGTH} characters')
    if len(password) > PASSWORD_MAX_LENGTH:
        raise AccountsError('password is too long')
    salt = secrets.token_bytes(32)
    digest = hashlib.scrypt(password.encode('utf-8'), salt=salt, n=_SCRYPT_N, r=_SCRYPT_R, p=_SCRYPT_P, dklen=_SCRYPT_DKLEN, maxmem=_SCRYPT_MAXMEM)
    return f'scrypt${_SCRYPT_N}${_SCRYPT_R}${_SCRYPT_P}${salt.hex()}${digest.hex()}'


def verify_password(password, stored):
    try:
        scheme, n, r, p, salt_hex, digest_hex = str(stored).split('$')
        if scheme != 'scrypt':
            return False
        if not isinstance(password, str) or len(password) > PASSWORD_MAX_LENGTH:
            return False
        digest = hashlib.scrypt(password.encode('utf-8'), salt=bytes.fromhex(salt_hex),
                                n=int(n), r=int(r), p=int(p), dklen=len(bytes.fromhex(digest_hex)),
                                maxmem=128 * int(n) * int(r) * 2)
        return hmac.compare_digest(digest, bytes.fromhex(digest_hex))
    except (ValueError, TypeError):
        return False


# A hash to verify against when the username does not exist, so a login
# attempt costs the same either way (no username probing by timing).
_DUMMY_HASH = None


def _dummy_hash():
    global _DUMMY_HASH
    if _DUMMY_HASH is None:
        _DUMMY_HASH = hash_password(secrets.token_hex(16))
    return _DUMMY_HASH


# ---------------------------------------------------------------------------
# users
# ---------------------------------------------------------------------------
def normalize_username(username):
    if not isinstance(username, str):
        raise AccountsError('username must be a string')
    name = username.strip().lower()
    if not USERNAME_RE.match(name):
        raise AccountsError('username: 1-32 characters, letters, digits, ".", "_" and "-", starting with a letter or digit')
    return name


def clean_display_name(display_name, fallback):
    text = (display_name if isinstance(display_name, str) else '').strip()
    text = re.sub(r'[\x00-\x1f\x7f]', '', text)
    if not text:
        return fallback
    if len(text) > DISPLAY_NAME_MAX_LENGTH:
        raise AccountsError(f'display name: at most {DISPLAY_NAME_MAX_LENGTH} characters')
    return text


def _row_to_user(row):
    if row is None:
        return None
    return {
        'id': row['id'],
        'username': row['username'],
        'displayName': row['display_name'],
        'role': row['role'],
        'disabled': bool(row['disabled']),
        'createdAt': row['created_at'],
        # set by a host-side password recovery: only /api/auth/password is
        # allowed until the user chose a password of their own
        'mustChangePassword': bool(row['must_change_password']) if 'must_change_password' in row.keys() else False,
        # False for an account that signs in with single sign-on only (password_hash '')
        'hasPassword': bool(row['password_hash']),
        # the linked identity (issuer + subject), or None; the invite is an administrator's pending approval
        'sso': ({'issuer': row['oidc_issuer'], 'subject': row['oidc_subject']}
                if 'oidc_issuer' in row.keys() and row['oidc_issuer'] and row['oidc_subject'] else None),
        'ssoInviteEmail': (row['sso_invite_email'] if 'sso_invite_email' in row.keys() else None) or None,
    }


def user_count():
    return connection().execute('SELECT COUNT(*) FROM users').fetchone()[0]


def get_user(user_id):
    row = connection().execute('SELECT * FROM users WHERE id = ?', (user_id,)).fetchone()
    return _row_to_user(row)


def get_user_by_username(username):
    try:
        name = normalize_username(username)
    except AccountsError:
        return None
    row = connection().execute('SELECT * FROM users WHERE username = ?', (name,)).fetchone()
    return _row_to_user(row)


def list_users():
    rows = connection().execute('SELECT * FROM users ORDER BY created_at').fetchall()
    return [_row_to_user(r) for r in rows]


def create_user(username, password, display_name=None, role='user', *, require_empty=False):
    """
    Insert a user. With require_empty the insert only succeeds while the
    table is empty (the first-run admin), atomically - two concurrent setup
    requests cannot both become admin.
    """
    name = normalize_username(username)
    if role not in ('admin', 'user'):
        raise AccountsError('role must be admin or user')
    display = clean_display_name(display_name, name)
    pw_hash = hash_password(password)
    now = time.time()
    user_id = str(uuid.uuid4())
    conn = connection()
    with _lock:
        try:
            conn.execute('BEGIN IMMEDIATE')
            if require_empty and conn.execute('SELECT COUNT(*) FROM users').fetchone()[0] != 0:
                conn.execute('ROLLBACK')
                raise AccountsError('setup is already done: an account exists')
            try:
                conn.execute(
                    'INSERT INTO users (id, username, display_name, password_hash, role, disabled, created_at, password_changed_at) '
                    'VALUES (?, ?, ?, ?, ?, 0, ?, ?)',
                    (user_id, name, display, pw_hash, role, now, now))
            except sqlite3.IntegrityError:
                conn.execute('ROLLBACK')
                raise AccountsError('that username is already taken')
            conn.execute('COMMIT')
        except AccountsError:
            raise
        except Exception:
            try:
                conn.execute('ROLLBACK')
            except sqlite3.OperationalError:
                pass
            raise
    return get_user(user_id)


def set_user_disabled(user_id, disabled):
    conn = connection()
    with _lock:
        cur = conn.execute('UPDATE users SET disabled = ? WHERE id = ?', (1 if disabled else 0, user_id))
        if cur.rowcount == 0:
            raise AccountsError('no such user')
        if disabled:
            conn.execute('DELETE FROM sessions WHERE user_id = ?', (user_id,))
    return get_user(user_id)


def set_user_password(user_id, password, *, keep_sessions=None):
    """Change a password; every other session of the user is ended."""
    pw_hash = hash_password(password)
    conn = connection()
    with _lock:
        cur = conn.execute('UPDATE users SET password_hash = ?, password_changed_at = ?, must_change_password = 0 WHERE id = ?', (pw_hash, time.time(), user_id))
        if cur.rowcount == 0:
            raise AccountsError('no such user')
        if keep_sessions:
            conn.execute('DELETE FROM sessions WHERE user_id = ? AND id != ?', (user_id, _session_hash(keep_sessions)))
        else:
            conn.execute('DELETE FROM sessions WHERE user_id = ?', (user_id,))


def set_user_role(user_id, role):
    """'admin' or 'user'. The caller guards the last administrator."""
    if role not in ('admin', 'user'):
        raise AccountsError('role must be admin or user')
    with _lock:
        cur = connection().execute('UPDATE users SET role = ? WHERE id = ?', (role, user_id))
        if cur.rowcount == 0:
            raise AccountsError('no such user')
    return get_user(user_id)


def delete_user(user_id):
    """Remove the account row (its sessions and device tokens go with it); the home directory stays."""
    with _lock:
        cur = connection().execute('DELETE FROM users WHERE id = ?', (user_id,))
        if cur.rowcount == 0:
            raise AccountsError('no such user')


# The administrator's actions on an account, with their rules - the same for Settings > Users (backend/auth.py)
# and for the server's own command line (main() below; `jacarium-server users ...`): the last administrator who
# can still sign in is never disabled or deleted, and every action is written to the audit trail under the name
# of who did it. What the account runs on the server (Files and running code) is ended by the caller, which
# knows whether a runner is there (server_files.signed_out / retire_user).
def _admin_target(user_id, verb):
    target = get_user(user_id)
    if not target:
        raise AccountsError('no such user')
    if target['role'] == 'admin' and not target['disabled'] and admin_count() <= 1:
        raise AccountsError(f'The last administrator cannot be {verb}')
    return target


def admin_disable_user(user_id, by):
    target = _admin_target(user_id, 'disabled')
    audit('user-disabled', user=target['username'], by=by)
    return set_user_disabled(user_id, True)


def admin_enable_user(user_id, by):
    target = get_user(user_id)
    if not target:
        raise AccountsError('no such user')
    audit('user-enabled', user=target['username'], by=by)
    return set_user_disabled(user_id, False)


def admin_delete_user(user_id, by):
    """The account row goes (its sessions and device tokens with it); its home directory on the volume stays."""
    target = _admin_target(user_id, 'deleted')
    delete_user(user_id)
    audit('user-deleted', user=target['username'], by=by)
    return target


def list_sessions(user_id, current_raw=None):
    """The live sessions of a user (ids are the stored hashes, never the cookie value)."""
    now = time.time()
    current = _session_hash(current_raw) if current_raw else None
    rows = connection().execute(
        'SELECT id, created_at, last_seen, user_agent FROM sessions WHERE user_id = ? ORDER BY last_seen DESC', (user_id,)).fetchall()
    out = []
    for r in rows:
        if now - r['last_seen'] > SESSION_IDLE_SECONDS or now - r['created_at'] > SESSION_MAX_AGE_SECONDS:
            continue
        out.append({'id': r['id'], 'createdAt': r['created_at'], 'lastSeen': r['last_seen'], 'userAgent': r['user_agent'] or '', 'current': r['id'] == current})
    return out


def delete_session_id(user_id, session_id):
    """End one session by its stored id (as list_sessions reports it)."""
    with _lock:
        cur = connection().execute('DELETE FROM sessions WHERE id = ? AND user_id = ?', (session_id, user_id))
    return cur.rowcount > 0


def delete_other_sessions(user_id, keep_raw):
    with _lock:
        cur = connection().execute('DELETE FROM sessions WHERE user_id = ? AND id != ?', (user_id, _session_hash(keep_raw) if keep_raw else ''))
    return cur.rowcount


def read_audit(limit=200):
    """The last `limit` audit lines, newest first, parsed: {at, action, fields}."""
    try:
        with open(audit_log_path(), 'r', encoding='utf-8') as fh:
            lines = fh.read().splitlines()
    except OSError:
        return []
    out = []
    for line in reversed(lines[-max(1, min(int(limit or 200), 2000)):]):
        parts = line.split(' ')
        if len(parts) < 2:
            continue
        fields = {}
        for part in parts[2:]:
            if '=' in part:
                k, v = part.split('=', 1)
                fields[k] = v
        out.append({'at': parts[0], 'action': parts[1], 'fields': fields})
    return out


def set_display_name(user_id, display_name):
    user = get_user(user_id)
    if not user:
        raise AccountsError('no such user')
    display = clean_display_name(display_name, user['username'])
    with _lock:
        connection().execute('UPDATE users SET display_name = ? WHERE id = ?', (display, user_id))
    return get_user(user_id)


def audit_log_path():
    return os.path.join(os.path.expanduser('~'), 'accounts-audit.log')


_AUDIT_UNSAFE = re.compile('[\\x00-\\x1f\\x7f\\x85\\u2028\\u2029]')


def audit_value(value, cap=None):
    """A value as the audit log holds it: one word on one line (no control character or line break of any kind,
    spaces as underscores), capped when asked - so nothing a user typed (a device's name) can forge a line or
    a field."""
    return re.sub(r'\s', '_', _AUDIT_UNSAFE.sub('', str(value)))[:cap]


def audit(action, **fields):
    """One line per administrative act (who, when, what) in the data directory; never a secret."""
    line = ' '.join([time.strftime('%Y-%m-%dT%H:%M:%S%z'), audit_value(action)] + [f'{k}={audit_value(v)}' for k, v in fields.items()])
    try:
        fd = os.open(audit_log_path(), os.O_WRONLY | os.O_CREAT | os.O_APPEND, 0o600)
        with os.fdopen(fd, 'a', encoding='utf-8') as fh:
            fh.write(line + '\n')
    except OSError:
        pass
    return line


def temporary_password():
    """A one-time password that is easy to type: four groups of four lowercase letters/digits."""
    alphabet = 'abcdefghjkmnpqrstuvwxyz23456789'
    return '-'.join(''.join(secrets.choice(alphabet) for _ in range(4)) for _ in range(4))


def recover_password(username, *, revoke_devices=False, make_admin=False, by='host'):
    """
    Host-side password recovery (whoever can run the CLI on the server owns
    it; there is no e-mail). Sets a random temporary password that must be
    changed at the next sign-in, ends every session of the user, re-enables
    the account, keeps its device tokens unless asked otherwise. Returns
    (user, temporary password).
    """
    name = normalize_username(username)
    conn = connection()
    with _lock:
        row = conn.execute('SELECT * FROM users WHERE username = ?', (name,)).fetchone()
        if row is None:
            raise AccountsError(f'no such user: {name}')
        temp = temporary_password()
        role = 'admin' if make_admin else row['role']
        conn.execute(
            'UPDATE users SET password_hash = ?, password_changed_at = ?, must_change_password = 1, disabled = 0, role = ? WHERE id = ?',
            (hash_password(temp), time.time(), role, row['id']))
        conn.execute('DELETE FROM sessions WHERE user_id = ?', (row['id'],))
        devices = 0
        if revoke_devices:
            devices = conn.execute('UPDATE device_tokens SET revoked = 1 WHERE user_id = ? AND revoked = 0', (row['id'],)).rowcount
        user = _row_to_user(conn.execute('SELECT * FROM users WHERE id = ?', (row['id'],)).fetchone())
    audit('password-recovered', user=name, by=by, was_disabled=int(bool(row['disabled'])), made_admin=int(bool(make_admin and row['role'] != 'admin')), devices_revoked=devices)
    return user, temp


def check_login(username, password):
    """The user dict when the credentials are right and the account is enabled, else None."""
    row = None
    try:
        name = normalize_username(username)
        row = connection().execute('SELECT * FROM users WHERE username = ?', (name,)).fetchone()
    except AccountsError:
        pass
    if row is None or not row['password_hash']:
        # no such user, or an account without a local password (single sign-on only): the same cost either way
        verify_password(password if isinstance(password, str) else '', _dummy_hash())
        return None
    if not verify_password(password, row['password_hash']):
        return None
    if row['disabled']:
        return None
    return _row_to_user(row)


# ---------------------------------------------------------------------------
# single sign-on: the linked identity is (issuer, subject) and nothing else
# ---------------------------------------------------------------------------
def _identity(issuer, subject):
    if not isinstance(issuer, str) or not issuer.strip() or not isinstance(subject, str) or not subject.strip():
        raise AccountsError('the identity has no issuer or subject')
    if len(issuer) > 512 or len(subject) > 255:
        raise AccountsError('the identity is too long')
    return issuer.strip().rstrip('/'), subject.strip()


def get_user_by_identity(issuer, subject):
    """The account linked to this identity, or None. Usernames and emails are never consulted."""
    try:
        issuer, subject = _identity(issuer, subject)
    except AccountsError:
        return None
    row = connection().execute('SELECT * FROM users WHERE oidc_issuer = ? AND oidc_subject = ?', (issuer, subject)).fetchone()
    return _row_to_user(row)


def link_identity(user_id, issuer, subject):
    """Attach the identity to the account: refused when either side is already linked to something else."""
    issuer, subject = _identity(issuer, subject)
    conn = connection()
    with _lock:
        conn.execute('BEGIN IMMEDIATE')
        try:
            other = conn.execute('SELECT id FROM users WHERE oidc_issuer = ? AND oidc_subject = ?', (issuer, subject)).fetchone()
            if other is not None and other['id'] != user_id:
                raise AccountsError('that identity is already linked to another account')
            row = conn.execute('SELECT oidc_issuer, oidc_subject FROM users WHERE id = ?', (user_id,)).fetchone()
            if row is None:
                raise AccountsError('no such user')
            if row['oidc_issuer'] and (row['oidc_issuer'], row['oidc_subject']) != (issuer, subject):
                raise AccountsError('this account is already linked to another identity: unlink it first')
            conn.execute('UPDATE users SET oidc_issuer = ?, oidc_subject = ?, sso_invite_email = NULL WHERE id = ?', (issuer, subject, user_id))
            conn.execute('COMMIT')
        except BaseException:
            try:
                conn.execute('ROLLBACK')
            except sqlite3.OperationalError:
                pass
            raise
    return get_user(user_id)


def unlink_identity(user_id):
    """Remove the linked identity. An account without a local password would be locked out: refused."""
    conn = connection()
    with _lock:
        row = conn.execute('SELECT password_hash, oidc_issuer FROM users WHERE id = ?', (user_id,)).fetchone()
        if row is None:
            raise AccountsError('no such user')
        if not row['oidc_issuer']:
            raise AccountsError('this account has no linked identity')
        if not row['password_hash']:
            raise AccountsError('this account has no password: set one first, or it could not sign in any more')
        conn.execute('UPDATE users SET oidc_issuer = NULL, oidc_subject = NULL WHERE id = ?', (user_id,))
    return get_user(user_id)


def normalize_email(email):
    text = email.strip().lower() if isinstance(email, str) else ''
    if not re.match(r'^[^@\s]{1,64}@[a-z0-9.-]{1,255}$', text):
        raise AccountsError('that is not an email address')
    return text


def set_sso_invite(user_id, email):
    """
    An administrator's one-time approval: the next SSO sign-in whose VERIFIED email is this one, and whose identity
    is not linked yet, links to this account. None / '' withdraws it. An account that is linked takes no invite.
    """
    value = normalize_email(email) if email else None
    conn = connection()
    with _lock:
        row = conn.execute('SELECT oidc_issuer FROM users WHERE id = ?', (user_id,)).fetchone()
        if row is None:
            raise AccountsError('no such user')
        if value and row['oidc_issuer']:
            raise AccountsError('this account is already linked to an identity')
        if value and conn.execute('SELECT 1 FROM users WHERE sso_invite_email = ? AND id != ?', (value, user_id)).fetchone():
            raise AccountsError('another account already waits for that email')
        conn.execute('UPDATE users SET sso_invite_email = ? WHERE id = ?', (value, user_id))
    return get_user(user_id)


def get_user_by_sso_invite(email):
    try:
        value = normalize_email(email)
    except AccountsError:
        return None
    row = connection().execute('SELECT * FROM users WHERE sso_invite_email = ? AND oidc_issuer IS NULL', (value,)).fetchone()
    return _row_to_user(row)


def create_sso_user(username, display_name=None, role='user', *, issuer=None, subject=None, invite_email=None):
    """
    An account without a local password: created at an allowed first SSO sign-in (issuer + subject), or by an
    administrator for someone who will sign in with SSO (invite_email). The username must be free.
    """
    name = normalize_username(username)
    if role not in ('admin', 'user'):
        raise AccountsError('role must be admin or user')
    if issuer or subject:
        issuer, subject = _identity(issuer, subject)
    elif not invite_email:
        raise AccountsError('an account without a password needs an identity or an email to wait for')
    invite = normalize_email(invite_email) if invite_email else None
    display = clean_display_name(display_name, name)
    now = time.time()
    user_id = str(uuid.uuid4())
    conn = connection()
    with _lock:
        conn.execute('BEGIN IMMEDIATE')
        try:
            if invite and conn.execute('SELECT 1 FROM users WHERE sso_invite_email = ?', (invite,)).fetchone():
                raise AccountsError('another account already waits for that email')
            try:
                conn.execute(
                    'INSERT INTO users (id, username, display_name, password_hash, role, disabled, oidc_issuer, oidc_subject, '
                    "sso_invite_email, created_at, password_changed_at) VALUES (?, ?, ?, '', ?, 0, ?, ?, ?, ?, ?)",
                    (user_id, name, display, role, issuer or None, subject or None, invite, now, now))
            except sqlite3.IntegrityError as exc:
                if 'users_sso_identity' in str(exc) or 'oidc_' in str(exc):
                    raise AccountsError('that identity is already linked to another account')
                raise AccountsError('that username is already taken')
            conn.execute('COMMIT')
        except BaseException:
            try:
                conn.execute('ROLLBACK')
            except sqlite3.OperationalError:
                pass
            raise
    return get_user(user_id)


def server_key(name, make):
    """A secret this server keeps for itself (created with make() the first time, then the same for every worker)."""
    conn = connection()
    with _lock:
        row = conn.execute('SELECT value FROM server_keys WHERE name = ?', (name,)).fetchone()
        if row is not None:
            return row['value']
        value = make()
        conn.execute('INSERT OR IGNORE INTO server_keys (name, value) VALUES (?, ?)', (name, value))
        return conn.execute('SELECT value FROM server_keys WHERE name = ?', (name,)).fetchone()['value']


def admin_count():
    return connection().execute("SELECT COUNT(*) FROM users WHERE role = 'admin' AND disabled = 0").fetchone()[0]


# ---------------------------------------------------------------------------
# sessions
# ---------------------------------------------------------------------------
def _session_hash(raw):
    return hashlib.sha256(str(raw).encode('utf-8')).hexdigest()


def create_session(user_id, user_agent='', *, sso=False):
    """Returns the raw session id for the cookie (only its hash is stored). sso: it starts from an SSO sign-in."""
    raw = secrets.token_urlsafe(32)
    now = time.time()
    with _lock:
        connection().execute(
            'INSERT INTO sessions (id, user_id, created_at, last_seen, user_agent, sso_at) VALUES (?, ?, ?, ?, ?, ?)',
            (_session_hash(raw), user_id, now, now, (user_agent or '')[:256], now if sso else None))
    return raw


def mark_session_sso(raw, now=None):
    """This session just came back from the identity provider (a fresh SSO round-trip)."""
    if not raw:
        return False
    with _lock:
        cur = connection().execute('UPDATE sessions SET sso_at = ? WHERE id = ?', (time.time() if now is None else now, _session_hash(raw)))
    return cur.rowcount == 1


def mark_session_hash_sso(session_hash, now=None):
    """The same for a session named by its stored hash (the SSO callback knows the session only that way)."""
    with _lock:
        cur = connection().execute('UPDATE sessions SET sso_at = ? WHERE id = ?', (time.time() if now is None else now, session_hash))
    return cur.rowcount == 1


def session_sso_age(raw, now=None):
    """Seconds since the session's last SSO round-trip, or None when it never had one."""
    if not raw or not isinstance(raw, str):
        return None
    row = connection().execute('SELECT sso_at FROM sessions WHERE id = ?', (_session_hash(raw),)).fetchone()
    if row is None or row['sso_at'] is None:
        return None
    return (time.time() if now is None else now) - row['sso_at']


def validate_session(raw, now=None):
    """The user dict for a live session (touching last_seen), else None."""
    if not raw or not isinstance(raw, str) or len(raw) > 128:
        return None
    now = time.time() if now is None else now
    conn = connection()
    with _lock:
        row = conn.execute(
            'SELECT s.id AS sid, s.created_at, s.last_seen, u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = ?',
            (_session_hash(raw),)).fetchone()
        if row is None:
            return None
        if now - row['last_seen'] > SESSION_IDLE_SECONDS or now - row['created_at'] > SESSION_MAX_AGE_SECONDS or row['disabled']:
            conn.execute('DELETE FROM sessions WHERE id = ?', (row['sid'],))
            return None
        if now - row['last_seen'] > SESSION_TOUCH_SECONDS:
            conn.execute('UPDATE sessions SET last_seen = ? WHERE id = ?', (now, row['sid']))
    return _row_to_user(row)


def delete_session(raw):
    if not raw:
        return
    with _lock:
        connection().execute('DELETE FROM sessions WHERE id = ?', (_session_hash(raw),))


def purge_expired_sessions(now=None):
    now = time.time() if now is None else now
    with _lock:
        connection().execute('DELETE FROM sessions WHERE last_seen < ? OR created_at < ?',
                             (now - SESSION_IDLE_SECONDS, now - SESSION_MAX_AGE_SECONDS))


# ---------------------------------------------------------------------------
# device tokens: the desktop app linked to this server (Authorization: Bearer)
# ---------------------------------------------------------------------------
def _token_hash(raw):
    return hashlib.sha256(str(raw).encode('utf-8')).hexdigest()


def create_device_token(user_id, name):
    """Mint a token for a device of the user; returns (token_id, raw token) - the raw value is shown once."""
    raw = 'scd_' + secrets.token_urlsafe(32)
    token_id = str(uuid.uuid4())
    label = clean_display_name(name, 'device')[:64]
    with _lock:
        connection().execute(
            'INSERT INTO device_tokens (id, user_id, name, token_hash, created_at, last_seen, revoked) VALUES (?, ?, ?, ?, ?, NULL, 0)',
            (token_id, user_id, label, _token_hash(raw), time.time()))
    return token_id, raw


def validate_device_token(raw, now=None):
    """The user dict for a live (not revoked) token of an enabled account, else None."""
    if not raw or not isinstance(raw, str) or len(raw) > 256:
        return None
    now = time.time() if now is None else now
    conn = connection()
    with _lock:
        row = conn.execute(
            'SELECT t.id AS tid, t.revoked, t.last_seen, u.* FROM device_tokens t JOIN users u ON u.id = t.user_id WHERE t.token_hash = ?',
            (_token_hash(raw),)).fetchone()
        if row is None or row['revoked'] or row['disabled']:
            return None
        if row['last_seen'] is None or now - row['last_seen'] > SESSION_TOUCH_SECONDS:
            conn.execute('UPDATE device_tokens SET last_seen = ? WHERE id = ?', (now, row['tid']))
    return _row_to_user(row)


DEVICE_NAME_IN_AUDIT = 40


def device_ref(token_id):
    """What the audit log calls a device: a short one-way digest of the token RECORD's id (never of the token) -
    stable for the life of the link, the same in 'device-linked', 'central-ticket' and 'device-revoked', and of
    no use as a credential or as the id the revoke route takes."""
    return hashlib.sha256(f'jacarium-audit-device:{token_id}'.encode('utf-8')).hexdigest()[:12]


def device_audit_fields(token_id, name):
    """The fields that name a device in an audit line: its reference and its name as the user gave it."""
    return {'device_id': device_ref(token_id), 'device_name': audit_value(name or 'device', DEVICE_NAME_IN_AUDIT) or 'device'}


def device_of_token(raw):
    """{id, name} of the live (not revoked) device token presented, else None. Reads only: validate_device_token
    is what authenticates."""
    if not raw or not isinstance(raw, str) or len(raw) > 256:
        return None
    row = connection().execute('SELECT id, name, revoked FROM device_tokens WHERE token_hash = ?', (_token_hash(raw),)).fetchone()
    if row is None or row['revoked']:
        return None
    return {'id': row['id'], 'name': row['name']}


def device_token_name(user_id, token_id):
    row = connection().execute('SELECT name FROM device_tokens WHERE id = ? AND user_id = ?', (token_id, user_id)).fetchone()
    return row['name'] if row else None


def list_device_tokens(user_id):
    rows = connection().execute(
        'SELECT id, name, created_at, last_seen, revoked FROM device_tokens WHERE user_id = ? ORDER BY created_at', (user_id,)).fetchall()
    return [{'id': r['id'], 'name': r['name'], 'createdAt': r['created_at'], 'lastSeen': r['last_seen'], 'revoked': bool(r['revoked'])} for r in rows]


def revoke_device_token(user_id, token_id):
    with _lock:
        cur = connection().execute('UPDATE device_tokens SET revoked = 1 WHERE id = ? AND user_id = ?', (token_id, user_id))
    return cur.rowcount > 0


# ---------------------------------------------------------------------------
# first-run setup code
# ---------------------------------------------------------------------------
def setup_code_path():
    return os.path.join(os.path.expanduser('~'), 'setup-code')


def setup_required():
    return user_count() == 0


def ensure_setup_code(log=print):
    """
    While no account exists, make sure a setup code is on disk (0600) and
    say where it is. Returns the code, or None once setup is done (any
    leftover file is removed then).
    """
    path = setup_code_path()
    if not setup_required():
        try:
            os.unlink(path)
        except FileNotFoundError:
            pass
        return None
    code = None
    try:
        with open(path, 'r', encoding='utf-8') as fh:
            code = fh.read().strip()
    except FileNotFoundError:
        pass
    if not code or not re.fullmatch(r'[a-z0-9]{6}-[a-z0-9]{6}-[a-z0-9]{6}', code):
        code = '-'.join(secrets.token_hex(3) for _ in range(3))
        fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, 'w', encoding='utf-8') as fh:
            fh.write(code + '\n')
    log('[Accounts] No account exists yet. Create the first (admin) account on the sign-in page with this one-time setup code:')
    log(f'[Accounts]   {code}')
    log(f'[Accounts]   (also in {path}; the file is removed once the account exists)')
    return code


def verify_setup_code(presented):
    expected = None
    try:
        with open(setup_code_path(), 'r', encoding='utf-8') as fh:
            expected = fh.read().strip()
    except FileNotFoundError:
        return False
    if not expected or not isinstance(presented, str):
        return False
    return hmac.compare_digest(expected.encode('utf-8'), presented.strip().lower().encode('utf-8'))


def clear_setup_code():
    try:
        os.unlink(setup_code_path())
    except FileNotFoundError:
        pass


# ---------------------------------------------------------------------------
# rate limiting
# ---------------------------------------------------------------------------
class AuditOnce:
    """Which repeats of a cheap, frequent event are written to the audit log: a combination (`key`: the address,
    the device ...) of an owner (the account) once per `window` seconds. Bounded, so neither the memory nor the
    log can be flooded by an owner who changes the key every time: at most `per_owner` combinations of one owner
    are logged in a window (the first one over it is answered 'overflow' once, so the log says that more
    followed; the rest 'skip'), and at most `max_owners` owners are remembered (the one unseen for the longest
    goes first)."""

    def __init__(self, window_seconds=3600, per_owner=20, max_owners=5000):
        self.window = window_seconds
        self.per_owner = per_owner
        self.max_owners = max_owners
        self._owners = {}     # owner -> {'keys': {key: time}, 'overflow': time or None, 'seen': time}
        self._lock = threading.Lock()

    def check(self, owner, key, now=None):
        """'log' (write the event), 'skip' (written within the window, or over the bound) or 'overflow'
        (the first combination over the bound in this window: write that more followed)."""
        now = time.time() if now is None else now
        with self._lock:
            entry = self._owners.get(owner)
            if entry is None:
                if len(self._owners) >= self.max_owners:
                    for k in [k for k, v in self._owners.items() if now - v['seen'] >= self.window]:
                        del self._owners[k]
                    while len(self._owners) >= self.max_owners:
                        del self._owners[min(self._owners, key=lambda k: self._owners[k]['seen'])]
                entry = self._owners[owner] = {'keys': {}, 'overflow': None, 'seen': now}
            entry['seen'] = now
            keys = entry['keys']
            for k in [k for k, t in keys.items() if now - t >= self.window]:
                del keys[k]
            if entry['overflow'] is not None and now - entry['overflow'] >= self.window:
                entry['overflow'] = None
            if key in keys:
                return 'skip'
            if len(keys) >= self.per_owner:
                if entry['overflow'] is None:
                    entry['overflow'] = now
                    return 'overflow'
                return 'skip'
            keys[key] = now
            return 'log'

    def size(self):
        with self._lock:
            return len(self._owners), sum(len(v['keys']) for v in self._owners.values())

    def reset(self):
        with self._lock:
            self._owners.clear()


class RateLimiter:
    """Sliding-window counter per key: at most `limit` hits per `window` seconds."""

    def __init__(self, limit, window_seconds):
        self.limit = limit
        self.window = window_seconds
        self._hits = {}
        self._lock = threading.Lock()

    def hit(self, key, now=None):
        """Record a hit; returns (allowed, retry_after_seconds)."""
        now = time.time() if now is None else now
        key = str(key or 'unknown')
        with self._lock:
            hits = [t for t in self._hits.get(key, []) if now - t < self.window]
            if len(hits) >= self.limit:
                self._hits[key] = hits
                return False, int(self.window - (now - hits[0])) + 1
            hits.append(now)
            self._hits[key] = hits
            if len(self._hits) > 10000:
                for k in [k for k, v in self._hits.items() if not v or now - v[-1] >= self.window]:
                    del self._hits[k]
            return True, 0

    def clear(self, key):
        with self._lock:
            self._hits.pop(str(key), None)

    def reset(self):
        with self._lock:
            self._hits.clear()


# ---------------------------------------------------------------------------
# host-side command line (inside the container: cd /app/backend; python -m accounts ...)
# ---------------------------------------------------------------------------
def main(argv=None):
    import argparse
    parser = argparse.ArgumentParser(prog='python -m accounts', description='Jacarium accounts, from the server itself (host access is the proof of ownership).')
    sub = parser.add_subparsers(dest='command')
    sub.add_parser('list-users', help='usernames, roles and state (never a hash or a password)')
    reset = sub.add_parser('reset-password', help='set a one-time temporary password for a user, printed once; it must be changed at the next sign-in')
    reset.add_argument('username')
    reset.add_argument('--revoke-devices', action='store_true', help='also revoke the linked desktop profiles (device tokens); kept by default')
    reset.add_argument('--make-admin', action='store_true', help='make the user an administrator as well')
    for name, text in (('disable', 'disable an account: it cannot sign in, its sessions end, and what it runs on the server is stopped'),
                       ('enable', 'enable a disabled account again'),
                       ('delete', 'delete an account (its sessions and devices with it); its Files folder is set aside, never deleted')):
        action = sub.add_parser(name, help=text)
        action.add_argument('username')
        if name == 'delete':
            action.add_argument('--confirm', default='', help='the username again: the confirmation Settings > Users asks for')
    place = sub.add_parser('files-place', help='(for `jacarium-server files import`) make sure the user has a folder in the runner; prints: <account id> <uid> <folder>')
    place.add_argument('username')
    args = parser.parse_args(argv)
    if args.command == 'list-users':
        users = list_users()
        if not users:
            print('no accounts yet (the sign-in page creates the first one with the setup code)')
            return 0
        width = max(len(u['username']) for u in users)
        print(f"{'USERNAME'.ljust(width)}  ROLE   STATE     DISPLAY NAME")
        for u in users:
            state = 'disabled' if u['disabled'] else ('must-change-password' if u.get('mustChangePassword') else 'active')
            print(f"{u['username'].ljust(width)}  {u['role'].ljust(5)}  {state.ljust(9)} {u['displayName']}")
        return 0
    if args.command == 'reset-password':
        try:
            user, temp = recover_password(args.username, revoke_devices=args.revoke_devices, make_admin=args.make_admin, by='host-cli')
        except AccountsError as exc:
            names = ', '.join(u['username'] for u in list_users()) or '(none)'
            print(f'error: {exc}. Known usernames: {names} (python -m accounts list-users)', file=sys.stderr)
            return 1
        print(f"Temporary password for {user['username']}: {temp}")
        print('Sign in with it once; the app then asks for a new password before anything else.')
        print(f"Every session of {user['username']} has been ended" + ('; its linked devices were revoked.' if args.revoke_devices else '; linked desktop profiles stay linked.'))
        _cli_runner('stop', user['id'], user['username'], 'had its password reset from the host')
        if user['role'] == 'admin' and args.make_admin:
            print(f"{user['username']} is an administrator now.")
        print(f'(recorded in {audit_log_path()})')
        return 0
    if args.command in ('disable', 'enable', 'delete', 'files-place'):
        user = get_user_by_username(args.username)
        if not user:
            names = ', '.join(u['username'] for u in list_users()) or '(none)'
            print(f'error: no such user. Known usernames: {names}', file=sys.stderr)
            return 1
        try:
            if args.command == 'disable':
                admin_disable_user(user['id'], 'host-cli')
                print(f"{user['username']} is disabled: it cannot sign in, and every session of it has been ended.")
                _cli_runner('stop', user['id'], user['username'], 'was disabled from the host')
            elif args.command == 'enable':
                admin_enable_user(user['id'], 'host-cli')
                print(f"{user['username']} is enabled again.")
            elif args.command == 'delete':
                if args.confirm.strip().lower() != user['username']:
                    print(f"error: deleting an account needs its username again: --confirm {user['username']}", file=sys.stderr)
                    return 1
                admin_delete_user(user['id'], 'host-cli')
                print(f"{user['username']} is deleted (its sessions and linked devices with it). Its data directory stays on the volume.")
                _cli_runner('retire', user['id'], user['username'], 'was deleted from the host')
            else:
                server_files = _server_files_quietly()
                if not server_files.enabled():
                    print('error: Files and running code are not on for this server', file=sys.stderr)
                    return 1
                runner = server_files.client()
                started = runner.call('session.start', user['id'], {}, timeout=30)
                status = (runner.call('session.status', user['id'], {}, timeout=15).get('session') or {})
                if not started.get('ok') or not status.get('folder'):
                    print(f"error: the runner did not give {user['username']} a folder: {started.get('message') or started.get('code') or runner.reason}", file=sys.stderr)
                    return 1
                print(f"{user['id']} {status.get('uid') if status.get('uid') is not None else ''} {status['folder']}")
                return 0
        except AccountsError as exc:
            print(f'error: {exc}', file=sys.stderr)
            return 1
        print(f'(recorded in {audit_log_path()})')
        return 0
    parser.print_help()
    return 2


def _server_files_quietly():
    """server_files, for the command line: what importing the app's modules prints goes to stderr, so that the
    command's own output (which `jacarium-server` reads) stays the command's own."""
    import contextlib
    with contextlib.redirect_stdout(sys.stderr):
        import server_files
    return server_files


def _cli_runner(action, user_id, username, why):
    """
    Files and running code, from the command line: this process is not the app, so it tells the RUNNER itself, over
    the socket and with the secret the app container holds (server_files, the app's own client) - what the account
    runs on the server is stopped (`stop`), or stopped and its folder set aside as .deleted-<id>-<time>
    (`retire`). Says what was done, and what could not be.
    """
    try:
        server_files = _server_files_quietly()
        if not server_files.enabled():
            return
        runner = server_files.client()
        if not runner.reachable():
            print(f"NOT DONE: the runner is not reachable ({runner.reason}) - what {username} runs on the server was not stopped"
                  + ('' if action == 'stop' else ', and its Files folder was not set aside') + '. Restarting the runner ends it (jacarium-server files off, then on).')
            return
        if action == 'retire':
            answer = runner.call('user.retire', user_id, {}, timeout=20)
            if answer.get('ok'):
                print(f"What {username} ran on the server is stopped; its Files folder is kept, set aside as .deleted-{user_id}-<time> in the Files volume.")
            else:
                print(f"NOT DONE: the Files folder of {username} was not set aside: {answer.get('message') or answer.get('code')}")
            return
        answer = runner.call('session.stop', user_id, {}, timeout=20)
        if answer.get('ok'):
            print(f'What {username} ran on the server (programs and terminals) is stopped.')
        else:
            print(f"NOT DONE: what {username} runs on the server was not stopped: {answer.get('message') or answer.get('code')}")
    except Exception as error:   # noqa: BLE001 - the account action itself is done and recorded
        print(f'NOT DONE: the runner could not be told ({error!r}) - what {username} runs on the server {why}, but may still run.')


if __name__ == '__main__':
    sys.exit(main())
