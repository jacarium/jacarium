#!/usr/bin/env python3
"""
Workloads > ClusterServiceVersion and Workloads > Subscription of a must-gather
(backend/parsers/mustgather/clusterserviceversion.py, subscription.py over _olm.py).

 1. The synthetic gather (tests/fixtures/diagnostics-mock): the four planted CSVs and the four planted
    Subscriptions are read from both shapes a gather holds them in (one list per namespace, one object per
    file), keyed by namespace like every workload; each carries its age, `_detail` (events, field ownership)
    and `_state`, the one verdict of the list, the detail and the Findings.
 2. A CSV: the phase is the badge (Succeeded ok, Failed bad, any other phase warn, none muted); its conditions
    are its phase history (not the shared Conditions table's rows); the requirements, the unmet first; the
    owned CRDs, the deployments, the install modes; an icon's data is not kept (its size is); a copy whose
    original is in the gather keeps its metadata and status and is counted, not judged twice; a copy without
    its original is a CSV like any other.
 3. A Subscription: AtLatestKnown ok, UpgradePending / UpgradeAvailable / installed != current warn (a Manual
    approval named), UpgradeFailed or a failure condition True bad, no status muted; the catalog health and
    the install plan's name.
 4. The files: `<group>/<plural>.yaml`, `<group>/<plural>/*.yaml` and `<plural>/*.yaml`; the first copy of a
    name wins; an empty list, an empty file and a null document are no objects and no error; a malformed file
    is one readable WARN; a link out of the gather is not followed; a gather without any says so (no GOOD).
 5. The quiet gather: GOOD, nothing planted. The Workloads group page sums both tabs' findings.
 6. The registry, /get_tabs and /load_tab: the two tabs under Workloads, labelled by their kind, rendered on
    the shared pieces.

Hermetic: a temp directory of its own, the Flask test client, no network, nothing outside the venv.
Run with the backend venv's Python: backend/venv/bin/python tests/mustgather_olm.test.py
"""
import json
import os
import shutil
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.abspath(os.path.join(HERE, ".."))
BACKEND = os.path.join(REPO, "backend")
sys.path.insert(0, BACKEND)

import yaml  # noqa: E402
from parsers.mustgather import _olm, clusterserviceversion as csv, subscription as sub, workloads  # noqa: E402

FAILED = 0
RAW = ("NoneType", "object is not", "Traceback", "object has no attribute", "line 1, column", "KeyError", "TypeError")
GROUP = "operators.coreos.com"


def check(name, ok, info=""):
    global FAILED
    print(f"{'PASS' if ok else 'FAIL'}: {name}" + (f" | {str(info)[:600]}" if not ok and info else ""))
    if not ok:
        FAILED += 1


WORK = tempfile.mkdtemp(prefix="mg-olm-")
gen = subprocess.run([sys.executable, os.path.join(HERE, "fixtures", "diagnostics-mock", "generate.py"), "--out", WORK, "--no-archives"], capture_output=True, text=True)
check("the synthetic gathers generate", gen.returncode == 0, gen.stderr[-300:])
GATHER = os.path.join(WORK, "must-gather.local.1234567890")
QUIET = os.path.join(WORK, "must-gather.local.9876543210")
AUDIT, CACHE, LEDGER = "example-audit-operator.v2.0.0", "example-cache-operator.v0.9.0", "example-ledger-operator.v1.4.2"


def names(result):
    return [f"{ns}/{name}" for ns, name, _ in _olm.objects(result)]


def titles(items):
    return [(f["severity"], f["title"]) for f in items]


# ---------------------------------------------------------------- 1. the synthetic gather
inner = next(os.path.join(GATHER, e) for e in sorted(os.listdir(GATHER)) if os.path.isdir(os.path.join(GATHER, e)))
check("the fixture holds both shapes: a list per namespace (payments-demo) and one object per file (demo-app)",
      os.path.isfile(os.path.join(inner, "namespaces/payments-demo", GROUP, "clusterserviceversions.yaml")) and os.path.isfile(os.path.join(inner, "namespaces/payments-demo", GROUP, "subscriptions.yaml"))
      and os.path.isfile(os.path.join(inner, "namespaces/demo-app", GROUP, "clusterserviceversions", AUDIT + ".yaml")) and os.path.isfile(os.path.join(inner, "namespaces/demo-app", GROUP, "subscriptions", "example-cache-operator.yaml")))
