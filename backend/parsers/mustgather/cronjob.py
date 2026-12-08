"""Workloads > CronJob of a must-gather: the CronJobs per namespace (namespaces/<ns>/batch/cronjobs). Flags: a
suspended CronJob, and a CronJob whose last schedule time is old for its schedule. The second is conservative: only
the plain schedules whose interval is evident are judged (every N minutes or hours, hourly, daily, weekly, monthly
and the @ shorthands), and only when the last schedule is more than twice the interval (and ten minutes) old; any
other expression is not judged. The Jobs a CronJob created are listed in its detail."""
import re

from parsers.mustgather import _kinds, detail
from parsers.mustgather._common import collection_time
from parsers.mustgather.job import job_state

PLURAL, KIND, GROUP = 'cronjobs', 'CronJob', 'batch'
PAGE = _kinds.page('workloads', 'cronjob', KIND, 'CronJobs', [
    ('schedule', 'Schedule', 'narrow', 1), ('suspend', 'Suspend', 'narrow', 2), ('active', 'Active', 'num', 2, 'num'), ('last_schedule', 'Last schedule', 'text', 1),
    ('last_success', 'Last success', 'text', 3), ('age', 'Age', 'num', 3, 'num')], only='Only suspended or late')
NONE = ('No CronJobs in this must-gather', _kinds.looked(PLURAL, GROUP), 'none defined, or a trimmed gather')
SHORTHAND = {'@hourly': 3600, '@daily': 86400, '@midnight': 86400, '@weekly': 7 * 86400, '@monthly': 31 * 86400, '@yearly': 366 * 86400, '@annually': 366 * 86400}
GRACE = 600            # seconds on top of twice the interval before a schedule is called late
text = _kinds.text
_NUM = re.compile(r'^\d+$')
_STEP = re.compile(r'^(?:\*|0)/(\d+)$')


def interval_of(schedule):
    """The seconds between two runs of a plain cron expression, or None when it is not one of the evident forms."""
    s = re.sub(r'^(CRON_)?TZ=\S+\s+', '', text(schedule).strip())
    if s in SHORTHAND:
        return SHORTHAND[s]
    f = s.split()
    if len(f) != 5:
        return None
    minute, hour, dom, month, dow = f
    if month != '*':
        return None
    step = _STEP.match(minute)
    if step and (hour, dom, dow) == ('*', '*', '*'):
        return int(step.group(1)) * 60 if 0 < int(step.group(1)) < 60 else None
    if minute == '*' and (hour, dom, dow) == ('*', '*', '*'):
        return 60
    if not _NUM.match(minute):
        return None
    step = _STEP.match(hour)
    if step and (dom, dow) == ('*', '*'):
        return int(step.group(1)) * 3600 if 0 < int(step.group(1)) < 24 else None
    if hour == '*' and (dom, dow) == ('*', '*'):
        return 3600
    if not _NUM.match(hour):
        return None
    if (dom, dow) == ('*', '*'):
        return 86400
    if dom == '*' and _NUM.match(dow):
        return 7 * 86400
    if _NUM.match(dom) and dow == '*':
        return 31 * 86400
    return None


def lateness(obj, gather):
    """The problem of a CronJob that should have run by now, or None (suspended, an expression that is not judged,
    or in time)."""
    spec, status = obj['spec'], obj['status']
    interval = interval_of(spec.get('schedule'))
    if spec.get('suspend') or not interval:
        return None
    limit = 2 * interval + GRACE
    last = detail.seconds_before(status.get('lastScheduleTime'), gather)
    every = detail.duration(interval)
    if last is not None:
        return ('warn', 'Schedule missed', f"last scheduled {detail.duration(last)} before the gather; the schedule {text(spec.get('schedule'))} runs every {every}") if last > limit else None
    age = detail.seconds_before(obj['metadata'].get('creationTimestamp'), gather)
    if age is not None and age > limit:
        return ('warn', 'Never scheduled', f"created {detail.duration(age)} before the gather and never scheduled; the schedule {text(spec.get('schedule'))} runs every {every}")
    return None


