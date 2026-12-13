"""Security > Secrets & Config of a must-gather: secrets where they do not belong, and the certificates (checks F6,
E1-E3, A8 - the Secrets of type kubernetes.io/service-account-token: tokens that never expire - with W16 / X3 of
Workload Security summed up).

F6 reads the ConfigMaps (the Config Map page's files): a key whose name says password / token / private key, or a
value that holds a PEM private key header. Only the key's name is reported - a value is matched, never copied.

E1 / E2 are the TLS Secrets page's verdict (tls_secrets.parse: the auth.openshift.io/certificate-not-after
annotation against the gather's own time), plus the certificates the collected Secrets carry (tls.crt, ca.crt: the
public halves survive a must-gather, the keys do not) read with _certs.read_pem; E3 is that certificate's key
size and signature. Everything is compared with the collection time, never with today."""
import base64
import re

from parsers.mustgather import _certs, _kinds, _seccheck as sc, sec_workloads, tls_secrets
from parsers.mustgather._common import collection_time

SUB = 'sec_secrets'
PAGE = sc.checks_page(SUB, 'Secret and certificate checks')
KEY_NAME = re.compile(r'pass(word|wd)|secret|token|api[_.-]?key|private[_.-]?key|credential', re.I)
PRIVATE_KEY = re.compile(r'-----BEGIN (?:[A-Z ]+ )?PRIVATE KEY-----')
CERT_KEYS = ('tls.crt', 'ca.crt', 'service-ca.crt')
SOON_DAYS = tls_secrets.SOON_DAYS
ACTIONS = {
    'F6': [{'label': 'Open config maps', 'tab': 'workloads', 'sub_tab': 'configmap', 'query': '', 'title': 'Workloads > Config Map'}],
    **{c: [{'label': 'Open TLS secrets', 'tab': sc.TAB, 'sub_tab': 'tls_secrets', 'query': '', 'title': 'TLS Secret Expiration'}] for c in ('E1', 'E2', 'E3')},
    **{c: [{'label': 'Open workloads', 'tab': sc.TAB, 'sub_tab': sec_workloads.SUB, 'query': c, 'title': 'Workload Security, searched for the check'}] for c in ('W16', 'X3')},
}
text = _kinds.text


def configmap_secrets(directory):
    """([item], how many ConfigMaps were read): the keys that look like a secret, by name or by a private key
    header in the value. The value is only matched."""
    maps = _kinds.read(directory, 'configmaps', 'ConfigMap', '', 'core', details=False)
    found, n = [], 0
    for ns, name, obj in _kinds.objects(maps):
        n += 1
        data = obj.get('data') if isinstance(obj.get('data'), dict) else {}
        for key in sorted(data):
            value = data[key]
            why = 'a PEM private key' if isinstance(value, str) and PRIVATE_KEY.search(value) else ('the key name looks like a secret' if KEY_NAME.search(text(key)) and value not in (None, '') else '')
            if why:
                found.append(sc.item(name, f"key {text(key)}: {why} (value not shown)", ns, 'ConfigMap', f'data[{text(key)}]', _kinds.link(name, 'configmap', f'{ns}/{name}', title='Open the ConfigMap')))
    return found, n


def certificates(directory):
    """[{'ns', 'name', 'key' (tls.crt ...), 'cert' (_certs.read_pem), 'status', 'days_left', 'days_display'}] of the
    certificates the collected Secrets carry. A value must-gather blanked is not a certificate and is skipped."""
    now = collection_time(directory)
    secrets = _kinds.read(directory, 'secrets', 'Secret', '', 'core', details=False)
    out = []
    for ns, name, obj in _kinds.objects(secrets):
        data = obj.get('data') if isinstance(obj.get('data'), dict) else {}
        for key in CERT_KEYS:
            raw = data.get(key)
            if not isinstance(raw, str) or len(raw) > _certs.MAX_PEM_BYTES * 2:
                continue
            try:
                pem = base64.b64decode(raw, validate=False).decode('utf-8', 'replace')
            except Exception:  # noqa: BLE001 - not base64: not a certificate
                continue
            cert = _certs.read_pem(pem)
            if not cert:
                continue
            status, days_left, days_display = tls_secrets.expiry_status(cert.pop('expires'), now)
            out.append({'ns': ns, 'name': name, 'key': key, 'cert': cert, 'status': status, 'days_left': days_left, 'days_display': days_display})
    return out, sum(1 for _ in _kinds.objects(secrets))


