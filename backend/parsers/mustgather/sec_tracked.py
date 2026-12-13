"""Security > Tracked Issues of a must-gather: the selected public issues of the catalogue
(parsers/_tracked/catalogue.py) that a must-gather can answer, each with a verdict - Affected, Mitigated, Not
affected, Can't tell (parsers/_tracked/core.py; "can't tell" is never a pass).

The rule 'eso_olm_classic' (CVE-2026-130877, External Secrets Operator for Red Hat OpenShift). What a default
must-gather holds of it was checked against the code that writes a gather (openshift/must-gather
collection-scripts/gather and gather_olm; oc pkg/cli/admin/inspect; the manifests of operator-framework-olm; read
2026-12-13):

    collected       the operator's ClusterServiceVersion and Subscription: gather_olm runs `oc adm inspect -A olm`,
                    and both kinds are in the CRD category `olm` - namespaces/<ns>/operators.coreos.com/<plural>/
    collected       the ClusterVersion: `clusterversion` is in the gather script's own list -
                    cluster-scoped-resources/config.openshift.io/clusterversions/version.yaml
    collected       the OLMConfig `cluster`: its CRD is in the category `olm` too, cluster-scoped -
                    cluster-scoped-resources/operators.coreos.com/olmconfigs/cluster.yaml
    not collected   the ClusterRoles OLM generates for the operator's APIs: ClusterRoles are written only as a
                    ClusterOperator's related objects (one that is there is shown as evidence)
    not collected   the SecretStores themselves and the operator's namespace (it is no related object)

So: installed or not and the role-aggregation setting are judged. The OpenShift release is shown, not judged: the
public pages name OpenShift Container Platform 4 and 5 without a first release. The one mitigation is the public
bulletin's: role aggregation turned off in the OLMConfig `cluster`.

Signs of exploitation (an entry's `signs`): a link to the Audit page with the entry's filters set. The audit logs
are NOT read here - a real gather holds millions of events, and they are read when the Audit page is opened; only
the directory is looked at. A default must-gather holds none (gather_audit_logs is a script of its own): then the
row says "Audit logs not collected" with what to run, never a pass.

The mitigation seen reads Mitigated; the detail shows its state. Nothing here reads a Secret or a store's contents."""
import re

from parsers._tracked import core
from parsers.mustgather import _kinds, _olm, _seccheck as sc

SUB = core.SUB
PAGE = core.page('must-gather')
REPORT = 'mustgather'
ESO_API = 'external-secrets.io'
ESO_STORES = ('secretstores', 'clustersecretstores')
ESO_NAME = 'external-secrets-operator'          # in the CSV's name and the Subscription's package, Red Hat's and the community's
RED_HAT_PACKAGE = 'openshift-external-secrets-operator'
RED_HAT_CATALOG = 'redhat-operators'
AGGREGATE = ('rbac.authorization.k8s.io/aggregate-to-admin', 'rbac.authorization.k8s.io/aggregate-to-edit')
WRITE_VERBS = {'create', 'update', 'patch', '*'}
text = _kinds.text


def _open(label, sub_tab, query='', tab='workloads'):
    return {'label': label, 'tab': tab, 'sub_tab': sub_tab, 'query': query, 'title': label}


ACTIONS = {'CVE-2026-130877': [_open('Open ClusterServiceVersions', 'clusterserviceversion', ESO_NAME), _open('Open Subscriptions', 'subscription', ESO_NAME)]}


def _olm_objects(directory, plural, kind):
    """[(namespace, name, object)] of an OLM kind, read without the details (the kind's own page shows them)."""
    return list(_olm.objects(_kinds.read(directory, plural, kind, '', _olm.GROUP, details=False)))


def minor_of(version):
    """'4.16.12' -> (4, 16); None when it is no version."""
    m = re.match(r'^(\d+)\.(\d+)', text(version))
    return (int(m.group(1)), int(m.group(2))) if m else None


def cluster_version(directory):
    """(the cluster's version or '', where it was looked for)."""
    got, looked = sc.cluster(directory, 'clusterversions', 'ClusterVersion', 'config.openshift.io')
    obj = got.get('version') or next(iter(got.values()), {})
    version = text(sc.dig(obj, 'status', 'desired', 'version'))
    if not version:
        history = sc.dig(obj, 'status', 'history')
        version = text(history[0].get('version')) if isinstance(history, list) and history and isinstance(history[0], dict) else ''
    return version, looked


