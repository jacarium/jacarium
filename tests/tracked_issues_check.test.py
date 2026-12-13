#!/usr/bin/env python3
"""
Guards scripts/tracked-issues-check.py - the check that keeps the Tracked Issues catalogue
(backend/parsers/_tracked/catalogue.py) public, short, in our own words and sourced (docs/tracked-issues.md).

 1. The repository's catalogue passes (so an entry that breaks a rule fails the suite).
 2. A good made-up entry passes; each bad variant of it fails, for the right reason and with its fix on the line.
 3. The copy guard: a text that repeats 12 consecutive words of a phrases file fails; a paraphrase passes.
 4. The catalogue is data: a .py with an import or a call is refused, and never run.
 5. The rules are written down: the catalogue's header and docs/tracked-issues.md.
 6. scripts/release.cjs runs the check before it tags: a bad catalogue stops the tag, the skip flag bypasses it.

Nothing here is real: the bad entries are assembled from fragments at run time, so this file itself passes the
privacy scan and holds no vendor text. Hermetic: a temp directory of its own, no network.
Run:  python3 tests/tracked_issues_check.test.py
"""
import copy
import json
import os
import shutil
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.abspath(os.path.join(HERE, ".."))
SCRIPT = os.path.join(REPO, "scripts", "tracked-issues-check.py")
CATALOGUE = os.path.join(REPO, "backend", "parsers", "_tracked", "catalogue.py")
FAILED = 0
WORK = tempfile.mkdtemp(prefix="tracked-issues-check-")


def check(name, ok, info=""):
    global FAILED
    print(f"{'PASS' if ok else 'FAIL'}: {name}" + (f" | {str(info)[:900]}" if not ok and info else ""))
    if not ok:
        FAILED += 1


def run(*args):
    r = subprocess.run([sys.executable, "-I", SCRIPT, *args], capture_output=True, text=True, cwd=REPO)
    return r.returncode, r.stdout + r.stderr


def J(*parts):
    return "".join(parts)


GOOD = {
    "id": "CVE-2026-100001", "aliases": ["RHSA-2026:100001"], "reports": ["sosreport"], "title": "A made-up package issue", "product": "example-package on Red Hat Enterprise Linux 9",
    "severity": "Moderate", "rated_by": "Red Hat", "summary": "A made-up issue of the test. It lets a local user read one file.",
    "sources": ["https://access.redhat.com/security/cve/CVE-2026-100001"],
    "detect": {"rule": "rpm_fixed", "fixed": [{"rhel": 9, "packages": ["example-package"], "evr": "0:1.0-2.el9"}]},
    "mitigations": [{"key": "off", "text": "The service is turned off."}],
    "signs": "Look for the made-up helper failing in the secure log.", "signs_link": {"logs": {"sources": ["secure*", "audit/audit.log*"], "term": "example-helper"}},
    "signs_source": "https://access.redhat.com/security/cve/CVE-2026-100001",
    "mitigation": "Per RHSA-2026:100001: turn the example service off.", "mitigation_source": "https://access.redhat.com/errata/RHSA-2026:100001", "fix": "Update example-package to the fixed build.", "hint": "Run on the host: rpm -q example-package",
    "hints": {"release": "Run on the host: cat /etc/redhat-release"},
}
RULES = ["rpm_fixed", "eso_olm_classic"]


def catalogue(entries, name):
    path = os.path.join(WORK, name + ".json")
    with open(path, "w", encoding="utf-8") as fh:
        json.dump({"rules": RULES, "entries": entries}, fh)
    return path


def variant(**changes):
    e = copy.deepcopy(GOOD)
    for key, value in changes.items():
        if value is None:
            e.pop(key, None)
        else:
            e[key] = value
    return e


def lines_of(out, rule):
    return [ln for ln in out.splitlines() if ln.startswith("FAIL ") and f"[{rule}]" in ln]


# ---------------------------------------------------------------- 1. the repository's catalogue
code, out = run()
check("the repository's catalogue passes every rule", code == 0 and "tracked-issues-check: OK - " in out and "0 problem(s)" in out, out[-900:])
sys.path.insert(0, os.path.join(REPO, "backend"))
from parsers._tracked import catalogue as real  # noqa: E402
check("... and it is the catalogue the pages read: every entry counted, every rule known",
      f"OK - {len(real.ENTRIES)} entr" in out and all(e["detect"]["rule"] in real.RULES for e in real.ENTRIES) and len({e["id"] for e in real.ENTRIES}) == len(real.ENTRIES), out[-300:])
