#!/usr/bin/env python3
"""
The security checks of a must-gather (backend/parsers/mustgather/_seccheck.py and sec_*.py): the StackRox / ACS
policies a must-gather answers and the cluster checks beside them, on the Security pages.

 1. The catalogue: 122 checks (the checklist's 85 and 37 beyond it, section 5b), each on one page; the 89 default StackRox policies accounted for (34 answered, 55
    named with what a must-gather lacks).
 2. The workload rules, one made-up Deployment per case, against the verdict StackRox gives the same manifest
    (the 18 policies on by default), and jacarium's own checks beside them.
 3. Workloads, not pods: a DaemonSet with many pods is one row; a pod is followed to its Deployment / CronJob; a
    workload without pods is judged by its template.
 4. Never a value: a marker in an environment variable, in a ConfigMap and in the install config appears nowhere -
    not in a result, a page, the AI context, the Findings.
 5. The cluster checks, each on a gather that violates it and on one that does not.
 6. What is not in the gather is never a pass: the row says "Not in this must-gather", the Findings say what is
    missing and where the parser looked (findings.no_data), and there is no GOOD without data.
 7. The audit-log checks (L1-L6, I1-I4) and ACS's own (H1-H3, listed only when its namespace is in the gather).
 8. The pages: the registry, /get_tabs, /load_tab on the shared kinds page, the group page's sum, and on every
    page what a must-gather cannot show.
 9. The synthetic gather (tests/fixtures/diagnostics-mock) and its quiet variant.

Hermetic: a temp directory of its own, the Flask test client, no network, nothing outside the venv.
Run with the backend venv's Python: backend/venv/bin/python tests/mustgather_security_checks.test.py
"""
import gzip
import json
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
from parsers.mustgather import (_certs, _kinds, _seccheck as sc, audit, sec_admission, sec_apiserver, sec_auth, sec_checks, sec_images, sec_network,  # noqa: E402
                                sec_nodes, sec_rbac, sec_secrets, sec_workloads, security, tls_secrets)

FAILED = 0
RAW = ("NoneType", "' object is not", "Traceback", "object has no attribute", "line 1, column", "KeyError", "TypeError")
MARKER = "MARKER-value-that-must-never-be-shown"
WORK = tempfile.mkdtemp(prefix="mustgather-security-")
PAGES = {"sec_checks": sec_checks, "sec_workloads": sec_workloads, "sec_network": sec_network, "sec_auth": sec_auth, "sec_apiserver": sec_apiserver, "sec_images": sec_images,
         "sec_admission": sec_admission, "sec_secrets": sec_secrets, "sec_rbac": sec_rbac, "sec_nodes": sec_nodes}


def check(name, ok, info=""):
    global FAILED
    print(f"{'PASS' if ok else 'FAIL'}: {name}" + (f" | {str(info)[:900]}" if not ok and info else ""))
    if not ok:
        FAILED += 1


def write(base, rel, obj):
    path = os.path.join(base, rel)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        f.write(obj if isinstance(obj, str) else yaml.safe_dump(obj))
    return path


def gather(name):
    d = os.path.join(WORK, name)
    write(d, "timestamp", "2026-10-12 14:40:12.123456789 +0000 UTC m=+0.05\n2026-10-12 14:42:53.987654321 +0000 UTC m=+161.9\n")
    return d


def items(kind, objs):
    return {"apiVersion": "v1", "kind": kind + "List", "items": objs}


def by_id(results):
    return {r["id"]: r for r in results}


def titles(fs):
    return [(f["severity"], f["title"]) for f in fs]


# ---------------------------------------------------------------- 1. the catalogue
ids = list(sc.CHECKS)
check("the catalogue holds 122 checks: the checklist's 85 (W1-W28, L1-L6, X1-X4 and the cluster checks A-I) and 37 beyond it (X5-X11, RBAC, node configuration, more cluster checks)", len(ids) == 122 and len(set(ids)) == 122
      and [c for c in ids if c[0] == "W"] == [f"W{i}" for i in (list(range(1, 26)) + [26, 27, 28])] and sorted(c for c in ids if c[0] == "L") == [f"L{i}" for i in range(1, 7)]
      and sorted(c for c in ids if c[0] == "X") == sorted(f"X{i}" for i in range(1, 12)) and [c for c in ids if c[0] == "R"] == [f"R{i}" for i in range(1, 7)] and [c for c in ids if c[0] == "N"] == [f"N{i}" for i in range(1, 9)]
      and sum(1 for c in sc.CHECKS.values() if c["ref"]) == 37, ids)
per_area = {}
for c in sc.CHECKS.values():
    per_area[c["area"]] = per_area.get(c["area"], 0) + 1
check("every check has a severity, what it looks at, the secure setting and a page; a StackRox policy is labelled by its name, the rest as jacarium's own",
      all(c["severity"] in sc.SEVERITIES and c["look"] and c["secure"] and c["area"] in sc.AREAS for c in sc.CHECKS.values())
      and sc.label_of("W5") == "StackRox policy: Docker CIS 5.9 and 5.20: Ensure that the host's network namespace is not shared" and sc.label_of("X2") == "Jacarium" and sc.label_of("A2") == "Jacarium"
      and per_area == {"sec_workloads": 36, "cluster": 12, "sec_network": 9, "sec_admission": 9, "sec_auth": 9, "sec_secrets": 5, "sec_apiserver": 8, "sec_images": 7, "audit": 10, "acs": 3, "sec_rbac": 6, "sec_nodes": 8}, per_area)
check("the checks StackRox ships disabled are marked: shown as INFO, never as a warning", sorted(c for c, v in sc.CHECKS.items() if v["optional"]) == sorted(["W4", "W13", "W14", "W17", "W23", "W24", "W25", "W26", "W27", "W28"])
      and sc.state_of(sc.violation("W13", [sc.item("x")]))[0] == "info" and sc.state_of(sc.violation("W1", [sc.item("x")]))[0] == "warn" and sc.state_of(sc.violation("W9", [sc.item("x")]))[0] == "bad")
pol = sc.stackrox_policies()
check("all 89 default StackRox policies are accounted for: 34 answered by a check (28 manifest, 6 audit), 55 named with what a must-gather lacks (25 image scans, 30 runtime)",
      len(pol) == 89 and len({p["policy"] for p in pol}) == 89 and sum(1 for p in pol if p.get("check")) == 34 and sum(1 for p in pol if p.get("needs") == "image scan data") == 25
      and sum(1 for p in pol if p.get("needs") == "live process or network monitoring") == 30 and sum(1 for p in pol if p.get("check") and p["default"]) == 24, len(pol))

# ---------------------------------------------------------------- 2. the workload rules
BASE_C = {"name": "app", "image": "registry.example.test/demo/web:1.24.0", "securityContext": {"allowPrivilegeEscalation": False},
          "resources": {"requests": {"cpu": "10m", "memory": "16Mi"}, "limits": {"cpu": "100m", "memory": "64Mi"}}}


def dep(name, container=None, spec=None, drop=(), init=None, annotations=None):
    c = json.loads(json.dumps(BASE_C))
    for k, v in (container or {}).items():
        if isinstance(v, dict) and isinstance(c.get(k), dict):
            c[k].update(v)
        else:
            c[k] = v
    for k in drop:
        c.pop(k, None)
    pod_spec = {"automountServiceAccountToken": False, "containers": [c], **(spec or {})}
    if init:
        pod_spec["initContainers"] = [init]
    return {"apiVersion": "apps/v1", "kind": "Deployment", "metadata": {"name": name, "namespace": "cases", **({"annotations": annotations} if annotations else {})},
            "spec": {"replicas": 1, "selector": {"matchLabels": {"app": name}}, "template": {"metadata": {"labels": {"app": name}}, "spec": pod_spec}}}


def host(path):
    return {"volumes": [{"name": "h", "hostPath": {"path": path}}]}


W2, W19 = "W2", "W19"
# case -> (the Deployment, the default-on StackRox policies that fire (what StackRox 5.0.1 reports for such a manifest), jacarium's own that fire)
CASES = {
    "control": (dep("control"), [], []),
    "ape-absent": (dep("ape-absent", {"securityContext": {}}, drop=("securityContext",)), [W2], []),
    "ape-true": (dep("ape-true", {"securityContext": {"allowPrivilegeEscalation": True}}), [W2], []),
    "apparmor-unconfined": (dep("apparmor-unconfined", spec={"securityContext": {"appArmorProfile": {"type": "Unconfined"}}}), [], []),
    "cap-sys-admin": (dep("cap-sys-admin", {"securityContext": {"capabilities": {"add": ["SYS_ADMIN"]}}}), ["W3"], []),
    "cap-sys-admin-prefixed": (dep("cap-sys-admin-prefixed", {"securityContext": {"capabilities": {"add": ["CAP_SYS_ADMIN"]}}}), [], ["X1"]),
    "cap-net-admin": (dep("cap-net-admin", {"securityContext": {"capabilities": {"add": ["NET_ADMIN"]}}}), [], ["X1"]),
    "env-password": (dep("env-password", {"env": [{"name": "DB_PASSWORD", "value": MARKER}]}), ["W16"], []),
    "env-password-empty": (dep("env-password-empty", {"env": [{"name": "DB_PASSWORD", "value": ""}]}), ["W16"], []),
    "env-password-lower": (dep("env-password-lower", {"env": [{"name": "db_password", "value": MARKER}]}), ["W16"], []),
    "env-secretname": (dep("env-secretname", {"env": [{"name": "TLS_SECRET_NAME", "value": "tls"}]}), ["W16"], []),
    "env-password-secretref": (dep("env-password-secretref", {"env": [{"name": "DB_PASSWORD", "valueFrom": {"secretKeyRef": {"name": "s", "key": "k"}}}]}), [], ["W17"]),
    "env-token": (dep("env-token", {"env": [{"name": "API_TOKEN", "value": MARKER}]}), [], ["X3"]),
    "host-ipc": (dep("host-ipc", spec={"hostIPC": True}), ["W7"], []),
    "host-network": (dep("host-network", spec={"hostNetwork": True}), ["W5"], []),
    "host-pid": (dep("host-pid", spec={"hostPID": True}), ["W6"], []),
    "hostpath-containerd-sock": (dep("hostpath-containerd-sock", spec=host("/run/containerd/containerd.sock")), [], ["X9"]),
    "hostpath-crio-sock-spelled": (dep("hostpath-crio-sock-spelled", spec=host("/var/run//crio/../crio/crio.sock")), ["W10"], ["X9"]),      # W10 is StackRox's /var/.* - its W11 wants the exact path
    "hostpath-crio-dir": (dep("hostpath-crio-dir", spec=host("/var/run/crio/")), ["W10"], ["X9"]),
    "hostpath-run-containerd-dir": (dep("hostpath-run-containerd-dir", spec=host("/run/containerd")), [], ["X9"]),
    "hostpath-etc-slash": (dep("hostpath-etc-slash", spec=host("/etc/")), ["W10"], ["X2"]),
    "hostpath-root-home": (dep("hostpath-root-home", spec=host("/root/.ssh")), [], ["X10"]),
    "hostpath-kubelet": (dep("hostpath-kubelet", spec=host("/var/lib/kubelet/pods")), ["W10"], []),
    "cap-sys-resource": (dep("cap-sys-resource", {"securityContext": {"capabilities": {"add": ["sys_resource"]}}}), [], ["X1"]),
    "cap-net-bind": (dep("cap-net-bind", {"securityContext": {"capabilities": {"add": ["CAP_NET_BIND_SERVICE", "CHOWN"]}}}), [], []),
    "run-as-root": (dep("run-as-root", {"securityContext": {"runAsUser": 0}}), [], ["X5"]),
    "run-as-root-pod": (dep("run-as-root-pod", spec={"securityContext": {"runAsUser": 0}}), [], ["X5"]),
    "run-as-root-pod-overridden": (dep("run-as-root-pod-overridden", {"securityContext": {"runAsUser": 1000}}, spec={"securityContext": {"runAsUser": 0}}), [], []),
    "run-as-root-init": (dep("run-as-root-init", init={"name": "i", "image": BASE_C["image"], "securityContext": {"allowPrivilegeEscalation": False, "runAsUser": 0}, "resources": BASE_C["resources"]}), [], ["X5"]),
    "sysctl-unsafe": (dep("sysctl-unsafe", spec={"securityContext": {"sysctls": [{"name": "kernel.msgmax", "value": "1"}]}}), [], ["X6"]),
    "sysctl-safe": (dep("sysctl-safe", spec={"securityContext": {"sysctls": [{"name": "net.ipv4.ping_group_range", "value": "0 1"}]}}), [], []),
    "proc-unmasked": (dep("proc-unmasked", {"securityContext": {"procMount": "Unmasked"}}), [], ["X7"]),
    "host-process": (dep("host-process", spec={"securityContext": {"windowsOptions": {"hostProcess": True}}}), [], ["X7"]),
    "selinux-spc": (dep("selinux-spc", {"securityContext": {"seLinuxOptions": {"type": "spc_t"}}}), [], ["X8"]),
    "selinux-user": (dep("selinux-user", spec={"securityContext": {"seLinuxOptions": {"user": "system_u", "level": "s0:c1,c2"}}}), [], ["X8"]),
    "selinux-container": (dep("selinux-container", spec={"securityContext": {"seLinuxOptions": {"type": "container_t", "level": "s0:c1,c2"}}}), [], []),
    "seccomp-pod-unconfined-own-profile": (dep("seccomp-pod-unconfined-own-profile", {"securityContext": {"seccompProfile": {"type": "RuntimeDefault"}}}, spec={"securityContext": {"seccompProfile": {"type": "Unconfined"}}}), [], []),
    "seccomp-pod-unconfined": (dep("seccomp-pod-unconfined", spec={"securityContext": {"seccompProfile": {"type": "Unconfined"}}}), [], ["W14"]),
    "cpu-limit-only": (dep("cpu-limit-only"), [], []),
    "hostpath-crio-sock": (dep("hostpath-crio-sock", spec=host("/var/run/crio/crio.sock")), ["W10", "W11"], []),
    "hostpath-run-crio-sock": (dep("hostpath-run-crio-sock", spec=host("/run/crio/crio.sock")), ["W11"], []),
    "hostpath-etc-sub": (dep("hostpath-etc-sub", spec=host("/etc/kubernetes")), ["W10"], []),
    "hostpath-etc": (dep("hostpath-etc", spec=host("/etc")), [], ["X2"]),
    "hostpath-opt": (dep("hostpath-opt", spec=host("/opt/x")), [], []),
    "hostpath-root": (dep("hostpath-root", spec=host("/")), [], ["X2"]),
    "hostpath-var-log": (dep("hostpath-var-log", spec=host("/var/log")), ["W10"], []),
    "hostport-80": (dep("hostport-80", {"ports": [{"containerPort": 8080, "hostPort": 80}]}), ["W8"], []),
    "hostport-8080": (dep("hostport-8080", {"ports": [{"containerPort": 8080, "hostPort": 8080}]}), [], []),
    "image-latest": (dep("image-latest", {"image": "registry.example.test/demo/web:latest"}), ["W20"], []),
    "image-no-tag": (dep("image-no-tag", {"image": "registry.example.test/demo/web"}), ["W20"], []),
    "image-digest": (dep("image-digest", {"image": "registry.example.test/demo/web@sha256:" + "ab" * 32}), [], []),
    "image-dashboard": (dep("image-dashboard", {"image": "registry.example.test/kubernetesui/dashboard:v2.7.0"}), ["W21"], []),
    "init-privileged": (dep("init-privileged", init={"name": "i", "image": BASE_C["image"], "securityContext": {"privileged": True}, "resources": BASE_C["resources"]}), ["W1", W2], []),
    "mount-bidirectional": (dep("mount-bidirectional", {"volumeMounts": [{"name": "h", "mountPath": "/h", "mountPropagation": "Bidirectional"}]}, spec=host("/opt/x")), ["W12"], []),
    "no-cpu-request": (dep("no-cpu-request", {"resources": {"requests": {"memory": "16Mi"}, "limits": {"memory": "64Mi"}}}), [W19], []),
    "no-mem-limit": (dep("no-mem-limit", {"resources": {"requests": {"cpu": "10m"}, "limits": {"cpu": "1"}}}), [W19], []),
    "no-resources": (dep("no-resources", drop=("resources",)), [W19], []),
    "port-22": (dep("port-22", {"ports": [{"containerPort": 22}]}), ["W9"], []),
    "port-22-udp": (dep("port-22-udp", {"ports": [{"containerPort": 22, "protocol": "UDP"}]}), [], []),
    "privileged": (dep("privileged", {"securityContext": {"privileged": True}}, drop=()), ["W1"], []),
    "sa-token-custom-sa": (dep("sa-token-custom-sa", spec={"automountServiceAccountToken": None, "serviceAccountName": "custom"}), [], []),
    "sa-token-unset": (dep("sa-token-unset", spec={"automountServiceAccountToken": None}), ["W18"], []),
    "break-glass": (dep("break-glass", annotations={"admission.stackrox.io/break-glass": "ticket-1"}), ["W22"], []),
}
# the resource cases replace the whole map; `privileged` keeps allowPrivilegeEscalation: false (StackRox still reports W2 for a privileged container that leaves it unset)
CASES["cpu-limit-only"][0]["spec"]["template"]["spec"]["containers"][0]["resources"] = {"requests": {"memory": "16Mi"}, "limits": {"cpu": "100m", "memory": "64Mi"}}     # a CPU limit alone is the request too
for name in ("no-cpu-request", "no-mem-limit"):
    CASES[name][0]["spec"]["template"]["spec"]["containers"][0]["resources"] = {"no-cpu-request": {"requests": {"memory": "16Mi"}, "limits": {"memory": "64Mi"}}, "no-mem-limit": {"requests": {"cpu": "10m"}, "limits": {"cpu": "1"}}}[name]
