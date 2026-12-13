#!/usr/bin/env python3
"""
The must-gather pages drawn by the shared kinds page (backend/parsers/mustgather/_kinds.py,
templates/tabs/_kinds.html): Network > Service / Route / Ingress, Workloads > InstallPlan / CatalogSource /
OperatorGroup / Job / CronJob / PersistentVolumeClaim, Storage > PersistentVolume / StorageClass.

 1. The synthetic gather: every kind is read from both shapes (a list, one object per file; the cluster-scoped
    kinds from cluster-scoped-resources), each object with `_row`, `_state` and `_detail` (summary, tables).
 2. Every flag, on the object planted for it:
      Service                 a selector that matches no pod; no ready endpoint (EndpointSlices, else Endpoints)
      Route                   its Service missing; not admitted; a certificate expired / expiring soon - the TLS
                              Secrets page's verdict; the private key never leaves the parser
      Ingress                 a backend Service missing
      PersistentVolumeClaim   Pending, Lost, a StorageClass that is not in the gather
      PersistentVolume        Released, Failed
      StorageClass            more than one default; none
      Job                     Failed, retrying, active (counted)
      CronJob                 suspended; a last schedule old for its schedule (only the evident schedules)
      InstallPlan             Failed, waiting for a Manual approval; the embedded manifests left out
      CatalogSource           a connection state that is not READY
      OperatorGroup           more than one in a namespace
 3. What is not judged: a Service without a selector, an ExternalName, a Service whose endpoints the gather
    does not hold; a StorageClass reference when the gather holds no StorageClass; a schedule that is not evident.
 4. The files: an empty list, a null document, a malformed file (one readable WARN), a link out of the gather.
 5. A gather without any: one INFO that says where the parser looked, never a GOOD. The quiet gather: GOOD.
 6. The registry, the group pages (Network, Workloads, Storage), /get_tabs and /load_tab.

Hermetic: a temp directory of its own, the Flask test client, no network, nothing outside the venv.
Run with the backend venv's Python: backend/venv/bin/python tests/mustgather_more_kinds.test.py
"""
import importlib
import json
import os
import shutil
import subprocess
import sys
import tempfile
from datetime import datetime, timedelta, timezone

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.abspath(os.path.join(HERE, ".."))
BACKEND = os.path.join(REPO, "backend")
sys.path.insert(0, BACKEND)

import yaml  # noqa: E402
from parsers.mustgather import _certs, _kinds, cronjob, network, route, storage, tls_secrets, workloads  # noqa: E402

FAILED = 0
RAW = ("NoneType", "object is not", "Traceback", "object has no attribute", "line 1, column", "KeyError", "TypeError")
# sub-tab key -> (group tab, kind, plural directory, API group directory, cluster-scoped)
KINDS = {
    "service": ("network", "Service", "services", "core", False), "route": ("network", "Route", "routes", "route.openshift.io", False),
    "ingress": ("network", "Ingress", "ingresses", "networking.k8s.io", False),
    "installplan": ("workloads", "InstallPlan", "installplans", "operators.coreos.com", False), "catalogsource": ("workloads", "CatalogSource", "catalogsources", "operators.coreos.com", False),
    "operatorgroup": ("workloads", "OperatorGroup", "operatorgroups", "operators.coreos.com", False), "job": ("workloads", "Job", "jobs", "batch", False), "cronjob": ("workloads", "CronJob", "cronjobs", "batch", False),
    "persistentvolumeclaim": ("workloads", "PersistentVolumeClaim", "persistentvolumeclaims", "core", False),
    "persistentvolume": ("storage", "PersistentVolume", "persistentvolumes", "core", True), "storageclass": ("storage", "StorageClass", "storageclasses", "storage.k8s.io", True),
}
MOD = {k: importlib.import_module(f"parsers.mustgather.{k}") for k in KINDS}


def check(name, ok, info=""):
    global FAILED
    print(f"{'PASS' if ok else 'FAIL'}: {name}" + (f" | {str(info)[:700]}" if not ok and info else ""))
    if not ok:
        FAILED += 1


def names(result):
    return [f"{ns}/{name}" if ns else name for ns, name, _ in _kinds.objects(result)]


def titles(items):
    return [(f["severity"], f["title"]) for f in items]


def state(obj):
    return obj["_state"]["kind"], obj["_state"]["text"]


def summary(obj):
    return {k: v for k, v in obj["_detail"]["summary"]}


def table(obj, title):
    return next(t for t in obj["_detail"]["tables"] if t["title"] == title)


def write(base, rel, obj):
    path = os.path.join(base, rel)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as fh:
        fh.write(obj if isinstance(obj, str) else yaml.safe_dump(obj))


WORK = tempfile.mkdtemp(prefix="mg-kinds-")
gen = subprocess.run([sys.executable, os.path.join(HERE, "fixtures", "diagnostics-mock", "generate.py"), "--out", WORK, "--no-archives"], capture_output=True, text=True)
check("the synthetic gathers generate", gen.returncode == 0, gen.stderr[-300:])
GATHER = os.path.join(WORK, "must-gather.local.1234567890")
QUIET = os.path.join(WORK, "must-gather.local.9876543210")
inner = next(os.path.join(GATHER, e) for e in sorted(os.listdir(GATHER)) if os.path.isdir(os.path.join(GATHER, e)))

