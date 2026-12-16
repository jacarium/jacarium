"""Security > Workload Security of a must-gather: the StackRox / ACS workload policies a manifest answers (W1-W25)
and jacarium's own beside them (X1-X11: what StackRox's criteria miss and the Pod Security Standards ask for; the
image checks C5 / C6), one row per workload.

A container's securityContext is read the way the kubelet applies it: the container's own field, else the pod's
(runAsUser, runAsNonRoot, seccompProfile, seLinuxOptions). A host path is judged as written (the StackRox checks:
their criteria are exact) and normalised (the X checks: a trailing slash, // and .. name the same directory).

A workload, not a pod: every pod is followed to its owner (Pod -> ReplicaSet -> Deployment, Job -> CronJob), so
a DaemonSet with 500 pods is one row. The running pod's spec is judged when the gather holds one (admission may
have changed it: the SCC, the token volume); a workload without pods is judged by its pod template. containers and
initContainers both count.

Read, per namespace: core/pods.yaml and pods/<pod>/<pod>.yaml, apps/{deployments,daemonsets,statefulsets,
replicasets}.yaml, batch/{jobs,cronjobs}.yaml - every file through _objects.load (inside the gather, size capped).

Every namespace is judged alike, the platform's too: the row shows its namespace and the page's Namespaces filter
narrows the list, as on the Pod and Deployment pages.

Never a value: an environment variable is named, its value is not read into any result (W16, X3, W17)."""
import glob
import os
import posixpath
import re

from parsers.findings import finding, no_data, sort_findings
from parsers.mustgather import _kinds, _objects, _seccheck as sc, securitycontextconstraints as scc_page
from parsers.mustgather._common import unreadable
from parsers import reportfs

text = _kinds.text
SUB = 'sec_workloads'
LOOKED = ['namespaces/*/pods/*/*.yaml', 'namespaces/*/core/pods.yaml', 'namespaces/*/apps/{deployments,daemonsets,statefulsets}.yaml', 'namespaces/*/batch/{jobs,cronjobs}.yaml']
NONE = ('No pods or workloads in this must-gather', LOOKED, 'trimmed gather')
PAGE = _kinds.page(sc.TAB, SUB, 'Workload', 'Workloads', [
    ('kind', 'Kind', 'narrow', 1), ('scc', 'SCC', 'narrow', 2), ('pods', 'Pods', 'num', 3, 'num'), ('found', 'Findings', 'num', 1, 'num'), ('checks', 'Checks', 'text', 2)],
    state='Severity', only='Only High and Medium', filters=(('check', 'Check', []), ('severity', 'Severity', [(s, s) for s in sc.SEVERITIES] + [('Optional', 'Off by default')])))

WORKLOADS = (('Deployment', 'deployments', 'apps'), ('DaemonSet', 'daemonsets', 'apps'), ('StatefulSet', 'statefulsets', 'apps'), ('ReplicaSet', 'replicasets', 'apps'),
             ('Job', 'jobs', 'batch'), ('CronJob', 'cronjobs', 'batch'))
SUB_TAB_OF = {'Deployment': 'deployment', 'DaemonSet': 'daemonset', 'StatefulSet': 'statefulset', 'ReplicaSet': 'replicaset', 'Job': 'job', 'CronJob': 'cronjob', 'Pod': 'pod'}
SENSITIVE_BELOW = re.compile(r'^(/etc/.*|/sys/.*|/dev/.*|/proc/.*|/var/.*)$')       # StackRox's pattern: below, not the directory itself
WHOLE_HOST = {'/', '/etc', '/var', '/proc', '/sys', '/dev'}
RUNTIME_SOCKETS = {'/var/run/docker.sock', '/var/run/crio/crio.sock', '/run/crio/crio.sock'}
# what a container may add under the Pod Security Standards' baseline: every other capability is "powerful" (X1)
BASELINE_CAPS = {'AUDIT_WRITE', 'CHOWN', 'DAC_OVERRIDE', 'FOWNER', 'FSETID', 'KILL', 'MKNOD', 'NET_BIND_SERVICE', 'SETFCAP', 'SETGID', 'SETPCAP', 'SETUID', 'SYS_CHROOT'}
# X9: the runtime sockets StackRox's list lacks, and the directories that hold a runtime socket
MORE_SOCKETS = {'/run/containerd/containerd.sock', '/var/run/containerd/containerd.sock', '/run/docker.sock', '/run/dockershim.sock', '/var/run/dockershim.sock', '/run/cri-dockerd.sock',
                '/var/run/cri-dockerd.sock', '/run/podman/podman.sock', '/var/run/podman/podman.sock', '/run/k3s/containerd/containerd.sock'}
