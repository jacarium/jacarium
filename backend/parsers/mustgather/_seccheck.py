"""The security checks of a must-gather: the catalogue (the 85 checks of the StackRox checklist - the StackRox / ACS
policies a must-gather can answer and the cluster checks beside them - and the ones added from the CIS OpenShift
benchmark, the NSA/CISA guidance, the Pod Security Standards and the OpenShift documentation) and the one way a check's result becomes a row of the shared kinds page
(parsers/mustgather/_kinds.py, templates/tabs/_kinds.html), a detail and a line of the Findings strip.

A check has three outcomes, never two:

    violation   what was read is not the secure setting: the objects are listed (names and fields, never a value)
    pass        what was read is the secure setting
    missing     what the check reads is not in this must-gather: said the way every Diagnostics page says it
                (findings.no_data: what is missing, where the parser looked, why) - never a pass

and two that are not a judgement: `na` (the check does not apply: AppArmor on OpenShift) and `unset` (a
site-specific check nobody configured). A check StackRox ships disabled (`optional`) is evaluated all the same and
shown as INFO, never as a warning.

Nothing here prints a secret: a result's items carry names (a namespace, a workload, a container, a variable's or a
key's name) and the field that triggered - a value never enters a result, so it cannot reach a page, the AI context
or an error.

What a must-gather cannot show is said on every page (LIMITS): a clean result is not a secure cluster."""
import os

from parsers.findings import finding, no_data, sort_findings
from parsers.mustgather import _kinds, _objects, detail
from parsers.mustgather._common import collection_time
from parsers import reportfs

TAB = 'security'
SEVERITIES = ('Critical', 'High', 'Medium', 'Low', 'Info')
BADGE = {'Critical': 'bad', 'High': 'bad', 'Medium': 'warn', 'Low': 'info', 'Info': 'info'}
LIMITS = ('A must-gather cannot show: image vulnerabilities, running processes, live network traffic, most of RBAC (only the bindings its operators reference), service accounts, namespaces that were not collected',
          'a clean result here is not a secure cluster: scan the images and watch the runtime with StackRox / ACS on the cluster itself')
ITEMS_MAX = 2000        # the objects one result keeps (its total says the rest)
STACKROX_VERSION = '5.0.1'

# the pages: sub-tab key -> label
AREAS = {
    'sec_checks': 'Security Checks', 'sec_workloads': 'Workload Security', 'sec_network': 'Network Exposure', 'sec_auth': 'Authentication',
    'sec_apiserver': 'API Server & Encryption', 'sec_images': 'Image Policy', 'sec_admission': 'SCC & Admission', 'sec_secrets': 'Secrets & Config', 'sec_rbac': 'RBAC', 'sec_nodes': 'Node Configuration',
    'cluster': 'Cluster', 'audit': 'Audit', 'acs': 'ACS',
}

CHECKS = {}


def _c(cid, title, severity, area, look, secure, fix='', optional=False, more='', ref=''):
    """One check of the catalogue. W* and L* are StackRox policies (the title is the policy's name); the rest are
    jacarium's own."""
    stackrox = cid[0] in 'WL'
    CHECKS[cid] = {'id': cid, 'title': title, 'severity': severity, 'area': area, 'look': look, 'secure': secure, 'fix': fix, 'optional': optional,
                   'source': 'StackRox' if stackrox else 'Jacarium', 'policy': title if stackrox else '', 'more': more, 'ref': ref}


# 1. pods and workloads
_c('W1', 'Privileged Container', 'Medium', 'sec_workloads', 'securityContext.privileged', 'false or absent', 'Drop privileged: true; grant the single capability the container needs.')
_c('W2', 'Container with privilege escalation allowed', 'Medium', 'sec_workloads', 'securityContext.allowPrivilegeEscalation', 'explicitly false (absent fails)', 'Set allowPrivilegeEscalation: false on every container.')
_c('W3', 'CAP_SYS_ADMIN capability added', 'Medium', 'sec_workloads', 'securityContext.capabilities.add', 'no SYS_ADMIN', 'Remove SYS_ADMIN from capabilities.add.')
_c('X1', 'Powerful capability', 'Medium', 'sec_workloads', 'securityContext.capabilities.add', 'only the capabilities of the Pod Security baseline (no ALL, NET_ADMIN, NET_RAW, SYS_PTRACE, SYS_MODULE, SYS_RESOURCE ...), and no CAP_SYS_ADMIN in the spelling StackRox misses', 'Remove the capability, or grant the narrowest one that does the job.')
_c('W4', 'Drop All Capabilities', 'Low', 'sec_workloads', 'securityContext.capabilities.drop', 'contains ALL', 'Add capabilities.drop: [ALL].', optional=True)
_c('W5', "Docker CIS 5.9 and 5.20: Ensure that the host's network namespace is not shared", 'Medium', 'sec_workloads', 'spec.hostNetwork', 'false or absent', 'Remove hostNetwork: true.')
_c('W6', "Docker CIS 5.15: Ensure that the host's process namespace is not shared", 'Medium', 'sec_workloads', 'spec.hostPID', 'false or absent', 'Remove hostPID: true.')
_c('W7', "Docker CIS 5.16: Ensure that the host's IPC namespace is not shared", 'Medium', 'sec_workloads', 'spec.hostIPC', 'false or absent', 'Remove hostIPC: true.')
_c('W8', 'Docker CIS 5.7: Ensure privileged ports are not mapped within containers', 'Medium', 'sec_workloads', 'ports[].hostPort', 'unset or above 1024', 'Map a port above 1024, or expose the workload through a Service.',
   more='A Service nodePort of 1024 or below is not looked for: the node port range starts at 30000.')
_c('W9', 'Secure Shell (ssh) Port Exposed', 'High', 'sec_workloads', 'ports[].containerPort', 'not TCP 22', 'Do not run sshd in a container; use oc exec / oc debug.')
_c('W10', 'Mounting Sensitive Host Directories', 'Medium', 'sec_workloads', 'volumes[].hostPath.path', 'not below /etc, /sys, /dev, /proc or /var', 'Mount a ConfigMap, a Secret or a PersistentVolumeClaim instead of the host path.')
_c('X2', 'Whole host directory mounted', 'High', 'sec_workloads', 'volumes[].hostPath.path', 'not exactly /, /etc, /var, /proc, /sys or /dev (StackRox only matches paths below them)', 'Mount the one file or directory the container reads, read-only.')
_c('W11', 'Mount Container Runtime Socket', 'Medium', 'sec_workloads', 'volumes[].hostPath.path', 'not the CRI-O or docker socket', 'Do not mount the runtime socket: whoever reads it controls every container of the node.')
_c('W12', 'Docker CIS 5.19: Ensure mount propagation mode is not enabled', 'Medium', 'sec_workloads', 'volumeMounts[].mountPropagation', 'not Bidirectional', 'Use HostToContainer or None.')
_c('W13', 'Container using read-write root filesystem', 'Medium', 'sec_workloads', 'securityContext.readOnlyRootFilesystem', 'true', 'Set readOnlyRootFilesystem: true and mount an emptyDir where the container writes.', optional=True)
_c('W14', 'Docker CIS 5.21: Ensure the default seccomp profile is not disabled', 'Medium', 'sec_workloads', 'securityContext.seccompProfile.type', 'not Unconfined', 'Use RuntimeDefault.', optional=True)
_c('W15', 'Docker CIS 5.1 Ensure that, if applicable, an AppArmor Profile is enabled', 'Medium', 'sec_workloads', '-', 'not applicable on OpenShift (SELinux)')
_c('W16', 'Environment Variable Contains Secret', 'High', 'sec_workloads', 'env[].name with a literal value', 'no SECRET or PASSWORD in the name', 'Move the value into a Secret and mount it; the value is never shown here.')
_c('X3', 'Other secret-like variable', 'Low', 'sec_workloads', 'env[].name with a literal value', 'no TOKEN, API_KEY or the like in the name', 'Move the value into a Secret and mount it; the value is never shown here.')
_c('W17', 'Secret Mounted as Environment Variable', 'High', 'sec_workloads', 'env[].valueFrom.secretKeyRef', 'prefer mounted files', 'Mount the Secret as a file: an environment variable is inherited and logged.', optional=True,
   more="StackRox's own criterion is a placeholder (SECRET_KEY); here: any secretKeyRef in env.")
