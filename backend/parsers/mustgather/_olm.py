"""The Operator Lifecycle Manager objects of a must-gather - ClusterServiceVersions, Subscriptions - read the same
way (parsers/mustgather/clusterserviceversion.py, subscription.py). For a plural, per namespace, in the order of
_objects.candidates (the first copy of a name wins):

    namespaces/<ns>/operators.coreos.com/<plural>.yaml        a list
    namespaces/<ns>/operators.coreos.com/<plural>/*.yaml      one object per file (what must-gather writes)
    namespaces/<ns>/<plural>/*.yaml                           one object per file

Every file is read through _objects.load: only inside the gather (a symlink out of it is refused), at most
MAX_FILE_BYTES. The result has the shape of the other workload parsers: {namespace directory: {name: object}}, only
the namespaces that hold one, and `_unreadable` (the files that could not be read) when there is one."""
import os

from parsers.mustgather import _objects, detail
from parsers.mustgather._common import collection_time, unreadable

GROUP = 'operators.coreos.com'
MAX_FILE_BYTES = _objects.MAX_FILE_BYTES
text = _objects.text


def looked(plural):
    return _objects.looked(plural, GROUP)


def read(directory, plural, kind, what):
    """{namespace: {name: object}}. Each object carries `_age_seconds` and `_detail` (detail.generic_detail: the
    conditions, the object's events, the field ownership); what: 'the subscription'."""
    root = _objects.root_of(directory)
    gather = collection_time(directory)
    result, events = {}, {}
    for ns_dir, path in _objects.candidates(root, plural, GROUP):
        try:
            items = _objects.load(root, path, kind, MAX_FILE_BYTES)
        except _objects.Refused as e:
            result.setdefault('_unreadable', []).append({'file': os.path.relpath(path, root), 'reason': str(e), 'error': str(e)})
            continue
        except Exception as e:  # noqa: BLE001 - a readable reason in the Findings, never the raw exception
            result.setdefault('_unreadable', []).append(unreadable(path, e, root))
            continue
        for obj in items:
            meta = obj.get('metadata') if isinstance(obj.get('metadata'), dict) else {}
            name = text(meta.get('name'))
            if not name or name in result.get(ns_dir, {}):
                continue
            obj['metadata'] = meta
            for key in ('spec', 'status'):   # a null or odd spec / status reads as an empty one
                if not isinstance(obj.get(key), dict):
                    obj[key] = {}
            obj.setdefault('kind', kind)
            if ns_dir not in events:   # the namespace's events, read once
                events[ns_dir] = detail.namespace_events(directory, ns_dir)
            age = detail.seconds_before(meta.get('creationTimestamp'), gather)
            obj['_age_seconds'] = age if age is not None else 0
            obj['_detail'] = detail.generic_detail(obj, events[ns_dir], gather, what)
            result.setdefault(ns_dir, {})[name] = obj
    return result


def objects(result):
    """(namespace, name, object) of every object of a read() result."""
    for ns in sorted(k for k in result if not k.startswith('_')):
        items = result[ns]
        if not isinstance(items, dict):
            continue
        for name in sorted(items):
            if isinstance(items[name], dict):
                yield ns, name, items[name]
