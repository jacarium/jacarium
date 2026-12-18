#!/usr/bin/env python3
"""System > Processes: the thread count of every process, so the table can
be sorted by Threads (backend/parsers/sosreport/processes.py and its tab,
backend/templates/tabs/sosreport_processes.html).

THE CHANGE: the Threads column of System > Processes could not be sorted,
and a listing without thread lines (ps auxwww, the SELinux-labelled
ps auxZww) had no Threads column at all. The column's header is now a sort
button like every other header of the table, and a listing without thread
lines takes each process's count from the thread-level ps capture the page
already reads for the thread ids (ps -eLf, ps -elfL, or sos 4's
ps axo pid,ppid,user,group,lwp,nlwp,start_time,comm,cgroup).

Checked here:
  1. ps auxwwwm: a process's thread_count is the number of its thread
     lines (2, 9, 10, 100: numbers, so 9 sorts below 10 and 10 below 100);
  2. ps auxZww beside a thread-level capture: the counts are the
     process's rows in that capture, the dataset says so (thread_counts),
     a process the capture does not hold has 0 (shown as '-', never a
     made-up 1), has_threads stays off (no thread lines to open);
  3. the same from ps -eLf / ps -elfL (a header) and from the sos 4
     ps axo capture (no header); ps auxwww likewise;
  4. no thread-level capture: no counts, no thread_counts (the column is
     not shown);
  5. the tab: the Threads header is a sort button on the table's own sort
     (lc-sort, sortBy), the sort compares numbers, a process without a
     count is last in both directions.

Synthetic fixtures only; nothing real. Run with the backend venv's Python:
backend/venv/bin/python tests/sos_processes_threads.test.py
"""
import os
import shutil
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(HERE)
sys.path.insert(0, os.path.join(REPO, "backend"))
from parsers.sosreport import processes  # noqa: E402

WORKDIR = tempfile.mkdtemp(prefix="sos-processes-threads-")
FAILED = 0


def check(name, ok, detail=""):
    global FAILED
    print(f"{'PASS' if ok else 'FAIL'}: {name}{' | ' + str(detail)[:800] if not ok and detail != '' else ''}")
    if not ok:
        FAILED += 1


def write(root, rel, body):
    p = os.path.join(root, rel)
    os.makedirs(os.path.dirname(p), exist_ok=True)
    with open(p, "w") as f:
        f.write(body)


def sosreport(name):
    root = os.path.join(WORKDIR, name)
    write(root, "sos_commands/date/date", "Tue Oct 13 12:00:00 UTC 2026\n")
    write(root, "version.txt", "sosreport: 4.7.0\n")
    return root


PS_HEAD = "USER         PID %CPU %MEM      VSZ    RSS TTY      STAT START   TIME COMMAND"
PSZ_HEAD = "LABEL                           " + PS_HEAD
LABEL = f"{'system_u:system_r:init_t:s0':<31} "
# pid, user, command, threads
PROCS = [(1, "root", "/usr/lib/systemd/systemd --switched-root", 1), (700, "root", "/usr/sbin/rsyslogd -n", 2), (810, "apache", "/usr/sbin/httpd -DFOREGROUND", 9),
         (920, "mysql", "/usr/libexec/mariadbd --basedir=/usr", 10), (1500, "app", "/usr/bin/java -jar /opt/app/example.jar", 100)]


def ps_line(user, pid, cmd, label=""):
    return f"{label}{user:<10} {pid:>5}  0.{pid % 9}  0.1   200000  20000 ?        Sl   Sep19    0:01 {cmd}"


def thread_line(user):
    # a `ps m` thread line: the user, '-' for the per-process columns
    return f"{user:<10}     -  0.0    -        -      - -        Sl   Sep19    0:00 -"


def counts(ds):
    return {p["PID"]: p["thread_count"] for p in ds["processes"]}


