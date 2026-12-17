"""Security > SELinux & Audit of a sosreport: whether the host's own controls are on, and what they recorded
(checks A1-A15).

Read: sestatus (sos_commands/selinux/sestatus, sestatus_-b) and etc/selinux/config; auditctl -s and -l
(sos_commands/auditd) and the process listing for auditd; the audit log - var/log/audit/audit.log and its rotated
files - once, as a stream, into counters by record type, source domain, account and address (bounded; sos's
ausearch capture stands in for the AVC denials when the log is not in the report).

A9 and A10 (the secret files): the same pass over the audit log keeps, per program, when it last touched each kind of
secret file (SECRET_KINDS - the files Microsoft's hunting query for ARTEX activity names, 2026-11-25); three kinds
within ten minutes are listed. An event's records share an id: its PATH records say which files, its SYSCALL record
which program (exe), under which uid and login uid. Only the kind of a file is kept, never its path. What the audit
log can show depends on the rules: A10 reads them (auditctl -l, else the rule files sos copies) for the watches on
the account files that the CIS benchmark asks for - which record writes, not reads, and the check says so.

A11 to A15 (what the audit log recorded), from the same pass - the log is never read twice:

    A11  commands: the EXECVE record of an event (its arguments a0..aN, each quoted or written in hex, a long one in
         pieces a0[0], a0[1]) and sudo's USER_CMD record (cmd=, quoted or hex) through the patterns that make a job or
         a process suspicious (sec_persistence.suspicious). A command line is never kept or shown: the program's name
         and the reason it matched are (an argument can hold a password).
    A12  kernel modules: the KERN_MODULE record (name=) of an event whose SYSCALL record is init_module or
         finit_module. The numbers differ by architecture (MODULE_CALLS: read in audit-userspace's lib/*_table.h); the
         arch= field says which table applies.
    A13  the clock: TIME_INJOFFSET (the clock was stepped; sec= and nsec= are the step) and TIME_ADJNTPVAL (an NTP
         value was adjusted) records, and successful settimeofday / clock_settime / stime calls (TIME_CALLS). A time
         service doing its work (TIME_SERVICES) is counted in the note, not listed.
    A14  the rule keys: per key= of the SYSCALL records, how many events, by which programs and login uids - a review
         aid, at most KEYS_MAX keys with KEY_TOP_MAX programs and login uids each.
    A15  gaps: DAEMON_ABORT, DAEMON_ERR and a DAEMON_END that systemd did not send, the "lost" counter of auditctl -s,
         and the kernel's own complaints in dmesg (kernel/audit.c: "audit: audit_lost=", "audit: backlog limit
         exceeded", "audit: rate limit exceeded", "audit: audit_backlog=").

The account records (ADD_USER, DEL_USER, USER_MGMT, ADD_GROUP, DEL_GROUP, GRP_MGMT - the formats of libaudit's
audit_log_acct_message, as shadow-utils calls it) are collected in the same pass and judged by L6 on Logins &
Accounts, beside the lines of the secure log: one check, two sources, so a change is counted once.

Not judged: whether the audit rules cover what a site's policy asks for beyond that (only that there are some, and
the five account files), the SELinux policy's content (booleans, modules, file contexts)."""
import os
import re
import time

from parsers.findings import human_count

from . import _seccheck as sc
from .sec_persistence import processes, suspicious

SUB = 'sec_selinux'
PAGE = sc.checks_page(SUB, 'SELinux & Audit checks')
SESTATUS = ('sos_commands/selinux/sestatus', 'sos_commands/selinux/sestatus_-b', 'sos_commands/selinux/sestatus_-v', 'sestatus')
AUDIT_LOGS = 'var/log/audit/audit.log*'
AUSEARCH = 'sos_commands/auditd/ausearch_*', 'sos_commands/selinux/ausearch_*'
AUDIT_FILES_MAX = 12
AUTH_FAILURES = 20
TRACK_MAX = 5000
RE_TYPE = re.compile(r'^type=(\w+)')
RE_AVC = re.compile(r'avc:\s+denied\s+\{ ([^}]*)\}.*?scontext=[^:\s]+:[^:\s]+:([^:\s]+).*?tclass=(\w+)')
RE_COMM = re.compile(r'\bcomm="?([^"\s]+)')
RE_ACCT = re.compile(r'\bacct="?([^"\s]+)')
RE_ADDR = re.compile(r'\baddr=([^\s\']+)')
RE_AUID = re.compile(r'\bauid=(\S+)')


def _viewer(term):
    """The audit log and its rotations in the Log Viewer, searched for `term`: a record type by its bare name - the
    viewer shows a record as "[EXECVE] argc=2 ...", so "type=EXECVE" is in no line it searches."""
    return [sc.log_action('Open the audit log', sc.AUDIT_LOG, term, 'the audit log and its rotated files')]


# the term of each check: the records it read
AUDIT_TERMS = {'A2': 'avc', 'A5': 'ANOM_', 'A6': 'USER_AUTH,USER_LOGIN', 'A7': 'CONFIG_CHANGE', 'A8': 'MAC_STATUS', 'A9': 'PATH',
               'A11': 'EXECVE', 'A12': 'KERN_MODULE', 'A13': 'TIME_', 'A14': 'key=', 'A15': 'DAEMON_'}
ACTIONS = {cid: _viewer(term) for cid, term in AUDIT_TERMS.items()}

# ---- A9: secret files in the audit log
SECRET_WINDOW = 600         # seconds: the ten minutes of Microsoft's query
SECRET_KINDS_MIN = 3        # kinds of secret files within the window
UNSET_IDS = ('4294967295', '-1', 'unset')
RE_EVENT = re.compile(r'msg=audit\((\d+)(?:\.\d+)?:(\d+)\)')
RE_PATH_NAME = re.compile(r'\bname=(?:"([^"]*)"|(\S+))')
RE_EXE = re.compile(r'\bexe="?([^"\s]+)')
RE_UID = re.compile(r'\suid=(\S+)')
# ---- A10: the account files of the CIS recommendation (its rules of ComplianceAsCode: audit_rules_usergroup_modification_*)
IDENTITY_FILES = ('/etc/passwd', '/etc/shadow', '/etc/group', '/etc/gshadow', '/etc/security/opasswd')
AUDIT_RULES_LIVE = 'sos_commands/auditd/auditctl_-l'
AUDIT_RULE_FILES = ('etc/audit/audit.rules', 'etc/audit/rules.d/*.rules')


