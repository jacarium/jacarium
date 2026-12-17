"""Cluster > Control Plane of a must-gather: etcd, kube-apiserver, kube-controller-manager and kube-scheduler, a row
each on the shared kinds page.

Read, per component (what is not in the gather is said as "not collected", never as healthy):

    cluster-scoped-resources/config.openshift.io/clusteroperators/<name>.yaml     Available, Degraded, Progressing
    cluster-scoped-resources/operator.openshift.io/<plural>/cluster.yaml          latestAvailableRevision, nodeStatuses
    namespaces/<namespace>/pods/<static pod>/<static pod>.yaml                    ready, restarts, the revision label

and for etcd:

    etcd_info/member_list.json, endpoint_health.json, endpoint_status.json, alarm_list.json   (etcdctl -w json)
    namespaces/openshift-etcd/pods/etcd-<node>/etcd/etcd/logs/*.log[.gz]          the warnings of LOG_PATTERNS, counted
    .../logs/rotated/<n>.log.<stamp>[.gz]                                         the earlier files of the same log

The layout was checked against the code that writes it (the same from release-4.14 to main unless said):
  - openshift/must-gather collection-scripts/gather inspects clusteroperators and ns/openshift-etcd with
    --rotated-pod-logs and runs gather_etcd, which writes the four etcd_info files (and object_count.json, not read
    here). A file is created even when its etcdctl call fails: an empty one is "not collected", not a broken file.
  - openshift/oc pkg/cli/admin/inspect: a ClusterOperator is written to .../clusteroperators/<name>.yaml and its
    status.relatedObjects are followed (resource.go) - each of the four operators names its operator.openshift.io
    `cluster` object and its operand namespace there (the operators' manifests/*_clusteroperator.yaml), which is how
    <plural>/cluster.yaml (util.go dirPathForInfo) and the namespace's pods (namespace.go, pod.go) get into a gather.
  - The static pod of a node is <name>-<node> with a `revision` label (the operators' pod.yaml); library-go adds
    <name>-guard-<node> and, on a single node, <name>-startup-monitor-<node>: neither is the component.
  - etcdctl's JSON (openshift/etcd etcdctl/ctlv3/command, api/etcdserverpb/rpc.pb.go) omits what is zero or empty:
    no `leader` is no leader, no `alarms` is no alarm, a member without a `name` has not started.

The database quota is the etcd container's ETCD_QUOTA_BACKEND_BYTES (cluster-etcd-operator pkg/etcdenvvar), else the
dbSizeQuota of the endpoint status (etcd 3.6: openshift/etcd openshift-4.21 on). The defragmentation hint is given
when at least FRAGMENTED_PCT of a file of FRAGMENTED_MIN_BYTES or more is free space (dbSize against dbSizeInUse).

A log pattern is a plain substring, case ignored - the Log Viewer's search - so a link's term finds the lines that
were counted. At most LOG_SCAN_MAX bytes of a member's logs are read; the page says when a log was cut."""
import glob
import json
import os
from datetime import datetime, timedelta
from urllib.parse import quote

from parsers.findings import finding, human_bytes, level, no_data, sort_findings
from parsers.mustgather import _kinds, _objects, detail
from parsers.mustgather._common import collection_time, unreadable, unreadable_finding
from parsers import reportfs