SOCKET_DIRS = {'/run', '/var/run', '/run/crio', '/var/run/crio', '/run/containerd', '/var/run/containerd', '/run/podman', '/var/run/podman'}
# X10: host directories outside StackRox's five trees
MORE_SENSITIVE = ('/root', '/home', '/boot', '/usr', '/lib', '/lib64', '/bin', '/sbin', '/run', '/sysroot', '/ostree')
STACKROX_TREES = ('/etc', '/sys', '/dev', '/proc', '/var')
# X6: the sysctls a pod may set (namespaced and safe: the Pod Security Standards' baseline list)
SAFE_SYSCTLS = {'kernel.shm_rmid_forced', 'net.ipv4.ip_local_port_range', 'net.ipv4.ip_unprivileged_port_start', 'net.ipv4.tcp_syncookies', 'net.ipv4.ping_group_range', 'net.ipv4.ip_local_reserved_ports',
                'net.ipv4.tcp_keepalive_time', 'net.ipv4.tcp_fin_timeout', 'net.ipv4.tcp_keepalive_intvl', 'net.ipv4.tcp_keepalive_probes', 'net.ipv4.tcp_rmem', 'net.ipv4.tcp_wmem',
                'net.ipv4.tcp_slow_start_after_idle', 'net.ipv4.tcp_notsent_lowat'}     # the Pod Security Standards' list (kubernetes.io)
SELINUX_TYPES = {'', 'container_t', 'container_init_t', 'container_kvm_t', 'container_engine_t'}
ANY_UID_SCC = {'privileged', 'anyuid', 'hostmount-anyuid', 'hostmount-anyuid-v2', 'node-exporter', 'privileged-genevalogging'}     # the shipped SCCs with runAsUser RunAsAny
ENV_SECRET = re.compile(r'SECRET|PASSWORD', re.I)                                    # StackRox: .*SECRET.*|.*PASSWORD.*
ENV_SECRET_LIKE = re.compile(r'TOKEN|API_?KEY|PASSWD|PRIVATE_?KEY|ACCESS_?KEY|CREDENTIAL', re.I)
PERMISSIVE_SCC = {'privileged', 'anyuid', 'hostaccess', 'hostmount-anyuid', 'hostmount-anyuid-v2', 'hostnetwork', 'hostnetwork-v2'}
EXPECTED_REGISTRIES = ('registry.redhat.io/', 'registry.access.redhat.com/', 'registry.connect.redhat.com/', 'quay.io/openshift-release-dev/', 'image-registry.openshift-image-registry.svc:5000/')
WORKLOAD_CHECKS = [c for c in sc.CHECKS if c[0] in 'WX' and c not in ('W26', 'W27', 'W28')] + ['C6', 'C5']
RESTARTS_MAX = 10

_cache = {}


def _d(v):
    return v if isinstance(v, dict) else {}


def _l(v):
    return [i for i in v if isinstance(i, dict)] if isinstance(v, list) else []


def image_parts(image):
    """(registry host, tag, pinned by digest) of an image reference."""
    image = text(image).strip()
    ref, _, digest = image.partition('@')
    last = ref.rsplit('/', 1)[-1]
    tag = last.rsplit(':', 1)[1] if ':' in last else ''
    first = ref.split('/', 1)[0]
    registry = first if '/' in ref and ('.' in first or ':' in first or first == 'localhost') else 'docker.io'
    return registry, tag, digest.startswith('sha256:')


def expected_registry(image):
    registry, _tag, _pinned = image_parts(image)
    ref = text(image).strip()
    return any(ref.startswith(p) for p in EXPECTED_REGISTRIES) if '/' in ref and registry != 'docker.io' else False


def containers_of(spec):
    """[(container, 'containers' | 'initContainers' | 'ephemeralContainers')]"""
    return [(c, key) for key in ('initContainers', 'containers', 'ephemeralContainers') for c in _l(spec.get(key))]


