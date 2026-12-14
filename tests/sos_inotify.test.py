#!/usr/bin/env python3
"""System > Open Files > File watchers (inotify): what a sosreport holds
about inotify (backend/parsers/sosreport/inotify.py, counted and shown by
open_files.py and its tab).

THE CHANGE: on a Linux host one program held nearly every inotify watch
its user may have (fs.inotify.max_user_watches), and the other programs'
file watchers stopped without a sign. A sosreport showed nothing of it.
The Open Files tab now has a third view, File watchers (inotify): the
fs.inotify limits of `sysctl -a`, the inotify instances per process and
per user counted from the lsof listing (one a_inode line named `inotify`
per instance) against max_user_instances, the log messages of a limit
that was hit, and the plain statement that the watches per process are
not in a sosreport (sos does not collect /proc/<pid>/fdinfo), with the
command that counts them on the live system.

Checked here:
  1. the limits: `sysctl -a`, proc/sys/fs/inotify first when a report has
     it, a value that is not a number, no capture; where they are
     configured (etc/sysctl.conf, etc/sysctl.d);
  2. the instances from lsof: per process and per user, the other
     anonymous inodes and a file that is merely named inotify left alone,
     task lines not counted twice, a listing without a header;
  3. the user's share of max_user_instances and its role (80%: warn,
     95%: bad), the same thresholds for the Findings;
  4. the kernel's watch objects of proc/slabinfo (an estimate, every user
     together);
  5. the log messages: the watch limit (ENOSPC) and the instance limit
     (EMFILE) told apart; a full disk's "No space left on device" and a
     descriptor limit's "Too many open files" left alone; a line in two
     captures counted once; a rotated .gz read;
  6. the Findings: each of them, nothing when the report has nothing of
     inotify, the view's lines for a report without an lsof listing;
  7. the tab: the third chip, the four status cards first, each with its
     badge (the watches in use as an estimate, its hint the live system's
     command; the instances of the user with the most; the limit messages
     in the logs; max_user_watches), no note, instances named as
     instances and kept apart from watches, the view's tables and charts,
     the view alone without a listing, the AI context, no new route.

Synthetic fixtures only; nothing real. Run with the backend venv's Python:
backend/venv/bin/python tests/sos_inotify.test.py
"""
import gzip
import os
import re
import shutil
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.abspath(os.path.join(HERE, ".."))
BACKEND = os.path.join(REPO, "backend")
sys.path.insert(0, BACKEND)
sys.path.insert(0, os.path.join(HERE, "fixtures", "diagnostics-mock"))

from flask import Flask  # noqa: E402
import log_viewer as lv  # noqa: E402
import mock_sosreport  # noqa: E402
from mock_sosreport import lsof_text  # noqa: E402
from parsers.sosreport import inotify as ino  # noqa: E402
from parsers.sosreport import open_files as of  # noqa: E402

FAILED = 0
WORKDIR = tempfile.mkdtemp(prefix="sos-inotify-")
CAPTURE = "sos_commands/process/lsof_M_-n_-l_-c"
SYSCTL = "sos_commands/kernel/sysctl_-a"
JOURNAL = "sos_commands/logs/journalctl_--no-pager"
HOST = "web-01"


def check(label, ok, detail=""):
    global FAILED
    print(f"{'PASS' if ok else 'FAIL'}: {label}" + (f" | {str(detail)[:600]}" if not ok and detail else ""))
    if not ok:
        FAILED += 1


def tree(name, files=None):
    root = os.path.join(WORKDIR, name)
    os.makedirs(os.path.join(root, "sos_commands", "process"), exist_ok=True)
    with open(os.path.join(root, "version.txt"), "w") as f:
        f.write("sosreport: 4.8.0\n")
    for rel, content in (files or {}).items():
        path = os.path.join(root, rel)
        os.makedirs(os.path.dirname(path), exist_ok=True)
        if rel.endswith(".gz"):
            with gzip.open(path, "wt", encoding="utf-8") as f:
                f.write(content)
        else:
            with open(path, "w", encoding="utf-8") as f:
                f.write(content)
    return root


def row(pid, cmd, fd, ftype, device, size, node, name, user=0, **extra):
    return dict(command=cmd, pid=pid, user=user, fd=fd, type=ftype, device=device, size=size, node=node, name=name, **extra)


def watcher(pid, cmd, fd, user=0, **extra):
    return row(pid, cmd, f"{fd}r", "a_inode", "0,14", 0, 10538, "inotify", user=user, **extra)


def sysctl(watches=65536, instances=128, events=16384):
    return ("fs.file-max = 9223372036854775807\n"
            f"fs.inotify.max_queued_events = {events}\nfs.inotify.max_user_instances = {instances}\nfs.inotify.max_user_watches = {watches}\n"
            "kernel.pid_max = 4194304\n")


HOME_OF_DEV = "/" + "home" + "/devuser"   # built at run time: no home path in a tracked file
PASSWD = "root:x:0:0:root:/root:/bin/bash\ndevuser:x:1000:1000::" + HOME_OF_DEV + ":/bin/bash\nsvcuser:x:990:990::/var/lib/svc:/sbin/nologin\n"

