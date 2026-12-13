"""The scheduled jobs of a sosreport: every job found in every place one can be scheduled, read once for the two
pages that show them - System > Scheduled Jobs (scheduled_jobs.py: the plain list, a row per job with everything known
about it) and Security > Scheduled Jobs (sec_jobs.py: the same rows judged by the checks J1-J10). Nothing here judges:
inventory() is what was read, missing() is what was not there.

What sos collects of scheduling was read from sos's own plugins (sosreport/sos, 4.12.1: cron, anacron, atd, systemd),
and every one of these is read when the report holds it:

    cron      etc/crontab, etc/cron.d/*, the scripts of etc/cron.{hourly,daily,weekly,monthly} (the cron plugin's
              /etc/cron*), every user's crontab under var/spool/cron (var/spool/cron/crontabs on Debian), the output
              of `crontab -l -u root` when the spool is not there, and var/log/cron (which jobs ran, how often, when
              last - and the jobs that ran but are in no table any more)
    anacron   etc/anacrontab (the anacron plugin)
    at        `atq`, the listing of /var/spool/at (the atd plugin, sos 4.12.1 and later)
    timers    `systemctl list-timers --all` (the next and the last run), the .timer units under etc/systemd/system,
              run/systemd/system, run/systemd/generator*, usr/lib/systemd/system, etc/systemd/user and
              usr/lib/systemd/user with the units they activate (ExecStart, User), `systemctl status --all` (where a
              timer whose file is not collected was loaded from: a transient one of systemd-run) and
              `systemctl show *service --all` (what a service without a collected file starts)

A job (job()) carries what it runs (`commands`, the lines as they were read) and, in `more`, the text it was read
from (its table line, the files of the timer and of the unit it activates, the last runs the cron log shows). A command line can
hold a password or a token: System > Scheduled Jobs shows it, as System > Processes shows a process's, to whoever
opens it; the Security page reads it for its checks and shows the program's name only (sec_jobs.as_object).

Cost: the files are small but for the cron log, `systemctl status --all` and `systemctl show`, which are read as
streams into bounded tables. Nothing runs before a page that lists the jobs is opened."""
import os
import re
from datetime import datetime, timezone

from parsers import _kinds
from parsers.findings import finding

from . import _seccheck as sc
from .sec_persistence import RE_EXEC, RE_LOADED, program_of, suspicious

KINDS = ('Cron', 'Anacron', 'At', 'Systemd timer')

JOBS_MAX = 2000               # the rows the page lists
LINES_MAX = 5000              # the lines read of one table or script
LOG_KEYS_MAX = 500            # the distinct jobs the cron log is counted into
PERIODS = ('hourly', 'daily', 'weekly', 'monthly')
CRON_TABLES = ['etc/crontab', 'etc/cron.d/*', 'etc/cron.{hourly,daily,weekly,monthly}/*']
SPOOL = ['var/spool/cron', 'var/spool/cron/crontabs', 'sos_commands/cron/root_crontab']
ATQ = 'sos_commands/atd/atq'
AT_LISTING = 'sos_commands/atd/ls_-alZR_.var.spool.at'
LIST_TIMERS = 'sos_commands/systemd/systemctl_list-timers_--all'
STATUS = 'sos_commands/systemd/systemctl_status_--all'
SHOW_SERVICES = 'sos_commands/systemd/systemctl_show_service_--all'
UNIT_FILES = 'sos_commands/systemd/systemctl_list-unit-files'
# where a unit is looked for, first match wins (systemd's own order): (directory in the report, origin)
SYSTEM_DIRS = (('etc/systemd/system', 'local'), ('run/systemd/system', 'runtime'), ('run/systemd/transient', 'transient'), ('run/systemd/generator', 'generated'),
               ('run/systemd/generator.late', 'generated'), ('usr/local/lib/systemd/system', 'local'), ('usr/lib/systemd/system', 'vendor'), ('lib/systemd/system', 'vendor'))
