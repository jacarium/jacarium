"""System > Package Changes of a sosreport: what was installed, upgraded or removed, and when - "what changed just
before the problem?".

Read from (the sos dnf, yum, rpm and kernel plugins' files, each optional):

    the transactions      sos_commands/dnf/dnf_history (a default since sos 4.4; before, only with -k dnf.history),
                          dnf_history_list (dnf5, sos 4.11.2), sos_commands/yum/yum_history (sos 4.3 and older)
    each package          var/log/dnf.rpm.log* (a default in every sos), var/log/yum.log
    the install times     installed-rpms
    the running kernel    uname

A transaction's command line is shown as the history file has it: nothing is added to it, replaced or cut here.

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
# the Action(s) column of a transaction, a word or its letters ("I, U"), as the page's filter: dnf's, dnf5's and yum's words
HISTORY_KINDS = {'install': 'Install', 'i': 'Install', 'upgrade': 'Upgrade', 'update': 'Upgrade', 'u': 'Upgrade', 'downgrade': 'Downgrade', 'd': 'Downgrade', 'reinstall': 'Reinstall', 'r': 'Reinstall',
                 'removed': 'Remove', 'remove': 'Remove', 'erase': 'Remove', 'e': 'Remove', 'obsoleting': 'Obsolete', 'obsoleted': 'Obsolete', 'o': 'Obsolete'}
HISTORY_KIND_ORDER = ('Install', 'Upgrade', 'Downgrade', 'Reinstall', 'Remove', 'Obsolete')
# the page's "Last N days" filter of the transactions, counted back from the report
HISTORY_PERIODS = (7, 30, 90)


def history_kinds(actions):
    """The actions of a transaction's Action(s) cell ("Install", "I, U", "Erase"), as the filter's words in their order."""
    found = {HISTORY_KINDS.get(word.strip().lower()) for word in actions.split(',')}
    return [k for k in HISTORY_KIND_ORDER if k in found]


def history(report, taken=None):
    """The transactions of `dnf history` / `yum history`: ([{'id', 'command', 'when', 'sort', 'actions', 'kinds', 'age', 'altered', 'problem'}],
    the file read or '', the second column's heading). 'command' is that column as the file has it: the command line
    or yum's login user.
    'age': the whole days from the transaction to the report, None when either time is not known."""
    rel = report.first(*HISTORY)
    rows, second = [], 'Command line'
    for line in report.lines(rel) if rel else ():
        m = RE_DNF5_ROW.match(line) if '|' not in line else None
        pieces = list(m.groups()) if m else line.split('|')
        cells = [c.strip() for c in pieces]
        if not m and len(cells) >= 2 and cells[0] == 'ID':
            second = 'Login user' if cells[1] == 'Login user' else second
            continue
        if len(cells) < 5 or not cells[0].isdigit():
            continue
        when = hf.parse_time(cells[2])
        mark = next((HISTORY_FLAGS[ch] for ch in cells[4] if ch in HISTORY_FLAGS), '')
        age = (taken - when).days if taken and when and when <= taken else None
        rows.append({'id': cells[0], 'command': cells[1], 'when': cells[2], 'sort': hf.sort_key(when), 'actions': cells[3],
                     'kinds': history_kinds(cells[3]), 'age': age, 'altered': cells[4], 'problem': mark, '_when': when})
    return rows, rel or '', second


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
    hist, hist_file, hist_second = history(report, taken)
    by_user = hist_second == 'Login user'
    data = {'rows': rows, 'history': hist, 'history_file': hist_file, 'history_second': hist_second,
            # the transactions' filters: the actions found, yum's login users, the periods when the ages are known
            'history_actions': [k for k in HISTORY_KIND_ORDER if any(k in t['kinds'] for t in hist)],
            'history_users': sorted({t['command'] for t in hist if t['command']}) if by_user else [],
            'history_periods': list(HISTORY_PERIODS) if any(t['age'] is not None for t in hist) else [],
            'kernel': kernels(report, rpms), 'installed': len(rpms), 'taken': hf.stamp(taken), '_taken': taken,
            'actions': [a for a in ACTION_ORDER if any(r['action'] == a for r in rows)]}
    data['findings'] = findings_for(data, report, files)
    for r in rows + hist:
        r.pop('_when', None)
    data.pop('_taken')
    return data
