"""
A report's symbolic links do not lead the Diagnostics parsers out of the report.

A sosreport or a must-gather is a directory somebody else produced. The directory the client names is contained
(backend/reports_root.py), but a FILE inside it can be a symbolic link to anything the backend's user can read - on
a server, where the shared reports tree is read by every signed-in user, another account's settings or the
accounts database. backend/parsers/reportfs.py is the one place that decides: every read and every listing of the
parsers goes through it, and a path whose real path is outside the report is not read and not listed, while a link
that stays inside the report (a sosreport's own root links, var/log/containers) works as before.

What this test proves (temp directories, synthetic values, the Flask test client, no network):
  - reportfs itself: a link to a file outside is not opened (OutsideReport, an OSError) and is not a file; a link
    to a directory outside is not a directory and is not listed, walked, globbed or scanned (its own name stays in
    its parent's listing: the Log Viewer shows such a log as unavailable); the same through `link/..`; a link that stays inside reads and lists; deny() refuses everything; no scope checks
    nothing; a thread started with bind() and the worker processes of parsers/parallel.py keep the scope;
  - a sosreport whose captures are links to a file outside, and whose directories are links to a directory
    outside: no tab (/load_tab, /get_tab_data), no Log Viewer, Histogram, Open Files or HAProxy route answers
    with a byte of the outside file or the name of a file of the outside directory;
  - the same for a must-gather (object files, a namespace directory, node files, logs);
  - a sosreport and a must-gather whose links stay inside still show what the links lead to;
  - the parsers call no open() / os.listdir() / os.walk() / os.scandir() / glob.glob() / gzip.open() / os.stat() of their own:
    a new parser that does fails here.

Self-contained, no test framework: run with the backend venv interpreter.
  backend/venv/bin/python tests/report_symlink_containment.test.py
Exit code 0 = all checks passed, 1 = failure (details on stdout).
"""
import ast
import json
import os
import shutil
import sys
import tempfile
import threading

HERE = os.path.dirname(os.path.abspath(__file__))
BACKEND = os.path.join(os.path.dirname(HERE), 'backend')

TMP = os.path.realpath(tempfile.mkdtemp(prefix='jacarium-report-links-'))
REPORTS = os.path.join(TMP, 'reports')
OUTSIDE = os.path.join(TMP, 'outside')
os.makedirs(REPORTS)
os.makedirs(OUTSIDE)

os.environ['JACARIUM_AUTH_MODE'] = 'none'
os.environ['JACARIUM_ENV_FILE'] = os.path.join(TMP, 'jacarium.env')
os.environ['JACARIUM_REPORTS_ROOT'] = REPORTS
os.environ['JACARIUM_KNOWN_HOSTS'] = os.path.join(TMP, 'known_hosts')
os.environ['JACARIUM_PARALLEL_SETTINGS'] = os.path.join(TMP, 'workers.json')
os.environ['JACARIUM_PROFILE_HOME'] = TMP
os.environ['HOME'] = TMP

sys.path.insert(0, BACKEND)
os.chdir(BACKEND)

results = []


def check(name, passed, detail=''):
    results.append((name, bool(passed)))
    print(f"{'PASS' if passed else 'FAIL'} - {name}{f' ({detail})' if detail else ''}")


def write(path, text):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, 'w', encoding='utf-8') as fh:
        fh.write(text)


def link(target, path):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    os.symlink(target, path)


# what must never appear in an answer: the content of the outside files, and the names of the outside directory's
SECRET = 'OUTSIDEzq7secret'
SECRET_NAME = 'outsidezq7name'

# ---------------------------------------------------------------------------------------------------------------
# the outside: one text file that reads as many captures at once, one YAML file, one directory of each
# ---------------------------------------------------------------------------------------------------------------
OUT_TEXT = os.path.join(OUTSIDE, 'settings.env')
write(OUT_TEXT, '\n'.join([
    SECRET,
    f'   Static hostname: {SECRET}',
    f'Operating System: {SECRET}',
    f'PRETTY_NAME="{SECRET}"',
    f'Model name: {SECRET}',
    f'{SECRET}:x:0:0:{SECRET}:/srv/{SECRET}:/bin/bash',
    f'Nov 11 10:00:00 {SECRET} sshd[100]: error: {SECRET} failed password for exuser01 from 192.0.2.10',
    f'Nov 11 10:00:01 {SECRET} kernel: BUG: {SECRET} soft lockup',
    f'kernel.{SECRET} = {SECRET}',
    f'{SECRET}-1.0-1.el9.x86_64    Mon Nov  9 10:00:00 2026',
    f'UNIT {SECRET}.service loaded active running {SECRET}',
    f'{SECRET} = {SECRET}',
    f'[{SECRET}]',
    f'{SECRET}={SECRET}',
    f'* * * * * root /srv/{SECRET}',
    f'PermitRootLogin {SECRET}',
    f'/dev/{SECRET} /srv/{SECRET} xfs defaults 0 0',
    f'192.0.2.20 - - [11/Nov/2026:10:00:00 +0000] "GET /{SECRET} HTTP/1.1" 200 12',
    f'frontend {SECRET}',
    f'  bind 192.0.2.30:443 {SECRET}',
    '',
]))
OUT_YAML = os.path.join(OUTSIDE, 'objects.yaml')
write(OUT_YAML, f"""apiVersion: v1
kind: List
metadata:
  name: {SECRET}
  namespace: {SECRET}
  creationTimestamp: "2026-11-11T10:00:00Z"
  labels: {{app: {SECRET}}}
spec:
  nodeName: {SECRET}
  containers:
  - name: {SECRET}
    image: registry.example.com/{SECRET}:1
status:
  phase: {SECRET}
data:
  key: {SECRET}
items:
- apiVersion: v1
  kind: Pod
  metadata:
    name: {SECRET}-item
    namespace: {SECRET}
    creationTimestamp: "2026-11-11T10:00:00Z"
    labels: {{app: {SECRET}}}
  spec:
    nodeName: {SECRET}
    replicas: 1
    containers:
    - name: {SECRET}
      image: registry.example.com/{SECRET}:1
  status:
    phase: Running
    conditions:
    - type: Ready
      status: "True"
      message: {SECRET}
  data:
    key: {SECRET}
  message: {SECRET}
  reason: {SECRET}
  type: Warning
  involvedObject: {{kind: Pod, name: {SECRET}, namespace: {SECRET}}}
  lastTimestamp: "2026-11-11T10:00:00Z"
""")
OUT_DIR = os.path.join(OUTSIDE, 'tree')
os.makedirs(OUT_DIR)
for name in ('messages', 'secure', 'audit.log', f'{SECRET_NAME}.log', f'{SECRET_NAME}.conf', f'ss_{SECRET_NAME}', f'ifcfg-{SECRET_NAME}',
             f'journalctl_--no-pager_{SECRET_NAME}', f'{SECRET_NAME}', 'cpu.stat', 'memory.stat', 'cgroup.procs', 'current.log'):
    shutil.copy(OUT_TEXT, os.path.join(OUT_DIR, name))
