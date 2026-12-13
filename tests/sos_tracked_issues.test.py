#!/usr/bin/env python3
"""
Security > Tracked Issues of a sosreport (backend/parsers/sosreport/sec_tracked.py, parsers/_tracked/): the selected
public issues, each checked against the report - Affected, Mitigated, Not affected, Can't tell - and the package
rule 'rpm_fixed' with rpm's own version order.

 1. rpmvercmp: rpm's own test table (segments, leading zeros, letters against numbers, '~', '^') and the epoch,
    which decides before the version is looked at.
 2. The synthetic report: the glibc issue is Affected (an older build), the OpenSSL erratum Not affected (the
    package is not installed); the quiet report carries the fixed glibc build: Not affected and one GOOD line.
 3. Made-up reports: the fixed build, a later one, multilib, the epoch from dnf's list and without it, another
    RHEL major release, a host that is not RHEL, no package list, no release file.
 4. The page, the Findings, the Security group page and the Security Checks (their counts are untouched).
 5. The registry, /get_tabs and /load_tab; no text is long.

Hermetic: a temp directory of its own, the Flask test client, no network, nothing outside the venv.
Run with the backend venv's Python: backend/venv/bin/python tests/sos_tracked_issues.test.py
"""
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
from parsers._tracked import catalogue, core, rpmver  # noqa: E402
from parsers.sosreport import _seccheck as sc, sec_checks, sec_tracked as tr, security  # noqa: E402

FAILED = 0
GLIBC, OPENSSL = "CVE-2026-136270", "RHSA-2026:111466"
RAW = ("NoneType", "object is not", "Traceback", "object has no attribute", "KeyError", "TypeError")
WORK = tempfile.mkdtemp(prefix="sos-tracked-")
RHEL9 = "Red Hat Enterprise Linux release 9.9 (Plow)\n"


def check(name, ok, info=""):
    global FAILED
    print(f"{'PASS' if ok else 'FAIL'}: {name}" + (f" | {str(info)[:900]}" if not ok and info else ""))
    if not ok:
        FAILED += 1


def titles(items):
    return [(f["severity"], f["title"]) for f in items]


def summary(obj):
    return {k: v for k, v in obj["_detail"]["summary"]}


def fresh(name, rpms=None, release=RHEL9, files=None):
    """A made-up report: installed-rpms from name-version-release.arch strings, the release file, more files."""
    root = os.path.join(WORK, name)
    shutil.rmtree(root, ignore_errors=True)
    os.makedirs(root)
    all_files = {"version.txt": "sosreport: 4.8.0\n"}
    if rpms is not None:
        all_files["installed-rpms"] = "".join(nvra.ljust(60) + "Thu 01 Oct 2026 08:00:00 AM UTC\n" for nvra in rpms)
    if release:
        all_files["etc/redhat-release"] = release
    all_files.update(files or {})
    for rel, body in all_files.items():
        path = os.path.join(root, rel)
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "w", encoding="utf-8") as fh:
            fh.write(body)
    return root


def results(directory):
    return {entry["id"]: res for entry, res in tr.evaluate(directory)}


def found(res, what):
    return [r["found"] for r in res["evidence"] if r["what"] == what]