_c('W18', 'Pod Service Account Token Automatically Mounted', 'Medium', 'sec_workloads', 'serviceAccountName and the kube-api-access-* volume', 'no token with the default service account (outside kube-system)',
   'Set automountServiceAccountToken: false, or run under a service account of its own.', more='The ServiceAccount object is not in a must-gather: a pod is judged by its token volume, a workload without pods by its template.')
_c('W19', 'No CPU request or memory limit specified', 'Medium', 'sec_workloads', 'resources.requests.cpu, resources.limits.memory', 'both set', 'Set a CPU request and a memory limit on every container.')
_c('W20', 'Latest tag', 'Low', 'sec_workloads', 'image', 'a fixed version or a digest', 'Name a version tag or a digest.')
_c('C6', 'Image not pinned', 'Low', 'sec_images', 'image', 'pinned with @sha256:', 'Reference the image by digest.')
_c('C5', 'Unexpected registry', 'Info', 'sec_images', 'image', 'from an expected registry', 'Pull from a registry the organisation trusts, or add it to the expected list.',
   more='Expected: registry.redhat.io, registry.access.redhat.com, registry.connect.redhat.com, quay.io/openshift-release-dev and the internal registry.')
_c('W21', 'Kubernetes Dashboard Deployed', 'Low', 'sec_workloads', 'image', 'not kubernetesui/dashboard', 'Remove the dashboard; use the OpenShift console.')
_c('X4', 'Permissive SCC in use', 'High', 'sec_workloads', 'annotation openshift.io/scc', 'restricted-v2 or the like; not privileged, anyuid, hostaccess, hostmount-anyuid or hostnetwork',
   'Run under restricted-v2: remove what the pod asks of the host, then the grant of the SCC.', more='The SCC a pod was admitted under; a workload without pods has no annotation.')
_c('W22', 'Emergency Deployment Annotation', 'High', 'sec_workloads', 'annotation admission.stackrox.io/break-glass', 'absent', 'Remove the annotation once the emergency is over: it bypasses the admission controller.')
_c('W23', 'Required Label: Owner/Team', 'Low', 'sec_workloads', 'labels', 'only if configured', optional=True)
_c('W24', 'Required Annotation: Owner/Team', 'Low', 'sec_workloads', 'annotations', 'only if configured', optional=True)
_c('W25', 'Required Annotation: Email', 'Low', 'sec_workloads', 'annotations', 'only if configured', optional=True)
_c('G3', 'Pods failing', 'Medium', 'cluster', 'status.containerStatuses[]', 'no crash loops, image pull failures or OOM kills', 'Workloads > Pod shows each pod with its events and logs.')
# 2. network exposure
_c('F1', 'Unencrypted Route', 'Medium', 'sec_network', 'Route spec.tls, insecureEdgeTerminationPolicy', 'TLS set; not Allow', 'Terminate TLS on the Route and set insecureEdgeTerminationPolicy: Redirect.')
_c('F2', 'Namespace with no NetworkPolicy', 'Medium', 'sec_network', 'NetworkPolicy spec.podSelector', 'a policy covers all pods', 'Add a default-deny NetworkPolicy (an empty podSelector), then allow what is needed.',
   more='Judged in the namespaces whose NetworkPolicies were collected.')
_c('W26', 'Deployments should have at least one ingress Network Policy', 'Medium', 'sec_network', 'NetworkPolicy policyTypes', 'an Ingress policy selects the pod', 'Add a NetworkPolicy with policyTypes: [Ingress] that selects the workload.', optional=True)
_c('W27', 'Deployments should have at least one egress Network Policy', 'Medium', 'sec_network', 'NetworkPolicy policyTypes', 'an Egress policy selects the pod', 'Add a NetworkPolicy with policyTypes: [Egress] that selects the workload.', optional=True)
_c('W28', 'Deployments with externally exposed endpoints', 'Medium', 'sec_network', 'Route, Ingress, Service type', 'only intended workloads reachable', 'Check each listed workload is meant to be reachable from outside.', optional=True)
# 3. namespace settings, Secrets, ConfigMaps and events
_c('F3', 'Pod Security relaxed', 'Medium', 'sec_admission', 'Namespace label pod-security.kubernetes.io/enforce', 'not privileged', 'Label the namespace restricted or baseline.',
   more='Not listed: openshift-*, kube-* and default, which the platform itself labels privileged (the result says how many).')