check("every real entry cites a public source; no KCS or subscriber page is anywhere in the catalogue, and no entry has a see_also",
      all(e["sources"] for e in real.ENTRIES) and not any(x in str(real.ENTRIES) for x in ("/solutions", "/articles", "/kb/")) and not any("see_also" in e for e in real.ENTRIES))

# ---------------------------------------------------------------- 2. a good entry, and each bad variant
code, out = run("--catalogue", catalogue([GOOD], "good"))
check("a good made-up entry passes", code == 0 and "OK - 1 entry, 0 problem(s)" in out, out)
code, out = run("--catalogue", catalogue([dict({k: v for k, v in GOOD.items() if k != "mitigation_source"}, mitigation="No public mitigation yet."),
                                          dict({k: v for k, v in GOOD.items() if k not in ("mitigation", "mitigation_source")}, id="CVE-2026-100003", aliases=[])], "good-mitigation"))
check("the mitigation line is optional: none at all passes, and the fixed sentence 'No public mitigation yet.' needs no source", code == 0 and "OK - 2 entries, 0 problem(s)" in out, out)
code, out = run("--catalogue", catalogue([dict({k: v for k, v in GOOD.items() if k != "signs_source"}, signs_generic=True),
                                          dict({k: v for k, v in GOOD.items() if not k.startswith("signs")}, id="CVE-2026-100003", aliases=[], mitigation="No public mitigation yet."),
                                          dict(GOOD, id="CVE-2026-100004", aliases=[], mitigation="Per CVE-2026-100004: turn the example service off.", reports=["mustgather"], detect={"rule": "eso_olm_classic"},
                                               signs_link={"audit": {"resource": ["secretstores"], "verbs": ["create", "update", "patch"], "user": ["alice"]}})], "good-signs"))
check("signs are optional: none passes, a generic sign needs no source, an Audit link with known filters passes", code == 0 and "OK - 3 entries, 0 problem(s)" in out, out)

