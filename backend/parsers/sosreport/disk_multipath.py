"""Disk > Multipath of a sosreport: the multipath maps and the state of every path.

Read from (the sos multipath plugin's files, each optional):

    the maps and their paths     sos_commands/multipath/multipath_-ll, else multipath_-v4_-ll
    the configuration            etc/multipath.conf
    the daemon                   multipathd.service in sos_commands/systemd/systemctl_status_--all
    the kernel's and the daemon's messages    var/log/messages, sos_commands/kernel/dmesg (a bounded number of lines)

Every sos (3.7 to 4.12) runs `multipath -ll` and `multipath -v4 -ll`; none runs `multipath -l`. `dmesg -T` is sos
4.7.2 and newer. `multipath -t`, `multipathd show config` and etc/multipath/ are collected too and not read.

A path is failed when the kernel marks it failed, the checker calls it faulty, or the device is offline. A map with
no usable path is bad, a map that lost some of its paths is degraded. A host with no map does not use multipath:
that is said plainly and is no finding against the host. What the report does not hold is said as not collected."""
import re

from parsers.findings import finding, no_data, sort_findings

from . import _hostfacts as hf
from . import _seccheck as sc

TAB, SUB = 'disk', 'disk_multipath'
UNIT = 'multipathd.service'
LIST = ('sos_commands/multipath/multipath_-ll', 'sos_commands/multipath/multipath_-v4_-ll')
PLUGIN_DIR = 'sos_commands/multipath'
CONF = 'etc/multipath.conf'
LOGS = ('var/log/messages', 'sos_commands/kernel/dmesg', 'sos_commands/kernel/dmesg_-T')
PACKAGE = 'device-mapper-multipath'
LOG_LINES_MAX = 200
LOG_SCAN_MAX = 400000         # the lines read of one log
RE_MAP = re.compile(r'^(?:(\S+) \(([^)]+)\)|(\S+)) (dm-\d+)\s*(.*)$')
RE_GROUP = re.compile(r"policy='([^']*)'\s+prio=(-?\d+)\s+status=(\w+)")
RE_PATH = re.compile(r'(\d+:\d+:\d+:\d+)\s+(\S+)\s+(\d+:\d+)\s+(\w+)\s+(\w+)\s+(\w+)')
RE_LOG = re.compile(r'multipathd?\[|device-mapper: multipath|multipath:', re.I)
RE_LOG_FAIL = re.compile(r'Failing path|failed path|remaining active paths: 0|path .* is down|checker failed|mark as failed|no (?:active )?paths', re.I)
BAD_WORDS = {'failed', 'faulty', 'offline'}


def maps(report):
    """The maps of `multipath -ll`: ([{'name', 'wwid', 'dm', 'product', 'size', 'features', 'paths': [...], 'failed', 'state'}], the file read or '')."""
    rel = report.first(*LIST)
    out, current, group = [], None, None
    for line in report.lines(rel) if rel else ():
        m = RE_PATH.search(line)
        if m and current is not None:
            hctl, dev, majmin, dm_state, checker, online = m.groups()
            current['paths'].append({'map': current['name'], 'hctl': hctl, 'device': dev, 'majmin': majmin, 'dm_state': dm_state, 'checker': checker, 'online': online,
                                     'group': (group or {}).get('n', ''), 'prio': (group or {}).get('prio', ''), 'group_status': (group or {}).get('status', ''),
                                     'failed': bool({dm_state, checker, online} & BAD_WORDS)})
            continue
        m = RE_GROUP.search(line)
        if m and current is not None:
            group = {'n': len(current['groups']) + 1, 'policy': m.group(1), 'prio': m.group(2), 'status': m.group(3)}
            current['groups'].append(group)
            continue
        if line.startswith('size=') and current is not None:
            for key in ('size', 'features', 'hwhandler', 'wp'):
                found = re.search(key + r"=(?:'([^']*)'|(\S+))", line)
                if found:
                    current[key] = found.group(1) if found.group(1) is not None else found.group(2)
            continue
        m = RE_MAP.match(line)
        if m and not line.startswith((' ', '|', '`')):
            current = {'name': sc.text(m.group(1) or m.group(3), 120), 'wwid': sc.text(m.group(2) or m.group(3), 120), 'dm': m.group(4), 'product': sc.text(m.group(5), 120),
                       'size': '', 'features': '', 'hwhandler': '', 'wp': '', 'groups': [], 'paths': []}
            group = None
            out.append(current)
    for mp in out:
        mp['failed'] = sum(1 for p in mp['paths'] if p['failed'])
        mp['state'] = 'no path' if mp['failed'] == len(mp['paths']) else ('degraded' if mp['failed'] else 'ok')
    return out, rel or ''