_c('A1', 'kubeadmin still present', 'Medium', 'sec_auth', 'Secret kubeadmin in kube-system', 'absent', 'Configure an identity provider, grant cluster-admin to a user of it, then delete the kubeadmin Secret.', more='High when no identity provider is configured (A2).')
_c('E1', 'Expired certificate', 'Critical', 'sec_secrets', 'Secret tls.crt, ca.crt', 'not expired at collection time', 'Renew the certificate (OpenShift rotates its own: an expired one means the rotation is stuck).')
_c('E2', 'Expiring certificate', 'Medium', 'sec_secrets', 'Secret tls.crt, ca.crt', 'more than 30 days left', 'Renew the certificate before it ends.')
_c('E3', 'Weak certificate', 'Medium', 'sec_secrets', 'Secret tls.crt, ca.crt', 'RSA 2048 or more, not SHA-1', 'Reissue with a 2048-bit (or larger) key and a SHA-256 signature.')
_c('F6', 'Secrets in ConfigMaps', 'High', 'sec_secrets', 'ConfigMap keys and contents', 'no private keys or passwords', 'Move the value into a Secret; only the key name is shown here.')
_c('D7', 'Not FIPS', 'Info', 'sec_apiserver', 'ConfigMap cluster-config-v1 in kube-system', 'fips: true where required', 'FIPS mode is chosen at install time.', more='Only the fips field of the install config is read.')
_c('G5', 'Denied events', 'Low', 'sec_admission', 'events', 'no SCC or admission denials', 'The event names what was refused and why: fix the workload, not the policy.')
# 4. cluster configuration
_c('A2', 'No identity provider', 'Medium', 'sec_auth', 'oauths.yaml spec.identityProviders', 'at least one', 'Configure an identity provider (OIDC, LDAP).')
_c('A3', 'HTPasswd in use', 'Low', 'sec_auth', 'oauths.yaml spec.identityProviders', 'not HTPasswd', 'Prefer a central identity provider: an htpasswd file has no lockout, rotation or MFA.')
_c('A4', 'No idle timeout', 'Low', 'sec_auth', 'oauths.yaml tokenConfig.accessTokenInactivityTimeout', 'set', 'Set tokenConfig.accessTokenInactivityTimeout.')
_c('A5', 'Long-lived tokens', 'Medium', 'sec_auth', 'oauths.yaml tokenConfig.accessTokenMaxAgeSeconds', '86400 or less', 'Lower tokenConfig.accessTokenMaxAgeSeconds to a day or less.')
_c('B1', 'Audit logging off', 'High', 'sec_apiserver', 'apiservers.yaml spec.audit.profile', 'not None', 'Set spec.audit.profile to Default or stricter.')
_c('B2', 'etcd not encrypted', 'Medium', 'sec_apiserver', 'apiservers.yaml spec.encryption.type', 'set, not identity', 'Set spec.encryption.type: aesgcm (or aescbc).')
_c('B3', 'Weak TLS', 'High', 'sec_apiserver', 'apiservers.yaml spec.tlsSecurityProfile; also IngressControllers', 'Intermediate or Modern; a Custom profile with TLS 1.2 and no RC4, 3DES, NULL, EXPORT or MD5 cipher', 'Use the Intermediate (the default) or the Modern profile.')
_c('B4', 'Broad CORS', 'High', 'sec_apiserver', 'apiservers.yaml spec.additionalCORSAllowedOrigins', 'no match-anything pattern', 'List the origins that need it; remove the pattern that matches every origin.')
_c('B5', 'Unsupported overrides', 'Medium', 'sec_apiserver', 'operator.openshift.io spec.unsupportedConfigOverrides', 'empty', 'Remove the override: the operator is outside what is tested and supported.')
_c('C1', 'Insecure registries', 'High', 'sec_images', 'images.yaml registrySources.insecureRegistries', 'empty', 'Serve the registry over TLS with a trusted CA (additionalTrustedCA) and remove it from the list.')
_c('C2', 'Any registry allowed', 'Low', 'sec_images', 'images.yaml registrySources', 'allowed or blocked list set', 'Set registrySources.allowedRegistries to the registries the cluster may pull from.')
_c('C3', 'Import not restricted', 'Low', 'sec_images', 'images.yaml allowedRegistriesForImport', 'set', 'Set spec.allowedRegistriesForImport.')
_c('C4', 'No signature policy', 'Info', 'sec_images', 'clusterimagepolicies.yaml', 'at least one', 'Define a ClusterImagePolicy to verify image signatures.')
_c('D1', 'Out of support', 'High', 'cluster', 'clusterversions.yaml version', 'supported', 'Update to a supported minor version.',
   more='Not judged: the end-of-life dates are not shipped with jacarium; the version is shown to compare against the OpenShift life cycle page.')
_c('D2', 'Updates pending or failing', 'Info', 'cluster', 'clusterversions.yaml availableUpdates, Failing', 'up to date, not failing', 'Apply the available update; a failing update names its reason in the ClusterVersion condition.', more='High when the update is failing.')
_c('D3', 'Managed components overridden', 'High', 'cluster', 'clusterversions.yaml spec.overrides', 'empty', 'Remove the override: the component is not reconciled and upgrades are blocked.')
_c('D4', 'Unsupported features', 'High', 'cluster', 'featuregates.yaml spec.featureSet', 'empty', 'A NoUpgrade feature set cannot be undone: such a cluster is not for production.')
_c('D5', 'Apps on control plane', 'Low', 'cluster', 'schedulers.yaml mastersSchedulable', 'false, except small clusters', 'Set mastersSchedulable: false once the cluster has workers.')
_c('G1', 'Operator unhealthy', 'High', 'cluster', 'clusteroperators', 'Available, not Degraded', 'The Cluster page shows each operator with its conditions.')
# 5. other cluster-wide resources
_c('A6', 'Custom permissive SCC', 'Medium', 'sec_admission', 'security.openshift.io/securitycontextconstraints', 'no custom permissive SCC', 'Narrow the SCC to what its workload needs, or use a shipped one.',
   more='An SCC OpenShift does not ship that allows privileged containers, host access or RunAsAny. Access granted through RBAC is not in a must-gather.')
_c('A7', 'SCC open to everyone', 'Critical', 'sec_admission', 'security.openshift.io/securitycontextconstraints groups', 'no permissive SCC for system:authenticated', 'Remove system:authenticated / system:unauthenticated from the SCC\'s groups.')
_c('F4', 'Fragile webhook', 'Medium', 'sec_admission', 'admissionregistration.k8s.io webhooks', 'third-party Fail webhooks limited by namespace', 'Add a namespaceSelector that leaves the platform namespaces out: a webhook that is down otherwise blocks the cluster.')
_c('F5', 'Security webhook fails open', 'Low', 'sec_admission', 'admissionregistration.k8s.io webhooks', 'security webhooks not Ignore', 'With failurePolicy: Ignore the policy is skipped whenever the webhook is down.')
_c('D6', 'Node version mismatch', 'Medium', 'cluster', 'core/nodes status.nodeInfo', 'same versions on all nodes', 'Finish the update (Compute > Machine Config Pools shows what is behind).')
_c('G2', 'Node unhealthy', 'High', 'cluster', 'core/nodes status.conditions', 'Ready, no pressure', 'Compute > Nodes shows each node with its conditions.')
_c('E4', 'Pending CSRs', 'Medium', 'cluster', 'certificates.k8s.io/certificatesigningrequests', 'none pending', 'Approve the request if the node is yours (oc adm certificate approve).')
_c('G4', 'API service down', 'High', 'cluster', 'apiregistration.k8s.io/apiservices', 'Available', 'The APIService condition names the reason; check the pods of the service behind it.')
# 6. audit logs
_c('L1', 'Kubernetes Actions: Exec into Pod', 'High', 'audit', 'objectRef.subresource', 'no unexpected exec', 'The Audit page lists who ran it, when and against which pod.')
_c('L2', 'Kubernetes Actions: Attach to Pod', 'High', 'audit', 'objectRef.subresource', 'no unexpected attach', 'The Audit page lists who ran it, when and against which pod.')
_c('L3', 'Kubernetes Actions: Port Forward to Pod', 'Medium', 'audit', 'objectRef.subresource', 'no unexpected portforward', 'The Audit page lists who ran it, when and against which pod.')
_c('L4', 'OpenShift: Kubeadmin Secret Accessed', 'High', 'audit', 'objectRef secret kubeadmin', 'no unexpected reads')
_c('L5', 'OpenShift: Kubernetes Secret Accessed by an Impersonated User', 'Medium', 'audit', 'impersonatedUser + secrets', 'none')
_c('L6', 'OpenShift: Central Admin Secret Accessed', 'Medium', 'audit', 'secret central-htpasswd', 'none')
_c('I1', 'Anonymous access', 'High', 'audit', 'user system:anonymous, 2xx response', 'none outside public paths')
_c('I2', 'kubeadmin in use', 'Medium', 'audit', 'user kube:admin', 'not used')
_c('I3', 'Admin rights granted', 'High', 'audit', 'bindings to cluster-admin', 'none unexpected', more='Without request bodies only a binding whose name says cluster-admin is seen.')
_c('I4', 'Many denials', 'Low', 'audit', '403 responses per user', 'no spikes')
# 7. ACS itself
_c('H1', 'ACS component down', 'High', 'acs', 'Sensor, Collector and admission control pods', 'all ready')
_c('H2', 'Runtime detection not working', 'High', 'acs', 'Collector log', 'no "Missing BPF tracepoint support"')
_c('H3', 'Scans failing', 'Medium', 'acs', 'Scanner matcher log', 'no "getting vulnerabilities failed"')

