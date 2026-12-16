"""System > Open Files > File watchers (inotify): what a sosreport holds
about inotify, for the "an app took every watch and the others' file
watchers stopped" case. Not a tab of its own: open_files.py counts the
inotify descriptors while it reads the lsof capture and hands them here;
this module adds the limits, the log messages and the Findings.

What a sosreport has:

  sos_commands/kernel/sysctl_-a      fs.inotify.max_user_watches,
                                     max_user_instances, max_queued_events
                                     (the kernel plugin's `sysctl -a`);
                                     proc/sys/fs/inotify/<name> is read first
                                     when a report carries it
  etc/sysctl.conf, etc/sysctl.d/*    where a limit is configured
  the lsof capture                   one line per inotify descriptor
                                     (TYPE a_inode, NAME inotify): the
                                     inotify INSTANCES of each process,
                                     summed per user against
                                     max_user_instances
  proc/slabinfo                      the kernel's inotify_inode_mark objects:
                                     about one per watch, the whole system
                                     together (absent when the allocator
                                     merged the cache into another)
  the journal, var/log/messages*     the messages programs write when
                                     inotify_add_watch() fails with ENOSPC
                                     (the watch limit) or inotify_init()
                                     with EMFILE (the instance limit)

What it does not have: the number of watches of a process or a user. That
is the `inotify wd:` lines of /proc/<pid>/fdinfo/<fd>, which no sos plugin
collects (checked against the sos 4.12 source: neither "fdinfo" nor
"inotify" occurs in it; the process plugin copies status, cpuset, oom_*,
stack and limits of a process, filesys its mountinfo, cgroups its cgroup).
The totals' Finding says so; the Watches in use card's hint gives
LIVE_COMMAND for the live system.

An INSTANCE is one inotify descriptor (inotify_init); a WATCH is one
watched file or directory of an instance (inotify_add_watch). One instance
can hold thousands of watches, so the instances per process say who
watches files, not who holds the watches. The page keeps the two apart
by name: an instance is a WATCHER in everything the user reads (the cards,
the charts, the tables, the Findings); "watches" is the watch count only.

A descriptor inherited across fork() is one instance in the kernel and one
line per process in lsof, so a user's sum is an upper bound. The limits
count per user id (per user namespace since kernel 4.9); lsof prints the
host's ids.

Report content is untrusted text: split and matched by regexes, never
interpreted; the template escapes everything it prints.
"""
import glob
import os
import re

from parsers.findings import finding, human_count, level, sort_findings

from . import kernel_log as kl
from ._common import read_text
from parsers import reportfs

SYSCTL_CAPTURE = 'sos_commands/kernel/sysctl_-a'
PROC_DIR = 'proc/sys/fs/inotify'
SLABINFO = 'proc/slabinfo'
SLAB_NAME = 'inotify_inode_mark'
SYSCTL_CONFIG = ('etc/sysctl.conf', 'etc/sysctl.d/*.conf')

# key, what it limits, the kernel's default
LIMITS = (
    ('max_user_watches', 'watches (watched files and directories) one user may hold, over all of the user\'s watchers', f'{human_count(8192)} before kernel 5.11; since then 1% of the memory, at most {human_count(1048576)}'),
    ('max_user_instances', 'watchers (inotify instances) one user may open', '128'),
    ('max_queued_events', 'events a watcher queues before it drops them (IN_Q_OVERFLOW)', human_count(16384)),
)
WARN_PCT, BAD_PCT = 80, 95

# lsof's NAME of an inotify descriptor: `inotify` under TYPE a_inode (lsof 4.87+; the link of /proc/<pid>/fd without
# its anon_inode: prefix), the whole link when lsof does not know the type
LSOF_NAMES = frozenset(('inotify', 'anon_inode:inotify'))

# the command the page gives for the live system: the watches per process, the most first
LIVE_COMMAND = ("for p in /proc/[0-9]*; do n=$(cat $p/fdinfo/* 2>/dev/null | grep -c '^inotify'); "
                "[ $n -gt 0 ] && echo \"$n $(cat $p/comm)\"; done | sort -rn | head")

MAX_PROCESSES = 2000        # the processes with inotify descriptors the page lists (the most first)
MAX_EVENTS = 200            # the log messages the page lists (the count goes on)
TOP_N = 10

