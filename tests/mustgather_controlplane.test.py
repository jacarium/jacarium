#!/usr/bin/env python3
"""
Cluster > Control Plane of a must-gather (backend/parsers/mustgather/controlplane.py): etcd, kube-apiserver,
kube-controller-manager and kube-scheduler on the shared kinds page.

 1. The synthetic gather: a row per component; the planted problems are the rows' states and the Findings; the
    quiet gather is four Healthy rows and one GOOD line.
 2. etcd: the members joined from the member list, the endpoint health and status; the database against its quota;
    the defragmentation hint; the warnings of the logs counted per member, each a link into the Log Viewer.
 3. Made-up gathers: an unhealthy member, no leader, an alarm, a learner, a database at its quota, "database space
    exceeded", a pod that is not ready, a failed revision, revisions from the pod labels, a guard pod, a startup
    monitor pod, the quota of etcd 3.6's endpoint status.
 4. What is not in the gather is "not collected": never Healthy, never GOOD; an empty gather is one INFO; an
    etcd_info file that the collection left empty is not collected, not broken.
 5. The files: invalid JSON is one WARN; a log linked out of the gather is not read; a .gz log and the rotated
    files are.
 6. The registry, /get_tabs and /load_tab.

Hermetic: a temp directory of its own, the Flask test client, no network, nothing outside the venv.
Run with the backend venv's Python: backend/venv/bin/python tests/mustgather_controlplane.test.py
"""
import gzip
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
from datetime import datetime, timedelta
from urllib.parse import unquote

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.abspath(os.path.join(HERE, ".."))
BACKEND = os.path.join(REPO, "backend")
sys.path.insert(0, BACKEND)

import yaml  # noqa: E402
from parsers.mustgather import controlplane as cp, log_viewer as lv  # noqa: E402

FAILED = 0
RAW = ("NoneType", "object is not", "Traceback", "object has no attribute", "line 1, column", "KeyError", "TypeError")
NAMES = ["etcd", "kube-apiserver", "kube-controller-manager", "kube-scheduler"]
# diagnostics-ui.js: the cross-link grammar of a Log Collection page
QUERY = re.compile(r"^sources=([^&]*)((?:&(?:from|to|level)=[^&]*)*)(?:&q=(.*))?$")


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


def write(base, rel, obj):
    path = os.path.join(base, rel)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as fh:
        fh.write(obj if isinstance(obj, str) else (json.dumps(obj) if rel.endswith(".json") else yaml.safe_dump(obj)))


WORK = tempfile.mkdtemp(prefix="mg-controlplane-")
gen = subprocess.run([sys.executable, os.path.join(HERE, "fixtures", "diagnostics-mock", "generate.py"), "--out", WORK, "--no-archives"], capture_output=True, text=True)
check("the synthetic gathers generate", gen.returncode == 0, gen.stderr[-300:])
GATHER = os.path.join(WORK, "must-gather.local.1234567890")
QUIET = os.path.join(WORK, "must-gather.local.9876543210")

# ---------------------------------------------------------------- 1. the synthetic gather
data = cp.parse(GATHER)
objs = data[""]
fs = cp.findings(GATHER)
check("the page: on the Cluster group, cluster-scoped, a row per component with its columns",
      data["_page"]["tab"] == "system" and data["_page"]["sub_tab"] == "controlplane" and data["_page"]["namespaced"] is False and data["_page"]["name"] == "Component"
      and [c["label"] for c in data["_page"]["columns"]] == ["Operator", "Revision", "Pods ready", "Restarts", "Log warnings"] and list(objs) == NAMES, data["_page"])
check("the rows: the operator's word, the revisions of the nodes, the pods ready, the restarts, the etcd log warnings",
      objs["etcd"]["_row"] == {"operator": "Available", "revision": "7", "pods": "3/3", "restarts": "0", "warnings": "59"}
      and objs["kube-apiserver"]["_row"] == {"operator": "Progressing", "revision": "11, 12", "pods": "3/3", "restarts": "0", "warnings": "-"}
      and objs["kube-controller-manager"]["_row"] == {"operator": "Available", "revision": "9", "pods": "3/3", "restarts": "6", "warnings": "-"}
      and objs["kube-scheduler"]["_row"] == {"operator": "Available", "revision": "8", "pods": "3/3", "restarts": "0", "warnings": "-"}, {n: o["_row"] for n, o in objs.items()})
states = {n: (o["_state"]["kind"], o["_state"]["text"]) for n, o in objs.items()}
check("the states: the worst problem of each component; the scheduler is Healthy",
      states == {"etcd": ("warn", "Database near quota"), "kube-apiserver": ("warn", "Progressing"), "kube-controller-manager": ("warn", "Pod restarting"), "kube-scheduler": ("ok", "Healthy")}, states)