long_words = " ".join(["word"] * 13)
kcs = J("https://access.redhat.com/", "solutions/", "100001")
real_ip = J("10", ".20", ".30", ".40")
real_host = J("db01.", "corp-", "prod", ".com")
email = J("someone", "@", "corp-mail", ".", "not-an-example", ".com")
BAD = [
    ("a required field is missing", variant(summary=None), "fields", "`summary` is missing"),
    ("an unknown field", variant(notes="x"), "fields", "`notes` is not a field"),
    ("an unknown report type", variant(reports=["crashdump"]), "fields", "`reports` must name"),
    ("an unknown severity", variant(severity="Severe"), "fields", "`severity` must be one of"),
    ("an unknown rule", variant(detect={"rule": "guess"}), "fields", "is not one of RULES"),
    ("an id of no known format", variant(id="VULN-1"), "id", "is no known id format"),
    ("an alias of no known format", variant(aliases=["CVE-26-1"]), "id", "the alias"),
    ("no source", variant(sources=[]), "sources", "no public source is cited"),
    ("a source over http", variant(sources=["http://access.redhat.com/security/cve/CVE-2026-100001"]), "sources", "not https"),
    ("a source outside the allowlist", variant(sources=["https://blog.example.com/post"]), "sources", "not on the allowlist"),
    ("the customer portal outside its public parts", variant(sources=["https://access.redhat.com/documentation/x"]), "sources", "not on the allowlist"),
    ("a KCS page as the only source", variant(sources=[kcs]), "kcs", "a KCS or subscriber page in `sources[0]`"),
    ("a KCS article beside a public source", variant(sources=GOOD["sources"] + [kcs.replace("solutions", "articles")]), "kcs", "a KCS or subscriber page in `sources[1]`"),
    ("a KCS link in see_also (the field is gone, the link refused)", variant(see_also=[kcs]), "kcs", "a KCS or subscriber page in `see_also[0]`"),
    ("a /kb/ page as an extra source", variant(extra_sources=[{"url": kcs.replace("solutions/", "kb/"), "why": "The vendor page."}]), "kcs", "a KCS or subscriber page in `extra_sources[0].url`"),
    ("a KCS link inside a hint's text", variant(hint="See " + kcs + " for the steps."), "kcs", "a KCS or subscriber page in `hint`"),
    ("a KCS link in a mitigation, without a scheme", variant(mitigations=[{"key": "m", "text": "Apply " + kcs.replace("https://", "") + " first."}]), "kcs", "a KCS or subscriber page in `mitigations[0].text`"),
    ("a KCS link in the rule's own data", variant(detect=dict(GOOD["detect"], note=kcs)), "kcs", "a KCS or subscriber page in `detect.note`"),
    ("a mitigation without its source", variant(mitigation_source=None), "mitigation", "`mitigation` has no `mitigation_source`"),
    ("a mitigation whose source is not public", variant(mitigation_source="https://blog.example.com/post"), "mitigation", "`mitigation_source` is not on the allowlist"),
    ("a mitigation whose source is over http", variant(mitigation_source="http://access.redhat.com/errata/RHSA-2026:100001"), "mitigation", "`mitigation_source` is not on the allowlist"),
    ("a mitigation whose source is a KCS page", variant(mitigation_source=kcs), "kcs", "a KCS or subscriber page in `mitigation_source`"),
    ("a mitigation that cites a KCS page in its text", variant(mitigation="Per CVE-2026-100001: follow " + kcs.replace("https://", "") + " now."), "kcs", "a KCS or subscriber page in `mitigation`"),
    ("a mitigation source without a mitigation", variant(mitigation=None), "mitigation", "`mitigation_source` without a `mitigation`"),
    ("a mitigation that names no source id", variant(mitigation="Turn the example service off."), "mitigation", "does not begin"),
    ("a mitigation that names another issue's id", variant(mitigation="Per CVE-2026-100002: turn the example service off."), "mitigation", "does not begin"),
    ("a mitigation of two sentences", variant(mitigation="Per CVE-2026-100001: turn the service off. Then restart the host."), "mitigation", "more than one sentence"),
    ("a mitigation of 21 words", variant(mitigation="Per CVE-2026-100001: " + " ".join(["word"] * 19) + "."), "length", "`mitigation` has 21 words, at most 20"),
    ("a mitigation with a list of commands", variant(mitigation="Per CVE-2026-100001: systemctl stop example && systemctl mask example."), "mitigation", "holds a list of commands"),
    ("a mitigation with two commands", variant(mitigation="Per CVE-2026-100001: systemctl stop example then dnf remove example."), "mitigation", "holds a list of commands"),
    ("a mitigation with a YAML body", variant(mitigation="Per CVE-2026-100001: apply spec: {enabled: false} to it."), "code", "`mitigation` holds a block"),
    ("a mitigation with a code fence", variant(mitigation="Per CVE-2026-100001: ```turn it off```."), "code", "`mitigation` holds a block"),
    ("a mitigation on several lines", variant(mitigation="Per CVE-2026-100001: turn it off\nand on."), "code", "`mitigation` holds a block"),
    ("signs without a link", variant(signs_link=None), "signs", "`signs` has no `signs_link`"),
    ("signs without a public source", variant(signs_source=None), "signs", "has no `signs_source` and is not marked `signs_generic`"),
    ("a generic sign that also cites a page", variant(signs_generic=True), "signs", "`signs_generic` and `signs_source` together"),
    ("signs_generic that is not True", variant(signs_source=None, signs_generic=False), "signs", "`signs_generic` must be True or absent"),
    ("signs whose source is not public", variant(signs_source="https://blog.example.com/post"), "signs", "`signs_source` is not on the allowlist"),
    ("signs whose source is a KCS page", variant(signs_source=kcs), "kcs", "a KCS or subscriber page in `signs_source`"),
    ("signs worded as proof", variant(signs="The host was exploited when the helper fails."), "signs", "does not begin \"Look for\""),
    ("signs of 21 words", variant(signs="Look for " + " ".join(["word"] * 19)), "length", "`signs` has 21 words, at most 20"),
    ("signs with a code fence", variant(signs="Look for ```grep helper /var/log/secure```"), "code", "`signs` holds a block"),
    ("signs on several lines", variant(signs="Look for the helper\nin the secure log."), "code", "`signs` holds a block"),
    ("a link without signs", variant(signs=None), "signs", "`signs_link` without `signs`"),
    ("a link of an unknown kind", variant(signs_link={"web": {"q": ["x"]}}), "signs", "`signs_link.web` is no link"),
    ("an Audit link in an entry of a sosreport", variant(signs_link={"audit": {"resource": ["secrets"]}}), "signs", "is for a mustgather, which `reports` does not name"),
    ("an Audit link with a filter the page does not have", variant(reports=["mustgather"], signs_link={"audit": {"object": ["secrets"]}}), "signs", "`signs_link.audit` must be"),
    ("an Audit link with a verb that is none", variant(reports=["mustgather"], signs_link={"audit": {"resource": ["secrets"], "verbs": ["modify"]}}), "signs", "`signs_link.audit.verbs` must be of"),
    ("an Audit link whose value would break the query", variant(reports=["mustgather"], signs_link={"audit": {"resource": ["secrets&user=x"]}}), "signs", "`signs_link.audit` must be"),
    ("an Audit link with a plain string for the values", variant(reports=["mustgather"], signs_link={"audit": {"resource": "secrets"}}), "signs", "`signs_link.audit` must be"),
    ("a log link without a term", variant(signs_link={"logs": {"sources": ["secure*"]}}), "signs", "`signs_link.logs` must be"),
    ("a log link with a comma in a name", variant(signs_link={"logs": {"sources": ["secure*,messages*"], "term": "helper"}}), "signs", "`signs_link.logs` must be"),
    ("a log link whose term is a sentence", variant(signs_link={"logs": {"sources": ["secure*"], "term": "the helper failed again and again today"}}), "signs", "`signs_link.logs` must be"),
    ("an upstream page without a reason", variant(extra_sources=[{"url": "https://project.example.org/advisory/1"}]), "sources", "needs a url and a why"),
    ("a title of 13 words", variant(title=long_words), "length", "`title` has 13 words, at most 12"),
    ("a summary of 41 words", variant(summary=" ".join(["word"] * 41) + "."), "length", "`summary` has 41 words, at most 40"),
    ("a hint of 21 words", variant(hint=" ".join(["word"] * 21)), "length", "`hint` has 21 words, at most 20"),
    ("a keyed hint of 21 words", variant(hints={"x": " ".join(["word"] * 21)}), "length", "`hints.x` has 21 words"),
    ("a text on several lines", variant(summary="First line.\nSecond line."), "code", "`summary` holds a block"),
    ("a YAML body in a text", variant(fix="Apply apiVersion: v1 with kind: Policy."), "code", "`fix` holds a block"),
    ("a code fence", variant(hint="```oc get pods```"), "code", "`hint` holds a block"),
    ("a quoted passage", variant(summary='The vendor says "a flaw was found in the example package" about it.'), "quote", "quotes a passage"),
    ("a blockquote", variant(summary="> A made-up issue."), "quote", "is a blockquote"),
    ("a marker of subscriber content", variant(summary=J("Subscriber", " exclusive", " content says more.")), "nonpublic", "`summary` says"),
    ("the portal's login title", variant(summary=J("Red Hat Customer Portal", " - Access", " to 24x7 support.")), "nonpublic", "`summary` says"),
    ("the word Internal", variant(fix="See the Internal tracker."), "nonpublic", "`fix` says"),
    ("the word Confidential", variant(title="Confidential package issue"), "nonpublic", "`title` says"),
    ("an embargoed issue", variant(summary="The fix is embargoed until next week."), "nonpublic", "`summary` says"),
    ("wording of an endorsement", variant(summary="A made-up issue. The check is certified by Red Hat."), "endorse", "`summary` says"),
    ("an address outside the documentation ranges", variant(hint=f"Run: ping {real_ip}"), "address", "outside the documentation ranges"),
    ("a real host name", variant(hint=f"Run: ssh {real_host}"), "address", "names the host"),
    ("an e-mail address (the privacy scan's rule)", variant(fix=f"Ask {email} for the build."), "privacy", "email"),
]
for name, entry, rule, needle in BAD:
    code, out = run("--catalogue", catalogue([entry], "bad"))
    mine = lines_of(out, rule)
    check(f"rejected: {name} -> [{rule}]", code == 1 and any(needle in ln for ln in mine) and all(" - fix: " in ln and ln.startswith(f"FAIL {entry.get('id', '(no id)')} ") for ln in mine)
          and "tracked-issues-check: FAIL - 1 entry" in out, out[-600:])