USER_DIRS = (('etc/systemd/user', 'user-local'), ('usr/lib/systemd/user', 'user-vendor'), ('lib/systemd/user', 'user-vendor'))
ORIGINS = {'vendor': 'systemd timer (vendor: /usr/lib/systemd)', 'local': 'systemd timer (local: /etc/systemd)', 'runtime': 'systemd timer (runtime: /run/systemd)',
           'transient': 'systemd timer (transient: systemd-run)', 'generated': 'systemd timer (generated at boot)', 'user-vendor': 'systemd user timer (vendor: /usr/lib/systemd/user)',
           'user-local': 'systemd user timer (local: /etc/systemd/user)', '': 'systemd timer (unit file not in this sosreport)'}
WRAPPERS = ('nice', 'ionice', 'nohup', 'exec', 'setsid', 'time', 'env', 'chronic', 'command')
RE_ENV = re.compile(r'^[A-Za-z_][A-Za-z0-9_]*\s*=')
RE_ENV_WORD = re.compile(r'^[A-Za-z_][A-Za-z0-9_]*=')
RE_WHEN = r'(@\w+|\S+\s+\S+\s+\S+\s+\S+\s+\S+)'
RE_CRON_SYSTEM = re.compile('^' + RE_WHEN + r'\s+(\S+)\s+(\S.*)$')
RE_CRON_USER = re.compile('^' + RE_WHEN + r'\s+(\S.*)$')
RE_ANACRON = re.compile(r'^(@\w+|\d+)\s+(\d+)\s+(\S+)\s+(\S.*)$')
RE_ATQ = re.compile(r'^(\d+)\s+(.+?)\s+(\S)\s+(\S+)\s*$')
RE_AT_FILE = re.compile(r'^([A-Za-z=])([0-9a-f]{5})([0-9a-f]{8})$')
RE_LOG_CMD = re.compile(r'^(\S+\s+\d+\s+[\d:]+|\d{4}-\S+)\s+\S+\s+(?:CROND|crond|CRON|cron)\[\d+\]:\s+\((\S+)\)\s+CMD\s+\((.*)\)\s*$')
RE_LOG_PARTS = re.compile(r'^(\S+\s+\d+\s+[\d:]+|\d{4}-\S+)\s+\S+\s+run-parts(?:\((/[^)]+)\))?\[\d+\]:\s+(?:\((/[^)]+)\)\s+)?starting\s+(\S+)')
RE_LOG_ANACRON = re.compile(r"^(\S+\s+\d+\s+[\d:]+|\d{4}-\S+)\s+\S+\s+anacron\[\d+\]:\s+Job [`']([^']+)' started")
RE_STATUS_UNIT = re.compile(r'^[●○×*◌]?\s*(\S+\.(?:service|socket|timer|path|mount|target))(?:\s+-\s.*)?$')
RE_SHOW_ARGV = re.compile(r'argv\[\]=(.*?) ;')
RECENT_MAX = 5                # the last runs of a job kept from the cron log


# ---------------------------------------------------------------- a job

def job(jid, kind, source, user='', schedule='', commands=(), file='', files=(), program=None):
    """One scheduled job. `commands` is what it runs, as read (the System page shows it; the Security page judges it
    and shows `program`, the program's name, only). files: the files on the host (absolute) that define it, for
    rpm -Va and the listing. `more`: the text the job was read from, for the System page's row detail."""
    commands = [c for c in commands if c]
    return {'id': jid, 'kind': kind, 'source': source, 'user': user, 'schedule': sc.text(schedule, 160), 'next': '', 'last': '', 'runs': 0, 'commands': commands,
            'program': job_program(commands[0]) if program is None and commands else (program or ''), 'file': file, 'files': list(files), 'hits': [], 'unjudged': '', 'result': '', 'notes': [], 'activates': '', 'origin': '', 'more': {}}


