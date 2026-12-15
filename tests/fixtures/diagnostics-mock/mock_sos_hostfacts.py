"""The inputs of four pages of the SYNTHETIC sosreport: System > Package Changes, System > Subscription & Repos,
Kernel > Kdump and Disk > Multipath (the sos dnf, kdump, multipath, subscription_manager and insights plugins' files).

Everything is invented: example-* packages, an invented system identity, example.com / example.test hosts, made-up
WWIDs. Written after the other captures (mock_sosreport._build), because it extends installed-rpms and dmesg.

Planted (quiet: none of it):

    packages       example-worker upgraded 50 minutes before the report, a newer kernel installed and not booted, a
                   dnf transaction that ended with errors
    subscription   the status Invalid, the release pinned to 9.4, insights-client not registered, a disabled repo
    kdump          the service disabled and inactive, no crash kernel loaded, one dump of the crash before the last boot
    multipath      mpatha with two of its four paths failed, mpathb healthy, the kernel's failing-path messages

The crash's kernel log names pid 4311 (example-worker), a row of the mock's ps listings.

The file names are the ones a default `sos report` writes (checked against the sos plugins): the /var/crash listing
is `ls -alZR` (sos 4.8 and newer, sizes in bytes and the SELinux context), Insights is the copied .registered file
alone (no sos copies .unregistered; `insights-client --status` is sos 4.10.2 and newer and not planted)."""
import os

NEW_KERNEL = "5.14.0-427.40.1.el9_4"
CRASH_DIR = "var/crash/127.0.0.1-2026-09-19-10:14:31"
IDENTITY = "0e1f2a3b-4c5d-4e6f-8a9b-0c1d2e3f4a5b"
CRASH_LS = "sos_commands/kdump/ls_-alZR_.var.crash"


def _read(t, rel):
    try:
        with open(os.path.join(t.base, rel), encoding="utf-8") as fh:
            return fh.read()
    except OSError:
        return ""


HISTORY_COLUMN = 25      # what an 80-character row of `dnf history` leaves the command line
# transaction 59's command line: far longer than that
LONG_COMMAND = ("install example-worker example-backup --setopt=install_weak_deps=False --setopt=tsflags=nodocs --enablerepo=example-tools "
                "--disablerepo=example-debug --nogpgcheck")


