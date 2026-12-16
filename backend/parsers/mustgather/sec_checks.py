"""Security > Security Checks of a must-gather: every check of the catalogue once (parsers/mustgather/_seccheck.py),
with its result and the page that shows more - the report's one screen.

The checks of the other security pages are theirs (their evaluate()); the ones that need no page of their own are
answered here from the pages that already show the data, and link to them:

    D1-D3, G1   Cluster (system.parse: the ClusterVersion, the cluster operators)
    D6, G2      Compute > Nodes (nodes.parse)
    G3          Workloads > Pod (the pods' container statuses)
    E4          Security > Certificate Signing Requests (csr.parse)
    D4, D5, G4  read here: featuregates, schedulers, apiservices
    K1          the Compliance Operator's results, when its namespace is in the gather
    L1-L6, I1-I4   links to the Audit page (audit.security_links): the audit logs are never read from here
    H1-H3       ACS itself - listed only when the gather holds its namespace (stackrox, rhacs-operator); otherwise
                one line says ACS was not found in this must-gather (which is not "not installed")."""
import glob
import os

from parsers.findings import finding, sort_findings
from parsers.mustgather import (_kinds, _objects, _seccheck as sc, audit, csr, nodes, sec_admission, sec_apiserver, sec_auth, sec_images, sec_network, sec_nodes, sec_rbac,
                                sec_secrets, sec_workloads, system)
from parsers import reportfs

SUB = 'sec_checks'
PAGE = sc.checks_page(SUB, 'Security checks', area_column=True)
ACS_NAMESPACES = ('stackrox', 'rhacs-operator')
ACS_LOG_BYTES = 8 * 1024 * 1024       # of each ACS container log that is searched
NOUPGRADE = ('TechPreviewNoUpgrade', 'DevPreviewNoUpgrade', 'CustomNoUpgrade')
text = _kinds.text


def _open(label, tab, sub_tab='', query=''):
    return [{'label': label, 'tab': tab, 'sub_tab': sub_tab, 'query': query, 'title': label}]


ACTIONS = {
    **{c: _open('Open the Cluster page', 'system') for c in ('D1', 'D2', 'D3', 'G1')}, **{c: _open('Open nodes', 'compute', 'nodes') for c in ('D6', 'G2')},
    'G3': _open('Open pods', 'workloads', 'pod'), 'E4': _open('Open CSRs', sc.TAB, 'csr', 'Pending'),
    **{c: _open('Open pods', 'workloads', 'pod', 'stackrox') for c in ('H1', 'H2', 'H3')},
}


def _cond(obj, kind):
    for c in (obj.get('status') or {}).get('conditions') or [] if isinstance(obj.get('status'), dict) else []:
        if isinstance(c, dict) and c.get('type') == kind:
            return c
    return {}


