#!/usr/bin/env python3
"""
Workloads > SCC of a must-gather (backend/parsers/mustgather/securitycontextconstraints.py):
every SCC of the gather with its settings, on the shared kinds page - a list, not a judgement.

 1. The synthetic gather: the SCCs OpenShift ships and two made-up custom ones, read from both shapes (one file per
    object; the quiet gather's list file); a row per SCC with its settings; the badge says where it comes from.
 2. Nothing is judged: no state is bad, warn or ok, no object has a finding, the strip has no good / warn / bad line,
    the page has no problems filter. Its filters: Origin and Privileged.
 3. The settings, each from the field planted for it: priority, the run-as-user strategy with its UID or range, the
    SELinux strategy and label, FSGroup and supplemental group ranges, volumes, the three capability lists, host
    access, the read-only root filesystem, seccomp, sysctls, flex volumes, the user namespace, users and groups;
    what an object does not say is "not set", never a guess.
 4. The pods admitted under an SCC: counted from the pods' annotation openshift.io/scc (sec_workloads.inventory -
    the Security pages' read of the pods), each linked to Workloads > Pod; a gather without pods says "not in this
    must-gather"; a pod under an SCC the gather does not hold is a Findings line.
 5. One reader: Security > SCC & Admission judges the same objects (A6, A7) through read_all(), with the one list
    of shipped SCCs; its results are what they were, and an SCC it names links to the SCC's row here. Workload
    Security links a workload's SCC when the gather holds it.
 6. The files: no SCC at all (one INFO that names the places looked for, never a GOOD), a malformed file (one WARN),
    a link out of the gather (refused), an odd object.
 7. The registry, the Workloads group page, /get_tabs and /load_tab.

Hermetic: a temp directory of its own, the Flask test client, no network, nothing outside the venv.
Run with the backend venv's Python: backend/venv/bin/python tests/mustgather_scc.test.py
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
from parsers.mustgather import _kinds, sec_admission, sec_workloads, securitycontextconstraints as scc, workloads  # noqa: E402

FAILED = 0
RAW = ("NoneType", "object is not", "Traceback", "object has no attribute", "line 1, column", "KeyError", "TypeError")
DEFAULTS = ["anyuid", "hostaccess", "hostmount-anyuid", "hostnetwork", "hostnetwork-v2", "nested-container", "node-exporter", "nonroot", "nonroot-v2", "privileged", "restricted", "restricted-v2", "restricted-v3"]


def check(name, ok, info=""):
    global FAILED
    print(f"{'PASS' if ok else 'FAIL'}: {name}" + (f" | {str(info)[:900]}" if not ok and info else ""))
    if not ok:
        FAILED += 1


def titles(items):
    return [(f["severity"], f["title"]) for f in items]


def summary(obj):
    return {k: v for k, v in obj["_detail"]["summary"]}


def write(base, rel, obj):
    path = os.path.join(base, rel)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as fh:
        fh.write(obj if isinstance(obj, str) else yaml.safe_dump(obj))


WORK = tempfile.mkdtemp(prefix="mg-scc-")
gen = subprocess.run([sys.executable, os.path.join(HERE, "fixtures", "diagnostics-mock", "generate.py"), "--out", WORK, "--no-archives"], capture_output=True, text=True)
check("the synthetic gathers generate", gen.returncode == 0, gen.stderr[-300:])
GATHER = os.path.join(WORK, "must-gather.local.1234567890")
QUIET = os.path.join(WORK, "must-gather.local.9876543210")
inner = next(os.path.join(GATHER, e) for e in sorted(os.listdir(GATHER)) if os.path.isdir(os.path.join(GATHER, e)))
quiet_inner = next(os.path.join(QUIET, e) for e in sorted(os.listdir(QUIET)) if os.path.isdir(os.path.join(QUIET, e)))
DIR = "cluster-scoped-resources/security.openshift.io/securitycontextconstraints"

# ---------------------------------------------------------------- 1. the synthetic gather
check("the fixture holds both shapes: one file per SCC in the gather, one list file in the quiet one",
      os.path.isfile(os.path.join(inner, DIR, "restricted-v2.yaml")) and not os.path.exists(os.path.join(inner, DIR + ".yaml"))
      and os.path.isfile(os.path.join(quiet_inner, DIR + ".yaml")) and not os.path.exists(os.path.join(quiet_inner, DIR)))
data = scc.parse(GATHER)
objs = data[""]
check("the SCCs a new OpenShift cluster has are all in the fixture and all count as shipped; the two custom ones are made up",
      sorted(objs) == sorted(DEFAULTS + ["example-app-scc", "example-legacy-scc"]) and set(DEFAULTS) <= scc.SHIPPED and not {"example-app-scc", "example-legacy-scc"} & scc.SHIPPED, sorted(objs))
check("the page: cluster-scoped, on the workloads group, its columns the settings that fit a row; the badge column is the origin",
      data["_page"]["tab"] == "workloads" and data["_page"]["sub_tab"] == "securitycontextconstraints" and data["_page"]["kind"] == "SecurityContextConstraints" and data["_page"]["namespaced"] is False
      and [c["label"] for c in data["_page"]["columns"]] == ["Priority", "Privileged", "Host access", "Run as user", "SELinux", "Volumes", "Pods"] and data["_page"]["state"] == "Origin", data["_page"])
check("a row per SCC: restricted-v2 and privileged as the cluster ships them, the custom ones by what is planted",
      objs["restricted-v2"]["_row"] == {"priority": "-", "privileged": "No", "host": "none", "runas": "MustRunAsRange", "selinux": "MustRunAs", "volumes": "8 types", "pods": "31"}
      and objs["restricted-v2"]["_titles"]["volumes"] == "configMap, csi, downwardAPI, emptyDir, ephemeral, persistentVolumeClaim, projected, secret"
      and objs["privileged"]["_row"] == {"priority": "-", "privileged": "Yes", "host": "network, PID, IPC, ports, paths", "runas": "RunAsAny", "selinux": "RunAsAny", "volumes": "every type", "pods": "1"}
      and objs["example-app-scc"]["_row"]["runas"] == "MustRunAs 1001" and objs["example-app-scc"]["_row"]["priority"] == "5" and objs["example-app-scc"]["_row"]["pods"] == "2"
      and objs["anyuid"]["_row"]["priority"] == "10" and objs["hostnetwork"]["_row"]["host"] == "network, ports" and objs["hostaccess"]["_row"]["pods"] == "3",
      {n: objs[n]["_row"] for n in ("restricted-v2", "privileged", "example-app-scc")})
check("numbers sort as numbers: the priority (none sorts below every priority) and the pods", objs["anyuid"]["_sort"] == {"priority": 10, "pods": 0, "volumes": 8} and objs["privileged"]["_sort"]["volumes"] > 100 and objs["restricted"]["_sort"]["priority"] == -1 and objs["restricted-v2"]["_sort"]["pods"] == 31)
check("the object shown is the SCC as the gather holds it: no spec or status the reader made up, the description kept",
      all("spec" not in o and "status" not in o for o in objs.values()) and objs["example-app-scc"]["metadata"]["annotations"]["kubernetes.io/description"].startswith("A made-up SCC of the fixture")
      and objs["example-app-scc"]["fsGroup"] == {"type": "MustRunAs", "ranges": [{"min": 2000, "max": 2999}]})

# ---------------------------------------------------------------- 2. nothing is judged
states = {n: (o["_state"]["kind"], o["_state"]["text"]) for n, o in objs.items()}
check("the badge says where an SCC comes from, and only that: Platform (muted) or Custom (info) - never ok, warn or bad",
      all(states[n] == ("muted", "Platform") for n in DEFAULTS) and states["example-app-scc"] == states["example-legacy-scc"] == ("info", "Custom"), states)
check("no object has a finding, not even the permissive custom one or anyuid opened to every user", all(o["_detail"]["findings"] == [] for o in objs.values()))
fs = scc.findings(GATHER)
check("the Findings strip counts and never judges: the SCCs by origin (the custom ones named), the pods that name their SCC - no good, warn or bad line",
      titles(fs) == [("info", "37 of 37 pods name the SCC they were admitted under"), ("info", "15 SecurityContextConstraints: 13 shipped by OpenShift, 2 custom")]
      and "example-app-scc, example-legacy-scc" in fs[1]["detail"], fs)
check("the page has no problems filter; its own filters are the origin and whether privileged containers are allowed",
      data["_page"]["only"] == "" and [(f["key"], [o["value"] for o in f["options"]]) for f in data["_page"]["filters"]] == [("origin", ["Platform", "Custom"]), ("privileged", ["Yes", "No"])]
      and objs["example-legacy-scc"]["_facets"] == {"origin": ["Custom"], "privileged": ["Yes"]} and objs["restricted-v2"]["_facets"] == {"origin": ["Platform"], "privileged": ["No"]})
text = json.dumps(data)
check("no word of a verdict on the page's data: no severity, no check id, no Violation / Pass", not any(w in text for w in ('"Violation"', '"Pass"', "Critical", '"severity"', "ui-row-bad", "ui-row-warn")))

# ---------------------------------------------------------------- 3. the settings
s = summary(objs["example-app-scc"])
check("example-app-scc: every setting planted for it is on its Summary",
      s["Origin"] == {"badge": "info", "text": "Custom"} and s["Priority"] == "5" and s["Privileged containers"] == "No" and s["Privilege escalation"] == "No" and s["Run as user"] == "MustRunAs 1001"
      and s["SELinux context"] == "MustRunAs" and s["FSGroup"] == "MustRunAs 2000-2999" and s["Supplemental groups"] == "MustRunAs 3000-3099, 5000-5000"
      and s["Volumes"] == "configMap, emptyDir, flexVolume, persistentVolumeClaim, projected, secret" and s["Flex volume drivers"] == "example.test/archive"
      and s["Allowed capabilities"] == "NET_BIND_SERVICE" and s["Default added capabilities"] == "CHOWN" and s["Required dropped capabilities"] == "every capability (ALL)"
      and [s[k] for k in ("Host network", "Host PID", "Host IPC", "Host ports", "Host paths (hostPath volumes)")] == ["No"] * 5 and s["Read-only root filesystem"] == "required"
      and s["Seccomp profiles"] == "runtime/default" and s["Forbidden sysctls"] == "kernel.*" and s["Users"] == "system:serviceaccount:demo-app:demo-cache" and s["Groups"] == "example-app-operators"
      and s["Pods admitted"] == "2 pods of this must-gather" and "not in the object" in s["Granted through RBAC"], s)
p = summary(objs["privileged"])
check("privileged: every capability, volume, sysctl and seccomp profile; the host; several users and groups as a list",
      p["Allowed capabilities"] == "every capability (*)" and p["Required dropped capabilities"] == "none" and p["Volumes"] == "every volume type (*)" and p["Allowed unsafe sysctls"] == "*" and p["Seccomp profiles"] == "*"
      and [p[k] for k in ("Host network", "Host PID", "Host IPC", "Host ports", "Host paths (hostPath volumes)")] == ["Yes"] * 5 and p["SELinux context"] == "RunAsAny" and summary(objs["restricted-v2"])["Run as user"] == "MustRunAsRange (a UID of the range the namespace is annotated with)" and p["Priority"] == "none (counts as 0)"
      and p["Users"] == {"list": ["system:admin", "system:serviceaccount:openshift-infra:build-controller"]} and p["Groups"] == {"list": ["system:cluster-admins", "system:nodes", "system:masters"]}, p)
n = summary(objs["nested-container"])
check("a UID range, an SELinux label and the user namespace level are shown as written", n["Run as user"] == "MustRunAs 0-65534" and n["SELinux context"] == "MustRunAs container_engine_t" and n["User namespace"] == "RequirePodLevel"
      and summary(objs["restricted-v3"])["User namespace"] == "RequirePodLevel" and summary(objs["restricted"])["User namespace"] == "" and summary(objs["restricted"])["Required dropped capabilities"] == "KILL, MKNOD, SETUID, SETGID")
check("the helpers: a strategy with its range, a label of four parts, what of the host is allowed",
      scc.run_as({"runAsUser": {"type": "MustRunAsRange", "uidRangeMin": 1000, "uidRangeMax": 2000}}) == "MustRunAsRange 1000-2000" and scc.run_as({"runAsUser": {"type": "MustRunAs", "uid": 0}}) == "MustRunAs 0"
      and scc.run_as({}) == "" and scc.run_as({"runAsUser": "odd"}) == ""
      and scc.selinux({"seLinuxContext": {"type": "MustRunAs", "seLinuxOptions": {"user": "system_u", "role": "system_r", "type": "spc_t", "level": "s0:c1,c2"}}}) == ("MustRunAs", "system_u:system_r:spc_t:s0:c1,c2")
      and scc.host_access({"allowHostPID": True, "allowHostIPC": "true", "allowHostPorts": None}) == ["PID"] and scc.capabilities(None) == "none" and scc.capabilities(["ALL"], every="ALL") == "every capability (ALL)")

# ---------------------------------------------------------------- 4. the pods
t = objs["hostaccess"]["_detail"]["tables"][0]
check("the pods admitted under an SCC are listed in its detail, each a link to its detail on Workloads > Pod",
      t["title"] == "Pods admitted" and t["total"] == 3 and [r[0] for r in t["rows"]] == ["sec-demo"] * 3
      and t["rows"][0][1] == {"link": {"text": "node-agent-ccccc", "tab": "workloads", "sub_tab": "pod", "query": "detail=sec-demo/node-agent-ccccc", "title": "Open the Pod"}}, t)
app_pods = [r[1]["link"]["text"] for r in objs["example-app-scc"]["_detail"]["tables"][0]["rows"]]
check("the custom SCC's pods are the two annotated with it; an SCC no pod names says so", app_pods == ["demo-cache-6c8d7f9b4-pqrst", "demo-migrate-1a2b3c4d5-crash"]
      and objs["nonroot"]["_detail"]["tables"][0]["rows"] == [] and "No pod of this must-gather was admitted under this SCC" in objs["nonroot"]["_detail"]["tables"][0]["empty"])
check("the counts are the Security pages' read of the pods: every pod once, by its annotation", sum(int(o["_row"]["pods"]) for o in objs.values()) == sec_workloads.inventory(GATHER)["pods"] == 37
      and ("sec-demo", "legacy-admin-5c9d7f6b4-bbbbb", "privileged") in sec_workloads.inventory(GATHER)["pod_scc"])
check("an SCC with pods links to the workloads admitted under it; every SCC to the checks that judge the SCCs",
      [a["label"] for a in objs["privileged"]["_detail"]["actions"]] == ["Open SCC checks", "Open workload security"] and objs["privileged"]["_detail"]["actions"][0]["sub_tab"] == "sec_admission"
      and [a["label"] for a in objs["nonroot"]["_detail"]["actions"]] == ["Open SCC checks"])


def small(obj_name="example-one", **settings):
    return {"apiVersion": "security.openshift.io/v1", "kind": "SecurityContextConstraints", "metadata": {"name": obj_name}, **settings}


def pod(ns, name, admitted=None):
    return {"apiVersion": "v1", "kind": "Pod", "metadata": {"name": name, "namespace": ns, **({"annotations": {"openshift.io/scc": admitted}} if admitted else {})}, "spec": {"containers": [{"name": "c", "image": "quay.io/example-org/app:1"}]}}


G2 = os.path.join(WORK, "no-pods")
write(G2, f"{DIR}.yaml", {"apiVersion": "security.openshift.io/v1", "kind": "SecurityContextConstraintsList", "items": [small("restricted-v2"), small("example-one", allowPrivilegedContainer=True)]})
d2 = scc.parse(G2)[""]
f2 = scc.findings(G2)
check("a gather without pods: the Pods cell is a dash with the reason on hover, the detail and the Findings say \"not in this must-gather\" with the places looked for - a count of 0 is never made up",
      d2["example-one"]["_row"]["pods"] == "-" and "no pod is in this must-gather" in d2["example-one"]["_titles"]["pods"] and summary(d2["example-one"])["Pods admitted"] == "not in this must-gather: it holds no pod"
      and d2["example-one"]["_detail"]["tables"][0]["empty"] == "Not in this must-gather: it holds no pod." and d2["example-one"]["_sort"]["pods"] == -1
      and ("info", "No pods in this must-gather") in titles(f2) and "namespaces/*/pods/*/*.yaml" in next(f for f in f2 if f["title"] == "No pods in this must-gather")["detail"], f2)
check("settings an object does not carry are \"not set\", never No", summary(d2["restricted-v2"])["Privileged containers"] == "not set" and summary(d2["restricted-v2"])["Host network"] == "not set"
      and summary(d2["restricted-v2"])["Run as user"] == "not set" and summary(d2["restricted-v2"])["Read-only root filesystem"] == "not set" and d2["restricted-v2"]["_row"]["runas"] == "-"
      and summary(d2["example-one"])["Privileged containers"] == "Yes")
G3 = os.path.join(WORK, "other-scc")
write(G3, f"{DIR}/restricted-v2.yaml", small("restricted-v2"))
write(G3, "namespaces/apps/pods/a/a.yaml", pod("apps", "a", "restricted-v2"))
write(G3, "namespaces/apps/pods/b/b.yaml", pod("apps", "b", "example-gone-scc"))
write(G3, "namespaces/apps/pods/c/c.yaml", pod("apps", "c", "example-gone-scc"))
write(G3, "namespaces/apps/pods/d/d.yaml", pod("apps", "d"))
f3 = scc.findings(G3)
check("pods under an SCC the gather does not hold are a Findings line that names it; a pod without the annotation is counted as such",
      ("info", "2 pods admitted under an SCC that is not in this must-gather") in titles(f3) and "example-gone-scc (2)" in next(f for f in f3 if "not in this must-gather" in f["title"])["detail"]
      and ("info", "3 of 4 pods name the SCC they were admitted under") in titles(f3) and scc.parse(G3)[""]["restricted-v2"]["_row"]["pods"] == "1", f3)

# ---------------------------------------------------------------- 5. one reader, shared with Security
sccs, looked, unread = scc.read_all(GATHER)
check("read_all() is the Security checks' reader: the same objects, the places looked for, and the list of shipped SCCs is one",
      sorted(sccs) == sorted(objs) and looked == [f"{DIR}/*.yaml", f"{DIR}.yaml"] and unread == [] and sec_admission.SHIPPED_SCC is scc.SHIPPED and "_detail" not in sccs["anyuid"])
src = open(os.path.join(BACKEND, "parsers", "mustgather", "sec_admission.py"), encoding="utf-8").read()
check("sec_admission reads the SCCs through this module only: no second read of the directory", "scc_page.read_all(directory)" in src and "sc.cluster(directory, 'securitycontextconstraints'" not in src)
res = {r["id"]: r for r in sec_admission.evaluate(GATHER)}
check("Security > SCC & Admission is what it was: A6 finds the custom permissive SCC only (not the narrow custom one, not a shipped one), A7 anyuid opened to every user",
      res["A6"]["verdict"] == res["A7"]["verdict"] == "violation" and [i["name"] for i in res["A6"]["items"]] == ["example-legacy-scc"] and [i["name"] for i in res["A7"]["items"]] == ["anyuid"]
      and res["A6"]["severity"] == "Medium" and res["A7"]["severity"] == "Critical", (res["A6"], res["A7"]))
link = {"link": {"text": "example-legacy-scc", "tab": "workloads", "sub_tab": "securitycontextconstraints", "query": "detail=example-legacy-scc", "title": "Workloads > SCC, this SCC: every setting and the pods admitted under it"}}
page = sec_admission.parse(GATHER)[""]
check("an SCC a check found is a link to its row on this page (the SCC opened), and the check's detail has a button to the list",
      res["A6"]["items"][0]["link"] == link and res["A7"]["items"][0]["link"]["link"]["query"] == "detail=anyuid" and page["A6"]["_detail"]["tables"][0]["rows"][0][2] == link
      and page["A6"]["_detail"]["actions"][0] == {"label": "Open SecurityContextConstraints", "tab": "workloads", "sub_tab": "securitycontextconstraints", "query": "", "title": "Workloads > SCC: every SCC of the must-gather with its settings"}
      and page["A7"]["_detail"]["actions"][0]["label"] == "Open SecurityContextConstraints" and all(a["label"] != "Open SecurityContextConstraints" for a in page["F3"]["_detail"]["actions"]))
quiet = {r["id"]: r for r in sec_admission.evaluate(QUIET)}
check("the quiet gather (a list file): A6 and A7 pass with the narrow custom SCC in it; the page lists 14 SCCs, one custom",
      quiet["A6"]["verdict"] == quiet["A7"]["verdict"] == "pass" and "14 SCCs read" in quiet["A6"]["note"] and len(scc.parse(QUIET)[""]) == 14
      and ("info", "14 SecurityContextConstraints: 13 shipped by OpenShift, 1 custom") in titles(scc.findings(QUIET)), titles(scc.findings(QUIET)))
ws = sec_workloads.parse(GATHER)
check("Workload Security: a workload's SCC is a link to the SCC when the gather holds it (the list's cell stays text)",
      summary(ws["sec-demo"]["legacy-admin"])["SCC"]["link"]["query"] == "detail=privileged" and summary(ws["sec-demo"]["legacy-admin"])["SCC"]["link"]["sub_tab"] == "securitycontextconstraints"
      and ws["sec-demo"]["legacy-admin"]["_row"]["scc"] == "privileged" and summary(ws["demo-app"]["demo-cache"])["SCC"]["link"]["text"] == "example-app-scc")
ws3 = sec_workloads.parse(G3)
check("... and text when it does not, or when no pod says", summary(ws3["apps"]["b"])["SCC"] == "example-gone-scc" and summary(ws3["apps"]["d"])["SCC"] == "none recorded" and summary(ws3["apps"]["a"])["SCC"]["link"]["text"] == "restricted-v2")

# ---------------------------------------------------------------- 6. the files
EMPTY = os.path.join(WORK, "empty")
write(EMPTY, "namespaces/apps/pods/a/a.yaml", pod("apps", "a", "restricted-v2"))
fe = scc.findings(EMPTY)
check("a gather without any SCC: no row, one INFO that names both places looked for - never a GOOD, never a failure",
      [n for _ns, n, _o in _kinds.objects(scc.parse(EMPTY))] == [] and len(fe) == 1 and fe[0]["severity"] == "info" and fe[0]["title"] == "No SecurityContextConstraints in this must-gather"
      and f"{DIR}/*.yaml" in fe[0]["detail"] and f"{DIR}.yaml" in fe[0]["detail"], fe)
check("a directory that is no must-gather parses as empty", [n for _ns, n, _o in _kinds.objects(scc.parse(os.path.join(WORK, "no-such-gather")))] == [])
G4 = os.path.join(WORK, "broken")
write(G4, f"{DIR}/good.yaml", small("example-good", priority="high", volumes="all", users=[None, 7, "u1"], groups="g", runAsUser=["x"], fsGroup={"type": "MustRunAs", "ranges": ["odd", {"min": 1, "max": 2}]},
                                    allowedFlexVolumes=["odd", {"driver": "example.test/d"}], allowedCapabilities="*"))
write(G4, f"{DIR}/broken.yaml", "kind: SecurityContextConstraints\nmetadata: {name: [unclosed\n")
write(G4, f"{DIR}/nameless.yaml", {"kind": "SecurityContextConstraints", "metadata": {}})
write(G4, f"{DIR}/null.yaml", "")
OUTSIDE = os.path.join(WORK, "outside.yaml")
write(WORK, "outside.yaml", small("example-outside", allowPrivilegedContainer=True))
os.symlink(OUTSIDE, os.path.join(G4, DIR, "linked.yaml"))
d4 = scc.parse(G4)
f4 = scc.findings(G4)
check("a malformed file and a link out of the gather are one WARN that names the files, never rows; the readable SCC is listed; a nameless object and an empty file are skipped",
      list(d4[""]) == ["example-good"] and len(d4["_unreadable"]) == 2 and ("warn", "2 SecurityContextConstraints files could not be read") in titles(f4)
      and any("not followed" in r["reason"] for r in d4["_unreadable"]) and not any(w in json.dumps([d4["_unreadable"], f4]) for w in RAW), (titles(f4), d4.get("_unreadable")))
g = summary(d4[""]["example-good"])
check("odd values are shown as far as they can be read and never raise: a priority that is no number, lists that are text, a strategy that is a list",
      d4[""]["example-good"]["_row"]["priority"] == "high" and d4[""]["example-good"]["_sort"]["priority"] == -1 and g["Volumes"] == "none" and d4[""]["example-good"]["_row"]["volumes"] == "none" and g["Users"] == {"list": ["7", "u1"]} and g["Groups"] == "none named"
      and g["Run as user"] == "not set" and g["FSGroup"] == "MustRunAs 1-2" and g["Flex volume drivers"] == "example.test/d" and g["Allowed capabilities"] == "none", g)

# ---------------------------------------------------------------- 7. the registry, the group page, the routes
from flask import Flask  # noqa: E402
import log_viewer  # noqa: E402

reg = log_viewer.PARSERS["mustgather"]["workloads"]["sub_tabs"]
check("the registry: SCC is the last tab of Workloads - the label is the abbreviation (the kind's name is too long for the sidebar), the kind's full name is its title; the id is the kind's plural; its own parser and the two-line template",
      list(reg)[-1] == "securitycontextconstraints" and reg["securitycontextconstraints"] == {"module": "parsers.mustgather.securitycontextconstraints", "icon": "fas fa-user-lock", "label": "SCC", "title": "SecurityContextConstraints"}
      and open(os.path.join(BACKEND, "templates", "tabs", "mustgather_securitycontextconstraints.html"), encoding="utf-8").read().endswith('{% import "tabs/_kinds.html" as kinds %}\n{{ kinds.page(data, findings) }}\n'))
check("a deep link by the sub-tab's own id resolves to Workloads", log_viewer._resolve_tab("mustgather", "securitycontextconstraints", None) == ("workloads", "securitycontextconstraints"))
group = workloads.parse(GATHER)["findings"]
mine = [f for f in group if f["title"].startswith("securitycontextconstraints: ")]
check("the Workloads group page carries the page's lines as INFO, named by the tab - nothing of it is a warning there", workloads.SUBS[-1] == "securitycontextconstraints" and len(mine) == 2 and all(f["severity"] == "info" for f in mine), titles(mine))
app = Flask(__name__, template_folder=os.path.join(BACKEND, "templates"))
app.register_blueprint(log_viewer.log_viewer)
client = app.test_client()
tabs = client.post("/get_tabs", json={"report_type": "mustgather", "directory": GATHER}).get_json()["tabs"]
subs = next(t.get("sub_tabs") or [] for t in tabs if t["tab_name"] == "workloads")
labels = [s["label"] for s in subs]
check("/get_tabs lists it under Workloads as SCC, with the kind's full name as the title and the id unchanged; no other tab of the group has a title",
      labels[-1] == "SCC" and subs[-1]["tab_name"] == "securitycontextconstraints" and subs[-1]["title"] == "SecurityContextConstraints" and all("title" not in s for s in subs[:-1]), subs[-3:])


def load(directory, tab="workloads", sub="securitycontextconstraints"):
    return client.post("/load_tab", json={"report_type": "mustgather", "tab": tab, "sub_tab": sub, "directory": directory}).get_json().get("html", "")


html = load(GATHER)
check("/load_tab: the page on the shared pieces - the Findings strip, the filter bar with the search field and the two selects, the shared table, pager and detail page; no Namespace column, no problems checkbox",
      'class="ui-findings"' in html and 'aria-label="Search SecurityContextConstraints"' in html and 'data-kind-facet="origin"' in html and 'data-kind-facet="privileged"' in html and '<table class="ui-table">' in html
      and 'class="ui-pager"' in html and 'id="kindDetail"' in html and "K.page(view, {" in html and '"name": "example-legacy-scc"' in html and 'id="kindNamespaceFilter"' not in html
      and 'id="kind-only-problematic"' not in html and '<div id="kindListPanel" class="grid grid-cols-1 gap-4">' in html, html[:300])
check("... and a page that judges keeps its problems checkbox", 'id="kind-only-problematic"' in load(GATHER, "storage", "storageclass") and 'id="kind-only-problematic"' in load(GATHER, "security", "sec_admission"))
html = load(EMPTY)
check("/load_tab over a gather without any SCC: the Findings strip alone (the list hidden), saying where it looked", '<div id="kindListPanel" class="grid grid-cols-1 gap-4" hidden>' in html and "No SecurityContextConstraints in this must-gather" in html and DIR in html)
html = load(G4)
check("/load_tab with files that could not be read: the list is shown, the files are the Findings' (not rows)", '<div id="kindListPanel" class="grid grid-cols-1 gap-4">' in html and "could not be read" in html and "example-outside" not in html)

shutil.rmtree(WORK, ignore_errors=True)
print(f"\n{FAILED} check(s) failed" if FAILED else "\nAll checks passed")
sys.exit(1 if FAILED else 0)