def write_packages(t, quiet):
    """installed-rpms: every package installed in September, then what the planted transactions changed; dnf history and dnf.rpm.log."""
    changed = {} if quiet else {"example-worker": "Mon 12 Oct 2026 01:40:11 PM UTC", "openssl": "Sun 11 Oct 2026 07:15:04 AM UTC", "sysstat": "Fri 09 Oct 2026 08:40:10 AM UTC"}
    lines = []
    for line in _read(t, "installed-rpms").splitlines():
        nvra = line.split()[0]
        name = nvra.rsplit("-", 2)[0]
        lines.append(nvra.ljust(70) + changed[name] if name in changed else line.replace(" Oct 2026 ", " Sep 2026 "))
    if not quiet:
        lines += [f"{name}-{NEW_KERNEL}.x86_64".ljust(70) + "Sun 11 Oct 2026 07:15:03 AM UTC" for name in ("kernel", "kernel-core", "kernel-modules")]
    t.write("installed-rpms", "\n".join(lines) + "\n")
    # `dnf history` as sos collects it (no terminal): every line exactly 80 characters, the command line in the 25 the
    # other columns leave - what is longer is cut there, with no mark
    def row(tid, command, when, actions, altered, flags=""):
        line = f"{tid:>6} | {command[:HISTORY_COLUMN]:<{HISTORY_COLUMN}} | {when:<16} | {actions:<14} | {altered:>4} {flags:<2}"
        assert len(line) == 80, (len(line), line)
        return line + "\n"

    head = f"{'ID':<6} | {'Command line':<{HISTORY_COLUMN}} | {'Date and time':<16} | {'Action(s)':<14} | Altered\n" + "-" * 80 + "\n"
    assert all(len(line) == 80 for line in head.splitlines())
    # the provisioning of the first day, transactions 2 to 57 (more than one page of the table): 14 temporary
    # packages, each installed, reinstalled, downgraded and removed again - nothing of them is left in installed-rpms
    steps = (("install", "Install"), ("reinstall", "Reinstall"), ("downgrade", "Downgrade"), ("remove", "Removed"))
    commands = {59: LONG_COMMAND, 58: "upgrade", 1: "", 63: "upgrade example-worker", 62: "upgrade --security", 61: "install sysstat", 60: "install example-fastpath-kmod"}
    commands.update({i + 2: f"{steps[i % 4][0]} example-tmp-{i // 4 + 1:02d}" for i in range(56)})
    setup = "".join(row(i + 2, commands[i + 2], f"2026-09-19 {10 + i * 2 // 60:02d}:{i * 2 % 60:02d}", steps[i % 4][1], 1) for i in reversed(range(56)))
    old = row(59, commands[59], "2026-09-22 09:12", "Install", 2) + row(58, commands[58], "2026-09-20 06:30", "I, U", 41) + setup + row(1, commands[1], "2026-09-19 09:55", "Install", 412)
    new = (row(63, commands[63], "2026-10-12 13:40", "Upgrade", 1) + row(62, commands[62], "2026-10-11 07:15", "I, U", 4) + row(61, commands[61], "2026-10-09 08:40", "Install", 1)
           + row(60, commands[60], "2026-09-25 11:02", "Install", 1, "#<"))
    table = head + ("" if quiet else new) + old
    t.write("sos_commands/dnf/dnf_history", table)
    # `dnf history info <id>` of every transaction (sos -k dnf.history-info): the whole command line, where the list's
    # 25-character column cut the ones of transactions 59 and 60
    for line in table.splitlines():
        cells = [c.strip() for c in line.split("|")]
        if len(cells) == 5 and cells[0].isdigit():
            command = commands[int(cells[0])]
            t.write(f"sos_commands/dnf/dnf_history_info_{cells[0]}", f"Transaction ID : {cells[0]}\nBegin time     : {cells[2]}\nUser           : System <unset>\nReturn-Code    : Success\nReleasever     : 9\n"
                                                                    f"Command Line   : {command}\nComment        :\n")
    log = ["2026-09-22T09:12:40+0000 INFO --- logging initialized ---",
           "2026-09-22T09:12:41+0000 SUBDEBUG Installed: example-worker-3.2.0-2.example.x86_64",
           "2026-09-22T09:12:42+0000 SUBDEBUG Installed: example-backup-1.0.5-1.example.x86_64"]
    if not quiet:
        log += ["2026-10-09T08:40:10+0000 INFO --- logging initialized ---",
                "2026-10-09T08:40:10+0000 SUBDEBUG Installed: sysstat-12.5.4-7.el9.x86_64",
                "2026-10-11T07:15:02+0000 INFO --- logging initialized ---",
                f"2026-10-11T07:15:02+0000 SUBDEBUG Installed: kernel-modules-{NEW_KERNEL}.x86_64",
                f"2026-10-11T07:15:03+0000 SUBDEBUG Installed: kernel-core-{NEW_KERNEL}.x86_64",
                f"2026-10-11T07:15:03+0000 SUBDEBUG Installed: kernel-{NEW_KERNEL}.x86_64",
                "2026-10-11T07:15:04+0000 SUBDEBUG Upgrade: openssl-3.0.7-27.el9_4.x86_64",
                "2026-10-11T07:15:05+0000 SUBDEBUG Upgraded: openssl-3.0.7-25.el9_3.x86_64",
                "2026-10-12T13:40:11+0000 INFO --- logging initialized ---",
                "2026-10-12T13:40:11+0000 SUBDEBUG Upgrade: example-worker-3.2.1-4.example.x86_64",
                "2026-10-12T13:40:12+0000 SUBDEBUG Upgraded: example-worker-3.2.0-2.example.x86_64"]
    t.write("var/log/dnf.rpm.log", "\n".join(log) + "\n")


