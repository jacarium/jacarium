"""Network > Route of a must-gather: the OpenShift Routes per namespace (namespaces/<ns>/route.openshift.io/routes).
Flags: a Route whose Service (spec.to, an alternate backend) is not in the gather (judged only when the gather
holds a Service of that namespace at all), a Route a router did not admit,
and a certificate in spec.tls that has expired or expires soon - judged like the TLS Secrets page judges a secret's
(tls_secrets.expiry_status). A private key in spec.tls never reaches the page: the parser masks it."""
from parsers.mustgather import _certs, _kinds, tls_secrets
from parsers.mustgather._common import collection_time

PLURAL, KIND, GROUP = 'routes', 'Route', 'route.openshift.io'
PAGE = _kinds.page('network', 'route', KIND, 'Routes', [
    ('host', 'Host', 'text', 1), ('path', 'Path', 'narrow', 3), ('service', 'Service', 'narrow', 1), ('port', 'Port', 'narrow', 3),
    ('tls', 'TLS', 'narrow', 3), ('expires', 'Certificate', 'narrow', 1), ('age', 'Age', 'num', 3, 'num')])
NONE = ('No Routes in this must-gather', _kinds.looked(PLURAL, GROUP), 'not an OpenShift cluster, or a trimmed gather')
SECRET_KEYS = ('key',)     # of spec.tls: the private key
text = _kinds.text


def mask_tls(tls):
    """The private key of spec.tls masked in place (its size kept). Returns how many values were masked."""
    n = 0
    for k in SECRET_KEYS:
        if isinstance(tls, dict) and tls.get(k):
            tls[k] = f"•••• ({len(text(tls[k]).encode('utf-8'))} bytes)"
            n += 1
    return n


def certificate(tls, now):
    """(the certificate's record with 'status' / 'days_left' / 'days_display', the problem it is or None) of spec.tls."""
    pem = tls.get('certificate') if isinstance(tls, dict) else None
    if not pem:
        return None, None
    cert = _certs.read_pem(pem)
    if not cert:
        return None, ('warn', 'Certificate unreadable', 'spec.tls.certificate is not a PEM certificate that can be read')
    status, days_left, days_display = tls_secrets.expiry_status(cert.pop('expires'), now)
    cert.update({'status': status, 'days_left': days_left, 'days_display': days_display})
    why = f"{cert['subject']}: {days_display} (not after {cert['not_after']})"
    if status == 'Expired':
        return cert, ('bad', 'Certificate expired', why)
    if status == 'Expiring Soon':
        return cert, ('warn' if days_left <= tls_secrets.SOON_DAYS else 'info', 'Certificate expires soon', why)
    return cert, None


def backends(spec):
    """[(name, weight)] of the Services a Route sends to: spec.to, then the alternate backends."""
    out = []
    for b in [spec.get('to')] + list(spec.get('alternateBackends') or []):
        if isinstance(b, dict) and b.get('name') and (b.get('kind') or 'Service') == 'Service':
            out.append((text(b['name']), b.get('weight')))
    return out


