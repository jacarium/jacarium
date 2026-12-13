"""The made-up objects of the mock must-gather's Service, Route, Ingress, storage, Job / CronJob and OLM pages
(mock_mustgather.py calls write()). Every name, address and certificate is invented: the addresses that are not the
mock's own pod addresses come from the documentation ranges (192.0.2.0/24, 198.51.100.0/24), the hosts end in
example.test, and the three certificates were generated for these host names alone (self-signed, their keys thrown
away - a private key is never part of the fixture).

Both shapes a gather holds a kind in are written: a list per namespace in one namespace, an object per file in the
other (and for the cluster-scoped kinds: PersistentVolumes one per file, StorageClasses as a list).

Planted, one object per flag of a page (none of them in the quiet variant):

    Service                 demo-batch selects no pod; payments-worker has no ready endpoint
    Route                   demo-legacy: its Service is missing and its certificate expired; demo-web: the
                            certificate expires in 19 days; payments-admin: not admitted
    Ingress                 demo-web: one path names a Service that is missing
    PersistentVolumeClaim   payments-archive Pending with a StorageClass that is missing; payments-old Lost
    PersistentVolume        pv-demo-0003 Released, pv-demo-0004 Failed
    StorageClass            two marked default
    Job                     demo-migrate-schema Failed, demo-report-28811880 active, payments-settle-28811520 retrying
    CronJob                 demo-cleanup suspended, demo-backup's last schedule 9 hours old for an hourly schedule
    InstallPlan             install-x4k9q waits for a Manual approval, install-f3h8n Failed
    CatalogSource           example-partner-catalog TRANSIENT_FAILURE
    OperatorGroup           two in demo-app
"""
# self-signed, for the host names of the mock's Routes; the times are fixed against COLLECTED (2026-10-12)
CERT_SOON = ("-----BEGIN CERTIFICATE-----\nMIIBrzCCAVagAwIBAgIUODkfphr7Q8o26FoUXruxweshV18wCgYIKoZIzj0EAwIw\nQDEoMCYGA1UEAwwfZGVtby13ZWIuYXBwcy5kZW1vLmV4YW1wbGUudGVzdDEUMBIG\n"
             "A1UECgwLRXhhbXBsZSBPcmcwHhcNMjUxMTAxMDAwMDAwWhcNMjYxMTAxMTIwMDAw\nWjBAMSgwJgYDVQQDDB9kZW1vLXdlYi5hcHBzLmRlbW8uZXhhbXBsZS50ZXN0MRQw\nEgYDVQQKDAtFeGFtcGxlIE9yZzBZMBMGByqGSM49AgEGCCqGSM49AwEHA0IABOcU\n"
             "tuJIuPDsNaRhBLcshSC/TjmMddwT/49ONpZSdHG3NYj1j1kKHQlOqlxKeHVxmxCf\nY80ZQtc2p+J9uVd0Rd+jLjAsMCoGA1UdEQQjMCGCH2RlbW8td2ViLmFwcHMuZGVt\nby5leGFtcGxlLnRlc3QwCgYIKoZIzj0EAwIDRwAwRAIgDumoODmd5HuvgqrE98xt\n"
             "DExU38YES9LtsxUAVs4qj1MCIFUR28+wLSh3N5v7Qjfk+3pRDRPMjTFxdr3ukYqM\njO5s\n-----END CERTIFICATE-----\n")       # demo-web.apps.demo.example.test, not after 2026-11-01
