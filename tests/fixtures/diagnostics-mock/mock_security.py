"""What the Security pages of the must-gather read (backend/parsers/mustgather/_seccheck.py, sec_*.py), added to the
synthetic gather: the cluster's security configuration and one namespace, `sec-demo`, whose workloads trip the
workload checks. Everything is invented (example.test, quay.io/example-org, documentation addresses); the one
certificate was generated for this fixture (a 1024-bit RSA key, no private key kept anywhere).

Planted (none of it in the quiet variant, where every check that can pass does):

    OAuth                  an HTPasswd provider (A3), a week-long token (A5), no idle timeout (A4), an LDAP provider
                           without TLS that maps by name (A9, A10), a Google provider open to any account (A11)
    OAuthClient            one whose tokens never expire and that redirects to plain HTTP (A12)
    Project                no project template (D8);  the registry's default route (C7)  (the Service with an external IP, F9, is demo-web's of mock_mustgather.py)
    IngressController      no default certificate (F7), routes admitted across namespaces (F8)
    RBAC                   the bindings every cluster has (system:masters and an operator's service account of an
                           openshift-* namespace hold cluster-admin by design: R1 shows them apart, at Info level),
                           and: a user and a default service account as cluster-admin
                           (R1, R6), edit for system:authenticated (R2), self-provisioners (R3), a custom wildcard role
                           (R4), one that may bind and escalate (R5)
    MachineConfig          a custom one: enforcing=0 (N5), another login (N6), a sudoers file and a setuid file (N7), a
                           systemd unit (N8);  KubeletConfig  anonymous access, the read-only port, AlwaysAllow, no idle timeout (N1-N4)
    APIServer              a CORS pattern that matches every origin (B4); etcd not encrypted (B2, in mock_mustgather)
    IngressController      the Old TLS profile (B3)
    KubeAPIServer          unsupportedConfigOverrides (B5)
    Image                  an insecure registry (C1), no allowed list (C2, C3), no ClusterImagePolicy (C4)
    FeatureGate            TechPreviewNoUpgrade (D4);  Scheduler  mastersSchedulable on a cluster with workers (D5)
    SCC                    a custom permissive one, example-legacy-scc (A6); anyuid opened to system:authenticated (A7)
    webhooks               a third-party Fail webhook without a selector (F4); a policy engine's with Ignore (F5)
    node-exporter-tls      the Secret's certificate (openshift-monitoring, written by mock_mustgather) has a 1024-bit key (E3)
    sec-demo               Pod Security `privileged` (F3), a NetworkPolicy that covers one workload only (F2, W26, W27),
                           a denied-by-SCC event (G5), and the workloads:
        legacy-admin  Deployment (its ReplicaSet is not in the gather)   privileged, host network / PID, the host's /
                      and the CRI-O socket, the containerd socket (X9), /root (X10), runAsUser 0 (X5), an unmasked /proc (X7), spc_t (X8), an
                      unsafe sysctl (X6), SYS_ADMIN and NET_ADMIN, ssh, a host port, a literal DB_PASSWORD and
                      API_TOKEN (the values are markers a test looks for in every output), :latest, the privileged
                      SCC, the break-glass annotation
        node-agent    DaemonSet with three pods (one row)                host IPC, /var/log, the hostaccess SCC
        sec-report    Deployment scaled to zero (judged by its template) a Secret in an environment variable, the default
                      service account's token
        frontend      Deployment                                         nothing: every workload check passes

Not planted, in the quiet variant too: the SCCs a cluster ships, each with the settings of its kind, and a narrow
custom one, example-app-scc (a fixed UID, group ranges, a read-only root filesystem), which two pods of demo-app are
annotated with (mock_mustgather.py) - what Workloads > SCC lists. The gather holds them one
file per object, the quiet one as a list file.

Left out on purpose, so the pages show what a missing input looks like: the Secrets of kube-system (A1), the
APIServices (G4), ACS's own namespace (H1-H3)."""

