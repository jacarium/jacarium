"""System > Open Files: the `lsof` capture of a sosreport, which process
holds which file.

Captures (the process plugin; the first one with content is read):

  sos_commands/process/lsof_M_-n_-l_-c      sos 4.x: `lsof +M -n -l -c ''`
  sos_commands/process/lsof_-b_M_-n_-l_-c   late sos 3.x: `lsof -b +M -n -l -c ''`
  sos_commands/process/lsof_-b_M_-n_-l      sos 3.x: `lsof -b +M -n -l`
  sos_commands/process/lsof*                any other spelling of the command
  lsof                                      the report root's link to the capture

The listing has one line per open file and easily hundreds of thousands of
them, so it is read as a stream, never as a whole:

  - a line is cut by the header's column positions (lsof right-aligns PID,
    TID, USER, TYPE, DEVICE, SIZE/OFF and NODE under their headers and starts
    NAME under its own), which is what tells an empty TID, TASKCMD, DEVICE or
    SIZE/OFF from the next column; a line that does not sit on the header's
    columns (no header, a pasted listing with collapsed blanks) is cut by
    its tokens instead; a line that is neither is counted as skipped;
  - the columns lsof prints differ by version: `COMMAND PID USER FD ...`
    (lsof 4.82, RHEL 6), with TID (4.87, RHEL 7), with TID and TASKCMD
    (4.91+, RHEL 8 and later), SIZE/OFF as SIZE or OFFSET;
  - a task's lines (the TID column filled) repeat the descriptors of its
    process, so they are counted and left out;
  - each process is summed while reading (the page's Top processes view,
    the charts and the Findings come from the sums);
  - the rows themselves go to a private temporary SQLite database on disk
    (sqlite3.connect(''): deleted when closed, a 16 MiB page cache), which
    serves the Open files view a page at a time, sorted and searched by
    SQL: rows(directory, query) behind POST /sosreport_open_files. The page
    gets its first rows inline and never the whole listing.

USER is a numeric id (`-l`); the report's etc/passwd gives the name.
proc/<pid>/limits, when sos copied it, gives each process's `Max open
files` for the near-the-limit finding.

File watchers (inotify), the page's third view: an inotify descriptor is
one line of the listing (TYPE a_inode, NAME inotify), so the read also
counts each process's inotify instances; inotify.py adds the fs.inotify
limits, the log messages of a limit that was hit and its Findings (and
says what a sosreport lacks: the watches per process).

Report content is untrusted text: it is split and compared, never
interpreted; the search term reaches SQL as a bound parameter only.
"""
import glob
import os
import re
import sqlite3
import threading
from collections import OrderedDict

from parsers.findings import finding, human_bytes, human_count, level, no_data, sort_findings

from . import inotify
from ._common import read_text, report_root
from parsers import reportfs

CAPTURES = (
    'sos_commands/process/lsof_M_-n_-l_-c',
    'sos_commands/process/lsof_-b_M_-n_-l_-c',
    'sos_commands/process/lsof_-b_M_-n_-l',
)
CAPTURE_GLOB = 'sos_commands/process/lsof*'
ROOT_LINK = 'lsof'

MAX_ROWS = 2_000_000        # the rows kept for the Open files view; the sums go on past it
MAX_PROCESSES = 20_000      # the processes the page gets (the ones with the most open files)
MAX_DELETED = 50_000        # the distinct deleted files tracked for the finding
DELETED_SHOWN = 200         # ... and listed on the page, largest first
INLINE_ROWS = 100           # the first page of the Open files view, in the tab's own data
PAGE_SIZES = (50, 100, 250, 500, 1000)
TOP_N = 10

