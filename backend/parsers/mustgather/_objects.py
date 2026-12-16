"""The namespaced objects a must-gather keeps as files of their own kind - ConfigMaps, Secrets - read the same way
(parsers/mustgather/configmap.py, secret.py). For a plural (`configmaps`, `secrets`), per namespace, in this order
(the first copy of a namespace/name wins, the later ones are counted as duplicates):

    namespaces/<ns>/core/<plural>.yaml        a list (`oc adm inspect`)
    namespaces/<ns>/core/<plural>/*.yaml      one object per file
    namespaces/<ns>/<plural>/*.yaml           one object per file

Every file is read only when it resolves inside the gather (a symlink out of it is refused) and is at most the
caller's size limit. An object is found again (for a Reveal) through the index the scan wrote: the caller's strings
are looked up, never joined into a path.
"""
import glob
import os

from parsers.mustgather._common import collection_time, list_items, resolve_data_dir, safe_load, unreadable
from parsers.mustgather import detail
from parsers import reportfs

MAX_FILE_BYTES = 64 * 1024 * 1024     # a list file larger than this is named in the Findings, not parsed

# the items of the files a route read last: (file, mtime, size, kind) -> items
_FILES = {}


class Refused(Exception):
    """A file that is not read: the reason is the text the Findings show."""


def root_of(directory):
    return os.path.realpath(resolve_data_dir(directory))


def inside(root, path):
    real = os.path.realpath(path)
    return real == root or real.startswith(root + os.sep)


def looked(plural, group='core'):
    """Where the scan looks, for the Findings of a gather that holds none. group: the API group's directory (`core`,
    `operators.coreos.com`)."""
    return [f'namespaces/*/{group}/{plural}.yaml', f'namespaces/*/{group}/{plural}/*.yaml', f'namespaces/*/{plural}/*.yaml']


def text(value):
    return value if isinstance(value, str) else ('' if value is None else str(value))


