"""The kinds of a must-gather that share one page (templates/tabs/_kinds.html): a list on the shared table and a
detail on the shared detail page, both drawn from what the parser says - Services, Routes, Ingresses, volumes and
their claims, storage classes, Jobs, CronJobs and the Operator Lifecycle Manager's objects.

Reading. For a plural of an API group's directory, in this order (the first copy of a name wins):

    namespaces/<ns>/<group>/<plural>.yaml              a list (`oc adm inspect`)
    namespaces/<ns>/<group>/<plural>/*.yaml            one object per file
    namespaces/<ns>/<plural>/*.yaml                    one object per file
    cluster-scoped-resources/<group>/<plural>.yaml     a cluster-scoped kind: a list
    cluster-scoped-resources/<group>/<plural>/*.yaml   a cluster-scoped kind: one object per file

Every file is read through _objects.load: only inside the gather (a symlink out of it is refused), at most
MAX_FILE_BYTES. read() returns {namespace directory: {name: object}} ('' is the one "namespace" of a cluster-scoped
kind), only the namespaces that hold one, and `_unreadable` (the files that could not be read) when there is one.

The page. A parser hands the template its read() result with, per object:

    _row     {column key: text}                 the list's cells (the columns: page()'s)
    _sort    {column key: number}               optional: what a column sorts by when it is not its text
    _state   {'kind', 'text', 'why'}            the status badge: the one verdict of the list, the detail, the Findings
    _detail  detail.generic_detail() plus 'summary' ([[label, value]]), 'tables' ([table()]), 'actions'

and `_page` (page()): the kind, the columns and the words of the page. A value of a summary or a table cell is text,
or link() / badge() / chips() / lines() - the shared detail's pieces, named, never markup.

The page's pieces themselves (page, link, badge, chips, lines, table, judge ...) live in parsers/_kinds.py, which
reads no report; they are imported here so a kind's parser has one module to ask."""
import glob
import os

from parsers.findings import finding, no_data, sort_findings
# the page's pieces, shared with the sosreport's pages on the same template: this module's users find them here
from parsers._kinds import ROWS_MAX, RANK, page, facet_options, link, badge, chips, lines, table, judge, plural_s, yes_no  # noqa: F401
from parsers.mustgather import _objects, detail
from parsers.mustgather._common import collection_time, unreadable, unreadable_finding
from parsers import reportfs

MAX_FILE_BYTES = _objects.MAX_FILE_BYTES
text = _objects.text


def looked(plural, group, cluster=False):
    """Where read() looks, for the Findings of a gather that holds none."""
    if cluster:
        return [f'cluster-scoped-resources/{group}/{plural}/*.yaml', f'cluster-scoped-resources/{group}/{plural}.yaml']
    return _objects.looked(plural, group)


def _cluster_candidates(root, plural, group):
    base = os.path.join(root, 'cluster-scoped-resources', group)
    files = [os.path.join(base, plural + '.yaml')] + sorted(reportfs.glob(os.path.join(glob.escape(base), plural, '*.yaml')))
    for path in files:
        if reportfs.isfile(path):
            yield '', path


def read(directory, plural, kind, what, group, cluster=False, details=True):
    """{namespace: {name: object}}. Each object carries `_age_seconds` and, with details, `_detail`
    (detail.generic_detail: the conditions, the object's events, the field ownership); what: 'the service'.
    details=False is the cheap read of a kind another kind's page looks things up in."""
    root = _objects.root_of(directory)
    gather = collection_time(directory)
    result, events = {}, {}
    for ns_dir, path in (_cluster_candidates(root, plural, group) if cluster else _objects.candidates(root, plural, group)):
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
            if details:
                if ns_dir not in events:   # the namespace's events, read once (a cluster-scoped kind has none listed)
                    events[ns_dir] = detail.namespace_events(directory, ns_dir) if ns_dir else []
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


def namespace_in_gather(directory, namespace):
    """Whether the gather holds a directory of this namespace at all (what is not there cannot be judged missing)."""
    return bool(namespace) and reportfs.isdir(os.path.join(_objects.root_of(directory), 'namespaces', namespace))


# ---------------------------------------------------------------- the page's pieces

