"""Security > Logins & Accounts of a sosreport: who logged in, from where, who tried, and which accounts can
(checks L1-L14).

Read: the authentication log - var/log/secure* (auth.log* on Debian), else the journal sos captured
(sos_commands/logs/journalctl_--no-pager), else var/log/messages* - once, as a stream, into counters per source
address and account (at most TRACK_MAX of each; the rest is counted, not named); `last -F` (the login plugin) for
the sessions wtmp remembers; etc/passwd (the name, the UID, the shell and whether the password field is 'x' - the
field's value is never kept); etc/sudoers and etc/sudoers.d; the host's own subnets from `ip address`.

Brute force beyond one address (L11-L14), from the same pass over the authentication log - it is never read twice:

    L11  one account from many addresses: per account, the failures of each address (at most DIST_ADDRS_MAX addresses
         an account, DIST_ACCOUNTS_MAX accounts); the addresses L1 lists are left out, so nothing is counted twice.
    L12  one address, many accounts: per address, the distinct names it tried (hashed, at most SPRAY_NAMES_MAX a
         address, SPRAY_ADDRS_MAX addresses). The names are never kept or shown: people type passwords there.
    L13  accounts locked by pam_faillock: its two log lines, and the output of `faillock` (sos's pam plugin runs it)
         against deny of etc/security/faillock.conf or of the pam_faillock lines in etc/pam.d.
    L14  services other than sshd: PAM's "authentication failure; ... rhost=" of any other service in the same log
         (vsftpd, cockpit, dovecot: none of them has a log of its own in a sosreport); Dovecot's and Postfix's own
         lines in the mail log (var/log/maillog*, mail.log* - one pass of its own over a different file, or the
         journal's lines when that is what the authentication scan reads); and the answers 401 and 403 that the scan of
         the web access logs counted (sec_web: no second pass over them).

L6 (accounts changed) has two sources: the lines of the authentication log and the account records of the audit log,
which sec_selinux's one pass over audit.log collects - a change both hold is listed once.

Not in a sosreport, so not judged: /etc/shadow (empty or weak passwords), lastb (failed logins of btmp),
authorized_keys, the shell histories."""
import ipaddress
import re

from parsers.findings import human_count

from . import _seccheck as sc
from . import sec_selinux, sec_web

SUB = 'sec_logins'
PAGE = sc.checks_page(SUB, 'Logins & Accounts checks')
AUTH_LOGS = ('var/log/secure*', 'var/log/auth.log*')
JOURNALS = ('sos_commands/logs/journalctl_--no-pager', 'sos_commands/logs/journalctl_--no-pager_--boot', 'sos_commands/logs/journalctl_--no-pager_--catalog_--boot')
MESSAGES = ('var/log/messages*',)
LOOKED_LOGS = ['var/log/secure*', 'var/log/auth.log*', JOURNALS[0], 'var/log/messages*']
LAST = ('sos_commands/login/last_-F', 'sos_commands/login/last', 'last')
IP_ADDR = ('sos_commands/networking/ip_-d_address', 'sos_commands/networking/ip_address', 'ip_addr')
BRUTE_FORCE = 20            # failures from one address
AFTER_FAILURES = 5          # failures before a success from the same address
TRACK_MAX = 20000           # distinct addresses / accounts counted by name
OTHERS = '… others'    # the counter of everything past TRACK_MAX
NOLOGIN = ('nologin', 'false', 'sync', 'shutdown', 'halt')
# ---- L11-L14
DIST_FAILURES = 20          # L11: failures on one account ...
DIST_ADDRESSES = 5          # ... from this many addresses that each stay below BRUTE_FORCE
DIST_ACCOUNTS_MAX = 5000    # accounts whose addresses are counted
DIST_ADDRS_MAX = 64         # addresses counted for one account
SPRAY_ACCOUNTS = 10         # L12: distinct accounts tried from one address
SPRAY_ADDRS_MAX = 5000      # addresses whose names are counted
SPRAY_NAMES_MAX = 64        # names counted for one address
SERVICE_FAILURES = 20       # L14: failures of one service from one address
MAIL_LOGS = ('var/log/maillog*', 'var/log/mail.log*')
FAILLOCK = 'sos_commands/pam/faillock'
FAILLOCK_CONF = 'etc/security/faillock.conf'
FAILLOCK_DENY = 3           # pam_faillock's default
# the PAM services L14 does not count: sshd is L1's, the rest are local (sudo and su are L10's)
PAM_NOT_COUNTED = ('sshd', 'sudo', 'sudo-i', 'su', 'su-l', 'login', 'polkit-1', 'gdm-password', 'systemd-user')
# a service L14 knows: (its name, what says it is installed, the package's name, where its failures are logged)
SERVICES = (('dovecot', ('etc/dovecot', 'sos_commands/dovecot'), 'dovecot', 'mail'), ('postfix', ('etc/postfix', 'sos_commands/postfix'), 'postfix', 'mail'),
            ('vsftpd', ('etc/vsftpd',), 'vsftpd', 'auth'), ('cockpit', ('etc/cockpit', 'sos_commands/cockpit'), 'cockpit-ws', 'auth'))