def base64_size(value):
    """The decoded size of a base64 value, from its length (the value itself is not decoded)."""
    s = ''.join(text(value).split())
    return max(0, len(s) * 3 // 4 - (2 if s.endswith('==') else 1 if s.endswith('=') else 0))


def cut(value, limit):
    return (value[:limit], True) if len(value) > limit else (value, False)


def candidates(root, plural, group='core'):
    """(namespace directory name, file) of every file that may hold the objects, the list form first. group: the API
    group's directory under the namespace (`core` for ConfigMaps and Secrets, `operators.coreos.com` for the OLM kinds)."""
    ns_root = os.path.join(root, 'namespaces')
    try:
        namespaces = sorted(reportfs.listdir(ns_root))
    except OSError:
        return
    for ns in namespaces:
        base = os.path.join(ns_root, ns)
        if not reportfs.isdir(base):
            continue
        files = [os.path.join(base, group, plural + '.yaml')]
        files += sorted(reportfs.glob(os.path.join(glob.escape(base), group, plural, '*.yaml')))
        files += sorted(reportfs.glob(os.path.join(glob.escape(base), plural, '*.yaml')))
        for path in files:
            if reportfs.isfile(path):
                yield ns, path


def load(root, path, kind, max_bytes, keep=False):
    """The objects of one file. Raises Refused (outside the gather, too large) or what the read / YAML raised."""
    if not inside(root, path):
        raise Refused('a link out of the must-gather, not followed')
    st = reportfs.stat(path)
    if st.st_size > max_bytes:
        raise Refused(f"{detail.human_bytes(st.st_size)}, over the {detail.human_bytes(max_bytes)} read limit")
    key = (path, st.st_mtime, st.st_size, kind)
    if key in _FILES:
        return _FILES[key]
    with reportfs.open(path, 'r', encoding='utf-8', errors='replace') as f:
        doc = safe_load(f)
    if doc is not None and not isinstance(doc, dict):
        raise ValueError(f'not a {kind} document')
    items = list_items(doc, kind)
    if keep:
        if len(_FILES) >= 4:
            _FILES.clear()
        _FILES[key] = items
    return items


def scan(directory, plural, kind, make_row, max_bytes):
    """Every object once: (root, rows, index, unreadable records, duplicates). make_row(obj, namespace, file relative
    to the gather, gather time, the namespace's events) is the caller's row; index: (namespace, name) -> (file,
    position in the file, namespace directory)."""
    root = root_of(directory)
    gather = collection_time(directory)
    rows, index, broken, duplicates = [], {}, [], 0
    for ns_dir, path in candidates(root, plural):
        try:
            items = load(root, path, kind, max_bytes)
        except Refused as e:
            broken.append({'file': os.path.relpath(path, root), 'reason': str(e), 'error': str(e)})
            continue
        except Exception as e:  # noqa: BLE001 - a readable reason in the Findings, never the raw exception
            broken.append(unreadable(path, e, root))
            continue
        rel = os.path.relpath(path, root)
        events = None
        for i, obj in enumerate(items):
            meta = obj.get('metadata') if isinstance(obj.get('metadata'), dict) else {}
            name = text(meta.get('name'))
            if not name:
                continue
            namespace = text(meta.get('namespace')) or ns_dir
            if (namespace, name) in index:
                duplicates += 1
                continue
            if events is None:   # the namespace's events, read from the directory the file is in (cached per file)
                events = detail.namespace_events(directory, ns_dir)
            index[(namespace, name)] = (path, i, ns_dir)
            rows.append(make_row(obj, namespace, rel, gather, events))
    rows.sort(key=lambda r: (r['namespace'], r['name']))
    return root, rows, index, broken, duplicates


def find(index, root, namespace, name, kind, max_bytes):
    """The object of namespace/name and its namespace directory, or (None, None). Only a path the scan found is
    opened (the namespace's events are read from the directory the file was found in, not from a name the object
    states)."""
    where = (index or {}).get((namespace, name))
    if not where:
        return None, None
    path, i, ns_dir = where
    try:
        items = load(root, path, kind, max_bytes, keep=True)
    except Exception:  # noqa: BLE001 - gone or unreadable since the scan
        return None, None

    def same(obj):
        meta = obj.get('metadata') if isinstance(obj.get('metadata'), dict) else {}
        return text(meta.get('name')) == name

    obj = items[i] if i < len(items) and same(items[i]) else next((o for o in items if same(o)), None)
    return (obj, ns_dir) if obj is not None else (None, None)


def owners(meta):
    return [{'kind': text(o.get('kind')), 'name': text(o.get('name')), 'controller': bool(o.get('controller'))} for o in meta.get('ownerReferences') or [] if isinstance(o, dict) and o.get('name')]


# ---------------------------------------------------------------- "Used by": who reads a config map, a secret

PODS_SCANNED_MAX = 400     # the pod manifests of one namespace read for "Used by" (the record counts the rest)
USERS_MAX = 100            # the users one record lists (its total says the rest)
USES_MAX = 12              # the ways one user reads the object that are listed
# the kinds whose pod template is read, each from its list file (namespaces/<ns>/apps/<plural>.yaml): the order of
# a record's users, the pods after them
WORKLOADS = (('Deployment', 'deployments'), ('StatefulSet', 'statefulsets'), ('DaemonSet', 'daemonsets'), ('ReplicaSet', 'replicasets'))


def namespace_users(root, ns_dir, max_bytes=MAX_FILE_BYTES):
    """Who in one namespace directory of the gather reads which config map and which secret (detail.pod_references:
    volumes, projected volumes, envFrom, env valueFrom, pull secrets): {'users': {(kind, name): [{'kind', 'name',
    'uses'}]}, 'pods_unread': n}, kind 'configmap' or 'secret'. The workloads' pod templates first (a ReplicaSet
    scaled to zero - an old revision - is left out), then the pods by name: at most PODS_SCANNED_MAX manifests, the
    rest counted. The files are read like every object's (inside the gather, at most max_bytes); one that cannot be
    read is its own page's finding, not this section's."""
    base = os.path.join(root, 'namespaces', ns_dir)
    users = {}

    def read(path, kind):
        try:
            return load(root, path, kind, max_bytes)
        except Exception:  # noqa: BLE001 - missing, refused or unreadable: the Pods / the workload's page says so
            return []

    def note(kind, name, spec):
        uses = {}
        for ref_kind, ref_name, how in detail.pod_references(spec):
            uses.setdefault((ref_kind, ref_name), []).append(how)
        for ref, hows in uses.items():
            more = [f'… {len(hows) - USES_MAX} more'] if len(hows) > USES_MAX else []
            users.setdefault(ref, []).append({'kind': kind, 'name': name, 'uses': hows[:USES_MAX] + more})

    for kind, plural in WORKLOADS:
        for obj in read(os.path.join(base, 'apps', plural + '.yaml'), kind):
            spec = obj.get('spec') if isinstance(obj.get('spec'), dict) else {}
            meta = obj.get('metadata') if isinstance(obj.get('metadata'), dict) else {}
            template = spec.get('template') if isinstance(spec.get('template'), dict) else {}
            if meta.get('name') and not (kind == 'ReplicaSet' and spec.get('replicas') == 0):
                note(kind, text(meta['name']), template.get('spec'))
    pods = sorted(reportfs.glob(os.path.join(glob.escape(base), 'pods', '*', '*.yaml')), key=os.path.basename)
    for path in pods[:PODS_SCANNED_MAX]:
        for obj in read(path, 'Pod'):
            note('Pod', os.path.basename(path)[:-len('.yaml')], obj.get('spec'))   # the Pods page's name of it: the file's
    return {'users': users, 'pods_unread': max(0, len(pods) - PODS_SCANNED_MAX)}


def used_by(in_namespace, ns_dir, kind, name):
    """The "Used by" of one object's record, from its namespace's namespace_users(): {'namespace' (the directory:
    the users' pages key them by it), 'items' (at most USERS_MAX), 'total', 'pods_unread'}."""
    found = in_namespace['users'].get((kind, name)) or []
    return {'namespace': ns_dir, 'items': found[:USERS_MAX], 'total': len(found), 'pods_unread': in_namespace['pods_unread']}