for name in ("sa-token-custom-sa", "sa-token-unset"):
    CASES[name][0]["spec"]["template"]["spec"].pop("automountServiceAccountToken")
G1 = gather("must-gather.local.1000000001")
write(G1, "namespaces/cases/apps/deployments.yaml", items("Deployment", [v[0] for v in CASES.values()]))
inv = sec_workloads.inventory(G1)
got = {w["name"]: sorted({f[0] for f in w["findings"]}) for w in inv["workloads"]}
ON = {c for c, v in sc.CHECKS.items() if c[0] == "W" and not v["optional"]}
QUIET_IDS = {"W4", "W13", "C5", "C6"}      # fire on every case (no drop ALL, a writable root, a registry that is not on the expected list, no digest)
wrong = {n: (sorted(set(g) & ON), sorted(CASES[n][1])) for n, g in got.items() if sorted(set(g) & ON) != sorted(CASES[n][1])}
check(f"the {len(CASES)} cases give exactly the StackRox policies StackRox reports for such a manifest (the 18 on by default)", len(got) == len(CASES) and not wrong, wrong)
wrong = {n: (sorted(set(g) - ON - QUIET_IDS), CASES[n][2]) for n, g in got.items() if sorted(set(g) - ON - QUIET_IDS - ({"C6"} if n != "image-digest" else set())) != sorted(CASES[n][2])}
check("jacarium's own checks beside them: CAP_SYS_ADMIN in the spelling StackRox misses and every capability outside the Pod Security baseline, in any case (X1), a whole host directory, also with a trailing slash (X2), a secret-like variable (X3), "
      "a Secret in an environment variable (W17); root by the container, the pod or an init container - not when the container overrides the pod (X5); an unsafe sysctl (X6); an unmasked /proc, hostProcess (X7); an SELinux type or user of its own (X8); "
      "a runtime socket however the path is spelled (X9); root's home and the kubelet's directory (X10); a pod-level Unconfined seccomp profile only where a container has none of its own (W14); a CPU limit counts as the request (W19)", not wrong, wrong)
check("an image by digest is pinned (no C6) and has no Latest tag; every other case is not pinned", "C6" not in got["image-digest"] and "W20" not in got["image-digest"] and all("C6" in g for n, g in got.items() if n != "image-digest"))
check("a workload without pods is judged by its template, and the W18 finding says so", inv["workloads"][0]["from"] == "template"
      and any(f[0] == "W18" and "judged by the template" in f[3] for w in inv["workloads"] if w["name"] == "sa-token-unset" for f in w["findings"]))
res = by_id(sec_workloads.evaluate(G1))
check("the checks' results: a violation lists the workloads with the field; AppArmor is not applicable on OpenShift; the site-specific checks are not configured",
      res["W1"]["verdict"] == "violation" and sorted(i["name"] for i in res["W1"]["items"]) == ["init-privileged", "privileged"] and "initContainers[i].securityContext.privileged" in [i["field"] for i in res["W1"]["items"]]
      and res["W15"]["verdict"] == "na" and "SELinux" in res["W15"]["note"] and all(res[c]["verdict"] == "unset" for c in ("W23", "W24", "W25")) and [i["name"] for i in res["W14"]["items"]] == ["seccomp-pod-unconfined"], res["W14"])
page = sec_workloads.parse(G1)
row = page["cases"]["privileged"]
check("the page: one row per workload - kind, SCC, pods, findings, the checks that fired - the worst severity as the badge; the filters are the checks that fired and the severities",
      row["_row"]["kind"] == "Deployment" and row["_row"]["checks"].startswith("W1") and row["_state"] == {"kind": "warn", "text": "Medium", "why": "W1 Privileged Container"}
      and page["cases"]["port-22"]["_state"]["kind"] == "bad" and page["cases"]["port-22"]["_state"]["text"] == "High" and "W9" in page["cases"]["port-22"]["_facets"]["check"]
      and [f["key"] for f in page["_page"]["filters"]] == ["check", "severity"] and {"value": "W9", "text": "W9 Secure Shell (ssh) Port Exposed", "title": "W9 · StackRox deploy-time policy: Secure Shell (ssh) Port Exposed"} in page["_page"]["filters"][0]["options"]
      and page["cases"]["control"]["_state"]["kind"] == "info", (row["_row"], row["_state"]))
t = row["_detail"]["tables"][0]
check("the detail lists each finding: the check, StackRox or jacarium, the severity, the container and the field; the object of the page holds no pod spec",
      t["title"] == "Security findings" and [h["text"] for h in t["head"]] == ["ID", "Check", "Source", "Severity", "Container", "Field", "What"]
      and t["rows"][0]["cells"][:3] == ["W1", "Privileged Container", "StackRox"] and t["rows"][0]["cells"][4:6] == ["app", "containers[app].securityContext.privileged"] and row["spec"] == {} and "containers" not in json.dumps(row["spec"]))
fs = sec_workloads.findings(G1)
check("the Findings: a line per check that fired (how many workloads), not per workload, each labelled StackRox policy or Jacarium and linked to the page searched for the check; the scope; what a must-gather cannot show",
      ("bad", "W9 Secure Shell (ssh) Port Exposed: 1 workload in 1 namespace") in titles(fs) and any(f["title"].startswith("X2 ") and "Jacarium" in f["detail"] for f in fs)
      and any(f["title"].startswith("W1 ") and "StackRox policy: Privileged Container" in f["detail"] and f["link"] == {"tab": "security", "sub_tab": "sec_workloads", "query": "W1"} for f in fs)
      and any(f["severity"] == "info" and f["title"].startswith("W13 ") and "off by default" in f["title"] for f in fs) and any(f["title"].startswith("A must-gather cannot show: image vulnerabilities, running processes") for f in fs)
      and len([f for f in fs if f["title"][:1] in "WXC" and f["title"][1:2].isdigit()]) <= len(sec_workloads.WORKLOAD_CHECKS), titles(fs)[:6])

# ---------------------------------------------------------------- 3. workloads, not pods
G2 = gather("must-gather.local.1000000002")


def pod(name, owner=None, labels=None, scc="restricted-v2", account="default", token=True, extra=None, status=None):
    c = json.loads(json.dumps(BASE_C))
    c.update(extra or {})
    return {"apiVersion": "v1", "kind": "Pod", "metadata": {"name": name, "namespace": "apps", "labels": labels or {}, "annotations": {"openshift.io/scc": scc},
                                                             **({"ownerReferences": [{"kind": owner[0], "name": owner[1], "controller": True}]} if owner else {})},
            "spec": {"serviceAccountName": account, "containers": [c], "volumes": [{"name": "kube-api-access-abcde", "projected": {}}] if token else []},
            "status": status or {"conditions": [{"type": "Ready", "status": "True"}], "containerStatuses": [{"name": "app", "restartCount": 0, "imageID": "registry.example.test/demo/web@sha256:" + "cd" * 32, "state": {"running": {}}}]}}


for i in range(40):     # a DaemonSet's pods, one file each
    write(G2, f"namespaces/apps/pods/agent-{i:02d}/agent-{i:02d}.yaml", pod(f"agent-{i:02d}", ("DaemonSet", "agent"), {"app": "agent"}, scc="privileged", extra={"securityContext": {"privileged": True}}))
write(G2, "namespaces/apps/apps/daemonsets.yaml", items("DaemonSet", [{"kind": "DaemonSet", "metadata": {"name": "agent", "namespace": "apps"}, "spec": {"template": {"spec": {"containers": [BASE_C]}}}}]))
# a Deployment's pods: one through its ReplicaSet (in the gather), one whose ReplicaSet is not in the gather; both in the pods list file
write(G2, "namespaces/apps/core/pods.yaml", items("Pod", [pod("web-6d5f-aaaaa", ("ReplicaSet", "web-6d5f"), {"app": "web"}, account="web"), pod("api-7c9b-bbbbb", ("ReplicaSet", "api-7c9b"), {"app": "api"}),
                                                          pod("tick-2881-ccccc", ("Job", "tick-2881"), {"app": "tick"}, token=False), pod("lone", None, {"app": "lone"}, token=False),
                                                          pod("agent-00", ("DaemonSet", "agent"), {"app": "agent"}, scc="privileged", extra={"securityContext": {"privileged": True}})]))     # agent-00 again: counted once
write(G2, "namespaces/apps/apps/replicasets.yaml", items("ReplicaSet", [{"kind": "ReplicaSet", "metadata": {"name": "web-6d5f", "namespace": "apps", "ownerReferences": [{"kind": "Deployment", "name": "web", "controller": True}]}, "spec": {"replicas": 1}}]))
write(G2, "namespaces/apps/apps/deployments.yaml", items("Deployment", [dep("web"), dep("api"), dep("idle")]))
write(G2, "namespaces/apps/batch/jobs.yaml", items("Job", [{"kind": "Job", "metadata": {"name": "tick-2881", "namespace": "apps", "ownerReferences": [{"kind": "CronJob", "name": "tick", "controller": True}]}, "spec": {"template": {"spec": {"containers": [BASE_C]}}}}]))
write(G2, "namespaces/apps/batch/cronjobs.yaml", items("CronJob", [{"kind": "CronJob", "metadata": {"name": "tick", "namespace": "apps"}, "spec": {"jobTemplate": {"spec": {"template": {"spec": {"containers": [BASE_C]}}}}}},
                                                                 {"kind": "CronJob", "metadata": {"name": "nightly", "namespace": "apps"}, "spec": {"jobTemplate": {"spec": {"template": {"spec": {"containers": [{**BASE_C, "securityContext": {"privileged": True}}]}}}}}}]))
inv = sec_workloads.inventory(G2)
rows = {(w["kind"], w["name"]): w for w in inv["workloads"]}
check("a DaemonSet with 40 pods is one workload (a pod in both the list file and its own file is counted once); a pod is followed to its Deployment through the ReplicaSet - also when the ReplicaSet is not in the gather - and a Job's to its CronJob; a bare pod is its own row",
      sorted(rows) == [("CronJob", "nightly"), ("CronJob", "tick"), ("DaemonSet", "agent"), ("Deployment", "api"), ("Deployment", "idle"), ("Deployment", "web"), ("Pod", "lone")]
      and rows[("DaemonSet", "agent")]["pods"] == 40 and inv["pods"] == 44, sorted(rows))
check("the running pod's spec is judged when the gather holds one, the template otherwise (a CronJob's jobTemplate too)", rows[("DaemonSet", "agent")]["from"] == "pod" and rows[("Deployment", "idle")]["from"] == "template"
      and rows[("CronJob", "nightly")]["from"] == "template" and "W1" in [f[0] for f in rows[("CronJob", "nightly")]["findings"]] and "W1" in [f[0] for f in rows[("DaemonSet", "agent")]["findings"]])
check("W18 on a pod: the default service account with its token volume fires; another service account, or no token volume, does not; X4 reads the SCC the pod was admitted under",
      "W18" in [f[0] for f in rows[("Deployment", "api")]["findings"]] and "W18" not in [f[0] for f in rows[("Deployment", "web")]["findings"]] and "W18" not in [f[0] for f in rows[("Pod", "lone")]["findings"]]
      and "X4" in [f[0] for f in rows[("DaemonSet", "agent")]["findings"]] and "X4" not in [f[0] for f in rows[("Deployment", "web")]["findings"]])
res = by_id(sec_workloads.evaluate(G2))
check("one finding for the DaemonSet, not forty", [i["name"] for i in res["W1"]["items"]] == ["nightly", "agent"] and res["X4"]["total"] == 1, res["W1"]["items"])
check("the image digests the pods ran are listed once each, for a scanner", sec_checks.images(G2) == ["registry.example.test/demo/web@sha256:" + "cd" * 32])
page = sec_workloads.parse(G2)
check("the page's rows are keyed by namespace and name, the Namespaces filter is the shared one; the DaemonSet's row counts its pods", sorted(page["apps"]) == ["agent", "api", "idle", "lone", "nightly", "tick", "web"]
      and page["apps"]["agent"]["_row"]["pods"] == 40 and page["apps"]["agent"]["_row"]["scc"] == "privileged" and page["_page"]["namespaced"] is True)

# ---------------------------------------------------------------- 4. never a value
G3 = gather("must-gather.local.1000000003")
write(G3, "namespaces/cases/apps/deployments.yaml", items("Deployment", [CASES["env-password"][0], CASES["env-token"][0], CASES["env-password-lower"][0]]))
write(G3, "namespaces/cases/core/pods.yaml", items("Pod", [dict(pod("leaky", None, {"app": "leaky"}, extra={"env": [{"name": "ADMIN_PASSWORD", "value": MARKER}, {"name": "PLAIN", "value": MARKER}]}), metadata={"name": "leaky", "namespace": "cases"})]))
write(G3, "namespaces/cases/core/configmaps.yaml", items("ConfigMap", [
    {"kind": "ConfigMap", "metadata": {"name": "app-config", "namespace": "cases"}, "data": {"db_password": MARKER, "tls.key": "-----BEGIN RSA " + "PRIVATE KEY-----\n" + MARKER + "\n-----END RSA " + "PRIVATE KEY-----\n", "LOG_LEVEL": "info", "notes": MARKER}},
    {"kind": "ConfigMap", "metadata": {"name": "plain", "namespace": "cases"}, "data": {"LOG_LEVEL": "debug"}}]))