CERT_EXPIRED = ("-----BEGIN CERTIFICATE-----\nMIIBuTCCAV+gAwIBAgIUIQXMJlCeYN5jmt40EXu7YKF7YAkwCgYIKoZIzj0EAwIw\nQzErMCkGA1UEAwwiZGVtby1sZWdhY3kuYXBwcy5kZW1vLmV4YW1wbGUudGVzdDEU\n"
                "MBIGA1UECgwLRXhhbXBsZSBPcmcwHhcNMjUwOTMwMDAwMDAwWhcNMjYwOTMwMTIw\nMDAwWjBDMSswKQYDVQQDDCJkZW1vLWxlZ2FjeS5hcHBzLmRlbW8uZXhhbXBsZS50\nZXN0MRQwEgYDVQQKDAtFeGFtcGxlIE9yZzBZMBMGByqGSM49AgEGCCqGSM49AwEH\n"
                "A0IABIbjdGmeruF0ktFlGu8EgNyQZkDC335nxYTamIJ81TUQKajUzrpAhRQARKPg\nj2CY/xIECRZz46xJUYhM2m4wWkejMTAvMC0GA1UdEQQmMCSCImRlbW8tbGVnYWN5\nLmFwcHMuZGVtby5leGFtcGxlLnRlc3QwCgYIKoZIzj0EAwIDSAAwRQIgZ+3Mlwv9\n"
                "+iCBCBNhkn2b2tIFk19ZYi8gAbF9GWCRb/MCIQDLr5Aq6dnONJgHwIwUsoU1Ibqf\n9VXwr2i5/kaCaw0y6w==\n-----END CERTIFICATE-----\n")   # demo-legacy.apps.demo.example.test, not after 2026-09-30
CERT_VALID = ("-----BEGIN CERTIFICATE-----\nMIIBsTCCAVagAwIBAgIUcCdOQlCYq3HdJ6R6B39ZIAA7eq8wCgYIKoZIzj0EAwIw\nQDEoMCYGA1UEAwwfcGF5bWVudHMuYXBwcy5kZW1vLmV4YW1wbGUudGVzdDEUMBIG\n"
              "A1UECgwLRXhhbXBsZSBPcmcwHhcNMjYwMTAxMDAwMDAwWhcNMjgwMTAxMTIwMDAw\nWjBAMSgwJgYDVQQDDB9wYXltZW50cy5hcHBzLmRlbW8uZXhhbXBsZS50ZXN0MRQw\nEgYDVQQKDAtFeGFtcGxlIE9yZzBZMBMGByqGSM49AgEGCCqGSM49AwEHA0IABMRZ\n"
              "c8rAhtqBRM/qQxM45/j8LMQs+hyTqDHGE3raXx01k5qCvyIO5K64jcQthtcXncus\n6kQaR9CTb4AWVwYf/QGjLjAsMCoGA1UdEQQjMCGCH3BheW1lbnRzLmFwcHMuZGVt\nby5leGFtcGxlLnRlc3QwCgYIKoZIzj0EAwIDSQAwRgIhAJXVEnc06AkIAo2k8OYe\n"
              "tKtbtFPOjy/ZuR6DLcUaIsCFAiEA7uJuQ2QRvUu9ThaaOqesxrxAVB+bgBYowAsX\n+Od19Zc=\n-----END CERTIFICATE-----\n")   # payments.apps.demo.example.test, not after 2028-01-01
KEY_PLACEHOLDER = "not-a-key: the fixture holds no private key (the page must mask this value all the same)"
OLM_API = "operators.coreos.com/v1alpha1"
APPS = "apps.demo.example.test"


def _list(kind, api, items):
    return {"apiVersion": api, "kind": kind + "List", "metadata": {"resourceVersion": ""}, "items": items}