# ---- A11: commands (EXECVE, USER_CMD)
RE_ARG = re.compile(r'\ba(\d+)(?:\[\d+\])?=(?:"([^"]*)"|([0-9A-Fa-f]+)(?=\s|$))')
RE_CMD = re.compile(r'\bcmd=(?:"([^"]*)"|([0-9A-Fa-f]+)(?=\s|$))')
COMMAND_MAX = 4096          # characters of a command line that are matched: the rest is not kept
WHY_CACHE_MAX = 20000       # distinct command lines whose verdict is remembered while the log is read
# ---- A12, A13: system calls by architecture. arch= of a SYSCALL record (include/uapi/linux/audit.h: the ELF machine
# with the 64-bit and little-endian bits) -> the table; the numbers were read in audit-userspace's lib/x86_64_table.h,
# aarch64_table.h, i386_table.h, ppc_table.h and s390x_table.h.
ARCHES = {'c000003e': 'x86_64', 'c00000b7': 'aarch64', '40000003': 'i386', 'c0000015': 'ppc64', '80000015': 'ppc64', '80000016': 's390x'}
MODULE_CALLS = {'x86_64': {'175': 'init_module', '313': 'finit_module', '176': 'delete_module'},
                'aarch64': {'105': 'init_module', '273': 'finit_module', '106': 'delete_module'},
                'i386': {'128': 'init_module', '350': 'finit_module', '129': 'delete_module'},
                'ppc64': {'128': 'init_module', '353': 'finit_module', '129': 'delete_module'},
                's390x': {'128': 'init_module', '344': 'finit_module', '129': 'delete_module'}}
# the calls that set the clock (adjtimex and clock_adjtime also only read it: they count when a TIME_ record follows)
TIME_CALLS = {'x86_64': {'164': 'settimeofday', '227': 'clock_settime'},
              'aarch64': {'170': 'settimeofday', '112': 'clock_settime'},
              'i386': {'25': 'stime', '79': 'settimeofday', '264': 'clock_settime', '404': 'clock_settime64'},
              'ppc64': {'25': 'stime', '79': 'settimeofday', '245': 'clock_settime', '404': 'clock_settime64'},
              's390x': {'79': 'settimeofday', '259': 'clock_settime'}}
# what a clock is kept right by: their adjustments are the clock working, not someone changing it
TIME_SERVICES = ('chronyd', 'ntpd', 'systemd-timesyncd', 'ptp4l', 'phc2sys', 'timemaster', 'ntpdate', 'sntp', 'vmtoolsd', 'hwclock')
RE_SYSCALL_NR = re.compile(r'\bsyscall=(\S+)')
RE_ARCH = re.compile(r'\barch=(\S+)')
RE_KEY = re.compile(r'\bkey=(?:"([^"]*)"|(\S+))')
RE_MODULE = re.compile(r'\bname=(?:"([^"]*)"|(\S+))')
RE_OFFSET = re.compile(r'\bsec=(-?\d+) nsec=(-?\d+)')
RE_PID = re.compile(r'\bpid=(\S+)')
RE_OP = re.compile(r'''\bop=(.+?)(?= (?:acct|id|grp|exe|auid|uid|ses|pid|subj|res|old-\w+|new-\w+)=|'|$)''')
RE_GRP = re.compile(r'\bgrp=(?:"([^"]*)"|(\S+))')
RE_ACCT_VALUE = re.compile(r'\bacct=(?:"([^"]*)"|(\S+))')
RE_ID = re.compile(r'\sid=(\d+)')
KEYS_MAX = 200              # rule keys summarised (A14)
KEY_TOP_MAX = 50            # programs and login uids counted per key
KEY_NAME_MAX = 60
DAEMON_MAX = 50             # daemon records kept (A15)
# ---- the account records L6 judges (Logins & Accounts): the type says whether the subject is an account or a group
ACCOUNT_TYPES = {'ADD_USER': 'Account', 'DEL_USER': 'Account', 'USER_MGMT': 'Account', 'ADD_GROUP': 'Group', 'DEL_GROUP': 'Group', 'GRP_MGMT': 'Group'}
DMESG = ('sos_commands/kernel/dmesg', 'sos_commands/kernel/dmesg_-T', 'var/log/dmesg')
AUDIT_STATUS = 'sos_commands/auditd/auditctl_-s'


def _unhex(raw):
    """What an audit field written without quotes holds: the kernel and libaudit write a value with a space, a quote
    or a control character in hex, and (null) for none."""
    if raw == '(null)':
        return ''
    if len(raw) % 2 == 0 and len(raw) >= 2 and re.fullmatch(r'[0-9A-Fa-f]+', raw):
        try:
            return bytes.fromhex(raw).decode('utf-8', 'replace')
        except ValueError:
            return raw
    return raw


def _value(match):
    """A field matched as ("quoted", bare): the quoted text, else the bare one decoded from hex."""
    if not match:
        return ''
    return match.group(1) if match.group(1) is not None else _unhex(match.group(2))


def program_of(command):
    """The name a command line is shown by - its program, never its arguments: the first word's file name."""
    words = command.split()
    return (os.path.basename(words[0]) or words[0])[:60] if words else '?'


def secret_kind(path):
    """The kind of secret file a path is ('' when it is none): the files Microsoft's query lists that a Linux host
    has. The three SSH key names are one kind - an ssh client opens each of them on every connection, so counting
    them apart would list every use of ssh. web.config (IIS) is left out."""
    base = path.rsplit('/', 1)[-1]
    if path == '/etc/shadow':
        return '/etc/shadow'
    if base == '.env' or base.startswith('.env.'):
        return '.env'
    if base in ('id_rsa', 'id_ecdsa', 'id_ed25519'):
        return 'an SSH private key'
    if base in ('.git-credentials', '.pgpass', '.my.cnf', 'wp-config.php', 'appsettings.json'):
        return base
    for tail in ('.aws/credentials', '.kube/config'):
        if path == tail or path.endswith('/' + tail):
            return tail
    return '.azure/' if '/.azure/' in path or path.startswith('.azure/') else ''


def _path_name(line):
    """The file a PATH record names ('' when it names none); a name with unusual characters is written in hex."""
    m = RE_PATH_NAME.search(line)
    if not m:
        return ''
    if m.group(1) is not None:
        return m.group(1)
    raw = m.group(2)
    if raw == '(null)':
        return ''
    if len(raw) % 2 == 0 and len(raw) >= 4 and re.fullmatch(r'[0-9A-Fa-f]+', raw):
        try:
            return bytes.fromhex(raw).decode('utf-8', 'replace')
        except ValueError:
            return raw
    return raw