# ---------------------------------------------------------------- beyond the StackRox checklist
# Checks added from the hardening references a must-gather can answer. Each is jacarium's own (source "Jacarium");
# `ref` names what it is based on: the CIS Red Hat OpenShift Container Platform Benchmark (the Compliance Operator's
# ocp4-cis rules), the NSA/CISA Kubernetes Hardening Guidance, the Kubernetes Pod Security Standards (PSS), MITRE
# ATT&CK for Containers, the OpenShift documentation.
# The references, each checked against a public source (December 2026):
#   Pod Security Standards   kubernetes.io/docs/concepts/security/pod-security-standards - the controls' names
#   CIS                      the CIS Red Hat OpenShift Container Platform Benchmark v2.0.0, by the section numbers and
#                            titles of ComplianceAsCode's mapping of it (github.com/ComplianceAsCode/content,
#                            controls/cis_ocp_200): the benchmark's own PDF needs a registration. R5 has no section in
#                            it and names the CIS Kubernetes Benchmark v1.9 (kube-bench cfg/cis-1.9/policies.yaml).
#   MITRE ATT&CK             attack.mitre.org; "for Containers" where the technique is in the Containers matrix
#   OpenShift documentation  the page's title in github.com/openshift/openshift-docs (enterprise-4.17)
#   NSA/CISA                 the guidance's PDF could not be fetched: named only for its section Kubernetes Pod Security
PSS_B, PSS_R = 'Pod Security Standards (baseline)', 'Pod Security Standards (restricted)'
NSA = 'NSA/CISA Kubernetes Hardening Guidance v1.2'
CIS = 'CIS OpenShift Benchmark v2.0.0'
ATTACK_C = 'MITRE ATT&CK for Containers'
DOC, KDOC = 'OpenShift documentation', 'Kubernetes documentation'
# workloads
_c('X5', 'Runs as root', 'Medium', 'sec_workloads', 'securityContext.runAsUser, runAsNonRoot (the container\'s, else the pod\'s)', 'a non-zero user, or runAsNonRoot: true',
   'Set runAsNonRoot: true and run under restricted-v2, which assigns a user from the namespace\'s range.', ref=f'{PSS_R}: Running as Non-root; {CIS} 5.2.6 (Minimize the admission of root containers); {NSA}: Kubernetes Pod Security',
   more='A pod without runAsUser is listed when the SCC it was admitted under lets the image choose its user (RunAsAny): root unless the image says otherwise.')
_c('X6', 'Unsafe sysctl', 'Medium', 'sec_workloads', 'spec.securityContext.sysctls', 'only the namespaced, safe sysctls', 'Remove the sysctl, or set it on the node with a Tuned profile.', ref=f'{PSS_B}: Sysctls')
_c('X7', 'Unmasked /proc or host process', 'High', 'sec_workloads', 'securityContext.procMount, windowsOptions.hostProcess', 'procMount Default; no hostProcess', 'Remove procMount: Unmasked and hostProcess: true.',
   ref=f'{PSS_B}: HostProcess, /proc Mount Type')
_c('X8', 'Custom SELinux context', 'Medium', 'sec_workloads', 'securityContext.seLinuxOptions', 'no user or role; type container_t, container_init_t, container_kvm_t or container_engine_t',
   'Remove seLinuxOptions: the SCC assigns the level. spc_t switches SELinux confinement off for the container.', ref=f'{PSS_B}: SELinux')
_c('X9', 'Runtime socket reachable', 'High', 'sec_workloads', 'volumes[].hostPath.path', 'no container runtime socket, and no directory that holds one',
   'Do not mount the socket or its directory: whoever reaches it controls every container of the node.', ref=f'{ATTACK_C} T1611 (Escape to Host)',
   more='What the StackRox policy "Mount Container Runtime Socket" does not list: the containerd, dockershim, cri-dockerd and podman sockets, /run and /var/run, the sockets\' own directories, and another spelling of a listed path (a trailing slash, //, ..).')
_c('X10', 'Sensitive host directory', 'Medium', 'sec_workloads', 'volumes[].hostPath.path', 'not /root, /home, /boot, /usr, /lib, /bin, /sbin, /run, /sysroot or /ostree, nor below them',
   'Mount a ConfigMap, a Secret or a PersistentVolumeClaim instead of the host path.', ref=f'{PSS_B}: HostPath Volumes',
   more='The host directories the StackRox policy "Mounting Sensitive Host Directories" does not match, and another spelling of one it does (//etc, /var/../etc).')
_c('X11', 'No seccomp profile', 'Low', 'sec_workloads', 'securityContext.seccompProfile.type (the container\'s, else the pod\'s)', 'RuntimeDefault or Localhost',
   'Set seccompProfile.type: RuntimeDefault (restricted-v2 does it for the pod).', ref=f'{PSS_R}: Seccomp; {CIS} 5.7.2 (Ensure that the seccomp profile is set to docker/default in your pod definitions)',
   more='Judged on running pods (admission sets the profile); a privileged container is left to W1: seccomp does not confine it.')
# authentication
_c('A8', 'Long-lived service account token', 'Low', 'sec_secrets', 'Secret type kubernetes.io/service-account-token', 'none: pods use bound, expiring tokens',
   'Delete the token Secret; a client outside the cluster asks for a token with oc create token.', ref=f'{KDOC}: Service Accounts; {ATTACK_C} T1528 (Steal Application Access Token)',
   more='A token Secret never expires and works from anywhere until it is deleted. Only the Secret\'s name and type are read.')
_c('A9', 'Identity provider without TLS', 'High', 'sec_auth', 'oauths.yaml spec.identityProviders[]', 'ldaps:// and insecure: false', 'Use ldaps:// (or StartTLS) with the directory\'s CA and remove insecure: true.',
   ref=f'{DOC}: Configuring an LDAP identity provider')
_c('A10', 'Identity mapping by name', 'Low', 'sec_auth', 'oauths.yaml spec.identityProviders[].mappingMethod', 'claim (the default)',
   'Use mappingMethod: claim: with "add" a user of one provider takes over the account of the same name from another.', ref=f'{DOC}: Understanding identity provider configuration (Identity provider parameters: mappingMethod)')
_c('A11', 'Identity provider open to any account', 'High', 'sec_auth', 'oauths.yaml spec.identityProviders[]', 'GitHub limited to organizations or teams, Google to a hostedDomain',
   'Set github.organizations / teams, or google.hostedDomain: without them every account of the provider can log in.', ref=f'{DOC}: Configuring a GitHub or GitHub Enterprise identity provider; Configuring a Google identity provider')
_c('A12', 'OAuth client tokens too long-lived', 'Medium', 'sec_auth', 'oauth.openshift.io/oauthclients accessTokenMaxAgeSeconds, redirectURIs', '86400 or less and not 0; https redirects',
   'Lower accessTokenMaxAgeSeconds on the client (0 means the token never expires) and redirect to https only.', ref=f'Compliance Operator rule ocp4-oauth-or-oauthclient-token-maxage; {DOC}: Configuring OAuth clients')