write(G3, "namespaces/kube-system/core/configmaps.yaml", items("ConfigMap", [{"kind": "ConfigMap", "metadata": {"name": "cluster-config-v1", "namespace": "kube-system"},
                                                                              "data": {"install-config": f"apiVersion: v1\nbaseDomain: example.test\nfips: false\npullSecret: '{MARKER}'\nsshKey: {MARKER}\n"}}]))
write(G3, "namespaces/kube-system/core/secrets.yaml", items("Secret", [{"kind": "Secret", "metadata": {"name": "kubeadmin", "namespace": "kube-system"}, "data": {"kubeadmin": MARKER}}]))
everything = {k: m.parse(G3) for k, m in PAGES.items()}
blob = json.dumps(everything) + json.dumps({k: m.findings(G3) for k, m in PAGES.items()}) + json.dumps(security.parse(G3)) + json.dumps(sec_checks.evaluate(G3))
res = by_id(sec_checks.evaluate(G3))
check("a marker in an environment variable, a ConfigMap value, a private key, the install config and a Secret appears in no result, page or finding",
      MARKER not in blob and "PRIVATE KEY" not in blob.replace("a PEM private key", ""), blob[max(0, blob.find(MARKER) - 200):blob.find(MARKER) + 100] if MARKER in blob else "")
check("W16 / X3 name the container and the variable, never the value", sorted(i["what"] for i in res["W16"]["items"]) == ["variable ADMIN_PASSWORD (value not shown) (container app)", "variable DB_PASSWORD (value not shown) (container app)", "variable db_password (value not shown) (container app)"]
      and [i["what"] for i in res["X3"]["items"]] == ["variable API_TOKEN (value not shown) (container app)"], res["W16"]["items"])
check("F6 reports the key's name only: a password-like name and a PEM private key; other keys and other ConfigMaps are not flagged",
      sorted(i["what"] for i in res["F6"]["items"]) == ["key db_password: the key name looks like a secret (value not shown)", "key tls.key: a PEM private key (value not shown)"] and {i["name"] for i in res["F6"]["items"]} == {"app-config"}, res["F6"]["items"])
check("D7 reads only the fips field of the install config: not FIPS is an Info violation, the rest of the document is not in the result", res["D7"]["verdict"] == "violation" and res["D7"]["severity"] == "Info" and res["D7"]["items"][0]["what"] == "fips is not true"
      and "pullSecret" not in blob and "sshKey" not in blob)
check("A1: the kubeadmin Secret is found by its name; Medium, High when no identity provider is configured", res["A1"]["verdict"] == "violation" and res["A1"]["severity"] == "Medium" and res["A1"]["items"][0]["name"] == "kubeadmin")

from flask import Flask  # noqa: E402
import log_viewer  # noqa: E402

app = Flask(__name__, template_folder=os.path.join(BACKEND, "templates"))
app.register_blueprint(log_viewer.log_viewer)
client = app.test_client()
leak = []
for key in PAGES:
    html = client.post("/load_tab", json={"report_type": "mustgather", "tab": "security", "sub_tab": key, "directory": G3}).get_json().get("html", "")
    data = json.dumps(client.post("/get_tab_data", json={"report_type": "mustgather", "tab": "security", "sub_tab": key, "directory": G3}).get_json())
    if MARKER in html or MARKER in data or len(html) < 500:
        leak.append(key)
html = client.post("/load_tab", json={"report_type": "mustgather", "tab": "security", "directory": G3}).get_json().get("html", "")
check("the marker is in no rendered page (/load_tab) and in no AI context (/get_tab_data) of the Security pages, nor on the group page", not leak and MARKER not in html and "ADMIN_PASSWORD" in json.dumps(everything["sec_workloads"]), leak)

# ---------------------------------------------------------------- 5. the cluster checks: a gather that violates, one that does not
CFG = "cluster-scoped-resources/config.openshift.io"


def more_config(g, bad):
    """What the checks beyond the StackRox checklist read: `bad` plants each of them, the other variant holds the same objects set safely."""
    idps = [{"name": "directory", "type": "LDAP", "mappingMethod": "add", "ldap": {"url": "ldap://ldap.example.test/ou=users,dc=example,dc=test?uid", "insecure": True, "bindPassword": {"name": MARKER}}},
            {"name": "code", "type": "GitHub", "github": {"clientID": "demo"}}, {"name": "mail", "type": "Google", "google": {"clientID": "demo"}}] if bad else [
        {"name": "directory", "type": "LDAP", "mappingMethod": "claim", "ldap": {"url": "ldaps://ldap.example.test/ou=users,dc=example,dc=test?uid", "insecure": False}},
        {"name": "code", "type": "GitHub", "github": {"clientID": "demo", "organizations": ["example"]}}, {"name": "mail", "type": "Google", "google": {"clientID": "demo", "hostedDomain": "example.test"}}]
    oauth = os.path.join(g, CFG, "oauths", "cluster.yaml")
    spec = yaml.safe_load(open(oauth, encoding="utf-8").read())
    spec["spec"]["identityProviders"] += idps
    write(g, f"{CFG}/oauths/cluster.yaml", spec)
    write(g, "cluster-scoped-resources/oauth.openshift.io/oauthclients.yaml", items("OAuthClient", [
        {"kind": "OAuthClient", "metadata": {"name": "console"}, "secret": MARKER, "redirectURIs": ["https://console.apps.example.test/auth/callback", "http://localhost:8080/cb"]},
        {"kind": "OAuthClient", "metadata": {"name": "portal"}, "secret": MARKER, **({"accessTokenMaxAgeSeconds": 0, "redirectURIs": ["http://portal.example.test/cb"]} if bad else {"accessTokenMaxAgeSeconds": 3600})},
        {"kind": "OAuthClient", "metadata": {"name": "batch"}, **({"accessTokenMaxAgeSeconds": 604800} if bad else {})}]))
    write(g, f"{CFG}/projects/cluster.yaml", {"kind": "Project", "metadata": {"name": "cluster"}, "spec": {} if bad else {"projectRequestTemplate": {"name": "project-request"}}})
    write(g, f"{CFG}/proxies/cluster.yaml", {"kind": "Proxy", "metadata": {"name": "cluster"}, "spec": {"httpProxy": f"http://proxyuser:{MARKER}@proxy.example.test:3128" if bad else "http://proxy.example.test:3128"}})
    write(g, f"{CFG}/infrastructures/cluster.yaml", {"kind": "Infrastructure", "metadata": {"name": "cluster"}, "status": {"platformStatus": {"type": "AWS"}}})
    write(g, "cluster-scoped-resources/operator.openshift.io/cloudcredentials/cluster.yaml", {"kind": "CloudCredential", "metadata": {"name": "cluster"}, "spec": {"credentialsMode": "" if bad else "Manual"}})
    write(g, f"{CFG}/networks/cluster.yaml", {"kind": "Network", "metadata": {"name": "cluster"}, "spec": {"externalIP": {"policy": {"allowedCIDRs": ["0.0.0.0/0", "192.0.2.0/24"]}}} if bad else {"externalIP": {"policy": {"allowedCIDRs": ["192.0.2.0/24"]}}}})
    write(g, "cluster-scoped-resources/imageregistry.operator.openshift.io/configs/cluster.yaml", {"kind": "Config", "metadata": {"name": "cluster"}, "spec": {"managementState": "Managed", "defaultRoute": bool(bad)}})
    write(g, "cluster-scoped-resources/admissionregistration.k8s.io/validatingwebhookconfigurations/remote.yaml", {"kind": "ValidatingWebhookConfiguration", "metadata": {"name": "remote"}, "webhooks": [
        {"name": "remote.example.test", "failurePolicy": "Ignore", "namespaceSelector": {"matchLabels": {"x": "y"}},
         "clientConfig": {"url": f"https://hooks.example.test/validate?token={MARKER}"} if bad else {"service": {"namespace": "example", "name": "w"}}}]})
    RB = "cluster-scoped-resources/rbac.authorization.k8s.io"

    def crb(name, role, *subjects):
        return {"kind": "ClusterRoleBinding", "metadata": {"name": name}, "roleRef": {"kind": "ClusterRole", "name": role}, "subjects": [dict(zip(("kind", "name", "namespace"), s)) for s in subjects]}

    def cr(name, rules, **meta):
        return {"kind": "ClusterRole", "metadata": {"name": name, **meta}, "rules": rules}

    star = [{"apiGroups": ["*"], "resources": ["*"], "verbs": ["*"]}]
    write(g, f"{RB}/clusterrolebindings.yaml", items("ClusterRoleBinding", [
        crb("cluster-admin", "cluster-admin", ("Group", "system:masters")), crb("system:basic-user", "system:basic-user", ("Group", "system:authenticated")),
        crb("operator-admin", "cluster-admin", ("ServiceAccount", "operator", "openshift-example")), crb("self-provisioners", "self-provisioner", *([("Group", "system:authenticated:oauth")] if bad else []))] + ([
            crb("ops", "cluster-admin", ("User", "dana"), ("ServiceAccount", "default", "shop")), crb("everyone", "cluster-admin", ("Group", "system:authenticated")), crb("guests", "view", ("Group", "system:unauthenticated"))] if bad else [])))
    write(g, f"{RB}/clusterroles.yaml", items("ClusterRole", [
        cr("cluster-admin", star, annotations={"rbac.authorization.kubernetes.io/autoupdate": "true"}), cr("system:basic-user", [{"apiGroups": ["authorization.k8s.io"], "resources": ["selfsubjectaccessreviews"], "verbs": ["create"]}]),
        cr("reader", [{"apiGroups": [""], "resources": ["pods"], "verbs": ["get", "list"]}])] + ([
            cr("anything", star), cr("secrets-everywhere", [{"apiGroups": [""], "resources": ["secrets"], "verbs": ["*"]}]), cr("binder", [{"apiGroups": ["rbac.authorization.k8s.io"], "resources": ["clusterroles"], "verbs": ["bind", "escalate"]}]),
            cr("actor", [{"apiGroups": [""], "resources": ["users", "groups"], "verbs": ["impersonate"]}])] if bad else [])))
    if bad:
        write(g, "namespaces/shop/rbac.authorization.k8s.io/rolebindings.yaml", items("RoleBinding", [
            {"kind": "RoleBinding", "metadata": {"name": "default-edit", "namespace": "shop"}, "roleRef": {"kind": "ClusterRole", "name": "edit"}, "subjects": [{"kind": "ServiceAccount", "name": "default", "namespace": "shop"}]}]))
    MC = "cluster-scoped-resources/machineconfiguration.openshift.io"

    def mc(name, spec, **meta):
        return {"kind": "MachineConfig", "metadata": {"name": name, **meta}, "spec": spec}

    key = "ssh-ed25519 PLACEHOLDER installer"
    write(g, f"{MC}/machineconfigs.yaml", items("MachineConfig", [
        mc("00-worker", {"config": {"storage": {"files": [{"path": "/etc/kubernetes/kubelet.conf", "contents": {"source": "data:,x"}}]}, "systemd": {"units": [{"name": "kubelet.service", "enabled": True}]}}}),
        mc("99-worker-ssh", {"config": {"passwd": {"users": [{"name": "core", "sshAuthorizedKeys": [key]}]}}}),
        mc("rendered-worker-aaaa", {"kernelArguments": ["enforcing=0"] if bad else [], "config": {"passwd": {"users": [{"name": "core", "sshAuthorizedKeys": [key]}]}}}),
        mc("99-chrony", {"config": {"storage": {"files": [{"path": "/etc/chrony.conf", "mode": 420, "contents": {"source": "data:,server%20192.0.2.1"}}]}}})] + ([
            mc("99-custom", {"kernelArguments": ["selinux=0"], "config": {
                "storage": {"files": [{"path": "/etc/selinux/config", "contents": {"source": "data:,SELINUX%3Dpermissive%0A"}}, {"path": "/etc/sudoers.d/ops", "contents": {"source": f"data:,{MARKER}"}},
                                      {"path": "/usr/local/bin/tool", "mode": 2541, "contents": {"source": "data:,x"}}]},
                "passwd": {"users": [{"name": "core", "sshAuthorizedKeys": [key, f"ssh-ed25519 {MARKER} other"]}, {"name": "ops", "passwordHash": MARKER}]},
                "systemd": {"units": [{"name": "agent.service", "enabled": True, "contents": f"[Service]\nExecStart={MARKER}\n"}]}}})] if bad else [])))
    write(g, f"{MC}/kubeletconfigs/custom.yaml", {"kind": "KubeletConfig", "metadata": {"name": "custom"}, "spec": {"kubeletConfig": (
        {"authentication": {"anonymous": {"enabled": True}, "webhook": {"enabled": False}}, "authorization": {"mode": "AlwaysAllow"}, "readOnlyPort": 10255, "protectKernelDefaults": False, "streamingConnectionIdleTimeout": "0s",
         "tlsMinVersion": "VersionTLS10"} if bad else {"maxPods": 250, "readOnlyPort": 0, "authentication": {"anonymous": {"enabled": False}}, "authorization": {"mode": "Webhook"}})}})
    write(g, "namespaces/shop/core/secrets.yaml", items("Secret", [{"kind": "Secret", "metadata": {"name": "app-config", "namespace": "shop"}, "type": "Opaque", "data": {"k": ""}}] + ([
        {"kind": "Secret", "type": "kubernetes.io/service-account-token", "metadata": {"name": "builder-token", "namespace": "shop", "annotations": {"kubernetes.io/service-account.name": "builder"}}, "data": {"token": ""}}] if bad else [])))