check("the Findings: every planted problem once, worst first; the defragmentation hint is INFO; no GOOD line",
      titles(fs) == [("warn", "36 slow etcd requests logged"), ("warn", "7 slow etcd disk syncs logged"), ("warn", "6 etcd clock drift warnings logged"), ("warn", "6 late etcd heartbeats logged"),
                     ("warn", "2 etcd leader-changed errors logged"), ("warn", "2 etcd lost-leader messages logged"), ("warn", "etcd database at 81% of its quota"),
                     ("warn", "kube-apiserver operator is Progressing"), ("warn", "kube-apiserver revisions differ across nodes"), ("warn", "kube-controller-manager-master-1 restarted 6 times"),
                     ("info", "etcd database file is 54% free space")], titles(fs))
by = {f["title"]: f for f in fs}
check("the details are short facts: who and how much",
      by["36 slow etcd requests logged"]["detail"] == "etcd-master-0 12, etcd-master-1 12, etcd-master-2 12." and by["6 late etcd heartbeats logged"]["detail"] == "etcd-master-1 6."
      and by["etcd database at 81% of its quota"]["detail"] == "6.5 GiB of 8.0 GiB on master-2." and by["etcd database file is 54% free space"]["detail"] == "Defragmentation would release 3.5 GiB on master-2."
      and by["kube-apiserver revisions differ across nodes"]["detail"] == "master-0 12, master-1 12, master-2 11. Latest is 12."
      and by["kube-apiserver operator is Progressing"]["detail"].startswith("NodeInstallerProgressing: 1 node is at revision 11"), fs)
check("no text of the page is long: a title or a detail is at most 20 words, one sentence",
      all(len(f["title"].split()) <= 12 and len(f["detail"].split()) <= 20 and f["detail"].count(". ") <= 1 for f in fs), [f for f in fs if len(f["detail"].split()) > 20])
check("a restarting pod links to its detail on Workloads > Pod",
      by["kube-controller-manager-master-1 restarted 6 times"]["link"] == {"tab": "workloads", "sub_tab": "pod", "query": "detail=openshift-kube-controller-manager/kube-controller-manager-master-1"})
q = cp.parse(QUIET)
check("the quiet gather: four Healthy rows, no log warning, one GOOD line",
      {n: o["_state"]["text"] for n, o in q[""].items()} == dict.fromkeys(NAMES, "Healthy") and q[""]["etcd"]["_row"]["warnings"] == "0" and q[""]["kube-apiserver"]["_row"]["revision"] == "12"
      and titles(cp.findings(QUIET)) == [("good", "4 control plane components without a problem")], (titles(cp.findings(QUIET)), {n: o["_state"] for n, o in q[""].items()}))
check("the row's object is the ClusterOperator with its conditions; a component's own findings are its problems",
      objs["kube-apiserver"]["kind"] == "ClusterOperator" and [c["type"] for c in objs["kube-apiserver"]["_detail"]["conditions"]][:3] == ["Degraded", "Progressing", "Available"]
      and titles(objs["kube-apiserver"]["_detail"]["findings"]) == [("warn", "Progressing"), ("warn", "Revisions differ")] and objs["kube-scheduler"]["_detail"]["findings"] == [], objs["kube-apiserver"]["_detail"]["findings"])

# ---------------------------------------------------------------- 2. etcd
e = summary(objs["etcd"])
check("etcd Summary: members, leader, database against the quota, what is in use, alarms, the raft term",
      e["Operator"] == "Available" and e["Latest revision"] == "7" and e["Node revisions"] == "7" and e["Pods ready"] == "3 of 3" and e["Members"] == "3, 3 healthy" and e["Leader"] == "master-0"
      and e["Database size"] == "6.5 GiB, 81% of the 8.0 GiB quota" and e["In use"] == "3.0 GiB (46% of the file)" and e["Alarms"] == "none" and e["Raft term"] == "17", e)
members = table(objs["etcd"], "Members")
check("Members: a row per member with its endpoint, health, role, sizes and raft index",
      [r["cells"][0] for r in members["rows"]] == ["master-0", "master-1", "master-2"] and [r["cells"][3] for r in members["rows"]] == ["leader", "member", "member"]
      and members["rows"][1]["cells"][2] == {"badge": "ok", "text": "healthy, 41.124ms"} and members["rows"][0]["cells"][4:] == ["6.5 GiB", "3.0 GiB", "51234567"]
      and members["rows"][0]["cells"][1].endswith(":2379"), members["rows"])
logs = table(objs["etcd"], "Log warnings")
rows = {(r["cells"][0], r["cells"][1]): r["cells"] for r in logs["rows"]}
check("Log warnings: the lines per member and message",
      {k: v[2] for k, v in rows.items()} == {("etcd-master-0", "Slow request"): "12", ("etcd-master-0", "Leader changed"): "1", ("etcd-master-0", "Leader lost"): "1", ("etcd-master-0", "Clock drift"): "3",
                                             ("etcd-master-1", "Slow request"): "12", ("etcd-master-1", "Slow disk sync"): "7", ("etcd-master-1", "Late heartbeat"): "6", ("etcd-master-1", "Clock drift"): "3",
                                             ("etcd-master-2", "Slow request"): "12", ("etcd-master-2", "Leader changed"): "1", ("etcd-master-2", "Leader lost"): "1"}, {k: v[2] for k, v in rows.items()})
