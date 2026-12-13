"""Workloads > SCC of a must-gather: every SCC the gather holds
(cluster-scoped-resources/security.openshift.io/securitycontextconstraints), a row each, with its settings.

A list, not a judgement: no check, no verdict, no severity. Security > SCC & Admission judges the same objects (A6,
A7: sec_admission.py reads them through read_all() below) and links a finding to its row here. The badge of the list
says where an SCC comes from - shipped by OpenShift (SHIPPED) or custom - and nothing about whether it is safe.

A row: priority, whether privileged containers are allowed, what of the host a pod may use, the user and SELinux
rules, how many volume types (which ones: on hover and in the detail), and how many pods of the gather were admitted under it (the pods' annotation openshift.io/scc, read
once by sec_workloads.inventory, which the Security pages share). Its detail: every setting, who the SCC names
(users, groups - access granted through RBAC is not in the object), the pods admitted under it, each linked to
Workloads > Pod, and the whole object in the shared viewer.

What is not in the gather is said in the Findings strip with the place that was looked for, never as a failure."""
from parsers.findings import finding, no_data, sort_findings
from parsers.mustgather import _kinds

SUB = 'securitycontextconstraints'
PLURAL, KIND, GROUP = 'securitycontextconstraints', 'SecurityContextConstraints', 'security.openshift.io'
LOOKED = _kinds.looked(PLURAL, GROUP, cluster=True)
NONE = ('No SecurityContextConstraints in this must-gather', LOOKED, 'a trimmed gather')
# The SCCs OpenShift ships. The default ones of a new cluster (OpenShift 4.20, Authentication and authorization >
# Managing security context constraints > Default security context constraints): anyuid, hostaccess,
# hostmount-anyuid, hostnetwork, hostnetwork-v2, nested-container, node-exporter, nonroot, nonroot-v2, privileged,
# restricted, restricted-v2, restricted-v3. The rest are created by the platform's own operators.
SHIPPED = {'anyuid', 'hostaccess', 'hostmount-anyuid', 'hostmount-anyuid-v2', 'hostnetwork', 'hostnetwork-v2', 'machine-api-termination-handler', 'node-exporter', 'nonroot', 'nonroot-v2',
           'privileged', 'restricted', 'restricted-v2', 'restricted-v3', 'nested-container', 'insights-runtime-extractor-scc', 'privileged-genevalogging'}
ORIGINS = ('Platform', 'Custom')     # the badge; Platform: shipped by OpenShift
HOST = (('allowHostNetwork', 'network'), ('allowHostPID', 'PID'), ('allowHostIPC', 'IPC'), ('allowHostPorts', 'ports'), ('allowHostDirVolumePlugin', 'paths'))
PAGE = _kinds.page('workloads', SUB, KIND, 'SecurityContextConstraints', [
    ('priority', 'Priority', 'num', 2, 'num'), ('privileged', 'Privileged', 'narrow', 1), ('host', 'Host access', 'text', 1), ('runas', 'Run as user', 'narrow', 1), ('selinux', 'SELinux', 'narrow', 2),
    ('volumes', 'Volumes', 'narrow', 3), ('pods', 'Pods', 'num', 1, 'num')], namespaced=False, state='Origin', only='',
    filters=(('origin', 'Origin', [('Platform', 'Platform (shipped by OpenShift)'), ('Custom', 'Custom')]), ('privileged', 'Privileged', [('Yes', 'Allowed'), ('No', 'Not allowed')])))
text = _kinds.text


def read_all(directory):
    """({name: object}, where it was looked for, the files that could not be read): the gather's SCCs without their
    detail - the one reader of the Security checks (A6, A7) and of the links to this page."""
    got = _kinds.read(directory, PLURAL, KIND, '', GROUP, cluster=True, details=False)
    return got.get('') or {}, LOOKED, got.get('_unreadable') or []


def link(name, label=None, title='Workloads > SCC, this SCC: every setting and the pods admitted under it'):
    """A cross-link to an SCC's detail on this page."""
    return _kinds.link(label or name, SUB, name, title=title)


def origin(name):
    return ORIGINS[0] if name in SHIPPED else ORIGINS[1]


def _d(value):
    return value if isinstance(value, dict) else {}


def _names(value):
    return [text(v) for v in value if v not in ('', None)] if isinstance(value, list) else []


def _allowed(value):
    """An allow* setting as the page says it: Yes / No, 'not set' when the object does not say."""
    return 'not set' if value is None else _kinds.yes_no(value is True)


def _ranges(strategy):
    return ', '.join(f"{text(r.get('min'))}-{text(r.get('max'))}" for r in strategy.get('ranges') or [] if isinstance(r, dict))


def run_as(scc):
    """runAsUser as one line: the strategy and the UID or the range it names ('MustRunAsRange 1000-2000')."""
    s = _d(scc.get('runAsUser'))
    kind = text(s.get('type'))
    if s.get('uid') is not None:
        return f"{kind} {text(s['uid'])}".strip()
    if s.get('uidRangeMin') is not None or s.get('uidRangeMax') is not None:
        return f"{kind} {text(s.get('uidRangeMin'))}-{text(s.get('uidRangeMax'))}".strip()
    return kind


