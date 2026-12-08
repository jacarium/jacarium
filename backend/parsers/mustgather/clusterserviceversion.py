"""Workloads > ClusterServiceVersion of a must-gather: the OLM ClusterServiceVersions (operators.coreos.com/v1alpha1)
per namespace, read by parsers/mustgather/_olm.py.

Each object carries `_state` ({'kind': the badge, 'text': the phase, 'why'}: the one verdict the list, the detail and
the Findings share), `_copy_of` (the namespace of the original when OLM copied the CSV into this one, else '') and,
in `_detail`, what the detail page shows next to the shared sections: `history` (status.conditions - a CSV's
conditions are its phase transitions, without type / status, so they are not the shared Conditions table's rows),
`requirements` (status.requirementStatus), `owned_crds`, `deployments` and `install_modes`.

Two things are left out of what the page holds, both named on the page: an icon's base64 data (its size is kept), and
the spec of a copy whose original is in the gather (the copy's metadata and status stay; the original has the spec)."""
from parsers.findings import finding, no_data, recall, remember, sort_findings
from parsers.mustgather import _objects, _olm, detail
from parsers.mustgather._common import resolve_data_dir, unreadable_finding

PLURAL, KIND = 'clusterserviceversions', 'ClusterServiceVersion'
LOOKED = _olm.looked(PLURAL)
NONE = ('No ClusterServiceVersions in this must-gather', LOOKED, 'no operator installed through OLM, or a trimmed gather')
# status.phase -> the badge (the same kinds as a pod's phase: detail.PHASE_BADGE)
PHASE_BADGE = {'Succeeded': 'ok', 'Failed': 'bad', 'Pending': 'warn', 'InstallReady': 'warn', 'Installing': 'warn', 'Replacing': 'warn', 'Deleting': 'warn'}
MET = ('Present', 'Satisfied')     # a requirement's status when it is met
ROWS_MAX = 200                     # the rows one detail table lists (its total says the rest)
COPY_SPEC_KEYS = ('displayName', 'version', 'replaces', 'skips', 'provider', 'maturity', 'minKubeVersion', 'installModes')
text = _olm.text


def copy_of(obj):
    """The namespace of the original when OLM copied this CSV here (an operator that watches all namespaces), '?'
    when the status says Copied without naming it, else ''."""
    labels = (obj.get('metadata') or {}).get('labels')
    origin = text(labels.get('olm.copiedFrom')) if isinstance(labels, dict) else ''
    if origin:
        return origin
    return '?' if text((obj.get('status') or {}).get('reason')) == 'Copied' else ''


def csv_state(obj):
    """{'kind': 'ok' | 'warn' | 'bad' | 'muted', 'text': the phase, 'why'} of a ClusterServiceVersion from its status."""
    status = obj.get('status') or {}
    phase = text(status.get('phase')) or 'Unknown'
    why = ': '.join(p for p in (text(status.get('reason')), text(status.get('message'))[:300]) if p)
    return {'kind': PHASE_BADGE.get(phase, 'muted'), 'text': phase, 'why': why or ('no phase recorded' if phase == 'Unknown' else '')}


def _history(status):
    out = []
    for c in status.get('conditions') or []:
        if isinstance(c, dict):
            out.append({'phase': text(c.get('phase')), 'kind': PHASE_BADGE.get(text(c.get('phase')), 'muted'), 'reason': text(c.get('reason')), 'message': text(c.get('message'))[:400],
                        'since': text(c.get('lastTransitionTime')), 'updated': text(c.get('lastUpdateTime'))})
    return out


def _requirements(status):
    out = []
    for r in status.get('requirementStatus') or []:
        if isinstance(r, dict):
            st = text(r.get('status'))
            out.append({'kind': text(r.get('kind')), 'group': text(r.get('group')), 'version': text(r.get('version')), 'name': text(r.get('name')),
                        'status': st, 'met': st in MET, 'message': text(r.get('message'))[:300]})
    out.sort(key=lambda r: r['met'])   # the unmet first (stable: the object's order within each)
    return out


def _owned_crds(spec):
    crds = spec.get('customresourcedefinitions') if isinstance(spec.get('customresourcedefinitions'), dict) else {}
    return [{'name': text(c.get('name')), 'kind': text(c.get('kind')), 'version': text(c.get('version')), 'display': text(c.get('displayName'))}
            for c in crds.get('owned') or [] if isinstance(c, dict)]


def _deployments(spec):
    install = spec.get('install') if isinstance(spec.get('install'), dict) else {}
    inner = install.get('spec') if isinstance(install.get('spec'), dict) else {}
    return [text(d.get('name')) for d in inner.get('deployments') or [] if isinstance(d, dict) and d.get('name')]