def job_program(command, depth=0):
    """The program a job starts, for the page: no argument, no environment assignment, no guard in front of it.
    'FOO=1 nice -n 10 /usr/bin/x --token ..' -> '/usr/bin/x'; '[ -x /usr/bin/x ] && /usr/bin/x ..' -> '/usr/bin/x'."""
    words = (command or '').replace('(', ' ').split()
    if not words:
        return ''
    if words[0] in ('[', '[[', 'test', 'cd') and depth < 3:
        _guard, sep, rest = command.partition('&&')
        return job_program(rest, depth + 1) if sep else ('a shell test' if words[0] != 'cd' else 'cd')
    i = 0
    while i < len(words):
        if RE_ENV_WORD.match(words[i]):
            i += 1
        elif os.path.basename(words[i]) in WRAPPERS:
            i += 1
            while i < len(words) and (words[i].startswith('-') or words[i].isdigit() or RE_ENV_WORD.match(words[i])):
                i += 1
        else:
            break
    rest = words[i:]
    if not rest:
        return ''
    if os.path.basename(rest[0]) == 'run-parts':
        for w in rest[1:4]:
            if w.startswith('/'):
                return sc.text(f"{rest[0]} {w}", 160)
    name = ' '.join(re.split(r'[;|&<>]', p, maxsplit=1)[0] for p in program_of(' '.join(rest)).split())
    return sc.text(name.strip('"\'` '), 160)


def accounts(report):
    """{name: (uid, home, shell)} of etc/passwd, or None. The password field is never looked at."""
    if not report.has('etc/passwd'):
        return None
    out = {}
    for line in report.lines('etc/passwd'):
        p = line.split(':')
        if len(p) >= 7 and not line.startswith('#'):
            out[p[0]] = (p[2], p[5], p[6].strip())
    return out


# ---------------------------------------------------------------- cron, anacron

def table_lines(report, rel):
    """(line number, line) of a cron table's entries: no comment, no blank line, no variable."""
    for n, raw in enumerate(report.lines(rel), 1):
        if n > LINES_MAX:
            return
        line = raw.strip()
        if line and not line.startswith('#') and not RE_ENV.match(line):
            yield n, line


def cron_jobs(report):
    """([jobs], [the files read], {what is there}) of the cron tables, the periodic scripts, the users' crontabs and
    anacrontab."""
    jobs, read, there = [], [], {'cron': report.has('etc/crontab') or report.has_dir('etc/cron.d'), 'spool': report.has_dir('var/spool/cron'), 'anacron': report.has('etc/anacrontab')}
    for rel, source in [('etc/crontab', 'System crontab (/etc/crontab)')] + [(f, 'cron.d (/etc/cron.d)') for f in report.glob('etc/cron.d/*')]:
        if not report.has(rel):
            continue
        read.append(rel)
        for n, line in table_lines(report, rel):
            m = RE_CRON_SYSTEM.match(line)
            if m:
                jobs.append(job(f"{rel}:{n}", 'Cron', source, m.group(2), m.group(1), [m.group(3)], rel, ['/' + rel]))
                jobs[-1]['more'] = {'line': line, 'at': f"{rel}, line {n}"}
    for period in PERIODS:
        for rel in report.glob(f'etc/cron.{period}/*'):
            there['cron'] = True
            read.append(rel)
            lines = [line for _n, line in table_lines(report, rel)]
            jobs.append(job(rel, 'Cron', f"cron.{period} script (/etc/cron.{period})", 'root', f"{period} (run-parts)", lines, rel, ['/' + rel], program='/' + rel))
            jobs[-1]['more'] = {'script': rel}
    tables = [(f, os.path.basename(f)) for f in report.glob('var/spool/cron/*') + report.glob('var/spool/cron/crontabs/*')]
    there['spool'] = there['spool'] or bool(tables)
    if not any(user == 'root' for _f, user in tables) and report.has(SPOOL[2]):
        there['spool'] = True
        tables.append((SPOOL[2], 'root'))        # `crontab -l -u root`: the same table, read only when the spool is not there
    for rel, user in tables:
        read.append(rel)
        source = 'User crontab (crontab -l -u root)' if rel == SPOOL[2] else 'User crontab (/var/spool/cron)'
        for n, line in table_lines(report, rel):
            m = RE_CRON_USER.match(line)
            if m:
                jobs.append(job(f"{rel}:{n}", 'Cron', source, user, m.group(1), [m.group(2)], rel))
                jobs[-1]['more'] = {'line': line, 'at': f"{rel}, line {n}"}
    if there['anacron']:
        read.append('etc/anacrontab')
        for n, line in table_lines(report, 'etc/anacrontab'):
            m = RE_ANACRON.match(line)
            if m:
                every = m.group(1) if m.group(1).startswith('@') else f"every {m.group(1)} day{'' if m.group(1) == '1' else 's'}"
                j = job(f"etc/anacrontab:{n}", 'Anacron', 'anacron (/etc/anacrontab)', 'root', f"{every}, {m.group(2)} min after anacron starts ({m.group(3)})", [m.group(4)], 'etc/anacrontab', ['/etc/anacrontab'])
                j['anacron_id'] = m.group(3)
                j['more'] = {'line': line, 'at': f"etc/anacrontab, line {n}", 'identifier': m.group(3)}
                # anacron's own timestamp (YYYYMMDD of the last run): sos does not copy /var/spool/anacron, a report made by hand may hold it
                j['last'] = sc.text(report.text(f"var/spool/anacron/{m.group(3)}", 32).strip(), 32) if re.match(r'^[\w.-]+$', m.group(3)) else ''
                jobs.append(j)
    return jobs, read, there


