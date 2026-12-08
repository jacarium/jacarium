"""Network > Service of a must-gather: the Services per namespace (namespaces/<ns>/core/services), with what is
behind each one - its EndpointSlices (discovery.k8s.io/endpointslices), else its Endpoints (core/endpoints) - in the
detail. Flags: a selector that matches no pod of the namespace in the gather, and a Service with a selector whose
endpoints hold no ready address. A Service without a selector (its endpoints are someone else's) and an
ExternalName are not judged; neither is a Service the gather holds no endpoints of, nor the selector of a Service
in a namespace whose pods the gather does not hold at all (what is not there cannot be called missing)."""
from parsers.mustgather import _kinds

PLURAL, KIND, GROUP = 'services', 'Service', 'core'
PAGE = _kinds.page('network', 'service', KIND, 'Services', [
    ('type', 'Type', 'narrow', 2), ('cluster_ip', 'Cluster IP', 'narrow', 2), ('ports', 'Ports', 'text', 1), ('selector', 'Selector', 'text', 3),
    ('endpoints', 'Endpoints', 'narrow', 1), ('age', 'Age', 'num', 3, 'num')])
NONE = ('No Services in this must-gather', _kinds.looked(PLURAL, GROUP), 'trimmed gather')
text = _kinds.text


def _port(p):
    target = p.get('targetPort')
    return f"{p.get('name') + ': ' if p.get('name') else ''}{p.get('port')}" + (f" → {target}" if target not in (None, p.get('port')) else '') + f"/{p.get('protocol') or 'TCP'}" + (f" (node port {p['nodePort']})" if p.get('nodePort') else '')


def _slice_ports(ports):
    return ', '.join(f"{p.get('port')}/{p.get('protocol') or 'TCP'}" for p in ports or [] if isinstance(p, dict))


def endpoints_of(name, slices, endpoints):
    """The addresses behind a Service: ([{'address', 'ready', 'target' (a pod's name), 'node', 'ports'}], known).
    From the namespace's EndpointSlices that name the Service, else from its Endpoints object; known is False when
    the gather holds neither."""
    rows, known = [], False
    for _n, s in sorted((slices or {}).items()):
        labels = s['metadata'].get('labels') if isinstance(s['metadata'].get('labels'), dict) else {}
        if labels.get('kubernetes.io/service-name') != name:
            continue
        known = True
        for e in s.get('endpoints') or []:
            if not isinstance(e, dict):
                continue
            cond = e.get('conditions') if isinstance(e.get('conditions'), dict) else {}
            ref = e.get('targetRef') if isinstance(e.get('targetRef'), dict) else {}
            for a in e.get('addresses') or []:
                rows.append({'address': text(a), 'ready': cond.get('ready') is not False, 'target': text(ref.get('name')) if ref.get('kind') == 'Pod' else '',
                             'node': text(e.get('nodeName')), 'ports': _slice_ports(s.get('ports'))})
    if known:
        return rows, True
    ep = (endpoints or {}).get(name)
    if not isinstance(ep, dict):
        return [], False
    for sub in ep.get('subsets') or []:
        if not isinstance(sub, dict):
            continue
        for key, ready in (('addresses', True), ('notReadyAddresses', False)):
            for a in sub.get(key) or []:
                if isinstance(a, dict):
                    ref = a.get('targetRef') if isinstance(a.get('targetRef'), dict) else {}
                    rows.append({'address': text(a.get('ip')), 'ready': ready, 'target': text(ref.get('name')) if ref.get('kind') == 'Pod' else '',
                                 'node': text(a.get('nodeName')), 'ports': _slice_ports(sub.get('ports'))})
    return rows, True