os.makedirs(os.path.join(OUT_DIR, f'{SECRET_NAME}-dir'))
shutil.copy(OUT_TEXT, os.path.join(OUT_DIR, f'{SECRET_NAME}-dir', 'cgroup.procs'))
OUT_NS = os.path.join(OUTSIDE, 'namespace')
for rel in ('core/pods.yaml', 'core/events.yaml', 'core/configmaps.yaml', 'core/secrets.yaml', 'core/services.yaml', 'apps/deployments.yaml',
            'apps/daemonsets.yaml', 'apps/statefulsets.yaml', 'apps/replicasets.yaml', 'policy/poddisruptionbudgets.yaml',
            f'pods/{SECRET_NAME}/{SECRET_NAME}.yaml', f'{SECRET_NAME}.yaml'):
    os.makedirs(os.path.dirname(os.path.join(OUT_NS, rel)), exist_ok=True)
    shutil.copy(OUT_YAML, os.path.join(OUT_NS, rel))
write(os.path.join(OUT_NS, 'pods', SECRET_NAME, 'main', 'main', 'logs', 'current.log'), f'2026-11-11T10:00:00.000000000Z {SECRET} error\n')

# ---------------------------------------------------------------------------------------------------------------
# reportfs itself
# ---------------------------------------------------------------------------------------------------------------
from parsers import reportfs  # noqa: E402
from parsers import parallel  # noqa: E402

UNIT = os.path.join(REPORTS, 'unit-report')
write(os.path.join(UNIT, 'real', 'inner.txt'), 'inner text\n')
write(os.path.join(UNIT, 'plain.txt'), 'plain text\n')
link(OUT_TEXT, os.path.join(UNIT, 'file-out'))
link(OUT_DIR, os.path.join(UNIT, 'dir-out'))
link(os.path.join('real', 'inner.txt'), os.path.join(UNIT, 'file-in'))
link('real', os.path.join(UNIT, 'dir-in'))
link(os.path.join(UNIT, 'real', 'inner.txt'), os.path.join(UNIT, 'file-in-absolute'))
link('/nonexistent/exuser01/target', os.path.join(UNIT, 'dangling-out'))
link(os.path.join('real', 'missing'), os.path.join(UNIT, 'dangling-in'))
os.makedirs(os.path.join(REPORTS, 'unit-report-sibling'))
write(os.path.join(REPORTS, 'unit-report-sibling', 'sibling.txt'), 'the sibling report\n')
link(os.path.join('..', 'unit-report-sibling', 'sibling.txt'), os.path.join(UNIT, 'file-sibling'))


def refused(fn, *args, **kwargs):
    try:
        fn(*args, **kwargs)
    except reportfs.OutsideReport as e:
        return isinstance(e, OSError)
    except Exception:  # noqa: BLE001
        return False
    return False


def read(path):
    with reportfs.open(path, 'r', encoding='utf-8') as fh:
        return fh.read()


