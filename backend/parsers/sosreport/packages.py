"""System > Package Changes of a sosreport: what was installed, upgraded or removed, and when - "what changed just
before the problem?".

Read from (the sos dnf, yum, rpm and kernel plugins' files, each optional):

    the transactions      sos_commands/dnf/dnf_history (a default since sos 4.4; before, only with -k dnf.history),
                          dnf_history_list (dnf5, sos 4.11.2), sos_commands/yum/yum_history (sos 4.3 and older)
    each package          var/log/dnf.rpm.log* (a default in every sos), var/log/yum.log
    the install times     installed-rpms
    the running kernel    uname

A transaction's command line: `dnf history` and `yum history`, run without a terminal as sos runs them, print a table
80 characters wide; the command line gets the width the other columns leave and what is longer is cut, with no mark. `dnf history info <id>` has the whole line; sos collects it only with -k dnf.history-info
(sos_commands/dnf/dnf_history_info_<id>). Where the report holds it, the whole line is shown; where it does not, a
cell that fills its column to the last character is marked as cut - the page never shows a cut line as a whole one.

A package that is in installed-rpms and in no log line is listed with rpm's install time. What is not in the report
is said in the Findings strip (findings.no_data), never as a pass. Nothing here carries markup."""
import re
from datetime import timedelta

from parsers.findings import finding, no_data, sort_findings

from . import _hostfacts as hf
from . import _seccheck as sc

TAB, SUB = 'system', 'packages'
HISTORY = ('sos_commands/dnf/dnf_history', 'sos_commands/dnf/dnf_history_list', 'sos_commands/yum/yum_history')
HISTORY_INFO = ('sos_commands/dnf/dnf_history_info*', 'sos_commands/yum/yum_history_info*')     # `dnf history info <id>`: -k dnf.history-info
RE_INFO_ID = re.compile(r'^Transaction ID\s*:\s*(\d+)')
RE_INFO_COMMAND = re.compile(r'^Command Line\s*:\s?(.*)$')
COMMAND_MAX = 4000          # characters of a transaction's command line kept
HISTORY_LINE = 80           # the width of `dnf history` / `yum history` without a terminal, as sos runs them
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


def history_info(report):
    """{transaction id: its whole command line} of the `dnf history info <id>` captures (a file may hold several transactions)."""
    out = {}
    for pattern in HISTORY_INFO:
        for rel in report.glob(pattern):
            tid = None
            for line in report.lines(rel):
                m = RE_INFO_ID.match(line)
                if m:
                    tid = m.group(1)
                    continue
                m = RE_INFO_COMMAND.match(line)
                if m and tid and m.group(1).strip():
                    out.setdefault(tid, m.group(1).strip())
    return out


def history(report, taken=None):
    """The transactions of `dnf history` / `yum history`: ([{'id', 'command', 'cut', 'when', 'sort', 'actions', 'kinds', 'age', 'altered', 'problem'}],
    the file read or '', the second column's heading, that column's width or 0). 'command' is that column: the command
    line - the whole one of `dnf history info` where the report holds it - or yum's login user.

    'cut': the list cut the cell and the report has no whole line for it. sos runs the command without a terminal and
    the table is then HISTORY_LINE (80) characters wide: the second column gets what the other columns leave. Its
    place is read from the header's two first separators, never guessed: a cell that reaches the column's last
    character was cut there (or fits exactly - the list cannot tell), and so was a row that ends at the line's width
    before the column's closing separator. A cell that ends earlier is whole.
    'age': the whole days from the transaction to the report, None when either time is not known."""
    rel = report.first(*HISTORY)
    rows, second, width = [], 'Command line', 0
    column, line_width = None, HISTORY_LINE      # the second column's (first, past-the-last) character; the table's width
    whole = history_info(report) if rel else {}
    for line in report.lines(rel) if rel else ():
        m = RE_DNF5_ROW.match(line) if '|' not in line else None
        pieces = list(m.groups()) if m else line.split('|')
        cells = [c.strip() for c in pieces]
        if not m and len(cells) >= 2 and cells[0] == 'ID':
            second = 'Login user' if cells[1] == 'Login user' else second
            first = line.index('|')
            closing = line.find('|', first + 1)
            if closing > first + 3 and line[first + 1] == ' ' and line[closing - 1] == ' ':
                column = (first + 2, closing - 1)           # "ID     | <the column> | Date and time ..."
                width = column[1] - column[0]
                line_width = min(HISTORY_LINE, len(line.rstrip()))
            continue
        cut = False
        if not m and column and cells[0].isdigit() and line.find('|') == column[0] - 2:
            closing = line.find('|', column[0])
            if closing == column[1] + 1:
                cut = line[column[1] - 1] != ' '            # the cell reaches the column's last character
            elif closing < 0 and len(line.rstrip('\n')) >= line_width and line.rstrip() == line.rstrip('\n'):
                # the line ends inside the column, at the table's width: the rest of the row is not there
                cells, cut = [cells[0], line[column[0]:].strip(), '', '', ''], True
        if len(cells) < 5 or not cells[0].isdigit():
            continue
        when = hf.parse_time(cells[2])
        mark = next((HISTORY_FLAGS[ch] for ch in cells[4] if ch in HISTORY_FLAGS), '')
        age = (taken - when).days if taken and when and when <= taken else None
        full = whole.get(cells[0]) if second == 'Command line' else None
        rows.append({'id': cells[0], 'command': sc.text(full or cells[1], COMMAND_MAX), 'cut': bool(cut and not full and cells[1]), 'when': cells[2], 'sort': hf.sort_key(when), 'actions': cells[3],
                     'kinds': history_kinds(cells[3]), 'age': age, 'altered': cells[4], 'problem': mark, '_when': when})
    return rows, rel or '', second, width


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
    cut = [t for t in data['history'] if t['cut']]
    if cut:
        out.append(finding('info', f"{len(cut)} transaction{'s' if len(cut) != 1 else ''} with a {data['history_second'].lower()} cut by {data['history_tool']}",
                           f"{data['history_tool']} prints that column {data['history_width']} characters wide and cuts what is longer. The whole line is in `dnf history info <id>`, "
                           "which sos collects only with -k dnf.history-info: it is not in this report. The cells are marked.", count=len(cut)))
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
    hist, hist_file, hist_second, hist_width = history(report, taken)
    by_user = hist_second == 'Login user'
    data = {'rows': rows, 'history': hist, 'history_file': hist_file, 'history_second': hist_second, 'history_width': hist_width,
            # what cut a long cell: the command that printed the list
            'history_tool': 'yum history' if hist_file.startswith('sos_commands/yum/') else 'dnf history',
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