# ---------------------------------------------------------------- 1. the synthetic gather
shapes = [("namespaces/payments-demo/core/services.yaml", "namespaces/demo-app/core/services/demo-cache.yaml"), ("namespaces/payments-demo/route.openshift.io/routes.yaml", "namespaces/demo-app/route.openshift.io/routes/demo-web.yaml"),
          ("namespaces/payments-demo/core/persistentvolumeclaims.yaml", "namespaces/demo-app/core/persistentvolumeclaims/demo-cache-data.yaml"), ("namespaces/demo-app/batch/jobs.yaml", "namespaces/payments-demo/batch/jobs/payments-settle-28811520.yaml"),
          ("namespaces/demo-app/batch/cronjobs.yaml", "namespaces/payments-demo/batch/cronjobs/payments-settle.yaml"), ("namespaces/payments-demo/operators.coreos.com/installplans.yaml", "namespaces/demo-app/operators.coreos.com/installplans/install-b7m2t.yaml"),
          ("namespaces/payments-demo/operators.coreos.com/catalogsources.yaml", "namespaces/demo-app/operators.coreos.com/catalogsources/example-catalog.yaml"),
          ("namespaces/payments-demo/operators.coreos.com/operatorgroups.yaml", "namespaces/demo-app/operators.coreos.com/operatorgroups/demo-app-operators.yaml"),
          ("cluster-scoped-resources/storage.k8s.io/storageclasses.yaml", "cluster-scoped-resources/core/persistentvolumes/pv-demo-0001.yaml")]
check("the fixture holds both shapes of the kinds: a list in one place, one object per file in the other", all(os.path.isfile(os.path.join(inner, p)) for pair in shapes for p in pair), [p for pair in shapes for p in pair if not os.path.isfile(os.path.join(inner, p))])
text = ""
for dp, _dn, fns in os.walk(inner):
    for fn in fns:
        if any(part in dp for part in ("route.openshift.io", "batch", "discovery.k8s.io", "networking.k8s.io", "storage.k8s.io", "persistentvolumes")) or fn in ("endpoints.yaml", "persistentvolumeclaims.yaml"):
            with open(os.path.join(dp, fn), encoding="utf-8") as fh:
                text += fh.read()
check("nothing real in the new objects: no private key, the hosts end in example.test, the addresses outside the mock's pod network are documentation ranges",
      "PRIVATE KEY" not in text and "192.0.2.50" in text and ".example.test" in text and not any(w in text for w in ("192.168.", "@gmail", "/Users/", "/home/")))
DATA = {k: MOD[k].parse(GATHER) for k in KINDS}
EXPECT = {
    "service": ["demo-app/demo-batch", "demo-app/demo-cache", "demo-app/demo-external", "demo-app/demo-web", "payments-demo/payments-api", "payments-demo/payments-worker", "payments-demo/postgres-demo"],
    "route": ["demo-app/demo-legacy", "demo-app/demo-web", "payments-demo/payments", "payments-demo/payments-admin"], "ingress": ["demo-app/demo-web"],
    "installplan": ["demo-app/install-b7m2t", "demo-app/install-x4k9q", "payments-demo/install-f3h8n"], "catalogsource": ["demo-app/example-catalog", "payments-demo/example-partner-catalog"],
    "operatorgroup": ["demo-app/demo-app-extra", "demo-app/demo-app-operators", "payments-demo/payments-demo-operators"],
    "job": ["demo-app/demo-cleanup-28809900", "demo-app/demo-migrate-schema", "demo-app/demo-report-28810440", "demo-app/demo-report-28811880", "payments-demo/payments-settle-28811520"],
    "cronjob": ["demo-app/demo-backup", "demo-app/demo-cleanup", "demo-app/demo-report", "payments-demo/payments-settle"],
    "persistentvolumeclaim": ["demo-app/demo-cache-data", "payments-demo/data-postgres-demo-0", "payments-demo/payments-archive", "payments-demo/payments-old"],
    "persistentvolume": ["pv-demo-0001", "pv-demo-0002", "pv-demo-0003", "pv-demo-0004", "pv-demo-0005"], "storageclass": ["example-fast", "example-nfs", "example-standard"],
}
for key, (tab, kind, plural, group, cluster) in KINDS.items():
    data = DATA[key]
    page = data.get("_page") or {}
    check(f"{kind}: the planted objects, from both shapes" + (", under the one '' namespace of a cluster-scoped kind" if cluster else ", keyed by namespace then name"), names(data) == EXPECT[key] and (not cluster or sorted(k for k in data if not k.startswith("_")) == [""]), names(data))
    check(f"{kind}: the page is described by the parser - its group, its kind, its columns - and is {'cluster-scoped' if cluster else 'namespaced'}",
          (page.get("tab"), page.get("sub_tab"), page.get("kind"), page.get("namespaced")) == (tab, key, kind, not cluster) and len(page.get("columns") or []) >= 4
          and all(set(c) == {"key", "label", "w", "p", "num"} for c in page["columns"]) and page["plural"].startswith(kind), page)
    objs = [o for _ns, _n, o in _kinds.objects(data)]
    check(f"{kind}: every object carries the cells of its row (one per column), its verdict and the shared detail record with a Summary, tables and its Findings",
          all(set(o["_row"]) == {c["key"] for c in page["columns"]} and all(isinstance(v, str) for v in o["_row"].values()) and o["_state"]["kind"] in _kinds.RANK and o["_state"]["text"]
              and isinstance(o["_detail"]["summary"], list) and isinstance(o["_detail"]["tables"], list) and "ownership" in o["_detail"] and "findings" in o["_detail"] and isinstance(o["_age_seconds"], int) for o in objs))
    check(f"{kind}: the result is JSON (what the template embeds) and holds no raw exception text", not any(w in json.dumps(data) for w in RAW))

# ---------------------------------------------------------------- 2. the flags
svc, rt, ing = DATA["service"], DATA["route"], DATA["ingress"]
check("Service: a selector that matches no pod of the namespace is a warning that names the selector; a Service whose pods are there is OK with its ready count",
      state(svc["demo-app"]["demo-batch"]) == ("warn", "No pods") and "app=demo-batch matches no pod of demo-app" in svc["demo-app"]["demo-batch"]["_state"]["why"]
      and svc["demo-app"]["demo-web"]["_state"] == {"kind": "ok", "text": "OK", "why": "2 of 3 endpoint addresses ready"} and svc["demo-app"]["demo-web"]["_row"]["endpoints"] == "2/3 ready", svc["demo-app"]["demo-batch"]["_state"])