# RBAC
_c('R1', 'cluster-admin granted', 'High', 'sec_rbac', 'ClusterRoleBinding roleRef cluster-admin', 'only the platform\'s own subjects', 'Bind a narrower role; keep cluster-admin for a break-glass group.',
   ref=f'{CIS} 5.1.1 (Ensure that the cluster-admin role is only used where required)', more='The platform\'s own subjects - system:masters, system:cluster-admins, system:admin and the service accounts of openshift, openshift-* and kube-* namespaces - hold cluster-admin by design: '
        'they are listed in a table of their own at Info level, so that every holder is seen (a service account left behind in an openshift-* namespace too), and are never counted as found.')
_c('R2', 'Everyone bound to a powerful role', 'Critical', 'sec_rbac', 'bindings whose subject is system:authenticated, system:unauthenticated, system:anonymous or system:serviceaccounts', 'none to cluster-admin, admin, edit or a role that reads Secrets or can escalate; none to view or cluster-reader for requests without a login',
   'Remove the binding: it gives the role to every user, or to every service account, of the cluster.', ref=f'{CIS} 5.1.1 (Ensure that the cluster-admin role is only used where required), 5.1.2 (Minimize access to secrets); {ATTACK_C} T1078 (Valid Accounts)')
_c('R3', 'Self-provisioning open to everyone', 'Info', 'sec_rbac', 'ClusterRoleBinding self-provisioners', 'not bound to system:authenticated:oauth', 'Remove the group from self-provisioners so that projects are requested, not created by any user.',
   ref=f'{DOC}: Configuring project creation (Disabling project self-provisioning)', more='The OpenShift default: every logged-in user may create projects.')
_c('R4', 'Wildcard role', 'Medium', 'sec_rbac', 'ClusterRole / Role rules', 'no rule with every verb on every resource', 'List the resources and verbs the role needs.', ref=f'{CIS} 5.1.3 (Minimize wildcard use in Roles and ClusterRoles)',
   more='Custom roles only: not cluster-admin, system:*, openshift* or the roles OLM generates for an operator.')
_c('R5', 'Role can escalate privileges', 'Medium', 'sec_rbac', 'ClusterRole / Role rules', 'no bind, escalate or impersonate', 'Remove the verb: its holder can grant itself any role, or act as any user.',
   ref=f'CIS Kubernetes Benchmark v1.9 5.1.8 (Limit use of the Bind, Impersonate and Escalate permissions in the Kubernetes cluster); {ATTACK_C} T1098.006 (Additional Container Cluster Roles)', more='Custom roles only, as R4.')
_c('R6', 'default service account has extra rights', 'Medium', 'sec_rbac', 'bindings whose subject is a ServiceAccount named default', 'none', 'Run the workload under a service account of its own and bind the role to that.',
   ref=f'{CIS} 5.1.5 (Ensure that default service accounts are not actively used)')
# node configuration
_c('N1', 'Kubelet anonymous access', 'High', 'sec_nodes', 'KubeletConfig spec.kubeletConfig.authentication.anonymous.enabled', 'false (the default)', 'Remove authentication.anonymous.enabled: true from the KubeletConfig.', ref=f'{CIS} 4.2.2 (Ensure that the --anonymous-auth argument is set to false)')
_c('N2', 'Kubelet authorizes everything', 'High', 'sec_nodes', 'KubeletConfig spec.kubeletConfig.authorization.mode', 'Webhook (the default)', 'Remove authorization.mode: AlwaysAllow from the KubeletConfig.', ref=f'{CIS} 4.2.3 (Ensure that the --authorization-mode argument is not set to AlwaysAllow)')
_c('N3', 'Kubelet read-only port', 'Medium', 'sec_nodes', 'KubeletConfig spec.kubeletConfig.readOnlyPort', '0 (the default)', 'Remove readOnlyPort: it serves pod and node data without authentication.', ref=f'{CIS} 4.2.5 (Verify that the read only port is not used or is set to 0)')
_c('N4', 'Kubelet hardening weakened', 'Medium', 'sec_nodes', 'KubeletConfig spec.kubeletConfig, spec.tlsSecurityProfile', 'certificate rotation on, an idle timeout, TLS 1.2 or later, no unsafe sysctls allowed',
   'Remove the setting from the KubeletConfig.', ref=f'{CIS} 4.2.6 (Ensure that the --streaming-connection-idle-timeout argument is not set to 0), 4.2.12 (Ensure that the Kubelet only makes use of Strong Cryptographic Ciphers); Compliance Operator rule ocp4-kubelet-enable-protect-kernel-defaults')
_c('N5', 'SELinux off on nodes', 'High', 'sec_nodes', 'MachineConfig spec.kernelArguments, the file /etc/selinux/config', 'enforcing', 'Remove selinux=0 / enforcing=0: OpenShift is supported with SELinux enforcing only.',
   ref=f'{DOC}: Understanding host and VM security (Securing containers on RHCOS: disabling SELinux is not supported)')
_c('N6', 'Node login beyond the install key', 'Medium', 'sec_nodes', 'MachineConfig spec.config.passwd.users', 'only core, with the installer\'s SSH keys, no password', 'Remove the user, the password hash or the extra key; reach a node with oc debug node/.',
   ref=f'MITRE ATT&CK T1098.004 (Account Manipulation: SSH Authorized Keys); {DOC}: Understanding host and VM security', more='Never shown: a key, a password hash. Named: the MachineConfig, the user, how many keys.')
_c('N7', 'Custom MachineConfig changes sensitive files', 'Medium', 'sec_nodes', 'MachineConfig spec.config.storage.files[].path', 'no custom file under sudoers, ssh, PAM, the container runtime, the kubelet or cron',
   'Check that the file is intended: a MachineConfig writes it on every node of the pool, as root.', ref='MITRE ATT&CK T1053 (Scheduled Task/Job), T1543 (Create or Modify System Process)',
   more='Custom: not rendered-*, not generated by a controller, not the installer\'s 99-*-ssh. The path is named, the content never read (but /etc/selinux/config, for N5).')
_c('N8', 'Custom systemd units on nodes', 'Info', 'sec_nodes', 'MachineConfig spec.config.systemd.units[]', 'only intended units', 'Check that each unit is intended: it runs as root on every node of the pool.', ref='MITRE ATT&CK T1543.002 (Create or Modify System Process: Systemd Service)')
# network
_c('F7', 'Default ingress certificate', 'Info', 'sec_network', 'IngressController spec.defaultCertificate', 'a certificate of the organisation\'s CA', 'Set spec.defaultCertificate: without it routes are served with the ingress operator\'s self-signed wildcard certificate.',
   ref=f'{DOC}: Replacing the default ingress certificate')
_c('F8', 'Route admission relaxed', 'Medium', 'sec_network', 'IngressController spec.routeAdmission', 'wildcardPolicy WildcardsDisallowed, namespaceOwnership Strict',
   'Keep the defaults: with InterNamespaceAllowed another namespace can claim a path of a host name; a wildcard route takes every sub-domain.', ref=f'{DOC}: Ingress Operator (Ingress Controller configuration parameters: routeAdmission)')
_c('F9', 'Service with external IPs', 'Medium', 'sec_network', 'Service spec.externalIPs', 'none', 'Use a Route, an Ingress or a LoadBalancer Service instead: an external IP lets a Service take traffic meant for that address.',
   ref='CVE-2020-8554 (Man in the middle using LoadBalancer or ExternalIPs)')