def _strip_icons(spec):
    """An icon's base64 data out of the page (tens of kilobytes per CSV); its size stays. Returns how many."""
    n = 0
    for icon in spec.get('icon') or []:
        if isinstance(icon, dict) and icon.get('base64data'):
            icon['base64data'] = f"({detail.human_bytes(_objects.base64_size(icon['base64data']))}, not shown)"
            n += 1
    return n


def _findings(obj, state, requirements, origin, slim):
    status = obj.get('status') or {}
    out = []
    if state['kind'] == 'bad':
        out.append(finding('bad', f"Phase {state['text']}" + (f": {text(status.get('reason'))}" if status.get('reason') else ''), text(status.get('message'))[:300]))
    elif state['kind'] != 'ok':
        out.append(finding('warn', f"Phase {state['text']}, not Succeeded", state['why']))
    unmet = [r for r in requirements if not r['met']]
    if unmet:
        first = unmet[0]
        out.append(finding('warn', f"{len(unmet)} requirement{'s' if len(unmet) != 1 else ''} not met",
                           f"{first['kind']} {first['name']}: {first['status'] or 'no status'}" + (f" ({first['message']})" if first['message'] else '') + (f" (+{len(unmet) - 1} more)" if len(unmet) > 1 else ''), count=len(unmet)))
    if origin:
        where = f"of {origin}/{(obj.get('metadata') or {}).get('name')}" if origin != '?' else 'from another namespace'
        out.append(finding('info', f"A copy {where}", 'OLM copies the CSV of an operator into every namespace it watches' + ('; the spec is in the original' if slim else '')))
    return out


def parse(directory):
    result = _olm.read(directory, PLURAL, KIND, 'the ClusterServiceVersion')
    for ns, name, obj in _olm.objects(result):
        spec, status = obj['spec'], obj['status']
        origin = copy_of(obj)
        original = bool(origin) and origin != ns and isinstance((result.get(origin) or {}).get(name), dict)
        state = csv_state(obj)
        requirements = _requirements(status)
        d = obj['_detail']
        d.update({
            'conditions': None,   # a CSV's conditions are its phase history: the section below, not the shared table
            'history': _history(status)[-ROWS_MAX:], 'requirements': requirements[:ROWS_MAX], 'requirements_total': len(requirements),
            'requirements_unmet': sum(1 for r in requirements if not r['met']),
            'owned_crds': _owned_crds(spec)[:ROWS_MAX], 'deployments': _deployments(spec)[:ROWS_MAX],
            'install_modes': [text(m.get('type')) for m in spec.get('installModes') or [] if isinstance(m, dict) and m.get('supported')],
            'icons_stripped': _strip_icons(spec), 'spec_in_original': original,
        })
        d['findings'] = sort_findings(_findings(obj, state, requirements, origin, original) + (d.get('findings') or []))
        obj['_state'] = state
        obj['_copy_of'] = origin
        obj['_copy_listed'] = original   # the original is in the gather: the Findings count this one as its copy
        if original:
            obj['spec'] = {k: spec[k] for k in COPY_SPEC_KEYS if k in spec}
    remember(('clusterserviceversion', resolve_data_dir(directory)), findings_for(result))
    return result


def findings(directory):
    # the parser's list, or the one way to say the gather holds nothing of this (never a GOOD without data)
    return recall(('clusterserviceversion', resolve_data_dir(directory)), lambda: parse(directory)) or [no_data(*NONE)]


def findings_for(result):
    """The Findings strip: the CSVs that Failed (bad), the ones in any other phase than Succeeded (warn), GOOD only
    when there are CSVs and every one Succeeded; a copy whose original is in the gather is counted, not judged twice."""
    out = []
    total = copies = 0
    bf = unreadable_finding(result.get('_unreadable') or [], KIND)
    if bf:
        out.append(bf)
    for ns, name, obj in _olm.objects(result):
        if obj.get('_copy_listed'):
            copies += 1
            continue
        total += 1
        state = obj.get('_state') or csv_state(obj)
        if state['kind'] == 'bad':
            out.append(finding('bad', f"{ns}/{name}: {state['text']}", state['why'] or 'the operator is not installed', tab='workloads', sub_tab='clusterserviceversion', query=name, count=2))
        elif state['kind'] != 'ok':
            out.append(finding('warn', f"{ns}/{name}: {state['text']}", state['why'] or 'the install has not finished', tab='workloads', sub_tab='clusterserviceversion', query=name, count=1))
    if not total and not copies:
        out.append(no_data(*NONE))
    elif not any(f['severity'] in ('bad', 'warn') for f in out):
        out.append(finding('good', f"{total} ClusterServiceVersion{'s' if total != 1 else ''}, every one Succeeded", f"{copies} more {'is a copy' if copies == 1 else 'are copies'} in the namespaces an operator watches" if copies else ''))
    return sort_findings(out)