def cron_log(report):
    """({key: {'n', 'last', 'why', 'program', 'user'}}, [the logs read]) of var/log/cron: the commands cron started by
    (user, program), the scripts run-parts started by their path, anacron's jobs by their id. Of a command the log
    shows, its program, why it is suspicious and the command as last logged are kept (the last one for the System
    page's row of a job that is in no table); `recent` is when it last ran, newest last."""
    logs = [f for f in report.glob('var/log/cron*') if re.search(r'/cron([-.][\w.-]+)?$', f)]
    logs = [f for f in logs if f != 'var/log/cron'][-3:] + [f for f in logs if f == 'var/log/cron']      # the rotated ones (sos --all-logs) first: the last run is the live log's
    seen = {}

    def count(key, when, **more):
        e = seen.get(key)
        if e is None:
            if len(seen) >= LOG_KEYS_MAX:
                return
            e = seen[key] = dict(n=0, last='', recent=[], log=rel, **more)       # log: where it was first seen (the id of a job in no table)
        e['n'] += 1
        e['last'], e['last_log'] = when, rel
        e['recent'] = (e['recent'] + [when])[-RECENT_MAX:]
        if 'command' in more:
            e['command'] = more['command']
    for rel in logs:
        for line in report.lines(rel):
            if ' CMD ' in line:
                m = RE_LOG_CMD.match(line)
                if m:
                    program = job_program(m.group(3))
                    count(('cmd', m.group(2), program), m.group(1), user=m.group(2), program=program, why=suspicious(m.group(3)), command=m.group(3))
            elif 'starting' in line:
                m = RE_LOG_PARTS.match(line)
                if m:
                    count(('script', ((m.group(2) or m.group(3) or '').strip('/') + '/' + m.group(4))), m.group(1))
            elif 'anacron[' in line:
                m = RE_LOG_ANACRON.match(line)
                if m:
                    count(('anacron', m.group(2)), m.group(1))
    return seen, logs


def with_cron_log(jobs, seen, logs):
    """The cron log's last run and count on the jobs it names; a row for each command that ran and is in no table."""
    used = set()
    for j in jobs:
        if j['kind'] == 'Anacron':
            key = ('anacron', j.get('anacron_id'))
        elif j['file'].startswith(tuple(f'etc/cron.{p}/' for p in PERIODS)):
            key = ('script', j['file'])
        else:
            key = ('cmd', j['user'], j['program'])
        e = seen.get(key)
        if e:
            used.add(key)
            j['last'], j['runs'] = e['last'], e['n']
            j['more'].update(recent=e['recent'], log=e['last_log'])
    out = []
    for n, (key, e) in enumerate(sorted((k, v) for k, v in seen.items() if k[0] == 'cmd' and k not in used), 1):
        j = job(f"{e['log']}#{n}", 'Cron', 'Cron log only (in no collected table)', e['user'], '', file=e['log'], program=e['program'])
        j['last'], j['runs'], j['result'] = e['last'], e['n'], 'In no table'
        j['notes'].append(f"cron started it {_kinds.plural_s(e['n'], 'time')} in {e['log']}, and no cron table of this sosreport holds it: the job was removed or changed after it ran")
        j['log_why'] = e['why']                  # why the command is suspicious, for the Security page's J1
        j['more'] = {'recent': e['recent'], 'log': e['last_log'], 'command': e['command']}       # the command as last logged: not in `commands`, which are the lines of a table
        out.append(j)
    return out