def cluster_config(name, bad):
    g = gather(name)
    write(g, f"{CFG}/oauths/cluster.yaml", {"kind": "OAuth", "metadata": {"name": "cluster"}, "spec": {"identityProviders": [{"name": "local", "type": "HTPasswd"}], "tokenConfig": {"accessTokenMaxAgeSeconds": 172800}} if bad == 1 else (
        {"tokenConfig": {}} if bad == 2 else {"identityProviders": [{"name": "sso", "type": "OpenID"}], "tokenConfig": {"accessTokenMaxAgeSeconds": 86400, "accessTokenInactivityTimeout": "5m0s"}})})
    if bad != 2:
        more_config(g, bad == 1)
    write(g, f"{CFG}/apiservers.yaml", items("APIServer", [{"kind": "APIServer", "metadata": {"name": "cluster"}, "spec": (
        {"audit": {"profile": "None"}, "encryption": {"type": "identity"}, "tlsSecurityProfile": {"type": "Custom", "custom": {"minTLSVersion": "VersionTLS11"}}, "additionalCORSAllowedOrigins": ["(?i)//console\\.example\\.test(:|$)", ".*"]} if bad else
        {"audit": {"profile": "WriteRequestBodies"}, "encryption": {"type": "aescbc"}, "tlsSecurityProfile": {"type": "Modern"}, "additionalCORSAllowedOrigins": ["(?i)//console\\.example\\.test(:|$)"]})}]))
    write(g, f"{CFG}/images/cluster.yaml", {"kind": "Image", "metadata": {"name": "cluster"}, "spec": {"registrySources": {"insecureRegistries": ["registry.example.test:5000"]}} if bad else
                                            {"registrySources": {"blockedRegistries": ["untrusted.example.test"]}, "allowedRegistriesForImport": [{"domainName": "registry.example.test"}]}})
    if not bad:
        write(g, f"{CFG}/clusterimagepolicies.yaml", items("ClusterImagePolicy", [{"kind": "ClusterImagePolicy", "metadata": {"name": "signed"}, "spec": {}}]))
    write(g, f"{CFG}/featuregates/cluster.yaml", {"kind": "FeatureGate", "metadata": {"name": "cluster"}, "spec": {"featureSet": "CustomNoUpgrade"} if bad else {}})
    write(g, f"{CFG}/schedulers/cluster.yaml", {"kind": "Scheduler", "metadata": {"name": "cluster"}, "spec": {"mastersSchedulable": bool(bad) or name.endswith("compact")}})
    write(g, f"{CFG}/clusterversions/version.yaml", {"kind": "ClusterVersion", "metadata": {"name": "version"}, "spec": {"overrides": [{"kind": "Deployment", "name": "example-operator", "namespace": "openshift-example", "unmanaged": True}]} if bad else {},
                                                     "status": {"desired": {"version": "4.16.12"}, "availableUpdates": [{"version": "4.16.13"}] if bad else None,
                                                                "conditions": [{"type": "Failing", "status": "True" if bad else "False", "reason": "ClusterOperatorDegraded", "message": "Cluster operator example is degraded"}]}})
    write(g, "cluster-scoped-resources/operator.openshift.io/kubeapiservers/cluster.yaml", {"kind": "KubeAPIServer", "metadata": {"name": "cluster"}, "spec": {"unsupportedConfigOverrides": {"apiServerArguments": {"x": [MARKER]}}} if bad else {"unsupportedConfigOverrides": None}})
    write(g, "namespaces/openshift-ingress-operator/operator.openshift.io/ingresscontrollers.yaml", items("IngressController", [{"kind": "IngressController", "metadata": {"name": "default", "namespace": "openshift-ingress-operator"}, "spec": {"tlsSecurityProfile": {"type": "Old"}, "routeAdmission": {"wildcardPolicy": "WildcardsAllowed"}} if bad else {"defaultCertificate": {"name": "apps-tls"}}}]))

    def scc(n, priv=False, groups=()):
        return {"kind": "SecurityContextConstraints", "metadata": {"name": n}, "allowPrivilegedContainer": priv, "allowHostNetwork": priv, "runAsUser": {"type": "RunAsAny" if priv else "MustRunAsRange"}, "groups": list(groups)}
    write(g, "cluster-scoped-resources/security.openshift.io/securitycontextconstraints.yaml", items("SecurityContextConstraints", [
        scc("restricted-v2", groups=["system:authenticated"]), scc("privileged", True, ["system:cluster-admins"] + (["system:authenticated"] if bad else [])), scc("example-custom", bool(bad))]))

    def hook(n, ns, policy, scoped):
        return {"name": n, "clientConfig": {"service": {"namespace": ns, "name": "w"}}, "failurePolicy": policy, **({"namespaceSelector": {"matchLabels": {"x": "y"}}} if scoped else {})}
    write(g, "cluster-scoped-resources/admissionregistration.k8s.io/validatingwebhookconfigurations/example.yaml", {"kind": "ValidatingWebhookConfiguration", "metadata": {"name": "example"}, "webhooks": [
        hook("a.example.test", "example", "Fail", not bad), hook("platform.example.test", "openshift-example", "Fail", False)]})
    write(g, "cluster-scoped-resources/admissionregistration.k8s.io/mutatingwebhookconfigurations/stackrox.yaml", {"kind": "MutatingWebhookConfiguration", "metadata": {"name": "stackrox"}, "webhooks": [hook("policyeval.stackrox.io", "stackrox", "Ignore" if bad else "Fail", True)]})
    write(g, "cluster-scoped-resources/apiregistration.k8s.io/apiservices.yaml", items("APIService", [
        {"kind": "APIService", "metadata": {"name": "v1beta1.metrics.k8s.io"}, "spec": {"service": {"namespace": "example", "name": "metrics"}, "insecureSkipTLSVerify": bool(bad)}, "status": {"conditions": [{"type": "Available", "status": "False" if bad else "True", "reason": "MissingEndpoints", "message": "no endpoints"}]}},
        {"kind": "APIService", "metadata": {"name": "v1.apps"}, "status": {"conditions": [{"type": "Available", "status": "True"}]}}]))
    for i, role in enumerate(("master", "master", "master") + (() if name.endswith("compact") else ("worker",))):
        write(g, f"cluster-scoped-resources/core/nodes/node-{i}.yaml", {"kind": "Node", "metadata": {"name": f"node-{i}", "labels": {f"node-role.kubernetes.io/{role}": ""}},
                                                                         "status": {"nodeInfo": {"kubeletVersion": "v1.29.8" if not (bad and i == 0) else "v1.28.4", "kernelVersion": "5.14.0", "osImage": "RHCOS", "containerRuntimeVersion": "cri-o://1.29.8"},
                                                                                    "conditions": [{"type": "Ready", "status": "False" if bad and i == 1 else "True", "reason": "KubeletNotReady"}, {"type": "DiskPressure", "status": "True" if bad and i == 2 else "False"}]}})
    write(g, f"{CFG}/clusteroperators/example.yaml", {"kind": "ClusterOperator", "metadata": {"name": "example"}, "status": {"conditions": [{"type": "Degraded", "status": "True" if bad else "False"}, {"type": "Available", "status": "True"}]}})
    write(g, "cluster-scoped-resources/certificates.k8s.io/certificatesigningrequests/csr-1.yaml", {"kind": "CertificateSigningRequest", "metadata": {"name": "csr-1"}, "spec": {"username": "system:node:node-3", "signerName": "kubernetes.io/kubelet-serving"},
                                                                                                    "status": {} if bad else {"conditions": [{"type": "Approved", "status": "True"}], "certificate": "UExBQ0VIT0xERVI="}})
    write(g, "namespaces/shop/shop.yaml", {"kind": "Namespace", "metadata": {"name": "shop", "labels": {"pod-security.kubernetes.io/enforce": "privileged" if bad else "restricted"}}})
    write(g, "namespaces/shop/core/pods.yaml", items("Pod", [dict(pod("web-1", None, {"app": "web"}, account="web", status={"conditions": [{"type": "Ready", "status": "False" if bad else "True"}], "containerStatuses": [
        {"name": "app", "restartCount": 14 if bad else 0, "state": {"waiting": {"reason": "CrashLoopBackOff"}} if bad else {"running": {}}, "lastState": {"terminated": {"reason": "OOMKilled"}} if bad else {}}]}), metadata={"name": "web-1", "namespace": "shop", "labels": {"app": "web"}}),
        dict(pod("db-1", None, {"app": "db"}, account="db"), metadata={"name": "db-1", "namespace": "shop", "labels": {"app": "db"}})]))
    write(g, "namespaces/shop/networking.k8s.io/networkpolicies.yaml", items("NetworkPolicy", [{"kind": "NetworkPolicy", "metadata": {"name": "web-only", "namespace": "shop"}, "spec": {"podSelector": {"matchLabels": {"app": "web"}}, "policyTypes": ["Ingress"]}}] + (
        [] if bad else [{"kind": "NetworkPolicy", "metadata": {"name": "default-deny", "namespace": "shop"}, "spec": {"podSelector": {}, "policyTypes": ["Ingress", "Egress"]}}])))
    write(g, "namespaces/shop/route.openshift.io/routes.yaml", items("Route", [
        {"kind": "Route", "metadata": {"name": "plain", "namespace": "shop"}, "spec": {"host": "plain.apps.example.test", "to": {"kind": "Service", "name": "web"}, **({} if bad else {"tls": {"termination": "edge", "insecureEdgeTerminationPolicy": "Redirect"}})}},
        {"kind": "Route", "metadata": {"name": "mixed", "namespace": "shop"}, "spec": {"host": "mixed.apps.example.test", "to": {"kind": "Service", "name": "web"}, "tls": {"termination": "edge", "insecureEdgeTerminationPolicy": "Allow" if bad else "None"}}}]))
    write(g, "namespaces/shop/core/services.yaml", items("Service", [{"kind": "Service", "metadata": {"name": "web", "namespace": "shop"}, "spec": {"type": "ClusterIP", "selector": {"app": "web"}}},
                                                                     {"kind": "Service", "metadata": {"name": "db", "namespace": "shop"}, "spec": {"type": "NodePort" if bad else "ClusterIP", "selector": {"app": "db"}, **({"externalIPs": ["192.0.2.9"]} if bad else {})}}]))
    write(g, "namespaces/shop/core/events.yaml", items("Event", [{"kind": "Event", "metadata": {"name": "e1", "namespace": "shop"}, "reason": "FailedCreate", "involvedObject": {"kind": "ReplicaSet", "name": "web-5d"},
                                                                 "message": "Error creating: pods \"web-5d-\" is forbidden: unable to validate against any security context constraint"}] if bad else [
        {"kind": "Event", "metadata": {"name": "e2", "namespace": "shop"}, "reason": "Scheduled", "involvedObject": {"kind": "Pod", "name": "web-1"}, "message": "Successfully assigned"}]))
    write(g, "namespaces/kube-system/core/secrets.yaml", items("Secret", [{"kind": "Secret", "metadata": {"name": "kubeadmin" if bad else "other", "namespace": "kube-system"}, "data": {}}]))
    write(g, "namespaces/kube-system/core/configmaps.yaml", items("ConfigMap", [{"kind": "ConfigMap", "metadata": {"name": "cluster-config-v1", "namespace": "kube-system"}, "data": {"install-config": "apiVersion: v1\n" + ("" if bad else "fips: true\n")}}]))
    return g


BAD, GOOD, NOIDP, COMPACT = cluster_config("must-gather.local.2000000001", 1), cluster_config("must-gather.local.2000000002", 0), cluster_config("must-gather.local.2000000003", 2), cluster_config("must-gather.local.2000000004-compact", 0)
bad, good = by_id(sec_checks.evaluate(BAD)), by_id(sec_checks.evaluate(GOOD))
CONFIG_IDS = ["A1", "A3", "A4", "A5", "A6", "A7", "B1", "B2", "B3", "B4", "B5", "C1", "C2", "C3", "C4", "D2", "D3", "D4", "D5", "D6", "D7", "E4", "F1", "F2", "F3", "F4", "F5", "G1", "G2", "G3", "G4", "G5", "W26", "W27", "W28"]
check("every cluster check is a violation on the gather that plants it", [c for c in CONFIG_IDS if bad[c]["verdict"] != "violation"] == [], {c: bad[c]["verdict"] for c in CONFIG_IDS if bad[c]["verdict"] != "violation"})
check("... and a pass on the gather that does not", [c for c in CONFIG_IDS[:-1] + ["A2"] if good[c]["verdict"] != "pass"] == [] and [i["name"] for i in good["W28"]["items"]] == ["web-1"], {c: (good[c]["verdict"], good[c]["items"][:2]) for c in CONFIG_IDS[:-1] + ["A2"] if good[c]["verdict"] != "pass"})


def what(res, cid):
    return sorted(f"{i['ns'] + '/' if i['ns'] else ''}{i['name']}: {i['what']}" for i in res[cid]["items"])

# ---------------------------------------------------------------- 5b. the checks beyond the StackRox checklist (CIS OpenShift, NSA/CISA, the Pod Security Standards)
MORE_IDS = ["A8", "A9", "A10", "A11", "A12", "R1", "R2", "R3", "R4", "R5", "R6", "N1", "N2", "N3", "N4", "N5", "N6", "N7", "N8", "F7", "F8", "F9", "F10", "F11", "F12", "D8", "D9", "D10", "C7"]
check("each of them is a violation on the gather that plants it", [c for c in MORE_IDS if bad[c]["verdict"] != "violation"] == [], {c: (bad[c]["verdict"], bad[c].get("note")) for c in MORE_IDS if bad[c]["verdict"] != "violation"})
check("... and a pass on the gather that holds the same objects set safely", [c for c in MORE_IDS if good[c]["verdict"] != "pass"] == [], {c: (good[c]["verdict"], good[c]["items"][:2]) for c in MORE_IDS if good[c]["verdict"] != "pass"})
check("every one of them is jacarium's own check and names the reference it is based on - in the hover text of its ID and in its detail",
      all(sc.label_of(c) == "Jacarium" and sc.CHECKS[c]["ref"] and sc.CHECKS[c]["ref"] in sc.id_hint(c) for c in MORE_IDS + ["X5", "X6", "X7", "X8", "X9", "X10", "X11", "K1"])
      and sc.id_hint("R2").startswith("R2 · RBAC") and sc.id_hint("N1").startswith("N1 · Node configuration") and "CIS" in sc.id_hint("N1") and "Pod Security Standards" in sc.id_hint("X7")
      and ["Based on", sc.CHECKS["R2"]["ref"]] in sec_rbac.parse(BAD)[""]["R2"]["_detail"]["summary"] and not any(v.get("ref") for c, v in sc.CHECKS.items() if c[0] in "WL"), (sc.id_hint("R2"), sc.id_hint("X7")))
REFS = {c: v["ref"] for c, v in sc.CHECKS.items() if v["ref"]}
check("the references are the published ones: the CIS OpenShift Benchmark v2.0.0 sections by number and title (the kubelet's are 4.2.2, 4.2.3, 4.2.5), the ATT&CK techniques by ID and name, the Pod Security Standards' control names, "
      "CVE-2020-8554 by its title, the OpenShift documentation by page title; none is left vague (no '5.2.x'), NSA/CISA only where its section is named",
      REFS["N1"] == "CIS OpenShift Benchmark v2.0.0 4.2.2 (Ensure that the --anonymous-auth argument is set to false)" and "4.2.3 (Ensure that the --authorization-mode argument is not set to AlwaysAllow)" in REFS["N2"]
      and "4.2.5 (Verify that the read only port is not used or is set to 0)" in REFS["N3"] and REFS["X9"] == "MITRE ATT&CK for Containers T1611 (Escape to Host)" and "T1098.006 (Additional Container Cluster Roles)" in REFS["R5"]
      and "CIS Kubernetes Benchmark v1.9 5.1.8" in REFS["R5"] and "T1528 (Steal Application Access Token)" in REFS["A8"] and REFS["X7"] == "Pod Security Standards (baseline): HostProcess, /proc Mount Type"
      and REFS["F9"] == "CVE-2020-8554 (Man in the middle using LoadBalancer or ExternalIPs)" and REFS["A9"] == "OpenShift documentation: Configuring an LDAP identity provider" and "ocp4-oauth-or-oauthclient-token-maxage" in REFS["A12"]
      and not any(".x" in r or "5.x" in r for r in REFS.values()) and [c for c, r in REFS.items() if "NSA/CISA" in r] == ["X5"] and "CIS" not in REFS["A9"] + REFS["X6"] + REFS["X10"] + REFS["F9"] + REFS["F12"], REFS)
check("the OpenShift defaults a cluster ships with are Info, not Low: self-provisioning (R3), the operator's own ingress certificate (F7)", sc.CHECKS["R3"]["severity"] == "Info" and sc.CHECKS["F7"]["severity"] == "Info"
      and sc.state_of(bad["R3"])[0] == "info" and sc.state_of(bad["F7"])[0] == "info", (sc.state_of(bad["R3"]), sc.state_of(bad["F7"])))
check("an unsafe sysctl is one outside the Pod Security Standards' list, which holds net.ipv4.tcp_rmem and tcp_wmem too", {"net.ipv4.tcp_rmem", "net.ipv4.tcp_wmem", "net.ipv4.ping_group_range"} <= sec_workloads.SAFE_SYSCTLS and "kernel.msgmax" not in sec_workloads.SAFE_SYSCTLS)
check("authentication: a directory without TLS, a provider that maps by name, GitHub and Google open to any account (the bind password's Secret is not named); OAuth clients whose tokens never expire or outlive a day, a plain-HTTP redirect (localhost is not)",
      [i["name"] for i in bad["A9"]["items"]] == ["directory"] and [i["name"] for i in bad["A10"]["items"]] == ["directory"] and sorted(i["name"] for i in bad["A11"]["items"]) == ["code", "mail"]
      and what(bad, "A12") == ["batch: accessTokenMaxAgeSeconds 604800 (168 h), over 86400", "portal: 1 redirect URI over plain http: the authorization code crosses the network in clear text", "portal: accessTokenMaxAgeSeconds 0: its tokens never expire"], what(bad, "A12"))
