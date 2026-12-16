"""Security > Network Exposure of a must-gather: what is reachable and what is fenced (checks F1, F2, W26-W28,
F7-F10: the IngressControllers' certificate and route admission, Services with external IPs and the cluster's
externalIP policy - networks.config.openshift.io).

Read through the shared kinds reader (_kinds.read): Routes, Services and Ingresses (the Network pages' own files),
namespaces/<ns>/networking.k8s.io/networkpolicies.yaml, and the workloads of Workload Security (their pod labels:
what a NetworkPolicy or a Service selects).

A namespace whose NetworkPolicies were not collected is not judged by F2 / W26 / W27 - a lightweight gather skips
them in the namespaces of node DaemonSets - and the result says how many were."""
import os

from parsers.mustgather import _kinds, _objects, _seccheck as sc, ingress, route, sec_workloads
from parsers import reportfs

SUB = 'sec_network'
PAGE = sc.checks_page(SUB, 'Network exposure checks')
NETPOL = ('networkpolicies', 'NetworkPolicy', 'networking.k8s.io')
ACTIONS = {'F1': [{'label': 'Open routes', 'tab': 'network', 'sub_tab': 'route', 'query': '', 'title': 'Network > Route'}]}
text = _kinds.text


def selects(selector, labels):
    """Whether a label selector (matchLabels and matchExpressions; empty selects everything) matches the labels."""
    selector = selector if isinstance(selector, dict) else {}
    for k, v in (selector.get('matchLabels') or {}).items() if isinstance(selector.get('matchLabels'), dict) else []:
        if labels.get(text(k)) != text(v):
            return False
    for e in selector.get('matchExpressions') or []:
        if not isinstance(e, dict):
            continue
        key, op, values = text(e.get('key')), text(e.get('operator')), [text(v) for v in e.get('values') or []]
        if (op == 'In' and labels.get(key) not in values) or (op == 'NotIn' and labels.get(key) in values) or (op == 'Exists' and key not in labels) or (op == 'DoesNotExist' and key in labels):
            return False
    return True


def selects_all(selector):
    selector = selector if isinstance(selector, dict) else {}
    return not selector.get('matchLabels') and not selector.get('matchExpressions')


def policy_types(spec):
    """The directions a NetworkPolicy applies to: policyTypes, else Ingress (and Egress when it has egress rules)."""
    types = [text(t) for t in spec.get('policyTypes') or []]
    return types or (['Ingress'] + (['Egress'] if spec.get('egress') else []))


