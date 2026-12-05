#!/usr/bin/env python3
"""The ConfigMaps of a must-gather (backend/parsers/mustgather/configmap.py, Workloads > Config Map) and the
/mustgather_configmap route behind the detail's two buttons.

Over the synthetic gather (tests/fixtures/diagnostics-mock, generate.py): the records of both layouts (the
ConfigMapList of a namespace, the one-object file under kube-system/configmaps) with their key counts, sizes and
creation times; each record carries what every Workloads page's record carries - the object (`raw`) and its
`_detail` - so the detail opens from the page's own data; that object is masked: the two credential-like keys of
the planted payments-config are "•••• (N bytes)" (the audit pages' convention) in data, in the key list and in
the last-applied-configuration annotation, binaryData is its size only, so no credential and no binary is in
what parse() returns (the page's HTML reads it); ai_context() - what /get_tab_data gives - has no value at all;
detail_of(): the same record with whole values, the credential-like ones only for reveal=True; the Findings; the
Workloads group page; Used by: the deployment and the pod that read payments-config, the pod whose service account
volume projects the CA bundle, each with how it reads it.

Over gathers built here (made-up names, documentation addresses only): both per-object layouts, the dedupe of an
object that is in the list and in a file of its own, a PEM private key under an innocent key name, a value cut
at INLINE_MAX for the page and whole from the route, cut at VALUE_MAX there, a file over MAX_FILE_BYTES and a
symlink out of the gather refused and named, an unreadable file, an empty list, a gather without config maps, a
namespace name an object states that points out of the gather; Used by over every way a pod spec reads a config
map (a volume, a projected volume, envFrom, an env key - in a container and an init container), the four workload
kinds before the pods, an old ReplicaSet left out, another namespace's and a secret's same name not counted, the
bounds (pod manifests read per namespace, users and ways listed), a pod file that is a link out of the gather.

The route: 400 without a name, 404 for an unknown one, the shared directory containment, masked by default, the
values only with "reveal": true; the tab is registered under Workloads.

Run with the backend venv's Python: backend/venv/bin/python tests/mustgather_configmap.test.py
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

from parsers.mustgather import _objects, audit_bodies, configmap, statefulset, workloads  # noqa: E402

FAILED = 0

# A PEM private-key block for the masking checks. Its BEGIN / END lines are put together here, never written
# out: no tracked file may hold that marker (scripts/privacy-scan.sh), and the value the parser is given is the
# real shape all the same.
_PEM_KEY_WORDS = " ".join(("PRIVATE", "KEY"))
def pem_key_line(edge, kind=""):
    return "-----%s %s%s-----" % (edge, kind + " " if kind else "", _PEM_KEY_WORDS)


def check(name, ok, info=""):
    global FAILED
    print(f"{'PASS' if ok else 'FAIL'}: {name}" + (f" | {str(info)[:500]}" if not ok and info else ""))
    if not ok:
        FAILED += 1


WORK = tempfile.mkdtemp(prefix="mg-configmap-")
gen = subprocess.run([sys.executable, os.path.join(HERE, "fixtures", "diagnostics-mock", "generate.py"), "--out", WORK, "--no-archives"], capture_output=True, text=True)
check("the synthetic gather generates", gen.returncode == 0, gen.stderr[-300:])
GATHER = os.path.join(WORK, "must-gather.local.1234567890")
PASSWORD = "PLACEHOLDER-not-a-real-password"
TOKEN = "PLACEHOLDER-not-a-real-token"
LAST = "kubectl.kubernetes.io/last-applied-configuration"

# ---------------------------------------------------------------- the list's records
data = configmap.parse(GATHER)
rows = {f"{r['namespace']}/{r['name']}": r for r in data["configmaps"]}
check("parse: the four planted config maps, from the list files and from kube-system's one-object file, sorted by namespace and name",
      list(rows) == ["kube-system/cluster-config-v1", "openshift-etcd/etcd-endpoints", "payments-demo/kube-root-ca.crt", "payments-demo/payments-config"] and data["total"] == 4 and data["namespaces"] == 3 and data["duplicates"] == 0 and data["_unreadable"] == [], list(rows))
pc = rows.get("payments-demo/payments-config", {})
check("a record: the key count (data and binary), the key names, the size, the creation time and the age at the gather, the file it came from",
      pc.get("keys") == 6 and pc.get("data_keys") == 5 and pc.get("binary_keys") == 1 and pc.get("key_names") == ["LOG_LEVEL", "UPSTREAM_URL", "api-token", "application.yaml", "db_password", "logo.png"]
      and pc.get("size") == 279 and pc.get("size_human") == "279 B" and pc.get("created") == "2026-10-03T14:40:12Z" and pc.get("age") == "9 d" and pc.get("age_seconds") == 9 * 86400
      and pc.get("masked") == 2 and pc.get("file") == "namespaces/payments-demo/core/configmaps.yaml", {k: v for k, v in pc.items() if k not in ("raw", "_detail")})
check("the one-object layout: kube-system/configmaps/cluster-config-v1.yaml is a record with its file", rows["kube-system/cluster-config-v1"]["file"] == "namespaces/kube-system/configmaps/cluster-config-v1.yaml" and rows["kube-system/cluster-config-v1"]["key_names"] == ["install-config"])
ss = statefulset.parse(GATHER)["payments-demo"]["postgres-demo"]
check("a record carries what a Stateful Set's does - the object and its _detail with the same shared keys - so the page opens its detail the same way, from its own data",
      isinstance(pc.get("raw"), dict) and pc["raw"]["kind"] == "ConfigMap" and isinstance(pc.get("_detail"), dict) and set(ss["_detail"]) <= set(pc["_detail"]) and {"findings", "events", "ownership", "owner", "labels"} <= set(pc["_detail"]), sorted(set(ss["_detail"]) - set(pc.get("_detail", {}))))
dumped = json.dumps(data, ensure_ascii=False)
check("parse() carries no credential and no binary: the two placeholders and the base64 of the binary key are nowhere in it (the page's HTML reads this)", PASSWORD not in dumped and TOKEN not in dumped and "iVBORw0KGgo" not in dumped)
ctx = configmap.ai_context(data)
ctx_dump = json.dumps(ctx, ensure_ascii=False)
check("ai_context(): the rows as the list shows them, without the objects - no value of any config map, masked or not",
      ctx["total"] == 4 and [r["name"] for r in ctx["configmaps"]] == [r["name"] for r in data["configmaps"]] and set(ctx["configmaps"][0]) == set(configmap.ROW_FIELDS) and "raw" not in ctx_dump and "ledger-export" not in ctx_dump
      and "BEGIN CERTIFICATE" not in ctx_dump and "baseDomain" not in ctx_dump and "••••" not in ctx_dump and "raw" in data["configmaps"][0], ctx_dump[:300])
f = configmap.findings(GATHER)
check("Findings: the config maps with credential-like keys (info, named), the count; nothing bad or good",
      [x["severity"] for x in f] == ["info", "info"] and f[0]["title"] == "1 config map with credential-like keys" and "payments-demo/payments-config" in f[0]["detail"] and f[1]["title"] == "4 config maps in 3 namespaces", f)
group = workloads.parse(GATHER)["findings"]
check("the Workloads group page sums the Config Map findings with the others (prefixed 'configmap: ')", any(x["title"] == "configmap: 4 config maps in 3 namespaces" for x in group) and any(x["title"].startswith("pod: ") for x in group))

# ---------------------------------------------------------------- the detail's record, masked (the page's own data)
d = pc["_detail"]
obj = pc["raw"]
keys = {k["key"]: k for k in d["keys"]}
check("the record's object: the metadata as collected (uid, resource version, labels, the owner, managedFields)",
      obj["metadata"]["uid"].startswith("000000da-") and obj["metadata"]["resourceVersion"] == "100218" and obj["metadata"]["labels"] == {"app": "payments-api", "app.kubernetes.io/part-of": "payments"}
      and obj["metadata"]["ownerReferences"][0]["name"] == "payments-api" and len(obj["metadata"]["managedFields"]) == 2 and obj["kind"] == "ConfigMap")
check("_detail: the labels, the owners, the annotations as the summary shows them (the last-applied-configuration one as its size)",
      d["labels"] == {"app": "payments-api", "app.kubernetes.io/part-of": "payments"} and d["owners"] == [{"kind": "Deployment", "name": "payments-api", "controller": True}] and d["owner"]["name"] == "payments-api"
      and d["annotations"]["example.com/config-revision"] == "7" and d["annotations"][LAST].endswith(", in the JSON below)"), d.get("annotations"))
check("_detail: the keys sorted, data first, then binaryData; a key record describes its value and does not repeat it (the value is in the object, once)", not any("value" in k for k in d["keys"]) and [k["key"] for k in d["keys"]] == ["LOG_LEVEL", "UPSTREAM_URL", "api-token", "application.yaml", "db_password", "logo.png"])
check("a plain value as it is, with its size and one line", obj["data"]["LOG_LEVEL"] == "info" and keys["LOG_LEVEL"]["size"] == 4 and keys["LOG_LEVEL"]["lines"] == 1 and not keys["LOG_LEVEL"]["masked"] and obj["data"]["UPSTREAM_URL"] == "https://api.example.com/v1")
check("a multi-line value whole, its lines counted", obj["data"]["application.yaml"].startswith("server:\n  port: 8080\n") and obj["data"]["application.yaml"].endswith("ledger-export: false\n") and keys["application.yaml"]["lines"] == 7 and not keys["application.yaml"]["truncated"])
check("the values under credential-like keys are masked as the audit pages mask them ('•••• (N bytes)')",
      obj["data"]["db_password"] == audit_bodies.masked(PASSWORD) == "•••• (31 bytes)" and keys["db_password"]["masked"] and keys["db_password"]["credential"] and obj["data"]["api-token"] == "•••• (28 bytes)" and d["masked"] == 2 and d["credential"] == 2 and d["revealed"] is False and d["cut"] == 0)
check("binaryData is its decoded size only, never a value", keys["logo.png"]["kind"] == "binaryData" and "value" not in keys["logo.png"] and keys["logo.png"]["size"] == 70 and keys["logo.png"]["size_human"] == "70 B")
applied = json.loads(obj["metadata"]["annotations"][LAST])
check("the object for the JSON viewer: the same masks under data, the plain values kept, binaryData as sizes, the last-applied copy masked by the same rule",
      obj["data"]["db_password"] == "•••• (31 bytes)" and obj["data"]["api-token"] == "•••• (28 bytes)" and obj["data"]["LOG_LEVEL"] == "info" and obj["data"]["application.yaml"].startswith("server:") and obj["binaryData"] == {"logo.png": "(binary, 70 B)"}
      and applied["data"]["db_password"] == "•••• (31 bytes)" and applied["data"]["LOG_LEVEL"] == "info", obj.get("data"))
check("the Findings of the config map name the masked keys and the person's edit shortly before the gather; the field ownership newest first",
      any(x["title"] == "2 values masked" and "api-token, db_password" in x["detail"] for x in d["findings"]) and any(x["title"].startswith("Edited by kubectl-edit 20 min before the gather") for x in d["findings"]) and d["ownership"]["total"] == 2 and d["ownership"]["entries"][0]["manager"] == "kubectl-edit", d["findings"])
ca = rows["payments-demo/kube-root-ca.crt"]
check("a CA bundle (ca.crt) is shown: a certificate under a key that is not credential-like is not masked", ca["raw"]["data"]["ca.crt"].startswith("-----BEGIN CERTIFICATE-----") and ca["_detail"]["masked"] == 0 and ca["_detail"]["owners"] == [])
one = rows["kube-system/cluster-config-v1"]
check("the one-object file's record: the install-config, multi-line", one["_detail"]["keys"][0]["key"] == "install-config" and "networkType: OVNKubernetes" in one["raw"]["data"]["install-config"] and one["_detail"]["keys"][0]["lines"] > 10)

# ---------------------------------------------------------------- Used by (the page's own data)
API_POD = "payments-api-5f6d7c8b9-uvwxy"
check("Used by: the deployment whose pod template reads the config map, then the pod, each with how (projected volume, envFrom, volume, env key); the namespace the links use",
      d["used_by"] == {"namespace": "payments-demo", "total": 2, "pods_unread": 0, "items": [
          {"kind": "Deployment", "name": "payments-api", "uses": ["projected volume settings", "envFrom (api)"]},
          {"kind": "Pod", "name": API_POD, "uses": ["volume config", "env LOG_LEVEL (api): key LOG_LEVEL"]}]}, d["used_by"])
check("Used by: the CA bundle by the pod whose service account volume projects it; a config map nothing reads has an empty list",
      ca["_detail"]["used_by"]["items"] == [{"kind": "Pod", "name": API_POD, "uses": ["projected volume kube-api-access-x1y2z"]}]
      and one["_detail"]["used_by"] == {"namespace": "kube-system", "items": [], "total": 0, "pods_unread": 0}, (ca["_detail"]["used_by"], one["_detail"]["used_by"]))
check("Used by names only: no value of the config map and nothing of the pod but its name is in it", PASSWORD not in json.dumps(d["used_by"]) and "image" not in json.dumps(d["used_by"]))

# ---------------------------------------------------------------- the route's record: masked, revealed
m = configmap.detail_of(GATHER, "payments-demo", "payments-config")
check("detail_of (masked): the record of the page again - the same object, the same keys - with its name and namespace; the placeholders nowhere",
      m is not None and m["namespace"] == "payments-demo" and m["name"] == "payments-config" and m["raw"] == obj and m["_detail"]["keys"] == d["keys"] and PASSWORD not in json.dumps(m, ensure_ascii=False) and TOKEN not in json.dumps(m, ensure_ascii=False))
r = configmap.detail_of(GATHER, "payments-demo", "payments-config", reveal=True)
rk = {k["key"]: k for k in r["_detail"]["keys"]}
check("reveal=True: the values under the credential-like keys, in the keys, the object and the last-applied copy; still flagged credential-like, nothing masked",
      r["raw"]["data"]["db_password"] == PASSWORD and r["raw"]["data"]["api-token"] == TOKEN and rk["db_password"]["credential"] and not rk["db_password"]["masked"] and r["_detail"]["masked"] == 0 and r["_detail"]["credential"] == 2 and r["_detail"]["revealed"] is True
      and r["raw"]["data"]["db_password"] == PASSWORD and PASSWORD in r["raw"]["metadata"]["annotations"][LAST] and not any(x["title"].endswith("masked") for x in r["_detail"]["findings"]))
check("reveal=True: binaryData stays a size", "value" not in rk["logo.png"] and r["raw"]["binaryData"] == {"logo.png": "(binary, 70 B)"} and "iVBORw0KGgo" not in json.dumps(r))
check("a second read gives the masked answer again (reveal is per request; neither the cached file nor the page's record is changed by it)",
      configmap.detail_of(GATHER, "payments-demo", "payments-config")["raw"]["data"]["db_password"] == "•••• (31 bytes)" and pc["raw"]["data"]["db_password"] == "•••• (31 bytes)")
check("an unknown config map, an unknown namespace, an empty or non-text name: None, never an error",
      configmap.detail_of(GATHER, "payments-demo", "nope") is None and configmap.detail_of(GATHER, "nope", "payments-config") is None and configmap.detail_of(GATHER, "", "x") is None and configmap.detail_of(GATHER, None, None) is None
      and configmap.detail_of(GATHER, "../payments-demo", "payments-config") is None and configmap.detail_of(GATHER, "payments-demo", "../core/configmaps") is None)
check("is_credential: the audit pages' key rule, plus a PEM private key under any key name",
      configmap.is_credential("db_password") and configmap.is_credential("api-token") and configmap.is_credential("tls.key", "x") is False and configmap.is_credential("ssh-private") and not configmap.is_credential("LOG_LEVEL", "info")
      and not configmap.is_credential("ca.crt", "-----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----") and configmap.is_credential("bundle.pem", pem_key_line("BEGIN", "RSA") + "\nAAAA") and configmap.is_credential("id", pem_key_line("BEGIN") + "\nAAAA"))


# ---------------------------------------------------------------- gathers built here
def gather(name):
    root = os.path.join(WORK, name)
    os.makedirs(os.path.join(root, "namespaces"), exist_ok=True)
    with open(os.path.join(root, "timestamp"), "w") as fh:
        fh.write("2026-10-12 14:40:12.000000000 +0000 UTC m=+0.1\n")
    return root


def put(root, rel, text):
    path = os.path.join(root, rel)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as fh:
        fh.write(text)
    return path


def cm(name, ns, data="  mode: demo\n", extra=""):
    return f"apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: {name}\n  namespace: {ns}\n  creationTimestamp: \"2026-10-11T14:40:12Z\"\n{extra}data:\n{data}"


def cm_list(*items):
    return "apiVersion: v1\nkind: ConfigMapList\nitems:\n" + "".join("- " + it.replace("\n", "\n  ").rstrip(" ") for it in items)


def record(result, name):
    return [x for x in result["configmaps"] if x["name"] == name][0]


G2 = gather("layouts")
put(G2, "namespaces/shop-demo/core/configmaps.yaml", cm_list(cm("shop-settings", "shop-demo", "  mode: list-copy\n"), cm("shop-routes", "shop-demo", "  upstream: https://shop.example.com\n  gateway: 192.0.2.10\n")))
put(G2, "namespaces/shop-demo/core/configmaps/shop-settings.yaml", cm("shop-settings", "shop-demo", "  mode: file-copy\n"))
put(G2, "namespaces/shop-demo/core/configmaps/shop-extra.yaml", cm("shop-extra", "shop-demo", "  note: per-object under core\n"))
put(G2, "namespaces/shop-demo/configmaps/shop-legacy.yaml", cm("shop-legacy", "shop-demo", "  note: per-object under the namespace\n"))
put(G2, "namespaces/shop-demo/configmaps/shop-routes.yaml", cm("shop-routes", "shop-demo", "  upstream: https://shop.example.com\n"))
put(G2, "namespaces/shop-demo/core/events.yaml", "apiVersion: v1\nkind: EventList\nitems:\n- apiVersion: v1\n  kind: Event\n  type: Normal\n  reason: Updated\n  message: config map shop-extra updated\n  count: 1\n  lastTimestamp: \"2026-10-12T14:30:12Z\"\n  involvedObject:\n    kind: ConfigMap\n    name: shop-extra\n    namespace: shop-demo\n  metadata:\n    name: shop-extra.1\n    namespace: shop-demo\n")
put(G2, "namespaces/keys-demo/core/configmaps.yaml", cm_list(
    cm("signing", "keys-demo", "  bundle.pem: |\n    " + pem_key_line("BEGIN", "RSA") + "\n    UExBQ0VIT0xERVI=\n    " + pem_key_line("END", "RSA") + "\n  notes: plain\n"),
    cm("long", "keys-demo", "  blob: " + "x" * (configmap.INLINE_MAX + 500) + "\n  short: here\n"),
    cm("big", "keys-demo", "  blob: " + "x" * (configmap.VALUE_MAX + 500) + "\n"),
    cm("annotated", "keys-demo", "  a: b\n", extra="  annotations:\n    example.com/api-token: PLACEHOLDER-annotation-token\n    example.com/owner: team-demo\n"),
    "apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: empty\n  namespace: keys-demo\n",
    "apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: frozen\n  namespace: keys-demo\nimmutable: true\ndata:\n  port: 8080\n  flag: true\n"))
put(G2, "namespaces/empty-demo/core/configmaps.yaml", "apiVersion: v1\nkind: ConfigMapList\nitems: []\n")
put(G2, "namespaces/broken-demo/core/configmaps.yaml", "apiVersion: v1\nitems:\n  - name: [unclosed\n")
d2 = configmap.parse(G2)
names = [f"{x['namespace']}/{x['name']}" for x in d2["configmaps"]]
check("all three layouts are read: the list, core/configmaps/<name>.yaml and configmaps/<name>.yaml", {"shop-demo/shop-settings", "shop-demo/shop-routes", "shop-demo/shop-extra", "shop-demo/shop-legacy"} <= set(names), names)
check("an object in the list and in a file of its own is one record (the list's copy), the copies counted", names.count("shop-demo/shop-settings") == 1 and names.count("shop-demo/shop-routes") == 1 and d2["duplicates"] == 2
      and record(d2, "shop-settings")["raw"]["data"]["mode"] == "list-copy" and record(d2, "shop-settings")["file"] == "namespaces/shop-demo/core/configmaps.yaml", d2["duplicates"])
check("the events that name a config map are in its record (the namespace's events.yaml)", [e["reason"] for e in record(d2, "shop-extra")["_detail"]["events"]] == ["Updated"] and record(d2, "shop-legacy")["_detail"]["events"] == [], record(d2, "shop-extra")["_detail"]["events"])
check("an empty list is an empty namespace, a broken file is named with a readable reason (never the exception text) and the rest still lists",
      d2["_unreadable"] == [{"file": "namespaces/broken-demo/core/configmaps.yaml", "reason": d2["_unreadable"][0]["reason"], "error": d2["_unreadable"][0]["reason"]}] and d2["_unreadable"][0]["reason"].startswith("not valid YAML")
      and any(x["severity"] == "warn" and x["title"] == "1 config map file could not be read" for x in configmap.findings(G2)), d2["_unreadable"])
sig = record(d2, "signing")
sk = {k["key"]: k for k in sig["_detail"]["keys"]}
check("a PEM private key under an innocent key name is masked, the key beside it is not; the key is nowhere in what parse() returns", sk["bundle.pem"]["masked"] and sig["raw"]["data"]["bundle.pem"].startswith("••••") and "PRIVATE KEY" not in json.dumps(d2) and sig["raw"]["data"]["notes"] == "plain"
      and "PRIVATE KEY" in configmap.detail_of(G2, "keys-demo", "signing", reveal=True)["raw"]["data"]["bundle.pem"] and sig["masked"] == 1)
lng = record(d2, "long")
lk = {k["key"]: k for k in lng["_detail"]["keys"]}
whole = configmap.detail_of(G2, "keys-demo", "long")
check("a value over INLINE_MAX is cut in the page's record (its beginning, flagged, the whole size stated, a finding says so); the route gives it whole",
      lng["raw"]["data"]["blob"].startswith("x" * configmap.INLINE_MAX + "\n… (cut for the page") and lk["blob"]["truncated"] and lk["blob"]["size"] == configmap.INLINE_MAX + 500 and lng["raw"]["data"]["short"] == "here" and lng["_detail"]["cut"] == 1 and "cut for the page" in lng["raw"]["data"]["blob"]
      and len(lng["raw"]["data"]["blob"]) < configmap.INLINE_MAX + 100 and any(x["title"] == "1 value cut for the page" for x in lng["_detail"]["findings"])
      and whole["raw"]["data"]["blob"] == "x" * (configmap.INLINE_MAX + 500) and not whole["_detail"]["keys"][0]["truncated"] and whole["_detail"]["cut"] == 0 and len(whole["raw"]["data"]["blob"]) == configmap.INLINE_MAX + 500)
big = configmap.detail_of(G2, "keys-demo", "big")
check("the route cuts a value over VALUE_MAX: the first VALUE_MAX characters, flagged, the whole size stated",
      big["raw"]["data"]["blob"].startswith("x" * configmap.VALUE_MAX + "\n… (cut for the page") and big["_detail"]["keys"][0]["truncated"] and big["_detail"]["keys"][0]["size"] == configmap.VALUE_MAX + 500 and "cut for the page" in big["raw"]["data"]["blob"] and big["_detail"]["cut"] == 1)
check("the page's data stays small beside the gather: the two long values are cut in it", len(json.dumps(d2)) < 6 * configmap.INLINE_MAX + 60000, len(json.dumps(d2)))
ann = record(d2, "annotated")
check("an annotation under a credential-like key is masked in the summary and the object, shown on reveal; the others are not touched",
      ann["_detail"]["annotations"]["example.com/api-token"].startswith("••••") and ann["raw"]["metadata"]["annotations"]["example.com/api-token"].startswith("••••") and ann["_detail"]["annotations"]["example.com/owner"] == "team-demo"
      and "PLACEHOLDER-annotation-token" not in json.dumps(d2) and configmap.detail_of(G2, "keys-demo", "annotated", reveal=True)["raw"]["metadata"]["annotations"]["example.com/api-token"] == "PLACEHOLDER-annotation-token")
emp = record(d2, "empty")
fro = record(d2, "frozen")
check("a config map without data: no keys, a finding says so; an immutable one with non-text values (a number, a boolean) reads as text",
      emp["_detail"]["keys"] == [] and "data" not in emp["raw"] and any(x["title"] == "The config map holds no data" for x in emp["_detail"]["findings"]) and fro["immutable"] is True and fro["raw"]["data"] == {"flag": "True", "port": "8080"})

# the read limits: a file over MAX_FILE_BYTES, a link out of the gather
G3 = gather("limits")
put(G3, "namespaces/app-demo/core/configmaps.yaml", cm_list(cm("kept", "app-demo")))
put(G3, "namespaces/huge-demo/core/configmaps.yaml", cm_list(cm("huge", "huge-demo", "  blob: " + "y" * 4096 + "\n")))
OUTSIDE = os.path.join(WORK, "outside")
os.makedirs(OUTSIDE)
secret_outside = put(OUTSIDE, "configmaps.yaml", cm_list(cm("outside", "link-demo", "  where: outside-the-gather\n")))
os.makedirs(os.path.join(G3, "namespaces", "link-demo", "core"))
os.symlink(secret_outside, os.path.join(G3, "namespaces", "link-demo", "core", "configmaps.yaml"))
os.symlink(OUTSIDE, os.path.join(G3, "namespaces", "dirlink-demo"))
os.makedirs(os.path.join(OUTSIDE, "core"))
put(OUTSIDE, "core/configmaps.yaml", cm_list(cm("outside-dir", "dirlink-demo")))
old_limit = configmap.MAX_FILE_BYTES
configmap.MAX_FILE_BYTES = 2048
try:
    d3 = configmap.parse(G3)
finally:
    configmap.MAX_FILE_BYTES = old_limit
broken = {u["file"]: u["reason"] for u in d3["_unreadable"]}
check("a file over the read limit is not parsed and is named with its size and the limit", [x["name"] for x in d3["configmaps"]] == ["kept"] and "over the 2.0 KiB read limit" in broken.get("namespaces/huge-demo/core/configmaps.yaml", ""), broken)
check("a file that is a link out of the gather, and a namespace directory that is one, are refused and named - nothing outside the gather is read",
      broken.get("namespaces/link-demo/core/configmaps.yaml") == "a link out of the must-gather, not followed" and broken.get("namespaces/dirlink-demo/core/configmaps.yaml") == "a link out of the must-gather, not followed"
      and "outside-the-gather" not in json.dumps(d3) and configmap.detail_of(G3, "link-demo", "outside") is None and configmap.detail_of(G3, "dirlink-demo", "outside-dir") is None, broken)
check("the Findings name the files that were not read (warn), first with its reason", any(x["severity"] == "warn" and x["title"] == "3 config map files could not be read" for x in configmap.findings_for(d3)), configmap.findings_for(d3))

# an object that states a namespace pointing out of the gather: its events are read from the directory it was found in
G4 = gather("stated-namespace")
put(G4, "namespaces/app-demo/core/configmaps.yaml", cm_list(cm("settings", "../../../outside")))
EVENT = "apiVersion: v1\nkind: EventList\nitems:\n- apiVersion: v1\n  kind: Event\n  type: Normal\n  reason: {reason}\n  message: m\n  count: 1\n  lastTimestamp: \"2026-10-12T14:30:12Z\"\n  involvedObject:\n    kind: ConfigMap\n    name: settings\n  metadata:\n    name: settings.1\n"
put(OUTSIDE, "core/events.yaml", EVENT.format(reason="OutsideTheGather"))
put(G4, "namespaces/app-demo/core/events.yaml", EVENT.format(reason="InsideTheGather"))
row4 = configmap.parse(G4)["configmaps"][0]
d4 = configmap.detail_of(G4, row4["namespace"], "settings")
check("a namespace the object states is a label, not a path: the events come from the directory the file is in, in the page's record and in the route's",
      row4["namespace"] == "../../../outside" and [e["reason"] for e in row4["_detail"]["events"]] == ["InsideTheGather"] and d4 is not None and [e["reason"] for e in d4["_detail"]["events"]] == ["InsideTheGather"], row4["_detail"]["events"])

G5 = gather("none")
os.makedirs(os.path.join(G5, "namespaces", "app-demo", "core"))
d5 = configmap.parse(G5)
check("a gather without config maps: no records, one INFO finding that says where the parser looked (never a GOOD without data)",
      d5["configmaps"] == [] and d5["total"] == 0 and [x["severity"] for x in configmap.findings(G5)] == ["info"] and "namespaces/*/core/configmaps.yaml" in configmap.findings(G5)[0]["detail"])
check("a path that is not a gather at all gives an empty list, never an error", configmap.parse(os.path.join(WORK, "no-such-directory"))["configmaps"] == [])

# ---------------------------------------------------------------- Used by: every way, every kind, the bounds
def pod_yaml(name, ns, spec):
    return f"apiVersion: v1\nkind: Pod\nmetadata:\n  name: {name}\n  namespace: {ns}\nspec:\n{spec}"


def workload(kind, name, ns, spec, replicas=1):
    return f"apiVersion: apps/v1\nkind: {kind}\nmetadata:\n  name: {name}\n  namespace: {ns}\nspec:\n  replicas: {replicas}\n  template:\n    spec:\n" + "".join("      " + line + "\n" for line in spec.splitlines())


def workload_list(kind, *items):
    return f"apiVersion: apps/v1\nkind: {kind}List\nitems:\n" + "".join("- " + it.replace("\n", "\n  ").rstrip(" ") for it in items)


def users_of(result, name, ns="shop-demo"):
    return [x for x in result["configmaps"] if x["namespace"] == ns and x["name"] == name][0]["_detail"]["used_by"]


ENV_FROM = "  containers:\n  - name: web\n    envFrom:\n    - configMapRef:\n        name: {name}\n"
G6 = gather("used-by")
put(G6, "namespaces/shop-demo/core/configmaps.yaml", cm_list(cm("shop-settings", "shop-demo"), cm("shop-routes", "shop-demo"), cm("unused", "shop-demo"), cm("many", "shop-demo")))
put(G6, "namespaces/other-demo/core/configmaps.yaml", cm_list(cm("shop-settings", "other-demo")))
# web-0 reads shop-settings every way a pod spec can, in an init container too, and a secret of the same name
put(G6, "namespaces/shop-demo/pods/web-0/web-0.yaml", pod_yaml("web-0", "shop-demo",
    "  volumes:\n  - name: conf\n    configMap:\n      name: shop-settings\n  - name: v\n    projected:\n      sources:\n      - serviceAccountToken:\n          path: token\n      - configMap:\n          name: shop-settings\n"
    "  - name: creds\n    secret:\n      secretName: shop-routes\n"
    "  initContainers:\n  - name: setup\n    env:\n    - name: MODE\n      valueFrom:\n        configMapKeyRef:\n          name: shop-settings\n          key: mode\n"
    "  containers:\n  - name: web\n    envFrom:\n    - configMapRef:\n        name: shop-settings\n    - secretRef:\n        name: shop-routes\n"
    "    env:\n    - name: PLAIN\n      value: shop-settings\n    - name: ROUTE\n      valueFrom:\n        configMapKeyRef:\n          name: shop-routes\n          key: upstream\n"))
put(G6, "namespaces/shop-demo/pods/idle-0/idle-0.yaml", pod_yaml("idle-0", "shop-demo", "  containers:\n  - name: idle\n"))
put(G6, "namespaces/shop-demo/pods/broken-0/broken-0.yaml", "spec:\n  volumes: [unclosed\n")
put(OUTSIDE, "linked.yaml", pod_yaml("linked-0", "shop-demo", ENV_FROM.format(name="shop-settings")))
os.makedirs(os.path.join(G6, "namespaces", "shop-demo", "pods", "linked-0"))
os.symlink(os.path.join(OUTSIDE, "linked.yaml"), os.path.join(G6, "namespaces", "shop-demo", "pods", "linked-0", "linked-0.yaml"))
put(G6, "namespaces/other-demo/pods/web-9/web-9.yaml", pod_yaml("web-9", "other-demo", ENV_FROM.format(name="shop-settings")))
for kind, plural in (("Deployment", "deployments"), ("StatefulSet", "statefulsets"), ("DaemonSet", "daemonsets")):
    put(G6, f"namespaces/shop-demo/apps/{plural}.yaml", workload_list(kind, workload(kind, "shop-" + plural[:-1], "shop-demo", ENV_FROM.format(name="shop-settings")), workload(kind, "plain-" + plural[:-1], "shop-demo", "  containers:\n  - name: c\n")))
put(G6, "namespaces/shop-demo/apps/replicasets.yaml", workload_list("ReplicaSet", workload("ReplicaSet", "shop-deployment-new", "shop-demo", ENV_FROM.format(name="shop-settings")),
                                                                    workload("ReplicaSet", "shop-deployment-old", "shop-demo", ENV_FROM.format(name="shop-settings"), replicas=0)))
# "many": one pod that reads 15 keys of it, and seven pods that read it once each
put(G6, "namespaces/shop-demo/pods/keys-0/keys-0.yaml", pod_yaml("keys-0", "shop-demo", "  containers:\n  - name: c\n    env:\n" + "".join(f"    - name: K{i}\n      valueFrom:\n        configMapKeyRef:\n          name: many\n          key: k{i}\n" for i in range(15))))
for i in range(7):
    put(G6, f"namespaces/shop-demo/pods/many-{i}/many-{i}.yaml", pod_yaml(f"many-{i}", "shop-demo", ENV_FROM.format(name="many")))
d6 = configmap.parse(G6)
u6 = users_of(d6, "shop-settings")
check("Used by: the workloads first (Deployment, StatefulSet, DaemonSet, ReplicaSet), then the pods; a workload that does not read it is not listed, a ReplicaSet scaled to zero (an old revision) neither",
      [(x["kind"], x["name"]) for x in u6["items"]] == [("Deployment", "shop-deployment"), ("StatefulSet", "shop-statefulset"), ("DaemonSet", "shop-daemonset"), ("ReplicaSet", "shop-deployment-new"), ("Pod", "web-0")]
      and u6["total"] == 5 and u6["items"][0]["uses"] == ["envFrom (web)"], u6)
check("Used by: every way a pod spec reads a config map, in the spec's order - a volume, a projected volume, an init container's env key, envFrom; a plain value that is its name and a secret of its name are not uses",
      u6["items"][-1]["uses"] == ["volume conf", "projected volume v", "env MODE (setup): key mode", "envFrom (web)"], u6["items"][-1])
check("Used by is per namespace and per kind: the same name in another namespace has its own pod; a config map read through one env key; one nothing reads",
      users_of(d6, "shop-settings", "other-demo")["items"] == [{"kind": "Pod", "name": "web-9", "uses": ["envFrom (web)"]}]
      and users_of(d6, "shop-routes")["items"] == [{"kind": "Pod", "name": "web-0", "uses": ["env ROUTE (web): key upstream"]}] and users_of(d6, "unused")["total"] == 0, users_of(d6, "shop-routes"))
check("Used by: a pod file that is a link out of the gather is not read, a broken one is skipped (the Pods page names it), the rest still lists",
      "linked-0" not in json.dumps(d6) and "broken-0" not in json.dumps([x["_detail"]["used_by"] for x in d6["configmaps"]]) and not d6["_unreadable"])
many = users_of(d6, "many")
check("Used by: the ways one user reads it are listed up to USES_MAX, the rest counted", many["items"][0]["name"] == "keys-0" and len(many["items"][0]["uses"]) == _objects.USES_MAX + 1 and many["items"][0]["uses"][-1] == "… 3 more", many["items"][0])
ns6 = _objects.namespace_users(os.path.realpath(G6), "shop-demo")
check("the reference finding is shared with the secrets: the same pass names who reads a secret (a volume, envFrom), under its own kind",
      ns6["users"].get(("secret", "shop-routes")) == [{"kind": "Pod", "name": "web-0", "uses": ["volume creds", "envFrom (web)"]}] and ns6["pods_unread"] == 0, ns6["users"].get(("secret", "shop-routes")))
old_bounds = (_objects.PODS_SCANNED_MAX, _objects.USERS_MAX)
_objects.PODS_SCANNED_MAX, _objects.USERS_MAX = 6, 2
try:
    b6 = configmap.parse(G6)
finally:
    _objects.PODS_SCANNED_MAX, _objects.USERS_MAX = old_bounds
bm = users_of(b6, "many")
check("the bounds: at most PODS_SCANNED_MAX pod manifests of a namespace are read (by name; the rest counted), at most USERS_MAX users listed (the total says the rest)",
      [x["name"] for x in bm["items"]] == ["keys-0", "many-0"] and bm["total"] == 3 and bm["pods_unread"] == 6 and users_of(b6, "shop-settings")["total"] == 4, bm)
check("the route's record (Reveal, whole values) is the values only: Used by stays in the page's own record", "used_by" not in configmap.detail_of(G6, "shop-demo", "shop-settings")["_detail"])

# ---------------------------------------------------------------- the registry and the route
from flask import Flask  # noqa: E402
import log_viewer  # noqa: E402

subs = log_viewer.PARSERS["mustgather"]["workloads"]["sub_tabs"]
check("the tab is registered under Workloads, after the Pod Disruption Budget, with its label and icon; its template exists",
      list(subs)[list(subs).index("pdb") + 1] == "configmap" and subs["configmap"] == {"module": "parsers.mustgather.configmap", "icon": "fas fa-sliders", "label": "Config Map"} and os.path.isfile(os.path.join(BACKEND, "templates", "tabs", "mustgather_configmap.html")) and "configmap" in workloads.SUBS)
check("a deep link by the sub-tab's own id resolves to its group", log_viewer._resolve_tab("mustgather", "configmap", None) == ("workloads", "configmap"))
app = Flask(__name__, template_folder=os.path.join(BACKEND, "templates"))
app.register_blueprint(log_viewer.log_viewer)
client = app.test_client()
tabs = client.post("/get_tabs", json={"report_type": "mustgather", "directory": GATHER}).get_json()["tabs"]
check("/get_tabs lists Config Map under Workloads", any(t["tab_name"] == "workloads" and any(sub == {"tab_name": "configmap", "icon": "fas fa-sliders", "label": "Config Map"} for sub in t["sub_tabs"]) for t in tabs))
html = client.post("/load_tab", json={"report_type": "mustgather", "tab": "workloads", "sub_tab": "configmap", "directory": GATHER}).get_json().get("html", "")
check("/load_tab renders the page on the shared pieces: the Findings strip, the filter bar with the page's search field, the detail page, the records as data",
      'class="ui-findings"' in html and "data-ui-search" in html and 'id="configmapDetail"' in html and "window.diagDetail" in html and '"name": "payments-config"' in html and "K.keyed({" in html and "return page(view, spec);" in html, html[:300])
check("the page's HTML holds the masked object - the plain values, the masks - and neither a credential nor a binary", "ledger-export" in html and "\\u2022\\u2022\\u2022\\u2022 (31 bytes)" in html and PASSWORD not in html and TOKEN not in html and "iVBORw0KGgo" not in html)
res = client.post("/get_tab_data", json={"report_type": "mustgather", "tab": "workloads", "sub_tab": "configmap", "directory": GATHER})
ctx = res.get_json()
check("/get_tab_data (the AI context) is ai_context(): the rows, no value of any config map (masked or not)",
      ctx["data"]["total"] == 4 and len(ctx["data"]["configmaps"]) == 4 and "raw" not in ctx["data"]["configmaps"][0] and PASSWORD not in res.get_data(as_text=True) and "ledger-export" not in res.get_data(as_text=True) and "BEGIN CERTIFICATE" not in res.get_data(as_text=True))
other = client.post("/get_tab_data", json={"report_type": "mustgather", "tab": "workloads", "sub_tab": "statefulset", "directory": GATHER}).get_json()
check("/get_tab_data of a tab without ai_context() is its data as before", "postgres-demo" in other["data"]["payments-demo"] and "spec" in other["data"]["payments-demo"]["postgres-demo"])
res = client.post("/mustgather_configmap", json={"directory": GATHER, "namespace": "payments-demo", "name": "payments-config"})
body = res.get_json()
check("/mustgather_configmap: the record, masked by default", res.status_code == 200 and body["name"] == "payments-config" and body["_detail"]["masked"] == 2 and PASSWORD not in res.get_data(as_text=True) and TOKEN not in res.get_data(as_text=True) and body["raw"]["data"]["db_password"] == "•••• (31 bytes)")
res = client.post("/mustgather_configmap", json={"directory": GATHER, "namespace": "payments-demo", "name": "payments-config", "reveal": True})
check("/mustgather_configmap with \"reveal\": true: the values (the explicit Reveal)", res.status_code == 200 and res.get_json()["_detail"]["revealed"] is True and res.get_json()["raw"]["data"]["db_password"] == PASSWORD)
for label, value in (("the string \"true\"", "true"), ("1", 1), ("\"yes\"", "yes")):
    res = client.post("/mustgather_configmap", json={"directory": GATHER, "namespace": "payments-demo", "name": "payments-config", "reveal": value})
    check(f"only the boolean true reveals: {label} stays masked", res.status_code == 200 and res.get_json()["_detail"]["revealed"] is False and PASSWORD not in res.get_data(as_text=True))
check("an unknown config map is 404; a missing, empty, non-text or over-long name or namespace is 400",
      client.post("/mustgather_configmap", json={"directory": GATHER, "namespace": "payments-demo", "name": "nope"}).status_code == 404
      and client.post("/mustgather_configmap", json={"directory": GATHER, "namespace": "payments-demo"}).status_code == 400
      and client.post("/mustgather_configmap", json={"directory": GATHER, "namespace": "", "name": "x"}).status_code == 400
      and client.post("/mustgather_configmap", json={"directory": GATHER, "namespace": ["payments-demo"], "name": "payments-config"}).status_code == 400
      and client.post("/mustgather_configmap", json={"directory": GATHER, "namespace": "payments-demo", "name": "x" * 300}).status_code == 400)
check("a path-shaped name or namespace finds nothing (the strings are looked up, never joined into a path)",
      client.post("/mustgather_configmap", json={"directory": GATHER, "namespace": "payments-demo/../payments-demo", "name": "payments-config"}).status_code == 404
      and client.post("/mustgather_configmap", json={"directory": GATHER, "namespace": "payments-demo", "name": "../../kube-system/configmaps/cluster-config-v1"}).status_code == 404)
check("the directory goes through the tabs' containment: none or one that does not exist is refused",
      client.post("/mustgather_configmap", json={"namespace": "payments-demo", "name": "payments-config"}).status_code == 400
      and client.post("/mustgather_configmap", json={"directory": os.path.join(WORK, "no-such-directory"), "namespace": "payments-demo", "name": "payments-config"}).status_code in (400, 403))

shutil.rmtree(WORK, ignore_errors=True)
print(f"\n{FAILED} check(s) failed" if FAILED else "\nAll checks passed")
sys.exit(1 if FAILED else 0)