check("RBAC: cluster-admin for a user and a default service account (the platform's own are listed apart, not counted); everyone bound to cluster-admin is Critical, system:unauthenticated to view as well; self-provisioners; "
      "a custom wildcard role and one over every Secret (cluster-admin itself is not custom); bind, escalate, impersonate; the default service account's rights in the cluster and in a namespace",
      sorted(i["what"] for i in bad["R1"]["items"]) == ["ServiceAccount shop/default is cluster-admin", "User dana is cluster-admin"] and "platform's own" in bad["R1"]["note"]
      and bad["R2"]["severity"] == "Critical" and sorted(i["name"] for i in bad["R2"]["items"]) == ["everyone", "guests"] and [i["name"] for i in bad["R3"]["items"]] == ["self-provisioners"]
      and [i["name"] for i in bad["R4"]["items"]] == ["anything"] and sorted(i["name"] for i in bad["R5"]["items"]) == ["actor", "binder"]
      and sorted((i["ns"], i["name"]) for i in bad["R6"]["items"]) == [("", "ops"), ("shop", "default-edit")], (what(bad, "R1"), what(bad, "R2"), what(bad, "R4"), what(bad, "R6")))
own = lambda res: sorted((i["ns"], i["kind"], i["name"], i["what"]) for i in (res.get("by_design") or {}).get("items", []))  # noqa: E731
OWN = [("", "ClusterRoleBinding", "cluster-admin", "Group system:masters is cluster-admin"), ("openshift-example", "ClusterRoleBinding", "operator-admin", "ServiceAccount openshift-example/operator is cluster-admin")]
check("R1 shows the platform's own cluster-admins too (system:masters, a service account of an openshift-* namespace) - each with its namespace, kind and name, apart from what was found: "
      "with only these the check passes, beside a user they change neither the count nor the severity",
      good["R1"]["verdict"] == "pass" and good["R1"]["total"] == 0 and good["R1"]["items"] == [] and own(good["R1"]) == OWN and good["R1"]["by_design"]["total"] == 2
      and bad["R1"]["verdict"] == "violation" and bad["R1"]["total"] == 2 and bad["R1"]["severity"] == "High" and own(bad["R1"]) == OWN
      and not any("openshift-example" in i["what"] or "system:masters" in i["what"] for i in bad["R1"]["items"]) and "2 of the platform's own subjects hold cluster-admin by design (listed, not counted)" in good["R1"]["note"],
      (good["R1"], bad["R1"]))
r1_good, r1_bad = sec_rbac.parse(GOOD)[""]["R1"], sec_rbac.parse(BAD)[""]["R1"]
tables = lambda o: {t["title"]: t for t in o["_detail"]["tables"]}  # noqa: E731
pt = tables(r1_good).get("Platform (by design)") or {}
check("R1's detail: the platform's holders are a table of their own, every row with the Info badge 'Platform (by design)' and the namespace of the service account; the row of the check stays Pass with nothing found, "
      "and a violation's Found table and count hold the others only",
      r1_good["_state"]["text"] == "Pass" and r1_good["_state"]["kind"] == "ok" and r1_good["_row"]["found"] == "-" and list(tables(r1_good)) == ["Platform (by design)"]
      and [h["text"] for h in pt["head"]] == ["Namespace", "Kind", "Name", "Field", "What", "Level"] and pt["total"] == 2 and all(r[-1] == {"badge": "info", "text": "Platform (by design)"} for r in pt["rows"])
      and sorted(r[0] for r in pt["rows"]) == ["", "openshift-example"] and r1_good["status"]["byDesign"] == 2 and ["Platform (by design)", "2 objects listed, not counted as found"] in r1_good["_detail"]["summary"]
      and r1_bad["_state"]["text"] == "Violation" and r1_bad["_state"]["kind"] == "bad" and r1_bad["_row"]["found"] == 2 and list(tables(r1_bad)) == ["Found", "Platform (by design)"]
      and tables(r1_bad)["Found"]["total"] == 2 and tables(r1_bad)["Platform (by design)"]["total"] == 2 and "by_design" not in bad["R2"] and list(tables(sec_rbac.parse(BAD)[""]["R2"])) == ["Found"],
      (r1_good["_state"], r1_good["_row"], r1_good["_detail"]["tables"], r1_bad["_row"]))
r1_findings = lambda d: [f for f in sc.findings_of(sec_rbac.evaluate(d), "sec_rbac") if str(f.get("title", "")).startswith("R1 ")]  # noqa: E731
check("... and they are no Finding: none for R1 with only the platform's holders, the user and the default service account alone when there are others; the catalogue says they are listed, not left out",
      r1_findings(GOOD) == [] and len(r1_findings(BAD)) == 1 and r1_findings(BAD)[0].get("count") == 2 and "openshift-example" not in json.dumps(r1_findings(BAD))
      and "Not listed" not in sc.CHECKS["R1"]["more"] and "listed in a table of their own at Info level" in sc.CHECKS["R1"]["more"], (r1_findings(GOOD), r1_findings(BAD), sc.CHECKS["R1"]["more"]))
part = gather("must-gather.local.2000000007-partial-rbac")
write(part, "cluster-scoped-resources/rbac.authorization.k8s.io/clusterrolebindings/operator.yaml", {"kind": "ClusterRoleBinding", "metadata": {"name": "operator"}, "roleRef": {"kind": "ClusterRole", "name": "cluster-admin"},
                                                                                                     "subjects": [{"kind": "ServiceAccount", "name": "operator", "namespace": "openshift-example"}]})
rb = by_id(sec_rbac.evaluate(part))
check("RBAC of a default must-gather - only the bindings its operators reference: nothing found there is never a pass; the row says how to collect the rest",
      all(rb[c]["verdict"] == "missing" for c in ("R1", "R2", "R3", "R6")) and "oc adm inspect clusterroles,clusterrolebindings,roles,rolebindings" in json.dumps(rb["R1"]) and all(r["verdict"] == "missing" for r in sec_rbac.evaluate(gather("must-gather.local.2000000008"))),
      {c: (r["verdict"], r.get("what"), r.get("reason")) for c, r in rb.items()})
write(part, "cluster-scoped-resources/rbac.authorization.k8s.io/clusterrolebindings/all.yaml", {"kind": "ClusterRoleBinding", "metadata": {"name": "all"}, "roleRef": {"kind": "ClusterRole", "name": "admin"}, "subjects": [{"kind": "Group", "name": "system:authenticated"}]})
check("... where the platform's cluster-admins are shown all the same: a partial collection does not hide a holder, and showing one is no verdict",
      rb["R1"]["verdict"] == "missing" and own(rb["R1"]) == [("openshift-example", "ClusterRoleBinding", "operator", "ServiceAccount openshift-example/operator is cluster-admin")]
      and [t["title"] for t in sec_rbac.parse(part)[""]["R1"]["_detail"]["tables"]] == ["Platform (by design)"] and sec_rbac.parse(part)[""]["R1"]["_state"]["text"] == "Not in this must-gather", rb["R1"])
check("... and what is found in a partial collection is still a violation", by_id(sec_rbac.evaluate(part))["R2"]["verdict"] == "violation" and by_id(sec_rbac.evaluate(part))["R1"]["verdict"] == "missing")
check("nodes: the kubelet's anonymous access, AlwaysAllow, the read-only port, the weakened hardening; SELinux off by a kernel argument and by /etc/selinux/config (a rendered MachineConfig is not read twice, the installer's are not custom); "
      "another SSH key and a password hash; a sudoers file and a setuid file; a unit of its own",
      [i["name"] for i in bad["N1"]["items"]] == ["custom"] and "AlwaysAllow" in what(bad, "N2")[0] and "10255" in what(bad, "N3")[0] and len(bad["N4"]["items"]) >= 3
      and sorted(i["what"] for i in bad["N5"]["items"]) == ["/etc/selinux/config sets SELINUX=permissive", "kernel argument selinux=0"] and {i["name"] for i in bad["N5"]["items"] + bad["N6"]["items"] + bad["N7"]["items"] + bad["N8"]["items"]} == {"99-custom"}
      and len(bad["N6"]["items"]) == 3 and sorted(i["what"] for i in bad["N7"]["items"]) == ["writes /etc/selinux/config", "writes /etc/sudoers.d/ops", "writes /usr/local/bin/tool with the setuid bit"] and "agent.service" in what(bad, "N8")[0]
      and "(1 custom)" in good["N7"]["note"], (what(bad, "N4"), what(bad, "N5"), what(bad, "N6"), what(bad, "N7"), good["N7"]["note"]))
check("network: the operator's own certificate, a wide externalIP range (the narrow one is not listed); a webhook at a URL names the host only; the API service that skips TLS verification; no project template; the registry's route",
      what(bad, "F7")[0].startswith("openshift-ingress-operator/default: no defaultCertificate") and [i["what"].split(":")[0] for i in bad["F10"]["items"]] == ["allowedCIDRs 0.0.0.0/0"]
      and what(bad, "F11") == ["remote: webhook remote.example.test: every matching object is sent to hooks.example.test, outside the cluster"] and [i["name"] for i in bad["F12"]["items"]] == ["v1beta1.metrics.k8s.io"]
      and what(bad, "D8")[0].startswith("cluster: no projectRequestTemplate") and "defaultRoute: true" in what(bad, "C7")[0] and "project-request" in good["D8"]["note"], (what(bad, "F10"), what(bad, "F11"), what(bad, "F12")))
run = gather("must-gather.local.2000000012-running")
SECCOMP = {"securityContext": {"seccompProfile": {"type": "RuntimeDefault"}}}
write(run, "namespaces/apps/core/pods.yaml", items("Pod", [
    pod("bare", None, {"app": "bare"}), pod("own-profile", None, {"app": "own"}, extra={"securityContext": {"allowPrivilegeEscalation": False, "seccompProfile": {"type": "RuntimeDefault"}}}),
    dict(pod("pod-profile", None, {"app": "pp"}), spec={"serviceAccountName": "default", "containers": [json.loads(json.dumps(BASE_C))], **SECCOMP}),
    pod("any-uid", None, {"app": "any"}, scc="anyuid", extra={"securityContext": {"allowPrivilegeEscalation": False, "seccompProfile": {"type": "RuntimeDefault"}}}),
    pod("any-uid-nonroot", None, {"app": "anr"}, scc="anyuid", extra={"securityContext": {"allowPrivilegeEscalation": False, "runAsNonRoot": True, "seccompProfile": {"type": "RuntimeDefault"}}})]))
fired = {w["name"]: sorted({f[0] for f in w["findings"]} & {"X5", "X11"}) for w in sec_workloads.inventory(run)["workloads"]}
check("a running pod: no seccomp profile on the container or the pod (X11; a template is not judged - the SCC adds the profile at admission); under an SCC that lets the image choose the user, no runAsUser and no runAsNonRoot is root (X5)",
      fired == {"bare": ["X11"], "own-profile": [], "pod-profile": [], "any-uid": ["X5"], "any-uid-nonroot": []} and not any("X11" in g for g in got.values()), fired)
rev = gather("must-gather.local.2000000011-review")
write(rev, f"{CFG}/apiservers/cluster.yaml", {"kind": "APIServer", "metadata": {"name": "cluster"}, "spec": {"tlsSecurityProfile": {"type": "Custom", "custom": {"minTLSVersion": "VersionTLS12", "ciphers": ["ECDHE-RSA-AES128-GCM-SHA256", "DES-CBC3-SHA", "RC4-SHA"]}}}})
for ns, level in (("openshift-example", "privileged"), ("kube-system", "privileged"), ("default", "privileged"), ("team-a", "privileged"), ("team-b", "baseline")):
    write(rev, f"namespaces/{ns}/{ns}.yaml", {"kind": "Namespace", "metadata": {"name": ns, "labels": {"pod-security.kubernetes.io/enforce": level}}})
f3 = by_id(sec_admission.evaluate(rev))["F3"]
check("the review of the checklist's rules: a Custom TLS profile at 1.2 with 3DES or RC4 ciphers is weak (B3); the namespaces the platform itself labels privileged are counted, not listed (F3)",
      what(by_id(sec_apiserver.evaluate(rev)), "B3") == ["cluster: profile Custom with weak ciphers: DES-CBC3-SHA, RC4-SHA"] and [i["name"] for i in f3["items"]] == ["team-a"]
      and "3 of the platform's own (openshift-*, kube-*, default) are privileged by design" in f3["note"], (what(by_id(sec_apiserver.evaluate(rev)), "B3"), f3))
bare = gather("must-gather.local.2000000009-bare")
write(bare, f"{CFG}/infrastructures/cluster.yaml", {"kind": "Infrastructure", "metadata": {"name": "cluster"}, "status": {"platformStatus": {"type": "BareMetal"}}})
write(bare, "cluster-scoped-resources/operator.openshift.io/cloudcredentials/cluster.yaml", {"kind": "CloudCredential", "metadata": {"name": "cluster"}, "spec": {"credentialsMode": ""}})
write(bare, f"{CFG}/networks/cluster.yaml", {"kind": "Network", "metadata": {"name": "cluster"}, "spec": {"networkType": "OVNKubernetes"}})
write(bare, "cluster-scoped-resources/imageregistry.operator.openshift.io/configs/cluster.yaml", {"kind": "Config", "metadata": {"name": "cluster"}, "spec": {"managementState": "Removed", "defaultRoute": True}})
write(bare, f"{CFG}/proxies/cluster.yaml", {"kind": "Proxy", "metadata": {"name": "cluster"}, "spec": {}})
check("the proxy's credentials: the key that carries them is named, never the URL; without a proxy it passes; no cloud credential on bare metal (not applicable); no externalIP configuration passes; a removed registry is not applicable",
      what(bad, "D9") == ["cluster: httpProxy carries a user name or a password (not shown): every pod and node that uses the proxy sees it"] and "proxyuser" not in json.dumps(bad["D9"]) and by_id(sec_apiserver.evaluate(bare))["D9"]["verdict"] == "pass"
      and "AWS" in what(bad, "D10")[0] and by_id(sec_apiserver.evaluate(bare))["D10"]["verdict"] == "na" and by_id(sec_network.evaluate(bare))["F10"]["verdict"] == "pass" and by_id(sec_images.evaluate(bare))["C7"]["verdict"] == "na", what(bad, "D10"))
blob = json.dumps([sec_checks.evaluate(BAD), {k: m.parse(BAD) for k, m in PAGES.items()}, {k: m.findings(BAD) for k, m in PAGES.items()}, security.parse(BAD)])
check("none of them prints a value: not the proxy's password, an OAuth client's secret, a webhook URL's query, a MachineConfig's file content, unit or password hash, an SSH key, the name of the bind password's Secret", MARKER not in blob)
co = gather("must-gather.local.2000000010-compliance")
k1 = by_id(sec_checks.compliance(co))["K1"]
write(co, "namespaces/openshift-compliance/compliance.openshift.io/compliancecheckresults.yaml", items("ComplianceCheckResult", [
    {"kind": "ComplianceCheckResult", "metadata": {"name": "ocp4-cis-api-server-encryption-provider-cipher", "namespace": "openshift-compliance"}, "status": "FAIL", "severity": "medium"},
    {"kind": "ComplianceCheckResult", "metadata": {"name": "ocp4-cis-kubeadmin-removed", "namespace": "openshift-compliance"}, "status": "FAIL", "severity": "high"},
    {"kind": "ComplianceCheckResult", "metadata": {"name": "ocp4-cis-audit-log-forwarding-enabled", "namespace": "openshift-compliance"}, "status": "MANUAL", "severity": "medium"},
    {"kind": "ComplianceCheckResult", "metadata": {"name": "ocp4-cis-api-server-tls-cipher-suites", "namespace": "openshift-compliance"}, "status": "PASS", "severity": "medium"}]))
