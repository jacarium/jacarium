"""Kernel > Kdump of a sosreport: can this host capture a crash dump, and did it capture one.

Read from (the sos kdump plugin's files, each optional):

    kdump.service's state              sos_commands/systemd/systemctl_status_--all, else systemctl_list-unit-files
    the crashkernel= reservation       proc/cmdline, sys/kernel/kexec_crash_size, the "Crash kernel" lines of proc/iomem
    whether a crash kernel is loaded   sys/kernel/kexec_crash_loaded
    where a dump goes                  etc/kdump.conf (the target, path, core_collector, the failure action)
    kdumpctl's own answer              sos_commands/kdump/kdumpctl_status (sos 4.10 and newer)
    the dumps on disk                  sos_commands/kdump/ls_-alZR_.var.crash (sos 4.8 and newer; ls_-alhR_.var.crash in
                                       sos 4.7.2; older sos lists nothing), var/crash/*/vmcore-dmesg.txt
    what makes the kernel panic        proc/sys/kernel/panic*, the kernel.* panic settings of sysctl -a

The listing is of kdump.conf's `path` (under its mount point), so its name follows the path: any `ls -al..R` of the
plugin is read. sos copies a vmcore only with -k kdump.get-vm-core.

kdump is not operational when the report shows a reason (no reservation, no crash kernel loaded, the service not
active). What the report does not hold is said in the Findings strip (findings.no_data), never as a pass."""
import glob
import re

from parsers.findings import finding, human_bytes, no_data, sort_findings

from . import _hostfacts as hf
from . import _seccheck as sc

TAB, SUB = 'kernel', 'kernel_kdump'
UNIT = 'kdump.service'
CMDLINE = 'proc/cmdline'
CRASH_LOADED = 'sys/kernel/kexec_crash_loaded'
CRASH_SIZE = 'sys/kernel/kexec_crash_size'
IOMEM = 'proc/iomem'
CONF = 'etc/kdump.conf'
CRASH_LS = ('sos_commands/kdump/ls_-alZR_.var.crash', 'sos_commands/kdump/ls_-alhR_.var.crash')
CRASH_LS_ANY = 'sos_commands/kdump/ls_-al*R_*'
KDUMPCTL = 'sos_commands/kdump/kdumpctl_status'
DMESG_GLOB = 'var/crash/*/vmcore-dmesg.txt'
# a file's line of `ls -l`, with the SELinux context of -Z ('?' without one) or not: the size, then the name
RE_LS_FILE = re.compile(r'^-\S+\s+\d+\s+\S+\s+\S+\s+(?:(?:\S+:\S+:\S+:\S+|\?)\s+)?(\S+)\s+[A-Z][a-z]{2}\s+\d+\s+\S+\s+(.+)$')
SYSCTL = 'sos_commands/kernel/sysctl_-a'
PANIC_KEYS = ('kernel.panic', 'kernel.panic_on_oops', 'kernel.panic_on_warn', 'kernel.softlockup_panic', 'kernel.hardlockup_panic', 'kernel.hung_task_panic', 'kernel.unknown_nmi_panic',
              'kernel.panic_on_io_nmi', 'kernel.panic_on_unrecovered_nmi', 'vm.panic_on_oom', 'kernel.sysrq')
# kdump.conf's options that name where the dump goes; none of them: the local filesystem, under `path`
TARGETS = ('raw', 'nfs', 'ssh', 'ext2', 'ext3', 'ext4', 'xfs', 'btrfs', 'minix', 'virtiofs')
RE_PANIC = re.compile(r'Kernel panic - not syncing: .*|\bBUG: .*|\bOops: .*|sysrq: Trigger a crash|general protection fault.*|Unable to handle kernel .*')
RE_STAMP = re.compile(r'^\[\s*\d+\.\d+\]\s*')
DMESG_TAIL = 60
DUMPS_MAX = 200


def conf(report):
    """etc/kdump.conf: {'present', 'target', 'path', 'core_collector', 'failure_action', 'text'} - '' for what it does not set."""
    text = hf.file_text(report, CONF)
    out = {'present': report.has(CONF), 'target': '', 'path': '', 'core_collector': '', 'failure_action': '', 'text': sc.text(text, 16000)}
    for line in text.splitlines():
        parts = line.split(None, 1)
        if len(parts) < 2 or parts[0].startswith('#'):
            continue
        key, value = parts[0], parts[1].strip()
        if key in TARGETS:
            out['target'] = f"{key} {value}"
        elif key == 'path':
            out['path'] = value
        elif key == 'core_collector':
            out['core_collector'] = value
        elif key in ('failure_action', 'default'):
            out['failure_action'] = value
    if out['present']:
        out['path'] = out['path'] or '/var/crash'
        out['target'] = out['target'] or 'local filesystem'
    return out