def parse(directory):
    result = _kinds.read(directory, PLURAL, KIND, 'the service', GROUP)
    slices = _kinds.read(directory, 'endpointslices', 'EndpointSlice', '', 'discovery.k8s.io', details=False)
    endpoints = _kinds.read(directory, 'endpoints', 'Endpoints', '', 'core', details=False)
    routes = _kinds.read(directory, 'routes', 'Route', '', 'route.openshift.io', details=False)
    pods = {}
    for ns, name, obj in _kinds.objects(result):
        spec, d = obj['spec'], obj['_detail']
        kind = text(spec.get('type')) or 'ClusterIP'
        selector = spec.get('selector') if isinstance(spec.get('selector'), dict) else {}
        ports = [_port(p) for p in spec.get('ports') or [] if isinstance(p, dict)]
        rows, known = endpoints_of(name, slices.get(ns), endpoints.get(ns))
        ready = sum(1 for r in rows if r['ready'])
        problems, matched, unread = [], [], 0
        if selector and kind != 'ExternalName':
            if ns not in pods:
                pods[ns] = _kinds.namespace_pods(directory, ns)
            matched = [p['name'] for p in pods[ns][0] if _kinds.selects(selector, p['labels'])]
            unread = pods[ns][1]
            if not matched and not unread and pods[ns][0]:   # a namespace without any pod manifest: its pods were not gathered
                problems.append(('warn', 'No pods', f"the selector {_kinds.selector_text(selector)} matches no pod of {ns} in the must-gather"))
            if known and not ready:
                problems.append(('warn', 'No ready endpoints', f"{_kinds.plural_s(len(rows), 'endpoint address')}, none ready: nothing answers behind the service" if rows else 'no endpoint address: nothing answers behind the service'))
        _kinds.judge(obj, problems, ok='OK', why=f"{ready} of {len(rows)} endpoint addresses ready" if known else '')
        lb = [text(i.get('ip') or i.get('hostname')) for i in ((obj['status'].get('loadBalancer') or {}).get('ingress') or []) if isinstance(i, dict)] if isinstance(obj['status'].get('loadBalancer'), dict) else []
        external = [text(x) for x in spec.get('externalIPs') or []] + lb + ([text(spec.get('externalName'))] if spec.get('externalName') else [])
        obj['_row'] = {'type': kind, 'cluster_ip': text(spec.get('clusterIP')) or '-', 'ports': ', '.join(ports) or '-', 'selector': _kinds.selector_text(selector) or '-',
                       'endpoints': f"{ready}/{len(rows)} ready" if known else '-', 'age': _kinds.age_of(obj)}
        obj['_sort'] = {'age': obj['_age_seconds'], 'endpoints': ready if known else -1}
        to_me = [r for _n, r in sorted((routes.get(ns) or {}).items()) if text((r['spec'].get('to') or {}).get('name') if isinstance(r['spec'].get('to'), dict) else '') == name]
        d['summary'] = [
            ['Type', kind], ['Cluster IP', ', '.join(text(x) for x in spec.get('clusterIPs') or []) or text(spec.get('clusterIP'))], ['External', ', '.join(external)],
            ['Ports', _kinds.lines(ports)], ['Selector', _kinds.chips(selector)],
            ['Pods selected', ((f"{len(matched)} in the must-gather" + (f" ({unread} more pod manifests were not read)" if unread else '')) if pods[ns][0] else f"the must-gather holds no pod of {ns}") if selector and kind != 'ExternalName' else ''],
            ['Endpoints', f"{ready} of {len(rows)} addresses ready" if known else ('not in the must-gather' if kind != 'ExternalName' else '')],
            ['Session affinity', text(spec.get('sessionAffinity'))], ['Internal traffic policy', text(spec.get('internalTrafficPolicy'))], ['External traffic policy', text(spec.get('externalTrafficPolicy'))],
            ['IP families', ', '.join(text(x) for x in spec.get('ipFamilies') or [])],
            ['Routes', _kinds.lines([_kinds.link(r['metadata']['name'], 'route', f"{ns}/{r['metadata']['name']}", tab='network', title='Open the Route') for r in to_me])],
        ]
        d['tables'] = [_kinds.table('Endpoints', [('Address', 'narrow'), ('Pod', 'wrap'), ('Node', 'narrow'), ('Ready', 'status'), ('Ports', 'narrow')], [
            {'cells': [r['address'], _kinds.link(r['target'], 'pod', f"{ns}/{r['target']}", title='Open the Pod') if r['target'] else '', r['node'],
                       _kinds.badge('ok' if r['ready'] else 'warn', 'Ready' if r['ready'] else 'Not ready'), r['ports']], 'cls': '' if r['ready'] else 'ui-row-warn'} for r in rows],
            empty='No endpoint address: no ready pod matches the selector.' if known else 'The must-gather holds no EndpointSlice and no Endpoints of this service.')] if kind != 'ExternalName' else []
        d['actions'] = [{'label': 'Open pods', 'tab': 'workloads', 'sub_tab': 'pod', 'query': ns, 'title': 'The Pods page, searched for the namespace'}]
    return _kinds.finish(result, PAGE, directory, NONE, lambda n: f"{_kinds.plural_s(n, 'Service')}, none without pods or ready endpoints")


def findings(directory):
    return _kinds.recalled(PAGE, directory, parse, NONE)