with reportfs.report(UNIT):
    check('reportfs: a link to a file outside is not opened (OutsideReport, an OSError)', refused(reportfs.open, os.path.join(UNIT, 'file-out')))
    check('reportfs: ... nor opened as gzip / xz / bz2', all(refused(f, os.path.join(UNIT, 'file-out'), 'rt') for f in (reportfs.gzip_open, reportfs.lzma_open, reportfs.bz2_open)))
    check('reportfs: ... and is not a file, does not exist', not reportfs.isfile(os.path.join(UNIT, 'file-out')) and not reportfs.exists(os.path.join(UNIT, 'file-out')))
    check('reportfs: ... and has no size and no times (the outside file\'s are not told)', all(refused(f, os.path.join(UNIT, 'file-out')) for f in (reportfs.stat, reportfs.getsize, reportfs.getmtime))
          and reportfs.getsize(os.path.join(UNIT, 'file-in')) == len('inner text\n') == reportfs.stat(os.path.join(UNIT, 'dir-in', 'inner.txt')).st_size)
    check('reportfs: a file reached through a directory link that leaves is not opened', refused(reportfs.open, os.path.join(UNIT, 'dir-out', 'messages')) and not reportfs.isfile(os.path.join(UNIT, 'dir-out', 'messages')))
    check('reportfs: a link to a sibling report is outside this report', refused(reportfs.open, os.path.join(UNIT, 'file-sibling')))
    check('reportfs: `inside/..` that the system would resolve through a link out is refused', refused(reportfs.open, os.path.join(UNIT, 'dir-out', f'{SECRET_NAME}-dir', '..', 'messages')))
    check('reportfs: a link to a directory outside is not a directory and is not listed', not reportfs.isdir(os.path.join(UNIT, 'dir-out')) and refused(reportfs.listdir, os.path.join(UNIT, 'dir-out')) and refused(reportfs.scandir, os.path.join(UNIT, 'dir-out')))
    names = sorted(reportfs.listdir(UNIT))
    check('reportfs: the listing of the report names its links (a name is the report\'s own), none of them a file or a directory when it leaves',
          names == sorted(os.listdir(UNIT)) and [n for n in names if reportfs.isfile(os.path.join(UNIT, n)) or reportfs.isdir(os.path.join(UNIT, n))]
          == ['dir-in', 'file-in', 'file-in-absolute', 'plain.txt', 'real'], str(names))
    with reportfs.scandir(UNIT) as it:
        scanned = sorted(e.name for e in it)
    check('reportfs: scandir gives the same entries', scanned == names, str(scanned))
    walked = [os.path.relpath(d, UNIT) for d, ds, fs in reportfs.walk(UNIT)]
    check('reportfs: walk enters no link', walked == ['.', 'real'], str(walked))
    for topdown in (True, False):
        followed = sorted(os.path.relpath(os.path.join(d, f), UNIT) for d, ds, fs in reportfs.walk(UNIT, topdown=topdown, followlinks=True) for f in fs)
        check(f'reportfs: walk(followlinks=True, topdown={topdown}) enters the directory link that stays inside, not the one that leaves',
              'dir-in/inner.txt' in followed and 'real/inner.txt' in followed and not [f for f in followed if f.startswith('dir-out/')], str(followed))
    check('reportfs: walk of a directory outside yields nothing', list(reportfs.walk(os.path.join(UNIT, 'dir-out'))) == [] and list(reportfs.walk(OUT_DIR)) == [])
    globbed = sorted(os.path.relpath(p, UNIT) for p in reportfs.glob(os.path.join(UNIT, '*', '*')))
    check('reportfs: glob drops the matches under a link out of the report', globbed == ['dir-in/inner.txt', 'real/inner.txt'], str(globbed))
    globbed = sorted(os.path.relpath(p, UNIT) for p in reportfs.glob(os.path.join(UNIT, 'file-*')))
    check('reportfs: ... and the matches that are such links', globbed == ['file-in', 'file-in-absolute'], str(globbed))
    check('reportfs: a link that stays inside reads (relative, absolute, through a directory link)',
          read(os.path.join(UNIT, 'file-in')) == read(os.path.join(UNIT, 'file-in-absolute')) == read(os.path.join(UNIT, 'dir-in', 'inner.txt')) == 'inner text\n')
    check('reportfs: ... is a file / a directory, and lists', reportfs.isfile(os.path.join(UNIT, 'file-in')) and reportfs.isdir(os.path.join(UNIT, 'dir-in')) and reportfs.listdir(os.path.join(UNIT, 'dir-in')) == ['inner.txt'])
    check('reportfs: a plain file reads', read(os.path.join(UNIT, 'plain.txt')) == 'plain text\n')
    check('reportfs: a path outside the report altogether is refused', refused(reportfs.open, OUT_TEXT) and refused(reportfs.open, '/etc/hosts'))
    seen = {}
    t = threading.Thread(target=lambda: seen.update(plain=reportfs.inside(os.path.join(UNIT, 'file-out'))))
    t.start(), t.join()
    t = threading.Thread(target=reportfs.bind(lambda: seen.update(bound=reportfs.inside(os.path.join(UNIT, 'file-out')), kept=reportfs.inside(os.path.join(UNIT, 'file-in')))))
    t.start(), t.join()
    check('reportfs: a thread started with bind() keeps the scope (a bare thread has none)', seen == {'plain': True, 'bound': False, 'kept': True}, str(seen))
    info = {}
    answers = parallel.run(reportfs.inside, [os.path.join(UNIT, n) for n in ('file-out', 'file-in', 'plain.txt', 'dir-out/messages', 'file-sibling', 'dir-in/inner.txt')], workers=2, info=info)
    check('reportfs: the worker processes of parsers/parallel.py run with the scope of the run that starts them',
          info.get('mode') == 'parallel' and answers == [False, True, True, False, False, True], f'{info} {answers}')
check('reportfs: the scope ends with its `with` block: nothing is checked without one', reportfs.current() is None and reportfs.inside(OUT_TEXT) and read(os.path.join(UNIT, 'file-out')).startswith(SECRET))
link('unit-report', os.path.join(REPORTS, 'unit-link'))
with reportfs.report(os.path.join(REPORTS, 'unit-link')):
    check('reportfs: a report directory that is itself a link is its target: its files read, its links out do not',
          read(os.path.join(REPORTS, 'unit-link', 'plain.txt')) == 'plain text\n' and read(os.path.join(REPORTS, 'unit-link', 'file-in')) == 'inner text\n'
          and refused(reportfs.open, os.path.join(REPORTS, 'unit-link', 'file-out')))
os.unlink(os.path.join(REPORTS, 'unit-link'))
reportfs.deny()
check('reportfs: deny() refuses every read and every listing', refused(reportfs.open, os.path.join(UNIT, 'plain.txt')) and refused(reportfs.listdir, UNIT) and not reportfs.isdir(UNIT) and refused(reportfs.getsize, os.path.join(UNIT, 'plain.txt'))
      and list(reportfs.walk(UNIT)) == [] and reportfs.glob(os.path.join(UNIT, '*')) == [])
reportfs.leave()

# ---------------------------------------------------------------------------------------------------------------
# the parsers call nothing of their own
# ---------------------------------------------------------------------------------------------------------------
RAW_NAMES = {'os.listdir', 'os.walk', 'os.scandir', 'os.open', 'os.fdopen', 'glob.glob', 'glob.iglob', 'gzip.open', 'lzma.open', 'bz2.open', 'io.open', 'codecs.open',
             'os.path.isfile', 'os.path.isdir', 'os.path.exists', 'os.stat', 'os.path.getsize', 'os.path.getmtime', 'os.path.getctime', 'os.access', 'tarfile.open', 'zipfile.ZipFile', 'pathlib.Path', 'shutil.copy', 'shutil.copyfile'}