def judge_spec(w):
    """The findings of one workload: [(check id, container name, field, what)] - names and fields, never a value."""
    spec, ns, out = w['spec'], w['ns'], []

    def add(cid, container, field, what):
        out.append((cid, container, field, what))

    pod_sc = _d(spec.get('securityContext'))
    for flag, cid in (('hostNetwork', 'W5'), ('hostPID', 'W6'), ('hostIPC', 'W7')):
        if spec.get(flag) is True:
            add(cid, '', f'spec.{flag}', f'{flag}: true')
    for v in _l(spec.get('volumes')):
        path = text(_d(v.get('hostPath')).get('path'))
        if not path:
            continue
        field = f"volumes[{text(v.get('name'))}].hostPath.path"
        norm = path.rstrip('/') or '/'
        norm = posixpath.normpath('/' + path.lstrip('/')) if path.startswith('/') else norm      # '//etc/', '/var/../etc' -> '/etc'
        if SENSITIVE_BELOW.match(path):
            add('W10', '', field, path)
        if norm in WHOLE_HOST:
            add('X2', '', field, f'the whole of {norm}')
        if path in RUNTIME_SOCKETS:
            add('W11', '', field, path)
        elif norm in RUNTIME_SOCKETS:
            add('X9', '', field, f'{path}: the runtime socket {norm} in a spelling the StackRox policy does not match')
        elif norm in MORE_SOCKETS:
            add('X9', '', field, f'{path}: a container runtime socket')
        elif norm in SOCKET_DIRS:
            add('X9', '', field, f'{path}: the directory of a container runtime socket')
        if any(norm == d or norm.startswith(d + '/') for d in MORE_SENSITIVE) and norm not in SOCKET_DIRS and norm not in MORE_SOCKETS and norm not in RUNTIME_SOCKETS:
            add('X10', '', field, path)
        elif not SENSITIVE_BELOW.match(path) and any(norm.startswith(d + '/') for d in STACKROX_TREES):
            add('X10', '', field, f'{path}: below {norm.split("/")[1]} in a spelling the StackRox policy does not match')
    pod_seccomp = text(_d(pod_sc.get('seccompProfile')).get('type'))
    all_containers = containers_of(spec)
    # the pod's profile counts where a container has none of its own: a pod-level Unconfined that every container overrides confines them all
    if pod_seccomp == 'Unconfined' and (not all_containers or any(not text(_d(_d(c.get('securityContext')).get('seccompProfile')).get('type')) for c, _ in all_containers)):
        add('W14', '', 'spec.securityContext.seccompProfile.type', 'Unconfined')
    for s in _l(pod_sc.get('sysctls')):
        if text(s.get('name')) not in SAFE_SYSCTLS:
            add('X6', '', 'spec.securityContext.sysctls', f"sysctl {text(s.get('name'))}")
    if _d(pod_sc.get('windowsOptions')).get('hostProcess') is True:
        add('X7', '', 'spec.securityContext.windowsOptions.hostProcess', 'hostProcess: true')
    for c, where in containers_of(spec):
        name = text(c.get('name'))
        csc = _d(c.get('securityContext'))
        at = f'{where}[{name}]'
        if csc.get('privileged') is True:
            add('W1', name, f'{at}.securityContext.privileged', 'privileged: true')
        if csc.get('allowPrivilegeEscalation') is not False:
            add('W2', name, f'{at}.securityContext.allowPrivilegeEscalation', 'true' if csc.get('allowPrivilegeEscalation') is True else 'not set (the default allows it)')
        caps = _d(csc.get('capabilities'))
        added = [text(x) for x in caps.get('add') or [] if isinstance(x, str)]
        dropped = [text(x).upper() for x in caps.get('drop') or [] if isinstance(x, str)]
        for cap in added:
            if cap == 'SYS_ADMIN':
                add('W3', name, f'{at}.securityContext.capabilities.add', cap)
            bare = cap.upper()[4:] if cap.upper().startswith('CAP_') else cap.upper()
            if (bare == 'SYS_ADMIN' and cap != 'SYS_ADMIN') or (bare != 'SYS_ADMIN' and bare not in BASELINE_CAPS):
                add('X1', name, f'{at}.securityContext.capabilities.add', cap + (' (the spelling StackRox does not match)' if bare == 'SYS_ADMIN' else ''))
        if 'ALL' not in dropped:
            add('W4', name, f'{at}.securityContext.capabilities.drop', 'ALL is not dropped')
        if csc.get('readOnlyRootFilesystem') is not True:
            add('W13', name, f'{at}.securityContext.readOnlyRootFilesystem', 'not true')
        seccomp = text(_d(csc.get('seccompProfile')).get('type'))
        if seccomp == 'Unconfined':
            add('W14', name, f'{at}.securityContext.seccompProfile.type', 'Unconfined')
        if not (seccomp or pod_seccomp) and w['from'] == 'pod' and csc.get('privileged') is not True:
            add('X11', name, f'{at}.securityContext.seccompProfile', 'no seccomp profile on the container or the pod')
        # the user: the container's field, else the pod's
        uid = csc.get('runAsUser') if csc.get('runAsUser') is not None else pod_sc.get('runAsUser')
        nonroot = csc.get('runAsNonRoot') if csc.get('runAsNonRoot') is not None else pod_sc.get('runAsNonRoot')
        if uid == 0 and isinstance(uid, int) and not isinstance(uid, bool):
            add('X5', name, f'{at}.securityContext.runAsUser', 'runAsUser: 0')
        elif uid is None and nonroot is not True and w['from'] == 'pod' and w['scc'] in ANY_UID_SCC:
            add('X5', name, f'{at}.securityContext.runAsNonRoot', f"no runAsUser and runAsNonRoot is not true under the SCC {w['scc']}: the image chooses the user")
        if text(csc.get('procMount')) == 'Unmasked':
            add('X7', name, f'{at}.securityContext.procMount', 'procMount: Unmasked')
        if _d(csc.get('windowsOptions')).get('hostProcess') is True:
            add('X7', name, f'{at}.securityContext.windowsOptions.hostProcess', 'hostProcess: true')
        for selinux, where_set in ((_d(csc.get('seLinuxOptions')), f'{at}.securityContext.seLinuxOptions'), (_d(pod_sc.get('seLinuxOptions')) if not csc.get('seLinuxOptions') else {}, 'spec.securityContext.seLinuxOptions')):
            odd = [f"{k} {text(selinux.get(k))}" for k in ('user', 'role') if selinux.get(k)] + ([f"type {text(selinux.get('type'))}"] if text(selinux.get('type')) not in SELINUX_TYPES else [])
            if odd:
                add('X8', name, where_set, ', '.join(odd) + (': SELinux does not confine the container' if text(selinux.get('type')) == 'spc_t' else ''))
        for p in _l(c.get('ports')):
            host_port = p.get('hostPort')
            if isinstance(host_port, int) and 0 < host_port <= 1024:
                add('W8', name, f'{at}.ports.hostPort', f'host port {host_port}')
            if p.get('containerPort') == 22 and text(p.get('protocol') or 'TCP').upper() == 'TCP':
                add('W9', name, f'{at}.ports.containerPort', 'TCP 22')
        for m in _l(c.get('volumeMounts')):
            if text(m.get('mountPropagation')) == 'Bidirectional':
                add('W12', name, f"{at}.volumeMounts[{text(m.get('name'))}].mountPropagation", 'Bidirectional')
        for e in _l(c.get('env')):
            var = text(e.get('name'))
            if isinstance(e.get('valueFrom'), dict):       # the value comes from elsewhere
                if isinstance(e['valueFrom'].get('secretKeyRef'), dict):
                    add('W17', name, f'{at}.env[{var}].valueFrom.secretKeyRef', f'variable {var} (from a Secret)')
                continue
            # a literal: only the name is looked at, the value is never read
            if ENV_SECRET.search(var):
                add('W16', name, f'{at}.env[{var}]', f'variable {var} (value not shown)')
            elif ENV_SECRET_LIKE.search(var):
                add('X3', name, f'{at}.env[{var}]', f'variable {var} (value not shown)')
        if where == 'containers':
            res = _d(c.get('resources'))
            # a CPU limit without a request is a request of the same size (the API server fills it in: a template shows only the limit)
            lacks = [n for n, v in (('CPU request', _d(res.get('requests')).get('cpu') or _d(res.get('limits')).get('cpu')), ('memory limit', _d(res.get('limits')).get('memory'))) if v in (None, '', 0, '0')]
            if lacks:
                add('W19', name, f'{at}.resources', 'no ' + ' and no '.join(lacks))
        image = text(c.get('image'))
        registry, tag, pinned = image_parts(image)
        if image:
            if tag == 'latest' or (not tag and not pinned):
                add('W20', name, f'{at}.image', 'tag latest' if tag == 'latest' else 'no tag (latest is pulled)')
            if not pinned:
                add('C6', name, f'{at}.image', 'no @sha256: digest')
            if not expected_registry(image):
                add('C5', name, f'{at}.image', f'registry {registry}')
            if 'kubernetesui/dashboard' in image:
                add('W21', name, f'{at}.image', 'the Kubernetes dashboard')
    # W18: the default service account's token in the pod
    account = text(spec.get('serviceAccountName') or spec.get('serviceAccount')) or 'default'
    if ns != 'kube-system' and account == 'default':
        if w['from'] == 'pod':
            if any(text(v.get('name')).startswith('kube-api-access-') for v in _l(spec.get('volumes'))):
                add('W18', '', 'spec.serviceAccountName', 'the default service account, its token mounted (kube-api-access-*)')
        elif spec.get('automountServiceAccountToken') is not False:
            add('W18', '', 'spec.automountServiceAccountToken', 'the default service account, automount not disabled (judged by the template: no pod in the must-gather)')
    if w['scc'] in PERMISSIVE_SCC:
        add('X4', '', 'metadata.annotations[openshift.io/scc]', f"admitted under {w['scc']}")
    if w['break_glass']:
        add('W22', '', 'metadata.annotations[admission.stackrox.io/break-glass]', 'present')
    return out