# a log line is looked at twice: it has to speak of inotify at all, then say which limit it hit. A plain "No space
# left on device" or "Too many open files" is a full disk or a descriptor limit and is left alone.
RE_CONTEXT = re.compile(r'inotify|fsnotify|file watchers|directory watch', re.I)
RE_WATCH_LIMIT = re.compile(r'no space left on device|\bENOSPC\b|watch limit reached|file watchers reached|inotify resources exhausted|limit on inotify watches', re.I)
RE_INSTANCE_LIMIT = re.compile(r'too many open files|\bEMFILE\b|limit[^:]{0,60}inotify instances', re.I)
RE_PREFIX = re.compile(r'^(?P<time>[A-Z][a-z]{2}\s+\d{1,2}\s+\d{2}:\d{2}:\d{2}|\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2})\S*\s+\S+\s+(?P<tag>[^:\s\[]+)(?:\[\d+\])?:\s?(?P<msg>.*)$')
KIND_TEXT = {'watches': 'watch limit (ENOSPC)', 'instances': 'watcher limit (EMFILE)'}
LOG_LABELS_SKIPPED = ('dmesg', 'dmesg -T', 'var/log/dmesg', 'var/log/dmesg (rotated)', 'kern.log', 'kern.log (rotated)')   # the kernel does not log either failure

_log_cache = {}


# ---------------------------------------------------------------------------
# the limits
# ---------------------------------------------------------------------------
def _int(text):
    text = (text or '').strip()
    return int(text) if text.isdigit() else None


def read_limits(root):
    """{key: {'value', 'source'}} of the fs.inotify limits the report has: proc/sys/fs/inotify/<key>, else the
    line of `sysctl -a`."""
    out = {}
    for key, _, _ in LIMITS:
        v = _int(read_text(os.path.join(root, PROC_DIR, key), 64))
        if v is not None:
            out[key] = {'value': v, 'source': f'{PROC_DIR}/{key}'}
    if len(out) < len(LIMITS):
        try:
            with reportfs.open(os.path.join(root, SYSCTL_CAPTURE), 'r', encoding='utf-8', errors='replace') as f:
                for line in f:
                    if not line.startswith('fs.inotify.'):
                        continue
                    name, _, value = line.partition('=')
                    key, v = name.strip()[len('fs.inotify.'):], _int(value)
                    if v is not None and key not in out and any(key == k for k, _, _ in LIMITS):
                        out[key] = {'value': v, 'source': SYSCTL_CAPTURE}
        except OSError:
            pass
    return out


def read_configured(root):
    """[{key, value, file}]: the fs.inotify lines of etc/sysctl.conf and etc/sysctl.d (where to change a limit)."""
    out = []
    files = []
    for pattern in SYSCTL_CONFIG:
        files += sorted(reportfs.glob(os.path.join(glob.escape(root), pattern)))
    for path in files[:200]:
        if not reportfs.isfile(path):
            continue
        for line in read_text(path, 1024 * 1024).splitlines():
            line = line.strip()
            if not line.startswith('fs.inotify.'):
                continue
            name, _, value = line.partition('=')
            out.append({'key': name.strip()[:80], 'value': value.strip()[:40], 'file': os.path.relpath(path, root)})
    return out[:50]


def read_marks(root):
    """{'active', 'total'} of the kernel's inotify_inode_mark slab (about one object per watch, every user
    together), or None: no proc/slabinfo, or the cache is not listed (merged into another by the allocator)."""
    try:
        with reportfs.open(os.path.join(root, SLABINFO), 'r', encoding='utf-8', errors='replace') as f:
            for line in f:
                if line.startswith(SLAB_NAME):
                    t = line.split()
                    if len(t) >= 3 and t[0] == SLAB_NAME and t[1].isdigit() and t[2].isdigit():
                        return {'active': int(t[1]), 'total': int(t[2])}
                    return None
    except OSError:
        pass
    return None


# ---------------------------------------------------------------------------
# the log messages
# ---------------------------------------------------------------------------
def classify(line):
    """'watches' / 'instances' for a log line that says an inotify limit was hit, else None."""
    if not RE_CONTEXT.search(line):
        return None
    if RE_WATCH_LIMIT.search(line):
        return 'watches'
    if RE_INSTANCE_LIMIT.search(line):
        return 'instances'
    return None


def scan_logs(root):
    """{'events', 'total', 'watches', 'instances', 'programs', 'sources'}: the messages of the journal captures
    and var/log/messages* that say an inotify limit was hit. A line that sits in several captures (the journal,
    the boot journal, messages) is counted once. Cached while the sources' sizes and times stay the same."""
    sources = [s for s in kl.find_sources(root) if s[1] not in LOG_LABELS_SKIPPED]
    key = tuple((p, s, m) for p, _, s, m in sources)
    hit = _log_cache.get(root)
    if hit and hit[0] == key:
        return hit[1]
    seen, events, programs = set(), [], {}
    counts = {'watches': 0, 'instances': 0}
    for path, _label, _size, _mtime in sources:
        rel = os.path.relpath(path, root)
        for n, line in kl.iter_lines(path):
            kind = classify(line)
            if not kind or line in seen:
                continue
            if len(seen) < 100_000:
                seen.add(line)
            counts[kind] += 1
            m = RE_PREFIX.match(line)
            program = m.group('tag') if m else ''
            programs[program or '?'] = programs.get(program or '?', 0) + 1
            if len(events) < MAX_EVENTS:
                events.append({'time': m.group('time').replace('T', ' ') if m else '', 'program': program, 'message': (m.group('msg') if m else line.strip())[:600],
                               'kind': kind, 'kind_text': KIND_TEXT[kind], 'source': rel, 'line': n})
    result = {'events': events, 'total': counts['watches'] + counts['instances'], 'watches': counts['watches'], 'instances': counts['instances'],
              'programs': [{'name': k, 'count': v} for k, v in sorted(programs.items(), key=lambda kv: (-kv[1], kv[0]))[:10]],
              'sources': [os.path.relpath(p, root) for p, _, _, _ in sources]}
    _log_cache.clear()
    _log_cache[root] = (key, result)
    return result


