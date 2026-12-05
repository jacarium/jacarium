#!/usr/bin/env python3
"""
The accounts command line of the server itself (backend/accounts.py main(): what `jacarium-server users ...` and
`deploy-to-host.sh reset-password` run inside the app container), and the importer of `jacarium-server files
import` (backend/runner/importer.py).

What it proves, with synthetic accounts in a temp directory and a stand-in for the runner (no container, no
socket):
  - disable / enable / delete follow the rules of Settings > Users - they ARE the same functions
    (accounts.admin_disable_user and friends, which backend/auth.py's routes call): the last administrator who can
    sign in is never disabled or deleted, and nothing is changed when that is refused;
  - every action is written to the same audit trail, by "host-cli";
  - disable, reset-password and delete tell the RUNNER (this process is not the app): session.stop for the
    account, and user.retire for a deleted one - its Files folder is set aside as .deleted-<id>-<time>, never
    removed; with the runner unreachable the action is still done and the output says NOT DONE and what;
  - delete needs the username again (--confirm), as the page does;
  - files-place gives the account's id, uid and folder for an import;
  - the importer: files and folders land in the user's folder (0600 / 0700), links, devices, `..` and absolute
    paths are refused, an existing file is kept unless --force, excluded names are left out, limits hold.

Run: backend/venv/bin/python tests/accounts_host_cli.test.py
"""
import contextlib
import io
import json
import os
import stat
import subprocess
import sys
import tarfile
import tempfile
import types

HERE = os.path.dirname(os.path.abspath(__file__))
BACKEND = os.path.join(os.path.dirname(HERE), 'backend')
TMP = tempfile.mkdtemp(prefix='jacarium-hostcli-')
HOME = os.path.join(TMP, 'data')
os.makedirs(HOME)
os.environ['HOME'] = HOME
os.environ['JACARIUM_AUTH_MODE'] = 'accounts'
os.environ['JACARIUM_REPORTS_ROOT'] = os.path.join(HOME, 'reports')
os.environ.pop('JACARIUM_ENV_FILE', None)
os.environ.pop('JACARIUM_ACCOUNTS_DB', None)
sys.path.insert(0, BACKEND)
os.chdir(BACKEND)

import accounts  # noqa: E402

results = []


def check(name, passed, detail=''):
    results.append(bool(passed))
    print(f"{'PASS' if passed else 'FAIL'} - {name}{f' ({detail})' if detail and not passed else ''}")


class FakeRunner:
    """What server_files.client() gives: the calls are written down."""

    def __init__(self):
        self.calls, self.up, self.reason = [], True, 'the socket is not there'

    def reachable(self):
        return self.up

    def call(self, op, user=None, args=None, timeout=None):
        self.calls.append((op, user))
        if op == 'session.status':
            return {'ok': True, 'session': {'state': 'running', 'uid': 20007, 'folder': f'/files/{user}'}}
        return {'ok': True, 'session': {'state': 'stopped'}}


runner = FakeRunner()
files_on = [True]
sys.modules['server_files'] = types.SimpleNamespace(enabled=lambda: files_on[0], client=lambda: runner)


def cli(*argv):
    out, err = io.StringIO(), io.StringIO()
    with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
        code = accounts.main(list(argv))
    return code, out.getvalue() + err.getvalue()


admin = accounts.create_user('root-admin', 'a long synthetic password 1', 'Root Admin', role='admin')
bob = accounts.create_user('bob', 'a long synthetic password 2', 'Bob Example')
carol = accounts.create_user('carol', 'a long synthetic password 3', 'Carol Example')
accounts.create_session(bob['id'])
audit = lambda: open(accounts.audit_log_path(), encoding='utf-8').read() if os.path.exists(accounts.audit_log_path()) else ''   # noqa: E731

# --- the rules are the page's ----------------------------------------------------------------------------------------
import inspect  # noqa: E402
auth_source = open(os.path.join(BACKEND, 'auth.py'), encoding='utf-8').read()
check('Settings > Users and the command line call the same functions (accounts.admin_disable_user / admin_enable_user / admin_delete_user)',
      all(f'accounts.{name}(user_id, current_user()' in auth_source for name in ('admin_disable_user', 'admin_enable_user', 'admin_delete_user'))
      and all(f'{name}(user[\'id\'], \'host-cli\')' in inspect.getsource(accounts.main) for name in ('admin_disable_user', 'admin_enable_user', 'admin_delete_user')))

