"""Security > Scheduled Jobs of a sosreport: every job found in every place one can be scheduled, a row each, and
the checks J1-J10 that judge them. The jobs are read by _jobs.py (inventory()), which System > Scheduled Jobs lists
too: the same rows there, plain, with their command lines.

What sos collects of scheduling was read from sos's own plugins (sosreport/sos, 4.12.1: cron, anacron, atd, systemd,
rpm), and every one of these is read when the report holds it:

    cron      etc/crontab, etc/cron.d/*, the scripts of etc/cron.{hourly,daily,weekly,monthly} (the cron plugin's
              /etc/cron*), every user's crontab under var/spool/cron (var/spool/cron/crontabs on Debian), the output
              of `crontab -l -u root` when the spool is not there, etc/cron.allow and etc/cron.deny, and var/log/cron
              (which jobs ran, how often, when last - and the jobs that ran but are in no table any more)
    anacron   etc/anacrontab (the anacron plugin)
    at        `atq`, the listing of /var/spool/at, etc/at.allow and etc/at.deny (the atd plugin, sos 4.12.1 and later)
    timers    `systemctl list-timers --all` (the next and the last run), the .timer units under etc/systemd/system,
              run/systemd/system, run/systemd/generator*, usr/lib/systemd/system, etc/systemd/user and
              usr/lib/systemd/user with the units they activate (ExecStart, User), `systemctl status --all` (where a
              timer whose file is not collected was loaded from: a transient one of systemd-run) and
              `systemctl show *service --all` (what a service without a collected file starts)
    packages  `rpm -Va` when sos was asked for it; the listing of /lib/systemd that sos records (owner and mode)

What a sosreport does not hold (LIMITS says it on the page): the timers a user keeps in the home directory
(~/.config/systemd/user) and `systemctl --user list-timers`; what an at job runs (sos deliberately copies no spool
file: they carry the user's environment); anacron's timestamps (/var/spool/anacron - read when a report holds them
all the same, as a spool file of at is); the owner, the mode and the time of the cron files, of /etc/systemd and of
the crontabs (sos lists none of these directories - so the CIS recommendations on their permissions cannot be
judged); which package owns a file (no rpm -qf); the unit file of a transient timer (/run/systemd/transient is not
copied); rotated cron logs unless sos ran with --all-logs.

A command line can hold a password or a token: a job is named by its program and the reason a check matched, never
by its command line (sec_persistence.program_of / suspicious, the rule of every security page). The commands are
read and judged: no row, detail, finding or JSON of this page carries one (System > Scheduled Jobs shows them, as
System > Processes shows a process's, to whoever opens it; a job's detail here links to its row there).

Cost: the files are small but for the cron log, `systemctl status --all` and `systemctl show`, which are read as
streams into bounded tables. Nothing runs before the page (or Security Checks, or the group page) is opened."""
import os
import re

from parsers import _kinds
from parsers.findings import finding, no_data, remember, sort_findings

from . import _jobs
from . import _seccheck as sc
from ._common import report_root
# the inventory is _jobs' (System > Scheduled Jobs lists the same jobs); its names are this module's too
from ._jobs import (ATQ, AT_LISTING, CRON_TABLES, JOBS_MAX, LIST_TIMERS, ORIGINS, SHOW_SERVICES, SPOOL, STATUS, SYSTEM_DIRS, UNIT_FILES, USER_DIRS,  # noqa: F401
                    accounts, at_installed, at_jobs, cron_jobs, cron_log, inventory_finding, job, job_program, list_timers, ls_entries, show_services, status_units, timer_jobs, unit_file,
                    unit_settings, with_cron_log)
from .sec_persistence import RE_RPM_V, RPM_VA, suspicious

SUB = 'sec_jobs'
KINDS = _jobs.KINDS + ('Access control',)
RESULTS = ('Violation', 'Pass', 'Not judged', 'In no table')
# the job's own column is the flexible one; on a narrow pane the file goes first (it is the job's name for most rows), then the runs and the source
COLUMNS = [('source', 'Source', 'text', 2), ('user', 'Runs as', 'narrow', 1), ('schedule', 'Schedule', 'text', 1), ('next', 'Next run', 'text', 2), ('last', 'Last run', 'text', 3),
           ('program', 'Program', 'text', 1), ('file', 'Read from', 'text', 3), ('checks', 'Checks', 'narrow', 1)]
