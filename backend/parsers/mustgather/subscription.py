"""Workloads > Subscription of a must-gather: the OLM Subscriptions (operators.coreos.com/v1alpha1) per namespace,
read by parsers/mustgather/_olm.py.

Each object carries `_state` ({'kind': the badge, 'text': status.state, 'why'}: the one verdict the list, the detail
and the Findings share) and, in `_detail`, next to the shared sections (Conditions, Events, Field ownership),
`catalog_health` (status.catalogHealth) and `install_plan` (the name of the install plan the status refers to).

Two references are checked against the gather: the CatalogSource a subscription reads (spec.source in
spec.sourceNamespace - judged only when the gather holds that namespace) and the InstallPlan its status names. A
missing catalog is a warning. A missing install plan is one only for a subscription that is not at its latest known
CSV: OLM removes the plans of finished installs, so for a settled subscription it is a note."""
from parsers.findings import finding, no_data, recall, remember, sort_findings
from parsers.mustgather import _kinds, _olm
from parsers.mustgather._common import resolve_data_dir, unreadable_finding

PLURAL, KIND = 'subscriptions', 'Subscription'
LOOKED = _olm.looked(PLURAL)
NONE = ('No Subscriptions in this must-gather', LOOKED, 'no operator installed through OLM, or a trimmed gather')
# the conditions that say the subscription is stuck when True, and the ones that say it is busy
FAILED = ('ResolutionFailed', 'InstallPlanFailed', 'BundleUnpackFailed', 'CatalogSourcesUnhealthy', 'InstallPlanMissing')
PENDING = ('InstallPlanPending', 'BundleUnpacking')
text = _olm.text


def _true(obj):
    """type -> the condition, of every condition that is True."""
    return {text(c.get('type')): c for c in (obj.get('status') or {}).get('conditions') or [] if isinstance(c, dict) and text(c.get('status')) == 'True'}


def install_plan(obj):
    status = obj.get('status') or {}
    for key in ('installPlanRef', 'installplan'):
        if isinstance(status.get(key), dict) and status[key].get('name'):
            return text(status[key]['name'])
    return ''


def subscription_state(obj):
    """{'kind': 'ok' | 'warn' | 'bad' | 'muted', 'text': status.state, 'why'} of a Subscription: bad when the upgrade failed or a
    failure condition is True; warn when an upgrade is pending or available, or the installed CSV is not the current
    one; ok at the latest known CSV; muted when the status says nothing."""
    spec, status = obj.get('spec') or {}, obj.get('status') or {}
    state = text(status.get('state'))
    installed, current = text(status.get('installedCSV')), text(status.get('currentCSV'))
    true = _true(obj)
    failed = next((t for t in FAILED if t in true), None)
    label = state or failed or 'Unknown'   # no state yet: the condition that says why
    if state == 'UpgradeFailed' or failed:
        c = true.get(failed) or {}
        why = ': '.join(p for p in (failed, text(c.get('reason')), text(c.get('message'))[:300]) if p) or 'the upgrade failed'
        return {'kind': 'bad', 'text': label, 'why': why}
    if state in ('UpgradePending', 'UpgradeAvailable') or any(t in true for t in PENDING) or (installed and current and installed != current):
        if text(spec.get('installPlanApproval')) == 'Manual' and (state == 'UpgradePending' or 'InstallPlanPending' in true):
            why = f"install plan {install_plan(obj) or '(not named)'} waits for Manual approval"
        elif installed and current and installed != current:
            why = f"{installed} installed, {current} is the current one of the channel"
        elif not installed and current:
            why = f"{current} is not installed yet"
        else:
            why = 'an upgrade has not finished'
        return {'kind': 'warn', 'text': label, 'why': why}
    if state == 'AtLatestKnown':
        return {'kind': 'ok', 'text': label, 'why': f"{installed or current} is the latest known CSV of the channel" if (installed or current) else ''}
    return {'kind': 'muted', 'text': label, 'why': 'no state recorded' if not state else ''}


def _catalog_health(status):
    out = []
    for h in status.get('catalogHealth') or []:
        if isinstance(h, dict):
            ref = h.get('catalogSourceRef') if isinstance(h.get('catalogSourceRef'), dict) else {}
            out.append({'name': text(ref.get('name')), 'namespace': text(ref.get('namespace')), 'healthy': h.get('healthy') is True, 'updated': text(h.get('lastUpdated'))})
    return out