csvs = csv.parse(GATHER)
subs = sub.parse(GATHER)
check("CSVs: the four planted ones and the operator of the tracked issue (mock_tracked.py), keyed by namespace then name; only the namespaces that hold one",
      names(csvs) == [f"demo-app/{AUDIT}", f"demo-app/{CACHE}", f"demo-app/{LEDGER}", "external-secrets-operator/external-secrets-operator.v1.0.0", f"payments-demo/{LEDGER}"]
      and sorted(csvs) == ["demo-app", "external-secrets-operator", "payments-demo"], names(csvs))
check("Subscriptions: the five planted ones and the tracked issue's, keyed by namespace then name",
      names(subs) == ["demo-app/example-audit-operator", "demo-app/example-cache-operator", "external-secrets-operator/openshift-external-secrets-operator", "payments-demo/example-backup-operator",
                      "payments-demo/example-ledger-operator", "payments-demo/example-mesh-operator"], names(subs))
audit = csvs["demo-app"][AUDIT]
check("an object is the whole object (kind, metadata, spec, status) with its age at the gather and the shared detail record (events, field ownership, labels)",
      audit["kind"] == "ClusterServiceVersion" and audit["apiVersion"] == "operators.coreos.com/v1alpha1" and audit["_age_seconds"] == 190 * 60 and audit["_detail"]["age"] == "3 h 10 min"
      and audit["spec"]["install"]["spec"]["deployments"][0]["name"] == "example-audit-operator" and audit["_detail"]["ownership"]["total"] == 2 and audit["_detail"]["events"] == []
      and "operators.coreos.com/example-audit-operator.demo-app" in audit["_detail"]["labels"], {k: audit["_detail"].get(k) for k in ("age", "events", "labels")})

# ---------------------------------------------------------------- 2. a CSV
check("the planted Failed CSV: a bad badge with the phase, the reason and the message as why; its own finding leads its detail",
      audit["_state"] == {"kind": "bad", "text": "Failed", "why": "InstallCheckFailed: install timeout"} and titles(audit["_detail"]["findings"])[0] == ("bad", "Phase Failed: InstallCheckFailed"), audit["_state"])
check("a Succeeded CSV: an ok badge, no finding", csvs["demo-app"][CACHE]["_state"]["kind"] == "ok" and csvs["demo-app"][CACHE]["_state"]["text"] == "Succeeded" and csvs["demo-app"][CACHE]["_detail"]["findings"] == [])
h = audit["_detail"]["history"]
check("a CSV's conditions are its phase history (phase, reason, message, since - the oldest first), each with its badge; the shared Conditions table gets none",
      [(c["phase"], c["kind"]) for c in h] == [("Pending", "warn"), ("InstallReady", "warn"), ("Installing", "warn"), ("Failed", "bad")] and h[-1]["reason"] == "InstallCheckFailed" and h[-1]["message"] == "install timeout"
      and h[-1]["since"] == "2026-10-12T11:36:12Z" and audit["_detail"]["conditions"] is None, h)
check("the requirements, the owned CRDs, the deployments and the supported install modes of the detail",
      [(r["kind"], r["status"], r["met"]) for r in audit["_detail"]["requirements"]] == [("CustomResourceDefinition", "Present", True), ("ServiceAccount", "Present", True), ("ClusterServiceVersion", "Present", True)]
      and audit["_detail"]["requirements_total"] == 3 and audit["_detail"]["requirements_unmet"] == 0
      and audit["_detail"]["owned_crds"] == [{"name": "audittrails.example.com", "kind": "AuditTrail", "version": "v1", "display": "AuditTrail instance"}]
      and audit["_detail"]["deployments"] == ["example-audit-operator"] and audit["_detail"]["install_modes"] == ["OwnNamespace", "SingleNamespace", "AllNamespaces"], audit["_detail"]["requirements"])