PAGE = _kinds.page(sc.TAB, SUB, 'Scheduled job', 'scheduled jobs', COLUMNS, namespaced=False, state='Result', name='Job',
                   filters=(('kind', 'Kind', [(k, k) for k in KINDS]), ('result', 'Result', [(r, r) for r in RESULTS]), ('check', 'Check', [])))
CHECK_IDS = tuple(f'J{n}' for n in range(1, 11))
ROWS_ARE_JOBS = True          # the rows of this page are jobs, not checks: Security Checks opens it unsearched for a check that found nothing
LIMITS = ('A sosreport does not hold these places a job can be scheduled or what would judge them: the timers a user keeps in the home directory (~/.config/systemd/user, systemctl --user list-timers), '
          'what an at job runs (sos copies no file of /var/spool/at), anacron\'s timestamps (/var/spool/anacron), the owner, mode and time of the cron files, of /etc/systemd and of the crontabs '
          '(sos lists none of these directories), which package owns a file (no rpm -qf), the unit file of a transient timer (/run/systemd/transient), rotated cron logs unless sos ran with --all-logs',
          'a job scheduled there is not on this page, and the checks say "not judged" where their input is one of these')
LIB_LISTING = ('sos_commands/systemd/ls_-alZR_.lib.systemd', 'sos_commands/systemd/ls_-lR_.lib.systemd')
NOT_SHIPPED = ('local', 'runtime', 'transient', 'user-local')
NOLOGIN = ('nologin', 'false', 'sync', 'shutdown', 'halt')


# ---------------------------------------------------------------- a check's match

def hit(j, cid, why, severity=None):
    if not any(h[0] == cid for h in j['hits']):
        j['hits'].append((cid, sc.text(why), severity or sc.CHECKS[cid]['severity']))


# ---------------------------------------------------------------- who may schedule

def access_rows(report, cron_there, at_there):
    """The rows of cron's and at's allow / deny files, and the verdicts of J5 and J6 (None: not judged)."""
    rows, verdicts = [], {}
    for cid, tool, there in (('J5', 'cron', cron_there), ('J6', 'at', at_there)):
        allow, deny = f"etc/{tool}.allow", f"etc/{tool}.deny"
        if not (there or report.has(allow) or report.has(deny)):
            verdicts[cid] = None
            continue
        has_allow, has_deny = report.has(allow), report.has(deny)
        listed = lambda rel: sum(1 for line in report.lines(rel) if line.strip() and not line.startswith('#'))   # noqa: E731
        if has_allow:
            what = f"/etc/{tool}.allow lists {_kinds.plural_s(listed(allow), 'account')}" + (f"; /etc/{tool}.deny exists too and is ignored" if has_deny else '')
        elif has_deny:
            what = f"no /etc/{tool}.allow; /etc/{tool}.deny lists {_kinds.plural_s(listed(deny), 'account')}: every other account may use {'crontab' if tool == 'cron' else 'at'}"
        else:
            what = f"neither /etc/{tool}.allow nor /etc/{tool}.deny: only root may use {'crontab' if tool == 'cron' else 'at'}"
        j = job(f"{tool} access", 'Access control', f"{tool}.allow / {tool}.deny", '', '', file=allow if has_allow else (deny if has_deny else ''), program='')
        j['notes'].append(what)
        if has_deny and not has_allow:
            hit(j, cid, what)
        rows.append(j)
        verdicts[cid] = (j, what)
    return rows, verdicts


# ---------------------------------------------------------------- the checks

