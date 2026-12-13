#!/usr/bin/env python3
"""
Security > Tracked Issues of a must-gather (backend/parsers/mustgather/sec_tracked.py, parsers/_tracked/): the
selected public issues, each checked against the gather - Affected, Mitigated, Not affected, Can't tell.

 1. The synthetic gather: CVE-2026-130877 is Affected (External Secrets Operator through OLM Classic, no
    mitigation seen); the quiet gather is Not affected (no such operator) and one GOOD line.
 2. The mitigation of the public bulletin: role aggregation off in the OLMConfig makes it Mitigated; what weakens
    it (enableAPIs that keeps the stores) does not.
 3. The conditions: the OpenShift release is shown, never judged (the public pages name no first release); a
    community build, a copied CSV, a gather without OLM objects - "can't tell" is never a pass and names what to
    run.
 4. The page, the Findings, the Security group page and the Security Checks (their counts are untouched).
 5. The registry, /get_tabs and /load_tab; no text is long.

Hermetic: a temp directory of its own, the Flask test client, no network, nothing outside the venv.
Run with the backend venv's Python: backend/venv/bin/python tests/mustgather_tracked_issues.test.py
"""
import os
import re
import shutil
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.abspath(os.path.join(HERE, ".."))
BACKEND = os.path.join(REPO, "backend")
sys.path.insert(0, BACKEND)

import yaml  # noqa: E402
from parsers._tracked import catalogue, core  # noqa: E402
from parsers.mustgather import _seccheck as sc, sec_checks, sec_tracked as tr, security  # noqa: E402

FAILED = 0
CVE = "CVE-2026-130877"
RAW = ("NoneType", "object is not", "Traceback", "object has no attribute", "line 1, column", "KeyError", "TypeError")


def check(name, ok, info=""):
    global FAILED
    print(f"{'PASS' if ok else 'FAIL'}: {name}" + (f" | {str(info)[:900]}" if not ok and info else ""))
    if not ok:
        FAILED += 1


def titles(items):
    return [(f["severity"], f["title"]) for f in items]


def summary(obj):
    return {k: v for k, v in obj["_detail"]["summary"]}


def table(obj, title):
    return next(t for t in obj["_detail"]["tables"] if t["title"] == title)


def data_dir(gather):
    return next(os.path.join(gather, e) for e in sorted(os.listdir(gather)) if os.path.isdir(os.path.join(gather, e, "cluster-scoped-resources")))


def write(gather, rel, obj):
    path = os.path.join(data_dir(gather), rel)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as fh:
        fh.write(yaml.safe_dump(obj))


def load(gather, rel):
    with open(os.path.join(data_dir(gather), rel), encoding="utf-8") as fh:
        return yaml.safe_load(fh)


def copy_of(name, source=None):
    dest = os.path.join(WORK, name)
    shutil.copytree(source or GATHER, dest)
    return dest


def verdict(gather):
    entry, res = tr.evaluate(gather)[0]
    return res


WORK = tempfile.mkdtemp(prefix="mg-tracked-")
gen = subprocess.run([sys.executable, os.path.join(HERE, "fixtures", "diagnostics-mock", "generate.py"), "--out", WORK, "--no-archives"], capture_output=True, text=True)
check("the synthetic gathers generate", gen.returncode == 0, gen.stderr[-300:])
GATHER = os.path.join(WORK, "must-gather.local.1234567890")
QUIET = os.path.join(WORK, "must-gather.local.9876543210")
OLMCONFIG = "cluster-scoped-resources/operators.coreos.com/olmconfigs/cluster.yaml"
CSV_FILE = "namespaces/external-secrets-operator/operators.coreos.com/clusterserviceversions/external-secrets-operator.v1.0.0.yaml"
SUB_FILE = "namespaces/external-secrets-operator/operators.coreos.com/subscriptions/openshift-external-secrets-operator.yaml"
VERSION = "cluster-scoped-resources/config.openshift.io/clusterversions/version.yaml"