code, out = run("--catalogue", catalogue([GOOD, variant(title="Another made-up issue")], "twice"))
check("rejected: the same id twice -> [id]", code == 1 and any("in the catalogue twice" in ln for ln in lines_of(out, "id")), out)
code, out = run("--catalogue", catalogue([variant(hint="Run: ping 192.0.2.10 from host.example.com", extra_sources=[{"url": "https://project.example.org/advisory/1", "why": "The project's own advisory."}],
                                                  sources=GOOD["sources"] + ["https://project.example.org/advisory/1"])], "allowed"))
check("allowed: a documentation address, an example.com host, an upstream page named in extra_sources with a reason", code == 0, out)
code, out = run("--catalogue", catalogue([variant(fix=f"Ask {email} for the build.")], "noprivacy"), "--no-privacy")
check("--no-privacy leaves the privacy scan out (the other rules still run)", code == 0, out)
code, out = run("--catalogue", catalogue([variant(summary=None, title=long_words, sources=[])], "many"))
check("every problem of an entry is a line of its own, each with its fix", code == 1 and len([ln for ln in out.splitlines() if ln.startswith("FAIL CVE-2026-100001 [")]) == 3 and "3 problem(s)" in out, out)

# ---------------------------------------------------------------- 3. the copy guard
vendor = "the made up vendor sentence about a flaw that was found in the example package handler when it reads a crafted file"
phrases = os.path.join(WORK, "phrases.txt")
with open(phrases, "w", encoding="utf-8") as fh:
    fh.write("Some heading\n" + vendor.capitalize() + ".\n")