def evaluate(directory):
    out = []
    found, n = configmap_secrets(directory)
    out.append(sc.judged('F6', found, f"{_kinds.plural_s(n, 'ConfigMap')} read") if n else sc.missing('F6', 'No config maps in this must-gather', _kinds.looked('configmaps', 'core')))
    out += sec_workloads.evaluate(directory, only=('W16', 'X3'))
    # A8: the token Secrets (the type is all that is read)
    all_secrets = list(_kinds.objects(_kinds.read(directory, 'secrets', 'Secret', '', 'core', details=False)))
    if not all_secrets:
        out.append(sc.missing('A8', 'No secrets in this must-gather', _kinds.looked('secrets', 'core'), 'trimmed gather'))
    else:
        tokens = [sc.item(name, 'a service account token that never expires' + (f" (of {text(sc.dig(obj, 'metadata', 'annotations', 'kubernetes.io/service-account.name'))})" if sc.dig(obj, 'metadata', 'annotations', 'kubernetes.io/service-account.name') else ''),
                          ns, 'Secret', 'type', _kinds.link(name, 'secret', f'{ns}/{name}', title='Open the Secret')) for ns, name, obj in all_secrets if text(obj.get('type')) == 'kubernetes.io/service-account-token']
        out.append(sc.judged('A8', tokens, f"{_kinds.plural_s(len(all_secrets), 'Secret')} read (name and type only)"))
    # the certificates: the TLS Secrets page's (by annotation) and the ones the Secrets carry (by the PEM)
    annotated = [t for t in (tls_secrets.parse(directory) or []) if t.get('status')]
    carried, nsecrets = certificates(directory)
    if not annotated and not nsecrets:
        return out + [sc.missing(c, 'No secrets in this must-gather', _kinds.looked('secrets', 'core'), 'secrets are not collected by default; trimmed gather') for c in ('E1', 'E2', 'E3')]
    seen, expired, soon = set(), [], []

    def link(ns, name):
        return _kinds.link(name, 'secret', f'{ns}/{name}', title='Open the Secret')

    for t in annotated:
        seen.add((t['namespace'], t['name']))
        row = sc.item(t['name'], f"{t['days_display']} (not after {t['expiry']})", t['namespace'], 'Secret', 'annotation auth.openshift.io/certificate-not-after', link(t['namespace'], t['name']))
        if t['status'] == 'Expired':
            expired.append(row)
        elif t['days_left'] <= SOON_DAYS:
            soon.append(row)
    weak = []
    for c in carried:
        cert = c['cert']
        if (c['ns'], c['name']) not in seen:
            row = sc.item(c['name'], f"{c['key']}: {cert['subject'][:120]}: {c['days_display']} (not after {cert['not_after']})", c['ns'], 'Secret', f"data[{c['key']}]", link(c['ns'], c['name']))
            if c['status'] == 'Expired':
                expired.append(row)
            elif c['days_left'] <= SOON_DAYS:
                soon.append(row)
        if cert['weak']:
            weak.append(sc.item(c['name'], f"{c['key']}: {', '.join(cert['weak'])} ({cert['subject'][:120]})", c['ns'], 'Secret', f"data[{c['key']}]", link(c['ns'], c['name'])))
    note = f"{_kinds.plural_s(len(annotated), 'certificate secret')} by annotation, {_kinds.plural_s(len(carried), 'certificate')} read from the Secrets; compared with the collection time"
    out += [sc.judged('E1', expired, note), sc.judged('E2', soon, note)]
    out.append(sc.judged('E3', weak, f"{_kinds.plural_s(len(carried), 'certificate')} read from the Secrets") if carried
               else sc.missing('E3', 'No certificate in the Secrets of this must-gather', ['namespaces/*/core/secrets.yaml: data[tls.crt], data[ca.crt]'], 'no Secret carries a readable certificate (must-gather blanks most values)'))
    return out


def parse(directory):
    return sc.page_result(evaluate(directory), PAGE, directory, ACTIONS)


def findings(directory):
    return sc.recalled(PAGE, directory, parse)