code, out = cli('disable', 'root-admin')
check('the last administrator is not disabled', code == 1 and 'last administrator cannot be disabled' in out and not accounts.get_user(admin['id'])['disabled'], out)
code, out = cli('delete', 'root-admin', '--confirm', 'root-admin')
check('...nor deleted', code == 1 and 'last administrator cannot be deleted' in out and accounts.get_user(admin['id']) is not None, out)
check('...and a refusal tells the runner nothing and records nothing', runner.calls == [] and 'user-disabled' not in audit() and 'user-deleted' not in audit())

code, out = cli('disable', 'bob')
check('disable: the account is disabled and its sessions are ended', code == 0 and accounts.get_user(bob['id'])['disabled'] and accounts.list_sessions(bob['id']) == [], out)
check('...the runner is told to stop what the account runs, and the output says so', runner.calls == [('session.stop', bob['id'])] and 'is stopped' in out, out)
check('...recorded in the audit trail, by host-cli', '"user-disabled"' in audit().replace("'", '"') or 'user-disabled' in audit() and 'host-cli' in audit(), audit()[-300:])
code, out = cli('enable', 'bob')
check('enable: the account can sign in again; recorded', code == 0 and not accounts.get_user(bob['id'])['disabled'] and 'user-enabled' in audit(), out)

runner.calls.clear()
code, out = cli('reset-password', 'bob')
check('reset-password also stops what the account runs on the server', code == 0 and ('session.stop', bob['id']) in runner.calls and 'Temporary password for bob' in out and 'is stopped' in out, out)

runner.calls.clear()
runner.up = False
code, out = cli('disable', 'carol')
check('with the runner unreachable the account action is still done, and the output says what was NOT done', code == 0 and accounts.get_user(carol['id'])['disabled'] and 'NOT DONE' in out and 'was not stopped' in out
      and not any(op == 'session.stop' for op, _ in runner.calls), out)
runner.up = True

code, out = cli('delete', 'carol')
check('delete needs the username again', code == 1 and '--confirm carol' in out and accounts.get_user(carol['id']) is not None, out)
runner.calls.clear()
code, out = cli('delete', 'carol', '--confirm', 'carol')
check('delete: the account is gone; recorded', code == 0 and accounts.get_user(carol['id']) is None and 'user-deleted' in audit(), out)
check('...and the runner is told to retire it: the session stops and the Files folder is set aside (.deleted-<id>-<time>), never removed', runner.calls == [('user.retire', carol['id'])] and f".deleted-{carol['id']}-" in out, out)
supervisor = open(os.path.join(BACKEND, 'runner', 'supervisor.py'), encoding='utf-8').read()
check('(the runner\'s retire renames the folder; it deletes nothing)', "f\".deleted-{user}-{time.strftime('%Y%m%d-%H%M%S')}\"" in supervisor and 'os.rename(folder, target)' in supervisor)

files_on[0] = False
runner.calls.clear()
code, out = cli('disable', 'bob')
check('without Files and running code nothing is asked of a runner', code == 0 and runner.calls == [] and 'NOT DONE' not in out, out)
code, out = cli('files-place', 'bob')
check('files-place is refused then', code == 1 and 'not on' in out, out)
files_on[0] = True
code, out = cli('files-place', 'bob')
check('files-place: the account id, its uid in the runner and its folder', code == 0 and out.split() == [bob['id'], '20007', f"/files/{bob['id']}"], out)
code, out = cli('disable', 'nobody')
check('an unknown user is refused with the known names', code == 1 and 'no such user' in out and 'root-admin' in out, out)

# --- the importer ------------------------------------------------------------------------------------------------------
IMPORTER = os.path.join(BACKEND, 'runner', 'importer.py')
folder = os.path.join(TMP, 'folder')
os.mkdir(folder, 0o700)