# ---------------------------------------------------------------- at

def ls_entries(report, rel):
    """(directory, mode, owner, group, name) of a recorded `ls -alZR` / `ls -lR`."""
    here = ''
    for line in report.lines(rel):
        if line.startswith('/') and line.endswith(':'):
            here = line[:-1]
            continue
        p = line.split()
        if len(p) >= 8 and len(p[0]) >= 10 and p[0][0] in '-dlbcps':
            name = p[p.index('->') - 1] if '->' in p else p[-1]
            yield here, p[0], p[2], p[3], name


def at_jobs(report):
    """([jobs], [the captures read]) of at's queue; (None, []) when the report holds neither atq nor the spool's
    listing. sos copies no spool file, so what a job runs is not known - a spool file that is there all the same
    (a report made by hand) is read."""
    read = [f for f in (ATQ, AT_LISTING) if report.has(f)]
    if not read:
        return None, []
    owners = {}
    if report.has(AT_LISTING):
        for _d, mode, owner, _g, name in ls_entries(report, AT_LISTING):
            m = RE_AT_FILE.match(name)
            if m and mode.startswith('-'):
                owners[int(m.group(2), 16)] = (owner, m.group(1), int(m.group(3), 16) * 60, name)
    jobs, listed = [], set()
    for line in (report.lines(ATQ) if report.has(ATQ) else []):
        m = RE_ATQ.match(line.strip())
        if m:
            number = int(m.group(1))
            listed.add(number)
            name = owners.get(number, ('', '', 0, ''))[3]
            jobs.append((number, m.group(4), m.group(2), m.group(3), ATQ, name))
    for number, (owner, queue, when, name) in sorted(owners.items()):
        if number not in listed:
            jobs.append((number, owner, datetime.fromtimestamp(when, timezone.utc).strftime('%Y-%m-%d %H:%M UTC'), queue, AT_LISTING, name))
    out = []
    for number, user, when, queue, rel, name in sorted(jobs):
        spool = f"var/spool/at/{name}" if name else ''
        body = [line for _n, line in table_lines(report, spool)] if spool and report.has(spool) else []
        j = job(f"at job {number}", 'At', f"at queue {queue}" + (' (running)' if queue == '=' else ''), user, f"once, {when}", body, rel, program='' if not body else 'a shell script (the job file)')
        if not body:
            j['unjudged'] = 'sos copies no file of /var/spool/at: what this job runs is not in the sosreport (at -c ' + str(number) + ' on the host shows it)'
        j['more'] = {'when': when, 'queue': queue, 'spool': f"/var/spool/at/{name}" if name else '', 'script': spool if body else ''}
        out.append(j)
    return out, read


# ---------------------------------------------------------------- systemd timers

def unit_file(report, name, dirs):
    """(the unit's file in the report, its origin) by systemd's order; an instance falls back to its template."""
    for candidate in (name, re.sub(r'@[^.]+\.', '@.', name)) if '@' in name else (name,):
        for d, origin in dirs:
            if report.has(f"{d}/{candidate}"):
                return f"{d}/{candidate}", origin
    return None, ''


def unit_settings(report, rel):
    """{'timer': [(key, value) of [Timer]], 'unit': Unit=, 'exec': [commands], 'user': User=, 'description':
    Description=} of a unit file."""
    out = {'timer': [], 'unit': '', 'exec': [], 'user': '', 'description': ''}
    section = ''
    for n, raw in enumerate(report.lines(rel)):
        if n > LINES_MAX:
            break
        line = raw.strip()
        if line.startswith('['):
            section = line
            continue
        if section == '[Unit]' and line.startswith('Description='):
            out['description'] = sc.text(line[12:].strip(), 200)
        elif section == '[Timer]' and '=' in line and not line.startswith('#'):
            key, _, value = line.partition('=')
            if key.strip() == 'Unit':
                out['unit'] = value.strip()
            elif key.strip().startswith('On'):
                out['timer'].append((key.strip(), value.strip()))
        elif section == '[Service]':
            m = RE_EXEC.match(line)
            if m:
                out['exec'].append(m.group(1))
            elif line.startswith('User='):
                out['user'] = line[5:].strip()
    return out


