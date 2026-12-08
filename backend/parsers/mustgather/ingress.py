"""Network > Ingress of a must-gather: the Ingresses per namespace (namespaces/<ns>/networking.k8s.io/ingresses).
Flag: a rule (or the default backend) that names a Service the gather does not hold (judged only when the gather
holds a Service of that namespace at all)."""
from parsers.mustgather import _kinds

PLURAL, KIND, GROUP = 'ingresses', 'Ingress', 'networking.k8s.io'
PAGE = _kinds.page('network', 'ingress', KIND, 'Ingresses', [
    ('class', 'Class', 'narrow', 2), ('hosts', 'Hosts', 'text', 1), ('services', 'Services', 'text', 1), ('address', 'Address', 'narrow', 3), ('age', 'Age', 'num', 3, 'num')])
NONE = ('No Ingresses in this must-gather', _kinds.looked(PLURAL, GROUP), 'none defined, or a trimmed gather')
text = _kinds.text


def _backend(b):
    """(service name, port) of an Ingress backend, ('', '') for a resource backend."""
    svc = b.get('service') if isinstance(b, dict) and isinstance(b.get('service'), dict) else {}
    port = svc.get('port') if isinstance(svc.get('port'), dict) else {}
    return text(svc.get('name')), text(port.get('number') or port.get('name') or '')


def rules_of(spec):
    """[{'host', 'path', 'type', 'service', 'port'}] of every path of every rule, the default backend last."""
    out = []
    for rule in spec.get('rules') or []:
        if not isinstance(rule, dict):
            continue
        for p in ((rule.get('http') or {}).get('paths') or []) if isinstance(rule.get('http'), dict) else []:
            if isinstance(p, dict):
                svc, port = _backend(p.get('backend'))
                out.append({'host': text(rule.get('host')) or '*', 'path': text(p.get('path')) or '/', 'type': text(p.get('pathType')), 'service': svc, 'port': port})
    svc, port = _backend(spec.get('defaultBackend'))
    if svc:
        out.append({'host': '(default backend)', 'path': '', 'type': '', 'service': svc, 'port': port})
    return out


def parse(directory):
    result = _kinds.read(directory, PLURAL, KIND, 'the ingress', GROUP)
    services = _kinds.read(directory, 'services', 'Service', '', 'core', details=False)
    for ns, name, obj in _kinds.objects(result):
        spec, d = obj['spec'], obj['_detail']
        known = services.get(ns) or {}
        rules = rules_of(spec)
        names = sorted({r['service'] for r in rules if r['service']})
        missing = [s for s in names if known and s not in known]
        _kinds.judge(obj, [('bad', 'Service missing', f"Service {s} is not in the must-gather ({ns} holds {_kinds.plural_s(len(known), 'Service')})") for s in missing], ok='OK')
        lb = (obj['status'].get('loadBalancer') or {}).get('ingress') if isinstance(obj['status'].get('loadBalancer'), dict) else []
        address = ', '.join(text(i.get('ip') or i.get('hostname')) for i in lb or [] if isinstance(i, dict))
        hosts = sorted({r['host'] for r in rules if r['host'] not in ('*', '(default backend)')})
        obj['_row'] = {'class': text(spec.get('ingressClassName')) or '-', 'hosts': ', '.join(hosts) or '*', 'services': ', '.join(names) or '-', 'address': address or '-', 'age': _kinds.age_of(obj)}
        obj['_sort'] = {'age': obj['_age_seconds']}
        tls = [t for t in spec.get('tls') or [] if isinstance(t, dict)]
        d['summary'] = [['Class', text(spec.get('ingressClassName'))], ['Hosts', ', '.join(hosts)], ['Address', address],
                        ['TLS hosts', ', '.join(sorted({text(h) for t in tls for h in t.get('hosts') or []}))],
                        ['TLS secrets', _kinds.lines([_kinds.link(text(t['secretName']), 'secret', f"{ns}/{text(t['secretName'])}", title='Open the Secret') for t in tls if t.get('secretName')])]]
        d['tables'] = [_kinds.table('Rules', [('Host', 'wrap'), ('Path', 'narrow'), ('Path type', 'narrow'), ('Service', 'wrap'), ('Port', 'num'), ('Found', 'status')], [
            {'cells': [r['host'], r['path'], r['type'], _kinds.link(r['service'], 'service', f"{ns}/{r['service']}", tab='network', title='Open the Service') if r['service'] in known else r['service'], r['port'],
                       _kinds.badge('ok', 'In the gather') if r['service'] in known else (_kinds.badge('bad', 'Missing') if r['service'] and known else '')], 'cls': 'ui-row-bad' if r['service'] and known and r['service'] not in known else ''} for r in rules],
            empty='No rule and no default backend.')]
        d['actions'] = [{'label': 'Open services', 'tab': 'network', 'sub_tab': 'service', 'query': ns, 'title': 'The Service page, searched for the namespace'}]
    return _kinds.finish(result, PAGE, directory, NONE, lambda n: f"{_kinds.plural_s(n, 'Ingress').replace('Ingresss', 'Ingresses')}, every Service found")


def findings(directory):
    return _kinds.recalled(PAGE, directory, parse, NONE)
