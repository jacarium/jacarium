"""Workloads > CatalogSource of a must-gather: the OLM CatalogSources per namespace
(namespaces/<ns>/operators.coreos.com/catalogsources). Flag: a catalog whose connection state is not READY
(TRANSIENT_FAILURE is bad, any other state a warning). The Subscriptions that read a catalog are listed in its
detail."""
from parsers.mustgather import _kinds, _olm

PLURAL, KIND = 'catalogsources', 'CatalogSource'
PAGE = _kinds.page('workloads', 'catalogsource', KIND, 'CatalogSources', [
    ('display', 'Display name', 'text', 1), ('type', 'Type', 'narrow', 2), ('publisher', 'Publisher', 'narrow', 3), ('source', 'Image / address', 'text', 2),
    ('subscriptions', 'Subscriptions', 'num', 2, 'num'), ('age', 'Age', 'num', 3, 'num')], state='Connection', only='Only not READY')
NONE = ('No CatalogSources in this must-gather', _olm.looked(PLURAL), 'the catalogs\' namespace (openshift-marketplace) is not in the gather, or a trimmed gather')
text = _kinds.text


def connection(obj):
    state = obj['status'].get('connectionState') if isinstance(obj['status'].get('connectionState'), dict) else {}
    return text(state.get('lastObservedState')), text(state.get('address')), text(state.get('lastConnect'))


def catalog_state(obj):
    """(problems, ok text, ok kind) of a CatalogSource from status.connectionState."""
    state, address, _last = connection(obj)
    if state == 'READY':
        return [], 'READY', 'ok'
    if state:
        return [('bad' if state == 'TRANSIENT_FAILURE' else 'warn', state, f"the connection to {address or 'the registry pod'} is {state}, not READY: nothing resolves from this catalog")], state, 'ok'
    if (text(obj['spec'].get('sourceType')) or 'grpc') == 'grpc':
        return [('warn', 'No connection state', 'the catalog operator recorded no connection to the registry: nothing resolves from this catalog')], '', 'ok'
    return [], 'Unknown', 'muted'


def source_of(spec):
    """Where the catalog comes from, for the list: the image without its digest (the Summary has it whole), else
    the address or the config map."""
    image = text(spec.get('image'))
    return image.split('@', 1)[0] if image else text(spec.get('address') or spec.get('configMap'))


def parse(directory):
    result = _kinds.read(directory, PLURAL, KIND, 'the catalog source', _olm.GROUP)
    subs = _kinds.read(directory, 'subscriptions', 'Subscription', '', _olm.GROUP, details=False)
    services = _kinds.read(directory, 'services', 'Service', '', 'core', details=False)
    for ns, name, obj in _kinds.objects(result):
        spec, status, d = obj['spec'], obj['status'], obj['_detail']
        problems, ok, ok_kind = catalog_state(obj)
        _kinds.judge(obj, problems, ok=ok, ok_kind=ok_kind)
        state, address, last = connection(obj)
        users = [(sns, sn) for sns, sn, s in _kinds.objects(subs) if text(s['spec'].get('source')) == name and text(s['spec'].get('sourceNamespace')) == ns]
        obj['_row'] = {'display': text(spec.get('displayName')) or '-', 'type': text(spec.get('sourceType')) or '-', 'publisher': text(spec.get('publisher')) or '-',
                       'source': source_of(spec) or '-', 'subscriptions': str(len(users)), 'age': _kinds.age_of(obj)}
        obj['_sort'] = {'age': obj['_age_seconds'], 'subscriptions': len(users)}
        registry = status.get('registryService') if isinstance(status.get('registryService'), dict) else {}
        svc, svc_ns = text(registry.get('serviceName')), text(registry.get('serviceNamespace')) or ns
        poll = (((spec.get('updateStrategy') or {}).get('registryPoll') or {}).get('interval')) if isinstance(spec.get('updateStrategy'), dict) and isinstance(spec['updateStrategy'].get('registryPoll'), dict) else ''
        d['summary'] = [
            ['Display name', text(spec.get('displayName'))], ['Publisher', text(spec.get('publisher'))], ['Type', text(spec.get('sourceType'))], ['Image', text(spec.get('image'))], ['Address', text(spec.get('address'))],
            ['Connection', state + (f" ({address})" if address else '') if state else ''], ['Last connect', last.replace('T', ' ').replace('Z', '')],
            ['Registry service', (_kinds.link(svc, 'service', f"{svc_ns}/{svc}", tab='network', title='Open the Service') if svc in (services.get(svc_ns) or {}) else f"{svc}:{text(registry.get('port'))}") if svc else ''],
            ['Poll interval', text(poll)], ['Priority', text(spec.get('priority')) if spec.get('priority') is not None else ''],
        ]
        d['tables'] = [_kinds.table('Subscriptions', [('Namespace', 'narrow'), ('Subscription', 'wrap'), ('Channel', 'narrow')], [
            [sns, _kinds.link(sn, 'subscription', f"{sns}/{sn}", title='Open the Subscription'), text(subs[sns][sn]['spec'].get('channel'))] for sns, sn in users], empty='No Subscription in the must-gather reads this catalog.')]
        d['actions'] = [{'label': 'Open subscriptions', 'tab': 'workloads', 'sub_tab': 'subscription', 'query': name, 'title': 'The Subscription page, searched for this catalog'}]
    return _kinds.finish(result, PAGE, directory, NONE, lambda n: f"{_kinds.plural_s(n, 'CatalogSource')}, every connection READY")


def findings(directory):
    return _kinds.recalled(PAGE, directory, parse, NONE)