def list_timers(report):
    """{timer: {'next', 'left', 'last', 'passed', 'activates'}} of `systemctl list-timers --all`, by the header's
    columns; None without the capture."""
    if not report.has(LIST_TIMERS):
        return None
    out, at, names = {}, None, []
    clean = lambda v: '' if v in ('n/a', '-') else v   # noqa: E731
    for line in report.lines(LIST_TIMERS):
        if at is None:
            if line.startswith('NEXT') and 'UNIT' in line:
                at = [line.index(w) for w in ('NEXT', 'LEFT', 'LAST', 'PASSED', 'UNIT', 'ACTIVATES') if w in line] + [None]
                names = [w for w in ('NEXT', 'LEFT', 'LAST', 'PASSED', 'UNIT', 'ACTIVATES') if w in line]
            continue
        if not line.strip() or 'timers listed' in line or len(out) >= JOBS_MAX:
            break
        cells = {name: line[at[i]:at[i + 1]].strip() for i, name in enumerate(names)}
        if cells.get('UNIT', '').endswith('.timer'):
            out[cells['UNIT']] = {'next': clean(cells.get('NEXT', '')), 'left': clean(cells.get('LEFT', '')), 'last': clean(cells.get('LAST', '')), 'passed': clean(cells.get('PASSED', '')),
                                  'activates': clean(cells.get('ACTIVATES', ''))}
    return out


def status_units(report):
    """({timer: the path it was loaded from}, {every unit named}) of `systemctl status --all`."""
    loaded, units, unit = {}, set(), ''
    if report.has(STATUS):
        for line in report.lines(STATUS):
            m = RE_STATUS_UNIT.match(line)
            if m:
                unit = m.group(1)
                units.add(unit)
                continue
            if unit.endswith('.timer') and unit not in loaded:
                m = RE_LOADED.match(line)
                if m and m.group(1).strip().startswith('/'):
                    loaded[unit] = m.group(1).strip()
    return loaded, units


def show_services(report, wanted):
    """{service: {'exec': [commands], 'user'}} of `systemctl show *service --all` for the services asked for - what a
    unit without a collected file (a transient one) starts. ({}, False) without the capture."""
    if not wanted or not report.has(SHOW_SERVICES):
        return {}, report.has(SHOW_SERVICES)
    out, block = {}, {'exec': [], 'user': '', 'id': ''}
    for line in list(report.lines(SHOW_SERVICES)) + ['']:
        if not line.strip():
            if block['id'] in wanted:
                out[block['id']] = block
            block = {'exec': [], 'user': '', 'id': ''}
        elif line.startswith('Id='):
            block['id'] = line[3:].strip()
        elif line.startswith('User='):
            block['user'] = line[5:].strip()
        elif line.startswith(('ExecStart=', 'ExecStartPre=', 'ExecStartPost=')):
            block['exec'] += RE_SHOW_ARGV.findall(line)
    return out, True


def origin_of_path(path):
    for prefix, origin in (('/run/systemd/transient/', 'transient'), ('/run/systemd/generator', 'generated'), ('/etc/systemd/user/', 'user-local'), ('/etc/systemd/', 'local'), ('/usr/local/lib/systemd/', 'local'),
                           ('/run/systemd/', 'runtime'), ('/usr/lib/systemd/user/', 'user-vendor'), ('/usr/lib/systemd/', 'vendor'), ('/lib/systemd/', 'vendor')):
        if path.startswith(prefix):
            return origin
    return ''


