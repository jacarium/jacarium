"""Workloads > OperatorGroup of a must-gather: the OLM OperatorGroups per namespace
(namespaces/<ns>/operators.coreos.com/operatorgroups). Flag: a namespace with more than one OperatorGroup - OLM
installs no operator there until one is left (its CSVs fail with TooManyOperatorGroups)."""
from parsers.mustgather import _kinds, _olm

PLURAL, KIND = 'operatorgroups', 'OperatorGroup'
PAGE = _kinds.page('workloads', 'operatorgroup', KIND, 'OperatorGroups', [
    ('targets', 'Target namespaces', 'text', 1), ('service_account', 'Service account', 'narrow', 3), ('apis', 'Provided APIs', 'num', 2, 'num'), ('age', 'Age', 'num', 3, 'num')])
NONE = ('No OperatorGroups in this must-gather', _olm.looked(PLURAL), 'no operator installed through OLM, or a trimmed gather')
text = _kinds.text


def parse(directory):
    result = _kinds.read(directory, PLURAL, KIND, 'the operator group', _olm.GROUP)
    for ns, name, obj in _kinds.objects(result):
        spec, status, d = obj['spec'], obj['status'], obj['_detail']
        siblings = sorted(k for k, v in result[ns].items() if isinstance(v, dict))
        problems = [('bad', 'Multiple OperatorGroups', f"{len(siblings)} OperatorGroups in {ns} ({', '.join(siblings)}): OLM installs no operator here until one is left (TooManyOperatorGroups)")] if len(siblings) > 1 else []
        _kinds.judge(obj, problems, ok='OK', why='the one OperatorGroup of the namespace')
        targets = [text(t) for t in (spec.get('targetNamespaces') or status.get('namespaces') or []) if text(t)]
        annotations = obj['metadata'].get('annotations') if isinstance(obj['metadata'].get('annotations'), dict) else {}
        apis = [a for a in text(annotations.get('olm.providedAPIs')).split(',') if a]
        obj['_row'] = {'targets': ', '.join(targets) or 'All namespaces', 'service_account': text(spec.get('serviceAccountName')) or '-', 'apis': str(len(apis)), 'age': _kinds.age_of(obj)}
        obj['_sort'] = {'age': obj['_age_seconds'], 'apis': len(apis)}
        d['summary'] = [
            ['Target namespaces', _kinds.lines(targets) or 'All namespaces'], ['Selector', _kinds.chips((spec.get('selector') or {}).get('matchLabels') if isinstance(spec.get('selector'), dict) else {})],
            ['Service account', text(spec.get('serviceAccountName'))], ['Upgrade strategy', text((spec.get('upgradeStrategy') or {}).get('name')) if isinstance(spec.get('upgradeStrategy'), dict) else ''],
            ['In the namespace', _kinds.plural_s(len(siblings), 'OperatorGroup')], ['Provided APIs', _kinds.lines(apis)], ['Last updated', text(status.get('lastUpdated')).replace('T', ' ').replace('Z', '')],
        ]
        d['tables'] = []
        d['actions'] = [{'label': 'Open ClusterServiceVersions', 'tab': 'workloads', 'sub_tab': 'clusterserviceversion', 'query': ns, 'title': 'The ClusterServiceVersion page, searched for the namespace'}]
    return _kinds.finish(result, PAGE, directory, NONE, lambda n: f"{_kinds.plural_s(n, 'OperatorGroup')}, one per namespace")


def findings(directory):
    return _kinds.recalled(PAGE, directory, parse, NONE)
