"""System > Command Line of a sosreport: every command the host's logs recorded - who ran it, as whom, when, from
which terminal and directory - newest first. A list, not a judgement: no check, no verdict, no severity (Security >
SELinux & Audit judges the audit log's commands, Security > Scheduled Jobs the cron log's).

Read from, each optional, a line that sits in several of them listed once:

    the journal             sos_commands/logs/journalctl_--no-pager (else the boot captures)
    the authentication log  var/log/secure* (auth.log* on Debian)
    the cron log            var/log/cron*
    the syslog              var/log/messages*

What is a command here: a log line that holds a command line, or is itself the run of a program as another user.

    sudo        "user : TTY=... ; PWD=... ; USER=... ; COMMAND=..." (a refused one too: "user NOT in sudoers", incorrect
                password attempts, "command not allowed"), a long command's "(command continued)" lines joined
    su          "(to root) user on pts/0", "FAILED SU (to root) user on pts/0", shadow's "Successful su for root by
                user": the switch to another account - su logs no command line, so the command is `su`
    pkexec      "user: Executing command [USER=root] [TTY=...] [CWD=...] [COMMAND=...]", and its refusals
    cron        "(user) CMD (command)" of crond (the pattern of _jobs.py)
    audit       USER_CMD and EXECVE records in the journal (journald's "audit[pid]: TYPE ..." lines and the kernel's
                "audit: type=1123 audit(...)" ones, where auditd does not take them), decoded as Security > SELinux &
                Audit decodes them; an EXECVE takes its user from the SYSCALL record of the same event. sudo's own
                USER_CMD record of a command its log line already gave is not listed twice.
    systemd-run "Started run-r1f2e.service - /usr/bin/program ..." (and, before systemd 254, "Started /usr/bin/..."):
                a transient unit, whose description is its command line

Not listed, because the logs hold no command line for them: what was typed in a login or SSH session (sshd logs the
login, never the commands), what ran inside a `su` session, and a unit's ExecStart (System > Services).
var/log/audit/audit.log is not read here.

Secrets: a command line can carry one. mask() replaces the value of an option, a variable, a header or a URL part
whose name says it is a secret, the password of a URL and of the programs that take it as an argument, with the
network pages' <redacted>, before anything is kept; the parser never returns the value. Nothing here carries markup."""
import re
from datetime import timedelta
from urllib.parse import quote

from parsers.findings import finding, no_data, sort_findings

from . import _hostfacts as hf
from . import _jobs
from . import _seccheck as sc
from . import log_viewer
from . import sec_logins
from . import sec_selinux
from .network_config import MASK, SECRET_KEY

TAB, SUB = 'system', 'commands'
JOURNALS = sec_logins.JOURNALS
FAMILIES = (JOURNALS, sec_logins.AUTH_LOGS, ('var/log/cron*',), sec_logins.MESSAGES)
LOOKED = [JOURNALS[0], 'var/log/secure*', 'var/log/auth.log*', 'var/log/cron*', 'var/log/messages*']
FILES_MAX = 12              # files read of one family (the live log and its newest rotations)
ROWS_MAX = 5000             # rows kept, the newest
COMMAND_MAX = 2000          # characters of a command line kept
PERIODS = (7, 30, 90)       # the page's "Last N days" filter, counted back from the report
SOURCES = ('sudo', 'su', 'pkexec', 'cron', 'audit', 'systemd-run')
TOP = 5                     # names a finding lists
NOBODY = '4294967295'       # the audit log's "unset" login uid