TAB, SUB = 'system', 'controlplane'
# name (the ClusterOperator's), namespace, static pod prefix, the operator object's plural and kind
COMPONENTS = (
    ('etcd', 'openshift-etcd', 'etcd-', 'etcds', 'Etcd'),
    ('kube-apiserver', 'openshift-kube-apiserver', 'kube-apiserver-', 'kubeapiservers', 'KubeAPIServer'),
    ('kube-controller-manager', 'openshift-kube-controller-manager', 'kube-controller-manager-', 'kubecontrollermanagers', 'KubeControllerManager'),
    ('kube-scheduler', 'openshift-kube-scheduler', 'openshift-kube-scheduler-', 'kubeschedulers', 'KubeScheduler'),
)
ETCD_NS = 'openshift-etcd'
ETCD_INFO = ('member_list', 'endpoint_health', 'endpoint_status', 'alarm_list')
# key, the table's label, the substring counted, severity, what a line is called in the Findings
LOG_PATTERNS = (
    ('slow', 'Slow request', 'apply request took too long', 'warn', 'slow etcd request'),
    ('fsync', 'Slow disk sync', 'slow fdatasync', 'warn', 'slow etcd disk sync'),
    ('heartbeat', 'Late heartbeat', 'failed to send out heartbeat', 'warn', 'late etcd heartbeat'),
    ('leader', 'Leader changed', 'leader changed', 'warn', 'etcd leader-changed error'),
    ('lost', 'Leader lost', 'lost leader', 'warn', 'etcd lost-leader message'),
    ('space', 'Database space exceeded', 'database space exceeded', 'bad', 'etcd space-exceeded error'),
    ('clock', 'Clock drift', 'clock drift', 'warn', 'etcd clock drift warning'),
)
SLOW_FLOOR = 10                           # fewer slow requests than this in a member's logs: listed, not a warning
LOG_SCAN_MAX = 512 * 1024 * 1024          # bytes of one member's logs that are read
CHUNK = 4 * 1024 * 1024
TERMS = tuple((p[0], p[2].encode()) for p in LOG_PATTERNS)
QUOTA_WARN, QUOTA_BAD = 80, 95            # the database against its quota, percent
FRAGMENTED_PCT, FRAGMENTED_MIN_BYTES = 45, 100 * 1024 * 1024
RESTARTS_WARN = 5                         # as Workloads > Pod
ALARMS = {1: 'NOSPACE', 2: 'CORRUPT'}
ALARM_WHY = {'NOSPACE': 'etcd accepts only reads and deletes until space is freed and the alarm is disarmed.',
             'CORRUPT': 'The member reported data corruption.'}
LOOKED = ['cluster-scoped-resources/config.openshift.io/clusteroperators', 'cluster-scoped-resources/operator.openshift.io', 'namespaces/openshift-etcd/pods', 'etcd_info']
NONE = ('No control plane data in this must-gather', LOOKED, 'a trimmed gather')
PAGE = _kinds.page(TAB, SUB, 'Control plane component', 'control plane components', [
    ('operator', 'Operator', 'narrow', 1), ('revision', 'Revision', 'narrow', 2), ('pods', 'Pods ready', 'narrow', 1),
    ('restarts', 'Restarts', 'num', 2, 'num'), ('warnings', 'Log warnings', 'num', 1, 'num')], namespaced=False, name='Component')
text = _kinds.text


def _d(value):
    return value if isinstance(value, dict) else {}


def _int(value):
    try:
        return int(value)
    except (TypeError, ValueError):
        return 0


def _cond(obj, kind):
    for c in _d(obj.get('status')).get('conditions') or []:
        if isinstance(c, dict) and c.get('type') == kind:
            return c
    return {}


def _size(value):
    return value if isinstance(value, int) and not isinstance(value, bool) else None


def _short(message, limit=200):
    line = text(message).strip().split('\n')[0]
    return line[:limit] + ('…' if len(line) > limit else '')


def _cluster_objects(directory, plural, kind, group):
    """({name: object}, the files that could not be read)."""
    got = _kinds.read(directory, plural, kind, '', group, cluster=True, details=False)
    return got.get('') or {}, got.get('_unreadable') or []


def log_link(pods, term='', span=None):
    """The Log Viewer's cross-link to the etcd container of these pods, searched for term; span: (first, last) time of
    the lines the link is for - the viewer opens the logs at that window (to the second, the end exclusive), so the
    link lands on the messages instead of the whole log."""
    return 'sources=' + quote(','.join(f'{ETCD_NS}/{p}/etcd' for p in pods), safe='') + _window(span) + (('&q=' + quote(term, safe='')) if term else '')


def _window(span):
    try:
        first, last = (datetime.fromisoformat(t).replace(microsecond=0) for t in span)
    except (TypeError, ValueError):
        return ''
    return f"&from={min(first, last).isoformat()}&to={(max(first, last) + timedelta(seconds=1)).isoformat()}"


def span_text(span):
    """A span in words, for a link's title."""
    return f"{span[0][:19].replace('T', ' ')} to {span[1][:19].replace('T', ' ')}" if span else ''


def span_of(spans):
    """The span that holds every one of these (first, last) spans; None for none."""
    spans = [x for x in spans if x]
    return (min(a for a, _b in spans), max(b for _a, b in spans)) if spans else None