# ---------------------------------------------------------------- the inventory: every workload once

def _files(root):
    base = os.path.join(glob.escape(root), 'namespaces', '*')
    out = reportfs.glob(os.path.join(base, 'pods', '*', '*.yaml')) + reportfs.glob(os.path.join(base, 'core', 'pods.yaml'))
    for _kind, plural, group in WORKLOADS:
        out += reportfs.glob(os.path.join(base, group, plural + '.yaml')) + reportfs.glob(os.path.join(base, group, plural, '*.yaml')) + reportfs.glob(os.path.join(base, plural, '*.yaml'))
    return sorted(out)


def _signature(files):
    sig = []
    for p in files:
        try:
            st = reportfs.stat(p)
            sig.append((p, st.st_mtime, st.st_size))
        except OSError:
            continue
    return tuple(sig)


def _pod_trouble(pod):
    """What G3 reports of a pod's status: ['CrashLoopBackOff', 'OOMKilled', '14 restarts'] ..."""
    out = []
    status = _d(pod.get('status'))
    for cs in _l(status.get('initContainerStatuses')) + _l(status.get('containerStatuses')):
        waiting = text(_d(_d(cs.get('state')).get('waiting')).get('reason'))
        if waiting in ('CrashLoopBackOff', 'ImagePullBackOff', 'ErrImagePull'):
            out.append(waiting)
        for key in ('state', 'lastState'):
            if text(_d(_d(cs.get(key)).get('terminated')).get('reason')) == 'OOMKilled':
                out.append('OOMKilled')
        restarts = cs.get('restartCount')
        if isinstance(restarts, int) and restarts > RESTARTS_MAX:
            out.append(f'{restarts} restarts')
    return sorted(set(out))


