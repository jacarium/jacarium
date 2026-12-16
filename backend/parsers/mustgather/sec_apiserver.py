"""Security > API Server & Encryption of a must-gather: how the API is served and stored (checks B1-B5, D7, and
two cluster settings beside them: D9 - a user name and password in the cluster-wide proxy's URL, which is never
shown; D10 - the Cloud Credential Operator's mode on a cloud platform).

Read: cluster-scoped-resources/config.openshift.io/apiservers (the APIServer `cluster`: audit profile, etcd
encryption, TLS profile, CORS), the IngressControllers' TLS profile (namespaces/openshift-ingress-operator/
operator.openshift.io/ingresscontrollers), spec.unsupportedConfigOverrides of every cluster-scoped
operator.openshift.io object (the keys of an override are named, its values are not), and one field - fips - of the
install config in the ConfigMap cluster-config-v1 of kube-system: the rest of that document is never parsed."""
import glob
import os
import re
from urllib.parse import urlsplit

from parsers.mustgather import _kinds, _objects, _seccheck as sc
from parsers import reportfs

SUB = 'sec_apiserver'
PAGE = sc.checks_page(SUB, 'API server checks')
ANY_ORIGIN = {'', '.*', '.+', '*', '(.*)', '(.+)'}
OLD_TLS = {'VersionTLS10', 'VersionTLS11'}
WEAK_CIPHER = re.compile(r'RC4|3DES|DES-CBC|NULL|EXPORT|MD5|anon|^DES-|-DES-', re.I)
NO_CLOUD = {'', 'None', 'BareMetal', 'External'}
RE_FIPS = re.compile(r'^fips:\s*["\']?(true|false)\b', re.I | re.M)
text = _kinds.text


def weak_tls(profile):
    """'' or why a tlsSecurityProfile is weak (Old, or Custom below TLS 1.2). No profile is Intermediate."""
    if not isinstance(profile, dict):
        return ''
    kind = text(profile.get('type'))
    if kind == 'Old':
        return 'profile Old (TLS 1.0)'
    least = text(sc.dig(profile, 'custom', 'minTLSVersion'))
    if kind == 'Custom' and least in OLD_TLS:
        return f'profile Custom with minTLSVersion {least}'
    weak = [text(c) for c in sc.dig(profile, 'custom', 'ciphers') or [] if WEAK_CIPHER.search(text(c))] if kind == 'Custom' else []
    if weak:
        return f"profile Custom with weak ciphers: {', '.join(weak[:4])}"
    return ''


def any_origin(pattern):
    p = text(pattern).strip()
    p = re.sub(r'^\(\?i\)', '', p)
    p = p.lstrip('^').rstrip('$')
    p = re.sub(r'^(https\?|https|http)?(://|//)', '', p)
    return p in ANY_ORIGIN


def operator_overrides(directory):
    """([(kind, name, the override's top-level keys)], whether any operator.openshift.io object was read)."""
    root = _objects.root_of(directory)
    base = os.path.join(glob.escape(root), 'cluster-scoped-resources', 'operator.openshift.io')
    found, seen, read = [], set(), False
    for path in sorted(reportfs.glob(os.path.join(base, '*.yaml')) + reportfs.glob(os.path.join(base, '*', '*.yaml'))):
        try:
            items = _objects.load(root, path, None, _objects.MAX_FILE_BYTES)
        except Exception:  # noqa: BLE001 - unreadable: not judged from this file
            continue
        for obj in items:
            name, kind = text(sc.dig(obj, 'metadata', 'name')), text(obj.get('kind'))
            if not name or (kind, name) in seen:
                continue
            seen.add((kind, name))
            read = True
            over = sc.dig(obj, 'spec', 'unsupportedConfigOverrides')
            if over:
                found.append((kind, name, sorted(text(k) for k in over)[:8] if isinstance(over, dict) else []))
    return found, read