def _line_time(lv, block, pos):
    """The time of the line that holds block[pos], as the Log Viewer's Timestamp column shows that line (ISO, no
    zone); '' when the line states none."""
    start = block.rfind(b'\n', 0, pos) + 1
    end = block.find(b'\n', pos)
    line = block[start:end if end >= 0 else len(block)][:8192].decode('utf-8', 'ignore').rstrip('\r')
    try:
        row = lv._row(line, {'type': 'container', 'kind': 'current', 'namespace': ETCD_NS, 'pod': '', 'container': 'etcd'}, None)
    except Exception:  # noqa: BLE001 - a line whose time cannot be read gives no window: the link then searches the whole log
        return ''
    return (row or {}).get('timestamp_obj') or ''


# ---------------------------------------------------------------- reading

def static_pods(directory, namespace, prefix):
    """({pod name: object} of a component's static pods, the files that could not be read). A static pod is
    <prefix><its node>; the guard pod (<prefix>guard-<node>) and the startup monitor (<prefix>startup-monitor-<node>)
    that library-go runs beside it are not."""
    root = _objects.root_of(directory)
    base = os.path.join(glob.escape(root), 'namespaces', namespace, 'pods')
    pods, broken = {}, []
    for path in sorted(reportfs.glob(os.path.join(base, glob.escape(prefix) + '*', '*.yaml'))):
        name = os.path.basename(path)[:-len('.yaml')]
        if name.startswith((prefix + 'guard-', prefix + 'startup-monitor-')) or os.path.basename(os.path.dirname(path)) != name:
            continue
        try:
            items = _objects.load(root, path, 'Pod', _objects.MAX_FILE_BYTES)
        except _objects.Refused as e:
            broken.append({'file': os.path.relpath(path, root), 'reason': str(e), 'error': str(e)})
            continue
        except Exception as e:  # noqa: BLE001 - a readable reason in the Findings
            broken.append(unreadable(path, e, root))
            continue
        node = text(_d(items[0].get('spec')).get('nodeName')) if items else ''
        if items and (not node or name == prefix + node):      # the mirror pod of a static pod is named after its node
            pods[name] = items[0]
    return pods, broken


def etcd_info(directory):
    """({file key: document} of etcd_info/*.json, the files that could not be read). A key is absent when its file is,
    or is empty: gather_etcd redirects each etcdctl call into its file, so a call that failed leaves an empty one."""
    root = _objects.root_of(directory)
    out, broken = {}, []
    for key in ETCD_INFO:
        path = os.path.join(root, 'etcd_info', key + '.json')
        if not reportfs.isfile(path):
            continue
        try:
            if not _objects.inside(root, path):
                raise _objects.Refused('a link out of the must-gather, not followed')
            if reportfs.getsize(path) > _objects.MAX_FILE_BYTES:
                raise _objects.Refused('over the read limit')
            with reportfs.open(path, 'r', encoding='utf-8', errors='replace') as f:
                body = f.read()
            if body.strip():
                out[key] = json.loads(body)
        except _objects.Refused as e:
            broken.append({'file': os.path.relpath(path, root), 'reason': str(e), 'error': str(e)})
        except ValueError:
            broken.append({'file': os.path.relpath(path, root), 'reason': 'not valid JSON', 'error': 'not valid JSON'})
        except Exception as e:  # noqa: BLE001
            broken.append(unreadable(path, e, root))
    return out, broken