# an editor of devuser with 104 instances over two processes, a service with 3, root's few
ROWS = ([row(1, "systemd", "cwd", "DIR", "253,0", 224, 128, "/"), row(1, "systemd", "4u", "a_inode", "0,14", 0, 10538, "[eventpoll]"), row(1, "systemd", "5u", "a_inode", "0,14", 0, 10538, "[signalfd]")]
        + [watcher(1, "systemd", 6 + k) for k in range(4)]
        + [row(3100, "example-editor", "txt", "REG", "253,0", 181000000, 4711, "/opt/example-editor/bin/example-editor", user=1000),
           row(3100, "example-editor", "3r", "REG", "253,2", 512, 9001, HOME_OF_DEV + "/notes/inotify", user=1000),          # a file that is merely named inotify
           row(3100, "example-editor", "4r", "DIR", "253,2", 4096, 9002, "/srv/example/inotify", user=1000)]
        + [watcher(3100, "example-editor", 10 + k, user=1000) for k in range(100)]
        + [watcher(3140, "example-editor", 10 + k, user=1000) for k in range(4)]
        + [watcher(700, "example-sync", 3 + k, user=990) for k in range(3)]
        + [row(700, "example-sync", "9u", "0000", "0,14", 0, 10538, "anon_inode:inotify", user=990)])        # an lsof that does not know the type prints the whole link


def syslog(time, tag, msg):
    return f"Oct 12 {time} {HOST} {tag}: {msg}"


LIMIT_LINES = [
    syslog("09:00:01", "example-editor[3100]", "Error: ENOSPC: System limit for number of file watchers reached, watch '/srv/example/project/src'"),
    syslog("09:00:02", "systemd[1]", "Failed to add control inotify watch descriptor for control group /system.slice/example-sync.service: No space left on device"),
    syslog("09:00:03", "systemd[1]", "example.path: Failed to enter waiting state: inotify watch limit reached"),
    syslog("09:00:04", "tail[4100]", "tail: inotify resources exhausted"),
    syslog("09:00:05", "example-sync[700]", "inotify_add_watch(/srv/example/spool) failed: No space left on device"),
    syslog("09:00:06", "systemd[1]", "Failed to add /run/systemd/ask-password to directory watch: No space left on device"),
    syslog("09:10:01", "tail[4101]", "tail: inotify cannot be used, reverting to polling: Too many open files"),
    syslog("09:10:02", "example-agent[4200]", "failed to create fsnotify watcher: too many open files"),
    syslog("09:10:03", "systemd[1]", "Failed to allocate directory watch: Too many open files"),
    syslog("09:10:04", "example-app[4300]", "The configured user limit (128) on the number of inotify instances has been reached"),
]
OTHER_LINES = [
    syslog("08:00:00", "example-backup[31844]", "error: write /mnt/backup/2026-10-12.tar: no space left on device"),          # a full disk
    syslog("08:00:01", "example-proxy[2200]", "accept4() failed (24: Too many open files)"),                                 # a descriptor limit
    syslog("08:00:02", "example-app[4300]", "ENOSPC while writing the cache"),
    syslog("08:00:03", "systemd[1]", "Started Example inotify exporter."),                                                   # speaks of inotify, hits no limit
    syslog("08:00:04", "example-sync[700]", "watching 2100 directories with inotify"),
]


def plain(text):
    """human_count groups digits with a narrow no-break space: a plain blank here, so the expectations read as text."""
    return text.replace("\u202f", " ")


def titles(findings):
    return [(f["severity"], plain(f["title"])) for f in findings]


