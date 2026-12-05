#!/usr/bin/env python3
"""The Secrets of a must-gather (backend/parsers/mustgather/secret.py, Workloads > Secret) and the
/mustgather_secret route behind the detail's Reveal.

Over the synthetic gather (tests/fixtures/diagnostics-mock, generate.py): the records with their types, key counts,
sizes and creation times; each record carries what every Workloads page's record carries - the object (`raw`) and
its `_detail` - so the detail opens from the page's own data; in that object EVERY value is "•••• (N bytes)" (the
audit pages' mask, the decoded size), whatever its key, and the last-applied-configuration annotation is masked
whole, so no value is in what parse() returns (the page's HTML reads it); a value must-gather emptied is "not
collected", counted and said in the Findings; ai_context() - what /get_tab_data gives - has no object at all;
detail_of(reveal=True): text values decoded, bytes that are not text as a size; the service account of a token
secret; the certificate the TLS Secret Expiration page lists; the Findings; the Workloads group page; Used by: the
deployment and the pods that read a secret, each with how it reads it (envFrom, an env key, a volume, a projected
volume, the image pull secret) - names only, never a value.

Over gathers built here (made-up names, placeholder values): the three layouts and their dedupe, stringData, a value
that is not base64, a revealed value cut at VALUE_MAX, a file over MAX_FILE_BYTES and a symlink out of the gather
refused and named, an unreadable file, a gather without secrets, a namespace an object states that points out of
the gather; Used by over every way a pod spec reads a secret (a volume, a projected volume, envFrom, an env key - in
a container and an init container - imagePullSecrets), the four workload kinds before the pods, an old ReplicaSet
left out, another namespace's and a config map's same name not counted, the bounds (pod manifests read per
namespace, users and ways listed), a pod file that is a link out of the gather, and no value anywhere in it: neither
the secret's own nor a plain env value of the pod that reads it (built at run time).

The route: 400 without a name, 404 for an unknown one, the shared directory containment, masked by default, the
values only with the boolean "reveal": true; the tab is registered under Workloads after Config Map.

Run with the backend venv's Python: backend/venv/bin/python tests/mustgather_secret.test.py
"""
import base64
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

from parsers.mustgather import _objects, configmap, secret, statefulset, workloads  # noqa: E402

FAILED = 0


def check(name, ok, info=""):
    global FAILED
    print(f"{'PASS' if ok else 'FAIL'}: {name}" + (f" | {str(info)[:500]}" if not ok and info else ""))
    if not ok:
        FAILED += 1


def b64(value):
    return base64.b64encode(value if isinstance(value, bytes) else value.encode()).decode()


WORK = tempfile.mkdtemp(prefix="mg-secret-")
gen = subprocess.run([sys.executable, os.path.join(HERE, "fixtures", "diagnostics-mock", "generate.py"), "--out", WORK, "--no-archives"], capture_output=True, text=True)
check("the synthetic gather generates", gen.returncode == 0, gen.stderr[-300:])
GATHER = os.path.join(WORK, "must-gather.local.1234567890")
TOKEN = "PLACEHOLDER-not-a-real-api-token"
CLIENT = "PLACEHOLDER-not-a-real-client-password"
LAST = "kubectl.kubernetes.io/last-applied-configuration"

# ---------------------------------------------------------------- the list's records
data = secret.parse(GATHER)
rows = {f"{r['namespace']}/{r['name']}": r for r in data["secrets"]}
check("parse: the twelve planted secrets of two namespaces, sorted by namespace and name; the types of the gather",
      data["total"] == 12 and data["namespaces"] == 2 and list(rows)[-5:] == ["payments-demo/payments-api-secrets", "payments-demo/payments-api-tls", "payments-demo/payments-builder-token-x7k2p", "payments-demo/payments-pull-secret", "payments-demo/postgres-demo-credentials"]
      and data["types"] == ["Opaque", "kubernetes.io/dockerconfigjson", "kubernetes.io/service-account-token", "kubernetes.io/tls"] and data["duplicates"] == 0 and data["_unreadable"] == [], list(rows))
ps = rows.get("payments-demo/payments-api-secrets", {})
check("a record: the type, the key count and names, the decoded size, the creation time and the age, how many values the gather holds and how many it does not, the file",
      ps.get("type") == "Opaque" and ps.get("keys") == 4 and ps.get("key_names") == ["api-token", "client.properties", "keystore.p12", "signing-key"] and ps.get("size") == 32 + 94 + 48 and ps.get("size_human") == "174 B"
      and ps.get("created") == "2026-10-03T14:40:12Z" and ps.get("age") == "9 d" and ps.get("collected") == 3 and ps.get("not_collected") == 1 and ps.get("file") == "namespaces/payments-demo/core/secrets.yaml", {k: v for k, v in ps.items() if k not in ("raw", "_detail")})
ss = statefulset.parse(GATHER)["payments-demo"]["postgres-demo"]
check("a record carries what a Stateful Set's does - the object and its _detail with the same shared keys - so the page opens its detail the same way, from its own data",
      isinstance(ps.get("raw"), dict) and ps["raw"]["kind"] == "Secret" and set(ss["_detail"]) <= set(ps["_detail"]) and {"findings", "events", "ownership", "owner", "labels", "keys"} <= set(ps["_detail"]), sorted(set(ss["_detail"]) - set(ps.get("_detail", {}))))
dumped = json.dumps(data, ensure_ascii=False)
check("parse() carries no value: neither a placeholder, nor its base64, nor the text of the certificate, nor the bytes (the page's HTML reads this)",
      TOKEN not in dumped and b64(TOKEN) not in dumped and CLIENT not in dumped and "endpoint=" not in dumped and "BEGIN CERTIFICATE" not in dumped and b64("-----BEGIN CERTIFICATE")[:20] not in dumped and "AAECA/r7/P0" not in dumped and "REDACTED" not in dumped and "UkVEQUNURUQ" not in dumped)
