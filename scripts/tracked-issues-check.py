#!/usr/bin/env python3
"""Tracked Issues check: is every entry of the catalogue public, short, in our own words and sourced?

Reads backend/parsers/_tracked/catalogue.py WITHOUT running it (the file is data: ast.literal_eval) and checks
every entry against the rules of docs/tracked-issues.md. Prints one FAIL line per problem, with its fix, and exits 1;
exits 0 when clean. Nothing is written or changed, nothing is fetched.

    scripts/tracked-issues-check.py                       the catalogue of this repository
    scripts/tracked-issues-check.py --catalogue <file>    another catalogue: a .py like the real one, or a .json
                                                          ({"rules": [...], "entries": [...]} or a list of entries)
    scripts/tracked-issues-check.py --phrases <file>      vendor text that must not be repeated (see below)
    scripts/tracked-issues-check.py --no-privacy          skip scripts/privacy-scan.sh over the entry texts

What is checked:

    fields      the required ones are there, of the right type; `reports`, `severity` and `detect.rule` are known
    id          CVE-YYYY-NNNN+, RHSB-YYYY-NNN, RHSA/RHBA/RHEA-YYYY:NNNN+, BZ#N, GHSA-xxxx-xxxx-xxxx or JCR-YYYY-NNN
                (our own prefix, for an issue without a public id); no id twice
    sources     at least one; every URL https and on the allowlist of public pages (PUBLIC below); an upstream page
                outside it goes to `extra_sources` with a `why`
    kcs         no KCS or other subscriber page (access.redhat.com/solutions, /articles, /kb) anywhere in an entry:
                not in `sources`, not in any other field, not inside a text
    mitigation  the advice line `mitigation` is one sentence "Per <the entry's id or alias>: <action>" with a
                `mitigation_source` on the allowlist of public pages, or exactly "No public mitigation yet."; no
                list of commands
    signs       `signs` begins "Look for", comes with a `signs_link` in the page's cross-link grammar (the Audit
                page's filters for a must-gather, the Log Viewer's sources and search for a sosreport) and with a
                `signs_source` on the allowlist of public pages - or `signs_generic: True` and no source, for a
                hint that follows from the entry's own public summary
    length      signs 20 words, mitigation 20 words, title 12 words, summary 40, a hint, the fix, a mitigation, a `why` 20
    code        no text on more than one line, no code fence, no YAML or JSON body
    quote       no quoted passage (four words or more in quotation marks), no blockquote
    copy        no run of 12 or more consecutive words that is also in the phrases file: vendor text the maintainer
                keeps LOCALLY (.tracked-issues-phrases.local, ignored by git, or --phrases) - it is never committed
    nonpublic   none of: Subscriber exclusive, Red Hat Customer Portal - Access, Internal, Confidential, Embargo
    endorse     no wording of an endorsement or a partnership (certified by, endorsed by, in partnership with ...)
    address     no IPv4 address outside the documentation ranges, no host name outside example.com / .net / .org
    privacy     scripts/privacy-scan.sh (the generic rules) over the entry texts

tests/tracked_issues_check.test.py runs it over the catalogue and over bad entries; scripts/release.cjs runs it
before a release is tagged."""
import argparse
import ast
import json
import os
import re
import subprocess
import sys
import tempfile

ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
CATALOGUE = os.path.join(ROOT, 'backend', 'parsers', '_tracked', 'catalogue.py')
PHRASES_LOCAL = os.path.join(ROOT, '.tracked-issues-phrases.local')
PRIVACY_SCAN = os.path.join(ROOT, 'scripts', 'privacy-scan.sh')