def inventory(directory):
    """Every workload of the gather once: {'workloads': [w], 'pods': n, 'namespaces': [those with a pod or a
    workload], 'unreadable': [records], 'images': {digest reference}, 'trouble': [(ns, pod, [what])]}.
    w: {'ns', 'kind', 'name', 'from' ('pod' | 'template'), 'pods', 'spec', 'labels' (the pods'), 'scc',
    'break_glass', 'file', 'created', 'ready' (ready pods), 'pod_names'}; 'pod_scc': [(ns, pod, the SCC its annotation
    openshift.io/scc names or '')] of every pod (Workloads > SCC counts them). Cached while the files keep their sizes
    and mtimes: the security pages share one read."""
    root = _objects.root_of(directory)
    files = _files(root)
    key = _signature(files)
    hit = _cache.get(root)
    if hit and hit[0] == key:
        return hit[1]
    broken, images, trouble = [], set(), []
    lists = {}      # kind -> {ns: {name: obj}}
    for kind, plural, group in WORKLOADS:
        got = _kinds.read(directory, plural, kind, '', group, details=False)
        broken += got.get('_unreadable') or []
        lists[kind] = {ns: objs for ns, objs in got.items() if not ns.startswith('_')}
    workloads = {}

    def controller(meta):
        return next((o for o in _l(meta.get('ownerReferences')) if o.get('controller')), None) or next(iter(_l(meta.get('ownerReferences'))), None)

    def top_owner(ns, kind, name, meta):
        """Follow the owners to the top: (kind, name, the top object or None)."""
        obj = None
        for _ in range(4):
            own = controller(meta)
            if not own or text(own.get('kind')) not in SUB_TAB_OF or text(own.get('kind')) == 'Pod':
                break
            kind, name = text(own.get('kind')), text(own.get('name'))
            obj = _d(_d(lists.get(kind)).get(ns)).get(name)
            if obj is None:
                if kind == 'ReplicaSet' and '-' in name:      # the ReplicaSet is not in the gather: its Deployment is its name without the template hash
                    dep = name.rsplit('-', 1)[0]
                    if dep in _d(lists['Deployment'].get(ns)):
                        kind, name, obj = 'Deployment', dep, lists['Deployment'][ns][dep]
                break
            meta = obj['metadata']
        return kind, name, obj

    def record(ns, kind, name, top, spec, pod_meta, source, rel):
        top_meta = _d(top.get('metadata')) if top else pod_meta
        ann = dict(_d(top_meta.get('annotations')))
        ann.update(_d(pod_meta.get('annotations')))
        return {'ns': ns, 'kind': kind, 'name': name, 'from': source, 'pods': 0, 'ready': 0, 'spec': _d(spec), 'labels': {text(k): text(v) for k, v in _d(pod_meta.get('labels')).items()},
                'scc': text(_d(pod_meta.get('annotations')).get('openshift.io/scc')), 'break_glass': 'admission.stackrox.io/break-glass' in ann, 'file': rel,
                'created': text(top_meta.get('creationTimestamp')), 'pod_names': []}

    seen_pods = set()
    pod_scc = []
    npods = 0
    for path in [p for p in files if os.sep + 'pods' + os.sep in p or p.endswith(os.sep + 'pods.yaml')]:
        rel = os.path.relpath(path, root)
        ns_dir = rel.split(os.sep)[1]
        try:
            items = _objects.load(root, path, 'Pod', _objects.MAX_FILE_BYTES)
        except _objects.Refused as e:
            broken.append({'file': rel, 'reason': str(e), 'error': str(e)})
            continue
        except Exception as e:  # noqa: BLE001 - a readable reason, never the raw exception (it could quote the file)
            broken.append(unreadable(path, e, root))
            continue
        for pod in items:
            meta = _d(pod.get('metadata'))
            pod_name = text(meta.get('name'))
            if not pod_name or (ns_dir, pod_name) in seen_pods:
                continue
            seen_pods.add((ns_dir, pod_name))
            npods += 1
            pod_scc.append((ns_dir, pod_name, text(_d(meta.get('annotations')).get('openshift.io/scc'))))
            kind, name, top = top_owner(ns_dir, 'Pod', pod_name, meta)
            w = workloads.get((ns_dir, kind, name))
            if w is None or w['from'] != 'pod':
                w = workloads[(ns_dir, kind, name)] = record(ns_dir, kind, name, top, pod.get('spec'), meta, 'pod', rel)
            w['pods'] += 1
            if len(w['pod_names']) < 20:
                w['pod_names'].append(pod_name)
            status = _d(pod.get('status'))
            if any(c.get('type') == 'Ready' and c.get('status') == 'True' for c in _l(status.get('conditions'))):
                w['ready'] += 1
            for cs in _l(status.get('containerStatuses')) + _l(status.get('initContainerStatuses')):
                if '@sha256:' in text(cs.get('imageID')):
                    images.add(text(cs.get('imageID')).split('://')[-1])
            bad = _pod_trouble(pod)
            if bad:
                trouble.append((ns_dir, pod_name, bad))
    # the workloads no pod of the gather belongs to: judged by their template
    for kind, plural, group in WORKLOADS:
        for ns, objs in lists[kind].items():
            for name, obj in objs.items():
                meta, spec = obj['metadata'], obj['spec']
                if (ns, kind, name) in workloads or controller(meta):       # has pods, or is another workload's (a Deployment's ReplicaSet, a CronJob's Job)
                    continue
                if kind == 'ReplicaSet' and spec.get('replicas') == 0:
                    continue
                template = _d(_d(_d(spec.get('jobTemplate')).get('spec')).get('template')) if kind == 'CronJob' else _d(spec.get('template'))
                if not template:
                    continue
                workloads[(ns, kind, name)] = record(ns, kind, name, obj, template.get('spec'), _d(template.get('metadata')), 'template', f'namespaces/{ns}/{group}/{plural}.yaml')
    out = {'workloads': [workloads[k] for k in sorted(workloads)], 'pods': npods, 'namespaces': sorted({k[0] for k in workloads}), 'unreadable': broken,
           'images': sorted(images), 'trouble': sorted(trouble), 'pod_scc': sorted(pod_scc)}
    for w in out['workloads']:
        w['findings'] = judge_spec(w)
    _cache.clear()
    _cache[root] = (key, out)
    return out