k2 = by_id(sec_checks.compliance(co))["K1"]
check("the Compliance Operator's results: not in a default gather (missing, never a pass); when they are there the rules that FAIL are listed, the worst first, with its severity as the check's",
      k1["verdict"] == "missing" and "Compliance Operator's own must-gather image" in json.dumps(k1) and k2["verdict"] == "violation" and k2["severity"] == "High"
      and [i["name"] for i in k2["items"]] == ["ocp4-cis-kubeadmin-removed", "ocp4-cis-api-server-encryption-provider-cipher"] and sc.id_hint("K1").startswith("K1 · Compliance Operator result"), (k1, k2))

check("authentication: an HTPasswd provider, a token of two days, no idle timeout; with no provider at all A2 fires and kubeadmin is High",
      what(bad, "A3") == ["local: type HTPasswd"] and "172800 seconds (48 h)" in what(bad, "A5")[0] and bad["A2"]["verdict"] == "pass" and bad["A1"]["severity"] == "Medium"
      and by_id(sec_auth.evaluate(NOIDP))["A2"]["verdict"] == "violation" and by_id(sec_auth.evaluate(NOIDP))["A1"]["severity"] == "High" and by_id(sec_auth.evaluate(NOIDP))["A5"]["verdict"] == "pass", what(bad, "A5"))
check("API server: audit profile None, encryption identity, a Custom TLS profile below 1.2 and the IngressController's Old profile, the CORS pattern that matches anything (not the anchored one), the override's keys (never its values)",
      bad["B1"]["severity"] == "High" and "identity" in what(bad, "B2")[0] and what(bad, "B3") == ["cluster: profile Custom with minTLSVersion VersionTLS11", "openshift-ingress-operator/default: profile Old (TLS 1.0)"]
      and what(bad, "B4") == ["cluster: the pattern '.*' matches every origin"] and what(bad, "B5") == ["cluster: unsupportedConfigOverrides is set: apiServerArguments"] and MARKER not in json.dumps(bad["B5"]), what(bad, "B3"))
check("images: the insecure registry is named; no allowed or blocked list; import not restricted; no ClusterImagePolicy", what(bad, "C1") == ["registry.example.test:5000: pulled without TLS verification"] and good["C2"]["note"] == "0 allowed, 1 blocked" and good["C4"]["note"] == "signed")
check("SCCs: a custom permissive SCC (not a shipped one); a permissive SCC open to system:authenticated is Critical (restricted-v2 for everyone is not)",
      [i["name"] for i in bad["A6"]["items"]] == ["example-custom"] and [i["name"] for i in bad["A7"]["items"]] == ["privileged"] and bad["A7"]["severity"] == "Critical" and "RBAC is not in a must-gather" in bad["A7"]["note"])
check("admission: a third-party Fail webhook without a selector (the platform's own is not third-party); a security webhook with Ignore; the privileged Pod Security label; the denied event",
      what(bad, "F4") == ["example: webhook a.example.test: failurePolicy Fail, no namespace or object selector (service in example)"] and what(bad, "F5") == ["stackrox: webhook policyeval.stackrox.io: failurePolicy Ignore"]
      and [i["name"] for i in bad["F3"]["items"]] == ["shop"] and bad["G5"]["items"][0]["name"] == "web-5d" and bad["G5"]["items"][0]["ns"] == "shop")
check("network: a Route without TLS and one that allows plain HTTP; a namespace no policy covers entirely; the workloads no Ingress / Egress policy selects; what is reachable from outside and how",
      what(bad, "F1") == ["shop/mixed: insecureEdgeTerminationPolicy: Allow (plain HTTP is also answered)", "shop/plain: no spec.tls: served over plain HTTP"] and what(bad, "F2") == ["shop: 1 policy, none selects every pod"]
      and [i["name"] for i in bad["W26"]["items"]] == ["db-1"] and sorted(i["name"] for i in bad["W27"]["items"]) == ["db-1", "web-1"]
      and what(bad, "W28") == ["shop/db-1: NodePort Service db", "shop/web-1: Route mixed, Route plain"], (what(bad, "F2"), what(bad, "W28")))
check("the cluster: a failing update is High (an available one alone is Info), the override, the NoUpgrade feature set, schedulable masters beside workers (a compact cluster is expected), version skew, the sick nodes, the pending CSR, the APIService",
      bad["D2"]["severity"] == "High" and what(bad, "D3") == ["openshift-example/example-operator: unmanaged"] and "CustomNoUpgrade" in what(bad, "D4")[0] and "1 worker node" in what(bad, "D5")[0]
      and by_id(sec_checks.cluster(COMPACT))["D5"]["verdict"] == "pass" and "compact cluster" in by_id(sec_checks.cluster(COMPACT))["D5"]["note"] and [i["name"] for i in bad["D6"]["items"]] == ["kubelet"]
      and what(bad, "G2") == ["node-1: NotReady: KubeletNotReady", "node-2: DiskPressure"] and [i["name"] for i in bad["E4"]["items"]] == ["csr-1"] and [i["name"] for i in bad["G4"]["items"]] == ["v1beta1.metrics.k8s.io"]
      and what(bad, "G3") == ["shop/web-1: 14 restarts, CrashLoopBackOff, OOMKilled"] and [i["name"] for i in bad["G1"]["items"]] == ["example"], (what(bad, "D5"), what(bad, "G3")))
check("D1 is not judged (no end-of-life data is shipped): it says the version and why, and is neither a pass nor a violation", bad["D1"]["verdict"] == "na" and "4.16.12" in bad["D1"]["note"] and sc.state_of(bad["D1"])[1] == "Not applicable")
obj = sec_apiserver.parse(BAD)[""]["B3"]
check("a check's row and detail: the title, the source, the severity, the count; Violation as the badge (bad for High); the detail's Summary names the secure setting and the remediation, its table the objects",
      obj["_row"] == {"check": "Weak TLS", "source": "Jacarium", "severity": "High", "found": 2, "area": "API Server & Encryption"} and obj["_state"]["kind"] == "bad" and obj["_state"]["text"] == "Violation"
      and ["Secure setting", sc.CHECKS["B3"]["secure"]] in obj["_detail"]["summary"] and sc.CHECKS["B3"]["secure"].startswith("Intermediate or Modern") and obj["_detail"]["tables"][0]["title"] == "Found" and obj["_detail"]["tables"][0]["total"] == 2 and obj["_facets"] == {"severity": ["High"], "result": ["Violation"]}, obj["_row"])
fs = sec_apiserver.findings(GOOD)
check("a page whose checks all pass: one GOOD that counts them, and what a must-gather cannot show", titles(fs) == [("info", sc.LIMITS[0]), ("good", "8 checks passed")], titles(fs))

# E1-E3: the certificates
G5 = gather("must-gather.local.1000000005")
mock = os.path.join(REPO, "tests", "fixtures", "diagnostics-mock")
sys.path.insert(0, mock)
import mock_security  # noqa: E402
import base64  # noqa: E402
weak64 = base64.b64encode(mock_security.WEAK_CERT.encode()).decode()
write(G5, "namespaces/shop/core/secrets.yaml", items("Secret", [
    {"kind": "Secret", "type": "kubernetes.io/tls", "metadata": {"name": "old-tls", "namespace": "shop", "annotations": {"auth.openshift.io/certificate-not-after": "2026-09-30T12:00:00Z"}}, "data": {"tls.crt": weak64, "tls.key": ""}},
    {"kind": "Secret", "type": "kubernetes.io/tls", "metadata": {"name": "soon-tls", "namespace": "shop", "annotations": {"auth.openshift.io/certificate-not-after": "2026-10-30T12:00:00Z"}}, "data": {"tls.crt": "UkVEQUNURUQ="}},
    {"kind": "Secret", "type": "kubernetes.io/tls", "metadata": {"name": "fine-tls", "namespace": "shop", "annotations": {"auth.openshift.io/certificate-not-after": "2028-10-30T12:00:00Z"}}, "data": {"tls.crt": "UkVEQUNURUQ="}},
    {"kind": "Secret", "type": "Opaque", "metadata": {"name": "carried", "namespace": "shop"}, "data": {"ca.crt": weak64}}]))
res = by_id(sec_secrets.evaluate(G5))
check("E1 / E2 are the TLS Secrets page's verdict against the collection time (expired; within 30 days); E3 reads the certificate a Secret carries: a 1024-bit RSA key is weak",
      [i["name"] for i in res["E1"]["items"]] == ["old-tls"] and [i["name"] for i in res["E2"]["items"]] == ["soon-tls"] and res["E1"]["severity"] == "Critical"
      and sorted(f"{i['name']}: {i['what'].split(' (')[0]}" for i in res["E3"]["items"]) == ["carried: ca.crt: RSA 1024", "old-tls: tls.crt: RSA 1024"], (res["E1"]["items"], res["E3"]["items"]))
tls = tls_secrets.parse(G5)
check("the TLS Secrets page says the same: the secret's record carries what is weak and its Findings name it", {t["name"]: t["weak"] for t in tls} == {"old-tls": ["RSA 1024"], "soon-tls": [], "fine-tls": []}
      and ("warn", "1 certificate with a weak key or signature") in titles(tls_secrets.findings(G5)), titles(tls_secrets.findings(G5)))


class _Sha1:
    name = "sha1"


class _Cert:
    signature_hash_algorithm = _Sha1()

    def public_key(self):
        from cryptography.hazmat.primitives.asymmetric import ec
        return ec.generate_private_key(ec.SECP256R1()).public_key()


check("a SHA-1 signature is weak; an EC key is not", _certs.strength(_Cert()) == ("EC secp256r1", "sha1", ["SHA-1"]) and _certs.read_pem(mock_security.WEAK_CERT)["weak"] == ["RSA 1024"] and _certs.read_pem(mock_security.WEAK_CERT)["signature"] == "sha256")

# ---------------------------------------------------------------- 6. what is not in the gather is never a pass
EMPTY = gather("must-gather.local.5555555555")
write(EMPTY, "namespaces/demo/core/events.yaml", "kind: EventList\nitems: []\n")
res = sec_checks.evaluate(EMPTY)
verdicts = {r["id"]: r["verdict"] for r in res}
check("a gather that holds nothing: no check passes - every one is missing (or not applicable / not configured); only the events were read (G5 passes on them)",
      [c for c, v in verdicts.items() if v == "pass"] == ["G5"] and not [c for c, v in verdicts.items() if v == "violation"] and verdicts["W15"] == "na" and verdicts["W23"] == "unset"
      and sum(1 for v in verdicts.values() if v == "missing") == len(res) - 5, verdicts)
for key, mod in PAGES.items():
    r, fs = mod.parse(EMPTY), mod.findings(EMPTY)
    states = {n: o["_state"] for _ns, n, o in _kinds.objects(r)}
    check(f"{key} over the empty gather: every unjudged row says 'Not in this must-gather' (muted, with where the parser looked); the Findings name what is missing and where, never a GOOD, and no raw error",
          all(s["text"] in ("Not in this must-gather", "Not applicable", "Not configured", "Pass") and s["kind"] in ("muted", "ok") for s in states.values())
          and all(s["why"].startswith("looked for ") for s in states.values() if s["text"] == "Not in this must-gather")
          and any(f["severity"] == "info" and "in this must-gather" in f["title"] and f["detail"].startswith("looked for ") for f in fs) and (key in ("sec_checks", "sec_admission") or not any(f["severity"] == "good" for f in fs))
          and not any(f["severity"] in ("bad", "warn") for f in fs) and not any(w in repr(r) + repr(fs) for w in RAW), (states, titles(fs)))
fs = sec_auth.findings(EMPTY)
check("the missing input is said the way every Diagnostics page says it: what is missing, 'looked for' the files, the reason - with the checks it leaves unjudged",
      ("info", "No OAuth configuration in this must-gather: A2, A3, A4, A5, A9, A10, A11 not judged") in titles(fs)
      and any(f["detail"] == "looked for cluster-scoped-resources/config.openshift.io/oauths/*.yaml, cluster-scoped-resources/config.openshift.io/oauths.yaml; trimmed gather" for f in fs)
      and any(f["title"] == "No Secrets of kube-system in this must-gather: A1 not judged" and "namespaces/kube-system/core/secrets.yaml" in f["detail"] for f in fs), fs)
obj = sec_auth.parse(EMPTY)[""]["A2"]
check("the row of a check that could not be judged: no count, the muted badge, and in its detail the one missing-data finding with the files", obj["_row"]["found"] == "-" and obj["_state"]["kind"] == "muted"
      and [f["title"] for f in obj["_detail"]["findings"]] == ["No OAuth configuration in this must-gather"] and "oauths.yaml" in obj["_detail"]["findings"][0]["detail"]
      and ["Looked for", "cluster-scoped-resources/config.openshift.io/oauths/*.yaml, cluster-scoped-resources/config.openshift.io/oauths.yaml"] in obj["_detail"]["summary"])
# a gather that holds nothing at all: the long pages say it in one line
VOID = os.path.join(WORK, "must-gather.local.0000000000")
os.makedirs(VOID)
r, fs = sec_checks.parse(VOID), sec_checks.findings(VOID)
brief = [f for f in fs if "not judged" in f["title"] and f["title"][0].isdigit() and "inputs not in this must-gather" in f["title"]]
check("Security Checks over a gather on which no check could run: no rows (the Findings alone, like a page without objects) and one missing-data line - how many checks are not judged, where the parser looked, never counted as passed",
      list(_kinds.objects(r)) == [] and len(brief) == 1 and brief[0]["severity"] == "info" and brief[0]["title"].startswith("115 checks not judged: ") and brief[0]["detail"].startswith("looked for ")
      and "more places; never counted as passed; each check names the files it looked for" in brief[0]["detail"] and not any(f["severity"] in ("good", "bad", "warn") for f in fs) and len(fs) <= 5, titles(fs))
g = security.parse(VOID)
check("the group page over that gather: the same one line instead of one per place and page; no check counted as passed; the area pages still name each place",
      sum(1 for f in g["findings"] if "inputs not in this must-gather" in f["title"]) == 1 and not any(": No OAuth configuration" in f["title"] for f in g["findings"]) and g["checks"]["pass"] == 0 and g["checks"]["missing"] == 115
      and any(f["title"] == "No OAuth configuration in this must-gather: A2, A3, A4, A5, A9, A10, A11 not judged" for f in sec_auth.findings(VOID)) and len(g["findings"]) <= 8, titles(g["findings"]))