# files that read no report: the worker pool and its setting file, the pool's self-test (its own temp directory),
# reportfs itself
NOT_REPORT_READERS = {'reportfs.py', 'parallel.py', 'selftest.py'}


def dotted(node):
    parts = []
    while isinstance(node, ast.Attribute):
        parts.append(node.attr)
        node = node.value
    return '.'.join([node.id] + parts[::-1]) if isinstance(node, ast.Name) else ''


raw = []
for dirpath, dirnames, filenames in os.walk(os.path.join(BACKEND, 'parsers')):
    dirnames[:] = [d for d in dirnames if d != '__pycache__']
    for fn in sorted(filenames):
        rel = os.path.relpath(os.path.join(dirpath, fn), os.path.join(BACKEND, 'parsers'))
        if not fn.endswith('.py') or rel in NOT_REPORT_READERS:
            continue
        with open(os.path.join(dirpath, fn), encoding='utf-8') as fh:
            tree = ast.parse(fh.read())
        for node in ast.walk(tree):
            name = 'open' if isinstance(node, ast.Name) and node.id == 'open' else dotted(node) if isinstance(node, ast.Attribute) else ''
            if name == 'open' or name in RAW_NAMES:
                raw.append(f'{rel}:{node.lineno}: {name}')
            if isinstance(node, (ast.Import, ast.ImportFrom)) and any(a.name.split('.')[0] in ('pathlib', 'tarfile', 'zipfile', 'mmap') for a in node.names):
                raw.append(f'{rel}:{node.lineno}: import')
check('no parser opens, lists, walks, globs or tests a path by itself (parsers/reportfs.py does)', not raw, '; '.join(raw[:12]) + (f' ... {len(raw)} in all' if len(raw) > 12 else ''))

# ---------------------------------------------------------------------------------------------------------------
# the app
# ---------------------------------------------------------------------------------------------------------------
import app as app_module  # noqa: E402  (registers the blueprints)
import log_viewer as lv  # noqa: E402

client = app_module.app.test_client()


def tabs_of(report_type):
    out = []
    for tab, info in lv.PARSERS[report_type].items():
        out.append((tab, None))
        out += [(tab, sub) for sub in (info.get('sub_tabs') or {})]
    return out


def leaks(text):
    return [s for s in (SECRET, SECRET_NAME) if s in text]


def sweep(report_type, directory):
    """Every tab of the report through /load_tab and /get_tab_data: ([tabs whose answer holds the secret], answers)."""
    leaking, bodies = [], {}
    for tab, sub in tabs_of(report_type):
        for route in ('/load_tab', '/get_tab_data'):
            lv.parsed_cache.clear()
            r = client.post(route, json={'report_type': report_type, 'tab': tab, 'sub_tab': sub, 'directory': directory})
            text = r.get_data(as_text=True)
            bodies[(route, tab, sub)] = (r.status_code, text)
            if leaks(text):
                leaking.append(f'{route} {tab}/{sub or "-"}')
    return leaking, bodies