def parse(directory):
    result = _kinds.read(directory, PLURAL, KIND, 'the cron job', GROUP)
    jobs = _kinds.read(directory, 'jobs', 'Job', '', 'batch', details=False)
    gather = collection_time(directory)
    for ns, name, obj in _kinds.objects(result):
        spec, status, d = obj['spec'], obj['status'], obj['_detail']
        active = [text(a.get('name')) for a in status.get('active') or [] if isinstance(a, dict) and a.get('name')]
        problems = [('warn', 'Suspended', 'spec.suspend is true: no Job is created until it is resumed')] if spec.get('suspend') else []
        late = lateness(obj, gather)
        if late:
            problems.append(late)
        _kinds.judge(obj, problems, ok='Active' if active else 'Scheduled', ok_kind='info' if active else 'ok', why=f"{_kinds.plural_s(len(active), 'Job')} running: {', '.join(active)}" if active else '')
        template = ((spec.get('jobTemplate') or {}).get('spec') or {}).get('template') if isinstance(spec.get('jobTemplate'), dict) and isinstance(spec['jobTemplate'].get('spec'), dict) else None
        if isinstance(template, dict):   # the pod template of the Jobs it creates, as the shared container cards
            d['containers'] = detail.container_cards({'spec': template.get('spec') or {}, 'status': {}})
            d['volumes'] = detail.pod_volumes({'spec': template.get('spec') or {}})
        last, success = _kinds.before(status.get('lastScheduleTime'), gather), _kinds.before(status.get('lastSuccessfulTime'), gather)
        obj['_row'] = {'schedule': text(spec.get('schedule')) or '-', 'suspend': _kinds.yes_no(spec.get('suspend')), 'active': str(len(active)), 'last_schedule': last or 'never', 'last_success': success or '-', 'age': _kinds.age_of(obj)}
        never = 10 ** 12
        ls, lss = detail.seconds_before(status.get('lastScheduleTime'), gather), detail.seconds_before(status.get('lastSuccessfulTime'), gather)
        obj['_sort'] = {'age': obj['_age_seconds'], 'active': len(active), 'last_schedule': ls if ls is not None else never, 'last_success': lss if lss is not None else never}
        mine = [(n, j) for n, j in sorted((jobs.get(ns) or {}).items()) if any(isinstance(o, dict) and o.get('kind') == 'CronJob' and o.get('name') == name for o in j['metadata'].get('ownerReferences') or [])]
        interval = interval_of(spec.get('schedule'))
        d['summary'] = [
            ['Schedule', text(spec.get('schedule')) + (f" (every {detail.duration(interval)})" if interval else '')], ['Time zone', text(spec.get('timeZone'))], ['Suspend', _kinds.yes_no(spec.get('suspend'))],
            ['Concurrency', text(spec.get('concurrencyPolicy'))], ['Starting deadline', f"{spec['startingDeadlineSeconds']} s" if spec.get('startingDeadlineSeconds') else ''],
            ['Last schedule', f"{text(status.get('lastScheduleTime')).replace('T', ' ').replace('Z', '')} ({last})" if last else 'never'],
            ['Last success', f"{text(status.get('lastSuccessfulTime')).replace('T', ' ').replace('Z', '')} ({success})" if success else ''],
            ['Active Jobs', _kinds.lines([_kinds.link(a, 'job', f"{ns}/{a}", title='Open the Job') if a in (jobs.get(ns) or {}) else a for a in active])],
            ['History kept', f"{spec.get('successfulJobsHistoryLimit', 3)} successful, {spec.get('failedJobsHistoryLimit', 1)} failed"],
        ]
        rows = []
        for n, j in mine:
            jp, ok, ok_kind, _why = job_state(j)
            kind, label = (jp[0][0], jp[0][1]) if jp else (ok_kind, ok)
            rows.append({'cells': [_kinds.link(n, 'job', f"{ns}/{n}", title='Open the Job'), _kinds.badge(kind, label), text(j['status'].get('startTime')).replace('T', ' ').replace('Z', ''),
                                   text(j['status'].get('completionTime')).replace('T', ' ').replace('Z', '')], 'cls': 'ui-row-bad' if kind == 'bad' else ''})
        d['tables'] = [_kinds.table('Jobs', [('Job', 'wrap'), ('State', 'status'), ('Started', 'num'), ('Completed', 'num')], rows, empty='No Job of this CronJob in the must-gather (finished Jobs are removed past the history limits).')]
        d['actions'] = [{'label': 'Open jobs', 'tab': 'workloads', 'sub_tab': 'job', 'query': name, 'title': 'The Job page, searched for this CronJob'}]
    return _kinds.finish(result, PAGE, directory, NONE, lambda n: f"{_kinds.plural_s(n, 'CronJob')}, none suspended or late")


def findings(directory):
    return _kinds.recalled(PAGE, directory, parse, NONE)