def _secret_event(s, ts, syscall, kinds):
    """One audit event that touched secret files: remembered per program (exe, login uid, uid)."""
    exe, comm, auid, uid = RE_EXE.search(syscall), RE_COMM.search(syscall), RE_AUID.search(syscall), RE_UID.search(syscall)
    key = ((exe.group(1) if exe else '') or (comm.group(1) if comm else '?'), auid.group(1) if auid else '?', uid.group(1) if uid else '?')
    st = s['secret'].get(key)
    if st is None:
        if len(s['secret']) >= TRACK_MAX:
            return
        st = s['secret'][key] = {'last': {}, 'events': 0, 'denied': 0, 'hit': None}
    st['events'] += 1
    st['denied'] += 1 if 'success=no' in syscall else 0
    for kind in kinds:
        st['last'][kind] = ts
    recent = {k: t for k, t in st['last'].items() if abs(ts - t) <= SECRET_WINDOW}      # abs: rotated files are not always read in the order of their time
    if len(recent) >= SECRET_KINDS_MIN:
        hit = st['hit'] or {'kinds': set(), 'first': min(recent.values()), 'last': ts}
        hit['kinds'] |= set(recent)
        hit['last'] = ts
        st['hit'] = hit


def _bump(counter, key):
    if key in counter or len(counter) < TRACK_MAX:
        counter[key] = counter.get(key, 0) + 1


# a SYSCALL record that may be a module or a clock call: looked at more closely only then
RE_TIME_OR_MODULE_NR = re.compile(r'\bsyscall=(?:' + '|'.join(sorted({nr for table in (MODULE_CALLS, TIME_CALLS) for calls in table.values() for nr in calls})) + r')\s')


def _key_event(s, keys, syscall):
    """A14: an event recorded under a rule's key (a rule with several keys writes them with \x01 between)."""
    exe, comm, auid = RE_EXE.search(syscall), RE_COMM.search(syscall), RE_AUID.search(syscall)
    program = (exe.group(1) if exe else '') or (comm.group(1) if comm else '?')
    for key in keys.split('\x01'):
        key = key[:KEY_NAME_MAX]
        k = s['keys'].get(key)
        if k is None:
            if len(s['keys']) >= KEYS_MAX:
                s['keys_left'] += 1
                continue
            k = s['keys'][key] = {'n': 0, 'refused': 0, 'exe': {}, 'auid': {}}
        k['n'] += 1
        k['refused'] += 1 if 'success=no' in syscall else 0
        for table, name in ((k['exe'], program), (k['auid'], auid.group(1) if auid else '?')):
            if name in table or len(table) < KEY_TOP_MAX:
                table[name] = table.get(name, 0) + 1


def _account_record(s, kind, line):
    """An account or group record (L6): the subject by name - acct=, for a group record grp= first - or by id=, with
    what was done (op=), by whom (auid) and to which group (grp=). libaudit writes `op=... acct="name"` or, with no
    name, `op=... id=N`; shadow-utils puts ` grp="name"` after the op where a group is involved."""
    s['account_records'] += 1
    acct, grp, ident = _value(RE_ACCT_VALUE.search(line)), _value(RE_GRP.search(line)), RE_ID.search(line)
    subject_kind = ACCOUNT_TYPES[kind]
    name = (grp or acct) if subject_kind == 'Group' else acct
    if not name:
        name = (('GID ' if subject_kind == 'Group' else 'UID ') + ident.group(1)) if ident else '?'
    name = name[:64]
    c = s['accounts'].get((subject_kind, name))
    if c is None:
        if len(s['accounts']) >= TRACK_MAX:
            return
        c = s['accounts'][(subject_kind, name)] = {'ops': {}, 'auids': {}, 'groups': [], 'refused': 0, 'first': 0, 'last': 0}
    e, op, auid = RE_EVENT.search(line), RE_OP.search(line), RE_AUID.search(line)
    ts = int(e.group(1)) if e else 0
    c['first'], c['last'] = min(c['first'] or ts, ts), max(c['last'], ts)
    op = (op.group(1).strip() if op else kind.lower())[:40]
    if 'res=failed' in line:
        c['refused'] += 1
        return
    who = auid.group(1) if auid else '?'
    if len(c['ops']) < 12 or op in c['ops']:
        c['ops'][op] = c['ops'].get(op, 0) + 1
    if len(c['auids']) < 8 or who in c['auids']:
        c['auids'][who] = c['auids'].get(who, 0) + 1
    if subject_kind == 'Account' and grp and op.startswith('add') and grp not in c['groups'] and len(c['groups']) < 12:
        c['groups'].append(grp[:64])


