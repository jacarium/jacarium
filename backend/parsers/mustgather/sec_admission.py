"""Security > SCC & Admission of a must-gather: what the cluster lets a pod ask for (checks A6, A7, F3, F4, F5, G5,
F11: a webhook at a URL outside the cluster; F12: an aggregated API service without TLS verification; D8: whether
new projects get a template - projects.config.openshift.io).

F3 lists the namespaces somebody relaxed: openshift-*, kube-* and default are labelled privileged by the platform
itself and are counted, not listed.

Read: cluster-scoped-resources/security.openshift.io/securitycontextconstraints (through securitycontextconstraints.py,
the reader of Workloads > SCC: an SCC a check names links to its row there), the Namespace objects
(namespaces/<ns>/<ns>.yaml: the Pod Security label), cluster-scoped-resources/admissionregistration.k8s.io/
{validating,mutating}webhookconfigurations and the events of every namespace (namespaces/<ns>/core/events.yaml).
An SCC granted through RBAC is mostly not in a must-gather (Security > RBAC says what is): the pod annotation openshift.io/scc (Workload Security, X4)
shows what was really used."""
import glob
import os
from urllib.parse import urlsplit

from parsers.mustgather import _kinds, _objects, _seccheck as sc, detail, securitycontextconstraints as scc_page
from parsers import reportfs

SUB = 'sec_admission'
PAGE = sc.checks_page(SUB, 'SCC and admission checks')
SHIPPED_SCC = scc_page.SHIPPED      # the SCCs OpenShift ships: the one list both pages go by
EVERYONE = {'system:authenticated', 'system:unauthenticated'}
SECURITY_WEBHOOK = ('stackrox', 'rhacs', 'gatekeeper', 'kyverno', 'opa')
DENIED = ('security context constraint', 'violates podsecurity', 'denied the request', 'is forbidden')
EVENTS_MAX = 200
SCC_LIST = {'label': 'Open SecurityContextConstraints', 'tab': 'workloads', 'sub_tab': scc_page.SUB, 'query': '', 'title': 'Workloads > SCC: every SCC of the must-gather with its settings'}
ACTIONS = {'A6': [SCC_LIST], 'A7': [SCC_LIST], 'G5': [{'label': 'Open events', 'tab': 'system', 'sub_tab': 'events', 'query': 'FailedCreate', 'title': 'Cluster > Events, searched for FailedCreate'}]}
text = _kinds.text


def permissive(scc):
    """What makes an SCC permissive: ['privileged containers', 'host network', 'RunAsAny'] or []."""
    out = [words for key, words in (('allowPrivilegedContainer', 'privileged containers'), ('allowHostNetwork', 'host network'), ('allowHostPID', 'host PID'), ('allowHostIPC', 'host IPC'),
                                    ('allowHostPorts', 'host ports'), ('allowHostDirVolumePlugin', 'host paths')) if scc.get(key) is True]
    if text(sc.dig(scc, 'runAsUser', 'type')) == 'RunAsAny':
        out.append('RunAsAny')
    if '*' in (scc.get('allowedCapabilities') or []):
        out.append('every capability')
    return out


def webhooks(directory):
    """([(configuration kind, configuration, webhook, service namespace, failurePolicy, scoped by a selector)],
    where it was looked for, whether a configuration was read, [(configuration kind, configuration, webhook, host)]
    of the webhooks called at a URL instead of a Service of the cluster)."""
    out, looked, read, outside = [], [], False, []
    for plural, kind in (('validatingwebhookconfigurations', 'ValidatingWebhookConfiguration'), ('mutatingwebhookconfigurations', 'MutatingWebhookConfiguration')):
        objs, where = sc.cluster(directory, plural, kind, 'admissionregistration.k8s.io')
        looked += where
        for name, obj in sorted(objs.items()):
            read = True
            for w in obj.get('webhooks') or []:
                if not isinstance(w, dict):
                    continue
                scoped = bool(sc.dig(w, 'namespaceSelector', 'matchLabels') or sc.dig(w, 'namespaceSelector', 'matchExpressions') or sc.dig(w, 'objectSelector', 'matchLabels') or sc.dig(w, 'objectSelector', 'matchExpressions'))
                out.append((kind, name, text(w.get('name')), text(sc.dig(w, 'clientConfig', 'service', 'namespace')), text(w.get('failurePolicy')) or 'Fail', scoped))
                url = text(sc.dig(w, 'clientConfig', 'url'))
                if url and not sc.dig(w, 'clientConfig', 'service'):
                    try:
                        host = urlsplit(url).hostname or 'a URL'
                    except ValueError:
                        host = 'a URL'
                    outside.append((kind, name, text(w.get('name')), host))
    return out, looked, read, outside