# --- a sosreport whose captures and directories are links out of it ---------------------------------------------
SOS = os.path.join(REPORTS, 'sosreport-exhost01-2026-11-11-links')
SOS_FILE_LINKS = [
    'version.txt', 'hostname', 'uptime', 'date', 'installed-rpms', 'df', 'mount', 'free', 'lsof', 'ps', 'dmidecode', 'lspci', 'lsmod', 'ip_addr',
    'etc/hostname', 'etc/os-release', 'etc/redhat-release', 'etc/passwd', 'etc/group', 'etc/shadow', 'etc/fstab', 'etc/crontab', 'etc/sudoers',
    'etc/ssh/sshd_config', 'etc/selinux/config', 'etc/haproxy/haproxy.cfg', 'etc/nova/nova.conf', 'etc/kdump.conf', 'etc/sysctl.conf',
    'etc/sysconfig/network-scripts/ifcfg-eth0', 'etc/resolv.conf', 'etc/hosts', 'etc/login.defs', 'etc/audit/auditd.conf', 'etc/httpd/conf/httpd.conf',
    'etc/systemd/system/example.service', 'etc/cron.d/example', 'etc/chrony.conf', 'etc/security/limits.conf',
    'proc/meminfo', 'proc/cpuinfo', 'proc/cmdline', 'proc/mounts', 'proc/slabinfo', 'proc/sys/kernel/tainted', 'proc/interrupts', 'proc/net/dev',
    'var/log/messages', 'var/log/secure', 'var/log/dmesg', 'var/log/cron', 'var/log/audit/audit.log', 'var/log/haproxy.log', 'var/log/example.log',
    'var/log/dnf.log', 'var/log/sa/sar11', 'var/log/httpd/access_log', 'var/log/pacemaker/pacemaker.log',
    'sos_commands/host/hostnamectl_status', 'sos_commands/host/uptime', 'sos_commands/host/hostname', 'sos_commands/processor/lscpu',
    'sos_commands/memory/free_-m', 'sos_commands/memory/free', 'sos_commands/selinux/sestatus_-b', 'sos_commands/kernel/sysctl_-a',
    'sos_commands/kernel/dmesg', 'sos_commands/kernel/dmesg_-T', 'sos_commands/kernel/uname_-a', 'sos_commands/kernel/lsmod',
    'sos_commands/logs/journalctl_--no-pager', 'sos_commands/logs/journalctl_--no-pager_--boot', 'sos_commands/logs/journalctl_--disk-usage',
    'sos_commands/process/ps_auxwww', 'sos_commands/process/ps_auxwwwm', 'sos_commands/process/ps_auxfwww', 'sos_commands/process/lsof_M_-n_-l_-c',
    'sos_commands/systemd/systemctl_list-units', 'sos_commands/systemd/systemctl_list-unit-files', 'sos_commands/systemd/systemctl_status_--all',
    'sos_commands/systemd/systemd-analyze_blame', 'sos_commands/systemd/systemctl_list-timers_--all', 'sos_commands/systemd/systemctl_show_--all',
    'sos_commands/rpm/package-data', 'sos_commands/rpm/sh_-c_rpm_--nodigest_-qa_--qf_-59_NVRA_INSTALLTIME_date_awk_-F_printf_-59s_s_n_1_2_sort_-V',
    'sos_commands/dnf/dnf_history', 'sos_commands/yum/yum_history', 'sos_commands/dnf/dnf_--assumeno_history',
    'sos_commands/filesys/df_-al_-x_autofs', 'sos_commands/filesys/mount_-l', 'sos_commands/filesys/findmnt', 'sos_commands/block/lsblk',
    'sos_commands/lvm2/vgs_-v_-o_vg_mda_count_vg_mda_free_vg_mda_size_vg_mda_used_count_vg_tags_systemid_--config_global_metadata_read_only_1_use_lvmetad_0_use_lvmpolld_0_devices_preferred_names_.._dev_mapper_.._.._dev_md_.._.._dev_disk_by-id_.._._filter_a',
    'sos_commands/multipath/multipath_-ll', 'sos_commands/hardware/dmidecode', 'sos_commands/pci/lspci_-nnvv', 'sos_commands/date/date',
    'sos_commands/networking/ip_-d_address', 'sos_commands/networking/ip_-o_addr', 'sos_commands/networking/ip_route_show_table_all',
    'sos_commands/networking/ss_-peaonmi', 'sos_commands/networking/netstat_-W_-neopa', 'sos_commands/networking/ip_-s_-d_link',
    'sos_commands/firewalld/firewall-cmd_--list-all-zones', 'sos_commands/nftables/nft_list_ruleset', 'sos_commands/crontab/root_crontab',
    'sos_commands/subscription_manager/subscription-manager_identity', 'sos_commands/subscription_manager/subscription-manager_list_--consumed',
    'sos_commands/pacemaker/pcs_status', 'sos_commands/pacemaker/pcs_config', 'sos_commands/pacemaker/crm_mon_-1_-A_-n_-r_-t',
    'sos_commands/openvswitch/ovs-vsctl_-t_5_show', 'sos_commands/openvswitch/ovs-appctl_dpif-netdev.pmd-rxq-show',
    'sos_commands/openvswitch/ovs-appctl_dpif-netdev.pmd-perf-show', 'sos_commands/sar/sar11', 'sos_commands/scheduler/sched_debug',
    'sos_commands/auditd/ausearch_--input-logs_-m_avc_user_avc_fanotify_-ts_today', 'sos_commands/login/lastlog_-u_0-999', 'sos_commands/last/last',
    'sos_commands/ssh/sshd_-T', 'sos_commands/kdump/kdumpctl_showmem', 'sos_commands/cgroups/systemd-cgls', 'sos_commands/usb/lsusb',
    'sos_reports/sos.json', 'sos_reports/manifest.json', 'sos_logs/sos.log', 'sos_logs/ui.log',
    'sys/kernel/mm/hugepages/hugepages-2048kB/nr_hugepages', 'sys/devices/system/cpu/cpu0/cpuidle/state0/name', 'sys/fs/cgroup/cpu.stat',
    'sys/fs/cgroup/system.slice/cgroup.procs', 'sys/fs/cgroup/system.slice/memory.stat', 'sys/fs/cgroup/system.slice/cpu.stat',
    'sys/fs/cgroup/memory/memory.stat', 'sys/fs/cgroup/cpu/cpu.stat',
]
SOS_DIR_LINKS = ['var/log/containers', 'var/log/pods', 'var/log/journal', 'var/log/sssd', 'etc/pki', 'etc/NetworkManager/system-connections', 'etc/sysctl.d',
                 'etc/sudoers.d', 'etc/yum.repos.d', 'etc/systemd/system/multi-user.target.wants', 'etc/ssh/sshd_config.d', 'etc/modprobe.d',
                 'sos_commands/sos_extras', 'sos_commands/crio', 'sos_commands/podman', 'sos_commands/ceph', 'sos_commands/networkmanager',
                 'sys/fs/cgroup/user.slice', 'sys/class/net', 'sys/devices/system/node', 'var/spool/cron', 'var/lib/containers', 'root', 'home']
for rel in SOS_FILE_LINKS:
    link(OUT_TEXT, os.path.join(SOS, rel))
for rel in SOS_DIR_LINKS:
    link(OUT_DIR, os.path.join(SOS, rel))

leaking, bodies = sweep('sosreport', SOS)
check('sosreport: no tab shows a byte of a file its links point to outside the report, nor a name of an outside directory', not leaking, ', '.join(leaking))
errors = [f'{k[0]} {k[1]}/{k[2] or "-"}: {v[0]}' for k, v in bodies.items() if v[0] not in (200,)]
check('sosreport: every tab still answers (the refused files read as missing)', not errors, '; '.join(errors[:8]))


def post(route, payload):
    r = client.post(route, json=payload)
    return r.status_code, r.get_data(as_text=True)


OUT_LOG_PATHS = [os.path.join(SOS, 'var/log/messages'), os.path.join(SOS, 'var/log/secure'), os.path.join(SOS, 'sos_commands/logs/journalctl_--no-pager'),
                 os.path.join(SOS, 'var/log/containers', 'messages'), os.path.join(SOS, 'var/log/journal', f'{SECRET_NAME}.log')]