def eso_install(directory):
    """What OLM Classic holds of External Secrets Operator: {'csvs', 'subs' ([(ns, name, object)]), 'any' (the
    gather holds OLM objects at all), 'red_hat' (True, False, or None when nothing says whose build it is)}."""
    csvs = _olm_objects(directory, 'clusterserviceversions', 'ClusterServiceVersion')
    subs = _olm_objects(directory, 'subscriptions', 'Subscription')
    mine = [(ns, n, o) for ns, n, o in csvs if ESO_NAME in n]
    own = [c for c in mine if 'olm.copiedFrom' not in (o_labels(c[2]))] or mine      # a copied CSV only repeats the installed one
    my_subs = [(ns, n, o) for ns, n, o in subs if ESO_NAME in text(sc.dig(o, 'spec', 'name')) or ESO_NAME in n]
    packages = [text(sc.dig(o, 'spec', 'name')) for _ns, _n, o in my_subs]
    catalogs = [text(sc.dig(o, 'spec', 'source')) for _ns, _n, o in my_subs]
    providers = [text(sc.dig(o, 'spec', 'provider', 'name')) for _ns, _n, o in own]
    if RED_HAT_PACKAGE in packages or RED_HAT_CATALOG in catalogs or any('red hat' in p.lower() for p in providers):
        red_hat = True
    else:      # another provider or another catalogue is named: not Red Hat's; nothing named: not known
        red_hat = False if any(providers) or any(catalogs) else None
    return {'csvs': own, 'subs': my_subs, 'any': bool(csvs or subs), 'red_hat': red_hat}


def o_labels(obj):
    labels = sc.dig(obj, 'metadata', 'labels')
    return labels if isinstance(labels, dict) else {}


def role_aggregation(directory):
    """(state, note, where) of the mitigation 'role aggregation off': the OLMConfig `cluster`."""
    got, looked = sc.cluster(directory, 'olmconfigs', 'OLMConfig', _olm.GROUP)
    cfg = got.get('cluster')
    if cfg is None:
        return core.NOT_COLLECTED, 'No OLMConfig in this must-gather.', looked[0]
    where = f'cluster-scoped-resources/{_olm.GROUP}/olmconfigs/cluster.yaml'
    agg = sc.dig(cfg, 'spec', 'features', 'roleAggregation')
    agg = agg if isinstance(agg, dict) else {}
    if agg.get('disable') is not True:
        return core.NOT_SEEN, 'spec.features.roleAggregation.disable is not true.', where
    kept = [text(a.get('kind')) for a in agg.get('enableAPIs') or [] if isinstance(a, dict) and text(a.get('group')).endswith(ESO_API)]
    if kept:
        return core.NOT_SEEN, f"Aggregation is off, but enableAPIs keeps {', '.join(sorted(kept)[:4])}.", where
    return core.SEEN, 'spec.features.roleAggregation.disable is true.', where


def aggregated_roles(directory):
    """The ClusterRoles in the gather that write the secret stores and are aggregated into admin or edit: [name]."""
    roles, _looked = sc.cluster(directory, 'clusterroles', 'ClusterRole', 'rbac.authorization.k8s.io')
    out = []
    for name, role in sorted(roles.items()):
        if not any(text(o_labels(role).get(k)) == 'true' for k in AGGREGATE):
            continue
        for rule in role.get('rules') or []:
            if isinstance(rule, dict) and any(text(g).endswith(ESO_API) for g in rule.get('apiGroups') or []) and any(text(r) in ESO_STORES or text(r) == '*' for r in rule.get('resources') or []) \
                    and WRITE_VERBS & {text(v) for v in rule.get('verbs') or []}:
                out.append(name)
                break
    return out