# ---------------------------------------------------------------- 1. rpmvercmp and the epoch
TABLE = [("1.0", "1.0", 0), ("1.0", "2.0", -1), ("2.0", "1.0", 1), ("2.0.1", "2.0.1", 0), ("2.0", "2.0.1", -1), ("2.0.1", "2.0", 1), ("2.0.1a", "2.0.1a", 0), ("2.0.1a", "2.0.1", 1), ("2.0.1", "2.0.1a", -1),
         ("5.5p1", "5.5p1", 0), ("5.5p1", "5.5p2", -1), ("5.5p2", "5.5p1", 1), ("5.5p10", "5.5p10", 0), ("5.5p1", "5.5p10", -1), ("5.5p10", "5.5p1", 1), ("10xyz", "10.1xyz", -1), ("10.1xyz", "10xyz", 1),
         ("xyz10", "xyz10", 0), ("xyz10", "xyz10.1", -1), ("xyz10.1", "xyz10", 1), ("xyz.4", "xyz.4", 0), ("xyz.4", "8", -1), ("8", "xyz.4", 1), ("xyz.4", "2", -1), ("2", "xyz.4", 1),
         ("5.5p2", "5.6p1", -1), ("5.6p1", "5.5p2", 1), ("5.6p1", "6.5p1", -1), ("6.5p1", "5.6p1", 1), ("6.0.rc1", "6.0", 1), ("6.0", "6.0.rc1", -1), ("10b2", "10a1", 1), ("10a2", "10b2", -1),
         ("1.0aa", "1.0aa", 0), ("1.0a", "1.0aa", -1), ("1.0aa", "1.0a", 1), ("10.0001", "10.0001", 0), ("10.0001", "10.1", 0), ("10.1", "10.0001", 0), ("10.0001", "10.0039", -1), ("10.0039", "10.0001", 1),
         ("4.999.9", "5.0", -1), ("5.0", "4.999.9", 1), ("20101121", "20101121", 0), ("20101121", "20101122", -1), ("20101122", "20101121", 1), ("2_0", "2_0", 0), ("2.0", "2_0", 0), ("2_0", "2.0", 0),
         ("a", "a", 0), ("a+", "a+", 0), ("a+", "a_", 0), ("a_", "a+", 0), ("+a", "+a", 0), ("+a", "_a", 0), ("_a", "+a", 0), ("+_", "+_", 0), ("_+", "+_", 0), ("_+", "_+", 0), ("+", "_", 0), ("_", "+", 0),
         ("1.0~rc1", "1.0~rc1", 0), ("1.0~rc1", "1.0", -1), ("1.0", "1.0~rc1", 1), ("1.0~rc1", "1.0~rc2", -1), ("1.0~rc2", "1.0~rc1", 1), ("1.0~rc1~git123", "1.0~rc1~git123", 0),
         ("1.0~rc1~git123", "1.0~rc1", -1), ("1.0~rc1", "1.0~rc1~git123", 1),
         ("1.0^", "1.0^", 0), ("1.0^", "1.0", 1), ("1.0", "1.0^", -1), ("1.0^git1", "1.0^git1", 0), ("1.0^git1", "1.0", 1), ("1.0", "1.0^git1", -1), ("1.0^git1", "1.0^git2", -1), ("1.0^git2", "1.0^git1", 1),
         ("1.0^git1", "1.01", -1), ("1.01", "1.0^git1", 1), ("1.0^20160101", "1.0^20160101", 0), ("1.0^20160101", "1.0.1", -1), ("1.0.1", "1.0^20160101", 1),
         ("1.0^20160101^git1", "1.0^20160101^git1", 0), ("1.0^20160102", "1.0^20160101^git1", 1), ("1.0^20160101^git1", "1.0^20160102", -1),
         ("1.0~rc1^git1", "1.0~rc1^git1", 0), ("1.0~rc1^git1", "1.0~rc1", 1), ("1.0~rc1", "1.0~rc1^git1", -1), ("1.0^git1~pre", "1.0^git1~pre", 0), ("1.0^git1", "1.0^git1~pre", 1), ("1.0^git1~pre", "1.0^git1", -1)]
wrong = [(a, b, want, rpmver.vercmp(a, b)) for a, b, want in TABLE if rpmver.vercmp(a, b) != want]
check(f"1. rpmvercmp orders the {len(TABLE)} pairs of rpm's own test table as rpm does (segments, leading zeros, letters against numbers, tilde, caret)", not wrong and len(TABLE) > 85, wrong[:6])
check("1. it is antisymmetric over the table, and odd input does not raise", all(rpmver.vercmp(b, a) == -want for a, b, want in TABLE) and rpmver.vercmp(None, "") == 0 and rpmver.vercmp("é", "1") in (-1, 0, 1))
check("1. the release decides between two builds of one version: 290.el9_9 < 290.el9_9.2 < 291.el9_9, and el9_4 against el9_9 by the first number that differs",
      rpmver.compare("2.34-290.el9_9", "2.34-290.el9_9.2") == -1 and rpmver.compare("2.34-291.el9_9", "2.34-290.el9_9.2") == 1 and rpmver.compare("2.34-100.el9_4.2", "2.34-290.el9_9.2") == -1
      and rpmver.compare("2.34-290.el9_9.2", "0:2.34-290.el9_9.2") == 0)