RE_SERVICE_PACKAGE = re.compile(r'^(?:ii\s+)?(dovecot|postfix|vsftpd|cockpit-ws)(?:-core)?[-\s:]+\d')
RE_INVALID = re.compile(r'Invalid user (\S*) from (\S+)')
RE_FAILLOCK = re.compile(r'pam_faillock\(([\w.-]+):\w+\): (?:Consecutive login failures for user (\S+) account temporarily locked|User (\S+) is temporarily locked out due to \d+ consecutive failed login attempts)')
# pam_unix (modules/pam_unix/support.c): "authentication failure; logname=%s uid=%d euid=%d tty=%s ruser=%s rhost=%s" and "%d more authentication failure%s; ..."
RE_PAM_FAILURE = re.compile(r'pam_\w+\(([\w.-]+):auth\): (?:(\d+) more )?authentication failures?;.*?\brhost=(\S+)')
# Dovecot (src/login-common/client-common.c): "... (auth failed, 3 attempts in 12 secs): user=<name>, method=PLAIN, rip=203.0.113.5, lip=..."
RE_DOVECOT = re.compile(r'auth failed, (\d+) attempts? in \d+ secs.*?\brip=([0-9A-Fa-f.:]+)')
# Postfix (src/smtpd/smtpd_sasl_glue.c): "warning: unknown[203.0.113.5]: SASL LOGIN authentication failed: ..."
RE_POSTFIX = re.compile(r'\[([0-9A-Fa-f.:]+)\]: SASL \S+ authentication failed')
RE_FAILLOCK_USER = re.compile(r'^(\S+):\s*$')
RE_FAILLOCK_ROW = re.compile(r'^(\d{4}-\d\d-\d\d \d\d:\d\d:\d\d)\s+(RHOST|TTY|SVC)\s+(.*?)\s+([VI])\s*$')
RE_DENY = re.compile(r'\bdeny\s*=\s*(\d+)')
# the authentication log in the Log Viewer (var/log/secure*, auth.log* on Debian; the journal - the viewer's default - in a
# report without one, which is also what the scan reads then), searched for `term`
_LOG = lambda term: sc.log_action('Open the secure log', sc.AUTH_LOG, term, 'the authentication log (var/log/secure, else the journal)')   # noqa: E731
ACTIONS = {'L3': [{'label': 'Open SSH & Authentication', 'tab': 'security', 'sub_tab': 'sec_ssh', 'query': 'S1', 'title': 'Security > SSH & Authentication, searched for S1'}]}

RE_FAILED = re.compile(r'Failed (\S+) for (invalid user )?(\S*) from (\S+) port')
RE_ACCEPTED = re.compile(r'Accepted (\S+) for (\S+) from (\S+) port')
RE_PREAUTH = re.compile(r'(?:Connection closed by|Disconnected from) (?:authenticating|invalid) user (\S*) (\S+) port')
RE_NEW_USER = re.compile(r'useradd\[\d+\]: new user: name=([^,\s]+), UID=(\d+)')
RE_NEW_GROUP = re.compile(r'groupadd\[\d+\]: new group: name=([^,\s]+)')
RE_ADD_GROUP = re.compile(r"usermod\[\d+\]: add '([^']+)' to group '([^']+)'")
RE_NOT_SUDOER = re.compile(r'sudo(?:\[\d+\])?:\s+(\S+) : user NOT in sudoers')
RE_SUDO_WRONG = re.compile(r'sudo(?:\[\d+\])?:\s+(\S+) : (\d+) incorrect password attempt')
RE_SU_FAILED = re.compile(r'su(?:\[\d+\])?: FAILED SU \(to (\S+)\) (\S+) on')
ACTIONS.update({
    'L6': [_LOG('useradd,groupadd,usermod'), sc.log_action('Open the audit log', sc.AUDIT_LOG, 'ADD_USER,DEL_USER,USER_MGMT,ADD_GROUP,DEL_GROUP,GRP_MGMT', 'the audit log and its rotated files')],
    'L11': [_LOG('Failed password')], 'L12': [_LOG('Invalid user')],
    'L13': [{'label': 'Open SSH & Authentication', 'tab': 'security', 'sub_tab': 'sec_ssh', 'query': 'S11', 'title': 'Security > SSH & Authentication, searched for S11'}, _LOG('pam_faillock')],
    'L14': [{'label': 'Open Web Access Logs', 'tab': 'security', 'sub_tab': 'sec_web', 'query': '', 'title': 'Security > Web Access Logs'}, _LOG('authentication failure'),
            sc.log_action('Open the mail log', sc.MAIL_LOG, 'auth failed,authentication failed', 'the mail log (var/log/maillog, else the journal)')]})
RE_INET = re.compile(r'^\s+inet6? (\S+)')
ADMIN_GROUPS = ('wheel', 'sudo', 'root', 'adm')


def auth_sources(report):
    """(the files to read, oldest first; the family they belong to) - the first family the report holds."""
    for family in (AUTH_LOGS, JOURNALS, MESSAGES):
        files = []
        for pattern in family:
            files += report.glob(pattern)
        files = [f for f in files if report.signature([f])[0][1] > 0]
        if files:
            # a rotated file (secure-20261005, secure.1.gz) is older than the live one: read it first, so "a success
            # after failures" keeps its order
            live = [f for f in files if f in ('var/log/secure', 'var/log/auth.log', 'var/log/messages') or f in JOURNALS]
            return ([f for f in files if f not in live] + live)[-12:] if family is not JOURNALS else files[:1], family
    return [], None


def _bump(counter, key, n=1):
    if key in counter or len(counter) < TRACK_MAX:
        counter[key] = counter.get(key, 0) + n
        return True
    counter[OTHERS] = counter.get(OTHERS, 0) + n
    return False