# ---------------------------------------------------------------------------
# the view's data
# ---------------------------------------------------------------------------
def summarise(root, holders, has_lsof):
    """The File watchers view's data. holders: [{command, pid, user, uid, instances}] from the lsof read (the
    processes with an inotify descriptor); has_lsof: the report has a listing with rows."""
    limits = read_limits(root)
    max_instances = (limits.get('max_user_instances') or {}).get('value')
    max_watches = (limits.get('max_user_watches') or {}).get('value')
    ranked = sorted(holders, key=lambda p: (-p['instances'], p['pid']))
    users = {}
    for p in ranked:
        u = users.setdefault(p['uid'], {'user': p['user'], 'uid': p['uid'], 'instances': 0, 'processes': 0, 'top': p['command'], 'top_pid': p['pid']})
        u['instances'] += p['instances']
        u['processes'] += 1
    for u in users.values():
        u['pct'] = round(100.0 * u['instances'] / max_instances, 1) if max_instances else None
        u['role'] = level(u['pct'], warn=WARN_PCT, bad=BAD_PCT) if u['pct'] is not None else 'muted'
    for p in ranked:
        p['user_pct'] = round(100.0 * p['instances'] / max_instances, 1) if max_instances else None
    programs = {}
    for p in ranked:
        programs[p['command']] = programs.get(p['command'], 0) + p['instances']
    by_program = sorted(programs.items(), key=lambda kv: (-kv[1], kv[0]))
    top = [{'name': p['command'], 'pid': p['pid'], 'user': p['user'], 'count': p['instances']} for p in ranked[:TOP_N]]
    names = {}
    for r in top:
        names[r['name']] = names.get(r['name'], 0) + 1
    for r in top:
        r['label'] = f"{r['name']} ({r['pid']})" if names[r['name']] > 1 else r['name']   # the same name twice: the PID tells them apart
    marks = read_marks(root)
    if marks and max_watches:
        marks['pct'] = round(100.0 * marks['active'] / max_watches, 1)
        marks['role'] = level(marks['pct'], warn=WARN_PCT, bad=BAD_PCT)
    log = scan_logs(root)
    total = sum(p['instances'] for p in ranked)
    out = {
        'has_lsof': bool(has_lsof),
        'limits': [{'key': k, 'name': 'fs.inotify.' + k, 'what': what, 'default': default, 'value': (limits.get(k) or {}).get('value'), 'source': (limits.get(k) or {}).get('source', '')} for k, what, default in LIMITS],
        'has_limits': bool(limits), 'max_user_instances': max_instances, 'max_user_watches': max_watches,
        'configured': read_configured(root),
        'instances': total, 'process_count': len(ranked),
        'processes': ranked[:MAX_PROCESSES], 'processes_cut': max(0, len(ranked) - MAX_PROCESSES),
        'users': sorted(users.values(), key=lambda u: (-u['instances'], str(u['user']))),
        'by_program': [{'name': n, 'count': c} for n, c in by_program[:7]] + ([{'name': 'other', 'count': sum(c for _, c in by_program[7:]), 'other': True}] if len(by_program) > 7 else []),
        'top': top,
        'marks': marks,
        'log': log,
        'live_command': LIVE_COMMAND,
        # the roles of the view's cards, the Findings' own severities (a card's badge and its Finding never disagree)
        'log_role': 'bad' if log['total'] else ('ok' if log['sources'] else 'muted'),
        # max_user_watches is judged by its use (the estimate against the report's own value, the Watches in use
        # card's level), never by the kernel's default; a value without an estimate is shown as it is (info)
        'watches_role': 'muted' if max_watches is None else ((marks or {}).get('role') or 'info'),
        'thresholds': {'warn': WARN_PCT, 'bad': BAD_PCT},
    }
    # something of inotify is in the report: the Findings speak of it (a report without any of it gets no line)
    out['has_data'] = bool(limits or total or log['total'] or marks)
    return out