def write_subscription(t, quiet, fqdn):
    sm = "sos_commands/subscription_manager/"
    t.write(sm + "subscription-manager_identity", f"system identity: {IDENTITY}\nname: {fqdn}\norg name: Example Org\norg ID: 1234567\n")
    t.write(sm + "subscription-manager_status",
            "+-------------------------------------------+\n   System Status Details\n+-------------------------------------------+\n"
            + ("Overall Status: Current\n\nSystem Purpose Status: Not Specified\n" if quiet else
               "Overall Status: Invalid\n\nRed Hat Enterprise Linux for x86_64:\n- Not supported by a valid subscription.\n\nSystem Purpose Status: Not Specified\n"))
    t.write(sm + "subscription-manager_release_--show", "Release not set\n" if quiet else "Release: 9.4\n")
    cdn = "https://cdn.example.com/content/dist/rhel9/$releasever/x86_64"
    section = lambda rid, name, path, on: f"[{rid}]\nname = {name}\nbaseurl = {cdn}/{path}/os\nenabled = {1 if on else 0}\ngpgcheck = 1\ngpgkey = file:///etc/pki/rpm-gpg/RPM-GPG-KEY-redhat-release\n\n"   # noqa: E731
    t.write("etc/yum.repos.d/redhat.repo",
            "#\n# Certificate-Based Repositories\n# Managed by (rhsm) subscription-manager\n#\n\n"
            + section("rhel-9-for-x86_64-baseos-rpms", "Red Hat Enterprise Linux 9 for x86_64 - BaseOS (RPMs)", "baseos", True)
            + section("rhel-9-for-x86_64-appstream-rpms", "Red Hat Enterprise Linux 9 for x86_64 - AppStream (RPMs)", "appstream", True)
            + section("rhel-9-for-x86_64-supplementary-rpms", "Red Hat Enterprise Linux 9 for x86_64 - Supplementary (RPMs)", "supplementary", False)
            + section("rhel-9-for-x86_64-baseos-eus-rpms", "Red Hat Enterprise Linux 9 for x86_64 - BaseOS - Extended Update Support (RPMs)", "baseos-eus", False))
    t.write("etc/yum.repos.d/example-tools.repo", "[example-tools]\nname=Example Tools\nbaseurl=https://mirror.example.net/tools/el9/x86_64\nenabled=1\ngpgcheck=1\ngpgkey=https://mirror.example.net/tools/RPM-GPG-KEY-example\n")
    t.write("sos_commands/dnf/dnf_-C_repolist",
            "repo id                                     repo name\n"
            "example-tools                               Example Tools\n"
            "rhel-9-for-x86_64-appstream-rpms            Red Hat Enterprise Linux 9 for x86_64 - AppStream (RPMs)\n"
            "rhel-9-for-x86_64-baseos-rpms               Red Hat Enterprise Linux 9 for x86_64 - BaseOS (RPMs)\n")
    t.write("etc/insights-client/insights-client.conf", "[insights-client]\n#loglevel=DEBUG\n#auto_config=True\n")
    if quiet:      # an unregistered host has no .registered for sos to copy
        t.write("etc/insights-client/.registered", "2026-09-19T10:40:12.000000\n")


