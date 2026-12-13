"""Audit: the one page over the API audit logs, an explorer of every event
(tabs/mustgather_audit.html; the rows come from parsers/mustgather/
audit_search.py behind /audit_events_search). From the one cached scan
(parsers/mustgather/audit_logs.py) the page takes what it needs before
the first search answers: the time range (the quick ranges), the
vocabulary of the filter bar, whether request bodies are recorded (the
body filters are disabled otherwise) and the whole capture's timeline,
status codes and verbs, which the visuals draw until a filter is set.
"""
from parsers.mustgather import audit_bodies, audit_logs, audit_search


def parse(directory):
    a = audit_logs.scan(directory)
    page = {
        'available': a['available'], 'reason': a['reason'], 'root': a['root'], 'image_dir': a['image_dir'],
        'totals': a['totals'], 'time': a['time'], 'timeline': a['timeline'], 'profile': a['profile'], 'bodies_total': a['bodies_total'],
        'bodies': bool((a.get('profile') or {}).get('bodies')),
        'verbs': [v['name'] for v in a['verbs']], 'apiservers': [s['name'] for s in a['apiservers']], 'nodes': [n['name'] for n in a['nodes']],
        'users': [u['name'] for u in a['users']], 'resources': [r['name'] for r in a['resources']], 'namespaces': [n['name'] for n in a['namespaces']],
        'agents': [g['name'] for g in a['agents']],
        # the whole capture's status codes and verbs, in the shape the search answers them (the page's bars until a filter is set)
        'scan': {
            'codes': [{'name': str(c['code']), 'count': c['count']} for c in a['codes']],
            'verbs': [{'name': v['name'], 'count': v['count'], 'errors': v['errors']} for v in a['verbs']],
        },
        'change_types': list(audit_bodies.CHANGE_TYPES),
        'security': a.get('security') or {},
        'security_rows': security_rows(a.get('security') or {}) if a['available'] else [],
        'limit': audit_search.LIMIT_DEFAULT, 'limit_max': audit_search.LIMIT_MAX, 'budget_seconds': audit_search.BUDGET_SECONDS,
    }
    return {'audit': page, 'findings': findings_for(page)}


def findings_for(page):
    """The Findings strip of the Audit explorer: what the capture holds (events, the span, the apiservers), the
    error share (warn over 5%), the bodies available; no audit log (info)."""
    from parsers.findings import finding, no_data, sort_findings
    if not page.get('available'):
        return [no_data('No audit logs in this must-gather', ['audit_logs/ (kube-apiserver, openshift-apiserver, oauth-apiserver, oauth-server)'], 'trimmed gather (collected without the audit-logs gather: --image-stream=openshift/must-gather -- /usr/bin/gather_audit_logs)')]
    out = []
    totals = page.get('totals') or {}
    codes = (page.get('scan') or {}).get('codes') or []
    total = sum(c['count'] for c in codes) or totals.get('events') or 0
    errors = sum(c['count'] for c in codes if str(c['name'])[:1] in ('4', '5'))
    if total and errors / total >= 0.05:
        out.append(finding('warn', f"{100.0 * errors / total:.1f}% of the requests answered 4xx / 5xx ({errors:,} of {total:,})".replace(',', '\u202f'), 'the status bars show which codes; a filter on the code lists the events', count=int(100.0 * errors / total)))
    t = page.get('time') or {}
    out += security_findings(page)
    out.append(finding('info', f"{total:,} audit events".replace(',', '\u202f') + (f" from {t.get('first') or t.get('start')} to {t.get('last') or t.get('end')}" if (t.get('first') or t.get('start')) else ''), f"{len(page.get('apiservers') or [])} apiserver{'s' if len(page.get('apiservers') or []) != 1 else ''}, {len(page.get('users') or [])} users, {len(page.get('namespaces') or [])} namespaces" + ('; request and response bodies available' if page.get('bodies') else '')))
    return sort_findings(out)


# The Audit page's own filters that list a security check's events: {check: (the filter model's fields, what the
# list shows differently from the check's count)}. Only what the filter bar can say; the count is the scan's.
SEC_PRESETS = {
    'L1': ({'resource': ['pods/exec']}, ''),
    'L2': ({'resource': ['pods/attach']}, ''),
    'L3': ({'resource': ['pods/portforward']}, ''),
    'L4': ({'resource': ['secrets'], 'name': ['kubeadmin'], 'verbs': ['get']}, "the list also shows the platform's own readers, which the count leaves out"),
    'L5': ({'category': ['impersonation'], 'resource': ['secrets'], 'verbs': ['get']}, 'the Impersonation category with the resource; the list also shows the Insights operator, which the count leaves out'),
    'L6': ({'resource': ['secrets'], 'name': ['central-htpasswd'], 'verbs': ['get', 'update', 'patch']}, "the list also shows the ACS operator's own reads, which the count leaves out"),
    'I1': ({'user': ['system:anonymous'], 'status': ['2xx']}, 'the list also shows the health and discovery paths, which the count leaves out'),
    'I2': ({'user': ['kube:admin']}, ''),
    'I3': ({'resource': ['rolebindings'], 'verbs': ['create', 'update', 'patch']},
           "every write of a RoleBinding or ClusterRoleBinding (the resource filter matches both); the count is of those to cluster-admin, which no filter says: the role is in the request body or the binding's name, and a search for cluster-admin would also match the authorization reason of every request by an administrator"),
    'I4': ({'status': ['403'], 'sort': ['user']}, 'every 403, sorted by user; the count is of the users with 100 or more'),
}
PRESET_LABELS = {'resource': 'resource', 'name': 'name', 'verbs': 'verb', 'category': 'category', 'user': 'user', 'status': 'status', 'q': 'search', 'sort': 'sorted by'}