link = rows[("etcd-master-1", "Late heartbeat")][3]["link"]
check("a row links into the Log Viewer: the member's etcd container, the window from the message's first line to its last (to the second, the end exclusive, before the term), searched for the message",
      link["tab"] == "log_collection" and link["sub_tab"] == "log_viewer" and re.fullmatch(r"sources=openshift-etcd%2Fetcd-master-1%2Fetcd&from=\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d&to=\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d&q=failed%20to%20send%20out%20heartbeat", link["query"])
      and "its first line to its last" in link["title"], link)


def opened(query, with_term=True):
    """The rows the Log Viewer shows for a link: its sources, its window as the viewer takes it (To is inclusive: the
    second before the link's end), its term."""
    m = QUERY.match(query)
    opt = dict(kv.split("=", 1) for kv in m.group(2).split("&") if kv)
    want = set(unquote(m.group(1)).split(","))
    paths = [x["path"] for x in lv.sources_of(GATHER) if x["type"] == "container" and f"{x['namespace']}/{x['pod']}/{x['container']}" in want]
    params = {"paths": paths, "limit": 5000}
    if opt:
        params["start"], params["end"] = opt["from"], (datetime.fromisoformat(opt["to"]) - timedelta(seconds=1)).isoformat()
    if with_term and m.group(3):
        params["query"] = [unquote(m.group(3))]
    q, err = lv.validate(params, GATHER)
    assert not err, err
    return lv.search(GATHER, q, workers=1)["entries"]


beats, around, whole = opened(link["query"]), opened(link["query"], with_term=False), opened(link["query"].replace("&from=", "&x1=").replace("&to=", "&x2=").split("&x1=")[0])
check("the link lands on the message: its window holds every counted line (6 late heartbeats) and only lines from the first to the last of them - a small part of the member's log",
      len(beats) == 6 and all("failed to send out heartbeat" in e["message"] for e in beats) and 6 <= len(around) < len(whole)
      and min(e["timestamp_obj"] for e in around)[:19] == min(e["timestamp_obj"] for e in beats)[:19] and max(e["timestamp_obj"] for e in around)[:19] == max(e["timestamp_obj"] for e in beats)[:19],
      (len(beats), len(around), len(whole)))
spans = cp.log_counts(GATHER)["etcd-master-1"]["spans"]
check("log_counts: a pattern's span is the first and the last time of its lines as the viewer shows them (the rotated files too); a pattern with no line has none; log_link without a span is the search alone",
      spans["heartbeat"][0][:19] == min(e["timestamp_obj"] for e in beats)[:19] and spans["heartbeat"][1][:19] == max(e["timestamp_obj"] for e in beats)[:19] and "space" not in spans and spans["fsync"][0] < spans["fsync"][1]
      and cp.log_link(["etcd-m0"], "slow fdatasync") == "sources=openshift-etcd%2Fetcd-m0%2Fetcd&q=slow%20fdatasync" and cp.log_link(["etcd-m0"], "x", ("not a time", "")) == "sources=openshift-etcd%2Fetcd-m0%2Fetcd&q=x"
      and cp.log_link(["etcd-m0"], "x", ("2026-10-12T03:04:05.250000", "2026-10-12T03:04:05.900000")) == "sources=openshift-etcd%2Fetcd-m0%2Fetcd&from=2026-10-12T03:04:05&to=2026-10-12T03:04:06&q=x", spans)
windowed = [r["cells"][3]["link"]["query"] for r in logs["rows"]] + [f["link"]["query"] for f in fs if (f.get("link") or {}).get("sub_tab") == "log_viewer"]
check("every row's and every Findings line's link has the window, and it holds exactly the lines the row counts",
      all("&from=" in x and "&to=" in x for x in windowed) and [len(opened(r["cells"][3]["link"]["query"])) for r in logs["rows"]] == [int(r["cells"][2]) for r in logs["rows"]],
      [(r["cells"][0], r["cells"][1], r["cells"][2], len(opened(r["cells"][3]["link"]["query"]))) for r in logs["rows"]])
listed = {f"{s['namespace']}/{s['pod']}/{s['container']}" for s in lv.sources_of(GATHER) if s["type"] == "container"}
links = [r["cells"][3]["link"]["query"] for r in logs["rows"]] + [f["link"]["query"] for f in fs if (f.get("link") or {}).get("sub_tab") == "log_viewer"] + [a["query"] for a in objs["etcd"]["_detail"]["actions"] if a["sub_tab"] == "log_viewer"]
check("every Log Viewer link is the viewer's grammar and names sources the viewer lists",
      len(links) == 18 and all(QUERY.match(x) and set(unquote(QUERY.match(x).group(1)).split(",")) <= listed for x in links), links[:3])