RE_SUDO = re.compile(r'^\s*(\S+) : (.*)$')
RE_SU = re.compile(r'^(FAILED SU )?\(to (\S+)\) (\S+) on (\S+)')
RE_SU_SHADOW = re.compile(r'^(Successful|FAILED) su for (\S+) by (\S+)')
RE_PKEXEC = re.compile(r'^(\S+): (Executing command|Error executing command as another user: [^\[]*?)\s*\[USER=([^\]]*)\] \[TTY=([^\]]*)\] \[CWD=([^\]]*)\] \[COMMAND=(.*)\]\s*$')
RE_RUN = re.compile(r'^Started (?:(run-[\w.@-]+\.(?:service|scope)) - (\S.*?)|(/\S.*?))\.?\s*$')
# an audit record in the journal: journald's "audit[pid]: TYPE fields", the kernel's "audit: type=N audit(time:serial): fields"
RE_AUDIT_KERNEL = re.compile(r'^audit: type=(\d+) audit\(([\d.]+:(\d+))\): (.*)$')
RE_AUDIT_NAMED = re.compile(r'^(USER_CMD|EXECVE|SYSCALL|CWD) (.*)$')
AUDIT_TYPES = {'1123': 'USER_CMD', '1309': 'EXECVE', '1300': 'SYSCALL', '1307': 'CWD'}
RE_UID = re.compile(r'(?<![a-z])uid=(\d+)')
RE_AUID = re.compile(r'\bauid=(\d+)')
RE_TTY = re.compile(r'\b(?:terminal|tty)=(?:"([^"]*)"|(\S+?))(?=[\s\']|$)')
RE_CWD = re.compile(r'\bcwd=(?:"([^"]*)"|([0-9A-Fa-f]+|\(null\))(?=[\s\']|$))')
EVENTS_MAX = 256            # audit events whose SYSCALL record waits for its EXECVE

# ---------------------------------------------------------------- secrets on a command line
#
# A name that says its value is a secret: the network pages' words (network_config.SECRET_KEY) and the ones command
# lines add. Over-masking is the safe side: `--token-file /path` loses its path.
_WORD = '(?:' + SECRET_KEY.pattern.strip('()') + r'|passwd|pwd|pass\b|api[-_]?key|access[-_]?key|credential)'
_VALUE = r'''(?:"[^"]*"|'[^']*'|[^\s&;,'"})]+)'''
MASKS = (
    # scheme://user:password@host
    (re.compile(r'(\b[a-z][a-z0-9+.-]*://[^\s/:@]+:)[^\s/@]+@', re.I), lambda m: m.group(1) + MASK + '@'),
    # Authorization: Bearer <token> (a curl -H value)
    (re.compile(r'(\bAuthorization\s*[:=]\s*(?:(?:Bearer|Basic|Token|Digest)\s+)?)[^\s\'"]+', re.I), lambda m: m.group(1) + MASK),
    # NAME=value: --password=..., PASSWORD=..., MYSQL_PWD=..., ?token=...&api_key=...
    (re.compile(r'([\w.-]*' + _WORD + r'[\w.-]*=)' + _VALUE, re.I), lambda m: m.group(1) + MASK),
    # "name": "value" and Name: value (JSON data, a header such as X-Auth-Token)
    (re.compile(r'''(["']?[\w.-]*''' + _WORD + r'''[\w.-]*["']?\s*:\s*)''' + _VALUE, re.I), lambda m: m.group(1) + MASK),
    # --password value, -token value (--password-stdin takes none)
    (re.compile(r'((?<!\S)--?[\w-]*' + _WORD + r'[\w-]*(?<!-stdin)\s+)(?!-)' + _VALUE, re.I), lambda m: m.group(1) + MASK),
)
# the password of the programs that take it as an argument: curl -u user:password, mysql -p<password>, sshpass -p <password>,
# useradd -p <hash>, kubectl create secret --from-literal=name=<value>
RE_HTTP_TOOL = re.compile(r'(?<![\w.-])(?:curl|wget|http|https|aria2c|lftp)(?![\w.-])')
RE_HTTP_USER = re.compile(r'((?<!\S)(?:-u|--user|--proxy-user|--http-user|--ftp-user)[ =]?[^\s:]+:)\S+')
RE_MYSQL_TOOL = re.compile(r'(?<![\w.-])(?:mysql\w*|mariadb[\w-]*)(?![\w.-])')
RE_MYSQL_P = re.compile(r'((?<!\S)-p)(?!' + re.escape(MASK) + r')\S+')
RE_USERADD_P = re.compile(r'(\b(?:useradd|usermod)\b.*?\s(?:-p|--password)[ =])(?!' + re.escape(MASK) + r')\S+')
RE_LITERAL = re.compile(r'(--from-literal=[^\s=]+=)\S+')        # kubectl / oc create secret
RE_SSHPASS = re.compile(r'(\bsshpass\s+-p\s*)(?!' + re.escape(MASK) + r')\S+')
# echo <secret> | passwd --stdin user, printf ... | chpasswd, ... | podman login --password-stdin
RE_PIPED = re.compile(r'(\b(?:echo|printf)\s+)(.+?)(\s*\|[^|]*(?:\bchpasswd\b|\bpasswd\b|\bkinit\b|--password-stdin|\bcryptsetup\b))')