def age_of(obj):
    return (obj.get('_detail') or {}).get('age') or '-'


def findings_for(result, tab, sub_tab, plural, none, good, extra=None):
    """The page's Findings: a line per object whose state is bad or warn (linked to the page searched for it), the
    parser's own lines (extra), the unreadable files; without any object the one way to say so (none: no_data's
    arguments); GOOD (good(total) -> title) only when there are objects and nothing is wrong."""
    out = list(extra or [])
    bf = unreadable_finding(result.get('_unreadable') or [], plural)
    if bf:
        out.append(bf)
    total = 0
    for ns, name, obj in objects(result):
        total += 1
        state = obj.get('_state') or {}
        if state.get('kind') in ('bad', 'warn'):
            out.append(finding(state['kind'], f"{ns + '/' if ns else ''}{name}: {state['text']}", state.get('why') or '', tab=tab, sub_tab=sub_tab, query=name, count=2 if state['kind'] == 'bad' else 1))
    if not total:
        out.append(no_data(*none))
    elif not any(f['severity'] in ('bad', 'warn') for f in out):
        out.append(finding('good', good(total)))
    return sort_findings(out)


def finish(result, the_page, directory, none, good, extra=None, findings=None):
    """The end of a parser's parse(): the page's description into the result, its Findings remembered for findings().
    findings: the page's own list, when a line per flagged object is not what it says (a page of checks)."""
    from parsers.findings import remember
    from parsers.mustgather._common import resolve_data_dir
    result['_page'] = the_page
    remember((the_page['sub_tab'], resolve_data_dir(directory)), findings if findings is not None else findings_for(result, the_page['tab'], the_page['sub_tab'], the_page['plural'], none, good, extra))
    return result


def recalled(the_page, directory, parse, none):
    """A parser's findings(): the list parse() remembered, or the one way to say the gather holds nothing of this."""
    from parsers.findings import recall
    from parsers.mustgather._common import resolve_data_dir
    return recall((the_page['sub_tab'], resolve_data_dir(directory)), lambda: parse(directory)) or [no_data(*none)]


def namespace_pods(directory, ns_dir):
    """What other kinds' pages need of a namespace's pods: ([{'name', 'labels', 'claims'}], how many manifests were
    not read). At most _objects.PODS_SCANNED_MAX manifests, by name; a manifest that cannot be read is skipped (the
    Pods page says so)."""
    root = _objects.root_of(directory)
    base = os.path.join(root, 'namespaces', ns_dir)
    paths = sorted(reportfs.glob(os.path.join(glob.escape(base), 'pods', '*', '*.yaml')), key=os.path.basename)
    pods = []
    for path in paths[:_objects.PODS_SCANNED_MAX]:
        try:
            items = _objects.load(root, path, 'Pod', MAX_FILE_BYTES)
        except Exception:  # noqa: BLE001 - missing, refused or unreadable
            continue
        for obj in items:
            meta = obj.get('metadata') if isinstance(obj.get('metadata'), dict) else {}
            spec = obj.get('spec') if isinstance(obj.get('spec'), dict) else {}
            claims = [text(v['persistentVolumeClaim'].get('claimName')) for v in spec.get('volumes') or []
                      if isinstance(v, dict) and isinstance(v.get('persistentVolumeClaim'), dict) and v['persistentVolumeClaim'].get('claimName')]
            labels = meta.get('labels') if isinstance(meta.get('labels'), dict) else {}
            pods.append({'name': os.path.basename(path)[:-len('.yaml')], 'labels': {text(k): text(v) for k, v in labels.items()}, 'claims': claims})
    return pods, max(0, len(paths) - _objects.PODS_SCANNED_MAX)


def selects(selector, labels):
    """Whether a map selector (a Service's) matches a pod's labels."""
    return bool(selector) and all(labels.get(text(k)) == text(v) for k, v in selector.items())


def selector_text(selector):
    return ', '.join(f"{k}={v}" for k, v in sorted((selector or {}).items())) if isinstance(selector, dict) else ''


def before(iso, gather):
    """'20 min before the gather' for a timestamp, '' when unknown."""
    return detail.relative(iso, gather) if iso else ''


