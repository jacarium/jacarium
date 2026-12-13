"""System > Scheduled Jobs of a sosreport: every scheduled job the report holds, a row each, with everything known
about it - cron (the system crontab, cron.d, the periodic scripts, every user's crontab, the jobs only the cron log
knows), anacron, at's queue and the systemd timers (the transient ones too).

A list, not a judgement: no check, no verdict, no severity. The jobs are read by _jobs.inventory(), the one reader
Security > Scheduled Jobs judges with its checks J1-J10 (sec_jobs.py) - the same rows on both pages.

A row: the job, where it is scheduled, who it runs as, the schedule, the next and the last run, the command, the file
it was read from. Its detail (the row opens): what is known of the job, then the text it was read from, as written -
a cron or anacron job's line of its table, a timer's unit file and the file of the unit it activates, the script of
a periodic job; the command alone only where no such text is in the report (a job only the cron log knows, a
transient timer whose service `systemctl show` describes).

The command line is shown whole, as System > Processes shows a process's, to whoever opens the page (it can hold a
password or a token: the Security page shows the program's name only).

What is not in the report is said in the Findings strip, each with the file that was looked for (findings.no_data) -
never as a failure. Nothing here carries markup: the template (tabs/sosreport_scheduled_jobs.html) draws the rows on
the shared table."""
import re

from parsers.findings import finding, no_data, sort_findings

from . import _jobs
from . import _seccheck as sc

TAB, SUB = 'system', 'scheduled_jobs'
COMMAND_MAX = 4000            # the characters shown of one command line
TEXT_MAX = 64 * 1024          # the bytes shown of a unit file or a script
LIMITS = ('A sosreport does not hold every place a job can be scheduled: the timers a user keeps in the home directory (~/.config/systemd/user, systemctl --user list-timers), '
          'what an at job runs (sos copies no file of /var/spool/at), anacron\'s timestamps (/var/spool/anacron), the unit file of a transient timer (/run/systemd/transient), '
          'rotated cron logs unless sos ran with --all-logs', 'a job scheduled there is not on this page, or is listed without what the report does not hold of it')
MONTHS = {m: n for n, m in enumerate(('Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'), 1)}
RE_ISO = re.compile(r'(\d{4})-(\d\d)-(\d\d)[ T](\d\d:\d\d(?::\d\d)?)')
RE_CTIME = re.compile(r'\b([A-Z][a-z]{2})\s+(\d{1,2})\s+(\d\d:\d\d(?::\d\d)?)(?:\s+(\d{4}))?')
RE_DAY = re.compile(r'^(\d{4})(\d\d)(\d\d)$')


def when_key(text, year=''):
    """A time as the reports write it, as a number that sorts by time (YYYYMMDDhhmmss: the shared column sort compares
    a cell's data-sort as a number): systemd's 'Tue 2026-10-13 02:00:00 UTC', an ISO time, syslog's 'Oct 12 03:22:01'
    (no year: `year`, the one the report's other times show), atq's 'Tue Oct 13 02:30:00 2026', anacron's '20261012'.
    '' when it is none of these."""
    text = text or ''
    clock = lambda t: (t.replace(':', '') + '00')[:6]   # noqa: E731
    m = RE_ISO.search(text)
    if m:
        return f"{m.group(1)}{m.group(2)}{m.group(3)}{clock(m.group(4))}"
    m = RE_DAY.match(text.strip())
    if m:
        return f"{m.group(1)}{m.group(2)}{m.group(3)}000000"
    m = RE_CTIME.search(text)
    if m and m.group(1) in MONTHS:
        return f"{m.group(4) or year or '0000'}{MONTHS[m.group(1)]:02d}{int(m.group(2)):02d}{clock(m.group(3))}"
    return ''


def year_of(jobs, report):
    """The year the report's times are in, for the cron log's (syslog writes none): a timer's run, else `date`."""
    for j in jobs:
        m = RE_ISO.search(j['last'] or j['next'] or '')
        if m:
            return m.group(1)
    m = re.search(r'\b(20\d\d)\b', report.text('date', 200) or report.text('sos_commands/date/date', 200))
    return m.group(1) if m else ''


def file_text(report, rel):
    """A unit file or a script as written (at most TEXT_MAX of it), without the blank lines at its end."""
    return report.text(rel, TEXT_MAX).rstrip() if rel else ''