def mask(command):
    """(the command line with every secret it shows replaced by <redacted>, how many values were replaced)."""
    before = str(command or '')
    text = before
    # the programs' own forms first: `-p<password>` would read as an option named "password" below
    if RE_HTTP_TOOL.search(text):
        text = RE_HTTP_USER.sub(lambda m: m.group(1) + MASK, text)
    if RE_MYSQL_TOOL.search(text):
        text = RE_MYSQL_P.sub(lambda m: m.group(1) + MASK, text)
    text = RE_SSHPASS.sub(lambda m: m.group(1) + MASK, text)
    text = RE_USERADD_P.sub(lambda m: m.group(1) + MASK, text)
    text = RE_LITERAL.sub(lambda m: m.group(1) + MASK, text)
    text = RE_PIPED.sub(lambda m: m.group(1) + MASK + m.group(3), text)
    for rx, repl in MASKS:
        text = rx.sub(repl, text)
    return text, max(0, text.count(MASK) - before.count(MASK))


# ---------------------------------------------------------------- the files

def sources(report):
    """The logs to read, in the order a line is kept from: the journal first (the Log Viewer lists it), then the
    authentication log, the cron log and the syslog; of each, the live file and its newest rotations."""
    out = []
    for family in FAMILIES:
        files = []
        for pattern in family:
            files += report.glob(pattern)
        files = [f for f in files if report.signature([f])[0][1] > 0]
        if family is JOURNALS:
            files = [f for f in JOURNALS if f in files][:1]
        elif family[0] == 'var/log/cron*':
            files = [f for f in files if re.search(r'/cron([-.][\w.-]+)?$', f)]
        out += files[-FILES_MAX:]
    return out


def accounts(report):
    """{uid: name} of etc/passwd (the first name of a uid), for the audit records' numbers."""
    out = {}
    for name, _kind, uid, _shell in sec_logins.passwd(report) or ():
        out.setdefault(uid, name)
    return out


# ---------------------------------------------------------------- the lines

def _row(e, source, command, user='', target='', tty='', pwd='', result=''):
    return {'_when': e['ts'], 'host': sc.text(e['host'], 100), 'source': source, 'user': sc.text(user, 100), 'target': sc.text(target, 100),
            'tty': sc.text('' if tty in ('unknown', 'none', '(none)', '?') else tty, 60), 'pwd': sc.text(pwd, 300), 'result': sc.text(result, 120),
            '_raw': command, '_term': e['pid'] if len(e['pid']) >= 3 else '', '_pid': e['pid']}


def sudo_line(e, open_rows):
    """sudo's line: the fields before COMMAND= are KEY=value, or the words of a refusal."""
    m = RE_SUDO.match(e['message'])
    if not m:
        return None
    user, rest = m.group(1), m.group(2)
    if rest.startswith('(command continued) '):
        row = open_rows.get(e['pid'])
        if row is not None and len(row['_raw']) < COMMAND_MAX * 2:
            row['_raw'] += ' ' + rest[len('(command continued) '):]        # sudo cuts a long line at a space
        return None
    head, sep, command = rest.partition('COMMAND=')
    if not sep:
        return None
    fields, words = {}, []
    for part in head.split(' ; '):
        part = part.strip()
        key, eq, value = part.partition('=')
        if eq and key.isupper():
            fields[key] = value
        elif part:
            words.append(part)
    row = _row(e, 'sudo', command, user=user, target=fields.get('USER', ''), tty=fields.get('TTY', ''), pwd=fields.get('PWD', '') or fields.get('CWD', ''),
               result=('Refused: ' + '; '.join(words)) if words else '')
    open_rows[e['pid']] = row
    return row