def write(t):
    import mock_mustgather as m
    quiet, meta, ago, cond = m.QUIET, m.meta, m.ago, m.cond

    def ref(kind, name, seed, api="batch/v1"):
        return {"apiVersion": api, "blockOwnerDeletion": True, "controller": True, "kind": kind, "name": name, "uid": f"{seed:08x}-aaaa-4bbb-8ccc-{seed:012x}"}

    # ------------------------------------------------------------ Services, EndpointSlices / Endpoints
    def service(ns, name, seed, selector, ports, cluster_ip, kind="ClusterIP", **spec):
        return {"apiVersion": "v1", "kind": "Service", "metadata": meta(name, ns, labels={"app": name}, uid_seed=seed),
                "spec": {"clusterIP": cluster_ip, "clusterIPs": [cluster_ip], "internalTrafficPolicy": "Cluster", "ipFamilies": ["IPv4"], "ipFamilyPolicy": "SingleStack",
                         "ports": ports, **({"selector": selector} if selector else {}), "sessionAffinity": "None", "type": kind, **spec},
                "status": {"loadBalancer": {}}}

    def port(number, target, name=None):
        return {**({"name": name} if name else {}), "port": number, "protocol": "TCP", "targetPort": target}

    def endpoint(ip, pod, node, ready=True):
        return {"addresses": [ip], "conditions": {"ready": ready, "serving": ready, "terminating": False}, "nodeName": node, "targetRef": {"kind": "Pod", "name": pod, "namespace": "demo-app"}}

    def eslice(ns, svc, suffix, seed, endpoints, port_number):
        return {"apiVersion": "discovery.k8s.io/v1", "kind": "EndpointSlice", "addressType": "IPv4",
                "metadata": meta(f"{svc}-{suffix}", ns, labels={"kubernetes.io/service-name": svc, "endpointslice.kubernetes.io/managed-by": "endpointslice-controller.k8s.io"}, uid_seed=seed),
                "endpoints": endpoints, "ports": [{"name": "", "port": port_number, "protocol": "TCP"}]}

    ns = "demo-app"   # one object per file (the namespace's services.yaml already lists demo-web)
    demo_services = [service(ns, "demo-cache", 501, {"app": "demo-cache"}, [port(6379, 6379)], "172.30.41.8"),
                     {"apiVersion": "v1", "kind": "Service", "metadata": meta("demo-external", ns, uid_seed=502), "spec": {"externalName": "legacy.example.test", "sessionAffinity": "None", "type": "ExternalName"}, "status": {"loadBalancer": {}}}]
    if not quiet:   # planted: a selector no pod of the namespace carries
        demo_services.append(service(ns, "demo-batch", 503, {"app": "demo-batch"}, [port(8080, 8080, "http")], "172.30.41.9"))
    for s in demo_services:
        t.yaml(f"namespaces/{ns}/core/services/{s['metadata']['name']}.yaml", s)
    slices = [eslice(ns, "demo-web", "x7k2p", 504, [endpoint("10.128.6.15", "demo-web-7d9f8b6c5-abcde", "worker-0"), endpoint("10.128.4.22", "demo-web-7d9f8b6c5-fghij", "master-2"),
                                                      endpoint("10.128.8.31", "demo-web-7d9f8b6c5-klmno", "worker-1", ready=quiet)], 8080),
              eslice(ns, "demo-cache", "m4n8q", 505, [endpoint("10.128.6.16", "demo-cache-6c8d7f9b4-pqrst", "worker-0")], 6379)]
    if not quiet:
        slices.append(eslice(ns, "demo-batch", "c5v1b", 506, [], 8080))
    t.yaml(f"namespaces/{ns}/discovery.k8s.io/endpointslices.yaml", _list("EndpointSlice", "discovery.k8s.io/v1", slices))

    ns = "payments-demo"   # a list, with the older Endpoints objects behind it
    lb = {"ingress": [{"ip": "192.0.2.40"}]}
    api = service(ns, "payments-api", 511, {"app": "payments-api"}, [port(443, 8443, "https")], "172.30.52.10", kind="LoadBalancer", externalTrafficPolicy="Cluster")
    api["status"] = {"loadBalancer": lb}
    t.yaml(f"namespaces/{ns}/core/services.yaml", _list("Service", "v1", [
        api, service(ns, "payments-worker", 512, {"app": "payments-worker"}, [port(9100, 9100, "metrics")], "172.30.52.11"),
        service(ns, "postgres-demo", 513, {"app": "postgres-demo"}, [port(5432, 5432, "postgres")], "None")]))

    def address(ip, pod, node):
        return {"ip": ip, "nodeName": node, "targetRef": {"kind": "Pod", "name": pod, "namespace": ns}}

    def endpoints(name, seed, ready, not_ready, port_number):
        subset = {**({"addresses": ready} if ready else {}), **({"notReadyAddresses": not_ready} if not_ready else {}), "ports": [{"port": port_number, "protocol": "TCP"}]}
        return {"apiVersion": "v1", "kind": "Endpoints", "metadata": meta(name, ns, labels={"app": name}, uid_seed=seed), "subsets": [subset]}

    worker = [address("10.128.2.77", "payments-worker-7b8c9d0e1-efghi", "master-1")]
    t.yaml(f"namespaces/{ns}/core/endpoints.yaml", _list("Endpoints", "v1", [
        endpoints("payments-api", 514, [address("10.128.0.55", "payments-api-5f6d7c8b9-uvwxy", "master-0"), address("10.128.6.40", "payments-api-5f6d7c8b9-zabcd", "worker-0")], [], 8443),
        endpoints("payments-worker", 515, worker if quiet else [], [] if quiet else worker, 9100),   # planted: the one pod is not ready
        endpoints("postgres-demo", 516, [address("10.128.6.41", "postgres-demo-0", "worker-0")], [], 5432)]))

    # ------------------------------------------------------------ Routes, Ingresses
    def route(ns, name, seed, to, target, termination="edge", cert=None, key=None, admitted=True, reason="", message="", path=None, insecure="Redirect"):
        host = f"{name}.{APPS}"
        tls = {"termination": termination, "insecureEdgeTerminationPolicy": insecure, **({"certificate": cert} if cert else {}), **({"key": key} if key else {})}
        return {"apiVersion": "route.openshift.io/v1", "kind": "Route", "metadata": meta(name, ns, labels={"app": to}, uid_seed=seed, annotations={"openshift.io/host.generated": "true"}),
                "spec": {"host": host, **({"path": path} if path else {}), "port": {"targetPort": target}, "tls": tls, "to": {"kind": "Service", "name": to, "weight": 100}, "wildcardPolicy": "None"},
                "status": {"ingress": [{"conditions": [cond("Admitted", "True" if admitted else "False", reason, message, ago(days=9))], "host": host, "routerCanonicalHostname": f"router-default.{APPS}",
                                        "routerName": "default", "wildcardPolicy": "None"}]}}

    ns = "demo-app"
    demo_routes = [route(ns, "demo-web", 521, "demo-web", 8080, cert=None if quiet else CERT_SOON)]   # planted: the certificate ends 19 days after the gather
    if not quiet:   # planted: the Service is gone and the certificate expired 12 days before the gather
        demo_routes.append(route(ns, "demo-legacy", 522, "demo-legacy", "http", cert=CERT_EXPIRED, insecure="Allow"))
    for r in demo_routes:
        t.yaml(f"namespaces/{ns}/route.openshift.io/routes/{r['metadata']['name']}.yaml", r)
    ns = "payments-demo"
    pay_routes = [route(ns, "payments", 523, "payments-api", "https", termination="reencrypt", cert=CERT_VALID, key=KEY_PLACEHOLDER)]
    if not quiet:   # planted: the router refused the host
        pay_routes.append(route(ns, "payments-admin", 524, "payments-api", "https", termination="passthrough", admitted=False, reason="HostAlreadyClaimed",
                                message=f"route payments in namespace payments-demo already exposes payments-admin.{APPS} and is older", path=None))
    t.yaml(f"namespaces/{ns}/route.openshift.io/routes.yaml", _list("Route", "route.openshift.io/v1", pay_routes))

    def backend(name, number):
        return {"service": {"name": name, "port": {"number": number}}}
    paths = [{"backend": backend("demo-web", 80), "path": "/", "pathType": "Prefix"}]
    if not quiet:   # planted: a path to a Service that is not there
        paths.append({"backend": backend("demo-batch-v2", 8080), "path": "/batch", "pathType": "Prefix"})
    t.yaml("namespaces/demo-app/networking.k8s.io/ingresses.yaml", _list("Ingress", "networking.k8s.io/v1", [
        {"apiVersion": "networking.k8s.io/v1", "kind": "Ingress", "metadata": meta("demo-web", "demo-app", labels={"app": "demo-web"}, uid_seed=525),
         "spec": {"ingressClassName": "openshift-default", "rules": [{"host": "demo.example.test", "http": {"paths": paths}}], "tls": [{"hosts": ["demo.example.test"], "secretName": "demo-web-tls"}]},
         "status": {"loadBalancer": {"ingress": [{"hostname": f"router-default.{APPS}"}]}}}]))

    # ------------------------------------------------------------ PersistentVolumeClaims, PersistentVolumes, StorageClasses
    def pvc(ns, name, seed, cls, size, phase="Bound", volume=None, created=None):
        return {"apiVersion": "v1", "kind": "PersistentVolumeClaim", "metadata": meta(name, ns, uid_seed=seed, created=created, annotations={"volume.kubernetes.io/storage-provisioner": "csi.example.test"}),
                "spec": {"accessModes": ["ReadWriteOnce"], "resources": {"requests": {"storage": size}}, "storageClassName": cls, "volumeMode": "Filesystem", **({"volumeName": volume} if volume else {})},
                "status": {"phase": phase, **({"accessModes": ["ReadWriteOnce"], "capacity": {"storage": size}} if phase == "Bound" else {})}}

    ns = "payments-demo"
    claims = [pvc(ns, "data-postgres-demo-0", 531, "example-fast", "20Gi", volume="pv-demo-0001")]
    if not quiet:   # planted: a class that does not exist (the claim stays Pending), a claim whose volume is gone
        claims += [pvc(ns, "payments-archive", 532, "example-archive", "100Gi", phase="Pending", created=ago(hours=5)), pvc(ns, "payments-old", 533, "example-fast", "5Gi", phase="Lost", volume="pv-demo-0009")]
    t.yaml(f"namespaces/{ns}/core/persistentvolumeclaims.yaml", _list("PersistentVolumeClaim", "v1", claims))
    t.yaml("namespaces/demo-app/core/persistentvolumeclaims/demo-cache-data.yaml", pvc("demo-app", "demo-cache-data", 534, "example-nfs", "2Gi", volume="pv-demo-0002"))

    def pv(name, seed, cls, size, phase, source, claim=None, reclaim="Delete", **status):
        return {"apiVersion": "v1", "kind": "PersistentVolume", "metadata": meta(name, uid_seed=seed, annotations={"pv.kubernetes.io/provisioned-by": "csi.example.test"}),
                "spec": {"accessModes": ["ReadWriteOnce"], "capacity": {"storage": size}, **({"claimRef": {"apiVersion": "v1", "kind": "PersistentVolumeClaim", "namespace": claim[0], "name": claim[1]}} if claim else {}),
                         "persistentVolumeReclaimPolicy": reclaim, "storageClassName": cls, "volumeMode": "Filesystem", **source},
                "status": {"phase": phase, **status}}

    def csi(handle):
        return {"csi": {"driver": "csi.example.test", "fsType": "ext4", "volumeHandle": handle}}
    volumes = [pv("pv-demo-0001", 541, "example-fast", "20Gi", "Bound", csi("vol-0001"), claim=("payments-demo", "data-postgres-demo-0")),
               pv("pv-demo-0002", 542, "example-nfs", "2Gi", "Bound", {"nfs": {"server": "192.0.2.50", "path": "/exports/demo-cache"}, "mountOptions": ["nfsvers=4.1"]}, claim=("demo-app", "demo-cache-data"), reclaim="Retain"),
               pv("pv-demo-0005", 545, "example-fast", "10Gi", "Available", csi("vol-0005"))]
    if not quiet:   # planted: a volume whose claim is gone, a volume whose reclamation failed
        volumes += [pv("pv-demo-0003", 543, "example-fast", "50Gi", "Released", csi("vol-0003"), claim=("payments-demo", "payments-export"), reclaim="Retain"),
                    pv("pv-demo-0004", 544, "example-fast", "8Gi", "Failed", csi("vol-0004"), claim=("demo-app", "demo-scratch"), reason="VolumeFailedDelete",
                       message="rpc error: code = Internal desc = the backend refused to delete vol-0004: volume is still attached")]
    for v in volumes:
        t.yaml(f"cluster-scoped-resources/core/persistentvolumes/{v['metadata']['name']}.yaml", v)

    def storage_class(name, seed, default, binding="WaitForFirstConsumer", provisioner="csi.example.test", **params):
        return {"apiVersion": "storage.k8s.io/v1", "kind": "StorageClass", "metadata": meta(name, uid_seed=seed, annotations={"storageclass.kubernetes.io/is-default-class": "true" if default else "false"}),
                "provisioner": provisioner, "parameters": params, "reclaimPolicy": "Delete", "volumeBindingMode": binding, "allowVolumeExpansion": True}
    t.yaml("cluster-scoped-resources/storage.k8s.io/storageclasses.yaml", _list("StorageClass", "storage.k8s.io/v1", [
        storage_class("example-fast", 546, True, type="ssd", fsType="ext4"),
        storage_class("example-standard", 547, not quiet, type="hdd", fsType="ext4"),   # planted: a second default
        storage_class("example-nfs", 548, False, binding="Immediate", provisioner="nfs.example.test", server="192.0.2.50", share="/exports")]))

    # ------------------------------------------------------------ Jobs, CronJobs
    def template(name, image="quay.io/example-org/demo-batch@sha256:" + "66" * 32):
        return {"metadata": {"labels": {"job-name": name}}, "spec": {"containers": [{"name": "run", "image": image, "args": ["--once"], "resources": {"requests": {"cpu": "50m", "memory": "64Mi"}}}], "restartPolicy": "Never"}}

    def job(ns, name, seed, started, owner=None, done=None, active=0, failed=0, failure=None, backoff=3):
        status = {"startTime": started, **({"active": active} if active else {}), **({"failed": failed} if failed else {}), "ready": active}
        if done:
            status.update({"completionTime": done, "succeeded": 1, "conditions": [cond("Complete", "True", when=done)]})
        if failure:
            status["conditions"] = [cond("Failed", "True", failure[0], failure[1], failure[2])]
        return {"apiVersion": "batch/v1", "kind": "Job", "metadata": meta(name, ns, labels={"job-name": name}, created=started, uid_seed=seed, extra={"ownerReferences": [owner]} if owner else None),
                "spec": {"backoffLimit": backoff, "completions": 1, "parallelism": 1, "selector": {"matchLabels": {"job-name": name}}, "template": template(name)}, "status": status}

    ns = "demo-app"
    report, cleanup = ref("CronJob", "demo-report", 561), ref("CronJob", "demo-cleanup", 562)
    jobs = [job(ns, "demo-report-28810440", 551, ago(hours=24, minutes=12), owner=report, done=ago(hours=24, minutes=10)),
            job(ns, "demo-report-28811880", 552, ago(minutes=12), owner=report, done=ago(minutes=10)) if quiet else
            job(ns, "demo-report-28811880", 552, ago(minutes=12), owner=report, active=1),   # planted: still running at the gather
            job(ns, "demo-cleanup-28809900", 553, ago(days=3, hours=11, minutes=40), owner=cleanup, done=ago(days=3, hours=11, minutes=38))]
    if not quiet:   # planted: out of retries
        jobs.append(job(ns, "demo-migrate-schema", 554, ago(hours=2), failed=4, failure=("BackoffLimitExceeded", "Job has reached the specified backoff limit", ago(hours=1, minutes=40))))
    t.yaml(f"namespaces/{ns}/batch/jobs.yaml", _list("Job", "batch/v1", jobs))
    settle = ref("CronJob", "payments-settle", 564)
    t.yaml("namespaces/payments-demo/batch/jobs/payments-settle-28811520.yaml",
           job("payments-demo", "payments-settle-28811520", 555, ago(hours=12, minutes=25), owner=settle, done=ago(hours=12, minutes=20)) if quiet else
           job("payments-demo", "payments-settle-28811520", 555, ago(hours=12, minutes=25), owner=settle, active=1, failed=2, backoff=6))   # planted: retrying

    def cronjob(ns, name, seed, schedule, last, success=None, suspend=False, active=None):
        return {"apiVersion": "batch/v1", "kind": "CronJob", "metadata": meta(name, ns, labels={"app": name}, uid_seed=seed),
                "spec": {"concurrencyPolicy": "Forbid", "failedJobsHistoryLimit": 1, "successfulJobsHistoryLimit": 3, "schedule": schedule, "suspend": suspend,
                         "jobTemplate": {"spec": {"backoffLimit": 3, "template": template(name)}}},
                "status": {**({"active": [{"apiVersion": "batch/v1", "kind": "Job", "name": a, "namespace": ns} for a in active]} if active else {}), "lastScheduleTime": last, **({"lastSuccessfulTime": success} if success else {})}}
    ns = "demo-app"
    t.yaml(f"namespaces/{ns}/batch/cronjobs.yaml", _list("CronJob", "batch/v1", [
        cronjob(ns, "demo-report", 561, "*/30 * * * *", ago(minutes=12), success=ago(minutes=40), active=None if quiet else ["demo-report-28811880"]),
        cronjob(ns, "demo-cleanup", 562, "0 3 * * *", ago(hours=11, minutes=40) if quiet else ago(days=3, hours=11, minutes=40), success=ago(days=3, hours=11, minutes=38), suspend=not quiet),   # planted: suspended
        cronjob(ns, "demo-backup", 563, "@hourly", ago(minutes=40) if quiet else ago(hours=9, minutes=40), success=ago(hours=9, minutes=38))]))   # planted: nine hours without a run
    t.yaml("namespaces/payments-demo/batch/cronjobs/payments-settle.yaml",   # a schedule the page does not judge (weekdays only)
           cronjob("payments-demo", "payments-settle", 564, "15 2 * * 1-5", ago(hours=12, minutes=25), success=ago(days=1, hours=12, minutes=20), active=None if quiet else ["payments-settle-28811520"]))

    # ------------------------------------------------------------ InstallPlans, CatalogSources, OperatorGroups
    group = "operators.coreos.com"

    def install_plan(ns, name, seed, csv_name, phase, approval="Automatic", approved=True, catalog=("example-catalog", "demo-app"), conditions=None, step_status="Created", created=None):
        manifest = '{"kind":"ClusterServiceVersion","apiVersion":"operators.coreos.com/v1alpha1","metadata":{"name":"' + csv_name + '"},"spec":{"description":"' + "made-up manifest text " * 12 + '"}}'
        steps = [{"resolving": csv_name, "resource": {"group": group, "kind": kind, "manifest": manifest, "name": rname, "sourceName": catalog[0], "sourceNamespace": catalog[1], "version": version}, "status": step_status}
                 for kind, rname, version in (("ClusterServiceVersion", csv_name, "v1alpha1"), ("CustomResourceDefinition", csv_name.split("-operator")[0].replace("example-", "") + "s.example.test", "v1"))]
        return {"apiVersion": OLM_API, "kind": "InstallPlan", "metadata": meta(name, ns, labels={f"operators.coreos.com/{csv_name.split('.v')[0]}.{ns}": ""}, created=created or ago(days=2), uid_seed=seed),
                "spec": {"approval": approval, "approved": approved, "clusterServiceVersionNames": [csv_name], "generation": 2},
                "status": {"catalogSources": [], "phase": phase, **({"conditions": conditions} if conditions else {}), "plan": steps, "startTime": created or ago(days=2)}}

    ns = "demo-app"
    plans = [install_plan(ns, "install-b7m2t", 571, "example-audit-operator.v2.0.0", "Complete", conditions=[cond("Installed", "True", when=ago(minutes=189))], created=ago(minutes=190))]
    if not quiet:   # planted: nothing happens until someone approves it
        plans.append(install_plan(ns, "install-x4k9q", 572, "example-cache-operator.v0.10.0", "RequiresApproval", approval="Manual", approved=False, step_status="Unknown"))
    for p in plans:
        t.yaml(f"namespaces/{ns}/{group}/installplans/{p['metadata']['name']}.yaml", p)
    ns = "payments-demo"
    partner = ("example-partner-catalog", "payments-demo")
    t.yaml(f"namespaces/{ns}/{group}/installplans.yaml", _list("InstallPlan", OLM_API, [
        install_plan(ns, "install-f3h8n", 573, "example-mesh-operator.v0.3.0", "Complete", catalog=partner, conditions=[cond("Installed", "True", when=ago(days=11))], created=ago(days=11)) if quiet else
        install_plan(ns, "install-f3h8n", 573, "example-mesh-operator.v0.3.0", "Failed", catalog=partner, step_status="NotPresent", created=ago(hours=6),   # planted
                     conditions=[cond("Installed", "False", "InstallComponentFailed", "bundle unpacking failed. Reason: DeadlineExceeded, and Message: Job was active longer than specified deadline", ago(hours=5))])]))

    def catalog(ns, name, seed, display, state, image):
        return {"apiVersion": OLM_API, "kind": "CatalogSource", "metadata": meta(name, ns, uid_seed=seed),
                "spec": {"displayName": display, "image": image, "publisher": "Example Org", "sourceType": "grpc", "updateStrategy": {"registryPoll": {"interval": "10m"}}},
                "status": {"connectionState": {"address": f"{name}.{ns}.svc:50051", "lastConnect": ago(minutes=4), "lastObservedState": state},
                           "registryService": {"createdAt": ago(days=30), "port": "50051", "protocol": "grpc", "serviceName": name, "serviceNamespace": ns}}}
    t.yaml(f"namespaces/demo-app/{group}/catalogsources/example-catalog.yaml", catalog("demo-app", "example-catalog", 574, "Example Operators", "READY", "quay.io/example-org/example-catalog@sha256:" + "77" * 32))
    t.yaml(f"namespaces/payments-demo/{group}/catalogsources.yaml", _list("CatalogSource", OLM_API, [   # planted: the registry does not answer
        catalog("payments-demo", "example-partner-catalog", 575, "Example Partner Operators", "READY" if quiet else "TRANSIENT_FAILURE", "quay.io/example-org/example-partner-catalog@sha256:" + "88" * 32)]))

    def operator_group(ns, name, seed, targets):
        return {"apiVersion": "operators.coreos.com/v1", "kind": "OperatorGroup", "metadata": meta(name, ns, uid_seed=seed, annotations={"olm.providedAPIs": "Cache.v1.example.test,AuditTrail.v1.example.test"}),
                "spec": {"targetNamespaces": targets, "upgradeStrategy": {"name": "Default"}}, "status": {"lastUpdated": ago(days=12), "namespaces": targets}}
    groups = [operator_group("demo-app", "demo-app-operators", 576, ["demo-app"])]
    if not quiet:   # planted: a second group in the namespace
        groups.append(operator_group("demo-app", "demo-app-extra", 577, ["demo-app"]))
    for g in groups:
        t.yaml(f"namespaces/demo-app/{group}/operatorgroups/{g['metadata']['name']}.yaml", g)
    t.yaml(f"namespaces/payments-demo/{group}/operatorgroups.yaml", _list("OperatorGroup", "operators.coreos.com/v1", [operator_group("payments-demo", "payments-demo-operators", 578, ["payments-demo"])]))