check("Service: no ready endpoint is a warning - from the Endpoints object when the gather holds no EndpointSlice of the Service",
      state(svc["payments-demo"]["payments-worker"]) == ("warn", "No ready endpoints") and svc["payments-demo"]["payments-worker"]["_row"]["endpoints"] == "0/1 ready"
      and ("warn", "No ready endpoints") in titles(svc["payments-demo"]["payments-worker"]["_detail"]["findings"]), svc["payments-demo"]["payments-worker"]["_state"])
web_eps = table(svc["demo-app"]["demo-web"], "Endpoints")
check("Service: the detail lists the endpoints - the address, the pod as a link to its page, the node, Ready as a badge, the ports; a not-ready one is a warning row",
      [h["text"] for h in web_eps["head"]] == ["Address", "Pod", "Node", "Ready", "Ports"] and len(web_eps["rows"]) == 3
      and web_eps["rows"][0]["cells"][1] == {"link": {"text": "demo-web-7d9f8b6c5-abcde", "tab": "workloads", "sub_tab": "pod", "query": "detail=demo-app/demo-web-7d9f8b6c5-abcde", "title": "Open the Pod"}}
      and [(r["cells"][3]["badge"], r["cls"]) for r in web_eps["rows"]] == [("ok", ""), ("ok", ""), ("warn", "ui-row-warn")] and web_eps["rows"][0]["cells"][4] == "8080/TCP", web_eps["rows"])
check("Service: the Summary has the type, the ports, the selector as chips, the pods it selects and the Routes that send to it (links)",
      summary(svc["demo-app"]["demo-web"])["Pods selected"] == "3 in the must-gather" and summary(svc["demo-app"]["demo-web"])["Selector"] == {"labels": {"app": "demo-web"}}
      and summary(svc["demo-app"]["demo-web"])["Routes"]["link"]["query"] == "detail=demo-app/demo-web" and summary(svc["payments-demo"]["payments-api"])["External"] == "192.0.2.40", summary(svc["demo-app"]["demo-web"]))
legacy, soon, pay, admin = rt["demo-app"]["demo-legacy"], rt["demo-app"]["demo-web"], rt["payments-demo"]["payments"], rt["payments-demo"]["payments-admin"]
check("Route: a target Service that is not in the gather is bad, and so is a Route a router did not admit (its reason and message)",
      state(legacy) == ("bad", "Service missing") and "Service demo-legacy is not in the must-gather" in legacy["_state"]["why"] and summary(legacy)["Service"] == "demo-legacy (not in the must-gather)"
      and state(admin) == ("bad", "Not admitted") and "HostAlreadyClaimed" in admin["_state"]["why"] and table(admin, "Routers")["rows"][0]["cls"] == "ui-row-bad", (legacy["_state"], admin["_state"]))
check("Route: an expired certificate is a bad finding of the detail, one that ends within 30 days a warning - the days as the TLS Secrets page counts them",
      ("bad", "Certificate expired") in titles(legacy["_detail"]["findings"]) and legacy["_row"]["expires"] == "12 days ago" and legacy["_detail"]["certificate"]["status"] == "Expired"
      and state(soon) == ("warn", "Certificate expires soon") and soon["_row"]["expires"] == "19 days left" and soon["_detail"]["certificate"]["not_after"] == "2026-11-01T12:00:00Z"
      and soon["_detail"]["certificate"]["names"] == ["demo-web.apps.demo.example.test"] and state(pay) == ("ok", "Admitted") and pay["_detail"]["certificate"]["status"] == "Valid", (legacy["_row"], soon["_state"]))
check("Route: the private key of spec.tls never leaves the parser - masked in the object, its size kept, said in the Summary; the certificate (public) stays",
      "not-a-key" not in json.dumps(rt) and pay["spec"]["tls"]["key"].startswith("•••• (") and pay["spec"]["tls"]["key"].endswith(" bytes)") and summary(pay)["Private key"] == "masked (never shown)"
      and pay["spec"]["tls"]["certificate"].startswith("-----BEGIN CERTIFICATE-----"), pay["spec"]["tls"].get("key"))
check("Route: a Service that is there is a link to its detail", summary(pay)["Service"] == {"link": {"text": "payments-api", "tab": "network", "sub_tab": "service", "query": "detail=payments-demo/payments-api", "title": "Open the Service"}})
ingress = ing["demo-app"]["demo-web"]
check("Ingress: a path whose Service is not in the gather is bad; the Rules table marks it, the Service that is there is a link",
      state(ingress) == ("bad", "Service missing") and "demo-batch-v2" in ingress["_state"]["why"] and [(r["cells"][1], r["cells"][5].get("text"), r["cls"]) for r in table(ingress, "Rules")["rows"]] == [("/", "In the gather", ""), ("/batch", "Missing", "ui-row-bad")]
      and table(ingress, "Rules")["rows"][0]["cells"][3]["link"]["sub_tab"] == "service" and summary(ingress)["TLS secrets"]["link"]["sub_tab"] == "secret", ingress["_state"])

pvc, pv, sc = DATA["persistentvolumeclaim"], DATA["persistentvolume"], DATA["storageclass"]
archive, old, bound = pvc["payments-demo"]["payments-archive"], pvc["payments-demo"]["payments-old"], pvc["payments-demo"]["data-postgres-demo-0"]
check("PersistentVolumeClaim: Pending is a warning, Lost is bad, Bound is ok", state(archive) == ("warn", "Pending") and state(old) == ("bad", "Lost") and "pv-demo-0009 no longer exists" in old["_state"]["why"] and state(bound) == ("ok", "Bound"), (archive["_state"], old["_state"]))
check("PersistentVolumeClaim: a StorageClass that is not in the gather is a finding of its own, naming the classes that are",
      ("warn", "StorageClass missing") in titles(archive["_detail"]["findings"]) and "example-archive is not in the must-gather (it holds example-fast, example-nfs, example-standard)" in json.dumps(archive["_detail"]["findings"]), titles(archive["_detail"]["findings"]))