obj, d = ps["raw"], ps["_detail"]
keys = {k["key"]: k for k in d["keys"]}
check("EVERY value the gather holds is masked as the audit pages mask ('•••• (N bytes)', the decoded size), whatever its key; the emptied one stays empty and is 'not collected'",
      obj["data"] == {"api-token": "•••• (32 bytes)", "client.properties": "•••• (94 bytes)", "keystore.p12": "•••• (48 bytes)", "signing-key": ""} and all(keys[k]["masked"] and keys[k]["collected"] for k in ("api-token", "client.properties", "keystore.p12"))
      and keys["signing-key"]["collected"] is False and keys["signing-key"]["masked"] is False and d["masked"] == 3 and d["credential"] == 3 and d["not_collected"] == 1 and d["revealed"] is False and not any("value" in k for k in d["keys"]), obj.get("data"))
check("the last-applied-configuration annotation (a copy of the object) is masked whole, in the object and in the summary's annotations; another annotation is as it is",
      obj["metadata"]["annotations"][LAST].startswith("•••• (") and d["annotations"][LAST].startswith("•••• (") and obj["metadata"]["annotations"]["example.com/rotated-by"] == "team-payments" and d["annotations"]["example.com/rotated-by"] == "team-payments")
check("_detail: the labels, the owner, the Findings (the emptied value named, the person's edit before the gather), the field ownership newest first",
      d["labels"] == {"app": "payments-api"} and d["owners"] == [{"kind": "Deployment", "name": "payments-api", "controller": True}] and any(x["title"] == "1 of 4 values not collected by must-gather" and "signing-key" in x["detail"] for x in d["findings"])
      and any(x["title"].startswith("Edited by kubectl-edit 35 min before the gather") for x in d["findings"]) and d["ownership"]["total"] == 2 and d["ownership"]["entries"][0]["manager"] == "kubectl-edit", d["findings"])
sa = rows["payments-demo/payments-builder-token-x7k2p"]
check("a service account token secret as must-gather writes it: the type, the service account's name, the public certificate kept (masked), the token and the rest not collected",
      sa["type"] == "kubernetes.io/service-account-token" and sa["service_account"] == "payments-builder" and sa["collected"] == 1 and sa["not_collected"] == 3 and sa["raw"]["data"]["token"] == "" and sa["raw"]["data"]["ca.crt"].startswith("•••• (")
      and any(x["title"] == "3 of 4 values not collected by must-gather" for x in sa["_detail"]["findings"]) and sa["raw"]["metadata"]["annotations"]["kubernetes.io/service-account.name"] == "payments-builder", sa["raw"])
pull = rows["payments-demo/payments-pull-secret"]
check("a secret whose every value was emptied: nothing to reveal, the size zero, the finding says the values were not collected",
      pull["type"] == "kubernetes.io/dockerconfigjson" and pull["collected"] == 0 and pull["not_collected"] == 1 and pull["size"] == 0 and pull["_detail"]["credential"] == 0 and any(x["title"] == "Values not collected by must-gather" for x in pull["_detail"]["findings"]))
tls = rows["payments-demo/payments-api-tls"]
check("a certificate secret: the expiry its annotation states and that the TLS Secret Expiration page lists it (it is in the namespace's list file); another secret has none",
      tls["type"] == "kubernetes.io/tls" and tls["certificate"] == {"not_after": "2026-11-05T14:40:12Z", "listed": True} and ps["certificate"] is None and tls["raw"]["data"] == {"tls.crt": "•••• (8 bytes)", "tls.key": "•••• (8 bytes)"})

# ---------------------------------------------------------------- Used by (the page's own data)
API_POD = "payments-api-5f6d7c8b9-uvwxy"
USES = ["envFrom (api)", "env API_TOKEN (api): key api-token"]
check("Used by: the deployment whose pod template reads the secret, then the pod, each with how (envFrom, the env and the key's name); the namespace the links use",
      d["used_by"] == {"namespace": "payments-demo", "total": 2, "pods_unread": 0, "items": [{"kind": "Deployment", "name": "payments-api", "uses": USES}, {"kind": "Pod", "name": API_POD, "uses": USES}]}, d["used_by"])
check("Used by: the pull secret by the deployment and the pod that name it in imagePullSecrets, said as 'image pull secret'",
      pull["_detail"]["used_by"]["items"] == [{"kind": "Deployment", "name": "payments-api", "uses": ["image pull secret"]}, {"kind": "Pod", "name": API_POD, "uses": ["image pull secret"]}], pull["_detail"]["used_by"])
check("Used by: a TLS secret by the deployment's projected volume and the pod's volume - and it still has its certificate for the TLS Secret Expiration link; a secret read through one env key",
      tls["_detail"]["used_by"]["items"] == [{"kind": "Deployment", "name": "payments-api", "uses": ["projected volume settings"]}, {"kind": "Pod", "name": API_POD, "uses": ["volume tls"]}] and tls["certificate"]["listed"] is True
      and rows["payments-demo/postgres-demo-credentials"]["_detail"]["used_by"]["items"] == [{"kind": "Pod", "name": "payments-worker-7b8c9d0e1-efghi", "uses": ["env DATABASE_URL (worker): key url"]}], tls["_detail"]["used_by"])