REPORTS = ('mustgather', 'sosreport')
SEVERITIES = ('Critical', 'Important', 'Moderate', 'Low')
REQUIRED = {'id': str, 'reports': list, 'title': str, 'product': str, 'severity': str, 'summary': str, 'sources': list, 'detect': dict, 'mitigations': list, 'fix': str, 'hint': str}
OPTIONAL = {'aliases': list, 'rated_by': str, 'cvss': str, 'extra_sources': list, 'hints': dict, 'mitigation': str, 'mitigation_source': str, 'signs': str, 'signs_link': dict, 'signs_source': str, 'signs_generic': bool}
ID = re.compile(r'^(?:CVE-\d{4}-\d{4,}|RHSB-\d{4}-\d{3,}|RH[SBE]A-\d{4}:\d{4,}|BZ#\d+|GHSA(?:-[23456789cfghjmpqrvwx]{4}){3}|JCR-\d{4}-\d{3,})$')
# the public pages an entry may cite: host, then the path's beginning
PUBLIC = (('www.cve.org', '/'), ('cve.org', '/'), ('nvd.nist.gov', '/'), ('access.redhat.com', '/security/'), ('access.redhat.com', '/errata/'), ('security.access.redhat.com', '/data/'),
          ('bugzilla.redhat.com', '/'), ('github.com', '/advisories/'), ('osv.dev', '/'))
KCS = re.compile(r'access\.redhat\.com/+(?:solutions|articles|kb)(?![\w-])[^\s\'"<>)]*', re.I)
WORDS = {'signs': 20, 'advice': 20, 'title': 12, 'product': 12, 'summary': 40, 'fix': 20, 'hint': 20, 'hints': 20, 'mitigation': 20, 'why': 20}
NONPUBLIC = re.compile(r'subscriber[ -]exclusive|red hat customer portal - access|\binternal\b|\bconfidential\b|\bembargo', re.I)
ENDORSE = re.compile(r'\b(?:certified by|endorsed by|approved by|recommended by|in partnership with|official partner|partnered with|sponsored by)\b', re.I)
QUOTED = re.compile(r'"([^"]*)"|“([^”]*)”|«([^»]*)»|(?<![A-Za-z])\'([^\']*)\'(?![A-Za-z])')
YAML_BODY = re.compile(r'\b(?:apiVersion|kind|metadata|spec)\s*:\s*\S|^\s*-\s+\w+:\s|\{\s*"?\w+"?\s*:', re.M)
IPV4 = re.compile(r'(?<![\d.])(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?![\d.])')
DOC_RANGES = {(192, 0, 2), (198, 51, 100), (203, 0, 113)}
HOSTNAME = re.compile(r'(?<![\w@./-])((?:[a-z0-9-]+\.)+(?:com|net|org|io|dev|local|lan|corp|internal))\b', re.I)
# names shaped like hosts that are no host: the API groups a text may name
PUBLIC_NAMES = ('example.com', 'example.net', 'example.org', 'external-secrets.io', 'operators.coreos.com', 'k8s.io', 'openshift.io')
AUDIT_FIELDS = ('resource', 'name', 'verbs', 'user', 'status', 'category', 'q')        # the Audit page's filters (parsers/mustgather/audit.py PRESET_LABELS)
AUDIT_VERBS = ('get', 'list', 'watch', 'create', 'update', 'patch', 'delete', 'deletecollection')
LINK_VALUE = re.compile(r'^[^\s,&=#?][^,&=#?\n\r]{0,79}$')
NO_MITIGATION = 'No public mitigation yet.'
COMMAND = re.compile(r'(?<![\w/-])(?:oc|kubectl|rpm|dnf|yum|systemctl|sudo|curl|podman|sed|echo)\s+\S')
CHAIN = re.compile(r'&&|\|\||;|\$\(|`|\s\|\s')
COPY_RUN = 12
QUOTE_WORDS = 4

FIX = {
    'fields': 'add the field, with the type the catalogue\'s header names',
    'id': 'use the public id (CVE-YYYY-NNNN, RHSB-YYYY-NNN, RHSA-YYYY:NNNN, BZ#N, GHSA-...) or JCR-YYYY-NNN for one of our own',
    'sources': 'cite a public page: cve.org, nvd.nist.gov, access.redhat.com/security or /errata, bugzilla.redhat.com, github.com/advisories, osv.dev - or add the upstream page to extra_sources with a why',
    'kcs': 'remove it and cite only public sources: the CVE record, Red Hat\'s public CVE page, errata, RHSB or security data, Bugzilla, GitHub advisories, OSV, upstream',
    'mitigation': 'write one sentence "Per <public id>: <action>." that names the setting or action the public page states, with that page as mitigation_source - or exactly "No public mitigation yet."',
    'signs': 'write one line "Look for ...", give signs_link ({\'audit\': {filter: [values]}} or {\'logs\': {\'sources\': [...], \'term\': ...}}) and the public page as signs_source - or leave signs out when no public page describes a sign',
    'length': 'shorten it: one idea per sentence',
    'code': 'say it in one line of your own words; link the source for the body',
    'quote': 'say it in your own words, without quotation marks',
    'copy': 'rewrite the passage in your own words',
    'nonpublic': 'remove it: only public information belongs in an entry',
    'endorse': 'name the product as a fact, without a word of endorsement',
    'address': 'use a documentation address (192.0.2.0/24, 198.51.100.0/24, 203.0.113.0/24) or example.com / example.net',
    'privacy': 'remove what scripts/privacy-scan.sh names above',
}