def reservation(report):
    """The memory kept for the crash kernel: {'cmdline_known', 'option' (crashkernel=...), 'bytes' (None: not known), 'source'}."""
    cmdline = report.text(CMDLINE, 8192)
    options = re.findall(r'(?:^|\s)crashkernel=(\S+)', cmdline)
    size, source = None, ''
    raw = report.text(CRASH_SIZE, 64).strip()
    if raw.isdigit():
        size, source = int(raw), CRASH_SIZE
    else:
        spans = re.findall(r'^\s*([0-9a-f]+)-([0-9a-f]+) : Crash kernel', report.text(IOMEM), re.M)
        total = sum(int(b, 16) - int(a, 16) + 1 for a, b in spans if int(b, 16))
        if spans and total:
            size, source = total, IOMEM
    return {'cmdline_known': bool(cmdline.strip()), 'option': ', '.join(options), 'bytes': size, 'size': human_bytes(size) if size is not None else '', 'source': source}


def dumps(report):
    """The dump directories of the dump path, from the `ls -R` listing: ([{'dir', 'files', 'vmcore' (its size), 'incomplete', 'dmesg'}], the listing read or '')."""
    rel = report.first(*CRASH_LS) or next(iter(report.glob(CRASH_LS_ANY)), None)
    out, current = [], None
    for line in report.lines(rel) if rel else ():
        m = re.match(r'^(/.+):$', line.strip())
        if m:
            current = {'dir': sc.text(m.group(1), 200), 'files': [], 'vmcore': '', 'incomplete': False, 'dmesg': ''}
            if len(out) < DUMPS_MAX:
                out.append(current)
            continue
        m = RE_LS_FILE.match(line)
        if current is None or not m:
            continue
        size, name = m.groups()
        current['files'].append(sc.text(name, 120))
        if name.startswith('vmcore') and not name.startswith(('vmcore-dmesg', 'vmcore-creation')):
            current['vmcore'] = human_bytes(int(size)) if size.isdigit() else size      # bytes with -Z, 1.9G with -h
            current['incomplete'] = current['incomplete'] or 'incomplete' in name
    return [d for d in out if d['vmcore']], rel or ''


def dmesgs(report, path=''):
    """Each vmcore-dmesg.txt the report holds, under /var/crash and kdump.conf's `path`: [{'file', 'dir', 'panic' (the line that names the crash), 'text' (its last lines)}]."""
    out = []
    path = path.strip('/')
    patterns = [DMESG_GLOB] + ([glob.escape(path) + '/*/vmcore-dmesg.txt'] if path and path != 'var/crash' and '..' not in path.split('/') else [])
    for rel in [rel for pattern in patterns for rel in report.glob(pattern)][:20]:
        panic, tail = '', []
        for line in report.lines(rel):
            tail.append(line)
            if len(tail) > DMESG_TAIL:
                tail.pop(0)
            m = RE_PANIC.search(line)
            if m and (not panic or m.group(0).startswith('Kernel panic')):
                panic = sc.text(m.group(0), 300)
        out.append({'file': rel, 'dir': '/' + rel.rsplit('/', 1)[0], 'panic': panic, 'text': sc.text('\n'.join(tail), 16000)})
    return out


def panic_settings(report):
    """What makes this kernel panic: [(name, value)] from proc/sys/kernel and sysctl -a."""
    values = {}
    for line in report.lines(SYSCTL):
        key, sep, value = line.partition('=')
        if sep and key.strip() in PANIC_KEYS:
            values[key.strip()] = value.strip()
    for key in PANIC_KEYS:
        raw = report.text('proc/sys/' + key.replace('.', '/'), 64).strip()
        if raw:
            values[key] = raw
    return [(k, values[k]) for k in PANIC_KEYS if k in values]