terms = {unquote(QUERY.match(x).group(3)) for x in links if QUERY.match(x).group(3)}
check("a link's term is the substring that was counted, so the search finds the counted lines", terms == {p[2] for p in cp.LOG_PATTERNS} - {"database space exceeded"}, terms)
rotated = sorted(s["kind"] for s in lv.sources_of(GATHER) if s["type"] == "container" and s["pod"] == "etcd-master-1" and s["container"] == "etcd")
check("the rotated files of a container log (logs/rotated/<n>.log.<stamp>[.gz]) are sources of the viewer, so the lines counted in them are found",
      len(rotated) == 3 and rotated[0] == "current" and all(re.match(r"^rotated \d{8}-\d{6}$", k) for k in rotated[1:])
      and cp.log_counts(GATHER)["etcd-master-1"]["counts"]["fsync"] == 7 and cp.log_counts(QUIET)["etcd-master-1"]["counts"]["fsync"] == 0, rotated)
slow = by["36 slow etcd requests logged"]["link"]["query"]
check("a Findings line links every member that logged the message", unquote(QUERY.match(slow).group(1)) == "openshift-etcd/etcd-master-0/etcd,openshift-etcd/etcd-master-1/etcd,openshift-etcd/etcd-master-2/etcd" and by["36 slow etcd requests logged"]["count"] == 36, slow)
check("the actions: the etcd logs of every member, the component's pods",
      [a["label"] for a in objs["etcd"]["_detail"]["actions"]] == ["Open pods", "Open etcd logs"] and objs["etcd"]["_detail"]["actions"][0]["query"] == "openshift-etcd"
      and [a["label"] for a in objs["kube-scheduler"]["_detail"]["actions"]] == ["Open pods"], objs["etcd"]["_detail"]["actions"])
nodes = table(objs["kube-apiserver"], "Nodes")
check("Nodes: revision, target, the pod (a link to Workloads > Pod), its status and restarts",
      nodes["rows"][2]["cells"][:4] == ["master-2", "11", "12", "-"] and nodes["rows"][0]["cells"][:4] == ["master-0", "12", "-", "-"]
      and nodes["rows"][0]["cells"][4] == {"link": {"text": "kube-apiserver-master-0", "tab": "workloads", "sub_tab": "pod", "query": "detail=openshift-kube-apiserver/kube-apiserver-master-0", "title": "Open the Pod"}}
      and nodes["rows"][0]["cells"][5] == {"badge": "ok", "text": "Running"} and table(objs["kube-controller-manager"], "Nodes")["rows"][1]["cells"][6] == "6", nodes["rows"])

# ---------------------------------------------------------------- 3. made-up gathers
CO = "cluster-scoped-resources/config.openshift.io/clusteroperators"
OP = "cluster-scoped-resources/operator.openshift.io"
IDS = [101, 102, 103]
ADDR = ["192.0.2.11", "192.0.2.12", "192.0.2.13"]


def operator(name, degraded=False, available=True, message=""):
    return {"apiVersion": "config.openshift.io/v1", "kind": "ClusterOperator", "metadata": {"name": name, "creationTimestamp": "2026-01-01T00:00:00Z"},
            "status": {"conditions": [{"type": "Degraded", "status": "True" if degraded else "False", "message": message}, {"type": "Available", "status": "True" if available else "False", "message": message},
                                      {"type": "Progressing", "status": "False"}], "versions": [{"name": "operator", "version": "4.16.12"}]}}


def static_pod(ns, name, node, revision=None, ready=True, restarts=0, waiting=None, env=None, container="c"):
    state = {"waiting": {"reason": waiting}} if waiting else {"running": {"startedAt": "2026-01-01T00:00:00Z"}}
    return {"apiVersion": "v1", "kind": "Pod", "metadata": {"name": name, "namespace": ns, "labels": {"revision": str(revision)} if revision else {}},
            "spec": {"nodeName": node, "containers": [{"name": container, "image": "quay.io/example-org/app:1", **({"env": env} if env else {})}]},
            "status": {"phase": "Running", "containerStatuses": [{"name": container, "ready": ready, "restartCount": restarts, "state": state}]}}


def etcd_gather(base, health=(True, True, True), leader=101, alarms=None, learner=None, db=1000 * 2 ** 20, in_use=None, quota=8 * 2 ** 30, log=None):
    write(base, f"{CO}/etcd.yaml", operator("etcd"))
    write(base, f"{OP}/etcds/cluster.yaml", {"kind": "Etcd", "metadata": {"name": "cluster"}, "status": {"latestAvailableRevision": 3, "nodeStatuses": [{"nodeName": f"m{i}", "currentRevision": 3} for i in range(3)]}})
    for i in range(3):
        write(base, f"namespaces/openshift-etcd/pods/etcd-m{i}/etcd-m{i}.yaml", static_pod("openshift-etcd", f"etcd-m{i}", f"m{i}", 3, container="etcd",
                                                                                         env=[{"name": "ETCD_QUOTA_BACKEND_BYTES", "value": str(quota)}] if quota else None))
        write(base, f"namespaces/openshift-etcd/pods/etcd-m{i}/etcd/etcd/logs/current.log", (log or {}).get(i, "2026-01-01T00:00:00.000000000+00:00 stderr F started\n"))
    write(base, "etcd_info/member_list.json", {"header": {}, "members": [{"ID": IDS[i], "name": f"m{i}", "clientURLs": [f"https://{ADDR[i]}:2379"], **({"isLearner": True} if learner == i else {})} for i in range(3)]})
    write(base, "etcd_info/endpoint_health.json", [{"endpoint": f"https://{ADDR[i]}:2379", "health": health[i], "took": "5ms", **({} if health[i] else {"error": "context deadline exceeded"})} for i in range(3)])
    write(base, "etcd_info/endpoint_status.json", [{"Endpoint": f"https://{ADDR[i]}:2379", "Status": {"header": {"member_id": IDS[i]}, "dbSize": db, "dbSizeInUse": in_use or db, "leader": leader, "raftTerm": 4, "raftIndex": 9}}
                                                   for i in range(3) if health[i]])
    write(base, "etcd_info/alarm_list.json", {"header": {}, **({"alarms": alarms} if alarms else {})})
    return base


