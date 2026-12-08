"""Storage > PersistentVolume of a must-gather: the cluster's volumes
(cluster-scoped-resources/core/persistentvolumes). Flags: a volume that is Released (its claim is gone, the volume
is not reusable until someone reclaims it) or Failed."""
from parsers.mustgather import _kinds
from parsers.mustgather.persistentvolumeclaim import access_modes

PLURAL, KIND, GROUP = 'persistentvolumes', 'PersistentVolume', 'core'
PAGE = _kinds.page('storage', 'persistentvolume', KIND, 'PersistentVolumes', [
    ('capacity', 'Capacity', 'num', 1, 'num'), ('access', 'Access', 'narrow', 3), ('reclaim', 'Reclaim policy', 'narrow', 2), ('claim', 'Claim', 'text', 1),
    ('storageclass', 'StorageClass', 'narrow', 2), ('source', 'Source', 'narrow', 3), ('age', 'Age', 'num', 3, 'num')], namespaced=False, only='Only Released or Failed')
NONE = ('No PersistentVolumes in this must-gather', _kinds.looked(PLURAL, GROUP, cluster=True), 'none defined, or a trimmed gather')
# the keys of spec that say where the volume's data is
SOURCES = ('csi', 'nfs', 'hostPath', 'local', 'iscsi', 'fc', 'rbd', 'cephfs', 'awsElasticBlockStore', 'gcePersistentDisk', 'azureDisk', 'azureFile', 'vsphereVolume', 'cinder', 'glusterfs')
text = _kinds.text


def source_of(spec):
    """(what kind of volume, where) from spec: ('csi', 'driver example.csi / handle vol-1')."""
    for key in SOURCES:
        s = spec.get(key)
        if isinstance(s, dict):
            if key == 'csi':
                return 'csi', ', '.join(p for p in (f"driver {text(s.get('driver'))}" if s.get('driver') else '', f"handle {text(s.get('volumeHandle'))}" if s.get('volumeHandle') else '') if p)
            if key == 'nfs':
                return 'nfs', f"{text(s.get('server'))}:{text(s.get('path'))}"
            return key, text(s.get('path') or s.get('volumeID') or s.get('pdName') or s.get('diskName') or s.get('shareName') or '')
    return '', ''


def parse(directory):
    from parsers.mustgather import detail
    result = _kinds.read(directory, PLURAL, KIND, 'the volume', GROUP, cluster=True)
    classes = _kinds.read(directory, 'storageclasses', 'StorageClass', '', 'storage.k8s.io', cluster=True, details=False).get('', {})
    claims = _kinds.read(directory, 'persistentvolumeclaims', 'PersistentVolumeClaim', '', 'core', details=False)
    for _ns, name, obj in _kinds.objects(result):
        spec, status, d = obj['spec'], obj['status'], obj['_detail']
        phase = text(status.get('phase')) or 'Unknown'
        ref = spec.get('claimRef') if isinstance(spec.get('claimRef'), dict) else {}
        claim = f"{text(ref.get('namespace'))}/{text(ref.get('name'))}" if ref.get('name') else ''
        reclaim = text(spec.get('persistentVolumeReclaimPolicy'))
        problems = []
        if phase == 'Released':
            problems.append(('warn', 'Released', f"its claim {claim or '(not named)'} is gone; reclaim policy {reclaim or 'unknown'}: the volume is not available to a new claim until it is reclaimed"))
        elif phase == 'Failed':
            problems.append(('bad', 'Failed', ': '.join(p for p in (text(status.get('reason')), text(status.get('message'))[:300]) if p) or 'the automatic reclamation of the volume failed'))
        _kinds.judge(obj, problems, ok=phase, ok_kind='ok' if phase == 'Bound' else 'muted')
        capacity = text((spec.get('capacity') or {}).get('storage')) if isinstance(spec.get('capacity'), dict) else ''
        cls = text(spec.get('storageClassName'))
        kind, where = source_of(spec)
        obj['_row'] = {'capacity': capacity or '-', 'access': access_modes(spec.get('accessModes')) or '-', 'reclaim': reclaim or '-', 'claim': claim or '-', 'storageclass': cls or '-', 'source': kind or '-', 'age': _kinds.age_of(obj)}
        obj['_sort'] = {'age': obj['_age_seconds'], 'capacity': detail.quantity(capacity) or 0}
        in_gather = bool(ref.get('name')) and text(ref.get('name')) in (claims.get(text(ref.get('namespace'))) or {})
        affinity = []
        for term in (((spec.get('nodeAffinity') or {}).get('required') or {}).get('nodeSelectorTerms') or []) if isinstance(spec.get('nodeAffinity'), dict) and isinstance(spec['nodeAffinity'].get('required'), dict) else []:
            for e in (term.get('matchExpressions') or []) if isinstance(term, dict) else []:
                if isinstance(e, dict):
                    affinity.append(f"{text(e.get('key'))} {text(e.get('operator'))} {', '.join(text(v) for v in e.get('values') or [])}".strip())
        d['summary'] = [
            ['Phase', phase], ['Claim', _kinds.link(claim, 'persistentvolumeclaim', claim, title='Open the PersistentVolumeClaim') if in_gather else (f"{claim} (not in the must-gather)" if claim else '')],
            ['StorageClass', _kinds.link(cls, 'storageclass', cls, tab='storage', title='Open the StorageClass') if cls in classes else cls],
            ['Capacity', capacity], ['Access modes', access_modes(spec.get('accessModes'))], ['Reclaim policy', reclaim], ['Volume mode', text(spec.get('volumeMode'))],
            ['Source', f"{kind}: {where}" if kind and where else kind], ['Mount options', ', '.join(text(o) for o in spec.get('mountOptions') or [])], ['Node affinity', _kinds.lines(affinity)],
            ['Message', text(status.get('message'))],
        ]
        d['tables'] = []
        d['actions'] = []
    return _kinds.finish(result, PAGE, directory, NONE, lambda n: f"{_kinds.plural_s(n, 'PersistentVolume')}, none Released or Failed")


def findings(directory):
    return _kinds.recalled(PAGE, directory, parse, NONE)