copied = " ".join(vendor.split()[2:15])           # 13 consecutive words of it
code, out = run("--catalogue", catalogue([variant(summary=copied.capitalize() + ".")], "copy"), "--phrases", phrases)
check("rejected: 12 or more consecutive words of the phrases file -> [copy]", code == 1 and any("`summary` repeats 12 or more consecutive words" in ln for ln in lines_of(out, "copy")), out)
code, out = run("--catalogue", catalogue([variant(summary="A crafted file makes the handler of example-package fail. " + " ".join(vendor.split()[:11]) + ".")], "paraphrase"), "--phrases", phrases)
check("a paraphrase (and a shared run under 12 words) passes", code == 0 and "phrases: " + phrases in out, out)
ignored = subprocess.run(["git", "check-ignore", "-q", ".tracked-issues-phrases.local"], cwd=REPO).returncode if shutil.which("git") else 0
check("the local phrases file is ignored by git: vendor text is never committed", ignored == 0)

# ---------------------------------------------------------------- 4. the catalogue is data
marker = os.path.join(WORK, "ran")
py = os.path.join(WORK, "code.py")
with open(py, "w", encoding="utf-8") as fh:
    fh.write(f"import os\nopen({marker!r}, 'w').close()\nRULES = ('rpm_fixed',)\nENTRIES = []\n")
code, out = run("--catalogue", py)
check("a catalogue with an import or a call is refused and not run", code == 1 and "data only" in out and not os.path.exists(marker), out)
py = os.path.join(WORK, "data.py")
with open(py, "w", encoding="utf-8") as fh:
    fh.write("# a header\nRULES = ('rpm_fixed', 'eso_olm_classic')\nENTRIES = " + repr([GOOD]) + "\n")
code, out = run("--catalogue", py)
check("a .py catalogue of plain data is read like the real one", code == 0 and "OK - 1 entry" in out, out)
src = open(CATALOGUE, encoding="utf-8").read()
check("the real catalogue holds no import and no call: comments, RULES and ENTRIES", "import " not in "\n".join(ln for ln in src.splitlines() if not ln.lstrip().startswith("#")) and src.lstrip().startswith("#"))

# ---------------------------------------------------------------- 5. the rules are written down
doc = open(os.path.join(REPO, "docs", "tracked-issues.md"), encoding="utf-8").read()
head = "\n".join(ln for ln in src.splitlines() if ln.startswith("#"))
for where, text in (("the catalogue's header", head), ("docs/tracked-issues.md", doc)):
    low = " ".join(text.replace("#", " ").split()).lower()
    check(f"{where} states the rules: public only, own wording, no KCS or subscriber page, the one mitigation line with its public source, a public source per entry, CC BY 4.0 attribution, no endorsement",
          all(w in low for w in ("public information only", "own wording", "no copied vendor text, yaml or commands", "kcs and other subscriber content are never cited or linked", "per <public id>: <action>", "mitigation_source", "no public mitigation yet.", "look for", "signs_link", "signs_source", "possible sign", "cc by 4.0", "attribution", "endorsement")), where)