check("Used by: a secret no pod spec names (the service account's token secret) has an empty list; every record has the section",
      sa["_detail"]["used_by"] == {"namespace": "payments-demo", "items": [], "total": 0, "pods_unread": 0} and all("used_by" in r["_detail"] for r in data["secrets"]), sa["_detail"]["used_by"])
used_dump = json.dumps([r["_detail"]["used_by"] for r in data["secrets"]], ensure_ascii=False)
check("Used by names only: no value, no mask and no size of any secret, and nothing of a pod but its name, is in it", TOKEN not in used_dump and b64(TOKEN) not in used_dump and CLIENT not in used_dump and "••••" not in used_dump and "bytes" not in used_dump and "image:" not in used_dump and "registry" not in used_dump, used_dump[:400])
ctx = secret.ai_context(data)
ctx_dump = json.dumps(ctx, ensure_ascii=False)
check("ai_context(): the rows as the list shows them, without the objects - no value of any secret, masked or not",
      ctx["total"] == 12 and [r["name"] for r in ctx["secrets"]] == [r["name"] for r in data["secrets"]] and set(ctx["secrets"][0]) == set(secret.ROW_FIELDS) and '"raw"' not in ctx_dump and "••••" not in ctx_dump and "_detail" not in ctx_dump and "raw" in data["secrets"][0], ctx_dump[:300])
f = secret.findings(GATHER)
check("Findings: the secrets whose values the gather does not hold, those with values (masked until revealed), the count with the types; nothing bad or good",
      [x["severity"] for x in f] == ["info", "info", "info"] and any(x["title"] == "Values of 3 secrets not collected by must-gather" for x in f) and any(x["title"] == "11 secrets with values in the gather" for x in f)
      and any(x["title"] == "12 secrets in 2 namespaces" and x["detail"].startswith("8 kubernetes.io/tls, 2 Opaque") is False and "kubernetes.io/tls" in x["detail"] for x in f), f)
group = workloads.parse(GATHER)["findings"]
check("the Workloads group page sums the Secret findings with the others (prefixed 'secret: ')", any(x["title"] == "secret: 12 secrets in 2 namespaces" for x in group) and any(x["title"].startswith("configmap: ") for x in group))

# ---------------------------------------------------------------- the route's record: masked, revealed
m = secret.detail_of(GATHER, "payments-demo", "payments-api-secrets")
check("detail_of (masked): the record of the page again, with its name and namespace; no value in it", m is not None and m["namespace"] == "payments-demo" and m["name"] == "payments-api-secrets" and m["raw"] == obj and m["_detail"]["keys"] == d["keys"] and TOKEN not in json.dumps(m))
check("the route's record (masked or revealed) is the values only: Used by stays in the page's own record", "used_by" not in m["_detail"] and "used_by" not in secret.detail_of(GATHER, "payments-demo", "payments-api-secrets", reveal=True)["_detail"])
r = secret.detail_of(GATHER, "payments-demo", "payments-api-secrets", reveal=True)
rk = {k["key"]: k for k in r["_detail"]["keys"]}
check("reveal=True: a text value decoded, a multi-line one with its lines, bytes that are not text as their size only, the emptied one still not collected; the last-applied copy as collected",
      r["raw"]["data"]["api-token"] == TOKEN and r["raw"]["data"]["client.properties"] == f"endpoint=https://api.example.com/v1\nuser=demo\npassword={CLIENT}\n" and rk["client.properties"]["lines"] == 3 and rk["api-token"]["lines"] == 1
      and r["raw"]["data"]["keystore.p12"] == "(binary, 48 B)" and rk["keystore.p12"]["binary"] and "AAECA" not in json.dumps(r) and r["raw"]["data"]["signing-key"] == "" and rk["signing-key"]["collected"] is False
      and r["_detail"]["masked"] == 0 and r["_detail"]["credential"] == 3 and r["_detail"]["revealed"] is True and b64(TOKEN) in r["raw"]["metadata"]["annotations"][LAST], r["raw"]["data"])
check("a second read gives the masked answer again (reveal is per request; neither the cached file nor the page's record is changed by it)",
      secret.detail_of(GATHER, "payments-demo", "payments-api-secrets")["raw"]["data"]["api-token"] == "•••• (32 bytes)" and ps["raw"]["data"]["api-token"] == "•••• (32 bytes)")
check("an unknown secret, an unknown namespace, an empty or non-text name, a path-shaped one: None, never an error",
      secret.detail_of(GATHER, "payments-demo", "nope") is None and secret.detail_of(GATHER, "nope", "payments-api-secrets") is None and secret.detail_of(GATHER, "", "x") is None and secret.detail_of(GATHER, None, None) is None
      and secret.detail_of(GATHER, "../payments-demo", "payments-api-secrets") is None and secret.detail_of(GATHER, "payments-demo", "../core/secrets") is None)
check("a config map of the same gather is not a secret, and the other way round (each kind has its own index)", secret.detail_of(GATHER, "payments-demo", "payments-config") is None and configmap.detail_of(GATHER, "payments-demo", "payments-api-secrets") is None)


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


def sec(name, ns, data="  mode: ZGVtbw==\n", extra="", field="data", kind="Opaque"):
    return f"apiVersion: v1\nkind: Secret\ntype: {kind}\nmetadata:\n  name: {name}\n  namespace: {ns}\n  creationTimestamp: \"2026-10-11T14:40:12Z\"\n{extra}{field}:\n{data}"


def sec_list(*items):
    return "apiVersion: v1\nkind: SecretList\nitems:\n" + "".join("- " + it.replace("\n", "\n  ").rstrip(" ") for it in items)


def record(result, name):
    return [x for x in result["secrets"] if x["name"] == name][0]