def eso_olm_classic(entry, directory):
    """CVE-2026-130877: the operator installed through OLM Classic, without the mitigation. The public pages name
    OpenShift Container Platform 4 and 5 without a first release: the cluster's version is shown, not judged."""
    eso = eso_install(directory)
    if not eso['any']:
        return core.cant_tell(entry, 'No OLM objects in this must-gather.', [core.evidence('ClusterServiceVersions, Subscriptions', 'none', _olm.looked('clusterserviceversions')[1])], key='olm')
    rows = [core.evidence('ClusterServiceVersion', f'{ns}/{n}', f'namespaces/{ns}/{_olm.GROUP}/clusterserviceversions', _kinds.link(f'{ns}/{n}', 'clusterserviceversion', key=f'{ns}/{n}')) for ns, n, _o in eso['csvs'][:4]]
    rows += [core.evidence('Subscription', f"{ns}/{n}, package {text(sc.dig(o, 'spec', 'name')) or '-'}", f'namespaces/{ns}/{_olm.GROUP}/subscriptions', _kinds.link(f'{ns}/{n}', 'subscription', key=f'{ns}/{n}'))
             for ns, n, o in eso['subs'][:4]]
    if not eso['csvs'] and not eso['subs']:
        return core.not_affected('External Secrets Operator is not installed through OLM Classic.', [core.evidence('ClusterServiceVersion, Subscription of the operator', 'none', _olm.looked('clusterserviceversions')[1])])
    if not eso['red_hat']:
        why = 'The installed build is not Red Hat\'s.' if eso['red_hat'] is False else 'The gather does not say whose build is installed.'
        return core.cant_tell(entry, why + ' The sources cover Red Hat\'s build.', rows, key='build')
    version, looked = cluster_version(directory)
    minor = minor_of(version)
    rows.append(core.evidence('OpenShift', version, 'cluster-scoped-resources/config.openshift.io/clusterversions/version.yaml') if minor else core.evidence('OpenShift', 'not in this must-gather', looked[0]))
    signals = [core.mitigation(entry, 'role_aggregation', *role_aggregation(directory))]
    roles = aggregated_roles(directory)
    if roles:
        rows.append(core.evidence('ClusterRoles aggregated into admin or edit', ', '.join(roles[:4]) + (' …' if len(roles) > 4 else ''), 'cluster-scoped-resources/rbac.authorization.k8s.io/clusterroles'))
    seen = [s for s in signals if s['state'] == core.SEEN]
    where = f"Installed through OLM Classic on OpenShift {minor[0]}.{minor[1]}." if minor else 'Installed through OLM Classic.'
    if seen:
        return core.mitigated(f"{where} Role aggregation is turned off.", rows, signals)
    unknown = [s for s in signals if s['state'] == core.NOT_COLLECTED]
    hint = core.hint_of(entry, 'olmconfig') if unknown else ''
    return core.affected(f"{where} No mitigation seen" + (f", {len(unknown)} not collected." if unknown else '.'), rows, signals, hint)


RULES = {'eso_olm_classic': eso_olm_classic}
NO_AUDIT = ('Audit logs not collected', 'Run: oc adm must-gather -- /usr/bin/gather_audit_logs')


def signs_for(directory):
    """(entry) -> the entry's sign with its link to the Audit page, or "Audit logs not collected". The logs are
    not opened: whether there are any is a walk of audit_logs/ (the Audit page counts the events when it is opened)."""
    from parsers.mustgather import audit
    have = []

    def one(entry):
        fields = (entry.get('signs_link') or {}).get('audit')
        if not entry.get('signs') or not fields:
            return None
        if not have:
            have.append(bool(audit.audit_files(directory)))
        if not have[0]:
            return core.sign(entry, _kinds.badge('muted', NO_AUDIT[0]), f'{NO_AUDIT[1]}. {core.SIGN_NOTE}')
        said = audit.filters_text(fields)
        return core.sign(entry, _kinds.link('Open the events on the Audit page', None, tab='audit', query=audit.filters_query(fields), title='The Audit page with the filters: ' + said),
                         f'The list also shows the operator\'s own writes. {core.SIGN_NOTE}')
    return one


def evaluate(directory):
    """[(entry, result)] of the must-gather's entries."""
    return core.evaluate(REPORT, RULES, directory)


def parse(directory):
    results = evaluate(directory)
    return _kinds.finish(core.objects(results, ACTIONS, signs_for(directory)), PAGE, directory, None, None, findings=core.findings_of(results))


def findings(directory):
    from parsers.findings import finding, recall
    from parsers.mustgather._common import resolve_data_dir
    return recall((SUB, resolve_data_dir(directory)), lambda: parse(directory)) or [finding('info', *core.NOT_A_SCAN)]
