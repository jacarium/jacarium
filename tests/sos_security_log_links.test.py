#!/usr/bin/env python3
"""
A Security check's link to the Log Viewer opens the log the check read, not the journal the viewer selects by itself.

THE BUG: "Open the audit log" (SELinux & Audit, A11) opened Log Collection > Log Viewer with the journal selected
and searched it for "type=EXECVE": nothing was found. Two faults: the link named no file, and the term was the raw
record's - the viewer shows an audit record as "[EXECVE] argc=2 a0=...", which is the text its search reads.

THE FIX: every such link is the viewer's cross-link (diagnostics-ui.js diagLogView.applyQuery),
"sources=<names>,else:default[&q=<term>]": the files by the names the viewer lists them under, * for the rotations
("audit/audit.log*"), "else:default" for a report that holds none of them (the viewer's own selection, with a note),
and a term the viewer's search matches (a bare record type).

 1. The grammar: sc.log_query / log_action / log_link.
 2. Every Security action and item link to the Log Viewer is such a link: the audit checks to audit/audit.log*, the
    Logins checks to secure* / auth.log*, the mail log, the web checks to the access logs the scan read.
 3. The planted mock: each link's sources name at least one log the viewer lists, and its term finds lines there
    (the viewer's own filter: any of the comma-separated terms in "host process message", case ignored).
 4. The viewer lists the authentication log, the mail log and the access logs with their rotations, not the
    compressed ones; an access log is read (the common and the combined format, a virtual host first), the level is
    the answer's.
 5. An audit log written with log_format = ENRICHED (the interpreted fields after \\x1d) gives the same results as
    the RAW one: every A check and L6.

Needs the backend venv (the parsers import Flask's siblings); run-all.sh picks it up as a .test.py. Every name and
address is made up.
"""
import json
import os
import re
import shutil
import sys
import tempfile
from datetime import datetime
from urllib.parse import unquote

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.abspath(os.path.join(HERE, ".."))
sys.path.insert(0, os.path.join(REPO, "backend"))
sys.path.insert(0, os.path.join(HERE, "fixtures", "diagnostics-mock"))

import mock_sosreport  # noqa: E402
from parsers.sosreport import _seccheck as sc  # noqa: E402
from parsers.sosreport import log_viewer as lv  # noqa: E402
from parsers.sosreport import sec_checks, sec_logins, sec_selinux, sec_web  # noqa: E402

WORK = tempfile.mkdtemp(prefix="diag-sos-security-log-links-")
results = []
QUERY = re.compile(r"^sources=([^&]*)(?:&q=(.*))?$")
AUDIT_CHECKS = ("A2", "A5", "A6", "A7", "A8", "A9", "A11", "A12", "A13", "A14", "A15")


def check(label, ok, detail=""):
    results.append((label, bool(ok)))
    print(("  ok    " if ok else "  FAIL  ") + label + (f": {str(detail)[:1600]}" if detail and not ok else ""))


def split(query):
    """(the sources a link names, whether it falls back to the default, its term) - the viewer's reading of it."""
    m = QUERY.match(query or "")
    if not m:
        return None, False, None
    named = [s.strip() for s in unquote(m.group(1)).split(",") if s.strip()]
    return [s for s in named if not s.startswith("else:")], named[-1:] == ["else:default"], unquote(m.group(2) or "")


def glob(name):
    """A source name as the viewer matches it: * is any run of characters, the rest literal, over the whole name."""
    return re.compile("^" + ".*".join(re.escape(part) for part in name.split("*")) + "$")


def matched(sources, listed):
    return [n for n in listed if any(glob(s).match(n) for s in sources)]


def hits(root, paths, term):
    """The number of entries of `paths` the viewer's filter keeps for `term`, and the number read."""
    res = lv.parse_date_range(root, "2026-01-01", "2026-12-31", paths, limit=1000000)
    entries = res.get("log_entries") or []
    terms = [t.strip().lower() for t in term.split(",") if t.strip()]
    text = lambda e: f"{e.get('hostname', '')} {e.get('process', '')} {e.get('message', '')}".lower()   # noqa: E731
    return sum(1 for e in entries if not terms or any(t in text(e) for t in terms)), len(entries)


