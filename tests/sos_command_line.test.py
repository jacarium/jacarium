#!/usr/bin/env python3
"""System > Command Line of a sosreport (parsers/sosreport/commands.py): every command the logs recorded.

 1. The tab is registered in the System group, after Package Changes, on its own parser, with an icon the sidebar maps.
 2. The mock sosreport lists a command of every source - sudo, su, pkexec, cron, audit, systemd-run - newest first;
    the quiet one cron's alone; a report without logs says "not collected" once, at Info level - never a pass; logs
    that hold no command say so. No finding is BAD, WARN or GOOD: the page judges nothing.
 3. Each source's line as the row it becomes: who ran it, as whom, the terminal, the directory, the host, the log's own
    words of a refusal; a long sudo command's continuation lines joined; an audit record's numbers as account names;
    sudo's USER_CMD record of a command its own line gave is not listed twice.
 4. A line that sits in the journal and in var/log/secure or var/log/cron is listed once; every journal time form.
 5. Secrets: the value of an option, a variable, a header or a URL part named as a secret, a URL's password, and the
    password arguments of curl, mysql, sshpass, useradd and kubectl are replaced by <redacted> - in the data, the
    page and the links; a command line without one is left as logged.
 6. "Open logs" opens the Log Viewer on the file the line was read from, the minute of the line, searched for its
    process id: the viewer's own filter finds the line. A file the viewer does not list has no link.
 7. The filters' values (sources, users, target accounts, the periods counted back from the report) and the row cap.
 8. The page is on the shared pieces - the filter-and-page function System > Package Changes uses, the pager, the
    sort - with no style, colour or markup of its own; the parser carries no markup.

Fictional data only (documentation address ranges, example.com hosts, made-up accounts).

    backend/venv/bin/python tests/sos_command_line.test.py
"""
import json
import os
import re
import shutil
import sys
import tempfile
from urllib.parse import unquote

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.abspath(os.path.join(HERE, ".."))
BACKEND = os.path.join(REPO, "backend")
MOCK = os.path.join(HERE, "fixtures", "diagnostics-mock")
sys.path.insert(0, BACKEND)
sys.path.insert(0, MOCK)

from flask import Flask  # noqa: E402

import log_viewer as lv  # noqa: E402
import mock_sosreport  # noqa: E402
from parsers.sosreport import _seccheck as sc  # noqa: E402
from parsers.sosreport import commands as cl  # noqa: E402
from parsers.sosreport import log_viewer as lv_sos  # noqa: E402

WORK = tempfile.mkdtemp(prefix="diag-sos-command-line-")
results = []
SECRET = mock_sosreport.COMMAND_SECRET
HOST = "app-01"
JOURNAL = "sos_commands/logs/journalctl_--no-pager"
LINK = re.compile(r"^sources=([^&]*)&from=([^&]*)&to=([^&]*)(?:&q=(.*))?$")


def check(label, ok, detail=""):
    results.append((label, bool(ok)))
    print(("  ok    " if ok else "  FAIL  ") + label + (f": {str(detail)[:1500]}" if detail and not ok else ""))


def write(root, rel, body):
    p = os.path.join(root, rel)
    os.makedirs(os.path.dirname(p), exist_ok=True)
    with open(p, "w") as f:
        f.write(body)


def fresh(name, files=None, date="Mon Oct 12 14:30:00 UTC 2026\n"):
    root = os.path.join(WORK, name)
    shutil.rmtree(root, ignore_errors=True)
    write(root, "version.txt", "sosreport: 4.7.0\n")
    if date:
        write(root, "sos_commands/date/date", date)
    for rel, body in (files or {}).items():
        write(root, rel, body)
    return root


def render(directory):
    app = Flask(__name__, template_folder=os.path.join(BACKEND, "templates"))
    app.register_blueprint(lv.log_viewer)
    app.secret_key = "diagnostics-sos-command-line-test"
    r = app.test_client().post("/load_tab", json={"directory": directory, "report_type": "sosreport", "tab": "system", "sub_tab": "commands"})
    return r.status_code, (r.get_json() or {}).get("html", "")


def sev(data):
    return [(f["severity"], f["title"]) for f in data["findings"]]