def selinux(scc):
    s = _d(scc.get('seLinuxContext'))
    options = _d(s.get('seLinuxOptions'))
    label = ':'.join(text(options.get(k)) for k in ('user', 'role', 'type', 'level') if options.get(k))
    return text(s.get('type')), label


def groups_rule(strategy):
    """fsGroup / supplementalGroups as one line: the strategy and its ranges."""
    s = _d(strategy)
    return ' '.join(p for p in (text(s.get('type')), _ranges(s)) if p)


def host_access(scc):
    """What of the host the SCC lets a pod use: ['network', 'PID', ...]."""
    return [words for key, words in HOST if scc.get(key) is True]


def capabilities(value, every='*'):
    """A capability list as text: 'every capability' for the name that stands for all of them (* in an allowed
    list, ALL in a dropped one), 'none' for an empty or absent list."""
    names = _names(value)
    return f'every capability ({every})' if every in names else (', '.join(names) or 'none')


def admitted(directory):
    """({SCC name: [(namespace, pod)]}, how many pods the gather holds, how many of them name an SCC): from the pods'
    annotation openshift.io/scc - the Security pages' one read of the pods."""
    from parsers.mustgather import sec_workloads     # here: sec_admission imports this module
    inv = sec_workloads.inventory(directory)
    by = {}
    for ns, pod, name in inv['pod_scc']:
        if name:
            by.setdefault(name, []).append((ns, pod))
    return by, inv['pods'], sum(len(v) for v in by.values())


def describe(name, scc, users, have_pods):
    """An SCC as the shared page's `_row`, `_sort`, `_state`, `_facets` and the Summary and tables of its detail."""
    shipped = name in SHIPPED
    host = host_access(scc)
    sel_type, sel_label = selinux(scc)
    volumes = _names(scc.get('volumes'))
    volumes_text = 'every volume type (*)' if '*' in volumes else (', '.join(volumes) or 'none')
    run_text = run_as(scc)
    priority = scc.get('priority')
    scc['_state'] = {'kind': 'muted' if shipped else 'info', 'text': origin(name),
                     'why': 'one of the SCCs OpenShift ships (its settings may still have been edited)' if shipped else 'not one of the SCCs OpenShift ships: created on this cluster, by an administrator or an installed operator'}
    scc['_row'] = {'priority': text(priority) if priority is not None else '-', 'privileged': _kinds.yes_no(scc.get('allowPrivilegedContainer') is True), 'host': ', '.join(host) or 'none',
                   'runas': run_text or '-', 'selinux': sel_type or '-',
                   'volumes': 'every type' if '*' in volumes else (_kinds.plural_s(len(volumes), 'type') if volumes else 'none'), 'pods': str(len(users)) if have_pods else '-'}
    scc['_sort'] = {'priority': priority if isinstance(priority, int) and not isinstance(priority, bool) else -1, 'pods': len(users) if have_pods else -1,
                    'volumes': 10 ** 6 if '*' in volumes else len(volumes)}
    scc['_titles'] = {'volumes': volumes_text, **({} if have_pods else {'pods': 'no pod is in this must-gather: how many were admitted under this SCC is not known'})}
    scc['_facets'] = {'origin': [origin(name)], 'privileged': [scc['_row']['privileged']]}
    d = scc['_detail']
    d['findings'] = []      # a list, not a judgement
    flex = [text(_d(f).get('driver')) for f in scc.get('allowedFlexVolumes') or [] if _d(f).get('driver')]
    d['summary'] = [
        ['Origin', _kinds.badge(scc['_state']['kind'], origin(name))],
        ['Priority', text(priority) if priority is not None else 'none (counts as 0)'],
        ['Privileged containers', _allowed(scc.get('allowPrivilegedContainer'))],
        ['Privilege escalation', _allowed(scc.get('allowPrivilegeEscalation')) + (f" (default for a container: {_kinds.yes_no(scc['defaultAllowPrivilegeEscalation'] is True)})" if scc.get('defaultAllowPrivilegeEscalation') is not None else '')],
        ['Run as user', (run_text + (' (a UID of the range the namespace is annotated with)' if run_text == 'MustRunAsRange' else '')) or 'not set'],
        ['SELinux context', ' '.join(p for p in (sel_type, sel_label) if p) or 'not set'],
        ['FSGroup', groups_rule(scc.get('fsGroup')) or 'not set'],
        ['Supplemental groups', groups_rule(scc.get('supplementalGroups')) or 'not set'],
        ['User namespace', text(scc.get('userNamespaceLevel'))],
        ['Volumes', volumes_text],
        ['Flex volume drivers', ', '.join(flex)],
        ['Allowed capabilities', capabilities(scc.get('allowedCapabilities'))],
        ['Default added capabilities', capabilities(scc.get('defaultAddCapabilities'))],
        ['Required dropped capabilities', capabilities(scc.get('requiredDropCapabilities'), every='ALL')],
        ['Host network', _allowed(scc.get('allowHostNetwork'))], ['Host PID', _allowed(scc.get('allowHostPID'))], ['Host IPC', _allowed(scc.get('allowHostIPC'))],
        ['Host ports', _allowed(scc.get('allowHostPorts'))], ['Host paths (hostPath volumes)', _allowed(scc.get('allowHostDirVolumePlugin'))],
        ['Read-only root filesystem', 'required' if scc.get('readOnlyRootFilesystem') is True else ('not required' if scc.get('readOnlyRootFilesystem') is False else 'not set')],
        ['Seccomp profiles', ', '.join(_names(scc.get('seccompProfiles'))) or 'not set'],
        ['Allowed unsafe sysctls', ', '.join(_names(scc.get('allowedUnsafeSysctls')))],
        ['Forbidden sysctls', ', '.join(_names(scc.get('forbiddenSysctls')))],
        ['Users', _kinds.lines(_names(scc.get('users'))) or 'none named'],
        ['Groups', _kinds.lines(_names(scc.get('groups'))) or 'none named'],
        ['Granted through RBAC', 'not in the object: a role with the verb "use" on this SCC, bound to a user or a service account (Security > RBAC shows what a must-gather holds of it)'],
        ['Pods admitted', (_kinds.plural_s(len(users), 'pod') + ' of this must-gather') if have_pods else 'not in this must-gather: it holds no pod'],
    ]
    d['tables'] = [_kinds.table('Pods admitted', [('Namespace', 'narrow'), ('Pod', 'wrap')], [[ns, _kinds.link(pod, 'pod', f'{ns}/{pod}', title='Open the Pod')] for ns, pod in users],
                                empty='No pod of this must-gather was admitted under this SCC (annotation openshift.io/scc).' if have_pods else 'Not in this must-gather: it holds no pod.')]
    d['actions'] = [{'label': 'Open SCC checks', 'tab': 'security', 'sub_tab': 'sec_admission', 'query': 'SCC', 'title': 'Security > SCC & Admission, searched for the SCC checks (A6, A7)'}]
    if users:
        d['actions'].append({'label': 'Open workload security', 'tab': 'security', 'sub_tab': 'sec_workloads', 'query': name, 'title': 'Security > Workload Security, searched for this SCC: the workloads admitted under it'})