ENV_MARKER = "PLACEHOLDER-env-marker-not-a-real-password"
TOKEN_MARKER = "PLACEHOLDER-env-marker-not-a-real-token"
NS = "sec-demo"
# RSA 1024, CN legacy.apps.demo.example.test, 2026-01-01 .. 2028-01-01: generated for this fixture, the key discarded
WEAK_CERT = """-----BEGIN CERTIFICATE-----
MIICIDCCAYmgAwIBAgIDXsDeMA0GCSqGSIb3DQEBCwUAMD4xJjAkBgNVBAMMHWxl
Z2FjeS5hcHBzLmRlbW8uZXhhbXBsZS50ZXN0MRQwEgYDVQQKDAtFeGFtcGxlIE9y
ZzAeFw0yNjAxMDExMjAwMDBaFw0yODAxMDExMjAwMDBaMD4xJjAkBgNVBAMMHWxl
Z2FjeS5hcHBzLmRlbW8uZXhhbXBsZS50ZXN0MRQwEgYDVQQKDAtFeGFtcGxlIE9y
ZzCBnzANBgkqhkiG9w0BAQEFAAOBjQAwgYkCgYEA0ivkEOr2EOueOh7xJYuOQUZI
bvQtbGNF1XQzf7QEVvVjYWlkoq9qMWp7PLqEN5gLeh4YjRvbotp62IK5Hss/odIS
lh1p1wAIb4yyRgkjRnxmavqRanZfveywoskE664/TShI7fFGSXtUxg35TvjicSEU
WwfsBQ7lqunH5JQQqv0CAwEAAaMsMCowKAYDVR0RBCEwH4IdbGVnYWN5LmFwcHMu
ZGVtby5leGFtcGxlLnRlc3QwDQYJKoZIhvcNAQELBQADgYEAHrhQu6pq+XM7Zb6R
27h4RVE8knlBw+93AAi0ZRGrYoh8X/fbU2X7dxW9wdZY2WnCemE2wbFaQkyjgR39
SY4bsY5/Z77W24IZVbMeXm4xojlMy7DOI8AqBitKLWea4Al+JLrdyZDq2Hie5NK6
Zs7iDaAsflnsy1Mh439yckqrWFM=
-----END CERTIFICATE-----
"""
SAFE_IMAGE = "registry.redhat.io/example-org/frontend@sha256:" + "5a" * 32
RESOURCES = {"requests": {"cpu": "50m", "memory": "64Mi"}, "limits": {"cpu": "200m", "memory": "128Mi"}}
HARDENED = {"allowPrivilegeEscalation": False, "capabilities": {"drop": ["ALL"]}, "readOnlyRootFilesystem": True, "runAsNonRoot": True, "seccompProfile": {"type": "RuntimeDefault"}}


def _list(kind, api, items):
    return {"apiVersion": api, "kind": kind + "List", "metadata": {"resourceVersion": ""}, "items": items}