check("a directory that is no must-gather parses as empty, on every page", all(isinstance(m.parse(os.path.join(WORK, "no-such-gather")), dict) for m in PAGES.values()))
# a namespace whose NetworkPolicies were not collected is not judged
PART = gather("must-gather.local.1000000006")
write(PART, "namespaces/a/core/pods.yaml", items("Pod", [dict(pod("p1"), metadata={"name": "p1", "namespace": "a"})]))
write(PART, "namespaces/b/core/pods.yaml", items("Pod", [dict(pod("p2"), metadata={"name": "p2", "namespace": "b"})]))
write(PART, "namespaces/b/networking.k8s.io/networkpolicies.yaml", items("NetworkPolicy", []))
res = by_id(sec_network.evaluate(PART))
check("F2 judges only the namespaces whose NetworkPolicies were collected and says how many were not; with none collected it is missing, not passed",
      [i["name"] for i in res["F2"]["items"]] == ["b"] and "1 with pods not judged: their NetworkPolicies were not collected" in res["F2"]["note"] and by_id(sec_network.evaluate(G2))["F2"]["verdict"] == "missing"
      and res["F1"]["verdict"] == "missing" and res["F1"]["what"] == "No Routes in this must-gather")
# a file that cannot be read
BROKEN = gather("must-gather.local.1000000007")
write(BROKEN, "namespaces/a/core/pods.yaml", "kind: PodList\nitems: [\n")
write(BROKEN, "namespaces/a/apps/deployments.yaml", items("Deployment", [dep("ok")]))
r, fs = sec_workloads.parse(BROKEN), sec_workloads.findings(BROKEN)
check("a pod file that cannot be read is one WARN with a readable reason, never the raw exception; the rest is judged", any(f["severity"] == "warn" and "could not be read" in f["title"] and "not valid YAML" in f["detail"] for f in fs)
      and "ok" in r["a"] and not any(w in repr(r) + repr(fs) for w in RAW), titles(fs))

# ---------------------------------------------------------------- 7. the audit log and ACS
AUD = gather("must-gather.local.1000000008")


def ev(user, verb, resource, name="", ns="", sub="", code=200, uri="", imp=None, body=None, minute=0):
    e = {"kind": "Event", "apiVersion": "audit.k8s.io/v1", "level": "Metadata", "auditID": f"id-{user}-{verb}-{resource}-{name}-{minute}", "stage": "ResponseComplete", "requestURI": uri or f"/api/v1/namespaces/{ns}/{resource}/{name}",
         "verb": verb, "user": {"username": user}, "sourceIPs": ["192.0.2.10"], "objectRef": {"resource": resource, "namespace": ns, "name": name, **({"subresource": sub} if sub else {})},
         "responseStatus": {"code": code}, "requestReceivedTimestamp": f"2026-10-12T13:{minute:02d}:00.000000Z", "stageTimestamp": f"2026-10-12T13:{minute:02d}:00.100000Z"}
    if imp:
        e["impersonatedUser"] = {"username": imp}
    if body:
        e["requestObject"] = body
    return json.dumps(e, separators=(",", ":"))     # compact, as an apiserver writes it


lines = [ev("alice", "create", "pods", "web-1", "shop", "exec", 101, minute=1), ev("alice", "create", "pods", "web-1", "shop", "attach", minute=2), ev("bob", "create", "pods", "db-1", "shop", "portforward", minute=3),
         ev("alice", "get", "secrets", "kubeadmin", "kube-system", minute=4), ev("system:serviceaccount:openshift-authentication-operator:authentication-operator", "get", "secrets", "kubeadmin", "kube-system", minute=5),
         ev("carol", "get", "secrets", "db", "shop", imp="dave", minute=6), ev("system:serviceaccount:openshift-insights:operator", "get", "secrets", "db", "shop", imp="x", minute=7),
         ev("eve", "update", "secrets", "central-htpasswd", "stackrox", minute=8), ev("system:anonymous", "list", "pods", ns="shop", uri="/api/v1/namespaces/shop/pods", minute=9), ev("system:anonymous", "get", "", uri="/healthz", minute=10), ev("system:anonymous", "get", "", uri="/apis/apps/v1", minute=10),
         ev("system:anonymous", "list", "pods", uri="/api/v1/pods", code=403, minute=11), ev("kube:admin", "list", "nodes", minute=12),
         ev("alice", "create", "clusterrolebindings", "ops-admins", body={"kind": "ClusterRoleBinding", "roleRef": {"name": "cluster-admin"}, "subjects": [{"name": MARKER}]}, code=201, minute=13),
         ev("alice", "create", "clusterrolebindings", "viewers", body={"roleRef": {"name": "view"}}, code=201, minute=14)]
lines += [ev("system:serviceaccount:shop:scanner", "get", "secrets", f"s{i}", "shop", code=403, minute=15 + i % 30) for i in range(120)]
path = write(AUD, "audit_logs/kube-apiserver/node-0-audit.log", "")
os.remove(path)
with gzip.open(path + ".gz", "wt", encoding="utf-8") as f:
    f.write("\n".join(lines) + "\n")
from parsers.mustgather import audit_logs, audit_search  # noqa: E402

page = audit.parse(AUD)["audit"]
rows = {r["id"]: r for r in page["security_rows"]}
check("the Audit page counts the audit-log checks while it reads the logs: exec, attach, port-forward; the kubeadmin Secret read (not by the users StackRox excludes); a Secret read while impersonating; the central admin Secret; anonymous 2xx outside health and discovery; kube:admin; a binding to cluster-admin; a user with many 403s",
      {c: r["count"] for c, r in rows.items()} == {"L1": 1, "L2": 1, "L3": 1, "L4": 1, "L5": 1, "L6": 1, "I1": 1, "I2": 1, "I3": 1, "I4": 1}, {c: r["count"] for c, r in rows.items()})
check("its Security section: a row per check - the StackRox policy or Jacarium, the severity, the count, the top users, the result, the filters of its events; no event is kept in the scan (counts and users only), never a request body",
      list(rows) == ["L1", "L2", "L3", "L4", "L5", "L6", "I1", "I2", "I3", "I4"] and rows["L1"]["source"] == "StackRox policy: Kubernetes Actions: Exec into Pod" and rows["I2"]["source"] == "Jacarium"
      and rows["L1"]["severity"] == "High" and rows["L1"]["users"] == [{"name": "alice", "count": 1}] and rows["L1"]["badge"] == "bad" and rows["L1"]["result"] == "Violation"
      and rows["I4"]["users"] == [{"name": "system:serviceaccount:shop:scanner", "count": 120}] and rows["I4"]["unit"] == "users"
      and all(set(v) == {"count", "users"} for v in page["security"].values()) and MARKER not in json.dumps(page), rows["L1"])
PRESETS = {"L1": "filters=check=L1&resource=pods%2Fexec", "L2": "filters=check=L2&resource=pods%2Fattach", "L3": "filters=check=L3&resource=pods%2Fportforward",
           "L4": "filters=check=L4&resource=secrets&name=kubeadmin&verbs=get", "L5": "filters=check=L5&category=impersonation&resource=secrets&verbs=get",
           "L6": "filters=check=L6&resource=secrets&name=central-htpasswd&verbs=get%2Cupdate%2Cpatch", "I1": "filters=check=I1&user=system%3Aanonymous&status=2xx", "I2": "filters=check=I2&user=kube%3Aadmin",
           "I3": "filters=check=I3&resource=rolebindings&verbs=create%2Cupdate%2Cpatch", "I4": "filters=check=I4&status=403&sort=user"}
check("each check's filters are the Audit page's own (its filter model's fields), as one cross-link query", {c: r["query"] for c, r in rows.items()} == PRESETS and rows["L4"]["filters"] == "resource secrets, name kubeadmin, verb get"
      and "which the count leaves out" in rows["I1"]["note"], {c: r["query"] for c, r in rows.items()})
found = {}
for cid, (fields, _note) in audit.SEC_PRESETS.items():
    raw = {k: (v[0] if k == "sort" else v) for k, v in fields.items()}
    q, err = audit_search.validate(raw, *audit_search.capture_bounds(AUD))
    out = audit_search.search(AUD, q) if q else {"error": err}
    found[cid] = out.get("total", out.get("error"))
check("the Audit search takes every preset and lists the check's events (L4 and I1 also what the count leaves out: the platform's reader, the health and discovery paths; I4 every 403; I3 every write of a binding)",
      found == {"L1": 1, "L2": 1, "L3": 1, "L4": 2, "L5": 2, "L6": 1, "I1": 3, "I2": 1, "I3": 2, "I4": 121}, found)
fs = audit.parse(AUD)["findings"]
check("they are Findings of the Audit page, labelled with the StackRox policy; Open sets the check's filters; the id's hover text says what the letter stands for",
      ("bad", "L1 Kubernetes Actions: Exec into Pod: 1") in titles(fs) and ("bad", "I1 Anonymous access: 1") in titles(fs)
      and any(f["title"].startswith("L4 ") and "StackRox policy: OpenShift: Kubeadmin Secret Accessed" in f["detail"] and "alice (1)" in f["detail"] and f["link"] == {"tab": "audit", "sub_tab": None, "query": PRESETS["L4"]}
              and f["hint"] == "L4 · StackRox audit-log policy: OpenShift: Kubeadmin Secret Accessed" for f in fs), titles(fs))

# ---- the Security pages never read the audit logs
audit_logs._cache.clear()
calls = {"scan": 0, "lines": 0}
real_scan, real_lines = audit_logs._scan, audit_logs.iter_lines


def counting_scan(*a, **k):
    calls["scan"] += 1
    return real_scan(*a, **k)


def counting_lines(*a, **k):
    calls["lines"] += 1
    return real_lines(*a, **k)


audit_logs._scan, audit_logs.iter_lines = counting_scan, counting_lines
try:
    client.post("/get_tabs", json={"report_type": "mustgather", "directory": AUD})
    statuses = [client.post("/load_tab", json={"report_type": "mustgather", "tab": "security", "directory": AUD}).status_code, client.post("/get_tab_data", json={"report_type": "mustgather", "tab": "security", "directory": AUD}).status_code]
    for key in PAGES:
        statuses.append(client.post("/load_tab", json={"report_type": "mustgather", "tab": "security", "sub_tab": key, "directory": AUD}).status_code)
        statuses.append(client.post("/get_tab_data", json={"report_type": "mustgather", "tab": "security", "sub_tab": key, "directory": AUD}).status_code)
        PAGES[key].parse(AUD)
        PAGES[key].findings(AUD)
    security.parse(AUD)
    res = by_id(sec_checks.evaluate(AUD))
    check("loading the report's tabs, the Security group page and every Security page (the page, its data for the AI context, its Findings) over a gather WITH audit logs never scans them and never opens an audit file",
          calls == {"scan": 0, "lines": 0} and set(statuses) == {200} and not audit_logs._cache, (calls, statuses))
    client.post("/load_tab", json={"report_type": "mustgather", "tab": "audit", "directory": AUD})
    first = dict(calls)
    client.post("/load_tab", json={"report_type": "mustgather", "tab": "security", "directory": AUD})
    client.post("/load_tab", json={"report_type": "mustgather", "tab": "audit", "directory": AUD})
    audit.parse(AUD)
    check("the Audit page scans once; going elsewhere and back to it on the same must-gather takes the cached scan (the files keep their sizes and mtimes), no second read",
          first["scan"] == 1 and calls["scan"] == 1 and calls["lines"] == first["lines"] and list(audit_logs._cache) == [audit_logs.resolve_data_dir(AUD)], (first, calls))
    audit.parse(MG_OTHER := cluster_config("must-gather.local.2000000009", 0))
    check("the cache holds one must-gather: scanning another report evicts the first (its memory is freed)", list(audit_logs._cache) == [audit_logs.resolve_data_dir(MG_OTHER)])
finally:
    audit_logs._scan, audit_logs.iter_lines = real_scan, real_lines
check("on the Security pages the audit-log checks are links, not verdicts: 'On the Audit page' (checked there) (neither a pass nor missing data), with the Audit page's filters for the check",
      all(res[c]["verdict"] == "elsewhere" and sc.state_of(res[c])[:2] == ("info", "On the Audit page") and sc.state_of(res[c])[2].startswith("Checked on the Audit page. ") and res[c]["link"]["tab"] == "audit" and res[c]["link"]["query"] == PRESETS[c] for c in PRESETS)
      and "resource pods/exec" in res["L1"]["note"] and sec_checks.summary(list(res.values()))["pass"] == sum(1 for r in res.values() if r["verdict"] == "pass"), res["L1"])
AUD2 = cluster_config("must-gather.local.2000000008", 1)      # a gather with its configuration and audit logs
shutil.copytree(os.path.join(AUD, "audit_logs"), os.path.join(AUD2, "audit_logs"))
obj = sec_checks.parse(AUD2)[""]["L1"]
check("the row on Security Checks: 'Shown on' is the link to the Audit page with the filters, the detail's first button too; no count, the info badge; the Result select has the state",
      obj["_row"]["area"] == {"link": {"text": "Audit", "tab": "audit", "sub_tab": None, "query": PRESETS["L1"], "title": "The Audit page with the filters: resource pods/exec"}} and obj["_row"]["found"] == "-"
      and obj["_state"]["kind"] == "info" and obj["_state"]["text"] == "On the Audit page" and obj["_detail"]["actions"][0]["tab"] == "audit" and obj["_detail"]["actions"][0]["query"] == PRESETS["L1"]
      and obj["_facets"]["result"] == ["On the Audit page"] and {"value": "On the Audit page", "text": "On the Audit page"} in sec_checks.PAGE["filters"][1]["options"]
      and not any(o["value"] == "On the Audit page" for o in sec_auth.PAGE["filters"][1]["options"]), (obj["_row"], obj["_state"]))
fs = sec_checks.findings(AUD2)
gfs = security.parse(AUD2)["findings"]
check("its Findings and the group page's: a line per audit check with Open to the Audit page's filtered events - info, never good or bad",
      any(f == {"severity": "info", "badge": "info", "title": "L1 Kubernetes Actions: Exec into Pod: checked on the Audit page", "detail": "High, StackRox policy: Kubernetes Actions: Exec into Pod; Open lists the events there",
                "hint": "L1 · StackRox audit-log policy: Kubernetes Actions: Exec into Pod", "link": {"tab": "audit", "sub_tab": None, "query": PRESETS["L1"]}} for f in fs)
      and sum(1 for f in fs if f["title"].endswith(": checked on the Audit page")) == 10
      and any(f["title"] == "Audit: I2 kubeadmin in use: checked on the Audit page" and f["severity"] == "info" and f["link"]["query"] == PRESETS["I2"] for f in gfs), [f["title"] for f in fs if "Audit page" in f["title"]][:3])
res = by_id(audit.security_links(G1))
check("without audit logs every audit check is missing - said like the Audit page says it, with the directory and the gather that collects it - never a pass, never a link",
      all(r["verdict"] == "missing" and r["what"] == "No audit logs in this must-gather" and "audit_logs/kube-apiserver" in r["looked"][0] and "gather_audit_logs" in r["reason"] for r in res.values()) and len(res) == 10)

# ---- an id's hover text
check("an id's hover text says what its letter stands for and the check's name, from one mapping",
      sc.id_hint("W16") == "W16 · StackRox deploy-time policy: Environment Variable Contains Secret" and sc.id_hint("X4") == "X4 · Jacarium extra check beyond StackRox: Permissive SCC in use"
      and sc.id_hint("B3") == "B3 · API server: Weak TLS" and sc.id_hint("I2") == "I2 · Audit activity: kubeadmin in use" and sc.id_hint("H1") == "H1 · ACS (StackRox) itself: ACS component down"
      and sorted(sc.PREFIXES) == sorted({c[0] for c in sc.CHECKS}) and sc.id_hint("nope") == "")
