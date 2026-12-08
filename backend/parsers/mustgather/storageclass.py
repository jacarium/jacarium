"""Storage > StorageClass of a must-gather: the cluster's storage classes
(cluster-scoped-resources/storage.k8s.io/storageclasses). Flags: no default class (a claim that names none stays
Pending) and more than one default (which one a claim gets is not defined)."""
from parsers.findings import finding
from parsers.mustgather import _kinds

PLURAL, KIND, GROUP = 'storageclasses', 'StorageClass', 'storage.k8s.io'
PAGE = _kinds.page('storage', 'storageclass', KIND, 'StorageClasses', [
    ('provisioner', 'Provisioner', 'text', 1), ('reclaim', 'Reclaim policy', 'narrow', 2), ('binding', 'Binding mode', 'narrow', 2), ('expansion', 'Expansion', 'narrow', 3),
    ('volumes', 'Volumes', 'num', 2, 'num'), ('age', 'Age', 'num', 3, 'num')], namespaced=False, state='Default', only='Only with a problem')
NONE = ('No StorageClasses in this must-gather', _kinds.looked(PLURAL, GROUP, cluster=True), 'none defined, or a trimmed gather')
DEFAULT_ANNOTATIONS = ('storageclass.kubernetes.io/is-default-class', 'storageclass.beta.kubernetes.io/is-default-class')
text = _kinds.text


def is_default(obj):
    annotations = obj['metadata'].get('annotations') if isinstance(obj['metadata'].get('annotations'), dict) else {}
    return any(text(annotations.get(a)).lower() == 'true' for a in DEFAULT_ANNOTATIONS)


def parse(directory):
    result = _kinds.read(directory, PLURAL, KIND, 'the storage class', GROUP, cluster=True)
    volumes = _kinds.read(directory, 'persistentvolumes', 'PersistentVolume', '', 'core', cluster=True, details=False).get('', {})
    defaults = [name for _ns, name, obj in _kinds.objects(result) if is_default(obj)]
    total = 0
    for _ns, name, obj in _kinds.objects(result):
        total += 1
        d = obj['_detail']
        default = name in defaults
        problems = [('warn', f"Default (1 of {len(defaults)})", f"{len(defaults)} StorageClasses are marked default ({', '.join(defaults)}): which one a claim without a storageClassName gets is not defined")] if default and len(defaults) > 1 else []
        _kinds.judge(obj, problems, ok='Default' if default else 'No', ok_kind='info' if default else 'muted', why='claims that name no StorageClass get this one' if default else '')
        mine = [(n, v) for n, v in sorted(volumes.items()) if text(v['spec'].get('storageClassName')) == name]
        params = obj.get('parameters') if isinstance(obj.get('parameters'), dict) else {}
        obj['_row'] = {'provisioner': text(obj.get('provisioner')) or '-', 'reclaim': text(obj.get('reclaimPolicy')) or '-', 'binding': text(obj.get('volumeBindingMode')) or '-',
                       'expansion': _kinds.yes_no(obj.get('allowVolumeExpansion')), 'volumes': str(len(mine)), 'age': _kinds.age_of(obj)}
        obj['_sort'] = {'age': obj['_age_seconds'], 'volumes': len(mine)}
        d['summary'] = [['Provisioner', text(obj.get('provisioner'))], ['Default', _kinds.yes_no(default)], ['Reclaim policy', text(obj.get('reclaimPolicy'))], ['Binding mode', text(obj.get('volumeBindingMode'))],
                        ['Volume expansion', _kinds.yes_no(obj.get('allowVolumeExpansion'))], ['Mount options', ', '.join(text(o) for o in obj.get('mountOptions') or [])]]
        d['tables'] = [
            _kinds.table('Parameters', [('Parameter', 'narrow'), ('Value', 'wrap')], [[text(k), text(v)] for k, v in sorted(params.items())], empty='No parameters.'),
            _kinds.table('Volumes', [('PersistentVolume', 'wrap'), ('Capacity', 'num'), ('Claim', 'wrap'), ('Phase', 'status')], [
                [_kinds.link(n, 'persistentvolume', n, tab='storage', title='Open the PersistentVolume'), text((v['spec'].get('capacity') or {}).get('storage')) if isinstance(v['spec'].get('capacity'), dict) else '',
                 f"{text(v['spec']['claimRef'].get('namespace'))}/{text(v['spec']['claimRef'].get('name'))}" if isinstance(v['spec'].get('claimRef'), dict) else '',
                 _kinds.badge({'Bound': 'ok', 'Released': 'warn', 'Failed': 'bad'}.get(text(v['status'].get('phase')), 'muted'), text(v['status'].get('phase')) or 'Unknown')] for n, v in mine],
                empty='No PersistentVolume of this class in the must-gather.', is_open=False)]
        d['actions'] = []
    extra = [finding('warn', 'No default StorageClass', 'a PersistentVolumeClaim that names no StorageClass stays Pending', tab='storage', sub_tab='storageclass')] if total and not defaults else []
    return _kinds.finish(result, PAGE, directory, NONE, lambda n: f"{_kinds.plural_s(n, 'StorageClass').replace('StorageClasss', 'StorageClasses')}, one default ({defaults[0] if defaults else ''})", extra)


def findings(directory):
    return _kinds.recalled(PAGE, directory, parse, NONE)
