"""Workloads > InstallPlan of a must-gather: the OLM InstallPlans per namespace
(namespaces/<ns>/operators.coreos.com/installplans). Flags: an InstallPlan that Failed, and one that waits for a
manual approval. The manifests a plan's steps embed (whole CRDs and CSVs as text) are left out of the page: their
size is kept."""
from parsers.mustgather import _kinds, _olm, detail

PLURAL, KIND = 'installplans', 'InstallPlan'
PAGE = _kinds.page('workloads', 'installplan', KIND, 'InstallPlans', [
    ('csvs', 'CSVs', 'text', 1), ('approval', 'Approval', 'narrow', 1), ('approved', 'Approved', 'narrow', 2), ('age', 'Age', 'num', 3, 'num')],
    state='Phase', only='Only Failed or waiting')
NONE = ('No InstallPlans in this must-gather', _olm.looked(PLURAL), 'no operator installed through OLM, or a trimmed gather')
STEP_BADGE = {'Created': 'ok', 'Present': 'ok', 'NotPresent': 'warn', 'WaitingForApi': 'warn', 'Unknown': 'muted'}
text = _kinds.text


def strip_manifests(status):
    """The manifest text of every step out of the page (a plan embeds whole CRDs); its size stays. Returns how many."""
    n = 0
    for step in status.get('plan') or []:
        res = step.get('resource') if isinstance(step, dict) and isinstance(step.get('resource'), dict) else None
        if res and isinstance(res.get('manifest'), str) and len(res['manifest']) > 200:
            res['manifest'] = f"({detail.human_bytes(len(res['manifest'].encode('utf-8')))}, not shown)"
            n += 1
    return n


def installplan_state(obj):
    """(problems, ok text, ok kind) of an InstallPlan."""
    spec, status = obj['spec'], obj['status']
    phase = text(status.get('phase')) or 'Unknown'
    if phase == 'Failed':
        c = next((c for c in status.get('conditions') or [] if isinstance(c, dict) and text(c.get('status')) == 'False'), {})
        return [('bad', 'Failed', ': '.join(p for p in (text(c.get('reason')), text(c.get('message') or status.get('message'))[:300]) if p) or 'the install did not finish')], phase, 'ok'
    if phase == 'RequiresApproval' or (text(spec.get('approval')) == 'Manual' and spec.get('approved') is False and phase != 'Complete'):
        return [('warn', 'RequiresApproval', 'a Manual approval: nothing is installed until spec.approved is set to true')], phase, 'ok'
    return [], phase, {'Complete': 'ok', 'Installing': 'info', 'Planning': 'info'}.get(phase, 'muted')


def parse(directory):
    result = _kinds.read(directory, PLURAL, KIND, 'the install plan', _olm.GROUP)
    csvs = _kinds.read(directory, 'clusterserviceversions', 'ClusterServiceVersion', '', _olm.GROUP, details=False)
    subs = _kinds.read(directory, 'subscriptions', 'Subscription', '', _olm.GROUP, details=False)
    for ns, name, obj in _kinds.objects(result):
        spec, status, d = obj['spec'], obj['status'], obj['_detail']
        stripped = strip_manifests(status)
        problems, ok, ok_kind = installplan_state(obj)
        _kinds.judge(obj, problems, ok=ok, ok_kind=ok_kind)
        names = [text(n) for n in spec.get('clusterServiceVersionNames') or []]
        obj['_row'] = {'csvs': ', '.join(names) or '-', 'approval': text(spec.get('approval')) or '-', 'approved': _kinds.yes_no(spec.get('approved')), 'age': _kinds.age_of(obj)}
        obj['_sort'] = {'age': obj['_age_seconds']}
        for_subs = [n for n, s in sorted((subs.get(ns) or {}).items()) if any(isinstance(s['status'].get(k), dict) and s['status'][k].get('name') == name for k in ('installPlanRef', 'installplan'))]
        steps = [s for s in status.get('plan') or [] if isinstance(s, dict)]
        catalogs = sorted({f"{text(s['resource'].get('sourceName'))} in {text(s['resource'].get('sourceNamespace'))}" for s in steps if isinstance(s.get('resource'), dict) and s['resource'].get('sourceName')})
        d['summary'] = [
            ['Phase', text(status.get('phase'))], ['Approval', text(spec.get('approval'))], ['Approved', _kinds.yes_no(spec.get('approved'))],
            ['CSVs', _kinds.lines([_kinds.link(n, 'clusterserviceversion', f"{ns}/{n}", title='Open the ClusterServiceVersion') if n in (csvs.get(ns) or {}) else f"{n} (not in the must-gather)" for n in names])],
            ['Subscriptions', _kinds.lines([_kinds.link(n, 'subscription', f"{ns}/{n}", title='Open the Subscription') for n in for_subs])],
            ['Catalog', ', '.join(catalogs)], ['Generation', text(spec.get('generation'))], ['Started', text(status.get('startTime')).replace('T', ' ').replace('Z', '')],
            ['Manifests', f"{stripped} not shown (their sizes are in the JSON below)" if stripped else ''],
        ]
        d['tables'] = [_kinds.table('Steps', [('Kind', 'narrow'), ('Name', 'wrap'), ('For', 'wrap'), ('Status', 'status')], [
            {'cells': [text((s.get('resource') or {}).get('kind')), text((s.get('resource') or {}).get('name')), text(s.get('resolving')), _kinds.badge(STEP_BADGE.get(text(s.get('status')), 'muted'), text(s.get('status')) or 'Unknown')],
             'cls': 'ui-row-warn' if STEP_BADGE.get(text(s.get('status')), 'muted') == 'warn' else ''} for s in steps], empty='No step recorded in status.plan.', is_open=bool(problems))]
        d['actions'] = [{'label': 'Open subscriptions', 'tab': 'workloads', 'sub_tab': 'subscription', 'query': ns, 'title': 'The Subscription page, searched for the namespace'}]
    return _kinds.finish(result, PAGE, directory, NONE, lambda n: f"{_kinds.plural_s(n, 'InstallPlan')}, none Failed or waiting for approval")


def findings(directory):
    return _kinds.recalled(PAGE, directory, parse, NONE)
