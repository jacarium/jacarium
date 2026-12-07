#!/usr/bin/env python3
"""System > Open Files (backend/parsers/sosreport/open_files.py): the lsof
capture of a sosreport, its page of rows (POST /sosreport_open_files) and
its tab through the Flask test client.

THE CHANGE: a sosreport's lsof listing (who holds which file) had no
plugin. The parser reads it as a stream (a listing has hundreds of
thousands of lines), sums each process while reading, keeps the rows in a
private temporary SQLite database and serves the Open files view a page
at a time; the tab shows the sums, the charts' data and the Findings (the
deleted files still open with the disk space they hold, the processes
near their descriptor limit).

Checked here:
  1. the columns of every lsof version (COMMAND PID USER ...; with TID;
     with TID and TASKCMD; SIZE/OFF as SIZE or OFFSET) give the same rows;
  2. a line's fields: a name with blanks, `(deleted)`, sockets, pipes,
     an empty DEVICE or SIZE/OFF, NOFD, an escaped blank in a command;
  3. a listing without a header or with collapsed blanks (cut by tokens),
     a malformed line (counted, skipped), an empty and a missing capture;
  4. the capture's paths across sos versions, the root's link, a link
     that leaves the report (not followed);
  5. task lines left out; a process listed by its tasks alone kept once;
  6. the sums, the names from etc/passwd, the limits of proc/<pid>/limits,
     the Findings;
  7. the page of rows: paging, every sort on real values, the search
     (text, a regular expression, a broken one), the filters, hostile
     values;
  8. a large listing (300 000 lines): the time to read it, the time of a
     page, the size of the tab's data, the memory of the read;
  9. the registry, /load_tab, /get_tab_data and /sosreport_open_files.

Synthetic fixtures only (the diagnostics mock's lsof writer); nothing
real. Run with the backend venv's Python:
backend/venv/bin/python tests/sos_open_files.test.py
"""
import json
import os
import random
import re
import shutil
import sys
import tempfile
import time
import tracemalloc

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.abspath(os.path.join(HERE, ".."))
BACKEND = os.path.join(REPO, "backend")
sys.path.insert(0, BACKEND)
sys.path.insert(0, os.path.join(HERE, "fixtures", "diagnostics-mock"))

from flask import Flask  # noqa: E402
import log_viewer as lv  # noqa: E402
import mock_sosreport  # noqa: E402
from mock_sosreport import lsof_text  # noqa: E402
from parsers.findings import human_count  # noqa: E402
from parsers.sosreport import open_files as of  # noqa: E402

FAILED = 0
WORKDIR = tempfile.mkdtemp(prefix="sos-open-files-")
CAPTURE = "sos_commands/process/lsof_M_-n_-l_-c"


def check(label, ok, detail=""):
    global FAILED
    print(f"{'PASS' if ok else 'FAIL'}: {label}" + (f" | {str(detail)[:500]}" if not ok and detail else ""))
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
        with open(path, "w", encoding="utf-8") as f:
            f.write(content)
    return root


def row(pid, cmd, fd, ftype, device, size, node, name, user=0, **extra):
    return dict(command=cmd, pid=pid, user=user, fd=fd, type=ftype, device=device, size=size, node=node, name=name, **extra)


# one process's worth of every kind of line
SAMPLE = [
    row(1, "systemd", "cwd", "DIR", "253,0", 224, 128, "/"),
    row(1, "systemd", "txt", "REG", "253,0", 1620224, 4711, "/usr/lib/systemd/systemd"),
    row(1, "systemd", "mem", "REG", "253,0", 2714928, 4712, "/usr/lib64/libm.so.6"),
    row(1, "systemd", "0r", "CHR", "1,3", "0t0", 1028, "/dev/null"),
    row(1, "systemd", "4u", "a_inode", "0,14", 0, 10538, "[eventpoll]"),
    row(1, "systemd", "12u", "unix", "0xffff9a0000010c00", "0t0", 19438, "/run/systemd/private type=STREAM"),
    row(1, "systemd", "13u", "netlink", "", "0t0", 19440, "KOBJECT_UEVENT"),
    row(700, "example\\x20wk", "3u", "IPv4", 23456, "0t0", "TCP", "*:8080 (LISTEN)", user=990),
    row(700, "example\\x20wk", "4u", "IPv6", 23457, "0t0", "UDP", "[2001:db8::10]:323", user=990),
    row(700, "example\\x20wk", "5w", "REG", "253,3", 5368709120, 131, "/var/log/example/old log file.log (deleted)", user=990),
    row(700, "example\\x20wk", "6r", "FIFO", "0,13", "0t0", 88211, "pipe", user=990),
    row(700, "example\\x20wk", "7u", "REG", "0,1", 1048576, 77, "/memfd:example cache (deleted)", user=990),
    row(700, "example\\x20wk", "DEL", "REG", "0,5", "", 1234, "/dev/zero", user=990),
    row(700, "example\\x20wk", "1023uW", "REG", "253,4", 42, 90, "/srv/example/a  name with   blanks .dat", user=990),
    row(900, "sshd", "NOFD", "", "", "", "", "/proc/900/fd (opendir: Permission denied)"),
    row(900, "sshd", "txt", "unknown", "", "", "", "/proc/900/exe (readlink: Permission denied)"),
]
HOME_OF_SVC = "/" + "home" + "/svcuser"   # built at run time: no home path in a tracked file
PASSWD = "root:x:0:0:root:/root:/bin/bash\nsvcuser:x:990:990::" + HOME_OF_SVC + ":/sbin/nologin\n"