def archive(entries):
    """entries: (name, kind, content-or-target, mode)"""
    path = os.path.join(TMP, 'in.tar')
    with tarfile.open(path, 'w') as tar:
        for name, kind, payload, mode in entries:
            info = tarfile.TarInfo(name)
            info.mode = mode
            if kind == 'dir':
                info.type = tarfile.DIRTYPE
                tar.addfile(info)
            elif kind in ('sym', 'hard'):
                info.type = tarfile.SYMTYPE if kind == 'sym' else tarfile.LNKTYPE
                info.linkname = payload
                tar.addfile(info)
            elif kind == 'fifo':
                info.type = tarfile.FIFOTYPE
                tar.addfile(info)
            else:
                data = payload.encode()
                info.size = len(data)
                tar.addfile(info, io.BytesIO(data))
    return path


def imported(entries, *options):
    with open(archive(entries), 'rb') as stream:
        done = subprocess.run([sys.executable, '-I', IMPORTER, folder, *options], stdin=stream, capture_output=True, text=True, timeout=60)
    try:
        return done.returncode, json.loads(done.stdout.strip().splitlines()[-1])
    except (ValueError, IndexError):
        return done.returncode, {'raw': done.stdout + done.stderr}


mode = lambda p: stat.S_IMODE(os.lstat(os.path.join(folder, p)).st_mode)   # noqa: E731
code, answer = imported([('./', 'dir', '', 0o755), ('./docs', 'dir', '', 0o755), ('./docs/a.md', 'file', 'alpha', 0o644), ('./run.sh', 'file', 'echo', 0o755),
                         ('./.git/config', 'file', 'x', 0o644), ('./docs/node_modules/m.js', 'file', 'x', 0o644)], '--to', 'in/here')
check('files and folders land under --to, private to the user (0600, 0700 when executable, folders 0700)', code == 0 and answer.get('written') == 2 and open(os.path.join(folder, 'in/here/docs/a.md')).read() == 'alpha'
      and mode('in/here/docs/a.md') == 0o600 and mode('in/here/run.sh') == 0o700 and mode('in/here/docs') == 0o700, answer)
check('...the names Files never shows are left out, and counted', answer.get('skippedExcluded') == 2 and not os.path.exists(os.path.join(folder, 'in/here/.git')), answer)
code, answer = imported([('./docs/a.md', 'file', 'changed', 0o644), ('./docs/b.md', 'file', 'beta', 0o644)], '--to', 'in/here')
check('an existing file is kept, a new one is written', code == 0 and answer.get('skippedExisting') == 1 and answer.get('written') == 1 and open(os.path.join(folder, 'in/here/docs/a.md')).read() == 'alpha', answer)
code, answer = imported([('./docs/a.md', 'file', 'changed', 0o644)], '--to', 'in/here', '--force')
check('...unless --force', code == 0 and open(os.path.join(folder, 'in/here/docs/a.md')).read() == 'changed', answer)
for label, entries in (('a symbolic link', [('./l', 'sym', '/etc/passwd', 0o777)]), ('a hard link', [('./h', 'hard', 'docs/a.md', 0o644)]), ('a FIFO', [('./f', 'fifo', '', 0o644)]),
                       ('a path with ..', [('../escape.txt', 'file', 'x', 0o644)]), ('an absolute path', [('/tmp/abs.txt', 'file', 'x', 0o644)])):
    code, answer = imported(entries)
    check(f'{label} is refused', code == 1 and answer.get('ok') is False and answer.get('error'), answer)
check('...and nothing escaped the folder', not os.path.exists(os.path.join(TMP, 'escape.txt')) and not os.path.lexists(os.path.join(folder, 'l')))
os.symlink(TMP, os.path.join(folder, 'trap'))
code, answer = imported([('./trap/planted.txt', 'file', 'x', 0o644)])
check('a path through a symbolic link that is already in the folder is refused', code == 1 and not os.path.exists(os.path.join(TMP, 'planted.txt')), answer)
code, answer = imported([('./big.bin', 'file', 'x' * 5000, 0o644)], '--max-bytes', '1000')
check('the size limit holds', code == 1 and 'more than 1000 bytes' in answer.get('error', '') and not os.path.exists(os.path.join(folder, 'big.bin')), answer)
code, answer = imported([('./one', 'file', '1', 0o644), ('./two', 'file', '2', 0o644)], '--max-files', '1')
check('...and the number of files', code == 1 and 'more than 1 files' in answer.get('error', ''), answer)

print(f'\n{sum(results)}/{len(results)} checks passed')
sys.exit(0 if all(results) else 1)