G1 = etcd_gather(os.path.join(WORK, "sick"), health=(True, False, True), leader=0, alarms=[{"memberID": 103, "alarm": 1}, {"memberID": 101, "alarm": "CORRUPT"}], learner=2, db=int(7.8 * 2 ** 30),
                 log={0: "x mvcc: database space exceeded\ny etcdserver: mvcc: DATABASE SPACE EXCEEDED\nz apply request took too long\n"})
f1 = cp.findings(G1)
s1 = cp.parse(G1)[""]["etcd"]
check("an unhealthy member, no leader, both alarms, a database at its quota and \"database space exceeded\" are BAD; a learner and a few slow requests are INFO",
      titles(f1) == [("bad", "2 etcd space-exceeded errors logged"), ("bad", "etcd alarm CORRUPT on m0"), ("bad", "etcd alarm NOSPACE on m2"), ("bad", "etcd database at 97% of its quota"),
                     ("bad", "etcd has no leader"), ("bad", "etcd member m1 is unhealthy"), ("info", "1 slow etcd request logged"), ("info", "etcd member m2 is a learner")], titles(f1))
check("... with their facts: the error of the health check, what an alarm means, who reported no leader",
      next(f for f in f1 if f["title"] == "etcd member m1 is unhealthy")["detail"] == "context deadline exceeded"
      and next(f for f in f1 if "NOSPACE" in f["title"])["detail"] == "etcd accepts only reads and deletes until space is freed and the alarm is disarmed."
      and next(f for f in f1 if f["title"] == "etcd has no leader")["detail"] == "m0, m2 reported no leader." and s1["_state"]["kind"] == "bad", f1)
check("... on the page: the alarms and the leader in the Summary, the unhealthy member's row marked, the learner's role",
      summary(s1)["Alarms"] == "NOSPACE on m2, CORRUPT on m0" and summary(s1)["Leader"] == "none reported" and summary(s1)["Members"] == "3, 2 healthy"
      and table(s1, "Members")["rows"][1]["cls"] == "ui-row-bad" and table(s1, "Members")["rows"][1]["cells"][2] == {"badge": "bad", "text": "unhealthy"} and table(s1, "Members")["rows"][2]["cells"][3] == "learner", summary(s1))
G2 = etcd_gather(os.path.join(WORK, "noquota"), quota=None, db=500 * 2 ** 20, in_use=200 * 2 ** 20)
check("without the quota in the pod the size is shown and not judged; 60% free space of a 500 MiB file is the hint",
      summary(cp.parse(G2)[""]["etcd"])["Database size"] == "500 MiB, quota not collected" and titles(cp.findings(G2)) == [("info", "etcd database file is 60% free space"), ("good", "1 control plane component without a problem")], cp.findings(G2))
G2b = etcd_gather(os.path.join(WORK, "quota36"), quota=None, db=7 * 2 ** 30)
st36 = [{"Endpoint": f"https://{ADDR[i]}:2379", "Status": {"header": {"member_id": IDS[i]}, "version": "3.6.5", "dbSize": 7 * 2 ** 30, "dbSizeInUse": 7 * 2 ** 30, "dbSizeQuota": 8 * 2 ** 30, "leader": 101,
                                                             "raftTerm": 4, "raftIndex": 9, **({"isLearner": True} if i == 2 else {})}} for i in range(3)]
write(G2b, "etcd_info/endpoint_status.json", st36)
check("etcd 3.6 reports its quota in the endpoint status (dbSizeQuota): judged against it when the pod does not say; a learner by its status",
      summary(cp.parse(G2b)[""]["etcd"])["Database size"] == "7.0 GiB, 88% of the 8.0 GiB quota"
      and titles(cp.findings(G2b)) == [("warn", "etcd database at 88% of its quota"), ("info", "etcd member m2 is a learner")], cp.findings(G2b))
G3 = etcd_gather(os.path.join(WORK, "small"), db=50 * 2 ** 20, in_use=10 * 2 ** 20)
check("a small file is never a defragmentation hint; a healthy etcd alone is one GOOD line", titles(cp.findings(G3)) == [("good", "1 control plane component without a problem")], cp.findings(G3))
check("the thresholds are the documented ones", (cp.QUOTA_WARN, cp.QUOTA_BAD, cp.FRAGMENTED_PCT, cp.FRAGMENTED_MIN_BYTES, cp.SLOW_FLOOR, cp.RESTARTS_WARN) == (80, 95, 45, 100 * 2 ** 20, 10, 5))