def load(path):
    """(rules or None, entries) of a catalogue file, read as data: a .py is parsed, never run."""
    with open(path, encoding='utf-8') as fh:
        text = fh.read()
    if path.endswith('.json'):
        doc = json.loads(text)
        return (doc.get('rules'), doc.get('entries')) if isinstance(doc, dict) else (None, doc)
    found = {}
    for node in ast.parse(text, path).body:
        if isinstance(node, ast.Assign) and len(node.targets) == 1 and isinstance(node.targets[0], ast.Name) and node.targets[0].id in ('RULES', 'ENTRIES'):
            found[node.targets[0].id] = ast.literal_eval(node.value)       # raises on anything but plain data
        elif not (isinstance(node, ast.Expr) and isinstance(node.value, ast.Constant)):
            raise ValueError(f'line {node.lineno}: the catalogue is data only (RULES and ENTRIES) - no imports, no code')
    return found.get('RULES'), found.get('ENTRIES')


def words(text):
    return re.findall(r"[A-Za-z0-9][A-Za-z0-9'_./:#%-]*", text)


def shingles(text, n=COPY_RUN):
    w = [x.lower() for x in re.findall(r"[A-Za-z0-9']+", text)]
    return {' '.join(w[i:i + n]) for i in range(len(w) - n + 1)}


def url_public(url, extra=()):
    m = re.match(r'^https://([^/]+)(/.*)?$', url)
    if not m:
        return False
    host, path = m.group(1).lower(), m.group(2) or '/'
    return any(host == h and path.startswith(p) for h, p in PUBLIC) or url in extra


def texts_of(entry):
    """[(field's name, limit key, text)] of every text of an entry a person wrote."""
    out = [(k, k, entry[k]) for k in ('title', 'product', 'summary', 'fix', 'hint') if isinstance(entry.get(k), str)]
    out += [('mitigation', 'advice', entry['mitigation'])] if isinstance(entry.get('mitigation'), str) else []
    out += [('signs', 'signs', entry['signs'])] if isinstance(entry.get('signs'), str) else []
    out += [(f'hints.{k}', 'hints', v) for k, v in (entry.get('hints') or {}).items() if isinstance(v, str)] if isinstance(entry.get('hints'), dict) else []
    for i, m in enumerate(entry.get('mitigations') or [] if isinstance(entry.get('mitigations'), list) else []):
        if isinstance(m, dict) and isinstance(m.get('text'), str):
            out.append((f'mitigations[{i}].text', 'mitigation', m['text']))
    for i, x in enumerate(entry.get('extra_sources') or [] if isinstance(entry.get('extra_sources'), list) else []):
        if isinstance(x, dict) and isinstance(x.get('why'), str):
            out.append((f'extra_sources[{i}].why', 'why', x['why']))
    return out


def kcs_of(value, where=''):
    """[(field path, the page)] of every KCS or subscriber page named in any string of an entry, keys included."""
    out = []
    if isinstance(value, str):
        out += [(where or '(entry)', m.group(0)) for m in KCS.finditer(value)]
    elif isinstance(value, dict):
        for k, v in value.items():
            out += kcs_of(k, f'{where}.{k}'.lstrip('.')) if isinstance(k, str) else []
            out += kcs_of(v, f'{where}.{k}'.lstrip('.'))
    elif isinstance(value, (list, tuple)):
        for i, v in enumerate(value):
            out += kcs_of(v, f'{where}[{i}]')
    return out