_c('F10', 'External IPs allowed broadly', 'High', 'sec_network', 'networks.yaml spec.externalIP.policy', 'no externalIP policy (all are rejected), or narrow allowedCIDRs', 'Remove the policy, or allow only the address block set aside for it.',
   ref=f'CVE-2020-8554 (Man in the middle using LoadBalancer or ExternalIPs); {DOC}: Configuring ExternalIPs for services')
# admission
_c('F11', 'Webhook outside the cluster', 'Medium', 'sec_admission', 'admissionregistration.k8s.io webhooks[].clientConfig.url', 'a Service of the cluster', 'Run the webhook in the cluster behind a Service: every matching object is sent to that URL.',
   ref=f'{KDOC}: Dynamic Admission Control')
_c('F12', 'API service without TLS verification', 'Medium', 'sec_admission', 'apiregistration.k8s.io/apiservices spec.insecureSkipTLSVerify', 'false, with a caBundle', 'Set the caBundle (the service CA injects it) and remove insecureSkipTLSVerify.',
   ref=f'{KDOC}: Configure the Aggregation Layer')
_c('D8', 'No project template', 'Low', 'sec_admission', 'projects.yaml spec.projectRequestTemplate', 'a template with a default NetworkPolicy, quota and limits', 'Create a project template (oc adm create-bootstrap-project-template) with a default-deny NetworkPolicy and a ResourceQuota.',
   ref=f'{DOC}: Configuring project creation; {CIS} 5.3.2 (Ensure that all Namespaces have Network Policies defined)', more='The template itself (a Template in openshift-config) is not in a must-gather: only whether one is configured.')
# cluster settings
_c('D9', 'Proxy URL carries credentials', 'Medium', 'sec_apiserver', 'proxies.yaml spec.httpProxy, spec.httpsProxy', 'no user name and password in the URL', 'Use a proxy that authenticates by address, or accept that every pod and node sees the password.',
   ref=f'{DOC}: Configuring the cluster-wide proxy', more='The URL is in the environment of every pod the proxy is injected into. It is never shown here.')
_c('D10', 'Cloud admin credential kept in the cluster', 'Low', 'sec_apiserver', 'cloudcredentials.operator.openshift.io spec.credentialsMode', 'Manual (short-lived tokens)', 'Use manual mode with short-term credentials (STS, Workload Identity), or remove the root Secret after installation.',
   ref=f'{DOC}: About the Cloud Credential Operator; {ATTACK_C} T1552 (Unsecured Credentials)')
_c('C7', 'Registry exposed', 'Low', 'sec_images', 'imageregistry.operator.openshift.io/configs spec.defaultRoute', 'false', 'Expose the internal registry only when images are pushed from outside, and then with a route of its own.',
   ref=f'{DOC}: Exposing the registry')
# the Compliance Operator's own verdicts
_c('K1', 'Compliance Operator: failed rules', 'High', 'cluster', 'compliance.openshift.io ComplianceCheckResult status', 'no FAIL', 'Each result names its rule; its remediation is in the ComplianceRemediation of the same name.',
   ref=f'{DOC}: Supported compliance profiles (ocp4-cis, ocp4-moderate, ocp4-pci-dss ...)', more='The severity is the highest of the failed rules. The results are in a must-gather only when the Compliance Operator\'s own gather was run.')

# The 55 default StackRox policies a must-gather cannot answer: (name, severity, on by default), by what they need.
_IMAGE = '''30-Day Scan Age|Medium|1;90-Day Image Age|Low|1;Alpine Linux Package Manager (apk) in Image|Low|1;Apache Struts: CVE-2017-5638|Critical|1;Docker CIS 4.1: Ensure That a User for the Container Has Been Created|Low|1;Docker CIS 4.7: Alert on Update Instruction|Low|1;Fixable Severity at least Important|High|1;Improper Usage of Orchestrator Secrets Volume|Low|1;Insecure specified in CMD|Low|1;Log4Shell: log4j Remote Code Execution vulnerability|Critical|1;Privileged Containers with Important and Critical Fixable CVEs|High|1;Red Hat Package Manager in Image|Low|1;Secure Shell (ssh) Port Exposed in Image|High|1;Spring4Shell (Spring Framework Remote Code Execution) and Spring Cloud Function vulnerabilities|Critical|1;Ubuntu Package Manager in Image|Low|1;ADD Command used instead of COPY|Low|0;Curl in Image|Low|0;Docker CIS 4.4: Ensure images are scanned and rebuilt to include security patches|Medium|0;Fixable CVSS >= 6 and Privileged|High|0;Fixable CVSS >= 7|High|0;Images with no scans|Medium|0;Rapid Reset: Denial of Service Vulnerability in HTTP/2 Protocol|High|0;Red Hat images must be signed by a Red Hat release key|High|0;Required Image Label|Low|0;Wget in Image|Low|0'''
_RUNTIME = '''Alpine Linux Package Manager Execution|Low|1;Compiler Tool Execution|Low|1;Cryptocurrency Mining Process Execution|High|1;Iptables or nftables Executed in Privileged Container|Critical|1;Linux Group Add Execution|High|1;Linux User Add Execution|High|1;Netcat Execution Detected|Medium|1;Network Management Execution|High|1;Process Targeting Cluster Kubelet Endpoint|High|1;Process Targeting Cluster Kubernetes Docker Stats Endpoint|High|1;Process Targeting Kubernetes Service Endpoint|High|1;Red Hat Package Manager Execution|Low|1;Remote File Copy Binary Execution|Medium|1;Secure Shell Server (sshd) Execution|High|1;Shell Spawned by Java Application|High|1;Ubuntu Package Manager Execution|Low|1;Unauthorized Network Flow|High|1;Unauthorized Process Execution|High|1;chkconfig Execution|Low|1;crontab Execution|Medium|1;iptables Execution|High|1;nmap Execution|High|1;systemctl Execution|Low|1;systemd Execution|Low|1;Login Binaries|High|0;Password Binaries|High|0;Process with UID 0|High|0;SetUID Processes|High|0;Shadow File Modification|High|0;Shell Management|Low|0'''
NOT_POSSIBLE = [{'policy': n, 'severity': s, 'default': d == '1', 'needs': needs}
                for needs, block in (('image scan data', _IMAGE), ('live process or network monitoring', _RUNTIME))
                for n, s, d in (row.split('|') for row in block.split(';'))]


def stackrox_policies():
    """Every default StackRox policy once: {'policy', 'severity', 'default', 'check' (the check's id) or 'needs'
    (what a must-gather lacks)} - the 34 a must-gather answers, then the 55 it cannot."""
    mine = [{'policy': c['policy'], 'severity': c['severity'], 'default': not c['optional'], 'check': c['id']} for c in CHECKS.values() if c['policy']]
    return mine + NOT_POSSIBLE


# ---------------------------------------------------------------- a check's result

def item(name, what='', ns='', kind='', field='', link=None):
    """One object a check found: names and the field that triggered, never a value. link: _kinds.link()."""
    return {'ns': _kinds.text(ns), 'kind': _kinds.text(kind), 'name': _kinds.text(name), 'what': _kinds.text(what), 'field': _kinds.text(field), 'link': link}


def violation(cid, items, note='', severity=None, total=None):
    items = list(items)
    return {'id': cid, 'verdict': 'violation', 'items': items[:ITEMS_MAX], 'total': total if total is not None else len(items), 'note': note, 'severity': severity or CHECKS[cid]['severity']}


def passed(cid, note=''):
    return {'id': cid, 'verdict': 'pass', 'items': [], 'total': 0, 'note': note, 'severity': CHECKS[cid]['severity']}