check("1. the epoch decides before the version: 1:3.5.10 is newer than 3.6.0 and than 0:9.9, older than 2:1.0; no epoch is epoch 0",
      rpmver.compare("1:3.5.10-1.el9_9", "3.6.0-1.el9_9") == 1 and rpmver.compare("0:9.9-1", "1:3.5.10-1.el9_9") == -1 and rpmver.compare("2:1.0-1", "1:3.5.10-1.el9_9") == 1
      and rpmver.compare("0:1.0-1", "1.0-1") == 0 and rpmver.compare("1:3.5.9-1.el9_9", "1:3.5.10-1.el9_9") == -1 and rpmver.compare((1, "3.5.10", "1.el9_9"), "1:3.5.10-1.el9_9") == 0)
check("1. the pieces: epoch:version-release split, the architecture taken off, the text with the epoch only when it is not 0",
      rpmver.split_evr("1:3.5.10-1.el9_9") == (1, "3.5.10", "1.el9_9") and rpmver.split_evr("2.34-290.el9_9.2") == (None, "2.34", "290.el9_9.2") and rpmver.split_evr("1.0") == (None, "1.0", "")
      and rpmver.strip_arch("2.34-100.el9_4.2.x86_64") == ("2.34-100.el9_4.2", "x86_64") and rpmver.strip_arch("38.1.35-2.el9_4.2.noarch")[1] == "noarch" and rpmver.strip_arch("1.0-1.el9") == ("1.0-1.el9", "")
      and rpmver.show(1, "3.5.10", "1.el9_9") == "1:3.5.10-1.el9_9" and rpmver.show(0, "2.34", "290.el9_9.2") == "2.34-290.el9_9.2")
check("1. a version without a release is compared by epoch and version only, as rpm does", rpmver.compare("1:3.5.10", "1:3.5.10-1.el9_9") == 0 and rpmver.compare("1:3.5.9", "1:3.5.10-1.el9_9") == -1)

# ---------------------------------------------------------------- 2. the synthetic reports
planted, quiet = os.path.join(WORK, "planted"), os.path.join(WORK, "quiet")
mock_sosreport.build(planted)
mock_sosreport.build(quiet, quiet=True)
data = tr.parse(planted)
objs = data[""]
fs = tr.findings(planted)
check("2. the page: on the Security group, a row per issue by its id, with no subtitle",
      data["_page"]["tab"] == "security" and data["_page"]["sub_tab"] == "sec_tracked" and data["_page"]["name"] == "ID" and [c["label"] for c in data["_page"]["columns"]] == ["Issue", "Affects", "Severity"]
      and "about" not in data["_page"] and not hasattr(core, "SUBTITLE") and list(objs) == [GLIBC, OPENSSL], data["_page"])
check("2. planted: the glibc issue is Affected - the installed build is older than the fixed one; the OpenSSL erratum is Not affected - openssl-libs is not installed",
      objs[GLIBC]["_state"] == {"kind": "bad", "text": "Affected", "why": "glibc 2.34-100.el9_4.2 is older than the fixed 2.34-290.el9_9.2."}
      and objs[OPENSSL]["_state"] == {"kind": "ok", "text": "Not affected", "why": "openssl-libs is not installed."}, {k: o["_state"] for k, o in objs.items()})
