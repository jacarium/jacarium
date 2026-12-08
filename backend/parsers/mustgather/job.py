"""Workloads > Job of a must-gather: the Jobs per namespace (namespaces/<ns>/batch/jobs). Flags: a Job that Failed
(its condition's reason and message), a Job that is retrying after failed pods; the active Jobs are counted in the
Findings and wear an Active badge."""
from parsers.findings import finding
from parsers.mustgather import _kinds, detail
from parsers.mustgather._common import collection_time

PLURAL, KIND, GROUP = 'jobs', 'Job', 'batch'
PAGE = _kinds.page('workloads', 'job', KIND, 'Jobs', [
    ('completions', 'Completions', 'num', 1, 'num'), ('active', 'Active', 'num', 2, 'num'), ('failed', 'Failed', 'num', 2, 'num'), ('duration', 'Duration', 'num', 2, 'num'),
    ('owner', 'Owner', 'text', 3), ('age', 'Age', 'num', 3, 'num')], only='Only Failed or retrying')
NONE = ('No Jobs in this must-gather', _kinds.looked(PLURAL, GROUP), 'none defined, or a trimmed gather')
text = _kinds.text


def _int(value):
    try:
        return int(value or 0)
    except (TypeError, ValueError):
        return 0


def _condition(obj, kind):
    return next((c for c in obj['status'].get('conditions') or [] if isinstance(c, dict) and c.get('type') == kind and text(c.get('status')) == 'True'), None)


def job_state(obj):
    """(problems, ok text, ok kind, why) of a Job: Failed (bad), retrying after failed pods (warn), Complete (ok),
    Suspended, Active (info) or not started."""
    spec, status = obj['spec'], obj['status']
    active, failed = _int(status.get('active')), _int(status.get('failed'))
    bad = _condition(obj, 'Failed')
    if bad:
        return [('bad', 'Failed', ': '.join(p for p in (text(bad.get('reason')), text(bad.get('message'))[:300]) if p) or f"{failed} failed pods")], '', 'ok', ''
    if _condition(obj, 'Complete'):
        return [], 'Complete', 'ok', f"{_int(status.get('succeeded'))} succeeded" + (f", after {failed} failed pods" if failed else '')
    if spec.get('suspend'):
        return [], 'Suspended', 'muted', 'spec.suspend is true'
    if active and failed:
        return [('warn', 'Retrying', f"{_kinds.plural_s(failed, 'failed pod')} so far, {active} active (backoff limit {spec.get('backoffLimit', 6)})")], '', 'ok', ''
    if active:
        return [], 'Active', 'info', f"{_kinds.plural_s(active, 'active pod')}"
    return [], 'Not started', 'muted', 'no pod has run yet'


def duration_of(obj, gather):
    """(text, seconds) from the start to the completion (or the failure), or to the gather for a Job still running."""
    start = detail.seconds_before(obj['status'].get('startTime'), gather)
    if start is None:
        return '-', -1
    done = detail.seconds_before(obj['status'].get('completionTime') or (_condition(obj, 'Failed') or {}).get('lastTransitionTime'), gather)
    seconds = start - (done if done is not None else 0)
    return detail.duration(seconds) or '-', seconds


def owner_cronjob(obj):
    return next((text(o.get('name')) for o in obj['metadata'].get('ownerReferences') or [] if isinstance(o, dict) and o.get('kind') == 'CronJob' and o.get('name')), '')


def parse(directory):
    result = _kinds.read(directory, PLURAL, KIND, 'the job', GROUP)
    cronjobs = _kinds.read(directory, 'cronjobs', 'CronJob', '', 'batch', details=False)
    gather = collection_time(directory)
    running = 0
    for ns, name, obj in _kinds.objects(result):
        spec, status, d = obj['spec'], obj['status'], obj['_detail']
        problems, ok, ok_kind, why = job_state(obj)
        state = _kinds.judge(obj, problems, ok=ok, ok_kind=ok_kind, why=why)
        running += 1 if _int(status.get('active')) else 0
        wanted = spec.get('completions') if spec.get('completions') is not None else 1
        took, seconds = duration_of(obj, gather)
        cron = owner_cronjob(obj)
        obj['_row'] = {'completions': f"{_int(status.get('succeeded'))}/{wanted}", 'active': str(_int(status.get('active'))), 'failed': str(_int(status.get('failed'))), 'duration': took,
                       'owner': f"CronJob {cron}" if cron else '-', 'age': _kinds.age_of(obj)}
        obj['_sort'] = {'age': obj['_age_seconds'], 'completions': _int(status.get('succeeded')), 'active': _int(status.get('active')), 'failed': _int(status.get('failed')), 'duration': seconds}
        d['summary'] = [
            ['State', state['text'] + (f" ({state['why']})" if state['why'] else '')],
            ['Completions', f"{_int(status.get('succeeded'))} succeeded of {wanted} wanted"], ['Pods', f"{_int(status.get('active'))} active, {_int(status.get('failed'))} failed" + (f", {_int(status.get('ready'))} ready" if status.get('ready') is not None else '')],
            ['Parallelism', text(spec.get('parallelism'))], ['Backoff limit', text(spec.get('backoffLimit'))], ['Active deadline', f"{spec['activeDeadlineSeconds']} s" if spec.get('activeDeadlineSeconds') else ''],
            ['Started', text(status.get('startTime')).replace('T', ' ').replace('Z', '')], ['Completed', text(status.get('completionTime')).replace('T', ' ').replace('Z', '')],
            ['Duration', took if took != '-' else ''],
            ['CronJob', (_kinds.link(cron, 'cronjob', f"{ns}/{cron}", title='Open the CronJob') if cron in (cronjobs.get(ns) or {}) else cron) if cron else ''],
            ['Selector', _kinds.chips((spec.get('selector') or {}).get('matchLabels') if isinstance(spec.get('selector'), dict) else {})],
        ]
        d['tables'] = []
        d['actions'] = [{'label': 'Open pods', 'tab': 'workloads', 'sub_tab': 'pod', 'query': name, 'title': 'The Pods page, searched for this job'}]
    extra = [finding('info', f"{_kinds.plural_s(running, 'active Job')}", 'still running when the must-gather was taken', tab='workloads', sub_tab='job', query='Active', count=running)] if running else []
    return _kinds.finish(result, PAGE, directory, NONE, lambda n: f"{_kinds.plural_s(n, 'Job')}, none Failed", extra)


def findings(directory):
    return _kinds.recalled(PAGE, directory, parse, NONE)