routes = {
    '/parse_log_viewer_stream': {'directory': SOS, 'log_paths': OUT_LOG_PATHS, 'start_date': '2026-11-01T00:00', 'end_date': '2026-11-30T00:00'},
    '/parse_log_viewer_stream (no paths)': {'directory': SOS, 'log_paths': [], 'start_date': '2026-11-01T00:00', 'end_date': '2026-11-30T00:00'},
    '/parse_log_viewer_range': {'directory': SOS, 'log_paths': OUT_LOG_PATHS, 'start_date': '2026-11-01T00:00', 'end_date': '2026-11-30T00:00'},
    '/get_log_date_range': {'directory': SOS, 'log_paths': OUT_LOG_PATHS},
    '/parse_haproxy_log': {'directory': SOS, 'log_file': os.path.join(SOS, 'var/log/haproxy.log')},
    '/sosreport_open_files': {'directory': SOS},
    '/log_histogram_stream': {'directory': SOS, 'report_type': 'sosreport', 'paths': OUT_LOG_PATHS},
    '/log_histogram_stream (no paths)': {'directory': SOS, 'report_type': 'sosreport'},
}
leaking = []
for label, payload in routes.items():
    status, text = post(label.split(' ')[0], payload)
    if leaks(text):
        leaking.append(f'{label} ({status})')
check('sosreport: the Log Viewer, Histogram, Open Files and HAProxy routes answer nothing of the outside', not leaking, ', '.join(leaking))

# --- a sosreport whose links stay inside -------------------------------------------------------------------------
GOOD = os.path.join(REPORTS, 'case-0001', 'sosreport-exhost02-2026-11-11-inside')     # the nested directory of an unpacked archive
write(os.path.join(GOOD, 'version.txt'), 'sosreport: 4.8.2\n')
write(os.path.join(GOOD, 'captures', 'host', 'hostnamectl_status'), '   Static hostname: exhost02.example.com\nOperating System: Example Linux 9.6\n')
write(os.path.join(GOOD, 'captures', 'host', 'uptime'), ' 10:00:00 up 23 days,  4:12,  2 users,  load average: 0.10, 0.20, 0.30\n')
link(os.path.join('..', 'captures', 'host'), os.path.join(GOOD, 'sos_commands', 'host'))                # a directory link that stays inside
link(os.path.join('sos_commands', 'host', 'uptime'), os.path.join(GOOD, 'uptime'))                     # sos's own root link, through it
write(os.path.join(GOOD, 'var', 'log', 'pods', 'example-ns_example-pod_0000', 'example-container', '0.log'), '2026-11-11T10:00:00.000000000+00:00 stdout F inside pod line zq7inside\n')
link(os.path.join('..', 'pods', 'example-ns_example-pod_0000', 'example-container', '0.log'), os.path.join(GOOD, 'var', 'log', 'containers', 'example-pod_example-ns_example-container-' + 'a' * 64 + '.log'))
write(os.path.join(GOOD, 'var', 'log', 'messages.real'), ''.join(f'Nov 11 10:00:{i:02d} exhost02 sshd[100]: inside message zq7inside {i}\n' for i in range(5)))
link('messages.real', os.path.join(GOOD, 'var', 'log', 'messages'))
write(os.path.join(GOOD, 'var', 'log', 'secure'), ''.join(f'Nov 11 10:00:{i:02d} exhost02 sshd[100]: session {i} opened for exuser01 from 192.0.2.10\n' for i in range(5)))

for directory, label in ((GOOD, 'the report itself'), (os.path.dirname(GOOD), 'the directory the archive unpacked into')):
    lv.parsed_cache.clear()
    status, text = post('/load_tab', {'report_type': 'sosreport', 'tab': 'system', 'directory': directory})
    check(f'sosreport, links inside ({label}): System reads the capture through the directory link and the root link',
          status == 200 and 'exhost02.example.com' in text and '23 days' in text, f'{status} {text[:200]}')
status, text = post('/get_log_date_range', {'directory': GOOD, 'log_paths': [os.path.join(GOOD, 'var', 'log', 'messages')]})
check('sosreport, links inside: the Log Viewer reads a log that is a link inside the report', status == 200 and '2026-11-11T10:00:00' in text and '2026-11-11T10:00:04' in text, f'{status} {text[:300]}')
status, text = post('/parse_log_viewer_range', {'directory': GOOD, 'log_paths': [os.path.join(GOOD, 'var', 'log', 'messages')], 'start_date': '2026-11-01T00:00', 'end_date': '2026-11-30T00:00'})
check('sosreport, links inside: ... and shows its lines', status == 200 and 'zq7inside' in text, f'{status} {text[:300]}')

# the streamed routes read after the view returned, the Histogram in a thread of its own: still inside the report
scopes = []
plain_open = reportfs.open
reportfs.open = lambda path, *a, **k: (scopes.append(reportfs.current()), plain_open(path, *a, **k))[1]
try:
    status, text = post('/parse_log_viewer_stream', {'directory': GOOD, 'log_paths': [os.path.join(GOOD, 'var', 'log', 'messages')], 'start_date': '2026-11-01T00:00', 'end_date': '2026-11-30T00:00'})
    check('sosreport, links inside: the streamed Log Viewer shows the lines, every read of it inside the report\'s scope',
          status == 200 and 'zq7inside' in text and scopes and set(scopes) == {os.path.realpath(GOOD)}, f'{status} {set(scopes)} {text[:200]}')
    del scopes[:]
    status, text = post('/log_histogram_stream', {'directory': GOOD, 'report_type': 'sosreport', 'paths': [os.path.join(GOOD, 'var', 'log', 'secure')]})
    check('sosreport, links inside: the Histogram reads a log in its thread, inside the report\'s scope',
          status == 200 and '"result"' in text and scopes and set(scopes) == {os.path.realpath(GOOD)}, f'{status} {set(scopes)} {text[:300]}')
finally:
    reportfs.open = plain_open