def mail_line(line, counter):
    """A line of the mail log (or of the journal): Dovecot's and Postfix's failed logins, into {(service, address): n}."""
    if 'auth failed' in line:
        m = RE_DOVECOT.search(line)
        if m:
            _bump(counter, ('dovecot', m.group(2)), int(m.group(1)) or 1)
    elif 'authentication failed' in line and 'SASL' in line:
        m = RE_POSTFIX.search(line)
        if m:
            _bump(counter, ('postfix', m.group(1)))


class Stamp(str):
    """A line's time as the log writes it, with the file the line is in: a row that states the time opens that file."""
    file = ''


def _event(clock, ts, note=''):
    """item()'s at and logs of a row that is one line of the authentication log: the line's second on the Log
    Viewer's clock, in the file that holds the line (every file read, when the stamp does not say)."""
    return {'at': sc.at(clock(ts), note=note) if clock else None, 'logs': [ts.file] if getattr(ts, 'file', '') else None}


def _scan(report, files):
    s = {'lines': 0, 'failed': {}, 'failed_users': {}, 'preauth': {}, 'accepted': {}, 'accepted_total': 0, 'root': [], 'after': [], 'users_added': [], 'groups_added': [], 'memberships': [],
         'sudo': [], 'first': '', 'last': '', 'files': files, 'by_account': {}, 'by_account_left': 0, 'tried': {}, 'tried_left': 0, 'locked': {}, 'pam': {}, 'mail': {}}
    failed, preauth = s['failed'], s['preauth']
    by_account, tried = s['by_account'], s['tried']

    def attempt(user, addr, invalid, slot):
        """L11 and L12: a failure of `user` from `addr` (slot 0: a "Failed" line, 1: a closed pre-authentication connection, None: an "Invalid user" line, which only names the account)."""
        if slot is not None:
            a = by_account.get(user)
            if a is None:
                if len(by_account) >= DIST_ACCOUNTS_MAX:
                    s['by_account_left'] += 1
                    a = None
                else:
                    a = by_account[user] = {'invalid': invalid, 'addrs': {}, 'more': 0}
            if a is not None:
                counts = a['addrs'].get(addr)
                if counts is None:
                    if len(a['addrs']) >= DIST_ADDRS_MAX:
                        a['more'] += 1
                    else:
                        counts = a['addrs'][addr] = [0, 0]
                if counts is not None:
                    counts[slot] += 1
        t = tried.get(addr)
        if t is None:
            if len(tried) >= SPRAY_ADDRS_MAX:
                s['tried_left'] += 1
                return
            t = tried[addr] = set()
        if len(t) < SPRAY_NAMES_MAX:
            t.add(user)             # the names leave the scan as two numbers (below): how many, and how many are accounts of this host

    for rel in files:
        for line in report.lines(rel):
            s['lines'] += 1
            # the words every line read below holds: most of a journal passes none of them
            if ('sshd' not in line and 'sudo' not in line and 'useradd' not in line and 'usermod' not in line and 'groupadd' not in line and 'su[' not in line and 'su:' not in line
                    and 'pam_' not in line and 'auth failed' not in line and 'SASL' not in line):
                continue
            ts = Stamp(line[:15])
            ts.file = rel
            if not s['first']:
                s['first'] = ts
            s['last'] = ts
            if 'pam_faillock(' in line:
                m = RE_FAILLOCK.search(line)
                if m:
                    user = m.group(2) or m.group(3)
                    if user in s['locked'] or len(s['locked']) < sc.ITEMS_MAX:
                        lock = s['locked'].setdefault(user, {'n': 0, 'last': ts, 'services': []})
                        lock['n'] += 1 if m.group(2) else 0         # the first line is written once per lock, the second at every attempt while locked
                        lock['last'] = ts
                        if m.group(1) not in lock['services'] and len(lock['services']) < 6:
                            lock['services'].append(m.group(1))
                continue
            if 'authentication failure' in line and 'rhost=' in line and 'pam_' in line:
                m = RE_PAM_FAILURE.search(line)
                if m and m.group(1) not in PAM_NOT_COUNTED:
                    _bump(s['pam'], (m.group(1), m.group(3)), int(m.group(2) or 1))
                if m:
                    continue
            if 'auth failed' in line or 'SASL' in line:
                mail_line(line, s['mail'])
                if 'sshd' not in line:
                    continue
            if 'sshd' in line:
                if 'Failed ' in line:
                    m = RE_FAILED.search(line)
                    if m:
                        _bump(failed, m.group(4))
                        _bump(s['failed_users'], m.group(3) or '(none)')
                        attempt(m.group(3) or '(none)', m.group(4), bool(m.group(2)), 0)
                elif 'Invalid user ' in line:
                    m = RE_INVALID.search(line)
                    if m:
                        attempt(m.group(1) or '(none)', m.group(2), True, None)
                elif 'Accepted ' in line:
                    m = RE_ACCEPTED.search(line)
                    if m:
                        method, user, addr = m.groups()
                        s['accepted_total'] += 1
                        _bump(s['accepted'], (user, addr))
                        if user == 'root' and len(s['root']) < sc.ITEMS_MAX:
                            s['root'].append((ts, addr, method))
                        before = failed.get(addr, 0)
                        if before >= AFTER_FAILURES and len(s['after']) < sc.ITEMS_MAX:
                            s['after'].append((ts, user, addr, before, method))
                elif '[preauth]' in line:
                    m = RE_PREAUTH.search(line)
                    if m:
                        _bump(preauth, m.group(2))
                        attempt(m.group(1) or '(none)', m.group(2), ' invalid user ' in line, 1)
            elif 'sudo' in line:
                m = RE_NOT_SUDOER.search(line)
                if m and len(s['sudo']) < sc.ITEMS_MAX:
                    s['sudo'].append((ts, m.group(1), 'is not in the sudoers file and ran sudo'))
                else:
                    m = RE_SUDO_WRONG.search(line)
                    if m and len(s['sudo']) < sc.ITEMS_MAX:
                        s['sudo'].append((ts, m.group(1), f"{m.group(2)} incorrect sudo password attempts"))
            elif 'useradd' in line:
                m = RE_NEW_USER.search(line)
                if m and len(s['users_added']) < sc.ITEMS_MAX:
                    s['users_added'].append((ts, m.group(1), int(m.group(2))))
            elif 'groupadd' in line:
                m = RE_NEW_GROUP.search(line)
                if m and len(s['groups_added']) < sc.ITEMS_MAX:
                    s['groups_added'].append((ts, m.group(1)))
            elif 'usermod' in line:
                m = RE_ADD_GROUP.search(line)
                if m and len(s['memberships']) < sc.ITEMS_MAX:
                    s['memberships'].append((ts, m.group(1), m.group(2)))
            elif 'FAILED SU' in line:
                m = RE_SU_FAILED.search(line)
                if m and len(s['sudo']) < sc.ITEMS_MAX:
                    s['sudo'].append((ts, m.group(2), f"failed su to {m.group(1)}"))
    # L12: the names an address tried leave the scan as numbers - how many, and how many of them are accounts of this host
    known = {a[0] for a in (passwd(report) or [])}
    s['tried'] = {addr: (len(names), len(names & known)) for addr, names in tried.items() if len(names) >= SPRAY_ACCOUNTS}
    # L11: only the accounts with enough failures from enough addresses are kept
    s['by_account'] = {user: a for user, a in by_account.items() if len(a['addrs']) + a['more'] >= DIST_ADDRESSES}
    return s