def row(data, command):
    return next((r for r in data["rows"] if r["command"].startswith(command)), {})


def fields(r):
    return (r.get("when"), r.get("user"), r.get("target"), r.get("source"), r.get("command"), r.get("result"), r.get("tty"), r.get("pwd"), r.get("host"))


def hexed(text):
    return text.encode().hex().upper()


def viewer_hits(root, r):
    """The entries the Log Viewer shows for a row's link: the link's file, its minute, its term over the viewer's
    searchable text (time, level, host, process, pid, message)."""
    m = LINK.match(r["logs"])
    names = [n for n in unquote(m.group(1)).split(",") if not n.startswith("else:")]
    paths = [os.path.join(root, r["file"])] if names == [lv_sos.listed_name(root, r["file"])] else []
    res = lv_sos.parse_date_range(root, m.group(2), m.group(3), paths, limit=100000)
    term = unquote(m.group(4) or "").lower()
    text = lambda e: " ".join(str(e.get(k) or "") for k in ("timestamp", "severity", "hostname", "process", "pid", "message")).lower()   # noqa: E731
    return [e for e in res.get("log_entries") or [] if term in text(e)]


try:
    print("the tab")
    reg = lv.PARSERS["sosreport"]["system"]["sub_tabs"]
    jsx = open(os.path.join(REPO, "src/components/DiagnosticsPage.jsx")).read()
    order = list(reg)
    check("1. System > Command Line is registered on its own parser with an icon the sidebar maps, after Package Changes",
          reg.get("commands") == {"module": "parsers.sosreport.commands", "icon": "fas fa-terminal", "label": "Command Line"} and "'fas fa-terminal':" in jsx
          and order.index("commands") == order.index("packages") + 1 and (cl.TAB, cl.SUB) == ("system", "commands"), reg.get("commands"))

    print("the mock")
    planted, quiet = os.path.join(WORK, "planted"), os.path.join(WORK, "quiet")
    mock_sosreport.build(planted)
    mock_sosreport.build(quiet, quiet=True)
    P, Q = cl.parse(planted), cl.parse(quiet)
    check("2. planted: 138 commands of six sources, with the Findings strip's three lines, all Info - none about masking",
          P["by_source"] == [("sudo", 13), ("su", 3), ("pkexec", 2), ("cron", 115), ("audit", 3), ("systemd-run", 2)] and P["sources"] == list(cl.SOURCES) and len(P["rows"]) == P["total"] == 138
          and sev(P) == [("info", "138 commands in the logs"), ("info", "9 commands run as root through sudo"), ("info", "6 commands refused or failed")] and P["masked"] == 2 and "mask" not in P
          and P["findings"][0]["detail"] == "sudo 13, su 3, pkexec 2, cron 115, audit 3, systemd-run 2. First 2026-10-09 00:49:54, last 2026-10-12 14:00:19."
          and P["findings"][1]["detail"] == "By exuser01 (6), exuser02 (2), svcuser (1).", (P["by_source"], P["findings"]))
    check("2. the rows are newest first, each with a time, a source and a command; the logs are read journal first, each row names its own file and the page carries no list of them",
          P["rows"] == sorted(P["rows"], key=lambda r: r["sort"], reverse=True) and all(r["when"] and r["source"] in cl.SOURCES and r["command"] for r in P["rows"])
          and cl.sources(sc.Report(planted)) == [JOURNAL, "var/log/secure", "var/log/cron", "var/log/messages", "var/log/messages-20261005.gz"] and "files" not in P
          and {r["file"] for r in P["rows"]} == {JOURNAL, "var/log/secure", "var/log/cron"}, cl.sources(sc.Report(planted)))
    check("2. quiet: cron's commands alone, one Info line", Q["by_source"] == [("cron", 105)] and sev(Q) == [("info", "105 commands in the logs")] and not Q["masked"], (Q["by_source"], sev(Q)))
    empty = fresh("empty")
    E = cl.parse(empty)
    check("2. a report without logs: 'not collected' once, at Info level, with where it was looked for - no row, no pass",
          sev(E) == [("info", "No journal or authentication log in this sosreport")] and "looked for sos_commands/logs/journalctl_--no-pager, var/log/secure*" in E["findings"][0]["detail"] and E["rows"] == [], E["findings"])
    bare = fresh("no-commands", {JOURNAL: f"Oct 12 10:00:00 {HOST} systemd[1]: Started Example worker.\nOct 12 10:00:01 {HOST} sshd[4100]: Accepted publickey for exuser01 from 192.0.2.10 port 50022 ssh2\n"
                                          f"Oct 12 10:00:02 {HOST} su[4101]: pam_unix(su-l:session): session opened for user root(uid=0) by exuser01(uid=1101)\n"})
    B = cl.parse(bare)
    check("2. logs that hold no command say so (a unit's start, an SSH login and a PAM session line are no command)",
          sev(B) == [("info", "No command in the logs of this sosreport")] and B["rows"] == [] and JOURNAL in B["findings"][0]["detail"], B["findings"])
    check("2. no finding of any report is BAD, WARN or GOOD: the page judges nothing", all(s == "info" for d in (P, Q, E, B) for s, _t in sev(d)))
    for label, directory, table in (("planted", planted, True), ("quiet", quiet, True), ("empty", empty, False), ("no command", bare, False)):
        status, html = render(directory)
        check(f"2. the page renders through Flask over the {label} report" + ("" if table else ", the Findings strip alone"),
              status == 200 and "ui-findings" in html and (('id="cmdTable"' in html) == table) and (table or 'class="panel' not in html), status)

    print("the sources")
    check("3. sudo: the user, the target account, the terminal, the directory and the command",
          fields(row(P, "/usr/bin/systemctl restart")) == ("2026-10-12 10:16:11", "exuser01", "root", "sudo", "/usr/bin/systemctl restart example-worker", "", "pts/1", "/srv/exuser01", "web-01")
          and fields(row(P, "/usr/bin/psql"))[1:4] == ("exuser01", "exuser03", "sudo"), fields(row(P, "/usr/bin/systemctl restart")))
    check("3. sudo: a refusal keeps the log's own words; an unknown terminal is left empty",
          [(r["user"], r["result"], r["tty"]) for r in P["rows"] if r["source"] == "sudo" and r["result"]]
          == [("exuser02", "Refused: command not allowed", "pts/2"), ("apache", "Refused: 3 incorrect password attempts", ""), ("apache", "Refused: user NOT in sudoers", "")], [r for r in P["rows"] if r["result"]])
    check("3. sudo: a long command's '(command continued)' line is joined to it, as one row",
          row(P, "/usr/bin/rsync")["command"].endswith("--exclude run --exclude lock --exclude queue --exclude sessions --exclude uploads") and sum(1 for r in P["rows"] if "rsync" in r["command"]) == 1
          and not any("command continued" in r["command"] for r in P["rows"]), row(P, "/usr/bin/rsync"))
    check("3. su: the switch itself (su logs no command line), who and to whom, a failed one marked; a PAM session line is not a row",
          [(r["when"], r["user"], r["target"], r["command"], r["result"], r["tty"]) for r in P["rows"] if r["source"] == "su"]
          == [("2026-10-12 10:25:20", "exuser02", "exuser03", "su", "Failed", "pts/2"), ("2026-10-12 10:24:03", "exuser01", "root", "su", "", "pts/1"), ("2026-10-12 04:12:02", "apache", "root", "su", "Failed", "")],
          [r for r in P["rows"] if r["source"] == "su"])
    check("3. pkexec: the command with its user, target, terminal and directory; a refusal with polkit's words",
          [fields(r)[1:8] for r in P["rows"] if r["source"] == "pkexec"]
          == [("exuser02", "root", "pkexec", "/usr/bin/example-ctl stop", "Refused: Not authorized", "/dev/pts/2", "/srv/exuser02"), ("exuser01", "root", "pkexec", "/usr/bin/example-ctl reload", "", "/dev/pts/1", "/srv/exuser01")],
          [r for r in P["rows"] if r["source"] == "pkexec"])
    check("3. cron: the crontab's user and the command between CMD ( and ); CMDEND lines are not rows",
          fields(row(P, "/usr/libexec/example-report"))[:5] == ("2026-10-12 02:30:01", "svcuser", "svcuser", "cron", "/usr/libexec/example-report --out /tmp/example-report.txt > /tmp/example-report.log 2>&1")
          and sum(1 for r in P["rows"] if r["source"] == "cron") == 115, row(P, "/usr/libexec/example-report"))
    audit = [fields(r)[1:8] for r in P["rows"] if r["source"] == "audit"]
    check("3. audit: journald's USER_CMD (the command decoded from hex, the login uid as a name), an EXECVE with the users of its SYSCALL record and the directory of its CWD record, the kernel's "
          "type=1309 form (a hex argument decoded; a uid etc/passwd does not name stays a number)",
          audit == [("UID 1101", "UID 1101", "audit", "example-probe --target 198.51.100.20 port 8443", "", "pts1", ""), ("user", "root", "audit", "cat /etc/example/app.conf", "", "pts0", "/home/user"),
                    ("user", "", "audit", "/usr/bin/example-ctl status", "", "pts/0", "/home/user")], audit)
    check("3. sudo's USER_CMD record of the command its own line gave is not listed twice", sum(1 for r in P["rows"] if r["command"] == "/usr/bin/systemctl status example-worker") == 1
          and row(P, "/usr/bin/systemctl status")["source"] == "sudo")
    check("3. systemd-run: a transient unit's description is its command - the 'run-....service - ' form of systemd 254 and the older one - with no user the log does not give",
          [fields(r)[1:5] for r in P["rows"] if r["source"] == "systemd-run"]
          == [("", "", "systemd-run", "/usr/bin/example-probe --once --target www.example.com"), ("", "", "systemd-run", "/usr/bin/example-reindex --all --batch 500")], [r for r in P["rows"] if r["source"] == "systemd-run"])

    print("one line, one row")
    sudo_line = f"Oct 12 09:00:05 {HOST} sudo[5101]: exuser01 : TTY=pts/0 ; PWD=/srv/exuser01 ; USER=root ; COMMAND=/usr/bin/id"
    cron_line = f"Oct 12 09:01:01 {HOST} CROND[5102]: (exuser02) CMD (/srv/exuser02/bin/example-sync --quiet)"
    twice = fresh("twice", {JOURNAL: f"-- Logs begin at Sat 2026-09-19 10:17:55 UTC. --\n{sudo_line}\n{cron_line}\n", "var/log/secure": sudo_line + f"\nOct 12 09:02:00 {HOST} su: (to root) exuser01 on pts/0\n",
                            "var/log/cron": cron_line + f"\nOct 12 09:03:01 {HOST} CROND[5103]: (root) CMD (run-parts /etc/cron.hourly)\n", "var/log/messages": cron_line + "\n"})
    T = cl.parse(twice)
    check("4. a line in the journal and in var/log/secure, var/log/cron and var/log/messages is one row, read from the journal; a line only one log holds is read from that log",
          [(r["command"], r["file"]) for r in T["rows"]] == [("run-parts /etc/cron.hourly", "var/log/cron"), ("su", "var/log/secure"), ("/srv/exuser02/bin/example-sync --quiet", JOURNAL), ("/usr/bin/id", JOURNAL)],
          [(r["command"], r["file"]) for r in T["rows"]])
    forms = fresh("forms", {JOURNAL: "\n".join([
        f"2026-10-11T08:00:01+0000 {HOST} sudo[6101]: exuser01 : TTY=pts/0 ; PWD=/srv/exuser01 ; USER=root ; COMMAND=/usr/bin/true iso",
        f"2026-10-11T08:00:02.951198+0000 {HOST} sudo[6102]: exuser01 : TTY=pts/0 ; PWD=/srv/exuser01 ; USER=root ; COMMAND=/usr/bin/true iso-precise",
        f"Sun 2026-10-11 08:00:03 UTC {HOST} sudo[6103]: exuser01 : TTY=pts/0 ; PWD=/srv/exuser01 ; USER=root ; COMMAND=/usr/bin/true full",
        f"Oct 11 08:00:04.120000 {HOST} sudo[6104]: exuser01 : TTY=pts/0 ; PWD=/srv/exuser01 ; USER=root ; COMMAND=/usr/bin/true precise",
        f"Oct 11 08:00:05 {HOST} CRON[6105]: (exuser02) CMD (/usr/bin/true debian)",
        f"Oct 11 08:00:06 {HOST} su[6106]: Successful su for root by exuser01",
        f"Oct 11 08:00:07 {HOST} su[6107]: FAILED su for root by exuser02",
        f"Oct 11 08:00:08 {HOST} sudo: exuser01 : TTY=pts/0 ; PWD=/srv/exuser01 ; USER=root ; COMMAND=/usr/bin/true no-pid"]) + "\n"})
    F = cl.parse(forms)
    check("4. every journal time form (short, short-precise, short-iso, short-iso-precise, short-full), Debian's CRON and shadow's su lines, a tag without a pid",
          [(r["when"][11:], r["source"], r["command"], r["result"]) for r in reversed(F["rows"])]
          == [("08:00:01", "sudo", "/usr/bin/true iso", ""), ("08:00:02", "sudo", "/usr/bin/true iso-precise", ""), ("08:00:03", "sudo", "/usr/bin/true full", ""), ("08:00:04", "sudo", "/usr/bin/true precise", ""),
              ("08:00:05", "cron", "/usr/bin/true debian", ""), ("08:00:06", "su", "su", ""), ("08:00:07", "su", "su", "Failed"), ("08:00:08", "sudo", "/usr/bin/true no-pid", "")]
          and all(r["when"].startswith("2026-10-11") for r in F["rows"]), [(r["when"], r["command"]) for r in F["rows"]])
    boot = fresh("boot-only", {JOURNAL + "_--boot": sudo_line + "\n"})
    check("4. without the full journal the boot capture is read", [(r["command"], r["file"]) for r in cl.parse(boot)["rows"]] == [("/usr/bin/id", JOURNAL + "_--boot")])

    print("secrets")
    M = cl.MASK
    cases = [
        ("mysql -u exampleapp -pS3cretValue exampledb", f"mysql -u exampleapp -p{M} exampledb"),
        ("mysqldump -uroot -pS3cretValue exampledb", f"mysqldump -uroot -p{M} exampledb"),
        ("curl -s -u exuser01:S3cretValue https://www.example.com/api", f"curl -s -u exuser01:{M} https://www.example.com/api"),
        ("curl https://exuser01:S3cretValue@www.example.com/a?token=S3cretValue&page=2", f"curl https://exuser01:{M}@www.example.com/a?token={M}&page=2"),
        ("example-clone https://exuser01:S3cretValue@repo.example.com/x", f"example-clone https://exuser01:{M}@repo.example.com/x"),
        ("/usr/bin/example-ctl --password=S3cretValue --user exuser01", f"/usr/bin/example-ctl --password={M} --user exuser01"),
        ("/usr/bin/example-ctl --password S3cretValue --api-key S3cretValue run", f"/usr/bin/example-ctl --password {M} --api-key {M} run"),
        ("PASSWORD=S3cretValue EXAMPLE_TOKEN=S3cretValue /usr/bin/example-job", f"PASSWORD={M} EXAMPLE_TOKEN={M} /usr/bin/example-job"),
        ("MYSQL_PWD=S3cretValue mysqldump exampledb", f"MYSQL_PWD={M} mysqldump exampledb"),
        ("curl -H 'Authorization: Bearer S3cretValue' https://www.example.com", f"curl -H 'Authorization: Bearer {M}' https://www.example.com"),
        ("curl -H 'X-Auth-Token: S3cretValue' -d '{\"password\": \"S3cretValue\", \"name\": \"x\"}' https://www.example.com", f"curl -H 'X-Auth-Token: {M}' -d '{{\"password\": {M}, \"name\": \"x\"}}' https://www.example.com"),
        ("sshpass -p S3cretValue ssh exuser01@app-02.example.com", f"sshpass -p {M} ssh exuser01@app-02.example.com"),
        ("echo exuser01:S3cretValue | chpasswd", f"echo {M} | chpasswd"),
        ("echo S3cretValue | passwd --stdin exuser01", f"echo {M} | passwd --stdin exuser01"),
        ("useradd -p S3cretValue exuser04", f"useradd -p {M} exuser04"),
        ("kubectl create secret generic example --from-literal=key=S3cretValue", f"kubectl create secret generic example --from-literal=key={M}"),
        ("openssl enc -pass pass:S3cretValue -in /srv/example/x", f"openssl enc -pass {M} -in /srv/example/x"),
    ]
    got = [(c, cl.mask(c)) for c, _w in cases]
    check(f"5. mask(): {len(cases)} ways a secret sits on a command line, each replaced by {M} and counted, the rest of the line as logged",
          all(out == want and n >= 1 and "S3cretValue" not in out for (_c, (out, n)), (_c2, want) in zip(got, cases)), [(c, out) for (c, (out, _n)), (_c2, want) in zip(got, cases) if out != want])
    plain = ["mkdir -p /srv/example/cache", "ssh -p 2222 exuser01@app-02.example.com", "run-parts /etc/cron.hourly", "/usr/bin/passwd exuser01", "podman login --password-stdin registry.example.com",
             "systemctl restart example-token-service", "tar -czf /srv/backup/example.tar.gz /etc/example", "/usr/bin/cat /etc/pki/tls/private/example.key", "rsync -a /srv/a/ app-02.example.com:/srv/a/", "useradd -m exuser05"]
    check("5. a command line without a secret is left as logged (-p of mkdir and ssh, --password-stdin, a path or a unit named after a secret)", all(cl.mask(c) == (c, 0) for c in plain), [cl.mask(c) for c in plain if cl.mask(c) != (c, 0)])
    masked = [r["command"] for r in P["rows"] if r["masked"]]
    _status, page = render(planted)
    check("5. the mock's two sudo lines with a password: masked in the data, and the value is nowhere in the data, the links or the rendered page",
          masked == [f"/usr/bin/curl -s -u exuser01:{M} https://repo.example.com/api/v1/packages?token={M}&arch=x86_64", f"/usr/bin/mysql -u exampleapp -p{M} exampledb -e select 1"]
          and SECRET in open(os.path.join(planted, JOURNAL)).read() and SECRET not in json.dumps(P) and SECRET not in page and "91c2" not in page, masked)
    check("5. the page says nothing about masking beside the cells - no note above the table, no Findings line - and the masked values still read <redacted>",
          'class="ui-note' not in page and "A value that reads as a secret" not in page and "with a secret" not in page and "masked" not in page.split('id="cmdTable"')[0]
          and not any("secret" in f["title"] or "mask" in f["title"] for d in (P, Q) for f in d["findings"]) and page.count("&lt;redacted&gt;") == 6
          and f'<td class="ui-cmd" title="/usr/bin/mysql -u exampleapp -p{cl.MASK.replace("<", "&lt;").replace(">", "&gt;")} exampledb -e select 1">' in page, page.count("&lt;redacted&gt;"))
    long_secret = fresh("long", {JOURNAL: f"Oct 12 09:00:05 {HOST} sudo[5101]: exuser01 : TTY=pts/0 ; PWD=/srv/exuser01 ; USER=root ; COMMAND=/usr/bin/example-ctl " + "--flag " * 20 + "--password\n"
                                          f"Oct 12 09:00:05 {HOST} sudo[5101]: exuser01 : (command continued) S3cretValue --run\n"
                                          f"Oct 12 09:00:09 {HOST} audit[5109]: USER_CMD pid=5109 uid=1101 auid=1101 ses=3 msg='cwd=\"/srv/exuser01\" cmd={hexed('/usr/bin/example-ctl --token=S3cretValue')} exe=\"/usr/bin/sudo\" terminal=pts/0 res=failed'\n"})
    L = cl.parse(long_secret)
    check("5. a secret in a continuation line and one in an audit record's hex are masked after the line is put together",
          len(L["rows"]) == 2 and L["rows"][0]["command"] == f"/usr/bin/example-ctl --token={M}" and L["rows"][1]["command"].endswith(f"--flag --password {M} --run") and "S3cretValue" not in json.dumps(L) and L["rows"][0]["result"] == "Failed" and L["masked"] == 2 and not any("secret" in f["title"] or "mask" in f["title"] for f in L["findings"]), [r["command"] for r in L["rows"]])

    print("open logs")
    links = [(r, LINK.match(r["logs"])) for r in P["rows"] if r["logs"]]
    check("6. every row read from a file the Log Viewer lists has a link - that file, else the default, the minute of the line (the end exclusive) - and a row of var/log/cron has none",
          all(m and unquote(m.group(1)) == lv_sos.listed_name(planted, r["file"]) + ",else:default" and m.group(2) == r["when"][:16].replace(" ", "T") and m.group(3) > m.group(2) for r, m in links)
          and {r["file"] for r, _m in links} == {JOURNAL, "var/log/secure"} and all(not r["logs"] for r in P["rows"] if r["file"] == "var/log/cron") and any(r["file"] == "var/log/cron" for r in P["rows"]),
          [(r["file"], r["logs"]) for r, m in links if not m][:3])
    terms = {r["command"][:26]: unquote(m.group(4) or "") for r, m in links if r["source"] != "cron"}
    check("6. the term is the line's process id, an audit event's stamp or a transient unit's name - never a word of the command's arguments",
          terms.get("/usr/bin/systemctl restart") == "4805" and terms.get("su") in ("4821", "4823", "31610") and terms.get("example-probe --target 198") == "1760264980.412:8841"
          and terms.get("/usr/bin/example-reindex -") == "run-r4c1d2e3f5a6b.service" and terms.get("/usr/bin/example-probe --o") == "Started /usr/bin/example-probe"
          and all("," not in t and SECRET not in t for t in terms.values()), terms)
    su_root = next(r for r in P["rows"] if r["source"] == "su" and r["user"] == "exuser01")
    in_secure = next(r for r in T["rows"] if r["file"] == "var/log/secure")
    for label, root, r, n in (("a sudo line", planted, row(P, "/usr/bin/systemctl restart"), 1), ("the masked sudo line", planted, row(P, "/usr/bin/mysql"), 1), ("a pkexec line", planted, row(P, "/usr/bin/example-ctl reload"), 1),
                              ("a su line (its PAM session line shares the pid)", planted, su_root, 2), ("an EXECVE record (with its SYSCALL and CWD records)", planted, row(P, "cat /etc/example"), 3),
                              ("the kernel's audit record (with its SYSCALL record)", planted, row(P, "example-probe --target"), 2), ("a transient unit", planted, row(P, "/usr/bin/example-reindex"), 1),
                              ("a line of var/log/secure (no pid: the minute alone)", twice, in_secure, 1)):
        found = viewer_hits(root, r)
        check(f"6. the Log Viewer's own filter finds {label}: {n} line{'s' if n != 1 else ''} of that minute", len(found) == n and any(r["when"][11:] in str(e.get("timestamp")) for e in found), [(e.get("timestamp"), e.get("process"), e.get("pid")) for e in found])
    check("6. the link is a button of the shared link class with the Log Viewer's tab, and a row without one names its file",
          page.count('class="ui-link" data-tab="log_collection" data-sub-tab="log_viewer"') == len(links) and '<span class="ui-muted" title="The Log Viewer does not list this file">var/log/cron</span>' in page, page.count('class="ui-link"'))

    print("the filters")
    check("7. the selects: the sources found, who ran a command, the accounts commands ran as; the periods counted back from the report",
          P["users"] == ["UID 1101", "apache", "exuser01", "exuser02", "root", "svcuser", "user"] and P["targets"] == ["UID 1101", "exuser03", "root", "svcuser", "user"] and P["periods"] == [7, 30, 90]
          and {r["age"] for r in P["rows"]} == {0, 1, 2, 3} and row(P, "/usr/bin/systemctl restart")["age"] == 0, (P["users"], P["targets"], P["periods"]))
    check("7. each row carries its source, user, target and age for the selects; the Source select shows the counts",
          'data-source="sudo" data-user="exuser01" data-target="exuser03" data-age="0"' in page and '<option value="sudo">sudo (13)</option>' in page and '<option value="90">Last 90 days</option>' in page
          and all(f'id="{i}"' in page for i in ("cmdSearch", "cmdSource", "cmdUser", "cmdTarget", "cmdPeriod", "cmdPageSize", "cmdCount", "cmdCountBottom", "cmdPager")))
    undated = fresh("undated", {JOURNAL: sudo_line + "\n"}, date=None)
    U = cl.parse(undated)
    _s, upage = render(undated)
    check("7. a report without its date: the rows have no age and the Date select is not offered", U["periods"] == [] and U["rows"][0]["age"] is None and 'id="cmdPeriod"' not in upage and 'id="cmdSource"' in upage, U["periods"])
    many = fresh("many", {JOURNAL: "".join(f"Oct 12 {9 + i // 60:02d}:{i % 60:02d}:00 {HOST} CROND[{7000 + i}]: (root) CMD (/usr/bin/example-job --run {i})\n" for i in range(60))})
    saved = cl.ROWS_MAX
    cl.ROWS_MAX = 10
    try:
        N = cl.parse(many)
    finally:
        cl.ROWS_MAX = saved
    check("7. more commands than the page keeps: the newest are listed and the strip says how many the logs hold",
          [r["command"][-2:] for r in N["rows"]] == [str(i) for i in range(59, 49, -1)] and N["total"] == 60 and ("info", "The newest 10 commands are listed") in sev(N)
          and next(f["detail"] for f in N["findings"] if f["title"].startswith("The newest")) == "The logs hold 60.", (len(N["rows"]), N["total"], sev(N)))

    print("the shared pieces")
    tpl = open(os.path.join(BACKEND, "templates/tabs/sosreport_commands.html")).read()
    pkg = open(os.path.join(BACKEND, "templates/tabs/sosreport_packages.html")).read()
    js = open(os.path.join(BACKEND, "static/diagnostics-ui.js")).read()
    src = open(os.path.join(BACKEND, "parsers/sosreport/commands.py")).read()
    check("8. the card's header is the title and the count alone: no list of the files read, in the template or on the page",
          "{{ ui.card_title('Commands', data.rows | length) }}" in tpl and "ui-card-sub" not in tpl and "data.files" not in tpl
          and '<div class="ui-card-title"><span>Commands</span><span class="ui-count-text">138</span></div>' in page and "journalctl_--no-pager, var/log/secure" not in page)
    check("8. the template is on the shared pieces (findings, card title, filter bar, search, rows per page) with no style, colour, Font Awesome, innerHTML or |safe",
          all(s in tpl for s in ("ui.findings(", "ui.card_title(", "ui.filter_bar(", "ui.search(", "ui.rows(", 'class="ui-table"', 'class="ui-cmd"', 'class="ui-pager"'))
          and not re.search(r"<style|style=\"|#[0-9a-fA-F]{6}\b|innerHTML|\bfa[srb]? fa-|\|\s*safe", tpl))
    check("8. the filter-and-page function is one, in diagnostics-ui.js (diagPager.paged): Package Changes and Command Line both call it and neither carries a copy",
          "window.diagPager = { render: render, status: status, windowOf: windowOf, paged: paged };" in js and js.count("function paged(") == 1
          and all("window.diagPager.paged" in t and "function paged" not in t and "diagPager.render(" not in t and "addEventListener" not in t for t in (tpl, pkg)))
    check("8. the command is cut to the cell with the whole value on hover (td.ui-cmd, as System > Scheduled Jobs); the newest first by default; every data column sorts",
          '<td class="ui-cmd" title="{{ r.command }}">{{ r.command }}</td>' in tpl and '<th data-key="when" data-w="text" data-sorted="descending">Time</th>' in tpl
          and re.findall(r'<th data-key="(\w+)"', tpl) == ["when", "user", "target", "source", "command", "result", "tty", "pwd", "host"])
    check("8. the parser carries no markup and reuses the journal line reader, cron's pattern, the audit decoding and the mask word of the other pages",
          not re.search(r"<(div|span|table|button)\b", src) and all(s in src for s in ("log_viewer.parse_journal_line(", "_jobs.RE_LOG_CMD", "sec_selinux.RE_CMD", "sec_selinux.RE_ARG", "from .network_config import MASK, SECRET_KEY", "sc.log_query(")))
finally:
    shutil.rmtree(WORK, ignore_errors=True)

failed = [label for label, ok in results if not ok]
print(f"\n{len(results) - len(failed)} passed, {len(failed)} failed")
sys.exit(1 if failed else 0)