G2 = gather("layouts")
put(G2, "namespaces/shop-demo/core/secrets.yaml", sec_list(sec("shop-login", "shop-demo", f"  where: {b64('list-copy')}\n"), sec("shop-routes", "shop-demo", f"  upstream: {b64('https://shop.example.com')}\n  gateway: {b64('192.0.2.10')}\n")))
put(G2, "namespaces/shop-demo/core/secrets/shop-login.yaml", sec("shop-login", "shop-demo", f"  where: {b64('file-copy')}\n"))
put(G2, "namespaces/shop-demo/core/secrets/shop-extra.yaml", sec("shop-extra", "shop-demo", extra="  annotations:\n    auth.openshift.io/certificate-not-after: \"2027-01-01T00:00:00Z\"\n", kind="kubernetes.io/tls"))
put(G2, "namespaces/shop-demo/secrets/shop-legacy.yaml", sec("shop-legacy", "shop-demo"))
put(G2, "namespaces/shop-demo/secrets/shop-routes.yaml", sec("shop-routes", "shop-demo"))
put(G2, "namespaces/shop-demo/core/events.yaml", "apiVersion: v1\nkind: EventList\nitems:\n- apiVersion: v1\n  kind: Event\n  type: Normal\n  reason: Rotated\n  message: secret shop-extra rotated\n  count: 1\n  lastTimestamp: \"2026-10-12T14:30:12Z\"\n  involvedObject:\n    kind: Secret\n    name: shop-extra\n    namespace: shop-demo\n  metadata:\n    name: shop-extra.1\n    namespace: shop-demo\n")
put(G2, "namespaces/keys-demo/core/secrets.yaml", sec_list(
    sec("plain", "keys-demo", "  note: PLACEHOLDER-plain-note\n  count: 3\n", field="stringData"),
    sec("odd", "keys-demo", "  broken: not/base64!!\n  spaced: \"UExB Q0VI\\n  T0xERVI=\"\n"),
    sec("big", "keys-demo", "  blob: " + b64("x" * (secret.VALUE_MAX + 500)) + "\n"),
    sec("annotated", "keys-demo", extra="  annotations:\n    example.com/api-token: PLACEHOLDER-annotation-token\n    example.com/owner: team-demo\n"),
    "apiVersion: v1\nkind: Secret\nmetadata:\n  name: empty\n  namespace: keys-demo\n",
    "apiVersion: v1\nkind: Secret\nimmutable: true\nmetadata:\n  name: frozen\n  namespace: keys-demo\ndata:\n  a: \"\"\n"))
put(G2, "namespaces/empty-demo/core/secrets.yaml", "apiVersion: v1\nkind: SecretList\nitems: []\n")
put(G2, "namespaces/broken-demo/core/secrets.yaml", "apiVersion: v1\nitems:\n  - name: [unclosed\n")
d2 = secret.parse(G2)
names = [f"{x['namespace']}/{x['name']}" for x in d2["secrets"]]
check("all three layouts are read: the list, core/secrets/<name>.yaml and secrets/<name>.yaml", {"shop-demo/shop-login", "shop-demo/shop-routes", "shop-demo/shop-extra", "shop-demo/shop-legacy"} <= set(names), names)
check("an object in the list and in a file of its own is one record (the list's copy), the copies counted",
      names.count("shop-demo/shop-login") == 1 and names.count("shop-demo/shop-routes") == 1 and d2["duplicates"] == 2 and record(d2, "shop-login")["file"] == "namespaces/shop-demo/core/secrets.yaml"
      and secret.detail_of(G2, "shop-demo", "shop-login", reveal=True)["raw"]["data"]["where"] == "list-copy", d2["duplicates"])
check("the events that name a secret are in its record (the namespace's events.yaml)", [e["reason"] for e in record(d2, "shop-extra")["_detail"]["events"]] == ["Rotated"] and record(d2, "shop-legacy")["_detail"]["events"] == [])
check("a certificate secret in a file of its own is not on the TLS Secret Expiration page (that page reads the list files): its expiry is stated, not linked",
      record(d2, "shop-extra")["certificate"] == {"not_after": "2027-01-01T00:00:00Z", "listed": False} and record(d2, "shop-extra")["type"] == "kubernetes.io/tls" and record(d2, "empty")["type"] == "Opaque")
check("a secret without a type reads Opaque; an empty list is an empty namespace, a broken file is named with a readable reason and the rest still lists",
      len(d2["_unreadable"]) == 1 and d2["_unreadable"][0]["file"] == "namespaces/broken-demo/core/secrets.yaml" and d2["_unreadable"][0]["reason"].startswith("not valid YAML")
      and any(x["severity"] == "warn" and x["title"] == "1 secret file could not be read" for x in secret.findings(G2)), d2["_unreadable"])
plain = record(d2, "plain")
pr = secret.detail_of(G2, "keys-demo", "plain", reveal=True)
check("stringData is masked like data (its own size), a number reads as text; revealed it is the text",
      plain["raw"]["stringData"] == {"count": "•••• (1 bytes)", "note": "•••• (22 bytes)"} and [k["kind"] for k in plain["_detail"]["keys"]] == ["stringData", "stringData"] and "PLACEHOLDER-plain-note" not in json.dumps(d2)
      and pr["raw"]["stringData"] == {"count": "3", "note": "PLACEHOLDER-plain-note"}, plain["raw"])
odd = secret.detail_of(G2, "keys-demo", "odd", reveal=True)
check("a value that is not base64 is never shown as text (its size only); base64 broken over lines decodes",
      odd["raw"]["data"]["broken"].startswith("(binary, ") and odd["raw"]["data"]["spaced"] == "PLACEHOLDER" and record(d2, "odd")["raw"]["data"]["spaced"] == "•••• (11 bytes)", odd["raw"]["data"])