def check_entry(entry, rules, phrases, fail):
    eid = entry.get('id') if isinstance(entry, dict) and isinstance(entry.get('id'), str) and entry.get('id') else '(no id)'

    def bad(rule, problem):
        fail(eid, rule, problem)

    if not isinstance(entry, dict):
        return bad('fields', 'the entry is not a dictionary')
    for key, kind in REQUIRED.items():
        if key not in entry:
            bad('fields', f'`{key}` is missing')
        elif not isinstance(entry[key], kind) or (kind is str and not entry[key].strip()):
            bad('fields', f'`{key}` is empty or not a {kind.__name__}')
    for key, kind in OPTIONAL.items():
        if key in entry and not isinstance(entry[key], kind):
            bad('fields', f'`{key}` is not a {kind.__name__}')
    for key in entry:
        if key not in REQUIRED and key not in OPTIONAL:
            bad('fields', f'`{key}` is not a field of an entry')
    if isinstance(entry.get('id'), str) and not ID.match(entry['id']):
        bad('id', f"`{entry['id']}` is no known id format")
    for alias in entry.get('aliases') or [] if isinstance(entry.get('aliases'), list) else []:
        if not isinstance(alias, str) or not ID.match(alias):
            bad('id', f'the alias `{alias}` is no known id format')
    reports = entry.get('reports')
    if isinstance(reports, list) and (not reports or any(r not in REPORTS for r in reports)):
        bad('fields', f"`reports` must name {' or '.join(REPORTS)}")
    if isinstance(entry.get('severity'), str) and entry['severity'] not in SEVERITIES:
        bad('fields', f"`severity` must be one of {', '.join(SEVERITIES)}")
    detect = entry.get('detect')
    if isinstance(detect, dict):
        if not isinstance(detect.get('rule'), str) or not detect.get('rule'):
            bad('fields', '`detect.rule` is missing')
        elif rules is not None and detect['rule'] not in rules:
            bad('fields', f"`detect.rule` {detect['rule']} is not one of RULES")
    for i, m in enumerate(entry.get('mitigations') or [] if isinstance(entry.get('mitigations'), list) else []):
        if not isinstance(m, dict) or not isinstance(m.get('key'), str) or not isinstance(m.get('text'), str) or not m['key'] or not m['text'].strip():
            bad('fields', f'`mitigations[{i}]` needs a key and a text')

    # KCS and other subscriber pages: nowhere in the entry, whatever the field
    for where, url in kcs_of(entry):
        bad('kcs', f'a KCS or subscriber page in `{where}`: {url}')

    # the sources: public, https, on the allowlist
    extra = []
    for i, x in enumerate(entry.get('extra_sources') or [] if isinstance(entry.get('extra_sources'), list) else []):
        if not isinstance(x, dict) or not isinstance(x.get('url'), str) or not isinstance(x.get('why'), str) or not x['why'].strip():
            bad('sources', f'`extra_sources[{i}]` needs a url and a why')
        elif not x['url'].startswith('https://'):
            bad('sources', f"`extra_sources[{i}]` is not https: {x['url']}")
        elif not KCS.search(x['url']):
            extra.append(x['url'])
    sources = entry.get('sources') if isinstance(entry.get('sources'), list) else []
    if isinstance(entry.get('sources'), list) and not [u for u in sources if isinstance(u, str) and not KCS.search(u)]:
        bad('sources', 'no public source is cited')
    for url in sources:
        if not isinstance(url, str):
            bad('sources', f'a source is not a URL: {url!r}')
        elif KCS.search(url):
            continue
        elif not url.startswith('https://'):
            bad('sources', f'not https: {url}')
        elif not url_public(url, extra):
            bad('sources', f'not on the allowlist of public pages: {url}')

    # the advice line: "Per <id>: <action>." with its own public source, or the fixed sentence
    advice, source = entry.get('mitigation'), entry.get('mitigation_source')
    if isinstance(source, str) and not KCS.search(source):
        if not isinstance(advice, str):
            bad('mitigation', '`mitigation_source` without a `mitigation`')
        if not source.startswith('https://') or not url_public(source):
            bad('mitigation', f'`mitigation_source` is not on the allowlist of public pages: {source}')
    if isinstance(advice, str) and advice != NO_MITIGATION:
        if not isinstance(source, str) or not source.strip():
            bad('mitigation', '`mitigation` has no `mitigation_source`')
        ids = [x for x in [entry.get('id')] + (entry.get('aliases') if isinstance(entry.get('aliases'), list) else []) if isinstance(x, str)]
        m = re.match(r'^Per (\S+): \S', advice)
        if not m or m.group(1) not in ids:
            bad('mitigation', '`mitigation` does not begin "Per <id>: " with the id or an alias of the entry')
        if re.search(r'[.!?]\s+\S', advice[m.end(1):] if m else advice):
            bad('mitigation', '`mitigation` is more than one sentence')
        if CHAIN.search(advice) or len(COMMAND.findall(advice)) > 1:
            bad('mitigation', '`mitigation` holds a list of commands')

    # signs of exploitation: a hint ("Look for"), its link in the page's grammar, its public source
    signs, link, sign_src = entry.get('signs'), entry.get('signs_link'), entry.get('signs_source')
    if not isinstance(signs, str):
        for key in ('signs_link', 'signs_source', 'signs_generic'):
            if key in entry:
                bad('signs', f'`{key}` without `signs`')
    else:
        if not signs.startswith('Look for '):
            bad('signs', '`signs` does not begin "Look for": it is a hint, not a proof')
        if not isinstance(link, dict) or not link:
            bad('signs', '`signs` has no `signs_link`')
        else:
            for key, target in link.items():
                report = {'audit': 'mustgather', 'logs': 'sosreport'}.get(key)
                if not report:
                    bad('signs', f'`signs_link.{key}` is no link: audit (a must-gather) or logs (a sosreport)')
                elif isinstance(reports, list) and report not in reports:
                    bad('signs', f'`signs_link.{key}` is for a {report}, which `reports` does not name')
                elif key == 'audit':
                    ok = isinstance(target, dict) and target and all(k in AUDIT_FIELDS and isinstance(v, list) and v and all(isinstance(x, str) and LINK_VALUE.match(x) for x in v) for k, v in target.items())
                    if not ok:
                        bad('signs', f"`signs_link.audit` must be {{filter: [values]}} with the filters {', '.join(AUDIT_FIELDS)}")
                    elif any(x not in AUDIT_VERBS for x in target.get('verbs') or []):
                        bad('signs', f"`signs_link.audit.verbs` must be of {', '.join(AUDIT_VERBS)}")
                else:
                    ok = (isinstance(target, dict) and set(target) == {'sources', 'term'} and isinstance(target['sources'], list) and target['sources']
                          and all(isinstance(x, str) and LINK_VALUE.match(x) for x in target['sources']) and isinstance(target['term'], str) and LINK_VALUE.match(target['term']) and len(words(target['term'])) <= 5)
                    if not ok:
                        bad('signs', "`signs_link.logs` must be {'sources': [log names], 'term': a search of at most 5 words}")
        if isinstance(sign_src, str) and entry.get('signs_generic') is True:
            bad('signs', '`signs_generic` and `signs_source` together: a generic sign cites no page, it follows from the summary')
        elif 'signs_generic' in entry and entry.get('signs_generic') is not True:
            bad('signs', '`signs_generic` must be True or absent')
        if isinstance(sign_src, str):
            if not KCS.search(sign_src) and (not sign_src.startswith('https://') or not url_public(sign_src)):
                bad('signs', f'`signs_source` is not on the allowlist of public pages: {sign_src}')
        elif entry.get('signs_generic') is not True:
            bad('signs', '`signs` has no `signs_source` and is not marked `signs_generic`')

    # the texts
    for name, limit, text in texts_of(entry):
        n = len(words(text))
        if n > WORDS[limit]:
            bad('length', f'`{name}` has {n} words, at most {WORDS[limit]}')
        if '\n' in text or '\r' in text or '```' in text or YAML_BODY.search(text):
            bad('code', f'`{name}` holds a block of code or YAML')
        if re.match(r'^\s*>', text):
            bad('quote', f'`{name}` is a blockquote')
        for m in QUOTED.finditer(text):
            inner = next(g for g in m.groups() if g is not None)
            if len(words(inner)) >= QUOTE_WORDS:
                bad('quote', f'`{name}` quotes a passage of {len(words(inner))} words')
        m = NONPUBLIC.search(text)
        if m:
            bad('nonpublic', f'`{name}` says "{m.group(0)}"')
        m = ENDORSE.search(text)
        if m:
            bad('endorse', f'`{name}` says "{m.group(0)}"')
        for m in IPV4.finditer(text):
            if all(int(g) <= 255 for g in m.groups()) and tuple(int(g) for g in m.groups()[:3]) not in DOC_RANGES:
                bad('address', f'`{name}` holds an address outside the documentation ranges')
        for m in HOSTNAME.finditer(text):
            host = m.group(1).lower()
            if not any(host == ok or host.endswith('.' + ok) for ok in PUBLIC_NAMES):
                bad('address', f'`{name}` names the host {host}')
        if phrases and shingles(text) & phrases:
            bad('copy', f'`{name}` repeats {COPY_RUN} or more consecutive words of the phrases file')