def su_line(e):
    msg = e['message']
    m = RE_SU.match(msg)
    if m:
        return _row(e, 'su', 'su', user=m.group(3), target=m.group(2), tty=m.group(4), result='Failed' if m.group(1) else '')
    m = RE_SU_SHADOW.match(msg)
    if m:
        return _row(e, 'su', 'su', user=m.group(3), target=m.group(2), result='Failed' if m.group(1) == 'FAILED' else '')
    return None


def pkexec_line(e):
    m = RE_PKEXEC.match(e['message'])
    if not m:
        return None
    refused = '' if m.group(2) == 'Executing command' else 'Refused: ' + m.group(2).split(': ', 1)[-1].strip()
    return _row(e, 'pkexec', m.group(6), user=m.group(1), target=m.group(3), tty=m.group(4), pwd=m.group(5), result=refused)


def cron_line(e, line):
    m = _jobs.RE_LOG_CMD.match(line)
    return _row(e, 'cron', m.group(3), user=m.group(2), target=m.group(2)) if m else None


def run_line(e):
    m = RE_RUN.match(e['message'])
    if not m:
        return None
    row = _row(e, 'systemd-run', m.group(2) or m.group(3))
    row['_term'] = m.group(1) or 'Started ' + m.group(3).split()[0]       # the unit, else the program: systemd's pid is in every line of it
    return row


def audit_line(e, names, events, last):
    """An audit record of the journal: USER_CMD is a command; EXECVE is one, with the user of its event's SYSCALL
    record and the directory of its CWD record."""
    msg = e['message']
    m = RE_AUDIT_KERNEL.match(msg) if e['process'] == 'kernel' else RE_AUDIT_NAMED.match(msg)
    if not m:
        return None
    if e['process'] == 'kernel':
        kind, key, body, stamp = AUDIT_TYPES.get(m.group(1)), 's' + m.group(3), m.group(4), m.group(2)
    else:
        kind, key, body, stamp = m.group(1), 'p' + e['pid'], m.group(2), ''
    if not kind:
        return None
    name = lambda uid: '' if uid in ('', NOBODY) else names.get(uid, 'UID ' + uid)     # noqa: E731
    uid, auid, tty = RE_UID.search(body), RE_AUID.search(body), RE_TTY.search(body)
    if kind == 'SYSCALL':
        while len(events) >= EVENTS_MAX:
            events.pop(next(iter(events)))
        events[key] = {'uid': uid.group(1) if uid else '', 'auid': auid.group(1) if auid else '', 'tty': sec_selinux._value(tty)}
        return None
    if kind == 'CWD':
        row = last.get(key)
        if row is not None and not row['pwd']:
            row['pwd'] = sc.text(sec_selinux._value(RE_CWD.search(body)), 300)
        return None
    if kind == 'USER_CMD':
        command = sec_selinux._value(sec_selinux.RE_CMD.search(body))
        if not command:
            return None
        who = name(auid.group(1) if auid else '') or name(uid.group(1) if uid else '')
        row = _row(e, 'audit', command, user=who, tty=sec_selinux._value(tty), pwd=sec_selinux._value(RE_CWD.search(body)), result='Failed' if 'res=failed' in body else '')
        row['_kind'], row['_term'] = 'USER_CMD', stamp or row['_term']
        return row
    args = {}
    for a in sec_selinux.RE_ARG.finditer(body):         # a long argument comes in pieces
        piece = a.group(2) if a.group(2) is not None else sec_selinux._unhex(a.group(3))
        args[int(a.group(1))] = args.get(int(a.group(1)), '') + piece
    if not args:
        return None
    row = last.get(key)
    if row is not None and row.get('_more'):            # a long command comes in several EXECVE records
        row['_raw'] += ' ' + ' '.join(text for _i, text in sorted(args.items()))
        return None
    call = events.pop(key, None) or {}
    who, runs_as = name(call.get('auid', '')), name(call.get('uid', ''))
    row = _row(e, 'audit', ' '.join(text for _i, text in sorted(args.items())), user=who or runs_as, target=runs_as, tty=call.get('tty', ''))
    row['_kind'], row['_more'], row['_term'] = 'EXECVE', True, stamp or row['_term']       # the kernel's lines carry the event's stamp, journald's the pid
    while len(last) >= EVENTS_MAX:
        last.pop(next(iter(last)))
    last[key] = row
    return row


