"""Every read of a report's content, kept inside the report.

A report (a sosreport, a must-gather) is a directory somebody else produced, and it may hold symbolic links. A link
whose target lies inside the report is ordinary (a sosreport's root links - `lsof`, `ps`, `uptime` - point into
sos_commands, var/log/containers points into var/log/pods); a link whose target lies OUTSIDE it would make a parser
show a file of the machine the backend runs on as if it were the report's. On a server, where the shared reports
tree is read by every signed-in user, that is another user's or the server's own file.

So the parsers do not call open(), os.listdir(), os.walk(), os.scandir(), glob.glob(), os.stat() or os.path.isfile
/ isdir / exists / getsize / getmtime on a report path: they call the functions of this module, which do the same
after one check - the path's real path (every link resolved) must be the report's real root or lie under it.

    the report      the directory the client picked (backend/log_viewer.py resolves it, then enter()s it); its
                    real path is the root. Not the nested data directory a parser derives from it: a link from
                    there to a sibling inside what the user picked stays inside.
    refused read    open(), the compressed openers, stat(), getsize() and getmtime() raise OutsideReport, a
                    PermissionError: the parsers' own `except OSError` treats the file as unreadable, the same as
                    a file without read permission.
    refused test    isfile() / isdir() / exists() answer False.
    listings        listdir() / scandir() / walk() refuse a directory that is outside (OutsideReport for the first
                    two, nothing walked for the third); glob() drops every match that is outside. A link out of the
                    report is still NAMED in the listing of the directory that holds it - its name is the report's
                    own content, and the Log Viewer lists such a log as unavailable - but it is not a file, not a
                    directory, and nothing is read or listed through it.

Which report: a context variable, set per request by the Diagnostics blueprint (backend/log_viewer.py) -
deny() before every request, enter(directory) once the client's directory is resolved, leave() when the request
is over - so a route that reads before it resolved a directory reads nothing. A streamed answer reads after its
view returned: its generator enters the report itself. A thread started for a request copies the request's context
(bind()); the worker processes of parsers/parallel.py are started with the scope of the run that starts them. With
no scope at all - a parser called directly: the command line, a test - nothing is checked and every function here
is the plain one.

A new parser reads a report through these functions too (tests/report_symlink_containment.test.py fails on a
parser that calls open() or os.listdir() itself). What stays plain: os.path.islink, os.lstat and os.path.realpath,
which say what a path of the report is without following it out.

The check is the same on the desktop and on a server: a report is untrusted content on both.
"""
import builtins
import contextlib
import contextvars
import glob as _glob
import os

_DENY = '\0deny'          # a scope that holds nothing: every read is refused
_scope = contextvars.ContextVar('jacarium_report_scope', default=None)


class OutsideReport(PermissionError):
    """A path of a report that resolves outside the report: not read, not listed."""

    def __init__(self, path):
        super().__init__(13, 'Outside the report (a symbolic link leaves it)', str(path))


class _Scope:
    __slots__ = ('root', 'dirs')

    def __init__(self, root):
        self.root = root      # the report's real path, or _DENY
        self.dirs = {}        # directory as the parsers spell it -> its real path (links resolved once per scope)


def enter(directory):
    """Every read of this context from here on stays inside `directory` (its real path)."""
    _scope.set(_Scope(os.path.realpath(directory)))


def deny():
    """Every read of this context from here on is refused, until enter()."""
    _scope.set(_Scope(_DENY))


def leave():
    """No scope: nothing is checked."""
    _scope.set(None)


def current():
    """The scope as a value another process can be started with (restore()): the root's real path, or None."""
    scope = _scope.get()
    return scope.root if scope else None


def restore(token):
    """The scope current() described."""
    _scope.set(_Scope(token) if token else None)


@contextlib.contextmanager
def report(directory):
    """`with reportfs.report(directory):` - the scope of one report, the previous scope back afterwards."""
    token = _scope.set(_Scope(os.path.realpath(directory)))
    try:
        yield
    finally:
        _scope.reset(token)