def survey(directory):
    """(the jobs, the checks' results, what of the inventory is not in the report: [(what, looked, why)])."""
    report = sc.Report(directory)
    out = {}
    inv = _jobs.inventory(report)
    cron, at, timers, there, facts = inv['cron'], inv['at'], inv['timers'], inv['there'], inv['facts']
    cron_read, logs, at_read, at_there = inv['cron_read'], inv['logs'], inv['at_read'], inv['at_there']
    access, verdicts = access_rows(report, there['cron'], at_there)
    jobs = inv['jobs'] + access
    people = accounts(report)

    # J1: a suspicious command, wherever it is scheduled (a job only the cron log knows: what the log showed of it)
    for j in cron:
        if j.get('log_why'):
            hit(j, 'J1', f"the cron log shows a job that {j['log_why']}")
    judged = [j for j in jobs if j['commands']]
    for j in judged:
        for command in j['commands']:
            why = suspicious(command)
            if why:
                hit(j, 'J1', f"a job that {why}" if j['kind'] != 'Systemd timer' else f"{j['activates']} starts a command that {why}")
                break
    j1 = [j for j in jobs if any(h[0] == 'J1' for h in j['hits'])]
    sources = [x for x in (cron_read and f"{len(cron_read)} cron and anacron files", logs and ', '.join(logs), timers and f"{len(timers)} timers") if x]
    if not (there['cron'] or there['spool'] or there['anacron'] or logs or timers or judged):
        out['J1'] = sc.missing('J1', 'No scheduled job of any kind in this sosreport', ['etc/crontab', SPOOL[0], 'etc/anacrontab', LIST_TIMERS],
                               'sos ran without the cron, anacron and systemd plugins')
    else:
        unread = sum(1 for j in jobs if j['unjudged'])
        out['J1'] = sc.judged('J1', [_item(j, 'J1') for j in j1], f"the commands of {_kinds.plural_s(len(judged), 'job')} judged ({'; '.join(sources)})" + (f"; what {_kinds.plural_s(unread, 'job')} run is not in this sosreport" if unread else ''))

    # J2: whose crontab
    if not there['spool']:
        out['J2'] = sc.missing('J2', *_jobs.NO_SPOOL)
    elif people is None:
        out['J2'] = sc.missing('J2', 'No etc/passwd in this sosreport', ['etc/passwd'], 'the crontabs are listed, their owners\' UID and shell are not known')
    else:
        items, owners = [], {}
        for j in cron:
            if j['source'].startswith('User crontab'):
                owners.setdefault(j['user'], []).append(j)
        for user, mine in sorted(owners.items()):
            uid, _home, shell = people.get(user, ('', '', ''))
            why = ''
            if uid.isdigit() and 0 < int(uid) < 1000:
                why = f"a system account (UID {uid}) with a crontab of {_kinds.plural_s(len(mine), 'job')}"
            elif uid and uid != '0' and shell.rsplit('/', 1)[-1] in NOLOGIN:
                why = f"an account that cannot log in (shell {shell}) with a crontab of {_kinds.plural_s(len(mine), 'job')}"
            if why:
                for j in mine:
                    hit(j, 'J2', why)
                items.append(sc.item(user, why, kind='Crontab', where=mine[0]['file'], link=_link(mine[0])))
        unknown = sorted(u for u in owners if u not in people)
        out['J2'] = sc.judged('J2', items, f"{_kinds.plural_s(len(owners), 'crontab')} with jobs against etc/passwd" + (f"; not a local account (a directory's, or deleted), so not judged: {', '.join(unknown[:5])}" if unknown else ''))

    # J3: root runs a program a user owns
    if not judged:
        out['J3'] = sc.missing('J3', 'No job whose command is in this sosreport', ['etc/crontab', SPOOL[0]], 'sos ran without the cron and systemd plugins')
    else:
        homes = tuple(sorted({'/home/'} | {home.rstrip('/') + '/' for uid, home, _s in (people or {}).values() if uid.isdigit() and int(uid) >= 1000 and home.count('/') >= 2}))
        roots = {'root'} | {name for name, (uid, _h, _s) in (people or {}).items() if uid == '0'}
        for j in judged:
            if j['user'] in roots:
                for command in j['commands']:
                    target = next((p for p in job_program(command).split() if p.startswith(homes)), '')
                    if target:
                        hit(j, 'J3', f"runs {target} as root: the directory belongs to a user, who can replace the program")
                        break
        out['J3'] = sc.judged('J3', [_item(j, 'J3') for j in jobs if _has(j, 'J3')], f"{sum(1 for j in judged if j['user'] in roots)} jobs of root judged" + ('' if people else '; no etc/passwd: only /home was looked at'))

    # J4: at's queue
    installed = at_installed(report)
    if at is None:
        if installed is False and not at_there:
            out['J4'] = sc.not_applicable('J4', 'at is not installed (no at package in the package list)')
        else:
            out['J4'] = sc.missing('J4', *_jobs.NO_AT)
    else:
        for j in at:
            hit(j, 'J4', f"queued for {j['user'] or 'an unknown user'}, {j['schedule']}")
        out['J4'] = sc.judged('J4', [_item(j, 'J4') for j in at], f"read from {', '.join(at_read)}")

    # J5, J6: who may schedule
    for cid, tool, plugin in (('J5', 'cron', 'cron'), ('J6', 'at', 'atd')):
        verdict = verdicts[cid]
        if verdict is None:
            if cid == 'J6' and installed is False:
                out[cid] = sc.not_applicable(cid, 'at is not installed (no at package in the package list)')
            else:
                out[cid] = sc.missing(cid, f"No {tool}.allow, no {tool}.deny and no other file of {tool} in this sosreport", [f"etc/{tool}.allow", f"etc/{tool}.deny"],
                                      f"sos ran without the {plugin} plugin" + (' (sos 4.12.1 and later)' if tool == 'at' else '') + ': whether the files exist is not known')
        else:
            j, what = verdict
            out[cid] = sc.judged(cid, [_item(j, cid)] if _has(j, cid) else [], what)

    # J7, J8: the timers themselves
    with_file = [j for j in timers if j['files']]
    if not timers:
        out['J7'] = sc.missing('J7', *_jobs.NO_TIMERS)
        out['J8'] = sc.missing('J8', *_jobs.NO_TIMERS)
    else:
        if not with_file or not facts['known']:
            out['J7'] = sc.missing('J7', 'No timer unit file, or no list of the units, in this sosreport', ['usr/lib/systemd/system/*.timer', 'etc/systemd/system/*.timer', UNIT_FILES, STATUS],
                                   'the timers are known by name only: what they activate cannot be compared with the units that exist')
        else:
            for j in with_file:
                if not j['exists']:
                    hit(j, 'J7', f"activates {j['activates']}, which is in no unit directory of this sosreport, not in systemctl list-unit-files and not loaded")
                    j['unjudged'] = ''
            out['J7'] = sc.judged('J7', [_item(j, 'J7') for j in timers if _has(j, 'J7')], f"{_kinds.plural_s(len(with_file), 'timer unit')} compared with the units that exist")
        for j in timers:
            if j['origin'] in NOT_SHIPPED:
                hit(j, 'J8', {'local': 'defined under /etc/systemd or /usr/local: made on this host, not by a package', 'runtime': 'defined under /run/systemd: made on this host, gone at the next boot',
                              'transient': 'a transient timer (systemd-run): it exists only until it has run or the host reboots', 'user-local': 'defined under /etc/systemd/user for every user\'s own systemd: made on this host'}[j['origin']])
        unknown = sum(1 for j in timers if not j['origin'])
        out['J8'] = sc.judged('J8', [_item(j, 'J8') for j in timers if _has(j, 'J8')], f"{_kinds.plural_s(len(timers), 'timer')} by the directory of their unit" + (f"; {unknown} without a unit file or a Loaded: line, so not placed" if unknown else ''))

    # J9: rpm -Va on the job files
    va = report.first(*RPM_VA)
    by_file = {}
    for j in jobs:
        for path in j['files']:
            by_file.setdefault(path, []).append(j)
            if path.startswith('/usr/lib/'):
                by_file.setdefault(path[4:], []).append(j)       # /lib/systemd/... is the same file
    if not va:
        out['J9'] = sc.missing('J9', 'No `rpm -Va` output in this sosreport', list(RPM_VA[:2]), 'sos verifies the installed files only when asked: sos report -k rpm.rpmva=on')
    else:
        items, lines, worst = [], 0, None
        for line in report.lines(va):
            lines += 1
            m = RE_RPM_V.match(line.strip())
            gone_file = re.match(r'^missing\s+(?:([cdglr])\s+)?(/.*)$', line.strip())
            flags, config, path = (m.group(1), m.group(2) == 'c', m.group(3)) if m else (('missing', gone_file.group(1) == 'c', gone_file.group(2)) if gone_file else ('', False, ''))
            if path in by_file and (flags == 'missing' or '5' in flags):
                why = 'is missing though its package is installed' if flags == 'missing' else f"differs from its package's ({flags}{', a configuration file' if config else ''})"
                severity = 'Low' if config else 'Medium'
                worst = 'Medium' if 'Medium' in (worst, severity) else 'Low'
                for j in by_file[path]:
                    hit(j, 'J9', f"{path} {why}", severity)
                items.append(sc.item(path, why, kind='File', where=va, link=_link(by_file[path][0])))
        if not lines:
            out['J9'] = sc.missing('J9', 'No `rpm -Va` output in this sosreport', [va], 'the capture is empty: rpm -Va was cut short or failed, so nothing was verified')
        else:
            out['J9'] = sc.judged('J9', items, f"{lines} lines of {va} against {_kinds.plural_s(len({p for p in by_file if not p.startswith('/lib/')}), 'job file')}", severity=worst)

    # J10: who can write a timer's unit (the one listing sos records: /lib/systemd)
    listing = report.first(*LIB_LISTING)
    wanted = {os.path.basename(p): j for j in timers for p in j['files'] if p.startswith(('/usr/lib/systemd/', '/lib/systemd/'))}
    if not listing:
        out['J10'] = sc.missing('J10', 'No listing of /lib/systemd in this sosreport', list(LIB_LISTING[:1]), 'sos ran without the systemd plugin')
    elif not wanted:
        out['J10'] = sc.missing('J10', 'No timer unit of /usr/lib/systemd in this sosreport', ['usr/lib/systemd/system/*.timer'], 'the listing is there, the units to look up in it are not')
    else:
        items, found = [], 0
        for here, mode, owner, group, name in ls_entries(report, listing):
            if name in wanted and re.search(r'/lib/systemd/(system|user)$', here) and mode.startswith('-'):
                found += 1
                why = [f"owned by {owner}"] if owner not in ('root', '0') else []
                why += [f"writable by {'the group ' + group if mode[5] == 'w' else ''}{' and ' if mode[5] == 'w' and mode[8] == 'w' else ''}{'everyone' if mode[8] == 'w' else ''} ({mode[:10]})"] if 'w' in (mode[5], mode[8]) else []
                if why:
                    hit(wanted[name], 'J10', f"{here}/{name} is {' and '.join(why)}")
                    items.append(sc.item(f"{here}/{name}", ' and '.join(why), kind='Unit', where=listing, link=_link(wanted[name])))
        if not found:
            out['J10'] = sc.missing('J10', 'The listing of /lib/systemd names none of the timers\' units', [listing], 'the listing was cut short')
        else:
            out['J10'] = sc.judged('J10', items, f"{found} of {len(wanted)} units of the timers found in {listing}")

    # what of the inventory is not there and no check already says: _jobs.missing()
    return jobs, [out[cid] for cid in CHECK_IDS], _jobs.missing(inv)