s = summary(objs[GLIBC])
rows = {r[0]: r[1:] for r in objs[GLIBC]["_detail"]["tables"][0]["rows"]}
check("2. the detail: Red Hat's rating with the CVSS score, the erratum as an alias, the public sources; Checked names the release, the fixed build, the installed one and that it is of another minor release",
      s["Severity"] == "Important (Red Hat), CVSS 7.8" and s["Also known as"] == "RHSA-2026:110819" and s["Sources"] == {"list": ["https://access.redhat.com/security/cve/CVE-2026-136270", "https://access.redhat.com/errata/RHSA-2026:110819"]}
      and "See also" not in s and s["Mitigation"] == "" and s["Mitigation source"] == "" and s["Remediation"] == "Update glibc to the fixed build or later." and s["What to run"] == ""
      and rows["Release"] == ["Red Hat Enterprise Linux release 9.4 (Plow)", "etc/redhat-release"] and rows["Fixed build"][0] == "glibc, glibc-common, glibc-minimal-langpack 2.34-290.el9_9.2"
      and rows["Installed"] == ["glibc 2.34-100.el9_4.2 (x86_64): older than the fixed build", "installed-rpms"] and rows["Minor release"][0].startswith("the installed build is of el9_4: an extended-support stream"), (s, rows))
check("2. the Findings: the affected issue once, BAD, linked to the page searched for it; the list is a selection; no GOOD line beside a BAD one",
      titles(fs) == [("bad", "CVE-2026-136270: affected"), ("info", "A selected list, not a vulnerability scan")] and fs[0]["link"] == {"tab": "security", "sub_tab": "sec_tracked", "query": GLIBC}
      and fs[0]["detail"] == "Important. glibc 2.34-100.el9_4.2 is older than the fixed 2.34-290.el9_9.2.", fs)
check("2. the quick action goes to System > Package Changes", [(a["tab"], a["sub_tab"]) for a in objs[GLIBC]["_detail"]["actions"]] == [("system", "packages")])
q = tr.parse(quiet)[""]
check("2. quiet: the fixed glibc build is installed - both Not affected, one GOOD line",
      q[GLIBC]["_state"] == {"kind": "ok", "text": "Not affected", "why": "The fixed build or a later one is installed."} and q[OPENSSL]["_state"]["text"] == "Not affected"
      and titles(tr.findings(quiet)) == [("info", "A selected list, not a vulnerability scan"), ("good", "2 tracked issues: not affected")], ({k: o["_state"] for k, o in q.items()}, titles(tr.findings(quiet))))

# ---------------------------------------------------------------- 3. made-up reports
X = "x86_64"
r = results(fresh("fixed", [f"glibc-2.34-290.el9_9.2.{X}", f"glibc-common-2.34-290.el9_9.2.{X}", f"openssl-libs-3.5.10-1.el9_9.{X}"]))
check("3. exactly the fixed builds: Not affected", [r[k]["verdict"] for k in (GLIBC, OPENSSL)] == ["not_affected", "not_affected"] and found(r[GLIBC], "Installed") == ["glibc 2.34-290.el9_9.2 (x86_64)", "glibc-common 2.34-290.el9_9.2 (x86_64)"], r)
r = results(fresh("later", [f"glibc-2.34-301.el9_10.{X}", f"openssl-libs-3.5.11-2.el9_10.{X}"]))
check("3. later builds of a later minor release: Not affected", [r[k]["verdict"] for k in (GLIBC, OPENSSL)] == ["not_affected", "not_affected"])
r = results(fresh("one-behind", [f"glibc-2.34-290.el9_9.{X}", f"glibc-common-2.34-290.el9_9.2.{X}", f"openssl-libs-3.5.9-1.el9_9.{X}"]))
check("3. one build behind (290.el9_9 against 290.el9_9.2; 3.5.9 against 3.5.10): Affected, the old package named, no note about another minor release",
      r[GLIBC]["verdict"] == "affected" and r[GLIBC]["why"] == "glibc 2.34-290.el9_9 is older than the fixed 2.34-290.el9_9.2." and not found(r[GLIBC], "Minor release")
      and found(r[GLIBC], "Installed") == ["glibc 2.34-290.el9_9 (x86_64): older than the fixed build", "glibc-common 2.34-290.el9_9.2 (x86_64)"]
      and r[OPENSSL]["verdict"] == "affected" and r[OPENSSL]["why"] == "openssl-libs 3.5.9-1.el9_9 is older than the fixed 1:3.5.10-1.el9_9.", r)