# the type classes of the breakdown (everything else is "other": devices, anonymous inodes, netlink, unknown)
TYPE_CLASS = {'REG': 'reg', 'DIR': 'dir', 'IPv4': 'ipv4', 'IPv6': 'ipv6', 'unix': 'unix', 'FIFO': 'fifo'}
CLASSES = ('reg', 'dir', 'ipv4', 'ipv6', 'unix', 'fifo', 'other')
CLASS_LABELS = {'reg': 'regular file', 'dir': 'directory', 'ipv4': 'IPv4 socket', 'ipv6': 'IPv6 socket', 'unix': 'unix socket', 'fifo': 'pipe / FIFO', 'other': 'other', 'deleted': 'deleted, still open'}
# the chart's colours (the shared palette roles): the deleted files on the warning colour, "other" grey; the fourth
# categorical colour is the warning's amber in both themes, so no type takes it
CLASS_ROLES = {'reg': 'cat1', 'dir': 'cat2', 'ipv4': 'cat3', 'ipv6': 'cat5', 'unix': 'cat6', 'fifo': 'cat7', 'other': 'other', 'deleted': 'warn'}

RE_FD = re.compile(r'^(?:\d+[a-zA-Z\-][a-zA-Z ]?|cwd|rtd|txt|mem|DEL|NOFD|err|jld|ltx|m86|mmap|pd|tr|v86|ctty|twd|L?fp\.|M[a-z0-9]{2})$')
RE_FD_NUM = re.compile(r'^(\d+)(.*)$')
RE_HEADER = re.compile(r'^COMMAND\s+PID\b')
SIZE_HEADERS = ('SIZE/OFF', 'SIZE', 'OFFSET')
DELETED_SUFFIX = ' (deleted)'


# ---------------------------------------------------------------------------
# one line
# ---------------------------------------------------------------------------
def parse_header(line):
    """The header's columns as {name: (start, end)} (None when the line is not an lsof header)."""
    if not RE_HEADER.match(line):
        return None
    cols, pos = {}, 0
    for name in line.split():
        start = line.index(name, pos)
        pos = start + len(name)
        cols['SIZE' if name in SIZE_HEADERS else name] = (start, pos)
    if not all(k in cols for k in ('COMMAND', 'PID', 'FD', 'TYPE', 'NAME')):
        return None
    return cols


def _ending_at(line, end):
    """The token whose last character sits at column end - 1: '' when the column is blank there, None when a
    token runs across the column's end (the line is not on the header's columns)."""
    if end > len(line) or line[end - 1] == ' ':
        return ''
    if end < len(line) and line[end] != ' ':
        return None
    return line[line.rfind(' ', 0, end) + 1:end]


def _by_columns(line, cols):
    """A line cut by the header's columns: (command, pid, tid, user, fd, type, device, size_off, node, name),
    or None when the line does not sit on them."""
    pid = _ending_at(line, cols['PID'][1])
    if not pid or not pid.isdigit():
        return None
    name_at = cols['NAME'][0]
    if len(line) > name_at and (line[name_at - 1] != ' ' or line[name_at] == ' '):
        return None
    ftype = _ending_at(line, cols['TYPE'][1])
    if ftype is None:
        return None
    pid_start = line.rfind(' ', 0, cols['PID'][1]) + 1
    command = line[:pid_start].strip()
    if not command:
        return None
    tid = _ending_at(line, cols['TID'][1]) if 'TID' in cols else ''
    user = _ending_at(line, cols['USER'][1]) if 'USER' in cols else ''
    if tid is None or user is None or (tid and not tid.isdigit()):
        return None
    # FD: what stands between the USER column and the TYPE value (the descriptor, its mode and lock characters)
    fd_from = cols['USER'][1] if 'USER' in cols else cols['PID'][1]
    fd_to = cols['TYPE'][1] - len(ftype) if ftype else cols['TYPE'][0]
    fd = line[fd_from:fd_to].strip()
    if not fd or ' ' in fd.strip():
        return None
    device = _ending_at(line, cols['DEVICE'][1]) if 'DEVICE' in cols else ''
    size_off = _ending_at(line, cols['SIZE'][1]) if 'SIZE' in cols else ''
    node = _ending_at(line, cols['NODE'][1]) if 'NODE' in cols else ''
    if device is None or size_off is None or node is None:
        return None
    return command, pid, tid, user, fd, ftype, device, size_off, node, line[name_at:]