big = secret.detail_of(G2, "keys-demo", "big", reveal=True)
check("a revealed value over VALUE_MAX is cut: the first VALUE_MAX characters, flagged, the whole size stated; masked it is only its size",
      big["raw"]["data"]["blob"].startswith("x" * secret.VALUE_MAX + "\n… (cut for the page") and big["_detail"]["keys"][0]["truncated"] and big["_detail"]["cut"] == 1 and any(x["title"] == "1 value cut for the page" for x in big["_detail"]["findings"])
      and record(d2, "big")["raw"]["data"]["blob"] == f"•••• ({secret.VALUE_MAX + 500} bytes)" and len(json.dumps(d2)) < 60000, len(json.dumps(d2)))
ann = record(d2, "annotated")
check("an annotation under a credential-like key is masked in the summary and the object, shown on reveal; the others are not touched",
      ann["_detail"]["annotations"]["example.com/api-token"].startswith("••••") and ann["raw"]["metadata"]["annotations"]["example.com/api-token"].startswith("••••") and ann["_detail"]["annotations"]["example.com/owner"] == "team-demo"
      and "PLACEHOLDER-annotation-token" not in json.dumps(d2) and secret.detail_of(G2, "keys-demo", "annotated", reveal=True)["raw"]["metadata"]["annotations"]["example.com/api-token"] == "PLACEHOLDER-annotation-token")
emp, fro = record(d2, "empty"), record(d2, "frozen")
check("a secret without data: no keys, a finding says so; an immutable one whose one value was emptied",
      emp["_detail"]["keys"] == [] and "data" not in emp["raw"] and any(x["title"] == "The secret holds no data" for x in emp["_detail"]["findings"]) and fro["immutable"] is True and fro["not_collected"] == 1 and fro["collected"] == 0)

# the read limits: a file over MAX_FILE_BYTES, a link out of the gather
G3 = gather("limits")
put(G3, "namespaces/app-demo/core/secrets.yaml", sec_list(sec("kept", "app-demo")))
put(G3, "namespaces/huge-demo/core/secrets.yaml", sec_list(sec("huge", "huge-demo", "  blob: " + "eQ==" * 1024 + "\n")))
OUTSIDE = os.path.join(WORK, "outside")
os.makedirs(os.path.join(OUTSIDE, "core"))
outside_file = put(OUTSIDE, "secrets.yaml", sec_list(sec("outside", "link-demo", f"  where: {b64('outside-the-gather')}\n")))
os.makedirs(os.path.join(G3, "namespaces", "link-demo", "core"))
os.symlink(outside_file, os.path.join(G3, "namespaces", "link-demo", "core", "secrets.yaml"))
os.symlink(OUTSIDE, os.path.join(G3, "namespaces", "dirlink-demo"))
put(OUTSIDE, "core/secrets.yaml", sec_list(sec("outside-dir", "dirlink-demo")))
old_limit = secret.MAX_FILE_BYTES
secret.MAX_FILE_BYTES = 2048
try:
    d3 = secret.parse(G3)
finally:
    secret.MAX_FILE_BYTES = old_limit
broken = {u["file"]: u["reason"] for u in d3["_unreadable"]}
check("a file over the read limit is not parsed and is named with its size and the limit", [x["name"] for x in d3["secrets"]] == ["kept"] and "over the 2.0 KiB read limit" in broken.get("namespaces/huge-demo/core/secrets.yaml", ""), broken)
check("a file that is a link out of the gather, and a namespace directory that is one, are refused and named - nothing outside the gather is read",
      broken.get("namespaces/link-demo/core/secrets.yaml") == "a link out of the must-gather, not followed" and broken.get("namespaces/dirlink-demo/core/secrets.yaml") == "a link out of the must-gather, not followed"
      and secret.detail_of(G3, "link-demo", "outside") is None and secret.detail_of(G3, "dirlink-demo", "outside-dir") is None, broken)
check("the Findings name the files that were not read (warn)", any(x["severity"] == "warn" and x["title"] == "3 secret files could not be read" for x in secret.findings_for(d3)), secret.findings_for(d3))

G4 = gather("stated-namespace")
put(G4, "namespaces/app-demo/core/secrets.yaml", sec_list(sec("settings", "../../../outside")))
EVENT = "apiVersion: v1\nkind: EventList\nitems:\n- apiVersion: v1\n  kind: Event\n  type: Normal\n  reason: {reason}\n  message: m\n  count: 1\n  lastTimestamp: \"2026-10-12T14:30:12Z\"\n  involvedObject:\n    kind: Secret\n    name: settings\n  metadata:\n    name: settings.1\n"
put(OUTSIDE, "core/events.yaml", EVENT.format(reason="OutsideTheGather"))
put(G4, "namespaces/app-demo/core/events.yaml", EVENT.format(reason="InsideTheGather"))
row4 = secret.parse(G4)["secrets"][0]
d4 = secret.detail_of(G4, row4["namespace"], "settings")
check("a namespace the object states is a label, not a path: the events come from the directory the file is in, in the page's record and in the route's",
      row4["namespace"] == "../../../outside" and [e["reason"] for e in row4["_detail"]["events"]] == ["InsideTheGather"] and d4 is not None and [e["reason"] for e in d4["_detail"]["events"]] == ["InsideTheGather"], row4["_detail"]["events"])

G5 = gather("none")
os.makedirs(os.path.join(G5, "namespaces", "app-demo", "core"))
d5 = secret.parse(G5)
check("a gather without secrets: no records, one INFO finding that says where the parser looked (never a GOOD without data)",
      d5["secrets"] == [] and d5["total"] == 0 and [x["severity"] for x in secret.findings(G5)] == ["info"] and "namespaces/*/core/secrets.yaml" in secret.findings(G5)[0]["detail"])