def log_lines(report):
    """The lines of the kernel log that name multipath: {'lines': the last ones, 'total', 'failing', 'file'} from the first log the report holds."""
    for rel in LOGS:
        if not report.has(rel):
            continue
        kept, total, failing = [], 0, 0
        for n, line in enumerate(report.lines(rel)):
            if n >= LOG_SCAN_MAX:
                break
            if not RE_LOG.search(line):
                continue
            total += 1
            failing += 1 if RE_LOG_FAIL.search(line) else 0
            kept.append(sc.text(line, 400))
            if len(kept) > LOG_LINES_MAX:
                kept.pop(0)
        if total:
            return {'lines': '\n'.join(kept), 'total': total, 'failing': failing, 'file': rel}
    return {'lines': '', 'total': 0, 'failing': 0, 'file': ''}


def installed(report):
    """True / False when installed-rpms says whether the multipath package is there; None when it cannot be told."""
    rpms = hf.installed_rpms(report)
    return any(p['name'] == PACKAGE for p in rpms) if rpms else None


def findings_for(data):
    """The Findings strip: a map with no usable path (bad), a degraded map (warn), failing-path messages (warn),
    every path active (good); no map: not in use (info); nothing of multipath in the report: not collected."""
    found, unit = data['maps'], data['unit']
    if not found:
        if data['list_file']:
            return [finding('info', 'Multipath is not in use', f"multipath -ll lists no map. Read from {data['list_file']}.")]
        if data['installed'] is False and not data['conf']:
            return [finding('info', 'Multipath is not in use', f"{PACKAGE} is not installed.")]
        if unit and unit['active'] and not unit['active'].startswith('active') and not data['conf']:
            return [finding('info', 'Multipath is not in use', f"{UNIT} is {unit['active'].split(' ')[0]} and there is no multipath.conf.")]
        return [no_data('Multipath was not collected', [LIST[0], CONF], 'sos ran without the multipath plugin')]
    out = []
    dead = [m for m in found if m['state'] == 'no path']
    degraded = [m for m in found if m['state'] == 'degraded']
    names = lambda items: ', '.join(m['name'] for m in items[:6]) + (' …' if len(items) > 6 else '')   # noqa: E731
    if dead:
        out.append(finding('bad', f"{len(dead)} multipath map{'s have' if len(dead) != 1 else ' has'} no usable path", names(dead) + '. I/O to the device fails or queues.', count=len(dead)))
    if degraded:
        lost = sum(m['failed'] for m in degraded)
        out.append(finding('warn', f"{len(degraded)} multipath map{'s are' if len(degraded) != 1 else ' is'} degraded", f"{names(degraded)}. {lost} path{'s' if lost != 1 else ''} failed, faulty or offline.", count=len(degraded)))
    if unit and unit['active'] and not unit['active'].startswith('active'):
        out.append(finding('warn', f"{UNIT} is {unit['active'].split(' ')[0]}", 'Paths are not checked and failed paths are not restored.', tab='system', sub_tab='services', query=UNIT))
    log = data['log']
    if log['failing']:
        out.append(finding('warn', f"{log['failing']} log message{'s' if log['failing'] != 1 else ''} of failing paths", f"Read from {log['file']}.", tab='log_collection', sub_tab='log_viewer', query='multipath', count=log['failing']))
    if not data['conf']:
        out.append(no_data('multipath.conf not collected', [CONF], 'the built-in defaults apply when the file does not exist'))
    if not any(f['severity'] in ('bad', 'warn') for f in out):
        paths = sum(len(m['paths']) for m in found)
        out.append(finding('good', f"{len(found)} multipath map{'s' if len(found) != 1 else ''}, {paths} path{'s' if paths != 1 else ''}, every path active"))
    return sort_findings(out)


def parse(directory):
    report = sc.Report(directory)
    found, rel = maps(report)
    data = {'maps': found, 'list_file': rel, 'paths': [p for m in found for p in m['paths']], 'conf': sc.text(hf.file_text(report, CONF), 32000), 'unit': hf.unit_state(report, UNIT),
            'installed': installed(report) if not found else True, 'log': log_lines(report) if found else {'lines': '', 'total': 0, 'failing': 0, 'file': ''}}
    data['findings'] = findings_for(data)
    return data