def members_of(info):
    """The etcd members, from the member list joined with each endpoint's health and status:
    [{'name', 'id', 'endpoint', 'learner', 'health' (True / False / None), 'took', 'error', 'leader', 'has_leader',
      'db', 'in_use', 'quota', 'version', 'term', 'index', 'errors'}] and the alarms [(member name, alarm)]."""
    members, by_id, by_url = [], {}, {}
    listed = _d(info.get('member_list')).get('members')
    for m in listed if isinstance(listed, list) else []:
        if not isinstance(m, dict):
            continue
        urls = [text(u) for u in m.get('clientURLs') or []]
        rec = {'name': text(m.get('name')), 'id': m.get('ID'), 'endpoint': urls[0] if urls else '', 'learner': bool(m.get('isLearner')), 'health': None, 'took': '', 'error': '',
               'leader': False, 'has_leader': None, 'db': None, 'in_use': None, 'quota': None, 'version': '', 'term': None, 'index': None, 'errors': [], 'started': bool(m.get('name'))}
        members.append(rec)
        by_id[m.get('ID')] = rec
        for u in urls:
            by_url[u] = rec

    def member_for(endpoint, member_id=None):
        rec = by_id.get(member_id) if member_id is not None else None
        rec = rec or by_url.get(endpoint)
        if rec is None:      # an endpoint the member list does not name (or no member list)
            rec = {'name': '', 'id': member_id, 'endpoint': endpoint, 'learner': False, 'health': None, 'took': '', 'error': '', 'leader': False, 'has_leader': None,
                   'db': None, 'in_use': None, 'quota': None, 'version': '', 'term': None, 'index': None, 'errors': [], 'started': True}
            members.append(rec)
            by_url[endpoint] = rec
            if member_id is not None:
                by_id[member_id] = rec
        return rec

    status = info.get('endpoint_status')
    for s in status if isinstance(status, list) else []:
        st = _d(_d(s).get('Status'))
        if not st:
            continue
        member_id = _d(st.get('header')).get('member_id')
        rec = member_for(text(_d(s).get('Endpoint')), member_id)
        rec.update(endpoint=rec['endpoint'] or text(s.get('Endpoint')), db=_size(st.get('dbSize')), in_use=_size(st.get('dbSizeInUse')), quota=_size(st.get('dbSizeQuota')), version=text(st.get('version')),
                   learner=rec['learner'] or st.get('isLearner') is True,
                   term=st.get('raftTerm'), index=st.get('raftIndex'), errors=[text(e) for e in st.get('errors') or []],
                   has_leader=bool(st.get('leader')), leader=bool(st.get('leader')) and st.get('leader') == member_id)
    health = info.get('endpoint_health')
    for h in health if isinstance(health, list) else []:
        if not isinstance(h, dict):
            continue
        rec = member_for(text(h.get('endpoint')))
        rec.update(health=h.get('health') is True, took=text(h.get('took')), error=text(h.get('error')))
    alarms = []
    listed = _d(info.get('alarm_list')).get('alarms')
    for a in listed if isinstance(listed, list) else []:
        if isinstance(a, dict):
            kind = a.get('alarm')
            who = by_id.get(a.get('memberID')) or {}
            alarms.append((who.get('name') or text(a.get('memberID')), ALARMS.get(kind, text(kind))))
    for m in members:
        m['label'] = m['name'] or m['endpoint'] or text(m['id'])
    return members, alarms


def quota_of(pods, members=()):
    """The etcd backend quota in bytes: the etcd container's ETCD_QUOTA_BACKEND_BYTES, else the dbSizeQuota a member
    reported in its status (etcd 3.6 and later); None when neither says."""
    for pod in pods.values():
        for c in _d(pod.get('spec')).get('containers') or []:
            if not isinstance(c, dict) or c.get('name') != 'etcd':
                continue
            for e in c.get('env') or []:
                if isinstance(e, dict) and e.get('name') == 'ETCD_QUOTA_BACKEND_BYTES' and _int(e.get('value')) > 0:
                    return _int(e.get('value'))
    return max((m['quota'] for m in members if m.get('quota')), default=None)


def log_counts(directory):
    """{etcd pod: {'counts': {pattern key: lines}, 'spans': {pattern key: (first, last) time of its lines}, 'bytes',
    'cut'}} for every etcd pod directory with an etcd container log: the files the Log Viewer lists for it (current,
    previous, the rotated ones). A pattern is counted once per occurrence, case ignored; its span is the earliest and
    the latest time of the lines that hold it (of each block read, the first and the last such line), as the viewer
    shows them - a pattern whose lines state no time has none."""
    from parsers.mustgather import log_viewer as lv
    root = _objects.root_of(directory)
    out = {}
    for logs in sorted(reportfs.glob(os.path.join(glob.escape(root), 'namespaces', ETCD_NS, 'pods', 'etcd-*', 'etcd', 'etcd', 'logs'))):
        pod = os.path.basename(os.path.dirname(os.path.dirname(os.path.dirname(logs))))
        if pod.startswith('etcd-guard-'):
            continue
        rec = {'counts': {p[0]: 0 for p in LOG_PATTERNS}, 'spans': {}, 'bytes': 0, 'cut': False}
        names = [path for _kind, path in lv.container_logs(logs)]
        for path in names:
            if not _objects.inside(root, path):
                continue
            try:
                with lv._open(path) as f:
                    while True:
                        if rec['bytes'] >= LOG_SCAN_MAX:
                            rec['cut'] = True
                            break
                        block = f.read(CHUNK)
                        if not block:
                            break
                        block += f.readline()      # to the end of the line: a pattern is never split
                        rec['bytes'] += len(block)
                        low = block.lower()
                        for key, term in TERMS:
                            n = low.count(term)
                            if not n:
                                continue
                            rec['counts'][key] += n
                            times = [t for t in {_line_time(lv, block, low.find(term)), _line_time(lv, block, low.rfind(term))} if t]
                            if times:
                                had = rec['spans'].get(key)
                                rec['spans'][key] = (min(times + [had[0]] if had else times), max(times + [had[1]] if had else times))
            except Exception:  # noqa: BLE001 - a log that cannot be read (a broken .gz) is counted as far as it was read
                continue
        if names:
            out[pod] = rec
    return out