def judged(cid, items, note='', severity=None):
    """A violation when the check found something, else a pass."""
    items = list(items)
    return violation(cid, items, note, severity) if items else passed(cid, note)


def by_design(res, items, title, label):
    """Objects a result shows beside what it found, at Info level: what holds the setting by design (the platform's
    own cluster-admins). Never part of the verdict, of `total` or of the Findings: the detail lists them in a table
    of their own (`title`), each marked with the Info badge `label`."""
    items = list(items)
    if items:
        res['by_design'] = {'title': title, 'label': label, 'items': items[:ITEMS_MAX], 'total': len(items)}
    return res


def missing(cid, what, looked, reason='trimmed gather'):
    """What the check reads is not in the must-gather: findings.no_data's three parts (what, where, why)."""
    return {'id': cid, 'verdict': 'missing', 'items': [], 'total': 0, 'note': '', 'severity': CHECKS[cid]['severity'], 'what': what, 'looked': list(looked), 'reason': reason}


def not_applicable(cid, why, verdict='na'):
    return {'id': cid, 'verdict': verdict, 'items': [], 'total': 0, 'note': why, 'severity': CHECKS[cid]['severity']}


def elsewhere(cid, where, link, note='', badge=''):
    """Not judged by the Security pages: another page does, when the user opens it (the audit logs are too large to
    read for a summary). where: what a Finding says; badge: the row's Result (short: a long one costs the list a column); link: {'label', 'tab', 'sub_tab', 'query', 'title'} to that page.
    Neither a pass nor missing data."""
    return {'id': cid, 'verdict': 'elsewhere', 'items': [], 'total': 0, 'note': note, 'severity': CHECKS[cid]['severity'], 'where': where, 'badge': badge or where, 'link': dict(link)}


def looked_text(res):
    return 'looked for ' + ', '.join(res.get('looked') or []) + (f"; {res['reason']}" if res.get('reason') else '')


def state_of(res):
    """(badge kind, text, why): the one verdict of the row, the detail and the Findings."""
    c = CHECKS[res['id']]
    v = res['verdict']
    if v == 'violation':
        n = res['total']
        why = f"{n} found: {c['look']} is not \"{c['secure']}\""
        return ('info' if c['optional'] else BADGE[res['severity']]), 'Violation', why
    if v == 'pass':
        return 'ok', 'Pass', res.get('note') or c['secure']
    if v == 'missing':
        return 'muted', 'Not in this must-gather', looked_text(res)
    if v == 'elsewhere':
        return 'info', res['badge'], f"{res['where']}. {res.get('note') or ''}".strip()
    if v == 'unset':
        return 'muted', 'Not configured', res.get('note') or ''
    return 'muted', 'Not applicable', res.get('note') or ''


def severity_text(res):
    c = CHECKS[res['id']]
    return res['severity'] + (' (off by default)' if c['optional'] else '')


# What the letter of a check's id stands for: the hover text wherever an id is shown.
PREFIXES = {'W': 'StackRox deploy-time policy', 'L': 'StackRox audit-log policy', 'A': 'Authentication', 'B': 'API server', 'C': 'Images and registries', 'D': 'Cluster version and settings',
            'E': 'Certificates', 'F': 'Network and admission', 'G': 'Health', 'H': 'ACS (StackRox) itself', 'I': 'Audit activity', 'X': 'Jacarium extra check beyond StackRox',
            'R': 'RBAC', 'N': 'Node configuration', 'K': 'Compliance Operator result'}


def id_hint(cid):
    """'W16 · StackRox deploy-time policy: Environment Variable Contains Secret': an id's hover text."""
    c = CHECKS.get(cid)
    return f"{cid} · {PREFIXES.get(cid[:1], 'Security check')}: {c['title']}" + (f" ({c['ref']})" if c['ref'] else '') if c else ''


def label_of(cid):
    """What a finding is labelled with: the StackRox policy's name (it carries the CIS reference), or that it is
    jacarium's own check."""
    c = CHECKS[cid]
    return f"StackRox policy: {c['policy']}" if c['policy'] else 'Jacarium'


COLUMNS = [('check', 'Check', 'text', 1), ('source', 'Source', 'narrow', 3), ('severity', 'Severity', 'narrow', 2), ('found', 'Found', 'num', 1, 'num')]


def checks_page(sub_tab, plural, area_column=False):
    cols = ([('area', 'Shown on', 'narrow', 2)] if area_column else []) + COLUMNS
    return _kinds.page(TAB, sub_tab, 'Security check', plural, cols, namespaced=False, state='Result', only='Only violations', name='ID', name_w='narrow',
                       filters=(('severity', 'Severity', [(s, s) for s in SEVERITIES]),
                                ('result', 'Result', [(r, r) for r in ('Violation', 'Pass', 'Not in this must-gather', 'Not applicable', 'Not configured') + (('On the Audit page',) if area_column else ())])))


def as_object(res, directory, actions=None):
    """The check's result as an object of the shared kinds page: `_row`, `_state`, `_facets`, `_detail`. The JSON of
    the detail is this object - the catalogue's words and the names found."""
    cid = res['id']
    c = CHECKS[cid]
    kind, text, why = state_of(res)
    obj = {'kind': 'SecurityCheck', 'metadata': {'name': cid},
           'spec': {'check': c['title'], 'source': c['source'], 'stackroxPolicy': c['policy'], 'severity': res['severity'], 'offByDefault': c['optional'], 'reads': c['look'], 'secureSetting': c['secure'], 'remediation': c['fix'], 'basedOn': c['ref']},
           'status': {'result': text, 'found': res['total'], 'note': res.get('note') or '', 'lookedFor': res.get('looked') or []}}
    own = res.get('by_design')
    if own:
        obj['status']['byDesign'] = own['total']
    obj['_age_seconds'] = 0
    obj['_title'] = id_hint(cid)
    obj['_detail'] = detail.generic_detail(obj, [], collection_time(directory), 'the check')
    problems = [(kind, text, why)] if res['verdict'] == 'violation' else []
    _kinds.judge(obj, problems, ok=text, ok_kind=kind, why=why)
    d = obj['_detail']
    if res['verdict'] == 'missing':
        d['findings'] = [no_data(res['what'], res['looked'], res['reason'])]
    obj['_row'] = {'check': c['title'], 'source': c['source'], 'severity': severity_text(res), 'found': res['total'] if res['verdict'] == 'violation' else '-', 'area': AREAS.get(c['area'], '')}
    obj['_sort'] = {'found': res['total'], 'severity': SEVERITIES.index(res['severity'])}
    link = res.get('link') if res['verdict'] == 'elsewhere' else None
    if link:      # the row's "Shown on" is the way there: the other page with this check's filters
        obj['_row']['area'] = {'link': {'text': AREAS.get(c['area'], ''), 'tab': link['tab'], 'sub_tab': link.get('sub_tab'), 'query': link.get('query') or '', 'title': link.get('title') or ''}}
        obj['status']['checkedOn'] = AREAS.get(c['area'], '')
    obj['_facets'] = {'severity': [res['severity']], 'result': [text]}
    d['summary'] = [['Check', c['title']], ['Result', _kinds.badge(kind, text)], ['Severity', severity_text(res)], ['Source', label_of(cid)],
                    ['Looks at', c['look']], ['Secure setting', c['secure']], ['Found', _kinds.plural_s(res['total'], 'object') if res['verdict'] == 'violation' else ''],
                    ['Looked for', ', '.join(res.get('looked') or [])], ['Why not judged', res.get('reason') if res['verdict'] == 'missing' else ''],
                    [own['title'] if own else 'By design', f"{_kinds.plural_s(own['total'], 'object')} listed, not counted as found" if own else ''],
                    ['Note', res.get('note') or ''], ['Based on', c['ref']], ['About', c['more']], ['Remediation', c['fix']]]
    rows = [[i['ns'], i['kind'], i['link'] or i['name'], i['field'], i['what']] for i in res['items']]
    head = [('Namespace', 'narrow'), ('Kind', 'narrow'), ('Name', 'text'), ('Field', 'text'), ('What', 'wrap')]
    d['tables'] = [_kinds.table('Found', head, rows, total=res['total'])] if rows else []
    if own:       # the same columns, and the Info badge that says why a row is no violation
        d['tables'].append(_kinds.table(own['title'], head + [('Level', 'narrow')],
                                        [[i['ns'], i['kind'], i['link'] or i['name'], i['field'], i['what'], _kinds.badge('info', own['label'])] for i in own['items']], total=own['total']))
    d['actions'] = ([{'label': link['label'], 'tab': link['tab'], 'sub_tab': link.get('sub_tab'), 'query': link.get('query') or '', 'title': link.get('title') or ''}] if link else []) + list(actions or [])
    return obj