def filters_query(fields, check=None):
    """The cross-link query that sets the Audit page's filters: 'filters=<field>=<a,b>&...' (the page's
    diagFilters.applyQuery; values as the filter boxes take them). fields: {a key of PRESET_LABELS: [values]}."""
    from urllib.parse import urlencode
    return 'filters=' + urlencode(([('check', check)] if check else []) + [(k, ','.join(v)) for k, v in fields.items()])


def filters_text(fields):
    return ', '.join(f"{PRESET_LABELS[k]} {' / '.join(v)}" for k, v in fields.items())


def preset_query(cid):
    """The filters of a security check's events."""
    return filters_query(SEC_PRESETS[cid][0], cid)


def preset_text(cid):
    return filters_text(SEC_PRESETS[cid][0])


def audit_files(directory):
    """Are there audit logs in the gather? A walk of audit_logs/ - never a read of a log."""
    from parsers.mustgather._common import resolve_data_dir
    return audit_logs.find_files(resolve_data_dir(directory))


def security_links(directory):
    """The audit-log security checks (L1-L6, I1-I4) for the Security pages: NOT judged there. Reading the audit
    logs of a real gather (millions of events) is the Audit page's, when the user opens it - so each check is a
    link to that page with the check's filters set. Only the directory is looked at here (are there audit logs
    at all); without them the checks are missing, said the way the Audit page says it."""
    from parsers.mustgather import _seccheck as sc
    ids = [c for c, v in sc.CHECKS.items() if v['area'] == 'audit']
    if not audit_files(directory):
        return [sc.missing(c, 'No audit logs in this must-gather', ['audit_logs/kube-apiserver/*-audit*.log[.gz]'], 'collected without the audit-logs gather (-- /usr/bin/gather_audit_logs)') for c in ids]
    return [sc.elsewhere(c, 'Checked on the Audit page', {'label': 'Open the events on the Audit page', 'tab': 'audit', 'sub_tab': None, 'query': preset_query(c), 'title': 'The Audit page with the filters: ' + preset_text(c)},
                         'The audit logs are read when the Audit page is opened, not here; its Security section counts this check. The filters: ' + preset_text(c)
                         + (f" ({SEC_PRESETS[c][1]})" if SEC_PRESETS[c][1] else ''), badge='On the Audit page') for c in ids]


def security_rows(security):
    """The Audit page's Security section: a row per audit-log check from the scan's counts - the check, its source
    and severity, how many events, by whom, and the filters that list them."""
    from parsers.mustgather import _seccheck as sc
    out = []
    for c in (cid for cid, v in sc.CHECKS.items() if v['area'] == 'audit'):
        chk, rec = sc.CHECKS[c], security.get(c) or {'count': 0, 'users': []}
        out.append({'id': c, 'hint': sc.id_hint(c), 'check': chk['title'], 'source': sc.label_of(c), 'severity': chk['severity'], 'count': rec['count'], 'unit': 'users' if c == 'I4' else 'events',
                    'users': [{'name': u['name'], 'count': u['count']} for u in rec['users'][:3]], 'badge': sc.BADGE[chk['severity']] if rec['count'] else 'ok', 'result': 'Violation' if rec['count'] else 'Pass',
                    'query': preset_query(c), 'filters': preset_text(c), 'note': SEC_PRESETS[c][1], 'fix': chk['fix']})
    return out


def security_findings(page):
    """The Findings of the audit-log security checks on the Audit page; Open sets the check's filters."""
    from parsers.findings import finding
    from parsers.mustgather import _seccheck as sc
    out = []
    for c, rec in sorted((page.get('security') or {}).items()):
        if not rec.get('count') or c not in sc.CHECKS:
            continue
        chk = sc.CHECKS[c]
        who = ', '.join(f"{u['name']} ({u['count']})" for u in rec['users'][:4])
        out.append(finding(sc.BADGE[chk['severity']], f"{c} {chk['title']}: {rec['count']}", f"{chk['severity']}, {sc.label_of(c)}: {who}", tab='audit', query=preset_query(c), count=rec['count'], hint=sc.id_hint(c)))
    return out