def _by_tokens(line, cols=None):
    """A line cut by its tokens, for a listing without a usable header: the FD token is found by its shape
    after COMMAND PID [TID [TASKCMD]] USER, the name starts at the first token that looks like one."""
    t = line.split()
    if len(t) < 4 or not t[1].isdigit():
        return None
    has_tid = cols is None or 'TID' in cols
    has_taskcmd = cols is None or 'TASKCMD' in cols
    candidates = [3] + ([4] if has_tid else []) + ([5] if has_tid and has_taskcmd else [])
    at = None
    # a task line with its TASKCMD first (a thread named like a descriptor is rarer than a numeric user id)
    if 5 in candidates and len(t) > 5 and t[2].isdigit() and t[4].isdigit() and RE_FD.match(t[5]) and not t[3].isdigit():
        at = 5
    else:
        at = next((i for i in candidates if len(t) > i and RE_FD.match(t[i])), None)
    if at is None:
        return None
    command, pid, user, fd = t[0], t[1], t[at - 1], t[at]
    tid = t[2] if at >= 4 and t[2].isdigit() else ''
    if fd == 'NOFD':
        return command, pid, tid, user, fd, '', '', '', '', ' '.join(t[at + 1:])
    if len(t) <= at + 1:
        return None
    ftype, rest = t[at + 1], t[at + 2:]
    lead = []
    while rest and len(lead) < 3 and not (rest[0][:1] in '/[*(' or ':' in rest[0] or '->' in rest[0] or '=' in rest[0]) and len(rest) > 1:
        lead.append(rest.pop(0))
    device = size_off = node = ''
    digits = []
    for tok in lead:
        if not device and (',' in tok or tok.startswith('0x')) and not size_off and not digits:
            device = tok
        elif tok.startswith('0t') or (tok.startswith('0x') and device):
            size_off = tok
        elif tok.isdigit():
            digits.append(tok)
        else:
            node = tok                                   # TCP, UDP, ROUTE
    if digits and not device and len(digits) + bool(size_off) + bool(node) >= 3:
        device = digits.pop(0)                           # a socket's device is a plain number
    if digits and not size_off and (len(digits) > 1 or node) and fd != 'DEL':
        size_off = digits.pop(0)
    if digits and not node:
        node = digits.pop(0)
    elif digits and not size_off:
        size_off = digits.pop(0)
    return command, pid, tid, user, fd, ftype, device, size_off, node, ' '.join(rest)


def parse_line(line, cols=None):
    """One lsof line as a tuple (command, pid, tid, user, fd, type, device, size_off, node, name), or None for a
    line that is not one (a warning lsof wrote, a cut line)."""
    line = line.rstrip('\r\n')
    if not line.strip():
        return None
    row = _by_columns(line, cols) if cols else None
    return row if row is not None else _by_tokens(line, cols)


def unescape(text):
    r"""lsof writes a blank or a non-printable character of a command as \xNN (a tab as \t): back to the
    character, for the reader (the names of files keep lsof's own form)."""
    if '\\' not in text:
        return text
    text = re.sub(r'\\x([0-9a-fA-F]{2})', lambda m: chr(int(m.group(1), 16)) if 32 <= int(m.group(1), 16) < 127 else m.group(0), text)
    return text.replace('\\t', ' ')


def size_of(size_off):
    """SIZE/OFF as a size in bytes: None for an offset (0t0, 0x1f) or an empty column."""
    return int(size_off) if size_off.isdigit() else None


# ---------------------------------------------------------------------------
# the capture
# ---------------------------------------------------------------------------
def find_capture(root):
    """The lsof capture of a report: the first known path with content, any other sos_commands/process/lsof*,
    then the root's own link (kept only when it resolves inside the report)."""
    candidates = [os.path.join(root, rel) for rel in CAPTURES]
    candidates += sorted(p for p in reportfs.glob(os.path.join(glob.escape(root), CAPTURE_GLOB)) if p not in candidates)
    candidates.append(os.path.join(root, ROOT_LINK))
    real_root = os.path.realpath(root)
    empty = None
    for p in candidates:
        try:
            real = os.path.realpath(p)
            if not reportfs.isfile(real) or os.path.commonpath([real_root, real]) != real_root:
                continue
            if reportfs.getsize(real) > 0:
                return p
            empty = empty or p
        except (OSError, ValueError):
            continue
    return empty