# ---------------------------------------------------------------- 1. the synthetic gather
data = tr.parse(GATHER)
objs = data[""]
fs = tr.findings(GATHER)
o = objs[CVE]
check("the page: on the Security group, a row per issue by its id, with no subtitle",
      data["_page"]["tab"] == "security" and data["_page"]["sub_tab"] == "sec_tracked" and data["_page"]["namespaced"] is False and data["_page"]["name"] == "ID" and data["_page"]["state"] == "Result"
      and [c["label"] for c in data["_page"]["columns"]] == ["Issue", "Affects", "Severity"] and "about" not in data["_page"]
      and [f["label"] for f in data["_page"]["filters"]] == ["Severity", "Result"] and [x["text"] for x in data["_page"]["filters"][1]["options"]] == ["Affected", "Mitigated", "Not affected", "Can't tell"], data["_page"])
check("the planted gather: CVE-2026-130877 is Affected, at the severity of Red Hat's rating",
      list(objs) == [CVE] and o["_state"] == {"kind": "bad", "text": "Affected", "why": "Installed through OLM Classic on OpenShift 4.16. No mitigation seen."}
      and o["_row"] == {"issue": "External Secrets Operator can send its token elsewhere", "product": "External Secrets Operator for Red Hat OpenShift", "severity": "Important"}
      and o["_facets"] == {"severity": ["Important"], "result": ["Affected"]}, (o["_state"], o["_row"]))
s = summary(o)
check("the detail: the verdict and why, Red Hat's rating with the CVSS score, the bulletin as an alias, the public sources and no other link",
      s["Result"] == {"badge": "bad", "text": "Affected"} and s["Severity"] == "Important (Red Hat), CVSS 9.9" and s["Also known as"] == "RHSB-2026-022"
      and s["Sources"] == {"list": ["https://access.redhat.com/security/cve/CVE-2026-130877", "https://access.redhat.com/security/vulnerabilities/RHSB-2026-022"]}
      and "See also" not in s and "solutions/" not in str(o) and s["Mitigation"] == "Per RHSB-2026-022: turn off OLM role aggregation."
      and s["Mitigation source"] == "https://access.redhat.com/security/vulnerabilities/RHSB-2026-022" and s["Remediation"].startswith("No fixed release yet.") and s["What to run"] == "", s)
checked = {r[0]: r for r in table(o, "Checked")["rows"]}
check("Checked: the operator's CSV and Subscription (each a link to its page), the OpenShift release, each with the file it was read from",
      list(checked) == ["ClusterServiceVersion", "Subscription", "OpenShift"]
      and checked["ClusterServiceVersion"][1]["link"] == {"text": "external-secrets-operator/external-secrets-operator.v1.0.0", "tab": "workloads", "sub_tab": "clusterserviceversion", "query": "detail=external-secrets-operator/external-secrets-operator.v1.0.0", "title": ""}
      and checked["Subscription"][1]["link"]["sub_tab"] == "subscription" and checked["OpenShift"][1:] == ["4.16.12", VERSION], checked)
mit = table(o, "Mitigations")["rows"]
check("Mitigations: the one the public bulletin names - role aggregation, Not seen, read from the OLMConfig",
      [(r[0], r[1], r[2]) for r in mit] == [("OLMConfig cluster turns role aggregation off.", {"badge": "warn", "text": "Not seen"}, "spec.features.roleAggregation.disable is not true.")] and mit[0][3] == OLMCONFIG, mit)
entry = next(e for e in catalogue.ENTRIES if e["id"] == CVE)
check("the entry holds only what the public pages state: no first OpenShift release, the one mitigation, a generic sign without a cited page, nothing of an admission policy or a provider",
      entry["detect"] == {"rule": "eso_olm_classic"} and [m["key"] for m in entry["mitigations"]] == ["role_aggregation"] and entry["mitigation"] == "Per RHSB-2026-022: turn off OLM role aggregation."
      and entry.get("signs_generic") is True and "signs_source" not in entry and sorted(entry["hints"]) == ["build", "olm", "olmconfig"]
      and not any(w in str(entry).lower() for w in ("4.17", "vault", "akeyless", "admission", "validatingadmissionpolicy", "serviceaccountref", "solutions/")), entry)