r = results(fresh("multilib", [f"glibc-2.34-290.el9_9.2.{X}", "glibc-2.34-289.el9_9.i686"]))
check("3. multilib: the older i686 build beside a fixed x86_64 one is Affected", r[GLIBC]["verdict"] == "affected" and found(r[GLIBC], "Installed") == ["glibc 2.34-290.el9_9.2 (x86_64)", "glibc 2.34-289.el9_9 (i686): older than the fixed build"], r[GLIBC])
r = results(fresh("epoch-assumed", [f"openssl-libs-3.6.0-1.el9_9.{X}"]))
check("3. the epoch is not in installed-rpms: the installed build is taken to have the fixed build's epoch, and the detail says so - 3.6.0 is not older than 1:3.5.10",
      r[OPENSSL]["verdict"] == "not_affected" and found(r[OPENSSL], "Installed") == ["openssl-libs 1:3.6.0-1.el9_9 (x86_64)"] and found(r[OPENSSL], "Epoch") == ["not recorded by sos: taken as 1, the fixed build's"], r[OPENSSL])
dnf = "Installed Packages\nopenssl-libs.x86_64    {}    @rhel-9-for-x86_64-baseos-rpms\nglibc.x86_64    2.34-290.el9_9.2    @rhel-9-for-x86_64-baseos-rpms\n"
r = results(fresh("epoch-dnf", [f"openssl-libs-3.5.10-1.el9_9.{X}", f"glibc-2.34-290.el9_9.2.{X}"], files={"sos_commands/dnf/dnf_list_installed": dnf.format("1:3.5.10-1.el9_9")}))
check("3. the epoch from dnf's list of installed packages: 1:3.5.10-1.el9_9 is the fixed build, nothing assumed", r[OPENSSL]["verdict"] == "not_affected" and not found(r[OPENSSL], "Epoch") and not found(r[GLIBC], "Epoch"), r[OPENSSL])
r = results(fresh("epoch-zero", [f"openssl-libs-3.6.0-1.el9_9.{X}"], files={"sos_commands/dnf/dnf_list_installed": dnf.format("3.6.0-1.el9_9")}))
check("3. dnf lists the build without an epoch (epoch 0): 3.6.0 IS older than 1:3.5.10 - the epoch decides (the bug of comparing versions alone)",
      r[OPENSSL]["verdict"] == "affected" and found(r[OPENSSL], "Installed") == ["openssl-libs 3.6.0-1.el9_9 (x86_64): older than the fixed build"] and not found(r[OPENSSL], "Epoch"), r[OPENSSL])
r = results(fresh("epoch-two", [f"openssl-libs-1.0-1.el9_9.{X}"], files={"sos_commands/dnf/dnf_list_installed": dnf.format("2:1.0-1.el9_9")}))
check("3. a larger epoch wins over any version: 2:1.0 is not older than 1:3.5.10", r[OPENSSL]["verdict"] == "not_affected" and found(r[OPENSSL], "Installed") == ["openssl-libs 2:1.0-1.el9_9 (x86_64)"], r[OPENSSL])
r = results(fresh("rhel8", [f"glibc-2.28-251.el8_10.{X}", f"openssl-libs-1.1.1k-14.el8_10.{X}"], release="Red Hat Enterprise Linux release 8.10 (Ootpa)\n"))
check("3. RHEL 8: can't tell - the entries state a fixed build for RHEL 9 only; never Affected by RHEL 9's build, never a pass",
      all(r[k]["verdict"] == "cant_tell" and r[k]["why"] == "No fixed build is recorded here for RHEL 8." for k in (GLIBC, OPENSSL)) and r[GLIBC]["hint"] == "Run on the host: rpm -q glibc", r)