def privacy(entries, fail):
    """scripts/privacy-scan.sh (its generic rules) over the entries' texts, one file per entry."""
    if not os.path.isfile(PRIVACY_SCAN):
        return
    with tempfile.TemporaryDirectory(prefix='tracked-issues-check-') as tmp:
        names = {}
        for i, entry in enumerate(e for e in entries if isinstance(e, dict)):
            name = f'entry-{i:03d}.txt'
            names[name] = entry.get('id') if isinstance(entry.get('id'), str) else '(no id)'
            with open(os.path.join(tmp, name), 'w', encoding='utf-8') as fh:
                fh.write('\n'.join(text for _n, _l, text in texts_of(entry)) + '\n')
        r = subprocess.run(['bash', PRIVACY_SCAN, '--dir', tmp, '--no-denylist'], capture_output=True, text=True)
        if r.returncode == 0:
            return
        hit = False
        for line in r.stdout.splitlines():
            m = re.match(r'^(.+?)\s+(entry-\d{3}\.txt)(?::\d+)?\s+(.*)$', line)
            if m and m.group(2) in names:
                hit = True
                fail(names[m.group(2)], 'privacy', f'{m.group(1).strip()}: {m.group(3).strip()}')
        if not hit:
            fail('(catalogue)', 'privacy', (r.stdout + r.stderr).strip().splitlines()[-1] if (r.stdout + r.stderr).strip() else 'the privacy scan failed')


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--catalogue', default=CATALOGUE)
    ap.add_argument('--phrases', default=None, help='vendor text that must not be repeated (default: .tracked-issues-phrases.local, when there is one)')
    ap.add_argument('--no-privacy', action='store_true')
    args = ap.parse_args(argv)
    problems = []

    def fail(eid, rule, problem):
        problems.append((eid, rule, problem))
        print(f"FAIL {eid} [{rule}] {problem} - fix: {FIX[rule]}")

    try:
        rules, entries = load(args.catalogue)
    except (OSError, ValueError, SyntaxError) as e:
        print(f'FAIL (catalogue) [fields] {args.catalogue} cannot be read as data: {e} - fix: keep the catalogue plain data (RULES and ENTRIES)')
        print('tracked-issues-check: FAIL - the catalogue was not read')
        return 1
    if not isinstance(entries, list):
        print('FAIL (catalogue) [fields] no ENTRIES list - fix: keep the catalogue plain data (RULES and ENTRIES)')
        print('tracked-issues-check: FAIL - the catalogue was not read')
        return 1
    phrases_file = args.phrases or (PHRASES_LOCAL if os.path.isfile(PHRASES_LOCAL) else None)
    phrases = set()
    if phrases_file:
        try:
            with open(phrases_file, encoding='utf-8', errors='replace') as fh:
                phrases = shingles(fh.read())
        except OSError as e:
            print(f'tracked-issues-check: cannot read the phrases file {phrases_file}: {e}', file=sys.stderr)
            return 2
    seen = set()
    for entry in entries:
        check_entry(entry, rules, phrases, fail)
        eid = entry.get('id') if isinstance(entry, dict) else None
        if isinstance(eid, str) and eid in seen:
            fail(eid, 'id', 'the id is in the catalogue twice')
        seen.add(eid)
    if not args.no_privacy:
        privacy(entries, fail)
    status = 'FAIL' if problems else 'OK'
    print(f"tracked-issues-check: {status} - {len(entries)} entr{'y' if len(entries) == 1 else 'ies'}, {len(problems)} problem(s), phrases: {phrases_file or 'none'}")
    return 1 if problems else 0


if __name__ == '__main__':
    sys.exit(main())