def evaluate(directory):
    out = []
    # F1: a Route without TLS, or one that also answers plain HTTP
    routes = _kinds.read(directory, route.PLURAL, route.KIND, '', route.GROUP, details=False)
    all_routes = list(_kinds.objects(routes))
    if not all_routes:
        out.append(sc.missing('F1', *route.NONE))
    else:
        open_routes = []
        for ns, name, obj in all_routes:
            tls = obj['spec'].get('tls') if isinstance(obj['spec'].get('tls'), dict) else None
            why = 'no spec.tls: served over plain HTTP' if not tls else ('insecureEdgeTerminationPolicy: Allow (plain HTTP is also answered)' if text(tls.get('insecureEdgeTerminationPolicy')) == 'Allow' else '')
            if why:
                open_routes.append(sc.item(name, why, ns, 'Route', 'spec.tls', _kinds.link(name, 'route', f'{ns}/{name}', tab='network', title='Open the Route')))
        out.append(sc.judged('F1', open_routes, f"{_kinds.plural_s(len(all_routes), 'Route')} read"))

    inv = sec_workloads.inventory(directory)
    sec_workloads._mark_duplicates(inv)
    root = _objects.root_of(directory)
    policies = _kinds.read(directory, *NETPOL[:2], '', NETPOL[2], details=False)
    collected = [ns for ns in inv['namespaces'] if reportfs.isfile(os.path.join(root, 'namespaces', ns, NETPOL[2], NETPOL[0] + '.yaml')) or ns in policies]
    skipped = len(inv['namespaces']) - len(collected)
    looked = _kinds.looked(NETPOL[0], NETPOL[2])
    if not inv['workloads']:
        out += [sc.missing(c, *sec_workloads.NONE) for c in ('F2', 'W26', 'W27')]
    elif not collected:
        out += [sc.missing(c, 'No NetworkPolicies in this must-gather', looked, 'not collected for the namespaces that hold pods') for c in ('F2', 'W26', 'W27')]
    else:
        note = f"judged in {_kinds.plural_s(len(collected), 'namespace')}" + (f"; {skipped} with pods not judged: their NetworkPolicies were not collected" if skipped else '')
        bare, no_in, no_out = [], [], []
        for ns in collected:
            pols = [(n, o['spec']) for n, o in (policies.get(ns) or {}).items()]
            if not any(selects_all(spec.get('podSelector')) for _n, spec in pols):
                bare.append(sc.item(ns, 'no NetworkPolicy at all' if not pols else f"{_kinds.plural_s(len(pols), 'policy').replace('policys', 'policies')}, none selects every pod", kind='Namespace', field='NetworkPolicy spec.podSelector'))
            for w in inv['workloads']:
                if w['ns'] != ns or w['spec'].get('hostNetwork') is True:     # a host-network pod is outside the pod network's policies
                    continue
                mine = [policy_types(spec) for _n, spec in pols if selects(spec.get('podSelector'), w['labels'])]
                link = sec_workloads.workload_link(w)
                if not any('Ingress' in t for t in mine):
                    no_in.append(sc.item(w['name'], 'no NetworkPolicy with Ingress selects its pods', ns, w['kind'], 'NetworkPolicy policyTypes', link))
                if not any('Egress' in t for t in mine):
                    no_out.append(sc.item(w['name'], 'no NetworkPolicy with Egress selects its pods', ns, w['kind'], 'NetworkPolicy policyTypes', link))
        out += [sc.judged('F2', bare, note), sc.judged('W26', no_in, note), sc.judged('W27', no_out, note)]

    # W28: what reaches a workload from outside the cluster
    services = _kinds.read(directory, 'services', 'Service', '', 'core', details=False)
    ingresses = _kinds.read(directory, ingress.PLURAL, ingress.KIND, '', ingress.GROUP, details=False)
    if not inv['workloads']:
        out.append(sc.missing('W28', *sec_workloads.NONE))
    elif not list(_kinds.objects(services)) and not all_routes:
        out.append(sc.missing('W28', 'No Services or Routes in this must-gather', _kinds.looked('services', 'core') + _kinds.looked(route.PLURAL, route.GROUP)))
    else:
        via = {}        # (ns, service) -> [how]
        for ns, name, obj in all_routes:
            for backend, _weight in route.backends(obj['spec']):
                via.setdefault((ns, backend), []).append(f'Route {name}')
        for ns, name, obj in _kinds.objects(ingresses):
            for rule in ingress.rules_of(obj['spec']):
                if rule['service']:
                    via.setdefault((ns, rule['service']), []).append(f'Ingress {name}')
        for ns, name, obj in _kinds.objects(services):
            kind = text(obj['spec'].get('type'))
            if kind in ('NodePort', 'LoadBalancer'):
                via.setdefault((ns, name), []).append(f'{kind} Service {name}')
        exposed = []
        for w in inv['workloads']:
            how = []
            if w['spec'].get('hostNetwork') is True:
                how.append('host network')
            if any(isinstance(p.get('hostPort'), int) and p['hostPort'] > 0 for c, _ in sec_workloads.containers_of(w['spec']) for p in sec_workloads._l(c.get('ports'))):
                how.append('host port')
            for name, obj in (services.get(w['ns']) or {}).items():
                sel = obj['spec'].get('selector')
                if isinstance(sel, dict) and _kinds.selects(sel, w['labels']):
                    how += via.get((w['ns'], name)) or []
            if how:
                exposed.append(sc.item(w['name'], ', '.join(sorted(set(how))[:6]), w['ns'], w['kind'], 'Route / Ingress / Service type / hostPort', sec_workloads.workload_link(w)))
        out.append(sc.judged('W28', exposed, f"{_kinds.plural_s(len(inv['workloads']), 'workload')} matched against the Services, Routes and Ingresses of their namespace"))
    return out + ingress_controllers(directory) + external_ips(directory, services)