def timer_jobs(report):
    """([jobs], facts) of the systemd timers: the unit files, `systemctl list-timers --all` and `systemctl status
    --all` joined by the timer's name. facts: what was there."""
    listed = list_timers(report)
    loaded, status_names = status_units(report)
    files, seen_real = {}, set()
    for scope, dirs in (('', SYSTEM_DIRS), ('user/', USER_DIRS)):
        for d, origin in dirs:
            real = os.path.realpath(report.path(d))
            if real in seen_real:
                continue                    # lib -> usr/lib: one directory
            seen_real.add(real)
            for rel in report.glob(f"{d}/*.timer"):
                files.setdefault(scope + os.path.basename(rel), (rel, origin))
    names = sorted(set(files) | set(listed or {}) | set(loaded))[:JOBS_MAX]
    plan = []
    for name in names:
        rel, origin = files.get(name, (None, ''))
        dirs = USER_DIRS if name.startswith('user/') else SYSTEM_DIRS
        unit = name.split('/', 1)[-1]
        settings = unit_settings(report, rel) if rel else {'timer': [], 'unit': '', 'exec': [], 'user': '', 'description': ''}
        run = (listed or {}).get(name, {})
        activates = settings['unit'] or run.get('activates') or unit[:-len('.timer')] + '.service'
        target, _o = unit_file(report, activates, dirs)
        if not rel:
            origin = origin_of_path(loaded.get(name, '')) or ('transient' if re.match(r'^run-[ru]?[0-9a-f]+\.timer$', unit) else '')
        plan.append((name, unit, rel, origin, settings, run, activates, target))
    shown, has_show = show_services(report, {p[6] for p in plan if not p[7] and p[6].endswith('.service') and not p[0].startswith('user/')})
    known = set(status_names)
    if report.has(UNIT_FILES):
        for line in report.lines(UNIT_FILES):
            known.add(line.split(' ', 1)[0].strip())
    jobs = []
    for name, unit, rel, origin, settings, run, activates, target in plan:
        user_scope = name.startswith('user/')
        service = unit_settings(report, target) if target else None
        live = shown.get(activates)
        commands = service['exec'] if service else (live['exec'] if live else [])
        user = 'the user who enables it' if user_scope else ((service or live or {}).get('user') or 'root')
        where = rel or (loaded.get(name, '') + ' (not in this sosreport)' if loaded.get(name) else LIST_TIMERS)
        schedule = '; '.join(f"{k}={v}" for k, v in settings['timer']) or ('' if rel else 'in the unit file (not in this sosreport)')
        j = job(name, 'Systemd timer', ORIGINS[origin], user, schedule, commands, where, ['/' + f for f in (rel, target) if f])
        j.update(next=run.get('next', ''), last=run.get('last', ''), activates=activates, origin=origin, target=target or '')
        j['more'] = {'description': settings['description'], 'timer_file': rel or '', 'service_file': target or '', 'left': run.get('left', ''),
                     'passed': run.get('passed', ''), 'loaded': loaded.get(name, ''), 'listed': name in (listed or {}),
                     'commands_from': ('/' + target) if service else (SHOW_SERVICES if live else '')}
        template = re.sub(r'@[^.]+\.', '@.', activates)
        j['exists'] = bool(target or live or activates in known or template in known)
        if not commands and activates.endswith('.service'):
            j['unjudged'] = f"what {activates} starts is not in this sosreport (its unit file was looked for under {', '.join(d for d, _o in (USER_DIRS if user_scope else SYSTEM_DIRS)[:3])} ...{'' if user_scope else ', and in ' + SHOW_SERVICES})"
        elif not activates.endswith('.service'):
            j['notes'].append(f"activates {activates}, which is not a service: it starts no program of its own")
        if user_scope:
            j['notes'].append('a unit of the users\' own systemd: it runs for each user who enables it (systemctl --user), which a sosreport does not show')
        jobs.append(j)
    facts = {'listed': listed is not None, 'files': bool(files), 'known': bool(known) or report.has_dir('usr/lib/systemd/system') or report.has_dir('lib/systemd/system'), 'show': has_show}
    return jobs, facts


# ---------------------------------------------------------------- the inventory

def at_installed(report):
    """False when the package list is there and names no at package; None when it cannot be told."""
    rel = report.first('installed-rpms', 'sos_commands/rpm/package-data')
    if not rel:
        return None
    return any(re.match(r'^at-\d', line) for line in report.lines(rel))