def passwd_names(root):
    """{uid: name} from the report's etc/passwd (lsof -l prints the id)."""
    names = {}
    for line in read_text(os.path.join(root, 'etc', 'passwd'), 4 * 1024 * 1024).splitlines():
        parts = line.split(':')
        if len(parts) >= 3 and parts[2].isdigit() and parts[0] and not parts[0].startswith('#'):
            names.setdefault(parts[2], parts[0])
    return names


RE_LIMIT = re.compile(r'^Max open files\s+(\S+)\s+(\S+)', re.M)


def fd_limit(root, pid):
    """(soft, hard) of proc/<pid>/limits' `Max open files`, or None (sos copies the file for the first
    processes only; `unlimited` is no limit)."""
    m = RE_LIMIT.search(read_text(os.path.join(root, 'proc', str(pid), 'limits'), 8192))
    if not m:
        return None
    soft, hard = (int(v) if v.isdigit() else None for v in m.groups())
    return (soft, hard) if soft else None


def system_handles(root):
    """(allocated, maximum) of the kernel's file handles: proc/sys/fs/file-nr, else fs.file-nr of sysctl -a."""
    text = read_text(os.path.join(root, 'proc', 'sys', 'fs', 'file-nr'), 200).split()
    if len(text) < 3:
        try:
            with reportfs.open(os.path.join(root, 'sos_commands', 'kernel', 'sysctl_-a'), 'r', encoding='utf-8', errors='replace') as f:
                for line in f:
                    if line.startswith('fs.file-nr'):
                        text = line.split('=', 1)[-1].split()
                        break
        except OSError:
            return None
    if len(text) >= 3 and text[0].isdigit() and text[2].isdigit():
        return int(text[0]), int(text[2])
    return None


# ---------------------------------------------------------------------------
# the row store: a private temporary SQLite database per report
# ---------------------------------------------------------------------------
SCHEMA = """CREATE TABLE files (
  id INTEGER PRIMARY KEY, command TEXT, pid INTEGER, user TEXT, uid TEXT, fd TEXT, fd_num INTEGER, type TEXT,
  cls TEXT, device TEXT, size INTEGER, size_off TEXT, node TEXT, name TEXT, deleted INTEGER)"""
ROW_FIELDS = ('command', 'pid', 'user', 'uid', 'fd', 'type', 'device', 'size', 'size_off', 'node', 'name', 'deleted')
# what a column sorts by: real values (a number as a number, an empty value last when ascending)
SORTS = {
    'command': 'command COLLATE NOCASE {d}, pid {d}',
    'pid': 'pid {d}',
    'user': 'user COLLATE NOCASE {d}, pid {d}',
    'fd': 'fd_num IS NULL {d}, fd_num {d}, fd {d}',
    'type': 'type COLLATE NOCASE {d}',
    'size': 'size IS NULL, size {d}',
    'name': 'name COLLATE NOCASE {d}',
}
_STORES = OrderedDict()     # report root -> Store, the two last used
_STORES_LOCK = threading.Lock()
MAX_STORES = 2


class Store:
    def __init__(self, signature):
        self.signature = signature
        self.lock = threading.Lock()
        self.db = sqlite3.connect('', check_same_thread=False, isolation_level=None)
        self.db.execute('PRAGMA journal_mode=OFF')
        self.db.execute('PRAGMA synchronous=OFF')
        self.db.execute('PRAGMA cache_size=-16384')
        self.db.execute(SCHEMA)
        self.db.create_function('rx', 2, _rx, deterministic=True)
        self.summary = None

    def close(self):
        try:
            self.db.close()
        except sqlite3.Error:
            pass


_RX_CACHE = {}


def _rx(pattern, text):
    rx = _RX_CACHE.get(pattern)
    if rx is None:
        _RX_CACHE.clear()
        rx = _RX_CACHE[pattern] = re.compile(pattern, re.I)
    return 1 if rx.search(text or '') else 0


def _signature(path):
    try:
        st = reportfs.stat(path)
        return (path, st.st_mtime_ns, st.st_size)
    except OSError:
        return (path, 0, 0)