def platform_service(ns):
    return ns == 'openshift' or ns.startswith(('openshift-', 'kube-'))


def namespaces(directory):
    """{namespace directory: the Namespace object} of the namespaces whose own file is in the gather."""
    root = _objects.root_of(directory)
    out = {}
    for path in sorted(reportfs.glob(os.path.join(glob.escape(root), 'namespaces', '*', '*.yaml'))):
        ns = os.path.basename(os.path.dirname(path))
        if os.path.basename(path) != ns + '.yaml':
            continue
        try:
            items = _objects.load(root, path, 'Namespace', _objects.MAX_FILE_BYTES)
        except Exception:  # noqa: BLE001 - unreadable: that namespace is not judged
            continue
        if items:
            out[ns] = items[0]
    return out


def evaluate(directory):
    out = []
    sccs, looked, _unread = scc_page.read_all(directory)
    if not sccs:
        out += [sc.missing(c, 'No SecurityContextConstraints in this must-gather', looked) for c in ('A6', 'A7')]
    else:
        custom, everyone = [], []
        for name, scc in sorted(sccs.items()):
            why = permissive(scc)
            if why and name not in SHIPPED_SCC:
                custom.append(sc.item(name, 'not shipped by OpenShift; allows ' + ', '.join(why), kind='SecurityContextConstraints', link=scc_page.link(name)))
            groups = sorted(EVERYONE & {text(g) for g in scc.get('groups') or []})
            if why and groups:
                everyone.append(sc.item(name, f"open to {', '.join(groups)}; allows " + ', '.join(why), kind='SecurityContextConstraints', field='groups', link=scc_page.link(name)))
        note = f"{_kinds.plural_s(len(sccs), 'SCC')} read; access granted through RBAC is not in a must-gather"
        out += [sc.judged('A6', custom, note), sc.judged('A7', everyone, note)]
    spaces = namespaces(directory)
    if not spaces:
        out.append(sc.missing('F3', 'No Namespace objects in this must-gather', ['namespaces/*/<namespace>.yaml']))
    else:
        privileged = [ns for ns, obj in sorted(spaces.items()) if text((sc.dig(obj, 'metadata', 'labels') or {}).get('pod-security.kubernetes.io/enforce')) == 'privileged']
        relaxed = [sc.item(ns, 'pod-security.kubernetes.io/enforce: privileged', kind='Namespace', field='metadata.labels') for ns in privileged if not (platform_service(ns) or ns == 'default')]
        by_design = len(privileged) - len(relaxed)
        out.append(sc.judged('F3', relaxed, f"{_kinds.plural_s(len(spaces), 'namespace')} read" + (f"; {by_design} of the platform's own (openshift-*, kube-*, default) are privileged by design" if by_design else '')))
    hooks, looked, read, outside = webhooks(directory)
    if not read:
        out += [sc.missing(c, 'No admission webhook configurations in this must-gather', looked, 'none defined, or a trimmed gather') for c in ('F4', 'F5')]
    else:
        fragile = [sc.item(cfg, f"webhook {hook}: failurePolicy Fail, no namespace or object selector (service in {svc_ns or 'a URL outside the cluster'})", kind=kind, field='webhooks[].failurePolicy')
                   for kind, cfg, hook, svc_ns, policy, scoped in hooks if policy == 'Fail' and not scoped and not platform_service(svc_ns)]
        opens = [sc.item(cfg, f"webhook {hook}: failurePolicy Ignore", kind=kind, field='webhooks[].failurePolicy')
                 for kind, cfg, hook, svc_ns, policy, _scoped in hooks if policy == 'Ignore' and any(k in (cfg + ' ' + hook + ' ' + svc_ns).lower() for k in SECURITY_WEBHOOK)]
        note = f"{_kinds.plural_s(len(hooks), 'webhook')} read"
        out += [sc.judged('F4', fragile, note), sc.judged('F5', opens, note)]
    out.append(sc.missing('F11', 'No admission webhook configurations in this must-gather', looked, 'none defined, or a trimmed gather') if not read else
               sc.judged('F11', [sc.item(cfg, f"webhook {hook}: every matching object is sent to {host}, outside the cluster", kind=kind, field='webhooks[].clientConfig.url') for kind, cfg, hook, host in outside],
                         f"{_kinds.plural_s(len(hooks), 'webhook')} read"))
    services, looked = sc.cluster(directory, 'apiservices', 'APIService', 'apiregistration.k8s.io')
    if not services:
        out.append(sc.missing('F12', 'No APIServices in this must-gather', looked))
    else:
        out.append(sc.judged('F12', [sc.item(n, f"insecureSkipTLSVerify: true - the API server does not verify {text(sc.dig(o, 'spec', 'service', 'namespace'))}/{text(sc.dig(o, 'spec', 'service', 'name'))}", kind='APIService', field='spec.insecureSkipTLSVerify')
                                     for n, o in sorted(services.items()) if sc.dig(o, 'spec', 'insecureSkipTLSVerify') is True and isinstance(sc.dig(o, 'spec', 'service'), dict)], f"{_kinds.plural_s(len(services), 'APIService')} read"))
    projects, looked = sc.cluster(directory, 'projects', 'Project', 'config.openshift.io')
    project = projects.get('cluster') or next(iter(projects.values()), None)
    if project is None:
        out.append(sc.missing('D8', 'No project configuration in this must-gather', looked))
    else:
        template = text(sc.dig(project, 'spec', 'projectRequestTemplate', 'name'))
        out.append(sc.judged('D8', [] if template else [sc.item('cluster', 'no projectRequestTemplate: a new project starts without a NetworkPolicy, a quota or limits', kind='Project', field='spec.projectRequestTemplate')],
                             f"template {template} (in openshift-config: its content is not in a must-gather)" if template else ''))
    # G5: the events that say an admission was refused
    root = _objects.root_of(directory)
    with_events = [os.path.basename(os.path.dirname(os.path.dirname(p))) for p in sorted(reportfs.glob(os.path.join(glob.escape(root), 'namespaces', '*', 'core', 'events.yaml')))]
    if not with_events:
        out.append(sc.missing('G5', 'No events in this must-gather', ['namespaces/*/core/events.yaml']))
    else:
        denied = []
        for ns in with_events:
            for ev in detail.namespace_events(directory, ns):
                message = text(ev.get('message'))
                low = message.lower()
                if (text(ev.get('reason')) == 'FailedCreate' and any(k in low for k in DENIED)) or 'unable to validate against any security context constraint' in low or 'violates podsecurity' in low:
                    obj = ev.get('involvedObject') if isinstance(ev.get('involvedObject'), dict) else {}
                    denied.append(sc.item(text(obj.get('name')), f"{text(ev.get('reason'))}: {message[:220]}", ns, text(obj.get('kind')), 'event'))
        out.append(sc.judged('G5', denied[:EVENTS_MAX] if len(denied) <= EVENTS_MAX else denied, f"the events of {_kinds.plural_s(len(with_events), 'namespace')} read"))
    return out


def parse(directory):
    return sc.page_result(evaluate(directory), PAGE, directory, ACTIONS)


def findings(directory):
    return sc.recalled(PAGE, directory, parse)