# --- a must-gather whose object files, directories and logs are links out of it ------------------------------------
MG = os.path.join(REPORTS, 'must-gather.local.links')
MGD = os.path.join(MG, 'quay-io-example-release-sha256-0000')
write(os.path.join(MGD, 'namespaces', 'demo-app', 'core', 'events.yaml'), 'apiVersion: v1\nkind: EventList\nitems: []\n')
MG_FILE_LINKS_YAML = [
    'cluster-scoped-resources/config.openshift.io/clusterversions/version.yaml', 'cluster-scoped-resources/config.openshift.io/clusteroperators.yaml',
    'cluster-scoped-resources/config.openshift.io/clusteroperators/example.yaml', 'cluster-scoped-resources/config.openshift.io/infrastructures.yaml',
    'cluster-scoped-resources/config.openshift.io/apiservers.yaml', 'cluster-scoped-resources/config.openshift.io/oauths.yaml',
    'cluster-scoped-resources/config.openshift.io/networks.yaml', 'cluster-scoped-resources/config.openshift.io/images.yaml',
    'cluster-scoped-resources/core/nodes/node-01.example.com.yaml', 'cluster-scoped-resources/core/persistentvolumes/pv-01.yaml',
    'cluster-scoped-resources/core/persistentvolumes.yaml', 'cluster-scoped-resources/storage.k8s.io/storageclasses/example.yaml',
    'cluster-scoped-resources/storage.k8s.io/storageclasses.yaml', 'cluster-scoped-resources/machineconfiguration.openshift.io/machineconfigpools/worker.yaml',
    'cluster-scoped-resources/certificates.k8s.io/certificatesigningrequests/csr-01.yaml', 'cluster-scoped-resources/security.openshift.io/securitycontextconstraints/example.yaml',
    'cluster-scoped-resources/security.openshift.io/securitycontextconstraints.yaml', 'cluster-scoped-resources/rbac.authorization.k8s.io/clusterrolebindings.yaml',
    'cluster-scoped-resources/rbac.authorization.k8s.io/clusterroles.yaml', 'cluster-scoped-resources/rbac.authorization.k8s.io/clusterrolebindings/example.yaml',
    'cluster-scoped-resources/nmstate.io/nodenetworkstates/node-01.example.com.yaml', 'cluster-scoped-resources/nmstate.io/nodenetworkconfigurationpolicies/example.yaml',
    'cluster-scoped-resources/admissionregistration.k8s.io/validatingwebhookconfigurations/example.yaml',
    'cluster-scoped-resources/operator.openshift.io/kubeapiservers/cluster.yaml', 'cluster-scoped-resources/operator.openshift.io/etcds/cluster.yaml',
    'namespaces/demo-app/core/pods.yaml', 'namespaces/demo-app/core/configmaps.yaml', 'namespaces/demo-app/core/secrets.yaml', 'namespaces/demo-app/core/services.yaml',
    'namespaces/demo-app/core/persistentvolumeclaims.yaml', 'namespaces/demo-app/core/serviceaccounts.yaml', 'namespaces/demo-app/core/endpoints.yaml',
    'namespaces/demo-app/apps/deployments.yaml', 'namespaces/demo-app/apps/daemonsets.yaml', 'namespaces/demo-app/apps/statefulsets.yaml',
    'namespaces/demo-app/apps/replicasets.yaml', 'namespaces/demo-app/batch/jobs.yaml', 'namespaces/demo-app/batch/cronjobs.yaml',
    'namespaces/demo-app/policy/poddisruptionbudgets.yaml', 'namespaces/demo-app/route.openshift.io/routes.yaml', 'namespaces/demo-app/networking.k8s.io/ingresses.yaml',
    'namespaces/demo-app/networking.k8s.io/networkpolicies.yaml', 'namespaces/demo-app/rbac.authorization.k8s.io/rolebindings.yaml',
    'namespaces/demo-app/operators.coreos.com/clusterserviceversions.yaml', 'namespaces/demo-app/operators.coreos.com/subscriptions.yaml',
    'namespaces/demo-app/operators.coreos.com/installplans.yaml', 'namespaces/demo-app/operators.coreos.com/catalogsources.yaml',
    'namespaces/demo-app/operators.coreos.com/operatorgroups.yaml', 'namespaces/demo-app/demo-app.yaml',
    'namespaces/demo-app/pods/example-pod/example-pod.yaml', 'namespaces/demo-app/core/configmaps/example.yaml', 'namespaces/demo-app/core/secrets/example.yaml',
    'namespaces/openshift-monitoring/core/pods.yaml', 'namespaces/openshift-machine-api/pods/metal3-0.yaml',
    'namespaces/openshift-etcd/pods/etcd-node-01/etcd-node-01.yaml', 'namespaces/openshift-kube-apiserver/core/configmaps.yaml',
    'namespaces/openshift-kube-apiserver/core/configmaps/config.yaml', 'namespaces/openshift-config/core/configmaps.yaml',
    'monitoring/prometheus/rules.json', 'monitoring/alertmanager/status.json',
]
MG_FILE_LINKS_TEXT = [
    'timestamp', 'version', 'namespaces/demo-app/pods/example-pod/main/main/logs/current.log', 'namespaces/demo-app/pods/example-pod/main/main/logs/previous.log',
    'namespaces/openshift-etcd/pods/etcd-node-01/etcd/etcd/logs/current.log', 'host_service_logs/masters/kubelet_service.log', 'host_service_logs/masters/crio_service.log',
    'nodes/node-01.example.com/node-01.example.com_logs_journal', 'network_logs/ovnkube.log', 'audit_logs/kube-apiserver/node-01.example.com-audit.log',
    'audit_logs/kube-apiserver.audit_logs_listing', 'audit_logs/oauth-apiserver/node-01.example.com-audit.log',
    'nodes/node-01.example.com/sysinfo.log', 'nodes/node-01.example.com/cpu_affinities.json', 'nodes/node-01.example.com/lscpu',
]
MG_DIR_LINKS = {'namespaces/outside-ns': OUT_NS, 'namespaces/demo-app/pods/outside-pod': os.path.join(OUT_NS, 'pods', SECRET_NAME),
                'host_service_logs/workers': OUT_DIR, 'nodes/node-02.example.com': OUT_DIR, 'audit_logs/openshift-apiserver': OUT_DIR,
                'cluster-scoped-resources/core/namespaces': OUT_NS, 'cluster-scoped-resources/apiextensions.k8s.io': OUT_NS, 'network_logs/more': OUT_DIR}