check("an icon's image data is not kept in the page's object: its size is", audit["spec"]["icon"] == [{"base64data": "(70 B, not shown)", "mediatype": "image/png"}] and audit["_detail"]["icons_stripped"] == 1 and "iVBORw0KGgo" not in json.dumps(csvs), audit["spec"]["icon"])
copy, original = csvs["demo-app"][LEDGER], csvs["payments-demo"][LEDGER]
check("a copy whose original is in the gather: named as a copy, its metadata and status whole, its spec the summary's fields (the original keeps the spec)",
      copy["_copy_of"] == "payments-demo" and copy["_copy_listed"] is True and copy["_detail"]["spec_in_original"] is True and "install" not in copy["spec"] and copy["spec"]["displayName"] == "Example Ledger Operator"
      and copy["spec"]["version"] == "1.4.2" and copy["spec"]["replaces"] == "example-ledger-operator.v1.4.1" and copy["status"]["reason"] == "Copied" and copy["metadata"]["labels"]["olm.copiedFrom"] == "payments-demo"
      and titles(copy["_detail"]["findings"]) == [("info", "A copy of payments-demo/example-ledger-operator.v1.4.2")]
      and original["_copy_of"] == "" and original["_copy_listed"] is False and "install" in original["spec"], (copy["_copy_of"], list(copy["spec"])))
check("the page's Findings: the Failed CSV is the one BAD, linked to the page searched for it; the copy is not judged a second time",
      csv.findings(GATHER) == [{"severity": "bad", "badge": "bad", "title": f"demo-app/{AUDIT}: Failed", "detail": "InstallCheckFailed: install timeout", "count": 2,
                                "link": {"tab": "workloads", "sub_tab": "clusterserviceversion", "query": AUDIT}}], csv.findings(GATHER))


def write(root, rel, obj):
    p = os.path.join(root, rel)
    os.makedirs(os.path.dirname(p), exist_ok=True)
    with open(p, "w", encoding="utf-8") as f:
        f.write(obj if isinstance(obj, str) else yaml.safe_dump(obj))


def gather(name):
    root = os.path.join(WORK, name)
    os.makedirs(os.path.join(root, "namespaces"), exist_ok=True)
    os.makedirs(os.path.join(root, "cluster-scoped-resources"), exist_ok=True)
    with open(os.path.join(root, "timestamp"), "w") as f:
        f.write("2026-10-12 14:36:49.000000000 +0000 UTC m=+0.1\n")
    return root


def a_csv(name, ns, phase=None, reason=None, labels=None, requirements=None, spec=None):
    status = {k: v for k, v in (("phase", phase), ("reason", reason), ("requirementStatus", requirements)) if v is not None}
    return {"apiVersion": "operators.coreos.com/v1alpha1", "kind": "ClusterServiceVersion", "metadata": {"name": name, "namespace": ns, "creationTimestamp": "2026-10-12T13:36:49Z", **({"labels": labels} if labels else {})},
            "spec": spec if spec is not None else {"displayName": "Demo", "version": "1.0.0", "install": {"spec": {"deployments": [{"name": "demo"}]}}}, "status": status}


def a_sub(name, ns, state=None, installed=None, current=None, approval="Automatic", conditions=None, plan=None):
    status = {k: v for k, v in (("state", state), ("installedCSV", installed), ("currentCSV", current), ("conditions", conditions)) if v is not None}
    if plan:
        status["installPlanRef"] = {"name": plan}
    return {"apiVersion": "operators.coreos.com/v1alpha1", "kind": "Subscription", "metadata": {"name": name, "namespace": ns, "creationTimestamp": "2026-10-12T13:36:49Z"},
            "spec": {"name": name, "channel": "stable", "source": "example-catalog", "sourceNamespace": "example-marketplace", "installPlanApproval": approval}, "status": status}


G2 = gather("csv-states")
unmet = [{"group": "", "kind": "ServiceAccount", "version": "v1", "name": "demo", "status": "Present"},
         {"group": "apiextensions.k8s.io", "kind": "CustomResourceDefinition", "version": "v1", "name": "demos.example.com", "status": "NotPresent", "message": "CRD is not present"},
         {"group": "", "kind": "ServiceAccount", "version": "v1", "name": "demo-extra", "status": "PresentNotSatisfied", "message": "Policy rule not satisfied for service account"}]