def _trim(rows):
    """The newest ROWS_MAX of the rows; sudo's audit record of a command its own line gave goes first: one run, listed once."""
    by_sudo = {(r['_pid'], r['_raw'].strip()) for r in rows if r['source'] == 'sudo' and r['_pid']}
    kept = [r for r in rows if not (r.get('_kind') == 'USER_CMD' and (r['_pid'], r['_raw'].strip()) in by_sudo)]
    kept.sort(key=lambda r: (r['_when'], r['source'], r['_raw']), reverse=True)
    return kept[:ROWS_MAX], len(rows) - len(kept)


def scan(report, files, taken):
    """Every command of these logs: (the newest ROWS_MAX rows, newest first, each command line masked; how many the
    logs held). What is kept after the scan holds no secret: the command as logged is dropped here."""
    names = accounts(report)
    year = taken.year if taken else None
    seen, rows, total = set(), [], 0
    for rel in files:
        open_rows, events, last = {}, {}, {}
        for line in report.lines(rel):
            # the words every line read below holds: most of a journal passes none of them
            if ('COMMAND=' not in line and ' CMD (' not in line and 'su[' not in line and 'su:' not in line and 'audit' not in line and 'Started ' not in line
                    and '(command continued)' not in line):
                continue
            e = log_viewer.parse_journal_line(line, year, taken)
            if not e:
                continue
            proc = e['process']
            if proc == 'sudo':
                row = sudo_line(e, open_rows)
            elif proc == 'su':
                row = su_line(e)
            elif proc == 'pkexec':
                row = pkexec_line(e)
            elif proc.lower() in ('crond', 'cron'):
                row = cron_line(e, line)
            elif proc == 'audit' or (proc == 'kernel' and e['message'].startswith('audit: type=')):
                row = audit_line(e, names, events, last)
            elif proc == 'systemd':
                row = run_line(e)
            else:
                row = None
            if row is None:
                continue
            key = hash((e['ts'].replace(microsecond=0), proc, e['pid'], e['message'].strip()))
            if key in seen:                 # the same line in the journal and in var/log/secure
                if proc == 'sudo':
                    open_rows.pop(e['pid'], None)
                continue
            seen.add(key)
            row['file'] = rel
            rows.append(row)
            total += 1
            if len(rows) >= ROWS_MAX * 4:
                rows, twice = _trim(rows)
                total -= twice
    rows, twice = _trim(rows)
    total -= twice
    out = []
    for r in rows:
        command, n = mask(r['_raw'][:COMMAND_MAX * 2])
        out.append({'_when': r['_when'], 'host': r['host'], 'source': r['source'], 'user': r['user'], 'target': r['target'], 'tty': r['tty'], 'pwd': r['pwd'], 'result': r['result'],
                    'command': sc.text(command, COMMAND_MAX), 'masked': bool(n), 'file': r['file'], '_term': r['_term']})
    return out, total


