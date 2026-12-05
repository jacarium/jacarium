"""The ConfigMaps of a must-gather (Workloads > Config Map, where the OpenShift console lists them).

Where they are read from, per namespace, in this order (the first copy of a namespace/name wins, the later
ones are counted as duplicates):

    namespaces/<ns>/core/configmaps.yaml        a ConfigMapList (`oc adm inspect`)
    namespaces/<ns>/core/configmaps/*.yaml      one object per file
    namespaces/<ns>/configmaps/*.yaml           one object per file (kube-system/configmaps/cluster-config-v1.yaml)

parse(directory) gives the page what every Workloads page gets: one record per object with the object itself
(`raw`) and its `_detail`, so a row opens its detail at once from the page's own data, like a Stateful Set. The
`_detail` of a row also says who reads the config map (`used_by`: the namespace's workloads and pods, found by the
shared _objects.namespace_users - at most PODS_SCANNED_MAX pod manifests a namespace, USERS_MAX users a row). What
differs is what the object may hold, so `raw` is never the object as collected:

  - the value under a credential-like key (audit_bodies.CREDENTIAL_KEY: token, password, key, cert ...) and a
    value that holds a PEM private key are replaced by "•••• (N bytes)" (the audit pages' convention), in data,
    in the key list, in the kubectl last-applied-configuration annotation and under credential-like annotations;
  - binaryData is its decoded size only, never a value;
  - a value longer than INLINE_MAX is cut for the page (the size says the rest).

The unmasked values leave this module only through detail_of(reveal=True), the /mustgather_configmap route's
explicit Reveal; the same route gives the whole of a cut value (masked, up to VALUE_MAX). The AI context
(/get_tab_data) gets ai_context(): the rows without any value.

Every file is read only when it resolves inside the gather (a symlink out of it is refused) and is at most
MAX_FILE_BYTES; the reading, the confinement and the dedupe are shared with the Secrets (_objects.py).
"""
import json
import re

from parsers.findings import finding, no_data, recall, remember, sort_findings
from parsers.mustgather._common import collection_time, unreadable_finding
from parsers.mustgather import _objects, audit_bodies, detail
from parsers.mustgather._objects import Refused  # noqa: F401 - the reason a file is not read (the tests name it here)

MAX_FILE_BYTES = 64 * 1024 * 1024     # a list file larger than this is named in the Findings, not parsed
VALUE_MAX = 256 * 1024                # the characters of one value the route gives (the size says the rest)
INLINE_MAX = 8 * 1024                 # the characters of one value in the page's own data; the route has the rest
ANNOTATION_MAX = 2000                 # the characters of one annotation value in the summary
KEYS_IN_ROW = 60                      # the key names a list row carries (the search reads them)
LAST_APPLIED = 'kubectl.kubernetes.io/last-applied-configuration'
RE_PRIVATE_KEY = re.compile(r'-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----')
LOOKED = _objects.looked('configmaps')
# what a row is without its values: the list's columns and the search's key names (the AI context)
ROW_FIELDS = ('namespace', 'name', 'keys', 'data_keys', 'binary_keys', 'key_names', 'size', 'size_human', 'created', 'age_seconds', 'age', 'immutable', 'masked', 'file')

# the index of the last gathers parsed: root -> {(namespace, name): (file, position in the file, namespace directory)}
_INDEX = {}

# the reading of the files, the confinement to the gather and the dedupe are the shared ones (_objects.py)
_root = _objects.root_of
_text = _objects.text
_binary_size = _objects.base64_size
_cut = _objects.cut


def _maps(obj):
    data = obj.get('data') if isinstance(obj.get('data'), dict) else {}
    binary = obj.get('binaryData') if isinstance(obj.get('binaryData'), dict) else {}
    return data, binary


def is_credential(key, value=None):
    """The audit pages' rule for a key (audit_bodies.CREDENTIAL_KEY), or a value that holds a PEM private key."""
    return audit_bodies.is_credential_key(key) or bool(value is not None and RE_PRIVATE_KEY.search(_text(value)))


def _masked_last_applied(raw, reveal):
    """The kubectl last-applied-configuration annotation (a JSON copy of the object, its data included) under the same
    rule as the data; a copy that is not JSON is masked whole."""
    if reveal:
        return raw
    try:
        doc = json.loads(raw)
    except (TypeError, ValueError):
        return audit_bodies.masked(_text(raw))
    if isinstance(doc, dict) and isinstance(doc.get('data'), dict):
        doc['data'] = {k: (audit_bodies.masked(_text(v)) if is_credential(k, v) else v) for k, v in doc['data'].items()}
    if isinstance(doc, dict) and isinstance(doc.get('binaryData'), dict):
        doc['binaryData'] = {k: f"(binary, {detail.human_bytes(_binary_size(v))})" for k, v in doc['binaryData'].items()}
    return json.dumps(doc, separators=(',', ':'), ensure_ascii=False)