def references(obj, ns, catalogs, plans, directory):
    """What a Subscription refers to that the gather does not hold: ([(severity, title, why)], whether its catalog
    was found, whether its install plan was found)."""
    spec, status = obj['spec'], obj['status']
    out = []
    source, source_ns = text(spec.get('source')), text(spec.get('sourceNamespace')) or ns
    catalog = bool(source) and source in (catalogs.get(source_ns) or {})
    if source and not catalog and _kinds.namespace_in_gather(directory, source_ns):
        out.append(('warn', 'CatalogSource missing', f"CatalogSource {source} is not in {source_ns} ({_kinds.plural_s(len(catalogs.get(source_ns) or {}), 'CatalogSource')} there): nothing resolves for this subscription"))
    plan = install_plan(obj)
    found = bool(plan) and plan in (plans.get(ns) or {})
    settled = text(status.get('state')) == 'AtLatestKnown'
    if plan and not found:
        out.append(('info', 'InstallPlan not in the must-gather', f"{plan}: OLM removes the plans of finished installs") if settled
                   else ('warn', 'InstallPlan missing', f"status.installPlanRef names {plan}, which is not in {ns}"))
    elif not plan and not settled and not text(status.get('installedCSV')):
        out.append(('warn', 'No InstallPlan', 'status names no install plan and nothing is installed: the subscription has not been resolved'))
    return out, catalog, found


def parse(directory):
    result = _olm.read(directory, PLURAL, KIND, 'the subscription')
    catalogs = _kinds.read(directory, 'catalogsources', 'CatalogSource', '', _olm.GROUP, details=False)
    plans = _kinds.read(directory, 'installplans', 'InstallPlan', '', _olm.GROUP, details=False)
    for ns, _name, obj in _olm.objects(result):
        state = subscription_state(obj)
        d = obj['_detail']
        d['catalog_health'] = _catalog_health(obj['status'])
        d['install_plan'] = install_plan(obj)
        refs, d['catalog_found'], d['install_plan_found'] = references(obj, ns, catalogs, plans, directory)
        own = [finding(state['kind'], f"State {state['text']}", state['why'])] if state['kind'] in ('bad', 'warn') else []
        own += [finding(sev, title, why) for sev, title, why in refs]
        warn = next((r for r in refs if r[0] == 'warn'), None)
        if warn and state['kind'] in ('ok', 'muted'):   # a subscription that looks settled but cannot be resolved again
            state = {'kind': 'warn', 'text': warn[1], 'why': warn[2]}
        elif warn:
            state = dict(state, why='; '.join(p for p in (state['why'], warn[2]) if p))
        d['findings'] = sort_findings(own + (d.get('findings') or []))
        obj['_state'] = state
    remember(('subscription', resolve_data_dir(directory)), findings_for(result))
    return result


def findings(directory):
    # the parser's list, or the one way to say the gather holds nothing of this (never a GOOD without data)
    return recall(('subscription', resolve_data_dir(directory)), lambda: parse(directory)) or [no_data(*NONE)]


def findings_for(result):
    """The Findings strip: the subscriptions that failed (bad), the ones with an upgrade pending (warn), GOOD only
    when there are subscriptions and every one is at its latest known CSV."""
    out = []
    total = 0
    bf = unreadable_finding(result.get('_unreadable') or [], KIND)
    if bf:
        out.append(bf)
    for ns, name, obj in _olm.objects(result):
        total += 1
        state = obj.get('_state') or subscription_state(obj)
        if state['kind'] in ('bad', 'warn'):
            out.append(finding(state['kind'], f"{ns}/{name}: {state['text']}", state['why'], tab='workloads', sub_tab='subscription', query=name, count=2 if state['kind'] == 'bad' else 1))
    gone = [f"{ns}/{name}" for ns, name, obj in _olm.objects(result) if (obj.get('_detail') or {}).get('install_plan') and (obj.get('_detail') or {}).get('install_plan_found') is False]
    if gone:
        out.append(finding('info', f"{len(gone)} install plan{'s' if len(gone) != 1 else ''} not in the must-gather", ', '.join(gone[:5]) + (' …' if len(gone) > 5 else '') + ': named by a subscription; OLM removes the plans of finished installs',
                           tab='workloads', sub_tab='installplan', count=len(gone)))
    if not total:
        out.append(no_data(*NONE))
    elif not any(f['severity'] in ('bad', 'warn') for f in out):
        out.append(finding('good', f"{total} subscription{'s' if total != 1 else ''}, every one at its latest known CSV"))
    return sort_findings(out)