def _scan(report, files):
    s = {'lines': 0, 'files': files, 'anom': {}, 'auth_failed': {}, 'avc': {}, 'avc_total': 0, 'setenforce': [], 'config': [], 'types': 0, 'paths': 0, 'secret': {},
         'syscalls': 0, 'execve': 0, 'user_cmd': 0, 'commands': {}, 'commands_left': 0, 'modules': {}, 'module_events': 0, 'module_unloads': 0, 'module_system': {}, 'time': {}, 'time_events': 0, 'time_services': {},
         'keys': {}, 'keys_left': 0, 'daemon': [], 'daemon_counts': {}, 'accounts': {}, 'account_records': 0}
    # the event being read (its records follow each other): A9's kinds of secret files, A11's arguments, A12's module, A13's clock records
    event = {'id': None, 'ts': 0, 'syscall': '', 'kinds': set(), 'args': None, 'size': 0, 'module': None, 'time': None, 'step': None}
    why_of = {}             # command line -> why it is suspicious: most commands of a log repeat
    now = {'file': ''}      # the file being read: a row's link opens the file its (last) event is in

    def why(command):
        got = why_of.get(command)
        if got is None:
            if len(why_of) >= WHY_CACHE_MAX:
                why_of.clear()
            got = why_of[command] = suspicious(command)
        return got

    def command_seen(command, via, auid, ts, refused=False):
        """A11: a command that ran; only its program, the reason and who are kept."""
        reason = why(command[:COMMAND_MAX])
        if not reason:
            return
        key = (program_of(command), reason, via, auid)
        c = s['commands'].get(key)
        if c is None:
            if len(s['commands']) >= TRACK_MAX:
                s['commands_left'] += 1
                return
            c = s['commands'][key] = {'n': 0, 'refused': 0, 'first': ts, 'last': ts, 'file': now['file']}
        c['n'] += 1
        c['refused'] += 1 if refused else 0
        if ts >= c['last']:
            c['file'] = now['file']
        c['first'], c['last'] = min(c['first'], ts), max(c['last'], ts)

    def counted(table, key, ts):
        c = table.get(key)
        if c is None:
            if len(table) >= TRACK_MAX:
                return None
            c = table[key] = {'n': 0, 'first': ts, 'last': ts, 'file': now['file']}
        c['n'] += 1
        if ts >= c['last']:
            c['file'] = now['file']
        c['first'], c['last'] = min(c['first'], ts), max(c['last'], ts)
        return c

    def close_event():
        syscall, ts = event['syscall'], event['ts']
        if event['kinds'] and syscall:
            _secret_event(s, ts, syscall, event['kinds'])
        if event['args'] is not None or event['module'] is not None or event['time'] or RE_TIME_OR_MODULE_NR.search(syscall):
            exe, comm, auid = RE_EXE.search(syscall), RE_COMM.search(syscall), RE_AUID.search(syscall)
            exe, comm, auid = exe.group(1) if exe else '', comm.group(1) if comm else '', auid.group(1) if auid else '?'
            arch, nr = RE_ARCH.search(syscall), RE_SYSCALL_NR.search(syscall)
            arch, nr = ARCHES.get(arch.group(1), arch.group(1)) if arch else '', nr.group(1) if nr else ''
            ok = 'success=no' not in syscall
            if event['args'] is not None:
                s['execve'] += 1
                command_seen(' '.join(text for _i, text in sorted(event['args'].items())), 'EXECVE', auid, ts)
            call = MODULE_CALLS.get(arch, {}).get(nr, '')
            if event['module'] is not None or call:
                if call == 'delete_module':
                    s['module_unloads'] += 1
                elif ok:
                    s['module_events'] += 1
                    name = (event['module'] or 'a module the record does not name')[:60]
                    by_hand = auid not in UNSET_IDS and auid != '?'
                    if by_hand or comm == 'insmod' or call == 'init_module':
                        counted(s['modules'], (name, comm or '?', auid, call or 'a module call'), ts)
                    elif name in s['module_system'] or len(s['module_system']) < TRACK_MAX:
                        s['module_system'][name] = s['module_system'].get(name, 0) + 1
            call = TIME_CALLS.get(arch, {}).get(nr, '')
            if event['time'] or (call and ok):
                s['time_events'] += 1
                program = os.path.basename(exe) or comm or '?'
                stepped = 'TIME_INJOFFSET' in (event['time'] or ()) or bool(call)
                if program in TIME_SERVICES:
                    _bump(s['time_services'], program)
                else:
                    c = counted(s['time'], (exe or comm or '?', auid, 'set' if stepped else 'adjusted'), ts)
                    if c is not None and event['step'] is not None and abs(event['step']) >= abs(c.get('step', 0)):
                        c['step'] = event['step']
        event.update(id=None, syscall='', kinds=set(), args=None, size=0, module=None, time=None, step=None)

    for rel in files:
        now['file'] = rel
        for line in report.lines(rel):
            s['lines'] += 1
            m = RE_TYPE.match(line)
            if not m:
                if 'avc:' in line and 'denied' in line:      # ausearch -i prints the type further in
                    kind = 'AVC'
                else:
                    continue
            else:
                kind = m.group(1)
            if kind in ('SYSCALL', 'PATH', 'EXECVE', 'KERN_MODULE', 'TIME_INJOFFSET', 'TIME_ADJNTPVAL'):
                e = RE_EVENT.search(line)
                if e:
                    if e.group(2) != event['id']:
                        close_event()
                        event['id'], event['ts'] = e.group(2), int(e.group(1))
                    if kind == 'SYSCALL':
                        event['syscall'] = line
                        s['syscalls'] += 1
                        key = RE_KEY.search(line)
                        if key and key.group(2) != '(null)':
                            _key_event(s, _value(key), line)
                    elif kind == 'PATH':
                        s['paths'] += 1
                        what = secret_kind(_path_name(line))
                        if what:
                            event['kinds'].add(what)
                    elif kind == 'EXECVE':
                        if event['args'] is None:
                            event['args'] = {}
                        for a in RE_ARG.finditer(line):       # a long argument comes in pieces, a long command in several records
                            if event['size'] < COMMAND_MAX:
                                piece = a.group(2) if a.group(2) is not None else _unhex(a.group(3))
                                event['args'][int(a.group(1))] = event['args'].get(int(a.group(1)), '') + piece[:COMMAND_MAX]
                                event['size'] += len(piece) + 1
                    elif kind == 'KERN_MODULE':
                        event['module'] = _value(RE_MODULE.search(line))
                    else:
                        event['time'] = (event['time'] or ()) + (kind,)
                        step = RE_OFFSET.search(line)
                        if step:
                            event['step'] = int(step.group(1)) + int(step.group(2)) / 1e9
            if kind in ('AVC', 'USER_AVC'):
                a = RE_AVC.search(line)
                if a and 'denied' in line:
                    s['avc_total'] += 1
                    comm = RE_COMM.search(line)
                    _bump(s['avc'], (a.group(2), a.group(3), ' '.join(a.group(1).split()), comm.group(1) if comm else ''))
            elif kind.startswith('ANOM_'):
                comm = RE_COMM.search(line)
                _bump(s['anom'], (kind, comm.group(1) if comm else ''))
            elif kind in ('USER_AUTH', 'USER_LOGIN', 'USER_ERR'):
                if 'res=failed' in line:
                    acct, addr = RE_ACCT.search(line), RE_ADDR.search(line)
                    _bump(s['auth_failed'], (acct.group(1) if acct else '?', addr.group(1) if addr else '?'))
            elif kind == 'USER_CMD':
                s['user_cmd'] += 1
                e, auid = RE_EVENT.search(line), RE_AUID.search(line)
                command_seen(_value(RE_CMD.search(line)), 'sudo', auid.group(1) if auid else '?', int(e.group(1)) if e else 0, refused='res=failed' in line)
            elif kind in ACCOUNT_TYPES:
                _account_record(s, kind, line)
            elif kind in ('DAEMON_START', 'DAEMON_END', 'DAEMON_ABORT', 'DAEMON_ERR'):
                _bump(s['daemon_counts'], kind)
                auid, pid = RE_AUID.search(line), RE_PID.search(line)
                by_systemd = kind == 'DAEMON_END' and (pid.group(1) if pid else '') == '1'
                if by_systemd:
                    _bump(s['daemon_counts'], 'by systemd')
                elif kind != 'DAEMON_START' and len(s['daemon']) < DAEMON_MAX:
                    e, op = RE_EVENT.search(line), RE_OP.search(line)
                    s['daemon'].append((kind, int(e.group(1)) if e else 0, op.group(1)[:40] if op else '', auid.group(1) if auid else '?', pid.group(1) if pid else '?', rel))
            elif kind == 'MAC_STATUS':
                if 'enforcing=0' in line and 'old_enforcing=1' in line and len(s['setenforce']) < 50:
                    auid, e = RE_AUID.search(line), RE_EVENT.search(line)
                    s['setenforce'].append((auid.group(1) if auid else '?', int(e.group(1)) if e else 0, rel))
            elif kind == 'CONFIG_CHANGE':
                if ('audit_enabled=0' in line or 'op=remove_rule' in line or 'op="remove_rule"' in line) and len(s['config']) < 50:
                    auid, e = RE_AUID.search(line), RE_EVENT.search(line)
                    s['config'].append(('auditing switched off (audit_enabled=0)' if 'audit_enabled=0' in line else 'an audit rule removed', auid.group(1) if auid else '?', int(e.group(1)) if e else 0, rel))
        close_event()
    # only the programs that were listed leave the scan: the rest of the table is not kept
    s['secret'] = {key: {'kinds': sorted(st['hit']['kinds']), 'first': st['hit']['first'], 'last': st['hit']['last'], 'events': st['events'], 'denied': st['denied']} for key, st in s['secret'].items() if st['hit']}
    return s