def inventory(report):
    """Every scheduled job the report holds, and what was there to read:

        jobs       the cron and anacron jobs (the ones only the cron log knows last), at's queue, the timers
        cron, at, timers    the same by where they came from (at: None when the report holds nothing of at's queue)
        there      {'cron', 'spool', 'anacron'}: which of cron's places are in the report
        cron_read, logs, at_read    the files read
        at_there   the report holds something of at (its queue, or the atd plugin's directory)
        facts      what was there of the timers (timer_jobs)"""
    cron, cron_read, there = cron_jobs(report)
    seen, logs = cron_log(report)
    cron += with_cron_log(cron, seen, logs)
    at, at_read = at_jobs(report)
    timers, facts = timer_jobs(report)
    return {'jobs': (cron + (at or []) + timers)[:JOBS_MAX], 'cron': cron, 'at': at, 'timers': timers, 'there': there, 'cron_read': cron_read, 'logs': logs, 'at_read': at_read,
            'at_there': at is not None or report.has_dir('sos_commands/atd'), 'facts': facts}


NO_SPOOL = ('No user crontab directory in this sosreport', [SPOOL[0]], 'sos ran without the cron plugin')
NO_AT = ('No at queue in this sosreport', [ATQ, AT_LISTING], 'sos collects at\'s queue from version 4.12.1 on (its atd plugin), and only where at is installed')
NO_TIMERS = ('No systemd timer in this sosreport', [LIST_TIMERS], 'sos ran without the systemd plugin')


def missing(inv):
    """What of the inventory is not in the report: [(what, [where it was looked for], why)] - the files named, the way
    every Diagnostics page says it (findings.no_data). The users' crontabs, at's queue and "no timer at all" are not
    here: the Security page's checks J2, J4 and J7 say them (NO_SPOOL, NO_AT, NO_TIMERS; missing_all() has them too)."""
    there, facts, timers, gone = inv['there'], inv['facts'], inv['timers'], []
    if not there['cron']:
        gone.append(('No cron table in this sosreport', CRON_TABLES, 'sos ran without the cron plugin: the system\'s cron jobs are not listed'))
    if not there['anacron']:
        gone.append(('No anacron table in this sosreport', ['etc/anacrontab'], 'the host has no anacron, or sos ran without the anacron plugin'))
    if not inv['logs']:
        gone.append(('No cron log in this sosreport', ['var/log/cron'], 'cron logs to the journal alone on this host, or sos ran without the cron plugin: when a job last ran, and the jobs that ran but are in no table, are not shown'))
    if not facts['listed']:
        gone.append(('No list of the timers in this sosreport', [LIST_TIMERS], 'sos ran without the systemd plugin: the next and the last run of a timer are not shown' + (', and a transient timer is not listed' if timers else '')))
    if timers and not facts['files']:
        gone.append(('No timer unit file in this sosreport', ['usr/lib/systemd/system/*.timer', 'etc/systemd/system/*.timer', 'run/systemd/system/*.timer'], 'the timers are listed by name: their schedule and what they start are not shown'))
    return gone


def missing_all(inv, report):
    """missing(), and the places the Security page leaves to its checks: the users' crontabs, at's queue (not when the
    package list shows at is not installed) and the timers when there is none at all."""
    gone = missing(inv)
    if not inv['there']['spool']:
        gone.insert(1 if not inv['there']['cron'] else 0, NO_SPOOL)
    if inv['at'] is None and not (at_installed(report) is False and not inv['at_there']):
        gone.append(NO_AT)
    if not inv['timers'] and inv['facts']['listed']:
        gone.append(('No systemd timer in this sosreport', ['usr/lib/systemd/system/*.timer', 'etc/systemd/system/*.timer'], f"{LIST_TIMERS} lists none, and no timer unit file was collected"))
    return gone


def inventory_finding(jobs):
    """How many jobs are listed, by kind (the rows that are not jobs - who may use cron and at - are not counted)."""
    counts = {}
    for j in jobs:
        if j['kind'] in KINDS:
            counts[j['kind']] = counts.get(j['kind'], 0) + 1
    words = {'Cron': 'cron', 'Anacron': 'anacron', 'At': 'at', 'Systemd timer': 'systemd timer'}
    total = sum(counts.values())
    return finding('info', f"{_kinds.plural_s(total, 'scheduled job')} listed", ', '.join(f"{counts[k]} {words[k]}" for k in KINDS if counts.get(k)), count=total)