check("the Findings: the affected issue once, BAD, linked to the page searched for it; the list is a selection; no GOOD line",
      titles(fs) == [("bad", "CVE-2026-130877: affected"), ("info", "A selected list, not a vulnerability scan")] and fs[0]["link"] == {"tab": "security", "sub_tab": "sec_tracked", "query": CVE}
      and fs[0]["detail"] == "Important. Installed through OLM Classic on OpenShift 4.16. No mitigation seen." and fs[0]["hint"] == "CVE-2026-130877 · External Secrets Operator can send its token elsewhere", fs)
check("the quick actions go to the operator's CSV and Subscription", [(a["label"], a["tab"], a["sub_tab"], a["query"]) for a in o["_detail"]["actions"]]
      == [("Open ClusterServiceVersions", "workloads", "clusterserviceversion", "external-secrets-operator"), ("Open Subscriptions", "workloads", "subscription", "external-secrets-operator")])
check("the row's object is the entry and what was read: no Secret, no token, no store contents", o["kind"] == "TrackedIssue" and o["metadata"]["name"] == CVE and o["status"]["result"] == "Affected"
      and [c["what"] for c in o["status"]["checked"]] == ["ClusterServiceVersion", "Subscription", "OpenShift"] and "seeAlso" not in o["spec"])
q = tr.parse(QUIET)
check("the quiet gather: Not affected (no such operator in the OLM objects it holds), one GOOD line",
      q[""][CVE]["_state"] == {"kind": "ok", "text": "Not affected", "why": "External Secrets Operator is not installed through OLM Classic."}
      and titles(tr.findings(QUIET)) == [("info", "A selected list, not a vulnerability scan"), ("good", "1 tracked issue: not affected")] and summary(q[""][CVE])["What to run"] == "", (q[""][CVE]["_state"], titles(tr.findings(QUIET))))

# ---------------------------------------------------------------- 2. the mitigations
g = copy_of("role-aggregation-off")
cfg = load(g, OLMCONFIG)
cfg["spec"]["features"]["roleAggregation"] = {"disable": True}
write(g, OLMCONFIG, cfg)
res = verdict(g)
check("role aggregation off in the OLMConfig: Mitigated - an INFO line, not a pass and not a warning",
      res["verdict"] == "mitigated" and res["why"] == "Installed through OLM Classic on OpenShift 4.16. Role aggregation is turned off." and [m["state"] for m in res["mitigations"]] == ["Seen"]
      and tr.parse(g)[""][CVE]["_state"]["kind"] == "info" and titles(tr.findings(g)) == [("info", "A selected list, not a vulnerability scan"), ("info", "CVE-2026-130877: mitigated")], (res, titles(tr.findings(g))))
cfg["spec"]["features"]["roleAggregation"] = {"disable": True, "enableAPIs": [{"group": "external-secrets.io", "kind": "SecretStore"}]}
write(g, OLMCONFIG, cfg)
res = verdict(g)
check("... but enableAPIs that keeps the secret stores aggregated is no mitigation: Affected, and the note says why",
      res["verdict"] == "affected" and res["mitigations"][0]["state"] == "Not seen" and res["mitigations"][0]["note"] == "Aggregation is off, but enableAPIs keeps SecretStore.", res["mitigations"])
cfg["spec"]["features"]["roleAggregation"] = {"disable": True, "enableAPIs": [{"group": "example.com", "kind": "Demo"}]}
write(g, OLMCONFIG, cfg)
check("... and enableAPIs of another group leaves the mitigation in place", verdict(g)["verdict"] == "mitigated")
cfg["spec"]["features"]["roleAggregation"] = {"disable": "true"}
write(g, OLMCONFIG, cfg)
check("... a value that is not the boolean true is not read as one", verdict(g)["verdict"] == "affected")