for i, (phase, reason) in enumerate((("Succeeded", "InstallSucceeded"), ("Failed", "InstallComponentFailed"), ("Pending", "RequirementsNotMet"), ("InstallReady", None), ("Installing", None), ("Replacing", "BeingReplaced"), ("Deleting", None), (None, None), ("Brandnew", None))):
    write(G2, f"namespaces/states/{GROUP}/clusterserviceversions/csv-{i}.yaml", a_csv(f"csv-{i}", "states", phase, reason, requirements=unmet if phase == "Pending" else None))
write(G2, f"namespaces/lonely/{GROUP}/clusterserviceversions/demo.v1.yaml", a_csv("demo.v1", "lonely", "Succeeded", "Copied", labels={"olm.copiedFrom": "not-in-the-gather"}))
write(G2, f"namespaces/odd/{GROUP}/clusterserviceversions/odd.yaml", {"kind": "ClusterServiceVersion", "metadata": {"name": "odd"}, "spec": None, "status": "text"})
s2 = csv.parse(G2)
check("the phase is the badge: Succeeded ok, Failed bad, Pending / InstallReady / Installing / Replacing / Deleting warn, no phase and one the parser does not know muted",
      [(o["_state"]["kind"], o["_state"]["text"]) for _ns, _n, o in _olm.objects(s2) if _ns == "states"]
      == [("ok", "Succeeded"), ("bad", "Failed"), ("warn", "Pending"), ("warn", "InstallReady"), ("warn", "Installing"), ("warn", "Replacing"), ("warn", "Deleting"), ("muted", "Unknown"), ("muted", "Brandnew")],
      [(o["_state"]["kind"], o["_state"]["text"]) for _ns, _n, o in _olm.objects(s2)])
pending = s2["states"]["csv-2"]["_detail"]
check("the requirements that are not met come first and are a finding of the detail (how many, the first with its message)",
      [r["name"] for r in pending["requirements"]] == ["demos.example.com", "demo-extra", "demo"] and pending["requirements_unmet"] == 2
      and ("warn", "2 requirements not met") in titles(pending["findings"]) and "CustomResourceDefinition demos.example.com: NotPresent (CRD is not present) (+1 more)" in [f["detail"] for f in pending["findings"]], pending["findings"])
lonely = s2["lonely"]["demo.v1"]
check("a copy without its original in the gather keeps its spec and is judged like any CSV", lonely["_copy_of"] == "not-in-the-gather" and lonely["_copy_listed"] is False and "install" in lonely["spec"] and lonely["_detail"]["spec_in_original"] is False)
check("an object with a null spec and a status that is not a mapping is listed, with empty ones; no age without a creation time",
      s2["odd"]["odd"]["spec"] == {} and s2["odd"]["odd"]["status"] == {} and s2["odd"]["odd"]["_state"]["kind"] == "muted" and s2["odd"]["odd"]["_age_seconds"] == 0)
f2 = csv.findings(G2)
check("the Findings: one BAD for the Failed one, a WARN per CSV in another phase (the unknown ones too), no GOOD next to them; each linked to the page",
      [f["severity"] for f in f2].count("bad") == 1 and [f["severity"] for f in f2].count("warn") == 8 and not any(f["severity"] == "good" for f in f2)
      and all(f["link"]["sub_tab"] == "clusterserviceversion" for f in f2), titles(f2))
check("a detail's age is the object's at the gather (an hour here)", s2["states"]["csv-0"]["_age_seconds"] == 3600 and s2["states"]["csv-0"]["_detail"]["age"] == "1 h")

# ---------------------------------------------------------------- 3. a Subscription
cache, mesh, ledger = subs["demo-app"]["example-cache-operator"], subs["payments-demo"]["example-mesh-operator"], subs["payments-demo"]["example-ledger-operator"]
check("the planted upgrade that waits for a Manual approval: a warn badge with the state, the install plan named as why",
      cache["_state"] == {"kind": "warn", "text": "UpgradePending", "why": "install plan install-x4k9q waits for Manual approval"} and cache["_detail"]["install_plan"] == "install-x4k9q"
      and titles(cache["_detail"]["findings"]) == [("warn", "State UpgradePending")], cache["_state"])