def names_of(res, n=4):
    seen, out = set(), []
    for i in res['items']:
        key = (i['ns'] + '/' if i['ns'] else '') + i['name']
        if key not in seen:
            seen.add(key)
            out.append(key)
    return ', '.join(out[:n]) + (' …' if len(out) > n else '')


MISSING_LINES = 6      # more places looked for in vain than this are one line (a gather that holds next to nothing)
MISSING_PATHS = 10


def missing_inputs(results):
    """{(what, the places looked for, the reason): [the checks it leaves unjudged]}."""
    gone = {}
    for res in results:
        if res['verdict'] == 'missing':
            gone.setdefault((res['what'], tuple(res['looked']), res['reason']), []).append(res['id'])
    return gone


def missing_brief(gone):
    """One missing-data line for many places looked for in vain: how many checks are not judged, and where the
    parser looked (the first place of each, the first MISSING_PATHS of them; each check names its own)."""
    paths = [looked[0] for (_what, looked, _reason) in gone if looked]
    shown = paths[:MISSING_PATHS] + ([f"{len(paths) - MISSING_PATHS} more places"] if len(paths) > MISSING_PATHS else [])
    return no_data(f"{_kinds.plural_s(sum(len(v) for v in gone.values()), 'check')} not judged: {_kinds.plural_s(len(gone), 'input')} not in this must-gather", shown,
                   'never counted as passed; each check names the files it looked for')


def any_judged(results):
    """Did any check run on data?"""
    return any(res['verdict'] in ('violation', 'pass') for res in results)


def findings_of(results, sub_tab, limits=True, link=True, missing='each'):
    """The Findings of a page of checks: a line per violation (linked to the page searched for the check), one
    no_data line per place that was looked for in vain (the checks it leaves unjudged named), a GOOD only for
    checks that ran on data, and what a must-gather cannot show.
    missing: 'each' (a line per place), 'auto' (one line when there are more than MISSING_LINES), 'none' (the
    caller says it)."""
    out, gone = [], missing_inputs(results)
    npass = 0
    for res in results:
        c = CHECKS[res['id']]
        if res['verdict'] == 'violation':
            sev = 'info' if c['optional'] else BADGE[res['severity']]
            head = f"{res['id']} {c['title']}: {res['total']} found" + (' (off by default in StackRox)' if c['optional'] else '')
            out.append(finding(sev, head, f"{res['severity']}, {label_of(res['id'])}: {names_of(res)}", tab=TAB if link else None, sub_tab=sub_tab, query=res['id'], count=res['total'], hint=id_hint(res['id'])))
        elif res['verdict'] == 'pass':
            npass += 1
        elif res['verdict'] == 'elsewhere':      # a link, not a verdict: Open goes to the page that judges it
            ln = res['link']
            out.append(finding('info', f"{res['id']} {c['title']}: {res['where'][0].lower() + res['where'][1:]}", f"{res['severity']}, {label_of(res['id'])}; Open lists the events there", tab=ln['tab'], sub_tab=ln.get('sub_tab'), query=ln.get('query'), hint=id_hint(res['id'])))
    if missing == 'auto' and len(gone) > MISSING_LINES:
        out.append(missing_brief(gone))
    elif missing != 'none':
        for (what, looked, reason), ids in gone.items():
            out.append(no_data(f"{what}: {', '.join(ids)} not judged", list(looked), reason))
    if npass and not any(f['severity'] in ('bad', 'warn') for f in out):
        out.append(finding('good', f"{_kinds.plural_s(npass, 'check')} passed" + (f", {sum(len(v) for v in gone.values())} not judged" if gone else '')))
    if limits:
        out.append(finding('info', *LIMITS))
    return sort_findings(out)


def page_result(results, the_page, directory, actions=None):
    """parse()'s result of a page of checks, its Findings remembered."""
    out = {'': {res['id']: as_object(res, directory, (actions or {}).get(res['id'])) for res in results}}
    return _kinds.finish(out, the_page, directory, None, None, findings=findings_of(results, the_page['sub_tab']))


def recalled(the_page, directory, parse):
    from parsers.findings import recall
    from parsers.mustgather._common import resolve_data_dir
    return recall((the_page['sub_tab'], resolve_data_dir(directory)), lambda: parse(directory)) or [finding('info', *LIMITS)]


# ---------------------------------------------------------------- reading

def cluster(directory, plural, kind, group):
    """({name: object}, where it was looked for) of a cluster-scoped kind; {} when the gather holds none."""
    got = _kinds.read(directory, plural, kind, '', group, cluster=True, details=False)
    return got.get('') or {}, _kinds.looked(plural, group, cluster=True)


def in_namespace(directory, ns, plural, kind, group='core'):
    """({name: object} or None when the namespace holds no file of the kind, where it was looked for)."""
    root = _objects.root_of(directory)
    out, found = {}, False
    base = os.path.join(root, 'namespaces', ns)
    import glob
    files = [os.path.join(base, group, plural + '.yaml')] + sorted(reportfs.glob(os.path.join(glob.escape(base), group, plural, '*.yaml'))) + sorted(reportfs.glob(os.path.join(glob.escape(base), plural, '*.yaml')))
    for path in files:
        if not reportfs.isfile(path):
            continue
        try:
            items = _objects.load(root, path, kind, _objects.MAX_FILE_BYTES)
        except Exception:  # noqa: BLE001 - unreadable: the kind's own page names the file
            continue
        found = True
        for obj in items:
            meta = obj.get('metadata') if isinstance(obj.get('metadata'), dict) else {}
            if meta.get('name'):
                out.setdefault(_kinds.text(meta['name']), obj)
    return (out if found else None), [f'namespaces/{ns}/{group}/{plural}.yaml', f'namespaces/{ns}/{group}/{plural}/*.yaml', f'namespaces/{ns}/{plural}/*.yaml']


def dig(obj, *path):
    """obj[a][b][c] through dicts only; None when any step is not a dict or the key is absent."""
    for key in path:
        if not isinstance(obj, dict):
            return None
        obj = obj.get(key)
    return obj