check("the doc is short and names the check, the test, the release hook and how to add an entry",
      len(doc.split()) < 950 and all(w in doc for w in ("scripts/tracked-issues-check.py", "tests/tracked_issues_check.test.py", "--skip-tracked-issues-check", "## Adding an entry", "Can't tell", "never a pass")), len(doc.split()))

# ---------------------------------------------------------------- 6. the release tag step
cjs = open(os.path.join(REPO, "scripts", "release.cjs"), encoding="utf-8").read()
check("release.cjs: the check runs before the tag is made, next to the privacy scan, with its own skip flag",
      "function trackedIssuesCheck(repo)" in cjs and "--skip-tracked-issues-check" in cjs and 0 < cjs.find("if (!args.skipPrivacyScan) privacyScan(repo);") < cjs.find("if (!args.skipTrackedIssuesCheck) trackedIssuesCheck(repo);") < cjs.find("git(repo, 'commit', '-m', message);"))
if shutil.which("git") and shutil.which("node"):
    def git(repo, *args):
        return subprocess.run(["git", "-C", repo, "-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", "-c", "tag.gpgsign=false", *args], capture_output=True, text=True)

    def repo_with(entries, name):
        repo = os.path.join(WORK, name)
        os.makedirs(os.path.join(repo, "src", "whats-new", "versions"))
        os.makedirs(os.path.join(repo, "scripts"))
        os.makedirs(os.path.join(repo, "backend", "parsers", "_tracked"))
        subprocess.run(["git", "init", "-q", "-b", "main", repo], check=True)
        for key, value in (("user.name", "Test"), ("user.email", "test@example.com"), ("commit.gpgsign", "false"), ("tag.gpgsign", "false")):
            git(repo, "config", key, value)
        with open(os.path.join(repo, "package.json"), "w", encoding="utf-8") as fh:
            fh.write('{"name": "t", "version": "1.2.3"}\n')
        open(os.path.join(repo, "src", "whats-new", "versions", "v1.2.3.js"), "w").write("export default {};\n")
        shutil.copy(SCRIPT, os.path.join(repo, "scripts", "tracked-issues-check.py"))
        with open(os.path.join(repo, "backend", "parsers", "_tracked", "catalogue.py"), "w", encoding="utf-8") as fh:
            fh.write("RULES = ('rpm_fixed', 'eso_olm_classic')\nENTRIES = " + repr(entries) + "\n")
        git(repo, "add", "-A")
        git(repo, "commit", "-q", "-m", "base")
        open(os.path.join(repo, "CHANGELOG.md"), "w").write("# notes\n")
        return repo

    def tag(repo, *flags):
        r = subprocess.run(["node", os.path.join(REPO, "scripts", "release.cjs"), "tag", "--yes", "--repo", repo, "--skip-privacy-scan", *flags], capture_output=True, text=True, cwd=REPO)
        return r.returncode, r.stdout + r.stderr, git(repo, "tag", "-l", "v1.2.3").stdout.strip()

    bad_repo = repo_with([variant(sources=[kcs])], "repo-bad")
    code, out, tagged = tag(bad_repo)
    check("release.cjs tag: a catalogue that breaks a rule stops the release - no commit, no tag", code != 0 and "[kcs]" in out and "the Tracked Issues check found something" in out and tagged == ""
          and git(bad_repo, "log", "--format=%s").stdout.strip() == "base", (code, out[-400:], tagged))
    code, out, tagged = tag(bad_repo, "--skip-tracked-issues-check")
    check("release.cjs tag --skip-tracked-issues-check: bypassed on purpose, the tag is made", code == 0 and tagged == "v1.2.3" and "[kcs]" not in out, (code, out[-400:], tagged))
    code, out, tagged = tag(repo_with([GOOD], "repo-good"))
    check("release.cjs tag: a clean catalogue is checked and the tag is made", code == 0 and tagged == "v1.2.3" and "tracked-issues-check: OK - 1 entry" in out, (code, out[-400:], tagged))
else:
    print("SKIP: git or node is not installed - the release tag step was not driven")

shutil.rmtree(WORK, ignore_errors=True)
print(f"\n{'FAILED' if FAILED else 'All checks passed'} ({FAILED} failed)")
sys.exit(1 if FAILED else 0)