g = copy_of("aggregated-role")
write(g, "cluster-scoped-resources/rbac.authorization.k8s.io/clusterroles/secretstores.external-secrets.io-v1-edit.yaml", {
    "apiVersion": "rbac.authorization.k8s.io/v1", "kind": "ClusterRole", "metadata": {"name": "secretstores.external-secrets.io-v1-edit", "labels": {"rbac.authorization.k8s.io/aggregate-to-edit": "true"}},
    "rules": [{"apiGroups": ["external-secrets.io"], "resources": ["secretstores"], "verbs": ["create", "update", "patch", "delete"]}]})
write(g, "cluster-scoped-resources/rbac.authorization.k8s.io/clusterroles/example-view.yaml", {
    "apiVersion": "rbac.authorization.k8s.io/v1", "kind": "ClusterRole", "metadata": {"name": "example-view", "labels": {"rbac.authorization.k8s.io/aggregate-to-view": "true"}},
    "rules": [{"apiGroups": ["external-secrets.io"], "resources": ["secretstores"], "verbs": ["get", "list"]}]})
res = verdict(g)
check("a ClusterRole in the gather that writes the stores and is aggregated into edit is shown as evidence (a view role is not); the verdict stays",
      res["verdict"] == "affected" and [(r["what"], r["found"]) for r in res["evidence"] if r["what"].startswith("ClusterRoles")] == [("ClusterRoles aggregated into admin or edit", "secretstores.external-secrets.io-v1-edit")], res["evidence"])

# ---------------------------------------------------------------- 3. the conditions
g = copy_of("any-openshift")
cv = load(g, VERSION)
for version in ("4.12.40", "4.20.1", "5.0.2"):
    cv["status"]["desired"]["version"] = version
    write(g, VERSION, cv)
    res = verdict(g)
    check(f"OpenShift {version}: Affected - the release is shown, not judged (the public pages name OpenShift 4 and 5 without a first release)",
          res["verdict"] == "affected" and res["why"] == f"Installed through OLM Classic on OpenShift {'.'.join(version.split('.')[:2])}. No mitigation seen." and [r["found"] for r in res["evidence"] if r["what"] == "OpenShift"] == [version], res)
del cv["status"]["desired"]
write(g, VERSION, cv)
check("no desired version: the newest entry of the history is the version shown", verdict(g)["verdict"] == "affected" and "OpenShift 4.16" in verdict(g)["why"])
os.remove(os.path.join(data_dir(g), VERSION))
res = verdict(g)
check("no ClusterVersion in the gather: still Affected (the release decides nothing) - the row says it is not in the gather",
      res["verdict"] == "affected" and res["why"] == "Installed through OLM Classic. No mitigation seen." and [r["found"] for r in res["evidence"] if r["what"] == "OpenShift"] == ["not in this must-gather"], res)

g = copy_of("community-build")
csv = load(g, CSV_FILE)
csv["spec"]["provider"] = {"name": "Example Community"}
write(g, CSV_FILE, csv)
sub = load(g, SUB_FILE)
sub["spec"]["name"], sub["spec"]["source"] = "external-secrets-operator", "community-operators"
write(g, SUB_FILE, sub)
res = verdict(g)
check("a community build of the operator: can't tell - the sources cover Red Hat's build; the hint is how to see the provider",
      res["verdict"] == "cant_tell" and res["why"] == "The installed build is not Red Hat's. The sources cover Red Hat's build." and res["hint"] == catalogue.ENTRIES[0]["hints"]["build"], res)