r = results(fresh("rhel10", [f"glibc-2.39-58.el10_1.{X}"], release="Red Hat Enterprise Linux release 10.1 (Coughlan)\n"))
check("3. RHEL 10: can't tell as well", r[GLIBC]["verdict"] == "cant_tell" and "RHEL 10" in r[GLIBC]["why"])
r = results(fresh("stream", [f"glibc-2.34-100.el9.{X}"], release="CentOS Stream release 9\n"))
check("3. not Red Hat Enterprise Linux (CentOS Stream 9): can't tell - the fixed build is Red Hat's", r[GLIBC]["verdict"] == "cant_tell" and r[GLIBC]["why"] == "Not Red Hat Enterprise Linux: the fixed build is Red Hat's.", r[GLIBC])
r = results(fresh("os-release", [f"glibc-2.34-100.el9_4.{X}"], release="", files={"etc/os-release": 'NAME="Red Hat Enterprise Linux"\nVERSION_ID="9.4"\nID="rhel"\n'}))
check("3. no redhat-release: the release is read from os-release", r[GLIBC]["verdict"] == "affected" and found(r[GLIBC], "Release") == ["major release 9"], r[GLIBC])
r = results(fresh("no-release", [f"glibc-2.34-100.el9_4.{X}"], release=""))
check("3. no release file: can't tell", r[GLIBC]["verdict"] == "cant_tell" and r[GLIBC]["why"] == "The report does not name the release.", r[GLIBC])
nolist = fresh("no-packages")
r = results(nolist)
check("3. no package list: can't tell, with what to run - never a pass, no GOOD line",
      all(r[k]["verdict"] == "cant_tell" and r[k]["why"] == "No package list in this sosreport." for k in (GLIBC, OPENSSL)) and r[OPENSSL]["hint"] == "Run on the host: rpm -qi openssl-libs"
      and titles(tr.findings(nolist)) == [("info", "A selected list, not a vulnerability scan"), ("info", "CVE-2026-136270: can't tell"), ("info", "RHSA-2026:111466: can't tell")]
      and tr.parse(nolist)[""][GLIBC]["_state"] == {"kind": "muted", "text": "Can't tell", "why": "No package list in this sosreport."}, (r, titles(tr.findings(nolist))))
r = results(fresh("odd", ["glibc", "glibc-", f"glibc-é-1.{X}", "-", f"glibc-2.34-290.el9_9.2.{X}"]))
check("3. odd lines of installed-rpms do not raise", r[GLIBC]["verdict"] in ("affected", "not_affected") and not any(w in str(r) for w in RAW), r[GLIBC])

# ---------------------------------------------------------------- 4. the group page and the Security Checks
group = security.parse(planted)
check("4. the Security group page: the page's counts for its card, its line under the page's name and linked to it; the areas are the checks' pages as before",
      group["tracked"] == {"total": 2, "affected": 1, "mitigated": 0, "not_affected": 1, "cant_tell": 0, "badge": "bad"}
      and [(f["severity"], f["title"], f["link"]) for f in group["findings"] if f["title"].startswith("Tracked Issues: ")] == [("bad", "Tracked Issues: CVE-2026-136270: affected", {"tab": "security", "sub_tab": "sec_tracked", "query": GLIBC})]
      and [a["sub_tab"] for a in group["areas"]] == [m.SUB for m in sec_checks.AREA_MODULES] and "sec_tracked" not in [a["sub_tab"] for a in group["areas"]], group["tracked"])
gq = security.parse(quiet)
check("4. quiet: 0 of 2, GOOD, no line", gq["tracked"] == {"total": 2, "affected": 0, "mitigated": 0, "not_affected": 2, "cant_tell": 0, "badge": "good"} and not any("Tracked Issues" in f["title"] for f in gq["findings"]), gq["tracked"])
gn = security.parse(nolist)
check("4. a report that cannot tell any: NO DATA, never GOOD, said once on the group page - with the reason, what to run on the page itself",
      gn["tracked"]["badge"] == "muted" and gn["tracked"]["cant_tell"] == 2
      and [(f["severity"], f["title"], f["detail"], f["link"]) for f in gn["findings"] if f["title"].startswith("Tracked Issues: ")]
      == [("info", "Tracked Issues: 2 issues can't be told from this report", "No package list in this sosreport.", {"tab": "security", "sub_tab": "sec_tracked", "query": ""})], gn["findings"])