def _account_names(report):
    """{uid: name} of etc/passwd (the names only), {} without it."""
    out = {}
    for line in report.lines('etc/passwd'):
        parts = line.split(':')
        if len(parts) >= 3 and parts[2].isdigit():
            out.setdefault(parts[2], parts[0])
    return out


def _utc(ts):
    return time.strftime('%Y-%m-%d %H:%M:%S', time.gmtime(ts))


# The Logs links of the rows that state a time open the audit log at that time. A row's words say the time in UTC;
# the link's window is the same instant on the Log Viewer's clock (sc.audit_clock: the local time of the machine the
# backend runs on, as the viewer's Timestamp column shows an audit record), so the window holds the event whatever
# zone that machine is in. The term is a field of the records themselves (the program, the module, the record type) -
# never a command line or one of its arguments: those can hold a secret.
def _at_event(ts, n=1, what='runs'):
    """The window of one event: its second; of a row that counts several, the last one's."""
    return sc.at(sc.audit_clock(ts), note=(f"the last of {human_count(n)} {what}; " if n > 1 else '') + sc.AUDIT_NOTE)


def _at_span(first, last):
    """The window of a row that is a span of time: from its first record through its last."""
    return sc.at(sc.audit_clock(first), sc.audit_clock(last), note=sc.AUDIT_NOTE) if first and last else None


def _file(c):
    """The one file a row's (last) event is in, as the item's logs; None for all the files read."""
    return [c['file']] if isinstance(c, dict) and c.get('file') else ([c] if isinstance(c, str) and c else None)


def secret_reads(report, scan, names):
    """A9's result from the audit scan (which holds the audit log itself, not sos's ausearch capture)."""
    if not scan['paths']:
        return sc.missing('A9', 'No PATH record in the audit log of this sosreport', scan['files'][:3],
                          'the audit log records a file access only where an audit rule asks for it, and this one holds none: which files a program touched cannot be seen (A10 reads the rules)')
    users = _account_names(report)

    def who(uid):
        return 'not set (a service: nobody logged in)' if uid in UNSET_IDS else (f"{uid} ({users[uid]})" if uid in users else uid)

    items = []
    for (exe, auid, uid), hit in sorted(scan['secret'].items(), key=lambda kv: (-len(kv[1]['kinds']), kv[1]['first'])):
        items.append(sc.item(exe, f"{len(hit['kinds'])} kinds of secret files within {SECRET_WINDOW // 60} minutes: {', '.join(hit['kinds'])}; {_utc(hit['first'])} to {_utc(hit['last'])} UTC; "
                                  f"{hit['events']} recorded accesses, {hit['denied']} refused; uid {who(uid)}, login uid {who(auid)}", kind='Program', where=names,
                             at=_at_span(hit['first'], hit['last']), term=sc.safe_term(exe)))
    return sc.judged('A9', items, f"{human_count(scan['paths'])} PATH records in {names}; only what an audit rule records is in the log: a pass does not show that nothing was read")


def _watched(rule):
    """(the path a rule watches, the accesses it records as letters of rwxa) or None: `-w path -p wa` and
    `-a always,exit -F path=... -F perm=wa` (dir= for a directory); without -p / perm every access is recorded."""
    words = rule.split()
    path, perms = None, None
    for i, w in enumerate(words):
        nxt = words[i + 1] if i + 1 < len(words) else ''
        if w == '-w' and nxt:
            path = nxt
        elif w == '-p' and nxt:
            perms = nxt
        elif w == '-F' and nxt.startswith(('path=', 'dir=')):
            path = nxt.split('=', 1)[1]
        elif w == '-F' and nxt.startswith('perm='):
            perms = nxt.split('=', 1)[1]
        elif w.startswith('-F') and len(w) > 2 and w[2:].startswith(('path=', 'dir=')):
            path = w.split('=', 1)[1]
        elif w.startswith('-F') and len(w) > 2 and w[2:].startswith('perm='):
            perms = w.split('=', 1)[1]
    if not path or (words[:1] == ['-a'] and len(words) > 1 and words[1].startswith('never')):
        return None
    return path.rstrip('/') or '/', perms if perms is not None else 'rwxa'


def identity_watches(report):
    """A10's result: which of the account files a loaded audit rule watches for writes and attribute changes."""
    rules, files, live = audit_rules(report)
    if not files:
        return sc.missing('A10', 'No audit rules in this sosreport', [AUDIT_RULES_LIVE] + list(AUDIT_RULE_FILES), 'sos ran without the auditd plugin')
    watched = {}
    for line in rules:
        w = _watched(line)
        if w:
            watched[w[0]] = ''.join(sorted(set(watched.get(w[0], '') + w[1])))

    def perms_of(path):
        got = set(watched.get(path, ''))
        parent = os.path.dirname(path)
        while parent and parent != '/':         # a watch on a directory covers the files beneath it
            got |= set(watched.get(parent, ''))
            parent = os.path.dirname(parent)
        return got

    items = []
    for path in IDENTITY_FILES:
        got = perms_of(path)
        if not {'w', 'a'} <= got:
            items.append(sc.item(path, 'no audit rule records writes and attribute changes of this file' if not got else f"its rule records only {''.join(sorted(got))}: writes (w) and attribute changes (a) are both needed",
                                 kind='File', where=', '.join(files[:2])))
    reads = 'r' in perms_of('/etc/shadow')
    return sc.judged('A10', items, f"{len(IDENTITY_FILES) - len(items)} of {len(IDENTITY_FILES)} account files watched, read from {', '.join(files[:2])}{' …' if len(files) > 2 else ''}"
                     + ('' if live else ' (the rule files: what is loaded is not in the report)')
                     + ('; a rule records reads of /etc/shadow too' if reads else '; no rule records reads of /etc/shadow: who read it cannot be seen in the audit log'))