def cluster(directory):
    """[result] of the cluster checks that have no page of their own."""
    out = []
    versions, looked = sc.cluster(directory, 'clusterversions', 'ClusterVersion', 'config.openshift.io')
    cv = versions.get('version') or next(iter(versions.values()), None)
    if cv is None:
        out += [sc.missing(c, 'No ClusterVersion in this must-gather', looked) for c in ('D1', 'D2', 'D3')]
    else:
        version = text(sc.dig(cv, 'status', 'desired', 'version'))
        out.append(sc.not_applicable('D1', f"version {version or 'unknown'}: not judged, the end-of-life dates are not shipped with jacarium - compare with the OpenShift life cycle page"))
        failing = _cond(cv, 'Failing')
        updates = [text(u.get('version')) for u in sc.dig(cv, 'status', 'availableUpdates') or [] if isinstance(u, dict)]
        items = [sc.item('version', f"update failing: {text(failing.get('reason'))} {text(failing.get('message'))[:200]}".strip(), kind='ClusterVersion', field='status.conditions[Failing]')] if failing.get('status') == 'True' else []
        items += [sc.item('version', f"{len(updates)} available: {', '.join(updates[:5])}", kind='ClusterVersion', field='status.availableUpdates')] if updates else []
        out.append(sc.judged('D2', items, f"version {version}", severity='High' if failing.get('status') == 'True' else None))
        over = [o for o in cv['spec'].get('overrides') or [] if isinstance(o, dict)]
        out.append(sc.judged('D3', [sc.item(text(o.get('name')), 'unmanaged' if o.get('unmanaged') else 'overridden', text(o.get('namespace')), text(o.get('kind')), 'spec.overrides') for o in over]))
    gates, looked = sc.cluster(directory, 'featuregates', 'FeatureGate', 'config.openshift.io')
    gate = gates.get('cluster') or next(iter(gates.values()), None)
    if gate is None:
        out.append(sc.missing('D4', 'No FeatureGate in this must-gather', looked))
    else:
        fs = text(gate['spec'].get('featureSet'))
        out.append(sc.judged('D4', [sc.item('cluster', f'featureSet {fs}: cannot be undone, blocks minor upgrades', kind='FeatureGate', field='spec.featureSet')] if fs in NOUPGRADE else [], f"featureSet {fs or 'default'}"))
    node_objs = {n: v for n, v in (nodes.parse(directory) or {}).items() if isinstance(v, dict) and v.get('kind') != 'Error'}
    scheds, looked = sc.cluster(directory, 'schedulers', 'Scheduler', 'config.openshift.io')
    sched = scheds.get('cluster') or next(iter(scheds.values()), None)
    if sched is None:
        out.append(sc.missing('D5', 'No Scheduler configuration in this must-gather', looked))
    else:
        def roles(node):
            return {k.split('/', 1)[1] for k in (sc.dig(node, 'metadata', 'labels') or {}) if k.startswith('node-role.kubernetes.io/')}
        workers = [n for n, v in node_objs.items() if not roles(v) & {'master', 'control-plane'}]
        on = sched['spec'].get('mastersSchedulable') is True
        compact = on and node_objs and not workers
        out.append(sc.judged('D5', [sc.item('cluster', f"mastersSchedulable: true with {_kinds.plural_s(len(workers), 'worker node')}", kind='Scheduler', field='spec.mastersSchedulable')] if on and not compact else [],
                             'mastersSchedulable: true on a compact cluster (no worker-only node): expected' if compact else ''))
    if not node_objs:
        out += [sc.missing(c, 'No nodes in this must-gather', ['cluster-scoped-resources/core/nodes']) for c in ('D6', 'G2')]
    else:
        skew = []
        for field, label in (('kubeletVersion', 'kubelet'), ('containerRuntimeVersion', 'container runtime'), ('osImage', 'OS image'), ('kernelVersion', 'kernel')):
            by = {}
            for n, v in node_objs.items():
                by.setdefault(text(sc.dig(v, 'status', 'nodeInfo', field)), []).append(n)
            if len(by) > 1:
                skew.append(sc.item(label, '; '.join(f"{ver or 'unknown'}: {', '.join(sorted(ns)[:4])}{' …' if len(ns) > 4 else ''}" for ver, ns in sorted(by.items())), kind='Node', field=f'status.nodeInfo.{field}'))
        out.append(sc.judged('D6', skew, f"{_kinds.plural_s(len(node_objs), 'node')} read"))
        sick = []
        for n, v in sorted(node_objs.items()):
            ready = _cond(v, 'Ready')
            if ready.get('status') != 'True':
                sick.append(sc.item(n, 'NotReady' + (f": {text(ready.get('reason'))}" if ready.get('reason') else ''), kind='Node', field='status.conditions[Ready]', link=_kinds.link(n, 'nodes', n, tab='compute', title='Open the node')))
            sick += [sc.item(n, k, kind='Node', field=f'status.conditions[{k}]', link=_kinds.link(n, 'nodes', n, tab='compute', title='Open the node')) for k in ('MemoryPressure', 'DiskPressure', 'PIDPressure') if _cond(v, k).get('status') == 'True']
        out.append(sc.judged('G2', sick, f"{_kinds.plural_s(len(node_objs), 'node')} read"))
    ops = (system.parse(directory) or {}).get('cluster_operators') or []
    if not ops:
        out.append(sc.missing('G1', 'No cluster operators in this must-gather', ['cluster-scoped-resources/config.openshift.io/clusteroperators']))
    else:
        bad = [sc.item(text(sc.dig(o, 'metadata', 'name')), 'Degraded' if _cond(o, 'Degraded').get('status') == 'True' else 'Unavailable', kind='ClusterOperator', field='status.conditions')
               for o in ops if _cond(o, 'Degraded').get('status') == 'True' or _cond(o, 'Available').get('status') == 'False']
        out.append(sc.judged('G1', bad, f"{_kinds.plural_s(len(ops), 'cluster operator')} read"))
    inv = sec_workloads.inventory(directory)
    if not inv['pods']:
        out.append(sc.missing('G3', 'No pods in this must-gather', ['namespaces/*/pods/*/*.yaml', 'namespaces/*/core/pods.yaml']))
    else:
        out.append(sc.judged('G3', [sc.item(pod, ', '.join(what), ns, 'Pod', 'status.containerStatuses', _kinds.link(pod, 'pod', f'{ns}/{pod}', title='Open the pod')) for ns, pod, what in inv['trouble']], f"{_kinds.plural_s(inv['pods'], 'pod')} read"))
    requests = [c for c in (csr.parse(directory) or []) if c.get('status')]
    if not requests:
        out.append(sc.missing('E4', 'No CertificateSigningRequests in this must-gather', ['cluster-scoped-resources/certificates.k8s.io/certificatesigningrequests']))
    else:
        out.append(sc.judged('E4', [sc.item(c.get('name'), f"pending, requested by {text(c.get('username'))}", kind='CertificateSigningRequest', field='status.conditions') for c in requests if c.get('status') == 'Pending'], f"{_kinds.plural_s(len(requests), 'request')} read"))
    services, looked = sc.cluster(directory, 'apiservices', 'APIService', 'apiregistration.k8s.io')
    if not services:
        out.append(sc.missing('G4', 'No APIServices in this must-gather', looked))
    else:
        down = [sc.item(n, f"Available is False: {text(_cond(o, 'Available').get('reason'))} {text(_cond(o, 'Available').get('message'))[:160]}".strip(), kind='APIService', field='status.conditions[Available]')
                for n, o in sorted(services.items()) if _cond(o, 'Available').get('status') == 'False']
        out.append(sc.judged('G4', down, f"{_kinds.plural_s(len(services), 'APIService')} read"))
    return out


