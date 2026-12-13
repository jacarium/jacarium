"""Security > Authentication of a must-gather: who can log in and for how long (checks A1-A5, A9-A12).

A9-A11 read the identity providers of the same OAuth object (an LDAP URL's scheme and `insecure`, mappingMethod, a
GitHub provider's organizations / teams, a Google provider's hostedDomain); A12 the OAuthClients
(cluster-scoped-resources/oauth.openshift.io/oauthclients: a token's lifetime and the redirect URIs - never a
client's secret).

Read: cluster-scoped-resources/config.openshift.io/oauths (the OAuth `cluster`), .../authentications (an external
OIDC provider counts as an identity provider) and the names of the Secrets of kube-system (the kubeadmin Secret:
its presence, never its value). A file that is not in the gather leaves its checks unjudged, never passed."""
from parsers.mustgather import _kinds, _seccheck as sc

SUB = 'sec_auth'
PAGE = sc.checks_page(SUB, 'Authentication checks')
GROUP = 'config.openshift.io'
MAX_AGE = 86400
ACTIONS = {'A1': [{'label': 'Open secrets', 'tab': 'workloads', 'sub_tab': 'secret', 'query': 'kubeadmin', 'title': 'Workloads > Secret, searched for kubeadmin'}]}


def evaluate(directory):
    out = []
    oauths, looked = sc.cluster(directory, 'oauths', 'OAuth', GROUP)
    oauth = oauths.get('cluster') or next(iter(oauths.values()), None)
    auths, _ = sc.cluster(directory, 'authentications', 'Authentication', GROUP)
    external = any(_kinds.text(sc.dig(a, 'spec', 'type')) == 'OIDC' for a in auths.values())
    no_idp = False
    if oauth is None:
        out += [sc.missing(c, 'No OAuth configuration in this must-gather', looked) for c in ('A2', 'A3', 'A4', 'A5', 'A9', 'A10', 'A11')]
    else:
        spec = oauth['spec']
        idps = [p for p in spec.get('identityProviders') or [] if isinstance(p, dict)]
        no_idp = not idps and not external
        out.append(sc.judged('A2', [sc.item('cluster', 'spec.identityProviders is empty', kind='OAuth', field='spec.identityProviders')] if no_idp else [],
                             'an external OIDC provider is configured (authentications.config.openshift.io)' if external and not idps else f"{_kinds.plural_s(len(idps), 'identity provider')}"))
        out.append(sc.judged('A3', [sc.item(_kinds.text(p.get('name')), 'type HTPasswd', kind='IdentityProvider', field='spec.identityProviders[].type') for p in idps if _kinds.text(p.get('type')) == 'HTPasswd']))
        token = spec.get('tokenConfig') if isinstance(spec.get('tokenConfig'), dict) else {}
        out.append(sc.judged('A4', [] if token.get('accessTokenInactivityTimeout') else [sc.item('cluster', 'no inactivity timeout: an idle token stays valid until it expires', kind='OAuth', field='spec.tokenConfig.accessTokenInactivityTimeout')],
                             f"timeout {token.get('accessTokenInactivityTimeout')}" if token.get('accessTokenInactivityTimeout') else ''))
        out += providers(idps)
        age = token.get('accessTokenMaxAgeSeconds')
        long_lived = isinstance(age, int) and age > MAX_AGE
        out.append(sc.judged('A5', [sc.item('cluster', f"{age} seconds ({age // 3600} h), over {MAX_AGE}", kind='OAuth', field='spec.tokenConfig.accessTokenMaxAgeSeconds')] if long_lived else [],
                             f"{age} seconds" if isinstance(age, int) else 'not set: the default of 24 h'))
    secrets, looked = sc.in_namespace(directory, 'kube-system', 'secrets', 'Secret')
    if secrets is None:
        a1 = sc.missing('A1', 'No Secrets of kube-system in this must-gather', looked, 'secrets are not collected by default; trimmed gather')
    else:
        a1 = sc.judged('A1', [sc.item('kubeadmin', 'the installer\'s kubeadmin login still exists' + (' and no identity provider is configured' if no_idp else ''), ns='kube-system', kind='Secret',
                                      link=_kinds.link('kubeadmin', 'secret', 'kube-system/kubeadmin', title='Open the Secret'))] if 'kubeadmin' in secrets else [],
                       f"{_kinds.plural_s(len(secrets), 'Secret')} of kube-system read (names only)", severity='High' if no_idp else None)
    return [a1] + out + [clients(directory)]