for rel in MG_FILE_LINKS_YAML:
    link(OUT_YAML, os.path.join(MGD, rel))
for rel in MG_FILE_LINKS_TEXT:
    link(OUT_TEXT, os.path.join(MGD, rel))
for rel, target in MG_DIR_LINKS.items():
    link(target, os.path.join(MGD, rel))

leaking, bodies = sweep('mustgather', MG)
check('must-gather: no tab shows a byte of a file its links point to outside the gather, nor a name of an outside directory', not leaking, ', '.join(leaking))
errors = [f'{k[0]} {k[1]}/{k[2] or "-"}: {v[0]}' for k, v in bodies.items() if v[0] not in (200,)]
check('must-gather: every tab still answers', not errors, '; '.join(errors[:8]))

MG_LOGS = [os.path.join(MGD, rel) for rel in MG_FILE_LINKS_TEXT[2:9]] + [os.path.join(MGD, 'host_service_logs/workers/current.log'), os.path.join(MGD, 'namespaces/outside-ns/pods', SECRET_NAME, 'main/main/logs/current.log')]
routes = {
    '/mustgather_log_search': {'directory': MG, 'paths': MG_LOGS, 'start': '2026-11-01T00:00', 'end': '2026-11-30T00:00'},
    '/mustgather_log_date_range': {'directory': MG, 'paths': MG_LOGS},
    '/log_histogram_stream': {'directory': MG, 'report_type': 'mustgather', 'paths': MG_LOGS},
    '/log_histogram_stream (no paths)': {'directory': MG, 'report_type': 'mustgather'},
    '/mustgather_configmap': {'directory': MG, 'namespace': SECRET, 'name': SECRET + '-item', 'reveal': True},
    '/mustgather_configmap (list)': {'directory': MG, 'namespace': 'demo-app', 'name': SECRET + '-item', 'reveal': True},
    '/mustgather_secret': {'directory': MG, 'namespace': 'demo-app', 'name': SECRET + '-item', 'reveal': True},
    '/audit_events_search': {'directory': MG, 'query': {}},
}
leaking = []
for label, payload in routes.items():
    status, text = post(label.split(' ')[0], payload)
    if leaks(text.replace(json.dumps(payload.get('namespace', '\0')), '').replace(json.dumps(payload.get('name', '\0')), '')):
        leaking.append(f'{label} ({status})')
check('must-gather: the Log Viewer, Histogram, Config Map, Secret and Audit search routes answer nothing of the outside', not leaking, ', '.join(leaking))

# --- a must-gather whose links stay inside ----------------------------------------------------------------------------
MGOOD = os.path.join(REPORTS, 'must-gather.local.inside')
MGOODD = os.path.join(MGOOD, 'quay-io-example-release-sha256-1111')
write(os.path.join(MGOODD, 'store', 'pods.yaml'), """apiVersion: v1
kind: PodList
items:
- apiVersion: v1
  kind: Pod
  metadata: {name: inside-pod-zq7, namespace: demo-app, creationTimestamp: "2026-11-11T10:00:00Z"}
  spec: {nodeName: node-01.example.com, containers: [{name: main, image: registry.example.com/demo:1}]}
  status: {phase: Running}
""")
write(os.path.join(MGOODD, 'store', 'demo-app', 'pods', 'inside-pod-zq7', 'inside-pod-zq7.yaml'), """apiVersion: v1
kind: Pod
metadata: {name: inside-pod-zq7, namespace: demo-app, creationTimestamp: "2026-11-11T10:00:00Z"}
spec: {nodeName: node-01.example.com, containers: [{name: main, image: registry.example.com/demo:1}]}
status: {phase: Running}
""")
write(os.path.join(MGOODD, 'store', 'demo-app', 'core', 'configmaps.yaml'), """apiVersion: v1
kind: ConfigMapList
items:
- apiVersion: v1
  kind: ConfigMap
  metadata: {name: inside-config-zq7, namespace: demo-app, creationTimestamp: "2026-11-11T10:00:00Z"}
  data: {greeting: hello}
""")
os.makedirs(os.path.join(MGOODD, 'cluster-scoped-resources'))
link(os.path.join('..', 'store', 'demo-app'), os.path.join(MGOODD, 'namespaces', 'demo-app'))            # a namespace directory that is a link inside
lv.parsed_cache.clear()
status, text = post('/load_tab', {'report_type': 'mustgather', 'tab': 'workloads', 'sub_tab': 'pod', 'directory': MGOOD})
check('must-gather, links inside: Pods reads the namespace through its directory link', status == 200 and 'inside-pod-zq7' in text, f'{status} {text[:300]}')
lv.parsed_cache.clear()
status, text = post('/load_tab', {'report_type': 'mustgather', 'tab': 'workloads', 'sub_tab': 'configmap', 'directory': MGOOD})
check('must-gather, links inside: Config Map reads its list through the same link', status == 200 and 'inside-config-zq7' in text, f'{status} {text[:300]}')

# --- the blueprint's scope ----------------------------------------------------------------------------------------------
with app_module.app.test_request_context('/load_tab', method='POST', json={}):
    app_module.app.preprocess_request()
    check('a Diagnostics request reads nothing before its directory is resolved', reportfs.current() is not None and not reportfs.inside(os.path.join(GOOD, 'version.txt')))
    resolved, refusal = lv._report_directory(GOOD)
    check('... and only inside the directory once it is', refusal is None and reportfs.current() == os.path.realpath(GOOD) and reportfs.inside(os.path.join(GOOD, 'version.txt'))
          and not reportfs.inside(os.path.join(SOS, 'version.txt')) and not reportfs.inside(OUT_TEXT))
reportfs.leave()

shutil.rmtree(TMP, ignore_errors=True)
failed = [name for name, ok in results if not ok]
print()
print(f"{len(results) - len(failed)} passed, {len(failed)} failed")
sys.exit(1 if failed else 0)