def acs_namespace(directory):
    root = _objects.root_of(directory)
    return next((ns for ns in ACS_NAMESPACES if reportfs.isdir(os.path.join(root, 'namespaces', ns))), None)


def _log_says(root, ns, pod_prefix, needle):
    """(the pods whose log holds the needle, how many logs were read): the first ACS_LOG_BYTES of each current
    log of the pods whose name starts with the prefix."""
    hits, n = set(), 0
    pattern = os.path.join(glob.escape(os.path.join(root, 'namespaces', ns, 'pods')), pod_prefix + '*', '*', '*', 'logs', '*.log')
    for path in sorted(reportfs.glob(pattern)):
        if not _objects.inside(root, path):
            continue
        try:
            with reportfs.open(path, 'r', encoding='utf-8', errors='replace') as f:
                chunk = f.read(ACS_LOG_BYTES)
        except OSError:
            continue
        n += 1
        if needle in chunk:
            hits.add(os.path.relpath(path, os.path.join(root, 'namespaces', ns, 'pods')).split(os.sep)[0])
    return sorted(hits), n


def acs(directory):
    """[result] of H1-H3, or [] when the gather holds no ACS namespace (acs_note() says so)."""
    ns = acs_namespace(directory)
    if not ns:
        return []
    root = _objects.root_of(directory)
    inv = sec_workloads.inventory(directory)
    mine = [w for w in inv['workloads'] if w['ns'] == ns]
    out = []
    parts = {'sensor': [w for w in mine if w['name'].startswith('sensor')], 'collector': [w for w in mine if w['name'].startswith('collector')], 'admission-control': [w for w in mine if w['name'].startswith('admission-control')]}
    if not mine:
        out.append(sc.missing('H1', f'No pods of {ns} in this must-gather', [f'namespaces/{ns}/pods/*/*.yaml', f'namespaces/{ns}/core/pods.yaml']))
    else:
        down = [sc.item(part, 'not found in the namespace', ns, 'Workload') for part, ws in parts.items() if not ws]
        down += [sc.item(w['name'], f"{w['ready']} of {w['pods']} pods ready", ns, w['kind'], 'status.conditions[Ready]') for ws in parts.values() for w in ws if w['from'] == 'pod' and w['ready'] < w['pods']]
        down += [sc.item(pod, ', '.join(what), ns, 'Pod', 'status.containerStatuses') for pns, pod, what in inv['trouble'] if pns == ns and pod.startswith(tuple(parts))]
        out.append(sc.judged('H1', down, f"{_kinds.plural_s(len(mine), 'workload')} of {ns} read"))
    for cid, prefix, needle, what in (('H2', 'collector', 'Missing BPF tracepoint support', 'Collector'), ('H3', 'scanner', 'getting vulnerabilities failed', 'Scanner')):
        hits, n = _log_says(root, ns, prefix, needle)
        if not n:
            out.append(sc.missing(cid, f'No {what} log in this must-gather', [f'namespaces/{ns}/pods/{prefix}*/*/*/logs/*.log']))
        else:
            out.append(sc.judged(cid, [sc.item(pod, f'the log says "{needle}"', ns, 'Pod', 'log', _kinds.link(pod, 'pod', f'{ns}/{pod}', title='Open the pod')) for pod in hits], f"{_kinds.plural_s(n, 'log')} read"))
    return out


def acs_note(directory):
    return None if acs_namespace(directory) else finding('info', 'ACS not found in this must-gather: H1, H2, H3 not judged',
                                                         'looked for ' + ', '.join(f'namespaces/{ns}' for ns in ACS_NAMESPACES) + '; its namespace is not collected by default - which does not say ACS is not installed')