def audit_rules(report):
    """(the audit rules as lines, the files they were read from, whether they are the loaded ones): auditctl -l, else
    the rule files sos copies; ([], [], False) without both."""
    files, live = ([AUDIT_RULES_LIVE], True) if report.has(AUDIT_RULES_LIVE) else ([f for pattern in AUDIT_RULE_FILES for f in report.glob(pattern)][:40], False)
    lines = [line.strip() for f in files for line in report.lines(f) if line.strip().startswith('-')]
    return lines, files, live


def _rule_names_call(rules, calls):
    """True when a rule that records (not `never`) names one of these system calls after -S."""
    for rule in rules:
        words = rule.split()
        if words[:1] == ['-a'] and len(words) > 1 and 'never' in words[1]:
            continue
        for i, w in enumerate(words):
            named = words[i + 1] if w == '-S' and i + 1 < len(words) else (w[2:] if w.startswith('-S') and len(w) > 2 else '')
            if named and (named == 'all' or set(named.split(',')) & set(calls)):
                return True
    return False


def _who(uid, users):
    return 'no login uid (a service or the system itself)' if uid in UNSET_IDS else (f"login uid {uid} ({users[uid]})" if uid in users else f"login uid {uid}")


def _span(first, last):
    return f"{_utc(first)} UTC" if first == last else f"{_utc(first)} to {_utc(last)} UTC"


def _times(n):
    return 'once' if n == 1 else f"{human_count(n)} times"


def _top(counter, n=3, label=lambda k: k):
    ranked = sorted(counter.items(), key=lambda kv: (-kv[1], kv[0]))
    return ', '.join(f"{label(k)} × {human_count(v)}" for k, v in ranked[:n]) + (f" and {len(ranked) - n} more" if len(ranked) > n else '')


def recorded_checks(report, scan, names):
    """A11 to A14: what the audit log recorded - commands, module loads, clock changes and the rule keys."""
    users = _account_names(report)
    rules, _files, _live = audit_rules(report)
    looked = scan['files'][:3] + [AUDIT_RULES_LIVE]
    out = []

    # A11: commands
    execve_rule = _rule_names_call(rules, ('execve', 'execveat'))
    if not scan['execve'] and not scan['user_cmd'] and not execve_rule:
        out.append(sc.missing('A11', 'No EXECVE and no USER_CMD record in the audit log of this sosreport', looked,
                              'the audit log records a command only where an audit rule asks for it (-a always,exit -F arch=b64 -S execve -k exec), and sudo wrote none: which commands ran cannot be seen'))
    else:
        ranked = sorted(scan['commands'].items(), key=lambda kv: (kv[1]['first'], kv[0]))
        items = [sc.item(program, f"{reason}; {'run through sudo' if via == 'sudo' else 'run'} {_times(c['n'])}" + (f", {c['refused']} of them refused" if c['refused'] else '') + f", {_who(auid, users)}; {_span(c['first'], c['last'])}",
                         kind='sudo command' if via == 'sudo' else 'Command', where=names, logs=_file(c), at=_at_event(c['last'], c['n']), term=sc.safe_term(program))
                 for (program, reason, via, auid), c in ranked]
        seen = f"{human_count(scan['execve'])} EXECVE and {human_count(scan['user_cmd'])} USER_CMD (sudo) records in {names}"
        if not scan['execve']:
            seen += '; an audit rule records execve, but the log holds no EXECVE record' if execve_rule else '; no audit rule records execve: only what ran through sudo is seen'
        if scan['commands_left']:
            seen += f"; {human_count(scan['commands_left'])} more matches are not listed"
        out.append(sc.judged('A11', items, seen, total=len(items) + (1 if scan['commands_left'] else 0) if items else None))

    # A12: kernel modules
    module_rule = _rule_names_call(rules, ('init_module', 'finit_module'))
    loads = scan['module_events']
    if not loads and not scan['module_unloads'] and not module_rule:
        out.append(sc.missing('A12', 'No KERN_MODULE record in the audit log of this sosreport', looked,
                              'a module load is recorded only where an audit rule asks for it (-a always,exit -F arch=b64 -S init_module,finit_module,delete_module -k kernel_modules): which modules were loaded cannot be seen'))
    else:
        ranked = sorted(scan['modules'].items(), key=lambda kv: (kv[1]['first'], kv[0]))
        items = [sc.item(module, f"loaded {_times(c['n'])} with {comm} ({call}), {_who(auid, users)}; {_span(c['first'], c['last'])}"
                         + ('; insmod and init_module load a file from anywhere, not the module directory of the kernel' if comm == 'insmod' or call == 'init_module' else ''),
                         kind='Kernel module', where=names, logs=_file(c), at=_at_event(c['last'], c['n'], 'loads'), term=sc.safe_term(module, comm))
                 for (module, comm, auid, call), c in ranked]
        system = scan['module_system']
        seen = (f"{human_count(loads)} module load{'s' if loads != 1 else ''} in {names}"
                + (f"; {human_count(sum(system.values()))} by the system itself (no login uid, not insmod), not listed: {', '.join(sorted(system)[:8])}{' …' if len(system) > 8 else ''}" if system else '')
                + (f"; {human_count(scan['module_unloads'])} unloads" if scan['module_unloads'] else ''))
        severity = 'Medium' if any(comm == 'insmod' or call == 'init_module' for (_m, comm, _a, call) in scan['modules']) else None
        out.append(sc.judged('A12', items, seen, severity=severity))

    # A13: the clock
    if not scan['syscalls'] and not scan['time_events']:
        out.append(sc.missing('A13', 'No system-call record in the audit log of this sosreport', looked,
                              'the kernel records a clock change (TIME_INJOFFSET, TIME_ADJNTPVAL) only where system calls are audited, and this log holds none: whether the clock was changed cannot be seen'))
    else:
        ranked = sorted(scan['time'].items(), key=lambda kv: (kv[1]['first'], kv[0]))
        items = []
        for (exe, auid, what), c in ranked:
            step = c.get('step')
            items.append(sc.item(exe, ('set the clock ' if what == 'set' else 'adjusted the clock\'s NTP values ') + _times(c['n'])
                                 + (f", by up to {abs(step):,.0f} seconds {'back' if step < 0 else 'forward'}" if step is not None and abs(step) >= 1 else '')
                                 + f", {_who(auid, users)}; {_span(c['first'], c['last'])}", kind='Program', where=names,
                                 logs=_file(c), at=_at_event(c['last'], c['n'], 'changes'), term=sc.safe_term(exe, 'TIME_')))
        services = scan['time_services']
        seen = (f"{human_count(scan['time_events'])} clock change{'s' if scan['time_events'] != 1 else ''} in {names}"
                + (f"; by the time services, not listed: {_top(services)}" if services else ''))
        out.append(sc.judged('A13', items, seen))

    # A14: the rule keys
    if not scan['syscalls']:
        out.append(sc.missing('A14', 'No system-call record in the audit log of this sosreport', looked, 'a rule\'s key is written with the system call it recorded, and this log holds none'))
    else:
        ranked = sorted(scan['keys'].items(), key=lambda kv: (-kv[1]['n'], kv[0]))
        items = [sc.item(key, f"{human_count(k['n'])} event{'s' if k['n'] != 1 else ''}" + (f", {human_count(k['refused'])} of them refused" if k['refused'] else '')
                         + f"; programs: {_top(k['exe'])}; login uids: {_top(k['auid'], label=lambda u: 'not set' if u in UNSET_IDS else (f'{u} ({users[u]})' if u in users else u))}",
                         kind='Rule key', where=names) for key, k in ranked]
        keyed = sum(k['n'] for k in scan['keys'].values())
        out.append(sc.judged('A14', items, f"{human_count(keyed)} of the {human_count(scan['syscalls'])} system-call records of {names} carry a rule's key"
                             + (f"; {human_count(scan['keys_left'])} events under keys past the first {KEYS_MAX} are not listed" if scan['keys_left'] else '')))
    return out


