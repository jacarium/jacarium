"""System > Package Changes of a sosreport: what was installed, upgraded or removed, and when - "what changed just
before the problem?".

Read from (the sos dnf, yum, rpm and kernel plugins' files, each optional):

    the transactions      sos_commands/dnf/dnf_history (a default since sos 4.4; before, only with -k dnf.history),
                          dnf_history_list (dnf5, sos 4.11.2), sos_commands/yum/yum_history (sos 4.3 and older)
    each package          var/log/dnf.rpm.log* (a default in every sos), var/log/yum.log
    the install times     installed-rpms
    the running kernel    uname

sos collects `dnf history info <id>` only with -k dnf.history-info: it is not read.

A package that is in installed-rpms and in no log line is listed with rpm's install time. What is not in the report
is said in the Findings strip (findings.no_data), never as a pass. Nothing here carries markup."""
import re
from datetime import timedelta

from parsers.findings import finding, no_data, sort_findings

from . import _hostfacts as hf
from . import _seccheck as sc

TAB, SUB = 'system', 'packages'
HISTORY = ('sos_commands/dnf/dnf_history', 'sos_commands/dnf/dnf_history_list', 'sos_commands/yum/yum_history')
RPM_LOGS = ('var/log/dnf.rpm.log*', 'var/log/yum.log*')
RECENT_DAYS = 7
ROWS_MAX = 5000
KERNEL_PACKAGES = ('kernel-core', 'kernel', 'kernel-rt-core', 'kernel-rt')
# the words of dnf.rpm.log and yum.log, as the page's actions; 'Replaced': the old version an upgrade removed
ACTIONS = {'Installed': 'Installed', 'Install': 'Installed', 'Upgrade': 'Upgraded', 'Updated': 'Upgraded', 'Update': 'Upgraded', 'Upgraded': 'Replaced', 'Erase': 'Removed', 'Erased': 'Removed',
           'Removed': 'Removed', 'Reinstall': 'Reinstalled', 'Reinstalled': 'Replaced', 'Downgrade': 'Downgraded', 'Downgraded': 'Replaced', 'Obsoleted': 'Removed', 'Cleanup': 'Replaced'}
ACTION_ORDER = ('Installed', 'Upgraded', 'Downgraded', 'Reinstalled', 'Removed', 'Replaced')
RE_DNF_LINE = re.compile(r'^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)\S*\s+\w+\s+(\w+): (\S+)\s*$')
RE_YUM_LINE = re.compile(r'^([A-Z][a-z]{2}) +(\d{1,2}) (\d\d:\d\d:\d\d) (\w+): (\S+)\s*$')
# the Altered column's marks of a transaction that did not end cleanly (dnf history's own legend)
HISTORY_FLAGS = {'*': 'aborted', '#': 'ended with an error code', 'E': 'ended with errors'}
# a row of dnf5's `dnf history list`: columns without a separator, the Action(s) one often empty
RE_DNF5_ROW = re.compile(r'^\s*(\d+)\s+(.*?)\s+(\d{4}-\d\d-\d\d \d\d:\d\d(?::\d\d)?)\s+(.*?)\s*(\d+)\s*$')


def history(report):
    """The transactions of `dnf history` / `yum history`: ([{'id', 'command', 'when', 'sort', 'actions', 'altered', 'problem'}], the file read or '')."""
    rel = report.first(*HISTORY)
    rows = []
    for line in report.lines(rel) if rel else ():
        m = RE_DNF5_ROW.match(line) if '|' not in line else None
        cells = [c.strip() for c in (m.groups() if m else line.split('|'))]
        if len(cells) < 5 or not cells[0].isdigit():
            continue
        when = hf.parse_time(cells[2])
        mark = next((HISTORY_FLAGS[ch] for ch in cells[4] if ch in HISTORY_FLAGS), '')
        rows.append({'id': cells[0], 'command': sc.text(cells[1], 400), 'when': cells[2], 'sort': hf.sort_key(when), 'actions': cells[3], 'altered': cells[4], 'problem': mark, '_when': when})
    return rows, rel or ''