def _store_for(directory):
    """The report's store, read from the capture when it is not there (the first load, another worker process's
    load, an evicted report) or when the capture changed."""
    root = report_root(directory)
    path = find_capture(root)
    signature = _signature(path) if path else None
    with _STORES_LOCK:
        store = _STORES.get(root)
        if store is not None and store.signature == signature:
            _STORES.move_to_end(root)
            return store
    store = _read(root, path, signature)
    with _STORES_LOCK:
        old = _STORES.pop(root, None)
        _STORES[root] = store
        evicted = [old] if old is not None else []
        while len(_STORES) > MAX_STORES:
            evicted.append(_STORES.popitem(last=False)[1])
    for s in evicted:
        with s.lock:
            s.close()
    return store


def _new_process(command, pid, uid, user):
    p = {'command': command, 'pid': pid, 'uid': uid, 'user': user, 'total': 0, 'fds': 0, 'deleted': 0, 'deleted_bytes': 0, 'tasks': 0, 'inotify': 0}
    for c in CLASSES:
        p[c] = 0
    return p


def _read(root, path, signature):
    """One pass over the capture: the rows into the store, the sums per process, type and user, the deleted files."""
    store = Store(signature)
    procs, state = {}, {}        # state: pid -> [seen a line without TID, the TID kept instead, the last TID counted]
    names = passwd_names(root)
    by_class = dict.fromkeys(CLASSES + ('deleted',), 0)
    by_user = {}
    deleted = {}                 # (device, node, name) -> [size, holders, first holder]
    counts = {'lines': 0, 'rows': 0, 'kept': 0, 'task_lines': 0, 'skipped': 0, 'fds': 0, 'deleted': 0, 'deleted_untracked': 0}
    cols = None
    has_header = False
    batch = []
    insert = 'INSERT INTO files (command, pid, user, uid, fd, fd_num, type, cls, device, size, size_off, node, name, deleted) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)'
    db = store.db
    if path:
        db.execute('BEGIN')
        with reportfs.open(path, 'r', encoding='utf-8', errors='replace') as f:
            for line in f:
                if line.startswith('COMMAND'):
                    header = parse_header(line.rstrip('\r\n'))
                    if header:
                        cols, has_header = header, True
                        continue
                counts['lines'] += 1
                row = parse_line(line, cols)
                if row is None:
                    if line.strip():
                        counts['skipped'] += 1
                    continue
                command, pid, tid, uid, fd, ftype, device, size_off, node, name = row
                pid = int(pid)
                st = state.get(pid)
                if st is None:
                    st = state[pid] = [False, None, None]
                if tid:
                    # a task's lines repeat its process's descriptors: counted, kept only for a process lsof
                    # listed by its tasks alone (then the first task stands for it)
                    if st[2] != tid:
                        st[2] = tid
                        if pid in procs:
                            procs[pid]['tasks'] += 1
                    if st[0] or (st[1] is not None and st[1] != tid):
                        counts['task_lines'] += 1
                        continue
                    st[1] = tid
                else:
                    st[0] = True
                p = procs.get(pid)
                if p is None:
                    p = procs[pid] = _new_process(unescape(command), pid, uid, names.get(uid, uid))
                    if tid:
                        p['tasks'] = 1
                cls = TYPE_CLASS.get(ftype, 'other')
                size = size_of(size_off)
                is_deleted = 1 if name.endswith(DELETED_SUFFIX) or fd == 'DEL' else 0
                m = RE_FD_NUM.match(fd)
                fd_num = int(m.group(1)) if m else None
                p['total'] += 1
                p[cls] += 1
                if fd_num is not None:
                    p['fds'] += 1
                    counts['fds'] += 1
                    if name in inotify.LSOF_NAMES:
                        p['inotify'] += 1                # one inotify instance (File watchers)
                counts['rows'] += 1
                by_user[p['user']] = by_user.get(p['user'], 0) + 1
                if is_deleted:
                    p['deleted'] += 1
                    counts['deleted'] += 1
                    by_class['deleted'] += 1
                    if fd != 'DEL':
                        key = (device, node, name)
                        d = deleted.get(key)
                        if d is None:
                            if len(deleted) < MAX_DELETED:
                                # a file on a device with major 0 lives in memory or on a virtual filesystem (tmpfs, memfd)
                                deleted[key] = [size or 0, 1, pid, device.startswith('0,') or name.startswith('/memfd:')]
                                p['deleted_bytes'] += size or 0
                            else:
                                counts['deleted_untracked'] += 1
                        else:
                            d[1] += 1
                            if size and size > d[0]:
                                d[0] = size
                else:
                    by_class[cls] += 1
                if counts['kept'] < MAX_ROWS:
                    counts['kept'] += 1
                    batch.append((p['command'], pid, p['user'], uid, fd, fd_num, ftype, cls, device, size, size_off, node, name, is_deleted))
                    if len(batch) >= 5000:
                        db.executemany(insert, batch)
                        batch = []
        if batch:
            db.executemany(insert, batch)
        db.execute('COMMIT')
    store.summary = _summarise(root, path, has_header, procs, by_class, by_user, deleted, counts)
    return store