check("PersistentVolumeClaim: the Summary links the volume and the class (Storage); Mounted by lists the pods that mount the claim",
      summary(bound)["Volume"]["link"] == {"text": "pv-demo-0001", "tab": "storage", "sub_tab": "persistentvolume", "query": "detail=pv-demo-0001", "title": "Open the PersistentVolume"} and summary(bound)["StorageClass"]["link"]["sub_tab"] == "storageclass"
      and [r[0]["link"]["text"] for r in table(bound, "Mounted by")["rows"]] == ["postgres-demo-0"] and summary(old)["Volume"] == "pv-demo-0009" and table(old, "Mounted by")["rows"] == [], summary(bound))
check("PersistentVolume: Released is a warning (its claim named), Failed is bad (the status's reason), Available is neither",
      state(pv[""]["pv-demo-0003"]) == ("warn", "Released") and "payments-demo/payments-export is gone" in pv[""]["pv-demo-0003"]["_state"]["why"] and state(pv[""]["pv-demo-0004"]) == ("bad", "Failed")
      and pv[""]["pv-demo-0004"]["_state"]["why"].startswith("VolumeFailedDelete: ") and state(pv[""]["pv-demo-0005"]) == ("muted", "Available") and state(pv[""]["pv-demo-0001"]) == ("ok", "Bound"), pv[""]["pv-demo-0003"]["_state"])
check("PersistentVolume: a claim that is in the gather is a link, one that is not says so; the source says where the data is",
      summary(pv[""]["pv-demo-0001"])["Claim"]["link"]["query"] == "detail=payments-demo/data-postgres-demo-0" and summary(pv[""]["pv-demo-0003"])["Claim"] == "payments-demo/payments-export (not in the must-gather)"
      and summary(pv[""]["pv-demo-0002"])["Source"] == "nfs: 192.0.2.50:/exports/demo-cache" and pv[""]["pv-demo-0001"]["_row"]["source"] == "csi", summary(pv[""]["pv-demo-0002"]))
check("StorageClass: two marked default - each a warning that names both; the one that is not is muted; the class's volumes are counted and listed",
      state(sc[""]["example-fast"]) == ("warn", "Default (1 of 2)") and state(sc[""]["example-standard"]) == ("warn", "Default (1 of 2)") and "(example-fast, example-standard)" in sc[""]["example-fast"]["_state"]["why"]
      and state(sc[""]["example-nfs"]) == ("muted", "No") and sc[""]["example-fast"]["_row"]["volumes"] == "4" and len(table(sc[""]["example-fast"], "Volumes")["rows"]) == 4
      and ["type", "ssd"] in table(sc[""]["example-fast"], "Parameters")["rows"], sc[""]["example-fast"]["_state"])

jobs, crons = DATA["job"], DATA["cronjob"]
check("Job: Failed is bad with the condition's reason; retrying after failed pods a warning; Complete ok; a running one wears Active",
      jobs["demo-app"]["demo-migrate-schema"]["_state"] == {"kind": "bad", "text": "Failed", "why": "BackoffLimitExceeded: Job has reached the specified backoff limit"}
      and state(jobs["payments-demo"]["payments-settle-28811520"]) == ("warn", "Retrying") and state(jobs["demo-app"]["demo-report-28810440"]) == ("ok", "Complete") and state(jobs["demo-app"]["demo-report-28811880"]) == ("info", "Active"),
      [state(o) for _a, _b, o in _kinds.objects(jobs)])
check("Job: the cells - completions, active, failed, the duration (to the failure for a failed Job), its CronJob; the Summary links the CronJob",
      jobs["demo-app"]["demo-migrate-schema"]["_row"] == {"completions": "0/1", "active": "0", "failed": "4", "duration": "20 min", "owner": "-", "age": "2 h"}
      and jobs["demo-app"]["demo-report-28810440"]["_row"]["owner"] == "CronJob demo-report" and summary(jobs["demo-app"]["demo-report-28810440"])["CronJob"]["link"]["query"] == "detail=demo-app/demo-report", jobs["demo-app"]["demo-migrate-schema"]["_row"])
check("Job: the active Jobs are one line of the Findings, counted; the failed and the retrying ones are named",
      titles(MOD["job"].findings(GATHER)) == [("bad", "demo-app/demo-migrate-schema: Failed"), ("warn", "payments-demo/payments-settle-28811520: Retrying"), ("info", "2 active Jobs")], titles(MOD["job"].findings(GATHER)))
check("CronJob: suspended is a warning; a last schedule nine hours old for an hourly schedule is 'Schedule missed'; one with a running Job wears Active; a weekday schedule is not judged",
      state(crons["demo-app"]["demo-cleanup"]) == ("warn", "Suspended") and crons["demo-app"]["demo-backup"]["_state"] == {"kind": "warn", "text": "Schedule missed", "why": "last scheduled 9 h 40 min before the gather; the schedule @hourly runs every 1 h"}
      and state(crons["demo-app"]["demo-report"]) == ("info", "Active") and state(crons["payments-demo"]["payments-settle"]) == ("info", "Active"), [state(o) for _a, _b, o in _kinds.objects(crons)])
check("CronJob: the detail lists its Jobs with their state (links), and shows the pod template of the Jobs it creates as the shared container cards",
      [(r["cells"][0]["link"]["text"], r["cells"][1]["text"]) for r in table(crons["demo-app"]["demo-report"], "Jobs")["rows"]] == [("demo-report-28810440", "Complete"), ("demo-report-28811880", "Active")]
      and crons["demo-app"]["demo-report"]["_detail"]["containers"][0]["name"] == "run" and summary(crons["demo-app"]["demo-report"])["Schedule"] == "*/30 * * * * (every 30 min)", table(crons["demo-app"]["demo-report"], "Jobs")["rows"])