def audit_gaps(report, scan):
    """A15: where the audit trail has holes - the daemon ended or aborted, records were lost."""
    judged_log = scan is not None and not scan['ausearch']
    status = report.first(AUDIT_STATUS)
    dmesg = report.first(*DMESG)
    if not judged_log and not status and not dmesg:
        return sc.missing('A15', 'No audit log, no audit status and no kernel log in this sosreport', [AUDIT_LOGS, AUDIT_STATUS, DMESG[0]], 'sos ran without the auditd and kernel plugins')
    users = _account_names(report)
    items, parts, tamper = [], [], False
    if judged_log:
        names = ', '.join(scan['files'][:3]) + (' …' if len(scan['files']) > 3 else '')
        for kind, ts, op, auid, pid, rel in scan['daemon']:
            tamper = True
            what = {'DAEMON_END': 'the audit daemon was ended by a signal that did not come from systemd', 'DAEMON_ABORT': 'the audit daemon stopped on an error', 'DAEMON_ERR': 'the audit daemon reported an error'}[kind]
            items.append(sc.item(kind, f"{what}{f' ({op})' if op else ''}: sent by pid {pid}, {_who(auid, users)}; {_utc(ts)} UTC; nothing was written until it started again", kind='Audit record', where=names, logs=_file(rel), at=_at_event(ts), term=kind))
        counts = scan['daemon_counts']
        parts.append(f"{names}: the audit daemon started {_times(counts.get('DAEMON_START', 0)) if counts.get('DAEMON_START') else 'never'} and was stopped by systemd {_times(counts.get('by systemd', 0)) if counts.get('by systemd') else 'never'} (a shutdown or a restart of the service: not listed)")
    else:
        parts.append('the audit log is not in the report: only the counters were read')
    if status:
        lost = backlog = limit = None
        for line in report.lines(status):
            p = line.split()
            if len(p) >= 2 and p[1].isdigit():
                lost, backlog, limit = (int(p[1]) if p[0] == 'lost' else lost), (int(p[1]) if p[0] == 'backlog' else backlog), (int(p[1]) if p[0] == 'backlog_limit' else limit)
        if lost:
            items.append(sc.item(f"lost {lost}", f"the kernel dropped {human_count(lost)} audit record{'s' if lost != 1 else ''} since the counter was last reset: they are in no log"
                                 + (f" (backlog_limit {limit})" if limit is not None else ''), kind='Audit status', where=status))
        parts.append(f"{status}: lost {lost if lost is not None else 'not shown'}" + (f", backlog {backlog} of {limit}" if backlog is not None and limit is not None else ''))
    if dmesg:
        said = {}
        for line in report.lines(dmesg):
            if 'audit' not in line:
                continue
            for needle, what in (('audit: backlog limit exceeded', 'backlog limit exceeded'), ('audit: rate limit exceeded', 'rate limit exceeded'), ('audit: audit_lost=', 'audit_lost'), ('audit: audit_backlog=', 'audit_backlog over its limit')):
                if needle in line:
                    said[what] = said.get(what, 0) + 1
        for what, n in sorted(said.items()):
            items.append(sc.item(what, f"the kernel said so {_times(n)}: audit records were dropped because the audit daemon did not take them fast enough", kind='Kernel message', where=dmesg))
        parts.append(f"{dmesg}: {'no message' if not said else _times(sum(said.values()))} about lost audit records")
    return sc.judged('A15', items, '; '.join(parts), severity=None if tamper or not items else 'Low')


def audit_scan(report):
    """The one pass over the audit log (None when the report holds none); 'ausearch' marks sos's capture standing in."""
    files = [f for f in report.glob(AUDIT_LOGS) if report.signature([f])[0][1] > 0]
    live = [f for f in files if f == 'var/log/audit/audit.log']
    files = ([f for f in files if f not in live] + live)[-AUDIT_FILES_MAX:]
    stand_in = False
    if not files:
        files = [f for pattern in AUSEARCH for f in report.glob(pattern) if report.signature([f])[0][1] > 0][:4]
        stand_in = True
    if not files:
        return None
    s = sc.scan_once('audit', report, files, lambda: _scan(report, files))
    return dict(s, ausearch=stand_in)


def selinux_state(report):
    """({'status', 'mode', 'config'}, the files read) from sestatus and etc/selinux/config; ({}, []) without both."""
    state, read = {}, []
    rel = report.first(*SESTATUS)
    if rel:
        read.append(rel)
        for line in report.lines(rel):
            key, _, value = line.partition(':')
            key, value = key.strip().lower(), value.strip().lower()
            if key == 'selinux status':
                state['status'] = value
            elif key == 'current mode':
                state['mode'] = value
            elif key == 'mode from config file':
                state['config'] = value
    if report.has('etc/selinux/config'):
        read.append('etc/selinux/config')
        for line in report.lines('etc/selinux/config'):
            line = line.strip()
            if line.startswith('SELINUX='):
                state.setdefault('config', line.split('=', 1)[1].strip().lower())
    return state, read


