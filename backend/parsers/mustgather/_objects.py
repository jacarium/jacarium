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


def looked(plural):
    """Where the scan looks, for the Findings of a gather that holds none."""
    return [f'namespaces/*/core/{plural}.yaml', f'namespaces/*/core/{plural}/*.yaml', f'namespaces/*/{plural}/*.yaml']


def text(value):
    return value if isinstance(value, str) else ('' if value is None else str(value))


def base64_size(value):
    """The decoded size of a base64 value, from its length (the value itself is not decoded)."""
    s = ''.join(text(value).split())
    return max(0, len(s) * 3 // 4 - (2 if s.endswith('==') else 1 if s.endswith('=') else 0))


def cut(value, limit):
    return (value[:limit], True) if len(value) > limit else (value, False)


def candidates(root, plural):
    """(namespace directory name, file) of every file that may hold the objects, the list form first."""
    ns_root = os.path.join(root, 'namespaces')
    try:
        namespaces = sorted(os.listdir(ns_root))
    except OSError:
        return
    for ns in namespaces:
        base = os.path.join(ns_root, ns)
        if not os.path.isdir(base):
            continue
        files = [os.path.join(base, 'core', plural + '.yaml')]
        files += sorted(glob.glob(os.path.join(glob.escape(base), 'core', plural, '*.yaml')))
        files += sorted(glob.glob(os.path.join(glob.escape(base), plural, '*.yaml')))
        for path in files:
            if os.path.isfile(path):
                yield ns, path


def load(root, path, kind, max_bytes, keep=False):
    """The objects of one file. Raises Refused (outside the gather, too large) or what the read / YAML raised."""
    if not inside(root, path):
        raise Refused('a link out of the must-gather, not followed')
    st = os.stat(path)
    if st.st_size > max_bytes:
        raise Refused(f"{detail.human_bytes(st.st_size)}, over the {detail.human_bytes(max_bytes)} read limit")
    key = (path, st.st_mtime, st.st_size, kind)
    if key in _FILES:
        return _FILES[key]
    with open(path, 'r', encoding='utf-8', errors='replace') as f:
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