g = copy_of("only-subscription")
os.remove(os.path.join(data_dir(g), CSV_FILE))
check("the Subscription alone (package openshift-external-secrets-operator, the CSV not written) is enough: Affected", verdict(g)["verdict"] == "affected" and [r["what"] for r in verdict(g)["evidence"]] == ["Subscription", "OpenShift"])
g = copy_of("cant-tell-detail", os.path.join(WORK, "community-build"))
check("a can't tell: the muted badge, one INFO and no GOOD in the Findings; its detail says so as a finding of its own, with the hint",
      tr.parse(g)[""][CVE]["_state"] == {"kind": "muted", "text": "Can't tell", "why": "The installed build is not Red Hat's. The sources cover Red Hat's build."}
      and titles(tr.findings(g)) == [("info", "A selected list, not a vulnerability scan"), ("info", "CVE-2026-130877: can't tell")]
      and titles(tr.parse(g)[""][CVE]["_detail"]["findings"]) == [("info", "Can't tell from this report")]
      and tr.parse(g)[""][CVE]["_detail"]["findings"][0]["detail"] == "The installed build is not Red Hat's. The sources cover Red Hat's build. " + entry["hints"]["build"], tr.parse(g)[""][CVE]["_detail"]["findings"])
g = copy_of("only-copied-csv")
os.remove(os.path.join(data_dir(g), SUB_FILE))
csv = load(g, CSV_FILE)
csv["metadata"]["labels"]["olm.copiedFrom"] = "external-secrets-operator"
csv["metadata"]["namespace"] = "demo-app"
write(g, "namespaces/demo-app/operators.coreos.com/clusterserviceversions/external-secrets-operator.v1.0.0.yaml", csv)
res = verdict(g)
check("the installed CSV beside its copy in another namespace: the copy is not listed twice", res["verdict"] == "affected" and [r["found"] for r in res["evidence"] if r["what"] == "ClusterServiceVersion"] == ["external-secrets-operator/external-secrets-operator.v1.0.0"], res["evidence"])
g = copy_of("no-olm")
for root, dirs, _files in os.walk(data_dir(g)):
    for d in list(dirs):
        if d == "operators.coreos.com" and "namespaces" in root:
            shutil.rmtree(os.path.join(root, d))
res = verdict(g)
check("a gather without any OLM object: can't tell (which does not say the operator is absent), with what to run",
      res["verdict"] == "cant_tell" and res["why"] == "No OLM objects in this must-gather." and res["hint"] == "Run: oc get csv,subscription -A | grep -i external-secrets", res)
g = copy_of("no-olmconfig")
os.remove(os.path.join(data_dir(g), OLMCONFIG))
res = verdict(g)
check("no OLMConfig in the gather: Affected, the mitigation Not collected with what to run - never read as mitigated",
      res["verdict"] == "affected" and [m["state"] for m in res["mitigations"]] == ["Not collected"] and res["why"].endswith("No mitigation seen, 1 not collected.") and res["hint"] == "Run: oc get olmconfig cluster -o yaml", res)
EMPTY = os.path.join(WORK, "must-gather.local.empty")
os.makedirs(os.path.join(EMPTY, "quay-io-example", "cluster-scoped-resources"))
check("an empty gather: can't tell, one INFO, no GOOD", tr.parse(EMPTY)[""][CVE]["_state"]["text"] == "Can't tell" and not any(f["severity"] in ("good", "bad", "warn") for f in tr.findings(EMPTY)))
broken = copy_of("broken-olmconfig")
with open(os.path.join(data_dir(broken), OLMCONFIG), "w") as fh:
    fh.write("spec: [unclosed\n")
res = verdict(broken)
check("an OLMConfig that is not YAML: not collected, never a raw error and never a pass", res["verdict"] == "affected" and res["mitigations"][0]["state"] == "Not collected" and not any(w in str(res) for w in RAW), res)

# ---------------------------------------------------------------- 4. the group page and the Security Checks
group = security.parse(GATHER)
check("the Security group page: the page's counts for its card, its line under the page's name and linked to it",
      group["tracked"] == {"total": 1, "affected": 1, "mitigated": 0, "not_affected": 0, "cant_tell": 0, "badge": "bad"}
      and [(f["severity"], f["title"], f["link"]) for f in group["findings"] if f["title"].startswith("Tracked Issues: ")] == [("bad", "Tracked Issues: CVE-2026-130877: affected", {"tab": "security", "sub_tab": "sec_tracked", "query": CVE})],
      group["tracked"])
