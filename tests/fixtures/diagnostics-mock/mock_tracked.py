"""What Security > Tracked Issues reads (backend/parsers/_tracked/catalogue.py), for both synthetic reports. Every
value is invented; only the issue ids and the fixed builds are the public ones of the catalogue's entries.

The must-gather (CVE-2026-130877, External Secrets Operator installed through OLM Classic):

    planted   the operator's ClusterServiceVersion and Subscription in external-secrets-operator, the way
              `oc adm inspect -A olm` writes them (one object per file); the OLMConfig `cluster` leaves role
              aggregation on -> Affected;
              one audit event of its own rotated file: `alice` updates the SecretStore demo-app/example-store - what
              the entry's sign links to on the Audit page (filters: resource secretstores, verb create/update/patch)
    quiet     no such operator; the OLMConfig is there -> Not affected

The sosreport (CVE-2026-136270, glibc on RHEL 9; RHSA-2026:111466, openssl-libs):

    planted   glibc as the host has it (2.34-100.el9_4.2: older than the fixed 2.34-290.el9_9.2) -> Affected
    quiet     the glibc line of installed-rpms is the fixed build -> Not affected
    both      openssl-libs is not installed -> Not affected"""
import os

ESO_NS = "external-secrets-operator"
ESO_CSV = "external-secrets-operator.v1.0.0"
ESO_PACKAGE = "openshift-external-secrets-operator"
GLIBC_FIXED = "2.34-290.el9_9.2"


def write_mustgather(t):
    import mock_mustgather as m
    group = "operators.coreos.com"
    t.yaml(f"cluster-scoped-resources/{group}/olmconfigs/cluster.yaml", {
        "apiVersion": f"{group}/v1", "kind": "OLMConfig", "metadata": m.meta("cluster", created=m.ago(days=200), uid_seed=901),
        "spec": {"features": {"disableCopiedCSVs": False}},        # role aggregation is not turned off
        "status": {"conditions": [m.cond("DisabledCopiedCSVs", "False", "NoCopiedCSVsDisabled", "Copied CSVs are enabled and present across the cluster", when=m.ago(days=200))]}})
    if m.QUIET:
        return
    item = m.csv(ESO_NS, ESO_CSV, "External Secrets Operator for Red Hat OpenShift", "1.0.0", 902, crd_kind="SecretStore", created=m.ago(days=40))
    item["spec"]["provider"] = {"name": "Red Hat"}
    item["spec"]["customresourcedefinitions"]["owned"] = [
        {"name": f"{plural}.external-secrets.io", "kind": kind, "version": "v1", "displayName": kind, "description": "A made-up custom resource."}
        for plural, kind in (("secretstores", "SecretStore"), ("clustersecretstores", "ClusterSecretStore"), ("externalsecrets", "ExternalSecret"))]
    t.yaml(f"namespaces/{ESO_NS}/{group}/clusterserviceversions/{ESO_CSV}.yaml", item)
    sub = m.subscription(ESO_NS, ESO_PACKAGE, "stable-v1", "redhat-operators", 903, installed=ESO_CSV, current=ESO_CSV, source_ns="openshift-marketplace")
    t.yaml(f"namespaces/{ESO_NS}/{group}/subscriptions/{ESO_PACKAGE}.yaml", sub)
    write_sign(t, m.COLLECTED)


SIGN_FILE = "audit_logs/kube-apiserver/master-1-audit-2026-10-12T13-10-12.000.log.gz"


def sign_event(collected):
    """The planted sign: a namespace user changes a SecretStore (a made-up user, a documentation address)."""
    import random
    from datetime import timedelta
    import mock_audit_logs as a
    ev = a.event(random.Random(20261213), collected - timedelta(minutes=95), "alice", ["developers", "system:authenticated"], "oc/4.16.0 (linux/amd64) kubernetes/abcdef0", "198.51.100.23",
                 "update", "external-secrets.io", "secretstores", "demo-app", "example-store", 200, "kube-apiserver",
                 reason='RBAC: allowed by RoleBinding "developers-edit/demo-app" of ClusterRole "edit" to User "alice"', latency_ms=12)
    return {k: v for k, v in ev.items() if not k.startswith("_")}


def write_sign(t, collected):
    import json
    import mock_audit_logs as a
    t.write_bytes(SIGN_FILE, a._gz(json.dumps(sign_event(collected), separators=(",", ":")) + "\n"))


def write_sosreport(t, quiet):
    if not quiet:
        return
    path = os.path.join(t.base, "installed-rpms")
    with open(path, encoding="utf-8") as fh:
        lines = fh.read().splitlines()
    out = []
    for line in lines:
        nvra, _, when = line.partition(" ")
        if nvra.startswith("glibc-2."):
            line = f"glibc-{GLIBC_FIXED}.x86_64".ljust(70) + when.strip()
        out.append(line)
    t.write("installed-rpms", "\n".join(out) + "\n")