def fields(directory, **query):
    out = of.rows(directory, dict({"sort": "pid", "dir": "asc", "page_size": 1000}, **query))
    return [(r["command"], r["pid"], r["fd"], r["type"], r["device"], r["size"], r["size_off"], r["node"], r["name"], r["deleted"]) for r in out["rows"]]


def main():
    print("--- 1. the columns of every lsof version ---")
    variants = {
        "4.91+ (TID and TASKCMD)": dict(tid=True, taskcmd=True),
        "4.87 (TID)": dict(tid=True, taskcmd=False),
        "4.82 (neither)": dict(tid=False, taskcmd=False),
        "SIZE": dict(tid=True, taskcmd=True, size_header="SIZE"),
        "OFFSET": dict(tid=False, taskcmd=False, size_header="OFFSET"),
    }
    parsed = {}
    for label, opts in variants.items():
        root = tree("v-" + re.sub(r"\W+", "-", label), {CAPTURE: lsof_text(SAMPLE, **opts)})
        parsed[label] = (of.parse(root), fields(root))
    first = parsed["4.91+ (TID and TASKCMD)"][1]
    check("the header's columns are found whatever the version prints (parse_header)", of.parse_header("COMMAND PID USER FD TYPE DEVICE SIZE NODE NAME")["SIZE"] == (32, 36)
          and "TASKCMD" in of.parse_header(lsof_text(SAMPLE).splitlines()[0]) and of.parse_header("lsof: WARNING") is None and of.parse_header("COMMAND PID") is None)
    for label, (data, got) in parsed.items():
        check(f"{label}: all {len(SAMPLE)} lines are rows, none skipped, the same fields as every other layout", data["counts"]["rows"] == len(SAMPLE) and data["counts"]["skipped"] == 0 and got == first, [g for g, f in zip(got, first) if g != f][:2])

    print("--- 2. a line's fields ---")
    by = {(r[1], r[2]): r for r in first}
    check("a regular file: device, size in bytes, node, name", by[(1, "txt")] == ("systemd", 1, "txt", "REG", "253,0", 1620224, "1620224", "4711", "/usr/lib/systemd/systemd", 0), by[(1, "txt")])
    check("a character device has an offset, not a size", by[(1, "0r")][5] is None and by[(1, "0r")][6] == "0t0" and by[(1, "0r")][8] == "/dev/null")
    check("a unix socket: the address as its device, the name with its type", by[(1, "12u")][4] == "0xffff9a0000010c00" and by[(1, "12u")][8] == "/run/systemd/private type=STREAM" and by[(1, "12u")][7] == "19438")
    check("a netlink socket: the empty DEVICE column stays empty (the offset is not taken for it)", by[(1, "13u")][4] == "" and by[(1, "13u")][6] == "0t0" and by[(1, "13u")][7] == "19440" and by[(1, "13u")][8] == "KOBJECT_UEVENT", by[(1, "13u")])
    check("IPv4 and IPv6 sockets: the protocol as the node, the address with its state as the name",
          by[(700, "3u")][3:] == ("IPv4", "23456", None, "0t0", "TCP", "*:8080 (LISTEN)", 0) and by[(700, "4u")][3:] == ("IPv6", "23457", None, "0t0", "UDP", "[2001:db8::10]:323", 0), (by[(700, "3u")], by[(700, "4u")]))
    check("a pipe", by[(700, "6r")][3] == "FIFO" and by[(700, "6r")][8] == "pipe" and by[(700, "6r")][5] is None)
    check("a deleted file keeps its name with blanks and its size, flagged deleted", by[(700, "5w")][8] == "/var/log/example/old log file.log (deleted)" and by[(700, "5w")][5] == 5368709120 and by[(700, "5w")][9] == 1, by[(700, "5w")])
    check("a deleted mapping (DEL): no size, the node kept, flagged deleted", by[(700, "DEL")][5] is None and by[(700, "DEL")][6] == "" and by[(700, "DEL")][7] == "1234" and by[(700, "DEL")][9] == 1, by[(700, "DEL")])
    check("a name with runs of blanks is kept as written; the descriptor keeps its mode and lock", by[(700, "1023uW")][8] == "/srv/example/a  name with   blanks .dat", by[(700, "1023uW")])
    check("an escaped blank in a command is a blank again", by[(700, "3u")][0] == "example wk" and of.unescape("a\\x20b\\x07c\\td") == "a b\\x07c d")
    check("NOFD and an unreadable exe: rows without type, device, size or node", by[(900, "NOFD")][3:8] == ("", "", None, "", "") and by[(900, "NOFD")][8].startswith("/proc/900/fd (opendir")
          and by[(900, "txt")][3] == "unknown" and by[(900, "txt")][8].endswith("(readlink: Permission denied)"), (by[(900, "NOFD")], by[(900, "txt")]))

    print("--- 3. no header, collapsed blanks, malformed lines, nothing at all ---")
    text = lsof_text(SAMPLE)
    plain = [r for r in SAMPLE if r["fd"] not in ("13u", "DEL", "NOFD") and r["type"] != "unknown" and "  " not in r["name"]]
    for label, body in (("without a header", lsof_text(plain, header=False)), ("with collapsed blanks", "\n".join(" ".join(line.split()) for line in lsof_text(plain).splitlines()) + "\n")):
        root = tree("t-" + label.replace(" ", "-"), {CAPTURE: body})
        data, got = of.parse(root), fields(root)
        want = [f for f in first if (f[1], f[2]) in {(r["pid"], r["fd"]) for r in plain}]
        check(f"a listing {label} is cut by its tokens: {len(plain)} rows with the same fields", data["counts"]["rows"] == len(plain) and got == want, [(g, w) for g, w in zip(got, want) if g != w][:2] or data["counts"])
    check("by tokens: an empty DEVICE (netlink), a DEL line and NOFD are still rows",
          of.parse_line("worker 700 990 13u netlink 0t0 19440 ROUTE")[4:] == ("13u", "netlink", "", "0t0", "19440", "ROUTE")
          and of.parse_line("worker 700 990 DEL REG 0,5 1234 /dev/zero")[4:] == ("DEL", "REG", "0,5", "", "1234", "/dev/zero")
          and of.parse_line("sshd 900 0 NOFD /proc/900/fd (opendir: Permission denied)")[4:] == ("NOFD", "", "", "", "", "/proc/900/fd (opendir: Permission denied)"),
          (of.parse_line("worker 700 990 13u netlink 0t0 19440 ROUTE"), of.parse_line("worker 700 990 DEL REG 0,5 1234 /dev/zero")))
    check("by tokens: a task line with its TID and TASKCMD", of.parse_line("worker 700 705 io-thread 990 3u IPv4 23456 0t0 TCP *:8080 (LISTEN)")[:5] == ("worker", "700", "705", "990", "3u"))
    junk = "lsof: WARNING: can't stat() fuse.example file system /run/user/1000/doc\n      Output information may be incomplete.\n\nsystemd 1\nnot a row at all\n\x00\x01\x02\n"
    root = tree("malformed", {CAPTURE: text.replace("\n", "\n" + junk, 1) + "worker   999   x\n"})
    data = of.parse(root)
    check("malformed lines are skipped and counted; the rows around them are all there", data["counts"]["rows"] == len(SAMPLE) and data["counts"]["skipped"] == 6 and fields(root) == first, data["counts"])
    check("... and the strip says so", any("not lsof rows" in f["detail"] for f in data["findings"]), [f["title"] for f in data["findings"]])
    for label, files, title in (("an empty capture", {CAPTURE: ""}, "No open file in the lsof listing"), ("a header alone", {CAPTURE: text.splitlines()[0] + "\n"}, "No open file in the lsof listing"),
                                ("no capture", {}, "No lsof listing in this report")):
        root = tree("none-" + label.replace(" ", "-"), files)
        data = of.parse(root)
        check(f"{label}: one info finding ({title}), no rows, an empty page", [f["title"] for f in data["findings"]] == [title] and data["findings"][0]["severity"] == "info" and data["counts"].get("rows", 0) == 0
              and of.rows(root, {})["rows"] == [] and of.rows(root, {})["total"] == 0, data["findings"])
    check("no capture: the finding names the paths looked for", all(p in of.parse(tree("none-no-capture"))["findings"][0]["detail"] for p in of.CAPTURES))

    print("--- 4. the capture across sos versions ---")
    for rel in of.CAPTURES + ("sos_commands/process/lsof_M_-n_-l_-c_-p_1",):
        root = tree("path-" + re.sub(r"\W+", "-", rel), {rel: text})
        check(f"{rel} is read", of.parse(root)["source"] == rel and of.parse(root)["counts"]["rows"] == len(SAMPLE))
    root = tree("path-order", {of.CAPTURES[0]: "", of.CAPTURES[2]: text})
    check("an empty capture gives way to one with content", of.parse(root)["source"] == of.CAPTURES[2])
    root = tree("path-link", {"sos_commands/other/saved": text})
    os.symlink(os.path.join("sos_commands", "other", "saved"), os.path.join(root, "lsof"))
    check("the report root's lsof link is read when the plugin directory has no capture", of.parse(root)["source"] == "lsof" and of.parse(root)["counts"]["rows"] == len(SAMPLE))
    outside = os.path.join(WORKDIR, "outside.txt")
    with open(outside, "w") as f:
        f.write(text)
    root = tree("path-escape")
    os.symlink(outside, os.path.join(root, "lsof"))
    os.symlink(outside, os.path.join(root, "sos_commands", "process", "lsof_M_-n_-l_-c"))
    check("a link that leaves the report is not followed", of.parse(root)["source"] == "" and of.rows(root, {})["total"] == 0, of.parse(root)["source"])
    nested = os.path.join(WORKDIR, "nested")
    os.makedirs(nested)
    shutil.copytree(tree("v-4-87-TID-"), os.path.join(nested, "sosreport-example"))
    check("the directory an unpacked tarball leaves around the report is seen through", of.parse(nested)["counts"]["rows"] == len(SAMPLE))

    print("--- 5. tasks ---")
    tasks = [dict(r, tid=700 + k, taskcmd=f"io-{k}") for k in (1, 2, 3) for r in SAMPLE if r["pid"] == 700]
    only_tasks = [row(800, "threaded", fd, "REG", "253,0", 10, 5, "/srv/example/t.dat", tid=tid, taskcmd="t") for tid in (801, 802) for fd in ("0r", "1w")]
    for label, opts in (("TID and TASKCMD", dict(tid=True, taskcmd=True)), ("TID", dict(tid=True, taskcmd=False))):
        root = tree("tasks-" + label.replace(" ", "-"), {CAPTURE: lsof_text(SAMPLE + tasks + only_tasks, **opts)})
        data = of.parse(root)
        p700 = next(p for p in data["processes"] if p["pid"] == 700)
        p800 = next(p for p in data["processes"] if p["pid"] == 800)
        check(f"{label}: a task's lines are counted and left out; the process keeps its own {sum(1 for r in SAMPLE if r['pid'] == 700)} files and its 3 tasks",
              data["counts"]["task_lines"] == len(tasks) + 2 and p700["total"] == 7 and p700["tasks"] == 3 and data["counts"]["rows"] == len(SAMPLE) + 2, (data["counts"], p700))
        check(f"{label}: a process listed by its tasks alone is kept once (its first task's files)", p800["total"] == 2 and p800["tasks"] == 2 and of.rows(root, {"pid": 800})["total"] == 2, p800)
        check(f"{label}: the strip says what was left out", any("of tasks" in f["detail"] for f in data["findings"]))

    print("--- 6. the sums, the names, the limits, the Findings ---")
    limits = "Limit                     Soft Limit           Hard Limit           Units     \nMax open files            8                    4096                 files     \n"
    root = tree("sums", {CAPTURE: text, "etc/passwd": PASSWD, "proc/700/limits": limits, "proc/1/limits": limits.replace("8    ", "65536"), "proc/900/limits": limits.replace("8        ", "unlimited"),
                         "proc/sys/fs/file-nr": "2144\t0\t400000\n"})
    data = of.parse(root)
    procs = {p["pid"]: p for p in data["processes"]}
    check("the processes, most open files first, with every class of the breakdown", [p["pid"] for p in data["processes"]] == [1, 700, 900]
          and {k: procs[700][k] for k in of.CLASSES} == {"reg": 4, "dir": 0, "ipv4": 1, "ipv6": 1, "unix": 0, "fifo": 1, "other": 0}
          and {k: procs[1][k] for k in of.CLASSES} == {"reg": 2, "dir": 1, "ipv4": 0, "ipv6": 0, "unix": 1, "fifo": 0, "other": 3}, procs)
    check("open files against descriptors: cwd, txt, mem, DEL and NOFD are not descriptors", (procs[1]["total"], procs[1]["fds"], procs[700]["total"], procs[700]["fds"], procs[900]["fds"]) == (7, 4, 7, 6, 0), procs)
    check("the user's name from etc/passwd, the id kept", procs[700]["user"] == "svcuser" and procs[700]["uid"] == "990" and procs[1]["user"] == "root" and data["by_user"] == [{"name": "root", "count": 9}, {"name": "svcuser", "count": 7}], data["by_user"])
    check("without etc/passwd the id stands for the user", parsed["4.82 (neither)"][0]["by_user"] == [{"name": "0", "count": 9}, {"name": "990", "count": 7}])
    check("the chart's types add up to the rows, the deleted files counted apart", sum(t["count"] for t in data["by_type"]) == data["counts"]["rows"] == 16 and {t["key"]: t["count"] for t in data["by_type"]}["deleted"] == 3
          and all(t["role"] and t["label"] for t in data["by_type"]) and len({t["role"] for t in data["by_type"]}) == len(data["by_type"]), data["by_type"])
    check("the top processes carry a label, a key and the counts", data["top"][0] == {"name": "systemd", "pid": 1, "user": "root", "count": 7, "fds": 4, "deleted": 0, "label": "systemd"}, data["top"][:1])
    dels = data["deleted_files"]
    check("the deleted files, largest first, each with its holder; the memory-backed one told apart", [(d["name"], d["size"], d["pid"], d["virtual"]) for d in dels] == [("/var/log/example/old log file.log (deleted)", 5368709120, 700, False), ("/memfd:example cache (deleted)", 1048576, 700, True)]
          and data["counts"]["deleted_bytes"] == 5368709120 and data["counts"]["deleted_virtual_bytes"] == 1048576, dels)
    check("the limits: the soft limit and the share of it in use; unlimited is no limit", (procs[700]["limit"], procs[700]["limit_pct"], procs[1]["limit"], procs[1]["limit_pct"], procs[900]["limit"]) == (8, 75.0, 65536, 0.0, None) and data["counts"]["limits"] == 2, procs)
    titles = {f["title"]: f for f in data["findings"]}
    check("Findings: the deleted file holding 5.0 GiB (warn, linked to Disk Usage), the memory-backed one (info), the totals with the kernel's handles",
          titles.get("1 deleted file still open, holding 5.0 GiB on disk", {}).get("severity") == "warn" and titles["1 deleted file still open, holding 5.0 GiB on disk"]["link"] == {"tab": "disk", "sub_tab": "disk_usage", "query": ""}
          and "old log file.log (5.0 GiB, example wk pid 700)" in titles["1 deleted file still open, holding 5.0 GiB on disk"]["detail"]
          and "1 deleted file still open in memory-backed filesystems (1.0 MiB)" in titles and f"{human_count(2144)} file handles allocated of {human_count(400000)}" in titles["16 open files in 3 processes"]["detail"]
          and "No process near its open-files limit among the 2 with a captured limit" in titles, list(titles))
    many = SAMPLE + [row(700, "example\\x20wk", f"{n}r", "REG", "253,4", 1, 500 + n, f"/srv/example/q{n}", user=990) for n in (20, 21)]
    root = tree("near", {CAPTURE: lsof_text(many), "proc/700/limits": limits})
    near = of.parse(root)["findings"][0]
    check("Findings: a process at its descriptor limit comes first (bad)", near["severity"] == "bad" and near["title"] == "1 process near the open-files limit" and "8 of 8 descriptors, 100%" in near["detail"], near)
    small = tree("small-deleted", {CAPTURE: lsof_text([row(5, "w", "3w", "REG", "253,0", 4096, 9, "/tmp/example (deleted)")])})
    check("Findings: a small deleted file is a fact (info), never a GOOD without limits", [f["severity"] for f in of.parse(small)["findings"]] == ["info", "info"], of.parse(small)["findings"])
    check("the AI context has the sums and the findings, never the page of rows", "first_page" not in of.ai_context(data) and "findings" in of.ai_context(data) and of.ai_context(data)["counts"]["rows"] == 16)

    print("--- 7. the page of rows ---")
    root = tree("sums")
    page = of.rows(root, {})
    check("the default page: the largest files first, sizes as numbers, the rows without a size last", page["sort"] == "size" and page["dir"] == "desc" and [r["size"] for r in page["rows"]][:4] == [5368709120, 2714928, 1620224, 1048576]
          and [r["size"] for r in page["rows"]][-1] is None and page["total"] == page["all"] == 16, [r["size"] for r in page["rows"]])
    check("... and the tab carries exactly that page", data["first_page"] == page)
    asc = [r["size"] for r in of.rows(root, {"sort": "size", "dir": "asc"})["rows"]]
    check("size ascending: 0 before 42 before 224, the rows without a size still last", asc[:3] == [0, 42, 224] and asc[-1] is None and None not in asc[:asc.index(None)], asc)
    fds = [r["fd"] for r in of.rows(root, {"sort": "fd", "dir": "asc", "pid": 700})["rows"]]
    check("FD sorts by the descriptor's number (3, 4, ... 1023), the named ones after", fds == ["3u", "4u", "5w", "6r", "7u", "1023uW", "DEL"], fds)
    fds = [r["fd"] for r in of.rows(root, {"sort": "fd", "dir": "desc", "pid": 700})["rows"]]
    check("... and the other way round", fds == ["DEL", "1023uW", "7u", "6r", "5w", "4u", "3u"], fds)
    check("PID sorts as a number (1, 700, 900), command and user and type and name as text",
          [r["pid"] for r in of.rows(root, {"sort": "pid", "dir": "desc"})["rows"]][0] == 900
          and [r["command"] for r in of.rows(root, {"sort": "command", "dir": "asc"})["rows"]][0] == "example wk"
          and [r["user"] for r in of.rows(root, {"sort": "user", "dir": "desc"})["rows"]][0] == "svcuser"
          and [r["type"] for r in of.rows(root, {"sort": "type", "dir": "desc"})["rows"]][0] == "unknown"
          and [r["name"] for r in of.rows(root, {"sort": "name", "dir": "asc"})["rows"]][0] == "*:8080 (LISTEN)")
    p1, p2, p9 = (of.rows(root, {"sort": "name", "dir": "asc", "page_size": 5, "page": n}) for n in (1, 2, 99))
    check("paging: five rows a page, the second page follows the first, a page past the end is the last one", len(p1["rows"]) == 5 and len(p2["rows"]) == 5 and p1["rows"][-1]["name"] <= p2["rows"][0]["name"] and p9["page"] == 4 and len(p9["rows"]) == 1 and p1["total"] == 16)
    check("the page size is clamped (1 to 1000), junk falls back", of.rows(root, {"page_size": 10 ** 9})["page_size"] == 1000 and of.rows(root, {"page_size": 0})["page_size"] == 100 and of.rows(root, {"page_size": "x", "page": "y"})["page"] == 1 and of.rows(root, {"page_size": -5})["page_size"] == 1)
    check("search: by a file's name (who has it open), by a process, by a user, whatever the case",
          [(r["command"], r["pid"]) for r in of.rows(root, {"search": "OLD LOG file"})["rows"]] == [("example wk", 700)] and of.rows(root, {"search": "sshd"})["total"] == 2 and of.rows(root, {"search": "svcuser"})["total"] == 7)
    check("search: a regular expression works; a broken one is searched as text and said so", of.rows(root, {"search": r"lib(m|systemd)\.so"})["total"] == 1 and of.rows(root, {"search": r"^systemd 1 .* (cwd|txt) "})["total"] == 2
          and of.rows(root, {"search": "(deleted"})["total"] == 2 and "not a regular expression" in of.rows(root, {"search": "(deleted"}).get("note", ""), of.rows(root, {"search": "(deleted"}))
    check("filters: a PID, a class of the breakdown, a type as lsof names it, deleted only, together",
          of.rows(root, {"pid": 700})["total"] == 7 and of.rows(root, {"pid": "700"})["total"] == 7 and of.rows(root, {"cls": "other"})["total"] == 5 and of.rows(root, {"type": "a_inode"})["total"] == 1
          and of.rows(root, {"deleted": True})["total"] == 3 and of.rows(root, {"deleted": True, "cls": "reg", "search": "memfd", "pid": 700})["total"] == 1 and of.rows(root, {"all": 1})["all"] == 16)
    hostile = [{"sort": "name; DROP TABLE files", "dir": "asc; --"}, {"pid": "1 OR 1=1"}, {"search": "' OR '1'='1"}, {"cls": "reg' OR 1=1 --"}, {"type": "x' UNION SELECT 1 --"}, {"search": "%"}, {"search": "a" * 5000}, "not a dict", None, {"deleted": "yes"}]
    answers = [of.rows(root, q) for q in hostile]
    check("hostile values are values: an unknown sort falls back, a non-numeric PID matches nothing, quotes and SQL are searched as text, and the table is still there",
          answers[0]["sort"] == "size" and answers[0]["dir"] == "desc" and answers[1]["total"] == 0 and answers[2]["total"] == 0 and answers[3]["total"] == 16 and answers[4]["total"] == 0 and answers[5]["total"] == 0
          and answers[7]["total"] == 16 and answers[8]["total"] == 16 and answers[9]["total"] == 16 and of.rows(root, {})["total"] == 16, [a["total"] for a in answers])
    with open(os.path.join(root, CAPTURE), "a") as f:
        f.write(lsof_text([row(1, "systemd", "99r", "REG", "253,0", 7, 7, "/srv/example/new")], header=False))
    os.utime(os.path.join(root, CAPTURE), ns=(time.time_ns(), time.time_ns() + 10 ** 9))
    check("a capture that changed on disk is read again", of.rows(root, {})["total"] == 17)
    roots = [tree(f"lru-{n}", {CAPTURE: lsof_text(SAMPLE[: n + 1])}) for n in range(4)]
    totals = [of.rows(r, {})["total"] for r in roots] + [of.rows(r, {})["total"] for r in roots]
    check("the stores of two reports are kept, an evicted report is read again on demand", totals == [1, 2, 3, 4, 1, 2, 3, 4] and len(of._STORES) == of.MAX_STORES, (totals, len(of._STORES)))

    print("--- 8. a large listing ---")
    rnd = random.Random(20261206)
    big = []
    for n in range(1500):
        pid = 1000 + n
        files = 2500 if n == 7 else 199
        for k in range(files):
            kind = k % 6
            if kind == 0:
                big.append(row(pid, f"svc-{n % 40:02d}", f"{k}u", "IPv4", 50000 + k, "0t0", "TCP", f"192.0.2.{n % 250}:{30000 + k}->198.51.100.{k % 250}:443 (ESTABLISHED)", user=1000 + n % 30))
            elif kind == 1:
                big.append(row(pid, f"svc-{n % 40:02d}", f"{k}w", "REG", "253,3", rnd.randint(0, 2 ** 30), 100000 + k, f"/var/log/example/svc-{n}/segment {k:06d}.log" + (" (deleted)" if k % 60 == 1 else ""), user=1000 + n % 30))
            elif kind == 2:
                big.append(row(pid, f"svc-{n % 40:02d}", f"{k}u", "unix", f"0xffff9c{n:04x}{k:04x}0400", "0t0", 200000 + k, "type=STREAM", user=1000 + n % 30))
            elif kind == 3:
                big.append(row(pid, f"svc-{n % 40:02d}", f"{k}r", "FIFO", "0,13", "0t0", 300000 + k, "pipe", user=1000 + n % 30))
            elif kind == 4:
                big.append(row(pid, f"svc-{n % 40:02d}", "mem", "REG", "253,0", 100000 + k, 400000 + k, f"/usr/lib64/libexample-{k % 97}.so", user=1000 + n % 30))
            else:
                big.append(row(pid, f"svc-{n % 40:02d}", f"{k}r", "DIR", "253,4", 4096, 500000 + k, f"/srv/example/data/{n}/{k}", user=1000 + n % 30))
    big_text = lsof_text(big)
    lines = big_text.count("\n") - 1
    root = tree("large", {CAPTURE: big_text})
    size_mib = len(big_text) / 1024 ** 2
    del big_text
    t0 = time.perf_counter()
    data = of.parse(root)
    took = time.perf_counter() - t0
    payload = len(json.dumps(data))
    print(f"INFO: {lines:,} lines ({size_mib:.0f} MiB) read in {took:.2f} s ({lines / took:,.0f} lines/s); the tab's data is {payload / 1024:.0f} KiB")
    check(f"{lines:,} lines are read, summed and stored within 60 s", lines >= 300000 and data["counts"]["rows"] == lines and data["counts"]["kept"] == lines and took < 60, took)
    check("the tab's data stays small whatever the listing's size (the sums and one page: under 1 MiB)", payload < 1024 ** 2 and len(data["first_page"]["rows"]) == 100 and len(data["processes"]) == 1500, payload)
    check("the sums of the large listing: the process with 2 500 files first, the deleted files counted", data["top"][0]["pid"] == 1007 and data["top"][0]["count"] == 2500 and data["counts"]["deleted"] == sum(1 for r in big if r["name"].endswith("(deleted)"))
          and sum(t["count"] for t in data["by_type"]) == lines, data["top"][0])
    timings = {}
    for label, q in (("the default page", {}), ("page 2 000 by name", {"sort": "name", "dir": "asc", "page": 2000}), ("a text search", {"search": "segment 000301"}), ("a regular expression", {"search": r"svc-7/segment \d+1\.log"}),
                     ("one process's files by descriptor", {"pid": 1007, "sort": "fd", "dir": "desc"}), ("deleted only, by size", {"deleted": True, "sort": "size"})):
        t0 = time.perf_counter()
        out = of.rows(root, q)
        timings[label] = (time.perf_counter() - t0, out["total"])
    print("INFO: a page of the large listing: " + "; ".join(f"{k} {v[0] * 1000:.0f} ms ({v[1]:,} rows)" for k, v in timings.items()))
    check("every page of the large listing answers within 5 s and finds rows", all(v[0] < 5 and v[1] > 0 for v in timings.values()), timings)
    check("... one process's files are exactly its own", timings["one process's files by descriptor"][1] == 2500 and timings["the default page"][1] == lines)
    # the memory of the read, on a part of the listing (tracemalloc slows the read several times over)
    part = tree("large-part", {CAPTURE: lsof_text(big[:100000])})
    del big
    part_size = os.path.getsize(os.path.join(part, CAPTURE))
    tracemalloc.start()
    of.parse(part)
    peak = tracemalloc.get_traced_memory()[1]
    tracemalloc.stop()
    print(f"INFO: reading 100,000 lines ({part_size / 1024 ** 2:.1f} MiB) peaked at {peak / 1024 ** 2:.1f} MiB of Python memory")
    check("the read is a stream: its Python memory peaks under the capture's own size and under 16 MiB", peak < part_size and peak < 16 * 1024 ** 2, peak)
    check("the row caps are declared (2 000 000 rows kept, 20 000 processes listed, 1 000 rows a page)", (of.MAX_ROWS, of.MAX_PROCESSES, max(of.PAGE_SIZES)) == (2_000_000, 20_000, 1000))
    saved = of.MAX_ROWS
    of.MAX_ROWS = 5
    try:
        capped = of.parse(tree("capped", {CAPTURE: lsof_text(SAMPLE)}))
    finally:
        of.MAX_ROWS = saved
    check("past the cap the sums go on, the view keeps the first rows and the strip says so", capped["counts"]["rows"] == 16 and capped["counts"]["kept"] == 5 and capped["first_page"]["total"] == 5
          and any("first 5 rows" in f["detail"] for f in capped["findings"]), capped["counts"])

    print("--- 9. the registry and the routes ---")
    system = lv.PARSERS["sosreport"]["system"]["sub_tabs"]
    check("the registry: System > Open Files, right after Processes", list(system)[:2] == ["processes", "open_files"] and system["open_files"] == {"module": "parsers.sosreport.open_files", "icon": "fas fa-folder-tree", "label": "Open Files"}, list(system))
    page_src = open(os.path.join(REPO, "src", "components", "DiagnosticsPage.jsx"), encoding="utf-8").read()
    check("the app: the icon is mapped and the frame may ask for /sosreport_open_files (the proxy's allowlist)", "'fas fa-folder-tree': FolderTree" in page_src and re.search(r"DIAGNOSTICS_API_ALLOWLIST = new Set\(\[[^\]]*'/sosreport_open_files'", page_src) is not None)
    app = Flask(__name__, template_folder=os.path.join(BACKEND, "templates"))
    app.register_blueprint(lv.log_viewer)
    app.secret_key = "sos-open-files-test"
    client = app.test_client()
    mock = mock_sosreport.build(os.path.join(WORKDIR, "sosreport-web-01-2026-10-13-abcdef"), journal_lines=50, var_log_lines=20)
    payload = {"report_type": "sosreport", "directory": mock, "tab": "system", "sub_tab": "open_files"}
    tabs = client.post("/get_tabs", json={"report_type": "sosreport", "directory": mock}).get_json()
    subs = [s["tab_name"] for t in tabs.get("tabs", []) if t["tab_name"] == "system" for s in t["sub_tabs"]]
    check("/get_tabs offers Open Files under System", "open_files" in subs, subs)
    res = client.post("/load_tab", json=payload)
    html = (res.get_json() or {}).get("html", "")
    check("/load_tab renders the tab: the strip, three chart canvases, the three view chips (File watchers the third), both tables, the first page inline",
          res.status_code == 200 and 'class="ui-findings"' in html and all(f'id="{i}"' in html for i in ("ofTypeChart", "ofTopChart", "ofUserChart", "openFilesTable", "openFilesProcesses", "ofSearch", "ofPid", "ofType", "ofDeleted", "of-files-pager"))
          and html.count('data-view="') == 3 and 'data-view="inotify"' in html and '"first_page"' in html and "near the open-files limit" in html and "still open, holding 6.7 GiB on disk" in html, res.status_code)
    check("... also asked for by its own id, like a deep link does", client.post("/load_tab", json=dict(payload, tab="open_files", sub_tab=None)).status_code == 200)
    mock_data = of.parse(mock)
    check("the mock's planted findings: example-worker (pid 4311) at 96% of its limit (bad, the first line), two deleted logs holding 6.7 GiB (the first warning; the File watchers lines sort among them)",
          [(f["severity"], f["title"]) for f in mock_data["findings"]][0] == ("bad", "1 process near the open-files limit") and [(f["severity"], f["title"]) for f in mock_data["findings"] if f["severity"] == "warn"][0] == ("warn", "2 deleted files still open, holding 6.7 GiB on disk") and mock_data["top"][0]["pid"] == 4311, [(f["severity"], f["title"]) for f in mock_data["findings"]])
    check("the page ships one page of rows, not the listing", html.count('"size_off"') == 100 and mock_data["counts"]["kept"] > 1000, html.count('"size_off"'))
    check("the template: no innerHTML, no marked-safe output, no Font Awesome, no inline colour", not re.search(r"innerHTML|insertAdjacentHTML|document\.write|\|\s*safe|class=\"fas|#[0-9a-fA-F]{6}\b|rgb\(", open(os.path.join(BACKEND, "templates", "tabs", "sosreport_open_files.html"), encoding="utf-8").read()))
    res = client.post("/sosreport_open_files", json={"directory": mock, "pid": 4311, "sort": "size", "dir": "desc", "page_size": 50})
    body = res.get_json() or {}
    check("/sosreport_open_files: a page of one process's files, the largest first", res.status_code == 200 and body.get("total") == 990 and len(body["rows"]) == 50 and body["rows"][0]["name"] == "/var/log/example/worker payments.log.1 (deleted)"
          and all(r["pid"] == 4311 for r in body["rows"]) and set(body["rows"][0]) == set(of.ROW_FIELDS), (res.status_code, body.get("total")))
    res = client.post("/sosreport_open_files", json={"directory": mock, "search": "access_log", "sort": "pid", "dir": "asc"})
    check("/sosreport_open_files: who has a file open", res.status_code == 200 and [r["command"] for r in res.get_json()["rows"]] == ["httpd"] * 8 and res.get_json()["rows"][0]["user"] == "root", [(r["command"], r["pid"]) for r in (res.get_json() or {}).get("rows", [])])
    check("/sosreport_open_files refuses a directory that is not one, like every tab", client.post("/sosreport_open_files", json={"directory": os.path.join(WORKDIR, "nope")}).status_code == 400 and client.post("/sosreport_open_files", json={}).status_code == 400
          and client.post("/sosreport_open_files", json={"directory": ["x"]}).status_code == 400)
    res = client.post("/get_tab_data", json=payload)
    check("/get_tab_data (the AI context): the sums and the findings without the page of rows", res.status_code == 200 and "first_page" not in res.get_json()["data"] and res.get_json()["data"]["counts"]["processes"] == 22)
    quiet = mock_sosreport.build(os.path.join(WORKDIR, "sosreport-web-03-2026-10-13-nothing"), journal_lines=50, var_log_lines=20, quiet=True)
    qf = of.parse(quiet)["findings"]
    check("the quiet mock: nothing bad or warned, a GOOD for the limits it checked", not [f for f in qf if f["severity"] in ("bad", "warn")] and any(f["severity"] == "good" for f in qf), [(f["severity"], f["title"]) for f in qf])
    empty = tree("no-capture-page")
    res = client.post("/load_tab", json=dict(payload, directory=empty))
    html = (res.get_json() or {}).get("html", "")
    check("a report without lsof: the strip's one line and nothing else (no chart, no table, no script)", res.status_code == 200 and "No lsof listing in this report" in html and "<canvas" not in html and "<table" not in html and "<script" not in html, html[:300])

    print(f"\n{'ALL PASSED' if not FAILED else str(FAILED) + ' FAILED'}")
    return 1 if FAILED else 0


if __name__ == "__main__":
    try:
        code = main()
    finally:
        shutil.rmtree(WORKDIR, ignore_errors=True)
    sys.exit(code)