def write_kdump(t, quiet, kernel):
    t.write("sys/kernel/kexec_crash_loaded", "1\n" if quiet else "0\n")
    t.write("sys/kernel/kexec_crash_size", "268435456\n")
    t.write("proc/sys/kernel/panic", "0\n")
    t.write("proc/sys/kernel/panic_on_oops", "1\n")
    t.write("etc/kdump.conf", "# kdump.conf of the example host\npath /var/crash\ncore_collector makedumpfile -l --message-level 7 -d 31\nfailure_action reboot\n")
    crash_t, var_t = "system_u:object_r:kdump_crash_t:s0", "system_u:object_r:var_t:s0"
    listing = f"/var/crash:\ntotal 0\ndrwxr-xr-x.  {{n}} root root {crash_t} {{s}} Sep 19 10:14 .\ndrwxr-xr-x. 21 root root {var_t}         4096 Sep 19 09:50 ..\n"
    if quiet:
        t.write(CRASH_LS, listing.format(n=2, s=" 6"))
        return
    name = CRASH_DIR.split("/", 2)[2]
    t.write(CRASH_LS,
            listing.format(n=3, s="44") + f"drwxr-xr-x.  2 root root {crash_t} 67 Sep 19 10:15 {name}\n\n"
            f"/{CRASH_DIR}:\ntotal 1992396\ndrwxr-xr-x. 2 root root {crash_t}         67 Sep 19 10:15 .\ndrwxr-xr-x. 3 root root {crash_t}         44 Sep 19 10:14 ..\n"
            f"-rw-------. 1 root root {crash_t}      62464 Sep 19 10:14 kexec-dmesg.log\n-rw-------. 1 root root {crash_t} 2040109465 Sep 19 10:15 vmcore\n"
            f"-rw-------. 1 root root {crash_t}      94208 Sep 19 10:14 vmcore-dmesg.txt\n")
    t.write(CRASH_DIR + "/vmcore-dmesg.txt",
            "[1803412.118204] example_fastpath: loading out-of-tree module taints kernel.\n"
            "[1803477.902611] BUG: kernel NULL pointer dereference, address: 0000000000000018\n"
            "[1803477.902650] #PF: supervisor read access in kernel mode\n"
            "[1803477.902671] #PF: error_code(0x0000) - not-present page\n"
            "[1803477.902702] Oops: 0000 [#1] PREEMPT SMP NOPTI\n"
            f"[1803477.902731] CPU: 3 PID: 4311 Comm: example-worker Kdump: loaded Tainted: G           OE     -------  ---  {kernel} #1\n"
            "[1803477.902770] Hardware name: Example Systems ExampleServer X1, BIOS 2.1.7 01/01/2026\n"
            "[1803477.902801] RIP: 0010:example_fastpath_xmit+0x4c/0x1a0 [example_fastpath]\n"
            "[1803477.902840] Call Trace:\n"
            "[1803477.902851]  <TASK>\n"
            "[1803477.902862]  dev_hard_start_xmit+0xcb/0x1e0\n"
            "[1803477.902881]  __dev_queue_xmit+0x7b5/0xd30\n"
            "[1803477.902900]  ip_finish_output2+0x1a3/0x4a0\n"
            "[1803477.902921]  </TASK>\n"
            "[1803477.902940] Modules linked in: example_fastpath(OE) xfs virtio_net virtio_blk dm_mod\n"
            "[1803477.903011] Kernel panic - not syncing: Fatal exception in interrupt\n")


MULTIPATH_LL = """mpatha (360000000000000000e00000000010001) dm-6 EXAMPLE,VirtualLUN
size=200G features='1 queue_if_no_path' hwhandler='1 alua' wp=rw
|-+- policy='service-time 0' prio=50 status=active
| |- 1:0:0:1 sdb 8:16 active ready running
| `- 2:0:0:1 sdd 8:48 active ready running
`-+- policy='service-time 0' prio=10 status=enabled
  |- 1:0:1:1 sdf 8:80 failed faulty offline
  `- 2:0:1:1 sdh 8:112 failed faulty running
mpathb (360000000000000000e00000000010002) dm-7 EXAMPLE,VirtualLUN
size=50G features='1 queue_if_no_path' hwhandler='1 alua' wp=rw
|-+- policy='service-time 0' prio=50 status=active
| |- 1:0:0:2 sdc 8:32 active ready running
| `- 2:0:0:2 sde 8:64 active ready running
`-+- policy='service-time 0' prio=10 status=enabled
  |- 1:0:1:2 sdg 8:96 active ready running
  `- 2:0:1:2 sdi 8:128 active ready running
"""
MULTIPATH_KERNEL = ("sd 1:0:1:1: rejecting I/O to offline device", "device-mapper: multipath: 253:6: Failing path 8:80.", "device-mapper: multipath: 253:6: Failing path 8:112.")


def write_multipath(t, quiet):
    if quiet:
        t.write("sos_commands/multipath/multipath_-ll", "")      # no map: the host does not use multipath
        return
    t.write("sos_commands/multipath/multipath_-ll", MULTIPATH_LL)
    t.write("etc/multipath.conf", "defaults {\n\tuser_friendly_names yes\n\tfind_multipaths yes\n}\n\nblacklist {\n\tdevnode \"^vd[a-z]\"\n}\n")
    # the kernel's lines of the two paths, at the end of the ring buffer (seven minutes before the report)
    t.write("sos_commands/kernel/dmesg", _read(t, "sos_commands/kernel/dmesg") + "".join(f"[{2001900 + i * 0.4:12.6f}] {m}\n" for i, m in enumerate(MULTIPATH_KERNEL)))
    t.write("sos_commands/kernel/dmesg_-T", _read(t, "sos_commands/kernel/dmesg_-T") + "".join(m + "\n" for m in MULTIPATH_KERNEL))


def write(t, quiet, fqdn, kernel):
    write_packages(t, quiet)
    write_subscription(t, quiet, fqdn)
    write_kdump(t, quiet, kernel)
    write_multipath(t, quiet)