def _view(obj, reveal, limit):
    """(the object as the page may show it, the key records, how many values are credential-like). limit: the
    characters of one value kept (INLINE_MAX for the page's own data, VALUE_MAX for the route). A key record says
    what its value is (size, lines, masked, cut); the value itself is in the object only, once."""
    data, binary = _maps(obj)
    out = {k: v for k, v in obj.items() if k not in ('data', 'binaryData')}
    meta = dict(obj.get('metadata')) if isinstance(obj.get('metadata'), dict) else {}
    credential = 0
    annotations = meta.get('annotations')
    if isinstance(annotations, dict):
        shown = {}
        for k, v in annotations.items():
            if k == LAST_APPLIED:
                v = _masked_last_applied(v, reveal)
            elif audit_bodies.is_credential_key(k) and not isinstance(v, (dict, list)) and not reveal:
                v = audit_bodies.masked(_text(v))
            if isinstance(v, str) and len(v) > limit:
                v = v[:limit] + f"… (cut for the page: {detail.human_bytes(len(v.encode('utf-8', 'replace')))} in the gather)"
            shown[k] = v
            if k != LAST_APPLIED and audit_bodies.is_credential_key(k):
                credential += 1
        meta['annotations'] = shown
    if 'metadata' in obj:
        out['metadata'] = meta
    keys = []
    if 'data' in obj:
        out['data'] = {}
    for k in sorted(data, key=str):
        text = _text(data[k])
        secret = is_credential(k, text)
        credential += 1 if secret else 0
        size = len(text.encode('utf-8', 'replace'))
        hidden = secret and not reveal
        shown, truncated = (audit_bodies.masked(text), False) if hidden else _cut(text, limit)
        out['data'][str(k)] = shown + (f"\n… (cut for the page: {detail.human_bytes(size)} in the gather)" if truncated else '')
        keys.append({'key': str(k), 'kind': 'data', 'size': size, 'size_human': detail.human_bytes(size), 'lines': text.count('\n') + (0 if text.endswith('\n') or not text else 1),
                     'credential': secret, 'masked': hidden, 'truncated': truncated})
    if 'binaryData' in obj:
        out['binaryData'] = {}
    for k in sorted(binary, key=str):
        size = _binary_size(binary[k])
        out['binaryData'][str(k)] = f"(binary, {detail.human_bytes(size)})"
        keys.append({'key': str(k), 'kind': 'binaryData', 'size': size, 'size_human': detail.human_bytes(size), 'lines': 0, 'credential': False, 'masked': False, 'truncated': False})
    return out, keys, credential


def _record(obj, events, gather, reveal=False, limit=INLINE_MAX):
    """What a detail page shows of one config map: 'raw' (the object as the page may show it: masked, cut),
    '_detail' (the shared record of detail.generic_detail - findings, events, field ownership, owner - with the
    keys, the annotations as the summary shows them and the masked counts)."""
    meta = obj.get('metadata') if isinstance(obj.get('metadata'), dict) else {}
    shown, keys, credential = _view(obj, reveal, limit)
    d = detail.generic_detail(obj, events, gather, 'the config map')
    annotations = {}
    for k, v in ((shown.get('metadata') or {}).get('annotations') or {}).items():
        text = _text(v) if not isinstance(v, (dict, list)) else json.dumps(v)
        annotations[str(k)] = f"({detail.human_bytes(len(text.encode('utf-8', 'replace')))}, in the JSON below)" if k == LAST_APPLIED or len(text) > ANNOTATION_MAX else text
    out = list(d['findings'])
    hidden = [k['key'] for k in keys if k['masked']]
    if hidden:
        out.append(finding('info', f"{len(hidden)} value{'s' if len(hidden) != 1 else ''} masked", 'credential-like: ' + ', '.join(hidden[:8]) + (' …' if len(hidden) > 8 else ''), count=len(hidden)))
    if not keys:
        out.append(finding('info', 'The config map holds no data', 'no data and no binaryData key'))
    cut = [k['key'] for k in keys if k['truncated']]
    if cut:
        out.append(finding('info', f"{len(cut)} value{'s' if len(cut) != 1 else ''} cut for the page", f"the first {detail.human_bytes(limit)} shown: " + ', '.join(cut[:8]) + (' …' if len(cut) > 8 else '')))
    d.update({
        'findings': sort_findings(out), 'keys': keys, 'credential': credential, 'masked': len(hidden), 'cut': len(cut), 'revealed': bool(reveal),
        'annotations': annotations,
        'owners': _objects.owners(meta),
    })
    return {'raw': shown, '_detail': d}