# ---------------------------------------------------------------- the checks' results (the Security Checks page)

def workload_link(w):
    key = f"{w['ns']}/{w['name']}" + (f" ({w['kind']})" if w.get('dup') else '')
    return _kinds.link(w['name'], SUB, key, tab=sc.TAB, title='Open the workload\'s findings')


def evaluate(directory, only=None):
    """[result] of the workload checks (all, or the ids in `only`): a violation lists the workloads."""
    inv = inventory(directory)
    ids = [c for c in WORKLOAD_CHECKS if only is None or c in only]
    unset = {c: sc.not_applicable(c, 'site-specific: no required label or annotation is configured', verdict='unset') for c in ('W23', 'W24', 'W25')}
    unset['W15'] = sc.not_applicable('W15', 'OpenShift confines containers with SELinux, not AppArmor')
    if not inv['workloads']:
        return [unset.get(c) or sc.missing(c, *NONE) for c in ids]
    found = {c: [] for c in ids}
    _mark_duplicates(inv)
    for w in inv['workloads']:
        for cid, container, field, what in w['findings']:
            if cid in found:
                found[cid].append(sc.item(w['name'], what + (f' (container {container})' if container else ''), w['ns'], w['kind'], field, workload_link(w)))
    scope = f"{_kinds.plural_s(len(inv['workloads']), 'workload')} ({_kinds.plural_s(inv['pods'], 'pod')}) in {_kinds.plural_s(len(inv['namespaces']), 'namespace')}"
    out = []
    for c in ids:
        out.append(unset.get(c) or sc.judged(c, found[c], 'judged on ' + scope))
    return out