check("a path that is not a gather at all gives an empty list, never an error", secret.parse(os.path.join(WORK, "no-such-directory"))["secrets"] == [])

# ---------------------------------------------------------------- Used by: every way, every kind, the bounds
def pod_yaml(name, ns, spec):
    return f"apiVersion: v1\nkind: Pod\nmetadata:\n  name: {name}\n  namespace: {ns}\nspec:\n{spec}"


def workload(kind, name, ns, spec, replicas=1):
    return f"apiVersion: apps/v1\nkind: {kind}\nmetadata:\n  name: {name}\n  namespace: {ns}\nspec:\n  replicas: {replicas}\n  template:\n    spec:\n" + "".join("      " + line + "\n" for line in spec.splitlines())


def workload_list(kind, *items):
    return f"apiVersion: apps/v1\nkind: {kind}List\nitems:\n" + "".join("- " + it.replace("\n", "\n  ").rstrip(" ") for it in items)


def users_of(result, name, ns="shop-demo"):
    return [x for x in result["secrets"] if x["namespace"] == ns and x["name"] == name][0]["_detail"]["used_by"]


# made up here, at run time: what the secret holds and what a pod that reads it has as a plain env value
HELD = "-".join(("made", "up", "value", str(os.getpid())))
PLAIN_ENV = "-".join(("plain", "env", "value", str(os.getpid())))
ENV_FROM = "  containers:\n  - name: web\n    envFrom:\n    - secretRef:\n        name: {name}\n"
PULL = "  imagePullSecrets:\n  - name: shop-pull\n"
G6 = gather("used-by")
put(G6, "namespaces/shop-demo/core/secrets.yaml", sec_list(sec("shop-login", "shop-demo", f"  password: {b64(HELD)}\n"), sec("shop-routes", "shop-demo"), sec("shop-pull", "shop-demo", kind="kubernetes.io/dockerconfigjson"), sec("unused", "shop-demo"), sec("many", "shop-demo")))
put(G6, "namespaces/other-demo/core/secrets.yaml", sec_list(sec("shop-login", "other-demo")))
# web-0 reads shop-login every way a pod spec can, in an init container too, and a config map of the same name
put(G6, "namespaces/shop-demo/pods/web-0/web-0.yaml", pod_yaml("web-0", "shop-demo",
    PULL
    + "  volumes:\n  - name: creds\n    secret:\n      secretName: shop-login\n  - name: v\n    projected:\n      sources:\n      - serviceAccountToken:\n          path: token\n      - secret:\n          name: shop-login\n"
    "  - name: conf\n    configMap:\n      name: shop-routes\n"
    "  initContainers:\n  - name: setup\n    env:\n    - name: DB_PASSWORD\n      valueFrom:\n        secretKeyRef:\n          name: shop-login\n          key: password\n"
    "  containers:\n  - name: web\n    envFrom:\n    - secretRef:\n        name: shop-login\n    - configMapRef:\n        name: shop-routes\n"
    f"    env:\n    - name: PLAIN\n      value: shop-login\n    - name: OTHER\n      value: {PLAIN_ENV}\n    - name: ROUTE\n      valueFrom:\n        secretKeyRef:\n          name: shop-routes\n          key: upstream\n"))
put(G6, "namespaces/shop-demo/pods/idle-0/idle-0.yaml", pod_yaml("idle-0", "shop-demo", "  containers:\n  - name: idle\n"))
put(G6, "namespaces/shop-demo/pods/broken-0/broken-0.yaml", "spec:\n  volumes: [unclosed\n")
put(OUTSIDE, "linked.yaml", pod_yaml("linked-0", "shop-demo", ENV_FROM.format(name="shop-login")))
os.makedirs(os.path.join(G6, "namespaces", "shop-demo", "pods", "linked-0"))
os.symlink(os.path.join(OUTSIDE, "linked.yaml"), os.path.join(G6, "namespaces", "shop-demo", "pods", "linked-0", "linked-0.yaml"))
put(G6, "namespaces/other-demo/pods/web-9/web-9.yaml", pod_yaml("web-9", "other-demo", ENV_FROM.format(name="shop-login")))
for kind, plural in (("Deployment", "deployments"), ("StatefulSet", "statefulsets"), ("DaemonSet", "daemonsets")):
    put(G6, f"namespaces/shop-demo/apps/{plural}.yaml", workload_list(kind, workload(kind, "shop-" + plural[:-1], "shop-demo", ENV_FROM.format(name="shop-login") + PULL), workload(kind, "plain-" + plural[:-1], "shop-demo", "  containers:\n  - name: c\n")))
put(G6, "namespaces/shop-demo/apps/replicasets.yaml", workload_list("ReplicaSet", workload("ReplicaSet", "shop-deployment-new", "shop-demo", ENV_FROM.format(name="shop-login")),
                                                                    workload("ReplicaSet", "shop-deployment-old", "shop-demo", ENV_FROM.format(name="shop-login"), replicas=0)))
# "many": one pod that reads 15 keys of it, and seven pods that read it once each
put(G6, "namespaces/shop-demo/pods/keys-0/keys-0.yaml", pod_yaml("keys-0", "shop-demo", "  containers:\n  - name: c\n    env:\n" + "".join(f"    - name: K{i}\n      valueFrom:\n        secretKeyRef:\n          name: many\n          key: k{i}\n" for i in range(15))))
for i in range(7):
    put(G6, f"namespaces/shop-demo/pods/many-{i}/many-{i}.yaml", pod_yaml(f"many-{i}", "shop-demo", ENV_FROM.format(name="many")))