def findings_for(result, by, npods, nnamed):
    """The Findings strip: how many SCCs are listed and where they come from, the pods that name an SCC the gather does
    not hold, what is not in the gather (with the place looked for). Nothing is judged: no line is good, warn or bad
    but the one for a file that could not be read."""
    out = []
    bf = _kinds.unreadable_finding(result.get('_unreadable') or [], KIND)
    if bf:
        out.append(bf)
    names = [name for _ns, name, _obj in _kinds.objects(result)]
    if not names:
        return sort_findings(out + [no_data(*NONE)])
    custom = [n for n in names if n not in SHIPPED]
    out.append(finding('info', f"{len(names)} SecurityContextConstraints: {len(names) - len(custom)} shipped by OpenShift, {len(custom)} custom",
                       (', '.join(custom[:8]) + (' …' if len(custom) > 8 else '') + ' - ' if custom else '') + 'a list of their settings; Security > SCC & Admission judges them', count=len(names)))
    if not npods:
        out.append(no_data('No pods in this must-gather', ['namespaces/*/pods/*/*.yaml', 'namespaces/*/core/pods.yaml'], 'how many pods were admitted under an SCC is not known'))
    else:
        out.append(finding('info', f"{nnamed} of {_kinds.plural_s(npods, 'pod')} name the SCC they were admitted under", 'annotation openshift.io/scc; only the namespaces that were collected', count=nnamed))
        gone = {n: len(v) for n, v in by.items() if n not in names}
        if gone:
            out.append(finding('info', f"{_kinds.plural_s(sum(gone.values()), 'pod')} admitted under an SCC that is not in this must-gather",
                               ', '.join(f"{n} ({c})" for n, c in sorted(gone.items())[:8]) + (' …' if len(gone) > 8 else '') + f"; looked for {LOOKED[0]}", count=sum(gone.values())))
    return sort_findings(out)


def parse(directory):
    result = _kinds.read(directory, PLURAL, KIND, 'the SCC', GROUP, cluster=True)
    by, npods, nnamed = admitted(directory)
    for _ns, name, scc in _kinds.objects(result):
        for key in ('spec', 'status'):      # an SCC has neither: the reader's empty ones are not the object's
            if scc.get(key) == {}:
                del scc[key]
        describe(name, scc, sorted(by.get(name) or []), npods > 0)
    return _kinds.finish(result, PAGE, directory, NONE, None, findings=findings_for(result, by, npods, nnamed))


def findings(directory):
    return _kinds.recalled(PAGE, directory, parse, NONE)