G4 = os.path.join(WORK, "pods")
NS = "openshift-kube-scheduler"
write(G4, f"{CO}/kube-scheduler.yaml", operator("kube-scheduler", degraded=True, message="NodeControllerDegraded: the node m1 is not ready\nsecond line"))
write(G4, f"{OP}/kubeschedulers/cluster.yaml", {"kind": "KubeScheduler", "metadata": {"name": "cluster"}, "status": {"latestAvailableRevision": 6, "nodeStatuses": [
    {"nodeName": "m0", "currentRevision": 5}, {"nodeName": "m1", "currentRevision": 5, "targetRevision": 6, "lastFailedRevision": 6, "lastFailedRevisionErrors": ["installer pod failed: exit 1"]}]}})
write(G4, f"namespaces/{NS}/pods/openshift-kube-scheduler-m0/openshift-kube-scheduler-m0.yaml", static_pod(NS, "openshift-kube-scheduler-m0", "m0", 5))
write(G4, f"namespaces/{NS}/pods/openshift-kube-scheduler-m1/openshift-kube-scheduler-m1.yaml", static_pod(NS, "openshift-kube-scheduler-m1", "m1", 5, ready=False, restarts=14, waiting="CrashLoopBackOff"))
write(G4, f"namespaces/{NS}/pods/openshift-kube-scheduler-guard-m0/openshift-kube-scheduler-guard-m0.yaml", static_pod(NS, "openshift-kube-scheduler-guard-m0", "m0", ready=False))
# library-go's startup monitor of a single-node cluster carries the revision label too; a pod named like a static pod of another node is none
write(G4, f"namespaces/{NS}/pods/openshift-kube-scheduler-startup-monitor-m0/openshift-kube-scheduler-startup-monitor-m0.yaml", static_pod(NS, "openshift-kube-scheduler-startup-monitor-m0", "m0", 6, ready=False))
write(G4, f"namespaces/{NS}/pods/openshift-kube-scheduler-operator-x/openshift-kube-scheduler-operator-x.yaml", static_pod(NS, "openshift-kube-scheduler-operator-x", "m0", 9, ready=False))
write(G4, "namespaces/openshift-kube-controller-manager/pods/kube-controller-manager-m0/kube-controller-manager-m0.yaml", static_pod("openshift-kube-controller-manager", "kube-controller-manager-m0", "m0", 4))
write(G4, "namespaces/openshift-kube-controller-manager/pods/kube-controller-manager-m1/kube-controller-manager-m1.yaml", static_pod("openshift-kube-controller-manager", "kube-controller-manager-m1", "m1", 3))
d4 = cp.parse(G4)[""]
f4 = cp.findings(G4)
check("a Degraded operator and a crash-looping pod are BAD; a failed revision and revisions that differ are WARN; the guard pod, the startup monitor and a pod of another name are no static pod",
      [t for t in titles(f4) if t[0] in ("bad", "warn")] == [("bad", "kube-scheduler operator is Degraded"), ("bad", "openshift-kube-scheduler-m1 is CrashLoopBackOff"),
                                                              ("warn", "kube-controller-manager revisions differ across nodes"), ("warn", "kube-scheduler revision 6 failed on m1"),
                                                              ("warn", "kube-scheduler revisions differ across nodes")]
      and d4["kube-scheduler"]["_row"] == {"operator": "Degraded", "revision": "5", "pods": "1/2", "restarts": "14", "warnings": "-"} and d4["kube-scheduler"]["_state"] == {"kind": "bad", "text": "Degraded", "why": "NodeControllerDegraded: the node m1 is not ready"}, (titles(f4), d4["kube-scheduler"]["_row"]))
check("... the failed revision with its first error, the crash-looping pod with its restarts; its row is marked",
      next(f for f in f4 if "revision 6 failed" in f["title"])["detail"] == "installer pod failed: exit 1" and next(f for f in f4 if "CrashLoopBackOff" in f["title"])["detail"] == "14 restarts."
      and table(d4["kube-scheduler"], "Nodes")["rows"][1]["cls"] == "ui-row-bad" and table(d4["kube-scheduler"], "Nodes")["rows"][1]["cells"][1:4] == ["5", "6", "6"], f4)
check("without the operator's object the revisions are the pods' labels, and the page says so",
      summary(d4["kube-controller-manager"])["Node revisions"] == "3, 4 (from the pod labels)" and summary(d4["kube-controller-manager"])["Latest revision"] == "not collected"
      and next(f for f in f4 if f["title"] == "kube-controller-manager revisions differ across nodes")["detail"] == "m0 4, m1 3.", summary(d4["kube-controller-manager"]))