def log_link(root, row):
    """The row's "Open logs": the Log Viewer on the file the line was read from, the minute of the line, searched for
    what tells the line from the others of that minute - its process id (the viewer searches the pid column too), an
    audit event's stamp, a transient unit's name; never a part of the command's arguments, so no secret is in a link.
    '' for a file the viewer does not list (var/log/cron, a compressed rotation)."""
    name = log_viewer.listed_name(root, row['file']) if root else ''
    if not name or ',' in name or '*' in name:
        return ''
    start = row['_when'].replace(second=0, microsecond=0)
    query = sc.log_query([name]) + f"&from={start:%Y-%m-%dT%H:%M}&to={start + timedelta(minutes=1):%Y-%m-%dT%H:%M}"
    term = row['_term'] if ',' not in row['_term'] else ''
    return query + (('&q=' + quote(term, safe='')) if term else '')


def findings_for(data, files):
    """The Findings strip: how many commands of each source, the ones sudo ran as root and by whom, the refused ones,
    what was left out - all informational (a masked value says so itself, in its cell: no line counts them); a report with none of the logs says so, never a pass."""
    if not files:
        return [no_data('No journal or authentication log in this sosreport', LOOKED, 'sos ran without the logs plugin')]
    rows = data['rows']
    if not rows:
        return [finding('info', 'No command in the logs of this sosreport', 'Read ' + ', '.join(files) + ': no sudo, su, pkexec or cron line, no audit command record, no transient unit.')]
    out = [finding('info', f"{data['total']:,} command{'s' if data['total'] != 1 else ''} in the logs".replace(',', ' '),
                   ', '.join(f"{s} {n}" for s, n in data['by_source']) + f". First {rows[-1]['when']}, last {rows[0]['when']}.", count=data['total'])]
    as_root = [r for r in rows if r['source'] == 'sudo' and r['target'] == 'root' and not r['result']]
    if as_root:
        by = {}
        for r in as_root:
            by[r['user']] = by.get(r['user'], 0) + 1
        top = sorted(by.items(), key=lambda kv: (-kv[1], kv[0]))
        out.append(finding('info', f"{len(as_root)} command{'s' if len(as_root) != 1 else ''} run as root through sudo",
                           'By ' + ', '.join(f"{u} ({n})" for u, n in top[:TOP]) + (f" and {len(top) - TOP} more" if len(top) > TOP else '') + '.', count=len(as_root)))
    refused = [r for r in rows if r['result']]
    if refused:
        out.append(finding('info', f"{len(refused)} command{'s' if len(refused) != 1 else ''} refused or failed", 'The Result column says what the log gives as the reason.', count=len(refused)))
    if data['total'] > len(rows):
        out.append(finding('info', f"The newest {len(rows):,} commands are listed".replace(',', ' '), f"The logs hold {data['total']:,}.".replace(',', ' ')))
    return sort_findings(out)


def parse(directory):
    report = sc.Report(directory)
    taken = hf.report_time(report)
    files = sources(report)
    found, total = sc.scan_once('commands', report, files, lambda: scan(report, files, taken)) if files else ([], 0)
    rows = []
    for r in found:
        when = r['_when']
        rows.append({'when': hf.stamp(when), 'sort': hf.sort_key(when), 'age': (taken - when).days if taken and when <= taken else None,
                     'user': r['user'], 'target': r['target'], 'source': r['source'], 'command': r['command'], 'masked': r['masked'], 'result': r['result'],
                     'tty': r['tty'], 'pwd': r['pwd'], 'host': r['host'], 'file': r['file'], 'logs': log_link(report.root, r)})
    count = lambda key, value: sum(1 for r in rows if r[key] == value)      # noqa: E731
    data = {'rows': rows, 'total': total, 'masked': count('masked', True), 'taken': hf.stamp(taken),
            'sources': [s for s in SOURCES if count('source', s)],
            'by_source': [(s, count('source', s)) for s in SOURCES if count('source', s)],
            'users': sorted({r['user'] for r in rows if r['user']}), 'targets': sorted({r['target'] for r in rows if r['target']}),
            'periods': list(PERIODS) if any(r['age'] is not None for r in rows) else []}
    data['findings'] = findings_for(data, files)
    return data