# ---------------------------------------------------------------- judging

def _problem(severity, badge, title, why='', **link):
    return {'severity': severity, 'badge': badge, 'title': title, 'why': why, 'link': link}


def operator_problems(name, operator):
    out = []
    deg, avail, prog = _cond(operator, 'Degraded'), _cond(operator, 'Available'), _cond(operator, 'Progressing')
    if deg.get('status') == 'True':
        out.append(_problem('bad', 'Degraded', f'{name} operator is Degraded', _short(deg.get('message') or deg.get('reason'))))
    if avail.get('status') == 'False':
        out.append(_problem('bad', 'Unavailable', f'{name} operator is Unavailable', _short(avail.get('message') or avail.get('reason'))))
    if prog.get('status') == 'True':
        out.append(_problem('warn', 'Progressing', f'{name} operator is Progressing', _short(prog.get('message') or prog.get('reason'))))
    return out


def operator_word(operator):
    if operator is None:
        return 'not collected'
    if _cond(operator, 'Degraded').get('status') == 'True':
        return 'Degraded'
    if _cond(operator, 'Available').get('status') == 'False':
        return 'Unavailable'
    if _cond(operator, 'Progressing').get('status') == 'True':
        return 'Progressing'
    return 'Available' if _cond(operator, 'Available').get('status') == 'True' else 'Unknown'


def revisions_of(config, pods):
    """({node: {'current', 'target', 'failed', 'errors'}}, the latest revision or None, where it was read: 'operator',
    'pods' (the static pods' revision label) or '')."""
    status = _d(_d(config).get('status'))
    nodes = {}
    for n in status.get('nodeStatuses') or []:
        if isinstance(n, dict) and n.get('nodeName'):
            nodes[text(n['nodeName'])] = {'current': _int(n.get('currentRevision')), 'target': _int(n.get('targetRevision')), 'failed': _int(n.get('lastFailedRevision')),
                                          'errors': [text(e) for e in n.get('lastFailedRevisionErrors') or []]}
    if nodes:
        return nodes, _int(status.get('latestAvailableRevision')) or None, 'operator'
    for pod in pods.values():
        node = text(_d(pod.get('spec')).get('nodeName'))
        label = _d(_d(pod.get('metadata')).get('labels')).get('revision')
        if node and label is not None and _int(label) > 0:
            nodes[node] = {'current': _int(label), 'target': 0, 'failed': 0, 'errors': []}
    return nodes, None, 'pods' if nodes else ''


def revision_problems(name, nodes, latest):
    out = []
    for node, r in sorted(nodes.items()):
        if r['failed'] and r['failed'] > r['current']:
            out.append(_problem('warn', 'Revision failed', f"{name} revision {r['failed']} failed on {node}", _short(r['errors'][0]) if r['errors'] else ''))
    current = {r['current'] for r in nodes.values()}
    if len(current) > 1 or (latest and current and current != {latest}):
        out.append(_problem('warn', 'Revisions differ', f'{name} revisions differ across nodes',
                            ', '.join(f"{node} {r['current']}" for node, r in sorted(nodes.items())) + (f'. Latest is {latest}.' if latest else '.')))
    return out


def pod_problems(namespace, pods):
    out = []
    for name, pod in sorted(pods.items()):
        badge = detail.pod_badge(pod)
        restarts = detail.pod_state(pod)[1]
        link = {'tab': 'workloads', 'sub_tab': 'pod', 'query': f'detail={namespace}/{name}'}
        if badge['kind'] in ('bad', 'warn'):
            out.append(_problem(badge['kind'], 'Pod not ready', f"{name} is {badge['text']}", _kinds.plural_s(restarts, 'restart') + '.' if restarts else '', **link))
        elif restarts >= RESTARTS_WARN:
            out.append(_problem('warn', 'Pod restarting', f'{name} restarted {restarts} times', '', **link))
    return out