def log_events(report, year):
    """Each package line of dnf.rpm.log / yum.log (rotations too): ([{'when', 'sort', 'action', 'package', 'source', '_when'}], the files read)."""
    files = [rel for pattern in RPM_LOGS for rel in report.glob(pattern)]
    out = []
    for rel in files:
        for line in report.lines(rel):
            m = RE_DNF_LINE.match(line)
            if m:
                when, word, package = hf.parse_time(m.group(1)), m.group(2), m.group(3)
            else:
                m = RE_YUM_LINE.match(line)
                if not m:
                    continue
                when, word, package = hf.parse_time(f"{m.group(1)} {m.group(2)} {m.group(3)} {year}"), m.group(4), m.group(5)
            if word in ACTIONS and len(out) < ROWS_MAX:
                out.append({'when': hf.stamp(when), 'sort': hf.sort_key(when), 'action': ACTIONS[word], 'package': sc.text(package.split(':', 1)[-1] if re.match(r'^\d+:', package) else package, 200), 'source': rel, '_when': when})
    return out, files


def kernels(report, rpms):
    """The running kernel against the installed ones: {'running', 'installed': [versions, newest first], 'newer': the newest when it is not the running one}."""
    running = hf.running_kernel(report)
    names = [n for n in KERNEL_PACKAGES if any(p['name'] == n for p in rpms)]
    installed = sorted({p['version'] for p in rpms if names and p['name'] == names[0]}, key=hf.version_key, reverse=True)
    newer = installed[0] if installed and running and installed[0] != running and hf.version_key(installed[0]) > hf.version_key(running) else ''
    return {'running': running, 'installed': installed, 'newer': newer}


def findings_for(data, report, files):
    """The Findings strip: the changes of the last week before the report, a newer kernel that is not booted, a
    transaction that did not end cleanly, each input that is not in the report."""
    out = []
    if not data['rows'] and not data['history']:
        return [no_data('No package data in this sosreport', [hf.INSTALLED_RPMS, *HISTORY, 'var/log/dnf.rpm.log'], 'sos ran without the rpm and dnf plugins')]
    taken = data['_taken']
    if taken:
        since = taken - timedelta(days=RECENT_DAYS)
        recent = [r for r in data['rows'] if r['_when'] and since <= r['_when'] <= taken and r['action'] != 'Replaced']
        if recent:
            out.append(finding('info', f"{len(recent)} package change{'s' if len(recent) != 1 else ''} in the {RECENT_DAYS} days before the report",
                               f"Last: {recent[0]['package']} on {recent[0]['when']}.", count=len(recent)))
        else:
            out.append(finding('good', f"No package change in the {RECENT_DAYS} days before the report"))
    k = data['kernel']
    if k['newer']:
        out.append(finding('info', 'A newer kernel is installed than the one running', f"Running {k['running']}. Installed {k['newer']}. It boots on the next restart."))
    for t in data['history']:
        if t['problem']:
            out.append(finding('warn', f"Transaction {t['id']} {t['problem']}", f"{t['when']}: {t['command']}"))
    if not data['history_file']:
        old = () < hf.sos_version(report) < (4, 4)
        out.append(no_data('Transaction history not collected', list(HISTORY), 'sos before 4.4 runs dnf history only with -k dnf.history' if old else None))
    if not files:
        out.append(no_data('Package log not collected', ['var/log/dnf.rpm.log', 'var/log/yum.log'], 'only the install times of installed-rpms are listed'))
    if not data['installed']:
        out.append(no_data('Installed package list not collected', [hf.INSTALLED_RPMS]))
    return sort_findings(out)


def parse(directory):
    report = sc.Report(directory)
    taken = hf.report_time(report)
    rpms = hf.installed_rpms(report)
    events, files = log_events(report, taken.year if taken else '')
    logged = {e['package'] for e in events}
    rows = events + [{'when': hf.stamp(p['when']), 'sort': hf.sort_key(p['when']), 'action': 'Installed', 'package': sc.text(p['nvra'], 200), 'source': hf.INSTALLED_RPMS, '_when': p['when']}
                     for p in rpms if p['nvra'] not in logged and p['when']]
    rows.sort(key=lambda r: (r['sort'], r['package']), reverse=True)
    rows = rows[:ROWS_MAX]
    hist, hist_file = history(report)
    data = {'rows': rows, 'history': hist, 'history_file': hist_file, 'kernel': kernels(report, rpms), 'installed': len(rpms), 'taken': hf.stamp(taken), '_taken': taken,
            'actions': [a for a in ACTION_ORDER if any(r['action'] == a for r in rows)]}
    data['findings'] = findings_for(data, report, files)
    for r in rows + hist:
        r.pop('_when', None)
    data.pop('_taken')
    return data