def ai_context(data):
    """The view for the AI context: the sums, the first of each list."""
    out = dict(data)
    out['processes'] = (data.get('processes') or [])[:50]
    out['log'] = dict(data.get('log') or {}, events=((data.get('log') or {}).get('events') or [])[:20])
    return out


# ---------------------------------------------------------------------------
# the Findings (part of the Open Files strip)
# ---------------------------------------------------------------------------
def _plural(n, word, plural=None):
    return f"{human_count(n)} {word if n == 1 else (plural or word + 's')}"


def _programs(log, kind):
    names = []
    for e in log['events']:
        if e['kind'] == kind and (e['program'] or '?') not in names:
            names.append(e['program'] or '?')
    return ', '.join(names[:4]) + (' …' if len(names) > 4 else '')


def _span(log, kind):
    times = [e['time'] for e in log['events'] if e['kind'] == kind and e['time']]
    if not times:
        return ''
    return f"first {times[0]}, last {times[-1]}" if len(times) > 1 and times[0] != times[-1] else f"at {times[0]}"


def findings(data):
    """The inotify lines of the Open Files strip: the log messages of a limit that was hit (bad), the users near
    max_user_instances, the kernel's watch objects near max_user_watches (80%: warn, 95%: bad, as the view's cards),
    the totals with what a sosreport cannot say (the watches per process). Nothing when the report has nothing of
    inotify."""
    if not data or not data.get('has_data'):
        return []
    out = []
    log = data['log']
    watches, instances = data.get('max_user_watches'), data.get('max_user_instances')
    if log['watches']:
        out.append(finding('bad', f"{_plural(log['watches'], 'log message')}: the inotify watch limit was reached",
                           f"inotify_add_watch() failed with ENOSPC in {_programs(log, 'watches')} ({_span(log, 'watches')}): file watchers stop seeing changes without another sign. "
                           + (f"fs.inotify.max_user_watches is {human_count(watches)}: " if watches else '')
                           + "raise it in /etc/sysctl.d, or find the program that holds the watches on the live system"))
    if log['instances']:
        out.append(finding('bad', f"{_plural(log['instances'], 'log message')}: the inotify watcher limit was reached",
                           f"inotify_init() failed with EMFILE (\"Too many open files\") in {_programs(log, 'instances')} ({_span(log, 'instances')}). "
                           + (f"fs.inotify.max_user_instances is {human_count(instances)}: " if instances else '')
                           + "raise it in /etc/sysctl.d, or see File watchers for the processes that hold the watchers"))
    near = [u for u in data['users'] if u['role'] in ('warn', 'bad')]
    if near:
        worst = 'bad' if any(u['role'] == 'bad' for u in near) else 'warn'
        out.append(finding(worst, f"{_plural(len(near), 'user')} near the inotify watcher limit",
                           ', '.join(f"{u['user']}: {human_count(u['instances'])} of {human_count(instances)} watchers ({u['pct']:g}%), most in {u['top']} (pid {u['top_pid']})" for u in near[:3]) + (' …' if len(near) > 3 else '')
                           + "; at fs.inotify.max_user_instances inotify_init() fails with EMFILE (a watcher is an inotify instance; one inherited across fork counts once in the kernel, once per process here)", count=len(near)))
    marks = data.get('marks')
    if marks and marks.get('role') in ('warn', 'bad'):
        out.append(finding(marks['role'], f"About {human_count(marks['active'])} inotify watches in the kernel, {marks['pct']:g}% of one user's limit",
                           f"proc/slabinfo counts {human_count(marks['active'])} inotify_inode_mark objects (every user together) against fs.inotify.max_user_watches = {human_count(watches)}: "
                           "when one user holds most of them, that user's next inotify_add_watch() fails with ENOSPC. Which process holds them is not in a sosreport"))
    limit_text = ', '.join(f"{lim['key']} {human_count(lim['value'])}" for lim in data['limits'] if lim['value'] is not None)
    missing = "a watcher can hold many watches; how many each holds is not in a sosreport (sos does not collect /proc/<pid>/fdinfo)"
    if data['instances']:
        holders = ', '.join(f"{t['name']} (pid {t['pid']}): {human_count(t['count'])}" for t in data['top'][:3])
        out.append(finding('info', f"{_plural(data['instances'], 'inotify watcher')} in {_plural(data['process_count'], 'process', 'processes')}",
                           f"most: {holders}" + (f"; limits: {limit_text}" if limit_text else '; the limits are not in the report (no sysctl -a capture)') + f"; {missing}"))
    elif limit_text:
        out.append(finding('info', f"inotify limits: {limit_text}", ("no process holds an inotify descriptor in the lsof listing; " if data['has_lsof'] else "no lsof listing to count the watchers from; ") + missing))
    if data['users'] and instances and not near and not log['total']:
        out.append(finding('good', f"No user near the inotify watcher limit ({human_count(instances)})"))
    return sort_findings(out)