gq = security.parse(QUIET)
check("... quiet: 0 of 1, GOOD, no line", gq["tracked"]["badge"] == "good" and gq["tracked"]["not_affected"] == 1 and not any("Tracked Issues" in f["title"] for f in gq["findings"]), gq["tracked"])
ge = security.parse(EMPTY)
check("... a gather that cannot tell: NO DATA, never GOOD, and the line says what to run", ge["tracked"]["badge"] == "muted" and ge["tracked"]["cant_tell"] == 1
      and [f["severity"] for f in ge["findings"] if f["title"] == "Tracked Issues: CVE-2026-130877: can't tell"] == ["info"], ge["tracked"])
check("the security checks are untouched: no tracked issue is a check of the catalogue, and no check's page is this one",
      "sec_tracked" not in sc.AREAS and not any(c["area"] == "sec_tracked" for c in sc.CHECKS.values()) and tr not in sec_checks.AREA_MODULES and not any(CVE in r["id"] for r in sec_checks.evaluate(GATHER)))
check("counts(): the worst affected severity is the badge; mitigated alone is INFO, not GOOD; a can't tell makes it NO DATA; no entry is NO DATA",
      core.counts([({"severity": "Moderate"}, {"verdict": "affected"}), ({"severity": "Low"}, {"verdict": "affected"})])["badge"] == "warn"
      and core.counts([({"severity": "Low"}, {"verdict": "mitigated"})])["badge"] == "info" and core.counts([({"severity": "Low"}, {"verdict": "not_affected"}), ({"severity": "Critical"}, {"verdict": "cant_tell"})])["badge"] == "muted"
      and core.counts([])["badge"] == "muted")

# ---------------------------------------------------------------- 5. the registry, /get_tabs, /load_tab, the texts
from flask import Flask  # noqa: E402
import log_viewer as lv  # noqa: E402

reg = lv.PARSERS["mustgather"]["security"]["sub_tabs"]
jsx = open(os.path.join(REPO, "src", "components", "DiagnosticsPage.jsx"), encoding="utf-8").read()
check("the registry: Tracked Issues after Node Configuration, before the CSRs, on its own parser, with an icon the sidebar maps and no other tab of the group has",
      list(reg)[list(reg).index("sec_nodes"):list(reg).index("sec_nodes") + 3] == ["sec_nodes", "sec_tracked", "csr"] and reg["sec_tracked"] == {"module": "parsers.mustgather.sec_tracked", "icon": "fas fa-bug", "label": "Tracked Issues"}
      and "'fas fa-bug': Bug," in jsx and [v["icon"] for v in reg.values()].count("fas fa-bug") == 1, list(reg))
app = Flask(__name__, template_folder=os.path.join(BACKEND, "templates"))
app.register_blueprint(lv.log_viewer)
app.secret_key = "mustgather-tracked-issues-test"
client = app.test_client()
tabs = client.post("/get_tabs", json={"report_type": "mustgather", "directory": GATHER}).get_json()["tabs"]
labels = [s["label"] for s in next(t["sub_tabs"] for t in tabs if t["tab_name"] == "security")]
check("/get_tabs lists it in the Security group between Node Configuration and Certificate Signing Requests", labels[labels.index("Node Configuration"):labels.index("Node Configuration") + 3] == ["Node Configuration", "Tracked Issues", "Certificate Signing Requests"], labels)


def page(directory, sub="sec_tracked"):
    return client.post("/load_tab", json={"report_type": "mustgather", "tab": "security", "sub_tab": sub, "directory": directory}).get_json().get("html", "")


html = page(GATHER)
tpl = open(os.path.join(BACKEND, "templates", "tabs", "mustgather_sec_tracked.html"), encoding="utf-8").read()
check("/load_tab: the shared page - no subtitle note between the Findings strip and the list, the filter bar with the two selects and Only affected, the issue as data",
      'class="ui-note"' not in html and "checked against this report" not in html and html.index('class="ui-findings"') < html.index('id="kindListPanel"')
      and 'data-kind-facet="severity"' in html and 'data-kind-facet="result"' in html and ">Only affected</label>" in html and '"CVE-2026-130877"' in html and 'placeholder="Search tracked issues..."' in html, html[:400])
