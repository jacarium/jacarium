"""Security > Image Policy of a must-gather: where images may come from and whether they are verified (checks
C1-C4), with the registries the workloads really pull from (C5, C6: judged per workload on Workload Security,
summed up here per registry) and whether the internal registry is exposed (C7: the image registry operator's
configuration).

Read: cluster-scoped-resources/config.openshift.io/images (the Image `cluster`: registrySources,
allowedRegistriesForImport), .../clusterimagepolicies, and the images of the pods and pod templates."""
from parsers.mustgather import _kinds, _seccheck as sc, sec_workloads

SUB = 'sec_images'
PAGE = sc.checks_page(SUB, 'Image policy checks')
GROUP = 'config.openshift.io'
ACTIONS = {c: [{'label': 'Open workloads', 'tab': sc.TAB, 'sub_tab': sec_workloads.SUB, 'query': c, 'title': 'Workload Security, searched for the check'}] for c in ('C5', 'C6')}
text = _kinds.text


def registries(directory):
    """C5 / C6 per registry instead of per workload: [result]. A registry's row says how many workloads pull from
    it and how many of their images are not pinned."""
    inv = sec_workloads.inventory(directory)
    if not inv['workloads']:
        return [sc.missing(c, *sec_workloads.NONE) for c in ('C5', 'C6')]
    per = {}
    for w in inv['workloads']:
        for c, _where in sec_workloads.containers_of(w['spec']):
            image = text(c.get('image'))
            if not image:
                continue
            registry, _tag, pinned = sec_workloads.image_parts(image)
            r = per.setdefault(registry, {'workloads': set(), 'unpinned': set(), 'expected': True})
            r['workloads'].add((w['ns'], w['kind'], w['name']))
            if not pinned:
                r['unpinned'].add((w['ns'], w['kind'], w['name']))
            if not sec_workloads.expected_registry(image):
                r['expected'] = False
    note = f"{_kinds.plural_s(len(per), 'registry').replace('registrys', 'registries')} used by {_kinds.plural_s(len(inv['workloads']), 'workload')}: " + ', '.join(sorted(per)[:8]) + (' …' if len(per) > 8 else '')
    c5 = [sc.item(reg, f"{_kinds.plural_s(len(r['workloads']), 'workload')} pull from it: " + ', '.join(sorted(f'{ns}/{n}' for ns, _k, n in r['workloads'])[:4]) + (' …' if len(r['workloads']) > 4 else ''), kind='Registry', field='image')
          for reg, r in sorted(per.items()) if not r['expected']]
    c6 = [sc.item(reg, f"{len(r['unpinned'])} of {_kinds.plural_s(len(r['workloads']), 'workload')} without a digest: " + ', '.join(sorted(f'{ns}/{n}' for ns, _k, n in r['unpinned'])[:4]) + (' …' if len(r['unpinned']) > 4 else ''), kind='Registry', field='image')
          for reg, r in sorted(per.items()) if r['unpinned']]
    return [sc.judged('C5', c5, note), sc.judged('C6', c6, note)]


def evaluate(directory):
    out = []
    images, looked = sc.cluster(directory, 'images', 'Image', GROUP)
    cfg = images.get('cluster') or next(iter(images.values()), None)
    if cfg is None:
        out += [sc.missing(c, 'No image configuration in this must-gather', looked) for c in ('C1', 'C2', 'C3')]
    else:
        spec = cfg['spec']
        src = spec.get('registrySources') if isinstance(spec.get('registrySources'), dict) else {}
        insecure = [text(r) for r in src.get('insecureRegistries') or []]
        out.append(sc.judged('C1', [sc.item(r, 'pulled without TLS verification', kind='Registry', field='spec.registrySources.insecureRegistries') for r in insecure]))
        allowed, blocked = src.get('allowedRegistries') or [], src.get('blockedRegistries') or []
        out.append(sc.judged('C2', [] if allowed or blocked else [sc.item('cluster', 'neither allowedRegistries nor blockedRegistries is set: any registry may be pulled from', kind='Image', field='spec.registrySources')],
                             f"{len(allowed)} allowed, {len(blocked)} blocked" if allowed or blocked else ''))
        imp = spec.get('allowedRegistriesForImport') or []
        out.append(sc.judged('C3', [] if imp else [sc.item('cluster', 'allowedRegistriesForImport is empty: an image stream may import from any registry', kind='Image', field='spec.allowedRegistriesForImport')],
                             f"{_kinds.plural_s(len(imp), 'registry').replace('registrys', 'registries')} allowed for import" if imp else ''))
    policies, looked = sc.cluster(directory, 'clusterimagepolicies', 'ClusterImagePolicy', GROUP)
    if cfg is None and not policies:
        out.append(sc.missing('C4', 'No ClusterImagePolicy in this must-gather', looked, 'none defined, a version without the resource, or a trimmed gather'))
    else:
        out.append(sc.judged('C4', [] if policies else [sc.item('cluster', 'no ClusterImagePolicy: image signatures are not verified', kind='ClusterImagePolicy')], ', '.join(sorted(policies)[:6])))
    configs, looked = sc.cluster(directory, 'configs', 'Config', 'imageregistry.operator.openshift.io')
    reg = configs.get('cluster') or next(iter(configs.values()), None)
    if reg is None:
        out.append(sc.missing('C7', 'No image registry configuration in this must-gather', looked))
    elif text(sc.dig(reg, 'spec', 'managementState')) == 'Removed':
        out.append(sc.not_applicable('C7', 'the internal registry is removed (managementState Removed)'))
    else:
        routes = [r for r in sc.dig(reg, 'spec', 'routes') or [] if isinstance(r, dict)]
        items = ([sc.item('cluster', 'defaultRoute: true - the internal registry is reachable from outside the cluster', kind='Config', field='spec.defaultRoute')] if sc.dig(reg, 'spec', 'defaultRoute') is True else []) + \
                [sc.item('cluster', f"route {text(r.get('name'))}: the internal registry is reachable from outside the cluster", kind='Config', field='spec.routes') for r in routes]
        out.append(sc.judged('C7', items))
    return out + registries(directory)


def parse(directory):
    return sc.page_result(evaluate(directory), PAGE, directory, ACTIONS)


def findings(directory):
    return sc.recalled(PAGE, directory, parse)