INTERVALS = {"*/5 * * * *": 300, "* * * * *": 60, "0 * * * *": 3600, "30 */6 * * *": 21600, "0 3 * * *": 86400, "15 2 * * 0": 604800, "0 0 1 * *": 31 * 86400, "@hourly": 3600, "@daily": 86400, "@weekly": 604800,
             "TZ=Etc/UTC 0 4 * * *": 86400, "15 2 * * 1-5": None, "0 9,17 * * *": None, "0 0 1 1 *": None, "*/5 9-17 * * *": None, "not a schedule": None, "": None, "@reboot": None, "*/0 * * * *": None}
check("CronJob: only the evident schedules have an interval (every N minutes or hours, hourly, daily, weekly, monthly, the @ shorthands); a list, a range, a month or nonsense has none",
      {s: cronjob.interval_of(s) for s in INTERVALS} == INTERVALS, {s: cronjob.interval_of(s) for s in INTERVALS if cronjob.interval_of(s) != INTERVALS[s]})
NOW = datetime(2026, 10, 12, 14, 40, 12, tzinfo=timezone.utc)


def cj(schedule, last_minutes=None, created_minutes=60 * 24 * 30, suspend=False):
    stamp = lambda m: (NOW - timedelta(minutes=m)).strftime("%Y-%m-%dT%H:%M:%SZ")  # noqa: E731
    return {"metadata": {"name": "x", "creationTimestamp": stamp(created_minutes)}, "spec": {"schedule": schedule, "suspend": suspend}, "status": {"lastScheduleTime": stamp(last_minutes)} if last_minutes is not None else {}}


LATE = [(cj("@hourly", 125), None), (cj("@hourly", 131), "Schedule missed"), (cj("*/5 * * * *", 19), None), (cj("*/5 * * * *", 21), "Schedule missed"), (cj("0 3 * * *", 60 * 47), None), (cj("0 3 * * *", 60 * 49), "Schedule missed"),
        (cj("@hourly"), "Never scheduled"), (cj("@hourly", created_minutes=30), None), (cj("@hourly", 600, suspend=True), None), (cj("15 2 * * 1-5", 60 * 24 * 20), None)]
check("CronJob: late is conservative - more than twice the interval and ten minutes; never scheduled only once it is that old; suspended or not evident: not judged",
      [(cronjob.lateness(o, NOW) or (None, None))[1] for o, _e in LATE] == [e for _o, e in LATE], [(cronjob.lateness(o, NOW) or (None, None))[1] for o, _e in LATE])

plans, cats, groups = DATA["installplan"], DATA["catalogsource"], DATA["operatorgroup"]
waiting, failed_plan = plans["demo-app"]["install-x4k9q"], plans["payments-demo"]["install-f3h8n"]
check("InstallPlan: a Manual plan that is not approved is a warning (RequiresApproval), Failed is bad with the condition's reason, Complete ok",
      waiting["_state"] == {"kind": "warn", "text": "RequiresApproval", "why": "a Manual approval: nothing is installed until spec.approved is set to true"} and state(failed_plan) == ("bad", "Failed")
      and failed_plan["_state"]["why"].startswith("InstallComponentFailed: bundle unpacking failed") and state(plans["demo-app"]["install-b7m2t"]) == ("ok", "Complete"), (waiting["_state"], failed_plan["_state"]))
check("InstallPlan: the manifests its steps embed are left out (their size stays), the Steps table names each resource, the Summary links the CSV and the Subscription",
      "made-up manifest text" not in json.dumps(plans) and waiting["status"]["plan"][0]["resource"]["manifest"].endswith(", not shown)") and summary(waiting)["Manifests"].startswith("2 not shown")
      and [r["cells"][0] for r in table(waiting, "Steps")["rows"]] == ["ClusterServiceVersion", "CustomResourceDefinition"] and summary(waiting)["Subscriptions"]["link"]["query"] == "detail=demo-app/example-cache-operator"
      and summary(plans["demo-app"]["install-b7m2t"])["CSVs"]["link"]["query"] == "detail=demo-app/example-audit-operator.v2.0.0" and summary(waiting)["CSVs"] == "example-cache-operator.v0.10.0 (not in the must-gather)", summary(waiting))
partner = cats["payments-demo"]["example-partner-catalog"]
check("CatalogSource: a connection that is not READY is flagged (TRANSIENT_FAILURE bad) with the address; READY is ok; the Subscriptions that read a catalog are listed, across namespaces",
      state(partner) == ("bad", "TRANSIENT_FAILURE") and "example-partner-catalog.payments-demo.svc:50051 is TRANSIENT_FAILURE, not READY" in partner["_state"]["why"] and state(cats["demo-app"]["example-catalog"]) == ("ok", "READY")
      and [(r[0], r[1]["link"]["text"]) for r in table(cats["demo-app"]["example-catalog"], "Subscriptions")["rows"]] == [("demo-app", "example-audit-operator"), ("demo-app", "example-cache-operator"), ("payments-demo", "example-ledger-operator")]
      and cats["demo-app"]["example-catalog"]["_row"]["subscriptions"] == "3" and cats["demo-app"]["example-catalog"]["_row"]["source"] == "quay.io/example-org/example-catalog"
      and summary(cats["demo-app"]["example-catalog"])["Image"].startswith("quay.io/example-org/example-catalog@sha256:"), partner["_state"])
check("OperatorGroup: two in one namespace - both bad, each naming the other; the one group of a namespace is OK",
      state(groups["demo-app"]["demo-app-extra"]) == ("bad", "Multiple OperatorGroups") and state(groups["demo-app"]["demo-app-operators"]) == ("bad", "Multiple OperatorGroups")
      and "2 OperatorGroups in demo-app (demo-app-extra, demo-app-operators)" in groups["demo-app"]["demo-app-extra"]["_state"]["why"] and state(groups["payments-demo"]["payments-demo-operators"]) == ("ok", "OK"), groups["demo-app"]["demo-app-extra"]["_state"])