check("the template is the shared page's two lines: no markup, style or script of its own", tpl.endswith('{% import "tabs/_kinds.html" as kinds %}\n{{ kinds.page(data, findings) }}\n') and not re.search(r"<style|<script|style=", tpl))
check("another shared page shows no subtitle note either", 'class="ui-note"' not in page(GATHER, "sec_nodes"))
overview = client.post("/load_tab", json={"report_type": "mustgather", "tab": "security", "directory": GATHER}).get_json().get("html", "")
card = overview[overview.index('data-card="sec_tracked"'):][:900]
check("the group page: the Tracked Issues card - BAD, 1 of 1, the counts, Open - and the finding",
      ">BAD<" in card and ">1 of 1</div>" in card and "0 not affected, 0 mitigated, 0 can't tell." in card and 'data-sub-tab="sec_tracked"' in card and "Tracked Issues: CVE-2026-130877: affected" in overview, card)
check("/load_tab over the made-up gathers never shows a raw error", not any(w in page(x) for x in (EMPTY, broken, QUIET) for w in RAW))
texts = [f["title"] for f in fs] + [f["detail"] for f in fs] + [o["_state"]["why"]] + [m[2] for m in mit]
check("no text of the page is long: a title at most 12 words, a detail at most 20, the entry's own texts within the catalogue's limits",
      all(len(f["title"].split()) <= 12 and len(f["detail"].split()) <= 20 for f in fs + tr.findings(QUIET) + tr.findings(EMPTY)) and all(len(t.split()) <= 20 for t in texts)
      and all(len(e["title"].split()) <= 12 and len(e["summary"].split()) <= 40 and len(e["hint"].split()) <= 20 for e in catalogue.ENTRIES), [t for t in texts if len(t.split()) > 20])
check("every rule the catalogue names for a must-gather has its function here", all(e["detect"]["rule"] in tr.RULES for e in core.entries_for("mustgather")) and set(tr.RULES) <= set(catalogue.RULES))
boom = dict(tr.RULES)
tr.RULES["eso_olm_classic"] = lambda entry, directory: 1 / 0
try:
    res = verdict(GATHER)
finally:
    tr.RULES.update(boom)
check("a rule that raises is can't tell - never a pass, never the raw error", res["verdict"] == "cant_tell" and res["why"] == "The report could not be read for this issue." and "division" not in str(res), res)

# ---------------------------------------------------------------- signs of exploitation: a link to the Audit page, never a scan here
from parsers.mustgather import audit, audit_logs, audit_search  # noqa: E402
import gzip  # noqa: E402
import json  # noqa: E402

SIGN_QUERY = "filters=resource=secretstores&verbs=create%2Cupdate%2Cpatch"
scans = []
real_scan = audit_logs.scan
audit_logs.scan = lambda *a, **k: scans.append(a) or real_scan(*a, **k)
try:
    o = tr.parse(GATHER)[""][CVE]
    security.parse(GATHER)
    tr.findings(GATHER)
finally:
    audit_logs.scan = real_scan
t = table(o, "Signs to look for")
row = t["rows"][0]
check("signs: the entry's line and a link to the Audit page with its filters set, in the Audit page's own cross-link grammar; a generic sign cites no page",
      [h["text"] for h in t["head"]] == ["Look for", "Where", "Note", "Source"] and row[0] == "Look for secret stores created or changed by a namespace user, not by the operator."
      and row[1] == {"link": {"text": "Open the events on the Audit page", "tab": "audit", "sub_tab": None, "query": SIGN_QUERY, "title": "The Audit page with the filters: resource secretstores, verb create / update / patch"}}
      and row[3] == "" and SIGN_QUERY == audit.filters_query({"resource": ["secretstores"], "verbs": ["create", "update", "patch"]}), row)