d6 = secret.parse(G6)
u6 = users_of(d6, "shop-login")
check("Used by: the workloads first (Deployment, StatefulSet, DaemonSet, ReplicaSet), then the pods; a workload that does not read it is not listed, a ReplicaSet scaled to zero (an old revision) neither",
      [(x["kind"], x["name"]) for x in u6["items"]] == [("Deployment", "shop-deployment"), ("StatefulSet", "shop-statefulset"), ("DaemonSet", "shop-daemonset"), ("ReplicaSet", "shop-deployment-new"), ("Pod", "web-0")]
      and u6["total"] == 5 and u6["items"][0]["uses"] == ["envFrom (web)"], u6)
check("Used by: every way a pod spec reads a secret, in the spec's order - a volume, a projected volume, an init container's env key, envFrom; a plain value that is its name and a config map of its name are not uses",
      u6["items"][-1]["uses"] == ["volume creds", "projected volume v", "env DB_PASSWORD (setup): key password", "envFrom (web)"], u6["items"][-1])
check("Used by: imagePullSecrets, of a workload's pod template and of a pod, read 'image pull secret'",
      users_of(d6, "shop-pull")["items"] == [{"kind": k, "name": n, "uses": ["image pull secret"]} for k, n in (("Deployment", "shop-deployment"), ("StatefulSet", "shop-statefulset"), ("DaemonSet", "shop-daemonset"), ("Pod", "web-0"))], users_of(d6, "shop-pull"))
check("Used by is per namespace and per kind: the same name in another namespace has its own pod; a secret read through one env key (the config map of its name is not it); one nothing reads",
      users_of(d6, "shop-login", "other-demo")["items"] == [{"kind": "Pod", "name": "web-9", "uses": ["envFrom (web)"]}]
      and users_of(d6, "shop-routes")["items"] == [{"kind": "Pod", "name": "web-0", "uses": ["env ROUTE (web): key upstream"]}] and users_of(d6, "unused") == {"namespace": "shop-demo", "items": [], "total": 0, "pods_unread": 0}, users_of(d6, "shop-routes"))
check("Used by: a pod file that is a link out of the gather is not read, a broken one is skipped (the Pods page names it), the rest still lists",
      "linked-0" not in json.dumps(d6) and "broken-0" not in json.dumps([x["_detail"]["used_by"] for x in d6["secrets"]]) and not d6["_unreadable"])
dump6 = json.dumps(d6, ensure_ascii=False)
check("Used by never shows a value: neither what the secret holds (nor its base64) nor a plain env value of a pod that reads it is anywhere in the page's data; the key's name is",
      HELD not in dump6 and b64(HELD) not in dump6 and PLAIN_ENV not in dump6 and "key password" in dump6 and [x for x in d6["secrets"] if x["namespace"] == "shop-demo" and x["name"] == "shop-login"][0]["raw"]["data"]["password"] == f"•••• ({len(HELD)} bytes)", dump6[:300])
many = users_of(d6, "many")
check("Used by: the ways one user reads it are listed up to USES_MAX, the rest counted", many["items"][0]["name"] == "keys-0" and len(many["items"][0]["uses"]) == _objects.USES_MAX + 1 and many["items"][0]["uses"][-1] == "… 3 more", many["items"][0])
old_bounds = (_objects.PODS_SCANNED_MAX, _objects.USERS_MAX)
_objects.PODS_SCANNED_MAX, _objects.USERS_MAX = 6, 2
try:
    b6 = secret.parse(G6)
finally:
    _objects.PODS_SCANNED_MAX, _objects.USERS_MAX = old_bounds
bm = users_of(b6, "many")
check("the bounds, the Config Maps': at most PODS_SCANNED_MAX pod manifests of a namespace are read (by name; the rest counted), at most USERS_MAX users listed (the total says the rest)",
      [x["name"] for x in bm["items"]] == ["keys-0", "many-0"] and bm["total"] == 3 and bm["pods_unread"] == 6 and users_of(b6, "shop-login")["total"] == 4, bm)
r6 = secret.detail_of(G6, "shop-demo", "shop-login", reveal=True)
check("the route's record (Reveal) is the values only - Used by stays in the page's own record - and the AI context has no Used by", "used_by" not in r6["_detail"] and r6["raw"]["data"]["password"] == HELD and "used_by" not in json.dumps(secret.ai_context(d6)))

# ---------------------------------------------------------------- the registry and the route
from flask import Flask  # noqa: E402
import log_viewer  # noqa: E402

subs = log_viewer.PARSERS["mustgather"]["workloads"]["sub_tabs"]
check("the tab is registered under Workloads, right after Config Map, with its label and icon; its template exists",
      list(subs)[list(subs).index("configmap") + 1] == "secret" and subs["secret"] == {"module": "parsers.mustgather.secret", "icon": "fas fa-key", "label": "Secret"} and os.path.isfile(os.path.join(BACKEND, "templates", "tabs", "mustgather_secret.html")) and "secret" in workloads.SUBS)