AREA_MODULES = (sec_workloads, sec_network, sec_auth, sec_apiserver, sec_images, sec_admission, sec_secrets, sec_rbac, sec_nodes)
COMPLIANCE_NS = 'openshift-compliance'
COMPLIANCE_SEVERITY = {'high': 'High', 'medium': 'Medium', 'low': 'Low', 'info': 'Info', 'unknown': 'Low'}


def compliance(directory):
    """K1: the Compliance Operator's own results, when its namespace is in the gather - the rules that FAIL, with
    the severity the profile gives them."""
    results, looked = sc.in_namespace(directory, COMPLIANCE_NS, 'compliancecheckresults', 'ComplianceCheckResult', 'compliance.openshift.io')
    if results is None:
        return [sc.missing('K1', 'No Compliance Operator results in this must-gather', looked,
                           "collected by the Compliance Operator's own must-gather image, not by the default one - which does not say the operator is not installed")]
    failed = sorted(((COMPLIANCE_SEVERITY.get(text(o.get('severity')).lower(), 'Low'), n) for n, o in results.items() if text(o.get('status')).upper() == 'FAIL'), key=lambda x: (sc.SEVERITIES.index(x[0]), x[1]))
    worst = failed[0][0] if failed else None
    return [sc.judged('K1', [sc.item(n, f'{sev}: FAIL', COMPLIANCE_NS, 'ComplianceCheckResult', 'status') for sev, n in failed], f"{_kinds.plural_s(len(results), 'result')} read", severity=worst)]


def evaluate(directory):
    """Every check once, in the catalogue's order: [result]. A page that fails leaves its checks out (its own page
    shows the error) rather than taking this one down."""
    got = {}
    for run in [m.evaluate for m in AREA_MODULES] + [cluster, compliance, audit.security_links, acs]:
        try:
            for res in run(directory):
                got.setdefault(res['id'], res)
        except Exception:  # noqa: BLE001 - never the raw exception on a page
            continue
    return [got[c] for c in sc.CHECKS if c in got]


def actions_for(cid):
    if cid in ACTIONS:
        return ACTIONS[cid]
    area = sc.CHECKS[cid]['area']
    for m in AREA_MODULES:
        if cid in getattr(m, 'ACTIONS', {}):
            return m.ACTIONS[cid]
    return _open(f"Open {sc.AREAS[area]}", sc.TAB, area, cid) if area.startswith('sec_') else []


def summary(results):
    """The counts of a report's one screen: by result, the violations by severity."""
    out = {'total': len(results), 'violation': 0, 'pass': 0, 'missing': 0, 'other': 0, 'optional': 0, **{s: 0 for s in sc.SEVERITIES}}
    for res in results:
        v = res['verdict']
        if v == 'violation' and sc.CHECKS[res['id']]['optional']:
            out['optional'] += 1
        elif v == 'violation':
            out['violation'] += 1
            out[res['severity']] += 1
        else:
            out[v if v in ('pass', 'missing') else 'other'] += 1
    return out


def parse(directory):
    results = evaluate(directory)
    # a gather on which no check could run: the Findings alone say so, like a page without objects - not 80 rows of "not in this must-gather"
    out = {'': {res['id']: sc.as_object(res, directory, actions_for(res['id'])) for res in results} if sc.any_judged(results) else {}}
    for res in results:       # a row of this page also links to the page that shows the check
        area = sc.CHECKS[res['id']]['area']
        if area.startswith('sec_') and res['id'] in out['']:
            out[''][res['id']]['_detail']['summary'].insert(1, ['Shown on', _kinds.link(sc.AREAS[area], area, tab=sc.TAB, query=res['id'], title='Open the page, searched for the check')])
    lines = sc.findings_of(results, SUB, missing='auto')
    note = acs_note(directory)
    s = summary(results)
    head = finding('info', f"{s['total']} of {len(sc.CHECKS)} checks answered: {s['violation']} violated, {s['pass']} passed, {s['missing']} not judged (not in this must-gather)",
                   '; '.join(x for x in (', '.join(f"{s[k]} {k}" for k in sc.SEVERITIES if s[k]), f"{s['optional']} more that StackRox ships disabled" if s['optional'] else '',
                                         f"{len(sc.NOT_POSSIBLE)} of the {len(sc.stackrox_policies())} StackRox policies need image scans or runtime monitoring and cannot be answered here") if x))
    return _kinds.finish(out, PAGE, directory, None, None, findings=sort_findings(lines + [head] + ([note] if note else [])))


def findings(directory):
    return sc.recalled(PAGE, directory, parse)


def images(directory):
    """The image digests the pods ran (status.containerStatuses[].imageID), once each: what to hand an image
    scanner for the policies a must-gather cannot answer."""
    return sec_workloads.inventory(directory)['images']