def _summarise(root, path, has_header, procs, by_class, by_user, deleted, counts):
    ranked = sorted(procs.values(), key=lambda p: (-p['total'], p['pid']))
    limits = 0
    for p in ranked[:MAX_PROCESSES]:
        lim = fd_limit(root, p['pid']) if path else None
        p['limit'] = lim[0] if lim else None
        p['limit_pct'] = round(100.0 * p['fds'] / lim[0], 1) if lim else None
        limits += 1 if lim else 0
    # the same basename twice among the top: the PID tells them apart
    top = [{'name': p['command'], 'pid': p['pid'], 'user': p['user'], 'count': p['total'], 'fds': p['fds'], 'deleted': p['deleted']} for p in ranked[:TOP_N] if p['total']]
    seen = {}
    for r in top:
        seen[r['name']] = seen.get(r['name'], 0) + 1
    for r in top:
        r['label'] = f"{r['name']} ({r['pid']})" if seen[r['name']] > 1 else r['name']
    files = sorted(({'name': k[2], 'device': k[0], 'node': k[1], 'size': v[0], 'holders': v[1], 'pid': v[2], 'command': procs[v[2]]['command'], 'virtual': v[3]} for k, v in deleted.items()),
                   key=lambda d: (-d['size'], d['name']))
    users = sorted(by_user.items(), key=lambda kv: (-kv[1], kv[0]))
    return {
        'source': os.path.relpath(path, root) if path else '',
        'has_header': has_header,
        'counts': dict(counts, processes=len(procs), limits=limits, deleted_files=len(deleted), deleted_on_disk=sum(1 for d in files if not d['virtual']),
                       deleted_bytes=sum(d['size'] for d in files if not d['virtual']), deleted_virtual_bytes=sum(d['size'] for d in files if d['virtual'])),
        'by_type': [{'key': c, 'label': CLASS_LABELS[c], 'count': by_class[c], 'role': CLASS_ROLES[c]} for c in CLASSES + ('deleted',) if by_class[c]],
        'by_user': [{'name': u, 'count': n} for u, n in users[:10]] + ([{'name': 'other', 'count': sum(n for _, n in users[10:]), 'other': True}] if len(users) > 10 else []),
        'top': top,
        'types': sorted({c for p in procs.values() for c in CLASSES if p[c]}, key=CLASSES.index),
        'processes': ranked[:MAX_PROCESSES],
        'processes_cut': max(0, len(ranked) - MAX_PROCESSES),
        'deleted_files': files[:DELETED_SHOWN],
        'handles': system_handles(root) if path else None,
        # the processes with an inotify descriptor, every one of them (not only the listed MAX_PROCESSES)
        'inotify_holders': [{'command': p['command'], 'pid': p['pid'], 'user': p['user'], 'uid': p['uid'], 'instances': p['inotify']} for p in ranked if p['inotify']],
    }