check("the planted subscription that cannot be resolved: bad; without a state the badge names the failed condition, why is its reason and message",
      mesh["_state"]["kind"] == "bad" and mesh["_state"]["text"] == "ResolutionFailed" and mesh["_state"]["why"].startswith("ResolutionFailed: ErrorPreventedResolution: failed to populate resolver cache")
      and mesh["_detail"]["catalog_health"] == [{"name": "example-partner-catalog", "namespace": "payments-demo", "healthy": False, "updated": "2026-10-12T14:10:12Z"}], mesh["_state"])
check("a subscription at its latest known CSV: ok, its catalog found; the install plan OLM already removed is a note, never a problem; its conditions are the shared Conditions table's rows",
      ledger["_state"] == {"kind": "ok", "text": "AtLatestKnown", "why": f"{LEDGER} is the latest known CSV of the channel"} and ledger["_detail"]["catalog_found"] is True and ledger["_detail"]["install_plan_found"] is False
      and [(f["severity"], f["title"], f["detail"]) for f in ledger["_detail"]["findings"]] == [("info", "InstallPlan not in the must-gather", "install-k2j7d: OLM removes the plans of finished installs")]
      and [(c["type"], c["status"], c["reason"]) for c in ledger["_detail"]["conditions"]] == [("CatalogSourcesUnhealthy", "False", "AllCatalogSourcesHealthy")], ledger["_detail"]["conditions"])
backup = subs["payments-demo"]["example-backup-operator"]
check("the planted subscription whose catalog and install plan are both missing: each is a finding of its detail, the state says both",
      backup["_state"]["kind"] == "bad" and "CatalogSource example-retired-catalog is not in payments-demo (1 CatalogSource there)" in backup["_state"]["why"]
      and backup["_detail"]["catalog_found"] is False and backup["_detail"]["install_plan_found"] is False
      and ("warn", "CatalogSource missing") in titles(backup["_detail"]["findings"]) and ("warn", "InstallPlan missing") in titles(backup["_detail"]["findings"]), (backup["_state"], titles(backup["_detail"]["findings"])))
check("the references that are in the gather are found: the cache operator's catalog and its install plan (the detail links both)",
      cache["_detail"]["catalog_found"] is True and cache["_detail"]["install_plan_found"] is True and mesh["_detail"]["install_plan_found"] is True)
check("the page's Findings: the unresolved ones BAD, the pending upgrade WARN, each linked to the page searched for it; the install plans that are gone as one note linked to the InstallPlan page",
      [(f["severity"], f["title"], f["link"]) for f in sub.findings(GATHER)] == [
          ("bad", "payments-demo/example-backup-operator: UpgradePending", {"tab": "workloads", "sub_tab": "subscription", "query": "example-backup-operator"}),
          ("bad", "payments-demo/example-mesh-operator: ResolutionFailed", {"tab": "workloads", "sub_tab": "subscription", "query": "example-mesh-operator"}),
          ("warn", "demo-app/example-cache-operator: UpgradePending", {"tab": "workloads", "sub_tab": "subscription", "query": "example-cache-operator"}),
          ("info", "2 install plans not in the must-gather", {"tab": "workloads", "sub_tab": "installplan", "query": ""})], titles(sub.findings(GATHER)))