def verdict(data):
    """('operational' | 'not operational' | 'unknown', the reasons): a reason is something the report shows."""
    reasons = []
    res, unit, loaded, ctl = data['reservation'], data['unit'], data['loaded'], data['kdumpctl']
    if res['cmdline_known'] and not res['option']:
        reasons.append('No crashkernel= on the kernel command line.')
    elif res['bytes'] == 0:
        reasons.append('No memory is reserved for the crash kernel.')
    if loaded == '0':
        reasons.append('No crash kernel is loaded.')
    active = (unit or {}).get('active', '')
    if unit and active and not active.startswith('active'):
        reasons.append(f"{UNIT} is {active.split(' ')[0]}.")
    elif unit and not active and unit['enabled'] and unit['enabled'] not in ('enabled', 'static'):
        reasons.append(f"{UNIT} is {unit['enabled']}.")
    if not reasons and re.search(r'not operational', ctl, re.I):
        reasons.append('kdumpctl status says it is not operational.')
    if reasons:
        return 'not operational', reasons
    if loaded == '1' or active.startswith('active') or re.search(r'is operational', ctl, re.I):
        return 'operational', []
    return 'unknown', []


def findings_for(data, sos=()):
    if not data['collected']:
        return [no_data('No kdump data in this sosreport', [CRASH_LOADED, CONF, CRASH_LS[0]], 'sos ran without the kdump plugin')]
    out = []
    state, reasons = data['state'], data['reasons']
    res = data['reservation']
    if state == 'not operational':
        out.append(finding('warn', 'kdump is not operational', ' '.join(reasons) + ' A crash leaves no dump.'))
    elif state == 'operational':
        active = (data['unit'] or {}).get('active', '').startswith('active')
        said = [s for s, on in (('the service is active', active), ('a crash kernel is loaded', data['loaded'] == '1')) if on]
        out.append(finding('good', 'kdump is operational', (' and '.join(said) + '.').capitalize() if said else 'As kdumpctl status reported it.'))
    else:
        out.append(no_data('kdump state not collected', [hf.STATUS_ALL, CRASH_LOADED, CMDLINE], 'sos ran without the kdump and systemd plugins'))
    crashes = data['dumps']
    if crashes:
        newest = crashes[-1]
        panic = next((d['panic'] for d in data['dmesgs'] if d['dir'] == newest['dir'] and d['panic']), '')
        out.append(finding('warn', f"{len(crashes)} crash dump{'s' if len(crashes) != 1 else ''} in /var/crash", f"Newest: {newest['dir']}." + (f" {panic}" if panic else ''),
                           tab='kernel', sub_tab='kernel_stack_traces', count=len(crashes)))
        partial = [d for d in crashes if d['incomplete']]
        if partial:
            out.append(finding('warn', f"{len(partial)} crash dump{'s are' if len(partial) != 1 else ' is'} incomplete", ', '.join(d['dir'] for d in partial[:4]) + '. The dump target ran out of space or the capture was interrupted.'))
    elif data['dumps_file']:
        out.append(finding('info', 'No crash dump in /var/crash', f"Read from {data['dumps_file']}."))
    else:
        logs = data['dmesgs']
        if logs:
            out.append(finding('warn', f"{len(logs)} crash log{'s' if len(logs) != 1 else ''} in the report", f"Newest: {logs[-1]['file']}." + (f" {logs[-1]['panic']}" if logs[-1]['panic'] else ''),
                               tab='kernel', sub_tab='kernel_stack_traces', count=len(logs)))
        out.append(no_data('The /var/crash listing was not collected', list(CRASH_LS[:1]), 'sos before 4.7.2 does not list it' if () < sos < (4, 7, 2) else None))
    if not data['conf']['present']:
        out.append(no_data('kdump.conf not collected', [CONF]))
    if state != 'unknown' and res['bytes'] is None and res['option']:
        out.append(no_data('The reserved size was not collected', [CRASH_SIZE, IOMEM]))
    return sort_findings(out)


def parse(directory):
    report = sc.Report(directory)
    found, listing = dumps(report)
    settings = conf(report)
    data = {'unit': hf.unit_state(report, UNIT), 'reservation': reservation(report), 'loaded': report.text(CRASH_LOADED, 16).strip(), 'conf': settings, 'dumps': found, 'dumps_file': listing,
            'dmesgs': dmesgs(report, settings['path']), 'panic': panic_settings(report), 'kdumpctl': sc.text(report.text(KDUMPCTL, 2000).strip(), 400)}
    data['state'], data['reasons'] = verdict(data)
    data['collected'] = bool(data['unit'] or data['reservation']['cmdline_known'] or data['loaded'] or data['conf']['present'] or listing or data['dmesgs'] or data['kdumpctl'])
    data['findings'] = findings_for(data, hf.sos_version(report))
    return data