# ---------------------------------------------------------------- 4. not collected
check("what is not in the gather is said, never judged: no operator status is INFO, the row is not Healthy, a component without anything is Not collected",
      ("info", "kube-controller-manager: operator status not collected") in titles(f4) and summary(d4["kube-controller-manager"])["Operator"] == "not collected"
      and d4["kube-apiserver"]["_state"]["text"] == "Not collected" and d4["etcd"]["_state"]["text"] == "Not collected" and d4["etcd"]["_row"] == {"operator": "not collected", "revision": "-", "pods": "-", "restarts": "-", "warnings": "-"}
      and not any(t[1].startswith(("etcd", "kube-apiserver")) for t in titles(f4)) and not any(s == "good" for s, _t in titles(f4)), titles(f4))
G5 = os.path.join(WORK, "operators-only")
for n in NAMES:
    write(G5, f"{CO}/{n}.yaml", operator(n))
d5 = cp.parse(G5)[""]
f5 = cp.findings(G5)
check("a gather with the cluster operators only: every row Partly collected, a line per component that names what is missing, no GOOD line",
      {o["_state"]["text"] for o in d5.values()} == {"Partly collected"} and d5["etcd"]["_state"]["why"] == "Not collected: node revisions, pods, member status, logs."
      and titles(f5) == [("info", "etcd: node revisions, pods, member status, logs not collected"), ("info", "kube-apiserver: node revisions, pods not collected"),
                         ("info", "kube-controller-manager: node revisions, pods not collected"), ("info", "kube-scheduler: node revisions, pods not collected")]
      and summary(d5["etcd"])["Members"] == "not collected" and summary(d5["etcd"])["Leader"] == "not collected" and summary(d5["etcd"])["Database size"] == "not collected" and summary(d5["etcd"])["Alarms"] == "not collected"
      and table(d5["etcd"], "Log warnings")["empty"] == "etcd logs not collected." and table(d5["etcd"], "Members")["empty"] == "Member status not collected (etcd_info).", (titles(f5), d5["etcd"]["_state"]))
G5b = etcd_gather(os.path.join(WORK, "etcdctl-failed"))
for key in cp.ETCD_INFO:      # the collection redirects each etcdctl call into its file: a call that failed leaves it empty
    write(G5b, f"etcd_info/{key}.json", "\n" if key == "alarm_list" else "")
d5b = cp.parse(G5b)
check("etcd_info files left empty by a failed etcdctl call: member status not collected, no broken file, never Healthy",
      "_unreadable" not in d5b and d5b[""]["etcd"]["_state"] == {"kind": "info", "text": "Partly collected", "why": "Not collected: member status."} and summary(d5b[""]["etcd"])["Members"] == "not collected"
      and summary(d5b[""]["etcd"])["Alarms"] == "not collected" and titles(cp.findings(G5b)) == [("info", "etcd: member status not collected")], (d5b.get("_unreadable"), d5b[""]["etcd"]["_state"], titles(cp.findings(G5b))))
EMPTY = os.path.join(WORK, "empty")
write(EMPTY, "namespaces/apps/pods/a/a.yaml", static_pod("apps", "a", "w0"))
fe = cp.findings(EMPTY)
check("a gather without anything of the control plane: no row, one INFO that names the places looked for - never a GOOD",
      "" not in cp.parse(EMPTY) and len(fe) == 1 and fe[0]["severity"] == "info" and fe[0]["title"] == "No control plane data in this must-gather" and "etcd_info" in fe[0]["detail"] and f"{CO}" in fe[0]["detail"], fe)
check("a directory that is no must-gather parses as empty", "" not in cp.parse(os.path.join(WORK, "no-such-gather")))

# ---------------------------------------------------------------- 5. the files
G6 = etcd_gather(os.path.join(WORK, "files"))
write(G6, "etcd_info/endpoint_status.json", "{not json")
write(G6, "etcd_info/endpoint_health.json", {"odd": "shape"})
write(G6, "etcd_info/member_list.json", {"members": ["odd", {"ID": 101, "name": "m0", "clientURLs": "odd"}, {"ID": 102, "peerURLs": ["https://192.0.2.12:2380"]}]})
OUTSIDE = os.path.join(WORK, "outside.log")
write(WORK, "outside.log", "apply request took too long\n" * 50)
os.symlink(OUTSIDE, os.path.join(G6, "namespaces/openshift-etcd/pods/etcd-m0/etcd/etcd/logs/previous.log"))
with gzip.open(os.path.join(G6, "namespaces/openshift-etcd/pods/etcd-m1/etcd/etcd/logs/previous.log.gz"), "wb") as fh:
    fh.write(b"a lost leader 65 at term 3\n" * 3 + b"slow fdatasync\n")
write(G6, "namespaces/openshift-etcd/pods/etcd-guard-m0/etcd/etcd/logs/current.log", "slow fdatasync\n")
ROT = "namespaces/openshift-etcd/pods/etcd-m1/etcd/etcd/logs/rotated"
write(G6, f"{ROT}/0.log.20260101-000000", "2026-01-01T00:00:00.000000000+00:00 stderr F prober found high clock drift\n" * 2)
os.makedirs(os.path.join(G6, ROT), exist_ok=True)
with gzip.open(os.path.join(G6, ROT, "0.log.20251231-230000.gz"), "wb") as fh:
    fh.write(b"2025-12-31T23:00:00.000000000+00:00 stderr F slow fdatasync\n" * 5)
