"""The Secrets of a must-gather (Workloads > Secret, where the OpenShift console lists them).

Read like the ConfigMaps (_objects.py): namespaces/<ns>/core/secrets.yaml (a SecretList), then
namespaces/<ns>/core/secrets/*.yaml and namespaces/<ns>/secrets/*.yaml (one object per file); the first copy of a
namespace/name wins, the later ones are counted as duplicates; only inside the gather, at most MAX_FILE_BYTES a file.

parse(directory) gives the page what every Workloads page gets - one record per object with the object (`raw`) and
its `_detail` - so a row opens its detail at once from the page's own data. The `_detail` of a row also says who
reads the secret (`used_by`: the namespace's workloads and pods - a volume, a projected volume, envFrom, an env key,
the image pull secret - found by the shared _objects.namespace_users, with the Config Maps' bounds). A Secret is more sensitive than a
ConfigMap, so in that data EVERY value is masked, whatever its key: "•••• (N bytes)" (the audit pages' convention)
with the decoded size, in data and stringData, and the kubectl last-applied-configuration annotation (a copy of the
object) is masked whole. The page's HTML therefore holds key names, sizes and masks only. The AI context
(/get_tab_data) gets ai_context(): the rows without the objects.

What a must-gather holds of a Secret: `oc adm inspect` empties the values before it writes the object (the public
certificate keys excepted), so most keys are there with an empty value. Such a value is "not collected" - said so in
the key list and in the Findings, never shown as a blank or as "0 bytes masked".

The decoded values leave this module only through detail_of(reveal=True), the /mustgather_secret route's explicit
Reveal: a value that decodes to text is the text (up to VALUE_MAX), anything else is its size only.
"""
import base64
import binascii
import json

from parsers.findings import finding, no_data, recall, remember, sort_findings
from parsers.mustgather._common import collection_time, unreadable_finding
from parsers.mustgather import _objects, audit_bodies, detail

MAX_FILE_BYTES = _objects.MAX_FILE_BYTES   # a list file larger than this is named in the Findings, not parsed
VALUE_MAX = 256 * 1024                # the characters of one revealed value (the size says the rest)
ANNOTATION_MAX = 2000                 # the characters of one annotation value in the summary
KEYS_IN_ROW = 60                      # the key names a list row carries (the search reads them)
LAST_APPLIED = 'kubectl.kubernetes.io/last-applied-configuration'
CERT_NOT_AFTER = 'auth.openshift.io/certificate-not-after'   # what Security & Certificates > TLS Secret Expiration lists
SERVICE_ACCOUNT = ('kubernetes.io/service-account.name', 'openshift.io/internal-registry-auth-token.service-account')
LOOKED = _objects.looked('secrets')
NOT_COLLECTED = 'values not collected by must-gather'
# what a row is without its object: the list's columns and the search's key names (the AI context)
ROW_FIELDS = ('namespace', 'name', 'type', 'keys', 'key_names', 'size', 'size_human', 'created', 'age_seconds', 'age', 'immutable', 'collected', 'not_collected', 'service_account', 'certificate', 'file')

# the index of the last gathers parsed: root -> {(namespace, name): (file, position in the file, namespace directory)}
_INDEX = {}
_text = _objects.text


def _maps(obj):
    data = obj.get('data') if isinstance(obj.get('data'), dict) else {}
    plain = obj.get('stringData') if isinstance(obj.get('stringData'), dict) else {}
    return data, plain


def _mask(size):
    return f"{audit_bodies.MASK} ({size} bytes)"


def _decoded(raw):
    """A base64 value as text, or None when it is not text (binary, or not base64 at all)."""
    try:
        blob = base64.b64decode(''.join(raw.split()), validate=True)
        value = blob.decode('utf-8')
    except (binascii.Error, ValueError):
        return None
    return None if any(ord(c) < 32 and c not in '\t\n\r' for c in value) else value


def _lines(value):
    return value.count('\n') + (0 if value.endswith('\n') or not value else 1)