def etcd_problems(members, alarms, quota, logs):
    out = []
    for m in members:
        if m['health'] is False:
            out.append(_problem('bad', 'Member unhealthy', f"etcd member {m['label']} is unhealthy", _short(m['error'])))
        elif not m['started']:
            out.append(_problem('warn', 'Member not started', 'An etcd member has not started', m['endpoint'] or text(m['id'])))
        elif m['learner']:
            out.append(_problem('info', 'Learner', f"etcd member {m['label']} is a learner", 'It does not vote yet.'))
    if any(m['has_leader'] is False for m in members):
        out.append(_problem('bad', 'No leader', 'etcd has no leader', ', '.join(m['label'] for m in members if m['has_leader'] is False) + ' reported no leader.'))
    for who, alarm in alarms:
        out.append(_problem('bad', f'Alarm {alarm}', f'etcd alarm {alarm} on {who}', ALARM_WHY.get(alarm, '')))
    sized = [m for m in members if m['db']]
    if sized:
        big = max(sized, key=lambda m: m['db'])
        if quota:
            pct = 100.0 * big['db'] / quota
            role = level(pct, warn=QUOTA_WARN, bad=QUOTA_BAD)
            if role in ('warn', 'bad'):
                out.append(_problem(role, 'Database near quota', f'etcd database at {pct:.0f}% of its quota', f"{human_bytes(big['db'])} of {human_bytes(quota)} on {big['label']}."))
        frag = max(sized, key=lambda m: m['db'] - (m['in_use'] or m['db']))
        free = frag['db'] - (frag['in_use'] or frag['db'])
        if frag['db'] >= FRAGMENTED_MIN_BYTES and 100.0 * free / frag['db'] >= FRAGMENTED_PCT:
            out.append(_problem('info', 'Fragmented', f"etcd database file is {100.0 * free / frag['db']:.0f}% free space", f"Defragmentation would release {human_bytes(free)} on {frag['label']}."))
    for key, _label, term, severity, words in LOG_PATTERNS:
        per = sorted(((rec['counts'][key], pod) for pod, rec in logs.items() if rec['counts'][key]), key=lambda x: (-x[0], x[1]))
        if not per:
            continue
        total = sum(n for n, _pod in per)
        if key == 'slow' and per[0][0] < SLOW_FLOOR:
            severity = 'info'
        out.append(_problem(severity, _label, f'{_kinds.plural_s(total, words)} logged', ', '.join(f'{pod} {n}' for n, pod in per) + '.',
                            tab='log_collection', sub_tab='log_viewer', query=log_link([pod for _n, pod in per], term, span_of(logs[pod].get('spans', {}).get(key) for _n, pod in per)), count=total))
    return out


# ---------------------------------------------------------------- the page

def _pct(part, whole):
    return f'{100.0 * part / whole:.0f}%' if whole else ''