def _row(obj, namespace, rel, gather, events):
    meta = obj.get('metadata') if isinstance(obj.get('metadata'), dict) else {}
    data, binary = _maps(obj)
    size = sum(len(_text(v).encode('utf-8', 'replace')) for v in data.values()) + sum(_binary_size(v) for v in binary.values())
    created = _text(meta.get('creationTimestamp'))
    age = detail.seconds_before(created, gather) if created else None
    names = sorted(str(k) for k in data) + sorted(str(k) for k in binary)
    row = {
        'namespace': namespace, 'name': _text(meta.get('name')),
        'keys': len(data) + len(binary), 'data_keys': len(data), 'binary_keys': len(binary),
        'key_names': names[:KEYS_IN_ROW],
        'size': size, 'size_human': detail.human_bytes(size),
        'created': created, 'age_seconds': age, 'age': detail.duration(age),
        'immutable': bool(obj.get('immutable')),
        'masked': sum(1 for k, v in data.items() if is_credential(k, v)),
        'file': rel,
    }
    row.update(_record(obj, events, gather))
    return row


def parse(directory):
    root, rows, index, broken, duplicates = _objects.scan(directory, 'configmaps', 'ConfigMap', _row, MAX_FILE_BYTES)
    if len(_INDEX) >= 4:
        _INDEX.clear()
    _INDEX[root] = index
    # who reads each config map (the detail's Used by): a namespace's workloads and pods are read once, for its rows
    users = {}
    for r in rows:
        ns_dir = index[(r['namespace'], r['name'])][2]
        if ns_dir not in users:
            users[ns_dir] = _objects.namespace_users(root, ns_dir, MAX_FILE_BYTES)
        r['_detail']['used_by'] = _objects.used_by(users[ns_dir], ns_dir, 'configmap', r['name'])
    result = {
        'configmaps': rows, 'total': len(rows), 'namespaces': len({r['namespace'] for r in rows}),
        'duplicates': duplicates, '_unreadable': broken,
    }
    remember(('configmap', root), findings_for(result))
    return result


def ai_context(data):
    """What /get_tab_data hands to the AI context of this tab: the rows as the list shows them - names, key names,
    counts, sizes, times - without the objects, so no value of a config map (masked or not) leaves with it."""
    if not isinstance(data, dict):
        return data
    out = {k: v for k, v in data.items() if k != 'configmaps'}
    out['configmaps'] = [{k: r.get(k) for k in ROW_FIELDS} for r in data.get('configmaps') or [] if isinstance(r, dict)]
    return out


def findings(directory):
    # the parser's list, or the one way to say the gather holds nothing of this (never a GOOD without data)
    return recall(('configmap', _root(directory)), lambda: parse(directory)) or [no_data('No config maps in this must-gather', LOOKED, 'trimmed gather')]


def findings_for(result):
    """The Findings strip: the files that could not be read (warn), the config maps with credential-like keys (info:
    their values are masked), the counts."""
    out = []
    bf = unreadable_finding(result.get('_unreadable') or [], 'config map')
    if bf:
        out.append(bf)
    rows = result.get('configmaps') or []
    masked = [r for r in rows if r.get('masked')]
    if masked:
        out.append(finding('info', f"{len(masked)} config map{'s' if len(masked) != 1 else ''} with credential-like keys",
                           'their values are masked until revealed: ' + ', '.join(f"{r['namespace']}/{r['name']}" for r in masked[:5]) + (' …' if len(masked) > 5 else ''), count=len(masked)))
    if not rows:
        out.append(no_data('No config maps in this must-gather', LOOKED, 'trimmed gather'))
    else:
        n = result.get('namespaces') or 0
        out.append(finding('info', f"{len(rows)} config map{'s' if len(rows) != 1 else ''} in {n} namespace{'s' if n != 1 else ''}"))
    return sort_findings(out)


# ---------------------------------------------------------------- one config map again, for Reveal and whole values

def _find(directory, namespace, name):
    """The object of namespace/name and its namespace directory, or (None, None): looked up in the index of the
    scan, never joined into a path."""
    root = _root(directory)
    if root not in _INDEX:
        parse(directory)
    return _objects.find(_INDEX.get(root), root, namespace, name, 'ConfigMap', MAX_FILE_BYTES)


def detail_of(directory, namespace, name, reveal=False):
    """The record of one config map with its values whole (up to VALUE_MAX): {'namespace', 'name', 'raw', '_detail'},
    or None when the gather has no such config map. The values under credential-like keys are masked unless reveal
    is True - the page's explicit Reveal."""
    if not isinstance(namespace, str) or not isinstance(name, str) or not namespace or not name:
        return None
    obj, ns_dir = _find(directory, namespace, name)
    if obj is None:
        return None
    record = _record(obj, detail.namespace_events(directory, ns_dir), collection_time(directory), reveal=reveal, limit=VALUE_MAX)
    record.update({'namespace': namespace, 'name': name})
    return record