true = lambda t, reason="": {"type": t, "status": "True", "reason": reason, "message": "planted"}  # noqa: E731
STATES = [
    (a_sub("s", "n", "AtLatestKnown", "a.v1", "a.v1"), "ok", "AtLatestKnown"),
    (a_sub("s", "n", "UpgradePending", "a.v1", "a.v2"), "warn", "UpgradePending"),
    (a_sub("s", "n", "UpgradeAvailable", "a.v1", "a.v2"), "warn", "UpgradeAvailable"),
    (a_sub("s", "n", "AtLatestKnown", "a.v1", "a.v2"), "warn", "AtLatestKnown"),
    (a_sub("s", "n", "UpgradePending", None, "a.v1"), "warn", "UpgradePending"),
    (a_sub("s", "n", "AtLatestKnown", "a.v1", "a.v1", conditions=[true("InstallPlanPending", "Installing")]), "warn", "AtLatestKnown"),
    (a_sub("s", "n", "UpgradeFailed", "a.v1", "a.v2"), "bad", "UpgradeFailed"),
    (a_sub("s", "n", "AtLatestKnown", "a.v1", "a.v1", conditions=[true("CatalogSourcesUnhealthy")]), "bad", "AtLatestKnown"),
    (a_sub("s", "n", "UpgradePending", "a.v1", "a.v2", conditions=[true("InstallPlanFailed", "InstallComponentFailed")]), "bad", "UpgradePending"),
    (a_sub("s", "n", None, None, None, conditions=[true("BundleUnpackFailed")]), "bad", "BundleUnpackFailed"),
    (a_sub("s", "n", None, None, None, conditions=[true("InstallPlanMissing")]), "bad", "InstallPlanMissing"),
    (a_sub("s", "n"), "muted", "Unknown"),
    (a_sub("s", "n", "AtLatestKnown", "a.v1", "a.v1", conditions=[{"type": "CatalogSourcesUnhealthy", "status": "False"}, {"type": "ResolutionFailed", "status": "False"}]), "ok", "AtLatestKnown"),
]
got = [(sub.subscription_state(o)["kind"], sub.subscription_state(o)["text"]) for o, _k, _t in STATES]
check("the state is the badge: at latest ok; pending, available, installed != current, an install plan under way warn; UpgradeFailed or a failure condition True bad (a False one is not); no status muted",
      got == [(k, t) for _o, k, t in STATES], got)
check("why: the two CSVs of an upgrade under an Automatic approval, the CSV not installed yet, the Manual approval's install plan (or that none is named)",
      sub.subscription_state(STATES[1][0])["why"] == "a.v1 installed, a.v2 is the current one of the channel" and sub.subscription_state(STATES[4][0])["why"] == "a.v1 is not installed yet"
      and sub.subscription_state(a_sub("s", "n", "UpgradePending", "a.v1", "a.v2", approval="Manual", plan="install-demo"))["why"] == "install plan install-demo waits for Manual approval"
      and sub.subscription_state(a_sub("s", "n", "UpgradePending", "a.v1", "a.v2", approval="Manual"))["why"] == "install plan (not named) waits for Manual approval")

# ---------------------------------------------------------------- 4. the files
G4 = gather("files")
for plural, kind, make in (("clusterserviceversions", "ClusterServiceVersion", lambda n, ns: a_csv(n, ns, "Succeeded")), ("subscriptions", "Subscription", lambda n, ns: a_sub(n, ns, "AtLatestKnown", "a.v1", "a.v1"))):
    write(G4, f"namespaces/list/{GROUP}/{plural}.yaml", {"apiVersion": "operators.coreos.com/v1alpha1", "kind": kind + "List", "items": [make("from-list", "list"), make("twice", "list")]})
    write(G4, f"namespaces/list/{GROUP}/{plural}/twice.yaml", make("twice", "list"))
    write(G4, f"namespaces/list/{GROUP}/{plural}/from-file.yaml", make("from-file", "list"))
    write(G4, f"namespaces/flat/{plural}/flat.yaml", make("flat", "flat"))
    write(G4, f"namespaces/single/{GROUP}/{plural}.yaml", make("alone", "single"))
    write(G4, f"namespaces/nullitems/{GROUP}/{plural}.yaml", f"kind: {kind}List\nitems: null\n")
    write(G4, f"namespaces/emptyitems/{GROUP}/{plural}.yaml", f"kind: {kind}List\nitems: []\n")
    write(G4, f"namespaces/emptyfile/{GROUP}/{plural}/empty.yaml", "")
    write(G4, f"namespaces/nulldoc/{GROUP}/{plural}/null.yaml", "null\n")
    write(G4, f"namespaces/stray/{GROUP}/{plural}/other.yaml", {"kind": "ConfigMap", "metadata": {"name": "not-one"}})
    write(G4, f"namespaces/broken/{GROUP}/{plural}/broken.yaml", f"kind: {kind}\nmetadata: [unclosed\n")
    write(G4, f"namespaces/scalar/{GROUP}/{plural}/scalar.yaml", "just text\n")