def evaluate(directory):
    out = []
    servers, looked = sc.cluster(directory, 'apiservers', 'APIServer', 'config.openshift.io')
    api = servers.get('cluster') or next(iter(servers.values()), None)
    ingress = _kinds.read(directory, 'ingresscontrollers', 'IngressController', '', 'operator.openshift.io', details=False)
    weak = [sc.item(name, weak_tls(obj['spec'].get('tlsSecurityProfile')), ns, 'IngressController', 'spec.tlsSecurityProfile') for ns, name, obj in _kinds.objects(ingress) if weak_tls(obj['spec'].get('tlsSecurityProfile'))]
    if api is None:
        out += [sc.missing(c, 'No APIServer configuration in this must-gather', looked) for c in ('B1', 'B2')]
        out.append(sc.violation('B3', weak, 'the APIServer configuration is not in the must-gather: only the IngressControllers were judged') if weak
                   else sc.missing('B3', 'No APIServer configuration in this must-gather', looked))
        out.append(sc.missing('B4', 'No APIServer configuration in this must-gather', looked))
    else:
        spec = api['spec']
        audit = spec.get('audit') if isinstance(spec.get('audit'), dict) else {}
        off = [sc.item('cluster', 'audit profile None: no API request is logged', kind='APIServer', field='spec.audit.profile')] if text(audit.get('profile')) == 'None' else []
        off += [sc.item('cluster', f"audit profile None for group {text(r.get('group'))}", kind='APIServer', field='spec.audit.customRules') for r in audit.get('customRules') or [] if isinstance(r, dict) and text(r.get('profile')) == 'None']
        out.append(sc.judged('B1', off, f"profile {text(audit.get('profile')) or 'Default'}"))
        enc = text(sc.dig(spec, 'encryption', 'type'))
        out.append(sc.judged('B2', [] if enc and enc != 'identity' else [sc.item('cluster', f"encryption type {enc or 'not set'}: Secrets are stored in etcd as plain text", kind='APIServer', field='spec.encryption.type')], f"type {enc}" if enc else ''))
        why = weak_tls(spec.get('tlsSecurityProfile'))
        out.append(sc.judged('B3', ([sc.item('cluster', why, kind='APIServer', field='spec.tlsSecurityProfile')] if why else []) + weak,
                             f"API server profile {text(sc.dig(spec, 'tlsSecurityProfile', 'type')) or 'Intermediate (the default)'}; {_kinds.plural_s(len(list(_kinds.objects(ingress))), 'IngressController')} read"))
        broad = [text(o) for o in spec.get('additionalCORSAllowedOrigins') or [] if any_origin(o)]
        out.append(sc.judged('B4', [sc.item('cluster', f'the pattern {o!r} matches every origin', kind='APIServer', field='spec.additionalCORSAllowedOrigins') for o in broad]))
    over, read = operator_overrides(directory)
    if not read:
        out.append(sc.missing('B5', 'No operator configuration in this must-gather', ['cluster-scoped-resources/operator.openshift.io/*/*.yaml', 'cluster-scoped-resources/operator.openshift.io/*.yaml']))
    else:
        out.append(sc.judged('B5', [sc.item(name, 'unsupportedConfigOverrides is set' + (f": {', '.join(keys)}" if keys else ''), kind=kind, field='spec.unsupportedConfigOverrides') for kind, name, keys in over]))
    # D7: one field of the install config, by a line match - the document is not parsed, nothing else of it is kept
    maps, looked = sc.in_namespace(directory, 'kube-system', 'configmaps', 'ConfigMap')
    cm = (maps or {}).get('cluster-config-v1')
    if cm is None:
        out.append(sc.missing('D7', 'No install config (ConfigMap cluster-config-v1) in this must-gather', looked))
    else:
        data = cm.get('data') if isinstance(cm.get('data'), dict) else {}
        m = RE_FIPS.search(text(data.get('install-config')))
        fips = bool(m and m.group(1).lower() == 'true')
        out.append(sc.judged('D7', [] if fips else [sc.item('cluster-config-v1', 'fips is not true' if m else 'fips is not set (false)', ns='kube-system', kind='ConfigMap', field='data.install-config: fips')], 'fips: true' if fips else ''))
    return out + [proxy(directory), cloud_credentials(directory)]


def proxy(directory):
    """D9: a user name and password in the cluster-wide proxy's URL. The URL is only parsed; it never enters a result."""
    proxies, looked = sc.cluster(directory, 'proxies', 'Proxy', 'config.openshift.io')
    obj = proxies.get('cluster') or next(iter(proxies.values()), None)
    if obj is None:
        return sc.missing('D9', 'No proxy configuration in this must-gather', looked)
    found, used = [], []
    for part in ('spec', 'status'):
        for key in ('httpProxy', 'httpsProxy'):
            url = text(sc.dig(obj, part, key))
            if not url:
                continue
            used.append(key)
            try:
                has = bool(urlsplit(url).password or urlsplit(url).username)
            except ValueError:
                has = '@' in url
            if has and not any(i['field'].endswith(key) for i in found):
                found.append(sc.item('cluster', f'{key} carries a user name or a password (not shown): every pod and node that uses the proxy sees it', kind='Proxy', field=f'{part}.{key}'))
    return sc.judged('D9', found, 'a proxy is configured' if used else 'no cluster-wide proxy')


def cloud_credentials(directory):
    """D10: on a cloud platform, whether the cloud's administrator credential stays in the cluster (mint or
    passthrough mode) - read from the CloudCredential operator configuration and the Infrastructure's platform."""
    infra, looked_i = sc.cluster(directory, 'infrastructures', 'Infrastructure', 'config.openshift.io')
    creds, looked_c = sc.cluster(directory, 'cloudcredentials', 'CloudCredential', 'operator.openshift.io')
    obj = infra.get('cluster') or next(iter(infra.values()), None)
    cc = creds.get('cluster') or next(iter(creds.values()), None)
    if obj is None or cc is None:
        return sc.missing('D10', 'No cloud credential configuration in this must-gather', looked_c + looked_i)
    platform = text(sc.dig(obj, 'status', 'platformStatus', 'type') or sc.dig(obj, 'status', 'platform'))
    if platform in NO_CLOUD:
        return sc.not_applicable('D10', f"platform {platform or 'None'}: no cloud credential")
    mode = text(sc.dig(cc, 'spec', 'credentialsMode'))
    if mode == 'Manual':
        return sc.passed('D10', f'credentialsMode Manual on {platform}')
    return sc.violation('D10', [sc.item('cluster', f"credentialsMode {mode or 'not set (the operator mints or passes through the root credential)'} on {platform}: the cloud's administrator credential is a Secret of kube-system",
                                        kind='CloudCredential', field='spec.credentialsMode')])


def parse(directory):
    return sc.page_result(evaluate(directory), PAGE, directory)


def findings(directory):
    return sc.recalled(PAGE, directory, parse)