def mail_scan(report):
    """The one pass over the mail log - {(service, address): failures} with the files read - or None without one."""
    files = [f for pattern in MAIL_LOGS for f in report.glob(pattern) if report.signature([f])[0][1] > 0]
    live = [f for f in files if f in ('var/log/maillog', 'var/log/mail.log')]
    files = ([f for f in files if f not in live] + live)[-12:]
    if not files:
        return None

    def scan():
        counter, lines = {}, 0
        for rel in files:
            for line in report.lines(rel):
                lines += 1
                mail_line(line, counter)
        return {'failures': counter, 'files': files, 'lines': lines}
    return sc.scan_once('mail', report, files, scan)


def auth_scan(report):
    """The one pass over the authentication log (shared by the pages that read it), or None without one."""
    files, _family = auth_sources(report)
    if not files:
        return None
    return sc.scan_once('auth', report, files, lambda: _scan(report, files))


def last_sessions(report):
    """[(user, address, when)] of `last -F`: the sessions from an address; ([], None) without the capture."""
    rel = report.first(*LAST)
    if not rel:
        return [], None
    out = []
    for line in report.lines(rel):
        p = line.split()
        if len(p) < 4 or p[0] in ('reboot', 'shutdown', 'runlevel', 'wtmp', 'wtmpdb', 'btmp'):
            continue
        host = p[2]
        if host[:3] in ('Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun') or host.startswith(':') or host in ('-', 'tty', 'console'):
            continue
        if len(out) < 5000:
            out.append((p[0], host, ' '.join(p[3:8])))
    return out, rel


def passwd(report):
    """[(name, password kind, uid, shell)] of etc/passwd, or None. The password field is reduced to its kind at
    once - 'shadowed' (x), 'locked' (* or !), 'empty', 'hash' - and its value is never kept."""
    if not report.has('etc/passwd'):
        return None
    out = []
    for line in report.lines('etc/passwd'):
        p = line.split(':')
        if len(p) < 7 or line.startswith('#'):
            continue
        field = p[1]
        kind = 'shadowed' if field == 'x' else ('empty' if field == '' else ('locked' if field[0] in '*!' else 'hash'))
        out.append((p[0], kind, p[2], p[6].strip()))
    return out


def own_networks(report):
    """The host's directly connected networks from `ip address`; (None, looked) without the capture."""
    rel = report.first(*IP_ADDR)
    if not rel:
        return None, list(IP_ADDR[:2])
    nets = []
    for line in report.lines(rel):
        m = RE_INET.match(line)
        if m:
            try:
                nets.append(ipaddress.ip_interface(m.group(1)).network)
            except ValueError:
                continue
    return nets, [rel]


def _outside(addr, nets):
    try:
        ip = ipaddress.ip_address(addr.split('%')[0])
    except ValueError:
        return False        # a host name: the resolver's answer is not in the report
    if ip.is_loopback or ip.is_link_local:
        return False
    return not any(ip.version == n.version and ip in n for n in nets)


def sudo_rules(report):
    """[(file, who, the rule's kind)] of the sudoers rules that give ALL without a password or switch
    authentication off; (None, looked) when no sudoers file is in the report."""
    files = [f for f in ['etc/sudoers'] + report.glob('etc/sudoers.d/*') if report.has(f)]
    if not files:
        return None, ['etc/sudoers', 'etc/sudoers.d/*']
    out = []
    for rel in files:
        for raw in report.lines(rel):
            line = raw.strip()
            if not line or (line.startswith('#') and not line.startswith(('#include', '#includedir'))):
                continue
            if line.startswith('Defaults'):
                if '!authenticate' in line:
                    who = line.split(None, 1)[0]
                    out.append((rel, who.partition(':')[2] or 'everyone', 'Defaults !authenticate: sudo never asks for a password', 'High'))
                continue
            who = line.split()[0]
            if who in ('User_Alias', 'Runas_Alias', 'Host_Alias', 'Cmnd_Alias') or '=' not in line:
                continue
            spec = line.split('=', 1)[1].replace(' ', '')
            if 'NOPASSWD:' in spec.upper():
                cmds = spec.upper().split('NOPASSWD:', 1)[1]
                if cmds == 'ALL' or cmds.startswith('ALL,') or ',ALL' in cmds:
                    out.append((rel, who, 'NOPASSWD: ALL - every command as root without a password', 'High' if who in ('ALL', '%users') else 'Medium'))
            elif who == 'ALL' and spec.upper().endswith('ALL'):
                out.append((rel, who, 'every user may run every command', 'High'))
    return out, files