OUTSIDE = os.path.join(WORK, "outside.yaml")
write(WORK, "outside.yaml", a_csv("escaped", "linked", "Succeeded"))
os.makedirs(os.path.join(G4, "namespaces/linked", GROUP, "clusterserviceversions"))
os.symlink(OUTSIDE, os.path.join(G4, "namespaces/linked", GROUP, "clusterserviceversions", "escaped.yaml"))
for label, mod, plural in (("CSVs", csv, "clusterserviceversions"), ("Subscriptions", sub, "subscriptions")):
    r = mod.parse(G4)
    fs = mod.findings(G4)
    check(f"{label}: the list file, the per-object files and the flat directory are read; the first copy of a name wins; a single object without a List is one",
          names(r) == ["flat/flat", "list/from-file", "list/from-list", "list/twice", "single/alone"], names(r))
    check(f"{label}: an empty list, an empty file, a null document and an object of another kind are no objects, no namespace and no error",
          not any(ns in r for ns in ("nullitems", "emptyitems", "emptyfile", "nulldoc", "stray")) and not any(x["file"].split("/")[1] in ("nullitems", "emptyitems", "emptyfile", "nulldoc", "stray") for x in r.get("_unreadable", [])), r.get("_unreadable"))
    bad_files = {x["file"]: x["reason"] for x in r.get("_unreadable", [])}
    check(f"{label}: a malformed file and one that is not a mapping are named with a readable reason, in one WARN of the Findings; no raw exception text anywhere",
          bad_files.get(f"namespaces/broken/{GROUP}/{plural}/broken.yaml", "").startswith("not valid YAML") and f"namespaces/scalar/{GROUP}/{plural}/scalar.yaml" in bad_files
          and any(f["severity"] == "warn" and "could not be read" in f["title"] for f in fs) and not any(w in repr(r) + repr(fs) for w in RAW), (bad_files, titles(fs)))
r = csv.parse(G4)
check("a link out of the gather is not followed: the file is named, the object is not read",
      "linked" not in r and any(x["file"] == f"namespaces/linked/{GROUP}/clusterserviceversions/escaped.yaml" and "not followed" in x["reason"] for x in r["_unreadable"]) and "escaped" not in json.dumps(names(r)), r.get("_unreadable"))
EMPTY = gather("no-olm")
write(EMPTY, "namespaces/demo/core/events.yaml", "kind: EventList\nitems: []\n")
for label, mod, what in (("CSVs", csv, "No ClusterServiceVersions in this must-gather"), ("Subscriptions", sub, "No Subscriptions in this must-gather")):
    fs = mod.findings(EMPTY)
    check(f"{label}: a gather without any: no data (an empty result), one INFO that says where the parser looked - never a GOOD",
          mod.parse(EMPTY) == {} and titles(fs) == [("info", what)] and f"namespaces/*/{GROUP}/" in fs[0]["detail"] and "trimmed gather" in fs[0]["detail"], fs)
check("a directory that is no must-gather at all parses as empty", csv.parse(os.path.join(WORK, "no-such-gather")) == {} and sub.parse(os.path.join(WORK, "no-such-gather")) == {})

# ---------------------------------------------------------------- 5. the quiet gather, the group page
check("the quiet gather: every CSV Succeeded and every subscription at its latest - one GOOD each (the copy counted apart)",
      csv.findings(QUIET) == [{"severity": "good", "badge": "good", "title": "3 ClusterServiceVersions, every one Succeeded", "detail": "1 more is a copy in the namespaces an operator watches"}]
      and titles(sub.findings(QUIET)) == [("info", "1 install plan not in the must-gather"), ("good", "4 subscriptions, every one at its latest known CSV")], (csv.findings(QUIET), sub.findings(QUIET)))
group = workloads.parse(GATHER)["findings"]
check("the Workloads group page sums both tabs' findings, each named by its tab and linked to it",
      ("bad", f"clusterserviceversion: demo-app/{AUDIT}: Failed") in titles(group) and ("bad", "subscription: payments-demo/example-mesh-operator: ResolutionFailed") in titles(group)
      and ("warn", "subscription: demo-app/example-cache-operator: UpgradePending") in titles(group)
      and all(f["link"]["tab"] == "workloads" for f in group if f["title"].startswith(("clusterserviceversion:", "subscription:"))), titles(group))