def providers(idps):
    """[A9, A10, A11] of the identity providers: a directory reached without TLS, identities mapped by name, a
    public provider that lets any of its accounts in."""
    plain, mapped, anyone = [], [], []
    for p in idps:
        name, kind = _kinds.text(p.get('name')), _kinds.text(p.get('type'))
        ldap = p.get('ldap') if isinstance(p.get('ldap'), dict) else {}
        if kind == 'LDAP':
            url = _kinds.text(ldap.get('url')).lower()
            why = [w for w, on in (('insecure: true (no TLS to the directory)', ldap.get('insecure') is True), ('an ldap:// URL without StartTLS', url.startswith('ldap://') and ldap.get('insecure') is True)) if on][:1]
            if why:
                plain.append(sc.item(name, why[0] + ': the bind password and every user password cross the network in clear text', kind='IdentityProvider', field='spec.identityProviders[].ldap'))
        for key in ('basicAuth', 'keystone', 'requestHeader'):
            cfg = p.get(key) if isinstance(p.get(key), dict) else {}
            urls = [_kinds.text(cfg.get(k)) for k in ('url', 'loginURL', 'challengeURL')]
            if any(u.lower().startswith('http://') for u in urls):
                plain.append(sc.item(name, f'{kind}: an http:// URL', kind='IdentityProvider', field=f'spec.identityProviders[].{key}'))
        if _kinds.text(p.get('mappingMethod')) == 'add':
            mapped.append(sc.item(name, 'mappingMethod add: an identity of this provider joins the user of the same name, whoever created it', kind='IdentityProvider', field='spec.identityProviders[].mappingMethod'))
        gh = p.get('github') if isinstance(p.get('github'), dict) else {}
        if kind == 'GitHub' and not gh.get('organizations') and not gh.get('teams'):
            anyone.append(sc.item(name, 'GitHub without organizations or teams: every account of ' + ('that GitHub Enterprise instance' if gh.get('hostname') else 'github.com') + ' can log in', kind='IdentityProvider', field='spec.identityProviders[].github'))
        google = p.get('google') if isinstance(p.get('google'), dict) else {}
        if kind == 'Google' and not google.get('hostedDomain'):
            anyone.append(sc.item(name, 'Google without hostedDomain: every Google account can log in', kind='IdentityProvider', field='spec.identityProviders[].google.hostedDomain'))
    note = f"{_kinds.plural_s(len(idps), 'identity provider')} read"
    return [sc.judged('A9', plain, note), sc.judged('A10', mapped, note), sc.judged('A11', anyone, note)]


def clients(directory):
    """A12: the OAuthClients whose tokens never expire or live longer than a day, or that redirect to plain HTTP."""
    objs, looked = sc.cluster(directory, 'oauthclients', 'OAuthClient', 'oauth.openshift.io')
    if not objs:
        return sc.missing('A12', 'No OAuthClients in this must-gather', looked)
    found = []
    for name, c in sorted(objs.items()):
        age = c.get('accessTokenMaxAgeSeconds')
        if isinstance(age, int) and not isinstance(age, bool) and (age == 0 or age > MAX_AGE):
            found.append(sc.item(name, 'accessTokenMaxAgeSeconds 0: its tokens never expire' if age == 0 else f'accessTokenMaxAgeSeconds {age} ({age // 3600} h), over {MAX_AGE}', kind='OAuthClient', field='accessTokenMaxAgeSeconds'))
        plain = [u for u in (_kinds.text(x) for x in c.get('redirectURIs') or []) if u.lower().startswith('http://') and not u.lower().startswith(('http://localhost', 'http://127.0.0.1', 'http://[::1]'))]
        if plain:
            found.append(sc.item(name, f"{_kinds.plural_s(len(plain), 'redirect URI')} over plain http: the authorization code crosses the network in clear text", kind='OAuthClient', field='redirectURIs'))
    return sc.judged('A12', found, f"{_kinds.plural_s(len(objs), 'OAuthClient')} read (never a client's secret)")


def parse(directory):
    return sc.page_result(evaluate(directory), PAGE, directory, ACTIONS)


def findings(directory):
    return sc.recalled(PAGE, directory, parse)