def accounts_changed(report, scan, audit, log_names, ranged, clock=None):
    """L6's result from its two sources. A change of the authentication log whose account or group the audit log has
    records for is listed once, with what the audit log adds; what only the audit log holds follows."""
    users = sec_selinux._account_names(report)
    recorded = dict(audit['accounts']) if audit else {}
    audit_names = (', '.join(audit['files'][:3]) + (' …' if len(audit['files']) > 3 else '')) if audit else ''

    def said(c, groups=True):
        ops = ', '.join(f"{op}{f' × {n}' if n > 1 else ''}" for op, n in c['ops'].items())
        who = ', '.join(sec_selinux._who(u, users) for u in c['auids'])
        return ((ops or 'only refused attempts') + (f" (to {', '.join(c['groups'])})" if groups and c['groups'] else '') + (f", by {who}" if who else '')
                + (f", {c['refused']} refused" if c['refused'] else '') + f"; {sec_selinux._span(c['first'], c['last'])}")

    items, sev, used = [], None, set()
    # what the authentication log names: its audit records are said with its first line, never as a line of their own
    mentioned = ({('Account', n) for _t, n, _u in (scan['users_added'] if scan else ())} | {('Group', n) for _t, n in (scan['groups_added'] if scan else ())}
                 | {('Account', n) for _t, n, _g in (scan['memberships'] if scan else ())})

    def add(kind, name, what, ts):
        c = recorded.get((kind, name)) if (kind, name) not in used else None
        if c is not None:
            used.add((kind, name))
            what += f"; the audit log has it too: {said(c)}"
        # each log opens at its own time: the authentication log at the line's second, the audit log over its records
        line = _event(clock, ts)
        at = {'log': line['at'], 'audit': sec_selinux._at_span(c['first'], c['last']) if c is not None else None}
        logs = (line['logs'] + (audit['files'][:3] if c is not None else [])) if line['logs'] else None
        items.append(sc.item(name, what, kind=kind, where=', '.join(x for x in (log_names, audit_names if c is not None else '') if x), at=at, logs=logs))

    for ts, name, uid in (scan['users_added'] if scan else ()):
        add('Account', name, f"account created at {ts} with UID {uid}", ts)
        sev = 'High' if uid == 0 else sev
    for ts, name in (scan['groups_added'] if scan else ()):
        add('Group', name, f"group created at {ts}", ts)
    for ts, name, group in (scan['memberships'] if scan else ()):
        add('Account', name, f"added to the group {group} at {ts}", ts)
        sev = 'High' if group in ADMIN_GROUPS else sev
    for (kind, name), c in sorted(recorded.items(), key=lambda kv: (kv[1]['first'], kv[0])):
        if any(g in ADMIN_GROUPS for g in c['groups']):
            sev = 'High'
        if (kind, name) not in used and (kind, name) not in mentioned:
            items.append(sc.item(name, f"in the audit log: {said(c)}", kind=kind, where=audit_names, at=sec_selinux._at_span(c['first'], c['last'])))
    sources = ' and '.join(x for x in (ranged, f"{human_count(audit['account_records'])} account record{'s' if audit['account_records'] != 1 else ''} of {audit_names}" if audit else '') if x)
    note = (f"no account or group change in {sources}" if not items else 'an administrative group or UID 0 is involved; ' + sources if sev else sources)
    note += '' if scan else '; no authentication log in the report: only the audit log was read'
    note += '' if audit else '; no audit log in the report: only the authentication log was read'
    return sc.judged('L6', items, note, severity=sev)


def faillock_state(report):
    """({account: [valid failures, the last one's time, its sources]} of `faillock`'s output - None without the
    capture -, deny, whether root is locked too, whether pam_faillock is in the PAM stack - None when no PAM file is
    in the report)."""
    deny, root_too, in_stack = FAILLOCK_DENY, False, None
    for rel in report.glob('etc/pam.d/*')[:80]:
        in_stack = bool(in_stack)
        for line in report.lines(rel):
            line = line.strip()
            if 'pam_faillock' in line and not line.startswith('#'):
                in_stack = True
                m = RE_DENY.search(line)
                deny = int(m.group(1)) if m else deny
                root_too = root_too or 'even_deny_root' in line
    for line in report.lines(FAILLOCK_CONF):         # the file's settings apply where the PAM line sets none
        line = line.strip()
        if line.startswith('#'):
            continue
        m = RE_DENY.match(line)
        if m:
            deny = int(m.group(1))
        root_too = root_too or line == 'even_deny_root'
    if not report.has(FAILLOCK):
        return None, deny, root_too, in_stack
    records, user = {}, None
    for line in report.lines(FAILLOCK):
        m = RE_FAILLOCK_USER.match(line)
        if m:
            user = m.group(1)
            if len(records) < TRACK_MAX:
                records.setdefault(user, [0, '', []])
            continue
        m = RE_FAILLOCK_ROW.match(line)
        if m and user in records and m.group(4) == 'V':
            r = records[user]
            r[0] += 1
            r[1] = max(r[1], m.group(1))
            if m.group(3) and m.group(3) not in r[2] and len(r[2]) < 4:
                r[2].append(m.group(3))
    return records, deny, root_too, in_stack