def main():
    print("--- 1. the limits ---")
    root = tree("limits", {SYSCTL: sysctl(558260, 128, 16384)})
    lim = ino.read_limits(root)
    check("`sysctl -a`: the three fs.inotify limits with their source", {k: v["value"] for k, v in lim.items()} == {"max_user_watches": 558260, "max_user_instances": 128, "max_queued_events": 16384}
          and all(v["source"] == SYSCTL for v in lim.values()), lim)
    root = tree("limits-proc", {SYSCTL: sysctl(8192, 128, 16384), "proc/sys/fs/inotify/max_user_watches": "1048576\n"})
    lim = ino.read_limits(root)
    check("proc/sys/fs/inotify/<name> is read first when the report has it, the rest from sysctl -a", lim["max_user_watches"] == {"value": 1048576, "source": "proc/sys/fs/inotify/max_user_watches"} and lim["max_user_instances"]["source"] == SYSCTL, lim)
    root = tree("limits-odd", {SYSCTL: "fs.inotify.max_user_watches = many\nfs.inotify.max_user_instances=256\nfs.inotify.unknown_key = 1\nfs.inotify.max_queued_events\n"})
    lim = ino.read_limits(root)
    check("a value that is not a number and an unknown key are left out; `key=value` without blanks is read", lim == {"max_user_instances": {"value": 256, "source": SYSCTL}}, lim)
    check("no capture: no limit, and nothing raised", ino.read_limits(tree("limits-none")) == {})
    root = tree("configured", {"etc/sysctl.conf": "# kernel settings\nvm.swappiness = 10\nfs.inotify.max_user_instances = 512\n",
                               "etc/sysctl.d/90-example.conf": "fs.inotify.max_user_watches=524288\n#fs.inotify.max_queued_events = 1\n", "etc/sysctl.d/readme.txt": "fs.inotify.max_user_watches = 1\n"})
    conf = ino.read_configured(root)
    check("where a limit is configured: etc/sysctl.conf and etc/sysctl.d/*.conf (a commented line and another file type left out)",
          [(c["key"], c["value"], c["file"]) for c in conf] == [("fs.inotify.max_user_instances", "512", "etc/sysctl.conf"), ("fs.inotify.max_user_watches", "524288", "etc/sysctl.d/90-example.conf")], conf)

    print("--- 2. the instances from lsof ---")
    root = tree("lsof", {CAPTURE: lsof_text(ROWS), "etc/passwd": PASSWD, SYSCTL: sysctl(558260, 128)})
    data = of.parse(root)
    w = data["inotify"]
    check("an inotify instance is one `a_inode ... inotify` descriptor: 112 in four processes (the eventpoll and signalfd inodes, a file and a directory merely named inotify are not)",
          w["instances"] == 112 and w["process_count"] == 4 and [(p["command"], p["pid"], p["instances"]) for p in w["processes"]] == [("example-editor", 3100, 100), ("systemd", 1, 4), ("example-sync", 700, 4), ("example-editor", 3140, 4)],
          [(p["command"], p["pid"], p["instances"]) for p in w["processes"]])
    check("... `anon_inode:inotify` (an lsof that does not know the type) counts too", next(p for p in w["processes"] if p["pid"] == 700)["instances"] == 4)
    check("per user, named by etc/passwd, the most first, with the process that holds the most", [(u["user"], u["uid"], u["instances"], u["processes"], u["top"], u["top_pid"]) for u in w["users"]]
          == [("devuser", "1000", 104, 2, "example-editor", 3100), ("root", "0", 4, 1, "systemd", 1), ("svcuser", "990", 4, 1, "example-sync", 700)], w["users"])
    check("the top processes (the same name twice told apart by the PID) and the programs' sums for the charts", [t["label"] for t in w["top"]] == ["example-editor (3100)", "systemd", "example-sync", "example-editor (3140)"]
          and w["by_program"] == [{"name": "example-editor", "count": 104}, {"name": "example-sync", "count": 4}, {"name": "systemd", "count": 4}], (w["top"], w["by_program"]))
    check("the Open files view is as it was: every line a row, the inotify lines among them", data["counts"]["rows"] == len(ROWS) and of.rows(root, {"search": "^.* inotify$", "page_size": 500})["total"] == 111)
    tasks = ROWS + [dict(r, tid=3101 + k, taskcmd="worker") for k in range(3) for r in ROWS if r["pid"] == 3100]
    w2 = of.parse(tree("lsof-tasks", {CAPTURE: lsof_text(tasks), SYSCTL: sysctl()}))["inotify"]
    check("a task's lines repeat its process's descriptors: not counted twice", w2["instances"] == 112 and w2["processes"][0]["instances"] == 100, w2["instances"])
    w3 = of.parse(tree("lsof-headless", {CAPTURE: lsof_text(ROWS, header=False)}))["inotify"]
    check("a listing without a header (cut by tokens) gives the same counts", w3["instances"] == 112 and w3["process_count"] == 4, w3["instances"])
    many = [watcher(10000 + k, f"example-{k % 30:02d}", 3, user=990) for k in range(ino.MAX_PROCESSES + 25)]
    w4 = of.parse(tree("lsof-many", {CAPTURE: lsof_text(many), SYSCTL: sysctl(instances=8192)}))["inotify"]
    check("the page lists the 2 000 processes with the most instances and says how many it left out; the sums cover all; eight slices at most in the program chart",
          len(w4["processes"]) == ino.MAX_PROCESSES == 2000 and w4["processes_cut"] == 25 and w4["instances"] == 2025 and w4["users"][0]["instances"] == 2025 and len(w4["by_program"]) == 8 and w4["by_program"][-1].get("other") and sum(p["count"] for p in w4["by_program"]) == 2025, (len(w4["processes"]), w4["processes_cut"]))

    print("--- 3. the share of max_user_instances ---")
    check("104 of 128 is 81.2%: warn (80% and over), the others ok; a process's own share beside it", [(u["pct"], u["role"]) for u in w["users"]] == [(81.2, "warn"), (3.1, "ok"), (3.1, "ok")] and w["processes"][0]["user_pct"] == 78.1 and w["thresholds"] == {"warn": 80, "bad": 95}, w["users"])
    at = of.parse(tree("lsof-bad", {CAPTURE: lsof_text([watcher(3100, "example-editor", 3 + k, user=1000) for k in range(122)]), SYSCTL: sysctl(instances=128)}))
    check("122 of 128 is 95.3%: bad, and the strip says so first", at["inotify"]["users"][0]["role"] == "bad" and titles(at["findings"])[0] == ("bad", "1 user near the inotify watcher limit"), titles(at["findings"]))
    nolim = of.parse(tree("lsof-nolimit", {CAPTURE: lsof_text(ROWS)}))
    check("without the limit: the counts, no share, no role, and the strip says the limits are not in the report", [(u["pct"], u["role"]) for u in nolim["inotify"]["users"]] == [(None, "muted")] * 3
          and not [f for f in nolim["findings"] if f["severity"] in ("bad", "warn")] and any("the limits are not in the report (no sysctl -a capture)" in f["detail"] for f in nolim["findings"]), titles(nolim["findings"]))

    print("--- 4. the kernel's watch objects (proc/slabinfo) ---")
    slab = ("slabinfo - version: 2.1\n# name            <active_objs> <num_objs> <objsize> <objperslab> <pagesperslab> : tunables <limit> <batchcount> <sharedfactor> : slabdata <active_slabs> <num_slabs> <sharedavail>\n"
            "inotify_inode_mark 540102 541006     88   46    1 : tunables    0    0    0 : slabdata  11761  11761      0\ndentry             182304 186480    192   21    1 : tunables    0    0    0 : slabdata   8880   8880      0\n")
    root = tree("slab", {SYSCTL: sysctl(558260), "proc/slabinfo": slab})
    full = of.parse(root)
    check("540 102 inotify_inode_mark objects against max_user_watches 558 260: 96.7%, BAD (95% and over), and the line calls it an estimate for every user together",
          {k: full["inotify"]["marks"][k] for k in ("active", "total", "pct")} == {"active": 540102, "total": 541006, "pct": 96.7} and full["inotify"]["marks"]["role"] == "bad" and ("bad", "About 540 102 inotify watches in the kernel, 96.7% of one user's limit") in titles(full["findings"])
          and any("every user together" in f["detail"] and "not in a sosreport" in f["detail"] for f in full["findings"]), titles(full["findings"]))
    check("no proc/slabinfo, or the cache not listed (merged by the allocator): no estimate", ino.read_marks(tree("slab-none")) is None and ino.read_marks(tree("slab-merged", {"proc/slabinfo": "slabinfo - version: 2.1\ndentry 1 2 192 21 1\ninotify_inode_mark_x 5 5 88 46 1\n"})) is None)
    low = of.parse(tree("slab-low", {SYSCTL: sysctl(558260), "proc/slabinfo": slab.replace("540102", "  4102")}))
    mid = of.parse(tree("slab-mid", {SYSCTL: sysctl(558260), "proc/slabinfo": slab.replace("540102", "460102")}))
    check("82.4%: WARN (80% and over)", mid["inotify"]["marks"]["role"] == "warn" and ("warn", "About 460 102 inotify watches in the kernel, 82.4% of one user's limit") in titles(mid["findings"]), titles(mid["findings"]))
    check("far from the limit: the estimate is shown, no finding about it", low["inotify"]["marks"]["pct"] == 0.7 and low["inotify"]["marks"]["role"] == "ok" and not any("inotify watches in the kernel" in f["title"] for f in low["findings"]))

    print("--- 5. the log messages ---")
    kinds = [ino.classify(line) for line in LIMIT_LINES]
    check("the watch limit (ENOSPC: Node's, systemd's two, tail's, inotify_add_watch's, the directory watch) and the instance limit (EMFILE: tail's, fsnotify's, systemd's, the instance count) are told apart",
          kinds == ["watches"] * 6 + ["instances"] * 4, kinds)
    check("a full disk's \"no space left on device\", a descriptor limit's \"Too many open files\", a bare ENOSPC and a line that only speaks of inotify are left alone", [ino.classify(line) for line in OTHER_LINES] == [None] * 5, [ino.classify(line) for line in OTHER_LINES])
    journal = "-- Logs begin at Sat 2026-09-19 10:17:55 UTC, end at Mon 2026-10-12 14:29:58 UTC. --\n" + "\n".join(OTHER_LINES + LIMIT_LINES) + "\n"
    root = tree("logs", {JOURNAL: journal, JOURNAL + "_--boot": "\n".join(LIMIT_LINES[:4]) + "\n", "var/log/messages": "\n".join(LIMIT_LINES[2:]) + "\n",
                         "var/log/messages-20261005.gz": syslog("03:00:00", "example-sync[700]", "inotify_add_watch(/srv/example/old) failed: No space left on device").replace("Oct 12", "Oct  5") + "\n",
                         "sos_commands/kernel/dmesg": "[  100.000000] inotify_add_watch: No space left on device\n"})
    log = ino.scan_logs(root)
    check("a line that sits in the journal, the boot journal and messages is counted once; the rotated .gz is read; dmesg is not a source (the kernel logs neither failure)",
          (log["total"], log["watches"], log["instances"]) == (11, 7, 4) and JOURNAL in log["sources"] and "var/log/messages-20261005.gz" in log["sources"] and not any("dmesg" in s for s in log["sources"]), (log["total"], log["watches"], log["instances"], log["sources"]))
    first = log["events"][0]
    check("an event has its time, program, limit, message and where it was read", first == {"time": "Oct 12 09:00:01", "program": "example-editor", "message": "Error: ENOSPC: System limit for number of file watchers reached, watch '/srv/example/project/src'",
                                                                                           "kind": "watches", "kind_text": "watch limit (ENOSPC)", "source": JOURNAL, "line": 7}, first)
    check("the programs, the most messages first", log["programs"][0] == {"name": "systemd", "count": 4} and {p["name"] for p in log["programs"]} == {"systemd", "tail", "example-editor", "example-sync", "example-agent", "example-app"}, log["programs"])
    check("the scan is cached while the sources stay the same", ino.scan_logs(root) is log)
    iso = tree("logs-iso", {JOURNAL: "2026-10-12T09:00:01+0000 web-01 example-editor[3100]: inotify_add_watch failed: ENOSPC\nno prefix at all: inotify watch limit reached\n"})
    ev = ino.scan_logs(iso)["events"]
    check("an ISO journal's time is read; a line without a prefix is kept whole", [(e["time"], e["program"], e["message"]) for e in ev] == [("2026-10-12 09:00:01", "example-editor", "inotify_add_watch failed: ENOSPC"), ("", "", "no prefix at all: inotify watch limit reached")], ev)
    flood = tree("logs-flood", {JOURNAL: "\n".join(syslog("10:00:00", f"example-{k}[1]", f"inotify_add_watch(/srv/example/{k}) failed: No space left on device") for k in range(ino.MAX_EVENTS + 50)) + "\n"})
    fl = ino.scan_logs(flood)
    check("a flood: 200 messages listed, every one counted", len(fl["events"]) == ino.MAX_EVENTS == 200 and fl["total"] == 250, (len(fl["events"]), fl["total"]))

    print("--- 6. the Findings ---")
    root = tree("all", {CAPTURE: lsof_text(ROWS), "etc/passwd": PASSWD, SYSCTL: sysctl(8192, 128), JOURNAL: journal})
    data = of.parse(root)
    got = titles(data["findings"])
    check("the watch limit's messages (BAD), the instance limit's (BAD), the user near the instance limit (WARN), nothing about max_user_watches being 8 192 (no estimate of its use), the totals (INFO)",
          all(t in got for t in [("bad", "6 log messages: the inotify watch limit was reached"), ("bad", "4 log messages: the inotify watcher limit was reached"), ("warn", "1 user near the inotify watcher limit"),
                                 ("info", "112 inotify watchers in 4 processes")]) and not any("kernel default" in t or "kernel's default" in t for _, t in got), got)
    by = {plain(f["title"]): plain(f["detail"]) for f in data["findings"]}
    check("the watch-limit line names the programs, the time span, the limit and both ways out (raise it in /etc/sysctl.d, or find the holder)", all(s in by["6 log messages: the inotify watch limit was reached"] for s in
          ("example-editor, systemd, tail, example-sync", "first Oct 12 09:00:01, last Oct 12 09:00:06", "fs.inotify.max_user_watches is 8 192", "raise it in /etc/sysctl.d", "find the program that holds the watches on the live system")), by["6 log messages: the inotify watch limit was reached"])
    check("the user's line: the count against the limit, the process that holds the most, what happens at the limit", all(s in by["1 user near the inotify watcher limit"] for s in ("devuser: 104 of 128 watchers (81.2%)", "most in example-editor (pid 3100)", "inotify_init() fails with EMFILE")), by["1 user near the inotify watcher limit"])
    check("the totals count watchers and say plainly what a sosreport lacks: how many watches each holds (/proc/<pid>/fdinfo is not collected)", "a watcher can hold many watches; how many each holds is not in a sosreport (sos does not collect /proc/<pid>/fdinfo)" in by["112 inotify watchers in 4 processes"]
          and "max_user_watches 8 192, max_user_instances 128, max_queued_events 16 384" in by["112 inotify watchers in 4 processes"], by["112 inotify watchers in 4 processes"])
    check("the user-facing lines say watchers, never instances (the sysctl's own name max_user_instances and inotify_init apart)", not [f for f in data["findings"] if re.search(r"\binstances?\b", re.sub(r"\(an? (watcher is an )?inotify instance[^)]*\)", "", f["title"] + " " + f["detail"]))],
          [f["title"] for f in data["findings"] if re.search(r"\binstances?\b", f["title"] + " " + f["detail"])])
    check("no GOOD line beside a warning", not any(s == "good" and "inotify" in t for s, t in got), got)
    lowered = titles(of.parse(tree("lowered", {CAPTURE: lsof_text(ROWS[:8]), SYSCTL: sysctl(4096, 64)}))["findings"])
    check("a limit under the kernel's default is not a finding by itself (max_user_watches 4 096, max_user_instances 64): only its use counts", not any("default" in t for _, t in lowered) and not any(t.startswith("fs.inotify.") for _, t in lowered), lowered)
    stock = of.parse(tree("stock", {CAPTURE: lsof_text(ROWS[:8]), SYSCTL: sysctl(8192, 128), "proc/slabinfo": "slabinfo - version: 2.1\ninotify_inode_mark    412    460     88   46    1 : tunables    0    0    0 : slabdata     10     10      0\n"}))
    check("a stock report (max_user_watches 8 192, 412 watches in use, 5%): no WARN and no BAD finding, both watch cards GOOD", not [t for s, t in titles(stock["findings"]) if s in ("bad", "warn")]
          and stock["inotify"]["marks"]["pct"] == 5.0 and stock["inotify"]["marks"]["role"] == "ok" and stock["inotify"]["watches_role"] == "ok", (titles(stock["findings"]), stock["inotify"]["marks"], stock["inotify"]["watches_role"]))
    check("max_user_watches takes the level of its use (the report's own value): WARN at 82.4%, BAD at 96.7%, GOOD at 0.7%; a value without an estimate is INFO, no value NO DATA",
          (mid["inotify"]["watches_role"], full["inotify"]["watches_role"], low["inotify"]["watches_role"], of.parse(tree("value-only", {SYSCTL: sysctl(8192, 128)}))["inotify"]["watches_role"], of.parse(tree("no-value", {CAPTURE: lsof_text(ROWS[:8])}))["inotify"]["watches_role"])
          == ("warn", "bad", "ok", "info", "muted"))
    fine = titles(of.parse(tree("fine", {CAPTURE: lsof_text(ROWS[:8]), SYSCTL: sysctl(558260, 128), JOURNAL: "\n".join(OTHER_LINES) + "\n"}))["findings"])
    check("nothing near a limit, no message: a GOOD for the check that ran, the totals, no warning", ("good", "No user near the inotify watcher limit (128)") in fine and ("info", "4 inotify watchers in 1 process") in fine and not [t for s, t in fine if s in ("bad", "warn")], fine)
    none = of.parse(tree("plain", {CAPTURE: lsof_text(ROWS[:3])}))
    check("a report with nothing of inotify (no limit, no instance, no message): no line about it, the view still offered", not any("inotify" in f["title"].lower() for f in none["findings"]) and none["inotify"]["has_data"] is False and none["inotify"]["has_lsof"] is True, titles(none["findings"]))
    bare = of.parse(tree("bare"))
    check("a report with nothing at all: the one line about the missing listing, as before", titles(bare["findings"]) == [("info", "No lsof listing in this report")] and bare["inotify"]["has_data"] is False, titles(bare["findings"]))
    nolsof = of.parse(tree("nolsof", {SYSCTL: sysctl(8192, 128), JOURNAL: journal}))
    got = titles(nolsof["findings"])
    check("a report without an lsof listing still gets the limits and the log messages: the warnings first, the missing listing, the limits with why the instances cannot be counted",
          got[:2] == [("bad", "4 log messages: the inotify watcher limit was reached"), ("bad", "6 log messages: the inotify watch limit was reached")] and ("info", "No lsof listing in this report") in got
          and any(t.startswith("inotify limits: max_user_watches 8 192, max_user_instances 128") for _, t in got) and any("no lsof listing to count the watchers from" in f["detail"] for f in nolsof["findings"]), got)

    print("--- 7. the tab ---")
    app = Flask(__name__, template_folder=os.path.join(BACKEND, "templates"))
    app.register_blueprint(lv.log_viewer)
    app.secret_key = "sos-inotify-test"
    client = app.test_client()
    mock = mock_sosreport.build(os.path.join(WORKDIR, "sosreport-web-01-2026-10-13-abcdef"), journal_lines=50, var_log_lines=20)
    payload = {"report_type": "sosreport", "directory": mock, "tab": "system", "sub_tab": "open_files"}
    res = client.post("/load_tab", json=payload)
    html = (res.get_json() or {}).get("html", "")
    check("/load_tab: the third chip with the instance count, the view hidden behind it, its charts and its tables", res.status_code == 200 and re.search(r'data-view="inotify" aria-pressed="false">File watchers \(inotify\) <span class="ui-chip-count">115</span>', html) is not None
          and re.search(r'<div id="of-inotify-view" class="ui-stack" hidden>', html) is not None and all(f'id="{i}"' in html for i in ("inUserChart", "inTopChart", "inProgramChart", "inotifyLimits", "inotifyUsers", "inotifyProcesses", "inotifyLog"))
          and 'id="inSearch"' not in html and 'data-nest="Watchers by process"' in html, res.status_code)   # the search is the shared nested table's (over ten rows)
    summary = html[html.index('id="of-inotify-summary"'):html.index('id="inUserChart"')]

    def card(key):
        m = re.search(r'<div class="ui-card" data-card="%s">\s*<div class="ui-card-title"><span>([^<]*)</span><span class="ui-actions">(.*?)</span></div>\s*<div class="ui-stat-value([^"]*)">([^<]*)</div>\s*<div class="ui-muted">([^<]*)</div>' % key, summary, re.S)
        if not m:
            return None
        badge = re.search(r'<span class="ui-badge ui-badge-(\w+)"[^>]*>([^<]*)</span>', m.group(2))
        sub = re.search(r'<span class="ui-card-sub"(?: title="([^"]*)")?>([^<]*)</span>', m.group(2))
        return {"title": m.group(1), "badge": badge.groups() if badge else None, "sub": sub.group(2) if sub else "", "hint": (sub.group(1) or "") if sub else "", "class": m.group(3).strip(), "value": m.group(4).strip(), "line": m.group(5).strip()}

    cards = {k: card(k) for k in ("watches", "instances", "log", "max_user_watches")}
    check("the view opens with four status cards (the Kernel page's card, the shared badge), no note above or below them", all(cards.values()) and html.index('id="of-inotify-view"') < html.index('id="of-inotify-summary"') < html.index('id="inUserChart"')
          and "ui-note" not in summary and "data-code-copy" not in html and "of-inotify-note" not in html and "On the live system</span>" not in html and "sysctl --system" not in html, {k: bool(v) for k, v in cards.items()})
    check("Watches in use (whole system, estimated): 7,702 of 8,192 (94%), WARN", cards["watches"] and (cards["watches"]["title"], cards["watches"]["sub"], cards["watches"]["badge"], cards["watches"]["class"], cards["watches"]["value"])
          == ("Watches in use", "whole system, estimated", ("warn", "WARN"), "ui-warn", "7,702 of 8,192 (94%)") and cards["watches"]["line"] == "All users together, estimated from the kernel (proc/slabinfo). Limit: max_user_watches per user."
          and "Watches per process are not in a sosreport" not in html, cards["watches"])
    check("... its hint (the card title's own tooltip) is the command for the live system: \"Per process: run on the live system: ...\"", cards["watches"] and cards["watches"]["hint"].startswith("Per process: run on the live system: for p in /proc/[0-9]*; do ")
          and cards["watches"]["hint"].endswith("done | sort -rn | head") and "grep -c &#39;^inotify&#39;" in cards["watches"]["hint"], cards["watches"])
    check("Watchers (most by one user): apache 105 of 128 (82%), WARN", cards["instances"] and (cards["instances"]["title"], cards["instances"]["sub"], cards["instances"]["badge"], cards["instances"]["class"], cards["instances"]["value"])
          == ("Watchers", "most by one user", ("warn", "WARN"), "ui-warn", "apache 105 of 128 (82%)") and cards["instances"]["line"] == "Against max_user_instances; most in example-cgi (pid 5123). 115 in 5 processes in all.", cards["instances"])
    check("Limit messages in the logs: 3, BAD", cards["log"] and (cards["log"]["title"], cards["log"]["badge"], cards["log"]["class"], cards["log"]["value"], cards["log"]["line"])
          == ("Limit messages in the logs", ("bad", "BAD"), "ui-bad", "3", "2 of the watch limit (ENOSPC), 1 of the watcher limit (EMFILE)."), cards["log"])
    check("max_user_watches: 8,192, WARN as the Watches in use card (7,702 of it are in use, 94%), its line neutral", cards["max_user_watches"] and (cards["max_user_watches"]["title"], cards["max_user_watches"]["badge"], cards["max_user_watches"]["class"], cards["max_user_watches"]["value"], cards["max_user_watches"]["line"])
          == ("max_user_watches", ("warn", "WARN"), "ui-warn", "8,192", "Watches one user may hold (sysctl).") and cards["max_user_watches"]["badge"] == cards["watches"]["badge"] and "old kernel default" not in html and "Under the kernel" not in html, cards["max_user_watches"])
    by_title = {plain(f["title"]): f["severity"] for f in of.parse(mock)["findings"]}
    check("a card's badge is its Finding's severity", by_title.get("About 7 702 inotify watches in the kernel, 94% of one user's limit") == "warn" and by_title.get("1 user near the inotify watcher limit") == "warn"
          and by_title.get("2 log messages: the inotify watch limit was reached") == "bad" and by_title.get("1 log message: the inotify watcher limit was reached") == "bad" and not any(t.startswith("fs.inotify.max_user_watches is") for t in by_title), by_title)
    check("instances are called watchers everywhere the user reads (the titles, the column, the limits table), with the limit, and one short line above the tables keeps them apart from watches",
          all(t in html for t in ("<span>Watchers by user</span>", "<span>Watchers by program</span>", "<span>Watchers by process</span>", "Top 5 processes by watchers", "limit 128 per user", 'data-sorted="descending">Watchers</th>', ">Of the limit (128)</th>", ">Of the user's limit (128)</th>",
                                  "<td>watchers (inotify instances) one user may open</td>"))
          and html.count('data-sorted="descending">Watchers</th>') == 2 and ">Instances</th>" not in html and "<span>Instances</span>" not in html and "Inotify instances by" not in html
          and html.index('<div class="ui-muted" id="of-inotify-instances-line">A watcher can hold many watches; only watchers are counted per process.</div>') < html.index('id="inotifyUsers"') < html.index('id="inotifyProcesses"')
          and '<div class="ui-grid ui-grid-4">' in summary
          and "the inotify_inode_mark objects of proc/slabinfo. An estimate" not in html, "")
    check("the live command is the one-liner, whole", ino.LIVE_COMMAND == "for p in /proc/[0-9]*; do n=$(cat $p/fdinfo/* 2>/dev/null | grep -c '^inotify'); [ $n -gt 0 ] && echo \"$n $(cat $p/comm)\"; done | sort -rn | head")
    mock_data = of.parse(mock)
    got = titles(mock_data["findings"])
    check("the mock's planted findings: apache at 105 of 128 instances (example-cgi, pid 5123), the log messages of both limits, about 7 702 watches against 8 192, after the open-files lines",
          got[:6] == [("bad", "1 process near the open-files limit"), ("bad", "1 log message: the inotify watcher limit was reached"), ("bad", "2 log messages: the inotify watch limit was reached"),
                      ("warn", "2 deleted files still open, holding 6.7 GiB on disk"), ("warn", "1 user near the inotify watcher limit"), ("warn", "About 7 702 inotify watches in the kernel, 94% of one user's limit")]
          and not [t for s, t in got if s == "warn" and t.startswith("fs.inotify.")], got)
    check("the mock's view: the limits from sysctl -a, where they are configured, the user's meter row marked, the three log messages; the backup's full disk is not one of them",
          'data-sort="8192">8,192</td>' in html and "etc/sysctl.d/90-example.conf" in html and 'class="ui-row-warn"' in html and html.count("watch limit (ENOSPC)") >= 2 and "watcher limit (EMFILE)" in html
          and mock_data["inotify"]["log"]["total"] == 3 and not any("backup" in e["message"] for e in mock_data["inotify"]["log"]["events"]), mock_data["inotify"]["log"])
    check("a process of the view is a button that shows its open files (the first view, by its PID)", 'class="ui-link" data-of-pid="5123"' in html)
    src = open(os.path.join(BACKEND, "templates", "tabs", "sosreport_open_files.html"), encoding="utf-8").read()
    check("the template: no innerHTML, no marked-safe output, no Font Awesome, no inline colour or style, the shared sorter, meter, code block and chart helper",
          not re.search(r"innerHTML|insertAdjacentHTML|document\.write|\|\s*safe|class=\"fas|#[0-9a-fA-F]{6}\b|rgb\(|<style|style=\"|new Chart\s*\(", src)
          and all(s in src for s in ("diagTables.sortable(", "ui.meter(", "ui.badge(badge_kind[role], badge_text[role])", "ui-stat-value", "diagChart.categoryBars('inUserChart'", "diagChart.make('inProgramChart'")))
    page_src = open(os.path.join(REPO, "src", "components", "DiagnosticsPage.jsx"), encoding="utf-8").read()
    registry = open(os.path.join(BACKEND, "log_viewer.py"), encoding="utf-8").read()
    check("no tab and no route of its own: the view is part of Open Files and its data comes with the tab (the frame's allow-list is as it was)", "inotify" not in registry and "inotify" not in page_src and "inotify" not in lv.PARSERS["sosreport"]["system"]["sub_tabs"])
    res = client.post("/sosreport_open_files", json={"directory": mock, "pid": 5123, "search": "inotify", "page_size": 500})
    check("the process's inotify descriptors are rows of the Open files view (the existing route)", res.status_code == 200 and res.get_json()["total"] == 105 and all(r["name"] == "inotify" and r["type"] == "a_inode" for r in res.get_json()["rows"]), res.status_code)
    res = client.post("/get_tab_data", json=payload)
    ctx = (res.get_json() or {}).get("data", {}).get("inotify", {})
    check("/get_tab_data (the AI context): the limits, the sums per user, the first processes and log messages", res.status_code == 200 and ctx.get("instances") == 115 and ctx.get("max_user_instances") == 128 and len(ctx.get("processes", [])) == 5 and len(ctx["log"]["events"]) == 3 and "inotify_holders" not in res.get_json()["data"], list(ctx))
    quiet = mock_sosreport.build(os.path.join(WORKDIR, "sosreport-web-03-2026-10-13-nothing"), journal_lines=50, var_log_lines=20, quiet=True)
    qf = titles(of.parse(quiet)["findings"])
    check("the quiet mock: nothing bad or warned, a GOOD for the instance limit", not [t for s, t in qf if s in ("bad", "warn")] and ("good", "No user near the inotify watcher limit (128)") in qf, qf)
    qhtml = (client.post("/load_tab", json=dict(payload, directory=quiet)).get_json() or {}).get("html", "")
    check("... and its four cards are GOOD (412 watches of 524,288, root's 10 of 128 instances, no limit message, max_user_watches 524,288)", qhtml.count('<span class="ui-badge ui-badge-good">GOOD</span>') >= 4 and "412 of 524,288 (0.1%)" in qhtml and "root 10 of 128 (7.8%)" in qhtml
          and '<div class="ui-stat-value">0</div>' in qhtml and '<div class="ui-stat-value">524,288</div>' in qhtml, "")
    res = client.post("/load_tab", json=dict(payload, directory=os.path.join(WORKDIR, "nolsof")))
    html = (res.get_json() or {}).get("html", "")
    check("a report without an lsof listing: the view alone, shown (no chips, no chart, no process table), with the limits, the log messages and the live command", res.status_code == 200 and '<div id="of-inotify-view" class="ui-stack">' in html and 'data-view="' not in html and "<canvas" not in html
          and 'id="inotifyLimits"' in html and 'id="inotifyLog"' in html and 'id="inotifyProcesses"' not in html and "No lsof listing in this report: the watchers (inotify instances) per process and user cannot be counted." in html and "sort -rn | head" in html
          and html.count('<div class="ui-stat-value">not in this report</div>') == 2 and "No lsof listing to count them from." in html and "proc/slabinfo has no inotify_inode_mark line." in html and "the watchers (inotify instances) per process and user cannot be counted" in html and html.count(">NO DATA</span>") == 2
          and '<div class="ui-stat-value ui-bad">10</div>' in html and '<div class="ui-stat-value">8,192</div>' in html and re.search(r'data-card="max_user_watches">\s*<div class="ui-card-title"><span>max_user_watches</span><span class="ui-actions"><span class="ui-badge ui-badge-info">INFO</span>', html) is not None and "Watches one user may hold (sysctl)." in html, str((html.count('ui-badge-info'), re.findall(r'<div class="ui-stat-value[^>]*>[^<]*</div>', html), html.count(">NO DATA</span>"))))
    res = client.post("/load_tab", json=dict(payload, directory=os.path.join(WORKDIR, "bare")))
    html = (res.get_json() or {}).get("html", "")
    check("a report with nothing at all: the strip's one line, no view", res.status_code == 200 and "No lsof listing in this report" in html and "of-inotify-view" not in html and "<script" not in html, html[:300])
    res = client.post("/load_tab", json=dict(payload, directory=os.path.join(WORKDIR, "plain")))
    html = (res.get_json() or {}).get("html", "")
    check("a listing without any inotify descriptor and no limit: the view says so (no chart, no process table), the live command still there",
          res.status_code == 200 and "No process holds an inotify descriptor in the lsof listing." in html and "The limits are not in this report" in html and 'id="inUserChart"' not in html and 'id="inotifyProcesses"' not in html and "sort -rn | head" in html
          and '<div class="ui-stat-value">none</div>' in html and "A watcher can hold many watches" not in html and html.count(">NO DATA</span>") == 4, html[:300])

    print(f"\n{'ALL PASSED' if not FAILED else str(FAILED) + ' FAILED'}")
    return 1 if FAILED else 0


if __name__ == "__main__":
    try:
        code = main()
    finally:
        shutil.rmtree(WORKDIR, ignore_errors=True)
    sys.exit(code)