wl = sec_workloads.parse(G1)
check("it is on the row of a check (the ID cell, and the row for a screen reader), on a workload's Checks cell, on the Check select's options and on every Finding that names a check",
      sec_apiserver.parse(BAD)[""]["B3"]["_title"] == "B3 · API server: Weak TLS" and wl["cases"]["privileged"]["_titles"]["checks"].split("\n")[0] == "W1 · StackRox deploy-time policy: Privileged Container"
      and {"value": "W9", "text": "W9 Secure Shell (ssh) Port Exposed", "title": "W9 · StackRox deploy-time policy: Secure Shell (ssh) Port Exposed"} in wl["_page"]["filters"][0]["options"]
      and all(f.get("hint", "").startswith(f["title"].split(" ")[0] + " · ") for f in sec_workloads.findings(G1) if re.match(r"^[A-Z]\d+ ", f["title"]))
      and next(f for f in security.parse(BAD)["findings"] if f["title"].startswith("API Server & Encryption: B3"))["hint"] == "B3 · API server: Weak TLS"
      and wl["cases"]["privileged"]["_detail"]["findings"][0]["hint"].startswith("W1 · "))
html = client.post("/load_tab", json={"report_type": "mustgather", "tab": "security", "sub_tab": "sec_workloads", "directory": G1}).get_json().get("html", "")
check("the rendered page carries it: the Findings title's title attribute, the option's", 'title="W9 · StackRox deploy-time policy: Secure Shell (ssh) Port Exposed">W9 Secure Shell (ssh) Port Exposed: 1 workload in 1 namespace</span>' in html
      and '<option value="W9" title="W9 · StackRox deploy-time policy: Secure Shell (ssh) Port Exposed">' in html)
html = client.post("/load_tab", json={"report_type": "mustgather", "tab": "audit", "directory": AUD}).get_json().get("html", "")
check("/load_tab audit: the Security section on the shared pieces (a fold, the shared table, badges, a button per check with its filters), the id's hover text, and the page takes a preset of filters",
      'id="audit-security"' in html and '<details class="ui-details' in html and html.count("data-audit-preset=") == 10 and 'data-audit-preset="filters=check=L1&amp;resource=pods%2Fexec"' in html
      and '<td title="L1 · StackRox audit-log policy: Kubernetes Actions: Exec into Pod">L1</td>' in html and "window.diagFilters = { applyQuery: applyPreset }" in html and MARKER not in html, html[:200])
check("ACS: without its namespace in the gather H1-H3 are not listed and one line says ACS was not found in this must-gather (not 'not installed')", sec_checks.acs(G1) == [] and sec_checks.acs_note(G1)["title"] == "ACS not found in this must-gather: H1, H2, H3 not judged"
      and "namespaces/stackrox" in sec_checks.acs_note(G1)["detail"] and not [r for r in sec_checks.evaluate(G1) if r["id"][0] == "H"])
ACS = gather("must-gather.local.1000000009")


def acs_pod(name, owner, ready=True):
    return dict(pod(name, owner, {"app": owner[1]}, account=owner[1], status={"conditions": [{"type": "Ready", "status": "True" if ready else "False"}], "containerStatuses": [{"name": "app", "restartCount": 0, "state": {"running": {}}}]}),
                metadata={"name": name, "namespace": "stackrox", "ownerReferences": [{"kind": owner[0], "name": owner[1], "controller": True}]})


write(ACS, "namespaces/stackrox/core/pods.yaml", items("Pod", [acs_pod("sensor-1", ("Deployment", "sensor")), acs_pod("collector-a", ("DaemonSet", "collector"), ready=False), acs_pod("collector-b", ("DaemonSet", "collector"))]))
write(ACS, "namespaces/stackrox/pods/collector-a/collector/collector/logs/current.log", "2026-10-12T13:00:00Z stderr F [WARNING] Missing BPF tracepoint support.\n")
write(ACS, "namespaces/stackrox/pods/scanner-v4-matcher-1/matcher/matcher/logs/current.log", "2026-10-12T13:00:00Z stdout F all good\n")
res = by_id(sec_checks.acs(ACS))
check("ACS in the gather: a collector pod not ready and no admission control (H1), the collector's log says it cannot trace (H2), the scanner's log is clean (H3 passes); no line says ACS was not found",
      sorted(f"{i['name']}: {i['what']}" for i in res["H1"]["items"]) == ["admission-control: not found in the namespace", "collector: 1 of 2 pods ready"] and [i["name"] for i in res["H2"]["items"]] == ["collector-a"]
      and res["H3"]["verdict"] == "pass" and sec_checks.acs_note(ACS) is None and len([r for r in sec_checks.evaluate(ACS) if r["id"][0] == "H"]) == 3, res["H1"]["items"])

# ---------------------------------------------------------------- 8. the pages
reg = log_viewer.PARSERS["mustgather"]["security"]
LABELS = {"sec_checks": "Security Checks", "sec_workloads": "Workload Security", "sec_network": "Network Exposure", "sec_auth": "Authentication", "sec_apiserver": "API Server & Encryption", "sec_images": "Image Policy",
          "sec_admission": "SCC & Admission", "sec_secrets": "Secrets & Config", "sec_rbac": "RBAC", "sec_nodes": "Node Configuration"}
check("the registry: the security pages lead the Security group, before the tracked issues, the CSRs and the TLS secrets, each on its own parser",
      list(reg["sub_tabs"]) == list(LABELS) + ["sec_tracked", "csr", "tls_secrets"] and all(reg["sub_tabs"][k]["label"] == v and reg["sub_tabs"][k]["module"] == f"parsers.mustgather.{k}" for k, v in LABELS.items()) and sc.AREAS["sec_images"] == "Image Policy")
check("every page's template is the two lines over the shared kinds page: no template, style or script of its own",
      all(open(os.path.join(BACKEND, "templates", "tabs", f"mustgather_{k}.html"), encoding="utf-8").read().split("\n", 1)[1] == '{% import "tabs/_kinds.html" as kinds %}\n{{ kinds.page(data, findings) }}\n' for k in LABELS))
check("a deep link by a page's own id resolves to the Security group", all(log_viewer._resolve_tab("mustgather", k, None) == ("security", k) for k in LABELS))
tabs = client.post("/get_tabs", json={"report_type": "mustgather", "directory": BAD}).get_json()["tabs"]
check("/get_tabs lists them under Security & Certificates", [s["label"] for t in tabs if t["tab_name"] == "security" for s in t["sub_tabs"]] == list(LABELS.values()) + ["Tracked Issues", "Certificate Signing Requests", "TLS Secret Expiration"])
for key in LABELS:
    html = client.post("/load_tab", json={"report_type": "mustgather", "tab": "security", "sub_tab": key, "directory": BAD}).get_json().get("html", "")
    namespaced = key == "sec_workloads"
    check(f"/load_tab {key}: on the shared pieces - the Findings strip, the filter bar with the search field and the page's own selects, the shared table, pager and detail page"
          + (", the Namespace column and the shared Namespaces select" if namespaced else ", the checks by ID") + "; what a must-gather cannot show is on the page",
          'class="ui-findings"' in html and "data-ui-search" in html and '<table class="ui-table">' in html and 'class="ui-pager"' in html and 'id="kindDetail"' in html and "K.page(view, {" in html
          and ('id="kindNamespaceFilter"' in html) == namespaced and 'data-kind-facet="severity"' in html and ('data-kind-facet="check"' in html) == namespaced and ('data-kind-facet="result"' in html) != namespaced
          and (">ID <i" in html) != namespaced and "A must-gather cannot show: image vulnerabilities, running processes, live network traffic, most of RBAC (only the bindings its operators reference), service accounts, namespaces that were not collected" in html
          and "NOT_EVALUATED" not in html, html[:300])
allc = sec_checks.parse(BAD)
check("Security Checks lists every check once with the page that shows it; the detail links there; the Findings start with the report's counts",
      len(allc[""]) == 119 and allc[""]["B3"]["_row"]["area"] == "API Server & Encryption" and allc[""]["G2"]["_row"]["area"] == "Cluster" and allc[""]["L1"]["_row"]["area"] == "Audit"
      and allc[""]["B3"]["_detail"]["summary"][1][0] == "Shown on" and allc[""]["B3"]["_detail"]["summary"][1][1]["link"]["sub_tab"] == "sec_apiserver"
      and allc[""]["G2"]["_detail"]["actions"][0] == {"label": "Open nodes", "tab": "compute", "sub_tab": "nodes", "query": "", "title": "Open nodes"}
      and any(f["title"].startswith("119 of 122 checks answered: ") and "55 of the 89 StackRox policies need image scans or runtime monitoring" in f["detail"] for f in sec_checks.findings(BAD)), [f["title"] for f in sec_checks.findings(BAD) if "answered" in f["title"]])
g = security.parse(BAD)
check("the group page sums the pages' Findings, each named by its page and linked to it, and counts the checks: violated by severity, passed, not judged",
      ("bad", "API Server & Encryption: B3 Weak TLS: 2 found") in titles(g["findings"]) and ("bad", "Cluster: G2 Node unhealthy: 2 found") in titles(g["findings"])
      and all(f["link"]["tab"] == "security" for f in g["findings"] if f["severity"] in ("bad", "warn") and f["title"].split(":")[0] in LABELS.values())
      and next(f for f in g["findings"] if f["title"].startswith("API Server & Encryption: B3"))["link"]["sub_tab"] == "sec_apiserver" and next(f for f in g["findings"] if f["title"].startswith("Cluster: G2"))["link"]["sub_tab"] == "sec_checks"
      and g["checks"]["total"] == 119 and g["checks"]["catalogue"] == 122 and g["checks"]["violation"] + g["checks"]["pass"] + g["checks"]["missing"] + g["checks"]["other"] + g["checks"]["optional"] == 119
      and g["checks"]["Critical"] == 2 and g["checks"]["namespaces"] == ["shop"], (g["checks"], titles(g["findings"])[:5]))
check("the group page says once what a must-gather cannot show, names the 55 StackRox policies it cannot answer, and keeps the certificates' and CSRs' summary",
      sum(1 for f in g["findings"] if f["title"].startswith("A must-gather cannot show")) == 1 and g["limits"].startswith("A must-gather cannot show: image vulnerabilities") and len(g["not_possible"]) == 55
      and g["stackrox"] == {"version": "5.0.1", "total": 89, "answered": 34} and g["csr"]["counts"]["Pending"] == 1 and "tls" in g and "needs_attention" in g)
html = client.post("/load_tab", json={"report_type": "mustgather", "tab": "security", "directory": BAD}).get_json().get("html", "")
check("/load_tab security: the Findings strip, the shared status cards with the counts, the note of what cannot be checked, the buttons to the pages, the policies a must-gather cannot answer",
      'class="ui-findings"' in html and 'id="securityChecksSummary"' in html and 'class="ui-grid ui-grid-4"' in html and 'data-card="violations"' in html and 'class="ui-note"' in html and "a clean result here is not a secure cluster" in html.replace("A clean", "a clean")
      and 'data-sub-tab="sec_checks"' in html and "Cryptocurrency Mining Process Execution" in html and "diagnosticsOpenTab('security', 'tls_secrets')" in html and "NOT_EVALUATED" not in html, html[:300])
html = client.post("/load_tab", json={"report_type": "mustgather", "tab": "security", "directory": EMPTY}).get_json().get("html", "")
check("/load_tab security over the empty gather: no check passed is shown as passed - the Not judged card counts them", 'data-card="missing"' in html and ">114<" in html.replace(" ", "").replace("\n", "") and "ACS not found in this must-gather" in html, html[html.find('data-card="missing"'):][:400])

# ---------------------------------------------------------------- 9. the synthetic gather and its quiet variant
out = os.path.join(WORK, "mock")
gen = subprocess.run([sys.executable, os.path.join(mock, "generate.py"), "--out", out, "--no-archives"], capture_output=True, text=True)
check("the synthetic gathers build", gen.returncode == 0, gen.stderr[-300:])
if gen.returncode == 0:
    MG, QUIET = os.path.join(out, "must-gather.local.1234567890"), os.path.join(out, "must-gather.local.9876543210")
    res, quiet = by_id(sec_checks.evaluate(MG)), by_id(sec_checks.evaluate(QUIET))
    PLANTED = ["W1", "W3", "X1", "W5", "W6", "W7", "W8", "W9", "W10", "X2", "W11", "W12", "W16", "X3", "W17", "W20", "C6", "X4", "W22", "F1", "F2", "F3", "E1", "E2", "E3", "F6", "G5", "A3", "A4", "A5", "B2", "B3", "B4", "B5",
               "C1", "C2", "C3", "C4", "D4", "D5", "A6", "A7", "F4", "F5", "G1", "G2", "G3", "E4"]
    check("the synthetic gather trips every check it plants", [c for c in PLANTED if res[c]["verdict"] != "violation"] == [], [(c, res[c]["verdict"]) for c in PLANTED if res[c]["verdict"] != "violation"])
    check("... and shows what a missing input looks like: the Secrets of kube-system (A1), the APIServices (G4), ACS (not listed)", res["A1"]["verdict"] == "missing" and res["G4"]["verdict"] == "missing" and "H1" not in res and len(res) == 119)
    legacy = [w for w in sec_workloads.inventory(MG)["workloads"] if w["ns"] == "sec-demo"]
    check("sec-demo: four workloads from six pods - the DaemonSet's three pods are one row, the Deployment whose ReplicaSet is not in the gather is found by its pod, the one scaled to zero is judged by its template; frontend passes every check",
          [(w["kind"], w["name"], w["pods"], w["from"]) for w in legacy] == [("DaemonSet", "node-agent", 3, "pod"), ("Deployment", "frontend", 1, "pod"), ("Deployment", "legacy-admin", 1, "pod"), ("Deployment", "sec-report", 0, "template")]
          and next(w for w in legacy if w["name"] == "frontend")["findings"] == [] and len({f[0] for w in legacy if w["name"] == "legacy-admin" for f in w["findings"]}) >= 20, [(w["kind"], w["name"], w["pods"], w["from"]) for w in legacy])
    blob = json.dumps({k: m.parse(MG) for k, m in PAGES.items()}) + json.dumps({k: m.findings(MG) for k, m in PAGES.items()}) + json.dumps(security.parse(MG))
    check("the planted environment values and the ConfigMap placeholders of the synthetic gather are on no Security page", mock_security.ENV_MARKER not in blob and mock_security.TOKEN_MARKER not in blob and "PLACEHOLDER-not-a-real" not in blob and "DB_PASSWORD" in blob)
    CONFIG = ["F1", "F2", "F3", "E1", "E2", "G5", "A2", "A3", "A4", "A5", "B1", "B2", "B3", "B4", "B5", "C1", "C2", "C3", "C4", "D3", "D4", "D5", "A6", "A7", "F4", "F5", "D6", "G1", "G2", "G3", "E4", "W1", "W3", "X1", "W6", "W7", "W8", "W9", "W10",
              "X2", "W11", "W12", "W16", "X3", "W20", "C6", "X4", "W22", "W26", "W27"]
    check("the quiet gather: every configuration check passes and no planted workload finding is left (its older workloads still lack a securityContext: W2, W18, W19 stay)", [c for c in CONFIG if quiet[c]["verdict"] != "pass"] == [],
          [(c, quiet[c]["verdict"], quiet[c]["items"][:1]) for c in CONFIG if quiet[c]["verdict"] != "pass"])
    check("both gathers render every Security page without an error", all(client.post("/load_tab", json={"report_type": "mustgather", "tab": "security", "sub_tab": k, "directory": d}).status_code == 200 for k in LABELS for d in (MG, QUIET))
          and client.post("/load_tab", json={"report_type": "mustgather", "tab": "security", "directory": QUIET}).status_code == 200)

shutil.rmtree(WORK, ignore_errors=True)
print(f"\n{FAILED} check(s) failed" if FAILED else "\nAll checks passed")
sys.exit(1 if FAILED else 0)