def sources(j, report):
    """The text a job was read from, as written: [{'title', 'text', 'label'}] (label: the copy button's name) in the order the detail shows them."""
    more, out = j['more'], []
    add = lambda title, text, copy: out.append({'title': title, 'text': sc.text(text, TEXT_MAX), 'label': copy}) if text else None   # noqa: E731
    if more.get('line'):
        add('Line of the table', more['line'], 'Copy line')
    elif more.get('script'):
        add('Script', file_text(report, more['script']), 'Copy script')
    elif j['kind'] == 'Systemd timer':
        add('Timer unit', file_text(report, more.get('timer_file')), 'Copy timer unit')
        add('Activated unit', file_text(report, more.get('service_file')), 'Copy activated unit')
        if not more.get('service_file'):
            add('Command (systemctl show)', '\n'.join(j['commands']), 'Copy command')
    elif more.get('command'):
        add('Command (as the cron log last showed it)', more['command'], 'Copy command')
    return out


def command_of(j):
    """The command the row shows. A table's job: its command line; a timer: what the service starts (its first
    ExecStart); a periodic script: the script; a job only the cron log knows: the command as last logged."""
    if j['more'].get('script'):
        return j['program'] if j['kind'] == 'Cron' else ''
    return sc.text(j['commands'][0] if j['commands'] else j['more'].get('command', ''), COMMAND_MAX)


def row(j, report, year=''):
    """A job as the template's row: text only, nothing judged."""
    more = j['more']
    nxt = j['next'] or more.get('when', '')
    return {
        'id': j['id'], 'kind': j['kind'], 'source': j['source'], 'user': j['user'], 'schedule': j['schedule'], 'next': nxt, 'last': j['last'], 'next_sort': when_key(nxt, year), 'last_sort': when_key(j['last'], year),
        'command': command_of(j), 'sources': sources(j, report), 'file': j['file'], 'line_at': more.get('at', ''), 'runs': j['runs'], 'recent': list(reversed(more.get('recent', []))),
        'log': more.get('log', ''), 'left': more.get('left', ''), 'passed': more.get('passed', ''), 'description': more.get('description', ''), 'activates': j['activates'], 'target': j.get('target', ''),
        'commands_from': more.get('commands_from', ''), 'loaded': more.get('loaded', ''), 'identifier': more.get('identifier', ''), 'queue': more.get('queue', ''), 'spool': more.get('spool', ''),
        'unknown': j['unjudged'], 'notes': list(j['notes']),
        'services': j['kind'] == 'Systemd timer' and not j['id'].startswith('user/'),           # System > Services lists the system's units, not the users'
    }


def findings_for(inv, report):
    """The Findings strip: how many jobs are listed by kind, each input that is not in the report (what, where it was
    looked for, why), what a sosreport never holds of scheduling. Nothing is judged."""
    jobs = inv['jobs']
    gone = _jobs.missing_all(inv, report)
    if not jobs:
        # said once: every place that is not there in one line (its files named), not a line per place
        looked = list(dict.fromkeys(f for g in gone for f in g[1]))
        why = 'sos ran without the cron, anacron, atd and systemd plugins, or the host schedules nothing' if looked else 'the cron tables and the list of the timers that are in the report hold no job'
        return [no_data('No scheduled job in this sosreport', looked, why), finding('info', *LIMITS)]
    out = [_jobs.inventory_finding(jobs)] + [no_data(*g) for g in gone]
    unknown = [j for j in jobs if j['unjudged']]
    if unknown:
        out.append(finding('info', f"What {len(unknown)} job{'s' if len(unknown) != 1 else ''} run{'s' if len(unknown) == 1 else ''} is not in this sosreport",
                           ', '.join(j['id'] for j in unknown[:8]) + (' …' if len(unknown) > 8 else '') + ': the row says where it was looked for', count=len(unknown)))
    return sort_findings(out) + [finding('info', *LIMITS)]


def parse(directory):
    report = sc.Report(directory)
    inv = _jobs.inventory(report)
    year = year_of(inv['jobs'], report)
    rows = [row(j, report, year) for j in inv['jobs']]
    return {'jobs': rows, 'kinds': [k for k in _jobs.KINDS if any(r['kind'] == k for r in rows)], 'users': sorted({r['user'] for r in rows if r['user']}), 'findings': findings_for(inv, report)}