def _mark_duplicates(inv):
    """Two workloads of one name in a namespace (a Deployment and a Job): the list's key names the kind."""
    seen = {}
    for w in inv['workloads']:
        seen.setdefault((w['ns'], w['name']), []).append(w)
    for same in seen.values():
        for w in same:
            w['dup'] = len(same) > 1


# ---------------------------------------------------------------- the page: one row per workload

def parse(directory):
    inv = inventory(directory)
    _mark_duplicates(inv)
    result, fired = {}, {}
    if inv['unreadable']:
        result['_unreadable'] = inv['unreadable']
    from parsers.mustgather import detail
    from parsers.mustgather._common import collection_time
    gather = collection_time(directory)
    sccs = scc_page.read_all(directory)[0]      # an SCC the gather holds is a link to its row on Workloads > SCC
    for w in inv['workloads']:
        name = w['name'] + (f" ({w['kind']})" if w['dup'] else '')
        obj = {'kind': w['kind'], 'metadata': {'name': w['name'], 'namespace': w['ns'], **({'creationTimestamp': w['created']} if w['created'] else {})},
               'spec': {}, 'status': {'judgedFrom': 'a running pod' if w['from'] == 'pod' else 'the pod template', 'pods': w['pods'], 'file': w['file']}}
        age = detail.seconds_before(w['created'], gather)
        obj['_age_seconds'] = age if age is not None else 0
        obj['_detail'] = detail.generic_detail(obj, [], gather, 'the workload')
        rows, problems, sevs, ids = [], [], set(), []
        for cid, container, field, what in w['findings']:
            c = sc.CHECKS[cid]
            kind = 'info' if c['optional'] else sc.BADGE[c['severity']]
            sevs.add('Optional' if c['optional'] else c['severity'])
            if cid not in ids:
                ids.append(cid)
            fired.setdefault(cid, set()).add((w['ns'], w['kind'], w['name']))
            problems.append((kind, c['severity'] if not c['optional'] else 'Off by default', f"{cid} {c['title']}"))
            rows.append({'cells': [cid, c['title'], c['source'], _kinds.badge(kind, c['severity'] + (' (off by default)' if c['optional'] else '')), container, field, what],
                         'cls': 'ui-row-bad' if kind == 'bad' else ('ui-row-warn' if kind == 'warn' else ''), '_rank': (_kinds.RANK[kind], sc.SEVERITIES.index(c['severity']), cid)})
        rows.sort(key=lambda r: r.pop('_rank'))
        worst = sorted(problems, key=lambda p: (_kinds.RANK[p[0]], sc.SEVERITIES.index(p[1]) if p[1] in sc.SEVERITIES else 9))[:1]
        _kinds.judge(obj, worst, ok='Pass', why='no check fired on this workload')
        d = obj['_detail']
        # the detail's Findings: a line per check that fired, never per container
        per = {}
        for cid, container, _field, _what in w['findings']:
            per.setdefault(cid, []).append(container)
        d['findings'] = sort_findings([finding('info' if sc.CHECKS[cid]['optional'] else sc.BADGE[sc.CHECKS[cid]['severity']], f"{cid} {sc.CHECKS[cid]['title']}",
                                               f"{sc.CHECKS[cid]['severity']}{' (off by default in StackRox)' if sc.CHECKS[cid]['optional'] else ''}, {sc.label_of(cid)}. {sc.CHECKS[cid]['fix']}".strip(), count=len(cs), hint=sc.id_hint(cid))
                                       for cid, cs in per.items()])
        obj['_row'] = {'kind': w['kind'], 'scc': w['scc'] or '-', 'pods': w['pods'], 'found': len(w['findings']), 'checks': ', '.join(ids) or '-'}
        obj['_sort'] = {'pods': w['pods'], 'found': len(w['findings'])}
        obj['_facets'] = {'check': ids, 'severity': sorted(sevs)}
        obj['_titles'] = {'checks': '\n'.join(sc.id_hint(c) for c in ids)}      # the ids' hover text
        spec = w['spec']
        imgs = sorted({text(c.get('image')) for c, _ in containers_of(spec) if c.get('image')})
        own = SUB_TAB_OF.get(w['kind'])
        d['summary'] = [['Kind', w['kind']], ['SCC', (scc_page.link(w['scc']) if w['scc'] in sccs else w['scc']) or ('not known: no pod in the must-gather' if w['from'] != 'pod' else 'none recorded')],
                        ['Service account', text(spec.get('serviceAccountName') or spec.get('serviceAccount')) or 'default'],
                        ['Pods', f"{w['pods']} in the must-gather, {w['ready']} ready" if w['pods'] else 'none in the must-gather'],
                        ['Judged from', ('the running pod ' + w['pod_names'][0]) if w['from'] == 'pod' else 'the pod template'], ['File', w['file']],
                        ['Images', _kinds.lines(imgs[:12] + ([f'… {len(imgs) - 12} more'] if len(imgs) > 12 else []))],
                        ['Checks', f"{len(ids)} fired, {len(w['findings'])} findings" if ids else 'none fired']]
        d['tables'] = [_kinds.table('Security findings', [('ID', 'narrow'), ('Check', 'text'), ('Source', 'narrow'), ('Severity', 'status'), ('Container', 'narrow'), ('Field', 'wrap'), ('What', 'wrap')], rows,
                                    empty='No check fired on this workload.')]
        d['actions'] = [{'label': f"Open the {w['kind']}", 'tab': 'workloads', 'sub_tab': own, 'query': w['name'], 'title': f"Workloads > {w['kind']}, searched for the name"}] if own else []
        result.setdefault(w['ns'], {})[name] = obj
    order = [c for c in sc.CHECKS if c in fired]
    def short(text, limit=40):      # an option as wide as its longest text would push the filter bar past a narrow frame
        return text if len(text) <= limit else text[:limit - 1].rstrip() + '…'
    page = _kinds.facet_options(PAGE, 'check', [(c, short(f"{c} {sc.CHECKS[c]['title']}"), sc.id_hint(c)) for c in order])
    return _kinds.finish(result, page, directory, NONE, None, findings=_findings(inv, fired))