def installed_services(report):
    """({service: where its failures are logged} of the services L14 knows that are installed, whether the report
    holds a package list)."""
    found, listed = {}, False
    for name, dirs, _package, log in SERVICES:
        if any(report.has_dir(rel) for rel in dirs) or (name == 'cockpit' and report.has('etc/pam.d/cockpit')):
            found[name] = log
    for rel in sec_web.PACKAGE_LISTS:
        if report.has(rel):
            listed = True
            for line in report.lines(rel):
                m = RE_SERVICE_PACKAGE.match(line)
                if m:
                    name = 'cockpit' if m.group(1) == 'cockpit-ws' else m.group(1)
                    found[name] = next(log for n, _d, _p, log in SERVICES if n == name)
            break
    return found, listed


def brute_force(report, scan, log_names, ranged, no_log, clock=None):
    """L11 to L14."""
    out = []
    # L11, L12: from the authentication scan
    if not scan:
        out += [no_log('L11'), no_log('L12')]
    else:
        fails = dict(scan['failed'])
        for a, n in scan['preauth'].items():
            fails[a] = max(fails.get(a, 0), n)
        items, real = [], False
        for user, a in scan['by_account'].items():
            quiet = {addr: max(c) for addr, c in a['addrs'].items() if fails.get(addr, 0) < BRUTE_FORCE}
            total = sum(quiet.values()) + a['more']
            if len(quiet) + a['more'] >= DIST_ADDRESSES and total >= DIST_FAILURES:
                real = real or not a['invalid']
                most = max(quiet.values()) if quiet else 0
                items.append((total, sc.item(user, f"{total} failed logins from {len(quiet)}{' or more' if a['more'] else ''} addresses, none of them with {BRUTE_FORCE} or more failures of its own (at most {most} from one)"
                                             + ('; sshd calls it an invalid user: no such account' if a['invalid'] else ''), kind='Account', where=log_names)))
        items = [i for _n, i in sorted(items, key=lambda x: -x[0])]
        from_addresses = f"{len(scan['failed'])} address{'es' if len(scan['failed']) != 1 else ''} with failed logins in {ranged}"
        out.append(sc.judged('L11', items, from_addresses + (f"; {scan['by_account_left']} failures of accounts past the first {DIST_ACCOUNTS_MAX} were not counted" if scan['by_account_left'] else ''),
                             severity=None if real or not items else 'Low'))
        have_passwd = report.has('etc/passwd')
        ranked = sorted(scan['tried'].items(), key=lambda kv: (-kv[1][0], kv[0]))
        items = [sc.item(addr, f"tried {n}{' or more' if n >= SPRAY_NAMES_MAX else ''} accounts" + (f", {known} of them accounts of this host" if have_passwd else '')
                         + f"; {fails.get(addr, 0)} failed logins in all" + (' (L1 lists it too)' if fails.get(addr, 0) >= BRUTE_FORCE else ''), kind='Address', where=log_names) for addr, (n, known) in ranked]
        out.append(sc.judged('L12', items, from_addresses + (f"; the names of {scan['tried_left']} attempts from addresses past the first {SPRAY_ADDRS_MAX} were not counted" if scan['tried_left'] else ''),
                             severity='Low' if items and have_passwd and not any(known for _a, (_n, known) in ranked) else None))

    # L13: accounts locked by pam_faillock
    records, deny, root_too, in_stack = faillock_state(report)
    locked_log = scan['locked'] if scan else {}
    if records is None and not scan:
        out.append(sc.missing('L13', 'No `faillock` output and no authentication log in this sosreport', [FAILLOCK] + LOOKED_LOGS, 'sos ran without the pam and logs plugins'))
    elif in_stack is False and not locked_log and not any(r[0] for r in (records or {}).values()):
        out.append(sc.not_applicable('L13', 'pam_faillock is in no file of etc/pam.d: no account is ever locked after failed logins (S11)'))
    else:
        items = []
        for user, (valid, last, sources) in sorted((records or {}).items(), key=lambda kv: -kv[1][0]):
            if deny and valid >= deny and (user != 'root' or root_too):
                log = locked_log.get(user)
                items.append(sc.item(user, f"{valid} failures that still count in `faillock` (deny = {deny}): locked when sos ran unless the unlock time had passed since the last, {last}"
                                     + (f"; from {', '.join(sources)}" if sources else '') + (f"; the log shows {log['n']} lock{'s' if log['n'] != 1 else ''}, the last line at {log['last']}" if log else ''),
                                     kind='Account', where=FAILLOCK))
        listed = {i['name'] for i in items}
        for user, log in locked_log.items():
            if user not in listed:
                items.append(sc.item(user, f"locked {log['n'] or 'at least 1'} time{'s' if log['n'] != 1 else ''} in the log ({', '.join(log['services'])}), the last line at {log['last']}"
                                     + ('; not locked any more in `faillock`' if records is not None else ''), kind='Account', where=log_names,
                                     **_event(clock, log['last'], 'the last line of the lock')))
        note = (f"{len(records)} account{'s' if len(records) != 1 else ''} with failures in {FAILLOCK}, deny = {deny}" if records is not None else f"`faillock` is not in the report ({FAILLOCK}: sos's pam plugin): only the log's lines were read")
        note += f"; {ranged}" if scan else '; no authentication log in the report: only `faillock` was read'
        out.append(sc.judged('L13', items, note))

    # L14: services other than sshd
    out.append(other_services(report, scan, log_names))
    return out