def _view(obj, reveal, limit):
    """(the object as the page may show it, the key records). Every value is masked unless reveal; an empty value is
    'not collected'. A key record says what its value is; the value itself is in the object only, once."""
    data, plain = _maps(obj)
    out = {k: v for k, v in obj.items() if k not in ('data', 'stringData')}
    meta = dict(obj.get('metadata')) if isinstance(obj.get('metadata'), dict) else {}
    annotations = meta.get('annotations')
    if isinstance(annotations, dict):
        shown = {}
        for k, v in annotations.items():
            # the last-applied copy holds the data; a credential-like annotation is masked like anywhere else
            if (k == LAST_APPLIED or audit_bodies.is_credential_key(k)) and not isinstance(v, (dict, list)) and _text(v) and not reveal:
                v = audit_bodies.masked(_text(v).encode('utf-8', 'replace'))
            if isinstance(v, str) and len(v) > limit:
                v = v[:limit] + f"… (cut for the page: {detail.human_bytes(len(v.encode('utf-8', 'replace')))} in the gather)"
            shown[k] = v
        meta['annotations'] = shown
    if 'metadata' in obj:
        out['metadata'] = meta
    keys = []
    for field, source, encoded in (('data', data, True), ('stringData', plain, False)):
        if field in obj:
            out[field] = {}
        for k in sorted(source, key=str):
            raw = _text(source[k])
            size = _objects.base64_size(raw) if encoded else len(raw.encode('utf-8', 'replace'))
            rec = {'key': str(k), 'kind': field, 'size': size, 'size_human': detail.human_bytes(size), 'lines': 0, 'collected': bool(raw.strip()), 'masked': False, 'binary': False, 'truncated': False}
            if not rec['collected']:
                shown = ''   # as the gather has it: emptied by must-gather
            elif not reveal:
                shown, rec['masked'] = _mask(size), True
            else:
                value = _decoded(raw) if encoded else raw
                if value is None:
                    shown, rec['binary'] = f"(binary, {detail.human_bytes(size)})", True
                else:
                    shown, rec['truncated'] = _objects.cut(value, limit)
                    rec['lines'] = _lines(value)
                    if rec['truncated']:
                        shown += f"\n… (cut for the page: {detail.human_bytes(size)} in the gather)"
            out[field][str(k)] = shown
            keys.append(rec)
    return out, keys


def _service_account(meta):
    annotations = meta.get('annotations') if isinstance(meta.get('annotations'), dict) else {}
    return next((_text(annotations[a]) for a in SERVICE_ACCOUNT if annotations.get(a)), '')


def _record(obj, events, gather, reveal=False, limit=VALUE_MAX):
    """What a detail page shows of one secret: 'raw' (the object as the page may show it: every value masked) and
    '_detail' (the shared record of detail.generic_detail - findings, events, field ownership, owner - with the
    keys, the annotations as the summary shows them and the counts)."""
    meta = obj.get('metadata') if isinstance(obj.get('metadata'), dict) else {}
    shown, keys = _view(obj, reveal, limit)
    d = detail.generic_detail(obj, events, gather, 'the secret')
    annotations = {}
    for k, v in ((shown.get('metadata') or {}).get('annotations') or {}).items():
        value = _text(v) if not isinstance(v, (dict, list)) else json.dumps(v)
        annotations[str(k)] = f"({detail.human_bytes(len(value.encode('utf-8', 'replace')))}, in the JSON below)" if len(value) > ANNOTATION_MAX else value
    out = list(d['findings'])
    collected = [k['key'] for k in keys if k['collected']]
    missing = [k['key'] for k in keys if not k['collected']]
    if missing:
        out.append(finding('info', 'Values not collected by must-gather' if not collected else f"{len(missing)} of {len(keys)} values not collected by must-gather",
                           'must-gather empties the values of a secret before it writes it: ' + ', '.join(missing[:8]) + (' …' if len(missing) > 8 else ''), count=len(missing)))
    if not keys:
        out.append(finding('info', 'The secret holds no data', 'no data and no stringData key'))
    cut = [k['key'] for k in keys if k['truncated']]
    if cut:
        out.append(finding('info', f"{len(cut)} value{'s' if len(cut) != 1 else ''} cut for the page", f"the first {detail.human_bytes(limit)} shown: " + ', '.join(cut[:8]) + (' …' if len(cut) > 8 else '')))
    d.update({
        'findings': sort_findings(out), 'keys': keys,
        # 'credential': the values a Reveal would show (every collected one); 'masked': those masked in this record
        'credential': len(collected), 'masked': sum(1 for k in keys if k['masked']), 'not_collected': len(missing), 'cut': len(cut), 'revealed': bool(reveal),
        'annotations': annotations, 'owners': _objects.owners(meta),
    })
    return {'raw': shown, '_detail': d}


def _row(obj, namespace, rel, gather, events):
    meta = obj.get('metadata') if isinstance(obj.get('metadata'), dict) else {}
    annotations = meta.get('annotations') if isinstance(meta.get('annotations'), dict) else {}
    record = _record(obj, events, gather)
    keys = record['_detail']['keys']
    size = sum(k['size'] for k in keys)
    created = _text(meta.get('creationTimestamp'))
    age = detail.seconds_before(created, gather) if created else None
    not_after = _text(annotations.get(CERT_NOT_AFTER))
    row = {
        'namespace': namespace, 'name': _text(meta.get('name')), 'type': _text(obj.get('type')) or 'Opaque',
        'keys': len(keys), 'key_names': [k['key'] for k in keys][:KEYS_IN_ROW],
        'size': size, 'size_human': detail.human_bytes(size),
        'created': created, 'age_seconds': age, 'age': detail.duration(age),
        'immutable': bool(obj.get('immutable')),
        'collected': sum(1 for k in keys if k['collected']), 'not_collected': sum(1 for k in keys if not k['collected']),
        'service_account': _service_account(meta),
        # a certificate the TLS Secret Expiration page lists (it reads the namespaces' list files): linked from the detail
        'certificate': {'not_after': not_after, 'listed': rel.replace('\\', '/').endswith('/core/secrets.yaml')} if not_after else None,
        'file': rel,
    }
    row.update(record)
    return row


