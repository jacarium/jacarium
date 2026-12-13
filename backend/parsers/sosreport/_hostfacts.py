"""Host facts several sosreport pages read, each read one way: the installed packages with their install time
(installed-rpms), the running kernel, the moment the report was taken, a unit's state, a file's text for the page.

Used by System > Package Changes, Kernel > Kdump, Disk > Multipath and System > Subscription & Repos. Report content
is untrusted text: nothing here interprets it beyond splitting and regexes.

The file names are the ones sos writes, checked against its plugins (sos 3.9 to 4.12). A command's output is
sos_commands/<plugin>/<the command>, where every run of characters other than letters, digits, '_', '-', '.' and '/'
becomes '_' and then every '/' a '.': `ls -alZR /var/crash` is ls_-alZR_.var.crash."""
import re
from datetime import datetime

from . import _seccheck as sc

MONTHS = {m: n for n, m in enumerate(('Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'), 1)}
INSTALLED_RPMS = 'installed-rpms'
STATUS_ALL = 'sos_commands/systemd/systemctl_status_--all'
UNIT_FILES = 'sos_commands/systemd/systemctl_list-unit-files'
# `date` of the date plugin. The root's `date` links to it up to sos 4.1 and to `timedatectl` since 4.2 (its first
# line is the local time); sos_commands/general/date is sos 3.5 and older.
DATE_FILES = ('sos_commands/date/date', 'date', 'sos_commands/general/date')
UNAME_FILES = ('uname', 'sos_commands/kernel/uname_-a')
OSRELEASE = 'proc/sys/kernel/osrelease'      # the system plugin copies /proc/sys
SOS_VERSION = 'version.txt'                  # "sosreport: 4.7.0"; "sos report: 4.8.0" since sos 4.8
RE_DMY = re.compile(r'\b(\d{1,2}) ([A-Z][a-z]{2}) (\d{4}) (\d{1,2}):(\d\d):(\d\d)(?: ([AP]M))?')          # Thu 01 Oct 2026 08:00:00 AM UTC
RE_MDY = re.compile(r'\b([A-Z][a-z]{2}) +(\d{1,2}) (\d{1,2}):(\d\d):(\d\d)(?: ([AP]M))?(?: [A-Z]{2,5})? (\d{4})')   # Thu Oct  1 08:00:00 2026
RE_ISO = re.compile(r'(\d{4})-(\d\d)-(\d\d)[ T](\d\d):(\d\d)(?::(\d\d))?')


def _hour(h, ampm):
    h = int(h)
    if ampm == 'AM' and h == 12:
        return 0
    if ampm == 'PM' and h != 12:
        return h + 12
    return h


def parse_time(text):
    """A time as rpm, date, dnf or systemd write it, as a datetime (no zone: the report's own clock); None when it is none of these."""
    text = text or ''
    try:
        m = RE_ISO.search(text)
        if m:
            return datetime(int(m.group(1)), int(m.group(2)), int(m.group(3)), int(m.group(4)), int(m.group(5)), int(m.group(6) or 0))
        m = RE_DMY.search(text)
        if m and m.group(2) in MONTHS:
            return datetime(int(m.group(3)), MONTHS[m.group(2)], int(m.group(1)), _hour(m.group(4), m.group(7)), int(m.group(5)), int(m.group(6)))
        m = RE_MDY.search(text)
        if m and m.group(1) in MONTHS:
            return datetime(int(m.group(7)), MONTHS[m.group(1)], int(m.group(2)), _hour(m.group(3), m.group(6)), int(m.group(4)), int(m.group(5)))
    except ValueError:
        return None
    return None


def stamp(dt):
    """A datetime as the pages show it."""
    return dt.strftime('%Y-%m-%d %H:%M:%S') if dt else ''


def sort_key(dt):
    """A datetime as a number the shared column sort compares."""
    return dt.strftime('%Y%m%d%H%M%S') if dt else ''


def report_time(report):
    """When the report was taken (the `date` capture), or None."""
    for rel in DATE_FILES:
        dt = parse_time(report.text(rel, 400))
        if dt:
            return dt
    return None


def running_kernel(report):
    """The running kernel's release ('5.14.0-427.13.1.el9_4.x86_64'), or ''."""
    for rel in UNAME_FILES:
        parts = report.text(rel, 600).split()
        if len(parts) > 2 and parts[0] == 'Linux':
            return parts[2]
    return (report.text(OSRELEASE, 200).split() or [''])[0]


def sos_version(report):
    """The sos that wrote the report, as numbers ((4, 7, 0)); () when version.txt does not say."""
    m = re.search(r'^sos ?report:\s*(\d+(?:\.\d+)*)', report.text(SOS_VERSION, 400), re.M)
    return tuple(int(p) for p in m.group(1).split('.')) if m else ()


def split_nvra(nvra):
    """'kernel-core-5.14.0-427.13.1.el9_4.x86_64' -> ('kernel-core', '5.14.0-427.13.1.el9_4.x86_64')."""
    parts = nvra.rsplit('-', 2)
    return (parts[0], parts[1] + '-' + parts[2]) if len(parts) == 3 else (nvra, '')


def installed_rpms(report, limit=20000):
    """The packages of installed-rpms: [{'nvra', 'name', 'version', 'when' (datetime or None)}]; [] when not collected."""
    out = []
    for line in report.lines(INSTALLED_RPMS):
        parts = line.split(None, 1)
        if not parts or '-' not in parts[0]:
            continue
        name, version = split_nvra(parts[0])
        out.append({'nvra': parts[0], 'name': name, 'version': version, 'when': parse_time(parts[1]) if len(parts) > 1 else None})
        if len(out) >= limit:
            break
    return out


def version_key(version):
    """An rpm version as a key that orders like rpm does for the usual cases: digit runs as numbers, the rest as text."""
    return [(1, int(p), '') if p.isdigit() else (0, 0, p) for p in re.findall(r'\d+|[A-Za-z]+', version)]


def unit_state(report, unit):
    """What the report says of a unit: {'active' ('active (exited)'), 'enabled' ('enabled'), 'block' (its lines of
    systemctl status)} - each '' when not known; None when no capture names the unit."""
    block, found = [], False
    head = re.compile(r'^[●○×*] ' + re.escape(unit) + r'(?: - .*)?$')
    for line in report.lines(STATUS_ALL):
        if head.match(line):
            found = True
        elif found and re.match(r'^[●○×*] \S', line):
            break
        if found and len(block) < 60:
            block.append(line)
    text = '\n'.join(block).rstrip()
    active = re.search(r'^\s*Active: (\S+(?: \([^)]*\))?)', text, re.M)
    loaded = re.search(r'^\s*Loaded: \S+ \([^;)]*; ([\w-]+)', text, re.M)
    enabled = loaded.group(1) if loaded else ''
    if not enabled:
        for line in report.lines(UNIT_FILES):
            parts = line.split()
            if len(parts) >= 2 and parts[0] == unit:
                enabled = parts[1]
                break
    if not found and not enabled:
        return None
    return {'active': active.group(1) if active else '', 'enabled': enabled, 'block': sc.text(text, 6000)}


def file_text(report, rel, limit=32 * 1024):
    """A collected file as written, at most `limit` bytes of it, without the blank lines at its end."""
    return report.text(rel, limit).rstrip() if rel else ''
