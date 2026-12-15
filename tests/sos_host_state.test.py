#!/usr/bin/env python3
"""Four pages of a sosreport that say how the host is kept: System > Package Changes (packages.py), System >
Subscription & Repos (subscription.py), Kernel > Kdump (kernel_kdump.py) and Disk > Multipath (disk_multipath.py),
with the facts they share (_hostfacts.py).

 1. The tabs are registered in their groups, each on its own parser, with an icon the sidebar maps.
 2. The mock sosreport shows what is planted in each area; the quiet one shows none of it; a report that holds
    nothing says "not collected" once, at Info level - never a pass.
 3. Package Changes: dnf history, dnf.rpm.log (rotations too) and yum's history and log; installed-rpms fills in what
    no log names; the running kernel against the installed ones; a transaction that did not end cleanly.
 4. Kdump: not operational needs a reason the report shows; operational needs the service or the loaded crash kernel;
    neither known is "not collected". The reservation, the target, the dumps and an incomplete dump.
 5. Multipath: a map with no usable path is bad, a map that lost paths is degraded; no map is "not in use" (Info),
    nothing of multipath in the report is "not collected".
 6. Subscription & Repos: not registered, a status that is not Current, no enabled repository, a pinned release;
    a URL's user and password are never shown.
 7. The pages are on the shared pieces, with no style, colour or markup of their own; the parsers carry no markup.
 8. The Disk group page sums Multipath's findings with the other sub-tabs'.
 9. The file names are the ones sos writes (checked against the sos plugins, sos 3.9 to 4.12): the forms of each
    version are read, a name no sos writes is not, and what an older sos does not collect is "not collected".

Fictional data only (documentation address ranges, example.com / example.net hosts, made-up names).

    backend/venv/bin/python tests/sos_host_state.test.py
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
MOCK = os.path.join(HERE, "fixtures", "diagnostics-mock")
sys.path.insert(0, BACKEND)
sys.path.insert(0, MOCK)

from flask import Flask  # noqa: E402

import log_viewer as lv  # noqa: E402
import mock_sos_hostfacts  # noqa: E402
import mock_sosreport  # noqa: E402
from parsers.sosreport import _hostfacts as hf, _seccheck as sc, disk, disk_multipath, kernel_kdump, packages, subscription  # noqa: E402
from parsers.sosreport import log_viewer as lv_sos  # noqa: E402

WORK = tempfile.mkdtemp(prefix="diag-sos-host-state-")
results = []
TABS = {"packages": ("system", packages, "Package Changes", "fas fa-cubes"), "subscription": ("system", subscription, "Subscription & Repos", "fas fa-certificate"),
        "kernel_kdump": ("kernel", kernel_kdump, "Kdump", "fas fa-box-archive"), "disk_multipath": ("disk", disk_multipath, "Multipath", "fas fa-route")}


def check(label, ok, detail=""):
    results.append((label, bool(ok)))
    print(("  ok    " if ok else "  FAIL  ") + label + (f": {str(detail)[:1200]}" if detail and not ok else ""))


def write(root, rel, body):
    p = os.path.join(root, rel)
    os.makedirs(os.path.dirname(p), exist_ok=True)
    with open(p, "w") as f:
        f.write(body)


def fresh(name, files=None):
    root = os.path.join(WORK, name)
    shutil.rmtree(root, ignore_errors=True)
    write(root, "version.txt", "sosreport: 4.7.0\n")
    for rel, body in (files or {}).items():
        write(root, rel, body)
    return root


def render(directory, group, sub):
    app = Flask(__name__, template_folder=os.path.join(BACKEND, "templates"))
    app.register_blueprint(lv.log_viewer)
    app.secret_key = "diagnostics-sos-host-state-test"
    r = app.test_client().post("/load_tab", json={"directory": directory, "report_type": "sosreport", "tab": group, "sub_tab": sub})
    return r.status_code, (r.get_json() or {}).get("html", "")


def sev(data):
    return [(f["severity"], f["title"]) for f in data["findings"]]


try:
    print("the tabs")
    reg = lv.PARSERS["sosreport"]
    jsx = open(os.path.join(REPO, "src/components/DiagnosticsPage.jsx")).read()
    check("1. each tab is registered in its group on its own parser, with an icon the sidebar maps",
          all(reg[g]["sub_tabs"].get(k) == {"module": m.__name__, "icon": icon, "label": label} and f"'{icon}':" in jsx for k, (g, m, label, icon) in TABS.items()),
          {k: reg[g]["sub_tabs"].get(k) for k, (g, *_r) in TABS.items()})
    system, kernel, dsk = list(reg["system"]["sub_tabs"]), list(reg["kernel"]["sub_tabs"]), list(reg["disk"]["sub_tabs"])
    check("1. the order: System ... Scheduled Jobs, Package Changes, Command Line, Subscription & Repos, C States; Kernel ends with Kdump; Disk ends with Multipath",
          system[system.index("scheduled_jobs"):] == ["scheduled_jobs", "packages", "commands", "subscription", "cstates"] and kernel[-1] == "kernel_kdump" and dsk == ["disk_lvm", "disk_usage", "disk_multipath"], (system, kernel, dsk))

    print("the mock")
    planted, quiet = os.path.join(WORK, "planted"), os.path.join(WORK, "quiet")
    mock_sosreport.build(planted)
    mock_sosreport.build(quiet, quiet=True)
    P = {k: m.parse(planted) for k, (_g, m, _l, _i) in TABS.items()}
    Q = {k: m.parse(quiet) for k, (_g, m, _l, _i) in TABS.items()}
    check("2. planted, Package Changes: 6 changes in the week before the report, a newer kernel not booted, transaction 60 ended with an error code",
          sev(P["packages"]) == [("warn", "Transaction 60 ended with an error code"), ("info", "6 package changes in the 7 days before the report"), ("info", "A newer kernel is installed than the one running")]
          and P["packages"]["findings"][1]["detail"] == "Last: example-worker-3.2.1-4.example.x86_64 on 2026-10-12 13:40:11.", sev(P["packages"]))
    check("2. planted, Subscription & Repos: the status Invalid, Insights not registered, the release pinned to 9.4 with no extended-support repository enabled",
          sev(P["subscription"]) == [("warn", "Subscription status is Invalid"), ("info", "Not registered with Red Hat Insights"), ("info", "The release is pinned to 9.4")]
          and "No extended-support repository is enabled." in P["subscription"]["findings"][2]["detail"], sev(P["subscription"]))
    check("2. planted, Kdump: not operational with the two reasons the report shows, one crash dump with its panic line, linked to the stack traces",
          sev(P["kernel_kdump"]) == [("warn", "1 crash dump in /var/crash"), ("warn", "kdump is not operational")]
          and P["kernel_kdump"]["findings"][1]["detail"] == "No crash kernel is loaded. kdump.service is inactive. A crash leaves no dump."
          and P["kernel_kdump"]["findings"][0]["detail"].endswith("Kernel panic - not syncing: Fatal exception in interrupt") and P["kernel_kdump"]["findings"][0]["link"]["sub_tab"] == "kernel_stack_traces", P["kernel_kdump"]["findings"])
    check("2. planted, Multipath: mpatha degraded (2 of 4 paths), mpathb healthy, the kernel's two failing-path messages",
          sev(P["disk_multipath"]) == [("warn", "2 log messages of failing paths"), ("warn", "1 multipath map is degraded")]
          and [(m["name"], m["state"], m["failed"]) for m in P["disk_multipath"]["maps"]] == [("mpatha", "degraded", 2), ("mpathb", "ok", 0)], sev(P["disk_multipath"]))
    check("2. quiet: nothing planted shows - no change in the week, registered with 3 repositories, kdump operational with no dump, multipath not in use - and no line is BAD or WARN",
          sev(Q["packages"]) == [("good", "No package change in the 7 days before the report")] and sev(Q["subscription"]) == [("good", "Registered, 3 repositories enabled")]
          and sev(Q["kernel_kdump"]) == [("info", "No crash dump in /var/crash"), ("good", "kdump is operational")] and sev(Q["disk_multipath"]) == [("info", "Multipath is not in use")], {k: sev(v) for k, v in Q.items()})
    crash_pids = set(re.findall(r"PID: (\d+) Comm:", P["kernel_kdump"]["dmesgs"][0]["text"]))
    ps = open(os.path.join(planted, "sos_commands/process/ps_auxwwwm")).read()
    check("2. the process the crash log names is a row of the mock's ps listing", crash_pids == {"4311"} and re.search(r"^svcuser\s+4311\s", ps, re.M), crash_pids)
    empty = fresh("empty")
    E = {k: m.parse(empty) for k, (_g, m, _l, _i) in TABS.items()}
    check("2. a report that holds nothing: each page says once what is not collected and where it was looked for, at Info level - no GOOD, no table",
          all(len(E[k]["findings"]) == 1 and E[k]["findings"][0]["severity"] == "info" and "looked for" in E[k]["findings"][0]["detail"] for k in TABS)
          and [E[k]["findings"][0]["title"] for k in TABS] == ["No package data in this sosreport", "No subscription or repository data in this sosreport", "No kdump data in this sosreport", "Multipath was not collected"],
          {k: sev(v) for k, v in E.items()})
    for label, directory in (("planted", planted), ("quiet", quiet), ("empty", empty)):
        pages = {k: render(directory, g, k) for k, (g, *_r) in TABS.items()}
        check(f"2. the four pages render through Flask over the {label} report" + (", the Findings strip alone" if label == "empty" else ""),
              all(s == 200 and "ui-findings" in h for s, h in pages.values()) and (label != "empty" or all("<table" not in h and 'class="panel' not in h for _s, h in pages.values())), {k: s for k, (s, _h) in pages.items()})

    print("package changes")
    rows = P["packages"]["rows"]
    check("3. the rows are newest first: the log's lines by action (an upgrade's old version is Replaced), then installed-rpms for what no log names",
          [(r["when"], r["action"], r["package"], r["source"]) for r in rows[:2]] == [("2026-10-12 13:40:12", "Replaced", "example-worker-3.2.0-2.example.x86_64", "var/log/dnf.rpm.log"),
                                                                                    ("2026-10-12 13:40:11", "Upgraded", "example-worker-3.2.1-4.example.x86_64", "var/log/dnf.rpm.log")]
          and rows == sorted(rows, key=lambda r: (r["sort"], r["package"]), reverse=True) and any(r["source"] == "installed-rpms" and r["package"].startswith("glibc-") for r in rows)
          and sum(1 for r in rows if r["package"] == "example-worker-3.2.1-4.example.x86_64") == 1 and P["packages"]["actions"] == ["Installed", "Upgraded", "Replaced"], rows[:3])
    check("3. dnf history: every transaction with its command line, time, actions and the mark of one that did not end cleanly; the kernel running against the installed ones",
          [t["id"] for t in P["packages"]["history"]] == [str(n) for n in range(63, 0, -1)] and P["packages"]["history"][3]["problem"] == "ended with an error code" and P["packages"]["history"][0]["command"] == "upgrade example-worker"
          and P["packages"]["kernel"] == {"running": "5.14.0-427.13.1.el9_4.x86_64", "installed": ["5.14.0-427.40.1.el9_4.x86_64", "5.14.0-427.13.1.el9_4.x86_64"], "newer": "5.14.0-427.40.1.el9_4.x86_64"}, P["packages"]["history"])
    H = P["packages"]["history"]
    by_id = {t["id"]: t for t in H}
    # a transaction's command line: sos runs `dnf history` without a terminal, the table is 80 characters wide and the
    # command line is cut to what the other columns leave; `dnf history info <id>` has the whole line
    long_command = mock_sos_hostfacts.LONG_COMMAND
    table = open(os.path.join(planted, "sos_commands/dnf/dnf_history")).read().splitlines()
    listed = next(line for line in table if line.startswith("    59 |"))
    _st, pk_page = render(planted, "system", "packages")
    check("3. the mock's `dnf history` is as sos collects it: every line exactly 80 characters, the header's separators where the rows' are, the command line cut at the 25 characters that leaves",
          len(table) == 65 and all(len(line) == 80 for line in table) and table[0] == "ID     | Command line              | Date and time    | Action(s)      | Altered"
          and all([i for i, ch in enumerate(line) if ch == "|"] == [7, 35, 54, 71] for line in table if "|" in line)
          and listed == "    59 | install example-worker ex | 2026-09-22 09:12 | Install        |    2   " and long_command not in "\n".join(table), (len(table), listed))
    check("3. a command line cut at the 80-character width (transaction 59: over 100 characters; 60: 29) is shown whole, from `dnf history info <id>` - in the data and on the page, not marked as cut",
          len(long_command) > 100 and by_id["59"]["command"] == long_command and by_id["60"]["command"] == "install example-fastpath-kmod" and not by_id["59"]["cut"] and not by_id["60"]["cut"]
          and f'<td class="ui-mono">{long_command}</td>' in pk_page and "cut by" not in pk_page and not any(t["cut"] for t in H) and not any("cut by" in f["title"] for f in P["packages"]["findings"]), by_id["59"])
    pk_tpl = open(os.path.join(BACKEND, "templates/tabs/sosreport_packages.html")).read()
    check("3. the Transactions card's header is the title and the count alone: the file read is not shown there (the parser still says which one it read)",
          '<div class="ui-card-title"><span>Transactions</span><span class="ui-count-text">63</span></div>' in pk_page and "ui-card-sub" not in pk_page and "sos_commands/dnf/dnf_history" not in pk_page
          and "data.history_file" not in pk_tpl and "ui-card-sub" not in pk_tpl and P["packages"]["history_file"] == "sos_commands/dnf/dnf_history", P["packages"]["history_file"])
    bare_list = os.path.join(WORK, "planted-list-only")
    shutil.copytree(planted, bare_list)
    for name in os.listdir(os.path.join(bare_list, "sos_commands/dnf")):
        if name.startswith("dnf_history_info"):
            os.remove(os.path.join(bare_list, "sos_commands/dnf", name))
    L = packages.parse(bare_list)
    check("3. the same list without `dnf history info`: the two cells that reach the column's last character are marked as cut, the 61 shorter ones are not; the strip counts them and gives the column's width",
          [(t["id"], t["command"]) for t in L["history"] if t["cut"]] == [("60", "install example-fastpath-"), ("59", "install example-worker ex")] and sum(1 for t in L["history"] if not t["cut"]) == 61
          and L["history_width"] == 25 and ("info", "2 transactions with a command line cut by dnf history") in sev(L) and "25 characters wide" in next(f["detail"] for f in L["findings"] if "cut by" in f["title"]),
          ([(t["id"], t["command"]) for t in L["history"] if t["cut"]], sev(L)))

    def table80(second, rows, column=25):
        """`dnf history` / `yum history` as printed without a terminal: the header, the rule, the rows - each `column` wide in its second cell (25: lines of 80 characters)."""
        head = f"{'ID':<6} | {second:<{column}} | {'Date and time':<16} | {'Action(s)':<14} | Altered\n" + "-" * (55 + column) + "\n"
        return head + "".join(f"{tid:>6} | {cell[:column]:<{column}} | {when:<16} | {actions:<14} | {altered:>4}   \n" for tid, cell, when, actions, altered in rows)

    rows80 = [(4, "install example-worker example-backup", "2026-10-11 09:00", "Install", 2), (3, "install example-tool-0001", "2026-10-10 09:00", "Install", 1),
              (2, "install example-tool-001", "2026-10-09 09:00", "Install", 1), (1, "", "2026-09-19 09:55", "Install", 412)]
    text80 = table80("Command line", rows80)
    only_list = packages.parse(fresh("cut-list", {"sos_commands/dnf/dnf_history": text80}))
    _st, cut_page = render(os.path.join(WORK, "cut-list"), "system", "packages")
    check("3. with the list alone (lines of 80 characters): a cell cut at the column's end is marked, and so is one that fits it to the last character (the list cannot tell them apart); "
          "one a character shorter and an empty one are not - in the data, in the cell and in the Findings strip",
          all(len(line) == 80 for line in text80.splitlines())
          and [(t["id"], t["command"], t["cut"]) for t in only_list["history"]] == [("4", "install example-worker ex", True), ("3", "install example-tool-0001", True), ("2", "install example-tool-001", False), ("1", "", False)]
          and only_list["history_width"] == 25 and ("info", "2 transactions with a command line cut by dnf history") in sev(only_list)
          and "-k dnf.history-info" in next(f["detail"] for f in only_list["findings"] if "cut by" in f["title"])
          and 'install example-worker ex <span class="ui-muted">(cut by dnf history)</span>' in cut_page and cut_page.count("(cut by dnf history)") == 2 and "dnf history cut this to 25 characters" in cut_page,
          (only_list["history"], sev(only_list)))
    with_info = packages.parse(fresh("cut-info", {"sos_commands/dnf/dnf_history": text80,
                                                  "sos_commands/dnf/dnf_history_info_4": "Transaction ID : 4\nBegin time     : Sun 11 Oct 2026 09:00:11 AM UTC\nUser           : System <unset>\nReturn-Code    : Success\n"
                                                                                         "Command Line   : install example-worker example-backup --enablerepo=example-tools\nComment        :\n"}))
    check("3. `dnf history info <id>` in the report gives the whole line of the transaction cut at 80; the one without it stays marked, the shorter ones as the list has them",
          [(t["id"], t["command"], t["cut"]) for t in with_info["history"]]
          == [("4", "install example-worker example-backup --enablerepo=example-tools", False), ("3", "install example-tool-0001", True), ("2", "install example-tool-001", False), ("1", "", False)]
          and ("info", "1 transaction with a command line cut by dnf history") in sev(with_info), with_info["history"])
    narrow = packages.parse(fresh("cut-79", {"sos_commands/dnf/dnf_history": table80("Command line", rows80, column=24)}))
    check("3. the column is where the header's separators put it, not a width the parser assumes: in a table of 79 characters (a 24-character column) the cells that fill 24 are marked, the empty one is not",
          [(t["id"], t["command"], t["cut"]) for t in narrow["history"]] == [("4", "install example-worker e", True), ("3", "install example-tool-0001"[:24], True), ("2", "install example-tool-001", True), ("1", "", False)]
          and narrow["history_width"] == 24, narrow["history"])
    yum80 = "Loaded plugins: product-id\n" + table80("Login user", [(9, "exuser01 <exuser01-admin-account>", "2026-10-10 09:00", "I, U", 3), (8, "root <root>", "2026-01-06 10:00", "Install", 320)]) + "history list\n"
    yum_cmd = table80("Command line", [(9, "update --security --exclude=example-worker", "2026-10-10 09:00", "I, U", 3), (8, "install example-tool", "2026-01-06 10:00", "Install", 320)])
    yl = packages.parse(fresh("yum-cut", {"sos_commands/yum/yum_history": yum80}))
    yc = packages.parse(fresh("yum-cut-cmd", {"sos_commands/yum/yum_history": yum_cmd}))
    _st, yum_page = render(os.path.join(WORK, "yum-cut-cmd"), "system", "packages")
    check("3. yum's two layouts, 80 characters a line: a login user and a command line cut at the column's end are marked as cut by yum history, the shorter ones are not",
          [(t["id"], t["command"], t["cut"]) for t in yl["history"]] == [("9", "exuser01 <exuser01-admin-", True), ("8", "root <root>", False)] and yl["history_second"] == "Login user"
          and ("info", "1 transaction with a login user cut by yum history") in sev(yl)
          and [(t["id"], t["command"], t["cut"]) for t in yc["history"]] == [("9", "update --security --exclu", True), ("8", "install example-tool", False)] and yc["history_second"] == "Command line"
          and yum_page.count("(cut by yum history)") == 1, (yl["history"], yc["history"], sev(yl)))
    ended = "\n".join(text80.splitlines()[:2]) + "\n" + f"{5:>6} | " + ("install " + "example-package-with-a-long-name " * 3)[:71] + "\n" + f"{4:>6} | install example-tool\n" + "".join(line + "\n" for line in text80.splitlines()[4:])
    E80 = packages.parse(fresh("cut-line", {"sos_commands/dnf/dnf_history": ended}))
    check("3. a row that ends at the 80th character inside the command line (no closing separator) is listed and marked as cut; a shorter line that ends there is not a row",
          len(ended.splitlines()[2]) == 80 and [(t["id"], t["cut"]) for t in E80["history"]] == [("5", True), ("2", False), ("1", False)] and E80["history"][0]["command"].startswith("install example-package-with-a-long-name")
          and E80["history"][0]["when"] == "", E80["history"])
    short = packages.parse(fresh("short-lines", {"sos_commands/dnf/dnf_history": "ID     | Command line     | Date and time    | Action(s)      | Altered\n" + "-" * 71 + "\n"
                                                                              "     2 | install a-tool   | 2026-10-10 09:00 | Install        |    1   \n     1 | upgrade          | 2026-10-09 09:00 | Upgrade        |    4   \n"}))
    check("3. lines shorter than 80 whose cells end before their column does are not marked, and the strip has no line about a cut",
          [(t["command"], t["cut"]) for t in short["history"]] == [("install a-tool", False), ("upgrade", False)] and not any("cut by" in f["title"] for f in short["findings"]), short["history"])
    wide = "upgrade " + " ".join(f"example-package-{n:02d}" for n in range(60))
    uncut = packages.parse(fresh("wide", {"sos_commands/dnf/dnf_history_list": f"ID Command line                Date and time       Action(s) Altered\n 2 {wide}    2026-10-10 09:00:00                 1\n"}))
    check("3. the parser cuts nothing itself: a line of over 1,000 characters comes through whole", len(wide) > 1000 and uncut["history"][0]["command"] == wide and not uncut["history"][0]["cut"], len(uncut["history"][0]["command"]))
    check("3. the transactions' filters: each row's actions as words (\"I, U\" is an Install and an Upgrade), the actions found for the select, the days back from the report with the three periods; dnf names no user",
          by_id["62"]["kinds"] == ["Install", "Upgrade"] and by_id["63"]["kinds"] == ["Upgrade"] and by_id["57"]["kinds"] == ["Remove"] and by_id["1"]["kinds"] == ["Install"]
          and {k: sum(1 for t in H if k in t["kinds"]) for k in P["packages"]["history_actions"]} == {"Install": 20, "Upgrade": 3, "Downgrade": 14, "Reinstall": 14, "Remove": 14}
          and list(P["packages"]["history_actions"]) == ["Install", "Upgrade", "Downgrade", "Reinstall", "Remove"]
          and (by_id["63"]["age"], by_id["61"]["age"], by_id["60"]["age"], by_id["1"]["age"]) == (0, 3, 17, 23) and sum(1 for t in H if t["age"] < 7) == 3 and P["packages"]["history_periods"] == [7, 30, 90]
          and P["packages"]["history_second"] == "Command line" and P["packages"]["history_users"] == [],
          ({k: v for k, v in P["packages"].items() if k.startswith("history_")}, by_id["62"], by_id["1"]))
    check("3. a transaction's actions in dnf's, dnf5's and yum's words and letters; a word that is none of them is no action",
          packages.history_kinds("E, I, O, U") == ["Install", "Upgrade", "Remove", "Obsolete"] and packages.history_kinds("Erase") == ["Remove"] and packages.history_kinds("Update") == ["Upgrade"]
          and packages.history_kinds("Removed") == ["Remove"] and packages.history_kinds("D, R") == ["Downgrade", "Reinstall"] and packages.history_kinds("") == [] and packages.history_kinds("Rollback") == [])
    el7 = fresh("el7", {
        "date": "Mon Oct 12 14:30:00 UTC 2026\n", "uname": "Linux old-01.example.net 3.10.0-1160.119.1.el7.x86_64 #1 SMP x86_64 GNU/Linux\n",
        "installed-rpms": "kernel-3.10.0-1160.119.1.el7.x86_64".ljust(60) + "Sat Oct 10 09:00:02 2026\n" + "kernel-3.10.0-1160.el7.x86_64".ljust(60) + "Tue Jan  6 10:00:00 2026\n" + "bash-4.2.46-35.el7_9.x86_64".ljust(60) + "Tue Jan  6 10:00:00 2026\n",
        "sos_commands/yum/yum_history": "Loaded plugins: product-id\nID     | Login user               | Date and time    | Action(s)      | Altered\n-----\n     9 | root <root>              | 2026-10-10 09:00 | I, U           |    3 **\n     8 | root <root>              | 2026-01-06 10:00 | Install        |  320   \nhistory list\n",
        "var/log/yum.log": "Oct 10 09:00:01 Updated: 1:openssl-1.0.2k-26.el7_9.x86_64\nOct 10 09:00:02 Installed: kernel-3.10.0-1160.119.1.el7.x86_64\nOct 10 09:00:03 Erased: example-old-1.0-1.x86_64\nOct 10 09:00:04 not a package line\n"})
    with gzip.open(os.path.join(el7, "var/log/dnf.rpm.log.1.gz"), "wt") as f:
        f.write("2026-10-08T05:00:00+0200 SUBDEBUG Reinstall: example-tool-2.0-1.noarch\n")
    Y = packages.parse(el7)
    check("3. yum: the history's rows, the log's lines with the report's year and without the epoch, a rotated compressed log, rpm's older date format; the running kernel is the newest installed: no kernel finding; an aborted transaction",
          [(r["when"], r["action"], r["package"]) for r in Y["rows"][:5]] == [("2026-10-10 09:00:03", "Removed", "example-old-1.0-1.x86_64"), ("2026-10-10 09:00:02", "Installed", "kernel-3.10.0-1160.119.1.el7.x86_64"),
                                                                             ("2026-10-10 09:00:01", "Upgraded", "openssl-1.0.2k-26.el7_9.x86_64"), ("2026-10-08 05:00:00", "Reinstalled", "example-tool-2.0-1.noarch"), ("2026-01-06 10:00:00", "Installed", "kernel-3.10.0-1160.el7.x86_64")]
          and Y["kernel"]["newer"] == "" and Y["history_file"] == "sos_commands/yum/yum_history" and sev(Y) == [("warn", "Transaction 9 aborted"), ("info", "4 package changes in the 7 days before the report")], (Y["rows"][:5], sev(Y)))
    check("3. yum's history names the login user where dnf has the command line: the column's heading, the users of the User filter; a transaction after the report has no age",
          Y["history_second"] == "Login user" and Y["history_users"] == ["root <root>"] and [(t["id"], t["kinds"], t["age"]) for t in Y["history"]] == [("9", ["Install", "Upgrade"], 2), ("8", ["Install"], 279)]
          and Y["history_actions"] == ["Install", "Upgrade"] and Y["history_periods"] == [7, 30, 90]
          and packages.history(sc.Report(el7), hf.parse_time("2026-01-01T00:00:00"))[0][0]["age"] is None, (Y["history"], Y["history_users"]))
    code, ypage = render(el7, "system", "packages")
    check("3. yum on the page: the column is headed Login user and the User select lists it; the Action and Date selects are there",
          code == 200 and ">Login user</th>" in ypage and 'id="pkgHistoryUser"' in ypage and '<option value="root &lt;root&gt;">' in ypage and 'data-user="root &lt;root&gt;"' in ypage
          and 'id="pkgHistoryAction"' in ypage and 'id="pkgHistoryPeriod"' in ypage)
    lone = packages.parse(fresh("lone", {"installed-rpms": "bash-5.1.8-9.el9.x86_64".ljust(60) + "Thu 01 Oct 2026 08:00:00 AM UTC\n"}))
    check("3. installed-rpms alone: its rows are listed; the history and the log are said to be not collected, and without the report's date nothing is called recent",
          len(lone["rows"]) == 1 and sev(lone) == [("info", "Package log not collected"), ("info", "Transaction history not collected")], sev(lone))
    check("3. the shared readers: the three date forms, PM hours, an NVRA's name, the version order",
          hf.stamp(hf.parse_time("Thu 01 Oct 2026 08:05:00 PM UTC")) == "2026-10-01 20:05:00" and hf.stamp(hf.parse_time("Mon Oct 12 14:30:00 UTC 2026")) == "2026-10-12 14:30:00" and hf.stamp(hf.parse_time("2026-10-11T07:15:02+0000")) == "2026-10-11 07:15:02"
          and hf.parse_time("n/a") is None and hf.split_nvra("kernel-core-5.14.0-427.13.1.el9_4.x86_64") == ("kernel-core", "5.14.0-427.13.1.el9_4.x86_64")
          and hf.version_key("5.14.0-427.40.1.el9_4") > hf.version_key("5.14.0-427.13.1.el9_4") and hf.version_key("5.14.0-70.el9") < hf.version_key("5.14.0-427.el9"))

    print("kdump")
    K = P["kernel_kdump"]
    check("4. planted: the service's state and whether it starts at boot, the crashkernel= option and the reserved size, the target and path of kdump.conf, the dump's files, the panic settings",
          K["unit"]["active"] == "inactive (dead)" and K["unit"]["enabled"] == "disabled" and K["reservation"]["option"] == "1G-4G:192M,4G-64G:256M,64G-:512M" and K["reservation"]["size"] == "256 MiB" and K["loaded"] == "0"
          and (K["conf"]["target"], K["conf"]["path"], K["conf"]["failure_action"]) == ("local filesystem", "/var/crash", "reboot") and K["dumps"][0]["files"] == ["kexec-dmesg.log", "vmcore", "vmcore-dmesg.txt"]
          and K["dumps"][0]["vmcore"] == "1.9 GiB" and K["dumps_file"] == "sos_commands/kdump/ls_-alZR_.var.crash" and ("kernel.panic_on_oops", "1") in K["panic"] and K["state"] == "not operational", {k: K[k] for k in ("unit", "reservation", "conf")})
    status = "● kdump.service - Crash recovery kernel arming\n     Loaded: loaded (/usr/lib/systemd/system/kdump.service; enabled; preset: enabled)\n     Active: {} since Sat 2026-09-19 10:18:02 UTC\n\n● sshd.service - OpenSSH server daemon\n     Active: active (running)\n"
    k1 = kernel_kdump.parse(fresh("k1", {"proc/cmdline": "BOOT_IMAGE=/vmlinuz root=/dev/mapper/rhel-root ro quiet\n", hf.STATUS_ALL: status.format("failed (Result: exit-code)")}))
    check("4. no crashkernel= and a failed service: not operational, each reason a sentence; the dumps and kdump.conf said to be not collected",
          k1["state"] == "not operational" and k1["reasons"] == ["No crashkernel= on the kernel command line.", "kdump.service is failed."]
          and sev(k1) == [("warn", "kdump is not operational"), ("info", "The /var/crash listing was not collected"), ("info", "kdump.conf not collected")], (k1["reasons"], sev(k1)))
    k2 = kernel_kdump.parse(fresh("k2", {hf.STATUS_ALL: status.format("active (exited)"), "proc/cmdline": "ro crashkernel=auto\n", "proc/iomem": "00100000-7ffdffff : System RAM\n  27000000-36ffffff : Crash kernel\n",
                                         "etc/kdump.conf": "nfs backup.example.net:/export/crash\npath /dumps\ncore_collector makedumpfile -l -d 31\ndefault halt\n",
                                         "sos_commands/kdump/ls_-alhR_.var.crash": "/var/crash:\ntotal 0\n\n/var/crash/127.0.0.1-2026-10-01-02:03:04:\ntotal 12M\n-rw-------. 1 root root 12M Oct  1 02:03 vmcore-incomplete\n"}))
    check("4. an active service alone is operational; the reservation from proc/iomem; an NFS target and the older `default` action; an incomplete dump is its own warning",
          k2["state"] == "operational" and k2["reservation"]["size"] == "256 MiB" and k2["reservation"]["source"] == "proc/iomem" and (k2["conf"]["target"], k2["conf"]["path"], k2["conf"]["failure_action"]) == ("nfs backup.example.net:/export/crash", "/dumps", "halt")
          and sev(k2) == [("warn", "1 crash dump in /var/crash"), ("warn", "1 crash dump is incomplete"), ("good", "kdump is operational")] and k2["findings"][2]["detail"] == "The service is active.", (k2["reservation"], sev(k2)))
    k3 = kernel_kdump.parse(fresh("k3", {"etc/kdump.conf": "path /var/crash\n"}))
    check("4. kdump.conf alone: the state is not collected - never operational, never a pass", k3["state"] == "unknown" and ("info", "kdump state not collected") in sev(k3) and not any(s == "good" for s, _t in sev(k3)), sev(k3))
    k4 = kernel_kdump.parse(fresh("k4", {"sys/kernel/kexec_crash_loaded": "1\n", "sys/kernel/kexec_crash_size": "0\n", "proc/cmdline": "ro crashkernel=64M\n"}))
    check("4. a crashkernel= option with nothing reserved is a reason of its own", k4["state"] == "not operational" and k4["reasons"] == ["No memory is reserved for the crash kernel."], k4["reasons"])

    print("multipath")
    M = P["disk_multipath"]
    a = M["maps"][0]
    check("5. planted: a map's WWID, device, product, size and features; a path's group, priority, address, device and its three states; the failed ones marked",
          (a["wwid"], a["dm"], a["product"], a["size"], a["features"]) == ("360000000000000000e00000000010001", "dm-6", "EXAMPLE,VirtualLUN", "200G", "1 queue_if_no_path") and len(M["paths"]) == 8
          and {k: a["paths"][2][k] for k in ("group", "prio", "group_status", "hctl", "device", "majmin", "dm_state", "checker", "online", "failed")}
          == {"group": 2, "prio": "10", "group_status": "enabled", "hctl": "1:0:1:1", "device": "sdf", "majmin": "8:80", "dm_state": "failed", "checker": "faulty", "online": "offline", "failed": True}
          and [p["failed"] for p in a["paths"]] == [False, False, True, True] and "user_friendly_names yes" in M["conf"], a)
    dead = "360000000000000000e00000000010009 dm-3 EXAMPLE,VirtualLUN\nsize=10G features='0' hwhandler='0' wp=rw\n`-+- policy='round-robin 0' prio=0 status=enabled\n  |- 3:0:0:1 sdx 65:112 failed faulty running\n  `- 4:0:0:1 sdy 65:128 failed faulty offline\n"
    m1 = disk_multipath.parse(fresh("m1", {"sos_commands/multipath/multipath_-ll": dead, "etc/multipath.conf": "defaults {\n}\n"}))
    check("5. a map without an alias, every path failed: BAD, no usable path", m1["maps"][0]["name"] == m1["maps"][0]["wwid"] == "360000000000000000e00000000010009" and m1["maps"][0]["state"] == "no path"
          and sev(m1) == [("bad", "1 multipath map has no usable path")], sev(m1))
    ok = "mpatha (360000000000000000e00000000010001) dm-2 EXAMPLE,VirtualLUN\nsize=1.0G features='0' hwhandler='0' wp=rw\n`-+- policy='service-time 0' prio=1 status=active\n  `- 1:0:0:1 sdb 8:16 active ready running\n"
    m2 = disk_multipath.parse(fresh("m2", {"sos_commands/multipath/multipath_-ll": ok}))
    check("5. every path active: GOOD with the counts; a missing multipath.conf is said (the defaults apply)", sev(m2) == [("info", "multipath.conf not collected"), ("good", "1 multipath map, 1 path, every path active")], sev(m2))
    m3 = disk_multipath.parse(fresh("m3", {"sos_commands/multipath/multipath_-ll": ""}))
    m4 = disk_multipath.parse(fresh("m4", {"installed-rpms": "bash-5.1.8-9.el9.x86_64".ljust(60) + "Thu 01 Oct 2026 08:00:00 AM UTC\n"}))
    m5 = disk_multipath.parse(fresh("m5", {"etc/multipath.conf": "defaults {\n}\n", "installed-rpms": "device-mapper-multipath-0.8.7-27.el9.x86_64".ljust(60) + "Thu 01 Oct 2026 08:00:00 AM UTC\n"}))
    check("5. no map: not in use, plainly, at Info level - by an empty multipath -ll, or by the package not being installed; a multipath.conf without the listing is not collected",
          sev(m3) == [("info", "Multipath is not in use")] and sev(m4) == [("info", "Multipath is not in use")] and m4["findings"][0]["detail"] == "device-mapper-multipath is not installed."
          and sev(m5) == [("info", "Multipath was not collected")], (sev(m3), sev(m4), sev(m5)))

    print("subscription and repos")
    S = P["subscription"]
    check("6. planted: the identity, the organization, the release and its source; 5 repositories, the 3 dnf lists enabled first, the extended-support one marked, each with the file it was read from",
          S["registration"] == {"collected": True, "registered": True, "uuid": "0e1f2a3b-4c5d-4e6f-8a9b-0c1d2e3f4a5b", "name": "web-01.example.test", "org": "Example Org"} and S["release"]["pinned"] == "9.4"
          and [(r["id"], r["enabled"], r["extended"], r["file"]) for r in S["repos"]] == [("example-tools", True, False, "etc/yum.repos.d/example-tools.repo"), ("rhel-9-for-x86_64-appstream-rpms", True, False, "etc/yum.repos.d/redhat.repo"),
                                                                                         ("rhel-9-for-x86_64-baseos-rpms", True, False, "etc/yum.repos.d/redhat.repo"), ("rhel-9-for-x86_64-baseos-eus-rpms", False, True, "etc/yum.repos.d/redhat.repo"),
                                                                                         ("rhel-9-for-x86_64-supplementary-rpms", False, False, "etc/yum.repos.d/redhat.repo")], S["repos"])
    s1 = subscription.parse(fresh("s1", {subscription.IDENTITY: "This system is not yet registered. Try 'subscription-manager register --help' for more information.\n", subscription.STATUS: "Overall Status: Unknown\n",
                                         "etc/yum.repos.d/local.repo": "[local]\nname=Local\nbaseurl=https://deploy:PLACEHOLDER-pass@repo.example.net/el9\nenabled=0\n", "etc/insights-client/insights-client.conf": "[insights-client]\n"}))
    check("6. not registered and no repository enabled: two warnings (the status of an unregistered system is not a third); the URL is shown without its user and password; the insights plugin's files without .registered: not registered",
          [t for t in sev(s1) if t[0] == "warn"] == [("warn", "No repository is enabled"), ("warn", "The system is not registered")] and s1["repos"][0]["url"] == "https://repo.example.net/el9" and "PLACEHOLDER-pass" not in str(s1)
          and s1["insights"] == {"collected": True, "registered": False, "source": "etc/insights-client/.registered"}, (sev(s1), s1["repos"]))
    s2 = subscription.parse(fresh("s2", {"sos_commands/yum/yum_-C_repolist": "Loaded plugins: product-id\nrepo id                                 repo name                          status\n!rhel-7-server-eus-rpms/7Server/x86_64  Red Hat Enterprise Linux 7 Server - Extended Update Support (RPMs)   1,234\nrepolist: 1,234\n",
                                         "etc/yum/vars/releasever": "7.9\n", "etc/insights-client/.registered": ""}))
    check("6. yum's list (its marks, its status column and its total left out); the release from the releasever variable, with an extended-support repository enabled; registration not collected; no GOOD without it",
          [(r["id"], r["name"], r["enabled"], r["extended"]) for r in s2["repos"]] == [("rhel-7-server-eus-rpms", "Red Hat Enterprise Linux 7 Server - Extended Update Support (RPMs)", True, True)]
          and sev(s2) == [("info", "Registration not collected"), ("info", "The release is pinned to 7.9")] and s2["findings"][1]["detail"] == "dnf stays on this minor release. 1 extended-support repository is enabled."
          and s2["insights"]["registered"] is True, (s2["repos"], sev(s2)))
    s3 = subscription.parse(fresh("s3", {subscription.IDENTITY: "system identity: 0e1f2a3b-0000-4000-8000-000000000001\nname: host.example.net\norg ID: 7654321\n", subscription.STATUS: "Overall Status: Disabled\nContent Access Mode is set to Simple Content Access. This host has access to content, regardless of subscription status.\n",
                                         subscription.RELEASE: "Release not set\n", "etc/yum.repos.d/redhat.repo": "[rhel-9-for-x86_64-baseos-rpms]\nname = BaseOS\nenabled = 1\n"}))
    check("6. Simple Content Access (the status Disabled) is no warning; without dnf's list a repository is enabled as its file says; the release not set",
          sev(s3) == [("good", "Registered, 1 repository enabled")] and s3["status"]["sca"] is True and s3["release"] == {"collected": True, "pinned": "", "source": subscription.RELEASE} and s3["registration"]["org"] == "7654321", sev(s3))

    print("the pages")
    for key, (group, module, _label, _icon) in TABS.items():
        tpl = open(os.path.join(BACKEND, f"templates/tabs/sosreport_{key}.html")).read()
        src = open(module.__file__).read()
        check(f"7. {key}: the template is on the shared pieces (findings, card title, filter bar or key/value grid) with no style, colour, Font Awesome, innerHTML or |safe; the parser carries no markup",
              all(s in tpl for s in ("ui.findings(", "ui.card_title(", "ui.filter_bar(" if key != "kernel_kdump" else "ui.kv(")) and not re.search(r"<style|style=\"|#[0-9a-fA-F]{6}\b|innerHTML|\bfa[srb]? fa-|\|\s*safe", tpl) and not re.search(r"<(div|span|table|button)\b", src))
    code, page = render(planted, "system", "packages")
    check("7. Package Changes on the page: the transactions' own filter bar - a search that is not the page's data-ui-search field, the Action and Date selects, rows per page, the count and the pager; no User select over dnf; each row carries its actions and its age",
          code == 200 and all(s in page for s in ('id="pkgHistorySearch"', 'id="pkgHistoryAction"', 'id="pkgHistoryPeriod"', 'id="pkgHistoryPageSize"', 'id="pkgHistoryCount"', 'id="pkgHistoryCountBottom"', 'id="pkgHistoryPager"'))
          and 'id="pkgHistoryUser"' not in page and page.count("data-ui-search") == 1 and page.count('data-kinds="') == 63 and 'data-kinds="Install Upgrade" data-age="1"' in page
          and '<option value="7">Last 7 days</option><option value="30">Last 30 days</option><option value="90">Last 90 days</option>' in page and ">Command line</th>" in page)
    check("7. Package Changes on the page: the kernel card, the 63 transactions with the WARN badge on the one that failed, the changes table with its search, Action select, rows per page and pager",
          code == 200 and page.count("<tr") >= 110 and 'id="pkgHistoryTable"' in page and "ENDED WITH AN ERROR CODE" in page and all(s in page for s in ('id="pkgSearch"', 'id="pkgAction"', 'id="pkgPageSize"', 'id="pkgPager"', "data-ui-search")))
    code, page = render(planted, "kernel", "kernel_kdump")
    check("7. Kdump on the page: the NOT OPERATIONAL badge, the facts, the dump's row, the crash's last lines in the shared code block, links to Services and the journal",
          code == 200 and "NOT OPERATIONAL" in page and "<dt>Kernel option</dt>" in page and 'id="kdumpPanic"' in page and "256 MiB" in page and 'id="kdumpDumps"' in page and 'data-code-copy="Copy log"' in page and "Fatal exception in interrupt" in page
          and 'data-sub-tab="services" data-query="kdump.service"' in page and 'data-sub-tab="log_viewer" data-query="kdump"' in page)
    code, page = render(planted, "disk", "disk_multipath")
    check("7. Multipath on the page: the maps with DEGRADED and OK badges, the 8 paths with FAILED / FAULTY / OFFLINE badges, the search and the Only failed checkbox, the kernel's messages open, multipath.conf folded",
          code == 200 and "DEGRADED" in page and page.count('data-failed="1"') == 2 and page.count('data-failed="0"') == 6 and all(s in page for s in ("FAULTY", "OFFLINE", 'id="mpathSearch"', 'id="mpathFailed"', "Failing path 8:80.", 'data-code-copy="Copy multipath.conf"')))
    code, page = render(planted, "system", "subscription")
    check("7. Subscription & Repos on the page: the REGISTERED badge, the facts, the 5 repositories with ENABLED / DISABLED and EXTENDED SUPPORT badges, the search and the Only enabled checkbox, the status as collected",
          code == 200 and ">REGISTERED<" in page and "<dt>Release</dt>" in page and page.count('data-enabled="1"') == 3 and page.count('data-enabled="0"') == 2 and "EXTENDED SUPPORT" in page
          and all(s in page for s in ('id="repoSearch"', 'id="repoEnabled"', 'data-code-copy="Copy status"', "Not supported by a valid subscription.")))
    texts = [f for data in list(P.values()) + list(Q.values()) + [Y, k1, k2, k4, m1, m2, s1, s2, s3] for f in data["findings"]]
    long = [f["title"] for f in texts if len(f["title"]) > 70 or (not f["detail"].startswith("looked for") and "Kernel panic" not in f["detail"] and (max((len(s.split()) for s in re.split(r"(?<=\.) ", f["detail"])), default=0) > 20 or " - " in f["detail"] or ";" in f["detail"]))]
    check("7. the texts are short: a title under 70 characters, a detail of sentences of at most 20 words, no chain of ';' or ' - ' (a line quoted from the crash log aside)", not long, long)

    print("the names sos writes")
    idn = "system identity: 0e1f2a3b-0000-4000-8000-000000000001\nname: host.example.net\norg ID: 7654321\n"
    conf_only = {"etc/insights-client/insights-client.conf": "[insights-client]\n"}
    i40 = subscription.parse(fresh("i40", {**conf_only, "version.txt": "sosreport: 4.0\n"}))
    i48 = subscription.parse(fresh("i48", {**conf_only, "version.txt": "sos report: 4.8.2\n"}))
    inone = subscription.parse(fresh("inone", {**conf_only, "version.txt": ""}))
    ist = subscription.parse(fresh("ist", {**conf_only, "sos_commands/insights/insights-client_--status": "System is NOT registered locally via .registered file. Unregistered at 2026-09-19T10:40:12.000000\n"}))
    ioff = subscription.parse(fresh("ioff", {"etc/insights-client/.unregistered": "2026-09-19T10:40:12.000000\n"}))
    check("9. Insights: sos copies .registered since 4.1 and never .unregistered - its absence is 'not registered' from 4.1 on (both spellings of version.txt), 'not collected' with sos 4.0 or an unknown sos; the status command's answer is read",
          i40["insights"]["registered"] is None and ("info", "Insights registration not collected") in sev(i40) and inone["insights"]["registered"] is None
          and i48["insights"]["registered"] is False and i48["findings"][0]["detail"] == "The report has no etc/insights-client/.registered."
          and ist["insights"] == {"collected": True, "registered": False, "source": "sos_commands/insights/insights-client_--status"} and ioff["insights"]["collected"] is False, (i40["insights"], i48["insights"], sev(i48), ist["insights"], ioff["insights"]))
    old = subscription.parse(fresh("s43", {subscription.IDENTITY: idn, "version.txt": "sosreport: 4.3\n", "sos_commands/dnf/dnf_repolist": "repo id   repo name\nnever   Never\n", "sos_commands/yum/yum_-C_repolist": "repo id   repo name\nexample-tools   Example Tools\n"}))
    check("9. subscription-manager status is sos 4.5.2 and newer: without it the status is said to be not collected, with the reason; the repositories are `-C repolist` of the dnf or the yum plugin, not a name no sos writes",
          ("info", "Subscription status not collected") in sev(old) and any(f["detail"].endswith("sos before 4.5.2 does not run it") for f in old["findings"])
          and old["repolist_file"] == "sos_commands/yum/yum_-C_repolist" and [r["id"] for r in old["repos"]] == ["example-tools"], (sev(old), old["repolist_file"]))
    d5 = packages.parse(fresh("dnf5", {"version.txt": "sos report: 4.12.1\n", "sos_commands/dnf/dnf_history_list": "ID Command line                Date and time       Action(s) Altered\n 2 dnf install example-tool    2026-10-10 09:00:00                 1\n 1                             2026-09-19 09:55:00               412\n"}))
    p43 = packages.parse(fresh("p43", {"version.txt": "sosreport: 4.3\n", "installed-rpms": "bash-5.1.8-9.el9.x86_64".ljust(60) + "Thu 01 Oct 2026 08:00:00 AM UTC\n"}))
    check("9. dnf5's `dnf history list` (sos 4.11.2) is read, its columns without a separator; sos before 4.4 runs dnf history only on request, and the page says so",
          d5["history_file"] == "sos_commands/dnf/dnf_history_list" and d5["history_second"] == "Command line" and d5["history_actions"] == [] and d5["history_users"] == [] and [(t["id"], t["command"], t["when"], t["altered"]) for t in d5["history"]] == [("2", "dnf install example-tool", "2026-10-10 09:00:00", "1"), ("1", "", "2026-09-19 09:55:00", "412")]
          and any(f["title"] == "Transaction history not collected" and f["detail"].endswith("sos before 4.4 runs dnf history only with -k dnf.history") for f in p43["findings"]), (d5["history"], p43["findings"]))
    ctx = "system_u:object_r:kdump_crash_t:s0"
    kz = kernel_kdump.parse(fresh("kz", {"etc/kdump.conf": "xfs /dev/mapper/vg-dumps\npath /crash\n", "sos_commands/kdump/ls_-alZR_.dumps.crash":
                                         f"/dumps/crash:\ntotal 0\ndrwxr-xr-x. 3 root root {ctx} 44 Oct  1 02:03 .\n\n/dumps/crash/127.0.0.1-2026-10-01-02:03:04:\ntotal 12288\n-rw-------. 1 root root {ctx} 12582912 Oct  1 02:03 vmcore\n-rw-------. 1 root root ? 9 Oct  1 02:03 vmcore-creation.status\n",
                                         "crash/127.0.0.1-2026-10-01-02:03:04/vmcore-dmesg.txt": "[ 10.000000] Kernel panic - not syncing: example\n"}))
    check("9. the kdump listing of sos 4.8 (`ls -alZR`, named after kdump.conf's path under its mount point): the SELinux context column and a size in bytes are read; the crash log under the configured path",
          kz["dumps_file"] == "sos_commands/kdump/ls_-alZR_.dumps.crash" and [(d["dir"], d["vmcore"], d["files"]) for d in kz["dumps"]] == [("/dumps/crash/127.0.0.1-2026-10-01-02:03:04", "12.0 MiB", ["vmcore", "vmcore-creation.status"])]
          and kz["dmesgs"][0]["file"] == "crash/127.0.0.1-2026-10-01-02:03:04/vmcore-dmesg.txt", (kz["dumps_file"], kz["dumps"], kz["dmesgs"]))
    k45 = kernel_kdump.parse(fresh("k45", {"version.txt": "sosreport: 4.5.6\n", "sys/kernel/kexec_crash_loaded": "1\n", "var/crash/127.0.0.1-2026-10-01-02:03:04/vmcore-dmesg.txt": "[ 10.000000] Kernel panic - not syncing: example\n"}))
    check("9. sos before 4.7.2 lists no /var/crash: the crash log it copied is the finding, the listing is not collected with the reason - never 'No crash dump'",
          sev(k45) == [("warn", "1 crash log in the report"), ("info", "The /var/crash listing was not collected"), ("info", "kdump.conf not collected"), ("good", "kdump is operational")] and k45["dumps_file"] == ""
          and k45["findings"][1]["detail"].endswith("sos before 4.7.2 does not list it") and k45["findings"][3]["detail"] == "A crash kernel is loaded.", [(f["severity"], f["title"], f["detail"]) for f in k45["findings"]])
    kc1 = kernel_kdump.parse(fresh("kc1", {"version.txt": "sos report: 4.10.2\n", "sos_commands/kdump/kdumpctl_status": "kdump: Kdump is operational\n"}))
    kc0 = kernel_kdump.parse(fresh("kc0", {"version.txt": "sos report: 4.10.2\n", "sos_commands/kdump/kdumpctl_status": "kdump: Kdump is not operational\n"}))
    check("9. `kdumpctl status` (sos 4.10) alone answers: operational, or not operational with it as the reason",
          kc1["state"] == "operational" and [f["detail"] for f in kc1["findings"] if f["severity"] == "good"] == ["As kdumpctl status reported it."]
          and kc1["findings"][0]["detail"] == "looked for sos_commands/kdump/ls_-alZR_.var.crash" and kc0["state"] == "not operational" and kc0["reasons"] == ["kdumpctl status says it is not operational."], (kc1["findings"], kc0["reasons"]))
    mv = disk_multipath.parse(fresh("mv", {"sos_commands/multipath/multipath_-v4_-ll": "Oct 12 14:00:00 | loading /lib64/multipath/libchecktur.so checker\n" + ok}))
    ml = disk_multipath.parse(fresh("ml", {"sos_commands/multipath/multipath_-l": ok}))
    check("9. multipath: `multipath -v4 -ll` is read when -ll is not there; `multipath -l`, which no sos runs, is not",
          mv["list_file"] == "sos_commands/multipath/multipath_-v4_-ll" and [m["name"] for m in mv["maps"]] == ["mpatha"] and sev(ml) == [("info", "Multipath was not collected")], (mv["list_file"], sev(ml)))
    timedatectl = "               Local time: Mon 2026-10-12 16:30:00 CEST\n           Universal time: Mon 2026-10-12 14:30:00 UTC\n                 RTC time: Mon 2026-10-12 14:30:00\n"
    r1 = sc.Report(fresh("t1", {"date": timedatectl, "sos_commands/date/date": "Mon Oct 12 14:30:05 UTC 2026\n", "proc/sys/kernel/osrelease": "5.14.0-427.13.1.el9_4.x86_64\n"}))
    r2 = sc.Report(fresh("t2", {"date": timedatectl, "version.txt": "sos report: 4.12.1\n"}))
    check("9. the shared readers: the date plugin's `date` before the root's (timedatectl since sos 4.2, its local time is read); the kernel from proc/sys/kernel/osrelease without uname; the sos version in both spellings",
          hf.stamp(hf.report_time(r1)) == "2026-10-12 14:30:05" and hf.stamp(hf.report_time(r2)) == "2026-10-12 16:30:00" and hf.running_kernel(r1) == "5.14.0-427.13.1.el9_4.x86_64"
          and hf.sos_version(r1) == (4, 7, 0) and hf.sos_version(r2) == (4, 12, 1) and hf.sos_version(sc.Report(fresh("t3", {"version.txt": "unknown\n"}))) == (), (hf.report_time(r1), hf.report_time(r2), hf.sos_version(r2)))
    cap = lv_sos.report_capture_time(os.path.join(r1.root, "var/log/messages"))
    check("9. the Log Viewer's capture time reads the date plugin's `date` before the root's timedatectl", cap is not None and cap.strftime("%Y-%m-%d %H:%M:%S") == "2026-10-12 14:30:05", cap)

    print("the group page")
    G = disk.parse(planted)["findings"]
    check("8. Disk sums Multipath's findings with the other sub-tabs', each named after its tab and linked to it",
          any(f["title"] == "disk_multipath: 1 multipath map is degraded" and f["link"] == {"tab": "disk", "sub_tab": "disk_multipath", "query": ""} for f in G)
          and any(f["title"].startswith("disk_multipath: Multipath is not in use") and f["severity"] == "info" for f in disk.parse(quiet)["findings"]), [f["title"] for f in G])
    check("8. nothing in the four pages' data of the mock reads a secret or a real address: only documentation ranges and example hosts",
          not re.search(r"\b(?!127\.0\.0\.1\b|192\.0\.2\.|198\.51\.100\.|203\.0\.113\.)(?:\d{1,3}\.){3}\d{1,3}\b", re.sub(r"\d+\.\d+\.\d+-\d[\w.]*", "", str([P[k] for k in ("subscription", "kernel_kdump", "disk_multipath")]))))
finally:
    shutil.rmtree(WORK, ignore_errors=True)

failed = [label for label, ok in results if not ok]
print(f"\n{len(results) - len(failed)} passed, {len(failed)} failed")
sys.exit(1 if failed else 0)