def describe_etcd(d, members, alarms, quota, logs, info):
    """The etcd rows of the Summary, the Members and Log warnings tables, the log action."""
    have_status = 'endpoint_status' in info
    leaders = [m['label'] for m in members if m['leader']]
    sized = [m for m in members if m['db']]
    big = max(sized, key=lambda m: m['db']) if sized else None
    healthy = [m for m in members if m['health'] is True]
    if not members:
        d['summary'].append(['Members', 'not collected'])
    else:
        d['summary'].append(['Members', f'{len(members)}, {len(healthy)} healthy' if 'endpoint_health' in info else f'{len(members)}, health not collected'])
    d['summary'].append(['Leader', (', '.join(leaders) or 'none reported') if have_status else 'not collected'])
    if big:
        d['summary'].append(['Database size', human_bytes(big['db']) + (f", {_pct(big['db'], quota)} of the {human_bytes(quota)} quota" if quota else ', quota not collected')])
        if big['in_use'] is not None:
            d['summary'].append(['In use', f"{human_bytes(big['in_use'])} ({_pct(big['in_use'], big['db'])} of the file)"])
    else:
        d['summary'].append(['Database size', 'not collected'])
    d['summary'].append(['Alarms', (', '.join(f'{alarm} on {who}' for who, alarm in alarms) or 'none') if 'alarm_list' in info else 'not collected'])
    terms = sorted({m['term'] for m in members if m['term'] is not None})
    if terms:
        d['summary'].append(['Raft term', ', '.join(text(t) for t in terms)])

    def role(m):
        return 'learner' if m['learner'] else ('leader' if m['leader'] else ('member' if m['has_leader'] is not None else '-'))

    def health(m):
        if m['health'] is None:
            return '-'
        return _kinds.badge('ok', f"healthy, {m['took']}" if m['took'] else 'healthy') if m['health'] else _kinds.badge('bad', 'unhealthy')
    d['tables'].append(_kinds.table('Members', [('Member', 'text'), ('Endpoint', 'text'), ('Health', 'narrow'), ('Role', 'narrow'), ('Database', 'num'), ('In use', 'num'), ('Raft index', 'num')],
                                    [{'cells': [m['label'], m['endpoint'] or '-', health(m), role(m), human_bytes(m['db']) if m['db'] is not None else '-',
                                                human_bytes(m['in_use']) if m['in_use'] is not None else '-', text(m['index']) if m['index'] is not None else '-'],
                                      'cls': 'ui-row-bad' if m['health'] is False else ''} for m in members],
                                    empty='Member status not collected (etcd_info).'))
    rows = []
    for pod, rec in sorted(logs.items()):
        for key, label, term, severity, _words in LOG_PATTERNS:
            n = rec['counts'][key]
            if n:
                span = rec.get('spans', {}).get(key)
                rows.append({'cells': [pod, label, text(n), _kinds.link('Open logs', 'log_viewer', tab='log_collection', query=log_link([pod], term, span),
                                                                         title='Log Viewer, this member, searched for the message' + (f', {span_text(span)} (its first line to its last)' if span else ''))],
                             'cls': 'ui-row-bad' if severity == 'bad' else ''})
    cut = sorted(pod for pod, rec in logs.items() if rec['cut'])
    empty = 'etcd logs not collected.' if not logs else 'No known warning in the etcd logs.'
    d['tables'].append(_kinds.table('Log warnings', [('Member', 'text'), ('Message', 'text'), ('Lines', 'num'), ('Logs', 'narrow')], rows, empty=empty))
    if cut:
        d['summary'].append(['Logs read', f"first {human_bytes(LOG_SCAN_MAX)} of {', '.join(cut)}"])
    if logs:
        d['actions'].append({'label': 'Open etcd logs', 'tab': 'log_collection', 'sub_tab': 'log_viewer', 'query': log_link(sorted(logs)), 'title': 'Log Viewer with the etcd container logs of every member'})