check("4. the security checks are untouched: no tracked issue is a check of the catalogue, and no check's page is this one",
      "sec_tracked" not in sc.AREAS and list(sc.AREAS)[-1] == "sec_web" and not any(c["area"] == "sec_tracked" for c in sc.CHECKS.values()) and tr not in sec_checks.AREA_MODULES)

# ---------------------------------------------------------------- 5. the registry, /get_tabs, /load_tab, the texts
reg = lv.PARSERS["sosreport"]["security"]["sub_tabs"]
jsx = open(os.path.join(REPO, "src", "components", "DiagnosticsPage.jsx"), encoding="utf-8").read()
check("5. the registry: Tracked Issues is the last page of Security, after Web Access Logs, on its own parser, with an icon the sidebar maps and no other tab of the group has",
      list(reg)[-2:] == ["sec_web", "sec_tracked"] and reg["sec_tracked"] == {"module": "parsers.sosreport.sec_tracked", "icon": "fas fa-bug", "label": "Tracked Issues"}
      and "'fas fa-bug': Bug," in jsx and [v["icon"] for v in reg.values()].count("fas fa-bug") == 1, list(reg))
app = Flask(__name__, template_folder=os.path.join(BACKEND, "templates"))
app.register_blueprint(lv.log_viewer)
app.secret_key = "sos-tracked-issues-test"
client = app.test_client()
tabs = client.post("/get_tabs", json={"report_type": "sosreport", "directory": planted}).get_json()["tabs"]
check("5. /get_tabs lists it last in the Security group", [s["label"] for s in next(t["sub_tabs"] for t in tabs if t["tab_name"] == "security")][-2:] == ["Web Access Logs", "Tracked Issues"])


def page(directory, sub="sec_tracked"):
    payload = {"report_type": "sosreport", "tab": "security", "directory": directory}
    if sub:
        payload["sub_tab"] = sub
    return client.post("/load_tab", json=payload).get_json().get("html", "")


html = page(planted)
tpl = open(os.path.join(BACKEND, "templates", "tabs", "sosreport_sec_tracked.html"), encoding="utf-8").read()
check("5. /load_tab: the shared page - no subtitle note between the Findings strip and the list, the two selects and Only affected, the issues as data",
      'class="ui-note"' not in html and "checked against this report" not in html and html.index('class="ui-findings"') < html.index('id="kindListPanel"')
      and 'data-kind-facet="severity"' in html and 'data-kind-facet="result"' in html and ">Only affected</label>" in html and '"CVE-2026-136270"' in html and '"RHSA-2026:111466"' in html, html[:400])
check("5. the template is the shared page's two lines: no markup, style or script of its own", tpl.endswith('{% import "tabs/_kinds.html" as kinds %}\n{{ kinds.page(data, findings) }}\n') and not re.search(r"<style|<script|style=", tpl))
check("5. another shared page shows no subtitle note either", 'class="ui-note"' not in page(planted, "sec_web"))
overview = page(planted, None)
card = overview[overview.index('data-card="sec_tracked"'):][:900]
check("5. the group page: the Tracked Issues card in the pages' grid - BAD, 1 of 2, the counts, Open - and the finding",
      overview.index('id="sosSecurityAreas"') < overview.index('data-card="sec_tracked"') and ">BAD<" in card and ">1 of 2</div>" in card and "1 not affected, 0 mitigated, 0 can't tell." in card
      and 'data-sub-tab="sec_tracked"' in card and "Tracked Issues: CVE-2026-136270: affected" in overview, card)