for key, (tab, kind, _p, _g, _c) in KINDS.items():
    fs = MOD[key].findings(GATHER)
    flagged = [f for f in fs if f["severity"] in ("bad", "warn")]
    check(f"{kind}: the page's Findings name each flagged object, worst first, each linked to the page searched for it; no GOOD beside a problem",
          flagged and all(f["link"]["tab"] == tab and f["link"]["sub_tab"] == key for f in flagged) and [f["severity"] for f in fs] == sorted((f["severity"] for f in fs), key=["bad", "warn", "info", "good"].index)
          and not any(f["severity"] == "good" for f in fs), titles(fs))

# ---------------------------------------------------------------- 3. what is not judged
G3 = os.path.join(WORK, "must-gather.local.3333333333")
write(G3, "namespaces/a/core/events.yaml", "kind: EventList\nitems: []\n")
write(G3, "namespaces/a/core/services.yaml", {"kind": "ServiceList", "items": [
    {"kind": "Service", "metadata": {"name": "no-selector"}, "spec": {"clusterIP": "172.30.0.5", "ports": [{"port": 80}]}}, {"kind": "Service", "metadata": {"name": "external"}, "spec": {"type": "ExternalName", "externalName": "db.example.test", "selector": {"app": "x"}}},
    {"kind": "Service", "metadata": {"name": "selects"}, "spec": {"selector": {"app": "web"}, "ports": [{"port": 80}]}}, {"kind": "Service", "metadata": {"name": "odd"}, "spec": None, "status": "text"}]})
write(G3, "namespaces/a/pods/web-1/web-1.yaml", {"kind": "Pod", "metadata": {"name": "web-1", "labels": {"app": "web"}}, "spec": {"containers": []}})
write(G3, "namespaces/a/core/persistentvolumeclaims.yaml", {"kind": "PersistentVolumeClaimList", "items": [{"kind": "PersistentVolumeClaim", "metadata": {"name": "c"}, "spec": {"storageClassName": "anything"}, "status": {"phase": "Bound"}}]})
write(G3, "namespaces/a/route.openshift.io/routes/r.yaml", {"kind": "Route", "metadata": {"name": "r"}, "spec": {"host": "r.example.test", "to": {"kind": "Service", "name": "selects"}, "tls": {"termination": "edge", "certificate": "not a certificate"}}})
s3 = MOD["service"].parse(G3)["a"]
check("a Service without a selector and an ExternalName are not judged; a Service whose endpoints the gather does not hold is judged by its pods alone; a null spec reads as an empty one",
      [state(s3[n]) for n in ("no-selector", "external", "selects", "odd")] == [("ok", "OK")] * 4 and s3["selects"]["_row"]["endpoints"] == "-" and summary(s3["selects"])["Endpoints"] == "not in the must-gather"
      and summary(s3["selects"])["Pods selected"] == "1 in the must-gather" and table(s3["selects"], "Endpoints")["empty"].startswith("The must-gather holds no EndpointSlice"), [state(s3[n]) for n in s3])
G3B = os.path.join(WORK, "must-gather.local.3333333334")
write(G3B, "namespaces/b/core/events.yaml", "kind: EventList\nitems: []\n")
write(G3B, "namespaces/b/core/services.yaml", {"kind": "ServiceList", "items": [{"kind": "Service", "metadata": {"name": "lonely"}, "spec": {"selector": {"app": "gone"}, "ports": [{"port": 80}]}}]})
write(G3B, "namespaces/c/route.openshift.io/routes/r.yaml", {"kind": "Route", "metadata": {"name": "r"}, "spec": {"host": "r.example.test", "to": {"kind": "Service", "name": "somewhere"}}})
write(G3B, "namespaces/c/networking.k8s.io/ingresses/i.yaml", {"kind": "Ingress", "metadata": {"name": "i"}, "spec": {"defaultBackend": {"service": {"name": "somewhere", "port": {"number": 80}}}}})
lonely = MOD["service"].parse(G3B)["b"]["lonely"]
check("what the gather does not hold cannot be called missing: a selector in a namespace without any pod manifest, a Route's or an Ingress's Service in a namespace without any Service",
      state(lonely) == ("ok", "OK") and summary(lonely)["Pods selected"] == "the must-gather holds no pod of b" and state(MOD["route"].parse(G3B)["c"]["r"]) == ("muted", "OK") and summary(MOD["route"].parse(G3B)["c"]["r"])["Service"] == "somewhere"
      and state(MOD["ingress"].parse(G3B)["c"]["i"]) == ("ok", "OK") and table(MOD["ingress"].parse(G3B)["c"]["i"], "Rules")["rows"][0]["cells"][5] == "", (lonely["_state"], MOD["route"].parse(G3B)["c"]["r"]["_state"]))
check("a claim's StorageClass is not called missing when the gather holds no StorageClass at all", state(MOD["persistentvolumeclaim"].parse(G3)["a"]["c"]) == ("ok", "Bound"))
r3 = MOD["route"].parse(G3)["a"]["r"]
check("a Route without a status is not called 'not admitted'; a certificate that cannot be read is a warning, never an exception", state(r3) == ("warn", "Certificate unreadable") and summary(r3)["Service"]["link"]["text"] == "selects" and table(r3, "Routers")["rows"] == [], r3["_state"])
write(G3, "cluster-scoped-resources/storage.k8s.io/storageclasses/plain.yaml", {"kind": "StorageClass", "metadata": {"name": "plain"}, "provisioner": "csi.example.test"})
fs = MOD["storageclass"].findings(G3)
check("StorageClass: classes without a default - one warning of the Findings", titles(fs) == [("warn", "No default StorageClass")] and state(MOD["storageclass"].parse(G3)[""]["plain"]) == ("muted", "No"), titles(fs))
check("the certificate reader: a PEM's subject, names and end; anything else is None, never an exception",
      _certs.read_pem(None) is None and _certs.read_pem("") is None and _certs.read_pem("-----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----\n") is None and _certs.read_pem(12) is None)