write(G6, f"{ROT}/notes.txt", "slow fdatasync\n" * 9)
os.symlink(OUTSIDE, os.path.join(G6, ROT, "1.log.20260101-010000"))
d6 = cp.parse(G6)
f6 = cp.findings(G6)
check("invalid JSON is one WARN that names the file; odd documents never raise; a member without a name has not started",
      ("warn", "1 control plane file could not be read") in titles(f6) and d6["_unreadable"] == [{"file": "etcd_info/endpoint_status.json", "reason": "not valid JSON", "error": "not valid JSON"}]
      and ("warn", "An etcd member has not started") in titles(f6) and not any(w in json.dumps([d6, f6]) for w in RAW), titles(f6))
counts = cp.log_counts(G6)
check("the logs: a link out of the gather is not read, a .gz log is, a guard pod's directory is not a member",
      sorted(counts) == ["etcd-m0", "etcd-m1", "etcd-m2"] and counts["etcd-m0"]["counts"]["slow"] == 0 and counts["etcd-m1"]["counts"]["lost"] == 3 and not counts["etcd-m1"]["cut"], counts)
check("the rotated files are read, plain and .gz; a file of another name and a link out of the gather are not",
      counts["etcd-m1"]["counts"]["fsync"] == 1 + 5 and counts["etcd-m1"]["counts"]["clock"] == 2 and counts["etcd-m1"]["counts"]["slow"] == 0
      and [k for k, _p in lv.container_logs(os.path.join(G6, os.path.dirname(ROT)))] == ["current", "previous", "rotated 20251231-230000", "rotated 20260101-000000"], counts["etcd-m1"])
saved = cp.LOG_SCAN_MAX, cp.CHUNK
cp.LOG_SCAN_MAX, cp.CHUNK = 64, 32
write(G6, "namespaces/openshift-etcd/pods/etcd-m2/etcd/etcd/logs/current.log", "apply request took too long\n" * 40)
cut = cp.log_counts(G6)["etcd-m2"]
check("a log over the read limit is cut at a line end and the page says so", cut["cut"] and 0 < cut["counts"]["slow"] < 40 and summary(cp.parse(G6)[""]["etcd"])["Logs read"].startswith("first 64 B of ") and "etcd-m2" in summary(cp.parse(G6)[""]["etcd"])["Logs read"], cut)
cp.LOG_SCAN_MAX, cp.CHUNK = saved

# ---------------------------------------------------------------- 6. the registry, the routes
from flask import Flask  # noqa: E402
import log_viewer  # noqa: E402

reg = log_viewer.PARSERS["mustgather"]["system"]["sub_tabs"]
check("the registry: Control Plane is the last tab of Cluster, with its parser and the two-line template",
      list(reg) == ["events", "alerts", "controlplane"] and reg["controlplane"] == {"module": "parsers.mustgather.controlplane", "icon": "fas fa-gauge-high", "label": "Control Plane"}
      and open(os.path.join(BACKEND, "templates", "tabs", "mustgather_controlplane.html"), encoding="utf-8").read().endswith('{% import "tabs/_kinds.html" as kinds %}\n{{ kinds.page(data, findings) }}\n'))
check("a deep link by the sub-tab's own id resolves to Cluster", log_viewer._resolve_tab("mustgather", "controlplane", None) == ("system", "controlplane"))
app = Flask(__name__, template_folder=os.path.join(BACKEND, "templates"))
app.register_blueprint(log_viewer.log_viewer)
client = app.test_client()
tabs = client.post("/get_tabs", json={"report_type": "mustgather", "directory": GATHER}).get_json()["tabs"]
check("/get_tabs lists it under Cluster after Firing Alerts", [s["label"] for s in next(t["sub_tabs"] for t in tabs if t["tab_name"] == "system")] == ["Events", "Firing Alerts", "Control Plane"])


def load(directory):
    return client.post("/load_tab", json={"report_type": "mustgather", "tab": "system", "sub_tab": "controlplane", "directory": directory}).get_json().get("html", "")


html = load(GATHER)
check("/load_tab: the shared page - the Findings strip, the filter bar, the shared table and detail page, the components as data",
      'class="ui-findings"' in html and 'id="kindSearchInput"' in html and 'class="ui-table"' in html and 'id="kindDetail"' in html and '"kube-scheduler"' in html and "36 slow etcd requests logged" in html, html[:300])
check("/load_tab over the empty gather: the Findings strip alone", "No control plane data in this must-gather" in load(EMPTY) and 'id="kindListPanel" class="grid grid-cols-1 gap-4" hidden' in load(EMPTY))
check("/load_tab over the made-up gathers never shows a raw error", not any(w in load(g) for g in (G1, G4, G5, G6) for w in RAW))

shutil.rmtree(WORK, ignore_errors=True)
print(f"\n{'ALL PASSED' if not FAILED else f'FAILED ({FAILED} failed)'}")
sys.exit(1 if FAILED else 0)