def parse(directory):
    result = _kinds.read(directory, PLURAL, KIND, 'the route', GROUP)
    services = _kinds.read(directory, 'services', 'Service', '', 'core', details=False)
    now = collection_time(directory)
    for ns, name, obj in _kinds.objects(result):
        spec, d = obj['spec'], obj['_detail']
        tls = spec.get('tls') if isinstance(spec.get('tls'), dict) else {}
        masked = mask_tls(tls)
        known = services.get(ns) or {}
        problems = [('bad', 'Service missing', f"Service {b} is not in the must-gather ({ns} holds {_kinds.plural_s(len(known), 'Service')})") for b, _w in backends(spec) if known and b not in known]
        admitted = []
        for ing in obj['status'].get('ingress') or []:
            if not isinstance(ing, dict):
                continue
            cond = next((c for c in ing.get('conditions') or [] if isinstance(c, dict) and c.get('type') == 'Admitted'), {})
            admitted.append({'router': text(ing.get('routerName')), 'host': text(ing.get('host')), 'status': text(cond.get('status')), 'reason': text(cond.get('reason')),
                             'message': text(cond.get('message'))[:300], 'since': text(cond.get('lastTransitionTime'))})
            if text(cond.get('status')) == 'False':
                problems.append(('bad', 'Not admitted', ': '.join(p for p in (f"router {text(ing.get('routerName'))}", text(cond.get('reason')), text(cond.get('message'))[:200]) if p)))
        cert, cert_problem = certificate(tls, now)
        if cert_problem:
            problems.append(cert_problem)
        _kinds.judge(obj, problems, ok='Admitted' if admitted else 'OK', ok_kind='ok' if admitted else 'muted', why='' if admitted else 'no router has reported on this route')
        to = backends(spec)
        port = spec.get('port') if isinstance(spec.get('port'), dict) else {}
        obj['_row'] = {'host': text(spec.get('host')) or '-', 'path': text(spec.get('path')) or '-', 'service': to[0][0] if to else '-', 'port': text(port.get('targetPort')) or '-',
                       'tls': text(tls.get('termination')) or '-', 'expires': cert['days_display'] if cert else '-', 'age': _kinds.age_of(obj)}
        obj['_sort'] = {'age': obj['_age_seconds'], 'expires': cert['days_left'] if cert else 10 ** 9}

        def service_link(b):
            return _kinds.link(b, 'service', f"{ns}/{b}", tab='network', title='Open the Service') if b in known else (f"{b} (not in the must-gather)" if known else b)
        d['summary'] = [
            ['Host', text(spec.get('host'))], ['Path', text(spec.get('path'))], ['Service', service_link(to[0][0]) if to else ''], ['Weight', text(to[0][1]) if to and to[0][1] is not None and len(to) > 1 else ''],
            ['Alternate backends', _kinds.lines([service_link(b) for b, _w in to[1:]])], ['Target port', text(port.get('targetPort'))],
            ['TLS termination', text(tls.get('termination'))], ['Insecure traffic', text(tls.get('insecureEdgeTerminationPolicy'))],
            ['Certificate', f"{cert['subject']}, issued by {cert['issuer']}" if cert else ('the router\'s default' if tls and not tls.get('certificate') and tls.get('termination') != 'passthrough' else '')],
            ['Certificate names', ', '.join(cert['names']) if cert else ''],
            ['Not after', f"{cert['not_after'].replace('T', ' ').replace('Z', '')} ({cert['days_display']})" if cert else ''],
            ['Private key', 'masked (never shown)' if masked else ''], ['Wildcard policy', text(spec.get('wildcardPolicy'))],
        ]
        d['certificate'] = cert
        d['tables'] = [_kinds.table('Routers', [('Router', 'narrow'), ('Host', 'wrap'), ('Admitted', 'status'), ('Reason', 'narrow'), ('Message', 'wrap'), ('Since', 'num')], [
            {'cells': [a['router'], a['host'], _kinds.badge('ok' if a['status'] == 'True' else ('bad' if a['status'] == 'False' else 'muted'), a['status'] or 'Unknown'), a['reason'], a['message'], a['since'].replace('T', ' ').replace('Z', '')],
             'cls': 'ui-row-bad' if a['status'] == 'False' else ''} for a in admitted], empty='No router has reported on this route (status.ingress is empty).')]
        d['actions'] = [{'label': 'Open services', 'tab': 'network', 'sub_tab': 'service', 'query': ns, 'title': 'The Service page, searched for the namespace'}]
    return _kinds.finish(result, PAGE, directory, NONE, lambda n: f"{_kinds.plural_s(n, 'Route')}, every Service found, no certificate expired or expiring within 30 days")


def findings(directory):
    return _kinds.recalled(PAGE, directory, parse, NONE)