check("a deep link by the sub-tab's own id resolves to its group", log_viewer._resolve_tab("mustgather", "secret", None) == ("workloads", "secret"))
check("Security & Certificates still holds the TLS Secret Expiration page (the certificates are parsed there, once)", "tls_secrets" in log_viewer.PARSERS["mustgather"]["security"]["sub_tabs"] and "secret" not in log_viewer.PARSERS["mustgather"]["security"]["sub_tabs"])
app = Flask(__name__, template_folder=os.path.join(BACKEND, "templates"))
app.register_blueprint(log_viewer.log_viewer)
client = app.test_client()
tabs = client.post("/get_tabs", json={"report_type": "mustgather", "directory": GATHER}).get_json()["tabs"]
check("/get_tabs lists Secret under Workloads", any(t["tab_name"] == "workloads" and any(sub == {"tab_name": "secret", "icon": "fas fa-key", "label": "Secret"} for sub in t["sub_tabs"]) for t in tabs))
html = client.post("/load_tab", json={"report_type": "mustgather", "tab": "workloads", "sub_tab": "secret", "directory": GATHER}).get_json().get("html", "")
check("/load_tab renders the page on the shared pieces: the Findings strip, the filter bar with the page's search field, the detail page, the shared detail of keyed values, the records as data",
      'class="ui-findings"' in html and "data-ui-search" in html and 'id="secretDetail"' in html and "window.diagDetail" in html and '"name": "payments-api-secrets"' in html and "K.keyed({" in html and "route: '/mustgather_secret'" in html, html[:300])
check("the page's HTML holds masks and sizes only: no placeholder, no base64 of one, no certificate text", "\\u2022\\u2022\\u2022\\u2022 (32 bytes)" in html and TOKEN not in html and b64(TOKEN) not in html and CLIENT not in html and "BEGIN CERTIFICATE" not in html and "UkVEQUNURUQ" not in html and "REDACTED" not in html)
res = client.post("/get_tab_data", json={"report_type": "mustgather", "tab": "workloads", "sub_tab": "secret", "directory": GATHER})
ctx = res.get_json()
check("the page's HTML carries Used by in its records (the detail draws it without a request): who and how, no value", '"used_by"' in html and '"image pull secret"' in html and '"env API_TOKEN (api): key api-token"' in html)
check("/get_tab_data (the AI context) is ai_context(): the rows, no object and no value of any secret (masked or not)",
      ctx["data"]["total"] == 12 and len(ctx["data"]["secrets"]) == 12 and "raw" not in ctx["data"]["secrets"][0] and "\\u2022" not in res.get_data(as_text=True) and "••••" not in res.get_data(as_text=True) and TOKEN not in res.get_data(as_text=True))
res = client.post("/mustgather_secret", json={"directory": GATHER, "namespace": "payments-demo", "name": "payments-api-secrets"})
body = res.get_json()
check("/mustgather_secret: the record, masked by default", res.status_code == 200 and body["name"] == "payments-api-secrets" and body["_detail"]["masked"] == 3 and TOKEN not in res.get_data(as_text=True) and body["raw"]["data"]["api-token"] == "•••• (32 bytes)")
res = client.post("/mustgather_secret", json={"directory": GATHER, "namespace": "payments-demo", "name": "payments-api-secrets", "reveal": True})
check("/mustgather_secret with \"reveal\": true: the values decoded (the explicit Reveal)", res.status_code == 200 and res.get_json()["_detail"]["revealed"] is True and res.get_json()["raw"]["data"]["api-token"] == TOKEN)
for label, value in (("the string \"true\"", "true"), ("1", 1), ("\"yes\"", "yes")):
    res = client.post("/mustgather_secret", json={"directory": GATHER, "namespace": "payments-demo", "name": "payments-api-secrets", "reveal": value})
    check(f"only the boolean true reveals: {label} stays masked", res.status_code == 200 and res.get_json()["_detail"]["revealed"] is False and TOKEN not in res.get_data(as_text=True))
check("an unknown secret is 404 with a readable reason; a missing, empty, non-text or over-long name or namespace is 400",
      client.post("/mustgather_secret", json={"directory": GATHER, "namespace": "payments-demo", "name": "nope"}).status_code == 404
      and client.post("/mustgather_secret", json={"directory": GATHER, "namespace": "payments-demo", "name": "nope"}).get_json()["error"] == "no such secret in this must-gather"
      and client.post("/mustgather_secret", json={"directory": GATHER, "namespace": "payments-demo"}).status_code == 400
      and client.post("/mustgather_secret", json={"directory": GATHER, "namespace": "", "name": "x"}).status_code == 400
      and client.post("/mustgather_secret", json={"directory": GATHER, "namespace": ["payments-demo"], "name": "payments-api-secrets"}).status_code == 400
      and client.post("/mustgather_secret", json={"directory": GATHER, "namespace": "payments-demo", "name": "x" * 300}).status_code == 400)
check("a path-shaped name or namespace finds nothing; a config map's name is not a secret (and the config map route does not serve a secret)",
      client.post("/mustgather_secret", json={"directory": GATHER, "namespace": "payments-demo/../payments-demo", "name": "payments-api-secrets"}).status_code == 404
      and client.post("/mustgather_secret", json={"directory": GATHER, "namespace": "payments-demo", "name": "payments-config"}).status_code == 404
      and client.post("/mustgather_configmap", json={"directory": GATHER, "namespace": "payments-demo", "name": "payments-api-secrets", "reveal": True}).status_code == 404
      and client.post("/mustgather_configmap", json={"directory": GATHER, "namespace": "payments-demo", "name": "payments-config"}).status_code == 200)
check("the directory goes through the tabs' containment: none or one that does not exist is refused",
      client.post("/mustgather_secret", json={"namespace": "payments-demo", "name": "payments-api-secrets"}).status_code == 400
      and client.post("/mustgather_secret", json={"directory": os.path.join(WORK, "no-such-directory"), "namespace": "payments-demo", "name": "payments-api-secrets"}).status_code in (400, 403))

shutil.rmtree(WORK, ignore_errors=True)
print(f"\n{FAILED} check(s) failed" if FAILED else "\nAll checks passed")
sys.exit(1 if FAILED else 0)