def main():
    want = {str(pid): n for pid, _u, _c, n in PROCS}

    # 1. ps auxwwwm: the thread lines
    root = sosreport("ps-m")
    lines = [PS_HEAD]
    for pid, user, cmd, n in PROCS:
        lines.append(ps_line(user, pid, cmd))
        lines += [thread_line(user)] * n
    write(root, "sos_commands/process/ps_auxwwwm", "\n".join(lines) + "\n")
    ds = processes.parse(root)["ps_auxwwwm"]
    check("ps auxwwwm: a process's thread_count is the number of its thread lines (1, 2, 9, 10, 100)", counts(ds) == want and ds["has_threads"], counts(ds))
    check("ps auxwwwm: the counts are numbers (9 < 10 < 100, which their text would not give)", all(isinstance(v, int) for v in counts(ds).values())
          and sorted(counts(ds).values()) == [1, 2, 9, 10, 100] and sorted(map(str, counts(ds).values())) != ["1", "2", "9", "10", "100"], counts(ds))
    check("ps auxwwwm: the counts are the listing's own (no thread_counts flag)", not ds.get("thread_counts"), ds.get("thread_counts"))

    # 2. + 3. a listing without thread lines beside a thread-level capture; pid 4242 is not in the capture
    zlines = [PSZ_HEAD] + [ps_line(user, pid, cmd, label=LABEL) for pid, user, cmd, _n in PROCS] + [ps_line("root", 4242, "/usr/bin/sleep 60", label=LABEL)]
    elf = ["UID          PID    PPID     LWP  C NLWP STIME TTY          TIME CMD"]
    axo = []
    for pid, user, cmd, n in PROCS:
        for k in range(n):
            elf.append(f"{user:<8} {pid:>7}       1 {pid + k:>7}  0 {n:>4} Sep19 ?        00:00:00 {cmd}")
            axo.append(f"{pid:>7}       1 {user:<8} {user:<8} {pid + k:>7} {n:>4} Sep19 {os.path.basename(cmd.split()[0]):<15} 0::/system.slice")
    for label, rel, body in (("ps -eLf", "sos_commands/process/ps_-eLf", elf), ("ps -elfL", "sos_commands/process/ps_-elfL", elf),
                             ("ps axo ... lwp,nlwp", "sos_commands/process/ps_axo_pid_ppid_user_group_lwp_nlwp_start_time_comm_cgroup", axo)):
        root = sosreport("ps-z-" + rel.rsplit("/", 1)[1][:12])
        write(root, "sos_commands/selinux/ps_auxZww", "\n".join(zlines) + "\n")
        write(root, rel, "\n".join(body) + "\n")
        ds = processes.parse(root)["ps_auxZww"]
        got = counts(ds)
        check(f"ps auxZww + {label}: every process's count is its rows in the capture (1, 2, 9, 10, 100)", {k: v for k, v in got.items() if k != "4242"} == want, got)
        check(f"ps auxZww + {label}: a process the capture does not hold has no count (0, shown as '-'), not a made-up 1", got.get("4242") == 0, got.get("4242"))
        check(f"ps auxZww + {label}: the dataset says its counts come from the capture (thread_counts), has_threads stays off, no thread rows", ds.get("thread_counts") is True and not ds["has_threads"]
              and ds["summary"]["has_threads"] is False and all(not p["threads"] for p in ds["processes"]), (ds.get("thread_counts"), ds["has_threads"]))

    # ps auxwww (the plain form, read as the first listing) beside the capture: the same
    root = sosreport("ps-plain")
    write(root, "sos_commands/process/ps_auxwww", "\n".join([PS_HEAD] + [ps_line(user, pid, cmd) for pid, user, cmd, _n in PROCS]) + "\n")
    write(root, "sos_commands/process/ps_-eLf", "\n".join(elf) + "\n")
    ds = processes.parse(root)["ps_auxwwwm"]
    check("ps auxwww + ps -eLf: the counts of the capture, has_threads off", counts(ds) == want and ds.get("thread_counts") is True and not ds["has_threads"], counts(ds))

    # 4. no thread-level capture
    root = sosreport("ps-z-alone")
    write(root, "sos_commands/selinux/ps_auxZww", "\n".join(zlines) + "\n")
    ds = processes.parse(root)["ps_auxZww"]
    check("ps auxZww alone: no counts and no thread_counts (the column is not shown)", not ds.get("thread_counts") and not ds["has_threads"] and set(counts(ds).values()) == {0}, counts(ds))

    # 5. the tab
    with open(os.path.join(REPO, "backend", "templates", "tabs", "sosreport_processes.html")) as f:
        tpl = f.read()
    check("the tab: the Threads header is a sort button on the table's own sort (lc-sort, sortBy(THREADS)), shown for either kind of count",
          "tb.className = 'lc-sort'; tb.textContent = 'Threads'" in tpl and "sortBy(THREADS)" in tpl and "d.has_threads || d.thread_counts" in tpl)
    check("the tab: the Threads sort compares numbers (Number(a.thread_count)), a process without a count last whatever the direction",
          "Number(a.thread_count) || 0" in tpl and "if (!an || !bn) return an || bn ? (an ? -1 : 1) : 0;" in tpl and "return (an - bn) * dir;" in tpl)
    check("the tab: no style, colour or markup of its own", "<style" not in tpl and 'style="' not in tpl and "innerHTML" not in tpl)

    print(f"\n{FAILED} check(s) failed" if FAILED else "\nAll checks passed")
    return 1 if FAILED else 0


if __name__ == "__main__":
    try:
        code = main()
    finally:
        shutil.rmtree(WORKDIR, ignore_errors=True)
    sys.exit(code)