def ingress_controllers(directory):
    """[F7, F8]: the IngressControllers' default certificate and what routes they admit."""
    got = list(_kinds.objects(_kinds.read(directory, 'ingresscontrollers', 'IngressController', '', 'operator.openshift.io', details=False)))
    if not got:
        return [sc.missing(c, 'No IngressControllers in this must-gather', ['namespaces/openshift-ingress-operator/operator.openshift.io/ingresscontrollers.yaml', 'namespaces/openshift-ingress-operator/operator.openshift.io/ingresscontrollers/*.yaml']) for c in ('F7', 'F8')]
    own_cert, relaxed = [], []
    for ns, name, obj in got:
        if not text(sc.dig(obj, 'spec', 'defaultCertificate', 'name')):
            own_cert.append(sc.item(name, "no defaultCertificate: routes are served with the ingress operator's self-signed wildcard certificate", ns, 'IngressController', 'spec.defaultCertificate'))
        adm = sc.dig(obj, 'spec', 'routeAdmission')
        adm = adm if isinstance(adm, dict) else {}
        if text(adm.get('namespaceOwnership')) == 'InterNamespaceAllowed':
            relaxed.append(sc.item(name, 'namespaceOwnership InterNamespaceAllowed: another namespace may claim a path of a host name that is taken', ns, 'IngressController', 'spec.routeAdmission.namespaceOwnership'))
        if text(adm.get('wildcardPolicy')) == 'WildcardsAllowed':
            relaxed.append(sc.item(name, 'wildcardPolicy WildcardsAllowed: a route may take every sub-domain of a domain', ns, 'IngressController', 'spec.routeAdmission.wildcardPolicy'))
    note = f"{_kinds.plural_s(len(got), 'IngressController')} read"
    return [sc.judged('F7', own_cert, note), sc.judged('F8', relaxed, note)]


def _wide(cidr):
    """Whether a CIDR allows a tenth of the address space or more (a prefix shorter than /8, or everything)."""
    addr, _, bits = text(cidr).partition('/')
    return bits.isdigit() and int(bits) < 8 or addr in ('0.0.0.0', '::') and bits in ('0', '')


def external_ips(directory, services):
    """[F9, F10]: the Services that claim an external IP (CVE-2020-8554) and whether the cluster lets any be claimed."""
    out = []
    all_services = list(_kinds.objects(services))
    if not all_services:
        out.append(sc.missing('F9', 'No Services in this must-gather', _kinds.looked('services', 'core')))
    else:
        out.append(sc.judged('F9', [sc.item(name, f"{_kinds.plural_s(len(obj['spec']['externalIPs']), 'external IP')}: traffic of the cluster to that address goes to this Service", ns, 'Service', 'spec.externalIPs',
                                            _kinds.link(name, 'service', f'{ns}/{name}', tab='network', title='Open the Service'))
                                    for ns, name, obj in all_services if isinstance(obj['spec'].get('externalIPs'), list) and obj['spec']['externalIPs']], f"{_kinds.plural_s(len(all_services), 'Service')} read"))
    nets, looked = sc.cluster(directory, 'networks', 'Network', 'config.openshift.io')
    net = nets.get('cluster') or next(iter(nets.values()), None)
    if net is None:
        out.append(sc.missing('F10', 'No cluster network configuration in this must-gather', looked))
    else:
        policy = sc.dig(net, 'spec', 'externalIP', 'policy')
        ext = sc.dig(net, 'spec', 'externalIP')
        if not isinstance(ext, dict):
            out.append(sc.passed('F10', 'no externalIP configuration: a Service with an external IP is rejected'))
        else:
            allowed = [text(c) for c in (policy or {}).get('allowedCIDRs') or []] if isinstance(policy, dict) else []
            items = [sc.item('cluster', f'allowedCIDRs {c}: nearly any address may be claimed by a Service', kind='Network', field='spec.externalIP.policy.allowedCIDRs') for c in allowed if _wide(c)]
            out.append(sc.judged('F10', items, (f"{len(allowed)} allowed CIDR(s)" if allowed else 'an empty policy: a Service with an external IP is rejected') + (', autoAssignCIDRs set' if ext.get('autoAssignCIDRs') else '')))
    return out


def parse(directory):
    return sc.page_result(evaluate(directory), PAGE, directory, ACTIONS)


def findings(directory):
    return sc.recalled(PAGE, directory, parse)