def _findings(inv, fired):
    """A line per check that fired (how many workloads, in how many namespaces), not per workload: a cluster's
    hundreds of workloads stay a strip one can read."""
    out = []
    bf = _kinds.unreadable_finding(inv['unreadable'], 'pod or workload')
    if bf:
        out.append(bf)
    if not inv['workloads']:
        return sort_findings(out + [no_data(*NONE), finding('info', *sc.LIMITS)])
    for cid, who in fired.items():
        c = sc.CHECKS[cid]
        names = sorted(f'{ns}/{name}' for ns, _k, name in who)
        out.append(finding('info' if c['optional'] else sc.BADGE[c['severity']],
                           f"{cid} {c['title']}: {_kinds.plural_s(len(who), 'workload')} in {_kinds.plural_s(len({w[0] for w in who}), 'namespace')}" + (' (off by default in StackRox)' if c['optional'] else ''),
                           f"{c['severity']}, {sc.label_of(cid)}: " + ', '.join(names[:4]) + (' …' if len(names) > 4 else ''), tab=sc.TAB, sub_tab=SUB, query=cid, count=len(who), hint=sc.id_hint(cid)))
    scope = f"{_kinds.plural_s(len(inv['workloads']), 'workload')} ({_kinds.plural_s(inv['pods'], 'pod')}) judged in {_kinds.plural_s(len(inv['namespaces']), 'namespace')}"
    if not any(f['severity'] in ('bad', 'warn') for f in out):
        out.append(finding('good', scope + ': no High or Medium check fired'))
    else:
        out.append(finding('info', scope, ', '.join(inv['namespaces'][:12]) + (' …' if len(inv['namespaces']) > 12 else '') + ' - a namespace that is not listed was not collected'))
    out.append(finding('info', *sc.LIMITS))
    return sort_findings(out)


def findings(directory):
    return sc.recalled(PAGE, directory, parse)