def enrich(line):
    """An audit record as auditd writes it with log_format = ENRICHED: the record, \\x1d, the interpreted fields in
    upper case (ARCH= SYSCALL= for a system call, the names of every uid and gid field)."""
    if not line.startswith("type="):
        return line
    extra = []
    if line.startswith("type=SYSCALL "):
        call = re.search(r"\bsyscall=(\d+)", line)
        extra += ["ARCH=x86_64"] + ([f"SYSCALL={ {'59': 'execve', '313': 'finit_module', '227': 'clock_settime', '257': 'openat'}.get(call.group(1), 'unknown-syscall(' + call.group(1) + ')')}"] if call else [])
    for field in ("auid", "uid", "gid", "euid", "suid", "fsuid", "egid", "sgid", "fsgid", "ouid", "ogid"):
        found = re.search(r"(?<![\w=])" + field + r"=(\d+)", line)
        if found:
            extra.append(f'{field.upper()}="{ {"0": "root", "1000": "alice", "4294967295": "unset"}.get(found.group(1), "unknown(" + found.group(1) + ")")}"')
    return line + "\x1d" + " ".join(extra) if extra else line


try:
    print("1. the grammar")
    check("1. log_query: the names joined, else:default last, the term after &q=, every value URI-encoded",
          sc.log_query(("audit/audit.log*",), "EXECVE") == "sources=audit%2Faudit.log%2A%2Celse%3Adefault&q=EXECVE"
          and sc.log_query(("secure*", "auth.log*"), "Failed password") == "sources=secure%2A%2Cauth.log%2A%2Celse%3Adefault&q=Failed%20password"
          and sc.log_query(("maillog",)) == "sources=maillog%2Celse%3Adefault", sc.log_query(("audit/audit.log*",), "EXECVE"))
    check("1. a name is listed once, a name with a comma (the list's separator) is left out; a term with & or = stays one term",
          split(sc.log_query(("a.log", "a.log", "b,c.log"), "key=x&y")) == (["a.log"], True, "key=x&y"), sc.log_query(("a.log", "a.log", "b,c.log"), "key=x&y"))
    check("1. log_source: a report file by the name the viewer lists it under (its path under var/log)",
          sc.log_source("var/log/httpd/access_log") == "httpd/access_log" and sc.log_source("var/log/secure") == "secure" and sc.log_source("sos_strings/x") == "sos_strings/x")
    act = sc.log_action("Open the audit log", sc.AUDIT_LOG, "EXECVE", "the audit log and its rotated files")
    link = sc.log_link("203.0.113.50", ["httpd/access_log"], "203.0.113.50", "the web access logs")["link"]
    check("1. log_action / log_link: the Log Viewer's tab, the query, a title that names the log and the term",
          act == {"label": "Open the audit log", "tab": "log_collection", "sub_tab": "log_viewer", "query": "sources=audit%2Faudit.log%2A%2Celse%3Adefault&q=EXECVE", "title": "Log Collection > Log Viewer: the audit log and its rotated files, searched for EXECVE"}
          and link["sub_tab"] == "log_viewer" and link["tab"] == "log_collection" and link["text"] == "203.0.113.50" and link["query"] == "sources=httpd%2Faccess_log%2Celse%3Adefault&q=203.0.113.50", (act, link))

    print("2. every link of a Security check to the Log Viewer names its log")
    acts = sec_checks.actions()
    viewer = {cid: [a for a in al if a.get("sub_tab") == "log_viewer"] for cid, al in acts.items()}
    viewer = {cid: al for cid, al in viewer.items() if al}
    bare = [(cid, a["query"]) for cid, al in viewer.items() for a in al if split(a["query"])[0] is None or not split(a["query"])[1] or not split(a["query"])[0]]
    check("2. no action opens the Log Viewer with a bare term: each is sources=<files>,else:default", not bare and len(viewer) >= 17, bare or sorted(viewer))
    check("2. the audit checks (A2, A5-A9, A11-A15) open audit/audit.log* - the log and its rotations - under 'Open the audit log'",
          all(cid in viewer and [(a["label"], split(a["query"])[0]) for a in viewer[cid]] == [("Open the audit log", ["audit/audit.log*"])] for cid in AUDIT_CHECKS), {c: viewer.get(c) for c in AUDIT_CHECKS})
    terms = {cid: split(viewer[cid][0]["query"])[2] for cid in AUDIT_CHECKS}
    check("2. their terms are bare record types (the viewer shows '[EXECVE] ...': 'type=EXECVE' is in no line it searches)",
          terms == {"A2": "avc", "A5": "ANOM_", "A6": "USER_AUTH,USER_LOGIN", "A7": "CONFIG_CHANGE", "A8": "MAC_STATUS", "A9": "PATH", "A11": "EXECVE", "A12": "KERN_MODULE", "A13": "TIME_", "A14": "key=", "A15": "DAEMON_"}
          and not any("type=" in a["query"] or "type%3D" in a["query"] for al in viewer.values() for a in al), terms)
    by_label = lambda cid: {a["label"]: split(a["query"]) for a in viewer[cid]}   # noqa: E731
    check("2. Logins: L11, L12, L13 open the secure log (auth.log on Debian); L6 the secure log and the audit log; L14 the secure log and the mail log",
          all(by_label(cid)["Open the secure log"][0] == ["secure*", "auth.log*"] for cid in ("L6", "L11", "L12", "L13", "L14"))
          and by_label("L6")["Open the audit log"] == (["audit/audit.log*"], True, "ADD_USER,DEL_USER,USER_MGMT,ADD_GROUP,DEL_GROUP,GRP_MGMT")
          and by_label("L14")["Open the mail log"] == (["maillog*", "mail.log*"], True, "auth failed,authentication failed")
          and [by_label(c)["Open the secure log"][2] for c in ("L11", "L12", "L13", "L14")] == ["Failed password", "Invalid user", "pam_faillock", "authentication failure"], {c: by_label(c) for c in ("L6", "L11", "L12", "L13", "L14")})
    check("2. Web Access Logs: W1 and W2 open the access logs of httpd, apache2, nginx and HAProxy, rotations included",
          all(by_label(cid) == {"Open the access logs": (["httpd*/*access_log*", "apache2/*access.log*", "nginx/*access.log*", "haproxy.log*"], True, "")} for cid in ("W1", "W2")), by_label("W1"))

    print("3. the planted mock: the files are listed and the terms find lines")
    planted = os.path.join(WORK, "planted")
    mock_sosreport.build(planted)
    listing = lv.parse(planted)
    paths = {log["name"]: log["path"] for log in listing["available_logs"]}
    default = [log["name"] for log in listing["available_logs"] if log["type"] == "system"]
    report = []
    for cid in sorted(viewer):
        for a in viewer[cid]:
            sources, _else, term = split(a["query"])
            files = matched(sources, paths)
            n, total = hits(planted, [paths[f] for f in files], term) if files else (0, 0)
            report.append((cid, a["label"], files, term, n, total))
    check("3. every action's sources name a log the viewer lists, none of them the journal", all(files and not set(files) & set(default) for _c, _l, files, _t, _n, _all in report), [(r[0], r[1], r[2]) for r in report if not r[2]])
    check("3. every action's term finds lines in those files with the viewer's own filter (A11: EXECVE in audit/audit.log)",
          all(n > 0 for *_x, n, _all in report) and [(files, n > 0) for cid, _l, files, _t, n, _all in report if cid == "A11"] == [(["audit/audit.log"], True)], [(r[0], r[1], r[3], r[4], r[5]) for r in report])
    audit_path = [paths["audit/audit.log"]]
    check("3. the old terms find nothing where the new ones do: 'type=EXECVE' 0 lines, 'EXECVE' some; in the journal neither",
          hits(planted, audit_path, "type=EXECVE")[0] == 0 and hits(planted, audit_path, "EXECVE")[0] > 0 and hits(planted, [paths[default[0]]], "EXECVE")[0] == 0,
          (hits(planted, audit_path, "type=EXECVE"), hits(planted, audit_path, "EXECVE"), hits(planted, [paths[default[0]]], "EXECVE")))
    items = {cid: r for cid, r in ((r["id"], r) for r in sec_web.evaluate(planted))}
    w_links = [i["link"]["link"] for cid in ("W1", "W2") for i in items[cid]["items"]]
    l14 = [i["link"]["link"] for r in sec_logins.evaluate(planted) if r["id"] == "L14" for i in r["items"] if i["link"]]
    read = ["httpd/access_log", "httpd/ssl_access_log", "nginx/access.log"]
    check("3. an item of W1, W2 and of L14 (web) links to the access logs the scan read, searched for the client: each finds that client's lines",
          w_links and l14 and all(split(k["query"])[0] == read and split(k["query"])[1] and split(k["query"])[2] == k["text"] and hits(planted, [paths[f] for f in read], k["text"])[0] > 0 for k in w_links + l14), (w_links + l14)[:3])

    print("4. the viewer lists the logs the links name, and reads an access log")
    check("4. the mock: secure, maillog and the three access logs are listed (they do not end in .log), each once, after the journal",
          all(n in paths for n in ("secure", "maillog", "httpd/access_log", "httpd/ssl_access_log", "nginx/access.log", "audit/audit.log")) and len(paths) == len(listing["available_logs"]) and listing["available_logs"][0]["type"] == "system"
          and "messages" not in paths and "cron" not in paths and "httpd/error_log" not in paths, sorted(paths))
    rot = os.path.join(WORK, "rotated")
    for rel, body in (("version.txt", "sosreport: 4.7.0\n"), ("var/log/secure", "Oct 12 05:00:00 web-01 sshd[1]: Failed password for root from 203.0.113.9 port 1 ssh2\n"), ("var/log/secure-20261005", "Oct  4 05:00:00 web-01 sshd[1]: x\n"),
                      ("var/log/secure.1", "Oct  3 05:00:00 web-01 sshd[1]: x\n"), ("var/log/secure-20260928.gz", "not text"), ("var/log/maillog-20261005", "Oct  4 05:00:00 web-01 postfix[1]: x\n"), ("var/log/auth.log.1", "Oct  3 05:00:00 web-01 sshd[1]: x\n"),
                      ("var/log/httpd/access_log-20261005", '203.0.113.9 - - [04/Oct/2026:03:05:00 +0000] "GET / HTTP/1.1" 200 1 "-" "x"\n'), ("var/log/httpd/access_log.xz", "not text"), ("var/log/httpd/error_log", "[Mon Oct 12 03:05:00.1 2026] [core:error] x\n"),
                      ("var/log/apache2/other_vhosts_access.log.1", 'shop.example.test:443 203.0.113.9 - - [04/Oct/2026:03:05:00 +0000] "GET / HTTP/1.1" 200 1 "-" "x"\n'), ("var/log/audit/audit.log", "type=EXECVE msg=audit(1791774300.1:1): argc=1 a0=\"id\"\n"),
                      ("var/log/audit/audit.log.1", "type=EXECVE msg=audit(1791774200.1:1): argc=1 a0=\"id\"\n"), ("var/log/audit/audit.log.3", "type=EXECVE msg=audit(1791774100.1:1): argc=1 a0=\"id\"\n"), ("var/log/messages", "Oct 12 05:00:00 web-01 x[1]: x\n"), ("var/log/insecure", "x\n")):
        p = os.path.join(rot, rel)
        os.makedirs(os.path.dirname(p), exist_ok=True)
        with open(p, "w") as f:
            f.write(body)
    rotated = sorted(log["name"] for log in lv.parse(rot)["available_logs"])
    check("4. rotations are listed (secure-20261005, secure.1, maillog-20261005, access_log-20261005, auth.log.1), compressed ones and other files (messages, error_log, insecure) are not",
          rotated == sorted(["secure", "secure-20261005", "secure.1", "maillog-20261005", "auth.log.1", "httpd/access_log-20261005", "apache2/other_vhosts_access.log.1", "audit/audit.log", "audit/audit.log.1"]), rotated)
    check("4. 'audit/audit.log*' is the log and the rotations the viewer lists; 'secure*' the secure log and its rotations, not 'insecure'",
          sorted(matched(["audit/audit.log*"], rotated)) == ["audit/audit.log", "audit/audit.log.1"] and sorted(matched(["secure*", "auth.log*"], rotated + ["insecure"])) == ["auth.log.1", "secure", "secure-20261005", "secure.1"], matched(["secure*"], rotated))
    acc = os.path.join(rot, "var/log/httpd/access_log")
    with open(acc, "w") as f:
        f.write('203.0.113.9 - - [12/Oct/2026:03:05:00 +0000] "GET / HTTP/1.1" 200 1843 "-" "example-client/1.0"\n'
                '203.0.113.9 - alice [12/Oct/2026:03:05:10 +0200] "POST /login HTTP/1.1" 401 12\n'
                'shop.example.test:443 198.51.100.7 - - [12/Oct/2026:03:06:00 +0000] "GET /x HTTP/1.1" 503 0 "-" "example-client/1.0"\n'
                'a line of the site\'s own format\n'
                '203.0.113.9 - - [99/Foo/2026:03:05:00 +0000] "GET / HTTP/1.1" 200 1 "-" "x"\n')
    parser = lv.get_parser_for_file(acc)
    entries = parser.parse_entries(acc, None, None)
    check("4. an access log is read by its own parser: the combined, the common and the vhost form are entries, other lines are not; the time as written, the level the answer's (200 info, 401 warning, 503 error), the process the server's directory, the message the line",
          type(parser).__name__ == "AccessLogParser" and [(e["line_number"], e["timestamp_obj"], e["severity"], e["process"]) for e in entries] == [(1, "2026-10-12T03:05:00", "info", "httpd"), (2, "2026-10-12T03:05:10", "warning", "httpd"), (3, "2026-10-12T03:06:00", "error", "httpd")]
          and entries[0]["message"].startswith("203.0.113.9 - - [12/Oct/2026:03:05:00 +0000]") and entries[0]["hostname"] == "" and entries[0]["issues"] == [], entries)
    check("4. its date range is its first and last line's; a range leaves the lines outside out; a file another parser takes stays that parser's (audit.log, a journal, secure)",
          parser.extract_date_range(acc)[:2] == (datetime(2026, 10, 12, 3, 5, 0), datetime(2026, 10, 12, 3, 6, 0)) and len(parser.parse_entries(acc, datetime(2026, 10, 12, 3, 5, 5), datetime(2026, 10, 12, 3, 5, 30))) == 1
          and type(lv.get_parser_for_file(os.path.join(rot, "var/log/audit/audit.log"))).__name__ == "AuditLogParser" and type(lv.get_parser_for_file(os.path.join(rot, "var/log/secure"))).__name__ == "JournalctlParser",
          parser.extract_date_range(acc))

    print("5. an ENRICHED audit log")
    enriched = os.path.join(WORK, "enriched")
    shutil.copytree(planted, enriched, symlinks=True)
    audit_log = os.path.join(enriched, "var/log/audit/audit.log")
    with open(audit_log) as f:
        raw = f.read().splitlines()
    with open(audit_log, "w") as f:
        f.write("\n".join(enrich(line) for line in raw) + "\n")
    marked = sum(1 for line in open(audit_log) if "\x1d" in line)

    def judged(root):
        return {r["id"]: json.dumps(r, sort_keys=True, default=str) for mod in (sec_selinux, sec_logins) for r in mod.evaluate(root) if r["id"].startswith("A") or r["id"] == "L6"}
    a, b = judged(planted), judged(enriched)
    differ = [cid for cid in a if a[cid] != b.get(cid)]
    check(f"5. {marked} of {len(raw)} records carry the interpreted fields (SYSCALL=execve AUID=\"alice\" UID=\"root\" ...): A1-A15 and L6 are the same as from the RAW log, to the letter",
          marked > 100 and len(a) == 16 and not differ, [(cid, a[cid][:300], b.get(cid, "")[:300]) for cid in differ[:2]])
    check("5. the viewer reads the ENRICHED log too: the same number of entries; EXECVE finds the EXECVE records and, with them, the system calls the log now names (SYSCALL=execve)",
          hits(enriched, [audit_log], "EXECVE")[0] > hits(planted, audit_path, "EXECVE")[0] > 0 and hits(enriched, [audit_log], "")[1] == hits(planted, audit_path, "")[1], hits(enriched, [audit_log], "EXECVE"))
finally:
    shutil.rmtree(WORK, ignore_errors=True)

failed_checks = [label for label, ok in results if not ok]
print(f"\n{len(results) - len(failed_checks)}/{len(results)} checks passed")
sys.exit(1 if failed_checks else 0)