def _has(j, cid):
    return any(h[0] == cid for h in j['hits'])


def _link(j):
    return _kinds.link(j['id'], SUB, key=j['id'], tab=sc.TAB, title='Security > Scheduled Jobs, this job')


def _system_link(j):
    """The same job on System > Scheduled Jobs (its row there, with the command line); who may use cron and at is no job."""
    if j['kind'] not in _jobs.KINDS:
        return ''
    return _kinds.link('System > Scheduled Jobs', 'scheduled_jobs', tab='system', query=j['id'], title='System > Scheduled Jobs, searched for this job: its row there, with the whole command line')


def _item(j, cid):
    why = next(h[1] for h in j['hits'] if h[0] == cid)
    return sc.item(j['id'], why + (f" (runs as {j['user']})" if j['user'] and cid in ('J1', 'J7', 'J8') else ''), kind=j['source'].split(' (')[0], where=j['file'], link=_link(j))


# ---------------------------------------------------------------- the page

def as_object(j):
    """A job as an object of the shared kinds page: the row, the verdict, the detail. Its JSON is the row's facts and
    the checks that matched - never a command."""
    ids = [h[0] for h in j['hits']]
    obj = {'kind': 'ScheduledJob', 'metadata': {'name': j['id']},
           'spec': {'kind': j['kind'], 'source': j['source'], 'runsAs': j['user'], 'schedule': j['schedule'], 'program': j['program'], 'activates': j['activates'], 'readFrom': j['file']},
           'status': {'nextRun': j['next'], 'lastRun': j['last'], 'runsLogged': j['runs'], 'checks': ids, 'notJudged': j['unjudged']}}
    obj['_detail'] = {'kind': 'ScheduledJob', 'findings': [], 'containers': [], 'volumes': [], 'conditions': [], 'events': [], 'ownership': None, 'age': '', 'owner': None, 'labels': {}, 'annotations': 0}
    problems = [(sc.BADGE[sev], f"{cid} {sc.CHECKS[cid]['title']}", why) for cid, why, sev in j['hits']]
    if j['unjudged']:
        ok = ('muted', 'Not judged', j['unjudged'])
    elif j['result']:
        ok = ('info', j['result'], j['notes'][0] if j['notes'] else '')
    else:
        ok = ('ok', 'Pass', 'None of the checks J1-J10 found anything in this job' if j['kind'] != 'Access control' else j['notes'][0])
    state = _kinds.judge(obj, problems, ok=ok[1], ok_kind=ok[0], why=ok[2])
    if problems:
        state['text'] = 'Violation'
        state['why'] = '; '.join(f"{cid}: {why}" for cid, why, _s in j['hits'])
    worst = min((sc.SEVERITIES.index(sev) for _c, _w, sev in j['hits']), default=len(sc.SEVERITIES))
    obj['_row'] = {'source': j['source'], 'user': j['user'], 'schedule': j['schedule'], 'next': j['next'], 'last': j['last'], 'program': j['program'], 'file': j['file'], 'checks': ', '.join(ids)}
    obj['_sort'] = {'checks': worst}
    obj['_facets'] = {'kind': [j['kind']], 'result': [state['text']], 'check': ids}
    obj['_titles'] = {'checks': '; '.join(sc.id_hint(cid) for cid in ids), 'program': 'The program only: a command line can hold a password or a token, so it is not shown' if j['program'] else ''}
    d = obj['_detail']
    d['summary'] = [['Kind', j['kind']], ['Source', j['source']], ['Result', _kinds.badge(state['kind'], state['text'])], ['Runs as', j['user']], ['Schedule', j['schedule']], ['Next run', j['next']], ['Last run', j['last']],
                    ['Runs in the cron log', str(j['runs']) if j['runs'] else ''], ['Program', j['program']], ['Activates', j['activates']], ['Read from', j['file']],
                    ['Why not judged', j['unjudged']], ['Note', _kinds.lines(j['notes'])], ['Whole job', _system_link(j)],
                    ['About', 'The program is named without its arguments: a command line can hold a password or a token.' if j['program'] else '']]
    rows = [[cid, sc.CHECKS[cid]['title'], _kinds.badge(sc.BADGE[sev], sev), why, sc.reference_short(cid)] for cid, why, sev in j['hits']]
    d['tables'] = [_kinds.table('Checks', [('ID', 'narrow'), ('Check', 'text'), ('Severity', 'narrow'), ('What', 'wrap'), ('Reference', 'narrow')], rows)] if rows else []
    d['actions'] = ([{'label': 'Open security checks', 'tab': sc.TAB, 'sub_tab': 'sec_checks', 'query': 'Scheduled Jobs', 'title': 'Security > Security Checks, the checks of Scheduled Jobs'}] if rows else []) + \
                   ([{'label': 'Open services', 'tab': 'system', 'sub_tab': 'services', 'query': j['activates'] or j['id'], 'title': 'System > Services, searched for the unit'}] if j['kind'] == 'Systemd timer' and not j['id'].startswith('user/') else [])
    return obj