check("the certificate verdict is the TLS Secrets page's: expired, expiring soon within 60 days, valid beyond",
      [tls_secrets.expiry_status(NOW + timedelta(days=d), NOW)[0] for d in (-1, 0.5, 30, 60, 61)] == ["Expired", "Expiring Soon", "Expiring Soon", "Expiring Soon", "Valid"]
      and tls_secrets.expiry_status(NOW - timedelta(days=12, hours=3), NOW)[2] == "12 days ago" and [route.certificate({"certificate": ""}, NOW), route.certificate({}, NOW)] == [(None, None), (None, None)])

# ---------------------------------------------------------------- 4. the files
G4 = os.path.join(WORK, "must-gather.local.4444444444")
write(G4, "namespaces/x/core/events.yaml", "kind: EventList\nitems: []\n")
for key, (tab, kind, plural, group, cluster) in KINDS.items():
    base = f"cluster-scoped-resources/{group}" if cluster else f"namespaces/x/{group}"
    write(G4, f"{base}/{plural}.yaml", {"kind": kind + "List", "items": [{"kind": kind, "metadata": {"name": "twice"}, "spec": {"marker": "list"}}, {"kind": kind, "metadata": {"name": "from-list"}}]})
    write(G4, f"{base}/{plural}/twice.yaml", {"kind": kind, "metadata": {"name": "twice"}, "spec": {"marker": "file"}})
    write(G4, f"{base}/{plural}/from-file.yaml", {"kind": kind, "metadata": {"name": "from-file"}})
    write(G4, f"{base}/{plural}/empty.yaml", "")
    write(G4, f"{base}/{plural}/null.yaml", "null\n")
    write(G4, f"{base}/{plural}/other.yaml", {"kind": "ConfigMap", "metadata": {"name": "not-one"}})
    write(G4, f"{base}/{plural}/broken.yaml", f"kind: {kind}\nmetadata: [unclosed\n")
    write(WORK, f"outside-{key}.yaml", {"kind": kind, "metadata": {"name": "escaped"}})
    os.symlink(os.path.join(WORK, f"outside-{key}.yaml"), os.path.join(G4, base, plural, "escaped.yaml"))
for key, (tab, kind, plural, group, cluster) in KINDS.items():
    r = MOD[key].parse(G4)
    fs = MOD[key].findings(G4)
    prefix = "" if cluster else "x/"
    bad_files = {x["file"]: x["reason"] for x in r.get("_unreadable", [])}
    base = f"cluster-scoped-resources/{group}" if cluster else f"namespaces/x/{group}"
    check(f"{kind}: the list and the per-object files are read, the first copy of a name wins; an empty file, a null document and another kind are no objects; bare objects (no spec, no status) are read",
          names(r) == [prefix + n for n in ("from-file", "from-list", "twice")] and r["" if cluster else "x"]["twice"]["spec"] == {"marker": "list"}, names(r))
    check(f"{kind}: a malformed file is named with a readable reason in one WARN; a link out of the gather is not followed; no raw exception text",
          bad_files.get(f"{base}/{plural}/broken.yaml", "").startswith("not valid YAML") and f"{base}/{plural}/escaped.yaml" in bad_files and "escaped" not in names(r)
          and any(f["severity"] == "warn" and "could not be read" in f["title"] for f in fs) and not any(w in repr(r) + repr(fs) for w in RAW), (bad_files, titles(fs)))

# ---------------------------------------------------------------- 5. a gather without any; the quiet gather
EMPTY = os.path.join(WORK, "must-gather.local.5555555555")
write(EMPTY, "namespaces/demo/core/events.yaml", "kind: EventList\nitems: []\n")
for key, (tab, kind, plural, group, cluster) in KINDS.items():
    r, fs = MOD[key].parse(EMPTY), MOD[key].findings(EMPTY)
    where = f"cluster-scoped-resources/{group}/{plural}" if cluster else f"namespaces/*/{group}/{plural}"
    check(f"{kind}: a gather without any - no object, one INFO that says where the parser looked, never a GOOD",
          names(r) == [] and len(fs) == 1 and fs[0]["severity"] == "info" and fs[0]["title"].startswith(f"No {kind}") and "in this must-gather" in fs[0]["title"] and where in fs[0]["detail"], fs)
    check(f"{kind}: a directory that is no must-gather parses as empty", names(MOD[key].parse(os.path.join(WORK, "no-such-gather"))) == [])
    fs = MOD[key].findings(QUIET)
    check(f"{kind}: the quiet gather - nothing flagged, one GOOD that counts the objects", [f["severity"] for f in fs] == ["good"] and fs[0]["title"][0].isdigit(), titles(fs))
check("the quiet gather's Routes carry no certificate the page would flag and its StorageClasses have one default",
      MOD["route"].findings(QUIET)[0]["title"] == "2 Routes, every Service found, no certificate expired or expiring within 30 days" and MOD["storageclass"].findings(QUIET)[0]["title"] == "3 StorageClasses, one default (example-fast)")

# ---------------------------------------------------------------- 6. the registry, the group pages, the routes
from flask import Flask  # noqa: E402
import log_viewer  # noqa: E402

reg = log_viewer.PARSERS["mustgather"]
check("the registry: Service, Route and Ingress lead the Network group; InstallPlan, CatalogSource and OperatorGroup follow Subscription under Workloads, then Job, CronJob and PersistentVolumeClaim (SecurityContextConstraints, a list that judges nothing, is last: mustgather_scc.test.py); Storage holds the cluster-scoped kinds",
      list(reg["network"]["sub_tabs"]) == ["service", "route", "ingress", "nmstate"] and list(reg["storage"]["sub_tabs"]) == ["persistentvolume", "storageclass"] and reg["storage"]["label"] == "Storage"
      and list(reg["workloads"]["sub_tabs"])[list(reg["workloads"]["sub_tabs"]).index("subscription") + 1:] == ["installplan", "catalogsource", "operatorgroup", "job", "cronjob", "persistentvolumeclaim", "securitycontextconstraints"]
      and list(reg).index("storage") == list(reg).index("workloads") + 1)