def parse(directory):
    root, rows, index, broken, duplicates = _objects.scan(directory, 'secrets', 'Secret', _row, MAX_FILE_BYTES)
    if len(_INDEX) >= 4:
        _INDEX.clear()
    _INDEX[root] = index
    # who reads each secret (the detail's Used by): a namespace's workloads and pods are read once, for its rows.
    # Names and the way of reading only (a volume, envFrom, an env's key name, the pull secret) - never a value
    users = {}
    for r in rows:
        ns_dir = index[(r['namespace'], r['name'])][2]
        if ns_dir not in users:
            users[ns_dir] = _objects.namespace_users(root, ns_dir, MAX_FILE_BYTES)
        r['_detail']['used_by'] = _objects.used_by(users[ns_dir], ns_dir, 'secret', r['name'])
    result = {
        'secrets': rows, 'total': len(rows), 'namespaces': len({r['namespace'] for r in rows}),
        'types': sorted({r['type'] for r in rows}), 'duplicates': duplicates, '_unreadable': broken,
    }
    remember(('secret', root), findings_for(result))
    return result


def ai_context(data):
    """What /get_tab_data hands to the AI context of this tab: the rows as the list shows them - names, types, key
    names, counts, sizes, times - without the objects, so no value of a secret (masked or not) leaves with it."""
    if not isinstance(data, dict):
        return data
    out = {k: v for k, v in data.items() if k != 'secrets'}
    out['secrets'] = [{k: r.get(k) for k in ROW_FIELDS} for r in data.get('secrets') or [] if isinstance(r, dict)]
    return out


def findings(directory):
    # the parser's list, or the one way to say the gather holds nothing of this (never a GOOD without data)
    return recall(('secret', _objects.root_of(directory)), lambda: parse(directory)) or [no_data('No secrets in this must-gather', LOOKED, 'trimmed gather')]


def findings_for(result):
    """The Findings strip: the files that could not be read (warn), how much of the values the gather holds (info),
    the counts by type."""
    out = []
    bf = unreadable_finding(result.get('_unreadable') or [], 'secret')
    if bf:
        out.append(bf)
    rows = result.get('secrets') or []
    if not rows:
        out.append(no_data('No secrets in this must-gather', LOOKED, 'trimmed gather'))
        return sort_findings(out)
    emptied = [r for r in rows if r.get('not_collected')]
    if emptied:
        out.append(finding('info', f"Values of {len(emptied)} secret{'s' if len(emptied) != 1 else ''} not collected by must-gather",
                           'must-gather empties the values of a secret before it writes it; the key names and the metadata are there', count=len(emptied)))
    held = [r for r in rows if r.get('collected')]
    if held:
        out.append(finding('info', f"{len(held)} secret{'s' if len(held) != 1 else ''} with values in the gather",
                           'every value is masked until revealed: ' + ', '.join(f"{r['namespace']}/{r['name']}" for r in held[:5]) + (' …' if len(held) > 5 else ''), count=len(held)))
    n = result.get('namespaces') or 0
    by_type = {}
    for r in rows:
        by_type[r['type']] = by_type.get(r['type'], 0) + 1
    out.append(finding('info', f"{len(rows)} secret{'s' if len(rows) != 1 else ''} in {n} namespace{'s' if n != 1 else ''}", ', '.join(f"{c} {t}" for t, c in sorted(by_type.items(), key=lambda x: (-x[1], x[0]))[:8])))
    return sort_findings(out)


def detail_of(directory, namespace, name, reveal=False):
    """The record of one secret again: {'namespace', 'name', 'raw', '_detail'}, or None when the gather has no such
    secret. Every value is masked unless reveal is True - the page's explicit Reveal - which gives a value that
    decodes to text as the text (up to VALUE_MAX) and anything else as its size."""
    if not isinstance(namespace, str) or not isinstance(name, str) or not namespace or not name:
        return None
    root = _objects.root_of(directory)
    if root not in _INDEX:
        parse(directory)
    obj, ns_dir = _objects.find(_INDEX.get(root), root, namespace, name, 'Secret', MAX_FILE_BYTES)
    if obj is None:
        return None
    record = _record(obj, detail.namespace_events(directory, ns_dir), collection_time(directory), reveal=reveal)
    record.update({'namespace': namespace, 'name': name})
    return record
