"""Workloads > PersistentVolumeClaim of a must-gather: the claims per namespace
(namespaces/<ns>/core/persistentvolumeclaims). Flags: a claim that is Pending or Lost, and a claim that names a
StorageClass the gather does not hold (judged only when the gather holds StorageClasses at all)."""
from parsers.mustgather import _kinds

PLURAL, KIND, GROUP = 'persistentvolumeclaims', 'PersistentVolumeClaim', 'core'
PAGE = _kinds.page('workloads', 'persistentvolumeclaim', KIND, 'PersistentVolumeClaims', [
    ('volume', 'Volume', 'text', 2), ('capacity', 'Capacity', 'num', 1, 'num'), ('access', 'Access', 'narrow', 3), ('storageclass', 'StorageClass', 'narrow', 1), ('age', 'Age', 'num', 3, 'num')],
    only='Only not Bound or with a problem')
NONE = ('No PersistentVolumeClaims in this must-gather', _kinds.looked(PLURAL, GROUP), 'none defined, or a trimmed gather')
ACCESS = {'ReadWriteOnce': 'RWO', 'ReadOnlyMany': 'ROX', 'ReadWriteMany': 'RWX', 'ReadWriteOncePod': 'RWOP'}
text = _kinds.text


def access_modes(modes):
    return ', '.join(ACCESS.get(text(m), text(m)) for m in modes or [])


def storage_of(resources):
    return text(((resources or {}).get('requests') or {}).get('storage')) if isinstance(resources, dict) and isinstance(resources.get('requests'), dict) else ''


def parse(directory):
    from parsers.mustgather import detail
    result = _kinds.read(directory, PLURAL, KIND, 'the claim', GROUP)
    classes = _kinds.read(directory, 'storageclasses', 'StorageClass', '', 'storage.k8s.io', cluster=True, details=False).get('', {})
    volumes = _kinds.read(directory, 'persistentvolumes', 'PersistentVolume', '', 'core', cluster=True, details=False).get('', {})
    pods = {}
    for ns, name, obj in _kinds.objects(result):
        spec, status, d = obj['spec'], obj['status'], obj['_detail']
        phase = text(status.get('phase')) or 'Unknown'
        cls, volume = text(spec.get('storageClassName')), text(spec.get('volumeName'))
        problems = []
        if phase == 'Pending':
            problems.append(('warn', 'Pending', 'not bound to a volume yet' + (f": StorageClass {cls}" if cls else ': no StorageClass named (the default one applies)')))
        elif phase == 'Lost':
            problems.append(('bad', 'Lost', f"its volume {volume or '(not named)'} no longer exists: the data is not reachable through this claim"))
        if cls and classes and cls not in classes:
            problems.append(('warn', 'StorageClass missing', f"StorageClass {cls} is not in the must-gather (it holds {', '.join(sorted(classes))})"))
        _kinds.judge(obj, problems, ok=phase, ok_kind='ok' if phase == 'Bound' else 'muted')
        capacity = text((status.get('capacity') or {}).get('storage')) if isinstance(status.get('capacity'), dict) else ''
        requested = storage_of(spec.get('resources'))
        obj['_row'] = {'volume': volume or '-', 'capacity': capacity or requested or '-', 'access': access_modes(status.get('accessModes') or spec.get('accessModes')) or '-', 'storageclass': cls or '-', 'age': _kinds.age_of(obj)}
        obj['_sort'] = {'age': obj['_age_seconds'], 'capacity': detail.quantity(capacity or requested) or 0}
        if ns not in pods:
            pods[ns] = _kinds.namespace_pods(directory, ns)
        users = [p['name'] for p in pods[ns][0] if name in p['claims']]
        d['summary'] = [
            ['Phase', phase], ['Volume', _kinds.link(volume, 'persistentvolume', volume, tab='storage', title='Open the PersistentVolume') if volume in volumes else volume],
            ['StorageClass', _kinds.link(cls, 'storageclass', cls, tab='storage', title='Open the StorageClass') if cls in classes else cls],
            ['Requested', requested], ['Capacity', capacity], ['Access modes', access_modes(spec.get('accessModes'))], ['Volume mode', text(spec.get('volumeMode'))],
            ['Data source', text((spec.get('dataSource') or {}).get('kind')) + ' ' + text((spec.get('dataSource') or {}).get('name')) if isinstance(spec.get('dataSource'), dict) else ''],
        ]
        d['tables'] = [_kinds.table('Mounted by', [('Pod', 'wrap')], [[_kinds.link(p, 'pod', f"{ns}/{p}", title='Open the Pod')] for p in users],
                                    empty=f"No pod of {ns} in the must-gather mounts this claim." + (f" {pods[ns][1]} more pod manifests were not read." if pods[ns][1] else ''))]
        d['actions'] = [{'label': 'Open pods', 'tab': 'workloads', 'sub_tab': 'pod', 'query': ns, 'title': 'The Pods page, searched for the namespace'}]
    return _kinds.finish(result, PAGE, directory, NONE, lambda n: f"{_kinds.plural_s(n, 'PersistentVolumeClaim')}, none Pending or Lost")


def findings(directory):
    return _kinds.recalled(PAGE, directory, parse, NONE)