def other_services(report, scan, log_names):
    """L14: failed logins per service and address - PAM's lines of the authentication log, the mail log, and the
    answers 401 and 403 the scan of the web access logs counted."""
    mail = mail_scan(report)
    web, web_files, haproxy = sec_web.access_scan(report)
    web = web if web and web['requests'] else None
    counts = {}             # (service, address) -> (failures, where): a service two logs show is counted once, by the larger number
    for source, where in ((scan['pam'] if scan else {}, log_names), (scan['mail'] if scan else {}, log_names), (mail['failures'] if mail else {}, ', '.join(mail['files'][:2]) if mail else '')):
        for key, n in source.items():
            if key != OTHERS and n > counts.get(key, (0, ''))[0]:
                counts[key] = (n, where)
    items = [sc.item(addr, f"{human_count(n)} failed logins to {service}", kind=service, where=where) for (service, addr), (n, where) in sorted(counts.items(), key=lambda kv: (-kv[1][0], kv[0])) if n >= SERVICE_FAILURES]
    for client, r in sorted((web['refused'] if web else {}).items(), key=lambda kv: (-(kv[1]['401'] + kv[1]['403']), kv[0])):
        items.append(sc.item(client, f"{r['minutes']} minute{'s' if r['minutes'] != 1 else ''} with {sec_web.AUTH_BURST} or more refused requests: {human_count(r['401'])} answers 401 and {human_count(r['403'])} answers 403; {r['first'] if r['first'] == r['last'] else r['first'] + ' to ' + r['last']}"
                             + ('; a private address: a proxy in front of the server, or a client of your own?' if sec_web.is_internal(client) else ''),
                             kind='web server', where=sec_web._where(sec_web.client_files(r, web_files)), link=sec_web._client_link(client, web_files), logs=sec_web.client_files(r, web_files),
                             at=sec_web.row_window(r, web_files, haproxy, minutes=True)))
    installed, listed = installed_services(report)
    web_servers, web_listed = sec_web.servers(report)
    # which logs can show what: the authentication log shows PAM's lines; a journal or messages shows the mail services' too
    family = auth_sources(report)[1]
    readable = {'auth': bool(scan), 'mail': bool(mail) or (bool(scan) and family is not AUTH_LOGS)}
    judged = [name for name, log in installed.items() if readable[log]] + (['the web server'] if web else [])
    unjudged = [f"{name} ({'the mail log' if log == 'mail' else 'the authentication log'} is not in the report)" for name, log in installed.items() if not readable[log]]
    unjudged += [f"{', '.join(web_servers)} (no access log in the report)"] if web_servers and not web else []
    looked = LOOKED_LOGS + list(MAIL_LOGS) + sec_web.LOOKED
    note = '; '.join(x for x in ('judged: ' + ', '.join(judged) if judged else '', 'not judged: ' + '; '.join(unjudged) if unjudged else '',
                                 f"{human_count(sum(n for n, _w in counts.values()))} failed logins to other services than sshd in the logs" if counts else '') if x)
    if items:
        return sc.violation('L14', items, note)
    if not installed and not web_servers and not web:
        if listed or web_listed:
            return sc.not_applicable('L14', 'none of dovecot, postfix, vsftpd, cockpit or a web server is in the package list')
        return sc.missing('L14', 'No package list and no log of a service other than sshd in this sosreport', list(sec_web.PACKAGE_LISTS[:2]) + looked, 'sos ran without the plugins that collect them')
    if not judged:
        return sc.missing('L14', f"No log of {', '.join(list(installed) + web_servers)} in this sosreport", looked,
                          'sos copies the mail log only when rsyslog.conf names it and the access logs with the apache, nginx or haproxy plugin; vsftpd and cockpit log their failures to the authentication log')
    return sc.passed('L14', note)