qcard = page(quiet, None)
qcard = qcard[qcard.index('data-card="sec_tracked"'):][:500]
check("5. ... quiet: GOOD, 0 of 2", ">GOOD<" in qcard and ">0 of 2</div>" in qcard, qcard)
check("5. /load_tab over the made-up reports never shows a raw error", not any(w in page(os.path.join(WORK, n)) for n in ("no-packages", "odd", "rhel8", "stream") for w in RAW))
every = [f for d in (planted, quiet, nolist, os.path.join(WORK, "rhel8"), os.path.join(WORK, "stream"), os.path.join(WORK, "one-behind")) for f in tr.findings(d)]
check("5. no text of the page is long: a title at most 12 words, a detail at most 20; the entries' texts within the catalogue's limits",
      all(len(f["title"].split()) <= 12 and len(f["detail"].split()) <= 20 for f in every)
      and all(len(e["title"].split()) <= 12 and len(e["summary"].split()) <= 40 and len(e["hint"].split()) <= 20 and len(e["fix"].split()) <= 20 for e in catalogue.ENTRIES), [f for f in every if len(f["detail"].split()) > 20])
check("5. every rule the catalogue names for a sosreport has its function here", all(e["detect"]["rule"] in tr.RULES for e in core.entries_for("sosreport")) and set(tr.RULES) <= set(catalogue.RULES))
check("5. the fixed builds are the ones docs/security/urgent-updates.md states from Red Hat's public errata, epoch included",
      all(x in open(os.path.join(REPO, "docs", "security", "urgent-updates.md"), encoding="utf-8").read() for x in ("glibc / glibc-common / glibc-minimal-langpack 2.34-290.el9_9", "RHSA-2026:110819", "openssl-libs-1:3.5.10-1.el9_9", "RHSA-2026:111466"))
      and [f["evr"] for e in core.entries_for("sosreport") for f in e["detect"]["fixed"]] == ["0:2.34-290.el9_9.2", "1:3.5.10-1.el9_9"])

# ---------------------------------------------------------------- 6. signs of exploitation: a link to the Log Viewer (a made-up entry: no real one names a sign)
check("6. no package entry of the catalogue has signs: their public sources name no observable sign, so none is invented", not any(e.get("signs") for e in core.entries_for("sosreport")))
made = dict(next(e for e in catalogue.ENTRIES if e["id"] == GLIBC), id="CVE-2026-100001", aliases=[], signs="Look for the made-up helper failing in the secure log.",
            signs_link={"logs": {"sources": ["secure*", "messages*", "audit/audit.log*"], "term": "example-helper"}}, signs_source="https://access.redhat.com/security/cve/CVE-2026-100001")
kept = core.ENTRIES
core.ENTRIES = [made]
try:
    mo = tr.parse(planted)[""]["CVE-2026-100001"]
    mq = tr.parse(quiet)[""]["CVE-2026-100001"]
finally:
    core.ENTRIES = kept
srow = next(t for t in mo["_detail"]["tables"] if t["title"] == "Signs to look for")["rows"][0]
check("6. the sign's row: the line, a link to Log Collection > Log Viewer with the entry's logs selected and its term searched (the viewer's sources/q grammar), the note, the source",
      srow[0] == "Look for the made-up helper failing in the secure log."
      and srow[1] == {"link": {"text": "Open the Log Viewer", "tab": "log_collection", "sub_tab": "log_viewer", "query": "sources=secure%2A%2Cmessages%2A%2Caudit%2Faudit.log%2A%2Celse%3Adefault&q=example-helper",
                               "title": "Log Collection > Log Viewer: secure*, messages*, audit/audit.log*, searched for example-helper"}}
      and srow[1]["link"]["query"] == sc.log_query(["secure*", "messages*", "audit/audit.log*"], "example-helper")
      and srow[2] == "A match is a possible sign, not proof. No match is not a clean result." and srow[3] == "https://access.redhat.com/security/cve/CVE-2026-100001", srow)
check("6. the verdict is the package's, with or without the sign; a host that is Not affected shows no sign row",
      mo["_state"]["text"] == "Affected" and mq["_state"]["text"] == "Not affected" and not any(t["title"] == "Signs to look for" for t in mq["_detail"]["tables"]))

shutil.rmtree(WORK, ignore_errors=True)
print(f"\n{'FAILED' if FAILED else 'All checks passed'} ({FAILED} failed)")
sys.exit(1 if FAILED else 0)