def write(t):
    import mock_mustgather as m
    quiet, meta, ago = m.QUIET, m.meta, m.ago
    cfg = "cluster-scoped-resources/config.openshift.io"

    # ------------------------------------------------------------ cluster configuration
    t.yaml(f"{cfg}/oauths/cluster.yaml", {"apiVersion": "config.openshift.io/v1", "kind": "OAuth", "metadata": meta("cluster", created=ago(days=200), uid_seed=701), "spec": (
        {"identityProviders": [{"name": "example-sso", "mappingMethod": "claim", "type": "OpenID", "openID": {"clientID": "demo", "issuer": "https://sso.example.test"}}],
         "tokenConfig": {"accessTokenMaxAgeSeconds": 28800, "accessTokenInactivityTimeout": "10m0s"}} if quiet else
        {"identityProviders": [{"name": "local-users", "mappingMethod": "claim", "type": "HTPasswd", "htpasswd": {"fileData": {"name": "htpass-secret"}}},
                               {"name": "example-directory", "mappingMethod": "add", "type": "LDAP",                                                 # planted: no TLS to the directory (A9), mapping by name (A10)
                                "ldap": {"url": "ldap://ldap.example.test/ou=users,dc=example,dc=test?uid", "insecure": True, "attributes": {"id": ["dn"], "preferredUsername": ["uid"]}}},
                               {"name": "example-google", "mappingMethod": "claim", "type": "Google", "google": {"clientID": "demo", "clientSecret": {"name": "google-secret"}}}],   # planted: any Google account (A11)
         "tokenConfig": {"accessTokenMaxAgeSeconds": 604800}})})
    t.yaml(f"{cfg}/images/cluster.yaml", {"apiVersion": "config.openshift.io/v1", "kind": "Image", "metadata": meta("cluster", created=ago(days=200), uid_seed=702), "spec": (
        {"registrySources": {"allowedRegistries": ["registry.redhat.io", "quay.io", "image-registry.openshift-image-registry.svc:5000"]}, "allowedRegistriesForImport": [{"domainName": "registry.redhat.io", "insecure": False}]} if quiet else
        {"registrySources": {"insecureRegistries": ["registry.example.test:5000"]}})})
    if quiet:
        t.yaml(f"{cfg}/clusterimagepolicies/example-signed.yaml", {"apiVersion": "config.openshift.io/v1", "kind": "ClusterImagePolicy", "metadata": meta("example-signed", created=ago(days=90), uid_seed=703),
                                                                 "spec": {"scopes": ["quay.io/example-org"], "policy": {"rootOfTrust": {"policyType": "PublicKey", "publicKey": {"keyData": "UExBQ0VIT0xERVI="}}}}})
    t.yaml(f"{cfg}/featuregates/cluster.yaml", {"apiVersion": "config.openshift.io/v1", "kind": "FeatureGate", "metadata": meta("cluster", created=ago(days=200), uid_seed=704),
                                                "spec": {} if quiet else {"featureSet": "TechPreviewNoUpgrade"}})
    t.yaml(f"{cfg}/schedulers/cluster.yaml", {"apiVersion": "config.openshift.io/v1", "kind": "Scheduler", "metadata": meta("cluster", created=ago(days=200), uid_seed=705),
                                              "spec": {"mastersSchedulable": not quiet}})
    t.yaml("cluster-scoped-resources/operator.openshift.io/kubeapiservers/cluster.yaml", {
        "apiVersion": "operator.openshift.io/v1", "kind": "KubeAPIServer", "metadata": meta("cluster", created=ago(days=200), uid_seed=706),
        "spec": {"managementState": "Managed", **({} if quiet else {"unsupportedConfigOverrides": {"apiServerArguments": {"example-flag": ["true"]}}})},
        "status": m.operator_status(12, behind="master-2")})
    t.yaml("namespaces/openshift-ingress-operator/operator.openshift.io/ingresscontrollers.yaml", _list("IngressController", "operator.openshift.io/v1", [
        {"apiVersion": "operator.openshift.io/v1", "kind": "IngressController", "metadata": meta("default", "openshift-ingress-operator", created=ago(days=200), uid_seed=707),
         "spec": {"replicas": 2, **({"defaultCertificate": {"name": "apps-wildcard-tls"}} if quiet else                                        # planted: the Old profile (B3), the operator's own certificate (F7), routes across namespaces (F8)
                                      {"tlsSecurityProfile": {"type": "Old", "old": {}}, "routeAdmission": {"namespaceOwnership": "InterNamespaceAllowed"}})}}]))

    # ------------------------------------------------------------ what the checks beyond the StackRox checklist read
    t.yaml(f"{cfg}/projects/cluster.yaml", {"apiVersion": "config.openshift.io/v1", "kind": "Project", "metadata": meta("cluster", created=ago(days=200), uid_seed=780),
                                            "spec": {"projectRequestTemplate": {"name": "project-request"}} if quiet else {}})                         # planted: no project template (D8)

    def client(name, seed, **extra):
        return {"apiVersion": "oauth.openshift.io/v1", "kind": "OAuthClient", "metadata": meta(name, created=ago(days=200), uid_seed=seed), "grantMethod": "auto", **extra}

    clients = [client("console", 781, redirectURIs=["https://console-openshift-console.apps.demo.example.test/auth/callback"]), client("openshift-browser-client", 782, redirectURIs=["https://oauth-openshift.apps.demo.example.test/oauth/token/display"])]
    if not quiet:
        clients.append(client("example-legacy-portal", 783, accessTokenMaxAgeSeconds=0, redirectURIs=["http://portal.example.test/callback"]))     # planted: tokens that never expire, a plain-HTTP redirect (A12)
    for c in clients:
        t.yaml(f"cluster-scoped-resources/oauth.openshift.io/oauthclients/{c['metadata']['name']}.yaml", c)
    t.yaml("cluster-scoped-resources/imageregistry.operator.openshift.io/configs/cluster.yaml", {
        "apiVersion": "imageregistry.operator.openshift.io/v1", "kind": "Config", "metadata": meta("cluster", created=ago(days=200), uid_seed=784),
        "spec": {"managementState": "Managed", "replicas": 2, "defaultRoute": not quiet}})                                                             # planted: the registry's default route (C7)
    t.yaml("cluster-scoped-resources/operator.openshift.io/cloudcredentials/cluster.yaml", {                                                          # bare metal: no cloud credential to judge (D10 not applicable)
        "apiVersion": "operator.openshift.io/v1", "kind": "CloudCredential", "metadata": meta("cluster", created=ago(days=200), uid_seed=787), "spec": {"credentialsMode": "", "managementState": "Managed"}})

    # RBAC: the bindings every cluster has (so the collection reads as complete), and what somebody added
    rbac = "cluster-scoped-resources/rbac.authorization.k8s.io"

    def subject(kind, name, ns=None):
        return {"kind": kind, "name": name, **({"namespace": ns} if ns else {"apiGroup": "rbac.authorization.k8s.io"})}

    def binding(name, role, seed, *subjects):
        return {"apiVersion": "rbac.authorization.k8s.io/v1", "kind": "ClusterRoleBinding", "metadata": meta(name, created=ago(days=200), uid_seed=seed),
                "roleRef": {"apiGroup": "rbac.authorization.k8s.io", "kind": "ClusterRole", "name": role}, "subjects": list(subjects)}

    def role(name, seed, rules, annotations=None):
        return {"apiVersion": "rbac.authorization.k8s.io/v1", "kind": "ClusterRole", "metadata": meta(name, created=ago(days=200), uid_seed=seed, annotations=annotations), "rules": rules}

    auto = {"rbac.authorization.kubernetes.io/autoupdate": "true"}
    everything = [{"apiGroups": ["*"], "resources": ["*"], "verbs": ["*"]}]
    bindings = [binding("cluster-admin", "cluster-admin", 790, subject("Group", "system:masters")), binding("system:basic-user", "system:basic-user", 791, subject("Group", "system:authenticated")),
                binding("example-operator-admin", "cluster-admin", 792, subject("ServiceAccount", "example-operator", "openshift-example-operator")),
                binding("self-provisioners", "self-provisioner", 793, *([] if quiet else [subject("Group", "system:authenticated:oauth")]))]             # planted: the default (R3)
    roles = [role("cluster-admin", 794, everything, auto), role("system:basic-user", 795, [{"apiGroups": ["authorization.k8s.io"], "resources": ["selfsubjectaccessreviews"], "verbs": ["create"]}], auto),
             role("example-viewer", 796, [{"apiGroups": [""], "resources": ["pods", "configmaps"], "verbs": ["get", "list", "watch"]}])]
    if not quiet:
        bindings += [binding("example-ops-admins", "cluster-admin", 797, subject("User", "example-operator"), subject("ServiceAccount", "default", NS)),   # planted: a user and a default service account as cluster-admin (R1, R6)
                     binding("example-everyone-edit", "edit", 798, subject("Group", "system:authenticated"))]                                             # planted: edit for every logged-in user (R2)
        roles += [role("example-wildcard", 799, everything),                                                                                              # planted: a custom wildcard role (R4)
                  role("example-binder", 800, [{"apiGroups": ["rbac.authorization.k8s.io"], "resources": ["clusterroles"], "verbs": ["bind", "escalate"]}])]  # planted: bind / escalate (R5)
    for b in bindings:
        t.yaml(f"{rbac}/clusterrolebindings/{b['metadata']['name']}.yaml", b)
    for r in roles:
        t.yaml(f"{rbac}/clusterroles/{r['metadata']['name']}.yaml", r)

    # the machine configuration: the installer's own, a rendered one, and (planted) a custom one with a KubeletConfig
    mco = "cluster-scoped-resources/machineconfiguration.openshift.io"
    generated = {"machineconfiguration.openshift.io/generated-by-controller-version": "0000000000000000000000000000000000000000"}
    install_key = "ssh-ed25519 PLACEHOLDER-not-a-real-public-key installer"

    def mc(name, seed, spec, annotations=None, pool="worker"):
        return {"apiVersion": "machineconfiguration.openshift.io/v1", "kind": "MachineConfig", "metadata": meta(name, labels={"machineconfiguration.openshift.io/role": pool}, annotations=annotations, created=ago(days=200), uid_seed=seed), "spec": spec}

    def ignition(**parts):
        return {"ignition": {"version": "3.4.0"}, **parts}

    base_files = [{"path": "/etc/kubernetes/kubelet.conf", "mode": 420, "overwrite": True, "contents": {"source": "data:,PLACEHOLDER"}}]
    configs = [mc("00-worker", 810, {"config": ignition(storage={"files": base_files}, systemd={"units": [{"name": "kubelet.service", "enabled": True}]})}, generated),
               mc("99-worker-ssh", 811, {"config": ignition(passwd={"users": [{"name": "core", "sshAuthorizedKeys": [install_key]}]})}),
               mc("rendered-worker-0000000000000000000000000000aaaa", 812, {"config": ignition(storage={"files": base_files}, passwd={"users": [{"name": "core", "sshAuthorizedKeys": [install_key]}]})}, generated)]
    if not quiet:
        configs.append(mc("99-example-node-tuning", 813, {                                                                                              # planted: N5, N6, N7, N8
            "kernelArguments": ["enforcing=0"],
            "config": ignition(storage={"files": [{"path": "/etc/sudoers.d/example-admins", "mode": 288, "contents": {"source": "data:,PLACEHOLDER"}},
                                                  {"path": "/usr/local/bin/example-agent", "mode": 2541, "contents": {"source": "data:,PLACEHOLDER"}}]},
                               passwd={"users": [{"name": "example-admin", "sshAuthorizedKeys": ["ssh-ed25519 PLACEHOLDER-not-a-real-public-key example-admin"]}]},
                               systemd={"units": [{"name": "example-agent.service", "enabled": True, "contents": "[Unit]\nDescription=PLACEHOLDER\n"}]})}))
    for c in configs:
        t.yaml(f"{mco}/machineconfigs/{c['metadata']['name']}.yaml", c)
    t.yaml(f"{mco}/kubeletconfigs/example-kubelet.yaml", {
        "apiVersion": "machineconfiguration.openshift.io/v1", "kind": "KubeletConfig", "metadata": meta("example-kubelet", created=ago(days=90), uid_seed=814),
        "spec": {"machineConfigPoolSelector": {"matchLabels": {"pools.operator.machineconfiguration.openshift.io/worker": ""}},
                 "kubeletConfig": {"maxPods": 250} if quiet else                                                                                        # planted: N1, N2, N3, N4
                 {"maxPods": 250, "readOnlyPort": 10255, "authentication": {"anonymous": {"enabled": True}}, "authorization": {"mode": "AlwaysAllow"}, "streamingConnectionIdleTimeout": "0s"}}})

    # ------------------------------------------------------------ SCCs and admission webhooks
    # the SCCs a cluster ships with the settings of each (what Workloads > SCC lists), and two
    # made-up custom ones: example-app-scc (narrow: a fixed UID, group ranges, a read-only root filesystem; in the
    # quiet variant too) and example-legacy-scc (planted: permissive)
    BASE_VOLUMES = ["configMap", "csi", "downwardAPI", "emptyDir", "ephemeral", "persistentVolumeClaim", "projected", "secret"]
    OLD_DROP = ["KILL", "MKNOD", "SETUID", "SETGID"]
    V2 = {"allowPrivilegeEscalation": False, "allowedCapabilities": ["NET_BIND_SERVICE"], "requiredDropCapabilities": ["ALL"], "seccompProfiles": ["runtime/default"]}
    HOST_ALL = {"allowHostNetwork": True, "allowHostPID": True, "allowHostIPC": True, "allowHostPorts": True, "allowHostDirVolumePlugin": True}

    def scc(name, seed, description="", **settings):
        """An SCC with the settings of `restricted` unless the caller says otherwise."""
        return {"apiVersion": "security.openshift.io/v1", "kind": "SecurityContextConstraints",
                "metadata": meta(name, created=ago(days=200), uid_seed=seed, annotations={"kubernetes.io/description": description or f"{name}: a made-up description for this fixture."}),
                "priority": None, "allowPrivilegedContainer": False, "allowPrivilegeEscalation": True, "allowHostNetwork": False, "allowHostPID": False, "allowHostIPC": False, "allowHostPorts": False,
                "allowHostDirVolumePlugin": False, "allowedCapabilities": None, "defaultAddCapabilities": None, "requiredDropCapabilities": list(OLD_DROP), "readOnlyRootFilesystem": False,
                "runAsUser": {"type": "MustRunAsRange"}, "seLinuxContext": {"type": "MustRunAs"}, "fsGroup": {"type": "MustRunAs"}, "supplementalGroups": {"type": "RunAsAny"},
                "volumes": list(BASE_VOLUMES), "users": [], "groups": [], **settings}

    any_group = {"fsGroup": {"type": "RunAsAny"}, "supplementalGroups": {"type": "RunAsAny"}}
    sccs = [
        scc("restricted", 715),
        scc("restricted-v2", 711, groups=["system:authenticated"], **V2),
        scc("restricted-v3", 716, userNamespaceLevel="RequirePodLevel", **V2),
        scc("nonroot", 717, runAsUser={"type": "MustRunAsNonRoot"}, **any_group),
        scc("nonroot-v2", 718, runAsUser={"type": "MustRunAsNonRoot"}, **any_group, **V2),
        scc("hostnetwork", 719, allowHostNetwork=True, allowHostPorts=True, supplementalGroups={"type": "MustRunAs"}),
        scc("hostnetwork-v2", 720, allowHostNetwork=True, allowHostPorts=True, supplementalGroups={"type": "MustRunAs"}, **V2),
        scc("hostaccess", 723, volumes=BASE_VOLUMES + ["hostPath"], **HOST_ALL),
        scc("hostmount-anyuid", 724, allowHostDirVolumePlugin=True, runAsUser={"type": "RunAsAny"}, requiredDropCapabilities=["MKNOD"], volumes=BASE_VOLUMES + ["hostPath", "nfs"],
            users=["system:serviceaccount:openshift-infra:pv-recycler-controller"], **any_group),
        scc("anyuid", 713, priority=10, runAsUser={"type": "RunAsAny"}, requiredDropCapabilities=["MKNOD"], **any_group,
            groups=["system:cluster-admins"] + ([] if quiet else ["system:authenticated"])),                                               # planted: anyuid for every logged-in user
        scc("privileged", 712, allowPrivilegedContainer=True, allowedCapabilities=["*"], requiredDropCapabilities=None, runAsUser={"type": "RunAsAny"}, seLinuxContext={"type": "RunAsAny"},
            allowedUnsafeSysctls=["*"], seccompProfiles=["*"], volumes=["*"], users=["system:admin", "system:serviceaccount:openshift-infra:build-controller"],
            groups=["system:cluster-admins", "system:nodes", "system:masters"], **any_group, **HOST_ALL),
        scc("node-exporter", 725, allowPrivilegedContainer=True, allowHostNetwork=True, allowHostPID=True, allowHostPorts=True, allowHostDirVolumePlugin=True, requiredDropCapabilities=None,
            runAsUser={"type": "RunAsAny"}, seLinuxContext={"type": "RunAsAny"}, volumes=["*"], users=["system:serviceaccount:openshift-monitoring:node-exporter"], **any_group),
        scc("nested-container", 726, runAsUser={"type": "MustRunAs", "uidRangeMin": 0, "uidRangeMax": 65534}, seLinuxContext={"type": "MustRunAs", "seLinuxOptions": {"type": "container_engine_t"}},
            userNamespaceLevel="RequirePodLevel", requiredDropCapabilities=None, **any_group),
        scc("example-app-scc", 727, "A made-up SCC of the fixture: what the cache and the migration of demo-app are admitted under.", priority=5, runAsUser={"type": "MustRunAs", "uid": 1001},
            fsGroup={"type": "MustRunAs", "ranges": [{"min": 2000, "max": 2999}]}, supplementalGroups={"type": "MustRunAs", "ranges": [{"min": 3000, "max": 3099}, {"min": 5000, "max": 5000}]},
            readOnlyRootFilesystem=True, defaultAddCapabilities=["CHOWN"], allowedFlexVolumes=[{"driver": "example.test/archive"}], forbiddenSysctls=["kernel.*"],
            volumes=["configMap", "emptyDir", "flexVolume", "persistentVolumeClaim", "projected", "secret"], users=["system:serviceaccount:demo-app:demo-cache"], groups=["example-app-operators"], **V2)]
    if not quiet:
        sccs.append(scc("example-legacy-scc", 714, "A made-up SCC of the fixture: what a lift-and-shift admin tool was given.", priority=20, allowPrivilegedContainer=True,                 # planted: a custom permissive SCC
                        allowedCapabilities=["SYS_ADMIN", "NET_ADMIN"], requiredDropCapabilities=None, runAsUser={"type": "RunAsAny"}, seLinuxContext={"type": "RunAsAny"}, volumes=["*"],
                        users=["system:serviceaccount:sec-demo:legacy-admin"], **any_group, **HOST_ALL))
    # the two shapes a gather holds them in: one file per object, and (the quiet variant) one list
    if quiet:
        t.yaml("cluster-scoped-resources/security.openshift.io/securitycontextconstraints.yaml", _list("SecurityContextConstraints", "security.openshift.io/v1", sccs))
    else:
        for s in sccs:
            t.yaml(f"cluster-scoped-resources/security.openshift.io/securitycontextconstraints/{s['metadata']['name']}.yaml", s)

    def hook(name, service_ns, policy, selector=None):
        return {"name": name, "admissionReviewVersions": ["v1"], "clientConfig": {"service": {"name": "webhook", "namespace": service_ns, "path": "/validate", "port": 443}}, "failurePolicy": policy,
                "rules": [{"apiGroups": [""], "apiVersions": ["v1"], "operations": ["CREATE", "UPDATE"], "resources": ["pods"]}], "sideEffects": "None", "timeoutSeconds": 10,
                **({"namespaceSelector": selector} if selector else {})}

    scoped = {"matchExpressions": [{"key": "example.test/enforce", "operator": "In", "values": ["true"]}]}
    t.yaml("cluster-scoped-resources/admissionregistration.k8s.io/validatingwebhookconfigurations.yaml", _list("ValidatingWebhookConfiguration", "admissionregistration.k8s.io/v1", [
        {"apiVersion": "admissionregistration.k8s.io/v1", "kind": "ValidatingWebhookConfiguration", "metadata": meta("example-quota-webhook", created=ago(days=60), uid_seed=721),
         "webhooks": [hook("quota.example.test", "example-quota", "Fail", scoped if quiet else None)]},                                   # planted: Fail for every namespace
        {"apiVersion": "admissionregistration.k8s.io/v1", "kind": "ValidatingWebhookConfiguration", "metadata": meta("example-kyverno-policy", created=ago(days=60), uid_seed=722),
         "webhooks": [hook("validate.kyverno.example.test", "example-kyverno", "Fail" if quiet else "Ignore", scoped)]}]))                # planted: a policy engine that fails open

    # ------------------------------------------------------------ the namespace
    t.yaml(f"namespaces/{NS}/{NS}.yaml", {"apiVersion": "v1", "kind": "Namespace", "metadata": meta(NS, uid_seed=730, labels={
        "kubernetes.io/metadata.name": NS, "pod-security.kubernetes.io/enforce": "restricted" if quiet else "privileged"}), "spec": {"finalizers": ["kubernetes"]}, "status": {"phase": "Active"}})
    deny_all = {"apiVersion": "networking.k8s.io/v1", "kind": "NetworkPolicy", "metadata": meta("default-deny", NS, uid_seed=731), "spec": {"podSelector": {}, "policyTypes": ["Ingress", "Egress"]}}
    only_frontend = {"apiVersion": "networking.k8s.io/v1", "kind": "NetworkPolicy", "metadata": meta("allow-frontend", NS, uid_seed=732),
                     "spec": {"podSelector": {"matchLabels": {"app": "frontend"}}, "policyTypes": ["Ingress", "Egress"], "ingress": [{"ports": [{"port": 8080, "protocol": "TCP"}]}], "egress": [{}]}}
    t.yaml(f"namespaces/{NS}/networking.k8s.io/networkpolicies.yaml", _list("NetworkPolicy", "networking.k8s.io/v1", [deny_all, only_frontend] if quiet else [only_frontend]))

    def owner(kind, name, seed):
        return {"apiVersion": "apps/v1", "blockOwnerDeletion": True, "controller": True, "kind": kind, "name": name, "uid": f"{seed:08x}-aaaa-4bbb-8ccc-{seed:012x}"}

    def harden(p, image, scc_name="restricted-v2", account=None):
        """A pod of the fixture made to pass every workload check: the caller then breaks what it plants."""
        p["metadata"]["annotations"]["openshift.io/scc"] = scc_name
        for c in p["spec"]["containers"]:
            c.update({"image": image, "securityContext": dict(HARDENED), "resources": RESOURCES})
        if account:
            p["spec"]["serviceAccount"] = p["spec"]["serviceAccountName"] = account
        return p

    def template(labels, container, **spec):
        return {"metadata": {"labels": labels}, "spec": {"containers": [container], "serviceAccountName": "frontend", "automountServiceAccountToken": False, **spec}}

    def safe_container(name):
        return {"name": name, "image": SAFE_IMAGE, "securityContext": dict(HARDENED), "resources": RESOURCES}

    deployments, pods = [], []
    # frontend: nothing to find
    deployments.append({"apiVersion": "apps/v1", "kind": "Deployment", "metadata": meta("frontend", NS, labels={"app": "frontend"}, uid_seed=740),
                        "spec": {"replicas": 1, "selector": {"matchLabels": {"app": "frontend"}}, "template": template({"app": "frontend"}, safe_container("web"))},
                        "status": {"availableReplicas": 1, "readyReplicas": 1, "replicas": 1, "updatedReplicas": 1, "observedGeneration": 1}})
    pods.append(harden(m.pod(NS, "frontend-6b7c8d9e5-aaaaa", "worker-0", "10.128.6.40", [{"name": "web", "image": SAFE_IMAGE}], uid_seed=741,
                             owner=owner("ReplicaSet", "frontend-6b7c8d9e5", 742), labels={"app": "frontend", "pod-template-hash": "6b7c8d9e5"}), SAFE_IMAGE, account="frontend"))
    if not quiet:
        # legacy-admin: what a lift-and-shift admin tool asks of a node
        legacy_image = "quay.io/example-org/legacy-admin:latest"
        legacy = {"name": "admin", "image": legacy_image, "ports": [{"containerPort": 22, "protocol": "TCP"}, {"containerPort": 8080, "hostPort": 80, "protocol": "TCP"}],
                  "env": [{"name": "DB_PASSWORD", "value": ENV_MARKER}, {"name": "API_TOKEN", "value": TOKEN_MARKER}, {"name": "LOG_LEVEL", "value": "debug"}],
                  "securityContext": {"privileged": True, "runAsUser": 0, "procMount": "Unmasked", "seLinuxOptions": {"type": "spc_t"}, "capabilities": {"add": ["SYS_ADMIN", "NET_ADMIN"]}},
                  "volumeMounts": [{"name": "host", "mountPath": "/host", "mountPropagation": "Bidirectional"}, {"name": "crio", "mountPath": "/run/crio/crio.sock"}]}
        volumes = [{"name": "host", "hostPath": {"path": "/"}}, {"name": "crio", "hostPath": {"path": "/var/run/crio/crio.sock"}},
                   {"name": "containerd", "hostPath": {"path": "/run/containerd/containerd.sock"}}, {"name": "roothome", "hostPath": {"path": "/root/"}}]
        sysctls = {"sysctls": [{"name": "kernel.msgmax", "value": "65536"}, {"name": "net.ipv4.ip_unprivileged_port_start", "value": "0"}]}
        glass = {"admission.stackrox.io/break-glass": "ticket-0000"}
        deployments.append({"apiVersion": "apps/v1", "kind": "Deployment", "metadata": meta("legacy-admin", NS, labels={"app": "legacy-admin"}, annotations=glass, uid_seed=750),
                            "spec": {"replicas": 1, "selector": {"matchLabels": {"app": "legacy-admin"}},
                                     "template": {"metadata": {"labels": {"app": "legacy-admin"}}, "spec": {"containers": [legacy], "hostNetwork": True, "hostPID": True, "volumes": volumes, "securityContext": sysctls}}},
                            "status": {"availableReplicas": 1, "readyReplicas": 1, "replicas": 1, "updatedReplicas": 1, "observedGeneration": 1}})
        p = m.pod(NS, "legacy-admin-5c9d7f6b4-bbbbb", "worker-0", "10.0.0.31", [{"name": "admin", "image": legacy_image}], uid_seed=751,
                  owner=owner("ReplicaSet", "legacy-admin-5c9d7f6b4", 752), labels={"app": "legacy-admin", "pod-template-hash": "5c9d7f6b4"})
        p["metadata"]["annotations"]["openshift.io/scc"] = "privileged"
        token_mount = p["spec"]["containers"][0]["volumeMounts"]
        p["spec"]["containers"][0] = {**p["spec"]["containers"][0], **legacy, "resources": {}, "volumeMounts": legacy["volumeMounts"] + token_mount}
        p["spec"].update({"hostNetwork": True, "hostPID": True, "volumes": volumes + p["spec"]["volumes"], "securityContext": {**(p["spec"].get("securityContext") or {}), **sysctls}})
        pods.append(p)
        # node-agent: a DaemonSet, three pods, one row
        agent_image = "quay.io/example-org/node-agent:1.4.2"
        agent = {**safe_container("agent"), "image": agent_image, "volumeMounts": [{"name": "logs", "mountPath": "/var/log", "readOnly": True}]}
        agent_volumes = [{"name": "logs", "hostPath": {"path": "/var/log"}}]
        t.yaml(f"namespaces/{NS}/apps/daemonsets.yaml", _list("DaemonSet", "apps/v1", [
            {"apiVersion": "apps/v1", "kind": "DaemonSet", "metadata": meta("node-agent", NS, labels={"app": "node-agent"}, uid_seed=760),
             "spec": {"selector": {"matchLabels": {"app": "node-agent"}}, "template": template({"app": "node-agent"}, agent, hostIPC=True, volumes=agent_volumes, serviceAccountName="node-agent")},
             "status": {"currentNumberScheduled": 3, "desiredNumberScheduled": 3, "numberAvailable": 3, "numberReady": 3, "numberMisscheduled": 0, "updatedNumberScheduled": 3, "observedGeneration": 1}}]))
        for i, (suffix, node) in enumerate((("ccccc", "master-1"), ("ddddd", "master-2"), ("eeeee", "worker-0"))):
            p = harden(m.pod(NS, f"node-agent-{suffix}", node, f"10.128.6.{50 + i}", [{"name": "agent", "image": agent_image}], uid_seed=761 + i,
                             owner=owner("DaemonSet", "node-agent", 760), labels={"app": "node-agent"}), agent_image, scc_name="hostaccess", account="node-agent")
            p["spec"]["containers"][0]["volumeMounts"].insert(0, agent["volumeMounts"][0])
            p["spec"].update({"hostIPC": True, "volumes": agent_volumes + p["spec"]["volumes"]})
            pods.append(p)
        # sec-report: a Deployment scaled to zero, no pod in the gather - judged by its template
        report = {**safe_container("report"), "env": [{"name": "REPORT_KEY", "valueFrom": {"secretKeyRef": {"name": "report-credentials", "key": "key"}}}]}
        deployments.append({"apiVersion": "apps/v1", "kind": "Deployment", "metadata": meta("sec-report", NS, labels={"app": "sec-report"}, uid_seed=770),
                            "spec": {"replicas": 0, "selector": {"matchLabels": {"app": "sec-report"}}, "template": {"metadata": {"labels": {"app": "sec-report"}}, "spec": {"containers": [report]}}},
                            "status": {"replicas": 0, "observedGeneration": 1}})
        t.yaml(f"namespaces/{NS}/core/events.yaml", _list("Event", "v1", [
            m.event(NS, "legacy-admin-5c9d7f6b4.17f7a1", "Warning", "FailedCreate",
                    "Error creating: pods \"legacy-admin-5c9d7f6b4-\" is forbidden: unable to validate against any security context constraint: provider restricted-v2: .spec.securityContext.hostNetwork: Invalid value: true: Host network is not allowed to be used",
                    "ReplicaSet", "legacy-admin-5c9d7f6b4", ago(days=9, minutes=5), 12, "replicaset-controller", 771)]))
    else:
        t.yaml(f"namespaces/{NS}/core/events.yaml", _list("Event", "v1", []))
    t.yaml(f"namespaces/{NS}/apps/deployments.yaml", _list("Deployment", "apps/v1", deployments))
    for p in pods:
        name = p["metadata"]["name"]
        t.yaml(f"namespaces/{NS}/pods/{name}/{name}.yaml", p)