def bind(func):
    """`func` as a callable that runs in a copy of the caller's context: a thread's target keeps the report scope."""
    ctx = contextvars.copy_context()
    return lambda *args, **kwargs: ctx.run(func, *args, **kwargs)


def _within(real, root):
    return real == root or real.startswith(root if root.endswith(os.sep) else root + os.sep)


def _real(scope, path):
    """The real path of `path`. The directory part is resolved once per scope; the last component costs one lstat
    (a plain file's real path is its real directory plus its name)."""
    path = os.fspath(path)
    if isinstance(path, bytes):
        path = os.fsdecode(path)
    head, name = os.path.split(path)
    if not name or name in ('.', '..') or os.pardir in head.split(os.sep):
        return os.path.realpath(path)          # `link/..` is not what the text says: no shortcut
    real_head = scope.dirs.get(head)
    if real_head is None:
        real_head = scope.dirs[head] = os.path.realpath(head or os.curdir)
    full = os.path.join(real_head, name)
    return os.path.realpath(full) if os.path.islink(full) else full


def inside(path):
    """Whether `path` resolves inside the report of the current scope (True with no scope)."""
    scope = _scope.get()
    if scope is None:
        return True
    if scope.root == _DENY:
        return False
    try:
        return _within(_real(scope, path), scope.root)
    except (OSError, ValueError):
        return False


def check(path):
    """`path`, or OutsideReport."""
    if not inside(path):
        raise OutsideReport(path)
    return path


# ---------------------------------------------------------------- reads

def open(path, *args, **kwargs):   # noqa: A001 - the parsers' open()
    return builtins.open(check(path), *args, **kwargs)


def gzip_open(path, *args, **kwargs):
    import gzip          # the compressors are imported by the first read that needs one
    return gzip.open(check(path), *args, **kwargs)


def lzma_open(path, *args, **kwargs):
    import lzma
    return lzma.open(check(path), *args, **kwargs)


def bz2_open(path, *args, **kwargs):
    import bz2
    return bz2.open(check(path), *args, **kwargs)


# ---------------------------------------------------------------- tests

def isfile(path):
    return os.path.isfile(path) and inside(path)


def isdir(path):
    return os.path.isdir(path) and inside(path)


def exists(path):
    return os.path.exists(path) and inside(path)


def stat(path):
    """os.stat() of a path inside the report (the size and the times of a file outside are not the report's)."""
    return os.stat(check(path))


def getsize(path):
    return os.path.getsize(check(path))


def getmtime(path):
    return os.path.getmtime(check(path))


# ---------------------------------------------------------------- listings

def listdir(path):
    """os.listdir() of a directory inside the report."""
    return os.listdir(check(path))


def scandir(path):
    """os.scandir() of a directory inside the report."""
    return os.scandir(check(path))


def walk(top, topdown=True, onerror=None, followlinks=False):
    """os.walk() from a directory inside the report. With followlinks, a directory link that leaves the report is
    named in its parent's directories and not entered."""
    scoped = _scope.get() is not None
    if scoped and not inside(top):
        if onerror is not None:
            onerror(OutsideReport(top))
        return
    for dirpath, dirnames, filenames in os.walk(top, topdown=topdown, onerror=onerror, followlinks=followlinks):
        if scoped and followlinks:
            if topdown:
                # in place: os.walk enters what is left
                dirnames[:] = [d for d in dirnames if inside(os.path.join(dirpath, d))]
            elif not inside(dirpath):
                continue          # bottom-up cannot prune: what was reached through a link out is dropped
        yield dirpath, dirnames, filenames


def glob(pattern, *, recursive=False):
    """glob.glob() without the matches that resolve outside the report: a link out of it, and everything under a
    directory link out of it."""
    found = _glob.glob(pattern, recursive=recursive)
    if _scope.get() is None:
        return found
    return [p for p in found if inside(p)]