def page_findings(jobs, results, gone):
    """The page's Findings: the checks' lines, each input of the inventory that is not there (what, where, why), how
    many jobs are listed, what a sosreport never holds of scheduling, and what it cannot show at all."""
    if sc.nothing_judged(results) and not jobs:
        return sc.findings_of(results, SUB, limits=False) + [finding('info', *LIMITS), finding('info', *sc.LIMITS)]
    said = {res['what'] for res in results if res['verdict'] == 'missing'}
    out = sc.findings_of(results, SUB, limits=False) + [no_data(what, looked, why) for what, looked, why in gone if what not in said]
    if jobs:
        out.append(inventory_finding(jobs))
    return sort_findings(out) + [finding('info', *LIMITS), finding('info', *sc.LIMITS)]


def evaluate(directory):
    """The results of J1-J10 (Security Checks and the group page read them)."""
    return survey(directory)[1]


def parse(directory):
    jobs, results, gone = survey(directory)
    fired = [res['id'] for res in results if res['verdict'] == 'violation']
    out = {'_page': _kinds.facet_options(PAGE, 'check', [(cid, sc.text(f"{cid} {sc.CHECKS[cid]['title']}", 30), sc.id_hint(cid)) for cid in fired])}
    if jobs:
        out[''] = {j['id']: as_object(j) for j in jobs}
    remember((sc.TAB, SUB, report_root(directory)), page_findings(jobs, results, gone))
    return out


def findings(directory):
    return sc.recalled(PAGE, directory, parse)