def component(directory, spec, operator, gather, broken):
    """One component: (its row object, its problems, whether the gather holds anything of it, what it does not hold)."""
    name, namespace, prefix, plural, kind = spec
    configs, bad = _cluster_objects(directory, plural, kind, 'operator.openshift.io')
    config = configs.get('cluster')
    broken += bad
    pods, bad = static_pods(directory, namespace, prefix)
    broken += bad
    obj = dict(operator) if operator is not None else {'metadata': {'name': name}}
    d = detail.generic_detail(obj, [], gather, 'the operator') if operator is not None else {'findings': []}
    obj['_detail'] = d
    nodes, latest, source = revisions_of(config, pods)
    problems = (operator_problems(name, operator) if operator is not None else []) + revision_problems(name, nodes, latest) + pod_problems(namespace, pods)
    ready = sum(1 for p in pods.values() if detail.pod_badge(p)['kind'] == 'ok')
    restarts = sum(detail.pod_state(p)[1] for p in pods.values())
    current = sorted({r['current'] for r in nodes.values()})
    version = next((text(v.get('version')) for v in _d(_d(operator).get('status')).get('versions') or [] if isinstance(v, dict) and v.get('name') == 'operator'), '')
    d['summary'] = [
        ['Operator', operator_word(operator)],
        ['Version', version],
        ['Latest revision', text(latest) if latest else ('not collected' if source != 'operator' else '')],
        ['Node revisions', (', '.join(text(c) for c in current) + (' (from the pod labels)' if source == 'pods' else '')) if current else 'not collected'],
        ['Pods ready', f'{ready} of {len(pods)}' if pods else 'not collected'],
    ]
    by_node = {text(_d(p.get('spec')).get('nodeName')): (pod_name, p) for pod_name, p in pods.items()}
    rows = []
    for node in sorted(set(nodes) | set(by_node)):
        r = nodes.get(node) or {}
        pod_name, pod = by_node.get(node) or ('', None)
        badge = detail.pod_badge(pod) if pod else None
        rows.append({'cells': [node or '-', text(r['current']) if r else '-', text(r['target']) if r.get('target') else '-', text(r['failed']) if r.get('failed') else '-',
                               _kinds.link(pod_name, 'pod', f'{namespace}/{pod_name}', title='Open the Pod') if pod else 'not collected',
                               _kinds.badge(badge['kind'], badge['text']) if badge else '-', text(detail.pod_state(pod)[1]) if pod else '-'],
                     'cls': 'ui-row-bad' if badge and badge['kind'] == 'bad' else ''})
    d['tables'] = [_kinds.table('Nodes', [('Node', 'text'), ('Revision', 'num'), ('Target', 'num'), ('Last failed', 'num'), ('Pod', 'text'), ('Status', 'narrow'), ('Restarts', 'num')], rows,
                                empty='Node revisions and pods not collected.')]
    d['actions'] = [{'label': 'Open pods', 'tab': 'workloads', 'sub_tab': 'pod', 'query': namespace, 'title': f'Workloads > Pod, searched for {namespace}'}] if pods else []
    warnings = None
    have = operator is not None or config is not None or bool(pods)
    missing = [what for what, there in (('operator status', operator is not None), ('node revisions', bool(nodes)), ('pods', bool(pods))) if not there]
    if name == 'etcd':
        info, bad = etcd_info(directory)
        broken += bad
        members, alarms = members_of(info)
        logs = log_counts(directory)
        quota = quota_of(pods, members)
        problems += etcd_problems(members, alarms, quota, logs)
        describe_etcd(d, members, alarms, quota, logs, info)
        warnings = sum(sum(rec['counts'].values()) for rec in logs.values()) if logs else None
        have = have or bool(info) or bool(logs)
        missing += [what for what, there in (('member status', bool(info)), ('logs', bool(logs))) if not there]
    obj['_row'] = {'operator': operator_word(operator), 'revision': ', '.join(text(c) for c in current) or '-', 'pods': f'{ready}/{len(pods)}' if pods else '-',
                   'restarts': text(restarts) if pods else '-', 'warnings': text(warnings) if warnings is not None else '-'}
    obj['_sort'] = {'restarts': restarts if pods else -1, 'warnings': warnings if warnings is not None else -1}
    obj['_titles'] = {'warnings': 'Lines of the known etcd warnings in the members\' logs' if name == 'etcd' else 'Counted for etcd only'}
    if not have:
        obj['_state'] = {'kind': 'muted', 'text': 'Not collected', 'why': 'Nothing of this component is in the must-gather.'}
    else:
        partly = [('info', 'Partly collected', 'Not collected: ' + ', '.join(missing) + '.')] if missing else []      # never Healthy on what is not there
        _kinds.judge(obj, [(p['severity'], p['badge'], p['why'] or p['title']) for p in problems] + partly, ok='Healthy')
    return obj, problems, have, missing


def findings_for(rows, broken):
    out = []
    bf = unreadable_finding(broken, 'control plane')
    if bf:
        out.append(bf)
    judged = [name for name, (_obj, _problems, have, _missing) in rows.items() if have]
    if not judged:
        return sort_findings(out + [no_data(*NONE)])
    for name, (_obj, problems, have, missing) in rows.items():
        for p in problems:
            link = p['link']
            out.append(finding(p['severity'], p['title'], p['why'], tab=link.get('tab'), sub_tab=link.get('sub_tab'), query=link.get('query'), count=link.get('count')))
        if have and missing:
            out.append(finding('info', f"{name}: {', '.join(missing)} not collected"))
    complete = [name for name, (_obj, _problems, have, missing) in rows.items() if have and not missing]
    if complete and not any(f['severity'] in ('bad', 'warn') for f in out):      # what was not collected is never good
        out.append(finding('good', f"{_kinds.plural_s(len(complete), 'control plane component')} without a problem"))
    return sort_findings(out)


def parse(directory):
    gather = collection_time(directory)
    rows = {}
    operators, broken = _cluster_objects(directory, 'clusteroperators', 'ClusterOperator', 'config.openshift.io')
    for spec in COMPONENTS:
        rows[spec[0]] = component(directory, spec, operators.get(spec[0]), gather, broken)
    result = {}
    if any(have for _obj, _problems, have, _missing in rows.values()):
        result[''] = {name: obj for name, (obj, _problems, _have, _missing) in rows.items()}
    if broken:
        result['_unreadable'] = broken
    return _kinds.finish(result, PAGE, directory, NONE, None, findings=findings_for(rows, broken))


def findings(directory):
    return _kinds.recalled(PAGE, directory, parse, NONE)