def evaluate(directory):
    report = sc.Report(directory)
    clock = sc.syslog_clock(report)         # a line's stamp as the Log Viewer reads it: the rows that state a time open the log there
    out = []
    scan = auth_scan(report)
    sessions, last_rel = last_sessions(report)
    log_names = ', '.join(scan['files'][:3]) + (' …' if scan and len(scan['files']) > 3 else '') if scan else ''
    ranged = f"{human_count(scan['lines'])} lines of {log_names}, {scan['first']} to {scan['last']}" if scan else ''
    no_log = lambda cid: sc.missing(cid, 'No authentication log in this sosreport', LOOKED_LOGS, 'sos ran without the logs plugin, or the host keeps no log sshd writes to')   # noqa: E731

    if not scan:
        out += [no_log('L1'), no_log('L2')]
    else:
        fails = {a: n for a, n in scan['failed'].items()}
        for a, n in scan['preauth'].items():        # a key-only server logs no "Failed": the closed pre-auth connections count
            fails[a] = max(fails.get(a, 0), n)
        loud = sorted(((a, n) for a, n in fails.items() if n >= BRUTE_FORCE and a != OTHERS), key=lambda kv: -kv[1])
        total = sum(scan['failed'].values())
        users = sorted(scan['failed_users'].items(), key=lambda kv: -kv[1])[:5]
        out.append(sc.judged('L1', [sc.item(a, f"{n} failed logins", kind='Address', where=log_names) for a, n in loud],
                             f"{total} failed logins from {len(scan['failed'])} addresses in {ranged}" + (f"; the accounts tried most: {', '.join(u for u, _ in users)}" if users else '')))
        out.append(sc.judged('L2', [sc.item(f"{user} from {addr}", f"logged in ({method}) at {ts} after {before} failures from that address", kind='Login', where=log_names, term=sc.safe_term(addr), **_event(clock, ts)) for ts, user, addr, before, method in scan['after']],
                             f"{scan['accepted_total']} successful logins in {ranged}"))

    # L3: root over the network, from the log and from wtmp
    if not scan and last_rel is None:
        out.append(sc.missing('L3', 'No authentication log and no `last` output in this sosreport', LOOKED_LOGS + list(LAST[:2])))
    else:
        items = [sc.item(f"root from {addr}", f"logged in ({method}) at {ts}", kind='Login', where=log_names, term=sc.safe_term(addr), **_event(clock, ts)) for ts, addr, method in (scan['root'] if scan else [])]
        seen = {i['name'] for i in items}
        for user, host, when in sessions:
            if user == 'root' and f"root from {host}" not in seen:
                seen.add(f"root from {host}")
                items.append(sc.item(f"root from {host}", f"session of {when}", kind='Login', where=last_rel))
        out.append(sc.judged('L3', items, 'read from ' + ' and '.join(x for x in (log_names, last_rel) if x)))

    # L4, L5, L8: etc/passwd
    accounts = passwd(report)
    if accounts is None:
        out += [sc.missing(c, 'No etc/passwd in this sosreport', ['etc/passwd']) for c in ('L4', 'L5', 'L8')]
    else:
        note = f"{len(accounts)} accounts read (names, UIDs and shells only)"
        out.append(sc.judged('L4', [sc.item(name, 'UID 0: this account is root under another name', kind='Account', where='etc/passwd') for name, _k, uid, _s in accounts if uid == '0' and name != 'root'], note))
        out.append(sc.judged('L5', [sc.item(name, f"UID {uid} with the shell {shell}", kind='Account', where='etc/passwd') for name, _k, uid, shell in accounts
                                    if uid.isdigit() and 0 < int(uid) < 1000 and shell and shell.rsplit('/', 1)[-1] not in NOLOGIN], note))
        out.append(sc.judged('L8', [sc.item(name, 'the password field is empty: no password is asked' if kind == 'empty' else 'a password hash is stored in /etc/passwd, readable by every user (not shown)', kind='Account', where='etc/passwd')
                                    for name, kind, _u, _s in accounts if kind in ('empty', 'hash')], note + '; /etc/shadow is not in a sosreport'))

    # L6: accounts and memberships changed - the authentication log and the account records of the audit log
    audit = sec_selinux.audit_scan(report)
    audit = audit if audit and not audit['ausearch'] else None
    if not scan and not audit:
        out.append(sc.missing('L6', 'No authentication log and no audit log in this sosreport', LOOKED_LOGS + [sec_selinux.AUDIT_LOGS], 'sos ran without the logs and auditd plugins'))
    else:
        out.append(accounts_changed(report, scan, audit, log_names, ranged, clock))

    # L7: sudoers
    rules, looked = sudo_rules(report)
    if rules is None:
        out.append(sc.missing('L7', 'No sudoers file in this sosreport', looked, 'sos ran without the sudo plugin'))
    else:
        worst = 'High' if any(r[3] == 'High' for r in rules) else None
        out.append(sc.judged('L7', [sc.item(who, what, kind='Rule', where=rel) for rel, who, what, _sev in rules], f"{len(looked)} sudoers file{'s' if len(looked) != 1 else ''} read", severity=worst))

    # L9: logins from outside the host's networks
    nets, looked_ip = own_networks(report)
    if not scan and last_rel is None:
        out.append(sc.missing('L9', 'No authentication log and no `last` output in this sosreport', LOOKED_LOGS + list(LAST[:2])))
    elif nets is None:
        out.append(sc.missing('L9', 'No `ip address` output in this sosreport: the host\'s own networks are not known', looked_ip, 'sos ran without the networking plugin'))
    else:
        far = {}
        for key, n in (scan['accepted'].items() if scan else ()):
            if key == OTHERS:
                continue
            user, addr = key
            if _outside(addr, nets):
                far[(user, addr)] = far.get((user, addr), 0) + n
        for user, host, _when in sessions:
            if _outside(host, nets):
                far.setdefault((user, host), 0)
        items = [sc.item(f"{user} from {addr}", f"{n} login{'s' if n != 1 else ''} in the log" if n else 'a session in `last`', kind='Login', where=log_names or last_rel) for (user, addr), n in sorted(far.items(), key=lambda kv: -kv[1])]
        out.append(sc.judged('L9', items, f"the host's networks: {', '.join(str(n) for n in nets[:6]) or 'none'}"))

    # L10: refused sudo / su
    if not scan:
        out.append(no_log('L10'))
    else:
        out.append(sc.judged('L10', [sc.item(user, f"{what} at {ts}", kind='Account', where=log_names, **_event(clock, ts)) for ts, user, what in scan['sudo']], f"none in {ranged}" if not scan['sudo'] else ''))
    out += brute_force(report, scan, log_names, ranged, no_log, clock)
    order = {cid: n for n, cid in enumerate(f'L{n}' for n in range(1, 15))}
    return sorted(out, key=lambda r: order[r['id']])


def parse(directory):
    return sc.page_result(evaluate(directory), PAGE, directory, ACTIONS)


def findings(directory):
    return sc.recalled(PAGE, directory, parse)