check("every tab is labelled by its full kind name, reads its own parser and has its template (two lines over the shared kinds page)",
      all(reg[tab]["sub_tabs"][key]["label"] == kind and reg[tab]["sub_tabs"][key]["module"] == f"parsers.mustgather.{key}" for key, (tab, kind, _p, _g, _c) in KINDS.items())
      and all('{% import "tabs/_kinds.html" as kinds %}\n{{ kinds.page(data, findings) }}\n' in open(os.path.join(BACKEND, "templates", "tabs", f"mustgather_{key}.html"), encoding="utf-8").read() for key in KINDS))
check("a deep link by a sub-tab's own id resolves to its group", all(log_viewer._resolve_tab("mustgather", key, None) == (tab, key) for key, (tab, *_rest) in KINDS.items()))
check("the group pages read their parsers", network.SUBS == ("service", "route", "ingress", "nmstate") and storage.SUBS == ("persistentvolume", "storageclass")
      and workloads.SUBS[-7:] == ("installplan", "catalogsource", "operatorgroup", "job", "cronjob", "persistentvolumeclaim", "securitycontextconstraints"))
for mod, tab, expect in ((network, "network", ("bad", "route: demo-app/demo-legacy: Service missing")), (storage, "storage", ("bad", "persistentvolume: pv-demo-0004: Failed")), (workloads, "workloads", ("bad", "job: demo-app/demo-migrate-schema: Failed"))):
    group_findings = mod.parse(GATHER)["findings"]
    check(f"the {tab} group page sums its tabs' findings, each named by its tab and linked to it", expect in titles(group_findings) and all(f["link"]["tab"] == tab for f in group_findings if f["severity"] in ("bad", "warn") and f["title"].split(":")[0] in KINDS), titles(group_findings)[:8])
app = Flask(__name__, template_folder=os.path.join(BACKEND, "templates"))
app.register_blueprint(log_viewer.log_viewer)
client = app.test_client()
tabs = client.post("/get_tabs", json={"report_type": "mustgather", "directory": GATHER}).get_json()["tabs"]
by_tab = {t["tab_name"]: [s["label"] for s in t.get("sub_tabs") or []] for t in tabs}
check("/get_tabs lists the new tabs in their groups, by kind name", by_tab["network"][:3] == ["Service", "Route", "Ingress"] and by_tab["storage"] == ["PersistentVolume", "StorageClass"]
      and by_tab["workloads"][-7:] == ["InstallPlan", "CatalogSource", "OperatorGroup", "Job", "CronJob", "PersistentVolumeClaim", "SCC"], by_tab)
html = client.post("/load_tab", json={"report_type": "mustgather", "tab": "storage", "directory": GATHER}).get_json().get("html", "")
check("/load_tab storage: the group page is its tabs' Findings", 'class="ui-findings"' in html and "pv-demo-0004: Failed" in html, html[:300])
for key, (tab, kind, _p, _g, cluster) in KINDS.items():
    html = client.post("/load_tab", json={"report_type": "mustgather", "tab": tab, "sub_tab": key, "directory": GATHER}).get_json().get("html", "")
    check(f"/load_tab {key}: the page on the shared pieces - the Findings strip, the filter bar with the page's search field, the shared table, pager and detail page, the objects as data"
          + (", no Namespace column or select for a cluster-scoped kind" if cluster else ", the Namespace column and select"),
          'class="ui-findings"' in html and "data-ui-search" in html and '<table class="ui-table">' in html and 'class="ui-pager"' in html and 'id="kindDetail"' in html and "window.k8sDetail" in html and "K.page(view, {" in html
          and f'"name": "{EXPECT[key][0].split("/")[-1]}"' in html and '<div id="kindListPanel" class="grid grid-cols-1 gap-4">' in html and ('id="kindNamespaceFilter"' in html) == (not cluster) and (">Namespace <i" in html) == (not cluster)
          and f'aria-label="Search {DATA[key]["_page"]["plural"]}"' in html, html[:300])
    html = client.post("/load_tab", json={"report_type": "mustgather", "tab": tab, "sub_tab": key, "directory": EMPTY}).get_json().get("html", "")
    check(f"/load_tab {key} over a gather without any: the Findings strip alone (the list hidden), saying there is none", '<div id="kindListPanel" class="grid grid-cols-1 gap-4" hidden>' in html and f"No {kind}" in html and 'class="ui-findings"' in html, html[:300])
    html = client.post("/load_tab", json={"report_type": "mustgather", "tab": tab, "sub_tab": key, "directory": G4}).get_json().get("html", "")
    check(f"/load_tab {key} with files that could not be read: the list is shown, the files are the Findings' (not rows)", '<div id="kindListPanel" class="grid grid-cols-1 gap-4">' in html and "could not be read" in html)
html = client.post("/load_tab", json={"report_type": "mustgather", "tab": "network", "sub_tab": "route", "directory": GATHER}).get_json().get("html", "")
data = client.post("/get_tab_data", json={"report_type": "mustgather", "tab": "network", "sub_tab": "route", "directory": GATHER}).get_json()
check("the Route page and its data for the AI context never hold the private key of spec.tls", "not-a-key" not in html and "not-a-key" not in json.dumps(data) and "payments.apps.demo.example.test" in html)

shutil.rmtree(WORK, ignore_errors=True)
print(f"\n{FAILED} check(s) failed" if FAILED else "\nAll checks passed")
sys.exit(1 if FAILED else 0)