check("signs: worded as a hint - a match is a possible sign, no match is not a clean result; nothing says exploited or proof of it",
      row[2] == "The list also shows the operator's own writes. A match is a possible sign, not proof. No match is not a clean result." and row[0].startswith("Look for ")
      and o["status"]["signs"]["lookFor"] == row[0] and not any(w in json.dumps(o).lower() for w in ("was exploited", "is exploited", "compromised")), row[2])
check("signs: the audit logs are NOT read by the Security pages (the page, the group page, the Findings): the Audit page reads them when it is opened", scans == [], len(scans))
check("signs: the verdict and the Findings do not change with the sign - no finding claims an exploitation",
      o["_state"]["text"] == "Affected" and not any("sign" in f["title"].lower() or "exploit" in (f["title"] + f["detail"]).lower() for f in tr.findings(GATHER)))


def audit_find(gather, raw):
    """The Audit page's search, as /audit_events_search runs it."""
    q, err = audit_search.validate(raw, *audit_search.capture_bounds(gather))
    assert err is None, err
    return audit_search.search(gather, q)


found = audit_find(GATHER, {"resource": ["secretstores"], "verbs": ["create", "update", "patch"]})
check("signs: the Audit page's search with those filters lists the planted event - alice updates the SecretStore demo-app/example-store from a documentation address",
      found.get("total") == 1 and [(e.get("user"), e.get("verb"), e.get("resource"), e.get("namespace"), e.get("name")) for e in found["events"]] == [("alice", "update", "external-secrets.io/secretstores", "demo-app", "example-store")]
      and "198.51.100.23" in json.dumps(found["events"][0]), {k: found.get(k) for k in ("total", "error")} if not found.get("events") else found["events"][0])
qo = tr.parse(QUIET)[""][CVE]
check("signs: the quiet gather is Not affected - no sign row (the issue does not apply), and its audit logs hold no such event",
      not any(t["title"] == "Signs to look for" for t in qo["_detail"]["tables"]) and "signs" not in qo["status"] and audit_find(QUIET, {"resource": ["secretstores"]}).get("total") == 0)
noaudit = copy_of("no-audit")
shutil.rmtree(os.path.join(data_dir(noaudit), "audit_logs"))
no = tr.parse(noaudit)[""][CVE]
nrow = table(no, "Signs to look for")["rows"][0]
check("signs: a gather without audit logs (the default) - 'Audit logs not collected' as the muted badge, what to run, no link, never a pass",
      nrow[1] == {"badge": "muted", "text": "Audit logs not collected"} and nrow[2] == "Run: oc adm must-gather -- /usr/bin/gather_audit_logs. A match is a possible sign, not proof. No match is not a clean result."
      and "link" not in json.dumps(nrow[1]) and no["_state"]["text"] == "Affected" and not any(f["severity"] == "good" for f in tr.findings(noaudit)), nrow)
client2 = __import__("flask").Flask(__name__, template_folder=os.path.join(BACKEND, "templates"))
import log_viewer as lv2  # noqa: E402
client2.register_blueprint(lv2.log_viewer)
client2.secret_key = "mg-tracked-signs"
htmls = client2.test_client().post("/load_tab", json={"report_type": "mustgather", "tab": "security", "sub_tab": "sec_tracked", "directory": GATHER}).get_json().get("html", "")
check("signs: /load_tab carries the link as data for the shared detail page (tab audit, the filters as its query)", '"tab": "audit"' in htmls and SIGN_QUERY.replace("&", "\\u0026") in htmls or SIGN_QUERY in htmls, htmls[:200])
check("signs: the entry names its link and its public source; every entry with signs has a rule-free link for its report type",
      all(set(e["signs_link"]) <= {"audit", "logs"} and (e.get("signs_source") or e.get("signs_generic") is True) for e in catalogue.ENTRIES if e.get("signs"))
      and [e["id"] for e in catalogue.ENTRIES if e.get("signs")] == [CVE])

shutil.rmtree(WORK, ignore_errors=True)
print(f"\n{'FAILED' if FAILED else 'All checks passed'} ({FAILED} failed)")
sys.exit(1 if FAILED else 0)