# ---------------------------------------------------------------- 6. the registry and the routes
from flask import Flask  # noqa: E402
import log_viewer  # noqa: E402

reg = log_viewer.PARSERS["mustgather"]["workloads"]["sub_tabs"]
check("the tabs are registered under Workloads, after the Secret, labelled by their kind; their templates exist",
      list(reg)[list(reg).index("secret") + 1:][:2] == ["clusterserviceversion", "subscription"]
      and reg["clusterserviceversion"] == {"module": "parsers.mustgather.clusterserviceversion", "icon": "fas fa-puzzle-piece", "label": "ClusterServiceVersion"}
      and reg["subscription"] == {"module": "parsers.mustgather.subscription", "icon": "fas fa-rss", "label": "Subscription"}
      and all(os.path.isfile(os.path.join(BACKEND, "templates", "tabs", f"mustgather_{k}.html")) for k in ("clusterserviceversion", "subscription")), list(reg))
check("a deep link by a sub-tab's own id resolves to its group", log_viewer._resolve_tab("mustgather", "clusterserviceversion", None) == ("workloads", "clusterserviceversion") and log_viewer._resolve_tab("mustgather", "subscription", None) == ("workloads", "subscription"))
check("the Workloads group page reads both parsers", "clusterserviceversion" in workloads.SUBS and "subscription" in workloads.SUBS)
app = Flask(__name__, template_folder=os.path.join(BACKEND, "templates"))
app.register_blueprint(log_viewer.log_viewer)
client = app.test_client()
tabs = client.post("/get_tabs", json={"report_type": "mustgather", "directory": GATHER}).get_json()["tabs"]
listed = next(t["sub_tabs"] for t in tabs if t["tab_name"] == "workloads")
check("/get_tabs lists ClusterServiceVersion and Subscription under Workloads", [s["label"] for s in listed][8:10] == ["ClusterServiceVersion", "Subscription"], [s["label"] for s in listed])
for key, panel, view, name in (("clusterserviceversion", "csvListPanel", "csvDetail", AUDIT), ("subscription", "subListPanel", "subDetail", "example-mesh-operator")):
    html = client.post("/load_tab", json={"report_type": "mustgather", "tab": "workloads", "sub_tab": key, "directory": GATHER}).get_json().get("html", "")
    check(f"/load_tab {key}: the page on the shared pieces - the Findings strip, the filter bar with the page's search field, the shared table, pager and detail page, the objects as data",
          'class="ui-findings"' in html and "data-ui-search" in html and '<table class="ui-table">' in html and 'class="ui-pager"' in html and f'id="{view}"' in html and "window.k8sDetail" in html and "K.page(view, {" in html
          and f'"name": "{name}"' in html and f'<div id="{panel}" class="grid grid-cols-1 gap-4">' in html, html[:300])
    html = client.post("/load_tab", json={"report_type": "mustgather", "tab": "workloads", "sub_tab": key, "directory": EMPTY}).get_json().get("html", "")
    check(f"/load_tab {key} over a gather without any: the Findings strip alone (the list hidden), saying there is none", f'<div id="{panel}" class="grid grid-cols-1 gap-4" hidden>' in html and "in this must-gather" in html and 'class="ui-findings"' in html, html[:300])
    html = client.post("/load_tab", json={"report_type": "mustgather", "tab": "workloads", "sub_tab": key, "directory": G4}).get_json().get("html", "")
    check(f"/load_tab {key} with files that could not be read: the list is shown, the files are the Findings' (not rows)", f'<div id="{panel}" class="grid grid-cols-1 gap-4">' in html and "could not be read" in html and '"_unreadable"' in html)
    data = client.post("/get_tab_data", json={"report_type": "mustgather", "tab": "workloads", "sub_tab": key, "directory": GATHER}).get_json()
    check(f"/get_tab_data {key} (the AI context): the tab's data, no icon image data", name in json.dumps(data) and "iVBORw0KGgo" not in json.dumps(data))

shutil.rmtree(WORK, ignore_errors=True)
print(f"\n{FAILED} check(s) failed" if FAILED else "\nAll checks passed")
sys.exit(1 if FAILED else 0)