# ---------------------------------------------------------------------------
# the Open files view: a page of rows
# ---------------------------------------------------------------------------
def _query(store, q):
    """One page: {rows, total, page, page_size, sort, dir}. q: page, page_size, sort, dir, search, pid, type
    (a type as lsof names it), cls (a class of the breakdown), deleted. Everything from the client is validated
    here; values reach SQL as parameters, column names only from SORTS."""
    q = q if isinstance(q, dict) else {}
    try:
        page_size = int(q.get('page_size') or INLINE_ROWS)
    except (TypeError, ValueError):
        page_size = INLINE_ROWS
    page_size = min(max(page_size, 1), max(PAGE_SIZES))
    try:
        page = max(1, int(q.get('page') or 1))
    except (TypeError, ValueError):
        page = 1
    sort = q.get('sort') if q.get('sort') in SORTS else 'size'
    direction = 'ASC' if str(q.get('dir') or '').lower() == 'asc' else 'DESC'
    where, args = [], []
    pid = q.get('pid')
    if pid not in (None, ''):
        try:
            where.append('pid = ?')
            args.append(int(pid))
        except (TypeError, ValueError):
            where.pop()
            where.append('0')
    ftype = q.get('type')
    if isinstance(ftype, str) and ftype:
        where.append('type = ?')
        args.append(ftype[:64])
    cls = q.get('cls')
    if cls in CLASSES:
        where.append('cls = ?')
        args.append(cls)
    if q.get('deleted') is True:
        where.append('deleted = 1')
    search = q.get('search')
    search_error = ''
    if isinstance(search, str) and search.strip():
        search = search.strip()[:500]
        hay = "(command || ' ' || pid || ' ' || user || ' ' || fd || ' ' || type || ' ' || name)"
        if re.search(r'[\\^$.|?*+()\[\]{}]', search):
            try:
                re.compile(search)
                where.append(f'rx(?, {hay})')
                args.append(search)
            except re.error:
                search_error = 'not a regular expression: searched as text'
        if not where or (where[-1] != f'rx(?, {hay})'):
            where.append(f'instr(lower({hay}), lower(?)) > 0')
            args.append(search)
    clause = (' WHERE ' + ' AND '.join(where)) if where else ''
    order = SORTS[sort].format(d=direction)
    with store.lock:
        total = store.db.execute('SELECT COUNT(*) FROM files' + clause, args).fetchone()[0]
        pages = max(1, -(-total // page_size))
        page = min(page, pages)
        cur = store.db.execute(f"SELECT {', '.join(ROW_FIELDS)} FROM files{clause} ORDER BY {order}, id LIMIT ? OFFSET ?", args + [page_size, (page - 1) * page_size])
        rows = [dict(zip(ROW_FIELDS, r)) for r in cur.fetchall()]
    out = {'rows': rows, 'total': total, 'all': store.summary['counts']['kept'], 'page': page, 'page_size': page_size, 'sort': sort, 'dir': direction.lower()}
    if search_error:
        out['note'] = search_error
    return out


def rows(directory, query=None):
    """A page of the Open files view for POST /sosreport_open_files."""
    return _query(_store_for(directory), query)


# ---------------------------------------------------------------------------
# the tab
# ---------------------------------------------------------------------------
def parse(directory):
    store = _store_for(directory)
    result = dict(store.summary)
    # File watchers: the limits and the log messages are read here (cached by their own files), not with the listing
    result['inotify'] = inotify.summarise(report_root(directory), [dict(h) for h in result.pop('inotify_holders')], bool(result['source'] and result['counts']['rows']))
    result['page_sizes'] = list(PAGE_SIZES)
    result['first_page'] = _query(store, {}) if result['source'] else {'rows': [], 'total': 0, 'all': 0, 'page': 1, 'page_size': INLINE_ROWS, 'sort': 'size', 'dir': 'desc'}
    result['findings'] = findings_for(result)
    return result


def ai_context(data):
    """What of the tab is AI context: the sums and the findings, the top of each list, never the page of rows."""
    out = {k: v for k, v in data.items() if k not in ('first_page', 'processes', 'deleted_files', 'page_sizes')}
    if data.get('inotify'):
        out['inotify'] = inotify.ai_context(data['inotify'])
    out['processes'] = (data.get('processes') or [])[:50]
    out['deleted_files'] = (data.get('deleted_files') or [])[:50]
    return out


def _plural(n, word, plural=None):
    return f"{human_count(n)} {word if n == 1 else (plural or word + 's')}"


def findings_for(data):
    """The Findings strip: no capture (info); the deleted files still open with the disk space they hold (the
    "disk full but no file to blame" case; linked to Disk Usage), the processes near their descriptor limit when
    the report has proc/<pid>/limits, the top processes, the totals, what was left out; then the File watchers
    lines (inotify.findings: also for a report without a listing, from its limits and its logs)."""
    watchers = inotify.findings(data.get('inotify'))
    looked = list(CAPTURES) + [CAPTURE_GLOB, ROOT_LINK]
    if not data.get('source'):
        return sort_findings([no_data('No lsof listing in this report', looked, 'sos ran without the process plugin, or lsof was not installed on the host')] + watchers)
    c = data['counts']
    if not c['rows']:
        reason = 'the capture is empty (lsof timed out or printed nothing)' if not c['lines'] else f"none of its {human_count(c['lines'])} lines is an lsof row"
        return sort_findings([no_data('No open file in the lsof listing', [data['source']], reason)] + watchers)
    out = []
    held, files = c['deleted_bytes'], data.get('deleted_files') or []
    on_disk = [d for d in files if not d['virtual']]
    if on_disk:
        names = ', '.join(f"{d['name'][:-len(DELETED_SUFFIX)]} ({human_bytes(d['size'])}, {d['command']} pid {d['pid']})" for d in on_disk[:3])
        out.append(finding('warn' if held >= 1024 ** 3 else 'info',
                           f"{_plural(c['deleted_on_disk'], 'deleted file')} still open, holding {human_bytes(held)} on disk",
                           "space df counts and du cannot find, freed only when the process closes the file or exits: " + names + (' …' if len(on_disk) > 3 else ''),
                           tab='disk', sub_tab='disk_usage', count=c['deleted_on_disk']))
    virtual = [d for d in files if d['virtual']]
    if virtual and c['deleted_virtual_bytes']:
        out.append(finding('info', f"{_plural(len(virtual), 'deleted file')} still open in memory-backed filesystems ({human_bytes(c['deleted_virtual_bytes'])})",
                           'memfd, tmpfs and shared memory (device major 0): memory, not disk space'))
    near = sorted((p for p in data['processes'] if p.get('limit_pct') is not None and level(p['limit_pct'], warn=80, bad=95) != 'ok'), key=lambda p: -p['limit_pct'])
    if near:
        worst = level(near[0]['limit_pct'], warn=80, bad=95)
        out.append(finding(worst, f"{_plural(len(near), 'process', 'processes')} near the open-files limit",
                           ', '.join(f"{p['command']} (pid {p['pid']}): {human_count(p['fds'])} of {human_count(p['limit'])} descriptors, {p['limit_pct']:g}%" for p in near[:3]) + (' …' if len(near) > 3 else '')
                           + '; at the limit open() and accept() fail with EMFILE', count=len(near)))
    top = data['top'][:3]
    detail = 'most open files: ' + ', '.join(f"{t['name']} (pid {t['pid']}): {human_count(t['count'])}" for t in top)
    detail += f"; {human_count(c['fds'])} are descriptors, the rest working directories, program text and mapped files"
    if data.get('handles'):
        # fs.file-max at its ceiling (2^63 - 1 since kernel 5.x) is no limit worth printing
        detail += f"; the kernel had {human_count(data['handles'][0])} file handles allocated" + (f" of {human_count(data['handles'][1])}" if data['handles'][1] < 2 ** 62 else '')
    out.append(finding('info', f"{_plural(c['rows'], 'open file')} in {_plural(c['processes'], 'process', 'processes')}", detail))
    left = []
    if c['task_lines']:
        left.append(f"{_plural(c['task_lines'], 'line')} of tasks (threads repeat their process's descriptors)")
    if c['skipped']:
        left.append(f"{human_count(c['skipped'])} " + ('line that is not an lsof row' if c['skipped'] == 1 else 'lines that are not lsof rows'))
    if c['rows'] > c['kept']:
        left.append(f"the Open files view lists the first {human_count(c['kept'])} rows (the sums cover all)")
    if data.get('processes_cut'):
        left.append(f"the {human_count(MAX_PROCESSES)} processes with the most open files are listed")
    if left:
        out.append(finding('info', 'Left out of the listing', '; '.join(left)))
    if c['limits'] and not near:
        out.append(finding('good', f"No process near its open-files limit among the {human_count(c['limits'])} with a captured limit"))
    return sort_findings(out + watchers)