def evaluate(directory):
    report = sc.Report(directory)
    out = []
    state, read = selinux_state(report)
    if not state:
        out.append(sc.missing('A1', 'No SELinux state in this sosreport', list(SESTATUS[:2]) + ['etc/selinux/config'], 'sos ran without the selinux plugin, or the host does not use SELinux'))
    else:
        items = []
        status, mode, config = state.get('status'), state.get('mode'), state.get('config')
        disabled = status == 'disabled' or (status is None and config == 'disabled')
        if disabled:
            items.append(sc.item('SELinux', 'disabled: no confinement at all', kind='State', where=read[0]))
        elif mode == 'permissive':
            items.append(sc.item('SELinux', 'permissive now: denials are logged, nothing is stopped', kind='State', where=read[0]))
        if config in ('permissive', 'disabled') and not (disabled and config == 'disabled'):
            items.append(sc.item('SELINUX=' + config, 'the configuration file: this is the mode after the next boot', kind='Configuration', where='etc/selinux/config'))
        sev = None if disabled or config == 'disabled' else 'Medium'      # disabled is High, permissive Medium
        if status is None and mode is None and not items:
            out.append(sc.passed('A1', f"SELINUX={config} in the configuration file; sestatus is not in the report, so the running mode is not known"))
        else:
            out.append(sc.judged('A1', items, f"status {status or 'not captured'}, mode {mode or 'not captured'}, configured {config or 'not captured'}", severity=sev))

    scan = audit_scan(report)
    looked_audit = [AUDIT_LOGS] + list(AUSEARCH)
    no_audit = lambda cid: sc.missing(cid, 'No audit log in this sosreport', looked_audit, 'sos ran without the auditd plugin, or auditd writes no log')   # noqa: E731
    only_avc = lambda cid: sc.missing(cid, 'Only sos\'s ausearch capture of the denials is in this sosreport, not the audit log', [AUDIT_LOGS], 'the audit log was not collected')   # noqa: E731
    if scan is None:
        out += [no_audit(c) for c in ('A2', 'A5', 'A6', 'A7', 'A8', 'A9', 'A11', 'A12', 'A13', 'A14')]
    else:
        names = ', '.join(scan['files'][:3]) + (' …' if len(scan['files']) > 3 else '')
        note = f"{human_count(scan['lines'])} lines of {names}"
        ranked = sorted(scan['avc'].items(), key=lambda kv: -kv[1])
        out.append(sc.judged('A2', [sc.item(domain, f"{n} denial{'s' if n != 1 else ''}: {{ {perms} }} on a {tclass}" + (f" (the program {comm})" if comm else ''), kind='Domain', where=names) for (domain, tclass, perms, comm), n in ranked[:sc.ITEMS_MAX]],
                             note, total=scan['avc_total'] if ranked else None))
        if scan['ausearch']:
            out += [only_avc(c) for c in ('A5', 'A6', 'A7', 'A8', 'A9', 'A11', 'A12', 'A13', 'A14')]
        else:
            anom = sorted(scan['anom'].items(), key=lambda kv: -kv[1])
            only_crashes = bool(anom) and all(kind == 'ANOM_ABEND' for (kind, _c), _n in anom)
            out.append(sc.judged('A5', [sc.item(kind, f"{n} record{'s' if n != 1 else ''}" + (f" (the program {comm})" if comm else '') + (': a program crashed' if kind == 'ANOM_ABEND' else ': an interface went promiscuous' if kind == 'ANOM_PROMISCUOUS' else ''),
                                                kind='Audit record', where=names) for (kind, comm), n in anom], note, severity='Low' if only_crashes else None, total=sum(n for _k, n in anom) if anom else None))
            loud = sorted(((k, n) for k, n in scan['auth_failed'].items() if n >= AUTH_FAILURES), key=lambda kv: -kv[1])
            out.append(sc.judged('A6', [sc.item(acct, f"{n} failed authentications from {addr}", kind='Account', where=names) for (acct, addr), n in loud],
                                 f"{sum(scan['auth_failed'].values())} failed authentications in {note}"))
            out.append(sc.judged('A7', [sc.item(what, f"by the login uid {auid}", kind='Audit record', where=names, logs=_file(rel), at=_at_event(ts)) for what, auid, ts, rel in scan['config']], note))
            out.append(sc.judged('A8', [sc.item('setenforce 0', f"by the login uid {auid}", kind='Audit record', where=names, logs=_file(rel), at=_at_event(ts)) for auid, ts, rel in scan['setenforce']], note))
            out.append(secret_reads(report, scan, names))
            out += recorded_checks(report, scan, names)
    out.append(audit_gaps(report, scan))

    status = report.first(AUDIT_STATUS)
    enabled = pid = None
    if status:
        for line in report.lines(status):
            p = line.split()
            if len(p) >= 2 and p[0] == 'enabled':
                enabled = p[1]
            elif len(p) >= 2 and p[0] == 'pid':
                pid = p[1]
    procs, ps_rel = processes(report)
    running = None if procs is None else any((p.get('COMMAND') or '').split()[:1] and (p.get('COMMAND') or '').split()[0].rsplit('/', 1)[-1] == 'auditd' for p in procs)
    if enabled is None and running is None:
        out.append(sc.missing('A3', 'No audit status and no process listing in this sosreport', ['sos_commands/auditd/auditctl_-s', 'sos_commands/process/ps_auxwwwm'], 'sos ran without the auditd and process plugins'))
    else:
        items = []
        if enabled == '0':
            items.append(sc.item('enabled 0', 'the kernel\'s audit system is switched off', kind='Audit status', where=status))
        if (pid == '0' and running is not True) or (pid is None and running is False):
            items.append(sc.item('auditd', 'no audit daemon is running: nothing is written to the audit log', kind='Process', where=status if pid == '0' else ps_rel))
        out.append(sc.judged('A3', items, ', '.join(x for x in (f"enabled {enabled}" if enabled is not None else '', f"auditd pid {pid}" if pid else '', 'auditd is in the process listing' if running else '') if x)))

    rules_rel = report.first('sos_commands/auditd/auditctl_-l')
    if not rules_rel:
        out.append(sc.missing('A4', 'No audit rule listing in this sosreport', ['sos_commands/auditd/auditctl_-l'], 'sos ran without the auditd plugin'))
    else:
        rules = [l.strip() for l in report.lines(rules_rel) if l.strip()]
        real = [r for r in rules if r.startswith('-') and r.split() != ['-a', 'never,task']]
        if not real:
            what = 'the only rule is "-a never,task": system calls are not audited at all' if rules and rules[0].startswith('-a') else 'no rules are loaded'
            out.append(sc.violation('A4', [sc.item('audit rules', what, kind='Audit rules', where=rules_rel)]))
        else:
            out.append(sc.passed('A4', f"{len(real)} audit rule{'s' if len(real) != 1 else ''} loaded"))
    out.append(identity_watches(report))
    order = {f'A{n}': n for n in range(1, 16)}
    return sorted(out, key=lambda r: order[r['id']])


def parse(directory):
    return sc.page_result(evaluate(directory), PAGE, directory, ACTIONS)


def findings(directory):
    return sc.recalled(PAGE, directory, parse)
